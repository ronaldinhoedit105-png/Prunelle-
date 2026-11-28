import 'dotenv/config';
import assert from 'node:assert/strict';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { inferMediaTypeFromFile } from '../src/lib/mediaUtils.ts';
import { detectVisualBoardIntent } from '../src/lib/liaBoardCache.ts';
import {
  analyzePedagogicalRequest,
  generateVerifiedLiaBoard,
  LIA_BOARD_SCHEMA,
  sanitizeBoardPayload,
  verifyBoardRelevanceAndCoherence,
} from '../server/liaBoardService.ts';

async function testStatusMediaDetectionAndRelay() {
  console.log('[1/4] Testing Android gallery video/media MIME & magic-bytes detection...');

  // 1. Extensionless Android content:// MP4 blob (ftypisom)
  const mp4Header = new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70, // ftyp
    0x69, 0x73, 0x6f, 0x6d, // isom
    0x00, 0x00, 0x02, 0x00,
  ]);
  const mp4Blob = new Blob([mp4Header], { type: 'application/octet-stream' });
  assert.equal(await inferMediaTypeFromFile(mp4Blob), 'video/mp4', 'Should detect MP4 ftyp');

  // 2. QuickTime MOV (ftypqt)
  const movHeader = new Uint8Array([
    0x00, 0x00, 0x00, 0x14,
    0x66, 0x74, 0x79, 0x70,
    0x71, 0x74, 0x20, 0x20,
  ]);
  assert.equal(
    await inferMediaTypeFromFile(new Blob([movHeader], { type: '' })),
    'video/quicktime',
    'Should detect MOV ftypqt'
  );

  // 3. 3GP Android camera recording (ftyp3gp4)
  const gpHeader = new Uint8Array([
    0x00, 0x00, 0x00, 0x14,
    0x66, 0x74, 0x79, 0x70,
    0x33, 0x67, 0x70, 0x34,
  ]);
  assert.equal(
    await inferMediaTypeFromFile(new Blob([gpHeader], { type: '' })),
    'video/3gpp',
    'Should detect 3GP ftyp3gp4'
  );

  // 4. WebM / EBML
  const webmHeader = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  assert.equal(
    await inferMediaTypeFromFile(new Blob([webmHeader], { type: '' })),
    'video/webm',
    'Should detect EBML WebM'
  );

  // 5. MKV by filename with empty MIME
  const mkvFile = new File([webmHeader], 'clip_galerie.mkv', { type: '' });
  assert.equal(await inferMediaTypeFromFile(mkvFile), 'video/x-matroska', 'Should detect MKV');

  // 6. AVI RIFF
  const aviHeader = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20,
  ]);
  assert.equal(
    await inferMediaTypeFromFile(new Blob([aviHeader], { type: '' })),
    'video/x-msvideo',
    'Should detect AVI'
  );

  // 7. Unknown binary must NOT falsely report image/jpeg (previously masked conversion errors)
  const unknownBlob = new Blob([new Uint8Array([0x12, 0x34, 0x56, 0x78])], { type: '' });
  assert.equal(
    await inferMediaTypeFromFile(unknownBlob),
    'application/octet-stream',
    'Unknown bytes must not pretend to be JPEG'
  );

  // 8. Verify live Express relay auth & safe 404 on port 3000
  const unauthRes = await fetch('http://127.0.0.1:3000/api/media/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'video/mp4' },
    body: mp4Header,
  });
  assert.equal(unauthRes.status, 401, 'Unauthenticated media upload must return 401');

  const missingRes = await fetch('http://127.0.0.1:3000/api/media/med_nonexistent_test_01');
  assert.equal(missingRes.status, 404, 'Missing media ID must return 404');

  console.log('   PASS: Android video MIME/magic detection & /api/media/* security verified');
}

function testPedagogicalIntentAndAnalysis() {
  console.log('[2/4] Testing pedagogical request analysis & off-topic filtering...');

  // Maths equation -> maths, vector_only
  const mathAnalysis = analyzePedagogicalRequest("Résous l'équation 2x + 5 = 13", 'standard');
  assert.equal(mathAnalysis.shouldRenderBoard, true);
  assert.equal(mathAnalysis.detectedSubject, 'maths');
  assert.equal(mathAnalysis.visualStrategy, 'vector_only');

  // Geometry -> maths, vector_only
  const geoAnalysis = analyzePedagogicalRequest(
    'Explique le théorème de Pythagore sur un triangle rectangle 3 cm, 4 cm, 5 cm',
    'standard'
  );
  assert.equal(geoAnalysis.shouldRenderBoard, true);
  assert.equal(geoAnalysis.detectedSubject, 'maths');
  assert.equal(geoAnalysis.visualStrategy, 'vector_only');

  // Biology heart -> biologie, hybrid_raster_plus_svg
  const bioAnalysis = analyzePedagogicalRequest(
    'Explique le fonctionnement du cœur humain et la circulation du sang',
    'standard'
  );
  assert.equal(bioAnalysis.shouldRenderBoard, true);
  assert.equal(bioAnalysis.detectedSubject, 'biologie');
  assert.equal(bioAnalysis.visualStrategy, 'hybrid_raster_plus_svg');

  // Physics -> physique, vector_only
  const phyAnalysis = analyzePedagogicalRequest(
    'Comment fonctionne un circuit électrique simple avec pile, interrupteur et lampe ?',
    'standard'
  );
  assert.equal(phyAnalysis.shouldRenderBoard, true);
  assert.equal(phyAnalysis.detectedSubject, 'physique');
  assert.equal(phyAnalysis.visualStrategy, 'vector_only');

  // History -> histoire, vector_only
  const histAnalysis = analyzePedagogicalRequest(
    'Fais une frise chronologique de la Révolution française 1789-1799',
    'standard'
  );
  assert.equal(histAnalysis.shouldRenderBoard, true);
  assert.equal(histAnalysis.detectedSubject, 'histoire');
  assert.equal(histAnalysis.visualStrategy, 'vector_only');

  // Follow-up context resolution
  const followUpAnalysis = analyzePedagogicalRequest('Explique ça étape par étape', 'simple', [
    { role: 'user', text: 'Je bloque sur le théorème de Pythagore en 4ème' },
  ]);
  assert.equal(followUpAnalysis.shouldRenderBoard, true);
  assert.equal(followUpAnalysis.detectedSubject, 'maths');
  assert.ok(
    followUpAnalysis.resolvedTopic.toLowerCase().includes('pythagore'),
    'Should resolve vague follow-up to Pythagore from recent history'
  );

  // Off-topic casual / emotional / literary essay rejections
  const casual = analyzePedagogicalRequest("Salut LIA, mon ex m'énerve vraiment", 'standard');
  assert.equal(casual.shouldRenderBoard, false);

  const essay = analyzePedagogicalRequest(
    'Rédige une dissertation philosophique sur la liberté morale',
    'standard'
  );
  assert.equal(essay.shouldRenderBoard, false);

  // Client intent detector parity
  assert.equal(detectVisualBoardIntent("Salut LIA, mon ex m'énerve", 'companion', false).trigger, false);
  assert.equal(
    detectVisualBoardIntent("Résous l'équation 2x + 5 = 13", 'homework', false).trigger,
    true
  );

  console.log('   PASS: All 8 pedagogical routing, context-resolution & off-topic checks passed');
}

async function testVerificationGateAndSelfCorrection() {
  console.log('[3/4] Testing verification gate rejection, targeted retry & fail-safe fallback...');

  const mathTopic = "Résous l'équation 2x + 5 = 13";
  const mathAnalysis = analyzePedagogicalRequest(mathTopic, 'standard');

  // 1. Reject off-subject biology board returned for a maths equation
  const wrongSubjectRaw = {
    title: 'La photosynthèse des plantes',
    subject: 'biologie',
    summary: 'Comment les feuilles fabriquent du sucre.',
    imageCaption: 'Observe le chloroplaste vert.',
    concreteExample: 'Une feuille verte au soleil.',
    shapes: [
      { id: 's1', kind: 'rect', x: 100, y: 120, width: 140, height: 80, label: 'Chloroplaste' },
      { id: 's2', kind: 'arrow', x1: 240, y1: 160, x2: 360, y2: 160, label: 'Lumière' },
      { id: 's3', kind: 'rect', x: 360, y: 120, width: 140, height: 80, label: 'Glucose' },
    ],
    hotspots: [
      { id: 'h1', number: 1, stepIndex: 0, label: 'Chloroplaste', xPct: 20, yPct: 35, shortRole: 'Capte lumière', explanation: 'Capte la lumière.' },
      { id: 'h2', number: 2, stepIndex: 1, label: 'Glucose', xPct: 55, yPct: 35, shortRole: 'Sucre produit', explanation: 'Nourrit la plante.' },
    ],
    steps: [
      { stepIndex: 0, title: 'Capture lumière', spokenText: 'La plante capte la lumière.', focusHotspotIds: ['h1'], highlightShapeIds: ['s1'] },
      { stepIndex: 1, title: 'Sucre produit', spokenText: 'La feuille fabrique du glucose.', focusHotspotIds: ['h2'], highlightShapeIds: ['s3'] },
    ],
  };
  const wrongPayload = sanitizeBoardPayload(wrongSubjectRaw, mathTopic, 'standard', 'k1');
  const wrongCheck = verifyBoardRelevanceAndCoherence(wrongPayload, mathAnalysis);
  assert.equal(wrongCheck.ok, false, 'Must reject biology board when maths equation was asked');

  // 2. Targeted retry succeeds on 2nd attempt after rejecting attempt 1
  let calls = 0;
  const retryResult = await generateVerifiedLiaBoard({
    topic: mathTopic,
    complexity: 'simple',
    runSchemaModel: async () => {
      calls += 1;
      if (calls === 1) {
        return JSON.stringify(wrongSubjectRaw);
      }
      return JSON.stringify({
        title: "Résoudre l'équation 2x + 5 = 13",
        subject: 'maths',
        detectedLevel: 'Collège',
        summary: 'On isole x étape par étape en gardant la balance équilibrée.',
        imageCaption: 'Lis de haut en bas : chaque flèche montre la même opération des deux côtés.',
        concreteExample: 'Vérification : si x = 4, alors 2×4 + 5 = 8 + 5 = 13.',
        shapes: [
          { id: 's1', kind: 'rect', x: 220, y: 60, width: 360, height: 70, label: 'Départ : 2x + 5 = 13', stepIndex: 0, hotspotId: 'h1' },
          { id: 's2', kind: 'arrow', x1: 400, y1: 135, x2: 400, y2: 205, label: '-5 des deux côtés', stepIndex: 1 },
          { id: 's3', kind: 'rect', x: 220, y: 210, width: 360, height: 70, label: '2x = 8', stepIndex: 1, hotspotId: 'h2' },
          { id: 's4', kind: 'arrow', x1: 400, y1: 285, x2: 400, y2: 355, label: '÷ 2 des deux côtés', stepIndex: 2 },
          { id: 's5', kind: 'rect', x: 220, y: 360, width: 360, height: 70, label: 'Résultat : x = 4', stepIndex: 2, hotspotId: 'h3' },
        ],
        hotspots: [
          { id: 'h1', number: 1, stepIndex: 0, label: 'Équation de départ', xPct: 50, yPct: 19, shortRole: 'Isoler 2x', explanation: 'On veut se débarrasser du +5.' },
          { id: 'h2', number: 2, stepIndex: 1, label: 'Soustraire 5', xPct: 50, yPct: 49, shortRole: '2x = 8', explanation: '13 - 5 donne 8.' },
          { id: 'h3', number: 3, stepIndex: 2, label: 'Diviser par 2', xPct: 50, yPct: 79, shortRole: 'x = 4', explanation: '8 ÷ 2 donne x = 4.' },
        ],
        steps: [
          { stepIndex: 0, title: 'Observer 2x + 5 = 13', spokenText: 'On commence par enlever 5 de chaque côté.', focusHotspotIds: ['h1'], highlightShapeIds: ['s1'] },
          { stepIndex: 1, title: 'Simplifier en 2x = 8', spokenText: 'Il reste 2 fois x égal 8.', focusHotspotIds: ['h2'], highlightShapeIds: ['s2', 's3'] },
          { stepIndex: 2, title: 'Diviser par 2', spokenText: 'On divise 8 par 2 et on trouve x égal 4.', focusHotspotIds: ['h3'], highlightShapeIds: ['s4', 's5'] },
        ],
      });
    },
  });
  assert.equal(calls, 2, 'Should run targeted retry when first attempt fails relevance');
  assert.ok(retryResult.board, 'Second coherent attempt should succeed');
  assert.equal(retryResult.board?.pedagogicalCheck?.relevant, true);

  // 3. Fail-safe fallback when all attempts remain off-topic
  const failSafeResult = await generateVerifiedLiaBoard({
    topic: mathTopic,
    complexity: 'standard',
    runSchemaModel: async () => JSON.stringify(wrongSubjectRaw),
  });
  assert.equal(failSafeResult.board, null, 'Must return null instead of showing off-topic diagram');
  assert.equal(failSafeResult.fallbackToText, true);

  console.log('   PASS: Relevance gate, retry self-correction & fail-safe fallback verified');
}

async function testLiveGeminiMultiSubjectGeneration() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.log('[4/4] SKIPPED live Gemini generation test (GEMINI_API_KEY not set in env)');
    return;
  }
  console.log('[4/4] Running LIVE Gemini multi-subject board generation & verification...');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const runSchemaModel = async (prompt: string, systemInstruction: string): Promise<string> => {
    try {
      const res = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: LIA_BOARD_SCHEMA,
        },
      });
      return res.text || '{}';
    } catch {
      const res = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: LIA_BOARD_SCHEMA,
        },
      });
      return res.text || '{}';
    }
  };

  const prompts = [
    { label: 'Maths', topic: "Résous l'équation 2x + 5 = 13 étape par étape", expectedSubject: 'maths' },
    { label: 'Géométrie', topic: 'Explique le théorème de Pythagore sur un triangle rectangle 3 cm, 4 cm, 5 cm', expectedSubject: 'maths' },
    { label: 'Biologie', topic: 'Explique comment fonctionne le cœur humain et la circulation du sang', expectedSubject: 'biologie' },
    { label: 'Physique', topic: 'Comment fonctionne un circuit électrique simple avec pile, interrupteur et lampe ?', expectedSubject: 'physique' },
    { label: 'Histoire', topic: 'Fais une frise chronologique de la Révolution française 1789-1799', expectedSubject: 'histoire' },
  ];

  for (const item of prompts) {
    const out = await generateVerifiedLiaBoard({
      topic: item.topic,
      complexity: 'standard',
      includeRaster: false,
      runSchemaModel,
    });
    assert.ok(out.board, `Live board failed for ${item.label}: ${out.rejectedReason}`);
    assert.equal(out.board?.subject, item.expectedSubject, `Subject match for ${item.label}`);
    assert.ok((out.board?.shapes.length || 0) >= 3, `${item.label} should have >=3 shapes`);
    assert.ok((out.board?.hotspots.length || 0) >= 2, `${item.label} should have >=2 hotspots`);
    assert.ok(Boolean(out.board?.imageCaption), `${item.label} must include imageCaption`);
    assert.ok(Boolean(out.board?.concreteExample), `${item.label} must include concreteExample`);
    console.log(
      `   LIVE PASS [${item.label}]: "${out.board?.title}" | ${out.board?.shapes.length} shapes, ${out.board?.hotspots.length} hotspots, ${out.board?.steps.length} steps | level="${out.board?.detectedLevel}"`
    );
  }
}

async function main() {
  console.log('=== PRUNELLE Status Media & LIA Pedagogical Board Verification ===');
  await testStatusMediaDetectionAndRelay();
  testPedagogicalIntentAndAnalysis();
  await testVerificationGateAndSelfCorrection();
  await testLiveGeminiMultiSubjectGeneration();
  console.log('ALL_VERIFICATION_CHECKS_PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('VERIFICATION_FAILED:', err);
  process.exit(1);
});

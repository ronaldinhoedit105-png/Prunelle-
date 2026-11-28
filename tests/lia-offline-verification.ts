import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DEFAULT_OFFLINE_MODEL_ID,
  LIA_KNOWLEDGE_PACKS_META,
  LIA_OFFLINE_MODELS,
  formatStorageBytes,
  getOfflineModelSpec,
  isValidKnowledgePackId,
  recommendModelForDevice,
} from '../src/lib/liaOfflineCatalog';
import {
  buildKnowledgePackBundle,
  getAllKnowledgePackSummaries,
} from '../server/liaOfflinePacks';
import {
  computeSha256Hex,
  searchKnowledgePacks,
} from '../src/lib/liaKnowledgePacks';
import {
  addOfflineEncryptedMemory,
  clearAllOfflineEncryptedMemories,
  decryptLocalMemoryPayload,
  deleteOfflineEncryptedMemory,
  encryptLocalMemoryPayload,
  extractOfflineCandidateFacts,
  loadEncryptedOfflineMemories,
  selectRelevantOfflineMemories,
  updateOfflineEncryptedMemory,
} from '../src/lib/liaOfflineMemory';
import type { LiaKnowledgePackBundle } from '../src/types/prunelle';

const BASE_URL = 'http://127.0.0.1:3000';

async function run() {
  console.log('=== PRUNELLE LIA OFFLINE — VERIFICATION SUITE ===');

  // 1. WASM binary verification (public + dist)
  const publicWasm = path.resolve('public/wasm/wllama.wasm');
  const distWasm = path.resolve('dist/wasm/wllama.wasm');
  assert.ok(fs.existsSync(publicWasm), 'public/wasm/wllama.wasm must exist');
  assert.ok(fs.existsSync(distWasm), 'dist/wasm/wllama.wasm must exist');
  const wasmMagic = fs.readFileSync(publicWasm).subarray(0, 4);
  assert.deepEqual(
    Array.from(wasmMagic),
    [0x00, 0x61, 0x73, 0x6d],
    'wllama.wasm must start with valid WASM magic bytes \\0asm'
  );
  console.log('[OK] WASM binary verified in public/wasm and dist/wasm:', formatStorageBytes(fs.statSync(publicWasm).size));

  // 2. HTTP /wasm/wllama.wasm served by Vite/Express
  const wasmHttp = await fetch(`${BASE_URL}/wasm/wllama.wasm`, { method: 'HEAD' });
  assert.equal(wasmHttp.status, 200, 'GET/HEAD /wasm/wllama.wasm must return 200');
  console.log('[OK] HTTP /wasm/wllama.wasm reachable (200 OK)');

  // 3. Catalog + Galaxy A32 RAM recommendations
  assert.equal(LIA_OFFLINE_MODELS.length, 4, 'Expected 4 verified GGUF models');
  assert.equal(LIA_KNOWLEDGE_PACKS_META.length, 7, 'Expected 7 French knowledge packs');
  assert.equal(DEFAULT_OFFLINE_MODEL_ID, 'qwen2.5-1.5b-instruct-q4_k_m');
  assert.equal(
    recommendModelForDevice(6144, 2400),
    'qwen2.5-1.5b-instruct-q4_k_m',
    'Galaxy A32 (6 GB total, ~2.4 GB free) must recommend Qwen2.5 1.5B by default'
  );
  assert.equal(
    recommendModelForDevice(3072, 1100),
    'qwen2.5-0.5b-instruct-q4_k_m',
    '3 GB RAM device must recommend Qwen2.5 0.5B'
  );
  assert.equal(
    recommendModelForDevice(6144, 1000),
    'qwen2.5-0.5b-instruct-q4_k_m',
    'Low available RAM (<1300 MB) must recommend Qwen2.5 0.5B'
  );
  const qwen3 = getOfflineModelSpec('qwen2.5-3b-instruct-q4_k_m');
  assert.equal(qwen3?.commercialAllowed, false, 'Qwen2.5 3B must be marked non-commercial');
  console.log('[OK] Catalog & RAM recommendations validated (Galaxy A32 6GB -> 1.5B, 3-4GB -> 0.5B)');

  // 4. Live HTTP /api/lia-offline/catalog
  const catRes = await fetch(`${BASE_URL}/api/lia-offline/catalog`);
  assert.equal(catRes.status, 200);
  const catJson = (await catRes.json()) as {
    models: Array<{ id: string; sha256: string; sizeBytes: number }>;
    knowledgePacks: Array<{ id: string; sha256: string; chunkCount: number }>;
  };
  assert.equal(catJson.models.length, 4);
  assert.equal(catJson.knowledgePacks.length, 7);
  for (const m of catJson.models) {
    assert.match(m.sha256, /^[a-f0-9]{64}$/, `Model ${m.id} must expose valid SHA-256`);
    assert.ok(m.sizeBytes > 100_000_000, `Model ${m.id} must have real byte size`);
  }
  console.log('[OK] GET /api/lia-offline/catalog verified');

  // 5. All 7 Knowledge Packs HTTP + SHA-256 verification + BM25 search
  const bundles: LiaKnowledgePackBundle[] = [];
  for (const summary of getAllKnowledgePackSummaries()) {
    assert.ok(isValidKnowledgePackId(summary.id));
    const packRes = await fetch(`${BASE_URL}/api/lia-offline/packs/${summary.id}`);
    assert.equal(packRes.status, 200, `Pack ${summary.id} must return 200`);
    const headerSha = packRes.headers.get('x-pack-sha256');
    const bundle = (await packRes.json()) as LiaKnowledgePackBundle;
    assert.equal(bundle.sha256, headerSha);
    const localBundle = buildKnowledgePackBundle(summary.id);
    assert.equal(bundle.sha256, localBundle?.sha256);

    const meta = LIA_KNOWLEDGE_PACKS_META.find((m) => m.id === bundle.id);
    const canonical = JSON.stringify({
      id: bundle.id,
      title: bundle.title,
      subtitle: bundle.subtitle,
      categoryEmoji: bundle.categoryEmoji,
      estimatedBytes: meta?.estimatedBytes ?? bundle.estimatedBytes,
      chunkCount: bundle.chunks.length,
      version: bundle.version,
      descriptionFr: bundle.descriptionFr,
      chunks: bundle.chunks,
    });
    const computedSha = await computeSha256Hex(canonical);
    assert.equal(computedSha, bundle.sha256, `SHA-256 verification failed for pack ${summary.id}`);
    bundles.push(bundle);
  }
  const badPackRes = await fetch(`${BASE_URL}/api/lia-offline/packs/pack-inexistant`);
  assert.equal(badPackRes.status, 404, 'Unknown knowledge pack ID must return 404');

  const mathHits = searchKnowledgePacks(
    'Comment résoudre une équation du second degré avec discriminant delta ?',
    bundles,
    { maxResults: 3 }
  );
  assert.ok(mathHits.length > 0 && mathHits[0].chunk.packId === 'mathematiques', 'Math BM25 query must retrieve mathematiques pack first');
  const infoHits = searchKnowledgePacks(
    'Complexité algorithme et fonctionnement HTTPS TLS',
    bundles,
    { maxResults: 3 }
  );
  assert.ok(infoHits.length > 0 && infoHits[0].chunk.packId === 'informatique', 'CS BM25 query must retrieve informatique pack first');
  const histHits = searchKnowledgePacks(
    'Révolution française 1789 et République Démocratique du Congo indépendance',
    bundles,
    { maxResults: 3 }
  );
  assert.ok(histHits.length > 0 && histHits[0].chunk.packId === 'histoire_geographie', 'History BM25 query must retrieve histoire_geographie pack first');
  console.log('[OK] All 7 French Knowledge Packs SHA-256 verified + BM25 RAG retrieval validated');

  // 6. AES-GCM 256 Local Memory Encryption, CRUD, Tamper detection, Fact Extraction & Recall
  const memStores = { keyStore: new Map<string, string>(), dataStore: new Map<string, string>() };
  const uid = 'test_user_a32';
  await addOfflineEncryptedMemory(uid, { category: 'Identité', fact: 'Prénom : Kofi', importance: 5 }, memStores);
  await addOfflineEncryptedMemory(uid, { category: 'Objectif', fact: 'Réviser le baccalauréat de mathématiques', importance: 4 }, memStores);
  const loaded = await loadEncryptedOfflineMemories(uid, memStores);
  assert.equal(loaded.length, 2);

  const rawStored = memStores.dataStore.get(`prunelle_lia_offline_memories_v1_${uid}`) || '';
  assert.ok(!rawStored.includes('Kofi'), 'Encrypted store must NEVER contain plaintext fact');
  assert.ok(rawStored.includes('AES-GCM-256'));

  const env = await encryptLocalMemoryPayload(uid, loaded, memStores);
  const wrongStores = {
    keyStore: new Map([[`prunelle_lia_offline_memkey_v1_${uid}`, Buffer.from(crypto.randomBytes(32)).toString('base64')]]),
  };
  await assert.rejects(
    () => decryptLocalMemoryPayload(uid, env, wrongStores),
    'Decryption with wrong AES-GCM key must throw'
  );

  const kofiItem = loaded.find((m) => m.category === 'Identité');
  assert.ok(kofiItem, 'Identity memory item must exist');
  const updated = await updateOfflineEncryptedMemory(uid, kofiItem.id, { fact: 'Prénom : Kofi Junior' }, memStores);
  assert.ok(updated.some((m) => m.fact.includes('Kofi Junior')));
  const recalled = selectRelevantOfflineMemories(updated, 'Aide-moi en mathématiques pour mon baccalauréat', 2);
  assert.ok(recalled.length > 0 && recalled[0].fact.includes('mathématiques'));
  const afterDelete = await deleteOfflineEncryptedMemory(uid, updated[0].id, memStores);
  assert.equal(afterDelete.length, 1);
  const afterClear = await clearAllOfflineEncryptedMemories(uid, memStores);
  assert.equal(afterClear.length, 0);

  const extracted = extractOfflineCandidateFacts("Je m'appelle Amina et je prépare un examen de physique, j'adore la robotique.");
  assert.ok(extracted.length >= 2, 'French heuristic extractor must capture identity/goal/preference offline');
  console.log('[OK] AES-GCM 256 Local Memory encryption, tamper resistance, CRUD, recall & fact extraction validated');

  // 7. SSRF block & Live HF Resumable GGUF Range Proxy check
  const ssrfRes = await fetch(`${BASE_URL}/api/lia-offline/models/evil-arbitrary-id/download`);
  assert.equal(ssrfRes.status, 404, 'Unknown model ID must be rejected (404)');
  const badMethodRes = await fetch(`${BASE_URL}/api/lia-offline/models/qwen2.5-0.5b-instruct-q4_k_m/download`, {
    method: 'POST',
  });
  assert.equal(badMethodRes.status, 405, 'POST on download route must be rejected (405)');

  const metaRes = await fetch(`${BASE_URL}/api/lia-offline/models/qwen2.5-0.5b-instruct-q4_k_m/metadata`);
  assert.equal(metaRes.status, 200);
  const meta = (await metaRes.json()) as { sizeBytes: number; sha256: string };
  assert.equal(meta.sizeBytes, 491400032);

  const headModel = await fetch(`${BASE_URL}/api/lia-offline/models/qwen2.5-0.5b-instruct-q4_k_m/download`, {
    method: 'HEAD',
  });
  assert.equal(headModel.status, 200, 'HEAD GGUF model download proxy must return 200');
  assert.equal(headModel.headers.get('accept-ranges'), 'bytes');
  assert.equal(headModel.headers.get('content-length'), '491400032');
  assert.ok((headModel.headers.get('etag') || '').includes('74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'));

  const rangeRes = await fetch(`${BASE_URL}/api/lia-offline/models/qwen2.5-0.5b-instruct-q4_k_m/download`, {
    headers: { Range: 'bytes=0-63' },
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(rangeRes.status, 206, 'Range download proxy must return 206 Partial Content');
  const buf = new Uint8Array(await rangeRes.arrayBuffer());
  assert.equal(buf.length, 64, 'Range bytes=0-63 must return exactly 64 bytes');
  const ggufMagic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  assert.equal(ggufMagic, 'GGUF', 'First 4 bytes from HuggingFace GGUF stream must equal "GGUF"');
  console.log('[OK] Resumable GGUF proxy (HEAD + 206 Range + strong ETag + GGUF magic header) & SSRF allowlist validated');

  // 8. @wllama/wllama ESM import sanity
  const wllamaPkg = await import('@wllama/wllama');
  assert.equal(typeof wllamaPkg.Wllama, 'function', '@wllama/wllama must export Wllama class');
  console.log('[OK] @wllama/wllama ESM module verified');

  console.log('=== ALL LIA OFFLINE AUTOMATED CHECKS PASSED ===');
  process.exit(0);
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});

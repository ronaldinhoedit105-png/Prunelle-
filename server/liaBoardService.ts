import { Type } from '@google/genai';

export type LiaBoardSubjectServer =
  | 'biologie'
  | 'physique'
  | 'chimie'
  | 'maths'
  | 'geographie'
  | 'histoire'
  | 'informatique'
  | 'autre';

export type LiaBoardComplexityServer = 'simple' | 'standard' | 'detaille';

export interface LiaVectorShapeServer {
  id: string;
  kind: 'rect' | 'circle' | 'ellipse' | 'line' | 'arrow' | 'path' | 'polygon' | 'text';
  stepIndex?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rx?: number;
  cx?: number;
  cy?: number;
  r?: number;
  ry?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  points?: string;
  d?: string;
  text?: string;
  label?: string;
  hotspotId?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'semibold' | 'bold';
  textAnchor?: 'start' | 'middle' | 'end';
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  dashed?: boolean;
  opacity?: number;
  animatedFlow?: boolean;
}

export interface LiaBoardHotspotServer {
  id: string;
  number: number;
  stepIndex: number;
  label: string;
  xPct: number;
  yPct: number;
  shortRole: string;
  explanation: string;
  accentColor?: string;
}

export interface LiaBoardStepServer {
  stepIndex: number;
  title: string;
  spokenText: string;
  keyFact?: string;
  focusHotspotIds: string[];
  highlightShapeIds: string[];
}

export interface LiaBoardPedagogicalCheck {
  relevant: boolean;
  verifiedSubject: string;
  confidence: number;
  checksPassed: string[];
}

export interface LiaBoardPayloadServer {
  boardId: string;
  cacheKey: string;
  topic: string;
  title: string;
  subject: LiaBoardSubjectServer;
  complexity: LiaBoardComplexityServer;
  summary: string;
  detectedLevel?: string;
  imageCaption?: string;
  concreteExample?: string;
  visualMode: 'diagram' | 'hybrid';
  imagePrompt?: string;
  imageDataUrl?: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  canvasBg: string;
  shapes: LiaVectorShapeServer[];
  hotspots: LiaBoardHotspotServer[];
  steps: LiaBoardStepServer[];
  scientificNote?: string;
  pedagogicalCheck?: LiaBoardPedagogicalCheck;
  createdAtMs: number;
}

export interface BoardHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface PedagogicalAnalysis {
  shouldRenderBoard: boolean;
  rejectionReason?: string;
  resolvedTopic: string;
  detectedSubject: LiaBoardSubjectServer;
  detectedLevel: string;
  visualStrategy: 'vector_only' | 'hybrid_raster_plus_svg';
  keywords: string[];
  subjectGuidance: string;
}

export interface BoardVerificationResult {
  ok: boolean;
  confidence: number;
  checksPassed: string[];
  rejectionReason?: string;
}

export const VALID_BOARD_SUBJECTS = new Set<LiaBoardSubjectServer>([
  'biologie',
  'physique',
  'chimie',
  'maths',
  'geographie',
  'histoire',
  'informatique',
  'autre',
]);

export const VALID_SHAPE_KINDS = new Set<LiaVectorShapeServer['kind']>([
  'rect',
  'circle',
  'ellipse',
  'line',
  'arrow',
  'path',
  'polygon',
  'text',
]);

export const LIA_BOARD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    subject: {
      type: Type.STRING,
      enum: ['biologie', 'physique', 'chimie', 'maths', 'geographie', 'histoire', 'informatique', 'autre'],
    },
    detectedLevel: { type: Type.STRING },
    summary: { type: Type.STRING },
    imageCaption: { type: Type.STRING },
    concreteExample: { type: Type.STRING },
    canvasBg: { type: Type.STRING },
    imagePrompt: { type: Type.STRING },
    scientificNote: { type: Type.STRING },
    shapes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          kind: {
            type: Type.STRING,
            enum: ['rect', 'circle', 'ellipse', 'line', 'arrow', 'path', 'polygon', 'text'],
          },
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          cx: { type: Type.NUMBER },
          cy: { type: Type.NUMBER },
          x1: { type: Type.NUMBER },
          y1: { type: Type.NUMBER },
          x2: { type: Type.NUMBER },
          y2: { type: Type.NUMBER },
          width: { type: Type.NUMBER },
          height: { type: Type.NUMBER },
          r: { type: Type.NUMBER },
          rx: { type: Type.NUMBER },
          ry: { type: Type.NUMBER },
          d: { type: Type.STRING },
          points: { type: Type.STRING },
          text: { type: Type.STRING },
          fontSize: { type: Type.NUMBER },
          fontWeight: { type: Type.STRING, enum: ['normal', 'semibold', 'bold'] },
          textAnchor: { type: Type.STRING, enum: ['start', 'middle', 'end'] },
          fill: { type: Type.STRING },
          stroke: { type: Type.STRING },
          strokeWidth: { type: Type.NUMBER },
          dashed: { type: Type.BOOLEAN },
          animatedFlow: { type: Type.BOOLEAN },
          label: { type: Type.STRING },
          stepIndex: { type: Type.NUMBER },
          hotspotId: { type: Type.STRING },
        },
        required: ['id', 'kind'],
      },
    },
    hotspots: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          number: { type: Type.NUMBER },
          stepIndex: { type: Type.NUMBER },
          label: { type: Type.STRING },
          xPct: { type: Type.NUMBER },
          yPct: { type: Type.NUMBER },
          shortRole: { type: Type.STRING },
          explanation: { type: Type.STRING },
          accentColor: { type: Type.STRING },
        },
        required: ['id', 'label', 'xPct', 'yPct', 'shortRole', 'explanation'],
      },
    },
    steps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stepIndex: { type: Type.NUMBER },
          title: { type: Type.STRING },
          spokenText: { type: Type.STRING },
          keyFact: { type: Type.STRING },
          focusHotspotIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          highlightShapeIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['stepIndex', 'title', 'spokenText', 'focusHotspotIds', 'highlightShapeIds'],
      },
    },
  },
  required: [
    'title',
    'subject',
    'summary',
    'imageCaption',
    'concreteExample',
    'shapes',
    'hotspots',
    'steps',
  ],
};

const GENERIC_PLACEHOLDER_LABELS = new Set([
  'entree / origine',
  'flux principal',
  'resultat / effet',
  'point de depart',
  'effet produit',
  'etape 1',
  'etape 2',
  'element 1',
  'element 2',
]);

const STOPWORDS_FR = new Set([
  'avec', 'pour', 'dans', 'mais', 'donc', 'quoi', 'comment', 'pourquoi', 'quand',
  'vous', 'nous', 'elles', 'cette', 'cela', 'tout', 'tous', 'toutes', 'etre',
  'avoir', 'faire', 'dire', 'plus', 'moins', 'tres', 'bien', 'aussi', 'encore',
  'parce', 'comme', 'entre', 'sans', 'sous', 'chez', 'dont', 'quel', 'quelle',
  'quelles', 'quels', 'explique', 'expliquer', 'schema', 'dessin', 'dessine',
  'illustre', 'tableau', 'montre', 'moi', 'svp', 'sil', 'plait', 'peux', 'veux',
  'mon', 'ton', 'son', 'une', 'des', 'les', 'aux', 'est', 'sont', 'sur', 'pas',
  'fonctionne', 'marche', 'etape', 'simple', 'detaille', 'niveau', 'cours', 'devoir',
  'exercice', 'aide', 'comprendre', 'comprends', 'ceci', 'question',
]);

export function normalizeFrenchText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function extractDomainKeywords(text: string): string[] {
  const norm = normalizeFrenchText(text);
  const rawTokens = norm.split(/[^a-z0-9+=×÷*/^°.-]+/).filter(Boolean);
  const out: string[] = [];
  for (const tok of rawTokens) {
    const clean = tok.replace(/^[.-]+|[.-]+$/g, '');
    if (!clean) continue;
    // Keep math formulas / numbers / symbols if they are meaningful expressions
    if (/[0-9+=×÷^°]/.test(clean) && clean.length >= 1) {
      out.push(clean);
      continue;
    }
    if (clean.length >= 3 && !STOPWORDS_FR.has(clean)) {
      out.push(clean);
    }
  }
  return Array.from(new Set(out));
}

export function computeServerBoardCacheKey(
  topic: string,
  complexity: LiaBoardComplexityServer
): string {
  const norm = normalizeFrenchText(topic)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) | 0;
  }
  return `srv_v2_${complexity}_${Math.abs(hash).toString(36)}_${norm
    .slice(0, 24)
    .replace(/\s+/g, '_')}`;
}

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val * 10) / 10));
}

function sanitizeSafeColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed === 'none' || trimmed === 'transparent') return trimmed;
  return fallback;
}

/**
 * Resolves ambiguous follow-up prompts ("explique ça étape par étape") against recent turns
 * and determines exact school subject, level, visual feasibility, and strict teaching strategy.
 */
export function analyzePedagogicalRequest(
  rawTopic: string,
  complexity: LiaBoardComplexityServer,
  recentHistory: BoardHistoryTurn[] = [],
  gradeLevelHint?: string
): PedagogicalAnalysis {
  let resolved = (rawTopic || '').trim();
  const normRaw = normalizeFrenchText(resolved);

  const isVagueFollowUp =
    /^(explique|montre|fais|refais|resume|illustre)?\s*(moi\s*)?(ca|cela|ceci|cet exercice|ce devoir|le|la)\b/i.test(
      normRaw
    ) || extractDomainKeywords(resolved).length <= 1;

  if (isVagueFollowUp && recentHistory.length > 0) {
    const prevSubstantive = [...recentHistory]
      .reverse()
      .find(
        (h) =>
          h.role === 'user' &&
          h.text.trim().length >= 8 &&
          extractDomainKeywords(h.text).length >= 2 &&
          normalizeFrenchText(h.text) !== normRaw
      );
    if (prevSubstantive) {
      resolved = `${prevSubstantive.text.trim().slice(0, 140)} (${resolved})`;
    }
  }

  const norm = normalizeFrenchText(resolved);

  // Reject purely emotional/casual/greeting prompts that should NEVER show an educational diagram
  const isCasualOrPersonal =
    /^(salut|coucou|hey|yo|bonjour|bonsoir|ca va|merci|ok|lol|mdr|bonne nuit)\b/i.test(norm) ||
    (/\b(mon ex|ma copine|mon copain|mon crush|triste|deprime|solitude|blague)\b/i.test(norm) &&
      !/\b(schema|calcul|equation|exercice|cours|devoir|triangle|coeur humain|biologie|physique|histoire)\b/i.test(
        norm
      ));

  if (isCasualOrPersonal || resolved.length < 4) {
    return {
      shouldRenderBoard: false,
      rejectionReason:
        'Cette demande est une discussion libre sans notion scolaire ou visuelle à schématiser.',
      resolvedTopic: resolved,
      detectedSubject: 'autre',
      detectedLevel: 'Accessible',
      visualStrategy: 'vector_only',
      keywords: [],
      subjectGuidance: '',
    };
  }

  // Detect school / grade level
  let detectedLevel = gradeLevelHint?.trim() || '';
  if (!detectedLevel) {
    if (/\b(primaire|ce1|ce2|cm1|cm2|enfant|6 ans|7 ans|8 ans|9 ans|10 ans)\b/.test(norm) || complexity === 'simple') {
      detectedLevel = 'Primaire / Débutant (mots simples)';
    } else if (/\b(college|6eme|6e|5eme|5e|4eme|4e|3eme|3e|brevet)\b/.test(norm)) {
      detectedLevel = 'Collège';
    } else if (/\b(lycee|seconde|premiere|terminale|bac)\b/.test(norm) || complexity === 'detaille') {
      detectedLevel = 'Lycée / Approfondi';
    } else if (/\b(universite|fac|licence|master|prepa)\b/.test(norm)) {
      detectedLevel = 'Supérieur';
    } else {
      detectedLevel = 'Collège / Lycée (clair et progressif)';
    }
  }

  // Detect exact subject
  let detectedSubject: LiaBoardSubjectServer = 'autre';
  const isGeometry =
    /\b(geometrie|triangle|pythagore|thales|angle|cercle|rayon|diametre|aire|perimetre|rectangle|carre|trapeze|losange|parallele|perpendiculaire|bissectrice|hypotenuse|cosinus|sinus|tangente|degre|cm|mm)\b/.test(
      norm
    );
  const hasExplicitMathExpression =
    /[0-9a-z]\s*[+=×÷*^]\s*[0-9a-z]/i.test(resolved) ||
    /\b\d{1,3}\s*-\s*\d{1,3}\b/.test(resolved) && /\b(calcul|combien|egale|egal|=)\b/.test(norm) ||
    /(?:^|\s)\d{1,3}\s+[-/]\s+\d{1,3}(?:\s|$)/.test(resolved);
  const isMaths =
    isGeometry ||
    /\b(math|maths|mathematique|equation|inequation|calcul|resous|resoudre|fraction|numerateur|denominateur|pourcentage|derivee|integrale|fonction|affine|polynome|vecteur|tableau de signe|algebre|addition|soustraction|multiplication|division)\b/.test(
      norm
    ) ||
    hasExplicitMathExpression;

  const isBiology =
    /\b(biologie|svt|anatomie|coeur|circulation sanguine|oreillette|ventricule|aorte|poumon|respiration|cellule|mitochondrie|noyau|adn|arn|mitose|photosynthese|chloroplaste|neurone|synapse|cerveau|rein|digestion|estomac|plante|fleur|sang|globule)\b/.test(
      norm
    );

  const isPhysics =
    /\b(physique|circuit|electrique|tension|intensite|courant|resistance|ohm|generateur|pile|lampe|interrupteur|force|poids|vecteur force|gravite|optique|lumiere|prisme|refraction|lentille|onde|vitesse|acceleration|energie|newton|volt|ampere|mecanique)\b/.test(
      norm
    );

  const isChemistry =
    /\b(chimie|atome|proton|neutron|electron|molecule|liaison|reaction chimique|equation bilan|ph|acide|base|etat de la matiere|solide|liquide|gaz|mole|tableau periodique|solution|concentration)\b/.test(
      norm
    );

  const isHistory =
    /\b(histoire|chronologie|frise|guerre|revolution francaise|moyen age|antiquite|napoleon|1789|1914|1918|1939|1945|independance|empire|roi|republique|colonie|siecle)\b/.test(
      norm
    );

  const isGeography =
    /\b(geographie|carte|continent|ocean|climat|cycle de l eau|evaporation|condensation|precipitation|volcan|magma|tectonique|plaque|seisme|relief|montagne|fleuve|systeme solaire|planete|terre|lune|eclipse)\b/.test(
      norm
    );

  const isTech =
    /\b(informatique|algorithme|boucle|condition|variable|reseau|serveur|client|http|dns|cpu|memoire|base de donnees|programmation|binaire)\b/.test(
      norm
    );

  if (isBiology) detectedSubject = 'biologie';
  else if (isPhysics) detectedSubject = 'physique';
  else if (isChemistry) detectedSubject = 'chimie';
  else if (isHistory) detectedSubject = 'histoire';
  else if (isMaths) detectedSubject = 'maths';
  else if (isGeography) detectedSubject = 'geographie';
  else if (isTech) detectedSubject = 'informatique';

  // Purely abstract philosophy/essay prompts without visual mechanism shouldn't force bad cartoons
  const isAbstractEssay =
    detectedSubject === 'autre' &&
    /\b(dissertation|philosophie|poeme|redaction|lettre de motivation|orthographe|conjugaison|grammaire|resume ce texte)\b/.test(
      norm
    ) &&
    !/\b(schema|frise|carte|tableau)\b/.test(norm);

  if (isAbstractEssay) {
    return {
      shouldRenderBoard: false,
      rejectionReason:
        'Sujet rédactionnel/littéraire mieux adapté à une explication écrite claire qu’à un schéma.',
      resolvedTopic: resolved,
      detectedSubject,
      detectedLevel,
      visualStrategy: 'vector_only',
      keywords: extractDomainKeywords(resolved),
      subjectGuidance: '',
    };
  }

  // Decide visual strategy: crisp vector SVG only vs raster+SVG hybrid
  // Maths, geometry, history timelines, chemistry equations, physics schematics, and code must NEVER
  // be muddied by AI-generated background pictures that hallucinate wrong numbers/text!
  const rasterFriendlyBiology =
    detectedSubject === 'biologie' &&
    /\b(coeur|poumon|cellule|cerveau|neurone|rein|digestion|estomac|fleur|photosynthese|oeil|oreille|squelette)\b/.test(
      norm
    );
  const rasterFriendlyGeo =
    detectedSubject === 'geographie' &&
    /\b(volcan|systeme solaire|cycle de l eau|tectonique|eclipse|planete|relief)\b/.test(norm);

  const visualStrategy: 'vector_only' | 'hybrid_raster_plus_svg' =
    rasterFriendlyBiology || rasterFriendlyGeo ? 'hybrid_raster_plus_svg' : 'vector_only';

  let subjectGuidance = '';
  if (isGeometry) {
    subjectGuidance = `CONSIGNE GÉOMÉTRIE STRICTEMENT RESPECTÉE :
- Dessine la vraie figure géométrique demandée (ex: 'polygon' pour triangle/quadrilatère, 'circle' pour cercle, 'line' pour hauteurs/rayons/côtés, petit carré pour angle droit 90°).
- Écris directement sur la figure les mesures, noms des sommets (A, B, C), longueurs et angles (ex: "AB = 3 cm", "90°", "Hypoténuse c").
- Ajoute des encadrés étape par étape à droite ou en bas montrant la formule, le remplacement par les nombres, et le résultat final exact.
- Donne un exemple chiffré concret vérifié dans 'concreteExample'.`;
  } else if (detectedSubject === 'maths') {
    subjectGuidance = `CONSIGNE MATHÉMATIQUES STRICTEMENT RESPECTÉE :
- Montre les calculs ÉTAPE PAR ÉTAPE de haut en bas ou de gauche à droite avec des boîtes 'rect' reliées par des flèches 'arrow' ("animatedFlow": true) et du texte 'text' lisible (police >= 15px).
- Chaque étape doit montrer la transformation exacte (ex: "2x + 5 = 13" -> "-5 des deux côtés : 2x = 8" -> "÷2 : x = 4").
- Vérifie les calculs arithmétiques à 100 % et inclus la preuve/vérification chiffrée dans 'concreteExample'.`;
  } else if (detectedSubject === 'biologie') {
    subjectGuidance = `CONSIGNE BIOLOGIE STRICTEMENT RESPECTÉE :
- Représente fidèlement l'organe ou le mécanisme biologique avec ses vraies parties anatomiques distinctes et colorées (ex: pour le cœur, bleu #38BDF8 = sang pauvre en O₂ côté droit, rouge #F87171 = sang riche en O₂ côté gauche).
- Place des flèches directionnelles annotées ('arrow' avec 'animatedFlow': true) pour montrer le sens réel de circulation/transformation.
- Chaque hotspot numéroté doit pointer EXACTEMENT sur la partie nommée et expliquer son rôle en langage simple + exemple concret.`;
  } else if (detectedSubject === 'physique') {
    subjectGuidance = `CONSIGNE PHYSIQUE STRICTEMENT RESPECTÉE :
- Représente le phénomène physique ou le circuit avec ses vrais symboles et GRANDEURS (flèches de forces P/R/F, sens du courant I, pôles + et -, rayons lumineux, légendes exactes avec unités V, A, N, m/s).
- Indique clairement la cause et l'effet observables sur le schéma.`;
  } else if (detectedSubject === 'chimie') {
    subjectGuidance = `CONSIGNE CHIMIE STRICTEMENT RESPECTÉE :
- Représente clairement les réactifs à gauche, une flèche de transformation ('arrow' "animatedFlow": true) au centre, et les produits à droite (ou noyau/électrons pour l'atome), avec noms exacts et bilan équilibré.`;
  } else if (detectedSubject === 'histoire') {
    subjectGuidance = `CONSIGNE HISTOIRE STRICTEMENT RESPECTÉE :
- Construis une véritable FRISE CHRONOLOGIQUE ou carte schématique claire : une grande flèche horizontale du passé vers le présent avec des repères datés ordonnés chronologiquement (dates exactes, événements clés, causes -> conséquences).`;
  } else if (detectedSubject === 'geographie') {
    subjectGuidance = `CONSIGNE GÉOGRAPHIE / SCIENCES DE LA TERRE STRICTEMENT RESPECTÉE :
- Dessine les couches, zones géographiques ou cycles naturels (ex: évaporation -> condensation -> précipitations -> ruissellement) avec flèches annotées et légendes lisibles.`;
  } else if (detectedSubject === 'informatique') {
    subjectGuidance = `CONSIGNE INFORMATIQUE STRICTEMENT RESPECTÉE :
- Représente l'algorithme ou l'architecture étape par étape : boîtes d'entrée/condition/traitement/sortie reliées par des flèches annotées (Oui/Non ou flux de données) avec un exemple concret de valeur.`;
  } else {
    subjectGuidance = `CONSIGNE PÉDAGOGIQUE GÉNÉRALE :
- Représente visuellement le mécanisme exact de la question par des éléments concrets, annotés et ordonnés logiquement (aucune boîte générique vide).
- Si le sujet ne possède aucun lien visuel clair, reste strictement fidèle aux mots de la question.`;
  }

  return {
    shouldRenderBoard: true,
    resolvedTopic: resolved,
    detectedSubject,
    detectedLevel,
    visualStrategy,
    keywords: extractDomainKeywords(resolved),
    subjectGuidance,
  };
}

export function sanitizeBoardPayload(
  raw: Record<string, unknown>,
  topic: string,
  complexity: LiaBoardComplexityServer,
  cacheKey: string,
  imageDataUrl?: string
): LiaBoardPayloadServer {
  const subject: LiaBoardSubjectServer = VALID_BOARD_SUBJECTS.has(raw.subject as LiaBoardSubjectServer)
    ? (raw.subject as LiaBoardSubjectServer)
    : 'autre';

  const rawShapes = Array.isArray(raw.shapes) ? raw.shapes : [];
  const seenShapeIds = new Set<string>();
  const shapes: LiaVectorShapeServer[] = rawShapes
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 26)
    .map((s, idx) => {
      const candidateKind = (s.kind || s.type) as LiaVectorShapeServer['kind'];
      const kind: LiaVectorShapeServer['kind'] = VALID_SHAPE_KINDS.has(candidateKind)
        ? candidateKind
        : 'rect';
      let id = String(s.id || `shape_${idx + 1}`).slice(0, 32);
      if (seenShapeIds.has(id)) id = `${id}_${idx + 1}`.slice(0, 32);
      seenShapeIds.add(id);

      const item: LiaVectorShapeServer = { id, kind };
      if (typeof s.x === 'number') item.x = clampNumber(s.x, 120, 15, 785);
      if (typeof s.y === 'number') item.y = clampNumber(s.y, 120, 15, 485);
      if (typeof s.cx === 'number') item.cx = clampNumber(s.cx, 200, 20, 780);
      if (typeof s.cy === 'number') item.cy = clampNumber(s.cy, 200, 20, 480);
      if (typeof s.x1 === 'number') item.x1 = clampNumber(s.x1, 120, 15, 785);
      if (typeof s.y1 === 'number') item.y1 = clampNumber(s.y1, 120, 15, 485);
      if (typeof s.x2 === 'number') item.x2 = clampNumber(s.x2, 320, 15, 785);
      if (typeof s.y2 === 'number') item.y2 = clampNumber(s.y2, 220, 15, 485);
      if (typeof s.width === 'number') item.width = clampNumber(s.width, 130, 12, 740);
      if (typeof s.height === 'number') item.height = clampNumber(s.height, 80, 12, 440);
      if (typeof s.r === 'number') item.r = clampNumber(s.r, 42, 6, 220);
      if (typeof s.rx === 'number') item.rx = clampNumber(s.rx, 48, 0, 280);
      if (typeof s.ry === 'number') item.ry = clampNumber(s.ry, 36, 0, 210);

      if (kind === 'rect') {
        if (item.x === undefined) item.x = item.x1 ?? 120;
        if (item.y === undefined) item.y = item.y1 ?? 120;
        if (item.width === undefined) {
          item.width =
            item.x2 !== undefined && item.x2 > item.x
              ? clampNumber(item.x2 - item.x, 160, 24, 740)
              : 160;
        }
        if (item.height === undefined) {
          item.height =
            item.y2 !== undefined && item.y2 > item.y
              ? clampNumber(item.y2 - item.y, 90, 24, 440)
              : 90;
        }
      } else if (kind === 'arrow' || kind === 'line') {
        const sx = item.x1 ?? item.x ?? 120;
        const sy = item.y1 ?? item.y ?? 150;
        item.x1 = sx;
        item.y1 = sy;
        if (item.x2 === undefined && item.y2 !== undefined) {
          item.x2 = sx;
        } else if (item.y2 === undefined && item.x2 !== undefined) {
          item.y2 = sy;
        } else if (item.x2 === undefined && item.y2 === undefined) {
          item.x2 = clampNumber(sx + 90, 210, 15, 785);
          item.y2 = sy;
        }
        if (kind === 'arrow' && typeof s.animatedFlow !== 'boolean' && !s.dashed) {
          item.animatedFlow = true;
        }
      } else if (kind === 'circle' || kind === 'ellipse') {
        if (item.cx === undefined) item.cx = item.x ?? 200;
        if (item.cy === undefined) item.cy = item.y ?? 200;
      }

      if (typeof s.d === 'string' && s.d.trim().length > 0) {
        const cleanD = s.d.trim().slice(0, 420);
        if (/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(cleanD)) {
          item.d = cleanD;
        }
      }
      if (typeof s.points === 'string' && s.points.trim().length > 0) {
        const cleanPts = s.points.trim().slice(0, 240);
        if (/^[0-9.,\s-]+$/.test(cleanPts)) {
          item.points = cleanPts;
        }
      }
      if (typeof s.text === 'string' && s.text.trim()) {
        item.text = s.text.trim().slice(0, 96);
      }
      if (typeof s.fontSize === 'number') item.fontSize = clampNumber(s.fontSize, 15, 11, 28);
      if (s.fontWeight === 'normal' || s.fontWeight === 'semibold' || s.fontWeight === 'bold') {
        item.fontWeight = s.fontWeight;
      }
      if (s.textAnchor === 'start' || s.textAnchor === 'middle' || s.textAnchor === 'end') {
        item.textAnchor = s.textAnchor;
      }
      if (s.fill !== undefined) item.fill = sanitizeSafeColor(s.fill, 'rgba(223,181,213,0.16)');
      if (s.stroke !== undefined) item.stroke = sanitizeSafeColor(s.stroke, '#DFB5D5');
      if (typeof s.strokeWidth === 'number') {
        item.strokeWidth = clampNumber(s.strokeWidth, 2.5, 1, 10);
      }
      if (typeof s.dashed === 'boolean') item.dashed = s.dashed;
      if (typeof s.animatedFlow === 'boolean') item.animatedFlow = s.animatedFlow;
      if (typeof s.label === 'string' && s.label.trim()) {
        item.label = s.label.trim().slice(0, 68);
      }
      if (typeof s.stepIndex === 'number' && Number.isFinite(s.stepIndex)) {
        item.stepIndex = Math.max(0, Math.min(7, Math.round(s.stepIndex)));
      }
      if (typeof s.hotspotId === 'string' && s.hotspotId.trim()) {
        item.hotspotId = s.hotspotId.trim().slice(0, 32);
      }
      return item;
    });

  const rawHotspots = Array.isArray(raw.hotspots) ? raw.hotspots : [];
  const hotspots: LiaBoardHotspotServer[] = rawHotspots
    .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
    .slice(0, 7)
    .map((h, idx) => ({
      id: String(h.id || `h${idx + 1}`).slice(0, 32),
      number:
        typeof h.number === 'number' && Number.isFinite(h.number)
          ? Math.max(1, Math.round(h.number))
          : idx + 1,
      stepIndex:
        typeof h.stepIndex === 'number' && Number.isFinite(h.stepIndex)
          ? Math.max(0, Math.round(h.stepIndex))
          : idx,
      label: String(h.label || '').trim().slice(0, 56),
      xPct: clampNumber(h.xPct, 20 + idx * 14, 6, 94),
      yPct: clampNumber(h.yPct, 48, 8, 92),
      shortRole: String(h.shortRole || '').trim().slice(0, 100),
      explanation: String(h.explanation || '').trim().slice(0, 360),
      accentColor: sanitizeSafeColor(h.accentColor, '#DFB5D5'),
    }))
    .filter((h) => h.label.length > 0 && h.explanation.length > 0);

  const hotspotIdSet = new Set(hotspots.map((h) => h.id));
  const shapeIdSet = new Set(shapes.map((s) => s.id));

  const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
  const steps: LiaBoardStepServer[] = rawSteps
    .filter((st): st is Record<string, unknown> => Boolean(st && typeof st === 'object'))
    .slice(0, 6)
    .map((st, idx) => {
      const focusHotspots = Array.isArray(st.focusHotspotIds)
        ? st.focusHotspotIds
            .map((x) => String(x).slice(0, 32))
            .filter((id) => hotspotIdSet.has(id))
            .slice(0, 4)
        : [];
      const highlightShapes = Array.isArray(st.highlightShapeIds)
        ? st.highlightShapeIds
            .map((x) => String(x).slice(0, 32))
            .filter((id) => shapeIdSet.has(id))
            .slice(0, 6)
        : [];

      return {
        stepIndex: idx,
        title: String(st.title || `Étape ${idx + 1}`).trim().slice(0, 76),
        spokenText: String(st.spokenText || '').trim().slice(0, 380),
        ...(typeof st.keyFact === 'string' && st.keyFact.trim()
          ? { keyFact: st.keyFact.trim().slice(0, 160) }
          : {}),
        focusHotspotIds:
          focusHotspots.length > 0
            ? focusHotspots
            : hotspots[Math.min(idx, Math.max(0, hotspots.length - 1))]
            ? [hotspots[Math.min(idx, hotspots.length - 1)].id]
            : [],
        highlightShapeIds:
          highlightShapes.length > 0
            ? highlightShapes
            : shapes[Math.min(idx, Math.max(0, shapes.length - 1))]
            ? [shapes[Math.min(idx, shapes.length - 1)].id]
            : [],
      };
    })
    .filter((st) => st.spokenText.length > 0);

  const safeTitle = String(raw.title || '').trim().slice(0, 104);
  const safeSummary = String(raw.summary || '').trim().slice(0, 280);
  const safeImageCaption =
    typeof raw.imageCaption === 'string' && raw.imageCaption.trim()
      ? raw.imageCaption.trim().slice(0, 240)
      : undefined;
  const safeConcreteExample =
    typeof raw.concreteExample === 'string' && raw.concreteExample.trim()
      ? raw.concreteExample.trim().slice(0, 280)
      : undefined;
  const safeDetectedLevel =
    typeof raw.detectedLevel === 'string' && raw.detectedLevel.trim()
      ? raw.detectedLevel.trim().slice(0, 64)
      : undefined;
  const safeImagePrompt =
    typeof raw.imagePrompt === 'string' && raw.imagePrompt.trim()
      ? raw.imagePrompt.trim().slice(0, 320)
      : undefined;
  const safeScientificNote =
    typeof raw.scientificNote === 'string' && raw.scientificNote.trim()
      ? raw.scientificNote.trim().slice(0, 240)
      : undefined;

  return {
    boardId: `brd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    cacheKey,
    topic: topic.trim().slice(0, 180),
    title: safeTitle,
    subject,
    complexity,
    summary: safeSummary,
    ...(safeDetectedLevel ? { detectedLevel: safeDetectedLevel } : {}),
    ...(safeImageCaption ? { imageCaption: safeImageCaption } : {}),
    ...(safeConcreteExample ? { concreteExample: safeConcreteExample } : {}),
    visualMode: imageDataUrl ? 'hybrid' : 'diagram',
    ...(safeImagePrompt ? { imagePrompt: safeImagePrompt } : {}),
    ...(imageDataUrl ? { imageDataUrl } : {}),
    viewBoxWidth: 800,
    viewBoxHeight: 500,
    canvasBg: sanitizeSafeColor(raw.canvasBg, '#110D1B'),
    shapes,
    hotspots,
    steps,
    ...(safeScientificNote ? { scientificNote: safeScientificNote } : {}),
    createdAtMs: Date.now(),
  };
}

/**
 * Verifies 5 strict pedagogical quality criteria before displaying a board:
 * 1. Illustration & title actually correspond to the question's subject & terms (no generic fallback).
 * 2. Labels/legends exist on shapes and match hotspots.
 * 3. Explanations (imageCaption, concreteExample, steps) match the visual and explain what is shown.
 * 4. Step sequence is logical (stepIndex ordered, >= 2 steps).
 * 5. A struggling student can understand what they look at without guessing.
 */
export function verifyBoardRelevanceAndCoherence(
  board: LiaBoardPayloadServer,
  analysis: PedagogicalAnalysis
): BoardVerificationResult {
  const checksPassed: string[] = [];

  if (!board.title || !board.summary) {
    return {
      ok: false,
      confidence: 0,
      checksPassed,
      rejectionReason: 'Titre ou résumé pédagogique manquant sur le tableau.',
    };
  }

  if (board.shapes.length < 3) {
    return {
      ok: false,
      confidence: 0.1,
      checksPassed,
      rejectionReason: 'Le schéma contient trop peu d’éléments visuels pour expliquer clairement.',
    };
  }

  if (board.hotspots.length < 2 || board.steps.length < 2) {
    return {
      ok: false,
      confidence: 0.2,
      checksPassed,
      rejectionReason: 'Les repères légendés ou les étapes explicatives sont incomplets.',
    };
  }

  // Reject generic placeholder leftovers
  const allLabelsNorm = [
    ...board.shapes.map((s) => normalizeFrenchText(s.label || s.text || '')),
    ...board.hotspots.map((h) => normalizeFrenchText(h.label)),
  ].filter(Boolean);

  if (allLabelsNorm.some((lbl) => GENERIC_PLACEHOLDER_LABELS.has(lbl))) {
    return {
      ok: false,
      confidence: 0.1,
      checksPassed,
      rejectionReason: 'Contenu générique détecté à la place du vrai sujet demandé.',
    };
  }

  // Verify shapes have readable legends/labels on the illustration itself
  const labeledShapesCount = board.shapes.filter(
    (s) => Boolean((s.label && s.label.trim()) || (s.text && s.text.trim()))
  ).length;
  if (labeledShapesCount < 3) {
    return {
      ok: false,
      confidence: 0.25,
      checksPassed,
      rejectionReason: 'Les légendes directement affichées sur l’illustration sont insuffisantes.',
    };
  }
  checksPassed.push('Légendes visibles sur le schéma');

  // Subject consistency check (avoid showing biology diagram for a math question, etc.)
  if (
    analysis.detectedSubject !== 'autre' &&
    board.subject !== 'autre' &&
    board.subject !== analysis.detectedSubject
  ) {
    // Allow close sciences physics <-> chimie only when concepts genuinely overlap
    const closeSciences =
      (analysis.detectedSubject === 'physique' && board.subject === 'chimie') ||
      (analysis.detectedSubject === 'chimie' && board.subject === 'physique');
    if (!closeSciences) {
      return {
        ok: false,
        confidence: 0.15,
        checksPassed,
        rejectionReason: `Matière incohérente : attendu « ${analysis.detectedSubject} », obtenu « ${board.subject} ».`,
      };
    }
  }
  checksPassed.push('Matière alignée sur la demande');

  // Topic alignment score against domain keywords
  const corpusNorm = normalizeFrenchText(
    [
      board.title,
      board.summary,
      board.imageCaption || '',
      board.concreteExample || '',
      board.scientificNote || '',
      ...board.shapes.map((s) => `${s.label || ''} ${s.text || ''}`),
      ...board.hotspots.map((h) => `${h.label} ${h.shortRole} ${h.explanation}`),
      ...board.steps.map((st) => `${st.title} ${st.spokenText} ${st.keyFact || ''}`),
    ].join(' ')
  );

  const keywords = analysis.keywords.filter((k) => k.length >= 2);
  let matched = 0;
  for (const kw of keywords) {
    const stem = kw.length >= 5 ? kw.slice(0, kw.length - 1) : kw;
    if (corpusNorm.includes(kw) || corpusNorm.includes(stem)) {
      matched += 1;
    }
  }

  const coverageRatio = keywords.length > 0 ? matched / Math.min(keywords.length, 4) : 1;
  if (keywords.length >= 1 && matched === 0) {
    return {
      ok: false,
      confidence: 0.1,
      checksPassed,
      rejectionReason: `Le tableau généré ne correspond pas aux termes clés de la question (${keywords
        .slice(0, 4)
        .join(', ')}).`,
    };
  }
  checksPassed.push('Pertinence vérifiée avec la question');

  // Check logical step progression & hotspot alignment
  const stepsOrdered = board.steps.every((s, idx) => s.stepIndex === idx);
  if (!stepsOrdered || !board.steps.every((s) => s.spokenText.length >= 12)) {
    return {
      ok: false,
      confidence: 0.4,
      checksPassed,
      rejectionReason: 'Ordre ou clarté des étapes pédagogiques insuffisant.',
    };
  }
  checksPassed.push('Étapes logiques et simples');

  // Check caption / explanation clarity so student doesn't have to guess what they look at
  if (!board.imageCaption && !board.concreteExample) {
    return {
      ok: false,
      confidence: 0.45,
      checksPassed,
      rejectionReason: 'Légende explicative et exemple concret manquants.',
    };
  }
  checksPassed.push('Description claire + exemple concret');

  const confidence = Math.min(1, Number((0.65 + Math.min(0.35, coverageRatio * 0.35)).toFixed(2)));
  return {
    ok: true,
    confidence,
    checksPassed,
  };
}

export function buildBoardGenerationPrompt(opts: {
  analysis: PedagogicalAnalysis;
  complexity: LiaBoardComplexityServer;
  currentBoard?: LiaBoardPayloadServer | null;
  refineInstruction?: string;
  retryCorrectionNote?: string;
}): string {
  const { analysis, complexity, currentBoard, refineInstruction, retryCorrectionNote } = opts;

  const complexityGuide: Record<LiaBoardComplexityServer, string> = {
    simple:
      'NIVEAU SIMPLE / DÉBUTANT : 4 à 8 formes très lisibles, phrases courtes accessibles à un élève en difficulté, 3 hotspots clairs, 3 étapes simples.',
    standard:
      'NIVEAU STANDARD : 6 à 14 formes propres bien espacées (aucun texte superposé), flèches directionnelles annotées, 3 à 5 hotspots précis, 3 à 5 étapes progressives.',
    detaille:
      'NIVEAU DÉTAILLÉ : 10 à 20 formes bien organisées, détails rigoureux, flèches avec légendes exactes, 4 à 6 hotspots détaillés, 4 à 5 étapes complètes.',
  };

  const refinementBlock = currentBoard
    ? `\nSCHÉMA ACTUEL À AMÉLIORER :\nTitre: "${currentBoard.title}" | Matière: ${currentBoard.subject}\nConsigne de modification : "${refineInstruction || analysis.resolvedTopic}"\nAdapte ce schéma exactement à la demande tout en gardant des coordonnées propres dans 800x500.`
    : '';

  const correctionBlock = retryCorrectionNote
    ? `\n⚠️ CORRECTION OBLIGATOIRE SUITE À LA VÉRIFICATION PRÉCÉDENTE :\n${retryCorrectionNote}\nCorrige absolument ce défaut pour coller à 100 % à la question.`
    : '';

  return `Tu es LIA PRUNELLE, une enseignante virtuelle bienveillante, pédagogue et rigoureuse.
Tu dois concevoir un TABLEAU D'EXPLICATION VISUEL INTERACTIF (canvas 800 x 500 px) qui répond EXACTEMENT à la question ou au devoir ci-dessous.

QUESTION / DEVOIR DE L'ÉLÈVE : "${analysis.resolvedTopic.slice(0, 260)}"
MATIÈRE IDENTIFIÉE : ${analysis.detectedSubject}
NIVEAU SCOLAIRE VISÉ : ${analysis.detectedLevel}
${complexityGuide[complexity]}

${analysis.subjectGuidance}${refinementBlock}${correctionBlock}

FORMAT JSON STRICT ATTENDU (réponds UNIQUEMENT par un objet JSON valide, sans texte ni markdown autour) :
{
  "title": "Titre exact du sujet expliqué",
  "subject": "${analysis.detectedSubject}",
  "detectedLevel": "${analysis.detectedLevel}",
  "summary": "Résumé simple en 1-2 phrases compréhensible sans effort",
  "imageCaption": "Phrase claire expliquant ce que montre ce schéma et comment le lire (ex: 'Observe d’abord à gauche... puis suis les flèches vers...')",
  "concreteExample": "Un exemple concret ou une vérification chiffrée pas-à-pas liée à la question",
  "canvasBg": "#110D1B",
  "imagePrompt": "${
    analysis.visualStrategy === 'hybrid_raster_plus_svg'
      ? 'Clean educational scientific diagram background in English depicting ONLY the exact subject, dark slate #110D1B background, clear anatomy/structure, NO gibberish text'
      : ''
  }",
  "scientificNote": "Règle d’or ou formule à retenir en 1 phrase",
  "shapes": [...],
  "hotspots": [...],
  "steps": [...]
}

RÈGLES NON NÉGOCIABLES :
1. ZÉRO HORS-SUJET : Chaque forme, flèche, chiffre et texte sur le canvas DOIT appartenir directement à "${analysis.resolvedTopic.slice(0, 140)}". N'utilise JAMAIS d'étiquettes génériques comme "Entrée", "Flux principal", "Résultat".
2. LISIBILITÉ EN CLASSE (800 x 500) :
   - Marge >= 45 px des bords (x entre 50 et 750, y entre 45 et 455).
   - Espace suffisamment les boîtes et textes pour qu'AUCUN texte ne se chevauche.
   - Utilise 'arrow' avec "animatedFlow": true pour guider le regard de l'élève d'une étape à l'autre.
3. LANGAGE SIMPLE : Les champs 'summary', 'imageCaption', 'concreteExample', 'explanation' et 'spokenText' doivent être clairs comme si tu expliquais à un élève qui bloque sur son devoir.
4. HOTSPOTS ('hotspots', 3 à 6 repères) : coordonnés en pourcentage (xPct: 10..90, yPct: 12..88) alignés sur les éléments du schéma.
5. ÉTAPES ('steps', 3 à 5 étapes ordonnées) : 'stepIndex' = 0, 1, 2... avec 'focusHotspotIds' et 'highlightShapeIds' existant réellement dans 'hotspots' et 'shapes'.`;
}

export async function generateVerifiedLiaBoard(opts: {
  topic: string;
  complexity: LiaBoardComplexityServer;
  recentHistory?: BoardHistoryTurn[];
  gradeLevelHint?: string;
  currentBoard?: LiaBoardPayloadServer | null;
  refineInstruction?: string;
  includeRaster?: boolean;
  runSchemaModel: (prompt: string, systemInstruction: string) => Promise<string>;
  runRasterModel?: (englishPrompt: string) => Promise<string | undefined>;
}): Promise<{
  board: LiaBoardPayloadServer | null;
  rejectedReason?: string;
  fallbackToText?: boolean;
}> {
  const analysis = analyzePedagogicalRequest(
    opts.refineInstruction
      ? `${opts.topic} — ${opts.refineInstruction}`
      : opts.topic,
    opts.complexity,
    opts.recentHistory || [],
    opts.gradeLevelHint
  );

  if (!analysis.shouldRenderBoard) {
    return {
      board: null,
      rejectedReason: analysis.rejectionReason,
      fallbackToText: true,
    };
  }

  const boardSystem =
    "Tu es une enseignante agrégée et illustratrice pédagogique pour LIA PRUNELLE. Tu réponds uniquement par un JSON strict valide produisant des schémas exacts, annotés, clairs et 100 % fidèles à la question de l'élève.";

  const cacheKey = computeServerBoardCacheKey(analysis.resolvedTopic, opts.complexity);

  const attemptGeneration = async (retryCorrectionNote?: string): Promise<{
    board: LiaBoardPayloadServer | null;
    verification: BoardVerificationResult;
  }> => {
    const prompt = buildBoardGenerationPrompt({
      analysis,
      complexity: opts.complexity,
      currentBoard: opts.currentBoard,
      refineInstruction: opts.refineInstruction,
      retryCorrectionNote,
    });

    const rawOutput = await opts.runSchemaModel(prompt, boardSystem);
    const cleanedJson = (rawOutput || '{}')
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(cleanedJson || '{}') as Record<string, unknown>;
    } catch {
      return {
        board: null,
        verification: {
          ok: false,
          confidence: 0,
          checksPassed: [],
          rejectionReason: 'JSON pédagogique invalide retourné par le modèle.',
        },
      };
    }

    const sanitized = sanitizeBoardPayload(
      parsed,
      analysis.resolvedTopic,
      opts.complexity,
      cacheKey
    );
    const verification = verifyBoardRelevanceAndCoherence(sanitized, analysis);
    return { board: sanitized, verification };
  };

  let attempt = await attemptGeneration();
  if (!attempt.verification.ok) {
    // One targeted retry with explicit self-correction instructions
    attempt = await attemptGeneration(attempt.verification.rejectionReason);
  }

  if (!attempt.board || !attempt.verification.ok) {
    return {
      board: null,
      rejectedReason:
        attempt.verification.rejectionReason ||
        'Impossible de garantir un schéma parfaitement fidèle à cette question.',
      fallbackToText: true,
    };
  }

  // Generate optional raster layer ONLY after schema relevance passes AND only for visual anatomy/geo subjects
  let imageDataUrl: string | undefined;
  if (
    opts.includeRaster !== false &&
    !opts.currentBoard &&
    analysis.visualStrategy === 'hybrid_raster_plus_svg' &&
    opts.runRasterModel &&
    attempt.board.imagePrompt &&
    attempt.board.imagePrompt.trim().length >= 12
  ) {
    imageDataUrl = await opts.runRasterModel(attempt.board.imagePrompt.trim());
  }

  const finalBoard: LiaBoardPayloadServer = {
    ...attempt.board,
    visualMode: imageDataUrl ? 'hybrid' : 'diagram',
    ...(imageDataUrl ? { imageDataUrl } : {}),
    pedagogicalCheck: {
      relevant: true,
      verifiedSubject: attempt.board.subject,
      confidence: attempt.verification.confidence,
      checksPassed: attempt.verification.checksPassed,
    },
  };

  return { board: finalBoard };
}

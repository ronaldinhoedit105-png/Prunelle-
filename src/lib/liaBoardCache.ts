import type { LiaBoardComplexity, LiaBoardPayload } from '../types/prunelle';

const BOARD_CACHE_NAME = 'prunelle-lia-boards-v2';
const MEMORY_BOARD_CACHE = new Map<string, LiaBoardPayload>();
const MAX_MEMORY_BOARDS = 16;

export function buildBoardCacheKey(topic: string, complexity: LiaBoardComplexity = 'standard'): string {
  const normalized = topic
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  let hash = 0;
  for (let i = 0; i < normalized.length; i++) {
    hash = (hash * 31 + normalized.charCodeAt(i)) | 0;
  }
  return `board_v2_${complexity}_${Math.abs(hash).toString(36)}_${normalized.slice(0, 24).replace(/\s+/g, '_')}`;
}

export async function getCachedLiaBoard(cacheKey: string): Promise<LiaBoardPayload | null> {
  if (!cacheKey) return null;
  const mem = MEMORY_BOARD_CACHE.get(cacheKey);
  if (mem) return mem;

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(BOARD_CACHE_NAME);
      const res = await cache.match(`/__lia_board/${encodeURIComponent(cacheKey)}`);
      if (res && res.ok) {
        const parsed = (await res.json()) as LiaBoardPayload;
        if (parsed && parsed.title && Array.isArray(parsed.steps)) {
          MEMORY_BOARD_CACHE.set(cacheKey, parsed);
          return parsed;
        }
      }
    } catch {
      // Ignore Cache API errors on restricted WebViews
    }
  }
  return null;
}

export async function setCachedLiaBoard(board: LiaBoardPayload): Promise<void> {
  if (!board || !board.cacheKey) return;
  if (MEMORY_BOARD_CACHE.size >= MAX_MEMORY_BOARDS) {
    const oldestKey = MEMORY_BOARD_CACHE.keys().next().value;
    if (oldestKey) MEMORY_BOARD_CACHE.delete(oldestKey);
  }
  MEMORY_BOARD_CACHE.set(board.cacheKey, board);

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(BOARD_CACHE_NAME);
      await cache.put(
        `/__lia_board/${encodeURIComponent(board.cacheKey)}`,
        new Response(JSON.stringify(board), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      );
    } catch {
      // Ignore storage quota / WebView cache limits
    }
  }
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Strips heavy inline base64 raster data URLs before persisting board metadata in Firestore
 * so Firestore documents stay compact (< 25 KB) while Cache API keeps the full raster locally.
 */
export function compactBoardForFirestore(board: LiaBoardPayload): Record<string, unknown> {
  const { imageDataUrl: _omitted, ...rest } = board;
  return stripUndefinedDeep({
    ...rest,
    visualMode: 'diagram',
  }) as unknown as Record<string, unknown>;
}

export interface BoardIntentDecision {
  trigger: boolean;
  isRefinement: boolean;
  complexity: LiaBoardComplexity;
  topicHint: string;
}

const CASUAL_CHAT_PATTERNS =
  /^(salut|coucou|hey|yo|bonjour|bonsoir|ca va|ça va|comment tu vas|merci|ok|d'accord|mdr|lol|haha|ptdr|tu es vraiment bete|t'es bete|t'es nul|tu me saoules|raconte une blague|bonne nuit)/i;

const REFINEMENT_PATTERNS =
  /\b(dessin plus simple|schema plus simple|schéma plus simple|plus simple|simplifie|moins complique|moins compliqué|plus de details|plus de détails|detaille davantage|détaille davantage|refais le dessin|refais le schema|refais le schéma|zoome sur|zoom sur|agrandis)\b/i;

const EXPLICIT_VISUAL_PATTERNS =
  /\b(explique[- ]moi|comment fonctionne|comment marche|comment ca marche|comment ça marche|schema|schéma|dessin|dessine|illustre|illustration|diagramme|carte de|carte du|frise chronologique|etape par etape|étape par étape|montre[- ]moi comment)\b/i;

const STEM_CONCEPT_PATTERNS =
  /\b(coeur humain|cœur humain|coeur|circulation sanguine|poumon|cellule|adn|mitose|photosynthese|photosynthèse|neurone|cerveau|rein|digestion|systeme solaire|système solaire|volcan|tectonique|cycle de l'eau|circuit electrique|circuit électrique|tension|courant|resistance|résistance|atome|molecule|molécule|gravite|gravité|force|optique|prisme|pythagore|thales|thalès|triangle|trigonometrie|trigonométrie|equation|équation|derivee|dérivée|fonction|vecteur|fraction|pourcentage|empire|revolution francaise|révolution française|seconde guerre|carte|continents|algorithme|reseau|réseau|moteur)\b/i;

export function detectVisualBoardIntent(
  rawText: string,
  mode: string,
  hasActiveBoard: boolean,
  hasImage = false
): BoardIntentDecision {
  const clean = (rawText || '').trim();
  if (clean.length < 4) {
    return { trigger: false, isRefinement: false, complexity: 'standard', topicHint: '' };
  }

  const normalized = clean
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (hasActiveBoard && REFINEMENT_PATTERNS.test(clean)) {
    const complexity: LiaBoardComplexity =
      /simple|simplifie|facile|debutant|débutant/.test(normalized)
        ? 'simple'
        : /detail|approfond|complet/.test(normalized)
        ? 'detaille'
        : 'standard';
    return {
      trigger: true,
      isRefinement: true,
      complexity,
      topicHint: clean,
    };
  }

  if (CASUAL_CHAT_PATTERNS.test(normalized) && !EXPLICIT_VISUAL_PATTERNS.test(clean) && !STEM_CONCEPT_PATTERNS.test(clean)) {
    return { trigger: false, isRefinement: false, complexity: 'standard', topicHint: '' };
  }

  // Personal / emotional / relationship prompts shouldn't generate school diagrams unless explicitly asked for a visual
  const isPersonalTopic =
    /\b(mon ex|mon copain|ma copine|mon crush|mon pote|triste|deprime|déprimé|stresse|stressé|jaloux|rupture|amoureux|amoureuse|engueule|engueulé|solitude)\b/i.test(
      normalized
    ) && !EXPLICIT_VISUAL_PATTERNS.test(clean);
  if (isPersonalTopic) {
    return { trigger: false, isRefinement: false, complexity: 'standard', topicHint: '' };
  }

  const hasExplicitVisual = EXPLICIT_VISUAL_PATTERNS.test(clean);
  const hasStemConcept =
    STEM_CONCEPT_PATTERNS.test(clean) ||
    /[0-9a-z]\s*[+=×÷*^]\s*[0-9a-z]/i.test(clean) ||
    /(?:^|\s)\d{1,3}\s+[-/]\s+\d{1,3}(?:\s|$)/.test(clean);

  // Abstract literary/essay tasks without visual mechanisms should stay clean text explanations
  const isAbstractEssay =
    /\b(dissertation|philosophie|poeme|redaction|lettre de motivation|orthographe|conjugaison|grammaire|resume ce texte)\b/i.test(
      normalized
    ) && !/\b(schema|frise|carte|tableau|diagramme)\b/i.test(normalized);
  if (isAbstractEssay) {
    return { trigger: false, isRefinement: false, complexity: 'standard', topicHint: '' };
  }

  if (hasExplicitVisual && (hasStemConcept || mode === 'explain' || mode === 'homework' || hasImage || clean.length >= 16)) {
    const complexity: LiaBoardComplexity =
      /simple|facile|debutant|enfant|base/.test(normalized)
        ? 'simple'
        : /detail|approfond|avance|complet/.test(normalized)
        ? 'detaille'
        : 'standard';
    return {
      trigger: true,
      isRefinement: false,
      complexity,
      topicHint: clean,
    };
  }

  if (mode === 'explain' && clean.length >= 12) {
    return {
      trigger: true,
      isRefinement: false,
      complexity: 'standard',
      topicHint: clean,
    };
  }

  if (
    mode === 'homework' &&
    (hasImage ||
      hasStemConcept ||
      /\b(explique|comprends|exercice|calcul|calcule|equation|theoreme|formule|resous|resoudre|pourquoi|comment|geometrie|biologie|physique|histoire|chimie)\b/i.test(
        normalized
      ))
  ) {
    return {
      trigger: true,
      isRefinement: false,
      complexity: 'standard',
      topicHint: clean,
    };
  }

  if (hasStemConcept && /\?|\b(pourquoi|comment|c'est quoi|qu'est-ce|resous|calcule)\b/i.test(normalized)) {
    return {
      trigger: true,
      isRefinement: false,
      complexity: 'standard',
      topicHint: clean,
    };
  }

  return { trigger: false, isRefinement: false, complexity: 'standard', topicHint: '' };
}

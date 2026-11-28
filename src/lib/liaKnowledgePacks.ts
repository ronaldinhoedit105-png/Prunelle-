import { resolveApiUrl } from './apiClient';
import type {
  LiaKnowledgeChunk,
  LiaKnowledgePackBundle,
  LiaKnowledgePackId,
  LiaKnowledgePackLocalState,
} from '../types/prunelle';
import {
  LIA_KNOWLEDGE_PACKS_META,
  isValidKnowledgePackId,
} from './liaOfflineCatalog';

const PACKS_STORAGE_KEY = 'prunelle_lia_knowledge_packs_v1';
const PACK_DATA_PREFIX = 'prunelle_lia_pack_bundle_v1_';

const FRENCH_RAG_STOPWORDS = new Set([
  'avec', 'pour', 'dans', 'mais', 'donc', 'quoi', 'comment', 'pourquoi', 'quand',
  'vous', 'nous', 'elles', 'cette', 'cela', 'tout', 'tous', 'toutes', 'etre',
  'avoir', 'faire', 'dire', 'plus', 'moins', 'tres', 'bien', 'aussi', 'encore',
  'parce', 'comme', 'entre', 'sans', 'sous', 'chez', 'dont', 'quel', 'quelle',
  'suis', 'etais', 'serai', 'peux', 'veux', 'vais', 'fais', 'sais', 'salut',
  'explique', 'moi', 'mon', 'ton', 'son', 'une', 'des', 'les', 'est', 'sont',
]);

export function normalizeFrenchText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function tokenizeForRag(input: string): string[] {
  return normalizeFrenchText(input)
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && !FRENCH_RAG_STOPWORDS.has(tok));
}

export async function computeSha256Hex(text: string): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const buf = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '';
}

export function readInstalledPackStates(): Record<LiaKnowledgePackId, LiaKnowledgePackLocalState> {
  const initial = {} as Record<LiaKnowledgePackId, LiaKnowledgePackLocalState>;
  for (const meta of LIA_KNOWLEDGE_PACKS_META) {
    initial[meta.id] = {
      packId: meta.id,
      installed: false,
      downloading: false,
      progressPct: 0,
      sizeBytes: meta.estimatedBytes,
      version: meta.version,
      updatedAt: 0,
    };
  }
  if (typeof window === 'undefined') return initial;
  try {
    const raw = window.localStorage.getItem(PACKS_STORAGE_KEY);
    if (!raw) return initial;
    const parsed = JSON.parse(raw) as Record<string, Partial<LiaKnowledgePackLocalState>>;
    for (const meta of LIA_KNOWLEDGE_PACKS_META) {
      const saved = parsed[meta.id];
      if (saved && typeof saved === 'object') {
        const hasBundle = Boolean(window.localStorage.getItem(`${PACK_DATA_PREFIX}${meta.id}`));
        initial[meta.id] = {
          packId: meta.id,
          installed: Boolean(saved.installed && hasBundle),
          downloading: false,
          progressPct: saved.installed && hasBundle ? 100 : 0,
          sizeBytes: typeof saved.sizeBytes === 'number' ? saved.sizeBytes : meta.estimatedBytes,
          version: typeof saved.version === 'string' ? saved.version : meta.version,
          sha256: typeof saved.sha256 === 'string' ? saved.sha256 : undefined,
          updatedAt: typeof saved.updatedAt === 'number' ? saved.updatedAt : 0,
        };
      }
    }
  } catch {
    // Ignore corrupted storage
  }
  return initial;
}

function persistPackStates(states: Record<LiaKnowledgePackId, LiaKnowledgePackLocalState>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PACKS_STORAGE_KEY, JSON.stringify(states));
  } catch {
    // Ignore quota failure
  }
}

export function saveKnowledgePackBundleLocally(bundle: LiaKnowledgePackBundle): LiaKnowledgePackLocalState {
  if (!isValidKnowledgePackId(bundle.id)) {
    throw new Error(`Pack inconnu: ${bundle.id}`);
  }
  const serialized = JSON.stringify(bundle);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(`${PACK_DATA_PREFIX}${bundle.id}`, serialized);
  }
  const sizeBytes = new TextEncoder().encode(serialized).length;
  const state: LiaKnowledgePackLocalState = {
    packId: bundle.id,
    installed: true,
    downloading: false,
    progressPct: 100,
    sizeBytes,
    version: bundle.version,
    sha256: bundle.sha256,
    updatedAt: Date.now(),
  };
  const all = readInstalledPackStates();
  all[bundle.id] = state;
  persistPackStates(all);
  return state;
}

export function deleteKnowledgePackLocally(packId: LiaKnowledgePackId): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(`${PACK_DATA_PREFIX}${packId}`);
  }
  const all = readInstalledPackStates();
  const meta = LIA_KNOWLEDGE_PACKS_META.find((p) => p.id === packId);
  all[packId] = {
    packId,
    installed: false,
    downloading: false,
    progressPct: 0,
    sizeBytes: meta?.estimatedBytes || 0,
    version: meta?.version || '1.0.0',
    updatedAt: Date.now(),
  };
  persistPackStates(all);
}

export function loadInstalledKnowledgePackBundles(): LiaKnowledgePackBundle[] {
  if (typeof window === 'undefined') return [];
  const bundles: LiaKnowledgePackBundle[] = [];
  for (const meta of LIA_KNOWLEDGE_PACKS_META) {
    try {
      const raw = window.localStorage.getItem(`${PACK_DATA_PREFIX}${meta.id}`);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as LiaKnowledgePackBundle;
      if (parsed && Array.isArray(parsed.chunks)) {
        bundles.push(parsed);
      }
    } catch {
      // Skip malformed bundle
    }
  }
  return bundles;
}

export async function downloadKnowledgePackFromServer(
  packId: LiaKnowledgePackId,
  onProgress?: (pct: number) => void
): Promise<LiaKnowledgePackLocalState> {
  onProgress?.(10);
  const res = await fetch(resolveApiUrl(`/api/lia-offline/packs/${encodeURIComponent(packId)}`));
  if (!res.ok) {
    throw new Error(`Téléchargement du pack ${packId} impossible (HTTP ${res.status}).`);
  }
  onProgress?.(55);
  const bundle = (await res.json()) as LiaKnowledgePackBundle;
  if (!bundle || !Array.isArray(bundle.chunks) || bundle.chunks.length === 0) {
    throw new Error('Contenu du pack invalide.');
  }

  // Verify SHA-256 of canonical payload if WebCrypto is available
  if (bundle.sha256 && typeof window !== 'undefined' && window.crypto?.subtle) {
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
    const computed = await computeSha256Hex(canonical);
    if (computed && computed !== bundle.sha256) {
      throw new Error(`Intégrité SHA-256 invalide pour le pack ${packId}.`);
    }
  }

  onProgress?.(90);
  const saved = saveKnowledgePackBundleLocally(bundle);
  onProgress?.(100);
  return saved;
}

export interface RagRetrievedPassage {
  chunk: LiaKnowledgeChunk;
  packTitle: string;
  score: number;
}

/**
 * Pure TypeScript BM25-inspired local retriever over installed knowledge packs.
 * Runs 100% offline in < 2ms with zero external calls.
 */
export function searchKnowledgePacks(
  queryText: string,
  bundles: LiaKnowledgePackBundle[],
  options: { maxResults?: number; maxTotalChars?: number } = {}
): RagRetrievedPassage[] {
  const maxResults = options.maxResults ?? 3;
  const maxTotalChars = options.maxTotalChars ?? 1600;
  const queryTokens = tokenizeForRag(queryText);
  if (queryTokens.length === 0 || bundles.length === 0) return [];

  const allChunks: Array<{ chunk: LiaKnowledgeChunk; packTitle: string; tokens: string[]; titleNorm: string }> = [];
  for (const b of bundles) {
    for (const chunk of b.chunks) {
      const combined = `${chunk.title} ${chunk.keywords.join(' ')} ${chunk.content}`;
      allChunks.push({
        chunk,
        packTitle: b.title,
        tokens: tokenizeForRag(combined),
        titleNorm: normalizeFrenchText(`${chunk.title} ${chunk.keywords.join(' ')}`),
      });
    }
  }
  if (allChunks.length === 0) return [];

  const avgLen =
    allChunks.reduce((sum, item) => sum + item.tokens.length, 0) / Math.max(1, allChunks.length);
  const N = allChunks.length;
  const k1 = 1.4;
  const bParam = 0.75;

  // Document frequencies for query tokens
  const dfMap = new Map<string, number>();
  for (const qTok of new Set(queryTokens)) {
    let df = 0;
    for (const doc of allChunks) {
      if (doc.tokens.some((t) => t === qTok || t.startsWith(qTok) || qTok.startsWith(t))) {
        df += 1;
      }
    }
    dfMap.set(qTok, df);
  }

  const scored: RagRetrievedPassage[] = [];
  for (const doc of allChunks) {
    let score = 0;
    const dl = Math.max(1, doc.tokens.length);
    for (const qTok of queryTokens) {
      let tf = 0;
      for (const dt of doc.tokens) {
        if (dt === qTok) tf += 1;
        else if (dt.length >= 4 && qTok.length >= 4 && (dt.startsWith(qTok) || qTok.startsWith(dt))) {
          tf += 0.65;
        }
      }
      if (tf === 0) continue;
      const df = dfMap.get(qTok) || 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - bParam + bParam * (dl / avgLen))));
      score += bm25;
      if (doc.titleNorm.includes(qTok)) {
        score += 1.25;
      }
    }
    if (score > 0.35) {
      scored.push({
        chunk: doc.chunk,
        packTitle: doc.packTitle,
        score: Number(score.toFixed(3)),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const selected: RagRetrievedPassage[] = [];
  let charBudget = 0;
  for (const item of scored) {
    if (selected.length >= maxResults) break;
    const len = item.chunk.title.length + item.chunk.content.length + 24;
    if (selected.length > 0 && charBudget + len > maxTotalChars) continue;
    selected.push(item);
    charBudget += len;
  }
  return selected;
}

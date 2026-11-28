import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from './firebase';
import { readSwrCache, writeSwrCache } from './mediaCache';
import { authFetch } from './apiClient';
import type {
  UserMemoryItem,
  UserMemorySource,
  UserMemoryType,
} from '../types/prunelle';

export const USER_MEMORIES_COLLECTION = 'userMemories';

export const USER_MEMORY_CATEGORIES = [
  'Préférence',
  'Fait marquant',
  'Habitudes',
  'Identité',
  'Goûts',
  'Passions',
  'Objectifs',
  'Événements',
  'Relations',
  'Études',
  'Projet',
] as const;

export interface UserMemoryCandidate {
  category: string;
  fact: string;
  memoryType?: UserMemoryType;
  importance?: number;
  tags?: string[];
}

export interface ExtractedMemoryContext {
  relevantMemories: UserMemoryItem[];
  promptMemories: string[];
  preferences: string[];
  highlights: string[];
  habits: string[];
  goalsAndRelations: string[];
  matchedMemoryIds: string[];
  contextSummary: string;
}

const FRENCH_STOPWORDS = new Set([
  'avec', 'pour', 'dans', 'mais', 'donc', 'quoi', 'comment', 'pourquoi', 'quand',
  'vous', 'nous', 'elles', 'cette', 'cela', 'tout', 'tous', 'toutes', 'etre',
  'avoir', 'faire', 'dire', 'plus', 'moins', 'tres', 'bien', 'aussi', 'encore',
  'parce', 'comme', 'entre', 'sans', 'sous', 'chez', 'dont', 'quel', 'quelle',
  'suis', 'etais', 'serai', 'peux', 'veux', 'vais', 'fais', 'sais', 'salut',
  'bonjour', 'coucou', 'merci', 'alors', 'depuis', 'toujours', 'jamais', 'rien',
]);

const migratedSessionUids = new Set<string>();
const lastRecallUpdateById = new Map<string, number>();

export function normalizeMemoryText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeMemoryKeywords(text: string): string[] {
  const clean = normalizeMemoryText(text);
  const rawTokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !FRENCH_STOPWORDS.has(t));
  return Array.from(new Set(rawTokens));
}

export function inferMemoryType(category: string, explicit?: string): UserMemoryType {
  if (
    explicit === 'preference' ||
    explicit === 'fact' ||
    explicit === 'habit' ||
    explicit === 'goal' ||
    explicit === 'relationship'
  ) {
    return explicit;
  }
  const norm = normalizeMemoryText(category);
  if (norm.includes('habitud') || norm.includes('routine') || norm.includes('quotidien')) {
    return 'habit';
  }
  if (norm.includes('pref') || norm.includes('gout') || norm.includes('passion') || norm.includes('style')) {
    return 'preference';
  }
  if (norm.includes('objectif') || norm.includes('projet') || norm.includes('etude') || norm.includes('but')) {
    return 'goal';
  }
  if (norm.includes('relation') || norm.includes('famille') || norm.includes('ami')) {
    return 'relationship';
  }
  return 'fact';
}

export function inferMemoryImportance(
  category: string,
  memoryType: UserMemoryType,
  explicit?: number
): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit)) {
    return Math.min(5, Math.max(1, Math.round(explicit)));
  }
  const norm = normalizeMemoryText(category);
  if (norm.includes('identit') || norm.includes('fait marquant')) return 5;
  if (memoryType === 'fact' || memoryType === 'goal' || memoryType === 'relationship') return 4;
  if (memoryType === 'habit' || memoryType === 'preference') return 3;
  return 3;
}

export function buildMemoryTags(category: string, fact: string, explicitTags?: string[]): string[] {
  const merged = new Set<string>();
  if (Array.isArray(explicitTags)) {
    for (const tag of explicitTags) {
      const clean = normalizeMemoryText(String(tag || '')).slice(0, 32);
      if (clean.length >= 2) merged.add(clean);
      if (merged.size >= 8) break;
    }
  }
  for (const tok of tokenizeMemoryKeywords(`${category} ${fact}`)) {
    if (merged.size >= 8) break;
    merged.add(tok.slice(0, 32));
  }
  return Array.from(merged).slice(0, 8);
}

function getTimestampMillis(ts?: Timestamp | Date | null): number {
  if (!ts) return Date.now();
  if (ts instanceof Date) return ts.getTime();
  if (typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

function sortMemoriesDesc(items: UserMemoryItem[]): UserMemoryItem[] {
  return [...items].sort((a, b) => {
    const tA = getTimestampMillis(a.updatedAt || a.createdAt);
    const tB = getTimestampMillis(b.updatedAt || b.createdAt);
    return tB - tA;
  });
}

function getSwrKey(uid: string): string {
  return `prunelle_swr_user_memories_${uid}`;
}

export function readCachedUserMemories(uid: string): UserMemoryItem[] {
  const swr = readSwrCache<UserMemoryItem[]>(getSwrKey(uid), 86_400_000);
  return Array.isArray(swr?.data) ? swr.data : [];
}

/**
 * Migrate any existing memories previously stored under `users/{uid}/liaMemory`
 * into the top-level `userMemories` collection once per session.
 */
export async function migrateLegacyLiaMemories(
  uid: string,
  currentUserMemories: UserMemoryItem[]
): Promise<UserMemoryItem[]> {
  if (!uid || migratedSessionUids.has(uid)) return [];
  migratedSessionUids.add(uid);

  try {
    const legacySnap = await getDocs(
      query(collection(db, 'users', uid, 'liaMemory'), where('ownerId', '==', uid), limit(80))
    );
    if (legacySnap.empty) return [];

    const existingFacts = new Set(currentUserMemories.map((m) => normalizeMemoryText(m.fact)));
    const migratedItems: UserMemoryItem[] = [];

    for (const d of legacySnap.docs) {
      const data = d.data() as Partial<UserMemoryItem>;
      const fact = typeof data.fact === 'string' ? data.fact.trim().slice(0, 280) : '';
      if (!fact) continue;
      const normFact = normalizeMemoryText(fact);
      if (existingFacts.has(normFact)) continue;
      existingFacts.add(normFact);

      const category = (typeof data.category === 'string' ? data.category.trim() : 'Préférence').slice(0, 40) || 'Préférence';
      const memId = generateSafeId('mem');
      const memoryType = inferMemoryType(category);
      const importance = inferMemoryImportance(category, memoryType);
      const tags = buildMemoryTags(category, fact);

      await setDoc(doc(db, USER_MEMORIES_COLLECTION, memId), {
        id: memId,
        ownerId: uid,
        category,
        fact,
        memoryType,
        importance,
        tags,
        source: 'migrated' satisfies UserMemorySource,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      migratedItems.push({
        id: memId,
        ownerId: uid,
        category,
        fact,
        memoryType,
        importance,
        tags,
        source: 'migrated',
        createdAt: new Date(),
      });
    }

    return migratedItems;
  } catch {
    return [];
  }
}

export function subscribeToUserMemories(
  uid: string,
  onUpdate: (memories: UserMemoryItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cached = readCachedUserMemories(uid);
  if (cached.length > 0) {
    onUpdate(cached);
  }

  let migrationAttempted = false;

  const q = query(
    collection(db, USER_MEMORIES_COLLECTION),
    where('ownerId', '==', uid),
    limit(150)
  );

  return onSnapshot(
    q,
    (snap) => {
      const list = sortMemoriesDesc(snap.docs.map((d) => d.data() as UserMemoryItem));
      writeSwrCache(getSwrKey(uid), list);
      onUpdate(list);

      if (!migrationAttempted) {
        migrationAttempted = true;
        void migrateLegacyLiaMemories(uid, list).then((migrated) => {
          if (migrated.length > 0) {
            const combined = sortMemoriesDesc([...migrated, ...list]);
            writeSwrCache(getSwrKey(uid), combined);
            onUpdate(combined);
          }
        });
      }
    },
    (err) => {
      if (isOfflineFirestoreError(err)) {
        const offlineCached = readCachedUserMemories(uid);
        if (offlineCached.length > 0) {
          onUpdate(offlineCached);
        }
        return;
      }
      if (onError) {
        onError(err);
      } else {
        handleFirestoreError(err, OperationType.LIST, USER_MEMORIES_COLLECTION);
      }
    }
  );
}

export async function saveExtractedUserMemories(
  uid: string,
  incoming: UserMemoryCandidate[],
  existingMemories: UserMemoryItem[],
  source: UserMemorySource = 'text'
): Promise<UserMemoryItem[]> {
  if (!uid || !Array.isArray(incoming) || incoming.length === 0) return [];

  const existingNorm = new Set(existingMemories.map((m) => normalizeMemoryText(m.fact)));
  const saved: UserMemoryItem[] = [];

  for (const raw of incoming.slice(0, 3)) {
    const cleanFact = (raw.fact || '').trim().slice(0, 280);
    if (cleanFact.length < 3) continue;

    const normFact = normalizeMemoryText(cleanFact);
    if (existingNorm.has(normFact)) continue;
    existingNorm.add(normFact);

    const category = (raw.category || 'Préférence').trim().slice(0, 40) || 'Préférence';
    const memoryType = inferMemoryType(category, raw.memoryType);
    const importance = inferMemoryImportance(category, memoryType, raw.importance);
    const tags = buildMemoryTags(category, cleanFact, raw.tags);
    const memId = generateSafeId('mem');

    const payload = {
      id: memId,
      ownerId: uid,
      category,
      fact: cleanFact,
      memoryType,
      importance,
      tags,
      source,
      createdAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, USER_MEMORIES_COLLECTION, memId), payload);
      saved.push({
        id: memId,
        ownerId: uid,
        category,
        fact: cleanFact,
        memoryType,
        importance,
        tags,
        source,
        createdAt: new Date(),
      });
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(err, OperationType.CREATE, `${USER_MEMORIES_COLLECTION}/${memId}`);
      }
    }
  }

  return saved;
}

export async function addManualUserMemory(
  uid: string,
  input: {
    category: string;
    fact: string;
    memoryType?: UserMemoryType;
    importance?: number;
  }
): Promise<UserMemoryItem> {
  const memId = generateSafeId('mem');
  const category = input.category.trim().slice(0, 40) || 'Préférence';
  const fact = input.fact.trim().slice(0, 280);
  const memoryType = inferMemoryType(category, input.memoryType);
  const importance = inferMemoryImportance(category, memoryType, input.importance);
  const tags = buildMemoryTags(category, fact);

  try {
    await setDoc(doc(db, USER_MEMORIES_COLLECTION, memId), {
      id: memId,
      ownerId: uid,
      category,
      fact,
      memoryType,
      importance,
      tags,
      source: 'manual' satisfies UserMemorySource,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${USER_MEMORIES_COLLECTION}/${memId}`);
  }

  return {
    id: memId,
    ownerId: uid,
    category,
    fact,
    memoryType,
    importance,
    tags,
    source: 'manual',
    createdAt: new Date(),
  };
}

export async function updateUserMemory(
  memId: string,
  input: {
    category: string;
    fact: string;
    memoryType?: UserMemoryType;
    importance?: number;
  }
): Promise<void> {
  const category = input.category.trim().slice(0, 40) || 'Préférence';
  const fact = input.fact.trim().slice(0, 280);
  if (!fact) return;
  const memoryType = inferMemoryType(category, input.memoryType);
  const importance = inferMemoryImportance(category, memoryType, input.importance);
  const tags = buildMemoryTags(category, fact);

  try {
    await updateDoc(doc(db, USER_MEMORIES_COLLECTION, memId), {
      category,
      fact,
      memoryType,
      importance,
      tags,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineFirestoreError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, `${USER_MEMORIES_COLLECTION}/${memId}`);
    }
  }
}

export async function deleteUserMemory(uid: string, memId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, USER_MEMORIES_COLLECTION, memId));
    // Also clean legacy mirror silently if an item originated before migration
    await deleteDoc(doc(db, 'users', uid, 'liaMemory', memId)).catch(() => {});
  } catch (err) {
    if (!isOfflineFirestoreError(err)) {
      handleFirestoreError(err, OperationType.DELETE, `${USER_MEMORIES_COLLECTION}/${memId}`);
    }
  }
}

export async function clearAllUserMemories(
  uid: string,
  memories: UserMemoryItem[]
): Promise<void> {
  if (memories.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const mem of memories) {
      batch.delete(doc(db, USER_MEMORIES_COLLECTION, mem.id));
    }
    await batch.commit();

    // Clear SWR cache immediately
    writeSwrCache(getSwrKey(uid), []);

    // Best-effort cleanup of any legacy items
    const legacySnap = await getDocs(
      query(collection(db, 'users', uid, 'liaMemory'), where('ownerId', '==', uid), limit(100))
    ).catch(() => null);
    if (legacySnap && !legacySnap.empty) {
      const legacyBatch = writeBatch(db);
      legacySnap.docs.forEach((d) => legacyBatch.delete(d.ref));
      await legacyBatch.commit().catch(() => {});
    }
  } catch (err) {
    if (!isOfflineFirestoreError(err)) {
      handleFirestoreError(err, OperationType.DELETE, USER_MEMORIES_COLLECTION);
    }
  }
}

export function markUserMemoriesRecalled(memoryIds: string[]): void {
  if (!Array.isArray(memoryIds) || memoryIds.length === 0) return;
  const now = Date.now();
  const COOLDOWN_MS = 10 * 60 * 1000;

  for (const id of memoryIds.slice(0, 5)) {
    const prev = lastRecallUpdateById.get(id) || 0;
    if (now - prev < COOLDOWN_MS) continue;
    lastRecallUpdateById.set(id, now);
    void updateDoc(doc(db, USER_MEMORIES_COLLECTION, id), {
      lastRecalledAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

/**
 * Contextual Memory Extraction Function:
 * Scores and selects the most relevant preferences, key highlights (faits marquants),
 * habits, goals, and relationships from `userMemories` based on the active prompt
 * and recent turns, so LIA recalls previously shared details naturally.
 */
export function extractUserMemoryContext(
  memories: UserMemoryItem[],
  currentInput: string,
  recentHistory: Array<{ role: string; text: string }> = [],
  maxTotal = 24
): ExtractedMemoryContext {
  if (!Array.isArray(memories) || memories.length === 0) {
    return {
      relevantMemories: [],
      promptMemories: [],
      preferences: [],
      highlights: [],
      habits: [],
      goalsAndRelations: [],
      matchedMemoryIds: [],
      contextSummary: '',
    };
  }

  const recentSnippet = recentHistory
    .slice(-3)
    .map((h) => h.text || '')
    .join(' ');
  const queryTokens = tokenizeMemoryKeywords(`${currentInput} ${recentSnippet}`);
  const now = Date.now();

  const scored = memories.map((mem) => {
    const type = inferMemoryType(mem.category, mem.memoryType);
    const importance = inferMemoryImportance(mem.category, type, mem.importance);
    const tags = Array.isArray(mem.tags) && mem.tags.length > 0
      ? mem.tags
      : buildMemoryTags(mem.category, mem.fact);
    const normalizedFact = normalizeMemoryText(`${mem.category} ${mem.fact}`);

    let matchHits = 0;
    for (const tok of queryTokens) {
      if (tags.includes(tok) || normalizedFact.includes(tok)) {
        matchHits += 1;
      }
    }

    const ageDays = Math.max(0, (now - getTimestampMillis(mem.updatedAt || mem.createdAt)) / 86_400_000);
    const recencyBoost = ageDays <= 3 ? 1.5 : ageDays <= 14 ? 0.8 : 0.2;
    const coreBoost =
      normalizeMemoryText(mem.category).includes('identit') || importance >= 5
        ? 3.2
        : type === 'preference' || type === 'habit' || type === 'fact'
        ? 1.4
        : 1.0;

    const score = matchHits * 4.5 + importance * 1.1 + coreBoost + recencyBoost;
    return { mem, type, importance, matchHits, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const selected = scored.slice(0, maxTotal);

  const preferences: string[] = [];
  const highlights: string[] = [];
  const habits: string[] = [];
  const goalsAndRelations: string[] = [];
  const promptMemories: string[] = [];
  const matchedMemoryIds: string[] = [];

  for (const item of selected) {
    const { mem, type, matchHits } = item;
    const formattedLine = `${mem.category}: ${mem.fact}`;
    promptMemories.push(formattedLine);

    if (matchHits > 0) {
      matchedMemoryIds.push(mem.id);
    }

    if (type === 'preference') {
      preferences.push(formattedLine);
    } else if (type === 'habit') {
      habits.push(formattedLine);
    } else if (type === 'fact') {
      highlights.push(formattedLine);
    } else {
      goalsAndRelations.push(formattedLine);
    }
  }

  const sections: string[] = [];
  if (preferences.length > 0) {
    sections.push(`Préférences & goûts : ${preferences.slice(0, 8).join(' ; ')}`);
  }
  if (highlights.length > 0) {
    sections.push(`Faits marquants & vécu : ${highlights.slice(0, 8).join(' ; ')}`);
  }
  if (habits.length > 0) {
    sections.push(`Habitudes & rythme : ${habits.slice(0, 6).join(' ; ')}`);
  }
  if (goalsAndRelations.length > 0) {
    sections.push(`Objectifs, relations & projets : ${goalsAndRelations.slice(0, 6).join(' ; ')}`);
  }

  return {
    relevantMemories: selected.map((s) => s.mem),
    promptMemories,
    preferences,
    highlights,
    habits,
    goalsAndRelations,
    matchedMemoryIds,
    contextSummary: sections.join('\n'),
  };
}

/**
 * Calls the backend AI extractor for a conversation snippet when explicit or async
 * memory extraction is requested.
 */
export async function requestServerMemoryExtraction(opts: {
  userMessage: string;
  assistantReply?: string;
  existingMemories: UserMemoryItem[];
  userName?: string;
}): Promise<UserMemoryCandidate[]> {
  try {
    const res = await authFetch('/api/lia/memories/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userMessage: opts.userMessage,
        assistantReply: opts.assistantReply || '',
        existingMemories: opts.existingMemories.slice(0, 35).map((m) => `${m.category}: ${m.fact}`),
        userName: opts.userName,
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { memories?: UserMemoryCandidate[] };
    return Array.isArray(data.memories) ? data.memories : [];
  } catch {
    return [];
  }
}

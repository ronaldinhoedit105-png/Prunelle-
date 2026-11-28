import type {
  LiaOfflineEncryptedMemoryItem,
  UserMemoryType,
} from '../types/prunelle';
import { inferMemoryType } from './userMemoryService';
import { normalizeFrenchText, tokenizeForRag } from './liaKnowledgePacks';

const MEMORY_KEY_PREFIX = 'prunelle_lia_offline_memkey_v1_';
const MEMORY_STORE_PREFIX = 'prunelle_lia_offline_memories_v1_';

interface EncryptedMemoryEnvelope {
  v: 1;
  alg: 'AES-GCM-256';
  iv: string;
  ct: string;
  updatedAt: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function getCryptoSubtle(): SubtleCrypto | null {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto.subtle;
  }
  return null;
}

function getRandomValues(arr: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(arr);
}

function getOrCreateDeviceMemoryKeyBytes(uid: string, customKeyStore?: Map<string, string>): Uint8Array {
  const keyName = `${MEMORY_KEY_PREFIX}${uid}`;
  const storage = getStorage();
  const existing = customKeyStore ? customKeyStore.get(keyName) : storage?.getItem(keyName);
  if (existing) {
    try {
      const parsed = base64ToBytes(existing);
      if (parsed.length === 32) return parsed;
    } catch {
      // Regenerate below
    }
  }
  const secret = getRandomValues(new Uint8Array(32));
  const encoded = bytesToBase64(secret);
  if (customKeyStore) customKeyStore.set(keyName, encoded);
  else storage?.setItem(keyName, encoded);
  return secret;
}

async function importAes256Key(rawKeyBytes: Uint8Array): Promise<CryptoKey> {
  const subtle = getCryptoSubtle();
  if (!subtle) {
    throw new Error('WebCrypto AES-GCM indisponible dans cet environnement.');
  }
  return subtle.importKey(
    'raw',
    rawKeyBytes.buffer.slice(rawKeyBytes.byteOffset, rawKeyBytes.byteOffset + rawKeyBytes.byteLength) as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptLocalMemoryPayload(
  uid: string,
  items: LiaOfflineEncryptedMemoryItem[],
  customStores?: { keyStore?: Map<string, string> }
): Promise<EncryptedMemoryEnvelope> {
  const subtle = getCryptoSubtle();
  if (!subtle) {
    throw new Error('Chiffrement local AES-GCM indisponible.');
  }
  const rawKey = getOrCreateDeviceMemoryKeyBytes(uid, customStores?.keyStore);
  const aesKey = await importAes256Key(rawKey);
  const iv = getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(items));
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    encoded
  );
  return {
    v: 1,
    alg: 'AES-GCM-256',
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: Date.now(),
  };
}

export async function decryptLocalMemoryPayload(
  uid: string,
  envelope: EncryptedMemoryEnvelope,
  customStores?: { keyStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  const subtle = getCryptoSubtle();
  if (!subtle) {
    throw new Error('Déchiffrement local AES-GCM indisponible.');
  }
  const rawKey = getOrCreateDeviceMemoryKeyBytes(uid, customStores?.keyStore);
  const aesKey = await importAes256Key(rawKey);
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    ct.buffer as ArrayBuffer
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as LiaOfflineEncryptedMemoryItem[];
  return Array.isArray(parsed) ? parsed : [];
}

export async function loadEncryptedOfflineMemories(
  uid: string,
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  if (!uid) return [];
  const storeKey = `${MEMORY_STORE_PREFIX}${uid}`;
  const storage = getStorage();
  const raw = customStores?.dataStore ? customStores.dataStore.get(storeKey) : storage?.getItem(storeKey);
  if (!raw) return [];
  try {
    const envelope = JSON.parse(raw) as EncryptedMemoryEnvelope;
    if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.ct) return [];
    return await decryptLocalMemoryPayload(uid, envelope, customStores);
  } catch {
    return [];
  }
}

export async function saveEncryptedOfflineMemories(
  uid: string,
  items: LiaOfflineEncryptedMemoryItem[],
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<void> {
  if (!uid) return;
  const trimmed = items.slice(0, 120);
  const envelope = await encryptLocalMemoryPayload(uid, trimmed, customStores);
  const serialized = JSON.stringify(envelope);
  const storeKey = `${MEMORY_STORE_PREFIX}${uid}`;
  if (customStores?.dataStore) {
    customStores.dataStore.set(storeKey, serialized);
  } else {
    getStorage()?.setItem(storeKey, serialized);
  }
}

export async function addOfflineEncryptedMemory(
  uid: string,
  input: {
    category: string;
    fact: string;
    memoryType?: UserMemoryType;
    importance?: number;
    source?: 'offline_text' | 'offline_voice' | 'manual';
  },
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  const cleanFact = input.fact.trim().slice(0, 260);
  if (!cleanFact) return loadEncryptedOfflineMemories(uid, customStores);
  const existing = await loadEncryptedOfflineMemories(uid, customStores);
  const normNew = normalizeFrenchText(cleanFact);
  const duplicate = existing.find((item) => normalizeFrenchText(item.fact) === normNew);
  if (duplicate) return existing;

  const now = Date.now();
  const nextItem: LiaOfflineEncryptedMemoryItem = {
    id: `omem_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    category: input.category.trim().slice(0, 40) || 'Fait marquant',
    fact: cleanFact,
    memoryType: input.memoryType || inferMemoryType(input.category),
    importance: Math.max(1, Math.min(5, input.importance ?? 3)),
    source: input.source || 'manual',
    createdAt: now,
    updatedAt: now,
    recalledCount: 0,
  };
  const next = [nextItem, ...existing].slice(0, 120);
  await saveEncryptedOfflineMemories(uid, next, customStores);
  return next;
}

export async function updateOfflineEncryptedMemory(
  uid: string,
  memoryId: string,
  patch: { category?: string; fact?: string },
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  const existing = await loadEncryptedOfflineMemories(uid, customStores);
  const next = existing.map((item) => {
    if (item.id !== memoryId) return item;
    const category = patch.category ? patch.category.trim().slice(0, 40) : item.category;
    const fact = patch.fact ? patch.fact.trim().slice(0, 260) : item.fact;
    return {
      ...item,
      category,
      fact,
      memoryType: inferMemoryType(category, item.memoryType),
      updatedAt: Date.now(),
    };
  });
  await saveEncryptedOfflineMemories(uid, next, customStores);
  return next;
}

export async function deleteOfflineEncryptedMemory(
  uid: string,
  memoryId: string,
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  const existing = await loadEncryptedOfflineMemories(uid, customStores);
  const next = existing.filter((item) => item.id !== memoryId);
  await saveEncryptedOfflineMemories(uid, next, customStores);
  return next;
}

export async function clearAllOfflineEncryptedMemories(
  uid: string,
  customStores?: { keyStore?: Map<string, string>; dataStore?: Map<string, string> }
): Promise<LiaOfflineEncryptedMemoryItem[]> {
  await saveEncryptedOfflineMemories(uid, [], customStores);
  return [];
}

/**
 * Lightweight deterministic French heuristic extractor for offline turns
 * when user memory consent is enabled (no Gemini dependency).
 */
export function extractOfflineCandidateFacts(userText: string): Array<{
  category: string;
  fact: string;
  memoryType: UserMemoryType;
}> {
  const clean = userText.trim();
  if (clean.length < 8 || clean.length > 260) return [];
  const results: Array<{ category: string; fact: string; memoryType: UserMemoryType }> = [];

  const rules: Array<{
    regex: RegExp;
    category: string;
    memoryType: UserMemoryType;
    prefix: string;
  }> = [
    {
      regex: /(?:je m'appelle|appelle[- ]moi|mon surnom est)\s+([A-Za-zÀ-ÿ0-9_-]{2,28})/i,
      category: 'Identité',
      memoryType: 'fact',
      prefix: 'Prénom / surnom préféré : ',
    },
    {
      regex: /(?:j'aime beaucoup|j'adore|ma passion est|je préfère)\s+([^.!?]{4,90})/i,
      category: 'Préférence',
      memoryType: 'preference',
      prefix: 'Apprécie : ',
    },
    {
      regex: /(?:mon objectif est|je veux réussir|je prépare|je révise)\s+([^.!?]{4,90})/i,
      category: 'Objectif',
      memoryType: 'goal',
      prefix: 'Objectif : ',
    },
    {
      regex: /(?:j'habite à|je vis à|je suis à)\s+([A-Za-zÀ-ÿ0-9\s,'-]{3,50})/i,
      category: 'Contexte',
      memoryType: 'fact',
      prefix: 'Lieu mentionné : ',
    },
  ];

  for (const rule of rules) {
    const m = clean.match(rule.regex);
    if (m && m[1]) {
      const val = m[1].trim().replace(/[,;:\s]+$/, '');
      if (val.length >= 2) {
        results.push({
          category: rule.category,
          fact: `${rule.prefix}${val}`.slice(0, 220),
          memoryType: rule.memoryType,
        });
      }
    }
  }
  return results.slice(0, 2);
}

/**
 * Selects top relevant local encrypted memories for prompt injection.
 */
export function selectRelevantOfflineMemories(
  items: LiaOfflineEncryptedMemoryItem[],
  queryText: string,
  maxItems = 6
): LiaOfflineEncryptedMemoryItem[] {
  if (items.length === 0) return [];
  const qTokens = tokenizeForRag(queryText);
  const scored = items.map((item) => {
    const norm = normalizeFrenchText(`${item.category} ${item.fact}`);
    let score = item.importance * 0.4;
    for (const tok of qTokens) {
      if (norm.includes(tok)) score += 2.2;
    }
    if (item.memoryType === 'preference') score += 0.3;
    return { item, score };
  });
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt);
  return scored.slice(0, maxItems).map((s) => s.item);
}

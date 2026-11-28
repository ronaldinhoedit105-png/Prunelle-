import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { authFetch } from './apiClient';
import { db, generateSafeId, isOfflineFirestoreError } from './firebase';
import { deriveDeterministicMessageId } from './firestoreErrors';
import { uploadMediaFile } from './mediaUtils';

export { deriveDeterministicMessageId };
import type {
  AuthMethod,
  LiaAvatarPersona,
  LiaBanterLevel,
  LiaCompanionTone,
  LiaVoiceName,
  OutboxMessage,
  UserPublicProfile,
} from '../types/prunelle';

const OUTBOX_STORAGE_KEY = 'prunelle_offline_outbox_v1';
const MUTATIONS_STORAGE_KEY = 'prunelle_offline_mutations_v1';
const OFFLINE_MEDIA_DB = 'prunelle_offline_media_db';
const OFFLINE_MEDIA_STORE = 'blobs';

export type OfflineMutation =
  | {
      id: string;
      uid: string;
      kind: 'profile_update';
      createdAt: number;
      payload: {
        publicUpdate: Record<string, unknown>;
        birthDate: string;
        authMethod: AuthMethod;
        email?: string;
        phoneNumber?: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'appearance_privacy';
      createdAt: number;
      payload: {
        updates: Partial<UserPublicProfile>;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'conversation_style';
      createdAt: number;
      payload: {
        conversationId: string;
        updates: { wallpaper?: string; accentColor?: string };
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'sticker_favorites';
      createdAt: number;
      payload: {
        favoriteIds: string[];
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'chat_favorite_prefs';
      createdAt: number;
      payload: {
        favoriteIds: string[];
        dismissedAutoIds: string[];
        interactionCounts: Record<string, number>;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'user_sticker_create';
      createdAt: number;
      payload: {
        id: string;
        name: string;
        imageUrl: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'user_sticker_delete';
      createdAt: number;
      payload: {
        id: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'message_reaction';
      createdAt: number;
      payload: {
        conversationId: string;
        messageId: string;
        reactions: Record<string, string>;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'message_edit';
      createdAt: number;
      payload: {
        conversationId: string;
        messageId: string;
        text: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'message_delete';
      createdAt: number;
      payload: {
        conversationId: string;
        messageId: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'lia_companion_prefs';
      createdAt: number;
      payload: {
        memoryConsent: boolean;
        consentAsked: boolean;
        preferredNickname: string;
        toneStyle: LiaCompanionTone;
        allowPlayfulTeasing: boolean;
        banterLevel?: LiaBanterLevel;
        honestAdvice: boolean;
        avatarGender?: LiaAvatarPersona;
        personaChosen?: boolean;
        voiceName?: LiaVoiceName;
        lowRamMode?: boolean;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'schedule_create';
      createdAt: number;
      payload: {
        id: string;
        conversationId: string;
        conversationTitle?: string;
        participantIds: string[];
        senderName: string;
        senderPhotoURL?: string;
        text: string;
        encrypted?: boolean;
        iv?: string;
        scheduledForMs: number;
        scheduledAtIso: string;
        timezone: string;
        deliveredMessageId: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'schedule_edit';
      createdAt: number;
      payload: {
        id: string;
        text?: string;
        encrypted?: boolean;
        iv?: string;
        scheduledForMs?: number;
        scheduledAtIso?: string;
        timezone?: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'schedule_cancel';
      createdAt: number;
      payload: {
        id: string;
      };
    }
  | {
      id: string;
      uid: string;
      kind: 'schedule_delete';
      createdAt: number;
      payload: {
        id: string;
      };
    };

export interface SyncStatusDetail {
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastError?: string | null;
}

const memoryOfflineMediaUrls = new Map<string, string>();
let activeOutboxFlush: Promise<number> | null = null;
let activeMutationsFlush: Promise<number> | null = null;
const inFlightOutboxIds = new Set<string>();
let lastSyncedTimestamp: number | null = null;

function openOfflineMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OFFLINE_MEDIA_DB, 1);
    req.onupgradeneeded = () => {
      const dbRef = req.result;
      if (!dbRef.objectStoreNames.contains(OFFLINE_MEDIA_STORE)) {
        dbRef.createObjectStore(OFFLINE_MEDIA_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB error'));
  });
}

export async function saveOfflineMediaBlob(key: string, blob: Blob): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  memoryOfflineMediaUrls.set(key, objectUrl);
  try {
    const idb = await openOfflineMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(OFFLINE_MEDIA_STORE, 'readwrite');
      tx.objectStore(OFFLINE_MEDIA_STORE).put({ key, blob, mimeType: blob.type, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Keep memory object URL as fallback for current session
  }
  return objectUrl;
}

export async function getOfflineMediaBlob(key: string): Promise<Blob | null> {
  try {
    const idb = await openOfflineMediaDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = idb.transaction(OFFLINE_MEDIA_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_MEDIA_STORE).get(key);
      req.onsuccess = () => {
        const res = req.result as { blob?: Blob } | undefined;
        resolve(res?.blob || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineMediaBlob(key?: string): Promise<void> {
  if (!key) return;
  const mem = memoryOfflineMediaUrls.get(key);
  if (mem?.startsWith('blob:')) {
    URL.revokeObjectURL(mem);
    memoryOfflineMediaUrls.delete(key);
  }
  try {
    const idb = await openOfflineMediaDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(OFFLINE_MEDIA_STORE, 'readwrite');
      tx.objectStore(OFFLINE_MEDIA_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export function resolveOfflineMediaPreviewUrl(localBlobKey?: string, fallbackUrl?: string): string {
  if (localBlobKey) {
    const existing = memoryOfflineMediaUrls.get(localBlobKey);
    if (existing) return existing;
  }
  return fallbackUrl || '';
}

function emitOutboxUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('prunelle:outbox-updated'));
  emitSyncStatus({
    pendingCount: getPendingSyncCount(),
    syncing: Boolean(activeOutboxFlush || activeMutationsFlush),
    lastSyncedAt: lastSyncedTimestamp,
  });
}

function emitSyncStatus(detail: SyncStatusDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SyncStatusDetail>('prunelle:sync-status', { detail }));
}

// --- Message Outbox Queue ---

export function getOutboxMessages(): OutboxMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOutboxMessages(items: OutboxMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
  emitOutboxUpdated();
}

export function enqueueOutboxMessage(msg: OutboxMessage): OutboxMessage[] {
  const current = getOutboxMessages();
  if (current.some((m) => m.localId === msg.localId)) return current;
  const next: OutboxMessage[] = [
    ...current,
    {
      ...msg,
      status: msg.status || 'pending',
    },
  ];
  writeOutboxMessages(next);
  return next;
}

export function updateOutboxMessage(
  localId: string,
  patch: Partial<OutboxMessage>
): OutboxMessage[] {
  const next = getOutboxMessages().map((m) =>
    m.localId === localId ? { ...m, ...patch } : m
  );
  writeOutboxMessages(next);
  return next;
}

export function removeOutboxMessage(localId: string): OutboxMessage[] {
  const target = getOutboxMessages().find((m) => m.localId === localId);
  if (target?.localBlobKey) {
    void deleteOfflineMediaBlob(target.localBlobKey);
  }
  const next = getOutboxMessages().filter((m) => m.localId !== localId);
  writeOutboxMessages(next);
  return next;
}

function computeJitteredBackoffMs(retryCount: number): number {
  const base = Math.min(45_000, 1_200 * Math.pow(2, Math.min(5, retryCount)));
  return Math.round(base * (0.5 + Math.random() * 0.5));
}

async function runWithCrossTabLock<T>(lockName: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request(lockName, { mode: 'exclusive' }, fn);
  }
  return fn();
}

export async function flushOutboxMessages(currentUid: string, forceImmediate = false): Promise<number> {
  if (!currentUid || typeof navigator === 'undefined' || !navigator.onLine) return 0;
  if (activeOutboxFlush) return activeOutboxFlush;

  activeOutboxFlush = runWithCrossTabLock(`prunelle_outbox_flush_${currentUid}`, async () => {
    const now = Date.now();
    const pending = getOutboxMessages().filter((m) => {
      if (m.senderId !== currentUid) return false;
      if (inFlightOutboxIds.has(m.localId)) return false;
      if (!forceImmediate && m.status === 'failed') return false;
      if (!forceImmediate && typeof m.nextRetryAt === 'number' && m.nextRetryAt > now) {
        return false;
      }
      return true;
    });
    if (pending.length === 0) return 0;

    emitSyncStatus({
      pendingCount: getPendingSyncCount(currentUid),
      syncing: true,
      lastSyncedAt: lastSyncedTimestamp,
    });

    let syncedCount = 0;
    for (const item of pending) {
      if (!navigator.onLine) break;
      if (inFlightOutboxIds.has(item.localId)) continue;
      inFlightOutboxIds.add(item.localId);

      try {
        updateOutboxMessage(item.localId, { status: 'sending', errorMessage: undefined });

        const msgId = deriveDeterministicMessageId(item.localId);
        const msgRef = doc(db, 'conversations', item.conversationId, 'messages', msgId);

        // Idempotency guard: if a previous attempt (or interrupted 'sending' state) actually
        // committed on the server before connection dropped, remove from outbox without duplicating.
        if (item.status === 'sending' || (item.retryCount || 0) > 0) {
          const existingSnap = await getDoc(msgRef).catch(() => null);
          if (existingSnap?.exists()) {
            removeOutboxMessage(item.localId);
            syncedCount += 1;
            lastSyncedTimestamp = Date.now();
            continue;
          }
        }

        let resolvedMediaUrl = item.mediaUrl;
        if (item.localBlobKey) {
          const blob = await getOfflineMediaBlob(item.localBlobKey);
          if (blob) {
            const safeName = (item.mediaName || `media_${Date.now()}`).replace(
              /[^a-zA-Z0-9._-]/g,
              '_'
            );
            const storagePath = `conversations/${item.conversationId}/${msgId}_${safeName}`;
            const uploaded = await uploadMediaFile(
              blob,
              storagePath,
              item.mediaMimeType || blob.type || 'application/octet-stream'
            );
            resolvedMediaUrl = uploaded.url;
          }
        }

        const batch = writeBatch(db);
        const convRef = doc(db, 'conversations', item.conversationId);

        const messagePayload: Record<string, unknown> = {
          id: msgId,
          conversationId: item.conversationId,
          participantIds: item.participantIds,
          senderId: item.senderId,
          senderName: (item.senderName || 'Utilisateur PRUNELLE').slice(0, 80),
          type: item.type,
          text: (item.text || '').slice(0, 6000),
          reactions: {},
          deliveredTo: [item.senderId],
          readBy: [item.senderId],
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (item.senderPhotoURL) {
          messagePayload.senderPhotoURL = item.senderPhotoURL.slice(0, 350000);
        }
        if (resolvedMediaUrl) messagePayload.mediaUrl = resolvedMediaUrl.slice(0, 350000);
        if (item.mediaName) messagePayload.mediaName = item.mediaName.slice(0, 180);
        if (item.mediaMimeType) messagePayload.mediaMimeType = item.mediaMimeType.slice(0, 120);
        if (typeof item.mediaSize === 'number') messagePayload.mediaSize = item.mediaSize;
        if (typeof item.voiceDuration === 'number') messagePayload.voiceDuration = item.voiceDuration;
        if (item.replyToId) messagePayload.replyToId = item.replyToId.slice(0, 128);
        if (item.replyToText) messagePayload.replyToText = item.replyToText.slice(0, 300);
        if (item.replyToSenderName) {
          messagePayload.replyToSenderName = item.replyToSenderName.slice(0, 80);
        }

        const previewLabel =
          item.type === 'voice'
            ? 'Message vocal'
            : item.type === 'image'
            ? item.text || 'Photo'
            : item.type === 'video'
            ? item.text || 'Vidéo'
            : item.type === 'document'
            ? item.mediaName || 'Document'
            : item.type === 'sticker'
            ? 'Sticker'
            : item.text || `[${item.type}]`;

        batch.set(msgRef, messagePayload);
        batch.update(convRef, {
          lastMessageText: previewLabel.slice(0, 300),
          lastMessageType: item.type,
          lastMessageSenderId: item.senderId,
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
        removeOutboxMessage(item.localId);
        syncedCount += 1;
        lastSyncedTimestamp = Date.now();
      } catch (err) {
        const msgId = deriveDeterministicMessageId(item.localId);
        const alreadyExists = await getDoc(
          doc(db, 'conversations', item.conversationId, 'messages', msgId)
        )
          .then((s) => s.exists())
          .catch(() => false);

        if (alreadyExists) {
          removeOutboxMessage(item.localId);
          syncedCount += 1;
          lastSyncedTimestamp = Date.now();
          continue;
        }

        const nextRetryCount = (item.retryCount || 0) + 1;
        if (isOfflineFirestoreError(err) || !navigator.onLine) {
          updateOutboxMessage(item.localId, {
            status: 'pending',
            retryCount: nextRetryCount,
            nextRetryAt: Date.now() + computeJitteredBackoffMs(nextRetryCount),
            errorMessage: undefined,
          });
          break;
        } else {
          updateOutboxMessage(item.localId, {
            status: 'failed',
            retryCount: nextRetryCount,
            errorMessage:
              err instanceof Error ? err.message : 'Échec de synchronisation du message.',
          });
        }
      } finally {
        inFlightOutboxIds.delete(item.localId);
      }
    }

    emitSyncStatus({
      pendingCount: getPendingSyncCount(currentUid),
      syncing: Boolean(activeMutationsFlush),
      lastSyncedAt: lastSyncedTimestamp,
    });
    return syncedCount;
  }).finally(() => {
    activeOutboxFlush = null;
  });

  return activeOutboxFlush;
}

export async function retryOutboxMessage(localId: string, currentUid: string): Promise<number> {
  updateOutboxMessage(localId, {
    status: 'pending',
    nextRetryAt: undefined,
    errorMessage: undefined,
  });
  return flushOutboxMessages(currentUid, true);
}

// --- Offline Mutations Queue (Profile, Settings, Appearance, Conversation Style, Stickers, Edits) ---

export function getOfflineMutations(uid?: string): OfflineMutation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MUTATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return uid ? parsed.filter((m) => m.uid === uid) : parsed;
  } catch {
    return [];
  }
}

function writeOfflineMutations(mutations: OfflineMutation[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MUTATIONS_STORAGE_KEY, JSON.stringify(mutations));
  } catch {
    // Ignore storage quota errors
  }
  emitOutboxUpdated();
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type OfflineMutationInput = DistributiveOmit<OfflineMutation, 'id' | 'createdAt'>;

export function enqueueOfflineMutation(
  mutation: OfflineMutationInput
): OfflineMutation[] {
  const current = getOfflineMutations();
  let filtered = current;

  // Coalesce idempotent mutations to prevent conflicts and preserve only latest state
  if (mutation.kind === 'profile_update') {
    filtered = current.filter((m) => !(m.uid === mutation.uid && m.kind === 'profile_update'));
  } else if (mutation.kind === 'appearance_privacy') {
    const existing = current.find(
      (m): m is Extract<OfflineMutation, { kind: 'appearance_privacy' }> =>
        m.uid === mutation.uid && m.kind === 'appearance_privacy'
    );
    const mergedUpdates = {
      ...(existing?.payload.updates || {}),
      ...mutation.payload.updates,
    };
    filtered = current.filter((m) => !(m.uid === mutation.uid && m.kind === 'appearance_privacy'));
    const nextEntry: OfflineMutation = {
      id: generateSafeId('mut'),
      uid: mutation.uid,
      kind: 'appearance_privacy',
      createdAt: Date.now(),
      payload: { updates: mergedUpdates },
    };
    const next = [...filtered, nextEntry];
    writeOfflineMutations(next);
    return next;
  } else if (mutation.kind === 'conversation_style') {
    const existing = current.find(
      (m): m is Extract<OfflineMutation, { kind: 'conversation_style' }> =>
        m.uid === mutation.uid &&
        m.kind === 'conversation_style' &&
        m.payload.conversationId === mutation.payload.conversationId
    );
    const mergedUpdates = {
      ...(existing?.payload.updates || {}),
      ...mutation.payload.updates,
    };
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          m.kind === 'conversation_style' &&
          m.payload.conversationId === mutation.payload.conversationId
        )
    );
    const nextEntry: OfflineMutation = {
      id: generateSafeId('mut'),
      uid: mutation.uid,
      kind: 'conversation_style',
      createdAt: Date.now(),
      payload: {
        conversationId: mutation.payload.conversationId,
        updates: mergedUpdates,
      },
    };
    const next = [...filtered, nextEntry];
    writeOfflineMutations(next);
    return next;
  } else if (mutation.kind === 'sticker_favorites') {
    filtered = current.filter(
      (m) => !(m.uid === mutation.uid && m.kind === 'sticker_favorites')
    );
  } else if (mutation.kind === 'chat_favorite_prefs') {
    filtered = current.filter(
      (m) => !(m.uid === mutation.uid && m.kind === 'chat_favorite_prefs')
    );
  } else if (mutation.kind === 'lia_companion_prefs') {
    filtered = current.filter(
      (m) => !(m.uid === mutation.uid && m.kind === 'lia_companion_prefs')
    );
  } else if (mutation.kind === 'message_reaction') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          m.kind === 'message_reaction' &&
          m.payload.messageId === mutation.payload.messageId
        )
    );
  } else if (mutation.kind === 'message_edit') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          m.kind === 'message_edit' &&
          m.payload.messageId === mutation.payload.messageId
        )
    );
  } else if (mutation.kind === 'message_delete') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          (m.kind === 'message_delete' || m.kind === 'message_edit') &&
          m.payload.messageId === mutation.payload.messageId
        )
    );
  } else if (mutation.kind === 'schedule_edit') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          m.kind === 'schedule_edit' &&
          m.payload.id === mutation.payload.id
        )
    );
  } else if (mutation.kind === 'schedule_cancel') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          (m.kind === 'schedule_cancel' || m.kind === 'schedule_edit') &&
          m.payload.id === mutation.payload.id
        )
    );
  } else if (mutation.kind === 'schedule_delete') {
    filtered = current.filter(
      (m) =>
        !(
          m.uid === mutation.uid &&
          (m.kind === 'schedule_create' ||
            m.kind === 'schedule_edit' ||
            m.kind === 'schedule_cancel' ||
            m.kind === 'schedule_delete') &&
          m.payload.id === mutation.payload.id
        )
    );
  }

  const entry = {
    ...mutation,
    id: generateSafeId('mut'),
    createdAt: Date.now(),
  } as OfflineMutation;

  const next = [...filtered, entry];
  writeOfflineMutations(next);
  return next;
}

export async function flushOfflineMutations(currentUid: string): Promise<number> {
  if (!currentUid || typeof navigator === 'undefined' || !navigator.onLine) return 0;
  if (activeMutationsFlush) return activeMutationsFlush;

  activeMutationsFlush = (async () => {
    const queue = getOfflineMutations(currentUid);
    if (queue.length === 0) return 0;

    emitSyncStatus({
      pendingCount: getPendingSyncCount(currentUid),
      syncing: true,
      lastSyncedAt: lastSyncedTimestamp,
    });

    let applied = 0;
    for (const mut of queue) {
      if (!navigator.onLine) break;
      try {
        if (mut.kind === 'profile_update') {
          const batch = writeBatch(db);
          const publicRef = doc(db, 'users', currentUid);
          const privateRef = doc(db, 'users', currentUid, 'private', 'info');
          batch.update(publicRef, {
            ...mut.payload.publicUpdate,
            updatedAt: serverTimestamp(),
          });
          const existingPriv = await getDoc(privateRef).catch(() => null);
          if (existingPriv?.exists()) {
            const privPatch: Record<string, unknown> = {
              birthDate: mut.payload.birthDate,
              updatedAt: serverTimestamp(),
            };
            if (mut.payload.email) privPatch.email = mut.payload.email;
            if (mut.payload.phoneNumber) privPatch.phoneNumber = mut.payload.phoneNumber;
            batch.update(privateRef, privPatch);
          } else {
            const privDoc: Record<string, unknown> = {
              uid: currentUid,
              birthDate: mut.payload.birthDate,
              authMethod: mut.payload.authMethod,
              updatedAt: serverTimestamp(),
            };
            if (mut.payload.email) privDoc.email = mut.payload.email;
            if (mut.payload.phoneNumber) privDoc.phoneNumber = mut.payload.phoneNumber;
            batch.set(privateRef, privDoc);
          }
          await batch.commit();
        } else if (mut.kind === 'appearance_privacy') {
          await updateDoc(doc(db, 'users', currentUid), {
            ...mut.payload.updates,
            updatedAt: serverTimestamp(),
          });
        } else if (mut.kind === 'conversation_style') {
          await updateDoc(doc(db, 'conversations', mut.payload.conversationId), {
            ...mut.payload.updates,
            updatedAt: serverTimestamp(),
          });
        } else if (mut.kind === 'sticker_favorites') {
          await setDoc(doc(db, 'users', currentUid, 'stickerPrefs', 'default'), {
            ownerId: currentUid,
            recentIds: [],
            favoriteIds: mut.payload.favoriteIds,
            updatedAt: serverTimestamp(),
          });
        } else if (mut.kind === 'chat_favorite_prefs') {
          await setDoc(doc(db, 'users', currentUid, 'chatPrefs', 'favorites'), {
            ownerId: currentUid,
            favoriteIds: mut.payload.favoriteIds.slice(0, 50),
            dismissedAutoIds: mut.payload.dismissedAutoIds.slice(0, 50),
            interactionCounts: mut.payload.interactionCounts,
            updatedAt: serverTimestamp(),
          });
        } else if (mut.kind === 'user_sticker_create') {
          await setDoc(doc(db, 'users', currentUid, 'stickers', mut.payload.id), {
            id: mut.payload.id,
            ownerId: currentUid,
            name: mut.payload.name,
            imageUrl: mut.payload.imageUrl,
            createdAt: serverTimestamp(),
          });
        } else if (mut.kind === 'user_sticker_delete') {
          await deleteDoc(doc(db, 'users', currentUid, 'stickers', mut.payload.id));
        } else if (mut.kind === 'message_reaction') {
          await updateDoc(
            doc(
              db,
              'conversations',
              mut.payload.conversationId,
              'messages',
              mut.payload.messageId
            ),
            {
              reactions: mut.payload.reactions,
              updatedAt: serverTimestamp(),
            }
          );
        } else if (mut.kind === 'message_edit') {
          await updateDoc(
            doc(
              db,
              'conversations',
              mut.payload.conversationId,
              'messages',
              mut.payload.messageId
            ),
            {
              text: mut.payload.text,
              edited: true,
              updatedAt: serverTimestamp(),
            }
          );
        } else if (mut.kind === 'message_delete') {
          await updateDoc(
            doc(
              db,
              'conversations',
              mut.payload.conversationId,
              'messages',
              mut.payload.messageId
            ),
            {
              text: 'Ce message a été supprimé.',
              deleted: true,
              mediaUrl: '',
              updatedAt: serverTimestamp(),
            }
          );
        } else if (mut.kind === 'lia_companion_prefs') {
          const prefsDoc: Record<string, unknown> = {
            ownerId: currentUid,
            memoryConsent: mut.payload.memoryConsent,
            consentAsked: mut.payload.consentAsked,
            preferredNickname: mut.payload.preferredNickname.slice(0, 40),
            toneStyle: mut.payload.toneStyle,
            allowPlayfulTeasing: mut.payload.allowPlayfulTeasing,
            honestAdvice: mut.payload.honestAdvice,
            updatedAt: serverTimestamp(),
          };
          if (mut.payload.avatarGender) prefsDoc.avatarGender = mut.payload.avatarGender;
          if (typeof mut.payload.personaChosen === 'boolean') prefsDoc.personaChosen = mut.payload.personaChosen;
          if (mut.payload.voiceName) prefsDoc.voiceName = mut.payload.voiceName;
          if (typeof mut.payload.lowRamMode === 'boolean') prefsDoc.lowRamMode = mut.payload.lowRamMode;
          if (mut.payload.banterLevel) prefsDoc.banterLevel = mut.payload.banterLevel;
          await setDoc(doc(db, 'users', currentUid, 'liaPrefs', 'companion'), prefsDoc);
        } else if (mut.kind === 'schedule_create') {
          const p = mut.payload;
          const schedDoc: Record<string, unknown> = {
            id: p.id,
            ownerId: currentUid,
            conversationId: p.conversationId,
            ...(p.conversationTitle ? { conversationTitle: p.conversationTitle.slice(0, 120) } : {}),
            participantIds: p.participantIds,
            text: p.text.slice(0, 6000),
            ...(p.encrypted ? { encrypted: true } : {}),
            ...(p.encrypted && p.iv ? { iv: p.iv } : {}),
            scheduledFor: new Date(p.scheduledForMs),
            scheduledAtIso: p.scheduledAtIso,
            timezone: p.timezone.slice(0, 80),
            deliveredMessageId: p.deliveredMessageId,
            status: 'pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(doc(db, 'users', currentUid, 'scheduledMessages', p.id), schedDoc);
          await authFetch('/api/scheduled-messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p),
          }).catch(() => {});
        } else if (mut.kind === 'schedule_edit') {
          const p = mut.payload;
          const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if (typeof p.text === 'string') {
            patch.text = p.text.slice(0, 6000);
            patch.encrypted = Boolean(p.encrypted);
            if (p.encrypted && p.iv) patch.iv = p.iv;
          }
          if (typeof p.scheduledForMs === 'number') {
            patch.scheduledFor = new Date(p.scheduledForMs);
            if (p.scheduledAtIso) patch.scheduledAtIso = p.scheduledAtIso;
          }
          if (p.timezone) patch.timezone = p.timezone.slice(0, 80);
          await updateDoc(doc(db, 'users', currentUid, 'scheduledMessages', p.id), patch);
          await authFetch(`/api/scheduled-messages/${encodeURIComponent(p.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p),
          }).catch(() => {});
        } else if (mut.kind === 'schedule_cancel') {
          await updateDoc(doc(db, 'users', currentUid, 'scheduledMessages', mut.payload.id), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
          await authFetch(
            `/api/scheduled-messages/${encodeURIComponent(mut.payload.id)}/cancel`,
            { method: 'POST' }
          ).catch(() => {});
        } else if (mut.kind === 'schedule_delete') {
          await deleteDoc(doc(db, 'users', currentUid, 'scheduledMessages', mut.payload.id));
          await authFetch(`/api/scheduled-messages/${encodeURIComponent(mut.payload.id)}`, {
            method: 'DELETE',
          }).catch(() => {});
        }

        // Remove applied mutation
        const remaining = getOfflineMutations().filter((m) => m.id !== mut.id);
        writeOfflineMutations(remaining);
        applied += 1;
        lastSyncedTimestamp = Date.now();
      } catch (err) {
        if (isOfflineFirestoreError(err) || !navigator.onLine) {
          break;
        }
        // Drop invalid/stale mutation if document no longer exists or permanently rejected
        console.error('Failed to flush offline mutation:', mut.kind, err);
        const remaining = getOfflineMutations().filter((m) => m.id !== mut.id);
        writeOfflineMutations(remaining);
      }
    }

    if (applied > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('prunelle:mutations-flushed', { detail: { applied } }));
    }

    emitSyncStatus({
      pendingCount: getPendingSyncCount(currentUid),
      syncing: Boolean(activeOutboxFlush),
      lastSyncedAt: lastSyncedTimestamp,
    });
    return applied;
  })().finally(() => {
    activeMutationsFlush = null;
  });

  return activeMutationsFlush;
}

export function getPendingSyncCount(uid?: string): number {
  const outbox = getOutboxMessages();
  const muts = getOfflineMutations(uid);
  const filteredOutbox = uid ? outbox.filter((m) => m.senderId === uid) : outbox;
  return filteredOutbox.length + muts.length;
}

export async function flushAllOfflineSync(
  currentUid: string,
  forceImmediate = false
): Promise<{
  messagesSynced: number;
  mutationsSynced: number;
}> {
  if (!currentUid || typeof navigator === 'undefined' || !navigator.onLine) {
    return { messagesSynced: 0, mutationsSynced: 0 };
  }
  const [mutationsSynced, messagesSynced] = await Promise.all([
    flushOfflineMutations(currentUid),
    flushOutboxMessages(currentUid, forceImmediate),
  ]);
  return { messagesSynced, mutationsSynced };
}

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
import { decryptDirectText, encryptDirectText } from './cryptoE2ee';
import { db, generateSafeId, isOfflineFirestoreError, parseDateLike } from './firebase';
import { emitNotificationToUser } from './notifications';
import { enqueueOfflineMutation } from './offlineQueue';
import type { Conversation, ScheduledMessageItem, UserPublicProfile } from '../types/prunelle';

const inFlightDispatches = new Set<string>();

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getTimezoneOffsetLabel(date: Date, timeZone?: string): string {
  try {
    const tz = timeZone || getLocalTimezone();
    const parts = new Intl.DateTimeFormat('fr-FR', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const offset = parts.find((p) => p.type === 'timeZoneName')?.value;
    return offset ? `${tz} (${offset})` : tz;
  } catch {
    return timeZone || 'UTC';
  }
}

export function toLocalDatetimeInputValue(dateLike: Date | number | unknown): string {
  const d =
    typeof dateLike === 'number'
      ? new Date(dateLike)
      : dateLike instanceof Date
      ? dateLike
      : parseDateLike(dateLike);
  if (!d || Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function parseLocalDatetimeToMs(localValue: string): number | null {
  if (!localValue || typeof localValue !== 'string') return null;
  // Standard datetime-local string "YYYY-MM-DDTHH:mm" is interpreted in user's local timezone (DST-aware)
  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getTime();
}

export function formatScheduledDateTime(
  dateLike: Date | number | unknown,
  timezone?: string
): string {
  const d =
    typeof dateLike === 'number'
      ? new Date(dateLike)
      : dateLike instanceof Date
      ? dateLike
      : parseDateLike(dateLike);
  if (!d || Number.isNaN(d.getTime())) return 'Date invalide';
  const tz = timezone || getLocalTimezone();
  try {
    const formatted = new Intl.DateTimeFormat('fr-FR', {
      timeZone: tz,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
    return `${formatted} · ${getTimezoneOffsetLabel(d, tz)}`;
  } catch {
    return d.toLocaleString('fr-FR');
  }
}

export function formatScheduledCountdown(targetMs: number, nowMs = Date.now()): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return "En cours d'envoi…";
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `Dans ${mins} min`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `Dans ${hours}h ${remMins}m` : `Dans ${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Dans ${days}j ${remHours}h` : `Dans ${days}j`;
}

export function getPresetLocalDatetime(preset: '15m' | '1h' | 'tomorrow8am'): string {
  const now = new Date();
  if (preset === '15m') {
    return toLocalDatetimeInputValue(new Date(now.getTime() + 15 * 60_000));
  }
  if (preset === '1h') {
    return toLocalDatetimeInputValue(new Date(now.getTime() + 60 * 60_000));
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  return toLocalDatetimeInputValue(tomorrow);
}

export function deriveScheduledDeliveredMessageId(schedId: string): string {
  const clean = (schedId || '').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^msg_/, '');
  return `msg_sched_${clean}`.slice(0, 128);
}

export async function prepareScheduledTextPayload(
  conversation: Conversation,
  myUid: string,
  peerProfile: UserPublicProfile | undefined,
  plainText: string
): Promise<{ text: string; encrypted: boolean; iv?: string }> {
  const clean = plainText.trim().slice(0, 4000);
  if (
    conversation.type === 'direct' &&
    conversation.e2eeEnabled &&
    peerProfile?.e2eePublicKey
  ) {
    try {
      const enc = await encryptDirectText(myUid, peerProfile.e2eePublicKey, clean);
      return {
        text: enc.ciphertext,
        encrypted: true,
        iv: enc.iv,
      };
    } catch {
      // Fallback cleanly if Web Crypto is unavailable
    }
  }
  return { text: clean, encrypted: false };
}

export async function resolveScheduledDisplayText(
  item: Pick<ScheduledMessageItem, 'text' | 'encrypted' | 'iv'>,
  myUid: string,
  peerProfile?: UserPublicProfile
): Promise<string> {
  if (!item.encrypted || !item.iv) return item.text;
  if (!peerProfile?.e2eePublicKey) return '🔒 Message programmé chiffré (E2EE)';
  try {
    return await decryptDirectText(myUid, peerProfile.e2eePublicKey, item.text, item.iv);
  } catch {
    return '🔒 Message programmé chiffré (E2EE)';
  }
}

export async function createScheduledMessage(params: {
  conversation: Conversation;
  currentProfile: UserPublicProfile;
  peerProfile?: UserPublicProfile;
  plainText: string;
  scheduledForMs: number;
}): Promise<{ id: string; offlineQueued: boolean }> {
  const { conversation, currentProfile, peerProfile, plainText, scheduledForMs } = params;
  const trimmed = plainText.trim();
  if (!trimmed) throw new Error('Veuillez saisir un message.');
  if (!Number.isFinite(scheduledForMs) || scheduledForMs <= Date.now() + 15_000) {
    throw new Error('Choisissez une date et une heure futures (au moins +1 min).');
  }

  const id = generateSafeId('sched');
  const deliveredMessageId = deriveScheduledDeliveredMessageId(id);
  const timezone = getLocalTimezone();
  const scheduledAtIso = new Date(scheduledForMs).toISOString();
  const conversationTitle =
    conversation.title ||
    (conversation.type === 'saved'
      ? 'Messages enregistrés'
      : peerProfile?.displayName || 'Discussion');

  const prepared = await prepareScheduledTextPayload(
    conversation,
    currentProfile.uid,
    peerProfile,
    trimmed
  );

  const serverPayload = {
    id,
    conversationId: conversation.id,
    conversationTitle: conversationTitle.slice(0, 120),
    participantIds: conversation.participantIds,
    senderName: currentProfile.displayName,
    senderPhotoURL: currentProfile.photoURL,
    text: prepared.text,
    encrypted: prepared.encrypted,
    iv: prepared.iv,
    scheduledForMs,
    scheduledAtIso,
    timezone,
    deliveredMessageId,
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOfflineMutation({
      uid: currentProfile.uid,
      kind: 'schedule_create',
      payload: serverPayload,
    });
    return { id, offlineQueued: true };
  }

  const firestoreDoc: Record<string, unknown> = {
    id,
    ownerId: currentProfile.uid,
    conversationId: conversation.id,
    conversationTitle: conversationTitle.slice(0, 120),
    participantIds: conversation.participantIds,
    text: prepared.text,
    ...(prepared.encrypted ? { encrypted: true } : {}),
    ...(prepared.encrypted && prepared.iv ? { iv: prepared.iv } : {}),
    scheduledFor: new Date(scheduledForMs),
    scheduledAtIso,
    timezone: timezone.slice(0, 80),
    deliveredMessageId,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', currentProfile.uid, 'scheduledMessages', id), firestoreDoc);
    void authFetch('/api/scheduled-messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(serverPayload),
    }).catch(() => {});
    return { id, offlineQueued: false };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      enqueueOfflineMutation({
        uid: currentProfile.uid,
        kind: 'schedule_create',
        payload: serverPayload,
      });
      return { id, offlineQueued: true };
    }
    throw err;
  }
}

export async function updateScheduledMessage(params: {
  uid: string;
  item: ScheduledMessageItem;
  conversation?: Conversation;
  peerProfile?: UserPublicProfile;
  plainText?: string;
  scheduledForMs?: number;
}): Promise<{ offlineQueued: boolean }> {
  const { uid, item, conversation, peerProfile, plainText, scheduledForMs } = params;
  if (item.status !== 'pending') {
    throw new Error('Seuls les messages en attente peuvent être modifiés.');
  }
  const timezone = getLocalTimezone();
  const patchPayload: {
    id: string;
    text?: string;
    encrypted?: boolean;
    iv?: string;
    scheduledForMs?: number;
    scheduledAtIso?: string;
    timezone: string;
  } = { id: item.id, timezone };

  if (typeof plainText === 'string') {
    const trimmed = plainText.trim();
    if (!trimmed) throw new Error('Le texte du message ne peut pas être vide.');
    if (conversation) {
      const prepared = await prepareScheduledTextPayload(conversation, uid, peerProfile, trimmed);
      patchPayload.text = prepared.text;
      patchPayload.encrypted = prepared.encrypted;
      if (prepared.iv) patchPayload.iv = prepared.iv;
    } else {
      patchPayload.text = trimmed.slice(0, 4000);
      patchPayload.encrypted = false;
    }
  }

  if (typeof scheduledForMs === 'number') {
    if (!Number.isFinite(scheduledForMs) || scheduledForMs <= Date.now() + 15_000) {
      throw new Error('Choisissez une nouvelle date dans le futur.');
    }
    patchPayload.scheduledForMs = scheduledForMs;
    patchPayload.scheduledAtIso = new Date(scheduledForMs).toISOString();
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOfflineMutation({
      uid,
      kind: 'schedule_edit',
      payload: patchPayload,
    });
    return { offlineQueued: true };
  }

  const fsPatch: Record<string, unknown> = {
    timezone: timezone.slice(0, 80),
    updatedAt: serverTimestamp(),
  };
  if (typeof patchPayload.text === 'string') {
    fsPatch.text = patchPayload.text;
    fsPatch.encrypted = Boolean(patchPayload.encrypted);
    if (patchPayload.encrypted && patchPayload.iv) {
      fsPatch.iv = patchPayload.iv;
    }
  }
  if (typeof patchPayload.scheduledForMs === 'number') {
    fsPatch.scheduledFor = new Date(patchPayload.scheduledForMs);
    if (patchPayload.scheduledAtIso) {
      fsPatch.scheduledAtIso = patchPayload.scheduledAtIso;
    }
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledMessages', item.id), fsPatch);
    void authFetch(`/api/scheduled-messages/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patchPayload),
    }).catch(() => {});
    return { offlineQueued: false };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      enqueueOfflineMutation({
        uid,
        kind: 'schedule_edit',
        payload: patchPayload,
      });
      return { offlineQueued: true };
    }
    throw err;
  }
}

export async function cancelScheduledMessage(
  uid: string,
  item: ScheduledMessageItem
): Promise<{ offlineQueued: boolean }> {
  if (item.status === 'sent') {
    throw new Error("Ce message a déjà été envoyé et ne peut pas être annulé.");
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOfflineMutation({
      uid,
      kind: 'schedule_cancel',
      payload: { id: item.id },
    });
    return { offlineQueued: true };
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledMessages', item.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    void authFetch(`/api/scheduled-messages/${encodeURIComponent(item.id)}/cancel`, {
      method: 'POST',
    }).catch(() => {});
    return { offlineQueued: false };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      enqueueOfflineMutation({
        uid,
        kind: 'schedule_cancel',
        payload: { id: item.id },
      });
      return { offlineQueued: true };
    }
    throw err;
  }
}

export async function deleteScheduledMessage(
  uid: string,
  schedId: string
): Promise<{ offlineQueued: boolean }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOfflineMutation({
      uid,
      kind: 'schedule_delete',
      payload: { id: schedId },
    });
    return { offlineQueued: true };
  }
  try {
    await deleteDoc(doc(db, 'users', uid, 'scheduledMessages', schedId));
    void authFetch(`/api/scheduled-messages/${encodeURIComponent(schedId)}`, {
      method: 'DELETE',
    }).catch(() => {});
    return { offlineQueued: false };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      enqueueOfflineMutation({
        uid,
        kind: 'schedule_delete',
        payload: { id: schedId },
      });
      return { offlineQueued: true };
    }
    throw err;
  }
}

/**
 * Atomically dispatches one overdue scheduled message into Firestore with strict
 * idempotency (`msg_sched_${id}` existence guard + single-flight lock + server ack).
 */
export async function dispatchDueScheduledMessage(params: {
  uid: string;
  senderName: string;
  senderPhotoURL?: string;
  item: {
    id: string;
    conversationId: string;
    participantIds: string[];
    text: string;
    encrypted?: boolean;
    iv?: string;
    deliveredMessageId?: string;
    status?: string;
  };
}): Promise<'sent' | 'already_sent' | 'skipped'> {
  const { uid, senderName, senderPhotoURL, item } = params;
  if (!uid || !item?.id || !item?.conversationId) return 'skipped';
  if (item.status === 'cancelled' || item.status === 'sent') return 'skipped';
  if (inFlightDispatches.has(item.id)) return 'skipped';

  inFlightDispatches.add(item.id);
  const msgId = item.deliveredMessageId || deriveScheduledDeliveredMessageId(item.id);
  const msgRef = doc(db, 'conversations', item.conversationId, 'messages', msgId);
  const schedRef = doc(db, 'users', uid, 'scheduledMessages', item.id);

  try {
    // 1. Strict deduplication guard: check if deterministic message ID was already delivered
    const existingMsgSnap = await getDoc(msgRef).catch(() => null);
    if (existingMsgSnap?.exists()) {
      await updateDoc(schedRef, {
        status: 'sent',
        deliveredMessageId: msgId,
        sentAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      void authFetch(`/api/scheduled-messages/${encodeURIComponent(item.id)}/ack-sent`, {
        method: 'POST',
      }).catch(() => {});
      return 'already_sent';
    }

    const batch = writeBatch(db);
    const msgPayload: Record<string, unknown> = {
      id: msgId,
      conversationId: item.conversationId,
      participantIds: item.participantIds,
      senderId: uid,
      senderName: (senderName || 'Utilisateur PRUNELLE').slice(0, 80),
      type: 'text',
      text: (item.text || '').slice(0, 6000),
      reactions: {},
      deliveredTo: [uid],
      readBy: [uid],
      edited: false,
      deleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (senderPhotoURL) msgPayload.senderPhotoURL = senderPhotoURL;
    if (item.encrypted) {
      msgPayload.encrypted = true;
      if (item.iv) msgPayload.iv = item.iv;
    }

    batch.set(msgRef, msgPayload);
    batch.update(doc(db, 'conversations', item.conversationId), {
      lastMessageText: item.encrypted
        ? '🔒 Message chiffré'
        : (item.text || '').slice(0, 300),
      lastMessageType: 'text',
      lastMessageSenderId: uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const schedSnap = await getDoc(schedRef).catch(() => null);
    if (schedSnap?.exists()) {
      batch.update(schedRef, {
        status: 'sent',
        deliveredMessageId: msgId,
        sentAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    // 2. Notify recipients in real time (with deterministic dedupeKey)
    const recipients = (item.participantIds || []).filter((pid) => pid !== uid);
    for (const recipientId of recipients) {
      void emitNotificationToUser({
        recipientId,
        senderId: uid,
        senderName,
        senderPhotoURL,
        type: 'message',
        title: senderName,
        body: item.encrypted
          ? 'Nouveau message chiffré (E2EE)'
          : (item.text || '').slice(0, 140),
        targetSection: 'chats',
        targetId: item.conversationId,
        dedupeKey: msgId,
      });
    }

    // 3. Acknowledge server scheduler so it marks job 'sent' permanently
    void authFetch(`/api/scheduled-messages/${encodeURIComponent(item.id)}/ack-sent`, {
      method: 'POST',
    }).catch(() => {});

    return 'sent';
  } finally {
    inFlightDispatches.delete(item.id);
  }
}

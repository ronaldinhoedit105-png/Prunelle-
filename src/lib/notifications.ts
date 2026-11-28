import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type { MessagePayload } from 'firebase/messaging';
import { db, generateSafeId, getFirebaseMessaging } from './firebase';
import { isCapacitorNative } from './capacitorAuth';
import { realtimeBus } from './realtimeBus';
import {
  getNotificationPrefs,
  hasSeenNotificationId,
  isNotificationTypeEnabled,
  markNotificationSeenLocal,
} from './mediaCache';
import type {
  AppNotificationItem,
  AppSection,
  NotificationEventType,
} from '../types/prunelle';

export interface EmitNotificationParams {
  recipientId: string;
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  type: NotificationEventType;
  title: string;
  body: string;
  targetSection?: AppSection;
  targetId?: string;
  dedupeKey?: string;
}

export interface DisplayNotificationOptions {
  tag?: string;
  icon?: string;
  type?: NotificationEventType;
  section?: AppSection;
  targetId?: string;
  notificationId?: string;
}

export interface NotificationNavigatePayload {
  section: AppSection;
  targetId?: string;
  notificationId?: string;
}

const recentSentKeys = new Map<string, number>();
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let cachedSwRegistration: ServiceWorkerRegistration | null = null;

/**
 * Registers PRUNELLE's unified Service Worker once (singleton) and returns its registration.
 * Safely resolves to null in environments restricting Service Workers.
 */
export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (isCapacitorNative()) {
    return null;
  }
  if (cachedSwRegistration) return cachedSwRegistration;
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/service-worker.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        cachedSwRegistration = reg;
        reg.update().catch(() => {});
        return reg;
      })
      .catch(() => null);
  }
  return swRegistrationPromise;
}

/**
 * Subscribes to clicks dispatched from the Service Worker `notificationclick` handler.
 */
export function subscribeToServiceWorkerNotificationClicks(
  onNavigate: (target: NotificationNavigatePayload) => void
): () => void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const handler = (event: MessageEvent) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'PRUNELLE_NOTIFICATION_CLICK') {
      onNavigate({
        section: (msg.section as AppSection) || 'chats',
        targetId: typeof msg.targetId === 'string' && msg.targetId ? msg.targetId : undefined,
        notificationId:
          typeof msg.notificationId === 'string' && msg.notificationId
            ? msg.notificationId
            : undefined,
      });
    }
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}

/**
 * Retrieves the FCM registration token for the current browser and syncs it into `/fcmTokens/{uid}`.
 * Respects Firestore security rules (`create` vs `update` affectedKeys).
 */
export async function syncFcmTokenForUser(
  uid: string,
  swReg?: ServiceWorkerRegistration | null
): Promise<string | null> {
  if (!uid || typeof window === 'undefined') return null;
  if (!('Notification' in window) || Notification.permission !== 'granted') return null;

  try {
    const [messaging, { getToken }] = await Promise.all([
      getFirebaseMessaging(),
      import('firebase/messaging'),
    ]);
    if (!messaging) return null;

    const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
    if (!vapidKey) {
      return null;
    }

    const resolvedSwReg = swReg || (await registerNotificationServiceWorker());
    const token = await getToken(messaging, {
      vapidKey,
      ...(resolvedSwReg ? { serviceWorkerRegistration: resolvedSwReg } : {}),
    });

    if (!token || token.length < 10 || token.length > 512) {
      return null;
    }

    const platform = navigator.userAgent.slice(0, 40) || 'web';
    const tokenRef = doc(db, 'fcmTokens', uid);
    const existing = await getDoc(tokenRef).catch(() => null);
    if (existing?.exists()) {
      await updateDoc(tokenRef, {
        token,
        platform,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(tokenRef, {
        uid,
        token,
        platform,
        updatedAt: serverTimestamp(),
      });
    }
    return token;
  } catch {
    // Graceful fallback when VAPID key or Push API is unavailable in local/sandbox browsers
    return null;
  }
}

/**
 * Displays an OS / Service Worker notification with consistent branding and deep-link metadata.
 */
export async function displayAppNotification(
  title: string,
  body: string,
  opts?: DisplayNotificationOptions,
  swReg?: ServiceWorkerRegistration | null
): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  const section = opts?.section || 'chats';
  const targetId = opts?.targetId || '';
  const tag = opts?.tag || `prunelle-${Date.now()}`;
  const icon = opts?.icon || '/icons/prunelle-avatar.jpg';
  const params = new URLSearchParams({ section });
  if (targetId) params.set('targetId', targetId);
  const url = `/?${params.toString()}`;

  try {
    const resolvedReg = swReg || cachedSwRegistration;
    if (resolvedReg && 'showNotification' in resolvedReg) {
      await resolvedReg.showNotification(title, {
        body,
        icon,
        badge: '/icons/prunelle-avatar.jpg',
        tag,
        requireInteraction: opts?.type === 'incoming_call',
        data: {
          section,
          targetId,
          notificationId: opts?.notificationId || tag,
          type: opts?.type || 'message',
          url,
        },
      });
      return;
    }
    new Notification(title, { body, icon, tag });
  } catch {
    // Ignore browser/sandbox notification API restrictions
  }
}

export interface SubscribeForegroundFcmParams {
  uid: string;
  activeConversationId?: string | null;
  hidePreview?: boolean;
  swReg?: ServiceWorkerRegistration | null;
  seenMemory?: Set<string>;
  onForegroundAlert?: (item: AppNotificationItem) => void;
}

/**
 * Subscribes to Firebase Cloud Messaging foreground `onMessage` push events,
 * handles deduplication, preference filtering, privacy preview masking,
 * OS notification display when the tab is hidden, and in-app banner emission when visible.
 */
export async function subscribeToForegroundFcmMessages(
  params: SubscribeForegroundFcmParams
): Promise<() => void> {
  const {
    uid,
    activeConversationId = null,
    hidePreview = false,
    swReg = null,
    seenMemory = new Set<string>(),
    onForegroundAlert,
  } = params;

  if (!uid) return () => {};
  const [messaging, { onMessage }] = await Promise.all([
    getFirebaseMessaging(),
    import('firebase/messaging'),
  ]);
  if (!messaging) return () => {};

  const unsubscribe = onMessage(messaging, (payload: MessagePayload) => {
    const data = payload.data || {};
    const dedupeKey = data.dedupeKey || data.notificationId || payload.messageId || `fcm_${Date.now()}`;
    if (seenMemory.has(dedupeKey) || hasSeenNotificationId(uid, dedupeKey)) {
      return;
    }

    const eventType = (data.type as NotificationEventType) || 'message';
    if (!isNotificationTypeEnabled(getNotificationPrefs(uid), eventType)) {
      return;
    }

    seenMemory.add(dedupeKey);
    markNotificationSeenLocal(uid, dedupeKey);

    const section =
      (data.section as AppSection) ||
      (data.targetSection as AppSection) ||
      (eventType === 'incoming_call' ? 'calls' : 'chats');
    const targetId = data.targetId || undefined;

    // Suppress visual notification if user is already reading that exact conversation
    if (
      !document.hidden &&
      (eventType === 'message' || eventType === 'voice') &&
      targetId &&
      activeConversationId === targetId
    ) {
      return;
    }

    const title = payload.notification?.title || data.title || 'PRUNELLE';
    const rawBody = payload.notification?.body || data.body || 'Nouveau message reçu';
    const body = hidePreview ? 'Nouveau message (contenu masqué)' : rawBody;

    if (document.hidden) {
      void displayAppNotification(
        title,
        body,
        {
          tag: dedupeKey,
          notificationId: dedupeKey,
          icon: data.senderPhotoURL || payload.notification?.icon,
          type: eventType,
          section,
          targetId,
        },
        swReg
      );
      return;
    }

    if (onForegroundAlert) {
      onForegroundAlert({
        id: dedupeKey,
        recipientId: uid,
        senderId: data.senderId || uid,
        senderName: data.senderName || title,
        ...(data.senderPhotoURL ? { senderPhotoURL: data.senderPhotoURL } : {}),
        type: eventType,
        title,
        body,
        targetSection: section,
        targetId,
        read: false,
        createdAt: new Date(),
      });
    }
  });

  return unsubscribe;
}

/**
 * Persists a real notification event into `/users/{recipientId}/notifications/{notifId}`.
 * Uses deterministic dedupeKey IDs when provided (e.g. `msg_${messageId}`, `birthday_${uid}_${date}`)
 * so duplicate notifications are never sent twice.
 */
export async function emitNotificationToUser(params: EmitNotificationParams): Promise<void> {
  const {
    recipientId,
    senderId,
    senderName,
    senderPhotoURL,
    type,
    title,
    body,
    targetSection,
    targetId,
    dedupeKey,
  } = params;

  if (!recipientId || !senderId) return;
  // Never notify yourself about your own direct message/reaction unless it's a birthday/account event
  if (recipientId === senderId && type !== 'birthday' && type !== 'account_activity') {
    return;
  }

  const sanitizedKey = dedupeKey
    ? dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)
    : generateSafeId('notif');

  const now = Date.now();
  const prevSent = recentSentKeys.get(`${recipientId}:${sanitizedKey}`);
  if (prevSent && now - prevSent < 60_000) {
    return;
  }
  recentSentKeys.set(`${recipientId}:${sanitizedKey}`, now);
  if (recentSentKeys.size > 300) {
    const first = recentSentKeys.keys().next().value;
    if (first) recentSentKeys.delete(first);
  }

  try {
    const safeSenderPhoto =
      senderPhotoURL && senderPhotoURL.length <= 2048 ? senderPhotoURL : undefined;

    const notifPayload = {
      id: sanitizedKey,
      recipientId,
      senderId,
      senderName: senderName.slice(0, 80) || 'Utilisateur PRUNELLE',
      ...(safeSenderPhoto ? { senderPhotoURL: safeSenderPhoto } : {}),
      type,
      title: title.slice(0, 120),
      body: body.slice(0, 300),
      ...(targetSection ? { targetSection } : {}),
      ...(targetId ? { targetId: targetId.slice(0, 128) } : {}),
      read: false,
    };

    // Instant sub-20ms WebSocket push for active recipients + durable Firestore persistence
    void realtimeBus.sendInstantNotification({
      fromUid: senderId,
      recipientId,
      notification: notifPayload,
    });

    await setDoc(doc(db, 'users', recipientId, 'notifications', sanitizedKey), {
      ...notifPayload,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking: notification persistence failure must never break core chat/call flow
  }
}

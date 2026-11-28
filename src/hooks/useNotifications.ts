import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { realtimeBus } from '../lib/realtimeBus';
import {
  getNotificationPrefs,
  hasSeenNotificationId,
  isNotificationTypeEnabled,
  markNotificationSeenLocal,
} from '../lib/mediaCache';
import {
  displayAppNotification,
  registerNotificationServiceWorker,
  subscribeToForegroundFcmMessages,
  subscribeToServiceWorkerNotificationClicks,
  syncFcmTokenForUser,
} from '../lib/notifications';
import type {
  AppNotificationItem,
  AppSection,
  NotificationEventType,
  NotificationPreferences,
} from '../types/prunelle';

export interface NotificationNavigateTarget {
  section: AppSection;
  targetId?: string;
}

export function useNotifications(
  uid?: string,
  activeConversationId?: string | null,
  onNavigate?: (target: NotificationNavigateTarget) => void,
  hidePreview = false,
  enabled = true
) {
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied'
  );
  const [fcmEnabled, setFcmEnabled] = useState(false);
  const [swReady, setSwReady] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => getNotificationPrefs(uid));
  const [notifications, setNotifications] = useState<AppNotificationItem[]>([]);
  const [activeBanner, setActiveBanner] = useState<AppNotificationItem | null>(null);

  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const seenMemoryRef = useRef<Set<string>>(new Set());
  const sessionStartRef = useRef<number>(Date.now() - 8000);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPrefs(getNotificationPrefs(uid));
    const handlePrefsUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<NotificationPreferences>).detail;
      if (detail) setPrefs(detail);
      else setPrefs(getNotificationPrefs(uid));
    };
    window.addEventListener('prunelle:notif-prefs-changed', handlePrefsUpdate);
    return () => window.removeEventListener('prunelle:notif-prefs-changed', handlePrefsUpdate);
  }, [uid]);

  const presentBanner = useCallback((item: AppNotificationItem) => {
    setActiveBanner(item);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => {
      setActiveBanner(null);
    }, 5200);
  }, []);

  // Register unified Service Worker & bind notification click deep-linking
  useEffect(() => {
    if (!enabled) return;
    let mounted = true;
    void registerNotificationServiceWorker().then((reg) => {
      if (!mounted || !reg) return;
      swRegRef.current = reg;
      setSwReady(true);
    });

    const unsubClicks = subscribeToServiceWorkerNotificationClicks((target) => {
      if (onNavigate) {
        onNavigate({
          section: target.section,
          targetId: target.targetId,
        });
      }
    });

    return () => {
      mounted = false;
      unsubClicks();
    };
  }, [onNavigate, enabled]);

  // Automatically sync FCM token whenever user is authenticated & permission is already granted
  useEffect(() => {
    if (!enabled || !uid || permission !== 'granted') {
      setFcmEnabled(false);
      return;
    }
    let cancelled = false;
    void syncFcmTokenForUser(uid, swRegRef.current).then((token) => {
      if (!cancelled && token) {
        setFcmEnabled(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [uid, permission, swReady, enabled]);

  const showOsNotification = useCallback(
    async (
      title: string,
      body: string,
      opts?: {
        tag?: string;
        icon?: string;
        type?: NotificationEventType;
        section?: AppSection;
        targetId?: string;
      }
    ) => {
      await displayAppNotification(title, body, opts, swRegRef.current);
    },
    []
  );

  const requestNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      throw new Error('Les notifications ne sont pas supportées sur ce navigateur.');
    }
    const result = await Notification.requestPermission();
    setPermission(result);

    if (result === 'granted' && uid) {
      const token = await syncFcmTokenForUser(uid, swRegRef.current);
      if (token) {
        setFcmEnabled(true);
      }
    }
    return result;
  }, [uid]);

  // Listen to FCM foreground messages via centralized src/lib/notifications.ts helper
  useEffect(() => {
    if (!enabled || !uid || permission !== 'granted') return;
    let disposed = false;
    let unsub: (() => void) | undefined;

    void subscribeToForegroundFcmMessages({
      uid,
      activeConversationId,
      hidePreview,
      swReg: swRegRef.current,
      seenMemory: seenMemoryRef.current,
      onForegroundAlert: (item) => {
        if (!disposed) {
          presentBanner(item);
        }
      },
    }).then((cleanup) => {
      if (disposed) {
        cleanup();
      } else {
        unsub = cleanup;
      }
    });

    return () => {
      disposed = true;
      if (unsub) unsub();
    };
  }, [uid, permission, activeConversationId, hidePreview, presentBanner, enabled]);

  // Listen to real-time Firestore notification inbox (`/users/{uid}/notifications`)
  useEffect(() => {
    if (!enabled || !uid) {
      if (!uid) {
        setNotifications([]);
        setActiveBanner(null);
      }
      return;
    }

    const q = query(
      collection(db, 'users', uid, 'notifications'),
      where('recipientId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: AppNotificationItem[] = snap.docs.map((d) => d.data() as AppNotificationItem);
        setNotifications(items);

        const latestPrefs = getNotificationPrefs(uid);
        for (const item of items) {
          if (item.read) continue;
          if (seenMemoryRef.current.has(item.id) || hasSeenNotificationId(uid, item.id)) {
            continue;
          }

          // Determine timestamp in ms to avoid blasting historical unread alerts on boot
          const createdMs =
            item.createdAt instanceof Date
              ? item.createdAt.getTime()
              : item.createdAt && typeof item.createdAt === 'object' && 'toDate' in item.createdAt
              ? item.createdAt.toDate().getTime()
              : Date.now();

          seenMemoryRef.current.add(item.id);
          markNotificationSeenLocal(uid, item.id);

          if (createdMs < sessionStartRef.current) continue;
          if (!isNotificationTypeEnabled(latestPrefs, item.type)) continue;

          // Suppress alert if the user is actively viewing that exact conversation right now
          if (
            !document.hidden &&
            (item.type === 'message' || item.type === 'voice') &&
            item.targetId &&
            activeConversationId === item.targetId
          ) {
            void updateDoc(doc(db, 'users', uid, 'notifications', item.id), { read: true }).catch(
              () => {}
            );
            continue;
          }

          const maskedBody = hidePreview ? 'Nouveau message (contenu masqué)' : item.body;
          if (document.hidden) {
            void showOsNotification(item.title, maskedBody, {
              tag: item.id,
              icon: item.senderPhotoURL,
              type: item.type,
              section: item.targetSection || 'chats',
              targetId: item.targetId,
            });
          } else {
            presentBanner({ ...item, body: maskedBody });
          }
        }
      },
      () => {
        // Ignore transient offline snapshot issues
      }
    );

    return () => {
      unsub();
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    };
  }, [uid, activeConversationId, showOsNotification, hidePreview, presentBanner, enabled]);

  // Listen to instant WebSocket push notifications (`/ws`) for sub-20ms alerts with strict dedupeKey guard
  useEffect(() => {
    if (!enabled || !uid) return;
    realtimeBus.ensureConnected(uid);

    const unsubWs = realtimeBus.onNotify((ev) => {
      if (ev.recipientId !== uid) return;
      const raw = ev.notification || {};
      const notifId = typeof raw.id === 'string' && raw.id ? raw.id : `ws_${ev.ts}`;
      if (seenMemoryRef.current.has(notifId) || hasSeenNotificationId(uid, notifId)) {
        return;
      }
      const eventType = (raw.type as NotificationEventType) || 'message';
      const latestPrefs = getNotificationPrefs(uid);
      if (!isNotificationTypeEnabled(latestPrefs, eventType)) {
        return;
      }

      seenMemoryRef.current.add(notifId);
      markNotificationSeenLocal(uid, notifId);

      const targetSection = (raw.targetSection as AppSection) || 'chats';
      const targetId = typeof raw.targetId === 'string' ? raw.targetId : undefined;

      if (
        !document.hidden &&
        (eventType === 'message' || eventType === 'voice') &&
        targetId &&
        activeConversationId === targetId
      ) {
        return;
      }

      const title = typeof raw.title === 'string' ? raw.title : 'PRUNELLE';
      const rawBody = typeof raw.body === 'string' ? raw.body : 'Nouvelle notification';
      const maskedBody = hidePreview ? 'Nouveau message (contenu masqué)' : rawBody;
      const senderPhotoURL =
        typeof raw.senderPhotoURL === 'string' ? raw.senderPhotoURL : undefined;

      if (document.hidden) {
        void showOsNotification(title, maskedBody, {
          tag: notifId,
          icon: senderPhotoURL,
          type: eventType,
          section: targetSection,
          targetId,
        });
        return;
      }

      presentBanner({
        id: notifId,
        recipientId: uid,
        senderId: typeof raw.senderId === 'string' ? raw.senderId : ev.fromUid,
        senderName: typeof raw.senderName === 'string' ? raw.senderName : title,
        ...(senderPhotoURL ? { senderPhotoURL } : {}),
        type: eventType,
        title,
        body: maskedBody,
        targetSection,
        targetId,
        read: false,
        createdAt: new Date(ev.ts || Date.now()),
      });
    });

    return () => unsubWs();
  }, [uid, activeConversationId, hidePreview, presentBanner, showOsNotification, enabled]);

  const markNotificationRead = useCallback(
    async (notifId: string) => {
      if (!uid || !notifId) return;
      try {
        await updateDoc(doc(db, 'users', uid, 'notifications', notifId), { read: true });
      } catch {
        // Ignore permission or offline delay
      }
    },
    [uid]
  );

  const dismissBanner = useCallback(() => {
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    setActiveBanner(null);
  }, []);

  const notifyUser = useCallback(
    (
      title: string,
      body: string,
      opts?: {
        tag?: string;
        icon?: string;
        type?: NotificationEventType;
        section?: AppSection;
        targetId?: string;
      }
    ) => {
      const currentPrefs = getNotificationPrefs(uid);
      if (opts?.type && !isNotificationTypeEnabled(currentPrefs, opts.type)) return;
      if (opts?.tag && (seenMemoryRef.current.has(opts.tag) || hasSeenNotificationId(uid, opts.tag))) {
        return;
      }
      if (opts?.tag) {
        seenMemoryRef.current.add(opts.tag);
        markNotificationSeenLocal(uid, opts.tag);
      }
      if (document.hidden) {
        void showOsNotification(
          title,
          hidePreview ? 'Nouveau message (contenu masqué)' : body,
          opts
        );
      }
    },
    [uid, showOsNotification, hidePreview]
  );

  const unreadCount = notifications.filter((n) => !n.read).length;

  return {
    permission,
    fcmEnabled,
    swReady,
    prefs,
    notifications,
    unreadCount,
    activeBanner,
    requestNotifications,
    markNotificationRead,
    dismissBanner,
    notifyUser,
  };
}

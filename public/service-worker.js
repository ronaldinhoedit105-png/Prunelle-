/* eslint-disable no-undef */
// PRUNELLE Unified Service Worker
// - Static assets cache (Stale-While-Revalidate + offline shell fallback)
// - Profiles & conversations Stale-While-Revalidate cache (`prunelle-swr-data-v1`)
// - Firebase Cloud Messaging (FCM 13.3.0) background push notifications & deep linking

let fcmInitializedInSw = false;

try {
  importScripts('https://www.gstatic.com/firebasejs/13.3.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/13.3.0/firebase-messaging-compat.js');
} catch {
  // Offline startup without CDN: static + SWR caches remain 100% operational
}

const STATIC_CACHE = 'prunelle-static-v12';
const FONT_CACHE = 'prunelle-fonts-v1';
const DATA_CACHE = 'prunelle-swr-data-v1';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/wasm/wllama.wasm',
];

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAe0tnhZtFRr0BKK72eGHn0raKWPCyMOAE',
  authDomain: 'reverberant-climate-kc70r.firebaseapp.com',
  projectId: 'reverberant-climate-kc70r',
  storageBucket: 'reverberant-climate-kc70r.firebasestorage.app',
  messagingSenderId: '303948226779',
  appId: '1:303948226779:web:b3db33368c6e10ef20ecfe',
};

function buildNotificationTargetUrl(section, targetId) {
  const safeSection = section || 'chats';
  const params = new URLSearchParams();
  params.set('section', safeSection);
  if (targetId) params.set('targetId', targetId);
  return `/?${params.toString()}`;
}

function buildNotificationOptions(payload) {
  const data = (payload && payload.data) || {};
  const notif = (payload && payload.notification) || {};
  const hidePreview = data.hidePreview === 'true' || data.hidePreview === true;
  const eventType = data.type || 'message';
  const section = data.section || data.targetSection || (eventType === 'incoming_call' ? 'calls' : 'chats');
  const targetId = data.targetId || '';
  const title = notif.title || data.title || 'PRUNELLE';
  const rawBody = notif.body || data.body || 'Nouvelle activité sur PRUNELLE';
  const body = hidePreview ? 'Nouveau message (contenu masqué)' : rawBody;
  const tag = data.dedupeKey || data.notificationId || payload?.messageId || `prunelle-${Date.now()}`;
  const icon = data.senderPhotoURL || notif.icon || '/icons/icon-192.png';

  return {
    title,
    options: {
      body,
      icon,
      badge: '/icons/icon-192.png',
      tag,
      renotify: eventType === 'incoming_call',
      requireInteraction: eventType === 'incoming_call',
      vibrate: eventType === 'incoming_call' ? [200, 120, 200, 120, 320] : [120, 60, 120],
      data: {
        section,
        targetId,
        notificationId: data.notificationId || tag,
        type: eventType,
        url: data.url || buildNotificationTargetUrl(section, targetId),
      },
    },
  };
}

try {
  if (typeof firebase !== 'undefined') {
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    const messaging = firebase.messaging();
    fcmInitializedInSw = true;

    messaging.onBackgroundMessage((payload) => {
      const { title, options } = buildNotificationOptions(payload);
      return self.registration.showNotification(title, options).then(() =>
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          for (const client of clients) {
            client.postMessage({
              type: 'PRUNELLE_FCM_BACKGROUND',
              payload: {
                title,
                body: options.body,
                ...options.data,
              },
            });
          }
        })
      );
    });
  }
} catch {
  fcmInitializedInSw = false;
}

self.addEventListener('push', (event) => {
  // If Firebase Messaging compat already registered its own push handler, let it handle FCM messages
  if (fcmInitializedInSw) return;
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'PRUNELLE', body: event.data.text() } };
  }

  const { title, options } = buildNotificationOptions(payload);
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

async function warmBuiltAssetsFromManifest() {
  try {
    const res = await fetch('/api/sw-precache-manifest', { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    const assets = Array.isArray(json?.assets) ? json.assets.filter((u) => typeof u === 'string').slice(0, 14) : [];
    if (assets.length === 0) return;
    const cache = await caches.open(STATIC_CACHE);
    await Promise.all(
      assets.map(async (assetUrl) => {
        try {
          const hit = await cache.match(assetUrl);
          if (!hit) {
            await cache.add(assetUrl);
          }
        } catch {
          // Ignore individual asset failure
        }
      })
    );
  } catch {
    // Manifest optional in dev mode
  }
}

self.addEventListener('activate', (event) => {
  const validCaches = new Set([STATIC_CACHE, FONT_CACHE, DATA_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                (k.startsWith('prunelle-static-') ||
                  k.startsWith('prunelle-fonts-') ||
                  k.startsWith('prunelle-swr-data-')) &&
                !validCaches.has(k)
            )
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
      .then(() => warmBuiltAssetsFromManifest())
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (msg.type === 'PRUNELLE_SHOW_NOTIFICATION' && typeof msg.title === 'string') {
    const { title, options } = buildNotificationOptions({
      notification: { title: msg.title, body: msg.body || '' },
      data: msg.data || {},
    });
    event.waitUntil(self.registration.showNotification(title, options).catch(() => undefined));
    return;
  }

  // Persist Stale-While-Revalidate JSON snapshots for profiles & conversation lists
  if (msg.type === 'PRUNELLE_SWR_PUT' && typeof msg.cacheKey === 'string' && msg.cacheKey.startsWith('/_swr/')) {
    const cachePath = msg.cacheKey;
    const envelope = JSON.stringify({
      data: msg.payload,
      updatedAt: typeof msg.updatedAt === 'number' ? msg.updatedAt : Date.now(),
    });
    event.waitUntil(
      caches.open(DATA_CACHE).then((cache) =>
        cache.put(
          new Request(cachePath),
          new Response(envelope, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'X-Prunelle-Swr': 'cached',
            },
          })
        )
      )
    );
    return;
  }

  if (msg.type === 'PRUNELLE_CACHE_URLS' && Array.isArray(msg.urls)) {
    const urls = msg.urls.filter((u) => typeof u === 'string').slice(0, 30);
    event.waitUntil(
      caches.open(STATIC_CACHE).then((cache) =>
        Promise.all(
          urls.map((u) => cache.add(u).catch(() => undefined))
        )
      )
    );
  }
});

function isStaticAssetRequest(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return false;
  if (url.pathname === '/service-worker.js' || url.pathname === '/firebase-messaging-sw.js') {
    return false;
  }
  // Never cache Vite dev-server transforms/HMR modules so edits take effect immediately
  if (
    url.pathname.startsWith('/@vite/') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname.startsWith('/@fs/') ||
    url.pathname.startsWith('/@id/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return false;
  }
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/wasm/') ||
    /\.(?:css|svg|png|jpg|jpeg|webp|gif|ico|woff2?|ttf|json|wasm)$/i.test(url.pathname)
  );
}

function isSwrDataRequest(url) {
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname.startsWith('/_swr/') ||
    url.pathname.startsWith('/api/profiles') ||
    url.pathname.startsWith('/api/conversations')
  );
}

async function handleCacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const networkRes = await fetch(request);
  if (networkRes && networkRes.ok) {
    cache.put(request, networkRes.clone()).catch(() => {});
  }
  return networkRes;
}

async function handleStaleWhileRevalidate(event, request, cacheName, offlineFallbackJson = null) {
  const cache = await caches.open(cacheName);
  const cachedResponse = await cache.match(request);

  const networkPromise = fetch(request)
    .then((networkRes) => {
      if (networkRes && networkRes.ok) {
        cache.put(request, networkRes.clone()).catch(() => {});
      }
      return networkRes;
    })
    .catch(() => cachedResponse);

  if (cachedResponse) {
    event.waitUntil(networkPromise.catch(() => undefined));
    return cachedResponse;
  }

  const netRes = await networkPromise;
  if (netRes) return netRes;

  if (offlineFallbackJson !== null) {
    return new Response(JSON.stringify(offlineFallbackJson), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  return Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Virtual SWR profile & conversation snapshots: return immediately from cache if stored offline
  if (url.origin === self.location.origin && url.pathname.startsWith('/_swr/')) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        return new Response(JSON.stringify({ data: null, updatedAt: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      })
    );
    return;
  }

  // Stale-While-Revalidate for profile & conversation API endpoints
  if (isSwrDataRequest(url)) {
    event.respondWith(handleStaleWhileRevalidate(event, request, DATA_CACHE));
    return;
  }

  // Google Fonts: Stale-While-Revalidate / Cache fallback
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    event.respondWith(handleStaleWhileRevalidate(event, request, FONT_CACHE));
    return;
  }

  // Never intercept dynamic Google/Firebase backend traffic or auth handlers
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/auth/') ||
    url.pathname.startsWith('/__/firebase/') ||
    url.pathname.startsWith('/.well-known/') ||
    url.pathname === '/ws' ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('gstatic.com') ||
    url.hostname.includes('google.com') ||
    url.hostname.includes('firebaseapp.com') ||
    url.hostname.includes('firebasestorage.app') ||
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('recaptcha.net') ||
    url.hostname.includes('cloudfunctions.net')
  ) {
    return;
  }

  // Navigation shell: Network-first with cached offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(STATIC_CACHE);
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            Response.error()
          );
        })
    );
    return;
  }

  // Immutable hashed Vite chunks: Cache-First; other static assets: Stale-While-Revalidate
  if (isStaticAssetRequest(url)) {
    if (url.pathname.startsWith('/assets/') && /\.(?:js|css)$/i.test(url.pathname)) {
      event.respondWith(handleCacheFirst(request, STATIC_CACHE));
    } else {
      event.respondWith(handleStaleWhileRevalidate(event, request, STATIC_CACHE));
    }
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const section = data.section || 'chats';
  const targetId = data.targetId || '';
  const targetUrl = data.url || buildNotificationTargetUrl(section, targetId);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'PRUNELLE_NOTIFICATION_CLICK',
            section,
            targetId,
            notificationId: data.notificationId || '',
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  setPersistence,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import type { FirebaseStorage } from 'firebase/storage';
import type { Messaging } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';
import { isCapacitorNative } from './capacitorAuth';
import { isOfflineFirestoreError } from './firestoreErrors';

export { isOfflineFirestoreError };

const SAME_ORIGIN_AUTH_HOST_PATTERNS = [
  /\.run\.app$/i,
  /^prunelle\.ai\.studio$/i,
  /\.firebaseapp\.com$/i,
  /\.web\.app$/i,
];

const EXTRA_PUBLIC_AUTH_HOSTS: Set<string> = (() => {
  const raw = String(import.meta.env?.VITE_PUBLIC_AUTH_HOSTS || '').trim();
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const h = part.split(':')[0].trim().toLowerCase();
    if (h) out.add(h);
  }
  return out;
})();

export function isSameOriginAuthHost(hostOrHostname?: string): boolean {
  const h = (
    hostOrHostname ??
    (typeof window !== 'undefined' ? window.location.hostname : '')
  )
    .split(':')[0]
    .trim()
    .toLowerCase();
  if (!h) return false;
  return (
    SAME_ORIGIN_AUTH_HOST_PATTERNS.some((re) => re.test(h)) ||
    EXTRA_PUBLIC_AUTH_HOSTS.has(h)
  );
}

export function isSameOriginAuthActive(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && isSameOriginAuthHost(window.location.hostname);
}

const effectiveFirebaseConfig = {
  ...firebaseConfig,
  authDomain: isSameOriginAuthActive() ? window.location.host : firebaseConfig.authDomain,
};

const app = initializeApp(effectiveFirebaseConfig);

export const firebaseOAuthClientId: string =
  (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';

export const OAUTH_REDIRECT_PENDING_KEY = 'prunelle_oauth_redirect_pending_ts';
export const BEFORE_AUTH_STATE_KEY = 'prunelle_before_auth_state_v1';
export const BEFORE_AUTH_SESSION_CANARY_KEY = 'prunelle_before_auth_ss_canary';
const BEFORE_AUTH_MAX_AGE_MS = 10 * 60 * 1000;

export interface BeforeAuthState {
  attemptId: string;
  provider: 'google';
  method: 'redirect' | 'popup';
  origin: string;
  authDomain: string;
  startedAt: number;
  inWebView: boolean;
  inIframe: boolean;
  sameOriginAuth: boolean;
  sessionStorageVerified: boolean;
  localStorageVerified: boolean;
}

export interface BeforeAuthDiagnosticSnapshot {
  beforeAuth: BeforeAuthState | null;
  sessionCanarySurvived: boolean;
  hasFirebaseRedirectKeys: boolean;
  originMismatch: boolean;
  storageWipedByWebView: boolean;
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (isCapacitorNative()) return false;
  const ua = navigator.userAgent || '';
  return /\bwv\b|FBAN|FBAV|Instagram|Line\/|MicroMessenger|BytedanceWebview|TikTok/i.test(ua);
}

export function isAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function buildExternalBrowserHref(currentHref?: string): string {
  const raw =
    currentHref || (typeof window !== 'undefined' ? window.location.href : 'https://prunelle.ai.studio');
  if (isAndroidBrowser()) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const scheme = parsed.protocol.replace(':', '');
        return `intent://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(raw)};end`;
      }
    } catch {
      // Fallback to raw URL
    }
  }
  return raw;
}

export function isLocalStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const storage = window.localStorage;
    const probeKey = '__prunelle_ls_probe__';
    storage.setItem(probeKey, '1');
    const ok = storage.getItem(probeKey) === '1';
    storage.removeItem(probeKey);
    return ok;
  } catch {
    return false;
  }
}

export function isSessionStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const storage = window.sessionStorage;
    const probeKey = '__prunelle_ss_probe__';
    storage.setItem(probeKey, '1');
    const ok = storage.getItem(probeKey) === '1';
    storage.removeItem(probeKey);
    return ok;
  } catch {
    return false;
  }
}

export function isMobileOrStandaloneBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|wv|FBAN|FBAV|Instagram|MiuiBrowser/i.test(
    ua
  );
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as { standalone?: boolean }).standalone));
  return isMobileUa || isStandalone;
}

/**
 * Verifies storage availability right before initiating OAuth and records
 * a structured "before-auth" snapshot + sessionStorage canary so redirect return
 * can verify whether the APK WebView preserved sessionStorage across OAuth hops.
 */
export function captureBeforeAuthState(
  provider: 'google',
  method: 'redirect' | 'popup'
): { ok: boolean; state: BeforeAuthState; reason?: string } {
  const ssOk = isSessionStorageAvailable();
  const lsOk = isLocalStorageAvailable();
  const attemptId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  const state: BeforeAuthState = {
    attemptId,
    provider,
    method,
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    authDomain: effectiveFirebaseConfig.authDomain,
    startedAt: Date.now(),
    inWebView: isInAppWebView(),
    inIframe: isEmbeddedIframe(),
    sameOriginAuth: isSameOriginAuthActive(),
    sessionStorageVerified: ssOk,
    localStorageVerified: lsOk,
  };

  if (method === 'redirect' && !ssOk) {
    return {
      ok: false,
      state,
      reason: 'sessionStorage indisponible ou bloqué dans cette WebView.',
    };
  }

  let canaryStored = false;
  if (ssOk && typeof window !== 'undefined') {
    try {
      const canaryPayload = JSON.stringify({
        attemptId: state.attemptId,
        startedAt: state.startedAt,
        origin: state.origin,
      });
      window.sessionStorage.setItem(BEFORE_AUTH_SESSION_CANARY_KEY, canaryPayload);
      canaryStored =
        window.sessionStorage.getItem(BEFORE_AUTH_SESSION_CANARY_KEY) === canaryPayload;
      state.sessionStorageVerified = canaryStored;
    } catch {
      canaryStored = false;
      state.sessionStorageVerified = false;
    }
  }

  if (lsOk && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(BEFORE_AUTH_STATE_KEY, JSON.stringify(state));
      window.localStorage.setItem(OAUTH_REDIRECT_PENDING_KEY, String(state.startedAt));
    } catch {
      // Ignore quota/storage errors on localStorage
    }
  }

  if (method === 'redirect' && !canaryStored) {
    return {
      ok: false,
      state,
      reason: "Impossible d'écrire l'état de session dans sessionStorage avant la redirection.",
    };
  }

  return { ok: true, state };
}

export function markOAuthRedirectPending(): void {
  captureBeforeAuthState('google', 'redirect');
}

function listFirebaseSessionRedirectKeys(): string[] {
  if (typeof window === 'undefined') return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (
        k &&
        (k.startsWith('firebase:pendingRedirect') ||
          k.startsWith('firebase:redirectUser') ||
          k.startsWith('firebase:authEvent'))
      ) {
        keys.push(k);
      }
    }
  } catch {
    // Ignore restricted sessionStorage
  }
  return keys;
}

export function inspectBeforeAuthStateOnReturn(): BeforeAuthDiagnosticSnapshot {
  if (typeof window === 'undefined') {
    return {
      beforeAuth: null,
      sessionCanarySurvived: false,
      hasFirebaseRedirectKeys: false,
      originMismatch: false,
      storageWipedByWebView: false,
    };
  }

  let beforeAuth: BeforeAuthState | null = null;
  try {
    const raw = window.localStorage.getItem(BEFORE_AUTH_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as BeforeAuthState;
      if (
        parsed &&
        typeof parsed.startedAt === 'number' &&
        Date.now() - parsed.startedAt < BEFORE_AUTH_MAX_AGE_MS
      ) {
        beforeAuth = parsed;
      }
    }
  } catch {
    beforeAuth = null;
  }

  let sessionCanarySurvived = false;
  try {
    const canaryRaw = window.sessionStorage.getItem(BEFORE_AUTH_SESSION_CANARY_KEY);
    if (canaryRaw) {
      const canary = JSON.parse(canaryRaw) as { attemptId?: string; startedAt?: number };
      if (beforeAuth?.attemptId) {
        sessionCanarySurvived = canary?.attemptId === beforeAuth.attemptId;
      } else {
        sessionCanarySurvived =
          typeof canary?.startedAt === 'number' &&
          Date.now() - canary.startedAt < BEFORE_AUTH_MAX_AGE_MS;
      }
    }
  } catch {
    sessionCanarySurvived = false;
  }

  const hasFirebaseRedirectKeys = listFirebaseSessionRedirectKeys().length > 0;
  const originMismatch = Boolean(
    beforeAuth?.origin && window.location.origin && beforeAuth.origin !== window.location.origin
  );
  const storageWipedByWebView = Boolean(
    beforeAuth &&
      beforeAuth.method === 'redirect' &&
      beforeAuth.sessionStorageVerified &&
      !sessionCanarySurvived &&
      !hasFirebaseRedirectKeys
  );

  return {
    beforeAuth,
    sessionCanarySurvived,
    hasFirebaseRedirectKeys,
    originMismatch,
    storageWipedByWebView,
  };
}

export function consumeBeforeAuthState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(BEFORE_AUTH_STATE_KEY);
    window.localStorage.removeItem(OAUTH_REDIRECT_PENDING_KEY);
  } catch {
    // Ignore
  }
  try {
    window.sessionStorage.removeItem(BEFORE_AUTH_SESSION_CANARY_KEY);
  } catch {
    // Ignore
  }
}

export function consumeOAuthRedirectPendingFlag(maxAgeMs = BEFORE_AUTH_MAX_AGE_MS): boolean {
  if (typeof window === 'undefined') return false;
  let hadPending = false;
  try {
    const rawState = window.localStorage.getItem(BEFORE_AUTH_STATE_KEY);
    if (rawState) {
      const parsed = JSON.parse(rawState) as Partial<BeforeAuthState>;
      if (typeof parsed.startedAt === 'number' && Date.now() - parsed.startedAt < maxAgeMs) {
        hadPending = true;
      }
    }
    const rawTs = window.localStorage.getItem(OAUTH_REDIRECT_PENDING_KEY);
    if (rawTs) {
      const ts = Number(rawTs);
      if (Number.isFinite(ts) && Date.now() - ts < maxAgeMs) {
        hadPending = true;
      }
    }
  } catch {
    // Ignore
  }
  consumeBeforeAuthState();
  return hadPending;
}

export function hasOAuthRedirectReturnMarkers(): boolean {
  if (typeof window === 'undefined') return false;
  const snapshot = inspectBeforeAuthStateOnReturn();
  if (snapshot.beforeAuth || snapshot.sessionCanarySurvived || snapshot.hasFirebaseRedirectKeys) {
    return true;
  }
  try {
    const raw = window.localStorage.getItem(OAUTH_REDIRECT_PENDING_KEY);
    if (raw) {
      const ts = Number(raw);
      if (Number.isFinite(ts) && Date.now() - ts < BEFORE_AUTH_MAX_AGE_MS) return true;
    }
  } catch {
    // Ignore restricted storage
  }
  return false;
}

export function clearStaleFirebaseRedirectState(): void {
  if (typeof window === 'undefined') return;
  consumeBeforeAuthState();
  try {
    const keysToRemove = listFirebaseSessionRedirectKeys();
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore restricted sessionStorage
  }
}

export function hasPendingFirebaseRedirectInUrlOrStorage(): boolean {
  if (typeof window === 'undefined') return false;
  if (listFirebaseSessionRedirectKeys().length > 0) return true;
  if (hasOAuthRedirectReturnMarkers()) return true;
  try {
    const combined = `${window.location.search || ''}${window.location.hash || ''}`;
    if (!combined) return false;
    return (
      combined.includes('authType=signInViaRedirect') ||
      combined.includes('firebaseError=')
    );
  } catch {
    return false;
  }
}

function createResilientFirestore(): Firestore {
  // Embedded iframes, Capacitor native WebViews, and Android/in-app WebViews often stall on
  // WebChannel streaming (Listen/channel) for 10s before falling back, triggering backend
  // timeout warnings. Force long-polling directly in those environments.
  const forceLongPolling =
    isEmbeddedIframe() || isCapacitorNative() || isInAppWebView() || isAndroidBrowser();

  const transportSettings: FirestoreSettings = forceLongPolling
    ? {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 15 },
      }
    : {
        experimentalAutoDetectLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 15 },
      };

  try {
    return initializeFirestore(
      app,
      {
        ...transportSettings,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    // Fallback for restricted WebViews / partitioned iframes or HMR re-evaluation
    try {
      return initializeFirestore(
        app,
        {
          ...transportSettings,
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({}),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      try {
        return initializeFirestore(
          app,
          {
            ...transportSettings,
            localCache: memoryLocalCache(),
          },
          firebaseConfig.firestoreDatabaseId
        );
      } catch {
        return getFirestore(app, firebaseConfig.firestoreDatabaseId);
      }
    }
  }
}

let authPersistenceReadyPromise: Promise<void> = Promise.resolve();
let bootRedirectResultPromise: Promise<UserCredential | null> | null = null;

function createResilientAuth(): Auth {
  const preferLocalStorage = isInAppWebView() || isCapacitorNative();
  // Android WebViews / Capacitor runtimes frequently restrict or reset IndexedDB across cold restarts;
  // prioritizing browserLocalPersistence ensures auth tokens persist via DOM localStorage first.
  const orderedPersistence = preferLocalStorage
    ? [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence]
    : [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence];

  let instance: Auth;
  try {
    instance = initializeAuth(app, {
      persistence: orderedPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    authPersistenceReadyPromise = Promise.resolve();
  } catch {
    instance = getAuth(app);
    const primaryPersistence = preferLocalStorage ? browserLocalPersistence : indexedDBLocalPersistence;
    const secondaryPersistence = preferLocalStorage ? indexedDBLocalPersistence : browserLocalPersistence;
    authPersistenceReadyPromise = setPersistence(instance, primaryPersistence)
      .catch(() => setPersistence(instance, secondaryPersistence))
      .catch(() => setPersistence(instance, browserSessionPersistence))
      .catch(() => setPersistence(instance, inMemoryPersistence))
      .catch(() => undefined);
  }
  instance.useDeviceLanguage();
  return instance;
}

export async function ensureAuthPersistenceReady(): Promise<void> {
  await authPersistenceReadyPromise;
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
}

/**
 * Executes getRedirectResult(auth) as a module-level singleton promise after
 * persistence & authStateReady settle so React StrictMode double-mounts never
 * double-consume or drop single-use Firebase redirect state from sessionStorage.
 */
export function getBootRedirectResultOnce(): Promise<UserCredential | null> {
  if (!bootRedirectResultPromise) {
    bootRedirectResultPromise = ensureAuthPersistenceReady().then(() =>
      getRedirectResult(auth, browserPopupRedirectResolver)
    );
  }
  return bootRedirectResultPromise;
}

// Offline-capable Firestore with resilient transport & persistence fallback
export const db: Firestore = createResilientFirestore();

export const auth: Auth = createResilientAuth();

let storagePromise: Promise<FirebaseStorage> | null = null;
export function getFirebaseStorage(): Promise<FirebaseStorage> {
  if (!storagePromise) {
    storagePromise = import('firebase/storage').then(({ getStorage }) => getStorage(app));
  }
  return storagePromise;
}

let messagingPromise: Promise<Messaging | null> | null = null;
export function getFirebaseMessaging(): Promise<Messaging | null> {
  if (!messagingPromise) {
    messagingPromise = import('firebase/messaging')
      .then(async ({ getMessaging, isSupported }) => {
        const supported = await isSupported();
        return supported ? getMessaging(app) : null;
      })
      .catch(() => null);
  }
  return messagingPromise;
}

let activeNetworkRecoveryPromise: Promise<void> | null = null;
let lastForcedResetAt = 0;

/**
 * Recovers Firestore transport cleanly after network drop, device sleep, or Android backgrounding.
 * When `forceReset` is true (e.g., returning from >15s background), bounces network state so stale
 * half-open sockets reconnect immediately instead of hanging for 10s.
 */
export async function recoverFirestoreNetwork(forceReset = false): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (activeNetworkRecoveryPromise) return activeNetworkRecoveryPromise;

  activeNetworkRecoveryPromise = (async () => {
    try {
      const now = Date.now();
      if (forceReset && now - lastForcedResetAt > 15_000) {
        lastForcedResetAt = now;
        await disableNetwork(db).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      await enableNetwork(db).catch(() => {});
    } finally {
      activeNetworkRecoveryPromise = null;
    }
  })();

  return activeNetworkRecoveryPromise;
}

// Mandatory Firestore connection verification on boot (scheduled post-paint after auth/transport settle)
async function runConnectionProbe(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  if (typeof document !== 'undefined' && document.hidden) {
    return;
  }
  try {
    await Promise.race([
      ensureAuthPersistenceReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 1200)),
    ]);
  } catch {
    // Proceed even if auth persistence warmup timed out
  }
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    (typeof document !== 'undefined' && document.hidden)
  ) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      // Retry once after brief warmup in case initial TLS/channel handshake was racing boot
      if (
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        (typeof document === 'undefined' || !document.hidden)
      ) {
        await recoverFirestoreNetwork(false);
        await new Promise((resolve) => setTimeout(resolve, 2500));
        if (
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          (typeof document !== 'undefined' && document.hidden)
        ) {
          return;
        }
        try {
          await getDocFromServer(doc(db, 'test', 'connection'));
          return;
        } catch (retryError) {
          if (
            isOfflineFirestoreError(retryError) &&
            (typeof navigator === 'undefined' || navigator.onLine !== false) &&
            (typeof document === 'undefined' || !document.hidden)
          ) {
            console.warn('Firestore backend unreachable on boot; offline persistence remains active.');
          }
        }
      }
    }
  }
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => void runConnectionProbe(), { once: true });
    }
    return;
  }
  if (typeof document !== 'undefined' && document.hidden) {
    const onVisible = () => {
      if (!document.hidden) {
        document.removeEventListener('visibilitychange', onVisible);
        void runConnectionProbe();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return;
  }
  await runConnectionProbe();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let hiddenAtMs: number | null = document.hidden ? Date.now() : null;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAtMs = Date.now();
    } else {
      const awayMs = hiddenAtMs ? Date.now() - hiddenAtMs : 0;
      hiddenAtMs = null;
      if (navigator.onLine !== false) {
        void recoverFirestoreNetwork(awayMs > 15_000);
      }
    }
  });

  window.addEventListener('online', () => {
    void recoverFirestoreNetwork(true);
  });

  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted && navigator.onLine !== false) {
      void recoverFirestoreNetwork(true);
    }
  });

  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(() => void testConnection(), { timeout: 2500 });
  } else {
    window.setTimeout(() => void testConnection(), 1200);
  }
} else {
  void testConnection();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function generateSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function parseDateLike(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) {
    return Number.isNaN(ts.getTime()) ? null : ts;
  }
  if (typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof ts === 'object' && ts !== null) {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      const d = (ts as { toDate: () => Date }).toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const rec = ts as { seconds?: unknown; _seconds?: unknown };
    const secs =
      typeof rec.seconds === 'number'
        ? rec.seconds
        : typeof rec._seconds === 'number'
        ? rec._seconds
        : null;
    if (secs !== null) {
      return new Date(secs * 1000);
    }
  }
  return null;
}

export function formatTimestamp(ts: unknown): string {
  const date = parseDateLike(ts);
  if (!date) return '';
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function formatRelativeDay(ts: unknown): string {
  const date = parseDateLike(ts);
  if (!date) return '';
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (isToday) {
    return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

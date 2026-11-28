import { auth } from './firebase';
import { isCapacitorNative } from './capacitorAuth';

const DEFAULT_APK_API_BASE = 'https://ais-pre-as24md5d7gm7sx3qlvbzqe-303863676472.europe-west2.run.app';

export function getPrunelleApiBase(): string {
  const configured = String(import.meta.env.VITE_API_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured) return configured;
  if (
    isCapacitorNative() &&
    typeof window !== 'undefined' &&
    window.location.hostname === 'localhost'
  ) {
    return DEFAULT_APK_API_BASE;
  }
  return '';
}

export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = getPrunelleApiBase();
  if (!base) return pathOrUrl;
  return `${base}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;
}

export function resolveWsUrl(wsPath = '/ws'): string {
  const base = getPrunelleApiBase();
  if (base) {
    const wsBase = base.replace(/^http/i, 'ws');
    return `${wsBase}${wsPath.startsWith('/') ? wsPath : `/${wsPath}`}`;
  }
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${wsPath.startsWith('/') ? wsPath : `/${wsPath}`}`;
}

/**
 * Retrieves the signed-in user's Firebase ID token so backend AI, Bluw Up,
 * and signaling API routes can cryptographically verify identity.
 */
export async function getFirebaseAuthToken(forceRefresh = false): Promise<string | null> {
  try {
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
    const user = auth.currentUser;
    if (!user) return null;
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

/**
 * Drop-in fetch wrapper injecting Authorization: Bearer <Firebase ID Token>.
 * Retries once with a refreshed token if the server responds 401.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const target: RequestInfo | URL =
    typeof input === 'string' ? resolveApiUrl(input) : input;

  const buildHeaders = (token: string | null): Headers => {
    const headers = new Headers(init.headers);
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  };

  let token = await getFirebaseAuthToken(false);
  let res = await fetch(target, {
    ...init,
    headers: buildHeaders(token),
  });

  if (res.status === 401 && auth.currentUser) {
    token = await getFirebaseAuthToken(true);
    if (token) {
      res = await fetch(target, {
        ...init,
        headers: buildHeaders(token),
      });
    }
  }

  return res;
}

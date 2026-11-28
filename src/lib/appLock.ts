// Real PIN Hashing (SHA-256 salted) & WebAuthn Platform Biometric Verification

const PIN_KEY_PREFIX = 'prunelle_lock_pin_';
const WEBAUTHN_CRED_PREFIX = 'prunelle_webauthn_cred_';
const LOCKED_CHATS_PREFIX = 'prunelle_locked_chats_';

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPin(uid: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`prunelle:${uid}:${pin.trim()}`);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

export function hasPinConfigured(uid: string): boolean {
  return Boolean(localStorage.getItem(`${PIN_KEY_PREFIX}${uid}`));
}

export async function saveUserLockPin(uid: string, pin: string): Promise<void> {
  const clean = pin.trim();
  if (clean.length < 4 || clean.length > 12) {
    throw new Error('Le code secret doit contenir entre 4 et 12 caractères.');
  }
  const hashed = await hashPin(uid, clean);
  localStorage.setItem(`${PIN_KEY_PREFIX}${uid}`, hashed);
}

export async function verifyUserLockPin(uid: string, pin: string): Promise<boolean> {
  const stored = localStorage.getItem(`${PIN_KEY_PREFIX}${uid}`);
  if (!stored) return false;
  const hashed = await hashPin(uid, pin);
  return stored === hashed;
}

export function clearUserLockPin(uid: string): void {
  localStorage.removeItem(`${PIN_KEY_PREFIX}${uid}`);
  localStorage.removeItem(`${WEBAUTHN_CRED_PREFIX}${uid}`);
}

export function getLockedConversationIds(uid: string): string[] {
  try {
    const raw = localStorage.getItem(`${LOCKED_CHATS_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setConversationLocked(uid: string, conversationId: string, locked: boolean): string[] {
  const current = new Set(getLockedConversationIds(uid));
  if (locked) current.add(conversationId);
  else current.delete(conversationId);
  const next = Array.from(current);
  localStorage.setItem(`${LOCKED_CHATS_PREFIX}${uid}`, JSON.stringify(next));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('prunelle:lock-updated', { detail: { uid, conversationId, locked } })
    );
  }
  return next;
}

export async function isPlatformBiometricsSupported(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return false;
  }
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function hasBiometricEnrolled(uid: string): boolean {
  return Boolean(localStorage.getItem(`${WEBAUTHN_CRED_PREFIX}${uid}`));
}

export async function enrollPlatformBiometric(uid: string, displayName: string): Promise<boolean> {
  const supported = await isPlatformBiometricsSupported();
  if (!supported || !navigator.credentials?.create) {
    throw new Error("L'authentification biométrique de l'appareil n'est pas disponible sur ce navigateur.");
  }
  const challenge = window.crypto.getRandomValues(new Uint8Array(32));
  const userId = new TextEncoder().encode(uid).slice(0, 32);
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'PRUNELLE Messagerie' },
      user: {
        id: userId,
        name: uid,
        displayName: displayName || 'Utilisateur PRUNELLE',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      },
      timeout: 45000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) return false;
  const rawArr = Array.from(new Uint8Array(cred.rawId));
  localStorage.setItem(`${WEBAUTHN_CRED_PREFIX}${uid}`, JSON.stringify(rawArr));
  return true;
}

export async function verifyPlatformBiometric(uid: string): Promise<boolean> {
  const storedRaw = localStorage.getItem(`${WEBAUTHN_CRED_PREFIX}${uid}`);
  if (!storedRaw || !navigator.credentials?.get) return false;
  const arr = JSON.parse(storedRaw) as number[];
  const allowId = new Uint8Array(arr);
  const challenge = window.crypto.getRandomValues(new Uint8Array(32));

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ type: 'public-key', id: allowId.buffer as ArrayBuffer }],
      userVerification: 'required',
      timeout: 45000,
    },
  });
  return Boolean(assertion);
}

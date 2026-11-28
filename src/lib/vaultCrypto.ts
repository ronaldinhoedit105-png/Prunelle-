// Zero-knowledge AES-GCM 256 local encryption for PersonalVault items.
// Encodes encrypted title + text cleanly inside Firestore's existing VaultItem schema
// (text <= 8000 chars, mediaUrl <= 350000 chars) using PBKDF2 SHA-256 (120k iterations)
// or a device-bound random 256-bit wrap key stored locally.

export const VAULT_ENC_PREFIX = 'PRNV1:';
export const VAULT_MEDIA_ENC_PREFIX = 'data:application/octet-stream;prnv1,';

interface VaultEnvelope {
  v: 1;
  iv: string;
  ct: string;
  salt?: string;
  kdf: 'pin' | 'device';
}

interface DecryptedVaultBody {
  title: string;
  text?: string;
  mediaName?: string;
  mediaMimeType?: string;
}

const DEVICE_VAULT_KEY_PREFIX = 'prunelle_vault_devkey_v1_';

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

function getOrCreateDeviceSecret(uid: string): Uint8Array {
  const storageKey = `${DEVICE_VAULT_KEY_PREFIX}${uid}`;
  const existing = localStorage.getItem(storageKey);
  if (existing) {
    try {
      const raw = base64ToBytes(existing);
      if (raw.length === 32) return raw;
    } catch {
      // Regenerate corrupted secret
    }
  }
  const secret = window.crypto.getRandomValues(new Uint8Array(32));
  localStorage.setItem(storageKey, bytesToBase64(secret));
  return secret;
}

async function deriveVaultAesKey(
  uid: string,
  passphrase: string | undefined,
  saltBytes: Uint8Array
): Promise<{ key: CryptoKey; kdf: 'pin' | 'device' }> {
  const cleanPass = (passphrase || '').trim();
  if (cleanPass.length > 0) {
    const baseKey = await window.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(`prunelle-vault:${uid}:${cleanPass}`),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const aesKey = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes.buffer as ArrayBuffer,
        iterations: 120_000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return { key: aesKey, kdf: 'pin' };
  }

  const deviceSecret = getOrCreateDeviceSecret(uid);
  const aesKey = await window.crypto.subtle.importKey(
    'raw',
    deviceSecret.buffer as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { key: aesKey, kdf: 'device' };
}

export function isEncryptedVaultPayload(text?: string): boolean {
  return Boolean(text && text.startsWith(VAULT_ENC_PREFIX));
}

export async function encryptVaultItemPayload(opts: {
  uid: string;
  title: string;
  text?: string;
  mediaName?: string;
  mediaMimeType?: string;
  passphrase?: string;
}): Promise<string> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Chiffrement navigateur indisponible.');
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const { key, kdf } = await deriveVaultAesKey(opts.uid, opts.passphrase, salt);

  const body: DecryptedVaultBody = {
    title: opts.title,
    text: opts.text || '',
    mediaName: opts.mediaName,
    mediaMimeType: opts.mediaMimeType,
  };
  const encoded = new TextEncoder().encode(JSON.stringify(body));
  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    encoded
  );

  const envelope: VaultEnvelope = {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    kdf,
    ...(kdf === 'pin' ? { salt: bytesToBase64(salt) } : {}),
  };

  return `${VAULT_ENC_PREFIX}${JSON.stringify(envelope)}`;
}

export async function decryptVaultItemPayload(opts: {
  uid: string;
  encryptedText: string;
  passphrase?: string;
}): Promise<DecryptedVaultBody | null> {
  if (!isEncryptedVaultPayload(opts.encryptedText)) return null;
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;

  try {
    const env = JSON.parse(opts.encryptedText.slice(VAULT_ENC_PREFIX.length)) as VaultEnvelope;
    if (env.v !== 1 || !env.iv || !env.ct) return null;

    const salt = env.salt ? base64ToBytes(env.salt) : new Uint8Array(16);
    const iv = base64ToBytes(env.iv);
    const cipherBytes = base64ToBytes(env.ct);
    const { key } = await deriveVaultAesKey(
      opts.uid,
      env.kdf === 'pin' ? opts.passphrase : undefined,
      salt
    );

    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      cipherBytes.buffer as ArrayBuffer
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as DecryptedVaultBody;
  } catch {
    return null;
  }
}

export async function encryptVaultDataUrl(opts: {
  uid: string;
  dataUrl: string;
  passphrase?: string;
}): Promise<string | null> {
  if (!opts.dataUrl || opts.dataUrl.length > 240_000) {
    // Media hosted on external Firebase Storage URL or too large for inline encryption envelope
    return null;
  }
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const { key, kdf } = await deriveVaultAesKey(opts.uid, opts.passphrase, salt);
  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    new TextEncoder().encode(opts.dataUrl)
  );
  const envelope: VaultEnvelope = {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    kdf,
    ...(kdf === 'pin' ? { salt: bytesToBase64(salt) } : {}),
  };
  const encodedEnv = btoa(JSON.stringify(envelope));
  const full = `${VAULT_MEDIA_ENC_PREFIX}${encodedEnv}`;
  return full.length <= 345_000 ? full : null;
}

export async function decryptVaultDataUrl(opts: {
  uid: string;
  mediaUrl?: string;
  passphrase?: string;
}): Promise<string | undefined> {
  if (!opts.mediaUrl) return undefined;
  if (!opts.mediaUrl.startsWith(VAULT_MEDIA_ENC_PREFIX)) return opts.mediaUrl;
  try {
    const rawJson = atob(opts.mediaUrl.slice(VAULT_MEDIA_ENC_PREFIX.length));
    const env = JSON.parse(rawJson) as VaultEnvelope;
    const salt = env.salt ? base64ToBytes(env.salt) : new Uint8Array(16);
    const iv = base64ToBytes(env.iv);
    const ct = base64ToBytes(env.ct);
    const { key } = await deriveVaultAesKey(
      opts.uid,
      env.kdf === 'pin' ? opts.passphrase : undefined,
      salt
    );
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ct.buffer as ArrayBuffer
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return undefined;
  }
}

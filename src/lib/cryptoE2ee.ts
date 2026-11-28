// Real End-to-End Encryption (ECDH P-256 + AES-GCM 256) using browser Web Crypto API & IndexedDB

const DB_NAME = 'prunelle_e2ee_keystore';
const STORE_NAME = 'keys';
const AES_INFO = 'PRUNELLE-E2EE-V1';

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB E2EE indisponible'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openKeyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openKeyDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function ensureE2eeKeyPair(uid: string): Promise<string> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Web Crypto indisponible dans ce navigateur.');
  }

  const existingPub = await idbGet<string>(`pub_${uid}`);
  const existingPriv = await idbGet<JsonWebKey>(`priv_${uid}`);
  if (existingPub && existingPriv) {
    return existingPub;
  }

  const keyPair = await window.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );

  const pubJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privJwk = await window.crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const pubString = JSON.stringify(pubJwk);

  await idbSet(`pub_${uid}`, pubString);
  await idbSet(`priv_${uid}`, privJwk);
  return pubString;
}

async function getPrivateKey(uid: string): Promise<CryptoKey> {
  let privJwk = await idbGet<JsonWebKey>(`priv_${uid}`);
  if (!privJwk) {
    await ensureE2eeKeyPair(uid);
    privJwk = await idbGet<JsonWebKey>(`priv_${uid}`);
  }
  if (!privJwk) throw new Error('Clé privée E2EE introuvable.');

  return window.crypto.subtle.importKey(
    'jwk',
    privJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey', 'deriveBits']
  );
}

async function deriveSharedAesKey(myUid: string, peerPublicKeyString: string): Promise<CryptoKey> {
  const myPrivKey = await getPrivateKey(myUid);
  const peerJwk = JSON.parse(peerPublicKeyString) as JsonWebKey;
  const peerPubKey = await window.crypto.subtle.importKey(
    'jwk',
    peerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = await window.crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPubKey },
    myPrivKey,
    256
  );

  const hkdfKey = await window.crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, [
    'deriveKey',
  ]);

  return window.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('prunelle-salt-2026'),
      info: new TextEncoder().encode(AES_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptDirectText(
  myUid: string,
  peerPublicKeyString: string,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const aesKey = await deriveSharedAesKey(myUid, peerPublicKeyString);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    encoded
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptDirectText(
  myUid: string,
  peerPublicKeyString: string,
  ciphertext: string,
  ivBase64: string
): Promise<string> {
  const aesKey = await deriveSharedAesKey(myUid, peerPublicKeyString);
  const iv = base64ToBytes(ivBase64);
  const cipherBytes = base64ToBytes(ciphertext);
  const decryptedBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    cipherBytes.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(decryptedBuf);
}

export async function computeSafetyFingerprint(
  pubKeyA: string,
  pubKeyB: string
): Promise<string> {
  const sorted = [pubKeyA, pubKeyB].sort().join('|');
  const digest = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(sorted)
  );
  const arr = Array.from(new Uint8Array(digest));
  const blocks: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    const val = ((arr[i] << 8) | arr[i + 1]) % 10000;
    blocks.push(String(val).padStart(4, '0'));
  }
  return `${blocks.slice(0, 4).join(' ')} · ${blocks.slice(4, 8).join(' ')}`;
}

async function derivePassphraseWrapKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 150_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Exports the user's ECDH P-256 E2EE keypair encrypted with a user-chosen passphrase
 * (PBKDF2 150k SHA-256 + AES-GCM 256) so encrypted chat history stays readable on a new phone.
 */
export async function exportE2eeKeyBackup(uid: string, passphrase: string): Promise<string> {
  if (!passphrase || passphrase.trim().length < 6) {
    throw new Error('La phrase de sauvegarde doit contenir au moins 6 caractères.');
  }
  const pubString = await ensureE2eeKeyPair(uid);
  const privJwk = await idbGet<JsonWebKey>(`priv_${uid}`);
  if (!privJwk) {
    throw new Error('Clé privée E2EE introuvable sur cet appareil.');
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const wrapKey = await derivePassphraseWrapKey(passphrase.trim(), salt);

  const secretPayload = JSON.stringify({ uid, pubString, privJwk, exportedAt: Date.now() });
  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    wrapKey,
    new TextEncoder().encode(secretPayload)
  );

  return JSON.stringify({
    format: 'PRUNELLE_E2EE_BACKUP_V1',
    uid,
    kdf: 'PBKDF2-SHA256-150K',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  });
}

/**
 * Restores an encrypted E2EE backup JSON onto this device and verifies ownership & curve validity.
 */
export async function importE2eeKeyBackup(
  uid: string,
  backupJson: string,
  passphrase: string
): Promise<string> {
  if (!passphrase || passphrase.trim().length < 6) {
    throw new Error('Veuillez saisir votre phrase de sauvegarde.');
  }
  let parsed: {
    format?: string;
    uid?: string;
    salt?: string;
    iv?: string;
    ciphertext?: string;
  };
  try {
    parsed = JSON.parse(backupJson.trim());
  } catch {
    throw new Error('Fichier ou texte de sauvegarde JSON invalide.');
  }

  if (
    parsed.format !== 'PRUNELLE_E2EE_BACKUP_V1' ||
    !parsed.salt ||
    !parsed.iv ||
    !parsed.ciphertext
  ) {
    throw new Error('Format de sauvegarde E2EE PRUNELLE non reconnu.');
  }

  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ct = base64ToBytes(parsed.ciphertext);
  const wrapKey = await derivePassphraseWrapKey(passphrase.trim(), salt);

  let decodedStr: string;
  try {
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      wrapKey,
      ct.buffer as ArrayBuffer
    );
    decodedStr = new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Phrase de sauvegarde incorrecte ou sauvegarde corrompue.');
  }

  const inner = JSON.parse(decodedStr) as {
    uid?: string;
    pubString?: string;
    privJwk?: JsonWebKey;
  };
  if (inner.uid && inner.uid !== uid) {
    throw new Error('Cette sauvegarde appartient à un autre compte PRUNELLE.');
  }
  if (!inner.pubString || !inner.privJwk) {
    throw new Error('Clés E2EE manquantes dans la sauvegarde.');
  }

  // Validate JWK imports cleanly before overwriting local IndexedDB keys
  await window.crypto.subtle.importKey(
    'jwk',
    inner.privJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey', 'deriveBits']
  );

  await idbSet(`pub_${uid}`, inner.pubString);
  await idbSet(`priv_${uid}`, inner.privJwk);
  return inner.pubString;
}

export async function encryptDirectBytes(
  myUid: string,
  peerPublicKeyString: string,
  data: Uint8Array
): Promise<{ ciphertext: Uint8Array; ivBase64: string }> {
  const aesKey = await deriveSharedAesKey(myUid, peerPublicKeyString);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    data.buffer as ArrayBuffer
  );
  return {
    ciphertext: new Uint8Array(encryptedBuf),
    ivBase64: bytesToBase64(iv),
  };
}

export async function decryptDirectBytes(
  myUid: string,
  peerPublicKeyString: string,
  ciphertext: Uint8Array,
  ivBase64: string
): Promise<Uint8Array> {
  const aesKey = await deriveSharedAesKey(myUid, peerPublicKeyString);
  const iv = base64ToBytes(ivBase64);
  const plainBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    ciphertext.buffer as ArrayBuffer
  );
  return new Uint8Array(plainBuf);
}

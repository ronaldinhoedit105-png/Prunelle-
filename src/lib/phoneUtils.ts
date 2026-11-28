import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { authFetch } from './apiClient';
import {
  looksLikeEmail,
  validateAndFormatPhone,
  WORLD_COUNTRIES,
} from './countries';
import {
  auth,
  db,
  isOfflineFirestoreError,
} from './firebase';
import type {
  BlockedUserItem,
  SavedContactItem,
  UserPublicProfile,
} from '../types/prunelle';

export interface PhoneHashResponse {
  hash: string;
  e164: string;
  internationalFormatted: string;
  countryCode?: string;
}

export interface PhoneLookupResult {
  status: 'found' | 'not_found' | 'private' | 'self' | 'blocked';
  e164: string;
  internationalFormatted: string;
  phoneHash: string;
  user?: UserPublicProfile;
  message: string;
}

function toUserFriendlyPhoneError(err: unknown, fallback: string): Error {
  if (isOfflineFirestoreError(err)) {
    return new Error('Connexion Internet ou Firestore indisponible. Réessayez dès que le réseau est rétabli.');
  }
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');

  if (code === 'permission-denied' || msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return new Error(
      'Accès refusé par Firestore. Vérifiez que vous êtes connecté(e) avec un compte Google vérifié et actualisez l’application.'
    );
  }
  if (code === 'unauthenticated' || msg.includes('unauthenticated')) {
    return new Error('Session expirée : reconnectez-vous avec votre compte Google.');
  }
  if (msg && !msg.startsWith('{') && !msg.startsWith('Firestore Error:')) {
    return err instanceof Error ? err : new Error(msg);
  }
  return new Error(fallback);
}

export function maskPhoneNumber(e164: string): string {
  const clean = e164.trim();
  if (!clean) return '';
  if (clean.includes('•')) return clean;
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)}••••${clean.slice(-3)}`;
}

export async function requestPhoneHash(
  phoneRaw: string,
  countryIso = 'CD'
): Promise<PhoneHashResponse> {
  if (looksLikeEmail(phoneRaw) || phoneRaw.includes('@')) {
    throw new Error(
      'La recherche par adresse e-mail est désactivée. Saisissez un numéro de téléphone international (ex : +243 812 345 678).'
    );
  }

  const country =
    WORLD_COUNTRIES.find((c) => c.iso === countryIso) || WORLD_COUNTRIES[0];
  const validation = validateAndFormatPhone(country, phoneRaw);
  if (!validation.isValid || !validation.e164) {
    throw new Error(
      'Numéro de téléphone invalide. Vérifiez l’indicatif pays et les chiffres (ex : +243 812 345 678).'
    );
  }

  if (typeof auth.authStateReady === 'function' && !auth.currentUser) {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]).catch(() => {});
  }
  if (!auth.currentUser) {
    throw new Error('Session Google non détectée : veuillez vous reconnecter puis réessayer.');
  }

  let res: Response;
  try {
    res = await authFetch('/api/contacts/phone-hash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: validation.e164,
        countryIso,
        defaultCountry: countryIso,
      }),
    });
  } catch {
    throw new Error(
      'Connexion au serveur PRUNELLE impossible pour vérifier ce numéro. Vérifiez votre accès Internet.'
    );
  }

  let data: Partial<PhoneHashResponse> & { phoneHash?: string; error?: string } = {};
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = (await res.json()) as Partial<PhoneHashResponse> & {
        phoneHash?: string;
        error?: string;
      };
    } catch {
      data = {};
    }
  }

  const resolvedHash =
    typeof data.hash === 'string' && data.hash
      ? data.hash
      : typeof data.phoneHash === 'string' && data.phoneHash
      ? data.phoneHash
      : '';

  if (res.status === 401) {
    throw new Error(
      data.error || 'Session expirée : veuillez actualiser ou vous reconnecter avec Google.'
    );
  }
  if (res.status === 503) {
    throw new Error(
      data.error || 'Service de vérification temporairement indisponible. Réessayez dans quelques secondes.'
    );
  }
  if (res.status === 429) {
    throw new Error(
      data.error || 'Trop de vérifications simultanées. Patientez quelques secondes.'
    );
  }
  if (!res.ok || !resolvedHash || !data.e164) {
    throw new Error(
      data.error ||
        `Impossible de vérifier ce numéro sur le serveur (erreur HTTP ${res.status}).`
    );
  }

  return {
    hash: resolvedHash,
    e164: data.e164,
    internationalFormatted:
      data.internationalFormatted || validation.internationalFormatted,
    countryCode: data.countryCode,
  };
}

export async function lookupUserByPhone(
  currentUid: string,
  phoneRaw: string,
  countryIso = 'CD'
): Promise<PhoneLookupResult> {
  const hashed = await requestPhoneHash(phoneRaw, countryIso);

  let dirSnap;
  try {
    dirSnap = await getDoc(doc(db, 'phoneDirectory', hashed.hash));
  } catch (err) {
    console.error('lookupUserByPhone phoneDirectory error:', err);
    throw toUserFriendlyPhoneError(
      err,
      'Impossible de consulter l’annuaire des numéros pour le moment.'
    );
  }

  if (!dirSnap.exists()) {
    return {
      status: 'not_found',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message: `Ce numéro (${hashed.internationalFormatted}) n’est pas encore inscrit sur PRUNELLE.`,
    };
  }

  const entry = dirSnap.data() as { uid?: string };
  if (!entry?.uid) {
    return {
      status: 'not_found',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message: `Ce numéro (${hashed.internationalFormatted}) n’est pas encore inscrit sur PRUNELLE.`,
    };
  }

  if (entry.uid === currentUid) {
    return {
      status: 'self',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message: `Ce numéro (${hashed.internationalFormatted}) est déjà associé à votre compte.`,
    };
  }

  // Respect user block state in both directions
  const [iBlockedSnap, theyBlockedSnap] = await Promise.all([
    getDoc(doc(db, 'users', currentUid, 'blocked', entry.uid)).catch(() => null),
    getDoc(doc(db, 'users', entry.uid, 'blocked', currentUid)).catch(() => null),
  ]);

  if (iBlockedSnap?.exists()) {
    return {
      status: 'blocked',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message:
        'Vous avez bloqué l’utilisateur associé à ce numéro. Débloquez-le dans Contacts > Bloqués si besoin.',
    };
  }

  if (theyBlockedSnap?.exists()) {
    return {
      status: 'private',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message: 'Ce profil est introuvable ou a restreint sa visibilité.',
    };
  }

  try {
    const userSnap = await getDoc(doc(db, 'users', entry.uid));
    if (!userSnap.exists()) {
      return {
        status: 'private',
        e164: hashed.e164,
        internationalFormatted: hashed.internationalFormatted,
        phoneHash: hashed.hash,
        message: 'Ce profil est introuvable ou a restreint sa visibilité.',
      };
    }
    const user = userSnap.data() as UserPublicProfile;
    if (user.isDiscoverable === false || user.isInvisible === true) {
      return {
        status: 'private',
        e164: hashed.e164,
        internationalFormatted: hashed.internationalFormatted,
        phoneHash: hashed.hash,
        message:
          'Ce compte a activé le mode privé et n’accepte pas la recherche par numéro.',
      };
    }
    return {
      status: 'found',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      user,
      message: `Profil trouvé pour ${hashed.internationalFormatted}`,
    };
  } catch {
    return {
      status: 'private',
      e164: hashed.e164,
      internationalFormatted: hashed.internationalFormatted,
      phoneHash: hashed.hash,
      message:
        'Ce compte a limité sa visibilité publique dans ses paramètres de confidentialité.',
    };
  }
}

export async function syncUserPhoneRegistration(params: {
  uid: string;
  phoneRaw: string;
  countryIso: string;
  previousHash?: string;
}): Promise<{ e164: string; internationalFormatted: string; phoneHash: string }> {
  const { uid, phoneRaw, countryIso, previousHash } = params;
  const hashed = await requestPhoneHash(phoneRaw, countryIso);

  const dirRef = doc(db, 'phoneDirectory', hashed.hash);
  let existingDirSnap;
  try {
    existingDirSnap = await getDoc(dirRef);
  } catch (err) {
    console.error('syncUserPhoneRegistration read phoneDirectory error:', err);
    throw toUserFriendlyPhoneError(
      err,
      'Impossible de vérifier la disponibilité du numéro dans l’annuaire.'
    );
  }

  if (existingDirSnap.exists()) {
    const ownerUid = (existingDirSnap.data() as { uid?: string })?.uid;
    if (ownerUid && ownerUid !== uid) {
      throw new Error('Ce numéro de téléphone est déjà associé à un autre compte PRUNELLE.');
    }
  }

  // Claim new directory entry first so failed writes never wipe previousHash
  try {
    if (existingDirSnap.exists()) {
      await updateDoc(dirRef, {
        hash: hashed.hash,
        uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(dirRef, {
        hash: hashed.hash,
        uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.error('syncUserPhoneRegistration write phoneDirectory error:', err);
    throw toUserFriendlyPhoneError(
      err,
      'Impossible d’inscrire votre numéro dans l’annuaire PRUNELLE.'
    );
  }

  const privateRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privateRef);
    const currentUser = auth.currentUser;
    if (privSnap.exists()) {
      const existingData = privSnap.data() as { birthDate?: string; email?: string };
      const updatePayload: Record<string, unknown> = {
        phoneNumber: hashed.e164,
        phoneHash: hashed.hash,
        updatedAt: serverTimestamp(),
      };
      if (!existingData.birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(existingData.birthDate)) {
        updatePayload.birthDate = '2000-01-01';
      }
      if (!existingData.email && currentUser?.email) {
        updatePayload.email = currentUser.email;
      }
      await updateDoc(privateRef, updatePayload);
    } else {
      const fallbackDoc: Record<string, unknown> = {
        uid,
        phoneNumber: hashed.e164,
        phoneHash: hashed.hash,
        birthDate: '2000-01-01',
        authMethod: currentUser?.providerData?.some((p) => p.providerId === 'google.com')
          ? 'google'
          : 'email',
        updatedAt: serverTimestamp(),
      };
      if (currentUser?.email) fallbackDoc.email = currentUser.email;
      await setDoc(privateRef, fallbackDoc);
    }
  } catch (err) {
    console.error('syncUserPhoneRegistration write private/info error:', err);
    throw toUserFriendlyPhoneError(
      err,
      'Le numéro a été vérifié mais n’a pas pu être lié à votre compte privé.'
    );
  }

  // Clean up old hash only after the new registration succeeded
  if (previousHash && previousHash !== hashed.hash) {
    await deleteDoc(doc(db, 'phoneDirectory', previousHash)).catch(() => {});
  }

  return {
    e164: hashed.e164,
    internationalFormatted: hashed.internationalFormatted,
    phoneHash: hashed.hash,
  };
}

export async function unregisterUserPhone(uid: string, currentHash?: string): Promise<void> {
  if (currentHash) {
    await deleteDoc(doc(db, 'phoneDirectory', currentHash)).catch(() => {});
  }
  const privateRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privateRef);
    if (privSnap.exists()) {
      await updateDoc(privateRef, {
        phoneNumber: '',
        phoneHash: '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.error('unregisterUserPhone error:', err);
    throw toUserFriendlyPhoneError(err, 'Impossible de dissocier ce numéro du compte.');
  }
}

export async function saveUserContact(
  ownerUid: string,
  target: UserPublicProfile,
  phoneE164OrMasked?: string
): Promise<SavedContactItem> {
  if (!ownerUid || !target?.uid) {
    throw new Error('Informations de contact incomplètes.');
  }
  if (ownerUid === target.uid) {
    throw new Error('Vous ne pouvez pas vous ajouter vous-même dans vos contacts.');
  }

  const ref = doc(db, 'users', ownerUid, 'contacts', target.uid);
  const phoneMasked = phoneE164OrMasked ? maskPhoneNumber(phoneE164OrMasked) : undefined;
  const cleanDisplayName =
    (target.displayName || 'Contact PRUNELLE').trim().slice(0, 80) || 'Contact PRUNELLE';
  const cleanHandle = (target.handle || 'utilisateur').trim().slice(0, 40) || 'utilisateur';

  const baseFields: Record<string, unknown> = {
    id: target.uid,
    ownerId: ownerUid,
    displayName: cleanDisplayName,
    handle: cleanHandle,
    updatedAt: serverTimestamp(),
  };
  if (target.photoURL && target.photoURL.length <= 350000) {
    baseFields.photoURL = target.photoURL;
  }
  if (phoneMasked) {
    baseFields.phoneMasked = phoneMasked.slice(0, 32);
  }

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...baseFields,
        createdAt: existingSnap.data().createdAt || serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.error('saveUserContact error:', err);
    throw toUserFriendlyPhoneError(err, 'Impossible d’enregistrer ce contact.');
  }

  return {
    id: target.uid,
    ownerId: ownerUid,
    contactUid: target.uid,
    displayName: cleanDisplayName,
    handle: cleanHandle,
    photoURL: baseFields.photoURL as string | undefined,
    phoneMasked,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

export async function removeUserContact(ownerUid: string, contactUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', ownerUid, 'contacts', contactUid));
  } catch (err) {
    console.error('removeUserContact error:', err);
    throw toUserFriendlyPhoneError(err, 'Impossible de supprimer ce contact.');
  }
}

export async function blockUser(
  ownerUid: string,
  target: Pick<UserPublicProfile, 'uid' | 'displayName' | 'handle' | 'photoURL'>
): Promise<BlockedUserItem> {
  if (!ownerUid || !target?.uid || ownerUid === target.uid) {
    throw new Error('Action de blocage invalide.');
  }
  const blockRef = doc(db, 'users', ownerUid, 'blocked', target.uid);
  const cleanDisplayName =
    (target.displayName || 'Utilisateur PRUNELLE').trim().slice(0, 80) ||
    'Utilisateur PRUNELLE';
  const cleanHandle = (target.handle || 'utilisateur').trim().slice(0, 40) || 'utilisateur';

  const payload: Record<string, unknown> = {
    id: target.uid,
    ownerId: ownerUid,
    displayName: cleanDisplayName,
    handle: cleanHandle,
    createdAt: serverTimestamp(),
  };
  if (target.photoURL && target.photoURL.length <= 350000) {
    payload.photoURL = target.photoURL;
  }

  try {
    const existing = await getDoc(blockRef);
    if (!existing.exists()) {
      await setDoc(blockRef, payload);
    }
  } catch (err) {
    console.error('blockUser error:', err);
    throw toUserFriendlyPhoneError(err, 'Impossible de bloquer cet utilisateur.');
  }

  // Also remove from saved contacts if present
  await deleteDoc(doc(db, 'users', ownerUid, 'contacts', target.uid)).catch(() => {});

  return {
    id: target.uid,
    ownerId: ownerUid,
    displayName: cleanDisplayName,
    handle: cleanHandle,
    photoURL: payload.photoURL as string | undefined,
    createdAt: new Date(),
  };
}

export async function unblockUser(ownerUid: string, targetUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', ownerUid, 'blocked', targetUid));
  } catch (err) {
    console.error('unblockUser error:', err);
    throw toUserFriendlyPhoneError(err, 'Impossible de débloquer cet utilisateur.');
  }
}

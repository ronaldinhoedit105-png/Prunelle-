import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  GoogleAuthProvider,
  signInWithCredential,
  type Auth,
  type UserCredential,
} from 'firebase/auth';

export function isCapacitorNative(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getCapacitorPlatform(): 'android' | 'ios' | 'web' {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
    return 'web';
  } catch {
    return 'web';
  }
}

function isUserCanceledNativeAuth(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code || '').toLowerCase();
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code.includes('cancel') ||
    msg.includes('cancel') ||
    msg.includes('12501') ||
    msg.includes('16:') ||
    (msg.includes('getcredentialresponse') && msg.includes('abort')) ||
    msg.includes('getcredentialcancellationexception')
  );
}

function classifyNativeAuthError(error: unknown): Error {
  const msg = (error instanceof Error ? error.message : String(error || '')).trim();
  const lower = msg.toLowerCase();

  if (lower.includes('will_be_overridden') || lower.includes('default_web_client_id')) {
    const err = new Error(
      "Configuration Firebase Android incomplète : placez android/app/google-services.json depuis Firebase Console puis recompilez l'APK."
    ) as Error & { code?: string };
    err.code = 'auth/missing-credential';
    return err;
  }

  if (
    lower.includes('10:') ||
    lower.includes('developer_error') ||
    lower.includes('sha-1') ||
    lower.includes('caller not configured')
  ) {
    const err = new Error(
      "Empreinte SHA-1 / SHA-256 ou package Android non reconnu par Google OAuth (DEVELOPER_ERROR 10). Ajoutez le SHA-1 et SHA-256 de votre keystore dans Firebase Console pour com.prunelle.app puis mettez à jour google-services.json."
    ) as Error & { code?: string };
    err.code = 'auth/developer-error';
    return err;
  }

  if (lower.includes('nocredentialexception') || lower.includes('no credentials available')) {
    const err = new Error(
      "Aucun compte Google disponible sur cet appareil Android (ou Google Play Services / SHA-1 non configuré). Vérifiez qu'un compte Google est connecté dans les paramètres Android."
    ) as Error & { code?: string };
    err.code = 'auth/missing-credential';
    return err;
  }

  return error instanceof Error ? error : new Error(msg || 'Erreur Google Sign-In Android.');
}

/**
 * Native Google Sign-In bridge for Capacitor Android / iOS.
 * Uses Android Credential Manager (with Play Services GoogleSignIn fallback)
 * to obtain a real Google ID Token without any WebView redirect or sessionStorage hop,
 * then signs into the Firebase JS SDK via GoogleAuthProvider.credential(idToken).
 */
export async function signInWithGoogleCapacitorNative(auth: Auth): Promise<UserCredential> {
  if (!isCapacitorNative()) {
    throw new Error('Capacitor native runtime is required for native Google Sign-In.');
  }

  let nativeResult;
  try {
    nativeResult = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
      useCredentialManager: true,
    });
  } catch (primaryErr) {
    if (isUserCanceledNativeAuth(primaryErr)) {
      const canceledErr = new Error('Connexion Google annulée.') as Error & { code?: string };
      canceledErr.code = 'auth/popup-closed-by-user';
      throw canceledErr;
    }
    // Fallback to legacy Play Services GoogleSignInClient on Android devices where Credential Manager is unavailable
    try {
      nativeResult = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager: false,
      });
    } catch (fallbackErr) {
      if (isUserCanceledNativeAuth(fallbackErr)) {
        const canceledErr = new Error('Connexion Google annulée.') as Error & { code?: string };
        canceledErr.code = 'auth/popup-closed-by-user';
        throw canceledErr;
      }
      throw classifyNativeAuthError(fallbackErr);
    }
  }

  const idToken = nativeResult?.credential?.idToken;
  const accessToken = nativeResult?.credential?.accessToken;

  if (!idToken) {
    const tokenErr = new Error(
      "Le SDK natif Android n'a pas reçu de jeton Google (idToken). Vérifiez android/app/google-services.json (default_web_client_id) et les empreintes SHA-1/SHA-256 dans Firebase Console."
    ) as Error & { code?: string };
    tokenErr.code = 'auth/missing-credential';
    throw tokenErr;
  }

  const credential = GoogleAuthProvider.credential(idToken, accessToken || undefined);
  return signInWithCredential(auth, credential);
}

export async function signOutCapacitorNative(): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    await FirebaseAuthentication.signOut();
  } catch {
    // Ignore native sign-out cleanup errors
  }
}

export interface CapacitorGoogleAuthDiagnostic {
  isNative: boolean;
  platform: 'android' | 'ios' | 'web';
  origin: string;
  pluginRegistered: boolean;
  nativeBridgeResponded: boolean;
  nativeCurrentUserPresent: boolean;
  error?: string;
}

export async function diagnoseCapacitorGoogleAuth(): Promise<CapacitorGoogleAuthDiagnostic> {
  const isNative = isCapacitorNative();
  const platform = getCapacitorPlatform();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const pluginRegistered =
    typeof Capacitor.isPluginAvailable === 'function'
      ? Capacitor.isPluginAvailable('FirebaseAuthentication')
      : false;

  if (!isNative || !pluginRegistered) {
    return {
      isNative,
      platform,
      origin,
      pluginRegistered,
      nativeBridgeResponded: false,
      nativeCurrentUserPresent: false,
      error: !isNative
        ? 'Exécuté hors conteneur natif Capacitor.'
        : 'Plugin FirebaseAuthentication introuvable dans Capacitor.',
    };
  }

  try {
    const current = await FirebaseAuthentication.getCurrentUser();
    return {
      isNative,
      platform,
      origin,
      pluginRegistered,
      nativeBridgeResponded: true,
      nativeCurrentUserPresent: Boolean(current?.user),
    };
  } catch (err) {
    return {
      isNative,
      platform,
      origin,
      pluginRegistered,
      nativeBridgeResponded: false,
      nativeCurrentUserPresent: false,
      error: err instanceof Error ? err.message : String(err || 'Native bridge error'),
    };
  }
}

if (typeof window !== 'undefined') {
  (
    window as unknown as {
      __prunelleDiagnoseGoogleAuth?: typeof diagnoseCapacitorGoogleAuth;
    }
  ).__prunelleDiagnoseGoogleAuth = diagnoseCapacitorGoogleAuth;
}

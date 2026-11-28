import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromCache,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  clearStaleFirebaseRedirectState,
  consumeBeforeAuthState,
  db,
  ensureAuthPersistenceReady,
  getBootRedirectResultOnce,
  handleFirestoreError,
  hasOAuthRedirectReturnMarkers,
  hasPendingFirebaseRedirectInUrlOrStorage,
  inspectBeforeAuthStateOnReturn,
  isOfflineFirestoreError,
  OperationType,
} from '../lib/firebase';
import { signOutCapacitorNative } from '../lib/capacitorAuth';
import { ensureE2eeKeyPair } from '../lib/cryptoE2ee';
import { getOrCreateDeviceId } from '../lib/privacyGuard';
import {
  readSwrCache,
  readSwrSnapshotFromServiceWorker,
  syncSwrSnapshotToServiceWorker,
  writeSwrCache,
} from '../lib/mediaCache';
import { enqueueOfflineMutation } from '../lib/offlineQueue';
import { realtimeBus } from '../lib/realtimeBus';
import type { AuthMethod, UserPrivateInfo, UserPublicProfile } from '../types/prunelle';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  firebaseUser: User | null;
  authLoading: boolean;
  hasRestoredSession: boolean;
  restoredUid: string | null;
  isVerified: boolean;
  isAdmin: boolean;
  profile: UserPublicProfile | null;
  privateInfo: UserPrivateInfo | null;
  profileLoading: boolean;
  needsOnboarding: boolean;
  isBirthdayToday: boolean;
  completeOnboarding: (data: {
    displayName: string;
    handle: string;
    birthDate: string;
    bio?: string;
    photoURL?: string;
  }) => Promise<void>;
  updateUserProfile: (data: {
    displayName: string;
    handle: string;
    bio: string;
    customStatus?: string;
    photoURL?: string;
    avatarType?: UserPublicProfile['avatarType'];
    animatedAvatarUrl?: string;
    coverUrl?: string;
    coverPreset?: string;
    profileColor?: string;
    profileEffect?: UserPublicProfile['profileEffect'];
    animatedProfileVisibility?: UserPublicProfile['animatedProfileVisibility'];
    animationsEnabled?: boolean;
    birthDate: string;
    showBirthday: boolean;
  }) => Promise<void>;
  updatePrivacyAndAppearance: (data: Partial<UserPublicProfile>) => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  resendVerificationEmail: () => Promise<void>;
  logout: () => Promise<void>;
  authStartupError: string | null;
  clearAuthStartupError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function checkIsVerified(user: User | null): boolean {
  if (!user) return false;
  if (user.emailVerified) return true;
  if (user.phoneNumber) return true;
  return user.providerData.some((p) => p.providerId === 'phone');
}

function getAuthMethod(user: User): AuthMethod {
  if (user.phoneNumber || user.providerData.some((p) => p.providerId === 'phone')) {
    return 'phone';
  }
  if (user.providerData.some((p) => p.providerId === 'google.com')) {
    return 'google';
  }
  return 'email';
}

const LAST_VERIFIED_SESSION_KEY = 'prunelle_last_verified_session_v1';
const LAST_VERIFIED_SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

interface CachedSessionSnapshot {
  uid: string;
  emailVerified: boolean;
  hasPhone: boolean;
  email?: string;
  updatedAt: number;
}

function readCachedVerifiedSession(): {
  session: CachedSessionSnapshot;
  profile: UserPublicProfile;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    if (hasOAuthRedirectReturnMarkers()) return null;
    const raw = window.localStorage.getItem(LAST_VERIFIED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSessionSnapshot>;
    if (
      !parsed?.uid ||
      typeof parsed.uid !== 'string' ||
      (!parsed.emailVerified && !parsed.hasPhone)
    ) {
      return null;
    }
    if (
      typeof parsed.updatedAt === 'number' &&
      Date.now() - parsed.updatedAt > LAST_VERIFIED_SESSION_MAX_AGE_MS
    ) {
      return null;
    }
    const cachedProf = readSwrCache<UserPublicProfile>(
      `prunelle_swr_self_profile_${parsed.uid}`,
      LAST_VERIFIED_SESSION_MAX_AGE_MS
    );
    if (!cachedProf?.data?.uid) return null;
    return {
      session: {
        uid: parsed.uid,
        emailVerified: Boolean(parsed.emailVerified),
        hasPhone: Boolean(parsed.hasPhone),
        email: typeof parsed.email === 'string' ? parsed.email : undefined,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      },
      profile: cachedProf.data,
    };
  } catch {
    return null;
  }
}

function persistCachedVerifiedSession(user: User | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!user || !checkIsVerified(user)) {
      window.localStorage.removeItem(LAST_VERIFIED_SESSION_KEY);
      return;
    }
    const snap: CachedSessionSnapshot = {
      uid: user.uid,
      emailVerified: Boolean(user.emailVerified),
      hasPhone: Boolean(
        user.phoneNumber || user.providerData.some((p) => p.providerId === 'phone')
      ),
      email: user.email || undefined,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(LAST_VERIFIED_SESSION_KEY, JSON.stringify(snap));
  } catch {
    // Ignore storage quota errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const {
    setTheme,
    setFontPreference,
    setAccentTheme,
    setDefaultWallpaper,
    setAppBackgroundWallpaper,
    setProfileAnimationsGlobal,
  } = useTheme();
  const [initialRestore] = useState(() => readCachedVerifiedSession());
  const [restoredUid, setRestoredUid] = useState<string | null>(
    () => initialRestore?.session.uid || null
  );
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(() => !initialRestore);
  const [profile, setProfile] = useState<UserPublicProfile | null>(
    () => initialRestore?.profile || null
  );
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authStartupError, setAuthStartupError] = useState<string | null>(null);
  const syncedAppearanceUidRef = useRef<string | null>(null);

  const clearAuthStartupError = useCallback(() => {
    setAuthStartupError(null);
  }, []);

  const hasRestoredSession = Boolean(restoredUid && profile);
  const isVerified = checkIsVerified(firebaseUser);
  const isAdmin = Boolean(
    firebaseUser?.email?.toLowerCase() === 'bmuteb40@gmail.com' && firebaseUser?.emailVerified
  );

  useEffect(() => {
    let active = true;
    const returnDiagnostic = inspectBeforeAuthStateOnReturn();
    const shouldResolveRedirect = hasPendingFirebaseRedirectInUrlOrStorage();
    let redirectSettled = !shouldResolveRedirect;
    let authStateObserved = false;

    const finishBootIfReady = (user: User | null) => {
      if (!active) return;
      if (user || (authStateObserved && redirectSettled)) {
        window.clearTimeout(bootGuardTimer);
        setAuthLoading(false);
      }
    };

    // Ensure persistence (browserLocalPersistence on WebView/Capacitor, indexedDB on standard browsers)
    // and authStateReady settle before resolving startup auth state.
    const bootGuardTimer = window.setTimeout(() => {
      if (active) {
        setAuthLoading(false);
      }
    }, 4000);

    void ensureAuthPersistenceReady().finally(() => {
      if (!shouldResolveRedirect && active) {
        finishBootIfReady(auth.currentUser);
      }
    });

    if (shouldResolveRedirect) {
      getBootRedirectResultOnce()
        .then((res) => {
          if (!active) return;
          consumeBeforeAuthState();
          if (res?.user) {
            setAuthStartupError(null);
          }
        })
        .catch((err: unknown) => {
          if (!active) return;
          consumeBeforeAuthState();
          // authStateReady() has already completed inside getBootRedirectResultOnce(),
          // so auth.currentUser accurately reflects any restored persisted session.
          if (auth.currentUser) {
            clearStaleFirebaseRedirectState();
            return;
          }
          const code = (err as { code?: string })?.code || '';
          const msg = err instanceof Error ? err.message : String(err || '');
          if (
            code === 'auth/missing-initial-state' ||
            msg.toLowerCase().includes('missing initial state')
          ) {
            clearStaleFirebaseRedirectState();
            if (returnDiagnostic.originMismatch && returnDiagnostic.beforeAuth) {
              setAuthStartupError(
                `Origine OAuth différente au retour de redirection (${returnDiagnostic.beforeAuth.origin} → ${window.location.origin}). Vérifiez les domaines autorisés et Digital Asset Links.`
              );
            } else if (returnDiagnostic.storageWipedByWebView) {
              setAuthStartupError(
                "La session de redirection précédente a été effacée par le navigateur ou la WebView Android. Cliquez simplement sur « Continuer avec un compte Google » pour vous connecter directement."
              );
            } else {
              setAuthStartupError(
                "La session de redirection Google précédente n'a pas été conservée par votre navigateur. Cliquez sur « Continuer avec un compte Google » pour ouvrir la fenêtre directe."
              );
            }
          } else if (code === 'auth/unauthorized-domain') {
            const host = typeof window !== 'undefined' ? window.location.hostname : '';
            setAuthStartupError(
              `Domaine non autorisé dans Firebase Console (${host}). Ajoutez-le dans Authentication > Settings > Authorized domains.`
            );
          } else if (code && code !== 'auth/no-current-user') {
            setAuthStartupError(msg || "Erreur lors du retour d'authentification Google.");
          }
        })
        .finally(() => {
          redirectSettled = true;
          finishBootIfReady(auth.currentUser);
        });
    }

    const unsub = onAuthStateChanged(auth, (user) => {
      authStateObserved = true;
      setFirebaseUser(user);
      if (!user) {
        persistCachedVerifiedSession(null);
        setRestoredUid(null);
        setProfile(null);
        setPrivateInfo(null);
        setProfileLoading(false);
        finishBootIfReady(null);
        return;
      }

      setAuthStartupError(null);
      if (checkIsVerified(user)) {
        persistCachedVerifiedSession(user);
        setRestoredUid(user.uid);
        const cached = readSwrCache<UserPublicProfile>(
          `prunelle_swr_self_profile_${user.uid}`,
          LAST_VERIFIED_SESSION_MAX_AGE_MS
        );
        if (cached?.data) {
          setProfile(cached.data);
          setProfileLoading(false);
        } else {
          // Keep profileLoading true immediately so AuthScreen onboarding never flashes for 1 frame
          setProfileLoading(true);
        }
      } else {
        setRestoredUid(null);
        setProfileLoading(false);
      }
      finishBootIfReady(user);
    });
    return () => {
      active = false;
      window.clearTimeout(bootGuardTimer);
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!firebaseUser || !isVerified) {
      if (!restoredUid) {
        setProfile(null);
        setPrivateInfo(null);
        setProfileLoading(false);
      }
      return;
    }

    const profileSwrKey = `prunelle_swr_self_profile_${firebaseUser.uid}`;
    const privateSwrKey = `prunelle_swr_self_private_${firebaseUser.uid}`;
    const swSwrProfilePath = `/_swr/self-profile/${firebaseUser.uid}`;
    const cachedProfile = readSwrCache<UserPublicProfile>(profileSwrKey, 30_000);
    const cachedPrivate = readSwrCache<UserPrivateInfo>(privateSwrKey, 60_000);

    const applySelfProfile = (p: UserPublicProfile) => {
      setProfile(p);
      const isInitialForUid = syncedAppearanceUidRef.current !== p.uid;
      if (isInitialForUid) {
        syncedAppearanceUidRef.current = p.uid;
      }
      if (p.themePreference) setTheme(p.themePreference);
      else if (isInitialForUid) setTheme('light');

      if (p.fontPreference) setFontPreference(p.fontPreference);
      else if (isInitialForUid) setFontPreference('sans');

      if (p.accentTheme) setAccentTheme(p.accentTheme);
      else if (isInitialForUid) setAccentTheme('plum');

      if (p.wallpaperPreference) setDefaultWallpaper(p.wallpaperPreference);
      else if (isInitialForUid) setDefaultWallpaper('default');

      if (p.appBackgroundWallpaper) setAppBackgroundWallpaper(p.appBackgroundWallpaper);
      else if (isInitialForUid) setAppBackgroundWallpaper('none');

      if (typeof p.animationsEnabled === 'boolean') {
        setProfileAnimationsGlobal(p.animationsEnabled);
      } else if (isInitialForUid) {
        setProfileAnimationsGlobal(true);
      }
    };

    if (cachedProfile?.data) {
      applySelfProfile(cachedProfile.data);
      setProfileLoading(false);
    } else {
      setProfileLoading(true);
      void readSwrSnapshotFromServiceWorker<UserPublicProfile>(swSwrProfilePath, 30_000).then(
        (swHit) => {
          if (swHit?.data) {
            applySelfProfile(swHit.data);
            writeSwrCache(profileSwrKey, swHit.data);
            setProfileLoading(false);
          }
        }
      );
    }

    if (cachedPrivate?.data) {
      setPrivateInfo(cachedPrivate.data);
    }

    const userRef = doc(db, 'users', firebaseUser.uid);
    const unsubProfile = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserPublicProfile;
          applySelfProfile(data);
          writeSwrCache(profileSwrKey, data);
          void syncSwrSnapshotToServiceWorker(swSwrProfilePath, data);
        } else if (!cachedProfile?.data) {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (error) => {
        setProfileLoading(false);
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(error)) {
          handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
        }
      }
    );

    const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');
    const unsubPrivate = onSnapshot(
      privateRef,
      (snap) => {
        if (snap.exists()) {
          const priv = snap.data() as UserPrivateInfo;
          setPrivateInfo(priv);
          writeSwrCache(privateSwrKey, priv);
        }
      },
      (error) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(error)) {
          handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}/private/info`);
        }
      }
    );

    return () => {
      unsubProfile();
      unsubPrivate();
    };
  }, [firebaseUser, isVerified]);

  // E2EE public key bootstrap + active device session registration & remote revocation listener (deferred)
  useEffect(() => {
    if (!firebaseUser || !isVerified || !profile) return;
    let cancelled = false;
    let unsubDev: (() => void) | null = null;

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (!profile.e2eePublicKey && navigator.onLine) {
        ensureE2eeKeyPair(firebaseUser.uid)
          .then((pubJwk) => {
            if (cancelled || !pubJwk) return;
            return updateDoc(doc(db, 'users', firebaseUser.uid), {
              e2eePublicKey: pubJwk,
              updatedAt: serverTimestamp(),
            });
          })
          .catch(() => {});
      }

      const { deviceId, deviceName, platform } = getOrCreateDeviceId();
      const devRef = doc(db, 'users', firebaseUser.uid, 'devices', deviceId);
      if (navigator.onLine) {
        getDoc(devRef)
          .then((snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              return updateDoc(devRef, {
                deviceName: deviceName.slice(0, 120),
                platform: platform.slice(0, 80),
                userAgent: (navigator.userAgent || '').slice(0, 290),
                lastActiveAt: serverTimestamp(),
              });
            }
            return setDoc(devRef, {
              id: deviceId,
              uid: firebaseUser.uid,
              deviceName: deviceName.slice(0, 120),
              platform: platform.slice(0, 80),
              userAgent: (navigator.userAgent || '').slice(0, 290),
              revoked: false,
              lastActiveAt: serverTimestamp(),
              createdAt: serverTimestamp(),
            });
          })
          .catch(() => {});
      }

      unsubDev = onSnapshot(
        devRef,
        (snap) => {
          if (snap.exists() && snap.data()?.revoked === true) {
            void signOut(auth);
          }
        },
        () => {}
      );
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (unsubDev) unsubDev();
    };
  }, [firebaseUser?.uid, isVerified, Boolean(profile)]);

  // Real online presence sync (deferred on startup, respects isInvisible ghost mode)
  useEffect(() => {
    if (!firebaseUser || !isVerified || !profile) return;
    const userRef = doc(db, 'users', firebaseUser.uid);

    const markOnline = (online: boolean) => {
      const effectiveOnline = profile.isInvisible ? false : online;
      updateDoc(userRef, {
        online: effectiveOnline,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    };

    const initTimer = window.setTimeout(() => {
      markOnline(true);
    }, 1000);

    const onVisibility = () => {
      markOnline(!document.hidden);
    };
    const onUnload = () => {
      markOnline(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearTimeout(initTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [firebaseUser?.uid, isVerified, Boolean(profile), profile?.isInvisible]);

  const needsOnboarding = Boolean(firebaseUser && isVerified && !profileLoading && !profile);

  const isBirthdayToday = (() => {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const todayMd = `${mm}-${dd}`;
    if (privateInfo?.birthDate && privateInfo.birthDate.length === 10) {
      return privateInfo.birthDate.slice(5) === todayMd;
    }
    if (profile?.birthMonthDay) {
      return profile.birthMonthDay === todayMd;
    }
    return false;
  })();

  const completeOnboarding = useCallback(async (data: {
    displayName: string;
    handle: string;
    birthDate: string;
    bio?: string;
    photoURL?: string;
  }) => {
    if (!firebaseUser) throw new Error('Utilisateur non connecté.');
    const cleanHandle = data.handle
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 40);
    if (cleanHandle.length < 2) {
      throw new Error("Le nom d'utilisateur doit contenir au moins 2 caractères valides.");
    }

    const birthMonthDay = data.birthDate.length === 10 ? data.birthDate.slice(5) : '';
    const batch = writeBatch(db);
    const publicRef = doc(db, 'users', firebaseUser.uid);
    const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');

    const publicDoc: Record<string, unknown> = {
      uid: firebaseUser.uid,
      displayName: data.displayName.trim().slice(0, 80),
      handle: cleanHandle,
      bio: (data.bio || '').trim().slice(0, 240),
      birthMonthDay,
      showBirthday: true,
      isDiscoverable: true,
      showLastSeen: true,
      readReceipts: true,
      online: true,
      lastSeen: serverTimestamp(),
      themePreference: 'light',
      wallpaperPreference: 'default',
      appBackgroundWallpaper: 'none',
      avatarType: 'image',
      animatedProfileVisibility: 'everyone',
      animationsEnabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (data.photoURL) publicDoc.photoURL = data.photoURL;

    const privateDoc: Record<string, unknown> = {
      uid: firebaseUser.uid,
      birthDate: data.birthDate,
      authMethod: getAuthMethod(firebaseUser),
      updatedAt: serverTimestamp(),
    };
    if (firebaseUser.email) privateDoc.email = firebaseUser.email;
    if (firebaseUser.phoneNumber) privateDoc.phoneNumber = firebaseUser.phoneNumber;

    batch.set(publicRef, publicDoc);
    batch.set(privateRef, privateDoc);

    try {
      await batch.commit();
      await updateProfile(firebaseUser, {
        displayName: data.displayName.trim(),
      }).catch(() => {});
      setPrivateInfo({
        uid: firebaseUser.uid,
        email: firebaseUser.email || undefined,
        phoneNumber: firebaseUser.phoneNumber || undefined,
        birthDate: data.birthDate,
        authMethod: getAuthMethod(firebaseUser),
        updatedAt: new Date(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
    }
  }, [firebaseUser]);

  const updateUserProfile = useCallback(async (data: {
    displayName: string;
    handle: string;
    bio: string;
    customStatus?: string;
    photoURL?: string;
    avatarType?: UserPublicProfile['avatarType'];
    animatedAvatarUrl?: string;
    coverUrl?: string;
    coverPreset?: string;
    profileColor?: string;
    profileEffect?: UserPublicProfile['profileEffect'];
    animatedProfileVisibility?: UserPublicProfile['animatedProfileVisibility'];
    animationsEnabled?: boolean;
    birthDate: string;
    showBirthday: boolean;
  }) => {
    if (!firebaseUser || !profile) throw new Error('Profil introuvable.');
    const cleanHandle = data.handle
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 40);
    if (cleanHandle.length < 2) {
      throw new Error("L'identifiant @ doit contenir au moins 2 caractères.");
    }

    const birthMonthDay = data.showBirthday && data.birthDate.length === 10 ? data.birthDate.slice(5) : '';
    const publicFields: Record<string, unknown> = {
      displayName: data.displayName.trim().slice(0, 80),
      handle: cleanHandle,
      bio: data.bio.trim().slice(0, 240),
      birthMonthDay,
      showBirthday: data.showBirthday,
    };
    if (typeof data.customStatus === 'string') {
      publicFields.customStatus = data.customStatus.trim().slice(0, 100);
    }
    if (typeof data.photoURL === 'string') {
      publicFields.photoURL = data.photoURL.slice(0, 350000);
    }
    if (data.avatarType) {
      publicFields.avatarType = data.avatarType;
    }
    if (typeof data.animatedAvatarUrl === 'string') {
      publicFields.animatedAvatarUrl = data.animatedAvatarUrl.slice(0, 350000);
    }
    if (typeof data.coverUrl === 'string') {
      publicFields.coverUrl = data.coverUrl.slice(0, 350000);
    }
    if (typeof data.coverPreset === 'string') {
      publicFields.coverPreset = data.coverPreset.slice(0, 60);
    }
    if (typeof data.profileColor === 'string') {
      publicFields.profileColor = data.profileColor.slice(0, 24);
    }
    if (data.profileEffect) {
      publicFields.profileEffect = data.profileEffect;
    }
    if (data.animatedProfileVisibility) {
      publicFields.animatedProfileVisibility = data.animatedProfileVisibility;
    }
    if (typeof data.animationsEnabled === 'boolean') {
      publicFields.animationsEnabled = data.animationsEnabled;
    }

    // Apply optimistically & persist to SWR caches immediately so offline reloads preserve edits
    const nextProfile: UserPublicProfile = {
      ...profile,
      ...(publicFields as Partial<UserPublicProfile>),
      updatedAt: new Date(),
    };
    const nextPrivate: UserPrivateInfo = privateInfo
      ? { ...privateInfo, birthDate: data.birthDate, updatedAt: new Date() }
      : {
          uid: firebaseUser.uid,
          email: firebaseUser.email || undefined,
          phoneNumber: firebaseUser.phoneNumber || undefined,
          birthDate: data.birthDate,
          authMethod: getAuthMethod(firebaseUser),
          updatedAt: new Date(),
        };

    setProfile(nextProfile);
    setPrivateInfo(nextPrivate);
    writeSwrCache(`prunelle_swr_self_profile_${firebaseUser.uid}`, nextProfile);
    writeSwrCache(`prunelle_swr_self_private_${firebaseUser.uid}`, nextPrivate);

    if (!navigator.onLine) {
      enqueueOfflineMutation({
        uid: firebaseUser.uid,
        kind: 'profile_update',
        payload: {
          publicUpdate: publicFields,
          birthDate: data.birthDate,
          authMethod: getAuthMethod(firebaseUser),
          email: firebaseUser.email || undefined,
          phoneNumber: firebaseUser.phoneNumber || undefined,
        },
      });
      return;
    }

    const batch = writeBatch(db);
    const publicRef = doc(db, 'users', firebaseUser.uid);
    const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');

    batch.update(publicRef, {
      ...publicFields,
      updatedAt: serverTimestamp(),
    });
    if (privateInfo) {
      batch.update(privateRef, {
        birthDate: data.birthDate,
        updatedAt: serverTimestamp(),
      });
    } else {
      const fallbackPrivate: Record<string, unknown> = {
        uid: firebaseUser.uid,
        birthDate: data.birthDate,
        authMethod: getAuthMethod(firebaseUser),
        updatedAt: serverTimestamp(),
      };
      if (firebaseUser.email) fallbackPrivate.email = firebaseUser.email;
      if (firebaseUser.phoneNumber) fallbackPrivate.phoneNumber = firebaseUser.phoneNumber;
      batch.set(privateRef, fallbackPrivate);
    }

    try {
      await batch.commit();
    } catch (error) {
      if (isOfflineFirestoreError(error)) {
        enqueueOfflineMutation({
          uid: firebaseUser.uid,
          kind: 'profile_update',
          payload: {
            publicUpdate: publicFields,
            birthDate: data.birthDate,
            authMethod: getAuthMethod(firebaseUser),
            email: firebaseUser.email || undefined,
            phoneNumber: firebaseUser.phoneNumber || undefined,
          },
        });
        return;
      }
      handleFirestoreError(error, OperationType.UPDATE, `users/${firebaseUser.uid}`);
    }
  }, [firebaseUser, profile, privateInfo]);

  const updatePrivacyAndAppearance = useCallback(async (data: Partial<UserPublicProfile>) => {
    if (!firebaseUser) return;
    const publicRef = doc(db, 'users', firebaseUser.uid);
    const cleanUpdates: Partial<UserPublicProfile> = {};
    if (typeof data.isDiscoverable === 'boolean') cleanUpdates.isDiscoverable = data.isDiscoverable;
    if (typeof data.isInvisible === 'boolean') cleanUpdates.isInvisible = data.isInvisible;
    if (data.photoVisibility) cleanUpdates.photoVisibility = data.photoVisibility;
    if (data.contactPolicy) cleanUpdates.contactPolicy = data.contactPolicy;
    if (typeof data.screenshotNotify === 'boolean') cleanUpdates.screenshotNotify = data.screenshotNotify;
    if (typeof data.hideNotifPreview === 'boolean') cleanUpdates.hideNotifPreview = data.hideNotifPreview;
    if (typeof data.defaultDisappearingSeconds === 'number') {
      cleanUpdates.defaultDisappearingSeconds = Math.max(0, Math.min(2592000, data.defaultDisappearingSeconds));
    }
    if (typeof data.showBirthday === 'boolean') cleanUpdates.showBirthday = data.showBirthday;
    if (typeof data.showLastSeen === 'boolean') cleanUpdates.showLastSeen = data.showLastSeen;
    if (typeof data.readReceipts === 'boolean') cleanUpdates.readReceipts = data.readReceipts;
    if (data.themePreference) cleanUpdates.themePreference = data.themePreference;
    if (data.fontPreference) {
      cleanUpdates.fontPreference = data.fontPreference;
      setFontPreference(data.fontPreference);
    }
    if (data.accentTheme) {
      cleanUpdates.accentTheme = data.accentTheme;
      setAccentTheme(data.accentTheme);
    }
    if (data.wallpaperPreference) cleanUpdates.wallpaperPreference = data.wallpaperPreference;
    if (typeof data.appBackgroundWallpaper === 'string') {
      cleanUpdates.appBackgroundWallpaper = data.appBackgroundWallpaper.slice(0, 64);
    }
    if (typeof data.animationsEnabled === 'boolean') {
      cleanUpdates.animationsEnabled = data.animationsEnabled;
    }
    if (data.animatedProfileVisibility) {
      cleanUpdates.animatedProfileVisibility = data.animatedProfileVisibility;
    }
    if (typeof data.profileColor === 'string') {
      cleanUpdates.profileColor = data.profileColor.slice(0, 24);
    }
    if (data.profileEffect) {
      cleanUpdates.profileEffect = data.profileEffect;
    }
    if (typeof data.coverPreset === 'string') {
      cleanUpdates.coverPreset = data.coverPreset.slice(0, 60);
    }

    if (profile) {
      const nextProfile: UserPublicProfile = {
        ...profile,
        ...cleanUpdates,
        updatedAt: new Date(),
      };
      setProfile(nextProfile);
      writeSwrCache(`prunelle_swr_self_profile_${firebaseUser.uid}`, nextProfile);
    }

    if (!navigator.onLine) {
      enqueueOfflineMutation({
        uid: firebaseUser.uid,
        kind: 'appearance_privacy',
        payload: { updates: cleanUpdates },
      });
      return;
    }

    try {
      await updateDoc(publicRef, {
        ...cleanUpdates,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isOfflineFirestoreError(error)) {
        enqueueOfflineMutation({
          uid: firebaseUser.uid,
          kind: 'appearance_privacy',
          payload: { updates: cleanUpdates },
        });
        return;
      }
      handleFirestoreError(error, OperationType.UPDATE, `users/${firebaseUser.uid}`);
    }
  }, [firebaseUser, profile, setFontPreference, setAccentTheme]);

  const refreshVerification = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const refreshed = auth.currentUser;
    setFirebaseUser(refreshed ? ({ ...refreshed } as User) : null);
    return checkIsVerified(refreshed);
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Aucun utilisateur connecté.');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const logout = useCallback(async () => {
    const uidToMarkOffline = firebaseUser && profile ? firebaseUser.uid : null;
    persistCachedVerifiedSession(null);
    clearStaleFirebaseRedirectState();
    setAuthStartupError(null);
    setRestoredUid(null);
    syncedAppearanceUidRef.current = null;
    realtimeBus.disconnect();

    if (uidToMarkOffline) {
      await Promise.race([
        updateDoc(doc(db, 'users', uidToMarkOffline), {
          online: false,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {}),
        new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
      ]);
    }

    await signOutCapacitorNative().catch(() => {});
    await signOut(auth);
    setFirebaseUser(null);
    setProfile(null);
    setPrivateInfo(null);
  }, [firebaseUser, profile]);

  const authContextValue = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      authLoading,
      hasRestoredSession,
      restoredUid,
      isVerified,
      isAdmin,
      profile,
      privateInfo,
      profileLoading,
      needsOnboarding,
      isBirthdayToday,
      completeOnboarding,
      updateUserProfile,
      updatePrivacyAndAppearance,
      refreshVerification,
      resendVerificationEmail,
      logout,
      authStartupError,
      clearAuthStartupError,
    }),
    [
      firebaseUser,
      authLoading,
      hasRestoredSession,
      restoredUid,
      isVerified,
      isAdmin,
      profile,
      privateInfo,
      profileLoading,
      needsOnboarding,
      isBirthdayToday,
      completeOnboarding,
      updateUserProfile,
      updatePrivacyAndAppearance,
      refreshVerification,
      resendVerificationEmail,
      logout,
      authStartupError,
      clearAuthStartupError,
    ]
  );

  return <AuthContext.Provider value={authContextValue}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConfirmationResult,
  GoogleAuthProvider,
  RecaptchaVerifier,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
} from 'firebase/auth';
import {
  ArrowRight,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  Moon,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import {
  auth,
  buildExternalBrowserHref,
  clearStaleFirebaseRedirectState,
  consumeBeforeAuthState,
  isInAppWebView,
} from '../../lib/firebase';
import { isCapacitorNative, signInWithGoogleCapacitorNative } from '../../lib/capacitorAuth';
import {
  WORLD_COUNTRIES,
  detectCountryByPhonePrefix,
  getCountryByIso,
  validateAndFormatPhone,
  type CountryDialInfo,
} from '../../lib/countries';
import { compressImageToDataUrl } from '../../lib/mediaUtils';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { PrunelleLogo } from '../common/Avatar';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { VerificationScreen } from './VerificationScreen';
import prunelleWelcomeArt from '../../assets/images/prunelle_welcome_art_1794761846492.jpg';

export { VerificationScreen };

export function AuthScreen() {
  const {
    firebaseUser,
    isVerified,
    needsOnboarding,
    completeOnboarding,
    refreshVerification,
    resendVerificationEmail,
    logout,
    authStartupError,
    clearAuthStartupError,
  } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();

  const [tab, setTab] = useState<'phone' | 'email'>('phone');
  const [emailMode, setEmailMode] = useState<'login' | 'register'>('login');

  // Phone OTP state with country & automatic region detection
  const [selectedCountryIso, setSelectedCountryIso] = useState<string>(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (tz.includes('Kinshasa') || tz.includes('Lubumbashi')) return 'CD';
      if (tz.includes('Paris')) return 'FR';
      if (tz.includes('Brussels')) return 'BE';
      if (tz.includes('Zurich')) return 'CH';
      if (tz.includes('Abidjan')) return 'CI';
      if (tz.includes('Dakar')) return 'SN';
      if (tz.includes('Douala')) return 'CM';
      if (tz.includes('Toronto') || tz.includes('Montreal')) return 'CA';
      if (tz.includes('New_York') || tz.includes('Los_Angeles')) return 'US';
    } catch {
      // Ignore
    }
    return 'CD';
  });
  const [countryDropdownOpen, setCountryDropdownOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [sentPhoneE164, setSentPhoneE164] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [recaptchaMode, setRecaptchaMode] = useState<'invisible' | 'visible'>('invisible');
  const [recaptchaSolved, setRecaptchaSolved] = useState(false);
  const [popupBlockedHelp, setPopupBlockedHelp] = useState(false);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const countryPickerRef = useRef<HTMLDivElement | null>(null);

  const inWebView = isInAppWebView();
  const nativeCapacitor = isCapacitorNative();

  const selectedCountry: CountryDialInfo = getCountryByIso(selectedCountryIso);

  const filteredCountries = React.useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return WORLD_COUNTRIES;
    const cleanQ = q.replace(/^\+/, '');
    return WORLD_COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q) ||
        c.iso.toLowerCase().includes(q) ||
        c.dialCode.includes(cleanQ)
    );
  }, [countrySearch]);

  // Email state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Onboarding state
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [handle, setHandle] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [bio, setBio] = useState('');
  const [photoURL, setPhotoURL] = useState(firebaseUser?.photoURL || '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (firebaseUser?.displayName && !displayName) {
      setDisplayName(firebaseUser.displayName);
    }
    if (firebaseUser?.email && !handle) {
      setHandle(firebaseUser.email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, ''));
    } else if (firebaseUser?.phoneNumber && !handle) {
      const digits = firebaseUser.phoneNumber.replace(/\D/g, '').slice(-6);
      setHandle(`prunelle.${digits}`);
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (!countryDropdownOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (countryPickerRef.current && !countryPickerRef.current.contains(ev.target as Node)) {
        setCountryDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [countryDropdownOpen]);

  const resetRecaptcha = useCallback(() => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore
      }
      recaptchaRef.current = null;
    }
    if (recaptchaContainerRef.current) {
      recaptchaContainerRef.current.innerHTML = '';
    }
    setRecaptchaSolved(false);
  }, []);

  useEffect(() => {
    return () => {
      resetRecaptcha();
    };
  }, [resetRecaptcha]);

  const formatFirebaseAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || '';
    const rawMessage = err instanceof Error ? err.message : '';
    const lowerMsg = rawMessage.toLowerCase();
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';

    if (code === 'auth/missing-initial-state' || lowerMsg.includes('missing initial state')) {
      return "La session de redirection OAuth n'a pas été conservée par ce navigateur. Réessayez directement avec le bouton Google ci-dessous ou ouvrez PRUNELLE dans Chrome / Safari.";
    }
    if (lowerMsg.includes('disallowed_useragent') || code === 'auth/operation-not-supported-in-this-environment') {
      return "Google bloque la connexion OAuth dans cette WebView intégrée. Ouvrez PRUNELLE dans Chrome / Safari ou utilisez la version Capacitor native / Téléphone / E-mail.";
    }
    if (lowerMsg.includes('sms unable to be sent') || lowerMsg.includes('region')) {
      return `L'envoi de SMS vers ce pays (${selectedCountry.name} +${selectedCountry.dialCode}) est bloqué par la stratégie SMS de Firebase Console > Authentication > Settings > SMS region policy.`;
    }
    switch (code) {
      case 'auth/developer-error':
      case 'auth/missing-credential':
        return rawMessage || "Jeton Google manquant côté Android natif (vérifiez google-services.json et SHA-1/SHA-256).";
      case 'auth/operation-not-allowed':
      case 'auth/configuration-not-found':
      case 'auth/admin-restricted-operation':
        return "Le fournisseur Téléphone (SMS) est actuellement désactivé dans Firebase (OPERATION_NOT_ALLOWED) pour le projet reverberant-climate-kc70r. L'activation dans Firebase Console > Authentication > Sign-in method requiert le plan de facturation Blaze.";
      case 'auth/billing-not-enabled':
        return "L'envoi de SMS réels (dont RDC +243) nécessite l'activation du plan Blaze (compte de facturation Cloud) dans Firebase Console.";
      case 'auth/quota-exceeded':
        return 'Le quota quotidien de SMS Firebase a été atteint. Réessayez plus tard.';
      case 'auth/unauthorized-domain':
        return `Domaine non autorisé (${currentHost}). Ajoutez-le dans Firebase Console > Authentication > Settings > Authorized domains.`;
      case 'auth/captcha-check-failed':
      case 'auth/missing-recaptcha-token':
      case 'auth/invalid-app-credential':
        return 'La vérification reCAPTCHA a besoin d’une validation manuelle. Cochez « Je ne suis pas un robot » ci-dessous puis réessayez.';
      case 'auth/invalid-phone-number':
        return 'Numéro de téléphone invalide. Vérifiez l’indicatif pays et les chiffres saisis.';
      case 'auth/missing-phone-number':
        return 'Veuillez saisir un numéro de téléphone valide.';
      case 'auth/invalid-verification-code':
        return 'Code SMS incorrect. Vérifiez les 6 chiffres reçus par SMS.';
      case 'auth/code-expired':
        return 'Ce code SMS a expiré. Cliquez sur « Renvoyer un nouveau code ».';
      case 'auth/too-many-requests':
        return 'Trop de tentatives d’envoi SMS. Veuillez patienter quelques minutes avant de réessayer.';
      case 'auth/network-request-failed':
        return 'Impossible de joindre les serveurs Google/Firebase. Vérifiez votre connexion Internet ou désactivez un éventuel bloqueur.';
      case 'auth/email-already-in-use':
        return 'Cette adresse e-mail est déjà associée à un compte PRUNELLE.';
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'E-mail ou mot de passe incorrect.';
      case 'auth/weak-password':
        return 'Le mot de passe doit contenir au moins 6 caractères.';
      case 'auth/popup-blocked':
        return 'La fenêtre de connexion Google a été bloquée par le navigateur. Autorisez les fenêtres contextuelles pour ce site ou ouvrez PRUNELLE dans Chrome / Safari.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Fenêtre de connexion fermée avant la fin.';
      case 'auth/account-exists-with-different-credential':
        return 'Un compte existe déjà avec cette adresse via une autre méthode de connexion.';
      default:
        return rawMessage || 'Erreur d’authentification.';
    }
  };

  // Surface any OAuth redirect recovery error from startup cleanly
  useEffect(() => {
    if (authStartupError) {
      setError(authStartupError);
    }
  }, [authStartupError]);

  const handlePhoneInputChange = (val: string) => {
    setPhoneInput(val);
    const trimmed = val.trim();
    if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
      const detected = detectCountryByPhonePrefix(trimmed, selectedCountryIso);
      if (detected.country) {
        setSelectedCountryIso(detected.country.iso);
      }
    }
  };

  const phoneValidation = validateAndFormatPhone(selectedCountry, phoneInput);
  const computedE164 = phoneValidation.e164;

  const createAndRenderRecaptcha = async (
    mode: 'invisible' | 'visible'
  ): Promise<RecaptchaVerifier> => {
    resetRecaptcha();
    const containerEl = recaptchaContainerRef.current || 'prunelle-recaptcha-container';
    const verifier = new RecaptchaVerifier(auth, containerEl, {
      size: mode === 'visible' ? 'normal' : 'invisible',
      callback: () => {
        setRecaptchaSolved(true);
        setError(null);
      },
      'expired-callback': () => {
        setRecaptchaSolved(false);
        setError('La vérification reCAPTCHA a expiré. Veuillez la revalider.');
      },
    });
    recaptchaRef.current = verifier;
    await verifier.render();
    return verifier;
  };

  const dispatchRealSmsOtp = async (
    targetE164: string,
    modeOverride?: 'invisible' | 'visible'
  ) => {
    setError(null);
    setInfo(null);
    if (
      !/^\+[1-9]\d{6,14}$/.test(targetE164) ||
      (targetE164 === computedE164 && !phoneValidation.isValid)
    ) {
      setError('Saisissez un numéro de téléphone complet et valide pour votre pays.');
      return;
    }

    const activeMode = modeOverride || recaptchaMode;
    setLoading(true);
    try {
      let verifier = recaptchaRef.current;
      const hasVisibleWidgetRendered =
        activeMode === 'visible' &&
        Boolean(verifier) &&
        (recaptchaContainerRef.current?.childElementCount ?? 0) > 0;

      // Preserve an already-rendered visible checkbox so clicking "Recevoir le code" does not wipe it
      if (!hasVisibleWidgetRendered && (!verifier || activeMode === 'invisible')) {
        verifier = await createAndRenderRecaptcha(activeMode);
      }
      if (!verifier) {
        verifier = await createAndRenderRecaptcha(activeMode);
      }
      const result = await signInWithPhoneNumber(auth, targetE164, verifier);
      // Clear consumed single-use reCAPTCHA token so resend always renders a fresh challenge
      resetRecaptcha();
      setConfirmationResult(result);
      setSentPhoneE164(targetE164);
      setResendCooldownSec(45);
      setInfo(
        `Un véritable code OTP par SMS vient d’être envoyé au ${targetE164} (${selectedCountry.flag} ${selectedCountry.name}).`
      );
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const isCaptchaIssue =
        code === 'auth/captcha-check-failed' ||
        code === 'auth/missing-recaptcha-token' ||
        code === 'auth/invalid-app-credential' ||
        code === 'auth/internal-error';

      resetRecaptcha();
      if (activeMode === 'invisible' && isCaptchaIssue) {
        // Automatic fallback to visible checkbox reCAPTCHA on mobile browsers/WebViews
        setRecaptchaMode('visible');
        setError(
          'Votre navigateur nécessite la confirmation manuelle « Je ne suis pas un robot » ci-dessous, puis cliquez à nouveau sur Recevoir le code.'
        );
        window.setTimeout(() => {
          void createAndRenderRecaptcha('visible').catch(() => {});
        }, 60);
      } else {
        if (activeMode === 'visible') {
          // Re-render visible reCAPTCHA so user can retry cleanly with a fresh token
          window.setTimeout(() => {
            void createAndRenderRecaptcha('visible').catch(() => {});
          }, 60);
        }
        setError(formatFirebaseAuthError(err));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendSmsOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await dispatchRealSmsOtp(computedE164);
  };

  const handleResendSmsOtp = async () => {
    if (resendCooldownSec > 0 || loading) return;
    const target = sentPhoneE164 || computedE164;
    await dispatchRealSmsOtp(target);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;
    setError(null);
    setLoading(true);
    try {
      await confirmationResult.confirm(otpCode.trim());
      resetRecaptcha();
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (emailMode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await sendEmailVerification(cred.user);
        setInfo(
          'Compte créé ! Un lien de vérification vient d’être envoyé à votre adresse e-mail.'
        );
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      setError('Indiquez votre adresse e-mail ci-dessus pour réinitialiser le mot de passe.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setInfo('E-mail de réinitialisation envoyé.');
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSecondary = async () => {
    setError(null);
    setInfo(null);
    setPopupBlockedHelp(false);
    clearAuthStartupError();
    clearStaleFirebaseRedirectState();

    // 1. Native Capacitor Android / iOS: Credential Manager -> Google idToken -> signInWithCredential
    // Completely bypasses WebView sessionStorage and OAuth browser redirects.
    if (nativeCapacitor) {
      setLoading(true);
      try {
        await signInWithGoogleCapacitorNative(auth);
        consumeBeforeAuthState();
      } catch (err) {
        setError(formatFirebaseAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    // 2. Web (React + Vite): Always use synchronous signInWithPopup inside the click gesture
    // (no prior await before calling signInWithPopup). Avoids sessionStorage redirect partitioning
    // on Android Chrome, iOS Safari, and embedded previews.
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    setLoading(true);
    try {
      await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      consumeBeforeAuthState();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/missing-initial-state' ||
        inWebView
      ) {
        setPopupBlockedHelp(true);
      }
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 360, 0.78);
      setPhotoURL(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement de la photo.');
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!displayName.trim()) {
      setError('Veuillez indiquer votre nom complet.');
      return;
    }
    if (!birthDate) {
      setError('Veuillez indiquer votre date de naissance.');
      return;
    }
    setLoading(true);
    try {
      await completeOnboarding({
        displayName: displayName.trim(),
        handle: handle.trim() || displayName.trim().toLowerCase().replace(/\s+/g, '.'),
        birthDate,
        bio,
        photoURL,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le profil.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#FAF9FA] dark:bg-[#0E0D11] text-[#171419] dark:text-[#F4F1F6] flex flex-col lg:flex-row">
      {/* Left editorial brand visual panel */}
      <div className="relative lg:w-[48%] xl:w-[52%] bg-[#F2ECF1] dark:bg-[#16131B] border-b lg:border-b-0 lg:border-r border-black/5 dark:border-white/8 p-6 sm:p-10 lg:p-14 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <PrunelleLogo className="w-9 h-9" />
            <span className="font-display text-xl font-bold tracking-tight">PRUNELLE</span>
          </div>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-black/10 dark:border-white/10 bg-white/70 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 transition-colors"
            aria-label="Basculer le thème clair ou sombre"
          >
            {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="my-8 lg:my-0 space-y-6 max-w-xl">
          <div className="overflow-hidden rounded-2xl border border-black/8 dark:border-white/10 bg-white/50 dark:bg-black/20 aspect-[4/3]">
            <img
              src={prunelleWelcomeArt}
              alt="Architecture lumineuse PRUNELLE"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-2.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight [text-wrap:balance]">
              Messagerie privée, appels HD et intelligence intégrée.
            </h1>
            <p className="text-sm sm:text-base text-[#5C5361] dark:text-[#A9A0AE] leading-relaxed">
              Échangez en temps réel sur téléphone, tablette et ordinateur avec vérification sécurisée, statuts éphémères, chaînes et LIA PRUNELLE.
            </p>
          </div>
        </div>

        <div className="hidden lg:flex items-center gap-4 text-xs text-[#6E6474] dark:text-[#8F8696]">
          <span>Temps réel Cloud Firestore</span>
          <span aria-hidden="true">·</span>
          <span>Appels WebRTC</span>
          <span aria-hidden="true">·</span>
          <span>Mode hors ligne</span>
        </div>
      </div>

      {/* Right auth / verification / onboarding panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md space-y-6">
          {/* Case 1: Logged in via email, awaiting email verification */}
          {firebaseUser && !isVerified && (
            <div className="space-y-5 bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-6 sm:p-8">
              <div className="w-11 h-11 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold">Vérifiez votre adresse e-mail</h2>
                <p className="text-sm text-[#5C5361] dark:text-[#A9A0AE]">
                  Un lien de confirmation a été envoyé à{' '}
                  <span className="font-medium text-[#171419] dark:text-white">
                    {firebaseUser.email}
                  </span>
                  . Cliquez sur ce lien puis actualisez ci-dessous.
                </p>
              </div>

              {error && (
                <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
                  {error}
                </p>
              )}
              {info && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3">
                  {info}
                </p>
              )}

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    setError(null);
                    const ok = await refreshVerification();
                    if (!ok) {
                      setError("L'adresse e-mail n'est pas encore confirmée.");
                    }
                    setLoading(false);
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>J’ai confirmé mon e-mail</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    setError(null);
                    try {
                      await resendVerificationEmail();
                      setInfo('Nouvel e-mail de confirmation envoyé.');
                    } catch (err) {
                      setError(formatFirebaseAuthError(err));
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-black/10 dark:border-white/10 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  Renvoyer l’e-mail de vérification
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="text-xs text-[#6E6474] dark:text-[#988F9F] hover:underline py-2"
                >
                  Utiliser un autre compte
                </button>
              </div>
            </div>
          )}

          {/* Case 2: Authenticated & verified, awaiting profile creation */}
          {needsOnboarding && (
            <form
              onSubmit={handleCompleteOnboarding}
              className="space-y-5 bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-6 sm:p-8"
            >
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold">Finaliser votre profil PRUNELLE</h2>
                <p className="text-sm text-[#5C5361] dark:text-[#A9A0AE]">
                  Choisissez votre identité publique et votre date de naissance.
                </p>
              </div>

              <div className="flex items-center gap-4">
                <label className="relative cursor-pointer group">
                  <div className="w-16 h-16 rounded-full overflow-hidden bg-[#EFE6ED] dark:bg-[#2B1E2A] border border-black/10 dark:border-white/10 flex items-center justify-center">
                    {photoURL ? (
                      <img src={photoURL} alt="Aperçu" className="w-full h-full object-cover" />
                    ) : (
                      <UserIcon className="w-6 h-6 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                    )}
                  </div>
                  <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#6B2D5C] text-white flex items-center justify-center border-2 border-white dark:border-[#17151C]">
                    <Camera className="w-3.5 h-3.5" />
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarUpload}
                    className="hidden"
                  />
                </label>
                <div className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  <p className="font-medium text-[#171419] dark:text-white">Photo de profil</p>
                  <p>Optionnelle · PNG, JPG ou WebP</p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Nom complet</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ex : Camille Laurent"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Identifiant public (@)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[#6E6474]">
                      @
                    </span>
                    <input
                      type="text"
                      required
                      maxLength={40}
                      value={handle}
                      onChange={(e) =>
                        setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))
                      }
                      placeholder="camille.laurent"
                      className="w-full min-h-[44px] pl-8 pr-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Date de naissance
                  </label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                    <input
                      type="date"
                      required
                      max={new Date().toISOString().split('T')[0]}
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1.5">Bio (optionnelle)</label>
                  <input
                    type="text"
                    maxLength={240}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Disponible sur PRUNELLE"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                  />
                </div>
              </div>

              {error && (
                <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{loading ? 'Création du profil...' : 'Accéder à PRUNELLE'}</span>
              </button>
            </form>
          )}

          {/* Case 3: Not signed in yet */}
          {!firebaseUser && (
            <div className="space-y-6 bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-6 sm:p-8">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold">Connexion ou inscription</h2>
                <p className="text-sm text-[#5C5361] dark:text-[#A9A0AE]">
                  Choisissez votre méthode de vérification sécurisée.
                </p>
              </div>

              {/* Method switcher: Phone OTP vs Email (for tablets/desktop) */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#100E14]">
                <button
                  type="button"
                  onClick={() => {
                    setTab('phone');
                    setError(null);
                    setInfo(null);
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                    tab === 'phone'
                      ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                      : 'text-[#6E6474] dark:text-[#9A91A1] hover:text-[#171419] dark:hover:text-white'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Téléphone SMS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('email');
                    resetRecaptcha();
                    setError(null);
                    setInfo(null);
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                    tab === 'email'
                      ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                      : 'text-[#6E6474] dark:text-[#9A91A1] hover:text-[#171419] dark:hover:text-white'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>E-mail (Tablette)</span>
                </button>
              </div>

              {error && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
                  {error}
                </div>
              )}
              {info && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3">
                  {info}
                </div>
              )}

              {tab === 'phone' ? (
                !confirmationResult ? (
                  <form onSubmit={handleSendSmsOtp} className="space-y-4">
                    {/* Country & Calling Code Picker + Automatic Region Recognition */}
                    <div className="relative" ref={countryPickerRef}>
                      <label className="block text-xs font-medium mb-1.5">
                        Pays & indicatif téléphonique
                      </label>
                      <button
                        type="button"
                        onClick={() => setCountryDropdownOpen((o) => !o)}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm flex items-center justify-between gap-2 hover:border-[#6B2D5C]/50 transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className="text-lg leading-none shrink-0">{selectedCountry.flag}</span>
                          <span className="font-medium truncate">{selectedCountry.name}</span>
                          <span className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate hidden sm:inline">
                            · {selectedCountry.region}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 font-mono-tabular text-xs font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                          <span>+{selectedCountry.dialCode}</span>
                          <ChevronDown className="w-4 h-4" />
                        </span>
                      </button>

                      {countryDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white dark:bg-[#1B1822] border border-black/10 dark:border-white/12 rounded-xl shadow-xl overflow-hidden">
                          <div className="p-2 border-b border-black/6 dark:border-white/8">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                              <input
                                type="text"
                                autoFocus
                                value={countrySearch}
                                onChange={(e) => setCountrySearch(e.target.value)}
                                placeholder="Chercher un pays, région ou +243, +33..."
                                className="w-full min-h-[36px] pl-8 pr-3 rounded-lg bg-[#FAF9FA] dark:bg-[#100E14] text-xs focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="max-h-56 overflow-y-auto divide-y divide-black/4 dark:divide-white/5">
                            {filteredCountries.length === 0 ? (
                              <p className="p-3 text-xs text-center text-[#6E6474]">
                                Aucun pays trouvé
                              </p>
                            ) : (
                              filteredCountries.map((c) => (
                                <button
                                  key={c.iso}
                                  type="button"
                                  onClick={() => {
                                    setSelectedCountryIso(c.iso);
                                    setCountryDropdownOpen(false);
                                    setCountrySearch('');
                                  }}
                                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-[#F5F3F6] dark:hover:bg-[#24202C] ${
                                    c.iso === selectedCountry.iso
                                      ? 'bg-[#F3EAF1] dark:bg-[#2B1E2A] font-semibold'
                                      : ''
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span className="text-base leading-none">{c.flag}</span>
                                    <span className="truncate">{c.name}</span>
                                    <span className="text-[10px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                                      ({c.region})
                                    </span>
                                  </span>
                                  <span className="font-mono-tabular text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0">
                                    +{c.dialCode}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Local or International Number Input */}
                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Numéro de téléphone
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="min-h-[44px] px-3 rounded-xl bg-[#EFE6ED]/70 dark:bg-[#261D26] border border-black/10 dark:border-white/10 text-xs font-mono-tabular font-semibold flex items-center gap-1.5 shrink-0">
                          <span>{selectedCountry.flag}</span>
                          <span>+{selectedCountry.dialCode}</span>
                        </div>
                        <div className="relative flex-1">
                          <Phone className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                          <input
                            type="tel"
                            required
                            value={phoneInput}
                            onChange={(e) => handlePhoneInputChange(e.target.value)}
                            placeholder="812 345 678 ou +243..."
                            className="w-full min-h-[44px] pl-9 pr-3 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                          />
                        </div>
                      </div>

                      {/* Live automatic country & region recognition pill */}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5C5361] dark:text-[#A9A0AE]">
                        <span className="inline-flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                          <span>
                            {selectedCountry.flag} {selectedCountry.name} ·{' '}
                            <span className="font-medium">{selectedCountry.region}</span>
                          </span>
                        </span>
                        {phoneInput.trim().length > 0 && (
                          <span
                            className={`font-mono-tabular font-medium ${
                              phoneValidation.isValid
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-[#6B2D5C] dark:text-[#DFB5D5]'
                            }`}
                          >
                            {phoneValidation.internationalFormatted}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      <span>{loading ? 'Envoi du SMS...' : 'Recevoir le code par SMS'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  <VerificationScreen
                    phoneE164={sentPhoneE164 || computedE164}
                    country={selectedCountry}
                    otpCode={otpCode}
                    onOtpCodeChange={setOtpCode}
                    onVerifyOtp={handleVerifyOtp}
                    onResendOtp={handleResendSmsOtp}
                    onChangePhone={() => {
                      setConfirmationResult(null);
                      setOtpCode('');
                      setSentPhoneE164('');
                      setResendCooldownSec(0);
                      setInfo(null);
                      setError(null);
                      resetRecaptcha();
                      if (recaptchaMode === 'visible') {
                        window.setTimeout(() => {
                          void createAndRenderRecaptcha('visible').catch(() => {});
                        }, 60);
                      }
                    }}
                    resendCooldownSec={resendCooldownSec}
                    loading={loading}
                  />
                )
              ) : (
                <form onSubmit={handleEmailAuth} className="space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#5C5361] dark:text-[#A9A0AE]">
                      {emailMode === 'login'
                        ? 'Connexion par e-mail'
                        : 'Créer un compte par e-mail'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setEmailMode(emailMode === 'login' ? 'register' : 'login')
                      }
                      className="text-[#6B2D5C] dark:text-[#DFB5D5] font-medium hover:underline"
                    >
                      {emailMode === 'login' ? 'Créer un compte' : 'Déjà inscrit ?'}
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1.5">Adresse e-mail</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="vous@exemple.com"
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-xs font-medium">Mot de passe</label>
                      {emailMode === 'login' && (
                        <button
                          type="button"
                          onClick={handlePasswordReset}
                          className="text-[11px] text-[#6E6474] hover:underline"
                        >
                          Mot de passe oublié ?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <span>
                      {loading
                        ? 'Traitement...'
                        : emailMode === 'login'
                        ? 'Se connecter'
                        : 'Créer mon compte'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              <div
                ref={recaptchaContainerRef}
                id="prunelle-recaptcha-container"
                className={
                  recaptchaMode === 'visible' && tab === 'phone'
                    ? 'flex flex-col items-center justify-center rounded-xl border border-black/8 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] p-3 overflow-x-auto max-w-full'
                    : ''
                }
              />

              <div className="pt-2 border-t border-black/6 dark:border-white/8 space-y-2.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleSecondary}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-black/12 dark:border-white/12 bg-white dark:bg-[#1D1A24] text-xs font-semibold text-[#171419] dark:text-[#F4F1F6] hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <span>Continuer avec un compte Google</span>
                </button>

                {popupBlockedHelp && typeof window !== 'undefined' && (
                  <a
                    href={buildExternalBrowserHref(window.location.href)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Ouvrir PRUNELLE dans Chrome / Safari</span>
                  </a>
                )}

                <PWAInstallButton compact />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

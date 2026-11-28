import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  BatteryCharging,
  Bell,
  Bot,
  Check,
  ChevronRight,
  Cpu,
  Globe,
  HardDrive,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Phone,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Sticker,
  Sun,
  Trash2,
  User as UserIcon,
  Volume2,
  Wallpaper,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useTranslation } from '../../i18n/translations';
import {
  ANIMATED_WALLPAPERS,
  detectGpuCapabilities,
  resolveRenderProfile,
  type BatteryPriorityMode,
} from '../../lib/animatedWallpapers';
import {
  detectCountryByPhonePrefix,
  looksLikeEmail,
  WORLD_COUNTRIES,
} from '../../lib/countries';
import {
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  BANTER_LEVEL_OPTIONS,
  LIA_PERSONAS,
  LIA_VOICES,
  broadcastLiaPrefsUpdated,
  getDefaultVoiceForPersona,
  normalizeCompanionPrefs,
} from '../../lib/liaPersonas';
import {
  clearMediaAndWallpaperCache,
  ensureWallpaperCached,
  formatBytes,
  getNotificationPrefs,
  getOfflineStorageSummary,
  precacheWallpaperAssets,
  readSwrCache,
  saveNotificationPrefs,
  writeSwrCache,
} from '../../lib/mediaCache';
import {
  createStickerFromPhoto,
  createStickerFromVideo,
  inferMediaTypeFromFile,
  type StickerShape,
} from '../../lib/mediaUtils';
import { enqueueOfflineMutation, flushAllOfflineSync, getPendingSyncCount } from '../../lib/offlineQueue';
import { maskPhoneNumber, syncUserPhoneRegistration, unregisterUserPhone } from '../../lib/phoneUtils';
import type {
  Conversation,
  LiaAvatarPersona,
  LiaCompanionPrefs,
  LiaVoiceName,
  NotificationPreferences,
  SettingsSubSection,
  ThemeMode,
  UserSticker,
} from '../../types/prunelle';
import { Avatar } from '../common/Avatar';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { AnimatedWallpaperCanvas } from '../wallpapers/AnimatedWallpaperCanvas';
import { WallpaperManager } from '../wallpapers/WallpaperManager';
import { SecurityPrivacyStudio } from './SecurityPrivacyStudio';
import { LiaOfflineSettings } from './LiaOfflineSettings';

interface SettingsViewProps {
  userStickers: UserSticker[];
  conversations?: Conversation[];
  notificationPermission: NotificationPermission;
  swReady?: boolean;
  fcmEnabled?: boolean;
  initialSubSection?: SettingsSubSection;
  onSubSectionChange?: (sub: SettingsSubSection) => void;
  onRequestNotifications: () => Promise<NotificationPermission>;
  onViewSelfProfile?: () => void;
  onOpenProfileSection?: () => void;
  onOpenLiaChat?: () => void;
}

const SUBSECTION_ORDER: ReadonlyArray<Exclude<SettingsSubSection, 'hub'>> = [
  'compte',
  'confidentialite',
  'securite',
  'notifications',
  'fonds',
  'apparence',
  'langue',
  'stockage',
  'lia_offline',
  'aide',
];

function getSubSectionIcon(id: Exclude<SettingsSubSection, 'hub'>) {
  switch (id) {
    case 'compte':
      return <UserIcon className="w-5 h-5" />;
    case 'confidentialite':
      return <Shield className="w-5 h-5" />;
    case 'securite':
      return <KeyRound className="w-5 h-5" />;
    case 'notifications':
      return <Bell className="w-5 h-5" />;
    case 'fonds':
      return <Wallpaper className="w-5 h-5" />;
    case 'apparence':
      return <Palette className="w-5 h-5" />;
    case 'langue':
      return <Globe className="w-5 h-5" />;
    case 'stockage':
      return <HardDrive className="w-5 h-5" />;
    case 'lia_offline':
      return <Cpu className="w-5 h-5" />;
    case 'aide':
      return <HelpCircle className="w-5 h-5" />;
  }
}

export function SettingsView({
  userStickers,
  conversations = [],
  notificationPermission,
  swReady = false,
  fcmEnabled = false,
  initialSubSection = 'hub',
  onSubSectionChange,
  onRequestNotifications,
  onViewSelfProfile,
  onOpenProfileSection,
  onOpenLiaChat,
}: SettingsViewProps) {
  const { profile, privateInfo, updatePrivacyAndAppearance, logout } = useAuth();
  const {
    theme,
    setTheme,
    defaultWallpaper,
    setDefaultWallpaper,
    appBackgroundWallpaper,
    setAppBackgroundWallpaper,
    profileAnimationsGlobal,
    setProfileAnimationsGlobal,
    wallpaperQuality,
    batteryPriority,
    setBatteryPriority,
    disableHeavyOnBatterySaver,
    setDisableHeavyOnBatterySaver,
    customMediaRevision,
  } = useTheme();
  const { language, setLanguage, t } = useTranslation();

  const [subSection, setSubSectionState] = useState<SettingsSubSection>(initialSubSection);

  useEffect(() => {
    setSubSectionState(initialSubSection);
  }, [initialSubSection]);

  const navigateSubSection = (next: SettingsSubSection) => {
    setSubSectionState(next);
    setFeedback(null);
    setError(null);
    onSubSectionChange?.(next);
  };

  const [showWallpaperManager, setShowWallpaperManager] = useState(false);
  const [batteryStatus, setBatteryStatus] = useState<{
    level: number | null;
    charging: boolean;
    saveData: boolean;
  }>({ level: null, charging: true, saveData: false });

  // Phone number registration inside Compte
  const [phoneCountryIso, setPhoneCountryIso] = useState('CD');
  const [phoneInput, setPhoneInput] = useState(privateInfo?.phoneNumber || '');
  const [savingPhone, setSavingPhone] = useState(false);

  useEffect(() => {
    if (privateInfo?.phoneNumber) {
      const detected = detectCountryByPhonePrefix(privateInfo.phoneNumber, phoneCountryIso);
      if (detected.country) {
        setPhoneCountryIso(detected.country.iso);
      }
      if (!phoneInput) {
        setPhoneInput(privateInfo.phoneNumber);
      }
    }
  }, [privateInfo?.phoneNumber]);

  const [liaPrefs, setLiaPrefs] = useState<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>(() => {
    if (!profile?.uid) return normalizeCompanionPrefs();
    const swr = readSwrCache<Partial<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>>(
      `prunelle_swr_lia_prefs_${profile.uid}`,
      300_000
    );
    return normalizeCompanionPrefs(swr?.data);
  });

  useEffect(() => {
    if (!profile?.uid) return;
    const cacheKey = `prunelle_swr_lia_prefs_${profile.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', profile.uid, 'liaPrefs', 'companion'),
      (snap) => {
        if (snap.exists()) {
          const normalized = normalizeCompanionPrefs(snap.data() as LiaCompanionPrefs);
          setLiaPrefs(normalized);
          writeSwrCache(cacheKey, normalized);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [profile?.uid]);

  const gpuCaps = useMemo(() => detectGpuCapabilities(), []);

  useEffect(() => {
    const nav = navigator as {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
        removeEventListener: (ev: string, fn: () => void) => void;
      }>;
      connection?: {
        saveData?: boolean;
        addEventListener?: (ev: string, fn: () => void) => void;
        removeEventListener?: (ev: string, fn: () => void) => void;
      };
    };

    let batteryObj:
      | Awaited<ReturnType<NonNullable<typeof nav.getBattery>>>
      | null = null;

    const sync = () => {
      setBatteryStatus({
        level: batteryObj ? Math.round(batteryObj.level * 100) : null,
        charging: batteryObj ? batteryObj.charging : true,
        saveData: Boolean(nav.connection?.saveData),
      });
    };

    sync();
    nav.connection?.addEventListener?.('change', sync);
    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) => {
          batteryObj = b;
          sync();
          b.addEventListener('levelchange', sync);
          b.addEventListener('chargingchange', sync);
        })
        .catch(() => {});
    }

    return () => {
      nav.connection?.removeEventListener?.('change', sync);
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', sync);
        batteryObj.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  const [wpTargetScope, setWpTargetScope] = useState<'global' | 'appBg' | 'conversation'>('global');
  const [wpSelectedConvId, setWpSelectedConvId] = useState<string>(conversations[0]?.id || '');

  const [stickerFile, setStickerFile] = useState<File | null>(null);
  const [stickerIsVideo, setStickerIsVideo] = useState(false);
  const [stickerShape, setStickerShape] = useState<StickerShape>('rounded');
  const [stickerCaption, setStickerCaption] = useState('');
  const [stickerVideoTimeSec, setStickerVideoTimeSec] = useState(0.5);
  const [stickerPreview, setStickerPreview] = useState<string | null>(null);
  const [stickerName, setStickerName] = useState('');
  const [savingSticker, setSavingSticker] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() =>
    getNotificationPrefs(profile?.uid)
  );
  const [offlineSummary, setOfflineSummary] = useState<{
    cachedConversations: number;
    cachedMessagesCount: number;
    cachedMediaAssets: number;
    cachedMediaBytes: number;
    hasCachedProfile: boolean;
  }>({
    cachedConversations: 0,
    cachedMessagesCount: 0,
    cachedMediaAssets: 0,
    cachedMediaBytes: 0,
    hasCachedProfile: false,
  });
  const [pendingSyncCount, setPendingSyncCount] = useState(() =>
    getPendingSyncCount(profile?.uid)
  );
  const [syncingNow, setSyncingNow] = useState(false);
  const [cachingWallpapers, setCachingWallpapers] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const refreshOfflineMetrics = async () => {
    setPendingSyncCount(getPendingSyncCount(profile?.uid));
    const sum = await getOfflineStorageSummary(profile?.uid);
    setOfflineSummary(sum);
  };

  useEffect(() => {
    void refreshOfflineMetrics();
    const onOutbox = () => {
      setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
      void refreshOfflineMetrics();
    };
    window.addEventListener('prunelle:outbox-updated', onOutbox);
    window.addEventListener('online', onOutbox);
    window.addEventListener('offline', onOutbox);
    return () => {
      window.removeEventListener('prunelle:outbox-updated', onOutbox);
      window.removeEventListener('online', onOutbox);
      window.removeEventListener('offline', onOutbox);
    };
  }, [profile?.uid, conversations.length]);

  useEffect(() => {
    setNotifPrefs(getNotificationPrefs(profile?.uid));
  }, [profile?.uid]);

  useEffect(() => {
    if (!wpSelectedConvId && conversations[0]?.id) {
      setWpSelectedConvId(conversations[0].id);
    }
  }, [conversations, wpSelectedConvId]);

  if (!profile) return null;

  const handleUpdateLiaPrefs = async (
    patch: Partial<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>,
    notice?: string
  ) => {
    const merged = normalizeCompanionPrefs({ ...liaPrefs, ...patch });
    setLiaPrefs(merged);
    writeSwrCache(`prunelle_swr_lia_prefs_${profile.uid}`, merged);
    broadcastLiaPrefsUpdated(profile.uid, merged);
    if (notice) setFeedback(notice);

    const payloadDoc: Record<string, unknown> = {
      ownerId: profile.uid,
      memoryConsent: merged.memoryConsent,
      consentAsked: merged.consentAsked,
      preferredNickname: merged.preferredNickname,
      toneStyle: merged.toneStyle,
      allowPlayfulTeasing: merged.allowPlayfulTeasing,
      banterLevel: merged.banterLevel || 'taquin',
      honestAdvice: merged.honestAdvice,
      avatarGender: merged.avatarGender,
      personaChosen: merged.personaChosen,
      voiceName: merged.voiceName,
      lowRamMode: merged.lowRamMode,
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'users', profile.uid, 'liaPrefs', 'companion'), payloadDoc);
    } catch (err) {
      if (isOfflineFirestoreError(err) || !navigator.onLine) {
        enqueueOfflineMutation({
          uid: profile.uid,
          kind: 'lia_companion_prefs',
          payload: merged,
        });
      } else {
        setError('Impossible d’enregistrer les préférences LIA.');
      }
    }
  };

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = phoneInput.trim();
    if (!raw) return;
    if (looksLikeEmail(raw) || raw.includes('@')) {
      setError('Veuillez saisir un numéro de téléphone international, pas une adresse e-mail.');
      return;
    }
    setError(null);
    setFeedback(null);
    setSavingPhone(true);
    try {
      const res = await syncUserPhoneRegistration({
        uid: profile.uid,
        phoneRaw: raw,
        countryIso: phoneCountryIso,
        previousHash: privateInfo?.phoneHash,
      });
      setPhoneInput(res.internationalFormatted);
      setFeedback(`Numéro ${res.internationalFormatted} enregistré dans votre compte.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’enregistrer ce numéro.');
    } finally {
      setSavingPhone(false);
    }
  };

  const handleRemovePhone = async () => {
    setError(null);
    setFeedback(null);
    setSavingPhone(true);
    try {
      await unregisterUserPhone(profile.uid, privateInfo?.phoneHash);
      setPhoneInput('');
      setFeedback('Numéro retiré de votre compte et de l’annuaire.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de retirer ce numéro.');
    } finally {
      setSavingPhone(false);
    }
  };

  const updateNotifPref = (patch: Partial<NotificationPreferences>) => {
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    saveNotificationPrefs(profile.uid, next);
    setFeedback('Préférences de notifications mises à jour.');
  };

  const handlePreviewSticker = async (
    file: File,
    shape: StickerShape,
    caption: string,
    videoTimeSec = stickerVideoTimeSec
  ) => {
    try {
      const mime = await inferMediaTypeFromFile(file);
      const isVid = mime.startsWith('video/');
      setStickerIsVideo(isVid);
      const png = isVid
        ? await createStickerFromVideo(file, shape, caption, '#FFFFFF', videoTimeSec)
        : await createStickerFromPhoto(file, shape, caption);
      setStickerPreview(png);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de générer le sticker.');
    }
  };

  const handleSaveSticker = async () => {
    if (!stickerPreview) return;
    setSavingSticker(true);
    setError(null);
    const id = generateSafeId('stk');
    const cleanName = (stickerName.trim() || stickerCaption.trim() || 'Mon sticker').slice(0, 60);

    const queueSticker = () => {
      enqueueOfflineMutation({
        uid: profile.uid,
        kind: 'user_sticker_create',
        payload: { id, name: cleanName, imageUrl: stickerPreview },
      });
      setStickerFile(null);
      setStickerPreview(null);
      setStickerCaption('');
      setStickerName('');
      setFeedback('Sticker enregistré localement — synchronisation dès le retour d’Internet.');
    };

    if (!navigator.onLine) {
      queueSticker();
      setSavingSticker(false);
      return;
    }

    try {
      await setDoc(doc(db, 'users', profile.uid, 'stickers', id), {
        id,
        ownerId: profile.uid,
        name: cleanName,
        imageUrl: stickerPreview,
        createdAt: serverTimestamp(),
      });
      setStickerFile(null);
      setStickerPreview(null);
      setStickerCaption('');
      setStickerName('');
      setFeedback('Sticker enregistré dans votre collection.');
    } catch (err) {
      if (isOfflineFirestoreError(err)) {
        queueSticker();
      } else {
        handleFirestoreError(err, OperationType.CREATE, `users/${profile.uid}/stickers/${id}`);
      }
    } finally {
      setSavingSticker(false);
    }
  };

  const handleThemeChange = async (mode: ThemeMode) => {
    setTheme(mode);
    await updatePrivacyAndAppearance({ themePreference: mode });
    setFeedback(`Thème « ${mode === 'light' ? 'Clair' : mode === 'dark' ? 'Sombre' : 'Système'} » appliqué.`);
  };

  const updateConversationWallpaper = async (convId: string, wallpaperId: string) => {
    window.dispatchEvent(
      new CustomEvent('prunelle:conv-style-updated', {
        detail: { conversationId: convId, updates: { wallpaper: wallpaperId } },
      })
    );
    if (!navigator.onLine) {
      enqueueOfflineMutation({
        uid: profile.uid,
        kind: 'conversation_style',
        payload: { conversationId: convId, updates: { wallpaper: wallpaperId } },
      });
      return;
    }
    try {
      await updateDoc(doc(db, 'conversations', convId), {
        wallpaper: wallpaperId,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (isOfflineFirestoreError(err)) {
        enqueueOfflineMutation({
          uid: profile.uid,
          kind: 'conversation_style',
          payload: { conversationId: convId, updates: { wallpaper: wallpaperId } },
        });
        return;
      }
      throw err;
    }
  };

  const handleApplyScopedWallpaper = async (
    wallpaperId: string,
    targetConversationId?: string
  ) => {
    const wpDef = ANIMATED_WALLPAPERS.find((w) => w.id === wallpaperId);
    if (wpDef) {
      await ensureWallpaperCached(wpDef.id, wpDef.imageUrl);
      void refreshOfflineMetrics();
    }
    if (targetConversationId) {
      await updateConversationWallpaper(targetConversationId, wallpaperId);
      setFeedback('Fond d’écran téléchargé et appliqué à la discussion sélectionnée.');
    } else if (wpTargetScope === 'appBg') {
      const next = wallpaperId === 'default' ? 'none' : wallpaperId;
      setAppBackgroundWallpaper(next);
      await updatePrivacyAndAppearance({ appBackgroundWallpaper: next });
      setFeedback(
        next === 'none'
          ? 'Arrière-plan global de l’application restauré.'
          : 'Arrière-plan animé enregistré hors ligne et appliqué à toute l’application.'
      );
    } else if (wpTargetScope === 'conversation' && wpSelectedConvId) {
      await updateConversationWallpaper(wpSelectedConvId, wallpaperId);
      setFeedback('Fond d’écran téléchargé et appliqué à la conversation choisie.');
    } else {
      setDefaultWallpaper(wallpaperId);
      await updatePrivacyAndAppearance({ wallpaperPreference: wallpaperId });
      setFeedback('Fond d’écran par défaut enregistré hors ligne et mis à jour.');
    }
  };

  const activeConvWallpaper =
    wpTargetScope === 'conversation' && wpSelectedConvId
      ? conversations.find((c) => c.id === wpSelectedConvId)?.wallpaper || defaultWallpaper
      : wpTargetScope === 'appBg'
      ? appBackgroundWallpaper === 'none'
        ? 'default'
        : appBackgroundWallpaper
      : defaultWallpaper;

  const quickWallpaperPicks = ANIMATED_WALLPAPERS.slice(0, 6);
  const currentSectionMeta =
    subSection !== 'hub' ? t.settings.sections[subSection] : null;

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA]/90 dark:bg-[#100E14]/90 backdrop-blur-xs">
      {/* Sticky sub-section back bar */}
      {subSection !== 'hub' && currentSectionMeta && (
        <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#141218]/95 backdrop-blur-md border-b border-black/6 dark:border-white/8 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigateSubSection('hub')}
              className="min-h-[38px] px-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t.settings.back}</span>
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold truncate">
                {currentSectionMeta.title}
              </h1>
              <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                {currentSectionMeta.desc}
              </p>
            </div>
          </div>
          <div className="w-9 h-9 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
            {getSubSectionIcon(subSection)}
          </div>
        </header>
      )}

      <div className="max-w-3xl mx-auto p-4 sm:p-6 lg:p-8 space-y-6 pb-12">
        {/* Global Feedback / Error Banners */}
        {feedback && (
          <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
        {error && (
          <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
            {error}
          </div>
        )}

        {/* SETTINGS HUB */}
        {subSection === 'hub' && (
          <>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
                  {t.settings.title}
                </h1>
                <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
                  {t.settings.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="min-h-[40px] px-4 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs font-medium flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" />
                <span>{t.settings.logout}</span>
              </button>
            </div>

            {/* Quick Profile Summary Card */}
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar
                  profile={profile}
                  name={profile.displayName}
                  size="lg"
                  viewerUid={profile.uid}
                  globalAnimationsEnabled={profileAnimationsGlobal}
                />
                <div className="min-w-0">
                  <p className="font-display font-bold text-base truncate">{profile.displayName}</p>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                    @{profile.handle}
                    {privateInfo?.phoneNumber
                      ? ` · ${maskPhoneNumber(privateInfo.phoneNumber)}`
                      : ''}
                  </p>
                  {privateInfo?.email && (
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                      {privateInfo.email}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onOpenProfileSection && (
                  <button
                    type="button"
                    onClick={onOpenProfileSection}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium"
                  >
                    Ouvrir Profil
                  </button>
                )}
                {onViewSelfProfile && (
                  <button
                    type="button"
                    onClick={onViewSelfProfile}
                    className="min-h-[38px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    Aperçu
                  </button>
                )}
              </div>
            </div>

            {/* 9 Independent Sub-sections Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {SUBSECTION_ORDER.map((id) => {
                const meta = t.settings.sections[id];
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigateSubSection(id)}
                    className="group bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 hover:border-[#6B2D5C]/40 dark:hover:border-[#DFB5D5]/40 rounded-2xl p-4 text-left flex items-start justify-between gap-3 transition-all hover:shadow-sm"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
                        {getSubSectionIcon(id)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-display font-bold text-sm">{meta.title}</p>
                        <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5 line-clamp-2">
                          {meta.desc}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#6E6474] shrink-0 mt-1 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* 1. COMPTE */}
        {subSection === 'compte' && (
          <div className="space-y-6">
            {/* Account Summary & Profile Shortcut */}
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-bold">Identité du compte</h2>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                    Méthode de connexion : {privateInfo?.authMethod || 'google'} · UID préservé
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenProfileSection && (
                    <button
                      type="button"
                      onClick={onOpenProfileSection}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium"
                    >
                      Modifier mon Profil
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={logout}
                    className="min-h-[38px] px-3.5 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-xs font-medium flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t.settings.logout}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[#6E6474] dark:text-[#9A91A1]">Nom & Identifiant</p>
                  <p className="font-semibold mt-0.5">
                    {profile.displayName} (@{profile.handle})
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[#6E6474] dark:text-[#9A91A1]">Adresse e-mail liée</p>
                  <p className="font-semibold mt-0.5 truncate">
                    {privateInfo?.email || 'Non renseignée (joignable par numéro)'}
                  </p>
                </div>
              </div>
            </div>

            {/* Reachable Phone Registration */}
            <form
              onSubmit={handleSavePhone}
              className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-display font-bold">
                  <Phone className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <h2>Numéro de téléphone joignable</h2>
                </div>
                {privateInfo?.phoneNumber && (
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 px-2.5 py-1 rounded-lg">
                    Enregistré · {maskPhoneNumber(privateInfo.phoneNumber)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Permettez à vos contacts de vous retrouver directement via votre numéro international (format E.164), sans partager votre e-mail.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={phoneCountryIso}
                  onChange={(e) => setPhoneCountryIso(e.target.value)}
                  className="sm:w-48 min-h-[42px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs font-medium"
                >
                  {WORLD_COUNTRIES.map((c) => (
                    <option key={c.iso} value={c.iso}>
                      {c.flag} {c.name} (+{c.dialCode})
                    </option>
                  ))}
                </select>
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPhoneInput(val);
                    const detected = detectCountryByPhonePrefix(val, phoneCountryIso);
                    if (detected.country) {
                      setPhoneCountryIso(detected.country.iso);
                    }
                  }}
                  placeholder="+243 812 345 678 ou 06 12 34 56 78"
                  className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
                <button
                  type="submit"
                  disabled={savingPhone || !phoneInput.trim()}
                  className="min-h-[42px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {savingPhone && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Enregistrer</span>
                </button>
                {privateInfo?.phoneNumber && (
                  <button
                    type="button"
                    disabled={savingPhone}
                    onClick={handleRemovePhone}
                    className="min-h-[42px] px-3 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-xs font-medium flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Retirer</span>
                  </button>
                )}
              </div>
            </form>

            {/* LIA PRUNELLE Companion Preferences */}
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-display font-bold">
                  <Bot className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <h2>IA PRUNELLE · Personnage & Voix</h2>
                </div>
                <span className="text-[11px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                  {LIA_PERSONAS[liaPrefs.avatarGender || 'female'].title}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(['female', 'male'] as LiaAvatarPersona[]).map((gender) => {
                  const info = LIA_PERSONAS[gender];
                  const active = (liaPrefs.avatarGender || 'female') === gender;
                  return (
                    <button
                      key={gender}
                      type="button"
                      onClick={() =>
                        void handleUpdateLiaPrefs(
                          {
                            avatarGender: gender,
                            personaChosen: true,
                            voiceName: getDefaultVoiceForPersona(gender),
                          },
                          `Compagnon IA changé pour « ${info.title} ».`
                        )
                      }
                      className={`p-3.5 rounded-xl border text-left transition-all ${
                        active
                          ? gender === 'male'
                            ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-[#142038]'
                            : 'border-[#6B2D5C] bg-[#F6ECF3] dark:bg-[#2A1C2A]'
                          : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">{info.title}</span>
                        {active && <Check className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />}
                      </div>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-1">
                        {info.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium mb-1.5 flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                    <span>Voix vocale & appel direct</span>
                  </label>
                  <select
                    value={
                      liaPrefs.voiceName || getDefaultVoiceForPersona(liaPrefs.avatarGender || 'female')
                    }
                    onChange={(e) =>
                      void handleUpdateLiaPrefs(
                        { voiceName: e.target.value as LiaVoiceName, personaChosen: true },
                        'Voix de LIA mise à jour.'
                      )
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  >
                    {LIA_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.styleLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold">Mode éco Android (faible RAM)</p>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                      Réduit la fréquence d’animation du personnage pour préserver la batterie.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(liaPrefs.lowRamMode)}
                    onChange={(e) =>
                      void handleUpdateLiaPrefs(
                        { lowRamMode: e.target.checked },
                        e.target.checked
                          ? 'Mode éco Android activé pour LIA.'
                          : 'Fluidité maximale réactivée pour LIA.'
                      )
                    }
                    className="w-4 h-4 accent-[#6B2D5C] rounded shrink-0"
                  />
                </label>
              </div>

              <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
                <p className="text-xs font-semibold">Style de conversation & humour</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {BANTER_LEVEL_OPTIONS.map((opt) => {
                    const active = (liaPrefs.banterLevel || 'taquin') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          void handleUpdateLiaPrefs(
                            {
                              banterLevel: opt.id,
                              allowPlayfulTeasing: true,
                            },
                            `Style réglé sur « ${opt.label} ».`
                          )
                        }
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          active
                            ? 'border-[#6B2D5C] bg-[#F6ECF3] dark:bg-[#2A1C2A]'
                            : 'border-black/10 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <p className="text-xs font-semibold">{opt.label}</p>
                        <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. CONFIDENTIALITÉ */}
        {subSection === 'confidentialite' && (
          <div className="space-y-6">
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-display font-bold">
                <Shield className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <h2>Visibilité & Confirmations</h2>
              </div>

              <div className="divide-y divide-black/6 dark:divide-white/8">
                <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium">Profil visible dans les recherches</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      Permet aux autres utilisateurs de vous trouver via votre @identifiant ou votre numéro.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={profile.isDiscoverable}
                    onChange={(e) =>
                      updatePrivacyAndAppearance({ isDiscoverable: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#6B2D5C]"
                  />
                </label>

                <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium">Afficher la dernière connexion</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      Partage l’heure de votre dernière activité dans vos discussions directes.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={profile.showLastSeen}
                    onChange={(e) =>
                      updatePrivacyAndAppearance({ showLastSeen: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#6B2D5C]"
                  />
                </label>

                <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium">Confirmations de lecture</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      Indique à vos contacts lorsque vous avez lu leurs messages.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={profile.readReceipts}
                    onChange={(e) =>
                      updatePrivacyAndAppearance({ readReceipts: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#6B2D5C]"
                  />
                </label>
              </div>
            </div>

            <SecurityPrivacyStudio
              sectionFilter="privacy"
              onFeedback={(msg) => {
                setError(null);
                setFeedback(msg);
              }}
              onError={(msg) => {
                setFeedback(null);
                setError(msg);
              }}
            />
          </div>
        )}

        {/* 3. SÉCURITÉ */}
        {subSection === 'securite' && (
          <SecurityPrivacyStudio
            sectionFilter="security"
            onFeedback={(msg) => {
              setError(null);
              setFeedback(msg);
            }}
            onError={(msg) => {
              setFeedback(null);
              setError(msg);
            }}
          />
        )}

        {/* 4. NOTIFICATIONS */}
        {subSection === 'notifications' && (
          <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Bell className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                <div>
                  <p className="text-sm font-bold">Notifications en temps réel & arrière-plan</p>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                    Statut navigateur :{' '}
                    {notificationPermission === 'granted'
                      ? 'Activées'
                      : notificationPermission === 'denied'
                      ? 'Bloquées par le navigateur'
                      : 'Non activées'}
                    {swReady ? ' · Service Worker actif' : ''}
                    {fcmEnabled ? ' · Push FCM prêt' : ''}
                  </p>
                </div>
              </div>
              {notificationPermission !== 'granted' && (
                <button
                  type="button"
                  onClick={onRequestNotifications}
                  className="min-h-[38px] px-4 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium self-start sm:self-auto"
                >
                  Activer les alertes
                </button>
              )}
            </div>

            <div className="rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 p-4 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer pb-2.5 border-b border-black/6 dark:border-white/8">
                <div>
                  <p className="text-xs font-semibold">Activer toutes les notifications</p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Recevoir uniquement les événements réels, sans doublon.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={notifPrefs.enabled}
                  onChange={(e) => updateNotifPref({ enabled: e.target.checked })}
                  className="w-4 h-4 accent-[#6B2D5C]"
                />
              </label>

              <div
                className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${
                  !notifPrefs.enabled ? 'opacity-50 pointer-events-none' : ''
                }`}
              >
                {(
                  [
                    { key: 'messages', label: 'Nouveaux messages' },
                    { key: 'voice', label: 'Messages vocaux' },
                    { key: 'calls', label: 'Appels entrants et manqués' },
                    { key: 'statuses', label: 'Réactions et réponses aux statuts' },
                    { key: 'channels', label: 'Chaînes & nouveaux abonnés' },
                    { key: 'birthdays', label: 'Rappels d’anniversaire' },
                    { key: 'activity', label: 'Activités importantes du compte' },
                    { key: 'soundEnabled', label: 'Sonnerie / alerte discrète' },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-white/80 dark:bg-[#17151C] border border-black/5 dark:border-white/6 text-xs cursor-pointer"
                  >
                    <span className="font-medium">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={notifPrefs[item.key]}
                      onChange={(e) => updateNotifPref({ [item.key]: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#6B2D5C]"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 5. FONDS D'ÉCRAN */}
        {subSection === 'fonds' && (
          <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold">Sélecteur de fonds d’écran animés</h2>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                  {
                    resolveRenderProfile(
                      wallpaperQuality,
                      (!batteryStatus.charging &&
                        batteryStatus.level !== null &&
                        batteryStatus.level <= 25) ||
                        batteryStatus.saveData,
                      false,
                      batteryPriority,
                      disableHeavyOnBatterySaver
                    ).tierLabel
                  }
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleApplyScopedWallpaper('default')}
                  className="min-h-[36px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWallpaperManager(true)}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium whitespace-nowrap"
                >
                  Galerie complète 3D / 4K
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'global', label: 'Discussions par défaut' },
                  { id: 'appBg', label: 'Arrière-plan de l’app' },
                  ...(conversations.length > 0
                    ? [{ id: 'conversation', label: 'Une conversation' } as const]
                    : []),
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWpTargetScope(tab.id)}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-medium transition-colors ${
                    wpTargetScope === tab.id
                      ? 'bg-[#6B2D5C] text-white'
                      : 'bg-[#F2EEF3] dark:bg-[#1E1B24] text-[#5C5361] dark:text-[#B9B0C0]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              {wpTargetScope === 'conversation' && conversations.length > 0 && (
                <select
                  value={wpSelectedConvId}
                  onChange={(e) => setWpSelectedConvId(e.target.value)}
                  className="min-h-[34px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                >
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title || Object.values(c.participantNames || {}).join(', ') || 'Discussion'}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="relative w-full h-40 rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 bg-[#08070C]">
              <AnimatedWallpaperCanvas
                wallpaperId={activeConvWallpaper}
                qualityMode={wallpaperQuality}
                customMediaRevision={customMediaRevision}
              />
              <div className="relative z-10 h-full p-4 flex items-end justify-between">
                <span className="px-3 py-1.5 rounded-xl bg-black/55 backdrop-blur-xs text-white text-xs font-medium">
                  {ANIMATED_WALLPAPERS.find((w) => w.id === activeConvWallpaper)?.title ||
                    (activeConvWallpaper.startsWith('custom:')
                      ? 'Média personnel (Galerie)'
                      : 'Minimal Neutre')}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {quickWallpaperPicks.map((wp) => {
                const selected = activeConvWallpaper === wp.id;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => handleApplyScopedWallpaper(wp.id)}
                    className={`relative h-16 rounded-xl overflow-hidden border text-left transition-all ${
                      selected
                        ? 'border-[#6B2D5C] ring-2 ring-[#6B2D5C]/35'
                        : 'border-black/10 dark:border-white/10'
                    }`}
                    title={wp.title}
                  >
                    <AnimatedWallpaperCanvas
                      wallpaperId={wp.id}
                      qualityMode={wallpaperQuality}
                      preview
                    />
                    <span className="relative z-10 block p-1.5 text-[10px] font-semibold text-white bg-black/45 truncate mt-auto">
                      {wp.title}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Battery Priority */}
            <div className="pt-4 border-t border-black/6 dark:border-white/8 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold flex items-center gap-1.5">
                    <BatteryCharging className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                    <span>Priorité de batterie des fonds d’écran animés</span>
                  </p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                    Adapte le moteur graphique (WebGL haute résolution vs CSS léger) selon votre batterie.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg bg-[#F2EEF3] dark:bg-[#1E1B24] text-[#5C5361] dark:text-[#C8BED0] whitespace-nowrap">
                  <Cpu className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>
                    {gpuCaps.webglSupported && gpuCaps.recommendedMode === 'webgl'
                      ? 'WebGL 3D actif'
                      : 'CSS Optimisé (GPU léger)'}
                    {batteryStatus.level !== null ? ` · ${batteryStatus.level}%` : ''}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'high_quality',
                      label: 'Qualité maximale',
                      desc: 'Privilégie WebGL 3D & 120 FPS',
                    },
                    {
                      id: 'balanced',
                      label: 'Équilibré (Auto)',
                      desc: 'Bascule WebGL / CSS selon GPU',
                    },
                    {
                      id: 'eco_saver',
                      label: 'Économie d’énergie',
                      desc: 'Désactive le WebGL & fige le superflu',
                    },
                  ] as Array<{ id: BatteryPriorityMode; label: string; desc: string }>
                ).map((opt) => {
                  const active = batteryPriority === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setBatteryPriority(opt.id);
                        setFeedback(`Priorité de batterie réglée sur « ${opt.label} ».`);
                      }}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                          : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <p className="text-xs font-semibold">{opt.label}</p>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              <label className="flex items-start sm:items-center justify-between gap-3 p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 cursor-pointer">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium">
                    Désactiver les animations gourmandes en mode économie d’énergie
                  </p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Met en pause les rendus 3D WebGL et particules si la batterie est faible (≤ 25%).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={disableHeavyOnBatterySaver}
                  onChange={(e) => {
                    setDisableHeavyOnBatterySaver(e.target.checked);
                    setFeedback(
                      e.target.checked
                        ? 'Protection économie d’énergie activée.'
                        : 'Les animations resteront actives même en batterie faible.'
                    );
                  }}
                  className="w-4 h-4 accent-[#6B2D5C] rounded shrink-0"
                />
              </label>
            </div>
          </div>
        )}

        {/* 6. APPARENCE */}
        {subSection === 'apparence' && (
          <div className="space-y-6">
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-display font-bold">
                <Sun className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <h2>Thème & Animations</h2>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'light', label: 'Clair', icon: <Sun className="w-4 h-4" /> },
                    { id: 'dark', label: 'Sombre', icon: <Moon className="w-4 h-4" /> },
                    { id: 'system', label: 'Système', icon: <Monitor className="w-4 h-4" /> },
                  ] as const
                ).map((tOpt) => (
                  <button
                    key={tOpt.id}
                    type="button"
                    onClick={() => handleThemeChange(tOpt.id)}
                    className={`min-h-[46px] px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
                      theme === tOpt.id
                        ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    {tOpt.icon}
                    <span>{tOpt.label}</span>
                  </button>
                ))}
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 cursor-pointer">
                <div>
                  <p className="text-xs font-semibold">Animations globales des profils</p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Active les halos, avatars vidéo/GIF et bannières animées dans toute l’interface.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={profileAnimationsGlobal}
                  onChange={(e) => {
                    setProfileAnimationsGlobal(e.target.checked);
                    setFeedback(
                      e.target.checked
                        ? 'Animations des profils activées.'
                        : 'Animations des profils désactivées.'
                    );
                  }}
                  className="w-4 h-4 accent-[#6B2D5C]"
                />
              </label>
            </div>

            <SecurityPrivacyStudio
              sectionFilter="appearance"
              onFeedback={(msg) => {
                setError(null);
                setFeedback(msg);
              }}
              onError={(msg) => {
                setFeedback(null);
                setError(msg);
              }}
            />
          </div>
        )}

        {/* 7. LANGUE */}
        {subSection === 'langue' && (
          <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-display font-bold">
              <Globe className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <h2>Langue de l’application / App Language</h2>
            </div>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Choisissez la langue utilisée dans la navigation, les paramètres, les contacts et votre profil.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  id: 'fr' as const,
                  title: 'Français',
                  subtitle: 'Interface complète en français (par défaut)',
                },
                {
                  id: 'en' as const,
                  title: 'English',
                  subtitle: 'English navigation, settings, contacts & profile UI',
                },
              ].map((opt) => {
                const active = language === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLanguage(opt.id);
                      setFeedback(
                        opt.id === 'fr'
                          ? 'Langue définie sur Français.'
                          : 'Language switched to English.'
                      );
                    }}
                    className={`p-4 rounded-xl border text-left transition-all flex items-start justify-between gap-2 ${
                      active
                        ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A]'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-bold">{opt.title}</p>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                        {opt.subtitle}
                      </p>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 8. STOCKAGE */}
        {subSection === 'stockage' && (
          <div className="space-y-6">
            {/* Offline Storage & Sync */}
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-display font-bold">
                  {isOnline ? (
                    <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  )}
                  <h2>Mode Hors Ligne & Synchronisation</h2>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium ${
                    isOnline
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {isOnline ? 'En ligne' : 'Hors ligne'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Conversations</p>
                  <p className="text-base font-display font-bold mt-0.5">
                    {offlineSummary.cachedConversations}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Messages en cache</p>
                  <p className="text-base font-display font-bold mt-0.5">
                    {offlineSummary.cachedMessagesCount}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Fonds & médias</p>
                  <p className="text-base font-display font-bold mt-0.5">
                    {offlineSummary.cachedMediaAssets}
                  </p>
                  <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1]">
                    {formatBytes(offlineSummary.cachedMediaBytes)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">En file d’attente</p>
                  <p className="text-base font-display font-bold mt-0.5 text-[#6B2D5C] dark:text-[#DFB5D5]">
                    {pendingSyncCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={!isOnline || syncingNow || pendingSyncCount === 0}
                  onClick={async () => {
                    setSyncingNow(true);
                    try {
                      const res = await flushAllOfflineSync(profile.uid);
                      const total = res.messagesSynced + res.mutationsSynced;
                      await refreshOfflineMetrics();
                      setFeedback(
                        total > 0
                          ? `${total} élément(s) synchronisé(s) avec succès.`
                          : 'Tout est déjà à jour.'
                      );
                    } finally {
                      setSyncingNow(false);
                    }
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                  <span>{syncingNow ? 'Synchronisation...' : 'Synchroniser maintenant'}</span>
                </button>

                <button
                  type="button"
                  disabled={!isOnline || cachingWallpapers}
                  onClick={async () => {
                    setCachingWallpapers(true);
                    try {
                      const res = await precacheWallpaperAssets();
                      for (const wp of ANIMATED_WALLPAPERS) {
                        await ensureWallpaperCached(wp.id, wp.imageUrl);
                      }
                      await refreshOfflineMetrics();
                      setFeedback(
                        `${res.cachedCount}/${res.totalCount} fonds d’écran prêts pour l’accès hors ligne.`
                      );
                    } finally {
                      setCachingWallpapers(false);
                    }
                  }}
                  className="min-h-[38px] px-4 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50 text-xs font-medium flex items-center gap-1.5"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>
                    {cachingWallpapers ? 'Mise en cache...' : 'Pré-télécharger les fonds d’écran'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    await clearMediaAndWallpaperCache();
                    await refreshOfflineMetrics();
                    setFeedback('Cache des médias et fonds d’écran nettoyé (discussions conservées).');
                  }}
                  className="min-h-[38px] px-4 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Vider le cache médias</span>
                </button>
              </div>

              <div className="pt-2 border-t border-black/6 dark:border-white/8">
                <PWAInstallButton />
              </div>
            </div>

            {/* Sticker Studio */}
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-2 text-sm font-display font-bold">
                <Sticker className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <h2>Studio de stickers (photos & captures vidéo)</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div className="space-y-3">
                  <label className="min-h-[44px] px-4 rounded-xl border border-dashed border-black/20 dark:border-white/20 flex items-center justify-center gap-2 text-xs font-medium cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
                    <ImageIcon className="w-4 h-4" />
                    <span>{stickerFile ? stickerFile.name : 'Choisir une photo ou vidéo'}</span>
                    <input
                      type="file"
                      accept="image/*,video/*"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setStickerFile(f);
                        void handlePreviewSticker(f, stickerShape, stickerCaption, stickerVideoTimeSec);
                      }}
                      className="hidden"
                    />
                  </label>

                  {stickerFile && stickerIsVideo && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                        <span>Instant de la vidéo à capturer</span>
                        <span className="font-mono-tabular">{stickerVideoTimeSec.toFixed(1)} s</span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={10}
                        step={0.2}
                        value={stickerVideoTimeSec}
                        onChange={(e) => {
                          const sec = Number(e.target.value);
                          setStickerVideoTimeSec(sec);
                          void handlePreviewSticker(stickerFile, stickerShape, stickerCaption, sec);
                        }}
                        className="w-full accent-[#6B2D5C]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'rounded', label: 'Arrondi' },
                        { id: 'circle', label: 'Cercle' },
                        { id: 'hex', label: 'Hexagone' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setStickerShape(s.id);
                          if (stickerFile)
                            void handlePreviewSticker(
                              stickerFile,
                              s.id,
                              stickerCaption,
                              stickerVideoTimeSec
                            );
                        }}
                        className={`min-h-[36px] rounded-lg text-xs font-medium border ${
                          stickerShape === s.id
                            ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A]'
                            : 'border-black/10 dark:border-white/10'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    maxLength={18}
                    value={stickerCaption}
                    onChange={(e) => {
                      setStickerCaption(e.target.value);
                      if (stickerFile)
                        void handlePreviewSticker(
                          stickerFile,
                          stickerShape,
                          e.target.value,
                          stickerVideoTimeSec
                        );
                    }}
                    placeholder="Texte sur le sticker (optionnel)"
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                </div>

                <div className="flex flex-col items-center justify-center gap-3 p-4 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 min-h-[160px]">
                  {stickerPreview ? (
                    <>
                      <img
                        src={stickerPreview}
                        alt="Aperçu du sticker"
                        className="w-28 h-28 object-contain"
                      />
                      <button
                        type="button"
                        disabled={savingSticker}
                        onClick={handleSaveSticker}
                        className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium"
                      >
                        {savingSticker ? 'Sauvegarde...' : 'Ajouter à mes stickers'}
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] text-center">
                      Importez une photo ou vidéo pour découper un sticker personnalisé.
                    </p>
                  )}
                </div>
              </div>

              {userStickers.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
                  <p className="text-xs font-medium text-[#6E6474] dark:text-[#9A91A1]">
                    Vos stickers ({userStickers.length})
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {userStickers.map((st) => (
                      <div
                        key={st.id}
                        className="relative group w-16 h-16 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 p-1 flex items-center justify-center"
                      >
                        <img src={st.imageUrl} alt={st.name} className="w-full h-full object-contain" />
                        <button
                          type="button"
                          onClick={() => {
                            if (!navigator.onLine) {
                              enqueueOfflineMutation({
                                uid: profile.uid,
                                kind: 'user_sticker_delete',
                                payload: { id: st.id },
                              });
                              setFeedback('Suppression programmée pour le retour d’Internet.');
                              return;
                            }
                            deleteDoc(doc(db, 'users', profile.uid, 'stickers', st.id)).catch(
                              (err) => {
                                if (isOfflineFirestoreError(err)) {
                                  enqueueOfflineMutation({
                                    uid: profile.uid,
                                    kind: 'user_sticker_delete',
                                    payload: { id: st.id },
                                  });
                                }
                              }
                            );
                          }}
                          className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"
                          aria-label="Supprimer le sticker"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* LIA OFFLINE */}
        {subSection === 'lia_offline' && profile && (
          <LiaOfflineSettings
            uid={profile.uid}
            lowRamMode={Boolean(liaPrefs.lowRamMode)}
            onOpenLiaChat={onOpenLiaChat}
          />
        )}

        {/* 9. AIDE */}
        {subSection === 'aide' && (
          <div className="space-y-4">
            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-display font-bold">
                <Sparkles className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <h2>Guide rapide PRUNELLE</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-1">
                  <p className="font-bold">Contacts par numéro de téléphone</p>
                  <p className="text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                    Enregistrez votre numéro dans Profil ou Paramètres → Compte. Vos contacts peuvent ensuite vous retrouver via votre numéro international dans l’onglet Contacts sans avoir besoin de votre e-mail.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-1">
                  <p className="font-bold">Statuts & Chaînes séparés</p>
                  <p className="text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                    Publiez vos statuts éphémères 24h dans Statuts avec aperçu direct, liste des vues et transfert en discussion. Gérez vos diffusions et sondages dans Chaînes.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-1">
                  <p className="font-bold">IA PRUNELLE · Compagnon vocal humain</p>
                  <p className="text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                    Conversez à voix haute en direct avec synchronisation labiale, curseur de volume jusqu’à 200%, bouton de déblocage audio Android et sortie haut-parleur dédiée.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-1">
                  <p className="font-bold">Bluw Up · Analyse vidéo & liens</p>
                  <p className="text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                    Importez une vidéo de votre galerie pour une analyse scène par scène ou collez un lien public. Si une plateforme bloque l’accès automatique, basculez vers l’import galerie en 1 clic.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <ShieldCheck className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <h2>État technique & Diagnostic</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14]">
                  <p className="text-[#6E6474] dark:text-[#9A91A1]">Connexion réseau</p>
                  <p className="font-semibold mt-0.5">{isOnline ? 'En ligne' : 'Hors ligne'}</p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14]">
                  <p className="text-[#6E6474] dark:text-[#9A91A1]">Moteur graphique</p>
                  <p className="font-semibold mt-0.5">
                    {gpuCaps.webglSupported ? 'WebGL disponible' : 'Mode 2D optimisé'}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14]">
                  <p className="text-[#6E6474] dark:text-[#9A91A1]">Service Worker / Push</p>
                  <p className="font-semibold mt-0.5">
                    {swReady ? 'Actif' : 'Standard'} · {notificationPermission}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <WallpaperManager
        open={showWallpaperManager}
        onClose={() => setShowWallpaperManager(false)}
        scope="global"
        conversations={conversations}
        currentWallpaperId={defaultWallpaper}
        currentAppBackground={appBackgroundWallpaper}
        onApplyWallpaper={handleApplyScopedWallpaper}
        onApplyAppBackground={async (id) => {
          setAppBackgroundWallpaper(id);
          await updatePrivacyAndAppearance({ appBackgroundWallpaper: id });
        }}
      />
    </div>
  );
}

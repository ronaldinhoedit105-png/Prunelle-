import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Bell,
  Bot,
  CheckCircle2,
  Loader2,
  Lock,
  Megaphone,
  MessageCircle,
  Moon,
  MoreHorizontal,
  Phone,
  Radio,
  RefreshCw,
  ScanEye,
  Settings,
  Sun,
  User as UserIcon,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { getDevicePerfProfile, markConversationRead } from './lib/devicePerf';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { useTranslation } from './i18n/translations';
import {
  auth,
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
  parseDateLike,
  recoverFirestoreNetwork,
} from './lib/firebase';
import {
  precacheWallpaperAssets,
  readSwrCache,
  readSwrSnapshotFromServiceWorker,
  syncSwrSnapshotToServiceWorker,
  writeSwrCache,
} from './lib/mediaCache';
import { authFetch } from './lib/apiClient';
import { emitNotificationToUser } from './lib/notifications';
import {
  deriveDeterministicMessageId,
  enqueueOutboxMessage,
  flushAllOfflineSync,
  getPendingSyncCount,
  type SyncStatusDetail,
} from './lib/offlineQueue';
import { realtimeBus } from './lib/realtimeBus';
import { dispatchDueScheduledMessage } from './lib/scheduledMessages';
import {
  type NotificationNavigateTarget,
  useNotifications,
} from './hooks/useNotifications';
import { useFavoriteConversations } from './hooks/useFavoriteConversations';
import { useWebRTC } from './hooks/useWebRTC';
import type {
  AnimatedEmojiItem,
  AppNotificationItem,
  AppSection,
  BlockedUserItem,
  CallMode,
  Conversation,
  GroupCallSession,
  SavedContactItem,
  ScheduledMessageItem,
  SettingsSubSection,
  UserPublicProfile,
  UserSticker,
} from './types/prunelle';
import type { WallpaperQualityMode } from './lib/animatedWallpapers';
import { AuthScreen } from './components/auth/AuthScreen';
import { Avatar, PrunelleLogo } from './components/common/Avatar';
import { ErrorBoundary, lazyWithRetry } from './components/common/ErrorBoundary';
import { SidebarList } from './components/chat/SidebarList';

const ChatWindow = lazyWithRetry(() =>
  import('./components/chat/ChatWindow').then((m) => ({
    default: m.ChatWindow,
  }))
);

const AnimatedWallpaperCanvas = lazyWithRetry(() =>
  import('./components/wallpapers/AnimatedWallpaperCanvas').then((m) => ({
    default: m.AnimatedWallpaperCanvas,
  }))
);

const ScheduledMessagesModal = lazyWithRetry(() =>
  import('./components/chat/ScheduledMessagesModal').then((m) => ({
    default: m.ScheduledMessagesModal,
  }))
);

const LiaAssistant = lazyWithRetry(() =>
  import('./components/lia/LiaAssistant').then((m) => ({
    default: m.LiaAssistant,
  }))
);

const ContactsView = lazyWithRetry(() =>
  import('./components/contacts/ContactsView').then((m) => ({
    default: m.ContactsView,
  }))
);

const ProfileView = lazyWithRetry(() =>
  import('./components/profile/ProfileView').then((m) => ({
    default: m.ProfileView,
  }))
);

const NewConversationModal = lazyWithRetry(() =>
  import('./components/chat/NewConversationModal').then((m) => ({
    default: m.NewConversationModal,
  }))
);
const CallOverlay = lazyWithRetry(() =>
  import('./components/calls/CallOverlay').then((m) => ({
    default: m.CallOverlay,
  }))
);
const CallsView = lazyWithRetry(() =>
  import('./components/calls/CallsView').then((m) => ({
    default: m.CallsView,
  }))
);
const StatusesAndChannels = lazyWithRetry(() =>
  import('./components/social/StatusesAndChannels').then((m) => ({
    default: m.StatusesAndChannels,
  }))
);
const PrunelleVision = lazyWithRetry(() =>
  import('./components/vision/PrunelleVision').then((m) => ({
    default: m.PrunelleVision,
  }))
);
const BirthdayCelebration = lazyWithRetry(() =>
  import('./components/birthday/BirthdayCelebration').then((m) => ({
    default: m.BirthdayCelebration,
  }))
);
const SettingsView = lazyWithRetry(() =>
  import('./components/settings/SettingsView').then((m) => ({
    default: m.SettingsView,
  }))
);
const UserProfileModal = lazyWithRetry(() =>
  import('./components/profile/UserProfileModal').then((m) => ({
    default: m.UserProfileModal,
  }))
);
const PersonalVault = lazyWithRetry(() =>
  import('./components/vault/PersonalVault').then((m) => ({
    default: m.PersonalVault,
  }))
);

const VALID_SECTIONS: ReadonlySet<AppSection> = new Set([
  'chats',
  'contacts',
  'statuses',
  'channels',
  'calls',
  'lia',
  'profile',
  'settings',
  'vision',
  'vault',
  'updates',
]);

function normalizeSection(raw: AppSection): AppSection {
  return raw === 'updates' ? 'statuses' : raw;
}

function readInitialDeepLink(): { section: AppSection; targetId: string | null } {
  if (typeof window === 'undefined') return { section: 'chats', targetId: null };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSection = params.get('section') as AppSection | null;
    const rawTarget = params.get('targetId');
    const section =
      rawSection && VALID_SECTIONS.has(rawSection)
        ? normalizeSection(rawSection)
        : 'chats';
    const targetId = section === 'chats' && rawTarget ? rawTarget : null;
    if (rawSection || rawTarget) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    return { section, targetId };
  } catch {
    return { section: 'chats', targetId: null };
  }
}

function SectionLoader() {
  return (
    <div className="h-full w-full flex items-center justify-center bg-[#FAF9FA] dark:bg-[#0E0D11]">
      <Loader2 className="w-6 h-6 animate-spin text-[#6B2D5C] dark:text-[#DFB5D5]" />
    </div>
  );
}

const AppWallpaperLayer = React.memo(function AppWallpaperLayer({
  wallpaperId,
  qualityMode,
  customMediaRevision,
  paused,
}: {
  wallpaperId: string;
  qualityMode: WallpaperQualityMode;
  customMediaRevision: number;
  paused: boolean;
}) {
  return (
    <div className="fixed inset-0 z-0 pointer-events-none">
      <Suspense fallback={null}>
        <AnimatedWallpaperCanvas
          wallpaperId={wallpaperId}
          qualityMode={qualityMode}
          customMediaRevision={customMediaRevision}
          paused={paused}
        />
      </Suspense>
      <div className="absolute inset-0 bg-white/45 dark:bg-black/45" />
    </div>
  );
});

const ForegroundNotificationBanner = React.memo(function ForegroundNotificationBanner({
  banner,
  onClickBanner,
  onDismiss,
}: {
  banner: AppNotificationItem;
  onClickBanner: (banner: AppNotificationItem) => void;
  onDismiss: (bannerId: string) => void;
}) {
  return (
    <div className="fixed top-3 right-3 left-3 sm:left-auto sm:w-[360px] z-50 rounded-2xl bg-white/95 dark:bg-[#1B1822]/95 border border-black/10 dark:border-white/12 shadow-2xl p-3 flex items-start gap-3 backdrop-blur-md">
      <button
        type="button"
        onClick={() => onClickBanner(banner)}
        className="flex-1 min-w-0 flex items-start gap-2.5 text-left"
      >
        {banner.senderPhotoURL ? (
          <Avatar src={banner.senderPhotoURL} name={banner.senderName} size="sm" />
        ) : (
          <div className="w-9 h-9 rounded-full bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold truncate">{banner.title}</p>
          <p className="text-[11px] text-[#6E6474] dark:text-[#B9B0C0] line-clamp-2 mt-0.5">
            {banner.body}
          </p>
        </div>
      </button>
      <button
        type="button"
        onClick={() => onDismiss(banner.id)}
        className="w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0 text-[#6E6474]"
        aria-label="Fermer la notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});

const OfflineSyncBanner = React.memo(function OfflineSyncBanner({
  isOnline,
  isSyncingOffline,
  syncPendingCount,
  justSyncedNotice,
}: {
  isOnline: boolean;
  isSyncingOffline: boolean;
  syncPendingCount: number;
  justSyncedNotice: string | null;
}) {
  if (!isOnline) {
    return (
      <div className="bg-amber-600 text-white text-xs px-4 py-1.5 flex items-center justify-center gap-2 shrink-0">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>
          Mode hors ligne — accès local actif
          {syncPendingCount > 0
            ? ` · ${syncPendingCount} élément${syncPendingCount > 1 ? 's' : ''} en file d’attente`
            : ''}
        </span>
      </div>
    );
  }
  if (isSyncingOffline) {
    return (
      <div className="bg-[#6B2D5C] text-white text-xs px-4 py-1.5 flex items-center justify-center gap-2 shrink-0">
        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
        <span>
          Connexion rétablie — synchronisation de {Math.max(1, syncPendingCount)} élément
          {syncPendingCount > 1 ? 's' : ''}...
        </span>
      </div>
    );
  }
  if (justSyncedNotice) {
    return (
      <div className="bg-emerald-600 text-white text-xs px-4 py-1.5 flex items-center justify-center gap-2 shrink-0">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{justSyncedNotice}</span>
      </div>
    );
  }
  return null;
});

const DesktopNavRail = React.memo(function DesktopNavRail({
  section,
  resolvedTheme,
  profile,
  contactUids,
  profileAnimationsGlobal,
  onSelectSection,
  onToggleTheme,
}: {
  section: AppSection;
  resolvedTheme: 'light' | 'dark';
  profile: UserPublicProfile;
  contactUids: Set<string>;
  profileAnimationsGlobal: boolean;
  onSelectSection: (s: AppSection) => void;
  onToggleTheme: () => void;
}) {
  const { t } = useTranslation();
  const desktopItems: ReadonlyArray<{ id: AppSection; label: string; icon: React.ReactNode }> = [
    { id: 'chats', label: t.nav.chats, icon: <MessageCircle className="w-5 h-5" /> },
    { id: 'contacts', label: t.nav.contacts, icon: <Users className="w-5 h-5" /> },
    { id: 'statuses', label: t.nav.statuses, icon: <Radio className="w-5 h-5" /> },
    { id: 'channels', label: t.nav.channels, icon: <Megaphone className="w-5 h-5" /> },
    { id: 'calls', label: t.nav.calls, icon: <Phone className="w-5 h-5" /> },
    { id: 'lia', label: t.nav.lia, icon: <Bot className="w-5 h-5" /> },
    { id: 'vision', label: t.nav.vision, icon: <ScanEye className="w-5 h-5" /> },
    { id: 'vault', label: t.nav.vault, icon: <Lock className="w-5 h-5" /> },
    { id: 'profile', label: t.nav.profile, icon: <UserIcon className="w-5 h-5" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <aside className="hidden md:flex w-[80px] flex-col items-center justify-between py-3 bg-white/90 dark:bg-[#141218]/90 backdrop-blur-md border-r border-black/6 dark:border-white/8 shrink-0">
      <div className="flex flex-col items-center gap-3 min-h-0 flex-1 w-full">
        <button
          type="button"
          onClick={() => onSelectSection('chats')}
          className="rounded-xl focus:outline-none shrink-0"
          title="PRUNELLE"
        >
          <PrunelleLogo className="w-9 h-9" />
        </button>

        <nav className="flex flex-col items-center gap-1.5 overflow-y-auto overflow-x-hidden w-full px-1.5 py-1">
          {desktopItems.map((item) => {
            const active = normalizeSection(section) === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full min-h-[52px] px-1 py-1 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-colors shrink-0 ${
                  active
                    ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                    : 'text-[#6E6474] dark:text-[#9A91A1] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
                title={item.label}
                aria-label={item.label}
              >
                {item.icon}
                <span className="text-[10px] font-medium leading-tight text-center truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col items-center gap-2.5 pt-2 shrink-0">
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-10 h-10 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center text-[#6E6474] dark:text-[#9A91A1]"
          aria-label="Changer de thème"
          title="Changer de thème"
        >
          {resolvedTheme === 'dark' ? (
            <Sun className="w-4 h-4" />
          ) : (
            <Moon className="w-4 h-4" />
          )}
        </button>
        <button
          type="button"
          onClick={() => onSelectSection('profile')}
          className={`rounded-full p-0.5 transition-all ${
            section === 'profile' ? 'ring-2 ring-[#6B2D5C]' : ''
          }`}
          title={`${profile.displayName} (${t.nav.profile})`}
        >
          <Avatar
            profile={profile}
            name={profile.displayName}
            size="sm"
            viewerUid={profile.uid}
            contactUids={contactUids}
            globalAnimationsEnabled={profileAnimationsGlobal}
          />
        </button>
      </div>
    </aside>
  );
});

const MobileBottomNav = React.memo(function MobileBottomNav({
  section,
  resolvedTheme,
  onSelectSection,
  onToggleTheme,
}: {
  section: AppSection;
  resolvedTheme: 'light' | 'dark';
  onSelectSection: (s: AppSection) => void;
  onToggleTheme: () => void;
}) {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);

  const primaryTabs: ReadonlyArray<{ id: AppSection; label: string; icon: React.ReactNode }> = [
    { id: 'chats', label: t.nav.chats, icon: <MessageCircle className="w-5 h-5" /> },
    { id: 'contacts', label: t.nav.contacts, icon: <Users className="w-5 h-5" /> },
    { id: 'statuses', label: t.nav.statuses, icon: <Radio className="w-5 h-5" /> },
    { id: 'lia', label: t.nav.lia, icon: <Bot className="w-5 h-5" /> },
  ];

  const drawerItems: ReadonlyArray<{ id: AppSection; label: string; icon: React.ReactNode }> = [
    { id: 'channels', label: t.nav.channels, icon: <Megaphone className="w-5 h-5" /> },
    { id: 'calls', label: t.nav.calls, icon: <Phone className="w-5 h-5" /> },
    { id: 'vision', label: t.nav.vision, icon: <ScanEye className="w-5 h-5" /> },
    { id: 'vault', label: t.nav.vault, icon: <Lock className="w-5 h-5" /> },
    { id: 'profile', label: t.nav.profile, icon: <UserIcon className="w-5 h-5" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="w-5 h-5" /> },
  ];

  const normalized = normalizeSection(section);
  const inMore = drawerItems.some((item) => item.id === normalized);

  return (
    <>
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-white dark:bg-[#16141C] border-t border-black/10 dark:border-white/10 p-5 pb-8 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="font-display font-bold text-sm">Navigation PRUNELLE</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="w-9 h-9 rounded-xl bg-[#FAF9FA] dark:bg-[#1E1B26] border border-black/10 dark:border-white/10 flex items-center justify-center"
                  aria-label="Changer de thème"
                >
                  {resolvedTheme === 'dark' ? (
                    <Sun className="w-4 h-4" />
                  ) : (
                    <Moon className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  className="w-9 h-9 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {drawerItems.map((item) => {
                const active = normalized === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectSection(item.id);
                      setMoreOpen(false);
                    }}
                    className={`min-h-[68px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1.5 transition-colors ${
                      active
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/8 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] text-[#4C4452] dark:text-[#CFC6D6]'
                    }`}
                  >
                    {item.icon}
                    <span className="text-[11px] font-medium truncate max-w-full">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-[#141218]/95 backdrop-blur-md border-t border-black/6 dark:border-white/8 grid grid-cols-5 items-center">
        {primaryTabs.map((item) => {
          const active = normalized === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onSelectSection(item.id);
              }}
              className={`h-full flex flex-col items-center justify-center gap-0.5 ${
                active
                  ? 'text-[#6B2D5C] dark:text-[#DFB5D5]'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              {item.icon}
              <span className="text-[10px] font-medium tracking-tight truncate max-w-[68px]">
                {item.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          className={`h-full flex flex-col items-center justify-center gap-0.5 ${
            moreOpen || inMore
              ? 'text-[#6B2D5C] dark:text-[#DFB5D5]'
              : 'text-[#6E6474] dark:text-[#9A91A1]'
          }`}
          aria-label={t.nav.more}
        >
          <MoreHorizontal className="w-5 h-5" />
          <span className="text-[10px] font-medium tracking-tight">{t.nav.more}</span>
        </button>
      </nav>
    </>
  );
});

const EmptyChatPlaceholder = React.memo(function EmptyChatPlaceholder({
  onNewChat,
  onOpenLia,
}: {
  onNewChat: () => void;
  onOpenLia: () => void;
}) {
  return (
    <div className="h-full flex items-center justify-center bg-[#F5F3F6] dark:bg-[#121016] p-8">
      <div className="max-w-sm text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-[#EFE6ED] dark:bg-[#2B1E2A] mx-auto flex items-center justify-center">
          <PrunelleLogo className="w-9 h-9" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-xl font-bold">Bienvenue sur PRUNELLE</h2>
          <p className="text-sm text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
            Sélectionnez une discussion à gauche, démarrez un échange chiffré ou sollicitez LIA PRUNELLE.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={onNewChat}
            className="min-h-[42px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium"
          >
            Nouvelle discussion
          </button>
          <button
            type="button"
            onClick={onOpenLia}
            className="min-h-[42px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
          >
            Ouvrir LIA PRUNELLE
          </button>
        </div>
      </div>
    </div>
  );
});

function PrunelleShell() {
  const {
    firebaseUser,
    authLoading,
    hasRestoredSession,
    restoredUid,
    isVerified,
    profile,
    profileLoading,
    needsOnboarding,
    isBirthdayToday,
    updatePrivacyAndAppearance,
  } = useAuth();
  const {
    resolvedTheme,
    setTheme,
    defaultWallpaper,
    appBackgroundWallpaper,
    profileAnimationsGlobal,
    wallpaperQuality,
    customMediaRevision,
  } = useTheme();

  const liveUid = firebaseUser && isVerified ? firebaseUser.uid : null;
  const displayUid = profile?.uid || liveUid || restoredUid || null;

  const [bootStage, setBootStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    if (!displayUid) {
      setBootStage(0);
      setSection('chats');
      setActiveConversationId(null);
      setViewedProfile(null);
      setShowNewChat(false);
      setShowScheduledModal(false);
      return;
    }
    const t1 = window.setTimeout(() => setBootStage((s) => (s < 1 ? 1 : s)), 150);
    const t2 = window.setTimeout(() => setBootStage(2), 800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [displayUid]);

  const initialLink = useMemo(() => readInitialDeepLink(), []);
  const [section, setSection] = useState<AppSection>(initialLink.section);
  const [settingsSubSection, setSettingsSubSection] = useState<SettingsSubSection>('hub');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [savedContacts, setSavedContacts] = useState<SavedContactItem[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    initialLink.targetId
  );
  const [usersMap, setUsersMap] = useState<Record<string, UserPublicProfile>>({});
  const [userStickers, setUserStickers] = useState<UserSticker[]>([]);
  const [animatedEmojis, setAnimatedEmojis] = useState<AnimatedEmojiItem[]>([]);
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessageItem[]>([]);
  const [showScheduledModal, setShowScheduledModal] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [viewedProfile, setViewedProfile] = useState<UserPublicProfile | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncPendingCount, setSyncPendingCount] = useState(() => getPendingSyncCount());
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [justSyncedNotice, setJustSyncedNotice] = useState<string | null>(null);

  const birthdayGreetedRef = useRef<string | null>(null);
  const conversationsRef = useRef<Conversation[]>(conversations);
  conversationsRef.current = conversations;
  const profileRef = useRef<UserPublicProfile | null>(profile);
  profileRef.current = profile;
  const scheduledMessagesRef = useRef<ScheduledMessageItem[]>(scheduledMessages);
  scheduledMessagesRef.current = scheduledMessages;
  const contactUidsSignatureRef = useRef<string>('');
  const contactUidsSetRef = useRef<Set<string>>(new Set());
  const blockedUidsSignatureRef = useRef<string>('');
  const blockedUidsSetRef = useRef<Set<string>>(new Set());

  const selectSection = useCallback((next: AppSection) => {
    const normalized = normalizeSection(next);
    if (normalized !== 'settings') {
      setSettingsSubSection('hub');
    }
    setSection(normalized);
  }, []);

  const handleNotificationNavigate = useCallback((target: NotificationNavigateTarget) => {
    const normalized = normalizeSection(target.section);
    setSection(normalized);
    if (normalized === 'chats' && target.targetId) {
      setActiveConversationId(target.targetId);
    }
  }, []);

  const {
    permission,
    fcmEnabled,
    swReady,
    activeBanner,
    requestNotifications,
    markNotificationRead,
    dismissBanner,
    notifyUser,
  } = useNotifications(
    liveUid || undefined,
    activeConversationId,
    handleNotificationNavigate,
    Boolean(profile?.hideNotifPreview),
    bootStage >= 1 && Boolean(liveUid)
  );

  const onIncomingCallNotify = useCallback(
    (incoming: { id: string; callType: 'audio' | 'video'; callerName: string; callerPhotoURL?: string }) => {
      notifyUser(
        `Appel ${incoming.callType === 'video' ? 'vidéo' : 'audio'} PRUNELLE`,
        `${incoming.callerName} vous appelle...`,
        {
          tag: `call_${incoming.id}`,
          icon: incoming.callerPhotoURL,
          type: 'incoming_call',
          section: 'calls',
          targetId: incoming.id,
        }
      );
    },
    [notifyUser]
  );

  const blockedUids = useMemo(() => {
    const nextIds = Array.from(
      new Set(blockedUsers.map((b) => b.id).filter(Boolean))
    ).sort();
    const sig = nextIds.join(',');
    if (sig !== blockedUidsSignatureRef.current) {
      blockedUidsSignatureRef.current = sig;
      blockedUidsSetRef.current = new Set(nextIds);
    }
    return blockedUidsSetRef.current;
  }, [blockedUsers]);

  const savedContactUids = useMemo(
    () => new Set(savedContacts.map((c) => c.contactUid || c.id).filter(Boolean)),
    [savedContacts]
  );

  const webrtc = useWebRTC(
    liveUid && profile ? profile : null,
    onIncomingCallNotify,
    bootStage >= 1 && Boolean(liveUid && profile),
    blockedUids
  );
  const {
    favoriteIds,
    autoFavoriteIds,
    interactionCounts,
    toggleFavorite,
    dismissAutoFavorite,
    recordInteraction,
  } = useFavoriteConversations(liveUid || undefined, conversations);

  // Global runtime resilience: catch unhandled async rejections & transient network noise cleanly
  useEffect(() => {
    const isViteHmrSocketNoise = (reason: unknown): boolean => {
      if (!reason) return false;
      const msg =
        reason instanceof Error
          ? `${reason.message}\n${reason.stack || ''}`
          : String(reason);
      const lower = msg.toLowerCase();
      return (
        lower.includes('websocket closed without opened') ||
        (lower.includes('/@vite/client') && lower.includes('websocket'))
      );
    };

    const onUnhandledRejection = (ev: PromiseRejectionEvent) => {
      if (isViteHmrSocketNoise(ev.reason)) {
        ev.preventDefault();
        return;
      }
      if (isOfflineFirestoreError(ev.reason)) {
        ev.preventDefault();
        if (navigator.onLine) {
          void recoverFirestoreNetwork(false);
        }
        return;
      }
      console.warn('[Prunelle] Promesse non gérée interceptée :', ev.reason);
    };

    const onWindowError = (ev: ErrorEvent) => {
      if (isViteHmrSocketNoise(ev.error || ev.message)) {
        ev.preventDefault();
        return;
      }
      if (ev.error && isOfflineFirestoreError(ev.error)) {
        ev.preventDefault();
        if (navigator.onLine) {
          void recoverFirestoreNetwork(false);
        }
      }
    };

    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('error', onWindowError);
    return () => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('error', onWindowError);
    };
  }, []);

  // Track online/offline state, resume foreground sockets, & auto-flush outbox + queued mutations
  useEffect(() => {
    const uid = profile?.uid;
    const refreshCounts = () => {
      setSyncPendingCount(getPendingSyncCount(uid));
    };
    refreshCounts();

    const triggerSync = async (forceImmediate = false) => {
      if (!uid || !navigator.onLine) return;
      const before = getPendingSyncCount(uid);
      if (before === 0) return;
      setIsSyncingOffline(true);
      try {
        const { messagesSynced, mutationsSynced } = await flushAllOfflineSync(uid, forceImmediate);
        const total = messagesSynced + mutationsSynced;
        if (total > 0) {
          setJustSyncedNotice(
            `${total} élément${total > 1 ? 's' : ''} synchronisé${total > 1 ? 's' : ''} automatiquement.`
          );
          window.setTimeout(() => setJustSyncedNotice(null), 3500);
        }
      } finally {
        setIsSyncingOffline(false);
        refreshCounts();
      }
    };

    const onOnline = () => {
      setIsOnline(true);
      if (uid) realtimeBus.ensureConnected(uid);
      void recoverFirestoreNetwork(true).then(() => triggerSync(true));
    };
    const onOffline = () => {
      setIsOnline(false);
      refreshCounts();
    };
    const onSyncStatus = (ev: Event) => {
      const custom = ev as CustomEvent<SyncStatusDetail>;
      if (custom.detail) {
        setSyncPendingCount(getPendingSyncCount(uid));
        setIsSyncingOffline(custom.detail.syncing);
      } else {
        refreshCounts();
      }
    };
    const onVisibilityOrPageShow = () => {
      if (!document.hidden && navigator.onLine) {
        if (uid) realtimeBus.ensureConnected(uid);
        void triggerSync(true);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pageshow', onVisibilityOrPageShow);
    window.addEventListener('prunelle:outbox-updated', refreshCounts);
    window.addEventListener('prunelle:sync-status', onSyncStatus);
    document.addEventListener('visibilitychange', onVisibilityOrPageShow);

    if (navigator.onLine && uid) {
      void triggerSync(true);
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pageshow', onVisibilityOrPageShow);
      window.removeEventListener('prunelle:outbox-updated', refreshCounts);
      window.removeEventListener('prunelle:sync-status', onSyncStatus);
      document.removeEventListener('visibilitychange', onVisibilityOrPageShow);
    };
  }, [profile?.uid]);

  // Idle precaching of built-in wallpapers & LIA avatar so they render instantly offline
  useEffect(() => {
    if (!profile?.uid || !isOnline) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;
    let timerId: number | null = null;

    const run = () => {
      void precacheWallpaperAssets();
    };
    if (w.requestIdleCallback) {
      idleId = w.requestIdleCallback(run, { timeout: 3000 });
    } else {
      timerId = window.setTimeout(run, 1800);
    }
    return () => {
      if (idleId !== null && w.cancelIdleCallback) w.cancelIdleCallback(idleId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [profile?.uid, isOnline]);

  // Optimistically sync conversation style updates into state + SWR cache offline
  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) return;
    const onConvStyle = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          conversationId: string;
          updates: { wallpaper?: string; accentColor?: string };
        }>
      ).detail;
      if (!detail?.conversationId) return;
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === detail.conversationId
            ? { ...c, ...detail.updates, updatedAt: new Date() }
            : c
        );
        writeSwrCache(`prunelle_cached_convs_${uid}`, next.slice(0, 40));
        return next;
      });
    };
    window.addEventListener('prunelle:conv-style-updated', onConvStyle);
    return () => window.removeEventListener('prunelle:conv-style-updated', onConvStyle);
  }, [profile?.uid]);

  // Stale-While-Revalidate + real-time listener for user's conversations
  useEffect(() => {
    if (!displayUid) {
      setConversations([]);
      return;
    }
    const cacheKey = `prunelle_cached_convs_${displayUid}`;
    const swPath = `/_swr/conversations/${displayUid}`;
    const swr = readSwrCache<Conversation[]>(cacheKey, 25_000);
    if (swr?.data && Array.isArray(swr.data) && swr.data.length > 0) {
      setConversations(swr.data);
    } else {
      void readSwrSnapshotFromServiceWorker<Conversation[]>(swPath, 25_000).then((swHit) => {
        if (swHit?.data && Array.isArray(swHit.data) && swHit.data.length > 0) {
          setConversations(swHit.data);
          writeSwrCache(cacheKey, swHit.data);
        }
      });
    }

    if (!liveUid) return;

    const q = query(
      collection(db, 'conversations'),
      where('participantIds', 'array-contains', liveUid),
      orderBy('updatedAt', 'desc'),
      limit(60)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Conversation);
        setConversations(list);
        const trimmed = list.slice(0, 40);
        writeSwrCache(cacheKey, trimmed);
        void syncSwrSnapshotToServiceWorker(swPath, trimmed);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'conversations');
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid]);

  // Stale-While-Revalidate + real-time listener for discoverable user profiles
  useEffect(() => {
    if (!displayUid) return;
    const cacheKey = `prunelle_cached_users_${displayUid}`;
    const swPath = `/_swr/profiles/${displayUid}`;
    const swr = readSwrCache<Record<string, UserPublicProfile>>(cacheKey, 45_000);
    if (swr?.data && typeof swr.data === 'object') {
      setUsersMap(swr.data);
    } else {
      void readSwrSnapshotFromServiceWorker<Record<string, UserPublicProfile>>(swPath, 45_000).then(
        (swHit) => {
          if (swHit?.data && typeof swHit.data === 'object') {
            setUsersMap(swHit.data);
            writeSwrCache(cacheKey, swHit.data);
          }
        }
      );
    }

    if (!liveUid) return;

    const q = query(
      collection(db, 'users'),
      where('isDiscoverable', '==', true),
      limit(100)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const map: Record<string, UserPublicProfile> = {};
        snap.docs.forEach((d) => {
          const u = d.data() as UserPublicProfile;
          map[u.uid] = u;
        });
        setUsersMap(map);
        writeSwrCache(cacheKey, map);
        void syncSwrSnapshotToServiceWorker(swPath, map);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'users');
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid]);

  // Listen to user's custom stickers (deferred to bootStage >= 2, with offline SWR cache)
  useEffect(() => {
    if (!displayUid) return;
    const stickerCacheKey = `prunelle_cached_stickers_${displayUid}`;
    const swr = readSwrCache<UserSticker[]>(stickerCacheKey, 60_000);
    if (swr?.data && Array.isArray(swr.data)) {
      setUserStickers(swr.data);
    }
    if (!liveUid || bootStage < 2) return;

    const q = query(
      collection(db, 'users', liveUid, 'stickers'),
      where('ownerId', '==', liveUid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as UserSticker);
        setUserStickers(list);
        writeSwrCache(stickerCacheKey, list);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${liveUid}/stickers`);
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid, bootStage]);

  // Listen to saved phone/directory contacts in users/{uid}/contacts
  useEffect(() => {
    if (!displayUid) {
      setSavedContacts([]);
      return;
    }
    const cacheKey = `prunelle_cached_contacts_${displayUid}`;
    const swr = readSwrCache<SavedContactItem[]>(cacheKey, 60_000);
    if (swr?.data && Array.isArray(swr.data)) {
      setSavedContacts(swr.data);
    }
    if (!liveUid) return;

    const q = query(
      collection(db, 'users', liveUid, 'contacts'),
      where('ownerId', '==', liveUid),
      limit(150)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as SavedContactItem;
          return {
            ...data,
            contactUid: data.contactUid || d.id,
          };
        });
        setSavedContacts(list);
        writeSwrCache(cacheKey, list);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${liveUid}/contacts`);
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid]);

  // Listen to blocked users in users/{uid}/blocked
  useEffect(() => {
    if (!displayUid) {
      setBlockedUsers([]);
      return;
    }
    const cacheKey = `prunelle_cached_blocked_${displayUid}`;
    const swr = readSwrCache<BlockedUserItem[]>(cacheKey, 60_000);
    if (swr?.data && Array.isArray(swr.data)) {
      setBlockedUsers(swr.data);
    }
    if (!liveUid) return;

    const q = query(
      collection(db, 'users', liveUid, 'blocked'),
      where('ownerId', '==', liveUid),
      limit(150)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as BlockedUserItem);
        setBlockedUsers(list);
        writeSwrCache(cacheKey, list);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${liveUid}/blocked`);
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid]);

  // Listen to public & user-created animated emojis (deferred to bootStage >= 2)
  useEffect(() => {
    if (!displayUid) {
      setAnimatedEmojis([]);
      return;
    }
    const emojisCacheKey = `prunelle_cached_anim_emojis_${displayUid}`;
    const swr = readSwrCache<AnimatedEmojiItem[]>(emojisCacheKey, 60_000);
    if (swr?.data && Array.isArray(swr.data)) {
      setAnimatedEmojis(swr.data);
    }
    if (!liveUid || bootStage < 2) return;

    const q = query(
      collection(db, 'animatedEmojis'),
      where('isPublic', '==', true),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AnimatedEmojiItem);
        setAnimatedEmojis(list);
        writeSwrCache(emojisCacheKey, list);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'animatedEmojis');
        }
      }
    );
    return () => unsub();
  }, [displayUid, liveUid, bootStage]);

  // Automatic Daily Birthday Greeting from LIA PRUNELLE (once per YYYY-MM-DD)
  useEffect(() => {
    if (!profile || !isBirthdayToday) return;
    const now = new Date();
    const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(now.getDate()).padStart(2, '0')}`;

    if (
      profile.lastBirthdayGreetedDate === todayYmd ||
      birthdayGreetedRef.current === `${profile.uid}:${todayYmd}`
    ) {
      return;
    }

    birthdayGreetedRef.current = `${profile.uid}:${todayYmd}`;
    const msgId = generateSafeId('liab');
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', profile.uid, 'liaMessages', msgId), {
      id: msgId,
      ownerId: profile.uid,
      role: 'assistant',
      text: `Joyeux anniversaire ${profile.displayName} ! 🎉✨ Toute l'équipe PRUNELLE et moi-même vous souhaitons une année rayonnante, inspirante et pleine de beaux projets. Profitez bien de cette journée spéciale !`,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', profile.uid), {
      lastBirthdayGreetedDate: todayYmd,
      updatedAt: serverTimestamp(),
    });
    batch
      .commit()
      .then(() => {
        const firstName =
          (profile.displayName || '').trim().split(/\s+/)[0] || profile.displayName;
        void emitNotificationToUser({
          recipientId: profile.uid,
          senderId: profile.uid,
          senderName: 'PRUNELLE',
          ...(profile.photoURL ? { senderPhotoURL: profile.photoURL } : {}),
          type: 'birthday',
          title: `Joyeux anniversaire, ${firstName} !`,
          body: 'LIA PRUNELLE vous a préparé une attention spéciale aujourd’hui.',
          targetSection: 'lia',
          dedupeKey: `bday_${profile.uid}_${todayYmd}`,
        });
      })
      .catch(() => {
        birthdayGreetedRef.current = null;
      });
  }, [
    profile?.uid,
    profile?.displayName,
    profile?.photoURL,
    profile?.lastBirthdayGreetedDate,
    isBirthdayToday,
  ]);

  // Live Firestore listener for user's scheduled messages
  useEffect(() => {
    if (!liveUid) {
      setScheduledMessages([]);
      return;
    }
    const q = query(
      collection(db, 'users', liveUid, 'scheduledMessages'),
      where('ownerId', '==', liveUid),
      orderBy('scheduledFor', 'asc'),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setScheduledMessages(snap.docs.map((d) => d.data() as ScheduledMessageItem));
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${liveUid}/scheduledMessages`);
        }
      }
    );
    return () => unsub();
  }, [liveUid]);

  const pendingScheduledCount = useMemo(
    () => scheduledMessages.filter((m) => m.status === 'pending').length,
    [scheduledMessages]
  );

  const pendingScheduledByConv = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of scheduledMessages) {
      if (m.status === 'pending') {
        counts[m.conversationId] = (counts[m.conversationId] || 0) + 1;
      }
    }
    return counts;
  }, [scheduledMessages]);

  // Scheduled messages automatic dispatcher: Firestore state + server WS push + due reconciliation
  useEffect(() => {
    const uid = liveUid;
    const senderName = profile?.displayName;
    const senderPhotoURL = profile?.photoURL;
    if (!uid || !senderName) return;

    const dispatchLocalDue = async () => {
      if (!navigator.onLine) return;
      const nowMs = Date.now();
      for (const item of scheduledMessagesRef.current) {
        if (item.status !== 'pending') continue;
        const schedDate = parseDateLike(item.scheduledAtIso || item.scheduledFor);
        if (!schedDate || schedDate.getTime() > nowMs) continue;
        try {
          await dispatchDueScheduledMessage({
            uid,
            senderName,
            senderPhotoURL,
            item,
          });
        } catch {
          // Retry on next tick
        }
      }
    };

    const reconcileServerDue = async () => {
      if (!navigator.onLine || bootStage < 2) return;
      try {
        const res = await authFetch('/api/scheduled-messages?dueOnly=true');
        if (!res.ok) return;
        const data = (await res.json()) as {
          items?: Array<{
            id: string;
            conversationId: string;
            participantIds: string[];
            text: string;
            encrypted?: boolean;
            iv?: string;
            deliveredMessageId?: string;
            status?: string;
          }>;
        };
        if (!Array.isArray(data.items) || data.items.length === 0) return;
        for (const srvItem of data.items) {
          await dispatchDueScheduledMessage({
            uid,
            senderName,
            senderPhotoURL,
            item: srvItem,
          }).catch(() => {});
        }
      } catch {
        // Ignore transient offline error
      }
    };

    const unsubWsDispatch = realtimeBus.onScheduledDispatch((ev) => {
      if (!ev?.item || ev.item.ownerId !== uid) return;
      void dispatchDueScheduledMessage({
        uid,
        senderName,
        senderPhotoURL,
        item: ev.item,
      }).catch(() => {});
    });

    void dispatchLocalDue();
    if (bootStage >= 2) void reconcileServerDue();

    const timer =
      pendingScheduledCount > 0
        ? window.setInterval(() => {
            void dispatchLocalDue();
          }, 10_000)
        : null;

    const onOnlineOrFocus = () => {
      if (navigator.onLine && !document.hidden) {
        void dispatchLocalDue();
        void reconcileServerDue();
      }
    };
    window.addEventListener('online', onOnlineOrFocus);
    document.addEventListener('visibilitychange', onOnlineOrFocus);
    return () => {
      unsubWsDispatch();
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener('online', onOnlineOrFocus);
      document.removeEventListener('visibilitychange', onOnlineOrFocus);
    };
  }, [liveUid, profile?.displayName, profile?.photoURL, bootStage, pendingScheduledCount]);

  const sendMessageToConversation = useCallback(
    async (conversationId: string, text: string, imageUrl?: string) => {
      const currentProf = profileRef.current;
      if (!currentProf) return;
      const targetConv = conversationsRef.current.find((c) => c.id === conversationId);
      if (!targetConv) return;

      const localId = generateSafeId('outbox');
      const msgId = deriveDeterministicMessageId(localId);

      const queueFallback = (initialRetryCount = 0) => {
        enqueueOutboxMessage({
          localId,
          conversationId,
          participantIds: targetConv.participantIds,
          senderId: currentProf.uid,
          senderName: currentProf.displayName,
          senderPhotoURL: currentProf.photoURL,
          type: imageUrl ? 'image' : 'text',
          text: text.slice(0, 4000),
          mediaUrl: imageUrl,
          queuedAt: Date.now(),
          retryCount: initialRetryCount,
          status: 'pending',
        });
        setSection('chats');
        setActiveConversationId(conversationId);
      };

      if (!navigator.onLine) {
        queueFallback(0);
        return;
      }

      const batch = writeBatch(db);
      const msgPayload: Record<string, unknown> = {
        id: msgId,
        conversationId,
        participantIds: targetConv.participantIds,
        senderId: currentProf.uid,
        senderName: currentProf.displayName.slice(0, 80),
        type: imageUrl ? 'image' : 'text',
        text: text.slice(0, 4000),
        reactions: {},
        deliveredTo: [currentProf.uid],
        readBy: [currentProf.uid],
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentProf.photoURL) msgPayload.senderPhotoURL = currentProf.photoURL;
      if (imageUrl) msgPayload.mediaUrl = imageUrl;

      batch.set(doc(db, 'conversations', conversationId, 'messages', msgId), msgPayload);
      batch.update(doc(db, 'conversations', conversationId), {
        lastMessageText: text.slice(0, 300),
        lastMessageType: imageUrl ? 'image' : 'text',
        lastMessageSenderId: currentProf.uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
        recordInteraction(conversationId, 2);
        setSection('chats');
        setActiveConversationId(conversationId);
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          queueFallback(1);
          recordInteraction(conversationId, 2);
          return;
        }
        throw err;
      }
    },
    [recordInteraction]
  );

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId]
  );

  const devicePerf = useMemo(() => getDevicePerfProfile(), []);
  const effectiveWallpaperQuality: WallpaperQualityMode =
    wallpaperQuality === 'auto'
      ? devicePerf.recommendedWallpaperQuality
      : wallpaperQuality;

  useEffect(() => {
    if (profile?.uid && section === 'chats' && activeConversationId) {
      markConversationRead(profile.uid, activeConversationId);
    }
  }, [profile?.uid, section, activeConversationId]);

  const groupConversations = useMemo(
    () => conversations.filter((c) => c.type === 'group'),
    [conversations]
  );

  // Preserve exact Set identity unless participant or saved contact UIDs actually change
  const contactUids = useMemo(() => {
    const uid = profile?.uid;
    if (!uid) {
      contactUidsSignatureRef.current = '';
      if (contactUidsSetRef.current.size > 0) {
        contactUidsSetRef.current = new Set();
      }
      return contactUidsSetRef.current;
    }
    const nextIds = Array.from(
      new Set([
        ...conversations.flatMap((c) => c.participantIds).filter((id) => id !== uid),
        ...savedContacts.map((c) => c.contactUid || c.id).filter((id) => Boolean(id) && id !== uid),
      ])
    ).sort();
    const signature = nextIds.join(',');
    if (signature !== contactUidsSignatureRef.current) {
      contactUidsSignatureRef.current = signature;
      contactUidsSetRef.current = new Set(nextIds);
    }
    return contactUidsSetRef.current;
  }, [conversations, savedContacts, profile?.uid]);

  const handleSelectConversation = useCallback(
    (conv: Conversation) => {
      setActiveConversationId(conv.id);
      recordInteraction(conv.id, 1, { oncePerSession: true });
    },
    [recordInteraction]
  );

  const handleSelectConversationFromModal = useCallback(
    (conv: Conversation) => {
      setSection('chats');
      setActiveConversationId(conv.id);
      recordInteraction(conv.id, 1, { oncePerSession: true });
    },
    [recordInteraction]
  );

  const handleOpenNewChat = useCallback(() => {
    setShowNewChat(true);
  }, []);

  const handleCloseNewChat = useCallback(() => {
    setShowNewChat(false);
  }, []);

  const handleOpenLia = useCallback(() => {
    setSection('lia');
  }, []);

  const handleOpenSettings = useCallback(() => {
    setSettingsSubSection('hub');
    setSection('settings');
  }, []);

  const handleNavigateToPhoneSettings = useCallback(() => {
    setSettingsSubSection('compte');
    setSection('settings');
  }, []);

  const handleNavigateToLiaOfflineSettings = useCallback(() => {
    setSettingsSubSection('lia_offline');
    setSection('settings');
  }, []);

  const handleViewProfile = useCallback((u: UserPublicProfile) => {
    setViewedProfile(u);
  }, []);

  const handleCloseProfileModal = useCallback(() => {
    setViewedProfile(null);
  }, []);

  const handleViewSelfProfile = useCallback(() => {
    if (profileRef.current) {
      setViewedProfile(profileRef.current);
    }
  }, []);

  const handleToggleTheme = useCallback(() => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    void updatePrivacyAndAppearance({ themePreference: nextTheme });
  }, [resolvedTheme, setTheme, updatePrivacyAndAppearance]);

  const handleBackMobile = useCallback(() => {
    setActiveConversationId(null);
  }, []);

  const handleBannerClick = useCallback(
    (banner: AppNotificationItem) => {
      void markNotificationRead(banner.id);
      dismissBanner();
      if (banner.targetSection) {
        setSection(banner.targetSection);
      }
      if (banner.targetSection === 'chats' && banner.targetId) {
        setActiveConversationId(banner.targetId);
      }
    },
    [markNotificationRead, dismissBanner]
  );

  const handleBannerDismiss = useCallback(
    (bannerId: string) => {
      void markNotificationRead(bannerId);
      dismissBanner();
    },
    [markNotificationRead, dismissBanner]
  );

  const handleStartChatCall = useCallback(
    (
      callType: 'audio' | 'video',
      peer: { uid: string; name: string; photoURL?: string }
    ) => {
      if (!activeConversationId) return;
      recordInteraction(activeConversationId, 3);
      void webrtc.startCall({
        conversationId: activeConversationId,
        calleeId: peer.uid,
        calleeName: peer.name,
        calleePhotoURL: peer.photoURL,
        callType,
      });
    },
    [activeConversationId, recordInteraction, webrtc.startCall]
  );

  const handleStartCallsViewCall = useCallback(
    (
      callType: 'audio' | 'video',
      peer: { uid: string; name: string; photoURL?: string; conversationId?: string }
    ) =>
      webrtc.startCall({
        conversationId: peer.conversationId || generateSafeId('conv'),
        calleeId: peer.uid,
        calleeName: peer.name,
        calleePhotoURL: peer.photoURL,
        callType,
      }),
    [webrtc.startCall]
  );

  const handleStartProfileCall = useCallback(
    (callType: 'audio' | 'video', user: UserPublicProfile) =>
      webrtc.startCall({
        conversationId: generateSafeId('conv'),
        calleeId: user.uid,
        calleeName: user.displayName,
        calleePhotoURL: user.photoURL,
        callType,
      }),
    [webrtc.startCall]
  );

  const handleStartContactsCall = useCallback(
    (targetUser: UserPublicProfile, mode: CallMode) => {
      void handleStartProfileCall(mode, targetUser);
    },
    [handleStartProfileCall]
  );

  const handleJoinGroupCall = useCallback(
    (gc: GroupCallSession) => {
      void webrtc.joinGroupCall(gc);
    },
    [webrtc.joinGroupCall]
  );

  const handleStartGroupCall = useCallback(
    (conv: Conversation, callType: 'audio' | 'video') => {
      recordInteraction(conv.id, 3);
      void webrtc.startGroupCall({
        conversationId: conv.id,
        title: conv.title || 'Appel de groupe PRUNELLE',
        participantIds: conv.participantIds,
        callType,
      });
    },
    [recordInteraction, webrtc.startGroupCall]
  );

  const handleNewIncomingMessage = useCallback(
    (
      conv: Conversation,
      msg: { id: string; senderName: string; senderPhotoURL?: string; text: string; type: string }
    ) => {
      notifyUser(msg.senderName, msg.text || `[${msg.type}]`, {
        tag: `msg_${msg.id}`,
        icon: msg.senderPhotoURL,
        type: msg.type === 'voice' ? 'voice' : 'message',
        section: 'chats',
        targetId: conv.id,
      });
    },
    [notifyUser]
  );

  const openDirectChatWithUser = useCallback(async (target: UserPublicProfile) => {
    const currentProf = profileRef.current;
    if (!currentProf) return;
    const existing = conversationsRef.current.find(
      (c) =>
        c.type === 'direct' &&
        c.participantIds.length === 2 &&
        c.participantIds.includes(target.uid)
    );
    if (existing) {
      setSection('chats');
      setActiveConversationId(existing.id);
      return;
    }
    if (blockedUids.has(target.uid)) {
      return;
    }
    const convId = generateSafeId('conv');
    const payload = {
      id: convId,
      type: 'direct' as const,
      participantIds: [currentProf.uid, target.uid],
      participantNames: {
        [currentProf.uid]: currentProf.displayName,
        [target.uid]: target.displayName,
      },
      createdBy: currentProf.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', convId), payload);
    await batch.commit();
    setSection('chats');
    setActiveConversationId(convId);
  }, [blockedUids]);

  const canRenderCachedWorkspace = Boolean(hasRestoredSession && profile && !needsOnboarding);

  if (!canRenderCachedWorkspace && (authLoading || profileLoading)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF9FA] dark:bg-[#0E0D11] gap-3">
        <PrunelleLogo className="w-11 h-11" />
        <p className="text-sm font-medium text-[#6E6474] dark:text-[#9A91A1]">
          Chargement de PRUNELLE...
        </p>
      </div>
    );
  }

  if (
    !canRenderCachedWorkspace &&
    (!firebaseUser || !isVerified || needsOnboarding || !profile)
  ) {
    return <AuthScreen />;
  }

  if (!profile) {
    return <AuthScreen />;
  }

  const hideMobileBottomNav = section === 'chats' && Boolean(activeConversation);
  const hasCallOverlay = Boolean(
    webrtc.activeCall || webrtc.incomingCall || webrtc.activeGroupCall || webrtc.callError
  );

  return (
    <div className="relative h-screen w-full flex flex-col bg-[#FAF9FA] dark:bg-[#0E0D11] text-[#171419] dark:text-[#F4F1F6] overflow-hidden">
      {appBackgroundWallpaper && appBackgroundWallpaper !== 'none' && (
        <AppWallpaperLayer
          wallpaperId={appBackgroundWallpaper}
          qualityMode={effectiveWallpaperQuality}
          customMediaRevision={customMediaRevision}
          paused={(section === 'chats' && Boolean(activeConversation)) || hasCallOverlay}
        />
      )}

      {/* Birthday Celebration Stage & Banner when today is the user's birthday */}
      {isBirthdayToday && (
        <ErrorBoundary compact sectionLabel="Anniversaire">
          <Suspense fallback={null}>
            <BirthdayCelebration currentProfile={profile} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Real-time Foreground Notification Banner */}
      {activeBanner && (
        <ForegroundNotificationBanner
          banner={activeBanner}
          onClickBanner={handleBannerClick}
          onDismiss={handleBannerDismiss}
        />
      )}

      {/* Offline / Synchronization Status Bar */}
      <OfflineSyncBanner
        isOnline={isOnline}
        isSyncingOffline={isSyncingOffline}
        syncPendingCount={syncPendingCount}
        justSyncedNotice={justSyncedNotice}
      />

      <div className="relative z-10 flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop Navigation Rail */}
        <DesktopNavRail
          section={section}
          resolvedTheme={resolvedTheme}
          profile={profile}
          contactUids={contactUids}
          profileAnimationsGlobal={profileAnimationsGlobal}
          onSelectSection={selectSection}
          onToggleTheme={handleToggleTheme}
        />

        {/* Main Workspace Content */}
        <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden pb-16 md:pb-0">
          {/* Keep chats pane mounted for 0ms instant switching while pausing its wallpaper offscreen */}
          <div className={section === 'chats' ? 'w-full h-full flex min-w-0' : 'hidden'}>
            {/* Conversations list pane */}
            <div
              className={`${
                activeConversation ? 'hidden md:block' : 'block'
              } w-full md:w-[330px] lg:w-[360px] h-full shrink-0`}
            >
              <ErrorBoundary sectionLabel="Discussions">
                <SidebarList
                  conversations={conversations}
                  activeConversationId={activeConversationId}
                  currentProfile={profile}
                  usersMap={usersMap}
                  contactUids={contactUids}
                  globalAnimationsEnabled={profileAnimationsGlobal}
                  favoriteIds={favoriteIds}
                  autoFavoriteIds={autoFavoriteIds}
                  interactionCounts={interactionCounts}
                  pendingScheduledCount={pendingScheduledCount}
                  onSelectConversation={handleSelectConversation}
                  onNewConversation={handleOpenNewChat}
                  onOpenScheduledMessages={() => setShowScheduledModal(true)}
                  onViewProfile={handleViewProfile}
                  onToggleFavorite={toggleFavorite}
                  onDismissAutoFavorite={dismissAutoFavorite}
                />
              </ErrorBoundary>
            </div>

            {/* Active chat pane */}
            <div
              className={`${
                activeConversation ? 'block' : 'hidden md:block'
              } flex-1 min-w-0 h-full`}
            >
              {activeConversation ? (
                <ErrorBoundary sectionLabel="Fenêtre de discussion">
                  <Suspense fallback={<SectionLoader />}>
                    <ChatWindow
                      conversation={activeConversation}
                      currentProfile={profile}
                      usersMap={usersMap}
                      userStickers={userStickers}
                      customAnimatedEmojis={animatedEmojis}
                      defaultWallpaper={defaultWallpaper}
                      isOnline={isOnline}
                      isSectionActive={section === 'chats' && !hasCallOverlay}
                      contactUids={contactUids}
                      blockedUids={blockedUids}
                      globalAnimationsEnabled={profileAnimationsGlobal}
                      isFavorite={favoriteIds.includes(activeConversation.id)}
                      pendingScheduledCount={pendingScheduledByConv[activeConversation.id] || 0}
                      onBackMobile={handleBackMobile}
                      onViewProfile={handleViewProfile}
                      onStartCall={handleStartChatCall}
                      onStartGroupCall={handleStartGroupCall}
                      onNewIncomingMessage={handleNewIncomingMessage}
                      onToggleFavorite={toggleFavorite}
                      onRecordInteraction={recordInteraction}
                    />
                  </Suspense>
                </ErrorBoundary>
              ) : (
                <EmptyChatPlaceholder
                  onNewChat={handleOpenNewChat}
                  onOpenLia={handleOpenLia}
                />
              )}
            </div>
          </div>

          {section === 'contacts' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Contacts">
                <Suspense fallback={<SectionLoader />}>
                  <ContactsView
                    currentProfile={profile}
                    existingConversations={conversations}
                    savedContacts={savedContacts}
                    blockedUsers={blockedUsers}
                    blockedUids={blockedUids}
                    usersMap={usersMap}
                    globalAnimationsEnabled={profileAnimationsGlobal}
                    onSelectConversation={handleSelectConversationFromModal}
                    onStartCall={handleStartContactsCall}
                    onViewProfile={handleViewProfile}
                    onNavigateToPhoneSettings={handleNavigateToPhoneSettings}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {(section === 'statuses' || section === 'updates') && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Statuts">
                <Suspense fallback={<SectionLoader />}>
                  <StatusesAndChannels
                    lockedView="statuses"
                    currentProfile={profile}
                    conversations={conversations}
                    usersMap={usersMap}
                    contactUids={contactUids}
                    globalAnimationsEnabled={profileAnimationsGlobal}
                    onShareToConversation={sendMessageToConversation}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'channels' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Chaînes">
                <Suspense fallback={<SectionLoader />}>
                  <StatusesAndChannels
                    lockedView="channels"
                    currentProfile={profile}
                    conversations={conversations}
                    usersMap={usersMap}
                    contactUids={contactUids}
                    globalAnimationsEnabled={profileAnimationsGlobal}
                    onShareToConversation={sendMessageToConversation}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'lia' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="LIA PRUNELLE">
                <Suspense fallback={<SectionLoader />}>
                  <LiaAssistant
                    currentProfile={profile}
                    conversations={conversations}
                    onSendDraftToConversation={sendMessageToConversation}
                    onOpenLiaOfflineSettings={handleNavigateToLiaOfflineSettings}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'vision' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Bluw Up">
                <Suspense fallback={<SectionLoader />}>
                  <PrunelleVision
                    currentProfile={profile}
                    conversations={conversations}
                    onShareToConversation={sendMessageToConversation}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'calls' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Appels">
                <Suspense fallback={<SectionLoader />}>
                  <CallsView
                    callHistory={webrtc.callHistory}
                    availableGroupCalls={webrtc.availableGroupCalls}
                    groupConversations={groupConversations}
                    currentProfile={profile}
                    usersMap={usersMap}
                    contactUids={contactUids}
                    globalAnimationsEnabled={profileAnimationsGlobal}
                    onViewProfile={handleViewProfile}
                    onStartCall={handleStartCallsViewCall}
                    onJoinGroupCall={handleJoinGroupCall}
                    onStartGroupCall={handleStartGroupCall}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'vault' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Coffre personnel">
                <Suspense fallback={<SectionLoader />}>
                  <PersonalVault currentProfile={profile} />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'profile' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Profil">
                <Suspense fallback={<SectionLoader />}>
                  <ProfileView onViewSelfProfile={handleViewSelfProfile} />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {section === 'settings' && (
            <div className="w-full h-full">
              <ErrorBoundary sectionLabel="Paramètres">
                <Suspense fallback={<SectionLoader />}>
                  <SettingsView
                    userStickers={userStickers}
                    conversations={conversations}
                    notificationPermission={permission}
                    swReady={swReady}
                    fcmEnabled={fcmEnabled}
                    initialSubSection={settingsSubSection}
                    onSubSectionChange={setSettingsSubSection}
                    onRequestNotifications={requestNotifications}
                    onViewSelfProfile={handleViewSelfProfile}
                    onOpenProfileSection={() => selectSection('profile')}
                    onOpenLiaChat={() => selectSection('lia')}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (< 15% viewport height cap) */}
      {!hideMobileBottomNav && (
        <MobileBottomNav
          section={section}
          resolvedTheme={resolvedTheme}
          onSelectSection={selectSection}
          onToggleTheme={handleToggleTheme}
        />
      )}

      {/* New Conversation / Group Modal */}
      {showNewChat && (
        <Suspense fallback={null}>
          <NewConversationModal
            open={showNewChat}
            onClose={handleCloseNewChat}
            currentProfile={profile}
            existingConversations={conversations}
            savedContacts={savedContacts}
            usersMap={usersMap}
            contactUids={contactUids}
            blockedUids={blockedUids}
            globalAnimationsEnabled={profileAnimationsGlobal}
            onViewProfile={handleViewProfile}
            onSelectConversation={handleSelectConversationFromModal}
          />
        </Suspense>
      )}

      {/* Scheduled Messages Manager Modal */}
      {showScheduledModal && (
        <Suspense fallback={null}>
          <ErrorBoundary compact sectionLabel="Messages programmés">
            <ScheduledMessagesModal
              open={showScheduledModal}
              onClose={() => setShowScheduledModal(false)}
              scheduledItems={scheduledMessages}
              conversations={conversations}
              currentProfile={profile}
              usersMap={usersMap}
              onOpenConversation={(conv) => {
                setSection('chats');
                setActiveConversationId(conv.id);
              }}
            />
          </ErrorBoundary>
        </Suspense>
      )}

      {/* Full Animated User Profile Modal */}
      {viewedProfile && (
        <Suspense fallback={null}>
          <UserProfileModal
            open={Boolean(viewedProfile)}
            onClose={handleCloseProfileModal}
            targetProfile={
              viewedProfile.uid === profile.uid
                ? profile
                : usersMap[viewedProfile.uid] || viewedProfile
            }
            viewerUid={profile.uid}
            contactUids={contactUids}
            savedContactUids={savedContactUids}
            blockedUids={blockedUids}
            globalAnimationsEnabled={profileAnimationsGlobal}
            onStartMessage={openDirectChatWithUser}
            onStartCall={handleStartProfileCall}
            onOpenSettings={handleOpenSettings}
          />
        </Suspense>
      )}

      {/* Active / Incoming WebRTC 1:1 & Group Call Overlay */}
      {hasCallOverlay && (
        <ErrorBoundary sectionLabel="Appel WebRTC">
          <Suspense fallback={null}>
            <CallOverlay
              activeCall={webrtc.activeCall}
              incomingCall={webrtc.incomingCall}
              activeGroupCall={webrtc.activeGroupCall}
              groupRemoteStreams={webrtc.groupRemoteStreams}
              usersMap={usersMap}
              currentUid={profile.uid}
              localStream={webrtc.localStream}
              remoteStream={webrtc.remoteStream}
              micMuted={webrtc.micMuted}
              cameraEnabled={webrtc.cameraEnabled}
              facingMode={webrtc.facingMode}
              noiseReduction={webrtc.noiseReduction}
              videoFilter={webrtc.videoFilter}
              lowBandwidthMode={webrtc.lowBandwidthMode}
              audioOutputs={webrtc.audioOutputs}
              selectedOutputDeviceId={webrtc.selectedOutputDeviceId}
              speakerMode={webrtc.speakerMode}
              callDurationSec={webrtc.callDurationSec}
              callError={webrtc.callError}
              onClearError={webrtc.clearCallError}
              onAccept={webrtc.acceptCall}
              onDecline={webrtc.declineCall}
              onEnd={webrtc.endCall}
              onLeaveGroupCall={webrtc.leaveGroupCall}
              onToggleMic={webrtc.toggleMic}
              onToggleCamera={webrtc.toggleCamera}
              onSwitchCamera={webrtc.switchCamera}
              onToggleNoiseReduction={webrtc.toggleNoiseReduction}
              onSetVideoFilter={webrtc.setVideoFilter}
              onToggleLowBandwidth={webrtc.toggleLowBandwidthMode}
              onSelectAudioOutput={webrtc.setAudioOutputDevice}
              onToggleSpeakerMode={webrtc.toggleSpeakerMode}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary sectionLabel="PRUNELLE">
      <ThemeProvider>
        <AuthProvider>
          <PrunelleShell />
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

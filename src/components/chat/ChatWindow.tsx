import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Cake,
  ChevronDown,
  Clock,
  Fingerprint,
  Image as ImageIcon,
  Lock,
  Mic,
  Palette,
  Paperclip,
  Phone,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Sparkles,
  Square,
  Star,
  Sticker,
  Video,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import {
  db,
  formatTimestamp,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  getLockedConversationIds,
  hasBiometricEnrolled,
  verifyPlatformBiometric,
  verifyUserLockPin,
} from '../../lib/appLock';
import { encryptDirectText } from '../../lib/cryptoE2ee';
import { unblockUser } from '../../lib/phoneUtils';
import { useScreenCaptureDetection } from '../../lib/privacyGuard';
import { compressImageToDataUrl, uploadMediaFile } from '../../lib/mediaUtils';
import {
  deriveDeterministicMessageId,
  enqueueOfflineMutation,
  enqueueOutboxMessage,
  getOutboxMessages,
  removeOutboxMessage,
  resolveOfflineMediaPreviewUrl,
  retryOutboxMessage,
  saveOfflineMediaBlob,
} from '../../lib/offlineQueue';
import {
  getCachedMessages,
  getRecentStickersLocal,
  getStickerPrefsLocal,
  prefetchMediaUrls,
  saveRecentStickersLocal,
  saveStickerPrefsLocal,
  setCachedMessages,
} from '../../lib/mediaCache';
import { emitNotificationToUser } from '../../lib/notifications';
import { markConversationRead } from '../../lib/devicePerf';
import { realtimeBus } from '../../lib/realtimeBus';
import {
  createScheduledMessage,
  getLocalTimezone,
  getPresetLocalDatetime,
  getTimezoneOffsetLabel,
  parseLocalDatetimeToMs,
} from '../../lib/scheduledMessages';
import { useTheme } from '../../contexts/ThemeContext';
import { AnimatedWallpaperCanvas } from '../wallpapers/AnimatedWallpaperCanvas';
import {
  BUILTIN_ANIMATED_EMOJIS,
  buildAnimatedEmojiFromBuiltin,
  encodeAnimatedEmojiMeta,
  type StickerCategory,
} from '../../lib/animatedEmojis';
import type {
  AnimatedEmojiItem,
  ChatAlbum,
  ChatEvent,
  ChatMessage as ChatMessageType,
  ChatPoll,
  Conversation,
  MessageType,
  OutboxMessage,
  UserPublicProfile,
  UserSticker,
} from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';
import { ErrorBoundary, lazyWithRetry } from '../common/ErrorBoundary';
import { AnimatedEmojiRenderer } from '../common/AnimatedEmojiRenderer';
import { ChatMessage } from './ChatMessage';

const WallpaperManager = lazyWithRetry(() =>
  import('../wallpapers/WallpaperManager').then((m) => ({ default: m.WallpaperManager }))
);
const AnimatedEmojiModal = lazyWithRetry(() =>
  import('./AnimatedEmojiModal').then((m) => ({ default: m.AnimatedEmojiModal }))
);
const ChatAiAssistantBar = lazyWithRetry(() =>
  import('./ChatAiAssistantBar').then((m) => ({ default: m.ChatAiAssistantBar }))
);
const ChatSmartToolsModal = lazyWithRetry(() =>
  import('./ChatSmartToolsModal').then((m) => ({ default: m.ChatSmartToolsModal }))
);

const BUILTIN_STICKERS = [
  { id: 'st_hello', label: 'Bonjour', svg: '🌸' },
  { id: 'st_ok', label: 'Parfait', svg: '✨' },
  { id: 'st_love', label: 'Merci', svg: '💜' },
  { id: 'st_coffee', label: 'Pause', svg: '☕' },
  { id: 'st_celebrate', label: 'Fête', svg: '🎉' },
  { id: 'st_work', label: 'En cours', svg: '📌' },
];

const ACCENT_OPTIONS = [
  { id: '#6B2D5C', label: 'Prunelle' },
  { id: '#2563EB', label: 'Cobalt' },
  { id: '#0F766E', label: 'Émeraude' },
  { id: '#B45309', label: 'Ambre' },
  { id: '#334155', label: 'Ardoise' },
];

interface ChatWindowProps {
  conversation: Conversation;
  currentProfile: UserPublicProfile;
  usersMap: Record<string, UserPublicProfile>;
  userStickers: UserSticker[];
  customAnimatedEmojis?: AnimatedEmojiItem[];
  defaultWallpaper: string;
  isOnline: boolean;
  isSectionActive?: boolean;
  contactUids?: Set<string>;
  blockedUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  isFavorite?: boolean;
  pendingScheduledCount?: number;
  onBackMobile?: () => void;
  onViewProfile?: (user: UserPublicProfile) => void;
  onStartCall: (callType: 'audio' | 'video', peer: { uid: string; name: string; photoURL?: string }) => void;
  onStartGroupCall?: (conv: Conversation, callType: 'audio' | 'video') => void;
  onNewIncomingMessage?: (conv: Conversation, msg: ChatMessageType) => void;
  onToggleFavorite?: (conversationId: string) => void;
  onRecordInteraction?: (conversationId: string, weight?: number) => void;
}

function areChatWindowPropsEqual(
  prev: ChatWindowProps,
  next: ChatWindowProps
): boolean {
  if (
    prev.defaultWallpaper !== next.defaultWallpaper ||
    prev.isOnline !== next.isOnline ||
    prev.isSectionActive !== next.isSectionActive ||
    prev.globalAnimationsEnabled !== next.globalAnimationsEnabled ||
    prev.isFavorite !== next.isFavorite ||
    (prev.pendingScheduledCount ?? 0) !== (next.pendingScheduledCount ?? 0) ||
    prev.userStickers.length !== next.userStickers.length ||
    (prev.customAnimatedEmojis?.length ?? 0) !== (next.customAnimatedEmojis?.length ?? 0) ||
    prev.contactUids?.size !== next.contactUids?.size ||
    prev.blockedUids !== next.blockedUids ||
    prev.onBackMobile !== next.onBackMobile ||
    prev.onViewProfile !== next.onViewProfile ||
    prev.onStartCall !== next.onStartCall ||
    prev.onStartGroupCall !== next.onStartGroupCall ||
    prev.onNewIncomingMessage !== next.onNewIncomingMessage ||
    prev.onToggleFavorite !== next.onToggleFavorite ||
    prev.onRecordInteraction !== next.onRecordInteraction
  ) {
    return false;
  }

  const pc = prev.conversation;
  const nc = next.conversation;
  if (
    pc.id !== nc.id ||
    pc.type !== nc.type ||
    pc.title !== nc.title ||
    pc.photoURL !== nc.photoURL ||
    pc.wallpaper !== nc.wallpaper ||
    pc.accentColor !== nc.accentColor ||
    pc.disappearingSeconds !== nc.disappearingSeconds ||
    pc.e2eeEnabled !== nc.e2eeEnabled ||
    (pc.archivedBy?.length ?? 0) !== (nc.archivedBy?.length ?? 0) ||
    (pc.adminIds?.length ?? 0) !== (nc.adminIds?.length ?? 0) ||
    pc.participantIds.length !== nc.participantIds.length ||
    pc.participantIds.join(',') !== nc.participantIds.join(',')
  ) {
    return false;
  }

  const pp = prev.currentProfile;
  const np = next.currentProfile;
  if (
    pp.uid !== np.uid ||
    pp.displayName !== np.displayName ||
    pp.photoURL !== np.photoURL ||
    pp.avatarType !== np.avatarType ||
    pp.animatedAvatarUrl !== np.animatedAvatarUrl ||
    pp.profileEffect !== np.profileEffect ||
    pp.profileColor !== np.profileColor ||
    pp.animationsEnabled !== np.animationsEnabled ||
    pp.animatedProfileVisibility !== np.animatedProfileVisibility ||
    pp.readReceipts !== np.readReceipts
  ) {
    return false;
  }

  // Only compare participant entries inside usersMap so unrelated global presence updates don't re-render this chat
  for (const pid of nc.participantIds) {
    if (pid === np.uid) continue;
    const pu = prev.usersMap[pid];
    const nu = next.usersMap[pid];
    if (
      pu?.displayName !== nu?.displayName ||
      pu?.handle !== nu?.handle ||
      pu?.photoURL !== nu?.photoURL ||
      pu?.online !== nu?.online ||
      pu?.showLastSeen !== nu?.showLastSeen ||
      pu?.showBirthday !== nu?.showBirthday ||
      pu?.birthMonthDay !== nu?.birthMonthDay ||
      pu?.profileEffect !== nu?.profileEffect ||
      pu?.profileColor !== nu?.profileColor ||
      pu?.avatarType !== nu?.avatarType ||
      pu?.animatedAvatarUrl !== nu?.animatedAvatarUrl ||
      pu?.coverUrl !== nu?.coverUrl ||
      pu?.coverPreset !== nu?.coverPreset ||
      pu?.animationsEnabled !== nu?.animationsEnabled ||
      pu?.animatedProfileVisibility !== nu?.animatedProfileVisibility
    ) {
      return false;
    }
  }

  return true;
}

export const ChatWindow = React.memo(function ChatWindow({
  conversation,
  currentProfile,
  usersMap,
  userStickers,
  customAnimatedEmojis = [],
  defaultWallpaper,
  isOnline,
  isSectionActive = true,
  contactUids,
  blockedUids,
  globalAnimationsEnabled = true,
  isFavorite = false,
  pendingScheduledCount = 0,
  onBackMobile,
  onViewProfile,
  onStartCall,
  onStartGroupCall,
  onNewIncomingMessage,
  onToggleFavorite,
  onRecordInteraction,
}: ChatWindowProps) {
  const [messages, setMessages] = useState<ChatMessageType[]>(() =>
    getCachedMessages(conversation.id)
  );
  const [outboxItems, setOutboxItems] = useState<OutboxMessage[]>([]);
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(`prunelle_draft_${conversation.id}`) || '';
    } catch {
      return '';
    }
  });
  const [replyTo, setReplyTo] = useState<ChatMessageType | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageType | null>(null);
  const [activeActionMsgId, setActiveActionMsgId] = useState<string | null>(null);
  const [showStickers, setShowStickers] = useState(false);
  const [stickerDrawerTab, setStickerDrawerTab] = useState<
    'animated' | 'recent' | 'favorites' | 'stickers'
  >('animated');
  const [stickerSearch, setStickerSearch] = useState('');
  const [stickerCategory, setStickerCategory] = useState<StickerCategory | 'lottie'>('all');
  // Récents: instant localStorage access with zero network requests
  const [recentStickerIds, setRecentStickerIds] = useState<string[]>(() =>
    getRecentStickersLocal(currentProfile.uid)
  );
  // Favoris: persisted in Firestore (with instant local SWR fallback)
  const [favoriteStickerIds, setFavoriteStickerIds] = useState<string[]>(
    () => getStickerPrefsLocal(currentProfile.uid).favoriteIds
  );
  const [showEmojiCreator, setShowEmojiCreator] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const [showWallpaperGallery, setShowWallpaperGallery] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const { wallpaperQuality, customMediaRevision } = useTheme();
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Next-gen Chat state: AI bar, Smart Tools, In-chat Search, Polls/Events/Albums, Lock, Capture Banner
  const [showAiBar, setShowAiBar] = useState(false);
  const [showSmartTools, setShowSmartTools] = useState(false);
  const [smartToolsTab, setSmartToolsTab] = useState<'tools' | 'security' | 'schedule'>('tools');
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [pollsMap, setPollsMap] = useState<Record<string, ChatPoll>>({});
  const [eventsMap, setEventsMap] = useState<Record<string, ChatEvent>>({});
  const [albumsMap, setAlbumsMap] = useState<Record<string, ChatAlbum>>({});
  const pollsMapRef = useRef<Record<string, ChatPoll>>({});
  const eventsMapRef = useRef<Record<string, ChatEvent>>({});
  const albumsMapRef = useRef<Record<string, ChatAlbum>>({});
  pollsMapRef.current = pollsMap;
  eventsMapRef.current = eventsMap;
  albumsMapRef.current = albumsMap;
  const [screenCaptureAlert, setScreenCaptureAlert] = useState<string | null>(null);
  const [vaultToast, setVaultToast] = useState<string | null>(null);
  const [lockRevision, setLockRevision] = useState(0);
  const [unlockedForSession, setUnlockedForSession] = useState(false);
  const [unlockPinInput, setUnlockPinInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Quick message scheduling popover state
  const [showSchedulePopover, setShowSchedulePopover] = useState(false);
  const [schedDraftText, setSchedDraftText] = useState('');
  const [schedDatetime, setSchedDatetime] = useState(() => getPresetLocalDatetime('1h'));
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedFeedback, setSchedFeedback] = useState<string | null>(null);
  const [schedError, setSchedError] = useState<string | null>(null);

  const customEmojiMap = useMemo(() => {
    const map: Record<string, AnimatedEmojiItem> = {};
    customAnimatedEmojis.forEach((item) => {
      map[item.id] = item;
    });
    return map;
  }, [customAnimatedEmojis]);

  // Hydrate Recents from localStorage (zero network) & sync Favorites with Firestore
  useEffect(() => {
    setRecentStickerIds(getRecentStickersLocal(currentProfile.uid));
    const localPrefs = getStickerPrefsLocal(currentProfile.uid);
    if (localPrefs.favoriteIds.length > 0) {
      setFavoriteStickerIds(localPrefs.favoriteIds);
    }

    const prefRef = doc(db, 'users', currentProfile.uid, 'stickerPrefs', 'default');
    const unsub = onSnapshot(
      prefRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { favoriteIds?: string[] };
          const nextFavs = Array.isArray(data.favoriteIds) ? data.favoriteIds : [];
          setFavoriteStickerIds(nextFavs);
          saveStickerPrefsLocal(currentProfile.uid, getRecentStickersLocal(currentProfile.uid), nextFavs);
        }
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.GET, `users/${currentProfile.uid}/stickerPrefs/default`);
        }
      }
    );
    return () => unsub();
  }, [currentProfile.uid]);

  // Zero-network localStorage update for Recent stickers
  const recordRecentSticker = useCallback(
    (id: string) => {
      setRecentStickerIds((prev) => {
        const next = [id, ...prev.filter((x) => x !== id)].slice(0, 24);
        saveRecentStickersLocal(currentProfile.uid, next);
        return next;
      });
    },
    [currentProfile.uid]
  );

  // Firestore-backed Favorite stickers toggle (with offline mutation queueing)
  const toggleFavoriteSticker = useCallback(
    async (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      const isFav = favoriteStickerIds.includes(id);
      const nextFavs = isFav
        ? favoriteStickerIds.filter((x) => x !== id)
        : [id, ...favoriteStickerIds].slice(0, 48);
      setFavoriteStickerIds(nextFavs);
      saveStickerPrefsLocal(currentProfile.uid, recentStickerIds, nextFavs);

      if (!navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'sticker_favorites',
          payload: { favoriteIds: nextFavs },
        });
        return;
      }

      try {
        await setDoc(doc(db, 'users', currentProfile.uid, 'stickerPrefs', 'default'), {
          ownerId: currentProfile.uid,
          recentIds: [],
          favoriteIds: nextFavs,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: currentProfile.uid,
            kind: 'sticker_favorites',
            payload: { favoriteIds: nextFavs },
          });
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${currentProfile.uid}/stickerPrefs/default`);
      }
    },
    [currentProfile.uid, favoriteStickerIds, recentStickerIds]
  );

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const [visibleMsgLimit, setVisibleMsgLimit] = useState(50);
  const [olderMessages, setOlderMessages] = useState<ChatMessageType[]>([]);
  const [hasMoreOlderServer, setHasMoreOlderServer] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const oldestSnapshotDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const initialScrollPendingRef = useRef(true);
  const inFlightReceiptsRef = useRef<Set<string>>(new Set());
  const typingTimeoutRef = useRef<number | null>(null);
  const lastSeenMsgIdRef = useRef<string | null>(null);

  const peerId =
    conversation.type === 'direct'
      ? conversation.participantIds.find((id) => id !== currentProfile.uid)
      : undefined;
  const peerProfile = peerId ? usersMap[peerId] : undefined;
  const isPeerBlocked = Boolean(
    conversation.type === 'direct' && peerId && blockedUids?.has(peerId)
  );
  const title =
    conversation.type === 'saved'
      ? conversation.title || 'Messages enregistrés'
      : conversation.type === 'group'
      ? conversation.title || 'Groupe PRUNELLE'
      : peerProfile?.displayName ||
        (peerId ? conversation.participantNames?.[peerId] : '') ||
        'Contact PRUNELLE';

  const todayMd = (() => {
    const d = new Date();
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const isPeerBirthdayToday = Boolean(
    peerProfile?.showBirthday && peerProfile?.birthMonthDay === todayMd
  );

  const activeWallpaperId = conversation.wallpaper || defaultWallpaper || 'default';
  const accentHex = conversation.accentColor || '#6B2D5C';

  const isChatLocked = useMemo(() => {
    void lockRevision;
    return getLockedConversationIds(currentProfile.uid).includes(conversation.id);
  }, [conversation.id, currentProfile.uid, lockRevision]);

  // Reset draft, lock session, message window, search & capture notice when switching conversation
  useEffect(() => {
    setUnlockedForSession(false);
    setUnlockPinInput('');
    setUnlockError(null);
    setScreenCaptureAlert(null);
    setInChatSearchQuery('');
    setShowInChatSearch(false);
    setShowSchedulePopover(false);
    setSchedFeedback(null);
    setSchedError(null);
    setEditingMessage(null);
    setReplyTo(null);
    setVisibleMsgLimit(50);
    setOlderMessages([]);
    setHasMoreOlderServer(false);
    setLoadingOlderMessages(false);
    oldestSnapshotDocRef.current = null;
    isNearBottomRef.current = true;
    initialScrollPendingRef.current = true;
    inFlightReceiptsRef.current.clear();
    try {
      setText(localStorage.getItem(`prunelle_draft_${conversation.id}`) || '');
    } catch {
      setText('');
    }
  }, [conversation.id]);

  // Debounced draft persistence (250ms) + flush on unmount/switch to avoid keystroke blocking
  useEffect(() => {
    if (editingMessage) return;
    const convId = conversation.id;
    const key = `prunelle_draft_${convId}`;
    const value = text;
    const flush = () => {
      try {
        if (value.trim()) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
        window.dispatchEvent(
          new CustomEvent('prunelle:draft-updated', {
            detail: { conversationId: convId, text: value.trim() },
          })
        );
      } catch {
        // Ignore storage error
      }
    };
    const timer = window.setTimeout(flush, 250);
    return () => {
      window.clearTimeout(timer);
      flush();
    };
  }, [conversation.id, editingMessage, text]);

  // Best-effort browser screenshot / capture shortcut detection
  useScreenCaptureDetection({
    enabled: currentProfile.screenshotNotify !== false,
    uid: currentProfile.uid,
    displayName: currentProfile.displayName,
    peerUid: peerProfile?.uid,
    contextLabel: title,
    onDetected: useCallback((reason: string) => {
      setScreenCaptureAlert(
        `${reason} Note : les navigateurs web ne peuvent pas bloquer physiquement les captures système.`
      );
    }, []),
  });

  // Real-time listeners for interactive Polls, Events, and Collaborative Albums
  useEffect(() => {
    const pq = query(
      collection(db, 'conversations', conversation.id, 'polls'),
      where('participantIds', 'array-contains', currentProfile.uid)
    );
    const eq = query(
      collection(db, 'conversations', conversation.id, 'events'),
      where('participantIds', 'array-contains', currentProfile.uid)
    );
    const aq = query(
      collection(db, 'conversations', conversation.id, 'albums'),
      where('participantIds', 'array-contains', currentProfile.uid)
    );
    const u1 = onSnapshot(
      pq,
      (s) => {
        const m: Record<string, ChatPoll> = {};
        s.docs.forEach((d) => {
          const item = d.data() as ChatPoll;
          m[item.id] = item;
        });
        setPollsMap(m);
      },
      () => {}
    );
    const u2 = onSnapshot(
      eq,
      (s) => {
        const m: Record<string, ChatEvent> = {};
        s.docs.forEach((d) => {
          const item = d.data() as ChatEvent;
          m[item.id] = item;
        });
        setEventsMap(m);
      },
      () => {}
    );
    const u3 = onSnapshot(
      aq,
      (s) => {
        const m: Record<string, ChatAlbum> = {};
        s.docs.forEach((d) => {
          const item = d.data() as ChatAlbum;
          m[item.id] = item;
        });
        setAlbumsMap(m);
      },
      () => {}
    );
    return () => {
      u1();
      u2();
      u3();
    };
  }, [conversation.id, currentProfile.uid]);

  // Sync offline outbox items for this conversation in real time
  useEffect(() => {
    const refreshOutbox = () => {
      setOutboxItems(
        getOutboxMessages().filter((m) => m.conversationId === conversation.id)
      );
    };
    refreshOutbox();
    window.addEventListener('online', refreshOutbox);
    window.addEventListener('prunelle:outbox-updated', refreshOutbox);
    return () => {
      window.removeEventListener('online', refreshOutbox);
      window.removeEventListener('prunelle:outbox-updated', refreshOutbox);
    };
  }, [conversation.id, isOnline]);

  // Real-time messages listener backed by instant conversation memory + localStorage cache
  useEffect(() => {
    const cached = getCachedMessages(conversation.id);
    setMessages(cached);
    lastSeenMsgIdRef.current = cached.length > 0 ? cached[cached.length - 1].id : null;

    const LIVE_WINDOW_SIZE = 80;
    const q = query(
      collection(db, 'conversations', conversation.id, 'messages'),
      where('conversationId', '==', conversation.id),
      where('participantIds', 'array-contains', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(LIVE_WINDOW_SIZE)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        // Firestore returns newest first (desc); reverse into chronological ascending order
        const docsDesc = snap.docs;
        if (!oldestSnapshotDocRef.current && docsDesc.length > 0) {
          oldestSnapshotDocRef.current = docsDesc[docsDesc.length - 1];
          setHasMoreOlderServer(docsDesc.length >= LIVE_WINDOW_SIZE);
        }
        const list = docsDesc.map((d) => d.data() as ChatMessageType).reverse();
        setMessages(list);
        setCachedMessages(conversation.id, list);

        prefetchMediaUrls(
          list
            .slice(-15)
            .map((m) => (m.type === 'image' || m.type === 'sticker' ? m.mediaUrl : undefined))
        );

        const latest = list[list.length - 1];
        if (latest && latest.id !== lastSeenMsgIdRef.current) {
          if (lastSeenMsgIdRef.current !== null && latest.senderId !== currentProfile.uid) {
            onNewIncomingMessage?.(conversation, latest);
          }
          lastSeenMsgIdRef.current = latest.id;
        }
        if (typeof document === 'undefined' || !document.hidden) {
          markConversationRead(currentProfile.uid, conversation.id);
        }

        // Batch delivered & read receipts when online (prevents per-message write storm)
        if (navigator.onLine) {
          const receiptBatch = writeBatch(db);
          const queuedIds: string[] = [];
          for (const m of list) {
            if (m.senderId === currentProfile.uid) continue;
            if (inFlightReceiptsRef.current.has(m.id)) continue;
            const needDelivered = !m.deliveredTo.includes(currentProfile.uid);
            const needRead =
              currentProfile.readReceipts !== false && !m.readBy.includes(currentProfile.uid);
            if (needDelivered || needRead) {
              const nextDelivered = needDelivered
                ? [...m.deliveredTo, currentProfile.uid]
                : m.deliveredTo;
              const nextRead = needRead
                ? [...m.readBy, currentProfile.uid]
                : m.readBy;
              receiptBatch.update(doc(db, 'conversations', conversation.id, 'messages', m.id), {
                deliveredTo: nextDelivered,
                readBy: nextRead,
                updatedAt: serverTimestamp(),
              });
              inFlightReceiptsRef.current.add(m.id);
              queuedIds.push(m.id);
              if (queuedIds.length >= 100) break;
            }
          }
          if (queuedIds.length > 0) {
            receiptBatch
              .commit()
              .catch(() => {})
              .finally(() => {
                queuedIds.forEach((id) => inFlightReceiptsRef.current.delete(id));
              });
          }
        }
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `conversations/${conversation.id}/messages`
          );
        }
      }
    );

    return () => unsub();
  }, [conversation.id, currentProfile.uid, currentProfile.readReceipts]);

  useEffect(() => {
    if (initialScrollPendingRef.current) {
      if (messages.length > 0 || outboxItems.length > 0) {
        initialScrollPendingRef.current = false;
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      }
      return;
    }
    if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, outboxItems.length]);

  // Shared multiplexed WebSocket typing indicator & instant room presence
  useEffect(() => {
    if (!isOnline) {
      setTypingUser(null);
      return;
    }
    realtimeBus.ensureConnected(currentProfile.uid);
    const leaveRoom = realtimeBus.joinConversation(conversation.id);
    const unsubTyping = realtimeBus.onTyping((data) => {
      if (data.conversationId === conversation.id && data.uid !== currentProfile.uid) {
        setTypingUser(data.isTyping ? data.displayName || 'Contact' : null);
      }
    });

    return () => {
      unsubTyping();
      leaveRoom();
      setTypingUser(null);
    };
  }, [conversation.id, currentProfile.uid, isOnline]);

  const emitTyping = useCallback(
    (isTyping: boolean) => {
      if (!isOnline) return;
      realtimeBus.sendTyping(
        conversation.id,
        currentProfile.uid,
        currentProfile.displayName,
        isTyping
      );
    },
    [conversation.id, currentProfile.displayName, currentProfile.uid, isOnline]
  );

  const loadOlderMessagesFromServer = useCallback(async () => {
    const cursor = oldestSnapshotDocRef.current;
    if (!cursor || loadingOlderMessages) return;
    setLoadingOlderMessages(true);
    try {
      const PAGE_SIZE = 60;
      const olderQ = query(
        collection(db, 'conversations', conversation.id, 'messages'),
        where('conversationId', '==', conversation.id),
        where('participantIds', 'array-contains', currentProfile.uid),
        orderBy('createdAt', 'desc'),
        startAfter(cursor),
        limit(PAGE_SIZE)
      );
      const snap = await getDocs(olderQ);
      if (snap.docs.length > 0) {
        oldestSnapshotDocRef.current = snap.docs[snap.docs.length - 1];
        const fetchedAsc = snap.docs.map((d) => d.data() as ChatMessageType).reverse();
        setOlderMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...fetchedAsc.filter((m) => !seen.has(m.id)), ...prev];
        });
        setVisibleMsgLimit((prev) => prev + fetchedAsc.length);
      }
      setHasMoreOlderServer(snap.docs.length >= PAGE_SIZE);
    } catch {
      // Non-fatal offline/pagination fallback
    } finally {
      setLoadingOlderMessages(false);
    }
  }, [conversation.id, currentProfile.uid, loadingOlderMessages]);

  const sendMessage = useCallback(
    async (params: {
    type: MessageType;
    text: string;
    mediaUrl?: string;
    mediaName?: string;
    mediaMimeType?: string;
    mediaSize?: number;
    voiceDuration?: number;
    localBlobKey?: string;
  }) => {
    setError(null);
    if (isPeerBlocked) {
      setError('Vous avez bloqué ce contact. Débloquez-le pour lui envoyer un message.');
      return;
    }
    isNearBottomRef.current = true;

    if (editingMessage) {
      const clean = params.text.trim();
      if (!clean) return;
      const targetEditId = editingMessage.id;
      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.id === targetEditId ? { ...m, text: clean, edited: true, updatedAt: new Date() } : m
        );
        setCachedMessages(conversation.id, updated);
        return updated;
      });
      setEditingMessage(null);
      setText('');

      if (!navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'message_edit',
          payload: { conversationId: conversation.id, messageId: targetEditId, text: clean },
        });
        return;
      }
      try {
        await updateDoc(
          doc(db, 'conversations', conversation.id, 'messages', targetEditId),
          {
            text: clean,
            edited: true,
            updatedAt: serverTimestamp(),
          }
        );
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: currentProfile.uid,
            kind: 'message_edit',
            payload: { conversationId: conversation.id, messageId: targetEditId, text: clean },
          });
          return;
        }
        setError(err instanceof Error ? err.message : 'Erreur lors de la modification.');
      }
      return;
    }

    const localId = generateSafeId('outbox');
    const msgId = deriveDeterministicMessageId(localId);

    const enqueueToLocalOutbox = (initialRetryCount = 0) => {
      const queued = enqueueOutboxMessage({
        localId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        senderId: currentProfile.uid,
        senderName: currentProfile.displayName,
        senderPhotoURL: currentProfile.photoURL,
        type: params.type,
        text: params.text,
        mediaUrl: params.mediaUrl,
        mediaName: params.mediaName,
        mediaMimeType: params.mediaMimeType,
        mediaSize: params.mediaSize,
        voiceDuration: params.voiceDuration,
        localBlobKey: params.localBlobKey,
        replyToId: replyTo?.id,
        replyToText: replyTo?.text?.slice(0, 200),
        replyToSenderName: replyTo?.senderName,
        queuedAt: Date.now(),
        retryCount: initialRetryCount,
        status: 'pending',
      });
      setOutboxItems(queued.filter((m) => m.conversationId === conversation.id));
      setText('');
      setReplyTo(null);
      onRecordInteraction?.(conversation.id, 2);
    };

    // If offline, queue into persistent outbox for automatic sync when connection returns
    if (!navigator.onLine) {
      enqueueToLocalOutbox(0);
      return;
    }

    const batch = writeBatch(db);
    const msgRef = doc(db, 'conversations', conversation.id, 'messages', msgId);
    const convRef = doc(db, 'conversations', conversation.id);

    let finalText = params.text.slice(0, 4000);
    let isEncrypted = false;
    let ivValue = '';

    if (
      conversation.type === 'direct' &&
      conversation.e2eeEnabled &&
      peerProfile?.e2eePublicKey &&
      params.type === 'text'
    ) {
      try {
        const enc = await encryptDirectText(
          currentProfile.uid,
          peerProfile.e2eePublicKey,
          finalText
        );
        finalText = enc.ciphertext;
        ivValue = enc.iv;
        isEncrypted = true;
      } catch {
        // Fallback if Web Crypto unavailable
      }
    }

    const msgPayload: Record<string, unknown> = {
      id: msgId,
      conversationId: conversation.id,
      participantIds: conversation.participantIds,
      senderId: currentProfile.uid,
      senderName: currentProfile.displayName,
      type: params.type,
      text: finalText,
      reactions: {},
      deliveredTo: [currentProfile.uid],
      readBy: [currentProfile.uid],
      edited: false,
      deleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (isEncrypted) {
      msgPayload.encrypted = true;
      msgPayload.iv = ivValue;
    }
    const disappearSec =
      conversation.disappearingSeconds ?? currentProfile.defaultDisappearingSeconds ?? 0;
    if (disappearSec > 0) {
      msgPayload.ephemeralExpiresAt = new Date(Date.now() + disappearSec * 1000);
    }
    if (currentProfile.photoURL) msgPayload.senderPhotoURL = currentProfile.photoURL;
    if (params.mediaUrl) msgPayload.mediaUrl = params.mediaUrl;
    if (params.mediaName) msgPayload.mediaName = params.mediaName;
    if (params.mediaMimeType) msgPayload.mediaMimeType = params.mediaMimeType;
    if (typeof params.mediaSize === 'number') msgPayload.mediaSize = params.mediaSize;
    if (typeof params.voiceDuration === 'number') {
      msgPayload.voiceDuration = params.voiceDuration;
    }
    if (replyTo) {
      msgPayload.replyToId = replyTo.id;
      msgPayload.replyToText = (replyTo.encrypted
        ? '🔒 Message chiffré'
        : replyTo.text || `[${replyTo.type}]`
      ).slice(0, 300);
      msgPayload.replyToSenderName = replyTo.senderName;
    }

    const previewMap: Record<MessageType, string> = {
      text: isEncrypted ? '🔒 Message chiffré' : params.text,
      voice: 'Message vocal',
      image: params.text || 'Photo',
      video: params.text || 'Vidéo',
      document: params.mediaName || 'Document',
      sticker: 'Sticker',
      animated_emoji: params.text || 'Émoji animé',
      birthday: params.text || 'Vœu d’anniversaire',
      poll: params.text || '📊 Sondage',
      event: params.text || '📅 Événement',
      album: params.text || '🖼️ Album photo',
      system: params.text,
    };

    batch.set(msgRef, msgPayload);
    batch.update(convRef, {
      lastMessageText: previewMap[params.type].slice(0, 300),
      lastMessageType: params.type,
      lastMessageSenderId: currentProfile.uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    setText('');
    setReplyTo(null);
    emitTyping(false);

    try {
      await batch.commit();
      realtimeBus.sendChatPing(conversation.id, currentProfile.uid);
      onRecordInteraction?.(conversation.id, 2);
      // Dispatch real deduplicated notifications to other conversation participants
      const others = conversation.participantIds.filter((id) => id !== currentProfile.uid);
      if (others.length > 0) {
        const notifType = params.type === 'voice' ? 'voice' : 'message';
        const notifBody =
          params.type === 'voice'
            ? 'Vous a envoyé un message vocal'
            : params.type === 'image'
            ? 'Vous a envoyé une photo'
            : params.type === 'video'
            ? 'Vous a envoyé une vidéo'
            : params.type === 'document'
            ? `Document : ${params.mediaName || 'Fichier'}`
            : params.type === 'sticker' || params.type === 'animated_emoji'
            ? 'Vous a envoyé un sticker animé'
            : params.text.slice(0, 140);
        others.forEach((recipientId) => {
          void emitNotificationToUser({
            recipientId,
            senderId: currentProfile.uid,
            senderName: currentProfile.displayName,
            senderPhotoURL: currentProfile.photoURL,
            type: notifType,
            title:
              conversation.type === 'group' && conversation.title
                ? `${currentProfile.displayName} · ${conversation.title}`
                : currentProfile.displayName,
            body: notifBody,
            targetSection: 'chats',
            targetId: conversation.id,
            dedupeKey: `msg_${msgId}_${recipientId}`,
          });
        });
      }
    } catch (err) {
      if (isOfflineFirestoreError(err)) {
        enqueueToLocalOutbox(1);
        return;
      }
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `conversations/${conversation.id}/messages/${msgId}`
      );
    }
  },
  [
    conversation.disappearingSeconds,
    conversation.e2eeEnabled,
    conversation.id,
    conversation.participantIds,
    conversation.title,
    conversation.type,
    currentProfile.defaultDisappearingSeconds,
    currentProfile.displayName,
    currentProfile.photoURL,
    currentProfile.uid,
    editingMessage,
    emitTyping,
    isPeerBlocked,
    onRecordInteraction,
    peerProfile?.e2eePublicKey,
    replyTo,
  ]
  );

  const handleSubmitText = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!text.trim()) return;
      await sendMessage({ type: 'text', text: text.trim() });
    },
    [sendMessage, text]
  );

  const handleFileAttachment = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>, kind: 'media' | 'document') => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setError(null);
      setUploading(true);
      try {
        let msgType: MessageType = 'document';
        if (kind === 'media') {
          if (file.type.startsWith('image/')) msgType = 'image';
          else if (file.type.startsWith('video/')) msgType = 'video';
        }

        if (!navigator.onLine) {
          const blobKey = generateSafeId('offmedia');
          const objUrl = await saveOfflineMediaBlob(blobKey, file);
          let previewUrl = objUrl;
          if (msgType === 'image') {
            try {
              const thumb = await compressImageToDataUrl(file, 720, 0.72);
              if (thumb.length <= 320000) previewUrl = thumb;
            } catch {
              // Keep object URL
            }
          }
          await sendMessage({
            type: msgType,
            text: msgType === 'document' ? file.name : '',
            mediaUrl: previewUrl,
            mediaName: file.name,
            mediaMimeType: file.type || 'application/octet-stream',
            mediaSize: file.size,
            localBlobKey: blobKey,
          });
          return;
        }

        const storagePath = `conversations/${conversation.id}/${Date.now()}_${file.name.replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        )}`;
        const { url } = await uploadMediaFile(
          file,
          storagePath,
          file.type || 'application/octet-stream'
        );

        await sendMessage({
          type: msgType,
          text: msgType === 'document' ? file.name : '',
          mediaUrl: url,
          mediaName: file.name,
          mediaMimeType: file.type || 'application/octet-stream',
          mediaSize: file.size,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Échec de l'envoi du fichier.");
      } finally {
        setUploading(false);
      }
    },
    [conversation.id, sendMessage]
  );

  const startVoiceRecording = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const duration = recordSeconds;
        setRecordSeconds(0);
        if (audioChunksRef.current.length === 0) return;
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setUploading(true);
        try {
          if (!navigator.onLine) {
            const blobKey = generateSafeId('offvoice');
            const localAudioUrl = await saveOfflineMediaBlob(blobKey, blob);
            await sendMessage({
              type: 'voice',
              text: `Message vocal (${Math.max(1, duration)}s)`,
              mediaUrl: localAudioUrl,
              mediaName: `vocal_${Date.now()}.webm`,
              mediaMimeType: blob.type,
              mediaSize: blob.size,
              voiceDuration: Math.max(1, duration),
              localBlobKey: blobKey,
            });
            return;
          }

          const storagePath = `conversations/${conversation.id}/voice_${Date.now()}.webm`;
          const { url } = await uploadMediaFile(blob, storagePath, blob.type);
          await sendMessage({
            type: 'voice',
            text: `Message vocal (${duration}s)`,
            mediaUrl: url,
            mediaMimeType: blob.type,
            voiceDuration: Math.max(1, duration),
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : "Impossible d'envoyer l'audio.");
        } finally {
          setUploading(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError("Veuillez autoriser l'accès au microphone pour enregistrer un message vocal.");
    }
  }, [conversation.id, recordSeconds, sendMessage]);

  const stopVoiceRecording = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  // Ensure microphone stream/timer is released cleanly if chat unmounts mid-recording
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stream?.getTracks().forEach((t) => t.stop());
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const handleToggleReaction = useCallback(
    async (msg: ChatMessageType, emoji: string) => {
      const nextReactions = { ...msg.reactions };
      if (nextReactions[currentProfile.uid] === emoji) {
        delete nextReactions[currentProfile.uid];
      } else {
        nextReactions[currentProfile.uid] = emoji;
      }
      setActiveActionMsgId(null);

      // Optimistically update messages & local cache immediately
      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.id === msg.id ? { ...m, reactions: nextReactions, updatedAt: new Date() } : m
        );
        setCachedMessages(conversation.id, updated);
        return updated;
      });

      if (!navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'message_reaction',
          payload: { conversationId: conversation.id, messageId: msg.id, reactions: nextReactions },
        });
        return;
      }

      try {
        await updateDoc(doc(db, 'conversations', conversation.id, 'messages', msg.id), {
          reactions: nextReactions,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: currentProfile.uid,
            kind: 'message_reaction',
            payload: { conversationId: conversation.id, messageId: msg.id, reactions: nextReactions },
          });
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, `messages/${msg.id}`);
      }
    },
    [conversation.id, currentProfile.uid]
  );

  const handleDeleteMessage = useCallback(
    async (msg: ChatMessageType) => {
      setActiveActionMsgId(null);
      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.id === msg.id
            ? { ...m, text: 'Ce message a été supprimé.', deleted: true, mediaUrl: '' }
            : m
        );
        setCachedMessages(conversation.id, updated);
        return updated;
      });

      if (!navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'message_delete',
          payload: { conversationId: conversation.id, messageId: msg.id },
        });
        return;
      }

      try {
        await updateDoc(doc(db, 'conversations', conversation.id, 'messages', msg.id), {
          text: 'Ce message a été supprimé.',
          deleted: true,
          mediaUrl: '',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: currentProfile.uid,
            kind: 'message_delete',
            payload: { conversationId: conversation.id, messageId: msg.id },
          });
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, `messages/${msg.id}`);
      }
    },
    [conversation.id, currentProfile.uid]
  );

  const handleUpdateConversationStyle = useCallback(
    async (updates: { wallpaper?: string; accentColor?: string }) => {
      window.dispatchEvent(
        new CustomEvent('prunelle:conv-style-updated', {
          detail: { conversationId: conversation.id, updates },
        })
      );
      if (!navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'conversation_style',
          payload: { conversationId: conversation.id, updates },
        });
        return;
      }
      try {
        await updateDoc(doc(db, 'conversations', conversation.id), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: currentProfile.uid,
            kind: 'conversation_style',
            payload: { conversationId: conversation.id, updates },
          });
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversation.id}`);
      }
    },
    [conversation.id, currentProfile.uid]
  );

  const handleToggleActionMenu = useCallback((msgId: string) => {
    setActiveActionMsgId((prev) => (prev === msgId ? null : msgId));
  }, []);

  const handleReplyToMessage = useCallback((msg: ChatMessageType) => {
    setReplyTo(msg);
    setActiveActionMsgId(null);
  }, []);

  const handleEditMessage = useCallback((msg: ChatMessageType) => {
    setEditingMessage(msg);
    setText(msg.text);
    setActiveActionMsgId(null);
  }, []);

  const handleOpenLightbox = useCallback((url: string) => {
    if (url) setLightboxUrl(url);
  }, []);

  const handleRetryOffline = useCallback(
    (localId: string) => {
      void retryOutboxMessage(localId, currentProfile.uid);
    },
    [currentProfile.uid]
  );

  const handleCancelOffline = useCallback((localId: string) => {
    removeOutboxMessage(localId);
  }, []);

  const handleSaveTranscript = useCallback(
    async (msgId: string, transcript: string) => {
      try {
        await updateDoc(doc(db, 'conversations', conversation.id, 'messages', msgId), {
          transcript,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal
      }
    },
    [conversation.id]
  );

  const handleVotePoll = useCallback(
    async (pollId: string, optionIdx: number) => {
      const poll = pollsMapRef.current[pollId];
      if (!poll) return;
      const nextVotes = { ...(poll.votes || {}), [currentProfile.uid]: optionIdx };
      await updateDoc(doc(db, 'conversations', conversation.id, 'polls', pollId), {
        votes: nextVotes,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    },
    [conversation.id, currentProfile.uid]
  );

  const handleRsvpEvent = useCallback(
    async (eventId: string, status: 'going' | 'maybe' | 'declined') => {
      const ev = eventsMapRef.current[eventId];
      if (!ev) return;
      const nextRsvp = { ...(ev.rsvp || {}), [currentProfile.uid]: status };
      await updateDoc(doc(db, 'conversations', conversation.id, 'events', eventId), {
        rsvp: nextRsvp,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    },
    [conversation.id, currentProfile.uid]
  );

  const handleAddAlbumPhoto = useCallback(
    async (albumId: string, file: File) => {
      const alb = albumsMapRef.current[albumId];
      if (!alb) return;
      try {
        const up = await uploadMediaFile(
          file,
          `conversations/${conversation.id}/album_${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
          file.type || 'image/jpeg'
        );
        const nextPhotos = [
          ...(alb.photos || []),
          {
            id: generateSafeId('aph'),
            url: up.url,
            addedBy: currentProfile.uid,
            addedByName: currentProfile.displayName,
            addedAt: Date.now(),
          },
        ].slice(0, 30);
        await updateDoc(doc(db, 'conversations', conversation.id, 'albums', albumId), {
          photos: nextPhotos,
          updatedAt: serverTimestamp(),
        });
      } catch {
        setError("Impossible d'ajouter la photo à l'album.");
      }
    },
    [conversation.id, currentProfile.displayName, currentProfile.uid]
  );

  const handleSaveToVault = useCallback(
    async (msg: ChatMessageType, displayText: string) => {
      const id = generateSafeId('vault');
      const category =
        msg.type === 'image' || msg.type === 'video'
          ? 'photo'
          : msg.type === 'voice'
          ? 'voice'
          : msg.type === 'document'
          ? 'document'
          : 'note';
      try {
        await setDoc(doc(db, 'users', currentProfile.uid, 'vaultItems', id), {
          id,
          ownerId: currentProfile.uid,
          category,
          title: (msg.mediaName || displayText || `Élément de ${msg.senderName}`).slice(0, 120),
          text: displayText.slice(0, 4000),
          mediaUrl: msg.mediaUrl || '',
          mediaMimeType: msg.mediaMimeType || '',
          mediaName: msg.mediaName || '',
          locked: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setVaultToast('Enregistré dans votre Coffre personnel PRUNELLE.');
        window.setTimeout(() => setVaultToast(null), 3200);
      } catch {
        setError("Impossible d'enregistrer dans le Coffre.");
      }
    },
    [currentProfile.uid]
  );

  const allDisplayedMessages: ChatMessageType[] = useMemo(() => {
    const nowMs = Date.now();
    const liveIds = new Set(messages.map((m) => m.id));
    const uniqueOlder = olderMessages.filter((m) => !liveIds.has(m.id));
    const merged: ChatMessageType[] = [
      ...uniqueOlder,
      ...messages,
      ...outboxItems.map((o) => ({
        id: o.localId,
        conversationId: o.conversationId,
        participantIds: o.participantIds,
        senderId: o.senderId,
        senderName: o.senderName,
        senderPhotoURL: o.senderPhotoURL,
        type: o.type,
        text: o.text,
        mediaUrl: resolveOfflineMediaPreviewUrl(o.localBlobKey, o.mediaUrl),
        mediaName: o.mediaName,
        mediaMimeType: o.mediaMimeType,
        mediaSize: o.mediaSize,
        voiceDuration: o.voiceDuration,
        replyToId: o.replyToId,
        replyToText: o.replyToText,
        replyToSenderName: o.replyToSenderName,
        reactions: {},
        deliveredTo: [],
        readBy: [],
        edited: false,
        deleted: false,
        createdAt: new Date(o.queuedAt),
        updatedAt: new Date(o.queuedAt),
        pendingOffline: true,
        outboxStatus: o.status || 'pending',
        outboxError: o.errorMessage,
      })),
    ];

    const q = inChatSearchQuery.trim().toLowerCase();
    return merged.filter((m) => {
      if (m.ephemeralExpiresAt) {
        const expMs =
          m.ephemeralExpiresAt instanceof Date
            ? m.ephemeralExpiresAt.getTime()
            : typeof (m.ephemeralExpiresAt as { toMillis?: () => number }).toMillis === 'function'
            ? (m.ephemeralExpiresAt as { toMillis: () => number }).toMillis()
            : 0;
        if (expMs > 0 && expMs <= nowMs) return false;
      }
      if (!q) return true;
      return (
        (m.text || '').toLowerCase().includes(q) ||
        (m.transcript || '').toLowerCase().includes(q) ||
        (m.mediaName || '').toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q)
      );
    });
  }, [inChatSearchQuery, messages, olderMessages, outboxItems]);

  const isSearchingInChat = Boolean(inChatSearchQuery.trim());
  const hiddenOlderCount = isSearchingInChat
    ? 0
    : Math.max(0, allDisplayedMessages.length - visibleMsgLimit);
  const visibleMessages = useMemo(
    () =>
      hiddenOlderCount > 0
        ? allDisplayedMessages.slice(hiddenOlderCount)
        : allDisplayedMessages,
    [allDisplayedMessages, hiddenOlderCount]
  );

  const handleMessagesScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  }, []);

  if (isChatLocked && !unlockedForSession) {
    return (
      <div className="relative h-full flex items-center justify-center bg-[#F5F3F6] dark:bg-[#121016] p-6">
        <div className="w-full max-w-sm bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-6 text-center space-y-4 shadow-lg">
          <div className="w-12 h-12 mx-auto rounded-full bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold">Discussion verrouillée</h3>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Confirmez votre code secret ou votre empreinte pour ouvrir « {title} ».
            </p>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setUnlockError(null);
              const ok = await verifyUserLockPin(currentProfile.uid, unlockPinInput);
              if (ok) {
                setUnlockedForSession(true);
                setUnlockPinInput('');
              } else {
                setUnlockError('Code secret incorrect.');
              }
            }}
            className="space-y-2.5"
          >
            <input
              type="password"
              value={unlockPinInput}
              onChange={(e) => setUnlockPinInput(e.target.value)}
              placeholder="Entrez votre code secret..."
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm text-center"
            />
            {unlockError && <p className="text-xs text-red-600">{unlockError}</p>}
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold"
            >
              Déverrouiller
            </button>
          </form>
          {hasBiometricEnrolled(currentProfile.uid) && (
            <button
              type="button"
              onClick={async () => {
                setUnlockError(null);
                try {
                  const ok = await verifyPlatformBiometric(currentProfile.uid);
                  if (ok) setUnlockedForSession(true);
                } catch {
                  setUnlockError('Vérification biométrique annulée.');
                }
              }}
              className="w-full min-h-[40px] rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-black/5"
            >
              <Fingerprint className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Empreinte / Biométrie</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full flex flex-col bg-[#F5F3F6] dark:bg-[#121016]">
      <AnimatedWallpaperCanvas
        wallpaperId={activeWallpaperId}
        qualityMode={wallpaperQuality}
        customMediaRevision={customMediaRevision}
        paused={!isSectionActive || (isChatLocked && !unlockedForSession) || Boolean(lightboxUrl)}
      />

      {/* Header */}
      <header className="relative z-10 h-16 px-3 sm:px-5 bg-white/90 dark:bg-[#141218]/90 backdrop-blur-md border-b border-black/6 dark:border-white/8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBackMobile && (
            <button
              type="button"
              onClick={onBackMobile}
              className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              aria-label="Retour aux discussions"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (peerProfile && onViewProfile) onViewProfile(peerProfile);
            }}
            className={`flex items-center gap-3 min-w-0 text-left ${
              peerProfile && onViewProfile ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
            }`}
          >
            <Avatar
              src={peerProfile?.photoURL}
              profile={peerProfile}
              name={title}
              online={Boolean(peerProfile?.online)}
              viewerUid={currentProfile.uid}
              contactUids={contactUids}
              globalAnimationsEnabled={globalAnimationsEnabled}
            />
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold truncate flex items-center gap-1.5">
                <span className="truncate">{title}</span>
                {peerProfile?.verifiedBadge && <VerifiedBadge size="xs" />}
                {conversation.e2eeEnabled && (
                  <ShieldCheck
                    className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                    aria-label="Chiffrement de bout en bout actif"
                  />
                )}
              </h2>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                {typingUser
                  ? `${typingUser} écrit...`
                  : conversation.type === 'saved'
                  ? 'Espace personnel chiffré en transit'
                  : conversation.type === 'group'
                  ? `${conversation.participantIds.length} participants`
                  : peerProfile?.isInvisible
                  ? `@${peerProfile?.handle || 'prunelle'}`
                  : peerProfile?.online
                  ? peerProfile.customStatus || 'En ligne'
                  : peerProfile?.showLastSeen && peerProfile?.lastSeen
                  ? `Vu à ${formatTimestamp(peerProfile.lastSeen)}`
                  : peerProfile?.customStatus || `@${peerProfile?.handle || 'prunelle'}`}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowAiBar((v) => !v)}
            className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
              showAiBar
                ? 'bg-[#6B2D5C] text-white'
                : 'hover:bg-black/5 dark:hover:bg-white/5 text-[#6B2D5C] dark:text-[#DFB5D5]'
            }`}
            aria-label="LIA PRUNELLE dans la discussion"
            title="LIA PRUNELLE (résumé, brouillon, réponses rapides)"
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowInChatSearch((v) => !v)}
            className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
              showInChatSearch ? 'bg-black/10 dark:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/5'
            }`}
            aria-label="Rechercher dans la discussion"
            title="Rechercher dans la discussion"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSmartToolsTab('tools');
              setShowSmartTools(true);
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            aria-label="Outils intelligents, sondages, sécurité et programmation"
            title="Outils (Sondage, Événement, Album, E2EE, Éphémère, Programmer)"
          >
            <Wrench className="w-4 h-4" />
          </button>
          {peerProfile && !isPeerBlocked && (
            <>
              <button
                type="button"
                onClick={() =>
                  onStartCall('audio', {
                    uid: peerProfile.uid,
                    name: peerProfile.displayName,
                    photoURL: peerProfile.photoURL,
                  })
                }
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                aria-label="Appel audio"
                title="Appel audio"
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartCall('video', {
                    uid: peerProfile.uid,
                    name: peerProfile.displayName,
                    photoURL: peerProfile.photoURL,
                  })
                }
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                aria-label="Appel vidéo"
                title="Appel vidéo"
              >
                <Video className="w-4 h-4" />
              </button>
            </>
          )}
          {conversation.type === 'group' && onStartGroupCall && (
            <button
              type="button"
              onClick={() => onStartGroupCall(conversation, 'video')}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              aria-label="Appel vidéo de groupe"
              title="Appel vidéo de groupe"
            >
              <Video className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCustomize(!showCustomize)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            aria-label="Personnaliser la conversation"
            title="Personnaliser la conversation"
          >
            <Palette className="w-4 h-4" />
          </button>
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(conversation.id)}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
                isFavorite
                  ? 'bg-amber-500/12 text-amber-500'
                  : 'hover:bg-black/5 dark:hover:bg-white/5 text-[#6E6474] dark:text-[#9A91A1]'
              }`}
              aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            >
              <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-400 text-amber-500' : ''}`} />
            </button>
          )}
        </div>
      </header>

      {screenCaptureAlert && (
        <div className="relative z-20 px-4 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="truncate">{screenCaptureAlert}</span>
          </div>
          <button type="button" onClick={() => setScreenCaptureAlert(null)} className="shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {vaultToast && (
        <div className="relative z-20 px-4 py-2 bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-900 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Shield className="w-4 h-4 shrink-0" />
          <span>{vaultToast}</span>
        </div>
      )}

      {showInChatSearch && (
        <div className="relative z-20 px-4 py-2 bg-white dark:bg-[#17151C] border-b border-black/8 dark:border-white/10 flex items-center gap-2">
          <Search className="w-4 h-4 text-[#6E6474] shrink-0" />
          <input
            type="text"
            autoFocus
            value={inChatSearchQuery}
            onChange={(e) => setInChatSearchQuery(e.target.value)}
            placeholder="Filtrer les messages, transcriptions vocales ou fichiers..."
            className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
          />
          {inChatSearchQuery && (
            <button type="button" onClick={() => setInChatSearchQuery('')} className="text-xs text-[#6E6474]">
              Effacer
            </button>
          )}
        </div>
      )}

      {showAiBar && (
        <Suspense fallback={null}>
          <ErrorBoundary compact sectionLabel="Assistant IA">
            <ChatAiAssistantBar
              open={showAiBar}
              onClose={() => setShowAiBar(false)}
              conversationTitle={title}
              currentUid={currentProfile.uid}
              userName={currentProfile.displayName}
              messages={messages}
              onInsertDraft={(draft) => setText(draft)}
            />
          </ErrorBoundary>
        </Suspense>
      )}

      {/* Peer birthday notice */}
      {isPeerBirthdayToday && peerProfile && (
        <div className="relative z-10 px-4 py-2.5 bg-[#F4E8F1] dark:bg-[#2A1D29] border-b border-[#6B2D5C]/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-[#6B2D5C] dark:text-[#E5B8DA]">
            <Cake className="w-4 h-4 shrink-0" />
            <span>C’est l’anniversaire de {peerProfile.displayName} aujourd’hui !</span>
          </div>
          <button
            type="button"
            onClick={() =>
              sendMessage({
                type: 'birthday',
                text: `Joyeux anniversaire ${peerProfile.displayName} ! Je te souhaite une magnifique journée.`,
              })
            }
            className="px-3 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            Souhaiter
          </button>
        </div>
      )}

      {/* Customization drawer */}
      {showCustomize && (
        <div className="relative z-20 px-4 py-3.5 bg-white dark:bg-[#17151C] border-b border-black/8 dark:border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Personnaliser cette discussion</span>
            <button
              type="button"
              onClick={() => setShowCustomize(false)}
              className="text-xs text-[#6E6474] hover:underline"
            >
              Fermer
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowWallpaperGallery(true);
                setShowCustomize(false);
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium hover:bg-[#5A244D] transition-colors"
            >
              Choisir un fond d’écran animé / photo / vidéo
            </button>
            {conversation.wallpaper && conversation.wallpaper !== 'default' && (
              <button
                type="button"
                onClick={() => handleUpdateConversationStyle({ wallpaper: 'default' })}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
              >
                Restaurer par défaut
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#6E6474] dark:text-[#9A91A1]">Couleur des bulles :</span>
            {ACCENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleUpdateConversationStyle({ accentColor: opt.id })}
                className={`w-6 h-6 rounded-full border-2 ${
                  accentHex === opt.id ? 'border-black dark:border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: opt.id }}
                aria-label={opt.label}
              />
            ))}
          </div>
        </div>
      )}

      {/* Messages area */}
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        className="relative z-10 flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-2.5"
      >
        {allDisplayedMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <div className="max-w-xs text-center bg-white/80 dark:bg-[#17151C]/80 backdrop-blur-xs border border-black/6 dark:border-white/8 rounded-2xl p-5 space-y-1.5">
              <p className="text-sm font-semibold">Début de la discussion</p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Envoyez un message texte, un vocal, une photo, un document ou un sticker.
              </p>
            </div>
          </div>
        ) : (
          <>
            {(hiddenOlderCount > 0 || hasMoreOlderServer) && (
              <div className="flex justify-center pb-2">
                <button
                  type="button"
                  disabled={loadingOlderMessages}
                  onClick={() => {
                    if (hiddenOlderCount > 0) {
                      setVisibleMsgLimit((prev) => prev + 40);
                    } else if (hasMoreOlderServer) {
                      void loadOlderMessagesFromServer();
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-white/85 dark:bg-[#1C1824]/85 border border-black/10 dark:border-white/10 text-xs font-medium text-[#5C5361] dark:text-[#D0C8D6] hover:bg-white dark:hover:bg-[#252030] shadow-xs transition-colors disabled:opacity-60"
                >
                  {loadingOlderMessages
                    ? 'Chargement...'
                    : hiddenOlderCount > 0
                    ? `Charger les messages précédents (+${Math.min(40, hiddenOlderCount)})`
                    : 'Charger les messages précédents'}
                </button>
              </div>
            )}
            {visibleMessages.map((msg) => (
              <ChatMessage
                key={msg.id}
                msg={msg}
                isMine={msg.senderId === currentProfile.uid}
                isGroup={conversation.type === 'group'}
                participantCount={conversation.participantIds.length}
                currentUid={currentProfile.uid}
                accentHex={accentHex}
                senderProfile={usersMap[msg.senderId]}
                peerPublicKey={peerProfile?.e2eePublicKey}
                pollData={msg.pollId ? pollsMap[msg.pollId] : undefined}
                eventData={msg.eventId ? eventsMap[msg.eventId] : undefined}
                albumData={msg.albumId ? albumsMap[msg.albumId] : undefined}
                contactUids={contactUids}
                globalAnimationsEnabled={globalAnimationsEnabled}
                customAnimatedEmojis={customAnimatedEmojis}
                customEmojiMap={customEmojiMap}
                isActionMenuOpen={activeActionMsgId === msg.id}
                onToggleActionMenu={handleToggleActionMenu}
                onToggleReaction={handleToggleReaction}
                onReply={handleReplyToMessage}
                onEdit={handleEditMessage}
                onDelete={handleDeleteMessage}
                onOpenLightbox={handleOpenLightbox}
                onViewProfile={onViewProfile}
                onRetryOffline={handleRetryOffline}
                onCancelOffline={handleCancelOffline}
                onSaveTranscript={handleSaveTranscript}
                onVotePoll={handleVotePoll}
                onRsvpEvent={handleRsvpEvent}
                onAddAlbumPhoto={handleAddAlbumPhoto}
                onSaveToVault={handleSaveToVault}
              />
            ))}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Collapsible Stickers & Lottie Animations Drawer */}
      <div
        className={`relative z-20 bg-white dark:bg-[#17151C] border-t border-black/8 dark:border-white/10 transition-all duration-200 overflow-hidden ${
          showStickers ? 'max-h-80 opacity-100' : 'max-h-0 opacity-0 border-t-0 pointer-events-none'
        }`}
        aria-hidden={!showStickers}
      >
        <div className="px-4 py-3 max-h-80 overflow-y-auto space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#1E1B24] overflow-x-auto">
              <button
                type="button"
                onClick={() => setStickerDrawerTab('animated')}
                className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  stickerDrawerTab === 'animated'
                    ? 'bg-white dark:bg-[#2B2534] text-[#171419] dark:text-white shadow-2xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                Catalogue
              </button>
              <button
                type="button"
                onClick={() => setStickerDrawerTab('recent')}
                className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap flex items-center gap-1 transition-colors ${
                  stickerDrawerTab === 'recent'
                    ? 'bg-white dark:bg-[#2B2534] text-[#171419] dark:text-white shadow-2xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>Récents ({recentStickerIds.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setStickerDrawerTab('favorites')}
                className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap flex items-center gap-1 transition-colors ${
                  stickerDrawerTab === 'favorites'
                    ? 'bg-white dark:bg-[#2B2534] text-[#171419] dark:text-white shadow-2xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                <Star className="w-3 h-3" />
                <span>Favoris ({favoriteStickerIds.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setStickerDrawerTab('stickers')}
                className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  stickerDrawerTab === 'stickers'
                    ? 'bg-white dark:bg-[#2B2534] text-[#171419] dark:text-white shadow-2xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                Mes stickers
              </button>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setShowEmojiCreator(true)}
                className="px-2.5 py-1.5 rounded-lg bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-1"
              >
                <Smile className="w-3.5 h-3.5" />
                <span>+ Lottie / Sprite</span>
              </button>
              <button
                type="button"
                onClick={() => setShowStickers(false)}
                className="px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs text-[#6E6474] flex items-center gap-1"
                aria-label="Réduire le panneau de stickers"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Réduire</span>
              </button>
            </div>
          </div>

          {/* Search Bar & Category Chips */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#6E6474] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={stickerSearch}
                onChange={(e) => setStickerSearch(e.target.value)}
                placeholder="Rechercher un sticker animé Lottie (ex: amour, fête, café...)"
                className="w-full min-h-[36px] pl-8 pr-8 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/30"
              />
              {stickerSearch && (
                <button
                  type="button"
                  onClick={() => setStickerSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E6474] hover:text-[#171419] dark:hover:text-white"
                  aria-label="Effacer la recherche"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {stickerDrawerTab === 'animated' && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {(
                  [
                    { id: 'all', label: 'Tous' },
                    { id: 'lottie', label: 'Lottie' },
                    { id: 'émotions', label: 'Émotions' },
                    { id: 'salutations', label: 'Salutations' },
                    { id: 'fête', label: 'Fête' },
                    { id: 'travail', label: 'Travail' },
                    { id: 'style', label: 'Style' },
                  ] as Array<{ id: StickerCategory | 'lottie'; label: string }>
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setStickerCategory(cat.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap ${
                      stickerCategory === cat.id
                        ? 'bg-[#6B2D5C] text-white'
                        : 'bg-[#F2EEF3] dark:bg-[#1E1B24] text-[#5C5361] dark:text-[#B9B0C0]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {stickerDrawerTab === 'stickers' ? (
            <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
              {BUILTIN_STICKERS.filter((s) =>
                !stickerSearch.trim() ||
                s.label.toLowerCase().includes(stickerSearch.toLowerCase())
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    sendMessage({ type: 'sticker', text: s.svg });
                    setShowStickers(false);
                  }}
                  className="h-14 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-3xl"
                  title={s.label}
                >
                  {s.svg}
                </button>
              ))}
              {userStickers
                .filter(
                  (st) =>
                    !stickerSearch.trim() ||
                    st.name.toLowerCase().includes(stickerSearch.toLowerCase())
                )
                .map((st) => {
                  const token = `ust:${st.id}`;
                  const isFav = favoriteStickerIds.includes(token);
                  return (
                    <div
                      key={st.id}
                      className="relative group h-14 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/10 p-1 flex items-center justify-center"
                    >
                      <button
                        type="button"
                        onClick={(ev) => void toggleFavoriteSticker(ev, token)}
                        className={`absolute top-0.5 right-0.5 w-5 h-5 rounded-full flex items-center justify-center transition-opacity ${
                          isFav
                            ? 'text-amber-500 opacity-100'
                            : 'text-[#9A91A1] opacity-70 sm:opacity-0 group-hover:opacity-100'
                        }`}
                        aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                      >
                        <Star className={`w-3 h-3 ${isFav ? 'fill-amber-500' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          recordRecentSticker(token);
                          sendMessage({ type: 'sticker', text: st.name, mediaUrl: st.imageUrl });
                          setShowStickers(false);
                        }}
                        className="w-full h-full flex items-center justify-center"
                        title={st.name}
                      >
                        <img src={st.imageUrl} alt={st.name} className="w-11 h-11 object-contain" />
                      </button>
                    </div>
                  );
                })}
            </div>
          ) : (
            (() => {
              const q = stickerSearch.trim().toLowerCase();
              const matchesSearch = (name: string, tags: string[] = []) =>
                !q ||
                name.toLowerCase().includes(q) ||
                tags.some((t) => t.toLowerCase().includes(q));

              const filteredBuiltin = BUILTIN_ANIMATED_EMOJIS.filter((ae) => {
                if (!matchesSearch(ae.name, ae.tags)) return false;
                if (stickerDrawerTab === 'recent') return recentStickerIds.includes(ae.token);
                if (stickerDrawerTab === 'favorites') return favoriteStickerIds.includes(ae.token);
                if (stickerCategory === 'lottie') return ae.format === 'lottie';
                return stickerCategory === 'all' || ae.category === stickerCategory;
              });

              if (stickerDrawerTab === 'recent') {
                filteredBuiltin.sort(
                  (a, b) => recentStickerIds.indexOf(a.token) - recentStickerIds.indexOf(b.token)
                );
              }

              const filteredCustom = customAnimatedEmojis.filter((ce) => {
                const token = `custom:${ce.id}`;
                if (!matchesSearch(ce.name)) return false;
                if (stickerDrawerTab === 'recent') return recentStickerIds.includes(token);
                if (stickerDrawerTab === 'favorites') return favoriteStickerIds.includes(token);
                if (stickerCategory === 'lottie') return ce.format === 'lottie';
                return stickerCategory === 'all';
              });

              const filteredUserInTab =
                stickerDrawerTab === 'recent' || stickerDrawerTab === 'favorites'
                  ? userStickers.filter((st) => {
                      const token = `ust:${st.id}`;
                      if (!matchesSearch(st.name)) return false;
                      return stickerDrawerTab === 'recent'
                        ? recentStickerIds.includes(token)
                        : favoriteStickerIds.includes(token);
                    })
                  : [];

              if (
                filteredBuiltin.length === 0 &&
                filteredCustom.length === 0 &&
                filteredUserInTab.length === 0
              ) {
                return (
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] text-center py-6">
                    {stickerDrawerTab === 'recent'
                      ? 'Aucun sticker envoyé récemment (stockage local instantané). Envoyez-en un depuis le catalogue !'
                      : stickerDrawerTab === 'favorites'
                      ? 'Aucun favori enregistré dans Firestore. Touchez l’étoile ★ sur un sticker pour l’épingler.'
                      : 'Aucun sticker animé ne correspond à votre recherche.'}
                  </p>
                );
              }

              return (
                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2">
                  {filteredBuiltin.map((ae) => {
                    const isFav = favoriteStickerIds.includes(ae.token);
                    return (
                      <div
                        key={ae.id}
                        className="relative group rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/10 border border-black/5 dark:border-white/5 p-1.5 flex flex-col items-center justify-center"
                      >
                        <button
                          type="button"
                          onClick={(ev) => toggleFavoriteSticker(ev, ae.token)}
                          className={`absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center transition-opacity ${
                            isFav
                              ? 'text-amber-500 opacity-100'
                              : 'text-[#9A91A1] opacity-70 sm:opacity-0 group-hover:opacity-100'
                          }`}
                          aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                          title={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                        >
                          <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-500' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const built = buildAnimatedEmojiFromBuiltin(ae);
                            recordRecentSticker(ae.token);
                            sendMessage({
                              type: 'animated_emoji',
                              text: ae.name,
                              mediaUrl: built.payload,
                              mediaName: encodeAnimatedEmojiMeta({
                                format: ae.format,
                                name: ae.name,
                                cols: ae.cols,
                                rows: ae.rows,
                                fps: ae.fps,
                              }),
                            });
                            setShowStickers(false);
                          }}
                          className="w-full flex flex-col items-center justify-center gap-1 py-1"
                          title={ae.name}
                        >
                          <AnimatedEmojiRenderer token={ae.token} size="md" />
                          <span className="text-[10px] font-medium truncate max-w-full text-[#5C5361] dark:text-[#B9B0C0]">
                            {ae.name}
                          </span>
                        </button>
                      </div>
                    );
                  })}

                  {filteredCustom.map((ce) => {
                    const token = `custom:${ce.id}`;
                    const isFav = favoriteStickerIds.includes(token);
                    return (
                      <div
                        key={ce.id}
                        className="relative group rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/10 border border-black/5 dark:border-white/5 p-1.5 flex flex-col items-center justify-center"
                      >
                        <button
                          type="button"
                          onClick={(ev) => toggleFavoriteSticker(ev, token)}
                          className={`absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center transition-opacity ${
                            isFav
                              ? 'text-amber-500 opacity-100'
                              : 'text-[#9A91A1] opacity-70 sm:opacity-0 group-hover:opacity-100'
                          }`}
                          aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                        >
                          <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-500' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            recordRecentSticker(token);
                            sendMessage({
                              type: 'animated_emoji',
                              text: ce.name,
                              mediaUrl: ce.payload,
                              mediaName: encodeAnimatedEmojiMeta({
                                format: ce.format,
                                name: ce.name,
                                cols: ce.cols,
                                rows: ce.rows,
                                fps: ce.fps,
                              }),
                            });
                            setShowStickers(false);
                          }}
                          className="w-full flex flex-col items-center justify-center gap-1 py-1"
                          title={`${ce.name} (${ce.format})`}
                        >
                          <AnimatedEmojiRenderer
                            token={token}
                            size="md"
                            customMap={customEmojiMap}
                          />
                          <span className="text-[10px] font-medium truncate max-w-full text-[#5C5361] dark:text-[#B9B0C0]">
                            {ce.name}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                  {filteredUserInTab.map((st) => {
                    const token = `ust:${st.id}`;
                    const isFav = favoriteStickerIds.includes(token);
                    return (
                      <div
                        key={st.id}
                        className="relative group rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/10 border border-black/5 dark:border-white/5 p-1.5 flex flex-col items-center justify-center"
                      >
                        <button
                          type="button"
                          onClick={(ev) => void toggleFavoriteSticker(ev, token)}
                          className={`absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center transition-opacity ${
                            isFav
                              ? 'text-amber-500 opacity-100'
                              : 'text-[#9A91A1] opacity-70 sm:opacity-0 group-hover:opacity-100'
                          }`}
                          aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                        >
                          <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-500' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            recordRecentSticker(token);
                            sendMessage({ type: 'sticker', text: st.name, mediaUrl: st.imageUrl });
                            setShowStickers(false);
                          }}
                          className="w-full flex flex-col items-center justify-center gap-1 py-1"
                          title={st.name}
                        >
                          <img src={st.imageUrl} alt={st.name} className="w-11 h-11 object-contain" />
                          <span className="text-[10px] font-medium truncate max-w-full text-[#5C5361] dark:text-[#B9B0C0]">
                            {st.name}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>
      </div>

      {/* Composer */}
      <footer className="relative z-10 bg-white/95 dark:bg-[#141218]/95 backdrop-blur-md border-t border-black/6 dark:border-white/8 px-3 sm:px-4 py-2.5 space-y-2">
        {!isOnline && (
          <div className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 rounded-lg flex items-center gap-2">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>Mode hors ligne : vos messages seront synchronisés au retour d’Internet.</span>
          </div>
        )}

        {pendingScheduledCount > 0 && !showSchedulePopover && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#EFE6ED]/75 dark:bg-[#2B1E2A]/75 text-[11px] text-[#6B2D5C] dark:text-[#DFB5D5]">
            <span className="flex items-center gap-1.5 font-medium truncate">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                {pendingScheduledCount} message{pendingScheduledCount > 1 ? 's' : ''} programmé
                {pendingScheduledCount > 1 ? 's' : ''} pour cette discussion
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSmartToolsTab('schedule');
                setShowSmartTools(true);
              }}
              className="font-semibold underline underline-offset-2 shrink-0"
            >
              Gérer
            </button>
          </div>
        )}

        {schedFeedback && !showSchedulePopover && (
          <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-1.5 rounded-lg flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{schedFeedback}</span>
            </span>
            <button type="button" onClick={() => setSchedFeedback(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {showSchedulePopover && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const targetMs = parseLocalDatetimeToMs(schedDatetime);
              if (!schedDraftText.trim() || targetMs === null) {
                setSchedError('Rédigez un message et choisissez une date et heure futures.');
                return;
              }
              setSchedSaving(true);
              setSchedError(null);
              try {
                const usedComposerDraft = schedDraftText.trim() === text.trim();
                const res = await createScheduledMessage({
                  conversation,
                  currentProfile,
                  peerProfile,
                  plainText: schedDraftText,
                  scheduledForMs: targetMs,
                });
                if (usedComposerDraft) setText('');
                setSchedDraftText('');
                setShowSchedulePopover(false);
                setSchedFeedback(
                  res.offlineQueued
                    ? 'Message programmé enregistré hors ligne.'
                    : 'Message programmé avec succès.'
                );
              } catch (err) {
                setSchedError(err instanceof Error ? err.message : 'Erreur lors de la programmation.');
              } finally {
                setSchedSaving(false);
              }
            }}
            className="p-3 rounded-2xl bg-[#FAF9FA] dark:bg-[#1B1822] border border-black/10 dark:border-white/10 shadow-md space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                <Clock className="w-3.5 h-3.5" />
                <span>Programmer l’envoi</span>
                {conversation.type === 'direct' && conversation.e2eeEnabled && peerProfile?.e2eePublicKey && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 dark:text-emerald-300 font-medium">
                    <Lock className="w-3 h-3" />
                    <span>E2EE</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowSchedulePopover(false);
                    setSmartToolsTab('schedule');
                    setShowSmartTools(true);
                  }}
                  className="text-[11px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5] hover:underline"
                >
                  Messages programmés
                </button>
                <button
                  type="button"
                  onClick={() => setShowSchedulePopover(false)}
                  className="w-6 h-6 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
                  aria-label="Fermer la programmation"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {schedError && (
              <p className="text-[11px] text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 px-2.5 py-1.5 rounded-lg">
                {schedError}
              </p>
            )}

            <textarea
              rows={2}
              maxLength={4000}
              value={schedDraftText}
              onChange={(e) => setSchedDraftText(e.target.value)}
              placeholder="Message à envoyer automatiquement..."
              className="w-full p-2.5 rounded-xl bg-white dark:bg-[#121016] border border-black/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSchedDatetime(getPresetLocalDatetime('15m'))}
                className="px-2 py-1 rounded-lg bg-[#EFE6ED]/70 dark:bg-[#2B1E2A] text-[11px] font-medium"
              >
                +15 min
              </button>
              <button
                type="button"
                onClick={() => setSchedDatetime(getPresetLocalDatetime('1h'))}
                className="px-2 py-1 rounded-lg bg-[#EFE6ED]/70 dark:bg-[#2B1E2A] text-[11px] font-medium"
              >
                +1 heure
              </button>
              <button
                type="button"
                onClick={() => setSchedDatetime(getPresetLocalDatetime('tomorrow8am'))}
                className="px-2 py-1 rounded-lg bg-[#EFE6ED]/70 dark:bg-[#2B1E2A] text-[11px] font-medium"
              >
                Demain 08:00
              </button>
              <span className="ml-auto text-[10px] text-[#6E6474] dark:text-[#9A91A1]">
                {getTimezoneOffsetLabel(
                  new Date(parseLocalDatetimeToMs(schedDatetime) ?? Date.now()),
                  getLocalTimezone()
                )}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="datetime-local"
                required
                value={schedDatetime}
                onChange={(e) => setSchedDatetime(e.target.value)}
                className="flex-1 min-h-[38px] px-3 rounded-xl bg-white dark:bg-[#121016] border border-black/10 dark:border-white/10 text-xs"
              />
              <button
                type="submit"
                disabled={schedSaving}
                className="min-h-[38px] px-4 rounded-xl text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                style={{ backgroundColor: accentHex }}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{schedSaving ? 'Programmation...' : 'Confirmer'}</span>
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 px-3 py-1.5 rounded-lg flex items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {(replyTo || editingMessage) && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23] text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                {editingMessage
                  ? 'Modification du message'
                  : `Réponse à ${replyTo?.senderName}`}
              </p>
              <p className="truncate text-[#6E6474] dark:text-[#9A91A1]">
                {editingMessage ? editingMessage.text : replyTo?.text || `[${replyTo?.type}]`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setEditingMessage(null);
                if (editingMessage) setText('');
              }}
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {isPeerBlocked && peerId ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs">
            <span className="text-amber-800 dark:text-amber-300 font-medium">
              Vous avez bloqué ce contact. Débloquez-le pour envoyer des messages ou appeler.
            </span>
            <button
              type="button"
              onClick={() => void unblockUser(currentProfile.uid, peerId)}
              className="min-h-[34px] px-3 rounded-lg bg-[#6B2D5C] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Débloquer</span>
            </button>
          </div>
        ) : recording ? (
          <div className="flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50">
            <div className="flex items-center gap-2.5 text-sm font-medium text-red-700 dark:text-red-300">
              <Mic className="w-4 h-4" />
              <span>Enregistrement vocal...</span>
              <span className="font-mono-tabular">{recordSeconds}s</span>
            </div>
            <button
              type="button"
              onClick={stopVoiceRecording}
              className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-medium flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Envoyer</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmitText} className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setShowStickers(!showStickers)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-[#5C5361] dark:text-[#A9A0AE] shrink-0"
              aria-label="Stickers"
              title="Stickers"
            >
              <Sticker className="w-5 h-5" />
            </button>

            <label
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-[#5C5361] dark:text-[#A9A0AE] cursor-pointer shrink-0"
              title="Photo ou vidéo"
            >
              <ImageIcon className="w-5 h-5" />
              <input
                type="file"
                accept="image/*,video/*"
                onChange={(e) => handleFileAttachment(e, 'media')}
                className="hidden"
              />
            </label>

            <label
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-[#5C5361] dark:text-[#A9A0AE] cursor-pointer shrink-0"
              title="Document ou fichier"
            >
              <Paperclip className="w-5 h-5" />
              <input
                type="file"
                onChange={(e) => handleFileAttachment(e, 'document')}
                className="hidden"
              />
            </label>

            <input
              type="text"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                emitTyping(true);
                if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                typingTimeoutRef.current = window.setTimeout(() => emitTyping(false), 1800);
              }}
              placeholder={uploading ? 'Envoi du média...' : 'Écrire un message...'}
              disabled={uploading}
              className="flex-1 min-w-0 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23] text-sm placeholder:text-[#7D7383] focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
            />

            {!editingMessage && (
              <button
                type="button"
                onClick={() => {
                  setSchedError(null);
                  setSchedFeedback(null);
                  if (!showSchedulePopover) {
                    setSchedDraftText(text);
                    setSchedDatetime(getPresetLocalDatetime('1h'));
                  }
                  setShowSchedulePopover((v) => !v);
                }}
                disabled={uploading}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors shrink-0 ${
                  showSchedulePopover
                    ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                    : 'hover:bg-black/5 dark:hover:bg-white/5 text-[#5C5361] dark:text-[#A9A0AE]'
                }`}
                aria-label="Programmer l'envoi"
                title="Programmer l'envoi"
              >
                <Clock className="w-5 h-5" />
              </button>
            )}

            {text.trim() ? (
              <button
                type="submit"
                disabled={uploading}
                className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-white flex items-center justify-center transition-colors shrink-0"
                style={{ backgroundColor: accentHex }}
                aria-label="Envoyer"
              >
                <Send className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={startVoiceRecording}
                disabled={uploading}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center hover:opacity-90 shrink-0"
                aria-label="Enregistrer un message vocal"
                title="Message vocal"
              >
                <Mic className="w-5 h-5" />
              </button>
            )}
          </form>
        )}
      </footer>

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 text-white flex items-center justify-center"
            aria-label="Fermer l'image"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Aperçu agrandi"
            className="max-w-full max-h-[88vh] rounded-xl object-contain"
          />
        </div>
      )}

      {/* Animated Wallpaper Manager Modal for this conversation */}
      {showWallpaperGallery && (
        <Suspense fallback={null}>
          <ErrorBoundary compact sectionLabel="Fonds d'écran">
            <WallpaperManager
              open={showWallpaperGallery}
              onClose={() => setShowWallpaperGallery(false)}
              scope="conversation"
              conversationId={conversation.id}
              currentWallpaperId={activeWallpaperId}
              onApplyWallpaper={async (id) => {
                await handleUpdateConversationStyle({ wallpaper: id });
              }}
            />
          </ErrorBoundary>
        </Suspense>
      )}

      {/* Custom Animated Emoji Creator Modal */}
      {showEmojiCreator && (
        <Suspense fallback={null}>
          <ErrorBoundary compact sectionLabel="Stickers animés">
            <AnimatedEmojiModal
              open={showEmojiCreator}
              ownerId={currentProfile.uid}
              onClose={() => setShowEmojiCreator(false)}
            />
          </ErrorBoundary>
        </Suspense>
      )}

      {/* Smart Tools, Security & Scheduled Messages Modal */}
      {showSmartTools && (
        <Suspense fallback={null}>
          <ErrorBoundary compact sectionLabel="Outils de discussion">
            <ChatSmartToolsModal
              open={showSmartTools}
              initialTab={smartToolsTab}
              onClose={() => setShowSmartTools(false)}
              conversation={conversation}
              currentProfile={currentProfile}
              peerProfile={peerProfile}
              usersMap={usersMap}
              messages={messages}
              onLockChanged={() => setLockRevision((r) => r + 1)}
            />
          </ErrorBoundary>
        </Suspense>
      )}
    </div>
  );
}, areChatWindowPropsEqual);

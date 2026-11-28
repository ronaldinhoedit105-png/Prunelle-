import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Clock,
  Flame,
  Lock,
  MessageSquarePlus,
  Search,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';
import { formatRelativeDay, parseDateLike } from '../../lib/firebase';
import { getLockedConversationIds } from '../../lib/appLock';
import { getConversationReadMap } from '../../lib/devicePerf';
import type { Conversation, UserPublicProfile } from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';

interface SidebarListProps {
  conversations: Conversation[];
  activeConversationId: string | null;
  currentProfile: UserPublicProfile;
  usersMap: Record<string, UserPublicProfile>;
  contactUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  favoriteIds?: string[];
  autoFavoriteIds?: string[];
  interactionCounts?: Record<string, number>;
  pendingScheduledCount?: number;
  onSelectConversation: (conv: Conversation) => void;
  onNewConversation: () => void;
  onOpenScheduledMessages?: () => void;
  onViewProfile?: (user: UserPublicProfile) => void;
  onToggleFavorite?: (conversationId: string) => void;
  onDismissAutoFavorite?: (conversationId: string) => void;
}

interface ConversationRowMeta {
  title: string;
  photoURL?: string;
  online: boolean;
  peer?: UserPublicProfile;
}

interface SidebarConversationRowProps {
  conv: Conversation;
  meta: ConversationRowMeta;
  active: boolean;
  viewerUid: string;
  draftPreview: string;
  isLocked: boolean;
  hasUnread: boolean;
  isManualFavorite: boolean;
  isAutoFavorite: boolean;
  interactionScore: number;
  contactUids?: Set<string>;
  globalAnimationsEnabled: boolean;
  onSelectConversation: (conv: Conversation) => void;
  onViewProfile?: (user: UserPublicProfile) => void;
  onToggleFavorite?: (conversationId: string) => void;
  onDismissAutoFavorite?: (conversationId: string) => void;
}

function getTimestampMillis(ts: unknown): number {
  const parsed = parseDateLike(ts);
  return parsed ? parsed.getTime() : 0;
}

function areStringArraysEqual(a?: string[], b?: string[]): boolean {
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  for (let i = 0; i < la; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

function areInteractionMapsEqual(
  a?: Record<string, number>,
  b?: Record<string, number>
): boolean {
  if (a === b) return true;
  const keysA = a ? Object.keys(a) : [];
  const keysB = b ? Object.keys(b) : [];
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a![k] !== b![k]) return false;
  }
  return true;
}

function areSidebarItemPropsEqual(
  prev: SidebarConversationRowProps,
  next: SidebarConversationRowProps
): boolean {
  if (
    prev.active !== next.active ||
    prev.viewerUid !== next.viewerUid ||
    prev.draftPreview !== next.draftPreview ||
    prev.isLocked !== next.isLocked ||
    prev.hasUnread !== next.hasUnread ||
    prev.isManualFavorite !== next.isManualFavorite ||
    prev.isAutoFavorite !== next.isAutoFavorite ||
    prev.interactionScore !== next.interactionScore ||
    prev.globalAnimationsEnabled !== next.globalAnimationsEnabled ||
    prev.contactUids?.size !== next.contactUids?.size ||
    prev.onSelectConversation !== next.onSelectConversation ||
    prev.onViewProfile !== next.onViewProfile ||
    prev.onToggleFavorite !== next.onToggleFavorite ||
    prev.onDismissAutoFavorite !== next.onDismissAutoFavorite
  ) {
    return false;
  }

  const pc = prev.conv;
  const nc = next.conv;
  if (pc !== nc) {
    if (
      pc.id !== nc.id ||
      pc.type !== nc.type ||
      pc.title !== nc.title ||
      pc.photoURL !== nc.photoURL ||
      pc.e2eeEnabled !== nc.e2eeEnabled ||
      pc.participantIds.length !== nc.participantIds.length ||
      (pc.archivedBy?.length ?? 0) !== (nc.archivedBy?.length ?? 0) ||
      pc.lastMessageText !== nc.lastMessageText ||
      pc.lastMessageType !== nc.lastMessageType ||
      pc.lastMessageSenderId !== nc.lastMessageSenderId ||
      getTimestampMillis(pc.lastMessageAt) !== getTimestampMillis(nc.lastMessageAt) ||
      getTimestampMillis(pc.updatedAt) !== getTimestampMillis(nc.updatedAt)
    ) {
      return false;
    }
  }

  const pm = prev.meta;
  const nm = next.meta;
  if (
    pm.title !== nm.title ||
    pm.photoURL !== nm.photoURL ||
    pm.online !== nm.online ||
    pm.peer?.uid !== nm.peer?.uid ||
    pm.peer?.verifiedBadge !== nm.peer?.verifiedBadge ||
    pm.peer?.photoVisibility !== nm.peer?.photoVisibility ||
    pm.peer?.profileEffect !== nm.peer?.profileEffect ||
    pm.peer?.profileColor !== nm.peer?.profileColor ||
    pm.peer?.avatarType !== nm.peer?.avatarType ||
    pm.peer?.animatedAvatarUrl !== nm.peer?.animatedAvatarUrl ||
    pm.peer?.coverUrl !== nm.peer?.coverUrl ||
    pm.peer?.coverPreset !== nm.peer?.coverPreset ||
    pm.peer?.animationsEnabled !== nm.peer?.animationsEnabled ||
    pm.peer?.animatedProfileVisibility !== nm.peer?.animatedProfileVisibility
  ) {
    return false;
  }

  return true;
}

export const SidebarConversationItem = React.memo(function SidebarConversationItem({
  conv,
  meta,
  active,
  viewerUid,
  draftPreview,
  isLocked,
  hasUnread,
  isManualFavorite,
  isAutoFavorite,
  contactUids,
  globalAnimationsEnabled,
  onSelectConversation,
  onViewProfile,
  onToggleFavorite,
  onDismissAutoFavorite,
}: SidebarConversationRowProps) {
  const handleSelect = useCallback(() => {
    onSelectConversation(conv);
  }, [conv, onSelectConversation]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelectConversation(conv);
      }
    },
    [conv, onSelectConversation]
  );

  const handleAvatarClick = useCallback(
    (e: React.MouseEvent) => {
      if (meta.peer && onViewProfile) {
        e.stopPropagation();
        onViewProfile(meta.peer);
      }
    },
    [meta.peer, onViewProfile]
  );

  const handleStarClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onToggleFavorite?.(conv.id);
    },
    [conv.id, onToggleFavorite]
  );

  const handleDismissAutoClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onDismissAutoFavorite?.(conv.id);
    },
    [conv.id, onDismissAutoFavorite]
  );

  const savedDraft = draftPreview;
  const isLockedChat = isLocked;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleSelect}
      onKeyDown={handleKeyDown}
      className={`group w-full min-h-[64px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-left cursor-pointer transform-gpu transition-all duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6B2D5C]/40 ${
        active
          ? 'bg-[#F3EAF1] dark:bg-[#261D26] scale-[1.01] opacity-100 shadow-xs ring-1 ring-[#6B2D5C]/25 dark:ring-[#DFB5D5]/25'
          : 'opacity-85 hover:opacity-100 hover:bg-[#FAF9FA] dark:hover:bg-[#1B1821] active:scale-[0.985]'
      }`}
    >
      {conv.type === 'saved' ? (
        <div className="w-11 h-11 rounded-full bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
          <Bookmark className="w-5 h-5" />
        </div>
      ) : conv.type === 'group' && !meta.photoURL ? (
        <div className="w-11 h-11 rounded-full bg-[#EAE7EC] dark:bg-[#24212B] text-[#4C4352] dark:text-[#D0C8D6] flex items-center justify-center shrink-0">
          <Users className="w-5 h-5" />
        </div>
      ) : (
        <span
          onClick={handleAvatarClick}
          className={meta.peer && onViewProfile ? 'cursor-pointer' : undefined}
        >
          <Avatar
            src={meta.photoURL}
            profile={meta.peer}
            name={meta.title}
            online={meta.online}
            viewerUid={viewerUid}
            contactUids={contactUids}
            globalAnimationsEnabled={globalAnimationsEnabled}
          />
        </span>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-sm font-semibold truncate flex items-center gap-1 min-w-0">
            <span className="truncate">{meta.title}</span>
            {meta.peer?.verifiedBadge && <VerifiedBadge size="xs" />}
            {conv.e2eeEnabled && (
              <ShieldCheck
                className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                aria-label="Chiffrée"
              />
            )}
            {isLockedChat && (
              <Lock className="w-3 h-3 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
            )}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {isAutoFavorite && !isManualFavorite && (
              <span
                className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5]"
                title="Contact avec lequel vous interagissez fréquemment"
              >
                <Flame className="w-3 h-3" />
                <span className="hidden sm:inline">Fréquent</span>
              </span>
            )}
            <span className="text-[11px] text-[#7D7383] dark:text-[#8E8495] font-mono-tabular shrink-0">
              {formatRelativeDay(conv.lastMessageAt || conv.updatedAt)}
            </span>
            {hasUnread && (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[#6B2D5C] dark:bg-[#DFB5D5] shrink-0"
                title="Nouveau message non lu"
                aria-label="Nouveau message non lu"
              />
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <div className="min-w-0 flex-1">
            {savedDraft ? (
              <p className="text-xs text-[#6B2D5C] dark:text-[#DFB5D5] truncate font-medium">
                Brouillon : {savedDraft}
              </p>
            ) : (
              <p
                className={`text-xs truncate ${
                  hasUnread
                    ? 'font-semibold text-[#171419] dark:text-white'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                {conv.lastMessageText || 'Conversation créée'}
              </p>
            )}
          </div>
          {onToggleFavorite && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={handleStarClick}
                aria-label={
                  isManualFavorite
                    ? 'Retirer des favoris'
                    : isAutoFavorite
                    ? 'Épingler dans les favoris'
                    : 'Ajouter aux favoris'
                }
                title={
                  isManualFavorite
                    ? 'Retirer des favoris'
                    : isAutoFavorite
                    ? 'Épingler dans les favoris'
                    : 'Ajouter aux favoris'
                }
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all ${
                  isManualFavorite
                    ? 'text-amber-500 hover:bg-amber-500/10 opacity-100'
                    : 'text-[#8E8495] hover:text-amber-500 hover:bg-black/5 dark:hover:bg-white/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    isManualFavorite ? 'fill-amber-400 text-amber-500' : ''
                  }`}
                />
              </button>
              {isAutoFavorite && !isManualFavorite && onDismissAutoFavorite && (
                <button
                  type="button"
                  onClick={handleDismissAutoClick}
                  aria-label="Masquer des favoris suggérés"
                  title="Masquer des favoris suggérés"
                  className="w-6 h-6 rounded-lg flex items-center justify-center text-[#8E8495] hover:text-[#171419] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}, areSidebarItemPropsEqual);

function areSidebarListPropsEqual(
  prev: SidebarListProps,
  next: SidebarListProps
): boolean {
  if (
    prev.activeConversationId !== next.activeConversationId ||
    prev.currentProfile.uid !== next.currentProfile.uid ||
    prev.globalAnimationsEnabled !== next.globalAnimationsEnabled ||
    prev.contactUids?.size !== next.contactUids?.size ||
    prev.onSelectConversation !== next.onSelectConversation ||
    prev.onNewConversation !== next.onNewConversation ||
    prev.onViewProfile !== next.onViewProfile ||
    prev.onToggleFavorite !== next.onToggleFavorite ||
    prev.onDismissAutoFavorite !== next.onDismissAutoFavorite ||
    !areStringArraysEqual(prev.favoriteIds, next.favoriteIds) ||
    !areStringArraysEqual(prev.autoFavoriteIds, next.autoFavoriteIds) ||
    !areInteractionMapsEqual(prev.interactionCounts, next.interactionCounts) ||
    (prev.pendingScheduledCount ?? 0) !== (next.pendingScheduledCount ?? 0) ||
    prev.onOpenScheduledMessages !== next.onOpenScheduledMessages ||
    prev.conversations.length !== next.conversations.length
  ) {
    return false;
  }

  for (let i = 0; i < prev.conversations.length; i++) {
    const pc = prev.conversations[i];
    const nc = next.conversations[i];
    if (
      pc.id !== nc.id ||
      pc.title !== nc.title ||
      pc.photoURL !== nc.photoURL ||
      pc.e2eeEnabled !== nc.e2eeEnabled ||
      pc.participantIds.length !== nc.participantIds.length ||
      (pc.archivedBy?.length ?? 0) !== (nc.archivedBy?.length ?? 0) ||
      pc.lastMessageText !== nc.lastMessageText ||
      pc.lastMessageType !== nc.lastMessageType ||
      pc.lastMessageSenderId !== nc.lastMessageSenderId ||
      getTimestampMillis(pc.lastMessageAt) !== getTimestampMillis(nc.lastMessageAt) ||
      getTimestampMillis(pc.updatedAt) !== getTimestampMillis(nc.updatedAt)
    ) {
      return false;
    }

    if (pc.type === 'direct') {
      const peerId = pc.participantIds.find((id) => id !== prev.currentProfile.uid);
      if (peerId) {
        const pp = prev.usersMap[peerId];
        const np = next.usersMap[peerId];
        if (
          pp?.displayName !== np?.displayName ||
          pp?.photoURL !== np?.photoURL ||
          pp?.online !== np?.online ||
          pp?.verifiedBadge !== np?.verifiedBadge ||
          pp?.photoVisibility !== np?.photoVisibility ||
          pp?.profileEffect !== np?.profileEffect ||
          pp?.avatarType !== np?.avatarType ||
          pp?.animatedAvatarUrl !== np?.animatedAvatarUrl
        ) {
          return false;
        }
      }
    }
  }

  return true;
}

export const SidebarList = React.memo(function SidebarList({
  conversations,
  activeConversationId,
  currentProfile,
  usersMap,
  contactUids,
  globalAnimationsEnabled = true,
  favoriteIds = [],
  autoFavoriteIds = [],
  interactionCounts = {},
  pendingScheduledCount = 0,
  onSelectConversation,
  onNewConversation,
  onOpenScheduledMessages,
  onViewProfile,
  onToggleFavorite,
  onDismissAutoFavorite,
}: SidebarListProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'all' | 'favorites' | 'direct' | 'group' | 'encrypted' | 'archived'
  >('all');
  const [lockedIds, setLockedIds] = useState<Set<string>>(
    () => new Set(getLockedConversationIds(currentProfile.uid))
  );
  const [draftsMap, setDraftsMap] = useState<Record<string, string>>({});
  const [readMap, setReadMap] = useState<Record<string, number>>(() =>
    getConversationReadMap(currentProfile.uid)
  );

  useEffect(() => {
    const refreshRead = () => {
      setReadMap(getConversationReadMap(currentProfile.uid));
    };
    refreshRead();
    window.addEventListener('prunelle:conv-read', refreshRead);
    window.addEventListener('storage', refreshRead);
    return () => {
      window.removeEventListener('prunelle:conv-read', refreshRead);
      window.removeEventListener('storage', refreshRead);
    };
  }, [currentProfile.uid]);

  useEffect(() => {
    const refreshLocked = () => {
      setLockedIds(new Set(getLockedConversationIds(currentProfile.uid)));
    };
    refreshLocked();
    window.addEventListener('prunelle:lock-updated', refreshLocked);
    window.addEventListener('storage', refreshLocked);
    return () => {
      window.removeEventListener('prunelle:lock-updated', refreshLocked);
      window.removeEventListener('storage', refreshLocked);
    };
  }, [currentProfile.uid]);

  useEffect(() => {
    const readAllDrafts = () => {
      const next: Record<string, string> = {};
      try {
        for (const c of conversations) {
          const val = (localStorage.getItem(`prunelle_draft_${c.id}`) || '').trim();
          if (val) next[c.id] = val;
        }
      } catch {
        // Ignore storage error
      }
      setDraftsMap((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev[k] === next[k])
        ) {
          return prev;
        }
        return next;
      });
    };
    readAllDrafts();

    const onDraftUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ conversationId?: string; text?: string }>).detail;
      if (!detail?.conversationId) {
        readAllDrafts();
        return;
      }
      const clean = (detail.text || '').trim();
      const cid = detail.conversationId;
      setDraftsMap((prev) => {
        if ((prev[cid] || '') === clean) return prev;
        const copy = { ...prev };
        if (clean) copy[cid] = clean;
        else delete copy[cid];
        return copy;
      });
    };

    window.addEventListener('prunelle:draft-updated', onDraftUpdated);
    window.addEventListener('storage', readAllDrafts);
    return () => {
      window.removeEventListener('prunelle:draft-updated', onDraftUpdated);
      window.removeEventListener('storage', readAllDrafts);
    };
  }, [conversations]);

  const getConversationMeta = useCallback(
    (conv: Conversation): ConversationRowMeta => {
      if (conv.type === 'saved') {
        return {
          title: conv.title || 'Messages enregistrés',
          photoURL: undefined,
          online: false,
          peer: undefined,
        };
      }
      if (conv.type === 'group') {
        return {
          title: conv.title || 'Groupe PRUNELLE',
          photoURL: conv.photoURL,
          online: false,
          peer: undefined,
        };
      }
      const peerId = conv.participantIds.find((id) => id !== currentProfile.uid);
      const peer = peerId ? usersMap[peerId] : undefined;
      const fallbackName = peerId ? conv.participantNames?.[peerId] : undefined;
      return {
        title: peer?.displayName || fallbackName || 'Contact PRUNELLE',
        photoURL: peer?.photoURL,
        online: Boolean(peer?.online),
        peer,
      };
    },
    [currentProfile.uid, usersMap]
  );

  const manualFavoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const autoFavoriteSet = useMemo(() => new Set(autoFavoriteIds), [autoFavoriteIds]);

  const filteredWithMeta = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations
      .map((conv) => ({ conv, meta: getConversationMeta(conv) }))
      .filter(({ conv, meta }) => {
        const isArch = (conv.archivedBy || []).includes(currentProfile.uid);
        if (filter === 'archived') {
          if (!isArch) return false;
        } else if (isArch) {
          return false;
        }
        if (
          filter === 'favorites' &&
          !manualFavoriteSet.has(conv.id) &&
          !autoFavoriteSet.has(conv.id)
        ) {
          return false;
        }
        if (filter === 'direct' && conv.type !== 'direct') return false;
        if (filter === 'group' && conv.type !== 'group') return false;
        if (filter === 'encrypted' && !conv.e2eeEnabled) return false;
        if (!q) return true;
        const participantNamesMatch = Object.values(conv.participantNames || {}).some((n) =>
          n.toLowerCase().includes(q)
        );
        return (
          meta.title.toLowerCase().includes(q) ||
          (meta.peer?.handle || '').toLowerCase().includes(q) ||
          participantNamesMatch ||
          (conv.lastMessageText || '').toLowerCase().includes(q)
        );
      });
  }, [
    autoFavoriteSet,
    conversations,
    currentProfile.uid,
    filter,
    getConversationMeta,
    manualFavoriteSet,
    search,
  ]);

  const { favoriteRows, regularRows } = useMemo(() => {
    if (filter === 'archived') {
      return { favoriteRows: [] as typeof filteredWithMeta, regularRows: filteredWithMeta };
    }

    const favs: typeof filteredWithMeta = [];
    const rest: typeof filteredWithMeta = [];

    for (const item of filteredWithMeta) {
      if (manualFavoriteSet.has(item.conv.id) || autoFavoriteSet.has(item.conv.id)) {
        favs.push(item);
      } else {
        rest.push(item);
      }
    }

    favs.sort((a, b) => {
      const aManual = manualFavoriteSet.has(a.conv.id) ? 1 : 0;
      const bManual = manualFavoriteSet.has(b.conv.id) ? 1 : 0;
      if (aManual !== bManual) return bManual - aManual;
      const scoreDiff =
        (interactionCounts[b.conv.id] || 0) - (interactionCounts[a.conv.id] || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (
        getTimestampMillis(b.conv.lastMessageAt || b.conv.updatedAt) -
        getTimestampMillis(a.conv.lastMessageAt || a.conv.updatedAt)
      );
    });

    return { favoriteRows: favs, regularRows: rest };
  }, [autoFavoriteSet, filteredWithMeta, filter, interactionCounts, manualFavoriteSet]);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
  }, []);

  const showFavoritesSection = filter !== 'archived' && favoriteRows.length > 0;

  return (
    <div className="h-full flex flex-col bg-white/95 dark:bg-[#141218]/95 backdrop-blur-xs border-r border-black/6 dark:border-white/8">
      <div className="px-4 pt-4 pb-3 space-y-3 border-b border-black/6 dark:border-white/8">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold tracking-tight">Discussions</h2>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenScheduledMessages && (
              <button
                type="button"
                onClick={onOpenScheduledMessages}
                title="Messages programmés"
                aria-label="Messages programmés"
                className="relative min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23] hover:bg-[#EFE6ED] dark:hover:bg-[#2B1E2A] text-[#5C5361] dark:text-[#CFC8D6] flex items-center justify-center transition-colors"
              >
                <Clock className="w-4 h-4" />
                {pendingScheduledCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 rounded-md bg-[#6B2D5C] text-white text-[10px] font-bold leading-none">
                    {pendingScheduledCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onNewConversation}
              className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>Nouveau</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6474]" />
          <input
            type="text"
            value={search}
            onChange={handleSearchChange}
            placeholder="Rechercher par contact ou message..."
            aria-label="Rechercher une conversation"
            className="w-full min-h-[40px] pl-9 pr-9 py-2 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23] text-sm placeholder:text-[#7D7383] focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-[#6E6474]"
              aria-label="Effacer la recherche"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#100E14] overflow-x-auto">
          {(
            [
              { id: 'all', label: 'Toutes' },
              { id: 'favorites', label: 'Favoris' },
              { id: 'direct', label: 'Directs' },
              { id: 'group', label: 'Groupes' },
              { id: 'encrypted', label: 'Chiffrés' },
              { id: 'archived', label: 'Archivés' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`flex-1 min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                filter === item.id
                  ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1] hover:text-[#171419] dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredWithMeta.length === 0 ? (
          <div className="px-4 py-12 text-center space-y-3">
            <p className="text-sm font-medium text-[#171419] dark:text-white">
              {search
                ? 'Aucun résultat'
                : filter === 'favorites'
                ? 'Aucun contact favori pour le moment'
                : 'Aucune conversation pour le moment'}
            </p>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
              {search
                ? 'Essayez un autre nom ou mot-clé.'
                : filter === 'favorites'
                ? 'Appuyez sur l’étoile d’une discussion ou échangez régulièrement avec un contact pour le retrouver ici.'
                : 'Démarrez une discussion avec un contact inscrit ou créez vos notes personnelles.'}
            </p>
            {!search && filter !== 'favorites' && (
              <button
                type="button"
                onClick={onNewConversation}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium hover:opacity-90 transition-opacity"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Démarrer une discussion</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {showFavoritesSection && (
              <section
                aria-label="Conversations favorites"
                className={
                  regularRows.length > 0
                    ? 'pb-2 mb-2 border-b border-black/6 dark:border-white/8 space-y-0.5'
                    : 'space-y-0.5'
                }
              >
                <div className="px-2.5 pt-1 pb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B2D5C] dark:text-[#DFB5D5]">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                    <span>Favoris ({favoriteRows.length})</span>
                  </span>
                  <span className="text-[10px] text-[#7D7383] dark:text-[#8E8495]">
                    Épinglés & fréquents
                  </span>
                </div>
                {favoriteRows.map(({ conv, meta }) => {
                  const lastMsgMs = getTimestampMillis(conv.lastMessageAt || conv.updatedAt);
                  const hasUnread =
                    conv.id !== activeConversationId &&
                    Boolean(conv.lastMessageSenderId) &&
                    conv.lastMessageSenderId !== currentProfile.uid &&
                    lastMsgMs > (readMap[conv.id] || 0);
                  return (
                    <SidebarConversationItem
                      key={conv.id}
                      conv={conv}
                      meta={meta}
                      active={conv.id === activeConversationId}
                      viewerUid={currentProfile.uid}
                      draftPreview={draftsMap[conv.id] || ''}
                      isLocked={lockedIds.has(conv.id)}
                      hasUnread={hasUnread}
                      isManualFavorite={manualFavoriteSet.has(conv.id)}
                      isAutoFavorite={autoFavoriteSet.has(conv.id)}
                      interactionScore={interactionCounts[conv.id] || 0}
                      contactUids={contactUids}
                      globalAnimationsEnabled={globalAnimationsEnabled}
                      onSelectConversation={onSelectConversation}
                      onViewProfile={onViewProfile}
                      onToggleFavorite={onToggleFavorite}
                      onDismissAutoFavorite={onDismissAutoFavorite}
                    />
                  );
                })}
              </section>
            )}

            {regularRows.length > 0 && (
              <section aria-label="Autres discussions" className="space-y-0.5">
                {showFavoritesSection && (
                  <div className="px-2.5 pt-0.5 pb-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7D7383] dark:text-[#8E8495]">
                      Discussions récentes
                    </span>
                  </div>
                )}
                {regularRows.map(({ conv, meta }) => {
                  const lastMsgMs = getTimestampMillis(conv.lastMessageAt || conv.updatedAt);
                  const hasUnread =
                    conv.id !== activeConversationId &&
                    Boolean(conv.lastMessageSenderId) &&
                    conv.lastMessageSenderId !== currentProfile.uid &&
                    lastMsgMs > (readMap[conv.id] || 0);
                  return (
                    <SidebarConversationItem
                      key={conv.id}
                      conv={conv}
                      meta={meta}
                      active={conv.id === activeConversationId}
                      viewerUid={currentProfile.uid}
                      draftPreview={draftsMap[conv.id] || ''}
                      isLocked={lockedIds.has(conv.id)}
                      hasUnread={hasUnread}
                      isManualFavorite={manualFavoriteSet.has(conv.id)}
                      isAutoFavorite={autoFavoriteSet.has(conv.id)}
                      interactionScore={interactionCounts[conv.id] || 0}
                      contactUids={contactUids}
                      globalAnimationsEnabled={globalAnimationsEnabled}
                      onSelectConversation={onSelectConversation}
                      onViewProfile={onViewProfile}
                      onToggleFavorite={onToggleFavorite}
                      onDismissAutoFavorite={onDismissAutoFavorite}
                    />
                  );
                })}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}, areSidebarListPropsEqual);

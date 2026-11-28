import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../lib/firebase';
import { readSwrCache, writeSwrCache } from '../lib/mediaCache';
import { enqueueOfflineMutation } from '../lib/offlineQueue';
import type { ChatFavoritePrefs, Conversation } from '../types/prunelle';

interface LocalFavoritePrefs {
  favoriteIds: string[];
  dismissedAutoIds: string[];
  interactionCounts: Record<string, number>;
}

const EMPTY_PREFS: LocalFavoritePrefs = {
  favoriteIds: [],
  dismissedAutoIds: [],
  interactionCounts: {},
};

const MAX_FAVORITE_IDS = 50;
const MAX_DISMISSED_AUTO_IDS = 50;
const MAX_TRACKED_INTERACTIONS = 90;
const MAX_AUTO_FAVORITES = 4;
const AUTO_FAVORITE_MIN_SCORE = 2;

function sanitizePrefs(raw: Partial<ChatFavoritePrefs | LocalFavoritePrefs> | null | undefined): LocalFavoritePrefs {
  if (!raw || typeof raw !== 'object') return EMPTY_PREFS;
  const favoriteIds = Array.isArray(raw.favoriteIds)
    ? Array.from(new Set(raw.favoriteIds.filter((id): id is string => typeof id === 'string' && id.length > 0))).slice(0, MAX_FAVORITE_IDS)
    : [];
  const dismissedAutoIds = Array.isArray(raw.dismissedAutoIds)
    ? Array.from(new Set(raw.dismissedAutoIds.filter((id): id is string => typeof id === 'string' && id.length > 0))).slice(0, MAX_DISMISSED_AUTO_IDS)
    : [];
  const rawCounts = raw.interactionCounts && typeof raw.interactionCounts === 'object' ? raw.interactionCounts : {};
  const interactionCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawCounts)) {
    if (typeof k === 'string' && k.length > 0 && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      interactionCounts[k] = Math.floor(v);
    }
  }
  return { favoriteIds, dismissedAutoIds, interactionCounts };
}

function pruneInteractionCounts(
  counts: Record<string, number>,
  protectedIds: Set<string>
): Record<string, number> {
  const entries = Object.entries(counts);
  if (entries.length <= MAX_TRACKED_INTERACTIONS) return counts;
  entries.sort((a, b) => {
    const aProt = protectedIds.has(a[0]) ? 1 : 0;
    const bProt = protectedIds.has(b[0]) ? 1 : 0;
    if (aProt !== bProt) return bProt - aProt;
    return b[1] - a[1];
  });
  const pruned: Record<string, number> = {};
  for (const [k, v] of entries.slice(0, MAX_TRACKED_INTERACTIONS)) {
    pruned[k] = v;
  }
  return pruned;
}

export function useFavoriteConversations(
  uid: string | undefined,
  conversations: Conversation[]
) {
  const [prefs, setPrefs] = useState<LocalFavoritePrefs>(() => {
    if (!uid) return EMPTY_PREFS;
    const cached = readSwrCache<LocalFavoritePrefs>(`prunelle_swr_chat_prefs_${uid}`, 60_000);
    return sanitizePrefs(cached?.data);
  });

  const prefsRef = useRef<LocalFavoritePrefs>(prefs);
  prefsRef.current = prefs;
  const sessionOpenedIdsRef = useRef<Set<string>>(new Set());
  const writeDebounceRef = useRef<number | null>(null);

  const persistToFirestore = useCallback(
    async (targetUid: string, nextPrefs: LocalFavoritePrefs) => {
      const payload = {
        ownerId: targetUid,
        favoriteIds: nextPrefs.favoriteIds.slice(0, MAX_FAVORITE_IDS),
        dismissedAutoIds: nextPrefs.dismissedAutoIds.slice(0, MAX_DISMISSED_AUTO_IDS),
        interactionCounts: pruneInteractionCounts(
          nextPrefs.interactionCounts,
          new Set(nextPrefs.favoriteIds)
        ),
      };

      writeSwrCache(`prunelle_swr_chat_prefs_${targetUid}`, {
        favoriteIds: payload.favoriteIds,
        dismissedAutoIds: payload.dismissedAutoIds,
        interactionCounts: payload.interactionCounts,
      });

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueOfflineMutation({
          uid: targetUid,
          kind: 'chat_favorite_prefs',
          payload: {
            favoriteIds: payload.favoriteIds,
            dismissedAutoIds: payload.dismissedAutoIds,
            interactionCounts: payload.interactionCounts,
          },
        });
        return;
      }

      try {
        await setDoc(doc(db, 'users', targetUid, 'chatPrefs', 'favorites'), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isOfflineFirestoreError(err)) {
          enqueueOfflineMutation({
            uid: targetUid,
            kind: 'chat_favorite_prefs',
            payload: {
              favoriteIds: payload.favoriteIds,
              dismissedAutoIds: payload.dismissedAutoIds,
              interactionCounts: payload.interactionCounts,
            },
          });
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${targetUid}/chatPrefs/favorites`);
      }
    },
    []
  );

  useEffect(() => {
    sessionOpenedIdsRef.current.clear();
    if (!uid) {
      setPrefs(EMPTY_PREFS);
      return;
    }

    const cacheKey = `prunelle_swr_chat_prefs_${uid}`;
    const swr = readSwrCache<LocalFavoritePrefs>(cacheKey, 60_000);
    if (swr?.data) {
      setPrefs(sanitizePrefs(swr.data));
    } else {
      setPrefs(EMPTY_PREFS);
    }

    const prefRef = doc(db, 'users', uid, 'chatPrefs', 'favorites');

    if ((!swr || swr.isStale) && typeof navigator !== 'undefined' && navigator.onLine) {
      getDoc(prefRef)
        .then((snap) => {
          if (snap.exists()) {
            const clean = sanitizePrefs(snap.data() as ChatFavoritePrefs);
            setPrefs(clean);
            writeSwrCache(cacheKey, clean);
          }
        })
        .catch(() => {});
    }

    const unsub = onSnapshot(
      prefRef,
      (snap) => {
        if (!snap.exists()) return;
        const clean = sanitizePrefs(snap.data() as ChatFavoritePrefs);
        setPrefs(clean);
        writeSwrCache(cacheKey, clean);
      },
      (err) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.GET, `users/${uid}/chatPrefs/favorites`);
        }
      }
    );

    return () => {
      unsub();
      if (writeDebounceRef.current !== null) {
        window.clearTimeout(writeDebounceRef.current);
        writeDebounceRef.current = null;
      }
    };
  }, [uid]);

  const toggleFavorite = useCallback(
    (conversationId: string) => {
      if (!uid || !conversationId) return;
      const cur = prefsRef.current;
      const isCurrentlyManual = cur.favoriteIds.includes(conversationId);
      const nextFavoriteIds = isCurrentlyManual
        ? cur.favoriteIds.filter((id) => id !== conversationId)
        : [conversationId, ...cur.favoriteIds].slice(0, MAX_FAVORITE_IDS);

      let nextDismissed = cur.dismissedAutoIds;
      if (isCurrentlyManual) {
        // Removing a manual favorite also prevents it from bouncing right back as an auto-favorite
        if (!nextDismissed.includes(conversationId)) {
          nextDismissed = [conversationId, ...nextDismissed].slice(0, MAX_DISMISSED_AUTO_IDS);
        }
      } else {
        // Starring explicitly clears any previous auto-favorite dismissal
        nextDismissed = nextDismissed.filter((id) => id !== conversationId);
      }

      const next: LocalFavoritePrefs = {
        favoriteIds: nextFavoriteIds,
        dismissedAutoIds: nextDismissed,
        interactionCounts: cur.interactionCounts,
      };
      setPrefs(next);
      void persistToFirestore(uid, next);
    },
    [persistToFirestore, uid]
  );

  const dismissAutoFavorite = useCallback(
    (conversationId: string) => {
      if (!uid || !conversationId) return;
      const cur = prefsRef.current;
      if (cur.dismissedAutoIds.includes(conversationId)) return;
      const next: LocalFavoritePrefs = {
        favoriteIds: cur.favoriteIds.filter((id) => id !== conversationId),
        dismissedAutoIds: [conversationId, ...cur.dismissedAutoIds].slice(0, MAX_DISMISSED_AUTO_IDS),
        interactionCounts: cur.interactionCounts,
      };
      setPrefs(next);
      void persistToFirestore(uid, next);
    },
    [persistToFirestore, uid]
  );

  const recordInteraction = useCallback(
    (conversationId: string, weight = 1, options?: { oncePerSession?: boolean }) => {
      if (!uid || !conversationId) return;
      if (options?.oncePerSession) {
        if (sessionOpenedIdsRef.current.has(conversationId)) return;
        sessionOpenedIdsRef.current.add(conversationId);
      }

      const cur = prefsRef.current;
      const currentScore = cur.interactionCounts[conversationId] || 0;
      const updatedCounts = pruneInteractionCounts(
        {
          ...cur.interactionCounts,
          [conversationId]: Math.min(999_999, currentScore + Math.max(1, Math.round(weight))),
        },
        new Set(cur.favoriteIds)
      );

      const next: LocalFavoritePrefs = {
        favoriteIds: cur.favoriteIds,
        dismissedAutoIds: cur.dismissedAutoIds,
        interactionCounts: updatedCounts,
      };
      setPrefs(next);
      writeSwrCache(`prunelle_swr_chat_prefs_${uid}`, next);

      // Debounce rapid bursts of messages/events into a single Firestore write
      if (writeDebounceRef.current !== null) {
        window.clearTimeout(writeDebounceRef.current);
      }
      writeDebounceRef.current = window.setTimeout(() => {
        writeDebounceRef.current = null;
        void persistToFirestore(uid, prefsRef.current);
      }, 650);
    },
    [persistToFirestore, uid]
  );

  // Compute top frequent non-archived contacts/conversations to promote automatically into "Favoris"
  const autoFavoriteIds = useMemo(() => {
    if (!uid || conversations.length === 0) return [];
    const manualSet = new Set(prefs.favoriteIds);
    const dismissedSet = new Set(prefs.dismissedAutoIds);

    const candidates = conversations
      .filter((c) => {
        if (manualSet.has(c.id) || dismissedSet.has(c.id)) return false;
        if ((c.archivedBy || []).includes(uid)) return false;
        // Prioritize direct contacts (and allow any non-saved active conversation with repeated interactions)
        if (c.type === 'saved') return false;
        const score = prefs.interactionCounts[c.id] || 0;
        return score >= AUTO_FAVORITE_MIN_SCORE;
      })
      .sort((a, b) => {
        const diff =
          (prefs.interactionCounts[b.id] || 0) - (prefs.interactionCounts[a.id] || 0);
        if (diff !== 0) return diff;
        // Favor direct contacts slightly on tie
        if (a.type === 'direct' && b.type !== 'direct') return -1;
        if (b.type === 'direct' && a.type !== 'direct') return 1;
        return 0;
      })
      .slice(0, MAX_AUTO_FAVORITES)
      .map((c) => c.id);

    return candidates;
  }, [conversations, prefs.dismissedAutoIds, prefs.favoriteIds, prefs.interactionCounts, uid]);

  return {
    favoriteIds: prefs.favoriteIds,
    autoFavoriteIds,
    dismissedAutoIds: prefs.dismissedAutoIds,
    interactionCounts: prefs.interactionCounts,
    toggleFavorite,
    dismissAutoFavorite,
    recordInteraction,
  };
}

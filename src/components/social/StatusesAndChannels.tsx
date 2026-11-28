import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { authFetch } from '../../lib/apiClient';
import {
  BarChart3,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  Heart,
  Image as ImageIcon,
  Loader2,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Send,
  Share2,
  Smile,
  Trash2,
  UserMinus,
  Users,
  Vote,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  db,
  formatRelativeDay,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  compressStatusVideo,
  generateVideoThumbnailAndMeta,
  inferMediaTypeFromFile,
  uploadMediaFile,
  validateSelectedMediaFile,
} from '../../lib/mediaUtils';
import {
  getConsultedStatusIds,
  markStatusConsultedLocal,
  peekCachedMediaUrl,
  prefetchMediaUrls,
} from '../../lib/mediaCache';
import { emitNotificationToUser } from '../../lib/notifications';
import {
  BUILTIN_ANIMATED_EMOJIS,
  isAnimatedReactionToken,
} from '../../lib/animatedEmojis';
import type {
  Channel,
  ChannelJoinRequest,
  ChannelPoll,
  ChannelPost,
  ChannelStatus,
  ChannelSubscriber,
  Conversation,
  StatusAnimatedSticker,
  StatusItem,
  StatusMusicTrack,
  UserPublicProfile,
} from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';
import { AnimatedEmojiRenderer } from '../common/AnimatedEmojiRenderer';

const STATUS_COLORS = ['#6B2D5C', '#1E3A5F', '#1E4D3B', '#5A3825', '#27242E'];
const REACTIONS = ['❤️', '👏', '🔥', '😮'];

interface StatusesAndChannelsProps {
  currentProfile: UserPublicProfile;
  conversations: Conversation[];
  usersMap?: Record<string, UserPublicProfile>;
  contactUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  lockedView?: 'statuses' | 'channels';
  onShareToConversation: (conversationId: string, text: string) => Promise<void>;
}

export function StatusesAndChannels({
  currentProfile,
  conversations,
  usersMap = {},
  contactUids,
  globalAnimationsEnabled = true,
  lockedView,
  onShareToConversation,
}: StatusesAndChannelsProps) {
  const [subTab, setSubTab] = useState<'statuses' | 'channels'>(lockedView || 'statuses');
  const activeTab: 'statuses' | 'channels' = lockedView || subTab;

  // Statuses
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [activeStatus, setActiveStatus] = useState<StatusItem | null>(null);
  const [consultedIds, setConsultedIds] = useState<Set<string>>(() =>
    getConsultedStatusIds(currentProfile.uid)
  );
  const [statusProgress, setStatusProgress] = useState(0);
  const [statusPaused, setStatusPaused] = useState(false);
  const [statusReplyText, setStatusReplyText] = useState('');
  const [statusReplySent, setStatusReplySent] = useState(false);
  const [showCreateStatus, setShowCreateStatus] = useState(false);
  const [statusCaption, setStatusCaption] = useState('');
  const [statusBg, setStatusBg] = useState(STATUS_COLORS[0]);
  const [statusFile, setStatusFile] = useState<File | null>(null);
  const [statusPreviewUrl, setStatusPreviewUrl] = useState<string | null>(null);
  const [statusPreviewKind, setStatusPreviewKind] = useState<'image' | 'video'>('image');
  const [statusPreviewPoster, setStatusPreviewPoster] = useState<string | null>(null);
  const [statusMediaSummary, setStatusMediaSummary] = useState<string | null>(null);
  const [statusPreviewError, setStatusPreviewError] = useState<string | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [statusStage, setStatusStage] = useState<string>('');
  const [showStatusViewers, setShowStatusViewers] = useState(false);

  // Status Music API & Animated Sticker state
  const [showMusicPicker, setShowMusicPicker] = useState(false);
  const [musicQuery, setMusicQuery] = useState('');
  const [musicResults, setMusicResults] = useState<StatusMusicTrack[]>([]);
  const [musicLoading, setMusicLoading] = useState(false);
  const [selectedMusic, setSelectedMusic] = useState<StatusMusicTrack | null>(null);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [selectedSticker, setSelectedSticker] = useState<StatusAnimatedSticker | null>(null);
  const [previewPlayingUrl, setPreviewPlayingUrl] = useState<string | null>(null);
  const [viewerMuted, setViewerMuted] = useState(false);
  const [viewerVideoError, setViewerVideoError] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const statusVideoRef = useRef<HTMLVideoElement | null>(null);
  const checkedSubChannelsRef = useRef<Set<string>>(new Set());

  // Channels
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelFilter, setChannelFilter] = useState<'all' | 'public' | 'private' | 'mine'>('all');
  const [subscribedChannelIds, setSubscribedChannelIds] = useState<Set<string>>(new Set());
  const [activeChannel, setActiveChannel] = useState<Channel | null>(null);
  const [channelPosts, setChannelPosts] = useState<ChannelPost[]>([]);
  const [channelPolls, setChannelPolls] = useState<ChannelPoll[]>([]);
  const [channelStatuses, setChannelStatuses] = useState<ChannelStatus[]>([]);
  const [channelJoinRequests, setChannelJoinRequests] = useState<ChannelJoinRequest[]>([]);
  const [myJoinRequestStatus, setMyJoinRequestStatus] = useState<'none' | 'pending' | 'approved' | 'declined'>('none');
  const [channelSubscribers, setChannelSubscribers] = useState<ChannelSubscriber[]>([]);
  const [showSubscribersModal, setShowSubscribersModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Oui\nNon');
  const [activeChannelStatus, setActiveChannelStatus] = useState<ChannelStatus | null>(null);
  const [showChannelStatusForm, setShowChannelStatusForm] = useState(false);
  const [chStatusCaption, setChStatusCaption] = useState('');
  const [chStatusBg, setChStatusBg] = useState(STATUS_COLORS[0]);
  const [chStatusFile, setChStatusFile] = useState<File | null>(null);
  const [chStatusPreviewUrl, setChStatusPreviewUrl] = useState<string | null>(null);
  const [chStatusPreviewKind, setChStatusPreviewKind] = useState<'image' | 'video'>('image');
  const [chStatusSubmitting, setChStatusSubmitting] = useState(false);
  const [showChannelStats, setShowChannelStats] = useState(false);
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelHandle, setNewChannelHandle] = useState('');
  const [newChannelDesc, setNewChannelDesc] = useState('');
  const [newChannelIsPublic, setNewChannelIsPublic] = useState(true);
  const [postText, setPostText] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [postScheduleAt, setPostScheduleAt] = useState('');

  // Share modal
  const [sharePayload, setSharePayload] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!statusFile) {
      setStatusPreviewUrl(null);
      setStatusPreviewPoster(null);
      setStatusMediaSummary(null);
      setStatusPreviewError(null);
      return;
    }
    let cancelled = false;
    const url = URL.createObjectURL(statusFile);
    setStatusPreviewUrl(url);
    setStatusPreviewPoster(null);
    setStatusPreviewError(null);
    const sizeMb = (statusFile.size / (1024 * 1024)).toFixed(1);
    setStatusMediaSummary(`${sizeMb} Mo`);

    void inferMediaTypeFromFile(statusFile).then(async (mime) => {
      if (cancelled) return;
      const isVid = mime.startsWith('video/');
      setStatusPreviewKind(isVid ? 'video' : 'image');
      if (isVid) {
        try {
          const meta = await generateVideoThumbnailAndMeta(statusFile);
          if (cancelled) return;
          if (meta.posterDataUrl) setStatusPreviewPoster(meta.posterDataUrl);
          const durStr = meta.durationSec > 0 ? ` · ${Math.round(meta.durationSec)}s` : '';
          setStatusMediaSummary(`Vidéo${durStr} · ${sizeMb} Mo`);
        } catch {
          if (!cancelled) {
            setStatusMediaSummary(
              `Vidéo · ${sizeMb} Mo (optimisation serveur automatique à la publication)`
            );
          }
        }
      } else {
        setStatusMediaSummary(`Photo · ${sizeMb} Mo`);
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [statusFile]);

  useEffect(() => {
    if (!chStatusFile) {
      setChStatusPreviewUrl(null);
      return;
    }
    let cancelled = false;
    const url = URL.createObjectURL(chStatusFile);
    setChStatusPreviewUrl(url);
    void inferMediaTypeFromFile(chStatusFile).then((mime) => {
      if (!cancelled) {
        setChStatusPreviewKind(mime.startsWith('video/') ? 'video' : 'image');
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [chStatusFile]);

  // Subscribe to active statuses (non-expired)
  useEffect(() => {
    const q = query(
      collection(db, 'statuses'),
      where('audience', '==', 'public'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const items = snap.docs
          .map((d) => d.data() as StatusItem)
          .filter((s) => {
            const exp =
              s.expiresAt instanceof Date
                ? s.expiresAt.getTime()
                : (s.expiresAt as Timestamp)?.toMillis?.() || nowMs + 1000;
            return exp > nowMs;
          });
        setStatuses(items);
        // Prefetch status media silently into Cache API so re-views are instant
        prefetchMediaUrls(items.slice(0, 12).map((s) => s.mediaUrl));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'statuses');
        }
      }
    );
    return () => unsub();
  }, []);

  // Subscribe to channels (public + private)
  useEffect(() => {
    const q = query(
      collection(db, 'channels'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Channel);
        setChannels(list);
        setActiveChannel((prev) => (prev ? list.find((c) => c.id === prev.id) || prev : null));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'channels');
        }
      }
    );
    return () => unsub();
  }, []);

  // Check subscription state once per unloaded channel ID (avoids N+1 onSnapshot listeners)
  useEffect(() => {
    const unchecked = channels.filter((ch) => !checkedSubChannelsRef.current.has(ch.id));
    if (unchecked.length === 0) return;

    let cancelled = false;
    unchecked.forEach((ch) => checkedSubChannelsRef.current.add(ch.id));

    Promise.all(
      unchecked.map(async (ch) => {
        try {
          const snap = await getDoc(doc(db, 'channels', ch.id, 'subscribers', currentProfile.uid));
          return { id: ch.id, subscribed: snap.exists() };
        } catch {
          return { id: ch.id, subscribed: false };
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setSubscribedChannelIds((prev) => {
        const next = new Set(prev);
        results.forEach(({ id, subscribed }) => {
          if (subscribed) next.add(id);
          else next.delete(id);
        });
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [channels, currentProfile.uid]);

  // Subscribe to posts, polls, statuses, join requests & subscribers of active channel
  useEffect(() => {
    if (!activeChannel) {
      setChannelPosts([]);
      setChannelPolls([]);
      setChannelStatuses([]);
      setChannelJoinRequests([]);
      setChannelSubscribers([]);
      setMyJoinRequestStatus('none');
      return;
    }

    const q = query(
      collection(db, 'channels', activeChannel.id, 'posts'),
      where('channelId', '==', activeChannel.id),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setChannelPosts(snap.docs.map((d) => d.data() as ChannelPost));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `channels/${activeChannel.id}/posts`);
        }
      }
    );

    const pollsQ = query(
      collection(db, 'channels', activeChannel.id, 'polls'),
      where('channelId', '==', activeChannel.id),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const unsubPolls = onSnapshot(
      pollsQ,
      (snap) => {
        setChannelPolls(snap.docs.map((d) => d.data() as ChannelPoll));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `channels/${activeChannel.id}/polls`);
        }
      }
    );

    const statusQ = query(
      collection(db, 'channels', activeChannel.id, 'statuses'),
      where('channelId', '==', activeChannel.id),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const unsubStatuses = onSnapshot(
      statusQ,
      (snap) => {
        const nowMs = Date.now();
        const items = snap.docs
          .map((d) => d.data() as ChannelStatus)
          .filter((s) => {
            const exp =
              s.expiresAt instanceof Date
                ? s.expiresAt.getTime()
                : (s.expiresAt as Timestamp)?.toMillis?.() || nowMs + 1000;
            return exp > nowMs;
          });
        setChannelStatuses(items);
        setActiveChannelStatus((prev) =>
          prev ? items.find((item) => item.id === prev.id) || null : null
        );
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `channels/${activeChannel.id}/statuses`);
        }
      }
    );

    // Join requests: owner sees all channel join requests; requester sees their own
    const isOwner = activeChannel.ownerId === currentProfile.uid;
    const reqQ = isOwner
      ? query(
          collection(db, 'channels', activeChannel.id, 'joinRequests'),
          where('channelId', '==', activeChannel.id),
          where('channelOwnerId', '==', currentProfile.uid),
          limit(40)
        )
      : query(
          collection(db, 'channels', activeChannel.id, 'joinRequests'),
          where('channelId', '==', activeChannel.id),
          where('requesterId', '==', currentProfile.uid),
          limit(5)
        );
    const unsubJoinReqs = onSnapshot(
      reqQ,
      (snap) => {
        const reqs = snap.docs.map((d) => d.data() as ChannelJoinRequest);
        setChannelJoinRequests(reqs);
        if (!isOwner) {
          const mine = reqs[0];
          setMyJoinRequestStatus(mine ? mine.status : 'none');
        }
      },
      () => {}
    );

    // Owner subscriber list
    let unsubSubs: (() => void) | null = null;
    if (isOwner) {
      const subsQ = query(
        collection(db, 'channels', activeChannel.id, 'subscribers'),
        where('channelId', '==', activeChannel.id),
        where('channelOwnerId', '==', currentProfile.uid),
        limit(100)
      );
      unsubSubs = onSnapshot(
        subsQ,
        (snap) => {
          setChannelSubscribers(snap.docs.map((d) => d.data() as ChannelSubscriber));
        },
        () => {}
      );
    } else {
      setChannelSubscribers([]);
    }

    return () => {
      unsub();
      unsubPolls();
      unsubStatuses();
      unsubJoinReqs();
      unsubSubs?.();
    };
  }, [activeChannel?.id, activeChannel?.ownerId, currentProfile.uid]);

  const stopAudioPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    setPreviewPlayingUrl(null);
  };

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  const toggleAudioPreview = (url: string) => {
    if (!url) return;
    if (previewPlayingUrl === url && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setPreviewPlayingUrl(null);
      return;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    audioRef.current.pause();
    audioRef.current.src = url;
    audioRef.current.muted = false;
    audioRef.current.onended = () => setPreviewPlayingUrl(null);
    audioRef.current.play().catch(() => {});
    setPreviewPlayingUrl(url);
  };

  const searchMusicTracks = async (overrideTerm?: string) => {
    const q = (overrideTerm ?? musicQuery).trim() || 'afrobeats';
    setMusicLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/music/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Recherche musicale impossible.');
      setMusicResults(Array.isArray(data.tracks) ? data.tracks : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur API musicale.');
    } finally {
      setMusicLoading(false);
    }
  };

  const handlePublishStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusCaption.trim() && !statusFile && !selectedSticker) return;
    setError(null);
    setStatusSubmitting(true);
    setStatusStage('Préparation du statut...');
    try {
      const statusId = generateSafeId('st');
      let mediaType: 'image' | 'video' | 'text' = 'text';
      let mediaUrl: string | undefined;

      if (statusFile) {
        const validation = await validateSelectedMediaFile(statusFile, {
          maxVideoBytes: 35 * 1024 * 1024,
          maxImageBytes: 15 * 1024 * 1024,
        });
        if (!validation.ok) {
          throw new Error(validation.error || 'Fichier média non pris en charge.');
        }

        const resolvedMime = validation.mimeType;
        const isVideo = validation.kind === 'video';
        mediaType = isVideo ? 'video' : 'image';

        let uploadPayload: Blob = statusFile;
        let finalMime = resolvedMime;
        let needsServerRelay = isVideo;

        if (isVideo) {
          const processed = await compressStatusVideo(statusFile, {
            onStage: (stage) => setStatusStage(stage),
          });
          uploadPayload = processed.blob;
          finalMime = processed.mimeType || resolvedMime;
          needsServerRelay = Boolean(processed.needsServerTranscode || isVideo);
          setStatusStage(
            processed.needsServerTranscode
              ? 'Conversion vidéo sur le serveur...'
              : 'Envoi de la vidéo...'
          );
        } else {
          setStatusStage('Envoi de la photo...');
        }

        const uploaded = await uploadMediaFile(
          uploadPayload,
          `statuses/${currentProfile.uid}/${statusId}`,
          finalMime,
          { preferServerRelay: needsServerRelay }
        );
        mediaUrl = uploaded.url;
      }

      setStatusStage('Publication...');
      const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const payload: Record<string, unknown> = {
        id: statusId,
        authorId: currentProfile.uid,
        authorName: currentProfile.displayName,
        mediaType,
        caption: statusCaption.trim().slice(0, 500),
        backgroundColor: statusBg,
        audience: 'public',
        reactions: {},
        viewerIds: [currentProfile.uid],
        expiresAt: Timestamp.fromDate(expiresDate),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentProfile.photoURL) payload.authorPhotoURL = currentProfile.photoURL;
      if (mediaUrl) payload.mediaUrl = mediaUrl;
      if (selectedMusic) {
        payload.musicTrack = {
          trackId: String(selectedMusic.trackId).slice(0, 80),
          title: selectedMusic.title.slice(0, 100),
          artist: selectedMusic.artist.slice(0, 80),
          coverUrl: (selectedMusic.coverUrl || '').slice(0, 300),
          previewUrl: selectedMusic.previewUrl.slice(0, 400),
        };
      }
      if (selectedSticker) {
        payload.animatedSticker = {
          token: selectedSticker.token.slice(0, 80),
          label: selectedSticker.label.slice(0, 60),
          position: selectedSticker.position,
        };
      }

      await setDoc(doc(db, 'statuses', statusId), payload);
      stopAudioPreview();
      setStatusCaption('');
      setStatusFile(null);
      setSelectedMusic(null);
      setSelectedSticker(null);
      setShowMusicPicker(false);
      setShowStickerPicker(false);
      setShowCreateStatus(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de publier le statut.');
    } finally {
      setStatusSubmitting(false);
      setStatusStage('');
    }
  };

  const openStatusViewer = useCallback(
    async (st: StatusItem) => {
      setActiveStatus(st);
      setStatusProgress(0);
      setStatusPaused(false);
      setStatusReplyText('');
      setStatusReplySent(false);
      setViewerMuted(false);
      setViewerVideoError(false);

      const updatedLocal = markStatusConsultedLocal(currentProfile.uid, st.id);
      setConsultedIds(new Set(updatedLocal));

      if (st.musicTrack?.previewUrl) {
        if (!audioRef.current) audioRef.current = new Audio();
        audioRef.current.pause();
        audioRef.current.src = st.musicTrack.previewUrl;
        audioRef.current.muted = false;
        audioRef.current.loop = true;
        audioRef.current.play().catch(() => {});
        setPreviewPlayingUrl(st.musicTrack.previewUrl);
      } else {
        stopAudioPreview();
      }
      if (!st.viewerIds.includes(currentProfile.uid) && st.viewerIds.length < 100) {
        updateDoc(doc(db, 'statuses', st.id), {
          viewerIds: [...st.viewerIds, currentProfile.uid],
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [currentProfile.uid]
  );

  const closeStatusViewer = useCallback(() => {
    stopAudioPreview();
    setActiveStatus(null);
    setStatusProgress(0);
    setStatusPaused(false);
  }, []);

  const goToAdjacentStatus = useCallback(
    (delta: -1 | 1) => {
      if (!activeStatus || statuses.length === 0) return;
      const idx = statuses.findIndex((s) => s.id === activeStatus.id);
      if (idx === -1) {
        closeStatusViewer();
        return;
      }
      const nextIdx = idx + delta;
      if (nextIdx >= 0 && nextIdx < statuses.length) {
        void openStatusViewer(statuses[nextIdx]);
      } else if (delta === 1) {
        closeStatusViewer();
      }
    },
    [activeStatus, statuses, openStatusViewer, closeStatusViewer]
  );

  // Automatic status playback progress bar & auto-advance (paused for video or user pause)
  useEffect(() => {
    if (!activeStatus || statusPaused || activeStatus.mediaType === 'video') return;
    const durationMs = 6000;
    const startMs = performance.now() - (statusProgress / 100) * durationMs;
    let rafId = 0;

    const step = (now: number) => {
      if (document.hidden) {
        rafId = requestAnimationFrame(step);
        return;
      }
      const pct = Math.min(100, ((now - startMs) / durationMs) * 100);
      setStatusProgress(pct);
      if (pct >= 100) {
        goToAdjacentStatus(1);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [activeStatus?.id, statusPaused, activeStatus?.mediaType, goToAdjacentStatus]);

  useEffect(() => {
    if (!activeStatus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeStatusViewer();
      else if (e.key === 'ArrowRight') goToAdjacentStatus(1);
      else if (e.key === 'ArrowLeft') goToAdjacentStatus(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeStatus, closeStatusViewer, goToAdjacentStatus]);

  const reactToStatus = async (st: StatusItem, emoji: string) => {
    const next = { ...st.reactions, [currentProfile.uid]: emoji };
    try {
      await updateDoc(doc(db, 'statuses', st.id), {
        reactions: next,
        updatedAt: serverTimestamp(),
      });
      setActiveStatus((prev) => (prev && prev.id === st.id ? { ...prev, reactions: next } : prev));
      if (st.authorId !== currentProfile.uid) {
        void emitNotificationToUser({
          recipientId: st.authorId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'status_reaction',
          title: `${currentProfile.displayName} a réagi à votre statut`,
          body: `${emoji} sur « ${st.caption?.slice(0, 80) || 'Votre statut'} »`,
          targetSection: 'updates',
          targetId: st.id,
          dedupeKey: `st_react_${st.id}_${currentProfile.uid}_${emoji}`,
        });
      }
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `statuses/${st.id}`);
      }
    }
  };

  const handleReplyToStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStatus || !statusReplyText.trim()) return;
    const replyBody = statusReplyText.trim();
    const authorId = activeStatus.authorId;

    // Find direct conversation with the status author, or create one automatically
    let targetConv = conversations.find(
      (c) => c.type === 'direct' && c.participantIds.includes(authorId)
    );
    if (!targetConv && authorId !== currentProfile.uid) {
      const convId = generateSafeId('conv');
      const newConv: Record<string, unknown> = {
        id: convId,
        type: 'direct',
        participantIds: [currentProfile.uid, authorId],
        participantNames: {
          [currentProfile.uid]: currentProfile.displayName,
          [authorId]: activeStatus.authorName,
        },
        createdBy: currentProfile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'conversations', convId), newConv);
        targetConv = {
          ...(newConv as unknown as Conversation),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      } catch {
        // Fallback if unable to create
      }
    }

    if (targetConv) {
      const quote = activeStatus.caption
        ? `[Réponse au statut : "${activeStatus.caption.slice(0, 60)}"] ${replyBody}`
        : `[Réponse à votre statut] ${replyBody}`;
      await onShareToConversation(targetConv.id, quote);
    }

    if (authorId !== currentProfile.uid) {
      await emitNotificationToUser({
        recipientId: authorId,
        senderId: currentProfile.uid,
        senderName: currentProfile.displayName,
        senderPhotoURL: currentProfile.photoURL,
        type: 'status_reply',
        title: `${currentProfile.displayName} a répondu à votre statut`,
        body: replyBody.slice(0, 160),
        targetSection: targetConv ? 'chats' : 'updates',
        targetId: targetConv?.id || activeStatus.id,
        dedupeKey: `st_reply_${activeStatus.id}_${currentProfile.uid}_${Date.now()}`,
      });
    }

    setStatusReplyText('');
    setStatusReplySent(true);
    window.setTimeout(() => setStatusReplySent(false), 2600);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newChannelName.trim().slice(0, 80);
    if (cleanName.length < 2) return;
    setError(null);

    const rawHandle = newChannelHandle
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/[^a-z0-9._-]/g, '');
    const normalizedHandle = rawHandle ? `@${rawHandle.slice(0, 48)}` : '';
    const normName = cleanName.toLowerCase();

    const conflict = channels.find(
      (c) =>
        (normalizedHandle && c.handle?.toLowerCase() === normalizedHandle) ||
        (c.verified && c.name.trim().toLowerCase() === normName)
    );
    if (conflict) {
      setError(
        conflict.verified
          ? `Ce nom correspond déjà à la chaîne vérifiée « ${conflict.name} ». Choisissez un nom distinct.`
          : `L'identifiant ${normalizedHandle} est déjà utilisé par une autre chaîne.`
      );
      return;
    }

    const chId = generateSafeId('ch');
    const payload: Record<string, unknown> = {
      id: chId,
      name: cleanName,
      description: newChannelDesc.trim().slice(0, 400),
      ownerId: currentProfile.uid,
      ownerName: currentProfile.displayName,
      isPublic: newChannelIsPublic,
      verified: false,
      subscriberCount: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (normalizedHandle) payload.handle = normalizedHandle;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'channels', chId), payload);
      const subData: Record<string, unknown> = {
        uid: currentProfile.uid,
        channelId: chId,
        channelOwnerId: currentProfile.uid,
        subscriberName: currentProfile.displayName,
        joinedAt: serverTimestamp(),
      };
      if (currentProfile.photoURL) subData.subscriberPhotoURL = currentProfile.photoURL;
      batch.set(doc(db, 'channels', chId, 'subscribers', currentProfile.uid), subData);
      await batch.commit();
      setSubscribedChannelIds((prev) => new Set(prev).add(chId));
      setNewChannelName('');
      setNewChannelHandle('');
      setNewChannelDesc('');
      setNewChannelIsPublic(true);
      setShowCreateChannel(false);
      setActiveChannel({
        id: chId,
        name: cleanName,
        handle: normalizedHandle || undefined,
        description: newChannelDesc.trim().slice(0, 400),
        ownerId: currentProfile.uid,
        ownerName: currentProfile.displayName,
        isPublic: newChannelIsPublic,
        verified: false,
        subscriberCount: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création de la chaîne.');
    }
  };

  const requestPrivateChannelJoin = async (ch: Channel) => {
    setError(null);
    const reqId = `jr_${currentProfile.uid}`;
    try {
      const reqPayload: Record<string, unknown> = {
        id: reqId,
        channelId: ch.id,
        channelOwnerId: ch.ownerId,
        requesterId: currentProfile.uid,
        requesterName: currentProfile.displayName,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentProfile.photoURL) reqPayload.requesterPhotoURL = currentProfile.photoURL;
      await setDoc(doc(db, 'channels', ch.id, 'joinRequests', reqId), reqPayload);
      setMyJoinRequestStatus('pending');
      if (ch.ownerId !== currentProfile.uid) {
        void emitNotificationToUser({
          recipientId: ch.ownerId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'channel_subscriber',
          title: `Demande d'adhésion · ${ch.name}`,
          body: `${currentProfile.displayName} souhaite rejoindre votre chaîne privée.`,
          targetSection: 'updates',
          targetId: ch.id,
          dedupeKey: `ch_jr_${ch.id}_${currentProfile.uid}`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'envoyer la demande.");
    }
  };

  const reviewChannelJoinRequest = async (
    ch: Channel,
    req: ChannelJoinRequest,
    decision: 'approved' | 'declined'
  ) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'channels', ch.id, 'joinRequests', req.id), {
        status: decision,
        updatedAt: serverTimestamp(),
      });
      if (decision === 'approved') {
        const subData: Record<string, unknown> = {
          uid: req.requesterId,
          channelId: ch.id,
          channelOwnerId: ch.ownerId,
          subscriberName: req.requesterName,
          joinedAt: serverTimestamp(),
        };
        if (req.requesterPhotoURL) subData.subscriberPhotoURL = req.requesterPhotoURL;
        batch.set(doc(db, 'channels', ch.id, 'subscribers', req.requesterId), subData);
        batch.update(doc(db, 'channels', ch.id), {
          subscriberCount: ch.subscriberCount + 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      if (decision === 'approved') {
        void emitNotificationToUser({
          recipientId: req.requesterId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'channel_subscriber',
          title: `Adhésion acceptée · ${ch.name}`,
          body: `Vous êtes désormais abonné(e) à la chaîne privée ${ch.name}.`,
          targetSection: 'updates',
          targetId: ch.id,
          dedupeKey: `ch_jr_ok_${ch.id}_${req.requesterId}`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du traitement de la demande.');
    }
  };

  const removeChannelSubscriber = async (ch: Channel, sub: ChannelSubscriber) => {
    if (ch.ownerId !== currentProfile.uid || sub.uid === ch.ownerId) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'channels', ch.id, 'subscribers', sub.uid));
      batch.update(doc(db, 'channels', ch.id), {
        subscriberCount: Math.max(1, ch.subscriberCount - 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de retirer cet abonné.');
    }
  };

  const toggleChannelSubscription = async (ch: Channel) => {
    const isSub = subscribedChannelIds.has(ch.id);
    if (!isSub && !ch.isPublic && ch.ownerId !== currentProfile.uid) {
      await requestPrivateChannelJoin(ch);
      return;
    }

    const batch = writeBatch(db);
    const subRef = doc(db, 'channels', ch.id, 'subscribers', currentProfile.uid);
    const chRef = doc(db, 'channels', ch.id);

    if (isSub) {
      batch.delete(subRef);
      batch.update(chRef, {
        subscriberCount: Math.max(0, ch.subscriberCount - 1),
        updatedAt: serverTimestamp(),
      });
    } else {
      const subData: Record<string, unknown> = {
        uid: currentProfile.uid,
        channelId: ch.id,
        channelOwnerId: ch.ownerId,
        subscriberName: currentProfile.displayName,
        joinedAt: serverTimestamp(),
      };
      if (currentProfile.photoURL) subData.subscriberPhotoURL = currentProfile.photoURL;
      batch.set(subRef, subData);
      batch.update(chRef, {
        subscriberCount: ch.subscriberCount + 1,
        updatedAt: serverTimestamp(),
      });
    }
    // Optimistic state update
    setSubscribedChannelIds((prev) => {
      const next = new Set(prev);
      if (isSub) next.delete(ch.id);
      else next.add(ch.id);
      return next;
    });
    try {
      await batch.commit();
      if (!isSub && ch.ownerId !== currentProfile.uid) {
        void emitNotificationToUser({
          recipientId: ch.ownerId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'channel_subscriber',
          title: `Nouvel abonné sur ${ch.name}`,
          body: `${currentProfile.displayName} s'est abonné(e) à votre chaîne.`,
          targetSection: 'updates',
          targetId: ch.id,
          dedupeKey: `ch_sub_${ch.id}_${currentProfile.uid}`,
        });
      }
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `channels/${ch.id}`);
      }
    }
  };

  const handlePublishChannelPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || (!postText.trim() && !postFile)) return;
    setError(null);
    try {
      const postId = generateSafeId('post');
      let mediaType: 'none' | 'image' | 'video' = 'none';
      let mediaUrl: string | undefined;
      if (postFile) {
        const resolvedMime = await inferMediaTypeFromFile(postFile);
        const isVideo = resolvedMime.startsWith('video/');
        mediaType = isVideo ? 'video' : 'image';
        let uploadBlob: Blob = postFile;
        let finalMime = resolvedMime;
        if (isVideo) {
          const processed = await compressStatusVideo(postFile);
          uploadBlob = processed.blob;
          finalMime = processed.mimeType || resolvedMime;
        }
        const { url } = await uploadMediaFile(
          uploadBlob,
          `channels/${activeChannel.id}/${postId}`,
          finalMime
        );
        mediaUrl = url;
      }

      const schedDate = postScheduleAt ? new Date(postScheduleAt) : null;
      const isFutureSchedule = Boolean(schedDate && schedDate.getTime() > Date.now() + 15000);

      const payload: Record<string, unknown> = {
        id: postId,
        channelId: activeChannel.id,
        authorId: currentProfile.uid,
        authorName: currentProfile.displayName,
        isPublic: activeChannel.isPublic,
        text: postText.trim().slice(0, 4000),
        mediaType,
        reactions: {},
        published: !isFutureSchedule,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (mediaUrl) payload.mediaUrl = mediaUrl;
      if (schedDate && isFutureSchedule) {
        payload.scheduledFor = Timestamp.fromDate(schedDate);
      }

      await setDoc(doc(db, 'channels', activeChannel.id, 'posts', postId), payload);
      setPostText('');
      setPostFile(null);
      setPostScheduleAt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de publication.');
    }
  };

  const publishScheduledPostNow = async (post: ChannelPost) => {
    try {
      await updateDoc(doc(db, 'channels', post.channelId, 'posts', post.id), {
        published: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de publier maintenant.');
    }
  };

  const handleCreateChannelPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || activeChannel.ownerId !== currentProfile.uid) return;
    const options = pollOptionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    if (!pollQuestion.trim() || options.length < 2) {
      setError('Indiquez une question et au moins 2 options (une par ligne).');
      return;
    }
    try {
      const pollId = generateSafeId('chpoll');
      await setDoc(doc(db, 'channels', activeChannel.id, 'polls', pollId), {
        id: pollId,
        channelId: activeChannel.id,
        authorId: currentProfile.uid,
        isPublic: activeChannel.isPublic,
        question: pollQuestion.trim().slice(0, 240),
        options,
        votes: {},
        closed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPollQuestion('');
      setPollOptionsText('Oui\nNon');
      setShowPollForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le sondage.');
    }
  };

  const voteChannelPoll = async (poll: ChannelPoll, optionIndex: number) => {
    if (poll.closed) return;
    try {
      await updateDoc(doc(db, 'channels', poll.channelId, 'polls', poll.id), {
        votes: { ...(poll.votes || {}), [currentProfile.uid]: optionIndex },
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        setError(err instanceof Error ? err.message : 'Vote impossible.');
      }
    }
  };

  const handleSubmitChannelReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || reportReason.trim().length < 3) return;
    try {
      const reportId = generateSafeId('chrpt');
      await setDoc(doc(db, 'channelReports', reportId), {
        id: reportId,
        channelId: activeChannel.id,
        channelName: activeChannel.name,
        reporterId: currentProfile.uid,
        reason: reportReason.trim().slice(0, 500),
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setReportReason('');
      setShowReportModal(false);
      setReportNotice('Signalement enregistré et transmis pour vérification.');
      window.setTimeout(() => setReportNotice(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de soumettre le signalement.');
    }
  };

  const reactToChannelPost = async (post: ChannelPost, emoji: string) => {
    const next = { ...post.reactions, [currentProfile.uid]: emoji };
    try {
      await updateDoc(doc(db, 'channels', post.channelId, 'posts', post.id), {
        reactions: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `channels/${post.channelId}/posts/${post.id}`);
      }
    }
  };

  const handlePublishChannelStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || (!chStatusCaption.trim() && !chStatusFile)) return;
    if (activeChannel.ownerId !== currentProfile.uid) return;
    setError(null);
    setChStatusSubmitting(true);
    try {
      const statusId = generateSafeId('chst');
      let mediaType: 'image' | 'video' | 'text' = 'text';
      let mediaUrl: string | undefined;

      if (chStatusFile) {
        const resolvedMime = await inferMediaTypeFromFile(chStatusFile);
        const isVideo = resolvedMime.startsWith('video/');
        mediaType = isVideo ? 'video' : 'image';
        let uploadBlob: Blob = chStatusFile;
        let finalMime = resolvedMime;
        if (isVideo) {
          const processed = await compressStatusVideo(chStatusFile);
          uploadBlob = processed.blob;
          finalMime = processed.mimeType || resolvedMime;
        }
        const { url } = await uploadMediaFile(
          uploadBlob,
          `channels/${activeChannel.id}/statuses/${statusId}`,
          finalMime
        );
        mediaUrl = url;
      }

      const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const payload: Record<string, unknown> = {
        id: statusId,
        channelId: activeChannel.id,
        channelName: activeChannel.name.slice(0, 80),
        authorId: currentProfile.uid,
        authorName: currentProfile.displayName,
        isPublic: activeChannel.isPublic,
        mediaType,
        caption: chStatusCaption.trim().slice(0, 500),
        backgroundColor: chStatusBg,
        viewerIds: [],
        viewCount: 0,
        reactions: {},
        expiresAt: Timestamp.fromDate(expiresDate),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (mediaUrl) payload.mediaUrl = mediaUrl;

      await setDoc(doc(db, 'channels', activeChannel.id, 'statuses', statusId), payload);
      setChStatusCaption('');
      setChStatusFile(null);
      setShowChannelStatusForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de publier le statut de chaîne.');
    } finally {
      setChStatusSubmitting(false);
    }
  };

  const openChannelStatusViewer = async (st: ChannelStatus) => {
    setActiveChannelStatus(st);
    const alreadyViewed = st.viewerIds.includes(currentProfile.uid);
    if (!alreadyViewed) {
      const nextViewerIds =
        st.viewerIds.length < 200 ? [...st.viewerIds, currentProfile.uid] : st.viewerIds;
      updateDoc(doc(db, 'channels', st.channelId, 'statuses', st.id), {
        viewerIds: nextViewerIds,
        viewCount: (st.viewCount || 0) + 1,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const reactToChannelStatus = async (st: ChannelStatus, emoji: string) => {
    const next = { ...st.reactions, [currentProfile.uid]: emoji };
    try {
      await updateDoc(doc(db, 'channels', st.channelId, 'statuses', st.id), {
        reactions: next,
        updatedAt: serverTimestamp(),
      });
      setActiveChannelStatus((prev) =>
        prev && prev.id === st.id ? { ...prev, reactions: next } : prev
      );
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `channels/${st.channelId}/statuses/${st.id}`
        );
      }
    }
  };

  const getHoursRemaining = (expiresAt: ChannelStatus['expiresAt']) => {
    const ms =
      expiresAt instanceof Date
        ? expiresAt.getTime()
        : (expiresAt as Timestamp)?.toMillis?.() || Date.now();
    const diffH = Math.max(1, Math.ceil((ms - Date.now()) / (1000 * 60 * 60)));
    return `${diffH}h`;
  };

  const channelAnalytics = (() => {
    if (!activeChannel) {
      return { totalViews: 0, uniqueViewers: 0, totalReactions: 0, engagementRate: 0 };
    }
    const totalViews = channelStatuses.reduce((acc, s) => acc + (s.viewCount || 0), 0);
    const uniqueSet = new Set<string>();
    let totalReactions = 0;
    channelStatuses.forEach((s) => {
      (s.viewerIds || []).forEach((id) => uniqueSet.add(id));
      totalReactions += Object.keys(s.reactions || {}).length;
    });
    const reachDenominator = Math.max(
      1,
      channelStatuses.length * Math.max(1, activeChannel.subscriberCount)
    );
    const engagementRate =
      channelStatuses.length === 0
        ? 0
        : Math.min(100, Math.round(((totalViews + totalReactions) / reachDenominator) * 100));
    return {
      totalViews,
      uniqueViewers: uniqueSet.size,
      totalReactions,
      engagementRate,
    };
  })();

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA] dark:bg-[#100E14] p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {lockedView === 'statuses'
                ? 'Statuts (24h)'
                : lockedView === 'channels'
                ? 'Chaînes PRUNELLE'
                : 'Statuts & Chaînes'}
            </h1>
            <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
              {lockedView === 'statuses'
                ? 'Moments éphémères de 24 heures, musique, réactions et partages.'
                : lockedView === 'channels'
                ? 'Diffusions publiques ou privées, sondages, statuts de chaîne et statistiques.'
                : 'Moments éphémères de 24 h et diffusions publiques en temps réel.'}
            </p>
          </div>

          {!lockedView && (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFEBF1] dark:bg-[#191620] self-start">
              <button
                type="button"
                onClick={() => setSubTab('statuses')}
                className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  activeTab === 'statuses'
                    ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                Statuts (24h)
              </button>
              <button
                type="button"
                onClick={() => setSubTab('channels')}
                className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  activeTab === 'channels'
                    ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                Chaînes
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
            {error}
          </div>
        )}
        {reportNotice && (
          <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3">
            {reportNotice}
          </div>
        )}

        {activeTab === 'statuses' ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">Statuts actifs</h2>
              <button
                type="button"
                onClick={() => setShowCreateStatus(!showCreateStatus)}
                className="min-h-[40px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Publier un statut</span>
              </button>
            </div>

            {showCreateStatus && (
              <form
                onSubmit={handlePublishStatus}
                className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4"
              >
                <textarea
                  rows={3}
                  maxLength={500}
                  value={statusCaption}
                  onChange={(e) => setStatusCaption(e.target.value)}
                  placeholder="Partagez une pensée, une photo ou une courte vidéo (visible 24h)..."
                  className="w-full p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-h-[40px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-2 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
                    <ImageIcon className="w-4 h-4" />
                    <span className="max-w-[160px] truncate">
                      {statusFile ? statusFile.name : 'Photo / vidéo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*,video/*,.mp4,.mov,.3gp,.m4v,.webm,.mkv,.avi,.jpg,.jpeg,.png,.webp"
                      onChange={async (e) => {
                        const chosen = e.target.files?.[0] || null;
                        e.target.value = '';
                        if (!chosen) return;
                        setError(null);
                        const validation = await validateSelectedMediaFile(chosen);
                        if (!validation.ok) {
                          setError(validation.error || 'Fichier non pris en charge.');
                          setStatusFile(null);
                          return;
                        }
                        setStatusFile(chosen);
                      }}
                      className="hidden"
                    />
                  </label>

                  {statusFile && (
                    <button
                      type="button"
                      onClick={() => setStatusFile(null)}
                      className="min-h-[40px] px-2.5 rounded-xl border border-black/10 dark:border-white/10 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Retirer</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const next = !showMusicPicker;
                      setShowMusicPicker(next);
                      setShowStickerPicker(false);
                      if (next && musicResults.length === 0) {
                        searchMusicTracks('afrobeats');
                      }
                    }}
                    className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      selectedMusic || showMusicPicker
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <Music className="w-4 h-4" />
                    <span>{selectedMusic ? selectedMusic.title : 'Musique'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowStickerPicker((v) => !v);
                      setShowMusicPicker(false);
                    }}
                    className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      selectedSticker || showStickerPicker
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <Smile className="w-4 h-4" />
                    <span>{selectedSticker ? selectedSticker.label : 'Autocollant animé'}</span>
                  </button>

                  <div className="flex items-center gap-1.5 ml-auto">
                    {STATUS_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setStatusBg(c)}
                        className={`w-6 h-6 rounded-full border-2 ${
                          statusBg === c ? 'border-black dark:border-white' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label="Couleur du statut"
                      />
                    ))}
                  </div>
                </div>

                {statusPreviewUrl && (
                  <div className="space-y-1.5">
                    <div className="relative rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 bg-black/5 dark:bg-black/30 max-h-64 flex items-center justify-center">
                      {statusPreviewKind === 'video' ? (
                        <video
                          src={statusPreviewUrl}
                          poster={statusPreviewPoster || undefined}
                          controls
                          muted
                          playsInline
                          preload="metadata"
                          onError={() =>
                            setStatusPreviewError(
                              'Aperçu local limité sur ce codec ; la vidéo sera tout de même envoyée pour lecture en ligne.'
                            )
                          }
                          className="max-h-64 w-full object-contain"
                        />
                      ) : (
                        <img
                          src={statusPreviewUrl}
                          alt="Aperçu du statut"
                          className="max-h-64 w-full object-contain"
                        />
                      )}
                    </div>
                    {(statusMediaSummary || statusPreviewError) && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E6474] dark:text-[#9A91A1] px-1">
                        <span>{statusMediaSummary}</span>
                        {statusPreviewError && (
                          <span className="text-amber-600 dark:text-amber-400">
                            {statusPreviewError}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(selectedMusic || selectedSticker) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedMusic && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F5EEF3] dark:bg-[#261D26] text-xs">
                        <Music className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                        <span className="font-medium truncate max-w-[200px]">
                          {selectedMusic.title} · {selectedMusic.artist}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            stopAudioPreview();
                            setSelectedMusic(null);
                          }}
                          aria-label="Retirer la musique"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {selectedSticker && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F5EEF3] dark:bg-[#261D26] text-xs">
                        <AnimatedEmojiRenderer token={selectedSticker.token} size="xs" />
                        <span className="font-medium">{selectedSticker.label}</span>
                        <button
                          type="button"
                          onClick={() => setSelectedSticker(null)}
                          aria-label="Retirer l’autocollant"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {showMusicPicker && (
                  <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-[#6E6474] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={musicQuery}
                          onChange={(e) => setMusicQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              searchMusicTracks();
                            }
                          }}
                          placeholder="Rechercher un titre ou artiste (ex: Dadju, Fally Ipupa, Aya Nakamura)..."
                          className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => searchMusicTracks()}
                        disabled={musicLoading}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium"
                      >
                        {musicLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Chercher'}
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {['Afrobeats', 'Rumba Congolaise', 'Pop France', 'Lo-fi Chill', 'Gospel'].map(
                        (tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => {
                              setMusicQuery(tag);
                              searchMusicTracks(tag);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[11px] hover:border-[#6B2D5C]/50"
                          >
                            {tag}
                          </button>
                        )
                      )}
                    </div>

                    <div className="max-h-52 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
                      {musicResults.map((track) => {
                        const playing = previewPlayingUrl === track.previewUrl;
                        const picked = selectedMusic?.trackId === track.trackId;
                        return (
                          <div
                            key={track.trackId}
                            className="py-2 flex items-center justify-between gap-2.5"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {track.coverUrl ? (
                                <img
                                  src={track.coverUrl}
                                  alt={track.title}
                                  className="w-9 h-9 rounded-lg object-cover shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-[#EFE6ED] dark:bg-[#2B1E2A] flex items-center justify-center shrink-0">
                                  <Music className="w-4 h-4 text-[#6B2D5C]" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-semibold truncate">{track.title}</p>
                                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                                  {track.artist}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => toggleAudioPreview(track.previewUrl)}
                                className="w-8 h-8 rounded-lg border border-black/10 dark:border-white/10 flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/5"
                                title={playing ? 'Pause' : 'Écouter un extrait 30s'}
                              >
                                {playing ? (
                                  <Pause className="w-3.5 h-3.5 text-[#6B2D5C]" />
                                ) : (
                                  <Play className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedMusic(track);
                                  setShowMusicPicker(false);
                                }}
                                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium ${
                                  picked
                                    ? 'bg-[#6B2D5C] text-white'
                                    : 'bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 hover:border-[#6B2D5C]'
                                }`}
                              >
                                {picked ? 'Sélectionné' : 'Choisir'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {!musicLoading && musicResults.length === 0 && (
                        <p className="py-4 text-center text-xs text-[#6E6474]">
                          Recherchez un morceau pour écouter un extrait réel de 30 secondes.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {showStickerPicker && (
                  <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">Autocollant animé sur le statut</span>
                      <div className="flex items-center gap-1">
                        {(['top', 'center', 'bottom'] as const).map((pos) => (
                          <button
                            key={pos}
                            type="button"
                            onClick={() =>
                              setSelectedSticker((prev) =>
                                prev ? { ...prev, position: pos } : null
                              )
                            }
                            className={`px-2 py-1 rounded-lg text-[11px] border ${
                              (selectedSticker?.position || 'top') === pos
                                ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                                : 'border-black/10 dark:border-white/10'
                            }`}
                          >
                            {pos === 'top' ? 'Haut' : pos === 'center' ? 'Centre' : 'Bas'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-5 sm:grid-cols-6 gap-2 max-h-40 overflow-y-auto">
                      {BUILTIN_ANIMATED_EMOJIS.map((item) => {
                        const active = selectedSticker?.token === item.token;
                        return (
                          <button
                            key={item.token}
                            type="button"
                            onClick={() =>
                              setSelectedSticker({
                                token: item.token,
                                label: item.name,
                                position: selectedSticker?.position || 'top',
                              })
                            }
                            className={`p-2 rounded-xl border flex flex-col items-center gap-1 ${
                              active
                                ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A]'
                                : 'border-black/8 dark:border-white/10 bg-white dark:bg-[#17151C]'
                            }`}
                          >
                            <AnimatedEmojiRenderer token={item.token} size="sm" />
                            <span className="text-[10px] truncate max-w-full">{item.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={statusSubmitting}
                    className="min-h-[40px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium disabled:opacity-50 flex items-center gap-2"
                  >
                    {statusSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {statusSubmitting ? statusStage || 'Publication...' : 'Publier pour 24h'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {statuses.length === 0 ? (
              <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-10 text-center space-y-2">
                <p className="text-sm font-semibold">Aucun statut actif pour le moment</p>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  Publiez votre premier statut temporaire de 24 heures ci-dessus.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {statuses.map((st) => {
                  const isSeen =
                    consultedIds.has(st.id) || st.viewerIds.includes(currentProfile.uid);
                  const cachedSrc = peekCachedMediaUrl(st.mediaUrl);
                  return (
                    <div
                      key={st.id}
                      className={`bg-white dark:bg-[#17151C] rounded-2xl overflow-hidden flex flex-col transition-all ${
                        isSeen
                          ? 'border border-black/8 dark:border-white/10'
                          : 'border-2 border-[#6B2D5C] dark:border-[#DFB5D5] shadow-sm'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openStatusViewer(st)}
                        className="relative aspect-[4/3] w-full text-left overflow-hidden flex items-center justify-center p-5"
                        style={{ backgroundColor: st.backgroundColor || '#6B2D5C' }}
                      >
                        {st.mediaType === 'image' && cachedSrc ? (
                          <img
                            src={cachedSrc}
                            alt={st.caption || st.authorName}
                            loading="lazy"
                            className="absolute inset-0 w-full h-full object-cover"
                          />
                        ) : st.mediaType === 'video' && cachedSrc ? (
                          <>
                            <video
                              src={cachedSrc}
                              muted
                              playsInline
                              preload="metadata"
                              className="absolute inset-0 w-full h-full object-cover"
                            />
                            <span className="relative z-10 w-10 h-10 rounded-full bg-black/55 border border-white/30 flex items-center justify-center text-white">
                              <Play className="w-4 h-4 ml-0.5" />
                            </span>
                          </>
                        ) : (
                          <p className="text-white text-sm font-medium text-center line-clamp-4">
                            {st.caption}
                          </p>
                        )}
                        <span
                          className={`absolute top-2.5 right-2.5 z-10 px-2 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 ${
                            isSeen
                              ? 'bg-black/45 text-white/80'
                              : 'bg-[#6B2D5C] text-white'
                          }`}
                        >
                          {isSeen && <CheckCheck className="w-3 h-3" />}
                          <span>{isSeen ? 'Vu' : 'Nouveau'}</span>
                        </span>
                        {st.animatedSticker && (
                          <div
                            className={`absolute z-10 pointer-events-none ${
                              st.animatedSticker.position === 'bottom'
                                ? 'bottom-10 right-3'
                                : st.animatedSticker.position === 'center'
                                ? 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'
                                : 'top-3 right-3'
                            }`}
                          >
                            <AnimatedEmojiRenderer token={st.animatedSticker.token} size="md" />
                          </div>
                        )}
                        {st.musicTrack && (
                          <div className="absolute top-3 left-3 z-10 max-w-[66%] px-2.5 py-1 rounded-lg bg-black/55 text-white text-[10px] font-medium flex items-center gap-1.5 backdrop-blur-xs">
                            <Music className="w-3 h-3 shrink-0 text-[#DFB5D5]" />
                            <span className="truncate">
                              {st.musicTrack.title} · {st.musicTrack.artist}
                            </span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-white text-xs">
                          <span className="font-semibold truncate">{st.authorName}</span>
                          <span className="font-mono-tabular opacity-80">
                            {formatRelativeDay(st.createdAt)}
                          </span>
                        </div>
                      </button>

                    <div className="p-3.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-[#6E6474] dark:text-[#9A91A1]">
                        <Eye className="w-3.5 h-3.5" />
                        <span className="font-mono-tabular">{st.viewerIds.length}</span>
                        <span aria-hidden="true">·</span>
                        <Heart className="w-3.5 h-3.5" />
                        <span className="font-mono-tabular">
                          {Object.keys(st.reactions || {}).length}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setSharePayload(
                              `Statut de ${st.authorName} : ${st.caption || '[Média]'}`
                            )
                          }
                          className="min-h-[34px] px-2.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs flex items-center gap-1"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Partager</span>
                        </button>
                        {st.authorId === currentProfile.uid && (
                          <button
                            type="button"
                            onClick={() => deleteDoc(doc(db, 'statuses', st.id))}
                            className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 flex items-center justify-center"
                            aria-label="Supprimer le statut"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Channels list */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold">Chaînes PRUNELLE</h2>
                <button
                  type="button"
                  onClick={() => setShowCreateChannel(!showCreateChannel)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Créer une chaîne</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', 'Toutes'],
                    ['public', 'Publiques'],
                    ['private', 'Privées'],
                    ['mine', 'Mes chaînes'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setChannelFilter(key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                      channelFilter === key
                        ? 'bg-[#6B2D5C] text-white'
                        : 'bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[#6E6474] dark:text-[#9A91A1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {showCreateChannel && (
                <form
                  onSubmit={handleCreateChannel}
                  className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-4 space-y-3"
                >
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={newChannelName}
                    onChange={(e) => setNewChannelName(e.target.value)}
                    placeholder="Nom de la chaîne"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                  <input
                    type="text"
                    maxLength={48}
                    value={newChannelHandle}
                    onChange={(e) => setNewChannelHandle(e.target.value)}
                    placeholder="Identifiant unique (ex: @actualites)"
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={newChannelDesc}
                    onChange={(e) => setNewChannelDesc(e.target.value)}
                    placeholder="Description de la chaîne..."
                    className="w-full p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setNewChannelIsPublic(true)}
                      className={`flex-1 min-h-[36px] rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5 ${
                        newChannelIsPublic
                          ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] border-[#6B2D5C] text-[#6B2D5C] dark:text-[#DFB5D5]'
                          : 'border-black/10 dark:border-white/10'
                      }`}
                    >
                      <Radio className="w-3.5 h-3.5" />
                      <span>Chaîne publique</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewChannelIsPublic(false)}
                      className={`flex-1 min-h-[36px] rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5 ${
                        !newChannelIsPublic
                          ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] border-[#6B2D5C] text-[#6B2D5C] dark:text-[#DFB5D5]'
                          : 'border-black/10 dark:border-white/10'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Chaîne privée</span>
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[40px] rounded-xl bg-[#6B2D5C] text-white text-xs font-medium"
                  >
                    Créer la chaîne
                  </button>
                </form>
              )}

              <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl divide-y divide-black/6 dark:divide-white/8 overflow-hidden">
                {channels.filter((ch) => {
                  if (channelFilter === 'public') return ch.isPublic;
                  if (channelFilter === 'private') return !ch.isPublic;
                  if (channelFilter === 'mine') return ch.ownerId === currentProfile.uid;
                  return true;
                }).length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                    Aucune chaîne dans cette catégorie.
                  </p>
                ) : (
                  channels
                    .filter((ch) => {
                      if (channelFilter === 'public') return ch.isPublic;
                      if (channelFilter === 'private') return !ch.isPublic;
                      if (channelFilter === 'mine') return ch.ownerId === currentProfile.uid;
                      return true;
                    })
                    .map((ch) => {
                      const isSub = subscribedChannelIds.has(ch.id);
                      const selected = activeChannel?.id === ch.id;
                      return (
                        <div
                          key={ch.id}
                          className={`p-4 flex items-center justify-between gap-3 ${
                            selected ? 'bg-[#F5EEF3] dark:bg-[#231B24]' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveChannel(ch)}
                            className="min-w-0 flex-1 text-left flex items-center gap-3"
                          >
                            <div className="w-10 h-10 rounded-full bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
                              {ch.isPublic ? (
                                <Radio className="w-4 h-4" />
                              ) : (
                                <Lock className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-sm font-semibold truncate">{ch.name}</p>
                                {ch.verified && <VerifiedBadge size="xs" />}
                                {!ch.isPublic && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/8 dark:bg-white/10 text-[#6E6474] dark:text-[#9A91A1]">
                                    Privée
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                                {ch.handle ? `${ch.handle} · ` : ''}
                                {ch.subscriberCount} abonné{ch.subscriberCount > 1 ? 's' : ''} ·{' '}
                                {ch.ownerName}
                              </p>
                            </div>
                          </button>

                          {ch.ownerId !== currentProfile.uid && (
                            <button
                              type="button"
                              onClick={() => toggleChannelSubscription(ch)}
                              className={`min-h-[34px] px-3 rounded-xl text-xs font-medium shrink-0 ${
                                isSub
                                  ? 'border border-black/15 dark:border-white/15 hover:bg-black/5'
                                  : 'bg-[#6B2D5C] text-white'
                              }`}
                            >
                              {isSub ? 'Abonné' : ch.isPublic ? "S'abonner" : 'Demander'}
                            </button>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            </div>

            {/* Active Channel Feed */}
            <div className="lg:col-span-7">
              {!activeChannel ? (
                <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-10 text-center space-y-2">
                  <Users className="w-6 h-6 mx-auto text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <p className="text-sm font-semibold">Sélectionnez une chaîne</p>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                    Consultez ses publications, sondages, statuts éphémères ou demandez l’accès.
                  </p>
                </div>
              ) : (
                <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-black/6 dark:border-white/8 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3 className="font-display text-base font-bold">{activeChannel.name}</h3>
                        {activeChannel.verified && <VerifiedBadge size="sm" showLabel />}
                        {!activeChannel.isPublic && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/8 dark:bg-white/10 text-[10px] font-semibold">
                            <Lock className="w-2.5 h-2.5" />
                            Privée
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                        {activeChannel.handle ? `${activeChannel.handle} · ` : ''}
                        {activeChannel.description || `Animée par ${activeChannel.ownerName}`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {activeChannel.ownerId === currentProfile.uid ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowSubscribersModal(true)}
                            className="min-h-[36px] px-3 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5"
                          >
                            <Users className="w-3.5 h-3.5" />
                            <span>Abonnés ({activeChannel.subscriberCount})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowChannelStats(true)}
                            className="min-h-[36px] px-3 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5"
                          >
                            <BarChart3 className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                            <span>Stats ({channelAnalytics.totalViews})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowChannelStatusForm((v) => !v)}
                            className="min-h-[36px] px-3 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Statut 24h</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowReportModal(true)}
                          className="min-h-[34px] px-2.5 rounded-xl border border-black/10 dark:border-white/10 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium text-[#6E6474] hover:text-red-600 flex items-center gap-1.5"
                          title="Signaler une usurpation ou un contenu inapproprié"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>Signaler</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Private channel access gate for non-subscribers */}
                  {!activeChannel.isPublic &&
                  activeChannel.ownerId !== currentProfile.uid &&
                  !subscribedChannelIds.has(activeChannel.id) ? (
                    <div className="p-8 text-center space-y-3">
                      <Lock className="w-7 h-7 mx-auto text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <p className="text-sm font-semibold">Cette chaîne est privée</p>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] max-w-sm mx-auto">
                        Seuls les abonnés approuvés par {activeChannel.ownerName} peuvent lire les
                        publications et participer aux sondages.
                      </p>
                      {myJoinRequestStatus === 'pending' ? (
                        <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-xs font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                          <Clock className="w-3.5 h-3.5" />
                          Demande en attente d’approbation
                        </span>
                      ) : myJoinRequestStatus === 'declined' ? (
                        <span className="inline-block text-xs text-red-600 dark:text-red-400">
                          Votre demande d’adhésion a été refusée.
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => requestPrivateChannelJoin(activeChannel)}
                          className="min-h-[40px] px-5 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold"
                        >
                          Demander l’adhésion
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Owner: pending private join requests */}
                      {activeChannel.ownerId === currentProfile.uid &&
                        channelJoinRequests.filter((r) => r.status === 'pending').length > 0 && (
                          <div className="p-4 border-b border-black/6 dark:border-white/8 bg-amber-50/70 dark:bg-amber-950/20 space-y-2.5">
                            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                              Demandes d’adhésion en attente (
                              {channelJoinRequests.filter((r) => r.status === 'pending').length})
                            </p>
                            <div className="space-y-2">
                              {channelJoinRequests
                                .filter((r) => r.status === 'pending')
                                .map((req) => (
                                  <div
                                    key={req.id}
                                    className="flex items-center justify-between gap-2 bg-white dark:bg-[#17151C] p-2.5 rounded-xl border border-black/8 dark:border-white/10"
                                  >
                                    <span className="text-xs font-medium truncate">
                                      {req.requesterName}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          reviewChannelJoinRequest(activeChannel, req, 'approved')
                                        }
                                        className="min-h-[30px] px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-medium flex items-center gap-1"
                                      >
                                        <Check className="w-3 h-3" />
                                        Accepter
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          reviewChannelJoinRequest(activeChannel, req, 'declined')
                                        }
                                        className="min-h-[30px] px-2.5 rounded-lg border border-black/15 dark:border-white/15 text-[11px]"
                                      >
                                        Refuser
                                      </button>
                                    </div>
                                  </div>
                                ))}
                            </div>
                          </div>
                        )}

                      {/* Ephemeral Channel Statuses Strip */}
                      {(channelStatuses.length > 0 ||
                        (activeChannel.ownerId === currentProfile.uid && showChannelStatusForm)) && (
                        <div className="p-4 border-b border-black/6 dark:border-white/8 bg-[#FAF9FA] dark:bg-[#121016] space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold">
                              <Clock className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                              <span>Statuts éphémères de la chaîne (24h)</span>
                            </div>
                            {activeChannel.ownerId === currentProfile.uid && (
                              <span className="text-[11px] font-mono-tabular text-[#6E6474] dark:text-[#9A91A1]">
                                Engagement : {channelAnalytics.engagementRate}% ·{' '}
                                {channelAnalytics.totalReactions} réaction
                                {channelAnalytics.totalReactions > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>

                          {activeChannel.ownerId === currentProfile.uid && showChannelStatusForm && (
                            <form
                              onSubmit={handlePublishChannelStatus}
                              className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-xl p-3.5 space-y-3"
                            >
                              <textarea
                                rows={2}
                                maxLength={500}
                                value={chStatusCaption}
                                onChange={(e) => setChStatusCaption(e.target.value)}
                                placeholder="Publier un statut éphémère 24h visible par tous les abonnés..."
                                className="w-full p-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <label className="min-h-[34px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                                    <ImageIcon className="w-3.5 h-3.5" />
                                    <span className="max-w-[140px] truncate">
                                      {chStatusFile ? chStatusFile.name : 'Photo / Vidéo'}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*,video/*,.mp4,.mov,.3gp,.m4v,.webm,.mkv,.avi,.jpg,.jpeg,.png,.webp"
                                      onChange={(e) => {
                                        setChStatusFile(e.target.files?.[0] || null);
                                        e.target.value = '';
                                      }}
                                      className="hidden"
                                    />
                                  </label>
                                  {chStatusFile && (
                                    <button
                                      type="button"
                                      onClick={() => setChStatusFile(null)}
                                      className="min-h-[34px] px-2 rounded-lg text-xs text-red-600 hover:bg-red-50"
                                      aria-label="Retirer le média"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <div className="flex items-center gap-1">
                                    {STATUS_COLORS.map((c) => (
                                      <button
                                        key={c}
                                        type="button"
                                        onClick={() => setChStatusBg(c)}
                                        className={`w-5 h-5 rounded-full border-2 ${
                                          chStatusBg === c
                                            ? 'border-black dark:border-white'
                                            : 'border-transparent'
                                        }`}
                                        style={{ backgroundColor: c }}
                                        aria-label="Couleur du statut de chaîne"
                                      />
                                    ))}
                                  </div>
                                </div>
                                <button
                                  type="submit"
                                  disabled={chStatusSubmitting}
                                  className="min-h-[34px] px-4 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium disabled:opacity-50"
                                >
                                  {chStatusSubmitting ? 'Envoi...' : 'Diffuser 24h'}
                                </button>
                              </div>
                              {chStatusPreviewUrl && (
                                <div className="rounded-xl overflow-hidden border border-black/8 dark:border-white/10 bg-black/5 max-h-44 flex items-center justify-center">
                                  {chStatusPreviewKind === 'video' ? (
                                    <video src={chStatusPreviewUrl} controls muted playsInline preload="metadata" className="max-h-44 w-full object-contain" />
                                  ) : (
                                    <img src={chStatusPreviewUrl} alt="Aperçu" className="max-h-44 w-full object-contain" />
                                  )}
                                </div>
                              )}
                            </form>
                          )}

                          {channelStatuses.length > 0 && (
                            <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
                              {channelStatuses.map((cst) => {
                                const hasViewed = cst.viewerIds.includes(currentProfile.uid);
                                const reactionCount = Object.keys(cst.reactions || {}).length;
                                return (
                                  <button
                                    key={cst.id}
                                    type="button"
                                    onClick={() => openChannelStatusViewer(cst)}
                                    className={`w-36 shrink-0 rounded-xl p-2.5 text-left border transition-all flex flex-col justify-between gap-2 ${
                                      hasViewed
                                        ? 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                                        : 'border-[#6B2D5C] ring-1 ring-[#6B2D5C]/30 bg-white dark:bg-[#1A1520]'
                                    }`}
                                  >
                                    <div
                                      className="h-16 rounded-lg overflow-hidden flex items-center justify-center p-2 text-white text-[11px] font-medium"
                                      style={{ backgroundColor: cst.backgroundColor || '#6B2D5C' }}
                                    >
                                      {cst.mediaType === 'image' && cst.mediaUrl ? (
                                        <img
                                          src={cst.mediaUrl}
                                          alt={cst.caption}
                                          className="w-full h-full object-cover rounded"
                                        />
                                      ) : cst.mediaType === 'video' && cst.mediaUrl ? (
                                        <video
                                          src={cst.mediaUrl}
                                          muted
                                          playsInline
                                          preload="metadata"
                                          className="w-full h-full object-cover rounded"
                                        />
                                      ) : (
                                        <span className="line-clamp-3 text-center">
                                          {cst.caption}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] text-[#6E6474] dark:text-[#9A91A1] font-mono-tabular">
                                      <span className="flex items-center gap-1">
                                        <Eye className="w-3 h-3" />
                                        {cst.viewCount || 0}
                                      </span>
                                      <span className="flex items-center gap-1">
                                        <Heart className="w-3 h-3" />
                                        {reactionCount}
                                      </span>
                                      <span>{getHoursRemaining(cst.expiresAt)}</span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Owner composer: Scheduled post or instant post + Poll trigger */}
                      {activeChannel.ownerId === currentProfile.uid && (
                        <div className="p-4 border-b border-black/6 dark:border-white/8 space-y-3 bg-[#FAF9FA] dark:bg-[#121016]">
                          <form onSubmit={handlePublishChannelPost} className="space-y-3">
                            <textarea
                              rows={2}
                              maxLength={4000}
                              value={postText}
                              onChange={(e) => setPostText(e.target.value)}
                              placeholder="Publier une annonce ou du contenu dans votre chaîne..."
                              className="w-full p-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-sm"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="min-h-[36px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 cursor-pointer bg-white dark:bg-[#17151C]">
                                  <ImageIcon className="w-3.5 h-3.5" />
                                  <span>{postFile ? postFile.name : 'Média'}</span>
                                  <input
                                    type="file"
                                    accept="image/*,video/*,.mp4,.mov,.3gp,.m4v,.webm,.mkv,.avi,.jpg,.jpeg,.png,.webp"
                                    onChange={(e) => {
                                      setPostFile(e.target.files?.[0] || null);
                                      e.target.value = '';
                                    }}
                                    className="hidden"
                                  />
                                </label>
                                <label className="min-h-[36px] px-2.5 rounded-xl border border-black/10 dark:border-white/10 text-[11px] flex items-center gap-1.5 bg-white dark:bg-[#17151C]">
                                  <CalendarClock className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                                  <input
                                    type="datetime-local"
                                    value={postScheduleAt}
                                    onChange={(e) => setPostScheduleAt(e.target.value)}
                                    className="bg-transparent text-[11px] focus:outline-none"
                                    title="Programmer cette publication (optionnel)"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => setShowPollForm((v) => !v)}
                                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 ${
                                    showPollForm
                                      ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                                      : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                                  }`}
                                >
                                  <Vote className="w-3.5 h-3.5" />
                                  <span>Sondage</span>
                                </button>
                              </div>
                              <button
                                type="submit"
                                className="min-h-[36px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium flex items-center gap-1.5"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>{postScheduleAt ? 'Programmer' : 'Publier'}</span>
                              </button>
                            </div>
                          </form>

                          {showPollForm && (
                            <form
                              onSubmit={handleCreateChannelPoll}
                              className="p-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 space-y-2.5"
                            >
                              <p className="text-xs font-semibold">Nouveau sondage de chaîne</p>
                              <input
                                type="text"
                                required
                                maxLength={240}
                                value={pollQuestion}
                                onChange={(e) => setPollQuestion(e.target.value)}
                                placeholder="Question du sondage..."
                                className="w-full min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                              />
                              <textarea
                                rows={3}
                                value={pollOptionsText}
                                onChange={(e) => setPollOptionsText(e.target.value)}
                                placeholder="Une option par ligne (2 à 8 options)"
                                className="w-full p-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setShowPollForm(false)}
                                  className="px-3 py-1.5 rounded-lg text-xs"
                                >
                                  Annuler
                                </button>
                                <button
                                  type="submit"
                                  className="px-3.5 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium"
                                >
                                  Lancer le sondage
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {/* Channel Polls */}
                      {channelPolls.length > 0 && (
                        <div className="p-4 border-b border-black/6 dark:border-white/8 space-y-3 bg-[#FAF9FA]/60 dark:bg-[#121016]/70">
                          {channelPolls.map((poll) => {
                            const votesMap = poll.votes || {};
                            const totalVotes = Object.keys(votesMap).length;
                            const myVote = votesMap[currentProfile.uid];
                            return (
                              <div
                                key={poll.id}
                                className="p-3.5 rounded-xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 space-y-2.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <Vote className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                                    <p className="text-xs font-bold">{poll.question}</p>
                                  </div>
                                  <span className="text-[10px] font-mono-tabular text-[#6E6474] dark:text-[#9A91A1] shrink-0">
                                    {totalVotes} vote{totalVotes > 1 ? 's' : ''}
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {poll.options.map((opt, idx) => {
                                    const optVotes = Object.values(votesMap).filter(
                                      (v) => v === idx
                                    ).length;
                                    const pct =
                                      totalVotes > 0 ? Math.round((optVotes / totalVotes) * 100) : 0;
                                    const picked = myVote === idx;
                                    return (
                                      <button
                                        key={idx}
                                        type="button"
                                        disabled={poll.closed}
                                        onClick={() => voteChannelPoll(poll, idx)}
                                        className={`relative w-full text-left px-3 py-2 rounded-lg border text-xs overflow-hidden transition-colors ${
                                          picked
                                            ? 'border-[#6B2D5C] font-semibold'
                                            : 'border-black/10 dark:border-white/10'
                                        }`}
                                      >
                                        <span
                                          className="absolute inset-y-0 left-0 bg-[#6B2D5C]/12 dark:bg-[#DFB5D5]/12 transition-all"
                                          style={{ width: `${pct}%` }}
                                        />
                                        <span className="relative flex items-center justify-between">
                                          <span>{opt}</span>
                                          <span className="font-mono-tabular text-[11px]">{pct}%</span>
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Channel Posts */}
                      <div className="divide-y divide-black/6 dark:divide-white/8">
                        {channelPosts
                          .filter((post) => {
                            const isOwner = activeChannel.ownerId === currentProfile.uid;
                            if (post.published === false) {
                              const schedMs =
                                post.scheduledFor instanceof Date
                                  ? post.scheduledFor.getTime()
                                  : (post.scheduledFor as Timestamp)?.toMillis?.() || 0;
                              if (schedMs > 0 && schedMs <= Date.now()) return true;
                              return isOwner;
                            }
                            return true;
                          })
                          .map((post) => {
                            const schedMs =
                              post.scheduledFor instanceof Date
                                ? post.scheduledFor.getTime()
                                : (post.scheduledFor as Timestamp)?.toMillis?.() || 0;
                            const isScheduledPending =
                              post.published === false && schedMs > Date.now();
                            return (
                              <div key={post.id} className="p-4 space-y-3">
                                <div className="flex items-center justify-between text-xs text-[#6E6474] dark:text-[#9A91A1]">
                                  <span className="font-semibold text-[#171419] dark:text-white">
                                    {post.authorName}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {isScheduledPending && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 text-[10px] font-medium">
                                        <CalendarClock className="w-3 h-3" />
                                        Programmé{' '}
                                        {new Date(schedMs).toLocaleString('fr-FR', {
                                          day: '2-digit',
                                          month: '2-digit',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    )}
                                    <span className="font-mono-tabular">
                                      {formatRelativeDay(post.createdAt)}
                                    </span>
                                  </div>
                                </div>
                                {post.mediaType === 'image' && post.mediaUrl && (
                                  <img
                                    src={post.mediaUrl}
                                    alt="Publication"
                                    className="rounded-xl max-h-72 object-cover"
                                  />
                                )}
                                {post.mediaType === 'video' && post.mediaUrl && (
                                  <video src={post.mediaUrl} controls className="rounded-xl max-h-72" />
                                )}
                                {post.text && (
                                  <p className="text-sm whitespace-pre-wrap leading-relaxed">
                                    {post.text}
                                  </p>
                                )}
                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <div className="flex items-center gap-1">
                                    {REACTIONS.map((em) => {
                                      const count = Object.values(post.reactions || {}).filter(
                                        (v) => v === em
                                      ).length;
                                      return (
                                        <button
                                          key={em}
                                          type="button"
                                          onClick={() => reactToChannelPost(post, em)}
                                          className="px-2 py-1 rounded-lg bg-[#F5F3F6] dark:bg-[#1D1A23] text-xs hover:opacity-85"
                                        >
                                          {em} {count > 0 ? count : ''}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {isScheduledPending &&
                                      activeChannel.ownerId === currentProfile.uid && (
                                        <button
                                          type="button"
                                          onClick={() => publishScheduledPostNow(post)}
                                          className="px-2.5 py-1 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-medium"
                                        >
                                          Publier maintenant
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSharePayload(
                                          `[${activeChannel.name}] ${
                                            post.text || '[Média de chaîne]'
                                          }`
                                        )
                                      }
                                      className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 hover:underline"
                                    >
                                      <Share2 className="w-3.5 h-3.5" />
                                      <span>Partager</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        {channelPosts.length === 0 && (
                          <p className="p-8 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                            Aucune publication dans cette chaîne.
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Status viewer modal with segmented progress bar, auto-advance, pause, nav & quick reply */}
      {activeStatus && (
        <div
          className="fixed inset-0 z-50 bg-black/92 text-white flex flex-col justify-between p-4 sm:p-8"
          onPointerDown={() => setStatusPaused(true)}
          onPointerUp={() => setStatusPaused(false)}
        >
          {/* Segmented Story Progress Bars */}
          <div className="max-w-lg w-full mx-auto space-y-3" onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1">
              {statuses.map((s, idx) => {
                const currentIdx = statuses.findIndex((x) => x.id === activeStatus.id);
                const widthPct =
                  idx < currentIdx ? 100 : idx > currentIdx ? 0 : activeStatus.mediaType === 'video' ? 100 : statusProgress;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => openStatusViewer(s)}
                    className="h-1 flex-1 rounded-full bg-white/25 overflow-hidden"
                    aria-label={`Statut ${idx + 1}`}
                  >
                    <div
                      className="h-full bg-white rounded-full transition-[width] duration-75"
                      style={{ width: `${widthPct}%` }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Avatar
                  src={activeStatus.authorPhotoURL}
                  profile={
                    activeStatus.authorId === currentProfile.uid
                      ? currentProfile
                      : usersMap[activeStatus.authorId]
                  }
                  name={activeStatus.authorName}
                  size="sm"
                  viewerUid={currentProfile.uid}
                  contactUids={contactUids}
                  globalAnimationsEnabled={globalAnimationsEnabled}
                />
                <div>
                  <p className="text-sm font-semibold">{activeStatus.authorName}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusPaused(true);
                      setShowStatusViewers(true);
                    }}
                    className="text-xs text-white/75 hover:text-white underline underline-offset-2 font-mono-tabular flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3" />
                    <span>
                      {formatRelativeDay(activeStatus.createdAt)} · {activeStatus.viewerIds.length}{' '}
                      vue{activeStatus.viewerIds.length > 1 ? 's' : ''}
                    </span>
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStatusPaused(true);
                    setSharePayload(
                      `Statut de ${activeStatus.authorName} : ${activeStatus.caption || '[Média]'}`
                    );
                  }}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  aria-label="Partager ce statut"
                >
                  <Share2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextPaused = !statusPaused;
                    setStatusPaused(nextPaused);
                    if (statusVideoRef.current) {
                      if (nextPaused) statusVideoRef.current.pause();
                      else statusVideoRef.current.play().catch(() => {});
                    }
                    if (audioRef.current) {
                      if (nextPaused) audioRef.current.pause();
                      else audioRef.current.play().catch(() => {});
                    }
                  }}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  aria-label={statusPaused ? 'Reprendre' : 'Mettre en pause'}
                >
                  {statusPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowStatusViewers(false);
                    closeStatusViewer();
                  }}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  aria-label="Fermer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          {activeStatus.musicTrack && (
            <div
              className="max-w-lg w-full mx-auto mt-2 px-3.5 py-2 rounded-xl bg-white/12 flex items-center justify-between gap-3"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {activeStatus.musicTrack.coverUrl ? (
                  <img
                    src={activeStatus.musicTrack.coverUrl}
                    alt={activeStatus.musicTrack.title}
                    className="w-8 h-8 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <Music className="w-4 h-4 text-[#DFB5D5] shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{activeStatus.musicTrack.title}</p>
                  <p className="text-[11px] text-white/70 truncate">
                    {activeStatus.musicTrack.artist}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !viewerMuted;
                  if (audioRef.current) {
                    audioRef.current.muted = nextMuted;
                    if (!nextMuted && audioRef.current.paused) {
                      audioRef.current.play().catch(() => {});
                    }
                  }
                  if (statusVideoRef.current) {
                    statusVideoRef.current.muted = nextMuted;
                  }
                  setViewerMuted(nextMuted);
                }}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0"
                aria-label={viewerMuted ? 'Activer le son' : 'Couper le son'}
              >
                {viewerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          )}

          <div
            className="relative max-w-lg w-full mx-auto flex-1 my-4 rounded-3xl overflow-hidden flex items-center justify-center p-6"
            style={{ backgroundColor: activeStatus.backgroundColor || '#6B2D5C' }}
          >
            {statuses.findIndex((x) => x.id === activeStatus.id) > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToAdjacentStatus(-1);
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 flex items-center justify-center"
                aria-label="Statut précédent"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {statuses.findIndex((x) => x.id === activeStatus.id) < statuses.length - 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToAdjacentStatus(1);
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 flex items-center justify-center"
                aria-label="Statut suivant"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            {activeStatus.mediaType === 'image' && activeStatus.mediaUrl ? (
              <img
                src={peekCachedMediaUrl(activeStatus.mediaUrl)}
                alt={activeStatus.caption}
                className="max-h-full max-w-full object-contain rounded-xl"
              />
            ) : activeStatus.mediaType === 'video' && activeStatus.mediaUrl ? (
              viewerVideoError ? (
                <div className="text-center space-y-2 p-4">
                  <p className="text-sm font-semibold">Impossible de lire cette vidéo sur cet appareil</p>
                  <p className="text-xs text-white/75">
                    Le format ou le codec de ce fichier n’est pas supporté par ce navigateur.
                  </p>
                </div>
              ) : (
                <video
                  ref={statusVideoRef}
                  src={peekCachedMediaUrl(activeStatus.mediaUrl)}
                  controls
                  autoPlay
                  playsInline
                  muted={viewerMuted}
                  onError={() => setViewerVideoError(true)}
                  onEnded={() => goToAdjacentStatus(1)}
                  className="max-h-full max-w-full rounded-xl"
                />
              )
            ) : (
              <p className="text-xl font-medium text-center leading-relaxed">
                {activeStatus.caption}
              </p>
            )}

            {activeStatus.animatedSticker && (
              <div
                className={`absolute pointer-events-none ${
                  activeStatus.animatedSticker.position === 'bottom'
                    ? 'bottom-5 right-5'
                    : activeStatus.animatedSticker.position === 'center'
                    ? 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'
                    : 'top-5 right-5'
                }`}
              >
                <AnimatedEmojiRenderer token={activeStatus.animatedSticker.token} size="lg" />
              </div>
            )}
          </div>

          <div
            className="max-w-lg w-full mx-auto space-y-3 text-center"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {activeStatus.caption && activeStatus.mediaType !== 'text' && (
              <p className="text-sm text-white/90">{activeStatus.caption}</p>
            )}
            <div className="flex items-center justify-center gap-2">
              {REACTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => reactToStatus(activeStatus, em)}
                  className="w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 text-xl flex items-center justify-center"
                >
                  {em}
                </button>
              ))}
            </div>
            {activeStatus.authorId !== currentProfile.uid && (
              <form onSubmit={handleReplyToStatus} className="flex items-center gap-2">
                <input
                  type="text"
                  value={statusReplyText}
                  onFocus={() => setStatusPaused(true)}
                  onBlur={() => setStatusPaused(false)}
                  onChange={(e) => setStatusReplyText(e.target.value)}
                  placeholder={`Répondre à ${activeStatus.authorName}...`}
                  className="flex-1 min-h-[42px] px-4 rounded-full bg-white/12 border border-white/20 text-xs text-white placeholder:text-white/55 focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-full bg-[#6B2D5C] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{statusReplySent ? 'Envoyé' : 'Répondre'}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Channel Ephemeral Status Viewer Modal */}
      {activeChannelStatus && (
        <div className="fixed inset-0 z-50 bg-black/90 text-white flex flex-col justify-between p-4 sm:p-8">
          <div className="max-w-lg w-full mx-auto flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">{activeChannelStatus.channelName}</p>
              <p className="text-xs text-white/65 font-mono-tabular">
                Par {activeChannelStatus.authorName} · {activeChannelStatus.viewCount || 0} vue
                {(activeChannelStatus.viewCount || 0) > 1 ? 's' : ''} · Expire dans{' '}
                {getHoursRemaining(activeChannelStatus.expiresAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveChannelStatus(null)}
              className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 flex items-center justify-center"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="max-w-lg w-full mx-auto flex-1 my-6 rounded-3xl overflow-hidden flex items-center justify-center p-6"
            style={{ backgroundColor: activeChannelStatus.backgroundColor || '#6B2D5C' }}
          >
            {activeChannelStatus.mediaType === 'image' && activeChannelStatus.mediaUrl ? (
              <img
                src={activeChannelStatus.mediaUrl}
                alt={activeChannelStatus.caption}
                className="max-h-full max-w-full object-contain rounded-xl"
              />
            ) : activeChannelStatus.mediaType === 'video' && activeChannelStatus.mediaUrl ? (
              <video
                src={activeChannelStatus.mediaUrl}
                controls
                autoPlay
                playsInline
                className="max-h-full max-w-full rounded-xl"
              />
            ) : (
              <p className="text-xl font-medium text-center leading-relaxed">
                {activeChannelStatus.caption}
              </p>
            )}
          </div>

          <div className="max-w-lg w-full mx-auto space-y-3 text-center">
            {activeChannelStatus.caption && activeChannelStatus.mediaType !== 'text' && (
              <p className="text-sm text-white/90">{activeChannelStatus.caption}</p>
            )}

            {Object.keys(activeChannelStatus.reactions || {}).length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {Object.entries(
                  Object.values(activeChannelStatus.reactions || {}).reduce<Record<string, number>>(
                    (acc, val) => {
                      acc[val] = (acc[val] || 0) + 1;
                      return acc;
                    },
                    {}
                  )
                ).map(([em, count]) => (
                  <span
                    key={em}
                    className="px-2.5 py-1 rounded-full bg-white/15 text-xs flex items-center gap-1"
                  >
                    {isAnimatedReactionToken(em) ? (
                      <AnimatedEmojiRenderer token={em} size="xs" />
                    ) : (
                      <span>{em}</span>
                    )}
                    <span className="font-mono-tabular">{count}</span>
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              {BUILTIN_ANIMATED_EMOJIS.slice(0, 4).map((ae) => (
                <button
                  key={ae.token}
                  type="button"
                  onClick={() => reactToChannelStatus(activeChannelStatus, ae.token)}
                  className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"
                  title={ae.name}
                >
                  <AnimatedEmojiRenderer token={ae.token} size="sm" />
                </button>
              ))}
              {REACTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => reactToChannelStatus(activeChannelStatus, em)}
                  className="w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 text-xl flex items-center justify-center"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Channel Engagement Analytics Modal (Owner) */}
      {showChannelStats && activeChannel && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-5 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <div>
                  <h3 className="font-display text-base font-bold">
                    Statistiques d’engagement · {activeChannel.name}
                  </h3>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                    {activeChannel.subscriberCount} abonné
                    {activeChannel.subscriberCount > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowChannelStats(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Vues totales</p>
                <p className="font-display text-xl font-bold mt-1 font-mono-tabular">
                  {channelAnalytics.totalViews}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Lecteurs uniques</p>
                <p className="font-display text-xl font-bold mt-1 font-mono-tabular">
                  {channelAnalytics.uniqueViewers}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Réactions</p>
                <p className="font-display text-xl font-bold mt-1 font-mono-tabular">
                  {channelAnalytics.totalReactions}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Taux d’engagement</p>
                <p className="font-display text-xl font-bold mt-1 font-mono-tabular text-[#6B2D5C] dark:text-[#DFB5D5]">
                  {channelAnalytics.engagementRate}%
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-[#6E6474] dark:text-[#9A91A1] uppercase tracking-wider">
                Détail par statut éphémère ({channelStatuses.length})
              </h4>
              {channelStatuses.length === 0 ? (
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] py-4 text-center">
                  Aucun statut éphémère actif pour le moment.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {channelStatuses.map((cst) => {
                    const reactionCount = Object.keys(cst.reactions || {}).length;
                    const viewCount = cst.viewCount || 0;
                    const subscriberBase = Math.max(1, activeChannel.subscriberCount);
                    const pct = Math.min(100, Math.round((viewCount / subscriberBase) * 100));
                    const engagementPct = Math.min(
                      100,
                      Math.round(((viewCount + reactionCount) / subscriberBase) * 100)
                    );
                    return (
                      <div
                        key={cst.id}
                        className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">
                              {cst.caption || `[Statut ${cst.mediaType}]`}
                            </p>
                            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                              Publié {formatRelativeDay(cst.createdAt)} · Expire dans{' '}
                              {getHoursRemaining(cst.expiresAt)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              deleteDoc(
                                doc(db, 'channels', cst.channelId, 'statuses', cst.id)
                              )
                            }
                            className="min-h-[30px] min-w-[30px] rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 flex items-center justify-center"
                            aria-label="Supprimer ce statut"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular">
                          <span>
                            {viewCount} vue{viewCount > 1 ? 's' : ''} ({pct}% des abonnés)
                          </span>
                          <span>
                            {reactionCount} réaction{reactionCount > 1 ? 's' : ''}
                          </span>
                          <span className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                            Engagement : {engagementPct}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#6B2D5C]"
                            style={{ width: `${engagementPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Status Viewers List Modal */}
      {showStatusViewers && activeStatus && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#17151C] text-[#171419] dark:text-white border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Vues du statut ({activeStatus.viewerIds.length})</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowStatusViewers(false);
                  setStatusPaused(false);
                }}
                className="min-h-[34px] min-w-[34px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
              {activeStatus.viewerIds.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#6E6474]">Aucune vue enregistrée.</p>
              ) : (
                activeStatus.viewerIds.map((vid) => {
                  const p = vid === currentProfile.uid ? currentProfile : usersMap[vid];
                  return (
                    <div key={vid} className="py-2.5 flex items-center gap-2.5">
                      <Avatar
                        src={p?.photoURL}
                        profile={p}
                        name={p?.displayName || 'Utilisateur PRUNELLE'}
                        size="sm"
                        viewerUid={currentProfile.uid}
                        contactUids={contactUids}
                        globalAnimationsEnabled={globalAnimationsEnabled}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">
                          {p?.displayName || 'Utilisateur PRUNELLE'}
                          {vid === currentProfile.uid ? ' (Vous)' : ''}
                        </p>
                        {p?.handle && (
                          <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                            {p.handle}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Share to conversation modal */}
      {sharePayload && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Partager vers une discussion</h3>
              <button type="button" onClick={() => setSharePayload(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] bg-[#FAF9FA] dark:bg-[#100E14] p-3 rounded-xl line-clamp-3">
              {sharePayload}
            </p>
            <div className="max-h-60 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
              {conversations.length === 0 ? (
                <p className="text-xs text-[#6E6474] py-4 text-center">
                  Aucune discussion disponible.
                </p>
              ) : (
                conversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={async () => {
                      await onShareToConversation(conv.id, sharePayload);
                      setSharePayload(null);
                    }}
                    className="w-full py-3 px-2 text-left text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-between rounded-lg"
                  >
                    <span className="truncate">
                      {conv.title ||
                        Object.entries(conv.participantNames || {})
                          .filter(([id]) => id !== currentProfile.uid)
                          .map(([, name]) => name)
                          .join(', ') ||
                        'Discussion'}
                    </span>
                    <Send className="w-3.5 h-3.5 text-[#6B2D5C]" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Owner Subscriber Management Modal */}
      {showSubscribersModal && activeChannel && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Abonnés · {activeChannel.name}
              </h3>
              <button type="button" onClick={() => setShowSubscribersModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
              {channelSubscribers.length === 0 ? (
                <p className="text-xs text-[#6E6474] py-4 text-center">
                  Aucun abonné répertorié avec métadonnées récentes.
                </p>
              ) : (
                channelSubscribers.map((sub) => (
                  <div key={sub.uid} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={sub.subscriberPhotoURL}
                        name={sub.subscriberName || 'Abonné'}
                        size="sm"
                      />
                      <span className="text-xs font-medium truncate">
                        {sub.subscriberName || sub.uid}
                        {sub.uid === activeChannel.ownerId ? ' (Propriétaire)' : ''}
                      </span>
                    </div>
                    {sub.uid !== activeChannel.ownerId && (
                      <button
                        type="button"
                        onClick={() => removeChannelSubscriber(activeChannel, sub)}
                        className="px-2.5 py-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 text-[11px] font-medium flex items-center gap-1"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Retirer</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Anti-impersonation Channel Report Modal */}
      {showReportModal && activeChannel && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitChannelReport}
            className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Signaler la chaîne « {activeChannel.name} »
              </h3>
              <button type="button" onClick={() => setShowReportModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Signalez une usurpation d’identité, une fausse certification ou un contenu abusif.
            </p>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Décrivez précisément le motif du signalement..."
              className="w-full p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="min-h-[36px] px-3 rounded-xl text-xs"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="min-h-[36px] px-4 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                Envoyer le signalement
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

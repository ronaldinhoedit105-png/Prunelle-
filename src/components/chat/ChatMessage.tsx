import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Cake,
  Calendar,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Images,
  Languages,
  Loader2,
  Lock,
  MoreVertical,
  Pencil,
  Reply,
  RotateCw,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatTimestamp } from '../../lib/firebase';
import { decryptDirectText } from '../../lib/cryptoE2ee';
import { blobToDataUrl, formatFileSize } from '../../lib/mediaUtils';
import { authFetch } from '../../lib/apiClient';
import { peekCachedMediaUrl } from '../../lib/mediaCache';
import {
  BUILTIN_ANIMATED_EMOJIS,
  isAnimatedReactionToken,
  isLottieJsonPayload,
  parseAnimatedEmojiMeta,
} from '../../lib/animatedEmojis';
import type {
  AnimatedEmojiItem,
  ChatAlbum,
  ChatEvent,
  ChatMessage as ChatMessageData,
  ChatPoll,
  UserPublicProfile,
} from '../../types/prunelle';
import { Avatar } from '../common/Avatar';
import { AnimatedEmojiRenderer } from '../common/AnimatedEmojiRenderer';
import { LottieSticker } from '../common/LottieSticker';

const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '🙏', '🔥'];

function shallowEqualReactions(
  a?: Record<string, string>,
  b?: Record<string, string>
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export interface ChatMessageProps {
  msg: ChatMessageData;
  isMine: boolean;
  isGroup: boolean;
  participantCount: number;
  currentUid: string;
  accentHex: string;
  senderProfile?: UserPublicProfile;
  peerPublicKey?: string;
  pollData?: ChatPoll;
  eventData?: ChatEvent;
  albumData?: ChatAlbum;
  contactUids?: Set<string>;
  globalAnimationsEnabled: boolean;
  customAnimatedEmojis: AnimatedEmojiItem[];
  customEmojiMap: Record<string, AnimatedEmojiItem>;
  isActionMenuOpen: boolean;
  onToggleActionMenu: (msgId: string) => void;
  onToggleReaction: (msg: ChatMessageData, emoji: string) => void;
  onReply: (msg: ChatMessageData) => void;
  onEdit: (msg: ChatMessageData) => void;
  onDelete: (msg: ChatMessageData) => void;
  onOpenLightbox: (url: string) => void;
  onViewProfile?: (user: UserPublicProfile) => void;
  onRetryOffline?: (localId: string) => void;
  onCancelOffline?: (localId: string) => void;
  onSaveTranscript?: (msgId: string, transcript: string) => void;
  onVotePoll?: (pollId: string, optionIdx: number) => void;
  onRsvpEvent?: (eventId: string, status: 'going' | 'maybe' | 'declined') => void;
  onAddAlbumPhoto?: (albumId: string, file: File) => void;
  onSaveToVault?: (msg: ChatMessageData, displayText: string) => void;
}

function areChatMessagePropsEqual(
  prev: ChatMessageProps,
  next: ChatMessageProps
): boolean {
  if (
    prev.isMine !== next.isMine ||
    prev.isGroup !== next.isGroup ||
    prev.participantCount !== next.participantCount ||
    prev.currentUid !== next.currentUid ||
    prev.accentHex !== next.accentHex ||
    prev.peerPublicKey !== next.peerPublicKey ||
    prev.pollData !== next.pollData ||
    prev.eventData !== next.eventData ||
    prev.albumData !== next.albumData ||
    prev.globalAnimationsEnabled !== next.globalAnimationsEnabled ||
    prev.isActionMenuOpen !== next.isActionMenuOpen ||
    prev.onToggleActionMenu !== next.onToggleActionMenu ||
    prev.onToggleReaction !== next.onToggleReaction ||
    prev.onReply !== next.onReply ||
    prev.onEdit !== next.onEdit ||
    prev.onDelete !== next.onDelete ||
    prev.onOpenLightbox !== next.onOpenLightbox ||
    prev.onViewProfile !== next.onViewProfile ||
    prev.onRetryOffline !== next.onRetryOffline ||
    prev.onCancelOffline !== next.onCancelOffline ||
    prev.onSaveTranscript !== next.onSaveTranscript ||
    prev.onVotePoll !== next.onVotePoll ||
    prev.onRsvpEvent !== next.onRsvpEvent ||
    prev.onAddAlbumPhoto !== next.onAddAlbumPhoto ||
    prev.onSaveToVault !== next.onSaveToVault ||
    prev.contactUids?.size !== next.contactUids?.size ||
    prev.customAnimatedEmojis.length !== next.customAnimatedEmojis.length ||
    prev.customEmojiMap !== next.customEmojiMap
  ) {
    return false;
  }

  const pMsg = prev.msg;
  const nMsg = next.msg;
  if (pMsg !== nMsg) {
    if (
      pMsg.id !== nMsg.id ||
      pMsg.text !== nMsg.text ||
      pMsg.encrypted !== nMsg.encrypted ||
      pMsg.iv !== nMsg.iv ||
      pMsg.transcript !== nMsg.transcript ||
      pMsg.type !== nMsg.type ||
      pMsg.mediaUrl !== nMsg.mediaUrl ||
      pMsg.mediaName !== nMsg.mediaName ||
      pMsg.mediaMimeType !== nMsg.mediaMimeType ||
      pMsg.edited !== nMsg.edited ||
      pMsg.deleted !== nMsg.deleted ||
      pMsg.pendingOffline !== nMsg.pendingOffline ||
      pMsg.outboxStatus !== nMsg.outboxStatus ||
      pMsg.outboxError !== nMsg.outboxError ||
      pMsg.deliveredTo.length !== nMsg.deliveredTo.length ||
      pMsg.readBy.length !== nMsg.readBy.length ||
      pMsg.readBy.join(',') !== nMsg.readBy.join(',') ||
      pMsg.deliveredTo.join(',') !== nMsg.deliveredTo.join(',') ||
      !shallowEqualReactions(pMsg.reactions, nMsg.reactions)
    ) {
      return false;
    }
  }

  const pSender = prev.senderProfile;
  const nSender = next.senderProfile;
  if (pSender !== nSender) {
    if (
      pSender?.displayName !== nSender?.displayName ||
      pSender?.photoURL !== nSender?.photoURL ||
      pSender?.online !== nSender?.online ||
      pSender?.profileEffect !== nSender?.profileEffect ||
      pSender?.avatarType !== nSender?.avatarType ||
      pSender?.animatedAvatarUrl !== nSender?.animatedAvatarUrl
    ) {
      return false;
    }
  }

  return true;
}

export const ChatMessage = React.memo(function ChatMessage({
  msg,
  isMine,
  isGroup,
  participantCount,
  currentUid,
  accentHex,
  senderProfile,
  peerPublicKey,
  pollData,
  eventData,
  albumData,
  contactUids,
  globalAnimationsEnabled,
  customAnimatedEmojis,
  customEmojiMap,
  isActionMenuOpen,
  onToggleActionMenu,
  onToggleReaction,
  onReply,
  onEdit,
  onDelete,
  onOpenLightbox,
  onViewProfile,
  onRetryOffline,
  onCancelOffline,
  onSaveTranscript,
  onVotePoll,
  onRsvpEvent,
  onAddAlbumPhoto,
  onSaveToVault,
}: ChatMessageProps) {
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [localTranscript, setLocalTranscript] = useState<string | null>(msg.transcript || null);
  const [aiInlineError, setAiInlineError] = useState<string | null>(null);

  useEffect(() => {
    if (msg.transcript) setLocalTranscript(msg.transcript);
  }, [msg.transcript]);

  useEffect(() => {
    let active = true;
    if (!msg.encrypted || !msg.iv || !peerPublicKey || msg.deleted) {
      setDecryptedText(null);
      return;
    }
    void decryptDirectText(currentUid, peerPublicKey, msg.text, msg.iv)
      .then((plain) => {
        if (active) setDecryptedText(plain);
      })
      .catch(() => {
        if (active) setDecryptedText(null);
      });
    return () => {
      active = false;
    };
  }, [currentUid, msg.deleted, msg.encrypted, msg.iv, msg.text, peerPublicKey]);

  const effectiveText = msg.deleted
    ? msg.text
    : msg.encrypted
    ? decryptedText ?? '🔒 Message chiffré (clé requise)'
    : msg.text;

  const groupedReactions = useMemo(() => {
    const entries = Object.entries(msg.reactions || {});
    return entries.reduce<Record<string, number>>((acc, [, em]) => {
      acc[em] = (acc[em] || 0) + 1;
      return acc;
    }, {});
  }, [msg.reactions]);

  const othersCount = Math.max(0, participantCount - 1);
  const readByOther = msg.readBy.some((id) => id !== currentUid);
  const deliveredToOther = msg.deliveredTo.some((id) => id !== currentUid);

  const handleTranslateBubble = useCallback(
    async (targetLanguage = 'français') => {
      const source = localTranscript || effectiveText;
      if (!source || translating) return;
      setAiInlineError(null);
      setTranslating(true);
      try {
        const res = await authFetch('/api/ai/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: source, targetLanguage }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Traduction indisponible.');
        setTranslatedText(String(data.translatedText || ''));
      } catch (err) {
        setAiInlineError(err instanceof Error ? err.message : 'Erreur de traduction.');
      } finally {
        setTranslating(false);
      }
    },
    [effectiveText, localTranscript, translating]
  );

  const handleTranscribeVoice = useCallback(async () => {
    if (!msg.mediaUrl || transcribing) return;
    setAiInlineError(null);
    setTranscribing(true);
    try {
      let audioBase64 = msg.mediaUrl;
      let audioMimeType = msg.mediaMimeType || 'audio/webm';
      if (!msg.mediaUrl.startsWith('data:')) {
        const fetched = await fetch(msg.mediaUrl);
        const blob = await fetched.blob();
        audioMimeType = blob.type || audioMimeType;
        audioBase64 = await blobToDataUrl(blob);
      }
      const res = await authFetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, audioMimeType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transcription indisponible.');
      const tr = String(data.transcript || '').trim();
      if (tr) {
        setLocalTranscript(tr);
        onSaveTranscript?.(msg.id, tr);
      }
    } catch (err) {
      setAiInlineError(err instanceof Error ? err.message : 'Erreur de transcription.');
    } finally {
      setTranscribing(false);
    }
  }, [msg.id, msg.mediaMimeType, msg.mediaUrl, onSaveTranscript, transcribing]);

  // Stable useCallback click handlers bound to message actions
  const handleViewSenderClick = useCallback(() => {
    if (senderProfile && onViewProfile) {
      onViewProfile(senderProfile);
    }
  }, [onViewProfile, senderProfile]);

  const handleOpenImageClick = useCallback(() => {
    const resolved = peekCachedMediaUrl(msg.mediaUrl) || msg.mediaUrl || '';
    if (resolved) onOpenLightbox(resolved);
  }, [msg.mediaUrl, onOpenLightbox]);

  const handleAlbumPhotoClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const url = e.currentTarget.dataset.url;
      if (url) onOpenLightbox(url);
    },
    [onOpenLightbox]
  );

  const handlePollVoteClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!pollData || !onVotePoll) return;
      const idx = Number(e.currentTarget.dataset.index);
      if (!Number.isNaN(idx)) onVotePoll(pollData.id, idx);
    },
    [onVotePoll, pollData]
  );

  const handleEventRsvpClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!eventData || !onRsvpEvent) return;
      const status = e.currentTarget.dataset.status as 'going' | 'maybe' | 'declined' | undefined;
      if (status) onRsvpEvent(eventData.id, status);
    },
    [eventData, onRsvpEvent]
  );

  const handleReactionClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const emoji = e.currentTarget.dataset.emoji;
      if (emoji) onToggleReaction(msg, emoji);
    },
    [msg, onToggleReaction]
  );

  const handleRetryOfflineClick = useCallback(() => {
    onRetryOffline?.(msg.id);
  }, [msg.id, onRetryOffline]);

  const handleCancelOfflineClick = useCallback(() => {
    onCancelOffline?.(msg.id);
  }, [msg.id, onCancelOffline]);

  const handleToggleMenuClick = useCallback(() => {
    onToggleActionMenu(msg.id);
  }, [msg.id, onToggleActionMenu]);

  const handleReplyClick = useCallback(() => {
    onReply(msg);
  }, [msg, onReply]);

  const handleEditClick = useCallback(() => {
    onEdit(msg);
  }, [msg, onEdit]);

  const handleDeleteClick = useCallback(() => {
    onDelete(msg);
  }, [msg, onDelete]);

  const handleTranslateFrClick = useCallback(() => {
    onToggleActionMenu(msg.id);
    void handleTranslateBubble('français');
  }, [handleTranslateBubble, msg.id, onToggleActionMenu]);

  const handleTranslateEnClick = useCallback(() => {
    onToggleActionMenu(msg.id);
    void handleTranslateBubble('anglais');
  }, [handleTranslateBubble, msg.id, onToggleActionMenu]);

  const handleSaveVaultClick = useCallback(() => {
    onToggleActionMenu(msg.id);
    onSaveToVault?.(msg, localTranscript || effectiveText);
  }, [effectiveText, localTranscript, msg, onSaveToVault, onToggleActionMenu]);

  const handleAlbumFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!albumData || !onAddAlbumPhoto) return;
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) onAddAlbumPhoto(albumData.id, f);
    },
    [albumData, onAddAlbumPhoto]
  );

  const renderReceipts = () => {
    if (!isMine) return null;
    if (msg.pendingOffline) {
      if (msg.outboxStatus === 'sending') {
        return (
          <span className="inline-flex items-center gap-1 text-white/85" title="En cours d'envoi">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>Envoi...</span>
          </span>
        );
      }
      if (msg.outboxStatus === 'failed') {
        return (
          <span className="inline-flex items-center gap-1 text-red-200" title={msg.outboxError || 'Échec d’envoi'}>
            <AlertCircle className="w-3 h-3" />
            <span>Échec</span>
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 text-amber-100/95" title="En attente d'envoi (hors ligne)">
          <Clock className="w-3 h-3" />
          <span>En attente</span>
        </span>
      );
    }
    if (othersCount > 0 && readByOther) {
      const readCount = msg.readBy.filter((id) => id !== currentUid).length;
      return (
        <span
          className="inline-flex items-center gap-0.5 text-cyan-300 transition-colors duration-200"
          title={isGroup ? `Lu par ${readCount} participant(s)` : 'Message lu'}
          aria-label="Lu"
        >
          <CheckCheck className="w-3.5 h-3.5 drop-shadow-[0_0_2px_rgba(0,0,0,0.35)]" />
        </span>
      );
    }
    if (othersCount > 0 && deliveredToOther) {
      return (
        <span
          className="inline-flex items-center text-white/75 transition-colors duration-200"
          title="Reçu"
          aria-label="Reçu"
        >
          <CheckCheck className="w-3.5 h-3.5" />
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center text-white/75"
        title="Envoyé"
        aria-label="Envoyé"
      >
        <Check className="w-3.5 h-3.5" />
      </span>
    );
  };

  const isLottieStickerMsg =
    msg.type === 'sticker' &&
    Boolean(msg.mediaUrl) &&
    (msg.mediaMimeType === 'application/json' ||
      /\.json(\?|$)/i.test(msg.mediaName || '') ||
      isLottieJsonPayload(msg.mediaUrl));

  return (
    <div
      id={`msg-${msg.id}`}
      className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`flex items-end gap-2 max-w-[85%] sm:max-w-[70%] ${
          isMine ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {!isMine && isGroup && (
          <button
            type="button"
            onClick={handleViewSenderClick}
            className="shrink-0 rounded-full"
          >
            <Avatar
              src={msg.senderPhotoURL}
              profile={senderProfile}
              name={msg.senderName}
              size="xs"
              viewerUid={currentUid}
              contactUids={contactUids}
              globalAnimationsEnabled={globalAnimationsEnabled}
            />
          </button>
        )}

        <div className="relative">
          {msg.type === 'sticker' ? (
            <div className="p-1">
              {isLottieStickerMsg && msg.mediaUrl ? (
                <LottieSticker
                  src={msg.mediaUrl}
                  size={128}
                  label={msg.text || 'Sticker animé'}
                />
              ) : msg.mediaUrl ? (
                <img
                  src={peekCachedMediaUrl(msg.mediaUrl)}
                  alt={msg.text || 'Sticker'}
                  loading="lazy"
                  className="w-32 h-32 object-contain"
                />
              ) : (
                <span className="text-6xl leading-none select-none">{msg.text}</span>
              )}
            </div>
          ) : msg.type === 'animated_emoji' ? (
            <div className="p-2 rounded-2xl bg-white/75 dark:bg-[#1E1B24]/80 border border-black/6 dark:border-white/8 flex flex-col items-center gap-1 shadow-xs">
              {(() => {
                const meta = parseAnimatedEmojiMeta(msg.mediaName);
                if (meta && msg.mediaUrl) {
                  return (
                    <AnimatedEmojiRenderer
                      format={meta.format}
                      payload={msg.mediaUrl}
                      cols={meta.cols}
                      rows={meta.rows}
                      fps={meta.fps}
                      size="lg"
                      label={meta.name}
                    />
                  );
                }
                return (
                  <AnimatedEmojiRenderer
                    token={msg.mediaName || msg.text}
                    size="lg"
                    customMap={customEmojiMap}
                    label={msg.text}
                  />
                );
              })()}
              <span className="text-[10px] font-mono-tabular text-[#6E6474] dark:text-[#9A91A1]">
                {formatTimestamp(msg.createdAt)}
              </span>
            </div>
          ) : (
            <div
              className={`rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                isMine
                  ? 'text-white rounded-br-sm'
                  : 'bg-white dark:bg-[#1E1B24] text-[#171419] dark:text-[#F4F1F6] border border-black/6 dark:border-white/8 rounded-bl-sm'
              }`}
              style={isMine ? { backgroundColor: accentHex } : undefined}
            >
              {!isMine && isGroup && (
                <p className="text-[11px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] mb-1">
                  {msg.senderName}
                </p>
              )}

              {msg.replyToText && (
                <div
                  className={`mb-2 px-2.5 py-1.5 rounded-lg text-xs border-l-2 ${
                    isMine
                      ? 'bg-black/15 border-white/60 text-white/90'
                      : 'bg-[#F5F3F6] dark:bg-[#141218] border-[#6B2D5C] text-[#5C5361] dark:text-[#B9B0C0]'
                  }`}
                >
                  <p className="font-semibold text-[11px]">{msg.replyToSenderName}</p>
                  <p className="truncate">{msg.replyToText}</p>
                </div>
              )}

              {msg.deleted ? (
                <p className="italic opacity-75 text-xs">{msg.text}</p>
              ) : (
                <>
                  {msg.type === 'image' && msg.mediaUrl && (
                    <button
                      type="button"
                      onClick={handleOpenImageClick}
                      className="block mb-1.5 overflow-hidden rounded-xl"
                    >
                      <img
                        src={peekCachedMediaUrl(msg.mediaUrl)}
                        alt={msg.mediaName || 'Photo'}
                        loading="lazy"
                        className="max-h-72 w-auto object-cover rounded-xl"
                      />
                    </button>
                  )}

                  {msg.type === 'video' && msg.mediaUrl && (
                    <video
                      src={peekCachedMediaUrl(msg.mediaUrl)}
                      controls
                      preload="metadata"
                      className="max-h-72 rounded-xl mb-1.5 bg-black"
                    />
                  )}

                  {msg.type === 'voice' && msg.mediaUrl && (
                    <div className="space-y-1.5 min-w-[215px]">
                      <audio src={msg.mediaUrl} controls className="h-8 max-w-[235px]" />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTranscribeVoice}
                          disabled={transcribing}
                          className={`text-[11px] font-medium flex items-center gap-1 hover:underline ${
                            isMine ? 'text-white/90' : 'text-[#6B2D5C] dark:text-[#DFB5D5]'
                          }`}
                        >
                          {transcribing ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>{localTranscript ? 'Retranscrire' : 'Transcrire'}</span>
                        </button>
                      </div>
                      {localTranscript && (
                        <p
                          className={`text-xs leading-relaxed p-2 rounded-lg ${
                            isMine ? 'bg-black/15 text-white/95' : 'bg-[#F5F3F6] dark:bg-[#141218]'
                          }`}
                        >
                          {localTranscript}
                        </p>
                      )}
                    </div>
                  )}

                  {msg.type === 'document' && msg.mediaUrl && (
                    <a
                      href={msg.mediaUrl}
                      download={msg.mediaName || 'document'}
                      target="_blank"
                      rel="noreferrer"
                      className={`flex items-center gap-2.5 p-2 rounded-xl mb-1 ${
                        isMine
                          ? 'bg-black/15 hover:bg-black/25'
                          : 'bg-[#F5F3F6] dark:bg-[#141218] hover:bg-black/5'
                      }`}
                    >
                      <FileText className="w-5 h-5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold truncate">
                          {msg.mediaName || 'Document'}
                        </p>
                        <p className="text-[11px] opacity-75">{formatFileSize(msg.mediaSize)}</p>
                      </div>
                      <Download className="w-4 h-4 shrink-0" />
                    </a>
                  )}

                  {msg.type === 'poll' && pollData && (
                    <div className="space-y-2 min-w-[220px]">
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <BarChart3 className="w-4 h-4" />
                        <span>{pollData.question}</span>
                      </div>
                      <div className="space-y-1.5">
                        {pollData.options.map((opt, idx) => {
                          const allVotes = Object.values(pollData.votes || {});
                          const count = allVotes.filter((v) => v === idx).length;
                          const total = Math.max(1, allVotes.length);
                          const pct = allVotes.length ? Math.round((count / total) * 100) : 0;
                          const myVote = pollData.votes?.[currentUid] === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              data-index={idx}
                              onClick={handlePollVoteClick}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                                myVote
                                  ? isMine
                                    ? 'bg-white text-[#171419] border-white font-semibold'
                                    : 'bg-[#EFE6ED] dark:bg-[#2B1E2A] border-[#6B2D5C] font-semibold'
                                  : isMine
                                  ? 'bg-black/15 border-white/25 text-white'
                                  : 'bg-[#FAF9FA] dark:bg-[#141218] border-black/10 dark:border-white/10'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span>{opt}</span>
                                <span className="font-mono-tabular text-[11px]">{pct}%</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {msg.type === 'event' && eventData && (
                    <div className="space-y-2 min-w-[220px]">
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <Calendar className="w-4 h-4" />
                        <span>{eventData.title}</span>
                      </div>
                      <p className="text-xs opacity-90">
                        {eventData.eventDate.replace('T', ' · ')}
                        {eventData.location ? ` · ${eventData.location}` : ''}
                      </p>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'going', label: 'J’y vais' },
                            { id: 'maybe', label: 'Peut-être' },
                            { id: 'declined', label: 'Absent' },
                          ] as const
                        ).map((r) => {
                          const selected = eventData.rsvp?.[currentUid] === r.id;
                          const count = Object.values(eventData.rsvp || {}).filter(
                            (v) => v === r.id
                          ).length;
                          return (
                            <button
                              key={r.id}
                              type="button"
                              data-status={r.id}
                              onClick={handleEventRsvpClick}
                              className={`px-2 py-1 rounded-lg text-[11px] font-medium ${
                                selected
                                  ? isMine
                                    ? 'bg-white text-[#171419] font-semibold'
                                    : 'bg-[#6B2D5C] text-white'
                                  : isMine
                                  ? 'bg-black/20 text-white'
                                  : 'bg-[#F2EEF3] dark:bg-[#141218]'
                              }`}
                            >
                              {r.label} ({count})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {msg.type === 'album' && albumData && (
                    <div className="space-y-2 min-w-[220px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold flex items-center gap-1.5">
                          <Images className="w-4 h-4" />
                          <span>{albumData.title}</span>
                        </span>
                        {onAddAlbumPhoto && (
                          <label className="text-[11px] font-semibold underline cursor-pointer">
                            + Photo
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={handleAlbumFileChange}
                            />
                          </label>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(albumData.photos || []).slice(0, 6).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            data-url={p.url}
                            onClick={handleAlbumPhotoClick}
                            className="aspect-square rounded-lg overflow-hidden bg-black/10"
                          >
                            <img src={p.url} alt="" className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                      <p className="text-[10px] opacity-80">
                        {(albumData.photos || []).length} photo(s) collaborative(s)
                      </p>
                    </div>
                  )}

                  {msg.type === 'birthday' && (
                    <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                      <Cake className="w-4 h-4" />
                      <span>Carte d’anniversaire</span>
                    </div>
                  )}

                  {effectiveText &&
                    msg.type !== 'voice' &&
                    msg.type !== 'document' &&
                    !(msg.type === 'poll' && pollData) &&
                    !(msg.type === 'event' && eventData) &&
                    !(msg.type === 'album' && albumData) && (
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {effectiveText}
                      </p>
                    )}

                  {translatedText && (
                    <div
                      className={`mt-1.5 px-2.5 py-1.5 rounded-lg text-xs border-l-2 ${
                        isMine
                          ? 'bg-black/15 border-white/60 text-white/95'
                          : 'bg-[#F5F3F6] dark:bg-[#141218] border-[#6B2D5C]'
                      }`}
                    >
                      <span className="block text-[10px] font-semibold opacity-75">Traduction IA :</span>
                      <p className="whitespace-pre-wrap">{translatedText}</p>
                    </div>
                  )}

                  {aiInlineError && (
                    <p className="mt-1 text-[11px] text-red-300">{aiInlineError}</p>
                  )}
                </>
              )}

              <div
                className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] font-mono-tabular ${
                  isMine ? 'text-white/75' : 'text-[#7D7383] dark:text-[#8E8495]'
                }`}
              >
                {msg.encrypted && (
                  <span title="Message chiffré de bout en bout">
                    <Lock className="w-2.5 h-2.5 inline" />
                  </span>
                )}
                {msg.ephemeralExpiresAt && (
                  <span title="Message éphémère">
                    <Clock className="w-2.5 h-2.5 inline" />
                  </span>
                )}
                {msg.edited && !msg.deleted && <span>modifié</span>}
                <span>{formatTimestamp(msg.createdAt)}</span>
                {renderReceipts()}
              </div>
            </div>
          )}

          {Object.keys(groupedReactions).length > 0 && (
            <div
              className={`flex flex-wrap gap-1 mt-1 ${
                isMine ? 'justify-end' : 'justify-start'
              }`}
            >
              {Object.entries(groupedReactions).map(([emoji, count]) => (
                <button
                  key={emoji}
                  type="button"
                  data-emoji={emoji}
                  onClick={handleReactionClick}
                  className="px-2 py-0.5 rounded-lg bg-white dark:bg-[#1E1B24] border border-black/8 dark:border-white/10 text-xs shadow-2xs flex items-center gap-1"
                >
                  {isAnimatedReactionToken(emoji) ? (
                    <AnimatedEmojiRenderer
                      token={emoji}
                      size="xs"
                      customMap={customEmojiMap}
                    />
                  ) : (
                    <span>{emoji}</span>
                  )}
                  {count > 1 && <span className="font-mono-tabular">{count}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {msg.pendingOffline && msg.outboxStatus === 'failed' && (
          <div className="flex items-center gap-1 self-center">
            {onRetryOffline && (
              <button
                type="button"
                onClick={handleRetryOfflineClick}
                className="min-h-[30px] px-2 rounded-lg bg-red-600 text-white text-[11px] font-medium flex items-center gap-1 hover:bg-red-700"
                title="Réessayer l'envoi"
              >
                <RotateCw className="w-3 h-3" />
                <span>Réessayer</span>
              </button>
            )}
            {onCancelOffline && (
              <button
                type="button"
                onClick={handleCancelOfflineClick}
                className="min-h-[30px] min-w-[30px] rounded-lg bg-black/10 dark:bg-white/10 text-[#6E6474] flex items-center justify-center hover:text-red-500"
                aria-label="Supprimer de la file"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {!msg.pendingOffline && !msg.deleted && (
          <button
            type="button"
            onClick={handleToggleMenuClick}
            className="opacity-70 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition-opacity"
            aria-label="Actions du message"
          >
            <MoreVertical className="w-4 h-4 text-[#6E6474]" />
          </button>
        )}
      </div>

      {isActionMenuOpen && (
        <div className="mt-1 bg-white dark:bg-[#1E1B24] border border-black/10 dark:border-white/10 rounded-xl p-2 shadow-md space-y-1.5 z-20 max-w-full">
          <div className="flex flex-wrap items-center gap-1">
            {BUILTIN_ANIMATED_EMOJIS.slice(0, 6).map((ae) => (
              <button
                key={ae.token}
                type="button"
                data-emoji={ae.token}
                onClick={handleReactionClick}
                className="w-9 h-9 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                title={`Réagir : ${ae.name}`}
              >
                <AnimatedEmojiRenderer token={ae.token} size="sm" />
              </button>
            ))}
            {customAnimatedEmojis.slice(0, 4).map((ce) => (
              <button
                key={ce.id}
                type="button"
                data-emoji={`custom:${ce.id}`}
                onClick={handleReactionClick}
                className="w-9 h-9 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                title={`Réagir : ${ce.name}`}
              >
                <AnimatedEmojiRenderer
                  token={`custom:${ce.id}`}
                  size="sm"
                  customMap={customEmojiMap}
                />
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-black/6 dark:border-white/8">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                data-emoji={emoji}
                onClick={handleReactionClick}
                className="w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-base flex items-center justify-center"
              >
                {emoji}
              </button>
            ))}
            <span className="w-px h-5 bg-black/10 dark:bg-white/10 mx-1" />
            <button
              type="button"
              onClick={handleReplyClick}
              className="px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1"
            >
              <Reply className="w-3.5 h-3.5" />
              <span>Répondre</span>
            </button>
            {(effectiveText || localTranscript) && (
              <button
                type="button"
                onClick={handleTranslateFrClick}
                className="px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1"
              >
                <Languages className="w-3.5 h-3.5" />
                <span>FR</span>
              </button>
            )}
            {(effectiveText || localTranscript) && (
              <button
                type="button"
                onClick={handleTranslateEnClick}
                className="px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1"
              >
                <Languages className="w-3.5 h-3.5" />
                <span>EN</span>
              </button>
            )}
            {onSaveToVault && (
              <button
                type="button"
                onClick={handleSaveVaultClick}
                className="px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Coffre</span>
              </button>
            )}
            {isMine && msg.type === 'text' && !msg.encrypted && (
              <button
                type="button"
                onClick={handleEditClick}
                className="px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Modifier</span>
              </button>
            )}
            {isMine && (
              <button
                type="button"
                onClick={handleDeleteClick}
                className="px-2.5 py-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-medium flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Supprimer</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}, areChatMessagePropsEqual);

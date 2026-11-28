import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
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
import {
  Archive,
  Ban,
  BarChart3,
  Calendar,
  Check,
  Clock,
  Crown,
  FileText,
  FolderOpen,
  Images,
  Link2,
  Lock,
  Pencil,
  Plus,
  Send,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
  parseDateLike,
} from '../../lib/firebase';
import {
  getLockedConversationIds,
  hasPinConfigured,
  setConversationLocked,
} from '../../lib/appLock';
import { computeSafetyFingerprint } from '../../lib/cryptoE2ee';
import { uploadMediaFile } from '../../lib/mediaUtils';
import {
  cancelScheduledMessage,
  createScheduledMessage,
  deleteScheduledMessage,
  formatScheduledCountdown,
  formatScheduledDateTime,
  getLocalTimezone,
  getPresetLocalDatetime,
  getTimezoneOffsetLabel,
  parseLocalDatetimeToMs,
  resolveScheduledDisplayText,
  toLocalDatetimeInputValue,
  updateScheduledMessage,
} from '../../lib/scheduledMessages';
import type {
  ChatMessage,
  Conversation,
  ScheduledMessageItem,
  UserPublicProfile,
} from '../../types/prunelle';

interface ChatSmartToolsModalProps {
  open: boolean;
  initialTab?: 'tools' | 'security' | 'schedule';
  onClose: () => void;
  conversation: Conversation;
  currentProfile: UserPublicProfile;
  peerProfile?: UserPublicProfile;
  usersMap: Record<string, UserPublicProfile>;
  messages: ChatMessage[];
  onLockChanged: () => void;
}

const DISAPPEARING_OPTIONS = [
  { sec: 0, label: 'Désactivés' },
  { sec: 30, label: '30 secondes' },
  { sec: 300, label: '5 minutes' },
  { sec: 3600, label: '1 heure' },
  { sec: 86400, label: '24 heures' },
  { sec: 604800, label: '7 jours' },
];

export function ChatSmartToolsModal({
  open,
  initialTab = 'tools',
  onClose,
  conversation,
  currentProfile,
  peerProfile,
  usersMap,
  messages,
  onLockChanged,
}: ChatSmartToolsModalProps) {
  const [tab, setTab] = useState<'tools' | 'security' | 'schedule'>(initialTab);
  const [subTool, setSubTool] = useState<'poll' | 'event' | 'album' | 'files' | 'members'>('poll');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Poll creation state
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [creatingPoll, setCreatingPoll] = useState(false);

  // Event creation state
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [creatingEvent, setCreatingEvent] = useState(false);

  // Collaborative album creation state
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumFiles, setAlbumFiles] = useState<File[]>([]);
  const [creatingAlbum, setCreatingAlbum] = useState(false);

  // Security & E2EE state
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [isChatLocked, setIsChatLocked] = useState(false);

  // Scheduled messages state
  const [scheduledItems, setScheduledItems] = useState<ScheduledMessageItem[]>([]);
  const [decryptedSchedTexts, setDecryptedSchedTexts] = useState<Record<string, string>>({});
  const [schedText, setSchedText] = useState('');
  const [schedDatetime, setSchedDatetime] = useState(() => getPresetLocalDatetime('1h'));
  const [savingSched, setSavingSched] = useState(false);
  const [editingSchedId, setEditingSchedId] = useState<string | null>(null);
  const [editSchedText, setEditSchedText] = useState('');
  const [editSchedDatetime, setEditSchedDatetime] = useState('');
  const [busySchedId, setBusySchedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError(null);
    setFeedback(null);
    setIsChatLocked(getLockedConversationIds(currentProfile.uid).includes(conversation.id));
  }, [open, initialTab, currentProfile.uid, conversation.id]);

  useEffect(() => {
    if (!open || !currentProfile.e2eePublicKey || !peerProfile?.e2eePublicKey) {
      setFingerprint(null);
      return;
    }
    void computeSafetyFingerprint(currentProfile.e2eePublicKey, peerProfile.e2eePublicKey)
      .then(setFingerprint)
      .catch(() => setFingerprint(null));
  }, [open, currentProfile.e2eePublicKey, peerProfile?.e2eePublicKey]);

  useEffect(() => {
    if (!open) return;
    const q = query(
      collection(db, 'users', currentProfile.uid, 'scheduledMessages'),
      where('ownerId', '==', currentProfile.uid),
      orderBy('scheduledFor', 'asc'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ScheduledMessageItem)
          .filter((item) => item.conversationId === conversation.id);
        setScheduledItems(list);
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `users/${currentProfile.uid}/scheduledMessages`
          );
        }
      }
    );
    return () => unsub();
  }, [open, currentProfile.uid, conversation.id]);

  useEffect(() => {
    if (!open || scheduledItems.length === 0) return;
    let active = true;
    const encryptedItems = scheduledItems.filter((it) => it.encrypted && it.iv);
    if (encryptedItems.length === 0) {
      setDecryptedSchedTexts({});
      return;
    }
    void Promise.all(
      encryptedItems.map(async (it) => [
        it.id,
        await resolveScheduledDisplayText(it, currentProfile.uid, peerProfile),
      ])
    ).then((pairs) => {
      if (!active) return;
      const next: Record<string, string> = {};
      for (const [k, v] of pairs) next[k] = v;
      setDecryptedSchedTexts(next);
    });
    return () => {
      active = false;
    };
  }, [open, scheduledItems, currentProfile.uid, peerProfile]);

  const sharedMedia = useMemo(() => {
    const photos = messages.filter((m) => !m.deleted && (m.type === 'image' || m.type === 'video'));
    const docs = messages.filter((m) => !m.deleted && m.type === 'document');
    const links: Array<{ id: string; url: string; senderName: string }> = [];
    messages.forEach((m) => {
      if (m.deleted || m.encrypted || !m.text) return;
      const matches = m.text.match(/https?:\/\/[^\s]+/gi);
      if (matches) {
        matches.forEach((u) => links.push({ id: `${m.id}_${u}`, url: u, senderName: m.senderName }));
      }
    });
    return { photos, docs, links };
  }, [messages]);

  if (!open) return null;

  const isGroupAdmin =
    conversation.type === 'group' &&
    (conversation.createdBy === currentProfile.uid ||
      (conversation.adminIds || []).includes(currentProfile.uid));

  const isArchived = (conversation.archivedBy || []).includes(currentProfile.uid);

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || cleanOpts.length < 2) {
      setError('Posez une question et fournissez au moins 2 options.');
      return;
    }
    setCreatingPoll(true);
    setError(null);
    try {
      const pollId = generateSafeId('poll');
      const msgId = generateSafeId('msg');
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conversation.id, 'polls', pollId), {
        id: pollId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        creatorId: currentProfile.uid,
        creatorName: currentProfile.displayName,
        question: pollQuestion.trim().slice(0, 240),
        options: cleanOpts.slice(0, 6),
        votes: {},
        closed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
        id: msgId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        senderId: currentProfile.uid,
        senderName: currentProfile.displayName,
        senderPhotoURL: currentProfile.photoURL || '',
        type: 'poll',
        text: `📊 Sondage : ${pollQuestion.trim()}`,
        pollId,
        reactions: {},
        deliveredTo: [currentProfile.uid],
        readBy: [currentProfile.uid],
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', conversation.id), {
        lastMessageText: `📊 ${pollQuestion.trim().slice(0, 120)}`,
        lastMessageType: 'poll',
        lastMessageSenderId: currentProfile.uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setPollQuestion('');
      setPollOptions(['', '']);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création sondage.');
    } finally {
      setCreatingPoll(false);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventTitle.trim() || !eventDate) {
      setError('Indiquez un titre et une date.');
      return;
    }
    setCreatingEvent(true);
    setError(null);
    try {
      const eventId = generateSafeId('evt');
      const msgId = generateSafeId('msg');
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conversation.id, 'events', eventId), {
        id: eventId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        creatorId: currentProfile.uid,
        creatorName: currentProfile.displayName,
        title: eventTitle.trim().slice(0, 140),
        eventDate,
        location: eventLocation.trim().slice(0, 140),
        rsvp: { [currentProfile.uid]: 'going' },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
        id: msgId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        senderId: currentProfile.uid,
        senderName: currentProfile.displayName,
        senderPhotoURL: currentProfile.photoURL || '',
        type: 'event',
        text: `📅 Événement : ${eventTitle.trim()} (${eventDate.replace('T', ' ')})`,
        eventId,
        reactions: {},
        deliveredTo: [currentProfile.uid],
        readBy: [currentProfile.uid],
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', conversation.id), {
        lastMessageText: `📅 ${eventTitle.trim()}`,
        lastMessageType: 'event',
        lastMessageSenderId: currentProfile.uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setEventTitle('');
      setEventDate('');
      setEventLocation('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création événement.');
    } finally {
      setCreatingEvent(false);
    }
  };

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!albumTitle.trim()) {
      setError("Donnez un nom à l'album.");
      return;
    }
    setCreatingAlbum(true);
    setError(null);
    try {
      const uploadedPhotos: Array<{
        id: string;
        url: string;
        addedBy: string;
        addedByName: string;
        addedAt: number;
      }> = [];
      for (const file of albumFiles.slice(0, 6)) {
        const up = await uploadMediaFile(
          file,
          `conversations/${conversation.id}/album_${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
          file.type || 'image/jpeg'
        );
        uploadedPhotos.push({
          id: generateSafeId('aph'),
          url: up.url,
          addedBy: currentProfile.uid,
          addedByName: currentProfile.displayName,
          addedAt: Date.now(),
        });
      }

      const albumId = generateSafeId('alb');
      const msgId = generateSafeId('msg');
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conversation.id, 'albums', albumId), {
        id: albumId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        creatorId: currentProfile.uid,
        creatorName: currentProfile.displayName,
        title: albumTitle.trim().slice(0, 120),
        photos: uploadedPhotos,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
        id: msgId,
        conversationId: conversation.id,
        participantIds: conversation.participantIds,
        senderId: currentProfile.uid,
        senderName: currentProfile.displayName,
        senderPhotoURL: currentProfile.photoURL || '',
        type: 'album',
        text: `🖼️ Album collaboratif : ${albumTitle.trim()}`,
        albumId,
        reactions: {},
        deliveredTo: [currentProfile.uid],
        readBy: [currentProfile.uid],
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', conversation.id), {
        lastMessageText: `🖼️ Album : ${albumTitle.trim()}`,
        lastMessageType: 'album',
        lastMessageSenderId: currentProfile.uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setAlbumTitle('');
      setAlbumFiles([]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création album.');
    } finally {
      setCreatingAlbum(false);
    }
  };

  const handleToggleDisappearing = async (sec: number) => {
    setError(null);
    try {
      await updateDoc(doc(db, 'conversations', conversation.id), {
        disappearingSeconds: sec,
        updatedAt: serverTimestamp(),
      });
      setFeedback(
        sec === 0
          ? 'Messages temporaires désactivés.'
          : `Messages temporaires réglés sur ${DISAPPEARING_OPTIONS.find((d) => d.sec === sec)?.label || sec + 's'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mise à jour impossible.');
    }
  };

  const handleToggleE2ee = async () => {
    setError(null);
    if (!peerProfile?.e2eePublicKey) {
      setError("Votre correspondant doit d'abord se connecter une fois à PRUNELLE v2 pour générer sa clé E2EE.");
      return;
    }
    try {
      const next = !conversation.e2eeEnabled;
      await updateDoc(doc(db, 'conversations', conversation.id), {
        e2eeEnabled: next,
        updatedAt: serverTimestamp(),
      });
      setFeedback(
        next
          ? 'Chiffrement de bout en bout (ECDH + AES-GCM) activé sur cette discussion.'
          : 'Chiffrement E2EE désactivé pour les nouveaux messages.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur activation E2EE.');
    }
  };

  const handleToggleChatLock = () => {
    if (!isChatLocked && !hasPinConfigured(currentProfile.uid)) {
      setError('Configurez d’abord votre code secret dans Paramètres → Confidentialité.');
      return;
    }
    setConversationLocked(currentProfile.uid, conversation.id, !isChatLocked);
    setIsChatLocked(!isChatLocked);
    onLockChanged();
    setFeedback(
      !isChatLocked
        ? 'Discussion verrouillée par code / empreinte digitale.'
        : 'Verrouillage retiré pour cette discussion.'
    );
  };

  const handleToggleArchive = async () => {
    const current = conversation.archivedBy || [];
    const next = isArchived
      ? current.filter((id) => id !== currentProfile.uid)
      : [...current, currentProfile.uid];
    await updateDoc(doc(db, 'conversations', conversation.id), {
      archivedBy: next,
      updatedAt: serverTimestamp(),
    });
    setFeedback(isArchived ? 'Discussion désarchivée.' : 'Discussion archivée.');
  };

  const handleToggleMemberAdmin = async (uid: string) => {
    if (!isGroupAdmin) return;
    const admins = conversation.adminIds || [conversation.createdBy];
    const nextAdmins = admins.includes(uid)
      ? admins.filter((id) => id !== uid)
      : [...admins, uid];
    await updateDoc(doc(db, 'conversations', conversation.id), {
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  };

  const handleRemoveGroupMember = async (uid: string) => {
    if (!isGroupAdmin || uid === conversation.createdBy) return;
    const nextIds = conversation.participantIds.filter((id) => id !== uid);
    const nextAdmins = (conversation.adminIds || []).filter((id) => id !== uid);
    await updateDoc(doc(db, 'conversations', conversation.id), {
      participantIds: nextIds,
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  };

  const handleScheduleMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetMs = parseLocalDatetimeToMs(schedDatetime);
    if (!schedText.trim() || targetMs === null) {
      setError('Saisissez un message et choisissez une date future.');
      return;
    }
    setSavingSched(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await createScheduledMessage({
        conversation,
        currentProfile,
        peerProfile,
        plainText: schedText,
        scheduledForMs: targetMs,
      });
      setSchedText('');
      setSchedDatetime(getPresetLocalDatetime('1h'));
      setFeedback(
        res.offlineQueued
          ? 'Message programmé enregistré hors ligne (synchronisation auto au retour).'
          : 'Message programmé enregistré.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur programmation.');
    } finally {
      setSavingSched(false);
    }
  };

  const handleStartEditScheduled = (item: ScheduledMessageItem) => {
    setEditingSchedId(item.id);
    setEditSchedText(decryptedSchedTexts[item.id] ?? item.text);
    const ms =
      parseDateLike(item.scheduledAtIso || item.scheduledFor)?.getTime() ?? Date.now() + 60_000;
    setEditSchedDatetime(toLocalDatetimeInputValue(ms));
    setError(null);
    setFeedback(null);
  };

  const handleSaveEditScheduled = async (item: ScheduledMessageItem) => {
    const targetMs = parseLocalDatetimeToMs(editSchedDatetime);
    if (!editSchedText.trim() || targetMs === null) {
      setError('Renseignez un texte et une date/heure valides.');
      return;
    }
    setBusySchedId(item.id);
    setError(null);
    try {
      await updateScheduledMessage({
        uid: currentProfile.uid,
        item,
        conversation,
        peerProfile,
        plainText: editSchedText,
        scheduledForMs: targetMs,
      });
      setEditingSchedId(null);
      setFeedback('Message programmé mis à jour.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier ce message.');
    } finally {
      setBusySchedId(null);
    }
  };

  const handleCancelScheduled = async (item: ScheduledMessageItem) => {
    setBusySchedId(item.id);
    setError(null);
    try {
      await cancelScheduledMessage(currentProfile.uid, item);
      if (editingSchedId === item.id) setEditingSchedId(null);
      setFeedback('Envoi programmé annulé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'annuler.");
    } finally {
      setBusySchedId(null);
    }
  };

  const handleDeleteScheduled = async (item: ScheduledMessageItem) => {
    setBusySchedId(item.id);
    setError(null);
    try {
      await deleteScheduledMessage(currentProfile.uid, item.id);
      if (editingSchedId === item.id) setEditingSchedId(null);
      setFeedback('Message programmé supprimé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de supprimer.');
    } finally {
      setBusySchedId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-black/8 dark:border-white/10 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold">Outils intelligents & Sécurité</h3>
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
              Sondages, événements, albums, E2EE, éphémères & programmation
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 flex items-center gap-1.5 border-b border-black/6 dark:border-white/8 pb-3">
          {(
            [
              { id: 'tools', label: 'Outils & Médias', icon: <BarChart3 className="w-3.5 h-3.5" /> },
              { id: 'security', label: 'Confidentialité & E2EE', icon: <Shield className="w-3.5 h-3.5" /> },
              { id: 'schedule', label: 'Programmer', icon: <Clock className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#6B2D5C] text-white'
                  : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
          {feedback && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl px-3 py-2">
              {feedback}
            </p>
          )}

          {tab === 'tools' && (
            <div className="space-y-4">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSubTool('poll')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                    subTool === 'poll'
                      ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                      : 'bg-[#FAF9FA] dark:bg-[#100E14]'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Sondage</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSubTool('event')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                    subTool === 'event'
                      ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                      : 'bg-[#FAF9FA] dark:bg-[#100E14]'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Événement</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSubTool('album')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                    subTool === 'album'
                      ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                      : 'bg-[#FAF9FA] dark:bg-[#100E14]'
                  }`}
                >
                  <Images className="w-3.5 h-3.5" />
                  <span>Album photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSubTool('files')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                    subTool === 'files'
                      ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                      : 'bg-[#FAF9FA] dark:bg-[#100E14]'
                  }`}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Médias ({sharedMedia.photos.length + sharedMedia.docs.length})</span>
                </button>
                {conversation.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => setSubTool('members')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                      subTool === 'members'
                        ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'bg-[#FAF9FA] dark:bg-[#100E14]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Membres ({conversation.participantIds.length})</span>
                  </button>
                )}
              </div>

              {subTool === 'poll' && (
                <form onSubmit={handleCreatePoll} className="space-y-3">
                  <input
                    type="text"
                    required
                    maxLength={240}
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Question du sondage..."
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <div className="space-y-2">
                    {pollOptions.map((opt, idx) => (
                      <input
                        key={idx}
                        type="text"
                        maxLength={100}
                        value={opt}
                        onChange={(e) => {
                          const next = [...pollOptions];
                          next[idx] = e.target.value;
                          setPollOptions(next);
                        }}
                        placeholder={`Option ${idx + 1}`}
                        className="w-full min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                      />
                    ))}
                    {pollOptions.length < 5 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions((p) => [...p, ''])}
                        className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter une option</span>
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={creatingPoll}
                    className="w-full min-h-[42px] rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {creatingPoll ? 'Publication...' : 'Publier le sondage dans la discussion'}
                  </button>
                </form>
              )}

              {subTool === 'event' && (
                <form onSubmit={handleCreateEvent} className="space-y-3">
                  <input
                    type="text"
                    required
                    maxLength={140}
                    value={eventTitle}
                    onChange={(e) => setEventTitle(e.target.value)}
                    placeholder="Titre de l'événement (ex : Réunion créative, Anniversaire...)"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <input
                    type="datetime-local"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <input
                    type="text"
                    maxLength={140}
                    value={eventLocation}
                    onChange={(e) => setEventLocation(e.target.value)}
                    placeholder="Lieu ou lien visio (optionnel)"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={creatingEvent}
                    className="w-full min-h-[42px] rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {creatingEvent ? 'Création...' : 'Partager l’événement (RSVP en direct)'}
                  </button>
                </form>
              )}

              {subTool === 'album' && (
                <form onSubmit={handleCreateAlbum} className="space-y-3">
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={albumTitle}
                    onChange={(e) => setAlbumTitle(e.target.value)}
                    placeholder="Nom de l'album collaboratif..."
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <label className="block p-4 rounded-xl border border-dashed border-black/15 dark:border-white/15 text-center text-xs cursor-pointer hover:bg-black/5">
                    <span>
                      {albumFiles.length > 0
                        ? `${albumFiles.length} photo(s) sélectionnée(s)`
                        : 'Sélectionner jusqu’à 6 photos initiales'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => setAlbumFiles(Array.from(e.target.files || []))}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={creatingAlbum}
                    className="w-full min-h-[42px] rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {creatingAlbum ? 'Envoi des photos...' : 'Créer l’album collaboratif'}
                  </button>
                </form>
              )}

              {subTool === 'files' && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-xs font-semibold mb-2">Photos & Vidéos ({sharedMedia.photos.length})</h4>
                    {sharedMedia.photos.length === 0 ? (
                      <p className="text-xs text-[#6E6474]">Aucun média partagé.</p>
                    ) : (
                      <div className="grid grid-cols-4 gap-1.5">
                        {sharedMedia.photos.slice(-12).map((m) => (
                          <a
                            key={m.id}
                            href={m.mediaUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="aspect-square rounded-lg overflow-hidden bg-black/10 block"
                          >
                            {m.type === 'image' ? (
                              <img src={m.mediaUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <video src={m.mediaUrl} className="w-full h-full object-cover" />
                            )}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold mb-2">Documents ({sharedMedia.docs.length})</h4>
                    <div className="space-y-1.5">
                      {sharedMedia.docs.map((d) => (
                        <a
                          key={d.id}
                          href={d.mediaUrl}
                          download={d.mediaName || 'document'}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-2 p-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] text-xs"
                        >
                          <FileText className="w-4 h-4 text-[#6B2D5C]" />
                          <span className="truncate flex-1">{d.mediaName || 'Document'}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold mb-2">Liens partagés ({sharedMedia.links.length})</h4>
                    <div className="space-y-1">
                      {sharedMedia.links.slice(-8).map((l) => (
                        <a
                          key={l.id}
                          href={l.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-2 p-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] text-xs text-blue-600 dark:text-blue-400 truncate"
                        >
                          <Link2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{l.url}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {subTool === 'members' && conversation.type === 'group' && (
                <div className="space-y-2">
                  {conversation.participantIds.map((pid) => {
                    const member = usersMap[pid];
                    const name =
                      pid === currentProfile.uid
                        ? currentProfile.displayName
                        : member?.displayName || conversation.participantNames?.[pid] || 'Membre';
                    const isAdminMember =
                      pid === conversation.createdBy || (conversation.adminIds || []).includes(pid);
                    return (
                      <div
                        key={pid}
                        className="p-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold flex items-center gap-1.5">
                            <span className="truncate">{name}</span>
                            {isAdminMember && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-[#6B2D5C] dark:text-[#DFB5D5]">
                                <Crown className="w-3 h-3" />
                                <span>Admin</span>
                              </span>
                            )}
                          </p>
                        </div>
                        {isGroupAdmin && pid !== conversation.createdBy && pid !== currentProfile.uid && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleMemberAdmin(pid)}
                              className="px-2 py-1 rounded-lg bg-white dark:bg-[#231F2A] text-[11px] font-medium border border-black/8 dark:border-white/10"
                            >
                              {isAdminMember ? 'Rétrograder' : 'Nommer admin'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveGroupMember(pid)}
                              className="px-2 py-1 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-600 text-[11px] font-medium"
                            >
                              Retirer
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              {/* Disappearing messages */}
              <div className="p-3.5 rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2.5">
                <p className="text-xs font-semibold">Messages éphémères (auto-destruction)</p>
                <div className="flex flex-wrap gap-1.5">
                  {DISAPPEARING_OPTIONS.map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      onClick={() => handleToggleDisappearing(opt.sec)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                        (conversation.disappearingSeconds || 0) === opt.sec
                          ? 'bg-[#6B2D5C] text-white'
                          : 'bg-white dark:bg-[#1D1A23] border border-black/8 dark:border-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* E2EE toggle & safety key */}
              {conversation.type === 'direct' && (
                <div className="p-3.5 rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        <span>Chiffrement de bout en bout (E2EE)</span>
                      </p>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                        ECDH P-256 + AES-GCM 256 côté client avant envoi.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleE2ee}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                        conversation.e2eeEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#6B2D5C] text-white'
                      }`}
                    >
                      {conversation.e2eeEnabled ? 'Activé' : 'Activer'}
                    </button>
                  </div>
                  {fingerprint && (
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10">
                      <p className="text-[10px] text-[#6E6474] uppercase tracking-wider">
                        Empreinte de sécurité SHA-256 vérifiée
                      </p>
                      <p className="font-mono-tabular text-xs font-bold mt-0.5">{fingerprint}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Lock conversation & Archive */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleToggleChatLock}
                  className="min-h-[44px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <Lock className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>{isChatLocked ? 'Déverrouiller le chat' : 'Verrouiller (Code / Empreinte)'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleArchive}
                  className="min-h-[44px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <Archive className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>{isArchived ? 'Désarchiver' : 'Archiver la discussion'}</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'schedule' && (
            <div className="space-y-4">
              <form onSubmit={handleScheduleMessage} className="space-y-3">
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={schedText}
                  onChange={(e) => setSchedText(e.target.value)}
                  placeholder="Rédigez le message à envoyer automatiquement..."
                  className="w-full p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSchedDatetime(getPresetLocalDatetime('15m'))}
                    className="px-2.5 py-1 rounded-lg bg-[#F2EEF3] dark:bg-[#231F2A] text-[11px] font-medium hover:opacity-85"
                  >
                    +15 min
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedDatetime(getPresetLocalDatetime('1h'))}
                    className="px-2.5 py-1 rounded-lg bg-[#F2EEF3] dark:bg-[#231F2A] text-[11px] font-medium hover:opacity-85"
                  >
                    +1 heure
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedDatetime(getPresetLocalDatetime('tomorrow8am'))}
                    className="px-2.5 py-1 rounded-lg bg-[#F2EEF3] dark:bg-[#231F2A] text-[11px] font-medium hover:opacity-85"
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
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingSched}
                    className="min-h-[40px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{savingSched ? 'Enregistrement...' : 'Programmer l’envoi'}</span>
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold">
                  Messages programmés ({scheduledItems.length})
                </h4>
                {scheduledItems.length === 0 ? (
                  <p className="text-xs text-[#6E6474]">Aucun message programmé ici.</p>
                ) : (
                  scheduledItems.map((item) => {
                    const schedDate = parseDateLike(item.scheduledAtIso || item.scheduledFor);
                    const schedMs = schedDate?.getTime() ?? Date.now();
                    const isPending = item.status === 'pending';
                    const isEditing = editingSchedId === item.id;
                    const displayText = decryptedSchedTexts[item.id] ?? item.text;
                    return (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                                  isPending
                                    ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                                    : item.status === 'sent'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-black/8 dark:bg-white/10 text-[#6E6474]'
                                }`}
                              >
                                {isPending
                                  ? `En attente · ${formatScheduledCountdown(schedMs)}`
                                  : item.status === 'sent'
                                  ? 'Envoyé'
                                  : 'Annulé'}
                              </span>
                              {item.encrypted && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                                  <Lock className="w-3 h-3" />
                                  <span>E2EE</span>
                                </span>
                              )}
                            </div>

                            {!isEditing && (
                              <>
                                <p className="text-xs font-medium break-words">{displayText}</p>
                                <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                                  Prévu le {formatScheduledDateTime(schedDate, item.timezone)}
                                </p>
                              </>
                            )}
                          </div>

                          {!isEditing && (
                            <div className="flex items-center gap-1 shrink-0">
                              {isPending && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busySchedId === item.id}
                                    onClick={() => handleStartEditScheduled(item)}
                                    className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#5C5361] dark:text-[#CFC8D6]"
                                    title="Modifier"
                                    aria-label="Modifier le message programmé"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busySchedId === item.id}
                                    onClick={() => handleCancelScheduled(item)}
                                    className="p-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 text-amber-700 dark:text-amber-300"
                                    title="Annuler l’envoi"
                                    aria-label="Annuler le message programmé"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={busySchedId === item.id}
                                onClick={() => handleDeleteScheduled(item)}
                                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                title="Supprimer"
                                aria-label="Supprimer le message programmé"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isEditing && (
                          <div className="space-y-2 pt-1">
                            <textarea
                              rows={2}
                              maxLength={4000}
                              value={editSchedText}
                              onChange={(e) => setEditSchedText(e.target.value)}
                              className="w-full p-2.5 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                            />
                            <input
                              type="datetime-local"
                              value={editSchedDatetime}
                              onChange={(e) => setEditSchedDatetime(e.target.value)}
                              className="w-full min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingSchedId(null)}
                                className="px-3 py-1.5 rounded-lg border border-black/10 dark:border-white/10 text-[11px] font-medium"
                              >
                                Fermer
                              </button>
                              <button
                                type="button"
                                disabled={busySchedId === item.id}
                                onClick={() => handleSaveEditScheduled(item)}
                                className="px-3 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-semibold flex items-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Enregistrer</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

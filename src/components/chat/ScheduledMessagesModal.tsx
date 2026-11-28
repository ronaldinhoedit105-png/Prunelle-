import React, { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Lock,
  MessageSquare,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { parseDateLike } from '../../lib/firebase';
import {
  cancelScheduledMessage,
  deleteScheduledMessage,
  formatScheduledCountdown,
  formatScheduledDateTime,
  getLocalTimezone,
  getPresetLocalDatetime,
  parseLocalDatetimeToMs,
  resolveScheduledDisplayText,
  toLocalDatetimeInputValue,
  updateScheduledMessage,
} from '../../lib/scheduledMessages';
import type {
  Conversation,
  ScheduledMessageItem,
  UserPublicProfile,
} from '../../types/prunelle';

interface ScheduledMessagesModalProps {
  open: boolean;
  onClose: () => void;
  scheduledItems: ScheduledMessageItem[];
  conversations: Conversation[];
  currentProfile: UserPublicProfile;
  usersMap: Record<string, UserPublicProfile>;
  onOpenConversation?: (conv: Conversation) => void;
}

export function ScheduledMessagesModal({
  open,
  onClose,
  scheduledItems,
  conversations,
  currentProfile,
  usersMap,
  onOpenConversation,
}: ScheduledMessagesModalProps) {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [decryptedTexts, setDecryptedTexts] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editDatetime, setEditDatetime] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFeedback(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const resolveAll = async () => {
      const next: Record<string, string> = {};
      for (const item of scheduledItems) {
        if (!item.encrypted) {
          next[item.id] = item.text;
          continue;
        }
        const conv = conversations.find((c) => c.id === item.conversationId);
        const peerId = conv?.participantIds.find((id) => id !== currentProfile.uid);
        const peer = peerId ? usersMap[peerId] : undefined;
        next[item.id] = await resolveScheduledDisplayText(item, currentProfile.uid, peer);
      }
      if (!cancelled) setDecryptedTexts(next);
    };
    void resolveAll();
    return () => {
      cancelled = true;
    };
  }, [open, scheduledItems, conversations, currentProfile.uid, usersMap]);

  if (!open) return null;

  const filtered = scheduledItems.filter((item) =>
    filter === 'pending' ? item.status === 'pending' : true
  );
  const pendingCount = scheduledItems.filter((i) => i.status === 'pending').length;

  const startEdit = (item: ScheduledMessageItem) => {
    setError(null);
    setFeedback(null);
    setEditingId(item.id);
    setEditText(decryptedTexts[item.id] ?? (item.encrypted ? '' : item.text));
    setEditDatetime(toLocalDatetimeInputValue(item.scheduledFor));
  };

  const handleSaveEdit = async (item: ScheduledMessageItem) => {
    const targetMs = parseLocalDatetimeToMs(editDatetime);
    if (!targetMs || targetMs <= Date.now() + 15_000) {
      setError('Veuillez choisir une date et heure futures (au moins +1 min).');
      return;
    }
    if (!editText.trim()) {
      setError('Le message ne peut pas être vide.');
      return;
    }
    setBusyId(item.id);
    setError(null);
    try {
      const conv = conversations.find((c) => c.id === item.conversationId);
      const peerId = conv?.participantIds.find((id) => id !== currentProfile.uid);
      const peer = peerId ? usersMap[peerId] : undefined;
      const res = await updateScheduledMessage({
        uid: currentProfile.uid,
        item,
        conversation: conv,
        peerProfile: peer,
        plainText: editText,
        scheduledForMs: targetMs,
      });
      setEditingId(null);
      setFeedback(
        res.offlineQueued
          ? 'Modification enregistrée hors ligne — synchronisation automatique au retour du réseau.'
          : 'Message programmé mis à jour.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier ce message.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (item: ScheduledMessageItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await cancelScheduledMessage(currentProfile.uid, item);
      setFeedback(
        res.offlineQueued
          ? 'Annulation enregistrée hors ligne.'
          : 'Envoi programmé annulé.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'annuler ce message.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: ScheduledMessageItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      await deleteScheduledMessage(currentProfile.uid, item.id);
      if (editingId === item.id) setEditingId(null);
      setFeedback('Message programmé supprimé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de supprimer ce message.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-black/8 dark:border-white/10 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Messages programmés ({pendingCount})</span>
            </h3>
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
              Fuseau local : {getLocalTimezone()} · Envoi automatique à l’heure prévue
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-2 flex items-center gap-2 border-b border-black/6 dark:border-white/8">
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold ${
              filter === 'pending'
                ? 'bg-[#6B2D5C] text-white'
                : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
            }`}
          >
            En attente ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold ${
              filter === 'all'
                ? 'bg-[#6B2D5C] text-white'
                : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
            }`}
          >
            Historique complet ({scheduledItems.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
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

          {filtered.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Clock className="w-8 h-8 mx-auto text-[#9A91A1]" />
              <p className="text-sm font-medium">
                {filter === 'pending'
                  ? 'Aucun message en attente d’envoi'
                  : 'Aucun message programmé enregistré'}
              </p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] max-w-sm mx-auto">
                Ouvrez une discussion et utilisez l’icône horloge à côté du bouton Envoyer pour programmer un message.
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const conv = conversations.find((c) => c.id === item.conversationId);
              const schedDate = parseDateLike(item.scheduledFor);
              const targetMs = schedDate ? schedDate.getTime() : 0;
              const isEditing = editingId === item.id;
              const isBusy = busyId === item.id;
              const previewText = decryptedTexts[item.id] ?? item.text;

              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/8 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] truncate">
                          {item.conversationTitle || conv?.title || 'Discussion'}
                        </span>
                        {item.encrypted && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium"
                            title="Chiffré de bout en bout (E2EE)"
                          >
                            <Lock className="w-3 h-3" />
                            <span>E2EE</span>
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                            item.status === 'sent'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : item.status === 'cancelled'
                              ? 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {item.status === 'sent'
                            ? 'Envoyé'
                            : item.status === 'cancelled'
                            ? 'Annulé'
                            : targetMs > 0
                            ? formatScheduledCountdown(targetMs)
                            : 'En attente'}
                        </span>
                      </div>

                      {!isEditing && (
                        <p className="text-xs text-[#171419] dark:text-[#F4F1F6] mt-1.5 break-words">
                          {previewText}
                        </p>
                      )}

                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-1">
                        {formatScheduledDateTime(item.scheduledFor, item.timezone)}
                      </p>
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-1 shrink-0">
                        {conv && onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenConversation(conv);
                              onClose();
                            }}
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6E6474] dark:text-[#A9A0AE]"
                            title="Ouvrir la discussion"
                            aria-label="Ouvrir la discussion"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {item.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEdit(item)}
                              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6B2D5C] dark:text-[#DFB5D5]"
                              title="Modifier"
                              aria-label="Modifier le message programmé"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleCancel(item)}
                              className="p-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 text-amber-700 dark:text-amber-400"
                              title="Annuler l'envoi"
                              aria-label="Annuler l'envoi programmé"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item)}
                          className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 dark:text-red-400"
                          title="Supprimer"
                          aria-label="Supprimer le message programmé"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditing && (
                    <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
                      <textarea
                        rows={2}
                        maxLength={4000}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full p-2.5 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditDatetime(getPresetLocalDatetime('15m'))}
                          className="px-2 py-1 rounded-lg bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[11px]"
                        >
                          +15 min
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditDatetime(getPresetLocalDatetime('1h'))}
                          className="px-2 py-1 rounded-lg bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[11px]"
                        >
                          +1 heure
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditDatetime(getPresetLocalDatetime('tomorrow8am'))}
                          className="px-2 py-1 rounded-lg bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[11px]"
                        >
                          Demain 08:00
                        </button>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="datetime-local"
                          min={toLocalDatetimeInputValue(Date.now() + 60_000)}
                          value={editDatetime}
                          onChange={(e) => setEditDatetime(e.target.value)}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveEdit(item)}
                            className="min-h-[38px] px-3 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Enregistrer</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setEditingId(null)}
                            className="min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

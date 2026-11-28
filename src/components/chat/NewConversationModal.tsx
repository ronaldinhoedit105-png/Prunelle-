import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bookmark,
  Check,
  Loader2,
  Phone,
  Search,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { emitNotificationToUser } from '../../lib/notifications';
import {
  detectCountryByPhonePrefix,
  looksLikeEmail,
  WORLD_COUNTRIES,
} from '../../lib/countries';
import { lookupUserByPhone, maskPhoneNumber, saveUserContact } from '../../lib/phoneUtils';
import type {
  ContactRequestItem,
  Conversation,
  SavedContactItem,
  UserPublicProfile,
} from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';

interface NewConversationModalProps {
  open: boolean;
  onClose: () => void;
  currentProfile: UserPublicProfile;
  existingConversations: Conversation[];
  savedContacts?: SavedContactItem[];
  usersMap?: Record<string, UserPublicProfile>;
  contactUids?: Set<string>;
  blockedUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  onSelectConversation: (conv: Conversation) => void;
  onViewProfile?: (user: UserPublicProfile) => void;
}

export function NewConversationModal({
  open,
  onClose,
  currentProfile,
  existingConversations,
  savedContacts = [],
  usersMap = {},
  contactUids,
  blockedUids,
  globalAnimationsEnabled = true,
  onSelectConversation,
  onViewProfile,
}: NewConversationModalProps) {
  const [mode, setMode] = useState<'direct' | 'group' | 'requests'>('direct');
  const [searchTerm, setSearchTerm] = useState('');
  const [incomingRequests, setIncomingRequests] = useState<ContactRequestItem[]>([]);
  const [selectedGroupUsers, setSelectedGroupUsers] = useState<UserPublicProfile[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [phoneCountryIso, setPhoneCountryIso] = useState('CD');
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneLookupLoading, setPhoneLookupLoading] = useState(false);
  const [phoneFoundUser, setPhoneFoundUser] = useState<UserPublicProfile | null>(null);
  const [phoneFoundMasked, setPhoneFoundMasked] = useState<string>('');
  const [savingContact, setSavingContact] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const savedSet = useMemo(
    () => new Set(savedContacts.map((c) => c.contactUid || c.id)),
    [savedContacts]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFeedback(null);
    setPhoneFoundUser(null);
    setPhoneFoundMasked('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const reqQ = query(
      collection(db, 'contactRequests'),
      where('recipientId', '==', currentProfile.uid),
      where('status', '==', 'pending')
    );
    const unsub = onSnapshot(
      reqQ,
      (snap) => {
        setIncomingRequests(snap.docs.map((d) => d.data() as ContactRequestItem));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'contactRequests');
        }
      }
    );
    return () => unsub();
  }, [open, currentProfile.uid]);

  // Build selectable list strictly from saved contacts + existing conversation peers (never dump global directory)
  const knownContacts = useMemo(() => {
    const map = new Map<string, UserPublicProfile>();
    for (const c of savedContacts) {
      const uid = c.contactUid || c.id;
      if (!uid || uid === currentProfile.uid || blockedUids?.has(uid)) continue;
      map.set(
        uid,
        usersMap[uid] || {
          uid,
          displayName: c.displayName,
          handle: c.handle,
          photoURL: c.photoURL || '',
          isDiscoverable: true,
          showBirthday: false,
          showLastSeen: true,
          readReceipts: true,
          online: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      );
    }
    for (const conv of existingConversations) {
      for (const pid of conv.participantIds) {
        if (pid === currentProfile.uid || blockedUids?.has(pid) || map.has(pid)) continue;
        if (usersMap[pid]) {
          map.set(pid, usersMap[pid]);
        } else if (conv.participantNames?.[pid]) {
          map.set(pid, {
            uid: pid,
            displayName: conv.participantNames[pid],
            handle:
              conv.participantNames[pid]
                .toLowerCase()
                .replace(/[^a-z0-9]/g, '')
                .slice(0, 14) || 'contact',
            photoURL: '',
            isDiscoverable: true,
            showBirthday: false,
            showLastSeen: true,
            readReceipts: true,
            online: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'fr')
    );
  }, [savedContacts, existingConversations, usersMap, currentProfile.uid, blockedUids]);

  if (!open) return null;

  const isEmailQuery = looksLikeEmail(searchTerm) || searchTerm.includes('@');
  const filtered = isEmailQuery
    ? []
    : knownContacts.filter((u) => {
        const q = searchTerm.trim().toLowerCase().replace(/^@/, '');
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.handle.toLowerCase().includes(q)
        );
      });

  const startDirectChat = async (target: UserPublicProfile) => {
    setError(null);
    setFeedback(null);
    if (blockedUids?.has(target.uid)) {
      setError('Vous avez bloqué cet utilisateur. Débloquez-le dans Contacts > Bloqués.');
      return;
    }

    const existing = existingConversations.find(
      (c) =>
        c.type === 'direct' &&
        c.participantIds.length === 2 &&
        c.participantIds.includes(target.uid)
    );
    if (existing) {
      onSelectConversation(existing);
      onClose();
      return;
    }

    const policy = target.contactPolicy || 'everyone';
    if (policy === 'nobody') {
      setError(`${target.displayName} n'accepte pas de nouvelles demandes de contact.`);
      return;
    }

    if (policy === 'approval') {
      try {
        const reqId = generateSafeId('creq');
        await setDoc(doc(db, 'contactRequests', reqId), {
          id: reqId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL || '',
          recipientId: target.uid,
          recipientName: target.displayName,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        void emitNotificationToUser({
          recipientId: target.uid,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'contact_request',
          title: 'Demande de contact PRUNELLE',
          body: `${currentProfile.displayName} souhaite démarrer une discussion avec vous.`,
          targetSection: 'chats',
          dedupeKey: `creq_${currentProfile.uid}_${target.uid}`,
        });
        setFeedback(`Demande de contact envoyée à ${target.displayName} (en attente d’approbation).`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible d'envoyer la demande.");
      }
      return;
    }

    const convId = generateSafeId('conv');
    const payload = {
      id: convId,
      type: 'direct' as const,
      participantIds: [currentProfile.uid, target.uid],
      participantNames: {
        [currentProfile.uid]: currentProfile.displayName,
        [target.uid]: target.displayName,
      },
      createdBy: currentProfile.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'conversations', convId), payload);
      onSelectConversation({
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    }
  };

  const handleExplicitSavePhoneContact = async () => {
    if (!phoneFoundUser) return;
    setError(null);
    setFeedback(null);
    setSavingContact(true);
    try {
      await saveUserContact(currentProfile.uid, phoneFoundUser, phoneFoundMasked);
      setFeedback(`${phoneFoundUser.displayName} ajouté à votre carnet de contacts.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’ajouter ce contact.');
    } finally {
      setSavingContact(false);
    }
  };

  const handleAcceptRequest = async (reqItem: ContactRequestItem) => {
    setError(null);
    try {
      await updateDoc(doc(db, 'contactRequests', reqItem.id), {
        status: 'approved',
        updatedAt: serverTimestamp(),
      });
      const existing = existingConversations.find(
        (c) =>
          c.type === 'direct' &&
          c.participantIds.length === 2 &&
          c.participantIds.includes(reqItem.senderId)
      );
      if (existing) {
        onSelectConversation(existing);
        onClose();
        return;
      }
      const convId = generateSafeId('conv');
      const payload = {
        id: convId,
        type: 'direct' as const,
        participantIds: [currentProfile.uid, reqItem.senderId],
        participantNames: {
          [currentProfile.uid]: currentProfile.displayName,
          [reqItem.senderId]: reqItem.senderName,
        },
        createdBy: currentProfile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'conversations', convId), payload);
      onSelectConversation({
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'accepter la demande.");
    }
  };

  const handleDeclineRequest = async (reqId: string) => {
    try {
      await updateDoc(doc(db, 'contactRequests', reqId), {
        status: 'declined',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur.');
    }
  };

  const startSavedNotes = async () => {
    setError(null);
    const existing = existingConversations.find((c) => c.type === 'saved');
    if (existing) {
      onSelectConversation(existing);
      onClose();
      return;
    }
    const convId = generateSafeId('saved');
    const payload = {
      id: convId,
      type: 'saved' as const,
      title: 'Messages enregistrés',
      participantIds: [currentProfile.uid],
      participantNames: {
        [currentProfile.uid]: currentProfile.displayName,
      },
      createdBy: currentProfile.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'conversations', convId), payload);
      onSelectConversation({
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    }
  };

  const toggleGroupUser = (u: UserPublicProfile) => {
    if (u.contactPolicy === 'nobody') {
      setError(`${u.displayName} n'accepte pas les ajouts directs.`);
      return;
    }
    setSelectedGroupUsers((prev) =>
      prev.some((x) => x.uid === u.uid)
        ? prev.filter((x) => x.uid !== u.uid)
        : prev.length < 24
        ? [...prev, u]
        : prev
    );
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupTitle.trim() || selectedGroupUsers.length === 0) {
      setError('Donnez un nom au groupe et sélectionnez au moins un contact.');
      return;
    }
    const convId = generateSafeId('grp');
    const participantIds = [currentProfile.uid, ...selectedGroupUsers.map((u) => u.uid)];
    const participantNames: Record<string, string> = {
      [currentProfile.uid]: currentProfile.displayName,
    };
    selectedGroupUsers.forEach((u) => {
      participantNames[u.uid] = u.displayName;
    });

    const payload = {
      id: convId,
      type: 'group' as const,
      title: groupTitle.trim().slice(0, 100),
      participantIds,
      participantNames,
      adminIds: [currentProfile.uid],
      createdBy: currentProfile.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'conversations', convId), payload);
      onSelectConversation({
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le groupe.');
    }
  };

  const handleLookupByPhone = async () => {
    setError(null);
    setFeedback(null);
    setPhoneFoundUser(null);
    const raw = phoneInput.trim();
    if (!raw) return;
    if (looksLikeEmail(raw) || raw.includes('@')) {
      setError('La recherche par adresse e-mail est désactivée. Saisissez un numéro de téléphone.');
      return;
    }
    setPhoneLookupLoading(true);
    try {
      const res = await lookupUserByPhone(
        currentProfile.uid,
        raw,
        phoneCountryIso
      );
      if (res.status === 'self') {
        setFeedback(res.message);
      } else if (res.status === 'not_found') {
        setError(res.message);
      } else if (res.status === 'blocked' || res.status === 'private') {
        setFeedback(res.message);
      } else if (res.user) {
        setPhoneFoundUser(res.user);
        setPhoneFoundMasked(maskPhoneNumber(res.e164));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la recherche par numéro.');
    } finally {
      setPhoneLookupLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white dark:bg-[#17151C] rounded-t-3xl sm:rounded-2xl border border-black/8 dark:border-white/10 max-h-[88vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/6 dark:border-white/8">
          <h2 className="font-display text-base font-bold">Nouvelle discussion</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 border-b border-black/6 dark:border-white/8">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#100E14]">
            <button
              type="button"
              onClick={() => setMode('direct')}
              className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                mode === 'direct'
                  ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              Contact direct
            </button>
            <button
              type="button"
              onClick={() => setMode('group')}
              className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                mode === 'group'
                  ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Groupe</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('requests')}
              className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                mode === 'requests'
                  ? 'bg-white dark:bg-[#231F2A] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Demandes ({incomingRequests.length})</span>
            </button>
          </div>

          {mode === 'group' && (
            <input
              type="text"
              maxLength={100}
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="Nom du groupe (ex : Famille, Équipe Projet)"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
            />
          )}

          {mode !== 'requests' && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filtrer mes contacts par nom..."
                  className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
                />
              </div>

              {mode === 'direct' && (
                <div className="p-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#6E6474] dark:text-[#9A91A1]">
                    <Phone className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                    <span>Rechercher par numéro de téléphone</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={phoneCountryIso}
                      onChange={(e) => setPhoneCountryIso(e.target.value)}
                      aria-label="Indicatif pays"
                      className="min-h-[38px] max-w-[115px] px-2 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                    >
                      {WORLD_COUNTRIES.map((c) => (
                        <option key={c.iso} value={c.iso}>
                          {c.flag} +{c.dialCode}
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
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleLookupByPhone();
                        }
                      }}
                      placeholder="+243 812 345 678"
                      className="flex-1 min-w-0 min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                    />
                    <button
                      type="button"
                      disabled={phoneLookupLoading || !phoneInput.trim()}
                      onClick={() => void handleLookupByPhone()}
                      className="min-h-[38px] px-3 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium disabled:opacity-50"
                    >
                      {phoneLookupLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Trouver'}
                    </button>
                  </div>
                  {phoneFoundUser && (
                    <div className="p-2.5 rounded-lg bg-white dark:bg-[#17151C] border border-[#6B2D5C]/30 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar
                          src={phoneFoundUser.photoURL}
                          profile={phoneFoundUser}
                          name={phoneFoundUser.displayName}
                          size="sm"
                          viewerUid={currentProfile.uid}
                          contactUids={contactUids}
                          globalAnimationsEnabled={globalAnimationsEnabled}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{phoneFoundUser.displayName}</p>
                          <p className="text-[10px] text-[#6E6474] truncate">
                            @{phoneFoundUser.handle} · {phoneFoundMasked}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={savedSet.has(phoneFoundUser.uid) || savingContact}
                          onClick={() => void handleExplicitSavePhoneContact()}
                          className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 ${
                            savedSet.has(phoneFoundUser.uid)
                              ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                              : 'border border-[#6B2D5C]/40 text-[#6B2D5C] dark:text-[#DFB5D5]'
                          }`}
                        >
                          {savedSet.has(phoneFoundUser.uid) ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Ajouté</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Ajouter aux contacts</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void startDirectChat(phoneFoundUser)}
                          className="min-h-[34px] px-3 rounded-lg bg-[#6B2D5C] text-white text-xs font-semibold"
                        >
                          Discuter
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 px-3 py-2 bg-red-50 dark:bg-red-950/30 rounded-xl">
              {error}
            </p>
          )}
          {feedback && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 px-3 py-2 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl">
              {feedback}
            </p>
          )}

          {mode === 'requests' ? (
            incomingRequests.length === 0 ? (
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] px-3 py-8 text-center">
                Aucune demande de contact en attente.
              </p>
            ) : (
              incomingRequests.map((reqItem) => (
                <div
                  key={reqItem.id}
                  className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{reqItem.senderName}</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      Souhaite démarrer une discussion
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAcceptRequest(reqItem)}
                      className="px-3 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-semibold"
                    >
                      Accepter
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeclineRequest(reqItem.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/10 text-xs"
                    >
                      Refuser
                    </button>
                  </div>
                </div>
              ))
            )
          ) : (
            <>
              {mode === 'direct' && (
                <button
                  type="button"
                  onClick={startSavedNotes}
                  className="w-full min-h-[56px] px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-3 text-left transition-colors"
                >
                  <div className="w-11 h-11 rounded-full bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
                    <Bookmark className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">Messages enregistrés</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                      Votre espace personnel pour notes, fichiers et rappels
                    </p>
                  </div>
                </button>
              )}

              {isEmailQuery ? (
                <div className="px-4 py-6 text-center space-y-1">
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                    La recherche par adresse e-mail est désactivée sur PRUNELLE.
                  </p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Utilisez le nom d’un contact ou le champ « Rechercher par numéro de téléphone » ci-dessus.
                  </p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-1.5">
                  <p className="text-sm font-medium">Aucun contact enregistré trouvé</p>
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                    Saisissez le numéro international d’un ami ci-dessus pour le retrouver et l’ajouter.
                  </p>
                </div>
              ) : (
                filtered.map((user) => {
                  const isSelected = selectedGroupUsers.some((u) => u.uid === user.uid);
                  return (
                    <div
                      key={user.uid}
                      className="w-full min-h-[56px] px-3 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-3 text-left transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (onViewProfile) {
                            onClose();
                            onViewProfile(user);
                          }
                        }}
                        className="shrink-0 rounded-full"
                        title="Voir le profil"
                      >
                        <Avatar
                          profile={user}
                          name={user.displayName}
                          online={user.online}
                          viewerUid={currentProfile.uid}
                          contactUids={contactUids}
                          globalAnimationsEnabled={globalAnimationsEnabled}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'direct' ? startDirectChat(user) : toggleGroupUser(user)
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-sm font-semibold truncate flex items-center gap-1">
                          <span className="truncate">{user.displayName}</span>
                          {user.verifiedBadge && <VerifiedBadge size="xs" />}
                        </p>
                        <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                          @{user.handle.replace(/^@/, '')}
                          {user.contactPolicy === 'approval' ? ' · Approbation requise' : ''}
                          {user.bio ? ` · ${user.bio}` : ''}
                        </p>
                      </button>
                      {mode === 'group' && (
                        <button
                          type="button"
                          onClick={() => toggleGroupUser(user)}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-[#6B2D5C] border-[#6B2D5C] text-white'
                              : 'border-black/20 dark:border-white/20'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {mode === 'group' && (
          <div className="p-4 border-t border-black/6 dark:border-white/8">
            <button
              type="button"
              onClick={createGroup}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium transition-colors"
            >
              Créer le groupe ({selectedGroupUsers.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

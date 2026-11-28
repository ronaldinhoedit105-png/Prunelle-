import React, { useEffect, useState } from 'react';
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
  Ban,
  Check,
  Loader2,
  MessageCircle,
  Phone,
  PhoneCall,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  detectCountryByPhonePrefix,
  looksLikeEmail,
  WORLD_COUNTRIES,
} from '../../lib/countries';
import { emitNotificationToUser } from '../../lib/notifications';
import {
  blockUser,
  lookupUserByPhone,
  maskPhoneNumber,
  removeUserContact,
  saveUserContact,
  unblockUser,
} from '../../lib/phoneUtils';
import { useTranslation } from '../../i18n/translations';
import type {
  BlockedUserItem,
  CallMode,
  ContactRequestItem,
  Conversation,
  SavedContactItem,
  UserPublicProfile,
} from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';

interface ContactsViewProps {
  currentProfile: UserPublicProfile;
  existingConversations: Conversation[];
  savedContacts: SavedContactItem[];
  blockedUsers?: BlockedUserItem[];
  blockedUids?: Set<string>;
  usersMap: Record<string, UserPublicProfile>;
  globalAnimationsEnabled?: boolean;
  onSelectConversation: (conv: Conversation) => void;
  onStartCall: (targetUser: UserPublicProfile, mode: CallMode) => void;
  onViewProfile?: (user: UserPublicProfile) => void;
  onNavigateToPhoneSettings?: () => void;
}

export function ContactsView({
  currentProfile,
  existingConversations,
  savedContacts,
  blockedUsers = [],
  blockedUids,
  usersMap,
  globalAnimationsEnabled = true,
  onSelectConversation,
  onStartCall,
  onViewProfile,
  onNavigateToPhoneSettings,
}: ContactsViewProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'book' | 'phone' | 'requests' | 'blocked'>('book');

  const [phoneCountryIso, setPhoneCountryIso] = useState('CD');
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneResult, setPhoneResult] = useState<{
    profile: UserPublicProfile;
    masked: string;
  } | null>(null);
  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [incomingRequests, setIncomingRequests] = useState<ContactRequestItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyActionUid, setBusyActionUid] = useState<string | null>(null);

  const contactUidsSet = new Set(savedContacts.map((c) => c.contactUid || c.id));
  const blockedSet = blockedUids || new Set(blockedUsers.map((b) => b.id));

  // Sync incoming pending contact requests
  useEffect(() => {
    const q = query(
      collection(db, 'contactRequests'),
      where('recipientId', '==', currentProfile.uid),
      where('status', '==', 'pending')
    );
    const unsub = onSnapshot(
      q,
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
  }, [currentProfile.uid]);

  const handleSearchByPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    setPhoneNotice(null);
    setPhoneResult(null);
    const raw = phoneInput.trim();
    if (!raw) return;

    if (looksLikeEmail(raw) || raw.includes('@')) {
      setPhoneError(
        'La recherche par adresse e-mail est désactivée. Saisissez un numéro de téléphone international (ex : +243 812 345 678).'
      );
      return;
    }

    setPhoneLoading(true);
    try {
      const res = await lookupUserByPhone(
        currentProfile.uid,
        raw,
        phoneCountryIso
      );
      if (res.status === 'self') {
        setPhoneNotice(res.message);
      } else if (res.status === 'not_found') {
        setPhoneNotice(res.message);
      } else if (res.status === 'blocked') {
        setPhoneNotice(res.message);
      } else if (res.status === 'private') {
        setPhoneNotice(res.message);
      } else if (res.user) {
        setPhoneResult({ profile: res.user, masked: maskPhoneNumber(res.e164) });
      }
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Impossible de rechercher ce numéro.');
    } finally {
      setPhoneLoading(false);
    }
  };

  const handleAddContact = async (target: UserPublicProfile, maskedPhone?: string) => {
    setFeedback(null);
    setPhoneError(null);

    if (blockedSet.has(target.uid)) {
      setPhoneError('Débloquez cet utilisateur avant de l’ajouter à vos contacts.');
      return;
    }

    if (contactUidsSet.has(target.uid)) {
      setFeedback(`${target.displayName} est déjà dans vos contacts.`);
      return;
    }

    if (target.contactPolicy === 'nobody') {
      setPhoneError(`${target.displayName} n'accepte pas de nouveaux ajouts.`);
      return;
    }

    setBusyActionUid(target.uid);
    try {
      if (target.contactPolicy === 'approval') {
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
          title: 'Demande de contact',
          body: `${currentProfile.displayName} souhaite vous ajouter dans ses contacts.`,
          targetSection: 'contacts',
          targetId: reqId,
          dedupeKey: `creq_${currentProfile.uid}_${target.uid}`,
        });
        setFeedback(`Demande envoyée à ${target.displayName}.`);
        return;
      }

      await saveUserContact(currentProfile.uid, target, maskedPhone);
      setFeedback(`${target.displayName} ajouté à votre carnet de contacts.`);
      window.setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible d’ajouter ce contact.'
      );
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleRemoveContact = async (c: SavedContactItem) => {
    setPhoneError(null);
    setFeedback(null);
    setBusyActionUid(c.id);
    try {
      await removeUserContact(currentProfile.uid, c.id);
      setFeedback(`${c.displayName} retiré de vos contacts.`);
      window.setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible de supprimer ce contact.'
      );
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleBlockUser = async (
    target: Pick<UserPublicProfile, 'uid' | 'displayName' | 'handle' | 'photoURL'>
  ) => {
    setPhoneError(null);
    setFeedback(null);
    setBusyActionUid(target.uid);
    try {
      await blockUser(currentProfile.uid, target);
      if (phoneResult?.profile.uid === target.uid) {
        setPhoneResult(null);
      }
      setFeedback(`${target.displayName} a été bloqué(e) et retiré(e) de vos contacts.`);
      window.setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible de bloquer cet utilisateur.'
      );
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleUnblockUser = async (blocked: BlockedUserItem) => {
    setPhoneError(null);
    setFeedback(null);
    setBusyActionUid(blocked.id);
    try {
      await unblockUser(currentProfile.uid, blocked.id);
      setFeedback(`${blocked.displayName} a été débloqué(e).`);
      window.setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible de débloquer cet utilisateur.'
      );
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleOpenChat = async (target: UserPublicProfile) => {
    setPhoneError(null);
    if (blockedSet.has(target.uid)) {
      setPhoneError('Vous avez bloqué cet utilisateur. Débloquez-le pour lui écrire.');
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
      return;
    }

    if (target.contactPolicy === 'nobody') {
      setPhoneError(`${target.displayName} n'accepte pas les nouveaux messages directs.`);
      return;
    }
    if (target.contactPolicy === 'approval') {
      await handleAddContact(target);
      return;
    }

    const convId = generateSafeId('dm');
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
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible de démarrer cette discussion.'
      );
    }
  };

  const handleRespondRequest = async (req: ContactRequestItem, accept: boolean) => {
    setPhoneError(null);
    try {
      await updateDoc(doc(db, 'contactRequests', req.id), {
        status: accept ? 'approved' : 'declined',
        updatedAt: serverTimestamp(),
      });
      if (accept) {
        const senderProf: UserPublicProfile = usersMap[req.senderId] || {
          uid: req.senderId,
          displayName: req.senderName,
          handle:
            req.senderName
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '')
              .slice(0, 14) || 'utilisateur',
          photoURL: req.senderPhotoURL || '',
          isDiscoverable: true,
          showBirthday: false,
          showLastSeen: true,
          readReceipts: true,
          online: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await saveUserContact(currentProfile.uid, senderProf);
        await handleOpenChat(senderProf);
      }
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Impossible de traiter cette demande.'
      );
    }
  };

  const filteredBook = savedContacts
    .filter((c) => !blockedSet.has(c.id))
    .filter((c) => {
      const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.handle.toLowerCase().includes(q) ||
        (c.phoneMasked || '').includes(q)
      );
    });

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA] dark:bg-[#100E14] p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {t.contacts.title}
            </h1>
            <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
              {t.contacts.subtitle}
            </p>
          </div>
          {onNavigateToPhoneSettings && (
            <button
              type="button"
              onClick={onNavigateToPhoneSettings}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-2 self-start sm:self-auto"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>Mon numéro de téléphone</span>
            </button>
          )}
        </header>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1.5 p-1 rounded-2xl bg-[#EFEBF1] dark:bg-[#18151F] w-fit max-w-full">
          {[
            { id: 'book' as const, label: `${t.contacts.savedTitle} (${filteredBook.length})` },
            { id: 'phone' as const, label: 'Ajouter par n°' },
            { id: 'requests' as const, label: `${t.contacts.requestsTitle} (${incomingRequests.length})` },
            { id: 'blocked' as const, label: `Bloqués (${blockedUsers.length})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setFeedback(null);
                setPhoneError(null);
              }}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1] hover:text-[#171419] dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {feedback && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {phoneError && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-600 dark:text-red-400">
            {phoneError}
          </div>
        )}

        {tab === 'phone' && (
          <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold flex items-center gap-2">
                <Phone className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Retrouver et ajouter un ami par numéro</span>
              </h2>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Saisissez un numéro de téléphone international (+243, +33, +1…). Aucune adresse e-mail n’est utilisée.
              </p>
            </div>

            <form onSubmit={handleSearchByPhone} className="flex flex-col sm:flex-row gap-2.5">
              <select
                value={phoneCountryIso}
                onChange={(e) => setPhoneCountryIso(e.target.value)}
                aria-label="Indicatif pays"
                className="min-h-[44px] sm:w-52 px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
              >
                {WORLD_COUNTRIES.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    {c.flag} {c.name} (+{c.dialCode})
                  </option>
                ))}
              </select>
              <input
                type="tel"
                required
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
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
              />
              <button
                type="submit"
                disabled={phoneLoading || !phoneInput.trim()}
                className="min-h-[44px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {phoneLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>Rechercher</span>
              </button>
            </form>

            {phoneNotice && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
                {phoneNotice}
              </div>
            )}

            {phoneResult && (
              <div className="p-4 rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-[#6B2D5C]/30 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onViewProfile?.(phoneResult.profile)}
                  className="flex items-center gap-3 min-w-0 text-left"
                >
                  <Avatar
                    src={phoneResult.profile.photoURL}
                    profile={phoneResult.profile}
                    name={phoneResult.profile.displayName}
                    size="md"
                    viewerUid={currentProfile.uid}
                    contactUids={contactUidsSet}
                    globalAnimationsEnabled={globalAnimationsEnabled}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-bold truncate">{phoneResult.profile.displayName}</p>
                      {phoneResult.profile.verifiedBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                      @{phoneResult.profile.handle} · {phoneResult.masked}
                    </p>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      contactUidsSet.has(phoneResult.profile.uid) ||
                      busyActionUid === phoneResult.profile.uid
                    }
                    onClick={() => void handleAddContact(phoneResult.profile, phoneResult.masked)}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                      contactUidsSet.has(phoneResult.profile.uid)
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/40'
                        : 'border border-[#6B2D5C]/40 text-[#6B2D5C] dark:text-[#DFB5D5] hover:bg-[#EFE6ED]/60 dark:hover:bg-[#2B1E2A]/60'
                    }`}
                  >
                    {contactUidsSet.has(phoneResult.profile.uid) ? (
                      <>
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Ajouté aux contacts</span>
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
                    onClick={() => void handleOpenChat(phoneResult.profile)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Discuter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartCall(phoneResult.profile, 'audio')}
                    className="min-h-[38px] min-w-[38px] rounded-xl bg-emerald-600 text-white flex items-center justify-center"
                    aria-label="Appeler"
                  >
                    <PhoneCall className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={busyActionUid === phoneResult.profile.uid}
                    onClick={() => void handleBlockUser(phoneResult.profile)}
                    className="min-h-[38px] min-w-[38px] rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 flex items-center justify-center hover:bg-red-50 dark:hover:bg-red-950/30"
                    title="Bloquer cet utilisateur"
                    aria-label="Bloquer cet utilisateur"
                  >
                    <Ban className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'book' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6474]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrer mes contacts enregistrés..."
                className="w-full min-h-[44px] pl-10 pr-4 rounded-2xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
              />
            </div>

            {filteredBook.length === 0 ? (
              <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-10 text-center space-y-3">
                <Users className="w-7 h-7 mx-auto text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <p className="text-sm font-semibold">Votre carnet de contacts est vide</p>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] max-w-sm mx-auto">
                  Retrouvez vos proches en saisissant leur numéro de téléphone international, puis ajoutez-les à vos contacts.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('phone')}
                  className="min-h-[40px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Ajouter par téléphone</span>
                </button>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl divide-y divide-black/6 dark:divide-white/8 overflow-hidden">
                {filteredBook.map((c) => {
                  const fullProfile: UserPublicProfile = usersMap[c.id] || {
                    uid: c.id,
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
                  };
                  const busy = busyActionUid === c.id;
                  return (
                    <div
                      key={c.id}
                      className="p-4 flex items-center justify-between gap-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <button
                        type="button"
                        onClick={() => onViewProfile?.(fullProfile)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <Avatar
                          src={fullProfile.photoURL}
                          profile={fullProfile}
                          name={fullProfile.displayName}
                          size="md"
                          online={fullProfile.online}
                          viewerUid={currentProfile.uid}
                          contactUids={contactUidsSet}
                          globalAnimationsEnabled={globalAnimationsEnabled}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold truncate">{fullProfile.displayName}</p>
                            {fullProfile.verifiedBadge && <VerifiedBadge size="xs" />}
                          </div>
                          <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                            @{fullProfile.handle.replace(/^@/, '')}
                            {c.phoneMasked ? ` · ${c.phoneMasked}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleOpenChat(fullProfile)}
                          className="min-h-[38px] px-3 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium flex items-center gap-1.5"
                          title="Envoyer un message"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Message</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(fullProfile, 'audio')}
                          className="min-h-[38px] min-w-[38px] rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                          title="Appel audio"
                          aria-label="Appel audio"
                        >
                          <PhoneCall className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(fullProfile, 'video')}
                          className="min-h-[38px] min-w-[38px] rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                          title="Appel vidéo"
                          aria-label="Appel vidéo"
                        >
                          <Video className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleBlockUser(fullProfile)}
                          className="min-h-[38px] min-w-[38px] rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 flex items-center justify-center disabled:opacity-50"
                          title="Bloquer ce contact"
                          aria-label="Bloquer ce contact"
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRemoveContact(c)}
                          className="min-h-[38px] min-w-[38px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center disabled:opacity-50"
                          title="Supprimer ce contact"
                          aria-label="Supprimer ce contact"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'requests' && (
          <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl divide-y divide-black/6 dark:divide-white/8 overflow-hidden">
            {incomingRequests.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Aucune demande de contact en attente.
              </p>
            ) : (
              incomingRequests.map((req) => (
                <div key={req.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={req.senderPhotoURL} name={req.senderName} size="md" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{req.senderName}</p>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                        Souhaite vous ajouter à ses contacts PRUNELLE
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRespondRequest(req, true)}
                      className="min-h-[36px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-medium flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Accepter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRespondRequest(req, false)}
                      className="min-h-[36px] px-3 rounded-xl border border-black/12 dark:border-white/12 text-xs"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'blocked' && (
          <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl divide-y divide-black/6 dark:divide-white/8 overflow-hidden">
            {blockedUsers.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Aucun utilisateur bloqué.
              </p>
            ) : (
              blockedUsers.map((b) => (
                <div key={b.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={b.photoURL} name={b.displayName} size="md" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{b.displayName}</p>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
                        @{b.handle.replace(/^@/, '')} · Bloqué
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyActionUid === b.id}
                    onClick={() => void handleUnblockUser(b)}
                    className="min-h-[36px] px-3.5 rounded-xl border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Débloquer</span>
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

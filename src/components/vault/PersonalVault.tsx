import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Download,
  FileText,
  Fingerprint,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  Plus,
  Search,
  ShieldCheck,
  StickyNote,
  Trash2,
  Unlock,
  Upload,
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
  hasBiometricEnrolled,
  hasPinConfigured,
  verifyPlatformBiometric,
  verifyUserLockPin,
} from '../../lib/appLock';
import {
  decryptVaultDataUrl,
  decryptVaultItemPayload,
  encryptVaultDataUrl,
  encryptVaultItemPayload,
  isEncryptedVaultPayload,
} from '../../lib/vaultCrypto';
import { uploadMediaFile } from '../../lib/mediaUtils';
import type { UserPublicProfile, VaultItem } from '../../types/prunelle';

interface PersonalVaultProps {
  currentProfile: UserPublicProfile;
}

type VaultCategoryFilter = 'all' | VaultItem['category'];

export function PersonalVault({ currentProfile }: PersonalVaultProps) {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<VaultCategoryFilter>('all');
  const [search, setSearch] = useState('');

  // Private vault unlock state (protects 'private' & locked items when PIN/Biometrics configured)
  const pinConfigured = hasPinConfigured(currentProfile.uid);
  const bioConfigured = hasBiometricEnrolled(currentProfile.uid);
  const requiresAuth = pinConfigured || bioConfigured;
  const [privateUnlocked, setPrivateUnlocked] = useState(!requiresAuth);
  const [pinInput, setPinInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Add item modal/panel state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newCategory, setNewCategory] = useState<VaultItem['category']>('note');
  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');
  const [newLocked, setNewLocked] = useState(false);
  const [newFile, setNewFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [decryptedItems, setDecryptedItems] = useState<VaultItem[]>([]);

  useEffect(() => {
    const q = query(
      collection(db, 'users', currentProfile.uid, 'vaultItems'),
      where('ownerId', '==', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(120)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setItems(snap.docs.map((d) => d.data() as VaultItem));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `users/${currentProfile.uid}/vaultItems`
          );
        }
      }
    );
    return () => unsub();
  }, [currentProfile.uid]);

  useEffect(() => {
    let active = true;
    const decodeAll = async () => {
      const next = await Promise.all(
        items.map(async (item) => {
          const isItemLocked = item.locked && requiresAuth && !privateUnlocked;
          if (isItemLocked) {
            return item;
          }
          let nextTitle = item.title;
          let nextText = item.text;
          let nextMediaName = item.mediaName;
          let nextMediaMime = item.mediaMimeType;
          let nextMediaUrl = item.mediaUrl;

          if (isEncryptedVaultPayload(item.text)) {
            const plain = await decryptVaultItemPayload({
              uid: currentProfile.uid,
              encryptedText: item.text!,
            });
            if (plain) {
              nextTitle = plain.title || nextTitle;
              nextText = plain.text || '';
              if (plain.mediaName) nextMediaName = plain.mediaName;
              if (plain.mediaMimeType) nextMediaMime = plain.mediaMimeType;
            }
          }
          if (item.mediaUrl) {
            const plainUrl = await decryptVaultDataUrl({
              uid: currentProfile.uid,
              mediaUrl: item.mediaUrl,
            });
            if (plainUrl) nextMediaUrl = plainUrl;
          }
          return {
            ...item,
            title: nextTitle,
            text: nextText,
            mediaName: nextMediaName,
            mediaMimeType: nextMediaMime,
            mediaUrl: nextMediaUrl,
          };
        })
      );
      if (active) setDecryptedItems(next);
    };
    void decodeAll();
    return () => {
      active = false;
    };
  }, [items, currentProfile.uid, requiresAuth, privateUnlocked]);

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    const ok = await verifyUserLockPin(currentProfile.uid, pinInput);
    if (!ok) {
      setUnlockError('Code PIN incorrect.');
      return;
    }
    setPinInput('');
    setPrivateUnlocked(true);
  };

  const handleVerifyBiometric = async () => {
    setUnlockError(null);
    try {
      const ok = await verifyPlatformBiometric(currentProfile.uid);
      if (ok) setPrivateUnlocked(true);
      else setUnlockError('Vérification biométrique refusée.');
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Authentification biométrique impossible.'
      );
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) {
      setError('Veuillez donner un titre à cet élément.');
      return;
    }

    setSaving(true);
    try {
      const id = generateSafeId('vault');
      let mediaUrl: string | undefined;
      let mediaMimeType: string | undefined;
      let mediaName: string | undefined;

      if (newFile) {
        const mime = newFile.type || 'application/octet-stream';
        const res = await uploadMediaFile(
          newFile,
          `vault/${currentProfile.uid}/${id}_${newFile.name}`,
          mime
        );
        if (res.url.startsWith('data:')) {
          const encryptedMedia = await encryptVaultDataUrl({
            uid: currentProfile.uid,
            dataUrl: res.url,
          });
          mediaUrl = encryptedMedia || res.url;
        } else {
          mediaUrl = res.url;
        }
        mediaMimeType = mime.slice(0, 120);
        mediaName = newFile.name.slice(0, 180);
      }

      let safeText = newText.trim().slice(0, 4500);
      let encryptedEnvelope = await encryptVaultItemPayload({
        uid: currentProfile.uid,
        title: cleanTitle.slice(0, 140),
        text: safeText,
        mediaName,
        mediaMimeType,
      });
      if (encryptedEnvelope.length > 8000) {
        safeText = safeText.slice(0, 3200);
        encryptedEnvelope = await encryptVaultItemPayload({
          uid: currentProfile.uid,
          title: cleanTitle.slice(0, 140),
          text: safeText,
          mediaName,
          mediaMimeType,
        });
      }

      const payload: Record<string, unknown> = {
        id,
        ownerId: currentProfile.uid,
        category: newCategory,
        title:
          newCategory === 'private' || newLocked
            ? 'Élément privé chiffré · AES-256'
            : cleanTitle.slice(0, 140),
        text: encryptedEnvelope,
        locked: newCategory === 'private' ? true : newLocked,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (mediaUrl) payload.mediaUrl = mediaUrl;
      if (mediaMimeType) payload.mediaMimeType = mediaMimeType;
      if (mediaName && !(newCategory === 'private' || newLocked)) {
        payload.mediaName = mediaName;
      }

      await setDoc(doc(db, 'users', currentProfile.uid, 'vaultItems', id), payload);

      setNewTitle('');
      setNewText('');
      setNewFile(null);
      setNewLocked(false);
      setShowAddForm(false);
      setFeedback('Élément chiffré en AES-256 et ajouté à votre coffre PRUNELLE.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de sauvegarder dans le coffre.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'users', currentProfile.uid, 'vaultItems', id));
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `users/${currentProfile.uid}/vaultItems/${id}`
        );
      }
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return decryptedItems.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.text || '').toLowerCase().includes(q) ||
        (item.mediaName || '').toLowerCase().includes(q)
      );
    });
  }, [decryptedItems, categoryFilter, search]);

  const categories: Array<{
    id: VaultCategoryFilter;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'all', label: 'Tout', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'photo', label: 'Photos', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'document', label: 'Documents', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'voice', label: 'Vocaux', icon: <Mic className="w-3.5 h-3.5" /> },
    { id: 'note', label: 'Notes', icon: <StickyNote className="w-3.5 h-3.5" /> },
    { id: 'private', label: 'Coffre Privé', icon: <Lock className="w-3.5 h-3.5" /> },
  ];

  const showingPrivateGate =
    requiresAuth && !privateUnlocked && categoryFilter === 'private';

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA]/92 dark:bg-[#100E14]/92 backdrop-blur-xs p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6 pb-10">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center">
                <Lock className="w-4 h-4" />
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
                Coffre PRUNELLE
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-[#6E6474] dark:text-[#9A91A1]">
              Espace personnel chiffré localement en AES-256 pour vos notes, photos, vocaux et documents importants.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {requiresAuth && privateUnlocked && (
              <button
                type="button"
                onClick={() => setPrivateUnlocked(false)}
                className="min-h-[40px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Verrouiller privé</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAddForm((s) => !s)}
              className="min-h-[40px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter au coffre</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3">
            {feedback}
          </div>
        )}
        {error && (
          <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
            {error}
          </div>
        )}

        {/* Create New Vault Item Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddItem}
            className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4 shadow-sm"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Catégorie</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as VaultItem['category'])}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                >
                  <option value="note">Note personnelle</option>
                  <option value="photo">Photo</option>
                  <option value="document">Document</option>
                  <option value="voice">Note vocale / Audio</option>
                  <option value="private">Coffre Privé (verrouillé)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Titre</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Ex : Passeport, Idée projet, Contrat..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Contenu / Note (optionnel)</label>
              <textarea
                rows={3}
                maxLength={8000}
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                placeholder="Saisissez vos informations privées..."
                className="w-full px-3 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="min-h-[38px] px-3.5 rounded-xl border border-dashed border-black/20 dark:border-white/20 text-xs font-medium flex items-center gap-2 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
                <Upload className="w-3.5 h-3.5" />
                <span>{newFile ? newFile.name : 'Joindre un fichier (photo, PDF, audio)'}</span>
                <input
                  type="file"
                  accept="image/*,audio/*,application/pdf,.doc,.docx,.txt"
                  onChange={(e) => setNewFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>

              {newCategory !== 'private' && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newLocked}
                    onChange={(e) => setNewLocked(e.target.checked)}
                    className="accent-[#6B2D5C] rounded"
                  />
                  <span>Protéger par verrouillage privé</span>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="min-h-[38px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[38px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{saving ? 'Enregistrement...' : 'Sauvegarder'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar + Search */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  categoryFilter === cat.id
                    ? 'bg-[#6B2D5C] text-white'
                    : 'bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[#5C5361] dark:text-[#A9A0AE] hover:bg-black/5'
                }`}
              >
                {cat.icon}
                <span>{cat.label}</span>
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6474]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher dans le coffre..."
              className="w-full min-h-[36px] pl-8 pr-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/30"
            />
          </div>
        </div>

        {/* Private Lock Gate */}
        {showingPrivateGate ? (
          <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-8 max-w-md mx-auto text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] mx-auto flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold">Coffre Privé Verrouillé</h2>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Confirmez votre code secret ou votre biométrie pour accéder aux éléments privés.
              </p>
            </div>
            {unlockError && (
              <p className="text-xs text-red-600 dark:text-red-400">{unlockError}</p>
            )}
            {pinConfigured && (
              <form onSubmit={handleVerifyPin} className="space-y-2.5">
                <input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Code PIN du coffre"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-center text-sm tracking-widest"
                />
                <button
                  type="submit"
                  className="w-full min-h-[40px] rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Déverrouiller avec le code</span>
                </button>
              </form>
            )}
            {bioConfigured && (
              <button
                type="button"
                onClick={handleVerifyBiometric}
                className="w-full min-h-[40px] rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
              >
                <Fingerprint className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Déverrouiller par empreinte / FaceID</span>
              </button>
            )}
          </div>
        ) : loading ? (
          <div className="py-14 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#6B2D5C]" />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-10 text-center space-y-2">
            <p className="text-sm font-semibold">Aucun élément dans cette vue</p>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Enregistrez vos messages importants depuis une discussion (menu « Coffre ») ou cliquez sur « Ajouter au coffre ».
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {filteredItems.map((item) => {
              const isItemLocked = item.locked && requiresAuth && !privateUnlocked;
              return (
                <div
                  key={item.id}
                  className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[#6B2D5C] dark:text-[#DFB5D5]">
                          {item.locked ? (
                            <Lock className="w-3 h-3" />
                          ) : (
                            <Unlock className="w-3 h-3 opacity-60" />
                          )}
                          <span>{item.category}</span>
                        </span>
                        <h3 className="text-sm font-semibold truncate mt-0.5">{item.title}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item.id)}
                        className="w-7 h-7 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-[#7D7383] hover:text-red-600 flex items-center justify-center shrink-0"
                        aria-label="Supprimer du coffre"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {isItemLocked ? (
                      <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] text-xs text-[#6E6474] flex items-center justify-between gap-2">
                        <span>Contenu protégé par verrouillage privé</span>
                        <button
                          type="button"
                          onClick={() => setCategoryFilter('private')}
                          className="text-[#6B2D5C] dark:text-[#DFB5D5] font-medium hover:underline shrink-0"
                        >
                          Déverrouiller
                        </button>
                      </div>
                    ) : (
                      <>
                        {item.text && (
                          <p className="text-xs text-[#4C4352] dark:text-[#C5BCCB] whitespace-pre-wrap line-clamp-4 leading-relaxed">
                            {item.text}
                          </p>
                        )}
                        {item.mediaUrl && item.mediaMimeType?.startsWith('image/') && (
                          <img
                            src={item.mediaUrl}
                            alt={item.title}
                            className="w-full max-h-44 object-cover rounded-xl border border-black/6 dark:border-white/8"
                          />
                        )}
                        {item.mediaUrl && item.mediaMimeType?.startsWith('audio/') && (
                          <audio controls src={item.mediaUrl} className="w-full h-9" />
                        )}
                        {item.mediaUrl &&
                          !item.mediaMimeType?.startsWith('image/') &&
                          !item.mediaMimeType?.startsWith('audio/') && (
                            <a
                              href={item.mediaUrl}
                              download={item.mediaName || item.title}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 text-xs font-medium hover:bg-black/5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span className="truncate">{item.mediaName || 'Télécharger le fichier'}</span>
                            </a>
                          )}
                      </>
                    )}
                  </div>

                  <div className="text-[11px] text-[#7D7383] dark:text-[#8E8495] font-mono-tabular">
                    Enregistré · {formatRelativeDay(item.createdAt)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

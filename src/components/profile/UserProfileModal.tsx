import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Cake,
  Camera,
  Check,
  Film,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { authFetch } from '../../lib/apiClient';
import { formatTimestamp } from '../../lib/firebase';
import {
  compressImageToDataUrl,
  processAnimatedAvatarFile,
  svgStringToDataUrl,
} from '../../lib/mediaUtils';
import {
  blockUser,
  removeUserContact,
  saveUserContact,
  unblockUser,
} from '../../lib/phoneUtils';
import {
  canViewAnimatedProfile,
  PROFILE_COLOR_SWATCHES,
  PROFILE_EFFECT_OPTIONS,
} from '../../lib/profileEffects';
import type { AvatarMediaType, ProfileEffectType, UserPublicProfile } from '../../types/prunelle';
import { Avatar, VerifiedBadge } from '../common/Avatar';
import { ProfileCover } from '../common/ProfileCover';

interface UserProfileModalProps {
  open: boolean;
  onClose: () => void;
  targetProfile: UserPublicProfile | null;
  viewerUid: string;
  contactUids: Set<string>;
  savedContactUids?: Set<string>;
  blockedUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  onStartMessage?: (user: UserPublicProfile) => void;
  onStartCall?: (type: 'audio' | 'video', user: UserPublicProfile) => void;
  onOpenSettings?: () => void;
}

export function UserProfileModal({
  open,
  onClose,
  targetProfile,
  viewerUid,
  contactUids,
  savedContactUids,
  blockedUids,
  globalAnimationsEnabled = true,
  onStartMessage,
  onStartCall,
  onOpenSettings,
}: UserProfileModalProps) {
  const { privateInfo, updateUserProfile } = useAuth();
  const [contactActionBusy, setContactActionBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [customStatus, setCustomStatus] = useState('');
  const [birthDate, setBirthDate] = useState('2000-01-01');
  const [showBirthday, setShowBirthday] = useState(true);
  const [photoURL, setPhotoURL] = useState('');
  const [avatarType, setAvatarType] = useState<AvatarMediaType>('image');
  const [animatedAvatarUrl, setAnimatedAvatarUrl] = useState('');
  const [profileColor, setProfileColor] = useState('#6B2D5C');
  const [profileEffect, setProfileEffect] = useState<ProfileEffectType>('none');

  const [aiPrompt, setAiPrompt] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [processingVideo, setProcessingVideo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!targetProfile || !open) {
      setEditing(false);
      setFeedback(null);
      setError(null);
      return;
    }
    setDisplayName(targetProfile.displayName || '');
    setHandle(targetProfile.handle || '');
    setBio(targetProfile.bio || '');
    setCustomStatus(targetProfile.customStatus || '');
    setBirthDate(privateInfo?.birthDate || '2000-01-01');
    setShowBirthday(targetProfile.showBirthday ?? true);
    setPhotoURL(targetProfile.photoURL || '');
    setAvatarType(targetProfile.avatarType || 'image');
    setAnimatedAvatarUrl(targetProfile.animatedAvatarUrl || '');
    setProfileColor(targetProfile.profileColor || '#6B2D5C');
    setProfileEffect(targetProfile.profileEffect || 'none');
  }, [targetProfile, privateInfo?.birthDate, open]);

  if (!open || !targetProfile) return null;

  const isSelf = targetProfile.uid === viewerUid;
  const isSavedContact = Boolean(savedContactUids?.has(targetProfile.uid));
  const isBlocked = Boolean(blockedUids?.has(targetProfile.uid));
  const allowAnim = canViewAnimatedProfile(
    targetProfile,
    viewerUid,
    contactUids,
    globalAnimationsEnabled
  );
  const accent = editing ? profileColor : targetProfile.profileColor || '#6B2D5C';

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setFeedback(null);
    try {
      const compressed = await compressImageToDataUrl(file, 360, 0.8);
      setPhotoURL(compressed);
      setAvatarType('image');
      setAnimatedAvatarUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger la photo.');
    }
  };

  const handleAnimatedMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !targetProfile) return;
    setError(null);
    setFeedback(null);
    setProcessingVideo(true);
    try {
      const result = await processAnimatedAvatarFile(file, targetProfile.uid);
      setAvatarType(result.mediaType);
      setAnimatedAvatarUrl(result.animatedUrl);
      setPhotoURL(result.staticPosterUrl);
      setFeedback('Photo de profil animée prête ! Enregistrez pour appliquer.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger ce média animé.');
    } finally {
      setProcessingVideo(false);
    }
  };

  const handleClearAnimation = () => {
    setAvatarType('image');
    setAnimatedAvatarUrl('');
    setProfileEffect('none');
    setFeedback('Animation retirée. Enregistrez pour confirmer.');
  };

  const handleGenerateAvatarWithAi = async () => {
    setError(null);
    setFeedback(null);
    setGeneratingAi(true);
    try {
      const res = await authFetch('/api/lia/animated-avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim() || targetProfile.displayName,
          stylePrompt:
            aiPrompt.trim() || 'Sculpture futuriste chromée argentée et prunelle lumineuse',
          accentColor: profileColor,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Impossible de générer l'avatar IA.");
      const dataUrl = svgStringToDataUrl(data.svgAnimated);
      setAvatarType('ai');
      setAnimatedAvatarUrl(dataUrl);
      setPhotoURL(dataUrl);
      if (data.primaryHex) setProfileColor(data.primaryHex);
      if (data.suggestedEffect) setProfileEffect(data.suggestedEffect as ProfileEffectType);
      setFeedback(`Avatar IA « ${data.title || 'PRUNELLE'} » généré ! Enregistrez pour appliquer.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de génération d'avatar IA.");
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSaveInlineProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSelf) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await updateUserProfile({
        displayName,
        handle,
        bio,
        customStatus,
        photoURL,
        avatarType,
        animatedAvatarUrl,
        profileColor,
        profileEffect,
        birthDate: birthDate || '2000-01-01',
        showBirthday,
      });
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde du profil.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-xl max-h-[92vh] overflow-y-auto">
        {/* Animated Cover Banner */}
        <div className="relative h-36 sm:h-40">
          <ProfileCover
            coverUrl={allowAnim ? targetProfile.coverUrl : undefined}
            coverPreset={targetProfile.coverPreset || 'none'}
            accentColor={accent}
            animated={allowAnim}
            className="w-full h-full"
          />
          {editing && (
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="absolute top-3 left-3 min-h-[36px] px-3 rounded-full bg-black/50 hover:bg-black/70 text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Retour</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="absolute top-3 right-3 min-h-[38px] min-w-[38px] rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center backdrop-blur-xs"
            aria-label="Fermer le profil"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pb-6">
          <div className="-mt-10 mb-3 flex items-end justify-between gap-3">
            <div className="rounded-full p-1 bg-white dark:bg-[#17151C] shadow-sm">
              {editing ? (
                <Avatar
                  src={photoURL}
                  name={displayName || targetProfile.displayName}
                  size="xl"
                  avatarType={avatarType}
                  animatedAvatarUrl={animatedAvatarUrl}
                  effect={profileEffect}
                  ringColor={profileColor}
                  animated
                  globalAnimationsEnabled
                />
              ) : (
                <Avatar
                  profile={targetProfile}
                  name={targetProfile.displayName}
                  size="xl"
                  online={Boolean(targetProfile.online)}
                  viewerUid={viewerUid}
                  contactUids={contactUids}
                  globalAnimationsEnabled={globalAnimationsEnabled}
                />
              )}
            </div>

            {!editing &&
              allowAnim &&
              (targetProfile.avatarType === 'video' ||
                targetProfile.avatarType === 'gif' ||
                targetProfile.avatarType === 'ai' ||
                (targetProfile.profileEffect && targetProfile.profileEffect !== 'none')) && (
                <span
                  className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg bg-[#F5EEF3] dark:bg-[#261D26]"
                  style={{ color: accent }}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Profil animé</span>
                </span>
              )}
          </div>

          {!editing ? (
            <>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h2 className="font-display text-lg font-bold tracking-tight">
                    {targetProfile.displayName}
                  </h2>
                  {targetProfile.verifiedBadge && (
                    <VerifiedBadge role={targetProfile.verifiedRole} size="md" showLabel />
                  )}
                </div>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  @{targetProfile.handle}
                  {' · '}
                  {targetProfile.isInvisible && !isSelf
                    ? 'Hors ligne'
                    : targetProfile.online
                    ? 'En ligne'
                    : targetProfile.showLastSeen && targetProfile.lastSeen
                    ? `Vu à ${formatTimestamp(targetProfile.lastSeen)}`
                    : 'Hors ligne'}
                </p>
                {targetProfile.customStatus && (
                  <p className="inline-block mt-1 px-2.5 py-0.5 rounded-lg bg-[#F5EEF3] dark:bg-[#261D26] text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5]">
                    {targetProfile.customStatus}
                  </p>
                )}
              </div>

              {targetProfile.bio && (
                <p className="mt-3 text-sm text-[#322C38] dark:text-[#DFDAE4] leading-relaxed">
                  {targetProfile.bio}
                </p>
              )}

              {targetProfile.showBirthday && targetProfile.birthMonthDay && (
                <div className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  <Cake className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>
                    Anniversaire : {targetProfile.birthMonthDay.split('-').reverse().join('/')}
                  </span>
                </div>
              )}

              <div className="mt-5 pt-4 border-t border-black/6 dark:border-white/8 flex flex-col gap-2">
                {isSelf ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      className="w-full min-h-[42px] px-4 rounded-xl text-white text-xs font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
                      style={{ backgroundColor: accent }}
                    >
                      <Pencil className="w-4 h-4" />
                      <span>Modifier le profil & Avatar IA</span>
                    </button>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSettings();
                        }}
                        className="w-full min-h-[40px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                        <span>Studio complet & couvertures</span>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="space-y-2.5">
                    {feedback && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl px-3 py-2">
                        {feedback}
                      </p>
                    )}
                    {error && (
                      <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-xl px-3 py-2">
                        {error}
                      </p>
                    )}

                    {!isBlocked && (
                      <div className="flex flex-wrap gap-2">
                        {onStartMessage && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onStartMessage(targetProfile);
                            }}
                            className="flex-1 min-h-[42px] px-4 rounded-xl text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90 whitespace-nowrap"
                            style={{ backgroundColor: accent }}
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>Message</span>
                          </button>
                        )}
                        {onStartCall && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onStartCall('audio', targetProfile);
                              }}
                              className="min-h-[42px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Phone className="w-4 h-4" />
                              <span>Audio</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onStartCall('video', targetProfile);
                              }}
                              className="min-h-[42px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Video className="w-4 h-4" />
                              <span>Vidéo</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {!isBlocked && (
                        <button
                          type="button"
                          disabled={contactActionBusy}
                          onClick={async () => {
                            setError(null);
                            setFeedback(null);
                            setContactActionBusy(true);
                            try {
                              if (isSavedContact) {
                                await removeUserContact(viewerUid, targetProfile.uid);
                                setFeedback(`${targetProfile.displayName} retiré de vos contacts.`);
                              } else {
                                await saveUserContact(viewerUid, targetProfile);
                                setFeedback(`${targetProfile.displayName} ajouté à vos contacts.`);
                              }
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : 'Action impossible sur ce contact.'
                              );
                            } finally {
                              setContactActionBusy(false);
                            }
                          }}
                          className={`flex-1 min-h-[38px] px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                            isSavedContact
                              ? 'border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30'
                              : 'border-[#6B2D5C]/35 text-[#6B2D5C] dark:text-[#DFB5D5] hover:bg-[#EFE6ED]/60 dark:hover:bg-[#2B1E2A]/60'
                          }`}
                        >
                          {isSavedContact ? (
                            <>
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer des contacts</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Ajouter aux contacts</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={contactActionBusy}
                        onClick={async () => {
                          setError(null);
                          setFeedback(null);
                          setContactActionBusy(true);
                          try {
                            if (isBlocked) {
                              await unblockUser(viewerUid, targetProfile.uid);
                              setFeedback(`${targetProfile.displayName} a été débloqué(e).`);
                            } else {
                              await blockUser(viewerUid, targetProfile);
                              setFeedback(`${targetProfile.displayName} a été bloqué(e).`);
                            }
                          } catch (err) {
                            setError(
                              err instanceof Error ? err.message : 'Impossible de modifier le blocage.'
                            );
                          } finally {
                            setContactActionBusy(false);
                          }
                        }}
                        className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                          isBlocked
                            ? 'flex-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                            : 'border-amber-300 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                        }`}
                      >
                        {isBlocked ? (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Débloquer cet utilisateur</span>
                          </>
                        ) : (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            <span>Bloquer</span>
                          </>
                        )}
                      </button>
                    </div>

                    {isSavedContact && !isBlocked && (
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] flex items-center justify-center gap-1">
                        <UserCheck className="w-3 h-3 text-emerald-600" />
                        <span>Présent dans votre carnet de contacts</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleSaveInlineProfile} className="space-y-4">
              {feedback && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-2.5 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{feedback}</span>
                </div>
              )}
              {error && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-2.5">
                  {error}
                </div>
              )}

              {/* AI Custom Profile Avatar Studio inside Profile Edit */}
              <div className="p-3.5 rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Wand2 className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                    <span>Générer un avatar avec l’IA</span>
                  </span>
                  <div className="flex items-center gap-2.5">
                    <label className="text-[11px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 cursor-pointer hover:underline">
                      <Camera className="w-3 h-3" />
                      <span>Photo locale</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 cursor-pointer hover:underline">
                      {processingVideo ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Film className="w-3 h-3" />
                      )}
                      <span>{processingVideo ? 'Encodage...' : 'Vidéo / GIF'}</span>
                      <input
                        type="file"
                        accept="image/gif,video/*"
                        disabled={processingVideo}
                        onChange={handleAnimatedMediaUpload}
                        className="hidden"
                      />
                    </label>
                    {(avatarType !== 'image' || profileEffect !== 'none') && (
                      <button
                        type="button"
                        onClick={handleClearAnimation}
                        className="text-[11px] font-medium text-[#6E6474] dark:text-[#9A91A1] flex items-center gap-0.5 hover:text-red-600"
                        title="Revenir à une photo statique"
                      >
                        <Ban className="w-3 h-3" />
                        <span>Statique</span>
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  maxLength={140}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Décrivez votre avatar (ex: portrait chromé cosmique, lotus doré...)"
                  className="w-full min-h-[38px] px-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {PROFILE_COLOR_SWATCHES.slice(0, 5).map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        onClick={() => setProfileColor(sw.hex)}
                        className={`w-5 h-5 rounded-full border-2 ${
                          profileColor === sw.hex
                            ? 'border-black dark:border-white scale-110'
                            : 'border-transparent'
                        }`}
                        style={{ backgroundColor: sw.hex }}
                        aria-label={sw.label}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={generatingAi}
                    onClick={handleGenerateAvatarWithAi}
                    className="min-h-[36px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {generatingAi ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{generatingAi ? 'Création...' : 'Générer'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1 overflow-x-auto pt-1">
                  {PROFILE_EFFECT_OPTIONS.map((eff) => (
                    <button
                      key={eff.id}
                      type="button"
                      onClick={() => setProfileEffect(eff.id)}
                      className={`min-h-[28px] px-2 rounded-lg text-[10px] font-medium whitespace-nowrap border ${
                        profileEffect === eff.id
                          ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                          : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                      }`}
                    >
                      {eff.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Nom complet</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Identifiant (@)</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={handle}
                    onChange={(e) =>
                      setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Statut en temps réel</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={customStatus}
                    onChange={(e) => setCustomStatus(e.target.value)}
                    placeholder="Ex : Disponible, En création, Ne pas déranger..."
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Bio</label>
                  <textarea
                    rows={2}
                    maxLength={240}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5 items-end">
                  <div>
                    <label className="block text-xs font-medium mb-1">Date de naissance</label>
                    <input
                      type="date"
                      required
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                    />
                  </div>
                  <label className="min-h-[40px] flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showBirthday}
                      onChange={(e) => setShowBirthday(e.target.checked)}
                      className="accent-[#6B2D5C]"
                    />
                    <span>Afficher anniversaire</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="flex-1 min-h-[42px] rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 min-h-[42px] rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {saving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Eye,
  Film,
  Loader2,
  Phone,
  Sparkles,
  Trash2,
  User as UserIcon,
  Wand2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useTranslation } from '../../i18n/translations';
import { authFetch } from '../../lib/apiClient';
import {
  detectCountryByPhonePrefix,
  looksLikeEmail,
  WORLD_COUNTRIES,
} from '../../lib/countries';
import {
  compressImageToDataUrl,
  inferMediaTypeFromFile,
  processAnimatedAvatarFile,
  svgStringToDataUrl,
} from '../../lib/mediaUtils';
import {
  maskPhoneNumber,
  syncUserPhoneRegistration,
  unregisterUserPhone,
} from '../../lib/phoneUtils';
import {
  COVER_PRESETS,
  PROFILE_COLOR_SWATCHES,
  PROFILE_EFFECT_OPTIONS,
} from '../../lib/profileEffects';
import type {
  AnimatedProfileVisibility,
  AvatarMediaType,
  ProfileEffectType,
} from '../../types/prunelle';
import { Avatar } from '../common/Avatar';
import { ProfileCover } from '../common/ProfileCover';

interface ProfileViewProps {
  onViewSelfProfile?: () => void;
}

export function ProfileView({ onViewSelfProfile }: ProfileViewProps) {
  const { profile, privateInfo, updateUserProfile } = useAuth();
  const { setProfileAnimationsGlobal } = useTheme();
  const { t } = useTranslation();

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [handle, setHandle] = useState(profile?.handle || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [customStatus, setCustomStatus] = useState(profile?.customStatus || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [avatarType, setAvatarType] = useState<AvatarMediaType>(
    profile?.avatarType || 'image'
  );
  const [animatedAvatarUrl, setAnimatedAvatarUrl] = useState(
    profile?.animatedAvatarUrl || ''
  );
  const [coverUrl, setCoverUrl] = useState(profile?.coverUrl || '');
  const [coverPreset, setCoverPreset] = useState(profile?.coverPreset || 'none');
  const [profileColor, setProfileColor] = useState(profile?.profileColor || '#6B2D5C');
  const [profileEffect, setProfileEffect] = useState<ProfileEffectType>(
    profile?.profileEffect || 'none'
  );
  const [animatedVisibility, setAnimatedVisibility] =
    useState<AnimatedProfileVisibility>(
      profile?.animatedProfileVisibility || 'everyone'
    );
  const [animationsEnabled, setAnimationsEnabled] = useState<boolean>(
    profile?.animationsEnabled !== false
  );
  const [birthDate, setBirthDate] = useState(privateInfo?.birthDate || '');
  const [showBirthday, setShowBirthday] = useState(profile?.showBirthday ?? true);

  const [showAiAvatarStudio, setShowAiAvatarStudio] = useState(false);
  const [aiAvatarPrompt, setAiAvatarPrompt] = useState('');
  const [generatingAiAvatar, setGeneratingAiAvatar] = useState(false);
  const [processingAvatarMedia, setProcessingAvatarMedia] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  // Reachable international phone number state
  const [phoneCountryIso, setPhoneCountryIso] = useState('CD');
  const [phoneInput, setPhoneInput] = useState(privateInfo?.phoneNumber || '');
  const [savingPhone, setSavingPhone] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lastSyncedSigRef = useRef<string>('');

  useEffect(() => {
    if (privateInfo?.birthDate && !birthDate) {
      setBirthDate(privateInfo.birthDate);
    }
  }, [privateInfo?.birthDate]);

  useEffect(() => {
    if (privateInfo?.phoneNumber) {
      const detected = detectCountryByPhonePrefix(privateInfo.phoneNumber, phoneCountryIso);
      if (detected.country) {
        setPhoneCountryIso(detected.country.iso);
      }
      if (!phoneInput) {
        setPhoneInput(privateInfo.phoneNumber);
      }
    }
  }, [privateInfo?.phoneNumber]);

  useEffect(() => {
    if (!profile) return;
    const sig = [
      profile.uid,
      profile.displayName || '',
      profile.handle || '',
      profile.bio || '',
      profile.customStatus || '',
      profile.photoURL || '',
      profile.avatarType || 'image',
      profile.animatedAvatarUrl || '',
      profile.coverUrl || '',
      profile.coverPreset || 'none',
      profile.profileColor || '#6B2D5C',
      profile.profileEffect || 'none',
      profile.animatedProfileVisibility || 'everyone',
      profile.animationsEnabled !== false ? '1' : '0',
      profile.showBirthday ?? true ? '1' : '0',
    ].join('|');
    if (lastSyncedSigRef.current === sig) return;
    lastSyncedSigRef.current = sig;

    setDisplayName(profile.displayName || '');
    setHandle(profile.handle || '');
    setBio(profile.bio || '');
    setCustomStatus(profile.customStatus || '');
    setPhotoURL(profile.photoURL || '');
    setAvatarType(profile.avatarType || 'image');
    setAnimatedAvatarUrl(profile.animatedAvatarUrl || '');
    setCoverUrl(profile.coverUrl || '');
    setCoverPreset(profile.coverPreset || 'none');
    setProfileColor(profile.profileColor || '#6B2D5C');
    setProfileEffect(profile.profileEffect || 'none');
    setAnimatedVisibility(profile.animatedProfileVisibility || 'everyone');
    setAnimationsEnabled(profile.animationsEnabled !== false);
    setShowBirthday(profile.showBirthday ?? true);
  }, [profile]);

  if (!profile) return null;

  const handleStaticAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setFeedback(null);
    try {
      const compressed = await compressImageToDataUrl(file, 360, 0.78);
      setPhotoURL(compressed);
      setAvatarType('image');
      setAnimatedAvatarUrl('');
      setFeedback('Photo de profil prête. Appuyez sur Enregistrer pour publier.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur photo.');
    }
  };

  const handleAnimatedAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setFeedback(null);
    setProcessingAvatarMedia(true);
    try {
      const res = await processAnimatedAvatarFile(file, profile.uid);
      setAvatarType(res.mediaType);
      setAnimatedAvatarUrl(res.animatedUrl);
      if (res.staticPosterUrl) setPhotoURL(res.staticPosterUrl);
      setFeedback('Avatar animé optimisé prêt. Enregistrez pour appliquer.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de traiter ce média animé.');
    } finally {
      setProcessingAvatarMedia(false);
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setFeedback(null);
    setProcessingAvatarMedia(true);
    try {
      const mime = await inferMediaTypeFromFile(file);
      if (mime.startsWith('video/') || mime === 'image/gif') {
        const res = await processAnimatedAvatarFile(file, profile.uid);
        setCoverUrl(res.animatedUrl);
      } else {
        const compressed = await compressImageToDataUrl(file, 720, 0.76);
        setCoverUrl(compressed);
      }
      setFeedback('Couverture prête. Enregistrez pour publier.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de couverture.');
    } finally {
      setProcessingAvatarMedia(false);
    }
  };

  const handleGenerateAiAvatar = async () => {
    setError(null);
    setFeedback(null);
    setGeneratingAiAvatar(true);
    try {
      const res = await authFetch('/api/lia/animated-avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stylePrompt: aiAvatarPrompt.trim() || 'Aurore chromée lumineuse',
          displayName: displayName || profile.displayName,
          accentColor: profileColor,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Échec de génération');
      const dataUrl = svgStringToDataUrl(json.svgAnimated);
      setAvatarType('ai');
      setAnimatedAvatarUrl(dataUrl);
      setPhotoURL(dataUrl);
      if (json.primaryHex) setProfileColor(json.primaryHex);
      if (json.suggestedEffect) setProfileEffect(json.suggestedEffect as ProfileEffectType);
      setFeedback(`Avatar animé IA « ${json.title || 'PRUNELLE'} » généré.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer l'avatar IA.");
    } finally {
      setGeneratingAiAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSavingProfile(true);
    try {
      await updateUserProfile({
        displayName,
        handle,
        bio,
        customStatus,
        photoURL,
        avatarType,
        animatedAvatarUrl,
        coverUrl,
        coverPreset,
        profileColor,
        profileEffect,
        animatedProfileVisibility: animatedVisibility,
        animationsEnabled,
        birthDate: birthDate || '2000-01-01',
        showBirthday,
      });
      setProfileAnimationsGlobal(animationsEnabled);
      setFeedback(
        navigator.onLine
          ? 'Profil enregistré et publié avec succès.'
          : 'Profil enregistré localement — synchronisation automatique dès le retour d’Internet.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = phoneInput.trim();
    if (!raw) return;
    if (looksLikeEmail(raw) || raw.includes('@')) {
      setError('Veuillez saisir un numéro de téléphone international, pas une adresse e-mail.');
      return;
    }
    setError(null);
    setFeedback(null);
    setSavingPhone(true);
    try {
      const result = await syncUserPhoneRegistration({
        uid: profile.uid,
        phoneRaw: raw,
        countryIso: phoneCountryIso,
        previousHash: privateInfo?.phoneHash,
      });
      setPhoneInput(result.internationalFormatted);
      setFeedback(
        `Numéro ${result.internationalFormatted} enregistré : vos contacts peuvent désormais vous trouver directement par numéro sans connaître votre e-mail.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer ce numéro de téléphone.'
      );
    } finally {
      setSavingPhone(false);
    }
  };

  const handleRemovePhone = async () => {
    setError(null);
    setFeedback(null);
    setSavingPhone(true);
    try {
      await unregisterUserPhone(profile.uid, privateInfo?.phoneHash);
      setPhoneInput('');
      setFeedback('Numéro de téléphone retiré de l’annuaire.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible de retirer ce numéro.'
      );
    } finally {
      setSavingPhone(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA]/90 dark:bg-[#100E14]/90 backdrop-blur-xs p-4 sm:p-6 lg:p-8">
      <div className="max-w-3xl mx-auto space-y-6 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {t.profile.title}
            </h1>
            <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
              {t.profile.subtitle}
            </p>
          </div>
          {onViewSelfProfile && (
            <button
              type="button"
              onClick={onViewSelfProfile}
              className="min-h-[38px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Eye className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Aperçu fiche publique</span>
            </button>
          )}
        </div>

        {feedback && (
          <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
        {error && (
          <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3">
            {error}
          </div>
        )}

        {/* Phone Number Registration (WhatsApp-style reachability without email) */}
        <form
          onSubmit={handleSavePhone}
          className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-display font-bold">
              <Phone className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <h2>{t.profile.phoneLabel}</h2>
            </div>
            {privateInfo?.phoneNumber && (
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 px-2.5 py-1 rounded-lg">
                Actif · {maskPhoneNumber(privateInfo.phoneNumber)}
              </span>
            )}
          </div>

          <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
            Associez votre numéro de téléphone pour permettre à vos proches de vous ajouter et de vous écrire sur PRUNELLE avec votre seul numéro, sans partager votre adresse e-mail. Votre numéro reste chiffré dans l’annuaire.
          </p>

          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={phoneCountryIso}
              onChange={(e) => setPhoneCountryIso(e.target.value)}
              className="sm:w-52 min-h-[42px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs font-medium"
              aria-label="Indicatif pays"
            >
              {WORLD_COUNTRIES.map((c) => (
                <option key={c.iso} value={c.iso}>
                  {c.flag} {c.name} (+{c.dialCode})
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
              placeholder="+243 812 345 678 ou 06 12 34 56 78"
              className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
            />
            <button
              type="submit"
              disabled={savingPhone || !phoneInput.trim()}
              className="min-h-[42px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              {savingPhone && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t.profile.savePhone}</span>
            </button>
            {privateInfo?.phoneNumber && (
              <button
                type="button"
                disabled={savingPhone}
                onClick={handleRemovePhone}
                className="min-h-[42px] px-3 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-xs font-medium flex items-center justify-center gap-1 hover:bg-red-50 dark:hover:bg-red-950/30"
                title="Retirer mon numéro de l’annuaire"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Retirer</span>
              </button>
            )}
          </div>
        </form>

        {/* Animated Profile Identity & Visual Customization */}
        <form
          onSubmit={handleSaveProfile}
          className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl overflow-hidden"
        >
          <div className="relative h-32 sm:h-40">
            <ProfileCover
              coverUrl={animationsEnabled ? coverUrl : undefined}
              coverPreset={coverPreset}
              accentColor={profileColor}
              animated={animationsEnabled}
              className="w-full h-full"
            />
          </div>

          <div className="p-5 sm:p-6 space-y-5">
            <div className="-mt-14 flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-end gap-4">
                <div className="rounded-full p-1 bg-white dark:bg-[#17151C] shadow-sm">
                  <Avatar
                    src={photoURL}
                    name={displayName || profile.displayName}
                    size="xl"
                    avatarType={avatarType}
                    animatedAvatarUrl={animatedAvatarUrl}
                    effect={profileEffect}
                    ringColor={profileColor}
                    animated={animationsEnabled}
                    globalAnimationsEnabled={animationsEnabled}
                  />
                </div>
                <div className="pb-1 text-xs text-[#6E6474] dark:text-[#9A91A1] space-y-0.5">
                  <p className="font-semibold text-base text-[#171419] dark:text-white">
                    {displayName || profile.displayName}
                  </p>
                  <p>@{handle || profile.handle}</p>
                  {privateInfo?.phoneNumber && <p>{privateInfo.phoneNumber}</p>}
                  {privateInfo?.email && <p>{privateInfo.email}</p>}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-sm font-display font-bold pt-1">
              <UserIcon className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <h2>Identité & Studio visuel du profil</h2>
            </div>

            {/* Avatar Media Controls */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#6E6474] dark:text-[#9A91A1]">
                Photo ou avatar animé (vidéo courte, GIF optimisé Android ou IA)
              </p>
              <div className="flex flex-wrap gap-2">
                <label className="min-h-[38px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleStaticAvatarChange}
                    className="hidden"
                  />
                </label>

                <label className="min-h-[38px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                  <Film className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>{processingAvatarMedia ? 'Optimisation...' : 'Vidéo / GIF animé'}</span>
                  <input
                    type="file"
                    accept="video/*,image/gif"
                    onChange={handleAnimatedAvatarChange}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setShowAiAvatarStudio(!showAiAvatarStudio)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Créer avec LIA</span>
                </button>

                {animatedAvatarUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setAnimatedAvatarUrl('');
                      setAvatarType('image');
                    }}
                    className="min-h-[38px] px-3 rounded-xl text-xs text-[#6E6474] hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    Retirer l’animation
                  </button>
                )}
              </div>

              {showAiAvatarStudio && (
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 space-y-2.5">
                  <p className="text-xs font-medium">
                    Générer un avatar vectoriel animé exclusif avec LIA PRUNELLE
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={120}
                      value={aiAvatarPrompt}
                      onChange={(e) => setAiAvatarPrompt(e.target.value)}
                      placeholder="Ex : Orbe chromé futuriste, étoiles violettes..."
                      className="flex-1 min-h-[38px] px-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                    />
                    <button
                      type="button"
                      disabled={generatingAiAvatar}
                      onClick={handleGenerateAiAvatar}
                      className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      {generatingAiAvatar ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{generatingAiAvatar ? 'Création...' : 'Générer l’avatar'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Cover & Visual Effects Studio */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-black/6 dark:border-white/8">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">Couverture animée du profil</span>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5] cursor-pointer hover:underline">
                      Importer média
                      <input
                        type="file"
                        accept="image/*,video/*"
                        onChange={handleCoverUpload}
                        className="hidden"
                      />
                    </label>
                    {coverUrl && (
                      <button
                        type="button"
                        onClick={() => setCoverUrl('')}
                        className="text-[11px] text-red-600 hover:underline"
                      >
                        Effacer
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {COVER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setCoverPreset(preset.id);
                        setCoverUrl('');
                      }}
                      className={`min-h-[36px] px-2 rounded-lg text-[11px] font-medium border text-left truncate ${
                        !coverUrl && coverPreset === preset.id
                          ? 'border-[#6B2D5C] ring-1 ring-[#6B2D5C]/40'
                          : 'border-black/10 dark:border-white/10'
                      }`}
                      style={{
                        background: preset.gradientCss,
                        color: '#FFFFFF',
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <p className="text-xs font-medium mb-1.5">Effet visuel autour du profil</p>
                  <div className="flex flex-wrap gap-1.5">
                    {PROFILE_EFFECT_OPTIONS.map((eff) => (
                      <button
                        key={eff.id}
                        type="button"
                        onClick={() => setProfileEffect(eff.id)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                          profileEffect === eff.id
                            ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                            : 'border-black/10 dark:border-white/10'
                        }`}
                      >
                        {eff.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-0.5">
                  <span className="text-xs font-medium">Couleur du profil :</span>
                  {PROFILE_COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      onClick={() => setProfileColor(sw.hex)}
                      className={`w-6 h-6 rounded-full border-2 ${
                        profileColor === sw.hex
                          ? 'border-black dark:border-white scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: sw.hex }}
                      aria-label={sw.label}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Text fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1.5">Nom complet</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Identifiant (@)</label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={handle}
                  onChange={(e) =>
                    setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Date de naissance</label>
                <input
                  type="date"
                  required
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Bio</label>
                <input
                  type="text"
                  maxLength={240}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1.5">
                  Statut personnalisé (affiché sous votre nom)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={customStatus}
                  onChange={(e) => setCustomStatus(e.target.value)}
                  placeholder="Ex : En réunion jusqu’à 16h, Ouvert aux collaborations..."
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/6 dark:border-white/8 items-center">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={animationsEnabled}
                  onChange={(e) => setAnimationsEnabled(e.target.checked)}
                  className="rounded accent-[#6B2D5C]"
                />
                <span>Activer les animations de profil</span>
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#6E6474] dark:text-[#9A91A1] whitespace-nowrap">
                  Profil animé visible par :
                </span>
                <select
                  value={animatedVisibility}
                  onChange={(e) =>
                    setAnimatedVisibility(e.target.value as AnimatedProfileVisibility)
                  }
                  className="min-h-[36px] px-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                >
                  <option value="everyone">Tout le monde</option>
                  <option value="contacts">Mes contacts</option>
                  <option value="nobody">Personne</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={showBirthday}
                  onChange={(e) => setShowBirthday(e.target.checked)}
                  className="rounded accent-[#6B2D5C]"
                />
                <span>Afficher mon anniversaire à mes contacts</span>
              </label>
              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[42px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingProfile ? 'Enregistrement...' : t.profile.save}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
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
} from 'firebase/firestore';
import {
  Award,
  BadgeCheck,
  Check,
  EyeOff,
  Fingerprint,
  Flag,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Palette,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Timer,
  Type,
  X,
} from 'lucide-react';
import {
  db,
  formatRelativeDay,
  generateSafeId,
  isOfflineFirestoreError,
} from '../../lib/firebase';
import {
  clearUserLockPin,
  enrollPlatformBiometric,
  hasBiometricEnrolled,
  hasPinConfigured,
  isPlatformBiometricsSupported,
  saveUserLockPin,
} from '../../lib/appLock';
import { exportE2eeKeyBackup, importE2eeKeyBackup } from '../../lib/cryptoE2ee';
import { getDevicePerfProfile } from '../../lib/devicePerf';
import { useAuth } from '../../contexts/AuthContext';
import {
  ACCENT_THEME_MAP,
  FONT_PREFERENCE_MAP,
  useTheme,
} from '../../contexts/ThemeContext';
import type {
  AccentTheme,
  ChannelReportItem,
  ConnectedDevice,
  ContactPolicy,
  FontPreference,
  PhotoVisibility,
  VerificationRequestItem,
} from '../../types/prunelle';

interface SecurityPrivacyStudioProps {
  sectionFilter?: 'all' | 'appearance' | 'privacy' | 'security';
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function SecurityPrivacyStudio({
  sectionFilter = 'all',
  onFeedback,
  onError,
}: SecurityPrivacyStudioProps) {
  const { profile, isAdmin, updatePrivacyAndAppearance } = useAuth();
  const { fontPreference, setFontPreference, accentTheme, setAccentTheme } = useTheme();

  // App Lock & Biometrics state
  const [pinConfigured, setPinConfigured] = useState(() =>
    profile ? hasPinConfigured(profile.uid) : false
  );
  const [newPin, setNewPin] = useState('');
  const [bioSupported, setBioSupported] = useState(false);
  const [bioEnrolled, setBioEnrolled] = useState(() =>
    profile ? hasBiometricEnrolled(profile.uid) : false
  );

  // Connected devices
  const [devices, setDevices] = useState<ConnectedDevice[]>([]);

  // Verification Requests
  const [myVerificationReqs, setMyVerificationReqs] = useState<VerificationRequestItem[]>([]);
  const [roleTitle, setRoleTitle] = useState('');
  const [reason, setReason] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  // Admin Console state (strictly visible only when isAdmin === true)
  const [adminPendingReqs, setAdminPendingReqs] = useState<VerificationRequestItem[]>([]);
  const [adminReports, setAdminReports] = useState<ChannelReportItem[]>([]);

  // Encrypted E2EE Key Backup & Restore
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupJsonOut, setBackupJsonOut] = useState('');
  const [restoreJsonIn, setRestoreJsonIn] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const devicePerf = getDevicePerfProfile();

  useEffect(() => {
    void isPlatformBiometricsSupported().then(setBioSupported);
  }, []);

  useEffect(() => {
    if (!profile) return;
    setPinConfigured(hasPinConfigured(profile.uid));
    setBioEnrolled(hasBiometricEnrolled(profile.uid));
  }, [profile?.uid]);

  // Listen to user's connected devices
  useEffect(() => {
    if (!profile) return;
    const q = query(
      collection(db, 'users', profile.uid, 'devices'),
      where('uid', '==', profile.uid),
      orderBy('lastActiveAt', 'desc'),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => setDevices(snap.docs.map((d) => d.data() as ConnectedDevice)),
      () => {}
    );
    return () => unsub();
  }, [profile?.uid]);

  // Listen to own verification requests
  useEffect(() => {
    if (!profile) return;
    const q = query(
      collection(db, 'verificationRequests'),
      where('uid', '==', profile.uid),
      orderBy('createdAt', 'desc'),
      limit(10)
    );
    const unsub = onSnapshot(
      q,
      (snap) => setMyVerificationReqs(snap.docs.map((d) => d.data() as VerificationRequestItem)),
      () => {}
    );
    return () => unsub();
  }, [profile?.uid]);

  // Listen to admin verification requests & channel reports when admin
  useEffect(() => {
    if (!profile || !isAdmin) return;
    const reqQ = query(
      collection(db, 'verificationRequests'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const repQ = query(
      collection(db, 'channelReports'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const unsubReqs = onSnapshot(
      reqQ,
      (snap) => setAdminPendingReqs(snap.docs.map((d) => d.data() as VerificationRequestItem)),
      () => {}
    );
    const unsubReps = onSnapshot(
      repQ,
      (snap) => setAdminReports(snap.docs.map((d) => d.data() as ChannelReportItem)),
      () => {}
    );
    return () => {
      unsubReqs();
      unsubReps();
    };
  }, [profile?.uid, isAdmin]);

  if (!profile) return null;

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveUserLockPin(profile.uid, newPin);
      setNewPin('');
      setPinConfigured(true);
      onFeedback?.('Code PIN de sécurité enregistré sur cet appareil.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Erreur code PIN.');
    }
  };

  const handleEnrollBiometric = async () => {
    try {
      const ok = await enrollPlatformBiometric(profile.uid, profile.displayName);
      if (ok) {
        setBioEnrolled(true);
        onFeedback?.('Empreinte / biométrie activée pour vos discussions verrouillées et le coffre.');
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Biométrie indisponible.');
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    try {
      await updateDoc(doc(db, 'users', profile.uid, 'devices', deviceId), {
        revoked: true,
        lastActiveAt: serverTimestamp(),
      });
      onFeedback?.('Appareil déconnecté à distance.');
    } catch (err) {
      if (!isOfflineFirestoreError(err)) {
        onError?.('Impossible de révoquer cet appareil pour le moment.');
      }
    }
  };

  const handleExportE2eeBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    try {
      const json = await exportE2eeKeyBackup(profile.uid, backupPassphrase);
      setBackupJsonOut(json);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `prunelle-e2ee-backup-${profile.handle || profile.uid.slice(0, 6)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setBackupPassphrase('');
      onFeedback?.('Sauvegarde chiffrée E2EE exportée avec succès.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Erreur exportation clé E2EE.');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleImportE2eeBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    try {
      const restoredPub = await importE2eeKeyBackup(
        profile.uid,
        restoreJsonIn,
        restorePassphrase
      );
      if (restoredPub && restoredPub !== profile.e2eePublicKey) {
        await updatePrivacyAndAppearance({ e2eePublicKey: restoredPub });
      }
      setRestoreJsonIn('');
      setRestorePassphrase('');
      onFeedback?.('Clés E2EE restaurées sur cet appareil !');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Échec de restauration de la clé E2EE.');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (roleTitle.trim().length < 2 || reason.trim().length < 5) {
      onError?.('Précisez votre fonction/catégorie et votre justification.');
      return;
    }
    setSubmittingReq(true);
    try {
      const id = generateSafeId('verif');
      await setDoc(doc(db, 'verificationRequests', id), {
        id,
        uid: profile.uid,
        displayName: profile.displayName,
        handle: profile.handle,
        roleTitle: roleTitle.trim().slice(0, 60),
        reason: reason.trim().slice(0, 400),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setRoleTitle('');
      setReason('');
      onFeedback?.('Demande de badge vérifié envoyée à l’administration PRUNELLE.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Impossible d’envoyer la demande.');
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleAdminReviewVerification = async (
    req: VerificationRequestItem,
    decision: 'approved' | 'rejected'
  ) => {
    try {
      await updateDoc(doc(db, 'verificationRequests', req.id), {
        status: decision,
        reviewedBy: profile.uid,
        updatedAt: serverTimestamp(),
      });
      if (decision === 'approved') {
        await updateDoc(doc(db, 'users', req.uid), {
          verifiedBadge: true,
          verifiedRole: req.roleTitle,
          updatedAt: serverTimestamp(),
        });
      }
      onFeedback?.(
        decision === 'approved'
          ? `Badge certifié attribué à ${req.displayName}.`
          : `Demande de ${req.displayName} refusée.`
      );
    } catch {
      onError?.('Action administrateur impossible.');
    }
  };

  const handleAdminReviewReport = async (report: ChannelReportItem, verifyChannel = false) => {
    try {
      await updateDoc(doc(db, 'channelReports', report.id), { status: 'reviewed' });
      if (verifyChannel) {
        await updateDoc(doc(db, 'channels', report.channelId), {
          verified: true,
          updatedAt: serverTimestamp(),
        });
      }
      onFeedback?.('Signalement traité.');
    } catch {
      onError?.('Impossible de mettre à jour ce signalement.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Typographie & Couleurs d'accent */}
      {(sectionFilter === 'all' || sectionFilter === 'appearance') && (
      <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-display font-bold">
          <Palette className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
          <h2>Typographie & Couleur d’accentuation</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#6E6474] dark:text-[#9A91A1]">
              <Type className="w-3.5 h-3.5" />
              <span>Police d’interface</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(FONT_PREFERENCE_MAP) as FontPreference[]).map((fk) => {
                const f = FONT_PREFERENCE_MAP[fk];
                return (
                  <button
                    key={fk}
                    type="button"
                    onClick={async () => {
                      setFontPreference(fk);
                      await updatePrivacyAndAppearance({ fontPreference: fk });
                      onFeedback?.(`Police « ${f.label} » appliquée.`);
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${
                      fontPreference === fk
                        ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A]'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5'
                    }`}
                  >
                    <p className="text-xs font-semibold">{f.label}</p>
                    <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1]">{f.sample}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[#6E6474] dark:text-[#9A91A1]">
              Couleur principale PRUNELLE
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(Object.keys(ACCENT_THEME_MAP) as AccentTheme[]).map((ak) => {
                const a = ACCENT_THEME_MAP[ak];
                return (
                  <button
                    key={ak}
                    type="button"
                    onClick={async () => {
                      setAccentTheme(ak);
                      await updatePrivacyAndAppearance({ accentTheme: ak });
                      onFeedback?.(`Couleur « ${a.label} » activée.`);
                    }}
                    className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
                      accentTheme === ak
                        ? 'border-[#6B2D5C] bg-[#F3EAF1] dark:bg-[#2B1E2A]'
                        : 'border-black/10 dark:border-white/10'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: a.hex }}
                    />
                    <span className="truncate">{a.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Advanced Privacy & Security Controls */}
      {(sectionFilter === 'all' || sectionFilter === 'privacy') && (
      <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-display font-bold">
          <ShieldCheck className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
          <h2>Confidentialité avancée & Protection</h2>
        </div>

        <div className="divide-y divide-black/6 dark:divide-white/8">
          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <div className="flex items-start gap-2.5">
              <EyeOff className="w-4 h-4 mt-0.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <div>
                <p className="text-sm font-medium">Mode invisible</p>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  Masque votre présence en ligne tout en continuant d’échanger librement.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(profile.isInvisible)}
              onChange={(e) => updatePrivacyAndAppearance({ isInvisible: e.target.checked })}
              className="w-4 h-4 accent-[#6B2D5C]"
            />
          </label>

          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Qui peut voir ma photo de profil</p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Contrôle la visibilité de votre avatar dans les discussions et recherches.
              </p>
            </div>
            <select
              value={profile.photoVisibility || 'everyone'}
              onChange={(e) =>
                updatePrivacyAndAppearance({ photoVisibility: e.target.value as PhotoVisibility })
              }
              className="min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
            >
              <option value="everyone">Tout le monde</option>
              <option value="contacts">Mes contacts uniquement</option>
              <option value="nobody">Personne</option>
            </select>
          </div>

          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Demandes de contact entrantes</p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Exigez votre approbation avant qu’un inconnu ne démarre une discussion.
              </p>
            </div>
            <select
              value={profile.contactPolicy || 'everyone'}
              onChange={(e) =>
                updatePrivacyAndAppearance({ contactPolicy: e.target.value as ContactPolicy })
              }
              className="min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
            >
              <option value="everyone">Ouvert à tous</option>
              <option value="approval">Sur approbation (demande)</option>
              <option value="nobody">Personne</option>
            </select>
          </div>

          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 mt-0.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <div>
                <p className="text-sm font-medium">Alerte capture d’écran</p>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  Détecte et signale les tentatives de capture dans vos discussions privées lorsque supporté.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={profile.screenshotNotify !== false}
              onChange={(e) => updatePrivacyAndAppearance({ screenshotNotify: e.target.checked })}
              className="w-4 h-4 accent-[#6B2D5C]"
            />
          </label>

          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Masquer l’aperçu des notifications</p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Affiche uniquement « Nouveau message (contenu masqué) » sur l’écran ou les bannières.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(profile.hideNotifPreview)}
              onChange={(e) => updatePrivacyAndAppearance({ hideNotifPreview: e.target.checked })}
              className="w-4 h-4 accent-[#6B2D5C]"
            />
          </label>

          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Timer className="w-4 h-4 mt-0.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <div>
                <p className="text-sm font-medium">Messages éphémères par défaut</p>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  Durée avant disparition automatique sur vos nouvelles conversations.
                </p>
              </div>
            </div>
            <select
              value={String(profile.defaultDisappearingSeconds || 0)}
              onChange={(e) =>
                updatePrivacyAndAppearance({ defaultDisappearingSeconds: Number(e.target.value) })
              }
              className="min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
            >
              <option value="0">Désactivé</option>
              <option value="300">5 minutes</option>
              <option value="3600">1 heure</option>
              <option value="86400">24 heures</option>
              <option value="604800">7 jours</option>
            </select>
          </div>
        </div>
      </div>
      )}

      {/* App Lock (PIN + Biometrics) & Connected Devices */}
      {(sectionFilter === 'all' || sectionFilter === 'security') && (
      <>
      <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-display font-bold">
          <Lock className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
          <h2>Verrouillage biométrique & Appareils connectés</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <form
            onSubmit={handleSavePin}
            className="p-4 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-3"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Code secret (discussions & coffre)</span>
              </p>
              {pinConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    clearUserLockPin(profile.uid);
                    setPinConfigured(false);
                    setBioEnrolled(false);
                    onFeedback?.('Code secret retiré de cet appareil.');
                  }}
                  className="text-[11px] text-red-600 hover:underline"
                >
                  Supprimer
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                minLength={4}
                maxLength={12}
                required
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder={pinConfigured ? 'Nouveau code (4-12 car.)' : 'Définir un code secret'}
                className="flex-1 min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
              />
              <button
                type="submit"
                className="min-h-[38px] px-3.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium"
              >
                {pinConfigured ? 'Modifier' : 'Activer'}
              </button>
            </div>
          </form>

          <div className="p-4 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-3 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Fingerprint className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Empreinte digitale / FaceID (WebAuthn)</span>
              </p>
              <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-1">
                {bioEnrolled
                  ? 'Biométrie activée sur cet appareil.'
                  : bioSupported
                  ? 'Votre appareil supporte le déverrouillage biométrique.'
                  : 'Utilisez le code PIN si la biométrie navigateur est indisponible.'}
              </p>
            </div>
            <button
              type="button"
              disabled={!bioSupported}
              onClick={handleEnrollBiometric}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium disabled:opacity-45 self-start"
            >
              {bioEnrolled ? 'Ré-enregistrer la biométrie' : 'Activer la biométrie'}
            </button>
          </div>
        </div>

        {/* Connected Devices */}
        <div className="space-y-2.5 pt-2 border-t border-black/6 dark:border-white/8">
          <p className="text-xs font-semibold text-[#6E6474] dark:text-[#9A91A1]">
            Appareils connectés ({devices.length})
          </p>
          {devices.length === 0 ? (
            <p className="text-xs text-[#6E6474]">Session active sur cet appareil.</p>
          ) : (
            <div className="space-y-2">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="px-3.5 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {/mobile|android|iphone|ipad/i.test(dev.userAgent) ? (
                      <Smartphone className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                    ) : (
                      <Laptop className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">
                        {dev.deviceName} · {dev.platform}
                      </p>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                        {dev.revoked ? 'Déconnecté' : `Actif · ${formatRelativeDay(dev.lastActiveAt)}`}
                      </p>
                    </div>
                  </div>
                  {!dev.revoked && (
                    <button
                      type="button"
                      onClick={() => handleRevokeDevice(dev.id)}
                      className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-[11px] font-medium hover:bg-red-50 shrink-0"
                    >
                      Déconnecter
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Encrypted E2EE Key Backup & Low-End Device Optimization Status */}
        <div className="space-y-4 pt-4 border-t border-black/6 dark:border-white/8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold">
              <KeyRound className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Sauvegarde & Restauration chiffrée des clés E2EE</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-[10px] font-medium text-[#5C5361] dark:text-[#A9A0AE]">
              Profil matériel : {devicePerf.isLowEndAndroid ? 'Éco Android (RAM optimisée)' : 'Standard Haute Fluidité'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <form
              onSubmit={handleExportE2eeBackup}
              className="p-4 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2.5"
            >
              <p className="text-xs font-semibold">Exporter ma clé privée (chiffrée AES-256)</p>
              <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                Protégée par une phrase secrète (PBKDF2 150k) pour conserver vos messages chiffrés si vous changez de téléphone.
              </p>
              <input
                type="password"
                minLength={6}
                required
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Phrase secrète de sauvegarde (6+ car.)"
                className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
              />
              <button
                type="submit"
                disabled={keyBusy}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium disabled:opacity-50"
              >
                Télécharger la sauvegarde (.json)
              </button>
              {backupJsonOut && (
                <textarea
                  readOnly
                  rows={2}
                  value={backupJsonOut}
                  onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                  className="w-full p-2 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-[10px] font-mono"
                />
              )}
            </form>

            <form
              onSubmit={handleImportE2eeBackup}
              className="p-4 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2.5"
            >
              <p className="text-xs font-semibold">Restaurer une sauvegarde E2EE</p>
              <textarea
                rows={2}
                required
                value={restoreJsonIn}
                onChange={(e) => setRestoreJsonIn(e.target.value)}
                placeholder='Collez le JSON {"format":"PRUNELLE_E2EE_BACKUP_V1"...}'
                className="w-full p-2 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-[11px] font-mono"
              />
              <input
                type="password"
                minLength={6}
                required
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                placeholder="Phrase secrète utilisée à l’export"
                className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
              />
              <button
                type="submit"
                disabled={keyBusy}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium disabled:opacity-50"
              >
                Restaurer les clés sur cet appareil
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Certification Request & Strict Admin Review */}
      <div className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-display font-bold">
            <BadgeCheck className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
            <h2>Badge certifié PRUNELLE</h2>
          </div>
          {profile.verifiedBadge && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold flex items-center gap-1">
              <Check className="w-3 h-3" />
              <span>Certifié {profile.verifiedRole ? `· ${profile.verifiedRole}` : ''}</span>
            </span>
          )}
        </div>

        {!profile.verifiedBadge && (
          <form onSubmit={handleSubmitVerification} className="space-y-3">
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Demandez l’examen officiel de votre compte ou identité publique par l’équipe PRUNELLE.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder="Rôle / catégorie (ex : Créateur, Média)"
                className="min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
              />
              <input
                type="text"
                required
                minLength={5}
                maxLength={400}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Justification ou lien officiel"
                className="min-h-[40px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={submittingReq}
              className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              {submittingReq && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Soumettre la demande de certification</span>
            </button>
          </form>
        )}

        {myVerificationReqs.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-black/6 dark:border-white/8">
            <p className="text-[11px] font-semibold text-[#6E6474]">Vos demandes</p>
            {myVerificationReqs.map((r) => (
              <div
                key={r.id}
                className="text-xs flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14]"
              >
                <span>
                  {r.roleTitle} · {r.reason.slice(0, 60)}
                </span>
                <span className="font-semibold capitalize text-[#6B2D5C] dark:text-[#DFB5D5]">
                  {r.status === 'pending'
                    ? 'En attente'
                    : r.status === 'approved'
                    ? 'Approuvée'
                    : 'Refusée'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Strict Admin Console — only visible for official admin account */}
        {isAdmin && (
          <div className="pt-4 border-t border-black/8 dark:border-white/10 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#6B2D5C] dark:text-[#DFB5D5]">
              <Award className="w-4 h-4" />
              <span>Console Administrateur PRUNELLE</span>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold">
                Demandes de certification ({adminPendingReqs.filter((r) => r.status === 'pending').length} en attente)
              </p>
              {adminPendingReqs.filter((r) => r.status === 'pending').length === 0 ? (
                <p className="text-xs text-[#6E6474]">Aucune demande en attente.</p>
              ) : (
                adminPendingReqs
                  .filter((r) => r.status === 'pending')
                  .map((req) => (
                    <div
                      key={req.id}
                      className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">
                          {req.displayName} (@{req.handle}) · {req.roleTitle}
                        </p>
                        <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">{req.reason}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAdminReviewVerification(req, 'approved')}
                          className="min-h-[32px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-medium flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approuver</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAdminReviewVerification(req, 'rejected')}
                          className="min-h-[32px] px-3 rounded-lg bg-red-600 text-white text-xs font-medium flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Refuser</span>
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Flag className="w-3.5 h-3.5" />
                <span>Signalements de chaînes ({adminReports.filter((r) => r.status === 'open').length} ouverts)</span>
              </p>
              {adminReports.filter((r) => r.status === 'open').length === 0 ? (
                <p className="text-xs text-[#6E6474]">Aucun signalement ouvert.</p>
              ) : (
                adminReports
                  .filter((r) => r.status === 'open')
                  .map((rep) => (
                    <div
                      key={rep.id}
                      className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">{rep.channelName}</p>
                        <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">{rep.reason}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAdminReviewReport(rep, true)}
                          className="min-h-[32px] px-3 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium"
                        >
                          Certifier la chaîne
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAdminReviewReport(rep, false)}
                          className="min-h-[32px] px-3 rounded-lg border border-black/10 dark:border-white/10 text-xs"
                        >
                          Marquer traité
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
}

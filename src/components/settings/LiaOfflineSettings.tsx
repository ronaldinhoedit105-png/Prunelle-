import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileUp,
  HardDrive,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  LIA_KNOWLEDGE_PACKS_META,
  LIA_OFFLINE_MODELS,
  formatStorageBytes,
  getOfflineModelSpec,
} from '../../lib/liaOfflineCatalog';
import { liaOfflineBridge } from '../../lib/liaOfflineBridge';
import {
  deleteKnowledgePackLocally,
  downloadKnowledgePackFromServer,
  loadInstalledKnowledgePackBundles,
  readInstalledPackStates,
  searchKnowledgePacks,
} from '../../lib/liaKnowledgePacks';
import {
  addOfflineEncryptedMemory,
  clearAllOfflineEncryptedMemories,
  deleteOfflineEncryptedMemory,
  loadEncryptedOfflineMemories,
  updateOfflineEncryptedMemory,
} from '../../lib/liaOfflineMemory';
import {
  getOfflineVoiceDiagnostic,
  openAndroidOfflineVoiceSettings,
  speakOfflineReply,
  stopOfflineSpeech,
  type OfflineVoiceDiagnostic,
} from '../../lib/liaOfflineVoice';
import type {
  LiaEngineMode,
  LiaKnowledgePackId,
  LiaKnowledgePackLocalState,
  LiaOfflineDeviceCapabilities,
  LiaOfflineEncryptedMemoryItem,
  LiaOfflineModelId,
  LiaOfflineModelLocalState,
  LiaOfflineModelSpec,
} from '../../types/prunelle';

interface LiaOfflineSettingsProps {
  uid: string;
  lowRamMode?: boolean;
  onOpenLiaChat?: () => void;
}

const STATUS_LABELS: Record<LiaOfflineModelLocalState['status'], string> = {
  unavailable: 'Indisponible',
  downloading: 'En cours',
  paused: 'En pause',
  verifying: 'Vérification',
  downloaded: 'Téléchargé',
  ready: 'Prêt',
  error: 'Erreur',
};

export function LiaOfflineSettings({
  uid,
  lowRamMode = false,
  onOpenLiaChat,
}: LiaOfflineSettingsProps) {
  const [caps, setCaps] = useState<LiaOfflineDeviceCapabilities | null>(null);
  const [loadingCaps, setLoadingCaps] = useState(true);
  const [engineMode, setEngineMode] = useState<LiaEngineMode>(() =>
    liaOfflineBridge.getStoredEngineMode(uid)
  );
  const [selectedModelId, setSelectedModelId] = useState<LiaOfflineModelId>(() =>
    liaOfflineBridge.getSelectedOfflineModelId(uid)
  );
  const [modelStates, setModelStates] = useState<Record<LiaOfflineModelId, LiaOfflineModelLocalState>>(
    () => liaOfflineBridge.readModelStates()
  );
  const [packStates, setPackStates] = useState<Record<LiaKnowledgePackId, LiaKnowledgePackLocalState>>(
    () => readInstalledPackStates()
  );
  const [voiceDiag, setVoiceDiag] = useState<OfflineVoiceDiagnostic | null>(null);
  const [ttsGuideSteps, setTtsGuideSteps] = useState<string[]>([]);
  const [testingVoice, setTestingVoice] = useState(false);

  const [consentTargetModel, setConsentTargetModel] = useState<LiaOfflineModelSpec | null>(null);
  const [importTargetModelId, setImportTargetModelId] = useState<LiaOfflineModelId | null>(null);
  const ggufFileInputRef = useRef<HTMLInputElement | null>(null);

  const [offlineMemories, setOfflineMemories] = useState<LiaOfflineEncryptedMemoryItem[]>([]);
  const [memSearch, setMemSearch] = useState('');
  const [newMemCategory, setNewMemCategory] = useState('Préférence');
  const [newMemFact, setNewMemFact] = useState('');
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemFact, setEditingMemFact] = useState('');

  const [ragTestQuery, setRagTestQuery] = useState('');
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshDiagnostics = useCallback(async () => {
    setLoadingCaps(true);
    try {
      const [c, synced, vDiag, mems] = await Promise.all([
        liaOfflineBridge.getDeviceCapabilities(),
        liaOfflineBridge.syncCachedModelsWithStorage(),
        getOfflineVoiceDiagnostic(),
        loadEncryptedOfflineMemories(uid),
      ]);
      setCaps(c);
      setModelStates(synced);
      setVoiceDiag(vDiag);
      setOfflineMemories(mems);
      setPackStates(readInstalledPackStates());
    } finally {
      setLoadingCaps(false);
    }
  }, [uid]);

  useEffect(() => {
    const unsub = liaOfflineBridge.subscribeModelStates((next) => {
      setModelStates(next);
    });
    void refreshDiagnostics();
    return () => {
      unsub();
      void stopOfflineSpeech();
    };
  }, [refreshDiagnostics]);

  const handleEngineModeChange = (nextMode: LiaEngineMode) => {
    setEngineMode(nextMode);
    liaOfflineBridge.setStoredEngineMode(uid, nextMode);
    setFeedback(
      nextMode === 'offline'
        ? 'Mode LIA Offline forcé : toutes vos requêtes resteront 100% locales.'
        : nextMode === 'online'
        ? 'Mode LIA Online actif : utilise Gemini Cloud lorsque Internet est présent.'
        : 'Mode Automatique actif : Gemini en ligne et bascule locale GGUF hors connexion.'
    );
    setError(null);
  };

  const handleConfirmModelDownload = async () => {
    const target = consentTargetModel;
    if (!target) return;
    setConsentTargetModel(null);
    setError(null);
    setFeedback(null);
    try {
      await liaOfflineBridge.downloadModel(target.id, { userConfirmed: true });
      setSelectedModelId(target.id);
      liaOfflineBridge.setSelectedOfflineModelId(uid, target.id);
      setFeedback(`Modèle ${target.shortName} téléchargé et vérifié (intégrité validée).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du téléchargement du modèle.');
    }
  };

  const handlePauseDownload = async (modelId: LiaOfflineModelId) => {
    await liaOfflineBridge.pauseModelDownload(modelId);
    setFeedback('Téléchargement mis en pause. Vous pourrez reprendre au même octet.');
  };

  const handleVerifyModel = async (modelId: LiaOfflineModelId) => {
    setBusyActionId(`verify_${modelId}`);
    setError(null);
    try {
      const res = await liaOfflineBridge.verifyModelIntegrity(modelId);
      if (res.valid) {
        setFeedback(
          `Intégrité validée (${formatStorageBytes(res.sizeBytes)}) · SHA-256 : ${res.sha256.slice(0, 14)}…`
        );
      } else {
        setError(res.error || 'Fichier corrompu ou incomplet.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de vérification.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCheckUpdate = async (modelId: LiaOfflineModelId) => {
    setBusyActionId(`upd_${modelId}`);
    setError(null);
    try {
      const res = await liaOfflineBridge.checkForModelUpdate(modelId);
      if (res.updateAvailable) {
        setFeedback('Une mise à jour du fichier GGUF est disponible sur HuggingFace.');
      } else {
        setFeedback('Votre modèle local est déjà à jour.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de vérifier les mises à jour.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleLoadOrUnloadModel = async (modelId: LiaOfflineModelId) => {
    const state = modelStates[modelId];
    setBusyActionId(`load_${modelId}`);
    setError(null);
    try {
      if (state.status === 'ready') {
        await liaOfflineBridge.unloadActiveModel();
        setFeedback('Modèle déchargé de la mémoire RAM.');
      } else {
        await liaOfflineBridge.ensureModelLoaded(modelId, { lowRamMode });
        setSelectedModelId(modelId);
        liaOfflineBridge.setSelectedOfflineModelId(uid, modelId);
        setFeedback('Modèle GGUF chargé en mémoire et prêt pour discuter hors ligne.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger le modèle.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteModel = async (modelId: LiaOfflineModelId) => {
    setBusyActionId(`del_${modelId}`);
    setError(null);
    try {
      await liaOfflineBridge.deleteModel(modelId);
      setFeedback('Modèle supprimé du stockage local.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de suppression.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleImportGgufPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = importTargetModelId;
    setImportTargetModelId(null);
    if (!file || !targetId) return;
    setBusyActionId(`imp_${targetId}`);
    setError(null);
    try {
      await liaOfflineBridge.importLocalGgufFile(targetId, file);
      setSelectedModelId(targetId);
      liaOfflineBridge.setSelectedOfflineModelId(uid, targetId);
      setFeedback(`Fichier local "${file.name}" importé et vérifié avec succès.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Importation GGUF impossible.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDownloadPack = async (packId: LiaKnowledgePackId) => {
    setError(null);
    setPackStates((prev) => ({
      ...prev,
      [packId]: { ...prev[packId], downloading: true, progressPct: 15, error: undefined },
    }));
    try {
      const saved = await downloadKnowledgePackFromServer(packId, (pct) => {
        setPackStates((prev) => ({
          ...prev,
          [packId]: { ...prev[packId], downloading: true, progressPct: pct },
        }));
      });
      setPackStates((prev) => ({ ...prev, [packId]: saved }));
      setFeedback(`Pack « ${LIA_KNOWLEDGE_PACKS_META.find((p) => p.id === packId)?.title} » installé hors ligne.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Téléchargement du pack impossible.';
      setPackStates((prev) => ({
        ...prev,
        [packId]: { ...prev[packId], downloading: false, progressPct: 0, error: msg },
      }));
      setError(msg);
    }
  };

  const handleDeletePack = (packId: LiaKnowledgePackId) => {
    deleteKnowledgePackLocally(packId);
    setPackStates(readInstalledPackStates());
    setFeedback('Pack de connaissances supprimé.');
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemFact.trim()) return;
    const next = await addOfflineEncryptedMemory(uid, {
      category: newMemCategory,
      fact: newMemFact,
      source: 'manual',
    });
    setOfflineMemories(next);
    setNewMemFact('');
    setFeedback('Souvenir chiffré localement (AES-GCM 256) enregistré.');
  };

  const handleSaveMemoryEdit = async (id: string) => {
    if (!editingMemFact.trim()) return;
    const next = await updateOfflineEncryptedMemory(uid, id, { fact: editingMemFact });
    setOfflineMemories(next);
    setEditingMemId(null);
    setEditingMemFact('');
  };

  const handleDeleteMemory = async (id: string) => {
    const next = await deleteOfflineEncryptedMemory(uid, id);
    setOfflineMemories(next);
  };

  const handleClearMemories = async () => {
    const next = await clearAllOfflineEncryptedMemories(uid);
    setOfflineMemories(next);
    setFeedback('Mémoire locale chiffrée vidée.');
  };

  const handleTestOfflineVoice = async () => {
    if (testingVoice) {
      await stopOfflineSpeech();
      setTestingVoice(false);
      return;
    }
    setTestingVoice(true);
    const ok = await speakOfflineReply({
      text: 'Bonjour, je suis LIA PRUNELLE hors ligne. Ma voix locale française fonctionne directement sur votre appareil.',
      volume: 1.0,
      onEnd: () => setTestingVoice(false),
    });
    if (!ok) {
      setTestingVoice(false);
      setError('Aucun moteur de synthèse vocale hors ligne détecté sur ce navigateur.');
    }
  };

  const handleOpenVoicePackSettings = async () => {
    const res = await openAndroidOfflineVoiceSettings();
    setTtsGuideSteps(res.guideSteps);
    if (res.opened) {
      setFeedback('Paramètres vocaux Android ouverts.');
    }
  };

  const installedPackCount = useMemo(
    () => Object.values(packStates).filter((p) => p.installed).length,
    [packStates]
  );

  const ragTestResults = useMemo(() => {
    if (!ragTestQuery.trim()) return [];
    const bundles = loadInstalledKnowledgePackBundles();
    return searchKnowledgePacks(ragTestQuery, bundles, { maxResults: 3 });
  }, [ragTestQuery, packStates]);

  const filteredMemories = useMemo(() => {
    const q = memSearch.trim().toLowerCase();
    if (!q) return offlineMemories;
    return offlineMemories.filter(
      (m) => m.fact.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
    );
  }, [offlineMemories, memSearch]);

  const activeSpec = getOfflineModelSpec(selectedModelId) || LIA_OFFLINE_MODELS[1];
  const activeState = modelStates[activeSpec.id];

  return (
    <div className="space-y-5">
      <input
        ref={ggufFileInputRef}
        type="file"
        accept=".gguf"
        className="hidden"
        onChange={handleImportGgufPicked}
      />

      {feedback && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. Hardware Diagnostic & Engine Mode */}
      <section className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold">
                LIA PRUNELLE OFFLINE · Moteur local GGUF
              </h2>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                {caps?.backend === 'android_llama_cpp'
                  ? 'Moteur natif Android llama.cpp (ARM64)'
                  : 'Moteur local WebAssembly (@wllama/wllama · OPFS)'}
                {caps?.isGalaxyA32Tier ? ' · Profil Galaxy A32 (6 Go RAM)' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshDiagnostics()}
              className="min-h-[40px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCaps ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
            {onOpenLiaChat && (
              <button
                type="button"
                onClick={onOpenLiaChat}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ouvrir LIA</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">RAM appareil</p>
            <p className="font-bold tabular-nums mt-0.5">
              {caps ? `${(caps.totalRamMb / 1024).toFixed(1)} Go` : '—'}
            </p>
            <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1] tabular-nums">
              Libre : {caps ? `${caps.availableRamMb} Mo` : '—'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Stockage libre</p>
            <p className="font-bold tabular-nums mt-0.5">
              {caps ? `${(caps.storageFreeMb / 1024).toFixed(2)} Go` : '—'}
            </p>
            <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1]">
              Cœurs CPU : {caps?.cpuCores || '—'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Modèle actif</p>
            <p className="font-bold truncate mt-0.5">{activeSpec.shortName}</p>
            <p className="text-[10px] text-[#6B2D5C] dark:text-[#DFB5D5] font-semibold">
              Statut : {STATUS_LABELS[activeState?.status || 'unavailable']}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">Packs & Mémoire</p>
            <p className="font-bold tabular-nums mt-0.5">{installedPackCount} / 7 packs</p>
            <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1] tabular-nums">
              {offlineMemories.length} souvenirs AES-256
            </p>
          </div>
        </div>

        {/* Mode Switcher: Online / Offline / Automatique */}
        <div className="space-y-2 pt-1">
          <span className="block text-xs font-semibold">Mode de fonctionnement de LIA</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {
                  id: 'online' as LiaEngineMode,
                  label: 'LIA Online',
                  desc: 'Gemini Cloud complet (nécessite Internet)',
                  icon: <Wifi className="w-4 h-4" />,
                },
                {
                  id: 'offline' as LiaEngineMode,
                  label: 'LIA Offline',
                  desc: '100% modèle local GGUF (zéro donnée réseau)',
                  icon: <WifiOff className="w-4 h-4" />,
                },
                {
                  id: 'auto' as LiaEngineMode,
                  label: 'LIA Automatique',
                  desc: 'Online si connecté, bascule locale sans perte',
                  icon: <RefreshCw className="w-4 h-4" />,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleEngineModeChange(opt.id)}
                className={`min-h-[54px] p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 ${
                  engineMode === opt.id
                    ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#171419] dark:text-white'
                    : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <div className="mt-0.5 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0">
                  {opt.icon}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <span>{opt.label}</span>
                    {engineMode === opt.id && <Check className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />}
                  </p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
                    {opt.desc}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 2. GGUF Models Catalog & Manager */}
      <section className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Modèles d’IA complets (format GGUF)</span>
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
              Aucun téléchargement ne démarre sans votre accord. Reprise automatique en cas de coupure.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {LIA_OFFLINE_MODELS.map((model) => {
            const st = modelStates[model.id];
            const isSelected = selectedModelId === model.id;
            const isDownloaded = st.status === 'downloaded' || st.status === 'ready';
            const isBusy = st.status === 'downloading' || st.status === 'verifying';
            const lowStorageWarn =
              Boolean(caps) && caps!.storageFreeMb > 0 && caps!.storageFreeMb < model.minStorageFreeMb;
            const lowRamWarn =
              Boolean(caps) && caps!.totalRamMb < model.recommendedTotalRamMb - 500;

            return (
              <div
                key={model.id}
                className={`p-4 rounded-2xl border space-y-3 transition-colors ${
                  isSelected
                    ? 'border-[#6B2D5C] bg-[#FAF7FA] dark:bg-[#1D1723]'
                    : 'border-black/8 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm font-bold">{model.name}</h3>
                      {model.isDefaultGalaxyA32 && (
                        <span className="px-2 py-0.5 rounded-md bg-[#6B2D5C] text-white text-[10px] font-semibold">
                          Recommandé Galaxy A32
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                          model.commercialAllowed
                            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {model.licenseId}
                      </span>
                    </div>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      {model.descriptionFr}
                    </p>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] tabular-nums">
                      Taille réelle : <strong className="text-[#171419] dark:text-white">{model.sizeLabel}</strong> ({formatStorageBytes(model.sizeBytes)}) · RAM libre min : {model.minFreeRamMb} Mo · Contexte : {model.contextLength} tokens
                    </p>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                        st.status === 'ready'
                          ? 'bg-emerald-600 text-white'
                          : st.status === 'downloaded'
                          ? 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : st.status === 'downloading' || st.status === 'verifying'
                          ? 'bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                          : st.status === 'error'
                          ? 'bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                          : 'bg-black/6 dark:bg-white/10 text-[#6E6474] dark:text-[#9A91A1]'
                      }`}
                    >
                      {STATUS_LABELS[st.status]}
                    </span>
                  </div>
                </div>

                {(lowStorageWarn || lowRamWarn || !model.commercialAllowed) && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {lowStorageWarn && (
                      <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Stockage libre faible ({caps?.storageFreeMb} Mo)
                      </span>
                    )}
                    {lowRamWarn && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        RAM appareil modeste pour ce modèle
                      </span>
                    )}
                    {!model.commercialAllowed && (
                      <span className="text-amber-700 dark:text-amber-300">
                        {model.licenseNote}
                      </span>
                    )}
                  </div>
                )}

                {(st.status === 'downloading' || st.status === 'paused' || st.status === 'verifying') && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span>
                        {st.status === 'verifying'
                          ? 'Vérification cryptographique SHA-256…'
                          : `${formatStorageBytes(st.downloadedBytes)} / ${formatStorageBytes(
                              st.totalBytes || model.sizeBytes
                            )}`}
                      </span>
                      <span className="font-semibold">
                        {st.progressPct}%
                        {st.speedBps > 0 ? ` · ${formatStorageBytes(st.speedBps)}/s` : ''}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#6B2D5C] dark:bg-[#DFB5D5] transition-all duration-200"
                        style={{ width: `${Math.max(2, Math.min(100, st.progressPct))}%` }}
                      />
                    </div>
                  </div>
                )}

                {st.errorMessage && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{st.errorMessage}</p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!isDownloaded && !isBusy && (
                    <button
                      type="button"
                      onClick={() => setConsentTargetModel(model)}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {st.status === 'paused' && st.downloadedBytes > 0
                          ? `Reprendre (${st.progressPct}%)`
                          : `Télécharger (${model.sizeLabel})`}
                      </span>
                    </button>
                  )}

                  {st.status === 'downloading' && (
                    <button
                      type="button"
                      onClick={() => void handlePauseDownload(model.id)}
                      className="min-h-[42px] px-3.5 rounded-xl border border-[#6B2D5C]/40 text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}

                  {isDownloaded && (
                    <>
                      <button
                        type="button"
                        disabled={busyActionId === `load_${model.id}`}
                        onClick={() => void handleLoadOrUnloadModel(model.id)}
                        className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                          st.status === 'ready'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'bg-[#6B2D5C] hover:bg-[#5A244D] text-white'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>
                          {st.status === 'ready' ? 'Décharger RAM' : 'Charger & Activer'}
                        </span>
                      </button>

                      {!isSelected && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedModelId(model.id);
                            liaOfflineBridge.setSelectedOfflineModelId(uid, model.id);
                            setFeedback(`${model.shortName} défini comme modèle hors ligne par défaut.`);
                          }}
                          className="min-h-[42px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium"
                        >
                          Définir par défaut
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busyActionId === `verify_${model.id}`}
                        onClick={() => void handleVerifyModel(model.id)}
                        className="min-h-[42px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Vérifier SHA-256</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyActionId === `upd_${model.id}`}
                        onClick={() => void handleCheckUpdate(model.id)}
                        className="min-h-[42px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{st.updateAvailable ? 'Mettre à jour' : 'Vérifier MAJ'}</span>
                      </button>
                    </>
                  )}

                  {!isBusy && (
                    <button
                      type="button"
                      disabled={busyActionId === `imp_${model.id}`}
                      onClick={() => {
                        setImportTargetModelId(model.id);
                        ggufFileInputRef.current?.click();
                      }}
                      className="min-h-[42px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5"
                      title="Importer un fichier .gguf déjà stocké sur l'appareil"
                    >
                      <FileUp className="w-3.5 h-3.5" />
                      <span>Importer .gguf</span>
                    </button>
                  )}

                  {(isDownloaded || st.status === 'paused' || st.status === 'error') && !isBusy && (
                    <button
                      type="button"
                      disabled={busyActionId === `del_${model.id}`}
                      onClick={() => void handleDeleteModel(model.id)}
                      className="min-h-[42px] px-3 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Supprimer</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Downloadable Knowledge Packs (7 domains) */}
      <section className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Packs de connaissances hors ligne ({installedPackCount} / 7)</span>
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
              Fiches vérifiées injectées localement dans les réponses de LIA Offline (recherche BM25 instantanée).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LIA_KNOWLEDGE_PACKS_META.map((pack) => {
            const pst = packStates[pack.id];
            return (
              <div
                key={pack.id}
                className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <span>{pack.categoryEmoji}</span>
                      <span>{pack.title}</span>
                    </p>
                    <span className="text-[10px] tabular-nums text-[#6E6474] dark:text-[#9A91A1]">
                      {formatStorageBytes(pst?.sizeBytes || pack.estimatedBytes)} · v{pack.version}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    {pack.descriptionFr}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2">
                  {pst?.installed ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Installé ({pack.chunkCount} fiches)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDownloadPack(pack.id)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 text-[11px] font-medium"
                        >
                          MAJ
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePack(pack.id)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-[11px] font-medium"
                        >
                          Retirer
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={pst?.downloading}
                      onClick={() => void handleDownloadPack(pack.id)}
                      className="min-h-[38px] px-3 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {pst?.downloading
                          ? `Installation ${pst.progressPct}%`
                          : 'Télécharger le pack'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Offline RAG Tester */}
        {installedPackCount > 0 && (
          <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2.5">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
              <input
                type="text"
                value={ragTestQuery}
                onChange={(e) => setRagTestQuery(e.target.value)}
                placeholder="Tester la recherche hors ligne (ex : discriminant, Pythagore, participe passé, RDC)..."
                className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
              />
            </div>
            {ragTestResults.length > 0 && (
              <div className="space-y-2 pt-1 border-t border-black/6 dark:border-white/8">
                {ragTestResults.map((res) => (
                  <div key={res.chunk.id} className="text-xs space-y-0.5">
                    <p className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                      {res.packTitle} · {res.chunk.title}
                    </p>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] line-clamp-2">
                      {res.chunk.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Local Encrypted Memory (AES-GCM 256) */}
      <section className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Mémoire locale chiffrée AES-GCM 256 ({offlineMemories.length})</span>
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
              Stockée uniquement sur votre appareil, chiffrée localement pour personnaliser LIA Offline.
            </p>
          </div>
          {offlineMemories.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearMemories()}
              className="min-h-[36px] px-3 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-xs font-medium"
            >
              Tout effacer
            </button>
          )}
        </div>

        <form onSubmit={handleAddMemory} className="flex flex-wrap sm:flex-nowrap gap-2">
          <select
            value={newMemCategory}
            onChange={(e) => setNewMemCategory(e.target.value)}
            className="min-h-[42px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
          >
            <option value="Préférence">Préférence</option>
            <option value="Identité">Identité</option>
            <option value="Objectif">Objectif</option>
            <option value="Habitude">Habitude</option>
          </select>
          <input
            type="text"
            value={newMemFact}
            onChange={(e) => setNewMemFact(e.target.value)}
            maxLength={240}
            placeholder="Ex : J'étudie en terminale scientifique, explique avec des exemples simples..."
            className="flex-1 min-w-[200px] min-h-[42px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
          />
          <button
            type="submit"
            className="min-h-[42px] px-4 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajouter</span>
          </button>
        </form>

        {offlineMemories.length > 2 && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8">
            <Search className="w-3.5 h-3.5 text-[#6E6474]" />
            <input
              type="text"
              value={memSearch}
              onChange={(e) => setMemSearch(e.target.value)}
              placeholder="Filtrer vos souvenirs locaux..."
              className="flex-1 bg-transparent text-xs focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-2 max-h-60 overflow-y-auto">
          {filteredMemories.length === 0 ? (
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] py-2">
              Aucun souvenir chiffré local pour le moment.
            </p>
          ) : (
            filteredMemories.map((m) => (
              <div
                key={m.id}
                className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="inline-block text-[10px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                    {m.category}
                  </span>
                  {editingMemId === m.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editingMemFact}
                        onChange={(e) => setEditingMemFact(e.target.value)}
                        className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveMemoryEdit(m.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-semibold"
                      >
                        OK
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs">{m.fact}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMemId(m.id);
                      setEditingMemFact(m.fact);
                    }}
                    className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-[11px] text-[#6E6474]"
                  >
                    Éditer
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMemory(m.id)}
                    className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600"
                    aria-label="Supprimer ce souvenir"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 5. Offline Voice & Android Pack Guide */}
      <section className="bg-white/95 dark:bg-[#17151C]/95 border border-black/6 dark:border-white/8 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Voix & dictée hors ligne (Français)</span>
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-0.5">
              {voiceDiag?.recommendedActionFr || 'Vérification des capacités vocales système...'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestOfflineVoice()}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>{testingVoice ? 'Arrêter le test' : 'Tester la voix hors ligne'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenVoicePackSettings()}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Pack vocal Android FR</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] flex items-center justify-between">
            <span>Synthèse vocale (TTS FR)</span>
            <span
              className={`font-semibold ${
                voiceDiag?.frenchVoicePackInstalled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {voiceDiag?.frenchVoicePackInstalled
                ? `Prête (${voiceDiag.offlineTtsVoicesCount})`
                : 'Pack FR à vérifier'}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] flex items-center justify-between">
            <span>Dictée vocale (STT)</span>
            <span
              className={`font-semibold ${
                voiceDiag?.offlineSttAvailable
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              {voiceDiag?.offlineSttAvailable ? 'Disponible' : 'Clavier en secours'}
            </span>
          </div>
        </div>

        {ttsGuideSteps.length > 0 && (
          <ol className="list-decimal pl-5 space-y-1.5 text-xs text-[#6E6474] dark:text-[#9A91A1] bg-[#FAF9FA] dark:bg-[#100E14] p-4 rounded-xl border border-black/6 dark:border-white/8">
            {ttsGuideSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        )}
      </section>

      {/* Explicit User Consent Confirmation Modal before downloading GGUF */}
      {consentTargetModel && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-sm font-bold">
                  Confirmer le téléchargement de {consentTargetModel.shortName}
                </h3>
                <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                  Ce modèle complet sera stocké localement sur votre appareil pour exécuter LIA sans Internet.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 text-xs space-y-1.5 tabular-nums">
              <p>
                <strong>Taille réelle :</strong> {consentTargetModel.sizeLabel} (
                {formatStorageBytes(consentTargetModel.sizeBytes)})
              </p>
              <p>
                <strong>Espace libre détecté :</strong>{' '}
                {caps ? `${(caps.storageFreeMb / 1024).toFixed(2)} Go` : 'Vérifié'}
              </p>
              <p>
                <strong>Licence :</strong> {consentTargetModel.licenseId}
              </p>
              <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] break-all">
                <strong>SHA-256 :</strong> {consentTargetModel.sha256}
              </p>
            </div>

            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
              Conseil : utilisez de préférence le Wi-Fi. Vous pourrez mettre en pause, reprendre ou supprimer ce modèle à tout moment.
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConsentTargetModel(null)}
                className="min-h-[42px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmModelDownload()}
                className="min-h-[42px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Autoriser & Télécharger</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

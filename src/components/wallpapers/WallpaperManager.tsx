import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Film,
  Gauge,
  HardDrive,
  Image as ImageIcon,
  RotateCcw,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ANIMATED_WALLPAPERS,
  clearAllCustomWallpaperMedia,
  deleteCustomWallpaperMedia,
  getCustomWallpaperMedia,
  getDeviceCapabilitiesSnapshot,
  listCustomWallpaperRecords,
  resolveRenderProfile,
  saveCustomWallpaperMedia,
  type CustomWallpaperSummary,
  type WallpaperCategory,
  type WallpaperQualityMode,
} from '../../lib/animatedWallpapers';
import {
  clearMediaAndWallpaperCache,
  ensureWallpaperCached,
  formatBytes,
  getDownloadedWallpaperIds,
  getWallpaperCacheDetails,
  precacheWallpaperAssets,
  removeCachedWallpaperAsset,
  type WallpaperCacheDetails,
} from '../../lib/mediaCache';
import { WALLPAPER_PRESETS, useTheme } from '../../contexts/ThemeContext';
import type { Conversation } from '../../types/prunelle';
import { AnimatedWallpaperCanvas } from './AnimatedWallpaperCanvas';

export interface WallpaperManagerProps {
  open: boolean;
  onClose: () => void;
  scope: 'global' | 'conversation';
  conversationId?: string;
  conversations?: Conversation[];
  currentWallpaperId: string;
  onApplyWallpaper: (wallpaperId: string, targetConversationId?: string) => Promise<void>;
  onApplyAppBackground?: (wallpaperId: string) => Promise<void>;
  currentAppBackground?: string;
}

const CATEGORIES: Array<{ id: WallpaperCategory; label: string }> = [
  { id: 'all', label: 'Tous' },
  { id: 'chrome', label: 'Chromé Futuriste' },
  { id: 'space3d', label: 'Espace & 3D' },
  { id: 'rdc', label: 'RD Congo' },
  { id: 'nature', label: 'Nature & Océans' },
  { id: 'city', label: 'Villes de nuit' },
  { id: 'sky', label: 'Ciels étoilés' },
];

export function WallpaperManager({
  open,
  onClose,
  scope,
  conversationId,
  conversations = [],
  currentWallpaperId,
  onApplyWallpaper,
  onApplyAppBackground,
  currentAppBackground = 'none',
}: WallpaperManagerProps) {
  const {
    wallpaperQuality,
    setWallpaperQuality,
    batteryPriority,
    disableHeavyOnBatterySaver,
    bumpCustomMediaRevision,
    customMediaRevision,
  } = useTheme();

  const [category, setCategory] = useState<WallpaperCategory>('all');
  const [previewId, setPreviewId] = useState<string>(currentWallpaperId || 'default');
  const [targetScope, setTargetScope] = useState<'global' | 'conversation'>(scope);
  const [selectedConvId, setSelectedConvId] = useState<string>(
    conversationId || conversations[0]?.id || ''
  );
  const [alsoApplyAppBg, setAlsoApplyAppBg] = useState(
    currentAppBackground !== 'none' && currentAppBackground === currentWallpaperId
  );
  const [appBgTouched, setAppBgTouched] = useState(false);
  const [stagedMedia, setStagedMedia] = useState<{
    key: string;
    file: File;
    previewUrl: string;
    mimeType: string;
  } | null>(null);
  const [applying, setApplying] = useState(false);
  const [exporting, setExporting] = useState<'idle' | 'video' | 'png'>('idle');
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<{
    paused: boolean;
    throttled: boolean;
    fps: number;
    renderMode?: 'webgl' | 'canvas2d' | 'css';
  }>({ paused: false, throttled: false, fps: 60 });

  const [showStoragePanel, setShowStoragePanel] = useState(false);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() =>
    getDownloadedWallpaperIds()
  );
  const [cacheDetails, setCacheDetails] = useState<WallpaperCacheDetails | null>(null);
  const [customRecords, setCustomRecords] = useState<CustomWallpaperSummary[]>([]);
  const [cachingAll, setCachingAll] = useState(false);
  const [downloadingWpId, setDownloadingWpId] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stagedUrlRef = useRef<string | null>(null);
  const deviceCaps = useMemo(() => getDeviceCapabilitiesSnapshot(), []);

  const clearStagedMedia = useCallback(() => {
    if (stagedUrlRef.current) {
      URL.revokeObjectURL(stagedUrlRef.current);
      stagedUrlRef.current = null;
    }
    setStagedMedia(null);
  }, []);

  const refreshStorageStats = useCallback(async () => {
    const [details, customs] = await Promise.all([
      getWallpaperCacheDetails(),
      listCustomWallpaperRecords(),
    ]);
    setCacheDetails(details);
    setCustomRecords(customs);
    const metaIds = getDownloadedWallpaperIds();
    ANIMATED_WALLPAPERS.forEach((wp) => {
      if (details.cachedUrls[wp.imageUrl] || details.cachedUrls[`${window.location.origin}${wp.imageUrl}`]) {
        metaIds.add(wp.id);
      }
    });
    setDownloadedIds(metaIds);
  }, []);

  useEffect(() => {
    if (!open) {
      clearStagedMedia();
      return;
    }
    setPreviewId(currentWallpaperId || 'default');
    setTargetScope(scope);
    setSelectedConvId(conversationId || conversations[0]?.id || '');
    setAlsoApplyAppBg(
      currentAppBackground !== 'none' && currentAppBackground === currentWallpaperId
    );
    setAppBgTouched(false);
    setUploadError(null);
    setExportNotice(null);
    void refreshStorageStats();
    const onCacheEvt = () => {
      void refreshStorageStats();
    };
    window.addEventListener('prunelle:wallpaper-cache-updated', onCacheEvt);
    return () => {
      window.removeEventListener('prunelle:wallpaper-cache-updated', onCacheEvt);
    };
  }, [
    open,
    scope,
    conversationId,
    currentWallpaperId,
    currentAppBackground,
    clearStagedMedia,
    refreshStorageStats,
  ]);

  useEffect(() => {
    if (!selectedConvId && conversations[0]?.id) {
      setSelectedConvId(conversations[0].id);
    }
  }, [conversations, selectedConvId]);

  useEffect(() => () => clearStagedMedia(), [clearStagedMedia]);

  if (!open) return null;

  const effectiveConvId = scope === 'conversation' ? conversationId : selectedConvId;
  const customKey =
    targetScope === 'conversation' && effectiveConvId ? effectiveConvId : 'global';

  const chromeFuturistWallpapers = ANIMATED_WALLPAPERS.filter(
    (w) => w.category === 'chrome'
  );
  const filteredWallpapers = ANIMATED_WALLPAPERS.filter((w) => {
    if (category === 'all') return w.category !== 'chrome';
    return w.category === category;
  });
  const activeProfileInfo = resolveRenderProfile(
    wallpaperQuality,
    false,
    liveStatus.throttled,
    batteryPriority,
    disableHeavyOnBatterySaver
  );
  const activeEngineLabel =
    liveStatus.renderMode === 'webgl'
      ? 'WebGL 3D Haute Résolution'
      : liveStatus.renderMode === 'css'
      ? 'CSS Optimisé (Économie GPU)'
      : deviceCaps.gpu.webglSupported && deviceCaps.gpu.recommendedMode === 'webgl'
      ? 'WebGL Prêt'
      : 'Mode CSS Optimisé';

  const handlePersonalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);

    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      setUploadError('Veuillez sélectionner une photo ou une vidéo valide.');
      return;
    }
    if (file.size > 65 * 1024 * 1024) {
      setUploadError('Ce fichier dépasse 65 Mo. Choisissez une photo ou vidéo plus légère.');
      return;
    }
    clearStagedMedia();
    const previewUrl = URL.createObjectURL(file);
    stagedUrlRef.current = previewUrl;
    setStagedMedia({
      key: customKey,
      file,
      previewUrl,
      mimeType: file.type,
    });
    setPreviewId(`custom:${customKey}`);
  };

  const triggerDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadSnapshot = async () => {
    setExportNotice(null);
    setExporting('png');
    try {
      if (previewId.startsWith('custom:')) {
        if (stagedMedia && previewId === `custom:${stagedMedia.key}`) {
          triggerDownload(stagedMedia.previewUrl, stagedMedia.file.name || 'prunelle-fond.png');
          setExportNotice('Média sélectionné téléchargé.');
          return;
        }
        const rec = await getCustomWallpaperMedia(previewId.replace(/^custom:/, ''));
        if (rec?.blob) {
          const url = URL.createObjectURL(rec.blob);
          triggerDownload(url, rec.fileName || 'prunelle-fond.png');
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          setExportNotice('Média personnel téléchargé sur votre appareil.');
          return;
        }
      }
      const canvas = previewCanvasRef.current;
      if (canvas) {
        const dataUrl = canvas.toDataURL('image/png');
        triggerDownload(dataUrl, `prunelle-${previewId.replace('anim:', '')}.png`);
        setExportNotice('Image haute définition téléchargée.');
      } else {
        const def = ANIMATED_WALLPAPERS.find((w) => w.id === previewId);
        if (def) {
          triggerDownload(def.imageUrl, `prunelle-${def.id.replace('anim:', '')}.jpg`);
          setExportNotice('Fond téléchargé.');
        }
      }
    } finally {
      setExporting('idle');
    }
  };

  const handleDownloadAnimatedLoop = async () => {
    setExportNotice(null);
    setExporting('video');
    try {
      if (previewId.startsWith('custom:')) {
        if (stagedMedia && previewId === `custom:${stagedMedia.key}`) {
          triggerDownload(stagedMedia.previewUrl, stagedMedia.file.name || 'prunelle-anime.webm');
          setExportNotice('Vidéo sélectionnée téléchargée.');
          return;
        }
        const rec = await getCustomWallpaperMedia(previewId.replace(/^custom:/, ''));
        if (rec?.blob) {
          const url = URL.createObjectURL(rec.blob);
          triggerDownload(url, rec.fileName || 'prunelle-anime.webm');
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          setExportNotice('Vidéo personnelle téléchargée.');
          return;
        }
      }

      const canvas = previewCanvasRef.current as
        | (HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream })
        | null;
      if (!canvas || !canvas.captureStream || typeof MediaRecorder === 'undefined') {
        await handleDownloadSnapshot();
        return;
      }

      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 4_500_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      await new Promise<void>((resolve) => {
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          const url = URL.createObjectURL(blob);
          triggerDownload(url, `prunelle-${previewId.replace('anim:', '')}-live.webm`);
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          resolve();
        };
        recorder.start();
        window.setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 3800);
      });
      setExportNotice('Boucle vidéo animée (.webm) prête pour votre appareil / Android.');
    } catch {
      setExportNotice('Export vidéo indisponible sur ce navigateur ; capture image proposée.');
    } finally {
      setExporting('idle');
    }
  };

  const handleSelectWallpaperCard = async (wpId: string, imageUrl?: string) => {
    setPreviewId(wpId);
    setDownloadingWpId(wpId);
    try {
      await ensureWallpaperCached(wpId, imageUrl);
      await refreshStorageStats();
    } finally {
      setDownloadingWpId(null);
    }
  };

  const handleConfirmApply = async () => {
    setApplying(true);
    setUploadError(null);
    try {
      let appliedId = previewId;
      if (stagedMedia && previewId === `custom:${stagedMedia.key}`) {
        await saveCustomWallpaperMedia(customKey, stagedMedia.file);
        bumpCustomMediaRevision();
        appliedId = `custom:${customKey}`;
        clearStagedMedia();
      } else {
        const def = ANIMATED_WALLPAPERS.find((w) => w.id === previewId);
        const preset = WALLPAPER_PRESETS.find((w) => w.id === previewId);
        if (def || preset) {
          await ensureWallpaperCached(previewId, def?.imageUrl || preset?.imageUrl);
        }
      }

      if (targetScope === 'conversation' && effectiveConvId) {
        await onApplyWallpaper(appliedId, effectiveConvId);
      } else {
        await onApplyWallpaper(appliedId);
      }
      const hadMatchedAppBg =
        currentAppBackground !== 'none' && currentAppBackground === currentWallpaperId;
      if (onApplyAppBackground && (alsoApplyAppBg || appBgTouched || hadMatchedAppBg)) {
        await onApplyAppBackground(alsoApplyAppBg ? appliedId : 'none');
      }
      onClose();
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Impossible d’enregistrer ce fond d’écran.'
      );
    } finally {
      setApplying(false);
    }
  };

  const handleRestoreDefault = async () => {
    setApplying(true);
    try {
      clearStagedMedia();
      if (previewId.startsWith('custom:') || currentWallpaperId.startsWith('custom:')) {
        await deleteCustomWallpaperMedia(customKey);
        bumpCustomMediaRevision();
      }
      if (targetScope === 'conversation' && effectiveConvId) {
        await onApplyWallpaper('default', effectiveConvId);
      } else {
        await onApplyWallpaper('default');
      }
      if (onApplyAppBackground && (alsoApplyAppBg || appBgTouched)) {
        await onApplyAppBackground('none');
      }
      setPreviewId('default');
      onClose();
    } finally {
      setApplying(false);
    }
  };

  const selectedDef = ANIMATED_WALLPAPERS.find((w) => w.id === previewId);
  const selectedPreset = WALLPAPER_PRESETS.find((w) => w.id === previewId);

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-5xl bg-white dark:bg-[#15131A] border border-black/8 dark:border-white/10 rounded-t-3xl sm:rounded-2xl max-h-[93vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-black/6 dark:border-white/8 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold truncate">
              Gestionnaire de fonds d’écran animés PRUNELLE
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] truncate">
              {activeProfileInfo.tierLabel} · {activeEngineLabel} · {deviceCaps.cores} cœurs /{' '}
              {deviceCaps.memoryGb} Go RAM
              {liveStatus.fps > 0 ? ` · ${liveStatus.fps} FPS` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center shrink-0"
            aria-label="Fermer la galerie"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body: Split Preview + Gallery */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* Left: Live Animated 3D/2D Preview Stage & Controls */}
          <div className="lg:col-span-5 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-black/6 dark:border-white/8 flex flex-col gap-3.5 bg-[#FAF9FA] dark:bg-[#100E14]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">Aperçu animé en direct</span>
              <span className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
                {selectedDef?.title ||
                  selectedPreset?.label ||
                  (previewId.startsWith('custom:') ? 'Média personnel' : 'Par défaut')}
              </span>
            </div>

            <div className="relative h-64 sm:h-72 rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 shadow-sm flex flex-col justify-end p-4 gap-2 bg-[#07060B]">
              <AnimatedWallpaperCanvas
                wallpaperId={previewId}
                qualityMode={wallpaperQuality}
                customMediaRevision={customMediaRevision}
                overrideCustomMedia={
                  stagedMedia && previewId === `custom:${stagedMedia.key}`
                    ? { url: stagedMedia.previewUrl, mime: stagedMedia.mimeType }
                    : null
                }
                onCanvasReady={(c) => {
                  previewCanvasRef.current = c;
                }}
                onStatusSample={setLiveStatus}
              />
              <div className="relative z-10 self-start max-w-[82%] bg-white/95 dark:bg-[#1E1B24]/95 text-[#171419] dark:text-white px-3.5 py-2 rounded-2xl rounded-bl-sm text-xs shadow-sm">
                Aperçu réel : reflets 3D, particules et fluidité jusqu’à 120 FPS.
              </div>
              <div className="relative z-10 self-end max-w-[82%] bg-[#6B2D5C] text-white px-3.5 py-2 rounded-2xl rounded-br-sm text-xs shadow-sm">
                Magnifique sur PRUNELLE !
              </div>
            </div>

            {/* Download & Android Live Wallpaper actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={exporting !== 'idle'}
                onClick={handleDownloadAnimatedLoop}
                className="min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>{exporting === 'video' ? 'Capture...' : 'Télécharger vidéo'}</span>
              </button>
              <button
                type="button"
                disabled={exporting !== 'idle'}
                onClick={handleDownloadSnapshot}
                className="min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>{exporting === 'png' ? 'Export...' : 'Capture 4K'}</span>
              </button>
            </div>

            {exportNotice && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">{exportNotice}</p>
            )}

            <button
              type="button"
              onClick={() => setShowAndroidGuide(!showAndroidGuide)}
              className="text-left text-[11px] font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1.5 hover:underline"
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>Utiliser comme fond d’écran animé sur Android</span>
            </button>

            {showAndroidGuide && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[11px] text-[#5C5361] dark:text-[#B9B0C0] space-y-1">
                <p className="font-semibold text-[#171419] dark:text-white">
                  Procédure Android (Samsung, Pixel, Xiaomi) :
                </p>
                <p>
                  1. Appuyez sur « Télécharger vidéo » pour enregistrer la boucle animée.
                </p>
                <p>
                  2. Ouvrez Galerie ou Fichiers → sélectionnez la vidéo → « Définir comme fond d’écran » (écran d’accueil ou verrouillage).
                </p>
              </div>
            )}

            {/* Scope selector when opened globally */}
            {scope === 'global' && conversations.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
                <p className="text-xs font-medium">Destination du fond d’écran</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTargetScope('global')}
                    className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-medium border ${
                      targetScope === 'global'
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                    }`}
                  >
                    Global par défaut
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetScope('conversation')}
                    className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-medium border ${
                      targetScope === 'conversation'
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                    }`}
                  >
                    Une discussion
                  </button>
                </div>

                {targetScope === 'conversation' && (
                  <select
                    value={selectedConvId}
                    onChange={(e) => setSelectedConvId(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] text-xs"
                  >
                    {conversations.map((c) => {
                      const label =
                        c.title ||
                        Object.values(c.participantNames || {}).join(', ') ||
                        'Discussion';
                      return (
                        <option key={c.id} value={c.id}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>
            )}

            {onApplyAppBackground && (
              <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={alsoApplyAppBg}
                  onChange={(e) => {
                    setAlsoApplyAppBg(e.target.checked);
                    setAppBgTouched(true);
                  }}
                  className="accent-[#6B2D5C] rounded"
                />
                <span>Appliquer aussi comme arrière-plan global de l’application</span>
              </label>
            )}

            {/* Performance & Battery Quality Selector */}
            <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium flex items-center gap-1.5">
                  <Gauge className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>Performance & batterie</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'auto', label: 'Auto (Adaptatif)' },
                    { id: 'eco', label: 'Éco batterie' },
                    { id: 'balanced', label: 'Fluide 60 FPS' },
                    { id: 'ultra', label: 'Ultra 4K / 120 FPS' },
                  ] as Array<{ id: WallpaperQualityMode; label: string }>
                ).map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setWallpaperQuality(q.id)}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-medium border transition-colors ${
                      wallpaperQuality === q.id
                        ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                        : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C]'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Personal Photo or Video Upload */}
            <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8">
              <p className="text-xs font-medium">Depuis votre appareil (Galerie)</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="min-h-[40px] px-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer">
                  <ImageIcon className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>Photo galerie</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePersonalFileUpload}
                    className="hidden"
                  />
                </label>
                <label className="min-h-[40px] px-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#17151C] hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer">
                  <Film className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>Vidéo perso</span>
                  <input
                    type="file"
                    accept="video/*"
                    onChange={handlePersonalFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
              {uploadError && (
                <p className="text-xs text-red-600 dark:text-red-400">{uploadError}</p>
              )}
            </div>
          </div>

          {/* Right: Animated Catalog with Categories */}
          <div className="lg:col-span-7 p-4 sm:p-5 space-y-5 overflow-y-auto">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                    category === cat.id
                      ? 'bg-[#6B2D5C] text-white'
                      : 'bg-[#F2EEF3] dark:bg-[#1E1B24] text-[#5C5361] dark:text-[#B9B0C0] hover:text-[#171419] dark:hover:text-white'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Dedicated Section: Chromé Futuriste (3D Brushed Metal with prunelle-effect-chrome) */}
            {(category === 'all' || category === 'chrome') && (
              <section aria-label="Chromé Futuriste" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>Chromé Futuriste</span>
                    </h3>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                      Fonds d’écran animés en 3D style métal brossé · Adaptation auto WebGL / CSS
                    </p>
                  </div>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-zinc-200/80 dark:bg-white/10 text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                    Métal Brossé 3D
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {chromeFuturistWallpapers.map((wp) => {
                    const isSelected = previewId === wp.id;
                    const isPausedPreview = batteryPriority === 'eco_saver';
                    const isCachedOffline = downloadedIds.has(wp.id);
                    const isDownloadingThis = downloadingWpId === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => void handleSelectWallpaperCard(wp.id, wp.imageUrl)}
                        className={`group text-left rounded-2xl overflow-hidden border transition-all ${
                          isSelected
                            ? 'border-[#6B2D5C] ring-2 ring-[#6B2D5C]/30'
                            : 'border-black/8 dark:border-white/10 hover:border-[#6B2D5C]/40'
                        }`}
                      >
                        <div
                          className={`relative h-32 w-full overflow-hidden bg-[#09080D] ${
                            isPausedPreview ? 'prunelle-motion-paused' : ''
                          }`}
                        >
                          {/* Photographic 3D metallic sculpture layer */}
                          <img
                            src={wp.imageUrl}
                            alt={wp.title}
                            className="absolute inset-0 w-full h-full object-cover opacity-55 transition-transform duration-700 group-hover:scale-105"
                          />
                          {/* Dynamic brushed-metal 3D sheen using prunelle-effect-chrome */}
                          <div className="absolute inset-0 prunelle-chrome-3d-plane prunelle-effect-chrome opacity-55 mix-blend-screen" />
                          <div className="absolute inset-0 prunelle-brushed-metal-grain opacity-75" />
                          {wp.chromeTintClass && (
                            <div
                              className={`absolute inset-0 bg-gradient-to-br ${wp.chromeTintClass}`}
                            />
                          )}
                          {/* Subtle 3D brushed-metal prism bars */}
                          <div className="absolute inset-y-3 right-4 w-16 rounded-xl prunelle-effect-chrome opacity-45 border border-white/25 shadow-lg transform rotate-6 group-hover:rotate-3 transition-transform duration-500" />
                          <div className="absolute inset-y-6 right-9 w-8 rounded-lg prunelle-effect-chrome opacity-60 border border-white/35 transform -rotate-6 transition-transform duration-500" />

                          {isSelected && (
                            <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#6B2D5C] text-white flex items-center justify-center shadow-sm z-10">
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {isCachedOffline && (
                            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-emerald-700/90 text-[10px] font-semibold text-white z-10">
                              Hors ligne ✓
                            </span>
                          )}
                          <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-medium text-white flex items-center gap-1 z-10">
                            <Sparkles className="w-2.5 h-2.5" />
                            <span>
                              {isDownloadingThis ? 'Mise en cache...' : 'Métal brossé 3D'}
                            </span>
                          </div>
                        </div>
                        <div className="p-3 bg-white dark:bg-[#191620]">
                          <p className="text-xs font-bold truncate">{wp.title}</p>
                          <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate mt-0.5">
                            {wp.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Other Animated Collections */}
            {filteredWallpapers.length > 0 && (
              <section className="space-y-3">
                {category === 'all' && (
                  <h3 className="font-display text-sm font-bold text-[#171419] dark:text-white">
                    Espace, RD Congo & Paysages Animés
                  </h3>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {filteredWallpapers.map((wp) => {
                    const isSelected = previewId === wp.id;
                    const isCachedOffline = downloadedIds.has(wp.id);
                    const isDownloadingThis = downloadingWpId === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => void handleSelectWallpaperCard(wp.id, wp.imageUrl)}
                        className={`group text-left rounded-2xl overflow-hidden border transition-all ${
                          isSelected
                            ? 'border-[#6B2D5C] ring-2 ring-[#6B2D5C]/30'
                            : 'border-black/8 dark:border-white/10 hover:border-[#6B2D5C]/40'
                        }`}
                      >
                        <div className="relative h-32 w-full overflow-hidden bg-[#09080D]">
                          <AnimatedWallpaperCanvas
                            wallpaperId={wp.id}
                            qualityMode={wallpaperQuality}
                            preview
                          />
                          {isSelected && (
                            <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#6B2D5C] text-white flex items-center justify-center shadow-sm">
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {isCachedOffline && (
                            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-emerald-700/90 text-[10px] font-semibold text-white">
                              Hors ligne ✓
                            </span>
                          )}
                          <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-medium text-white flex items-center gap-1">
                            <Sparkles className="w-2.5 h-2.5" />
                            <span>
                              {isDownloadingThis
                                ? 'Téléchargement...'
                                : wp.renderer === 'three'
                                ? '3D Temps réel'
                                : 'Animé'}
                            </span>
                          </div>
                        </div>
                        <div className="p-3 bg-white dark:bg-[#191620]">
                          <p className="text-xs font-bold truncate">{wp.title}</p>
                          <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate mt-0.5">
                            {wp.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Storage & Offline Cache Management Panel */}
            <section className="rounded-2xl border border-black/8 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <div>
                    <h3 className="font-display text-xs font-bold">
                      Stockage & cache hors ligne des fonds d’écran
                    </h3>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                      Cache médias :{' '}
                      {formatBytes(
                        (cacheDetails?.totalMediaBytes || 0) +
                          customRecords.reduce((s, r) => s + r.bytes, 0)
                      )}{' '}
                      · {downloadedIds.size} fonds prêts hors ligne
                      {cacheDetails?.storageQuotaBytes
                        ? ` · Quota appareil ${formatBytes(cacheDetails.storageQuotaBytes)}`
                        : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStoragePanel((v) => !v)}
                  className="text-[11px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] hover:underline"
                >
                  {showStoragePanel ? 'Masquer les détails' : 'Gérer le stockage'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={cachingAll || (typeof navigator !== 'undefined' && !navigator.onLine)}
                  onClick={async () => {
                    setCachingAll(true);
                    try {
                      await precacheWallpaperAssets();
                      for (const wp of ANIMATED_WALLPAPERS) {
                        await ensureWallpaperCached(wp.id, wp.imageUrl);
                      }
                      await refreshStorageStats();
                      setExportNotice('Tous les fonds d’écran animés sont stockés hors ligne.');
                    } finally {
                      setCachingAll(false);
                    }
                  }}
                  className="min-h-[34px] px-3 rounded-xl bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-[11px] font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <span>
                    {cachingAll ? 'Téléchargement...' : 'Tout télécharger pour hors ligne'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    await clearMediaAndWallpaperCache();
                    await clearAllCustomWallpaperMedia();
                    bumpCustomMediaRevision();
                    await refreshStorageStats();
                    setExportNotice('Cache des fonds d’écran vidé proprement.');
                  }}
                  className="min-h-[34px] px-3 rounded-xl border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 text-[11px] font-medium flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Vider le cache fonds</span>
                </button>
              </div>

              {showStoragePanel && (
                <div className="space-y-2 pt-2 border-t border-black/6 dark:border-white/8 max-h-48 overflow-y-auto">
                  {customRecords.map((rec) => (
                    <div
                      key={rec.key}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">
                          Média perso ({rec.key === 'global' ? 'Global' : 'Discussion'}) :{' '}
                          {rec.fileName}
                        </p>
                        <p className="text-[#6E6474] dark:text-[#9A91A1]">
                          {formatBytes(rec.bytes)} · IndexedDB
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteCustomWallpaperMedia(rec.key);
                          bumpCustomMediaRevision();
                          await refreshStorageStats();
                        }}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
                        aria-label="Supprimer ce média personnel"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}

                  {ANIMATED_WALLPAPERS.filter((w) => downloadedIds.has(w.id)).map((w) => {
                    const sizeBytes =
                      cacheDetails?.cachedUrls[w.imageUrl] ||
                      cacheDetails?.cachedUrls[`${window.location.origin}${w.imageUrl}`] ||
                      0;
                    return (
                      <div
                        key={w.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{w.title}</p>
                          <p className="text-[#6E6474] dark:text-[#9A91A1]">
                            {sizeBytes > 0 ? formatBytes(sizeBytes) : 'En cache local'} · Hors ligne
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await removeCachedWallpaperAsset(w.id, w.imageUrl);
                            await refreshStorageStats();
                          }}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
                          aria-label={`Retirer ${w.title} du cache`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}

                  {customRecords.length === 0 && downloadedIds.size === 0 && (
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] text-center py-2">
                      Sélectionnez un fond d’écran ci-dessus pour le télécharger automatiquement.
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-5 py-3.5 border-t border-black/6 dark:border-white/8 bg-white dark:bg-[#15131A] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={applying}
            onClick={handleRestoreDefault}
            className="min-h-[42px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restaurer par défaut</span>
          </button>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#6E6474] hover:bg-black/5 dark:hover:bg-white/5"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={handleConfirmApply}
              className="min-h-[42px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              <span>
                {applying
                  ? 'Application...'
                  : targetScope === 'conversation'
                  ? 'Appliquer à cette discussion'
                  : 'Définir par défaut'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

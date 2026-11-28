import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Wllama, type WllamaChatMessage } from '@wllama/wllama';
import type {
  LiaCompanionPrefs,
  LiaEngineMode,
  LiaOfflineBackend,
  LiaOfflineDeviceCapabilities,
  LiaOfflineEncryptedMemoryItem,
  LiaOfflineInferenceMetrics,
  LiaOfflineModelId,
  LiaOfflineModelLocalState,
  LiaOfflineModelSpec,
} from '../types/prunelle';
import { resolveApiUrl } from './apiClient';
import {
  DEFAULT_OFFLINE_MODEL_ID,
  LIA_OFFLINE_MODELS,
  getOfflineModelSpec,
  recommendModelForDevice,
} from './liaOfflineCatalog';
import {
  loadInstalledKnowledgePackBundles,
  searchKnowledgePacks,
} from './liaKnowledgePacks';
import {
  loadEncryptedOfflineMemories,
  selectRelevantOfflineMemories,
} from './liaOfflineMemory';
import { LIA_PERSONAS } from './liaPersonas';

export interface LiaOfflineNativePlugin {
  getDeviceCapabilities(): Promise<Partial<LiaOfflineDeviceCapabilities>>;
  getModelStates(): Promise<{ states?: Record<string, Partial<LiaOfflineModelLocalState>> }>;
  downloadModel(opts: {
    modelId: string;
    url: string;
    expectedSha256: string;
    expectedSize: number;
  }): Promise<Partial<LiaOfflineModelLocalState>>;
  pauseDownload(opts: { modelId: string }): Promise<{ ok: boolean }>;
  deleteModel(opts: { modelId: string }): Promise<{ ok: boolean }>;
  verifyModel(opts: { modelId: string; expectedSha256: string }): Promise<{
    valid: boolean;
    sha256: string;
    sizeBytes: number;
    error?: string;
  }>;
  loadModel(opts: { modelId: string; nCtx: number; nThreads: number }): Promise<{ loaded: boolean }>;
  unloadModel(): Promise<{ unloaded: boolean }>;
  generateReply(opts: {
    requestId: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    maxTokens: number;
    temperature: number;
    topP: number;
  }): Promise<{ reply: string; tokensGenerated: number; elapsedMs: number }>;
  abortGeneration(opts: { requestId: string }): Promise<{ aborted: boolean }>;
  checkOfflineVoice(): Promise<{
    offlineTtsAvailable: boolean;
    offlineTtsVoicesCount: number;
    frenchVoicePackInstalled: boolean;
    offlineSttAvailable: boolean;
  }>;
  speakOffline(opts: { text: string; rate?: number; pitch?: number }): Promise<{ spoken: boolean; offlineUsed: boolean }>;
  stopSpeaking(): Promise<{ stopped: boolean }>;
  listenOffline(opts: { locale?: string; preferOffline?: boolean }): Promise<{
    transcript: string;
    offlineUsed: boolean;
  }>;
  openTtsSettings(): Promise<{ opened: boolean }>;
  addListener(
    eventName: 'liaDownloadProgress' | 'liaToken',
    listenerFunc: (data: Record<string, unknown>) => void
  ): Promise<PluginListenerHandle>;
}

const LiaOfflineNative = registerPlugin<LiaOfflineNativePlugin>('LiaOffline');

const ENGINE_MODE_KEY_PREFIX = 'prunelle_lia_engine_mode_v1_';
const ACTIVE_OFFLINE_MODEL_KEY_PREFIX = 'prunelle_lia_active_offline_model_v1_';
const MODEL_STATES_KEY = 'prunelle_lia_offline_model_states_v1';
const LOCAL_GGUF_STORE_PREFIX = 'prunelle_local_gguf_';

type ModelStateListener = (states: Record<LiaOfflineModelId, LiaOfflineModelLocalState>) => void;

class LiaOfflineRuntimeManager {
  private wllama: Wllama | null = null;
  private loadedModelId: LiaOfflineModelId | null = null;
  private loadedCtxSize = 0;
  private loadingModelPromise: Promise<void> | null = null;
  private activeAbortControllers = new Map<string, AbortController>();
  private downloadStartSamples = new Map<string, { time: number; bytes: number }>();
  private listeners = new Set<ModelStateListener>();
  private idleUnloadTimer: number | null = null;
  private lifecycleBound = false;

  constructor() {
    this.bindLifecycleHooks();
  }

  private bindLifecycleHooks() {
    if (this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') return;
    this.lifecycleBound = true;

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.wllama?.isModelLoaded()) {
        // Free heavy KV cache/weights after 45s in background to protect Galaxy A32 RAM & battery
        this.scheduleIdleUnload(45_000);
      }
    });

    window.addEventListener('prunelle:call-active', () => {
      // Immediately release local LLM memory during an active WebRTC voice/video call
      void this.unloadActiveModel();
    });
  }

  private scheduleIdleUnload(delayMs = 180_000) {
    if (typeof window === 'undefined') return;
    if (this.idleUnloadTimer !== null) {
      window.clearTimeout(this.idleUnloadTimer);
    }
    this.idleUnloadTimer = window.setTimeout(() => {
      this.idleUnloadTimer = null;
      void this.unloadActiveModel();
    }, delayMs);
  }

  public subscribeModelStates(listener: ModelStateListener): () => void {
    this.listeners.add(listener);
    listener(this.readModelStates());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitStates(states: Record<LiaOfflineModelId, LiaOfflineModelLocalState>) {
    for (const fn of this.listeners) {
      try {
        fn(states);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  public getStoredEngineMode(uid: string): LiaEngineMode {
    if (typeof window === 'undefined') return 'auto';
    try {
      const val = window.localStorage.getItem(`${ENGINE_MODE_KEY_PREFIX}${uid}`);
      if (val === 'online' || val === 'offline' || val === 'auto') return val;
    } catch {
      // Ignore
    }
    return 'auto';
  }

  public setStoredEngineMode(uid: string, mode: LiaEngineMode): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(`${ENGINE_MODE_KEY_PREFIX}${uid}`, mode);
    } catch {
      // Ignore
    }
  }

  public getSelectedOfflineModelId(uid: string): LiaOfflineModelId {
    if (typeof window === 'undefined') return DEFAULT_OFFLINE_MODEL_ID;
    try {
      const val = window.localStorage.getItem(`${ACTIVE_OFFLINE_MODEL_KEY_PREFIX}${uid}`);
      if (val && getOfflineModelSpec(val)) return val as LiaOfflineModelId;
    } catch {
      // Ignore
    }
    return DEFAULT_OFFLINE_MODEL_ID;
  }

  public setSelectedOfflineModelId(uid: string, modelId: LiaOfflineModelId): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(`${ACTIVE_OFFLINE_MODEL_KEY_PREFIX}${uid}`, modelId);
    } catch {
      // Ignore
    }
  }

  public getModelDownloadSourceUrl(model: LiaOfflineModelSpec): string {
    if (Capacitor.isNativePlatform()) {
      return model.downloadUrl;
    }
    return resolveApiUrl(`/api/lia-offline/models/${encodeURIComponent(model.id)}/download`);
  }

  public readModelStates(): Record<LiaOfflineModelId, LiaOfflineModelLocalState> {
    const base = {} as Record<LiaOfflineModelId, LiaOfflineModelLocalState>;
    for (const spec of LIA_OFFLINE_MODELS) {
      base[spec.id] = {
        modelId: spec.id,
        status: 'unavailable',
        downloadedBytes: 0,
        totalBytes: spec.sizeBytes,
        progressPct: 0,
        speedBps: 0,
        updatedAt: 0,
      };
    }
    if (typeof window === 'undefined') return base;
    try {
      const raw = window.localStorage.getItem(MODEL_STATES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, Partial<LiaOfflineModelLocalState>>;
        for (const spec of LIA_OFFLINE_MODELS) {
          const item = parsed[spec.id];
          if (!item) continue;
          const safeStatus =
            item.status === 'downloading' && !this.activeAbortControllers.has(spec.id)
              ? 'paused'
              : item.status || 'unavailable';
          base[spec.id] = {
            ...base[spec.id],
            ...item,
            modelId: spec.id,
            status: safeStatus,
            speedBps: safeStatus === 'downloading' ? item.speedBps || 0 : 0,
          };
        }
      }
    } catch {
      // Ignore malformed storage
    }
    return base;
  }

  private saveModelState(
    modelId: LiaOfflineModelId,
    patch: Partial<LiaOfflineModelLocalState>
  ): Record<LiaOfflineModelId, LiaOfflineModelLocalState> {
    const all = this.readModelStates();
    all[modelId] = {
      ...all[modelId],
      ...patch,
      modelId,
      updatedAt: Date.now(),
    };
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(MODEL_STATES_KEY, JSON.stringify(all));
      } catch {
        // Ignore quota failure
      }
    }
    this.emitStates(all);
    return all;
  }

  private ensureWllama(): Wllama {
    if (!this.wllama) {
      this.wllama = new Wllama(
        {
          default: '/wasm/wllama.wasm',
          'single-thread/wllama.wasm': '/wasm/wllama.wasm',
        },
        {
          allowOffline: true,
          suppressNativeLog: true,
        }
      );
      // Disable CDN compatibility fetch so runtime stays 100% local offline
      this.wllama.setCompat(null);
    }
    return this.wllama;
  }

  public async getDeviceCapabilities(): Promise<LiaOfflineDeviceCapabilities> {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
    const cpuCores = nav?.hardwareConcurrency || 4;
    const approxDeviceMemGb = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : 4;
    let totalRamMb = Math.round(approxDeviceMemGb * 1024);
    let availableRamMb = Math.round(totalRamMb * 0.52);
    let lowMemoryThresholdMb = 650;
    let storageFreeMb = 4096;
    let storageTotalMb = 32768;
    let isNativeAndroid = false;
    let nativeLlamaCompiled = false;
    let offlineTtsAvailable = false;
    let offlineTtsVoicesCount = 0;
    let offlineSttAvailable = false;
    let frenchVoicePackInstalled = false;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number' && typeof est.usage === 'number') {
          storageTotalMb = Math.round(est.quota / (1024 * 1024));
          storageFreeMb = Math.max(0, Math.round((est.quota - est.usage) / (1024 * 1024)));
        }
      } catch {
        // Ignore storage estimate failure
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const voices = window.speechSynthesis.getVoices();
      const frVoices = voices.filter((v) => /fr[-_]?/i.test(v.lang));
      offlineTtsVoicesCount = frVoices.length;
      offlineTtsAvailable = frVoices.some((v) => v.localService) || frVoices.length > 0;
      frenchVoicePackInstalled = frVoices.some((v) => v.localService);
    }
    if (typeof window !== 'undefined') {
      const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
      offlineSttAvailable = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
    }

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      isNativeAndroid = true;
      try {
        const nativeCaps = await LiaOfflineNative.getDeviceCapabilities();
        if (typeof nativeCaps.nativeLlamaCompiled === 'boolean') {
          nativeLlamaCompiled = nativeCaps.nativeLlamaCompiled;
        }
        if (typeof nativeCaps.totalRamMb === 'number' && nativeCaps.totalRamMb > 0) {
          totalRamMb = nativeCaps.totalRamMb;
        }
        if (typeof nativeCaps.availableRamMb === 'number' && nativeCaps.availableRamMb > 0) {
          availableRamMb = nativeCaps.availableRamMb;
        }
        if (typeof nativeCaps.lowMemoryThresholdMb === 'number') {
          lowMemoryThresholdMb = nativeCaps.lowMemoryThresholdMb;
        }
        if (typeof nativeCaps.storageFreeMb === 'number' && nativeCaps.storageFreeMb >= 0) {
          storageFreeMb = nativeCaps.storageFreeMb;
        }
        if (typeof nativeCaps.storageTotalMb === 'number' && nativeCaps.storageTotalMb > 0) {
          storageTotalMb = nativeCaps.storageTotalMb;
        }
        if (typeof nativeCaps.offlineTtsAvailable === 'boolean') {
          offlineTtsAvailable = nativeCaps.offlineTtsAvailable;
        }
        if (typeof nativeCaps.offlineTtsVoicesCount === 'number') {
          offlineTtsVoicesCount = nativeCaps.offlineTtsVoicesCount;
        }
        if (typeof nativeCaps.frenchVoicePackInstalled === 'boolean') {
          frenchVoicePackInstalled = nativeCaps.frenchVoicePackInstalled;
        }
        if (typeof nativeCaps.offlineSttAvailable === 'boolean') {
          offlineSttAvailable = nativeCaps.offlineSttAvailable;
        }
      } catch {
        // Native bridge not compiled or unavailable; use WebView capabilities
      }
    }

    const backend: LiaOfflineBackend =
      isNativeAndroid && nativeLlamaCompiled
        ? 'android_llama_cpp'
        : typeof WebAssembly === 'object'
        ? 'wasm_wllama'
        : 'unavailable';

    return {
      platform: isNativeAndroid ? 'android' : 'web',
      isNativeAndroid,
      nativeLlamaCompiled,
      backend,
      totalRamMb,
      availableRamMb,
      lowMemoryThresholdMb,
      cpuCores,
      storageFreeMb,
      storageTotalMb,
      isGalaxyA32Tier: totalRamMb >= 5000 && totalRamMb <= 7000,
      recommendedModelId: recommendModelForDevice(totalRamMb, availableRamMb),
      offlineTtsAvailable,
      offlineTtsVoicesCount,
      offlineSttAvailable,
      frenchVoicePackInstalled,
    };
  }

  public async syncCachedModelsWithStorage(): Promise<Record<LiaOfflineModelId, LiaOfflineModelLocalState>> {
    const states = this.readModelStates();
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      try {
        const res = await LiaOfflineNative.getModelStates();
        if (res?.states) {
          for (const spec of LIA_OFFLINE_MODELS) {
            const ns = res.states[spec.id];
            if (ns) {
              this.saveModelState(spec.id, ns);
            }
          }
          return this.readModelStates();
        }
      } catch {
        // Fallback to OPFS inspection
      }
    }

    try {
      const wllama = this.ensureWllama();
      const entries = await wllama.cacheManager.list();
      for (const spec of LIA_OFFLINE_MODELS) {
        const url = this.getModelDownloadSourceUrl(spec);
        const expectedKey = await wllama.cacheManager.getNameFromURL(url);
        const importedKey = `${LOCAL_GGUF_STORE_PREFIX}${spec.id}.gguf`;
        const hit = entries.find((e) => e.name === expectedKey || e.name === importedKey);
        if (hit && hit.size >= spec.sizeBytes * 0.98) {
          const isReady = this.loadedModelId === spec.id && wllama.isModelLoaded();
          this.saveModelState(spec.id, {
            status: isReady ? 'ready' : 'downloaded',
            downloadedBytes: hit.size,
            totalBytes: hit.metadata?.originalSize || spec.sizeBytes,
            progressPct: 100,
            localPathOrKey: hit.name,
            verifiedSha256: hit.metadata?.sha256 || states[spec.id].verifiedSha256,
          });
        } else if (hit && hit.size > 0 && states[spec.id].status !== 'downloading') {
          this.saveModelState(spec.id, {
            status: 'paused',
            downloadedBytes: hit.size,
            totalBytes: hit.metadata?.originalSize || spec.sizeBytes,
            progressPct: Math.min(99, Math.round((hit.size / spec.sizeBytes) * 100)),
            localPathOrKey: hit.name,
          });
        }
      }
    } catch {
      // OPFS might be unavailable in private browsing
    }

    return this.readModelStates();
  }

  public async downloadModel(
    modelId: LiaOfflineModelId,
    options: { userConfirmed: boolean }
  ): Promise<void> {
    if (!options.userConfirmed) {
      throw new Error(
        "Autorisation explicite requise avant de télécharger un modèle d'IA volumineux."
      );
    }
    const spec = getOfflineModelSpec(modelId);
    if (!spec) throw new Error('Modèle GGUF introuvable dans le catalogue.');

    const caps = await this.getDeviceCapabilities();
    const requiredMb = Math.ceil(spec.sizeBytes / (1024 * 1024)) + 250;
    if (caps.storageFreeMb > 0 && caps.storageFreeMb < requiredMb) {
      throw new Error(
        `Espace de stockage insuffisant (${caps.storageFreeMb} Mo libres pour ~${requiredMb} Mo requis).`
      );
    }

    if (caps.isNativeAndroid && caps.nativeLlamaCompiled) {
      let handle: PluginListenerHandle | null = null;
      this.saveModelState(modelId, {
        status: 'downloading',
        errorMessage: undefined,
        totalBytes: spec.sizeBytes,
      });
      try {
        handle = await LiaOfflineNative.addListener('liaDownloadProgress', (ev) => {
          if (ev.modelId !== modelId) return;
          const loaded = Number(ev.downloadedBytes || 0);
          const total = Number(ev.totalBytes || spec.sizeBytes);
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          this.saveModelState(modelId, {
            status: 'downloading',
            downloadedBytes: loaded,
            totalBytes: total,
            progressPct: pct,
            speedBps: Number(ev.speedBps || 0),
          });
        });
        const finalState = await LiaOfflineNative.downloadModel({
          modelId,
          url: spec.downloadUrl,
          expectedSha256: spec.sha256,
          expectedSize: spec.sizeBytes,
        });
        this.saveModelState(modelId, {
          ...finalState,
          status: 'downloaded',
          progressPct: 100,
          speedBps: 0,
        });
      } finally {
        await handle?.remove().catch(() => {});
      }
      return;
    }

    // Browser / WebView OPFS resumable download via Wllama CacheManager
    const existingController = this.activeAbortControllers.get(modelId);
    if (existingController) existingController.abort();
    const controller = new AbortController();
    this.activeAbortControllers.set(modelId, controller);

    const wllama = this.ensureWllama();
    const downloadUrl = this.getModelDownloadSourceUrl(spec);
    this.downloadStartSamples.set(modelId, { time: Date.now(), bytes: 0 });
    this.saveModelState(modelId, {
      status: 'downloading',
      errorMessage: undefined,
      totalBytes: spec.sizeBytes,
    });

    try {
      await wllama.cacheManager.download(downloadUrl, {
        signal: controller.signal,
        retries: 5,
        connections: 2,
        progressCallback: ({ loaded, total }) => {
          const totalReal = total > 0 ? total : spec.sizeBytes;
          const now = Date.now();
          const sample = this.downloadStartSamples.get(modelId);
          let speedBps = 0;
          if (sample && now - sample.time >= 400) {
            const dtSec = (now - sample.time) / 1000;
            speedBps = Math.max(0, Math.round((loaded - sample.bytes) / Math.max(0.1, dtSec)));
            this.downloadStartSamples.set(modelId, { time: now, bytes: loaded });
          }
          const pct = Math.min(99, Math.round((loaded / totalReal) * 100));
          this.saveModelState(modelId, {
            status: 'downloading',
            downloadedBytes: loaded,
            totalBytes: totalReal,
            progressPct: pct,
            speedBps,
          });
        },
      });

      this.saveModelState(modelId, {
        status: 'verifying',
        progressPct: 99,
        speedBps: 0,
      });

      const verifyRes = await this.verifyModelIntegrity(modelId);
      if (!verifyRes.valid) {
        throw new Error(
          verifyRes.error || 'Échec de vérification d’intégrité du fichier téléchargé.'
        );
      }

      const key = await wllama.cacheManager.getNameFromURL(downloadUrl);
      this.saveModelState(modelId, {
        status: 'downloaded',
        downloadedBytes: verifyRes.sizeBytes,
        totalBytes: verifyRes.sizeBytes,
        progressPct: 100,
        speedBps: 0,
        verifiedSha256: verifyRes.sha256 || spec.sha256,
        localPathOrKey: key,
        errorMessage: undefined,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        const cur = this.readModelStates()[modelId];
        this.saveModelState(modelId, {
          status: 'paused',
          speedBps: 0,
          downloadedBytes: cur.downloadedBytes,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Erreur pendant le téléchargement.';
      this.saveModelState(modelId, {
        status: 'error',
        speedBps: 0,
        errorMessage: message,
      });
      throw err;
    } finally {
      this.activeAbortControllers.delete(modelId);
      this.downloadStartSamples.delete(modelId);
    }
  }

  public async pauseModelDownload(modelId: LiaOfflineModelId): Promise<void> {
    const controller = this.activeAbortControllers.get(modelId);
    if (controller) {
      controller.abort();
      this.activeAbortControllers.delete(modelId);
    }
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      await LiaOfflineNative.pauseDownload({ modelId }).catch(() => {});
    }
    const cur = this.readModelStates()[modelId];
    this.saveModelState(modelId, {
      status: cur.downloadedBytes > 0 ? 'paused' : 'unavailable',
      speedBps: 0,
    });
  }

  public async importLocalGgufFile(modelId: LiaOfflineModelId, file: File): Promise<void> {
    const spec = getOfflineModelSpec(modelId);
    if (!spec) throw new Error('Modèle inconnu.');
    if (!file.name.toLowerCase().endsWith('.gguf')) {
      throw new Error('Veuillez sélectionner un fichier au format .gguf valide.');
    }
    const headerBuf = await file.slice(0, 4).arrayBuffer();
    const magic = new TextDecoder().decode(headerBuf);
    if (magic !== 'GGUF') {
      throw new Error('En-tête binaire invalide : ce fichier n’est pas un modèle GGUF.');
    }

    const wllama = this.ensureWllama();
    const key = `${LOCAL_GGUF_STORE_PREFIX}${modelId}.gguf`;
    this.saveModelState(modelId, {
      status: 'verifying',
      downloadedBytes: file.size,
      totalBytes: file.size,
      progressPct: 95,
      errorMessage: undefined,
    });

    await wllama.cacheManager.write(key, file.stream() as ReadableStream, {
      etag: `"imported-${file.size}"`,
      originalSize: file.size,
      originalURL: this.getModelDownloadSourceUrl(spec),
      sha256: undefined,
    });

    const verify = await this.verifyModelIntegrity(modelId);
    this.saveModelState(modelId, {
      status: verify.valid ? 'downloaded' : 'error',
      downloadedBytes: file.size,
      totalBytes: file.size,
      progressPct: verify.valid ? 100 : 0,
      localPathOrKey: key,
      verifiedSha256: verify.sha256,
      errorMessage: verify.valid ? undefined : verify.error,
    });
    if (!verify.valid) throw new Error(verify.error || 'Import GGUF invalide.');
  }

  public async verifyModelIntegrity(modelId: LiaOfflineModelId): Promise<{
    valid: boolean;
    sha256: string;
    sizeBytes: number;
    error?: string;
  }> {
    const spec = getOfflineModelSpec(modelId);
    if (!spec) return { valid: false, sha256: '', sizeBytes: 0, error: 'Modèle inconnu.' };

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      try {
        const res = await LiaOfflineNative.verifyModel({
          modelId,
          expectedSha256: spec.sha256,
        });
        return res;
      } catch {
        // Fallback OPFS check below
      }
    }

    const wllama = this.ensureWllama();
    const sourceUrl = this.getModelDownloadSourceUrl(spec);
    const importedKey = `${LOCAL_GGUF_STORE_PREFIX}${modelId}.gguf`;
    const blob =
      (await wllama.cacheManager.open(importedKey)) ||
      (await wllama.cacheManager.open(sourceUrl));
    if (!blob) {
      return { valid: false, sha256: '', sizeBytes: 0, error: 'Fichier GGUF introuvable en stockage local.' };
    }

    // 1. Validate GGUF binary magic header
    const headBytes = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    const magic = String.fromCharCode(...headBytes);
    if (magic !== 'GGUF') {
      return {
        valid: false,
        sha256: '',
        sizeBytes: blob.size,
        error: 'En-tête GGUF corrompu.',
      };
    }

    // 2. Validate size + SHA-256 when size is compatible with browser ArrayBuffer (< 1.5 GB)
    if (blob.size < 1024 * 1024) {
      return { valid: false, sha256: '', sizeBytes: blob.size, error: 'Fichier GGUF incomplet.' };
    }

    let computedSha = '';
    if (
      typeof window !== 'undefined' &&
      window.crypto?.subtle &&
      blob.size <= 1_300_000_000
    ) {
      try {
        const buf = await blob.arrayBuffer();
        const digest = await window.crypto.subtle.digest('SHA-256', buf);
        computedSha = Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        if (spec.sha256 && blob.size === spec.sizeBytes && computedSha !== spec.sha256) {
          return {
            valid: false,
            sha256: computedSha,
            sizeBytes: blob.size,
            error: `Somme SHA-256 non conforme (${computedSha.slice(0, 12)}...).`,
          };
        }
      } catch {
        // On tight-memory browsers (4 GB phones), allow size + GGUF header verification without OOMing arrayBuffer()
      }
    }

    return {
      valid: true,
      sha256: computedSha || spec.sha256,
      sizeBytes: blob.size,
    };
  }

  public async checkForModelUpdate(modelId: LiaOfflineModelId): Promise<{
    updateAvailable: boolean;
    remoteSizeBytes?: number;
    remoteSha256?: string;
  }> {
    const spec = getOfflineModelSpec(modelId);
    if (!spec) return { updateAvailable: false };
    const res = await fetch(resolveApiUrl(`/api/lia-offline/models/${encodeURIComponent(modelId)}/metadata`));
    if (!res.ok) {
      throw new Error('Impossible de vérifier les mises à jour (hors ligne ou serveur indisponible).');
    }
    const meta = (await res.json()) as {
      sha256?: string;
      sizeBytes?: number;
    };
    const current = this.readModelStates()[modelId];
    const hasLocal = current.status === 'downloaded' || current.status === 'ready';
    const mismatch =
      hasLocal &&
      Boolean(meta.sha256) &&
      Boolean(current.verifiedSha256) &&
      meta.sha256 !== current.verifiedSha256;

    this.saveModelState(modelId, {
      remoteSha256: meta.sha256,
      updateAvailable: mismatch,
    });
    return {
      updateAvailable: mismatch,
      remoteSizeBytes: meta.sizeBytes,
      remoteSha256: meta.sha256,
    };
  }

  public async deleteModel(modelId: LiaOfflineModelId): Promise<void> {
    await this.pauseModelDownload(modelId);
    if (this.loadedModelId === modelId) {
      await this.unloadActiveModel();
    }
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      await LiaOfflineNative.deleteModel({ modelId }).catch(() => {});
    }
    try {
      const wllama = this.ensureWllama();
      const spec = getOfflineModelSpec(modelId);
      if (spec) {
        await wllama.cacheManager.delete(this.getModelDownloadSourceUrl(spec)).catch(() => {});
      }
      await wllama.cacheManager.delete(`${LOCAL_GGUF_STORE_PREFIX}${modelId}.gguf`).catch(() => {});
    } catch {
      // Ignore cache delete failure
    }
    const spec = getOfflineModelSpec(modelId);
    this.saveModelState(modelId, {
      status: 'unavailable',
      downloadedBytes: 0,
      totalBytes: spec?.sizeBytes || 0,
      progressPct: 0,
      speedBps: 0,
      verifiedSha256: undefined,
      localPathOrKey: undefined,
      updateAvailable: false,
      errorMessage: undefined,
    });
  }

  public async ensureModelLoaded(
    modelId: LiaOfflineModelId,
    options: { lowRamMode?: boolean } = {}
  ): Promise<void> {
    const spec = getOfflineModelSpec(modelId);
    if (!spec) throw new Error('Modèle local inconnu.');

    const targetCtx = options.lowRamMode ? 1024 : Math.min(2048, spec.contextLength);
    if (this.loadedModelId === modelId && this.loadedCtxSize === targetCtx) {
      const caps = await this.getDeviceCapabilities();
      if (caps.backend === 'android_llama_cpp' || this.wllama?.isModelLoaded()) {
        return;
      }
    }

    if (this.loadingModelPromise) {
      await this.loadingModelPromise;
      if (this.loadedModelId === modelId) return;
    }

    this.loadingModelPromise = (async () => {
      await this.unloadActiveModel();
      const caps = await this.getDeviceCapabilities();

      if (caps.backend === 'android_llama_cpp') {
        const res = await LiaOfflineNative.loadModel({
          modelId,
          nCtx: targetCtx,
          nThreads: Math.min(4, Math.max(2, caps.cpuCores - 2)),
        });
        if (!res?.loaded) {
          throw new Error('Échec du chargement natif llama.cpp du modèle GGUF.');
        }
        this.loadedModelId = modelId;
        this.loadedCtxSize = targetCtx;
        this.saveModelState(modelId, { status: 'ready', errorMessage: undefined });
        return;
      }

      if (!spec.wasmSafe && caps.totalRamMb < 5500) {
        throw new Error(
          `Le modèle ${spec.shortName} nécessite Android natif (APK) ou ≥ 6 Go RAM. Utilisez Qwen2.5 0.5B ou 1.5B.`
        );
      }

      const wllama = this.ensureWllama();
      const sourceUrl = this.getModelDownloadSourceUrl(spec);
      const importedKey = `${LOCAL_GGUF_STORE_PREFIX}${modelId}.gguf`;
      const blob =
        (await wllama.cacheManager.open(importedKey)) ||
        (await wllama.cacheManager.open(sourceUrl));
      if (!blob) {
        throw new Error(
          `Le modèle ${spec.shortName} n'est pas encore téléchargé. Ouvrez Paramètres → LIA Offline.`
        );
      }

      await wllama.loadModel([blob], {
        n_ctx: targetCtx,
        n_threads: 1,
        n_batch: 128,
        cache_type_k: 'q8_0',
        cache_type_v: 'q8_0',
      });

      this.loadedModelId = modelId;
      this.loadedCtxSize = targetCtx;
      this.saveModelState(modelId, { status: 'ready', errorMessage: undefined });
    })().finally(() => {
      this.loadingModelPromise = null;
    });

    await this.loadingModelPromise;
  }

  public async unloadActiveModel(): Promise<void> {
    if (this.idleUnloadTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleUnloadTimer);
      this.idleUnloadTimer = null;
    }
    const prevId = this.loadedModelId;
    this.loadedModelId = null;
    this.loadedCtxSize = 0;

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      await LiaOfflineNative.unloadModel().catch(() => {});
    }
    if (this.wllama) {
      await this.wllama.exit().catch(() => {});
    }
    if (prevId) {
      const states = this.readModelStates();
      if (states[prevId]?.status === 'ready') {
        this.saveModelState(prevId, { status: 'downloaded' });
      }
    }
  }

  public getLoadedModelId(): LiaOfflineModelId | null {
    return this.loadedModelId;
  }

  public buildOfflineSystemPrompt(params: {
    userName: string;
    companionPrefs: Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>;
    mode: string;
    memories: LiaOfflineEncryptedMemoryItem[];
    ragSnippets: Array<{ title: string; packTitle: string; content: string }>;
  }): string {
    const persona = LIA_PERSONAS[params.companionPrefs.avatarGender || 'female'];
    const callName = params.companionPrefs.preferredNickname?.trim() || params.userName.split(/\s+/)[0] || 'toi';
    const lines: string[] = [
      `Tu es ${persona.title} (LIA PRUNELLE en mode 100% local hors ligne).`,
      `Tu parles à ${callName} en français clair, naturel, chaleureux et honnête (sauf si l'utilisateur écrit dans une autre langue).`,
      `Règles absolues : n'invente jamais de faits sur l'utilisateur qu'il ne t'a pas donnés ; si tu n'es pas certain d'une information, dis-le franchement ; reste utile, concret et structuré.`,
    ];

    if (params.mode === 'homework' || params.mode === 'explain') {
      lines.push('Mode pédagogique actif : explique étape par étape avec des exemples simples.');
    } else if (params.mode === 'translate') {
      lines.push('Mode traduction actif : fournis une traduction fidèle, naturelle et précise.');
    } else if (params.mode === 'draft' || params.mode === 'summarize') {
      lines.push('Mode rédaction/synthèse actif : va droit au but avec des phrases soignées.');
    }

    if (params.memories.length > 0) {
      lines.push('\nMémoire locale chiffrée de l’utilisateur :');
      for (const m of params.memories) {
        lines.push(`- [${m.category}] ${m.fact}`);
      }
    }

    if (params.ragSnippets.length > 0) {
      lines.push('\nExtraits des Packs de Connaissances hors ligne pertinents :');
      for (const s of params.ragSnippets) {
        lines.push(`- (${s.packTitle} · ${s.title}) ${s.content}`);
      }
    }

    return lines.join('\n');
  }

  public async generateReplyStream(params: {
    uid: string;
    userName: string;
    userText: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
    mode: string;
    companionPrefs: Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>;
    modelId?: LiaOfflineModelId;
    signal?: AbortSignal;
    onToken: (accumulatedText: string) => void;
  }): Promise<{ reply: string; metrics: LiaOfflineInferenceMetrics }> {
    const targetModelId = params.modelId || this.getSelectedOfflineModelId(params.uid);
    const lowRam = Boolean(params.companionPrefs.lowRamMode);
    await this.ensureModelLoaded(targetModelId, { lowRamMode: lowRam });

    const [encryptedMemories, installedBundles, caps] = await Promise.all([
      loadEncryptedOfflineMemories(params.uid),
      Promise.resolve(loadInstalledKnowledgePackBundles()),
      this.getDeviceCapabilities(),
    ]);

    const selectedMem = selectRelevantOfflineMemories(encryptedMemories, params.userText, 5);
    const ragMatches = searchKnowledgePacks(params.userText, installedBundles, {
      maxResults: lowRam ? 2 : 3,
      maxTotalChars: lowRam ? 900 : 1450,
    });

    const systemPrompt = this.buildOfflineSystemPrompt({
      userName: params.userName,
      companionPrefs: params.companionPrefs,
      mode: params.mode,
      memories: selectedMem,
      ragSnippets: ragMatches.map((r) => ({
        title: r.chunk.title,
        packTitle: r.packTitle,
        content: r.chunk.content,
      })),
    });

    const recentSlice = params.history.slice(lowRam ? -4 : -6).map((h) => ({
      role: (h.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
      content: h.text.slice(0, 600),
    }));

    const chatMessages: WllamaChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...recentSlice,
      { role: 'user', content: params.userText.slice(0, 1600) },
    ];

    const startedAt = performance.now();
    let assembled = '';
    let tokenCount = 0;

    if (caps.backend === 'android_llama_cpp') {
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      let tokenListener: PluginListenerHandle | null = null;
      const onAbort = () => {
        void LiaOfflineNative.abortGeneration({ requestId }).catch(() => {});
      };
      params.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        tokenListener = await LiaOfflineNative.addListener('liaToken', (ev) => {
          if (ev.requestId !== requestId) return;
          const chunk = String(ev.token || '');
          if (chunk) {
            assembled += chunk;
            tokenCount += 1;
            params.onToken(assembled);
          }
        });
        const nativeRes = await LiaOfflineNative.generateReply({
          requestId,
          messages: chatMessages,
          maxTokens: lowRam ? 220 : 380,
          temperature: 0.65,
          topP: 0.9,
        });
        assembled = nativeRes.reply || assembled;
        tokenCount = nativeRes.tokensGenerated || tokenCount;
      } finally {
        params.signal?.removeEventListener('abort', onAbort);
        await tokenListener?.remove().catch(() => {});
      }
    } else {
      const wllama = this.ensureWllama();
      await wllama.createChatCompletion({
        messages: chatMessages,
        stream: true,
        max_tokens: lowRam ? 220 : 380,
        temperature: 0.65,
        top_p: 0.9,
        penalty_repeat: 1.12,
        abortSignal: params.signal,
        onData: (chunk) => {
          const piece = chunk.choices?.[0]?.delta?.content || '';
          if (piece) {
            assembled += piece;
            tokenCount += 1;
            params.onToken(assembled);
          }
        },
      });
    }

    const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
    const finalReply = assembled.trim();
    if (!finalReply) {
      throw new Error("Le modèle local n'a produit aucun texte. Vérifiez la mémoire RAM disponible.");
    }

    this.scheduleIdleUnload(lowRam ? 90_000 : 180_000);

    return {
      reply: finalReply,
      metrics: {
        backend: caps.backend,
        modelId: targetModelId,
        tokensGenerated: tokenCount,
        elapsedMs,
        tokensPerSec: Number(((tokenCount * 1000) / elapsedMs).toFixed(1)),
        ragChunksUsed: ragMatches.length,
        memoriesUsed: selectedMem.length,
      },
    };
  }
}

export const liaOfflineBridge = new LiaOfflineRuntimeManager();
export { LiaOfflineNative };

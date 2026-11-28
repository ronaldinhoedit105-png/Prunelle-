import wpChromeSculpture from '../assets/images/wp_chrome_sculpture_1794763730786.jpg';
import wpRoboticChrome from '../assets/images/wp_robotic_chrome_1794763730671.jpg';
import wpGalaxyNebula from '../assets/images/wp_galaxy_nebula_1794763731792.jpg';
import wpLuminousButterflies from '../assets/images/wp_luminous_butterflies_1794763732490.jpg';
import wpRdcNyiragongo from '../assets/images/wp_rdc_nyiragongo_1794763130085.jpg';
import wpRdcCongoRiver from '../assets/images/wp_rdc_congo_river_1794763129897.jpg';
import wpRdcLacKivu from '../assets/images/wp_rdc_lac_kivu_1794763130404.jpg';
import wpOceanSunset from '../assets/images/wp_ocean_sunset_1794763130844.jpg';
import wpWaterfallForest from '../assets/images/wp_waterfall_forest_1794763131696.jpg';
import wpForestSunbeams from '../assets/images/wp_forest_sunbeams_1794763131705.jpg';
import wpMountainsSunset from '../assets/images/wp_mountains_sunset_1794763132673.jpg';
import wpNightCity from '../assets/images/wp_night_city_1794763132952.jpg';
import wpStarrySky from '../assets/images/wp_starry_sky_1794763133701.jpg';
import wpAuroraHorizon from '../assets/images/wp_aurora_horizon_1794763134833.jpg';

export type WallpaperCategory =
  | 'all'
  | 'chrome'
  | 'space3d'
  | 'rdc'
  | 'nature'
  | 'city'
  | 'sky';

export type AnimationEffectType =
  | 'chrome-bust-3d'
  | 'gold-silver-3d'
  | 'robot-chrome-3d'
  | 'brushed-chrome-3d'
  | 'brushed-titanium-3d'
  | 'brushed-prism-3d'
  | 'chrome-orbs-3d'
  | 'galaxy-nebula-3d'
  | 'butterflies-3d'
  | 'volcano-mist'
  | 'river-rapids'
  | 'lake-ripple'
  | 'ocean-waves'
  | 'waterfall-spray'
  | 'forest-beams'
  | 'alpine-clouds'
  | 'city-lights'
  | 'starfield-meteor'
  | 'aurora-waves';

export type WallpaperQualityMode = 'auto' | 'eco' | 'balanced' | 'ultra';

export type BatteryPriorityMode = 'high_quality' | 'balanced' | 'eco_saver';

export interface AnimatedWallpaperDef {
  id: string;
  title: string;
  subtitle: string;
  category: Exclude<WallpaperCategory, 'all'>;
  imageUrl: string;
  effect: AnimationEffectType;
  renderer?: 'three' | 'canvas2d';
  isBrushedChrome?: boolean;
  chromeTintClass?: string;
  scrimLight: string;
  scrimDark: string;
}

export const ANIMATED_WALLPAPERS: AnimatedWallpaperDef[] = [
  {
    id: 'anim:chrome-human-sculpture',
    title: 'Sculpture Chromée 3D',
    subtitle: 'Buste humain argenté · Reflets studio & étoiles',
    category: 'chrome',
    imageUrl: wpChromeSculpture,
    effect: 'chrome-bust-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-zinc-300/35 via-white/25 to-zinc-800/75',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:gold-silver-sculpture',
    title: 'Alliage Or & Argent 3D',
    subtitle: 'Sculptures 3D dorées et argentées en orbite',
    category: 'chrome',
    imageUrl: wpChromeSculpture,
    effect: 'gold-silver-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-amber-200/30 via-zinc-200/20 to-zinc-900/75',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:robotic-chrome',
    title: 'Android Chromé Futuriste',
    subtitle: 'Visière optique, titane et particules cosmiques',
    category: 'chrome',
    imageUrl: wpRoboticChrome,
    effect: 'robot-chrome-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-sky-300/25 via-zinc-300/20 to-slate-950/80',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:brushed-chrome-steel',
    title: 'Acier Brossé 3D',
    subtitle: 'Lames 3D en métal brossé · Reflets spéculaires',
    category: 'chrome',
    imageUrl: wpChromeSculpture,
    effect: 'brushed-chrome-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-zinc-200/40 via-slate-400/20 to-zinc-950/75',
    scrimLight: 'bg-black/20',
    scrimDark: 'bg-black/28',
  },
  {
    id: 'anim:brushed-titanium-3d',
    title: 'Titane Brossé Futuriste',
    subtitle: 'Anneaux 3D graphite brossé & halos prunelle',
    category: 'chrome',
    imageUrl: wpRoboticChrome,
    effect: 'brushed-titanium-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-fuchsia-300/25 via-zinc-400/25 to-neutral-950/85',
    scrimLight: 'bg-black/22',
    scrimDark: 'bg-black/32',
  },
  {
    id: 'anim:brushed-prism-3d',
    title: 'Prisme Chrome Brossé 3D',
    subtitle: 'Sculpture géométrique brossée · Profondeur 3D',
    category: 'chrome',
    imageUrl: wpChromeSculpture,
    effect: 'brushed-prism-3d',
    renderer: 'three',
    isBrushedChrome: true,
    chromeTintClass: 'from-cyan-200/25 via-white/25 to-zinc-900/80',
    scrimLight: 'bg-black/22',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:chrome-orbs-3d',
    title: 'Tore & Orbes Chrome 3D',
    subtitle: 'Sculpture artistique liquide sur nuit stellaire',
    category: 'space3d',
    imageUrl: wpChromeSculpture,
    effect: 'chrome-orbs-3d',
    renderer: 'three',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:galaxy-nebula-3d',
    title: 'Galaxie & Nébuleuse 3D',
    subtitle: 'Spirale cosmique animée et profondeur spatiale',
    category: 'space3d',
    imageUrl: wpGalaxyNebula,
    effect: 'galaxy-nebula-3d',
    renderer: 'three',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:butterflies-3d',
    title: 'Papillons Lumineux 3D',
    subtitle: 'Ailes iridescentes et lueurs nocturnes',
    category: 'space3d',
    imageUrl: wpLuminousButterflies,
    effect: 'butterflies-3d',
    renderer: 'three',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/30',
  },
  {
    id: 'anim:rdc-nyiragongo',
    title: 'Virunga & Nyiragongo',
    subtitle: 'Volcan Nyiragongo au crépuscule · Nord-Kivu, RDC',
    category: 'rdc',
    imageUrl: wpRdcNyiragongo,
    effect: 'volcano-mist',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:rdc-congo-river',
    title: 'Fleuve Congo & Rapides',
    subtitle: 'Chutes et forêt équatoriale · RDC',
    category: 'rdc',
    imageUrl: wpRdcCongoRiver,
    effect: 'river-rapids',
    scrimLight: 'bg-white/25',
    scrimDark: 'bg-black/45',
  },
  {
    id: 'anim:rdc-lac-kivu',
    title: 'Lac Kivu à l’Aube',
    subtitle: 'Collines en terrasses et reflets dorés · RDC',
    category: 'rdc',
    imageUrl: wpRdcLacKivu,
    effect: 'lake-ripple',
    scrimLight: 'bg-white/20',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:ocean-sunset',
    title: 'Océan au Crépuscule',
    subtitle: 'Vagues lentes et reflets ambrés',
    category: 'nature',
    imageUrl: wpOceanSunset,
    effect: 'ocean-waves',
    scrimLight: 'bg-white/20',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:waterfall-forest',
    title: 'Cascade Émeraude',
    subtitle: 'Chute d’eau et brume forestière',
    category: 'nature',
    imageUrl: wpWaterfallForest,
    effect: 'waterfall-spray',
    scrimLight: 'bg-white/25',
    scrimDark: 'bg-black/45',
  },
  {
    id: 'anim:forest-sunbeams',
    title: 'Forêt & Rayons d’Aube',
    subtitle: 'Lumière filtrée et brume matinale',
    category: 'nature',
    imageUrl: wpForestSunbeams,
    effect: 'forest-beams',
    scrimLight: 'bg-white/25',
    scrimDark: 'bg-black/45',
  },
  {
    id: 'anim:mountains-sunset',
    title: 'Sommets au Soleil Couchant',
    subtitle: 'Cimes enneigées et nuages d’altitude',
    category: 'nature',
    imageUrl: wpMountainsSunset,
    effect: 'alpine-clouds',
    scrimLight: 'bg-white/20',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:night-city',
    title: 'Métropole Illuminée',
    subtitle: 'Reflets nocturnes sur le fleuve',
    category: 'city',
    imageUrl: wpNightCity,
    effect: 'city-lights',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:starry-sky',
    title: 'Voie Lactée & Lac Alpin',
    subtitle: 'Ciel étoilé et étoiles filantes',
    category: 'sky',
    imageUrl: wpStarrySky,
    effect: 'starfield-meteor',
    scrimLight: 'bg-black/25',
    scrimDark: 'bg-black/40',
  },
  {
    id: 'anim:aurora-horizon',
    title: 'Aurore & Fjord Calme',
    subtitle: 'Voiles lumineux et ambiance relaxante',
    category: 'sky',
    imageUrl: wpAuroraHorizon,
    effect: 'aurora-waves',
    scrimLight: 'bg-black/20',
    scrimDark: 'bg-black/38',
  },
];

export interface RenderProfile {
  renderScale: number;
  targetFps: number;
  particleFactor: number;
  tierLabel: string;
}

export interface GpuCapabilitiesSnapshot {
  hasWebGLRenderingContext: boolean;
  webglSupported: boolean;
  isSoftwareRenderer: boolean;
  gpuTier: 'low' | 'mid' | 'high';
  maxTextureSize: number;
  rendererName: string;
  recommendedMode: 'webgl' | 'css';
}

export interface DeviceCapabilitiesSnapshot {
  tier: 'low' | 'mid' | 'high';
  cores: number;
  memoryGb: number;
  pixelRatio: number;
  reducedMotion: boolean;
  isAndroid: boolean;
  isLowRamAndroid: boolean;
  gpu: GpuCapabilitiesSnapshot;
}

let cachedGpuSnapshot: GpuCapabilitiesSnapshot | null = null;
let cachedDeviceSnapshot: DeviceCapabilitiesSnapshot | null = null;

export function detectGpuCapabilities(): GpuCapabilitiesSnapshot {
  if (cachedGpuSnapshot) return cachedGpuSnapshot;

  const hasWebGLRenderingContext =
    typeof window !== 'undefined' && Boolean(window.WebGLRenderingContext);

  if (!hasWebGLRenderingContext || typeof document === 'undefined') {
    cachedGpuSnapshot = {
      hasWebGLRenderingContext: false,
      webglSupported: false,
      isSoftwareRenderer: false,
      gpuTier: 'low',
      maxTextureSize: 0,
      rendererName: 'Indisponible (CSS optimisé)',
      recommendedMode: 'css',
    };
    return cachedGpuSnapshot;
  }

  let gl: WebGLRenderingContext | null = null;
  try {
    const testCanvas = document.createElement('canvas');
    const ctx =
      (testCanvas.getContext('webgl2', {
        failIfMajorPerformanceCaveat: false,
      }) as WebGLRenderingContext | null) ||
      (testCanvas.getContext('webgl', {
        failIfMajorPerformanceCaveat: false,
      }) as WebGLRenderingContext | null) ||
      (testCanvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    gl = ctx;
  } catch {
    gl = null;
  }

  if (!gl) {
    cachedGpuSnapshot = {
      hasWebGLRenderingContext: true,
      webglSupported: false,
      isSoftwareRenderer: false,
      gpuTier: 'low',
      maxTextureSize: 0,
      rendererName: 'Contexte WebGL bloqué',
      recommendedMode: 'css',
    };
    return cachedGpuSnapshot;
  }

  let rendererName = 'GPU matériel';
  let maxTextureSize = 2048;
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      rendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || rendererName);
    } else {
      rendererName = String(gl.getParameter(gl.RENDERER) || rendererName);
    }
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    if (Number.isFinite(maxTex) && maxTex > 0) maxTextureSize = maxTex;
  } catch {
    // Ignore driver probe errors
  }

  const isSoftwareRenderer =
    /SwiftShader|llvmpipe|Software Rasterizer|Microsoft Basic Render/i.test(rendererName);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const memoryGb =
    typeof navigator !== 'undefined'
      ? (navigator as { deviceMemory?: number }).deviceMemory || 4
      : 4;
  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let gpuTier: 'low' | 'mid' | 'high' = 'mid';
  if (
    isSoftwareRenderer ||
    maxTextureSize < 2048 ||
    cores <= 2 ||
    memoryGb <= 3 ||
    (isAndroid && (memoryGb <= 3 || cores <= 4)) ||
    reducedMotion
  ) {
    gpuTier = 'low';
  } else if (maxTextureSize >= 8192 && cores >= 6 && memoryGb >= 4) {
    gpuTier = 'high';
  }

  // Release temporary probe context cleanly
  try {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Ignore
  }

  cachedGpuSnapshot = {
    hasWebGLRenderingContext: true,
    webglSupported: true,
    isSoftwareRenderer,
    gpuTier,
    maxTextureSize,
    rendererName,
    recommendedMode: gpuTier === 'low' ? 'css' : 'webgl',
  };
  return cachedGpuSnapshot;
}

export function getDeviceCapabilitiesSnapshot(): DeviceCapabilitiesSnapshot {
  if (cachedDeviceSnapshot) return cachedDeviceSnapshot;

  const gpu = detectGpuCapabilities();
  if (typeof navigator === 'undefined') {
    return {
      tier: 'mid',
      cores: 4,
      memoryGb: 4,
      pixelRatio: 1,
      reducedMotion: false,
      isAndroid: false,
      isLowRamAndroid: false,
      gpu,
    };
  }
  const cores = navigator.hardwareConcurrency || 4;
  const memoryGb = (navigator as { deviceMemory?: number }).deviceMemory || 4;
  const pixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isAndroid = /Android/i.test(navigator.userAgent || '');
  const isLowRamAndroid = isAndroid && (memoryGb <= 3 || cores <= 4);

  let tier: 'low' | 'mid' | 'high' = 'mid';
  if (reducedMotion || cores <= 2 || memoryGb <= 2 || isLowRamAndroid || !gpu.webglSupported) {
    tier = 'low';
  } else if (cores >= 6 && memoryGb >= 6 && gpu.gpuTier === 'high') {
    tier = 'high';
  }

  cachedDeviceSnapshot = {
    tier,
    cores,
    memoryGb,
    pixelRatio,
    reducedMotion,
    isAndroid,
    isLowRamAndroid,
    gpu,
  };
  return cachedDeviceSnapshot;
}

export function detectHardwareTier(): 'low' | 'mid' | 'high' {
  return getDeviceCapabilitiesSnapshot().tier;
}

export function resolveRenderProfile(
  mode: WallpaperQualityMode,
  isLowBattery = false,
  throttled = false,
  batteryPriority: BatteryPriorityMode = 'balanced',
  disableHeavyOnBatterySaver = true
): RenderProfile {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const snapshot = getDeviceCapabilitiesSnapshot();
  const tier = snapshot.tier;

  if (
    batteryPriority === 'eco_saver' ||
    (isLowBattery && disableHeavyOnBatterySaver) ||
    mode === 'eco' ||
    (mode === 'auto' && (isLowBattery || tier === 'low'))
  ) {
    return {
      renderScale: Math.min(dpr, snapshot.isLowRamAndroid ? 0.75 : 0.85),
      targetFps: 30,
      particleFactor: 0.3,
      tierLabel:
        batteryPriority === 'eco_saver' || (isLowBattery && disableHeavyOnBatterySaver)
          ? 'CSS Optimisé · Économie d’énergie'
          : 'Éco Android/Batterie · 30 FPS',
    };
  }

  if (throttled || !snapshot.gpu.webglSupported) {
    return {
      renderScale: Math.min(dpr, 1.0),
      targetFps: 45,
      particleFactor: 0.48,
      tierLabel: snapshot.gpu.webglSupported
        ? 'Adaptatif GPU · Fluide'
        : 'Mode CSS Optimisé (Sans WebGL)',
    };
  }

  if (
    batteryPriority === 'high_quality' ||
    mode === 'ultra' ||
    (mode === 'auto' && tier === 'high')
  ) {
    const modestAndroid = snapshot.isAndroid && (snapshot.cores <= 4 || snapshot.memoryGb <= 4);
    return {
      renderScale: Math.min(dpr, modestAndroid ? 1.25 : 2.0),
      targetFps: modestAndroid ? 60 : 120,
      particleFactor: modestAndroid ? 0.65 : 1.0,
      tierLabel: modestAndroid
        ? 'WebGL Haute Qualité Android · 60 FPS'
        : 'WebGL Haute Résolution · Jusqu’à 120 FPS',
    };
  }

  const modestAndroidBalanced =
    snapshot.isAndroid && (snapshot.cores <= 4 || snapshot.memoryGb <= 4);
  return {
    renderScale: Math.min(dpr, modestAndroidBalanced ? 1.15 : 1.5),
    targetFps: modestAndroidBalanced ? 45 : 60,
    particleFactor: modestAndroidBalanced ? 0.5 : 0.7,
    tierLabel: modestAndroidBalanced
      ? 'WebGL Optimisé Android · Fluide'
      : 'WebGL Équilibré HD · 60 FPS',
  };
}

// --- IndexedDB Storage for Personal High-Res Photo & Video Wallpapers ---
const IDB_NAME = 'prunelle_wallpapers_db';
const IDB_STORE = 'media';

export interface CustomWallpaperRecord {
  key: string; // 'global' or conversationId
  mimeType: string;
  fileName: string;
  blob: Blob;
  updatedAt: number;
}

export interface CustomWallpaperSummary {
  key: string;
  mimeType: string;
  fileName: string;
  bytes: number;
  updatedAt: number;
}

function openWallpaperDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomWallpaperMedia(
  key: string,
  file: File
): Promise<CustomWallpaperRecord> {
  const mimeType = file.type || 'image/jpeg';
  // Copy into a standalone Blob so mobile WebViews never invalidate a temporary File handle
  const rawBuffer = await file.arrayBuffer();
  const safeBlob = new Blob([rawBuffer], { type: mimeType });
  const db = await openWallpaperDb();
  const record: CustomWallpaperRecord = {
    key,
    mimeType,
    fileName: file.name,
    blob: safeBlob,
    updatedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve(record);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getCustomWallpaperMedia(
  key: string
): Promise<CustomWallpaperRecord | null> {
  try {
    const db = await openWallpaperDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as CustomWallpaperRecord) || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function listCustomWallpaperRecords(): Promise<CustomWallpaperSummary[]> {
  try {
    const db = await openWallpaperDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CustomWallpaperRecord[]) : [];
        resolve(
          rows.map((r) => ({
            key: r.key,
            mimeType: r.mimeType,
            fileName: r.fileName,
            bytes: r.blob?.size || 0,
            updatedAt: r.updatedAt || 0,
          }))
        );
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function deleteCustomWallpaperMedia(key: string): Promise<void> {
  try {
    const db = await openWallpaperDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore
  }
}

export async function clearAllCustomWallpaperMedia(): Promise<void> {
  try {
    const db = await openWallpaperDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore
  }
}

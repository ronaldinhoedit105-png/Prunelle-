// Hardware-adaptive performance tuning for low-end Android & battery-saver browsers
// plus local conversation read-cursor persistence (zero extra Firestore writes).

import type { WallpaperQualityMode } from './animatedWallpapers';

export interface DevicePerfProfile {
  isLowEndAndroid: boolean;
  isConstrainedDevice: boolean;
  deviceMemoryGb: number | null;
  cpuCores: number;
  saveData: boolean;
  recommendedWallpaperQuality: WallpaperQualityMode;
  recommendedVideoFrameCount: number;
  recommendedVideoFrameWidth: number;
  recommendedAudioBitrate: number;
  recommendedMaxParticleCount: number;
}

export function getDevicePerfProfile(): DevicePerfProfile {
  if (typeof navigator === 'undefined') {
    return {
      isLowEndAndroid: false,
      isConstrainedDevice: false,
      deviceMemoryGb: null,
      cpuCores: 4,
      saveData: false,
      recommendedWallpaperQuality: 'auto',
      recommendedVideoFrameCount: 8,
      recommendedVideoFrameWidth: 560,
      recommendedAudioBitrate: 32_000,
      recommendedMaxParticleCount: 48,
    };
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };

  const ua = (nav.userAgent || '').toLowerCase();
  const isAndroid = ua.includes('android');
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const cpuCores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 4;
  const saveData = Boolean(nav.connection?.saveData);
  const slowNet =
    nav.connection?.effectiveType === '2g' || nav.connection?.effectiveType === 'slow-2g';
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isLowRam = deviceMemoryGb !== null && deviceMemoryGb <= 3;
  const isLowCpu = cpuCores <= 4;
  const isLowEndAndroid = isAndroid && (isLowRam || isLowCpu || saveData);
  const isConstrainedDevice = isLowEndAndroid || isLowRam || saveData || slowNet || reducedMotion;

  return {
    isLowEndAndroid,
    isConstrainedDevice,
    deviceMemoryGb,
    cpuCores,
    saveData,
    recommendedWallpaperQuality: isConstrainedDevice ? 'eco' : 'auto',
    recommendedVideoFrameCount: isConstrainedDevice ? 6 : 10,
    recommendedVideoFrameWidth: isConstrainedDevice ? 420 : 560,
    recommendedAudioBitrate: isConstrainedDevice ? 24_000 : 36_000,
    recommendedMaxParticleCount: isConstrainedDevice ? 18 : 48,
  };
}

const READ_CURSOR_KEY_PREFIX = 'prunelle_conv_read_';

export function getConversationReadMap(uid: string): Record<string, number> {
  if (typeof window === 'undefined' || !uid) return {};
  try {
    const raw = localStorage.getItem(`${READ_CURSOR_KEY_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function markConversationRead(uid: string, conversationId: string, timestampMs?: number): void {
  if (typeof window === 'undefined' || !uid || !conversationId) return;
  try {
    const map = getConversationReadMap(uid);
    const ts = Math.max(Date.now(), timestampMs || 0);
    if ((map[conversationId] || 0) >= ts) return;
    map[conversationId] = ts;

    // Keep map bounded to the 180 most recently opened conversations
    const entries = Object.entries(map);
    if (entries.length > 180) {
      entries.sort((a, b) => b[1] - a[1]);
      const trimmed = Object.fromEntries(entries.slice(0, 180));
      localStorage.setItem(`${READ_CURSOR_KEY_PREFIX}${uid}`, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(`${READ_CURSOR_KEY_PREFIX}${uid}`, JSON.stringify(map));
    }

    window.dispatchEvent(
      new CustomEvent('prunelle:conv-read', { detail: { uid, conversationId, ts } })
    );
  } catch {
    // Ignore storage quota error
  }
}

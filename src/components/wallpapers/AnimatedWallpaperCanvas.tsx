import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ANIMATED_WALLPAPERS, detectGpuCapabilities, getCustomWallpaperMedia, resolveRenderProfile, type AnimationEffectType, type WallpaperQualityMode } from '../../lib/animatedWallpapers';
import { getCachedMediaUrl, peekCachedMediaUrl } from '../../lib/mediaCache';
import { WALLPAPER_PRESETS, useTheme } from '../../contexts/ThemeContext';
import { ErrorBoundary, lazyWithRetry } from '../common/ErrorBoundary';

const ThreeChromeWallpaper = lazyWithRetry(() =>
  import('./ThreeChromeWallpaper').then((m) => ({
    default: m.ThreeChromeWallpaper,
  }))
);

interface AnimatedWallpaperCanvasProps {
  wallpaperId: string;
  qualityMode: WallpaperQualityMode;
  customMediaRevision?: number;
  overrideCustomMedia?: { url: string; mime: string } | null;
  preview?: boolean;
  paused?: boolean;
  className?: string;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  onStatusSample?: (info: {
    paused: boolean;
    throttled: boolean;
    fps: number;
    renderMode?: 'webgl' | 'canvas2d' | 'css';
  }) => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  length?: number;
}

export function AnimatedWallpaperCanvas({
  wallpaperId,
  qualityMode,
  customMediaRevision = 0,
  overrideCustomMedia = null,
  preview = false,
  paused = false,
  className = '',
  onCanvasReady,
  onStatusSample,
}: AnimatedWallpaperCanvasProps) {
  const { batteryPriority, disableHeavyOnBatterySaver } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isVisible, setIsVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [isLowBattery, setIsLowBattery] = useState(false);
  const [saveDataActive, setSaveDataActive] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [throttled, setThrottled] = useState(false);
  const [webglRuntimeFailed, setWebglRuntimeFailed] = useState(false);
  const [customUrl, setCustomUrl] = useState<{ url: string; mime: string } | null>(null);
  const [resolvedAnimUrl, setResolvedAnimUrl] = useState<string>('');
  const [resolvedLegacyUrl, setResolvedLegacyUrl] = useState<string>('');

  const gpuCaps = useMemo(() => {
    const hasWebGL =
      typeof window !== 'undefined' && Boolean(window.WebGLRenderingContext);
    const detected = detectGpuCapabilities();
    return {
      ...detected,
      hasWebGLRenderingContext: hasWebGL,
    };
  }, []);

  const animDef = ANIMATED_WALLPAPERS.find((w) => w.id === wallpaperId);
  const legacyPreset = WALLPAPER_PRESETS.find((w) => w.id === wallpaperId);
  const isCustom = wallpaperId.startsWith('custom:');

  useEffect(() => {
    let active = true;
    const raw = animDef?.imageUrl;
    if (!raw) {
      setResolvedAnimUrl('');
      return;
    }
    setResolvedAnimUrl(peekCachedMediaUrl(raw));
    void getCachedMediaUrl(raw).then((cached) => {
      if (active && cached) setResolvedAnimUrl(cached);
    });
    return () => {
      active = false;
    };
  }, [animDef?.imageUrl]);

  useEffect(() => {
    let active = true;
    const raw = legacyPreset?.imageUrl;
    if (!raw) {
      setResolvedLegacyUrl('');
      return;
    }
    setResolvedLegacyUrl(peekCachedMediaUrl(raw));
    void getCachedMediaUrl(raw).then((cached) => {
      if (active && cached) setResolvedLegacyUrl(cached);
    });
    return () => {
      active = false;
    };
  }, [legacyPreset?.imageUrl]);

  const isPowerSaveActive = isLowBattery || saveDataActive || prefersReducedMotion;
  const heavyAnimationsDisabled =
    batteryPriority === 'eco_saver' ||
    (isPowerSaveActive && disableHeavyOnBatterySaver);

  const gpuAllowsWebGL =
    !webglRuntimeFailed &&
    gpuCaps.hasWebGLRenderingContext &&
    gpuCaps.webglSupported &&
    (batteryPriority === 'high_quality' || gpuCaps.recommendedMode === 'webgl');

  const useThree = Boolean(
    animDef?.renderer === 'three' &&
      !preview &&
      gpuAllowsWebGL &&
      qualityMode !== 'eco' &&
      !heavyAnimationsDisabled &&
      !throttled
  );

  const useCssOptimized = Boolean(
    animDef &&
      !useThree &&
      (animDef.renderer === 'three' ||
        !gpuAllowsWebGL ||
        gpuCaps.gpuTier === 'low' ||
        qualityMode === 'eco' ||
        heavyAnimationsDisabled ||
        throttled)
  );

  // Load personal photo/video from IndexedDB when custom:* is active (unless a staged preview override is active)
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!isCustom) {
      setCustomUrl(null);
      return;
    }

    if (overrideCustomMedia) {
      setCustomUrl(overrideCustomMedia);
      return;
    }

    const storageKey = wallpaperId.replace(/^custom:/, '');
    getCustomWallpaperMedia(storageKey).then((rec) => {
      if (!active) return;
      if (rec?.blob) {
        objectUrl = URL.createObjectURL(rec.blob);
        setCustomUrl({ url: objectUrl, mime: rec.mimeType });
      } else {
        setCustomUrl(null);
      }
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [wallpaperId, isCustom, customMediaRevision, overrideCustomMedia]);

  // Pause immediately when app goes to background
  useEffect(() => {
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Battery, Data Saver & Reduced-Motion awareness for Android & laptops
  useEffect(() => {
    const nav = navigator as {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
        removeEventListener: (ev: string, fn: () => void) => void;
      }>;
      connection?: {
        saveData?: boolean;
        addEventListener?: (ev: string, fn: () => void) => void;
        removeEventListener?: (ev: string, fn: () => void) => void;
      };
    };

    const syncConnection = () => {
      setSaveDataActive(Boolean(nav.connection?.saveData));
    };
    syncConnection();
    nav.connection?.addEventListener?.('change', syncConnection);

    const mq =
      typeof window !== 'undefined'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const syncMotion = () => setPrefersReducedMotion(Boolean(mq?.matches));
    mq?.addEventListener('change', syncMotion);

    let batteryObj:
      | Awaited<ReturnType<NonNullable<typeof nav.getBattery>>>
      | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      setIsLowBattery(!batteryObj.charging && batteryObj.level <= 0.25);
    };
    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) => {
          batteryObj = b;
          syncBattery();
          b.addEventListener('levelchange', syncBattery);
          b.addEventListener('chargingchange', syncBattery);
        })
        .catch(() => {});
    }

    return () => {
      nav.connection?.removeEventListener?.('change', syncConnection);
      mq?.removeEventListener('change', syncMotion);
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  // Pause offscreen animated thumbnails to save CPU/battery
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        setIsVisible(entries[0]?.isIntersecting ?? true);
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pause/resume personal video wallpaper on visibility or power-saver change
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (paused || isDocHidden || !isVisible || heavyAnimationsDisabled) {
      video.pause();
    } else {
      video.play().catch(() => {});
    }
  }, [paused, isDocHidden, isVisible, heavyAnimationsDisabled, customUrl?.url]);

  const onCanvasReadyRef = useRef(onCanvasReady);
  const onStatusSampleRef = useRef(onStatusSample);
  onCanvasReadyRef.current = onCanvasReady;
  onStatusSampleRef.current = onStatusSample;

  const isCanvasPaused = paused || isDocHidden || !isVisible || heavyAnimationsDisabled;
  const isCanvasPausedRef = useRef(isCanvasPaused);
  isCanvasPausedRef.current = isCanvasPaused;
  const resumeCanvasLoopRef = useRef<(() => void) | null>(null);

  // Report status immediately when CSS-optimized lightweight mode is active
  useEffect(() => {
    if (!animDef || useThree || !useCssOptimized) return;
    onCanvasReadyRef.current?.(null);
    onStatusSampleRef.current?.({
      paused: isCanvasPaused,
      throttled: true,
      fps: isCanvasPaused ? 0 : 60,
      renderMode: 'css',
    });
  }, [
    animDef,
    useThree,
    useCssOptimized,
    isCanvasPaused,
  ]);

  // High-FPS Canvas2D atmospheric animation engine (up to 4K & 120 FPS)
  useEffect(() => {
    if (!animDef || useThree || useCssOptimized) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    onCanvasReady?.(canvas);

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let rafId = 0;
    let destroyed = false;
    const profile = resolveRenderProfile(
      qualityMode,
      isLowBattery,
      throttled,
      batteryPriority,
      disableHeavyOnBatterySaver
    );
    const scale = preview ? Math.min(profile.renderScale, 1.0) : profile.renderScale;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    let imgLoaded = false;
    img.onload = () => {
      imgLoaded = true;
    };
    const peeked = peekCachedMediaUrl(animDef.imageUrl);
    img.src = peeked;
    if (peeked === animDef.imageUrl) {
      void getCachedMediaUrl(animDef.imageUrl).then((resolved) => {
        if (!destroyed && resolved && resolved !== img.src && !imgLoaded) {
          img.src = resolved;
        }
      });
    }

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(160, Math.round(rect.width * scale));
      const h = Math.max(120, Math.round(rect.height * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const baseCount = preview ? 26 : Math.round(70 * profile.particleFactor);
    const particles: Particle[] = Array.from({ length: baseCount }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.04,
      vy: 0.02 + Math.random() * 0.08,
      size: 1 + Math.random() * 2.5,
      alpha: 0.25 + Math.random() * 0.65,
      phase: (i * 1.37) % (Math.PI * 2),
      length: 0.02 + Math.random() * 0.06,
    }));

    let meteor = { active: false, x: 0.2, y: 0.1, vx: 0.45, vy: 0.22, life: 0 };
    let lastFrameTime = performance.now();
    let fpsAccumulator = 0;
    let fpsFrames = 0;
    let slowFrames = 0;
    const minFrameMs = 1000 / profile.targetFps;

    const drawEffect = (
      effect: AnimationEffectType,
      w: number,
      h: number,
      t: number,
      dt: number
    ) => {
      // 1. Subtle breathing parallax zoom on the photographic landscape plate
      if (imgLoaded) {
        const zoom = 1.04 + Math.sin(t * 0.22) * 0.018;
        const panX = Math.sin(t * 0.15) * (w * 0.014);
        const panY = Math.cos(t * 0.12) * (h * 0.01);

        const imgAspect = img.width / img.height;
        const canvasAspect = w / h;
        let dw = w * zoom;
        let dh = h * zoom;
        if (canvasAspect > imgAspect) {
          dh = dw / imgAspect;
        } else {
          dw = dh * imgAspect;
        }
        const dx = (w - dw) / 2 + panX;
        const dy = (h - dh) / 2 + panY;

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = preview ? 'medium' : 'high';
        ctx.drawImage(img, dx, dy, dw, dh);
      } else {
        ctx.fillStyle = '#0B0A10';
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Scene-specific real-time physics & lighting layers
      if (
        effect === 'chrome-bust-3d' ||
        effect === 'gold-silver-3d' ||
        effect === 'robot-chrome-3d' ||
        effect === 'brushed-chrome-3d' ||
        effect === 'brushed-titanium-3d' ||
        effect === 'brushed-prism-3d' ||
        effect === 'chrome-orbs-3d'
      ) {
        // Sweeping specular metallic light beam & starfield shimmer
        const sweepX = ((t * 0.28) % 1.6) - 0.3;
        const grad = ctx.createLinearGradient(
          (sweepX - 0.25) * w,
          0,
          (sweepX + 0.25) * w,
          h
        );
        const tint =
          effect === 'gold-silver-3d'
            ? 'rgba(253, 224, 71, 0.24)'
            : effect === 'robot-chrome-3d'
            ? 'rgba(56, 189, 248, 0.22)'
            : 'rgba(255, 255, 255, 0.25)';
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(0.5, tint);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        particles.forEach((p) => {
          const twinkle = 0.25 + 0.75 * Math.abs(Math.sin(t * 2.8 + p.phase));
          ctx.fillStyle = `rgba(248, 250, 255, ${p.alpha * twinkle * 0.85})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * scale * 0.55, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'galaxy-nebula-3d') {
        const pulse = 0.14 + 0.08 * Math.sin(t * 1.4);
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.45);
        grad.addColorStop(0, `rgba(192, 132, 252, ${pulse})`);
        grad.addColorStop(0.55, `rgba(56, 189, 248, ${pulse * 0.6})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        particles.forEach((p, idx) => {
          const angle = t * 0.25 + p.phase;
          const r = (0.1 + ((idx % 12) / 12) * 0.4) * Math.min(w, h);
          const sx = w * 0.5 + Math.cos(angle) * r;
          const sy = h * 0.5 + Math.sin(angle) * r * 0.62;
          ctx.fillStyle = `rgba(240, 248, 255, ${p.alpha * 0.85})`;
          ctx.beginPath();
          ctx.arc(sx, sy, p.size * scale * 0.5, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'butterflies-3d') {
        particles.forEach((p, idx) => {
          const fx = ((p.x + Math.sin(t * 0.7 + p.phase) * 0.08) + 1) % 1;
          const fy = ((p.y - t * 0.03 * (1 + (idx % 3) * 0.3)) % 1 + 1) % 1;
          const flap = 0.45 + 0.55 * Math.abs(Math.sin(t * 7 + p.phase));
          ctx.fillStyle =
            idx % 2 === 0
              ? `rgba(192, 132, 252, ${p.alpha * 0.85})`
              : `rgba(56, 189, 248, ${p.alpha * 0.85})`;
          ctx.beginPath();
          ctx.ellipse(fx * w - 2.5 * scale, fy * h, 3 * scale * flap, 2 * scale, -0.3, 0, Math.PI * 2);
          ctx.ellipse(fx * w + 2.5 * scale, fy * h, 3 * scale * flap, 2 * scale, 0.3, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'volcano-mist') {
        // Crater warm pulse
        const pulse = 0.22 + 0.1 * Math.sin(t * 2.1);
        const grad = ctx.createRadialGradient(w * 0.28, h * 0.42, 4, w * 0.28, h * 0.42, w * 0.28);
        grad.addColorStop(0, `rgba(255, 110, 35, ${pulse})`);
        grad.addColorStop(1, 'rgba(255, 80, 20, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Rising embers & drifting mist
        particles.forEach((p) => {
          p.y -= p.vy * dt * 0.45;
          p.x += Math.sin(t * 1.2 + p.phase) * 0.015 * dt;
          if (p.y < 0.05) {
            p.y = 0.72;
            p.x = 0.15 + Math.random() * 0.35;
          }
          const flicker = 0.4 + 0.6 * Math.abs(Math.sin(t * 4 + p.phase));
          ctx.fillStyle = `rgba(255, 150, 65, ${p.alpha * flicker * 0.8})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * scale * 0.85, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'ocean-waves' || effect === 'lake-ripple') {
        const horizonY = effect === 'ocean-waves' ? 0.46 : 0.48;
        const bands = preview ? 10 : 22;
        for (let i = 0; i < bands; i++) {
          const ratio = i / bands;
          const y = h * (horizonY + ratio * (1 - horizonY));
          const waveX = Math.sin(t * (1.2 + ratio) + i) * w * 0.06;
          const glintAlpha =
            (0.06 + 0.08 * Math.sin(t * 1.8 + i * 0.9)) * (1 - ratio * 0.4);
          ctx.fillStyle =
            effect === 'ocean-waves'
              ? `rgba(255, 214, 150, ${glintAlpha})`
              : `rgba(255, 228, 185, ${glintAlpha})`;
          const segW = w * (0.18 + (i % 3) * 0.12);
          const cx = w * 0.52 + waveX - segW / 2;
          ctx.fillRect(cx, y, segW, Math.max(1.5, 2.5 * scale));
        }
      } else if (effect === 'waterfall-spray' || effect === 'river-rapids') {
        particles.forEach((p) => {
          if (effect === 'waterfall-spray') {
            p.y += p.vy * dt * 1.5;
            p.x += Math.sin(t + p.phase) * 0.01 * dt;
            if (p.y > 0.85) {
              p.y = 0.08 + Math.random() * 0.2;
              p.x = 0.24 + Math.random() * 0.22;
            }
          } else {
            p.x += p.vy * dt * 0.7;
            p.y += Math.sin(t * 2 + p.phase) * 0.018 * dt;
            if (p.x > 0.98) {
              p.x = 0.2 + Math.random() * 0.3;
              p.y = 0.5 + Math.random() * 0.45;
            }
          }
          ctx.strokeStyle = `rgba(235, 248, 255, ${p.alpha * 0.35})`;
          ctx.lineWidth = Math.max(1, 1.3 * scale);
          ctx.beginPath();
          ctx.moveTo(p.x * w, p.y * h);
          ctx.lineTo(
            p.x * w + (effect === 'river-rapids' ? 14 * scale : 0),
            p.y * h + (effect === 'waterfall-spray' ? 16 * scale : 4 * scale)
          );
          ctx.stroke();
        });
      } else if (effect === 'forest-beams') {
        // Volumetric diagonal sunbeams
        for (let i = 0; i < 4; i++) {
          const sway = Math.sin(t * 0.35 + i * 1.4) * w * 0.03;
          const beamAlpha = 0.05 + 0.03 * Math.sin(t * 0.6 + i);
          const grad = ctx.createLinearGradient(w * 0.55, 0, w * (0.2 + i * 0.18) + sway, h);
          grad.addColorStop(0, `rgba(255, 232, 175, ${beamAlpha})`);
          grad.addColorStop(1, 'rgba(255, 232, 175, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(w * (0.45 + i * 0.06), 0);
          ctx.lineTo(w * (0.52 + i * 0.06), 0);
          ctx.lineTo(w * (0.28 + i * 0.18) + sway, h);
          ctx.lineTo(w * (0.12 + i * 0.18) + sway, h);
          ctx.closePath();
          ctx.fill();
        }
        // Floating golden pollen motes
        particles.forEach((p) => {
          p.y -= p.vy * dt * 0.18;
          p.x += Math.sin(t * 0.7 + p.phase) * 0.02 * dt;
          if (p.y < 0) p.y = 1;
          ctx.fillStyle = `rgba(255, 240, 190, ${p.alpha * 0.55})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * scale * 0.75, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'alpine-clouds') {
        for (let i = 0; i < 5; i++) {
          const cx = ((t * 0.015 + i * 0.23) % 1.3) - 0.15;
          const cy = 0.18 + (i % 3) * 0.1;
          const grad = ctx.createRadialGradient(
            cx * w,
            cy * h,
            10,
            cx * w,
            cy * h,
            w * 0.25
          );
          grad.addColorStop(0, 'rgba(255, 224, 212, 0.09)');
          grad.addColorStop(1, 'rgba(255, 224, 212, 0)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h * 0.65);
        }
      } else if (effect === 'city-lights') {
        particles.forEach((p) => {
          const yPos = 0.35 + (p.y * 0.58);
          const twinkle = 0.3 + 0.7 * Math.abs(Math.sin(t * 2.2 + p.phase));
          ctx.fillStyle = `rgba(255, 220, 145, ${p.alpha * twinkle * 0.6})`;
          ctx.beginPath();
          ctx.arc(p.x * w, yPos * h, p.size * scale * 0.7, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (effect === 'starfield-meteor') {
        particles.forEach((p) => {
          if (p.y > 0.65) p.y = p.y * 0.62;
          const twinkle = 0.35 + 0.65 * Math.sin(t * 2.6 + p.phase);
          ctx.fillStyle = `rgba(245, 248, 255, ${Math.max(0.1, p.alpha * twinkle)})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * scale * 0.55, 0, Math.PI * 2);
          ctx.fill();
        });
        if (!meteor.active && Math.random() < 0.008) {
          meteor = {
            active: true,
            x: 0.15 + Math.random() * 0.5,
            y: 0.08 + Math.random() * 0.2,
            vx: 0.55,
            vy: 0.24,
            life: 1,
          };
        }
        if (meteor.active) {
          meteor.x += meteor.vx * dt;
          meteor.y += meteor.vy * dt;
          meteor.life -= dt * 1.4;
          if (meteor.life <= 0) {
            meteor.active = false;
          } else {
            ctx.strokeStyle = `rgba(255, 255, 255, ${meteor.life * 0.85})`;
            ctx.lineWidth = 1.6 * scale;
            ctx.beginPath();
            ctx.moveTo(meteor.x * w, meteor.y * h);
            ctx.lineTo((meteor.x - 0.06) * w, (meteor.y - 0.026) * h);
            ctx.stroke();
          }
        }
      } else if (effect === 'aurora-waves') {
        for (let band = 0; band < 3; band++) {
          const grad = ctx.createLinearGradient(0, h * 0.12, 0, h * 0.55);
          grad.addColorStop(0, 'rgba(72, 236, 175, 0)');
          grad.addColorStop(
            0.5,
            band % 2 === 0
              ? `rgba(82, 232, 178, ${0.11 + 0.04 * Math.sin(t + band)})`
              : `rgba(176, 128, 240, ${0.09 + 0.04 * Math.cos(t + band)})`
          );
          grad.addColorStop(1, 'rgba(72, 236, 175, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, h * 0.52);
          for (let x = 0; x <= 10; x++) {
            const px = (x / 10) * w;
            const py =
              h * (0.28 + band * 0.04) +
              Math.sin(t * 0.7 + x * 0.7 + band) * h * 0.055;
            ctx.lineTo(px, py);
          }
          ctx.lineTo(w, h * 0.55);
          ctx.closePath();
          ctx.fill();
        }
      }
    };

    const tick = (now: number) => {
      if (destroyed) return;
      if (isCanvasPausedRef.current) {
        onStatusSampleRef.current?.({ paused: true, throttled, fps: 0, renderMode: 'canvas2d' });
        rafId = 0;
        return;
      }

      rafId = requestAnimationFrame(tick);

      const elapsed = now - lastFrameTime;
      if (elapsed < minFrameMs * 0.9) return;

      // Auto-throttle on low-end Android devices if frame time consistently lags
      if (qualityMode === 'auto' && !throttled) {
        if (elapsed > 38) {
          slowFrames += 1;
          if (slowFrames > 18) setThrottled(true);
        } else {
          slowFrames = Math.max(0, slowFrames - 1);
        }
      }

      lastFrameTime = now;
      const dt = Math.min(0.05, elapsed / 1000);
      drawEffect(animDef.effect, canvas.width, canvas.height, now / 1000, dt);

      fpsAccumulator += elapsed;
      fpsFrames += 1;
      if (fpsAccumulator >= 800) {
        const currentFps = Math.round((fpsFrames * 1000) / fpsAccumulator);
        onStatusSampleRef.current?.({
          paused: false,
          throttled,
          fps: currentFps,
          renderMode: 'canvas2d',
        });
        fpsAccumulator = 0;
        fpsFrames = 0;
      }
    };

    const startOrResumeCanvas = () => {
      if (destroyed) return;
      if (isCanvasPausedRef.current) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        onStatusSampleRef.current?.({ paused: true, throttled, fps: 0, renderMode: 'canvas2d' });
        return;
      }
      if (!rafId) {
        lastFrameTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    resumeCanvasLoopRef.current = startOrResumeCanvas;
    // Draw initial crisp frame immediately so wallpaper is never blank even when paused
    drawEffect(animDef.effect, canvas.width, canvas.height, performance.now() / 1000, 0.016);
    startOrResumeCanvas();

    return () => {
      destroyed = true;
      resumeCanvasLoopRef.current = null;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      onCanvasReady?.(null);
    };
  }, [
    animDef,
    useThree,
    useCssOptimized,
    qualityMode,
    batteryPriority,
    disableHeavyOnBatterySaver,
    isLowBattery,
    throttled,
    preview,
  ]);

  useEffect(() => {
    resumeCanvasLoopRef.current?.();
  }, [isCanvasPaused]);

  // 1. Custom personal photo or video wallpaper
  if (isCustom && customUrl) {
    const isVideo = customUrl.mime.startsWith('video/');
    return (
      <div
        ref={containerRef}
        className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}
      >
        {isVideo ? (
          <video
            ref={videoRef}
            src={customUrl.url}
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            className="w-full h-full object-cover"
          />
        ) : (
          <img
            src={customUrl.url}
            alt="Fond d'écran personnel"
            className="w-full h-full object-cover scale-[1.03] transition-transform duration-[12000ms] ease-in-out"
          />
        )}
        <div className="absolute inset-0 bg-white/15 dark:bg-black/40" />
      </div>
    );
  }

  const resolvedScrimClass =
    animDef?.scrimLight === 'bg-white/25'
      ? 'bg-white/25 dark:bg-black/45'
      : animDef?.scrimLight === 'bg-white/20'
      ? 'bg-white/20 dark:bg-black/40'
      : 'bg-black/25 dark:bg-black/35';

  // 2. High-resolution WebGL 3D Chrome / Futuristic / Space Wallpaper (lazy chunked!)
  if (animDef && useThree) {
    const fallbackSrc = resolvedAnimUrl || animDef.imageUrl;
    return (
      <div
        ref={containerRef}
        className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}
      >
        <ErrorBoundary
          compact
          fallback={
            <div
              className="absolute inset-0 bg-cover bg-center opacity-70 scale-105"
              style={{ backgroundImage: `url(${fallbackSrc})` }}
            />
          }
        >
          <Suspense
            fallback={
              <div
                className="absolute inset-0 bg-cover bg-center opacity-70 scale-105"
                style={{ backgroundImage: `url(${fallbackSrc})` }}
              />
            }
          >
            <ThreeChromeWallpaper
              effect={animDef.effect}
              fallbackImageUrl={fallbackSrc}
              qualityMode={
                batteryPriority === 'high_quality' ? 'ultra' : qualityMode
              }
              isDocHidden={isDocHidden}
              isVisible={isVisible}
              paused={paused}
              isLowBattery={isLowBattery || saveDataActive}
              onCanvasReady={onCanvasReady}
              onWebGLFallback={() => setWebglRuntimeFailed(true)}
              onStatusSample={onStatusSample}
            />
          </Suspense>
        </ErrorBoundary>
        <div className={`absolute inset-0 ${resolvedScrimClass}`} />
      </div>
    );
  }

  // 3. CSS-Optimized lightweight fallback for less powerful GPUs, previews & power-saving mode
  if (animDef && useCssOptimized) {
    const isPausedCss = isCanvasPaused;
    const bgSrc = resolvedAnimUrl || peekCachedMediaUrl(animDef.imageUrl);
    return (
      <div
        ref={containerRef}
        className={`absolute inset-0 overflow-hidden pointer-events-none bg-[#07060B] ${
          isPausedCss ? 'prunelle-motion-paused' : ''
        } ${className}`}
      >
        <div
          className="absolute inset-0 bg-cover bg-center opacity-70 scale-105"
          style={{ backgroundImage: `url(${bgSrc})` }}
        />
        {animDef.isBrushedChrome || animDef.category === 'chrome' ? (
          <>
            <div className="absolute inset-0 prunelle-chrome-3d-plane prunelle-effect-chrome opacity-45 mix-blend-screen" />
            <div className="absolute inset-0 prunelle-brushed-metal-grain opacity-65" />
            {animDef.chromeTintClass && (
              <div
                className={`absolute inset-0 bg-gradient-to-br ${animDef.chromeTintClass}`}
              />
            )}
          </>
        ) : (
          <div className="absolute inset-0 prunelle-effect-aurora opacity-20 mix-blend-soft-light" />
        )}
        <div className={`absolute inset-0 ${resolvedScrimClass}`} />
      </div>
    );
  }

  // 4. Built-in Canvas2D atmospheric animated wallpaper
  if (animDef) {
    return (
      <div
        ref={containerRef}
        className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
        <div className={`absolute inset-0 ${resolvedScrimClass}`} />
      </div>
    );
  }

  // 5. Default / Legacy static architectural texture fallback
  const preset = legacyPreset || WALLPAPER_PRESETS[0];
  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 overflow-hidden pointer-events-none ${preset.lightClass} ${preset.darkClass} ${className}`}
    >
      {preset.imageUrl && (
        <div
          className="absolute inset-0 opacity-25 dark:opacity-20 bg-cover bg-center"
          style={{ backgroundImage: `url(${resolvedLegacyUrl || peekCachedMediaUrl(preset.imageUrl)})` }}
        />
      )}
    </div>
  );
}

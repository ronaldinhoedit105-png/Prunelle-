import React, { useEffect, useRef, useState } from 'react';
import { COVER_PRESETS } from '../../lib/profileEffects';
import { getCachedMediaUrl, isCacheableRemoteUrl, peekCachedMediaUrl } from '../../lib/mediaCache';

interface ProfileCoverProps {
  coverUrl?: string | null;
  coverPreset?: string;
  accentColor?: string;
  animated?: boolean;
  className?: string;
}

export function ProfileCover({
  coverUrl,
  coverPreset = 'none',
  accentColor,
  animated = true,
  className = '',
}: ProfileCoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isVisible, setIsVisible] = useState(true);
  const [mediaError, setMediaError] = useState(false);
  const [isDocHidden, setIsDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );

  const preset = COVER_PRESETS.find((p) => p.id === coverPreset) || COVER_PRESETS[0];
  const isVideoCover = Boolean(
    coverUrl && (coverUrl.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(coverUrl))
  );

  useEffect(() => {
    setMediaError(false);
    if (isCacheableRemoteUrl(coverUrl || undefined)) {
      void getCachedMediaUrl(coverUrl || undefined);
    }
  }, [coverUrl]);

  useEffect(() => {
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (!containerRef.current || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => setIsVisible(entries[0]?.isIntersecting ?? true),
      { threshold: 0.05 }
    );
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideoCover) return;
    if (!animated || isDocHidden || !isVisible) {
      v.pause();
    } else {
      v.play().catch(() => {});
    }
  }, [animated, isDocHidden, isVisible, isVideoCover, coverUrl]);

  useEffect(() => {
    if (coverUrl || !animated) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let destroyed = false;
    const nodes = Array.from({ length: 18 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 1.5 + (i % 4) * 0.9,
      phase: i * 1.1,
      speed: 0.35 + (i % 5) * 0.12,
    }));

    const resize = () => {
      const rect = container.getBoundingClientRect();
      canvas.width = Math.max(120, Math.round(rect.width));
      canvas.height = Math.max(60, Math.round(rect.height));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let last = 0;
    const tick = (now: number) => {
      if (destroyed) return;
      rafId = requestAnimationFrame(tick);
      if (isDocHidden || !isVisible || now - last < 33) return;
      last = now;
      const t = now / 1000;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Soft sweeping metallic shimmer wave
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5 + Math.sin(t * 0.5) * 0.25, 'rgba(255,255,255,0.14)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      nodes.forEach((n) => {
        const px = ((n.x + t * 0.02 * n.speed) % 1) * w;
        const py = (n.y + Math.sin(t * n.speed + n.phase) * 0.08) * h;
        const alpha = 0.25 + 0.55 * Math.abs(Math.sin(t * 1.6 + n.phase));
        ctx.fillStyle = preset.particleColor.replace(/[\d.]+\)$/, `${alpha.toFixed(2)})`);
        ctx.beginPath();
        ctx.arc(px, py, n.r, 0, Math.PI * 2);
        ctx.fill();
      });
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [coverUrl, coverPreset, animated, isDocHidden, isVisible, preset.particleColor]);

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden ${className}`}
      style={{
        background:
          accentColor && coverPreset === 'none'
            ? `linear-gradient(135deg, #18131D 0%, ${accentColor} 100%)`
            : preset.gradientCss,
      }}
    >
      {coverUrl && !mediaError ? (
        isVideoCover ? (
          <video
            ref={videoRef}
            src={peekCachedMediaUrl(coverUrl)}
            autoPlay={animated}
            loop
            muted
            playsInline
            preload="metadata"
            onError={() => setMediaError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <img
            src={peekCachedMediaUrl(coverUrl)}
            alt="Couverture de profil"
            loading="lazy"
            onError={() => setMediaError(true)}
            className="w-full h-full object-cover"
          />
        )
      ) : (
        animated && <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent pointer-events-none" />
    </div>
  );
}

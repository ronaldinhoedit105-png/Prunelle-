import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  getBuiltinAnimatedEmoji,
  type BuiltinAnimatedEmoji,
} from '../../lib/animatedEmojis';
import type { AnimatedEmojiItem } from '../../types/prunelle';
import { LottieSticker } from './LottieSticker';

const fetchedCustomCache = new Map<string, AnimatedEmojiItem | null>();

interface AnimatedEmojiRendererProps {
  token?: string; // e.g. 'anim:heart_pulse' or 'custom:ae_123'
  format?: 'lottie' | 'sprite';
  payload?: string; // JSON string / URL for Lottie or image URL for Sprite
  lottieObject?: Record<string, unknown>;
  cols?: number;
  rows?: number;
  fps?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  customMap?: Record<string, AnimatedEmojiItem>;
  label?: string;
}

const SIZE_PX: Record<NonNullable<AnimatedEmojiRendererProps['size']>, number> = {
  xs: 20,
  sm: 28,
  md: 44,
  lg: 84,
};

function SpriteSheetCanvas({
  src,
  cols,
  rows,
  fps,
  px,
}: {
  src: string;
  cols: number;
  rows: number;
  fps: number;
  px: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !src) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = px * dpr;
    canvas.height = px * dpr;

    let stopped = false;
    let isIntersecting = true;
    let frameIndex = 0;
    let rafId = 0;
    let lastTime = 0;
    const totalFrames = Math.max(1, cols * rows);
    const frameInterval = 1000 / Math.max(1, Math.min(60, fps));
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]) isIntersecting = entries[0].isIntersecting;
        },
        { threshold: 0.05 }
      );
      observer.observe(canvas);
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (stopped) return;
      const cellW = img.width / Math.max(1, cols);
      const cellH = img.height / Math.max(1, rows);

      const drawCurrent = () => {
        const col = frameIndex % Math.max(1, cols);
        const row = Math.floor(frameIndex / Math.max(1, cols)) % Math.max(1, rows);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(
          img,
          col * cellW,
          row * cellH,
          cellW,
          cellH,
          0,
          0,
          canvas.width,
          canvas.height
        );
      };

      drawCurrent();
      if (reduceMotion || totalFrames <= 1) return;

      const tick = (now: number) => {
        if (stopped) return;
        if (document.visibilityState === 'visible' && isIntersecting) {
          if (now - lastTime >= frameInterval) {
            lastTime = now;
            frameIndex = (frameIndex + 1) % totalFrames;
            drawCurrent();
          }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };
    img.src = src;

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [src, cols, rows, fps, px]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: px, height: px }}
      className="block shrink-0 pointer-events-none"
    />
  );
}

export const AnimatedEmojiRenderer = React.memo(function AnimatedEmojiRenderer({
  token,
  format,
  payload,
  lottieObject,
  cols = 1,
  rows = 1,
  fps = 12,
  size = 'md',
  customMap,
  label,
}: AnimatedEmojiRendererProps) {
  const px = SIZE_PX[size];
  const [remoteItem, setRemoteItem] = useState<AnimatedEmojiItem | null>(null);

  const builtin: BuiltinAnimatedEmoji | undefined = useMemo(
    () => (token ? getBuiltinAnimatedEmoji(token) : undefined),
    [token]
  );

  const customId = token?.startsWith('custom:') ? token.slice('custom:'.length) : null;
  const customFromMap = customId ? customMap?.[customId] : undefined;

  useEffect(() => {
    if (!customId || customFromMap) return;
    if (fetchedCustomCache.has(customId)) {
      setRemoteItem(fetchedCustomCache.get(customId) || null);
      return;
    }
    let cancelled = false;
    getDoc(doc(db, 'animatedEmojis', customId))
      .then((snap) => {
        if (cancelled) return;
        const item = snap.exists() ? (snap.data() as AnimatedEmojiItem) : null;
        fetchedCustomCache.set(customId, item);
        setRemoteItem(item);
      })
      .catch(() => {
        if (!cancelled) setRemoteItem(null);
      });
    return () => {
      cancelled = true;
    };
  }, [customId, customFromMap]);

  const resolvedCustom = customFromMap || remoteItem;

  // Priority 1: Direct Lottie object prop
  if (lottieObject) {
    return (
      <span className="inline-flex items-center justify-center" title={label}>
        <LottieSticker animationData={lottieObject} size={px} label={label} />
      </span>
    );
  }

  // Priority 2: Built-in token
  if (builtin) {
    if (builtin.format === 'lottie' && builtin.lottieData) {
      return (
        <span className="inline-flex items-center justify-center" title={builtin.name}>
          <LottieSticker
            animationData={builtin.lottieData}
            size={px}
            label={builtin.name}
            fallback={<span style={{ fontSize: px * 0.78 }}>{builtin.fallbackEmoji}</span>}
          />
        </span>
      );
    }
    const spriteSrc = builtin.buildSpriteSheet?.() || '';
    if (spriteSrc) {
      return (
        <span className="inline-flex items-center justify-center" title={builtin.name}>
          <SpriteSheetCanvas
            src={spriteSrc}
            cols={builtin.cols || 8}
            rows={builtin.rows || 1}
            fps={builtin.fps || 12}
            px={px}
          />
        </span>
      );
    }
    return <span style={{ fontSize: px * 0.8 }}>{builtin.fallbackEmoji}</span>;
  }

  // Priority 3: Resolved custom item from Firestore
  if (resolvedCustom) {
    if (resolvedCustom.format === 'lottie') {
      return (
        <span className="inline-flex items-center justify-center" title={resolvedCustom.name}>
          <LottieSticker src={resolvedCustom.payload} size={px} label={resolvedCustom.name} />
        </span>
      );
    }
    return (
      <span className="inline-flex items-center justify-center" title={resolvedCustom.name}>
        <SpriteSheetCanvas
          src={resolvedCustom.payload}
          cols={resolvedCustom.cols || 4}
          rows={resolvedCustom.rows || 1}
          fps={resolvedCustom.fps || 12}
          px={px}
        />
      </span>
    );
  }

  // Priority 4: Direct format + payload props (inline message payload)
  if (format === 'lottie' && payload) {
    return (
      <span className="inline-flex items-center justify-center" title={label}>
        <LottieSticker src={payload} size={px} label={label} />
      </span>
    );
  }

  if (format === 'sprite' && payload) {
    return (
      <span className="inline-flex items-center justify-center" title={label}>
        <SpriteSheetCanvas src={payload} cols={cols} rows={rows} fps={fps} px={px} />
      </span>
    );
  }

  return <span className="text-xs">✨</span>;
});

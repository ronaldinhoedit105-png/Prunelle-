import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';

type LottieModule = typeof import('lottie-web').default;
let lottieLibPromise: Promise<LottieModule> | null = null;
function loadLottieLib(): Promise<LottieModule> {
  if (!lottieLibPromise) {
    lottieLibPromise = import('lottie-web').then((m) => m.default || (m as unknown as LottieModule));
  }
  return lottieLibPromise;
}

const lottieJsonCache = new Map<string, Record<string, unknown>>();
const inFlightLottieFetches = new Map<string, Promise<Record<string, unknown> | null>>();

function isValidLottieJson(obj: unknown): obj is Record<string, unknown> {
  return Boolean(
    obj &&
      typeof obj === 'object' &&
      Array.isArray((obj as { layers?: unknown }).layers)
  );
}

async function resolveLottieFromSrc(src: string): Promise<Record<string, unknown> | null> {
  const trimmed = src.trim();
  if (!trimmed) return null;

  const cached = lottieJsonCache.get(trimmed);
  if (cached) return cached;

  // Inline JSON string
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isValidLottieJson(parsed)) {
        if (lottieJsonCache.size > 90) {
          const first = lottieJsonCache.keys().next().value;
          if (first) lottieJsonCache.delete(first);
        }
        lottieJsonCache.set(trimmed, parsed);
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }

  // Data URL JSON (base64 or utf8)
  if (trimmed.startsWith('data:application/json')) {
    try {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx !== -1) {
        const meta = trimmed.slice(0, commaIdx);
        const body = trimmed.slice(commaIdx + 1);
        const rawJson = meta.includes(';base64') ? atob(body) : decodeURIComponent(body);
        const parsed = JSON.parse(rawJson);
        if (isValidLottieJson(parsed)) {
          if (lottieJsonCache.size > 90) {
            const first = lottieJsonCache.keys().next().value;
            if (first) lottieJsonCache.delete(first);
          }
          lottieJsonCache.set(trimmed, parsed);
          return parsed;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  // Remote or local URL
  const pending = inFlightLottieFetches.get(trimmed);
  if (pending) return pending;

  const task = (async (): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetch(trimmed);
      if (!res.ok) return null;
      const parsed = await res.json();
      if (isValidLottieJson(parsed)) {
        if (lottieJsonCache.size > 90) {
          const first = lottieJsonCache.keys().next().value;
          if (first) lottieJsonCache.delete(first);
        }
        lottieJsonCache.set(trimmed, parsed);
        return parsed;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightLottieFetches.delete(trimmed);
    }
  })();

  inFlightLottieFetches.set(trimmed, task);
  return task;
}

export interface LottieStickerProps {
  animationData?: Record<string, unknown>;
  src?: string;
  size?: number;
  loop?: boolean;
  autoplay?: boolean;
  playOnHover?: boolean;
  renderer?: 'svg' | 'canvas';
  label?: string;
  className?: string;
  fallback?: React.ReactNode;
}

export const LottieSticker = React.memo(
  function LottieSticker({
    animationData,
    src,
    size = 48,
    loop = true,
    autoplay = true,
    playOnHover = false,
    renderer = 'svg',
    label,
    className = '',
    fallback = <span className="text-xs">✨</span>,
  }: LottieStickerProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const animRef = useRef<AnimationItem | null>(null);
    const isVisibleRef = useRef(true);
    const [resolvedJson, setResolvedJson] = useState<Record<string, unknown> | null>(() => {
      if (animationData && isValidLottieJson(animationData)) return animationData;
      if (src) {
        const cached = lottieJsonCache.get(src.trim());
        if (cached) return cached;
        if (src.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(src.trim());
            if (isValidLottieJson(parsed)) {
              lottieJsonCache.set(src.trim(), parsed);
              return parsed;
            }
          } catch {
            return null;
          }
        }
      }
      return null;
    });
    const [loadFailed, setLoadFailed] = useState(false);

    const stableData = useMemo(() => {
      if (animationData && isValidLottieJson(animationData)) return animationData;
      return resolvedJson;
    }, [animationData, resolvedJson]);

    useEffect(() => {
      if (animationData && isValidLottieJson(animationData)) {
        setLoadFailed(false);
        return;
      }
      if (!src) {
        setLoadFailed(true);
        return;
      }
      const trimmed = src.trim();
      const cached = lottieJsonCache.get(trimmed);
      if (cached) {
        setResolvedJson(cached);
        setLoadFailed(false);
        return;
      }

      let cancelled = false;
      resolveLottieFromSrc(trimmed).then((json) => {
        if (cancelled) return;
        if (json) {
          setResolvedJson(json);
          setLoadFailed(false);
        } else {
          setLoadFailed(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }, [animationData, src]);

    useEffect(() => {
      const el = containerRef.current;
      if (!el || !stableData) return;

      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const shouldAutoplay = autoplay && !reduceMotion && !playOnHover;

      let disposed = false;
      let anim: AnimationItem | null = null;
      let observer: IntersectionObserver | null = null;

      const syncPlayback = () => {
        if (!animRef.current) return;
        if (
          document.visibilityState === 'hidden' ||
          !isVisibleRef.current ||
          reduceMotion ||
          playOnHover
        ) {
          animRef.current.pause();
        } else if (autoplay) {
          animRef.current.play();
        }
      };

      void loadLottieLib()
        .then((lottie) => {
          if (disposed || !containerRef.current) return;
          try {
            // Clone shallowly so lottie-web internal mutations never corrupt cached objects
            const cloned = JSON.parse(JSON.stringify(stableData)) as Record<string, unknown>;
            anim = lottie.loadAnimation({
              container: el,
              renderer,
              loop: loop && !reduceMotion,
              autoplay: shouldAutoplay,
              animationData: cloned,
              rendererSettings: {
                preserveAspectRatio: 'xMidYMid meet',
                progressiveLoad: true,
              },
            });
            animRef.current = anim;
            syncPlayback();

            if (typeof IntersectionObserver !== 'undefined') {
              observer = new IntersectionObserver(
                (entries) => {
                  const entry = entries[0];
                  if (!entry) return;
                  isVisibleRef.current = entry.isIntersecting;
                  syncPlayback();
                },
                { threshold: 0.05 }
              );
              observer.observe(el);
            }
            document.addEventListener('visibilitychange', syncPlayback);
          } catch {
            if (!disposed) setLoadFailed(true);
          }
        })
        .catch(() => {
          if (!disposed) setLoadFailed(true);
        });

      return () => {
        disposed = true;
        document.removeEventListener('visibilitychange', syncPlayback);
        observer?.disconnect();
        anim?.destroy();
        animRef.current = null;
      };
    }, [stableData, loop, autoplay, playOnHover, renderer]);

    if (loadFailed || (!stableData && !src)) {
      return (
        <span
          className={`inline-flex items-center justify-center shrink-0 ${className}`}
          style={{ width: size, height: size }}
          title={label}
        >
          {fallback}
        </span>
      );
    }

    return (
      <div
        ref={containerRef}
        title={label}
        aria-label={label}
        role={label ? 'img' : undefined}
        onMouseEnter={() => {
          if (playOnHover && animRef.current) animRef.current.play();
        }}
        onMouseLeave={() => {
          if (playOnHover && animRef.current) animRef.current.pause();
        }}
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      />
    );
  },
  (prev, next) =>
    prev.animationData === next.animationData &&
    prev.src === next.src &&
    prev.size === next.size &&
    prev.loop === next.loop &&
    prev.autoplay === next.autoplay &&
    prev.playOnHover === next.playOnHover &&
    prev.renderer === next.renderer &&
    prev.label === next.label &&
    prev.className === next.className
);

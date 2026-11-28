import React, { useEffect, useMemo, useState } from 'react';
import { Cake, Play, Shuffle, Sparkles, X } from 'lucide-react';
import type { BirthdayAnimationStyle, UserPublicProfile } from '../../types/prunelle';
import {
  BIRTHDAY_ANIMATION_STYLES,
  BirthdayAnimationCanvas,
} from './BirthdayAnimationCanvas';

interface BirthdayCelebrationProps {
  currentProfile: UserPublicProfile;
  initialStyleSeed?: string;
}

function getTodayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickNextUnseenAnimation(
  uid: string,
  todayYmd: string,
  seedOffset = 0,
  excludeId?: BirthdayAnimationStyle
): BirthdayAnimationStyle {
  const storageKey = `prunelle_bday_anims_${uid}_${todayYmd}`;
  let seenIds: BirthdayAnimationStyle[] = [];
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          seenIds = parsed.filter((id): id is BirthdayAnimationStyle =>
            BIRTHDAY_ANIMATION_STYLES.some((s) => s.id === id)
          );
        }
      }
    } catch {
      seenIds = [];
    }
  }

  let available = BIRTHDAY_ANIMATION_STYLES.filter(
    (s) => !seenIds.includes(s.id) && s.id !== excludeId
  );

  // If all 10 styles have already been viewed today, start a fresh cycle cleanly
  if (available.length === 0) {
    seenIds = excludeId ? [excludeId] : [];
    available = BIRTHDAY_ANIMATION_STYLES.filter((s) => s.id !== excludeId);
  }

  const hashIdx =
    (hashString(`${uid}:${todayYmd}:${seedOffset}`) + seenIds.length) %
    available.length;
  const chosen = available[hashIdx]?.id || BIRTHDAY_ANIMATION_STYLES[0].id;

  if (typeof window !== 'undefined') {
    try {
      const nextSeen = Array.from(new Set([...seenIds, chosen]));
      window.localStorage.setItem(storageKey, JSON.stringify(nextSeen));
    } catch {
      // Ignore quota errors
    }
  }

  return chosen;
}

export function BirthdayCelebration({
  currentProfile,
  initialStyleSeed = '',
}: BirthdayCelebrationProps) {
  const todayYmd = useMemo(() => getTodayYmd(), []);
  const firstName = useMemo(() => {
    const raw = (currentProfile.displayName || 'Ami').trim();
    return raw.split(/\s+/)[0] || raw;
  }, [currentProfile.displayName]);

  const [activeStyle, setActiveStyle] = useState<BirthdayAnimationStyle>(() =>
    pickNextUnseenAnimation(
      currentProfile.uid,
      todayYmd,
      hashString(initialStyleSeed || currentProfile.handle || currentProfile.uid)
    )
  );
  const [stageOpen, setStageOpen] = useState(true);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);

  // Automatically settle full overlay after 9 seconds while leaving the gentle festive banner accessible
  useEffect(() => {
    if (!stageOpen) return;
    const timer = window.setTimeout(() => {
      setStageOpen(false);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [stageOpen, activeStyle, replayNonce]);

  const currentMeta =
    BIRTHDAY_ANIMATION_STYLES.find((s) => s.id === activeStyle) ||
    BIRTHDAY_ANIMATION_STYLES[0];

  const handleNextAnimation = () => {
    const next = pickNextUnseenAnimation(
      currentProfile.uid,
      todayYmd,
      replayNonce + 1,
      activeStyle
    );
    setActiveStyle(next);
    setStageOpen(true);
    setReplayNonce((n) => n + 1);
  };

  const handleReplay = () => {
    setStageOpen(true);
    setReplayNonce((n) => n + 1);
  };

  return (
    <>
      {/* Fullscreen lightweight Canvas animation stage when triggered at app open or replayed */}
      {stageOpen && (
        <div
          className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-4"
          aria-live="polite"
        >
          <div className="absolute inset-0 bg-[#100914]/55 backdrop-blur-[2px]" />
          <div className="absolute inset-0">
            <BirthdayAnimationCanvas
              key={`${activeStyle}-${replayNonce}`}
              styleId={activeStyle}
              active={stageOpen}
            />
          </div>

          <div className="pointer-events-auto relative z-10 max-w-md w-full rounded-3xl bg-[#1A1220]/90 border border-white/15 p-6 text-center text-white shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#6B2D5C] mx-auto flex items-center justify-center shadow-lg">
              <Cake className="w-6 h-6 text-[#F7D06B]" />
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] uppercase tracking-widest text-[#DFB5D5] font-semibold">
                Animation · {currentMeta.label}
              </p>
              <h2 className="font-display text-2xl font-bold tracking-tight">
                Joyeux anniversaire, {firstName} !
              </h2>
              <p className="text-xs text-white/80 leading-relaxed">
                PRUNELLE célèbre votre journée avec une attention spéciale. {currentMeta.tagline}.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleNextAnimation}
                className="min-h-[38px] px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#F7D06B]" />
                <span>Changer d’animation</span>
              </button>
              <button
                type="button"
                onClick={() => setStageOpen(false)}
                className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#7E376D] text-xs font-semibold transition-colors"
              >
                Continuer vers PRUNELLE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Top Birthday Banner */}
      {!bannerDismissed && (
        <div className="bg-[#6B2D5C] text-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#F7D06B]" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-xs sm:text-sm font-bold truncate">
                Joyeux anniversaire, {firstName} !
              </p>
              <p className="text-[11px] text-white/85 truncate">
                Thème actif : {currentMeta.label} — Profitez de cette journée exceptionnelle.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleReplay}
              className="min-h-[34px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3 h-3" />
              <span>Rejouer</span>
            </button>
            <button
              type="button"
              onClick={handleNextAnimation}
              className="min-h-[34px] px-3 rounded-xl bg-white text-[#6B2D5C] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Shuffle className="w-3 h-3" />
              <span>Autre animation</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStageOpen(false);
                setBannerDismissed(true);
              }}
              className="min-h-[34px] min-w-[34px] rounded-xl hover:bg-white/10 flex items-center justify-center"
              aria-label="Masquer la bannière"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

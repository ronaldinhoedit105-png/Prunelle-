import React, { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Lock } from 'lucide-react';
import { canViewAnimatedProfile } from '../../lib/profileEffects';
import { getCachedMediaUrl, isCacheableRemoteUrl, peekCachedMediaUrl } from '../../lib/mediaCache';
import type {
  AvatarMediaType,
  ProfileEffectType,
  UserPublicProfile,
} from '../../types/prunelle';

export function PrunelleLogo({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="12" className="fill-[#6B2D5C] dark:fill-[#8E4479]" />
      <path
        d="M20 9C13.925 9 9 13.701 9 19.5C9 22.382 10.219 24.993 12.192 26.885L10.8 31L15.326 29.152C16.768 29.701 18.348 30 20 30C26.075 30 31 25.299 31 19.5C31 13.701 26.075 9 20 9Z"
        stroke="white"
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="19.5" r="4" className="fill-white" />
    </svg>
  );
}

export function VerifiedBadge({
  role,
  size = 'sm',
  showLabel = false,
}: {
  role?: string;
  size?: 'xs' | 'sm' | 'md';
  showLabel?: boolean;
}) {
  const iconCls =
    size === 'xs'
      ? 'w-3.5 h-3.5'
      : size === 'md'
      ? 'w-4.5 h-4.5'
      : 'w-4 h-4';
  return (
    <span
      className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] shrink-0"
      title={role ? `Compte vérifié · ${role}` : 'Compte vérifié PRUNELLE'}
    >
      <BadgeCheck className={`${iconCls} fill-[#2563EB]/15`} />
      {showLabel && (
        <span className="text-[11px] font-semibold">
          {role ? `Vérifié · ${role}` : 'Vérifié'}
        </span>
      )}
    </span>
  );
}

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  className?: string;
  avatarType?: AvatarMediaType;
  animatedAvatarUrl?: string | null;
  effect?: ProfileEffectType;
  ringColor?: string;
  animated?: boolean;
  profile?: Partial<UserPublicProfile> | null;
  viewerUid?: string;
  contactUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

const EFFECT_CLASSES: Record<ProfileEffectType, string> = {
  none: '',
  'aurora-halo': 'prunelle-effect-aurora',
  'chrome-shimmer': 'prunelle-effect-chrome',
  starlight: 'prunelle-effect-starlight',
  'plum-glow': 'prunelle-effect-plum',
};

export function Avatar({
  src,
  name,
  size = 'md',
  online,
  className = '',
  avatarType,
  animatedAvatarUrl,
  effect,
  ringColor,
  animated,
  profile,
  viewerUid,
  contactUids,
  globalAnimationsEnabled = true,
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const isSelf = Boolean(viewerUid && profile?.uid && viewerUid === profile.uid);
  const photoVis = profile?.photoVisibility || 'everyone';
  const photoHiddenForViewer =
    Boolean(profile?.uid) &&
    !isSelf &&
    (photoVis === 'nobody' ||
      (photoVis === 'contacts' && !(contactUids && profile?.uid && contactUids.has(profile.uid))));

  const resolvedType = avatarType ?? profile?.avatarType ?? 'image';
  const resolvedAnimUrl = photoHiddenForViewer ? undefined : animatedAvatarUrl ?? profile?.animatedAvatarUrl;
  const resolvedStaticUrl = photoHiddenForViewer ? undefined : src ?? profile?.photoURL;
  const resolvedEffect = effect ?? profile?.profileEffect ?? 'none';
  const resolvedRingColor = ringColor ?? profile?.profileColor;

  const allowAnimation =
    !photoHiddenForViewer &&
    (typeof animated === 'boolean'
      ? animated && globalAnimationsEnabled
      : profile
      ? canViewAnimatedProfile(profile, viewerUid, contactUids, globalAnimationsEnabled)
      : globalAnimationsEnabled);

  const isVideoAvatar =
    allowAnimation &&
    resolvedType === 'video' &&
    Boolean(resolvedAnimUrl) &&
    !videoError;

  const displayImageSrc =
    allowAnimation &&
    (resolvedType === 'gif' || resolvedType === 'ai') &&
    resolvedAnimUrl
      ? resolvedAnimUrl
      : resolvedStaticUrl;

  useEffect(() => {
    setImgError(false);
    if (isCacheableRemoteUrl(displayImageSrc)) {
      void getCachedMediaUrl(displayImageSrc);
    }
  }, [displayImageSrc]);

  useEffect(() => {
    setVideoError(false);
    if (isCacheableRemoteUrl(resolvedAnimUrl)) {
      void getCachedMediaUrl(resolvedAnimUrl);
    }
  }, [resolvedAnimUrl]);

  useEffect(() => {
    if (!isVideoAvatar) return;
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [isVideoAvatar]);

  useEffect(() => {
    if (!isVideoAvatar || !containerRef.current || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => setIsVisible(entries[0]?.isIntersecting ?? true),
      { threshold: 0.05 }
    );
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, [isVideoAvatar]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideoAvatar) return;
    if (isDocHidden || !isVisible) {
      v.pause();
    } else {
      v.play().catch(() => {});
    }
  }, [isDocHidden, isVisible, isVideoAvatar, resolvedAnimUrl]);

  const initials = (name || 'P')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const effectClass =
    allowAnimation && resolvedEffect && resolvedEffect !== 'none'
      ? EFFECT_CLASSES[resolvedEffect]
      : '';

  const showOnlineDot = Boolean(online && !(profile?.isInvisible && !isSelf));

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => e.preventDefault()}
      className={`relative shrink-0 inline-flex select-none ${className}`}
    >
      {effectClass && (
        <span
          aria-hidden="true"
          className={`absolute -inset-[2.5px] rounded-full ${effectClass} opacity-90 pointer-events-none`}
        />
      )}
      <div
        className={`relative ${SIZE_CLASSES[size]} rounded-full overflow-hidden flex items-center justify-center font-display font-semibold bg-[#EFE6ED] text-[#6B2D5C] dark:bg-[#2B1E2A] dark:text-[#DFB5D5] border border-black/5 dark:border-white/10 select-none`}
        style={
          !effectClass && resolvedRingColor
            ? { boxShadow: `0 0 0 2px ${resolvedRingColor}66` }
            : undefined
        }
      >
        {isVideoAvatar && resolvedAnimUrl ? (
          <video
            ref={videoRef}
            src={peekCachedMediaUrl(resolvedAnimUrl)}
            poster={resolvedStaticUrl ? peekCachedMediaUrl(resolvedStaticUrl) : undefined}
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            onContextMenu={(e) => e.preventDefault()}
            onError={() => setVideoError(true)}
            className="w-full h-full object-cover pointer-events-none"
          />
        ) : displayImageSrc && !imgError ? (
          <img
            src={peekCachedMediaUrl(displayImageSrc)}
            alt={name}
            loading="lazy"
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover pointer-events-none select-none"
          />
        ) : (
          <span>{initials || 'P'}</span>
        )}
      </div>
      {photoHiddenForViewer && (
        <span
          className="absolute -bottom-0.5 -left-0.5 w-4 h-4 rounded-full bg-[#171419] dark:bg-[#2A2433] text-white flex items-center justify-center border border-white dark:border-[#141218] z-10"
          title="Photo protégée par les paramètres de confidentialité"
        >
          <Lock className="w-2.5 h-2.5" />
        </span>
      )}
      {showOnlineDot && (
        <span
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-600 border-2 border-white dark:border-[#141218] z-10"
          aria-label="En ligne"
        />
      )}
    </div>
  );
}

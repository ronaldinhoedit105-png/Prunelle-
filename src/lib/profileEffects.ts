import type {
  ProfileEffectType,
  UserPublicProfile,
} from '../types/prunelle';

export interface CoverPresetDef {
  id: string;
  label: string;
  gradientCss: string;
  particleColor: string;
  accentColor: string;
}

export const COVER_PRESETS: CoverPresetDef[] = [
  {
    id: 'none',
    label: 'Classique Prunelle',
    gradientCss: 'linear-gradient(135deg, #2B1726 0%, #6B2D5C 60%, #431B39 100%)',
    particleColor: 'rgba(255, 224, 245, 0.45)',
    accentColor: '#DFB5D5',
  },
  {
    id: 'chrome-wave',
    label: 'Onde Chromée',
    gradientCss: 'linear-gradient(135deg, #09090D 0%, #27272A 48%, #52525B 100%)',
    particleColor: 'rgba(244, 244, 245, 0.65)',
    accentColor: '#E4E4E7',
  },
  {
    id: 'aurora-silk',
    label: 'Aurore Boréale',
    gradientCss: 'linear-gradient(135deg, #0F172A 0%, #065F46 48%, #581C87 100%)',
    particleColor: 'rgba(110, 231, 183, 0.55)',
    accentColor: '#6EE7B7',
  },
  {
    id: 'starlight-obsidian',
    label: 'Nuit Stellaire',
    gradientCss: 'linear-gradient(135deg, #050509 0%, #1E1B4B 55%, #312E81 100%)',
    particleColor: 'rgba(224, 231, 255, 0.72)',
    accentColor: '#C7D2FE',
  },
  {
    id: 'plum-prism',
    label: 'Prisme Prunelle',
    gradientCss: 'linear-gradient(135deg, #3B0764 0%, #6B2D5C 55%, #BE185D 100%)',
    particleColor: 'rgba(249, 168, 212, 0.55)',
    accentColor: '#F9A8D4',
  },
  {
    id: 'virunga-ember',
    label: 'Crépuscule Virunga',
    gradientCss: 'linear-gradient(135deg, #1C1917 0%, #7C2D12 55%, #B45309 100%)',
    particleColor: 'rgba(253, 186, 116, 0.62)',
    accentColor: '#FDBA74',
  },
];

export const PROFILE_COLOR_SWATCHES = [
  { hex: '#6B2D5C', label: 'Prunelle' },
  { hex: '#2563EB', label: 'Cobalt' },
  { hex: '#0F766E', label: 'Émeraude' },
  { hex: '#7C3AED', label: 'Améthyste' },
  { hex: '#B45309', label: 'Ambre' },
  { hex: '#334155', label: 'Titane' },
];

export const PROFILE_EFFECT_OPTIONS: Array<{
  id: ProfileEffectType;
  label: string;
}> = [
  { id: 'none', label: 'Aucun' },
  { id: 'aurora-halo', label: 'Halo Aurore' },
  { id: 'chrome-shimmer', label: 'Reflet Chromé' },
  { id: 'starlight', label: 'Éclat Stellaire' },
  { id: 'plum-glow', label: 'Lueur Prunelle' },
];

export function canViewAnimatedProfile(
  target: Partial<UserPublicProfile> | null | undefined,
  viewerUid?: string,
  contactUids?: Set<string>,
  globalAnimationsEnabled = true
): boolean {
  if (!globalAnimationsEnabled) return false;
  if (!target) return false;
  if (target.animationsEnabled === false) return false;
  if (viewerUid && target.uid === viewerUid) return true;

  const vis = target.animatedProfileVisibility || 'everyone';
  if (vis === 'nobody') return false;
  if (vis === 'contacts') {
    return Boolean(target.uid && contactUids?.has(target.uid));
  }
  return true;
}

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  BatteryPriorityMode,
  WallpaperQualityMode,
} from '../lib/animatedWallpapers';
import type { AccentTheme, FontPreference, ThemeMode } from '../types/prunelle';
import wallpaperMineralLight from '../assets/images/wallpaper_mineral_light_1794761847495.jpg';
import wallpaperObsidianDark from '../assets/images/wallpaper_obsidian_dark_1794761846936.jpg';

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

export interface WallpaperOption {
  id: string;
  label: string;
  imageUrl?: string;
  lightClass: string;
  darkClass: string;
}

export const ACCENT_THEME_MAP: Record<
  AccentTheme,
  { id: AccentTheme; label: string; hex: string; softHex: string }
> = {
  plum: { id: 'plum', label: 'Prunelle Royal', hex: '#6B2D5C', softHex: '#EFE6ED' },
  emerald: { id: 'emerald', label: 'Émeraude', hex: '#0F766E', softHex: '#E6F4F2' },
  sapphire: { id: 'sapphire', label: 'Saphir', hex: '#1D4ED8', softHex: '#E8F0FE' },
  amber: { id: 'amber', label: 'Ambre Doré', hex: '#B45309', softHex: '#FEF3C7' },
  rose: { id: 'rose', label: 'Rubis', hex: '#BE123C', softHex: '#FFE4E6' },
};

export const FONT_PREFERENCE_MAP: Record<
  FontPreference,
  { id: FontPreference; label: string; sample: string }
> = {
  sans: { id: 'sans', label: 'Classique Prunelle', sample: 'DM Sans + Plus Jakarta' },
  editorial: { id: 'editorial', label: 'Éditorial Serif', sample: 'Playfair Display' },
  modern: { id: 'modern', label: 'Géométrique Moderne', sample: 'Outfit' },
  rounded: { id: 'rounded', label: 'Douce & Arrondie', sample: 'Nunito' },
};

export const WALLPAPER_PRESETS: WallpaperOption[] = [
  {
    id: 'default',
    label: 'Minimal Neutre',
    lightClass: 'bg-[#F5F3F6]',
    darkClass: 'dark:bg-[#121016]',
  },
  {
    id: 'mineral-stone',
    label: 'Pierre Minérale',
    imageUrl: wallpaperMineralLight,
    lightClass: 'bg-[#EFECE8]',
    darkClass: 'dark:bg-[#16141A]',
  },
  {
    id: 'obsidian-slate',
    label: 'Ardoise Obsidienne',
    imageUrl: wallpaperObsidianDark,
    lightClass: 'bg-[#E9E6EC]',
    darkClass: 'dark:bg-[#0F0E13]',
  },
  {
    id: 'plum-mist',
    label: 'Brume Prunelle',
    lightClass: 'bg-gradient-to-br from-[#F7F1F6] via-[#FAF8FA] to-[#EFE5ED]',
    darkClass: 'dark:bg-gradient-to-br dark:from-[#1B131C] dark:via-[#121016] dark:to-[#1F1521]',
  },
  {
    id: 'botanical-sage',
    label: 'Sauge Douce',
    lightClass: 'bg-gradient-to-br from-[#F1F5F2] via-[#F7F9F7] to-[#E7EFE9]',
    darkClass: 'dark:bg-gradient-to-br dark:from-[#111814] dark:via-[#121514] dark:to-[#18211C]',
  },
];

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setTheme: (mode: ThemeMode) => void;
  fontPreference: FontPreference;
  setFontPreference: (font: FontPreference) => void;
  accentTheme: AccentTheme;
  setAccentTheme: (accent: AccentTheme) => void;
  accentHex: string;
  defaultWallpaper: string;
  setDefaultWallpaper: (id: string) => void;
  appBackgroundWallpaper: string;
  setAppBackgroundWallpaper: (id: string) => void;
  wallpaperQuality: WallpaperQualityMode;
  setWallpaperQuality: (mode: WallpaperQualityMode) => void;
  batteryPriority: BatteryPriorityMode;
  setBatteryPriority: (mode: BatteryPriorityMode) => void;
  disableHeavyOnBatterySaver: boolean;
  setDisableHeavyOnBatterySaver: (enabled: boolean) => void;
  profileAnimationsGlobal: boolean;
  setProfileAnimationsGlobal: (enabled: boolean) => void;
  customMediaRevision: number;
  bumpCustomMediaRevision: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = safeStorageGet('prunelle_theme') as ThemeMode | null;
    return saved || 'light';
  });

  const [fontPreference, setFontPreferenceState] = useState<FontPreference>(() => {
    const saved = safeStorageGet('prunelle_font') as FontPreference | null;
    return saved && saved in FONT_PREFERENCE_MAP ? saved : 'sans';
  });

  const [accentTheme, setAccentThemeState] = useState<AccentTheme>(() => {
    const saved = safeStorageGet('prunelle_accent_theme') as AccentTheme | null;
    return saved && saved in ACCENT_THEME_MAP ? saved : 'plum';
  });

  const [defaultWallpaper, setDefaultWallpaperState] = useState<string>(() => {
    return safeStorageGet('prunelle_wallpaper') || 'default';
  });

  const [appBackgroundWallpaper, setAppBackgroundWallpaperState] = useState<string>(() => {
    return safeStorageGet('prunelle_app_bg_wallpaper') || 'none';
  });

  const [wallpaperQuality, setWallpaperQualityState] = useState<WallpaperQualityMode>(() => {
    return (safeStorageGet('prunelle_wallpaper_quality') as WallpaperQualityMode) || 'auto';
  });

  const [batteryPriority, setBatteryPriorityState] = useState<BatteryPriorityMode>(() => {
    return (safeStorageGet('prunelle_battery_priority') as BatteryPriorityMode) || 'balanced';
  });

  const [disableHeavyOnBatterySaver, setDisableHeavyOnBatterySaverState] = useState<boolean>(
    () => {
      const saved = safeStorageGet('prunelle_disable_heavy_battery');
      return saved === null ? true : saved === 'true';
    }
  );

  const [profileAnimationsGlobal, setProfileAnimationsGlobalState] = useState<boolean>(() => {
    const saved = safeStorageGet('prunelle_profile_animations');
    return saved === null ? true : saved === 'true';
  });

  const [customMediaRevision, setCustomMediaRevision] = useState(0);

  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
    }
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-font', fontPreference);
    }
  }, [fontPreference]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-accent', accentTheme);
    }
  }, [accentTheme]);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
    safeStorageSet('prunelle_theme', mode);
  }, []);

  const setFontPreference = useCallback((font: FontPreference) => {
    setFontPreferenceState(font);
    safeStorageSet('prunelle_font', font);
  }, []);

  const setAccentTheme = useCallback((accent: AccentTheme) => {
    setAccentThemeState(accent);
    safeStorageSet('prunelle_accent_theme', accent);
  }, []);

  const setDefaultWallpaper = useCallback((id: string) => {
    setDefaultWallpaperState(id);
    safeStorageSet('prunelle_wallpaper', id);
  }, []);

  const setAppBackgroundWallpaper = useCallback((id: string) => {
    setAppBackgroundWallpaperState(id);
    safeStorageSet('prunelle_app_bg_wallpaper', id);
  }, []);

  const setWallpaperQuality = useCallback((mode: WallpaperQualityMode) => {
    setWallpaperQualityState(mode);
    safeStorageSet('prunelle_wallpaper_quality', mode);
  }, []);

  const setBatteryPriority = useCallback((mode: BatteryPriorityMode) => {
    setBatteryPriorityState(mode);
    safeStorageSet('prunelle_battery_priority', mode);
  }, []);

  const setDisableHeavyOnBatterySaver = useCallback((enabled: boolean) => {
    setDisableHeavyOnBatterySaverState(enabled);
    safeStorageSet('prunelle_disable_heavy_battery', String(enabled));
  }, []);

  const setProfileAnimationsGlobal = useCallback((enabled: boolean) => {
    setProfileAnimationsGlobalState(enabled);
    safeStorageSet('prunelle_profile_animations', String(enabled));
  }, []);

  const bumpCustomMediaRevision = useCallback(() => {
    setCustomMediaRevision((r) => r + 1);
  }, []);

  const contextValue = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
      fontPreference,
      setFontPreference,
      accentTheme,
      setAccentTheme,
      accentHex: ACCENT_THEME_MAP[accentTheme].hex,
      defaultWallpaper,
      setDefaultWallpaper,
      appBackgroundWallpaper,
      setAppBackgroundWallpaper,
      wallpaperQuality,
      setWallpaperQuality,
      batteryPriority,
      setBatteryPriority,
      disableHeavyOnBatterySaver,
      setDisableHeavyOnBatterySaver,
      profileAnimationsGlobal,
      setProfileAnimationsGlobal,
      customMediaRevision,
      bumpCustomMediaRevision,
    }),
    [
      theme,
      resolvedTheme,
      setTheme,
      fontPreference,
      setFontPreference,
      accentTheme,
      setAccentTheme,
      defaultWallpaper,
      setDefaultWallpaper,
      appBackgroundWallpaper,
      setAppBackgroundWallpaper,
      wallpaperQuality,
      setWallpaperQuality,
      batteryPriority,
      setBatteryPriority,
      disableHeavyOnBatterySaver,
      setDisableHeavyOnBatterySaver,
      profileAnimationsGlobal,
      setProfileAnimationsGlobal,
      customMediaRevision,
      bumpCustomMediaRevision,
    ]
  );

  return <ThemeContext.Provider value={contextValue}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

import type { ChatMessage, NotificationEventType, NotificationPreferences } from '../types/prunelle';

const MEDIA_CACHE_NAME = 'prunelle-media-cache-v1';
const CONSULTED_STATUS_KEY_PREFIX = 'prunelle_consulted_statuses_';
const NOTIF_PREFS_KEY_PREFIX = 'prunelle_notif_prefs_';
const SEEN_NOTIF_KEY_PREFIX = 'prunelle_seen_notifs_';

function isLowRamEnvironment(): boolean {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  const isAndroid = /Android/i.test(navigator.userAgent || '');
  return mem <= 3 || (isAndroid && (mem <= 4 || cores <= 4));
}

const MAX_OBJECT_URL_ENTRIES = isLowRamEnvironment() ? 45 : 120;
const MAX_OBJECT_URL_BYTES = isLowRamEnvironment() ? 24 * 1024 * 1024 : 64 * 1024 * 1024;
const MAX_PINNED_BLOB_BYTES = 8 * 1024 * 1024; // Avoid pinning large videos forever in JS blob RAM
const MAX_CONV_CACHE_ENTRIES = isLowRamEnvironment() ? 18 : 30;
const MAX_LIA_AUDIO_ENTRIES = isLowRamEnvironment() ? 16 : 36;

// In-memory LRU cache for active session object URLs (prevents duplicate downloads & leaks)
const memoryObjectUrlCache = new Map<string, { url: string; bytes: number }>();
let memoryObjectUrlTotalBytes = 0;
const inFlightFetches = new Map<string, Promise<string>>();

function setMemoryObjectUrl(key: string, objUrl: string, bytes: number): void {
  const existing = memoryObjectUrlCache.get(key);
  if (existing) {
    memoryObjectUrlTotalBytes = Math.max(0, memoryObjectUrlTotalBytes - existing.bytes);
    if (existing.url !== objUrl && existing.url.startsWith('blob:')) {
      URL.revokeObjectURL(existing.url);
    }
    memoryObjectUrlCache.delete(key);
  }
  memoryObjectUrlCache.set(key, { url: objUrl, bytes });
  memoryObjectUrlTotalBytes += bytes;

  while (
    memoryObjectUrlCache.size > MAX_OBJECT_URL_ENTRIES ||
    memoryObjectUrlTotalBytes > MAX_OBJECT_URL_BYTES
  ) {
    const oldestKey = memoryObjectUrlCache.keys().next().value;
    if (!oldestKey || oldestKey === key) break;
    const oldest = memoryObjectUrlCache.get(oldestKey);
    if (oldest) {
      memoryObjectUrlTotalBytes = Math.max(0, memoryObjectUrlTotalBytes - oldest.bytes);
      if (oldest.url.startsWith('blob:')) URL.revokeObjectURL(oldest.url);
    }
    memoryObjectUrlCache.delete(oldestKey);
  }
}

// In-memory conversation messages LRU cache (eliminates reload flash on switch without RAM growth)
export const conversationMessagesCache = new Map<string, ChatMessage[]>();

const CONV_MSGS_KEY_PREFIX = 'prunelle_cached_msgs_';

function serializeTs(ts: unknown): number {
  if (!ts) return Date.now();
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }
  if (typeof ts === 'object' && ts !== null) {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().getTime();
    }
    const rec = ts as { seconds?: unknown; _seconds?: unknown };
    const secs =
      typeof rec.seconds === 'number'
        ? rec.seconds
        : typeof rec._seconds === 'number'
        ? rec._seconds
        : null;
    if (secs !== null) return secs * 1000;
  }
  return Date.now();
}

export function getCachedMessages(conversationId: string): ChatMessage[] {
  if (!conversationId) return [];
  const inMem = conversationMessagesCache.get(conversationId);
  if (inMem && inMem.length > 0) {
    // Refresh LRU order
    conversationMessagesCache.delete(conversationId);
    conversationMessagesCache.set(conversationId, inMem);
    return inMem;
  }
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CONV_MSGS_KEY_PREFIX}${conversationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const hydrated = parsed.map((m) => ({
        ...m,
        createdAt: m.createdAt ? new Date(serializeTs(m.createdAt)) : new Date(),
        updatedAt: m.updatedAt ? new Date(serializeTs(m.updatedAt)) : new Date(),
      })) as ChatMessage[];
      conversationMessagesCache.set(conversationId, hydrated);
      while (conversationMessagesCache.size > MAX_CONV_CACHE_ENTRIES) {
        const oldest = conversationMessagesCache.keys().next().value;
        if (!oldest) break;
        conversationMessagesCache.delete(oldest);
      }
      return hydrated;
    }
  } catch {
    // Ignore corrupt localStorage entries
  }
  return [];
}

export function setCachedMessages(conversationId: string, messages: ChatMessage[]): void {
  if (!conversationId) return;
  // Cap per conversation at 120 messages in RAM on low-RAM Android (150 otherwise)
  const cap = isLowRamEnvironment() ? 100 : 150;
  const slicedMem = messages.slice(-cap);
  conversationMessagesCache.delete(conversationId);
  conversationMessagesCache.set(conversationId, slicedMem);
  while (conversationMessagesCache.size > MAX_CONV_CACHE_ENTRIES) {
    const oldest = conversationMessagesCache.keys().next().value;
    if (!oldest) break;
    conversationMessagesCache.delete(oldest);
  }

  if (typeof window === 'undefined') return;
  // Persist latest 80 messages in localStorage for offline reloads
  const compact = slicedMem.slice(-80).map((m) => ({
    ...m,
    createdAt: serializeTs(m.createdAt),
    updatedAt: serializeTs(m.updatedAt),
  }));
  try {
    window.localStorage.setItem(`${CONV_MSGS_KEY_PREFIX}${conversationId}`, JSON.stringify(compact));
  } catch {
    // Trim aggressively on quota limits
    try {
      window.localStorage.setItem(
        `${CONV_MSGS_KEY_PREFIX}${conversationId}`,
        JSON.stringify(compact.slice(-25))
      );
    } catch {
      // Ignore unrecoverable quota limit
    }
  }
}

export function isCacheableRemoteUrl(url?: string): url is string {
  if (!url) return false;
  if (url.startsWith('data:') || url.startsWith('blob:')) return false;
  return url.startsWith('https://') || url.startsWith('http://') || url.startsWith('/');
}

/**
 * Resolves a remote media URL from Cache API / memory cache so previously viewed
 * images, videos, avatars and status media never get downloaded repeatedly.
 */
export async function getCachedMediaUrl(url?: string): Promise<string> {
  if (!url) return '';
  if (!isCacheableRemoteUrl(url)) return url;

  const existingMem = memoryObjectUrlCache.get(url);
  if (existingMem) {
    memoryObjectUrlCache.delete(url);
    memoryObjectUrlCache.set(url, existingMem);
    return existingMem.url;
  }

  // Relay media URLs support native HTTP 206 Range streaming — let <video> stream directly
  // without downloading multi-MB blobs into JS memory first.
  if (url.includes('/api/media/')) {
    return url;
  }

  const pending = inFlightFetches.get(url);
  if (pending) return pending;

  const task = (async (): Promise<string> => {
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        let response = await cache.match(url);
        if (!response) {
          const fetched = await fetch(url, { mode: 'cors', credentials: 'omit' });
          if (!fetched.ok) return url;
          const cType = (fetched.headers.get('content-type') || '').toLowerCase();
          if (cType.startsWith('video/')) {
            return url;
          }
          await cache.put(url, fetched.clone());
          response = fetched;
        }
        const blob = await response.blob();
        if (blob.size > 0) {
          // Skip indefinite blob URL pinning in RAM for heavy media (>8 MB) or videos
          if (blob.size > MAX_PINNED_BLOB_BYTES || blob.type.startsWith('video/')) {
            return url;
          }
          const objUrl = URL.createObjectURL(blob);
          setMemoryObjectUrl(url, objUrl, blob.size);
          return objUrl;
        }
      }
    } catch {
      // Cross-origin opaque or offline fallback: return original URL cleanly
    } finally {
      inFlightFetches.delete(url);
    }
    return url;
  })();

  inFlightFetches.set(url, task);
  return task;
}

export function peekCachedMediaUrl(url?: string): string {
  if (!url) return '';
  return memoryObjectUrlCache.get(url)?.url || url;
}

export function prefetchMediaUrls(urls: Array<string | undefined>): void {
  const limitCount = isLowRamEnvironment() ? 4 : 8;
  const unique = Array.from(new Set(urls.filter(isCacheableRemoteUrl))).slice(0, limitCount);
  for (const url of unique) {
    if (!memoryObjectUrlCache.has(url) && !inFlightFetches.has(url)) {
      void getCachedMediaUrl(url);
    }
  }
}

// --- Consulted Statuses Persistence ---
export function getConsultedStatusIds(uid?: string): Set<string> {
  if (!uid || typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(`${CONSULTED_STATUS_KEY_PREFIX}${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markStatusConsultedLocal(uid: string | undefined, statusId: string): Set<string> {
  const next = getConsultedStatusIds(uid);
  next.add(statusId);
  if (uid && typeof window !== 'undefined') {
    try {
      const trimmed = Array.from(next).slice(-400);
      window.localStorage.setItem(`${CONSULTED_STATUS_KEY_PREFIX}${uid}`, JSON.stringify(trimmed));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

// --- Notification Preferences ---
export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  enabled: true,
  messages: true,
  voice: true,
  calls: true,
  channels: true,
  statuses: true,
  birthdays: true,
  activity: true,
  soundEnabled: true,
};

export function getNotificationPrefs(uid?: string): NotificationPreferences {
  if (!uid || typeof window === 'undefined') return DEFAULT_NOTIFICATION_PREFS;
  try {
    const raw = window.localStorage.getItem(`${NOTIF_PREFS_KEY_PREFIX}${uid}`);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    return { ...DEFAULT_NOTIFICATION_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(uid: string, prefs: NotificationPreferences): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${NOTIF_PREFS_KEY_PREFIX}${uid}`, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent('prunelle:notif-prefs-changed', { detail: prefs }));
  } catch {
    // Ignore storage issues
  }
}

export function isNotificationTypeEnabled(
  prefs: NotificationPreferences,
  type: NotificationEventType
): boolean {
  if (!prefs.enabled) return false;
  switch (type) {
    case 'message':
      return prefs.messages;
    case 'voice':
      return prefs.voice;
    case 'incoming_call':
    case 'missed_call':
      return prefs.calls;
    case 'channel_subscriber':
    case 'channel_post':
    case 'channel_status':
      return prefs.channels;
    case 'status_reaction':
    case 'status_reply':
      return prefs.statuses;
    case 'birthday':
      return prefs.birthdays;
    case 'account_activity':
      return prefs.activity;
    default:
      return true;
  }
}

// --- Seen / Deduplicated Notification IDs ---
export function hasSeenNotificationId(uid: string | undefined, notifId: string): boolean {
  if (!uid || !notifId || typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(`${SEEN_NOTIF_KEY_PREFIX}${uid}`);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.includes(notifId);
  } catch {
    return false;
  }
}

export function markNotificationSeenLocal(uid: string | undefined, notifId: string): void {
  if (!uid || !notifId || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(`${SEEN_NOTIF_KEY_PREFIX}${uid}`);
    const arr: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    if (!arr.includes(notifId)) {
      const next = [...arr, notifId].slice(-300);
      window.localStorage.setItem(`${SEEN_NOTIF_KEY_PREFIX}${uid}`, JSON.stringify(next));
    }
  } catch {
    // Ignore storage issues
  }
}

// --- Stale-While-Revalidate (SWR) Cache for Profiles & Conversations ---
export interface SwrCacheEnvelope<T> {
  data: T;
  updatedAt: number;
}

export interface SwrCacheResult<T> {
  data: T;
  updatedAt: number;
  isStale: boolean;
}

export function readSwrCache<T>(
  key: string,
  staleAfterMs = 30_000
): SwrCacheResult<T> | null {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SwrCacheEnvelope<T> | T;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'data' in parsed &&
      'updatedAt' in parsed &&
      typeof (parsed as SwrCacheEnvelope<T>).updatedAt === 'number'
    ) {
      const env = parsed as SwrCacheEnvelope<T>;
      return {
        data: env.data,
        updatedAt: env.updatedAt,
        isStale: Date.now() - env.updatedAt > staleAfterMs,
      };
    }
    // Backward compatibility with plain un-enveloped cache entries
    return {
      data: parsed as T,
      updatedAt: 0,
      isStale: true,
    };
  } catch {
    return null;
  }
}

export function writeSwrCache<T>(key: string, data: T): void {
  if (!key || typeof window === 'undefined') return;
  try {
    const envelope: SwrCacheEnvelope<T> = {
      data,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(key, JSON.stringify(envelope));
  } catch {
    // Ignore quota errors cleanly
  }
}

const SW_DATA_CACHE_NAME = 'prunelle-swr-data-v1';

export async function syncSwrSnapshotToServiceWorker(
  swrPath: string,
  payload: unknown
): Promise<void> {
  if (typeof window === 'undefined' || !swrPath.startsWith('/_swr/')) return;
  const updatedAt = Date.now();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const target = navigator.serviceWorker.controller || reg?.active;
      if (target) {
        target.postMessage({
          type: 'PRUNELLE_SWR_PUT',
          cacheKey: swrPath,
          payload,
          updatedAt,
        });
        return;
      }
    }
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(SW_DATA_CACHE_NAME);
      await cache.put(
        new Request(swrPath),
        new Response(JSON.stringify({ data: payload, updatedAt }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      );
    }
  } catch {
    // Non-fatal SW cache mirror error
  }
}

export async function readSwrSnapshotFromServiceWorker<T>(
  swrPath: string,
  staleAfterMs = 30_000
): Promise<SwrCacheResult<T> | null> {
  if (typeof window === 'undefined' || !swrPath.startsWith('/_swr/')) return null;
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(SW_DATA_CACHE_NAME);
      const match = await cache.match(swrPath);
      if (match) {
        const parsed = (await match.json()) as SwrCacheEnvelope<T>;
        if (parsed && parsed.data !== undefined && parsed.data !== null) {
          return {
            data: parsed.data,
            updatedAt: parsed.updatedAt || 0,
            isStale: Date.now() - (parsed.updatedAt || 0) > staleAfterMs,
          };
        }
      }
    }
  } catch {
    // Ignore cache read error
  }
  return null;
}

const STICKER_PREFS_KEY_PREFIX = 'prunelle_sticker_prefs_';
const RECENT_STICKERS_KEY_PREFIX = 'prunelle_recent_stickers_';
const LIA_AUDIO_CACHE_NAME = 'prunelle-lia-audio-v1';

export function getRecentStickersLocal(uid?: string): string[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${RECENT_STICKERS_KEY_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is string => typeof x === 'string').slice(0, 24);
      }
    }
    // Migrate from older combined prefs if present
    const legacy = getStickerPrefsLocal(uid).recentIds;
    return legacy.slice(0, 24);
  } catch {
    return [];
  }
}

export function saveRecentStickersLocal(uid: string, recentIds: string[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${RECENT_STICKERS_KEY_PREFIX}${uid}`,
      JSON.stringify(recentIds.slice(0, 24))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getStickerPrefsLocal(uid?: string): {
  recentIds: string[];
  favoriteIds: string[];
} {
  if (!uid) return { recentIds: [], favoriteIds: [] };
  const swr = readSwrCache<{ recentIds?: string[]; favoriteIds?: string[] }>(
    `${STICKER_PREFS_KEY_PREFIX}${uid}`,
    60_000
  );
  return {
    recentIds: Array.isArray(swr?.data?.recentIds) ? swr.data.recentIds : [],
    favoriteIds: Array.isArray(swr?.data?.favoriteIds) ? swr.data.favoriteIds : [],
  };
}

export function saveStickerPrefsLocal(
  uid: string,
  recentIds: string[],
  favoriteIds: string[]
): void {
  if (!uid) return;
  writeSwrCache(`${STICKER_PREFS_KEY_PREFIX}${uid}`, {
    recentIds: recentIds.slice(0, 24),
    favoriteIds: favoriteIds.slice(0, 48),
  });
}

// Local Cache API storage for LIA voice message blobs (bounded LRU to keep RAM lean)
const liaAudioBlobUrlMemory = new Map<string, string>();

function setLiaAudioMemory(msgId: string, objUrl: string): void {
  const existing = liaAudioBlobUrlMemory.get(msgId);
  if (existing && existing !== objUrl && existing.startsWith('blob:')) {
    URL.revokeObjectURL(existing);
  }
  liaAudioBlobUrlMemory.delete(msgId);
  liaAudioBlobUrlMemory.set(msgId, objUrl);
  while (liaAudioBlobUrlMemory.size > MAX_LIA_AUDIO_ENTRIES) {
    const oldest = liaAudioBlobUrlMemory.keys().next().value;
    if (!oldest || oldest === msgId) break;
    const oldUrl = liaAudioBlobUrlMemory.get(oldest);
    if (oldUrl && oldUrl.startsWith('blob:')) URL.revokeObjectURL(oldUrl);
    liaAudioBlobUrlMemory.delete(oldest);
  }
}

export async function cacheLiaAudioBlob(msgId: string, blob: Blob): Promise<string> {
  const objUrl = URL.createObjectURL(blob);
  setLiaAudioMemory(msgId, objUrl);

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(LIA_AUDIO_CACHE_NAME);
      await cache.put(
        `/_lia_audio/${encodeURIComponent(msgId)}`,
        new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/wav' } })
      );
    }
  } catch {
    // Ignore Cache API errors
  }
  return objUrl;
}

export async function getCachedLiaAudioUrl(msgId: string): Promise<string | null> {
  const mem = liaAudioBlobUrlMemory.get(msgId);
  if (mem) {
    liaAudioBlobUrlMemory.delete(msgId);
    liaAudioBlobUrlMemory.set(msgId, mem);
    return mem;
  }
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(LIA_AUDIO_CACHE_NAME);
      const match = await cache.match(`/_lia_audio/${encodeURIComponent(msgId)}`);
      if (match) {
        const blob = await match.blob();
        if (blob.size > 0) {
          const objUrl = URL.createObjectURL(blob);
          setLiaAudioMemory(msgId, objUrl);
          return objUrl;
        }
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

export async function resolveBuiltinOfflineAssetUrls(includeAll = false): Promise<string[]> {
  try {
    const [{ default: liaAvatarAsset }, { default: mineralLightAsset }, { default: obsidianDarkAsset }] =
      await Promise.all([
        import('../assets/images/lia_prunelle_avatar_1794761846716.jpg'),
        import('../assets/images/wallpaper_mineral_light_1794761847495.jpg'),
        import('../assets/images/wallpaper_obsidian_dark_1794761846936.jpg'),
      ]);
    const core = [liaAvatarAsset, mineralLightAsset, obsidianDarkAsset];
    if (!includeAll) return core;
    const [{ default: welcomeArtAsset }, { ANIMATED_WALLPAPERS }] = await Promise.all([
      import('../assets/images/prunelle_welcome_art_1794761846492.jpg'),
      import('./animatedWallpapers'),
    ]);
    return Array.from(
      new Set([
        ...core,
        welcomeArtAsset,
        ...ANIMATED_WALLPAPERS.map((w) => w.imageUrl),
      ])
    );
  } catch {
    return [];
  }
}

const CACHED_WALLPAPER_META_KEY = 'prunelle_cached_wallpapers_v1';

export interface CachedWallpaperMeta {
  id: string;
  imageUrl: string;
  bytes: number;
  downloadedAt: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Ko';
  if (bytes < 1024) return `${bytes} o`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} Ko`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} Mo`;
}

function readCachedWallpaperMeta(): Record<string, CachedWallpaperMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CACHED_WALLPAPER_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedWallpaperMeta>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCachedWallpaperMeta(map: Record<string, CachedWallpaperMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHED_WALLPAPER_META_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('prunelle:wallpaper-cache-updated'));
  } catch {
    // Ignore storage quota errors
  }
}

export function getDownloadedWallpaperIds(): Set<string> {
  const meta = readCachedWallpaperMeta();
  return new Set(Object.keys(meta));
}

export function getDownloadedWallpaperMetaMap(): Record<string, CachedWallpaperMeta> {
  return readCachedWallpaperMeta();
}

export async function isUrlCachedLocally(url?: string): Promise<boolean> {
  if (!url) return false;
  if (memoryObjectUrlCache.has(url)) return true;
  if (!isCacheableRemoteUrl(url)) return true;
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(MEDIA_CACHE_NAME);
    const match = await cache.match(url);
    return Boolean(match);
  } catch {
    return false;
  }
}

/**
 * Automatically downloads & persists an animated wallpaper's assets into Cache API
 * if not already stored, so it remains 100% available offline without re-downloading.
 */
export async function ensureWallpaperCached(
  wallpaperId: string,
  imageUrl?: string
): Promise<{ wallpaperId: string; cached: boolean; bytes: number; alreadyCached: boolean }> {
  if (!wallpaperId || wallpaperId === 'default' || wallpaperId === 'none') {
    return { wallpaperId, cached: true, bytes: 0, alreadyCached: true };
  }
  if (wallpaperId.startsWith('custom:')) {
    return { wallpaperId, cached: true, bytes: 0, alreadyCached: true };
  }

  const meta = readCachedWallpaperMeta();
  const existingMeta = meta[wallpaperId];

  if (!imageUrl || !isCacheableRemoteUrl(imageUrl)) {
    meta[wallpaperId] = {
      id: wallpaperId,
      imageUrl: imageUrl || '',
      bytes: existingMeta?.bytes || 0,
      downloadedAt: existingMeta?.downloadedAt || Date.now(),
    };
    writeCachedWallpaperMeta(meta);
    return { wallpaperId, cached: true, bytes: meta[wallpaperId].bytes, alreadyCached: true };
  }

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      const matched = await cache.match(imageUrl);
      if (matched) {
        const blob = await matched.blob();
        const bytes = blob.size || existingMeta?.bytes || 0;
        if (!memoryObjectUrlCache.has(imageUrl) && bytes > 0 && bytes <= MAX_PINNED_BLOB_BYTES) {
          setMemoryObjectUrl(imageUrl, URL.createObjectURL(blob), bytes);
        }
        meta[wallpaperId] = {
          id: wallpaperId,
          imageUrl,
          bytes,
          downloadedAt: existingMeta?.downloadedAt || Date.now(),
        };
        writeCachedWallpaperMeta(meta);
        return { wallpaperId, cached: true, bytes, alreadyCached: true };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { wallpaperId, cached: false, bytes: 0, alreadyCached: false };
      }

      const res = await fetch(imageUrl, { mode: 'cors', credentials: 'omit' });
      if (res.ok) {
        await cache.put(imageUrl, res.clone());
        const blob = await res.blob();
        const bytes = blob.size || 0;
        if (!memoryObjectUrlCache.has(imageUrl) && bytes > 0 && bytes <= MAX_PINNED_BLOB_BYTES) {
          setMemoryObjectUrl(imageUrl, URL.createObjectURL(blob), bytes);
        }
        meta[wallpaperId] = {
          id: wallpaperId,
          imageUrl,
          bytes,
          downloadedAt: Date.now(),
        };
        writeCachedWallpaperMeta(meta);
        return { wallpaperId, cached: true, bytes, alreadyCached: false };
      }
    }
  } catch {
    // Graceful offline fallback
  }

  return {
    wallpaperId,
    cached: Boolean(existingMeta),
    bytes: existingMeta?.bytes || 0,
    alreadyCached: Boolean(existingMeta),
  };
}

let wallpaperPrecachePromise: Promise<{ cachedCount: number; totalCount: number }> | null = null;

export async function precacheWallpaperAssets(
  extraUrls: string[] = [],
  opts?: { includeAllBuiltins?: boolean }
): Promise<{ cachedCount: number; totalCount: number }> {
  const includeAll = opts?.includeAllBuiltins ?? false;
  const builtinUrls = await resolveBuiltinOfflineAssetUrls(includeAll);
  const urls = Array.from(new Set([...builtinUrls, ...extraUrls])).filter(
    isCacheableRemoteUrl
  );
  if (typeof caches === 'undefined' || typeof navigator === 'undefined' || !navigator.onLine) {
    return { cachedCount: 0, totalCount: urls.length };
  }
  if (wallpaperPrecachePromise) return wallpaperPrecachePromise;

  wallpaperPrecachePromise = (async () => {
    let cachedCount = 0;
    try {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      for (const url of urls) {
        try {
          const existing = await cache.match(url);
          if (existing) {
            cachedCount += 1;
            continue;
          }
          const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
          if (res.ok) {
            await cache.put(url, res.clone());
            cachedCount += 1;
          }
        } catch {
          // Skip unavailable asset cleanly
        }
      }
    } finally {
      wallpaperPrecachePromise = null;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prunelle:wallpaper-cache-updated'));
      }
    }
    return { cachedCount, totalCount: urls.length };
  })();

  return wallpaperPrecachePromise;
}

export interface WallpaperCacheDetails {
  totalMediaBytes: number;
  cachedMediaCount: number;
  liaAudioBytes: number;
  liaAudioCount: number;
  cachedUrls: Record<string, number>;
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
}

export async function getWallpaperCacheDetails(): Promise<WallpaperCacheDetails> {
  let totalMediaBytes = 0;
  let cachedMediaCount = 0;
  let liaAudioBytes = 0;
  let liaAudioCount = 0;
  const cachedUrls: Record<string, number> = {};
  let storageUsageBytes: number | null = null;
  let storageQuotaBytes: number | null = null;

  if (typeof caches !== 'undefined') {
    try {
      const mediaCache = await caches.open(MEDIA_CACHE_NAME);
      const keys = await mediaCache.keys();
      cachedMediaCount = keys.length;
      for (const req of keys) {
        try {
          const res = await mediaCache.match(req);
          if (res) {
            const blob = await res.blob();
            const sz = blob.size || 0;
            totalMediaBytes += sz;
            const pathKey = new URL(req.url).pathname;
            cachedUrls[req.url] = sz;
            cachedUrls[pathKey] = sz;
          }
        } catch {
          // Ignore unreadable entry
        }
      }
    } catch {
      // Ignore Cache API errors
    }

    try {
      const audioCache = await caches.open(LIA_AUDIO_CACHE_NAME);
      const audioKeys = await audioCache.keys();
      liaAudioCount = audioKeys.length;
      for (const req of audioKeys) {
        try {
          const res = await audioCache.match(req);
          if (res) {
            const blob = await res.blob();
            liaAudioBytes += blob.size || 0;
          }
        } catch {
          // Ignore
        }
      }
    } catch {
      // Ignore
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') storageUsageBytes = est.usage;
      if (typeof est.quota === 'number') storageQuotaBytes = est.quota;
    } catch {
      // Ignore
    }
  }

  return {
    totalMediaBytes,
    cachedMediaCount,
    liaAudioBytes,
    liaAudioCount,
    cachedUrls,
    storageUsageBytes,
    storageQuotaBytes,
  };
}

export async function removeCachedWallpaperAsset(
  wallpaperId: string,
  imageUrl?: string
): Promise<void> {
  if (imageUrl) {
    const obj = memoryObjectUrlCache.get(imageUrl);
    if (obj) {
      memoryObjectUrlTotalBytes = Math.max(0, memoryObjectUrlTotalBytes - obj.bytes);
      if (obj.url.startsWith('blob:')) URL.revokeObjectURL(obj.url);
    }
    memoryObjectUrlCache.delete(imageUrl);
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        await cache.delete(imageUrl);
      } catch {
        // Ignore
      }
    }
  }
  const meta = readCachedWallpaperMeta();
  if (meta[wallpaperId]) {
    delete meta[wallpaperId];
    writeCachedWallpaperMeta(meta);
  } else if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('prunelle:wallpaper-cache-updated'));
  }
}

export async function clearMediaAndWallpaperCache(): Promise<void> {
  memoryObjectUrlCache.forEach((entry) => {
    if (entry.url.startsWith('blob:')) URL.revokeObjectURL(entry.url);
  });
  memoryObjectUrlCache.clear();
  memoryObjectUrlTotalBytes = 0;
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(MEDIA_CACHE_NAME);
    } catch {
      // Ignore
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(CACHED_WALLPAPER_META_KEY);
      window.dispatchEvent(new CustomEvent('prunelle:wallpaper-cache-updated'));
    } catch {
      // Ignore
    }
  }
}

export async function getOfflineStorageSummary(uid?: string): Promise<{
  cachedConversations: number;
  cachedMessagesCount: number;
  cachedMediaAssets: number;
  cachedMediaBytes: number;
  hasCachedProfile: boolean;
}> {
  let cachedConversations = 0;
  let cachedMessagesCount = 0;
  let hasCachedProfile = false;
  let cachedMediaAssets = 0;
  let cachedMediaBytes = 0;

  if (typeof window !== 'undefined') {
    try {
      if (uid) {
        hasCachedProfile = Boolean(window.localStorage.getItem(`prunelle_swr_self_profile_${uid}`));
        const convRaw = window.localStorage.getItem(`prunelle_cached_convs_${uid}`);
        if (convRaw) {
          const parsed = JSON.parse(convRaw);
          const list = Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed) ? parsed : [];
          cachedConversations = list.length;
        }
      }
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CONV_MSGS_KEY_PREFIX)) {
          const raw = window.localStorage.getItem(k);
          if (raw) {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) cachedMessagesCount += arr.length;
          }
        }
      }
    } catch {
      // Ignore storage inspection issues
    }
  }

  try {
    const details = await getWallpaperCacheDetails();
    cachedMediaAssets = details.cachedMediaCount;
    cachedMediaBytes = details.totalMediaBytes + details.liaAudioBytes;
  } catch {
    // Ignore
  }

  return {
    cachedConversations,
    cachedMessagesCount,
    cachedMediaAssets,
    cachedMediaBytes,
    hasCachedProfile,
  };
}



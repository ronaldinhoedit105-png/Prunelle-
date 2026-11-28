import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import {
  createPartFromUri,
  FileState,
  ThinkingLevel,
  Type,
  type GoogleGenAI,
  type Part,
} from '@google/genai';

export const BLUW_UP_MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB raw upload ceiling
const MAX_CACHE_ENTRIES = 120;
const CACHE_TTL_MS = 45 * 60 * 1000; // 45 minutes

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/mpeg',
  'video/3gpp',
  'video/3gpp2',
  'video/ogg',
  'video/x-matroska',
  'video/x-msvideo',
]);

export interface BluwUpSceneItem {
  timestamp: string;
  title: string;
  visualNotes: string;
  movementNotes: string;
  transitionNotes: string;
}

export interface BluwUpObservableError {
  timestamp: string;
  category: string;
  severity: 'mineure' | 'modérée' | 'majeure';
  description: string;
  fixSuggestion: string;
}

export interface BluwUpReport {
  title: string;
  sourceLabel: string;
  analysisCoverage: 'full_video_audio' | 'direct_video_stream' | 'keyframes_visual_only';
  contextAndTopic: string;
  overallScore: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  observableErrors: BluwUpObservableError[];
  scenes: BluwUpSceneItem[];
  pacingAndEditing: string;
  visualQuality: string;
  hookAnalysis: string;
  improvements: string[];
  suggestedHashtags: string[];
  conclusion: string;
  limitationsNote?: string;
}

export interface BluwUpFrameInput {
  timestampSec: number;
  dataUrl: string;
}

interface StoredUploadEntry {
  uploadToken: string;
  ownerUid: string;
  fileName: string; // Gemini File resource name e.g. files/abc
  fileUri: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
  createdAt: number;
}

interface StoredContextEntry {
  contextId: string;
  ownerUid: string;
  fileUri?: string;
  mimeType?: string;
  frames?: BluwUpFrameInput[];
  sourceLabel: string;
  report: BluwUpReport;
  createdAt: number;
}

const uploadStore = new Map<string, StoredUploadEntry>();
const contextStore = new Map<string, StoredContextEntry>();

function pruneMap<T extends { createdAt: number }>(map: Map<string, T>) {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (now - v.createdAt > CACHE_TTL_MS) {
      map.delete(k);
    }
  }
  while (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

export function normalizeVideoMimeType(rawMime?: string | null, fileName?: string): string {
  const rawBase = (rawMime || '').split(';')[0].trim().toLowerCase();
  const base = rawBase === 'video/avi' || rawBase === 'video/msvideo' ? 'video/x-msvideo' : rawBase;
  if (ALLOWED_VIDEO_MIMES.has(base)) return base;
  const ext = (fileName || '').split('.').pop()?.toLowerCase() || '';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'm4v') return 'video/x-m4v';
  if (ext === '3gp' || ext === '3gpp') return 'video/3gpp';
  if (ext === '3g2') return 'video/3gpp2';
  if (ext === 'mkv') return 'video/x-matroska';
  if (ext === 'avi') return 'video/x-msvideo';
  if (ext === 'ogv' || ext === 'ogg') return 'video/ogg';
  if (ext === 'mpeg' || ext === 'mpg') return 'video/mpeg';
  return 'video/mp4';
}

export function getVideoExtForMime(mimeType: string): string {
  switch (mimeType) {
    case 'video/webm':
      return '.webm';
    case 'video/quicktime':
      return '.mov';
    case 'video/x-matroska':
      return '.mkv';
    case 'video/x-msvideo':
      return '.avi';
    case 'video/3gpp':
      return '.3gp';
    case 'video/3gpp2':
      return '.3g2';
    case 'video/ogg':
      return '.ogv';
    case 'video/mpeg':
      return '.mpg';
    default:
      return '.mp4';
  }
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('ff')) {
      return true;
    }
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrReservedIpv4(ip.slice(7));
    }
    return false;
  }
  return true;
}

/**
 * Strict SSRF guard: validates http/https, forbids credentials, private/loopback/metadata hosts,
 * and resolves DNS records to confirm all targets point to public internet addresses.
 */
export async function assertSafePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL invalide.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Seuls les liens http:// et https:// sont autorisés.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Les identifiants intégrés dans l’URL ne sont pas autorisés.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Hôte réseau privé ou interne bloqué.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Adresse IP privée ou réservée bloquée.');
    }
    return parsed;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Impossible de résoudre le domaine ${host}.`);
  }

  if (!records || records.length === 0) {
    throw new Error(`Domaine introuvable : ${host}.`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Ce lien pointe vers une adresse réseau privée non autorisée.');
    }
  }
  return parsed;
}

export async function safeFetchWithRedirects(
  initialUrl: string,
  opts: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRedirects?: number;
  } = {}
): Promise<{ response: Response; finalUrl: string; cookies: string }> {
  let currentUrl = initialUrl;
  const maxRedirects = opts.maxRedirects ?? 5;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const cookieJar = new Map<string, string>();

  const collectCookies = (res: Response) => {
    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawList = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
    for (const line of rawList) {
      const firstPart = line.split(';')[0];
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx > 0) {
        cookieJar.set(firstPart.slice(0, eqIdx).trim(), firstPart.slice(eqIdx + 1).trim());
      }
    }
  };

  const buildCookieHeader = () =>
    Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertSafePublicHttpUrl(currentUrl);
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    const ck = buildCookieHeader();
    if (ck) headers.Cookie = ck;

    const res = await fetch(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    collectCookies(res);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        return { response: res, finalUrl: currentUrl, cookies: buildCookieHeader() };
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl, cookies: buildCookieHeader() };
  }

  throw new Error('Trop de redirections réseau sur ce lien.');
}

async function streamResponseToTempFile(
  res: Response,
  extHint = '.mp4',
  maxBytes = BLUW_UP_MAX_VIDEO_BYTES
): Promise<{ filePath: string; sizeBytes: number; mimeType: string }> {
  const cLen = Number(res.headers.get('content-length') || 0);
  if (cLen > maxBytes) {
    throw new Error(
      `La vidéo distante dépasse la limite de ${Math.round(maxBytes / (1024 * 1024))} Mo.`
    );
  }
  if (!res.body) {
    throw new Error('Flux vidéo distant vide.');
  }

  const tmpPath = path.join(
    os.tmpdir(),
    `bluwup-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extHint}`
  );

  let sizeBytes = 0;
  const nodeReadable = Readable.fromWeb(res.body as unknown as import('stream/web').ReadableStream);
  const ws = fs.createWriteStream(tmpPath);

  try {
    nodeReadable.on('data', (chunk: Buffer) => {
      sizeBytes += chunk.length;
      if (sizeBytes > maxBytes) {
        nodeReadable.destroy(
          new Error(
            `Vidéo trop volumineuse (> ${Math.round(maxBytes / (1024 * 1024))} Mo).`
          )
        );
      }
    });
    await pipeline(nodeReadable, ws);
    const mimeType = normalizeVideoMimeType(res.headers.get('content-type'), extHint);
    return { filePath: tmpPath, sizeBytes, mimeType };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

export async function saveRequestStreamToTempFile(
  req: Readable,
  contentTypeHeader?: string,
  fileNameHeader?: string,
  maxBytes = BLUW_UP_MAX_VIDEO_BYTES + 2 * 1024 * 1024
): Promise<{ filePath: string; sizeBytes: number; mimeType: string }> {
  const mimeType = normalizeVideoMimeType(contentTypeHeader, fileNameHeader);
  const ext = getVideoExtForMime(mimeType);

  const tmpPath = path.join(
    os.tmpdir(),
    `bluwup-up-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`
  );

  let sizeBytes = 0;
  let limitExceeded = false;

  await new Promise<void>((resolve, reject) => {
    const ws = fs.createWriteStream(tmpPath);
    const cleanupAndReject = (err: Error) => {
      try {
        ws.destroy();
      } catch {
        // Ignore
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore
      }
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      sizeBytes += chunk.length;
      if (sizeBytes > maxBytes && !limitExceeded) {
        limitExceeded = true;
        req.pause();
        cleanupAndReject(
          new Error(
            `La vidéo dépasse la limite d'envoi direct de ${Math.round(
              BLUW_UP_MAX_VIDEO_BYTES / (1024 * 1024)
            )} Mo.`
          )
        );
      }
    });

    req.on('error', (err) => cleanupAndReject(err));
    ws.on('error', (err) => cleanupAndReject(err));
    ws.on('finish', () => {
      if (!limitExceeded) resolve();
    });
    req.pipe(ws);
  });

  if (sizeBytes < 1024) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore
    }
    throw new Error('Fichier vidéo vide ou corrompu.');
  }

  return { filePath: tmpPath, sizeBytes, mimeType };
}

export async function uploadTempFileToGemini(
  ai: GoogleGenAI,
  filePath: string,
  mimeType: string,
  displayName?: string
): Promise<{ fileName: string; fileUri: string; mimeType: string }> {
  const uploaded = await ai.files.upload({
    file: filePath,
    config: {
      mimeType,
      displayName: (displayName || 'bluwup-video').slice(0, 120),
    },
  });

  if (!uploaded.name) {
    throw new Error("Échec de l'enregistrement du fichier vidéo sur le serveur d'analyse.");
  }

  let current = uploaded;
  const deadline = Date.now() + 65_000;
  while (current.state === FileState.PROCESSING && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    current = await ai.files.get({ name: uploaded.name });
  }

  if (current.state === FileState.FAILED) {
    throw new Error(
      current.error?.message ||
        'Le fichier vidéo est corrompu ou utilise un codec incompatible avec le traitement.'
    );
  }
  if (current.state !== FileState.ACTIVE || !current.uri) {
    throw new Error(
      'Le traitement de la vidéo a pris trop de temps. Essayez une vidéo plus légère ou laissez Bluw Up extraire les images clés.'
    );
  }

  return {
    fileName: current.name || uploaded.name,
    fileUri: current.uri,
    mimeType: current.mimeType || mimeType,
  };
}

export function registerUploadedVideoToken(params: {
  ownerUid: string;
  fileName: string;
  fileUri: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
}): string {
  pruneMap(uploadStore);
  const uploadToken = `bwu_${crypto.randomBytes(16).toString('hex')}`;
  uploadStore.set(uploadToken, {
    uploadToken,
    ownerUid: params.ownerUid,
    fileName: params.fileName,
    fileUri: params.fileUri,
    mimeType: params.mimeType,
    originalName: params.originalName,
    sizeBytes: params.sizeBytes,
    createdAt: Date.now(),
  });
  return uploadToken;
}

export function getUploadedVideoToken(uploadToken: string, ownerUid: string): StoredUploadEntry | null {
  pruneMap(uploadStore);
  const entry = uploadStore.get(uploadToken);
  if (!entry || entry.ownerUid !== ownerUid) return null;
  return entry;
}

export function getAnalysisContext(contextId: string, ownerUid: string): StoredContextEntry | null {
  pruneMap(contextStore);
  const entry = contextStore.get(contextId);
  if (!entry || entry.ownerUid !== ownerUid) return null;
  return entry;
}

function unescapeTikTokUrl(raw: string): string {
  return raw
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .trim();
}

function extractTikTokStreamFromHtml(html: string): string | null {
  const universalMatch = html.match(
    /<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (universalMatch?.[1]) {
    try {
      const parsed = JSON.parse(universalMatch[1]);
      const defaultScope = parsed?.__DEFAULT_SCOPE__;
      const videoDetail = defaultScope?.['webapp.video-detail']?.itemInfo?.itemStruct;
      const videoObj = videoDetail?.video;
      const candidate =
        videoObj?.downloadAddr ||
        videoObj?.playAddr ||
        videoObj?.bitrateInfo?.[0]?.PlayAddr?.UrlList?.[0];
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
        return candidate;
      }
    } catch {
      // Fallback to regex extraction below
    }
  }

  const playAddrMatch = html.match(/"(?:playAddr|downloadAddr)"\s*:\s*"(https?:[^"]+)"/i);
  if (playAddrMatch?.[1]) {
    return unescapeTikTokUrl(playAddrMatch[1]);
  }
  return null;
}

export type BluwUpErrorReasonCode =
  | 'TIKTOK_ANTI_BOT'
  | 'LINK_NO_RAW_VIDEO'
  | 'LINK_NETWORK_OR_TIMEOUT'
  | 'LINK_SSRF_BLOCKED'
  | 'VIDEO_TOO_LARGE'
  | 'CORRUPT_OR_UNSUPPORTED_CODEC'
  | 'API_KEY_MISSING'
  | 'DAILY_QUOTA'
  | 'FFMPEG_UNAVAILABLE'
  | 'UNKNOWN';

export interface ResolvedExternalVideoResult {
  ok: boolean;
  filePath?: string;
  mimeType?: string;
  sizeBytes?: number;
  verifiedMeta: {
    title?: string;
    author?: string;
    provider?: string;
  };
  errorMessage?: string;
  errorReasonCode?: BluwUpErrorReasonCode;
  errorHint?: string;
  resolverUsed?: 'external_api' | 'direct_stream' | 'tiktok_public_html' | 'none';
}

function pickVideoUrlFromResolverJson(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  const data = (p.data && typeof p.data === 'object' ? (p.data as Record<string, unknown>) : null);
  const candidates = [
    data?.hdplay,
    data?.play,
    data?.wmplay,
    data?.videoUrl,
    data?.downloadUrl,
    p.hdplay,
    p.play,
    p.videoUrl,
    p.downloadUrl,
    p.playAddr,
    p.url,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c)) {
      return c;
    }
  }
  return null;
}

export async function resolveExternalVideoSource(cleanUrl: string): Promise<ResolvedExternalVideoResult> {
  const parsed = await assertSafePublicHttpUrl(cleanUrl);
  const host = parsed.hostname.toLowerCase();
  const isTikTok =
    host === 'tiktok.com' ||
    host.endsWith('.tiktok.com');
  const isYouTube = host.includes('youtube.com') || host === 'youtu.be';
  const isVimeo = host.includes('vimeo.com');

  const verifiedMeta: ResolvedExternalVideoResult['verifiedMeta'] = {};

  // 1. Query public oEmbed metadata for verified author/title when applicable
  let oEmbedEndpoint = '';
  if (isTikTok) {
    oEmbedEndpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`;
    verifiedMeta.provider = 'TikTok';
  } else if (isYouTube) {
    oEmbedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`;
    verifiedMeta.provider = 'YouTube';
  } else if (isVimeo) {
    oEmbedEndpoint = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(cleanUrl)}`;
    verifiedMeta.provider = 'Vimeo';
  }

  if (oEmbedEndpoint) {
    try {
      const oRes = await fetch(oEmbedEndpoint, { signal: AbortSignal.timeout(6000) });
      if (oRes.ok) {
        const oj = (await oRes.json()) as Record<string, unknown>;
        if (typeof oj.title === 'string') verifiedMeta.title = oj.title.slice(0, 180);
        if (typeof oj.author_name === 'string') verifiedMeta.author = oj.author_name.slice(0, 120);
        if (typeof oj.provider_name === 'string') verifiedMeta.provider = oj.provider_name;
      }
    } catch {
      // Optional metadata lookup
    }
  }

  // 2. If an external TikTok resolver service is configured in env, query it safely first
  const resolverBaseUrl = (process.env.TIKTOK_RESOLVER_API_URL || '').trim();
  const resolverApiKey = (process.env.TIKTOK_RESOLVER_API_KEY || '').trim();
  if (isTikTok && resolverBaseUrl) {
    try {
      await assertSafePublicHttpUrl(resolverBaseUrl);
      const endpointUrl = resolverBaseUrl.includes('{url}')
        ? resolverBaseUrl.replace('{url}', encodeURIComponent(cleanUrl))
        : `${resolverBaseUrl}${resolverBaseUrl.includes('?') ? '&' : '?'}url=${encodeURIComponent(cleanUrl)}`;

      const headers: Record<string, string> = {
        Accept: 'application/json, video/*',
      };
      if (resolverApiKey) {
        headers.Authorization = `Bearer ${resolverApiKey}`;
        headers['x-api-key'] = resolverApiKey;
        headers['x-rapidapi-key'] = resolverApiKey;
      }

      const rRes = await fetch(endpointUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15_000),
      });

      if (rRes.ok) {
        const ctype = (rRes.headers.get('content-type') || '').toLowerCase();
        if (ctype.startsWith('video/')) {
          const saved = await streamResponseToTempFile(rRes, '.mp4');
          return {
            ok: true,
            filePath: saved.filePath,
            mimeType: saved.mimeType,
            sizeBytes: saved.sizeBytes,
            verifiedMeta,
            resolverUsed: 'external_api',
          };
        }
        if (ctype.includes('json')) {
          const json = await rRes.json();
          const streamUrl = pickVideoUrlFromResolverJson(json);
          if (streamUrl) {
            const { response: vidRes } = await safeFetchWithRedirects(streamUrl, {
              headers: { 'User-Agent': 'Mozilla/5.0' },
              timeoutMs: 25_000,
            });
            if (vidRes.ok && (vidRes.headers.get('content-type') || '').startsWith('video/')) {
              const saved = await streamResponseToTempFile(vidRes, '.mp4');
              return {
                ok: true,
                filePath: saved.filePath,
                mimeType: saved.mimeType,
                sizeBytes: saved.sizeBytes,
                verifiedMeta,
                resolverUsed: 'external_api',
              };
            }
          }
        }
      }
    } catch (err) {
      console.warn(
        'Bluw Up external TikTok resolver error:',
        err instanceof Error ? err.message : err
      );
    }
  }

  // 3. Direct SSRF-checked HTTP fetch (handles direct MP4/WebM/MOV URLs + public TikTok HTML/CDN when unblocked)
  try {
    const { response, finalUrl, cookies } = await safeFetchWithRedirects(cleanUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,video/*;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
      timeoutMs: 14_000,
    });

    const ctype = (response.headers.get('content-type') || '').toLowerCase();
    if (response.ok && (ctype.startsWith('video/') || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(finalUrl))) {
      const saved = await streamResponseToTempFile(response, '.mp4');
      return {
        ok: true,
        filePath: saved.filePath,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        verifiedMeta,
        resolverUsed: 'direct_stream',
      };
    }

    if (response.ok && ctype.includes('text/html')) {
      const html = (await response.text()).slice(0, 450_000);

      if (!verifiedMeta.title) {
        const tMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
        if (tMatch?.[1]) verifiedMeta.title = tMatch[1].slice(0, 180);
      }

      // Check generic og:video / twitter:player:stream / HTML5 <video><source> or TikTok hydration JSON
      let extractedStreamUrl: string | null = null;
      if (isTikTok) {
        extractedStreamUrl = extractTikTokStreamFromHtml(html);
      } else {
        const ogVid =
          html.match(/<meta[^>]+(?:property|name)=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:video(?::secure_url|:url)?["']/i) ||
          html.match(/<meta[^>]+(?:property|name)=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/<(?:video|source)[^>]+src=["']([^"']+\.(?:mp4|webm|mov)(?:\?[^"']*)?)["']/i);
        if (ogVid?.[1]) {
          try {
            const candidate = new URL(ogVid[1], finalUrl).toString();
            if (/^https?:\/\//i.test(candidate)) {
              extractedStreamUrl = candidate;
            }
          } catch {
            // Ignore malformed candidate
          }
        }
      }

      if (extractedStreamUrl) {
        const { response: vidRes } = await safeFetchWithRedirects(extractedStreamUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: isTikTok ? 'https://www.tiktok.com/' : finalUrl,
            ...(cookies ? { Cookie: cookies } : {}),
          },
          timeoutMs: 25_000,
        });
        const vType = (vidRes.headers.get('content-type') || '').toLowerCase();
        if (vidRes.ok && (vType.startsWith('video/') || vType === 'application/octet-stream')) {
          const saved = await streamResponseToTempFile(vidRes, '.mp4');
          return {
            ok: true,
            filePath: saved.filePath,
            mimeType: saved.mimeType,
            sizeBytes: saved.sizeBytes,
            verifiedMeta,
            resolverUsed: isTikTok ? 'tiktok_public_html' : 'direct_stream',
          };
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur réseau';
    const isTooLarge = /dépasse la limite|trop volumineuse/i.test(msg);
    return {
      ok: false,
      verifiedMeta,
      errorReasonCode: isTooLarge ? 'VIDEO_TOO_LARGE' : 'LINK_NETWORK_OR_TIMEOUT',
      errorMessage: `Impossible d'accéder au flux vidéo depuis ce lien : ${msg}`,
      errorHint: isTooLarge
        ? 'Réduisez la vidéo sous 100 Mo ou coupez les passages inutiles puis importez-la depuis votre galerie.'
        : 'Vérifiez que le lien est public, sans connexion requise, ou téléchargez la vidéo pour l’importer depuis votre galerie.',
      resolverUsed: 'none',
    };
  }

  // 4. Honest refusal when platform blocks raw video stream access (never fabricate analysis!)
  if (isTikTok) {
    return {
      ok: false,
      verifiedMeta,
      resolverUsed: 'none',
      errorReasonCode: 'TIKTOK_ANTI_BOT',
      errorMessage: resolverBaseUrl
        ? "TikTok a bloqué l'accès au flux vidéo de ce lien (vidéo privée, restreinte ou protégée anti-bot) et le résolveur configuré n'a pas pu la récupérer."
        : "TikTok protège le téléchargement direct de cette vidéo depuis le serveur (protection anti-bot, lien privé ou flux chiffré). Bluw Up n'invente jamais une analyse sans voir la vidéo réelle.",
      errorHint: resolverBaseUrl
        ? 'Enregistrez cette vidéo sur votre téléphone et importez-la depuis votre galerie.'
        : 'Enregistrez la vidéo depuis TikTok dans votre galerie puis importez-la ici, ou configurez TIKTOK_RESOLVER_API_URL sur le serveur.',
    };
  }

  return {
    ok: false,
    verifiedMeta,
    resolverUsed: 'none',
    errorReasonCode: 'LINK_NO_RAW_VIDEO',
    errorMessage:
      "Ce lien pointe vers une page web ou une plateforme protégée qui n'expose pas directement le fichier vidéo brut (.mp4 / .webm / .mov).",
    errorHint:
      'Utilisez un lien vidéo direct (.mp4, .webm, .mov) public ou importez directement le fichier vidéo depuis votre galerie.',
  };
}

export async function analyzeVideoWithBluwUp(params: {
  ai: GoogleGenAI;
  ownerUid: string;
  sourceType: 'upload' | 'link';
  sourceLabel: string;
  focusQuestion?: string;
  metaText: string;
  filePart?: { fileUri: string; mimeType: string };
  frames?: BluwUpFrameInput[];
  analysisCoverage: BluwUpReport['analysisCoverage'];
  limitationsNote?: string;
}): Promise<{ report: BluwUpReport; contextId: string }> {
  const parts: Part[] = [];

  if (params.filePart) {
    parts.push(createPartFromUri(params.filePart.fileUri, params.filePart.mimeType));
  }

  const validFrames: BluwUpFrameInput[] = [];
  if (Array.isArray(params.frames) && params.frames.length > 0) {
    for (const fr of params.frames.slice(0, 28)) {
      if (fr.dataUrl && fr.dataUrl.includes(',')) {
        const [meta, b64] = fr.dataUrl.split(',');
        const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
        validFrames.push(fr);
        // Only attach frame images inline if no native fileUri was passed (or attach max 4 anchors for timestamp precision)
        if (!params.filePart || validFrames.length <= 4) {
          parts.push({ text: `Repère temporel à ${fr.timestampSec.toFixed(1)}s :` });
          parts.push({ inlineData: { mimeType: mime, data: b64 } });
        }
      }
    }
  }

  if (parts.length === 0) {
    throw new Error('Aucun flux vidéo ni séquence exploitable à analyser.');
  }

  parts.push({
    text: `Données techniques vérifiées :
${params.metaText}
${params.focusQuestion ? `Question / focus prioritaire de l'utilisateur : ${params.focusQuestion}\n` : ''}

INSTRUCTIONS D'ANALYSE BLUW UP (STRICTES) :
1. Analyse réellement la vidéo, ses images, ses scènes chronologiques, les mouvements (caméra, sujets, gestes, rythme), les éléments visibles et le son (si piste vidéo complète disponible).
2. "contextAndTopic" : explique clairement le contexte global, le sujet et ce qui se passe concrètement dans la vidéo.
3. "observableErrors" : liste uniquement des erreurs RÉELLEMENT OBSERVABLES dans la vidéo (ex : cadrage coupé, surexposition, flou de mise au point, saccade, texte illisible/hors zone, faute d'orthographe à l'écran, temps mort, rupture de rythme, problème audio si audible), avec timestamp précis, catégorie, sévérité ("mineure" | "modérée" | "majeure"), description factuelle et solution concrète. Si aucune erreur majeure n'est visible, indique uniquement de légères pistes ou un tableau vide sans rien inventer.
4. "scenes" : découpage chronologique de 3 à 10 scènes réellement observées avec "timestamp", "title", "visualNotes" (éléments visibles), "movementNotes" (mouvements caméra/sujets/actions), et "transitionNotes".
5. "strengths", "weaknesses", "improvements" : concrets, actionnables, ancrés dans ce qui a été vu.
6. NE JAMAIS INVENTER de statistiques (vues, likes, partages) ni de scènes absentes de la vidéo.
7. Réponds en français au format JSON strict conforme au schéma.`,
  });

  const response = await params.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction:
        "Tu es Bluw Up, l'intelligence artificielle experte en analyse vidéo multimodale intégrée à PRUNELLE. Tu observes avec rigueur les scènes, mouvements, éléments visuels, erreurs techniques/éditoriales et contexte narratif. Tu es honnête : tu ne décris que ce qui est réellement présent dans la vidéo fournie.",
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          sourceLabel: { type: Type.STRING },
          contextAndTopic: { type: Type.STRING },
          overallScore: { type: Type.NUMBER },
          summary: { type: Type.STRING },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          observableErrors: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                timestamp: { type: Type.STRING },
                category: { type: Type.STRING },
                severity: { type: Type.STRING, enum: ['mineure', 'modérée', 'majeure'] },
                description: { type: Type.STRING },
                fixSuggestion: { type: Type.STRING },
              },
              required: ['timestamp', 'category', 'severity', 'description', 'fixSuggestion'],
            },
          },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                timestamp: { type: Type.STRING },
                title: { type: Type.STRING },
                visualNotes: { type: Type.STRING },
                movementNotes: { type: Type.STRING },
                transitionNotes: { type: Type.STRING },
              },
              required: ['timestamp', 'title', 'visualNotes', 'movementNotes', 'transitionNotes'],
            },
          },
          pacingAndEditing: { type: Type.STRING },
          visualQuality: { type: Type.STRING },
          hookAnalysis: { type: Type.STRING },
          improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedHashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
          conclusion: { type: Type.STRING },
          limitationsNote: { type: Type.STRING },
        },
        required: [
          'title',
          'sourceLabel',
          'contextAndTopic',
          'overallScore',
          'summary',
          'strengths',
          'weaknesses',
          'observableErrors',
          'scenes',
          'pacingAndEditing',
          'visualQuality',
          'hookAnalysis',
          'improvements',
          'suggestedHashtags',
          'conclusion',
        ],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as Partial<BluwUpReport>;
  const report: BluwUpReport = {
    title: parsed.title || 'Analyse Bluw Up',
    sourceLabel: parsed.sourceLabel || params.sourceLabel,
    analysisCoverage: params.analysisCoverage,
    contextAndTopic: parsed.contextAndTopic || parsed.summary || '',
    overallScore: Math.max(0, Math.min(100, Math.round(Number(parsed.overallScore) || 0))),
    summary: parsed.summary || '',
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
    weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
    observableErrors: Array.isArray(parsed.observableErrors) ? parsed.observableErrors : [],
    scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
    pacingAndEditing: parsed.pacingAndEditing || '',
    visualQuality: parsed.visualQuality || '',
    hookAnalysis: parsed.hookAnalysis || '',
    improvements: Array.isArray(parsed.improvements) ? parsed.improvements : [],
    suggestedHashtags: Array.isArray(parsed.suggestedHashtags) ? parsed.suggestedHashtags : [],
    conclusion: parsed.conclusion || '',
    limitationsNote: params.limitationsNote || parsed.limitationsNote || undefined,
  };

  pruneMap(contextStore);
  const contextId = `bwc_${crypto.randomBytes(16).toString('hex')}`;
  contextStore.set(contextId, {
    contextId,
    ownerUid: params.ownerUid,
    fileUri: params.filePart?.fileUri,
    mimeType: params.filePart?.mimeType,
    frames: params.filePart ? undefined : validFrames.slice(0, 16),
    sourceLabel: params.sourceLabel,
    report,
    createdAt: Date.now(),
  });

  return { report, contextId };
}

export async function askVideoQuestionWithBluwUp(params: {
  ai: GoogleGenAI;
  ownerUid: string;
  contextId?: string;
  question: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  fallbackReport?: Partial<BluwUpReport>;
}): Promise<{ answer: string; groundedInMedia: boolean }> {
  const ctx = params.contextId ? getAnalysisContext(params.contextId, params.ownerUid) : null;
  const parts: Part[] = [];
  let groundedInMedia = false;

  if (ctx?.fileUri && ctx.mimeType) {
    parts.push(createPartFromUri(ctx.fileUri, ctx.mimeType));
    groundedInMedia = true;
  } else if (ctx?.frames && ctx.frames.length > 0) {
    for (const fr of ctx.frames.slice(0, 16)) {
      if (fr.dataUrl && fr.dataUrl.includes(',')) {
        const [meta, b64] = fr.dataUrl.split(',');
        const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
        parts.push({ text: `Image extraite à ${fr.timestampSec.toFixed(1)}s :` });
        parts.push({ inlineData: { mimeType: mime, data: b64 } });
        groundedInMedia = true;
      }
    }
  }

  const reportContext = ctx?.report || params.fallbackReport;
  if (!groundedInMedia && !reportContext) {
    throw new Error(
      "Le contexte de cette vidéo n'est plus en mémoire serveur. Relancez l'analyse pour poser des questions directes sur le flux vidéo."
    );
  }

  const historyLines = (params.history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Bluw Up'} : ${m.text.slice(0, 600)}`)
    .join('\n');

  const reportSummaryText = reportContext
    ? JSON.stringify({
        title: reportContext.title,
        contextAndTopic: reportContext.contextAndTopic,
        summary: reportContext.summary,
        observableErrors: reportContext.observableErrors,
        scenes: reportContext.scenes,
        improvements: reportContext.improvements,
      }).slice(0, 12_000)
    : '';

  parts.push({
    text: `${
      groundedInMedia
        ? 'Tu as accès directement au média vidéo/images de cette session.'
        : "Note : le fichier vidéo brut a expiré du cache temporaire serveur ; tu réponds uniquement à partir du rapport structuré enregistré ci-dessous et tu le précises honnêtement si une vérification pixel/audio fine est demandée."
    }

Rapport d'analyse associé :
${reportSummaryText}

${historyLines ? `Historique récent de l'échange :\n${historyLines}\n` : ''}
Question de l'utilisateur : ${params.question}

Réponds en français de façon directe, précise et utile. Cite des timestamps ou éléments concrets observés. Si quelque chose n'est ni visible ni audible dans les données disponibles, dis-le franchement sans rien inventer.`,
  });

  const response = await params.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction:
        "Tu es Bluw Up, l'IA d'analyse vidéo de PRUNELLE. Tu réponds aux questions de l'utilisateur sur la vidéo analysée avec exactitude, pédagogie et honnêteté absolue.",
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return {
    answer: (response.text || '').trim() || "Je n'ai pas pu formuler de réponse sur cette séquence.",
    groundedInMedia,
  };
}

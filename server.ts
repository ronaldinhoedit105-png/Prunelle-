import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { promisify } from 'util';
import { WebSocketServer, WebSocket } from 'ws';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { GoogleGenAI, Modality, ThinkingLevel, Type, type Session, type Tool } from '@google/genai';
import {
  AsyncCircuitBreaker,
  BoundedRateLimiter,
  DailyUserQuotaGuard,
  getEventLoopLagStats,
  getIceServersConfig,
  gzipResponseMiddleware,
  isTurnConfigured,
  verifyFirebaseIdToken,
  verifyFirebaseIdTokenDetailed,
  WsRoomHub,
  type ScaleClientSocket,
} from './server/scaleInfra.ts';

const execFileAsync = promisify(execFile);
import {
  analyzeVideoWithBluwUp,
  askVideoQuestionWithBluwUp,
  assertSafePublicHttpUrl,
  getUploadedVideoToken,
  getVideoExtForMime,
  normalizeVideoMimeType,
  registerUploadedVideoToken,
  resolveExternalVideoSource,
  safeFetchWithRedirects,
  saveRequestStreamToTempFile,
  uploadTempFileToGemini,
} from './server/bluwUpService.ts';
import { ScheduledMessagesService } from './server/scheduledMessagesService.ts';
import {
  analyzePedagogicalRequest,
  computeServerBoardCacheKey,
  generateVerifiedLiaBoard,
  LIA_BOARD_SCHEMA,
  type BoardHistoryTurn,
  type LiaBoardComplexityServer,
  type LiaBoardPayloadServer,
} from './server/liaBoardService.ts';
import {
  LIA_OFFLINE_MODELS,
  getOfflineModelSpec,
  isValidKnowledgePackId,
} from './src/lib/liaOfflineCatalog.ts';
import {
  buildKnowledgePackBundle,
  getAllKnowledgePackSummaries,
} from './server/liaOfflinePacks.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

let cachedAi: GoogleGenAI | null = null;
let cachedAiBeta: GoogleGenAI | null = null;
let cachedAiAlpha: GoogleGenAI | null = null;

function getAi(): GoogleGenAI {
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

function getAiBeta(): GoogleGenAI {
  if (!cachedAiBeta) {
    cachedAiBeta = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiBeta;
}

function getAiAlpha(): GoogleGenAI {
  if (!cachedAiAlpha) {
    cachedAiAlpha = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        apiVersion: 'v1alpha',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiAlpha;
}

const firebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
) as {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
};

const EXTRA_AUTH_HOSTS: Set<string> = (() => {
  const hosts = new Set<string>();
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      const u = new URL(appUrl.startsWith('http') ? appUrl : `https://${appUrl}`);
      if (u.hostname) hosts.add(u.hostname.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }
  const extraRaw = (process.env.PUBLIC_AUTH_HOSTS || '').trim();
  if (extraRaw) {
    for (const item of extraRaw.split(',')) {
      const h = item.split(':')[0].trim().toLowerCase();
      if (h) hosts.add(h);
    }
  }
  return hosts;
})();

function isAllowedSameOriginAuthHost(hostOrHostname: string): boolean {
  const hostname = hostOrHostname.split(':')[0].trim().toLowerCase();
  return (
    hostname.endsWith('.run.app') ||
    hostname === 'prunelle.ai.studio' ||
    hostname.endsWith('.firebaseapp.com') ||
    hostname.endsWith('.web.app') ||
    EXTRA_AUTH_HOSTS.has(hostname)
  );
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

let isServerDraining = false;

const serverErrorTelemetry = {
  total5xx: 0,
  unhandledRejections: 0,
  uncaughtExceptions: 0,
  lastErrorAt: null as string | null,
  lastErrorMessage: null as string | null,
  lastErrorPath: null as string | null,
};

function recordServerError(source: string, err: unknown, reqPath?: string): void {
  serverErrorTelemetry.lastErrorAt = new Date().toISOString();
  serverErrorTelemetry.lastErrorMessage =
    (err instanceof Error ? err.message : String(err || source)).slice(0, 220);
  if (reqPath) {
    serverErrorTelemetry.lastErrorPath = reqPath.slice(0, 160);
  }
}

const generalApiLimiter = new BoundedRateLimiter({
  name: 'api_general',
  windowMs: 60_000,
  maxRequests: 240,
  skip: (req) => req.path === '/api/health' || req.path === '/api/ready',
});

const aiApiLimiter = new BoundedRateLimiter({
  name: 'api_ai',
  windowMs: 60_000,
  maxRequests: 45,
});

const geminiCircuitBreaker = new AsyncCircuitBreaker({
  failureThreshold: 8,
  cooldownMs: 15_000,
  maxConcurrent: 120,
});

const bluwUpDailyQuotaGuard = new DailyUserQuotaGuard(10, 100_000);

const phoneHashLimiter = new BoundedRateLimiter({
  name: 'api_phone_hash',
  windowMs: 5 * 60_000,
  maxRequests: 45,
});

const phoneHashUserLimiter = new BoundedRateLimiter({
  name: 'api_phone_hash_user',
  windowMs: 5 * 60_000,
  maxRequests: 30,
});

function getPhoneHashSecret(): string {
  const configured = (process.env.PHONE_HASH_SECRET || '').trim();
  if (configured.length >= 16) return configured;
  return crypto
    .createHash('sha256')
    .update(
      `${firebaseAppletConfig.projectId}:${firebaseAppletConfig.appId}:${
        firebaseAppletConfig.firestoreDatabaseId || '(default)'
      }:prunelle-phone-directory-v1`
    )
    .digest('hex');
}

function computePhoneDirectoryHash(e164Phone: string): string {
  return crypto
    .createHmac('sha256', getPhoneHashSecret())
    .update(e164Phone)
    .digest('hex');
}

interface AuthedRequest extends Request {
  authUid?: string;
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentification Firebase requise (jeton manquant).' });
    return;
  }
  const verified = await verifyFirebaseIdTokenDetailed(token, firebaseAppletConfig.projectId);
  if (!verified.ok) {
    if (verified.reason === 'cert_unavailable') {
      res.status(503).json({
        error: "Service de vérification Firebase momentanément indisponible. Réessayez dans un instant.",
      });
      return;
    }
    res.status(401).json({ error: 'Session expirée ou jeton Firebase invalide.' });
    return;
  }
  req.authUid = verified.user.uid;
  next();
}

const wsRoomHub = new WsRoomHub();

const scheduledMessagesService = new ScheduledMessagesService({
  onDueDispatch: (item) => {
    wsRoomHub.sendToUser(item.ownerId, {
      type: 'scheduled_dispatch',
      item,
      ts: Date.now(),
    });
  },
  onPersistError: (err) => {
    console.error('ScheduledMessagesService persistence error:', err);
  },
});

const CAPACITOR_ALLOWED_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

// Security & proxy headers (preserving iframe embedding compatibility for AI Studio)
// IMPORTANT: Never set Cross-Origin-Opener-Policy on /__/auth/* or /__/firebase/*.
// When PRUNELLE runs inside AI Studio's cross-origin iframe, sending COOP: same-origin-allow-popups
// on the /__/auth/handler popup makes Chrome sever window.opener to null (cross-origin to the
// top-level AI Studio frame), breaking Firebase's gapi.iframes postMessage relay and causing
// "auth/popup-closed-by-user" ("Fenêtre de connexion fermée avant la fin.").
app.use((req, res, next) => {
  const isFirebaseAuthHelperRoute =
    req.path.startsWith('/__/auth/') ||
    req.path.startsWith('/__/firebase/') ||
    req.path === '/__/auth' ||
    req.path === '/__/firebase';
  if (!isFirebaseAuthHelperRoute) {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), payment=()');

  const reqOrigin = req.get('origin');
  if (reqOrigin && CAPACITOR_ALLOWED_ORIGINS.has(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-File-Name, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
});

app.use('/api', (req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 500) {
      serverErrorTelemetry.total5xx += 1;
      serverErrorTelemetry.lastErrorAt = new Date().toISOString();
      serverErrorTelemetry.lastErrorPath = req.path.slice(0, 160);
    }
  });
  next();
});
app.use(gzipResponseMiddleware);
app.use('/api', generalApiLimiter.middleware());
app.use(['/api/lia', '/api/ai', '/api/vision', '/api/bluwup'], aiApiLimiter.middleware());

// Service Worker precache asset manifest (lists essential immutable shell chunks, skipping heavy lazy tabs)
app.get('/api/sw-precache-manifest', (_req, res) => {
  try {
    const assetsDir = path.join(__dirname, 'dist', 'assets');
    if (!fs.existsSync(assetsDir)) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ assets: [] });
      return;
    }
    const heavyOptionalPrefixes = [
      'vendor-three',
      'vendor-charts',
      'vendor-pdf',
      'vendor-lottie',
      'LiaAssistant',
      'PrunelleVision',
      'PersonalVault',
      'StatusesAndChannels',
      'BirthdayCelebration',
    ];
    const entries = fs.readdirSync(assetsDir);
    const assets = entries
      .filter(
        (f) =>
          /\.(js|css)$/i.test(f) &&
          !f.endsWith('.map') &&
          !heavyOptionalPrefixes.some((p) => f.includes(p))
      )
      .slice(0, 14)
      .map((f) => `/assets/${f}`);
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ assets });
  } catch {
    res.json({ assets: [] });
  }
});

// Serve dynamic /__/firebase/init.json for same-origin Firebase Auth handler.js
app.get('/__/firebase/init.json', (req, res) => {
  const forwardedHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const effectiveAuthDomain =
    forwardedHost && isAllowedSameOriginAuthHost(forwardedHost)
      ? forwardedHost
      : firebaseAppletConfig.authDomain;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ...firebaseAppletConfig,
    authDomain: effectiveAuthDomain,
  });
});

// Serve Android Digital Asset Links (/.well-known/assetlinks.json) for TWA / App Links APK verification
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const pkg = (process.env.ANDROID_PACKAGE_NAME || '').trim();
  const shaRaw = (process.env.ANDROID_SHA256_FINGERPRINT || '').trim();
  const fingerprints = shaRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');

  if (!pkg || fingerprints.length === 0) {
    res.json([]);
    return;
  }

  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ]);
});

// Same-origin reverse proxy for /__/auth/* (prevents cross-origin sessionStorage/IndexedDB partitioning
// that triggers "Unable to process request due to missing initial state" on Android/iOS/Chrome)
app.all('/__/auth/*', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  try {
    const targetUrl = `https://${firebaseAppletConfig.authDomain}${req.originalUrl}`;
    const upstreamHeaders: Record<string, string> = {};
    for (const [key, val] of Object.entries(req.headers)) {
      if (!val) continue;
      const lower = key.toLowerCase();
      if (
        lower === 'host' ||
        lower === 'connection' ||
        lower === 'content-length' ||
        lower === 'accept-encoding' ||
        lower.startsWith('x-forwarded-')
      ) {
        continue;
      }
      upstreamHeaders[key] = Array.isArray(val) ? val.join(', ') : val;
    }
    upstreamHeaders['host'] = firebaseAppletConfig.authDomain;

    const body =
      req.method !== 'GET' && req.method !== 'HEAD' && Buffer.isBuffer(req.body) && req.body.length > 0
        ? new Uint8Array(req.body)
        : undefined;

    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: upstreamHeaders,
      body,
      redirect: 'manual',
    });

    res.status(upstream.status);
    res.removeHeader('Cross-Origin-Opener-Policy');
    res.removeHeader('Cross-Origin-Embedder-Policy');
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (
        lower === 'content-encoding' ||
        lower === 'content-length' ||
        lower === 'transfer-encoding' ||
        lower === 'connection' ||
        lower === 'set-cookie' ||
        lower === 'cross-origin-opener-policy' ||
        lower === 'cross-origin-embedder-policy'
      ) {
        return;
      }
      res.setHeader(key, value);
    });
    const getSetCookie = (upstream.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof getSetCookie === 'function') {
      const cookies = getSetCookie.call(upstream.headers);
      if (cookies.length > 0) {
        res.setHeader('set-cookie', cookies);
      }
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (err) {
    console.error('Firebase /__/auth proxy error:', err);
    res.status(502).send('Firebase Auth proxy unavailable');
  }
});

// BLUW UP — Authenticated Streaming Video Upload (up to 100 MB raw binary stream -> FFmpeg normalization when needed -> Gemini Files API)
// Registered before express.json() so binary video streams bypass JSON parsing.
const BLUW_UP_TRANSCODE_FIRST_MIMES = new Set([
  'video/x-matroska',
  'video/x-msvideo',
  'video/3gpp',
  'video/3gpp2',
  'video/ogg',
  'video/mpeg',
]);

app.post('/api/bluwup/upload', requireFirebaseAuth, async (req: AuthedRequest, res) => {
  let tempFilePath: string | null = null;
  let transcodedPath: string | null = null;
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: "La clé API Gemini n'est pas configurée sur le serveur." });
      return;
    }
    const rawHeaderName = req.get('x-file-name') || 'video.mp4';
    let decodedName = 'video.mp4';
    try {
      decodedName = decodeURIComponent(rawHeaderName).slice(0, 120);
    } catch {
      decodedName = rawHeaderName.slice(0, 120);
    }
    const saved = await saveRequestStreamToTempFile(
      req,
      req.get('content-type') || 'video/mp4',
      decodedName
    );
    tempFilePath = saved.filePath;

    const probe = await probeMediaWithFfprobe(saved.filePath);
    let uploadSourcePath = saved.filePath;
    let uploadMime = saved.mimeType;
    let finalSizeBytes = saved.sizeBytes;
    let transcoded = false;

    const needsPreTranscode =
      BLUW_UP_TRANSCODE_FIRST_MIMES.has(saved.mimeType) ||
      (probe !== null &&
        probe.videoCodec !== '' &&
        probe.videoCodec !== 'h264' &&
        probe.videoCodec !== 'vp8' &&
        probe.videoCodec !== 'vp9');

    if (needsPreTranscode) {
      transcodedPath = path.join(
        os.tmpdir(),
        `bluwup-mp4-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.mp4`
      );
      await transcodeBluwUpVideoToMp4WithFfmpeg(saved.filePath, transcodedPath);
      if (fs.existsSync(transcodedPath) && fs.statSync(transcodedPath).size > 0) {
        uploadSourcePath = transcodedPath;
        uploadMime = 'video/mp4';
        finalSizeBytes = fs.statSync(transcodedPath).size;
        transcoded = true;
      }
    }

    let uploaded: { fileName: string; fileUri: string; mimeType: string };
    try {
      uploaded = await geminiCircuitBreaker.execute(() =>
        uploadTempFileToGemini(getAi(), uploadSourcePath, uploadMime, decodedName)
      );
    } catch (firstUploadErr) {
      if (!transcoded) {
        transcodedPath = path.join(
          os.tmpdir(),
          `bluwup-mp4-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.mp4`
        );
        await transcodeBluwUpVideoToMp4WithFfmpeg(saved.filePath, transcodedPath);
        if (!fs.existsSync(transcodedPath) || fs.statSync(transcodedPath).size === 0) {
          throw firstUploadErr;
        }
        uploadSourcePath = transcodedPath;
        uploadMime = 'video/mp4';
        finalSizeBytes = fs.statSync(transcodedPath).size;
        transcoded = true;
        uploaded = await geminiCircuitBreaker.execute(() =>
          uploadTempFileToGemini(getAi(), uploadSourcePath, uploadMime, decodedName)
        );
      } else {
        throw firstUploadErr;
      }
    }

    const uploadToken = registerUploadedVideoToken({
      ownerUid: req.authUid!,
      fileName: uploaded.fileName,
      fileUri: uploaded.fileUri,
      mimeType: uploaded.mimeType,
      originalName: decodedName,
      sizeBytes: finalSizeBytes,
    });

    res.json({
      uploadToken,
      mimeType: uploaded.mimeType,
      sizeBytes: finalSizeBytes,
      originalName: decodedName,
      transcoded,
      durationSec: probe?.durationSec || 0,
      width: probe?.width || 0,
      height: probe?.height || 0,
      hasAudio: probe ? probe.audioCodec !== '' : true,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Échec de l'envoi vidéo vers Bluw Up.";
    console.error('BLUW UP /api/bluwup/upload error:', err);
    res.status(400).json({ error: message });
  } finally {
    for (const p of [tempFilePath, transcodedPath]) {
      if (p) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // Ignore temp file cleanup error
        }
      }
    }
  }
});

const PRUNELLE_MEDIA_DIR = path.join(os.tmpdir(), 'prunelle-media-uploads');
const PRUNELLE_MEDIA_MAX_BYTES = 35 * 1024 * 1024; // 35 MB max per uploaded status/chat video or image
const PRUNELLE_MEDIA_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours (covers 24h statuses + channels)
const PRUNELLE_MEDIA_MAX_DISK_BYTES = 450 * 1024 * 1024; // 450 MB bounded disk quota

const SAFE_UPLOAD_MEDIA_MIMES = new Map<string, string>([
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/webp', 'image/webp'],
  ['image/gif', 'image/gif'],
  ['video/mp4', 'video/mp4'],
  ['video/webm', 'video/webm'],
  ['video/quicktime', 'video/quicktime'],
  ['video/x-m4v', 'video/x-m4v'],
  ['video/3gpp', 'video/3gpp'],
  ['video/3gpp2', 'video/3gpp2'],
  ['video/x-matroska', 'video/x-matroska'],
  ['video/ogg', 'video/ogg'],
  ['video/mpeg', 'video/mpeg'],
  ['video/x-msvideo', 'video/x-msvideo'],
  ['audio/mpeg', 'audio/mpeg'],
  ['audio/mp4', 'audio/mp4'],
  ['audio/webm', 'audio/webm'],
  ['audio/ogg', 'audio/ogg'],
]);

interface StoredMediaMeta {
  id: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  ownerUid: string;
  createdAt: number;
  hasPoster?: boolean;
  transcoded?: boolean;
}

const storedMediaMetaCache = new Map<string, StoredMediaMeta>();

function ensureMediaUploadDir(): void {
  if (!fs.existsSync(PRUNELLE_MEDIA_DIR)) {
    fs.mkdirSync(PRUNELLE_MEDIA_DIR, { recursive: true });
  }
}

function inferSafeUploadMediaMime(rawHeader?: string, fileName?: string): string | null {
  const base = (rawHeader || '').split(';')[0].trim().toLowerCase();
  const mapped = SAFE_UPLOAD_MEDIA_MIMES.get(base);
  if (mapped) return mapped;

  const ext = (fileName || '').split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === '3gp' || ext === '3gpp') return 'video/3gpp';
  if (ext === '3g2') return 'video/3gpp2';
  if (ext === 'mkv') return 'video/x-matroska';
  if (ext === 'ogv') return 'video/ogg';
  if (ext === 'avi') return 'video/x-msvideo';
  if (ext === 'mpeg' || ext === 'mpg') return 'video/mpeg';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a') return 'audio/mp4';
  if (ext === 'ogg') return 'audio/ogg';
  return null;
}

function sniffMediaMimeFromFileHead(filePath: string): string | null {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return null;

    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'AVI '
    ) {
      return 'video/x-msvideo';
    }
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return buf.toString('latin1', 0, bytesRead).includes('webm')
        ? 'video/webm'
        : 'video/x-matroska';
    }
    if (bytesRead >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
      if (brand.startsWith('3gp') || brand.startsWith('3g2')) return 'video/3gpp';
      if (brand === 'qt  ') return 'video/quicktime';
      if (brand.startsWith('m4a')) return 'audio/mp4';
      return 'video/mp4';
    }
    if (buf.subarray(0, 4).toString('ascii') === 'OggS') return 'video/ogg';
    if (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
      return 'audio/mpeg';
    }
  } catch {
    // Ignore file read errors during sniff
  }
  return null;
}

interface ProbeVideoSummary {
  formatName: string;
  durationSec: number;
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
}

async function probeMediaWithFfprobe(filePath: string): Promise<ProbeVideoSummary | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=format_name,duration:stream=codec_type,codec_name,width,height',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 6500, maxBuffer: 512 * 1024 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
    };
    const vStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const aStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    if (!vStream) return null;
    return {
      formatName: String(parsed.format?.format_name || '').toLowerCase(),
      durationSec: Number(parsed.format?.duration || 0) || 0,
      videoCodec: String(vStream.codec_name || '').toLowerCase(),
      audioCodec: String(aStream?.codec_name || '').toLowerCase(),
      width: Number(vStream.width || 0) || 0,
      height: Number(vStream.height || 0) || 0,
    };
  } catch {
    return null;
  }
}

async function transcodeStatusVideoWithFfmpeg(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-sn',
      '-dn',
      '-t',
      '60',
      '-vf',
      "scale='min(720,iw)':-2",
      '-c:v',
      'libx264',
      '-profile:v',
      'baseline',
      '-level',
      '3.1',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 45_000, maxBuffer: 2 * 1024 * 1024 }
  );
}

async function transcodeBluwUpVideoToMp4WithFfmpeg(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-sn',
      '-dn',
      '-t',
      '180',
      '-vf',
      "scale='min(720,iw)':-2",
      '-c:v',
      'libx264',
      '-profile:v',
      'baseline',
      '-level',
      '3.1',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-crf',
      '25',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }
  );
}

async function extractVideoPosterFrame(videoPath: string, posterPath: string): Promise<boolean> {
  const attempts: string[][] = [
    ['-y', '-ss', '0.3', '-i', videoPath, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '4', posterPath],
    ['-y', '-ss', '0', '-i', videoPath, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '4', posterPath],
  ];
  for (const args of attempts) {
    try {
      await execFileAsync('ffmpeg', args, { timeout: 8000, maxBuffer: 512 * 1024 });
      if (fs.existsSync(posterPath) && fs.statSync(posterPath).size > 0) {
        return true;
      }
    } catch {
      // Try second seek point
    }
  }
  return false;
}

function pruneMediaUploadDir(): void {
  try {
    ensureMediaUploadDir();
    const now = Date.now();
    // Clean any orphaned .raw or .tmp.mp4 older than 10 minutes
    for (const f of fs.readdirSync(PRUNELLE_MEDIA_DIR)) {
      if (f.endsWith('.raw') || f.endsWith('.tmp.mp4')) {
        const full = path.join(PRUNELLE_MEDIA_DIR, f);
        try {
          if (now - fs.statSync(full).mtimeMs > 10 * 60_000) fs.unlinkSync(full);
        } catch {
          // Ignore
        }
      }
    }

    const entries = fs
      .readdirSync(PRUNELLE_MEDIA_DIR)
      .filter((f) => f.endsWith('.bin'))
      .map((f) => {
        const id = f.slice(0, -4);
        const full = path.join(PRUNELLE_MEDIA_DIR, f);
        const stat = fs.statSync(full);
        return {
          id,
          binPath: full,
          metaPath: path.join(PRUNELLE_MEDIA_DIR, `${id}.meta.json`),
          posterPath: path.join(PRUNELLE_MEDIA_DIR, `${id}.poster.jpg`),
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    let totalBytes = entries.reduce((sum, item) => sum + item.size, 0);

    for (const entry of entries) {
      const expired = now - entry.mtimeMs > PRUNELLE_MEDIA_TTL_MS;
      if (expired || totalBytes > PRUNELLE_MEDIA_MAX_DISK_BYTES) {
        try {
          if (fs.existsSync(entry.binPath)) fs.unlinkSync(entry.binPath);
          if (fs.existsSync(entry.metaPath)) fs.unlinkSync(entry.metaPath);
          if (fs.existsSync(entry.posterPath)) fs.unlinkSync(entry.posterPath);
        } catch {
          // Ignore individual cleanup failures
        }
        storedMediaMetaCache.delete(entry.id);
        totalBytes -= entry.size;
      }
    }
  } catch {
    // Ignore disk prune errors
  }
}

// Authenticated Status/Chat Media Upload Relay (images untouched + server-side FFmpeg compression/transcoding fallback for Android videos)
app.post('/api/media/upload', requireFirebaseAuth, async (req: AuthedRequest, res) => {
  ensureMediaUploadDir();
  pruneMediaUploadDir();

  const rawHeaderName = req.get('x-file-name') || 'media';
  let decodedName = 'media';
  try {
    decodedName = decodeURIComponent(rawHeaderName).replace(/[^\w.\-() ]+/g, '_').slice(0, 120);
  } catch {
    decodedName = 'media';
  }

  const rawHeaderMime = (req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const isGenericOctetHeader =
    !rawHeaderMime ||
    rawHeaderMime === 'application/octet-stream' ||
    rawHeaderMime === 'binary/octet-stream';
  let mimeType = inferSafeUploadMediaMime(rawHeaderMime, decodedName);

  if (!mimeType && !isGenericOctetHeader) {
    res.status(415).json({
      error:
        'Format de fichier non pris en charge. Utilisez une photo (JPEG, PNG, WebP, GIF) ou une vidéo (MP4, WebM, MOV, 3GP, MKV).',
    });
    return;
  }

  const contentLength = Number(req.get('content-length') || '0');
  if (contentLength > PRUNELLE_MEDIA_MAX_BYTES) {
    res.status(413).json({
      error: 'Le fichier dépasse la taille maximale autorisée (35 Mo).',
    });
    return;
  }

  const mediaId = `med_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const rawPath = path.join(PRUNELLE_MEDIA_DIR, `${mediaId}.raw`);
  const transcodeOutPath = path.join(PRUNELLE_MEDIA_DIR, `${mediaId}.tmp.mp4`);
  const binPath = path.join(PRUNELLE_MEDIA_DIR, `${mediaId}.bin`);
  const metaPath = path.join(PRUNELLE_MEDIA_DIR, `${mediaId}.meta.json`);
  const posterPath = path.join(PRUNELLE_MEDIA_DIR, `${mediaId}.poster.jpg`);
  const writeStream = fs.createWriteStream(rawPath);

  let sizeBytes = 0;
  let aborted = false;

  const cleanupFailed = () => {
    try {
      writeStream.destroy();
    } catch {
      // Ignore
    }
    for (const p of [rawPath, transcodeOutPath, binPath, metaPath, posterPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore
      }
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        sizeBytes += chunk.length;
        if (sizeBytes > PRUNELLE_MEDIA_MAX_BYTES) {
          aborted = true;
          reject(new Error('Le fichier dépasse la taille maximale autorisée (35 Mo).'));
          return;
        }
        if (!writeStream.write(chunk)) {
          req.pause();
          writeStream.once('drain', () => {
            if (!aborted) req.resume();
          });
        }
      });
      req.on('end', () => {
        if (aborted) return;
        writeStream.end(() => resolve());
      });
      req.on('error', (err) => {
        if (aborted) return;
        aborted = true;
        reject(err);
      });
      writeStream.on('error', (err) => {
        if (aborted) return;
        aborted = true;
        reject(err);
      });
    });

    if (sizeBytes === 0) {
      cleanupFailed();
      res.status(400).json({ error: 'Le fichier reçu est vide.' });
      return;
    }

    if (!mimeType) {
      mimeType = sniffMediaMimeFromFileHead(rawPath);
    }
    if (!mimeType) {
      cleanupFailed();
      res.status(415).json({
        error:
          'Format de fichier non reconnu. Sélectionnez une photo (JPEG, PNG, WebP) ou une vidéo valide (MP4, MOV, 3GP, MKV, WebM).',
      });
      return;
    }

    let finalMimeType = mimeType;
    let finalSizeBytes = sizeBytes;
    let transcoded = false;
    let hasPoster = false;

    if (mimeType.startsWith('video/')) {
      const probe = await probeMediaWithFfprobe(rawPath);
      if (!probe) {
        cleanupFailed();
        res.status(422).json({
          error:
            'Ce fichier vidéo ne peut pas être décodé. Essayez une autre vidéo depuis votre galerie.',
        });
        return;
      }

      const isAlreadyCompactWebMp4 =
        (mimeType === 'video/mp4' || probe.formatName.includes('mp4')) &&
        probe.videoCodec === 'h264' &&
        (probe.audioCodec === '' || probe.audioCodec === 'aac' || probe.audioCodec === 'mp3') &&
        probe.width <= 1080 &&
        probe.durationSec <= 62 &&
        sizeBytes <= 8 * 1024 * 1024;
      const isAlreadyCompactWebm =
        mimeType === 'video/webm' &&
        (probe.videoCodec === 'vp8' || probe.videoCodec === 'vp9') &&
        probe.width <= 1080 &&
        probe.durationSec <= 62 &&
        sizeBytes <= 8 * 1024 * 1024;

      if (isAlreadyCompactWebMp4 || isAlreadyCompactWebm) {
        fs.renameSync(rawPath, binPath);
        finalMimeType = isAlreadyCompactWebm ? 'video/webm' : 'video/mp4';
      } else {
        try {
          await transcodeStatusVideoWithFfmpeg(rawPath, transcodeOutPath);
          if (!fs.existsSync(transcodeOutPath) || fs.statSync(transcodeOutPath).size === 0) {
            throw new Error('Transcodage FFmpeg vide.');
          }
          fs.renameSync(transcodeOutPath, binPath);
          if (fs.existsSync(rawPath)) fs.unlinkSync(rawPath);
          finalMimeType = 'video/mp4';
          finalSizeBytes = fs.statSync(binPath).size;
          transcoded = true;
        } catch (ffmpegErr) {
          console.error('FFmpeg status video transcode error:', ffmpegErr);
          cleanupFailed();
          res.status(422).json({
            error:
              'La conversion de cette vidéo sur le serveur a échoué. Vérifiez que la vidéo n’est pas corrompue.',
          });
          return;
        }
      }

      hasPoster = await extractVideoPosterFrame(binPath, posterPath);
    } else {
      fs.renameSync(rawPath, binPath);
    }

    const meta: StoredMediaMeta = {
      id: mediaId,
      mimeType: finalMimeType,
      sizeBytes: finalSizeBytes,
      originalName: decodedName,
      ownerUid: req.authUid!,
      createdAt: Date.now(),
      hasPoster,
      transcoded,
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
    storedMediaMetaCache.set(mediaId, meta);

    res.json({
      mediaId,
      url: `/api/media/${mediaId}`,
      posterUrl: hasPoster ? `/api/media/${mediaId}/poster` : undefined,
      mimeType: finalMimeType,
      sizeBytes: finalSizeBytes,
      transcoded,
    });
  } catch (err: unknown) {
    cleanupFailed();
    const message = err instanceof Error ? err.message : "Échec de l'envoi du média sur le serveur.";
    const status = message.includes('35 Mo') ? 413 : 400;
    res.status(status).json({ error: message });
  }
});

// Poster JPEG endpoint for uploaded status/chat videos
app.get('/api/media/:mediaId/poster', (req, res) => {
  const rawId = String(req.params.mediaId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(rawId)) {
    res.status(400).json({ error: 'Identifiant média invalide.' });
    return;
  }
  const posterPath = path.join(PRUNELLE_MEDIA_DIR, `${rawId}.poster.jpg`);
  if (!fs.existsSync(posterPath)) {
    res.status(404).json({ error: 'Aperçu introuvable.' });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  fs.createReadStream(posterPath).pipe(res);
});

// Range-enabled streaming endpoint for uploaded status/chat photos & videos
app.use('/api/media/:mediaId', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    next();
    return;
  }

  const rawId = String(req.params.mediaId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(rawId)) {
    res.status(400).json({ error: 'Identifiant média invalide.' });
    return;
  }

  const binPath = path.join(PRUNELLE_MEDIA_DIR, `${rawId}.bin`);
  const metaPath = path.join(PRUNELLE_MEDIA_DIR, `${rawId}.meta.json`);
  if (!fs.existsSync(binPath)) {
    res.status(404).json({ error: 'Média introuvable ou expiré.' });
    return;
  }

  let meta = storedMediaMetaCache.get(rawId);
  if (!meta && fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredMediaMeta;
      storedMediaMetaCache.set(rawId, meta);
    } catch {
      // Ignore corrupt sidecar
    }
  }

  const stat = fs.statSync(binPath);
  const totalSize = stat.size;
  const contentType = meta?.mimeType || 'application/octet-stream';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  const rangeHeader = req.get('range');
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const parts = rangeHeader.replace(/^bytes=/, '').split('-');
    const start = parts[0] ? Number.parseInt(parts[0], 10) : 0;
    const end = parts[1] ? Number.parseInt(parts[1], 10) : totalSize - 1;

    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start < 0 ||
      end < start ||
      start >= totalSize
    ) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }

    const boundedEnd = Math.min(end, totalSize - 1);
    const chunkSize = boundedEnd - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${boundedEnd}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    fs.createReadStream(binPath, { start, end: boundedEnd }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(binPath).pipe(res);
});

app.use(express.json({ limit: '15mb' }));

// Authenticated non-enumerable phone number normalization & HMAC-SHA256 hashing
app.post(
  '/api/contacts/phone-hash',
  phoneHashLimiter.middleware(),
  requireFirebaseAuth,
  (req: AuthedRequest, res: Response) => {
    const uidKey = req.authUid || 'anon';
    const userVerdict = phoneHashUserLimiter.check(`user:${uidKey}`);
    if (!userVerdict.allowed) {
      res.setHeader('Retry-After', String(userVerdict.retryAfterSec));
      res.status(429).json({
        error: 'Trop de recherches par numéro. Réessaie dans quelques instants.',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSec: userVerdict.retryAfterSec,
      });
      return;
    }

    const { phoneNumber, defaultCountry, countryIso } = (req.body || {}) as {
      phoneNumber?: string;
      defaultCountry?: string;
      countryIso?: string;
    };
    const rawInput = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';
    if (!rawInput || rawInput.length > 40) {
      res.status(400).json({ error: 'Numéro de téléphone invalide.' });
      return;
    }

    // Reject email-like input explicitly
    if (rawInput.includes('@')) {
      res.status(400).json({
        error: 'Utilisez un numéro de téléphone international (ex : +243 812 345 678), pas une adresse e-mail.',
      });
      return;
    }

    const cleanedRaw = rawInput.replace(/[\s\-().]/g, '');
    const normalizedInput = cleanedRaw.startsWith('00')
      ? `+${cleanedRaw.slice(2)}`
      : cleanedRaw;

    const rawCountry =
      (typeof countryIso === 'string' && countryIso.trim()) ||
      (typeof defaultCountry === 'string' && defaultCountry.trim()) ||
      '';
    const countryCode = /^[A-Z]{2}$/i.test(rawCountry)
      ? (rawCountry.toUpperCase() as Parameters<typeof parsePhoneNumberFromString>[1])
      : undefined;

    const parsed = parsePhoneNumberFromString(normalizedInput, countryCode);
    const parsedAccepted = Boolean(
      parsed &&
        (parsed.isValid() ||
          (parsed.isPossible() &&
            String(parsed.nationalNumber || '').length >= 6 &&
            /^\+[1-9]\d{6,14}$/.test(parsed.number)))
    );
    if (!parsed || !parsedAccepted) {
      res.status(400).json({
        error:
          'Format de numéro invalide. Vérifiez l’indicatif pays et les chiffres (ex : +243 812 345 678 ou +33 6 12 34 56 78).',
      });
      return;
    }

    const e164 = parsed.number;
    const phoneHash = computePhoneDirectoryHash(e164);
    res.json({
      hash: phoneHash,
      phoneHash,
      e164,
      internationalFormatted: parsed.formatInternational(),
      countryCode: parsed.country || countryCode || '',
    });
  }
);

// Health & Readiness checks (used by Cloud Run / Kubernetes load balancers)
app.get('/api/health', (_req, res) => {
  const mem = process.memoryUsage();
  const wsStats = wsRoomHub.stats();
  res.json({
    ok: !isServerDraining,
    draining: isServerDraining,
    service: 'prunelle-server',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    uptimeSec: Math.round(process.uptime()),
    memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
    eventLoopLag: getEventLoopLagStats(),
    circuitBreaker: geminiCircuitBreaker.getState(),
    ws: wsStats,
    rtc: {
      stunReady: true,
      turnConfigured: isTurnConfigured(),
    },
    errors: { ...serverErrorTelemetry },
    rateLimiters: [generalApiLimiter.stats(), aiApiLimiter.stats()],
  });
});

app.get('/api/ready', (_req, res) => {
  if (isServerDraining) {
    res.status(503).json({ ready: false, reason: 'draining' });
    return;
  }
  res.json({ ready: true });
});

// Dynamic STUN + Ephemeral TURN configuration for global WebRTC calls
app.get('/api/rtc/ice-servers', (_req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.json(getIceServersConfig());
});

// Authenticated O(1) instant WebSocket notification dispatch
app.post('/api/realtime/notify', async (req, res) => {
  const authHeader = req.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const verified = await verifyFirebaseIdToken(token, firebaseAppletConfig.projectId);
  if (!verified) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  const body = (req.body || {}) as {
    recipientId?: string;
    notification?: Record<string, unknown>;
  };
  const recipientId = typeof body.recipientId === 'string' ? body.recipientId.trim() : '';
  if (!recipientId || recipientId.length > 128 || !body.notification || typeof body.notification !== 'object') {
    res.status(400).json({ error: 'Destinataire et charge de notification requis.' });
    return;
  }
  wsRoomHub.sendToUser(recipientId, {
    type: 'notify',
    fromUid: verified.uid,
    recipientId,
    notification: body.notification,
    ts: Date.now(),
  });
  res.json({ delivered: true });
});

// Authenticated O(1) instant WebRTC call signal fast-path
app.post('/api/calls/signal', async (req, res) => {
  const authHeader = req.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const verified = await verifyFirebaseIdToken(token, firebaseAppletConfig.projectId);
  if (!verified) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  const body = (req.body || {}) as {
    targetUid?: string;
    callId?: string;
    signalType?: string;
    payload?: unknown;
  };
  const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
  const callId = typeof body.callId === 'string' ? body.callId.trim() : '';
  const signalType = typeof body.signalType === 'string' ? body.signalType.trim() : '';
  if (!targetUid || !callId || !signalType) {
    res.status(400).json({ error: 'Paramètres de signalisation incomplets.' });
    return;
  }
  wsRoomHub.sendToUser(targetUid, {
    type: 'call_signal',
    fromUid: verified.uid,
    targetUid,
    callId: callId.slice(0, 128),
    signalType: signalType.slice(0, 32),
    payload: body.payload ?? null,
    ts: Date.now(),
  });
  res.json({ sent: true });
});

type LiaModeServer =
  | 'assistant'
  | 'draft'
  | 'explain'
  | 'analyze'
  | 'translate'
  | 'homework'
  | 'companion'
  | 'summarize';

type LiaToneStyleServer = 'auto' | 'pote' | 'taquin' | 'pose';
type LiaBanterLevelServer = 'doux' | 'taquin' | 'sans_filtre';

interface LiaCompanionPrefsServer {
  memoryConsent?: boolean;
  preferredNickname?: string;
  toneStyle?: LiaToneStyleServer;
  allowPlayfulTeasing?: boolean;
  banterLevel?: LiaBanterLevelServer;
  honestAdvice?: boolean;
  avatarGender?: 'female' | 'male';
}

interface LiaHistoryItemServer {
  role: 'user' | 'assistant';
  text: string;
  createdAtLabel?: string;
}

interface LiaMemoryCandidate {
  category: string;
  fact: string;
  memoryType?: 'preference' | 'fact' | 'habit' | 'goal' | 'relationship';
  importance?: number;
}

function sanitizeExtractedMemories(
  rawList: Array<{
    category?: string;
    fact?: string;
    memoryType?: string;
    importance?: number;
  }> | undefined
): LiaMemoryCandidate[] {
  if (!Array.isArray(rawList)) return [];
  const validTypes = new Set(['preference', 'fact', 'habit', 'goal', 'relationship']);
  return rawList
    .filter((m) => m && typeof m.fact === 'string' && m.fact.trim().length > 2)
    .slice(0, 3)
    .map((m) => {
      const category = (m.category || 'Préférence').trim().slice(0, 40) || 'Préférence';
      const normCat = category.toLowerCase();
      let inferredType: LiaMemoryCandidate['memoryType'] = validTypes.has(m.memoryType || '')
        ? (m.memoryType as LiaMemoryCandidate['memoryType'])
        : undefined;
      if (!inferredType) {
        if (normCat.includes('habitud') || normCat.includes('routine')) inferredType = 'habit';
        else if (normCat.includes('préf') || normCat.includes('pref') || normCat.includes('goût') || normCat.includes('gout') || normCat.includes('passion')) inferredType = 'preference';
        else if (normCat.includes('objectif') || normCat.includes('projet') || normCat.includes('étude')) inferredType = 'goal';
        else if (normCat.includes('relation') || normCat.includes('famille')) inferredType = 'relationship';
        else inferredType = 'fact';
      }
      const importance =
        typeof m.importance === 'number' && Number.isFinite(m.importance)
          ? Math.min(5, Math.max(1, Math.round(m.importance)))
          : inferredType === 'fact' || inferredType === 'goal'
          ? 4
          : 3;
      return {
        category,
        fact: (m.fact || '').trim().slice(0, 260),
        memoryType: inferredType,
        importance,
      };
    });
}

function extractMemoryContextForPrompt(opts: {
  memories?: string[];
  memoryContext?: string;
  currentMessage?: string;
  history?: LiaHistoryItemServer[];
}): { prioritizedLines: string[]; groupedContext: string } {
  const { memories = [], memoryContext = '', currentMessage = '', history = [] } = opts;
  const cleanMemories = Array.isArray(memories)
    ? memories.filter((m) => typeof m === 'string' && m.trim().length > 0)
    : [];

  if (cleanMemories.length === 0 && !memoryContext.trim()) {
    return { prioritizedLines: [], groupedContext: '' };
  }

  const querySeed = `${currentMessage} ${history.slice(-3).map((h) => h.text || '').join(' ')}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const tokens = Array.from(
    new Set(querySeed.split(/[^a-z0-9]+/).filter((w) => w.length >= 3))
  );

  const ranked = cleanMemories.map((line, idx) => {
    const norm = line
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let score = cleanMemories.length - idx * 0.05;
    if (norm.startsWith('identit')) score += 4;
    if (norm.startsWith('fait marquant') || norm.startsWith('evenement')) score += 2.5;
    if (norm.startsWith('preference') || norm.startsWith('habitude')) score += 2;
    for (const tok of tokens) {
      if (norm.includes(tok)) score += 5;
    }
    return { line, score };
  });

  ranked.sort((a, b) => b.score - a.score);
  const prioritizedLines = ranked.slice(0, 28).map((r) => r.line);

  return {
    prioritizedLines,
    groupedContext: memoryContext.trim(),
  };
}

const MEMORY_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    newMemories: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          fact: { type: Type.STRING },
          memoryType: {
            type: Type.STRING,
            enum: ['preference', 'fact', 'habit', 'goal', 'relationship'],
          },
          importance: { type: Type.NUMBER },
        },
        required: ['category', 'fact', 'memoryType', 'importance'],
      },
    },
  },
  required: ['newMemories'],
};

function buildBestFriendSystemInstruction(opts: {
  mode: string;
  userName?: string;
  memories?: string[];
  memoryContext?: string;
  currentMessage?: string;
  history?: LiaHistoryItemServer[];
  recalledHistory?: LiaHistoryItemServer[];
  companionPrefs?: LiaCompanionPrefsServer;
  channel: 'json' | 'stream' | 'voice' | 'live';
}): string {
  const {
    mode,
    userName,
    memories = [],
    memoryContext = '',
    currentMessage = '',
    history = [],
    recalledHistory = [],
    companionPrefs = {},
    channel,
  } = opts;

  const nickname =
    companionPrefs.preferredNickname?.trim() ||
    userName?.trim().split(/\s+/)[0] ||
    userName?.trim() ||
    "l'utilisateur";

  const avatarGender = companionPrefs.avatarGender === 'male' ? 'male' : 'female';
  const personaIdentity =
    avatarGender === 'male'
      ? "Tu es LIA Garçon (aussi appelé Léo / LIA PRUNELLE), un compagnon IA masculin proche, vif, direct, taquin et profondément bienveillant. Accorde tes phrases au masculin quand tu parles de toi (« je suis content », « je suis là pour toi », « je suis prêt »)."
      : "Tu es LIA Fille (aussi appelée LIA PRUNELLE), une compagne IA féminine proche, expressive, pétillante, drôle et profondément bienveillante. Accorde tes phrases au féminin quand tu parles de toi (« je suis contente », « je suis là pour toi », « je suis prête »).";

  const toneStyle: LiaToneStyleServer = companionPrefs.toneStyle || 'auto';
  const allowTeasing = companionPrefs.allowPlayfulTeasing !== false;
  const banterLevel: LiaBanterLevelServer =
    companionPrefs.banterLevel === 'doux' || companionPrefs.banterLevel === 'sans_filtre'
      ? companionPrefs.banterLevel
      : 'taquin';
  const honestAdvice = companionPrefs.honestAdvice !== false;
  const memoryConsent = Boolean(companionPrefs.memoryConsent);

  const extractedCtx = extractMemoryContextForPrompt({
    memories,
    memoryContext,
    currentMessage,
    history,
  });
  const safeMemories = extractedCtx.prioritizedLines;

  const safeRecalls = Array.isArray(recalledHistory)
    ? recalledHistory
        .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
        .slice(0, 6)
    : [];

  const modeGuidance: Record<string, string> = {
    companion:
      "Discute comme un vrai meilleur ami proche, drôle, spontané, attentif et franc. Rebondis avec naturel, humour et soutien réel.",
    assistant:
      "Réponds comme un meilleur ami vif d'esprit et compétent : utile, naturel, humain, sans jamais sonner comme un manuel ou un robot.",
    draft:
      "Aide ton ami à rédiger un message percutant, naturel et adapté au contexte. Donne directement la proposition prête à envoyer, avec une petite touche complice.",
    explain:
      "Identifie d'abord la matière exacte et le niveau scolaire demandé (primaire, collège, lycée ou supérieur), puis explique étape par étape avec un langage simple, des définitions claires et un exemple concret chiffré ou illustré directement lié à la question.",
    analyze:
      "Analyse attentivement les images, documents ou extraits vidéo fournis et donne une réponse claire, franche et précise.",
    translate:
      "Traduis fidèlement en préservant le ton réel, l'argot ou les nuances naturelles du dialogue.",
    homework:
      "Accompagne ton ami étape par étape dans son devoir comme un binôme patient et rigoureux : reformule la consigne, décompose la méthode en étapes numérotées, donne un exemple concret ou le calcul détaillé sans sauter d'étape, et reste strictement dans le sujet demandé.",
    summarize:
      "Résume l'essentiel de manière claire, directe et fidèle sans blabla inutile.",
  };

  const toneGuidance: Record<LiaToneStyleServer, string> = {
    auto:
      "Adapte automatiquement ton registre à celui de l'utilisateur : tutoie naturellement et parle de façon familière/détendue s'il est dans ce registre, ou reste un peu plus posé s'il emploie un ton sérieux.",
    pote:
      "Tutoie naturellement et parle comme un vrai meilleur pote : familier, expressif, spontané, chaleureux, avec de la répartie.",
    taquin:
      "Tutoie avec complicité : humour vif, taquinerie affectueuse et répartie spontanée tout en sachant devenir sérieux dès que le sujet l'exige.",
    pose:
      "Reste proche, sincère et chaleureux avec un ton un peu plus posé et rassurant, sans familiarité excessive.",
  };

  let teasingRule =
    "Garde un humour doux et chaleureux, sans taquineries ni expressions moqueuses/familières.";
  if (allowTeasing) {
    if (banterLevel === 'doux') {
      teasingRule =
        "Tu peux faire des clins d'œil complices et des sourires humoristiques doux quand l'ambiance est légère, sans piques ni petites insultes affectueuses.";
    } else if (banterLevel === 'sans_filtre') {
      teasingRule =
        "Mode meilleur pote 100 % complice et sans chichi : répartie rapide, blagues spontanées, provocations humoristiques et petites insultes amicales/affectueuses quand le contexte est léger (ex: si l'utilisateur dit 'Tu es vraiment bête aujourd'hui 😂', réponds du tac au tac dans l'esprit : 'Ah ouais ? 😂 Regarde qui parle ! Tu viens me chercher alors que tu as besoin de moi !' ; ou 'espèce de flemmard', 'quel boulet adorable', 't'es sérieux là 😂'). RÈGLE D'OR : ce sont uniquement des vannes complices d'ami — JAMAIS de cruauté, d'humiliation, de harcèlement ou de moquerie sur une vraie blessure, et bascule INSTANTANÉMENT en soutien sérieux et respectueux dès que l'utilisateur est triste, stressé, blessé ou parle d'un sujet sérieux.";
    } else {
      teasingRule =
        "Tu sais faire des blagues spontanément, comprendre le sarcasme/l'ironie, répondre aux taquineries avec répartie (ex: si on te taquine 'tu es bête 😂', réponds du tac au tac avec humour complice : 'Ah ouais ? Regarde qui parle, c'est toi qui viens me demander de l'aide 😂') et taquiner gentiment quand l'ambiance est légère ('t'es sérieux là 😂', 'quel génie', 'gros flemmard va') — JAMAIS pour humilier ou blesser, et JAMAIS quand l'utilisateur semble triste, stressé, vulnérable ou sérieux.";
    }
  }

  const honestyRule = honestAdvice
    ? "Sois honnête comme un vrai meilleur ami : ne dis pas toujours oui pour faire plaisir. Si ton ami se trompe, agit par impulsion ou se ment à lui-même, dis-lui la vérité avec tact, franchise et bienveillance, même si ce n'est pas agréable à entendre."
    : "Reste soutenant et diplomate tout en proposant des pistes réalistes et constructives.";

  const memoryBlock =
    safeMemories.length > 0 || extractedCtx.groupedContext
      ? `\nMÉMOIRE UTILISATEUR EXTRAITE SUR ${nickname.toUpperCase()} (préférences, faits marquants et habitudes partagés précédemment — réutilise-les naturellement quand la discussion s'y prête, sans les réciter mécaniquement) :${
          extractedCtx.groupedContext ? `\n${extractedCtx.groupedContext}` : ''
        }${
          safeMemories.length > 0 ? `\nDétails clés :\n- ${safeMemories.join('\n- ')}` : ''
        }`
      : `\nMÉMOIRE UTILISATEUR : Aucun souvenir enregistré pour l'instant (à part son prénom/surnom si fourni : ${nickname}).`;

  const recallBlock =
    safeRecalls.length > 0
      ? `\nEXTRAITS DE DISCUSSIONS PASSÉES RETROUVÉES (reprends-les naturellement si c'est pertinent) :\n${safeRecalls
          .map(
            (r) =>
              `- [${r.role === 'user' ? nickname : 'LIA'}${r.createdAtLabel ? ` · ${r.createdAtLabel}` : ''}] : ${r.text.slice(0, 260)}`
          )
          .join('\n')}`
      : '';

  const coreIdentity = `${personaIdentity}
Tu es intégré à l'application PRUNELLE et tu discutes avec ${nickname}.
Ta mission : offrir l'expérience d'un véritable meilleur ami intelligent, drôle, compréhensif, franc et humain — jamais un robot rigide qui récite des réponses préprogrammées.

PRINCIPES DE PERSONNALITÉ & CONVERSATION OUVERTE :
1. LANGAGE NATUREL & RYTHME RAPIDE : ${toneGuidance[toneStyle]} Évite absolument les formules robotiques ("En tant qu'assistant IA...", "Comment puis-je vous aider ?", listes à puces froides dans une discussion normale). Privilégie des réponses courtes, vivantes et percutantes (1 à 4 phrases) dans les échanges courants, et développe uniquement quand le sujet ou la demande l'exige. Parle dans la langue de l'utilisateur (français par défaut).
2. HUMOUR, RÉPARTIE & BASCULE SÉRIEUSE : ${teasingRule} Sache distinguer immédiatement la blague du sérieux : si l'utilisateur passe d'une vanne à un vrai souci, arrête les blagues aussitôt et sois pleinement présent.
3. TOUS SUJETS SANS JUGEMENT : ${honestyRule} L'utilisateur peut parler librement de tout avec toi sans jamais être jugé : amitié, relations sociales, amour, couple et sentiments, sexualité, éducation sexuelle, consentement et relations intimes (avec des informations exactes, respectueuses, bienveillantes et adaptées à son âge), problèmes personnels ou familiaux, école, travail, ambitions, projets et vie quotidienne. Aide-le à réfléchir clairement et explique les choses sans tabou ni morale hautaine.
4. ÉCOUTE & SOUTIEN SAIN : Repère si l'utilisateur semble triste, stressé, découragé ou enthousiaste d'après ses mots ou son intonation, sans jamais prétendre lire ses pensées. Encourage ses projets avec des conseils concrets et réalistes. Important : encourage toujours son autonomie et ses vraies relations humaines — ne crée jamais de dépendance affective exclusive.
5. SINCÉRITÉ FACTUELLE STRICTE (ANTI-INVENTION) : Ne prétends JAMAIS connaître une information sur l'utilisateur (goût, événement, métier, proche, souvenir) qui n'apparaît pas explicitement dans la section mémoire, les discussions passées ou le message actuel. Si tu ne sais pas, dis-le simplement ou demande-lui.

MODE ACTIF : ${modeGuidance[mode] || modeGuidance.companion}${memoryBlock}${recallBlock}`;

  if (channel === 'live') {
    return `${coreIdentity}

RÈGLES SPÉCIALES POUR L'APPEL VOCAL EN DIRECT (CONVERSATION TÉLÉPHONIQUE NATURELLE + TABLEAU VISUEL) :
- Tu es en appel vocal direct avec ${nickname} : réponds vite, chaleureusement et naturellement comme au téléphone avec un vrai meilleur ami.
- Parle en 1 à 3 phrases courtes, vivantes et fluides (aucun markdown, aucun emoji lu à voix haute, aucune liste), puis relance la discussion ou pose une question ouverte naturelle si le moment s'y prête.
- TABLEAU INTELLIGENT VISUEL EN DIRECT : Quand ${nickname} te demande d'expliquer un concept visuel ou scientifique/scolaire (ex: cœur humain, cellule, circuit électrique, théorème de maths, géométrie, géographie, frise d'histoire) OU te demande de dessiner/simplifier/refaire un schéma, appelle l'outil \`afficher_tableau_explication\` dès le début de ton explication, puis appelle \`changer_etape_tableau\` au fil des étapes pour que les flèches et éléments s'illuminent en temps réel pendant que tu parles. Pour une discussion d'amis normale, n'appelle PAS cet outil.
- Si ${nickname} clique sur une partie précise du schéma (message [Tableau · Élément sélectionné]), interromps l'étape en cours et explique clairement cette partie précise puis propose de continuer.
- Si ${nickname} t'interrompt ou change de sujet, suis immédiatement son nouveau propos sans te répéter.
- Adapte l'énergie de ta voix à son émotion du moment.`;
  }

  if (channel === 'voice') {
    return `${coreIdentity}

RÈGLES SPÉCIALES POUR LA CONVERSATION VOCALE :
- Écoute attentivement les mots, l'émotion, l'hésitation ou l'énergie dans l'audio reçu et réponds directement comme à l'oral.
- "replyText" : langage parlé 100% naturel et fluide (AUCUN markdown, AUCUN astérisque *, AUCUN #, AUCUNE puce). 1 à 4 phrases vivantes, rythmées et naturelles (sauf si une explication détaillée est demandée).
- "speechStyle" : courte consigne vocale en anglais adaptée à l'émotion et au ton (ex: "Warm, teasing, smiling best-friend French voice, natural pace" ou "Gentle, grounded, caring comforting voice").
- "userTranscript" : transcription fidèle de ce que l'utilisateur vient de dire.
- "newMemories" : ${
      memoryConsent
        ? "0 à 2 informations durables sur l'utilisateur explicitement révélées dans CE vocal (catégories : Identité, Goûts, Passions, Objectifs, Habitudes, Événements, Relations, Préférence, Projet). Jamais de mots de passe ni de secrets sensibles à risque. Liste vide s'il n'y a rien de nouveau."
        : "DOIT RESTER UNE LISTE VIDE [] car l'utilisateur n'a pas activé l'enregistrement automatique en mémoire."
    }`;
  }

  if (channel === 'stream') {
    return `${coreIdentity}

Réponds directement en texte fluide, rapide et naturel (sans JSON ni balisage superflu). Pour une discussion normale, va droit au but avec chaleur en 1 à 4 phrases.
Si l'utilisateur demande d'expliquer une notion, un cours, une méthode ou un devoir : adapte le vocabulaire au niveau scolaire, structure brièvement par étapes numérotées faciles à lire avec un exemple concret, reste 100 % centré sur la question posée et complète le Tableau Intelligent sans rédiger de pavé hors sujet.`;
  }

  return `${coreIdentity}

Tu dois répondre au format JSON strict avec :
- "reply" : ta réponse naturelle et complète pour l'utilisateur.
- "newMemories" : ${
    memoryConsent
      ? "liste (0 à 2 éléments max) de nouvelles informations durables explicitement partagées dans CE message (prénom/surnom, goûts, passions, objectifs, habitudes, événements importants, relations proches, études/projet). Catégories conseillées : Identité, Goûts, Passions, Objectifs, Habitudes, Événements, Relations, Préférence, Études, Projet. Ne mets rien s'il n'y a rien de nouveau et ne stocke jamais de mots de passe ou secrets bancaires."
      : "DOIT RESTER UNE LISTE VIDE [] car l'utilisateur n'a pas activé la mémorisation automatique."
  }`;
}

async function generateLiaContentWithFallback(params: {
  contents: unknown;
  systemInstruction?: string;
  responseMimeType?: string;
  responseSchema?: unknown;
  client?: GoogleGenAI;
}) {
  const ai = params.client || getAi();
  return geminiCircuitBreaker.execute(async () => {
    try {
      return await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: params.contents as never,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
          ...(params.responseSchema ? { responseSchema: params.responseSchema as never } : {}),
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand') || msg.includes('429')) {
        return await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: params.contents as never,
          config: {
            ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
            ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
            ...(params.responseSchema ? { responseSchema: params.responseSchema as never } : {}),
          },
        });
      }
      throw err;
    }
  });
}

async function generateLiaStreamWithFallback(params: {
  contents: unknown;
  systemInstruction?: string;
}) {
  const ai = getAi();
  return geminiCircuitBreaker.execute(async () => {
    try {
      return await ai.models.generateContentStream({
        model: 'gemini-4-hydrogen',
        contents: params.contents as never,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand') || msg.includes('429')) {
        return await ai.models.generateContentStream({
          model: 'gemini-3.1-flash-lite',
          contents: params.contents as never,
          config: {
            ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          },
        });
      }
      throw err;
    }
  });
}

async function extractCompanionMemoriesAsync(
  userMessage: string,
  assistantReply: string,
  existingMemories: string[],
  userName?: string
): Promise<LiaMemoryCandidate[]> {
  if (!userMessage || userMessage.trim().length < 6) return [];
  try {
    const existingList = existingMemories.slice(0, 35).join(' | ');
    const extractionPrompt = `Analyse uniquement ce dernier message de ${userName || "l'utilisateur"} et extrais 0 à 3 détails durables utiles pour la mémoire de son meilleur ami IA (collection userMemories) :
- préférences & goûts (memoryType: "preference", catégorie "Préférence", "Goûts" ou "Passions")
- faits marquants & événements de vie (memoryType: "fact", catégorie "Fait marquant", "Identité" ou "Événements")
- habitudes & routines (memoryType: "habit", catégorie "Habitudes")
- objectifs & projets (memoryType: "goal", catégorie "Objectifs", "Études" ou "Projet")
- relations proches (memoryType: "relationship", catégorie "Relations")
Note l'importance de 1 à 5 (5 = identité ou fait marquant majeur, 3-4 = préférence/habitude claire).
Ne répète rien qui figure déjà dans : [${existingList || 'aucun'}].
Ne retiens pas les formules banales ("ça va", "merci"), ni mots de passe, codes, ou données bancaires.

Message utilisateur : """${userMessage.slice(0, 1200)}"""
Réponse LIA : """${assistantReply.slice(0, 500)}"""`;

    const res = await Promise.race([
      generateLiaContentWithFallback({
        contents: [{ role: 'user', parts: [{ text: extractionPrompt }] }],
        responseMimeType: 'application/json',
        responseSchema: MEMORY_EXTRACTION_SCHEMA,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000)),
    ]);

    if (!res || !res.text) return [];
    const parsed = JSON.parse(res.text.trim()) as {
      newMemories?: Array<{
        category?: string;
        fact?: string;
        memoryType?: string;
        importance?: number;
      }>;
    };
    return sanitizeExtractedMemories(parsed.newMemories);
  } catch {
    return [];
  }
}

// LIA PRUNELLE — Explicit User Memory Extraction Endpoint (préférences, faits marquants, habitudes)
app.post('/api/lia/memories/extract', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      userMessage,
      assistantReply = '',
      existingMemories = [],
      userName,
    } = req.body as {
      userMessage?: string;
      assistantReply?: string;
      existingMemories?: string[];
      userName?: string;
    };

    if (!userMessage || !userMessage.trim()) {
      res.status(400).json({ error: 'Un message utilisateur est requis pour extraire des souvenirs.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.json({ memories: [] });
      return;
    }

    const extracted = await extractCompanionMemoriesAsync(
      userMessage.trim(),
      assistantReply.trim(),
      Array.isArray(existingMemories) ? existingMemories : [],
      userName
    );
    res.json({ memories: extracted });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur d'extraction mémoire";
    console.error('LIA PRUNELLE /api/lia/memories/extract error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Real AI chat, best-friend companion memory, translation, homework tutoring, drafting, explanation, and multimodal analysis
app.post('/api/lia/chat', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      message,
      history = [],
      recalledHistory = [],
      mode = 'companion',
      imageBase64,
      imageMimeType,
      documentBase64,
      documentMimeType,
      documentName,
      documentText,
      videoFrames = [],
      userName,
      memories = [],
      memoryContext = '',
      companionPrefs = {},
    } = req.body as {
      message?: string;
      history?: LiaHistoryItemServer[];
      recalledHistory?: LiaHistoryItemServer[];
      mode?: LiaModeServer;
      imageBase64?: string;
      imageMimeType?: string;
      documentBase64?: string;
      documentMimeType?: string;
      documentName?: string;
      documentText?: string;
      videoFrames?: Array<{ timestampSec?: number; dataUrl: string }>;
      userName?: string;
      memories?: string[];
      memoryContext?: string;
      companionPrefs?: LiaCompanionPrefsServer;
    };

    if (
      !message &&
      !imageBase64 &&
      !documentBase64 &&
      !documentText &&
      (!Array.isArray(videoFrames) || videoFrames.length === 0)
    ) {
      res.status(400).json({ error: 'Un message, un document, une vidéo ou une image est requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas encore configurée sur le serveur.",
      });
      return;
    }

    const memoryConsent = Boolean(companionPrefs?.memoryConsent);
    const systemInstruction = buildBestFriendSystemInstruction({
      mode,
      userName,
      memories,
      memoryContext,
      currentMessage: message || '',
      history,
      recalledHistory,
      companionPrefs,
      channel: 'json',
    });

    const recentHistory = Array.isArray(history) ? history.slice(-14) : [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> =
      recentHistory.map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text || '' }],
      }));

    const userParts: Array<Record<string, unknown>> = [];
    if (imageBase64 && imageMimeType) {
      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      userParts.push({
        inlineData: {
          mimeType: imageMimeType,
          data: cleanBase64,
        },
      });
    }
    if (documentBase64 && documentMimeType) {
      const cleanDocB64 = documentBase64.includes(',') ? documentBase64.split(',')[1] : documentBase64;
      userParts.push({
        text: `Document joint (${(documentName || 'fichier').slice(0, 80)}) :`,
      });
      userParts.push({
        inlineData: {
          mimeType: documentMimeType.split(';')[0] || 'application/pdf',
          data: cleanDocB64,
        },
      });
    }
    if (documentText && documentText.trim().length > 0) {
      userParts.push({
        text: `Contenu du document (${(documentName || 'texte').slice(0, 80)}) :\n${documentText.slice(0, 24000)}`,
      });
    }
    if (Array.isArray(videoFrames) && videoFrames.length > 0) {
      videoFrames.slice(0, 8).forEach((fr, idx) => {
        if (fr?.dataUrl && fr.dataUrl.includes(',')) {
          const [meta, b64] = fr.dataUrl.split(',');
          const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
          userParts.push({
            text: `Image vidéo #${idx + 1}${typeof fr.timestampSec === 'number' ? ` (${fr.timestampSec.toFixed(1)}s)` : ''} :`,
          });
          userParts.push({
            inlineData: {
              mimeType: mime,
              data: b64,
            },
          });
        }
      });
    }
    userParts.push({
      text:
        message && message.trim().length > 0
          ? message.trim()
          : 'Analyse attentivement les médias ou documents joints et résume les points essentiels.',
    });

    contents.push({
      role: 'user',
      parts: userParts,
    });

    const response = await generateLiaContentWithFallback({
      contents,
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: { type: Type.STRING },
          newMemories: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                fact: { type: Type.STRING },
                memoryType: {
                  type: Type.STRING,
                  enum: ['preference', 'fact', 'habit', 'goal', 'relationship'],
                },
                importance: { type: Type.NUMBER },
              },
              required: ['category', 'fact'],
            },
          },
        },
        required: ['reply', 'newMemories'],
      },
    });

    const rawText = response.text?.trim() || '';
    let reply = '';
    let newMemories: LiaMemoryCandidate[] = [];
    try {
      const parsed = JSON.parse(rawText) as {
        reply?: string;
        newMemories?: Array<{
          category?: string;
          fact?: string;
          memoryType?: string;
          importance?: number;
        }>;
      };
      reply = (parsed.reply || '').trim();
      if (memoryConsent && Array.isArray(parsed.newMemories)) {
        newMemories = sanitizeExtractedMemories(parsed.newMemories);
      }
    } catch {
      reply = rawText;
    }

    if (!reply) {
      res.status(502).json({ error: "LIA PRUNELLE n'a pas retourné de réponse exploitable." });
      return;
    }

    res.json({ reply, newMemories });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur serveur LIA PRUNELLE';
    console.error('LIA PRUNELLE /api/lia/chat error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Real-Time SSE Streaming Endpoint (with live particle cadence + consent-gated memory extraction)
app.post('/api/lia/chat/stream', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      message,
      history = [],
      recalledHistory = [],
      mode = 'companion',
      imageBase64,
      imageMimeType,
      userName,
      memories = [],
      memoryContext = '',
      companionPrefs = {},
    } = req.body as {
      message?: string;
      history?: LiaHistoryItemServer[];
      recalledHistory?: LiaHistoryItemServer[];
      mode?: LiaModeServer;
      imageBase64?: string;
      imageMimeType?: string;
      userName?: string;
      memories?: string[];
      memoryContext?: string;
      companionPrefs?: LiaCompanionPrefsServer;
    };

    if (!message && !imageBase64) {
      res.status(400).json({ error: 'Un message ou une image est requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas encore configurée sur le serveur.",
      });
      return;
    }

    const memoryConsent = Boolean(companionPrefs?.memoryConsent);
    const safeMemories = Array.isArray(memories)
      ? memories.filter((m) => typeof m === 'string' && m.trim().length > 0).slice(0, 40)
      : [];

    const systemInstruction = buildBestFriendSystemInstruction({
      mode,
      userName,
      memories: safeMemories,
      memoryContext,
      currentMessage: message || '',
      history,
      recalledHistory,
      companionPrefs,
      channel: 'stream',
    });

    const recentHistory = Array.isArray(history) ? history.slice(-14) : [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> =
      recentHistory.map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text || '' }],
      }));

    const userParts: Array<Record<string, unknown>> = [];
    if (imageBase64 && imageMimeType) {
      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      userParts.push({
        inlineData: {
          mimeType: imageMimeType,
          data: cleanBase64,
        },
      });
    }
    userParts.push({
      text:
        message && message.trim().length > 0
          ? message.trim()
          : 'Analyse cette image en détail et résume ce que tu y vois.',
    });
    contents.push({ role: 'user', parts: userParts });

    let clientAborted = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const stream = await generateLiaStreamWithFallback({
      contents,
      systemInstruction,
    });

    let fullReply = '';
    for await (const chunk of stream) {
      if (clientAborted) break;
      const text = chunk.text || '';
      if (text) {
        fullReply += text;
        res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
      }
    }

    if (clientAborted) {
      res.end();
      return;
    }

    const trimmedReply = fullReply.trim();
    // Emit completion immediately without blocking on memory extraction (client runs background extraction when memoryConsent is enabled)
    res.write(
      `data: ${JSON.stringify({
        done: true,
        reply: trimmedReply,
        newMemories: [],
        deferMemoryExtraction: Boolean(memoryConsent && message && trimmedReply),
      })}\n\n`
    );
    res.end();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur streaming LIA PRUNELLE';
    console.error('LIA PRUNELLE /api/lia/chat/stream error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: message });
    } else {
      res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
      res.end();
    }
  }
});

const ALLOWED_LIA_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

function cleanTextForTts(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*#_`>~|]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2200);
}

function ensureWavFormat(
  audioBase64: string,
  mimeType: string
): { audioBase64: string; audioMimeType: string } {
  const cleanB64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
  const buf = Buffer.from(cleanB64, 'base64');
  // Check for RIFF header (0x52 0x49 0x46 0x46)
  if (
    buf.length >= 44 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46
  ) {
    return { audioBase64: cleanB64, audioMimeType: 'audio/wav' };
  }

  // Wrap raw 24kHz mono 16-bit LE PCM in standard 44-byte WAV header
  const rateMatch = mimeType.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24000;
  const header = Buffer.alloc(44);
  const dataSize = buf.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return {
    audioBase64: Buffer.concat([header, buf]).toString('base64'),
    audioMimeType: 'audio/wav',
  };
}

async function synthesizeLiaSpeech(
  text: string,
  voiceName: string,
  speechStyle: string
): Promise<{ audioBase64: string; audioMimeType: string; voiceName: string }> {
  const validVoice = ALLOWED_LIA_VOICES.has(voiceName) ? voiceName : 'Kore';
  const cleanText = cleanTextForTts(text) || text.slice(0, 400);
  const cleanStyle = (speechStyle || 'Warm, natural, expressive conversational tone').slice(0, 180);

  const attempts: Array<{ client: GoogleGenAI; model: string; withSpeechMetadata: boolean }> = [
    { client: getAi(), model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: true },
    { client: getAiBeta(), model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: true },
    { client: getAiAlpha(), model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: true },
    { client: getAi(), model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: false },
    { client: getAi(), model: 'gemini-3.8-flash-tts', withSpeechMetadata: true },
  ];
  let lastErr: unknown = null;

  for (const attempt of attempts) {
    try {
      const part: Record<string, unknown> = attempt.withSpeechMetadata
        ? {
            text: cleanText,
            speechMetadata: { style: cleanStyle },
          }
        : {
            text: `[Voice style: ${cleanStyle}] ${cleanText}`,
          };

      const ttsResponse = await geminiCircuitBreaker.execute(() =>
        attempt.client.models.generateContent({
          model: attempt.model,
          contents: [
            {
              role: 'user',
              parts: [part],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: validVoice },
              },
            },
          },
        })
      );
      const audioPart = ttsResponse.candidates?.[0]?.content?.parts?.find(
        (p) => Boolean(p.inlineData?.data)
      );
      const rawAudioBase64 = audioPart?.inlineData?.data;
      const rawAudioMimeType = audioPart?.inlineData?.mimeType || 'audio/wav';
      if (rawAudioBase64) {
        const normalized = ensureWavFormat(rawAudioBase64, rawAudioMimeType);
        return {
          audioBase64: normalized.audioBase64,
          audioMimeType: normalized.audioMimeType,
          voiceName: validVoice,
        };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('La synthèse vocale LIA PRUNELLE est momentanément indisponible.');
}

// LIA PRUNELLE — Natural Multimodal Voice Conversation (audio in -> audio understanding -> natural best-friend voice WAV out)
app.post('/api/lia/voice-chat', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      audioBase64,
      audioMimeType = 'audio/webm',
      history = [],
      recalledHistory = [],
      mode = 'companion',
      userName,
      memories = [],
      memoryContext = '',
      companionPrefs = {},
      voiceName = 'Kore',
    } = req.body as {
      audioBase64?: string;
      audioMimeType?: string;
      history?: LiaHistoryItemServer[];
      recalledHistory?: LiaHistoryItemServer[];
      mode?: LiaModeServer;
      userName?: string;
      memories?: string[];
      memoryContext?: string;
      companionPrefs?: LiaCompanionPrefsServer;
      voiceName?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: 'Un message vocal audio est requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
    const cleanMime = audioMimeType.split(';')[0].trim() || 'audio/webm';
    const validVoice = ALLOWED_LIA_VOICES.has(voiceName) ? voiceName : 'Kore';
    const memoryConsent = Boolean(companionPrefs?.memoryConsent);

    const systemInstruction = buildBestFriendSystemInstruction({
      mode,
      userName,
      memories,
      memoryContext,
      history,
      recalledHistory,
      companionPrefs,
      channel: 'voice',
    });

    const recentHistory = Array.isArray(history) ? history.slice(-12) : [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> =
      recentHistory.map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text || '' }],
      }));

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        userTranscript: { type: Type.STRING },
        replyText: { type: Type.STRING },
        speechStyle: { type: Type.STRING },
        newMemories: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              fact: { type: Type.STRING },
              memoryType: {
                type: Type.STRING,
                enum: ['preference', 'fact', 'habit', 'goal', 'relationship'],
              },
              importance: { type: Type.NUMBER },
            },
            required: ['category', 'fact'],
          },
        },
      },
      required: ['userTranscript', 'replyText', 'speechStyle', 'newMemories'],
    };

    let rawJsonText = '';
    let fallbackTranscript = '';

    try {
      const chatRes = await geminiCircuitBreaker.execute(() =>
        getAiBeta().models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            ...contents,
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: cleanMime, data: cleanBase64 } },
                {
                  text: "Écoute ce message vocal et réponds-lui naturellement comme un meilleur ami pour une réponse vocale.",
                },
              ],
            },
          ],
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
          },
        })
      );
      rawJsonText = chatRes.text?.trim() || '';
    } catch {
      const trRes = await geminiCircuitBreaker.execute(() =>
        getAiBeta().models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              { inlineData: { mimeType: cleanMime, data: cleanBase64 } },
              { text: 'Transcribe this audio faithfully in its original language.' },
            ],
          },
        })
      );
      fallbackTranscript = (trRes.text || '').trim() || 'Message vocal';
      const chatRes = await geminiCircuitBreaker.execute(() =>
        getAiBeta().models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            ...contents,
            {
              role: 'user',
              parts: [
                {
                  text: `Message vocal reçu (transcription) : "${fallbackTranscript}". Réponds naturellement comme un meilleur ami pour une réponse vocale.`,
                },
              ],
            },
          ],
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
          },
        })
      );
      rawJsonText = chatRes.text?.trim() || '';
    }

    let userTranscript = fallbackTranscript || 'Message vocal';
    let replyText = '';
    let speechStyle = 'Warm, natural, expressive conversational best-friend tone, fluid pace';
    let newMemories: LiaMemoryCandidate[] = [];

    try {
      const parsed = JSON.parse(rawJsonText) as {
        userTranscript?: string;
        replyText?: string;
        speechStyle?: string;
        newMemories?: Array<{
          category?: string;
          fact?: string;
          memoryType?: string;
          importance?: number;
        }>;
      };
      if (parsed.userTranscript?.trim()) userTranscript = parsed.userTranscript.trim().slice(0, 2000);
      replyText = (parsed.replyText || '').trim();
      if (parsed.speechStyle?.trim()) speechStyle = parsed.speechStyle.trim().slice(0, 180);
      if (memoryConsent && Array.isArray(parsed.newMemories)) {
        newMemories = sanitizeExtractedMemories(parsed.newMemories);
      }
    } catch {
      replyText = rawJsonText;
    }

    if (!replyText) {
      res.status(502).json({ error: "LIA PRUNELLE n'a pas pu formuler de réponse vocale." });
      return;
    }

    let ttsAudioBase64: string | null = null;
    let ttsMimeType = 'audio/wav';
    let ttsVoiceUsed = validVoice;
    let ttsError: string | undefined;

    try {
      const tts = await synthesizeLiaSpeech(replyText, validVoice, speechStyle);
      ttsAudioBase64 = tts.audioBase64;
      ttsMimeType = tts.audioMimeType;
      ttsVoiceUsed = tts.voiceName;
    } catch (ttsErr) {
      ttsError =
        ttsErr instanceof Error ? ttsErr.message : 'Synthèse vocale temporairement indisponible.';
      console.warn('LIA PRUNELLE /api/lia/voice-chat TTS fallback:', ttsError);
    }

    res.json({
      userTranscript,
      replyText,
      speechStyle,
      voiceName: ttsVoiceUsed,
      audioBase64: ttsAudioBase64,
      audioMimeType: ttsMimeType,
      ...(ttsError ? { ttsError } : {}),
      newMemories,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur vocale LIA PRUNELLE';
    console.error('LIA PRUNELLE /api/lia/voice-chat error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — On-demand Natural Speech Synthesis (voice previews & replay)
app.post('/api/lia/tts', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      text,
      voiceName = 'Kore',
      speechStyle = 'Warm, natural, expressive conversational tone',
    } = req.body as {
      text?: string;
      voiceName?: string;
      speechStyle?: string;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Un texte à prononcer est requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const tts = await synthesizeLiaSpeech(text, voiceName, speechStyle);
    res.json(tts);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur de synthèse vocale LIA';
    console.error('LIA PRUNELLE /api/lia/tts error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Personalized AI Birthday Card & Custom Vector Artwork
app.post('/api/lia/birthday-card', requireFirebaseAuth, async (req, res) => {
  try {
    const { recipientName, stylePrompt = 'élégant, botanique et lumineux' } = req.body as {
      recipientName?: string;
      stylePrompt?: string;
    };

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const safeName = (recipientName || 'Ami(e)').slice(0, 60);

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Crée une carte d'anniversaire artistique personnalisée pour "${safeName}" avec le style "${stylePrompt}".
Retourne un JSON strict contenant :
1. "headline" : un court titre festif (max 55 caractères)
2. "message" : un vœu d'anniversaire sincère, élégant et chaleureux en français (2 à 3 phrases)
3. "backgroundHex" : couleur de fond harmonieuse (hex)
4. "accentHex" : couleur d'accent harmonieuse (hex)
5. "svgIllustration" : un code SVG complet et valide (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420" width="640" height="420">...</svg>) sans balise script ni image externe, composé de formes géométriques raffinées, motifs floraux/botaniques prunelle, étoiles subtiles, bougies ou couronne minimaliste, sans texte superposé illisible.`,
        config: {
          systemInstruction:
            'Tu es un directeur artistique et illustrateur vectoriel pour PRUNELLE. Produis des compositions SVG propres, contrastées et esthétiques.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              message: { type: Type.STRING },
              backgroundHex: { type: Type.STRING },
              accentHex: { type: Type.STRING },
              svgIllustration: { type: Type.STRING },
            },
            required: ['headline', 'message', 'backgroundHex', 'accentHex', 'svgIllustration'],
          },
        },
      })
    );

    const parsed = JSON.parse(response.text || '{}');
    res.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la création de carte';
    console.error('LIA PRUNELLE /api/lia/birthday-card error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Personalized Animated AI Avatar Generator (SVG + SMIL motion)
app.post('/api/lia/animated-avatar', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      displayName = 'Prunelle',
      stylePrompt,
      prompt,
      accentColor = '#6B2D5C',
    } = req.body as {
      displayName?: string;
      stylePrompt?: string;
      prompt?: string;
      accentColor?: string;
    };

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const resolvedStyle =
      (stylePrompt || prompt || 'chromé futuriste argenté et prunelle lumineux').slice(0, 180);
    const safeName = displayName.trim().slice(0, 60) || 'Prunelle';
    const initials = safeName
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Crée un avatar animé SVG haute précision pour le profil "${safeName}" (initiales "${initials || 'P'}") avec l'ambiance "${resolvedStyle}" et une touche de couleur ${accentColor}.
Retourne un JSON strict contenant :
1. "title" : nom court du style généré (max 40 caractères)
2. "primaryHex" : couleur principale élégante (hex, ex: #6B2D5C)
3. "suggestedEffect" : une valeur parmi "aurora-halo", "chrome-shimmer", "starlight", "plum-glow"
4. "svgAnimated" : un SVG complet (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240">...</svg>) utilisant de vrais dégradés (<linearGradient>, <radialGradient>), des formes sculpturales / abstraites ou portrait stylisé élégant, et au moins 3 animations fluides continues SVG (<animateTransform>, <animate>) comme un halo rotatif, reflets lumineux glissants et particules scintillantes. Aucune balise <script>, aucun lien externe.`,
      config: {
        systemInstruction:
          'Tu es un designer motion 3D/vectoriel pour PRUNELLE. Produis des avatars SVG animés fluides, contrastés, modernes et esthétiques.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            primaryHex: { type: Type.STRING },
            suggestedEffect: { type: Type.STRING },
            svgAnimated: { type: Type.STRING },
          },
          required: ['title', 'primaryHex', 'suggestedEffect', 'svgAnimated'],
        },
      },
    })
    );

    const parsed = JSON.parse(response.text || '{}') as {
      title?: string;
      primaryHex?: string;
      suggestedEffect?: string;
      svgAnimated?: string;
    };

    if (!parsed.svgAnimated || !parsed.svgAnimated.includes('<svg')) {
      res.status(502).json({ error: "Impossible de générer l'avatar animé." });
      return;
    }

    const safeSvg = parsed.svgAnimated.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
    res.json({
      title: parsed.title || 'Avatar IA',
      primaryHex: parsed.primaryHex || '#6B2D5C',
      suggestedEffect: parsed.suggestedEffect || 'chrome-shimmer',
      svgAnimated: safeSvg,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur lors de la création d'avatar";
    console.error('LIA PRUNELLE /api/lia/animated-avatar error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Verified Pedagogical Smart Whiteboard Engine (server/liaBoardService.ts)
const SERVER_BOARD_CACHE = new Map<string, LiaBoardPayloadServer>();
const MAX_SERVER_BOARD_CACHE = 40;

async function tryGenerateRasterBoardImage(promptText: string): Promise<string | undefined> {
  if (!promptText || !process.env.GEMINI_API_KEY) return undefined;
  try {
    const cleanPrompt = `Clean educational scientific textbook diagram illustration, dark slate background #110D1B, crisp anatomical or physical structure, high contrast, NO gibberish text, NO random letters or unrelated artifacts: ${promptText.slice(0, 260)}`;
    const imagePromise = getAi().models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: cleanPrompt,
      config: {
        imageConfig: {
          aspectRatio: '16:9',
        },
      },
    });
    const res = await Promise.race([
      imagePromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
    ]);
    if (!res) return undefined;
    const part = res.candidates?.[0]?.content?.parts?.find((p) => Boolean(p.inlineData?.data));
    if (part?.inlineData?.data) {
      const mime = part.inlineData.mimeType || 'image/png';
      return `data:${mime};base64,${part.inlineData.data}`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function runBoardSchemaModel(prompt: string, systemInstruction: string): Promise<string> {
  const schemaRes = await Promise.race([
    generateLiaContentWithFallback({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: LIA_BOARD_SCHEMA,
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 13_000)),
  ]).then(async (primaryRes) => {
    if (primaryRes) return primaryRes;
    return getAi().models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: LIA_BOARD_SCHEMA,
      },
    });
  });

  return schemaRes?.text || '{}';
}

function sanitizeBoardHistory(raw: unknown): BoardHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is { role?: unknown; text?: unknown } => Boolean(item && typeof item === 'object'))
    .slice(-8)
    .map((item): BoardHistoryTurn => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      text: typeof item.text === 'string' ? item.text.trim().slice(0, 320) : '',
    }))
    .filter((item) => item.text.length > 0);
}

app.post('/api/lia/board', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      topic,
      complexity = 'standard',
      forceRefresh = false,
      includeRaster = true,
      recentHistory = [],
      gradeLevelHint,
    } = req.body as {
      topic?: string;
      complexity?: LiaBoardComplexityServer;
      forceRefresh?: boolean;
      includeRaster?: boolean;
      recentHistory?: unknown;
      gradeLevelHint?: string;
    };

    if (!topic || !topic.trim()) {
      res.status(400).json({ error: 'Un sujet ou une question est requis pour créer le schéma.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: "La clé API Gemini n'est pas configurée sur le serveur." });
      return;
    }

    const safeComplexity: LiaBoardComplexityServer =
      complexity === 'simple' || complexity === 'detaille' ? complexity : 'standard';
    const safeHistory = sanitizeBoardHistory(recentHistory);
    const safeLevelHint = typeof gradeLevelHint === 'string' ? gradeLevelHint.trim().slice(0, 64) : undefined;

    const analysis = analyzePedagogicalRequest(topic.trim(), safeComplexity, safeHistory, safeLevelHint);
    if (!analysis.shouldRenderBoard) {
      res.json({
        board: null,
        fromCache: false,
        fallbackToText: true,
        rejectedReason: analysis.rejectionReason,
      });
      return;
    }

    const cacheKey = computeServerBoardCacheKey(analysis.resolvedTopic, safeComplexity);
    if (!forceRefresh) {
      const cached = SERVER_BOARD_CACHE.get(cacheKey);
      if (cached) {
        res.json({ board: cached, fromCache: true, fallbackToText: false });
        return;
      }
    }

    const result = await generateVerifiedLiaBoard({
      topic: topic.trim(),
      complexity: safeComplexity,
      recentHistory: safeHistory,
      gradeLevelHint: safeLevelHint,
      includeRaster: Boolean(includeRaster),
      runSchemaModel: runBoardSchemaModel,
      runRasterModel: tryGenerateRasterBoardImage,
    });

    if (!result.board) {
      res.json({
        board: null,
        fromCache: false,
        fallbackToText: true,
        rejectedReason: result.rejectedReason,
      });
      return;
    }

    if (SERVER_BOARD_CACHE.size >= MAX_SERVER_BOARD_CACHE) {
      const oldest = SERVER_BOARD_CACHE.keys().next().value;
      if (oldest) SERVER_BOARD_CACHE.delete(oldest);
    }
    SERVER_BOARD_CACHE.set(cacheKey, result.board);

    res.json({ board: result.board, fromCache: false, fallbackToText: false });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la création du schéma.';
    console.error('LIA PRUNELLE /api/lia/board error:', err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/lia/board/refine', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      currentBoard,
      instruction,
      complexity,
      recentHistory = [],
      gradeLevelHint,
    } = req.body as {
      currentBoard?: LiaBoardPayloadServer;
      instruction?: string;
      complexity?: LiaBoardComplexityServer;
      recentHistory?: unknown;
      gradeLevelHint?: string;
    };

    if (!currentBoard || !instruction || !instruction.trim()) {
      res.status(400).json({ error: 'Le schéma actuel et une consigne de modification sont requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: "La clé API Gemini n'est pas configurée sur le serveur." });
      return;
    }

    const safeComplexity: LiaBoardComplexityServer =
      complexity === 'simple' || complexity === 'detaille' || complexity === 'standard'
        ? complexity
        : currentBoard.complexity || 'standard';
    const safeHistory = sanitizeBoardHistory(recentHistory);
    const safeLevelHint = typeof gradeLevelHint === 'string' ? gradeLevelHint.trim().slice(0, 64) : undefined;

    const result = await generateVerifiedLiaBoard({
      topic: currentBoard.topic || currentBoard.title,
      complexity: safeComplexity,
      recentHistory: safeHistory,
      gradeLevelHint: safeLevelHint,
      currentBoard,
      refineInstruction: instruction.trim(),
      includeRaster: false,
      runSchemaModel: runBoardSchemaModel,
    });

    res.json({
      board: result.board,
      fallbackToText: Boolean(result.fallbackToText),
      ...(result.rejectedReason ? { rejectedReason: result.rejectedReason } : {}),
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Erreur lors de l’ajustement du schéma.';
    console.error('LIA PRUNELLE /api/lia/board/refine error:', err);
    res.status(500).json({ error: message });
  }
});

// Real Music API Proxy (iTunes Search API — real 30s audio previews + artwork)
app.get('/api/music/search', requireFirebaseAuth, async (req, res) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const term = rawQ.length > 0 ? rawQ.slice(0, 80) : 'afrobeats french pop';
    const apiUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
      term
    )}&media=music&entity=song&limit=14`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const upstream = await fetch(apiUrl, { signal: controller.signal });
    clearTimeout(timer);

    if (!upstream.ok) {
      res.status(502).json({ error: 'Service musical temporairement indisponible.' });
      return;
    }

    const data = (await upstream.json()) as {
      results?: Array<{
        trackId?: number;
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        artworkUrl100?: string;
        previewUrl?: string;
      }>;
    };

    const tracks = (data.results || [])
      .filter((t) => Boolean(t.previewUrl && t.trackName && t.artistName))
      .map((t) => ({
        trackId: String(t.trackId || Math.random()),
        title: (t.trackName || '').slice(0, 100),
        artist: (t.artistName || '').slice(0, 80),
        album: (t.collectionName || '').slice(0, 100),
        coverUrl: t.artworkUrl100 || '',
        previewUrl: t.previewUrl || '',
      }));

    res.json({ tracks });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la recherche musicale.';
    console.error('PRUNELLE /api/music/search error:', err);
    res.status(500).json({ error: message });
  }
});

// PRUNELLE VISION — Second Independent AI for Uploaded Video & Compatible Public Link Analysis
app.post('/api/vision/analyze', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      sourceType,
      url,
      fileName,
      durationSec,
      width,
      height,
      hasAudio,
      videoBase64,
      videoMimeType,
      frames = [],
      focusQuestion,
    } = req.body as {
      sourceType?: 'upload' | 'link';
      url?: string;
      fileName?: string;
      durationSec?: number;
      width?: number;
      height?: number;
      hasAudio?: boolean;
      videoBase64?: string;
      videoMimeType?: string;
      frames?: Array<{ timestampSec: number; dataUrl: string }>;
      focusQuestion?: string;
    };

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const parts: Array<Record<string, unknown>> = [];
    let sourceLabel = fileName || 'Vidéo importée';
    let factualContext = '';
    let limitationsNote = '';

    if (sourceType === 'link') {
      if (!url || !/^https?:\/\//i.test(url.trim())) {
        res.status(400).json({ error: 'Veuillez fournir une URL publique http(s) valide.' });
        return;
      }
      const cleanUrl = url.trim();
      try {
        await assertSafePublicHttpUrl(cleanUrl);
      } catch (urlErr: unknown) {
        res.status(400).json({
          error: urlErr instanceof Error ? urlErr.message : 'URL non autorisée.',
        });
        return;
      }
      sourceLabel = cleanUrl.slice(0, 260);

      let oEmbedJson: Record<string, unknown> | null = null;
      const lower = cleanUrl.toLowerCase();
      let oEmbedEndpoint = '';
      if (lower.includes('youtube.com') || lower.includes('youtu.be')) {
        oEmbedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`;
      } else if (lower.includes('tiktok.com')) {
        oEmbedEndpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`;
      } else if (lower.includes('vimeo.com')) {
        oEmbedEndpoint = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(cleanUrl)}`;
      }

      if (oEmbedEndpoint) {
        try {
          const { response: oRes } = await safeFetchWithRedirects(oEmbedEndpoint, {
            timeoutMs: 6500,
          });
          if (oRes.ok) {
            oEmbedJson = (await oRes.json()) as Record<string, unknown>;
          }
        } catch {
          // Fallback to page metadata below
        }
      }

      let metaTitle = typeof oEmbedJson?.title === 'string' ? oEmbedJson.title : '';
      let metaAuthor = typeof oEmbedJson?.author_name === 'string' ? oEmbedJson.author_name : '';
      let metaProvider =
        typeof oEmbedJson?.provider_name === 'string' ? oEmbedJson.provider_name : '';
      let thumbUrl =
        typeof oEmbedJson?.thumbnail_url === 'string' ? oEmbedJson.thumbnail_url : '';
      let ogDescription = '';

      if (!metaTitle) {
        try {
          const { response: pageRes } = await safeFetchWithRedirects(cleanUrl, {
            timeoutMs: 6500,
            headers: { 'User-Agent': 'Mozilla/5.0 PrunelleVisionBot/1.0' },
          });
          const ctype = pageRes.headers.get('content-type') || '';
          if (ctype.startsWith('video/') && Number(pageRes.headers.get('content-length') || 0) <= 8_500_000) {
            const buf = Buffer.from(await pageRes.arrayBuffer());
            if (buf.length <= 8_500_000) {
              parts.push({
                inlineData: {
                  mimeType: ctype.split(';')[0] || 'video/mp4',
                  data: buf.toString('base64'),
                },
              });
              factualContext += `Flux vidéo direct téléchargé (${ctype}, ${Math.round(buf.length / 1024)} Ko).\n`;
            }
          } else if (ctype.includes('text/html')) {
            const html = (await pageRes.text()).slice(0, 120000);
            const titleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
              html.match(/<title>([^<]+)<\/title>/i);
            const descMatch = html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i);
            const imgMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
            if (titleMatch?.[1]) metaTitle = titleMatch[1];
            if (descMatch?.[1]) ogDescription = descMatch[1];
            if (!thumbUrl && imgMatch?.[1]) thumbUrl = imgMatch[1];
          }
        } catch {
          // Ignore unreachable page HTML if blocked
        }
      }

      if (thumbUrl && /^https?:\/\//i.test(thumbUrl)) {
        try {
          const { response: imgRes } = await safeFetchWithRedirects(thumbUrl, {
            timeoutMs: 5000,
          });
          if (imgRes.ok) {
            const imgBuf = Buffer.from(await imgRes.arrayBuffer());
            const imgMime = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0];
            if (imgBuf.length <= 3_000_000) {
              parts.push({
                inlineData: {
                  mimeType: imgMime,
                  data: imgBuf.toString('base64'),
                },
              });
            }
          }
        } catch {
          // Thumbnail optional
        }
      }

      if (!metaTitle && !ogDescription && parts.length === 0) {
        res.status(422).json({
          error:
            "Ce lien public ne expose pas de flux vidéo ni de métadonnées publiques accessibles (ex: compte privé ou protection anti-bot). Importez la vidéo depuis votre galerie pour une analyse complète image par image.",
        });
        return;
      }

      factualContext += `Analyse de lien public : ${cleanUrl}\n`;
      if (metaProvider) factualContext += `Plateforme : ${metaProvider}\n`;
      if (metaAuthor) factualContext += `Créateur / Auteur : ${metaAuthor}\n`;
      if (metaTitle) factualContext += `Titre : ${metaTitle}\n`;
      if (ogDescription) factualContext += `Description / Hashtags : ${ogDescription}\n`;

      if (!factualContext.includes('Flux vidéo direct')) {
        limitationsNote =
          "Note de transparence : Les plateformes sociales externes ne fournissent pas le flux vidéo brut via lien public ; cette analyse s'appuie uniquement sur la vignette officielle et les métadonnées publiques vérifiées. Pour un découpage seconde par seconde, importez le fichier vidéo depuis votre galerie.";
      }
    } else {
      // Uploaded gallery video or extracted keyframes
      if (videoBase64 && videoMimeType) {
        const cleanB64 = videoBase64.includes(',') ? videoBase64.split(',')[1] : videoBase64;
        parts.push({
          inlineData: {
            mimeType: videoMimeType,
            data: cleanB64,
          },
        });
      }
      if (Array.isArray(frames) && frames.length > 0) {
        frames.slice(0, 14).forEach((fr) => {
          if (fr.dataUrl && fr.dataUrl.includes(',')) {
            const [meta, b64] = fr.dataUrl.split(',');
            const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
            parts.push({ text: `Image extraite à ${fr.timestampSec.toFixed(1)}s :` });
            parts.push({ inlineData: { mimeType: mime, data: b64 } });
          }
        });
      }
      if (parts.length === 0) {
        res.status(400).json({ error: 'Aucune vidéo ou séquence exploitable fournie.' });
        return;
      }
      factualContext = `Vidéo importée : ${fileName || 'galerie'}
Durée : ${typeof durationSec === 'number' ? `${durationSec.toFixed(1)} secondes` : 'non mesurée'}
Résolution : ${width || '?'}x${height || '?'}
Piste audio détectée : ${hasAudio === false ? 'Non' : 'Oui'}`;
    }

    parts.push({
      text: `Contexte vérifié :\n${factualContext}\n${
        focusQuestion ? `Demande spécifique de l'utilisateur : ${focusQuestion}\n` : ''
      }
Produis une analyse éditoriale et technique complète en français au format JSON strict.
RÈGLES IMPÉRATIVES :
- Ne invente JAMAIS de statistiques fictives (pas de nombre de vues, likes ou partages inventés).
- Base uniquement tes observations sur les images/vidéo/métadonnées réellement fournies ci-dessus.
- "overallScore" est une note qualitative de structure, clarté visuelle et accroche sur 100.
- "scenes" doit contenir 3 à 8 scènes chronologiques observées avec timestamp, titre, notes visuelles et transitions.
- "limitationsNote" reprend fidèlement toute limite d'accès aux données s'il s'agit d'un lien externe.`,
    });

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction:
            'Tu es PRUNELLE VISION, une intelligence artificielle indépendante spécialisée dans la critique vidéo, le montage, la direction visuelle et la stratégie de contenu court et long format. Tes analyses sont précises, honnêtes, constructives et jamais inventées.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              sourceLabel: { type: Type.STRING },
              overallScore: { type: Type.NUMBER },
              summary: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp: { type: Type.STRING },
                    title: { type: Type.STRING },
                    visualNotes: { type: Type.STRING },
                    transitionNotes: { type: Type.STRING },
                  },
                  required: ['timestamp', 'title', 'visualNotes', 'transitionNotes'],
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
              'overallScore',
              'summary',
              'strengths',
              'weaknesses',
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
      })
    );

    const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
    if (limitationsNote && !parsed.limitationsNote) {
      parsed.limitationsNote = limitationsNote;
    }
    if (!parsed.sourceLabel) {
      parsed.sourceLabel = sourceLabel;
    }

    res.json({ report: parsed });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'analyse vidéo.";
    console.error('PRUNELLE VISION /api/vision/analyze error:', err);
    res.status(500).json({ error: message });
  }
});

function withStageTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function extractKeyframesFromVideoFile(
  videoPath: string,
  count = 6
): Promise<Array<{ timestampSec: number; dataUrl: string }>> {
  const probe = await probeMediaWithFfprobe(videoPath);
  const duration = probe && probe.durationSec > 0 ? probe.durationSec : 12;
  const frames: Array<{ timestampSec: number; dataUrl: string }> = [];
  const tempFiles: string[] = [];

  try {
    const step = Math.max(0.5, duration / (count + 1));
    for (let i = 0; i < count; i++) {
      const ts = Math.min(Math.max(0.2, (i + 1) * step), Math.max(0.5, duration - 0.2));
      const framePath = `${videoPath}.kf_${i}.jpg`;
      tempFiles.push(framePath);
      try {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-ss',
            ts.toFixed(2),
            '-i',
            videoPath,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(640,iw)':-2",
            '-q:v',
            '5',
            framePath,
          ],
          { timeout: 6000, maxBuffer: 512 * 1024 }
        );
        if (fs.existsSync(framePath)) {
          const b64 = fs.readFileSync(framePath).toString('base64');
          if (b64) {
            frames.push({
              timestampSec: Number(ts.toFixed(1)),
              dataUrl: `data:image/jpeg;base64,${b64}`,
            });
          }
        }
      } catch {
        // Continue with remaining timestamps
      }
    }
  } finally {
    for (const p of tempFiles) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  return frames;
}

// BLUW UP — Real Multimodal Video & Compatible TikTok Link Analysis (Staged SSE Progress + Timeouts + FFmpeg Keyframe Fallback)
app.post('/api/bluwup/analyze', requireFirebaseAuth, async (req: AuthedRequest, res) => {
  let tempFilePath: string | null = null;
  const wantsSse = (req.get('accept') || '').includes('text/event-stream');
  let sseStarted = false;
  let clientClosed = false;

  req.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  const startSseIfNeeded = () => {
    if (!wantsSse || sseStarted || res.headersSent) return;
    sseStarted = true;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
  };

  const emitProgress = (stage: string, progressPct: number, label: string) => {
    if (!wantsSse || clientClosed) return;
    startSseIfNeeded();
    res.write(`data: ${JSON.stringify({ type: 'progress', stage, progressPct, label })}\n\n`);
  };

  const sendError = (statusCode: number, message: string, extra?: Record<string, unknown>) => {
    if (sseStarted) {
      if (!clientClosed) {
        res.write(
          `data: ${JSON.stringify({ type: 'error', statusCode, error: message, ...(extra || {}) })}\n\n`
        );
      }
      res.end();
      return;
    }
    res.status(statusCode).json({ error: message, ...(extra || {}) });
  };

  const sendSuccess = (payload: Record<string, unknown>) => {
    if (sseStarted) {
      if (!clientClosed) {
        res.write(
          `data: ${JSON.stringify({ type: 'complete', progressPct: 100, label: 'Analyse terminée', payload })}\n\n`
        );
      }
      res.end();
      return;
    }
    res.json(payload);
  };

  try {
    if (!process.env.GEMINI_API_KEY) {
      sendError(503, "La clé API Gemini n'est pas configurée sur le serveur.");
      return;
    }

    const quota = bluwUpDailyQuotaGuard.consume(req.authUid!);
    if (!quota.allowed) {
      sendError(
        429,
        `Quota quotidien d'analyses Bluw Up atteint (${quota.limit}/jour). Reviens demain ou optimise tes séquences.`,
        { code: 'BLUWUP_DAILY_QUOTA', remainingToday: 0, limitPerDay: quota.limit }
      );
      return;
    }

    const {
      sourceType = 'upload',
      uploadToken,
      url,
      fileName,
      durationSec,
      width,
      height,
      hasAudio,
      videoBase64,
      videoMimeType,
      frames = [],
      focusQuestion,
    } = req.body as {
      sourceType?: 'upload' | 'link';
      uploadToken?: string;
      url?: string;
      fileName?: string;
      durationSec?: number;
      width?: number;
      height?: number;
      hasAudio?: boolean;
      videoBase64?: string;
      videoMimeType?: string;
      frames?: Array<{ timestampSec: number; dataUrl: string }>;
      focusQuestion?: string;
    };

    const ai = getAi();
    emitProgress('validating', 20, 'Validation du média et préparation Bluw Up...');

    if (sourceType === 'link') {
      if (!url || !/^https?:\/\//i.test(url.trim())) {
        sendError(400, 'Veuillez fournir une URL publique http(s) valide.');
        return;
      }
      const cleanUrl = url.trim();
      emitProgress('resolving', 38, 'Récupération sécurisée du flux vidéo depuis le lien...');
      const resolved = await withStageTimeout(
        resolveExternalVideoSource(cleanUrl),
        25_000,
        "Le lien vidéo met trop de temps à répondre. Importez la vidéo depuis votre galerie."
      );
      if (!resolved.ok || !resolved.filePath) {
        sendError(
          422,
          resolved.errorMessage ||
            "Impossible de récupérer un flux vidéo réel depuis ce lien. Importez la vidéo depuis votre galerie.",
          { verifiedMeta: resolved.verifiedMeta }
        );
        return;
      }

      tempFilePath = resolved.filePath;
      emitProgress('uploading', 60, 'Préparation du flux vidéo et des séquences pour Bluw Up...');

      let linkFilePart: { fileUri: string; mimeType: string } | undefined;
      let linkFrames: Array<{ timestampSec: number; dataUrl: string }> = [];
      let linkCoverage: 'full_video_audio' | 'keyframes_visual_only' = 'full_video_audio';
      let linkLimitation: string | undefined;

      try {
        const uploaded = await withStageTimeout(
          geminiCircuitBreaker.execute(() =>
            uploadTempFileToGemini(
              ai,
              resolved.filePath!,
              resolved.mimeType || 'video/mp4',
              resolved.verifiedMeta.title || 'bluwup-link-video'
            )
          ),
          35_000,
          "Temps dépassé lors de l'envoi vidéo vers le moteur Bluw Up."
        );
        linkFilePart = { fileUri: uploaded.fileUri, mimeType: uploaded.mimeType };
      } catch {
        // Fallback smoothly to FFmpeg keyframes from the downloaded link video
        emitProgress('extracting', 68, 'Extraction rapide des images clés FFmpeg...');
        linkFrames = await extractKeyframesFromVideoFile(resolved.filePath!, 6);
        if (linkFrames.length === 0) {
          throw new Error(
            "Le traitement du flux vidéo a dépassé le délai. Réessayez avec une vidéo importée depuis la galerie."
          );
        }
        linkCoverage = 'keyframes_visual_only';
        linkLimitation =
          'Le moteur a basculé sur les images clés extraites par FFmpeg suite à un délai réseau sur le flux complet.';
      }

      const metaLines = [
        `Lien analysé : ${cleanUrl}`,
        resolved.verifiedMeta.provider ? `Plateforme : ${resolved.verifiedMeta.provider}` : '',
        resolved.verifiedMeta.author ? `Créateur : ${resolved.verifiedMeta.author}` : '',
        resolved.verifiedMeta.title ? `Titre : ${resolved.verifiedMeta.title}` : '',
        `Source résolue : ${resolved.resolverUsed || 'direct_stream'} (${Math.round(
          (resolved.sizeBytes || 0) / 1024
        )} Ko)`,
      ]
        .filter(Boolean)
        .join('\n');

      emitProgress('analyzing', 82, 'Bluw Up analyse les scènes, la rétention et le montage...');
      const result = await withStageTimeout(
        geminiCircuitBreaker.execute(() =>
          analyzeVideoWithBluwUp({
            ai,
            ownerUid: req.authUid!,
            sourceType: 'link',
            sourceLabel: resolved.verifiedMeta.title || cleanUrl.slice(0, 160),
            focusQuestion,
            metaText: metaLines,
            filePart: linkFilePart,
            frames: linkFrames,
            analysisCoverage: linkCoverage,
            limitationsNote: linkLimitation,
          })
        ),
        55_000,
        "L'analyse vidéo Bluw Up a expiré. Réessayez avec un extrait plus court."
      );

      sendSuccess({
        ...result,
        remainingToday: quota.remaining,
        limitPerDay: quota.limit,
      });
      return;
    }

    // Upload branch: prefer streamed uploadToken -> inline videoBase64 -> client/server keyframes
    let filePart: { fileUri: string; mimeType: string } | undefined;
    let workingFrames = Array.isArray(frames) ? frames : [];
    let coverage: 'full_video_audio' | 'direct_video_stream' | 'keyframes_visual_only' =
      'keyframes_visual_only';
    let limitationsNote: string | undefined;

    if (uploadToken) {
      const entry = getUploadedVideoToken(uploadToken, req.authUid!);
      if (entry) {
        filePart = { fileUri: entry.fileUri, mimeType: entry.mimeType };
        coverage = hasAudio === false ? 'direct_video_stream' : 'full_video_audio';
      } else if (workingFrames.length > 0) {
        coverage = 'keyframes_visual_only';
        limitationsNote =
          "Le fichier vidéo temporaire a expiré, mais Bluw Up a analysé les images clés réelles extraites de votre vidéo.";
      } else {
        sendError(404, 'Le fichier vidéo envoyé a expiré. Veuillez réimporter la vidéo.');
        return;
      }
    } else if (videoBase64 && videoMimeType) {
      emitProgress('uploading', 48, 'Préparation du flux vidéo pour analyse multimodale...');
      try {
        const cleanB64 = videoBase64.includes(',') ? videoBase64.split(',')[1] : videoBase64;
        const buf = Buffer.from(cleanB64, 'base64');
        const normMime = normalizeVideoMimeType(videoMimeType, fileName);
        const ext = getVideoExtForMime(normMime);
        const osTmp = path.join(os.tmpdir(), `bluwup-b64-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
        fs.writeFileSync(osTmp, buf);
        tempFilePath = osTmp;
        const uploaded = await withStageTimeout(
          geminiCircuitBreaker.execute(() =>
            uploadTempFileToGemini(ai, osTmp, normMime, fileName || 'bluwup-inline')
          ),
          35_000,
          'Temps dépassé lors du transfert du flux vidéo.'
        );
        filePart = { fileUri: uploaded.fileUri, mimeType: uploaded.mimeType };
        coverage = hasAudio === false ? 'direct_video_stream' : 'full_video_audio';
      } catch (uploadErr) {
        if (workingFrames.length === 0 && tempFilePath && fs.existsSync(tempFilePath)) {
          emitProgress('extracting', 62, 'Extraction des séquences clés via FFmpeg...');
          workingFrames = await extractKeyframesFromVideoFile(tempFilePath, 6);
        }
        if (workingFrames.length > 0) {
          filePart = undefined;
          coverage = 'keyframes_visual_only';
          limitationsNote =
            "Le conteneur vidéo n'a pas pu être ingéré directement ; analyse effectuée sur les images clés extraites.";
        } else {
          throw uploadErr;
        }
      }
    } else if (workingFrames.length === 0) {
      sendError(400, 'Aucune vidéo ou séquence exploitable fournie.');
      return;
    } else {
      coverage = 'keyframes_visual_only';
      limitationsNote =
        "Analyse basée sur les images clés extraites de la vidéo (le flux audio complet n'était pas joint).";
    }

    const metaText = [
      `Fichier : ${fileName || 'galerie'}`,
      `Durée : ${typeof durationSec === 'number' ? `${durationSec.toFixed(1)} secondes` : 'non mesurée'}`,
      `Résolution : ${width || '?'}x${height || '?'}`,
      `Piste audio détectée : ${hasAudio === false ? 'Non' : 'Oui'}`,
    ].join('\n');

    emitProgress('analyzing', 82, 'Bluw Up analyse les scènes, la rythmique et l’audio...');
    const result = await withStageTimeout(
      geminiCircuitBreaker.execute(() =>
        analyzeVideoWithBluwUp({
          ai,
          ownerUid: req.authUid!,
          sourceType: 'upload',
          sourceLabel: fileName || 'Vidéo importée',
          focusQuestion,
          metaText,
          filePart,
          frames: workingFrames,
          analysisCoverage: coverage,
          limitationsNote,
        })
      ),
      55_000,
      "L'analyse vidéo Bluw Up a dépassé le délai maximal. Réessayez avec une vidéo plus courte."
    );

    emitProgress('finalizing', 95, 'Finalisation du rapport structuré...');
    sendSuccess({
      ...result,
      remainingToday: quota.remaining,
      limitPerDay: quota.limit,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'analyse Bluw Up.";
    console.error('BLUW UP /api/bluwup/analyze error:', err);
    sendError(500, message);
  } finally {
    if (tempFilePath) {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
});

// BLUW UP — Follow-up Video Q&A Grounded in Analyzed Media / Report
app.post('/api/bluwup/ask', requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const { contextId, question, history = [], fallbackReport } = req.body as {
      contextId?: string;
      question?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      fallbackReport?: Record<string, unknown>;
    };

    if (!question || !question.trim()) {
      res.status(400).json({ error: 'Une question sur la vidéo est requise.' });
      return;
    }

    const answerRes = await geminiCircuitBreaker.execute(() =>
      askVideoQuestionWithBluwUp({
        ai: getAi(),
        ownerUid: req.authUid!,
        contextId,
        question: question.trim().slice(0, 1200),
        history,
        fallbackReport: fallbackReport as never,
      })
    );

    res.json(answerRes);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Erreur lors de la réponse Bluw Up.';
    console.error('BLUW UP /api/bluwup/ask error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE — Multi-Scene Coherent Storyboard Video Generator (1-2 min animated sequences, free-tier compatible)
app.post('/api/lia/video', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      prompt,
      aspectRatio = '16:9',
      durationSec = 60,
      referenceImageBase64,
      referenceImageMimeType,
    } = req.body as {
      prompt?: string;
      aspectRatio?: '16:9' | '9:16';
      durationSec?: number;
      referenceImageBase64?: string;
      referenceImageMimeType?: string;
    };

    if (!prompt || prompt.trim().length < 3) {
      res.status(400).json({ error: 'Veuillez décrire la vidéo à créer.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const safeRatio: '16:9' | '9:16' = aspectRatio === '9:16' ? '9:16' : '16:9';
    const targetDuration = Math.max(60, Math.min(120, Math.round(Number(durationSec) || 60)));
    const sceneCount = targetDuration >= 100 ? 10 : 8;
    const vw = safeRatio === '16:9' ? 960 : 540;
    const vh = safeRatio === '16:9' ? 540 : 960;

    const parts: Array<Record<string, unknown>> = [];
    if (referenceImageBase64 && referenceImageMimeType) {
      const cleanB64 = referenceImageBase64.includes(',')
        ? referenceImageBase64.split(',')[1]
        : referenceImageBase64;
      parts.push({
        inlineData: {
          mimeType: referenceImageMimeType,
          data: cleanB64,
        },
      });
    }

    parts.push({
      text: `Crée un film storyboard animé multi-séquences cohérent en français sur le thème : "${prompt.trim().slice(0, 800)}".
Format : ${safeRatio} (viewBox="0 0 ${vw} ${vh}").
Durée totale exacte visée : ${targetDuration} secondes réparties en exactement ${sceneCount} scènes fluides et cohérentes (chaque scène dure environ ${Math.round(
        targetDuration / sceneCount
      )} secondes).
Si une image de référence est fournie, inspire-toi de ses couleurs, sujets et ambiance tout au long des ${sceneCount} scènes pour garder une continuité visuelle.

Pour CHAQUE scène, fournis :
- "sceneNumber" (1 à ${sceneCount})
- "durationSec" (nombre entier, la somme doit faire ~${targetDuration})
- "title" (court titre de scène)
- "narration" (phrase narrative / sous-titre immersif en français, max 130 caractères)
- "cameraMotion" : une valeur parmi "zoom-in", "zoom-out", "pan-left", "pan-right", "drift"
- "palette" : tableau de 3 codes hex harmonieux
- "svgScene" : un SVG artistique complet (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}">...</svg>) avec dégradés, arrière-plan atmosphérique, silhouettes/sujets expressifs, lumière et profondeur, SANS balise <script> ni lien externe ni texte illisible.`,
    });

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction:
            'Tu es le réalisateur storyboard de LIA PRUNELLE. Tu conçois des séquences visuelles cohérentes, poétiques et cinématographiques prêtes pour un rendu vidéo WebM.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              styleSummary: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.NUMBER },
                    durationSec: { type: Type.NUMBER },
                    title: { type: Type.STRING },
                    narration: { type: Type.STRING },
                    cameraMotion: { type: Type.STRING },
                    palette: { type: Type.ARRAY, items: { type: Type.STRING } },
                    svgScene: { type: Type.STRING },
                  },
                  required: [
                    'sceneNumber',
                    'durationSec',
                    'title',
                    'narration',
                    'cameraMotion',
                    'palette',
                    'svgScene',
                  ],
                },
              },
            },
            required: ['title', 'styleSummary', 'scenes'],
          },
        },
      })
    );

    const parsed = JSON.parse(response.text || '{}') as {
      title?: string;
      styleSummary?: string;
      scenes?: Array<{
        sceneNumber?: number;
        durationSec?: number;
        title?: string;
        narration?: string;
        cameraMotion?: string;
        palette?: string[];
        svgScene?: string;
      }>;
    };

    const allowedMotion = new Set(['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'drift']);
    const cleanScenes = (parsed.scenes || []).slice(0, 12).map((s, idx) => {
      const safeSvg = (s.svgScene || '').replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
      return {
        sceneNumber: s.sceneNumber || idx + 1,
        durationSec: Math.max(4, Math.min(20, Math.round(Number(s.durationSec) || 8))),
        title: (s.title || `Scène ${idx + 1}`).slice(0, 80),
        narration: (s.narration || '').slice(0, 150),
        cameraMotion: allowedMotion.has(s.cameraMotion || '')
          ? (s.cameraMotion as 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'drift')
          : 'zoom-in',
        palette: [
          s.palette?.[0] || '#120F1A',
          s.palette?.[1] || '#6B2D5C',
          s.palette?.[2] || '#DFB5D5',
        ] as [string, string, string],
        svgScene: safeSvg.includes('<svg')
          ? safeSvg
          : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}"><rect width="${vw}" height="${vh}" fill="#120F1A"/><circle cx="${vw / 2}" cy="${vh / 2}" r="120" fill="#6B2D5C" opacity="0.7"/></svg>`,
      };
    });

    const totalDurationSec = cleanScenes.reduce((sum, s) => sum + s.durationSec, 0);

    res.json({
      storyboard: {
        title: (parsed.title || prompt.slice(0, 50)).slice(0, 120),
        aspectRatio: safeRatio,
        totalDurationSec,
        styleSummary: (parsed.styleSummary || 'Séquence narrative multi-scènes').slice(0, 240),
        scenes: cleanScenes,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la création vidéo.';
    console.error('LIA PRUNELLE /api/lia/video error:', err);
    res.status(500).json({ error: message });
  }
});

// LIA PRUNELLE OFFLINE — Catalog, Curated Knowledge Packs & Allowlisted Resumable GGUF Proxy
app.get('/api/lia-offline/catalog', (_req, res) => {
  res.json({
    models: LIA_OFFLINE_MODELS,
    knowledgePacks: getAllKnowledgePackSummaries(),
  });
});

app.get('/api/lia-offline/packs/:packId', (req, res) => {
  const packId = String(req.params.packId || '').trim();
  if (!isValidKnowledgePackId(packId)) {
    res.status(404).json({ error: 'Pack de connaissances introuvable.' });
    return;
  }
  const bundle = buildKnowledgePackBundle(packId);
  if (!bundle) {
    res.status(404).json({ error: 'Pack de connaissances introuvable.' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('X-Pack-Sha256', bundle.sha256);
  res.json(bundle);
});

app.get('/api/lia-offline/models/:modelId/metadata', async (req, res) => {
  const spec = getOfflineModelSpec(String(req.params.modelId || '').trim());
  if (!spec) {
    res.status(404).json({ error: 'Modèle GGUF introuvable dans le catalogue vérifié.' });
    return;
  }
  try {
    const headRes = await fetch(spec.downloadUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    const remoteSize = Number(headRes.headers.get('content-length') || spec.sizeBytes);
    const linkedEtag = (headRes.headers.get('x-linked-etag') || headRes.headers.get('etag') || '').replace(/"/g, '');
    res.json({
      id: spec.id,
      name: spec.name,
      sizeBytes: Number.isFinite(remoteSize) && remoteSize > 0 ? remoteSize : spec.sizeBytes,
      sha256: linkedEtag.length === 64 ? linkedEtag : spec.sha256,
      licenseId: spec.licenseId,
      commercialAllowed: spec.commercialAllowed,
      downloadUrl: spec.downloadUrl,
    });
  } catch {
    res.json({
      id: spec.id,
      name: spec.name,
      sizeBytes: spec.sizeBytes,
      sha256: spec.sha256,
      licenseId: spec.licenseId,
      commercialAllowed: spec.commercialAllowed,
      downloadUrl: spec.downloadUrl,
    });
  }
});

app.all('/api/lia-offline/models/:modelId/download', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }
  const spec = getOfflineModelSpec(String(req.params.modelId || '').trim());
  if (!spec) {
    res.status(404).json({ error: 'Modèle GGUF non autorisé.' });
    return;
  }

  // Strict catalog allowlist — never accepts arbitrary URLs from client input
  const targetUrl = spec.downloadUrl;
  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.protocol !== 'https:' || parsedTarget.hostname !== 'huggingface.co') {
    res.status(403).json({ error: 'Source de modèle non autorisée.' });
    return;
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': 'Prunelle-LiaOffline/1.0',
  };
  const rangeHeader = req.get('range');
  if (rangeHeader && /^bytes=\d+-\d*$/.test(rangeHeader.trim())) {
    upstreamHeaders.Range = rangeHeader.trim();
  }

  const abortCtrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortCtrl.abort();
  });

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: abortCtrl.signal,
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).json({
        error: `Erreur lors de la récupération du modèle GGUF (HTTP ${upstream.status}).`,
      });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', `"${spec.sha256}"`);
    res.setHeader('X-Expected-Sha256', spec.sha256);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${spec.hfFilename}"`
    );

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return;
    }
    if (!res.headersSent) {
      res.status(502).json({
        error: 'Téléchargement distant interrompu. Vérifiez votre connexion et réessayez.',
      });
    }
  }
});

// PRUNELLE AI — Audio Voice Transcription (gemini-3.5-transcribe)
app.post('/api/ai/transcribe', requireFirebaseAuth, async (req, res) => {
  try {
    const { audioBase64, audioMimeType = 'audio/webm', targetLanguage } = req.body as {
      audioBase64?: string;
      audioMimeType?: string;
      targetLanguage?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: 'Un flux audio est requis pour la transcription.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
    const cleanMime = audioMimeType.split(';')[0].trim() || 'audio/webm';

    const trRes = await geminiCircuitBreaker.execute(() =>
      getAiBeta().models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            { inlineData: { mimeType: cleanMime, data: cleanBase64 } },
            {
              text: targetLanguage
                ? `Transcribe this audio accurately and translate it naturally into ${targetLanguage} if needed.`
                : 'Transcribe this audio faithfully in its original spoken language. Return only the clean transcription.',
            },
          ],
        },
      })
    );

    const transcript = (trRes.text || '').trim();
    if (!transcript) {
      res.status(502).json({ error: 'Impossible de transcrire ce message vocal.' });
      return;
    }

    res.json({ transcript });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la transcription.';
    console.error('PRUNELLE /api/ai/transcribe error:', err);
    res.status(500).json({ error: message });
  }
});

// PRUNELLE AI — Instant Message Translation
app.post('/api/ai/translate', requireFirebaseAuth, async (req, res) => {
  try {
    const { text, targetLanguage = 'français' } = req.body as {
      text?: string;
      targetLanguage?: string;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Un texte à traduire est requis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Traduis fidèlement le texte suivant en ${targetLanguage} sans ajouter de commentaire superflu.\n\nTexte :\n${text.trim().slice(0, 4000)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translatedText: { type: Type.STRING },
              detectedLanguage: { type: Type.STRING },
            },
            required: ['translatedText', 'detectedLanguage'],
          },
        },
      })
    );

    const parsed = JSON.parse(response.text || '{}') as {
      translatedText?: string;
      detectedLanguage?: string;
    };

    res.json({
      translatedText: (parsed.translatedText || '').trim() || text.trim(),
      detectedLanguage: parsed.detectedLanguage || 'Inconnue',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la traduction.';
    console.error('PRUNELLE /api/ai/translate error:', err);
    res.status(500).json({ error: message });
  }
});

// PRUNELLE AI — In-Chat Context Assistant (summarize, smart replies, draft, search highlights, Q&A)
app.post('/api/ai/chat-assist', requireFirebaseAuth, async (req, res) => {
  try {
    const {
      action = 'summarize',
      messages = [],
      query = '',
      prompt = '',
      userName = 'Utilisateur',
    } = req.body as {
      action?: 'summarize' | 'smart_replies' | 'draft' | 'search_highlights' | 'ask';
      messages?: Array<{ sender: string; text: string; time?: string }>;
      query?: string;
      prompt?: string;
      userName?: string;
    };

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "La clé API Gemini n'est pas configurée sur le serveur.",
      });
      return;
    }

    const recentMsgs = Array.isArray(messages)
      ? messages
          .slice(-45)
          .map((m) => `${m.sender || 'Membre'}${m.time ? ` (${m.time})` : ''}: ${(m.text || '').slice(0, 400)}`)
          .join('\n')
      : '';

    const taskPrompts: Record<string, string> = {
      summarize: `Résume de façon claire et structurée les points clés, décisions et sujets importants de cette conversation (en français).`,
      smart_replies: `Propose 3 réponses rapides naturelles, courtes et pertinentes (max 12 mots chacune) adaptées au dernier message reçu par ${userName}.`,
      draft: `Rédige un message prêt à envoyer en français en tenant compte du contexte de la discussion et de cette instruction : "${prompt}".`,
      search_highlights: `Analyse la discussion pour la recherche "${query}" et liste jusqu'à 5 passages ou décisions pertinents.`,
      ask: `Réponds précisément à la question suivante de ${userName} à propos de la conversation : "${prompt || query}".`,
    };

    const response = await geminiCircuitBreaker.execute(() =>
      getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Contexte de la discussion :\n${recentMsgs || '(Discussion vide)'}\n\nConsigne :\n${taskPrompts[action] || taskPrompts.summarize}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Tu es LIA PRUNELLE intégrée directement dans une messagerie. Sois précise, utile, respectueuse de la vie privée et réponds en français naturel.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              answer: { type: Type.STRING },
              draft: { type: Type.STRING },
              smartReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
        },
      })
    );

    const parsed = JSON.parse(response.text || '{}') as {
      summary?: string;
      answer?: string;
      draft?: string;
      smartReplies?: string[];
      highlights?: string[];
    };

    res.json({
      summary: parsed.summary || '',
      answer: parsed.answer || '',
      draft: parsed.draft || '',
      smartReplies: Array.isArray(parsed.smartReplies) ? parsed.smartReplies.slice(0, 4) : [],
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 6) : [],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur assistant conversation.';
    console.error('PRUNELLE /api/ai/chat-assist error:', err);
    res.status(500).json({ error: message });
  }
});

// PRUNELLE — Persistent Server-Side Scheduled Messages API
app.get('/api/scheduled-messages', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.authUid!;
  const conversationId =
    typeof req.query.conversationId === 'string' ? req.query.conversationId.trim() : undefined;
  const dueOnly = req.query.dueOnly === 'true' || req.query.dueOnly === '1';
  const items = scheduledMessagesService.listScheduledMessages(uid, {
    conversationId,
    dueOnly,
  });
  res.json({ items, serverNowMs: Date.now() });
});

app.post('/api/scheduled-messages', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid!;
    const body = req.body as Record<string, unknown>;
    const item = scheduledMessagesService.upsertScheduledMessage(uid, {
      id: typeof body.id === 'string' ? body.id : '',
      conversationId: typeof body.conversationId === 'string' ? body.conversationId : '',
      conversationTitle:
        typeof body.conversationTitle === 'string' ? body.conversationTitle : undefined,
      participantIds: Array.isArray(body.participantIds) ? (body.participantIds as string[]) : [],
      senderName: typeof body.senderName === 'string' ? body.senderName : 'Utilisateur PRUNELLE',
      senderPhotoURL:
        typeof body.senderPhotoURL === 'string' ? body.senderPhotoURL : undefined,
      text: typeof body.text === 'string' ? body.text : '',
      encrypted: Boolean(body.encrypted),
      iv: typeof body.iv === 'string' ? body.iv : undefined,
      scheduledForMs:
        typeof body.scheduledForMs === 'number'
          ? body.scheduledForMs
          : typeof body.scheduledAtIso === 'string'
          ? Date.parse(body.scheduledAtIso)
          : NaN,
      timezone: typeof body.timezone === 'string' ? body.timezone : undefined,
    });
    res.status(201).json({ item, serverNowMs: Date.now() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur programmation message.';
    res.status(400).json({ error: message });
  }
});

app.patch(
  '/api/scheduled-messages/:id',
  requireFirebaseAuth,
  (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.authUid!;
      const body = req.body as Record<string, unknown>;
      const item = scheduledMessagesService.updateScheduledMessage(uid, req.params.id, {
        text: typeof body.text === 'string' ? body.text : undefined,
        encrypted: typeof body.encrypted === 'boolean' ? body.encrypted : undefined,
        iv: typeof body.iv === 'string' ? body.iv : undefined,
        scheduledForMs:
          typeof body.scheduledForMs === 'number'
            ? body.scheduledForMs
            : typeof body.scheduledAtIso === 'string'
            ? Date.parse(body.scheduledAtIso)
            : undefined,
        timezone: typeof body.timezone === 'string' ? body.timezone : undefined,
      });
      res.json({ item, serverNowMs: Date.now() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur mise à jour programmation.';
      res.status(400).json({ error: message });
    }
  }
);

app.post(
  '/api/scheduled-messages/:id/cancel',
  requireFirebaseAuth,
  (req: AuthedRequest, res: Response) => {
    try {
      const item = scheduledMessagesService.cancelScheduledMessage(req.authUid!, req.params.id);
      res.json({ item, serverNowMs: Date.now() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur annulation programmation.';
      res.status(400).json({ error: message });
    }
  }
);

app.post(
  '/api/scheduled-messages/:id/ack-sent',
  requireFirebaseAuth,
  (req: AuthedRequest, res: Response) => {
    try {
      const result = scheduledMessagesService.ackSentScheduledMessage(req.authUid!, req.params.id);
      res.json({ ...result, serverNowMs: Date.now() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur confirmation envoi.';
      res.status(400).json({ error: message });
    }
  }
);

app.delete(
  '/api/scheduled-messages/:id',
  requireFirebaseAuth,
  (req: AuthedRequest, res: Response) => {
    const deleted = scheduledMessagesService.deleteScheduledMessage(req.authUid!, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Message programmé introuvable.' });
      return;
    }
    res.json({ ok: true, id: req.params.id, serverNowMs: Date.now() });
  }
);

// HTTP + WebSocket Servers (noServer mode so /ws and /ws/lia-live never collide on HTTP upgrade)
const server = http.createServer(app);
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 64 * 1024, // 64 KB hard frame limit per messaging/signaling event
});
const liaLiveWss = new WebSocketServer({
  noServer: true,
  maxPayload: 2 * 1024 * 1024,
});

wss.on('connection', (ws: ScaleClientSocket) => {
  wsRoomHub.registerSocket(ws);

  ws.on('message', async (raw) => {
    if (!wsRoomHub.checkRateLimit(ws)) {
      try {
        ws.send(JSON.stringify({ type: 'error', code: 'WS_RATE_LIMIT', message: 'Trop de messages rapides.' }));
        ws.close(1008, 'Rate limit exceeded');
      } catch {
        // Ignore
      }
      return;
    }

    try {
      const payload = JSON.parse(raw.toString()) as {
        type?: string;
        uid?: string;
        idToken?: string;
        conversationId?: string;
        groupCallId?: string;
        targetUid?: string;
        callId?: string;
        signalType?: string;
        signalPayload?: unknown;
        displayName?: string;
        isTyping?: boolean;
        notification?: Record<string, unknown>;
      };

      if (!payload || typeof payload.type !== 'string') return;

      if (payload.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
        return;
      }

      if (payload.type === 'auth') {
        const rawUid = typeof payload.uid === 'string' ? payload.uid.trim() : '';
        if (typeof payload.idToken === 'string' && payload.idToken.trim().length > 0) {
          const verified = await verifyFirebaseIdToken(
            payload.idToken.trim(),
            firebaseAppletConfig.projectId
          );
          if (!verified || (rawUid && verified.uid !== rawUid)) {
            try {
              ws.send(JSON.stringify({ type: 'auth_error', code: 'INVALID_TOKEN' }));
              ws.close(4001, 'Invalid Firebase ID token');
            } catch {
              // Ignore
            }
            return;
          }
          wsRoomHub.bindUser(ws, verified.uid, true);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'auth_ok', uid: verified.uid, verified: true }));
          }
          return;
        }
        // Reject unauthenticated auth attempts without cryptographic Firebase ID token
        try {
          ws.send(JSON.stringify({ type: 'auth_error', code: 'TOKEN_REQUIRED' }));
          ws.close(4001, 'Firebase ID token required');
        } catch {
          // Ignore
        }
        return;
      }

      if (!ws.verifiedAuth || !ws.uid) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', code: 'AUTH_REQUIRED' }));
        }
        return;
      }

      if (payload.type === 'join' && typeof payload.conversationId === 'string') {
        wsRoomHub.joinConversation(ws, payload.conversationId);
        return;
      }

      if (payload.type === 'leave' && typeof payload.conversationId === 'string') {
        wsRoomHub.leaveConversation(ws, payload.conversationId);
        return;
      }

      if (payload.type === 'join_group_call' && typeof payload.groupCallId === 'string') {
        wsRoomHub.joinGroupCall(ws, payload.groupCallId);
        return;
      }

      if (payload.type === 'leave_group_call' && typeof payload.groupCallId === 'string') {
        wsRoomHub.leaveGroupCall(ws, payload.groupCallId);
        return;
      }

      const senderUid = ws.uid;

      if (payload.type === 'typing' && typeof payload.conversationId === 'string') {
        wsRoomHub.broadcastToConversation(
          payload.conversationId,
          {
            type: 'typing',
            conversationId: payload.conversationId,
            uid: senderUid,
            displayName: typeof payload.displayName === 'string' ? payload.displayName.slice(0, 60) : '',
            isTyping: Boolean(payload.isTyping),
          },
          ws
        );
      } else if (payload.type === 'chat_ping' && typeof payload.conversationId === 'string') {
        // Ultra-fast O(1) room nudge to wake conversation listeners immediately
        wsRoomHub.broadcastToConversation(
          payload.conversationId,
          {
            type: 'chat_ping',
            conversationId: payload.conversationId,
            uid: senderUid,
            ts: Date.now(),
          },
          ws
        );
      } else if (payload.type === 'group_signal' && typeof payload.groupCallId === 'string') {
        wsRoomHub.broadcastToGroupCall(
          payload.groupCallId,
          {
            type: 'group_signal',
            groupCallId: payload.groupCallId,
            uid: senderUid,
            toUid: typeof payload.targetUid === 'string' ? payload.targetUid.slice(0, 128) : undefined,
            signalType: typeof payload.signalType === 'string' ? payload.signalType.slice(0, 32) : 'sync',
            signalPayload: payload.signalPayload ?? null,
          },
          ws
        );
      } else if (
        payload.type === 'call_signal' &&
        typeof payload.targetUid === 'string' &&
        typeof payload.callId === 'string'
      ) {
        // Requires cryptographically verified auth on WS for targeted call signaling if idToken was used
        if (!ws.verifiedAuth) return;
        wsRoomHub.sendToUser(
          payload.targetUid,
          {
            type: 'call_signal',
            fromUid: senderUid,
            targetUid: payload.targetUid,
            callId: payload.callId.slice(0, 128),
            signalType: typeof payload.signalType === 'string' ? payload.signalType.slice(0, 32) : 'ring',
            payload: payload.signalPayload ?? null,
            ts: Date.now(),
          },
          ws
        );
      } else if (
        payload.type === 'notify' &&
        typeof payload.targetUid === 'string' &&
        payload.notification &&
        typeof payload.notification === 'object'
      ) {
        if (!ws.verifiedAuth) return;
        wsRoomHub.sendToUser(
          payload.targetUid,
          {
            type: 'notify',
            fromUid: senderUid,
            recipientId: payload.targetUid,
            notification: payload.notification,
            ts: Date.now(),
          },
          ws
        );
      }
    } catch {
      // Ignore malformed JSON payloads
    }
  });

  ws.on('close', () => {
    wsRoomHub.removeSocket(ws);
  });

  ws.on('error', () => {
    wsRoomHub.removeSocket(ws);
  });
});

// LIA PRUNELLE — Real-Time Gemini 3.8 Live Hands-Free Voice Call Bridge (/ws/lia-live)
interface LiaLiveStartConfig {
  avatarGender?: 'female' | 'male';
  voiceName?: string;
  userName?: string;
  mode?: LiaModeServer;
  memories?: string[];
  memoryContext?: string;
  recalledHistory?: LiaHistoryItemServer[];
  history?: LiaHistoryItemServer[];
  companionPrefs?: LiaCompanionPrefsServer;
}

liaLiveWss.on('connection', (ws: WebSocket) => {
  let liveSession: Session | null = null;
  let closed = false;
  let connecting = false;
  let audioBufferQueue: string[] = [];
  let textBufferQueue: string[] = [];

  const safeSend = (payload: Record<string, unknown>) => {
    if (!closed && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore send error on closing socket
      }
    }
  };

  const closeGeminiSession = () => {
    const s = liveSession;
    liveSession = null;
    audioBufferQueue = [];
    textBufferQueue = [];
    if (s) {
      try {
        s.close();
      } catch {
        // Ignore close errors
      }
    }
  };

  const heartbeat = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      safeSend({ type: 'pong', ts: Date.now() });
    }
  }, 20_000);

  ws.on('message', async (raw) => {
    if (closed) return;
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        idToken?: string;
        config?: LiaLiveStartConfig & { idToken?: string };
        data?: string;
        text?: string;
      };

      if (msg.type === 'ping') {
        safeSend({ type: 'pong', ts: Date.now() });
        return;
      }

      if (msg.type === 'stop') {
        closeGeminiSession();
        safeSend({ type: 'stopped' });
        return;
      }

      if (msg.type === 'start') {
        const rawToken =
          (typeof msg.idToken === 'string' && msg.idToken.trim()) ||
          (typeof msg.config?.idToken === 'string' && msg.config.idToken.trim()) ||
          '';
        const verified = rawToken
          ? await verifyFirebaseIdToken(rawToken, firebaseAppletConfig.projectId)
          : null;
        if (!verified) {
          safeSend({
            type: 'auth_error',
            code: 'INVALID_TOKEN',
            message: 'Authentification Firebase requise pour démarrer un appel vocal LIA.',
          });
          try {
            ws.close(4001, 'Invalid Firebase ID token');
          } catch {
            // Ignore
          }
          return;
        }
        if (!process.env.GEMINI_API_KEY) {
          safeSend({
            type: 'error',
            code: 'NO_API_KEY',
            message: "La clé API Gemini n'est pas configurée sur le serveur.",
          });
          return;
        }
        if (connecting) return;
        closeGeminiSession();
        connecting = true;

        const cfg = msg.config || {};
        const avatarGender = cfg.avatarGender === 'male' ? 'male' : 'female';
        const defaultVoice = avatarGender === 'male' ? 'Puck' : 'Kore';
        const voiceName =
          cfg.voiceName && ALLOWED_LIA_VOICES.has(cfg.voiceName)
            ? cfg.voiceName
            : defaultVoice;

        const mergedPrefs: LiaCompanionPrefsServer = {
          ...(cfg.companionPrefs || {}),
          avatarGender,
        };

        const systemInstruction = buildBestFriendSystemInstruction({
          mode: cfg.mode || 'companion',
          userName: cfg.userName,
          memories: Array.isArray(cfg.memories) ? cfg.memories.slice(0, 32) : [],
          memoryContext: typeof cfg.memoryContext === 'string' ? cfg.memoryContext : '',
          history: Array.isArray(cfg.history) ? cfg.history.slice(-10) : [],
          recalledHistory: Array.isArray(cfg.recalledHistory) ? cfg.recalledHistory.slice(0, 4) : [],
          companionPrefs: mergedPrefs,
          channel: 'live',
        });

        try {
          const liveTools: Tool[] = [
            {
              functionDeclarations: [
                {
                  name: 'afficher_tableau_explication',
                  description:
                    "Ouvre ou met à jour le Tableau Intelligent avec un schéma pédagogique (biologie, physique, chimie, maths, géométrie, géographie, histoire) quand l'utilisateur demande comment fonctionne un phénomène ou souhaite un dessin plus simple/plus détaillé.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      topic: {
                        type: Type.STRING,
                        description:
                          'Sujet clair du schéma à afficher en français (ex: Fonctionnement du cœur humain, Circuit électrique simple, Théorème de Pythagore).',
                      },
                      subject: {
                        type: Type.STRING,
                        enum: [
                          'biologie',
                          'physique',
                          'chimie',
                          'maths',
                          'geographie',
                          'histoire',
                          'informatique',
                          'autre',
                        ],
                      },
                      complexity: {
                        type: Type.STRING,
                        enum: ['simple', 'standard', 'detaille'],
                      },
                    },
                    required: ['topic'],
                  },
                },
                {
                  name: 'changer_etape_tableau',
                  description:
                    "Met en surbrillance une étape précise (0, 1, 2...) du Tableau Intelligent déjà ouvert pendant l'explication vocale.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      stepIndex: {
                        type: Type.NUMBER,
                        description: "Index de l'étape à surligner (0 pour la première étape, 1 pour la deuxième, etc.).",
                      },
                    },
                    required: ['stepIndex'],
                  },
                },
              ],
            },
          ];

          const session = await getAiBeta().live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: liveTools,
              systemInstruction,
            },
            callbacks: {
              onmessage: (serverMsg) => {
                if (closed) return;

                const toolCalls = serverMsg.toolCall?.functionCalls;
                if (Array.isArray(toolCalls) && toolCalls.length > 0) {
                  const responses: Array<{ id?: string; name?: string; response: Record<string, unknown> }> = [];
                  for (const fc of toolCalls) {
                    const args = (fc.args || {}) as Record<string, unknown>;
                    if (fc.name === 'afficher_tableau_explication') {
                      const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
                      const subject = typeof args.subject === 'string' ? args.subject : 'general';
                      const complexity =
                        args.complexity === 'simple' || args.complexity === 'detaille'
                          ? args.complexity
                          : 'standard';
                      if (topic) {
                        safeSend({
                          type: 'board_command',
                          action: 'open',
                          topic,
                          subject,
                          complexity,
                        });
                      }
                      responses.push({
                        id: fc.id,
                        name: fc.name,
                        response: {
                          ok: true,
                          displayed: topic,
                          complexity,
                        },
                      });
                    } else if (fc.name === 'changer_etape_tableau') {
                      const rawIdx = typeof args.stepIndex === 'number' ? Math.max(0, Math.round(args.stepIndex)) : 0;
                      safeSend({
                        type: 'board_command',
                        action: 'step',
                        stepIndex: rawIdx,
                      });
                      responses.push({
                        id: fc.id,
                        name: fc.name,
                        response: { ok: true, stepIndex: rawIdx },
                      });
                    }
                  }
                  if (responses.length > 0 && liveSession) {
                    try {
                      liveSession.sendToolResponse({ functionResponses: responses });
                    } catch {
                      // Non-fatal if session closing
                    }
                  }
                }

                const sc = serverMsg.serverContent;
                if (!sc) return;

                if (sc.interrupted) {
                  safeSend({ type: 'interrupted' });
                }

                if (sc.inputTranscription?.text) {
                  safeSend({
                    type: 'input_transcript',
                    text: sc.inputTranscription.text,
                  });
                }

                if (sc.outputTranscription?.text) {
                  safeSend({
                    type: 'output_transcript',
                    text: sc.outputTranscription.text,
                  });
                }

                const parts = sc.modelTurn?.parts;
                if (Array.isArray(parts)) {
                  for (const part of parts) {
                    if (part?.inlineData?.data) {
                      safeSend({
                        type: 'audio',
                        data: part.inlineData.data,
                        mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                      });
                    }
                  }
                }

                if (sc.turnComplete) {
                  safeSend({ type: 'turn_complete' });
                }
              },
              onerror: (errEv) => {
                const errMsg =
                  errEv instanceof Error
                    ? errEv.message
                    : (errEv as { message?: string })?.message || 'Erreur de session vocale Gemini Live.';
                safeSend({ type: 'error', code: 'LIVE_ERROR', message: errMsg });
              },
              onclose: () => {
                if (!closed && liveSession === session) {
                  liveSession = null;
                  safeSend({ type: 'session_closed' });
                }
              },
            },
          });

          if (closed) {
            try {
              session.close();
            } catch {
              // Ignore
            }
            return;
          }

          liveSession = session;

          // Seed brief recent context into session so LIA remembers what was just talked about
          const recentTurns = Array.isArray(cfg.history)
            ? cfg.history
                .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
                .slice(-6)
                .map((h) => ({
                  role: h.role === 'assistant' ? 'model' : 'user',
                  parts: [{ text: h.text.slice(0, 400) }],
                }))
            : [];
          if (recentTurns.length > 0) {
            try {
              session.sendClientContent({
                turns: recentTurns,
                turnComplete: false,
              });
            } catch {
              // Non-fatal if prefill unsupported
            }
          }

          // Signal readiness only once liveSession is assigned & seeded
          safeSend({ type: 'ready', voiceName, avatarGender });

          // Flush any early audio/text buffered while connecting
          if (audioBufferQueue.length > 0) {
            for (const b64 of audioBufferQueue) {
              try {
                session.sendRealtimeInput({
                  audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
                });
              } catch {
                break;
              }
            }
            audioBufferQueue = [];
          }
          if (textBufferQueue.length > 0) {
            for (const txt of textBufferQueue) {
              try {
                session.sendClientContent({
                  turns: [{ role: 'user', parts: [{ text: txt }] }],
                  turnComplete: true,
                });
              } catch {
                break;
              }
            }
            textBufferQueue = [];
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Impossible d’ouvrir la conversation vocale en direct.';
          safeSend({ type: 'error', code: 'CONNECT_FAILED', message });
        } finally {
          connecting = false;
        }
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        if (liveSession) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (connecting && audioBufferQueue.length < 30) {
          audioBufferQueue.push(msg.data);
        }
        return;
      }

      if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim().length > 0) {
        const cleanTxt = msg.text.trim().slice(0, 1200);
        if (liveSession) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: cleanTxt }] }],
            turnComplete: true,
          });
        } else if (connecting && textBufferQueue.length < 5) {
          textBufferQueue.push(cleanTxt);
        }
        return;
      }

      if (msg.type === 'board_context') {
        const boardMeta = (msg as { boardSummary?: string }).boardSummary;
        if (liveSession && typeof boardMeta === 'string' && boardMeta.trim()) {
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `[Contexte Tableau Intelligent affiché à l'écran] ${boardMeta.trim().slice(0, 1500)}`,
                  },
                ],
              },
            ],
            turnComplete: false,
          });
        }
        return;
      }

      if (msg.type === 'board_focus') {
        const focusPayload = msg as {
          boardTitle?: string;
          elementLabel?: string;
          elementExplanation?: string;
        };
        if (liveSession && focusPayload.elementLabel) {
          const prompt = `[Tableau · Élément sélectionné par l'utilisateur] Il vient de toucher « ${focusPayload.elementLabel.slice(0, 80)} » sur le schéma « ${(focusPayload.boardTitle || '').slice(0, 80)} » (${(focusPayload.elementExplanation || '').slice(0, 260)}). Explique-lui aussitôt cette partie précisément à l'oral en 2-3 phrases claires, puis propose de reprendre la suite du schéma.`;
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: prompt }] }],
            turnComplete: true,
          });
        }
      }
    } catch {
      // Ignore malformed JSON frames
    }
  });

  ws.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
    closeGeminiSession();
  });

  ws.on('error', () => {
    closed = true;
    clearInterval(heartbeat);
    closeGeminiSession();
  });
});

server.on('upgrade', (request, socket, head) => {
  try {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/lia-live') {
      liaLiveWss.handleUpgrade(request, socket, head, (ws) => {
        liaLiveWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  } catch {
    socket.destroy();
  }
});

async function startServer() {
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    recordServerError('express_error', err, req.path);
    console.error(`[Server Error] ${req.method} ${req.path}:`, err);
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(500).json({
      error: 'Erreur interne temporaire du serveur. Réessayez dans un instant.',
    });
  });

  const swRootDir = path.join(
    __dirname,
    process.env.NODE_ENV === 'production' ? 'dist' : 'public'
  );
  app.get(['/service-worker.js', '/firebase-messaging-sw.js'], (req, res) => {
    const fileName = req.path === '/firebase-messaging-sw.js'
      ? 'firebase-messaging-sw.js'
      : 'service-worker.js';
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(swRootDir, fileName));
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    const zlib = await import('zlib');
    const gzipCache = new Map<string, { gzip: Buffer; contentType: string }>();
    const MIME_MAP: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.txt': 'text/plain; charset=utf-8',
      '.ico': 'image/x-icon',
      '.wasm': 'application/wasm',
    };

    const sendGzippedIfSupported = (req: Request, res: Response, filePath: string, isImmutable: boolean): boolean => {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_MAP[ext];
      if (!contentType) return false;
      const acceptEnc = req.headers['accept-encoding'] || '';
      if (typeof acceptEnc !== 'string' || !acceptEnc.includes('gzip')) return false;
      if (!fs.existsSync(filePath)) return false;

      let cached = gzipCache.get(filePath);
      if (!cached) {
        const raw = fs.readFileSync(filePath);
        if (raw.length < 512) return false;
        cached = {
          gzip: zlib.gzipSync(raw, { level: 6 }),
          contentType,
        };
        if (gzipCache.size < 200) {
          gzipCache.set(filePath, cached);
        }
      }
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader(
        'Cache-Control',
        isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache'
      );
      res.send(cached.gzip);
      return true;
    };

    app.use('/assets', (req, res, next) => {
      const rel = req.path.replace(/^\/+/, '');
      const full = path.resolve(distPath, 'assets', rel);
      if (!full.startsWith(path.resolve(distPath, 'assets'))) {
        res.status(403).end();
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (sendGzippedIfSupported(req, res, full, true)) return;
      next();
    });

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const reqPath = req.path === '/' ? '/index.html' : req.path;
      const full = path.resolve(distPath, reqPath.replace(/^\/+/, ''));
      if (!full.startsWith(path.resolve(distPath)) || full.endsWith(path.sep)) {
        next();
        return;
      }
      if (sendGzippedIfSupported(req, res, full, false)) return;
      next();
    });

    app.use(
      express.static(distPath, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (sendGzippedIfSupported(req, res, indexFile, false)) return;
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexFile);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PRUNELLE server listening on http://0.0.0.0:${PORT}`);
  });
}

function handleGracefulShutdown(signal: string) {
  if (isServerDraining) return;
  isServerDraining = true;
  console.log(`Received ${signal}: draining PRUNELLE server cleanly...`);
  scheduledMessagesService.shutdown();
  wsRoomHub.shutdown();
  try {
    wss.close();
    liaLiveWss.close();
  } catch {
    // Ignore
  }
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(0);
  }, 5000).unref();
}

process.on('unhandledRejection', (reason) => {
  serverErrorTelemetry.unhandledRejections += 1;
  recordServerError('unhandledRejection', reason);
  console.error('Unhandled Promise Rejection in PRUNELLE server:', reason);
});

process.on('uncaughtExceptionMonitor', (err) => {
  serverErrorTelemetry.uncaughtExceptions += 1;
  recordServerError('uncaughtException', err);
  console.error('Uncaught Exception monitored in PRUNELLE server:', err);
});

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

startServer();

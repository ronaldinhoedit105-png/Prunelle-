import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import net from 'net';
import { monitorEventLoopDelay } from 'perf_hooks';
import tls from 'tls';
import { WebSocket } from 'ws';
import zlib from 'zlib';

// ---------------------------------------------------------------------------
// 1. Event Loop Lag Monitor (Health & Readiness Telemetry for Autoscalers)
// ---------------------------------------------------------------------------
const elHistogram = monitorEventLoopDelay({ resolution: 20 });
elHistogram.enable();

export function getEventLoopLagStats() {
  const meanMs = Math.round((elHistogram.mean / 1e6) * 100) / 100;
  const p95Ms = Math.round((elHistogram.percentile(95) / 1e6) * 100) / 100;
  const maxMs = Math.round((elHistogram.max / 1e6) * 100) / 100;
  return {
    meanMs: Number.isFinite(meanMs) ? meanMs : 0,
    p95Ms: Number.isFinite(p95Ms) ? p95Ms : 0,
    maxMs: Number.isFinite(maxMs) ? maxMs : 0,
  };
}

// ---------------------------------------------------------------------------
// 2. Bounded Sliding-Window Rate Limiter (O(1) lookup, Memory-Capped Anti-DDoS)
// ---------------------------------------------------------------------------
interface RateWindowEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

export class BoundedRateLimiter {
  private readonly store = new Map<string, RateWindowEntry>();
  private readonly maxKeys: number;
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly name: string;
  private readonly keyGenerator: (req: Request) => string;
  private readonly skip?: (req: Request) => boolean;
  private totalBlocked = 0;

  constructor(opts: RateLimiterOptions) {
    this.name = opts.name;
    this.windowMs = opts.windowMs;
    this.maxRequests = opts.maxRequests;
    this.maxKeys = opts.maxKeys ?? 50_000;
    this.skip = opts.skip;
    this.keyGenerator =
      opts.keyGenerator ||
      ((req) => {
        const forwarded = req.get('x-forwarded-for');
        const ip = forwarded ? forwarded.split(',')[0].trim() : req.ip || 'unknown';
        return ip.slice(0, 64);
      });
  }

  public check(key: string): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const now = Date.now();
    let entry = this.store.get(key);

    if (!entry || now >= entry.resetAt) {
      if (!entry && this.store.size >= this.maxKeys) {
        // Evict oldest key to keep memory strictly bounded under IP-spoof DDoS
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
      entry = { count: 1, resetAt: now + this.windowMs };
      this.store.set(key, entry);
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSec: Math.ceil(this.windowMs / 1000),
      };
    }

    entry.count += 1;
    // Refresh insertion order for LRU behavior
    this.store.delete(key);
    this.store.set(key, entry);

    const allowed = entry.count <= this.maxRequests;
    if (!allowed) {
      this.totalBlocked += 1;
    }
    return {
      allowed,
      remaining: Math.max(0, this.maxRequests - entry.count),
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  public middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (this.skip && this.skip(req)) {
        next();
        return;
      }
      const key = `${this.name}:${this.keyGenerator(req)}`;
      const verdict = this.check(key);
      res.setHeader('X-RateLimit-Limit', String(this.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
      if (!verdict.allowed) {
        res.setHeader('Retry-After', String(verdict.retryAfterSec));
        res.status(429).json({
          error: 'Trop de requêtes simultanées. Réessaie dans quelques secondes.',
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfterSec: verdict.retryAfterSec,
        });
        return;
      }
      next();
    };
  }

  public stats() {
    return {
      name: this.name,
      activeKeys: this.store.size,
      totalBlocked: this.totalBlocked,
    };
  }
}

// ---------------------------------------------------------------------------
// 2b. Per-User Daily Quota Guard (Server-Side AI Usage Metering, Bounded LRU)
// ---------------------------------------------------------------------------
export class DailyUserQuotaGuard {
  private readonly usage = new Map<string, { dayKey: string; count: number }>();
  private readonly maxPerDay: number;
  private readonly maxEntries: number;

  constructor(maxPerDay = 10, maxEntries = 100_000) {
    this.maxPerDay = maxPerDay;
    this.maxEntries = maxEntries;
  }

  private getDayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  public consume(uid: string): { allowed: boolean; remaining: number; limit: number; resetDay: string } {
    const dayKey = this.getDayKey();
    const key = `${uid}:${dayKey}`;
    let entry = this.usage.get(key);

    if (!entry || entry.dayKey !== dayKey) {
      if (this.usage.size >= this.maxEntries) {
        const oldest = this.usage.keys().next().value;
        if (oldest !== undefined) this.usage.delete(oldest);
      }
      entry = { dayKey, count: 0 };
    }

    if (entry.count >= this.maxPerDay) {
      return {
        allowed: false,
        remaining: 0,
        limit: this.maxPerDay,
        resetDay: dayKey,
      };
    }

    entry.count += 1;
    this.usage.delete(key);
    this.usage.set(key, entry);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxPerDay - entry.count),
      limit: this.maxPerDay,
      resetDay: dayKey,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. Lightweight Gzip Compression Middleware (Bandwidth Optimization, Skips SSE)
// ---------------------------------------------------------------------------
export function gzipResponseMiddleware(req: Request, res: Response, next: NextFunction) {
  const acceptEncoding = req.headers['accept-encoding'] || '';
  if (typeof acceptEncoding !== 'string' || !acceptEncoding.includes('gzip')) {
    next();
    return;
  }
  if (req.path.includes('/stream') || req.path.startsWith('/__/auth/')) {
    next();
    return;
  }

  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.headersSent) {
      return origJson(body);
    }
    const serialized = JSON.stringify(body);
    if (serialized.length < 1024) {
      return origJson(body);
    }
    try {
      const compressed = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 4 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return res.send(compressed);
    } catch {
      return origJson(body);
    }
  }) as Response['json'];

  next();
}

// ---------------------------------------------------------------------------
// 4. Async Circuit Breaker & Concurrency Bulkhead (Upstream Fault Isolation)
// ---------------------------------------------------------------------------
export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class AsyncCircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private openedAt = 0;
  private activeCalls = 0;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly maxConcurrent: number;

  constructor(opts?: { failureThreshold?: number; cooldownMs?: number; maxConcurrent?: number }) {
    this.failureThreshold = opts?.failureThreshold ?? 8;
    this.cooldownMs = opts?.cooldownMs ?? 15_000;
    this.maxConcurrent = opts?.maxConcurrent ?? 120;
  }

  public getState(): { state: CircuitState; activeCalls: number; failureCount: number } {
    if (this.state === 'OPEN' && Date.now() - this.openedAt >= this.cooldownMs) {
      this.state = 'HALF_OPEN';
    }
    return {
      state: this.state,
      activeCalls: this.activeCalls,
      failureCount: this.failureCount,
    };
  }

  public async execute<T>(fn: () => Promise<T>): Promise<T> {
    const snap = this.getState();
    if (snap.state === 'OPEN') {
      throw new Error('SERVICE_CIRCUIT_OPEN: Service temporairement protégé contre la surcharge.');
    }
    if (this.activeCalls >= this.maxConcurrent) {
      throw new Error('SERVICE_OVERLOADED: Capacité maximale de traitement atteinte, réessaie.');
    }

    this.activeCalls += 1;
    try {
      const result = await fn();
      this.failureCount = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Only trip circuit on upstream availability/5xx/timeout faults, not bad user inputs
      if (
        msg.includes('503') ||
        msg.includes('502') ||
        msg.includes('504') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET')
      ) {
        this.failureCount += 1;
        if (this.failureCount >= this.failureThreshold) {
          this.state = 'OPEN';
          this.openedAt = Date.now();
        }
      }
      throw err;
    } finally {
      this.activeCalls = Math.max(0, this.activeCalls - 1);
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Cryptographic Firebase ID Token Verifier (Zero IAM, Cached Google X.509 Certs)
// ---------------------------------------------------------------------------
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;
let certsFetchPromise: Promise<Record<string, string>> | null = null;

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpireAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  if (certsFetchPromise) return certsFetchPromise;

  certsFetchPromise = (async () => {
    let lastErr: unknown = null;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(GOOGLE_CERTS_URL, {
            signal: AbortSignal.timeout(6500),
          });
          if (!res.ok) {
            throw new Error(`Cert fetch failed: ${res.status}`);
          }
          const cacheControl = res.headers.get('cache-control') || '';
          const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
          const maxAgeSec = maxAgeMatch
            ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1])))
            : 3600;
          const certs = (await res.json()) as Record<string, string>;
          if (certs && Object.keys(certs).length > 0) {
            cachedCerts = certs;
            certsExpireAt = Date.now() + maxAgeSec * 1000;
            return certs;
          }
        } catch (err) {
          lastErr = err;
        }
      }
      if (Object.keys(cachedCerts).length > 0) {
        return cachedCerts;
      }
      throw lastErr instanceof Error ? lastErr : new Error('Impossible de récupérer les certificats Google.');
    } finally {
      certsFetchPromise = null;
    }
  })();

  return certsFetchPromise;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  phoneNumber?: string;
  signInProvider?: string;
}

export type FirebaseVerifyResult =
  | { ok: true; user: VerifiedFirebaseToken }
  | { ok: false; reason: 'invalid_token' | 'cert_unavailable' };

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(jsonStr) as T;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdTokenDetailed(
  token: string,
  expectedProjectId: string
): Promise<FirebaseVerifyResult> {
  if (!token || typeof token !== 'string' || !expectedProjectId) {
    return { ok: false, reason: 'invalid_token' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) return { ok: false, reason: 'invalid_token' };

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    phone_number?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadB64);

  if (!header || !payload) return { ok: false, reason: 'invalid_token' };
  if (header.alg !== 'RS256' || !header.kid) return { ok: false, reason: 'invalid_token' };
  if (payload.aud !== expectedProjectId) return { ok: false, reason: 'invalid_token' };
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    return { ok: false, reason: 'invalid_token' };
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    return { ok: false, reason: 'invalid_token' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 60) {
    return { ok: false, reason: 'invalid_token' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { ok: false, reason: 'invalid_token' };
  }

  let certs: Record<string, string>;
  try {
    certs = await getGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await getGooglePublicCerts(true);
    }
  } catch {
    return { ok: false, reason: 'cert_unavailable' };
  }

  try {
    const pem = certs[header.kid];
    if (!pem) return { ok: false, reason: 'invalid_token' };

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();

    const sigBuf = Buffer.from(signatureB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const isValid = verifier.verify(pem, sigBuf);
    if (!isValid) return { ok: false, reason: 'invalid_token' };

    return {
      ok: true,
      user: {
        uid: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
        phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number : undefined,
        signInProvider: payload.firebase?.sign_in_provider,
      },
    };
  } catch {
    return { ok: false, reason: 'invalid_token' };
  }
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string
): Promise<VerifiedFirebaseToken | null> {
  const result = await verifyFirebaseIdTokenDetailed(token, expectedProjectId);
  return result.ok ? result.user : null;
}

// ---------------------------------------------------------------------------
// 6. Dynamic ICE / TURN Server Config (STUN + Ephemeral HMAC-SHA1 Coturn Support)
// ---------------------------------------------------------------------------
export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const VALID_ICE_URL_RE = /^(stuns?|turns?):[^\s,]+$/i;

function parseValidTurnUrls(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.length > 0 && u.length <= 512 && VALID_ICE_URL_RE.test(u));
}

export function isTurnConfigured(): boolean {
  return parseValidTurnUrls((process.env.TURN_URLS || '').trim()).length > 0;
}

export function getIceServersConfig(): {
  iceServers: IceServerEntry[];
  iceCandidatePoolSize: number;
  bundlePolicy: 'max-bundle';
  rtcpMuxPolicy: 'require';
} {
  const servers: IceServerEntry[] = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun3.l.google.com:19302',
        'stun:stun4.l.google.com:19302',
      ],
    },
  ];

  const turnUrls = parseValidTurnUrls((process.env.TURN_URLS || '').trim());
  const turnSecret = (process.env.TURN_SECRET || '').trim();
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  // Support both singular TURN_CREDENTIAL and plural TURN_CREDENTIALS without ever fabricating keys
  const turnCredential = (process.env.TURN_CREDENTIAL || process.env.TURN_CREDENTIALS || '').trim();

  if (turnUrls.length > 0) {
    if (turnSecret) {
      // Ephemeral RFC 5766 REST credentials (valid 12 hours)
      const ttl = 12 * 3600;
      const unixExpiry = Math.floor(Date.now() / 1000) + ttl;
      const username = `${unixExpiry}:prunelle`;
      const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
      servers.push({ urls: turnUrls, username, credential });
    } else if (turnUsername && turnCredential) {
      servers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
    } else {
      servers.push({ urls: turnUrls });
    }
  }

  return {
    iceServers: servers,
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
}

// ---------------------------------------------------------------------------
// 7. Horizontal Pub/Sub Adapter (In-Memory Single-Node + Optional Redis RESP2 Bus)
// ---------------------------------------------------------------------------
export interface PubSubEnvelope {
  originId: string;
  targetType: 'conversation' | 'group_call' | 'user' | 'qr_session';
  targetId: string;
  senderClientId?: string;
  payload: Record<string, unknown>;
}

export type BusMode = 'memory' | 'memory-fallback' | 'redis';

function encodeRespCommand(parts: string[]): string {
  let out = `*${parts.length}\r\n`;
  for (const part of parts) {
    out += `$${Buffer.byteLength(part, 'utf8')}\r\n${part}\r\n`;
  }
  return out;
}

export type Resp2Value = string | number | null | Resp2Value[];

export class Resp2StreamParser {
  private buf: Buffer = Buffer.alloc(0);
  private readonly maxBufferBytes: number;

  constructor(maxBufferBytes = 512 * 1024) {
    this.maxBufferBytes = maxBufferBytes;
  }

  public push(chunk: Buffer): Resp2Value[] {
    if (chunk.length > 0) {
      this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    }
    if (this.buf.length > this.maxBufferBytes) {
      this.buf = Buffer.alloc(0);
      throw new Error('RESP2 stream buffer limit exceeded');
    }

    const messages: Resp2Value[] = [];
    let offset = 0;

    while (offset < this.buf.length) {
      const parsed = this.parseAt(offset);
      if (!parsed) break;
      messages.push(parsed.value);
      offset = parsed.nextOffset;
    }

    if (offset > 0) {
      this.buf = offset >= this.buf.length ? Buffer.alloc(0) : this.buf.subarray(offset);
    }

    return messages;
  }

  private readLine(start: number): { line: string; nextOffset: number } | null {
    const crlfIdx = this.buf.indexOf('\r\n', start);
    if (crlfIdx === -1) return null;
    return {
      line: this.buf.toString('utf8', start, crlfIdx),
      nextOffset: crlfIdx + 2,
    };
  }

  private parseAt(offset: number): { value: Resp2Value; nextOffset: number } | null {
    if (offset >= this.buf.length) return null;
    const prefix = this.buf[offset];

    // '+' Simple String, '-' Error, ':' Integer
    if (prefix === 0x2b || prefix === 0x2d || prefix === 0x3a) {
      const lineRes = this.readLine(offset + 1);
      if (!lineRes) return null;
      if (prefix === 0x3a) {
        return { value: Number(lineRes.line), nextOffset: lineRes.nextOffset };
      }
      return { value: lineRes.line, nextOffset: lineRes.nextOffset };
    }

    // '$' Bulk String ($len\r\n<exact N bytes>\r\n)
    if (prefix === 0x24) {
      const header = this.readLine(offset + 1);
      if (!header) return null;
      const len = Number.parseInt(header.line, 10);
      if (!Number.isFinite(len)) {
        throw new Error('Invalid RESP2 bulk string length');
      }
      if (len < 0) {
        return { value: null, nextOffset: header.nextOffset };
      }
      const endOfData = header.nextOffset + len;
      if (endOfData + 2 > this.buf.length) return null;
      const str = this.buf.toString('utf8', header.nextOffset, endOfData);
      return { value: str, nextOffset: endOfData + 2 };
    }

    // '*' Array (*count\r\n...)
    if (prefix === 0x2a) {
      const header = this.readLine(offset + 1);
      if (!header) return null;
      const count = Number.parseInt(header.line, 10);
      if (!Number.isFinite(count)) {
        throw new Error('Invalid RESP2 array length');
      }
      if (count < 0) {
        return { value: null, nextOffset: header.nextOffset };
      }
      const items: Resp2Value[] = [];
      let cursor = header.nextOffset;
      for (let i = 0; i < count; i += 1) {
        const elem = this.parseAt(cursor);
        if (!elem) return null;
        items.push(elem.value);
        cursor = elem.nextOffset;
      }
      return { value: items, nextOffset: cursor };
    }

    // Unexpected inline framing byte: synchronize to next CRLF
    const sync = this.readLine(offset);
    if (!sync) return null;
    return { value: sync.line, nextOffset: sync.nextOffset };
  }
}

export class DistributedBus {
  public readonly instanceId: string = crypto.randomBytes(8).toString('hex');
  private onMessageCallback: ((env: PubSubEnvelope) => void) | null = null;
  private redisPub: net.Socket | tls.TLSSocket | null = null;
  private redisSub: net.Socket | tls.TLSSocket | null = null;
  private redisReady = false;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private readonly redisUrl: string;
  private readonly channelName = 'prunelle:ws:bus:v1';

  constructor(explicitRedisUrl?: string) {
    this.redisUrl = (explicitRedisUrl ?? process.env.REDIS_URL ?? '').trim();
    if (this.redisUrl) {
      this.connectRedis(this.redisUrl);
    }
  }

  public onEnvelope(cb: (env: PubSubEnvelope) => void) {
    this.onMessageCallback = cb;
  }

  public isDistributed(): boolean {
    return this.redisReady;
  }

  public getMode(): BusMode {
    if (this.redisReady) return 'redis';
    return this.redisUrl ? 'memory-fallback' : 'memory';
  }

  public publish(env: Omit<PubSubEnvelope, 'originId'>) {
    const full: PubSubEnvelope = {
      ...env,
      originId: this.instanceId,
    };
    // Always deliver locally immediately (0ms)
    this.onMessageCallback?.(full);

    // Also fan out across horizontal instances via Redis Pub/Sub if connected
    if (this.redisReady && this.redisPub && !this.redisPub.destroyed && this.redisPub.writable) {
      try {
        const raw = JSON.stringify(full);
        const frame = encodeRespCommand(['PUBLISH', this.channelName, raw]);
        this.redisPub.write(frame);
      } catch {
        this.redisReady = false;
      }
    }
  }

  private scheduleReconnect() {
    if (this.closed || !this.redisUrl || this.reconnectTimer) return;
    const base = Math.min(30_000, 1500 * Math.pow(2, this.reconnectAttempt));
    const jitter = Math.round(Math.random() * 600);
    this.reconnectAttempt = Math.min(5, this.reconnectAttempt + 1);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed && this.redisUrl) {
        this.connectRedis(this.redisUrl);
      }
    }, base + jitter);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private destroySockets() {
    this.redisReady = false;
    for (const sock of [this.redisPub, this.redisSub]) {
      if (!sock) continue;
      try {
        sock.removeAllListeners();
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    this.redisPub = null;
    this.redisSub = null;
  }

  private connectRedis(redisUrl: string) {
    if (this.closed) return;
    this.destroySockets();

    try {
      const parsed = new URL(redisUrl);
      if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
        return;
      }
      const isTls = parsed.protocol === 'rediss:';
      const host = parsed.hostname || '127.0.0.1';
      const defaultPort = 6379;
      const port = parsed.port ? Number(parsed.port) : defaultPort;
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        return;
      }
      const username = parsed.username ? decodeURIComponent(parsed.username) : '';
      const password = parsed.password ? decodeURIComponent(parsed.password) : '';

      const createSocket = (role: 'pub' | 'sub') => {
        const sock: net.Socket | tls.TLSSocket = isTls
          ? tls.connect({ host, port, servername: host })
          : net.createConnection({ host, port });

        sock.setKeepAlive(true, 15_000);
        const readyEvent = isTls ? 'secureConnect' : 'connect';

        sock.on(readyEvent, () => {
          if (this.closed) return;
          try {
            if (password && username && username !== 'default') {
              sock.write(encodeRespCommand(['AUTH', username, password]));
            } else if (password) {
              sock.write(encodeRespCommand(['AUTH', password]));
            }
            if (role === 'sub') {
              sock.write(encodeRespCommand(['SUBSCRIBE', this.channelName]));
              this.redisReady = true;
              this.reconnectAttempt = 0;
            }
          } catch {
            this.redisReady = false;
          }
        });

        sock.on('error', () => {
          this.redisReady = false;
        });

        sock.on('close', () => {
          this.redisReady = false;
          this.scheduleReconnect();
        });

        return sock;
      };

      this.redisPub = createSocket('pub');
      this.redisSub = createSocket('sub');

      const parser = new Resp2StreamParser(512 * 1024);
      this.redisSub.on('data', (chunk: Buffer) => {
        try {
          const frames = parser.push(chunk);
          for (const frame of frames) {
            if (!Array.isArray(frame)) continue;
            // Standard Pub/Sub message frame: ['message', channel, payload]
            if (
              frame.length >= 3 &&
              frame[0] === 'message' &&
              typeof frame[2] === 'string'
            ) {
              try {
                const env = JSON.parse(frame[2]) as PubSubEnvelope;
                if (env && env.originId && env.originId !== this.instanceId) {
                  this.onMessageCallback?.(env);
                }
              } catch {
                // Ignore malformed JSON envelope
              }
            }
          }
        } catch {
          // Reset parser state safely on corrupted stream frame
        }
      });
    } catch {
      this.redisReady = false;
    }
  }

  public close() {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.destroySockets();
  }
}

// ---------------------------------------------------------------------------
// 7b. Distributed Ephemeral KV Store (Redis RESP2 SET/GET/DEL + Memory Fallback)
// ---------------------------------------------------------------------------
interface MemoryKvEntry {
  value: string;
  expiresAtMs: number;
}

interface PendingRedisCommand {
  resolve: (val: Resp2Value) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RedisStateStore {
  private readonly fallback = new Map<string, MemoryKvEntry>();
  private readonly maxFallbackEntries: number;
  private readonly redisUrl: string;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private parser = new Resp2StreamParser(512 * 1024);
  private pending: PendingRedisCommand[] = [];
  private ready = false;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;

  constructor(explicitRedisUrl?: string, maxFallbackEntries = 50_000) {
    this.redisUrl = (explicitRedisUrl ?? process.env.REDIS_URL ?? '').trim();
    this.maxFallbackEntries = maxFallbackEntries;
    if (this.redisUrl) {
      this.connect();
    }
  }

  public isDistributed(): boolean {
    return this.ready;
  }

  public getMode(): BusMode {
    if (this.ready) return 'redis';
    return this.redisUrl ? 'memory-fallback' : 'memory';
  }

  private pruneMemory() {
    const now = Date.now();
    for (const [k, entry] of this.fallback.entries()) {
      if (now >= entry.expiresAtMs) {
        this.fallback.delete(k);
      }
    }
    while (this.fallback.size >= this.maxFallbackEntries) {
      const oldest = this.fallback.keys().next().value;
      if (!oldest) break;
      this.fallback.delete(oldest);
    }
  }

  private failPending(reason: string) {
    while (this.pending.length > 0) {
      const item = this.pending.shift();
      if (!item) continue;
      clearTimeout(item.timer);
      item.reject(new Error(reason));
    }
  }

  private destroySocket() {
    this.ready = false;
    this.failPending('Redis KV connection closed');
    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.destroy();
      } catch {
        // Ignore
      }
      this.socket = null;
    }
    this.parser = new Resp2StreamParser(512 * 1024);
  }

  private scheduleReconnect() {
    if (this.closed || !this.redisUrl || this.reconnectTimer) return;
    const base = Math.min(30_000, 1500 * Math.pow(2, this.reconnectAttempt));
    const jitter = Math.round(Math.random() * 600);
    this.reconnectAttempt = Math.min(5, this.reconnectAttempt + 1);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed && this.redisUrl) {
        this.connect();
      }
    }, base + jitter);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private connect() {
    if (this.closed || !this.redisUrl) return;
    this.destroySocket();
    try {
      const parsed = new URL(this.redisUrl);
      if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') return;
      const isTls = parsed.protocol === 'rediss:';
      const host = parsed.hostname || '127.0.0.1';
      const port = parsed.port ? Number(parsed.port) : 6379;
      if (!Number.isInteger(port) || port <= 0 || port > 65535) return;
      const username = parsed.username ? decodeURIComponent(parsed.username) : '';
      const password = parsed.password ? decodeURIComponent(parsed.password) : '';

      const sock: net.Socket | tls.TLSSocket = isTls
        ? tls.connect({ host, port, servername: host })
        : net.createConnection({ host, port });
      this.socket = sock;
      sock.setKeepAlive(true, 15_000);
      const readyEvent = isTls ? 'secureConnect' : 'connect';

      sock.on('data', (chunk: Buffer) => {
        try {
          const replies = this.parser.push(chunk);
          for (const reply of replies) {
            const next = this.pending.shift();
            if (!next) continue;
            clearTimeout(next.timer);
            next.resolve(reply);
          }
        } catch {
          this.destroySocket();
          this.scheduleReconnect();
        }
      });

      sock.on(readyEvent, async () => {
        if (this.closed) return;
        try {
          if (password && username && username !== 'default') {
            await this.execRaw(['AUTH', username, password]);
          } else if (password) {
            await this.execRaw(['AUTH', password]);
          }
          this.ready = true;
          this.reconnectAttempt = 0;
        } catch {
          this.ready = false;
        }
      });

      sock.on('error', () => {
        this.ready = false;
      });

      sock.on('close', () => {
        this.ready = false;
        this.failPending('Redis KV socket closed');
        this.scheduleReconnect();
      });
    } catch {
      this.ready = false;
    }
  }

  private execRaw(parts: string[]): Promise<Resp2Value> {
    return new Promise<Resp2Value>((resolve, reject) => {
      if (!this.socket || this.socket.destroyed || !this.socket.writable) {
        reject(new Error('Redis KV socket unavailable'));
        return;
      }
      const timer = setTimeout(() => {
        const idx = this.pending.findIndex((p) => p.timer === timer);
        if (idx !== -1) this.pending.splice(idx, 1);
        reject(new Error('Redis KV command timeout'));
      }, 2500);
      this.pending.push({ resolve, reject, timer });
      try {
        this.socket.write(encodeRespCommand(parts));
      } catch (err) {
        const idx = this.pending.findIndex((p) => p.timer === timer);
        if (idx !== -1) this.pending.splice(idx, 1);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('Redis KV write error'));
      }
    });
  }

  public async get(key: string): Promise<string | null> {
    if (this.ready) {
      try {
        const res = await this.execRaw(['GET', key]);
        return typeof res === 'string' ? res : null;
      } catch {
        // Fall back to local cache gracefully if Redis blips
      }
    }
    const entry = this.fallback.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAtMs) {
      this.fallback.delete(key);
      return null;
    }
    return entry.value;
  }

  public async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const safeTtl = Math.max(1, Math.round(ttlSeconds));
    // Keep local write-through copy for instant consistency when single-node
    this.pruneMemory();
    this.fallback.set(key, {
      value,
      expiresAtMs: Date.now() + safeTtl * 1000,
    });

    if (this.ready) {
      try {
        await this.execRaw(['SET', key, value, 'EX', String(safeTtl)]);
      } catch {
        // Local memory fallback retained
      }
    }
  }

  public async del(key: string): Promise<void> {
    this.fallback.delete(key);
    if (this.ready) {
      try {
        await this.execRaw(['DEL', key]);
      } catch {
        // Ignore transient Redis error
      }
    }
  }

  public async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  public async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }

  public stats() {
    return {
      mode: this.getMode(),
      distributed: this.ready,
      fallbackEntries: this.fallback.size,
    };
  }

  public close() {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.destroySocket();
    this.fallback.clear();
  }
}

// ---------------------------------------------------------------------------
// 8. O(1) Sharded WebSocket Room Hub (1M+ Concurrent Scaling Pattern)
// ---------------------------------------------------------------------------
export interface ScaleClientSocket extends WebSocket {
  clientId?: string;
  uid?: string;
  verifiedAuth?: boolean;
  joinedConversations?: Set<string>;
  joinedGroupCalls?: Set<string>;
  subscribedQrSessions?: Set<string>;
  isAlive?: boolean;
  msgWindowStart?: number;
  msgCountInWindow?: number;
}

const WS_MAX_BUFFERED_BYTES = 512 * 1024; // 512 KB backpressure guard per slow socket
const WS_RATE_WINDOW_MS = 5_000;
const WS_MAX_FRAMES_PER_WINDOW = 60;

export class WsRoomHub {
  private readonly userSockets = new Map<string, Set<ScaleClientSocket>>();
  private readonly conversationRooms = new Map<string, Set<ScaleClientSocket>>();
  private readonly groupCallRooms = new Map<string, Set<ScaleClientSocket>>();
  private readonly qrSessionSockets = new Map<string, Set<ScaleClientSocket>>();
  private readonly allSockets = new Set<ScaleClientSocket>();
  public readonly bus = new DistributedBus();
  private sweepTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.bus.onEnvelope((env) => {
      const serialized = JSON.stringify(env.payload);
      const isDroppable = env.payload.type === 'typing';

      if (env.targetType === 'conversation') {
        const room = this.conversationRooms.get(env.targetId);
        if (!room) return;
        for (const client of room) {
          if (env.senderClientId && client.clientId === env.senderClientId) continue;
          this.safeSend(client, serialized, isDroppable);
        }
      } else if (env.targetType === 'group_call') {
        const room = this.groupCallRooms.get(env.targetId);
        if (!room) return;
        const toUid = typeof env.payload.toUid === 'string' ? env.payload.toUid : null;
        for (const client of room) {
          if (env.senderClientId && client.clientId === env.senderClientId) continue;
          if (toUid && client.uid !== toUid) continue;
          this.safeSend(client, serialized, false);
        }
      } else if (env.targetType === 'user') {
        const targets = this.userSockets.get(env.targetId);
        if (!targets) return;
        for (const client of targets) {
          if (env.senderClientId && client.clientId === env.senderClientId) continue;
          this.safeSend(client, serialized, false);
        }
      } else if (env.targetType === 'qr_session') {
        const targets = this.qrSessionSockets.get(env.targetId);
        if (!targets) return;
        for (const client of targets) {
          if (env.senderClientId && client.clientId === env.senderClientId) continue;
          this.safeSend(client, serialized, false);
        }
      }
    });

    // Sweep dead/stale WebSockets every 25s so abandoned mobile connections never leak RAM
    this.sweepTimer = setInterval(() => {
      for (const ws of this.allSockets) {
        if (ws.isAlive === false) {
          this.removeSocket(ws);
          try {
            ws.terminate();
          } catch {
            // Ignore
          }
          continue;
        }
        ws.isAlive = false;
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.ping();
          } catch {
            // Ignore
          }
        }
      }
    }, 25_000);
    if (typeof this.sweepTimer.unref === 'function') {
      this.sweepTimer.unref();
    }
  }

  public registerSocket(ws: ScaleClientSocket) {
    ws.clientId = crypto.randomBytes(6).toString('hex');
    ws.isAlive = true;
    ws.joinedConversations = new Set();
    ws.joinedGroupCalls = new Set();
    ws.subscribedQrSessions = new Set();
    ws.msgWindowStart = Date.now();
    ws.msgCountInWindow = 0;
    this.allSockets.add(ws);

    ws.on('pong', () => {
      ws.isAlive = true;
    });
  }

  public checkRateLimit(ws: ScaleClientSocket): boolean {
    const now = Date.now();
    if (!ws.msgWindowStart || now - ws.msgWindowStart >= WS_RATE_WINDOW_MS) {
      ws.msgWindowStart = now;
      ws.msgCountInWindow = 1;
      return true;
    }
    ws.msgCountInWindow = (ws.msgCountInWindow || 0) + 1;
    return ws.msgCountInWindow <= WS_MAX_FRAMES_PER_WINDOW;
  }

  public bindUser(ws: ScaleClientSocket, uid: string, verified: boolean) {
    if (ws.uid && ws.uid !== uid) {
      const oldSet = this.userSockets.get(ws.uid);
      if (oldSet) {
        oldSet.delete(ws);
        if (oldSet.size === 0) this.userSockets.delete(ws.uid);
      }
    }
    ws.uid = uid;
    ws.verifiedAuth = verified;
    let set = this.userSockets.get(uid);
    if (!set) {
      set = new Set();
      this.userSockets.set(uid, set);
    }
    set.add(ws);
  }

  public joinConversation(ws: ScaleClientSocket, conversationId: string) {
    if (!conversationId || conversationId.length > 128) return;
    ws.joinedConversations?.add(conversationId);
    let room = this.conversationRooms.get(conversationId);
    if (!room) {
      room = new Set();
      this.conversationRooms.set(conversationId, room);
    }
    room.add(ws);
  }

  public leaveConversation(ws: ScaleClientSocket, conversationId: string) {
    ws.joinedConversations?.delete(conversationId);
    const room = this.conversationRooms.get(conversationId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) this.conversationRooms.delete(conversationId);
    }
  }

  public joinGroupCall(ws: ScaleClientSocket, groupCallId: string) {
    if (!groupCallId || groupCallId.length > 128) return;
    ws.joinedGroupCalls?.add(groupCallId);
    let room = this.groupCallRooms.get(groupCallId);
    if (!room) {
      room = new Set();
      this.groupCallRooms.set(groupCallId, room);
    }
    room.add(ws);
  }

  public leaveGroupCall(ws: ScaleClientSocket, groupCallId: string) {
    ws.joinedGroupCalls?.delete(groupCallId);
    const room = this.groupCallRooms.get(groupCallId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) this.groupCallRooms.delete(groupCallId);
    }
  }

  public broadcastToConversation(
    conversationId: string,
    payload: Record<string, unknown>,
    excludeWs?: ScaleClientSocket
  ) {
    this.bus.publish({
      targetType: 'conversation',
      targetId: conversationId,
      senderClientId: excludeWs?.clientId,
      payload,
    });
  }

  public broadcastToGroupCall(
    groupCallId: string,
    payload: Record<string, unknown>,
    excludeWs?: ScaleClientSocket
  ) {
    this.bus.publish({
      targetType: 'group_call',
      targetId: groupCallId,
      senderClientId: excludeWs?.clientId,
      payload,
    });
  }

  public subscribeQrSession(ws: ScaleClientSocket, sessionId: string) {
    if (!sessionId || sessionId.length > 128) return;
    ws.subscribedQrSessions?.add(sessionId);
    let room = this.qrSessionSockets.get(sessionId);
    if (!room) {
      room = new Set();
      this.qrSessionSockets.set(sessionId, room);
    }
    room.add(ws);
  }

  public notifyQrSession(sessionId: string, payload: Record<string, unknown>) {
    this.bus.publish({
      targetType: 'qr_session',
      targetId: sessionId,
      payload,
    });
  }

  public sendToUser(uid: string, payload: Record<string, unknown>, excludeWs?: ScaleClientSocket) {
    this.bus.publish({
      targetType: 'user',
      targetId: uid,
      senderClientId: excludeWs?.clientId,
      payload,
    });
  }

  private safeSend(client: ScaleClientSocket, serialized: string, isDroppable: boolean) {
    if (client.readyState !== WebSocket.OPEN) return;
    if (isDroppable && client.bufferedAmount > WS_MAX_BUFFERED_BYTES) {
      // Drop non-essential typing frames on congested slow mobile connections
      return;
    }
    try {
      client.send(serialized);
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  public removeSocket(ws: ScaleClientSocket) {
    this.allSockets.delete(ws);
    if (ws.uid) {
      const set = this.userSockets.get(ws.uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) this.userSockets.delete(ws.uid);
      }
    }
    if (ws.joinedConversations) {
      for (const cid of ws.joinedConversations) {
        const room = this.conversationRooms.get(cid);
        if (room) {
          room.delete(ws);
          if (room.size === 0) this.conversationRooms.delete(cid);
        }
      }
      ws.joinedConversations.clear();
    }
    if (ws.joinedGroupCalls) {
      for (const gid of ws.joinedGroupCalls) {
        const room = this.groupCallRooms.get(gid);
        if (room) {
          room.delete(ws);
          if (room.size === 0) this.groupCallRooms.delete(gid);
        }
      }
      ws.joinedGroupCalls.clear();
    }
    if (ws.subscribedQrSessions) {
      for (const sid of ws.subscribedQrSessions) {
        const room = this.qrSessionSockets.get(sid);
        if (room) {
          room.delete(ws);
          if (room.size === 0) this.qrSessionSockets.delete(sid);
        }
      }
      ws.subscribedQrSessions.clear();
    }
  }

  public notifyAllDraining(reconnectAfterMs = 1500) {
    const frame = JSON.stringify({ type: 'server_draining', reconnectAfterMs });
    for (const ws of this.allSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(frame);
        } catch {
          // Ignore
        }
      }
    }
  }

  public stats() {
    return {
      connections: this.allSockets.size,
      authenticatedUsers: this.userSockets.size,
      conversationRooms: this.conversationRooms.size,
      groupCallRooms: this.groupCallRooms.size,
      distributedBus: this.bus.isDistributed(),
      busMode: this.bus.getMode(),
    };
  }

  public shutdown() {
    clearInterval(this.sweepTimer);
    this.notifyAllDraining(1500);
    this.bus.close();
  }
}

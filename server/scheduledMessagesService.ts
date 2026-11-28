import fs from 'fs';
import os from 'os';
import path from 'path';

export type ServerScheduledStatus = 'pending' | 'due_ready' | 'sent' | 'cancelled';

export interface ServerScheduledMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  conversationTitle?: string;
  participantIds: string[];
  senderName: string;
  senderPhotoURL?: string;
  text: string;
  encrypted?: boolean;
  iv?: string;
  scheduledForMs: number;
  scheduledAtIso: string;
  timezone: string;
  deliveredMessageId: string;
  status: ServerScheduledStatus;
  retryCount: number;
  lastDispatchAttemptMs?: number;
  sentAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface UpsertScheduledInput {
  id: string;
  conversationId: string;
  conversationTitle?: string;
  participantIds: string[];
  senderName: string;
  senderPhotoURL?: string;
  text: string;
  encrypted?: boolean;
  iv?: string;
  scheduledForMs: number;
  timezone?: string;
}

export interface UpdateScheduledInput {
  text?: string;
  encrypted?: boolean;
  iv?: string;
  scheduledForMs?: number;
  timezone?: string;
}

export type DueDispatchHandler = (item: ServerScheduledMessage) => void | Promise<void>;

const MAX_ACTIVE_PER_USER = 100;
const MAX_SCHEDULE_HORIZON_MS = 366 * 24 * 60 * 60 * 1000;
const DUE_REBROADCAST_MIN_INTERVAL_MS = 15_000;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return clean || `${fallbackPrefix}_${Date.now().toString(36)}`;
}

export function deriveDeliveredMessageId(schedId: string): string {
  const clean = sanitizeId(schedId, 'sched').replace(/^msg_/, '');
  return `msg_sched_${clean}`.slice(0, 128);
}

export function isValidTimezoneName(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.length > 80) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export class ScheduledMessagesService {
  private readonly storeFilePath: string;
  private readonly records = new Map<string, ServerScheduledMessage>();
  private readonly onDueDispatch?: DueDispatchHandler;
  private readonly onPersistError?: (err: unknown) => void;
  private readonly tickIntervalMs: number;
  private ticker: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(opts?: {
    dataDir?: string;
    onDueDispatch?: DueDispatchHandler;
    onPersistError?: (err: unknown) => void;
    tickIntervalMs?: number;
    autoStart?: boolean;
  }) {
    const baseDir =
      opts?.dataDir ||
      (process.env.DATA_DIR && process.env.DATA_DIR.trim()) ||
      path.join(os.tmpdir(), 'prunelle-data');
    fs.mkdirSync(baseDir, { recursive: true });
    this.storeFilePath = path.join(baseDir, 'scheduled-messages.json');
    this.onDueDispatch = opts?.onDueDispatch;
    this.onPersistError = opts?.onPersistError;
    this.tickIntervalMs = Math.max(250, opts?.tickIntervalMs ?? 2000);

    this.loadFromDisk();
    if (opts?.autoStart !== false) {
      this.start();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storeFilePath)) return;
      const raw = fs.readFileSync(this.storeFilePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as { items?: ServerScheduledMessage[] } | ServerScheduledMessage[];
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      for (const item of list) {
        if (item && typeof item.id === 'string' && typeof item.ownerId === 'string') {
          this.records.set(item.id, item);
        }
      }
    } catch (err) {
      this.onPersistError?.(err);
    }
  }

  private persistToDisk(): void {
    try {
      const dir = path.dirname(this.storeFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.storeFilePath}.${process.pid}.${Date.now()}.tmp`;
      const payload = JSON.stringify(
        {
          version: 1,
          updatedAtMs: Date.now(),
          items: Array.from(this.records.values()),
        },
        null,
        2
      );
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.storeFilePath);
    } catch (err) {
      this.onPersistError?.(err);
    }
  }

  public start(): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => {
      void this.tickDueMessages();
    }, this.tickIntervalMs);
    this.ticker.unref();
  }

  public shutdown(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    this.persistToDisk();
  }

  public upsertScheduledMessage(
    ownerId: string,
    input: UpsertScheduledInput
  ): ServerScheduledMessage {
    const now = Date.now();
    const id = sanitizeId(input.id, 'sched');
    const convId = sanitizeId(input.conversationId, 'conv');
    const cleanText = String(input.text || '').trim().slice(0, 6000);
    if (!cleanText) {
      throw new Error('Le contenu du message programmé ne peut pas être vide.');
    }
    if (
      typeof input.scheduledForMs !== 'number' ||
      !Number.isFinite(input.scheduledForMs) ||
      input.scheduledForMs <= now + 1000
    ) {
      throw new Error('La date programmée doit être dans le futur.');
    }
    if (input.scheduledForMs > now + MAX_SCHEDULE_HORIZON_MS) {
      throw new Error('La date programmée ne peut pas dépasser 1 an.');
    }
    const participants = Array.isArray(input.participantIds)
      ? Array.from(
          new Set(
            input.participantIds
              .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
              .slice(0, 25)
          )
        )
      : [];
    if (!participants.includes(ownerId)) {
      participants.unshift(ownerId);
    }

    const existing = this.records.get(id);
    if (existing && existing.ownerId !== ownerId) {
      throw new Error('Accès refusé à ce message programmé.');
    }
    if (existing && existing.status === 'sent') {
      return existing;
    }

    if (!existing) {
      let activeCount = 0;
      for (const rec of this.records.values()) {
        if (rec.ownerId === ownerId && (rec.status === 'pending' || rec.status === 'due_ready')) {
          activeCount += 1;
        }
      }
      if (activeCount >= MAX_ACTIVE_PER_USER) {
        throw new Error(`Limite atteinte (${MAX_ACTIVE_PER_USER} messages programmés actifs maximum).`);
      }
    }

    const tz = input.timezone && isValidTimezoneName(input.timezone) ? input.timezone : 'UTC';
    const record: ServerScheduledMessage = {
      id,
      ownerId,
      conversationId: convId,
      ...(input.conversationTitle
        ? { conversationTitle: String(input.conversationTitle).trim().slice(0, 120) }
        : {}),
      participantIds: participants,
      senderName: String(input.senderName || 'Utilisateur PRUNELLE').trim().slice(0, 80),
      ...(input.senderPhotoURL
        ? { senderPhotoURL: String(input.senderPhotoURL).slice(0, 350000) }
        : {}),
      text: cleanText,
      ...(input.encrypted ? { encrypted: true } : {}),
      ...(input.encrypted && input.iv ? { iv: String(input.iv).slice(0, 128) } : {}),
      scheduledForMs: Math.round(input.scheduledForMs),
      scheduledAtIso: new Date(Math.round(input.scheduledForMs)).toISOString(),
      timezone: tz,
      deliveredMessageId: deriveDeliveredMessageId(id),
      status: 'pending',
      retryCount: existing?.retryCount ?? 0,
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    };

    this.records.set(id, record);
    this.persistToDisk();
    return record;
  }

  public updateScheduledMessage(
    ownerId: string,
    id: string,
    patch: UpdateScheduledInput
  ): ServerScheduledMessage {
    const existing = this.records.get(id);
    if (!existing || existing.ownerId !== ownerId) {
      throw new Error('Message programmé introuvable.');
    }
    if (existing.status === 'sent') {
      throw new Error('Ce message a déjà été envoyé et ne peut plus être modifié.');
    }
    if (existing.status === 'cancelled') {
      throw new Error('Ce message a été annulé et ne peut plus être modifié.');
    }

    const now = Date.now();
    let nextText = existing.text;
    let nextEncrypted = existing.encrypted;
    let nextIv = existing.iv;

    if (typeof patch.text === 'string') {
      const trimmed = patch.text.trim().slice(0, 6000);
      if (!trimmed) {
        throw new Error('Le texte du message ne peut pas être vide.');
      }
      nextText = trimmed;
      nextEncrypted = Boolean(patch.encrypted);
      nextIv = patch.encrypted && patch.iv ? String(patch.iv).slice(0, 128) : undefined;
    }

    let nextScheduledMs = existing.scheduledForMs;
    if (typeof patch.scheduledForMs === 'number') {
      if (!Number.isFinite(patch.scheduledForMs) || patch.scheduledForMs <= now + 1000) {
        throw new Error('La nouvelle date doit être dans le futur.');
      }
      if (patch.scheduledForMs > now + MAX_SCHEDULE_HORIZON_MS) {
        throw new Error('La date programmée ne peut pas dépasser 1 an.');
      }
      nextScheduledMs = Math.round(patch.scheduledForMs);
    }

    const nextTimezone =
      patch.timezone && isValidTimezoneName(patch.timezone) ? patch.timezone : existing.timezone;

    const updated: ServerScheduledMessage = {
      ...existing,
      text: nextText,
      encrypted: nextEncrypted,
      ...(nextEncrypted && nextIv ? { iv: nextIv } : { iv: undefined }),
      scheduledForMs: nextScheduledMs,
      scheduledAtIso: new Date(nextScheduledMs).toISOString(),
      timezone: nextTimezone,
      status: nextScheduledMs > now ? 'pending' : existing.status,
      updatedAtMs: now,
    };
    if (!updated.encrypted) {
      delete updated.encrypted;
      delete updated.iv;
    }

    this.records.set(id, updated);
    this.persistToDisk();
    return updated;
  }

  public cancelScheduledMessage(ownerId: string, id: string): ServerScheduledMessage {
    const existing = this.records.get(id);
    if (!existing || existing.ownerId !== ownerId) {
      throw new Error('Message programmé introuvable.');
    }
    if (existing.status === 'sent') {
      throw new Error("Impossible d'annuler un message déjà envoyé.");
    }
    if (existing.status === 'cancelled') {
      return existing;
    }
    const updated: ServerScheduledMessage = {
      ...existing,
      status: 'cancelled',
      updatedAtMs: Date.now(),
    };
    this.records.set(id, updated);
    this.persistToDisk();
    return updated;
  }

  public deleteScheduledMessage(ownerId: string, id: string): boolean {
    const existing = this.records.get(id);
    if (!existing || existing.ownerId !== ownerId) {
      return false;
    }
    this.records.delete(id);
    this.persistToDisk();
    return true;
  }

  public ackSentScheduledMessage(
    ownerId: string,
    id: string
  ): { alreadySent: boolean; item: ServerScheduledMessage } {
    const existing = this.records.get(id);
    if (!existing || existing.ownerId !== ownerId) {
      throw new Error('Message programmé introuvable.');
    }
    if (existing.status === 'sent') {
      return { alreadySent: true, item: existing };
    }
    if (existing.status === 'cancelled') {
      throw new Error('Ce message programmé a été annulé avant envoi.');
    }
    const now = Date.now();
    const updated: ServerScheduledMessage = {
      ...existing,
      status: 'sent',
      sentAtMs: now,
      updatedAtMs: now,
    };
    this.records.set(id, updated);
    this.persistToDisk();
    return { alreadySent: false, item: updated };
  }

  public listScheduledMessages(
    ownerId: string,
    opts?: { conversationId?: string; dueOnly?: boolean }
  ): ServerScheduledMessage[] {
    const now = Date.now();
    const results: ServerScheduledMessage[] = [];
    for (const item of this.records.values()) {
      if (item.ownerId !== ownerId) continue;
      if (opts?.conversationId && item.conversationId !== opts.conversationId) continue;
      if (opts?.dueOnly) {
        const isDue =
          item.status === 'due_ready' ||
          (item.status === 'pending' && item.scheduledForMs <= now);
        if (!isDue) continue;
      }
      results.push(item);
    }
    results.sort((a, b) => a.scheduledForMs - b.scheduledForMs);
    return results;
  }

  public async tickDueMessages(nowOverride?: number): Promise<ServerScheduledMessage[]> {
    if (this.isTicking) return [];
    this.isTicking = true;
    const now = nowOverride ?? Date.now();
    const dispatchedNow: ServerScheduledMessage[] = [];
    let mutated = false;

    try {
      for (const [id, item] of this.records.entries()) {
        if (item.status === 'sent' || item.status === 'cancelled') continue;

        if (item.status === 'pending' && item.scheduledForMs <= now) {
          const updated: ServerScheduledMessage = {
            ...item,
            status: 'due_ready',
            lastDispatchAttemptMs: now,
            retryCount: item.retryCount + 1,
            updatedAtMs: now,
          };
          this.records.set(id, updated);
          mutated = true;
          dispatchedNow.push(updated);
          if (this.onDueDispatch) {
            await Promise.resolve(this.onDueDispatch(updated)).catch(() => {});
          }
        } else if (
          item.status === 'due_ready' &&
          (!item.lastDispatchAttemptMs ||
            now - item.lastDispatchAttemptMs >= DUE_REBROADCAST_MIN_INTERVAL_MS)
        ) {
          const updated: ServerScheduledMessage = {
            ...item,
            lastDispatchAttemptMs: now,
            retryCount: item.retryCount + 1,
            updatedAtMs: now,
          };
          this.records.set(id, updated);
          mutated = true;
          dispatchedNow.push(updated);
          if (this.onDueDispatch) {
            await Promise.resolve(this.onDueDispatch(updated)).catch(() => {});
          }
        }
      }

      if (mutated) {
        this.persistToDisk();
      }
    } finally {
      this.isTicking = false;
    }

    return dispatchedNow;
  }

  public getStats(): { total: number; pending: number; dueReady: number; sent: number; cancelled: number } {
    let pending = 0;
    let dueReady = 0;
    let sent = 0;
    let cancelled = 0;
    for (const item of this.records.values()) {
      if (item.status === 'pending') pending += 1;
      else if (item.status === 'due_ready') dueReady += 1;
      else if (item.status === 'sent') sent += 1;
      else if (item.status === 'cancelled') cancelled += 1;
    }
    return { total: this.records.size, pending, dueReady, sent, cancelled };
  }
}

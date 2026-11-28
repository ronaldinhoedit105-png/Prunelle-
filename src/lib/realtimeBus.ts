import { auth } from './firebase';
import { resolveApiUrl, resolveWsUrl } from './apiClient';

export interface TypingSignalEvent {
  type: 'typing';
  conversationId: string;
  uid: string;
  displayName?: string;
  isTyping: boolean;
}

export interface ChatPingEvent {
  type: 'chat_ping';
  conversationId: string;
  uid: string;
  ts: number;
}

export interface GroupSignalEvent {
  type: 'group_signal';
  groupCallId: string;
  uid: string;
  toUid?: string;
  signalType: string;
  signalPayload: unknown;
}

export interface CallSignalEvent {
  type: 'call_signal';
  fromUid: string;
  targetUid: string;
  callId: string;
  signalType: string;
  payload: unknown;
  ts: number;
}

export interface InstantNotifyEvent {
  type: 'notify';
  fromUid: string;
  recipientId: string;
  notification: Record<string, unknown>;
  ts: number;
}

export interface ScheduledDispatchEvent {
  type: 'scheduled_dispatch';
  item: {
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
    status: string;
  };
  ts: number;
}

class PrunelleRealtimeBus {
  private ws: WebSocket | null = null;
  private uid: string | null = null;
  private verifiedAuth = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private intentionallyClosed = false;

  private lifecycleAttached = false;
  private pongWaitTimer: number | null = null;

  private readonly conversationRefCounts = new Map<string, number>();
  private readonly groupCallRefCounts = new Map<string, number>();

  private readonly typingListeners = new Set<(ev: TypingSignalEvent) => void>();
  private readonly chatPingListeners = new Set<(ev: ChatPingEvent) => void>();
  private readonly groupSignalListeners = new Set<(ev: GroupSignalEvent) => void>();
  private readonly callSignalListeners = new Set<(ev: CallSignalEvent) => void>();
  private readonly notifyListeners = new Set<(ev: InstantNotifyEvent) => void>();
  private readonly scheduledDispatchListeners = new Set<(ev: ScheduledDispatchEvent) => void>();

  constructor() {
    this.attachLifecycleListeners();
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached || typeof window === 'undefined') return;
    this.lifecycleAttached = true;

    const handleResume = () => {
      if (this.intentionallyClosed || !this.uid) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
        this.reconnectAttempt = 0;
        if (this.reconnectTimer !== null) {
          window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.connectSocket();
        return;
      }

      if (this.ws.readyState === WebSocket.OPEN) {
        this.probeOrRecycleSocket();
      }
    };

    window.addEventListener('online', handleResume);
    window.addEventListener('pageshow', handleResume);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) handleResume();
      });
    }
  }

  private clearPongWatchdog(): void {
    if (this.pongWaitTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.pongWaitTimer);
      this.pongWaitTimer = null;
    }
  }

  private probeOrRecycleSocket(): void {
    if (typeof window === 'undefined' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const targetWs = this.ws;
    this.clearPongWatchdog();
    try {
      targetWs.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      this.pongWaitTimer = window.setTimeout(() => {
        this.pongWaitTimer = null;
        if (this.ws === targetWs && !this.intentionallyClosed && this.uid) {
          try {
            targetWs.close(4000, 'ping_timeout');
          } catch {
            // Force close failed; replace directly
          }
          if (this.ws === targetWs) {
            this.ws = null;
            this.verifiedAuth = false;
            this.reconnectAttempt = 0;
            this.connectSocket();
          }
        }
      }, 3500);
    } catch {
      if (this.ws === targetWs) {
        this.ws = null;
        this.verifiedAuth = false;
        this.connectSocket();
      }
    }
  }

  public ensureConnected(uid: string): void {
    if (typeof window === 'undefined' || !uid) return;
    this.attachLifecycleListeners();
    if (this.uid && this.uid !== uid) {
      this.disconnect();
    }
    this.uid = uid;
    this.intentionallyClosed = false;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    this.connectSocket();
  }

  public disconnect(): void {
    this.intentionallyClosed = true;
    this.uid = null;
    this.verifiedAuth = false;
    this.clearPongWatchdog();
    if (this.reconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'client_disconnect');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }

  private scheduleReconnect(overrideDelayMs?: number): void {
    if (this.intentionallyClosed || !this.uid || typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (this.reconnectTimer !== null) return;

    const exp = Math.min(15_000, 600 * Math.pow(1.65, this.reconnectAttempt));
    const jitter = Math.random() * 500;
    const delayMs = overrideDelayMs ?? Math.round(exp + jitter);
    this.reconnectAttempt = Math.min(8, this.reconnectAttempt + 1);

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionallyClosed && this.uid) {
        this.connectSocket();
      }
    }, delayMs);
  }

  private connectSocket(): void {
    if (typeof window === 'undefined' || !this.uid) return;
    if (typeof WebSocket === 'undefined') return;
    const activeUid = this.uid;
    const wsUrl = resolveWsUrl('/ws');
    if (!wsUrl) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      // WebSocket blocked by CSP/WebView policy: Firestore + HTTP remain active
      return;
    }
    this.ws = ws;
    this.verifiedAuth = false;

    ws.onopen = async () => {
      if (this.ws !== ws) return;
      this.reconnectAttempt = 0;

      let idToken: string | undefined;
      try {
        const currentUser = auth.currentUser;
        if (currentUser && currentUser.uid === activeUid) {
          idToken = await currentUser.getIdToken();
        }
      } catch {
        idToken = undefined;
      }

      if (ws.readyState !== WebSocket.OPEN) return;

      try {
        ws.send(
          JSON.stringify({
            type: 'auth',
            uid: activeUid,
            ...(idToken ? { idToken } : {}),
          })
        );
      } catch {
        // Socket closed mid-handshake; onclose handles reconnect
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as Record<string, unknown>;
        const msgType = data.type;
        if (msgType === 'pong') {
          this.clearPongWatchdog();
          return;
        }
        if (msgType === 'auth_ok') {
          this.clearPongWatchdog();
          this.verifiedAuth = Boolean(data.verified);
          if (this.verifiedAuth && ws.readyState === WebSocket.OPEN) {
            for (const convId of this.conversationRefCounts.keys()) {
              ws.send(JSON.stringify({ type: 'join', conversationId: convId }));
            }
            for (const groupId of this.groupCallRefCounts.keys()) {
              ws.send(JSON.stringify({ type: 'join_group_call', groupCallId: groupId }));
            }
          }
          return;
        }
        if (msgType === 'server_draining') {
          const reconnectAfterMs =
            typeof data.reconnectAfterMs === 'number' ? data.reconnectAfterMs : 1200;
          try {
            ws.close(1000, 'server_draining');
          } catch {
            // Ignore
          }
          this.scheduleReconnect(reconnectAfterMs + Math.round(Math.random() * 400));
          return;
        }
        if (msgType === 'typing') {
          const ev = data as unknown as TypingSignalEvent;
          this.typingListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        } else if (msgType === 'chat_ping') {
          const ev = data as unknown as ChatPingEvent;
          this.chatPingListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        } else if (msgType === 'group_signal') {
          const ev = data as unknown as GroupSignalEvent;
          this.groupSignalListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        } else if (msgType === 'call_signal') {
          const ev = data as unknown as CallSignalEvent;
          this.callSignalListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        } else if (msgType === 'notify') {
          const ev = data as unknown as InstantNotifyEvent;
          this.notifyListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        } else if (msgType === 'scheduled_dispatch') {
          const ev = data as unknown as ScheduledDispatchEvent;
          this.scheduledDispatchListeners.forEach((cb) => {
            try {
              cb(ev);
            } catch {
              // Isolate listener errors
            }
          });
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      this.clearPongWatchdog();
      if (this.ws === ws) {
        this.ws = null;
        this.verifiedAuth = false;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private sendRaw(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.verifiedAuth) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public joinConversation(conversationId: string): () => void {
    if (!conversationId) return () => {};
    const count = this.conversationRefCounts.get(conversationId) || 0;
    this.conversationRefCounts.set(conversationId, count + 1);
    if (count === 0) {
      this.sendRaw({ type: 'join', conversationId });
    }
    return () => {
      const cur = this.conversationRefCounts.get(conversationId) || 0;
      if (cur <= 1) {
        this.conversationRefCounts.delete(conversationId);
        this.sendRaw({ type: 'leave', conversationId });
      } else {
        this.conversationRefCounts.set(conversationId, cur - 1);
      }
    };
  }

  public joinGroupCall(groupCallId: string): () => void {
    if (!groupCallId) return () => {};
    const count = this.groupCallRefCounts.get(groupCallId) || 0;
    this.groupCallRefCounts.set(groupCallId, count + 1);
    if (count === 0) {
      this.sendRaw({ type: 'join_group_call', groupCallId });
    }
    return () => {
      const cur = this.groupCallRefCounts.get(groupCallId) || 0;
      if (cur <= 1) {
        this.groupCallRefCounts.delete(groupCallId);
        this.sendRaw({ type: 'leave_group_call', groupCallId });
      } else {
        this.groupCallRefCounts.set(groupCallId, cur - 1);
      }
    };
  }

  public sendTyping(conversationId: string, uid: string, displayName: string, isTyping: boolean): void {
    this.ensureConnected(uid);
    this.sendRaw({
      type: 'typing',
      conversationId,
      uid,
      displayName,
      isTyping,
    });
  }

  public sendChatPing(conversationId: string, uid: string): void {
    this.ensureConnected(uid);
    this.sendRaw({
      type: 'chat_ping',
      conversationId,
      uid,
    });
  }

  public sendGroupSignal(params: {
    groupCallId: string;
    uid: string;
    targetUid?: string;
    signalType: string;
    signalPayload: unknown;
  }): boolean {
    this.ensureConnected(params.uid);
    return this.sendRaw({
      type: 'group_signal',
      groupCallId: params.groupCallId,
      uid: params.uid,
      targetUid: params.targetUid,
      signalType: params.signalType,
      signalPayload: params.signalPayload,
    });
  }

  public async sendCallSignal(params: {
    fromUid: string;
    targetUid: string;
    callId: string;
    signalType: string;
    signalPayload: unknown;
  }): Promise<boolean> {
    this.ensureConnected(params.fromUid);
    if (this.verifiedAuth) {
      const sent = this.sendRaw({
        type: 'call_signal',
        uid: params.fromUid,
        targetUid: params.targetUid,
        callId: params.callId,
        signalType: params.signalType,
        signalPayload: params.signalPayload,
      });
      if (sent) return true;
    }

    // Verified HTTP fallback if WS is reconnecting or still upgrading auth
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return false;
      const res = await fetch(resolveApiUrl('/api/calls/signal'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid: params.targetUid,
          callId: params.callId,
          signalType: params.signalType,
          payload: params.signalPayload,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async sendInstantNotification(params: {
    fromUid: string;
    recipientId: string;
    notification: Record<string, unknown>;
  }): Promise<boolean> {
    this.ensureConnected(params.fromUid);
    if (this.verifiedAuth) {
      const sent = this.sendRaw({
        type: 'notify',
        uid: params.fromUid,
        targetUid: params.recipientId,
        notification: params.notification,
      });
      if (sent) return true;
    }

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return false;
      const res = await fetch(resolveApiUrl('/api/realtime/notify'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipientId: params.recipientId,
          notification: params.notification,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public onTyping(cb: (ev: TypingSignalEvent) => void): () => void {
    this.typingListeners.add(cb);
    return () => this.typingListeners.delete(cb);
  }

  public onChatPing(cb: (ev: ChatPingEvent) => void): () => void {
    this.chatPingListeners.add(cb);
    return () => this.chatPingListeners.delete(cb);
  }

  public onGroupSignal(cb: (ev: GroupSignalEvent) => void): () => void {
    this.groupSignalListeners.add(cb);
    return () => this.groupSignalListeners.delete(cb);
  }

  public onCallSignal(cb: (ev: CallSignalEvent) => void): () => void {
    this.callSignalListeners.add(cb);
    return () => this.callSignalListeners.delete(cb);
  }

  public onNotify(cb: (ev: InstantNotifyEvent) => void): () => void {
    this.notifyListeners.add(cb);
    return () => this.notifyListeners.delete(cb);
  }

  public onScheduledDispatch(cb: (ev: ScheduledDispatchEvent) => void): () => void {
    this.scheduledDispatchListeners.add(cb);
    return () => this.scheduledDispatchListeners.delete(cb);
  }
}

export const realtimeBus = new PrunelleRealtimeBus();

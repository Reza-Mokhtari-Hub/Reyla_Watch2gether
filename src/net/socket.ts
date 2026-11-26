/**
 * Resilient WebSocket client for ReyLa.
 * Auto-reconnect with exponential backoff + jitter, heartbeat keep-alive,
 * request/response promise tracking, stale-socket guards, and chat queueing during reconnect.
 */

import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../shared/protocol';
import { LIMITS } from '../../shared/limits';
import { clientClock } from './clock';

export type SocketStatus = 'connecting' | 'connected' | 'disconnected' | 'taken_over';

interface PendingRequest {
  resolve: (data?: any) => void;
  reject: (err: any) => void;
  timer: any;
}

export class ReyLaSocket {
  private ws: WebSocket | null = null;
  private status: SocketStatus = 'disconnected';
  private reconnectAttempts = 0;
  private reconnectTimer: any = null;
  private pingTimer: any = null;
  private pongTimeoutTimer: any = null;
  private nextRequestId = 1;
  private pendingRequests = new Map<number, PendingRequest>();
  private outgoingQueue: ClientMessage[] = [];
  private listeners = new Set<(msg: ServerMessage) => void>();
  private statusListeners = new Set<(status: SocketStatus) => void>();
  private cid: string;

  constructor() {
    this.cid = `client_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.status === 'disconnected') {
          this.reconnectImmediate();
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (this.status === 'disconnected') {
            this.reconnectImmediate();
          } else if (this.status === 'connected') {
            this.syncClockRound();
          }
        }
      });
    }
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }

    this.setStatus('connecting');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      this.ws = ws;
    } catch {
      this.scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.setStatus('connected');
      this.startHeartbeat();

      // Send hello
      this.sendRaw(ws, {
        t: 'hello',
        v: PROTOCOL_VERSION,
        cid: this.cid,
        caps: {
          audio: true,
          video: true,
          screen: typeof navigator !== 'undefined' && 'mediaDevices' in navigator && 'getDisplayMedia' in navigator.mediaDevices,
        },
      });

      // Flush queued messages (chat / media) sent during momentary disconnect
      if (this.outgoingQueue.length > 0) {
        const queued = [...this.outgoingQueue];
        this.outgoingQueue = [];
        for (const qMsg of queued) {
          this.sendRaw(ws, qMsg);
        }
      }

      // Synchronize clock initially with 5 fast pings for sub-50ms accuracy
      this.syncClockRound();
      for (const delay of [200, 450, 800, 1300]) {
        setTimeout(() => {
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
            this.syncClockRound();
          }
        }, delay);
      }
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;

      // Literal keep-alive pong check
      if (event.data === 'pong') {
        if (this.pongTimeoutTimer) {
          clearTimeout(this.pongTimeoutTimer);
          this.pongTimeoutTimer = null;
        }
        return;
      }

      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      // Handle time pong
      if (msg.t === 'time.pong') {
        clientClock.recordSample(msg.c, msg.s, Date.now());
        return;
      }

      // Handle response to request
      if (msg.t === 're') {
        const pending = this.pendingRequests.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRequests.delete(msg.id);
          if (msg.ok) {
            pending.resolve(msg.data);
          } else {
            pending.reject(new Error(msg.err || 'Request failed'));
          }
        }
        return;
      }

      // Handle takeover
      if (msg.t === 'taken_over') {
        this.setStatus('taken_over');
        this.close();
        this.notifyListeners(msg);
        return;
      }

      this.notifyListeners(msg);
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.cleanup();
      if (event.code === 4001) {
        this.setStatus('taken_over');
      } else if (this.status !== 'taken_over') {
        this.setStatus('disconnected');
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      // Let onclose handle cleanup & reconnect to avoid double triggers; only ensure close if still open/connecting
      try {
        ws.close();
      } catch {}
    };
  }

  private sendRaw(ws: WebSocket, msg: ClientMessage): boolean {
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public send(msg: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      // Queue chat & media selection messages briefly while reconnecting; drop stale play/pause/signaling
      if (msg.t === 'chat.send' || msg.t === 'cmd.media' || msg.t === 'hist.rate' || msg.t === 'hist.note') {
        if (this.outgoingQueue.length < 25) {
          this.outgoingQueue.push(msg);
          return true;
        }
      }
      return false;
    }

    return this.sendRaw(this.ws, msg);
  }

  public request<T = any>(msg: any): Promise<T> {
    const id = this.nextRequestId++;
    const fullMsg = { ...msg, id } as ClientMessage;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error('Request timed out (8s)'));
      }, 8000);

      this.pendingRequests.set(id, { resolve, reject, timer });
      const sent = this.send(fullMsg);
      if (!sent) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(new Error('WebSocket is disconnected'));
      }
    });
  }

  public subscribe(listener: (msg: ServerMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeStatus(listener: (status: SocketStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  public getStatus(): SocketStatus {
    return this.status;
  }

  public close(): void {
    this.cleanup();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {}
    }
  }

  public reconnectImmediate(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.close();
    this.connect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.status === 'taken_over') return;

    this.reconnectAttempts++;
    // Exponential backoff 0.5s to 10s + jitter
    const base = Math.min(10000, 500 * Math.pow(1.5, this.reconnectAttempts));
    const jitter = Math.random() * 500;
    const delay = Math.round(base + jitter);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private startHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);

    // Send literal "ping" every 25s
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      try {
        this.ws.send('ping');
      } catch {}

      // Expect pong within 8s
      if (this.pongTimeoutTimer) clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = setTimeout(() => {
        this.reconnectImmediate();
      }, LIMITS.CLIENT_PONG_TIMEOUT_MS);

      // Periodically sync time
      this.syncClockRound();
    }, LIMITS.CLIENT_PING_INTERVAL_MS);
  }

  public syncClockNow(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.syncClockRound();
    }
  }

  private syncClockRound(): void {
    const c = Date.now();
    this.send({ t: 'time.ping', c });
  }

  private cleanup(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
    for (const [, req] of this.pendingRequests.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error('Connection closed'));
    }
    this.pendingRequests.clear();
  }

  private setStatus(status: SocketStatus): void {
    this.status = status;
    for (const l of this.statusListeners) {
      l(status);
    }
  }

  private notifyListeners(msg: ServerMessage): void {
    for (const l of this.listeners) {
      try {
        l(msg);
      } catch (err) {
        console.error('Error in WS listener:', err);
      }
    }
  }
}

export const socketService = new ReyLaSocket();

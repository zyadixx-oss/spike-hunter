import { EventEmitter } from 'node:events';
import { HttpsProxyAgent } from 'https-proxy-agent';
import WebSocket from 'ws';
import type { Candle, RawActiveSymbol, Tick, Timeframe } from '@spike/core';
import { TF_SECONDS } from '@spike/core';
import { log, sleep } from '../log.ts';
import { RateLimiter, type Priority } from './limiter.ts';

export class DerivError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The server never returns more ticks or candles than this per request. */
export const MAX_COUNT = 2000;

interface Pending {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

interface Events {
  up: [];
  down: [reason: string];
  tick: [symbol: string, tick: Tick];
}

export interface DerivClientOptions {
  url: string;
  perMinute: number;
  proxy?: string | undefined;
}

/**
 * Client for Deriv's public market-data WebSocket (no account, no token, read-only).
 * Reconnects with exponential backoff, and treats a silent socket as a dead one.
 */
export class DerivClient extends EventEmitter<Events> {
  private ws: WebSocket | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private attempts = 0;
  private stopped = false;
  private everConnected = false;
  private lastMessageAt = 0;
  private heartbeat: NodeJS.Timeout | null = null;
  private subs = new Set<string>();
  readonly limiter: RateLimiter;
  private readonly opts: DerivClientOptions;
  connectedSince: number | null = null;
  reconnects = 0;
  latencyMs: number | null = null;
  /** Deriv clock minus local clock, ms. */
  clockOffsetMs = 0;

  constructor(opts: DerivClientOptions) {
    super();
    this.opts = opts;
    this.limiter = new RateLimiter(opts.perMinute);
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Current time on Deriv's clock, in fractional seconds. */
  now(): number {
    return (Date.now() + this.clockOffsetMs) / 1000;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.ws?.close();
  }

  private open(): void {
    const ws = new WebSocket(this.opts.url, {
      handshakeTimeout: 15_000,
      agent: this.opts.proxy ? new HttpsProxyAgent(this.opts.proxy) : undefined,
    });
    this.ws = ws;
    let reason = 'closed';
    ws.on('open', () => {
      this.attempts = 0;
      if (this.everConnected) this.reconnects++;
      this.everConnected = true;
      this.connectedSince = Date.now();
      this.lastMessageAt = Date.now();
      log.info({ url: this.opts.url }, 'deriv connected');
      this.startHeartbeat();
      this.emit('up');
    });
    ws.on('message', (data) => this.onMessage(data.toString()));
    ws.on('error', (e) => {
      reason = e.message;
    });
    ws.on('unexpected-response', (_req, res) => {
      reason = `HTTP ${res.statusCode}`;
      ws.terminate();
    });
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.heartbeat) clearInterval(this.heartbeat);
      const wasUp = this.connectedSince !== null;
      this.connectedSince = null;
      this.latencyMs = null;
      this.subs.clear();
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new DerivError('Disconnected', 'Connection to Deriv was lost'));
      }
      this.pending.clear();
      if (wasUp) this.emit('down', `${reason} (${code})`);
      if (this.stopped) return;
      const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempts++, 5)) * (0.7 + Math.random() * 0.6);
      log.warn({ code, reason, retryInMs: Math.round(delay) }, 'deriv disconnected');
      setTimeout(() => !this.stopped && this.open(), delay);
    });
  }

  private startHeartbeat(): void {
    const beat = async () => {
      if (!this.connected) return;
      if (Date.now() - this.lastMessageAt > 15_000) {
        log.warn('deriv socket went silent, reconnecting');
        this.ws?.terminate();
        return;
      }
      const t0 = Date.now();
      try {
        const r = await this.request({ time: 1 }, { priority: 'live', timeoutMs: 10_000, free: true });
        const t1 = Date.now();
        this.latencyMs = t1 - t0;
        // Server time has 1 s resolution: assume the middle of that second.
        const offset = r.time * 1000 + 500 - (t0 + t1) / 2;
        // Only a real clock difference matters; sub-second noise is rounding.
        this.clockOffsetMs = Math.abs(offset) > 1000 ? offset : 0;
      } catch {
        if (this.connected && Date.now() - this.lastMessageAt > 10_000) this.ws?.terminate();
      }
    };
    void beat();
    this.heartbeat = setInterval(() => void beat(), 10_000);
  }

  private onMessage(raw: string): void {
    this.lastMessageAt = Date.now();
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.msg_type === 'tick' && m.tick) {
      const t = m.tick;
      if (typeof t.quote === 'number' && typeof t.epoch === 'number')
        this.emit('tick', t.symbol, { epoch: t.epoch, quote: t.quote, bid: t.bid, ask: t.ask });
    }
    const p = m.req_id !== undefined ? this.pending.get(m.req_id) : undefined;
    if (!p) return;
    this.pending.delete(m.req_id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new DerivError(m.error.code ?? 'Unknown', m.error.message ?? 'Deriv error'));
    else p.resolve(m);
  }

  private async request(body: Record<string, unknown>, o: { priority: Priority; timeoutMs?: number; free?: boolean }): Promise<any> {
    if (!o.free) await this.limiter.acquire(o.priority);
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new DerivError('Disconnected', 'Not connected to Deriv');
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new DerivError('Timeout', 'Deriv did not answer in time'));
      }, o.timeoutMs ?? 20_000);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ ...body, req_id: id }));
    });
  }

  /** Idempotent read with retries on rate limiting, timeouts and disconnects. */
  async read(body: Record<string, unknown>, priority: Priority = 'live', attempts = 5): Promise<any> {
    for (let i = 0; ; i++) {
      try {
        return await this.request(body, { priority });
      } catch (e) {
        const code = e instanceof DerivError ? e.code : 'Unknown';
        const transient = code === 'RateLimit' || code === 'Timeout' || code === 'Disconnected' || code === 'InternalError';
        if (!transient || i + 1 >= attempts || this.stopped) throw e;
        if (code === 'RateLimit') this.limiter.pause(10_000);
        await sleep(Math.min(15_000, 1000 * 2 ** i));
      }
    }
  }

  async activeSymbols(): Promise<RawActiveSymbol[]> {
    return (await this.read({ active_symbols: 'brief' })).active_symbols ?? [];
  }

  async subscribeTicks(symbol: string): Promise<void> {
    if (this.subs.has(symbol)) return;
    this.subs.add(symbol);
    try {
      await this.read({ ticks: symbol, subscribe: 1 });
    } catch (e) {
      this.subs.delete(symbol);
      if (e instanceof DerivError && e.code === 'AlreadySubscribed') this.subs.add(symbol);
      else throw e;
    }
  }

  async candles(symbol: string, tf: Timeframe, count: number, end: number | 'latest' = 'latest', priority: Priority = 'live'): Promise<Candle[]> {
    const r = await this.read(
      { ticks_history: symbol, style: 'candles', granularity: TF_SECONDS[tf], count: Math.min(count, MAX_COUNT), end: String(end) },
      priority,
    );
    return (r.candles ?? []).map((c: any) => ({ time: c.epoch, open: c.open, high: c.high, low: c.low, close: c.close }));
  }

  /** Ticks within [from, to]; anything the server returns outside the range is discarded. */
  async ticks(symbol: string, from: number, to: number, priority: Priority = 'live'): Promise<Tick[]> {
    const r = await this.read({ ticks_history: symbol, style: 'ticks', start: from, end: String(to), count: MAX_COUNT }, priority);
    const { times = [], prices = [] } = r.history ?? {};
    const out: Tick[] = [];
    for (let i = 0; i < times.length; i++) if (times[i] >= from && times[i] <= to) out.push({ epoch: times[i], quote: Number(prices[i]) });
    return out;
  }

  async latestTicks(symbol: string, count = MAX_COUNT): Promise<Tick[]> {
    const r = await this.read({ ticks_history: symbol, style: 'ticks', end: 'latest', count });
    const { times = [], prices = [] } = r.history ?? {};
    return times.map((t: number, i: number) => ({ epoch: t, quote: Number(prices[i]) }));
  }
}

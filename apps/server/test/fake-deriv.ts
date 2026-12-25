import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { aggregate, ticksToCandles, type Candle, type Tick, type Timeframe } from '@spike/core';
import { realTicks } from '../../../packages/core/test/helpers.ts';

const TF: Record<number, Timeframe> = { 60: 'M1', 300: 'M5', 900: 'M15', 1800: 'M30', 3600: 'H1' };

/**
 * Test double for Deriv's public socket. It replays recorded real ticks, shifted in time so the
 * recording "ends" now, and lets a test cut the connection or fall silent.
 */
export class FakeDeriv {
  private wss: WebSocketServer;
  private clients = new Set<WebSocket>();
  private subs = new Map<WebSocket, Set<string>>();
  private timer: NodeJS.Timeout;
  readonly ticks: Tick[];
  silent = false;
  private cursor: number;

  constructor(future: number) {
    const rec = realTicks();
    const shift = Math.floor(Date.now() / 1000) - rec[rec.length - 1]!.epoch + future;
    let last = 0;
    // Close the few one-second holes of the recording so that only tests create gaps.
    this.ticks = [];
    for (const t of rec) {
      const e = t.epoch + shift;
      if (last) for (let x = last + 1; x < e; x++) this.ticks.push({ epoch: x, quote: this.ticks[this.ticks.length - 1]!.quote });
      this.ticks.push({ epoch: e, quote: t.quote });
      last = e;
    }
    this.cursor = this.index(this.now());
    this.wss = new WebSocketServer({ port: 0 });
    this.wss.on('connection', (ws) => {
      this.clients.add(ws);
      this.subs.set(ws, new Set());
      ws.on('close', () => this.clients.delete(ws));
      ws.on('message', (m) => this.answer(ws, JSON.parse(m.toString())));
    });
    this.timer = setInterval(() => this.pump(), 50);
  }

  get url(): string {
    return `ws://127.0.0.1:${(this.wss.address() as AddressInfo).port}`;
  }
  now(): number {
    return Math.floor(Date.now() / 1000);
  }
  private index(epoch: number): number {
    return this.ticks.findIndex((t) => t.epoch > epoch);
  }
  drop(): void {
    for (const c of this.clients) c.terminate();
  }
  close(): void {
    clearInterval(this.timer);
    this.drop();
    this.wss.close();
  }

  private pump(): void {
    while (this.cursor < this.ticks.length && this.ticks[this.cursor]!.epoch <= this.now()) {
      const t = this.ticks[this.cursor++]!;
      if (this.silent) continue;
      for (const c of this.clients)
        if (this.subs.get(c)!.has('BOOM500'))
          c.send(JSON.stringify({ msg_type: 'tick', tick: { symbol: 'BOOM500', epoch: t.epoch, quote: t.quote, bid: t.quote - 0.03, ask: t.quote + 0.03 } }));
    }
  }

  private answer(ws: WebSocket, m: any): void {
    const reply = (o: object) => ws.send(JSON.stringify({ ...o, req_id: m.req_id }));
    if (m.time) return reply({ msg_type: 'time', time: this.now() });
    if (m.active_symbols)
      return reply({ msg_type: 'active_symbols', active_symbols: [{ underlying_symbol: 'BOOM500', underlying_symbol_name: 'Boom 500 Index', pip_size: 0.001, exchange_is_open: 1, is_trading_suspended: 0 }] });
    if (m.ticks) {
      this.subs.get(ws)!.add(m.ticks);
      return reply({ msg_type: 'ack' });
    }
    if (m.ticks_history) {
      const end = m.end === 'latest' ? this.now() : Number(m.end);
      const past = this.ticks.filter((t) => t.epoch <= Math.min(end, this.now()) && t.epoch >= (m.start ?? 0));
      if (m.style === 'ticks') {
        const v = past.slice(-m.count);
        return reply({ msg_type: 'history', history: { times: v.map((t) => t.epoch), prices: v.map((t) => t.quote) } });
      }
      // 36 h of ticks cannot fill 220 H1 bars: older candles repeat the recording further back.
      const tf = TF[m.granularity]!;
      let c: Candle[] = aggregate(ticksToCandles(past, 'M1'), tf);
      const base = c.slice(1, -1);
      while (c.length < 400 && base.length) {
        const span = base[base.length - 1]!.time - base[0]!.time + m.granularity;
        const first = c[0]!.time;
        const shift = Math.ceil((base[base.length - 1]!.time - first + m.granularity) / m.granularity) * m.granularity;
        c = [...base.map((x) => ({ ...x, time: x.time - shift })), ...c];
        if (span <= 0) break;
      }
      return reply({ msg_type: 'candles', candles: c.slice(-m.count).map((x) => ({ epoch: x.time, open: x.open, high: x.high, low: x.low, close: x.close })) });
    }
    reply({ error: { code: 'UnrecognisedRequest', message: 'unsupported' } });
  }
}

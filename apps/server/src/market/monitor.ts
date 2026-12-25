import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  discoverMarkets, dirSide, gapStats, invalidateTrade, openTrade, rulesFrom, SpikeDetector, stepTrade, SymbolEngine, TIMEFRAMES,
  type Candle, type EngineSignal, type Evaluation, type FeedStatus, type Gate, type GapStats, type MarketMeta, type RadarRow, type ServerMessage,
  type SignalDto, type Spike, type Tick, type Timeframe, type TradeEvent, type TradeState, type WireTick,
} from '@spike/core';
import type { AlertService } from '../alerts.ts';
import { config } from '../config.ts';
import { dbHealthy, pool } from '../db/pool.ts';
import { insertSignal, lastSignalTimes, loadOpenTrades, saveSpikes, updateSignal } from '../db/repo.ts';
import type { DerivClient } from '../deriv/client.ts';
import { CHUNK_SEC, chunkStart, type HistoryStore } from '../deriv/history.ts';
import { errMsg, log, nowSec, sleep } from '../log.ts';
import type { SettingsStore } from '../settings.ts';

const SEED_CANDLES = 1000;
const NEAR_REPEAT_SEC = 20 * 60;

interface OpenTrade {
  dto: SignalDto;
  state: TradeState;
  lastEpoch: number;
  snapshotAt: number;
}

interface SymbolState {
  meta: MarketMeta;
  engine: SymbolEngine;
  ready: boolean;
  syncing: boolean;
  buffer: Tick[];
  lastWall: number;
  delay: number | null;
  spreadRel: number | null;
  trade: OpenTrade | null;
  previews: Evaluation[];
  gaps: number[];
  gapStats: GapStats | null;
  lastSpike: { epoch: number; size: number; multiple: number } | null;
  nearAt: number;
  wire: WireTick[];
  chunk: { start: number; ticks: Tick[]; complete: boolean } | null;
  /** Database writes for this market run strictly in order. */
  writes: Promise<void>;
}

export class MarketMonitor extends EventEmitter<{ message: [ServerMessage] }> {
  readonly states = new Map<string, SymbolState>();
  private readonly client: DerivClient;
  private readonly history: HistoryStore;
  private readonly settings: SettingsStore;
  private readonly alerts: AlertService;
  private timers: NodeJS.Timeout[] = [];
  private restored = new Map<string, OpenTrade>();
  private lastTimes = new Map<string, Awaited<ReturnType<typeof lastSignalTimes>>[number]>();
  private dbOk = true;
  private pendingWrites = 0;
  private tickCount = 0;
  private tps = 0;
  private generation = 0;
  private feedDownAlerted = false;
  private downSince: number | null = null;
  private backfill: { done: number; total: number } | null = null;
  private backfillStarted = false;
  private previewCursor = 0;
  private stopping = false;

  constructor(client: DerivClient, history: HistoryStore, settings: SettingsStore, alerts: AlertService) {
    super();
    this.client = client;
    this.history = history;
    this.settings = settings;
    this.alerts = alerts;
  }

  async start(): Promise<void> {
    for (const t of await loadOpenTrades()) this.restored.set(t.dto.symbol, { ...t, snapshotAt: 0 });
    for (const r of await lastSignalTimes()) this.lastTimes.set(r.symbol, r);
    if (this.restored.size) log.info({ count: this.restored.size }, 'resuming open signals');

    this.client.on('up', () => void this.syncAll());
    this.client.on('down', () => {
      this.downSince ??= Date.now();
      this.generation++;
      this.broadcastStatus();
    });
    this.client.on('tick', (symbol, tick) => this.onTick(symbol, tick));
    this.settings.on('strategy', (s) => {
      for (const st of this.states.values()) st.engine.setStrategy(s);
      this.refreshPreviews(true);
      this.emit('message', { type: 'settings', activeMode: s.mode, activeHash: this.settings.dto().activeHash });
    });
    const every = (ms: number, fn: () => void) => this.timers.push(setInterval(fn, ms));
    every(250, () => this.flushTicks());
    every(500, () => this.refreshPreviews(false));
    every(1000, () => this.second());
    every(5000, () => void dbHealthy().then((ok) => (this.dbOk = ok)));
    every(10 * 60_000, () => void this.refreshMarkets().catch((e) => log.warn({ err: errMsg(e) }, 'market refresh failed')));
    every(6 * 3600_000, () => void this.history.prune(nowSec() - config.TICK_RETENTION_DAYS * 86400).catch(() => {}));
    this.client.start();
  }

  /** Persists open trades and stops. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    this.client.stop();
    for (const st of this.states.values()) if (st.trade) this.persistTrade(st, st.trade, []);
    await Promise.race([Promise.all([...this.states.values()].map((s) => s.writes)), sleep(5000)]);
  }

  // ---------------------------------------------------------------- sync

  private async refreshMarkets(): Promise<MarketMeta[]> {
    const markets = discoverMarkets(await this.client.activeSymbols());
    const available = new Set(markets.map((m) => m.symbol));
    for (const m of markets) {
      const st = this.states.get(m.symbol);
      if (st) st.meta = m;
      else {
        this.addMarket(m);
        if (this.client.connected && this.backfillStarted) void this.sync(m.symbol, this.generation);
      }
    }
    for (const st of this.states.values()) if (!available.has(st.meta.symbol)) st.meta = { ...st.meta, isOpen: false, isSuspended: true };
    return markets;
  }

  private addMarket(m: MarketMeta): void {
    const engine = new SymbolEngine({ symbol: m.symbol, kind: m.kind }, this.settings.active);
    const trade = this.restored.get(m.symbol) ?? null;
    const lt = this.lastTimes.get(m.symbol);
    if (lt) {
      engine.lastSignal = { at: lt.issued_at, entry: lt.plan.entry, atr: lt.plan.atr, entryTf: lt.entry_tf, barTime: lt.bar_time };
      engine.cooldownFrom = Math.max(lt.issued_at, lt.closed_at ?? 0);
    }
    engine.openTrade = trade !== null;
    this.states.set(m.symbol, {
      meta: m, engine, ready: false, syncing: false, buffer: [], lastWall: 0, delay: null, spreadRel: null, trade, previews: [], gaps: [], gapStats: null,
      lastSpike: null, nearAt: 0, wire: [], chunk: null, writes: Promise.resolve(),
    });
  }

  private async syncAll(): Promise<void> {
    const gen = ++this.generation;
    for (const st of this.states.values()) {
      st.syncing = true;
      st.buffer = [];
    }
    try {
      const markets = await this.refreshMarkets();
      log.info({ markets: markets.map((m) => m.symbol) }, 'markets discovered');
      const queue = markets.map((m) => m.symbol);
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let s = queue.shift(); s; s = queue.shift()) await this.sync(s, gen);
        }),
      );
      if (gen !== this.generation) return;
      if (this.feedDownAlerted) void this.alerts.raise({ type: 'FEED_UP' });
      this.feedDownAlerted = false;
      this.downSince = null;
      this.emit('message', { type: 'resync', symbols: markets.map((m) => m.symbol) });
      this.broadcastStatus();
      if (!this.backfillStarted) {
        this.backfillStarted = true;
        void this.runBackfill();
      }
    } catch (e) {
      if (gen === this.generation && !this.stopping) {
        log.error({ err: errMsg(e) }, 'sync failed, retrying');
        await sleep(5000);
        if (gen === this.generation && this.client.connected) void this.syncAll();
      }
    }
  }

  /**
   * Loads or repairs one market. Live ticks are buffered meanwhile and applied afterwards, so
   * candles have no holes. No signal can be issued until this completes.
   */
  private async sync(symbol: string, gen: number): Promise<void> {
    const st = this.states.get(symbol);
    if (!st) return;
    st.syncing = true;
    st.buffer = [];
    for (let attempt = 0; gen === this.generation && !this.stopping; attempt++) {
      try {
        await this.client.subscribeTicks(symbol);
        // Ticks first, candles second: everything newer than these ticks is already in the buffer.
        const ticks = await this.client.latestTicks(symbol);
        const series = await Promise.all(TIMEFRAMES.map((tf) => this.client.candles(symbol, tf, SEED_CANDLES)));
        if (gen !== this.generation) return;
        const e = st.engine;
        e.reset();
        TIMEFRAMES.forEach((tf, i) => e.seedCandles(tf, series[i]!));
        const spikes = e.seedTicks(ticks);
        await this.catchUpTrade(st);
        await this.loadGaps(st, spikes);
        st.chunk = null;
        const buffered = st.buffer;
        st.buffer = [];
        for (const t of buffered) this.applyTick(st, t, true);
        st.syncing = false;
        st.ready = true;
        return;
      } catch (e) {
        if (gen !== this.generation) return;
        log.warn({ symbol, err: errMsg(e) }, 'market sync failed');
        await sleep(Math.min(30_000, 2000 * 2 ** attempt));
      }
    }
  }

  /** Replays the ticks an open signal missed while we were offline, so its outcome is still real. */
  private async catchUpTrade(st: SymbolState): Promise<void> {
    const tr = st.trade;
    if (!tr) return;
    const now = Math.floor(this.client.now());
    for (let from = tr.lastEpoch + 1; from <= now && tr.state.status === 'OPEN'; from += CHUNK_SEC) {
      const ticks = await this.client.ticks(st.meta.symbol, from, Math.min(now, from + CHUNK_SEC - 1));
      for (const t of ticks) {
        this.stepOpenTrade(st, t);
        if (!st.trade) return;
      }
    }
  }

  private async loadGaps(st: SymbolState, recent: readonly Spike[]): Promise<void> {
    const sym = st.meta.symbol;
    await saveSpikes(sym, recent).catch((e) => log.warn({ err: errMsg(e) }, 'could not store spikes'));
    const { rows } = await pool.query<{ epoch: number; size: number; multiple: number; gap: number | null }>(
      'SELECT epoch, size, multiple, gap FROM spikes WHERE symbol=$1 ORDER BY epoch DESC LIMIT 3000',
      [sym],
    );
    st.gaps = rows.map((r) => r.gap).filter((g): g is number => g !== null).reverse();
    st.gapStats = gapStats(st.gaps);
    const last = st.engine.detector.lastSpike ?? rows[0] ?? null;
    st.lastSpike = last ? { epoch: last.epoch, size: last.size, multiple: last.multiple } : null;
    // Deriv publishes one tick per second for these markets, so older gaps follow from the epoch.
    const det = st.engine.detector;
    if (det.ticksSinceSpike === null && last && this.backfillDone(sym)) det.ticksSinceSpike = Math.max(0, (st.engine.lastTick?.epoch ?? last.epoch) - last.epoch);
  }

  private readonly backfilled = new Set<string>();
  private backfillDone(symbol: string): boolean {
    return this.backfilled.has(symbol);
  }

  /** Scans the last days of real ticks for spikes, to give honest historical spacing statistics. */
  private async runBackfill(): Promise<void> {
    if (config.BACKFILL_DAYS <= 0) return;
    const symbols = [...this.states.keys()];
    const to = Math.floor(this.client.now()) - 1;
    const from = chunkStart(to - Math.round(config.BACKFILL_DAYS * 86400));
    const per = Math.floor((to - from) / CHUNK_SEC) + 1;
    this.backfill = { done: 0, total: per * symbols.length };
    for (const symbol of symbols) {
      const st = this.states.get(symbol)!;
      for (let attempt = 0; attempt < 5 && !this.stopping; attempt++) {
        const base = symbols.indexOf(symbol) * per;
        try {
          const det = new SpikeDetector(st.engine.dir, this.settings.active.spike);
          const found: Spike[] = [];
          await this.history.load(symbol, from, to, (ticks, i) => {
            for (const t of ticks) {
              const s = det.push(t.epoch, t.quote);
              if (s) found.push(s);
            }
            this.backfill!.done = base + i + 1;
          }, () => this.stopping, 'background');
          if (this.stopping) return;
          await saveSpikes(symbol, found);
          this.backfilled.add(symbol);
          await this.loadGaps(st, []);
          break;
        } catch (e) {
          log.warn({ symbol, err: errMsg(e) }, 'backfill failed, retrying');
          await sleep(10_000);
        }
      }
    }
    log.info('spike history backfill finished');
    this.backfill = null;
  }

  // ---------------------------------------------------------------- ticks

  private onTick(symbol: string, t: Tick): void {
    const st = this.states.get(symbol);
    if (!st) return;
    this.tickCount++;
    st.lastWall = Date.now();
    const delay = Math.max(0, this.client.now() - t.epoch);
    st.delay = st.delay === null ? delay : st.delay * 0.9 + delay * 0.1;
    if (t.bid !== undefined && t.ask !== undefined && t.ask >= t.bid) {
      const rel = (t.ask - t.bid) / t.quote;
      st.spreadRel = st.spreadRel === null ? rel : st.spreadRel * 0.98 + rel * 0.02;
      st.engine.opts.spreadRel = st.spreadRel;
    }
    if (st.syncing || !st.ready) {
      if (st.buffer.length < 5000) st.buffer.push(t);
      return;
    }
    const last = st.engine.lastTick;
    if (last && t.epoch - last.epoch > 5) {
      // Ticks were lost while the socket stayed open: rebuild from history instead of guessing.
      log.warn({ symbol, gap: t.epoch - last.epoch }, 'hole in tick stream, resyncing market');
      void this.sync(symbol, this.generation);
      return;
    }
    this.applyTick(st, t, delay > config.MAX_TICK_DELAY_SEC);
  }

  /** `suppress` marks ticks that are not live (catch-up or delayed); they never yield signals. */
  private applyTick(st: SymbolState, t: Tick, suppress: boolean): void {
    if (st.engine.lastTick && t.epoch <= st.engine.lastTick.epoch) return;
    this.stepOpenTrade(st, t);
    const e = st.engine;
    e.external = this.hostGates(st, suppress);
    const step = e.onTick(t);
    this.recordChunk(st, t);
    const q = e.quote(t);
    st.wire.push([t.epoch, t.quote, q.bid, q.ask]);
    if (step.spike) this.onSpike(st, step.spike);
    if (step.closed.length && st.trade) this.checkInvalidation(st, t, step.closed);
    if (step.signal) this.onSignal(st, step.signal, t);
  }

  private hostGates(st: SymbolState, suppress = false): Gate[] {
    const g: Gate[] = [];
    const add = (key: Gate['key']) => g.push({ key, params: {} });
    if (suppress || this.isStale(st)) add('data_stale');
    if (!st.meta.isOpen || st.meta.isSuspended) add('market_closed');
    if (!this.dbOk || this.pendingWrites > 50) add('storage_down');
    const mon = this.settings.alerts.monitoredSymbols;
    if (mon && !mon.includes(st.meta.symbol)) add('not_monitored');
    return g;
  }

  private isStale(st: SymbolState): boolean {
    return (
      !this.client.connected || !st.ready || st.syncing ||
      Date.now() - st.lastWall > config.STALE_AFTER_SEC * 1000 ||
      (st.delay !== null && st.delay > config.MAX_TICK_DELAY_SEC)
    );
  }

  /** Live ticks are written to the same cache that backtests read. */
  private recordChunk(st: SymbolState, t: Tick): void {
    const start = chunkStart(t.epoch);
    const c = st.chunk;
    if (!c || c.start !== start) {
      if (c?.complete && c.ticks.length > CHUNK_SEC * 0.99) void this.history.save(st.meta.symbol, c.start, c.ticks).catch(() => {});
      st.chunk = { start, ticks: [], complete: t.epoch === start };
    } else if (c.ticks.length && t.epoch - c.ticks[c.ticks.length - 1]!.epoch > 1) c.complete = false;
    if (st.chunk!.complete) st.chunk!.ticks.push({ epoch: t.epoch, quote: t.quote });
  }

  private onSpike(st: SymbolState, s: Spike): void {
    st.lastSpike = { epoch: s.epoch, size: s.size, multiple: s.multiple };
    if (s.gap !== null) {
      st.gaps.push(s.gap);
      if (st.gaps.length > 3000) st.gaps.shift();
      st.gapStats = gapStats(st.gaps);
    }
    this.enqueue(st, () => saveSpikes(st.meta.symbol, [s]));
  }

  // ---------------------------------------------------------------- signals

  private onSignal(st: SymbolState, sig: EngineSignal, t: Tick): void {
    const q = st.engine.quote(t);
    const id = randomUUID();
    const state = openTrade(sig.plan, rulesFrom(this.settings.active), { epoch: t.epoch, bid: q.bid, ask: q.ask });
    const exitOnStructure = this.settings.active.exits.exitOnOppositeStructure;
    const meta = st.meta;
    const dto: SignalDto = {
      id, symbol: meta.symbol, name: meta.name, kind: meta.kind, side: dirSide(sig.dir), decimals: meta.decimals, entryTf: sig.entryTf, barTime: sig.barTime,
      issuedAt: sig.plan.issuedAt, score: sig.score, level: sig.level, htfBias: sig.htfBias, plan: sig.plan, rules: state.rules, components: sig.components,
      exitOnStructure, mode: sig.mode, strategyHash: sig.strategyHash, status: 'OPEN', fill: state.fill, stop: state.stop, tpHit: 0, remaining: 1, realizedR: 0,
      currentR: 0, mfe: 0, mae: 0, closedAt: null, exitPrice: null, closeReason: null, events: [{ type: 'OPENED', at: t.epoch, price: state.fill, r: 0 }],
    };
    st.trade = { dto, state, lastEpoch: t.epoch, snapshotAt: Date.now() };
    st.engine.openTrade = true;
    // Stored first, announced second: nothing is ever shown that is not on the record.
    this.enqueue(st, async () => {
      if (!(await insertSignal(id, meta, sig, state, exitOnStructure))) {
        log.warn({ symbol: meta.symbol }, 'signal rejected by the database as a duplicate');
        if (st.trade?.dto.id === id) {
          st.trade = null;
          st.engine.openTrade = false;
        }
        return;
      }
      log.info({ symbol: meta.symbol, side: dto.side, tf: dto.entryTf, score: dto.score }, 'signal issued');
      this.emit('message', { type: 'signal', signal: this.withLive(st, dto), event: 'OPENED' });
      void this.alerts.raise({ type: 'SIGNAL', signal: dto, at: dto.issuedAt, price: dto.fill });
    });
  }

  private stepOpenTrade(st: SymbolState, t: Tick): void {
    const tr = st.trade;
    if (!tr || t.epoch <= tr.lastEpoch) return;
    const q = st.engine.quote(t);
    tr.lastEpoch = t.epoch;
    const events = stepTrade(tr.state, { epoch: t.epoch, bid: q.bid, ask: q.ask });
    if (events.length) this.onTradeEvents(st, tr, events);
    else if (Date.now() - tr.snapshotAt > 20_000) this.persistTrade(st, tr, []);
  }

  private checkInvalidation(st: SymbolState, t: Tick, closed: readonly Timeframe[]): void {
    const tr = st.trade;
    if (!tr || !tr.dto.exitOnStructure || tr.state.tpHit > 0 || !closed.includes(tr.dto.entryTf)) return;
    if (!st.engine.structureAgainst(tr.dto.entryTf, tr.state.openedAt)) return;
    const q = st.engine.quote(t);
    this.onTradeEvents(st, tr, invalidateTrade(tr.state, { epoch: t.epoch, bid: q.bid, ask: q.ask }));
  }

  private onTradeEvents(st: SymbolState, tr: OpenTrade, events: TradeEvent[]): void {
    tr.dto.events.push(...events.map((e) => ({ type: e.type, at: e.epoch, price: e.price, r: e.r })));
    const closed = tr.state.status === 'CLOSED';
    this.syncDto(tr);
    if (closed) {
      st.trade = null;
      st.engine.openTrade = false;
      st.engine.cooldownFrom = tr.state.closedAt ?? st.engine.cooldownFrom;
      this.restored.delete(st.meta.symbol);
      log.info({ symbol: st.meta.symbol, reason: tr.state.closeReason, r: Number(tr.state.realizedR.toFixed(3)) }, 'signal closed');
    }
    const dto = structuredClone(tr.dto);
    this.persistTrade(st, tr, events, () => {
      for (const e of events) {
        this.emit('message', { type: 'signal', signal: dto, event: e.type });
        void this.alerts.raise({ type: e.type as Exclude<TradeEvent['type'], 'OPENED'>, signal: dto, at: e.epoch, price: e.price, r: dto.currentR });
      }
    });
  }

  private syncDto(tr: OpenTrade): void {
    const { state: s, dto: d } = tr;
    Object.assign(d, {
      status: s.status, stop: s.stop, tpHit: s.tpHit, remaining: s.remaining, realizedR: s.realizedR, currentR: s.currentR, mfe: s.mfe, mae: s.mae,
      closedAt: s.closedAt, exitPrice: s.exitPrice, closeReason: s.closeReason,
    });
  }

  private withLive(st: SymbolState, dto: SignalDto): SignalDto {
    if (st.trade?.dto.id === dto.id) this.syncDto(st.trade);
    return dto;
  }

  private persistTrade(st: SymbolState, tr: OpenTrade, events: TradeEvent[], after?: () => void): void {
    tr.snapshotAt = Date.now();
    const snap = structuredClone(tr.state);
    const { lastEpoch } = tr;
    const id = tr.dto.id;
    this.enqueue(st, async () => {
      await updateSignal(id, snap, events, lastEpoch);
      after?.();
    });
  }

  /** Ordered, retrying write queue. Rows refused by the database's own rules are not retried. */
  private enqueue(st: SymbolState, job: () => Promise<unknown>): void {
    this.pendingWrites++;
    st.writes = st.writes.then(async () => {
      for (let i = 0; ; i++) {
        try {
          await job();
          break;
        } catch (e) {
          const code = (e as { code?: string }).code ?? '';
          if (/^(P0001|23|22)/.test(code)) {
            log.error({ err: errMsg(e) }, 'write refused by the database');
            break;
          }
          if (this.stopping && i > 2) break;
          log.error({ err: errMsg(e), attempt: i }, 'database write failed, retrying');
          this.dbOk = false;
          await sleep(Math.min(15_000, 500 * 2 ** i));
        }
      }
      this.pendingWrites--;
    });
  }

  // ---------------------------------------------------------------- publishing

  private refreshPreviews(all: boolean): void {
    const list = [...this.states.values()];
    if (!list.length) return;
    // Two markets per half second: the whole board refreshes every ~3 s at negligible CPU cost.
    const n = all ? list.length : 2;
    for (let i = 0; i < n; i++) {
      const st = list[this.previewCursor++ % list.length]!;
      if (!st.ready || st.syncing) continue;
      st.engine.external = this.hostGates(st);
      st.previews = st.engine.preview();
      this.checkNear(st);
    }
  }

  private bestPreview(st: SymbolState): Evaluation | null {
    return st.previews.reduce<Evaluation | null>((a, b) => (!a || b.score > a.score ? b : a), null);
  }

  private checkNear(st: SymbolState): void {
    const p = this.bestPreview(st);
    const min = this.settings.active.scoring.minScore;
    if (!p || p.gates.length || p.score < min - this.settings.alerts.nearMargin) return;
    const now = nowSec();
    if (now - st.nearAt < NEAR_REPEAT_SEC) return;
    st.nearAt = now;
    void this.alerts.raise({ type: 'NEAR', symbol: st.meta.symbol, name: st.meta.name, side: dirSide(st.engine.dir), score: p.score, price: st.engine.lastTick?.quote ?? null, decimals: st.meta.decimals });
  }

  private flushTicks(): void {
    const ticks: Record<string, WireTick[]> = {};
    let any = false;
    for (const st of this.states.values()) {
      if (!st.wire.length) continue;
      ticks[st.meta.symbol] = st.wire;
      st.wire = [];
      any = true;
    }
    if (any) this.emit('message', { type: 'ticks', ticks });
  }

  private second(): void {
    this.tps = this.tps * 0.7 + this.tickCount * 0.3;
    this.tickCount = 0;
    if (this.downSince && !this.feedDownAlerted && Date.now() - this.downSince > 15_000) {
      this.feedDownAlerted = true;
      void this.alerts.raise({ type: 'FEED_DOWN' });
    }
    for (const st of this.states.values()) {
      // One market went quiet while the connection is fine: resubscribe and repair it.
      if (this.client.connected && st.ready && !st.syncing && st.meta.isOpen && Date.now() - st.lastWall > 25_000) {
        log.warn({ symbol: st.meta.symbol }, 'market silent, resyncing');
        st.lastWall = Date.now();
        void this.sync(st.meta.symbol, this.generation);
      }
    }
    this.emit('message', { type: 'radar', rows: this.radar() });
    for (const st of this.states.values()) {
      const tr = st.trade;
      if (!tr) continue;
      this.syncDto(tr);
      this.emit('message', { type: 'signal', signal: tr.dto, event: 'UPDATE' });
    }
    this.broadcastStatus();
  }

  private broadcastStatus(): void {
    this.emit('message', { type: 'status', status: this.status() });
  }

  status(): FeedStatus {
    const list = [...this.states.values()];
    const stale = list.filter((s) => this.isStale(s)).map((s) => s.meta.symbol);
    const delays = list.map((s) => s.delay).filter((d): d is number => d !== null);
    const ready = list.some((s) => s.ready);
    return {
      state: !this.client.connected ? (ready ? 'offline' : 'connecting') : !ready || list.some((s) => s.syncing) ? 'connecting' : stale.length ? 'degraded' : 'live',
      latencyMs: this.client.latencyMs,
      tickDelayMs: delays.length ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 1000) : null,
      ticksPerSecond: Math.round(this.tps * 10) / 10,
      connectedSince: this.client.connectedSince ? Math.floor(this.client.connectedSince / 1000) : null,
      reconnects: this.client.reconnects,
      staleSymbols: stale,
      markets: list.length,
      serverTime: nowSec(),
      database: this.dbOk,
      backfill: this.backfill,
    };
  }

  radar(): RadarRow[] {
    return [...this.states.values()].map((st) => this.radarRow(st));
  }

  private radarRow(st: SymbolState): RadarRow {
    const e = st.engine;
    const t = e.lastTick;
    const stale = this.isStale(st);
    const p = this.bestPreview(st);
    const m1 = e.series.M1.closed;
    const hourAgo = m1.length >= 60 ? m1[m1.length - 60]!.open : null;
    const f1 = e.features('M1');
    const f5 = e.features('M5');
    const q = t ? e.quote(t) : null;
    const since = e.detector.ticksSinceSpike;
    const fast = f1?.rsiFast ?? NaN;
    const os = this.settings.active.thresholds.rsiOversold;
    const mon = this.settings.alerts.monitoredSymbols;
    const num = (x: number | undefined) => (x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);
    const byTf: Partial<Record<Timeframe, number>> = {};
    let bias = 0;
    let w = 0;
    for (const [tf, weight] of [['H1', 0.45], ['M30', 0.33], ['M15', 0.22]] as const) {
      const f = e.features(tf);
      if (!f) continue;
      bias += f.bias * weight;
      w += weight;
    }
    for (const tf of TIMEFRAMES) {
      const f = e.features(tf);
      if (f) byTf[tf] = Math.round(f.bias * 100) / 100;
    }
    return {
      ...st.meta,
      price: t?.quote ?? null,
      bid: q?.bid ?? null,
      ask: q?.ask ?? null,
      change1h: t && hourAgo ? ((t.quote - hourAgo) / hourAgo) * 100 : null,
      lastTickEpoch: t?.epoch ?? null,
      stale,
      monitored: !mon || mon.includes(st.meta.symbol),
      spike: {
        lastEpoch: st.lastSpike?.epoch ?? null,
        lastSize: st.lastSpike?.size ?? null,
        lastMultiple: st.lastSpike?.multiple ?? null,
        ticksSince: since ?? (st.ready ? e.detector.observed : null),
        ticksSinceIsMinimum: since === null,
        gaps: st.gapStats,
      },
      trend: { bias: w ? Math.round((bias / w) * 100) / 100 : 0, byTf },
      rsi: { tf: 'M1', fast: num(fast), slow: num(f1?.rsiSlow), state: fast <= os ? 'oversold' : fast >= 100 - os ? 'overbought' : 'neutral' },
      momentum: f5 && !Number.isNaN(f5.rsiSlow) ? Math.round((f5.rsiSlow - 50) * 2) : null,
      volatility: num(f1?.atrRatio),
      score: p?.score ?? null,
      level: p?.level ?? 'none',
      state: stale ? 'AVOID' : st.trade ? 'WAIT' : (p?.state ?? 'WAIT'),
      entryTf: p?.entryTf ?? null,
      gates: p?.gates ?? (stale ? [{ key: 'data_stale', params: {} }] : []),
      components: p?.components ?? [],
      minScore: this.settings.active.scoring.minScore,
      openSignalId: st.trade?.dto.id ?? null,
    };
  }

  openSignals(): SignalDto[] {
    const out: SignalDto[] = [];
    for (const st of this.states.values()) {
      if (!st.trade) continue;
      this.syncDto(st.trade);
      out.push(st.trade.dto);
    }
    return out;
  }

  meta(symbol: string): MarketMeta | null {
    return this.states.get(symbol)?.meta ?? null;
  }

  spreadRel(symbol: string): number | null {
    return this.states.get(symbol)?.spreadRel ?? null;
  }

  liveCandles(symbol: string, tf: Timeframe): Candle[] | null {
    const st = this.states.get(symbol);
    return st?.ready ? st.engine.series[tf].all() : null;
  }
}

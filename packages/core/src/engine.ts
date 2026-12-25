import { bucketStart, CandleSeries } from './candles.ts';
import { computeFeatures, computeTickFeatures, type TfFeatures, type TickFeatures } from './features.ts';
import { buildPlan, type TradePlan } from './risk.ts';
import {
  classify,
  radarState,
  scoreSetup,
  TF_STACK,
  type Component,
  type EntryTimeframe,
  type Gate,
  type RadarState,
  type Reason,
  type SignalLevel,
} from './scoring.ts';
import { SpikeDetector, type Spike } from './spikes.ts';
import { strategyHash, type StrategyConfig } from './strategy.ts';
import { kindDir, TIMEFRAMES, TF_SECONDS, type Candle, type Dir, type Kind, type Tick, type Timeframe } from './types.ts';

/** Closed candles used per timeframe. Identical live and in backtests, so results are comparable. */
export const FEATURE_WINDOW = 400;
const TICK_BUFFER = 700;

export interface Evaluation {
  entryTf: EntryTimeframe;
  /** Open time of the last candle taken into account. */
  barTime: number;
  /** Decision time. */
  at: number;
  /** True when only closed candles were used. Signals are only ever issued from these. */
  confirmed: boolean;
  score: number;
  level: SignalLevel;
  state: RadarState;
  htfBias: number;
  components: Component[];
  gates: Gate[];
  plan: TradePlan | null;
}

export interface EngineSignal {
  symbol: string;
  kind: Kind;
  dir: Dir;
  entryTf: EntryTimeframe;
  barTime: number;
  score: number;
  level: SignalLevel;
  htfBias: number;
  plan: TradePlan;
  components: Component[];
  reasons: Reason[];
  mode: StrategyConfig['mode'];
  strategyHash: string;
}

export interface EngineStep {
  closed: Timeframe[];
  spike: Spike | null;
  evaluations: Evaluation[];
  signal: EngineSignal | null;
}

export interface EngineOptions {
  symbol: string;
  kind: Kind;
  /** Relative spread used when ticks carry no bid/ask (historical data). */
  spreadRel?: number;
  /** A silence longer than this many seconds makes the data suspect and blocks signals. */
  maxGapSec?: number;
  /** Disable tick-based features when replaying candles instead of real ticks. */
  useTicks?: boolean;
}

const EMPTY: EngineStep = { closed: [], spike: null, evaluations: [], signal: null };

export class SymbolEngine {
  readonly series: Record<Timeframe, CandleSeries>;
  readonly dir: Dir;
  readonly opts: Required<EngineOptions>;
  detector: SpikeDetector;
  strategy: StrategyConfig;
  hash: string;
  lastTick: Tick | null = null;
  /** Set by the host while a paper trade is open on this market. */
  openTrade = false;
  /** Set by the host when the feed is stale or the market is closed. */
  external: Gate[] = [];
  lastSignal: { at: number; entry: number; atr: number; entryTf: EntryTimeframe; barTime: number } | null = null;
  cooldownFrom = 0;
  suspectUntil = 0;
  private feats: Partial<Record<Timeframe, TfFeatures | null>> = {};
  private prices: number[] = [];

  constructor(opts: EngineOptions, strategy: StrategyConfig) {
    this.opts = { spreadRel: 1e-5, maxGapSec: 10, useTicks: true, ...opts };
    this.dir = kindDir(opts.kind);
    this.strategy = strategy;
    this.hash = strategyHash(strategy);
    this.detector = new SpikeDetector(this.dir, strategy.spike);
    this.series = Object.fromEntries(TIMEFRAMES.map((t) => [t, new CandleSeries(t, 2000)])) as Record<Timeframe, CandleSeries>;
  }

  setStrategy(s: StrategyConfig): void {
    const spikeChanged = JSON.stringify(s.spike) !== JSON.stringify(this.strategy.spike);
    this.strategy = s;
    this.hash = strategyHash(s);
    if (spikeChanged) this.detector = new SpikeDetector(this.dir, s.spike);
    this.refreshAll();
  }

  /** Forgets market data (not cooldowns or open-trade flags) before a full reload. */
  reset(): void {
    this.lastTick = null;
    this.prices = [];
    this.detector = new SpikeDetector(this.dir, this.strategy.spike);
    this.suspectUntil = 0;
  }

  /** The newest candle supplied is treated as still forming, so later ticks complete it. */
  seedCandles(tf: Timeframe, candles: readonly Candle[], now: number = candles[candles.length - 1]?.time ?? 0): void {
    this.series[tf].seed(candles, now);
    this.refresh(tf);
  }

  /** Feeds historical ticks to the spike detector and tick buffer only (candles are seeded separately). */
  seedTicks(ticks: readonly Tick[]): Spike[] {
    const spikes: Spike[] = [];
    for (const t of ticks) {
      if (this.lastTick && t.epoch <= this.lastTick.epoch) continue;
      const s = this.trackTick(t);
      if (s) spikes.push(s);
      this.lastTick = t;
    }
    return spikes;
  }

  private trackTick(t: Tick): Spike | null {
    this.prices.push(t.quote);
    if (this.prices.length > TICK_BUFFER * 2) this.prices = this.prices.slice(-TICK_BUFFER);
    return this.opts.useTicks ? this.detector.push(t.epoch, t.quote) : null;
  }

  private refresh(tf: Timeframe): void {
    this.feats[tf] = computeFeatures(tf, this.series[tf].closed.slice(-FEATURE_WINDOW), this.strategy);
  }

  refreshAll(): void {
    for (const tf of TIMEFRAMES) this.refresh(tf);
  }

  features(tf: Timeframe): TfFeatures | null {
    return this.feats[tf] ?? null;
  }

  quote(t: Tick): { bid: number; ask: number } {
    if (t.bid !== undefined && t.ask !== undefined && t.ask >= t.bid) return { bid: t.bid, ask: t.ask };
    const half = (t.quote * this.opts.spreadRel) / 2;
    return { bid: t.quote - half, ask: t.quote + half };
  }

  tickFeatures(): TickFeatures | null {
    if (!this.opts.useTicks) return null;
    return computeTickFeatures(this.prices, this.dir, this.detector.normalTick, this.detector.ticksSinceSpike);
  }

  /**
   * Consumes one tick. When it opens a new candle, the candle that just closed is folded into the
   * indicators first and the decision is then taken at this tick's price: nothing later is visible.
   */
  onTick(t: Tick): EngineStep {
    const prev = this.lastTick;
    if (prev && t.epoch <= prev.epoch) return EMPTY;
    if (prev && t.epoch - prev.epoch > this.opts.maxGapSec) this.suspectUntil = t.epoch + 60;
    const closed: Timeframe[] = [];
    for (const tf of TIMEFRAMES) if (this.series[tf].push(t)) closed.push(tf);
    const spike = this.trackTick(t);
    this.lastTick = t;
    if (closed.length === 0) return spike ? { ...EMPTY, spike } : EMPTY;

    for (const tf of closed) this.refresh(tf);
    const evaluations: Evaluation[] = [];
    let signal: EngineSignal | null = null;
    const tickF = this.tickFeatures();
    for (const tf of this.strategy.entryTimeframes) {
      if (!closed.includes(tf)) continue;
      const ev = this.evaluate(tf, this.feats, t, tickF, true);
      if (!ev) continue;
      evaluations.push(ev);
      if (ev.state === 'READY' && ev.plan && (!signal || ev.score > signal.score)) signal = this.toSignal(ev, ev.plan);
    }
    if (signal) {
      this.lastSignal = { at: t.epoch, entry: signal.plan.entry, atr: signal.plan.atr, entryTf: signal.entryTf, barTime: signal.barTime };
      this.cooldownFrom = t.epoch;
    }
    return { closed, spike, evaluations, signal };
  }

  private toSignal(ev: Evaluation, plan: TradePlan): EngineSignal {
    return {
      symbol: this.opts.symbol,
      kind: this.opts.kind,
      dir: this.dir,
      entryTf: ev.entryTf,
      barTime: ev.barTime,
      score: ev.score,
      level: ev.level,
      htfBias: ev.htfBias,
      plan,
      components: ev.components,
      reasons: ev.components.flatMap((c) => c.reasons),
      mode: this.strategy.mode,
      strategyHash: this.hash,
    };
  }

  private evaluate(
    entryTf: EntryTimeframe,
    feats: Partial<Record<Timeframe, TfFeatures | null>>,
    t: Tick,
    tickF: TickFeatures | null,
    confirmed: boolean,
  ): Evaluation | null {
    const s = this.strategy;
    const f = s.filters;
    const E = feats[entryTf];
    const S = feats[TF_STACK[entryTf].setup];
    if (!E || !S) return null;
    const sc = scoreSetup({ dir: this.dir, entryTf, features: feats, ticks: tickF }, s);
    if (!sc) return null;
    const q = this.quote(t);
    const higher = [TF_STACK[entryTf].setup, ...TF_STACK[entryTf].trend].map((x) => feats[x]).filter((x): x is TfFeatures => !!x);
    const { plan, gates } = buildPlan({ dir: this.dir, entryTf, bid: q.bid, ask: q.ask, now: t.epoch, entryF: E, setupF: S, higher }, s);
    gates.push(...this.external);
    if (t.epoch < this.suspectUntil) gates.push({ key: 'data_stale', params: {} });
    const need = Math.min(s.indicators.ema4 + 20, FEATURE_WINDOW);
    if (E.bars < need || S.bars < need) gates.push({ key: 'insufficient_history', params: { bars: Math.min(E.bars, S.bars), need } });
    if (f.blockCounterTrend && sc.htfBias < f.counterTrendLimit)
      gates.push({ key: 'counter_trend', params: { bias: sc.htfBias, limit: f.counterTrendLimit } });
    const since = this.detector.ticksSinceSpike;
    if (this.opts.useTicks && since !== null && since < f.minTicksAfterSpike)
      gates.push({ key: 'recent_spike', params: { ticks: since, min: f.minTicksAfterSpike } });
    if (this.openTrade) gates.push({ key: 'open_trade', params: {} });
    const cool = this.cooldownFrom + f.cooldownMinutes * 60 - t.epoch;
    if (this.cooldownFrom > 0 && cool > 0) gates.push({ key: 'cooldown', params: { minutes: Math.ceil(cool / 60) } });
    const ls = this.lastSignal;
    if (
      ls &&
      plan &&
      ((ls.entryTf === entryTf && ls.barTime === E.time) ||
        (t.epoch - ls.at < Math.max(f.cooldownMinutes * 60 * 2, TF_SECONDS[entryTf] * 6) &&
          Math.abs(plan.entry - ls.entry) < f.duplicateAtr * ls.atr))
    )
      gates.push({ key: 'duplicate', params: {} });
    return {
      entryTf,
      barTime: E.time,
      at: t.epoch,
      confirmed,
      score: sc.score,
      level: classify(sc.score, s),
      state: radarState(sc.score, gates, s),
      htfBias: sc.htfBias,
      components: sc.components,
      gates,
      plan,
    };
  }

  /**
   * Live preview including the forming candles, for display only. Its values can still change
   * before the candle closes, which is why it never produces a signal.
   */
  preview(): Evaluation[] {
    const t = this.lastTick;
    if (!t) return [];
    const feats: Partial<Record<Timeframe, TfFeatures | null>> = {};
    for (const tf of TIMEFRAMES) feats[tf] = computeFeatures(tf, this.series[tf].all().slice(-FEATURE_WINDOW), this.strategy);
    const tickF = this.tickFeatures();
    return this.strategy.entryTimeframes
      .map((tf) => this.evaluate(tf, feats, t, tickF, false))
      .filter((e): e is Evaluation => e !== null);
  }

  /** Evaluation on closed candles at the current tick, without side effects. */
  snapshot(): Evaluation[] {
    const t = this.lastTick;
    if (!t) return [];
    const tickF = this.tickFeatures();
    return this.strategy.entryTimeframes
      .map((tf) => this.evaluate(tf, this.feats, t, tickF, true))
      .filter((e): e is Evaluation => e !== null);
  }

  /** True when the entry timeframe has just broken structure against an open trade. */
  structureAgainst(entryTf: EntryTimeframe, openedAt: number): boolean {
    const f = this.feats[entryTf];
    if (!f) return false;
    const ev = f.structure.events[f.structure.events.length - 1];
    return !!ev && ev.dir !== this.dir && ev.index === f.bars - 1 && ev.time >= bucketStart(openedAt, entryTf);
  }
}

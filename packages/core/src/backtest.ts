import { aggregate } from './candles.ts';
import { SymbolEngine, type EngineSignal } from './engine.ts';
import type { EntryTimeframe } from './scoring.ts';
import { gapStats, memorylessTest, type GapStats, type MemorylessTest } from './spikes.ts';
import {
  baselineTest,
  calibrate,
  computeMetrics,
  equityCurve,
  type BaselineTest,
  type Calibration,
  type ClosedTrade,
  type EquityPoint,
  type Metrics,
} from './stats.ts';
import type { StrategyConfig } from './strategy.ts';
import { invalidateTrade, openTrade, rulesFrom, stepTrade, type CloseReason, type TradeState } from './trade.ts';
import { TIMEFRAMES, type Candle, type Kind, type Tick } from './types.ts';

export interface BacktestCosts {
  /** Full spread relative to price. */
  spreadRel: number;
  /** Slippage per market fill, as a fraction of the spread. */
  slippageSpreads: number;
  /** Ticks between the decision and the fill. */
  latencyTicks: number;
}

export interface BacktestInput {
  symbol: string;
  kind: Kind;
  strategy: StrategyConfig;
  costs: BacktestCosts;
  /** Share of the period used as in-sample; the rest is held out. */
  inSampleShare: number;
  /** M1 candles that precede `from`, used only to warm up the indicators. */
  warmup: readonly Candle[];
  from: number;
  to: number;
  data: { mode: 'ticks'; epochs: ArrayLike<number>; prices: ArrayLike<number> } | { mode: 'candles'; candles: readonly Candle[] };
  onProgress?: (share: number) => void;
}

export interface BacktestTrade extends ClosedTrade {
  side: 'BUY' | 'SELL';
  entry: number;
  sl: number;
  tp: [number, number, number];
  exit: number;
  tpHit: number;
  reason: CloseReason;
  mfe: number;
  mae: number;
  sample: 'in' | 'out' | 'crossing';
}

export interface BacktestResult {
  symbol: string;
  mode: 'ticks' | 'candles';
  from: number;
  to: number;
  splitAt: number;
  points: number;
  evaluations: number;
  /** How many closed-candle evaluations landed in each 10-point score band. */
  scoreHistogram: number[];
  all: Metrics;
  inSample: Metrics;
  outOfSample: Metrics;
  /** Signals skipped because price had already run past the chase limit at fill time. */
  missed: number;
  /** Trades straddling the split; excluded from both samples to avoid leakage. */
  crossing: number;
  trades: BacktestTrade[];
  equity: EquityPoint[];
  baseline: { all: BaselineTest | null; outOfSample: BaselineTest | null };
  /** Outcome by score band, measured on clock-based entries, so it is independent of thresholds. */
  calibration: Calibration;
  spikes: { count: number; gaps: GapStats | null; memoryless: MemorylessTest | null };
}

interface Live {
  st: TradeState;
  score: number;
  entryTf: EntryTimeframe;
}

/** Event-driven replay. Each tick is shown to the same engine and trade logic that run live. */
export function runBacktest(x: BacktestInput): BacktestResult {
  const s = x.strategy;
  const useTicks = x.data.mode === 'ticks';
  const engine = new SymbolEngine(
    { symbol: x.symbol, kind: x.kind, spreadRel: x.costs.spreadRel, useTicks, maxGapSec: useTicks ? 10 : 180 },
    s,
  );
  const warm = x.warmup.filter((c) => c.time < x.from);
  for (const tf of TIMEFRAMES) engine.seedCandles(tf, aggregate(warm, tf), x.from);

  const splitAt = Math.floor(x.from + (x.to - x.from) * x.inSampleShare);
  const pending: { sig: EngineSignal; wait: number }[] = [];
  let open: Live | null = null;
  const closed: BacktestTrade[] = [];
  const pool: Live[] = [];
  const poolDone: { score: number; r: number; openedAt: number; closedAt: number }[] = [];
  const hist = new Array<number>(10).fill(0);
  let evaluations = 0;
  let evalCount = 0;
  const gaps: number[] = [];
  let spikeCount = 0;
  let missed = 0;

  // One clock-based baseline entry every ~`stride` evaluations, about 1500 in total at most.
  const minutes = (x.to - x.from) / 60;
  const perMinute = s.entryTimeframes.reduce((a, t) => a + (t === 'M1' ? 1 : t === 'M5' ? 0.2 : 1 / 15), 0);
  const stride = Math.max(3, Math.round((minutes * perMinute) / 1500));

  const finish = (l: Live) => {
    const t = l.st;
    closed.push({
      symbol: x.symbol,
      entryTf: l.entryTf,
      mode: s.mode,
      score: l.score,
      openedAt: t.openedAt,
      closedAt: t.closedAt!,
      r: t.realizedR,
      side: t.plan.dir === 1 ? 'BUY' : 'SELL',
      entry: t.fill,
      sl: t.plan.sl,
      tp: t.plan.tp,
      exit: t.exitPrice!,
      tpHit: t.tpHit,
      reason: t.closeReason!,
      mfe: t.mfe,
      mae: t.mae,
      sample: t.closedAt! <= splitAt ? 'in' : t.openedAt >= splitAt ? 'out' : 'crossing',
    });
  };

  const feed = (tick: Tick) => {
    const q = engine.quote(tick);
    const qt = { epoch: tick.epoch, bid: q.bid, ask: q.ask };
    const rules = rulesFrom(s, { slippage: (q.ask - q.bid) * x.costs.slippageSpreads });

    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i]!;
      if (--p.wait > 0) continue;
      pending.splice(i, 1);
      // Same rule shown on the signal card: do not chase once price has run past the limit.
      const fillPx = p.sig.dir === 1 ? qt.ask : qt.bid;
      if (p.sig.dir * (fillPx - p.sig.plan.chaseLimit) > 0) {
        missed++;
        continue;
      }
      open = { st: openTrade(p.sig.plan, rules, qt), score: p.sig.score, entryTf: p.sig.entryTf };
    }
    if (open) {
      stepTrade(open.st, qt);
      if (open.st.status === 'CLOSED') {
        finish(open);
        open = null;
        engine.cooldownFrom = tick.epoch;
      }
    }
    for (let i = pool.length - 1; i >= 0; i--) {
      const l = pool[i]!;
      stepTrade(l.st, qt);
      if (l.st.status === 'CLOSED') {
        poolDone.push({ score: l.score, r: l.st.realizedR, openedAt: l.st.openedAt, closedAt: l.st.closedAt! });
        pool.splice(i, 1);
      }
    }

    engine.openTrade = open !== null || pending.length > 0;
    const step = engine.onTick(tick);
    if (step.spike) {
      spikeCount++;
      if (step.spike.gap !== null) gaps.push(step.spike.gap);
    }
    if (step.closed.length === 0) return;

    if (s.exits.exitOnOppositeStructure) {
      if (open && open.st.tpHit === 0 && step.closed.includes(open.entryTf) && engine.structureAgainst(open.entryTf, open.st.openedAt)) {
        invalidateTrade(open.st, qt);
        finish(open);
        open = null;
        engine.cooldownFrom = tick.epoch;
      }
      for (let i = pool.length - 1; i >= 0; i--) {
        const l = pool[i]!;
        if (l.st.tpHit === 0 && step.closed.includes(l.entryTf) && engine.structureAgainst(l.entryTf, l.st.openedAt)) {
          invalidateTrade(l.st, qt);
          poolDone.push({ score: l.score, r: l.st.realizedR, openedAt: l.st.openedAt, closedAt: l.st.closedAt! });
          pool.splice(i, 1);
        }
      }
    }

    for (const ev of step.evaluations) {
      evaluations++;
      hist[Math.min(9, Math.floor(ev.score / 10))]!++;
      if (evalCount++ % stride === 0 && ev.plan && !ev.gates.some((g) => g.key === 'data_stale' || g.key === 'insufficient_history'))
        pool.push({ st: openTrade(ev.plan, rules, qt), score: ev.score, entryTf: ev.entryTf });
    }
    if (step.signal) {
      const sig = step.signal;
      if (x.costs.latencyTicks <= 0) open = { st: openTrade(sig.plan, rules, qt), score: sig.score, entryTf: sig.entryTf };
      else pending.push({ sig, wait: x.costs.latencyTicks });
    }
  };

  let points = 0;
  let lastTick: Tick | null = null;
  if (x.data.mode === 'ticks') {
    const { epochs, prices } = x.data;
    const n = epochs.length;
    const every = Math.max(1, Math.floor(n / 100));
    for (let i = 0; i < n; i++) {
      lastTick = { epoch: epochs[i]!, quote: prices[i]! };
      feed(lastTick);
      if (i % every === 0) x.onProgress?.(i / n);
    }
    points = n;
  } else {
    // Without ticks the path inside a candle is unknown. Assume the worst for the trade:
    // the adverse extreme always comes before the favourable one.
    const boom = x.kind === 'BOOM';
    const cs = x.data.candles;
    const every = Math.max(1, Math.floor(cs.length / 100));
    cs.forEach((c, i) => {
      const path = [c.open, boom ? c.low : c.high, boom ? c.high : c.low, c.close];
      path.forEach((quote, k) => {
        lastTick = { epoch: c.time + [0, 20, 40, 59][k]!, quote };
        feed(lastTick);
      });
      if (i % every === 0) x.onProgress?.(i / cs.length);
    });
    points = cs.length;
  }
  // `open` is only assigned inside the closure, which control-flow analysis cannot see.
  const last = open as Live | null;
  if (last && lastTick) {
    const q = engine.quote(lastTick);
    stepTrade(last.st, { epoch: Math.max((lastTick as Tick).epoch, last.st.plan.expiresAt), bid: q.bid, ask: q.ask });
    if (last.st.status === 'CLOSED') {
      last.st.closedAt = (lastTick as Tick).epoch;
      finish(last);
    }
  }
  x.onProgress?.(1);

  const inS = closed.filter((t) => t.sample === 'in');
  const outS = closed.filter((t) => t.sample === 'out');
  const poolOut = poolDone.filter((p) => p.openedAt >= splitAt).map((p) => p.r);
  return {
    symbol: x.symbol,
    mode: x.data.mode,
    from: x.from,
    to: x.to,
    splitAt,
    points,
    evaluations,
    scoreHistogram: hist,
    all: computeMetrics(closed),
    inSample: computeMetrics(inS),
    outOfSample: computeMetrics(outS),
    crossing: closed.length - inS.length - outS.length,
    missed,
    trades: closed,
    equity: equityCurve(closed),
    baseline: {
      all: baselineTest(closed.map((t) => t.r), poolDone.map((p) => p.r)),
      outOfSample: baselineTest(outS.map((t) => t.r), poolOut),
    },
    calibration: calibrate(poolDone),
    spikes: { count: spikeCount, gaps: gapStats(gaps), memoryless: memorylessTest(gaps) },
  };
}

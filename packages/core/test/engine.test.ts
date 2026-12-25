import { describe, expect, it } from 'vitest';
import { aggregate, clonePreset, runBacktest, SymbolEngine, ticksToCandles, TIMEFRAMES, type EngineSignal, type Tick } from '../src/index.ts';
import { realTicks } from './helpers.ts';

const all = realTicks();
const WARM = 30 * 3600;
const split = all[0]!.epoch + WARM;
const warmTicks = all.filter((t) => t.epoch < split);
const live = all.filter((t) => t.epoch >= split);
const m1 = ticksToCandles(warmTicks, 'M1');

/** Permissive settings so that six hours of data contain signals. H1/M30 need fewer bars here. */
function strat() {
  const s = clonePreset('aggressive');
  s.scoring.minScore = 60;
  s.scoring.levels.medium = 60;
  s.scoring.watchScore = 40;
  s.indicators.ema4 = 60;
  return s;
}
function build(s = strat()) {
  const e = new SymbolEngine({ symbol: 'BOOM500', kind: 'BOOM' }, s);
  for (const tf of TIMEFRAMES) e.seedCandles(tf, aggregate(m1, tf), split);
  e.seedTicks(warmTicks.slice(-2000));
  return e;
}
const run = (e: SymbolEngine, ticks: Tick[]) => {
  const out: EngineSignal[] = [];
  for (const t of ticks) {
    const s = e.onTick(t).signal;
    if (s) out.push(s);
  }
  return out;
};

describe('engine on real ticks', () => {
  const signals = run(build(), live);

  it('issues signals with coherent levels', () => {
    expect(signals.length).toBeGreaterThan(0);
    for (const s of signals) {
      expect(s.dir).toBe(1);
      expect(s.plan.sl).toBeLessThan(s.plan.entry);
      expect(s.plan.tp[0]).toBeGreaterThan(s.plan.entry);
      expect(s.plan.tp[1]).toBeGreaterThan(s.plan.tp[0]);
      expect(s.plan.tp[2]).toBeGreaterThan(s.plan.tp[1]);
      expect(s.score).toBeGreaterThanOrEqual(60);
      expect(s.barTime).toBeLessThan(s.plan.issuedAt);
    }
  });

  it('has no look-ahead: signals up to T do not depend on ticks after T', () => {
    const cut = live[Math.floor(live.length / 2)]!.epoch;
    const partial = run(build(), live.filter((t) => t.epoch <= cut));
    expect(partial).toEqual(signals.filter((s) => s.plan.issuedAt <= cut));
    // Same past, wildly different future.
    const tampered = live.map((t) => (t.epoch <= cut ? t : { ...t, quote: t.quote * 1.5 }));
    expect(run(build(), tampered).filter((s) => s.plan.issuedAt <= cut)).toEqual(partial);
  });

  it('zone hunting: every signal is inside its zone, with the stop behind it', () => {
    const s = clonePreset('hunter');
    s.scoring = { ...s.scoring, minScore: 20, watchScore: 10, levels: { ...s.scoring.levels, medium: 20 } };
    s.filters = { ...s.filters, cooldownMinutes: 0, minTicksAfterSpike: 0 };
    s.indicators.ema4 = 60;
    const hits = run(build(s), live);
    expect(hits.length).toBeGreaterThan(0);
    for (const { plan: p } of hits) {
      expect(p.zone).toBeDefined();
      expect(p.entry).toBeGreaterThanOrEqual(p.zone!.low);
      expect(p.entry).toBeLessThanOrEqual(p.zone!.high);
      expect(p.sl).toBeLessThan(p.zone!.low);
      expect(['M15', 'M30', 'H1']).toContain(p.zone!.tf);
    }
  });

  it('respects the cooldown and never repeats a candle', () => {
    for (let i = 1; i < signals.length; i++)
      expect(signals[i]!.plan.issuedAt - signals[i - 1]!.plan.issuedAt).toBeGreaterThanOrEqual(5 * 60);
    expect(new Set(signals.map((s) => `${s.entryTf}:${s.barTime}`)).size).toBe(signals.length);
  });

  it('is silent while the feed is stale, the market is closed or a trade is open', () => {
    for (const set of [
      (e: SymbolEngine) => (e.external = [{ key: 'data_stale', params: {} }]),
      (e: SymbolEngine) => (e.external = [{ key: 'market_closed', params: {} }]),
      (e: SymbolEngine) => (e.openTrade = true),
    ]) {
      const e = build();
      set(e);
      expect(run(e, live)).toEqual([]);
    }
  });

  it('blocks signals after a hole in the tick stream', () => {
    const at = signals[0]!.plan.issuedAt;
    const e = build();
    const got = run(e, live.filter((t) => t.epoch <= at && (t.epoch < at - 20 || t.epoch === at)));
    expect(got.some((s) => s.plan.issuedAt === at)).toBe(false);
  });

  it('preview never mutates state or emits signals', () => {
    const e = build();
    const out: EngineSignal[] = [];
    live.forEach((t, i) => {
      const s = e.onTick(t).signal;
      if (s) out.push(s);
      if (i % 500 === 0) for (const p of e.preview()) expect(p.confirmed).toBe(false);
    });
    expect(out).toEqual(signals);
  });
});

describe('backtest', () => {
  const input = (mode: 'ticks' | 'candles') => ({
    symbol: 'BOOM500', kind: 'BOOM' as const, strategy: strat(), inSampleShare: 0.6, warmup: m1, from: split, to: live.at(-1)!.epoch,
    costs: { spreadRel: 1e-5, slippageSpreads: 0.2, latencyTicks: 1 },
    data: mode === 'ticks'
      ? { mode, epochs: live.map((t) => t.epoch), prices: live.map((t) => t.quote) }
      : { mode, candles: ticksToCandles(live, 'M1') },
  });
  const r = runBacktest(input('ticks'));

  it('is deterministic, consistent and separates the samples', () => {
    expect(runBacktest(input('ticks'))).toEqual(r);
    expect(r.trades.length).toBeGreaterThan(0);
    expect(r.inSample.trades + r.outOfSample.trades + r.crossing).toBe(r.all.trades);
    expect(r.equity.at(-1)!.r).toBeCloseTo(r.all.totalR, 9);
    for (const t of r.trades) {
      expect(t.closedAt).toBeGreaterThanOrEqual(t.openedAt);
      if (t.sample === 'in') expect(t.closedAt).toBeLessThanOrEqual(r.splitAt);
      if (t.sample === 'out') expect(t.openedAt).toBeGreaterThanOrEqual(r.splitAt);
    }
  });
  it('costs only ever hurt', () => {
    const free = runBacktest({ ...input('ticks'), costs: { spreadRel: 0, slippageSpreads: 0, latencyTicks: 1 } });
    expect(free.baseline.all!.baselineAvgR).toBeGreaterThan(r.baseline.all!.baselineAvgR);
  });
  it('falls back to candles when ticks are not available', () => {
    const c = runBacktest(input('candles'));
    expect(c.mode).toBe('candles');
    expect(c.evaluations).toBeGreaterThan(0);
    expect(c.spikes.count).toBe(0);
  });
});

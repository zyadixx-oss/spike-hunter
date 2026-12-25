import { describe, expect, it } from 'vitest';
import { calibrate, computeMetrics, equityCurve, mulberry32, openTrade, periodKey, PRESETS, rulesFrom, stepTrade, strategyHash, strategySchema, wilson, type TradePlan } from '../src/index.ts';

const plan = (dir: 1 | -1): TradePlan => ({
  dir, entryTf: 'M1', entry: 100, sl: 100 - dir * 10, tp: [100 + dir * 10, 100 + dir * 20, 100 + dir * 30], rr: [1, 2, 3], risk: 10,
  spread: 0, atr: 4, slBasis: 'atr', tpSnapped: [false, false, false], issuedAt: 0, validUntil: 300, expiresAt: 3600, chaseLimit: 100 + dir * 5,
});
const rules = rulesFrom({ ...PRESETS.balanced, exits: { ...PRESETS.balanced.exits, partials: [50, 30, 20] } });
const q = (epoch: number, p: number, spread = 0) => ({ epoch, bid: p - spread / 2, ask: p + spread / 2 });

describe('trade lifecycle', () => {
  for (const dir of [1, -1] as const) {
    const at = (r: number) => 100 + dir * 10 * r;
    it(`walks TP1 -> TP2 -> TP3 (dir ${dir})`, () => {
      const s = openTrade(plan(dir), rules, q(0, 100));
      expect(stepTrade(s, q(1, at(1))).map((e) => e.type)).toEqual(['TP1']);
      expect(s.stop).toBe(100);
      expect(stepTrade(s, q(2, at(2.1))).map((e) => e.type)).toEqual(['TP2']);
      expect(stepTrade(s, q(3, at(3))).map((e) => e.type)).toEqual(['TP3']);
      expect(s.realizedR).toBeCloseTo(0.5 * 1 + 0.3 * 2 + 0.2 * 3);
    });
    it(`a spike can jump every target in one tick; fill model decides the price (dir ${dir})`, () => {
      const a = openTrade(plan(dir), rules, q(0, 100));
      expect(stepTrade(a, q(1, at(6))).map((e) => e.type)).toEqual(['TP1', 'TP2', 'TP3']);
      expect(a.realizedR).toBeCloseTo(1.7);
      const b = openTrade(plan(dir), { ...rules, tpFill: 'market' }, q(0, 100));
      stepTrade(b, q(1, at(6)));
      expect(b.realizedR).toBeCloseTo(6);
    });
    it(`a gap through the stop loses more than 1R (dir ${dir})`, () => {
      const s = openTrade(plan(dir), rules, q(0, 100));
      stepTrade(s, q(1, at(-1.5)));
      expect(s.closeReason).toBe('SL');
      expect(s.realizedR).toBeCloseTo(-1.5);
    });
  }
  it('moves to breakeven after TP1, then closes there', () => {
    const s = openTrade(plan(1), rules, q(0, 100));
    stepTrade(s, q(1, 111));
    expect(stepTrade(s, q(2, 100))[0]!.type).toBe('BREAKEVEN');
    expect(s.realizedR).toBeCloseTo(0.5);
  });
  it('pays the spread and slippage', () => {
    const s = openTrade(plan(1), { ...rules, slippage: 0.1 }, q(0, 100, 0.2));
    expect(s.fill).toBeCloseTo(100.2);
    stepTrade(s, q(1, 90, 0.2));
    expect(s.realizedR).toBeCloseTo((89.9 - 0.1 - 100.2) / 10);
  });
  it('expires at market and is immutable afterwards', () => {
    const s = openTrade(plan(1), rules, q(0, 100));
    expect(stepTrade(s, q(3600, 103))[0]!.type).toBe('EXPIRED');
    const frozen = JSON.stringify(s);
    expect(stepTrade(s, q(3601, 200))).toEqual([]);
    expect(JSON.stringify(s)).toBe(frozen);
  });
});

describe('strategy config', () => {
  it('presets are valid and hash to distinct stable values', () => {
    for (const p of Object.values(PRESETS)) expect(strategySchema.safeParse(p).success).toBe(true);
    expect(new Set(Object.values(PRESETS).map(strategyHash)).size).toBe(Object.keys(PRESETS).length);
    const reordered = Object.fromEntries(Object.entries(PRESETS.balanced).reverse()) as typeof PRESETS.balanced;
    expect(strategyHash(reordered)).toBe(strategyHash(PRESETS.balanced));
  });
  it('rejects inconsistent settings', () => {
    const b = PRESETS.balanced;
    expect(strategySchema.safeParse({ ...b, exits: { ...b.exits, partials: [50, 50, 50] } }).success).toBe(false);
    expect(strategySchema.safeParse({ ...b, exits: { ...b.exits, tpR: [2, 1, 3] } }).success).toBe(false);
    expect(strategySchema.safeParse({ ...b, scoring: { ...b.scoring, watchScore: 99 } }).success).toBe(false);
  });
});

describe('statistics', () => {
  const t = (r: number, i: number) => ({ symbol: 'X', entryTf: 'M1', score: 75, openedAt: i * 10, closedAt: i * 10 + 5, r });
  it('metrics', () => {
    const m = computeMetrics([1, -1, -1, 2, 0].map(t));
    expect(m).toMatchObject({ trades: 5, wins: 2, losses: 2, breakeven: 1, totalR: 1, profitFactor: 1.5, maxDrawdownR: 2, longestLosingStreak: 2 });
    expect(m.winRate).toBeCloseTo(0.4);
    expect(computeMetrics([]).winRate).toBeNull();
    expect(computeMetrics([1].map(t)).profitFactor).toBeNull();
    expect(equityCurve([1, -1, 2].map(t)).map((e) => e.r)).toEqual([1, 0, 2]);
  });
  it('wilson interval', () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.404, 2);
    expect(hi).toBeCloseTo(0.596, 2);
  });
  it('period keys use UTC and Monday weeks', () => {
    const e = Date.UTC(2026, 11, 25, 12) / 1000; // Friday
    expect([periodKey(e, 'day'), periodKey(e, 'week'), periodKey(e, 'month')]).toEqual(['2026-12-25', '2026-12-21', '2026-12']);
  });
  it('calibration is only "proven" for a real relation on a large sample', () => {
    const r = mulberry32(9);
    const noise = Array.from({ length: 1000 }, () => ({ score: 100 * r(), r: r() < 0.4 ? 1 : -1 }));
    const real = Array.from({ length: 1000 }, () => {
      const score = 100 * r();
      return { score, r: r() < 0.2 + 0.005 * score ? 1 : -1 };
    });
    expect(calibrate(noise).proven).toBe(false);
    expect(calibrate(real).proven).toBe(true);
    expect(calibrate(real.slice(0, 50)).proven).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  aggregate, analyzeStructure, CandleSeries, chiSquareSf, discoverMarkets, findLevels, findPatterns, findPivots, findZones,
  memorylessTest, mulberry32, SpikeDetector, ticksToCandles, type Candle,
} from '../src/index.ts';
import { realTicks } from './helpers.ts';

const mk = (o: number, h: number, l: number, c: number, i: number): Candle => ({ time: i * 60, open: o, high: h, low: l, close: c });

describe('market discovery', () => {
  it('keeps only the supported Boom/Crash sizes and tolerates the N suffix', () => {
    const raw = (code: string, name: string, pip = 0.001) => ({ underlying_symbol: code, underlying_symbol_name: name, pip_size: pip, exchange_is_open: 1, is_trading_suspended: 0 });
    const m = discoverMarkets([
      raw('BOOM50', 'Boom 50 Index'), raw('BOOM300N', 'Boom 300 Index'), raw('CRASH150N', 'Crash 150 Index', 0.00001),
      raw('R_50', 'Volatility 50 Index'), raw('BOOM1000', 'Boom 1000 Index'),
    ]);
    expect(m.map((x) => x.symbol)).toEqual(['BOOM1000', 'BOOM300N', 'CRASH150N']);
    expect(m[2]!.decimals).toBe(5);
  });
});

describe('candles', () => {
  it('aggregating M1 equals building the timeframe from ticks', () => {
    const t = realTicks().slice(0, 40000);
    expect(aggregate(ticksToCandles(t, 'M1'), 'M15')).toEqual(ticksToCandles(t, 'M15'));
  });
  it('never exposes the forming candle as closed and ignores stale ticks', () => {
    const s = new CandleSeries('M1');
    s.push({ epoch: 0, quote: 1 });
    s.push({ epoch: 59, quote: 2 });
    expect(s.closed).toHaveLength(0);
    expect(s.push({ epoch: 60, quote: 3 })).toMatchObject({ open: 1, close: 2 });
    s.push({ epoch: 30, quote: 99 });
    expect(s.closed[0]!.high).toBe(2);
    expect(s.forming!.high).toBe(3);
  });
});

describe('spike detector', () => {
  it('finds spikes at roughly the nominal rate on real BOOM500 ticks', () => {
    const d = new SpikeDetector(1);
    const t = realTicks();
    let n = 0;
    for (const x of t) if (d.push(x.epoch, x.quote)) n++;
    const every = t.length / n;
    expect(every).toBeGreaterThan(380);
    expect(every).toBeLessThan(660);
  });
  it('is insensitive to the exact threshold on real data', () => {
    const run = (sizeMultiple: number) => {
      const d = new SpikeDetector(1, { window: 600, zThreshold: 8, sizeMultiple });
      return realTicks().filter((x) => d.push(x.epoch, x.quote)).length;
    };
    expect(Math.abs(run(5) - run(20)) / run(10)).toBeLessThan(0.06);
  });
  it('reports the gap in ticks and ignores adverse jumps', () => {
    const d = new SpikeDetector(1);
    let p = 1000;
    const r = mulberry32(1);
    const step = (jump = 0) => d.push(0, (p += jump || -(0.005 + 0.01 * r())));
    for (let i = 0; i < 200; i++) step();
    expect(step(-10)).toBeNull();
    expect(step(10)).not.toBeNull();
    for (let i = 0; i < 49; i++) expect(step()).toBeNull();
    expect(step(10)!.gap).toBe(50);
  });
});

describe('memoryless test', () => {
  const geometric = (n: number, p: number) => {
    const r = mulberry32(42);
    return Array.from({ length: n }, () => Math.ceil(Math.log(1 - r()) / Math.log(1 - p)));
  };
  it('chi-square tail', () => {
    expect(chiSquareSf(3.841, 1)).toBeCloseTo(0.05, 3);
    expect(chiSquareSf(18.307, 10)).toBeCloseTo(0.05, 3);
  });
  it('accepts a constant-rate process and rejects a clock-like one', () => {
    expect(memorylessTest(geometric(2000, 1 / 500))!.consistentWithMemoryless).toBe(true);
    const r = mulberry32(3);
    expect(memorylessTest(Array.from({ length: 2000 }, () => 400 + Math.floor(200 * r())))!.consistentWithMemoryless).toBe(false);
  });
});

describe('structure', () => {
  const path = (v: number[]) => v.map((x, i) => mk(i ? v[i - 1]! : x, Math.max(x, i ? v[i - 1]! : x), Math.min(x, i ? v[i - 1]! : x), x, i));
  it('flags BOS with the trend and CHoCH against it, only after swings are confirmed', () => {
    const c = path([10, 12, 14, 12, 10, 12, 15, 17, 15, 13, 15, 19, 21, 18, 15, 12, 9]);
    const st = analyzeStructure(c, findPivots(c, 2, 2), 2);
    expect(st.events.map((e) => `${e.type}${e.dir}`)).toEqual(['BOS1', 'BOS1', 'CHOCH-1']);
    expect(st.trend).toBe(-1);
  });
  it('a pivot is invisible until its right-hand candles exist', () => {
    const c = path([1, 2, 5, 2, 1]);
    expect(findPivots(c.slice(0, 4), 2, 2)).toHaveLength(0);
    expect(findPivots(c, 2, 2)[0]).toMatchObject({ type: 'H', price: 5 });
  });
  it('clusters touches into levels and builds a demand zone before an impulse', () => {
    const lv = findLevels([1, 2, 3].map((i) => ({ index: i, time: i, price: 100 + i * 0.01, type: 'L' as const })), 101, 0.1);
    expect(lv).toHaveLength(1);
    expect(lv[0]).toMatchObject({ touches: 3, type: 'support' });
    const c = [mk(10, 10.2, 9.8, 10, 0), mk(10, 10.1, 9.5, 9.6, 1), mk(9.6, 13, 9.6, 12.8, 2), mk(12.8, 13, 12.4, 12.6, 3)];
    expect(findZones(c, [1, 1, 1, 1])).toEqual([{ type: 'demand', low: 9.5, high: 10, time: 60, tests: 0 }]);
  });
  it('detects mirrored engulfing candles', () => {
    const c = [mk(10, 10, 9, 9.2, 0), mk(9.2, 9.3, 8.8, 9, 1), mk(9, 9.1, 8.6, 8.7, 2), mk(8.6, 9.6, 8.5, 9.5, 3)];
    expect(findPatterns(c, 1).some((p) => p.name === 'engulfing' && p.dir === 1)).toBe(true);
    const inv = c.map((x) => mk(-x.open, -x.low, -x.high, -x.close, x.time / 60));
    expect(findPatterns(inv, 1).some((p) => p.name === 'engulfing' && p.dir === -1)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { adx, atr, bollinger, cci, ema, macd, median, rsi, sma, stochRsi, ticksToCandles } from '../src/index.ts';
import { realTicks } from './helpers.ts';

// Classic 14-period RSI worksheet (StockCharts), expected values from the published table.
const RSI_CLOSE = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439];

describe('indicators', () => {
  it('sma / ema', () => {
    expect(sma([1, 2, 3, 4, 5], 3).slice(2)).toEqual([2, 3, 4]);
    const e = ema([1, 2, 3, 4, 5], 3);
    expect(e[1]).toBeNaN();
    expect(e.slice(2)).toEqual([2, 3, 4]);
  });

  it('rsi matches the published worksheet', () => {
    const r = rsi(RSI_CLOSE, 14);
    expect(r[13]).toBeNaN();
    [70.53, 66.32, 66.55, 69.41, 66.36, 57.97].forEach((x, i) => expect(r[14 + i]).toBeCloseTo(x, 1));
  });

  it('rsi edge cases', () => {
    expect(rsi([1, 2, 3, 4, 5], 3).at(-1)).toBe(100);
    expect(rsi([5, 4, 3, 2, 1], 3).at(-1)).toBe(0);
    expect(rsi([1, 1, 1, 1, 1], 3).at(-1)).toBe(50);
  });

  it('bollinger uses the population standard deviation', () => {
    const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect(b.mid[7]).toBe(5);
    expect(b.upper[7]).toBeCloseTo(9);
    expect(b.lower[7]).toBeCloseTo(1);
  });

  it('atr, adx and cci on a steady trend', () => {
    const c = Array.from({ length: 60 }, (_, i) => ({ time: i * 60, open: i, high: i + 1.5, low: i - 0.5, close: i + 1 }));
    expect(atr(c, 14).at(-1)).toBeCloseTo(2);
    const d = adx(c, 14);
    expect(d.adx.at(-1)).toBeCloseTo(100);
    expect(d.plusDI.at(-1)!).toBeGreaterThan(d.minusDI.at(-1)!);
    expect(cci(c, 20).at(-1)!).toBeGreaterThan(100);
  });

  it('macd histogram = line - signal, stochRsi stays within 0..100', () => {
    const close = ticksToCandles(realTicks().slice(0, 40000), 'M1').map((c) => c.close);
    const m = macd(close, 12, 26, 9);
    expect(m.hist.at(-1)).toBeCloseTo(m.line.at(-1)! - m.signal.at(-1)!, 10);
    for (const v of stochRsi(close, 14, 14, 3, 3).k) if (!Number.isNaN(v)) expect(v >= -1e-9 && v <= 100 + 1e-9).toBe(true);
  });

  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('no indicator changes its past when new candles arrive', () => {
    const c = ticksToCandles(realTicks().slice(0, 30000), 'M1');
    const cut = c.slice(0, 300);
    const close = c.map((x) => x.close);
    const cl = cut.map((x) => x.close);
    const pairs: [number[], number[]][] = [
      [rsi(close, 14), rsi(cl, 14)],
      [ema(close, 50), ema(cl, 50)],
      [atr(c, 14), atr(cut, 14)],
      [adx(c, 14).adx, adx(cut, 14).adx],
      [cci(c, 20), cci(cut, 20)],
      [macd(close, 12, 26, 9).hist, macd(cl, 12, 26, 9).hist],
      [bollinger(close, 20, 2).upper, bollinger(cl, 20, 2).upper],
      [stochRsi(close, 14, 14, 3, 3).d, stochRsi(cl, 14, 14, 3, 3).d],
    ];
    for (const [full, part] of pairs) expect(full.slice(0, 300)).toEqual(part);
  });
});

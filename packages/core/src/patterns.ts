import type { Candle, Dir } from './types.ts';

export type PatternName = 'engulfing' | 'pin_bar' | 'star' | 'inside_break' | 'doji_reversal' | 'three_bar_reversal';

export interface PatternHit {
  name: PatternName;
  dir: Dir;
  /** Index of the completing candle. */
  index: number;
  /** 0..1 */
  strength: number;
}

const body = (c: Candle) => Math.abs(c.close - c.open);
const range = (c: Candle) => c.high - c.low;

/** Reversal patterns completing on the last `lookback` candles, for either direction. */
export function findPatterns(c: readonly Candle[], lookback = 3): PatternHit[] {
  const out: PatternHit[] = [];
  for (let i = Math.max(3, c.length - lookback); i < c.length; i++) {
    for (const dir of [1, -1] as const) {
      const x = c[i]!;
      const p = c[i - 1]!;
      const q = c[i - 2]!;
      const sgn = (k: Candle) => dir * (k.close - k.open);
      const r = range(x);
      if (r <= 0) continue;
      if (sgn(x) > 0 && sgn(p) < 0 && body(x) > body(p) * 1.1 && dir * (x.close - p.open) >= 0)
        out.push({ name: 'engulfing', dir, index: i, strength: 0.9 });
      const tail = dir === 1 ? Math.min(x.open, x.close) - x.low : x.high - Math.max(x.open, x.close);
      const nose = dir === 1 ? x.high - Math.max(x.open, x.close) : Math.min(x.open, x.close) - x.low;
      if (tail >= 0.6 * r && nose <= 0.25 * r && body(x) > 0)
        out.push({ name: 'pin_bar', dir, index: i, strength: 0.8 });
      if (sgn(q) < 0 && body(p) < 0.35 * body(q) && sgn(x) > 0 && dir * (x.close - (q.open + q.close) / 2) > 0)
        out.push({ name: 'star', dir, index: i, strength: 1 });
      if (p.high <= q.high && p.low >= q.low && sgn(q) < 0 && (dir === 1 ? x.close > q.high : x.close < q.low))
        out.push({ name: 'inside_break', dir, index: i, strength: 0.7 });
      if (body(p) <= 0.1 * range(p) && range(p) > 0 && sgn(q) < 0 && sgn(x) > 0)
        out.push({ name: 'doji_reversal', dir, index: i, strength: 0.6 });
      const z = c[i - 3]!;
      if (sgn(z) < 0 && sgn(q) < 0 && sgn(p) < 0 && sgn(x) > 0 && dir * (x.close - q.open) > 0)
        out.push({ name: 'three_bar_reversal', dir, index: i, strength: 0.7 });
    }
  }
  return out;
}

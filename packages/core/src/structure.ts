import type { Candle, Dir } from './types.ts';

export interface Pivot {
  index: number;
  time: number;
  price: number;
  type: 'H' | 'L';
}

/**
 * Fractal swing points. A pivot at index i needs `right` later candles, so on a closed-candle
 * series the newest possible pivot is at length-1-right: it is only reported once confirmed.
 */
export function findPivots(c: readonly Candle[], left: number, right: number): Pivot[] {
  const out: Pivot[] = [];
  for (let i = left; i < c.length - right; i++) {
    let hi = true;
    let lo = true;
    const h = c[i]!.high;
    const l = c[i]!.low;
    for (let j = i - left; j <= i + right && (hi || lo); j++) {
      if (j === i) continue;
      // Ties are resolved in favour of the earlier candle.
      if (j < i ? c[j]!.high >= h : c[j]!.high > h) hi = false;
      if (j < i ? c[j]!.low <= l : c[j]!.low < l) lo = false;
    }
    if (hi) out.push({ index: i, time: c[i]!.time, price: h, type: 'H' });
    if (lo) out.push({ index: i, time: c[i]!.time, price: l, type: 'L' });
  }
  return out;
}

export interface StructureEvent {
  type: 'BOS' | 'CHOCH';
  dir: Dir;
  index: number;
  time: number;
  level: number;
}

export interface StructureState {
  /** Current structural trend: +1 bullish, -1 bearish, 0 undefined. */
  trend: Dir | 0;
  events: StructureEvent[];
  lastSwingHigh: Pivot | null;
  lastSwingLow: Pivot | null;
}

/**
 * Walks the candles once. When a close breaks the last confirmed swing in the direction of the
 * trend it is a Break of Structure; against the trend it is a Change of Character.
 */
export function analyzeStructure(c: readonly Candle[], pivots: readonly Pivot[], right: number): StructureState {
  let trend: Dir | 0 = 0;
  let high: Pivot | null = null;
  let low: Pivot | null = null;
  let highBroken = false;
  let lowBroken = false;
  const events: StructureEvent[] = [];
  let p = 0;
  for (let i = 0; i < c.length; i++) {
    while (p < pivots.length && pivots[p]!.index + right <= i) {
      const pv = pivots[p++]!;
      if (pv.type === 'H') {
        high = pv;
        highBroken = false;
      } else {
        low = pv;
        lowBroken = false;
      }
    }
    const close = c[i]!.close;
    if (high && !highBroken && close > high.price) {
      events.push({ type: trend === -1 ? 'CHOCH' : 'BOS', dir: 1, index: i, time: c[i]!.time, level: high.price });
      trend = 1;
      highBroken = true;
    }
    if (low && !lowBroken && close < low.price) {
      events.push({ type: trend === 1 ? 'CHOCH' : 'BOS', dir: -1, index: i, time: c[i]!.time, level: low.price });
      trend = -1;
      lowBroken = true;
    }
  }
  return { trend, events: events.slice(-12), lastSwingHigh: high, lastSwingLow: low };
}

export interface Level {
  price: number;
  touches: number;
  type: 'support' | 'resistance';
  lastTime: number;
}

/** Clusters swing points that lie within `tol` of each other into support/resistance levels. */
export function findLevels(pivots: readonly Pivot[], price: number, tol: number, max = 8): Level[] {
  if (!(tol > 0)) return [];
  const sorted = [...pivots].sort((a, b) => a.price - b.price);
  const clusters: { sum: number; n: number; lastTime: number }[] = [];
  for (const p of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && p.price - last.sum / last.n <= tol) {
      last.sum += p.price;
      last.n++;
      last.lastTime = Math.max(last.lastTime, p.time);
    } else {
      clusters.push({ sum: p.price, n: 1, lastTime: p.time });
    }
  }
  return clusters
    .map((k): Level => {
      const lv = k.sum / k.n;
      return { price: lv, touches: k.n, type: lv <= price ? 'support' : 'resistance', lastTime: k.lastTime };
    })
    .filter((l) => l.touches >= 2)
    .sort((a, b) => b.touches - a.touches || Math.abs(a.price - price) - Math.abs(b.price - price))
    .slice(0, max)
    .sort((a, b) => a.price - b.price);
}

export interface Zone {
  type: 'demand' | 'supply';
  low: number;
  high: number;
  time: number;
  /** Number of times price came back into the zone since it formed. */
  tests: number;
}

/**
 * Supply/demand zones: the last opposite candle before an impulsive candle (body >= `impulse` ATR).
 * A zone dies once a later candle closes through it.
 */
export function findZones(c: readonly Candle[], atr: readonly number[], impulse = 1.5, max = 6): Zone[] {
  const out: Zone[] = [];
  for (let i = 1; i < c.length; i++) {
    const a = atr[i - 1]!;
    if (!(a > 0)) continue;
    const body = c[i]!.close - c[i]!.open;
    if (Math.abs(body) < impulse * a) continue;
    const up = body > 0;
    let b = i - 1;
    while (b > Math.max(0, i - 4) && (up ? c[b]!.close > c[b]!.open : c[b]!.close < c[b]!.open)) b--;
    const base = c[b]!;
    const z: Zone = up
      ? { type: 'demand', low: base.low, high: Math.max(base.open, base.close), time: base.time, tests: 0 }
      : { type: 'supply', low: Math.min(base.open, base.close), high: base.high, time: base.time, tests: 0 };
    let alive = true;
    let inside = true;
    for (let j = i + 1; j < c.length; j++) {
      const x = c[j]!;
      if (up ? x.close < z.low : x.close > z.high) {
        alive = false;
        break;
      }
      const touch = up ? x.low <= z.high : x.high >= z.low;
      if (touch && !inside) z.tests++;
      inside = touch;
    }
    if (alive && !out.some((o) => o.type === z.type && o.time === z.time)) out.push(z);
  }
  return out.slice(-max);
}

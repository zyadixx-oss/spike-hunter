import type { Candle } from './types.ts';

/**
 * Indicator library. Every function returns an array aligned with its input; values that are not
 * yet defined are NaN. Output at index i only ever depends on inputs 0..i (no look-ahead).
 */

const nan = (n: number): number[] => new Array<number>(n).fill(NaN);

export function sma(v: readonly number[], p: number): number[] {
  const out = nan(v.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!;
    if (Number.isNaN(x)) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += x;
    count++;
    if (count > p) {
      sum -= v[i - p]!;
      count = p;
    }
    if (count === p) out[i] = sum / p;
  }
  return out;
}

/** EMA seeded with the SMA of the first `p` defined values. */
export function ema(v: readonly number[], p: number): number[] {
  const out = nan(v.length);
  const k = 2 / (p + 1);
  let prev = NaN;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!;
    if (Number.isNaN(x)) continue;
    if (Number.isNaN(prev)) {
      sum += x;
      if (++count === p) prev = out[i] = sum / p;
    } else {
      prev = out[i] = x * k + prev * (1 - k);
    }
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(close: readonly number[], p: number): number[] {
  const out = nan(close.length);
  if (close.length <= p) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= p; i++) {
    const d = close[i]! - close[i - 1]!;
    if (d > 0) g += d;
    else l -= d;
  }
  g /= p;
  l /= p;
  const val = () => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[p] = val();
  for (let i = p + 1; i < close.length; i++) {
    const d = close[i]! - close[i - 1]!;
    g = (g * (p - 1) + (d > 0 ? d : 0)) / p;
    l = (l * (p - 1) + (d < 0 ? -d : 0)) / p;
    out[i] = val();
  }
  return out;
}

export function macd(close: readonly number[], fast: number, slow: number, signal: number) {
  const f = ema(close, fast);
  const s = ema(close, slow);
  const line = close.map((_, i) => f[i]! - s[i]!);
  const sig = ema(line, signal);
  const hist = line.map((x, i) => x - sig[i]!);
  return { line, signal: sig, hist };
}

export function bollinger(close: readonly number[], p: number, mult: number) {
  const mid = sma(close, p);
  const upper = nan(close.length);
  const lower = nan(close.length);
  for (let i = p - 1; i < close.length; i++) {
    const m = mid[i]!;
    if (Number.isNaN(m)) continue;
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += (close[j]! - m) ** 2;
    const sd = Math.sqrt(s / p);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

/** Stochastic RSI, scaled 0..100. */
export function stochRsi(close: readonly number[], rsiP: number, stochP: number, kP: number, dP: number) {
  const r = rsi(close, rsiP);
  const raw = nan(close.length);
  for (let i = rsiP + stochP - 1; i < close.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - stochP + 1; j <= i; j++) {
      const x = r[j]!;
      if (x > hi) hi = x;
      if (x < lo) lo = x;
    }
    raw[i] = hi === lo ? 50 : ((r[i]! - lo) / (hi - lo)) * 100;
  }
  const k = sma(raw, kP);
  const d = sma(k, dP);
  return { k, d };
}

export function trueRange(c: readonly Candle[]): number[] {
  return c.map((x, i) => {
    if (i === 0) return x.high - x.low;
    const pc = c[i - 1]!.close;
    return Math.max(x.high - x.low, Math.abs(x.high - pc), Math.abs(x.low - pc));
  });
}

/** Wilder's ATR. */
export function atr(c: readonly Candle[], p: number): number[] {
  const out = nan(c.length);
  if (c.length <= p) return out;
  const tr = trueRange(c);
  let a = 0;
  for (let i = 1; i <= p; i++) a += tr[i]!;
  a /= p;
  out[p] = a;
  for (let i = p + 1; i < c.length; i++) out[i] = a = (a * (p - 1) + tr[i]!) / p;
  return out;
}

/** Wilder's ADX with +DI / -DI. */
export function adx(c: readonly Candle[], p: number) {
  const n = c.length;
  const plus = nan(n);
  const minus = nan(n);
  const out = nan(n);
  if (n <= p) return { adx: out, plusDI: plus, minusDI: minus };
  const tr = trueRange(c);
  let sTR = 0;
  let sP = 0;
  let sM = 0;
  let dxSum = 0;
  let dxCount = 0;
  let prev = NaN;
  for (let i = 1; i < n; i++) {
    const up = c[i]!.high - c[i - 1]!.high;
    const dn = c[i - 1]!.low - c[i]!.low;
    const pdm = up > dn && up > 0 ? up : 0;
    const mdm = dn > up && dn > 0 ? dn : 0;
    if (i <= p) {
      sTR += tr[i]!;
      sP += pdm;
      sM += mdm;
      if (i < p) continue;
    } else {
      sTR = sTR - sTR / p + tr[i]!;
      sP = sP - sP / p + pdm;
      sM = sM - sM / p + mdm;
    }
    const pd = sTR === 0 ? 0 : (100 * sP) / sTR;
    const md = sTR === 0 ? 0 : (100 * sM) / sTR;
    plus[i] = pd;
    minus[i] = md;
    const dx = pd + md === 0 ? 0 : (100 * Math.abs(pd - md)) / (pd + md);
    if (Number.isNaN(prev)) {
      dxSum += dx;
      if (++dxCount === p) prev = out[i] = dxSum / p;
    } else {
      prev = out[i] = (prev * (p - 1) + dx) / p;
    }
  }
  return { adx: out, plusDI: plus, minusDI: minus };
}

export function cci(c: readonly Candle[], p: number): number[] {
  const out = nan(c.length);
  const tp = c.map((x) => (x.high + x.low + x.close) / 3);
  const m = sma(tp, p);
  for (let i = p - 1; i < c.length; i++) {
    let dev = 0;
    for (let j = i - p + 1; j <= i; j++) dev += Math.abs(tp[j]! - m[i]!);
    dev /= p;
    out[i] = dev === 0 ? 0 : (tp[i]! - m[i]!) / (0.015 * dev);
  }
  return out;
}

export function median(v: readonly number[]): number {
  if (v.length === 0) return NaN;
  const s = Float64Array.from(v).sort(); // typed arrays sort numerically and much faster
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export const clamp = (x: number, lo = 0, hi = 1): number => (x < lo ? lo : x > hi ? hi : x);
/** Linear ramp: 0 at `from`, 1 at `to` (works in both directions). */
export const ramp = (x: number, from: number, to: number): number =>
  Number.isNaN(x) ? 0 : clamp((x - from) / (to - from));

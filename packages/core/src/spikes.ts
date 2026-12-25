import { median } from './indicators.ts';
import type { Candle, Dir } from './types.ts';

export interface SpikeParams {
  /** Trailing window (ticks) used to estimate the "normal" tick size. */
  window: number;
  /** A tick is a spike when its move in the spike direction is at least k robust deviations... */
  zThreshold: number;
  /** ...and at least this multiple of the median absolute tick move. */
  sizeMultiple: number;
}

export const DEFAULT_SPIKE_PARAMS: SpikeParams = { window: 600, zThreshold: 8, sizeMultiple: 10 };

export interface Spike {
  epoch: number;
  /** Price before and after the jump. */
  from: number;
  to: number;
  /** Relative move, always positive. */
  size: number;
  /** Robust z-score of the move. */
  z: number;
  /** Move divided by the median absolute tick move. */
  multiple: number;
  /** Ticks since the previous spike (null when unknown). */
  gap: number | null;
}

/**
 * Online spike detector.
 *
 * For tick return r_t (signed so that the spike direction is positive) a spike is flagged when
 *   z = (r_t - median(r)) / (1.4826 * MAD(r)) >= zThreshold   and
 *   |r_t| >= sizeMultiple * median(|r|)
 * where the medians come from the *preceding* `window` ticks only. The estimates are robust, so
 * past spikes inside the window do not inflate the threshold.
 */
export class SpikeDetector {
  private readonly buf: Float64Array;
  private readonly scratch: Float64Array;
  private n = 0;
  private i = 0;
  private sinceRefresh = 1e9;
  private med = NaN;
  private mad = NaN;
  private absMed = NaN;
  private last = NaN;
  private seen = 0;
  ticksSinceSpike: number | null = null;
  lastSpike: Spike | null = null;
  readonly dir: Dir;
  readonly params: SpikeParams;

  constructor(dir: Dir, params: SpikeParams = DEFAULT_SPIKE_PARAMS) {
    this.dir = dir;
    this.params = params;
    this.buf = new Float64Array(params.window);
    this.scratch = new Float64Array(params.window);
  }

  get ready(): boolean {
    return this.n >= Math.min(60, this.params.window);
  }

  /** Number of ticks observed so far. */
  get observed(): number {
    return this.seen;
  }

  /** Median absolute tick move (relative), i.e. the "normal" tick size. */
  get normalTick(): number {
    return this.absMed;
  }

  private refresh(): void {
    const n = this.n;
    const mid = (a: Float64Array) => (n % 2 ? a[n >> 1]! : (a[(n >> 1) - 1]! + a[n >> 1]!) / 2);
    const v = this.scratch.subarray(0, n);
    v.set(this.buf.subarray(0, n));
    this.med = mid(v.sort());
    for (let i = 0; i < n; i++) v[i] = Math.abs(this.buf[i]! - this.med);
    this.mad = mid(v.sort());
    for (let i = 0; i < n; i++) v[i] = Math.abs(this.buf[i]!);
    this.absMed = mid(v.sort());
    this.sinceRefresh = 0;
  }

  push(epoch: number, price: number): Spike | null {
    this.seen++;
    const prev = this.last;
    this.last = price;
    if (Number.isNaN(prev)) return null;
    const r = (this.dir * (price - prev)) / prev;
    let spike: Spike | null = null;
    if (this.ready) {
      if (this.sinceRefresh >= 30) this.refresh();
      this.sinceRefresh++;
      const sigma = Math.max(1.4826 * this.mad, this.absMed * 0.25, 1e-12);
      const z = (r - this.med) / sigma;
      if (z >= this.params.zThreshold && r >= this.params.sizeMultiple * this.absMed) {
        spike = {
          epoch,
          from: prev,
          to: price,
          size: r,
          z,
          multiple: this.absMed > 0 ? r / this.absMed : Infinity,
          gap: this.ticksSinceSpike === null ? null : this.ticksSinceSpike + 1,
        };
        this.lastSpike = spike;
        this.ticksSinceSpike = 0;
      }
    }
    if (!spike && this.ticksSinceSpike !== null) this.ticksSinceSpike++;
    this.buf[this.i] = r;
    this.i = (this.i + 1) % this.params.window;
    if (this.n < this.params.window) this.n++;
    return spike;
  }
}

/**
 * Spike marking on candles, used where tick data is not loaded (older chart history).
 * A candle is marked when its excursion in the spike direction is an outlier versus the
 * preceding candles.
 */
export function spikeCandles(c: readonly Candle[], dir: Dir, window = 60, multiple = 4): number[] {
  const out: number[] = [];
  const exc = c.map((x) => (dir === 1 ? x.high - Math.min(x.open, x.low) : Math.max(x.open, x.high) - x.low));
  const adverse = c.map((x) => Math.abs(x.close - x.open));
  for (let i = 20; i < c.length; i++) {
    const from = Math.max(0, i - window);
    const m = median(adverse.slice(from, i));
    const body = dir * (c[i]!.close - c[i]!.open);
    if (m > 0 && exc[i]! >= multiple * m && (body > 0 || exc[i]! >= 1.5 * multiple * m)) out.push(i);
  }
  return out;
}

export interface GapStats {
  count: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  max: number;
}

export function gapStats(gaps: readonly number[]): GapStats | null {
  if (gaps.length === 0) return null;
  const s = [...gaps].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return {
    count: s.length,
    mean: s.reduce((a, b) => a + b, 0) / s.length,
    median: median(s),
    p10: q(0.1),
    p90: q(0.9),
    max: s[s.length - 1]!,
  };
}

export interface MemorylessTest {
  spikes: number;
  ticks: number;
  /** Spikes per tick, overall. */
  baseRate: number;
  buckets: { fromTicks: number; toTicks: number | null; exposure: number; spikes: number; rate: number; lo: number; hi: number }[];
  chi2: number;
  df: number;
  pValue: number;
  /** True when the data are consistent with "waiting longer does not make a spike more likely". */
  consistentWithMemoryless: boolean;
}

/**
 * Tests whether the hazard of a spike depends on the ticks elapsed since the last one.
 * Splits exposure into elapsed-time buckets and compares observed spikes with the count expected
 * under a constant rate (chi-square).
 */
export function memorylessTest(gaps: readonly number[], bucketCount = 6): MemorylessTest | null {
  if (gaps.length < 30) return null;
  const total = gaps.reduce((a, b) => a + b, 0);
  const rate = gaps.length / total;
  const sorted = [...gaps].sort((a, b) => a - b);
  const edges = [0];
  for (let i = 1; i < bucketCount; i++) {
    const e = sorted[Math.floor((i / bucketCount) * sorted.length)]!;
    if (e > edges[edges.length - 1]!) edges.push(e);
  }
  const buckets = edges.map((from, i) => {
    const to = edges[i + 1] ?? null;
    let exposure = 0;
    let spikes = 0;
    for (const g of gaps) {
      exposure += Math.max(0, Math.min(g, to ?? Infinity) - from);
      if (g > from && (to === null || g <= to)) spikes++;
    }
    const r = exposure ? spikes / exposure : 0;
    const se = exposure ? Math.sqrt(spikes) / exposure : 0;
    return { fromTicks: from, toTicks: to, exposure, spikes, rate: r, lo: Math.max(0, r - 1.96 * se), hi: r + 1.96 * se };
  });
  let chi2 = 0;
  for (const b of buckets) {
    const e = b.exposure * rate;
    if (e > 0) chi2 += (b.spikes - e) ** 2 / e;
  }
  const df = Math.max(1, buckets.length - 1);
  const pValue = chiSquareSf(chi2, df);
  return { spikes: gaps.length, ticks: total, baseRate: rate, buckets, chi2, df, pValue, consistentWithMemoryless: pValue >= 0.05 };
}

/** Upper tail of the chi-square distribution via the regularized incomplete gamma function. */
export function chiSquareSf(x: number, df: number): number {
  if (x <= 0) return 1;
  const a = df / 2;
  const z = x / 2;
  const lg = logGamma(a);
  if (z < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 500; n++) {
      term *= z / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
    }
    return Math.min(1, Math.max(0, 1 - sum * Math.exp(-z + a * Math.log(z) - lg)));
  }
  let b = z + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return Math.min(1, Math.max(0, Math.exp(-z + a * Math.log(z) - lg) * h));
}

function logGamma(x: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let s = 1.000000000190015;
  for (const c of g) s += c / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}

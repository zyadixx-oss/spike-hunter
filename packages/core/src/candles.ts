import { TF_SECONDS, type Candle, type Tick, type Timeframe } from './types.ts';

export const bucketStart = (epoch: number, tf: Timeframe): number => epoch - (epoch % TF_SECONDS[tf]);

/**
 * Rolling candle series for one timeframe. `closed` never contains the forming candle, so any
 * analysis that reads `closed` is guaranteed free of look-ahead.
 */
export class CandleSeries {
  closed: Candle[] = [];
  forming: Candle | null = null;
  readonly tf: Timeframe;
  readonly max: number;

  constructor(tf: Timeframe, max = 600) {
    this.tf = tf;
    this.max = max;
  }

  /** Loads history. The candle whose bucket contains `now` becomes the forming candle. */
  seed(candles: readonly Candle[], now: number): void {
    const current = bucketStart(now, this.tf);
    const clean = candles.filter((c) => c.time <= current).sort((a, b) => a.time - b.time);
    this.closed = clean.filter((c) => c.time < current).slice(-this.max);
    this.forming = clean.find((c) => c.time === current) ?? null;
    if (this.forming) this.forming = { ...this.forming };
  }

  /** Applies a tick; returns the candle that has just closed, if any. */
  push(tick: Tick): Candle | null {
    const t = bucketStart(tick.epoch, this.tf);
    const f = this.forming;
    if (f && f.time === t) {
      if (tick.quote > f.high) f.high = tick.quote;
      if (tick.quote < f.low) f.low = tick.quote;
      f.close = tick.quote;
      f.ticks = (f.ticks ?? 0) + 1;
      return null;
    }
    if (f && t < f.time) return null; // stale tick
    let done: Candle | null = null;
    if (f) {
      done = f;
      this.closed.push(f);
      if (this.closed.length > this.max) this.closed.splice(0, this.closed.length - this.max);
    }
    this.forming = { time: t, open: tick.quote, high: tick.quote, low: tick.quote, close: tick.quote, ticks: 1 };
    return done;
  }

  all(): Candle[] {
    return this.forming ? [...this.closed, this.forming] : this.closed;
  }
}

/** Aggregates lower-timeframe candles (sorted ascending) into a higher timeframe. */
export function aggregate(candles: readonly Candle[], tf: Timeframe): Candle[] {
  const out: Candle[] = [];
  for (const c of candles) {
    const t = bucketStart(c.time, tf);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
      last.ticks = (last.ticks ?? 0) + (c.ticks ?? 0);
    } else {
      out.push({ ...c, time: t });
    }
  }
  return out;
}

export function ticksToCandles(ticks: readonly Tick[], tf: Timeframe): Candle[] {
  const s = new CandleSeries(tf, Number.MAX_SAFE_INTEGER);
  for (const t of ticks) s.push(t);
  return s.all();
}

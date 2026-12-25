import { adx, atr, bollinger, cci, ema, macd, median, rsi, stochRsi, trueRange } from './indicators.ts';
import { findPatterns, type PatternHit } from './patterns.ts';
import type { StrategyConfig } from './strategy.ts';
import { analyzeStructure, findLevels, findPivots, findZones, type Level, type StructureState, type Zone } from './structure.ts';
import type { Candle, Timeframe } from './types.ts';

/** Everything the scoring engine needs to know about one timeframe, at its last candle. */
export interface TfFeatures {
  tf: Timeframe;
  time: number;
  bars: number;
  close: number;
  ema: [number, number, number, number];
  rsiFast: number;
  rsiFastPrev: number;
  rsiSlow: number;
  macdLine: number;
  macdSignal: number;
  macdHist: [number, number, number];
  bb: { upper: number; mid: number; lower: number; pctB: number; pctBPrev: number };
  stoch: { k: number; d: number; kPrev: number; dPrev: number };
  atr: number;
  /** ATR divided by its own median: >1 means more volatile than usual. */
  atrRatio: number;
  /** Average true range over a long window. Spikes arrive at random, so a short ATR shrinks in quiet stretches although the risk has not. */
  atrBase: number;
  adx: number;
  plusDI: number;
  minusDI: number;
  cci: number;
  cciPrev: number;
  structure: StructureState;
  levels: Level[];
  zones: Zone[];
  patterns: PatternHit[];
  /** Directional bias, -1 (bearish) .. +1 (bullish). */
  bias: number;
}

export const MIN_BARS = 60;

const ATR_BASE_BARS = 200;

export function computeFeatures(tf: Timeframe, candles: readonly Candle[], s: StrategyConfig): TfFeatures | null {
  const p = s.indicators;
  const n = candles.length;
  if (n < MIN_BARS) return null;
  const i = n - 1;
  const close = candles.map((c) => c.close);
  const e = [ema(close, p.ema1), ema(close, p.ema2), ema(close, p.ema3), ema(close, p.ema4)] as const;
  const rf = rsi(close, p.rsiFast);
  const rs = rsi(close, p.rsiSlow);
  const m = macd(close, p.macdFast, p.macdSlow, p.macdSignal);
  const b = bollinger(close, p.bbPeriod, p.bbMult);
  const st = stochRsi(close, p.stochRsiPeriod, p.stochPeriod, p.stochK, p.stochD);
  const a = atr(candles, p.atrPeriod);
  const dx = adx(candles, p.adxPeriod);
  const cc = cci(candles, p.cciPeriod);
  const pivots = findPivots(candles, p.pivotLeft, p.pivotRight);
  const structure = analyzeStructure(candles, pivots, p.pivotRight);
  const last = close[i]!;
  const atrNow = a[i]!;
  const pctB = (k: number) => {
    const w = b.upper[k]! - b.lower[k]!;
    return w > 0 ? (close[k]! - b.lower[k]!) / w : 0.5;
  };
  const tr = trueRange(candles.slice(-ATR_BASE_BARS - 1)).slice(1);
  const atrBase = tr.reduce((x, y) => x + y, 0) / tr.length;
  const atrMed = median(a.slice(Math.max(0, n - 100)).filter((x) => !Number.isNaN(x)));
  const cmp = (x: number, y: number) => (Number.isNaN(x) || Number.isNaN(y) ? 0 : Math.sign(x - y));
  const bias =
    0.15 * cmp(e[0][i]!, e[1][i]!) +
    0.2 * cmp(e[1][i]!, e[2][i]!) +
    0.2 * cmp(e[2][i]!, e[3][i]!) +
    0.2 * cmp(last, e[2][i]!) +
    0.25 * structure.trend;
  return {
    tf,
    time: candles[i]!.time,
    bars: n,
    close: last,
    ema: [e[0][i]!, e[1][i]!, e[2][i]!, e[3][i]!],
    rsiFast: rf[i]!,
    rsiFastPrev: rf[i - 1]!,
    rsiSlow: rs[i]!,
    macdLine: m.line[i]!,
    macdSignal: m.signal[i]!,
    macdHist: [m.hist[i]!, m.hist[i - 1]!, m.hist[i - 2]!],
    bb: { upper: b.upper[i]!, mid: b.mid[i]!, lower: b.lower[i]!, pctB: pctB(i), pctBPrev: pctB(i - 1) },
    stoch: { k: st.k[i]!, d: st.d[i]!, kPrev: st.k[i - 1]!, dPrev: st.d[i - 1]! },
    atr: atrNow,
    atrBase,
    atrRatio: atrMed > 0 ? atrNow / atrMed : 1,
    adx: dx.adx[i]!,
    plusDI: dx.plusDI[i]!,
    minusDI: dx.minusDI[i]!,
    cci: cc[i]!,
    cciPrev: cc[i - 1]!,
    structure,
    levels: findLevels(pivots, last, atrNow * 0.5),
    zones: findZones(candles, a),
    patterns: findPatterns(candles, 3),
    bias,
  };
}

/** Short-term tick behaviour, in units of the market's own normal tick size. */
export interface TickFeatures {
  /** Net move over the last 60 ticks, signed toward the trade; about -1 is plain drift. */
  net60: number;
  /** Mean adverse tick over the last 30 ticks divided by that of the last 300. */
  driftRatio: number;
  /** Realised volatility of the last 60 ticks against the last 600. */
  volRatio: number;
  ticksSinceSpike: number | null;
  samples: number;
}

export function computeTickFeatures(
  prices: readonly number[],
  dir: 1 | -1,
  normalTick: number,
  ticksSinceSpike: number | null,
): TickFeatures | null {
  const n = prices.length;
  if (n < 120 || !(normalTick > 0)) return null;
  const r: number[] = [];
  for (let i = Math.max(1, n - 600); i < n; i++) r.push((dir * (prices[i]! - prices[i - 1]!)) / prices[i - 1]!);
  const tail = (k: number) => r.slice(-k);
  const adverse = (v: number[]) => {
    const a = v.filter((x) => x < 0);
    return a.length ? -a.reduce((x, y) => x + y, 0) / a.length : 0;
  };
  const rms = (v: number[]) => Math.sqrt(v.reduce((x, y) => x + y * y, 0) / v.length);
  const long = adverse(tail(300));
  const volLong = rms(r);
  return {
    net60: tail(60).reduce((x, y) => x + y, 0) / (60 * normalTick),
    driftRatio: long > 0 ? adverse(tail(30)) / long : 1,
    volRatio: volLong > 0 ? rms(tail(60)) / volLong : 1,
    ticksSinceSpike,
    samples: n,
  };
}

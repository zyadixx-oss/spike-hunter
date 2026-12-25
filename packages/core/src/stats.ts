export interface ClosedTrade {
  symbol: string;
  entryTf: string;
  mode?: string;
  score: number;
  openedAt: number;
  closedAt: number;
  /** Net result in risk units. */
  r: number;
}

export interface Metrics {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  /** Wins / (wins + losses + breakeven); null when there are no trades. */
  winRate: number | null;
  /** 95% Wilson interval of the win rate. */
  winRateCI: [number, number] | null;
  totalR: number;
  avgR: number | null;
  /** 95% interval of the average R (normal approximation). */
  avgRCI: [number, number] | null;
  grossWin: number;
  grossLoss: number;
  /** null when there were no losing trades (undefined, not infinite skill). */
  profitFactor: number | null;
  maxDrawdownR: number;
  avgHoldSec: number | null;
  longestLosingStreak: number;
}

/** |R| below this counts as breakeven. */
export const BE_EPS = 0.02;

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}

export function computeMetrics(trades: readonly ClosedTrade[]): Metrics {
  const t = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  const n = t.length;
  let wins = 0;
  let losses = 0;
  let gw = 0;
  let gl = 0;
  let eq = 0;
  let peak = 0;
  let dd = 0;
  let streak = 0;
  let worst = 0;
  for (const x of t) {
    if (x.r > BE_EPS) {
      wins++;
      streak = 0;
    } else if (x.r < -BE_EPS) {
      losses++;
      worst = Math.max(worst, ++streak);
    }
    if (x.r > 0) gw += x.r;
    else gl -= x.r;
    eq += x.r;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
  }
  const avg = n ? eq / n : null;
  let ci: [number, number] | null = null;
  if (n >= 2 && avg !== null) {
    const sd = Math.sqrt(t.reduce((a, x) => a + (x.r - avg) ** 2, 0) / (n - 1));
    const h = (1.96 * sd) / Math.sqrt(n);
    ci = [avg - h, avg + h];
  }
  return {
    trades: n,
    wins,
    losses,
    breakeven: n - wins - losses,
    winRate: n ? wins / n : null,
    winRateCI: n ? wilson(wins, n) : null,
    totalR: eq,
    avgR: avg,
    avgRCI: ci,
    grossWin: gw,
    grossLoss: gl,
    profitFactor: gl > 0 ? gw / gl : null,
    maxDrawdownR: dd,
    avgHoldSec: n ? t.reduce((a, x) => a + (x.closedAt - x.openedAt), 0) / n : null,
    longestLosingStreak: worst,
  };
}

export interface EquityPoint {
  time: number;
  r: number;
}

export function equityCurve(trades: readonly ClosedTrade[]): EquityPoint[] {
  let eq = 0;
  return [...trades].sort((a, b) => a.closedAt - b.closedAt).map((x) => ({ time: x.closedAt, r: (eq += x.r) }));
}

export type PeriodUnit = 'day' | 'week' | 'month';

/** UTC period key; weeks start on Monday and are labelled by their first day. */
export function periodKey(epoch: number, unit: PeriodUnit): string {
  const d = new Date(epoch * 1000);
  if (unit === 'month') return d.toISOString().slice(0, 7);
  if (unit === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function groupMetrics<K extends string>(trades: readonly ClosedTrade[], key: (t: ClosedTrade) => K): { key: K; metrics: Metrics }[] {
  const m = new Map<K, ClosedTrade[]>();
  for (const t of trades) {
    const k = key(t);
    const a = m.get(k);
    if (a) a.push(t);
    else m.set(k, [t]);
  }
  return [...m].map(([k, v]) => ({ key: k, metrics: computeMetrics(v) }));
}

/** Small deterministic PRNG so that statistical tests are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BaselineTest {
  /** Average R of entries taken on a fixed clock, ignoring the score, with identical exits. */
  baselineAvgR: number;
  baselineTrades: number;
  baselineWinRate: number;
  strategyAvgR: number;
  /** Share of random draws of the same size that did at least as well as the strategy. */
  pValue: number;
  beatsBaseline: boolean;
}

/** Could a random selection of entries (same exits, same costs) have done as well? */
export function baselineTest(strategyR: readonly number[], poolR: readonly number[], draws = 4000, seed = 7): BaselineTest | null {
  const n = strategyR.length;
  if (n === 0 || poolR.length < 20) return null;
  const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const target = mean(strategyR);
  const rnd = mulberry32(seed);
  let ge = 0;
  for (let d = 0; d < draws; d++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += poolR[Math.floor(rnd() * poolR.length)]!;
    if (s / n >= target) ge++;
  }
  const p = (ge + 1) / (draws + 1);
  return {
    baselineAvgR: mean(poolR),
    baselineTrades: poolR.length,
    baselineWinRate: poolR.filter((r) => r > BE_EPS).length / poolR.length,
    strategyAvgR: target,
    pValue: p,
    beatsBaseline: p < 0.05,
  };
}

export interface CalibrationBucket {
  from: number;
  to: number;
  n: number;
  wins: number;
  winRate: number | null;
  ci: [number, number] | null;
  avgR: number | null;
}

export interface Calibration {
  buckets: CalibrationBucket[];
  n: number;
  /** Correlation between score and win (point-biserial). */
  correlation: number | null;
  pValue: number | null;
  /**
   * Only when true may the UI speak of a historical success rate for a score band. It requires a
   * large independent sample and a significantly positive relation between score and outcome.
   */
  proven: boolean;
}

export const CALIBRATION_MIN_TRADES = 200;

export function calibrate(rows: readonly { score: number; r: number }[], edges: readonly number[] = [0, 50, 60, 70, 80, 90, 100.01]): Calibration {
  const buckets: CalibrationBucket[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const from = edges[i]!;
    const to = edges[i + 1]!;
    const v = rows.filter((x) => x.score >= from && x.score < to);
    const wins = v.filter((x) => x.r > BE_EPS).length;
    buckets.push({
      from,
      to: Math.min(100, Math.floor(to)),
      n: v.length,
      wins,
      winRate: v.length ? wins / v.length : null,
      ci: v.length ? wilson(wins, v.length) : null,
      avgR: v.length ? v.reduce((a, x) => a + x.r, 0) / v.length : null,
    });
  }
  const n = rows.length;
  let correlation: number | null = null;
  let pValue: number | null = null;
  if (n >= 10) {
    const y = rows.map((x) => (x.r > BE_EPS ? 1 : 0));
    const mx = rows.reduce((a, x) => a + x.score, 0) / n;
    const my = y.reduce((a: number, x) => a + x, 0) / n;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    rows.forEach((x, i) => {
      sxy += (x.score - mx) * (y[i]! - my);
      sxx += (x.score - mx) ** 2;
      syy += (y[i]! - my) ** 2;
    });
    if (sxx > 0 && syy > 0) {
      correlation = sxy / Math.sqrt(sxx * syy);
      const zed = correlation * Math.sqrt((n - 2) / Math.max(1e-12, 1 - correlation ** 2));
      pValue = 1 - normalCdf(zed);
    }
  }
  return { buckets, n, correlation, pValue, proven: n >= CALIBRATION_MIN_TRADES && pValue !== null && pValue < 0.01 };
}

export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

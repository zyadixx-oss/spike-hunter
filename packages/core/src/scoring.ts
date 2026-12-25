import type { TfFeatures, TickFeatures } from './features.ts';
import { clamp, ramp } from './indicators.ts';
import type { StrategyConfig, WeightKey } from './strategy.ts';
import type { Dir, Timeframe } from './types.ts';

export type Tone = 'for' | 'against' | 'info';
export interface Reason {
  key: string;
  params: Record<string, string | number>;
  tone: Tone;
}

export interface Component {
  key: WeightKey;
  /** 0..1 agreement with the trade direction. */
  value: number;
  weight: number;
  reasons: Reason[];
}

export type GateKey =
  | 'data_stale'
  | 'insufficient_history'
  | 'counter_trend'
  | 'spread_too_wide'
  | 'risk_reward'
  | 'recent_spike'
  | 'cooldown'
  | 'open_trade'
  | 'duplicate'
  | 'market_closed'
  | 'not_monitored'
  | 'storage_down'
  | 'invalid_plan'
  | 'no_zone';

export interface Gate {
  key: GateKey;
  params: Record<string, string | number>;
}

export type SignalLevel = 'very_strong' | 'strong' | 'medium' | 'none';
export type RadarState = 'READY' | 'WATCH' | 'AVOID' | 'WAIT';

export interface ScoreResult {
  score: number;
  components: Component[];
  htfBias: number;
}

/** Which timeframes provide context for each entry timeframe. */
export const TF_STACK: Record<'M1' | 'M5' | 'M15', { setup: Timeframe; trend: Timeframe[] }> = {
  M1: { setup: 'M5', trend: ['H1', 'M30', 'M15'] },
  M5: { setup: 'M15', trend: ['H1', 'M30'] },
  M15: { setup: 'M30', trend: ['H1'] },
};
export type EntryTimeframe = keyof typeof TF_STACK;

const TREND_WEIGHT: Partial<Record<Timeframe, number>> = { H1: 0.45, M30: 0.33, M15: 0.22 };

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface ScoreInput {
  dir: Dir;
  entryTf: EntryTimeframe;
  features: Partial<Record<Timeframe, TfFeatures | null>>;
  ticks: TickFeatures | null;
}

/**
 * Agreement score, 0..100: the weighted share of technical conditions that line up with the
 * trade direction. It is NOT a probability of success and must never be presented as one.
 */
export function scoreSetup(input: ScoreInput, s: StrategyConfig): ScoreResult | null {
  const { dir, entryTf, features, ticks } = input;
  const stack = TF_STACK[entryTf];
  const E = features[entryTf];
  const S = features[stack.setup];
  const T = stack.trend.map((t) => features[t]).filter((x): x is TfFeatures => !!x);
  if (!E || !S || T.length === 0) return null;
  if (!(E.atr > 0) || !(S.atr > 0)) return null;

  const th = s.thresholds;
  /** Mirrors a 0..100 oscillator so that "low" always means "stretched against the trade". */
  const osc = (x: number) => (dir === 1 ? x : 100 - x);
  const up = dir === 1;
  const comps: Component[] = [];
  const add = (key: WeightKey, value: number, reasons: Reason[]) =>
    comps.push({ key, value: clamp(value), weight: s.weights[key], reasons });
  const reason = (key: string, tone: Tone, params: Reason['params'] = {}): Reason => ({ key, tone, params });

  // 1. Higher-timeframe trend
  let wSum = 0;
  let htf = 0;
  for (const t of T) {
    const w = TREND_WEIGHT[t.tf] ?? 0.2;
    htf += w * dir * t.bias;
    wSum += w;
  }
  htf /= wSum;
  add('trend', 0.5 + 0.6 * htf, [
    reason(htf > 0.25 ? 'trend_with' : htf < -0.25 ? 'trend_against' : 'trend_neutral', htf > 0.25 ? 'for' : htf < -0.25 ? 'against' : 'info', {
      tfs: T.map((t) => t.tf).join(' / '),
      bias: r2(htf),
    }),
  ]);

  // 2. RSI fast / slow
  const rf = osc(E.rsiFast);
  const rs = osc(E.rsiSlow);
  const rS = osc(S.rsiSlow);
  const os = th.rsiOversold;
  const rsiV = 0.4 * ramp(rf, os + 20, os - 5) + 0.3 * ramp(rs, os + 20, os + 2) + 0.3 * ramp(rS, os + 27, os + 8);
  add('rsi', rsiV, [
    reason(rf <= os ? (up ? 'rsi_oversold' : 'rsi_overbought') : 'rsi_not_stretched', rf <= os ? 'for' : 'info', {
      tf: E.tf,
      fast: r1(E.rsiFast),
      slow: r1(E.rsiSlow),
      fastP: s.indicators.rsiFast,
      slowP: s.indicators.rsiSlow,
    }),
  ]);

  // 3. Stochastic RSI
  const k = osc(E.stoch.k);
  const d = osc(E.stoch.d);
  const cross = k > d && osc(E.stoch.kPrev) <= osc(E.stoch.dPrev);
  add('stochRsi', 0.7 * ramp(k, th.stochOversold + 30, th.stochOversold - 5) + (cross ? 0.3 : k > d ? 0.15 : 0), [
    reason(
      k <= th.stochOversold ? (up ? 'stoch_oversold' : 'stoch_overbought') : cross ? 'stoch_cross' : 'stoch_neutral',
      k <= th.stochOversold || cross ? 'for' : 'info',
      { tf: E.tf, k: r1(E.stoch.k), d: r1(E.stoch.d) },
    ),
  ]);

  // 4. CCI
  const c = dir * E.cci;
  const cTurn = c > dir * E.cciPrev && dir * E.cciPrev < -th.cciExtreme;
  add('cci', 0.75 * ramp(c, -th.cciExtreme * 0.4, -th.cciExtreme * 1.3) + (cTurn ? 0.4 : 0), [
    reason(c <= -th.cciExtreme ? 'cci_extreme' : cTurn ? 'cci_turning' : 'cci_neutral', c <= -th.cciExtreme || cTurn ? 'for' : 'info', {
      tf: E.tf,
      cci: Math.round(E.cci),
    }),
  ]);

  // 5. MACD
  const h = E.macdHist.map((x) => dir * x);
  const sh = S.macdHist.map((x) => dir * x);
  const rising = h[0]! > h[1]!;
  add('macd', (rising ? 0.4 : 0) + (rising && h[1]! > h[2]! ? 0.15 : 0) + (h[0]! > 0 ? 0.2 : 0) + (sh[0]! > sh[1]! ? 0.25 : 0), [
    reason(rising ? (h[0]! > 0 ? 'macd_with' : 'macd_turning') : 'macd_against', rising ? 'for' : 'against', { tf: E.tf }),
  ]);

  // 6. Bollinger Bands
  const pb = up ? E.bb.pctB : 1 - E.bb.pctB;
  const pbPrev = up ? E.bb.pctBPrev : 1 - E.bb.pctBPrev;
  const reentry = pbPrev < 0 && pb >= 0;
  add('bollinger', 0.85 * ramp(pb, 0.45, 0.05) + (reentry ? 0.3 : 0), [
    reason(reentry ? 'bb_reentry' : pb <= 0.1 ? 'bb_extreme' : 'bb_inside', reentry || pb <= 0.1 ? 'for' : 'info', {
      tf: E.tf,
      pctB: Math.round(E.bb.pctB * 100),
    }),
  ]);

  // 7. Market structure: BOS / CHoCH
  const structureValue = (f: TfFeatures): { v: number; reason: Reason } => {
    const ev = f.structure.events[f.structure.events.length - 1];
    if (!ev) return { v: 0.5, reason: reason('structure_none', 'info', { tf: f.tf }) };
    const fresh = f.bars - 1 - ev.index <= 25;
    if (ev.dir === dir) {
      const v = ev.type === 'CHOCH' ? (fresh ? 1 : 0.75) : fresh ? 0.9 : 0.75;
      return { v, reason: reason(ev.type === 'CHOCH' ? 'choch_with' : 'bos_with', 'for', { tf: f.tf, level: ev.level }) };
    }
    return {
      v: ev.type === 'CHOCH' ? 0.2 : fresh ? 0.15 : 0.35,
      reason: reason(ev.type === 'CHOCH' ? 'choch_against' : 'bos_against', 'against', { tf: f.tf, level: ev.level }),
    };
  };
  const se = structureValue(E);
  const ss = structureValue(S);
  add('structure', 0.5 * se.v + 0.5 * ss.v, [se.reason, ss.reason]);

  // 8. Support/resistance and supply/demand
  const px = E.close;
  let near = Infinity;
  let nearReason: Reason | null = null;
  let runway = Infinity;
  for (const f of [E, S]) {
    for (const lv of f.levels) {
      const dist = (dir * (px - lv.price)) / S.atr; // positive: level is behind the trade
      if (dist >= -0.25 && Math.abs(dist) < near) {
        near = Math.abs(dist);
        nearReason = reason(up ? 'near_support' : 'near_resistance', 'for', { tf: f.tf, level: lv.price, touches: lv.touches });
      } else if (dist < -0.25) runway = Math.min(runway, -dist);
    }
    for (const z of f.zones) {
      const mine = up ? z.type === 'demand' : z.type === 'supply';
      const inside = px >= z.low && px <= z.high;
      const gap = inside ? 0 : Math.min(Math.abs(px - z.low), Math.abs(px - z.high)) / S.atr;
      const behind = up ? px >= z.low : px <= z.high;
      if (mine && behind && gap <= near) {
        near = gap;
        nearReason = reason(up ? 'demand_zone' : 'supply_zone', 'for', { tf: f.tf, low: z.low, high: z.high });
      } else if (!mine && !inside && !behind) runway = Math.min(runway, gap);
    }
  }
  const prox = ramp(near, th.zoneAtr * 2, th.zoneAtr * 0.5);
  add('zones', 0.75 * prox + 0.25 * ramp(runway === Infinity ? 3 : runway, 0.3, 1.5), [
    nearReason && prox > 0 ? nearReason : reason('no_zone', 'info', {}),
    ...(runway < 0.5 ? [reason('blocked_runway', 'against', { atr: r2(runway) })] : []),
  ]);

  // 9. Reversal candles
  let best = 0;
  let bestName = '';
  let bestTf: Timeframe = E.tf;
  let opposite = 0;
  for (const f of [E, S])
    for (const p of f.patterns) {
      if (p.dir === dir && p.strength > best) {
        best = p.strength;
        bestName = p.name;
        bestTf = f.tf;
      } else if (p.dir !== dir) opposite = Math.max(opposite, p.strength);
    }
  add('patterns', best > 0 ? best : opposite > 0 ? 0.1 : 0.35, [
    best > 0 ? reason(`pattern_${bestName}`, 'for', { tf: bestTf }) : reason('pattern_none', 'info', { tf: E.tf }),
  ]);

  // 10. Volatility regime: ATR near normal, no strong adverse ADX trend
  const adverseDI = dir === 1 ? S.minusDI > S.plusDI : S.plusDI > S.minusDI;
  const adxPart = adverseDI ? 1 - ramp(S.adx, th.adxStrong - 10, th.adxStrong + 15) : 1;
  const atrPart = ramp(E.atrRatio, 0.4, 0.8) * (1 - ramp(E.atrRatio, 2, 4));
  add('volatility', 0.55 * adxPart + 0.45 * atrPart, [
    adverseDI && S.adx >= th.adxStrong
      ? reason('adx_against', 'against', { tf: S.tf, adx: r1(S.adx) })
      : reason('adx_ok', 'for', { tf: S.tf, adx: r1(S.adx) }),
    reason(E.atrRatio > 2.5 ? 'atr_high' : E.atrRatio < 0.5 ? 'atr_low' : 'atr_normal', E.atrRatio > 2.5 ? 'against' : 'info', {
      tf: E.tf,
      ratio: r2(E.atrRatio),
    }),
  ]);

  // 11. Tick flow. Elapsed ticks since the last spike are deliberately NOT scored: the spike
  // process shows no memory, so "overdue" is not evidence (see memorylessTest).
  if (ticks) {
    const slow = ramp(ticks.driftRatio, 1.25, 0.75);
    const push = ramp(ticks.net60, -1.2, 0.2);
    add('ticks', 0.6 * slow + 0.4 * push, [
      reason(slow > 0.6 ? 'ticks_slowing' : slow < 0.35 ? 'ticks_accelerating' : 'ticks_normal', slow > 0.6 ? 'for' : slow < 0.35 ? 'against' : 'info', {
        ratio: r2(ticks.driftRatio),
      }),
    ]);
  }

  const total = comps.reduce((a, x) => a + x.weight, 0);
  const score = total > 0 ? (100 * comps.reduce((a, x) => a + x.weight * x.value, 0)) / total : 0;
  return { score: r1(score), components: comps, htfBias: r2(htf) };
}

export function classify(score: number, s: StrategyConfig): SignalLevel {
  const l = s.scoring.levels;
  return score >= l.veryStrong ? 'very_strong' : score >= l.strong ? 'strong' : score >= l.medium ? 'medium' : 'none';
}

/** Gates that describe a hostile market rather than a merely incomplete setup. */
const AVOID_GATES: readonly GateKey[] = ['data_stale', 'counter_trend', 'spread_too_wide', 'market_closed', 'storage_down'];

export function radarState(score: number, gates: readonly Gate[], s: StrategyConfig): RadarState {
  if (gates.some((g) => AVOID_GATES.includes(g.key))) return 'AVOID';
  if (score >= s.scoring.minScore && gates.length === 0) return 'READY';
  if (score >= s.scoring.watchScore) return 'WATCH';
  return 'WAIT';
}

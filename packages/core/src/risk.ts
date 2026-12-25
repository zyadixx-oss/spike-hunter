import type { TfFeatures } from './features.ts';
import type { EntryTimeframe, Gate } from './scoring.ts';
import type { StrategyConfig } from './strategy.ts';
import { TF_SECONDS, type Dir, type Timeframe } from './types.ts';

export interface TradePlan {
  dir: Dir;
  entryTf: EntryTimeframe;
  /** Expected fill: ask for BUY, bid for SELL, at the moment the signal is issued. */
  entry: number;
  sl: number;
  tp: [number, number, number];
  /** Risk:reward of each target. */
  rr: [number, number, number];
  /** |entry - sl| */
  risk: number;
  spread: number;
  atr: number;
  slBasis: 'structure' | 'atr' | 'structure_clamped' | 'zone';
  /** The higher-timeframe zone this entry is based on, when the strategy asks for one. */
  zone?: PlanZone;
  /** Whether each target was moved to sit just before a support/resistance level. */
  tpSnapped: [boolean, boolean, boolean];
  issuedAt: number;
  validUntil: number;
  /** Time stop: the paper trade is closed at market at this time. */
  expiresAt: number;
  /** Beyond this price the entry is considered missed. */
  chaseLimit: number;
}

export interface PlanZone {
  tf: Timeframe;
  low: number;
  high: number;
  /** Times price had come back into the zone before this entry. */
  tests: number;
}

export interface PlanInput {
  dir: Dir;
  entryTf: EntryTimeframe;
  bid: number;
  ask: number;
  now: number;
  entryF: TfFeatures;
  setupF: TfFeatures;
  /** Setup and trend timeframes, searched for the zone price is in. */
  higher?: readonly TfFeatures[];
}

export interface PlanResult {
  plan: TradePlan | null;
  gates: Gate[];
}

/**
 * The unbroken higher-timeframe zone on the trade's side that contains `price` and whose far edge is
 * within `maxDist`. The one with the closest far edge wins: it gives the smallest risk behind a zone.
 */
export function zoneAt(higher: readonly TfFeatures[], dir: Dir, price: number, maxDist: number): PlanZone | null {
  let best: PlanZone | null = null;
  let bestDist = Infinity;
  for (const f of higher)
    for (const z of f.zones) {
      if (z.type !== (dir === 1 ? 'demand' : 'supply') || price < z.low || price > z.high) continue;
      const dist = dir === 1 ? price - z.low : z.high - price;
      if (dist <= maxDist && dist < bestDist) {
        bestDist = dist;
        best = { tf: f.tf, low: z.low, high: z.high, tests: z.tests };
      }
    }
  return best;
}

/** Builds SL and targets from ATR, swing structure and support/resistance. */
export function buildPlan(x: PlanInput, s: StrategyConfig): PlanResult {
  const { dir, entryF, setupF } = x;
  const ex = s.exits;
  const gates: Gate[] = [];
  const atr = ex.steadyAtr ? Math.max(entryF.atr, entryF.atrBase) : entryF.atr;
  const spread = x.ask - x.bid;
  const entry = dir === 1 ? x.ask : x.bid;
  if (!(atr > 0) || !(entry > 0) || !(spread >= 0)) return { plan: null, gates: [{ key: 'invalid_plan', params: {} }] };

  // Stop: beyond the nearest protective swing, kept within [slAtrMin, slAtrMax] ATR.
  const swings = [entryF.structure, setupF.structure]
    .map((st) => (dir === 1 ? st.lastSwingLow : st.lastSwingHigh)?.price)
    .filter((p): p is number => p !== undefined)
    .map((p) => dir * (entry - p) + ex.structureBufferAtr * atr)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const min = ex.slAtrMin * atr;
  const max = ex.slAtrMax * atr;
  const structural = swings.find((d) => d >= min && d <= max);
  const wantsZone = s.filters.requireZone || ex.slBehindZone;
  const buffer = ex.structureBufferAtr * atr;
  const zone = wantsZone ? zoneAt(x.higher ?? [setupF], dir, entry, max - buffer) : null;
  if (s.filters.requireZone && !zone) gates.push({ key: 'no_zone', params: {} });
  let risk: number;
  let slBasis: TradePlan['slBasis'];
  if (ex.slBehindZone && zone) {
    risk = Math.max(min, (dir === 1 ? entry - zone.low : zone.high - entry) + buffer);
    slBasis = 'zone';
  } else if (structural !== undefined) {
    risk = structural;
    slBasis = 'structure';
  } else if (swings.length && swings[0]! < min) {
    risk = Math.max(min, Math.min(ex.slAtr * atr, max));
    slBasis = 'structure_clamped';
  } else {
    risk = ex.slAtr * atr;
    slBasis = 'atr';
  }

  // Targets: R multiples, pulled in front of an opposing level when one sits just before them.
  const opposing = [...entryF.levels, ...setupF.levels]
    .map((l) => dir * (l.price - entry))
    .concat(
      [...entryF.zones, ...setupF.zones]
        .filter((z) => (dir === 1 ? z.type === 'supply' : z.type === 'demand'))
        .map((z) => dir * ((dir === 1 ? z.low : z.high) - entry)),
    )
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const snapped: [boolean, boolean, boolean] = [false, false, false];
  const dist = ex.tpR.map((r) => r * risk) as [number, number, number];
  if (ex.snapToLevels) {
    for (let i = 0; i < 3; i++) {
      const base = dist[i]!;
      const lv = opposing.find((d) => d - 0.1 * atr >= base * 0.8 && d - 0.1 * atr < base);
      if (lv !== undefined) {
        const cand = lv - 0.1 * atr;
        if (i === 0 || cand > dist[i - 1]! * 1.05) {
          dist[i] = cand;
          snapped[i] = true;
        }
      }
    }
  }
  const rr = dist.map((d) => Math.round((d / risk) * 100) / 100) as [number, number, number];
  if (rr[1] < s.filters.minRR) gates.push({ key: 'risk_reward', params: { rr: rr[1], min: s.filters.minRR } });
  const spreadPct = (100 * spread) / risk;
  if (spreadPct > s.filters.maxSpreadPctOfRisk)
    gates.push({ key: 'spread_too_wide', params: { pct: Math.round(spreadPct * 10) / 10, max: s.filters.maxSpreadPctOfRisk } });

  const bar = TF_SECONDS[x.entryTf];
  return {
    gates,
    plan: {
      dir,
      entryTf: x.entryTf,
      entry,
      sl: entry - dir * risk,
      tp: dist.map((d) => entry + dir * d) as [number, number, number],
      rr,
      risk,
      spread,
      atr,
      slBasis,
      ...(zone && { zone }),
      tpSnapped: snapped,
      issuedAt: x.now,
      validUntil: x.now + ex.validityBars * bar,
      expiresAt: x.now + ex.maxHoldBars * bar,
      chaseLimit: entry + dir * 0.5 * risk,
    },
  };
}

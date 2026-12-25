import { describe, expect, it } from 'vitest';
import { buildPlan, clonePreset, computeFeatures, strategySchema, type Candle } from '../src/index.ts';

/** Boom-like series: steady drift down with a spike every 10 candles, then a long quiet stretch. */
function series(quiet: number): Candle[] {
  const out: Candle[] = [];
  let p = 1000;
  for (let i = 0; i < 360; i++) {
    const spike = i < 360 - quiet && i % 10 === 0;
    const close = p + (spike ? 9 : -1);
    out.push({ time: i * 60, open: p, high: Math.max(p, close), low: Math.min(p, close), close });
    p = close;
  }
  return out;
}

describe('stop distance', () => {
  const risk = (quiet: number, steady: boolean) => {
    const s = clonePreset('balanced');
    s.exits.steadyAtr = steady;
    const c = series(quiet);
    const f = computeFeatures('M1', c, s)!;
    const last = c[c.length - 1]!.close;
    return buildPlan({ dir: 1, entryTf: 'M1', bid: last - 0.01, ask: last + 0.01, now: 0, entryF: f, setupF: f }, s).plan!.risk;
  };

  it('does not shrink because no spike arrived lately', () => {
    // Raw ATR: the same market looks about half as risky after a quiet hour.
    expect(risk(60, false)).toBeLessThan(0.65 * risk(0, false));
    expect(risk(60, true)).toBeGreaterThan(0.75 * risk(0, true));
    expect(risk(60, true)).toBeGreaterThan(1.3 * risk(60, false));
  });

  it('never makes the stop tighter than the plain ATR stop', () => {
    for (const q of [0, 20, 40, 80]) expect(risk(q, true)).toBeGreaterThanOrEqual(risk(q, false) - 1e-9);
  });
});

describe('strategy schema', () => {
  it('rejects issuing signals below the medium level', () => {
    const s = clonePreset('balanced');
    s.scoring.minScore = 65;
    expect(strategySchema.safeParse(s).success).toBe(false);
    s.scoring.levels.medium = 65;
    expect(strategySchema.safeParse(s).success).toBe(true);
  });
});

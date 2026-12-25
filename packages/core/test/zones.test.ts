import { describe, expect, it } from 'vitest';
import { buildPlan, clonePreset, computeFeatures, strategySchema, zoneAt, type Candle, type TfFeatures, type Zone } from '../src/index.ts';

/** Quiet two-way candles around 1000, enough to produce features. */
const candles: Candle[] = Array.from({ length: 120 }, (_, i) => {
  const open = 1000 + (i % 2 ? 1 : 0);
  const close = 1000 + (i % 2 ? 0 : 1);
  return { time: i * 300, open, high: 1001.5, low: 999.5, close };
});
const base = computeFeatures('M5', candles, clonePreset('hunter'))!;
const zone = (type: Zone['type'], low: number, high: number, tests = 1): Zone => ({ type, low, high, time: 0, tests });
const withZones = (tf: TfFeatures['tf'], zones: Zone[]): TfFeatures => ({ ...base, tf, zones, levels: [] });
const plan = (dir: 1 | -1, price: number, higher: TfFeatures[], tweak: (s: ReturnType<typeof clonePreset>) => void = () => {}) => {
  const s = clonePreset('hunter');
  tweak(s);
  return buildPlan({ dir, entryTf: 'M5', bid: price, ask: price, now: 0, entryF: base, setupF: higher[0]!, higher }, s);
};

describe('zone hunting', () => {
  it('finds the zone price is in, on the right side only, and prefers the smaller risk', () => {
    const h = [withZones('M15', [zone('demand', 990, 1001), zone('supply', 990, 1001)]), withZones('H1', [zone('demand', 996, 1002, 3)])];
    expect(zoneAt(h, 1, 1000, 50)).toEqual({ tf: 'H1', low: 996, high: 1002, tests: 3 });
    expect(zoneAt(h, -1, 1000, 50)).toMatchObject({ tf: 'M15', low: 990, high: 1001 });
    expect(zoneAt(h, 1, 1003, 50)).toBeNull();
    expect(zoneAt(h, 1, 989, 50)).toBeNull();
    expect(zoneAt(h, 1, 1000, 3)).toBeNull();
  });

  for (const dir of [1, -1] as const) {
    const z = dir === 1 ? zone('demand', 996, 1001) : zone('supply', 999, 1004);
    it(`puts the stop behind the zone and targets at the configured multiples (dir ${dir})`, () => {
      const { plan: p, gates } = plan(dir, 1000, [withZones('M15', [z])]);
      expect(gates.map((g) => g.key)).not.toContain('no_zone');
      expect(p!.slBasis).toBe('zone');
      expect(p!.zone).toMatchObject({ tf: 'M15', low: z.low, high: z.high });
      if (dir === 1) expect(p!.sl).toBeLessThan(z.low);
      else expect(p!.sl).toBeGreaterThan(z.high);
      expect(p!.rr).toEqual(clonePreset('hunter').exits.tpR);
    });
  }

  it('blocks entries outside a zone, and other modes are unaffected', () => {
    const none = [withZones('M15', [])];
    expect(plan(1, 1000, none).gates.map((g) => g.key)).toContain('no_zone');
    const s = clonePreset('balanced');
    const r = buildPlan({ dir: 1, entryTf: 'M5', bid: 1000, ask: 1000, now: 0, entryF: base, setupF: none[0]! }, s);
    expect(r.gates.map((g) => g.key)).not.toContain('no_zone');
    expect(r.plan!.zone).toBeUndefined();
  });

  it('settings saved before zone options existed still load, with them off', () => {
    const old = JSON.parse(JSON.stringify(clonePreset('balanced')));
    delete old.filters.requireZone;
    delete old.exits.slBehindZone;
    expect(strategySchema.parse(old)).toEqual(clonePreset('balanced'));
  });
});

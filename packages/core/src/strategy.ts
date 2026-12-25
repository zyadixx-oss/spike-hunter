import { z } from 'zod';

const tf = z.enum(['M1', 'M5', 'M15', 'M30', 'H1']);
const period = (min: number, max: number) => z.number().int().min(min).max(max);
const weight = z.number().min(0).max(100);

export const strategySchema = z
  .object({
    mode: z.enum(['conservative', 'balanced', 'aggressive', 'hunter']),
    entryTimeframes: z.array(z.enum(['M1', 'M5', 'M15'])).min(1).max(3),
    indicators: z.object({
      rsiFast: period(2, 50),
      rsiSlow: period(2, 100),
      ema1: period(2, 100),
      ema2: period(3, 150),
      ema3: period(5, 250),
      ema4: period(10, 300),
      macdFast: period(2, 50),
      macdSlow: period(3, 100),
      macdSignal: period(2, 50),
      bbPeriod: period(5, 100),
      bbMult: z.number().min(0.5).max(5),
      stochRsiPeriod: period(2, 50),
      stochPeriod: period(2, 50),
      stochK: period(1, 20),
      stochD: period(1, 20),
      atrPeriod: period(2, 100),
      adxPeriod: period(2, 50),
      cciPeriod: period(3, 100),
      pivotLeft: period(1, 10),
      pivotRight: period(1, 10),
    }),
    thresholds: z.object({
      /** Values are expressed for BUY; SELL uses the mirrored value (100 - x or -x). */
      rsiOversold: z.number().min(5).max(50),
      stochOversold: z.number().min(1).max(50),
      cciExtreme: z.number().min(20).max(400),
      adxStrong: z.number().min(10).max(80),
      zoneAtr: z.number().min(0.1).max(5),
    }),
    weights: z.object({
      trend: weight,
      rsi: weight,
      stochRsi: weight,
      cci: weight,
      macd: weight,
      bollinger: weight,
      structure: weight,
      zones: weight,
      patterns: weight,
      volatility: weight,
      ticks: weight,
    }),
    scoring: z.object({
      minScore: z.number().min(1).max(100),
      watchScore: z.number().min(0).max(100),
      levels: z.object({
        veryStrong: z.number().min(1).max(100),
        strong: z.number().min(1).max(100),
        medium: z.number().min(1).max(100),
      }),
    }),
    filters: z.object({
      blockCounterTrend: z.boolean(),
      /** HTF bias (-1..1, signed toward the trade) below which entries are blocked. */
      counterTrendLimit: z.number().min(-1).max(1),
      minRR: z.number().min(0.2).max(10),
      maxSpreadPctOfRisk: z.number().min(0.5).max(100),
      minTicksAfterSpike: z.number().int().min(0).max(2000),
      cooldownMinutes: z.number().min(0).max(1440),
      duplicateAtr: z.number().min(0).max(5),
      /** Enter only while price is inside an unbroken demand (BUY) or supply (SELL) zone of a higher timeframe. */
      requireZone: z.boolean().default(false),
    }),
    exits: z.object({
      slAtr: z.number().min(0.3).max(20),
      slAtrMin: z.number().min(0.2).max(20),
      slAtrMax: z.number().min(0.3).max(30),
      /** Size stops from the larger of the current ATR and its long-run average, so quiet stretches do not produce tight stops. */
      steadyAtr: z.boolean(),
      structureBufferAtr: z.number().min(0).max(3),
      /** Put the stop behind the zone the entry is based on instead of behind the nearest swing. */
      slBehindZone: z.boolean().default(false),
      tpR: z.tuple([z.number().min(0.1).max(50), z.number().min(0.1).max(50), z.number().min(0.1).max(50)]),
      partials: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100), z.number().min(0).max(100)]),
      snapToLevels: z.boolean(),
      /**
       * How targets fill when a spike jumps past them. 'level' = exactly at the target (conservative),
       * 'market' = at the first quoted price after the jump. The choice changes results a lot.
       */
      tpFill: z.enum(['level', 'market']),
      breakevenAfterTp1: z.boolean(),
      exitOnOppositeStructure: z.boolean(),
      validityBars: z.number().int().min(1).max(100),
      maxHoldBars: z.number().int().min(1).max(1000),
    }),
    spike: z.object({
      window: z.number().int().min(100).max(3000),
      zThreshold: z.number().min(2).max(100),
      sizeMultiple: z.number().min(1).max(500),
    }),
  })
  .superRefine((s, ctx) => {
    const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    const { indicators: i, scoring: c, exits: e } = s;
    if (!(i.ema1 < i.ema2 && i.ema2 < i.ema3 && i.ema3 < i.ema4)) bad(['indicators', 'ema1'], 'EMA periods must be increasing');
    if (i.macdFast >= i.macdSlow) bad(['indicators', 'macdFast'], 'MACD fast must be smaller than slow');
    if (Object.values(s.weights).reduce((a, b) => a + b, 0) <= 0) bad(['weights'], 'At least one weight must be positive');
    if (!(c.levels.medium < c.levels.strong && c.levels.strong < c.levels.veryStrong)) bad(['scoring', 'levels'], 'Levels must be increasing');
    if (c.minScore < c.levels.medium) bad(['scoring', 'minScore'], 'Minimum score must not be below the medium level');
    if (c.watchScore > c.minScore) bad(['scoring', 'watchScore'], 'Watch score must not exceed the minimum score');
    if (!(e.slAtrMin <= e.slAtr && e.slAtr <= e.slAtrMax)) bad(['exits', 'slAtr'], 'SL ATR must lie between its min and max');
    if (!(e.tpR[0] < e.tpR[1] && e.tpR[1] < e.tpR[2])) bad(['exits', 'tpR'], 'Targets must be increasing');
    if (Math.abs(e.partials[0] + e.partials[1] + e.partials[2] - 100) > 1e-6) bad(['exits', 'partials'], 'Partials must add up to 100');
    if (new Set(s.entryTimeframes).size !== s.entryTimeframes.length) bad(['entryTimeframes'], 'Duplicate timeframe');
  });

export type StrategyConfig = z.infer<typeof strategySchema>;
export type StrategyMode = StrategyConfig['mode'];
export type WeightKey = keyof StrategyConfig['weights'];
export const STRATEGY_MODES: readonly StrategyMode[] = ['conservative', 'balanced', 'aggressive', 'hunter'];
export { tf as timeframeSchema };

const balanced: StrategyConfig = {
  mode: 'balanced',
  entryTimeframes: ['M1', 'M5'],
  indicators: {
    rsiFast: 6,
    rsiSlow: 14,
    ema1: 9,
    ema2: 21,
    ema3: 50,
    ema4: 200,
    macdFast: 12,
    macdSlow: 26,
    macdSignal: 9,
    bbPeriod: 20,
    bbMult: 2,
    stochRsiPeriod: 14,
    stochPeriod: 14,
    stochK: 3,
    stochD: 3,
    atrPeriod: 14,
    adxPeriod: 14,
    cciPeriod: 20,
    pivotLeft: 3,
    pivotRight: 3,
  },
  thresholds: { rsiOversold: 30, stochOversold: 20, cciExtreme: 100, adxStrong: 30, zoneAtr: 1 },
  weights: {
    trend: 16,
    rsi: 14,
    stochRsi: 8,
    cci: 6,
    macd: 8,
    bollinger: 10,
    structure: 12,
    zones: 12,
    patterns: 5,
    volatility: 5,
    ticks: 4,
  },
  scoring: { minScore: 75, watchScore: 62, levels: { veryStrong: 90, strong: 80, medium: 70 } },
  filters: {
    blockCounterTrend: true,
    counterTrendLimit: -0.35,
    minRR: 1.5,
    maxSpreadPctOfRisk: 15,
    minTicksAfterSpike: 10,
    cooldownMinutes: 15,
    duplicateAtr: 0.5,
    requireZone: false,
  },
  exits: {
    // A single spike is many times larger than one M1 ATR, so tight targets get jumped and the excess
    // is lost under 'level' fills. Wider stops and targets keep that structural cost smaller.
    slAtr: 3,
    slAtrMin: 2,
    slAtrMax: 5,
    steadyAtr: true,
    structureBufferAtr: 0.25,
    slBehindZone: false,
    tpR: [1.5, 3, 6],
    partials: [40, 30, 30],
    snapToLevels: true,
    tpFill: 'level',
    breakevenAfterTp1: true,
    exitOnOppositeStructure: false,
    validityBars: 5,
    maxHoldBars: 60,
  },
  spike: { window: 600, zThreshold: 8, sizeMultiple: 10 },
};

export const PRESETS: Record<StrategyMode, StrategyConfig> = {
  balanced,
  conservative: {
    ...balanced,
    mode: 'conservative',
    entryTimeframes: ['M1', 'M5'],
    scoring: { ...balanced.scoring, minScore: 82, watchScore: 70 },
    filters: { ...balanced.filters, counterTrendLimit: 0, minRR: 2, maxSpreadPctOfRisk: 8, cooldownMinutes: 30 },
    exits: { ...balanced.exits, slAtr: 4, slAtrMin: 2.5, slAtrMax: 6, tpR: [2, 4, 8], exitOnOppositeStructure: true },
  },
  aggressive: {
    ...balanced,
    mode: 'aggressive',
    entryTimeframes: ['M1', 'M5', 'M15'],
    scoring: { ...balanced.scoring, minScore: 70, watchScore: 55 },
    filters: { ...balanced.filters, blockCounterTrend: false, counterTrendLimit: -1, minRR: 1, maxSpreadPctOfRisk: 25, cooldownMinutes: 5 },
    exits: { ...balanced.exits, slAtr: 2, slAtrMin: 1.5, slAtrMax: 3.5, tpR: [1, 2, 4] },
  },
  // Waits for price to come back into a higher-timeframe zone, risks what lies behind it and aims far.
  hunter: {
    ...balanced,
    mode: 'hunter',
    entryTimeframes: ['M5', 'M15'],
    weights: { ...balanced.weights, zones: 24, structure: 16, trend: 12, rsi: 12 },
    scoring: { ...balanced.scoring, minScore: 70, watchScore: 55 },
    filters: { ...balanced.filters, blockCounterTrend: false, counterTrendLimit: -1, minRR: 5, cooldownMinutes: 30, requireZone: true },
    exits: { ...balanced.exits, slBehindZone: true, slAtr: 3, slAtrMin: 2, slAtrMax: 6, tpR: [3, 8, 20], partials: [30, 30, 40], snapToLevels: false, maxHoldBars: 288 },
  },
};

export const clonePreset = (mode: StrategyMode): StrategyConfig => JSON.parse(JSON.stringify(PRESETS[mode])) as StrategyConfig;

/** Short deterministic fingerprint, stored with every signal so results stay attributable. */
export function strategyHash(s: StrategyConfig): string {
  const str = stable(s);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

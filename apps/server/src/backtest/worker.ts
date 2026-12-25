import { parentPort, workerData } from 'node:worker_threads';
import { runBacktest, strategyHash, type BacktestVariantResult, type Candle, type Kind, type StrategyConfig } from '@spike/core';

export interface WorkerInput {
  symbol: string;
  kind: Kind;
  from: number;
  to: number;
  inSampleShare: number;
  costs: { spreadRel: number; slippageSpreads: number; latencyTicks: number };
  warmup: Candle[];
  data: { mode: 'ticks'; epochs: Float64Array; prices: Float64Array } | { mode: 'candles'; candles: Candle[] };
  variant: { label: string; strategy: StrategyConfig };
}

const x = workerData as WorkerInput;
const r = runBacktest({ ...x, strategy: x.variant.strategy, onProgress: (p) => parentPort!.postMessage({ type: 'progress', p }) });
const result: BacktestVariantResult = {
  label: x.variant.label,
  strategyHash: strategyHash(x.variant.strategy),
  points: r.points,
  evaluations: r.evaluations,
  scoreHistogram: r.scoreHistogram,
  splitAt: r.splitAt,
  all: r.all,
  inSample: r.inSample,
  outOfSample: r.outOfSample,
  crossing: r.crossing,
  missed: r.missed,
  equity: r.equity,
  baseline: r.baseline,
  calibration: r.calibration,
  trades: r.trades.map((t) => ({
    side: t.side, entryTf: t.entryTf, score: t.score, openedAt: t.openedAt, closedAt: t.closedAt, entry: t.entry, sl: t.sl, tp: t.tp, exit: t.exit,
    tpHit: t.tpHit, reason: t.reason, r: t.r, sample: t.sample,
  })),
};
parentPort!.postMessage({ type: 'done', result, spikes: r.spikes });

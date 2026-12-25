import { EventEmitter } from 'node:events';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { strategySchema, type BacktestDto, type BacktestRequestDto, type BacktestVariantResult, type ServerMessage } from '@spike/core';
import { config } from '../config.ts';
import { deleteBacktest, getBacktest, insertBacktest, updateBacktest } from '../db/repo.ts';
import type { DerivClient } from '../deriv/client.ts';
import type { HistoryStore } from '../deriv/history.ts';
import { errMsg, log, nowSec } from '../log.ts';
import type { MarketMonitor } from '../market/monitor.ts';
import type { WorkerInput } from './worker.ts';

export const backtestRequestSchema = z
  .object({
    symbol: z.string().regex(/^\w{2,30}$/),
    from: z.number().int().positive(),
    to: z.number().int().positive(),
    data: z.enum(['auto', 'ticks', 'candles']),
    inSampleShare: z.number().min(0.2).max(0.9),
    spread: z.number().min(0).max(1e6).nullable(),
    slippageSpreads: z.number().min(0).max(20),
    latencyTicks: z.number().int().min(0).max(60),
    variants: z.array(z.object({ label: z.string().min(1).max(60), strategy: strategySchema })).min(1).max(5),
  })
  .refine((r) => r.to - r.from >= 6 * 3600, { path: ['to'], message: 'The period must be at least 6 hours' });

const MAX_CANDLE_DAYS = 180;
const MAX_QUEUE = 10;
/** 400 closed H1 candles, the same window the live engine uses, plus slack for holes. */
const WARMUP_SEC = 410 * 3600;

interface Job {
  id: string;
  name: string;
  request: BacktestRequestDto;
  cancelled: boolean;
  workers: Set<Worker>;
}

export class BacktestError extends Error {}

export class BacktestRunner extends EventEmitter<{ message: [ServerMessage] }> {
  private queue: Job[] = [];
  private current: Job | null = null;
  private readonly client: DerivClient;
  private readonly history: HistoryStore;
  private readonly monitor: MarketMonitor;

  constructor(client: DerivClient, history: HistoryStore, monitor: MarketMonitor) {
    super();
    this.client = client;
    this.history = history;
    this.monitor = monitor;
  }

  async submit(req: BacktestRequestDto): Promise<BacktestDto> {
    const meta = this.monitor.meta(req.symbol);
    if (!meta) throw new BacktestError('Unknown or unavailable market');
    const now = Math.floor(this.client.now()) - 60;
    const r = { ...req, to: Math.min(req.to, now) };
    const days = (r.to - r.from) / 86400;
    if (r.to - r.from < 6 * 3600) throw new BacktestError('The period must be at least 6 hours and lie in the past');
    if (r.data === 'auto') r.data = days <= Math.min(14, config.BACKTEST_MAX_TICK_DAYS) ? 'ticks' : 'candles';
    const max = r.data === 'ticks' ? config.BACKTEST_MAX_TICK_DAYS : MAX_CANDLE_DAYS;
    if (days > max + 0.01) throw new BacktestError(`At most ${max} days are allowed with ${r.data} data`);
    if (r.from < now - 330 * 86400) throw new BacktestError('Deriv does not serve intraday history that old');
    if (this.queue.length >= MAX_QUEUE) throw new BacktestError('Too many backtests are queued');
    const dto = await insertBacktest(nowSec(), meta.name, meta.decimals, r);
    this.queue.push({ id: dto.id, name: meta.name, request: r, cancelled: false, workers: new Set() });
    void this.pump();
    return dto;
  }

  async cancel(id: string): Promise<boolean> {
    const q = this.queue.findIndex((j) => j.id === id);
    if (q >= 0) {
      this.queue.splice(q, 1);
      await this.report(id, 'cancelled', 0);
      return true;
    }
    if (this.current?.id !== id) return false;
    this.current.cancelled = true;
    for (const w of this.current.workers) void w.terminate();
    return true;
  }

  async remove(id: string): Promise<void> {
    await this.cancel(id);
    await deleteBacktest(id);
  }

  private async pump(): Promise<void> {
    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;
    this.current = job;
    try {
      await this.run(job);
    } catch (e) {
      if (job.cancelled) await this.report(job.id, 'cancelled', 0);
      else {
        log.warn({ id: job.id, err: errMsg(e) }, 'backtest failed');
        await updateBacktest(job.id, 'failed', 0, { error: errMsg(e), finishedAt: nowSec() }).catch(() => {});
        this.emit('message', { type: 'backtest', id: job.id, status: 'failed', progress: 0 });
      }
    } finally {
      this.current = null;
      void this.pump();
    }
  }

  private last = 0;
  private async report(id: string, status: BacktestDto['status'], progress: number, force = true): Promise<void> {
    const now = Date.now();
    if (!force && now - this.last < 500) return;
    this.last = now;
    this.emit('message', { type: 'backtest', id, status, progress });
    await updateBacktest(id, status, progress, status === 'cancelled' ? { finishedAt: nowSec() } : {}).catch(() => {});
  }

  private async run(job: Job): Promise<void> {
    const { request: r, id } = job;
    const meta = this.monitor.meta(r.symbol)!;
    await this.report(id, 'loading', 0);
    const warmup = await this.history.m1(r.symbol, r.from - WARMUP_SEC, r.from);
    if (job.cancelled) throw new Error('cancelled');

    let data: WorkerInput['data'];
    let missing: number | null = null;
    let refPrice: number;
    if (r.data === 'ticks') {
      const cap = r.to - r.from + 2;
      const epochs = new Float64Array(cap);
      const prices = new Float64Array(cap);
      let n = 0;
      await this.history.load(
        r.symbol, r.from, r.to,
        (ticks, i, total) => {
          for (const t of ticks) {
            if (n >= cap || (n > 0 && t.epoch <= epochs[n - 1]!)) continue;
            epochs[n] = t.epoch;
            prices[n++] = t.quote;
          }
          void this.report(id, 'loading', (i + 1) / total, false);
        },
        () => job.cancelled,
      );
      if (n < 1000) throw new Error('Deriv returned too few ticks for this period');
      missing = Math.max(0, r.to - r.from + 1 - n);
      data = { mode: 'ticks', epochs: epochs.slice(0, n), prices: prices.slice(0, n) };
      refPrice = prices[n - 1]!;
    } else {
      const candles = await this.history.m1(r.symbol, r.from, r.to, (p) => void this.report(id, 'loading', p, false));
      if (candles.length < 300) throw new Error('Deriv returned too few candles for this period');
      data = { mode: 'candles', candles };
      refPrice = candles[candles.length - 1]!.close;
    }
    if (job.cancelled) throw new Error('cancelled');

    const spreadRel = r.spread !== null ? r.spread / refPrice : this.monitor.spreadRel(r.symbol);
    if (spreadRel === null) throw new Error('No live spread observed yet; enter one manually');

    await this.report(id, 'running', 0);
    const shares = r.variants.map(() => 0);
    const results: BacktestVariantResult[] = new Array(r.variants.length);
    let spikes: BacktestDto['spikes'] = null;
    let next = 0;
    // Leave cores free for the live engine.
    const lanes = Math.max(1, Math.min(r.variants.length, availableParallelism() - 1, 4));
    await Promise.all(
      Array.from({ length: lanes }, async () => {
        while (next < r.variants.length && !job.cancelled) {
          const i = next++;
          const out = await this.runWorker(job, {
            symbol: r.symbol, kind: meta.kind, from: r.from, to: r.to, inSampleShare: r.inSampleShare,
            costs: { spreadRel, slippageSpreads: r.slippageSpreads, latencyTicks: r.latencyTicks },
            warmup, data, variant: r.variants[i]!,
          }, (p) => {
            shares[i] = p;
            void this.report(id, 'running', shares.reduce((a, b) => a + b, 0) / shares.length, false);
          });
          results[i] = out.result;
          if (r.data === 'ticks') spikes ??= out.spikes;
        }
      }),
    );
    if (job.cancelled) throw new Error('cancelled');
    await updateBacktest(id, 'done', 1, { finishedAt: nowSec(), result: { mode: r.data, spreadUsed: spreadRel * refPrice, missingTicks: missing, spikes, results } });
    this.emit('message', { type: 'backtest', id, status: 'done', progress: 1 });
  }

  private runWorker(job: Job, input: WorkerInput, onProgress: (p: number) => void): Promise<{ result: BacktestVariantResult; spikes: BacktestDto['spikes'] }> {
    const dev = import.meta.url.endsWith('.ts');
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL(dev ? './worker.ts' : './worker.js', import.meta.url), {
        workerData: input,
        ...(dev ? { execArgv: ['--import', 'tsx'] } : {}),
      });
      job.workers.add(w);
      const done = () => job.workers.delete(w);
      w.on('message', (m) => {
        if (m.type === 'progress') onProgress(m.p);
        else if (m.type === 'done') resolve({ result: m.result, spikes: m.spikes });
      });
      w.on('error', (e) => {
        done();
        reject(e);
      });
      w.on('exit', (code) => {
        done();
        reject(new Error(job.cancelled ? 'cancelled' : `Backtest worker stopped (${code})`));
      });
    });
  }

  get(id: string): Promise<BacktestDto | null> {
    return getBacktest(id);
  }
}

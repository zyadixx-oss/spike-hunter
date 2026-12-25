import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { Candle, Tick } from '@spike/core';
import { pool } from '../db/pool.ts';
import { MAX_COUNT, type DerivClient } from './client.ts';
import type { Priority } from './limiter.ts';

const zip = promisify(gzip);
const unzip = promisify(gunzip);

/** 45 chunks a day; below the 2000-tick cap at one tick per second. */
export const CHUNK_SEC = 1920;
export const chunkStart = (epoch: number): number => epoch - (epoch % CHUNK_SEC);

export interface TickArrays {
  epochs: Float64Array;
  prices: Float64Array;
}

/** Offsets (uint16) followed by prices (float64), gzip-compressed. */
export async function encodeChunk(start: number, ticks: readonly Tick[]): Promise<Buffer> {
  const n = ticks.length;
  const buf = Buffer.alloc(n * 10);
  ticks.forEach((t, i) => {
    buf.writeUInt16LE(t.epoch - start, i * 2);
    buf.writeDoubleLE(t.quote, n * 2 + i * 8);
  });
  return zip(buf);
}

export async function decodeChunk(start: number, data: Buffer): Promise<Tick[]> {
  const buf = await unzip(data);
  const n = buf.length / 10;
  const out: Tick[] = new Array(n);
  for (let i = 0; i < n; i++) out[i] = { epoch: start + buf.readUInt16LE(i * 2), quote: buf.readDoubleLE(n * 2 + i * 8) };
  return out;
}

export class HistoryStore {
  private readonly client: DerivClient;
  constructor(client: DerivClient) {
    this.client = client;
  }

  /** Loads real ticks chunk by chunk, downloading only what is not cached yet. */
  async load(
    symbol: string,
    from: number,
    to: number,
    onChunk: (ticks: Tick[], index: number, total: number, cached: boolean) => void | Promise<void>,
    shouldStop: () => boolean = () => false,
    priority: Priority = 'bulk',
  ): Promise<void> {
    const starts: number[] = [];
    for (let s = chunkStart(from); s <= to; s += CHUNK_SEC) starts.push(s);
    let emitted = 0;
    // One day at a time: bounded memory, in-order delivery, parallel downloads inside the batch.
    const batch = 45;
    for (let b = 0; b < starts.length && !shouldStop(); b += batch) {
      const slice = starts.slice(b, b + batch);
      const { rows } = await pool.query<{ start_epoch: number; data: Buffer }>(
        'SELECT start_epoch, data FROM tick_chunks WHERE symbol=$1 AND start_epoch = ANY($2::bigint[])',
        [symbol, slice],
      );
      const hits = new Map(rows.map((r) => [r.start_epoch, r.data]));
      const results = new Map<number, Tick[]>();
      let next = 0;
      let flushing = Promise.resolve();
      const flush = () =>
        (flushing = flushing.then(async () => {
          for (;;) {
            const i = emitted;
            const s = starts[i];
            const ticks = s === undefined ? undefined : results.get(s);
            if (s === undefined || !ticks) return;
            results.delete(s);
            emitted++;
            const edge = i === 0 || i === starts.length - 1;
            await onChunk(edge ? ticks.filter((t) => t.epoch >= from && t.epoch <= to) : ticks, i, starts.length, hits.has(s));
          }
        }));
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          while (next < slice.length && !shouldStop()) {
            const s = slice[next++]!;
            const hit = hits.get(s);
            if (hit) results.set(s, await decodeChunk(s, hit));
            else {
              const ticks = await this.client.ticks(symbol, s, s + CHUNK_SEC - 1, priority);
              if (s + CHUNK_SEC + 5 < this.client.now()) await this.save(symbol, s, ticks);
              results.set(s, ticks);
            }
            await flush();
          }
        }),
      );
      await flushing;
    }
  }

  async save(symbol: string, start: number, ticks: readonly Tick[]): Promise<void> {
    if (!ticks.length) return;
    await pool.query('INSERT INTO tick_chunks (symbol, start_epoch, n, data) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [
      symbol, start, ticks.length, await encodeChunk(start, ticks),
    ]);
  }

  async prune(beforeEpoch: number): Promise<number> {
    return (await pool.query('DELETE FROM tick_chunks WHERE start_epoch < $1', [beforeEpoch])).rowCount ?? 0;
  }

  /** M1 candles in [from, to), paged backwards. */
  async m1(symbol: string, from: number, to: number, onProgress?: (share: number) => void): Promise<Candle[]> {
    const pages: Candle[][] = [];
    let end = to - 1;
    while (end >= from) {
      const page = (await this.client.candles(symbol, 'M1', MAX_COUNT, end, 'bulk')).filter((c) => c.time <= end && c.time >= from - 60);
      if (!page.length) break;
      pages.push(page);
      const first = page[0]!.time;
      onProgress?.(Math.min(1, (to - first) / (to - from)));
      if (first <= from || first > end) break;
      end = first - 1;
    }
    const seen = new Set<number>();
    return pages
      .reverse()
      .flat()
      .filter((c) => c.time >= from && c.time < to && !seen.has(c.time) && seen.add(c.time));
  }
}

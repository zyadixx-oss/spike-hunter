/**
 * Research report on real ticks:
 *  1. Does waiting longer make a spike more likely? (memoryless test)
 *  2. Do the signals beat clock-based entries with the same exits? (baseline test, per preset)
 *
 * Usage: npm run study -- [days=5] [SYMBOL,SYMBOL...]
 */
import { discoverMarkets, runBacktest, STRATEGY_MODES, clonePreset } from '@spike/core';
import { migrate } from '../db/migrate.ts';
import { pool } from '../db/pool.ts';
import { DerivClient } from '../deriv/client.ts';
import { HistoryStore } from '../deriv/history.ts';
import { config } from '../config.ts';

const days = Math.min(30, Math.max(1, Number(process.argv[2] ?? 5)));
const only = process.argv[3]?.split(',');
await migrate();
const client = new DerivClient({ url: config.DERIV_WS_URL, perMinute: config.DERIV_REQUESTS_PER_MINUTE, proxy: process.env.HTTPS_PROXY ?? process.env.https_proxy });
client.start();
await new Promise<void>((r) => client.once('up', r));
const history = new HistoryStore(client);
const to = Math.floor(client.now()) - 60;
const from = to - days * 86400;
const f = (x: number | null | undefined, d = 3) => (x === null || x === undefined ? '—' : x.toFixed(d));

console.log(`Period: last ${days} day(s) of real Deriv ticks\n`);
for (const m of discoverMarkets(await client.activeSymbols()).filter((x) => !only || only.includes(x.symbol))) {
  const epochs: number[] = [];
  const prices: number[] = [];
  await history.load(m.symbol, from, to, (t) => {
    for (const x of t) {
      epochs.push(x.epoch);
      prices.push(x.quote);
    }
  });
  const warmup = await history.m1(m.symbol, from - 410 * 3600, from);
  STRATEGY_MODES.forEach((mode, i) => {
    const r = runBacktest({
      symbol: m.symbol, kind: m.kind, strategy: clonePreset(mode), costs: { spreadRel: 1e-5, slippageSpreads: 0.2, latencyTicks: 1 },
      inSampleShare: 0.6, warmup, from, to, data: { mode: 'ticks', epochs, prices },
    });
    if (i === 0) {
      const t = r.spikes.memoryless;
      console.log(`${m.name}: ${r.spikes.count} spikes, one per ${f(r.spikes.gaps?.mean, 0)} ticks; memoryless p=${f(t?.pValue)} → ${t?.consistentWithMemoryless ? 'waiting does NOT raise the odds' : 'some dependence on waiting time'}`);
    }
    const b = r.baseline.all;
    console.log(`   ${mode.padEnd(12)} trades ${String(r.all.trades).padStart(4)}  win ${f(r.all.winRate, 2)}  avgR ${f(r.all.avgR)}  | clock-based entries avgR ${f(b?.baselineAvgR)}  p=${f(b?.pValue)} ${b?.beatsBaseline ? '✔ beats baseline' : '✘ no proven edge'}`);
  });
}
client.stop();
await pool.end();
process.exit(0);

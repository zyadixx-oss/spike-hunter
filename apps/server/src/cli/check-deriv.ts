/** Verifies the live connection end to end: discovery, history, streaming and candle parity. */
import { discoverMarkets, ticksToCandles, type Tick } from '@spike/core';
import { DerivClient } from '../deriv/client.ts';
import { sleep } from '../log.ts';

const url = process.env.DERIV_WS_URL ?? 'wss://api.derivws.com/trading/v1/options/ws/public';
const client = new DerivClient({ url, perMinute: 150, proxy: process.env.HTTPS_PROXY ?? process.env.https_proxy });
let failed = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${text}`);
};

client.start();
await new Promise<void>((resolve, reject) => {
  client.once('up', resolve);
  setTimeout(() => reject(new Error(`Could not connect to ${url}`)), 20_000);
});
check(true, `connected to ${url}`);

const markets = discoverMarkets(await client.activeSymbols());
check(markets.length > 0, `${markets.length} supported markets: ${markets.map((m) => m.symbol).join(', ')}`);

for (const m of markets) {
  const ticks = await client.latestTicks(m.symbol);
  const official = await client.candles(m.symbol, 'M1', 40);
  const mine = new Map(ticksToCandles(ticks, 'M1').slice(1, -1).map((c) => [c.time, c]));
  const both = official.filter((c) => mine.has(c.time));
  const same = both.filter((c) => {
    const x = mine.get(c.time)!;
    return x.open === c.open && x.high === c.high && x.low === c.low && x.close === c.close;
  });
  check(both.length >= 20 && same.length === both.length, `${m.name}: ${same.length}/${both.length} candles built from ticks match Deriv's own candles`);
}

const got = new Map<string, Tick[]>();
client.on('tick', (s, t) => got.set(s, [...(got.get(s) ?? []), t]));
await Promise.all(markets.map((m) => client.subscribeTicks(m.symbol)));
await sleep(6000);
for (const m of markets) {
  const v = got.get(m.symbol) ?? [];
  const last = v[v.length - 1];
  check(v.length >= 4 && !!last?.bid && !!last.ask, `${m.name}: ${v.length} live ticks in 6 s, last ${last?.quote} (spread ${last?.ask && last.bid ? (last.ask - last.bid).toFixed(m.decimals) : '?'})`);
}
console.log(`latency ${client.latencyMs} ms`);
client.stop();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);

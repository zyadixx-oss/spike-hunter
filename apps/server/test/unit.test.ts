import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgresql://unused@localhost/unused';
const { RateLimiter } = await import('../src/deriv/limiter.ts');
const { chunkStart, CHUNK_SEC, decodeChunk, encodeChunk } = await import('../src/deriv/history.ts');
const { MAX_COUNT } = await import('../src/deriv/client.ts');

describe('rate limiter', () => {
  it('keeps slots in reserve for live requests', async () => {
    const l = new RateLimiter(20, 5);
    for (let i = 0; i < 15; i++) await l.acquire('bulk');
    let bulk = false;
    void l.acquire('bulk').then(() => (bulk = true));
    for (let i = 0; i < 5; i++) await l.acquire('live');
    await new Promise((r) => setTimeout(r, 300));
    expect(bulk).toBe(false);
  });
  it('leaves room for a backtest while the background scan is running', async () => {
    const l = new RateLimiter(30, 10); // bulk cap 20, background cap 14
    for (let i = 0; i < 14; i++) await l.acquire('background');
    let background = false;
    void l.acquire('background').then(() => (background = true));
    const t = Date.now();
    for (let i = 0; i < 6; i++) await l.acquire('bulk');
    expect(Date.now() - t).toBeLessThan(150);
    await new Promise((r) => setTimeout(r, 300));
    expect(background).toBe(false);
  });
});

describe('tick chunks', () => {
  it('fit under the API limit at one tick per second and divide the day', () => {
    expect(CHUNK_SEC).toBeLessThan(MAX_COUNT);
    expect(86400 % CHUNK_SEC).toBe(0);
  });
  it('round-trip losslessly', async () => {
    const start = chunkStart(1_798_184_090);
    const ticks = Array.from({ length: 1000 }, (_, i) => ({ epoch: start + i, quote: 9709.67734 - i * 0.00001 }));
    expect(await decodeChunk(start, await encodeChunk(start, ticks))).toEqual(ticks);
  });
});

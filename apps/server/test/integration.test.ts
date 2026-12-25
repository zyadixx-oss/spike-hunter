import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { clonePreset, type FeedStatus, type RadarRow, type ServerMessage, type SettingsDto, type SignalDto } from '@spike/core';
import { FakeDeriv } from './fake-deriv.ts';

/** Needs a disposable PostgreSQL database: TEST_DATABASE_URL=postgresql://... */
const DB = process.env.TEST_DATABASE_URL;
const PORT = 4555;
const base = `http://127.0.0.1:${PORT}`;
const TOKEN = 'integration-token';
const root = fileURLToPath(new URL('..', import.meta.url));

describe.skipIf(!DB)('server against a replayed feed', () => {
  let deriv: FakeDeriv;
  let proc: ChildProcess;
  let db: pg.Client;
  const messages: ServerMessage[] = [];
  let ws: WebSocket;

  const get = async <T>(path: string): Promise<T> => (await fetch(base + path)).json() as Promise<T>;
  const send = (method: string, path: string, body?: unknown, token = TOKEN) =>
    fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const until = async <T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms: number, what: string): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      try {
        const v = await fn();
        if (v) return v;
      } catch {
        /* server not up yet */
      }
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const start = () => {
    proc = spawn('npx', ['tsx', 'src/index.ts'], {
      cwd: root,
      detached: true,
      stdio: process.env.TEST_VERBOSE ? 'inherit' : 'ignore',
      env: { ...process.env, DATABASE_URL: DB, DERIV_WS_URL: deriv.url, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_TOKEN: TOKEN, BACKFILL_DAYS: '0', NODE_ENV: 'test', LOG_LEVEL: 'warn', HTTPS_PROXY: '', https_proxy: '' },
    });
  };
  const stop = async (sig: NodeJS.Signals) => {
    const gone = new Promise((r) => proc.once('exit', r));
    process.kill(-proc.pid!, sig);
    await gone;
  };
  const status = () => get<FeedStatus>('/api/status');
  const listen = async () => {
    ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.on('message', (m) => messages.push(JSON.parse(m.toString())));
    await new Promise((r) => ws.once('open', r));
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: DB });
    await db.connect();
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    deriv = new FakeDeriv(600);
    start();
    await until(async () => (await status()).state === 'live', 40_000, 'live feed');
    await listen();
  }, 60_000);
  afterAll(async () => {
    ws?.close();
    if (proc?.exitCode === null) await stop('SIGTERM');
    deriv?.close();
    await db?.end();
  });

  it('serves the radar with the real price and spread', async () => {
    const [row] = await get<RadarRow[]>('/api/radar');
    expect(row!.symbol).toBe('BOOM500');
    expect(row!.ask! - row!.bid!).toBeCloseTo(0.06, 6);
    expect(deriv.ticks.some((t) => t.quote === row!.price)).toBe(true);
    expect(row!.stale).toBe(false);
  });

  it('protects every state-changing route', async () => {
    for (const [m, p] of [['PUT', '/api/settings/mode'], ['POST', '/api/backtests'], ['POST', '/api/paper/reset'], ['POST', '/api/telegram/test'], ['PUT', '/api/settings/alerts']] as const) {
      expect((await send(m, p, {}, '')).status).toBe(401);
      expect((await send(m, p, {}, 'wrong')).status).toBe(401);
      expect((await send(m, p, {})).status).toBe(400); // authorised, but the body is invalid
    }
  });

  let signal: SignalDto;
  it('issues a signal on candle close, stores it first and streams it', async () => {
    const s = clonePreset('aggressive');
    s.entryTimeframes = ['M1'];
    s.scoring.minScore = 5;
    s.scoring.levels.medium = 5;
    s.scoring.watchScore = 1;
    s.filters = { ...s.filters, minRR: 0.2, maxSpreadPctOfRisk: 100, minTicksAfterSpike: 0, cooldownMinutes: 0 };
    expect((await send('PUT', '/api/settings/strategies/aggressive', s)).status).toBe(200);
    expect(((await (await send('PUT', '/api/settings/mode', { mode: 'aggressive' })).json()) as SettingsDto).activeMode).toBe('aggressive');
    const m = await until(() => messages.find((x) => x.type === 'signal' && x.event === 'OPENED'), 75_000, 'a signal');
    signal = (m as Extract<ServerMessage, { type: 'signal' }>).signal;
    expect(signal).toMatchObject({ symbol: 'BOOM500', side: 'BUY', status: 'OPEN', mode: 'aggressive' });
    expect(signal.issuedAt % 60).toBeLessThan(3);
    expect((await get<SignalDto>(`/api/signals/${signal.id}`)).fill).toBe(signal.fill);
    const paper = await db.query('SELECT risk_amount FROM paper_trades WHERE signal_id=$1', [signal.id]);
    expect(paper.rows[0].risk_amount).toBeCloseTo(100);
    expect(messages.some((x) => x.type === 'alert' && x.alert.type === 'SIGNAL')).toBe(true);
  }, 90_000);

  it('the database refuses to rewrite history', async () => {
    const refuse = (sql: string) => expect(db.query(sql, sql.includes('$1') ? [signal.id] : [])).rejects.toThrow();
    await refuse('UPDATE signals SET score = 99 WHERE id = $1');
    await refuse(`UPDATE signals SET fill = fill * 0.9 WHERE id = $1`);
    await refuse('DELETE FROM signals WHERE id = $1');
    await refuse('UPDATE signal_events SET r = 5 WHERE signal_id = $1');
    await refuse('TRUNCATE signals CASCADE');
    await db.query('BEGIN');
    await db.query(`UPDATE signals SET status='CLOSED', closed_at=last_epoch, exit_price=fill, close_reason='EXPIRED', realized_r=-1 WHERE id=$1`, [signal.id]);
    await refuse('UPDATE signals SET realized_r = 3 WHERE id = $1');
    await db.query('ROLLBACK');
  });

  it('survives a restart: the open signal is restored and catches up on missed ticks', async () => {
    ws.close();
    await stop('SIGKILL');
    await new Promise((r) => setTimeout(r, 3000));
    start();
    await until(async () => (await status()).state === 'live', 40_000, 'live feed after restart');
    await listen();
    const s = await get<SignalDto>(`/api/signals/${signal.id}`);
    expect(s.fill).toBe(signal.fill);
    if (s.status === 'OPEN') expect((await get<RadarRow[]>('/api/radar'))[0]!.openSignalId).toBe(signal.id);
    else expect(s.closedAt).not.toBeNull();
  }, 60_000);

  it('blocks entries while the feed is silent or cut, then reconnects by itself', async () => {
    deriv.silent = true;
    const row = await until(async () => {
      const [r] = await get<RadarRow[]>('/api/radar');
      return r!.stale && r;
    }, 12_000, 'stale market');
    expect(row.state).toBe('AVOID');
    expect((await status()).state).toBe('degraded');
    deriv.silent = false;
    deriv.drop();
    await until(async () => (await status()).state !== 'live', 5000, 'outage to be noticed');
    const st = await until(async () => {
      const x = await status();
      return x.state === 'live' && x;
    }, 30_000, 'reconnection');
    expect(st.reconnects).toBeGreaterThanOrEqual(1);
    // No hole is left in the rebuilt candles.
    const c = await get<{ time: number; close: number }[]>('/api/candles?symbol=BOOM500&tf=M1');
    for (let i = c.length - 30; i < c.length; i++) expect(c[i]!.time - c[i - 1]!.time).toBe(60);
  }, 60_000);

  it('runs a backtest in the background', async () => {
    const now = Math.floor(Date.now() / 1000);
    const body = { symbol: 'BOOM500', from: now - 8 * 3600, to: now - 120, data: 'ticks', inSampleShare: 0.6, spread: 0.06, slippageSpreads: 0.2, latencyTicks: 1, variants: [{ label: 'A', strategy: clonePreset('balanced') }, { label: 'B', strategy: clonePreset('aggressive') }] };
    const r = (await (await send('POST', '/api/backtests', body)).json()) as { id: string };
    const done = await until(async () => {
      const b = await get<any>(`/api/backtests/${r.id}`);
      if (b.status === 'failed') throw new Error(b.error);
      return b.status === 'done' && b;
    }, 40_000, 'backtest');
    expect(done.results).toHaveLength(2);
    expect(done.results[0].evaluations).toBeGreaterThan(100);
    expect(done.spikes.count).toBeGreaterThan(10);
  }, 60_000);
});

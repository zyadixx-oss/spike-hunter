import { timingSafeEqual, createHash } from 'node:crypto';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  calibrate, computeMetrics, equityCurve, groupMetrics, periodKey, STRATEGY_MODES, strategySchema,
  type Candle, type PaperAccountDto, type PerformanceDto, type ServerMessage, type SignalDto, type StrategyMode,
} from '@spike/core';
import type { AlertService } from '../alerts.ts';
import { BacktestError, backtestRequestSchema, type BacktestRunner } from '../backtest/runner.ts';
import { config, isProd } from '../config.ts';
import { dbHealthy, pool } from '../db/pool.ts';
import { closedTrades, getSignal, listAlerts, listBacktests, listSignals, loadSpikes, type SignalFilter } from '../db/repo.ts';
import type { DerivClient } from '../deriv/client.ts';
import { errMsg, log, nowSec } from '../log.ts';
import type { MarketMonitor } from '../market/monitor.ts';
import { alertSettingsSchema, type SettingsStore } from '../settings.ts';

export interface Deps {
  client: DerivClient;
  monitor: MarketMonitor;
  settings: SettingsStore;
  alerts: AlertService;
  backtests: BacktestRunner;
}

const sha = (s: string) => createHash('sha256').update(s).digest();
const tf = z.enum(['M1', 'M5', 'M15', 'M30', 'H1']);
const symbol = z.string().regex(/^\w{2,30}$/);
const epoch = z.coerce.number().int().min(0).max(9_999_999_999);
const uuid = z.uuid();
const mode = z.enum(STRATEGY_MODES as [StrategyMode, ...StrategyMode[]]);

const filterSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED']).optional(),
  symbol: symbol.optional(),
  tf: tf.optional(),
  mode: mode.optional(),
  result: z.enum(['win', 'loss']).optional(),
  from: epoch.optional(),
  to: epoch.optional(),
});
const clean = (f: z.infer<typeof filterSchema>): SignalFilter => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as SignalFilter;

export async function buildServer(d: Deps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, trustProxy: config.TRUST_PROXY, bodyLimit: 256 * 1024 });
  const origins = config.WEB_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  await app.register(cors, { origin: origins, methods: ['GET', 'POST', 'PUT', 'DELETE'] });
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });

  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof z.ZodError) {
      const issues = e.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return reply.code(400).send({ error: 'validation', message: issues.map((i) => `${i.path}: ${i.message}`).join('; '), issues });
    }
    if (e instanceof BacktestError) return reply.code(400).send({ error: 'backtest', message: e.message });
    const code = e.statusCode && e.statusCode < 500 ? e.statusCode : 500;
    if (code === 500) log.error({ err: errMsg(e) }, 'request failed');
    return reply.code(code).send({ error: code === 500 ? 'internal' : 'request', message: code === 500 ? 'Internal error' : e.message });
  });

  /** Everything that changes state or consumes shared quota needs the admin token. */
  const admin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!config.ADMIN_TOKEN) {
      if (!isProd) return;
      return reply.code(403).send({ error: 'forbidden', message: 'ADMIN_TOKEN is not configured on the server' });
    }
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!timingSafeEqual(sha(given), sha(config.ADMIN_TOKEN))) return reply.code(401).send({ error: 'unauthorized', message: 'Admin token required' });
  };
  const guarded = { preHandler: admin };

  const live = (s: SignalDto): SignalDto => (s.status === 'OPEN' ? (d.monitor.openSignals().find((o) => o.id === s.id) ?? s) : s);

  app.get('/api/health', async (_req, reply) => {
    const db = await dbHealthy();
    const feed = d.monitor.status().state;
    return reply.code(db ? 200 : 503).send({ ok: db, database: db, feed });
  });
  app.get('/api/status', async () => d.monitor.status());
  app.get('/api/radar', async () => d.monitor.radar());

  // Older pages come straight from Deriv; identical requests are shared for a minute.
  const pages = new Map<string, { at: number; data: Promise<Candle[]> }>();
  app.get('/api/candles', async (req, reply) => {
    const q = z.object({ symbol, tf, before: epoch.optional() }).parse(req.query);
    if (!d.monitor.meta(q.symbol)) return reply.code(404).send({ error: 'not_found', message: 'Unknown market' });
    if (q.before === undefined) {
      const c = d.monitor.liveCandles(q.symbol, q.tf);
      return c ?? reply.code(503).send({ error: 'not_ready', message: 'Market data is still loading' });
    }
    const key = `${q.symbol}:${q.tf}:${q.before}`;
    for (const [k, v] of pages) if (Date.now() - v.at > 60_000) pages.delete(k);
    let hit = pages.get(key);
    if (!hit) {
      const before = q.before;
      hit = { at: Date.now(), data: d.client.candles(q.symbol, q.tf, 1000, before - 1).then((c) => c.filter((x) => x.time < before)) };
      pages.set(key, hit);
      hit.data.catch(() => pages.delete(key));
    }
    return hit.data;
  });

  app.get('/api/spikes', async (req) => {
    const q = z.object({ symbol, from: epoch.default(0), to: epoch.default(9_999_999_999) }).parse(req.query);
    return loadSpikes(q.symbol, q.from, q.to);
  });

  app.get('/api/signals', async (req) => {
    const q = filterSchema.extend({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    const { limit, offset, ...f } = q;
    const r = await listSignals(clean(f), limit, offset);
    return { total: r.total, items: r.items.map(live) };
  });
  app.get('/api/signals.csv', async (req, reply) => {
    const r = await listSignals(clean(filterSchema.parse(req.query)), 10_000, 0);
    const iso = (e: number | null) => (e ? new Date(e * 1000).toISOString() : '');
    const head = 'id,market,side,timeframe,mode,score,issued_at,entry,sl,tp1,tp2,tp3,status,tp_hit,close_reason,closed_at,exit,result_r';
    const lines = r.items.map((s) =>
      [s.id, s.name, s.side, s.entryTf, s.mode, s.score, iso(s.issuedAt), ...[s.fill, s.plan.sl, ...s.plan.tp].map((x) => x.toFixed(s.decimals)), s.status, s.tpHit, s.closeReason ?? '', iso(s.closedAt), s.exitPrice?.toFixed(s.decimals) ?? '', s.status === 'CLOSED' ? s.realizedR.toFixed(4) : ''].join(','),
    );
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="spike-hunter-signals.csv"').send([head, ...lines].join('\n'));
  });
  app.get('/api/signals/:id', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const s = await getSignal(id);
    return s ? live(s) : reply.code(404).send({ error: 'not_found', message: 'Signal not found' });
  });

  app.get('/api/performance', async (req): Promise<PerformanceDto> => {
    const f = clean(filterSchema.omit({ status: true, result: true }).parse(req.query));
    const t = await closedTrades(f);
    const names = new Map(t.map((x) => [x.symbol, x.name]));
    const byR = <T extends { metrics: { totalR: number } }>(v: T[]) => v.sort((a, b) => b.metrics.totalR - a.metrics.totalR);
    const period = (u: 'day' | 'week' | 'month') => groupMetrics(t, (x) => periodKey(x.closedAt, u)).sort((a, b) => (a.key < b.key ? 1 : -1));
    return {
      metrics: computeMetrics(t),
      open: d.monitor.openSignals().filter((s) => (!f.symbol || s.symbol === f.symbol) && (!f.tf || s.entryTf === f.tf) && (!f.mode || s.mode === f.mode)).length,
      bySymbol: byR(groupMetrics(t, (x) => x.symbol)).map((g) => ({ ...g, name: names.get(g.key) ?? g.key })),
      byTimeframe: byR(groupMetrics(t, (x) => x.entryTf)),
      byMode: byR(groupMetrics(t, (x) => x.mode ?? '')),
      byPeriod: { day: period('day'), week: period('week'), month: period('month') },
      equity: equityCurve(t),
      calibration: calibrate(t, [0, 70, 75, 80, 85, 90, 100.01]),
    };
  });

  // Paper account: virtual balance sized from the same recorded signals.
  const paper = async (): Promise<PaperAccountDto> => {
    let acc = (await pool.query('SELECT id, started_at, start_balance, risk_pct FROM paper_accounts ORDER BY id DESC LIMIT 1')).rows[0];
    if (!acc) acc = (await pool.query('INSERT INTO paper_accounts (started_at, start_balance, risk_pct) VALUES ($1, 10000, 1) RETURNING id, started_at, start_balance, risk_pct', [nowSec()])).rows[0];
    const { rows } = await pool.query<{ signal_id: string; risk_amount: number; closed_at: number | null; pnl: number | null }>(
      'SELECT signal_id, risk_amount, closed_at, pnl FROM paper_trades WHERE account_id=$1 ORDER BY closed_at NULLS LAST', [acc.id],
    );
    let bal: number = acc.start_balance;
    let peak = bal;
    let dd = 0;
    const curve = [{ time: acc.started_at as number, balance: bal }];
    const open = new Map(d.monitor.openSignals().map((s) => [s.id, s]));
    let openRisk = 0;
    let floating = 0;
    let closedCount = 0;
    for (const r of rows) {
      if (r.closed_at === null || r.pnl === null) {
        openRisk += r.risk_amount;
        floating += r.risk_amount * (open.get(r.signal_id)?.currentR ?? 0);
        continue;
      }
      closedCount++;
      bal += r.pnl;
      peak = Math.max(peak, bal);
      dd = Math.max(dd, (peak - bal) / peak);
      curve.push({ time: r.closed_at, balance: bal });
    }
    return { id: acc.id, startedAt: acc.started_at, startBalance: acc.start_balance, riskPct: acc.risk_pct, balance: bal, openRisk, floatingPnl: floating, closedTrades: closedCount, maxDrawdownPct: dd * 100, curve };
  };
  app.get('/api/paper', paper);
  app.post('/api/paper/reset', guarded, async (req) => {
    const b = z.object({ startBalance: z.number().min(10).max(1e9), riskPct: z.number().min(0.01).max(10) }).parse(req.body);
    await pool.query('INSERT INTO paper_accounts (started_at, start_balance, risk_pct) VALUES ($1,$2,$3)', [nowSec(), b.startBalance, b.riskPct]);
    return paper();
  });
  await paper(); // make sure an account exists before the first signal

  app.get('/api/alerts', async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), before: epoch.optional() }).parse(req.query);
    return listAlerts(q.limit, q.before);
  });

  // Settings. The Telegram chat ID is only revealed to the administrator.
  const authorised = (req: FastifyRequest) => {
    if (!config.ADMIN_TOKEN) return !isProd;
    return timingSafeEqual(sha(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''), sha(config.ADMIN_TOKEN));
  };
  const settingsFor = (req: FastifyRequest) => {
    const s = d.settings.dto();
    if (authorised(req)) return s;
    return { ...s, alerts: { ...s.alerts, telegram: { ...s.alerts.telegram, chatId: '' } } };
  };
  app.get('/api/settings', async (req) => settingsFor(req));
  app.get('/api/auth/check', guarded, async () => ({ ok: true }));
  app.put('/api/settings/mode', guarded, async (req) => {
    await d.settings.setActive(z.object({ mode }).parse(req.body).mode);
    return settingsFor(req);
  });
  app.put('/api/settings/strategies/:mode', guarded, async (req) => {
    const m = z.object({ mode }).parse(req.params).mode;
    await d.settings.setStrategy(m, strategySchema.parse(req.body));
    return settingsFor(req);
  });
  app.post('/api/settings/strategies/:mode/reset', guarded, async (req) => {
    await d.settings.resetStrategy(z.object({ mode }).parse(req.params).mode);
    return settingsFor(req);
  });
  app.put('/api/settings/alerts', guarded, async (req) => {
    await d.settings.setAlerts(alertSettingsSchema.parse(req.body));
    return settingsFor(req);
  });
  app.post('/api/telegram/test', { ...guarded, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { chatId } = z.object({ chatId: z.string().min(1).max(64) }).parse(req.body);
    try {
      await d.alerts.telegram.send(chatId, '✅ <b>SPIKE HUNTER</b>\nتم ربط تنبيهات Telegram بنجاح.');
      return { ok: true };
    } catch (e) {
      return reply.code(400).send({ error: 'telegram', message: errMsg(e) });
    }
  });

  app.get('/api/backtests', async () => listBacktests(30));
  app.post('/api/backtests', guarded, async (req) => d.backtests.submit(backtestRequestSchema.parse(req.body)));
  app.get('/api/backtests/:id', async (req, reply) => (await d.backtests.get(z.object({ id: uuid }).parse(req.params).id)) ?? reply.code(404).send({ error: 'not_found', message: 'Backtest not found' }));
  app.post('/api/backtests/:id/cancel', guarded, async (req) => ({ ok: await d.backtests.cancel(z.object({ id: uuid }).parse(req.params).id) }));
  app.delete('/api/backtests/:id', guarded, async (req) => {
    await d.backtests.remove(z.object({ id: uuid }).parse(req.params).id);
    return { ok: true };
  });

  attachSocket(app, d);
  return app;
}

function attachSocket(app: FastifyInstance, d: Deps): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: { threshold: 2048 } });
  app.server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws' || wss.clients.size >= 500) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on('connection', (ws: WebSocket) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('error', () => {});
    const hello: ServerMessage = { type: 'hello', status: d.monitor.status(), radar: d.monitor.radar(), signals: d.monitor.openSignals() };
    ws.send(JSON.stringify(hello));
  });
  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, 30_000);
  const broadcast = (m: ServerMessage) => {
    if (!wss.clients.size) return;
    const s = JSON.stringify(m);
    // Clients that cannot keep up are skipped rather than allowed to grow the buffer.
    for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 2_000_000) ws.send(s);
  };
  d.monitor.on('message', broadcast);
  d.backtests.on('message', broadcast);
  d.alerts.on('alert', (alert) => broadcast({ type: 'alert', alert }));
  app.addHook('onClose', async () => {
    clearInterval(ping);
    for (const ws of wss.clients) ws.close(1001);
    wss.close();
  });
}

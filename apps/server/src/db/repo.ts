import type {
  AlertDto, BacktestDto, ClosedTrade, EngineSignal, MarketMeta, SignalDto, SignalEventDto, Spike, StrategyConfig, TradeEvent, TradeState,
} from '@spike/core';
import { dirSide, strategyHash } from '@spike/core';
import { pool, tx } from './pool.ts';

interface SignalRow {
  id: string; symbol: string; name: string; kind: SignalDto['kind']; side: SignalDto['side']; decimals: number; entry_tf: SignalDto['entryTf'];
  bar_time: number; issued_at: number; score: number; level: SignalDto['level']; htf_bias: number; plan: SignalDto['plan']; rules: SignalDto['rules'];
  components: SignalDto['components']; exit_on_structure: boolean; mode: SignalDto['mode']; strategy_hash: string; status: SignalDto['status'];
  fill: number; stop: number; tp_hit: number; remaining: number; realized_r: number; mfe: number; mae: number; last_epoch: number;
  closed_at: number | null; exit_price: number | null; close_reason: SignalDto['closeReason']; events?: SignalEventDto[] | null;
}

const toDto = (r: SignalRow): SignalDto => ({
  id: r.id, symbol: r.symbol, name: r.name, kind: r.kind, side: r.side, decimals: r.decimals, entryTf: r.entry_tf, barTime: r.bar_time,
  issuedAt: r.issued_at, score: r.score, level: r.level, htfBias: r.htf_bias, plan: r.plan, rules: r.rules, components: r.components,
  exitOnStructure: r.exit_on_structure, mode: r.mode, strategyHash: r.strategy_hash, status: r.status, fill: r.fill, stop: r.stop,
  tpHit: r.tp_hit, remaining: r.remaining, realizedR: r.realized_r, currentR: r.realized_r, mfe: r.mfe, mae: r.mae, closedAt: r.closed_at,
  exitPrice: r.exit_price, closeReason: r.close_reason, events: r.events ?? [],
});

const SELECT = `SELECT s.*, (SELECT json_agg(json_build_object('type', e.type, 'at', e.at, 'price', e.price, 'r', e.r) ORDER BY e.id)
  FROM signal_events e WHERE e.signal_id = s.id) AS events FROM signals s`;

export async function saveStrategyVersion(s: StrategyConfig): Promise<string> {
  const hash = strategyHash(s);
  await pool.query('INSERT INTO strategy_versions (hash, mode, config) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [hash, s.mode, JSON.stringify(s)]);
  return hash;
}

/** Stores a signal the moment it is issued. Returns null when the same candle already produced one. */
export async function insertSignal(id: string, m: MarketMeta, sig: EngineSignal, st: TradeState, exitOnStructure: boolean): Promise<SignalDto | null> {
  return tx(async (c) => {
    const { rows } = await c.query<SignalRow>(
      `INSERT INTO signals (id, symbol, name, kind, side, decimals, entry_tf, bar_time, issued_at, score, level, htf_bias, plan, rules, components,
         exit_on_structure, mode, strategy_hash, fill, stop, last_epoch)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT DO NOTHING RETURNING *`,
      [id, m.symbol, m.name, m.kind, dirSide(sig.dir), m.decimals, sig.entryTf, sig.barTime, sig.plan.issuedAt, sig.score, sig.level, sig.htfBias,
        JSON.stringify(sig.plan), JSON.stringify(st.rules), JSON.stringify(sig.components), exitOnStructure, sig.mode, sig.strategyHash, st.fill, st.stop, st.openedAt],
    );
    const row = rows[0];
    if (!row) return null;
    const ev: SignalEventDto = { type: 'OPENED', at: st.openedAt, price: st.fill, r: 0 };
    await c.query('INSERT INTO signal_events (signal_id, type, at, price, r) VALUES ($1,$2,$3,$4,$5)', [row.id, ev.type, ev.at, ev.price, ev.r]);
    // The paper account takes every signal automatically, sized from its current balance.
    await c.query(
      `INSERT INTO paper_trades (account_id, signal_id, risk_amount, opened_at)
       SELECT a.id, $1, GREATEST(0, a.start_balance + COALESCE((SELECT sum(pnl) FROM paper_trades p WHERE p.account_id = a.id), 0)) * a.risk_pct / 100, $2
       FROM paper_accounts a ORDER BY a.id DESC LIMIT 1`,
      [row.id, st.openedAt],
    );
    return toDto({ ...row, events: [ev] });
  });
}

export async function updateSignal(id: string, st: TradeState, events: readonly TradeEvent[], lastEpoch: number): Promise<void> {
  await tx(async (c) => {
    await c.query(
      `UPDATE signals SET status=$2, stop=$3, tp_hit=$4, remaining=$5, realized_r=$6, mfe=$7, mae=$8, last_epoch=GREATEST(last_epoch,$9),
         closed_at=$10, exit_price=$11, close_reason=$12 WHERE id=$1`,
      [id, st.status, st.stop, st.tpHit, st.remaining, st.realizedR, st.mfe, st.mae, lastEpoch, st.closedAt, st.exitPrice, st.closeReason],
    );
    for (const e of events)
      await c.query('INSERT INTO signal_events (signal_id, type, at, price, r) VALUES ($1,$2,$3,$4,$5)', [id, e.type, e.epoch, e.price, e.r]);
    if (st.status === 'CLOSED')
      await c.query('UPDATE paper_trades SET closed_at=$2, pnl=risk_amount*$3 WHERE signal_id=$1 AND closed_at IS NULL', [id, st.closedAt, st.realizedR]);
  });
}

export async function loadOpenTrades(): Promise<{ dto: SignalDto; state: TradeState; lastEpoch: number }[]> {
  const { rows } = await pool.query<SignalRow>(`${SELECT} WHERE s.status = 'OPEN'`);
  return rows.map((r) => ({
    dto: toDto(r),
    lastEpoch: r.last_epoch,
    state: {
      plan: r.plan, rules: r.rules, status: 'OPEN', fill: r.fill, openedAt: r.issued_at, stop: r.stop, tpHit: r.tp_hit as 0 | 1 | 2 | 3, remaining: r.remaining,
      realizedR: r.realized_r, currentR: r.realized_r, mfe: r.mfe, mae: r.mae, closedAt: null, exitPrice: null, closeReason: null,
    },
  }));
}

export async function lastSignalTimes(): Promise<{ symbol: string; issued_at: number; closed_at: number | null; entry_tf: SignalDto['entryTf']; bar_time: number; plan: SignalDto['plan'] }[]> {
  const { rows } = await pool.query('SELECT DISTINCT ON (symbol) symbol, issued_at, closed_at, entry_tf, bar_time, plan FROM signals ORDER BY symbol, issued_at DESC');
  return rows;
}

export interface SignalFilter {
  status?: 'OPEN' | 'CLOSED';
  symbol?: string;
  tf?: string;
  mode?: string;
  result?: 'win' | 'loss';
  from?: number;
  to?: number;
}

function where(f: SignalFilter): { sql: string; args: unknown[] } {
  const args: unknown[] = [];
  const cond: string[] = [];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    cond.push(sql.replace('?', `$${args.length}`));
  };
  if (f.status) add('s.status = ?', f.status);
  if (f.symbol) add('s.symbol = ?', f.symbol);
  if (f.tf) add('s.entry_tf = ?', f.tf);
  if (f.mode) add('s.mode = ?', f.mode);
  if (f.from) add('s.issued_at >= ?', f.from);
  if (f.to) add('s.issued_at <= ?', f.to);
  if (f.result) cond.push(`s.status = 'CLOSED' AND s.realized_r ${f.result === 'win' ? '> 0.02' : '< -0.02'}`);
  return { sql: cond.length ? `WHERE ${cond.join(' AND ')}` : '', args };
}

export async function listSignals(f: SignalFilter, limit: number, offset: number): Promise<{ total: number; items: SignalDto[] }> {
  const w = where(f);
  const [count, rows] = await Promise.all([
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM signals s ${w.sql}`, w.args),
    pool.query<SignalRow>(`${SELECT} ${w.sql} ORDER BY s.issued_at DESC, s.id LIMIT ${Math.trunc(limit)} OFFSET ${Math.trunc(offset)}`, w.args),
  ]);
  return { total: count.rows[0]!.n, items: rows.rows.map(toDto) };
}

export async function getSignal(id: string): Promise<SignalDto | null> {
  const { rows } = await pool.query<SignalRow>(`${SELECT} WHERE s.id = $1`, [id]);
  return rows[0] ? toDto(rows[0]) : null;
}

export async function closedTrades(f: SignalFilter): Promise<(ClosedTrade & { name: string })[]> {
  const w = where({ ...f, status: 'CLOSED' });
  const { rows } = await pool.query(
    `SELECT symbol, name, entry_tf AS "entryTf", mode, score, issued_at AS "openedAt", closed_at AS "closedAt", realized_r AS r FROM signals s ${w.sql} ORDER BY closed_at`,
    w.args,
  );
  return rows;
}

export async function saveSpikes(symbol: string, spikes: readonly Spike[]): Promise<void> {
  if (!spikes.length) return;
  await pool.query(
    `INSERT INTO spikes (symbol, epoch, from_price, to_price, size, multiple, gap)
     SELECT $1, * FROM unnest($2::bigint[], $3::float8[], $4::float8[], $5::float8[], $6::float8[], $7::int[])
     ON CONFLICT (symbol, epoch) DO UPDATE SET gap = COALESCE(spikes.gap, EXCLUDED.gap)`,
    [symbol, spikes.map((s) => s.epoch), spikes.map((s) => s.from), spikes.map((s) => s.to), spikes.map((s) => s.size), spikes.map((s) => s.multiple), spikes.map((s) => s.gap)],
  );
}

export interface SpikeRow { epoch: number; from: number; to: number; size: number; multiple: number; gap: number | null }
export async function loadSpikes(symbol: string, from: number, to: number, limit = 5000): Promise<SpikeRow[]> {
  const { rows } = await pool.query<SpikeRow>(
    `SELECT * FROM (SELECT epoch, from_price AS "from", to_price AS "to", size, multiple, gap FROM spikes WHERE symbol=$1 AND epoch BETWEEN $2 AND $3 ORDER BY epoch DESC LIMIT $4) x ORDER BY epoch`,
    [symbol, from, to, limit],
  );
  return rows;
}

export async function insertAlert(a: Omit<AlertDto, 'id'>): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO alerts (at, type, symbol, name, signal_id, side, score, price, decimals, r, telegram) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [a.at, a.type, a.symbol, a.name, a.signalId, a.side, a.score, a.price, a.decimals, a.r, a.telegram],
  );
  return rows[0]!.id;
}
export const setAlertTelegram = (id: number, status: AlertDto['telegram']) => pool.query('UPDATE alerts SET telegram=$2 WHERE id=$1', [id, status]);
export async function listAlerts(limit: number, before?: number): Promise<AlertDto[]> {
  const { rows } = await pool.query<AlertDto>(
    `SELECT id, at, type, symbol, name, signal_id AS "signalId", side, score, price, decimals, r, telegram FROM alerts WHERE ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $1`,
    [limit, before ?? null],
  );
  return rows;
}

export async function getSetting<T>(key: string): Promise<T | null> {
  const { rows } = await pool.query<{ value: T }>('SELECT value FROM settings WHERE key=$1', [key]);
  return rows[0]?.value ?? null;
}
export const putSetting = (key: string, value: unknown) =>
  pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [key, JSON.stringify(value)]);

interface BtRow {
  id: string; created_at: number; finished_at: number | null; status: BacktestDto['status']; progress: number; error: string | null; name: string; decimals: number;
  request: BacktestDto['request']; result: Pick<BacktestDto, 'mode' | 'spreadUsed' | 'missingTicks' | 'spikes' | 'results'> | null;
}
const btDto = (r: BtRow): BacktestDto => ({
  id: r.id, createdAt: r.created_at, finishedAt: r.finished_at, status: r.status, progress: r.progress, error: r.error, name: r.name, decimals: r.decimals, request: r.request,
  mode: r.result?.mode ?? null, spreadUsed: r.result?.spreadUsed ?? null, missingTicks: r.result?.missingTicks ?? null, spikes: r.result?.spikes ?? null, results: r.result?.results ?? [],
});
export async function insertBacktest(at: number, name: string, decimals: number, req: BacktestDto['request']): Promise<BacktestDto> {
  const { rows } = await pool.query<BtRow>(`INSERT INTO backtests (created_at, status, name, decimals, request) VALUES ($1,'queued',$2,$3,$4) RETURNING *`, [at, name, decimals, JSON.stringify(req)]);
  return btDto(rows[0]!);
}
export const updateBacktest = (id: string, status: BacktestDto['status'], progress: number, extra: { error?: string; result?: unknown; finishedAt?: number } = {}) =>
  pool.query(
    `UPDATE backtests SET status=$2, progress=$3, error=COALESCE($4, error), result=COALESCE($5, result), finished_at=COALESCE($6, finished_at) WHERE id=$1`,
    [id, status, progress, extra.error ?? null, extra.result ? JSON.stringify(extra.result) : null, extra.finishedAt ?? null],
  );
export async function getBacktest(id: string): Promise<BacktestDto | null> {
  const { rows } = await pool.query<BtRow>('SELECT * FROM backtests WHERE id=$1', [id]);
  return rows[0] ? btDto(rows[0]) : null;
}
/** Listing without the heavy trade lists. */
export async function listBacktests(limit: number): Promise<BacktestDto[]> {
  const { rows } = await pool.query<BtRow>('SELECT id, created_at, finished_at, status, progress, error, name, decimals, request, NULL AS result FROM backtests ORDER BY created_at DESC LIMIT $1', [limit]);
  return rows.map(btDto);
}
export const deleteBacktest = (id: string) => pool.query(`DELETE FROM backtests WHERE id=$1`, [id]);
export const failInterruptedBacktests = () =>
  pool.query(`UPDATE backtests SET status='failed', error='Interrupted by a server restart' WHERE status IN ('queued','loading','running')`);

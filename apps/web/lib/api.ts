import type {
  AlertDto, AlertSettings, BacktestDto, BacktestRequestDto, Candle, PaperAccountDto, PerformanceDto, SettingsDto, SignalDto, StrategyConfig, StrategyMode, Timeframe,
} from '@spike/core';

/** Same origin behind a reverse proxy, port 4000 in local development, or an explicit URL. */
export function apiBase(): string {
  const set = process.env.NEXT_PUBLIC_API_URL;
  if (set) return set.replace(/\/$/, '');
  if (typeof window === 'undefined') return '';
  const { protocol, hostname, port, origin } = window.location;
  return port === '3000' ? `${protocol}//${hostname}:4000` : origin;
}

const TOKEN_KEY = 'sh.admin';
export const adminToken = {
  get: () => (typeof window === 'undefined' ? '' : (localStorage.getItem(TOKEN_KEY) ?? '')),
  set: (v: string) => (v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY)),
};

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const token = adminToken.get();
  let res: Response;
  try {
    res = await fetch(apiBase() + path, {
      method,
      signal: signal ?? null,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : null,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'offline');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `HTTP ${res.status}`);
  return data as T;
}

export const qs = (o: Record<string, string | number | undefined | null>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export interface SignalQuery {
  status?: 'OPEN' | 'CLOSED' | '';
  symbol?: string;
  tf?: string;
  mode?: string;
  result?: string;
  from?: number;
  to?: number;
}
export interface SpikeMark { epoch: number; from: number; to: number; size: number; multiple: number; gap: number | null }

export const api = {
  candles: (symbol: string, tf: Timeframe, before?: number, s?: AbortSignal) => call<Candle[]>('GET', `/api/candles${qs({ symbol, tf, before })}`, undefined, s),
  spikes: (symbol: string, from: number, to: number, s?: AbortSignal) => call<SpikeMark[]>('GET', `/api/spikes${qs({ symbol, from, to })}`, undefined, s),
  signals: (q: SignalQuery & { limit?: number; offset?: number }, s?: AbortSignal) => call<{ total: number; items: SignalDto[] }>('GET', `/api/signals${qs({ ...q })}`, undefined, s),
  signal: (id: string) => call<SignalDto>('GET', `/api/signals/${id}`),
  csvUrl: (q: SignalQuery) => `${apiBase()}/api/signals.csv${qs({ ...q })}`,
  performance: (q: SignalQuery, s?: AbortSignal) => call<PerformanceDto>('GET', `/api/performance${qs({ ...q })}`, undefined, s),
  paper: () => call<PaperAccountDto>('GET', '/api/paper'),
  resetPaper: (startBalance: number, riskPct: number) => call<PaperAccountDto>('POST', '/api/paper/reset', { startBalance, riskPct }),
  alerts: (before?: number) => call<AlertDto[]>('GET', `/api/alerts${qs({ limit: 50, before })}`),
  settings: () => call<SettingsDto>('GET', '/api/settings'),
  checkAuth: () => call<{ ok: boolean }>('GET', '/api/auth/check'),
  setMode: (mode: StrategyMode) => call<SettingsDto>('PUT', '/api/settings/mode', { mode }),
  saveStrategy: (mode: StrategyMode, s: StrategyConfig) => call<SettingsDto>('PUT', `/api/settings/strategies/${mode}`, s),
  resetStrategy: (mode: StrategyMode) => call<SettingsDto>('POST', `/api/settings/strategies/${mode}/reset`, {}),
  saveAlerts: (a: AlertSettings) => call<SettingsDto>('PUT', '/api/settings/alerts', a),
  testTelegram: (chatId: string) => call<{ ok: boolean }>('POST', '/api/telegram/test', { chatId }),
  backtests: () => call<BacktestDto[]>('GET', '/api/backtests'),
  backtest: (id: string) => call<BacktestDto>('GET', `/api/backtests/${id}`),
  runBacktest: (r: BacktestRequestDto) => call<BacktestDto>('POST', '/api/backtests', r),
  cancelBacktest: (id: string) => call<{ ok: boolean }>('POST', `/api/backtests/${id}/cancel`, {}),
  deleteBacktest: (id: string) => call<{ ok: boolean }>('DELETE', `/api/backtests/${id}`),
};

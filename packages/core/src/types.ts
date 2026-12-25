export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1';
export type Kind = 'BOOM' | 'CRASH';
/** +1 = BUY (Boom spikes go up), -1 = SELL (Crash spikes go down). */
export type Dir = 1 | -1;
export type Side = 'BUY' | 'SELL';

export const TIMEFRAMES: readonly Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1'];
export const TF_SECONDS: Record<Timeframe, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600 };

/** The nominal sizes requested for this product; availability is discovered from Deriv at runtime. */
export const SUPPORTED_NOMINALS: readonly number[] = [1000, 900, 600, 500, 300, 150];

export interface Candle {
  /** Open time, epoch seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Number of ticks aggregated (0 when loaded from Deriv's candle history). */
  ticks?: number;
}

export interface Tick {
  epoch: number;
  /** Mid quote. */
  quote: number;
  bid?: number;
  ask?: number;
}

export interface MarketMeta {
  symbol: string;
  name: string;
  kind: Kind;
  nominal: number;
  /** Number of decimals to display. */
  decimals: number;
  isOpen: boolean;
  isSuspended: boolean;
}

export const kindDir = (kind: Kind): Dir => (kind === 'BOOM' ? 1 : -1);
export const dirSide = (dir: Dir): Side => (dir === 1 ? 'BUY' : 'SELL');

const NAME_RE = /^(boom|crash)\s+(\d+)\s+index$/i;
const CODE_RE = /^(BOOM|CRASH)(\d+)N?$/;

export interface RawActiveSymbol {
  underlying_symbol: string;
  underlying_symbol_name: string;
  pip_size: number;
  exchange_is_open: number;
  is_trading_suspended: number;
}

/**
 * Picks the supported Boom/Crash markets out of Deriv's `active_symbols` response.
 * Symbol codes are irregular (BOOM300N, CRASH150N ...), so nothing is hard-coded.
 */
export function discoverMarkets(raw: readonly RawActiveSymbol[]): MarketMeta[] {
  const out: MarketMeta[] = [];
  for (const s of raw) {
    const m = NAME_RE.exec(s.underlying_symbol_name ?? '') ?? CODE_RE.exec(s.underlying_symbol ?? '');
    if (!m) continue;
    const nominal = Number(m[2]);
    if (!SUPPORTED_NOMINALS.includes(nominal)) continue;
    const kind = m[1]!.toUpperCase() as Kind;
    if (out.some((o) => o.kind === kind && o.nominal === nominal)) continue;
    out.push({
      symbol: s.underlying_symbol,
      name: `${kind === 'BOOM' ? 'Boom' : 'Crash'} ${nominal}`,
      kind,
      nominal,
      decimals: Math.max(0, Math.round(-Math.log10(s.pip_size))),
      isOpen: s.exchange_is_open === 1,
      isSuspended: s.is_trading_suspended === 1,
    });
  }
  return out.sort((a, b) => (a.kind === b.kind ? b.nominal - a.nominal : a.kind < b.kind ? -1 : 1));
}

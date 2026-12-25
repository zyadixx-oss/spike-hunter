import type { Component, EntryTimeframe, Gate, RadarState, SignalLevel } from './scoring.ts';
import type { TradePlan } from './risk.ts';
import type { GapStats, MemorylessTest } from './spikes.ts';
import type { BaselineTest, Calibration, EquityPoint, Metrics } from './stats.ts';
import type { StrategyConfig, StrategyMode } from './strategy.ts';
import type { CloseReason, TradeEventType, TradeRules } from './trade.ts';
import type { Kind, MarketMeta, Side, Timeframe } from './types.ts';

/** Shapes exchanged between the server and the web app. */

export type FeedState = 'connecting' | 'live' | 'degraded' | 'offline';

export interface FeedStatus {
  state: FeedState;
  /** Round-trip time to Deriv, ms. */
  latencyMs: number | null;
  /** Average age of incoming ticks, ms. */
  tickDelayMs: number | null;
  ticksPerSecond: number;
  connectedSince: number | null;
  reconnects: number;
  staleSymbols: string[];
  markets: number;
  serverTime: number;
  database: boolean;
  backfill: { done: number; total: number } | null;
}

export interface RadarRow extends MarketMeta {
  price: number | null;
  bid: number | null;
  ask: number | null;
  /** Percent change over the last hour. */
  change1h: number | null;
  lastTickEpoch: number | null;
  stale: boolean;
  monitored: boolean;
  spike: {
    lastEpoch: number | null;
    lastSize: number | null;
    lastMultiple: number | null;
    ticksSince: number | null;
    /** True when `ticksSince` is a lower bound because no spike was seen in the loaded ticks. */
    ticksSinceIsMinimum: boolean;
    gaps: GapStats | null;
  };
  trend: { bias: number; byTf: Partial<Record<Timeframe, number>> };
  rsi: { tf: Timeframe; fast: number | null; slow: number | null; state: 'oversold' | 'overbought' | 'neutral' };
  /** -100..100 */
  momentum: number | null;
  volatility: number | null;
  score: number | null;
  level: SignalLevel;
  state: RadarState;
  entryTf: EntryTimeframe | null;
  gates: Gate[];
  components: Component[];
  minScore: number;
  openSignalId: string | null;
}

export interface SignalEventDto {
  type: TradeEventType;
  at: number;
  price: number;
  r: number;
}

export interface SignalDto {
  id: string;
  symbol: string;
  name: string;
  kind: Kind;
  side: Side;
  decimals: number;
  entryTf: EntryTimeframe;
  barTime: number;
  issuedAt: number;
  score: number;
  level: SignalLevel;
  htfBias: number;
  plan: TradePlan;
  rules: TradeRules;
  components: Component[];
  exitOnStructure: boolean;
  mode: StrategyMode;
  strategyHash: string;
  status: 'OPEN' | 'CLOSED';
  fill: number;
  stop: number;
  tpHit: number;
  remaining: number;
  /** Realised R; for open signals this is what has been banked so far. */
  realizedR: number;
  currentR: number;
  mfe: number;
  mae: number;
  closedAt: number | null;
  exitPrice: number | null;
  closeReason: CloseReason | null;
  events: SignalEventDto[];
}

export type AlertType = 'SIGNAL' | 'NEAR' | 'TP1' | 'TP2' | 'TP3' | 'SL' | 'BREAKEVEN' | 'EXPIRED' | 'INVALIDATED' | 'FEED_DOWN' | 'FEED_UP';

export interface AlertDto {
  id: number;
  at: number;
  type: AlertType;
  symbol: string | null;
  name: string | null;
  signalId: string | null;
  side: Side | null;
  score: number | null;
  price: number | null;
  decimals: number;
  r: number | null;
  telegram: 'sent' | 'failed' | 'skipped';
}

export interface AlertSettings {
  telegram: {
    enabled: boolean;
    chatId: string;
    events: { signal: boolean; near: boolean; targets: boolean; stop: boolean; closed: boolean; feed: boolean };
  };
  /** null = every available market. Only these markets may issue signals. */
  monitoredSymbols: string[] | null;
  /** Telegram alerts below this score are not sent. */
  minScore: number;
  /** A NEAR alert fires when the live score is within this many points of the minimum. */
  nearMargin: number;
}

export interface SettingsDto {
  activeMode: StrategyMode;
  strategies: Record<StrategyMode, StrategyConfig>;
  activeHash: string;
  alerts: AlertSettings;
  telegramConfigured: boolean;
  authRequired: boolean;
}

export interface PaperAccountDto {
  id: number;
  startedAt: number;
  startBalance: number;
  riskPct: number;
  balance: number;
  openRisk: number;
  floatingPnl: number;
  closedTrades: number;
  maxDrawdownPct: number;
  curve: { time: number; balance: number }[];
}

export interface PerformanceDto {
  metrics: Metrics;
  open: number;
  bySymbol: { key: string; name: string; metrics: Metrics }[];
  byTimeframe: { key: string; metrics: Metrics }[];
  byMode: { key: string; metrics: Metrics }[];
  byPeriod: Record<'day' | 'week' | 'month', { key: string; metrics: Metrics }[]>;
  equity: EquityPoint[];
  calibration: Calibration;
}

export interface BacktestRequestDto {
  symbol: string;
  from: number;
  to: number;
  data: 'auto' | 'ticks' | 'candles';
  inSampleShare: number;
  /** Full spread in price units, or null to use the spread currently observed on Deriv. */
  spread: number | null;
  slippageSpreads: number;
  latencyTicks: number;
  variants: { label: string; strategy: StrategyConfig }[];
}

export interface BacktestVariantResult {
  label: string;
  strategyHash: string;
  points: number;
  evaluations: number;
  scoreHistogram: number[];
  splitAt: number;
  all: Metrics;
  inSample: Metrics;
  outOfSample: Metrics;
  crossing: number;
  missed: number;
  equity: EquityPoint[];
  baseline: { all: BaselineTest | null; outOfSample: BaselineTest | null };
  calibration: Calibration;
  trades: {
    side: Side;
    entryTf: string;
    score: number;
    openedAt: number;
    closedAt: number;
    entry: number;
    sl: number;
    tp: [number, number, number];
    exit: number;
    tpHit: number;
    reason: CloseReason;
    r: number;
    sample: 'in' | 'out' | 'crossing';
  }[];
}

export interface BacktestDto {
  id: string;
  createdAt: number;
  finishedAt: number | null;
  status: 'queued' | 'loading' | 'running' | 'done' | 'failed' | 'cancelled';
  /** 0..1 */
  progress: number;
  error: string | null;
  request: BacktestRequestDto;
  name: string;
  decimals: number;
  mode: 'ticks' | 'candles' | null;
  spreadUsed: number | null;
  missingTicks: number | null;
  spikes: { count: number; gaps: GapStats | null; memoryless: MemorylessTest | null } | null;
  results: BacktestVariantResult[];
}

export type WireTick = [epoch: number, quote: number, bid: number, ask: number];

export type ServerMessage =
  | { type: 'hello'; status: FeedStatus; radar: RadarRow[]; signals: SignalDto[] }
  | { type: 'status'; status: FeedStatus }
  | { type: 'radar'; rows: RadarRow[] }
  | { type: 'ticks'; ticks: Record<string, WireTick[]> }
  | { type: 'resync'; symbols: string[] }
  | { type: 'signal'; signal: SignalDto; event: TradeEventType | 'UPDATE' }
  | { type: 'alert'; alert: AlertDto }
  | { type: 'settings'; activeMode: StrategyMode; activeHash: string }
  | { type: 'backtest'; id: string; status: BacktestDto['status']; progress: number };

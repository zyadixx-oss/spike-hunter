import type { TradePlan } from './risk.ts';
import type { StrategyConfig } from './strategy.ts';

export type CloseReason = 'TP1' | 'TP2' | 'TP3' | 'SL' | 'BREAKEVEN' | 'EXPIRED' | 'INVALIDATED';
export type TradeEventType = 'OPENED' | 'TP1' | 'TP2' | 'TP3' | 'SL' | 'BREAKEVEN' | 'EXPIRED' | 'INVALIDATED';

export interface TradeEvent {
  type: TradeEventType;
  epoch: number;
  price: number;
  /** R realised by this event alone (already multiplied by the closed fraction). */
  r: number;
}

export interface TradeRules {
  /** Fractions (sum 1) closed at each target. */
  partials: [number, number, number];
  breakevenAfterTp1: boolean;
  /**
   * 'level': a target is filled exactly at its price even if a spike jumps past it (conservative).
   * 'market': it is filled at the price that was actually quoted after the jump.
   */
  tpFill: 'level' | 'market';
  /** Price slippage applied against the trade on every market fill (entry, stop, time stop). */
  slippage: number;
}

export interface TradeState {
  plan: TradePlan;
  rules: TradeRules;
  status: 'OPEN' | 'CLOSED';
  fill: number;
  openedAt: number;
  stop: number;
  tpHit: 0 | 1 | 2 | 3;
  /** Fraction still open. */
  remaining: number;
  realizedR: number;
  /** Mark-to-market R including the open fraction. */
  currentR: number;
  /** Best / worst excursion in R. */
  mfe: number;
  mae: number;
  closedAt: number | null;
  exitPrice: number | null;
  closeReason: CloseReason | null;
}

export interface QuotedTick {
  epoch: number;
  bid: number;
  ask: number;
}

export const rulesFrom = (s: StrategyConfig, over: Partial<TradeRules> = {}): TradeRules => ({
  partials: s.exits.partials.map((p) => p / 100) as [number, number, number],
  breakevenAfterTp1: s.exits.breakevenAfterTp1,
  tpFill: s.exits.tpFill,
  slippage: 0,
  ...over,
});

export function openTrade(plan: TradePlan, rules: TradeRules, t: QuotedTick): TradeState {
  const fill = (plan.dir === 1 ? t.ask : t.bid) + plan.dir * rules.slippage;
  return {
    plan,
    rules,
    status: 'OPEN',
    fill,
    openedAt: t.epoch,
    stop: plan.sl,
    tpHit: 0,
    remaining: 1,
    realizedR: 0,
    currentR: 0,
    mfe: 0,
    mae: 0,
    closedAt: null,
    exitPrice: null,
    closeReason: null,
  };
}

const toR = (s: TradeState, exit: number) => (s.plan.dir * (exit - s.fill)) / s.plan.risk;

function close(s: TradeState, reason: CloseReason, epoch: number, price: number): TradeEvent {
  const r = s.remaining * toR(s, price);
  s.realizedR += r;
  s.currentR = s.realizedR;
  s.remaining = 0;
  s.status = 'CLOSED';
  s.closedAt = epoch;
  s.exitPrice = price;
  s.closeReason = reason;
  return { type: reason, epoch, price, r };
}

/**
 * Advances a trade by one tick. The same function drives live paper trades and the backtester.
 * Exits are evaluated on the closing side of the quote (bid for BUY, ask for SELL), so spread is
 * always paid. Ticks arrive in order, hence the order in which SL and targets are reached is real.
 */
export function stepTrade(s: TradeState, t: QuotedTick): TradeEvent[] {
  if (s.status === 'CLOSED' || t.epoch < s.openedAt) return [];
  const { plan, rules } = s;
  const d = plan.dir;
  const px = d === 1 ? t.bid : t.ask;
  const events: TradeEvent[] = [];
  const r = toR(s, px);
  if (r > s.mfe) s.mfe = r;
  if (r < s.mae) s.mae = r;

  if (d * (px - s.stop) <= 0) {
    // Gaps through the stop are filled at the worse quoted price, never at the stop level.
    events.push(close(s, s.tpHit > 0 && s.stop !== plan.sl ? 'BREAKEVEN' : 'SL', t.epoch, px - d * rules.slippage));
    return events;
  }
  while (s.tpHit < 3 && d * (px - plan.tp[s.tpHit as 0 | 1 | 2]) >= 0) {
    const i = s.tpHit as 0 | 1 | 2;
    const price = rules.tpFill === 'market' ? px : plan.tp[i];
    s.tpHit = (i + 1) as 1 | 2 | 3;
    if (i === 2) {
      events.push(close(s, 'TP3', t.epoch, price));
      return events;
    }
    const part = Math.min(rules.partials[i], s.remaining);
    const pr = part * toR(s, price);
    s.remaining -= part;
    s.realizedR += pr;
    events.push({ type: i === 0 ? 'TP1' : 'TP2', epoch: t.epoch, price, r: pr });
    if (i === 0 && rules.breakevenAfterTp1) s.stop = s.fill;
    if (s.remaining <= 1e-9) {
      s.status = 'CLOSED';
      s.closedAt = t.epoch;
      s.exitPrice = price;
      s.closeReason = i === 0 ? 'TP1' : 'TP2';
      s.currentR = s.realizedR;
      return events;
    }
  }
  if (t.epoch >= plan.expiresAt) {
    events.push(close(s, 'EXPIRED', t.epoch, px - d * rules.slippage));
    return events;
  }
  s.currentR = s.realizedR + s.remaining * toR(s, px);
  return events;
}

export function invalidateTrade(s: TradeState, t: QuotedTick): TradeEvent[] {
  if (s.status === 'CLOSED') return [];
  const px = s.plan.dir === 1 ? t.bid : t.ask;
  return [close(s, 'INVALIDATED', t.epoch, px - s.plan.dir * s.rules.slippage)];
}

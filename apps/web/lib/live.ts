'use client';
import { useSyncExternalStore } from 'react';
import type { AlertDto, BacktestDto, FeedStatus, RadarRow, ServerMessage, SignalDto, WireTick } from '@spike/core';
import { apiBase } from './api';

export interface LiveState {
  /** Browser ↔ our server. The server ↔ Deriv state is in `status`. */
  socket: 'connecting' | 'open' | 'closed';
  status: FeedStatus | null;
  radar: RadarRow[];
  open: SignalDto[];
  alerts: AlertDto[];
  /** Bumped whenever a signal opens, changes level or closes; pages use it to refetch. */
  signalVersion: number;
  settingsVersion: number;
  backtests: Record<string, { status: BacktestDto['status']; progress: number }>;
}

type TickListener = (symbol: string, ticks: WireTick[]) => void;

class LiveStore {
  state: LiveState = { socket: 'connecting', status: null, radar: [], open: [], alerts: [], signalVersion: 0, settingsVersion: 0, backtests: {} };
  private listeners = new Set<() => void>();
  private tickListeners = new Set<TickListener>();
  private resyncListeners = new Set<(symbols: string[] | null) => void>();
  private alertListeners = new Set<(a: AlertDto) => void>();
  private ws: WebSocket | null = null;
  private attempts = 0;
  private lastMessage = 0;
  private started = false;
  private opened = false;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    this.start();
    return () => this.listeners.delete(fn);
  };
  private set(p: Partial<LiveState>) {
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l();
  }
  onTicks(fn: TickListener) {
    this.tickListeners.add(fn);
    return () => void this.tickListeners.delete(fn);
  }
  onResync(fn: (symbols: string[] | null) => void) {
    this.resyncListeners.add(fn);
    return () => void this.resyncListeners.delete(fn);
  }
  onAlert(fn: (a: AlertDto) => void) {
    this.alertListeners.add(fn);
    return () => void this.alertListeners.delete(fn);
  }

  private start() {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.connect();
    // The server speaks every second. Silence means a half-open connection (sleep, network switch).
    setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.lastMessage > 8000) this.ws.close();
    }, 2000);
    window.addEventListener('online', () => this.ws?.readyState !== WebSocket.OPEN && this.connect());
  }

  private connect() {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    const ws = new WebSocket(`${apiBase().replace(/^http/, 'ws')}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.lastMessage = Date.now();
      this.set({ socket: 'open' });
      if (this.opened) for (const l of this.resyncListeners) l(null);
      this.opened = true;
    };
    ws.onmessage = (e) => {
      this.lastMessage = Date.now();
      this.handle(JSON.parse(e.data as string) as ServerMessage);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.set({ socket: 'closed' });
      setTimeout(() => this.connect(), Math.min(15_000, 800 * 2 ** this.attempts++));
    };
  }

  private handle(m: ServerMessage) {
    switch (m.type) {
      case 'hello':
        return this.set({ status: m.status, radar: m.radar, open: m.signals, signalVersion: this.state.signalVersion + 1 });
      case 'status':
        return this.set({ status: m.status });
      case 'radar':
        return this.set({ radar: m.rows });
      case 'ticks':
        for (const [s, t] of Object.entries(m.ticks)) for (const l of this.tickListeners) l(s, t);
        return;
      case 'resync':
        for (const l of this.resyncListeners) l(m.symbols);
        return;
      case 'signal': {
        const rest = this.state.open.filter((s) => s.id !== m.signal.id);
        const open = m.signal.status === 'OPEN' ? [m.signal, ...rest].sort((a, b) => b.issuedAt - a.issuedAt) : rest;
        return this.set({ open, signalVersion: this.state.signalVersion + (m.event === 'UPDATE' ? 0 : 1) });
      }
      case 'alert':
        this.set({ alerts: [m.alert, ...this.state.alerts].slice(0, 50) });
        for (const l of this.alertListeners) l(m.alert);
        return;
      case 'settings':
        return this.set({ settingsVersion: this.state.settingsVersion + 1 });
      case 'backtest':
        return this.set({ backtests: { ...this.state.backtests, [m.id]: { status: m.status, progress: m.progress } } });
    }
  }
}

export const live = new LiveStore();
const initial = live.state;

export function useLive<T>(select: (s: LiveState) => T): T {
  return useSyncExternalStore(live.subscribe, () => select(live.state), () => select(initial));
}

/** True only when prices are current all the way from Deriv to this browser. */
export const useFeedOk = (): boolean => useLive((s) => s.socket === 'open' && s.status?.state === 'live');

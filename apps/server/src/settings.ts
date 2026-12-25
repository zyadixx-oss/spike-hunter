import { EventEmitter } from 'node:events';
import { z } from 'zod';
import { clonePreset, PRESETS, STRATEGY_MODES, strategyHash, strategySchema, type AlertSettings, type SettingsDto, type StrategyConfig, type StrategyMode } from '@spike/core';
import { config } from './config.ts';
import { getSetting, putSetting, saveStrategyVersion } from './db/repo.ts';
import { log } from './log.ts';

export const alertSettingsSchema = z.object({
  telegram: z.object({
    enabled: z.boolean(),
    chatId: z.string().max(64).regex(/^(-?\d+|@[A-Za-z0-9_]{3,})?$/, 'Chat ID must be numeric or @channel'),
    events: z.object({ signal: z.boolean(), near: z.boolean(), targets: z.boolean(), stop: z.boolean(), closed: z.boolean(), feed: z.boolean() }),
  }),
  monitoredSymbols: z.array(z.string().regex(/^\w{2,30}$/)).max(50).nullable(),
  minScore: z.number().min(0).max(100),
  nearMargin: z.number().min(0).max(30),
});

const DEFAULT_ALERTS: AlertSettings = {
  telegram: { enabled: false, chatId: '', events: { signal: true, near: false, targets: true, stop: true, closed: true, feed: false } },
  monitoredSymbols: null,
  minScore: 0,
  nearMargin: 5,
};

/** Single-tenant settings: one active strategy drives the 24/7 engine. */
export class SettingsStore extends EventEmitter<{ strategy: [StrategyConfig]; alerts: [AlertSettings] }> {
  activeMode: StrategyMode = 'balanced';
  strategies: Record<StrategyMode, StrategyConfig> = { conservative: clonePreset('conservative'), balanced: clonePreset('balanced'), aggressive: clonePreset('aggressive') };
  alerts: AlertSettings = structuredClone(DEFAULT_ALERTS);

  get active(): StrategyConfig {
    return this.strategies[this.activeMode];
  }

  async load(): Promise<void> {
    const mode = await getSetting<StrategyMode>('activeMode');
    if (mode && STRATEGY_MODES.includes(mode)) this.activeMode = mode;
    const saved = await getSetting<Partial<Record<StrategyMode, unknown>>>('strategies');
    for (const m of STRATEGY_MODES) {
      if (!saved?.[m]) continue;
      const r = strategySchema.safeParse(saved[m]);
      if (r.success && r.data.mode === m) this.strategies[m] = r.data;
      else log.warn({ mode: m }, 'stored strategy no longer matches the schema, using the preset');
    }
    const a = alertSettingsSchema.safeParse(await getSetting('alerts'));
    if (a.success) this.alerts = a.data;
    await saveStrategyVersion(this.active);
  }

  async setActive(mode: StrategyMode): Promise<void> {
    await saveStrategyVersion(this.strategies[mode]);
    await putSetting('activeMode', mode);
    this.activeMode = mode;
    this.emit('strategy', this.active);
  }

  async setStrategy(mode: StrategyMode, s: StrategyConfig): Promise<void> {
    const next = { ...this.strategies, [mode]: { ...s, mode } };
    if (mode === this.activeMode) await saveStrategyVersion(next[mode]);
    await putSetting('strategies', next);
    this.strategies = next;
    if (mode === this.activeMode) this.emit('strategy', this.active);
  }

  resetStrategy(mode: StrategyMode): Promise<void> {
    return this.setStrategy(mode, structuredClone(PRESETS[mode]));
  }

  async setAlerts(a: AlertSettings): Promise<void> {
    await putSetting('alerts', a);
    this.alerts = a;
    this.emit('alerts', a);
  }

  dto(): SettingsDto {
    return {
      activeMode: this.activeMode,
      strategies: this.strategies,
      activeHash: strategyHash(this.active),
      alerts: this.alerts,
      telegramConfigured: config.TELEGRAM_BOT_TOKEN !== '',
      authRequired: config.ADMIN_TOKEN !== '' || config.NODE_ENV === 'production',
    };
  }
}

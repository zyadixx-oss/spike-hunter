import { EventEmitter } from 'node:events';
import { EnvHttpProxyAgent, fetch } from 'undici';
import { cancelConditions, LEVEL_TEXT, reasonText, type AlertDto, type AlertSettings, type AlertType, type SignalDto } from '@spike/core';
import { config } from './config.ts';
import { insertAlert, setAlertTelegram } from './db/repo.ts';
import { errMsg, log, nowSec, sleep } from './log.ts';
import type { SettingsStore } from './settings.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const utc = (e: number) => `${new Date(e * 1000).toISOString().slice(11, 16)} UTC`;

export class Telegram {
  private readonly dispatcher = new EnvHttpProxyAgent();
  private queue: Promise<unknown> = Promise.resolve();

  get configured(): boolean {
    return config.TELEGRAM_BOT_TOKEN !== '';
  }

  /** Messages are sent one at a time; the bot token never appears in logs or errors. */
  send(chatId: string, html: string): Promise<void> {
    const job = this.queue.then(() => this.post(chatId, html));
    this.queue = job.catch(() => {});
    return job;
  }

  private async post(chatId: string, html: string): Promise<void> {
    if (!this.configured) throw new Error('TELEGRAM_BOT_TOKEN is not set');
    if (!chatId) throw new Error('Telegram chat ID is empty');
    for (let i = 0; ; i++) {
      let status = 0;
      let body: any = null;
      try {
        const res = await fetch(`${config.TELEGRAM_API_BASE}/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
          dispatcher: this.dispatcher,
          signal: AbortSignal.timeout(15_000),
        });
        status = res.status;
        body = await res.json().catch(() => null);
        if (res.ok) return;
      } catch {
        status = 0;
      }
      const retryable = status === 0 || status === 429 || status >= 500;
      if (!retryable || i >= 3) throw new Error(status ? `Telegram ${status}: ${body?.description ?? 'error'}` : 'Telegram is unreachable');
      await sleep(status === 429 ? (body?.parameters?.retry_after ?? 5) * 1000 : 1500 * 2 ** i);
    }
  }
}

export function signalMessage(s: SignalDto): string {
  const f = (x: number) => x.toFixed(s.decimals);
  const p = s.plan;
  const why = s.components
    .flatMap((c) => c.reasons)
    .filter((r) => r.tone === 'for')
    .slice(0, 7)
    .map((r) => `• ${esc(reasonText(r, 'ar', s.decimals))}`);
  return [
    `${s.side === 'BUY' ? '🟢' : '🔴'} <b>${s.name} — ${s.side}</b> (${s.entryTf})`,
    `درجة التوافق الفني: <b>${s.score}/100</b> (${LEVEL_TEXT[s.level].ar})`,
    '',
    `الدخول: <code>${f(p.entry)}</code>`,
    `SL: <code>${f(p.sl)}</code>`,
    ...(p.zone ? [`${s.side === 'BUY' ? 'منطقة الطلب' : 'منطقة العرض'} ${p.zone.tf}: <code>${f(p.zone.low)} – ${f(p.zone.high)}</code>`] : []),
    ...p.tp.map((t, i) => `TP${i + 1}: <code>${f(t)}</code>  (1:${p.rr[i]})`),
    '',
    '<b>الأسباب</b>',
    ...why,
    '',
    '<b>شروط الإلغاء</b>',
    ...cancelConditions(p, s.exitOnStructure, 'ar', s.decimals, utc).slice(0, 3).map((c) => `• ${esc(c.text)}`),
    '',
    '<i>درجة التوافق ليست نسبة نجاح. تداول ورقي للتحليل فقط وليس نصيحة مالية.</i>',
  ].join('\n');
}

const TITLES: Record<AlertType, string> = {
  SIGNAL: '🎯 توصية جديدة',
  NEAR: '🟡 شروط الدخول تقترب من الاكتمال',
  TP1: '✅ تحقق الهدف الأول TP1',
  TP2: '✅ تحقق الهدف الثاني TP2',
  TP3: '🏁 تحقق الهدف الثالث TP3',
  SL: '🛑 ضرب وقف الخسارة',
  BREAKEVEN: '⚖️ إغلاق الجزء المتبقي عند نقطة الدخول',
  EXPIRED: '⌛ إغلاق بانتهاء المدة',
  INVALIDATED: '🚫 إلغاء بسبب كسر هيكلي معاكس',
  FEED_DOWN: '⚠️ انقطع الاتصال بـ Deriv — التوصيات متوقفة',
  FEED_UP: '🔌 عاد الاتصال بـ Deriv',
};

const GROUP: Record<AlertType, keyof AlertSettings['telegram']['events']> = {
  SIGNAL: 'signal', NEAR: 'near', TP1: 'targets', TP2: 'targets', TP3: 'targets', SL: 'stop', BREAKEVEN: 'closed', EXPIRED: 'closed', INVALIDATED: 'closed', FEED_DOWN: 'feed', FEED_UP: 'feed',
};

export type AlertInput = Partial<Omit<AlertDto, 'id' | 'type' | 'telegram'>> & { type: AlertType; signal?: SignalDto };

export class AlertService extends EventEmitter<{ alert: [AlertDto] }> {
  readonly telegram = new Telegram();
  private readonly settings: SettingsStore;

  constructor(settings: SettingsStore) {
    super();
    this.settings = settings;
  }

  async raise(input: AlertInput): Promise<void> {
    const { signal, ...rest } = input;
    const a: Omit<AlertDto, 'id'> = {
      at: rest.at ?? nowSec(),
      type: rest.type,
      symbol: rest.symbol ?? signal?.symbol ?? null,
      name: rest.name ?? signal?.name ?? null,
      signalId: rest.signalId ?? signal?.id ?? null,
      side: rest.side ?? signal?.side ?? null,
      score: rest.score ?? signal?.score ?? null,
      price: rest.price ?? null,
      decimals: rest.decimals ?? signal?.decimals ?? 3,
      r: rest.r ?? null,
      telegram: 'skipped',
    };
    let id = 0;
    try {
      id = await insertAlert(a);
    } catch (e) {
      log.error({ err: errMsg(e) }, 'could not store alert');
    }
    this.emit('alert', { id, ...a });
    const t = this.settings.alerts.telegram;
    const wanted = t.enabled && t.chatId && this.telegram.configured && t.events[GROUP[a.type]] && (a.score === null || a.score >= this.settings.alerts.minScore);
    if (!wanted) return;
    const text = a.type === 'SIGNAL' && signal ? signalMessage(signal) : this.shortMessage(a);
    try {
      await this.telegram.send(t.chatId, text);
      if (id) await setAlertTelegram(id, 'sent');
    } catch (e) {
      log.warn({ err: errMsg(e) }, 'telegram delivery failed');
      if (id) await setAlertTelegram(id, 'failed').catch(() => {});
    }
  }

  private shortMessage(a: Omit<AlertDto, 'id'>): string {
    const lines = [`<b>${TITLES[a.type]}</b>`];
    if (a.name) lines.push(`${a.name}${a.side ? ` — ${a.side}` : ''}`);
    if (a.price !== null) lines.push(`السعر: <code>${a.price.toFixed(a.decimals)}</code>`);
    if (a.r !== null) lines.push(`النتيجة حتى الآن: <b>${a.r >= 0 ? '+' : ''}${a.r.toFixed(2)}R</b>`);
    if (a.type === 'NEAR' && a.score !== null) lines.push(`درجة التوافق الحالية: ${a.score}/100`);
    return lines.join('\n');
  }
}

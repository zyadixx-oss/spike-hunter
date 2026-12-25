'use client';
import { useEffect, useState } from 'react';
import { BellRing, CircleCheck, Radar, Send, Volume2 } from 'lucide-react';
import type { AlertDto, AlertSettings } from '@spike/core';
import { AlertList } from '@/components/alert-list';
import { Button, Card, Chips, Empty, ErrorNote, Field, NumberInput, Skeleton, Toggle, useErrorText, useFetch } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { setPrefs, usePrefs, type DevicePrefs } from '@/lib/prefs';
import { playAlert, unlockAudio } from '@/lib/sound';

const EVENTS = ['signal', 'near', 'targets', 'stop', 'closed', 'feed'] as const;

function Device() {
  const { t } = useI18n();
  const p = usePrefs();
  const radar = useLive((s) => s.radar);
  const [perm, setPerm] = useState<NotificationPermission | 'none' | null>(null);
  useEffect(() => setPerm(typeof Notification === 'undefined' ? 'none' : Notification.permission), []);
  const all = radar.map((r) => r.symbol);
  const notify = async (on: boolean) => {
    if (!on) return setPrefs({ notify: false });
    const r = await Notification.requestPermission();
    setPerm(r);
    setPrefs({ notify: r === 'granted' });
  };
  return (
    <Card title={t('al.device')} icon={<BellRing size={17} />}>
      <div className="space-y-4">
        <div>
          <Toggle checked={p.sound} onChange={(sound) => setPrefs({ sound })} label={t('al.sound')} />
          <div className="mt-2 flex items-center gap-3">
            <input type="range" aria-label={t('al.volume')} min={0} max={1} step={0.05} value={p.volume} disabled={!p.sound} onChange={(e) => setPrefs({ volume: Number(e.target.value) })} className="w-full accent-accent" />
            <Button size="sm" disabled={!p.sound} onClick={() => { unlockAudio(); setTimeout(() => playAlert('SIGNAL', p.volume), 60); }}><Volume2 size={15} />{t('al.test')}</Button>
          </div>
        </div>
        <Toggle
          checked={p.notify && perm === 'granted'} disabled={perm === 'none' || perm === 'denied' || perm === null} onChange={(v) => void notify(v)} label={t('al.notify')}
          hint={perm === 'denied' ? t('al.notify.denied') : perm === 'none' ? t('al.notify.none') : t('al.notify.hint')}
        />
        <Field label={`${t('al.minscore')}: ${p.minScore}`}>
          <input type="range" min={0} max={95} step={5} value={p.minScore} onChange={(e) => setPrefs({ minScore: Number(e.target.value) })} className="w-full accent-accent" />
        </Field>
        <div>
          <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('al.events')}</span>
          <Chips label={t('al.events')} options={EVENTS.map((e) => ({ value: e, label: t(`al.ev.${e}`) }))} value={EVENTS.filter((e) => p.events[e])} onChange={(v) => setPrefs({ events: Object.fromEntries(EVENTS.map((e) => [e, v.includes(e)])) as DevicePrefs['events'] })} />
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('al.markets')}</span>
          <Chips label={t('al.markets')} options={radar.map((r) => ({ value: r.symbol, label: <span className="num">{r.name}</span> }))} value={p.symbols ?? all} onChange={(v) => setPrefs({ symbols: all.every((s) => v.includes(s)) ? null : v })} />
        </div>
      </div>
    </Card>
  );
}

function Server() {
  const { t } = useI18n();
  const text = useErrorText();
  const radar = useLive((s) => s.radar);
  const version = useLive((s) => s.settingsVersion);
  const { data, error, reload } = useFetch(() => api.settings(), [version]);
  const [draft, setDraft] = useState<AlertSettings | null>(null);
  const [state, setState] = useState<{ busy?: 'save' | 'test'; ok?: string; err?: unknown }>({});
  const a = draft ?? data?.alerts ?? null;
  if (error) return <Card title={t('al.telegram')}><ErrorNote error={error} onRetry={reload} /></Card>;
  if (!data || !a) return <Skeleton className="h-96" />;
  const all = radar.map((r) => r.symbol);
  const edit = (p: Partial<AlertSettings>) => {
    setDraft({ ...a, ...p });
    setState({});
  };
  const tg = (p: Partial<AlertSettings['telegram']>) => edit({ telegram: { ...a.telegram, ...p } });
  const run = async (kind: 'save' | 'test', fn: () => Promise<unknown>, ok: string) => {
    setState({ busy: kind });
    try {
      await fn();
      if (kind === 'save') {
        setDraft(null);
        reload();
      }
      setState({ ok });
    } catch (err) {
      setState({ err });
    }
  };
  const monitored = a.monitoredSymbols ?? all;
  const off = !data.telegramConfigured;
  return (
    <Card title={t('al.monitor')} icon={<Radar size={17} />}>
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-ink2">{t('al.monitor.d')}</p>
        <Chips label={t('al.monitor')} options={radar.map((r) => ({ value: r.symbol, label: <span className="num">{r.name}</span> }))} value={monitored} onChange={(v) => edit({ monitoredSymbols: all.every((s) => v.includes(s)) ? null : v })} />
        <Field label={t('al.near')} className="max-w-72"><NumberInput value={a.nearMargin} min={1} max={30} onChange={(v) => edit({ nearMargin: v })} invalid={a.nearMargin < 1 || a.nearMargin > 30} /></Field>
        <div className="border-t border-line pt-4">
          <h3 className="mb-3 flex items-center gap-2 font-bold"><Send size={16} className="text-accent" aria-hidden />{t('al.telegram')}</h3>
          {off && <p className="mb-3 rounded-xl border border-warn/30 bg-warn/8 px-3 py-2 text-sm leading-relaxed">{t('al.tg.off')}</p>}
          <Toggle checked={a.telegram.enabled} disabled={off} onChange={(enabled) => tg({ enabled })} label={t('al.tg.enable')} />
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label={t('al.tg.chat')} hint={t('al.tg.chat.d')}><input dir="ltr" className="field" value={a.telegram.chatId} disabled={off} onChange={(e) => tg({ chatId: e.target.value.trim() })} placeholder="123456789" /></Field>
            <Field label={`${t('al.minscore')}: ${a.minScore}`}><input type="range" min={0} max={95} step={5} disabled={off} value={a.minScore} onChange={(e) => edit({ minScore: Number(e.target.value) })} className="mt-2 w-full accent-accent" /></Field>
          </div>
          <div className="mt-4">
            <Chips label={t('al.events')} disabled={off} options={EVENTS.map((e) => ({ value: e, label: t(`al.ev.${e}`) }))} value={EVENTS.filter((e) => a.telegram.events[e])} onChange={(v) => tg({ events: Object.fromEntries(EVENTS.map((e) => [e, v.includes(e)])) as AlertSettings['telegram']['events'] })} />
          </div>
        </div>
        {state.err ? <p role="alert" className="text-sm leading-relaxed text-down">{text(state.err)}</p> : null}
        {state.ok && <p role="status" className="flex items-center gap-2 text-sm text-up"><CircleCheck size={16} aria-hidden />{state.ok}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" busy={state.busy === 'save'} disabled={!draft} onClick={() => void run('save', () => api.saveAlerts(a), t('saved'))}>{t('save')}</Button>
          <Button busy={state.busy === 'test'} disabled={off || !a.telegram.chatId} onClick={() => void run('test', () => api.testTelegram(a.telegram.chatId), t('al.tg.sent'))}>{t('al.tg.test')}</Button>
        </div>
      </div>
    </Card>
  );
}

function Log() {
  const { t } = useI18n();
  const fresh = useLive((s) => s.alerts);
  const { data, error, reload } = useFetch(() => api.alerts(), []);
  const [older, setOlder] = useState<AlertDto[]>([]);
  const [end, setEnd] = useState(false);
  const seen = new Set<number>();
  const list = [...fresh, ...(data ?? []), ...older].filter((a) => !seen.has(a.id) && seen.add(a.id));
  const last = list[list.length - 1];
  const more = async () => {
    if (!last) return;
    const page = await api.alerts(last.id).catch(() => null);
    if (!page) return;
    if (page.length < 50) setEnd(true);
    setOlder((o) => [...o, ...page]);
  };
  return (
    <Card title={t('al.log')}>
      {error ? <ErrorNote error={error} onRetry={reload} /> : !data ? <Skeleton className="h-48" /> : list.length ? <AlertList items={list} /> : <Empty title={t('dash.noalerts')} />}
      {!end && (data?.length ?? 0) >= 50 && <Button className="mt-4 w-full" onClick={() => void more()}>{t('al.more')}</Button>}
    </Card>
  );
}

export default function AlertsPage() {
  return (
    <div className="grid items-start gap-4 sm:gap-5 xl:grid-cols-2">
      <div className="space-y-4 sm:space-y-5"><Device /><Log /></div>
      <Server />
    </div>
  );
}

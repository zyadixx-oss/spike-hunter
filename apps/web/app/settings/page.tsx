'use client';
import { useEffect, useState } from 'react';
import { CircleCheck, Download, KeyRound, Languages, SlidersHorizontal } from 'lucide-react';
import { STRATEGY_MODES, type StrategyConfig, type StrategyMode } from '@spike/core';
import { StrategyForm, useStrategyErrors } from '@/components/strategy-form';
import { Button, Card, cx, ErrorNote, Segmented, Skeleton, useErrorText, useFetch } from '@/components/ui';
import { adminToken, api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

function Install() {
  const { t } = useI18n();
  const [ev, setEv] = useState<InstallEvent | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(window.matchMedia('(display-mode: standalone)').matches);
    const f = (e: Event) => {
      e.preventDefault();
      setEv(e as InstallEvent);
    };
    const ok = () => setDone(true);
    window.addEventListener('beforeinstallprompt', f);
    window.addEventListener('appinstalled', ok);
    return () => {
      window.removeEventListener('beforeinstallprompt', f);
      window.removeEventListener('appinstalled', ok);
    };
  }, []);
  return (
    <Card title={t('set.install')} icon={<Download size={17} />}>
      <p className="text-sm leading-relaxed text-ink2">{done ? t('set.install.done') : t('set.install.d')}</p>
      {!done && (ev ? <Button variant="primary" className="mt-4" onClick={() => void ev.prompt()}><Download size={16} />{t('set.install')}</Button> : <p className="mt-2 text-sm leading-relaxed text-ink3">{t('set.install.ios')}</p>)}
    </Card>
  );
}

function Admin() {
  const { t } = useI18n();
  const text = useErrorText();
  const [v, setV] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'bad'>('idle');
  const [err, setErr] = useState<unknown>(null);
  const check = async (token: string) => {
    adminToken.set(token);
    setErr(null);
    if (!token) return setState('idle');
    setState('busy');
    try {
      const r = await api.checkAuth();
      setState(r.ok ? 'ok' : 'bad');
    } catch (e) {
      const st = (e as { status?: number }).status;
      setState(st === 401 || st === 403 ? 'bad' : 'idle');
      if (st !== 401 && st !== 403) setErr(e);
    }
  };
  useEffect(() => {
    const saved = adminToken.get();
    setV(saved);
    if (saved) void check(saved);
  }, []);
  return (
    <Card title={t('set.admin')} icon={<KeyRound size={17} />}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void check(v.trim()); }}>
        <input type="password" autoComplete="off" dir="ltr" aria-label={t('set.admin')} className="field" value={v} onChange={(e) => { setV(e.target.value); setState('idle'); }} />
        <Button type="submit" busy={state === 'busy'}>{t('set.admin.check')}</Button>
      </form>
      {(state === 'ok' || state === 'bad') && <p role="status" className={cx('mt-2 text-sm font-semibold', state === 'ok' ? 'text-up' : 'text-down')}>{t(state === 'ok' ? 'set.admin.ok' : 'set.admin.bad')}</p>}
      {err ? <p role="alert" className="mt-2 text-sm text-down">{text(err)}</p> : null}
      <p className="mt-3 text-xs leading-relaxed text-ink3">{t('set.admin.d')}</p>
    </Card>
  );
}

function Strategy() {
  const { t } = useI18n();
  const text = useErrorText();
  const version = useLive((s) => s.settingsVersion);
  const { data, error, reload } = useFetch(() => api.settings(), [version]);
  const [mode, setMode] = useState<StrategyMode | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<StrategyMode, StrategyConfig>>>({});
  const [state, setState] = useState<{ busy?: string; ok?: boolean; err?: unknown }>({});
  const m = mode ?? data?.activeMode ?? 'balanced';
  const value = drafts[m] ?? data?.strategies[m] ?? null;
  const errors = useStrategyErrors(value);
  const dirty = drafts[m] !== undefined;
  if (error) return <Card title={t('set.strategy')}><ErrorNote error={error} onRetry={reload} /></Card>;
  if (!data || !value) return <Skeleton className="h-96" />;
  const clear = () => setDrafts((d) => {
    const { [m]: _, ...rest } = d;
    return rest;
  });
  const run = async (busy: string, fn: () => Promise<unknown>) => {
    setState({ busy });
    try {
      await fn();
      if (busy === 'save' || busy === 'reset') clear();
      reload();
      setState({ ok: true });
    } catch (err) {
      setState({ err });
    }
  };
  return (
    <Card title={t('set.strategy')} icon={<SlidersHorizontal size={17} />} action={<span className="text-xs text-ink3">{t('set.version')}: <span className="num">{data.activeHash.slice(0, 8)}</span></span>}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STRATEGY_MODES.map((x) => {
          const on = data.activeMode === x;
          return (
            <div key={x} className={cx('flex flex-col rounded-xl border p-4', on ? 'border-up/50 bg-up/5' : 'border-line')}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold">{t(`mode.${x}`)}</h3>
                {on && <span className="flex items-center gap-1 text-xs font-bold text-up"><CircleCheck size={14} aria-hidden />{t('set.active')}</span>}
              </div>
              <p className="mt-1 mb-3 text-xs leading-relaxed text-ink2">{t(`mode.${x}.d`)}</p>
              {!on && <Button size="sm" className="mt-auto self-start" busy={state.busy === x} onClick={() => void run(x, () => api.setMode(x))}>{t('set.activate')}</Button>}
            </div>
          );
        })}
      </div>
      <div className="mt-6 mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-bold">{t('set.edit', { m: t(`mode.${m}`) })}</h3>
        <Segmented value={m} onChange={(v) => { setMode(v); setState({}); }} label={t('mode')} options={STRATEGY_MODES.map((x) => ({ value: x, label: t(`mode.${x}`) }))} />
      </div>
      <StrategyForm value={value} errors={errors} onChange={(v) => { setDrafts((d) => ({ ...d, [m]: v })); setState({}); }} />
      <div className={cx('z-10 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-line2 bg-panel p-3', dirty && 'sticky bottom-20 lg:bottom-4')}>
        <Button variant="primary" busy={state.busy === 'save'} disabled={!dirty || errors.size > 0} onClick={() => void run('save', () => api.saveStrategy(m, value))}>{t('save')}</Button>
        {dirty && <Button variant="ghost" onClick={clear}>{t('cancel')}</Button>}
        <Button variant="ghost" busy={state.busy === 'reset'} onClick={() => void run('reset', () => api.resetStrategy(m))}>{t('reset')}</Button>
        <span role="status" className={cx('text-sm', state.err || errors.size ? 'text-down' : state.ok ? 'text-up' : 'text-ink3')}>
          {state.err ? text(state.err) : errors.size ? t('set.invalid') : state.ok ? t('saved') : dirty ? t('set.dirty') : ''}
        </span>
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-3">
        <Card title={t('set.language')} icon={<Languages size={17} />}>
          <Segmented value={lang} onChange={setLang} label={t('set.language')} options={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
        </Card>
        <Admin />
        <Install />
      </div>
      <Strategy />
    </div>
  );
}

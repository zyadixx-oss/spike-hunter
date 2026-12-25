'use client';
import { useState } from 'react';
import { Download, Lock } from 'lucide-react';
import { STRATEGY_MODES } from '@spike/core';
import { SignalTable } from '@/components/signal-table';
import { Button, Card, Empty, ErrorNote, Field, Skeleton, useFetch } from '@/components/ui';
import { api, type SignalQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

const PAGE = 25;
const day = (v: string, end: boolean) => (v ? Math.floor(new Date(`${v}T${end ? '23:59:59' : '00:00:00'}`).getTime() / 1000) : undefined);

export default function HistoryPage() {
  const { t } = useI18n();
  const radar = useLive((s) => s.radar);
  const version = useLive((s) => s.signalVersion);
  const [f, setF] = useState({ status: '', symbol: '', tf: '', mode: '', result: '', from: '', to: '' });
  const [page, setPage] = useState(0);
  const set = (p: Partial<typeof f>) => {
    setF({ ...f, ...p });
    setPage(0);
  };
  const query: SignalQuery = { status: f.status as SignalQuery['status'] & string, symbol: f.symbol, tf: f.tf, mode: f.mode, result: f.result };
  const from = day(f.from, false);
  const to = day(f.to, true);
  if (from) query.from = from;
  if (to) query.to = to;
  const { data, error, reload } = useFetch((s) => api.signals({ ...query, limit: PAGE, offset: page * PAGE }, s), [JSON.stringify(query), page, version]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  const select = (key: 'status' | 'symbol' | 'tf' | 'mode' | 'result', label: string, opts: [string, string][]) => (
    <Field label={label}>
      <select className="field" value={f[key]} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">{t('all')}</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
          {select('symbol', t('market'), radar.map((r) => [r.symbol, r.name]))}
          {select('status', t('status'), [['OPEN', t('sig.open')], ['CLOSED', t('sig.closed')]])}
          {select('result', t('result'), [['win', t('hist.win')], ['loss', t('hist.loss')]])}
          {select('tf', t('timeframe'), [['M1', 'M1'], ['M5', 'M5'], ['M15', 'M15']])}
          {select('mode', t('mode'), STRATEGY_MODES.map((m) => [m, t(`mode.${m}`)]))}
          <Field label={t('from')}><input type="date" className="field" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} /></Field>
          <Field label={t('to')}><input type="date" className="field" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} /></Field>
        </div>
      </Card>
      <Card
        title={data ? t('hist.count', { n: data.total }) : t('loading')}
        action={
          <a href={api.csvUrl(query)} download className="inline-flex h-9 items-center gap-2 rounded-xl border border-line2 bg-panel2 px-3 text-xs font-semibold hover:border-accent/60">
            <Download size={15} aria-hidden />{t('hist.csv')}
          </a>
        }
      >
        {error ? <ErrorNote error={error} onRetry={reload} /> : !data ? <Skeleton className="h-72" /> : data.items.length ? <SignalTable items={data.items} /> : <Empty title={t('hist.empty')} />}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-center gap-3 text-sm">
            <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('hist.prev')}</Button>
            <span className="num text-ink2">{page + 1} / {pages}</span>
            <Button size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('hist.next')}</Button>
          </div>
        )}
        <p className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-xs leading-relaxed text-ink3"><Lock size={14} className="mt-0.5 shrink-0" aria-hidden />{t('hist.immutable')}</p>
      </Card>
    </div>
  );
}

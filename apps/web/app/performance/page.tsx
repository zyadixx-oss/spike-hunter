'use client';
import Link from 'next/link';
import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { STRATEGY_MODES, type Metrics } from '@spike/core';
import { CalibrationPanel } from '@/components/calibration';
import { CumulativeChart, ResultBars, SERIES_COLORS } from '@/components/charts';
import { Button, Card, cx, Empty, ErrorNote, Field, NumberInput, Segmented, Skeleton, Stat, useErrorText, useFetch } from '@/components/ui';
import { api, type SignalQuery } from '@/lib/api';
import { fmtDays, fmtDur, fmtNum, fmtPct, fmtR, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

type Range = '7' | '30' | '90' | 'all';

function Paper() {
  const { t } = useI18n();
  const text = useErrorText();
  const version = useLive((s) => s.signalVersion);
  const { data: p, error, reload } = useFetch(() => api.paper(), [version]);
  const [form, setForm] = useState<{ balance: number; risk: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (error) return <Card title={t('paper.title')}><ErrorNote error={error} onRetry={reload} /></Card>;
  if (!p) return <Skeleton className="h-60" />;
  const item = (label: string, value: string, tone?: string) => (
    <div>
      <dt className="text-xs text-ink3">{label}</dt>
      <dd className={cx('num w-fit text-lg font-bold', tone)}>{value}</dd>
    </div>
  );
  const ok = form && form.balance >= 10 && form.risk >= 0.01 && form.risk <= 10;
  const reset = async () => {
    if (!form || !ok) return;
    setBusy(true);
    setErr(null);
    try {
      await api.resetPaper(form.balance, form.risk);
      setForm(null);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const last = Math.max(Math.floor(Date.now() / 1000), p.startedAt + 1);
  return (
    <Card title={t('paper.title')} action={!form && <Button size="sm" onClick={() => setForm({ balance: p.startBalance, risk: p.riskPct })}>{t('paper.reset')}</Button>}>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {item(t('paper.balance'), `$${fmtNum(p.balance, 2)}`)}
        {item(t('paper.floating'), `${p.floatingPnl < 0 ? '−' : ''}$${fmtNum(Math.abs(p.floatingPnl), 2)}`, p.floatingPnl > 0 ? 'text-up' : p.floatingPnl < 0 ? 'text-down' : '')}
        {item(t('perf.total'), fmtSigned((p.balance / p.startBalance - 1) * 100))}
        {item(t('paper.dd'), `${fmtNum(p.maxDrawdownPct, 1)}%`)}
        {item(t('paper.risk'), `${p.riskPct}%`)}
      </dl>
      {form && (
        <div className="mt-4 rounded-xl border border-line2 bg-bg/40 p-4">
          <p className="mb-3 text-sm text-ink2">{t('paper.reset.d')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`${t('paper.start')} ($)`}><NumberInput value={form.balance} min={10} step={100} onChange={(v) => setForm({ ...form, balance: v })} invalid={form.balance < 10} /></Field>
            <Field label={`${t('paper.risk')} (%)`}><NumberInput value={form.risk} min={0.01} max={10} step={0.25} onChange={(v) => setForm({ ...form, risk: v })} invalid={form.risk < 0.01 || form.risk > 10} /></Field>
          </div>
          {err ? <p role="alert" className="mt-3 text-sm text-down">{text(err)}</p> : null}
          <div className="mt-4 flex gap-2">
            <Button variant="primary" size="sm" busy={busy} disabled={!ok} onClick={() => void reset()}>{t('paper.reset')}</Button>
            <Button variant="ghost" size="sm" onClick={() => setForm(null)}>{t('cancel')}</Button>
          </div>
        </div>
      )}
      {p.closedTrades > 0 && (
        <div className="mt-4">
          <CumulativeChart height={200} baseline={p.startBalance} from={p.startedAt} to={last} format={(v) => `$${fmtNum(v, 2)}`} tick={(v) => fmtNum(v, 0)} series={[{ label: t('paper.balance'), color: SERIES_COLORS[0]!, points: p.curve.map((c) => ({ time: c.time, value: c.balance })) }]} />
        </div>
      )}
      <p className="mt-3 text-xs leading-relaxed text-ink3">{t('paper.auto')}</p>
    </Card>
  );
}

export default function PerformancePage() {
  const { t, lang } = useI18n();
  const version = useLive((s) => s.signalVersion);
  const radar = useLive((s) => s.radar);
  const [range, setRange] = useState<Range>('all');
  const [symbol, setSymbol] = useState('');
  const [tf, setTf] = useState('');
  const [mode, setMode] = useState('');
  const [unit, setUnit] = useState<'day' | 'week' | 'month'>('day');
  const q: SignalQuery = { symbol, tf, mode };
  if (range !== 'all') q.from = Math.floor(Date.now() / 1000 / 3600) * 3600 - Number(range) * 86400;
  const { data, error, reload } = useFetch((s) => api.performance(q, s), [range, symbol, tf, mode, version]);
  const m = data?.metrics;
  const wl = (x: Metrics) => t('perf.wl', { w: x.wins, l: x.losses, b: x.breakeven });
  const sel = (label: string, v: string, set: (x: string) => void, o: [string, string][]) => (
    <label>
      <span className="sr-only">{label}</span>
      <select className="field w-auto!" value={v} onChange={(e) => set(e.target.value)}>
        <option value="">{label}: {t('all')}</option>
        {o.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  );
  const eq = data?.equity ?? [];
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={range} onChange={setRange} label={t('bt.period')} options={[...(['7', '30', '90'] as const).map((n) => ({ value: n as Range, label: fmtDays(Number(n), lang) })), { value: 'all' as Range, label: t('all') }]} />
        {sel(t('market'), symbol, setSymbol, radar.map((r) => [r.symbol, r.name]))}
        {sel(t('timeframe'), tf, setTf, [['M1', 'M1'], ['M5', 'M5'], ['M15', 'M15']])}
        {sel(t('mode'), mode, setMode, STRATEGY_MODES.map((x) => [x, t(`mode.${x}`)]))}
      </div>
      <ErrorNote error={error} onRetry={reload} />
      {!m && !error && <Skeleton className="h-72" />}
      {m && m.trades === 0 && (
        <Card>
          <Empty title={t('perf.empty')} hint={t('perf.empty.d')} action={<Link href="/backtesting" className="mt-2 text-sm font-semibold text-accent hover:underline">{t('nav.backtesting')}</Link>} />
        </Card>
      )}
      {m && data && m.trades > 0 && (
        <>
          {m.trades < 100 && (
            <p className="flex items-center gap-2 rounded-xl border border-warn/30 bg-warn/8 px-4 py-2.5 text-sm">
              <TriangleAlert size={16} className="shrink-0 text-warn" aria-hidden />{t('perf.small', { n: m.trades })}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
            <Stat label={t('perf.winrate')} value={fmtPct(m.winRate)} sub={m.winRateCI && t('perf.ci', { a: fmtPct(m.winRateCI[0], 0), b: fmtPct(m.winRateCI[1], 0) })} />
            <Stat label={t('perf.trades')} value={m.trades} sub={wl(m)} />
            <Stat label={t('perf.total')} value={fmtR(m.totalR)} tone={m.totalR > 0 ? 'up' : m.totalR < 0 ? 'down' : undefined} sub={t('perf.avg', { r: fmtR(m.avgR) })} />
            <Stat label={t('perf.dd')} value={fmtR(-m.maxDrawdownR)} sub={t('perf.streak', { n: m.longestLosingStreak })} />
            <Stat label={t('perf.pf')} value={m.profitFactor === null ? '—' : fmtNum(m.profitFactor, 2)} sub={`${t('perf.hold')}: ${m.avgHoldSec === null ? '—' : fmtDur(m.avgHoldSec)}`} />
          </div>
          <Card title={t('perf.equity')}>
            {eq.length > 1 ? <CumulativeChart from={eq[0]!.time - 60} to={eq[eq.length - 1]!.time + 60} series={[{ label: t('perf.total'), color: SERIES_COLORS[0]!, points: eq.map((e) => ({ time: e.time, value: e.r })) }]} /> : <p className="num w-fit text-2xl font-bold">{fmtR(eq[0]?.r)}</p>}
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('perf.bymarket')}><ResultBars rows={data.bySymbol.map((x) => ({ key: x.key, label: x.name, metrics: x.metrics }))} /></Card>
            <Card title={t('perf.bytf')}><ResultBars rows={data.byTimeframe.map((x) => ({ key: x.key, label: x.key, metrics: x.metrics }))} /></Card>
          </div>
          <Card title={t('perf.period')} action={<Segmented value={unit} onChange={setUnit} label={t('perf.period')} options={[{ value: 'day', label: t('perf.day') }, { value: 'week', label: t('perf.week') }, { value: 'month', label: t('perf.month') }]} />}>
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink3 [&>th]:px-3 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
                    <th>{t('perf.period.col')}</th><th>{t('bt.trades')}</th><th>{t('perf.winrate')}</th><th>{t('perf.total')}</th><th>{t('perf.pf')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.byPeriod[unit]].reverse().map(({ key, metrics: x }) => (
                    <tr key={key} className="border-b border-line/60 last:border-0 [&>td]:px-3 [&>td]:py-2">
                      <td><span className="num">{key}</span></td>
                      <td><span className="num" title={wl(x)}>{x.trades}</span></td>
                      <td><span className="num">{fmtPct(x.winRate, 0)}</span></td>
                      <td><span className={cx('num font-bold', x.totalR > 0 ? 'text-up' : x.totalR < 0 && 'text-down')}>{fmtR(x.totalR)}</span></td>
                      <td><span className="num">{x.profitFactor === null ? '—' : x.profitFactor.toFixed(2)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title={t('cal.title')}><CalibrationPanel data={data.calibration} /></Card>
        </>
      )}
      <Paper />
    </div>
  );
}

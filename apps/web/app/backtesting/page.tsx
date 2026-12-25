'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlaskConical, Play, Square, Trash2 } from 'lucide-react';
import { STRATEGY_MODES, strategySchema, type BacktestDto, type BacktestRequestDto, type BacktestVariantResult, type Metrics, type StrategyConfig, type StrategyMode } from '@spike/core';
import { CalibrationPanel } from '@/components/calibration';
import { CumulativeChart, HazardChart, Legend, SERIES_COLORS } from '@/components/charts';
import { StrategyForm, useStrategyErrors } from '@/components/strategy-form';
import { Button, Card, Chips, cx, Empty, ErrorNote, Field, Modal, NumberInput, Segmented, SideBadge, Skeleton, useErrorText, useFetch } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtDays, fmtNum, fmtPct, fmtPrice, fmtR } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

type Period = '1' | '3' | '7' | '14' | '30' | '90' | 'custom';
type Pick = StrategyMode | 'custom';
const DAY = 86400;
const running = (s: BacktestDto['status']) => s === 'queued' || s === 'loading' || s === 'running';

function NewRun({ onStarted }: { onStarted: (b: BacktestDto) => void }) {
  const { t, lang } = useI18n();
  const text = useErrorText();
  const radar = useLive((s) => s.radar);
  const version = useLive((s) => s.settingsVersion);
  const settings = useFetch(() => api.settings(), [version]);
  const [symbol, setSymbol] = useState('');
  const [period, setPeriod] = useState<Period>('3');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [data, setData] = useState<BacktestRequestDto['data']>('auto');
  const [picks, setPicks] = useState<Pick[]>(['balanced']);
  const [own, setOwn] = useState<StrategyConfig | null>(null);
  const [edit, setEdit] = useState<StrategyConfig | null>(null);
  const [spread, setSpread] = useState('');
  const [slip, setSlip] = useState(0.5);
  const [latency, setLatency] = useState(1);
  const [split, setSplit] = useState(70);
  const [fill, setFill] = useState<'keep' | 'level' | 'market'>('keep');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const errors = useStrategyErrors(edit);
  const closeEdit = useCallback(() => setEdit(null), []);
  const sym = symbol || radar[0]?.symbol || '';
  const row = radar.find((r) => r.symbol === sym);
  const observed = row?.ask != null && row.bid != null ? row.ask - row.bid : null;
  const at = (v: string, end: boolean) => Math.floor(new Date(`${v}T${end ? '23:59:59' : '00:00:00'}`).getTime() / 1000);
  const now = Math.floor(Date.now() / 1000);
  const to = period === 'custom' ? Math.min(now, at(custom.to, true)) : now;
  const from = period === 'custom' ? at(custom.from, false) : now - Number(period) * DAY;
  const validPeriod = to - from >= 6 * 3600;
  const days = validPeriod ? (to - from) / DAY : 0;
  const ticks = data === 'ticks' || (data === 'auto' && days <= 14);
  const valid = sym && validPeriod && picks.length >= 1 && picks.length <= 3 && (spread === '' || Number(spread) >= 0);

  const run = async () => {
    const s = settings.data;
    if (!s || !valid) return;
    setBusy(true);
    setErr(null);
    try {
      const variants = picks.map((p) => {
        const base = p === 'custom' ? own! : s.strategies[p];
        return { label: p, strategy: fill === 'keep' ? base : { ...base, exits: { ...base.exits, tpFill: fill } } };
      });
      onStarted(await api.runBacktest({ symbol: sym, from, to, data, inSampleShare: split / 100, spread: spread === '' ? null : Number(spread), slippageSpreads: slip, latencyTicks: latency, variants }));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const periods: Period[] = ['1', '3', '7', '14', '30', '90', 'custom'];
  return (
    <Card title={t('bt.new')} icon={<FlaskConical size={17} />}>
      <ErrorNote error={settings.error} onRetry={settings.reload} />
      <div className="space-y-4">
        <Field label={t('market')}>
          <select className="field num" value={sym} onChange={(e) => setSymbol(e.target.value)}>{radar.map((r) => <option key={r.symbol} value={r.symbol}>{r.name}</option>)}</select>
        </Field>
        <div>
          <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('bt.period')}</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('bt.period')}>
            {periods.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)} className={cx('h-9 rounded-lg border px-3 text-xs font-semibold transition', period === p ? 'border-accent/70 bg-accent/15' : 'border-line2 text-ink3 hover:text-ink')}>
                {p === 'custom' ? t('bt.custom') : fmtDays(Number(p), lang)}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label={t('from')}><input type="date" className="field" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
              <Field label={t('to')}><input type="date" className="field" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
            </div>
          )}
        </div>
        <Field label={t('bt.data')} hint={t('bt.data.d')}>
          <select className="field" value={data} onChange={(e) => setData(e.target.value as typeof data)}>
            <option value="auto">{t('bt.data.auto')} ({ticks ? t('bt.data.ticks') : t('bt.data.candles')})</option>
            <option value="ticks">{t('bt.data.ticks')}</option>
            <option value="candles">{t('bt.data.candles')}</option>
          </select>
        </Field>
        <div>
          <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('bt.strategies')}</span>
          <Chips<Pick>
            label={t('bt.strategies')} value={picks} onChange={setPicks}
            options={[...STRATEGY_MODES.map((m) => ({ value: m as Pick, label: t(`mode.${m}`) })), ...(own ? [{ value: 'custom' as Pick, label: t('bt.custom.name') }] : [])]}
          />
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="ghost" disabled={!settings.data} onClick={() => settings.data && setEdit(own ?? settings.data.strategies[settings.data.activeMode])}>{own ? t('bt.custom.edit') : t('bt.custom.add')}</Button>
            {own && <Button size="sm" variant="ghost" onClick={() => { setOwn(null); setPicks(picks.filter((p) => p !== 'custom')); }}>{t('bt.custom.remove')}</Button>}
          </div>
          {(picks.length < 1 || picks.length > 3) && <p className="mt-1 text-xs text-down">{t('bt.max3')}</p>}
        </div>
        <details className="rounded-xl border border-line">
          <summary className="cursor-pointer px-4 py-3 text-sm font-bold">{t('bt.costs')}</summary>
          <div className="space-y-4 border-t border-line p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('bt.spread')} className="col-span-2">
                <input type="number" min={0} step="any" inputMode="decimal" className="field num" value={spread} onChange={(e) => setSpread(e.target.value)} placeholder={t('bt.spread.auto', { n: observed !== null && row ? fmtPrice(observed, row.decimals) : '—' })} />
              </Field>
              <Field label={t('bt.slip')}><NumberInput value={slip} min={0} max={20} step={0.25} onChange={setSlip} /></Field>
              <Field label={t('bt.latency')}><NumberInput value={latency} min={0} max={60} onChange={(v) => setLatency(Math.round(v))} /></Field>
            </div>
            <Field label={t('bt.fill')} hint={t('bt.fill.d')}>
              <select className="field" value={fill} onChange={(e) => setFill(e.target.value as typeof fill)}>
                <option value="keep">{t('bt.fill.keep')}</option>
                <option value="level">{t('bt.fill.level')}</option>
                <option value="market">{t('bt.fill.market')}</option>
              </select>
            </Field>
            <Field label={`${t('bt.split')}: ${split}%`} hint={t('bt.split.d')}><input type="range" min={20} max={90} step={5} value={split} onChange={(e) => setSplit(Number(e.target.value))} className="w-full accent-accent" /></Field>
          </div>
        </details>
        {err ? <p role="alert" className="text-sm leading-relaxed text-down">{text(err)}</p> : null}
        {!validPeriod && <p className="text-xs text-warn">{t('bt.badperiod')}</p>}
        <Button variant="primary" className="w-full" busy={busy} disabled={!valid || !settings.data} onClick={() => void run()}><Play size={16} />{t('bt.run')}</Button>
        {validPeriod && ticks && days >= 3 && <p className="text-center text-xs text-ink3">{t('bt.eta', { n: Math.ceil((45 * days + 13) / 140) })}</p>}
      </div>
      <Modal open={edit !== null} onClose={closeEdit} title={t('bt.custom.name')}>
        {edit && (
          <>
            <p className="mb-4 text-sm leading-relaxed text-ink2">{t('bt.custom.d')}</p>
            <StrategyForm value={edit} onChange={setEdit} errors={errors} />
            <div className="mt-4 flex items-center gap-3">
              <Button
                variant="primary" disabled={errors.size > 0}
                onClick={() => {
                  setOwn(strategySchema.parse(edit));
                  if (!picks.includes('custom')) setPicks([...picks, 'custom'].slice(-3) as Pick[]);
                  setEdit(null);
                }}
              >
                {t('bt.custom.use')}
              </Button>
              {errors.size > 0 && <span className="text-sm text-down">{t('set.invalid')}</span>}
            </div>
          </>
        )}
      </Modal>
    </Card>
  );
}

type Sample = 'all' | 'inSample' | 'outOfSample';

function Results({ b }: { b: BacktestDto }) {
  const { t, lang } = useI18n();
  const [sample, setSample] = useState<Sample>('outOfSample');
  const [pick, setPick] = useState(0);
  const [limit, setLimit] = useState(30);
  const name = useCallback((r: BacktestVariantResult) => (r.label === 'custom' ? t('bt.custom.name') : (STRATEGY_MODES as readonly string[]).includes(r.label) ? t(`mode.${r.label as StrategyMode}`) : r.label), [t]);
  const sel = b.results[Math.min(pick, b.results.length - 1)];
  const series = useMemo(() => b.results.map((r, i) => ({ label: name(r), color: SERIES_COLORS[i % 3]!, points: r.equity.map((e) => ({ time: e.time, value: e.r })) })), [b.results, name]);
  if (!sel) return null;
  const rows: [string, (m: Metrics) => string][] = [
    [t('bt.trades'), (m) => String(m.trades)],
    [t('perf.winrate'), (m) => fmtPct(m.winRate)],
    [t('perf.total'), (m) => fmtR(m.totalR)],
    [t('bt.avg'), (m) => fmtR(m.avgR, 3)],
    [t('perf.pf'), (m) => fmtNum(m.profitFactor, 2)],
    [t('perf.dd'), (m) => fmtR(-m.maxDrawdownR)],
  ];
  const mem = b.spikes?.memoryless;
  const pf = (x: number) => (x < 0.001 ? '< 0.001' : x.toFixed(3));
  const trades = sample === 'all' ? sel.trades : sel.trades.filter((x) => x.sample === (sample === 'inSample' ? 'in' : 'out'));
  const spread = b.spreadUsed === null ? '—' : fmtPrice(b.spreadUsed, b.decimals);
  return (
    <div className="space-y-4 sm:space-y-5">
      <Card
        title={<span><span className="num">{b.name}</span> · {fmtDate(b.request.from, lang)} – {fmtDate(b.request.to, lang)}</span>}
        action={<Segmented value={sample} onChange={setSample} label={t('bt.sample')} options={[{ value: 'outOfSample', label: t('bt.out') }, { value: 'inSample', label: t('bt.in') }, { value: 'all', label: t('bt.all') }]} />}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink3 [&>th]:px-3 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
                <th>{t('bt.metric')}</th>
                {b.results.map((r, i) => (
                  <th key={r.label}><span className="inline-flex items-center gap-2 text-ink"><span className="h-0.5 w-4 rounded" style={{ background: SERIES_COLORS[i % 3] }} aria-hidden />{name(r)}</span></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label} className="border-b border-line/60 last:border-0 [&>td]:px-3 [&>td]:py-2">
                  <td className="text-ink2">{label}</td>
                  {b.results.map((r) => <td key={r.label}><span className="num font-semibold">{f(r[sample])}</span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink3">
          {b.mode === 'ticks' ? t('bt.meta', { pts: fmtNum(sel.points), sp: spread, miss: fmtNum(b.missingTicks) }) : t('bt.meta.c', { pts: fmtNum(sel.points), sp: spread })}
          {'. '}{t('bt.past')}
        </p>
      </Card>

      <Card title={t('bt.equity')} action={series.length > 1 && <Legend items={series} />}>
        {b.results.some((r) => r.trades.length) ? (
          <CumulativeChart series={series} from={b.request.from} to={b.request.to} split={{ at: sel.splitAt, label: [t('bt.in'), t('bt.out')] }} height={300} />
        ) : (
          <Empty title={t('bt.notrades')} />
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('bt.edge')}>
          <ul className="space-y-4">
            {b.results.map((r) => {
              const x = r.baseline.outOfSample;
              return (
                <li key={r.label}>
                  <p className="flex items-center justify-between gap-3 text-sm">
                    <b>{name(r)}</b>
                    <span className={cx('font-semibold', !x ? 'text-ink3' : x.beatsBaseline ? 'text-up' : 'text-warn')}>{!x ? t('bt.edge.na') : x.beatsBaseline ? t('bt.edge.yes') : t('bt.edge.no')}</span>
                  </p>
                  {x && <p className="mt-1 text-xs leading-relaxed text-ink3">{t('bt.edge.d', { s: `\u2066${fmtR(x.strategyAvgR, 3)}\u2069`, b: `\u2066${fmtR(x.baselineAvgR, 3)}\u2069`, p: pf(x.pValue) })}</p>}
                </li>
              );
            })}
          </ul>
        </Card>
        {mem && (
          <Card title={t('bt.mem')}>
            <p className="mb-3 text-sm leading-relaxed text-ink2">{t(mem.consistentWithMemoryless ? 'bt.mem.no' : 'bt.mem.yes', { p: pf(mem.pValue), n: mem.spikes })}</p>
            <p className="text-xs text-ink3">{t('bt.mem.y')}</p>
            <HazardChart test={mem} />
          </Card>
        )}
      </div>

      <Card title={t('bt.tradelist')} action={b.results.length > 1 && <Segmented value={String(b.results.indexOf(sel))} onChange={(v) => { setPick(Number(v)); setLimit(30); }} label={t('bt.strategy')} options={b.results.map((r, i) => ({ value: String(i), label: name(r) }))} />}>
        {trades.length === 0 ? (
          <Empty title={t('bt.notrades')} />
        ) : (
          <>
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full min-w-[46rem] text-sm">
                <thead className="sticky top-0 bg-panel">
                  <tr className="border-b border-line text-xs text-ink3 [&>th]:px-3 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
                    <th>{t('time')}</th><th>{t('side')}</th><th>{t('timeframe')}</th><th>{t('sig.score')}</th><th>{t('sig.entry')}</th><th>SL</th><th>{t('bt.exit')}</th><th>{t('bt.reason')}</th><th>{t('result')}</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice(0, limit).map((x, i) => (
                    <tr key={i} className="border-b border-line/60 last:border-0 [&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                      <td><span className="num text-xs text-ink2">{fmtDateTime(x.openedAt, lang)}</span></td>
                      <td><SideBadge side={x.side} /></td>
                      <td><span className="num">{x.entryTf}</span></td>
                      <td><span className="num">{x.score}</span></td>
                      <td><span className="num">{fmtPrice(x.entry, b.decimals)}</span></td>
                      <td><span className="num text-ink2">{fmtPrice(x.sl, b.decimals)}</span></td>
                      <td><span className="num">{fmtPrice(x.exit, b.decimals)}</span></td>
                      <td className="text-xs">{t(`ev.${x.reason}`)}</td>
                      <td><span className={cx('num font-bold', x.r > 0.005 ? 'text-up' : x.r < -0.005 && 'text-down')}>{fmtR(x.r)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {trades.length > limit && <Button className="mt-3 w-full" onClick={() => setLimit(limit + 100)}>{t('bt.more')} ({trades.length - limit})</Button>}
          </>
        )}
      </Card>
      {sel.trades.length > 0 && <Card title={t('cal.title')}><CalibrationPanel data={sel.calibration} /></Card>}
    </div>
  );
}

export default function BacktestingPage() {
  const { t, lang } = useI18n();
  const text = useErrorText();
  const progress = useLive((s) => s.backtests);
  const [id, setId] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const doneKey = Object.entries(progress).filter(([, v]) => !running(v.status)).map(([k, v]) => k + v.status).join();
  const list = useFetch(() => api.backtests(), [doneKey]);
  const items = list.data ?? [];
  const current = id ?? items[0]?.id ?? null;
  const one = useFetch(() => (current ? api.backtest(current) : Promise.resolve(null)), [current, doneKey]);
  // Poll as a safety net in case the socket drops while a run is in progress.
  const active = items.some((b) => running(progress[b.id]?.status ?? b.status));
  const { reload } = list;
  const reloadOne = one.reload;
  useEffect(() => {
    if (!active) return;
    const i = setInterval(() => { reload(); reloadOne(); }, 5000);
    return () => clearInterval(i);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      list.reload();
      one.reload();
    } catch (e) {
      setErr(e);
    }
  };
  const b = one.data?.id === current ? one.data : null;
  const live = b ? (progress[b.id] ?? b) : null;
  const pct = Math.round((live?.progress ?? 0) * 100);
  return (
    <div className="grid items-start gap-4 sm:gap-5 xl:grid-cols-[22rem_1fr]">
      <div className="min-w-0 space-y-4 sm:space-y-5">
        <NewRun onStarted={(x) => { setId(x.id); list.reload(); }} />
        <Card title={t('bt.runs')}>
          {list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-24" /> : !items.length ? <p className="text-sm text-ink3">{t('bt.none')}</p> : (
            <ul className="-mx-2 max-h-96 space-y-1 overflow-y-auto">
              {items.map((x) => {
                const s = progress[x.id]?.status ?? x.status;
                return (
                  <li key={x.id} className={cx('flex items-center gap-1 rounded-xl', x.id === current ? 'bg-accent/10' : 'hover:bg-white/3')}>
                    <button type="button" onClick={() => setId(x.id)} aria-current={x.id === current} className="min-w-0 flex-1 px-3 py-2 text-start">
                      <span className="flex items-center gap-2 text-sm font-semibold"><span className="num">{x.name}</span><span className={cx('text-xs', s === 'failed' ? 'text-down' : running(s) ? 'text-warn' : 'text-ink3')}>{t(`bt.st.${s}`)}</span></span>
                      <span className="block text-xs text-ink3">{fmtDays(Math.max(1, Math.round((x.request.to - x.request.from) / DAY)), lang)} · {fmtDateTime(x.createdAt, lang)}</span>
                    </button>
                    {!running(s) && <Button variant="ghost" size="sm" className="px-2!" aria-label={t('bt.delete')} title={t('bt.delete')} onClick={() => void act(async () => { await api.deleteBacktest(x.id); if (id === x.id) setId(null); })}><Trash2 size={15} /></Button>}
                  </li>
                );
              })}
            </ul>
          )}
          {err ? <p role="alert" className="mt-3 text-sm text-down">{text(err)}</p> : null}
        </Card>
      </div>
      <div className="min-w-0">
        {!current ? (
          <Card><Empty icon={<FlaskConical size={34} />} title={t('bt.none')} hint={t('bt.pick')} /></Card>
        ) : one.error ? (
          <ErrorNote error={one.error} onRetry={one.reload} />
        ) : !b || !live ? (
          <Skeleton className="h-96" />
        ) : running(live.status) ? (
          <Card>
            <div className="py-8 text-center">
              <p className="font-bold"><span className="num">{b.name}</span> · {t(`bt.st.${live.status}`)} <span className="num">{pct}%</span></p>
              <div className="mx-auto mt-4 h-2 max-w-md overflow-hidden rounded-full bg-line2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} /></div>
              <p className="mt-4 text-sm text-ink3">{t('bt.waitlive')}</p>
              <Button size="sm" className="mt-4" onClick={() => void act(() => api.cancelBacktest(b.id))}><Square size={14} />{t('bt.stop')}</Button>
            </div>
          </Card>
        ) : b.status === 'done' ? (
          <Results key={b.id} b={b} />
        ) : (
          <Card><Empty title={t(`bt.st.${b.status === 'failed' ? 'failed' : 'cancelled'}`)} hint={b.error} /></Card>
        )}
      </div>
    </div>
  );
}

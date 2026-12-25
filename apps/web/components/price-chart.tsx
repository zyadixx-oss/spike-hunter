'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type LogicalRange, type SeriesMarker, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, Minimize2, Minus, Plus, SkipForward } from 'lucide-react';
import {
  adx, bollinger, bucketStart, CandleSeries, cci, computeFeatures, ema, macd, rsi, spikeCandles, stochRsi, TF_SECONDS, type Candle, type Kind, type SignalDto, type StrategyConfig, type Timeframe,
} from '@spike/core';
import { api, type SpikeMark } from '@/lib/api';
import { fmtPrice, isolate, loc } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { live, useLive } from '@/lib/live';
import { Button, cx, ErrorNote } from './ui';
import { ZonesPrimitive, type Band } from './zones-primitive';

export type Layer = 'ema' | 'bb' | 'rsi' | 'stoch' | 'macd' | 'adx' | 'cci' | 'levels' | 'zones' | 'spikes' | 'structure' | 'trades';

const C = { up: '#00FF88', down: '#FF385C', accent: '#00BFFF', warn: '#FFC53D', grid: '#141d32', text: '#7585a8' };
const EMA_COLORS = ['#00BFFF', '#FFC53D', '#B08CFF', '#E8EEFC'];
type Line = ISeriesApi<'Line'>;
type Hist = ISeriesApi<'Histogram'>;

interface IndicatorSeries {
  name: string;
  color: string;
  series: Line | Hist;
  /** Values aligned with the candle array. */
  calc: (c: readonly Candle[]) => number[];
  colorAt?: (v: number) => string;
  decimals: number;
}

const ts = (t: number) => t as UTCTimestamp;

export function PriceChart({ symbol, tf, kind, nominal, decimals, layers, strategy, signals, focus }: {
  symbol: string; tf: Timeframe; kind: Kind; nominal: number; decimals: number; layers: Layer[]; strategy: StrategyConfig; signals: SignalDto[]; focus: string | null;
}) {
  const { t, lang } = useI18n();
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const data = useRef<{ key: string; series: CandleSeries; exhausted: boolean; loading: boolean } | null>(null);
  const parts = useRef<{ candles: ISeriesApi<'Candlestick'>; markers: ISeriesMarkersPluginApi<Time>; zones: ZonesPrimitive; indicators: IndicatorSeries[]; lines: IPriceLine[]; tradeLines: IPriceLine[] } | null>(null);
  const range = useRef<{ key: string; range: LogicalRange } | null>(null);
  const spikes = useRef<SpikeMark[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [ready, setReady] = useState(false);
  const [full, setFull] = useState(false);
  const [reload, setReload] = useState(0);
  const [legend, setLegend] = useState<{ c: Candle; values: { name: string; color: string; v: string }[] } | null>(null);
  const layerKey = [...layers].sort().join(',');
  const has = useCallback((l: Layer) => layerKey.split(',').includes(l), [layerKey]);
  const lastSpike = useLive((s) => s.radar.find((r) => r.symbol === symbol)?.spike.lastEpoch ?? 0);
  const key = `${symbol}:${tf}`;
  const stratKey = JSON.stringify([strategy.indicators, strategy.spike]);
  const dir = kind === 'BOOM' ? 1 : -1;

  const legendAt = useCallback(
    (i: number | null) => {
      const all = data.current?.series.all();
      const p = parts.current;
      if (!all?.length || !p) return;
      const k = i === null || i < 0 || i >= all.length ? all.length - 1 : i;
      setLegend({
        c: all[k]!,
        values: p.indicators.map((s) => {
          const d = s.series.dataByIndex(k) as { value?: number } | null;
          return { name: s.name, color: s.color, v: d?.value === undefined ? '—' : fmtPrice(d.value, s.decimals) };
        }),
      });
    },
    [],
  );

  /** Repaints markers, levels and zones; runs on load, on candle close and when a layer changes. */
  const annotate = useCallback(() => {
    const p = parts.current;
    const s = data.current?.series;
    if (!p || !s) return;
    const all = s.all();
    if (!all.length) return;
    const times = new Set(all.map((c) => c.time));
    const first = all[0]!.time;
    const m: SeriesMarker<Time>[] = [];
    const feats = computeFeatures(tf, s.closed.slice(-400), strategy);

    if (has('spikes')) {
      const best = new Map<number, number>();
      for (const x of spikes.current) {
        const b = bucketStart(x.epoch, tf);
        if (times.has(b)) best.set(b, Math.max(best.get(b) ?? 0, x.size));
      }
      // Older than the recorded ticks: detect outlier candles instead.
      const known = spikes.current[0]?.epoch ?? Infinity;
      if (TF_SECONDS[tf] < nominal) for (const i of spikeCandles(s.closed, dir)) if (s.closed[i]!.time < known) best.set(s.closed[i]!.time, Math.abs(s.closed[i]!.close - s.closed[i]!.open) / s.closed[i]!.open);
      let list = [...best];
      // On large timeframes almost every candle holds a spike; keep only the largest ones readable.
      const cap = Math.floor(all.length * 0.12);
      if (list.length > all.length * 0.35) list = list.sort((a, b) => b[1] - a[1]).slice(0, cap);
      for (const [time] of list) m.push({ time: ts(time), position: dir === 1 ? 'aboveBar' : 'belowBar', shape: 'circle', color: C.accent, size: 0.7 });
    }
    if (has('structure') && feats)
      for (const e of feats.structure.events)
        if (times.has(e.time)) m.push({ time: ts(e.time), position: e.dir === 1 ? 'belowBar' : 'aboveBar', shape: 'square', color: e.dir === 1 ? C.up : C.down, text: e.type === 'BOS' ? 'BOS' : 'CHoCH', size: 0.6 });
    if (has('trades'))
      for (const g of signals) {
        const buy = g.side === 'BUY';
        const open = bucketStart(g.issuedAt, tf);
        if (open >= first && times.has(open)) m.push({ time: ts(open), position: buy ? 'belowBar' : 'aboveBar', shape: buy ? 'arrowUp' : 'arrowDown', color: buy ? C.up : C.down, text: `${g.side} ${Math.round(g.score)}`, size: 1.4 });
        if (g.closedAt) {
          const close = bucketStart(g.closedAt, tf);
          if (times.has(close)) m.push({ time: ts(close), position: buy ? 'aboveBar' : 'belowBar', shape: buy ? 'arrowDown' : 'arrowUp', color: C.warn, text: `${g.realizedR >= 0 ? '+' : ''}${g.realizedR.toFixed(2)}R`, size: 1 });
        }
      }
    p.markers.setMarkers(m.sort((a, b) => (a.time as number) - (b.time as number)));

    for (const l of p.lines) p.candles.removePriceLine(l);
    p.lines = [];
    if (has('levels') && feats)
      for (const lv of feats.levels)
        p.lines.push(p.candles.createPriceLine({ price: lv.price, color: lv.type === 'support' ? '#00FF8880' : '#FF385C80', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: `${lv.type === 'support' ? 'S' : 'R'}${lv.touches}` }));
    const bands: Band[] = has('zones') && feats ? feats.zones.map((z) => ({ from: z.time, low: z.low, high: z.high, color: z.type === 'demand' ? C.up : C.down, label: z.type === 'demand' ? 'Demand' : 'Supply' })) : [];
    p.zones.set(bands);

    for (const l of p.tradeLines) p.candles.removePriceLine(l);
    p.tradeLines = [];
    const shown = signals.find((g) => g.id === focus) ?? (has('trades') ? signals.find((g) => g.status === 'OPEN') : undefined);
    if (shown) {
      const add = (price: number, color: string, title: string, style = LineStyle.Dashed) =>
        p.tradeLines.push(p.candles.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
      add(shown.fill, C.accent, 'Entry', LineStyle.Solid);
      add(shown.plan.sl, C.down, 'SL');
      shown.plan.tp.forEach((x, i) => add(x, C.up, `TP${i + 1}${shown.tpHit > i ? ' ✓' : ''}`));
    }
  }, [tf, strategy, has, signals, focus, nominal, dir]);
  const annotateRef = useRef(annotate);
  annotateRef.current = annotate;

  const paint = useCallback((mode: 'all' | 'last') => {
    const p = parts.current;
    const all = data.current?.series.all();
    if (!p || !all?.length) return;
    const n = all.length - 1;
    if (mode === 'all') p.candles.setData(all.map((c) => ({ ...c, time: ts(c.time) })));
    else p.candles.update({ ...all[n]!, time: ts(all[n]!.time) });
    // The last bar only needs a bounded window; indicators have converged long before that.
    const from = mode === 'all' ? 0 : Math.max(0, all.length - 1000);
    const slice = from ? all.slice(from) : all;
    for (const s of p.indicators) {
      const v = s.calc(slice);
      const pt = (i: number) => {
        const x = v[i - from]!;
        return Number.isNaN(x) ? { time: ts(all[i]!.time) } : { time: ts(all[i]!.time), value: x, ...(s.colorAt ? { color: s.colorAt(x) } : {}) };
      };
      if (mode === 'all') (s.series as Line).setData(all.map((_, i) => pt(i)));
      else (s.series as Line).update(pt(n));
    }
  }, []);

  // Build the chart, then load data (or reuse what is already loaded for this market/timeframe).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const abort = new AbortController();
    const time = (x: Time, o: Intl.DateTimeFormatOptions) => isolate(new Date((x as number) * 1000).toLocaleString(loc(lang), { hour12: false, ...o }), lang);
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: C.text, fontFamily: "'Cairo Variable', sans-serif", fontSize: 11, panes: { separatorColor: '#1c2740', separatorHoverColor: '#2a3859' } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#1c2740' },
      timeScale: {
        borderColor: '#1c2740', timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8,
        tickMarkFormatter: (x: Time, type: number) => (type >= 3 ? time(x, { hour: '2-digit', minute: '2-digit' }) : time(x, { day: 'numeric', month: 'short' })),
      },
      localization: { timeFormatter: (x: Time) => time(x, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) },
    });
    chartRef.current = chart;
    const min = 1 / 10 ** decimals;
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceFormat: { type: 'price', precision: decimals, minMove: min },
    });
    const zones = new ZonesPrimitive();
    candles.attachPrimitive(zones);
    const ind = strategy.indicators;
    const indicators: IndicatorSeries[] = [];
    let pane = 0;
    const line = (name: string, color: string, calc: IndicatorSeries['calc'], paneIndex: number, d: number, width: 1 | 2 = 1) => {
      const series = chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: d, minMove: 1 / 10 ** d } }, paneIndex);
      indicators.push({ name, color, series, calc, decimals: d });
      return series;
    };
    const closes = (c: readonly Candle[]) => c.map((x) => x.close);
    const guides = (s: Line, v: number[]) => v.forEach((price) => s.createPriceLine({ price, color: '#2a3859', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' }));
    if (has('ema')) [ind.ema1, ind.ema2, ind.ema3, ind.ema4].forEach((p, i) => line(`EMA ${p}`, EMA_COLORS[i]!, (c) => ema(closes(c), p), 0, decimals));
    if (has('bb')) {
      line('BB+', '#5c7bb0', (c) => bollinger(closes(c), ind.bbPeriod, ind.bbMult).upper, 0, decimals);
      line('BB−', '#5c7bb0', (c) => bollinger(closes(c), ind.bbPeriod, ind.bbMult).lower, 0, decimals);
    }
    if (has('rsi')) {
      pane++;
      guides(line(`RSI ${ind.rsiSlow}`, C.accent, (c) => rsi(closes(c), ind.rsiSlow), pane, 1, 2), [30, 70]);
      line(`RSI ${ind.rsiFast}`, C.warn, (c) => rsi(closes(c), ind.rsiFast), pane, 1);
    }
    if (has('stoch')) {
      pane++;
      const st = (c: readonly Candle[]) => stochRsi(closes(c), ind.stochRsiPeriod, ind.stochPeriod, ind.stochK, ind.stochD);
      guides(line('StochRSI K', C.accent, (c) => st(c).k, pane, 1), [20, 80]);
      line('D', C.warn, (c) => st(c).d, pane, 1);
    }
    if (has('macd')) {
      pane++;
      const md = (c: readonly Candle[]) => macd(closes(c), ind.macdFast, ind.macdSlow, ind.macdSignal);
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: decimals, minMove: min } }, pane);
      indicators.push({ name: 'MACD hist', color: '#7585a8', series: h, calc: (c) => md(c).hist, colorAt: (v) => (v >= 0 ? '#00FF8899' : '#FF385C99'), decimals });
      line('MACD', C.accent, (c) => md(c).line, pane, decimals);
      line('Signal', C.warn, (c) => md(c).signal, pane, decimals);
    }
    if (has('adx')) {
      pane++;
      const a = (c: readonly Candle[]) => adx(c, ind.adxPeriod);
      guides(line(`ADX ${ind.adxPeriod}`, C.accent, (c) => a(c).adx, pane, 1, 2), [25]);
      line('+DI', C.up, (c) => a(c).plusDI, pane, 1);
      line('−DI', C.down, (c) => a(c).minusDI, pane, 1);
    }
    if (has('cci')) {
      pane++;
      guides(line(`CCI ${ind.cciPeriod}`, C.accent, (c) => cci(c, ind.cciPeriod), pane, 0), [-100, 100]);
    }
    chart.panes().forEach((x, i) => x.setStretchFactor(i === 0 ? 4 : 1));
    parts.current = { candles, markers: createSeriesMarkers(candles, []), zones, indicators, lines: [], tradeLines: [] };

    const older = async () => {
      const d = data.current;
      if (!d || d.key !== key || d.loading || d.exhausted || d.series.closed.length > 8000) return;
      const first = d.series.closed[0]?.time;
      if (!first) return;
      d.loading = true;
      try {
        const page = (await api.candles(symbol, tf, first, abort.signal)).filter((c) => c.time < first);
        if (abort.signal.aborted || data.current !== d) return;
        if (!page.length) d.exhausted = true;
        else {
          const r = chart.timeScale().getVisibleLogicalRange();
          d.series.closed = [...page, ...d.series.closed];
          paint('all');
          if (r) chart.timeScale().setVisibleLogicalRange({ from: r.from + page.length, to: r.to + page.length });
          annotateRef.current();
        }
      } catch {
        /* scrolling further back will retry */
      } finally {
        d.loading = false;
      }
    };
    const show = () => {
      paint('all');
      const saved = range.current;
      if (saved?.key === key) chart.timeScale().setVisibleLogicalRange(saved.range);
      else {
        const n = data.current!.series.all().length;
        chart.timeScale().setVisibleLogicalRange({ from: n - Math.max(50, Math.min(140, el.clientWidth / 8)), to: n + 6 });
      }
      annotateRef.current();
      legendAt(null);
      setReady(true);
      setError(null);
    };
    const load = async (attempt = 0): Promise<void> => {
      try {
        const c = await api.candles(symbol, tf, undefined, abort.signal);
        const s = new CandleSeries(tf, 100_000);
        s.seed(c, c[c.length - 1]?.time ?? 0);
        data.current = { key, series: s, exhausted: false, loading: false };
        spikes.current = await api.spikes(symbol, c[0]?.time ?? 0, 9_999_999_999, abort.signal).catch(() => []);
        if (!abort.signal.aborted) show();
      } catch (e) {
        if (abort.signal.aborted) return;
        // 503 right after a server start: the market is still being loaded.
        if ((e as { status?: number }).status === 503 && attempt < 20) {
          await new Promise((r) => setTimeout(r, 1500));
          return abort.signal.aborted ? undefined : load(attempt + 1);
        }
        setError(e);
      }
    };
    if (data.current?.key === key) show();
    else {
      setReady(false);
      void load();
    }

    let last = 0;
    const offTicks = live.onTicks((s, ticks) => {
      const d = data.current;
      if (s !== symbol || !d || d.key !== key) return;
      let closed = false;
      for (const [epoch, quote] of ticks) if (d.series.push({ epoch, quote })) closed = true;
      const now = Date.now();
      if (closed) {
        paint('all');
        annotateRef.current();
      } else if (now - last < 240) return;
      last = now;
      paint('last');
      if (!hovering) legendAt(null);
    });
    const offResync = live.onResync((s) => {
      if (!s || s.includes(symbol)) void load();
    });
    let hovering = false;
    chart.subscribeCrosshairMove((p) => {
      hovering = p.logical !== undefined && p.point !== undefined;
      legendAt(hovering ? Math.round(p.logical as number) : null);
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r || data.current?.key !== key) return;
      range.current = { key, range: r };
      if (r.from < 40) void older();
    });
    return () => {
      abort.abort();
      offTicks();
      offResync();
      parts.current = null;
      chartRef.current = null;
      chart.remove();
    };
    // `strategy` is tracked through stratKey to avoid rebuilding on identical objects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, layerKey, stratKey, lang, decimals, reload]);

  useEffect(() => annotate(), [annotate]);
  useEffect(() => {
    const d = data.current;
    if (!lastSpike || !d || d.key !== key) return;
    const c = new AbortController();
    api.spikes(symbol, d.series.all()[0]?.time ?? 0, 9_999_999_999, c.signal).then((s) => {
      spikes.current = s;
      annotateRef.current();
    }, () => {});
    return () => c.abort();
  }, [lastSpike, key, symbol]);

  useEffect(() => {
    const f = () => !document.fullscreenElement && setFull(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    document.addEventListener('fullscreenchange', f);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('fullscreenchange', f);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const toggleFull = async () => {
    if (full) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFull(false);
    } else {
      setFull(true); // CSS full window also covers browsers without the Fullscreen API (iPhone)
      await wrap.current?.requestFullscreen?.().catch(() => {});
    }
  };
  const zoom = (f: number) => {
    const s = chartRef.current?.timeScale();
    const r = s?.getVisibleLogicalRange();
    if (!s || !r) return;
    const w = (r.to - r.from) * f;
    s.setVisibleLogicalRange({ from: r.to - w, to: r.to });
  };
  const subPanes = useMemo(() => layers.filter((l) => ['rsi', 'stoch', 'macd', 'adx', 'cci'].includes(l)).length, [layers]);
  const o = legend?.c;
  return (
    <div ref={wrap} className={cx('relative flex flex-col overflow-hidden rounded-xl border border-line bg-[#080d18]', full && 'fixed! inset-0 z-50 rounded-none! border-0!')}>
      <div dir="ltr" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2 text-[11px] text-ink2">
        {full && <b className="text-ink">{symbol} · {tf}</b>}
        {o && (
          <span className="num flex flex-wrap gap-x-2">
            {(['open', 'high', 'low', 'close'] as const).map((k) => (
              <span key={k}>
                <span className="text-ink3">{k[0]!.toUpperCase()} </span>
                {fmtPrice(o[k], decimals)}
              </span>
            ))}
          </span>
        )}
        {legend?.values.map((v) => (
          <span key={v.name} className="num flex items-center gap-1">
            <span className="h-0.5 w-3 rounded" style={{ background: v.color }} aria-hidden />
            <span className="text-ink3">{v.name}</span> {v.v}
          </span>
        ))}
        <div className="ms-auto flex gap-1">
          <Button variant="ghost" size="sm" className="h-8! px-2!" aria-label={t('chart.zoomin')} title={t('chart.zoomin')} onClick={() => zoom(0.7)}><Plus size={16} /></Button>
          <Button variant="ghost" size="sm" className="h-8! px-2!" aria-label={t('chart.zoomout')} title={t('chart.zoomout')} onClick={() => zoom(1.4)}><Minus size={16} /></Button>
          <Button variant="ghost" size="sm" className="h-8! px-2!" aria-label={t('chart.reset')} title={t('chart.reset')} onClick={() => chartRef.current?.timeScale().scrollToRealTime()}><SkipForward size={16} /></Button>
          <Button variant="ghost" size="sm" className="h-8! px-2!" aria-label={full ? t('chart.exitfull') : t('chart.full')} title={full ? t('chart.exitfull') : t('chart.full')} onClick={() => void toggleFull()}>
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </Button>
        </div>
      </div>
      <div dir="ltr" className={cx('relative min-h-0', full ? 'flex-1' : 'flex-none')} style={full ? undefined : { height: `clamp(360px, ${58 + subPanes * 9}dvh, 900px)` }}>
        <div ref={box} className="absolute inset-0" />
        {!ready && !error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-ink3">{t('chart.notready')}</div>}
        {error ? (
          <div className="absolute inset-0 grid place-items-center p-6" dir="auto">
            <ErrorNote error={error} onRetry={() => setReload((x) => x + 1)} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

'use client';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { TIMEFRAMES, type SignalDto, type Timeframe } from '@spike/core';
import type { Layer } from '@/components/price-chart';
import { rowState } from '@/components/radar-card';
import { SignalCard } from '@/components/signal-card';
import { Card, Chips, cx, ErrorNote, Segmented, SideBadge, Skeleton, StateBadge, useFetch } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtPrice, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

const PriceChart = dynamic(() => import('@/components/price-chart').then((m) => m.PriceChart), { ssr: false, loading: () => <Skeleton className="h-[60dvh]" /> });
const DEFAULT_LAYERS: Layer[] = ['ema', 'rsi', 'levels', 'zones', 'spikes', 'trades'];
const KEY = 'sh.layers';

function Charts() {
  const { t } = useI18n();
  const router = useRouter();
  const q = useSearchParams();
  const radar = useLive((s) => s.radar);
  const open = useLive((s) => s.open);
  const version = useLive((s) => s.signalVersion);
  const settingsVersion = useLive((s) => s.settingsVersion);
  const symbol = q.get('symbol') ?? radar[0]?.symbol ?? '';
  const tf = (TIMEFRAMES as readonly string[]).includes(q.get('tf') ?? '') ? (q.get('tf') as Timeframe) : 'M1';
  const focus = q.get('signal');
  const row = radar.find((r) => r.symbol === symbol);
  const [layers, setLayers] = useState<Layer[]>(DEFAULT_LAYERS);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Layer[] | null;
      if (Array.isArray(v)) setLayers(v);
    } catch {
      /* keep the defaults */
    }
  }, []);
  const change = (v: Layer[]) => {
    setLayers(v);
    localStorage.setItem(KEY, JSON.stringify(v));
  };
  const settings = useFetch(() => api.settings(), [settingsVersion]);
  const past = useFetch((s) => (symbol ? api.signals({ symbol, limit: 100 }, s) : Promise.resolve({ total: 0, items: [] as SignalDto[] })), [symbol, version]);
  const liveOne = open.find((s) => s.symbol === symbol);
  const signals = (past.data?.items ?? []).filter((s) => s.symbol === symbol).map((s) => (s.id === liveOne?.id ? liveOne : s));
  const shown = signals.find((s) => s.id === focus) ?? liveOne;
  const go = (p: { symbol?: string; tf?: Timeframe }) => {
    const u = new URLSearchParams({ symbol: p.symbol ?? symbol, tf: p.tf ?? tf });
    if (focus && !p.symbol) u.set('signal', focus);
    router.replace(`/charts?${u}`, { scroll: false });
  };
  const strategy = settings.data?.strategies[settings.data.activeMode];
  const opt = (value: Layer, label: string) => ({ value, label });
  return (
    <div className="space-y-4">
      <Card className="p-3! sm:p-4!">
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-36">
            <span className="sr-only">{t('market')}</span>
            <select className="field num font-bold" value={symbol} onChange={(e) => go({ symbol: e.target.value })}>
              {radar.map((r) => <option key={r.symbol} value={r.symbol}>{r.name}</option>)}
              {!row && symbol && <option value={symbol}>{symbol}</option>}
            </select>
          </label>
          <Segmented value={tf} onChange={(v) => go({ tf: v })} label={t('timeframe')} options={TIMEFRAMES.map((x) => ({ value: x, label: <span className="num">{x}</span> }))} />
          {row && (
            <div className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1">
              <StateBadge state={rowState(row)} />
              <SideBadge side={row.kind === 'BOOM' ? 'BUY' : 'SELL'} />
              <span className="num text-xl font-bold">{fmtPrice(row.price, row.decimals)}</span>
              <span className={cx('num text-sm font-semibold', (row.change1h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{fmtSigned(row.change1h)}</span>
            </div>
          )}
        </div>
        <div className="mt-3">
          <Chips
            label={t('chart.overlays')} value={layers} onChange={change}
            options={[
              opt('ema', 'EMA'), opt('bb', 'Bollinger'), opt('rsi', 'RSI'), opt('stoch', 'StochRSI'), opt('macd', 'MACD'), opt('adx', 'ADX'), opt('cci', 'CCI'),
              opt('levels', t('chart.levels')), opt('zones', t('chart.zones')), opt('spikes', t('chart.spikes')), opt('structure', t('chart.structure')), opt('trades', t('chart.trades')),
            ]}
          />
        </div>
      </Card>
      <ErrorNote error={settings.error} onRetry={settings.reload} />
      {row && strategy ? (
        <PriceChart symbol={symbol} tf={tf} kind={row.kind} nominal={row.nominal} decimals={row.decimals} layers={layers} strategy={strategy} signals={signals} focus={focus} />
      ) : (
        !settings.error && <Skeleton className="h-[60dvh]" />
      )}
      {shown && <SignalCard key={shown.id} signal={shown} />}
    </div>
  );
}

export default function ChartsPage() {
  return (
    <Suspense>
      <Charts />
    </Suspense>
  );
}

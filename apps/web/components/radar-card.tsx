'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChartCandlestick, ChevronDown, CircleX, TriangleAlert } from 'lucide-react';
import { COMPONENT_TEXT, gateText, type RadarRow, type RadarState } from '@spike/core';
import { fmtDur, fmtNum, fmtPrice, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { ringColor, ScoreRing } from './score-ring';
import { cx, SideBadge, STATE_STYLE, StateBadge } from './ui';

export const rowState = (r: RadarRow): RadarState | 'OPEN' => (r.openSignalId ? 'OPEN' : r.state);
export const trendKey = (bias: number) => (bias > 0.2 ? 'radar.up' : bias < -0.2 ? 'radar.down' : 'radar.flat') as 'radar.up' | 'radar.down' | 'radar.flat';

export function TrendIcon({ bias, size = 14 }: { bias: number; size?: number }) {
  const I = bias > 0.2 ? ArrowUpRight : bias < -0.2 ? ArrowDownRight : ArrowRight;
  return <I size={size} className={cx('shrink-0', bias > 0.2 ? 'text-up' : bias < -0.2 ? 'text-down' : 'text-ink3')} aria-hidden />;
}

export function RadarCard({ row: r, now }: { row: RadarRow; now: number | null }) {
  const { t, lang } = useI18n();
  const [more, setMore] = useState(false);
  const state = rowState(r);
  const s = r.spike;
  const line = (label: string, value: React.ReactNode, title?: string) => (
    <div className="flex items-baseline justify-between gap-3 py-1" title={title}>
      <dt className="text-ink3">{label}</dt>
      <dd className="text-end font-semibold">{value}</dd>
    </div>
  );
  const ticks = s.ticksSince === null ? '—' : fmtNum(s.ticksSince);
  const since = s.lastEpoch && now ? t('radar.ago', { t: fmtDur(now - s.lastEpoch) }) : s.ticksSince !== null && s.ticksSinceIsMinimum ? t('radar.over', { t: fmtDur(s.ticksSince) }) : '—';
  return (
    <article className={cx('glass flex min-w-0 flex-col rounded-2xl p-4 transition-[border-color,box-shadow] duration-500', STATE_STYLE[state].ring, r.stale && 'opacity-60')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="num text-base font-bold">{r.name}</h3>
            <SideBadge side={r.kind === 'BOOM' ? 'BUY' : 'SELL'} />
          </div>
          <div className="num mt-1 w-fit text-xl font-bold">{fmtPrice(r.price, r.decimals)}</div>
          <div className={cx('num w-fit text-xs font-semibold', (r.change1h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{fmtSigned(r.change1h)}</div>
          <div className="mt-2.5 flex items-center gap-2">
            <StateBadge state={state} />
            {r.entryTf && state !== 'OPEN' && <span className="num text-xs text-ink3" title={t('set.entrytfs')}>{r.entryTf}</span>}
          </div>
        </div>
        <ScoreRing score={r.score} min={r.minScore} color={ringColor(state)} />
      </div>
      <dl className="mt-3 border-t border-line pt-2 text-xs">
        {line(t('radar.lastspike'), since)}
        {line(t('radar.ticks'), <span className="num">{s.ticksSinceIsMinimum && s.ticksSince !== null ? `≥ ${ticks}` : ticks}</span>)}
        {line(t('radar.avg'), s.gaps ? <><span className="num">{fmtNum(s.gaps.mean)}</span> <span className="font-normal text-ink3">{t('radar.avg.n', { n: s.gaps.count })}</span></> : '—')}
        {line(
          t('radar.trend'),
          <span className="inline-flex items-center gap-1">
            <TrendIcon bias={r.trend.bias} />
            {t(trendKey(r.trend.bias))}
          </span>,
          Object.entries(r.trend.byTf).map(([k, v]) => `${k}: ${v > 0 ? '+' : ''}${v}`).join('  '),
        )}
        {line(t('radar.rsi'), <><span>{t(`radar.${r.rsi.state}`)}</span> <span className="num font-normal text-ink3">RSI {fmtNum(r.rsi.fast)} / {fmtNum(r.rsi.slow)}</span></>)}
        {line(t('radar.momentum'), <span className="num">{fmtSigned(r.momentum, 0, '')}</span>)}
      </dl>
      <div className="mt-auto flex items-center gap-2 pt-3">
        <Link href={`/charts?symbol=${r.symbol}${r.entryTf ? `&tf=${r.entryTf}` : ''}`} className="inline-flex h-9 items-center gap-2 rounded-xl border border-line2 bg-panel2 px-3 text-xs font-semibold hover:border-accent/60">
          <ChartCandlestick size={15} aria-hidden />
          {t('radar.chart')}
        </Link>
        <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="ms-auto inline-flex h-9 items-center gap-1 rounded-xl px-2 text-xs font-semibold text-ink2 hover:text-ink">
          {t('radar.details')}
          <ChevronDown size={15} className={cx('transition', more && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {more && (
        <div className="mt-3 border-t border-line pt-3 text-xs">
          <ul className="space-y-2">
            {r.components.map((c) => (
              <li key={c.key} className="grid grid-cols-[6.5rem_1fr_2.2rem] items-center gap-2">
                <span className="truncate text-ink2">{COMPONENT_TEXT[c.key]?.[lang] ?? c.key}</span>
                <span className="h-1.5 rounded-full bg-line2/70">
                  <span className="block h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${c.value * 100}%` }} />
                </span>
                <span className="num text-end text-ink3">{Math.round(c.value * 100)}%</span>
              </li>
            ))}
          </ul>
          {r.gates.length > 0 && (
            <>
              <h4 className="mt-3 mb-1.5 font-bold">{t('radar.blockers')}</h4>
              <ul className="space-y-1.5 text-ink2">
                {r.gates.map((g) => (
                  <li key={g.key} className="flex gap-2">
                    {g.key === 'data_stale' ? <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" aria-hidden /> : <CircleX size={14} className="mt-0.5 shrink-0 text-down" aria-hidden />}
                    {gateText(g, lang)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </article>
  );
}

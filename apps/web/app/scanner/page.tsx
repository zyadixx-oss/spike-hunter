'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import type { RadarRow } from '@spike/core';
import { rowState, trendKey, TrendIcon } from '@/components/radar-card';
import { Card, cx, Empty, Segmented, SideBadge, Skeleton, StateBadge } from '@/components/ui';
import { fmtNum, fmtPrice, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import type { Key } from '@/lib/dict';

type Col = 'name' | 'price' | 'change' | 'spread' | 'trend' | 'rsi' | 'momentum' | 'vol' | 'spike' | 'score' | 'state';
const RANK = { READY: 4, OPEN: 3, WATCH: 2, WAIT: 1, AVOID: 0 };
const VAL: Record<Col, (r: RadarRow) => number | string | null> = {
  name: (r) => `${r.kind}${String(r.nominal).padStart(5, '0')}`,
  price: (r) => r.price,
  change: (r) => r.change1h,
  spread: (r) => (r.ask !== null && r.bid !== null && r.price ? (r.ask - r.bid) / r.price : null),
  trend: (r) => r.trend.bias,
  rsi: (r) => r.rsi.slow,
  momentum: (r) => r.momentum,
  vol: (r) => r.volatility,
  spike: (r) => r.spike.ticksSince,
  score: (r) => r.score,
  state: (r) => RANK[rowState(r)],
};
const COLS: [Col, Key][] = [
  ['name', 'market'], ['price', 'price'], ['change', 'scan.change'], ['spread', 'spread'], ['trend', 'radar.trend'], ['rsi', 'radar.rsi'], ['momentum', 'radar.momentum'], ['vol', 'radar.vol'], ['spike', 'scan.sincespike'], ['score', 'scan.score'], ['state', 'status'],
];

export default function Scanner() {
  const { t } = useI18n();
  const router = useRouter();
  const rows = useLive((s) => s.radar);
  const [kind, setKind] = useState<'all' | 'BOOM' | 'CRASH'>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ col: Col; desc: boolean }>({ col: 'score', desc: true });
  const list = useMemo(() => {
    const f = rows.filter((r) => (kind === 'all' || r.kind === kind) && r.name.toLowerCase().includes(q.trim().toLowerCase()));
    return f.sort((a, b) => {
      const x = VAL[sort.col](a);
      const y = VAL[sort.col](b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1);
    });
  }, [rows, kind, q, sort]);
  const go = (r: RadarRow) => router.push(`/charts?symbol=${r.symbol}${r.entryTf ? `&tf=${r.entryTf}` : ''}`);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={kind} onChange={setKind} label={t('market')} options={[{ value: 'all', label: t('all') }, { value: 'BOOM', label: 'Boom · BUY' }, { value: 'CRASH', label: 'Crash · SELL' }]} />
        <label className="relative min-w-40 flex-1 sm:max-w-64">
          <span className="sr-only">{t('scan.search')}</span>
          <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink3" aria-hidden />
          <input className="field ps-9!" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('scan.search')} />
        </label>
      </div>
      {!rows.length ? (
        <Skeleton className="h-96" />
      ) : !list.length ? (
        <Empty title={t('scan.empty')} />
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink3">
                {COLS.map(([c, k]) => {
                  const on = sort.col === c;
                  const I = sort.desc ? ArrowDown : ArrowUp;
                  return (
                    <th key={c} aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={cx('px-3 py-2 text-start font-semibold first:ps-5 last:pe-5', c === 'name' && 'sticky start-0 z-10 bg-panel')}>
                      <button type="button" onClick={() => setSort({ col: c, desc: on ? !sort.desc : c !== 'name' })} className={cx('inline-flex items-center gap-1 whitespace-nowrap hover:text-ink', on && 'text-ink')}>
                        {t(k)}
                        {on && <I size={13} aria-hidden />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.symbol} onClick={() => go(r)} className={cx('cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-white/3 [&>td]:px-3 [&>td]:py-3 [&>td]:whitespace-nowrap', r.stale && 'opacity-50')}>
                  <td className="sticky start-0 z-10 bg-panel ps-5!">
                    <button type="button" className="flex items-center gap-2">
                      <b className="num">{r.name}</b>
                      <SideBadge side={r.kind === 'BOOM' ? 'BUY' : 'SELL'} />
                    </button>
                  </td>
                  <td><span className="num font-semibold">{fmtPrice(r.price, r.decimals)}</span></td>
                  <td><span className={cx('num', (r.change1h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{fmtSigned(r.change1h)}</span></td>
                  <td><span className="num text-ink2">{r.ask !== null && r.bid !== null ? fmtPrice(r.ask - r.bid, r.decimals) : '—'}</span></td>
                  <td><span className="inline-flex items-center gap-1"><TrendIcon bias={r.trend.bias} />{t(trendKey(r.trend.bias))}</span></td>
                  <td><span className="num">{fmtNum(r.rsi.fast)} / {fmtNum(r.rsi.slow)}</span> <span className="text-xs text-ink3">{t(`radar.${r.rsi.state}`)}</span></td>
                  <td><span className="num">{fmtSigned(r.momentum, 0, '')}</span></td>
                  <td><span className="num">{r.volatility === null ? '—' : `${r.volatility.toFixed(1)}×`}</span></td>
                  <td>{r.spike.ticksSince === null ? '—' : t('scan.ticks', { n: `${r.spike.ticksSinceIsMinimum ? '≥' : ''}${fmtNum(r.spike.ticksSince)}` })}</td>
                  <td><span className="num text-base font-bold">{r.score === null ? '—' : Math.round(r.score)}</span></td>
                  <td className="pe-5!"><StateBadge state={rowState(r)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

'use client';
import Link from 'next/link';
import { Activity, Bell, Percent, Radar, Target, Wallet } from 'lucide-react';
import { AlertList } from '@/components/alert-list';
import { rowState } from '@/components/radar-card';
import { ringColor, ScoreRing } from '@/components/score-ring';
import { SignalCard } from '@/components/signal-card';
import { Card, cx, Empty, ErrorNote, SideBadge, Skeleton, Stat, StateBadge, useFetch } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtNum, fmtPct, fmtPrice, fmtR, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

const more = 'text-xs font-semibold text-accent hover:underline';

export default function Dashboard() {
  const { t } = useI18n();
  const version = useLive((s) => s.signalVersion);
  const open = useLive((s) => s.open);
  const radar = useLive((s) => s.radar);
  const alertsLive = useLive((s) => s.alerts);
  const perf = useFetch((s) => api.performance({}, s), [version]);
  const paper = useFetch(() => api.paper(), [version]);
  const alerts = useFetch(() => api.alerts(), [alertsLive]);
  const m = perf.data?.metrics;
  const todayKey = new Date().toISOString().slice(0, 10);
  const today = perf.data?.byPeriod.day.find((d) => d.key === todayKey)?.metrics;
  const top = [...radar].filter((r) => r.score !== null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 6);
  const wait = <Skeleton className="h-8 w-24" />;
  return (
    <div className="space-y-4 sm:space-y-5">
      <ErrorNote error={perf.error} onRetry={perf.reload} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label={t('dash.open')} value={open.length} icon={<Target size={16} />} sub={open.length ? <span className="num">{fmtR(open.reduce((a, s) => a + s.currentR, 0))}</span> : t('sig.paper')} />
        <Stat label={t('dash.today')} value={m ? fmtR(today?.totalR ?? 0) : wait} tone={(today?.totalR ?? 0) > 0 ? 'up' : (today?.totalR ?? 0) < 0 ? 'down' : undefined} icon={<Activity size={16} />} sub={t('dash.today.n', { n: today?.trades ?? 0 })} />
        <Stat label={t('dash.winrate')} value={m ? fmtPct(m.winRate) : wait} icon={<Percent size={16} />} sub={<>{t('dash.winrate.n', { n: m?.trades ?? 0 })}{m && m.trades > 0 && m.trades < 100 && ` · ${t('dash.small')}`}</>} />
        <Stat label={t('dash.paper')} value={paper.data ? `$${fmtNum(paper.data.balance, 2)}` : wait} icon={<Wallet size={16} />} sub={paper.data && <span className="num">{fmtSigned((paper.data.balance / paper.data.startBalance - 1) * 100)}</span>} />
      </div>

      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[1.55fr_1fr]">
        <div className="min-w-0 space-y-4">
          {open.length ? (
            open.slice(0, 3).map((s) => <SignalCard key={s.id} signal={s} />)
          ) : (
            <Card>
              <Empty icon={<Radar size={34} />} title={t('dash.none')} hint={t('dash.none.d')} />
            </Card>
          )}
          {open.length > 3 && <Link href="/signals" className={more}>{t('dash.viewall')} ({open.length})</Link>}
          <Card title={t('dash.recent')} icon={<Bell size={17} />} action={<Link href="/alerts" className={more}>{t('dash.viewall')}</Link>}>
            {alerts.error ? <ErrorNote error={alerts.error} onRetry={alerts.reload} /> : !alerts.data ? <Skeleton className="h-32" /> : alerts.data.length ? <AlertList items={alerts.data.slice(0, 6)} /> : <Empty title={t('dash.noalerts')} />}
          </Card>
        </div>
        <Card title={t('dash.top')} icon={<Radar size={17} />} action={<Link href="/radar" className={more}>{t('dash.viewall')}</Link>} className="h-fit">
          {!top.length ? (
            <Skeleton className="h-80" />
          ) : (
            <ul className="divide-y divide-line">
              {top.map((r) => (
                <li key={r.symbol}>
                  <Link href={`/charts?symbol=${r.symbol}${r.entryTf ? `&tf=${r.entryTf}` : ''}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-white/3">
                    <ScoreRing score={r.score} min={r.minScore} size={54} color={ringColor(rowState(r))} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <b className="num text-sm">{r.name}</b>
                        <SideBadge side={r.kind === 'BOOM' ? 'BUY' : 'SELL'} />
                      </span>
                      <span className="mt-1 block"><StateBadge state={rowState(r)} /></span>
                    </span>
                    <span className="text-end">
                      <span className="num block text-sm font-semibold">{fmtPrice(r.price, r.decimals)}</span>
                      <span className={cx('num text-xs', (r.change1h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{fmtSigned(r.change1h)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

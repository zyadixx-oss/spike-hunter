'use client';
import Link from 'next/link';
import { Radar } from 'lucide-react';
import { SignalCard } from '@/components/signal-card';
import { SignalTable } from '@/components/signal-table';
import { Card, Empty, ErrorNote, Skeleton, useFetch } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

export default function SignalsPage() {
  const { t } = useI18n();
  const open = useLive((s) => s.open);
  const version = useLive((s) => s.signalVersion);
  const closed = useFetch((s) => api.signals({ status: 'CLOSED', limit: 10 }, s), [version]);
  return (
    <div className="space-y-5">
      {open.length ? (
        <div className="grid items-start gap-4 xl:grid-cols-2">{open.map((s) => <SignalCard key={s.id} signal={s} />)}</div>
      ) : (
        <Card><Empty icon={<Radar size={34} />} title={t('dash.none')} hint={t('dash.none.d')} /></Card>
      )}
      <Card title={t('signals.closed')} action={<Link href="/history" className="text-xs font-semibold text-accent hover:underline">{t('dash.viewall')}</Link>}>
        {closed.error ? <ErrorNote error={closed.error} onRetry={closed.reload} /> : !closed.data ? <Skeleton className="h-40" /> : closed.data.items.length ? <SignalTable items={closed.data.items} /> : <Empty title={t('signals.noclosed')} />}
      </Card>
    </div>
  );
}

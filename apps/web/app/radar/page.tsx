'use client';
import { useState } from 'react';
import { Info } from 'lucide-react';
import type { RadarState } from '@spike/core';
import { RadarCard, rowState } from '@/components/radar-card';
import { Card, Empty, Segmented, Skeleton, useNow } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';

type F = 'all' | RadarState | 'OPEN';
const FILTERS: F[] = ['all', 'READY', 'WATCH', 'AVOID', 'WAIT', 'OPEN'];

export default function RadarPage() {
  const { t } = useI18n();
  const rows = useLive((s) => s.radar);
  const now = useNow();
  const [f, setF] = useState<F>('all');
  const shown = rows.filter((r) => f === 'all' || rowState(r) === f);
  const count = (x: F) => (x === 'all' ? rows.length : rows.filter((r) => rowState(r) === x).length);
  return (
    <div className="space-y-4">
      <Segmented value={f} onChange={setF} label={t('status')} options={FILTERS.map((x) => ({ value: x, label: <>{x === 'all' ? t('all') : t(`state.${x}`)} <span className="num text-ink3">{count(x)}</span></> }))} />
      <p className="flex items-start gap-2 text-sm leading-relaxed text-ink2">
        <Info size={16} className="mt-1 shrink-0 text-accent" aria-hidden />
        <span>{t('radar.memory')} {t('radar.intro')}</span>
      </p>
      {!rows.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-80" />)}</div>
      ) : shown.length ? (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{shown.map((r) => <RadarCard key={r.symbol} row={r} now={now} />)}</div>
      ) : (
        <Card><Empty title={t('radar.empty')} /></Card>
      )}
    </div>
  );
}

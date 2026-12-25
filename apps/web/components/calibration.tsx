'use client';
import { CircleCheck, CircleHelp } from 'lucide-react';
import { CALIBRATION_MIN_TRADES, type Calibration } from '@spike/core';
import { fmtPct, fmtR } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Shows whether the agreement score has any proven relation to winning. */
export function CalibrationPanel({ data: c }: { data: Calibration }) {
  const { t } = useI18n();
  const rows = c.buckets.filter((b) => b.n > 0);
  return (
    <div>
      <p className="mb-3 flex items-start gap-2 text-sm leading-relaxed">
        {c.proven ? <CircleCheck size={17} className="mt-1 shrink-0 text-up" aria-hidden /> : <CircleHelp size={17} className="mt-1 shrink-0 text-warn" aria-hidden />}
        <span>
          <b>{c.proven ? t('cal.proven') : t('cal.unproven')}</b>{' '}
          <span className="text-ink2">{c.n < CALIBRATION_MIN_TRADES ? t('cal.need', { n: CALIBRATION_MIN_TRADES, have: c.n }) : c.pValue !== null && <span className="num">p = {c.pValue.toFixed(3)}, r = {c.correlation?.toFixed(2)}</span>}</span>
        </span>
      </p>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink3 [&>th]:px-2 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
                <th>{t('cal.band')}</th><th>{t('cal.n')}</th><th>{t('cal.actual')}</th><th>{t('cal.ci')}</th><th>{t('bt.avg')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.from} className="border-b border-line/60 last:border-0 [&>td]:px-2 [&>td]:py-2">
                  <td><span className="num font-semibold">{b.from}–{Math.floor(b.to)}</span></td>
                  <td><span className="num">{b.n}</span></td>
                  <td><span className="num">{fmtPct(b.winRate)}</span></td>
                  <td><span className="num text-ink3">{b.ci ? `${fmtPct(b.ci[0], 0)} – ${fmtPct(b.ci[1], 0)}` : '—'}</span></td>
                  <td><span className="num">{fmtR(b.avgR)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

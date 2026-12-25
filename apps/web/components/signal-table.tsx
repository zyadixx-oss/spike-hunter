'use client';
import { useCallback, useState } from 'react';
import type { SignalDto } from '@spike/core';
import { fmtDateTime, fmtPrice, fmtR } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SignalCard } from './signal-card';
import { cx, Modal, SideBadge } from './ui';

/** Rows open the full signal card. Collapses to cards on small screens. */
export function SignalTable({ items }: { items: SignalDto[] }) {
  const { t, lang } = useI18n();
  const [pick, setPick] = useState<SignalDto | null>(null);
  const close = useCallback(() => setPick(null), []);
  const res = (s: SignalDto) => (s.status === 'OPEN' ? s.currentR : s.realizedR);
  const tone = (r: number) => (r > 0.005 ? 'text-up' : r < -0.005 ? 'text-down' : 'text-ink2');
  const outcome = (s: SignalDto) => (s.status === 'OPEN' ? t('sig.open') : s.closeReason ? t(`ev.${s.closeReason}`) : t('sig.closed'));
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-start text-xs text-ink3 [&>th]:px-3 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
              <th>{t('time')}</th><th>{t('market')}</th><th>{t('side')}</th><th>{t('timeframe')}</th><th>{t('sig.score')}</th><th>{t('sig.entry')}</th><th>SL</th><th>TP1</th><th>{t('status')}</th><th>{t('result')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id} onClick={() => setPick(s)} className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-white/3 [&>td]:px-3 [&>td]:py-2.5 [&>td]:whitespace-nowrap">
                <td className="text-xs text-ink2">
                  <button type="button" className="num hover:text-ink">{fmtDateTime(s.issuedAt, lang)}</button>
                </td>
                <td><span className="num font-semibold">{s.name}</span></td>
                <td><SideBadge side={s.side} /></td>
                <td><span className="num">{s.entryTf}</span></td>
                <td><span className="num">{s.score}</span></td>
                <td><span className="num">{fmtPrice(s.plan.entry, s.decimals)}</span></td>
                <td><span className="num text-ink2">{fmtPrice(s.plan.sl, s.decimals)}</span></td>
                <td><span className="num text-ink2">{fmtPrice(s.plan.tp[0], s.decimals)}</span></td>
                <td className={cx('text-xs', s.status === 'OPEN' && 'font-semibold text-accent')}>{outcome(s)}</td>
                <td><span className={cx('num font-bold', tone(res(s)))}>{fmtR(res(s))}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {items.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => setPick(s)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-bg/40 p-3 text-start">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <b className="num text-sm">{s.name}</b>
                  <SideBadge side={s.side} />
                  <span className="num text-xs text-ink3">{s.entryTf} · {s.score}</span>
                </span>
                <span className="mt-1 block text-xs text-ink3">
                  <span className="num">{fmtDateTime(s.issuedAt, lang)}</span> · {outcome(s)}
                </span>
              </span>
              <span className={cx('num text-base font-bold', tone(res(s)))}>{fmtR(res(s))}</span>
            </button>
          </li>
        ))}
      </ul>
      <Modal open={pick !== null} onClose={close} title={pick ? <span className="num">{pick.name}</span> : ''}>
        {pick && <SignalCard signal={pick} detailed />}
      </Modal>
    </>
  );
}

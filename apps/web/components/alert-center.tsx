'use client';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, CircleX, Target, TriangleAlert, X, Zap } from 'lucide-react';
import type { AlertDto, AlertType } from '@spike/core';
import { fmtPrice, fmtR } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { live } from '@/lib/live';
import { getPrefs, type DevicePrefs } from '@/lib/prefs';
import { playAlert, unlockAudio } from '@/lib/sound';
import { cx } from './ui';

export const ALERT_GROUP: Record<AlertType, keyof DevicePrefs['events']> = {
  SIGNAL: 'signal', NEAR: 'near', TP1: 'targets', TP2: 'targets', TP3: 'targets', SL: 'stop', BREAKEVEN: 'closed', EXPIRED: 'closed', INVALIDATED: 'closed', FEED_DOWN: 'feed', FEED_UP: 'feed',
};

export function AlertIcon({ type, size = 18 }: { type: AlertType; size?: number }) {
  if (type === 'SIGNAL') return <Zap size={size} className="text-accent" aria-hidden />;
  if (type.startsWith('TP')) return <Target size={size} className="text-up" aria-hidden />;
  if (type === 'SL') return <CircleX size={size} className="text-down" aria-hidden />;
  if (type === 'FEED_DOWN' || type === 'INVALIDATED') return <TriangleAlert size={size} className="text-warn" aria-hidden />;
  return <Bell size={size} className="text-warn" aria-hidden />;
}

function wanted(a: AlertDto, p: DevicePrefs): boolean {
  if (!p.events[ALERT_GROUP[a.type]]) return false;
  if (a.symbol && p.symbols && !p.symbols.includes(a.symbol)) return false;
  return a.score === null || a.score >= p.minScore;
}

export function useAlertText() {
  const { t } = useI18n();
  return (a: AlertDto) => ({
    title: t(`ev.${a.type}`),
    body: [a.name, a.side, a.price !== null ? fmtPrice(a.price, a.decimals) : null, a.r !== null ? fmtR(a.r) : null, (a.type === 'SIGNAL' || a.type === 'NEAR') && a.score !== null ? `${a.score}/100` : null].filter(Boolean).join(' · '),
  });
}

/** Turns server alerts into toasts, sounds and system notifications, following this device's settings. */
export function AlertCenter() {
  const { t } = useI18n();
  const text = useAlertText();
  const [toasts, setToasts] = useState<AlertDto[]>([]);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(
    () =>
      live.onAlert((a) => {
        const p = getPrefs();
        if (!wanted(a, p)) return;
        setToasts((x) => [a, ...x].slice(0, 4));
        setTimeout(() => setToasts((x) => x.filter((y) => y !== a)), 9000);
        if (p.sound) playAlert(a.type, p.volume);
        if (p.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const { title, body } = text(a);
          const url = a.signalId ? '/signals' : '/radar';
          const opts = { body, icon: '/icon-192.png', badge: '/icon-192.png', tag: `sh-${a.id}`, data: { url } };
          void (async () => {
            const reg = await navigator.serviceWorker?.getRegistration();
            if (reg) await reg.showNotification(title, opts);
            else new Notification(title, opts);
          })().catch(() => {});
        }
      }),
    [text],
  );

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-3 top-3 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:end-4 sm:w-96">
      <AnimatePresence>
        {toasts.map((a) => {
          const { title, body } = text(a);
          return (
            <motion.div key={`${a.id}-${a.type}`} layout initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} className={cx('pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-line2 bg-panel p-3 shadow-2xl shadow-black/60')}>
              <span className="mt-0.5">
                <AlertIcon type={a.type} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">{title}</p>
                {body && <p className="num w-fit max-w-full text-xs text-ink2">{body}</p>}
              </div>
              <button type="button" aria-label={t('nav.close')} onClick={() => setToasts((x) => x.filter((y) => y !== a))} className="rounded p-1 text-ink3 hover:text-ink">
                <X size={15} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

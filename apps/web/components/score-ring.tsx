'use client';
import { motion } from 'framer-motion';
import { useI18n } from '@/lib/i18n';

const R = 42;
const C = 2 * Math.PI * R;

/** Animated agreement gauge. The tick on the ring marks the score needed for a signal. */
export function ScoreRing({ score, min, size = 104, color = 'var(--color-accent)' }: { score: number | null; min?: number; size?: number; color?: string }) {
  const { t } = useI18n();
  const v = Math.max(0, Math.min(100, score ?? 0));
  const a = min === undefined ? null : ((min / 100) * 360 - 90) * (Math.PI / 180);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-label={t('radar.agreement')}>
      <svg viewBox="0 0 100 100" className="size-full">
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--color-line2)" strokeWidth="7" opacity="0.6" />
        <motion.circle
          cx="50" cy="50" r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" transform="rotate(-90 50 50)" strokeDasharray={C}
          initial={false}
          animate={{ strokeDashoffset: C * (1 - v / 100) }}
          transition={{ type: 'spring', stiffness: 60, damping: 18 }}
          style={{ filter: `drop-shadow(0 0 5px color-mix(in srgb, ${color} 60%, transparent))` }}
        />
        {a !== null && (
          <line x1={50 + 36.5 * Math.cos(a)} y1={50 + 36.5 * Math.sin(a)} x2={50 + 47.5 * Math.cos(a)} y2={50 + 47.5 * Math.sin(a)} stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-2xl leading-none font-bold" style={{ fontSize: size * 0.24 }}>
          {score === null ? '—' : Math.round(v)}
        </span>
        {size >= 90 && <span className="num mt-1 text-[10px] text-ink3">/ 100</span>}
      </div>
    </div>
  );
}

export const ringColor = (state: string): string =>
  state === 'READY' ? 'var(--color-up)' : state === 'WATCH' ? 'var(--color-warn)' : state === 'AVOID' ? 'var(--color-down)' : state === 'OPEN' ? 'var(--color-accent)' : 'var(--color-ink3)';

'use client';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, LoaderCircle, X } from 'lucide-react';
import type { RadarState, Side } from '@spike/core';
import { ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, action, children, className, icon }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <section className={cx('glass min-w-0 rounded-2xl p-4 sm:p-5', className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className="flex items-center gap-2 text-base font-bold">
            {icon && <span className="text-accent">{icon}</span>}
            {title}
          </h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'soft' | 'ghost' | 'danger'; size?: 'sm' | 'md'; busy?: boolean };
export function Button({ variant = 'soft', size = 'md', busy, className, children, disabled, ...p }: BtnProps) {
  return (
    <button
      type="button"
      {...p}
      disabled={disabled || busy}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-9 px-3 text-xs' : 'h-10 px-4 text-sm',
        variant === 'primary' && 'bg-accent text-bg shadow-[0_0_24px_-6px] shadow-accent/60 hover:brightness-110',
        variant === 'soft' && 'border border-line2 bg-panel2 text-ink hover:border-accent/60',
        variant === 'ghost' && 'text-ink2 hover:bg-white/5 hover:text-ink',
        variant === 'danger' && 'border border-down/40 bg-down/10 text-ink hover:bg-down/20',
        className,
      )}
    >
      {busy && <LoaderCircle size={16} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; className?: string }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-bg/60 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('relative h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition', value === o.value ? 'text-ink' : 'text-ink3 hover:text-ink')}
        >
          {value === o.value && <motion.span layoutId={id} className="absolute inset-0 rounded-lg bg-line2" transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }} />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block min-w-0', className)}>
      <span className="mb-1.5 block text-xs font-semibold text-ink2">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-down">{error}</span> : hint ? <span className="mt-1 block text-xs leading-relaxed text-ink3">{hint}</span> : null}
    </label>
  );
}

/** Keeps partial input ("1.") while typing and reports only valid numbers. */
export function NumberInput({ value, onChange, min, max, step = 1, disabled, invalid, id }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; invalid?: boolean; id?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value && t !== '' ? t : String(value)));
  }, [value]);
  return (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      className={cx('field num', invalid && 'border-down!')}
      value={text}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => text === '' && setText(String(value))}
    />
  );
}

export function Toggle({ checked, onChange, label, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; hint?: ReactNode }) {
  return (
    <label className={cx('flex items-center justify-between gap-4 py-1.5', disabled && 'opacity-50')}>
      <span className="min-w-0 text-sm">
        {label}
        {hint && <span className="mt-0.5 block text-xs leading-relaxed text-ink3">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full bg-line2 transition peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:start-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:transition-all peer-checked:after:start-[1.375rem]"
      />
    </label>
  );
}

export function Chips<T extends string>({ options, value, onChange, disabled, label }: { options: { value: T; label: ReactNode }[]; value: T[]; onChange: (v: T[]) => void; disabled?: boolean; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={cx('h-9 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-50', on ? 'border-accent/70 bg-accent/15 text-ink' : 'border-line2 text-ink3 hover:text-ink')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function SideBadge({ side }: { side: Side }) {
  return <span className={cx('num rounded-md px-2 py-0.5 text-xs font-bold', side === 'BUY' ? 'bg-up/15 text-up' : 'bg-down/15 text-down')}>{side}</span>;
}

export const STATE_STYLE: Record<RadarState | 'OPEN', { dot: string; text: string; ring: string }> = {
  READY: { dot: 'bg-up', text: 'text-up', ring: 'border-up/50 shadow-[0_0_30px_-10px] shadow-up/50' },
  WATCH: { dot: 'bg-warn', text: 'text-warn', ring: 'border-warn/30' },
  AVOID: { dot: 'bg-down', text: 'text-down', ring: 'border-line' },
  WAIT: { dot: 'bg-ink3', text: 'text-ink2', ring: 'border-line' },
  OPEN: { dot: 'bg-accent', text: 'text-accent', ring: 'border-accent/40' },
};

export function StateBadge({ state }: { state: RadarState | 'OPEN' }) {
  const { t } = useI18n();
  const s = STATE_STYLE[state];
  return (
    <span title={state === 'OPEN' ? undefined : t(`state.${state}.d`)} className={cx('inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap', s.text)}>
      <span className={cx('size-2 rounded-full', s.dot, state === 'READY' && 'pulse-dot')} aria-hidden />
      {t(`state.${state}`)}
    </span>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'up' | 'down' | undefined; icon?: ReactNode }) {
  return (
    <div className="glass min-w-0 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink3">
        {label}
        {icon && <span className="text-ink3">{icon}</span>}
      </div>
      <div className={cx('num mt-1.5 w-fit text-2xl font-bold', tone === 'up' && 'text-up', tone === 'down' && 'text-down')}>{value}</div>
      {sub && <div className="mt-1 text-xs leading-relaxed text-ink3">{sub}</div>}
    </div>
  );
}

export function Empty({ title, hint, icon, action }: { title: ReactNode; hint?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      {icon && <div className="mb-1 text-ink3">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-md text-sm leading-relaxed text-ink3">{hint}</p>}
      {action}
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div className={cx('animate-pulse rounded-2xl bg-panel2/70', className)} />;

export function useErrorText(): (e: unknown) => string {
  const { t } = useI18n();
  return (e) => (e instanceof ApiError ? (e.status === 0 ? t('err.offline') : e.status === 401 || e.status === 403 ? t('err.auth') : e.message) : String((e as Error)?.message ?? e));
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const text = useErrorText();
  if (!error) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-down/40 bg-down/10 px-4 py-3 text-sm">
      <CircleAlert size={18} className="shrink-0 text-down" aria-hidden />
      <span className="min-w-0 flex-1 leading-relaxed">{text(error)}</span>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,select,summary')];
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', key);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', key);
      document.body.style.overflow = '';
      back?.focus();
    };
  }, [open, onClose]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  // Rendered on <body>: a parent with backdrop-filter would otherwise clip the fixed overlay.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 overflow-y-auto bg-bg/80 p-3 backdrop-blur-sm sm:p-8" onClick={onClose}>
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="mx-auto w-full max-w-2xl rounded-2xl border border-line2 bg-panel p-4 outline-none sm:p-6"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">{title}</h2>
              <Button variant="ghost" size="sm" onClick={onClose} aria-label={t('nav.close')}>
                <X size={18} />
              </Button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Fetches on mount and whenever `deps` change; keeps the previous data while refreshing. */
export function useFetch<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]): { data: T | null; error: unknown; loading: boolean; reload: () => void } {
  const [s, set] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const [n, bump] = useState(0);
  const f = useRef(fn);
  f.current = fn;
  useEffect(() => {
    const c = new AbortController();
    set((p) => ({ ...p, loading: true }));
    f.current(c.signal).then(
      (data) => !c.signal.aborted && set({ data, error: null, loading: false }),
      (error) => !c.signal.aborted && set((p) => ({ ...p, error, loading: false })),
    );
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...s, reload: () => bump((x) => x + 1) };
}

/** Re-renders every second for countdowns; null until mounted to keep server and client markup equal. */
export function useNow(): number | null {
  const [now, set] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => set(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

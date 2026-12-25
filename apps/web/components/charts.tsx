'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MemorylessTest, Metrics } from '@spike/core';
import { fmtDateTime, fmtNum, fmtR, isolate, loc } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { cx } from './ui';

/** Fixed order; validated for colour-vision deficiency on the panel colour. */
export const SERIES_COLORS = ['#00a3dc', '#c98500', '#9085e9'];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceTicks(lo: number, hi: number, n = 4): number[] {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.abs(v) < 1e-9 ? 0 : v);
  return out;
}

export interface Series {
  label: string;
  color: string;
  points: { time: number; value: number }[];
}

/** Cumulative step lines with crosshair, shared tooltip and an optional sample split. */
export function CumulativeChart({ series, from, to, split, format = (v) => fmtR(v), height = 260, baseline = 0, tick = (v) => fmtNum(v, Math.abs(v) < 10 && v % 1 !== 0 ? 1 : 0) }: {
  series: Series[]; from: number; to: number; split?: { at: number; label: [string, string] }; format?: (v: number) => string; height?: number; baseline?: number; tick?: (v: number) => string;
}) {
  const { lang } = useI18n();
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const m = { t: split ? 24 : 12, r: 14, b: 26, l: 52 };
  const vals = series.flatMap((s) => s.points.map((p) => p.value)).concat(baseline);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) * 0.02 || 1) * 0.08;
  lo -= pad;
  hi += pad;
  const iw = Math.max(10, w - m.l - m.r);
  const ih = height - m.t - m.b;
  const x = (t: number) => m.l + ((t - from) / Math.max(1, to - from)) * iw;
  const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo)) * ih;
  const valueAt = (s: Series, t: number) => {
    let v = baseline;
    for (const p of s.points) {
      if (p.time > t) break;
      v = p.value;
    }
    return v;
  };
  const path = (s: Series) => {
    let d = `M${x(from)},${y(baseline)}`;
    for (const p of s.points) d += `H${x(p.time).toFixed(1)}V${y(p.value).toFixed(1)}`;
    return `${d}H${x(to)}`;
  };
  const xn = Math.max(2, Math.min(6, Math.floor(iw / 130)));
  const xt = Array.from({ length: xn }, (_, i) => from + ((to - from) * i) / (xn - 1));
  const short = to - from < 3 * 86400;
  const label = (t: number) =>
    isolate(new Date(t * 1000).toLocaleString(loc(lang), short ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false } : { day: 'numeric', month: 'short' }), lang);
  const ht = hover === null ? null : from + ((hover - m.l) / iw) * (to - from);
  return (
    <div ref={ref} dir="ltr" className="relative w-full select-none" style={{ height }}>
      {w > 0 && (
        <svg
          width={w} height={height} className="touch-pan-y" role="img" aria-label={series.map((s) => `${s.label}: ${format(s.points[s.points.length - 1]?.value ?? baseline)}`).join(', ')}
          onPointerMove={(e) => {
            const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
            setHover(Math.max(m.l, Math.min(m.l + iw, px)));
          }}
          onPointerLeave={() => setHover(null)}
        >
          {niceTicks(lo, hi).map((v) => (
            <g key={v}>
              <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
              <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className="num fill-ink3 text-[11px]">{tick(v)}</text>
            </g>
          ))}
          <line x1={m.l} x2={m.l + iw} y1={y(baseline)} y2={y(baseline)} stroke="var(--color-line2)" strokeWidth="1.5" />
          {xt.map((t, i) => (
            <text key={i} x={x(t)} y={height - 7} textAnchor={i === 0 ? 'start' : i === xt.length - 1 ? 'end' : 'middle'} className="fill-ink3 text-[11px]">{label(t)}</text>
          ))}
          {split && (
            <g>
              <line x1={x(split.at)} x2={x(split.at)} y1={m.t - 6} y2={m.t + ih} stroke="var(--color-ink2)" strokeWidth="1.5" strokeDasharray="6 4" />
              <text x={x(split.at) - 6} y={m.t - 10} textAnchor="end" className="fill-ink2 text-[11px]">{split.label[0]}</text>
              <text x={x(split.at) + 6} y={m.t - 10} className="fill-ink2 text-[11px]">{split.label[1]}</text>
            </g>
          )}
          {series.length === 1 && series[0]!.points.length > 0 && <path d={`${path(series[0]!)}V${y(baseline)}H${x(from)}Z`} fill={series[0]!.color} opacity="0.1" />}
          {series.map((s) => (
            <g key={s.label}>
              <path d={path(s)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
              <circle cx={x(to)} cy={y(s.points[s.points.length - 1]?.value ?? baseline)} r="4" fill={s.color} stroke="var(--color-panel)" strokeWidth="2" />
            </g>
          ))}
          {hover !== null && ht !== null && (
            <g>
              <line x1={hover} x2={hover} y1={m.t} y2={m.t + ih} stroke="var(--color-ink3)" />
              {series.map((s) => (
                <circle key={s.label} cx={hover} cy={y(valueAt(s, ht))} r="4.5" fill={s.color} stroke="var(--color-panel)" strokeWidth="2" />
              ))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && ht !== null && (
        <div className="pointer-events-none absolute top-2 z-10 rounded-lg border border-line2 bg-panel px-3 py-2 text-xs shadow-xl" style={hover > w / 2 ? { right: w - hover + 12 } : { left: hover + 12 }}>
          <div className="mb-1 text-ink3">{fmtDateTime(Math.round(ht), lang)}</div>
          {series.map((s) => (
            <div key={s.label} className="flex items-center gap-2 whitespace-nowrap">
              <span className="h-0.5 w-3 rounded" style={{ background: s.color }} />
              <b className="num">{format(valueAt(s, ht))}</b>
              {series.length > 1 && <span className="text-ink2">{s.label}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-2">
          <span className="h-0.5 w-4 rounded" style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Horizontal bars around zero: result in R per group. */
export function ResultBars({ rows }: { rows: { key: string; label: ReactNode; metrics: Metrics }[] }) {
  const { t } = useI18n();
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.metrics.totalR)));
  return (
    <ul className="space-y-2.5">
      {rows.map(({ key, label, metrics: m }) => {
        const pos = m.totalR >= 0;
        const wPct = (Math.abs(m.totalR) / max) * 50;
        return (
          <li key={key} className="grid grid-cols-[5.5rem_1fr_4.5rem] items-center gap-3 text-sm" title={t('perf.wl', { w: m.wins, l: m.losses, b: m.breakeven })}>
            <span className="min-w-0">
              <span className="num block w-fit font-semibold">{label}</span>
              <span className="block text-[11px] text-ink3">{m.trades} · {m.winRate === null ? '—' : `${Math.round(m.winRate * 100)}%`}</span>
            </span>
            <span dir="ltr" className="relative h-4">
              <span className="absolute inset-y-[-4px] left-1/2 w-px bg-line2" aria-hidden />
              <span className={cx('absolute inset-y-0', pos ? 'left-1/2 rounded-r bg-up' : 'right-1/2 rounded-l bg-down')} style={{ width: `${Math.max(0.6, wPct)}%` }} />
            </span>
            <span className="num text-end font-bold">{fmtR(m.totalR)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Observed spike rate by elapsed ticks, with 95% intervals and the overall rate as reference. */
export function HazardChart({ test }: { test: MemorylessTest }) {
  const { t } = useI18n();
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const h = 210;
  const m = { t: 14, r: 12, b: 40, l: 40 };
  const b = test.buckets;
  const hi = Math.max(...b.map((x) => x.hi)) * 1000 * 1.08;
  const iw = Math.max(10, w - m.l - m.r);
  const ih = h - m.t - m.b;
  const y = (v: number) => m.t + (1 - v / hi) * ih;
  const slot = iw / b.length;
  const bw = Math.min(24, slot * 0.5);
  const base = test.baseRate * 1000;
  return (
    <div ref={ref} dir="ltr" className="relative w-full" style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={t('bt.mem.y')} onPointerLeave={() => setHover(null)}>
          {niceTicks(0, hi, 3).map((v) => (
            <g key={v}>
              <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
              <text x={m.l - 7} y={y(v) + 4} textAnchor="end" className="num fill-ink3 text-[11px]">{fmtNum(v, v % 1 ? 1 : 0)}</text>
            </g>
          ))}
          {b.map((x, i) => {
            const cxp = m.l + slot * (i + 0.5);
            const top = y(x.rate * 1000);
            const base0 = m.t + ih;
            const r = Math.min(4, base0 - top);
            return (
              <g key={x.fromTicks} onPointerEnter={() => setHover(i)}>
                <rect x={m.l + slot * i} y={m.t} width={slot} height={ih} fill="transparent" />
                <path d={`M${cxp - bw / 2},${base0}V${top + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${base0}Z`} fill={SERIES_COLORS[0]} opacity={hover === null || hover === i ? 1 : 0.5} />
                <line x1={cxp} x2={cxp} y1={y(x.lo * 1000)} y2={y(x.hi * 1000)} stroke="var(--color-ink)" strokeWidth="1.5" />
                <text x={cxp} y={h - 22} textAnchor="middle" className="num fill-ink3 text-[10px]">{x.toTicks === null ? `${x.fromTicks}+` : `${x.fromTicks}–${x.toTicks}`}</text>
              </g>
            );
          })}
          <line x1={m.l} x2={m.l + iw} y1={y(base)} y2={y(base)} stroke="var(--color-ink2)" strokeWidth="1.5" strokeDasharray="6 4" />
          <text x={m.l + iw / 2} y={h - 5} textAnchor="middle" className="fill-ink3 text-[11px]">{t('bt.mem.x')}</text>
        </svg>
      )}
      {hover !== null && b[hover] && (
        <div className="num pointer-events-none absolute top-1 right-2 rounded-lg border border-line2 bg-panel px-3 py-1.5 text-xs">
          <b>{(b[hover]!.rate * 1000).toFixed(2)}</b> <span className="text-ink3">({(b[hover]!.lo * 1000).toFixed(2)} – {(b[hover]!.hi * 1000).toFixed(2)}) · n={b[hover]!.spikes}</span>
        </div>
      )}
    </div>
  );
}

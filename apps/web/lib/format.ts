import type { Lang } from '@spike/core';

export const loc = (l: Lang) => (l === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
/** Arabic dates keep their order inside left-to-right tables and charts. */
export const isolate = (s: string, l: Lang): string => (l === 'ar' ? `\u2067${s}\u2069` : s);

export const fmtPrice = (x: number | null | undefined, d: number): string =>
  x === null || x === undefined ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtNum = (x: number | null | undefined, d = 0): string =>
  x === null || x === undefined || Number.isNaN(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtR = (x: number | null | undefined, d = 2): string => (x === null || x === undefined ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}R`);
export const fmtPct = (x: number | null | undefined, d = 1): string => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(d)}%`);
export const fmtSigned = (x: number | null | undefined, d = 2, suffix = '%'): string =>
  x === null || x === undefined ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}${suffix}`;

export const fmtTime = (e: number, l: Lang, sec = false): string =>
  new Date(e * 1000).toLocaleTimeString(loc(l), { hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}), hour12: false });
export const fmtDateTime = (e: number, l: Lang): string =>
  isolate(new Date(e * 1000).toLocaleString(loc(l), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }), l);
export const fmtDate = (e: number, l: Lang): string => isolate(new Date(e * 1000).toLocaleDateString(loc(l), { day: 'numeric', month: 'short', year: 'numeric' }), l);
export const fmtDays = (n: number, l: Lang): string =>
  l === 'en' ? `${n} ${n === 1 ? 'day' : 'days'}` : n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : `${n} ${n % 100 >= 3 && n % 100 <= 10 ? 'أيام' : 'يوماً'}`;

/** 75 → 1:15, 4000 → 1:06:40 */
export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (x: number) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

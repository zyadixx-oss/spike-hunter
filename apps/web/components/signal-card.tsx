'use client';
import Link from 'next/link';
import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, ChartCandlestick, ChevronDown, CircleAlert, CircleCheck, Copy, Info, Layers } from 'lucide-react';
import { cancelConditions, LEVEL_TEXT, reasonText, type Lang, type SignalDto } from '@spike/core';
import { fmtDateTime, fmtDur, fmtPrice, fmtR, fmtTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { ScoreRing } from './score-ring';
import { Button, cx, SideBadge, useNow } from './ui';

function copyText(s: SignalDto, lang: Lang, note: string): string {
  const f = (x: number) => x.toFixed(s.decimals);
  const p = s.plan;
  return [
    `SPIKE HUNTER — ${s.name} ${s.side} (${s.entryTf})`,
    `Entry: ${f(p.entry)}`,
    `SL: ${f(p.sl)}`,
    ...p.tp.map((t, i) => `TP${i + 1}: ${f(t)} (1:${p.rr[i]})`),
    `Score: ${s.score}/100 (${LEVEL_TEXT[s.level][lang]})`,
    `${fmtDateTime(s.issuedAt, 'en')} → ${fmtDateTime(p.validUntil, 'en')}`,
    note,
  ].join('\n');
}

async function toClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API needs HTTPS; fall back for plain-HTTP local networks.
    const a = document.createElement('textarea');
    a.value = text;
    a.style.position = 'fixed';
    a.style.opacity = '0';
    document.body.append(a);
    a.select();
    const ok = document.execCommand('copy');
    a.remove();
    return ok;
  }
}

/** Where price stands between the stop and the last target. */
function Track({ s, price }: { s: SignalDto; price: number | null }) {
  const { sl, tp, dir, entry } = s.plan;
  const span = dir * (tp[2] - sl);
  // With far targets the stop and the entry would sit on top of each other, so that stretch keeps a minimum width.
  const risk = (dir * (entry - sl)) / span;
  const e = Math.max(risk, 0.12) * 100;
  const pos = (x: number) => {
    const at = (dir * (x - sl)) / span;
    return Math.max(0, Math.min(100, at <= risk ? (at / risk) * e : e + ((at - risk) / (1 - risk)) * (100 - e)));
  };
  const cur = price === null ? null : pos(price);
  return (
    <div className="num w-full pt-1 pb-6">
      <div className="relative h-2 rounded-full bg-line2/70">
        {cur !== null && (
          <motion.div
            className={cx('absolute inset-y-0 rounded-full', cur >= e ? 'bg-up' : 'bg-down')}
            initial={false}
            animate={{ left: `${Math.min(cur, e)}%`, width: `${Math.abs(cur - e)}%` }}
          />
        )}
        {[['SL', 0], ['E', e], ['TP1', pos(tp[0])], ['TP2', pos(tp[1])], ['TP3', 100]].map(([l, x], i) => (
          <div key={l} className="absolute top-0 h-2" style={{ left: `${x}%` }}>
            <span className={cx('absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded', i === 0 ? 'bg-down' : i === 1 ? 'bg-accent' : i - 1 <= s.tpHit ? 'bg-up' : 'bg-ink3')} />
            <span className={cx('absolute top-4 text-[10px] font-semibold text-ink3', i === 0 ? '' : i === 4 ? '-translate-x-full' : '-translate-x-1/2')}>{l}</span>
          </div>
        ))}
        {cur !== null && (
          <motion.span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-ink" initial={false} animate={{ left: `${cur}%` }} />
        )}
      </div>
    </div>
  );
}

export function SignalCard({ signal: s, detailed = false }: { signal: SignalDto; detailed?: boolean }) {
  const { t, lang } = useI18n();
  const now = useNow();
  const [copied, setCopied] = useState(false);
  const [more, setMore] = useState(detailed);
  const quote = useLive((x) => x.radar.find((r) => r.symbol === s.symbol));
  const p = s.plan;
  const d = s.decimals;
  const open = s.status === 'OPEN';
  const price = open ? (s.side === 'BUY' ? (quote?.bid ?? null) : (quote?.ask ?? null)) : s.exitPrice;
  const reasons = s.components.flatMap((c) => c.reasons);
  const pro = reasons.filter((r) => r.tone === 'for');
  const con = reasons.filter((r) => r.tone === 'against');
  const r = open ? s.currentR : s.realizedR;
  const left = now === null ? null : p.validUntil - now;
  const entrySide = quote ? (s.side === 'BUY' ? quote.ask : quote.bid) : null;
  const ran = open && entrySide !== null && p.dir * (entrySide - p.chaseLimit) > 0;
  const enterable = open && s.tpHit === 0 && left !== null && left > 0 && !ran;

  const cell = (label: string, value: string, cls?: string, note?: string) => (
    <div className="min-w-0 rounded-xl border border-line bg-bg/50 px-3 py-2">
      <div className="text-[11px] font-semibold text-ink3">{label}</div>
      <div className={cx('num w-fit text-sm font-bold sm:text-base', cls)}>{value}</div>
      {note && <div className="num w-fit text-[11px] text-ink3">{note}</div>}
    </div>
  );

  return (
    <article className={cx('glass min-w-0 rounded-2xl p-4 sm:p-5', open && (s.side === 'BUY' ? 'border-up/30' : 'border-down/30'))}>
      <div className="flex items-start gap-4">
        <ScoreRing score={s.score} size={76} color={s.side === 'BUY' ? 'var(--color-up)' : 'var(--color-down)'} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="num text-lg font-bold">{s.name}</h3>
            <SideBadge side={s.side} />
            <span className="num rounded-md bg-line2/70 px-2 py-0.5 text-xs font-semibold text-ink2">{s.entryTf}</span>
            <span className="rounded-md bg-line2/70 px-2 py-0.5 text-xs font-semibold text-ink2">{t('sig.paper')}</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-ink2">
            {t('sig.score')}: {LEVEL_TEXT[s.level][lang]} · {t(`mode.${s.mode}`)}
          </p>
          <p className="text-xs leading-relaxed text-ink3">{t('sig.score.note')}</p>
        </div>
        <div className="text-end">
          <div className="text-[11px] font-semibold text-ink3">{open ? t('sig.live') : t('sig.final')}</div>
          <div className={cx('num text-xl font-bold', r > 0.005 ? 'text-up' : r < -0.005 ? 'text-down' : 'text-ink')}>{fmtR(r)}</div>
          {!open && s.closeReason && <div className="text-[11px] text-ink3">{t(`ev.${s.closeReason}`)}</div>}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {cell(t('sig.entry'), fmtPrice(p.entry, d))}
        {cell(t('sig.sl'), fmtPrice(p.sl, d), 'text-down')}
        {p.tp.map((x, i) => (
          <div key={i} className={cx(i === 2 && 'col-span-2 sm:col-span-1')}>
            {cell(`${t('sig.tp', { n: i + 1 })}${s.tpHit > i ? ' ✓' : ''}`, fmtPrice(x, d), 'text-up', `1 : ${p.rr[i]}`)}
          </div>
        ))}
      </div>

      {p.zone && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-ink2">
          <Layers size={14} className={s.side === 'BUY' ? 'text-up' : 'text-down'} aria-hidden />
          <span className="font-semibold">{t(s.side === 'BUY' ? 'sig.zone.demand' : 'sig.zone.supply')}</span>
          <span className="num">{p.zone.tf}</span>
          <span className="num font-semibold text-ink" dir="ltr">{fmtPrice(p.zone.low, d)} – {fmtPrice(p.zone.high, d)}</span>
          <span className="text-ink3">· {p.zone.tests <= 1 ? t('sig.zone.fresh') : t('sig.zone.tests', { n: p.zone.tests })}</span>
        </p>
      )}

      <div className="mt-4">
        <Track s={s} price={price} />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink2">
        <span>
          {t('sig.issued')}: <span className="num">{fmtDateTime(s.issuedAt, lang)}</span>
        </span>
        {open && left !== null && (
          <span className={cx('font-semibold', enterable ? 'text-up' : 'text-ink3')}>
            {ran ? t('sig.valid.ran') : enterable ? `${t('sig.valid')}: ${t('sig.valid.left', { t: fmtDur(left) })}` : t('sig.valid.over')}
          </span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            if (!(await toClipboard(copyText(s, lang, t('risk.short'))))) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? t('sig.copied') : t('sig.copy')}
        </Button>
        <Link href={`/charts?symbol=${s.symbol}&tf=${s.entryTf}&signal=${s.id}`} className="inline-flex h-9 items-center gap-2 rounded-xl border border-line2 bg-panel2 px-3 text-xs font-semibold hover:border-accent/60">
          <ChartCandlestick size={15} />
          {t('sig.chart')}
        </Link>
        <Button size="sm" variant="ghost" onClick={() => setMore((m) => !m)} aria-expanded={more} className="ms-auto">
          {t('sig.details')}
          <ChevronDown size={15} className={cx('transition', more && 'rotate-180')} />
        </Button>
      </div>

      {more && (
        <div className="mt-4 grid gap-5 border-t border-line pt-4 text-sm leading-relaxed lg:grid-cols-2">
          <div>
            <h4 className="mb-2 font-bold">{t('sig.why')}</h4>
            <ul className="space-y-1.5">
              {pro.map((x, i) => (
                <li key={i} className="flex gap-2 text-ink2">
                  <CircleCheck size={15} className="mt-1 shrink-0 text-up" aria-hidden />
                  {reasonText(x, lang, d)}
                </li>
              ))}
              <li className="flex gap-2 text-ink2">
                <Info size={15} className="mt-1 shrink-0 text-accent" aria-hidden />
                {t(`sig.basis.${p.slBasis}`)}
                {p.tpSnapped.some(Boolean) && ` · ${p.tpSnapped.map((x, i) => (x ? `TP${i + 1}` : '')).filter(Boolean).join(', ')} ${t('sig.snapped')}`}
              </li>
            </ul>
            {con.length > 0 && (
              <>
                <h4 className="mt-4 mb-2 font-bold">{t('sig.against')}</h4>
                <ul className="space-y-1.5">
                  {con.map((x, i) => (
                    <li key={i} className="flex gap-2 text-ink2">
                      <CircleAlert size={15} className="mt-1 shrink-0 text-warn" aria-hidden />
                      {reasonText(x, lang, d)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div>
            <h4 className="mb-2 font-bold">{t('sig.cancel')}</h4>
            <ul className="list-disc space-y-1.5 ps-5 text-ink2 marker:text-ink3">
              {cancelConditions(p, s.exitOnStructure, lang, d, (e) => (e - s.issuedAt > 12 * 3600 ? fmtDateTime(e, lang) : fmtTime(e, lang))).map((c) => (
                <li key={c.key}>{c.text}</li>
              ))}
            </ul>
            <h4 className="mt-4 mb-2 font-bold">{t('sig.timeline')}</h4>
            <ol className="space-y-1.5">
              {s.events.map((e, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 text-ink2">
                  <span className="num text-xs text-ink3">{fmtTime(e.at, lang, true)}</span>
                  <span>{t(`ev.${e.type}`)}</span>
                  <span className="num">{fmtPrice(e.price, d)}</span>
                  {e.type !== 'OPENED' && <span className={cx('num font-semibold', e.r >= 0 ? 'text-up' : 'text-down')}>{fmtR(e.r)}</span>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </article>
  );
}

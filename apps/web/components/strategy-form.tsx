'use client';
import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { COMPONENT_TEXT, LEVEL_TEXT, strategySchema, type EntryTimeframe, type StrategyConfig, type WeightKey } from '@spike/core';
import type { Key } from '@/lib/dict';
import { useI18n } from '@/lib/i18n';
import { Chips, cx, Field, NumberInput, Segmented, Toggle } from './ui';

type L = readonly [string, string];
type Errors = Map<string, string>;

const IND: [keyof StrategyConfig['indicators'], L, number?][] = [
  ['rsiFast', ['RSI السريع', 'Fast RSI']], ['rsiSlow', ['RSI البطيء', 'Slow RSI']],
  ['ema1', ['EMA الأول', 'EMA 1']], ['ema2', ['EMA الثاني', 'EMA 2']], ['ema3', ['EMA الثالث', 'EMA 3']], ['ema4', ['EMA الرابع', 'EMA 4']],
  ['macdFast', ['MACD السريع', 'MACD fast']], ['macdSlow', ['MACD البطيء', 'MACD slow']], ['macdSignal', ['MACD الإشارة', 'MACD signal']],
  ['bbPeriod', ['بولينجر: الفترة', 'Bollinger period']], ['bbMult', ['بولينجر: الانحراف', 'Bollinger deviation'], 0.1],
  ['stochRsiPeriod', ['StochRSI: فترة RSI', 'StochRSI: RSI period']], ['stochPeriod', ['StochRSI: الفترة', 'StochRSI: period']], ['stochK', ['StochRSI: K', 'StochRSI: K']], ['stochD', ['StochRSI: D', 'StochRSI: D']],
  ['atrPeriod', ['ATR', 'ATR']], ['adxPeriod', ['ADX', 'ADX']], ['cciPeriod', ['CCI', 'CCI']],
  ['pivotLeft', ['القمم والقيعان: شموع قبلها', 'Swing points: bars before']], ['pivotRight', ['القمم والقيعان: شموع بعدها', 'Swing points: bars after']],
];
const THR: [keyof StrategyConfig['thresholds'], L, number, L?][] = [
  ['rsiOversold', ['حد التشبع في RSI', 'RSI oversold level'], 1, ['للشراء. للبيع يُستخدم المعكوس (100 − القيمة).', 'For BUY. SELL uses the mirror (100 − value).']],
  ['stochOversold', ['حد التشبع في StochRSI', 'StochRSI oversold level'], 1],
  ['cciExtreme', ['حد التطرف في CCI', 'CCI extreme'], 5],
  ['adxStrong', ['ADX: بداية الاتجاه القوي', 'ADX strong trend'], 1],
  ['zoneAtr', ['القرب من المنطقة (ATR)', 'Distance to a zone (ATR)'], 0.1],
];
const FIL: [Exclude<keyof StrategyConfig['filters'], 'blockCounterTrend' | 'requireZone'>, L, number, L?][] = [
  ['counterTrendLimit', ['أقل اتجاه مقبول (−1 إلى 1)', 'Lowest trend accepted (−1 to 1)'], 0.05, ['القيم السالبة تسمح باتجاه معاكس خفيف.', 'Negative values allow a mild opposing trend.']],
  ['minRR', ['أقل عائد مقابل المخاطرة', 'Minimum reward-to-risk'], 0.1],
  ['maxSpreadPctOfRisk', ['أقصى سبريد (% من المخاطرة)', 'Maximum spread (% of risk)'], 0.5],
  ['minTicksAfterSpike', ['انتظار بعد القفزة (Ticks)', 'Wait after a spike (ticks)'], 1, ['لتجنب الدخول وسط التذبذب، وليس لتوقع القفزة التالية.', 'Avoids entering into the turbulence; it does not predict the next spike.']],
  ['cooldownMinutes', ['فترة التهدئة (دقائق)', 'Cooldown (minutes)'], 1],
  ['duplicateAtr', ['مسافة منع التكرار (ATR)', 'Duplicate distance (ATR)'], 0.1],
];
type ExitNum = 'slAtr' | 'slAtrMin' | 'slAtrMax' | 'structureBufferAtr' | 'validityBars' | 'maxHoldBars';
const EXI: [ExitNum, L, number][] = [
  ['slAtr', ['وقف الخسارة (ATR)', 'Stop loss (ATR)'], 0.1], ['slAtrMin', ['أقل مسافة للوقف (ATR)', 'Minimum stop (ATR)'], 0.1], ['slAtrMax', ['أقصى مسافة للوقف (ATR)', 'Maximum stop (ATR)'], 0.1],
  ['structureBufferAtr', ['هامش خلف القاع/القمة (ATR)', 'Buffer behind swing (ATR)'], 0.05], ['validityBars', ['صلاحية الدخول (شموع)', 'Entry validity (candles)'], 1], ['maxHoldBars', ['أقصى مدة للصفقة (شموع)', 'Maximum hold (candles)'], 1],
];
const SPK: [keyof StrategyConfig['spike'], L, number, L?][] = [
  ['window', ['نافذة المقارنة (Ticks)', 'Comparison window (ticks)'], 50],
  ['zThreshold', ['حد الانحراف المعياري', 'Deviation threshold (z)'], 0.5],
  ['sizeMultiple', ['أقل حجم (× متوسط الحركة)', 'Minimum size (× typical move)'], 1, ['القفزة حركة مع اتجاه المؤشر تتجاوز الحدين معاً.', 'A spike is a move in the index’s direction that exceeds both limits.']],
];
const TFS: EntryTimeframe[] = ['M1', 'M5', 'M15'];

/** Path → translated message, from the same schema the server enforces. */
export function useStrategyErrors(s: StrategyConfig | null): Errors {
  const { t } = useI18n();
  return useMemo(() => {
    const out: Errors = new Map();
    const res = s && strategySchema.safeParse(s);
    if (!res || res.success) return out;
    const custom: Record<string, Key> = {
      'indicators.ema1': 'v.ema', 'indicators.macdFast': 'v.macd', weights: 'v.weights', 'scoring.levels': 'v.levels', 'scoring.watchScore': 'v.watch', 'scoring.minScore': 'v.minscore', 'exits.slAtr': 'v.sl', 'exits.tpR': 'v.tp', 'exits.partials': 'v.partials',
    };
    for (const i of res.error.issues) {
      const path = i.path.join('.');
      if (out.has(path)) continue;
      const lim = i as { minimum?: number | bigint; maximum?: number | bigint };
      out.set(
        path,
        path === 'entryTimeframes' ? t('v.tfs')
          : i.code === 'custom' ? t(custom[path] ?? 'v.bad')
            : i.code === 'too_small' ? t('v.min', { n: String(lim.minimum) })
              : i.code === 'too_big' ? t('v.max', { n: String(lim.maximum) })
                : i.code === 'invalid_type' ? t('v.int')
                  : t('v.bad'),
      );
    }
    return out;
  }, [s, t]);
}

export function StrategyForm({ value: s, onChange, errors, disabled = false }: { value: StrategyConfig; onChange: (s: StrategyConfig) => void; errors: Errors; disabled?: boolean }) {
  const { t, lang } = useI18n();
  const tr = (l: L) => l[lang === 'ar' ? 0 : 1];
  const [open, setOpen] = useState<string>('scoring');
  const patch = <G extends 'indicators' | 'thresholds' | 'weights' | 'filters' | 'exits' | 'spike' | 'scoring'>(g: G, p: Partial<StrategyConfig[G]>) => onChange({ ...s, [g]: { ...s[g], ...p } });
  const num = (path: string, label: string, value: number, set: (v: number) => void, step = 1, hint?: string) => (
    <Field key={path} label={label} error={errors.get(path)} hint={hint}>
      <NumberInput value={value} onChange={set} step={step} disabled={disabled} invalid={errors.has(path)} />
    </Field>
  );
  const total = Object.values(s.weights).reduce((a, b) => a + b, 0);
  const grid = 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';
  const note = (path: string) => errors.has(path) && <p role="alert" className="mt-2 text-xs text-down">{errors.get(path)}</p>;

  const group = (id: string, title: string, body: React.ReactNode) => {
    const bad = [...errors.keys()].some((k) => k === id || k.startsWith(`${id}.`));
    const on = open === id;
    return (
      <section key={id} className={cx('rounded-xl border', bad ? 'border-down/50' : 'border-line')}>
        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? '' : id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-sm font-bold">
          {title}
          <ChevronDown size={17} className={cx('text-ink3 transition', on && 'rotate-180')} aria-hidden />
        </button>
        {on && <div className="border-t border-line p-4">{body}</div>}
      </section>
    );
  };
  const triple = (key: 'tpR' | 'partials', label: (n: number) => string, step: number) =>
    [0, 1, 2].map((i) => {
      const path = `exits.${key}.${i}`;
      return num(path, label(i + 1), s.exits[key][i]!, (v) => patch('exits', { [key]: s.exits[key].map((x, j) => (j === i ? v : x)) as [number, number, number] }), step);
    });

  return (
    <div className="space-y-3">
      {group('scoring', t('set.g.scoring'), (
        <>
          <div className="mb-4">
            <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('set.entrytfs')}</span>
            <Chips label={t('set.entrytfs')} disabled={disabled} options={TFS.map((v) => ({ value: v, label: <span className="num">{v}</span> }))} value={s.entryTimeframes} onChange={(v) => onChange({ ...s, entryTimeframes: TFS.filter((x) => v.includes(x)) })} />
            {note('entryTimeframes')}
          </div>
          <div className={grid}>
            {num('scoring.minScore', tr(['أقل درجة لإصدار توصية', 'Minimum score to issue']), s.scoring.minScore, (v) => patch('scoring', { minScore: v }))}
            {num('scoring.watchScore', tr(['درجة المراقبة', 'Watch score']), s.scoring.watchScore, (v) => patch('scoring', { watchScore: v }))}
            {(['medium', 'strong', 'veryStrong'] as const).map((k) =>
              num(`scoring.levels.${k}`, `${tr(['بداية', 'From'])}: ${LEVEL_TEXT[k === 'veryStrong' ? 'very_strong' : k][lang]}`, s.scoring.levels[k], (v) => patch('scoring', { levels: { ...s.scoring.levels, [k]: v } })),
            )}
          </div>
          {note('scoring.levels')}
        </>
      ))}
      {group('weights', t('set.g.weights'), (
        <>
          <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {(Object.keys(s.weights) as WeightKey[]).map((k) => (
              <li key={k}>
                <label className="grid grid-cols-[7.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                  <span className="truncate text-ink2">{COMPONENT_TEXT[k]?.[lang]}</span>
                  <input type="range" min={0} max={50} step={1} value={Math.min(50, s.weights[k])} disabled={disabled} onChange={(e) => patch('weights', { [k]: Number(e.target.value) })} className="w-full accent-accent" />
                  <span className="num text-end text-xs text-ink3" title={t('set.weight.share')}>
                    <b className="text-sm text-ink">{s.weights[k]}</b> · {total ? Math.round((s.weights[k] / total) * 100) : 0}%
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {note('weights')}
        </>
      ))}
      {group('filters', t('set.g.filters'), (
        <>
          <Toggle checked={s.filters.blockCounterTrend} disabled={disabled} onChange={(v) => patch('filters', { blockCounterTrend: v })} label={tr(['منع الدخول عكس اتجاه الفريمات الكبيرة', 'Block entries against the higher-timeframe trend'])} />
          <Toggle checked={s.filters.requireZone} disabled={disabled} onChange={(v) => patch('filters', { requireZone: v })} label={tr(['الدخول من منطقة طلب أو عرض فقط', 'Enter only from a demand or supply zone'])} hint={tr(['يجب أن يكون السعر داخل منطقة لم تُكسر على فريم أكبر من فريم الدخول.', 'Price must be inside an unbroken zone on a timeframe above the entry timeframe.'])} />
          <div className={cx(grid, 'mt-3')}>{FIL.map(([k, l, step, hint]) => num(`filters.${k}`, tr(l), s.filters[k], (v) => patch('filters', { [k]: v }), step, hint && tr(hint)))}</div>
        </>
      ))}
      {group('exits', t('set.g.exits'), (
        <>
          <div className={grid}>{EXI.map(([k, l, step]) => num(`exits.${k}`, tr(l), s.exits[k], (v) => patch('exits', { [k]: v }), step))}</div>
          <div className="mt-4 grid grid-cols-3 gap-3">{triple('tpR', (n) => tr([`الهدف ${n} (× المخاطرة)`, `Target ${n} (× risk)`]), 0.1)}</div>
          {note('exits.tpR')}
          <div className="mt-4 grid grid-cols-3 gap-3">{triple('partials', (n) => tr([`إغلاق عند الهدف ${n} (%)`, `Close at target ${n} (%)`]), 5)}</div>
          {note('exits.partials')}
          <div className="mt-4 space-y-1">
            <Toggle checked={s.exits.steadyAtr} disabled={disabled} onChange={(v) => patch('exits', { steadyAtr: v })} label={tr(['عدم تضييق الوقف في فترات الهدوء', 'Do not tighten stops in quiet stretches'])} hint={tr(['يُحسب الوقف من ATR الحالي أو متوسط 200 شمعة، أيهما أكبر. الهدوء لا يقلل خطر الحركة التالية.', 'Uses the current ATR or its 200-candle average, whichever is larger. A quiet stretch does not make the next move smaller.'])} />
            <Toggle checked={s.exits.breakevenAfterTp1} disabled={disabled} onChange={(v) => patch('exits', { breakevenAfterTp1: v })} label={tr(['نقل الوقف إلى الدخول بعد الهدف الأول', 'Move the stop to entry after target 1'])} />
            <Toggle checked={s.exits.slBehindZone} disabled={disabled} onChange={(v) => patch('exits', { slBehindZone: v })} label={tr(['وضع الوقف خلف المنطقة', 'Place the stop behind the zone'])} />
            <Toggle checked={s.exits.snapToLevels} disabled={disabled} onChange={(v) => patch('exits', { snapToLevels: v })} label={tr(['وضع الهدف قبل أقرب دعم أو مقاومة', 'Place targets just before nearby support or resistance'])} />
            <Toggle checked={s.exits.exitOnOppositeStructure} disabled={disabled} onChange={(v) => patch('exits', { exitOnOppositeStructure: v })} label={tr(['إلغاء الصفقة عند كسر هيكلي معاكس', 'Close on an opposite structure break'])} />
          </div>
          <div className="mt-4">
            <span className="mb-1.5 block text-xs font-semibold text-ink2">{t('bt.fill')}</span>
            <Segmented value={s.exits.tpFill} onChange={(v) => !disabled && patch('exits', { tpFill: v })} label={t('bt.fill')} options={[{ value: 'level', label: t('bt.fill.level') }, { value: 'market', label: t('bt.fill.market') }]} />
            <p className="mt-1.5 text-xs leading-relaxed text-ink3">{t('bt.fill.d')}</p>
          </div>
        </>
      ))}
      {group('indicators', t('set.g.indicators'), <div className={grid}>{IND.map(([k, l, step]) => num(`indicators.${k}`, tr(l), s.indicators[k], (v) => patch('indicators', { [k]: v }), step))}</div>)}
      {group('thresholds', t('set.g.thresholds'), <div className={grid}>{THR.map(([k, l, step, hint]) => num(`thresholds.${k}`, tr(l), s.thresholds[k], (v) => patch('thresholds', { [k]: v }), step, hint && tr(hint)))}</div>)}
      {group('spike', t('set.g.spike'), <div className={grid}>{SPK.map(([k, l, step, hint]) => num(`spike.${k}`, tr(l), s.spike[k], (v) => patch('spike', { [k]: v }), step, hint && tr(hint)))}</div>)}
    </div>
  );
}

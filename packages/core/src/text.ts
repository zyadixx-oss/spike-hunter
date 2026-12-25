import type { Gate, RadarState, Reason, SignalLevel } from './scoring.ts';
import type { TradePlan } from './risk.ts';

export type Lang = 'ar' | 'en';
type Entry = { ar: string; en: string };

/** Placeholders in braces are filled from the reason's params. */
export const REASON_TEXT: Record<string, Entry> = {
  trend_with: { ar: 'الاتجاه العام على {tfs} يدعم الصفقة (انحياز {bias})', en: 'Higher-timeframe trend on {tfs} supports the trade (bias {bias})' },
  trend_against: { ar: 'الاتجاه العام على {tfs} عكس الصفقة (انحياز {bias})', en: 'Higher-timeframe trend on {tfs} is against the trade (bias {bias})' },
  trend_neutral: { ar: 'الاتجاه العام على {tfs} محايد (انحياز {bias})', en: 'Higher-timeframe trend on {tfs} is neutral (bias {bias})' },
  rsi_oversold: { ar: 'تشبع بيعي على {tf}: RSI{fastP} = {fast}، RSI{slowP} = {slow}', en: 'Oversold on {tf}: RSI{fastP} = {fast}, RSI{slowP} = {slow}' },
  rsi_overbought: { ar: 'تشبع شرائي على {tf}: RSI{fastP} = {fast}، RSI{slowP} = {slow}', en: 'Overbought on {tf}: RSI{fastP} = {fast}, RSI{slowP} = {slow}' },
  rsi_not_stretched: { ar: 'RSI على {tf} غير متشبع: RSI{fastP} = {fast}، RSI{slowP} = {slow}', en: 'RSI on {tf} is not stretched: RSI{fastP} = {fast}, RSI{slowP} = {slow}' },
  stoch_oversold: { ar: 'Stochastic RSI في منطقة التشبع البيعي على {tf} (K={k}، D={d})', en: 'Stochastic RSI oversold on {tf} (K={k}, D={d})' },
  stoch_overbought: { ar: 'Stochastic RSI في منطقة التشبع الشرائي على {tf} (K={k}، D={d})', en: 'Stochastic RSI overbought on {tf} (K={k}, D={d})' },
  stoch_cross: { ar: 'تقاطع Stochastic RSI باتجاه الصفقة على {tf} (K={k}، D={d})', en: 'Stochastic RSI crossed toward the trade on {tf} (K={k}, D={d})' },
  stoch_neutral: { ar: 'Stochastic RSI محايد على {tf} (K={k}، D={d})', en: 'Stochastic RSI neutral on {tf} (K={k}, D={d})' },
  cci_extreme: { ar: 'CCI عند قيمة متطرفة على {tf} ({cci})', en: 'CCI at an extreme on {tf} ({cci})' },
  cci_turning: { ar: 'CCI يرتد من منطقة متطرفة على {tf} ({cci})', en: 'CCI turning back from an extreme on {tf} ({cci})' },
  cci_neutral: { ar: 'CCI محايد على {tf} ({cci})', en: 'CCI neutral on {tf} ({cci})' },
  macd_with: { ar: 'زخم MACD باتجاه الصفقة على {tf}', en: 'MACD momentum is with the trade on {tf}' },
  macd_turning: { ar: 'الزخم المعاكس في MACD يضعف على {tf}', en: 'Adverse MACD momentum is fading on {tf}' },
  macd_against: { ar: 'زخم MACD ما زال عكس الصفقة على {tf}', en: 'MACD momentum is still against the trade on {tf}' },
  bb_extreme: { ar: 'السعر عند الحد الخارجي لبولينجر على {tf} (B%={pctB})', en: 'Price at the outer Bollinger Band on {tf} (%B={pctB})' },
  bb_reentry: { ar: 'السعر عاد إلى داخل نطاق بولينجر على {tf} (B%={pctB})', en: 'Price re-entered the Bollinger Bands on {tf} (%B={pctB})' },
  bb_inside: { ar: 'السعر داخل نطاق بولينجر على {tf} (B%={pctB})', en: 'Price inside the Bollinger Bands on {tf} (%B={pctB})' },
  structure_none: { ar: 'لا يوجد كسر هيكلي واضح على {tf}', en: 'No clear structure break on {tf}' },
  choch_with: { ar: 'تغير في سلوك السوق (CHoCH) باتجاه الصفقة على {tf} عند {level}', en: 'Change of Character toward the trade on {tf} at {level}' },
  bos_with: { ar: 'كسر هيكلي (BOS) باتجاه الصفقة على {tf} عند {level}', en: 'Break of Structure toward the trade on {tf} at {level}' },
  choch_against: { ar: 'تغير في سلوك السوق (CHoCH) عكس الصفقة على {tf} عند {level}', en: 'Change of Character against the trade on {tf} at {level}' },
  bos_against: { ar: 'كسر هيكلي (BOS) عكس الصفقة على {tf} عند {level}', en: 'Break of Structure against the trade on {tf} at {level}' },
  near_support: { ar: 'السعر قرب دعم {level} على {tf} ({touches} لمسات)', en: 'Price near support {level} on {tf} ({touches} touches)' },
  near_resistance: { ar: 'السعر قرب مقاومة {level} على {tf} ({touches} لمسات)', en: 'Price near resistance {level} on {tf} ({touches} touches)' },
  demand_zone: { ar: 'السعر عند منطقة طلب {low} – {high} على {tf}', en: 'Price at a demand zone {low} – {high} on {tf}' },
  supply_zone: { ar: 'السعر عند منطقة عرض {low} – {high} على {tf}', en: 'Price at a supply zone {low} – {high} on {tf}' },
  no_zone: { ar: 'لا يوجد مستوى دعم/مقاومة أو منطقة عرض/طلب قريبة', en: 'No nearby support/resistance or supply/demand zone' },
  blocked_runway: { ar: 'مستوى معاكس قريب جداً أمام الصفقة ({atr} ATR)', en: 'An opposing level sits right in front of the trade ({atr} ATR)' },
  pattern_engulfing: { ar: 'شمعة ابتلاعية انعكاسية على {tf}', en: 'Engulfing reversal candle on {tf}' },
  pattern_pin_bar: { ar: 'شمعة Pin Bar انعكاسية على {tf}', en: 'Pin bar reversal on {tf}' },
  pattern_star: { ar: 'نموذج نجمة انعكاسي على {tf}', en: 'Star reversal pattern on {tf}' },
  pattern_inside_break: { ar: 'كسر شمعة داخلية باتجاه الصفقة على {tf}', en: 'Inside-bar break toward the trade on {tf}' },
  pattern_doji_reversal: { ar: 'انعكاس بعد شمعة دوجي على {tf}', en: 'Reversal after a doji on {tf}' },
  pattern_three_bar_reversal: { ar: 'انعكاس ثلاثي الشموع على {tf}', en: 'Three-bar reversal on {tf}' },
  pattern_none: { ar: 'لا يوجد نموذج شموع انعكاسي على {tf}', en: 'No reversal candle pattern on {tf}' },
  adx_against: { ar: 'اتجاه معاكس قوي على {tf} (ADX={adx})', en: 'Strong adverse trend on {tf} (ADX={adx})' },
  adx_ok: { ar: 'لا يوجد اتجاه معاكس قوي على {tf} (ADX={adx})', en: 'No strong adverse trend on {tf} (ADX={adx})' },
  atr_high: { ar: 'التذبذب أعلى من المعتاد بكثير على {tf} ({ratio}×)', en: 'Volatility far above normal on {tf} ({ratio}×)' },
  atr_low: { ar: 'التذبذب منخفض جداً على {tf} ({ratio}×)', en: 'Volatility very low on {tf} ({ratio}×)' },
  atr_normal: { ar: 'التذبذب ضمن المعدل على {tf} ({ratio}×)', en: 'Volatility within the normal range on {tf} ({ratio}×)' },
  ticks_slowing: { ar: 'الحركة المعاكسة تتباطأ على مستوى الـ Ticks ({ratio}×)', en: 'Adverse tick drift is slowing ({ratio}×)' },
  ticks_accelerating: { ar: 'الحركة المعاكسة تتسارع على مستوى الـ Ticks ({ratio}×)', en: 'Adverse tick drift is accelerating ({ratio}×)' },
  ticks_normal: { ar: 'حركة الـ Ticks طبيعية ({ratio}×)', en: 'Tick flow is normal ({ratio}×)' },
};

export const GATE_TEXT: Record<Gate['key'], Entry> = {
  data_stale: { ar: 'البيانات منقطعة أو متأخرة', en: 'Data feed interrupted or delayed' },
  insufficient_history: { ar: 'التاريخ المتاح غير كافٍ ({bars} من {need} شمعة)', en: 'Not enough history ({bars} of {need} candles)' },
  counter_trend: { ar: 'الاتجاه العام معاكس بقوة ({bias})', en: 'Higher-timeframe trend is strongly against ({bias})' },
  spread_too_wide: { ar: 'السبريد كبير مقارنة بالمخاطرة ({pct}%)', en: 'Spread too large relative to risk ({pct}%)' },
  risk_reward: { ar: 'العائد إلى المخاطرة أقل من المطلوب ({rr} < {min})', en: 'Reward-to-risk below the minimum ({rr} < {min})' },
  recent_spike: { ar: 'قفزة حديثة جداً (قبل {ticks} Tick)', en: 'A spike just happened ({ticks} ticks ago)' },
  cooldown: { ar: 'فترة تهدئة ({minutes} دقيقة)', en: 'Cooling down ({minutes} min)' },
  open_trade: { ar: 'توجد توصية مفتوحة على المؤشر', en: 'A signal is already open on this market' },
  duplicate: { ar: 'مطابقة لتوصية سابقة', en: 'Duplicate of a previous signal' },
  market_closed: { ar: 'السوق مغلق أو موقوف', en: 'Market closed or suspended' },
  not_monitored: { ar: 'المؤشر غير مُفعّل للمراقبة في الإعدادات', en: 'Market not enabled for monitoring in settings' },
  storage_down: { ar: 'قاعدة البيانات غير متاحة، لا يمكن حفظ التوصيات', en: 'Database unavailable, signals cannot be stored' },
  no_zone: { ar: 'السعر ليس داخل منطقة طلب أو عرض على فريم أكبر', en: 'Price is not inside a higher-timeframe demand or supply zone' },
  invalid_plan: { ar: 'تعذر حساب مستويات الصفقة', en: 'Trade levels could not be computed' },
};

export const LEVEL_TEXT: Record<SignalLevel, Entry> = {
  very_strong: { ar: 'قوية جداً', en: 'Very strong' },
  strong: { ar: 'قوية', en: 'Strong' },
  medium: { ar: 'متوسطة', en: 'Medium' },
  none: { ar: 'انتظار', en: 'Wait' },
};

export const STATE_TEXT: Record<RadarState, Entry> = {
  READY: { ar: 'شروط الدخول مكتملة', en: 'Entry conditions met' },
  WATCH: { ar: 'تحت المراقبة', en: 'Under watch' },
  AVOID: { ar: 'تجنب الدخول', en: 'Avoid entry' },
  WAIT: { ar: 'انتظار', en: 'Wait' },
};

export const COMPONENT_TEXT: Record<string, Entry> = {
  trend: { ar: 'الاتجاه العام', en: 'Trend' },
  rsi: { ar: 'RSI', en: 'RSI' },
  stochRsi: { ar: 'Stochastic RSI', en: 'Stochastic RSI' },
  cci: { ar: 'CCI', en: 'CCI' },
  macd: { ar: 'MACD', en: 'MACD' },
  bollinger: { ar: 'بولينجر', en: 'Bollinger' },
  structure: { ar: 'هيكل السوق', en: 'Structure' },
  zones: { ar: 'المناطق والمستويات', en: 'Zones & levels' },
  patterns: { ar: 'نماذج الشموع', en: 'Candle patterns' },
  volatility: { ar: 'التذبذب', en: 'Volatility' },
  ticks: { ar: 'حركة الـ Ticks', en: 'Tick flow' },
};

const PRICE_PARAMS = new Set(['level', 'low', 'high', 'price']);

export function fillText(tpl: string, params: Record<string, string | number>, decimals = 3): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params[k];
    if (v === undefined) return '';
    return typeof v === 'number' && PRICE_PARAMS.has(k) ? v.toFixed(decimals) : String(v);
  });
}

export function reasonText(r: Reason, lang: Lang, decimals = 3): string {
  const t = REASON_TEXT[r.key];
  return t ? fillText(t[lang], r.params, decimals) : r.key;
}

export const gateText = (g: Gate, lang: Lang): string => fillText(GATE_TEXT[g.key][lang], g.params);

export interface CancelCondition {
  key: 'price_ran' | 'sl_first' | 'validity' | 'structure' | 'data' | 'time_stop';
  text: string;
}

/** Conditions under which the recommendation must no longer be taken, or is closed. */
export function cancelConditions(p: TradePlan, exitOnStructure: boolean, lang: Lang, decimals: number, fmtTime: (epoch: number) => string): CancelCondition[] {
  const f = (x: number) => x.toFixed(decimals);
  const ar = lang === 'ar';
  const buy = p.dir === 1;
  const out: CancelCondition[] = [
    {
      key: 'price_ran',
      text: ar
        ? `لا تدخل إذا تجاوز السعر ${f(p.chaseLimit)} قبل الدخول (${buy ? 'صعوداً' : 'هبوطاً'})`
        : `Do not enter if price moves ${buy ? 'above' : 'below'} ${f(p.chaseLimit)} before you are in`,
    },
    {
      key: 'sl_first',
      text: ar ? `تُلغى إذا لمس السعر وقف الخسارة ${f(p.sl)} قبل الدخول` : `Void if price touches the stop ${f(p.sl)} before entry`,
    },
    { key: 'validity', text: ar ? `تنتهي صلاحية الدخول عند ${fmtTime(p.validUntil)}` : `Entry validity ends at ${fmtTime(p.validUntil)}` },
    {
      key: 'time_stop',
      text: ar ? `تُغلق الصفقة بسعر السوق عند ${fmtTime(p.expiresAt)} إن لم تتحقق الأهداف` : `Closed at market at ${fmtTime(p.expiresAt)} if targets are not reached`,
    },
  ];
  if (exitOnStructure)
    out.push({
      key: 'structure',
      text: ar ? `تُغلق عند كسر هيكلي معاكس على ${p.entryTf} قبل TP1` : `Closed on an opposite structure break on ${p.entryTf} before TP1`,
    });
  out.push({ key: 'data', text: ar ? 'لا تدخل أثناء انقطاع أو تأخر البيانات' : 'Do not enter while the data feed is interrupted or delayed' });
  return out;
}

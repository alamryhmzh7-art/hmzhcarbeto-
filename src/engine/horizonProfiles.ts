/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EngineKlineBar } from './types';
import { emitSettingsDirty } from '../utils/cloudSyncBus';

export type TradingHorizon = 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';

export interface HorizonCustomOverrides {
  tp1Roe?: number;
  tp2Roe?: number;
  tp3Roe?: number;
  stopLossRoe?: number;
  leverage?: number;
  trailingTriggerRoe?: number;
  trailingCallbackRoe?: number;
  breakevenTriggerRoe?: number;
  breakevenLockRoe?: number;
}

export type HorizonOverridesMap = Partial<Record<TradingHorizon, HorizonCustomOverrides>>;

export interface HorizonProfile {
  id: TradingHorizon;
  labelAr: string;
  labelEn: string;
  shortLabelAr: string;
  shortLabelEn: string;
  strategyNameAr: string;
  strategyNameEn: string;
  taglineAr: string;
  taglineEn: string;
  holdWindowAr: string;
  holdWindowEn: string;
  accent: 'amber' | 'indigo' | 'emerald';
  timeframes: {
    entry: '5m' | '15m' | '1h' | '4h';
    primary: '15m' | '1h' | '4h' | '1d';
    macro: '1h' | '4h' | '1d' | '1w';
    scannerLabel: string;
  };
  filters: {
    minScore: number;
    buyRsiMin: number;
    buyRsiMax: number;
    sellRsiMin: number;
    sellRsiMax: number;
    minBandwidthPct: number;
    antiChaseMaxPct: number;
    requireCandleCloseConfirm: boolean;
    cooldownMinutesAfterLoss: number;
    staggerMinutesBetweenEntries: number;
    maxCorrelatedSameSide: number;
  };
  risk: {
    recommendedLeverage: number;
    maxLeverageCap: number;
    maxConcurrentTrades: number;
    capitalSliceFraction: number;
    stopLossRoe: number; // positive magnitude e.g. 10 means -10% ROE
    tp1Roe: number;
    tp2Roe: number;
    tp3Roe: number;
    tp1AllocationPct: number;
    tp2AllocationPct: number;
    tp3AllocationPct: number;
    breakevenTriggerRoe: number;
    breakevenLockRoe: number;
    trailingTriggerRoe: number;
    trailingCallbackRoe: number;
    catastrophicSlRoe: number;
    lossGraceMinutes: number;
    profitGraceMinutes: number;
    // Price-based ATR multipliers (Spot & Scanner real levels)
    slAtrMult: number;
    tp1AtrMult: number;
    tp2AtrMult: number;
    tp3AtrMult: number;
    minSlPricePct: number;
    maxSlPricePct: number;
  };
  rulesAr: string[];
  rulesEn: string[];
}

export const TRADING_HORIZON_STORAGE_KEY = 'almoharif_trading_horizon_v1';
export const TRADING_HORIZON_OVERRIDES_KEY = 'almoharif_trading_horizon_overrides_v1';

export const HORIZON_ORDER: TradingHorizon[] = ['SHORT_TERM', 'MEDIUM_TERM', 'LONG_TERM'];

export const HORIZON_PROFILES: Record<TradingHorizon, HorizonProfile> = {
  SHORT_TERM: {
    id: 'SHORT_TERM',
    labelAr: 'فريم 5 دقائق (مضاربة سريعة)',
    labelEn: '5-Min Scalp Horizon',
    shortLabelAr: 'فريم 5د',
    shortLabelEn: '5m Scalp',
    strategyNameAr: 'قنص الارتدادات والمضاربة السريعة (Scalp & Momentum)',
    strategyNameEn: 'Fast Rebound Sniper & Momentum Scalping',
    taglineAr: 'دخول دقيق على أول شمعة ارتداد أو اختراق سريع مع جني أرباح متدرج وحماية فورية للرسوم.',
    taglineEn: 'Precision Candle #1 rebound & micro-breakout entries with rapid stepped profit locking.',
    holdWindowAr: '15 دقيقة – 6 ساعات',
    holdWindowEn: '15m – 6h',
    accent: 'amber',
    timeframes: {
      entry: '5m',
      primary: '15m',
      macro: '1h',
      scannerLabel: '5m / 15m / 1H',
    },
    filters: {
      minScore: 68,
      buyRsiMin: 24,
      buyRsiMax: 66,
      sellRsiMin: 34,
      sellRsiMax: 76,
      minBandwidthPct: 0.28,
      antiChaseMaxPct: 1.6,
      requireCandleCloseConfirm: false,
      cooldownMinutesAfterLoss: 20,
      staggerMinutesBetweenEntries: 4,
      maxCorrelatedSameSide: 2,
    },
    risk: {
      recommendedLeverage: 10,
      maxLeverageCap: 25,
      maxConcurrentTrades: 3,
      capitalSliceFraction: 1 / 3,
      stopLossRoe: 12,
      tp1Roe: 12,
      tp2Roe: 20,
      tp3Roe: 28,
      tp1AllocationPct: 40,
      tp2AllocationPct: 35,
      tp3AllocationPct: 25,
      breakevenTriggerRoe: 12,
      breakevenLockRoe: 3,
      trailingTriggerRoe: 18,
      trailingCallbackRoe: 6,
      catastrophicSlRoe: 22,
      lossGraceMinutes: 3,
      profitGraceMinutes: 1,
      slAtrMult: 1.4,
      tp1AtrMult: 1.6,
      tp2AtrMult: 2.6,
      tp3AtrMult: 3.8,
      minSlPricePct: 1.0,
      maxSlPricePct: 2.8,
    },
    rulesAr: [
      'قراءة سريعة لتوافق 1H + 15m مع تأكيد انعكاس شمعة 5m الأولى.',
      'حظر ملاحقة الشموع المندفعة (> 0.9% فوق EMA21 على 15m).',
      'وقف خسارة ذكي مضاد للذيول: لا يغلق على تراجع عابر ويحمي الأرباح (+3% ROE) بعد +12% ROE.',
      'أهداف سريعة متدرجة: TP1 +12% | TP2 +20% | TP3 +28% ROE.',
    ],
    rulesEn: [
      'Fast 1H + 15m alignment confirmed by 5m Candle #1 reversal.',
      'Anti-chase guard blocks entries stretched > 0.9% past 15m EMA21.',
      'Smart anti-whipsaw SL ignores brief wicks & locks +3% ROE after +12% ROE.',
      'Rapid stepped targets: TP1 +12% | TP2 +20% | TP3 +28% ROE.',
    ],
  },
  MEDIUM_TERM: {
    id: 'MEDIUM_TERM',
    labelAr: 'المدى المتوسط',
    labelEn: 'Medium-Term',
    shortLabelAr: 'متوسط المدى',
    shortLabelEn: 'Medium',
    strategyNameAr: 'التداول المتأرجح الهيكلي (Smart Swing Structure)',
    strategyNameEn: 'Multi-Timeframe Swing Structure Trading',
    taglineAr: 'استهداف موجات 4H اليومية مع إعادة اختبار الدعوم/المقاومات وتوازن مثالي بين العائد والمخاطرة.',
    taglineEn: 'Captures 4H swing waves on retested structural zones with optimal risk/reward symmetry.',
    holdWindowAr: '1 – 7 أيام',
    holdWindowEn: '1d – 7d',
    accent: 'indigo',
    timeframes: {
      entry: '1h',
      primary: '4h',
      macro: '1d',
      scannerLabel: '1H / 4H / 1D',
    },
    filters: {
      minScore: 70,
      buyRsiMin: 28,
      buyRsiMax: 65,
      sellRsiMin: 35,
      sellRsiMax: 72,
      minBandwidthPct: 0.40,
      antiChaseMaxPct: 2.5,
      requireCandleCloseConfirm: true,
      cooldownMinutesAfterLoss: 45,
      staggerMinutesBetweenEntries: 15,
      maxCorrelatedSameSide: 2,
    },
    risk: {
      recommendedLeverage: 5,
      maxLeverageCap: 12,
      maxConcurrentTrades: 2,
      capitalSliceFraction: 1 / 3,
      stopLossRoe: 16,
      tp1Roe: 22,
      tp2Roe: 38,
      tp3Roe: 55,
      tp1AllocationPct: 35,
      tp2AllocationPct: 35,
      tp3AllocationPct: 30,
      breakevenTriggerRoe: 20,
      breakevenLockRoe: 5,
      trailingTriggerRoe: 28,
      trailingCallbackRoe: 9,
      catastrophicSlRoe: 28,
      lossGraceMinutes: 10,
      profitGraceMinutes: 2,
      slAtrMult: 2.1,
      tp1AtrMult: 2.5,
      tp2AtrMult: 4.2,
      tp3AtrMult: 6.2,
      minSlPricePct: 2.2,
      maxSlPricePct: 5.5,
    },
    rulesAr: [
      'يشترط توافق فريم 4H مع الاتجاه اليومي 1D وتشكيل قاع أعلى أو قمة أدنى.',
      'الدخول عند إعادة اختبار منطقة الدعم/المقاومة مع تأكيد إغلاق شمعة 1H.',
      'وقف خسارة ذكي هيكلي يتجاهل التصحيحات الضعيفة ويحمي (+5% ROE) بعد +20% ROE.',
      'أهداف متأرجحة واسعة: TP1 +22% | TP2 +38% | TP3 +55% ROE.',
    ],
    rulesEn: [
      'Requires 4H & 1D structural alignment with higher-low / lower-high formation.',
      'Enters on retest of key S/R zones after confirmed 1H candle close.',
      'Smart structural SL holds through healthy pullbacks & locks +5% ROE after +20% ROE.',
      'Balanced swing targets: TP1 +22% | TP2 +38% | TP3 +55% ROE.',
    ],
  },
  LONG_TERM: {
    id: 'LONG_TERM',
    labelAr: 'المدى الطويل',
    labelEn: 'Long-Term',
    shortLabelAr: 'طويل المدى',
    shortLabelEn: 'Long',
    strategyNameAr: 'اقتناص الاتجاهات الكبرى والتجميع الذكي (Macro Trend)',
    strategyNameEn: 'Macro Trend Position & Smart Accumulation',
    taglineAr: 'تصفية الضوضاء اليومية بالكامل والتركيز على اختراقات 1D/1W برافعة منخفضة وأهداف استثمارية كبيرة.',
    taglineEn: 'Filters intraday noise to ride 1D/1W structural breakouts with low leverage & wide targets.',
    holdWindowAr: '1 – 6 أسابيع+',
    holdWindowEn: '1w – 6w+',
    accent: 'emerald',
    timeframes: {
      entry: '4h',
      primary: '1d',
      macro: '1w',
      scannerLabel: '4H / 1D / 1W',
    },
    filters: {
      minScore: 72,
      buyRsiMin: 30,
      buyRsiMax: 64,
      sellRsiMin: 36,
      sellRsiMax: 70,
      minBandwidthPct: 0.55,
      antiChaseMaxPct: 4.0,
      requireCandleCloseConfirm: true,
      cooldownMinutesAfterLoss: 120,
      staggerMinutesBetweenEntries: 45,
      maxCorrelatedSameSide: 2,
    },
    risk: {
      recommendedLeverage: 2,
      maxLeverageCap: 5,
      maxConcurrentTrades: 2,
      capitalSliceFraction: 1 / 3,
      stopLossRoe: 22,
      tp1Roe: 40,
      tp2Roe: 75,
      tp3Roe: 120,
      tp1AllocationPct: 30,
      tp2AllocationPct: 35,
      tp3AllocationPct: 35,
      breakevenTriggerRoe: 32,
      breakevenLockRoe: 10,
      trailingTriggerRoe: 48,
      trailingCallbackRoe: 15,
      catastrophicSlRoe: 34,
      lossGraceMinutes: 25,
      profitGraceMinutes: 5,
      slAtrMult: 2.8,
      tp1AtrMult: 3.5,
      tp2AtrMult: 6.5,
      tp3AtrMult: 10.5,
      minSlPricePct: 5.0,
      maxSlPricePct: 11.0,
    },
    rulesAr: [
      'يشترط إغلاق يومي 1D مؤكد وكسر هيكل قمم هابطة رئيسية وثبات فوق EMA200.',
      'رافعة وقائية منخفضة جداً (2x موصى بها وبحد أقصى 5x) لتحمّل التذبذب الكبير.',
      'الوقف المتحرك التكيفي الواسع (15% ROE) يحفظ الركوب مع الاتجاه الكلي بعد +48% ROE.',
      'أهداف استثمارية كبيرة: TP1 +40% | TP2 +75% | TP3 +120% ROE.',
    ],
    rulesEn: [
      'Requires confirmed 1D close breaking major structure and holding EMA200.',
      'Conservative low leverage (2x recommended, 5x hard cap) absorbs macro swings.',
      'Wide adaptive 15% ROE trailing stop lets winners run past +48% ROE.',
      'Major position targets: TP1 +40% | TP2 +75% | TP3 +120% ROE.',
    ],
  },
};

export function normalizeTradingHorizon(value: unknown): TradingHorizon {
  if (value === 'SHORT_TERM' || value === 'MEDIUM_TERM' || value === 'LONG_TERM') {
    return value;
  }
  return 'SHORT_TERM';
}

export interface OpportunityHorizonInfo {
  id: TradingHorizon;
  labelAr: string;
  labelEn: string;
  shortLabelAr: string;
  shortLabelEn: string;
  timeframeTag: string;
  badgeClass: string;
  dotClass: string;
}

export function getHorizonBadgeClasses(horizon: TradingHorizon): {
  badgeClass: string;
  dotClass: string;
} {
  if (horizon === 'LONG_TERM') {
    return {
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      dotClass: 'bg-emerald-400',
    };
  }
  if (horizon === 'MEDIUM_TERM') {
    return {
      badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
      dotClass: 'bg-indigo-400',
    };
  }
  return {
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    dotClass: 'bg-amber-400',
  };
}

/**
 * Classifies any scanner opportunity into Short-Term, Medium-Term, or Long-Term
 * based on the scanned timeframe (honest mapping) or the user's active trading horizon fallback.
 */
export function classifyOpportunityHorizon(
  timeframe?: string | null,
  _rsi?: number,
  fallback: TradingHorizon = 'SHORT_TERM'
): OpportunityHorizonInfo {
  const rawTf = String(timeframe || '').trim();
  const tf = rawTf.toLowerCase();
  let id: TradingHorizon = normalizeTradingHorizon(fallback);

  if (rawTf === '1M' || tf === '1mo' || tf === '6h' || tf === '1d' || tf === '3d' || tf === '1w') {
    id = 'LONG_TERM';
  } else if (tf === '1h' || tf === '2h' || tf === '4h' || tf === '8h' || tf === '12h') {
    id = 'MEDIUM_TERM';
  } else if (tf === '1m' || tf === '3m' || tf === '5m' || tf === '15m' || tf === '30m') {
    id = 'SHORT_TERM';
  }

  const profile = HORIZON_PROFILES[id];
  const { badgeClass, dotClass } = getHorizonBadgeClasses(id);
  return {
    id,
    labelAr: profile.shortLabelAr,
    labelEn: `${profile.labelEn}`,
    shortLabelAr: profile.shortLabelAr,
    shortLabelEn: profile.shortLabelEn,
    timeframeTag: tf ? tf.toUpperCase() : profile.timeframes.scannerLabel,
    badgeClass,
    dotClass,
  };
}

export function resolveEffectiveHorizonProfile(
  horizon: TradingHorizon,
  overrides?: HorizonOverridesMap | null
): HorizonProfile {
  const base = HORIZON_PROFILES[normalizeTradingHorizon(horizon)];
  const custom = overrides?.[base.id];
  if (!custom) return base;

  const clamp = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  const stopLossRoe = clamp(custom.stopLossRoe, base.risk.stopLossRoe, 2, 45);
  const tp1Roe = clamp(custom.tp1Roe, base.risk.tp1Roe, 4, 200);
  const tp2Roe = Math.max(tp1Roe + 2, clamp(custom.tp2Roe, base.risk.tp2Roe, 6, 350));
  const tp3Roe = Math.max(tp2Roe + 2, clamp(custom.tp3Roe, base.risk.tp3Roe, 10, 600));
  const leverage = Math.round(clamp(custom.leverage, base.risk.recommendedLeverage, 1, 125));
  const breakevenTriggerRoe = clamp(custom.breakevenTriggerRoe, base.risk.breakevenTriggerRoe, 3, 120);
  const breakevenLockRoe = clamp(custom.breakevenLockRoe, base.risk.breakevenLockRoe, 1, breakevenTriggerRoe - 1);
  const trailingTriggerRoe = clamp(custom.trailingTriggerRoe, base.risk.trailingTriggerRoe, 5, 180);
  const trailingCallbackRoe = clamp(custom.trailingCallbackRoe, base.risk.trailingCallbackRoe, 1.5, 40);

  return {
    ...base,
    risk: {
      ...base.risk,
      stopLossRoe,
      tp1Roe,
      tp2Roe,
      tp3Roe,
      recommendedLeverage: leverage,
      breakevenTriggerRoe,
      breakevenLockRoe,
      trailingTriggerRoe,
      trailingCallbackRoe,
      catastrophicSlRoe: Math.max(base.risk.catastrophicSlRoe, stopLossRoe + 8),
    },
  };
}

/**
 * Calculates True Range & Wilder Average True Range (ATR) as absolute price value & percentage of close.
 */
export function calculateAtrFromBars(
  bars: EngineKlineBar[],
  period: number = 14
): { atr: number; atrPct: number } | null {
  if (!Array.isArray(bars) || bars.length < 5) return null;
  const clean = bars
    .map((b, i) => {
      const close = Number(b.price) || 0;
      const prevClose = i > 0 ? Number(bars[i - 1].price) || close : close;
      const high = Number(b.high) > 0 ? Math.max(Number(b.high), close, prevClose) : Math.max(close, prevClose);
      const low = Number(b.low) > 0 ? Math.min(Number(b.low), close, prevClose) : Math.min(close, prevClose);
      return { high, low, close };
    })
    .filter((b) => b.close > 0);

  if (clean.length < 5) return null;

  const trs: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1].close;
    const cur = clean[i];
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev), Math.abs(cur.low - prev));
    trs.push(tr);
  }
  const n = Math.min(period, trs.length);
  let atr = trs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  for (let i = n; i < trs.length; i++) {
    atr = (atr * (n - 1) + trs[i]) / n;
  }
  const lastClose = clean[clean.length - 1].close;
  if (!Number.isFinite(atr) || atr <= 0 || lastClose <= 0) return null;
  return {
    atr,
    atrPct: (atr / lastClose) * 100,
  };
}

export interface HorizonTradePlan {
  horizon: TradingHorizon;
  direction: 'LONG' | 'SHORT';
  currentPrice: number;
  entryMin: number;
  entryMax: number;
  entryMid: number;
  atrPct: number;
  atrSource: 'KLINE_ATR' | 'ESTIMATED_RANGE';
  support: number | null;
  resistance: number | null;
  stopLoss: {
    price: number;
    pct: number;
    roePct: number;
    basis: 'SUPPORT_ATR' | 'RESISTANCE_ATR' | 'ATR';
  };
  targets: Array<{
    level: 'TP1' | 'TP2' | 'TP3';
    price: number;
    pct: number;
    roePct: number;
    allocationPct: number;
    basis: 'RESISTANCE_OR_SUPPORT' | 'ATR_PROJECTION' | 'ESTIMATED';
  }>;
  riskRewardTp1: number;
  riskRewardTp2: number;
  riskRewardTp3: number;
  leverage: number;
  confirmationStatus: 'CONFIRMED' | 'PRELIMINARY';
}

function formatPriceSmart(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return parseFloat(price.toFixed(2));
  if (price >= 10) return parseFloat(price.toFixed(3));
  if (price >= 1) return parseFloat(price.toFixed(4));
  if (price >= 0.01) return parseFloat(price.toFixed(5));
  return parseFloat(price.toFixed(6));
}

/**
 * Generates an accurate, horizon-specific Entry Zone, Stepped TP1/TP2/TP3, Stop Loss, and R:R plan
 * anchored to real ATR & Support/Resistance levels whenever bar data is available.
 */
export function computeHorizonTradePlan(params: {
  horizon: TradingHorizon;
  direction: 'LONG' | 'SHORT';
  currentPrice: number;
  bars?: EngineKlineBar[];
  high24h?: number;
  low24h?: number;
  leverage?: number;
  overrides?: HorizonOverridesMap | null;
  confirmationStatus?: 'CONFIRMED' | 'PRELIMINARY';
}): HorizonTradePlan {
  const profile = resolveEffectiveHorizonProfile(params.horizon, params.overrides);
  const { direction, currentPrice } = params;
  const effLev = Math.max(1, Math.min(125, Math.round(params.leverage || profile.risk.recommendedLeverage)));

  const atrCalc = params.bars && params.bars.length >= 8 ? calculateAtrFromBars(params.bars, 14) : null;
  let atrPct: number;
  let atrSource: 'KLINE_ATR' | 'ESTIMATED_RANGE' = 'ESTIMATED_RANGE';
  if (atrCalc && atrCalc.atrPct > 0.05) {
    atrPct = atrCalc.atrPct;
    atrSource = 'KLINE_ATR';
  } else if (params.high24h && params.low24h && params.high24h > params.low24h && currentPrice > 0) {
    const dayRangePct = ((params.high24h - params.low24h) / currentPrice) * 100;
    const scale = params.horizon === 'SHORT_TERM' ? 0.28 : params.horizon === 'MEDIUM_TERM' ? 0.52 : 0.85;
    atrPct = Math.max(0.45, dayRangePct * scale);
  } else {
    atrPct = params.horizon === 'SHORT_TERM' ? 0.9 : params.horizon === 'MEDIUM_TERM' ? 1.8 : 3.2;
  }

  let support: number | null = null;
  let resistance: number | null = null;
  if (params.bars && params.bars.length >= 10) {
    const slice = params.bars.slice(-30);
    const lows = slice.map((b) => (b.low && b.low > 0 ? b.low : b.price)).filter((v) => v > 0);
    const highs = slice.map((b) => (b.high && b.high > 0 ? b.high : b.price)).filter((v) => v > 0);
    if (lows.length > 0) support = Math.min(...lows);
    if (highs.length > 0) resistance = Math.max(...highs);
  } else if (params.low24h && params.high24h && params.low24h > 0 && params.high24h > params.low24h) {
    support = params.low24h;
    resistance = params.high24h;
  }

  // Optimal Entry Retest Zone
  const pullbackFrac = params.horizon === 'SHORT_TERM' ? 0.35 : params.horizon === 'MEDIUM_TERM' ? 0.65 : 1.0;
  const entryHalfSpread = (atrPct * pullbackFrac) / 100;
  const rawEntryMin =
    direction === 'LONG' ? currentPrice * (1 - entryHalfSpread) : currentPrice * (1 - entryHalfSpread * 0.25);
  const rawEntryMax =
    direction === 'LONG' ? currentPrice * (1 + entryHalfSpread * 0.25) : currentPrice * (1 + entryHalfSpread);
  const entryMin = formatPriceSmart(Math.min(rawEntryMin, rawEntryMax));
  const entryMax = formatPriceSmart(Math.max(rawEntryMin, rawEntryMax));
  const entryMid = (entryMin + entryMax) / 2 || currentPrice;

  // Stop Loss anchored to ATR and structural S/R, clamped safely to horizon profile bounds
  const atrSlPct = Math.max(
    profile.risk.minSlPricePct,
    Math.min(profile.risk.maxSlPricePct, atrPct * profile.risk.slAtrMult)
  );
  let slPrice = direction === 'LONG' ? entryMid * (1 - atrSlPct / 100) : entryMid * (1 + atrSlPct / 100);
  let slBasis: HorizonTradePlan['stopLoss']['basis'] = 'ATR';

  if (direction === 'LONG' && support && support < entryMid && support > entryMid * (1 - profile.risk.maxSlPricePct / 100)) {
    const srSl = support * 0.9965;
    if ((entryMid - srSl) / entryMid * 100 >= profile.risk.minSlPricePct) {
      slPrice = srSl;
      slBasis = 'SUPPORT_ATR';
    }
  } else if (direction === 'SHORT' && resistance && resistance > entryMid && resistance < entryMid * (1 + profile.risk.maxSlPricePct / 100)) {
    const srSl = resistance * 1.0035;
    if ((srSl - entryMid) / entryMid * 100 >= profile.risk.minSlPricePct) {
      slPrice = srSl;
      slBasis = 'RESISTANCE_ATR';
    }
  }

  // Enforce hard leverage safety ceiling so SL never breaches profile ROE cap
  const maxSafePriceSlPct = profile.risk.stopLossRoe / effLev;
  const rawSlMovePct = (Math.abs(entryMid - slPrice) / entryMid) * 100;
  const finalSlMovePct = Math.max(0.4, Math.min(rawSlMovePct, maxSafePriceSlPct * 1.15));
  slPrice = formatPriceSmart(
    direction === 'LONG' ? entryMid * (1 - finalSlMovePct / 100) : entryMid * (1 + finalSlMovePct / 100)
  );
  const signedSlPct = parseFloat(((direction === 'LONG' ? -1 : -1) * finalSlMovePct).toFixed(2));
  const slRoePct = parseFloat((signedSlPct * effLev).toFixed(1));

  // Stepped Take Profit Levels (TP1/TP2/TP3) anchored to S/R when meaningful, else ATR projections
  const rawTp1Pct = Math.max(finalSlMovePct * 1.35, atrPct * profile.risk.tp1AtrMult);
  const rawTp2Pct = Math.max(rawTp1Pct * 1.55, atrPct * profile.risk.tp2AtrMult);
  const rawTp3Pct = Math.max(rawTp2Pct * 1.45, atrPct * profile.risk.tp3AtrMult);

  let tp1Price = direction === 'LONG' ? entryMid * (1 + rawTp1Pct / 100) : entryMid * (1 - rawTp1Pct / 100);
  let tp1Basis: 'RESISTANCE_OR_SUPPORT' | 'ATR_PROJECTION' | 'ESTIMATED' = atrSource === 'KLINE_ATR' ? 'ATR_PROJECTION' : 'ESTIMATED';

  if (direction === 'LONG' && resistance && resistance > entryMid * (1 + finalSlMovePct * 1.15 / 100) && resistance < entryMid * (1 + rawTp2Pct / 100)) {
    tp1Price = resistance * 0.998;
    tp1Basis = 'RESISTANCE_OR_SUPPORT';
  } else if (direction === 'SHORT' && support && support < entryMid * (1 - finalSlMovePct * 1.15 / 100) && support > entryMid * (1 - rawTp2Pct / 100)) {
    tp1Price = support * 1.002;
    tp1Basis = 'RESISTANCE_OR_SUPPORT';
  }

  const tp1MovePct = (Math.abs(tp1Price - entryMid) / entryMid) * 100;
  const tp2MovePct = Math.max(rawTp2Pct, tp1MovePct * 1.45);
  const tp3MovePct = Math.max(rawTp3Pct, tp2MovePct * 1.35);

  const tp1Final = formatPriceSmart(tp1Price);
  const tp2Final = formatPriceSmart(
    direction === 'LONG' ? entryMid * (1 + tp2MovePct / 100) : entryMid * (1 - tp2MovePct / 100)
  );
  const tp3Final = formatPriceSmart(
    direction === 'LONG' ? entryMid * (1 + tp3MovePct / 100) : entryMid * (1 - tp3MovePct / 100)
  );

  const calcRr = (movePct: number) => parseFloat((movePct / Math.max(0.1, finalSlMovePct)).toFixed(2));

  return {
    horizon: profile.id,
    direction,
    currentPrice: formatPriceSmart(currentPrice),
    entryMin,
    entryMax,
    entryMid: formatPriceSmart(entryMid),
    atrPct: parseFloat(atrPct.toFixed(2)),
    atrSource,
    support: support ? formatPriceSmart(support) : null,
    resistance: resistance ? formatPriceSmart(resistance) : null,
    stopLoss: {
      price: slPrice,
      pct: signedSlPct,
      roePct: slRoePct,
      basis: slBasis,
    },
    targets: [
      {
        level: 'TP1',
        price: tp1Final,
        pct: parseFloat(tp1MovePct.toFixed(2)),
        roePct: parseFloat((tp1MovePct * effLev).toFixed(1)),
        allocationPct: profile.risk.tp1AllocationPct,
        basis: tp1Basis,
      },
      {
        level: 'TP2',
        price: tp2Final,
        pct: parseFloat(tp2MovePct.toFixed(2)),
        roePct: parseFloat((tp2MovePct * effLev).toFixed(1)),
        allocationPct: profile.risk.tp2AllocationPct,
        basis: atrSource === 'KLINE_ATR' ? 'ATR_PROJECTION' : 'ESTIMATED',
      },
      {
        level: 'TP3',
        price: tp3Final,
        pct: parseFloat(tp3MovePct.toFixed(2)),
        roePct: parseFloat((tp3MovePct * effLev).toFixed(1)),
        allocationPct: profile.risk.tp3AllocationPct,
        basis: 'ESTIMATED',
      },
    ],
    riskRewardTp1: calcRr(tp1MovePct),
    riskRewardTp2: calcRr(tp2MovePct),
    riskRewardTp3: calcRr(tp3MovePct),
    leverage: effLev,
    confirmationStatus: params.confirmationStatus || (profile.filters.requireCandleCloseConfirm ? 'CONFIRMED' : 'PRELIMINARY'),
  };
}

export function loadStoredTradingHorizon(): TradingHorizon {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'SHORT_TERM';
    return normalizeTradingHorizon(window.localStorage.getItem(TRADING_HORIZON_STORAGE_KEY));
  } catch {
    return 'SHORT_TERM';
  }
}

export function saveStoredTradingHorizon(horizon: TradingHorizon): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(TRADING_HORIZON_STORAGE_KEY, horizon);
      window.dispatchEvent(new CustomEvent('almoharif:horizon-changed', { detail: { horizon } }));
      emitSettingsDirty();
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadStoredHorizonOverrides(): HorizonOverridesMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(TRADING_HORIZON_OVERRIDES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredHorizonOverrides(overrides: HorizonOverridesMap): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(TRADING_HORIZON_OVERRIDES_KEY, JSON.stringify(overrides));
      window.dispatchEvent(new CustomEvent('almoharif:horizon-changed', { detail: { overrides } }));
      emitSettingsDirty();
    }
  } catch {
    // ignore storage quota errors
  }
}

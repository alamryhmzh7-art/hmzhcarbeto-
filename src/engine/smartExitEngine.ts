/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EngineKlineBar } from './types';
import { calculateEma, calculateWilderRsi } from './indicators';
import { TradingHorizon, calculateAtrFromBars } from './horizonProfiles';

export interface SmartExitBreachState {
  slBreachSince?: number;
  beBreachSince?: number;
  trailBreachSince?: number;
  lastHoldNoticeAt?: number;
}

export type SmartExitAction =
  | 'HOLD'
  | 'HOLD_HEALTHY_PULLBACK'
  | 'HOLD_CONFIRM_WAIT'
  | 'HARD_SL'
  | 'STRUCTURE_BREAK_SL'
  | 'BREAKEVEN_SHIELD'
  | 'TRAILING_PROFIT'
  | 'TAKE_PROFIT';

export interface SmartExitInput {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  roePct: number;
  peakRoePct: number;
  ageMinutes: number;
  leverage: number;
  horizon: TradingHorizon;
  targetTpRoe: number;
  targetSlRoe: number; // positive magnitude, e.g. 16 means -16% ROE soft SL
  breakevenTriggerRoe: number;
  breakevenLockRoe: number;
  trailingTriggerRoe: number;
  trailingCallbackRoe: number;
  catastrophicSlRoe: number; // positive magnitude hard floor safety net
  lossGraceMinutes: number;
  profitGraceMinutes: number;
  bars?: EngineKlineBar[];
  btcTrend?: 'UP' | 'DOWN' | 'SIDEWAYS';
  breachState?: SmartExitBreachState;
  nowMs?: number;
}

export interface SmartExitDecision {
  shouldExit: boolean;
  action: SmartExitAction;
  reasonAr: string;
  reasonEn: string;
  nextBreachState: SmartExitBreachState;
  hardSlRoe: number;
  effectiveTrailingCallbackRoe: number;
  thesisStillValid: boolean;
  shouldNotifyHold: boolean;
  diagnostics: {
    rsi: number | null;
    volRatio: number | null;
    atrPct: number | null;
    structureLevel: number | null;
    structureBroken: boolean;
    emaBroken: boolean;
    btcAgainst: boolean;
    rejectionWick: boolean;
    strongTrendContinuation: boolean;
  };
}

export interface HorizonExitTimings {
  slConfirmMs: number;
  beConfirmMs: number;
  trailConfirmMs: number;
  explicitSlConfirmMs: number;
  hardExtraRoe: number;
  minHardSlRoe: number;
  holdNoticeCooldownMs: number;
}

export function getHorizonExitTimings(horizon: TradingHorizon): HorizonExitTimings {
  if (horizon === 'LONG_TERM') {
    return {
      slConfirmMs: 300_000, // 5 min sustained below SL
      beConfirmMs: 240_000, // 4 min sustained below BE lock
      trailConfirmMs: 180_000, // 3 min sustained below adaptive trail
      explicitSlConfirmMs: 40_000, // 40s anti-wick guard on explicit SL
      hardExtraRoe: 12,
      minHardSlRoe: 34,
      holdNoticeCooldownMs: 20 * 60_000,
    };
  }
  if (horizon === 'MEDIUM_TERM') {
    return {
      slConfirmMs: 180_000, // 3 min sustained below SL
      beConfirmMs: 120_000, // 2 min sustained below BE lock
      trailConfirmMs: 90_000, // 90s sustained below adaptive trail
      explicitSlConfirmMs: 25_000, // 25s anti-wick guard on explicit SL
      hardExtraRoe: 10,
      minHardSlRoe: 28,
      holdNoticeCooldownMs: 12 * 60_000,
    };
  }
  return {
    slConfirmMs: 60_000, // 1 min sustained below SL
    beConfirmMs: 45_000, // 45s sustained below BE lock
    trailConfirmMs: 30_000, // 30s sustained below adaptive trail
    explicitSlConfirmMs: 12_000, // 12s anti-wick guard on explicit SL
    hardExtraRoe: 8,
    minHardSlRoe: 22,
    holdNoticeCooldownMs: 8 * 60_000,
  };
}

/**
 * Returns the exchange-side hardware STOP_MARKET ROE floor (positive magnitude).
 * Placed safely beyond normal pullback noise so Binance never clips a strong trade on a wick,
 * while still guaranteeing absolute protection if the server/internet goes offline.
 */
export function computeHardwareStopLossRoe(
  horizon: TradingHorizon,
  softSlRoe: number,
  catastrophicSlRoe?: number
): number {
  const t = getHorizonExitTimings(horizon);
  const soft = Math.max(4, Math.abs(softSlRoe));
  const baseCat = Math.max(0, Number(catastrophicSlRoe) || 0);
  return Math.max(t.minHardSlRoe, baseCat, soft + t.hardExtraRoe);
}

/**
 * Smart Anti-Whipsaw & Structure-Aware Stop-Loss / Exit Engine.
 * - Never closes a confirmed trade on a single wick or shallow pullback.
 * - Uses CLOSED candles (excludes the live forming candle) to verify real structure breaks,
 *   volume confirmation, EMA21 trend alignment, RSI health, and BTC macro alignment.
 * - Dynamically widens trailing stop when trend momentum remains strong.
 * - Always enforces a catastrophic hard safety floor to protect capital from flash crashes.
 */
export function evaluateSmartExitDecision(input: SmartExitInput): SmartExitDecision {
  const nowMs = input.nowMs ?? Date.now();
  const prevState = input.breachState || {};
  const nextState: SmartExitBreachState = { ...prevState };
  const timings = getHorizonExitTimings(input.horizon);

  const softSl = Math.max(3, Math.abs(input.targetSlRoe));
  const hardSlRoe = computeHardwareStopLossRoe(input.horizon, softSl, input.catastrophicSlRoe);
  const targetTp = Math.max(4, Math.abs(input.targetTpRoe));
  const isLong = input.side === 'LONG';
  const roe = Number.isFinite(input.roePct) ? input.roePct : 0;
  const peak = Number.isFinite(input.peakRoePct) ? Math.max(input.peakRoePct, roe) : roe;

  // Analyze closed klines (drop the live forming candle if we have enough history)
  const rawBars = Array.isArray(input.bars) ? input.bars.filter((b) => b && Number(b.price) > 0) : [];
  const closedBars = rawBars.length >= 10 ? rawBars.slice(0, -1) : rawBars;
  const hasMarketData = closedBars.length >= 8;

  let rsi: number | null = null;
  let volRatio: number | null = null;
  let atrPct: number | null = null;
  let structureLevel: number | null = null;
  let structureBroken = false;
  let emaBroken = false;
  let rejectionWick = false;
  let strongTrendContinuation = false;

  if (hasMarketData) {
    const closes = closedBars.map((b) => Number(b.price));
    const atrCalc = calculateAtrFromBars(closedBars, 14);
    atrPct = atrCalc?.atrPct ?? null;

    const rsiVal = calculateWilderRsi(closes, 14);
    rsi = rsiVal !== undefined && Number.isFinite(rsiVal) ? Number(rsiVal.toFixed(1)) : null;

    const ema9 = calculateEma(closes, Math.min(9, closes.length));
    const ema21 = calculateEma(closes, Math.min(21, closes.length));
    const lastBar = closedBars[closedBars.length - 1];
    const lastClose = Number(lastBar.price);

    // Recent closed structure (exclude the latest closed bar so we can test whether it broke prior structure)
    const priorSlice = closedBars.slice(Math.max(0, closedBars.length - 25), Math.max(1, closedBars.length - 1));
    const refSlice = priorSlice.length >= 5 ? priorSlice : closedBars.slice(-15);
    const lows = refSlice.map((b) => (b.low && b.low > 0 ? b.low : b.price)).filter((v) => v > 0);
    const highs = refSlice.map((b) => (b.high && b.high > 0 ? b.high : b.price)).filter((v) => v > 0);
    const atrAbs = atrCalc?.atr && atrCalc.atr > 0 ? atrCalc.atr : input.currentPrice * 0.008;

    if (isLong && lows.length > 0) {
      structureLevel = Math.min(...lows);
      // True structural break requires a CLOSED candle decisively below support minus 0.5*ATR cushion
      structureBroken = lastClose < structureLevel - atrAbs * 0.5;
      emaBroken = ema21 !== undefined ? lastClose < ema21 - atrAbs * 0.65 : false;
    } else if (!isLong && highs.length > 0) {
      structureLevel = Math.max(...highs);
      structureBroken = lastClose > structureLevel + atrAbs * 0.5;
      emaBroken = ema21 !== undefined ? lastClose > ema21 + atrAbs * 0.65 : false;
    }

    // Completed-bar volume ratio relative to previous 10 closed bars
    const vols = closedBars.map((b) => Number(b.volume) || 0).filter((v) => v > 0);
    if (vols.length >= 6) {
      const lastVol = vols[vols.length - 1];
      const baseSlice = vols.slice(Math.max(0, vols.length - 11), -1);
      const avgVol = baseSlice.length > 0 ? baseSlice.reduce((a, b) => a + b, 0) / baseSlice.length : lastVol;
      if (avgVol > 0) {
        volRatio = Number((lastVol / avgVol).toFixed(2));
      }
    }

    // Rejection wick on the last closed bar (smart money defending the level)
    const o = Number(lastBar.open) > 0 ? Number(lastBar.open) : lastClose;
    const h = Number(lastBar.high) > 0 ? Number(lastBar.high) : Math.max(o, lastClose);
    const l = Number(lastBar.low) > 0 ? Number(lastBar.low) : Math.min(o, lastClose);
    const range = Math.max(1e-9, h - l);
    const body = Math.abs(lastClose - o);
    const lowerWick = Math.min(o, lastClose) - l;
    const upperWick = h - Math.max(o, lastClose);
    if (isLong) {
      rejectionWick = lowerWick > Math.max(body * 1.35, range * 0.35);
    } else {
      rejectionWick = upperWick > Math.max(body * 1.35, range * 0.35);
    }

    // Strong trend continuation (used to widen trailing stop so big winners keep running)
    if (ema9 !== undefined && ema21 !== undefined) {
      if (isLong) {
        strongTrendContinuation =
          input.currentPrice >= ema9 &&
          ema9 >= ema21 &&
          (rsi === null || (rsi >= 48 && rsi <= 76)) &&
          input.btcTrend !== 'DOWN';
      } else {
        strongTrendContinuation =
          input.currentPrice <= ema9 &&
          ema9 <= ema21 &&
          (rsi === null || (rsi <= 52 && rsi >= 24)) &&
          input.btcTrend !== 'UP';
      }
    }
  }

  const btcAgainst =
    (isLong && input.btcTrend === 'DOWN') || (!isLong && input.btcTrend === 'UP');

  // Dynamic adaptive trailing callback: +35% wider while trend stays strong so winners aren't clipped early
  const effectiveTrailingCallbackRoe = strongTrendContinuation
    ? Number((input.trailingCallbackRoe * 1.35).toFixed(1))
    : input.trailingCallbackRoe;

  // Determine whether the original trade thesis is STILL intact despite a temporary pullback
  const heavyAdverseVol = volRatio !== null && volRatio >= 1.35;
  const rsiCollapsed =
    rsi !== null &&
    (isLong
      ? rsi < (input.horizon === 'SHORT_TERM' ? 30 : 28)
      : rsi > (input.horizon === 'SHORT_TERM' ? 70 : 72));

  // Real invalidation requires genuine confirmation (NOT a shallow low-volume dip)
  const severeBreakdown =
    hasMarketData &&
    ((structureBroken && (heavyAdverseVol || btcAgainst || rsiCollapsed)) ||
      (emaBroken && rsiCollapsed && heavyAdverseVol) ||
      (structureBroken && emaBroken && !rejectionWick));

  const thesisStillValid = !severeBreakdown && (rejectionWick || !structureBroken || (volRatio !== null && volRatio < 1.15 && !btcAgainst));

  const diagnostics = {
    rsi,
    volRatio,
    atrPct: atrPct !== null ? Number(atrPct.toFixed(2)) : null,
    structureLevel,
    structureBroken,
    emaBroken,
    btcAgainst,
    rejectionWick,
    strongTrendContinuation,
  };

  // Clear breach timers whenever price recovers safely above their respective zones
  if (roe > -softSl) {
    delete nextState.slBreachSince;
  }
  if (!(peak >= input.breakevenTriggerRoe && roe <= input.breakevenLockRoe)) {
    delete nextState.beBreachSince;
  }
  if (!(peak >= input.trailingTriggerRoe && roe <= peak - effectiveTrailingCallbackRoe)) {
    delete nextState.trailBreachSince;
  }

  // 1) Take Profit (clean profit exit after minimum profit grace)
  if (roe >= targetTp && input.ageMinutes >= input.profitGraceMinutes) {
    return {
      shouldExit: true,
      action: 'TAKE_PROFIT',
      reasonAr: 'جني ربح مستهدف',
      reasonEn: 'Target Take Profit',
      nextBreachState: {},
      hardSlRoe,
      effectiveTrailingCallbackRoe,
      thesisStillValid: true,
      shouldNotifyHold: false,
      diagnostics,
    };
  }

  // 2) Catastrophic Hard Floor — ALWAYS protects capital on real crash / runaway move
  if (roe <= -hardSlRoe) {
    return {
      shouldExit: true,
      action: 'HARD_SL',
      reasonAr: 'حماية رأس المال القصوى (كسر حاد)',
      reasonEn: 'Hard Capital Protection Floor',
      nextBreachState: {},
      hardSlRoe,
      effectiveTrailingCallbackRoe,
      thesisStillValid: false,
      shouldNotifyHold: false,
      diagnostics,
    };
  }

  // 3) Smart Adaptive Trailing Stop (lets strong trends breathe & requires persistence)
  const inTrailingZone = peak >= input.trailingTriggerRoe && roe <= peak - effectiveTrailingCallbackRoe;
  if (inTrailingZone) {
    if (!nextState.trailBreachSince) nextState.trailBreachSince = nowMs;
    const heldMs = nowMs - nextState.trailBreachSince;
    const confirmedWeakness = severeBreakdown || (hasMarketData && emaBroken && heavyAdverseVol);
    if (heldMs >= timings.trailConfirmMs || confirmedWeakness) {
      return {
        shouldExit: true,
        action: 'TRAILING_PROFIT',
        reasonAr: 'وقف متحرك ذكي للأرباح',
        reasonEn: 'Smart Adaptive Trailing Profit',
        nextBreachState: {},
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: false,
        shouldNotifyHold: false,
        diagnostics,
      };
    }
    return {
      shouldExit: false,
      action: 'HOLD_CONFIRM_WAIT',
      reasonAr: 'انتظار تأكيد الوقف المتحرك لتفادي ذيل شمعة عابر',
      reasonEn: 'Waiting to confirm trailing stop against brief wick',
      nextBreachState: nextState,
      hardSlRoe,
      effectiveTrailingCallbackRoe,
      thesisStillValid: true,
      shouldNotifyHold: false,
      diagnostics,
    };
  }

  // 4) Smart Breakeven Shield (won't clip winners on minor retests)
  const inBreakevenZone = peak >= input.breakevenTriggerRoe && roe <= input.breakevenLockRoe;
  if (inBreakevenZone) {
    if (!nextState.beBreachSince) nextState.beBreachSince = nowMs;
    const heldMs = nowMs - nextState.beBreachSince;
    const urgentReversal = severeBreakdown || (hasMarketData && structureBroken && btcAgainst);
    if (heldMs >= timings.beConfirmMs || urgentReversal) {
      return {
        shouldExit: true,
        action: 'BREAKEVEN_SHIELD',
        reasonAr: 'حماية أرباح ذكية عند نقطة الدخول',
        reasonEn: 'Smart Confirmed Breakeven Shield',
        nextBreachState: {},
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: false,
        shouldNotifyHold: false,
        diagnostics,
      };
    }
    return {
      shouldExit: false,
      action: 'HOLD_CONFIRM_WAIT',
      reasonAr: 'إعادة اختبار قرب نقطة الدخول — جاري التحقق قبل الإغلاق',
      reasonEn: 'Retesting near breakeven — confirming before exit',
      nextBreachState: nextState,
      hardSlRoe,
      effectiveTrailingCallbackRoe,
      thesisStillValid: true,
      shouldNotifyHold: false,
      diagnostics,
    };
  }

  // 5) Smart Anti-Whipsaw Soft Stop-Loss (the heart of the system)
  if (roe <= -softSl) {
    if (!nextState.slBreachSince) nextState.slBreachSince = nowMs;
    const heldMs = nowMs - nextState.slBreachSince;

    // A) Still inside initial entry grace period or anti-wick persistence window -> HOLD
    if (input.ageMinutes < input.lossGraceMinutes || heldMs < timings.slConfirmMs) {
      return {
        shouldExit: false,
        action: 'HOLD_CONFIRM_WAIT',
        reasonAr: 'تراجع أولي عابر — جاري تأكيد الكسر الحقيقي قبل الخروج',
        reasonEn: 'Brief dip — verifying real breakdown before exiting',
        nextBreachState: nextState,
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: true,
        shouldNotifyHold: false,
        diagnostics,
      };
    }

    // B) Market structure CONFIRMS real breakdown -> EXIT cleanly
    if (severeBreakdown || (!hasMarketData && heldMs >= timings.slConfirmMs * 2)) {
      return {
        shouldExit: true,
        action: 'STRUCTURE_BREAK_SL',
        reasonAr: 'وقف خسارة ذكي (تأكد كسر الهيكل والزخم)',
        reasonEn: 'Smart Structure-Break Stop Loss',
        nextBreachState: {},
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: false,
        shouldNotifyHold: false,
        diagnostics,
      };
    }

    // C) Confirmed trade just experiencing a healthy low-volume pullback inside structure -> HOLD!
    // Safety valve: if it remains deeply stuck below softSl + 60% of the gap to hardSl without recovery for long, let it go
    const deepDrainThreshold = -(softSl + (hardSlRoe - softSl) * 0.6);
    if (roe <= deepDrainThreshold && heldMs >= timings.slConfirmMs * 3) {
      return {
        shouldExit: true,
        action: 'STRUCTURE_BREAK_SL',
        reasonAr: 'وقف خسارة وقائي (استمرار الضغط الهابط دون ارتداد)',
        reasonEn: 'Defensive SL (sustained adverse pressure)',
        nextBreachState: {},
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: false,
        shouldNotifyHold: false,
        diagnostics,
      };
    }

    const shouldNotifyHold =
      !nextState.lastHoldNoticeAt || nowMs - nextState.lastHoldNoticeAt >= timings.holdNoticeCooldownMs;
    if (shouldNotifyHold) {
      nextState.lastHoldNoticeAt = nowMs;
    }

    const holdReasonAr = rejectionWick
      ? 'تم التمسك بالصفقة — ارتداد بذيل رفض شرائي/بيعي يؤكد بقاء الصفقة سليمة'
      : 'تم التمسك بالصفقة — تراجع طبيعي بحجم تداول منخفض داخل الهيكل السليم';
    const holdReasonEn = rejectionWick
      ? 'Holding strong trade — rejection wick confirms structure defense'
      : 'Holding strong trade — low-volume healthy pullback inside structure';

    return {
      shouldExit: false,
      action: 'HOLD_HEALTHY_PULLBACK',
      reasonAr: holdReasonAr,
      reasonEn: holdReasonEn,
      nextBreachState: nextState,
      hardSlRoe,
      effectiveTrailingCallbackRoe,
      thesisStillValid: true,
      shouldNotifyHold,
      diagnostics,
    };
  }

  return {
    shouldExit: false,
    action: 'HOLD',
    reasonAr: 'الصفقة تسير بشكل طبيعي',
    reasonEn: 'Position healthy',
    nextBreachState: nextState,
    hardSlRoe,
    effectiveTrailingCallbackRoe,
    thesisStillValid: true,
    shouldNotifyHold: false,
    diagnostics,
  };
}

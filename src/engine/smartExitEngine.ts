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
  reboundDoneBreachSince?: number;
  reversalBreachSince?: number;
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
  | 'REBOUND_COMPLETED'
  | 'REBOUND_REVERSED'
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
  enableReboundExit?: boolean;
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
  reboundDoneConfirmMs: number;
  reversalConfirmMs: number;
  minReversalAgeMinutes: number;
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
      reboundDoneConfirmMs: 120_000, // 2 min confirm rebound completion
      reversalConfirmMs: 180_000, // 3 min confirm direction flip
      minReversalAgeMinutes: 60,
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
      reboundDoneConfirmMs: 60_000, // 60s confirm rebound completion
      reversalConfirmMs: 90_000, // 90s confirm direction flip
      minReversalAgeMinutes: 25,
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
    reboundDoneConfirmMs: 25_000, // 25s confirm rebound completion
    reversalConfirmMs: 40_000, // 40s confirm direction flip
    minReversalAgeMinutes: 6,
    hardExtraRoe: 8,
    minHardSlRoe: 22,
    holdNoticeCooldownMs: 8 * 60_000,
  };
}

export interface ReboundExhaustionInput {
  side: 'LONG' | 'SHORT';
  bars: EngineKlineBar[];
  currentPrice: number;
  entryPrice: number;
  priceChangePct: number; // raw unleveraged % change in trade direction (+ means profitable)
  minProfitPctForCompletion?: number; // Spot default 0.65%, Futures caller passes leveraged-normalized equiv
  ageMinutes: number;
  horizon: TradingHorizon;
  btcTrend?: 'UP' | 'DOWN' | 'SIDEWAYS';
}

export interface ReboundExhaustionResult {
  signal: 'NONE' | 'REBOUND_COMPLETED' | 'REBOUND_REVERSED';
  confidence: number;
  reasonAr: string;
  reasonEn: string;
}

/**
 * Shared closed-candle detector used by BOTH Spot and Futures to close open positions
 * automatically when:
 * 1) REBOUND_COMPLETED: the rebound has run its course (exhaustion/rejection at swing level while in profit).
 * 2) REBOUND_REVERSED: the trend genuinely flipped direction against the open trade (multi-factor closed-candle confirmation).
 */
export function evaluateReboundExhaustion(input: ReboundExhaustionInput): ReboundExhaustionResult {
  const none: ReboundExhaustionResult = { signal: 'NONE', confidence: 0, reasonAr: '', reasonEn: '' };
  const rawBars = Array.isArray(input.bars) ? input.bars.filter((b) => b && Number(b.price) > 0) : [];
  if (rawBars.length < 22 || !(input.currentPrice > 0) || !(input.entryPrice > 0)) return none;

  // Strictly use CLOSED candles (exclude the live forming candle)
  const closed = rawBars.slice(0, -1);
  if (closed.length < 21) return none;

  const isLong = input.side === 'LONG';
  const closes = closed.map((b) => Number(b.price));
  const ema9 = calculateEma(closes, 9);
  const ema21 = calculateEma(closes, 21);
  const ema9Prev = calculateEma(closes.slice(0, -2), 9);
  const ema21Prev = calculateEma(closes.slice(0, -2), 21);
  if (ema9 === undefined || ema21 === undefined) return none;

  const rsiNow = calculateWilderRsi(closes, 14);
  const rsiPrev = calculateWilderRsi(closes.slice(0, -1), 14);
  const atrObj = calculateAtrFromBars(closed, 14);
  const atr = atrObj?.atr && atrObj.atr > 0 ? atrObj.atr : input.currentPrice * 0.006;

  const last = closed[closed.length - 1];
  const prev = closed[closed.length - 2];
  const lastO = Number(last.open) > 0 ? Number(last.open) : Number(last.price);
  const lastH = Number(last.high) > 0 ? Number(last.high) : Math.max(lastO, Number(last.price));
  const lastL = Number(last.low) > 0 ? Number(last.low) : Math.min(lastO, Number(last.price));
  const lastC = Number(last.price);
  const prevO = Number(prev.open) > 0 ? Number(prev.open) : Number(prev.price);
  const prevC = Number(prev.price);
  const lastRange = Math.max(1e-9, lastH - lastL);
  const lastBody = Math.abs(lastC - lastO);
  const upperWick = lastH - Math.max(lastO, lastC);
  const lowerWick = Math.min(lastO, lastC) - lastL;

  // Completed-bar volume ratio vs preceding 10 closed bars
  const vols = closed.map((b) => Number(b.volume) || 0).filter((v) => v > 0);
  let volRatio = 1;
  if (vols.length >= 6) {
    const lv = vols[vols.length - 1];
    const baseSlice = vols.slice(Math.max(0, vols.length - 11), -1);
    const avgV = baseSlice.length > 0 ? baseSlice.reduce((a, b) => a + b, 0) / baseSlice.length : lv;
    if (avgV > 0) volRatio = lv / avgV;
  }

  // Recent swing levels (excluding latest closed bar)
  const lookback = closed.slice(Math.max(0, closed.length - 21), -1);
  const swingHigh = lookback.length ? Math.max(...lookback.map((b) => (b.high && b.high > 0 ? b.high : b.price))) : lastH;
  const swingLow = lookback.length ? Math.min(...lookback.map((b) => (b.low && b.low > 0 ? b.low : b.price))) : lastL;

  const btcAgainst = (isLong && input.btcTrend === 'DOWN') || (!isLong && input.btcTrend === 'UP');
  const minCompProfitPct = input.minProfitPctForCompletion ?? 0.65;
  const timings = getHorizonExitTimings(input.horizon);

  // ── 1) REBOUND_COMPLETED (protect gains right when the rebound runs out of steam in profit) ──
  if (input.priceChangePct >= minCompProfitPct) {
    let exhaustSignals = 0;
    const notesAr: string[] = [];
    const notesEn: string[] = [];

    if (isLong) {
      const rsiOverboughtTurningDown =
        rsiNow !== undefined && rsiPrev !== undefined && (rsiPrev >= 65 || rsiNow >= 67) && rsiNow <= rsiPrev - 1.2;
      const testedHighRejected =
        lastH >= swingHigh - atr * 0.35 && upperWick >= Math.max(lastBody * 1.15, lastRange * 0.33) && lastC < lastH - lastRange * 0.4;
      const bearishEngulfing = prevC > prevO && lastC < lastO && lastO >= prevC * 0.999 && lastC <= prevO * 1.001;
      const closedRedBelowEma9 = lastC < lastO && lastC < ema9 && input.currentPrice <= ema9;
      const climaxOrHeavyRedVol = lastC < lastO && volRatio >= 1.35;

      if (rsiOverboughtTurningDown) { exhaustSignals++; notesAr.push(`تراجع RSI من تشبع شرائي (${rsiNow.toFixed(0)})`); notesEn.push(`RSI turning down from overbought (${rsiNow.toFixed(0)})`); }
      if (testedHighRejected) { exhaustSignals++; notesAr.push('ذيل رفض بيعي عند مقاومة'); notesEn.push('bearish rejection wick at resistance'); }
      if (bearishEngulfing) { exhaustSignals++; notesAr.push('شمعة ابتلاعية هابطة مغلقة'); notesEn.push('closed bearish engulfing'); }
      else if (closedRedBelowEma9) { exhaustSignals++; notesAr.push('إغلاق هابط أسفل EMA9'); notesEn.push('closed red below EMA9'); }
      if (climaxOrHeavyRedVol) { exhaustSignals++; notesAr.push(`زخم بيعي مرتفع (${volRatio.toFixed(1)}x)`); notesEn.push(`heavy sell volume (${volRatio.toFixed(1)}x)`); }
    } else {
      const rsiOversoldTurningUp =
        rsiNow !== undefined && rsiPrev !== undefined && (rsiPrev <= 35 || rsiNow <= 33) && rsiNow >= rsiPrev + 1.2;
      const testedLowRejected =
        lastL <= swingLow + atr * 0.35 && lowerWick >= Math.max(lastBody * 1.15, lastRange * 0.33) && lastC > lastL + lastRange * 0.4;
      const bullishEngulfing = prevC < prevO && lastC > lastO && lastO <= prevC * 1.001 && lastC >= prevO * 0.999;
      const closedGreenAboveEma9 = lastC > lastO && lastC > ema9 && input.currentPrice >= ema9;
      const climaxOrHeavyGreenVol = lastC > lastO && volRatio >= 1.35;

      if (rsiOversoldTurningUp) { exhaustSignals++; notesAr.push(`ارتداد RSI من تشبع بيعي (${rsiNow.toFixed(0)})`); notesEn.push(`RSI turning up from oversold (${rsiNow.toFixed(0)})`); }
      if (testedLowRejected) { exhaustSignals++; notesAr.push('ذيل رفض شرائي عند دعم'); notesEn.push('bullish rejection wick at support'); }
      if (bullishEngulfing) { exhaustSignals++; notesAr.push('شمعة ابتلاعية صاعدة مغلقة'); notesEn.push('closed bullish engulfing'); }
      else if (closedGreenAboveEma9) { exhaustSignals++; notesAr.push('إغلاق صاعد أعلى EMA9'); notesEn.push('closed green above EMA9'); }
      if (climaxOrHeavyGreenVol) { exhaustSignals++; notesAr.push(`زخم شرائي مرتفع (${volRatio.toFixed(1)}x)`); notesEn.push(`heavy buy volume (${volRatio.toFixed(1)}x)`); }
    }

    if (exhaustSignals >= 2) {
      return {
        signal: 'REBOUND_COMPLETED',
        confidence: Math.min(95, 62 + exhaustSignals * 10),
        reasonAr: `اكتمل الارتداد وظهرت علامات إنهاك (${notesAr.slice(0, 2).join(' + ')}) — إغلاق تلقائي لتأمين الربح`,
        reasonEn: `Rebound completed (${notesEn.slice(0, 2).join(' + ')}) — auto-closing to lock profit`,
      };
    }
  }

  // ── 2) REBOUND_REVERSED (direction genuinely flipped against the trade — exit cleanly even before SL) ──
  if (input.ageMinutes >= timings.minReversalAgeMinutes) {
    let revConfirm = 0;
    const revAr: string[] = [];
    const revEn: string[] = [];

    if (isLong) {
      const emaCrossOrSlopeDown =
        (ema9 < ema21) || (ema9Prev !== undefined && ema21Prev !== undefined && ema9 < ema9Prev && ema21 <= ema21Prev * 1.0005);
      const brokeBelowEmas = lastC < ema9 && lastC < ema21 - atr * 0.25 && input.currentPrice < ema21;
      const twoRedCloses = lastC < lastO && prevC < prevO && lastC < prevC;

      if (brokeBelowEmas && (emaCrossOrSlopeDown || twoRedCloses)) {
        if (rsiNow !== undefined && rsiNow < 45 && (rsiPrev === undefined || rsiNow <= rsiPrev)) {
          revConfirm++;
          revAr.push(`هبوط الزخم RSI ${rsiNow.toFixed(0)}`);
          revEn.push(`weakening RSI ${rsiNow.toFixed(0)}`);
        }
        if (volRatio >= 1.15 && lastC < lastO) {
          revConfirm++;
          revAr.push(`حجم بيعي مؤكد (${volRatio.toFixed(1)}x)`);
          revEn.push(`sell volume (${volRatio.toFixed(1)}x)`);
        }
        if (btcAgainst) {
          revConfirm++;
          revAr.push('اتجاه BTC أصبح هابطاً');
          revEn.push('BTC turned bearish');
        }
        if (twoRedCloses && lastBody >= lastRange * 0.42) {
          revConfirm++;
          revAr.push('شمعتان هابطتان مغلقتان أسفل المتوسط');
          revEn.push('two strong red closes below EMA21');
        }
        if (ema9 < ema21 && ema9Prev !== undefined && ema21Prev !== undefined && ema9Prev >= ema21Prev) {
          revConfirm += 2;
          revAr.push('تقاطع سلبي جديد EMA9/EMA21');
          revEn.push('fresh bearish EMA9/EMA21 cross');
        }

        if (revConfirm >= 2) {
          return {
            signal: 'REBOUND_REVERSED',
            confidence: Math.min(95, 65 + revConfirm * 8),
            reasonAr: `تغيّر اتجاه الارتداد إلى هبوط (${revAr.slice(0, 2).join(' + ')}) — إغلاق تلقائي لحماية الرصيد`,
            reasonEn: `Rebound reversed bearish (${revEn.slice(0, 2).join(' + ')}) — auto-closing to protect capital`,
          };
        }
      }
    } else {
      const emaCrossOrSlopeUp =
        (ema9 > ema21) || (ema9Prev !== undefined && ema21Prev !== undefined && ema9 > ema9Prev && ema21 >= ema21Prev * 0.9995);
      const brokeAboveEmas = lastC > ema9 && lastC > ema21 + atr * 0.25 && input.currentPrice > ema21;
      const twoGreenCloses = lastC > lastO && prevC > prevO && lastC > prevC;

      if (brokeAboveEmas && (emaCrossOrSlopeUp || twoGreenCloses)) {
        if (rsiNow !== undefined && rsiNow > 55 && (rsiPrev === undefined || rsiNow >= rsiPrev)) {
          revConfirm++;
          revAr.push(`صعود الزخم RSI ${rsiNow.toFixed(0)}`);
          revEn.push(`rising RSI ${rsiNow.toFixed(0)}`);
        }
        if (volRatio >= 1.15 && lastC > lastO) {
          revConfirm++;
          revAr.push(`حجم شرائي مؤكد (${volRatio.toFixed(1)}x)`);
          revEn.push(`buy volume (${volRatio.toFixed(1)}x)`);
        }
        if (btcAgainst) {
          revConfirm++;
          revAr.push('اتجاه BTC أصبح صاعداً');
          revEn.push('BTC turned bullish');
        }
        if (twoGreenCloses && lastBody >= lastRange * 0.42) {
          revConfirm++;
          revAr.push('شمعتان صاعدتان مغلقتان أعلى المتوسط');
          revEn.push('two strong green closes above EMA21');
        }
        if (ema9 > ema21 && ema9Prev !== undefined && ema21Prev !== undefined && ema9Prev <= ema21Prev) {
          revConfirm += 2;
          revAr.push('تقاطع إيجابي جديد EMA9/EMA21');
          revEn.push('fresh bullish EMA9/EMA21 cross');
        }

        if (revConfirm >= 2) {
          return {
            signal: 'REBOUND_REVERSED',
            confidence: Math.min(95, 65 + revConfirm * 8),
            reasonAr: `تغيّر اتجاه الارتداد إلى صعود (${revAr.slice(0, 2).join(' + ')}) — إغلاق تلقائي لحماية الرصيد`,
            reasonEn: `Rebound reversed bullish (${revEn.slice(0, 2).join(' + ')}) — auto-closing to protect capital`,
          };
        }
      }
    }
  }

  return none;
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

  // 4.5) Smart Rebound Completion & Direction-Reversal Auto-Exit (closed candles on exact trade timeframe)
  if (input.enableReboundExit !== false && hasMarketData && rawBars.length >= 22) {
    const rawPriceMovePct =
      input.entryPrice > 0
        ? ((input.currentPrice - input.entryPrice) / input.entryPrice) * 100 * (isLong ? 1 : -1)
        : 0;
    const effLev = Math.max(1, Number(input.leverage) || 1);
    const minCompMovePct = Math.max(0.35, Math.min(2.0, (Math.max(4, input.breakevenTriggerRoe * 0.65)) / effLev));
    const rbCheck = evaluateReboundExhaustion({
      side: input.side,
      bars: rawBars,
      currentPrice: input.currentPrice,
      entryPrice: input.entryPrice,
      priceChangePct: rawPriceMovePct,
      minProfitPctForCompletion: minCompMovePct,
      ageMinutes: input.ageMinutes,
      horizon: input.horizon,
      btcTrend: input.btcTrend,
    });

    if (rbCheck.signal === 'REBOUND_COMPLETED') {
      delete nextState.reversalBreachSince;
      if (!nextState.reboundDoneBreachSince) nextState.reboundDoneBreachSince = nowMs;
      if (nowMs - nextState.reboundDoneBreachSince >= timings.reboundDoneConfirmMs) {
        return {
          shouldExit: true,
          action: 'REBOUND_COMPLETED',
          reasonAr: rbCheck.reasonAr,
          reasonEn: rbCheck.reasonEn,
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
        reasonAr: 'تأكيد اكتمال الارتداد قبل إغلاق الصفقة تلقائياً',
        reasonEn: 'Confirming rebound completion before auto-close',
        nextBreachState: nextState,
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: true,
        shouldNotifyHold: false,
        diagnostics,
      };
    } else {
      delete nextState.reboundDoneBreachSince;
    }

    if (rbCheck.signal === 'REBOUND_REVERSED') {
      if (!nextState.reversalBreachSince) nextState.reversalBreachSince = nowMs;
      if (nowMs - nextState.reversalBreachSince >= timings.reversalConfirmMs) {
        return {
          shouldExit: true,
          action: 'REBOUND_REVERSED',
          reasonAr: rbCheck.reasonAr,
          reasonEn: rbCheck.reasonEn,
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
        reasonAr: 'تأكيد تغيّر اتجاه الارتداد قبل إغلاق الصفقة تلقائياً',
        reasonEn: 'Confirming rebound direction reversal before auto-close',
        nextBreachState: nextState,
        hardSlRoe,
        effectiveTrailingCallbackRoe,
        thesisStillValid: false,
        shouldNotifyHold: false,
        diagnostics,
      };
    } else {
      delete nextState.reversalBreachSince;
    }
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

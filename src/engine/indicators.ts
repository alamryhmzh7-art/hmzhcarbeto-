import { EngineInputs } from './types';

/**
 * Calculates Wilder's Relative Strength Index (RSI) from closing prices.
 * Returns undefined if fewer than 4 points exist.
 */
export function calculateWilderRsi(prices: number[], period: number = 14): number | undefined {
  if (!Array.isArray(prices) || prices.length < 4) return undefined;

  const validPrices = prices.filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
  if (validPrices.length < 4) return undefined;

  const effectivePeriod = Math.min(period, validPrices.length - 1);
  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= effectivePeriod; i++) {
    const diff = validPrices[i] - validPrices[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  let avgGain = gains / effectivePeriod;
  let avgLoss = losses / effectivePeriod;

  for (let i = effectivePeriod + 1; i < validPrices.length; i++) {
    const diff = validPrices[i] - validPrices[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (effectivePeriod - 1) + gain) / effectivePeriod;
    avgLoss = (avgLoss * (effectivePeriod - 1) + loss) / effectivePeriod;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 90;
  const rs = avgGain / avgLoss;
  const rsi = 100 - 100 / (1 + rs);
  return Math.max(5, Math.min(95, parseFloat(rsi.toFixed(2))));
}

export function calculateEma(prices: number[], period: number): number | undefined {
  const valid = prices.filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
  if (valid.length === 0) return undefined;
  const k = 2 / (period + 1);
  let ema = valid[0];
  for (let i = 1; i < valid.length; i++) {
    ema = valid[i] * k + ema * (1 - k);
  }
  return ema;
}

/**
 * Resolves effective RSI and directional whale/flow pressure from EngineInputs
 * so downstream scoring & validation never stall on flat fallback constants.
 */
export function deriveMarketMetrics(inputs: EngineInputs): {
  rsi: number;
  whaleActivity: number;
  prices15m: number[];
} {
  const prices15m = (inputs.hist15m && inputs.hist15m.length > 0
    ? inputs.hist15m
    : inputs.hist5m || []
  )
    .map((h) => h.price)
    .filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);

  let resolvedRsi: number;
  if (typeof inputs.rsi === 'number' && Number.isFinite(inputs.rsi) && inputs.rsi > 0) {
    resolvedRsi = inputs.rsi;
  } else {
    const computedRsi = calculateWilderRsi(prices15m, 14);
    if (computedRsi !== undefined) {
      resolvedRsi = computedRsi;
    } else {
      const chg = typeof inputs.change24h === 'number' && Number.isFinite(inputs.change24h) ? inputs.change24h : 0;
      resolvedRsi = Math.max(15, Math.min(85, parseFloat((50 + chg * 3.8).toFixed(2))));
    }
  }

  let resolvedWhale: number;
  if (typeof inputs.whaleActivity === 'number' && Number.isFinite(inputs.whaleActivity)) {
    resolvedWhale = inputs.whaleActivity;
  } else {
    const chg = typeof inputs.change24h === 'number' && Number.isFinite(inputs.change24h) ? inputs.change24h : 0;
    const recentDelta =
      prices15m.length >= 2 && prices15m[0] > 0
        ? ((prices15m[prices15m.length - 1] - prices15m[Math.max(0, prices15m.length - 5)]) /
            prices15m[Math.max(0, prices15m.length - 5)]) *
          100
        : 0;
    const bias = recentDelta * 5 + chg * 1.2;
    resolvedWhale = Math.max(20, Math.min(85, Math.round(50 + bias)));
  }

  return {
    rsi: resolvedRsi,
    whaleActivity: resolvedWhale,
    prices15m,
  };
}

export type ReboundDirection = 'BULLISH' | 'BEARISH' | 'NONE';
export type ReboundQuality = 'CONFIRMED_STRONG' | 'WEAK_FAKEOUT' | 'LATE' | 'NONE';

export interface FirstCandleReboundResult {
  signal: 'BUY' | 'SELL' | 'NONE';
  isFirstCandle: boolean;
  isLateMultiCandle: boolean;
  lateDirection: 'BUY' | 'SELL' | 'NONE';
  consecutiveSameDir: number;
  bounceFromLowPct: number;
  dropFromHighPct: number;
  reason: string | null;
  direction: ReboundDirection;
  quality: ReboundQuality;
  strengthPct: number;
  isStrongConfirmed: boolean;
  isFakeoutWarning: boolean;
  directionLabelAr: string;
  directionLabelEn: string;
  verdictAr: string;
  verdictEn: string;
  adviceAr: string;
  adviceEn: string;
}

interface NormalizedBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Strict rebound & rejection detector with anti-fakeout filtering.
 * Marks a move as `isFirstCandle: true` / `isStrongConfirmed: true` ONLY when
 * price action, candle anatomy, volume (when available), RSI zone, structure (S/R),
 * and BTC/1H alignment confirm a genuine strong rebound rather than a micro-bounce trap.
 */
export function detectFirstCandleRebound(inputs: EngineInputs): FirstCandleReboundResult {
  const empty: FirstCandleReboundResult = {
    signal: 'NONE',
    isFirstCandle: false,
    isLateMultiCandle: false,
    lateDirection: 'NONE',
    consecutiveSameDir: 0,
    bounceFromLowPct: 0,
    dropFromHighPct: 0,
    reason: null,
    direction: 'NONE',
    quality: 'NONE',
    strengthPct: 0,
    isStrongConfirmed: false,
    isFakeoutWarning: false,
    directionLabelAr: 'لا يوجد ارتداد واضح',
    directionLabelEn: 'No clear rebound',
    verdictAr: 'لا يوجد ارتداد حقيقي حالياً — الحركة غير حاسمة',
    verdictEn: 'No confirmed rebound right now — price action is indecisive',
    adviceAr: 'انتظر تكوّن شمعة ارتداد واضحة مع سيولة أعلى ودعم/مقاومة متماسك قبل الدخول.',
    adviceEn: 'Wait for a decisive reversal candle with stronger volume at a clean support/resistance level before entering.',
  };

  const pCurrent = inputs.currentPrice;
  if (!Number.isFinite(pCurrent) || pCurrent <= 0) return empty;

  const rawBars =
    inputs.hist5m && inputs.hist5m.length >= 6
      ? inputs.hist5m
      : inputs.hist15m && inputs.hist15m.length >= 6
      ? inputs.hist15m
      : [];
  if (rawBars.length < 6) return empty;

  const bars: NormalizedBar[] = [];
  for (let i = 0; i < rawBars.length; i++) {
    const b = rawBars[i];
    const close = Number(b.price);
    if (!Number.isFinite(close) || close <= 0) continue;
    const prevClose = bars.length > 0 ? bars[bars.length - 1].close : close;
    const open = b.open !== undefined && Number.isFinite(b.open) && b.open > 0 ? b.open : prevClose;
    const high =
      b.high !== undefined && Number.isFinite(b.high) && b.high > 0
        ? Math.max(b.high, open, close)
        : Math.max(open, close);
    const low =
      b.low !== undefined && Number.isFinite(b.low) && b.low > 0
        ? Math.min(b.low, open, close)
        : Math.min(open, close);
    const volume = b.volume !== undefined && Number.isFinite(b.volume) ? b.volume : 0;
    bars.push({ open, high, low, close, volume });
  }

  if (bars.length < 6) return empty;

  const lastIdx = bars.length - 1;
  const curr: NormalizedBar = {
    ...bars[lastIdx],
    close: pCurrent,
    high: Math.max(bars[lastIdx].high, pCurrent),
    low: Math.min(bars[lastIdx].low, pCurrent),
  };
  const closed = bars.slice(0, lastIdx);
  const prev = closed[closed.length - 1];

  let consecGreenClosed = 0;
  for (let i = closed.length - 1; i >= 0; i--) {
    const c = closed[i];
    const prevC = i > 0 ? closed[i - 1].close : c.open;
    if (c.close > c.open || (c.close === c.open && c.close > prevC)) {
      consecGreenClosed++;
    } else {
      break;
    }
  }

  let consecRedClosed = 0;
  for (let i = closed.length - 1; i >= 0; i--) {
    const c = closed[i];
    const prevC = i > 0 ? closed[i - 1].close : c.open;
    if (c.close < c.open || (c.close === c.open && c.close < prevC)) {
      consecRedClosed++;
    } else {
      break;
    }
  }

  const recentWindow = [...closed.slice(-7), curr];
  const swingLow = Math.min(...recentWindow.map((b) => b.low));
  const swingHigh = Math.max(...recentWindow.map((b) => b.high));
  const bounceFromLowPct = swingLow > 0 ? ((pCurrent - swingLow) / swingLow) * 100 : 0;
  const dropFromHighPct = swingHigh > 0 ? ((swingHigh - pCurrent) / swingHigh) * 100 : 0;

  // Volatility-aware extension threshold so higher timeframes (1h/4h) and clean breakouts aren't wrongly killed at 1.25%
  const rangeSample = closed.slice(-10).filter((b) => b.low > 0);
  const avgBarRangePct =
    rangeSample.length >= 3
      ? rangeSample.reduce((s, b) => s + ((b.high - b.low) / b.low) * 100, 0) / rangeSample.length
      : 0.45;
  const extendedThresholdPct = Math.min(6.5, Math.max(1.8, avgBarRangePct * 4.2));

  const currIsGreen = curr.close > curr.open || curr.close > prev.close * 1.0002;
  const currIsRed = curr.close < curr.open || curr.close < prev.close * 0.9998;
  const isLateBuy = (consecGreenClosed >= 4 && currIsGreen) || bounceFromLowPct > extendedThresholdPct;
  const isLateSell = (consecRedClosed >= 4 && currIsRed) || dropFromHighPct > extendedThresholdPct;

  const last4Closed = closed.slice(-4);
  const redInLast4 = last4Closed.filter((c) => c.close <= c.open).length;
  const greenInLast4 = last4Closed.filter((c) => c.close >= c.open).length;
  const prevWasRed = prev.close <= prev.open;
  const prevWasGreen = prev.close >= prev.open;

  const { rsi } = deriveMarketMetrics(inputs);
  const closeCloses = bars.map((b) => b.close);
  const localRsi = calculateWilderRsi(closeCloses, 14) ?? rsi;

  // Volume confirmation: avoid false fakeout rejection on brand-new unclosed candles
  // (e.g. 30s into a 5m bar, curr.volume is ~0.05x of a completed candle!).
  const prevClosedBars = closed.slice(0, -1);
  const volSample = closed.slice(-10).map((b) => b.volume).filter((v) => v > 0);
  const avgVol = volSample.length >= 3 ? volSample.reduce((s, v) => s + v, 0) / volSample.length : 0;
  const prevVolSample = prevClosedBars.slice(-10).map((b) => b.volume).filter((v) => v > 0);
  const prevAvgVol = prevVolSample.length >= 3 ? prevVolSample.reduce((s, v) => s + v, 0) / prevVolSample.length : avgVol;
  const liveVolRatio = avgVol > 0 && curr.volume > 0 ? curr.volume / avgVol : 1;
  const prevVolRatio = prevAvgVol > 0 && prev.volume > 0 ? prev.volume / prevAvgVol : 1;

  // Detect if current live bar is still early/forming (tiny volume & hasn't broken back)
  const currIsStillForming = avgVol > 0 && curr.volume < avgVol * 0.65;
  const effectiveVolRatio = currIsStillForming ? Math.max(liveVolRatio, prevVolRatio) : liveVolRatio;
  const hasVolumeData = (avgVol > 0 && curr.volume > 0) || (prevAvgVol > 0 && prev.volume > 0);
  const volRatio = effectiveVolRatio;

  // Higher-timeframe 1H alignment
  let h1Trend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
  const h1Closes = (inputs.hist1h || []).map((b) => Number(b.price)).filter((p) => Number.isFinite(p) && p > 0);
  if (h1Closes.length >= 12) {
    const ema9_1h = calculateEma(h1Closes, 9);
    const ema21_1h = calculateEma(h1Closes, Math.min(21, h1Closes.length));
    if (ema9_1h && ema21_1h) {
      if (pCurrent > ema9_1h && ema9_1h >= ema21_1h) h1Trend = 'UP';
      else if (pCurrent < ema9_1h && ema9_1h <= ema21_1h) h1Trend = 'DOWN';
    }
  }

  // Structural S/R guards
  const srBuy = evaluateSupportResistanceGuard(inputs, 'BUY');
  const srSell = evaluateSupportResistanceGuard(inputs, 'SELL');

  // Candle anatomy — inspect live bar AND, when live bar is still forming, also the just-closed bar
  const candleRange = Math.max(0, curr.high - curr.low);
  const bodySize = Math.abs(curr.close - curr.open);
  const bodyRatio = candleRange > 0 ? bodySize / candleRange : 0;
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWickRatio = candleRange > 0 ? lowerWick / candleRange : 0;
  const upperWickRatio = candleRange > 0 ? upperWick / candleRange : 0;

  const prevPrev = closed.length >= 2 ? closed[closed.length - 2] : prev;
  const prevRange = Math.max(0, prev.high - prev.low);
  const prevBody = Math.abs(prev.close - prev.open);
  const prevBodyRatio = prevRange > 0 ? prevBody / prevRange : 0;
  const prevLowerWickRatio = prevRange > 0 ? (Math.min(prev.open, prev.close) - prev.low) / prevRange : 0;
  const prevUpperWickRatio = prevRange > 0 ? (prev.high - Math.max(prev.open, prev.close)) / prevRange : 0;

  const prevHeldBull = curr.close >= prev.open + prevBody * 0.25 && curr.close >= prev.low + prevRange * 0.50;
  const prevHeldBear = curr.close <= prev.open - prevBody * 0.25 && curr.close <= prev.high - prevRange * 0.50;

  const prevStrongBullBody =
    currIsStillForming &&
    prevHeldBull &&
    prev.close > prev.open &&
    prev.close > prevPrev.close * 1.0005 &&
    prevBodyRatio >= 0.40;
  const prevStrongHammer =
    currIsStillForming &&
    prevHeldBull &&
    prevRange > 0 &&
    prevLowerWickRatio >= 0.50 &&
    prev.close >= prev.low + prevRange * 0.60;
  const prevStrongBearBody =
    currIsStillForming &&
    prevHeldBear &&
    prev.close < prev.open &&
    prev.close < prevPrev.close * 0.9995 &&
    prevBodyRatio >= 0.40;
  const prevStrongShootingStar =
    currIsStillForming &&
    prevHeldBear &&
    prevRange > 0 &&
    prevUpperWickRatio >= 0.50 &&
    prev.close <= prev.high - prevRange * 0.60;

  const strongBullBody = (curr.close > curr.open && curr.close > prev.close * 1.0005 && bodyRatio >= 0.40) || prevStrongBullBody;
  const strongHammer =
    (candleRange > 0 && lowerWickRatio >= 0.50 && curr.close >= curr.low + candleRange * 0.60) || prevStrongHammer;
  const strongBearBody = (curr.close < curr.open && curr.close < prev.close * 0.9995 && bodyRatio >= 0.40) || prevStrongBearBody;
  const strongShootingStar =
    (candleRange > 0 && upperWickRatio >= 0.50 && curr.close <= curr.high - candleRange * 0.60) || prevStrongShootingStar;

  const priorBearContext = prevWasRed || redInLast4 >= 2 || localRsi <= 46;
  const priorBullContext = prevWasGreen || greenInLast4 >= 2 || localRsi >= 54;

  // Score Bullish Rebound Candidate (0–98%)
  const bullCandidate =
    !isLateBuy &&
    priorBearContext &&
    bounceFromLowPct >= 0.08 &&
    (currIsGreen || lowerWickRatio >= 0.35 || prevStrongBullBody || prevStrongHammer);
  let bullStrength = 0;
  const bullFailReasonsAr: string[] = [];
  const bullFailReasonsEn: string[] = [];
  if (bullCandidate) {
    if (bounceFromLowPct >= 0.25) bullStrength += 22;
    else if (bounceFromLowPct >= 0.16) bullStrength += 12;
    else {
      bullStrength += 3;
      bullFailReasonsAr.push(`حجم الارتداد ضعيف (+${bounceFromLowPct.toFixed(2)}%)`);
      bullFailReasonsEn.push(`tiny bounce (+${bounceFromLowPct.toFixed(2)}%)`);
    }

    if (strongHammer) bullStrength += 22;
    else if (strongBullBody) bullStrength += 20;
    else if (curr.close > curr.open && bodyRatio >= 0.25) bullStrength += 9;
    else {
      bullStrength += 2;
      bullFailReasonsAr.push('غياب شمعة ابتلاع أو ذيل رفض سفلي قوي');
      bullFailReasonsEn.push('no decisive bullish body or rejection wick');
    }

    if (hasVolumeData) {
      if (volRatio >= 1.35) bullStrength += 20;
      else if (volRatio >= 1.05) bullStrength += 14;
      else if (volRatio >= 0.85) bullStrength += 6;
      else {
        bullStrength -= 10;
        bullFailReasonsAr.push(`سيولة منخفضة (${volRatio.toFixed(2)}x) — احتمال فخ كاذب`);
        bullFailReasonsEn.push(`weak volume (${volRatio.toFixed(2)}x) — fakeout risk`);
      }
    } else {
      bullStrength += 8;
    }

    if (localRsi <= 34) bullStrength += 18;
    else if (localRsi <= 46) bullStrength += 12;
    else if (localRsi <= 55) bullStrength += 4;
    else {
      bullStrength -= 14;
      bullFailReasonsAr.push(`RSI مرتفع (${localRsi.toFixed(1)}) غير مثالي للشراء`);
      bullFailReasonsEn.push(`RSI elevated (${localRsi.toFixed(1)})`);
    }

    if (srBuy.passed) bullStrength += 10;
    else {
      bullStrength -= 25;
      bullFailReasonsAr.push('السعر يضغط على دعم هش/مكسور');
      bullFailReasonsEn.push('support breakdown/weakness');
    }

    if (inputs.btcTrend === 'UP') bullStrength += 10;
    else if (inputs.btcTrend === 'DOWN') {
      bullStrength -= 16;
      bullFailReasonsAr.push('اتجاه البيتكوين هابط حالياً');
      bullFailReasonsEn.push('BTC trend is bearish');
    }

    if (h1Trend === 'UP') bullStrength += 8;
    else if (h1Trend === 'DOWN') bullStrength -= 8;

    bullStrength = Math.max(8, Math.min(98, Math.round(bullStrength)));
  }

  const isStrongBull =
    bullCandidate &&
    (consecGreenClosed <= 1 || (consecGreenClosed === 2 && bounceFromLowPct >= 0.25 && volRatio >= 1.15)) &&
    bullStrength >= 68 &&
    bounceFromLowPct >= 0.20 &&
    srBuy.passed &&
    !(hasVolumeData && volRatio < 0.85) &&
    (strongBullBody || strongHammer) &&
    !(inputs.btcTrend === 'DOWN' && localRsi > 40);

  // Score Bearish Rejection / Rebound Candidate (0–98%)
  const bearCandidate =
    !isLateSell &&
    priorBullContext &&
    dropFromHighPct >= 0.08 &&
    (currIsRed || upperWickRatio >= 0.35 || prevStrongBearBody || prevStrongShootingStar);
  let bearStrength = 0;
  const bearFailReasonsAr: string[] = [];
  const bearFailReasonsEn: string[] = [];
  if (bearCandidate) {
    if (dropFromHighPct >= 0.25) bearStrength += 22;
    else if (dropFromHighPct >= 0.16) bearStrength += 12;
    else {
      bearStrength += 3;
      bearFailReasonsAr.push(`مقدار الهبوط ضعيف (-${dropFromHighPct.toFixed(2)}%)`);
      bearFailReasonsEn.push(`tiny drop (-${dropFromHighPct.toFixed(2)}%)`);
    }

    if (strongShootingStar) bearStrength += 22;
    else if (strongBearBody) bearStrength += 20;
    else if (curr.close < curr.open && bodyRatio >= 0.25) bearStrength += 9;
    else {
      bearStrength += 2;
      bearFailReasonsAr.push('غياب شمعة بيع قوية أو ذيل رفض علوي واضح');
      bearFailReasonsEn.push('no decisive bearish body or upper rejection wick');
    }

    if (hasVolumeData) {
      if (volRatio >= 1.35) bearStrength += 20;
      else if (volRatio >= 1.05) bearStrength += 14;
      else if (volRatio >= 0.85) bearStrength += 6;
      else {
        bearStrength -= 10;
        bearFailReasonsAr.push(`سيولة منخفضة (${volRatio.toFixed(2)}x) — احتمال فخ بيعي كاذب`);
        bearFailReasonsEn.push(`weak volume (${volRatio.toFixed(2)}x) — fakeout risk`);
      }
    } else {
      bearStrength += 8;
    }

    if (localRsi >= 66) bearStrength += 18;
    else if (localRsi >= 54) bearStrength += 12;
    else if (localRsi >= 45) bearStrength += 4;
    else {
      bearStrength -= 14;
      bearFailReasonsAr.push(`RSI منخفض (${localRsi.toFixed(1)}) غير مثالي للبيع`);
      bearFailReasonsEn.push(`RSI low (${localRsi.toFixed(1)})`);
    }

    if (srSell.passed) bearStrength += 10;
    else {
      bearStrength -= 25;
      bearFailReasonsAr.push('السعر يخترق مقاومة صعوداً');
      bearFailReasonsEn.push('resistance breakout risk');
    }

    if (inputs.btcTrend === 'DOWN') bearStrength += 10;
    else if (inputs.btcTrend === 'UP') {
      bearStrength -= 16;
      bearFailReasonsAr.push('اتجاه البيتكوين صاعد حالياً');
      bearFailReasonsEn.push('BTC trend is bullish');
    }

    if (h1Trend === 'DOWN') bearStrength += 8;
    else if (h1Trend === 'UP') bearStrength -= 8;

    bearStrength = Math.max(8, Math.min(98, Math.round(bearStrength)));
  }

  const isStrongBear =
    bearCandidate &&
    (consecRedClosed <= 1 || (consecRedClosed === 2 && dropFromHighPct >= 0.25 && volRatio >= 1.15)) &&
    bearStrength >= 68 &&
    dropFromHighPct >= 0.20 &&
    srSell.passed &&
    !(hasVolumeData && volRatio < 0.85) &&
    (strongBearBody || strongShootingStar) &&
    !(inputs.btcTrend === 'UP' && localRsi < 60);

  // Return ONLY genuinely confirmed strong rebound first
  if (isStrongBull && (!isStrongBear || bullStrength >= bearStrength + 4)) {
    const confirmTag = strongHammer ? 'ذيل رفض سفلي قوي (Hammer)' : 'شمعة شراء حاسمة';
    return {
      signal: 'BUY',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecGreenClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Confirmed Strong Bullish Rebound ${bullStrength}% (+${bounceFromLowPct.toFixed(2)}% off $${swingLow.toFixed(4)}, vol ${volRatio.toFixed(2)}x)`,
      direction: 'BULLISH',
      quality: 'CONFIRMED_STRONG',
      strengthPct: bullStrength,
      isStrongConfirmed: true,
      isFakeoutWarning: false,
      directionLabelAr: 'ارتداد صعودي قوي ومؤكد',
      directionLabelEn: 'Strong Confirmed Bullish Rebound',
      verdictAr: `نعم — ارتداد صعودي حقيقي ومؤكد بنسبة ${bullStrength}% (+${bounceFromLowPct.toFixed(2)}% من القاع $${swingLow.toFixed(4)} عبر ${confirmTag})`,
      verdictEn: `YES — Strong confirmed bullish rebound (${bullStrength}%, +${bounceFromLowPct.toFixed(2)}% off $${swingLow.toFixed(4)})`,
      adviceAr: `يمكن دراسة دخول شراء (LONG) بحذر عند نطاق الدخول مع وقف خسارة أسفل $${swingLow.toFixed(4)} والالتزام بالأهداف المحددة دون ملاحقة السعر إذا ابتعد.`,
      adviceEn: `Consider a disciplined LONG near the entry zone with SL below $${swingLow.toFixed(4)}, taking stepped profits at TP1/TP2 without chasing.`,
    };
  }

  if (isStrongBear && (!isStrongBull || bearStrength >= bullStrength + 4)) {
    const confirmTag = strongShootingStar ? 'ذيل رفض علوي قوي (Shooting Star)' : 'شمعة بيع حاسمة';
    return {
      signal: 'SELL',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecRedClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Confirmed Strong Bearish Rejection ${bearStrength}% (-${dropFromHighPct.toFixed(2)}% off $${swingHigh.toFixed(4)}, vol ${volRatio.toFixed(2)}x)`,
      direction: 'BEARISH',
      quality: 'CONFIRMED_STRONG',
      strengthPct: bearStrength,
      isStrongConfirmed: true,
      isFakeoutWarning: false,
      directionLabelAr: 'ارتداد هبوطي قوي ومؤكد',
      directionLabelEn: 'Strong Confirmed Bearish Rejection',
      verdictAr: `نعم — ارتداد هبوطي (رفض سعري) حقيقي ومؤكد بنسبة ${bearStrength}% (-${dropFromHighPct.toFixed(2)}% من القمة $${swingHigh.toFixed(4)} عبر ${confirmTag})`,
      verdictEn: `YES — Strong confirmed bearish rejection (${bearStrength}%, -${dropFromHighPct.toFixed(2)}% off $${swingHigh.toFixed(4)})`,
      adviceAr: `تجنب الشراء الآن؛ يمكن دراسة بيع/شورت (SHORT) بحذر للعقود الآجلة بوقف خسارة فوق $${swingHigh.toFixed(4)} أو جني أرباح الصفقات الشرائية المفتوحة.`,
      adviceEn: `Avoid buying here; consider a cautious SHORT with SL above $${swingHigh.toFixed(4)} or take profit on open LONG positions.`,
    };
  }

  // Confirmed Trend Breakout / Momentum Continuation (catches market-wide rallies & BTC breakouts cleanly!)
  const priorBarsForBreak = closed.slice(-14);
  const priorBreakHigh = priorBarsForBreak.length >= 4 ? Math.max(...priorBarsForBreak.map((b) => b.high)) : 0;
  const priorBreakLow = priorBarsForBreak.length >= 4 ? Math.min(...priorBarsForBreak.map((b) => b.low)) : 0;
  const ema9Local = calculateEma(closeCloses, 9);
  const ema21Local = calculateEma(closeCloses, Math.min(21, closeCloses.length));
  const bullishTrendStack = Boolean(ema9Local && ema21Local && pCurrent > ema9Local && ema9Local >= ema21Local);
  const bearishTrendStack = Boolean(ema9Local && ema21Local && pCurrent < ema9Local && ema9Local <= ema21Local);
  const brokeSwingHigh = priorBreakHigh > 0 && pCurrent >= priorBreakHigh * 1.0005;
  const brokeSwingLow = priorBreakLow > 0 && pCurrent <= priorBreakLow * 0.9995;

  let bullBreakoutStrength = 0;
  const bullBreakoutCandidate =
    !isLateBuy &&
    (brokeSwingHigh || (bullishTrendStack && currIsGreen)) &&
    (strongBullBody || (currIsGreen && bodyRatio >= 0.35)) &&
    localRsi >= 46 &&
    localRsi <= 72 &&
    !(hasVolumeData && volRatio < 1.05) &&
    inputs.btcTrend !== 'DOWN' &&
    h1Trend !== 'DOWN';

  if (bullBreakoutCandidate) {
    bullBreakoutStrength = 34;
    if (brokeSwingHigh) bullBreakoutStrength += 16;
    if (bullishTrendStack) bullBreakoutStrength += 12;
    if (strongBullBody) bullBreakoutStrength += 10;
    if (hasVolumeData) {
      if (volRatio >= 1.5) bullBreakoutStrength += 16;
      else if (volRatio >= 1.2) bullBreakoutStrength += 12;
      else bullBreakoutStrength += 6;
    } else {
      bullBreakoutStrength += 8;
    }
    if (inputs.btcTrend === 'UP') bullBreakoutStrength += 10;
    if (h1Trend === 'UP') bullBreakoutStrength += 8;
    if (localRsi > 66) bullBreakoutStrength -= 6;
    bullBreakoutStrength = Math.max(50, Math.min(95, Math.round(bullBreakoutStrength)));
  }

  let bearBreakoutStrength = 0;
  const bearBreakoutCandidate =
    !isLateSell &&
    (brokeSwingLow || (bearishTrendStack && currIsRed)) &&
    (strongBearBody || (currIsRed && bodyRatio >= 0.35)) &&
    localRsi <= 54 &&
    localRsi >= 28 &&
    !(hasVolumeData && volRatio < 1.05) &&
    inputs.btcTrend !== 'UP' &&
    h1Trend !== 'UP';

  if (bearBreakoutCandidate) {
    bearBreakoutStrength = 34;
    if (brokeSwingLow) bearBreakoutStrength += 16;
    if (bearishTrendStack) bearBreakoutStrength += 12;
    if (strongBearBody) bearBreakoutStrength += 10;
    if (hasVolumeData) {
      if (volRatio >= 1.5) bearBreakoutStrength += 16;
      else if (volRatio >= 1.2) bearBreakoutStrength += 12;
      else bearBreakoutStrength += 6;
    } else {
      bearBreakoutStrength += 8;
    }
    if (inputs.btcTrend === 'DOWN') bearBreakoutStrength += 10;
    if (h1Trend === 'DOWN') bearBreakoutStrength += 8;
    if (localRsi < 34) bearBreakoutStrength -= 6;
    bearBreakoutStrength = Math.max(50, Math.min(95, Math.round(bearBreakoutStrength)));
  }

  const isStrongBullBreakout = bullBreakoutCandidate && bullBreakoutStrength >= 68 && srBuy.passed;
  const isStrongBearBreakout = bearBreakoutCandidate && bearBreakoutStrength >= 68 && srSell.passed;

  if (isStrongBullBreakout && (!isStrongBearBreakout || bullBreakoutStrength >= bearBreakoutStrength + 4)) {
    const breakTag = brokeSwingHigh ? `اختراق القمة السابقة $${priorBreakHigh.toFixed(4)}` : 'زخم صعودي متسارع فوق EMA9/EMA21';
    return {
      signal: 'BUY',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecGreenClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Confirmed Bullish Breakout ${bullBreakoutStrength}% (${brokeSwingHigh ? 'range breakout' : 'trend continuation'}, vol ${volRatio.toFixed(2)}x, RSI ${localRsi.toFixed(1)})`,
      direction: 'BULLISH',
      quality: 'CONFIRMED_STRONG',
      strengthPct: bullBreakoutStrength,
      isStrongConfirmed: true,
      isFakeoutWarning: false,
      directionLabelAr: 'اختراق صعودي قوي ومؤكد (مع الاتجاه)',
      directionLabelEn: 'Confirmed Bullish Breakout (Trend Continuation)',
      verdictAr: `نعم — فرصة شراء مع الاتجاه بنسبة ${bullBreakoutStrength}% (${breakTag} | فوليوم ${volRatio.toFixed(2)}x | RSI ${localRsi.toFixed(1)})`,
      verdictEn: `YES — Confirmed bullish breakout/momentum (${bullBreakoutStrength}%, vol ${volRatio.toFixed(2)}x, RSI ${localRsi.toFixed(1)})`,
      adviceAr: `الاتجاه العام صاعد والزخم مؤكد؛ يمكن دراسة دخول شراء (LONG) عند أقرب إعادة اختبار لمستوى الاختراق مع وقف خسارة أسفل $${swingLow.toFixed(4)} وتأمين الأرباح تدريجياً عند TP1/TP2.`,
      adviceEn: `Momentum and trend are aligned upward; consider a disciplined LONG on pullback/retest with SL below $${swingLow.toFixed(4)} and stepped exits at TP1/TP2.`,
    };
  }

  if (isStrongBearBreakout && (!isStrongBullBreakout || bearBreakoutStrength >= bullBreakoutStrength + 4)) {
    const breakTag = brokeSwingLow ? `كسر القاع السابق $${priorBreakLow.toFixed(4)}` : 'زخم هبوطي متسارع أسفل EMA9/EMA21';
    return {
      signal: 'SELL',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecRedClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Confirmed Bearish Breakdown ${bearBreakoutStrength}% (${brokeSwingLow ? 'range breakdown' : 'trend continuation'}, vol ${volRatio.toFixed(2)}x, RSI ${localRsi.toFixed(1)})`,
      direction: 'BEARISH',
      quality: 'CONFIRMED_STRONG',
      strengthPct: bearBreakoutStrength,
      isStrongConfirmed: true,
      isFakeoutWarning: false,
      directionLabelAr: 'كسر هبوطي قوي ومؤكد (مع الاتجاه)',
      directionLabelEn: 'Confirmed Bearish Breakdown (Trend Continuation)',
      verdictAr: `نعم — فرصة بيع (SHORT) مع الاتجاه بنسبة ${bearBreakoutStrength}% (${breakTag} | فوليوم ${volRatio.toFixed(2)}x | RSI ${localRsi.toFixed(1)})`,
      verdictEn: `YES — Confirmed bearish breakdown/momentum (${bearBreakoutStrength}%, vol ${volRatio.toFixed(2)}x, RSI ${localRsi.toFixed(1)})`,
      adviceAr: `الزخم الهبوطي مؤكد؛ تجنب الشراء الآن ويمكن دراسة شورت (SHORT) بحذر مع وقف خسارة فوق $${swingHigh.toFixed(4)} وجني الأرباح تدريجياً عند TP1/TP2.`,
      adviceEn: `Bearish momentum is confirmed; avoid buying and consider a cautious SHORT with SL above $${swingHigh.toFixed(4)} and stepped exits at TP1/TP2.`,
    };
  }

  // Flag late extended moves clearly so users do not chase exhausted candles
  if (isLateBuy && !isLateSell) {
    const latePct = Math.min(45, Math.max(15, Math.round(bounceFromLowPct * 20)));
    return {
      ...empty,
      isLateMultiCandle: true,
      lateDirection: 'BUY',
      consecutiveSameDir: consecGreenClosed + (currIsGreen ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      direction: 'BULLISH',
      quality: 'LATE',
      strengthPct: latePct,
      isFakeoutWarning: true,
      directionLabelAr: 'صعود متأخر (فوَّت نقطة الارتداد الأولى)',
      directionLabelEn: 'Late Bullish Extension',
      reason: `Late BUY Move (${consecGreenClosed + 1} candles, +${bounceFromLowPct.toFixed(2)}% off swing low)`,
      verdictAr: `لا تدخل الآن — الحركة الصعودية متأخرة (+${bounceFromLowPct.toFixed(2)}% بعد ${consecGreenClosed + 1} شموع)، احتمال تصحيح أو فخ مرتفع`,
      verdictEn: `DO NOT CHASE — Bullish move is already extended (+${bounceFromLowPct.toFixed(2)}% after ${consecGreenClosed + 1} candles)`,
      adviceAr: 'لا تلاحق السعر من الأعلى؛ انتظر إعادة اختبار دعم قريب أو تصحيح هادئ ثم افحص مرة أخرى.',
      adviceEn: 'Do not chase highs; wait for a healthy pullback/retest before reassessing entry.',
    };
  }

  if (isLateSell && !isLateBuy) {
    const latePct = Math.min(45, Math.max(15, Math.round(dropFromHighPct * 20)));
    return {
      ...empty,
      isLateMultiCandle: true,
      lateDirection: 'SELL',
      consecutiveSameDir: consecRedClosed + (currIsRed ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      direction: 'BEARISH',
      quality: 'LATE',
      strengthPct: latePct,
      isFakeoutWarning: true,
      directionLabelAr: 'هبوط متأخر (ممتد بيعياً)',
      directionLabelEn: 'Late Bearish Extension',
      reason: `Late SELL Move (${consecRedClosed + 1} candles, -${dropFromHighPct.toFixed(2)}% off swing high)`,
      verdictAr: `لا تدخل بيع الآن — الهبوط ممتد (-${dropFromHighPct.toFixed(2)}% بعد ${consecRedClosed + 1} شموع)، خطر ارتداد مفاجئ ضدك`,
      verdictEn: `DO NOT CHASE — Bearish move is already extended (-${dropFromHighPct.toFixed(2)}% after ${consecRedClosed + 1} candles)`,
      adviceAr: 'لا تفتح شورت من القاع؛ انتظر ارتداداً واضحاً لمقاومة أعلى أو تأكيد كسر حقيقي بحجم تداول قوي.',
      adviceEn: 'Do not short into lows; wait for a relief bounce into resistance or confirmed breakdown retest.',
    };
  }

  // Explicitly report weak/unconfirmed fakeout attempts instead of calling them real rebounds
  if (bullCandidate && bullStrength >= bearStrength) {
    const whyAr = bullFailReasonsAr.slice(0, 2).join(' + ') || 'التأكيد الفني غير مكتمل';
    const whyEn = bullFailReasonsEn.slice(0, 2).join(' + ') || 'incomplete technical confirmation';
    return {
      ...empty,
      consecutiveSameDir: consecGreenClosed + (currIsGreen ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      direction: 'BULLISH',
      quality: 'WEAK_FAKEOUT',
      strengthPct: bullStrength,
      isFakeoutWarning: true,
      directionLabelAr: 'محاولة ارتداد صعودي ضعيفة / محتمل كاذبة',
      directionLabelEn: 'Weak / Likely Fake Bullish Bounce',
      reason: `Weak/Fakeout Bullish Bounce ${bullStrength}% (${whyEn})`,
      verdictAr: `تحذير: لا يُعد ارتداداً حقيقياً (ارتداد صعودي ضعيف/كاذب بقوة ${bullStrength}% فقط — ${whyAr})`,
      verdictEn: `WARNING: Not a confirmed rebound (weak/likely fake bullish bounce ${bullStrength}% — ${whyEn})`,
      adviceAr: 'لا تدخل شراء الآن لتجنب الوقوع في ارتداد كاذب؛ انتظر إغلاق شمعة صعود قوية بسيولة أعلى وتماسك الدعم.',
      adviceEn: 'Stay out of LONG entries to avoid a fakeout; wait for a strong closing candle with higher volume holding support.',
    };
  }

  if (bearCandidate && bearStrength > bullStrength) {
    const whyAr = bearFailReasonsAr.slice(0, 2).join(' + ') || 'التأكيد الفني غير مكتمل';
    const whyEn = bearFailReasonsEn.slice(0, 2).join(' + ') || 'incomplete technical confirmation';
    return {
      ...empty,
      consecutiveSameDir: consecRedClosed + (currIsRed ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      direction: 'BEARISH',
      quality: 'WEAK_FAKEOUT',
      strengthPct: bearStrength,
      isFakeoutWarning: true,
      directionLabelAr: 'محاولة ارتداد هبوطي ضعيفة / محتمل كاذبة',
      directionLabelEn: 'Weak / Likely Fake Bearish Rejection',
      reason: `Weak/Fakeout Bearish Rejection ${bearStrength}% (${whyEn})`,
      verdictAr: `تحذير: لا يُعد ارتداداً حقيقياً (رفض هبوطي ضعيف/كاذب بقوة ${bearStrength}% فقط — ${whyAr})`,
      verdictEn: `WARNING: Not a confirmed rebound (weak/likely fake bearish rejection ${bearStrength}% — ${whyEn})`,
      adviceAr: 'لا تدخل بيع (SHORT) الآن لتجنب ضرب الوقف بفخ سعري؛ انتظر إغلاق شمعة هبوط واضحة بسيولة أعلى أسفل المقاومة.',
      adviceEn: 'Stay out of SHORT entries to avoid a fakeout squeeze; wait for a decisive bearish close with strong volume below resistance.',
    };
  }

  return {
    ...empty,
    consecutiveSameDir: Math.max(consecGreenClosed, consecRedClosed),
    bounceFromLowPct,
    dropFromHighPct,
  };
}

export function evaluateSupportResistanceGuard(
  inputs: EngineInputs,
  direction: 'BUY' | 'SELL'
): { passed: boolean; reason: string | null; support: number; resistance: number } {
  const pCurrent = inputs.currentPrice;
  const rawBars =
    inputs.hist15m && inputs.hist15m.length >= 8
      ? inputs.hist15m
      : inputs.hist5m && inputs.hist5m.length >= 8
      ? inputs.hist5m
      : [];

  if (!Number.isFinite(pCurrent) || pCurrent <= 0 || rawBars.length < 8) {
    return { passed: true, reason: null, support: pCurrent * 0.97, resistance: pCurrent * 1.03 };
  }

  const normalized = rawBars
    .map((b, idx) => {
      const close = Number(b.price);
      const prevClose = idx > 0 ? Number(rawBars[idx - 1].price) || close : close;
      const open = b.open && b.open > 0 ? b.open : prevClose;
      const high = b.high && b.high > 0 ? Math.max(b.high, open, close) : Math.max(open, close);
      const low = b.low && b.low > 0 ? Math.min(b.low, open, close) : Math.min(open, close);
      return { open, high, low, close };
    })
    .filter((b) => Number.isFinite(b.close) && b.close > 0);

  if (normalized.length < 8) {
    return { passed: true, reason: null, support: pCurrent * 0.97, resistance: pCurrent * 1.03 };
  }

  // Reference structural window excluding the last 2 active/recent bars so breakdowns are visible
  const refWindow = normalized.slice(Math.max(0, normalized.length - 26), Math.max(4, normalized.length - 2));
  const priorSupport = Math.min(...refWindow.map((b) => b.low));
  const priorResistance = Math.max(...refWindow.map((b) => b.high));
  const prevClosed = normalized[normalized.length - 2];
  const lastClosed = normalized[normalized.length - 1];

  let consecRed = 0;
  for (let i = normalized.length - 1; i >= Math.max(0, normalized.length - 5); i--) {
    if (normalized[i].close <= normalized[i].open) consecRed++;
    else break;
  }
  let consecGreen = 0;
  for (let i = normalized.length - 1; i >= Math.max(0, normalized.length - 5); i--) {
    if (normalized[i].close >= normalized[i].open) consecGreen++;
    else break;
  }

  if (direction === 'BUY') {
    // 1. Price actively breaking below structural support without confirmed reclaim
    if (priorSupport > 0 && pCurrent < priorSupport * 0.9985) {
      return {
        passed: false,
        reason: `Support Breakdown Guard: Price ($${pCurrent.toFixed(4)}) broke below support ($${priorSupport.toFixed(4)})`,
        support: priorSupport,
        resistance: priorResistance,
      };
    }

    // 2. Price sitting right on vulnerable support under sustained selling pressure (falling knife)
    const nearSupport = priorSupport > 0 && pCurrent <= priorSupport * 1.003;
    const stillFalling = pCurrent <= prevClosed.close && lastClosed.close <= prevClosed.close;
    if (nearSupport && consecRed >= 2 && stillFalling) {
      return {
        passed: false,
        reason: `Weak Support Guard: Testing vulnerable support ($${priorSupport.toFixed(4)}) under ${consecRed} bearish candles without bounce confirmation`,
        support: priorSupport,
        resistance: priorResistance,
      };
    }
  } else if (direction === 'SELL') {
    const lastRange = Math.max(0, lastClosed.high - lastClosed.low);
    const lastUpperWickRatio =
      lastRange > 0 ? (lastClosed.high - Math.max(lastClosed.open, lastClosed.close)) / lastRange : 0;
    const isBearishSweepRejection =
      (lastClosed.close < lastClosed.open || lastUpperWickRatio >= 0.45) &&
      pCurrent <= lastClosed.open &&
      pCurrent < lastClosed.high * 0.9975;

    // 1. Price holding a genuine bullish breakout above structural resistance
    if (priorResistance > 0 && pCurrent > priorResistance * 1.0015 && !isBearishSweepRejection) {
      return {
        passed: false,
        reason: `Resistance Breakout Guard: Price ($${pCurrent.toFixed(4)}) broke above resistance ($${priorResistance.toFixed(4)})`,
        support: priorSupport,
        resistance: priorResistance,
      };
    }

    // 2. Price pressing against resistance under consecutive bullish candles without rejection
    const nearResistance = priorResistance > 0 && pCurrent >= priorResistance * 0.997;
    const stillPushing = pCurrent >= prevClosed.close && lastClosed.close >= prevClosed.close;
    if (nearResistance && consecGreen >= 2 && stillPushing && !isBearishSweepRejection) {
      return {
        passed: false,
        reason: `Resistance Pressure Guard: Testing resistance ($${priorResistance.toFixed(4)}) under ${consecGreen} bullish candles without rejection`,
        support: priorSupport,
        resistance: priorResistance,
      };
    }
  }

  return { passed: true, reason: null, support: priorSupport, resistance: priorResistance };
}

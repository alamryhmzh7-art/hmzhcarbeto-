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

export interface FirstCandleReboundResult {
  signal: 'BUY' | 'SELL' | 'NONE';
  isFirstCandle: boolean;
  isLateMultiCandle: boolean;
  lateDirection: 'BUY' | 'SELL' | 'NONE';
  consecutiveSameDir: number;
  bounceFromLowPct: number;
  dropFromHighPct: number;
  reason: string | null;
}

interface NormalizedBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Detects whether the market is currently printing the VERY FIRST bounce/rejection candle
 * after a pullback/rally (for instant early entry) vs already 3+ candles late into a move.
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

  // Update the active/latest bar with the live tick price
  const lastIdx = bars.length - 1;
  const curr: NormalizedBar = {
    ...bars[lastIdx],
    close: pCurrent,
    high: Math.max(bars[lastIdx].high, pCurrent),
    low: Math.min(bars[lastIdx].low, pCurrent),
  };
  const closed = bars.slice(0, lastIdx);
  const prev = closed[closed.length - 1];

  // Count consecutive directional closed candles immediately preceding current bar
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

  // Check if current move is already late (2+ consecutive candles or already moved > 0.75%)
  const currIsGreen = curr.close > curr.open || curr.close > prev.close * 1.0001;
  const currIsRed = curr.close < curr.open || curr.close < prev.close * 0.9999;
  const isLateBuy = consecGreenClosed >= 2 && currIsGreen || bounceFromLowPct > 0.75;
  const isLateSell = consecRedClosed >= 2 && currIsRed || dropFromHighPct > 0.75;

  // Prior pullback / rally context
  const last4Closed = closed.slice(-4);
  const redInLast4 = last4Closed.filter((c) => c.close <= c.open).length;
  const greenInLast4 = last4Closed.filter((c) => c.close >= c.open).length;
  const prevWasRed = prev.close <= prev.open;
  const prevWasGreen = prev.close >= prev.open;

  const { rsi } = deriveMarketMetrics(inputs);
  const closeCloses = bars.map((b) => b.close);
  const localRsi = calculateWilderRsi(closeCloses, 14) ?? rsi;

  const candleRange = curr.high - curr.low;
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const isHammerRebound =
    candleRange > 0 &&
    lowerWick >= candleRange * 0.45 &&
    curr.close >= curr.low + candleRange * 0.60;
  const isShootingStarReject =
    candleRange > 0 &&
    upperWick >= candleRange * 0.45 &&
    curr.close <= curr.high - candleRange * 0.60;

  // FIRST-CANDLE BULLISH BOUNCE:
  // Strict check: must be the very first candle turning up from low (bounce 0.05%..0.75%), NOT late, and not chasing an exhausted move.
  if (
    !isLateBuy &&
    consecGreenClosed <= 1 &&
    (prevWasRed || redInLast4 >= 2 || localRsi <= 48) &&
    bounceFromLowPct >= 0.05 &&
    bounceFromLowPct <= 0.75 &&
    ((curr.close > curr.open && curr.close > prev.close * 1.0001) || isHammerRebound)
  ) {
    return {
      signal: 'BUY',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecGreenClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `First-Candle Bullish Rebound (+${bounceFromLowPct.toFixed(2)}% off $${swingLow.toFixed(4)})`,
    };
  }

  // FIRST-CANDLE BEARISH REJECTION:
  // Prior push (prev candle green or >=2 green in last 4 or overbought RSI >= 55),
  // NOT late (<= 1 closed red candle before live candle, fresh 0.06%..0.90% off swing high),
  // and current candle has turned bearish or printed a clear upper-wick rejection off the high.
  if (
    !isLateSell &&
    consecRedClosed <= 1 &&
    (prevWasGreen || greenInLast4 >= 2 || localRsi >= 55) &&
    dropFromHighPct >= 0.06 &&
    dropFromHighPct <= 0.90 &&
    ((curr.close < curr.open && curr.close < prev.close * 0.9999) || isShootingStarReject)
  ) {
    return {
      signal: 'SELL',
      isFirstCandle: true,
      isLateMultiCandle: false,
      lateDirection: 'NONE',
      consecutiveSameDir: consecRedClosed + 1,
      bounceFromLowPct,
      dropFromHighPct,
      reason: `First-Candle Bearish Rejection (-${dropFromHighPct.toFixed(2)}% off $${swingHigh.toFixed(4)})`,
    };
  }

  if (isLateBuy) {
    return {
      signal: 'NONE',
      isFirstCandle: false,
      isLateMultiCandle: true,
      lateDirection: 'BUY',
      consecutiveSameDir: consecGreenClosed + (currIsGreen ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Late BUY Move (${consecGreenClosed + 1} candles, +${bounceFromLowPct.toFixed(2)}% off swing low)`,
    };
  }

  if (isLateSell) {
    return {
      signal: 'NONE',
      isFirstCandle: false,
      isLateMultiCandle: true,
      lateDirection: 'SELL',
      consecutiveSameDir: consecRedClosed + (currIsRed ? 1 : 0),
      bounceFromLowPct,
      dropFromHighPct,
      reason: `Late SELL Move (${consecRedClosed + 1} candles, -${dropFromHighPct.toFixed(2)}% off swing high)`,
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
    // 1. Price breaking above structural resistance
    if (priorResistance > 0 && pCurrent > priorResistance * 1.0015) {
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
    if (nearResistance && consecGreen >= 2 && stillPushing) {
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

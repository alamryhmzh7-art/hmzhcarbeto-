import { EngineInputs } from './types';
import { deriveMarketMetrics, calculateEma, detectFirstCandleRebound } from './indicators';
import { resolveEffectiveHorizonProfile } from './horizonProfiles';

/**
 * Validates a trade entry using multi-timeframe EMA alignment (1h + 15m)
 * while allowing verified First-Candle Rebounds to enter at Candle #1 before EMAs lag.
 */
export function checkTradeEntry(
  inputs: EngineInputs,
  direction: 'BUY' | 'SELL' | 'NEUTRAL'
): { passed: boolean; reason: string | null; ema200: number } {
  const pCurrent = inputs.currentPrice;
  const horizonProfile = resolveEffectiveHorizonProfile(inputs.horizon || 'SHORT_TERM');
  const antiChaseMultUp = 1 + horizonProfile.filters.antiChaseMaxPct / 100;
  const antiChaseMultDown = 1 - horizonProfile.filters.antiChaseMaxPct / 100;
  const { prices15m: p15m, rsi } = deriveMarketMetrics(inputs);
  const rebound = detectFirstCandleRebound(inputs);
  const isFirstCandleMatch =
    inputs.horizon !== 'LONG_TERM' && rebound.isFirstCandle && rebound.signal === direction;

  if (direction === 'BUY' && inputs.btcTrend === 'DOWN' && !(isFirstCandleMatch && rsi <= 36 && inputs.horizon === 'SHORT_TERM')) {
    return {
      passed: false,
      reason: `BTC Regime Guard (${horizonProfile.id}): Blocking LONG entries while BTC trend is bearish`,
      ema200: pCurrent
    };
  }
  if (direction === 'SELL' && inputs.btcTrend === 'UP' && !(isFirstCandleMatch && rsi >= 64 && inputs.horizon === 'SHORT_TERM')) {
    return {
      passed: false,
      reason: `BTC Regime Guard (${horizonProfile.id}): Blocking SHORT entries while BTC trend is bullish`,
      ema200: pCurrent
    };
  }

  const ema200 = p15m.length >= 200
    ? p15m.slice(-200).reduce((a, b) => a + b, 0) / 200
    : (p15m.length > 0 ? p15m.reduce((a, b) => a + b, 0) / p15m.length : pCurrent);

  const ema9_15m = p15m.length >= 9 ? calculateEma(p15m.slice(-30), 9) : undefined;
  const ema21_15m = p15m.length >= 21 ? calculateEma(p15m.slice(-40), 21) : undefined;

  const p1h = (inputs.hist1h || [])
    .map((h) => h.price)
    .filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
  const ema9_1h = p1h.length >= 12 ? calculateEma(p1h, 9) : undefined;
  const ema21_1h = p1h.length >= 21 ? calculateEma(p1h, 21) : undefined;

  if (direction === 'BUY') {
    if (ema21_15m !== undefined && pCurrent > ema21_15m * antiChaseMultUp) {
      return {
        passed: false,
        reason: `Anti-Chase Guard (${horizonProfile.id}): Price ($${pCurrent.toFixed(4)}) stretched >${horizonProfile.filters.antiChaseMaxPct}% above EMA21 ($${ema21_15m.toFixed(4)})`,
        ema200
      };
    }

    if (!isFirstCandleMatch && ema9_15m !== undefined && pCurrent < ema9_15m * 0.999) {
      return {
        passed: false,
        reason: `Trend Filter (15m): Price ($${pCurrent.toFixed(4)}) still below 15m EMA9 ($${ema9_15m.toFixed(4)})`,
        ema200
      };
    }

    if (!isFirstCandleMatch && ema9_1h !== undefined && ema21_1h !== undefined) {
      const belowBoth1h = pCurrent < ema9_1h * 0.998 && pCurrent < ema21_1h * 0.998;
      const flipped15mBullish =
        ema9_15m !== undefined &&
        ema21_15m !== undefined &&
        pCurrent > ema9_15m * 1.0005 &&
        ema9_15m > ema21_15m;
      if (belowBoth1h && (!flipped15mBullish || inputs.horizon === 'LONG_TERM')) {
        return {
          passed: false,
          reason: `1H Trend Guard (${horizonProfile.id}): Price ($${pCurrent.toFixed(4)}) is below 1H EMA9/EMA21`,
          ema200
        };
      }
    }
  }

  if (direction === 'SELL') {
    if (ema21_15m !== undefined && pCurrent < ema21_15m * antiChaseMultDown) {
      return {
        passed: false,
        reason: `Anti-Chase Guard (${horizonProfile.id}): Price ($${pCurrent.toFixed(4)}) stretched >${horizonProfile.filters.antiChaseMaxPct}% below EMA21 ($${ema21_15m.toFixed(4)})`,
        ema200
      };
    }

    if (!isFirstCandleMatch && ema9_15m !== undefined && pCurrent > ema9_15m * 1.001) {
      return {
        passed: false,
        reason: `Trend Filter (15m): Price ($${pCurrent.toFixed(4)}) still above 15m EMA9 ($${ema9_15m.toFixed(4)})`,
        ema200
      };
    }

    if (!isFirstCandleMatch && ema9_1h !== undefined && ema21_1h !== undefined) {
      const aboveBoth1h = pCurrent > ema9_1h * 1.002 && pCurrent > ema21_1h * 1.002;
      const flipped15mBearish =
        ema9_15m !== undefined &&
        ema21_15m !== undefined &&
        pCurrent < ema9_15m * 0.9995 &&
        ema9_15m < ema21_15m;
      if (aboveBoth1h && !flipped15mBearish) {
        return {
          passed: false,
          reason: `1H Trend Guard: Price ($${pCurrent.toFixed(4)}) is above 1H EMA9/EMA21 without confirmed 15m breakdown`,
          ema200
        };
      }
    }
  }

  return { passed: true, reason: null, ema200 };
}

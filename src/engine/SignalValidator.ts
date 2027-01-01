import { EngineInputs } from './types';
import { checkTradeEntry } from './TradeExecution';
import { deriveMarketMetrics, calculateWilderRsi, detectFirstCandleRebound, evaluateSupportResistanceGuard } from './indicators';
import { resolveEffectiveHorizonProfile } from './horizonProfiles';

export function validateSignal(inputs: EngineInputs, score: number, direction: string): { passed: boolean, reason: string | null } {
  const pCurrent = inputs.currentPrice;
  if (!Number.isFinite(pCurrent) || pCurrent <= 0) {
    return { passed: false, reason: 'Invalid market price' };
  }

  const horizonProfile = resolveEffectiveHorizonProfile(inputs.horizon || 'SHORT_TERM');
  const { rsi, whaleActivity: whaleAct, prices15m: p15m } = deriveMarketMetrics(inputs);
  const rebound = detectFirstCandleRebound(inputs);
  const isFirstCandleMatch =
    inputs.horizon !== 'LONG_TERM' && rebound.isFirstCandle && rebound.signal === direction;

  // 1. Multi-Timeframe Trend Filter (1H + 15M EMA alignment)
  if (direction === 'BUY' || direction === 'SELL') {
    const trendCheck = checkTradeEntry(inputs, direction as 'BUY' | 'SELL');
    if (!trendCheck.passed) {
      return { passed: false, reason: trendCheck.reason };
    }

    // 1.25 Structural Support-Breakdown & Weak-Support Guard
    const srGuard = evaluateSupportResistanceGuard(inputs, direction as 'BUY' | 'SELL');
    if (!srGuard.passed) {
      return { passed: false, reason: srGuard.reason };
    }
  }

  // 1.5 Horizon-aware Volatility Filter
  if (p15m.length >= 20) {
    const last20 = p15m.slice(-20);
    const mean = last20.reduce((a, b) => a + b, 0) / 20;
    const stdDev = Math.sqrt(last20.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / 20);
    const bandwidth = mean > 0 ? ((4 * stdDev) / mean) * 100 : 0;

    if (bandwidth < horizonProfile.filters.minBandwidthPct * 0.85) {
      return { passed: false, reason: `Volatility Filter (${horizonProfile.id}): Market too flat/sideways (Bandwidth ${bandwidth.toFixed(2)}%)` };
    }
  }

  if (inputs.volume24h < 100000) {
    return { passed: false, reason: "Insufficient Liquidity/Volume" };
  }

  // 2. Horizon-specific Conviction Score Threshold
  const minScore = horizonProfile.filters.minScore;
  if (score < minScore) {
    return { passed: false, reason: `Score too low (${score}/100) for ${horizonProfile.id}. Requires >= ${minScore}` };
  }

  // 3. Horizon-specific Momentum & Anti-Overbought / Anti-Oversold RSI Filter
  if (direction === 'BUY') {
    if (rsi > horizonProfile.filters.buyRsiMax) {
      return {
        passed: false,
        reason: `Overbought Guard (${horizonProfile.id}): RSI (${rsi.toFixed(1)}) > ${horizonProfile.filters.buyRsiMax} — BUY blocked`
      };
    }
    const isOversold = rsi <= Math.max(40, horizonProfile.filters.buyRsiMax - 12);
    const isSweetSpot = rsi >= Math.min(47, horizonProfile.filters.buyRsiMin + 12) && rsi <= horizonProfile.filters.buyRsiMax;
    if (!isOversold && !isSweetSpot && !isFirstCandleMatch) {
      return {
        passed: false,
        reason: `Momentum Filter (${horizonProfile.id}): RSI (${rsi.toFixed(1)}) outside safe BUY zone (<= ${horizonProfile.filters.buyRsiMax})`
      };
    }
  } else if (direction === 'SELL') {
    if (rsi < horizonProfile.filters.sellRsiMin) {
      return {
        passed: false,
        reason: `Oversold Guard (${horizonProfile.id}): RSI (${rsi.toFixed(1)}) < ${horizonProfile.filters.sellRsiMin} — SELL blocked`
      };
    }
    const isOverbought = rsi >= Math.min(60, horizonProfile.filters.sellRsiMin + 12);
    const isSweetSpot = rsi >= horizonProfile.filters.sellRsiMin && rsi <= Math.max(53, horizonProfile.filters.sellRsiMax - 12);
    if (!isOverbought && !isSweetSpot && !isFirstCandleMatch) {
      return {
        passed: false,
        reason: `Momentum Filter (${horizonProfile.id}): RSI (${rsi.toFixed(1)}) outside safe SELL zone (>= ${horizonProfile.filters.sellRsiMin})`
      };
    }
  }

  // 4. First-Candle Sniper vs Late Multi-Candle Blocker (5m)
  if (rebound.isLateMultiCandle && rebound.lateDirection === direction) {
    return {
      passed: false,
      reason: `Late Entry Blocked: ${rebound.reason || 'Bounce already ran multiple candles'}`
    };
  }

  const p5m = (inputs.hist5m || [])
    .map((h) => h.price)
    .filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
  if (p5m.length >= 5) {
    const prev5m = p5m[p5m.length - 2];
    const recent5m = p5m.slice(-6);
    const low5m = Math.min(...recent5m);
    const high5m = Math.max(...recent5m);
    const rsi5m = calculateWilderRsi(p5m, 14);

    if (direction === 'BUY') {
      // Avoid chasing only if already jumped > 1.8% from 5m low or 5m RSI is truly heated
      if (low5m > 0 && ((pCurrent - low5m) / low5m) * 100 > 1.8) {
        return {
          passed: false,
          reason: `Late Entry Blocked: Already bounced +${(((pCurrent - low5m) / low5m) * 100).toFixed(2)}% off 5m low`
        };
      }
      if (rsi5m !== undefined && rsi5m > 68) {
        return {
          passed: false,
          reason: `5m Exhaustion Guard: 5m RSI (${rsi5m.toFixed(1)}) already overbought after bounce`
        };
      }
      // Require only the CURRENT candle turning up vs prev5m (not waiting 2-3 candles for prev2_5m & ema9_5m!)
      if (!isFirstCandleMatch && pCurrent <= prev5m) {
        return {
          passed: false,
          reason: `5m First-Candle Trigger: Waiting for current 5m candle to turn above $${prev5m.toFixed(4)}`
        };
      }
    } else if (direction === 'SELL') {
      if (high5m > 0 && ((high5m - pCurrent) / high5m) * 100 > 1.8) {
        return {
          passed: false,
          reason: `Late Entry Blocked: Already dropped -${(((high5m - pCurrent) / high5m) * 100).toFixed(2)}% off 5m high`
        };
      }
      if (rsi5m !== undefined && rsi5m < 32) {
        return {
          passed: false,
          reason: `5m Exhaustion Guard: 5m RSI (${rsi5m.toFixed(1)}) already oversold (< 32)`
        };
      }
      if (!isFirstCandleMatch && pCurrent >= prev5m) {
        return {
          passed: false,
          reason: `5m First-Candle Trigger: Waiting for current 5m candle to turn below $${prev5m.toFixed(4)}`
        };
      }
    }
  }

  // 4.5 15m Stabilization Check (bypassed when Candle #1 5m rebound is confirmed so we don't wait for 15m close)
  if (!isFirstCandleMatch && p15m.length >= 2) {
    const lastIdx = p15m.length - 1;
    const refIdx = Math.abs(p15m[lastIdx] - pCurrent) < pCurrent * 1e-6 ? lastIdx - 1 : lastIdx;
    const prevClosedPrice = p15m[refIdx];

    if (direction === 'BUY' && pCurrent < prevClosedPrice * 0.9985) {
      return {
        passed: false,
        reason: `Candle Filter: Waiting for 15m price stabilization ($${pCurrent.toFixed(4)} < Prev $${prevClosedPrice.toFixed(4)})`
      };
    }
    if (direction === 'SELL' && pCurrent > prevClosedPrice * 1.0015) {
      return {
        passed: false,
        reason: `Candle Filter: Waiting for 15m rejection confirmation ($${pCurrent.toFixed(4)} > Prev $${prevClosedPrice.toFixed(4)})`
      };
    }
  }

  // 5. Whale Radar Filter (block only when whale flow strongly contradicts direction)
  if (direction === 'BUY' && whaleAct < 35) {
    return {
      passed: false,
      reason: `Whale Radar: Strong distribution contradicting BUY (${whaleAct}% < 35%)`
    };
  }
  if (direction === 'SELL' && whaleAct > 65) {
    return {
      passed: false,
      reason: `Whale Radar: Strong accumulation contradicting SELL (${whaleAct}% > 65%)`
    };
  }

  return { passed: true, reason: null };
}

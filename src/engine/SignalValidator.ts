import { EngineInputs } from './types';
import { checkTradeEntry } from './TradeExecution';
import { deriveMarketMetrics, calculateWilderRsi, detectFirstCandleRebound, evaluateSupportResistanceGuard } from './indicators';

export function validateSignal(inputs: EngineInputs, score: number, direction: string): { passed: boolean, reason: string | null } {
  const pCurrent = inputs.currentPrice;
  if (!Number.isFinite(pCurrent) || pCurrent <= 0) {
    return { passed: false, reason: 'Invalid market price' };
  }

  const { rsi, whaleActivity: whaleAct, prices15m: p15m } = deriveMarketMetrics(inputs);
  const rebound = detectFirstCandleRebound(inputs);
  const isFirstCandleMatch = rebound.isFirstCandle && rebound.signal === direction;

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

  // 1.5 Volatility Filter
  if (p15m.length >= 20) {
    const last20 = p15m.slice(-20);
    const mean = last20.reduce((a, b) => a + b, 0) / 20;
    const stdDev = Math.sqrt(last20.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / 20);
    const bandwidth = mean > 0 ? ((4 * stdDev) / mean) * 100 : 0;

    if (bandwidth < 0.35) {
      return { passed: false, reason: `Volatility Filter: Market too flat/sideways (Bandwidth ${bandwidth.toFixed(2)}% < 0.35%)` };
    }
  }

  if (inputs.volume24h < 100000) {
    return { passed: false, reason: "Insufficient Liquidity/Volume" };
  }

  // 2. High-Conviction Score Threshold (>= 80)
  if (score < 80) {
    return { passed: false, reason: `Score too low (${score}/100). Requires high-conviction alignment (>= 80)` };
  }

  // 3. Strict Momentum & Anti-Overbought / Anti-Oversold RSI Filter
  if (direction === 'BUY') {
    // Never buy in overbought conditions even if a 5m micro-bounce fires
    if (rsi > 59) {
      return {
        passed: false,
        reason: `Overbought Guard: 15m RSI (${rsi.toFixed(1)}) is overextended (> 59) — BUY blocked`
      };
    }
    const isOversold = rsi <= 45;
    const isSweetSpot = rsi >= 47 && rsi <= 58;
    if (!isOversold && !isSweetSpot && !isFirstCandleMatch) {
      return {
        passed: false,
        reason: `Momentum Filter: RSI (${rsi.toFixed(1)}) outside safe BUY rebound zone (<= 45 or 47–58)`
      };
    }
  } else if (direction === 'SELL') {
    if (rsi < 41) {
      return {
        passed: false,
        reason: `Oversold Guard: 15m RSI (${rsi.toFixed(1)}) is oversold (< 41) — SELL blocked`
      };
    }
    const isOverbought = rsi >= 55;
    const isSweetSpot = rsi >= 42 && rsi <= 53;
    if (!isOverbought && !isSweetSpot && !isFirstCandleMatch) {
      return {
        passed: false,
        reason: `Momentum Filter: RSI (${rsi.toFixed(1)}) outside safe SELL rejection zone (>= 55 or 42–53)`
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
      // Never chase if already jumped > 1.05% from 5m low or 5m RSI is already heated
      if (low5m > 0 && ((pCurrent - low5m) / low5m) * 100 > 1.05) {
        return {
          passed: false,
          reason: `Late Entry Blocked: Already bounced +${(((pCurrent - low5m) / low5m) * 100).toFixed(2)}% off 5m low`
        };
      }
      if (rsi5m !== undefined && rsi5m > 58) {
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
      if (high5m > 0 && ((high5m - pCurrent) / high5m) * 100 > 1.05) {
        return {
          passed: false,
          reason: `Late Entry Blocked: Already dropped -${(((high5m - pCurrent) / high5m) * 100).toFixed(2)}% off 5m high`
        };
      }
      if (rsi5m !== undefined && rsi5m < 42) {
        return {
          passed: false,
          reason: `5m Exhaustion Guard: 5m RSI (${rsi5m.toFixed(1)}) already oversold (< 42)`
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
  if (direction === 'BUY' && whaleAct < 42) {
    return {
      passed: false,
      reason: `Whale Radar: Strong distribution contradicting BUY (${whaleAct}% < 42%)`
    };
  }
  if (direction === 'SELL' && whaleAct > 58) {
    return {
      passed: false,
      reason: `Whale Radar: Strong accumulation contradicting SELL (${whaleAct}% > 58%)`
    };
  }

  return { passed: true, reason: null };
}

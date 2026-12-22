import { EngineInputs } from './types';
import { deriveMarketMetrics, calculateEma, detectFirstCandleRebound } from './indicators';

export function calculateScore(inputs: EngineInputs): { score: number, reasons: string[], direction: 'BUY' | 'SELL' | 'NEUTRAL', factors: Record<string, number> } {
  let score = 0; // Positive favors BUY, negative favors SELL
  const reasons: string[] = [];
  const factors: Record<string, number> = {};

  const pCurrent = inputs.currentPrice;
  const { rsi: derivedRsi, whaleActivity: derivedWhale, prices15m: p15m } = deriveMarketMetrics(inputs);
  const rebound = detectFirstCandleRebound(inputs);

  // 1. Multi-Timeframe EMA Trend Alignment (1H + 15M) - max 30 points
  let currentTrend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
  const p1h = (inputs.hist1h || [])
    .map((h) => h.price)
    .filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);

  if (p1h.length >= 21) {
    const ema9_1h = calculateEma(p1h, 9)!;
    const ema21_1h = calculateEma(p1h, 21)!;
    if (pCurrent > ema9_1h && ema9_1h > ema21_1h) {
      currentTrend = 'UP';
      score += 20;
      factors['trend'] = 20;
      reasons.push("Strong 1H Bullish Alignment (Price > EMA9 > EMA21)");
    } else if (pCurrent < ema9_1h && ema9_1h < ema21_1h) {
      currentTrend = 'DOWN';
      score -= 20;
      factors['trend'] = -20;
      reasons.push("Strong 1H Bearish Alignment (Price < EMA9 < EMA21)");
    } else if (pCurrent > ema21_1h) {
      currentTrend = 'UP';
      score += 8;
      factors['trend'] = 8;
      reasons.push("1H Above EMA21 Support");
    } else if (pCurrent < ema21_1h) {
      currentTrend = 'DOWN';
      score -= 8;
      factors['trend'] = -8;
      reasons.push("1H Below EMA21 Resistance");
    }
  }

  if (p15m.length >= 21) {
    const ema9_15m = calculateEma(p15m.slice(-30), 9)!;
    const ema21_15m = calculateEma(p15m.slice(-40), 21)!;
    if (pCurrent > ema9_15m && ema9_15m > ema21_15m) {
      if (currentTrend === 'SIDEWAYS') currentTrend = 'UP';
      score += 15;
      factors['trend15m'] = 15;
      reasons.push("15M Bullish Crossover (Price > EMA9 > EMA21)");
    } else if (pCurrent < ema9_15m && ema9_15m < ema21_15m) {
      if (currentTrend === 'SIDEWAYS') currentTrend = 'DOWN';
      score -= 15;
      factors['trend15m'] = -15;
      reasons.push("15M Bearish Crossover (Price < EMA9 < EMA21)");
    } else {
      reasons.push("15M Consolidation (EMA9/21 flat)");
    }
  } else if (inputs.change24h > 1.5) {
    currentTrend = 'UP';
    score += 10;
    factors['trend'] = 10;
    reasons.push("Bullish 24h Momentum");
  } else if (inputs.change24h < -1.5) {
    currentTrend = 'DOWN';
    score -= 10;
    factors['trend'] = -10;
    reasons.push("Bearish 24h Momentum");
  }

  // 1.5 Volatility Analysis (Bollinger Bands)
  if (p15m.length >= 20) {
    const last20 = p15m.slice(-20);
    const mean = last20.reduce((a, b) => a + b, 0) / 20;
    const stdDev = Math.sqrt(last20.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / 20);
    const bandwidth = mean > 0 ? ((4 * stdDev) / mean) * 100 : 0;

    if (bandwidth < 0.6) {
      score += currentTrend === 'UP' ? -10 : (currentTrend === 'DOWN' ? 10 : 0);
      factors['volatility'] = -10;
      reasons.push(`Low Volatility Sideways (Bandwidth: ${bandwidth.toFixed(2)}%)`);
    } else if (bandwidth > 2.0) {
      const volBonus = currentTrend === 'UP' ? 8 : (currentTrend === 'DOWN' ? -8 : 0);
      score += volBonus;
      factors['volatility'] = volBonus;
      reasons.push(`Healthy Volatility (Bandwidth: ${bandwidth.toFixed(2)}%)`);
    }
  }

  // 2. Momentum (RSI) - trend-aligned (never catch falling knives blindly in strong trends)
  const rsi = derivedRsi;
  if (rsi < 40 && currentTrend !== 'DOWN') {
    const rsiScore = Math.min(15, Math.round((40 - rsi) / 2) + 5);
    score += rsiScore;
    factors['rsi'] = rsiScore;
    reasons.push(`Oversold/Discount Zone with Support (RSI: ${rsi.toFixed(1)})`);
  } else if (rsi > 60 && currentTrend !== 'UP') {
    const rsiScore = Math.min(15, Math.round((rsi - 60) / 2) + 5);
    score -= rsiScore;
    factors['rsi'] = -rsiScore;
    reasons.push(`Overbought/Premium Zone facing Resistance (RSI: ${rsi.toFixed(1)})`);
  } else if (rsi >= 50 && rsi <= 64 && currentTrend === 'UP') {
    score += 12;
    factors['rsi'] = 12;
    reasons.push(`Healthy Bullish Momentum (RSI: ${rsi.toFixed(1)})`);
  } else if (rsi <= 50 && rsi >= 36 && currentTrend === 'DOWN') {
    score -= 12;
    factors['rsi'] = -12;
    reasons.push(`Healthy Bearish Momentum (RSI: ${rsi.toFixed(1)})`);
  }

  // 3. Volume Analysis - max 8 points (liquidity filter, not directional edge)
  if (inputs.volume24h > 50000000) {
    const volScore = 8;
    score += currentTrend === 'UP' ? volScore : (currentTrend === 'DOWN' ? -volScore : 0);
    factors['volume'] = volScore;
    reasons.push("High Liquidity supporting trend");
  } else if (inputs.volume24h > 5000000) {
    const volScore = 5;
    score += currentTrend === 'UP' ? volScore : (currentTrend === 'DOWN' ? -volScore : 0);
    factors['volume'] = volScore;
    reasons.push("Moderate Liquidity supporting trend");
  }

  // 4. Order Flow / Whale Activity - max 15 points
  const whaleAct = derivedWhale;
  if (whaleAct >= 60) {
    score += 15;
    factors['whale'] = 15;
    reasons.push("Positive Buying Flow Detected");
  } else if (whaleAct <= 40) {
    score -= 15;
    factors['whale'] = -15;
    reasons.push("Negative Selling Flow Detected");
  }

  // 5. AI Sentiment - max 10 points
  const sentiment = inputs.sentimentScore ?? 50;
  if (sentiment > 60) {
    score += 10;
    factors['sentiment'] = 10;
    reasons.push("Positive AI Sentiment & News");
  } else if (sentiment < 40) {
    score -= 10;
    factors['sentiment'] = -10;
    reasons.push("Negative AI Sentiment & News");
  }

  // 6. First-Candle Bounce Confirmation (boosts WITH trend or neutral; NEVER erases a strong opposing trend)
  if (rebound.signal === 'BUY' && rebound.isFirstCandle) {
    const bonus = currentTrend === 'DOWN' ? 10 : 22;
    score += bonus;
    factors['firstCandleRebound'] = bonus;
    reasons.push(rebound.reason || "First-Candle Bullish Rebound Confirmed");
  } else if (rebound.signal === 'SELL' && rebound.isFirstCandle) {
    const bonus = currentTrend === 'UP' ? 10 : 22;
    score -= bonus;
    factors['firstCandleRebound'] = -bonus;
    reasons.push(rebound.reason || "First-Candle Bearish Rejection Confirmed");
  } else if (rebound.isLateMultiCandle) {
    if (rebound.lateDirection === 'BUY' && score > 0) {
      score -= 30;
      factors['lateEntryPenalty'] = -30;
      reasons.push(rebound.reason || "Late Multi-Candle BUY Penalty");
    } else if (rebound.lateDirection === 'SELL' && score < 0) {
      score += 30;
      factors['lateEntryPenalty'] = 30;
      reasons.push(rebound.reason || "Late Multi-Candle SELL Penalty");
    }
  }

  // Direction resolution (strict neutral zone to prevent random/noisy entries)
  let direction: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
  if (score >= 22) {
    direction = 'BUY';
  } else if (score <= -22) {
    direction = 'SELL';
  }

  const absoluteScore = Math.min(Math.abs(score), 100);
  const normalizedScore = Math.min(Math.round((absoluteScore / 62) * 100), 100);

  return {
    score: normalizedScore,
    direction,
    reasons,
    factors
  };
}

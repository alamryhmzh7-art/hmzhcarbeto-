import { EngineInputs, EngineKlineBar } from './types';
import {
  calculateEma,
  calculateWilderRsi,
  deriveMarketMetrics,
  detectFirstCandleRebound,
  evaluateSupportResistanceGuard,
} from './indicators';
import { evaluateTradeDecision } from './DecisionEngine';
import { TradingHorizon } from './horizonProfiles';

/**
 * Single platform-wide minimum confirmation percentage for ALL automated trade entries
 * (Futures Autopilot, Rebound Radar, Spot Auto-Trader, Smart Trade Advisor, and Telegram alerts).
 */
export const STRICT_MIN_ENTRY_CONFIDENCE = 95;

export interface MacdSummary {
  macd: number;
  signal: number;
  hist: number;
  prevHist: number;
  stateAr: string;
  stateEn: string;
}

export interface BollingerSummary {
  upper: number;
  mid: number;
  lower: number;
  widthPct: number;
  percentB: number;
}

export interface CandlePatternSummary {
  nameAr: string;
  nameEn: string;
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
}

export interface ConfirmedConfluenceResult {
  direction: 'BULLISH' | 'BEARISH';
  side: 'BUY' | 'SELL';
  /** Unified institutional confluence percentage (50–99). EXACT same number shown in Telegram & used for entries. */
  confluencePct: number;
  bullPts: number;
  bearPts: number;
  winningPts: number;
  /** True ONLY when confluence >= 95%, winningPts >= 58, SR guard passes, HTF & BTC align, and rebound is confirmed with zero fakeout warnings. */
  strictlyConfirmed: boolean;
  /** True when the setup meets >= minThreshold AND all anti-fakeout / HTF / SR checks. */
  meetsMinConfidence: (minPct?: number) => boolean;
  ema9?: number;
  ema21?: number;
  ema50?: number;
  ema200?: number;
  emaStructureAr: string;
  emaStructureEn: string;
  htfTrend: 'UP' | 'DOWN' | 'SIDEWAYS';
  htfRsi: number | null;
  rsiVal: number;
  rsiDiv: 'BULLISH' | 'BEARISH' | 'NONE';
  macd: MacdSummary | null;
  bb: BollingerSummary | null;
  atr: number;
  atrPct: number;
  volRatio: number;
  candlePat: CandlePatternSummary;
  support: number;
  resistance: number;
  fib382: number;
  fib500: number;
  fib618: number;
  rebound: ReturnType<typeof detectFirstCandleRebound>;
  decision: ReturnType<typeof evaluateTradeDecision>;
  srBuy: ReturnType<typeof evaluateSupportResistanceGuard>;
  srSell: ReturnType<typeof evaluateSupportResistanceGuard>;
  srActive: ReturnType<typeof evaluateSupportResistanceGuard>;
  verdictAr: string;
  verdictEn: string;
  summaryAr: string;
  summaryEn: string;
  blockReasonsAr: string[];
  blockReasonsEn: string[];
}

export function calcEmaSeries(values: number[], period: number): number[] {
  if (values.length < period || period <= 0) return [];
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out: number[] = [ema];
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function calcMacdFromCloses(closes: number[]): MacdSummary | null {
  if (closes.length < 35) return null;
  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const offset = ema12.length - ema26.length;
  const macdLine: number[] = ema26.map((v, i) => ema12[i + offset] - v);
  if (macdLine.length < 10) return null;
  const signalLine = calcEmaSeries(macdLine, 9);
  if (signalLine.length < 2) return null;
  const lastMacd = macdLine[macdLine.length - 1];
  const lastSig = signalLine[signalLine.length - 1];
  const prevMacd = macdLine[macdLine.length - 2];
  const prevSig = signalLine[signalLine.length - 2];
  const hist = lastMacd - lastSig;
  const prevHist = prevMacd - prevSig;
  let stateAr = hist >= 0 ? 'إيجابي' : 'سلبي';
  let stateEn = hist >= 0 ? 'Positive' : 'Negative';
  if (prevMacd <= prevSig && lastMacd > lastSig) {
    stateAr = 'تقاطع صعودي جديد 🚀';
    stateEn = 'Fresh bullish crossover 🚀';
  } else if (prevMacd >= prevSig && lastMacd < lastSig) {
    stateAr = 'تقاطع هبوطي جديد ⚠️';
    stateEn = 'Fresh bearish crossover ⚠️';
  } else if (hist > 0 && hist > prevHist) {
    stateAr = 'زخم صعودي متسارع 🟢';
    stateEn = 'Rising bullish momentum 🟢';
  } else if (hist > 0 && hist <= prevHist) {
    stateAr = 'زخم صعودي يضعف ↗️';
    stateEn = 'Cooling bullish momentum ↗️';
  } else if (hist < 0 && hist < prevHist) {
    stateAr = 'زخم هبوطي متسارع 🔴';
    stateEn = 'Rising bearish momentum 🔴';
  } else if (hist < 0 && hist >= prevHist) {
    stateAr = 'زخم هبوطي يضعف ↘️';
    stateEn = 'Cooling bearish momentum ↘️';
  }
  return { macd: lastMacd, signal: lastSig, hist, prevHist, stateAr, stateEn };
}

export function calcBollinger(closes: number[], period = 20): BollingerSummary | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const mid = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((sum, v) => sum + (v - mid) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = mid + std * 2;
  const lower = mid - std * 2;
  const last = closes[closes.length - 1];
  const widthPct = mid > 0 ? ((upper - lower) / mid) * 100 : 0;
  const percentB = upper > lower ? ((last - lower) / (upper - lower)) * 100 : 50;
  return { upper, mid, lower, widthPct, percentB };
}

export function detectRsiDivergence(bars: EngineKlineBar[]): 'BULLISH' | 'BEARISH' | 'NONE' {
  if (bars.length < 36) return 'NONE';
  const closes = bars.map((b) => b.price);
  const recent = bars.slice(-14);
  const prev = bars.slice(-28, -14);
  const recentLow = Math.min(...recent.map((b) => b.low ?? b.price));
  const prevLow = Math.min(...prev.map((b) => b.low ?? b.price));
  const recentHigh = Math.max(...recent.map((b) => b.high ?? b.price));
  const prevHigh = Math.max(...prev.map((b) => b.high ?? b.price));
  const rsiNow = calculateWilderRsi(closes, 14);
  const rsiPrev = calculateWilderRsi(closes.slice(0, -14), 14);
  if (rsiNow === undefined || rsiPrev === undefined) return 'NONE';
  if (recentLow < prevLow * 0.998 && rsiNow > rsiPrev + 3 && rsiNow < 48) return 'BULLISH';
  if (recentHigh > prevHigh * 1.002 && rsiNow < rsiPrev - 3 && rsiNow > 52) return 'BEARISH';
  return 'NONE';
}

export function detectClosedCandlePattern(closedBars: EngineKlineBar[]): CandlePatternSummary {
  if (closedBars.length < 3) return { nameAr: 'غير محدد', nameEn: 'Unspecified', bias: 'NEUTRAL' };
  const cur = closedBars[closedBars.length - 1];
  const prev = closedBars[closedBars.length - 2];
  const o = cur.open ?? cur.price;
  const c = cur.price;
  const h = cur.high ?? Math.max(o, c);
  const l = cur.low ?? Math.min(o, c);
  const range = Math.max(1e-12, h - l);
  const body = Math.abs(c - o);
  const upperWick = h - Math.max(o, c);
  const lowerWick = Math.min(o, c) - l;
  const po = prev.open ?? prev.price;
  const pc = prev.price;

  if (pc < po && c > o && c >= po && o <= pc && body > Math.abs(pc - po) * 0.9) {
    return { nameAr: 'ابتلاع شرائي صاعد (Bullish Engulfing)', nameEn: 'Bullish Engulfing', bias: 'BULL' };
  }
  if (pc > po && c < o && c <= po && o >= pc && body > Math.abs(pc - po) * 0.9) {
    return { nameAr: 'ابتلاع بيعي هابط (Bearish Engulfing)', nameEn: 'Bearish Engulfing', bias: 'BEAR' };
  }
  if (lowerWick > Math.max(body * 2, range * 0.55) && upperWick < range * 0.2) {
    return { nameAr: 'مطرقة / ذيل رفض شرائي (Hammer)', nameEn: 'Hammer', bias: 'BULL' };
  }
  if (upperWick > Math.max(body * 2, range * 0.55) && lowerWick < range * 0.2) {
    return { nameAr: 'شهاب / ذيل رفض بيعي (Shooting Star)', nameEn: 'Shooting Star', bias: 'BEAR' };
  }
  if (body <= range * 0.14) {
    return { nameAr: 'دوجي ترقّب وحيرة (Doji)', nameEn: 'Doji', bias: 'NEUTRAL' };
  }
  if (c > o && body / range >= 0.72) {
    return { nameAr: 'شمعة زخم شرائية قوية (Marubozu)', nameEn: 'Bullish Marubozu', bias: 'BULL' };
  }
  if (c < o && body / range >= 0.72) {
    return { nameAr: 'شمعة زخم بيعية قوية (Marubozu)', nameEn: 'Bearish Marubozu', bias: 'BEAR' };
  }
  return c >= o
    ? { nameAr: 'شمعة صاعدة عادية', nameEn: 'Standard Bullish', bias: 'BULL' }
    : { nameAr: 'شمعة هابطة عادية', nameEn: 'Standard Bearish', bias: 'BEAR' };
}

export function computeClosedVolumeRatio(bars: EngineKlineBar[]): number {
  const closed = bars.length >= 10 ? bars.slice(0, -1) : bars;
  const vols = closed.map((b) => b.volume || 0).filter((v) => v > 0);
  if (vols.length < 6) return 1;
  const lastClosedVol = vols[vols.length - 1];
  const avgVol = vols.slice(0, -1).slice(-14).reduce((a, b) => a + b, 0) / Math.min(14, vols.length - 1);
  if (avgVol <= 0) return 1;
  return Number((lastClosedVol / avgVol).toFixed(2));
}

/**
 * Unified Institutional Multi-Factor Confluence Engine.
 * Used identically across Telegram Analysis, Opportunity Radar, Full-Binance Scanner,
 * 24/7 Autopilot, and the Pre-Trade Smart Advisor Gate so entry analysis NEVER diverges from Telegram.
 */
export function evaluateConfirmedConfluence(params: {
  symbol: string;
  primaryBars: EngineKlineBar[];
  htfBars?: EngineKlineBar[];
  livePrice?: number;
  volume24h?: number;
  change24h?: number;
  btcTrend: 'UP' | 'DOWN' | 'SIDEWAYS';
  horizon: TradingHorizon;
  minConfidence?: number;
}): ConfirmedConfluenceResult {
  const minConf = Math.max(STRICT_MIN_ENTRY_CONFIDENCE, Math.min(99, Number(params.minConfidence) || STRICT_MIN_ENTRY_CONFIDENCE));
  const rawBars = params.primaryBars || [];
  const closedBars = rawBars.length >= 18 ? rawBars.slice(0, -1) : rawBars;
  const closes = closedBars.map((b) => b.price).filter((p) => p > 0);
  const lastClosed = closedBars[closedBars.length - 1] || rawBars[rawBars.length - 1] || { price: params.livePrice || 0 };
  const price = (params.livePrice && params.livePrice > 0)
    ? params.livePrice
    : (rawBars[rawBars.length - 1]?.price || lastClosed.price || 0);

  const htfRaw = params.htfBars && params.htfBars.length >= 8 ? params.htfBars : [];

  // Core indicators strictly on CLOSED candles
  const ema9 = closes.length >= 9 ? calculateEma(closes, 9) : undefined;
  const ema21 = closes.length >= 21 ? calculateEma(closes, 21) : undefined;
  const ema50 = closes.length >= 50 ? calculateEma(closes, 50) : undefined;
  const ema200 = closes.length >= 200 ? calculateEma(closes, 200) : undefined;
  const rsiVal = calculateWilderRsi(closes, 14) ?? 50;
  const rsiDiv = detectRsiDivergence(closedBars);
  const macd = calcMacdFromCloses(closes);
  const bb = calcBollinger(closes, 20);
  const volRatio = computeClosedVolumeRatio(rawBars);
  const candlePat = detectClosedCandlePattern(closedBars);

  // ATR(14) on closed candles
  const trList: number[] = [];
  for (let i = 1; i < closedBars.length; i++) {
    const c = closedBars[i];
    const pClose = closedBars[i - 1].price;
    const hi = c.high ?? c.price;
    const lo = c.low ?? c.price;
    trList.push(Math.max(hi - lo, Math.abs(hi - pClose), Math.abs(lo - pClose)));
  }
  const atrPeriod = Math.min(14, trList.length);
  const atr = atrPeriod > 0 ? trList.slice(-atrPeriod).reduce((a, b) => a + b, 0) / atrPeriod : price * 0.015;
  const atrPct = price > 0 ? (atr / price) * 100 : 1.5;

  // Support/Resistance & Fibonacci on closed bars
  const srSlice = closedBars.slice(-40);
  const support = srSlice.length > 0 ? Math.min(...srSlice.map((b) => b.low ?? b.price)) : price * 0.97;
  const resistance = srSlice.length > 0 ? Math.max(...srSlice.map((b) => b.high ?? b.price)) : price * 1.03;
  const fibSlice = closedBars.slice(-60);
  const fibHigh = fibSlice.length > 0 ? Math.max(...fibSlice.map((b) => b.high ?? b.price)) : resistance;
  const fibLow = fibSlice.length > 0 ? Math.min(...fibSlice.map((b) => b.low ?? b.price)) : support;
  const fibRange = Math.max(0, fibHigh - fibLow);
  const fib382 = fibHigh - fibRange * 0.382;
  const fib500 = fibHigh - fibRange * 0.5;
  const fib618 = fibHigh - fibRange * 0.618;

  // Higher-Timeframe closed-candle trend
  let htfTrend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
  let htfRsi: number | null = null;
  if (htfRaw.length >= 25) {
    const htfClosed = htfRaw.slice(0, -1);
    const htfCloses = htfClosed.map((b) => b.price).filter((p) => p > 0);
    const hE9 = calculateEma(htfCloses, 9);
    const hE21 = calculateEma(htfCloses, 21);
    const hLast = htfCloses[htfCloses.length - 1];
    htfRsi = calculateWilderRsi(htfCloses, 14) ?? null;
    if (hE9 !== undefined && hE21 !== undefined && hLast > 0) {
      if (hLast > hE9 && hE9 > hE21) htfTrend = 'UP';
      else if (hLast < hE9 && hE9 < hE21) htfTrend = 'DOWN';
    }
  }

  // Feed exact same bars into DecisionEngine, Rebound Detector & S/R Guard
  const preInputs: EngineInputs = {
    symbol: params.symbol,
    currentPrice: price,
    hist5m: rawBars,
    hist15m: rawBars,
    hist1h: htfRaw.length >= 8 ? htfRaw : rawBars,
    volume24h: params.volume24h ?? 0,
    change24h: params.change24h ?? 0,
    btcTrend: params.btcTrend,
    horizon: params.horizon,
  };
  const derived = deriveMarketMetrics(preInputs);
  const enriched: EngineInputs = {
    ...preInputs,
    rsi: rsiVal,
    whaleActivity: derived.whaleActivity,
    horizon: params.horizon,
  };
  const decision = evaluateTradeDecision(enriched);
  const rebound = detectFirstCandleRebound(enriched);
  const srBuy = evaluateSupportResistanceGuard(enriched, 'BUY');
  const srSell = evaluateSupportResistanceGuard(enriched, 'SELL');

  // Weighted Multi-Factor Institutional Confluence (max ~100 pts)
  let bullPts = 0;
  let bearPts = 0;

  // 1) EMA Structure (max 24 pts)
  if (ema9 !== undefined && ema21 !== undefined) {
    if (lastClosed.price > ema9 && ema9 > ema21) bullPts += 12;
    else if (lastClosed.price < ema9 && ema9 < ema21) bearPts += 12;
  }
  if (ema50 !== undefined) {
    if (lastClosed.price > ema50) bullPts += 6;
    else bearPts += 6;
  }
  if (ema200 !== undefined) {
    if (lastClosed.price > ema200) bullPts += 6;
    else bearPts += 6;
  }

  // 2) Higher-Timeframe Alignment (max 16 pts)
  if (htfTrend === 'UP') bullPts += 16;
  else if (htfTrend === 'DOWN') bearPts += 16;

  // 3) MACD Momentum (max 14 pts)
  if (macd) {
    if (macd.hist > 0) bullPts += macd.hist > macd.prevHist ? 14 : 9;
    else bearPts += macd.hist < macd.prevHist ? 14 : 9;
  }

  // 4) RSI & Divergence (max 18 pts)
  if (rsiVal <= 33) bullPts += 10;
  else if (rsiVal >= 48 && rsiVal <= 64) bullPts += 7;
  else if (rsiVal >= 67) bearPts += 10;
  else if (rsiVal <= 52 && rsiVal >= 36) bearPts += 7;
  if (rsiDiv === 'BULLISH') bullPts += 8;
  if (rsiDiv === 'BEARISH') bearPts += 8;

  // 5) Closed Candlestick Pattern (max 10 pts)
  if (candlePat.bias === 'BULL') bullPts += 10;
  else if (candlePat.bias === 'BEAR') bearPts += 10;

  // 6) Volume & Confirmed Rebound (max 20 pts)
  if (volRatio >= 1.25) {
    if (lastClosed.price >= (lastClosed.open ?? lastClosed.price)) bullPts += 8;
    else bearPts += 8;
  }
  if (rebound.isStrongConfirmed && !rebound.isFakeoutWarning) {
    if (rebound.direction === 'BULLISH') bullPts += 12;
    else if (rebound.direction === 'BEARISH') bearPts += 12;
  }

  // 7) BTC Macro Direction (max 8 pts)
  if (params.btcTrend === 'UP') bullPts += 8;
  else if (params.btcTrend === 'DOWN') bearPts += 8;

  const totalPts = Math.max(1, bullPts + bearPts);
  const bullShare = Math.round((bullPts / totalPts) * 100);
  const netBias = bullPts - bearPts;
  const isLong = netBias >= 0;
  const direction: 'BULLISH' | 'BEARISH' = isLong ? 'BULLISH' : 'BEARISH';
  const side: 'BUY' | 'SELL' = isLong ? 'BUY' : 'SELL';
  const winningPts = isLong ? bullPts : bearPts;
  const confluencePct = Math.max(50, Math.min(99, isLong ? bullShare : 100 - bullShare));
  const srActive = isLong ? srBuy : srSell;

  // Strict anti-fluff verification checks (ZERO bypasses!)
  const blockReasonsAr: string[] = [];
  const blockReasonsEn: string[] = [];

  const MIN_WINNING_RAW_PTS = 58;
  if (winningPts < MIN_WINNING_RAW_PTS) {
    blockReasonsAr.push(`قوة الأدلة الفنية غير كافية (${winningPts}/${MIN_WINNING_RAW_PTS}+ نقطة)`);
    blockReasonsEn.push(`Insufficient raw evidence (${winningPts}/${MIN_WINNING_RAW_PTS}+ pts)`);
  }
  if (confluencePct < minConf) {
    blockReasonsAr.push(`نسبة التوافق ${confluencePct}% أقل من الحد الصارم ${minConf}%`);
    blockReasonsEn.push(`Confluence ${confluencePct}% < strict minimum ${minConf}%`);
  }
  if (!srActive.passed) {
    blockReasonsAr.push(isLong ? 'قريب من مقاومة أو دعم غير متماسك' : 'قريب من دعم قوي أو اختراق صاعد');
    blockReasonsEn.push(isLong ? 'Near resistance or weak support' : 'Near strong support or bullish breakout');
  }
  if (rebound.isFakeoutWarning) {
    blockReasonsAr.push('تحذير إشارة كاذبة / حركة متأخرة');
    blockReasonsEn.push('Fakeout / late extension warning');
  }
  if (!rebound.isStrongConfirmed || rebound.signal !== side) {
    blockReasonsAr.push('بانتظار شمعة ارتداد/انطلاقة مغلقة ومؤكدة بنفس الاتجاه');
    blockReasonsEn.push('Awaiting confirmed rebound/breakout close in same direction');
  }
  if (isLong && rsiVal >= 70) {
    blockReasonsAr.push(`تشبع شرائي مرتفع (RSI ${rsiVal.toFixed(1)})`);
    blockReasonsEn.push(`Overbought RSI (${rsiVal.toFixed(1)})`);
  }
  if (!isLong && rsiVal <= 30) {
    blockReasonsAr.push(`تشبع بيعي منخفض (RSI ${rsiVal.toFixed(1)})`);
    blockReasonsEn.push(`Oversold RSI (${rsiVal.toFixed(1)})`);
  }
  if (isLong && htfTrend === 'DOWN') {
    blockReasonsAr.push('الفريم الأكبر هابط (عكس اتجاه الشراء)');
    blockReasonsEn.push('Higher timeframe is bearish (opposes BUY)');
  }
  if (!isLong && htfTrend === 'UP') {
    blockReasonsAr.push('الفريم الأكبر صاعد (عكس اتجاه البيع)');
    blockReasonsEn.push('Higher timeframe is bullish (opposes SELL)');
  }
  if (isLong && params.btcTrend === 'DOWN' && !(rsiVal <= 33 && rsiDiv === 'BULLISH')) {
    blockReasonsAr.push('اتجاه البيتكوين العام هابط');
    blockReasonsEn.push('BTC macro trend is bearish');
  }
  if (!isLong && params.btcTrend === 'UP' && !(rsiVal >= 67 && rsiDiv === 'BEARISH')) {
    blockReasonsAr.push('اتجاه البيتكوين العام صاعد');
    blockReasonsEn.push('BTC macro trend is bullish');
  }

  const strictlyConfirmed = blockReasonsAr.length === 0;

  // EMA structure label
  let emaStructureAr = 'تذبذب / متقاطع';
  let emaStructureEn = 'Choppy / Crossing';
  if (ema9 && ema21 && ema50 && ema200) {
    if (lastClosed.price > ema9 && ema9 > ema21 && ema21 > ema50 && ema50 > ema200) {
      emaStructureAr = 'صاعد مثالي (EMA9>21>50>200) 🟢';
      emaStructureEn = 'Perfect Bullish Stack (EMA9>21>50>200) 🟢';
    } else if (lastClosed.price < ema9 && ema9 < ema21 && ema21 < ema50 && ema50 < ema200) {
      emaStructureAr = 'هابط مثالي (EMA9<21<50<200) 🔴';
      emaStructureEn = 'Perfect Bearish Stack (EMA9<21<50<200) 🔴';
    } else if (ema9 > ema21 && ema21 > ema50) {
      emaStructureAr = 'صاعد متوسط ↗️';
      emaStructureEn = 'Moderate Bullish ↗️';
    } else if (ema9 < ema21 && ema21 < ema50) {
      emaStructureAr = 'هابط متوسط ↘️';
      emaStructureEn = 'Moderate Bearish ↘️';
    }
  } else if (ema9 && ema21) {
    emaStructureAr = ema9 > ema21 ? 'صاعد قصير المدى ↗️' : 'هابط قصير المدى ↘️';
    emaStructureEn = ema9 > ema21 ? 'Short-term Bullish ↗️' : 'Short-term Bearish ↘️';
  }

  let verdictAr = 'انتظار تأكيد ⏳';
  let verdictEn = 'Awaiting confirmation ⏳';
  if (strictlyConfirmed && isLong) {
    verdictAr = `شراء قوي مؤكد ${confluencePct}% ✅ (مؤهل للدخول الآلي)`;
    verdictEn = `CONFIRMED STRONG BUY ${confluencePct}% ✅ (Auto-entry eligible)`;
  } else if (strictlyConfirmed && !isLong) {
    verdictAr = `بيع قوي مؤكد ${confluencePct}% ⛔ (مؤهل للدخول الآلي)`;
    verdictEn = `CONFIRMED STRONG SELL ${confluencePct}% ⛔ (Auto-entry eligible)`;
  } else if (isLong && confluencePct >= 72 && srActive.passed && rsiVal < 70) {
    verdictAr = `ميل صاعد قوي (${confluencePct}%) — محظور الدخول الآلي (يتطلب ≥${minConf}%) ⏳`;
    verdictEn = `Strong bullish bias (${confluencePct}%) — Auto-entry blocked (<${minConf}%) ⏳`;
  } else if (isLong && confluencePct >= 62 && rsiVal < 72) {
    verdictAr = `ميل صاعد (${confluencePct}%) — انتظار تأكيد أقوى 🟢`;
    verdictEn = `Bullish lean (${confluencePct}%) — awaiting stronger confirmation 🟢`;
  } else if (!isLong && confluencePct >= 72 && srActive.passed && rsiVal > 30) {
    verdictAr = `ميل هابط قوي (${confluencePct}%) — محظور الدخول الآلي (يتطلب ≥${minConf}%) ⏳`;
    verdictEn = `Strong bearish bias (${confluencePct}%) — Auto-entry blocked (<${minConf}%) ⏳`;
  } else if (!isLong && confluencePct >= 62 && rsiVal > 28) {
    verdictAr = `ميل هابط (${confluencePct}%) — انتظار تأكيد أقوى 🔴`;
    verdictEn = `Bearish lean (${confluencePct}%) — awaiting stronger confirmation 🔴`;
  } else {
    verdictAr = 'محايد / تذبذب — انتظر اختراق أو كسر واضح ⏳';
    verdictEn = 'Neutral / choppy — wait for decisive break ⏳';
  }

  const macdTagAr = macd ? macd.stateAr : '—';
  const macdTagEn = macd ? macd.stateEn : '—';
  const htfAr = htfTrend === 'UP' ? 'صاعد' : htfTrend === 'DOWN' ? 'هابط' : 'عرضي';
  const divTagAr = rsiDiv === 'BULLISH' ? ' | دايفرجنس إيجابي' : rsiDiv === 'BEARISH' ? ' | دايفرجنس سلبي' : '';
  const summaryAr = `توافق ${confluencePct}% (صعود ${bullPts} / هبوط ${bearPts}) | HTF: ${htfAr} | MACD: ${macdTagAr} | RSI: ${rsiVal.toFixed(1)}${divTagAr} | شمعة: ${candlePat.nameAr} | Vol: ${volRatio.toFixed(2)}x`;
  const summaryEn = `Confluence ${confluencePct}% (Bull ${bullPts} / Bear ${bearPts}) | HTF: ${htfTrend} | MACD: ${macdTagEn} | RSI: ${rsiVal.toFixed(1)} | Pattern: ${candlePat.nameEn} | Vol: ${volRatio.toFixed(2)}x`;

  return {
    direction,
    side,
    confluencePct,
    bullPts,
    bearPts,
    winningPts,
    strictlyConfirmed,
    meetsMinConfidence: (minPct = STRICT_MIN_ENTRY_CONFIDENCE) => {
      const target = Math.max(STRICT_MIN_ENTRY_CONFIDENCE, Math.min(99, minPct));
      return strictlyConfirmed && confluencePct >= target;
    },
    ema9,
    ema21,
    ema50,
    ema200,
    emaStructureAr,
    emaStructureEn,
    htfTrend,
    htfRsi,
    rsiVal,
    rsiDiv,
    macd,
    bb,
    atr,
    atrPct,
    volRatio,
    candlePat,
    support,
    resistance,
    fib382,
    fib500,
    fib618,
    rebound,
    decision,
    srBuy,
    srSell,
    srActive,
    verdictAr,
    verdictEn,
    summaryAr,
    summaryEn,
    blockReasonsAr,
    blockReasonsEn,
  };
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface MarketPair {
  symbol: string;
  name: string;
  currentPrice: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  baseAsset: string;
  quoteAsset: string;
  rsi?: number;
  sentimentScore?: number;
}

export interface Candlestick {
  time: string;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type OrderType = 'LIMIT' | 'MARKET' | 'STOP_LIMIT';
export type OrderSide = 'BUY' | 'SELL';
export type OrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED';

export interface TradeOrder {
  id: string;
  symbol: string;
  type: OrderType;
  side: OrderSide;
  price: number;
  amount: number;
  total: number;
  leverage: number;
  timestamp: number;
  status: OrderStatus;
  isLive?: boolean;
  takeProfit?: number;
  stopLoss?: number;
  originType?: 'BOT' | 'MANUAL';
  isQuickBuy?: boolean;
  peakPrice?: number;
  isClosedScalped?: boolean;
  aiReasonAr?: string;
  aiReasonEn?: string;
  isFutures?: boolean;
  reduceOnly?: boolean;
  isClosing?: boolean;
  realizedReturnUsdt?: number;
  profit?: number;
  botId?: string;
  advisorTp1?: number;
  advisorTp2?: number;
  advisorTp3?: number;
  advisorTpStep?: 1 | 2 | 3;
  advisorTargetSource?: 'GEMINI_ANALYSIS' | 'SMART_ADVISOR_GATE';
  advisorHorizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  entryTimeframe?: string;
  entryHorizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
}

export interface AdvisorTargetPlan {
  symbol: string;
  cleanSymbol: string;
  direction: 'LONG' | 'SHORT';
  side: 'BUY' | 'SELL';
  horizon: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  horizonLabelAr?: string;
  horizonLabelEn?: string;
  entryMin: number;
  entryMax: number;
  entryMid: number;
  tp1: number;
  tp2: number;
  tp3: number;
  tp1Pct?: number;
  tp2Pct?: number;
  tp3Pct?: number;
  stopLoss: number;
  slPct?: number;
  support?: number;
  resistance?: number;
  confirmationStatus?: 'CONFIRMED' | 'PRELIMINARY';
  source: 'GEMINI_ANALYSIS' | 'SMART_ADVISOR_GATE';
  updatedAt: number;
}

export type AdvisorActionType =
  | 'NAVIGATE'
  | 'TOGGLE_RADAR'
  | 'SET_FULL_BINANCE_SCAN'
  | 'SET_REBOUND_MIN_STRENGTH'
  | 'SET_REBOUND_TIMEFRAME'
  | 'SET_LEVERAGE'
  | 'SET_HORIZON'
  | 'ADD_COIN'
  | 'SCAN_BEST_REBOUND'
  | 'SET_LIVE_MODE'
  | 'OPEN_TRADE';

export interface AdvisorAction {
  id: string;
  type: AdvisorActionType;
  targetTab?: string;
  enabled?: boolean;
  value?: number;
  timeframe?: '1m' | '5m' | '15m' | '30m' | '1h' | '4h';
  horizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  symbol?: string;
  side?: 'BUY' | 'SELL';
  marketType?: 'FUTURES' | 'SPOT';
  leverage?: number;
  needsConfirm: boolean;
  labelAr: string;
  labelEn: string;
}

export interface AdvisorControlSettings {
  isLiveTrading: boolean;
  hasConnectedApi: boolean;
  quickScalpScannerEnabled: boolean;
  fullBinanceReboundScanEnabled: boolean;
  reboundAutoEnterMinStrength: number;
  reboundRadarTimeframe: string;
  manualLeverage: number;
  tradingHorizon: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  futuresUsdt: number;
  activeTradesCount: number;
}

export type BotType = 'GRID' | 'DCA' | 'RSI';
export type BotStatus = 'RUNNING' | 'PAUSED' | 'COMPLETED';

export interface UserPortfolio {
  usdt: number;
  futuresUsdt: number;
  btc: number;
  eth: number;
  [key: string]: number;
}

export interface GridBotConfig {
  lowerPrice: number;
  upperPrice: number;
  gridLines: number;
  investmentAmount: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopLoss?: boolean;
  trailingTakeProfit?: boolean;
  sensitivity?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface DcaBotConfig {
  baseOrderSize: number;
  safetyOrderSize: number;
  priceDeviation: number; // e.g. 1.5%
  maxSafetyOrders: number;
  investmentInterval: '1H' | '4H' | '12H' | '1D' | '1W';
  totalInvestment: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopLoss?: boolean;
  trailingTakeProfit?: boolean;
  sensitivity?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface RsiBotConfig {
  oversoldThreshold: number; // default 30
  overboughtThreshold: number; // default 70
  rsiPeriod: number; // default 14
  tradeAmount: number; // investment per trade
  stopLoss?: number;
  takeProfit?: number;
  trailingStopLoss?: boolean;
  trailingTakeProfit?: boolean;
  sensitivity?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface TradingBot {
  id: string;
  symbol: string;
  type: BotType;
  config: GridBotConfig | DcaBotConfig | RsiBotConfig;
  status: BotStatus;
  createdTime: number;
  accumulatedProfit: number;
  profitPercentage: number;
  arbitrageCount: number; // grids hit
  maxDrawdown?: number; // max drawdown percentage
  isSmartMode?: boolean; // toggle smart AI trading (Gemini)
  reboundFocusEnabled?: boolean; // focus on capturing reversals
  reboundTimeframes?: string[]; // ["15m", "35m", "1h"]
  minTradeAmount?: number; // minimum execution budget per trade (e.g. 0.5 USDT)
  autoRebalance?: boolean; // periodically shift capital allocation to top assets
  useAdvisorTargets?: boolean; // follow Entry/TP1-3/SL drawn by the AI Advisor
  reservedSpotUsdt?: number; // legacy spot reservation if any (0 for futures-backed bots)
}

export interface BacktestResult {
  symbol: string;
  botType: BotType;
  startDate: string;
  endDate: string;
  initialInvestment: number;
  finalPortfolioValue: number;
  netProfitPercent: number;
  maxDrawdown: number;
  winRate: number;
  totalTrades: number;
  buyAndHoldProfitPercent: number; // dynamic buy & hold comparison
  chartData: {
    time: string;
    botValue: number;
    hodlValue: number;
    price: number;
  }[];
}

export type SupportedExchange = 'Binance' | 'Bybit' | 'OKX' | 'KuCoin' | 'Gate.io' | 'Bitget';

export interface ApiConnection {
  exchange: SupportedExchange;
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
  ipWhitelisting: boolean;
  withdrawalDisabled: boolean;
  readOnly: boolean;
  tradingEnabled: boolean;
  isConnected: boolean;
  lastTested: number;
  useTestnet?: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
  vpsServerUrl?: string;
  vpsAccessToken?: string;
  vpsOffloadEnabled?: boolean;
  vpsUpdatedAt?: number;
}

export interface MarketBookEntry {
  price: number;
  amount: number;
  total: number;
  depthPercent: number;
}

export interface OrderBook {
  asks: MarketBookEntry[];
  bids: MarketBookEntry[];
}

export interface ToastNotification {
  id: string;
  botId?: string;
  botType?: BotType; // Make optional to support general market alert types
  symbol: string;
  profit?: number; // Make optional as well
  timestamp: number;
  isMilestone?: boolean;
  milestonePercentage?: number;
  isVolatilityWarning?: boolean;
  isError?: boolean;
  volatilityChange?: number;
  volatilityPriceStart?: number;
  volatilityPriceEnd?: number;
  aiExplanationAr?: string;
  aiExplanationEn?: string;
  horizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  horizonLabelAr?: string;
  horizonLabelEn?: string;
  timeframe?: string;
}

export interface SentimentData {
  score: number;
  classification: string;
  classification_ar: string;
  rationale_en: string;
  rationale_ar: string;
  simulated?: boolean;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  type: 'PRICE' | 'RSI';
  value: number;
  condition: 'ABOVE' | 'BELOW';
  isTriggered: boolean;
  createdAt: number;
}

export interface FuturesPosition {
  id: string;
  symbol: string;
  side: "LONG" | "SHORT";
  leverage: number;
  marginType: "ISOLATED" | "CROSS";
  entryPrice: number;
  currentPrice: number;
  amount: number; // Position contracts/size in crypto coin
  positionSide?: "BOTH" | "LONG" | "SHORT"; // Binance Dual-Side support
  margin: number; // Collateral USDT
  liquidationPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  stopLoss?: number;
  takeProfit?: number;
  // Trailing Stop Fields
  trailingStopEnabled?: boolean;
  isSmartTrailing?: boolean; // New: AI-powered trailing stop
  activationPrice?: number; // New: Price where trailing stop becomes active
  trailingStopOffset?: number; // e.g. 0.05 for $0.05 retrace or %
  // Trailing Take-Profit Fields
  trailingTakeProfitEnabled?: boolean;
  trailingTakeProfitOffset?: number; // e.g. 0.02 for 2%
  peakPrice?: number; // Highest price for Long or Lowest price for Short since entry
  maxPnlPercent?: number; // Track peak profit percentage for smart trailing stops
  timestamp?: number; // Entry timestamp for hold-time logic
  partialTpExecuted?: boolean;
  exitReason?: string;
  isAlgoBot?: boolean;
  isLive?: boolean;
  botId?: string;
  entryTimeframe?: string; // e.g. "5m", "15m", "30m", "1h", "2h", "4h", "6h", "1d", "1w", "1M"
  entryHorizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
}

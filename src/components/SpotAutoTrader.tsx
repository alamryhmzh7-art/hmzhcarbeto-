import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  Clock,
  Pause,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  Zap,
  BarChart2,
  RefreshCw,
} from 'lucide-react';
import { ApiConnection, MarketPair, TradeOrder, UserPortfolio } from '../types';
import { formatOpenDuration, formatTradeDateTime, useNowTick } from '../utils/tradeTime';

export type SpotExecutionMode = 'SMART_AUTO' | 'MANUAL_CONFIG';
export type SpotStrategy = 'DCA' | 'GRID' | 'SCALP';

export interface SpotAutoConfig {
  isActive: boolean;
  executionMode: SpotExecutionMode;
  strategy: SpotStrategy;
  autoSearchPairs: boolean;
  maxConcurrentTrades: number;
  allocationUsdt: string; // empty = auto slice of available Spot USDT
  takeProfitPct: number;
  stopLossPct: number; // positive number representing loss % (e.g. 2.0 => -2.0%)
  trailingEnabled: boolean;
  trailingOffsetPct: number;
  breakevenEnabled: boolean;
  breakevenTriggerPct: number;
  btcFilterEnabled: boolean;
  minScore: number;
  cooldownSec: number;
}

export interface SpotAutoPosition {
  id: string;
  symbol: string;
  baseAsset: string;
  qty: number;
  entryPrice: number;
  investedUsdt: number;
  openedAt: number;
  peakPrice: number;
  takeProfitPct: number;
  stopLossPct: number;
  trailingEnabled: boolean;
  trailingOffsetPct: number;
  trailingActive: boolean;
  breakevenEnabled: boolean;
  breakevenTriggerPct: number;
  breakevenLocked: boolean;
  strategy: SpotStrategy;
  isLive: boolean;
  score: number;
}

interface SpotAutoLog {
  id: string;
  timestamp: number;
  symbol: string;
  type: 'BUY' | 'SELL' | 'SHIELD' | 'WARN' | 'INFO';
  msgAr: string;
  msgEn: string;
}

interface SpotAutoStats {
  totalTrades: number;
  wins: number;
  losses: number;
  realizedPnl: number;
}

interface SpotAutoTraderProps {
  lang: 'ar' | 'en';
  activePair: MarketPair;
  pairs: MarketPair[];
  portfolio: UserPortfolio;
  onSubmitOrder: (order: Omit<TradeOrder, 'id' | 'timestamp' | 'status'>) => Promise<boolean> | boolean | void;
  isLiveTrading: boolean;
  apiConnection?: ApiConnection;
  onTriggerToast?: (toast: any) => void;
  onSelectPair?: (symbol: string, fallbackPrice?: number) => void;
  onActiveChange?: (active: boolean) => void;
  onPositionsCountChange?: (count: number) => void;
}

const CONFIG_KEY = 'almoharif_spot_auto_config_v1';
const POSITIONS_KEY = 'almoharif_spot_auto_positions_v1';
const STATS_KEY = 'almoharif_spot_auto_stats_v1';
const LOGS_KEY = 'almoharif_spot_auto_logs_v1';

const DEFAULT_CONFIG: SpotAutoConfig = {
  isActive: false,
  executionMode: 'SMART_AUTO',
  strategy: 'DCA',
  autoSearchPairs: true,
  maxConcurrentTrades: 3,
  allocationUsdt: '',
  takeProfitPct: 3.5,
  stopLossPct: 2.0,
  trailingEnabled: true,
  trailingOffsetPct: 1.2,
  breakevenEnabled: true,
  breakevenTriggerPct: 1.4,
  btcFilterEnabled: true,
  minScore: 62,
  cooldownSec: 45,
};

const STRATEGY_DEFAULTS: Record<SpotStrategy, { tp: number; sl: number; trail: number; be: number; minScore: number }> = {
  SCALP: { tp: 1.6, sl: 1.0, trail: 0.7, be: 0.8, minScore: 60 },
  DCA: { tp: 3.5, sl: 2.0, trail: 1.2, be: 1.4, minScore: 62 },
  GRID: { tp: 2.4, sl: 1.5, trail: 0.9, be: 1.0, minScore: 58 },
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function formatPriceSmart(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0.00';
  if (val >= 1000) return val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (val >= 1) return val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return val.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

function roundQty(qty: number, price: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (price >= 10000) return parseFloat(qty.toFixed(6));
  if (price >= 100) return parseFloat(qty.toFixed(5));
  if (price >= 1) return parseFloat(qty.toFixed(4));
  return parseFloat(qty.toFixed(2));
}

function scoreSpotCandidate(
  pair: MarketPair,
  strategy: SpotStrategy,
  history: number[],
): { score: number; reasonAr: string; reasonEn: string } {
  const price = Number(pair.currentPrice) || 0;
  if (price <= 0) return { score: 0, reasonAr: '', reasonEn: '' };

  const change24 = Number(pair.change24h) || 0;
  const high24 = Number(pair.high24h) || price;
  const low24 = Number(pair.low24h) || price;
  const range = Math.max(0, high24 - low24);
  const rangePos = range > 0 ? (price - low24) / range : 0.5; // 0 = at 24h low, 1 = at 24h high
  const rsi = typeof pair.rsi === 'number' && Number.isFinite(pair.rsi) ? pair.rsi : 50;
  const sentiment = typeof pair.sentimentScore === 'number' && Number.isFinite(pair.sentimentScore) ? pair.sentimentScore : 50;
  const vol = Number(pair.volume24h) || 0;

  let shortMomPct = 0;
  if (history.length >= 2) {
    const ref = history[Math.max(0, history.length - 6)] || history[0];
    if (ref > 0) shortMomPct = ((price - ref) / ref) * 100;
  }

  let score = 48;
  const notesAr: string[] = [];
  const notesEn: string[] = [];

  if (strategy === 'DCA') {
    if (rangePos <= 0.38) {
      score += 18;
      notesAr.push('قريب من قاع 24 ساعة');
      notesEn.push('near 24h support zone');
    } else if (rangePos <= 0.55) {
      score += 8;
    } else if (rangePos >= 0.88) {
      score -= 14;
    }

    if (rsi <= 38) {
      score += 18;
      notesAr.push(`تشبع بيعي RSI ${rsi.toFixed(0)}`);
      notesEn.push(`oversold RSI ${rsi.toFixed(0)}`);
    } else if (rsi <= 52) {
      score += 8;
    } else if (rsi >= 72) {
      score -= 18;
    }

    if (change24 <= -1.5 && change24 >= -12) {
      score += 10;
      notesAr.push('تراجع مناسب للتراكم');
      notesEn.push('healthy dip for DCA');
    } else if (change24 > 14 || change24 < -18) {
      score -= 15;
    }

    if (shortMomPct >= 0.05) {
      score += 10;
      notesAr.push('بداية ارتداد لحظي');
      notesEn.push('early rebound momentum');
    }
  } else if (strategy === 'GRID') {
    if (rangePos >= 0.15 && rangePos <= 0.45) {
      score += 20;
      notesAr.push('أسفل منتصف النطاق الشبكي');
      notesEn.push('lower band of range');
    } else if (rangePos > 0.78) {
      score -= 12;
    }
    const volPct = price > 0 ? (range / price) * 100 : 0;
    if (volPct >= 2.5 && volPct <= 14) {
      score += 14;
      notesAr.push(`تذبذب شبكي مثالي ${volPct.toFixed(1)}%`);
      notesEn.push(`ideal grid range ${volPct.toFixed(1)}%`);
    }
    if (Math.abs(change24) <= 6) {
      score += 10;
    }
    if (shortMomPct >= 0.02) {
      score += 8;
    }
  } else {
    // SCALP momentum breakout
    if (change24 >= 0.8 && change24 <= 10) {
      score += 14;
      notesAr.push(`زخم صاعد +${change24.toFixed(1)}%`);
      notesEn.push(`bullish trend +${change24.toFixed(1)}%`);
    } else if (change24 < -5 || change24 > 18) {
      score -= 14;
    }
    if (shortMomPct >= 0.08) {
      score += 18;
      notesAr.push(`اندفاع صاعد +${shortMomPct.toFixed(2)}%`);
      notesEn.push(`live push +${shortMomPct.toFixed(2)}%`);
    } else if (shortMomPct < -0.15) {
      score -= 12;
    }
    if (rsi >= 42 && rsi <= 66) {
      score += 12;
    } else if (rsi >= 75) {
      score -= 18;
    }
    if (sentiment >= 55) {
      score += 8;
      notesAr.push('زخم سوقي إيجابي');
      notesEn.push('positive market sentiment');
    }
  }

  // Liquidity bonus
  if (vol >= 50_000_000) score += 6;
  else if (vol >= 10_000_000) score += 3;

  const clamped = Math.max(0, Math.min(98, Math.round(score)));
  const stratLabelAr = strategy === 'DCA' ? 'تراكم ذكي' : strategy === 'GRID' ? 'شبكي فوري' : 'مضاربة سريعة';
  const stratLabelEn = strategy === 'DCA' ? 'Smart DCA' : strategy === 'GRID' ? 'Spot Grid' : 'Scalp';

  return {
    score: clamped,
    reasonAr: `${stratLabelAr}${notesAr.length ? ' — ' + notesAr.join('، ') : ''} (تقييم ${clamped}/100)`,
    reasonEn: `${stratLabelEn}${notesEn.length ? ' — ' + notesEn.join(', ') : ''} (Score ${clamped}/100)`,
  };
}

export default function SpotAutoTrader({
  lang,
  activePair,
  pairs,
  portfolio,
  onSubmitOrder,
  isLiveTrading,
  apiConnection,
  onTriggerToast,
  onSelectPair,
  onActiveChange,
  onPositionsCountChange,
}: SpotAutoTraderProps) {
  const [config, setConfig] = useState<SpotAutoConfig>(() => ({
    ...DEFAULT_CONFIG,
    ...readStorage<Partial<SpotAutoConfig>>(CONFIG_KEY, {}),
  }));
  const [positions, setPositions] = useState<SpotAutoPosition[]>(() => {
    const saved = readStorage<SpotAutoPosition[]>(POSITIONS_KEY, []);
    return Array.isArray(saved) ? saved : [];
  });
  const [stats, setStats] = useState<SpotAutoStats>(() => ({
    totalTrades: 0,
    wins: 0,
    losses: 0,
    realizedPnl: 0,
    ...readStorage<Partial<SpotAutoStats>>(STATS_KEY, {}),
  }));
  const [logs, setLogs] = useState<SpotAutoLog[]>(() => {
    const saved = readStorage<SpotAutoLog[]>(LOGS_KEY, []);
    return Array.isArray(saved) ? saved.slice(0, 25) : [];
  });
  const [isScanning, setIsScanning] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [lastScanText, setLastScanText] = useState<string>('');

  // Persist cleanly in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore quota errors
    }
    onActiveChange?.(config.isActive);
  }, [config, onActiveChange]);

  useEffect(() => {
    try {
      localStorage.setItem(POSITIONS_KEY, JSON.stringify(positions));
    } catch {
      // ignore
    }
    onPositionsCountChange?.(positions.length);
  }, [positions, onPositionsCountChange]);

  useEffect(() => {
    try {
      localStorage.setItem(STATS_KEY, JSON.stringify(stats));
    } catch {
      // ignore
    }
  }, [stats]);

  useEffect(() => {
    try {
      localStorage.setItem(LOGS_KEY, JSON.stringify(logs.slice(0, 25)));
    } catch {
      // ignore
    }
  }, [logs]);

  // Refs for interval safety (prevents stale closures & render loops)
  const configRef = useRef(config);
  configRef.current = config;
  const pairsRef = useRef(pairs);
  pairsRef.current = pairs;
  const activePairRef = useRef(activePair);
  activePairRef.current = activePair;
  const portfolioRef = useRef(portfolio);
  portfolioRef.current = portfolio;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const onSubmitOrderRef = useRef(onSubmitOrder);
  onSubmitOrderRef.current = onSubmitOrder;
  const isLiveRef = useRef(isLiveTrading);
  isLiveRef.current = isLiveTrading;
  const apiConnRef = useRef(apiConnection);
  apiConnRef.current = apiConnection;
  const langRef = useRef(lang);
  langRef.current = lang;
  const onToastRef = useRef(onTriggerToast);
  onToastRef.current = onTriggerToast;

  const busyRef = useRef(false);
  const lastEntryTsRef = useRef<number>(0);
  const cooldownSymbolRef = useRef<Record<string, number>>({});
  const priceHistoryRef = useRef<Record<string, number[]>>({});

  const appendLog = useCallback((entry: Omit<SpotAutoLog, 'id' | 'timestamp'>) => {
    setLogs((prev) => [
      { ...entry, id: `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp: Date.now() },
      ...prev.slice(0, 24),
    ]);
  }, []);

  const getLivePrice = useCallback((symbol: string, fallback: number): number => {
    const p = pairsRef.current.find((item) => item.symbol === symbol);
    const val = Number(p?.currentPrice);
    return Number.isFinite(val) && val > 0 ? val : fallback;
  }, []);

  const executeSellPosition = useCallback(
    async (pos: SpotAutoPosition, reasonAr: string, reasonEn: string, exitTag: 'TP' | 'SL' | 'BE' | 'TRAIL' | 'MANUAL') => {
      const livePrice = getLivePrice(pos.symbol, pos.peakPrice || pos.entryPrice);
      const qtyToSell = roundQty(pos.qty, livePrice);
      if (qtyToSell <= 0 || livePrice <= 0) return false;

      const grossPnl = (livePrice - pos.entryPrice) * qtyToSell;
      const fees = (pos.entryPrice * qtyToSell + livePrice * qtyToSell) * 0.001;
      const netPnl = parseFloat((grossPnl - fees).toFixed(2));
      const pnlPct = pos.investedUsdt > 0 ? parseFloat(((netPnl / pos.investedUsdt) * 100).toFixed(2)) : 0;

      try {
        const res = await onSubmitOrderRef.current({
          symbol: pos.symbol,
          type: 'MARKET',
          side: 'SELL',
          price: livePrice,
          amount: qtyToSell,
          total: parseFloat((livePrice * qtyToSell).toFixed(2)),
          leverage: 1,
          isFutures: false,
          isClosing: true,
          originType: 'BOT',
          profit: netPnl,
          aiReasonAr: reasonAr,
          aiReasonEn: reasonEn,
        });
        if (res === false) {
          appendLog({
            symbol: pos.symbol,
            type: 'WARN',
            msgAr: `تعذر إغلاق صفقة ${pos.symbol} تلقائياً (${reasonAr}).`,
            msgEn: `Could not auto-sell ${pos.symbol} (${reasonEn}).`,
          });
          return false;
        }
      } catch (err: any) {
        appendLog({
          symbol: pos.symbol,
          type: 'WARN',
          msgAr: `❌ فشل بيع ${pos.symbol}: ${err?.message || 'خطأ في التنفيذ'}`,
          msgEn: `❌ Failed to sell ${pos.symbol}: ${err?.message || 'execution error'}`,
        });
        return false;
      }

      // Remove tracked position & record stats
      setPositions((prev) => prev.filter((item) => item.id !== pos.id));
      setStats((prev) => ({
        totalTrades: prev.totalTrades + 1,
        wins: prev.wins + (netPnl > 0 ? 1 : 0),
        losses: prev.losses + (netPnl <= 0 ? 1 : 0),
        realizedPnl: parseFloat((prev.realizedPnl + netPnl).toFixed(2)),
      }));
      cooldownSymbolRef.current[pos.symbol] = Date.now() + 90_000;

      const icon = exitTag === 'TP' ? '🎯' : exitTag === 'TRAIL' ? '🚀' : exitTag === 'BE' ? '🛡️' : exitTag === 'SL' ? '🛑' : '✋';
      appendLog({
        symbol: pos.symbol,
        type: 'SELL',
        msgAr: `${icon} تم بيع ${pos.symbol} @ $${formatPriceSmart(livePrice)} | صافي: ${netPnl >= 0 ? '+' : ''}$${netPnl} (${pnlPct >= 0 ? '+' : ''}${pnlPct}%) — ${reasonAr}`,
        msgEn: `${icon} Sold ${pos.symbol} @ $${formatPriceSmart(livePrice)} | Net: ${netPnl >= 0 ? '+' : ''}$${netPnl} (${pnlPct >= 0 ? '+' : ''}${pnlPct}%) — ${reasonEn}`,
      });

      onToastRef.current?.({
        id: `spot-auto-sell-${Date.now()}`,
        symbol: pos.symbol,
        timestamp: Date.now(),
        isMilestone: netPnl > 0,
        aiExplanationAr: `${icon} [بوت الفوري التلقائي] تم إغلاق ${pos.symbol}\nالسبب: ${reasonAr}\nسعر البيع: $${formatPriceSmart(livePrice)} | النتيجة: ${netPnl >= 0 ? '+' : ''}$${netPnl} (${pnlPct >= 0 ? '+' : ''}${pnlPct}%)`,
        aiExplanationEn: `${icon} [Spot Auto-Trader] Closed ${pos.symbol}\nReason: ${reasonEn}\nSell Price: $${formatPriceSmart(livePrice)} | Net: ${netPnl >= 0 ? '+' : ''}$${netPnl} (${pnlPct >= 0 ? '+' : ''}${pnlPct}%)`,
      });

      return true;
    },
    [appendLog, getLivePrice],
  );

  // Main real-time Spot auto-trading engine loop
  useEffect(() => {
    const tick = async () => {
      const cfg = configRef.current;
      const allPairs = pairsRef.current;

      // Keep short-term price history fresh even when idle so signals are ready immediately on start
      for (const p of allPairs) {
        if (p.currentPrice > 0) {
          const hist = priceHistoryRef.current[p.symbol] || [];
          if (hist.length === 0 || hist[hist.length - 1] !== p.currentPrice) {
            hist.push(p.currentPrice);
            if (hist.length > 20) hist.shift();
            priceHistoryRef.current[p.symbol] = hist;
          }
        }
      }

      if (busyRef.current) return;
      const currentPositions = positionsRef.current.filter((p) => Boolean(p.isLive) === Boolean(isLiveRef.current));

      // Update peak prices & evaluate auto-exit shields on open Spot auto-positions
      if (currentPositions.length > 0 && cfg.isActive) {
        busyRef.current = true;
        try {
          let mutated = false;
          const updatedPositions = positionsRef.current.map((pos) => {
            if (Boolean(pos.isLive) !== Boolean(isLiveRef.current)) return pos;
            const livePrice = getLivePrice(pos.symbol, pos.entryPrice);
            if (livePrice <= 0) return pos;

            let nextPeak = pos.peakPrice > 0 ? pos.peakPrice : pos.entryPrice;
            if (livePrice > nextPeak) {
              nextPeak = livePrice;
              mutated = true;
            }

            const gainPct = pos.entryPrice > 0 ? ((livePrice - pos.entryPrice) / pos.entryPrice) * 100 : 0;
            const peakGainPct = pos.entryPrice > 0 ? ((nextPeak - pos.entryPrice) / pos.entryPrice) * 100 : 0;
            let beLocked = pos.breakevenLocked;
            let trailActive = pos.trailingActive;

            if (pos.breakevenEnabled && !beLocked && gainPct >= pos.breakevenTriggerPct) {
              beLocked = true;
              mutated = true;
              appendLog({
                symbol: pos.symbol,
                type: 'SHIELD',
                msgAr: `🛡️ تم تأمين نقطة الدخول الرابحة (+0.35%) على ${pos.symbol} بعد وصول الربح إلى +${gainPct.toFixed(2)}%`,
                msgEn: `🛡️ Fee-safe breakeven (+0.35%) locked on ${pos.symbol} at +${gainPct.toFixed(2)}%`,
              });
            }

            if (pos.trailingEnabled && !trailActive && peakGainPct >= Math.max(pos.breakevenTriggerPct, pos.takeProfitPct * 0.55)) {
              trailActive = true;
              mutated = true;
              appendLog({
                symbol: pos.symbol,
                type: 'SHIELD',
                msgAr: `🚀 تفعيل الوقف المتحرك على ${pos.symbol} (مسافة ${pos.trailingOffsetPct}%) لحماية الأرباح`,
                msgEn: `🚀 Trailing stop activated on ${pos.symbol} (${pos.trailingOffsetPct}% offset)`,
              });
            }

            return {
              ...pos,
              peakPrice: nextPeak,
              breakevenLocked: beLocked,
              trailingActive: trailActive,
            };
          });

          if (mutated) {
            setPositions(updatedPositions);
          }

          // Check exit triggers one by one
          for (const pos of updatedPositions) {
            if (Boolean(pos.isLive) !== Boolean(isLiveRef.current)) continue;
            const livePrice = getLivePrice(pos.symbol, pos.entryPrice);
            if (livePrice <= 0 || pos.entryPrice <= 0) continue;

            const gainPct = ((livePrice - pos.entryPrice) / pos.entryPrice) * 100;
            const dropFromPeakPct = pos.peakPrice > 0 ? ((pos.peakPrice - livePrice) / pos.peakPrice) * 100 : 0;

            if (gainPct >= pos.takeProfitPct) {
              await executeSellPosition(
                pos,
                `تحقق هدف جني الأرباح (+${pos.takeProfitPct}%)`,
                `Take Profit hit (+${pos.takeProfitPct}%)`,
                'TP',
              );
              break;
            }
            if (pos.trailingActive && dropFromPeakPct >= pos.trailingOffsetPct && gainPct > 0.25) {
              await executeSellPosition(
                pos,
                `تفعيل الوقف المتحرك (تراجع ${dropFromPeakPct.toFixed(2)}% من القمة)`,
                `Trailing stop triggered (-${dropFromPeakPct.toFixed(2)}% from peak)`,
                'TRAIL',
              );
              break;
            }
            if (pos.breakevenLocked && gainPct <= 0.35) {
              await executeSellPosition(
                pos,
                'إغلاق على درع نقطة الدخول الآمن بعد العمولات',
                'Exited at fee-safe breakeven shield',
                'BE',
              );
              break;
            }
            if (gainPct <= -Math.abs(pos.stopLossPct)) {
              await executeSellPosition(
                pos,
                `تفعيل وقف الخسارة لحماية الرصيد (-${Math.abs(pos.stopLossPct)}%)`,
                `Stop Loss triggered (-${Math.abs(pos.stopLossPct)}%)`,
                'SL',
              );
              break;
            }
          }
        } finally {
          busyRef.current = false;
        }
      }

      if (!cfg.isActive || busyRef.current) return;

      // Enforce real API check in Live mode so we never silently fake Live Spot trades
      if (isLiveRef.current) {
        const conn = apiConnRef.current;
        if (!conn?.isConnected || !conn.apiKey || !conn.apiSecret) {
          setLastScanText(
            langRef.current === 'ar'
              ? 'متوقف مؤقتاً: اربط مفاتيح API من تبويب الأمان لتنفيذ صفقات فورية حقيقية'
              : 'Paused: Connect Binance API keys in Security tab for live Spot execution',
          );
          return;
        }
      }

      // Check capacity & cooldown for opening new Spot positions
      const openForMode = positionsRef.current.filter((p) => Boolean(p.isLive) === Boolean(isLiveRef.current));
      if (openForMode.length >= cfg.maxConcurrentTrades) {
        setLastScanText(
          langRef.current === 'ar'
            ? `وصل للحد الأقصى (${openForMode.length}/${cfg.maxConcurrentTrades}) — يراقب الأهداف والدرع الآن`
            : `Max trades reached (${openForMode.length}/${cfg.maxConcurrentTrades}) — monitoring exits`,
        );
        return;
      }

      const elapsedSec = (Date.now() - lastEntryTsRef.current) / 1000;
      if (lastEntryTsRef.current > 0 && elapsedSec < cfg.cooldownSec) {
        setLastScanText(
          langRef.current === 'ar'
            ? `فترة تهدئة قبل الفحص التالي (${Math.ceil(cfg.cooldownSec - elapsedSec)} ث)`
            : `Cooldown before next entry (${Math.ceil(cfg.cooldownSec - elapsedSec)}s)`,
        );
        return;
      }

      // Check free Spot USDT balance (allow down to $1 — Binance Live enforces pair-specific NOTIONAL server-side if higher)
      const freeUsdt = Number(portfolioRef.current?.usdt) || 0;
      const minOrderUsdt = 1;
      if (freeUsdt < minOrderUsdt) {
        setLastScanText(
          langRef.current === 'ar'
            ? `رصيد الفوري المتاح ($${freeUsdt.toFixed(2)}) أقل من الحد الأدنى ($${minOrderUsdt})`
            : `Available Spot USDT ($${freeUsdt.toFixed(2)}) is below minimum ($${minOrderUsdt})`,
        );
        return;
      }

      // Check BTC trend filter
      if (cfg.btcFilterEnabled) {
        const btc = allPairs.find((p) => p.symbol.toUpperCase().startsWith('BTC/'));
        if (btc && Number(btc.change24h) <= -4.5) {
          setLastScanText(
            langRef.current === 'ar'
              ? `فلتر البيتكوين نشط: تم تعليق الشراء مؤقتاً لهبوط BTC (${Number(btc.change24h).toFixed(2)}%)`
              : `BTC filter active: Pausing Spot buys during BTC drop (${Number(btc.change24h).toFixed(2)}%)`,
          );
          return;
        }
      }

      // Score candidate Spot pairs (exclude stablecoin/fiat pairs so we never try to buy USDC with USDT)
      const STABLE_BASES = new Set(['USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'EUR', 'AEUR', 'USTC', 'USD1', 'USDE', 'PYUSD', 'PAX', 'SUSD']);
      const openSymbols = new Set(openForMode.map((p) => p.symbol));
      const pool = cfg.autoSearchPairs && allPairs.length > 0 ? allPairs : [activePairRef.current];
      const candidates = pool
        .filter((p) => {
          if (!p || !p.symbol || Number(p.currentPrice) <= 0) return false;
          const upperSym = p.symbol.toUpperCase();
          if (!upperSym.endsWith('/USDT')) return false;
          const base = upperSym.split('/')[0];
          if (STABLE_BASES.has(base)) return false;
          if (openSymbols.has(p.symbol)) return false;
          const cd = cooldownSymbolRef.current[p.symbol] || 0;
          if (cd > Date.now()) return false;
          return true;
        })
        .map((pair) => {
          const hist = priceHistoryRef.current[pair.symbol] || [];
          const { score, reasonAr, reasonEn } = scoreSpotCandidate(pair, cfg.strategy, hist);
          return { pair, score, reasonAr, reasonEn };
        })
        .sort((a, b) => b.score - a.score);

      const best = candidates[0];
      if (!best) {
        setLastScanText(
          langRef.current === 'ar' ? 'جاري فحص أزواج الفوري المتاحة...' : 'Scanning Spot USDT pairs...',
        );
        return;
      }

      setLastScanText(
        langRef.current === 'ar'
          ? `أفضل فرصة الآن: ${best.pair.symbol} (تقييم ${best.score}/${cfg.minScore})`
          : `Top candidate: ${best.pair.symbol} (score ${best.score}/${cfg.minScore})`,
      );

      if (best.score < cfg.minScore) return;

      // Compute safe Spot allocation (always honor user-specified per-trade amount in BOTH modes)
      const remainingSlots = Math.max(1, cfg.maxConcurrentTrades - openForMode.length);
      const safeUsdt = freeUsdt * 0.996; // reserve fee cushion
      const rawAlloc = String(cfg.allocationUsdt ?? '').trim();
      const hasCustomAlloc = rawAlloc.length > 0;
      const parsedManual = hasCustomAlloc ? Number(rawAlloc) : NaN;

      let desiredUsdt: number;
      if (hasCustomAlloc) {
        if (!Number.isFinite(parsedManual) || parsedManual < minOrderUsdt) {
          setLastScanText(
            langRef.current === 'ar'
              ? `المبلغ المحدد للصفقة (${rawAlloc} USDT) أقل من الحد الأدنى ($${minOrderUsdt})`
              : `Specified trade size (${rawAlloc} USDT) is below minimum ($${minOrderUsdt})`,
          );
          return;
        }
        desiredUsdt = Math.min(parsedManual, safeUsdt);
      } else {
        desiredUsdt = Math.min(safeUsdt / remainingSlots, safeUsdt);
      }

      // Allow exact $1 balance to execute cleanly after the 0.4% fee cushion ($0.996)
      if (desiredUsdt < 0.5) return;

      const entryPrice = Number(best.pair.currentPrice);
      const buyQty = roundQty(desiredUsdt / entryPrice, entryPrice);
      if (buyQty <= 0) return;

      const stratDefaults = STRATEGY_DEFAULTS[cfg.strategy];
      const effTp = cfg.executionMode === 'SMART_AUTO' ? stratDefaults.tp : Math.max(0.3, cfg.takeProfitPct);
      const effSl = cfg.executionMode === 'SMART_AUTO' ? stratDefaults.sl : Math.max(0.3, Math.abs(cfg.stopLossPct));
      const effTrail = cfg.executionMode === 'SMART_AUTO' ? stratDefaults.trail : Math.max(0.2, cfg.trailingOffsetPct);
      const effBe = cfg.executionMode === 'SMART_AUTO' ? stratDefaults.be : Math.max(0.4, cfg.breakevenTriggerPct);

      const tpPrice = parseFloat((entryPrice * (1 + effTp / 100)).toFixed(entryPrice < 1 ? 6 : 4));
      const slPrice = parseFloat((entryPrice * (1 - effSl / 100)).toFixed(entryPrice < 1 ? 6 : 4));

      busyRef.current = true;
      setIsScanning(true);
      try {
        const exactOrderUsdt = parseFloat(desiredUsdt.toFixed(2));
        const res = await onSubmitOrderRef.current({
          symbol: best.pair.symbol,
          type: 'MARKET',
          side: 'BUY',
          price: entryPrice,
          amount: buyQty,
          total: exactOrderUsdt,
          leverage: 1,
          isFutures: false,
          originType: 'BOT',
          takeProfit: tpPrice,
          stopLoss: slPrice,
          aiReasonAr: best.reasonAr,
          aiReasonEn: best.reasonEn,
        });

        if (res === false) {
          cooldownSymbolRef.current[best.pair.symbol] = Date.now() + 60_000;
          appendLog({
            symbol: best.pair.symbol,
            type: 'WARN',
            msgAr: `تم رفض شراء ${best.pair.symbol} من بوابة الحماية أو الرصيد.`,
            msgEn: `Spot auto-buy on ${best.pair.symbol} was blocked by guard or balance.`,
          });
          return;
        }
        lastEntryTsRef.current = Date.now();

        const newPos: SpotAutoPosition = {
          id: `spot-auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: best.pair.symbol,
          baseAsset: best.pair.baseAsset || best.pair.symbol.split('/')[0],
          qty: buyQty,
          entryPrice,
          investedUsdt: parseFloat((buyQty * entryPrice).toFixed(2)),
          openedAt: Date.now(),
          peakPrice: entryPrice,
          takeProfitPct: effTp,
          stopLossPct: effSl,
          trailingEnabled: cfg.trailingEnabled,
          trailingOffsetPct: effTrail,
          trailingActive: false,
          breakevenEnabled: cfg.breakevenEnabled,
          breakevenTriggerPct: effBe,
          breakevenLocked: false,
          strategy: cfg.strategy,
          isLive: Boolean(isLiveRef.current),
          score: best.score,
        };

        setPositions((prev) => [newPos, ...prev]);
        appendLog({
          symbol: best.pair.symbol,
          type: 'BUY',
          msgAr: `⚡ شراء تلقائي ${best.pair.symbol} بقيمة $${newPos.investedUsdt.toFixed(2)} @ $${formatPriceSmart(entryPrice)} | TP +${effTp}% / SL -${effSl}% — ${best.reasonAr}`,
          msgEn: `⚡ Auto-bought ${best.pair.symbol} for $${newPos.investedUsdt.toFixed(2)} @ $${formatPriceSmart(entryPrice)} | TP +${effTp}% / SL -${effSl}% — ${best.reasonEn}`,
        });

        onToastRef.current?.({
          id: `spot-auto-buy-${Date.now()}`,
          symbol: best.pair.symbol,
          timestamp: Date.now(),
          isMilestone: true,
          aiExplanationAr: `⚡ [بوت الفوري التلقائي — ${isLiveRef.current ? 'حقيقي' : 'تجريبي'}]\nتم شراء ${best.pair.symbol} بقيمة $${newPos.investedUsdt.toFixed(2)} @ $${formatPriceSmart(entryPrice)}\nالهدف: +${effTp}% ($${formatPriceSmart(tpPrice)}) | الوقف: -${effSl}% ($${formatPriceSmart(slPrice)})`,
          aiExplanationEn: `⚡ [Spot Auto-Trader — ${isLiveRef.current ? 'Live' : 'Demo'}]\nBought ${best.pair.symbol} for $${newPos.investedUsdt.toFixed(2)} @ $${formatPriceSmart(entryPrice)}\nTP: +${effTp}% ($${formatPriceSmart(tpPrice)}) | SL: -${effSl}% ($${formatPriceSmart(slPrice)})`,
        });
      } catch (err: any) {
        cooldownSymbolRef.current[best.pair.symbol] = Date.now() + 90_000;
        const rawErr = String(err?.message || '');
        const isNotionalErr = /NOTIONAL/i.test(rawErr);
        appendLog({
          symbol: best.pair.symbol,
          type: 'WARN',
          msgAr: isNotionalErr
            ? `🛡️ منصة بينانس رفضت حجم الصفقة ($${desiredUsdt.toFixed(2)}) لأن الحد الأدنى لهذا الزوج أعلى في التداول الحقيقي.`
            : `🛡️ لم تُنفَّذ صفقة ${best.pair.symbol}: ${rawErr || 'رفض من المستشار الذكي أو بينانس'}`,
          msgEn: isNotionalErr
            ? `🛡️ Binance rejected order size ($${desiredUsdt.toFixed(2)}) — this pair requires a higher live MIN_NOTIONAL.`
            : `🛡️ Skipped ${best.pair.symbol}: ${rawErr || 'Rejected by Advisor or exchange'}`,
        });
      } finally {
        busyRef.current = false;
        setIsScanning(false);
      }
    };

    const id = window.setInterval(tick, 8000);
    // Run a lightweight initial tick when toggled on
    if (config.isActive) {
      window.setTimeout(tick, 1200);
    }
    return () => window.clearInterval(id);
  }, [config.isActive, appendLog, executeSellPosition, getLivePrice]);

  const visiblePositions = useMemo(
    () => positions.filter((p) => Boolean(p.isLive) === Boolean(isLiveTrading)),
    [positions, isLiveTrading],
  );
  const nowMs = useNowTick(1000, visiblePositions.length > 0);

  const floatingPnl = useMemo(() => {
    return visiblePositions.reduce((sum, pos) => {
      const live = pairs.find((p) => p.symbol === pos.symbol)?.currentPrice || pos.entryPrice;
      const gross = (live - pos.entryPrice) * pos.qty;
      const fees = (pos.entryPrice * pos.qty + live * pos.qty) * 0.001;
      return sum + (gross - fees);
    }, 0);
  }, [visiblePositions, pairs]);

  const totalInvested = useMemo(
    () => visiblePositions.reduce((s, p) => s + p.investedUsdt, 0),
    [visiblePositions],
  );

  const winRate = stats.totalTrades > 0 ? Math.round((stats.wins / stats.totalTrades) * 100) : 0;
  const freeSpotUsdt = Number(portfolio?.usdt) || 0;
  const missingLiveKeys = isLiveTrading && (!apiConnection?.isConnected || !apiConnection.apiKey || !apiConnection.apiSecret);

  const handleToggleActive = () => {
    if (!config.isActive && missingLiveKeys) {
      onTriggerToast?.({
        id: `spot-auto-nokey-${Date.now()}`,
        symbol: 'SPOT_AUTO',
        timestamp: Date.now(),
        isError: true,
        aiExplanationAr: '⚠️ أنت في وضع التداول الحقيقي بدون مفاتيح API متصلة. اربط مفاتيح بينانس أولاً من تبويب أمان الـ API أو بدّل إلى الوضع التجريبي.',
        aiExplanationEn: '⚠️ Live mode is active without connected Binance API keys. Connect API keys in Security tab or switch to Demo mode.',
      });
      return;
    }
    const next = !config.isActive;
    setConfig((prev) => ({ ...prev, isActive: next }));
    appendLog({
      symbol: activePair.symbol,
      type: 'INFO',
      msgAr: next
        ? `🟢 تم تشغيل بوت التداول الفوري التلقائي (${config.executionMode === 'SMART_AUTO' ? 'تلقائي ذكي' : 'إعداد يدوي'} — ${isLiveTrading ? 'حقيقي' : 'تجريبي'}).`
        : '⏸️ تم إيقاف بوت التداول الفوري التلقائي يدوياً.',
      msgEn: next
        ? `🟢 Spot Auto-Trader STARTED (${config.executionMode} — ${isLiveTrading ? 'LIVE' : 'DEMO'}).`
        : '⏸️ Spot Auto-Trader PAUSED manually.',
    });
  };

  const applyStrategy = (strat: SpotStrategy) => {
    const d = STRATEGY_DEFAULTS[strat];
    setConfig((prev) => ({
      ...prev,
      strategy: strat,
      takeProfitPct: d.tp,
      stopLossPct: d.sl,
      trailingOffsetPct: d.trail,
      breakevenTriggerPct: d.be,
      minScore: d.minScore,
    }));
  };

  const handleManualClose = async (pos: SpotAutoPosition) => {
    setClosingId(pos.id);
    try {
      await executeSellPosition(pos, 'بيع يدوي فوري من لوحة البوت', 'Manual close from Spot Auto panel', 'MANUAL');
    } finally {
      setClosingId(null);
    }
  };

  const handleCloseAll = async () => {
    if (visiblePositions.length === 0) return;
    setClosingId('ALL');
    try {
      for (const pos of [...visiblePositions]) {
        await executeSellPosition(pos, 'إغلاق جماعي لكل صفقات البوت الفوري', 'Bulk close all Spot auto positions', 'MANUAL');
      }
    } finally {
      setClosingId(null);
    }
  };

  const effectiveStratDefaults = STRATEGY_DEFAULTS[config.strategy];
  const displayedTp = config.executionMode === 'SMART_AUTO' ? effectiveStratDefaults.tp : config.takeProfitPct;
  const displayedSl = config.executionMode === 'SMART_AUTO' ? effectiveStratDefaults.sl : config.stopLossPct;
  const trimmedAllocUsdt = String(config.allocationUsdt ?? '').trim();
  const parsedAllocUsdt = trimmedAllocUsdt.length > 0 ? Number(trimmedAllocUsdt) : NaN;
  const activeMinOrderUsdt = 1;
  const hasValidCustomAlloc = Number.isFinite(parsedAllocUsdt) && parsedAllocUsdt >= activeMinOrderUsdt;
  const hasInvalidCustomAlloc = trimmedAllocUsdt.length > 0 && !hasValidCustomAlloc;

  return (
    <div className="space-y-4" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Hero Banner & Status Toggle (matching Futures Algo visual style) */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xl space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500/20 to-indigo-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Bot className={`w-6 h-6 text-emerald-400 ${config.isActive ? 'animate-pulse' : ''}`} />
            </div>
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <h3 className="text-base font-black text-white">
                  {lang === 'ar' ? 'مركز التداول الفوري التلقائي ⚡' : 'Spot Auto-Trading Engine ⚡'}
                </h3>
                <span
                  className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                    isLiveTrading
                      ? 'bg-emerald-950/70 text-emerald-400 border-emerald-500/40'
                      : 'bg-amber-950/70 text-amber-400 border-amber-500/40'
                  }`}
                >
                  {isLiveTrading ? (lang === 'ar' ? 'حقيقي Live' : 'LIVE') : lang === 'ar' ? 'تجريبي Demo' : 'DEMO'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {lang === 'ar'
                  ? 'يشتري عملات الفوري عند الفرص المؤكدة فقط (بدون رافعة أو تصفية) ويدير جني الأرباح ووقف الخسارة وتأمين نقطة الدخول تلقائياً.'
                  : 'Buys Spot assets on confirmed setups (zero leverage or liquidation risk) with automated TP, SL, fee-safe breakeven, and trailing stops.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <div className="text-[9px] text-slate-500 font-bold">
                  {lang === 'ar' ? 'رصيد الفوري المتاح' : 'Free Spot USDT'}
                </div>
                <div className="text-xs font-black font-mono text-white" dir="ltr">
                  ${freeSpotUsdt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleActive}
              className={`px-4 py-2.5 rounded-xl text-xs font-black border flex items-center gap-2 transition-all cursor-pointer ${
                config.isActive
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/25 shadow-lg shadow-emerald-500/10'
                  : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-emerald-500/50 hover:text-white'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  config.isActive ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'
                }`}
              />
              <span>
                {config.isActive
                  ? lang === 'ar'
                    ? 'نشط الآن — انقر للإيقاف'
                    : 'ONLINE — TAP TO STOP'
                  : lang === 'ar'
                    ? 'موقوف — انقر للتشغيل'
                    : 'STANDBY — TAP TO START'}
              </span>
            </button>
          </div>
        </div>

        {/* Missing Live Keys Warning */}
        {missingLiveKeys && (
          <div className="bg-rose-950/30 border border-rose-500/40 rounded-lg p-3 flex items-center gap-2.5 text-xs text-rose-300">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'وضع التداول الحقيقي مفعّل بدون مفاتيح API متصلة. اربط حساب بينانس من تبويب الأمان ليبدأ البوت بالشراء والبيع الفوري الحقيقي.'
                : 'Live trading is enabled without connected API keys. Link your Binance API in Security tab to enable live Spot auto-trading.'}
            </span>
          </div>
        )}

        {/* Execution Mode Switcher: Smart Auto vs Manual Config */}
        <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-300">
              {lang === 'ar' ? 'وضعية تشغيل بوت التداول الفوري' : 'Spot Auto Execution Mode'}
            </span>
            <div className="flex bg-slate-900 p-1 rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, executionMode: 'SMART_AUTO' }))}
                className={`px-3 py-1.5 text-xs font-black rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                  config.executionMode === 'SMART_AUTO'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'تلقائي ذكي ⚡' : 'Smart Autopilot ⚡'}</span>
              </button>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, executionMode: 'MANUAL_CONFIG' }))}
                className={`px-3 py-1.5 text-xs font-black rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                  config.executionMode === 'MANUAL_CONFIG'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'إعداد يدوي 🎯' : 'Manual Config 🎯'}</span>
              </button>
            </div>
          </div>

          {config.executionMode === 'SMART_AUTO' ? (
            <div className="bg-indigo-950/20 rounded-lg p-3 border border-indigo-900/30 text-xs text-indigo-200 space-y-1.5">
              <p className="font-bold flex items-center gap-1.5 text-indigo-300">
                <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                <span>{lang === 'ar' ? 'نظام القيادة الذكية للفوري مفعّل' : 'Spot Smart Autopilot Enabled'}</span>
              </p>
              <ul className="list-disc list-inside space-y-1 text-[11px] text-slate-400 leading-relaxed">
                <li>
                  {hasValidCustomAlloc
                    ? lang === 'ar'
                      ? `يتداول بالمبلغ المحدد لكل صفقة ($${parsedAllocUsdt.toFixed(2)} USDT) بحد أقصى ${config.maxConcurrentTrades} صفقات بدون أي رافعة أو خطر تصفية.`
                      : `Trades your exact specified amount ($${parsedAllocUsdt.toFixed(2)} USDT per trade) across up to ${config.maxConcurrentTrades} positions with zero leverage or liquidation risk.`
                    : lang === 'ar'
                      ? `يقسّم رصيد الفوري المتاح بأمان على ${config.maxConcurrentTrades} صفقات كحد أقصى بدون أي رافعة أو خطر تصفية.`
                      : `Safely splits free Spot USDT across up to ${config.maxConcurrentTrades} positions with zero leverage or liquidation risk.`}
                </li>
                <li>
                  {lang === 'ar'
                    ? `الأهداف الذكية الحالية: جني ربح +${displayedTp}% | وقف خسارة -${displayedSl}% | درع نقطة الدخول الآمنة عند +${effectiveStratDefaults.be}% | وقف متحرك ${effectiveStratDefaults.trail}%.`
                    : `Active smart targets: TP +${displayedTp}% | SL -${displayedSl}% | Fee-safe breakeven +${effectiveStratDefaults.be}% | Trailing ${effectiveStratDefaults.trail}%.`}
                </li>
                <li>
                  {lang === 'ar'
                    ? 'يفحص اتجاه البيتكوين والمستشار الذكي قبل كل عملية شراء لحماية رأس مالك.'
                    : 'Checks BTC trend filter and Smart Advisor before every buy to protect capital.'}
                </li>
              </ul>
            </div>
          ) : (
            <p className="text-[11px] text-emerald-300/90 bg-emerald-950/15 border border-emerald-900/30 rounded-lg p-2.5">
              {lang === 'ar'
                ? 'تتحكم يدوياً بحجم الشراء لكل صفقة، نسبة جني الأرباح ووقف الخسارة، حساسية الدخول، ومسافة الوقف المتحرك أدناه.'
                : 'You have full manual control over per-trade allocation, TP/SL percentages, entry sensitivity, and trailing offset below.'}
            </p>
          )}
        </div>

        {/* Core Strategy & Smart Multi-Coin Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Strategy Selector */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3">
            <label className="text-xs font-bold text-slate-300 block">
              {lang === 'ar' ? 'استراتيجية التداول الفوري' : 'Spot Bot Strategy'}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'DCA', ar: 'تراكم ذكي', en: 'Smart DCA', subAr: 'صيد القيعان', subEn: 'Buy Dips' },
                { id: 'GRID', ar: 'شبكي فوري', en: 'Spot Grid', subAr: 'تذبذب النطاق', subEn: 'Range Swing' },
                { id: 'SCALP', ar: 'مضاربة سريعة', en: 'Quick Scalp', subAr: 'زخم لحظي', subEn: 'Momentum' },
              ] as const).map((item) => {
                const active = config.strategy === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => applyStrategy(item.id)}
                    className={`p-2.5 rounded-lg border text-center transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 shadow-sm'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-black">{lang === 'ar' ? item.ar : item.en}</div>
                    <div className="text-[10px] opacity-75 mt-0.5">{lang === 'ar' ? item.subAr : item.subEn}</div>
                  </button>
                );
              })}
            </div>

            {/* Auto Search + BTC Filter */}
            <div className="space-y-2 pt-1">
              <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="text-[11px] font-black text-slate-200 block">
                    {lang === 'ar' ? 'بحث آلي ذكي عن أفضل عملات الفوري' : 'Auto AI Spot Coin Search'}
                  </span>
                  <span className="text-[10px] text-slate-400 block">
                    {lang === 'ar' ? 'يمسح جميع أزواج USDT بدلاً من العملة المفتوحة فقط' : 'Scans all Spot USDT pairs instead of only the active pair'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoSearchPairs}
                  onChange={(e) => setConfig((prev) => ({ ...prev, autoSearchPairs: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="text-[11px] font-black text-slate-200 block">
                    {lang === 'ar' ? 'فلتر أمان البيتكوين (BTC)' : 'BTC Crash Guard Filter'}
                  </span>
                  <span className="text-[10px] text-slate-400 block">
                    {lang === 'ar' ? 'يعلّق الشراء مؤقتاً إذا هبط البيتكوين أكثر من 4.5%' : 'Pauses new Spot buys if BTC drops more than 4.5%'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.btcFilterEnabled}
                  onChange={(e) => setConfig((prev) => ({ ...prev, btcFilterEnabled: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
                />
              </label>
            </div>
          </div>

          {/* Risk, Targets & Allocation */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-300">
                {lang === 'ar' ? 'الحد الأقصى لصفقات الفوري المتزامنة' : 'Max Concurrent Spot Trades'}
              </span>
              <span className="font-mono font-black text-emerald-400 bg-emerald-950/60 border border-emerald-800/50 px-2.5 py-0.5 rounded">
                {config.maxConcurrentTrades}
              </span>
            </div>
            <input
              type="range"
              min="1"
              max="5"
              step="1"
              value={config.maxConcurrentTrades}
              onChange={(e) => setConfig((prev) => ({ ...prev, maxConcurrentTrades: parseInt(e.target.value, 10) || 3 }))}
              className="w-full accent-emerald-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
            />

            {/* Per-Trade Spot Allocation — always editable in BOTH Smart Auto and Manual modes */}
            <div className="pt-1">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-bold text-slate-200">
                  {lang === 'ar' ? 'حجم الصفقة المحدد (USDT)' : 'Exact Trade Size (USDT)'}
                </label>
                <span className={`text-[10px] font-mono ${hasInvalidCustomAlloc ? 'text-rose-400' : hasValidCustomAlloc ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {hasInvalidCustomAlloc
                    ? lang === 'ar'
                      ? `الحد الأدنى $${activeMinOrderUsdt}`
                      : `Min $${activeMinOrderUsdt}`
                    : hasValidCustomAlloc
                      ? lang === 'ar'
                        ? `مفعّل: $${parsedAllocUsdt.toFixed(2)} / صفقة`
                        : `Active: $${parsedAllocUsdt.toFixed(2)} / trade`
                      : lang === 'ar'
                        ? 'فارغ = تقسيم تلقائي'
                        : 'Blank = auto split'}
                </span>
              </div>
              <input
                type="number"
                step="0.5"
                min={activeMinOrderUsdt}
                placeholder={lang === 'ar' ? `أدخل المبلغ بالـ USDT (حتى لو 1 دولار) — فارغ للتلقائي` : `Enter USDT amount (even $1) — blank for auto`}
                value={config.allocationUsdt}
                onChange={(e) => setConfig((prev) => ({ ...prev, allocationUsdt: e.target.value }))}
                className={`w-full bg-slate-900 border rounded-lg px-2.5 py-2 text-xs font-mono text-white focus:outline-none ${
                  hasInvalidCustomAlloc
                    ? 'border-rose-500/70 focus:border-rose-500'
                    : hasValidCustomAlloc
                      ? 'border-emerald-500/60 focus:border-emerald-400'
                      : 'border-slate-700 focus:border-indigo-500'
                }`}
              />
            </div>

            <div className={`grid grid-cols-2 gap-2.5 pt-0.5 ${config.executionMode === 'SMART_AUTO' ? 'opacity-50 pointer-events-none select-none' : ''}`}>
              <div>
                <label className="text-[10px] font-bold text-emerald-400 block mb-1">
                  {lang === 'ar' ? 'هدف الربح %' : 'Take Profit %'}
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.3"
                  max="100"
                  value={displayedTp}
                  onChange={(e) => setConfig((prev) => ({ ...prev, takeProfitPct: Math.max(0.3, parseFloat(e.target.value) || 3.5) }))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-emerald-300 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-rose-400 block mb-1">
                  {lang === 'ar' ? 'وقف الخسارة %' : 'Stop Loss %'}
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.3"
                  max="50"
                  value={displayedSl}
                  onChange={(e) => setConfig((prev) => ({ ...prev, stopLossPct: Math.max(0.3, Math.abs(parseFloat(e.target.value) || 2.0)) }))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-rose-300 focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>

            {/* Trailing & Breakeven Shields */}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, trailingEnabled: !prev.trailingEnabled }))}
                className={`flex-1 min-w-[140px] px-2.5 py-2 rounded-lg text-[10px] font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition ${
                  config.trailingEnabled
                    ? 'bg-sky-950/50 border-sky-500/40 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-500'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ar'
                    ? `وقف متحرك (${config.trailingOffsetPct}%)`
                    : `Trailing Stop (${config.trailingOffsetPct}%)`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, breakevenEnabled: !prev.breakevenEnabled }))}
                className={`flex-1 min-w-[140px] px-2.5 py-2 rounded-lg text-[10px] font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition ${
                  config.breakevenEnabled
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-900 border-slate-800 text-slate-500'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ar' ? 'درع نقطة الدخول الآمن' : 'Fee-Safe Breakeven'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Main Action Button & Live Status Line */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={handleToggleActive}
            className={`sm:w-72 py-3 rounded-xl font-black text-sm border flex items-center justify-center gap-2 transition-all cursor-pointer ${
              config.isActive
                ? 'bg-amber-950/30 text-amber-300 border-amber-500/50 hover:bg-amber-950/50'
                : 'bg-gradient-to-r from-emerald-500 to-indigo-600 text-slate-950 hover:brightness-110 border-emerald-400/50 shadow-lg shadow-emerald-500/15'
            }`}
          >
            {config.isActive ? (
              <>
                <Pause className="w-4 h-4 fill-current" />
                <span>{lang === 'ar' ? 'إيقاف بوت الفوري التلقائي' : 'Pause Spot Auto-Trader'}</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>{lang === 'ar' ? 'تفعيل وتشغيل بوت الفوري ⚡' : 'Start Spot Auto-Trader ⚡'}</span>
              </>
            )}
          </button>

          <div className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {isScanning ? (
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400 animate-spin shrink-0" />
              ) : (
                <Activity className={`w-3.5 h-3.5 shrink-0 ${config.isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
              )}
              <span className="text-slate-300 truncate">
                {lastScanText ||
                  (config.isActive
                    ? lang === 'ar'
                      ? 'جاري مسح سوق الفوري للبحث عن أفضل فرصة...'
                      : 'Scanning Spot market for high-conviction setups...'
                    : lang === 'ar'
                      ? 'اضغط تشغيل ليبدأ البوت بمراقبة السوق وتنفيذ الصفقات تلقائياً.'
                      : 'Press Start to begin automated Spot scanning and execution.')}
              </span>
            </div>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">
              {lang === 'ar' ? `الحد: ${config.minScore}` : `Min: ${config.minScore}`}
            </span>
          </div>
        </div>
      </div>

      {/* Live Performance KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[10px] font-bold text-slate-400 mb-1">
            {lang === 'ar' ? 'صفقات البوت المفتوحة' : 'Open Auto Trades'}
          </div>
          <div className="text-lg font-black font-mono text-white">
            {visiblePositions.length} <span className="text-xs text-slate-500">/ {config.maxConcurrentTrades}</span>
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            ${totalInvested.toFixed(2)} {lang === 'ar' ? 'مستثمر' : 'invested'}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[10px] font-bold text-slate-400 mb-1">
            {lang === 'ar' ? 'الربح/الخسارة العائمة' : 'Floating PnL'}
          </div>
          <div className={`text-lg font-black font-mono ${floatingPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`} dir="ltr">
            {floatingPnl >= 0 ? `+$${floatingPnl.toFixed(2)}` : `-$${Math.abs(floatingPnl).toFixed(2)}`}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {lang === 'ar' ? 'تحديث لحظي' : 'Real-time'}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[10px] font-bold text-slate-400 mb-1">
            {lang === 'ar' ? 'صافي الربح المحقق' : 'Realized Auto PnL'}
          </div>
          <div className={`text-lg font-black font-mono ${stats.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`} dir="ltr">
            {stats.realizedPnl >= 0 ? `+$${stats.realizedPnl.toFixed(2)}` : `-$${Math.abs(stats.realizedPnl).toFixed(2)}`}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {lang === 'ar' ? 'بعد خصم العمولات' : 'Net of fees'}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[10px] font-bold text-slate-400 mb-1">
            {lang === 'ar' ? 'معدل نجاح البوت' : 'Bot Win Rate'}
          </div>
          <div className="text-lg font-black font-mono text-indigo-300">
            {winRate}%
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            {stats.wins}W / {stats.losses}L ({stats.totalTrades})
          </div>
        </div>
      </div>

      {/* Open Spot Auto-Positions */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-emerald-400" />
            <h4 className="text-sm font-black text-white">
              {lang === 'ar' ? 'صفقات الفوري المفتوحة بواسطة البوت' : 'Active Spot Auto Positions'}
            </h4>
            <span className="text-[10px] font-mono font-bold bg-slate-950 border border-slate-800 text-emerald-400 px-2 py-0.5 rounded-full">
              {visiblePositions.length}
            </span>
          </div>
          {visiblePositions.length > 0 && (
            <button
              type="button"
              disabled={closingId === 'ALL'}
              onClick={handleCloseAll}
              className="text-[10px] font-black px-3 py-1.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-300 hover:bg-rose-600 hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              {closingId === 'ALL'
                ? lang === 'ar' ? 'جاري البيع...' : 'Selling...'
                : lang === 'ar' ? 'بيع الكل فوراً' : 'Close All'}
            </button>
          )}
        </div>

        {visiblePositions.length === 0 ? (
          <div className="bg-slate-950/50 border border-dashed border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
            {lang === 'ar'
              ? 'لا توجد صفقات فوري مفتوحة من البوت حالياً. فور تحقق إشارة شراء مؤكدة ستظهر هنا بالتاريخ والمدة المباشرة.'
              : 'No active Spot auto-positions yet. Once a confirmed buy setup executes, it will appear here with date and live duration.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {visiblePositions.map((pos) => {
              const livePrice = pairs.find((p) => p.symbol === pos.symbol)?.currentPrice || pos.entryPrice;
              const gross = (livePrice - pos.entryPrice) * pos.qty;
              const fees = (pos.entryPrice * pos.qty + livePrice * pos.qty) * 0.001;
              const pnl = gross - fees;
              const pnlPct = pos.investedUsdt > 0 ? (pnl / pos.investedUsdt) * 100 : 0;
              const isPos = pnl >= 0;
              const tpPrice = pos.entryPrice * (1 + pos.takeProfitPct / 100);
              const slPrice = pos.breakevenLocked
                ? pos.entryPrice * 1.0035
                : pos.entryPrice * (1 - pos.stopLossPct / 100);
              const isLongOpen = nowMs - pos.openedAt >= 86400 * 1000;

              return (
                <div
                  key={pos.id}
                  className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectPair?.(pos.symbol, livePrice)}
                          className="inline-flex items-center gap-1 font-black text-white hover:text-[#f0b90b] cursor-pointer text-sm"
                        >
                          <span>{pos.symbol}</span>
                          <BarChart2 className="w-3.5 h-3.5 text-slate-500" />
                        </button>
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-700/40">
                          SPOT {pos.strategy}
                        </span>
                        {pos.breakevenLocked && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/40">
                            {lang === 'ar' ? 'درع الدخول' : 'BE Locked'}
                          </span>
                        )}
                        {pos.trailingActive && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-500/40">
                            {lang === 'ar' ? 'متحرك نشط' : 'Trailing'}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>{lang === 'ar' ? 'الدخول:' : 'Entry:'} ${formatPriceSmart(pos.entryPrice)}</span>
                        <span>{lang === 'ar' ? 'الحالي:' : 'Now:'} ${formatPriceSmart(livePrice)}</span>
                        <span className="text-emerald-400">TP: ${formatPriceSmart(tpPrice)}</span>
                        <span className="text-rose-400">SL: ${formatPriceSmart(slPrice)}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className={`text-xs font-black font-mono flex items-center justify-end gap-1 ${isPos ? 'text-emerald-400' : 'text-rose-400'}`} dir="ltr">
                        {isPos ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {isPos ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`}
                      </div>
                      <div className={`text-[10px] font-mono ${isPos ? 'text-emerald-500' : 'text-rose-500'}`} dir="ltr">
                        {isPos ? '+' : ''}{pnlPct.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* Date & Live Open Duration Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Calendar className="w-3 h-3 text-slate-500" />
                        <span className="text-slate-500 font-sans">{lang === 'ar' ? 'تاريخ الفتح:' : 'Opened:'}</span>
                        <span dir="ltr">{formatTradeDateTime(pos.openedAt, lang)}</span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-bold ${
                          isLongOpen
                            ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                            : 'bg-sky-950/50 border-sky-500/30 text-sky-300'
                        }`}
                      >
                        <Clock className="w-2.5 h-2.5" />
                        <span>{lang === 'ar' ? 'مفتوحة منذ:' : 'Open:'}</span>
                        <span>{formatOpenDuration(pos.openedAt, nowMs, lang)}</span>
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={closingId === pos.id}
                      onClick={() => handleManualClose(pos)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-950/50 border border-rose-500/40 text-rose-300 hover:bg-rose-600 hover:text-white transition cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3 h-3" />
                      <span>{lang === 'ar' ? 'بيع الآن' : 'Sell Now'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Spot Auto Activity Log */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-black text-slate-200 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-indigo-400" />
            <span>{lang === 'ar' ? 'سجل نشاط بوت الفوري المباشر' : 'Spot Auto Activity Log'}</span>
          </h4>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => setLogs([])}
              className="text-[10px] text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              {lang === 'ar' ? 'مسح' : 'Clear'}
            </button>
          )}
        </div>

        {lastScanText && (
          <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-[10px] text-slate-300">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${config.isActive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`} />
            <span className="truncate">{lastScanText}</span>
          </div>
        )}

        {logs.length === 0 ? (
          <p className="text-[11px] text-slate-500 py-3 text-center">
            {lang === 'ar' ? 'سيظهر هنا كل قرار شراء، بيع، أو تفعيل درع حماية فور حدوثه.' : 'Every buy, sell, or shield activation event will stream here live.'}
          </p>
        ) : (
          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
            {logs.map((l) => (
              <div
                key={l.id}
                className="flex items-start justify-between gap-3 bg-slate-950/70 border border-slate-800/80 rounded-lg px-3 py-2 text-[11px]"
              >
                <span
                  className={`leading-relaxed ${
                    l.type === 'BUY'
                      ? 'text-emerald-300'
                      : l.type === 'SELL'
                        ? 'text-sky-300'
                        : l.type === 'SHIELD'
                          ? 'text-indigo-300'
                          : l.type === 'WARN'
                            ? 'text-amber-300'
                            : 'text-slate-300'
                  }`}
                >
                  {lang === 'ar' ? l.msgAr : l.msgEn}
                </span>
                <span className="text-[10px] font-mono text-slate-500 shrink-0" dir="ltr">
                  {formatTradeDateTime(l.timestamp, lang).slice(11)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

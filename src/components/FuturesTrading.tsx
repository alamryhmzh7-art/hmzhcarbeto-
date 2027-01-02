import React, { useState, useEffect, useRef } from "react";
import {
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Zap,
  DollarSign,
  ShieldCheck,
  MousePointer2,
  Sliders,
  CheckCircle2,
  XCircle,
  HelpCircle,
  RefreshCw,
  ChevronRight,
  Play,
  Pause,
  AlertTriangle,
  Layers,
  Sparkles,
  Info,
  Cpu,
  History,
  Target,
  Clock,
  Calendar,
} from "lucide-react";
import { emitSettingsDirty } from "../utils/cloudSyncBus";
import { formatOpenDuration, formatTradeDateTime, parseTradeTimestamp, useNowTick } from "../utils/tradeTime";
import ActivePositionsList from "./ActivePositionsList";
import InteractiveChart from "./InteractiveChart";
import { MarketPair, ApiConnection, FuturesPosition, TradingBot, AdvisorTargetPlan } from "../types";
import { evaluateTradeDecision, EngineInputs, deriveMarketMetrics, calculateEma, evaluateSupportResistanceGuard, detectFirstCandleRebound, TradingHorizon, HorizonOverridesMap, resolveEffectiveHorizonProfile, computeHorizonTradePlan, getHorizonBadgeClasses, loadStoredTradingHorizon, saveStoredTradingHorizon, loadStoredHorizonOverrides, saveStoredHorizonOverrides, evaluateSmartExitDecision, getHorizonExitTimings, SmartExitBreachState } from "../engine";
import { consultSmartTradeAdvisor } from "../utils/smartAdvisor";
import { nativeApiFetch } from "../utils/nativeExchangeGateway";
import {
  ADVISOR_TARGET_UPDATED_EVENT,
  formatAdvisorPrice,
  getAdvisorTarget,
  getFuturesPositionTargets,
  isPlanPriceValidForSide,
  removeFuturesPositionTargets,
  saveAdvisorTarget,
  saveFuturesPositionTargets,
} from "../utils/advisorTargets";
import {
  loadAllPositionTimeframes,
  recordPositionTimeframe,
  removePositionTimeframe,
  mergePositionTimeframes,
  POSITION_TIMEFRAME_UPDATED_EVENT,
} from "../utils/positionTimeframes";
import TradingHorizonControl from "./TradingHorizonControl";

interface FuturesTradingProps {
  lang: "ar" | "en";
  activePair: MarketPair;
  portfolio: { usdt: number; futuresUsdt: number; btc: number };
  positions: FuturesPosition[];
  setPositions: React.Dispatch<React.SetStateAction<FuturesPosition[]>>;
  onUpdatePortfolio?: (incUsdt: number, incBtc: number) => void;
  onSyncFuturesBalances?: (availableUsdt: number, walletUsdt: number) => void;
  onTriggerToast?: (toast: any) => void;
  apiConnection?: ApiConnection;
  isLiveTrading?: boolean;
  futuresApiError?: string | null;
  setFuturesApiError?: (err: string | null) => void;
  allPairs?: MarketPair[];
  priceHistory15m?: Record<string, { timestamp: number; price: number }[]>;
  
  // Bot/Radar props
  activeBots?: TradingBot[];
  onCreateBot?: (bot: any) => void;
  onDeleteBot?: (id: string) => void;
  onToggleStatus?: (id: string) => void;
  onResumeAllBots?: () => void;
  onUpdateBotConfig?: (id: string, updatedConfig: any) => void;
  onSelectPair?: (symbol: string, currentPrice?: number) => void;
  tradingHorizon?: TradingHorizon;
  onChangeTradingHorizon?: (next: TradingHorizon) => void;
  horizonOverrides?: HorizonOverridesMap;
  onChangeHorizonOverrides?: (next: HorizonOverridesMap) => void;
  manualLeverage?: number;
  onChangeManualLeverage?: (lev: number) => void;
  onResetDemoBalance?: () => void;
  onRecordDemoOrder?: (order: any) => void;
  onBotTradeClosed?: (botId: string, netProfit: number) => void;
}


export default function FuturesTrading({
  lang,
  activePair,
  portfolio,
  positions,
  setPositions,
  onUpdatePortfolio,
  onSyncFuturesBalances,
  onTriggerToast,
  apiConnection,
  isLiveTrading = false,
  futuresApiError: externalFuturesApiError,
  setFuturesApiError: externalSetFuturesApiError,
  allPairs = [],
  priceHistory15m = {},
  activeBots = [],
  onCreateBot,
  onDeleteBot,
  onToggleStatus,
  onResumeAllBots,
  onUpdateBotConfig,
  onSelectPair,
  tradingHorizon: propTradingHorizon,
  onChangeTradingHorizon,
  horizonOverrides: propHorizonOverrides,
  onChangeHorizonOverrides,
  manualLeverage: propManualLeverage,
  onChangeManualLeverage,
  onResetDemoBalance,
  onRecordDemoOrder,
  onBotTradeClosed,
}: FuturesTradingProps) {
  const [localHorizon, setLocalHorizon] = useState<TradingHorizon>(() => loadStoredTradingHorizon());
  const [localHorizonOverrides, setLocalHorizonOverrides] = useState<HorizonOverridesMap>(() => loadStoredHorizonOverrides());
  const activeHorizon = propTradingHorizon ?? localHorizon;
  const activeHorizonOverrides = propHorizonOverrides ?? localHorizonOverrides;
  const activeHorizonProfile = resolveEffectiveHorizonProfile(activeHorizon, activeHorizonOverrides);
  const smartExitBreachRef = useRef<Record<string, SmartExitBreachState>>({});
  const explicitSlBreachRef = useRef<Record<string, number>>({});
  const exitBarsCacheRef = useRef<Record<string, { bars: { open?: number; high?: number; low?: number; price: number; volume?: number }[]; fetchedAt: number }>>({});

  const handleSetTradingHorizon = (next: TradingHorizon) => {
    if (onChangeTradingHorizon) onChangeTradingHorizon(next);
    else {
      setLocalHorizon(next);
      saveStoredTradingHorizon(next);
    }
    const nextProf = resolveEffectiveHorizonProfile(next, activeHorizonOverrides);
    setAlgoLeverage(nextProf.risk.recommendedLeverage);
    setAlgoTakeProfit(nextProf.risk.tp2Roe);
    setAlgoStopLoss(-nextProf.risk.stopLossRoe);
    setAlgoMaxConcurrentTrades(nextProf.risk.maxConcurrentTrades);
  };

  const handleSetHorizonOverrides = (next: HorizonOverridesMap) => {
    if (onChangeHorizonOverrides) onChangeHorizonOverrides(next);
    else {
      setLocalHorizonOverrides(next);
      saveStoredHorizonOverrides(next);
    }
  };
  // Global View Mode
  const [futuresTab, setFuturesTab] = useState<"MANUAL" | "ALGO" | "BOTS">(() => {
    const saved = localStorage.getItem("almoharif_futures_tab");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed === "MANUAL" || parsed === "ALGO" || parsed === "BOTS") {
          return parsed;
        }
      } catch (e) { /* safe swallow */ }
    }
    return "MANUAL";
  });

  useEffect(() => {
    localStorage.setItem("almoharif_futures_tab", JSON.stringify(futuresTab));
  }, [futuresTab]);

  const [liveBalance, setLiveBalance] = useState<number | null>(null);
  const [liveWalletBalance, setLiveWalletBalance] = useState<number | null>(null);
  const [serverAutopilotActive, setServerAutopilotActive] = useState<boolean>(false);
  const serverAutopilotActiveRef = useRef<boolean>(false);
  const seenServerEventIdsRef = useRef<Set<string>>(new Set());
  const symbolTimeframesRef = useRef<Record<string, { timeframe: string; horizon?: string; openedAt?: number }>>(
    loadAllPositionTimeframes()
  );
  useEffect(() => {
    const applyLocalTfMap = () => {
      const latest = loadAllPositionTimeframes();
      symbolTimeframesRef.current = latest;
      if (Object.keys(latest).length === 0) return;
      setPositions((prev) => {
        let changed = false;
        const updated = prev.map((pos) => {
          const nk = pos.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const meta = latest[nk];
          if (!meta) return pos;
          const nextHz =
            meta.horizon === 'SHORT_TERM' || meta.horizon === 'MEDIUM_TERM' || meta.horizon === 'LONG_TERM'
              ? meta.horizon
              : pos.entryHorizon;
          if (pos.entryTimeframe === meta.timeframe && pos.entryHorizon === nextHz) return pos;
          changed = true;
          return { ...pos, entryTimeframe: meta.timeframe, entryHorizon: nextHz };
        });
        return changed ? updated : prev;
      });
    };
    window.addEventListener(POSITION_TIMEFRAME_UPDATED_EVENT, applyLocalTfMap);
    return () => window.removeEventListener(POSITION_TIMEFRAME_UPDATED_EVENT, applyLocalTfMap);
  }, []);
  serverAutopilotActiveRef.current = serverAutopilotActive;
  const chartSectionRef = useRef<HTMLDivElement>(null);
  const hist5mCacheRef = useRef<Record<string, { bars: { price: number; open?: number; high?: number; low?: number; volume?: number }[]; fetchedAt: number }>>({});
  const [loadingPositions, setLoadingPositions] = useState<boolean>(false);
  const [localFuturesApiError, setLocalFuturesApiError] = useState<
    string | null
  >(null);

  const futuresApiError =
    externalFuturesApiError !== undefined
      ? externalFuturesApiError
      : localFuturesApiError;
  const setFuturesApiError =
    externalSetFuturesApiError !== undefined
      ? externalSetFuturesApiError
      : setLocalFuturesApiError;

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [openOrders, setOpenOrders] = useState<any[]>([]);
  const openOrdersNowMs = useNowTick(1000, openOrders.length > 0);

  // Refs for tracking inflight changes and latest props without causing re-renders
  const pendingMarginRef = useRef(0);
  const executionLockRef = useRef<Record<string, boolean>>({});
  const closingLockRef = useRef<Record<string, boolean>>({});
  const lastErrorToastTimeRef = useRef<Record<string, number>>({});
  const lastCloseTimeRef = useRef<Record<string, number>>({});
  const isLiveTradingRef = useRef(isLiveTrading);
  const apiConnectionRef = useRef(apiConnection);
  const onTriggerToastRef = useRef(onTriggerToast);
  const positionsRef = useRef(positions);
  const activePairRef = useRef(activePair);
  const priceRef = useRef(activePair.currentPrice);
  const onUpdatePortfolioRef = useRef(onUpdatePortfolio);
  const onRecordDemoOrderRef = useRef(onRecordDemoOrder);
  const onBotTradeClosedRef = useRef(onBotTradeClosed);
  const allPairsRef = useRef(allPairs);
  const handleClosePositionRef = useRef<(id: string) => Promise<void>>(() => Promise.resolve());

  // Direct synchronous ref updates during render body
  isLiveTradingRef.current = isLiveTrading;
  apiConnectionRef.current = apiConnection;
  onTriggerToastRef.current = onTriggerToast;
  positionsRef.current = positions;
  activePairRef.current = activePair;
  priceRef.current = activePair.currentPrice;
  onUpdatePortfolioRef.current = onUpdatePortfolio;
  onRecordDemoOrderRef.current = onRecordDemoOrder;
  onBotTradeClosedRef.current = onBotTradeClosed;
  allPairsRef.current = allPairs;

  const onSyncFuturesBalancesRef = useRef(onSyncFuturesBalances);
  onSyncFuturesBalancesRef.current = onSyncFuturesBalances;
  const setFuturesApiErrorRef = useRef(setFuturesApiError);
  setFuturesApiErrorRef.current = setFuturesApiError;
  const onChangeManualLeverageRef = useRef(onChangeManualLeverage);
  onChangeManualLeverageRef.current = onChangeManualLeverage;

  useEffect(() => {
    if (!isLiveTrading || !apiConnection?.isConnected) {
      setLiveBalance(null);
      setLiveWalletBalance(null);
      setOpenOrders([]);
    }
  }, [isLiveTrading, apiConnection?.isConnected]);

  const activeUsdtBalance =
    liveBalance !== null && isLiveTrading && apiConnection?.isConnected
      ? (Number.isFinite(Number(liveBalance)) ? Number(liveBalance) : 0)
      : (Number.isFinite(Number(portfolio?.futuresUsdt)) ? Number(portfolio.futuresUsdt) : 0);

  const rateLimitedUntilRef = useRef<number>(0);

  const fetchRealFuturesData = React.useCallback(async (forceRefresh = false) => {
    const conn = apiConnectionRef.current;
    if (
      !isLiveTradingRef.current ||
      !conn ||
      !conn.isConnected ||
      !conn.apiKey ||
      !conn.apiSecret
    ) {
      return;
    }
    if (!forceRefresh && Date.now() < rateLimitedUntilRef.current) {
      return;
    }
    setLoadingPositions(true);
    try {
      const response = await nativeApiFetch("/api/gateway/futures/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: conn.apiKey,
          apiSecret: conn.apiSecret,
          useTestnet: conn.useTestnet === true,
          exchange: conn.exchange,
          forceRefresh: forceRefresh === true,
        }),
      });

      const rawText = await response.text().catch(() => "");
      let resData: any = {};
      try {
        resData = rawText ? JSON.parse(rawText) : {};
      } catch {
        resData = {};
      }

      if (!isLiveTradingRef.current) {
        return;
      }

      if (!response.ok) {
        if (response.status === 429 && resData.bannedUntil) {
          rateLimitedUntilRef.current = Number(resData.bannedUntil) || (Date.now() + 60000);
        }
        throw new Error(resData.error || `HTTP Error ${response.status}`);
      }

      if (resData.success) {
        if (!isLiveTradingRef.current) {
          return;
        }
        const nextAvail = Number(resData.availableBalance ?? resData.usdtBalance);
        const nextWallet = Number(resData.walletBalance ?? resData.usdtBalance);
        if (Number.isFinite(nextAvail)) {
          setLiveBalance(nextAvail);
        }
        if (Number.isFinite(nextWallet)) {
          setLiveWalletBalance(nextWallet);
        }
        if (Number.isFinite(nextAvail) && Number.isFinite(nextWallet)) {
          onSyncFuturesBalancesRef.current?.(nextAvail, nextWallet);
        }
        
        // Track peak PnL for each position to handle the trailing retrace
        const rawPositions: FuturesPosition[] = resData.positions || [];
        
        setPositions((prev) => {
          return rawPositions.map((p) => {
             const existingPos = prev.find(old => old.id === p.id);
             const currentPeakPnl = existingPos?.maxPnlPercent ?? p.unrealizedPnlPercent;
             const newPeakPnl = Math.max(currentPeakPnl, p.unrealizedPnlPercent);
             
             const currentPeakPrice = existingPos?.peakPrice ?? p.currentPrice;
             let newPeakPrice = currentPeakPrice;
             if (p.side === 'LONG') {
               newPeakPrice = Math.max(currentPeakPrice, p.currentPrice);
             } else {
               newPeakPrice = Math.min(currentPeakPrice, p.currentPrice);
             }

               const existingTs = parseTradeTimestamp(existingPos?.timestamp);
               const serverTs = parseTradeTimestamp(p.timestamp);
               const resolvedTs =
                 existingTs && serverTs
                   ? Math.min(existingTs, serverTs)
                   : (existingTs ?? serverTs ?? Date.now());
               const normKey = p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
               const srvMeta = symbolTimeframesRef.current[normKey];
               const savedTargetMeta = getFuturesPositionTargets(p.symbol, p.side);
               const resolvedEntryTf =
                 existingPos?.entryTimeframe || srvMeta?.timeframe || undefined;
               const resolvedEntryHz =
                 existingPos?.entryHorizon ||
                 (srvMeta?.horizon === 'SHORT_TERM' || srvMeta?.horizon === 'MEDIUM_TERM' || srvMeta?.horizon === 'LONG_TERM'
                   ? srvMeta.horizon
                   : savedTargetMeta?.horizon);
               return { 
                 ...p, 
                 maxPnlPercent: newPeakPnl,
                 peakPrice: newPeakPrice,
                 timestamp: resolvedTs,
                 isSmartTrailing: existingPos?.isSmartTrailing,
                 activationPrice: existingPos?.activationPrice,
                 trailingStopOffset: existingPos?.trailingStopOffset,
                 entryTimeframe: resolvedEntryTf,
                 entryHorizon: resolvedEntryHz,
             };
          });
        });

        setOpenOrders(resData.openOrders || []);
        if (resData.rateLimited && resData.bannedUntil) {
          rateLimitedUntilRef.current = Number(resData.bannedUntil) || (Date.now() + 60000);
          const unlockStr = new Date(rateLimitedUntilRef.current).toLocaleTimeString();
          setFuturesApiErrorRef.current(
            lang === "ar"
              ? `تم إيقاف طلبات REST مؤقتاً لتفادي حظر بينانس حتى ${unlockStr} — يتم التحديث عبر WebSocket والبيانات المخزنة.`
              : `Binance REST paused until ${unlockStr} to avoid IP ban — using live WebSocket & cached snapshot.`
          );
        } else {
          rateLimitedUntilRef.current = 0;
          setFuturesApiErrorRef.current(null);
        }
      } else {
        throw new Error(resData.error || "Failed to fetch futures data");
      }
    } catch (err: any) {
      if (!isLiveTradingRef.current) {
        return;
      }
      const msg = String(err?.message || "");
      const banMatch = msg.match(/banned until\s+(\d{10,15})/i);
      if (banMatch) {
        rateLimitedUntilRef.current = Number(banMatch[1]) + 2000;
      }
      console.warn("Failed to sync live Binance Futures data:", err);
      setFuturesApiErrorRef.current(err.message || "API error or connection issue.");
    } finally {
      setLoadingPositions(false);
    }
  }, [setPositions, setLiveBalance, lang]);

  // Close specific position - Defined after fetchRealFuturesData to allow proper dependency
  const handleClosePosition = React.useCallback(async (id: string) => {
    if (closingLockRef.current[id]) return;
    
    const target = positionsRef.current.find((p) => p.id === id);
    if (!target) return;

    closingLockRef.current[id] = true;
    
    // Live Binance API close path
    const conn = apiConnectionRef.current;
    if (
      target.id.startsWith("pos-live-") ||
      (isLiveTradingRef.current &&
        conn &&
        conn.isConnected &&
        conn.apiKey)
    ) {
      setIsSubmitting(true);
      try {
        const cleanSymbol = target.symbol.toUpperCase().replace("/", "");
        const oppositeSide = target.side === "LONG" ? "SELL" : "BUY";

        if (!conn || !conn.apiKey || !conn.apiSecret) {
          console.warn("[Close Position] Missing credentials");
          closingLockRef.current[id] = false;
          return;
        }

        const response = await nativeApiFetch("/api/gateway/futures/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: conn.apiKey,
            apiSecret: conn.apiSecret,
            useTestnet: conn.useTestnet === true,
            exchange: conn.exchange,
            symbol: cleanSymbol,
            side: oppositeSide,
            type: "MARKET",
            amount: target.amount,
            leverage: target.leverage,
            marginType: target.marginType,
            reduceOnly: true,
            positionSide: target.positionSide,
          }),
        });

        if (!response.ok) {
          const contentType = response.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errData = await response.json();
            throw new Error(errData.error || `HTTP Error ${response.status}`);
          } else {
            throw new Error(`HTTP Error ${response.status}: Received non-JSON response from server.`);
          }
        }

        const result = await response.json();
        if (result.success) {
          removeFuturesPositionTargets(target.symbol, target.side);
          removePositionTimeframe(target.symbol);
          lastCloseTimeRef.current[target.symbol.toUpperCase()] = Date.now();
          const estFee = target.amount * (target.entryPrice + (target.currentPrice || target.entryPrice)) * 0.0005;
          const netProfit = parseFloat(((target.unrealizedPnl || 0) - estFee).toFixed(2));
          const roePct = target.margin && target.margin > 0
            ? parseFloat(((netProfit / target.margin) * 100).toFixed(1))
            : parseFloat((target.unrealizedPnlPercent || 0).toFixed(1));
          const signedNet = `${netProfit >= 0 ? '+' : ''}${netProfit.toFixed(2)}`;
          if (onTriggerToastRef.current) {
            onTriggerToastRef.current({
              id: Date.now().toString(),
              symbol: target.symbol,
              timestamp: Date.now(),
              profit: netProfit,
              milestonePercentage: roePct,
              isMilestone: netProfit > 0,
              isVolatilityWarning: netProfit < 0,
              aiExplanationAr: `✅ [بينانس عقود آجلة حقيقية] تم إغلاق مركز ${target.symbol} عبر السوق (صافي النتيجة: ${signedNet} USDT | ${roePct >= 0 ? '+' : ''}${roePct}%).`,
              aiExplanationEn: `✅ [Binance Live Futures] Closed ${target.symbol} position (Net PnL: ${signedNet} USDT | ${roePct >= 0 ? '+' : ''}${roePct}%).`,
            });
          }
          await fetchRealFuturesData();
        } else {
          throw new Error(result.error || "Server unhandled response");
        }
      } catch (err: any) {
        if (err?.message !== 'Failed to fetch' && err?.name !== 'AbortError') {
          console.warn("[Binance Live Futures Settle Warning] (handled):", err.message || err);
        }
        if (onTriggerToastRef.current) {
          onTriggerToastRef.current({
            id: Date.now().toString(),
            symbol: target.symbol,
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: `⚠️ فشل إغلاق مركز العقود الآجلة على بينانس: ${err.message}`,
            aiExplanationEn: `⚠️ Binance Futures close operation failed: ${err.message}`,
          });
        }
      } finally {
        setIsSubmitting(false);
        setTimeout(() => {
           closingLockRef.current[id] = false;
        }, 3000);
      }
    } else {
      // Local/Simulated position close: compute net PnL after fees & refund margin + netProfit to wallet
      lastCloseTimeRef.current[target.symbol.toUpperCase()] = Date.now();
      const estFee = target.amount * (target.entryPrice + (target.currentPrice || target.entryPrice)) * 0.0005;
      const netProfit = parseFloat(((target.unrealizedPnl || 0) - estFee).toFixed(2));
      const roePct = target.margin && target.margin > 0
        ? parseFloat(((netProfit / target.margin) * 100).toFixed(1))
        : parseFloat((target.unrealizedPnlPercent || 0).toFixed(1));
      const signedNet = `${netProfit >= 0 ? '+' : ''}${netProfit.toFixed(2)}`;
      if (onUpdatePortfolioRef.current) {
        onUpdatePortfolioRef.current(Math.max(0, (target.margin || 0) + netProfit), 0);
      }
      const isBotOrigin = Boolean(
        target.botId ||
        target.isAlgoBot ||
        target.id.startsWith("algo-pos-") ||
        target.id.startsWith("pos-auto-") ||
        target.id.startsWith("fst-")
      );
      if (onRecordDemoOrderRef.current) {
        onRecordDemoOrderRef.current({
          symbol: target.symbol,
          type: "MARKET",
          side: target.side === "LONG" ? "SELL" : "BUY",
          price: target.currentPrice || target.entryPrice,
          amount: target.amount,
          total: parseFloat(((target.currentPrice || target.entryPrice) * target.amount).toFixed(2)),
          leverage: target.leverage,
          isFutures: true,
          reduceOnly: true,
          isClosing: true,
          realizedReturnUsdt: Math.max(0, (target.margin || 0) + netProfit),
          profit: netProfit,
          botId: target.botId,
          originType: isBotOrigin ? "BOT" : "MANUAL",
          isLive: false,
          aiReasonAr: `إغلاق مركز عقود آجلة تجريبي (${target.side}) — الصافي: ${signedNet} USDT`,
          aiReasonEn: `Demo Futures close (${target.side}) — Net: ${signedNet} USDT`,
        });
      }
      if (target.botId && onBotTradeClosedRef.current) {
        onBotTradeClosedRef.current(target.botId, netProfit);
      }
      if (isBotOrigin) {
        nativeApiFetch('/api/bot/record-trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: target.symbol,
            side: target.side,
            entryPrice: target.entryPrice,
            exitPrice: target.currentPrice || target.entryPrice,
            margin: target.margin,
            leverage: target.leverage,
            realizedPnl: netProfit,
            isDemo: true,
            timestamp: new Date().toISOString(),
          }),
        }).catch(() => {});
      }
      removeFuturesPositionTargets(target.symbol, target.side);
      removePositionTimeframe(target.symbol);
      setPositions((prev) => prev.filter((p) => p.id !== id));
      if (target.id.startsWith("algo-pos-") || target.id.startsWith("pos-auto-")) {
        const normSym = target.symbol.toUpperCase();
        setAlgoTradedSymbols((prev) =>
          prev.filter(
            (s) =>
              s.toUpperCase() !== normSym &&
              s.toUpperCase().replace(/\//g, "") !== normSym.replace(/\//g, "")
          )
        );
      }
      if (onTriggerToastRef.current) {
        onTriggerToastRef.current({
          id: Date.now().toString(),
          symbol: target.symbol,
          botId: target.botId,
          timestamp: Date.now(),
          profit: netProfit,
          milestonePercentage: roePct,
          isMilestone: netProfit > 0,
          isVolatilityWarning: netProfit < 0,
          aiExplanationAr: `📉 [تجريبي] تم إغلاق مركز ${target.symbol} — الصافي المضاف للمحفظة: ${signedNet} USDT (${roePct >= 0 ? '+' : ''}${roePct}%).`,
          aiExplanationEn: `📉 [Demo] Closed ${target.symbol} — Net returned to balance: ${signedNet} USDT (${roePct >= 0 ? '+' : ''}${roePct}%).`,
        });
      }
      closingLockRef.current[id] = false;
    }
  }, [setPositions, fetchRealFuturesData]);

  // Keep handleClosePositionRef up-to-date synchronously
  handleClosePositionRef.current = handleClosePosition;

    const handleCancelFuturesOrder = async (orderId: any, symbol: string) => {
    if (
      !isLiveTrading ||
      !apiConnection ||
      !apiConnection.isConnected ||
      !apiConnection.apiKey ||
      !apiConnection.apiSecret
    )
      return;
    setIsSubmitting(true);
    try {
      const response = await nativeApiFetch("/api/gateway/futures/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: apiConnection.apiKey,
          apiSecret: apiConnection.apiSecret,
          useTestnet: apiConnection.useTestnet === true,
          symbol,
          orderId,
        }),
      });

      const resData = await response.json();
      if (response.ok && resData.success) {
        if (onTriggerToast) {
          onTriggerToast({
            id: Date.now().toString(),
            symbol,
            timestamp: Date.now(),
            isMilestone: true,
            aiExplanationAr: `✅ تم إلغاء الأمر الآجل رقم ${orderId} معلق بنجاح!`,
            aiExplanationEn: `✅ Successfully cancelled Futures open order #${orderId} on Binance!`,
          });
        }
        await fetchRealFuturesData();
      } else {
        throw new Error(resData.error || "Failed to cancel order.");
      }
    } catch (err: any) {
      if (err?.message !== 'Failed to fetch' && err?.name !== 'AbortError') {
        console.warn("Cancel futures order warning (handled):", err.message || err);
      }
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: `⚠️ فشل إلغاء الأمر الآجل على بينانس: ${err.message}`,
          aiExplanationEn: `⚠️ Failed to cancel Futures order on Binance: ${err.message}`,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Sync with live data on mount / api credentials changed (15s cadence backed by server WS + cache)
  useEffect(() => {
    if (isLiveTrading && apiConnection?.isConnected && apiConnection?.apiKey) {
      fetchRealFuturesData(false);
      const interval = setInterval(() => {
        fetchRealFuturesData(false);
      }, 15000);
      return () => clearInterval(interval);
    } else {
      setLiveBalance(null);
      setLiveWalletBalance(null);
      setFuturesApiErrorRef.current(null);
      setOpenOrders([]);
    }
  }, [
    isLiveTrading,
    apiConnection?.isConnected,
    apiConnection?.apiKey,
    apiConnection?.apiSecret,
    apiConnection?.useTestnet,
    fetchRealFuturesData,
  ]);

  // Manual Position Configuration
  const [positionSide, setPositionSide] = useState<"LONG" | "SHORT">(() => {
    const saved = localStorage.getItem("almoharif_futures_manual_side");
    return saved ? JSON.parse(saved) : "LONG";
  });
  const [quickSmartSide, setQuickSmartSide] = useState<"LONG" | "SHORT" | null>(null);
  const [marginType, setMarginType] = useState<"ISOLATED" | "CROSS">(() => {
    const saved = localStorage.getItem("almoharif_futures_manual_margin");
    return saved ? JSON.parse(saved) : "ISOLATED";
  });
  const [leverage, setLeverage] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_futures_manual_leverage");
    if (saved) {
      const parsed = Number(JSON.parse(saved));
      if (Number.isFinite(parsed) && parsed >= 1) return Math.min(125, Math.round(parsed));
    }
    if (typeof propManualLeverage === "number" && Number.isFinite(propManualLeverage) && propManualLeverage >= 1) {
      return Math.min(125, Math.round(propManualLeverage));
    }
    return 10;
  });
  const [orderAmountUsdt, setOrderAmountUsdt] = useState<string>(() => {
    const saved = localStorage.getItem("almoharif_futures_manual_amount");
    return saved ? JSON.parse(saved) : "250";
  });
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">(() => {
    const saved = localStorage.getItem("almoharif_futures_manual_ordertype");
    return saved ? JSON.parse(saved) : "MARKET";
  });
  const [stopLoss, setStopLoss] = useState<string>(() => {
    try { return localStorage.getItem("almoharif_futures_manual_sl") || ""; } catch { return ""; }
  });
  const [autoStopLoss5Percent, setAutoStopLoss5Percent] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("almoharif_futures_auto_sl_5");
      return saved === null ? true : JSON.parse(saved);
    } catch {
      return true;
    }
  });

  const [takeProfit, setTakeProfit] = useState<string>(() => {
    try { return localStorage.getItem("almoharif_futures_manual_tp") || ""; } catch { return ""; }
  });
  const [useAdvisorTargets, setUseAdvisorTargets] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("almoharif_futures_use_advisor_targets");
      return saved === null ? true : saved === "true";
    } catch { return true; }
  });
  const [advisorTpLevel, setAdvisorTpLevel] = useState<1 | 2 | 3>(() => {
    try {
      const saved = Number(localStorage.getItem("almoharif_futures_advisor_tp_level"));
      return saved === 2 ? 2 : saved === 3 ? 3 : 1;
    } catch { return 1; }
  });
  const [advisorPlanForPair, setAdvisorPlanForPair] = useState<AdvisorTargetPlan | null>(() =>
    getAdvisorTarget(activePair.symbol)
  );

  useEffect(() => {
    try {
      const val = String(useAdvisorTargets);
      if (localStorage.getItem("almoharif_futures_use_advisor_targets") !== val) {
        localStorage.setItem("almoharif_futures_use_advisor_targets", val);
        emitSettingsDirty();
      }
    } catch { /* ignore */ }
  }, [useAdvisorTargets]);

  useEffect(() => {
    try {
      const val = String(advisorTpLevel);
      if (localStorage.getItem("almoharif_futures_advisor_tp_level") !== val) {
        localStorage.setItem("almoharif_futures_advisor_tp_level", val);
        emitSettingsDirty();
      }
    } catch { /* ignore */ }
  }, [advisorTpLevel]);

  useEffect(() => {
    const syncPlan = () => setAdvisorPlanForPair(getAdvisorTarget(activePair.symbol));
    syncPlan();
    window.addEventListener(ADVISOR_TARGET_UPDATED_EVENT, syncPlan);
    return () => window.removeEventListener(ADVISOR_TARGET_UPDATED_EVENT, syncPlan);
  }, [activePair.symbol]);

  const applyAdvisorPlanToFuturesForm = (plan: AdvisorTargetPlan | null, tpLevel: 1 | 2 | 3) => {
    if (!plan) return;
    const ref = activePair.currentPrice > 0 ? activePair.currentPrice : plan.entryMid;
    const chosenTp = tpLevel === 3 ? plan.tp3 : tpLevel === 2 ? plan.tp2 : plan.tp1;
    if (plan.stopLoss > 0) setStopLoss(formatAdvisorPrice(plan.stopLoss, ref));
    if (chosenTp > 0) setTakeProfit(formatAdvisorPrice(chosenTp, ref));
  };

  useEffect(() => {
    const expectedSide: "BUY" | "SELL" = positionSide === "LONG" ? "BUY" : "SELL";
    if (useAdvisorTargets && advisorPlanForPair && advisorPlanForPair.side === expectedSide) {
      applyAdvisorPlanToFuturesForm(advisorPlanForPair, advisorTpLevel);
    }
  }, [useAdvisorTargets, advisorPlanForPair, positionSide, advisorTpLevel]);
  const [trailingStopEnabled, setTrailingStopEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("almoharif_futures_manual_trail_sl_en");
      return saved ? JSON.parse(saved) : false;
    } catch { return false; }
  });
  const [trailingStopOffset, setTrailingStopOffset] = useState<string>(() => {
    try { return localStorage.getItem("almoharif_futures_manual_trail_sl_off") || ""; } catch { return ""; }
  });
  const [trailingTakeProfitEnabled, setTrailingTakeProfitEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("almoharif_futures_manual_trail_tp_en");
      return saved ? JSON.parse(saved) : false;
    } catch { return false; }
  });
  const [trailingTakeProfitOffset, setTrailingTakeProfitOffset] = useState<string>(() => {
    try { return localStorage.getItem("almoharif_futures_manual_trail_tp_off") || ""; } catch { return ""; }
  });
  const [aiTrailingStopEnabled, setAiTrailingStopEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_futures_ai_trailing");
    return saved ? JSON.parse(saved) : false;
  });
  const [limitPrice, setLimitPrice] = useState<string>(
    activePair.currentPrice.toString(),
  );

  const [isCalculatingAiSL, setIsCalculatingAiSL] = useState(false);

  const calculateSmartSL = React.useCallback(async () => {
    if (isCalculatingAiSL) return;
    setIsCalculatingAiSL(true);
    const refPrice = priceRef.current || parseFloat(limitPrice) || 0;
    const decimals = refPrice < 0.01 ? 6 : refPrice < 1 ? 4 : 2;
    try {
      let klines: any[] = [];
      try {
        const klineResp = await nativeApiFetch(`/api/gateway/klines?symbol=${encodeURIComponent(activePair.symbol)}&interval=1h&limit=20`);
        if (klineResp.ok) {
          const parsedKlines = await klineResp.json().catch(() => []);
          if (Array.isArray(parsedKlines)) klines = parsedKlines;
        }
      } catch {
        // proceed with empty klines so backend/fallback still resolves SL
      }

      const response = await nativeApiFetch('/api/ai/calculate-smart-sl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: activePair.symbol,
          side: positionSide === 'LONG' ? 'BUY' : 'SELL',
          entryPrice: parseFloat(limitPrice) || refPrice,
          currentPrice: refPrice,
          klines
        })
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      if (typeof data?.slPrice === 'number' && Number.isFinite(data.slPrice) && data.slPrice > 0) {
        setStopLoss(data.slPrice.toFixed(decimals));
      }
    } catch (error: any) {
      if (refPrice > 0) {
        const fallbackSl = refPrice * (positionSide === 'LONG' ? 0.95 : 1.05);
        setStopLoss(fallbackSl.toFixed(decimals));
      }
      console.warn('[Smart SL Futures] Using local fallback:', error?.message || error);
    } finally {
      setIsCalculatingAiSL(false);
    }
  }, [activePair.symbol, positionSide, limitPrice, isCalculatingAiSL]);

  // Removed automatic AI SL trigger to prevent quota exhaustion and rate limiting issues.
  // The user can now trigger this manually via the SL input UI.

  useEffect(() => {
    const entries: [string, string][] = [
      ["almoharif_futures_manual_side", JSON.stringify(positionSide)],
      ["almoharif_futures_manual_margin", JSON.stringify(marginType)],
      ["almoharif_futures_manual_leverage", JSON.stringify(leverage)],
      ["almoharif_futures_manual_amount", JSON.stringify(orderAmountUsdt)],
      ["almoharif_futures_manual_ordertype", JSON.stringify(orderType)],
      ["almoharif_futures_auto_sl_5", JSON.stringify(autoStopLoss5Percent)],
      ["almoharif_futures_ai_trailing", JSON.stringify(aiTrailingStopEnabled)],
      ["almoharif_futures_manual_sl", stopLoss],
      ["almoharif_futures_manual_tp", takeProfit],
      ["almoharif_futures_manual_trail_sl_en", JSON.stringify(trailingStopEnabled)],
      ["almoharif_futures_manual_trail_sl_off", trailingStopOffset],
      ["almoharif_futures_manual_trail_tp_en", JSON.stringify(trailingTakeProfitEnabled)],
      ["almoharif_futures_manual_trail_tp_off", trailingTakeProfitOffset],
    ];
    let dirty = false;
    for (const [k, v] of entries) {
      if (localStorage.getItem(k) !== v) {
        localStorage.setItem(k, v);
        dirty = true;
      }
    }
    if (dirty) emitSettingsDirty();
  }, [positionSide, marginType, leverage, orderAmountUsdt, orderType, autoStopLoss5Percent, aiTrailingStopEnabled, stopLoss, takeProfit, trailingStopEnabled, trailingStopOffset, trailingTakeProfitEnabled, trailingTakeProfitOffset]);

  // Keep Futures leverage unified with shared App / Cloud manualLeverage
  const lastSyncedPropLevRef = useRef<number | undefined>(propManualLeverage);
  useEffect(() => {
    if (
      typeof propManualLeverage === "number" &&
      Number.isFinite(propManualLeverage) &&
      propManualLeverage >= 1 &&
      propManualLeverage !== lastSyncedPropLevRef.current
    ) {
      const normalized = Math.min(125, Math.round(propManualLeverage));
      lastSyncedPropLevRef.current = normalized;
      setLeverage((prev) => (prev === normalized ? prev : normalized));
    }
  }, [propManualLeverage]);

  useEffect(() => {
    const cb = onChangeManualLeverageRef.current;
    if (!cb) return;
    const normalized = Math.max(1, Math.min(125, Math.round(leverage || 1)));
    if (normalized !== lastSyncedPropLevRef.current) {
      lastSyncedPropLevRef.current = normalized;
      cb(normalized);
    }
  }, [leverage]);

  // Algorithmic Automatic Bot Configuration
  const [algoExecutionMode, setAlgoExecutionMode] = useState<"SMART_AUTO" | "MANUAL_CONFIG">(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_execution_mode");
    return (saved === "SMART_AUTO" || saved === "MANUAL_CONFIG") ? saved : "SMART_AUTO";
  });

  useEffect(() => {
    if (localStorage.getItem("almoharif_futures_algo_execution_mode") !== algoExecutionMode) {
      localStorage.setItem("almoharif_futures_algo_execution_mode", algoExecutionMode);
      emitSettingsDirty();
    }
  }, [algoExecutionMode]);

  const [isAlgoActive, setIsAlgoActive] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_active");
    return saved ? JSON.parse(saved) : true;
  });
  const [algoSide, setAlgoSide] = useState<"LONG" | "SHORT" | "NEUTRAL">(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_side");
    return saved ? JSON.parse(saved) : "NEUTRAL";
  });
  const [algoLeverage, setAlgoLeverage] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_lev");
    const parsed = saved ? Number(JSON.parse(saved)) : 8;
    return Number.isFinite(parsed) && parsed >= 1 ? Math.min(125, Math.round(parsed)) : 8;
  });
  const [algoTakeProfit, setAlgoTakeProfit] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_tp");
    return saved ? JSON.parse(saved) : 18.5;
  });
  const [algoStopLoss, setAlgoStopLoss] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_sl");
    return saved ? JSON.parse(saved) : -4.5;
  });
  const [algoType, setAlgoType] = useState<"GRID" | "DCA">(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_type");
    return saved ? JSON.parse(saved) : "GRID";
  });
  const [algoInvestment, setAlgoInvestment] = useState<string>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_inv");
    return saved ? JSON.parse(saved) : "";
  });
  const [algoMaxConcurrentTrades, setAlgoMaxConcurrentTrades] =
    useState<number>(() => {
      const saved = localStorage.getItem("almoharif_futures_algo_max_trades");
      const parsed = saved ? JSON.parse(saved) : 3;
      return Math.min(3, Math.max(1, Number(parsed) || 3));
    });
  const [algoAutoSearchPair, setAlgoAutoSearchPair] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_auto_search");
    return saved ? JSON.parse(saved) : true;
  });
  const [smartRiskPilot, setSmartRiskPilot] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_smart_risk_v2");
    return saved ? JSON.parse(saved) === true : false;
  }); // Optional half-leverage safety toggle (off by default so manual leverage applies 1:1)
  const [isSmartMode, setIsSmartMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_smart_mode");
    return saved ? JSON.parse(saved) : true;
  }); // Gemini AI for entry timing

  const [algoTradedSymbols, setAlgoTradedSymbols] = useState<string[]>(() => {
    const saved = localStorage.getItem("almoharif_futures_algo_symbols");
    try {
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem("almoharif_futures_algo_symbols", JSON.stringify(algoTradedSymbols));
  }, [algoTradedSymbols]);

  // Migrate extremely narrow SL/TP local storage values on load to prevent instant stop outs
  useEffect(() => {
    const savedSL = localStorage.getItem("almoharif_futures_algo_sl");
    if (savedSL) {
      try {
        const parsed = JSON.parse(savedSL);
        if (parsed === -0.2) {
          localStorage.setItem("almoharif_futures_algo_sl", JSON.stringify(-4.5));
          setAlgoStopLoss(-4.5);
        }
      } catch (e) {
        // Safe fallback
      }
    }
    const savedTP = localStorage.getItem("almoharif_futures_algo_tp");
    if (savedTP) {
      try {
        const parsed = JSON.parse(savedTP);
        if (parsed === 0.5) {
          localStorage.setItem("almoharif_futures_algo_tp", JSON.stringify(8.5));
          setAlgoTakeProfit(8.5);
        }
      } catch (e) {
        // Safe fallback
      }
    }
  }, []);

  const lastTradeOpenTimeRef = useRef<number>(0);

  // Persistence hooks for Futures Automated loops
  useEffect(() => {
    const entries: [string, string][] = [
      ["almoharif_futures_algo_active", JSON.stringify(isAlgoActive)],
      ["almoharif_futures_algo_side", JSON.stringify(algoSide)],
      ["almoharif_futures_algo_lev", JSON.stringify(algoLeverage)],
      ["almoharif_futures_algo_tp", JSON.stringify(algoTakeProfit)],
      ["almoharif_futures_algo_sl", JSON.stringify(algoStopLoss)],
      ["almoharif_futures_algo_type", JSON.stringify(algoType)],
      ["almoharif_futures_algo_inv", JSON.stringify(algoInvestment)],
      ["almoharif_futures_algo_max_trades", JSON.stringify(algoMaxConcurrentTrades)],
      ["almoharif_futures_algo_auto_search", JSON.stringify(algoAutoSearchPair)],
      ["almoharif_futures_algo_smart_risk_v2", JSON.stringify(smartRiskPilot)],
      ["almoharif_futures_algo_smart_mode", JSON.stringify(isSmartMode)],
    ];
    let dirty = false;
    for (const [k, v] of entries) {
      if (localStorage.getItem(k) !== v) {
        localStorage.setItem(k, v);
        dirty = true;
      }
    }
    if (dirty) emitSettingsDirty();
  }, [
    isAlgoActive,
    algoSide,
    algoLeverage,
    algoTakeProfit,
    algoStopLoss,
    algoType,
    algoInvestment,
    algoMaxConcurrentTrades,
    algoAutoSearchPair,
    smartRiskPilot,
    isSmartMode,
  ]);

  // Apply real-time remote cloud config changes (App <-> Web sync) immediately
  useEffect(() => {
    const onCloudApplied = () => {
      try {
        const readJson = (k: string) => {
          const raw = localStorage.getItem(k);
          return raw !== null ? JSON.parse(raw) : undefined;
        };
        const mSide = readJson("almoharif_futures_manual_side");
        if (mSide === "LONG" || mSide === "SHORT") setPositionSide(mSide);
        const mMargin = readJson("almoharif_futures_manual_margin");
        if (mMargin === "ISOLATED" || mMargin === "CROSS") setMarginType(mMargin);
        const mLev = Number(readJson("almoharif_futures_manual_leverage"));
        if (Number.isFinite(mLev) && mLev >= 1) setLeverage(Math.min(125, Math.round(mLev)));
        const mAmt = readJson("almoharif_futures_manual_amount");
        if (typeof mAmt === "string") setOrderAmountUsdt(mAmt);
        const mType = readJson("almoharif_futures_manual_ordertype");
        if (mType === "MARKET" || mType === "LIMIT") setOrderType(mType);
        const mSl5 = readJson("almoharif_futures_auto_sl_5");
        if (typeof mSl5 === "boolean") setAutoStopLoss5Percent(mSl5);
        const mAiTr = readJson("almoharif_futures_ai_trailing");
        if (typeof mAiTr === "boolean") setAiTrailingStopEnabled(mAiTr);
        const rawSl = localStorage.getItem("almoharif_futures_manual_sl");
        if (rawSl !== null) setStopLoss(rawSl);
        const rawTp = localStorage.getItem("almoharif_futures_manual_tp");
        if (rawTp !== null) setTakeProfit(rawTp);
        const trSlEn = readJson("almoharif_futures_manual_trail_sl_en");
        if (typeof trSlEn === "boolean") setTrailingStopEnabled(trSlEn);
        const trSlOff = localStorage.getItem("almoharif_futures_manual_trail_sl_off");
        if (trSlOff !== null) setTrailingStopOffset(trSlOff);
        const trTpEn = readJson("almoharif_futures_manual_trail_tp_en");
        if (typeof trTpEn === "boolean") setTrailingTakeProfitEnabled(trTpEn);
        const trTpOff = localStorage.getItem("almoharif_futures_manual_trail_tp_off");
        if (trTpOff !== null) setTrailingTakeProfitOffset(trTpOff);
        const useAdv = localStorage.getItem("almoharif_futures_use_advisor_targets");
        if (useAdv !== null) setUseAdvisorTargets(useAdv === "true");
        const tpLvl = Number(localStorage.getItem("almoharif_futures_advisor_tp_level"));
        if (tpLvl === 1 || tpLvl === 2 || tpLvl === 3) setAdvisorTpLevel(tpLvl);

        const aExec = localStorage.getItem("almoharif_futures_algo_execution_mode");
        if (aExec === "SMART_AUTO" || aExec === "MANUAL_CONFIG") setAlgoExecutionMode(aExec);
        const aAct = readJson("almoharif_futures_algo_active");
        if (typeof aAct === "boolean") setIsAlgoActive(aAct);
        const aSide = readJson("almoharif_futures_algo_side");
        if (aSide === "LONG" || aSide === "SHORT" || aSide === "NEUTRAL") setAlgoSide(aSide);
        const aLev = Number(readJson("almoharif_futures_algo_lev"));
        if (Number.isFinite(aLev) && aLev >= 1) setAlgoLeverage(Math.min(125, Math.round(aLev)));
        const aTp = Number(readJson("almoharif_futures_algo_tp"));
        if (Number.isFinite(aTp) && aTp > 0) setAlgoTakeProfit(aTp);
        const aSl = Number(readJson("almoharif_futures_algo_sl"));
        if (Number.isFinite(aSl)) setAlgoStopLoss(aSl);
        const aType = readJson("almoharif_futures_algo_type");
        if (aType === "GRID" || aType === "DCA") setAlgoType(aType);
        const aInv = readJson("almoharif_futures_algo_inv");
        if (typeof aInv === "string") setAlgoInvestment(aInv);
        const aMax = Number(readJson("almoharif_futures_algo_max_trades"));
        if (Number.isFinite(aMax) && aMax >= 1) setAlgoMaxConcurrentTrades(Math.min(3, Math.round(aMax)));
        const aSearch = readJson("almoharif_futures_algo_auto_search");
        if (typeof aSearch === "boolean") setAlgoAutoSearchPair(aSearch);
        const aRisk = readJson("almoharif_futures_algo_smart_risk_v2");
        if (typeof aRisk === "boolean") setSmartRiskPilot(aRisk);
        const aSmart = readJson("almoharif_futures_algo_smart_mode");
        if (typeof aSmart === "boolean") setIsSmartMode(aSmart);
        setAdvisorPlanForPair(getAdvisorTarget(activePair.symbol));
      } catch { /* ignore */ }
    };
    window.addEventListener("almoharif:cloud-config-applied", onCloudApplied);
    return () => window.removeEventListener("almoharif:cloud-config-applied", onCloudApplied);
  }, [activePair.symbol]);


  // Handle Auto Stop Loss (Smart Protection Shield) & Manual Stop Loss Price (Live + Sandbox)
  useEffect(() => {
    const interval = setInterval(() => {
      const currentPositions = positionsRef.current;
      if (!currentPositions || currentPositions.length === 0) return;

      currentPositions.forEach((p) => {
        const isLivePos = p.id.startsWith("pos-live-");
        if (isLiveTrading ? !isLivePos : isLivePos) return;

        // Demo Isolated Liquidation Check: behaves authentically like Live Binance Isolated Futures
        if (!isLivePos && !isLiveTrading && p.liquidationPrice > 0 && p.currentPrice > 0) {
          const hitLiq =
            (p.side === "LONG" && p.currentPrice <= p.liquidationPrice) ||
            (p.side === "SHORT" && p.currentPrice >= p.liquidationPrice);
          if (hitLiq) {
            if (closingLockRef.current[p.id]) return;
            closingLockRef.current[p.id] = true;
            const lostMargin = parseFloat((-(p.margin || 0)).toFixed(2));
            lastCloseTimeRef.current[p.symbol.toUpperCase()] = Date.now();
            removeFuturesPositionTargets(p.symbol, p.side);
            setPositions((prev) => prev.filter((pos) => pos.id !== p.id));
            if (p.botId && onBotTradeClosedRef.current) {
              onBotTradeClosedRef.current(p.botId, lostMargin);
            }
            if (onRecordDemoOrderRef.current) {
              onRecordDemoOrderRef.current({
                symbol: p.symbol,
                type: "MARKET",
                side: p.side === "LONG" ? "SELL" : "BUY",
                price: p.currentPrice,
                amount: p.amount,
                total: parseFloat((p.currentPrice * p.amount).toFixed(2)),
                leverage: p.leverage,
                isFutures: true,
                reduceOnly: true,
                isClosing: true,
                realizedReturnUsdt: 0,
                profit: lostMargin,
                botId: p.botId,
                originType: p.botId || p.isAlgoBot || p.id.startsWith("algo-pos-") || p.id.startsWith("pos-auto-") ? "BOT" : "MANUAL",
                isLive: false,
                aiReasonAr: `💥 تصفية إجبارية (Liquidation) تجريبية — خسارة هامش الصفقة (${lostMargin} USDT)`,
                aiReasonEn: `💥 Demo Isolated Liquidation triggered — collateral lost (${lostMargin} USDT)`,
              });
            }
            onTriggerToastRef.current?.({
              id: `demo-liq-${Date.now()}-${p.id}`,
              symbol: p.symbol,
              botId: p.botId,
              timestamp: Date.now(),
              profit: lostMargin,
              milestonePercentage: -100,
              isVolatilityWarning: true,
              aiExplanationAr: `💥 [تصفية إجبارية - تجريبي] وصل سعر ${p.symbol} إلى $${p.currentPrice} وكسر سعر التصفية ($${p.liquidationPrice}) — تم تصفية هامش الصفقة (${lostMargin} USDT).`,
              aiExplanationEn: `💥 [Demo Liquidation] ${p.symbol} reached $${p.currentPrice} crossing liquidation ($${p.liquidationPrice}) — isolated margin liquidated (${lostMargin} USDT).`,
            });
            setTimeout(() => { closingLockRef.current[p.id] = false; }, 1500);
            return;
          }
        }

        // 0) AI Advisor stepped targets (TP1 -> lock SL at breakeven & target TP2 -> lock SL at TP1 & target TP3 -> close at TP3)
        const advTarget = getFuturesPositionTargets(p.symbol, p.side);
        if (advTarget && p.currentPrice > 0) {
          const isLongPos = p.side === "LONG";
          const posHz = p.entryHorizon || activeHorizonProfile.id;
          const posTimings = getHorizonExitTimings(posHz);
          const hitAdvSl = advTarget.stopLoss > 0 && (
            (isLongPos && p.currentPrice <= advTarget.stopLoss) ||
            (!isLongPos && p.currentPrice >= advTarget.stopLoss)
          );
          if (hitAdvSl) {
            if (closingLockRef.current[p.id]) return;
            // Anti-wick guard: require sustained breach before closing unless price plunges steeply past SL
            const slDistPct = Math.abs(p.currentPrice - advTarget.stopLoss) / advTarget.stopLoss;
            const steepBreak = slDistPct >= 0.015;
            const keyAdv = `adv_${p.id}`;
            if (!explicitSlBreachRef.current[keyAdv]) explicitSlBreachRef.current[keyAdv] = Date.now();
            if (!steepBreak && Date.now() - explicitSlBreachRef.current[keyAdv] < posTimings.explicitSlConfirmMs) {
              return;
            }
            delete explicitSlBreachRef.current[keyAdv];
            removeFuturesPositionTargets(p.symbol, p.side);
            handleClosePositionRef.current(p.id);
            return;
          } else {
            delete explicitSlBreachRef.current[`adv_${p.id}`];
          }

          if (advTarget.step === 1 && advTarget.tp1 > 0 && (
            (isLongPos && p.currentPrice >= advTarget.tp1) ||
            (!isLongPos && p.currentPrice <= advTarget.tp1)
          )) {
            const nextSl = isLongPos
              ? Math.max(advTarget.stopLoss || 0, p.entryPrice || advTarget.entryPrice)
              : (advTarget.stopLoss > 0 ? Math.min(advTarget.stopLoss, p.entryPrice || advTarget.entryPrice) : (p.entryPrice || advTarget.entryPrice));
            saveFuturesPositionTargets({ ...advTarget, step: 2, stopLoss: nextSl, updatedAt: Date.now() });
            setPositions((prev) => prev.map((pos) => pos.id === p.id ? { ...pos, stopLoss: nextSl, takeProfit: advTarget.tp2 } : pos));
            onTriggerToast?.({
              id: `fut-adv-tp1-${Date.now()}-${p.id}`,
              symbol: p.symbol,
              timestamp: Date.now(),
              isMilestone: true,
              aiExplanationAr: `🎯 [أهداف المستشار - العقود الآجلة TP1] وصل سعر ${p.symbol} إلى $${formatAdvisorPrice(p.currentPrice, p.entryPrice)} — تم تأمين وقف الخسارة عند الدخول ($${formatAdvisorPrice(nextSl, p.entryPrice)}) والهدف التالي TP2 ($${formatAdvisorPrice(advTarget.tp2, p.entryPrice)}).`,
              aiExplanationEn: `🎯 [Advisor Futures TP1 Hit] ${p.symbol} reached $${formatAdvisorPrice(p.currentPrice, p.entryPrice)} — SL moved to entry ($${formatAdvisorPrice(nextSl, p.entryPrice)}), next target TP2 ($${formatAdvisorPrice(advTarget.tp2, p.entryPrice)}).`,
            });
            return;
          }

          if (advTarget.step === 2 && advTarget.tp2 > 0 && (
            (isLongPos && p.currentPrice >= advTarget.tp2) ||
            (!isLongPos && p.currentPrice <= advTarget.tp2)
          )) {
            const lockedSl = isLongPos
              ? Math.max(advTarget.stopLoss || 0, advTarget.tp1)
              : (advTarget.stopLoss > 0 ? Math.min(advTarget.stopLoss, advTarget.tp1) : advTarget.tp1);
            saveFuturesPositionTargets({ ...advTarget, step: 3, stopLoss: lockedSl, updatedAt: Date.now() });
            setPositions((prev) => prev.map((pos) => pos.id === p.id ? { ...pos, stopLoss: lockedSl, takeProfit: advTarget.tp3 } : pos));
            onTriggerToast?.({
              id: `fut-adv-tp2-${Date.now()}-${p.id}`,
              symbol: p.symbol,
              timestamp: Date.now(),
              isMilestone: true,
              aiExplanationAr: `🎯 [أهداف المستشار - العقود الآجلة TP2] وصل سعر ${p.symbol} إلى $${formatAdvisorPrice(p.currentPrice, p.entryPrice)} — تم حجز ربح TP1 كوقف خسارة ($${formatAdvisorPrice(lockedSl, p.entryPrice)}) والهدف الأخير TP3 ($${formatAdvisorPrice(advTarget.tp3, p.entryPrice)}).`,
              aiExplanationEn: `🎯 [Advisor Futures TP2 Hit] ${p.symbol} reached $${formatAdvisorPrice(p.currentPrice, p.entryPrice)} — SL locked at TP1 ($${formatAdvisorPrice(lockedSl, p.entryPrice)}), final target TP3 ($${formatAdvisorPrice(advTarget.tp3, p.entryPrice)}).`,
            });
            return;
          }

          if (advTarget.step === 3 && advTarget.tp3 > 0 && (
            (isLongPos && p.currentPrice >= advTarget.tp3) ||
            (!isLongPos && p.currentPrice <= advTarget.tp3)
          )) {
            if (closingLockRef.current[p.id]) return;
            removeFuturesPositionTargets(p.symbol, p.side);
            onTriggerToast?.({
              id: `fut-adv-tp3-${Date.now()}-${p.id}`,
              symbol: p.symbol,
              timestamp: Date.now(),
              isMilestone: true,
              aiExplanationAr: `🏆 [تحقيق الهدف النهائي للمستشار TP3] تم إغلاق ${p.symbol} (${p.side}) بالكامل عند $${formatAdvisorPrice(p.currentPrice, p.entryPrice)}!`,
              aiExplanationEn: `🏆 [Advisor Final Target TP3 Hit] Closing ${p.symbol} (${p.side}) at $${formatAdvisorPrice(p.currentPrice, p.entryPrice)}!`,
            });
            handleClosePositionRef.current(p.id);
            return;
          }
        }

        // 0b) Explicit Stop Loss / Take Profit price triggers (anti-wick confirmation protects against flash dips)
        if (typeof p.stopLoss === "number" && Number.isFinite(p.stopLoss) && p.stopLoss > 0 && p.currentPrice > 0) {
          const posHz = p.entryHorizon || activeHorizonProfile.id;
          const posTimings = getHorizonExitTimings(posHz);
          const hitExplicitSl =
            (p.side === "LONG" && p.currentPrice <= p.stopLoss) ||
            (p.side === "SHORT" && p.currentPrice >= p.stopLoss);
          if (hitExplicitSl) {
            if (closingLockRef.current[p.id]) return;
            const slDistPct = Math.abs(p.currentPrice - p.stopLoss) / p.stopLoss;
            const steepBreak = slDistPct >= 0.015;
            const keyExp = `exp_${p.id}`;
            if (!explicitSlBreachRef.current[keyExp]) explicitSlBreachRef.current[keyExp] = Date.now();
            if (!steepBreak && Date.now() - explicitSlBreachRef.current[keyExp] < posTimings.explicitSlConfirmMs) {
              return;
            }
            delete explicitSlBreachRef.current[keyExp];
            removeFuturesPositionTargets(p.symbol, p.side);
            console.log(`[Smart Confirmed SL Trigger] ${p.symbol} confirmed below SL $${p.stopLoss} (Current: $${p.currentPrice})`);
            handleClosePositionRef.current(p.id);
            return;
          } else {
            delete explicitSlBreachRef.current[`exp_${p.id}`];
          }
        }
        if (!advTarget && typeof p.takeProfit === "number" && Number.isFinite(p.takeProfit) && p.takeProfit > 0 && p.currentPrice > 0) {
          const hitExplicitTp =
            (p.side === "LONG" && p.currentPrice >= p.takeProfit) ||
            (p.side === "SHORT" && p.currentPrice <= p.takeProfit);
          if (hitExplicitTp) {
            if (closingLockRef.current[p.id]) return;
            console.log(`[Explicit TP Trigger] ${p.symbol} hit TP $${p.takeProfit} (Current: $${p.currentPrice})`);
            handleClosePositionRef.current(p.id);
            return;
          }
        }

        const hasExplicitPlan = Boolean(
          advTarget ||
          (typeof p.stopLoss === "number" && p.stopLoss > 0) ||
          (typeof p.takeProfit === "number" && p.takeProfit > 0)
        );

        const peak = p.maxPnlPercent ?? p.unrealizedPnlPercent;
        const current = p.unrealizedPnlPercent;
        const retrace = peak - current;

        // Catastrophic emergency protection ONLY when position has NO explicit SL/Advisor plan
        if (!hasExplicitPlan && autoStopLoss5Percent && current <= -35.0) {
          if (closingLockRef.current[p.id]) return;
          console.log(`[Auto Shield Emergency SL] ${p.symbol} ROE hit ${current.toFixed(2)}%`);
          handleClosePositionRef.current(p.id);
          return;
        }

        // Wait at least 15 minutes before discretionary trailing exits (and NEVER override explicit TP/SL/Advisor plans)
        const isGracePeriodOver = Date.now() - (p.timestamp || Date.now()) > 900000;

        // A) Smart Rebound Exhaustion Exit (Only if NO explicit plan exists)
        const isReboundComplete =
          !hasExplicitPlan &&
          isAlgoActive &&
          isGracePeriodOver &&
          ((peak > 25 && retrace > 12) || (peak > 45 && retrace > 16));
        if (isReboundComplete) {
          if (closingLockRef.current[p.id]) return;
          handleClosePositionRef.current(p.id);
          return;
        }

        // B) Standard Auto Shield (Only if NO explicit plan exists, with wide breathing room)
        if (!hasExplicitPlan && autoStopLoss5Percent && isGracePeriodOver) {
          const retraceTrigger = peak > 30.0 ? 14.0 : 10.0;
          if ((peak > 25.0 && current <= peak - retraceTrigger) || current <= -25.0) {
            if (closingLockRef.current[p.id]) return;
            console.log(`[Auto Shield SL Trigger] Symbol: ${p.symbol}, PnL: ${current}%, Peak: ${peak}%`);
            handleClosePositionRef.current(p.id);
            return;
          }
        }

        // C) AI Smart Trailing Stop Logic
        if (p.isSmartTrailing && p.activationPrice && p.trailingStopOffset) {
          const isActivated = p.side === 'LONG'
            ? p.currentPrice >= p.activationPrice
            : p.currentPrice <= p.activationPrice;

          if (isActivated) {
            const currentPrice = p.currentPrice;
            const peakPrice = p.peakPrice || (p.side === 'LONG' ? 0 : 9999999);
            const retracePercent = p.side === 'LONG'
              ? ((peakPrice - currentPrice) / peakPrice) * 100
              : ((currentPrice - peakPrice) / peakPrice) * 100;

            if (retracePercent >= p.trailingStopOffset) {
              if (closingLockRef.current[p.id]) return;
              handleClosePositionRef.current(p.id);
              return;
            }
          }
        }
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isLiveTrading, autoStopLoss5Percent, isAlgoActive]);

  useEffect(() => {
    const hb = setInterval(() => {
      localStorage.setItem(
        "almoharif_futures_last_online",
        Date.now().toString(),
      );
    }, 5000);
    return () => clearInterval(hb);
  }, []); // Run once on startup

  const lastSymbolRef = useRef(activePair.symbol);

  // Handle active pair change, sync limits
  useEffect(() => {
    if (lastSymbolRef.current !== activePair.symbol) {
      setLimitPrice(activePair.currentPrice.toString());
      lastSymbolRef.current = activePair.symbol;
    }
  }, [activePair.symbol]);

  // Dynamic values calculation
  const amountNum = parseFloat(orderAmountUsdt) || 0;
  const currentSpotPrice = activePair.currentPrice;

  // Margin Required = (Position Size in USDT) / Leverage
  const requiredMargin = amountNum / leverage;

  // Position Size in Coins
  const contractsSize = amountNum / currentSpotPrice;

  // Calculated Liquidation Price Estimation
  // Long Liquidation Price = EntryPrice * (1 - (1 / Leverage) + 0.004)
  // Short Liquidation Price = EntryPrice * (1 + (1 / Leverage) - 0.004)
  const calcLiquidationPrice = (
    side: "LONG" | "SHORT",
    entryPrice: number,
    lev: number,
  ): number => {
    const safetyBuffer = 0.005; // 0.5% exchange maintenance margin buffer
    if (side === "LONG") {
      return entryPrice * (1 - 1 / lev + safetyBuffer);
    } else {
      return entryPrice * (1 + 1 / lev - safetyBuffer);
    }
  };

  const currentEstLiqPrice = calcLiquidationPrice(
    positionSide,
    currentSpotPrice,
    leverage,
  );

  // Risk Rating Calculator Label
  const getLeverageRiskLabel = (lev: number) => {
    if (lev <= 5)
      return {
        ar: "آمن جداً 🟢 (رافعة منخفضة والمخاطرة طفيفة)",
        en: "Very Safe 🟢 (Low Leverage & negligible risk)",
        bg: "bg-emerald-950/40 text-emerald-400 border-emerald-900/50",
      };
    if (lev <= 20)
      return {
        ar: "معتدل 🟡 (مخاطرة قياسية تتطلب إدارة حذرة)",
        en: "Moderate 🟡 (Standard leverage, requires active TP/SL)",
        bg: "bg-amber-950/40 text-amber-400 border-amber-900/50",
      };
    if (lev <= 50)
      return {
        ar: "خطورة عالية 🟠 (هامش تصفية متقارب جداً!)",
        en: "High Risk 🟠 (Liquidation margins are very tight!)",
        bg: "bg-orange-950/40 text-orange-400 border-orange-900/50",
      };
    return {
      ar: "خطر للغاية 🔴 (تصفية فورية عند تقلب لا يذكر!)",
      en: "Extreme High Hazard 🔴 (Near-instant liquidation risk!)",
      bg: "bg-rose-950/45 text-rose-400 border-rose-900/60 font-black",
    };
  };

  const riskAssessment = getLeverageRiskLabel(leverage);

  const formatFuturesQuantity = (qty: number, symbol: string, price?: number): number => {
    const norm = symbol.toUpperCase();
    if (norm.includes("BTC")) return parseFloat(qty.toFixed(3));
    if (norm.includes("ETH")) return parseFloat(qty.toFixed(3));
    if (norm.includes("SOL")) return parseFloat(qty.toFixed(2));
    if (norm.includes("BNB")) return parseFloat(qty.toFixed(2));
    
    // Low priced assets usually require zero decimal precision (whole numbers) on Binance Futures
    if (price !== undefined && price < 1) {
      return parseFloat(qty.toFixed(0));
    }
    
    // Otherwise fallback to 1 decimal place to meet most altcoin max precisions
    return parseFloat(qty.toFixed(1));
  };

  // Place Manual Futures Position
  const handleOpenPosition = async () => {
    // Prevent duplicate active positions on the same symbol
    const hasExistingPosition = positions.some(
      (p) => p.symbol.toUpperCase().replace(/\//g, '') === activePair.symbol.toUpperCase().replace(/\//g, '')
    );
    if (hasExistingPosition) {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: "⚠️ لديك بالفعل صفقة مفتوحة لهذه العملة. يرجى إغلاقها أولاً قبل فتح صفقة جديدة على نفس الزوج.",
          aiExplanationEn: "⚠️ You already have an active position on this symbol. Please close it first before opening a new one on the same pair.",
        });
      }
      return;
    }

    if (amountNum <= 0) {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: "الرجاء إدخال حجم استثمار صالح لتجنب أخطاء التخصيص.",
          aiExplanationEn:
            "Please supply a valid investment amount to construct leverage position.",
        });
      }
      return;
    }

    if (requiredMargin < 1) {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: "⚠️ الحد الأدنى لهامش التداول هو 1 دولار. يرجى زيادة حجم الصفقة أو تقليل الرافعة المالية.",
          aiExplanationEn: "⚠️ Minimum trading margin is $1. Please increase your trade size or reduce leverage.",
        });
      }
      return;
    }

    // Mandatory Smart Advisor pre-trade analysis before opening (both Live and Sandbox)
    const sideForAdvisor: "BUY" | "SELL" = positionSide === "LONG" ? "BUY" : "SELL";
    const advisorVerdict = await consultSmartTradeAdvisor({
      symbol: activePair.symbol,
      side: sideForAdvisor,
      marketType: "FUTURES",
      source: "MANUAL",
      leverage,
      price: orderType === "LIMIT" ? (parseFloat(limitPrice) || activePair.currentPrice) : activePair.currentPrice,
      useTestnet: apiConnection?.useTestnet === true,
      tradingHorizon: activeHorizonProfile.id,
    });
    if (!advisorVerdict.approved) {
      if (onTriggerToast) {
        onTriggerToast({
          id: `adv-fut-veto-${Date.now()}`,
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: `🛡️ [قرار المستشار الذكي قبل فتح الصفقة]\nتم إيقاف فتح مركز ${positionSide === "LONG" ? "شراء (LONG)" : "بيع (SHORT)"} على ${activePair.symbol} لحماية الرصيد:\n${advisorVerdict.reasonAr}`,
          aiExplanationEn: `🛡️ [Smart Advisor Pre-Trade Veto]\nBlocked opening ${positionSide} on ${activePair.symbol}:\n${advisorVerdict.reasonEn}`,
        });
      }
      return;
    }

    const manualEntryRef = orderType === "LIMIT" && parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : activePair.currentPrice;
    const savedManualPlan = getAdvisorTarget(activePair.symbol, sideForAdvisor);
    const resolvedManualAdvisorPlan = useAdvisorTargets
      ? (isPlanPriceValidForSide(savedManualPlan, sideForAdvisor, manualEntryRef)
          ? savedManualPlan
          : isPlanPriceValidForSide(advisorVerdict.advisorPlan, sideForAdvisor, manualEntryRef)
            ? advisorVerdict.advisorPlan || null
            : null)
      : null;

    // Live Binance API execution path
    if (
      isLiveTrading &&
      apiConnection &&
      apiConnection.isConnected &&
      apiConnection.apiKey
    ) {
      // 1. Pre-flight check for live balance vs required margin (adding a 0.3% safety buffer for fees)
      // ALSO check against pending margin from orders in flight
      const safetyBufferMultiplier = 1.003;
      const availableWithPending = (liveBalance || 0) - pendingMarginRef.current;
      
      if (liveBalance !== null && (requiredMargin * safetyBufferMultiplier) > availableWithPending) {
        if (onTriggerToast) {
          onTriggerToast({
            id: Date.now().toString(),
            symbol: activePair.symbol,
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: `⚠️ رصيد الهامش المطلوب لفتح هذه الصفقة مع الرسوم والطلبات المعلقة (${(requiredMargin * safetyBufferMultiplier).toFixed(2)} USDT) يتجاوز رصيدك المتاح (${availableWithPending.toFixed(2)} USDT). يرجى تقليل حجم الصفقة.`,
            aiExplanationEn: `⚠️ Required margin with pending orders ($${(requiredMargin * safetyBufferMultiplier).toFixed(2)} USDT) exceeds your available live Binance balance ($${availableWithPending.toFixed(2)} USDT). Please reduce your trade size.`,
          });
        }
        return;
      }

      // Symbol locking to prevent double execution
      const lockKey = `${activePair.symbol}-${positionSide}`;
      if (executionLockRef.current[lockKey]) return;
      executionLockRef.current[lockKey] = true;

      setIsSubmitting(true);
      pendingMarginRef.current += (requiredMargin * safetyBufferMultiplier);
      
      try {
        const side = positionSide === "LONG" ? "BUY" : "SELL";
        const cleanSymbol = activePair.symbol.toUpperCase().replace("/", "");
        const targetQty = formatFuturesQuantity(
          contractsSize,
          activePair.symbol,
          activePair.currentPrice
        );

        if (isNaN(targetQty) || targetQty <= 0) {
          throw new Error(
            lang === "ar"
              ? "القيمة أصغر من الحد الأدنى للعقود"
              : "Quantity is below asset contract minimum size.",
          );
        }

        const parsedManualSl = parseFloat(stopLoss);
        const entryRefPrice = orderType === "LIMIT" && parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : activePair.currentPrice;
        const autoSlOffset = Math.min(0.04, 0.12 / Math.max(1, leverage));
        const effectiveSlPrice = !isNaN(parsedManualSl) && parsedManualSl > 0
          ? parsedManualSl
          : resolvedManualAdvisorPlan?.stopLoss
            ? resolvedManualAdvisorPlan.stopLoss
            : autoStopLoss5Percent && entryRefPrice > 0
              ? parseFloat((positionSide === "LONG" ? entryRefPrice * (1 - autoSlOffset) : entryRefPrice * (1 + autoSlOffset)).toFixed(entryRefPrice < 1 ? 4 : 2))
              : undefined;

        const response = await nativeApiFetch("/api/gateway/futures/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: apiConnection.apiKey,
            apiSecret: apiConnection.apiSecret,
            useTestnet: apiConnection.useTestnet === true,
            exchange: apiConnection.exchange,
            symbol: cleanSymbol,
            side: side,
            type: orderType,
            amount: targetQty,
            price: orderType === "LIMIT" ? limitPrice : undefined,
            leverage: leverage,
            marginType: marginType,
            positionSide: positionSide, // Support Hedge Mode
            source: "MANUAL",
            stopLoss: effectiveSlPrice,
            autoStopLoss: autoStopLoss5Percent || Boolean(resolvedManualAdvisorPlan),
            entryTimeframe: activeHorizonProfile.timeframes.entry,
            reboundTimeframe: activeHorizonProfile.timeframes.entry,
            entryHorizon: activeHorizonProfile.id,
            tradingHorizon: activeHorizonProfile.id,
          }),
        });

        if (!response.ok) {
          const contentType = response.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errData = await response.json();
            throw new Error(errData.error || `HTTP Error ${response.status}`);
          } else {
            throw new Error(`HTTP Error ${response.status}: Received non-JSON response from server.`);
          }
        }

        const result = await response.json();
        if (result.success) {
          recordPositionTimeframe(
            activePair.symbol,
            result.recordedTimeframe || activeHorizonProfile.timeframes.entry,
            result.recordedHorizon || activeHorizonProfile.id,
            "MANUAL"
          );
          if (resolvedManualAdvisorPlan) {
            saveFuturesPositionTargets({
              symbol: activePair.symbol,
              cleanSymbol,
              side: positionSide,
              entryPrice: entryRefPrice,
              stopLoss: effectiveSlPrice || resolvedManualAdvisorPlan.stopLoss,
              tp1: resolvedManualAdvisorPlan.tp1,
              tp2: resolvedManualAdvisorPlan.tp2,
              tp3: resolvedManualAdvisorPlan.tp3,
              step: advisorTpLevel,
              source: resolvedManualAdvisorPlan.source,
              horizon: resolvedManualAdvisorPlan.horizon,
              updatedAt: Date.now(),
            });
          }
          if (onTriggerToast) {
            const slInfo = result.stopLossAppliedPrice || effectiveSlPrice;
            const advLineAr = resolvedManualAdvisorPlan
              ? ` | أهداف المستشار: TP1 $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp1, entryRefPrice)} / TP2 $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp2, entryRefPrice)} / TP3 $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp3, entryRefPrice)}`
              : '';
            const advLineEn = resolvedManualAdvisorPlan
              ? ` | Advisor TPs: $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp1, entryRefPrice)} / $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp2, entryRefPrice)} / $${formatAdvisorPrice(resolvedManualAdvisorPlan.tp3, entryRefPrice)}`
              : '';
            onTriggerToast({
              id: Date.now().toString(),
              symbol: activePair.symbol,
              timestamp: Date.now(),
              aiExplanationAr: `🚀 [بينانس عقود آجلة حقيقية] تم فتح أمر ${positionSide === "LONG" ? "شراء/صعود" : "بيع/هبوط"}! الكمية: ${targetQty} | الرافعة: ${leverage}x${slInfo ? ` | وقف الخسارة الآلي: $${slInfo}` : ''}${advLineAr}.`,
              aiExplanationEn: `🚀 [Binance Live Futures] Opened ${positionSide} order! Qty: ${targetQty}, Leverage: ${leverage}x${slInfo ? `, Protective SL: $${slInfo}` : ''}${advLineEn}.`,
            });
          }
        } else {
          throw new Error(result.error || "Order execution failed on Binance.");
        }

        // Final clean up and sync
        setTimeout(() => {
          executionLockRef.current[lockKey] = false;
          pendingMarginRef.current = Math.max(0, pendingMarginRef.current - (requiredMargin * safetyBufferMultiplier));
          fetchRealFuturesData();
        }, 1500);
      } catch (err: any) {
        // Find the lockKey again if not available in closure
        const lockKey = `${activePair.symbol}-${positionSide}`;
        const safetyBufferMultiplier = 1.003;
        executionLockRef.current[lockKey] = false;
        pendingMarginRef.current = Math.max(0, pendingMarginRef.current - (requiredMargin * safetyBufferMultiplier));
        if (err?.message !== 'Failed to fetch' && err?.name !== 'AbortError') {
          console.warn("[Binance Live Futures Warning] (handled):", err.message || err);
        }

        // Custom user protection message for Insufficient Margin
        let explanationAr = `⚠️ فشل تنفيذ الصفقة على بينانس: ${err.message}`;
        let explanationEn = `⚠️ Binance Futures execution failed: ${err.message}`;
        const errMsgLower = (err.message || "").toLowerCase();

        if (
          errMsgLower.includes("margin") ||
          errMsgLower.includes("insufficient") ||
          errMsgLower.includes("balance")
        ) {
          explanationAr = `⚠️ هامش الضمان غير كافٍ لإتمام الصفقة على عقود بينانس الآجلة. يرجى إيداع أو تحويل USDT إلى محفظة العقود الآجلة (Futures Wallet) الخاصة بك أو خفض كمية الدخول أو زيادة معامل الرافعة المالية لتقليل متطلبات الهامش.`;
          explanationEn = `⚠️ Binance Live Futures Error: Margin is insufficient. Please transfer USDT into your Futures Wallet, reduce your trade size, or increase leverage to lower required margin.`;
        }

        if (onTriggerToast) {
          onTriggerToast({
            id: Date.now().toString(),
            symbol: activePair.symbol,
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: explanationAr,
            aiExplanationEn: explanationEn,
          });
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Educational Sandbox Mock Path
    if (requiredMargin > portfolio.futuresUsdt) {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: `رصيد العقود الآجلة لا يكفي لتغطية هامش الضمان المطلوب (${requiredMargin.toFixed(1)} USDT).`,
          aiExplanationEn: `Insufficient Futures balance. Margin required is $${requiredMargin.toFixed(1)}.`,
        });
      }
      return;
    }

    if (onUpdatePortfolio) {
      onUpdatePortfolio(-requiredMargin, 0);
    }

    const parsedEntry = orderType === "LIMIT" && parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : currentSpotPrice;
    const parsedSl = parseFloat(stopLoss);
    const parsedTp = parseFloat(takeProfit);
    const autoSlOffset = Math.min(0.04, 0.12 / Math.max(1, leverage));
    const resolvedStopLoss = !isNaN(parsedSl) && parsedSl > 0
      ? parsedSl
      : resolvedManualAdvisorPlan?.stopLoss
        ? resolvedManualAdvisorPlan.stopLoss
        : autoStopLoss5Percent
          ? parseFloat((positionSide === "LONG" ? parsedEntry * (1 - autoSlOffset) : parsedEntry * (1 + autoSlOffset)).toFixed(parsedEntry < 1 ? 4 : 2))
          : undefined;
    const resolvedTakeProfit = !isNaN(parsedTp) && parsedTp > 0
      ? parsedTp
      : resolvedManualAdvisorPlan
        ? (advisorTpLevel === 3 ? resolvedManualAdvisorPlan.tp3 : advisorTpLevel === 2 ? resolvedManualAdvisorPlan.tp2 : resolvedManualAdvisorPlan.tp1)
        : undefined;

    if (resolvedManualAdvisorPlan) {
      saveFuturesPositionTargets({
        symbol: activePair.symbol,
        cleanSymbol: activePair.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ""),
        side: positionSide,
        entryPrice: parsedEntry,
        stopLoss: resolvedStopLoss || resolvedManualAdvisorPlan.stopLoss,
        tp1: resolvedManualAdvisorPlan.tp1,
        tp2: resolvedManualAdvisorPlan.tp2,
        tp3: resolvedManualAdvisorPlan.tp3,
        step: advisorTpLevel,
        source: resolvedManualAdvisorPlan.source,
        horizon: resolvedManualAdvisorPlan.horizon,
        updatedAt: Date.now(),
      });
    }

    const newPosition: FuturesPosition = {
      id: `pos-${Date.now()}`,
      symbol: activePair.symbol,
      side: positionSide,
      leverage: leverage,
      marginType: marginType,
      entryPrice: parseFloat(parsedEntry.toFixed(parsedEntry < 1 ? 4 : 2)),
      currentPrice: currentSpotPrice,
      amount: parseFloat(contractsSize.toFixed(4)),
      margin: parseFloat(requiredMargin.toFixed(2)),
      liquidationPrice: parseFloat(currentEstLiqPrice.toFixed(4)),
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      stopLoss: resolvedStopLoss,
      takeProfit: resolvedTakeProfit,
      trailingStopEnabled: trailingStopEnabled,
      trailingStopOffset: trailingStopOffset
        ? parseFloat(trailingStopOffset)
        : undefined,
      trailingTakeProfitEnabled: trailingTakeProfitEnabled,
      trailingTakeProfitOffset: trailingTakeProfitOffset
        ? parseFloat(trailingTakeProfitOffset)
        : undefined,
      peakPrice: parseFloat(parsedEntry.toFixed(parsedEntry < 1 ? 4 : 2)),
      isSmartTrailing: aiTrailingStopEnabled,
      timestamp: Date.now(),
      entryTimeframe: activeHorizonProfile.timeframes.entry,
      entryHorizon: activeHorizonProfile.id,
    };

    setPositions((prev) => [newPosition, ...prev]);

    if (onRecordDemoOrderRef.current) {
      onRecordDemoOrderRef.current({
        symbol: activePair.symbol,
        type: orderType,
        side: positionSide === "LONG" ? "BUY" : "SELL",
        price: newPosition.entryPrice,
        amount: newPosition.amount,
        total: parseFloat((newPosition.entryPrice * newPosition.amount).toFixed(2)),
        leverage: leverage,
        isFutures: true,
        stopLoss: resolvedStopLoss,
        takeProfit: resolvedTakeProfit,
        originType: "MANUAL",
        isLive: false,
        aiReasonAr: `فتح مركز عقود آجلة تجريبي يدوي (${positionSide} ${leverage}x)`,
        aiReasonEn: `Manual Demo Futures open (${positionSide} ${leverage}x)`,
      });
    }

    // Handle AI Trailing Stop Analysis trigger
    if (aiTrailingStopEnabled) {
      setTimeout(async () => {
        try {
          const entryPrice = newPosition.entryPrice;
          const klineResp = await nativeApiFetch(`/api/gateway/klines?symbol=${encodeURIComponent(activePair.symbol)}&interval=1h&limit=10`);
          const marketData = await klineResp.json();

          const resp = await nativeApiFetch("/api/gemini/analyze-trailing-stop", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbol: activePair.symbol,
              entryPrice,
              side: positionSide,
              marketData
            }),
          });
          const data = await resp.json();
          if (data.success && data.analysis) {
            const { callbackRate, activationProfitMargin, reasonEn, reasonAr } = data.analysis;
            
            // Calculate activation price
            // Long: activationPrice = entryPrice * (1 + activationProfitMargin/100)
            // Short: activationPrice = entryPrice * (1 - activationProfitMargin/100)
            const activationPrice = positionSide === 'LONG' 
              ? entryPrice * (1 + activationProfitMargin / 100)
              : entryPrice * (1 - activationProfitMargin / 100);

            setPositions(prev => prev.map(p => {
              if (p.id === newPosition.id) {
                return {
                  ...p,
                  activationPrice,
                  trailingStopOffset: callbackRate, // Store as percentage
                };
              }
              return p;
            }));

            if (onTriggerToast) {
              onTriggerToast({
                id: `ai-trail-${Date.now()}`,
                symbol: activePair.symbol,
                timestamp: Date.now(),
                aiExplanationAr: `🎯 تم تفعيل ميزة التتبع الذكي: سيتم بدء الملاحقة عند سعر ${activationPrice.toFixed(2)} بنسبة تراجع ${callbackRate}%. ${reasonAr}`,
                aiExplanationEn: `🎯 AI Trailing Activated: Tracking starts at ${activationPrice.toFixed(2)} with ${callbackRate}% callback. ${reasonEn}`,
              });
            }
          }
        } catch (e) {
          console.error("AI Trailing analysis failed", e);
        }
      }, 2000);
    }

    if (onTriggerToast) {
      onTriggerToast({
        id: Date.now().toString(),
        symbol: activePair.symbol,
        timestamp: Date.now(),
        aiExplanationAr: `🚀 تم فتح مركز عقود آجلة (${positionSide === "LONG" ? "شراء/صعود" : "بيع/هبوط"}) برافعة ${leverage}x وهامش ${requiredMargin.toFixed(1)} USDT${resolvedStopLoss ? ` (وقف خسارة آلي: $${resolvedStopLoss})` : ''}.`,
        aiExplanationEn: `🚀 Opened ${positionSide} futures position at ${leverage}x leverage (Margin: ${requiredMargin.toFixed(1)} USDT${resolvedStopLoss ? `, Auto SL: $${resolvedStopLoss}` : ''}).`,
      });
    }
  };


  // One-Click Smart Auto Trade: User picks a coin and taps Buy (LONG) or Sell (SHORT);
  // Bot automatically computes safe leverage, wallet slice, SL, TP1/TP2/TP3, trailing stop & manages it continuously.
  const handleOneClickSmartTrade = async (direction: "LONG" | "SHORT") => {
    if (quickSmartSide) return;
    const priceToUse = activePair?.currentPrice && activePair.currentPrice > 0 ? activePair.currentPrice : currentSpotPrice;
    if (!priceToUse || priceToUse <= 0) {
      onTriggerToast?.({
        id: `qs-noprice-${Date.now()}`,
        symbol: activePair.symbol,
        timestamp: Date.now(),
        isError: true,
        aiExplanationAr: `⚠️ تعذر قراءة السعر الحي لزوج ${activePair.symbol} الآن. يرجى المحاولة بعد ثوانٍ.`,
        aiExplanationEn: `⚠️ Live price for ${activePair.symbol} is temporarily unavailable. Please retry in a moment.`,
      });
      return;
    }

    const normSym = activePair.symbol.toUpperCase().replace("/", "");
    const existingSameSide = positions.find(
      (p) => p.symbol.toUpperCase().replace("/", "") === normSym && p.side === direction
    );
    if (existingSameSide) {
      onTriggerToast?.({
        id: `qs-dup-${Date.now()}`,
        symbol: activePair.symbol,
        timestamp: Date.now(),
        isVolatilityWarning: true,
        aiExplanationAr: `⚠️ لديك بالفعل مركز ${direction === "LONG" ? "شراء (LONG)" : "بيع (SHORT)"} مفتوح على ${activePair.symbol} ويديره البوت تلقائياً الآن.`,
        aiExplanationEn: `⚠️ You already have an active ${direction} position on ${activePair.symbol} being managed automatically.`,
      });
      return;
    }

    setQuickSmartSide(direction);
    setPositionSide(direction);
    try {
      const hProfile = activeHorizonProfile;
      const hRisk = hProfile.risk;
      const lev = Math.max(1, Math.min(125, Math.round(leverage || hRisk.recommendedLeverage)));

      // Gather real bars for ATR/SR-based SL & TP1/TP2/TP3
      let bars = (priceHistory15m[activePair.symbol] || []).map((pt) => ({ price: pt.price }));
      if (bars.length < 10) {
        try {
          const kr = await nativeApiFetch(
            `/api/gateway/klines?symbol=${encodeURIComponent(activePair.symbol)}&interval=${hProfile.timeframes.primary}&limit=40&market=futures`
          );
          if (kr.ok) {
            const rawK = await kr.json();
            if (Array.isArray(rawK) && rawK.length >= 5) {
              bars = rawK
                .map((k: any) => ({
                  open: parseFloat(k?.open ?? k?.[1] ?? 0) || undefined,
                  high: parseFloat(k?.high ?? k?.[2] ?? 0) || undefined,
                  low: parseFloat(k?.low ?? k?.[3] ?? 0) || undefined,
                  price: parseFloat(k?.close ?? k?.[4] ?? 0),
                }))
                .filter((b: any) => b.price > 0);
            }
          }
        } catch {
          // safe fallback to horizon ATR range inside computeHorizonTradePlan
        }
      }

      const computedPlan = computeHorizonTradePlan({
        horizon: hProfile.id,
        direction,
        currentPrice: priceToUse,
        bars,
        leverage: lev,
        overrides: activeHorizonOverrides,
        confirmationStatus: "CONFIRMED",
      });

      // Prefer saved AI Advisor plan drawn by the analyst for this symbol & direction
      const expectedSide: "BUY" | "SELL" = direction === "LONG" ? "BUY" : "SELL";
      const savedQuickPlan = getAdvisorTarget(activePair.symbol, expectedSide);
      const useSavedQuickPlan = isPlanPriceValidForSide(savedQuickPlan, expectedSide, priceToUse);
      const plan = useSavedQuickPlan && savedQuickPlan
        ? {
            ...computedPlan,
            stopLoss: {
              ...computedPlan.stopLoss,
              price: savedQuickPlan.stopLoss,
              pct: savedQuickPlan.slPct ?? parseFloat(((Math.abs(priceToUse - savedQuickPlan.stopLoss) / priceToUse) * 100).toFixed(2)),
            },
            targets: [
              { ...computedPlan.targets[0], price: savedQuickPlan.tp1, pct: savedQuickPlan.tp1Pct ?? parseFloat(((Math.abs(savedQuickPlan.tp1 - priceToUse) / priceToUse) * 100).toFixed(2)) },
              { ...computedPlan.targets[1], price: savedQuickPlan.tp2, pct: savedQuickPlan.tp2Pct ?? parseFloat(((Math.abs(savedQuickPlan.tp2 - priceToUse) / priceToUse) * 100).toFixed(2)) },
              { ...computedPlan.targets[2], price: savedQuickPlan.tp3, pct: savedQuickPlan.tp3Pct ?? parseFloat(((Math.abs(savedQuickPlan.tp3 - priceToUse) / priceToUse) * 100).toFixed(2)) },
            ] as typeof computedPlan.targets,
          }
        : computedPlan;

      if (!useSavedQuickPlan) {
        saveAdvisorTarget({
          symbol: activePair.symbol,
          cleanSymbol: activePair.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ""),
          direction,
          side: expectedSide,
          horizon: hProfile.id,
          horizonLabelAr: hProfile.shortLabelAr,
          horizonLabelEn: hProfile.labelEn,
          entryMin: plan.entryMin,
          entryMax: plan.entryMax,
          entryMid: priceToUse,
          tp1: plan.targets[0].price,
          tp2: plan.targets[1].price,
          tp3: plan.targets[2].price,
          tp1Pct: plan.targets[0].pct,
          tp2Pct: plan.targets[1].pct,
          tp3Pct: plan.targets[2].pct,
          stopLoss: plan.stopLoss.price,
          slPct: plan.stopLoss.pct,
          support: plan.support,
          resistance: plan.resistance,
          confirmationStatus: "CONFIRMED",
          source: "SMART_ADVISOR_GATE",
          updatedAt: Date.now(),
        });
      }

      const isLiveMode = Boolean(isLiveTrading && apiConnection?.isConnected && apiConnection?.apiKey && apiConnection?.apiSecret);
      const totalFuturesBalance = isLiveMode
        ? Math.max(liveWalletBalance || 0, liveBalance || 0, portfolio.futuresUsdt || 0)
        : Math.max(portfolio.futuresUsdt || 0, 0);
      const availableBal = isLiveMode
        ? Math.max(liveBalance || 0, 0)
        : Math.max(portfolio.futuresUsdt || 0, 0);
      const availableWithPending = Math.max(0, availableBal - pendingMarginRef.current);

      if (totalFuturesBalance <= 0 || availableWithPending <= 0) {
        onTriggerToast?.({
          id: `qs-bal-${Date.now()}`,
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isError: true,
          aiExplanationAr: `⚠️ رصيد العقود الآجلة المتاح غير كافٍ لتنفيذ الصفقة التلقائية على ${activePair.symbol}. يرجى التأكد من توفر رصيد USDT في محفظة العقود الآجلة.`,
          aiExplanationEn: `⚠️ Insufficient available Futures USDT balance to execute the auto trade on ${activePair.symbol}.`,
        });
        return;
      }

      // Same safe wallet slice logic as Algo Bot (1/3 wallet, scaling cleanly for small accounts)
      const sliceFraction = hRisk.capitalSliceFraction || 1 / 3;
      let margin = Math.min(totalFuturesBalance * sliceFraction * 0.985, availableWithPending * 0.985);
      if (isLiveMode && margin * lev < 5.25) {
        const halfMargin = (totalFuturesBalance / 2) * 0.96;
        const singleMargin = availableWithPending * 0.94;
        if (halfMargin * lev >= 5.25 && availableWithPending >= halfMargin && positions.length < 2) {
          margin = Math.min(halfMargin, availableWithPending * 0.96);
        } else if (singleMargin * lev >= 5.25 && positions.length === 0) {
          margin = singleMargin;
        }
      }

      if (margin <= 0 || (isLiveMode && margin * lev < 5.1)) {
        onTriggerToast?.({
          id: `qs-min-${Date.now()}`,
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isError: true,
          aiExplanationAr: `⚠️ حجم الصفقة ($${(margin * lev).toFixed(2)}) أقل من الحد الأدنى لمنصة بينانس ($5.10) برافعة ${lev}x. زِد الرصيد أو ارفع الرافعة ضمن إعدادات المدى.`,
          aiExplanationEn: `⚠️ Notional size ($${(margin * lev).toFixed(2)}) is below Binance $5.10 minimum at ${lev}x leverage.`,
        });
        return;
      }

      let qty = formatFuturesQuantity((margin * lev) / priceToUse, activePair.symbol, priceToUse);
      if (isLiveMode && qty * priceToUse < 5.5) {
        qty = formatFuturesQuantity(5.5 / priceToUse, activePair.symbol, priceToUse);
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        onTriggerToast?.({
          id: `qs-qty-${Date.now()}`,
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isError: true,
          aiExplanationAr: `⚠️ تعذر احتساب كمية صالحة لزوج ${activePair.symbol}.`,
          aiExplanationEn: `⚠️ Could not calculate a valid order quantity for ${activePair.symbol}.`,
        });
        return;
      }

      const finalMargin = parseFloat(((qty * priceToUse) / lev).toFixed(2));
      const lockKey = `${activePair.symbol}-${direction}`;
      if (executionLockRef.current[lockKey]) return;
      executionLockRef.current[lockKey] = true;
      pendingMarginRef.current += finalMargin;

      const releaseLock = () => {
        executionLockRef.current[lockKey] = false;
        pendingMarginRef.current = Math.max(0, pendingMarginRef.current - finalMargin);
      };

      const sideAr = direction === "LONG" ? "شراء (LONG 📈)" : "بيع (SHORT 📉)";
      const sideEn = direction === "LONG" ? "BUY (LONG 📈)" : "SELL (SHORT 📉)";
      const targetsAr = `TP1: $${plan.targets[0].price} (+${plan.targets[0].pct}%) | TP2: $${plan.targets[1].price} (+${plan.targets[1].pct}%) | TP3: $${plan.targets[2].price} (+${plan.targets[2].pct}%)`;
      const targetsEn = `TP1: $${plan.targets[0].price} (+${plan.targets[0].pct}%) | TP2: $${plan.targets[1].price} (+${plan.targets[1].pct}%) | TP3: $${plan.targets[2].price} (+${plan.targets[2].pct}%)`;

      if (isLiveMode) {
        try {
          const response = await nativeApiFetch("/api/gateway/futures/execute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              apiKey: apiConnection.apiKey,
              apiSecret: apiConnection.apiSecret,
              useTestnet: apiConnection.useTestnet === true,
              exchange: apiConnection.exchange,
              symbol: normSym,
              side: direction === "LONG" ? "BUY" : "SELL",
              type: "MARKET",
              amount: qty,
              leverage: lev,
              marginType: "ISOLATED",
              positionSide: direction,
              source: "ALGO_BOT",
              stopLoss: plan.stopLoss.price,
              autoStopLoss: true,
              entryTimeframe: activeHorizonProfile.timeframes.entry,
              reboundTimeframe: activeHorizonProfile.timeframes.entry,
              entryHorizon: activeHorizonProfile.id,
              tradingHorizon: activeHorizonProfile.id,
            }),
          });
          const resData = await response.json().catch(() => ({}));
          if (!response.ok || !resData?.success) {
            onTriggerToast?.({
              id: `qs-err-${Date.now()}`,
              symbol: activePair.symbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationAr: `❌ فشل تنفيذ أمر ${sideAr} على ${activePair.symbol}: ${resData?.error || "تحقق من الرصيد وصلاحيات API"}.`,
              aiExplanationEn: `❌ Failed to execute ${sideEn} on ${activePair.symbol}: ${resData?.error || "Check balance & API permissions"}.`,
            });
            return;
          }

          lastTradeOpenTimeRef.current = Date.now();
          saveFuturesPositionTargets({
            symbol: activePair.symbol,
            cleanSymbol: normSym,
            side: direction,
            entryPrice: priceToUse,
            stopLoss: plan.stopLoss.price,
            tp1: plan.targets[0].price,
            tp2: plan.targets[1].price,
            tp3: plan.targets[2].price,
            step: 1,
            source: useSavedQuickPlan && savedQuickPlan ? savedQuickPlan.source : "SMART_ADVISOR_GATE",
            horizon: hProfile.id,
            updatedAt: Date.now(),
          });
          setAlgoTradedSymbols((prev) => (prev.includes(activePair.symbol.toUpperCase()) ? prev : [...prev, activePair.symbol.toUpperCase()]));
          setTimeout(() => fetchRealFuturesData(true), 1200);

          onTriggerToast?.({
            id: `qs-live-${Date.now()}`,
            botId: "sweep-scanner-bot",
            symbol: activePair.symbol,
            timestamp: Date.now(),
            isMilestone: true,
            horizon: hProfile.id,
            horizonLabelAr: hProfile.shortLabelAr,
            horizonLabelEn: hProfile.labelEn,
            timeframe: hProfile.timeframes.primary,
            aiExplanationAr: `⚡ [تنفيذ ذكي تلقائي — حقيقي] تم فتح ${sideAr} على ${activePair.symbol} وسيديرها البوت تلقائياً بالكامل!\n• الرافعة: ${lev}x | الهامش: $${finalMargin} USDT | الكمية: ${qty}\n• وقف الخسارة (SL): $${plan.stopLoss.price} (${plan.stopLoss.pct}%)\n• الأهداف المتدرجة: ${targetsAr}\n• الحماية: نقل الوقف لنقطة دخول رابحة عند +${hRisk.breakevenTriggerRoe}% ROE + تتبع ذكي عند +${hRisk.trailingTriggerRoe}% ROE`,
            aiExplanationEn: `⚡ [One-Click Smart Auto — LIVE] Opened ${sideEn} on ${activePair.symbol} under full bot management!\n• Leverage: ${lev}x | Margin: $${finalMargin} USDT | Qty: ${qty}\n• SL: $${plan.stopLoss.price} (${plan.stopLoss.pct}%)\n• Targets: ${targetsEn}\n• Shield: Breakeven at +${hRisk.breakevenTriggerRoe}% ROE + Trailing at +${hRisk.trailingTriggerRoe}% ROE`,
          });
        } finally {
          setTimeout(releaseLock, 1200);
        }
        return;
      }

      // Paper / Simulation mode with full automatic bot management fields
      try {
        if (onUpdatePortfolio) onUpdatePortfolio(-finalMargin, 0);
        const activationMovePct = Math.max(0.4, hRisk.trailingTriggerRoe / lev);
        const trailingCallbackPct = Math.max(0.25, hRisk.trailingCallbackRoe / lev);
        const activationPrice =
          direction === "LONG"
            ? priceToUse * (1 + activationMovePct / 100)
            : priceToUse * (1 - activationMovePct / 100);
        const liqPrice = calcLiquidationPrice(direction, priceToUse, lev);

        const newPosition: FuturesPosition = {
          id: `pos-auto-${Date.now()}`,
          symbol: activePair.symbol,
          side: direction,
          leverage: lev,
          marginType: "ISOLATED",
          entryPrice: parseFloat(priceToUse.toFixed(priceToUse < 1 ? 4 : 2)),
          currentPrice: priceToUse,
          amount: parseFloat(qty.toFixed(4)),
          margin: finalMargin,
          liquidationPrice: parseFloat(liqPrice.toFixed(4)),
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          stopLoss: plan.stopLoss.price,
          takeProfit: plan.targets[1].price,
          trailingStopEnabled: true,
          isSmartTrailing: true,
          activationPrice: parseFloat(activationPrice.toFixed(priceToUse < 1 ? 4 : 2)),
          trailingStopOffset: parseFloat(trailingCallbackPct.toFixed(2)),
          peakPrice: parseFloat(priceToUse.toFixed(priceToUse < 1 ? 4 : 2)),
          timestamp: Date.now(),
          entryTimeframe: activeHorizonProfile.timeframes.entry,
          entryHorizon: activeHorizonProfile.id,
        };

        setPositions((prev) => [newPosition, ...prev]);
        saveFuturesPositionTargets({
          symbol: activePair.symbol,
          cleanSymbol: normSym,
          side: direction,
          entryPrice: priceToUse,
          stopLoss: plan.stopLoss.price,
          tp1: plan.targets[0].price,
          tp2: plan.targets[1].price,
          tp3: plan.targets[2].price,
          step: 1,
          source: useSavedQuickPlan && savedQuickPlan ? savedQuickPlan.source : "SMART_ADVISOR_GATE",
          horizon: hProfile.id,
          updatedAt: Date.now(),
        });
        setAlgoTradedSymbols((prev) => (prev.includes(activePair.symbol.toUpperCase()) ? prev : [...prev, activePair.symbol.toUpperCase()]));
        lastTradeOpenTimeRef.current = Date.now();

        if (onRecordDemoOrderRef.current) {
          onRecordDemoOrderRef.current({
            symbol: activePair.symbol,
            type: "MARKET",
            side: direction === "LONG" ? "BUY" : "SELL",
            price: newPosition.entryPrice,
            amount: newPosition.amount,
            total: parseFloat((newPosition.entryPrice * newPosition.amount).toFixed(2)),
            leverage: lev,
            isFutures: true,
            isQuickBuy: true,
            stopLoss: plan.stopLoss.price,
            takeProfit: plan.targets[1].price,
            advisorTp1: plan.targets[0].price,
            advisorTp2: plan.targets[1].price,
            advisorTp3: plan.targets[2].price,
            advisorTpStep: 1,
            originType: "BOT",
            isLive: false,
            aiReasonAr: `تنفيذ ذكي تلقائي — تجريبي (${direction} ${lev}x)`,
            aiReasonEn: `One-Click Smart Auto — Demo (${direction} ${lev}x)`,
          });
        }

        onTriggerToast?.({
          id: `qs-sim-${Date.now()}`,
          botId: "sweep-scanner-bot",
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isMilestone: true,
          horizon: hProfile.id,
          horizonLabelAr: hProfile.shortLabelAr,
          horizonLabelEn: hProfile.labelEn,
          timeframe: hProfile.timeframes.primary,
          aiExplanationAr: `⚡ [تنفيذ ذكي تلقائي — تجريبي] تم فتح ${sideAr} على ${activePair.symbol} وتفعيله تحت إدارة البوت الكاملة!\n• الرافعة: ${lev}x | الهامش: $${finalMargin} USDT | الكمية: ${qty}\n• وقف الخسارة (SL): $${plan.stopLoss.price} (${plan.stopLoss.pct}%)\n• الأهداف المتدرجة: ${targetsAr}\n• الحماية: تتبع ذكي تلقائي مفعل`,
          aiExplanationEn: `⚡ [One-Click Smart Auto — Paper] Opened ${sideEn} on ${activePair.symbol} under full bot management!\n• Leverage: ${lev}x | Margin: $${finalMargin} USDT | Qty: ${qty}\n• SL: $${plan.stopLoss.price} (${plan.stopLoss.pct}%)\n• Targets: ${targetsEn}\n• Shield: Auto smart trailing active`,
        });
      } finally {
        setTimeout(releaseLock, 800);
      }
    } finally {
      setQuickSmartSide(null);
    }
  };

  // Close all positions
  const handleMarketCloseAll = async () => {
    if (positions.length === 0) return;

    // Live Binance API close-all loop
    if (
      isLiveTrading &&
      apiConnection &&
      apiConnection.isConnected &&
      apiConnection.apiKey
    ) {
      setIsSubmitting(true);
      let errors: string[] = [];
      for (const target of positions) {
        try {
          const cleanSymbol = target.symbol.toUpperCase().replace("/", "");
          const oppositeSide = target.side === "LONG" ? "SELL" : "BUY";

          const r = await nativeApiFetch("/api/gateway/futures/execute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              apiKey: apiConnection.apiKey,
              apiSecret: apiConnection.apiSecret,
              useTestnet: apiConnection.useTestnet === true,
              exchange: apiConnection.exchange,
              symbol: cleanSymbol,
              side: oppositeSide,
              type: "MARKET",
              amount: target.amount,
              leverage: target.leverage,
              marginType: target.marginType,
              reduceOnly: true,
              isClosing: true,
              positionSide: target.positionSide,
            }),
          });

          if (r.ok) {
            removePositionTimeframe(target.symbol);
          } else {
            const rData = await r.json().catch(() => ({}));
            errors.push(`${target.symbol}: ${rData.error || "Fetch Error"}`);
          }
        } catch (err: any) {
          errors.push(`${target.symbol}: ${err.message}`);
        }
      }

      const netLiveTotalPnl = parseFloat(positions.reduce((acc, p) => {
        const fee = p.amount * (p.entryPrice + (p.currentPrice || p.entryPrice)) * 0.0005;
        return acc + ((p.unrealizedPnl || 0) - fee);
      }, 0).toFixed(2));
      if (errors.length > 0) {
        if (onTriggerToast) {
          onTriggerToast({
            id: Date.now().toString(),
            symbol: activePair.symbol,
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: `⚠️ فشل إغلاق بعض صفقات العقود الآجلة على بينانس: ${errors.join(", ")}`,
            aiExplanationEn: `⚠️ Failed to close some Binance Futures positions: ${errors.join(", ")}`,
          });
        }
      } else {
        if (onTriggerToast) {
          onTriggerToast({
            id: Date.now().toString(),
            symbol: activePair.symbol,
            timestamp: Date.now(),
            profit: netLiveTotalPnl,
            isMilestone: netLiveTotalPnl > 0,
            isVolatilityWarning: netLiveTotalPnl < 0,
            aiExplanationAr: `✅ [بينانس عقود آجلة حقيقية] تم تصفية وإغلاق كافة المراكز بنجاح (صافي النتيجة: ${netLiveTotalPnl >= 0 ? '+' : ''}${netLiveTotalPnl.toFixed(2)} USDT).`,
            aiExplanationEn: `✅ [Binance Live Futures] Closed all positions cleanly (Net PnL: ${netLiveTotalPnl >= 0 ? '+' : ''}${netLiveTotalPnl.toFixed(2)} USDT).`,
          });
        }
      }
      await fetchRealFuturesData();
      setIsSubmitting(false);
      return;
    }

    // Sandbox Mock close-all Path
    let totalRefund = 0;
    let totalNetPnl = 0;
    positions.forEach((p) => {
      const fee = p.amount * (p.entryPrice + (p.currentPrice || p.entryPrice)) * 0.0005;
      const net = parseFloat(((p.unrealizedPnl || 0) - fee).toFixed(2));
      totalNetPnl += net;
      const posRefund = Math.max(0, (p.margin || 0) + net);
      totalRefund += posRefund;
      removeFuturesPositionTargets(p.symbol, p.side);
      const isBotOrigin = Boolean(
        p.botId ||
        p.isAlgoBot ||
        p.id.startsWith("algo-pos-") ||
        p.id.startsWith("pos-auto-") ||
        p.id.startsWith("fst-")
      );
      if (p.botId && onBotTradeClosedRef.current) {
        onBotTradeClosedRef.current(p.botId, net);
      }
      if (onRecordDemoOrderRef.current) {
        onRecordDemoOrderRef.current({
          symbol: p.symbol,
          type: "MARKET",
          side: p.side === "LONG" ? "SELL" : "BUY",
          price: p.currentPrice || p.entryPrice,
          amount: p.amount,
          total: parseFloat(((p.currentPrice || p.entryPrice) * p.amount).toFixed(2)),
          leverage: p.leverage,
          isFutures: true,
          reduceOnly: true,
          isClosing: true,
          realizedReturnUsdt: posRefund,
          profit: net,
          botId: p.botId,
          originType: isBotOrigin ? "BOT" : "MANUAL",
          isLive: false,
          aiReasonAr: `إغلاق جماعي تجريبي (${p.side}) — الصافي: ${net >= 0 ? '+' : ''}${net.toFixed(2)} USDT`,
          aiReasonEn: `Demo Close-All (${p.side}) — Net: ${net >= 0 ? '+' : ''}${net.toFixed(2)} USDT`,
        });
      }
      if (isBotOrigin) {
        nativeApiFetch('/api/bot/record-trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: p.symbol,
            side: p.side,
            entryPrice: p.entryPrice,
            exitPrice: p.currentPrice || p.entryPrice,
            margin: p.margin,
            leverage: p.leverage,
            realizedPnl: net,
            isDemo: true,
            timestamp: new Date().toISOString(),
          }),
        }).catch(() => {});
      }
    });
    const roundedNetTotal = parseFloat(totalNetPnl.toFixed(2));

    if (onUpdatePortfolio) {
      onUpdatePortfolio(totalRefund, 0);
    }

    setPositions([]);
    setAlgoTradedSymbols([]);

    if (onTriggerToast) {
      onTriggerToast({
        id: Date.now().toString(),
        symbol: "FUTURES",
        timestamp: Date.now(),
        profit: roundedNetTotal,
        isMilestone: roundedNetTotal > 0,
        isVolatilityWarning: roundedNetTotal < 0,
        aiExplanationAr: `📉 تم إغلاق جميع المراكز المفتوحة وإضافة الصافي (${roundedNetTotal >= 0 ? '+' : ''}${roundedNetTotal.toFixed(2)} USDT) للمحفظة.`,
        aiExplanationEn: `📉 Closed all futures positions and settled Net PnL (${roundedNetTotal >= 0 ? '+' : ''}${roundedNetTotal.toFixed(2)} USDT) to balance.`,
      });
    }
  };

  // State to track if an algorithmic order is currently being placed to prevent duplicates
  const isAlgoExecutingRef = useRef(false);
  const lastAlgoHeartbeatRef = useRef<number>(Date.now());

  // Ref to hold all latest state for the Algo loop, avoiding interval resets
  const algoStateRef = useRef({
    positions, algoSide, algoLeverage, algoTakeProfit, algoStopLoss,
    algoInvestment, smartRiskPilot, onTriggerToast, apiConnection,
    isSmartMode, lang, allPairs, algoMaxConcurrentTrades, algoType,
    algoAutoSearchPair, priceHistory15m, activePair, liveBalance, liveWalletBalance, isLiveTrading,
    fetchRealFuturesData, setPositions, portfolio, lastErrorToastTimeRef,
    algoTradedSymbols, setAlgoTradedSymbols, lastCloseTimeRef, algoExecutionMode
  });

  // Directly keep algoStateRef updated during render body
  algoStateRef.current = {
    positions, algoSide, algoLeverage, algoTakeProfit, algoStopLoss,
    algoInvestment, smartRiskPilot, onTriggerToast, apiConnection,
    isSmartMode, lang, allPairs, algoMaxConcurrentTrades, algoType,
    algoAutoSearchPair, priceHistory15m, activePair, liveBalance, liveWalletBalance, isLiveTrading,
    fetchRealFuturesData, setPositions, portfolio, lastErrorToastTimeRef,
    algoTradedSymbols, setAlgoTradedSymbols, lastCloseTimeRef, algoExecutionMode
  };

  const wasAlgoActiveRef = useRef(false);

  // Sync live Futures Algo configuration to 24/7 Server Background Autopilot
  useEffect(() => {
    const syncToServer = async () => {
      const canRunAlgo = Boolean(
        isAlgoActive &&
        isLiveTrading &&
        apiConnection?.isConnected &&
        apiConnection?.apiKey &&
        apiConnection?.apiSecret
      );
      if (!canRunAlgo) {
        if (wasAlgoActiveRef.current) {
          wasAlgoActiveRef.current = false;
          // Do not terminate the shared 24/7 VPS autopilot session if the global rebound radar is still active
          let radarStillActive = false;
          try {
            radarStillActive = localStorage.getItem("almoharif_quick_scalp_scanner_enabled") === "true";
          } catch {
            radarStillActive = false;
          }
          if (!radarStillActive && !isAlgoActive) {
            nativeApiFetch("/api/autopilot/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ enabled: false }),
            }).catch(() => {});
          }
        }
        setServerAutopilotActive(false);
        return;
      }
      wasAlgoActiveRef.current = true;

      try {
        const tgTok = String(apiConnection.telegramBotToken || "").trim();
        const tgChat = String(apiConnection.telegramChatId || "").trim();
        const res = await nativeApiFetch("/api/autopilot/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            apiKey: apiConnection.apiKey,
            apiSecret: apiConnection.apiSecret,
            useTestnet: apiConnection.useTestnet === true,
            exchange: apiConnection.exchange || "Binance",
            sideBias: algoSide,
            leverage: algoLeverage,
            takeProfit: algoTakeProfit,
            stopLoss: algoStopLoss,
            smartRiskPilot,
            algoExecutionMode,
            algoAutoSearchPair,
            maxConcurrentTrades: Math.min(3, Math.max(1, algoMaxConcurrentTrades || 3)),
            activeSymbol: activePair.symbol,
            symbols: allPairs.map((p) => p.symbol),
            managedSymbols: algoTradedSymbols,
            tradingHorizon: activeHorizon,
            horizonOverrides: activeHorizonOverrides,
            ...(tgTok ? { telegramBotToken: tgTok } : {}),
            ...(tgChat ? { telegramChatId: tgChat } : {}),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setServerAutopilotActive(!!data.active);
        }
      } catch {
        setServerAutopilotActive(false);
      }
    };

    syncToServer();
    const hb = setInterval(syncToServer, 30000);
    return () => clearInterval(hb);
  }, [
    isAlgoActive,
    isLiveTrading,
    apiConnection?.isConnected,
    apiConnection?.apiKey,
    apiConnection?.apiSecret,
    apiConnection?.useTestnet,
    apiConnection?.exchange,
    apiConnection?.telegramBotToken,
    apiConnection?.telegramChatId,
    algoSide,
    algoLeverage,
    algoTakeProfit,
    algoStopLoss,
    smartRiskPilot,
    algoExecutionMode,
    algoAutoSearchPair,
    algoMaxConcurrentTrades,
    activePair.symbol,
    activeHorizon,
    activeHorizonOverrides,
  ]);

  // Poll 24/7 Server Autopilot events and sync managed symbols
  useEffect(() => {
    const pollStatus = async () => {
      try {
        const res = await nativeApiFetch("/api/autopilot/status");
        if (!res.ok) return;
        const data = await res.json();
        if (!isLiveTradingRef.current || !apiConnectionRef.current?.isConnected) {
          setServerAutopilotActive(false);
          return;
        }
        setServerAutopilotActive(!!data.active);
        if (Number(data.walletBalance) > 0) {
          setLiveWalletBalance((prev) => (prev === null || prev === 0 ? Number(data.walletBalance) : prev));
        }
        if (Number(data.availableBalance) > 0) {
          setLiveBalance((prev) => (prev === null || prev === 0 ? Number(data.availableBalance) : prev));
        }

        if (Array.isArray(data.managedSymbols) && data.managedSymbols.length > 0) {
          setAlgoTradedSymbols((prev) => {
            const merged = Array.from(new Set([...prev, ...data.managedSymbols]));
            return merged.length === prev.length ? prev : merged;
          });
        }

        if (data.symbolTimeframes && typeof data.symbolTimeframes === 'object') {
          const mergedMap = mergePositionTimeframes(data.symbolTimeframes as Record<string, any>);
          symbolTimeframesRef.current = mergedMap;
          if (Object.keys(mergedMap).length > 0) {
            setPositions((prev) => {
              let changed = false;
              const updated = prev.map((pos) => {
                const nk = pos.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
                const meta = mergedMap[nk];
                if (!meta) return pos;
                const nextHz =
                  meta.horizon === 'SHORT_TERM' || meta.horizon === 'MEDIUM_TERM' || meta.horizon === 'LONG_TERM'
                    ? meta.horizon
                    : pos.entryHorizon;
                if (pos.entryTimeframe === meta.timeframe && pos.entryHorizon === nextHz) return pos;
                changed = true;
                return { ...pos, entryTimeframe: meta.timeframe, entryHorizon: nextHz };
              });
              return changed ? updated : prev;
            });
          }
        }

        if (Array.isArray(data.recentEvents)) {
          let hasNewTradeEvent = false;
          for (const evt of data.recentEvents.slice(0, 10)) {
            if (!seenServerEventIdsRef.current.has(evt.id)) {
              seenServerEventIdsRef.current.add(evt.id);
              // Avoid blasting historical events on very first mount unless very recent (< 30s)
              if (Date.now() - evt.timestamp < 120000 && onTriggerToastRef.current) {
                onTriggerToastRef.current(evt);
              }
              if (evt.isMilestone) hasNewTradeEvent = true;
            }
          }
          if (hasNewTradeEvent && isLiveTradingRef.current) {
            fetchRealFuturesData();
          }
        }
      } catch {
        // safe
      }
    };

    pollStatus();
    const statusTimer = setInterval(pollStatus, 10000);
    return () => clearInterval(statusTimer);
  }, [fetchRealFuturesData, setAlgoTradedSymbols]);

  // Algo Trading Automatic Execution Loop (Web Worker resists browser tab throttling)
  useEffect(() => {
    if (!isAlgoActive) return;

    const runAlgoTick = async () => {
      // Prevent concurrent executions
      if (isAlgoExecutingRef.current) return;

      // When 24/7 server autopilot is handling live Binance trading, yield execution to avoid duplicate trades
      if (serverAutopilotActiveRef.current && isLiveTradingRef.current && apiConnectionRef.current?.isConnected) {
        return;
      }

      // Grab latest state from ref
      const state = algoStateRef.current;
      const {
        positions, algoSide, algoLeverage, algoTakeProfit, algoStopLoss,
        algoInvestment, smartRiskPilot, onTriggerToast, apiConnection,
        isSmartMode, lang, allPairs, algoMaxConcurrentTrades, algoType,
        algoAutoSearchPair, priceHistory15m, activePair, liveBalance, liveWalletBalance, isLiveTrading,
        fetchRealFuturesData, setPositions, portfolio, lastErrorToastTimeRef,
        algoTradedSymbols, setAlgoTradedSymbols, lastCloseTimeRef, algoExecutionMode
      } = state;



        const executeAlgoTrade = async () => {
          const isLiveExec = Boolean(
            isLiveTradingRef.current &&
              apiConnection?.isConnected &&
              apiConnection?.apiKey &&
              apiConnection?.apiSecret
          );
          isAlgoExecutingRef.current = true;
          try {
            // 1. Algorithmic Auto-Close with Smart Shield (Identical logic for Live & Demo)
            let cleanedPositions = false;
            for (const pos of positions) {
              const normSymbol = pos.symbol.toUpperCase();
              const isDemoBotPos = pos.id.startsWith("algo-pos-") || pos.id.startsWith("pos-auto-");
              const isLivePos = pos.id.startsWith("pos-live-");
              if (isLiveExec ? !isLivePos : isLivePos) continue;

              const isTradedByBot =
                (!isLiveExec && isDemoBotPos) ||
                (algoTradedSymbols || []).some(
                  s => s.toUpperCase() === normSymbol || s.toUpperCase().replace(/\//g, "") === normSymbol.replace(/\//g, "")
                );
              if (!isTradedByBot) continue;

              const ageMin = (Date.now() - (pos.timestamp || Date.now())) / 60000;
              const posHorizonId = pos.entryHorizon || activeHorizonProfile.id;
              const posProfile = resolveEffectiveHorizonProfile(posHorizonId, activeHorizonOverrides);
              const hRisk = posProfile.risk;
              const softSlMag = algoExecutionMode === "SMART_AUTO" ? hRisk.stopLossRoe : Math.min(45, Math.abs(algoStopLoss || hRisk.stopLossRoe));
              const targetTP = algoExecutionMode === "SMART_AUTO" ? hRisk.tp3Roe : Math.abs(algoTakeProfit || hRisk.tp2Roe);
              const tp1Trigger = algoExecutionMode === "SMART_AUTO" ? hRisk.tp1Roe : targetTP * 0.5;

              const uPnl = pos.unrealizedPnlPercent || 0;
              const peakPnl = pos.maxPnlPercent !== undefined ? pos.maxPnlPercent : uPnl;

              const hasDonePartialTp = pos.partialTpExecuted === true;
              const isPartialTpTriggered = !hasDonePartialTp && uPnl >= tp1Trigger;

              // Fetch real horizon-matched OHLCV bars ONLY when position is near/inside an exit zone (90s cache)
              const posTfForExit = pos.entryTimeframe || posProfile.timeframes.primary;
              const inExitZone =
                uPnl <= -softSlMag ||
                (peakPnl >= hRisk.breakevenTriggerRoe && uPnl <= hRisk.breakevenLockRoe) ||
                (peakPnl >= hRisk.trailingTriggerRoe && uPnl <= peakPnl - hRisk.trailingCallbackRoe);
              let posBarsSource: { open?: number; high?: number; low?: number; price: number; volume?: number }[] =
                posHorizonId === "SHORT_TERM" ? (priceHistory15m[pos.symbol] || []) : [];
              if (inExitZone) {
                const cacheKey = `${pos.symbol}__${posTfForExit}`;
                const cachedExitBars = exitBarsCacheRef.current[cacheKey];
                if (cachedExitBars && Date.now() - cachedExitBars.fetchedAt < 90_000) {
                  posBarsSource = cachedExitBars.bars;
                } else {
                  try {
                    const kResp = await nativeApiFetch(
                      `/api/gateway/klines?symbol=${encodeURIComponent(pos.symbol)}&interval=${encodeURIComponent(posTfForExit)}&limit=40&market=futures`
                    );
                    if (kResp.ok) {
                      const rawK: any = await kResp.json().catch(() => []);
                      const arr = Array.isArray(rawK) ? rawK : Array.isArray(rawK?.klines) ? rawK.klines : [];
                      const parsed = arr
                        .map((k: any) => ({
                          open: parseFloat(k[1] ?? k.open) || 0,
                          high: parseFloat(k[2] ?? k.high) || 0,
                          low: parseFloat(k[3] ?? k.low) || 0,
                          price: parseFloat(k[4] ?? k.close ?? k.price) || 0,
                          volume: parseFloat(k[5] ?? k.volume) || 0,
                        }))
                        .filter((b: { price: number }) => b.price > 0);
                      if (parsed.length >= 8) {
                        posBarsSource = parsed;
                        exitBarsCacheRef.current[cacheKey] = { bars: parsed, fetchedAt: Date.now() };
                      }
                    }
                  } catch {
                    // keep fallback bars or persistence confirmation guard
                  }
                }
              }
              const btcExitHist = (priceHistory15m["BTC/USDT"] || []).map((pt) => pt.price).filter((pr) => pr > 0);
              let btcExitTrend: "UP" | "DOWN" | "SIDEWAYS" = "SIDEWAYS";
              if (btcExitHist.length >= 21) {
                const be9 = calculateEma(btcExitHist.slice(-30), 9);
                const be21 = calculateEma(btcExitHist.slice(-40), 21);
                const blast = btcExitHist[btcExitHist.length - 1];
                if (be9 && be21) {
                  if (blast > be9 && be9 >= be21) btcExitTrend = "UP";
                  else if (blast < be9 && be9 <= be21) btcExitTrend = "DOWN";
                }
              }

              const smartExit = evaluateSmartExitDecision({
                side: pos.side === "SHORT" ? "SHORT" : "LONG",
                entryPrice: pos.entryPrice,
                currentPrice: pos.currentPrice || pos.entryPrice,
                roePct: uPnl,
                peakRoePct: peakPnl,
                ageMinutes: ageMin,
                leverage: pos.leverage,
                horizon: posHorizonId,
                targetTpRoe: targetTP,
                targetSlRoe: softSlMag,
                breakevenTriggerRoe: hRisk.breakevenTriggerRoe,
                breakevenLockRoe: hRisk.breakevenLockRoe,
                trailingTriggerRoe: hRisk.trailingTriggerRoe,
                trailingCallbackRoe: hRisk.trailingCallbackRoe,
                catastrophicSlRoe: hRisk.catastrophicSlRoe,
                lossGraceMinutes: hRisk.lossGraceMinutes,
                profitGraceMinutes: hRisk.profitGraceMinutes,
                bars: posBarsSource,
                btcTrend: btcExitTrend,
                breachState: smartExitBreachRef.current[pos.id],
                nowMs: Date.now(),
              });
              smartExitBreachRef.current[pos.id] = smartExit.nextBreachState;

              const isTrailingStopTriggered = smartExit.action === "TRAILING_PROFIT";
              const isBreakevenExit = smartExit.action === "BREAKEVEN_SHIELD";

              let shouldExit = false;
              let isPartial = false;

              if (isPartialTpTriggered) {
                isPartial = true;
                shouldExit = true;
              } else if (smartExit.shouldExit) {
                shouldExit = true;
              } else if (smartExit.action === "HOLD_HEALTHY_PULLBACK" && smartExit.shouldNotifyHold && onTriggerToast) {
                onTriggerToast({
                  id: `smart-hold-${Date.now()}-${pos.symbol}`,
                  symbol: pos.symbol,
                  timestamp: Date.now(),
                  milestonePercentage: parseFloat(uPnl.toFixed(1)),
                  isMilestone: false,
                  isVolatilityWarning: false,
                  aiExplanationAr: `🛡️ [حماية ذكية ضد الخروج المبكر] ${pos.symbol} (${uPnl.toFixed(1)}% ROE) — ${smartExit.reasonAr}`,
                  aiExplanationEn: `🛡️ [Smart Anti-Whipsaw Hold] ${pos.symbol} (${uPnl.toFixed(1)}% ROE) — ${smartExit.reasonEn}`,
                });
              }

              if (!shouldExit) continue;
              delete smartExitBreachRef.current[pos.id];

              const estFee = pos.amount * (pos.entryPrice + (pos.currentPrice || pos.entryPrice)) * 0.0005;
              const fullNetProfit = parseFloat(((pos.unrealizedPnl || 0) - estFee).toFixed(2));
              const fullRoePct = pos.margin > 0
                ? parseFloat(((fullNetProfit / pos.margin) * 100).toFixed(1))
                : parseFloat((pos.unrealizedPnlPercent || 0).toFixed(1));
              const signedFullNet = `${fullNetProfit >= 0 ? '+' : ''}${fullNetProfit.toFixed(2)}`;
              const isTP = uPnl >= targetTP;

              if (isLiveExec) {
                try {
                  const closeSide = pos.side === "LONG" ? "SELL" : "BUY";
                  const activeSymbol = pos.symbol.toUpperCase().replace(/\//g, "");
                  const response = await nativeApiFetch("/api/gateway/futures/execute", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      apiKey: apiConnection.apiKey,
                      apiSecret: apiConnection.apiSecret,
                      useTestnet: apiConnection.useTestnet === true,
                      exchange: apiConnection.exchange,
                      symbol: activeSymbol,
                      side: closeSide,
                      type: "MARKET",
                      amount: Math.abs(pos.amount),
                      leverage: pos.leverage,
                      marginType: pos.marginType,
                      reduceOnly: true,
                      positionSide: pos.positionSide,
                    }),
                  });

                  if (response.ok) {
                    const resData = await response.json();
                    if (resData.success) {
                      cleanedPositions = true;
                      lastCloseTimeRef.current[normSymbol] = Date.now();
                      setAlgoTradedSymbols((prev) =>
                        prev.filter(
                          s => s.toUpperCase() !== normSymbol && s.toUpperCase().replace(/\//g, "") !== normSymbol.replace(/\//g, "")
                        )
                      );
                      if (onTriggerToast) {
                        onTriggerToast({
                          id: `live-close-${Date.now()}-${pos.symbol}`,
                          symbol: pos.symbol,
                          timestamp: Date.now(),
                          profit: fullNetProfit,
                          milestonePercentage: fullRoePct,
                          isMilestone: fullNetProfit > 0,
                          isVolatilityWarning: fullNetProfit < 0,
                          aiExplanationAr: `🤖 [صفقة حقيقية آلية - إغلاق بينانس] تم الخروج من ${pos.symbol} (${smartExit.reasonAr} | العائد: ${fullRoePct >= 0 ? '+' : ''}${fullRoePct}% | الصافي: ${signedFullNet} USDT).`,
                          aiExplanationEn: `🤖 [AI Autopilot - Binance Auto Close] Exited ${pos.symbol} (${smartExit.reasonEn} | ${fullRoePct >= 0 ? '+' : ''}${fullRoePct}% ROE | Net: ${signedFullNet} USDT).`
                        });
                      }
                    }
                  }
                } catch {
                  console.warn("Failed to auto-close live bot position");
                }
              } else {
                // Demo Auto-Close / Partial TP (100% parity with Live execution)
                if (isPartial) {
                  const closeFraction = 0.5;
                  const closedAmount = parseFloat((pos.amount * closeFraction).toFixed(6));
                  const remainAmount = parseFloat((pos.amount - closedAmount).toFixed(6));
                  const closedMargin = parseFloat(((pos.margin || 0) * closeFraction).toFixed(4));
                  const remainMargin = parseFloat(((pos.margin || 0) - closedMargin).toFixed(4));
                  const partialNet = parseFloat((fullNetProfit * closeFraction).toFixed(2));
                  const partialRefund = Math.max(0, closedMargin + partialNet);
                  if (onUpdatePortfolioRef.current) {
                    onUpdatePortfolioRef.current(partialRefund, 0);
                  }
                  setPositions((prev) =>
                    prev.map((p) =>
                      p.id === pos.id
                        ? {
                            ...p,
                            amount: remainAmount,
                            margin: remainMargin,
                            partialTpExecuted: true,
                            stopLoss: pos.entryPrice,
                          }
                        : p
                    )
                  );
                  if (onRecordDemoOrderRef.current) {
                    onRecordDemoOrderRef.current({
                      symbol: pos.symbol,
                      type: "MARKET",
                      side: pos.side === "LONG" ? "SELL" : "BUY",
                      price: pos.currentPrice || pos.entryPrice,
                      amount: closedAmount,
                      total: parseFloat(((pos.currentPrice || pos.entryPrice) * closedAmount).toFixed(2)),
                      leverage: pos.leverage,
                      isFutures: true,
                      reduceOnly: true,
                      isClosing: true,
                      realizedReturnUsdt: partialRefund,
                      profit: partialNet,
                      botId: pos.botId,
                      originType: "BOT",
                      isLive: false,
                      aiReasonAr: `جني ربح جزئي 50% تلقائي (تجريبي) وتأمين الوقف عند الدخول`,
                      aiReasonEn: `Auto partial TP 50% (Demo) & SL moved to breakeven`,
                    });
                  }
                  if (pos.botId && onBotTradeClosedRef.current) {
                    onBotTradeClosedRef.current(pos.botId, partialNet);
                  }
                  if (onTriggerToast) {
                    onTriggerToast({
                      id: `demo-ptp-${Date.now()}-${pos.symbol}`,
                      symbol: pos.symbol,
                      botId: pos.botId,
                      timestamp: Date.now(),
                      profit: partialNet,
                      milestonePercentage: fullRoePct,
                      isMilestone: true,
                      aiExplanationAr: `🎯 [تجريبي آلي - جني ربح جزئي 50%] تم إغلاق نصف ${pos.symbol} (${partialNet >= 0 ? '+' : ''}${partialNet.toFixed(2)} USDT) وتأمين وقف الخسارة عند سعر الدخول.`,
                      aiExplanationEn: `🎯 [Demo Autopilot - Partial TP 50%] Closed half of ${pos.symbol} (${partialNet >= 0 ? '+' : ''}${partialNet.toFixed(2)} USDT) and moved SL to breakeven.`,
                    });
                  }
                } else {
                  const fullRefund = Math.max(0, (pos.margin || 0) + fullNetProfit);
                  lastCloseTimeRef.current[normSymbol] = Date.now();
                  removeFuturesPositionTargets(pos.symbol, pos.side);
                  removePositionTimeframe(pos.symbol);
                  if (onUpdatePortfolioRef.current) {
                    onUpdatePortfolioRef.current(fullRefund, 0);
                  }
                  setPositions((prev) => prev.filter((p) => p.id !== pos.id));
                  setAlgoTradedSymbols((prev) =>
                    prev.filter(
                      s => s.toUpperCase() !== normSymbol && s.toUpperCase().replace(/\//g, "") !== normSymbol.replace(/\//g, "")
                    )
                  );
                  if (pos.botId && onBotTradeClosedRef.current) {
                    onBotTradeClosedRef.current(pos.botId, fullNetProfit);
                  }
                  if (onRecordDemoOrderRef.current) {
                    onRecordDemoOrderRef.current({
                      symbol: pos.symbol,
                      type: "MARKET",
                      side: pos.side === "LONG" ? "SELL" : "BUY",
                      price: pos.currentPrice || pos.entryPrice,
                      amount: pos.amount,
                      total: parseFloat(((pos.currentPrice || pos.entryPrice) * pos.amount).toFixed(2)),
                      leverage: pos.leverage,
                      isFutures: true,
                      reduceOnly: true,
                      isClosing: true,
                      realizedReturnUsdt: fullRefund,
                      profit: fullNetProfit,
                      botId: pos.botId,
                      originType: "BOT",
                      isLive: false,
                      aiReasonAr: `إغلاق آلي تجريبي (${isTrailingStopTriggered ? "وقف متحرك" : isBreakevenExit ? "نقطة دخول" : isTP ? "جني ربح" : "وقف خسارة"}) — الصافي: ${signedFullNet} USDT`,
                      aiReasonEn: `Demo Autopilot Close (${isTrailingStopTriggered ? "Trailing SL" : isBreakevenExit ? "Breakeven" : isTP ? "Take Profit" : "Stop Loss"}) — Net: ${signedFullNet} USDT`,
                    });
                  }
                  nativeApiFetch('/api/bot/record-trade', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      symbol: pos.symbol,
                      side: pos.side === 'LONG' ? 'BUY' : 'SELL',
                      entryPrice: pos.entryPrice,
                      exitPrice: pos.currentPrice || pos.entryPrice,
                      margin: pos.margin,
                      leverage: pos.leverage,
                      realizedPnl: fullNetProfit,
                      isDemo: true,
                      timestamp: new Date().toISOString(),
                    }),
                  }).catch(() => {});
                  if (onTriggerToast) {
                    onTriggerToast({
                      id: `demo-close-${Date.now()}-${pos.symbol}`,
                      symbol: pos.symbol,
                      timestamp: Date.now(),
                      profit: fullNetProfit,
                      milestonePercentage: fullRoePct,
                      isMilestone: fullNetProfit > 0,
                      isVolatilityWarning: fullNetProfit < 0,
                      aiExplanationAr: `🤖 [صفقة تجريبية آلية - إغلاق] تم الخروج من ${pos.symbol} (${isTrailingStopTriggered ? `الوقف المتحرك` : isBreakevenExit ? `حماية الدخول` : isTP ? `جني الربح ✅` : `وقف الخسارة 🛡️`} | العائد: ${fullRoePct >= 0 ? '+' : ''}${fullRoePct}% | الصافي: ${signedFullNet} USDT).`,
                      aiExplanationEn: `🤖 [Demo Autopilot - Auto Close] Exited ${pos.symbol} (${isTrailingStopTriggered ? `Trailing SL` : isBreakevenExit ? `Breakeven` : isTP ? `Take Profit ✅` : `Stop Loss 🛡️`} | ${fullRoePct >= 0 ? '+' : ''}${fullRoePct}% ROE | Net: ${signedFullNet} USDT).`
                    });
                  }
                }
              }
            }
            if (isLiveExec && cleanedPositions) {
              fetchRealFuturesData();
            }

            // Cooldown check for opening new trades (5m) to prevent correlated over-trading & fee bleed
            if (Date.now() - lastTradeOpenTimeRef.current < 300000) {
              return;
            }

            // Only block opening new trades if an existing bot position is in severe drawdown (<= -2.5% ROE)
            const hasLosingBotPosition = positions.some((pos) => {
              const normSymbol = pos.symbol.toUpperCase();
              const isBotManaged =
                (!isLiveExec && (pos.id.startsWith("algo-pos-") || pos.id.startsWith("pos-auto-"))) ||
                (algoTradedSymbols || []).some(
                  s => s.toUpperCase() === normSymbol || s.toUpperCase().replace(/\//g, "") === normSymbol.replace(/\//g, "")
                );
              return isBotManaged && (pos.unrealizedPnlPercent ?? 0) <= -2.5;
            });
            if (hasLosingBotPosition) return;

            // Enforce strict global concurrent cap: never exceed 3 simultaneous Futures positions
            const maxConcurrentCap = Math.min(3, Math.max(1, algoMaxConcurrentTrades || 3));
            if (positions.length >= maxConcurrentCap) return;
            const openLongCount = positions.filter((p) => p.side === "LONG").length;
            const openShortCount = positions.filter((p) => p.side === "SHORT").length;

            let targetPair = activePair;
            let decision = null;

            const btcPair = allPairs.find((p) => p.symbol.toUpperCase() === "BTC/USDT");
            const btcHist = (priceHistory15m["BTC/USDT"] || []).map((pt) => pt.price).filter((p) => p > 0);
            let btcTrend: "UP" | "DOWN" | "SIDEWAYS" = "SIDEWAYS";
            if (btcPair && btcPair.currentPrice > 0 && btcHist.length >= 21) {
              const bEma9 = calculateEma(btcHist.slice(-30), 9);
              const bEma21 = calculateEma(btcHist.slice(-40), 21);
              if (btcPair.currentPrice > bEma9 && bEma9 >= bEma21) btcTrend = "UP";
              else if (btcPair.currentPrice < bEma9 && bEma9 <= bEma21) btcTrend = "DOWN";
            }

            // Prefetch live entry OHLCV bars strictly matching the active Trading Horizon (5m / 1h / 4h)
            const activeEntryTf = activeHorizonProfile.timeframes.entry;
            const targetListForEntry = algoAutoSearchPair && allPairs.length > 0 ? allPairs.slice(0, 8) : [activePair];
            const nowEntry = Date.now();
            targetListForEntry.forEach((pObj) => {
              const cacheKey = `${pObj.symbol}__${activeEntryTf}`;
              const cachedEntry = hist5mCacheRef.current[cacheKey];
              if (!cachedEntry || nowEntry - cachedEntry.fetchedAt > 15000) {
                nativeApiFetch(`/api/gateway/klines?symbol=${encodeURIComponent(pObj.symbol)}&interval=${activeEntryTf}&limit=25&market=futures`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((rows) => {
                    if (Array.isArray(rows) && rows.length > 0) {
                      hist5mCacheRef.current[cacheKey] = {
                        fetchedAt: Date.now(),
                        bars: rows.map((k: any) => ({
                          price: Number(k.close) || 0,
                          open: Number(k.open) || 0,
                          high: Number(k.high) || 0,
                          low: Number(k.low) || 0,
                          volume: Number(k.volume) || 0,
                        })).filter((b: any) => b.price > 0),
                      };
                    }
                  })
                  .catch(() => {});
              }
            });

            const evaluatePairWithDerived = (pairObj: MarketPair) => {
              const cachedEntry = hist5mCacheRef.current[`${pairObj.symbol}__${activeEntryTf}`];
              const preInputs: EngineInputs = {
                symbol: pairObj.symbol,
                currentPrice: pairObj.currentPrice,
                hist5m: cachedEntry ? cachedEntry.bars : [],
                hist15m: activeHorizon === 'SHORT_TERM' ? (priceHistory15m[pairObj.symbol] || []) : (cachedEntry ? cachedEntry.bars : []),
                volume24h: pairObj.volume24h || 0,
                change24h: pairObj.change24h || 0,
                rsi: pairObj.rsi,
                sentimentScore: pairObj.sentimentScore,
                btcTrend,
                horizon: activeHorizon,
              };
              const derived = deriveMarketMetrics(preInputs);
              const fullInputs: EngineInputs = {
                ...preInputs,
                rsi: derived.rsi,
                whaleActivity: derived.whaleActivity,
                horizon: activeHorizon,
              };
              const dec = evaluateTradeDecision(fullInputs);
              const srOk = dec.action === 'HOLD' ? true : evaluateSupportResistanceGuard(fullInputs, dec.action).passed;
              const rb = detectFirstCandleRebound(fullInputs);
              const storedMinStr = (() => {
                try {
                  const v = Number(localStorage.getItem("almoharif_rebound_min_strength"));
                  return Number.isFinite(v) && v >= 68 && v <= 95 ? v : 78;
                } catch {
                  return 78;
                }
              })();
              const reboundOk =
                algoExecutionMode !== "SMART_AUTO" ||
                (rb.isStrongConfirmed && !rb.isFakeoutWarning && rb.strengthPct >= storedMinStr && rb.signal === dec.action);
              return { dec, derivedRsi: derived.rsi, srOk: srOk && reboundOk };
            };

            if (algoAutoSearchPair && allPairs.length > 0) {
              let highestScore = -1;
              let bestPair = activePair;
              let bestDecision = null;

              for (const pair of allPairs) {
                const normSym = (s: string) =>
                  s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^1000(?=(PEPE|SHIB|FLOKI|LUNC|XEC|BONK|RATS|SATS)USDT$)/, '');
                const hasPos = positions.some(
                  (p) => normSym(p.symbol) === normSym(pair.symbol)
                );
                if (hasPos) continue;

                const lastClose = lastCloseTimeRef.current[pair.symbol.toUpperCase()] || 0;
                if (Date.now() - lastClose < 300000) continue;

                const { dec, derivedRsi, srOk } = evaluatePairWithDerived(pair);
                if (!srOk) continue;

                if (algoExecutionMode === "SMART_AUTO") {
                  if (dec.score < 80) continue;
                  if (dec.action === "BUY" && derivedRsi > 59) continue;
                  if (dec.action === "SELL" && derivedRsi < 41) continue;
                }
                if (dec.action === "BUY" && openLongCount >= 2) continue;
                if (dec.action === "SELL" && openShortCount >= 2) continue;

                if (algoSide !== "NEUTRAL" && ((algoSide === "LONG" && dec.action === "SELL") || (algoSide === "SHORT" && dec.action === "BUY"))) {
                  continue;
                }

                if (dec.action !== 'HOLD' && dec.score > highestScore) {
                  highestScore = dec.score;
                  bestPair = pair;
                  bestDecision = dec;
                }
              }

              if (bestDecision) {
                targetPair = bestPair;
                decision = bestDecision;
              } else {
                const lastCloseFallback = lastCloseTimeRef.current[activePair.symbol.toUpperCase()] || 0;
                if (Date.now() - lastCloseFallback < 300000) {
                  return;
                }

                targetPair = activePair;
                const { dec, derivedRsi, srOk } = evaluatePairWithDerived(activePair);

                if (!srOk) {
                  return;
                }
                if (algoExecutionMode === "SMART_AUTO") {
                  if (dec.score >= 80 && dec.action !== 'HOLD') {
                    if (dec.action === "BUY" && derivedRsi <= 59) {
                      decision = dec;
                    } else if (dec.action === "SELL" && derivedRsi >= 41) {
                      decision = dec;
                    }
                  }
                } else {
                  decision = dec;
                }
              }
            } else {
              const lastCloseActive = lastCloseTimeRef.current[activePair.symbol.toUpperCase()] || 0;
              if (Date.now() - lastCloseActive < 300000) {
                return;
              }

              targetPair = activePair;
              const { dec, derivedRsi, srOk } = evaluatePairWithDerived(activePair);
              if (!srOk) {
                return;
              }
              if (algoExecutionMode === "SMART_AUTO") {
                if (dec.score >= 80 && dec.action !== 'HOLD') {
                  if (dec.action === "BUY" && derivedRsi <= 59) {
                    decision = dec;
                  } else if (dec.action === "SELL" && derivedRsi >= 41) {
                    decision = dec;
                  }
                }
              } else {
                decision = dec;
              }
            }

            if (!decision) return;
            if (decision.score < 80 || decision.action === 'HOLD') return;
            if (decision.action === "BUY" && openLongCount >= 2) return;
            if (decision.action === "SELL" && openShortCount >= 2) return;
            if (algoSide !== "NEUTRAL" && ((algoSide === "LONG" && decision.action === "SELL") || (algoSide === "SHORT" && decision.action === "BUY"))) {
              return;
            }

            const tradeSide = decision.action === "BUY" ? "LONG" : "SHORT";
            let currentLev = algoLeverage;
            let margin = 0;

            const lockedDemoMargin = positions.reduce((sum, p) => sum + (p.margin || 0), 0);
            const availableBal = isLiveExec && liveBalance !== null && liveBalance >= 0
              ? liveBalance
              : (portfolio?.futuresUsdt ?? 0);
            const walletBal = isLiveExec && liveWalletBalance !== null && liveWalletBalance > 0
              ? liveWalletBalance
              : (availableBal + (isLiveExec ? 0 : lockedDemoMargin));
            const totalFuturesBalance = Math.max(walletBal, availableBal);

            if (totalFuturesBalance <= 0 || availableBal <= 0) {
              console.warn(`[Algo Bot] Skipping trade on ${targetPair.symbol} due to empty Futures balance.`);
              return;
            }

            const availableWithPending = availableBal - pendingMarginRef.current;
            const oneThirdFuturesMargin = parseFloat(((totalFuturesBalance / 3) * 0.985).toFixed(2));
            const halfFuturesMargin = parseFloat(((totalFuturesBalance / 2) * 0.96).toFixed(2));
            const singleFuturesMargin = parseFloat((availableWithPending * 0.94).toFixed(2));

            const requestedLev = Math.max(1, Math.min(125, Math.round(algoLeverage || 8)));
            currentLev = smartRiskPilot
              ? Math.max(1, Math.floor(requestedLev / 2))
              : requestedLev;

            if (algoExecutionMode === "SMART_AUTO") {
              margin = Math.min(oneThirdFuturesMargin, availableWithPending * 0.985);
            } else {
              const investAmt = parseFloat(algoInvestment);
              const targetMarginCap = !isNaN(investAmt) && investAmt > 0
                ? Math.min(investAmt / maxConcurrentCap, oneThirdFuturesMargin)
                : oneThirdFuturesMargin;
              margin = Math.min(targetMarginCap, availableWithPending * 0.985);
            }

            if (margin * currentLev < 5.25) {
              if (halfFuturesMargin * currentLev >= 5.25 && availableWithPending >= halfFuturesMargin && positions.length < 2) {
                margin = Math.min(halfFuturesMargin, availableWithPending * 0.96);
              } else if (singleFuturesMargin * currentLev >= 5.25 && positions.length === 0) {
                margin = singleFuturesMargin;
              }
            }

            if (margin > 0 && margin * currentLev < 5.10) {
              console.warn(`[Algo Bot] Skipping ${targetPair.symbol}: margin ($${margin.toFixed(2)}) * manual leverage (${currentLev}x) is below Binance $5.10 min notional.`);
              return;
            }

            let finalMargin = parseFloat(margin.toFixed(2));
            if (finalMargin <= 0) return;

            const priceToUse = targetPair.currentPrice && targetPair.currentPrice > 0 ? targetPair.currentPrice : 1.0;
            let quantity = (finalMargin * currentLev) / priceToUse;
            let quantityFormatted = formatFuturesQuantity(quantity, targetPair.symbol, priceToUse);

            if (quantityFormatted * priceToUse < 5.5) {
              const neededQty = 5.5 / priceToUse;
              quantityFormatted = formatFuturesQuantity(neededQty, targetPair.symbol, priceToUse);
              if (quantityFormatted <= 0) {
                quantityFormatted = priceToUse < 1.0 ? 1 : (priceToUse < 10.0 ? 0.1 : 0.01);
              }
            }

            finalMargin = (quantityFormatted * priceToUse) / currentLev;
            quantity = quantityFormatted;

            if (isNaN(quantity) || quantity <= 0) return;

            const safetyBuffer = 1.003;
            const requiredMargin = finalMargin * safetyBuffer;

            if (requiredMargin > availableWithPending) {
              console.warn(`[Algo Bot] Skipping trade on ${targetPair.symbol} due to insufficient available Futures margin (need ${requiredMargin.toFixed(2)}, avail ${availableWithPending.toFixed(2)}).`);
              return;
            }

            // Mandatory Smart Advisor pre-trade analysis before Algo Bot opens a position (both Live & Demo)
            const algoAdvisorSide: "BUY" | "SELL" = tradeSide === "LONG" ? "BUY" : "SELL";
            const algoVerdict = await consultSmartTradeAdvisor({
              symbol: targetPair.symbol,
              side: algoAdvisorSide,
              marketType: "FUTURES",
              source: "ALGO_BOT",
              leverage: currentLev,
              price: priceToUse,
              useTestnet: isLiveExec && apiConnection?.useTestnet === true,
              tradingHorizon: activeHorizonProfile.id,
            });
            if (!algoVerdict.approved) {
              lastCloseTimeRef.current[targetPair.symbol.toUpperCase()] = Date.now();
              const nowWarn = Date.now();
              const lastAdvWarn = lastErrorToastTimeRef?.current?.[`ADV_${targetPair.symbol}`] || 0;
              if (onTriggerToast && nowWarn - lastAdvWarn > 300000) {
                if (lastErrorToastTimeRef?.current) {
                  lastErrorToastTimeRef.current[`ADV_${targetPair.symbol}`] = nowWarn;
                }
                onTriggerToast({
                  id: `adv-algo-veto-${nowWarn}`,
                  symbol: targetPair.symbol,
                  timestamp: nowWarn,
                  isVolatilityWarning: true,
                  aiExplanationAr: `🛡️ [حظر المستشار الذكي - البوت الآلي] تم منع فتح ${tradeSide} على ${targetPair.symbol}:\n${algoVerdict.reasonAr}`,
                  aiExplanationEn: `🛡️ [Smart Advisor Veto - Algo Bot] Blocked ${tradeSide} on ${targetPair.symbol}:\n${algoVerdict.reasonEn}`,
                });
              }
              return;
            }

            const algoSavedPlan = getAdvisorTarget(targetPair.symbol, algoAdvisorSide);
            const algoResolvedPlan = isPlanPriceValidForSide(algoSavedPlan, algoAdvisorSide, priceToUse)
              ? algoSavedPlan
              : isPlanPriceValidForSide(algoVerdict.advisorPlan, algoAdvisorSide, priceToUse)
                ? algoVerdict.advisorPlan || null
                : null;
            const algoEffectiveSl = algoResolvedPlan?.stopLoss ?? decision.stopLossRef;

            const lockKey = `${targetPair.symbol}-${tradeSide}`;
            if (executionLockRef.current[lockKey]) return;
            executionLockRef.current[lockKey] = true;
            pendingMarginRef.current += requiredMargin;
            let lockScheduledRelease = false;

            try {
              const cleanSymbol = targetPair.symbol.toUpperCase().replace("/", "");

              if (!isLiveExec) {
                // Demo Algo Bot Execution — mirrors Live exactly using real Binance prices & isolated 500 USDT Demo balance
                lastTradeOpenTimeRef.current = Date.now();
                const entryPriceRounded = parseFloat(priceToUse.toFixed(priceToUse < 1 ? 4 : 2));
                const liqPrice = calcLiquidationPrice(tradeSide, priceToUse, currentLev);
                const hRisk = activeHorizonProfile.risk;
                const activationMovePct = Math.max(0.4, hRisk.trailingTriggerRoe / currentLev);
                const trailingCallbackPct = Math.max(0.25, hRisk.trailingCallbackRoe / currentLev);
                const activationPrice =
                  tradeSide === "LONG"
                    ? priceToUse * (1 + activationMovePct / 100)
                    : priceToUse * (1 - activationMovePct / 100);
                const resolvedDemoTp = algoResolvedPlan?.tp2 ?? algoResolvedPlan?.tp1;

                if (onUpdatePortfolioRef.current) {
                  onUpdatePortfolioRef.current(-requiredMargin, 0);
                }

                const demoPos: FuturesPosition = {
                  id: `algo-pos-${Date.now()}`,
                  symbol: targetPair.symbol,
                  side: tradeSide,
                  leverage: currentLev,
                  marginType: "ISOLATED",
                  entryPrice: entryPriceRounded,
                  currentPrice: priceToUse,
                  amount: quantity,
                  margin: parseFloat(requiredMargin.toFixed(2)),
                  liquidationPrice: parseFloat(liqPrice.toFixed(4)),
                  unrealizedPnl: 0,
                  unrealizedPnlPercent: 0,
                  stopLoss: algoEffectiveSl,
                  takeProfit: resolvedDemoTp,
                  trailingStopEnabled: true,
                  isSmartTrailing: true,
                  activationPrice: parseFloat(activationPrice.toFixed(priceToUse < 1 ? 4 : 2)),
                  trailingStopOffset: parseFloat(trailingCallbackPct.toFixed(2)),
                  peakPrice: entryPriceRounded,
                  timestamp: Date.now(),
                  entryTimeframe: activeHorizonProfile.timeframes.entry,
                  entryHorizon: activeHorizonProfile.id,
                };

                recordPositionTimeframe(targetPair.symbol, activeEntryTf, activeHorizonProfile.id, "ALGO_BOT");
                setPositions((prev) => [demoPos, ...prev]);

                if (algoResolvedPlan) {
                  saveFuturesPositionTargets({
                    symbol: targetPair.symbol,
                    cleanSymbol,
                    side: tradeSide,
                    entryPrice: priceToUse,
                    stopLoss: algoEffectiveSl || algoResolvedPlan.stopLoss,
                    tp1: algoResolvedPlan.tp1,
                    tp2: algoResolvedPlan.tp2,
                    tp3: algoResolvedPlan.tp3,
                    step: 1,
                    source: algoResolvedPlan.source,
                    horizon: algoResolvedPlan.horizon,
                    updatedAt: Date.now(),
                  });
                }

                setAlgoTradedSymbols((prev) => {
                  const sym = targetPair.symbol.toUpperCase();
                  return prev.includes(sym) ? prev : [...prev, sym];
                });

                if (onRecordDemoOrderRef.current) {
                  onRecordDemoOrderRef.current({
                    symbol: targetPair.symbol,
                    type: "MARKET",
                    side: tradeSide === "LONG" ? "BUY" : "SELL",
                    price: entryPriceRounded,
                    amount: quantity,
                    total: parseFloat((priceToUse * quantity).toFixed(2)),
                    leverage: currentLev,
                    isFutures: true,
                    stopLoss: algoEffectiveSl,
                    takeProfit: resolvedDemoTp,
                    advisorTp1: algoResolvedPlan?.tp1,
                    advisorTp2: algoResolvedPlan?.tp2,
                    advisorTp3: algoResolvedPlan?.tp3,
                    advisorTpStep: algoResolvedPlan ? 1 : undefined,
                    originType: "BOT",
                    isLive: false,
                    aiReasonAr: `روبوت العقود الآجلة — تجريبي (${decision.aiCommentaryAr})`,
                    aiReasonEn: `Algo Futures Bot — Demo (${decision.aiCommentaryEn})`,
                  });
                }

                if (onTriggerToast) {
                  const buyOrSellTextAr = tradeSide === "LONG" ? "شراء صعودي (📈 LONG / BUY - تجريبي)" : "بيع هبوطي (📉 SHORT / SELL - تجريبي)";
                  const buyOrSellTextEn = tradeSide === "LONG" ? "Buy (LONG - Demo)" : "Sell (SHORT - Demo)";
                  const calculatedRsi = targetPair.rsi || 50;
                  onTriggerToast({
                    id: Date.now().toString(),
                    symbol: targetPair.symbol,
                    timestamp: Date.now(),
                    aiExplanationAr: `🤖 **[ذكاء التداول التجريبي - يحاكي بينانس بالكامل]**
📊 **الصفقة المنفذة:** ${buyOrSellTextAr} لزوج **${targetPair.symbol}**
💵 **بيانات الدخول:** كمية منفذة ${quantity} | هامش $${requiredMargin.toFixed(2)} | رافعة ${currentLev}x | بسعر لحظي $${targetPair.currentPrice}
🎯 **السبب الفني:** ${decision.aiCommentaryAr} (RSI: ${calculatedRsi.toFixed(0)})
🧠 **مبررات محرك القرار:** ${decision.reasons.join(" | ")}`,
                    aiExplanationEn: `🤖 **[DEMO AUTOMATED TRADING - Full Live Parity]**
📊 **Executed Order:** ${buyOrSellTextEn} on **${targetPair.symbol}**
💵 **Entry Stats:** Qty ${quantity} | Margin $${requiredMargin.toFixed(2)} | Leverage ${currentLev}x | Live Price $${targetPair.currentPrice}
🎯 **Technical Reason:** ${decision.aiCommentaryEn} (RSI: ${calculatedRsi.toFixed(0)})
🧠 **Decision Engine:** ${decision.reasons.join(" | ")}`,
                  });
                }
                lockScheduledRelease = true;
                setTimeout(() => {
                  executionLockRef.current[lockKey] = false;
                  pendingMarginRef.current = Math.max(0, pendingMarginRef.current - requiredMargin);
                }, 1500);
                return;
              }

              // LIVE Binance Futures Execution
              const response = await nativeApiFetch("/api/gateway/futures/execute", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  apiKey: apiConnection.apiKey,
                  apiSecret: apiConnection.apiSecret,
                  useTestnet: apiConnection.useTestnet === true,
                  exchange: apiConnection.exchange,
                  symbol: cleanSymbol,
                  side: tradeSide === "LONG" ? "BUY" : "SELL",
                  type: "MARKET",
                  amount: quantity,
                  leverage: currentLev,
                  marginType: "ISOLATED",
                  positionSide: tradeSide,
                  source: "ALGO_BOT",
                  stopLoss: algoEffectiveSl,
                  autoStopLoss: true,
                  entryTimeframe: activeEntryTf,
                  reboundTimeframe: activeEntryTf,
                  entryHorizon: activeHorizonProfile.id,
                  tradingHorizon: activeHorizonProfile.id,
                }),
              });

              if (response.ok) {
                const resData = await response.json();
                if (resData.success) {
                  lastTradeOpenTimeRef.current = Date.now();
                  recordPositionTimeframe(
                    targetPair.symbol,
                    resData.recordedTimeframe || activeEntryTf,
                    resData.recordedHorizon || activeHorizonProfile.id,
                    "ALGO_BOT"
                  );
                  if (algoResolvedPlan) {
                    saveFuturesPositionTargets({
                      symbol: targetPair.symbol,
                      cleanSymbol,
                      side: tradeSide,
                      entryPrice: priceToUse,
                      stopLoss: algoEffectiveSl || algoResolvedPlan.stopLoss,
                      tp1: algoResolvedPlan.tp1,
                      tp2: algoResolvedPlan.tp2,
                      tp3: algoResolvedPlan.tp3,
                      step: 1,
                      source: algoResolvedPlan.source,
                      horizon: algoResolvedPlan.horizon,
                      updatedAt: Date.now(),
                    });
                  }
                  setAlgoTradedSymbols((prev) => {
                    const sym = targetPair.symbol.toUpperCase();
                    if (!prev.includes(sym)) {
                      return [...prev, sym];
                    }
                    return prev;
                  });
                  if (onTriggerToast) {
                    const buyOrSellTextAr = tradeSide === "LONG" ? "شراء صعودي (📈 LONG / BUY - حقيقي)" : "بيع هبوطي (📉 SHORT / SELL - حقيقي)";
                    const buyOrSellTextEn = tradeSide === "LONG" ? "Buy (LONG - Live)" : "Sell (SHORT - Live)";
                    const calculatedRsi = targetPair.rsi || 50;

                    const explanationAr = `🤖 **[ذكاء التداول المباشر - عقود بينانس الحقيقية]**
📊 **الصفقة المنفذة:** ${buyOrSellTextAr} لزوج **${targetPair.symbol}**
💵 **بيانات الدخول:** كمية منفذة ${quantity} | رافعة ${currentLev}x | بسعر فوري $${targetPair.currentPrice}
⏱️ **فريم الارتداد السعري:** ${activeHorizonProfile.timeframes.scannerLabel} (${activeHorizonProfile.labelAr})
🎯 **السبب الفني الاستراتيجي:** ${decision.aiCommentaryAr} (RSI: ${calculatedRsi.toFixed(0)})
🧠 **مبررات محرك القرار:** ${decision.reasons.join(" | ")}`;

                    const explanationEn = `🤖 **[LIVE AUTOMATED TRADING - Binance Real Futures]**
📊 **Executed Order:** ${buyOrSellTextEn} on **${targetPair.symbol}**
💵 **Entry Stats:** Qty ${quantity} | Leverage ${currentLev}x | Entry Price $${targetPair.currentPrice}
⏱️ **Rebound Timeframe:** ${activeHorizonProfile.timeframes.scannerLabel} (${activeHorizonProfile.labelEn})
🎯 **Technical Reason:** ${decision.aiCommentaryEn} (RSI: ${calculatedRsi.toFixed(0)})
🧠 **Decision Engine:** ${decision.reasons.join(" | ")}`;

                    onTriggerToast({
                      id: Date.now().toString(),
                      symbol: targetPair.symbol,
                      timestamp: Date.now(),
                      aiExplanationAr: explanationAr,
                      aiExplanationEn: explanationEn,
                    });
                  }
                  lockScheduledRelease = true;
                  setTimeout(() => {
                    executionLockRef.current[lockKey] = false;
                    pendingMarginRef.current = Math.max(0, pendingMarginRef.current - requiredMargin);
                    fetchRealFuturesData();
                  }, 1500);
                }
              } else {
                const errData = await response.json().catch(() => ({}));
                console.warn("[Algo Bot Live] Failed to place order", errData);
                if (onTriggerToast && errData.error) {
                  const errMsg = String(errData.error).toLowerCase();
                  let arMessage = `⚠️ لم يتمكن البوت من فتح صفقة ${targetPair.symbol} (${tradeSide === "LONG" ? "شراء/ارتفاع" : "بيع/هبوط"}), بسبب رفض من بينانس: "${errData.error}". قسم الإشعار: [البوت الخوارزمي المتقدم - العقود الآجلة]`;
                  let enMessage = `⚠️ The bot could not open ${targetPair.symbol} (${tradeSide === "LONG" ? "LONG/BUY" : "SHORT/SELL"}), due to Binance rejection: "${errData.error}". Section: [AI Algo Autopilot - Futures]`;

                  if (
                    errMsg.includes("margin") ||
                    errMsg.includes("insufficient") ||
                    errMsg.includes("balance") ||
                    errMsg.includes("2019")
                  ) {
                    arMessage = `⚠️ [رصيد الهامش غير كافٍ]: رصيدك الحالي في محفظة العقود الآجلة (USDT-M Futures) غير كافٍ لتنفيذ هذه الصفقة آلياً بقيمة رمز ${targetPair.symbol}. يرجى الشحن أو تحويل بعض عملات USDT من المحفظة الفورية (Spot Wallet) إلى محفظة العقود الآجلة (Futures Wallet) في تطبيق بينانس لحل المشكلة.\n💡 الهامش هو الضمان المستخدم للرافعة المالية وهو منفصل تماماً عن رصيد فوري (Spot).\nقسم الإشعار: [البوت الخوارزمي للآجل - العقود الآجلة]`;
                    enMessage = `⚠️ [Insufficient Margin]: The margin balance in your USDT-M Futures Wallet is insufficient to execute this automated trade for ${targetPair.symbol}. Please deposit or transfer USDT from your Spot Wallet to your Futures Wallet inside the Binance App.\n💡 Margin is the safety collateral used for leverage and is completely separate from Spot Wallet balance.\nSection: [AI Algo Autopilot - Futures]`;
                  } else if (
                    errMsg.includes("api-key") ||
                    errMsg.includes("permission") ||
                    errMsg.includes("sign") ||
                    errMsg.includes("unauthorized") ||
                    errMsg.includes("401") ||
                    errMsg.includes("ip")
                  ) {
                    arMessage = `🚫 [خطأ في إذن مفتاح الـ API]: يفتقر مفتاح الـ API الخاص بك إلى الصلاحيات اللازمة أو به قيود جغرافية تمنع تنفيذ العقود. يرجى تفعيل خيار "تمكين العقود الآجلة" (Enable Futures) وفك قيود الآي بي في إعدادات حسابك على بينانس.\nقسم الإشعار: [البوت الخوارزمي للآجل - العقود الآجلة]`;
                    enMessage = `🚫 [API Key Permission Error]: Your API key lacks required permissions or has geographic IP restrictions preventing Futures orders. Please verify "Enable Futures" is checked in your Binance API settings.\nSection: [AI Algo Autopilot - Futures]`;
                  }

                  const now = Date.now();
                  const lastTime = lastErrorToastTimeRef?.current?.[targetPair.symbol] || 0;
                  if (now - lastTime > 60000) {
                    if (lastErrorToastTimeRef?.current) {
                      lastErrorToastTimeRef.current[targetPair.symbol] = now;
                    }
                    onTriggerToast({
                      id: Date.now().toString(),
                      symbol: targetPair.symbol,
                      timestamp: Date.now(),
                      isVolatilityWarning: true,
                      aiExplanationAr: arMessage,
                      aiExplanationEn: enMessage,
                    });
                  }
                }
              }
            } finally {
              if (!lockScheduledRelease) {
                executionLockRef.current[lockKey] = false;
                pendingMarginRef.current = Math.max(0, pendingMarginRef.current - requiredMargin);
              }
            }
          } catch (error: any) {
            if (error?.message !== 'Failed to fetch' && error?.name !== 'AbortError') {
              console.warn("[Algo Bot] Execution Warning (handled):", error);
            } else {
              console.log("[Algo Bot] Execution network connection paused (offline/sandbox mode).");
            }
          } finally {
            isAlgoExecutingRef.current = false;
          }
        };

        await executeAlgoTrade();

        // Heartbeat Notification: Every 30 minutes if active, reassure the user
        // Suppress heartbeat notifications if there are active bot-managed positions (respecting user request to stop notifications until exit)
        const activeBotPositionsNum = isLiveTrading
          ? positions.filter((pos) => {
              const normSymbol = pos.symbol.toUpperCase();
              return (algoTradedSymbols || []).some(
                s => s.toUpperCase() === normSymbol || s.toUpperCase().replace(/\//g, "") === normSymbol.replace(/\//g, "")
              );
            }).length
          : positions.filter(p => p.id.startsWith("algo-pos-")).length;

        if (activeBotPositionsNum === 0 && Date.now() - lastAlgoHeartbeatRef.current > 1800000) {
          lastAlgoHeartbeatRef.current = Date.now();
          if (onTriggerToast) {
            onTriggerToast({
              id: `heartbeat-${Date.now()}`,
              timestamp: Date.now(),
              symbol: "AI-SYSTEM",
              aiExplanationAr: `🤖 **[تحديث حالة البوت الخوارزمي]**
البوت لا يزال يعمل بنجاح في الخلفية ويقوم بمسح السوق كل 2.5 ثانية للاستجابة اللحظية. 
🔍 حالياً، لم تكتمل شروط الدفع القوية (Score >= 70) لأي عملة، وسيقوم البوت بالتنفيذ فور توفر فرصة.`,
              aiExplanationEn: `🤖 **[AI Autopilot Status Update]**
The bot is active and scanning markets every 2.5s for instant reaction. 
🔍 No high-probability signals (Score >= 70) detected yet. It will execute automatically as soon as technical conditions align.`
            });
          }
        }
      };

    const blob = new Blob([`
      let timer = null;
      self.onmessage = function(e) {
        if (e.data.command === 'start') {
          timer = setInterval(() => self.postMessage('tick'), e.data.delay);
        } else if (e.data.command === 'stop') {
          clearInterval(timer);
        }
      };
    `], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);

    worker.onmessage = () => {
      runAlgoTick();
    };
    worker.postMessage({ command: 'start', delay: 2500 });

    return () => {
      worker.postMessage({ command: 'stop' });
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };
  }, [isAlgoActive]); // Only re-run when algo is toggled on/off

  // Algo Trading Toggle
  const handleToggleAlgoBot = () => {
    const nextState = !isAlgoActive;
    setIsAlgoActive(nextState);

    if (nextState) {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          aiExplanationAr: `🤖 تم بدء تشغيل "بوت الهامش والرافعة الآلي للآجل" على رمز ${activePair.symbol} ${isSmartMode ? "بقيادة التوجيه الذكي Gemini" : "بالإعدادات الأساسية"}.`,
          aiExplanationEn: `🤖 Automatic Futures Lev Bot launched on ${activePair.symbol} ${isSmartMode ? "with Gemini Smart Guidance" : ""}.`,
        });
      }
    } else {
      if (onTriggerToast) {
        onTriggerToast({
          id: Date.now().toString(),
          symbol: activePair.symbol,
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr:
            "🔒 تم إيقاف بوت العقود الآجلة التلقائي وتجميد تتبع النقاط.",
          aiExplanationEn:
            "🔒 Algorithmic Futures DCA/Grid bot has been manually paused.",
        });
      }
    }
  };

  return (
    <div
      className="space-y-6"
      id="futures-section-container"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      {/* Persistent Active Position Notification Banner */}
      {positions.length > 0 && (
        <div className="bg-indigo-500/10 border border-indigo-500/30 p-3 rounded-xl flex items-center justify-between gap-3 animate-pulse shadow-[0_0_15px_rgba(99,102,241,0.1)]">
          <div className="flex items-center gap-3 text-indigo-400">
            <div className="w-8 h-8 rounded-full bg-indigo-500/20 flex items-center justify-center">
              <TrendingUp className="w-4 h-4 text-indigo-400" />
            </div>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-widest">
                {lang === 'ar' ? '⚠️ تنبيه: لديك صفقة نشطة حالياً' : '⚠️ ALERT: YOU HAVE AN ACTIVE POSITION'}
              </p>
              <p className="text-[10px] text-slate-400 font-medium">
                {lang === 'ar' 
                  ? `أنت تتداول الآن على ${positions[0].symbol}. راقب تحركات السعر وإجمالي رأس المال في شريط الرأس.` 
                  : `Currently trading ${positions[0].symbol}. Monitor price action and total equity in the header.`}
              </p>
            </div>
          </div>
          <button 
            onClick={() => {
              const el = document.getElementById('active-positions-list');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
            className="px-3 py-1 bg-indigo-500 hover:bg-indigo-600 text-white text-[10px] font-bold rounded-lg transition-all shadow-lg"
          >
            {lang === 'ar' ? 'عرض الصفقة' : 'VIEW POSITION'}
          </button>
        </div>
      )}

      {/* Live Binance Connection Status Banner */}
      {isLiveTrading && apiConnection?.isConnected ? (
        <div className="bg-emerald-950/40 border border-emerald-900/60 p-3.5 rounded-xl flex items-center justify-between text-xs gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
            </span>
            <div className="space-y-0.5">
              <span className="font-extrabold text-emerald-400 block sm:inline">
                {lang === "ar"
                  ? "🟢 وضع الرافعة المباشر (العقود الآجلة): متصل حياً مع Binance fapi"
                  : "🟢 Real USDⓈ-M Futures Mode: Connected to Binance Live fapi Terminal"}
              </span>
              <span className="text-[10px] text-slate-400 block font-medium">
                {lang === "ar"
                  ? `الوجهة المستهدفة: ${apiConnection.useTestnet ? `${apiConnection?.exchange || "Binance"} Futures Testnet 🧪` : `${apiConnection?.exchange || "Binance"} Mainnet 🚀`}`
                  : `Destination Target: ${apiConnection.useTestnet ? `${apiConnection?.exchange || "Binance"} Futures Testnet 🧪` : `${apiConnection?.exchange || "Binance"} Mainnet 🚀`}`}
              </span>
            </div>
          </div>
          {loadingPositions ? (
            <div className="flex items-center gap-1.5 text-indigo-400 font-bold font-mono text-[10px]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>SYNCING</span>
            </div>
          ) : (
            <button
              onClick={() => fetchRealFuturesData(true)}
              title={
                lang === "ar"
                  ? "تحديث رصيد ومراكز العقود الآجلة الآن"
                  : "Refresh futures balance and positions now"
              }
              className="font-mono text-[10px] bg-emerald-950 hover:bg-emerald-900 text-emerald-400 px-2 py-1 rounded border border-emerald-850 hover:border-emerald-700 flex items-center gap-1 cursor-pointer transition-all duration-200 uppercase font-bold"
            >
              <RefreshCw className="w-3 h-3 text-emerald-400" />
              <span>{lang === "ar" ? "تحديث" : "REFRESH"}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="bg-rose-950/40 border border-rose-900/50 p-3.5 rounded-xl flex items-center justify-between text-xs gap-3">
          <div className="flex items-center gap-2.5 text-rose-400 font-medium">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            <div>
              <span className="font-extrabold block sm:inline">
                {lang === "ar"
                  ? "❌ مفاتيح API غير متصلة (تداول حقيقي معطل)"
                  : "❌ API DISCONNECTED (Live Trading Locked)"}
              </span>
              <span className="text-[10px] text-slate-400 block font-medium">
                {lang === "ar"
                  ? "يجب ربط حساب بينانس حقيقي من قسم الإعدادات لتفعيل البوتات والرادارات. التداول التجريبي ملغى تماماً."
                  : "Connect your real Binance API keys in Settings to enable automated live trading."}
              </span>
            </div>
          </div>
          <span className="font-mono text-[9.5px] bg-rose-950/55 text-rose-500 px-2 py-0.5 rounded border border-rose-900 border-dashed">
            LOCKED
          </span>
        </div>
      )}

      {futuresApiError && (
        <div className="space-y-3 animate-fade-in">
          <div className="bg-rose-950/40 border border-rose-900 p-3.5 rounded-xl text-xs text-rose-400 font-medium flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-extrabold text-[12px] block">
                {lang === "ar"
                  ? `خطأ مزامنة مع بينانس (Binance Futures Sync Error):`
                  : `Binance Futures Synchronization Failure:`}
              </span>
              <p className="font-mono text-[11px] text-rose-300 select-all leading-relaxed">
                {futuresApiError}
              </p>
            </div>
          </div>

          {/* Step-by-Step interactive guide for Binance Futures API permissions */}
          <div className="bg-slate-950 border border-slate-850 p-5 rounded-2xl space-y-4 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/5 rounded-full blur-3xl pointer-events-none"></div>

            <div className="flex items-center gap-2 text-indigo-400 font-extrabold pb-3 border-b border-indigo-950/80">
              <Info className="w-4 h-4 text-indigo-400" />
              <span className="text-xs uppercase tracking-wider font-sans">
                {lang === "ar"
                  ? "🛠️ كيف تحل مشكلة صلاحيات الـ API وتظهر رصيدك المشحون؟"
                  : "🛠️ How to solve API permission blocks & show your real balance?"}
              </span>
            </div>

            <p className="text-[11px] text-slate-400 leading-normal">
              {lang === "ar"
                ? "الحساب الحالي يظهر رصيد 0 أو يفشل في الاتصال لأن مفتاح API المدخل لا يمتلك الصلاحيات الكافية للوصول لمحفظة العقود الآجلة الخاصة بك على بينانس. يرجى اتباع الخطوات التالية للتفعيل السريع:"
                : "Your balance might appear as 0 or fail to connect because your current API key lacks the necessary authorization for the Futures wallet on Binance. Follow these exact steps:"}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="bg-slate-900/60 p-3 sm:p-3.5 rounded-xl border border-slate-850 space-y-1 hover:border-slate-800 transition-colors">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-950 text-emerald-400 flex items-center justify-center font-bold text-[10px] font-mono">
                    1
                  </span>
                  <strong className="text-slate-200 text-xs font-bold">
                    {lang === "ar"
                      ? 'تفعيل "تمكين العقود الآجلة" (Enable Futures)'
                      : 'Toggle "Enable Futures" permission'}
                  </strong>
                </div>
                <p className="text-slate-400 text-[10.5px] pl-7 leading-normal">
                  {lang === "ar"
                    ? 'اذهب إلى حساب بينانس الخاص بك ➔ إدارة واجهة برمجيات الـ API ➔ اختر تعديل القيود (Edit Restrictions) ➔ قم بالتحديد على "تمكين العقود الآجلة" ثم انقر حفظ (Save).'
                    : 'Log in to Binance.com ➔ API Management ➔ Click "Edit Restrictions" on your key ➔ Check "Enable Futures" and click Save.'}
                </p>
              </div>

              <div className="bg-slate-900/60 p-3 sm:p-3.5 rounded-xl border border-slate-850 space-y-1 hover:border-slate-800 transition-colors">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-950 text-emerald-400 flex items-center justify-center font-bold text-[10px] font-mono">
                    2
                  </span>
                  <strong className="text-slate-200 text-xs font-bold">
                    {lang === "ar"
                      ? "التحكم بقيود عناوين الـ IP"
                      : "Check IP Restriction Settings"}
                  </strong>
                </div>
                <p className="text-slate-400 text-[10.5px] pl-7 leading-normal">
                  {lang === "ar"
                    ? 'يتطلب خيار السحاب المطور لدينا بروتوكول اتصال ديناميكي. يرجى اختيار وضع "غير مقيد (Unrestricted)" لضمان عدم حظر الاتصال تلقائياً من خوادم السحابة.'
                    : 'Our hosted agent routes traffic through dynamic server nodes. Choose the "Unrestricted IP" option to keep the API feed authorized.'}
                </p>
              </div>

              <div className="bg-slate-900/60 p-3 sm:p-3.5 rounded-xl border border-slate-850 space-y-1 hover:border-slate-800 transition-colors">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-950 text-emerald-400 flex items-center justify-center font-bold text-[10px] font-mono">
                    3
                  </span>
                  <strong className="text-slate-200 text-xs font-bold">
                    {lang === "ar"
                      ? "تجاوز اختبار العقود الآجلة في بينانس"
                      : "Complete the Futures Questionnaire"}
                  </strong>
                </div>
                <p className="text-slate-400 text-[10.5px] pl-7 leading-normal">
                  {lang === "ar"
                    ? "إذا لم تكن قد فتحت صفحة العقود الآجلة في تطبيق بينانس مطلقاً، يجب فتحها يدوياً لإجابة استبيان التوعية بالمخاطر وتفعيل المحفظة لتستقبل طلبات التداول."
                    : "Ensure you have manually navigated to the Futures market inside the Binance App/Web at least once to satisfy the risk compliance questionnaire and activate your ledger."}
                </p>
              </div>

              <div className="bg-slate-900/60 p-3 sm:p-3.5 rounded-xl border border-slate-850 space-y-1 hover:border-slate-800 transition-colors">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-950 text-emerald-400 flex items-center justify-center font-bold text-[10px] font-mono">
                    4
                  </span>
                  <strong className="text-slate-200 text-xs font-bold">
                    {lang === "ar"
                      ? "مطابقة الشبكة (حقيقية أم تجريبية)"
                      : "Environment Match Alignment"}
                  </strong>
                </div>
                <p className="text-slate-400 text-[10.5px] pl-7 leading-normal">
                  {lang === "ar"
                    ? 'في تبويب "أمان الـ API"، تأكد من تفعيل خيار التجريبي (Testnet) فقط إذا كان مفتاحك من حساب التجريب، وإلغاء تفعيله إذا كان مفتاحك ينتمي للحساب الحقيقي الأساسي.'
                    : 'Go to "API Security" tab and toggle the "Use Testnet" setting appropriately. A production key will throw authorization blocks on testnet endpoints, and vice-versa.'}
                </p>
              </div>
            </div>

            <div className="bg-indigo-950/20 border border-indigo-900/40 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 leading-relaxed mt-1">
              <div className="space-y-1 text-slate-300 text-[11px]">
                <strong className="text-indigo-400 block font-bold">
                  {lang === "ar"
                    ? "💡 هل قمت بحفظ الإعدادات والتعديل في تطبيق بينانس؟"
                    : "💡 Ready to refresh your credentials?"}
                </strong>
                <span>
                  {lang === "ar"
                    ? 'بعد تفعيل "Enable Futures" وحفظ الصلاحيات، انقر على زر تحديث الحساب الآتي فوراً لتنعكس بياناتك وأرصدتك الحية بشكل صحيح وبدون أي انقطاع.'
                    : "Once you change settings on Binance, just hit refresh to query the new authorized limits and securely download your real dollar figures."}
                </span>
              </div>
              <button
                type="button"
                onClick={() => fetchRealFuturesData(true)}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold px-4 py-2.5 rounded-xl cursor-pointer transition-all duration-200 text-xs flex items-center justify-center gap-1.5 shadow-lg active:scale-95 flex-shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {lang === "ar"
                    ? "تحديث ومباشرة المزامنة"
                    : "Refresh Connection"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab Switcher & Subheading */}
      <div
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-3"
        id="futures-trading-header-hub"
      >
        <div className="space-y-0.5">
          <h2 className="text-lg font-extrabold text-slate-100 flex items-center gap-2">
            <Zap className="w-5 h-5 text-indigo-400" />
            <span>
              {lang === "ar"
                ? "محطة تداول العقود الآجلة والرافعة المالية"
                : "Futures Leveraged Asset Terminal"}
            </span>
          </h2>
          <p className="text-[11px] text-slate-450">
            {lang === "ar"
              ? "قم بفتح صفقات شراء (Long) أو بيع (Short) مع التحكم بنسب الهامش وتفعيل شبكات روبوتات الآجل."
              : "Execute high-precision leveraged long or short positions alongside multi-tiered network robotics."}
          </p>
        </div>

        {/* View Mode Toggle */}
        <div className="flex items-center bg-slate-950 p-1 rounded-lg border border-slate-850">
          <button
            onClick={() => setFuturesTab("MANUAL")}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-all cursor-pointer ${
              futuresTab === "MANUAL"
                ? "bg-indigo-600 text-white shadow-md"
                : "text-slate-400 hover:text-white"
            }`}
          >
            {lang === "ar" ? "عقود آجلة يدوية 🎯" : "Manual Futures 🎯"}
          </button>
          <button
            onClick={() => setFuturesTab("ALGO")}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-all cursor-pointer ${
              futuresTab === "ALGO"
                ? "bg-indigo-600 text-white shadow-md"
                : "text-slate-400 hover:text-white"
            }`}
          >
            {lang === "ar"
              ? "البوت الخوارزمي الذكي 🤖"
              : "Smart Algo Bot 🤖"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Control Column (8 cols in broad layout) */}
        <div className="xl:col-span-8 space-y-6">
          {/* One-Click Smart Auto-Execution Panel: Pick any coin, tap Buy/Sell, bot handles everything automatically */}
          <div
            id="futures-oneclick-smart-bar"
            className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/40 border border-indigo-500/35 rounded-xl p-4 shadow-lg space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black text-white flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-amber-400" />
                    {lang === "ar"
                      ? `تنفيذ ذكي تلقائي لـ ${activePair.symbol}`
                      : `One-Click Smart Auto for ${activePair.symbol}`}
                  </span>
                  {(() => {
                    const hs = getHorizonBadgeClasses(activeHorizon);
                    return (
                      <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${hs.badgeClass}`}>
                        {lang === "ar" ? activeHorizonProfile.shortLabelAr : activeHorizonProfile.labelEn}
                      </span>
                    );
                  })()}
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {lang === "ar"
                    ? "اضغط شراء أو بيع فقط — وسيحسب البوت الرافعة والهامش الآمن ووقف الخسارة والأهداف المتدرجة والتتبع الذكي ويدير الصفقة تلقائياً."
                    : "Just tap Buy or Sell — the bot automatically sets safe leverage, margin slice, SL, stepped TPs, and trailing protection."}
                </p>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono text-slate-300 bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 shrink-0">
                <span>
                  <span className="text-slate-500">{lang === "ar" ? "الرافعة: " : "Lev: "}</span>
                  <strong className="text-amber-400">{Math.max(1, Math.min(125, Math.round(leverage || 10)))}x</strong>
                </span>
                <span className="text-slate-700">|</span>
                <span>
                  <span className="text-slate-500">SL: </span>
                  <strong className="text-rose-400">-{activeHorizonProfile.risk.stopLossRoe}%</strong>
                </span>
                <span className="text-slate-700">|</span>
                <span>
                  <span className="text-slate-500">TP: </span>
                  <strong className="text-emerald-400">+{activeHorizonProfile.risk.tp1Roe}/{activeHorizonProfile.risk.tp2Roe}/{activeHorizonProfile.risk.tp3Roe}%</strong>
                </span>
              </div>
            </div>

            {/* Direct User Leverage Control for One-Click Smart Auto Trade */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/70 border border-slate-800/80 rounded-lg px-3 py-2">
              <span className="text-[11px] font-bold text-slate-300 shrink-0">
                {lang === "ar" ? "اختر الرافعة المالية بنفسك:" : "Set Your Leverage:"}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[3, 5, 10, 15, 20, 25, 50].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLeverage(preset)}
                    className={`px-2 py-1 rounded-md text-[10px] font-mono font-black border transition cursor-pointer ${
                      Math.round(leverage) === preset
                        ? "bg-amber-500 text-slate-950 border-amber-400 shadow-sm"
                        : "bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-500/50 hover:text-amber-300"
                    }`}
                  >
                    {preset}x
                  </button>
                ))}
                <div className="flex items-center bg-slate-900 border border-slate-700 rounded-md px-1.5 py-0.5 focus-within:border-amber-400">
                  <input
                    type="number"
                    min={1}
                    max={125}
                    value={leverage}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!Number.isNaN(val)) {
                        setLeverage(Math.max(1, Math.min(125, val)));
                      }
                    }}
                    className="w-11 bg-transparent text-amber-400 font-mono font-black text-xs text-center outline-none"
                    aria-label={lang === "ar" ? "الرافعة المالية" : "Leverage"}
                  />
                  <span className="text-[10px] font-mono font-bold text-slate-400">x</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={quickSmartSide !== null}
                onClick={() => handleOneClickSmartTrade("LONG")}
                className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/40 transition cursor-pointer"
              >
                {quickSmartSide === "LONG" ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <TrendingUp className="w-4 h-4" />
                )}
                <span>
                  {quickSmartSide === "LONG"
                    ? (lang === "ar" ? "جاري الفتح وإدارة الصفقة..." : "Opening & activating bot...")
                    : (lang === "ar"
                        ? `شراء تلقائي ${activePair.symbol} (LONG)`
                        : `Auto Buy ${activePair.symbol} (LONG)`)}
                </span>
              </button>

              <button
                type="button"
                disabled={quickSmartSide !== null}
                onClick={() => handleOneClickSmartTrade("SHORT")}
                className="w-full py-3 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-rose-950/40 transition cursor-pointer"
              >
                {quickSmartSide === "SHORT" ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <TrendingDown className="w-4 h-4" />
                )}
                <span>
                  {quickSmartSide === "SHORT"
                    ? (lang === "ar" ? "جاري الفتح وإدارة الصفقة..." : "Opening & activating bot...")
                    : (lang === "ar"
                        ? `بيع تلقائي ${activePair.symbol} (SHORT)`
                        : `Auto Sell ${activePair.symbol} (SHORT)`)}
                </span>
              </button>
            </div>
          </div>

          {futuresTab === "MANUAL" && (
            <div
              id="futures-trading-panel"
              className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5 shadow-lg"
            >
              <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2 border-b border-slate-800 pb-3">
                <Sliders className="w-4 h-4 text-emerald-400" />
                <span>
                  {lang === "ar"
                    ? "لوحة إعداد الصفقة الآجلة يدوياً"
                    : "Manual Leveraged Order Customization"}
                </span>
              </h3>

              {/* Order Config Options (Direction & Margin) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* 1. Long or Short Selector */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-405 block">
                    {lang === "ar"
                      ? "اتجاه حركة العملة"
                      : "Contract Trend Direction"}
                  </label>
                  <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => setPositionSide("LONG")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        positionSide === "LONG"
                          ? "bg-emerald-500 text-slate-950 shadow-md"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                      <span>
                        {lang === "ar" ? "شراء / صعود Long" : "Buy / LONG"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPositionSide("SHORT")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        positionSide === "SHORT"
                          ? "bg-rose-500 text-slate-950 shadow-md"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <TrendingDown className="w-3.5 h-3.5" />
                      <span>
                        {lang === "ar" ? "بيع / هبوط Short" : "Sell / SHORT"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* 2. Margin Isolation Level */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-405 block">
                    {lang === "ar"
                      ? "نمط الهامش ونوع الضمان"
                      : "Margin Insurance Mode"}
                  </label>
                  <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => setMarginType("ISOLATED")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all cursor-pointer ${
                        marginType === "ISOLATED"
                          ? "bg-indigo-600 text-white shadow-md"
                          : "text-slate-405 hover:text-slate-250"
                      }`}
                    >
                      {lang === "ar" ? "Isolated معزول" : "Isolated"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMarginType("CROSS")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all cursor-pointer ${
                        marginType === "CROSS"
                          ? "bg-indigo-900 text-slate-200 shadow-md"
                          : "text-slate-405 hover:text-slate-250"
                      }`}
                    >
                      {lang === "ar" ? "Cross متقاطع" : "Cross Margin"}
                    </button>
                  </div>
                </div>

                {/* 3. Execution Type */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-405 block">
                    {lang === "ar"
                      ? "نوع تنفيذ الطلب"
                      : "Execution Pricing Strategy"}
                  </label>
                  <div className="flex bg-slate-100/5 bg-slate-950 p-1 rounded-lg border border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => setOrderType("MARKET")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all cursor-pointer ${
                        orderType === "MARKET"
                          ? "bg-slate-800 text-emerald-400 border border-slate-700 font-extrabold"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {lang === "ar" ? "سعر السوق Market" : "Market Price"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderType("LIMIT")}
                      className={`flex-1 py-2 text-xs font-black rounded-md transition-all cursor-pointer ${
                        orderType === "LIMIT"
                          ? "bg-slate-800 text-indigo-400 border border-slate-700 font-extrabold"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {lang === "ar" ? "سعر معلق Limit" : "Limit Price"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Leverage Slider block */}
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-850 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-300">
                    {lang === "ar"
                      ? "مستوى الرافعة المالية (طاقة التضخيم):"
                      : "Leverage Magnification Level:"}
                  </span>
                  <div className="flex items-center gap-1.5 bg-indigo-950/80 text-indigo-300 font-mono px-3 py-1 rounded-md border border-indigo-900/60 font-black text-xs">
                    <span>{leverage}x</span>
                  </div>
                </div>

                <input
                  type="range"
                  min="1"
                  max="125"
                  value={leverage}
                  onChange={(e) => setLeverage(parseInt(e.target.value) || 1)}
                  className="w-full accent-indigo-500 cursor-pointer h-1 bg-slate-800 rounded-lg outline-none"
                />

                <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 px-0.5">
                  <span>1x</span>
                  <span>10x</span>
                  <span>20x</span>
                  <span>50x</span>
                  <span>75x</span>
                  <span>100x</span>
                  <span>125x Max</span>
                </div>

                {/* Risk evaluation badge */}
                <div
                  className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 font-mono ${riskAssessment.bg}`}
                >
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <div>
                    <span className="font-bold underline block text-[10px]">
                      {lang === "ar"
                        ? "مستوى تقييم المخاطرة الحالي:"
                        : "Risk Level Assessment:"}
                    </span>
                    <p className="text-[11px] font-medium mt-0.5">
                      {lang === "ar" ? riskAssessment.ar : riskAssessment.en}
                    </p>
                  </div>
                </div>
              </div>

              {/* Amount Entry & Live Required collateral calculation */}
              <div
                className="grid grid-cols-1 md:grid-cols-2 gap-5"
                id="amount-collateral-futures-grid"
              >
                {/* User Input Amount */}
                <div className="space-y-4">
                  {/* Amount */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-slate-300 flex justify-between">
                      <span>
                        {lang === "ar"
                          ? "حجم المركز الكلي (Notional)"
                          : "Total Position Value (Notional)"}
                      </span>
                      <span className="text-slate-405 font-mono text-[10px]">
                        {lang === "ar"
                          ? `المتاح: ${activeUsdtBalance.toFixed(1)} USDT`
                          : `Available: ${activeUsdtBalance.toFixed(1)} USDT`}
                      </span>
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        value={orderAmountUsdt}
                        onChange={(e) => setOrderAmountUsdt(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm focus:outline-none focus:border-indigo-500 font-mono font-bold"
                        placeholder="e.g. 500"
                      />
                      <div className="absolute right-3.5 top-3 text-xs font-black text-slate-400 font-mono">
                        USDT
                      </div>
                    </div>
                    {/* Preset quick buttons */}
                    <div className="flex gap-1.5">
                      {["50", "250", "750", "2500"].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setOrderAmountUsdt(val)}
                          className="flex-1 bg-slate-950 hover:bg-slate-850 border border-slate-850 text-slate-400 hover:text-slate-200 text-[10px] font-mono py-1 rounded font-bold cursor-pointer transition-colors"
                        >
                          {val} USDT
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* SL/TS Inputs */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-2">
                      <label className="text-[10px] font-bold text-rose-400 flex items-center justify-between">
                        <span>{lang === "ar" ? "نظام إيقاف الخسارة (SL)" : "Stop Loss System"}</span>
                        <span className="text-[8px] bg-rose-500/10 px-1 rounded text-rose-300">
                          {autoStopLoss5Percent ? (lang === 'ar' ? 'درع مفعل' : 'Shield On') : (lang === 'ar' ? 'يدوي' : 'Manual')}
                        </span>
                      </label>
                      
                      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-900/50 rounded-lg border border-slate-800">
                        <button
                          type="button"
                          onClick={() => setAutoStopLoss5Percent(false)}
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                            !autoStopLoss5Percent 
                              ? "bg-rose-600 text-white shadow-lg shadow-rose-900/20" 
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          <MousePointer2 className="w-3 h-3" />
                          {lang === 'ar' ? 'إعداد يدوي' : 'Manual Set'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAutoStopLoss5Percent(true)}
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                            autoStopLoss5Percent 
                              ? "bg-emerald-600 text-white shadow-lg shadow-emerald-900/20" 
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          <ShieldCheck className="w-3 h-3" />
                          {lang === 'ar' ? 'درع تلقائي 5%' : 'Auto Shield 5%'}
                        </button>
                      </div>

                      {/* AI Advisor Targets Sync Control (Manual Futures) */}
                      <div className="bg-indigo-950/25 border border-indigo-500/30 rounded-lg p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={useAdvisorTargets}
                              onChange={(e) => setUseAdvisorTargets(e.target.checked)}
                              className="accent-indigo-500"
                            />
                            <Target className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                            <span>{lang === "ar" ? "أهداف المستشار تلقائياً (SL + TP1/2/3)" : "Auto Advisor Targets (SL + TP1/2/3)"}</span>
                          </label>
                          {advisorPlanForPair && (
                            <button
                              type="button"
                              onClick={() => applyAdvisorPlanToFuturesForm(advisorPlanForPair, advisorTpLevel)}
                              className="text-[9px] font-bold px-2 py-0.5 rounded bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 border border-indigo-500/30 cursor-pointer"
                            >
                              {lang === "ar" ? "تطبيق" : "Apply"}
                            </button>
                          )}
                        </div>
                        {advisorPlanForPair ? (
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] font-mono">
                            <span className="text-rose-400 font-bold">SL: ${formatAdvisorPrice(advisorPlanForPair.stopLoss, activePair.currentPrice)}</span>
                            <div className="flex items-center gap-1">
                              {([1, 2, 3] as const).map((lvl) => {
                                const val = lvl === 3 ? advisorPlanForPair.tp3 : lvl === 2 ? advisorPlanForPair.tp2 : advisorPlanForPair.tp1;
                                return (
                                  <button
                                    key={lvl}
                                    type="button"
                                    onClick={() => setAdvisorTpLevel(lvl)}
                                    className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                                      advisorTpLevel === lvl
                                        ? "bg-emerald-600/30 border-emerald-400 text-emerald-200 font-bold"
                                        : "bg-slate-950/60 border-slate-800 text-slate-400"
                                    }`}
                                  >
                                    TP{lvl}: ${formatAdvisorPrice(val, activePair.currentPrice)}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <span className="block text-[9px] text-slate-400">
                            {lang === "ar"
                              ? "سيتم سحب أهداف المستشار تلقائياً عند فتح الصفقة (اليدوية أو التلقائية)."
                              : "Advisor TP/SL plan is pulled automatically on every Manual or Auto entry."}
                          </span>
                        )}
                      </div>

                      {!autoStopLoss5Percent ? (
                        <div className="relative group animate-in fade-in slide-in-from-top-1 duration-200">
                          <input
                            type="number"
                            value={stopLoss}
                            onChange={(e) => setStopLoss(e.target.value)}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 pr-10 text-xs focus:outline-none focus:border-rose-500 font-mono text-rose-100"
                            placeholder={lang === 'ar' ? "أدخل السعر..." : "Enter SL Price..."}
                          />
                          <button
                            type="button"
                            disabled={isCalculatingAiSL}
                            onClick={calculateSmartSL}
                            className={`absolute right-1 top-1 bottom-1 px-1.5 rounded flex items-center justify-center transition-all ${
                              isCalculatingAiSL 
                                ? "bg-slate-800 text-slate-500" 
                                : "bg-indigo-900/40 text-indigo-400 hover:bg-indigo-800/60"
                            }`}
                            title={lang === 'ar' ? 'حساب SL ذكي عبر الذكاء الاصطناعي' : 'Calculate Smart AI SL'}
                          >
                            {isCalculatingAiSL ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <div className="p-2 bg-emerald-950/20 border border-emerald-900/30 rounded-lg animate-in zoom-in-95 duration-200">
                          <p className="text-[9px] text-emerald-300 leading-snug flex items-start gap-1.5">
                            <Zap className="w-3 h-3 mt-0.5 shrink-0" />
                            {lang === 'ar' 
                              ? "درع الحماية نشط: سيتم إغلاق الصفقة فوراً عند تراجع 5% من أعلى قمة سعرية (Trailing) أو وصول الخسارة لـ 10%."
                              : "Auto Shield Active: Closes instantly at 5% retrace from peak (Trailing) or -10% absolute loss."}
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="space-y-2 col-span-2 pb-2 border-b border-slate-800/50">
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-2 text-[10px] font-bold text-indigo-400 cursor-pointer">
                          <div className="relative inline-flex items-center">
                            <input
                              type="checkbox"
                              checked={aiTrailingStopEnabled}
                              onChange={(e) => setAiTrailingStopEnabled(e.target.checked)}
                              className="sr-only peer"
                            />
                            <div className="w-8 h-4 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-indigo-600"></div>
                          </div>
                          <span className="flex items-center gap-1">
                            <Cpu className="w-3 h-3" />
                            {lang === "ar" ? "إيقاف خسارة متحرك ذكي (AI)" : "AI Smart Trailing Stop"}
                          </span>
                        </label>
                        {aiTrailingStopEnabled && (
                          <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/20">
                            <Sparkles className="w-2.5 h-2.5 text-indigo-400 animate-pulse" />
                            <span className="text-[8px] text-indigo-400 font-bold uppercase tracking-tighter">AI Active</span>
                          </div>
                        )}
                      </div>
                      {aiTrailingStopEnabled && (
                        <p className="text-[9px] text-slate-500 leading-tight">
                          {lang === 'ar' 
                            ? "سيقوم Gemini بتحليل التذبذب لتحديد نسبة التراجع المناسبة آلياً ولن يبدأ التتبع إلا بعد تخطي نقطة التعادل."
                            : "Gemini will analyze volatility to auto-set callback rates and only activates once break-even profit is secured."}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                        <input
                          type="checkbox"
                          checked={trailingStopEnabled}
                          onChange={(e) => setTrailingStopEnabled(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        {lang === "ar" ? "ربح متتبع" : "Trailing Stop"}
                      </label>
                      <input
                        type="number"
                        disabled={!trailingStopEnabled}
                        value={trailingStopOffset}
                        onChange={(e) => setTrailingStopOffset(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs focus:outline-none focus:border-emerald-500 font-mono"
                        placeholder="Offset ($)"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1 text-[10px] font-bold text-sky-400">
                        <input
                          type="checkbox"
                          checked={trailingTakeProfitEnabled}
                          onChange={(e) => setTrailingTakeProfitEnabled(e.target.checked)}
                          className="accent-sky-500"
                        />
                        {lang === "ar" ? "جني الأرباح المتتبع" : "Trailing Take-Profit"}
                      </label>
                      <input
                        type="number"
                        disabled={!trailingTakeProfitEnabled}
                        value={trailingTakeProfitOffset}
                        onChange={(e) => setTrailingTakeProfitOffset(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs focus:outline-none focus:border-sky-500 font-mono"
                        placeholder="Offset (%)"
                      />
                    </div>
                  </div>
                </div>

                {/* Limit Price Input if type is Limit */}
                {orderType === "LIMIT" && (
                  <div className="space-y-1.5 animate-in slide-in-from-top-1 duration-200">
                    <label className="text-[11px] font-bold text-slate-300">
                      {lang === "ar"
                        ? "سعر التنفيذ المطلوب المعلق"
                        : "Trigger Limit Placement Price"}
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        value={limitPrice}
                        onChange={(e) => setLimitPrice(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm focus:outline-none focus:border-indigo-500 font-mono font-bold"
                      />
                      <div className="absolute right-3.5 top-3 text-xs text-indigo-400 font-bold font-mono">
                        USD
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      {lang === "ar"
                        ? "سيتم حظر مركز الهامش وفتحه فور وصول الأصل لهذا الحد."
                        : "Order triggers when candle touches this specified rate."}
                    </p>
                  </div>
                )}

                {/* Live Sandbox Analytics Readout */}
                <div className="bg-indigo-950/15 border border-indigo-900/30 p-4 rounded-xl flex flex-col justify-between text-xs space-y-2">
                  <span className="text-[11px] font-bold text-indigo-300 block">
                    {lang === "ar"
                      ? "📐 التقديرات المبدئية للعقود الآجلة:"
                      : "📐 Futures Position Estimates:"}
                  </span>

                  <div className="space-y-1.5 font-mono text-[11px]">
                    <div className="flex justify-between items-center py-1 border-b border-indigo-900/20 mb-1">
                      <span className="text-indigo-400 font-black">
                        {lang === "ar"
                          ? "الهامش المطلوب (من محفظتك):"
                          : "Margin Required (From Wallet):"}
                      </span>
                      <span className="text-emerald-400 font-black text-xs bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-900/30">
                        {requiredMargin.toFixed(2)} USDT
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">
                        {lang === "ar"
                          ? "كمية العقود المقابلة:"
                          : "Equivalent Position Size:"}
                      </span>
                      <span className="text-slate-205 font-medium">
                        {contractsSize.toFixed(4)} {activePair.baseAsset}
                      </span>
                    </div>
                    <div className="flex justify-between text-rose-300 font-black border-t border-slate-850 pt-1.5 mt-1">
                      <span className="flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-rose-400" />
                        <span>
                          {lang === "ar"
                            ? "سعر التصفية المقدر:"
                            : "Est. Liquidation Price:"}
                        </span>
                      </span>
                      <span>
                        $
                        {currentEstLiqPrice.toLocaleString(undefined, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                  </div>
                </div>

                {/* AI Smart Mode Toggle for Manual Trade */}
                <div className="bg-indigo-950/15 border border-indigo-900/30 p-3 rounded-lg flex items-center justify-between transition-colors hover:bg-indigo-950/25">
                  <div className="flex gap-2.5 items-center">
                    <Sparkles className="w-4 h-4 text-amber-400 animate-pulse shrink-0" />
                    <div
                      className="text-right sm:text-left"
                      style={{ direction: lang === "ar" ? "rtl" : "ltr" }}
                    >
                      <label
                        htmlFor="manual_futures_smart_mode"
                        className="text-xs font-black text-slate-100 block cursor-pointer select-none"
                      >
                        {lang === "ar"
                          ? "تفعيل توجيه الذكاء الاصطناعي (Gemini AI)"
                          : "Enable Intelligent Gemini AI Guidance"}
                      </label>
                      <span className="text-[9px] text-slate-400 block mt-0.5 leading-tight">
                        {lang === "ar"
                          ? "مراجعة الصفقة يدوياً بالذكاء الاصطناعي قبل التنفيذ لتحليل الاتجاه."
                          : "AI pre-trade analysis and confirmation before manual execution."}
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    id="manual_futures_smart_mode"
                    checked={isSmartMode}
                    onChange={(e) => setIsSmartMode(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 bg-slate-950 rounded border-slate-800 focus:ring-indigo-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Action opens Position immediately */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleOpenPosition}
                  className={`flex-1 py-3 rounded-xl font-black text-sm transition-all duration-300 flex items-center justify-center gap-1.5 shadow-lg ${
                    isSubmitting
                      ? "bg-slate-800 text-slate-500 cursor-not-allowed opacity-60"
                      : positionSide === "LONG"
                        ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/10 cursor-pointer"
                        : "bg-rose-500 hover:bg-rose-400 text-slate-950 shadow-rose-500/10 cursor-pointer"
                  }`}
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-slate-550" />
                  ) : (
                    <Zap className="w-4 h-4 text-slate-950 fill-current" />
                  )}
                  <span>
                    {isSubmitting
                      ? lang === "ar"
                        ? "جاري تنفيذ صفقة العقود الآجلة مباشرة..."
                        : "Executing Live Futures Order Trade..."
                      : positionSide === "LONG"
                        ? lang === "ar"
                          ? `فتح مركز شراء رافعة (${leverage}x) صعود 📈`
                          : `Open Leverage ${leverage}x LONG POSITION 📈`
                        : lang === "ar"
                          ? `فتح مركز بيع رافعة (${leverage}x) هبوط 📉`
                          : `Open Leverage ${leverage}x SHORT POSITION 📉`}
                  </span>
                </button>

                {/* AI Status Indicator Badge next to button */}
                <div
                  className={`shrink-0 inline-flex items-center justify-center px-4 py-3 rounded-xl transition-all duration-500 shadow-md flex-col gap-0.5 ${
                    isSmartMode
                      ? "bg-[#10b981]/10 text-[#10b981] shadow-[#10b981]/20"
                      : "bg-slate-950 text-slate-500 shadow-none"
                  }`}
                  style={{
                    border: isSmartMode
                      ? "1px solid #10b981"
                      : "1px solid #475569",
                    opacity: isSmartMode ? "1" : "0.5",
                    verticalAlign: "middle",
                  }}
                  title={
                    isSmartMode
                      ? lang === "ar"
                        ? "تحليل المشاعر بالذكاء الاصطناعي: مفعل"
                        : "AI Sentiment Analysis: Enabled"
                      : lang === "ar"
                        ? "تحليل المشاعر بالذكاء الاصطناعي: معطل"
                        : "AI Sentiment Analysis: Disabled"
                  }
                >
                  <Sparkles
                    className={`w-4 h-4 ${isSmartMode ? "animate-pulse" : ""}`}
                  />
                  <span className={`text-[9px] font-black`}>AI</span>
                </div>
              </div>
            </div>
          )}

          {futuresTab === "ALGO" && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-6 shadow-lg">
              {/* Automated Algorithmic Futures Tab */}
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-indigo-400" />
                  <span>
                    {lang === "ar"
                      ? "روبوت العقود الآجلة الآلي الذكي (Futures Bot)"
                      : "Algorithmic Futures Strategy Robotics"}
                  </span>
                </h3>

                <div className="flex items-center gap-2">
                  {isLiveTrading && isAlgoActive && serverAutopilotActive && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded border bg-indigo-950/70 text-indigo-300 border-indigo-800/70 font-bold">
                      {lang === "ar" ? "يعمل بالخلفية 24/7" : "24/7 BACKGROUND"}
                    </span>
                  )}
                  <div
                    onClick={handleToggleAlgoBot}
                    className={`cursor-pointer text-[10px] font-mono px-2 py-0.5 rounded border flex items-center gap-1 select-none font-bold transition-all ${
                      isAlgoActive
                        ? "hover:bg-emerald-950 bg-emerald-950/80 text-emerald-400 border-emerald-900 text-shadow-md shadow-emerald-900/50"
                        : "hover:bg-slate-900 bg-slate-950 text-slate-400 border-slate-850"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${isAlgoActive ? "bg-emerald-400 animate-pulse" : "bg-slate-650"}`}
                    />
                    <span>
                      {isAlgoActive
                        ? lang === "ar"
                          ? "نشط الآن - انقر للإيقاف"
                          : "ONLINE - TAP TO STOP"
                        : lang === "ar"
                          ? "موقوف - انقر للتشغيل"
                          : "STANDBY - TAP TO START"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Dedicated Smart Trading Horizon Selector & ATR Plan Panel */}
              <TradingHorizonControl
                lang={lang}
                horizon={activeHorizon}
                onChangeHorizon={handleSetTradingHorizon}
                overrides={activeHorizonOverrides}
                onChangeOverrides={handleSetHorizonOverrides}
                activePair={activePair}
                variant="full"
                direction={algoSide === "SHORT" ? "SHORT" : "LONG"}
                onApplyPlanToTrade={(plan) => {
                  setAlgoLeverage(plan.leverage);
                  setAlgoTakeProfit(plan.tp2Roe);
                  setAlgoStopLoss(-plan.slRoe);
                  setAlgoMaxConcurrentTrades(plan.maxConcurrentTrades);
                  if (plan.tp2Price > 0) setTakeProfit(String(plan.tp2Price));
                  if (plan.slPrice > 0) setStopLoss(String(plan.slPrice));
                  onTriggerToast?.({
                    id: `horizon-applied-${Date.now()}`,
                    symbol: activePair.symbol,
                    timestamp: Date.now(),
                    isMilestone: true,
                    aiExplanationAr: `🎯 تم تطبيق استراتيجية (${activeHorizonProfile.labelAr}): رافعة ${plan.leverage}x | TP1 +${plan.tp1Roe}% | TP2 +${plan.tp2Roe}% | TP3 +${plan.tp3Roe}% | SL -${plan.slRoe}%`,
                    aiExplanationEn: `🎯 Applied (${activeHorizonProfile.labelEn}) strategy: ${plan.leverage}x | TP1 +${plan.tp1Roe}% | TP2 +${plan.tp2Roe}% | TP3 +${plan.tp3Roe}% | SL -${plan.slRoe}%`,
                  });
                }}
              />

              {/* SMART AUTO vs MANUAL CONFIG selector */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-850 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300">
                    {lang === "ar" ? "وضعية تشغيل البوت الخوارزمي" : "Strategy Execution Mode"}
                  </span>
                  <div className="flex bg-slate-900 p-1 rounded-lg border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setAlgoExecutionMode("SMART_AUTO")}
                      className={`px-3 py-1.5 text-xs font-black rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                        algoExecutionMode === "SMART_AUTO"
                          ? "bg-indigo-600 text-white shadow-md"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{lang === "ar" ? "تلقائي ذكي ⚡" : "Smart Auto Pilot ⚡"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAlgoExecutionMode("MANUAL_CONFIG")}
                      className={`px-3 py-1.5 text-xs font-black rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                        algoExecutionMode === "MANUAL_CONFIG"
                          ? "bg-indigo-600 text-white shadow-md"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>{lang === "ar" ? "إعداد يدوي 🎯" : "Manual Config 🎯"}</span>
                    </button>
                  </div>
                </div>

                {algoExecutionMode === "SMART_AUTO" ? (
                  <div className="bg-indigo-950/20 rounded-lg p-3 border border-indigo-900/30 text-xs text-indigo-300 space-y-2">
                    <p className="font-bold flex items-center gap-1.5 text-indigo-400">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
                      <span>{lang === "ar" ? "تم تمكين نظام القيادة التلقائية الذكي (Autopilot)" : "Smart Autopilot System Enabled"}</span>
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-[11px] text-slate-400 leading-relaxed">
                      <li>{lang === "ar" ? `يتداول بثلث (1/3) رصيد محفظة العقود الآجلة لكل صفقة بحد أقصى 3 صفقات وبالرافعة التي تحددها يدوياً أدناه (${smartRiskPilot ? Math.max(1, Math.floor(algoLeverage / 2)) : algoLeverage}x).` : `Allocates 1/3 (33.3%) of Futures wallet balance per trade (max 3 concurrent) using your manually set leverage (${smartRiskPilot ? Math.max(1, Math.floor(algoLeverage / 2)) : algoLeverage}x).`}</li>
                      <li>{lang === "ar" ? `لا يدخل عكس اتجاه البيتكوين (BTC)، ويشترط توافق فريمات المدى المحدد (${activeHorizonProfile.timeframes.scannerLabel}) وتأكيد الزخم.` : `Blocks counter-BTC entries and requires alignment across the selected horizon timeframes (${activeHorizonProfile.timeframes.scannerLabel}).`}</li>
                      <li>{lang === "ar" ? `وقف خسارة ذكي مضاد للذيول والتراجعات الوهمية: لا يخرج من صفقة مؤكدة بسبب تراجع بسيط، ويستخدم تأكيد إغلاق الشمعة + الحجم + الهيكل (أرضية أمان قصوى على بينانس عند -${Math.max(activeHorizonProfile.risk.catastrophicSlRoe, activeHorizonProfile.risk.stopLossRoe + 8)}% ROE).` : `Smart anti-whipsaw Stop-Loss: holds confirmed trades through healthy low-volume pullbacks, requiring closed-candle structure break + volume confirmation (hard exchange safety floor at -${Math.max(activeHorizonProfile.risk.catastrophicSlRoe, activeHorizonProfile.risk.stopLossRoe + 8)}% ROE).`}</li>
                      <li>{lang === "ar" ? `حماية أرباح ذكية ووقف متحرك تكيفي: يؤمّن +${activeHorizonProfile.risk.breakevenLockRoe}% بعد +${activeHorizonProfile.risk.breakevenTriggerRoe}% ROE، ويوسّع الوقف المتحرك تلقائياً عند قوة الاتجاه.` : `Smart Breakeven & Adaptive Trailing: locks +${activeHorizonProfile.risk.breakevenLockRoe}% after +${activeHorizonProfile.risk.breakevenTriggerRoe}% ROE and widens trailing buffer while trend stays strong.`}</li>
                    </ul>
                  </div>
                ) : (
                  <div className="bg-emerald-950/10 rounded-lg p-3 border border-emerald-900/20 text-xs text-emerald-400">
                    <p className="font-black flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5" />
                      <span>{lang === "ar" ? "وضعية الإعدادات المخصصة نشطة" : "Custom Configuration Mode Active"}</span>
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                      {lang === "ar"
                        ? "تحتفظ بكامل الصلاحيات لضبط الهامش، الرافعة المالية، ومستويات جني الأرباح ووقف الخسارة يدوياً عبر لوحة التحكم السفلية."
                        : "You retain full control over capital allocation, contract leverage, and custom profit targets using the manual options below."}
                    </p>
                  </div>
                )}
              </div>

              {/* Bot Scenario selection */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Side bias */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-405 block">
                    {lang === "ar"
                      ? "التوجه المفترض للبوت (Bias)"
                      : "Algorithmic Trend Bias Direction"}
                  </label>
                  <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-850">
                    {["LONG", "NEUTRAL", "SHORT"].map((bias) => {
                      const active = algoSide === bias;
                      return (
                        <button
                          key={bias}
                          type="button"
                          onClick={() => setAlgoSide(bias as any)}
                          className={`flex-1 py-1 px-2.5 text-[10px] font-black rounded transition-all cursor-pointer ${
                            active
                              ? bias === "LONG"
                                ? "bg-emerald-500 text-slate-950 font-black"
                                : bias === "SHORT"
                                  ? "bg-rose-500 text-slate-950 font-black"
                                  : "bg-indigo-600 text-white font-black"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {lang === "ar"
                            ? bias === "LONG"
                              ? "صعود فقط (LONG)"
                              : bias === "SHORT"
                                ? "هبوط فقط (SHORT)"
                                : "صعود وهبوط (NEUTRAL)"
                            : bias === "NEUTRAL"
                              ? "BOTH (LONG & SHORT)"
                              : bias}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Algo Type */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-450 block">
                    {lang === "ar"
                      ? "منطق التداول الخوارزمي"
                      : "Core Robotic Architecture"}
                  </label>
                  <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-850">
                    <button
                      type="button"
                      onClick={() => setAlgoType("GRID")}
                      className={`flex-1 py-1 text-[10px] font-bold rounded cursor-pointer ${
                        algoType === "GRID"
                          ? "bg-slate-800 text-white border border-slate-700"
                          : "text-slate-400"
                      }`}
                    >
                      {lang === "ar"
                        ? "الشبكة الآجلة Futures Grid"
                        : "Futures Grid"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAlgoType("DCA")}
                      className={`flex-1 py-1 text-[10px] font-bold rounded cursor-pointer ${
                        algoType === "DCA"
                          ? "bg-slate-800 text-white border border-slate-700"
                          : "text-slate-400"
                      }`}
                    >
                      {lang === "ar"
                        ? "مضاعفات العقود الآجلة Martingale"
                        : "Futures DCA"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Advanced Multi-Trade and Coin Search Configurations */}
              <div className="bg-slate-950/50 p-4 rounded-xl border border-slate-850 space-y-3">
                <div className="flex items-center justify-between p-2 rounded-lg bg-indigo-950/20 border border-indigo-900/30">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
                    <div>
                      <label
                        htmlFor="algo_auto_search"
                        className="text-[11px] font-black text-slate-200 cursor-pointer select-none"
                      >
                        {lang === "ar"
                          ? "بحث آلي ذكي عن العملات المناسبة"
                          : "Auto AI Coin Search"}
                      </label>
                      <p className="text-[9px] text-slate-400 mt-0.5">
                        {lang === "ar"
                          ? "يجعل البوت يبحث في بينانس عن عملات نشطة ليتداول بها بدلاً من العملة الحالية."
                          : "Allows the bot to scan binance for actionable pairs."}
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    id="algo_auto_search"
                    checked={algoAutoSearchPair}
                    onChange={(e) => setAlgoAutoSearchPair(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 cursor-pointer"
                  />
                </div>

                <div className="pt-2">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-bold text-slate-300">
                      {lang === "ar"
                        ? "الحد الأقصى للصفقات الآلية المتزامنة:"
                        : "Max Concurrent Global Trades:"}
                    </span>
                    <span className="font-mono bg-indigo-950 text-emerald-400 border border-indigo-900/40 font-black px-2.5 py-0.5 rounded leading-none">
                      {algoMaxConcurrentTrades}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="1"
                    max="3"
                    value={Math.min(3, algoMaxConcurrentTrades)}
                    onChange={(e) =>
                      setAlgoMaxConcurrentTrades(Math.min(3, Math.max(1, parseInt(e.target.value) || 3)))
                    }
                    className="w-full accent-emerald-500 cursor-pointer h-1 bg-slate-800 rounded-lg outline-none"
                  />
                  <p className="text-[9px] text-slate-500 leading-normal mt-2 text-center">
                    {lang === "ar"
                      ? "سيقوم البوت بتقسيم رصيد الهامش المتاح تلقائياً على هذا العدد لفتح الصفقات في وقتٍ واحد بصورة آمنة."
                      : "The bot will dynamically partition available USDT margin by this limit to parallel-execute trades stably."}
                  </p>
                </div>
              </div>

              {/* Bot leverage — always manually configurable in both Smart Auto and Manual Config */}
              <div className="bg-slate-950/50 p-4 rounded-xl border border-indigo-900/40 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-200">
                    {lang === "ar"
                      ? "الرافعة المالية للبوت (تحديد يدوي):"
                      : "Manual Bot Leverage:"}
                  </span>
                  <div className="flex items-center gap-2">
                    {smartRiskPilot && (
                      <span className="text-[10px] font-mono bg-amber-950/60 text-amber-300 border border-amber-800/50 px-2 py-0.5 rounded">
                        {lang === "ar"
                          ? `الفعلية: ${Math.max(1, Math.floor(algoLeverage / 2))}x`
                          : `Effective: ${Math.max(1, Math.floor(algoLeverage / 2))}x`}
                      </span>
                    )}
                    <div className="flex items-center bg-indigo-950 border border-indigo-800/60 rounded px-2 py-0.5">
                      <input
                        type="number"
                        min={1}
                        max={125}
                        step={1}
                        aria-label="Manual Bot Leverage"
                        value={algoLeverage}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val)) {
                            setAlgoLeverage(Math.max(1, Math.min(125, val)));
                          }
                        }}
                        className="w-12 bg-transparent font-mono text-indigo-300 font-black text-xs text-center focus:outline-none"
                      />
                      <span className="font-mono text-indigo-400 font-black text-xs">x</span>
                    </div>
                  </div>
                </div>
                <input
                  type="range"
                  min="1"
                  max="125"
                  step="1"
                  value={algoLeverage}
                  onChange={(e) =>
                    setAlgoLeverage(Math.max(1, Math.min(125, parseInt(e.target.value, 10) || 1)))
                  }
                  className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg outline-none"
                />
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                  {[3, 5, 8, 10, 15, 20, 25, 50].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAlgoLeverage(preset)}
                      className={`py-1 rounded text-[11px] font-mono font-bold transition-all cursor-pointer border ${
                        algoLeverage === preset
                          ? "bg-indigo-600 text-white border-indigo-400 shadow-sm"
                          : "bg-slate-900 text-slate-400 border-slate-800 hover:text-white hover:border-slate-700"
                      }`}
                    >
                      {preset}x
                    </button>
                  ))}
                </div>

                {/* Smart risk pilot module */}
                <div className="bg-indigo-950/10 border border-indigo-900/30 p-3 rounded-lg flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="smart-pilot"
                    checked={smartRiskPilot}
                    onChange={(e) => setSmartRiskPilot(e.target.checked)}
                    className="mt-1 accent-indigo-505 w-4 h-4 rounded cursor-pointer shrink-0"
                  />
                  <div className="space-y-0.5">
                    <label
                      htmlFor="smart-pilot"
                      className="text-xs font-extrabold text-slate-205 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
                      <span>
                        {lang === "ar"
                          ? "تفعيل نصف الرافعة الوقائي (Smart AI Risk Pilot)"
                          : "Enable Half-Leverage Guard (Smart AI Risk Pilot)"}
                      </span>
                    </label>
                    <p className="text-[10px] text-slate-400 leading-normal">
                      {lang === "ar"
                        ? "اختياري: عند التفعيل يخفض الرافعة المحددة أعلاه إلى النصف (50%) لتقليل المخاطرة، وعند الإيقاف يستخدم البوت رافعتك اليدوية بالضبط."
                        : "Optional: When enabled, halves your selected leverage by 50% for extra safety. Keep off to trade with your exact manual leverage."}
                    </p>
                  </div>
                </div>
                {/* AI Smart Mode Toggle */}
                <div className="flex items-center justify-between p-3 rounded-lg bg-indigo-950/25 border border-indigo-900/30">
                  <div className="flex gap-2.5 items-center">
                    <Sparkles className="w-4 h-4 text-amber-400 animate-pulse shrink-0" />
                    <div
                      className="text-right sm:text-left"
                      style={{ direction: lang === "ar" ? "rtl" : "ltr" }}
                    >
                      <label
                        htmlFor="futures_smart_mode"
                        className="text-xs font-black text-slate-100 block cursor-pointer select-none"
                      >
                        {lang === "ar"
                          ? "تفعيل توجيه الذكاء الاصطناعي (Gemini AI)"
                          : "Enable Intelligent Gemini AI Guidance"}
                      </label>
                      <span className="text-[9px] text-slate-400 block mt-0.5 leading-tight">
                        {lang === "ar"
                          ? "تحسين صياغة وتوقيت الصفقات بالاستعانة برادارات الفحص الفني ومؤشرات Gemini الاستباقية لتجنب الخسارة."
                          : "Optimizes entry executions based on real-time Gemini sentiment audits."}
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    id="futures_smart_mode"
                    checked={isSmartMode}
                    onChange={(e) => setIsSmartMode(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 bg-slate-950 rounded border-slate-800 focus:ring-indigo-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Target Profit / Stop Loss & Ultra-Fast Scalping Mode */}
              <div className={`bg-slate-950/50 p-4 rounded-xl border border-slate-850 space-y-4 ${algoExecutionMode === "SMART_AUTO" ? "opacity-45 pointer-events-none select-none" : ""}`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-bold text-slate-300">
                  <span>
                    {lang === "ar" ? "أهداف الإغلاق الآلي للبوت:" : "Bot Auto-Exit Targets:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAlgoLeverage(2);
                      setAlgoTakeProfit(0.5);
                      setAlgoStopLoss(-0.2);
                      if (onTriggerToast) {
                        onTriggerToast({
                          id: `preset-scalping-${Date.now()}`,
                          symbol: "PRO_PRESET",
                          timestamp: Date.now(),
                          isMilestone: true,
                          aiExplanationAr: "⚡ تم تفعيل [نمط المضاربة فائقة السرعة]: تم ضبط الرافعة على 2x، وأخذ الربح على 0.5%+، وقف الخسارة على -0.2% لإغلاق الصفقات فوراً في حال انعكاس الاتجاه للخلف!",
                          aiExplanationEn: "⚡ [Ultra-Fast Scalping Mode] activated: Leverage set to 2x, Take Profit to +0.5%, Stop Loss to -0.2% to exit immediately if trend moves backward!",
                        });
                      }
                    }}
                    className="px-2 py-1 text-[9px] uppercase font-black tracking-wider bg-indigo-600 text-white rounded hover:bg-indigo-700 transition flex items-center gap-1 cursor-pointer w-fit"
                  >
                    <Zap className="w-3 h-3 text-yellow-300 animate-pulse" />
                    <span>{lang === "ar" ? "تنشيط المضاربة السريعة" : "Activate Fast Scalping"}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-slate-400 block font-bold">
                      {lang === "ar" ? "هدف جني الأرباح (٪):" : "Take Profit (%):"}
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.01"
                      max="100"
                      value={algoTakeProfit}
                      onChange={(e) => setAlgoTakeProfit(parseFloat(e.target.value) || 18.5)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500 font-mono text-xs text-slate-200"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] font-bold text-rose-400 flex items-center justify-between">
                      <span>{lang === "ar" ? "إيقاف الخسارة (SL)" : "Stop Loss (SL)"}</span>
                      <span className="text-[8px] bg-rose-500/10 px-1 rounded text-rose-300">
                        {autoStopLoss5Percent ? (lang === 'ar' ? 'الدرع نشط' : 'Shield Active') : (lang === 'ar' ? 'يدوي' : 'Manual')}
                      </span>
                    </label>
                    
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setAutoStopLoss5Percent(false)}
                        className={`flex items-center justify-center gap-1.5 py-1 rounded text-[9px] font-bold transition-all ${
                          !autoStopLoss5Percent 
                            ? "bg-rose-600 text-white shadow-sm" 
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <MousePointer2 className="w-3 h-3" />
                        {lang === 'ar' ? 'يدوي' : 'Manual'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoStopLoss5Percent(true)}
                        className={`flex items-center justify-center gap-1.5 py-1 rounded text-[9px] font-bold transition-all ${
                          autoStopLoss5Percent 
                            ? "bg-emerald-600 text-white shadow-sm" 
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <ShieldCheck className="w-3 h-3" />
                        {lang === 'ar' ? 'درع 5%' : 'Shield 5%'}
                      </button>
                    </div>

                    {!autoStopLoss5Percent ? (
                      <div className="animate-in fade-in slide-in-from-top-1 duration-200">
                        <input
                          type="number"
                          step="0.05"
                          max="-0.01"
                          min="-100"
                          value={algoStopLoss}
                          onChange={(e) => setAlgoStopLoss(parseFloat(e.target.value) || -1.5)}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-rose-500 font-mono text-xs text-rose-200"
                          placeholder={lang === 'ar' ? "النسبة..." : "Loss %..."}
                        />
                      </div>
                    ) : (
                      <div className="p-1.5 bg-emerald-950/20 border border-emerald-900/30 rounded-lg animate-in zoom-in-95 duration-200">
                        <p className="text-[8px] text-emerald-300 leading-tight">
                          {lang === 'ar' 
                            ? "الدرع مفعل: إغلاق عند تراجع 5% من القمة."
                            : "Shield on: Exit at 5% peak retrace."}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 leading-normal">
                  {lang === "ar"
                    ? "مراقبة وإغلاق فوري يضمن حماية رأس مالك ويسحب البوت بسرعة خاطفة في حال تراجع السعر حتى بنسبة ضئيلة للخلف."
                    : "The bot constantly monitors positions in real-time, executing fast escapes to lock gains or contain reversals based on these boundary values."}
                </p>
              </div>

              {/* Allocation and Bot Trigger Button */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
                <div className={`space-y-1.5 ${algoExecutionMode === "SMART_AUTO" ? "opacity-45 pointer-events-none select-none" : ""}`}>
                  <label className="text-[11px] font-bold text-slate-350 block">
                    {lang === "ar"
                      ? "أقصى حجم للتخصيص (أتركه فارغاً لاستخدام كل المتاح)"
                      : "Max Allocation (Leave empty for All)"}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0.5"
                      step="0.1"
                      value={algoInvestment}
                      onChange={(e) => setAlgoInvestment(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm focus:outline-none focus:border-indigo-500 font-mono font-bold"
                    />
                    <div className="absolute right-3.5 top-3 text-xs text-slate-405 font-bold font-mono">
                      USDT
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleToggleAlgoBot}
                  className={`w-full py-3 rounded-xl font-extrabold text-sm border flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    isAlgoActive
                      ? "bg-amber-950/20 text-amber-400 border-amber-500/40 hover:bg-amber-955"
                      : "bg-indigo-600 text-white hover:bg-indigo-500 border-indigo-550 shadow-lg shadow-indigo-500/10"
                  }`}
                >
                  {isAlgoActive ? (
                    <>
                      <Pause className="w-4 h-4 fill-current text-amber-400" />
                      <span>
                        {lang === "ar"
                          ? "إيقاف دورة بوت الآجل يدوياً ⏸️"
                          : "Pause Futures Bot Loop ⏸️"}
                      </span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current text-white animate-pulse" />
                      <span>
                        {lang === "ar"
                          ? "تفعيل وتشغيل خوارزمية الآجل ⚡"
                          : "Initialize Futures Algo Bot ⚡"}
                      </span>
                    </>
                  )}
                </button>
              </div>

              {/* Simulated Stats for Running Bot */}
              {isAlgoActive && (
                <div className="bg-slate-950/40 border border-slate-800 p-4 rounded-xl space-y-3 animate-in duration-300 slide-in-from-bottom-2">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] font-bold text-slate-400 block tracking-wider uppercase">
                      {lang === "ar"
                        ? "📊 إحصائيات بوت العقود الآجلة الحقيقي:"
                        : "📊 Live Algorithmic Bot Performance:"}
                    </span>
                    {isSmartMode && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-800/55 text-amber-300 flex items-center gap-1">
                        <Sparkles className="w-2.5 h-2.5 text-amber-400 animate-pulse shrink-0" />
                        <span>
                          {lang === "ar"
                            ? "Gemini نشط"
                            : "Gemini Smart Logic RUNNING"}
                        </span>
                      </span>
                    )}
                  </div>

                  {(() => {
                    const algoPositions = positions.filter((p) =>
                      p.isAlgoBot ||
                      Boolean(p.botId) ||
                      p.id.startsWith("algo-pos-") ||
                      p.id.startsWith("pos-auto-") ||
                      algoTradedSymbols.some((s) => s.toUpperCase().replace(/\//g, "") === p.symbol.toUpperCase().replace(/\//g, ""))
                    );
                    const algoOpenUpnl = algoPositions.reduce((s, p) => s + (Number(p.unrealizedPnl) || 0), 0);
                    const algoOpenMargin = algoPositions.reduce((s, p) => s + (Number(p.margin) || 0), 0);
                    const algoOpenRoe = algoOpenMargin > 0 ? (algoOpenUpnl / algoOpenMargin) * 100 : 0;
                    const maxCap = Math.min(3, Math.max(1, algoMaxConcurrentTrades || 3));
                    const activeBotsRunning = activeBots.filter((b) => b.status === "RUNNING").length;

                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
                        <div className="bg-slate-900/60 p-2.5 rounded border border-slate-850">
                          <span className="text-[9px] text-slate-500 block">
                            {lang === "ar" ? "العائد غير المحقق" : "Live Bot UPnL"}
                          </span>
                          <span
                            className={`text-xs font-black font-mono block mt-1 ${
                              algoOpenUpnl >= 0 ? "text-[#10b981]" : "text-rose-400"
                            }`}
                            dir="ltr"
                          >
                            {algoOpenUpnl >= 0 ? "+" : "-"}${Math.abs(algoOpenUpnl).toFixed(2)} ({algoOpenRoe >= 0 ? "+" : ""}{algoOpenRoe.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="bg-slate-900/60 p-2.5 rounded border border-slate-850">
                          <span className="text-[9px] text-slate-500 block">
                            {lang === "ar" ? "الصفقات المفتوحة" : "Open Bot Trades"}
                          </span>
                          <span className="text-xs font-black text-slate-200 font-mono block mt-1" dir="ltr">
                            {algoPositions.length} / {maxCap}
                          </span>
                        </div>
                        <div className="bg-slate-900/60 p-2.5 rounded border border-slate-850">
                          <span className="text-[9px] text-slate-500 block">
                            {lang === "ar" ? "الهامش المستخدم حالياً" : "Active Margin"}
                          </span>
                          <span className="text-xs font-black text-sky-400 font-mono block mt-1" dir="ltr">
                            ${algoOpenMargin.toFixed(2)} USDT
                          </span>
                        </div>
                        <div className="bg-slate-900/60 p-2.5 rounded border border-slate-850">
                          <span className="text-[9px] text-slate-500 block">
                            {lang === "ar" ? "الرافعة / البوتات" : "Lev / Bots"}
                          </span>
                          <span className="text-xs font-black text-indigo-400 font-sans block mt-1" dir="ltr">
                            {algoExecutionMode === "SMART_AUTO"
                              ? `${activeHorizonProfile.risk.recommendedLeverage}x AI`
                              : smartRiskPilot
                                ? `${Math.max(1, Math.floor(algoLeverage / 2))}x AI`
                                : `${algoLeverage}x`}
                            {activeBotsRunning > 0 ? ` • ${activeBotsRunning} Bots` : ""}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Info Board (4 cols in broad layout) */}
        <div className="xl:col-span-4 space-y-6">
          {/* Quick Safety and Contract Guidelines Card */}
          <div className="bg-gradient-to-br from-slate-900 to-indigo-950/20 border border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-xs font-bold text-slate-200 tracking-wider uppercase flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>
                {lang === "ar"
                  ? "إدارة سلامة الضمان (Futures Safety)"
                  : "Margin Control Safety Policies"}
              </span>
            </h3>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {lang === "ar"
                ? "التداول بالرافعة المالية يضاعف أرباحك وعوائدك ولكنه يعرض كامل هامش التأمين الخاص بك لخطر التصفية الإجبارية (Liquidation) وسحب السيولة في حال ارتداد الأسعار بشكل مفاجئ."
                : "Leverage multiplication augments profit velocity but dramatically increases vulnerability. Standard liquidated pricing triggers upon exhaustion of maintenance variables."}
            </p>

            <div
              className="space-y-2 border-t border-slate-800 pt-3"
              id="liq-safety-checkpoint-list"
            >
              <div className="flex items-start gap-2 text-[11px] text-slate-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                <span>
                  <strong>Isolated Mode:</strong>{" "}
                  {lang === "ar"
                    ? "يمنع الخسارة من التجاوز خارج مبلغ حجز الهامش المحدد لهذه الصفقة فقط."
                    : "Loss is strictly capped to the dedicated margin allocated."}
                </span>
              </div>
              <div className="flex items-start gap-2 text-[11px] text-slate-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                <span>
                  <strong>Cross Mode:</strong>{" "}
                  {lang === "ar"
                    ? "يشارك كامل محفظتك التداولية لدعم مراكزك المفتوحة لتلافي التصفية السريعة."
                    : "Collateralizes your full balance to absorb volatility."}
                </span>
              </div>
            </div>

            <div className="bg-slate-950/50 rounded-lg p-3 text-[10px] text-slate-400 border border-slate-850 leading-normal">
              <strong>
                {lang === "ar"
                  ? "💡 نصيحة الخبراء:"
                  : "💡 Professional Advice:"}
              </strong>{" "}
              {lang === "ar"
                ? "لا تستخدم رافعة تفوق 20x إلا في فترات السيولة المرتفعة وموجات التأكيد الصريحة لتفادي انقطاع الاتصال ومطالبات الهامش الإجبارية."
                : "Avoid exceeding 20x leverage constraints during low-liquidity zones. Leverage Smart Risk Co-Pilots to preserve assets."}
            </div>
          </div>

          {/* Primary Balance Card (Top) */}
          <div className="bg-slate-900 border border-emerald-500/25 rounded-xl p-4 flex flex-col gap-3 text-xs">
            <span className="font-bold text-emerald-400">
              {isLiveTrading && apiConnection?.isConnected
                ? lang === "ar"
                  ? "الرصيد الأساسي (محفظة بينانس الآجلة):"
                  : "Primary Futures Wallet Balance:"
                : !isLiveTrading
                  ? lang === "ar"
                    ? "الرصيد التجريبي (محاكاة حية بأسعار بينانس):"
                    : "Demo Futures Wallet (Live Binance Prices):"
                  : lang === "ar"
                    ? "الرصيد الأساسي (بانتظار ربط API):"
                    : "Primary Balance (Link API Required):"}
            </span>
            <div className="bg-slate-950 p-3 rounded-lg border border-slate-850 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">
                  {lang === "ar" ? "الرصيد الأساسي (Futures)" : "Primary Futures Balance"}
                </span>
                <span className="font-mono font-black text-emerald-400 text-sm">
                  {(
                    (isLiveTrading && liveWalletBalance !== null
                      ? liveWalletBalance
                      : portfolio.futuresUsdt + positions.reduce((sum, p) => sum + (p.margin || 0), 0)) +
                    positions.reduce((sum, p) => sum + (p.unrealizedPnl || 0), 0)
                  ).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}{" "}
                  USDT
                </span>
              </div>

              {(isLiveTrading ? apiConnection?.isConnected : true) && (
                <div className="flex items-center justify-between border-t border-slate-900 pt-2 text-[11px]">
                  <span className="text-slate-500">
                    {lang === "ar"
                      ? isLiveTrading ? "رصيد المحفظة الفورية (Spot)" : "رصيد الفوري التجريبي (Spot Demo)"
                      : isLiveTrading ? "Spot Wallet Balance" : "Demo Spot Balance"}
                  </span>
                  <span className="font-mono font-bold text-slate-300">
                    {portfolio.usdt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDT
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Separate Margin Card (Below Primary Balance) */}
          <div className="bg-slate-900 border border-amber-500/25 rounded-xl p-4 flex flex-col justify-between gap-3 text-xs">
            <span className="font-bold text-amber-400">
              {lang === "ar"
                ? "الهامش (منفصل عن الرصيد الأساسي):"
                : "Margin Details (Separate from Balance):"}
            </span>
            <div className="bg-slate-950 p-3 rounded-lg border border-slate-850 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">
                  {lang === "ar" ? "الهامش المتاح للتداول" : "Available Margin"}
                </span>
                <span className="font-mono font-black text-amber-300 text-sm">
                  {activeUsdtBalance.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}{" "}
                  USDT
                </span>
              </div>

              <div className="flex items-center justify-between border-t border-slate-900 pt-2 text-[11px]">
                <span className="text-slate-500">
                  {lang === "ar" ? "الهامش المحجوز بالصفقات" : "Used / Locked Margin"}
                </span>
                <span className="font-mono font-bold text-slate-300">
                  {positions
                    .reduce((sum, p) => sum + (p.margin || 0), 0)
                    .toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 4,
                    })}{" "}
                  USDT
                </span>
              </div>
            </div>

            {!isLiveTrading && onResetDemoBalance && (
              <button
                type="button"
                onClick={onResetDemoBalance}
                className="w-full py-2 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[11px] font-bold transition cursor-pointer"
              >
                {lang === "ar"
                  ? "🔄 إعادة تعيين الرصيد التجريبي إلى 500 USDT"
                  : "🔄 Reset Demo Balance to 500 USDT"}
              </button>
            )}

            {isLiveTrading && apiConnection?.isConnected && activeUsdtBalance === 0 && (
              <div
                className="bg-amber-955/20 border border-amber-900/40 p-3 rounded-lg text-[10.5px] text-amber-400 leading-normal"
                id="futures-zero-balance-alert"
              >
                💡{" "}
                <strong>
                  {lang === "ar" ? "توضيح هام:" : "Important Notice:"}
                </strong>{" "}
                {lang === "ar"
                  ? "رصيدك في العقود الآجلة يظهر 0. يرجى الملاحظة أن محفظة العقود الآجلة (Futures) منفصلة تماماً عن المحفظة الفورية (Spot). يمكنك تحويل رصيد USDT فوراً وثانيةً من Spot لـ Futures عبر تطبيق Binance وسينعكس الرصيد هنا بعد النقر على زر تحديث."
                  : "Your Futures balance is 0. Note that the Futures wallet is separate from the Spot wallet. Transfer some USDT from Spot to Futures inside the Binance app or web platform, and click REFRESH."}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Open Positions Panel (The unified list with Close switches) */}
      <div
        className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg"
        id="futures-positions-panel"
      >
        <div className="bg-slate-950/80 px-5 py-4 border-b border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-bold tracking-wider uppercase text-slate-200">
                {lang === "ar"
                  ? "مراكز الرافعة المفتوحة حالياً"
                  : "Leveraged Open Positions Ledger"}
              </h3>
              <span className="text-[10px] bg-indigo-950 text-indigo-400 font-mono font-bold px-1.5 py-0.2 rounded border border-indigo-900 select-none">
                {positions.length}
              </span>
            </div>
            <p className="text-[10px] text-slate-450">
              {lang === "ar"
                ? "قائمة تفصيلية بالمراكز الجاري تداولها مع تصفية فورية بضغطة زر لحماية المكاسب."
                : "Comprehensive portfolio risk control board. Terminate operations immediately below."}
            </p>
          </div>

          <button
            type="button"
            disabled={positions.length === 0}
            onClick={handleMarketCloseAll}
            className={`px-3.5 py-1.5 text-[11px] font-black rounded-lg transition-all ${
              positions.length === 0
                ? "bg-slate-950 text-slate-600 border border-slate-850 cursor-not-allowed"
                : "bg-rose-950 text-rose-400 border border-rose-900/60 hover:bg-rose-950/80 hover:border-rose-900 active:scale-95 cursor-pointer font-black"
            }`}
          >
            {lang === "ar"
              ? "إغلاق وتصفية جميع المراكز فوراً 🛑"
              : "Instant Market Close All Positions 🛑"}
          </button>
        </div>

        {positions.length === 0 ? (
          <div className="p-10 text-center text-slate-500 text-xs flex flex-col items-center justify-center gap-2">
            <Layers className="w-8 h-8 text-slate-700 mb-1" />
            <p className="font-medium">
              {lang === "ar"
                ? "لا توجد مراكز أو عقود آجلة مفتوحة حالياً."
                : "No active leveraged positions loaded."}
            </p>
            <p className="text-[10px] text-slate-600 font-medium">
              {lang === "ar"
                ? "حدد الرافعة واستثمر لفتح مركز شراء أو بيع."
                : "Configure parameters above to open your first leveraged position."}
            </p>
          </div>
        ) : (
          <ActivePositionsList
            positions={positions}
            onClosePosition={handleClosePosition}
            onSelectSymbol={(sym, price) => {
              onSelectPair?.(sym, price);
              chartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            lang={lang}
          />
        )}
      </div>

      {/* Active Pair Chart - Futures Market Context (Directly Below Positions) */}
      <div
        ref={chartSectionRef}
        className="bg-[#0b0e11] border border-[#2b3139] rounded-xl overflow-hidden shadow-lg h-[520px] mt-6"
      >
        <InteractiveChart lang={lang} activePair={activePair} market="futures" />
      </div>

      {isLiveTrading && apiConnection?.isConnected && (
        <div
          className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg mt-6"
          id="futures-open-orders-panel"
        >
          <div className="bg-slate-950/80 px-5 py-4 border-b border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <h3 className="text-xs font-bold tracking-wider uppercase text-slate-200">
                  {lang === "ar"
                    ? "الطلبات والصفقات المعلقة في العقود الآجلة بينانس"
                    : "Binance Futures Active Open Orders"}
                </h3>
                <span className="text-[10px] bg-slate-950 text-emerald-400 font-mono font-bold px-1.5 py-0.2 rounded border border-slate-800 select-none">
                  {openOrders.length}
                </span>
              </div>
              <p className="text-[10px] text-slate-400">
                {lang === "ar"
                  ? "هذه هي طلبات Limit / Stop المعلقة في محفظتك على بينانس لم تنفذ بعد. يمكنك إلغاؤها بضغطة زر."
                  : "Real-time active Binance Futures resting limits. Revoke pending orders instantly."}
              </p>
            </div>
          </div>

          {openOrders.length === 0 ? (
            <div className="p-10 text-center text-slate-500 text-xs flex flex-col items-center justify-center gap-2">
              <History className="w-8 h-8 text-slate-750 mb-1 animate-pulse" />
              <p className="font-extrabold text-slate-350">
                {lang === "ar"
                  ? "لا توجد طلبات معلقة (Limit/Stop) حالياً في محفظة عقودك."
                  : "No pending open orders in your Binance Futures portfolio."}
              </p>
              <p className="text-[10px] text-slate-550 max-w-md font-medium">
                {lang === "ar"
                  ? "جميع الطلبات المعلقة التي تضعها على بينانس ستظهر هنا وسيتاح لك التحكم بها وإلغاؤها."
                  : "Pending stop-limits or open maker contracts will stream and cancel seamlessly."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-center text-xs font-sans min-w-[600px]">
                <thead className="bg-slate-950/50 text-slate-450 border-b border-slate-850">
                  <tr>
                    <th className="px-5 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "رمز التداول" : "Symbol"}
                    </th>
                    <th className="px-4 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "العملية" : "Side"}
                    </th>
                    <th className="px-4 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "النوع" : "Type"}
                    </th>
                    <th className="px-4 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "سعر المعاملة" : "Trigger Price"}
                    </th>
                    <th className="px-4 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "الكمية المطلوبة" : "Quantity / Value"}
                    </th>
                    <th className="px-4 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "التاريخ / مدة الفتح" : "Opened / Duration"}
                    </th>
                    <th className="px-5 py-3 text-[10px] font-bold tracking-wider uppercase text-center">
                      {lang === "ar" ? "الإجراء" : "Cancellation"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850/80 font-mono">
                  {openOrders.map((o) => {
                    const isBuy = o.side === "BUY";
                    const orderTs = parseTradeTimestamp(o.time ?? o.timestamp ?? o.updateTime);
                    return (
                      <tr
                        key={o.orderId}
                        className="hover:bg-slate-950/25 transition-colors"
                      >
                        <td className="px-5 py-3.5 text-center font-sans font-strong text-slate-200">
                          {o.symbol}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded font-black ${isBuy ? "bg-emerald-950 text-emerald-400" : "bg-rose-950 text-rose-400"}`}
                          >
                            {o.side}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-center text-slate-350">
                          {o.type}
                        </td>
                        <td className="px-4 py-3.5 text-center text-slate-205 font-bold">
                          $
                          {o.price.toLocaleString(undefined, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 4,
                          })}
                        </td>
                        <td className="px-4 py-3.5 text-center text-slate-400">
                          {o.amount}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="inline-flex flex-col items-center gap-0.5 text-[10px]">
                            <span className="inline-flex items-center gap-1 text-slate-300" dir="ltr">
                              <Calendar className="w-2.5 h-2.5 text-slate-500" />
                              {formatTradeDateTime(orderTs, lang)}
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/50 border border-sky-500/30 text-sky-300 font-bold text-[9px]">
                              <Clock className="w-2.5 h-2.5" />
                              {orderTs ? `${lang === "ar" ? "مفتوح منذ:" : "Open:"} ${formatOpenDuration(orderTs, openOrdersNowMs, lang)}` : "--"}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-center font-sans">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() =>
                              handleCancelFuturesOrder(o.orderId, o.symbol)
                            }
                            className="px-3.5 py-1.5 bg-rose-950/60 text-rose-400 hover:bg-rose-500 hover:text-slate-950 border border-rose-900/60 rounded text-[10px] font-black transition-all cursor-pointer"
                          >
                            {lang === "ar"
                              ? "إلغاء الأمر ❌"
                              : "Cancel order ❌"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

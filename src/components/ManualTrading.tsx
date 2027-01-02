/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { MarketPair, OrderType, OrderSide, TradeOrder, AdvisorTargetPlan } from '../types';
import { generateOrderBook, ARABIC_DICT } from '../utils/marketData';
import { ArrowDownRight, ArrowUpLeft, AlertTriangle, HelpCircle, CheckCircle2, Download, Lock, Target, Wallet, Clock, Calendar } from 'lucide-react';
import {
  ADVISOR_TARGET_UPDATED_EVENT,
  formatAdvisorPrice,
  getAdvisorTarget,
  isPlanPriceValidForSide,
} from '../utils/advisorTargets';
import { emitSettingsDirty } from '../utils/cloudSyncBus';
import { formatOpenDuration, formatTradeDateTime, parseTradeTimestamp, useNowTick } from '../utils/tradeTime';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';

import type { SpotAutoPosition } from './SpotAutoTrader';

interface ManualTradingProps {
  lang: 'ar' | 'en';
  activePair: MarketPair;
  pairs?: MarketPair[];
  onSubmitOrder: (order: Omit<TradeOrder, 'id' | 'timestamp' | 'status'>) => Promise<boolean> | boolean | void;
  orders: TradeOrder[];
  portfolio: { usdt: number; btc: number; [key: string]: any };
  isLiveTrading?: boolean;
  onResetDemoBalance?: () => void;
  managedSpotPositions?: SpotAutoPosition[];
  onSellManagedSpotPosition?: (id: string) => Promise<void> | void;
  onAdoptManualSpotHolding?: (holding: {
    symbol: string;
    baseAsset: string;
    qty: number;
    entryPrice: number;
    openedAt?: number | null;
  }) => void;
}

export default function ManualTrading({
  lang,
  activePair,
  pairs = [],
  onSubmitOrder,
  orders,
  portfolio,
  isLiveTrading = false,
  onResetDemoBalance,
  managedSpotPositions = [],
  onSellManagedSpotPosition,
  onAdoptManualSpotHolding,
}: ManualTradingProps) {
  const d = ARABIC_DICT;
  const baseKey = String(activePair.baseAsset || '').toLowerCase();
  const selectedBaseBalance = Number(portfolio?.[baseKey] ?? (baseKey === 'btc' ? portfolio.btc : 0)) || 0;
  const safeSpotUsdt = Number(portfolio?.usdt) || 0;

  // Settings Lock State (defaults to true for maximum persistence/security)
  const [lockSettingsGlobally, setLockSettingsGlobally] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_spot_manual_lock_global");
    return saved === null ? true : saved === "true";
  });

  // Form states
  const [orderSide, setOrderSide] = useState<OrderSide>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_side" : "almoharif_spot_manual_side";
    const saved = localStorage.getItem(key);
    return (saved === 'BUY' || saved === 'SELL') ? saved : 'BUY';
  });

  const [orderType, setOrderType] = useState<OrderType>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_type" : "almoharif_spot_manual_type";
    const saved = localStorage.getItem(key);
    return (saved === 'LIMIT' || saved === 'MARKET' || saved === 'STOP_LIMIT') ? saved : 'MARKET';
  });

  const [price, setPrice] = useState<string>(() => {
    const saved = localStorage.getItem(`almoharif_spot_manual_price_${activePair.symbol}`);
    return saved !== null ? saved : activePair.currentPrice.toString();
  });

  const [amount, setAmount] = useState<string>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_amount" : `almoharif_spot_manual_amount_${activePair.symbol}`;
    const saved = localStorage.getItem(key);
    return saved !== null ? saved : '0.01';
  });

  const [takeProfit, setTakeProfit] = useState<string>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_tp" : `almoharif_spot_manual_tp_${activePair.symbol}`;
    const saved = localStorage.getItem(key);
    return saved !== null ? saved : '';
  });

  const [stopLoss, setStopLoss] = useState<string>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_sl" : `almoharif_spot_manual_sl_${activePair.symbol}`;
    const saved = localStorage.getItem(key);
    return saved !== null ? saved : '';
  });
  
  const priceRef = React.useRef(price);
  React.useEffect(() => { priceRef.current = price; }, [price]);

  const activePriceRef = React.useRef(activePair.currentPrice);
  React.useEffect(() => { activePriceRef.current = activePair.currentPrice; }, [activePair.currentPrice]);
  
  const spotLeverage = 1;
  const [useAiStopLoss, setUseAiStopLoss] = useState<boolean>(() => {
    const isGlobal = (localStorage.getItem("almoharif_spot_manual_lock_global") ?? "true") === "true";
    const key = isGlobal ? "almoharif_spot_manual_global_use_ai_sl" : `almoharif_spot_manual_use_ai_sl_${activePair.symbol}`;
    const saved = localStorage.getItem(key);
    return saved === 'true';
  });
  const [useAdvisorTargets, setUseAdvisorTargets] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_spot_use_advisor_targets");
    return saved === null ? true : saved === 'true';
  });
  const [advisorTpLevel, setAdvisorTpLevel] = useState<1 | 2 | 3>(() => {
    const saved = Number(localStorage.getItem("almoharif_spot_advisor_tp_level"));
    return saved === 2 ? 2 : saved === 3 ? 3 : 1;
  });
  const [advisorPlan, setAdvisorPlan] = useState<AdvisorTargetPlan | null>(() =>
    getAdvisorTarget(activePair.symbol)
  );

  const persistKeyAndDirty = React.useCallback((key: string, val: string) => {
    try {
      if (localStorage.getItem(key) !== val) {
        localStorage.setItem(key, val);
        emitSettingsDirty();
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    persistKeyAndDirty("almoharif_spot_use_advisor_targets", String(useAdvisorTargets));
  }, [useAdvisorTargets, persistKeyAndDirty]);

  useEffect(() => {
    persistKeyAndDirty("almoharif_spot_advisor_tp_level", String(advisorTpLevel));
  }, [advisorTpLevel, persistKeyAndDirty]);

  useEffect(() => {
    const refresh = () => setAdvisorPlan(getAdvisorTarget(activePair.symbol));
    refresh();
    window.addEventListener(ADVISOR_TARGET_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(ADVISOR_TARGET_UPDATED_EVENT, refresh);
  }, [activePair.symbol]);

  useEffect(() => {
    const onCloudApplied = () => {
      try {
        const gLock = localStorage.getItem("almoharif_spot_manual_lock_global");
        const isGlobal = gLock === null ? true : gLock === "true";
        setLockSettingsGlobally(isGlobal);
        const sideVal = localStorage.getItem(isGlobal ? "almoharif_spot_manual_global_side" : "almoharif_spot_manual_side");
        if (sideVal === "BUY" || sideVal === "SELL") setOrderSide(sideVal);
        const typeVal = localStorage.getItem(isGlobal ? "almoharif_spot_manual_global_type" : "almoharif_spot_manual_type");
        if (typeVal === "LIMIT" || typeVal === "MARKET") setOrderType(typeVal);
        if (isGlobal) {
          const amtVal = localStorage.getItem("almoharif_spot_manual_global_amount");
          if (amtVal !== null) setAmount(amtVal);
          const tpVal = localStorage.getItem("almoharif_spot_manual_global_tp");
          if (tpVal !== null) setTakeProfit(tpVal);
          const slVal = localStorage.getItem("almoharif_spot_manual_global_sl");
          if (slVal !== null) setStopLoss(slVal);
          const aiSlVal = localStorage.getItem("almoharif_spot_manual_global_use_ai_sl");
          if (aiSlVal !== null) setUseAiStopLoss(aiSlVal === "true");
        }
        const useAdv = localStorage.getItem("almoharif_spot_use_advisor_targets");
        if (useAdv !== null) setUseAdvisorTargets(useAdv === "true");
        const tpLvl = Number(localStorage.getItem("almoharif_spot_advisor_tp_level"));
        if (tpLvl === 1 || tpLvl === 2 || tpLvl === 3) setAdvisorTpLevel(tpLvl);
        setAdvisorPlan(getAdvisorTarget(activePair.symbol));
      } catch { /* ignore */ }
    };
    window.addEventListener("almoharif:cloud-config-applied", onCloudApplied);
    return () => window.removeEventListener("almoharif:cloud-config-applied", onCloudApplied);
  }, [activePair.symbol]);

  const applyAdvisorPlanToForm = React.useCallback((plan: AdvisorTargetPlan | null, tpLevel: 1 | 2 | 3) => {
    if (!plan) return;
    const chosenTp = tpLevel === 3 ? plan.tp3 : tpLevel === 2 ? plan.tp2 : plan.tp1;
    if (chosenTp > 0) setTakeProfit(formatAdvisorPrice(chosenTp, activePriceRef.current || plan.entryMid));
    if (plan.stopLoss > 0) setStopLoss(formatAdvisorPrice(plan.stopLoss, activePriceRef.current || plan.entryMid));
  }, []);

  useEffect(() => {
    if (useAdvisorTargets && advisorPlan && advisorPlan.side === orderSide) {
      applyAdvisorPlanToForm(advisorPlan, advisorTpLevel);
    }
  }, [useAdvisorTargets, advisorPlan, orderSide, advisorTpLevel, applyAdvisorPlanToForm]);

  // Save changes to localStorage & queue cloud sync only when actually changed
  useEffect(() => {
    persistKeyAndDirty("almoharif_spot_manual_lock_global", String(lockSettingsGlobally));
  }, [lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_side" : "almoharif_spot_manual_side";
    persistKeyAndDirty(key, orderSide);
  }, [orderSide, lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_type" : "almoharif_spot_manual_type";
    persistKeyAndDirty(key, orderType);
  }, [orderType, lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    try {
      localStorage.setItem(`almoharif_spot_manual_price_${activePair.symbol}`, price);
    } catch { /* ignore */ }
  }, [price, activePair.symbol]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_amount" : `almoharif_spot_manual_amount_${activePair.symbol}`;
    persistKeyAndDirty(key, amount);
  }, [amount, activePair.symbol, lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_tp" : `almoharif_spot_manual_tp_${activePair.symbol}`;
    persistKeyAndDirty(key, takeProfit);
  }, [takeProfit, activePair.symbol, lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_sl" : `almoharif_spot_manual_sl_${activePair.symbol}`;
    persistKeyAndDirty(key, stopLoss);
  }, [stopLoss, activePair.symbol, lockSettingsGlobally, persistKeyAndDirty]);

  useEffect(() => {
    const key = lockSettingsGlobally ? "almoharif_spot_manual_global_use_ai_sl" : `almoharif_spot_manual_use_ai_sl_${activePair.symbol}`;
    persistKeyAndDirty(key, String(useAiStopLoss));
  }, [useAiStopLoss, activePair.symbol, lockSettingsGlobally, persistKeyAndDirty]);

  const isMountedRef = React.useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const formatSlPrice = (val: number, refPrice: number) => {
    const decimals = refPrice < 0.01 ? 6 : refPrice < 1 ? 4 : 2;
    return val.toFixed(decimals);
  };

  const calculateSmartSL = React.useCallback(async (signal?: AbortSignal, retryCount = 1) => {
    const refPrice = activePriceRef.current || parseFloat(priceRef.current) || 0;
    try {
      let klines: any[] = [];
      try {
        const klineResp = await nativeApiFetch(
          `/api/gateway/klines?symbol=${encodeURIComponent(activePair.symbol)}&interval=1h&limit=20`,
          { signal }
        );
        if (klineResp.ok) {
          const parsedKlines = await klineResp.json().catch(() => []);
          if (Array.isArray(parsedKlines)) klines = parsedKlines;
        }
      } catch (kErr: any) {
        if (kErr?.name === 'AbortError' || signal?.aborted) return;
      }

      const response = await nativeApiFetch('/api/ai/calculate-smart-sl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          symbol: activePair.symbol,
          side: orderSide,
          entryPrice: parseFloat(priceRef.current) || refPrice,
          currentPrice: refPrice,
          klines
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      if (isMountedRef.current && typeof data?.slPrice === 'number' && Number.isFinite(data.slPrice) && data.slPrice > 0) {
        setStopLoss(formatSlPrice(data.slPrice, refPrice));
      }
    } catch (error: any) {
      if (error?.name === 'AbortError' || signal?.aborted || !isMountedRef.current) return;
      const msg = String(error?.message || error || '');
      if (retryCount > 0 && msg.toLowerCase().includes('fetch')) {
        setTimeout(() => {
          if (isMountedRef.current && !signal?.aborted) {
            calculateSmartSL(signal, retryCount - 1);
          }
        }, 1200);
        return;
      }
      if (refPrice > 0 && isMountedRef.current) {
        const fallbackSl = refPrice * (orderSide === 'BUY' ? 0.95 : 1.05);
        setStopLoss(formatSlPrice(fallbackSl, refPrice));
      }
      console.warn('[Smart SL] Using local fallback due to transient network state:', msg);
    }
  }, [activePair.symbol, orderSide]);

  useEffect(() => {
    if (!useAiStopLoss) return;
    const controller = new AbortController();
    calculateSmartSL(controller.signal);
    return () => {
      controller.abort();
    };
  }, [useAiStopLoss, calculateSmartSL]);

  const [message, setMessage] = useState<{ text: string; type: 'success' | 'refused' } | null>(null);

  // Compute real-time open Spot holdings & live floating PnL from portfolio + Spot order ledger
  const liveSpotHoldings = useMemo(() => {
    const allMarketPairs = pairs.length > 0 ? pairs : [activePair];
    const items: {
      asset: string;
      symbol: string;
      qty: number;
      livePrice: number;
      avgEntry: number;
      marketValue: number;
      floatingPnl: number;
      floatingPct: number;
      openedAt: number | null;
    }[] = [];

    for (const [rawKey, rawVal] of Object.entries(portfolio || {})) {
      const key = String(rawKey).toLowerCase();
      if (key === 'usdt' || key === 'futuresusdt') continue;
      const qty = Number(rawVal);
      if (!Number.isFinite(qty) || qty <= 0.000001) continue;

      const matchedPair = allMarketPairs.find(
        p => (p.baseAsset || p.symbol.split('/')[0]).toLowerCase() === key
      );
      const symbol = matchedPair?.symbol || `${key.toUpperCase()}/USDT`;
      const livePrice =
        matchedPair && Number(matchedPair.currentPrice) > 0
          ? Number(matchedPair.currentPrice)
          : activePair.baseAsset.toLowerCase() === key
          ? Number(activePair.currentPrice) || 0
          : 0;

      // Estimate weighted average Spot BUY entry price for this asset
      const buyOrders = (orders || []).filter(
        o =>
          !o.isFutures &&
          o.side === 'BUY' &&
          o.status === 'FILLED' &&
          (o.symbol === symbol || o.symbol.split('/')[0].toLowerCase() === key) &&
          Number(o.price) > 0 &&
          Number(o.amount) > 0
      );
      const totalBoughtQty = buyOrders.reduce((s, o) => s + Number(o.amount), 0);
      const totalBoughtCost = buyOrders.reduce((s, o) => s + Number(o.price) * Number(o.amount), 0);
      const avgEntry = totalBoughtQty > 0 ? totalBoughtCost / totalBoughtQty : livePrice;

      const marketValue = qty * livePrice;
      const floatingPnl = livePrice > 0 && avgEntry > 0 ? (livePrice - avgEntry) * qty : 0;
      const floatingPct = avgEntry > 0 && livePrice > 0 ? ((livePrice - avgEntry) / avgEntry) * 100 : 0;

      const openedAtCandidates = buyOrders
        .map(o => parseTradeTimestamp(o.timestamp))
        .filter((t): t is number => t !== null);
      const openedAt = openedAtCandidates.length > 0 ? Math.min(...openedAtCandidates) : null;

      items.push({
        asset: key.toUpperCase(),
        symbol,
        qty,
        livePrice,
        avgEntry,
        marketValue,
        floatingPnl,
        floatingPct,
        openedAt,
      });
    }
    return items.sort((a, b) => b.marketValue - a.marketValue);
  }, [portfolio, pairs, activePair, orders]);

  const nowMs = useNowTick(1000, liveSpotHoldings.length > 0 || managedSpotPositions.length > 0);

  // Sync price if market order is selected or when pair switches
  // Optimized to only execute on mode change or pair swap, preventing infinite WebSocket update depth crashes
  useEffect(() => {
    if (orderType === 'MARKET') {
      setPrice(activePriceRef.current.toString());
    }
  }, [orderType, activePair.symbol]);

  // Sync price once when the pair symbol changes, respecting global settings lock
  useEffect(() => {
    const savedPrice = localStorage.getItem(`almoharif_spot_manual_price_${activePair.symbol}`);
    setPrice(savedPrice !== null ? savedPrice : activePair.currentPrice.toString());

    if (!lockSettingsGlobally) {
      const savedAmount = localStorage.getItem(`almoharif_spot_manual_amount_${activePair.symbol}`);
      setAmount(savedAmount !== null ? savedAmount : '0.01');

      const savedTP = localStorage.getItem(`almoharif_spot_manual_tp_${activePair.symbol}`);
      setTakeProfit(savedTP !== null ? savedTP : '');

      const savedSL = localStorage.getItem(`almoharif_spot_manual_sl_${activePair.symbol}`);
      setStopLoss(savedSL !== null ? savedSL : '');

      const savedAiSL = localStorage.getItem(`almoharif_spot_manual_use_ai_sl_${activePair.symbol}`);
      setUseAiStopLoss(savedAiSL === 'true');
    }
  }, [activePair.symbol]);

  // Order Book state with real-time Binance Order depth API synchronization
  const [orderBook, setOrderBook] = useState(() => generateOrderBook(activePair.currentPrice));
  const [isLiveBookLoading, setIsLiveBookLoading] = useState<boolean>(false);

  useEffect(() => {
    let isCurrent = true;
    const fetchLiveOrderBook = async () => {
      setIsLiveBookLoading(true);
      try {
        const querySymbol = activePair.symbol;
        const response = await nativeApiFetch(`/api/gateway/depth?symbol=${encodeURIComponent(querySymbol)}&limit=8`);
        if (!response.ok) {
          throw new Error('Local fallback cascade.');
        }
        const data = await response.json();
        if (isCurrent && data && Array.isArray(data.bids) && Array.isArray(data.asks)) {
          const normalizeSide = (entries: any[]) => {
            const parsed = entries
              .map((entry) => {
                if (Array.isArray(entry)) {
                  const p = Number(entry[0]);
                  const a = Number(entry[1]);
                  if (!Number.isFinite(p) || !Number.isFinite(a) || p <= 0) return null;
                  return { price: p, amount: a, total: parseFloat((p * a).toFixed(2)), depthPercent: 50 };
                }
                if (entry && typeof entry === 'object') {
                  const p = Number(entry.price);
                  const a = Number(entry.amount);
                  if (!Number.isFinite(p) || !Number.isFinite(a) || p <= 0) return null;
                  const t = Number.isFinite(Number(entry.total)) ? Number(entry.total) : parseFloat((p * a).toFixed(2));
                  const dp = Number.isFinite(Number(entry.depthPercent)) ? Number(entry.depthPercent) : 50;
                  return { price: p, amount: a, total: t, depthPercent: Math.min(100, Math.max(5, dp)) };
                }
                return null;
              })
              .filter(Boolean) as { price: number; amount: number; total: number; depthPercent: number }[];
            const maxTotal = parsed.reduce((m, row) => Math.max(m, row.total), 0);
            if (maxTotal > 0) {
              parsed.forEach((row) => {
                if (row.depthPercent === 50) {
                  row.depthPercent = Math.min(100, Math.max(8, Math.round((row.total / maxTotal) * 100)));
                }
              });
            }
            return parsed;
          };
          const normalizedBids = normalizeSide(data.bids);
          const normalizedAsks = normalizeSide(data.asks);
          if (normalizedBids.length > 0 && normalizedAsks.length > 0) {
            setOrderBook({ bids: normalizedBids, asks: normalizedAsks });
            setIsLiveBookLoading(false);
            return;
          }
        }
      } catch (err) {
        console.log('[OrderBook Sync] Fetching live depth failed, using procedural generator:', err);
      }

      // Procedural Fallback
      if (isCurrent) {
        setOrderBook(generateOrderBook(activePair.currentPrice));
        setIsLiveBookLoading(false);
      }
    };

    fetchLiveOrderBook();

    // Set up a dynamic polling interval every 8 seconds to stay freshly synchronized
    const interval = setInterval(() => {
      fetchLiveOrderBook();
    }, 8000);

    return () => {
      isCurrent = false;
      clearInterval(interval);
    };
  }, [activePair.symbol]);

  // Export Filled orders to tax-compliant CSV for professional portfolio accounting
  const handleExportCSV = () => {
    if (orders.length === 0) return;

    // Define dual language headers depending on client localization
    const headers = lang === 'ar' 
      ? ['معرف الصفقة', 'رمز التداول', 'نوع الأمر', 'العملية', 'سعر التنفيذ (USDT)', 'الكمية منفذة', 'إجمالي القيمة (USDT)', 'الرافعة المالية', 'التاريخ والوقت (UTC)', 'حالة التنفيذ']
      : ['Trade ID', 'Trading Symbol', 'Order Type', 'Side', 'Execution Price (USDT)', 'Executed Qty', 'Total Value (USDT)', 'Leverage Multiplier', 'DateTime (UTC)', 'Trade Status'];

    const rows = orders.map((ord) => {
      const dateStr = new Date(ord.timestamp).toISOString().replace('T', ' ').substring(0, 19) + ' UTC';
      const orderSideStr = ord.side === 'BUY' 
        ? (lang === 'ar' ? 'شراء' : 'BUY')
        : (lang === 'ar' ? 'بيع' : 'SELL');
      const orderTypeStr = ord.type === 'LIMIT' 
        ? (lang === 'ar' ? 'محدد السعر' : 'LIMIT')
        : ord.type === 'MARKET'
        ? (lang === 'ar' ? 'سعر السوق' : 'MARKET')
        : (lang === 'ar' ? 'وقف خسارة' : 'STOP_LIMIT');
      const orderStatusStr = ord.status === 'FILLED'
        ? (lang === 'ar' ? 'منفذ' : 'FILLED')
        : ord.status === 'PENDING'
        ? (lang === 'ar' ? 'معلق' : 'PENDING')
        : (lang === 'ar' ? 'ملغي' : 'CANCELLED');

      return [
        ord.id,
        ord.symbol,
        orderTypeStr,
        orderSideStr,
        ord.price.toString(),
        ord.amount.toString(),
        ord.total.toString(),
        `${ord.leverage}x`,
        dateStr,
        orderStatusStr,
      ];
    });

    // Handle standard character escaping for CSV formulas and special symbols
    const escapeCsvCell = (val: string) => {
      const clean = val.replace(/"/g, '""');
      if (clean.includes(',') || clean.includes('"') || clean.includes('\n') || clean.includes('\r')) {
        return `"${clean}"`;
      }
      return clean;
    };

    const csvContent = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((row) => row.map(escapeCsvCell).join(',')),
    ].join('\n');

    // Include the UTF-8 BOM byte marker so Excel renders Arab characters natively
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    
    // Aesthetic and accurate dates in filename
    const filenamePrefix = lang === 'ar' ? 'سجل-الصفقات-المحاسبي' : 'almoharif-tax-ledger';
    const timestampSuffix = new Date().toISOString().slice(0,10);
    link.href = url;
    link.setAttribute('download', `${filenamePrefix}-${timestampSuffix}.csv`);
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Handle Form Submission
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPrice = parseFloat(price);
    const parsedAmount = parseFloat(amount);
    
    if (isNaN(parsedPrice) || parsedPrice <= 0 || isNaN(parsedAmount) || parsedAmount <= 0) {
      setMessage({
        text: lang === 'ar' ? 'الرجاء إدخال كميات وفئات أسعار صحيحة.' : 'Please enter valid numerical digits.',
        type: 'refused',
      });
      return;
    }

    const cost = parsedPrice * parsedAmount;

    if (cost < 1) {
      setMessage({
        text: lang === 'ar' ? 'الحد الأدنى لقيمة صفقة الشراء/البيع الفوري هو 1 دولار.' : 'Minimum spot trade value is $1.',
        type: 'refused',
      });
      return;
    }

    if (orderSide === 'BUY' && cost > portfolio.usdt) {
      setMessage({
        text: lang === 'ar' ? 'عذراً! رصيد USDT غير كافٍ لتغطية هامش هذه الصفقة.' : 'Insufficient USDT margin balance.',
        type: 'refused',
      });
      return;
    }

    if (orderSide === 'SELL' && parsedAmount > selectedBaseBalance) {
      setMessage({
        text: lang === 'ar' ? `عذراً! رصيد ${activePair.baseAsset} غير كافٍ لإتمام عملية البيع المباشر.` : `Insufficient ${activePair.baseAsset} balance.`,
        type: 'refused',
      });
      return;
    }

    const parsedTakeProfit = parseFloat(takeProfit);
    const parsedStopLoss = parseFloat(stopLoss);

    setMessage({
      text: lang === 'ar' ? '🧠 جاري فحص الصفقة عبر المستشار الذكي قبل الفتح...' : '🧠 Reviewing trade setup with Smart Advisor...',
      type: 'success',
    });

    const matchingPlan =
      useAdvisorTargets && isPlanPriceValidForSide(advisorPlan, orderSide, parsedPrice)
        ? advisorPlan
        : null;
    const selectedPlanTp = matchingPlan
      ? (advisorTpLevel === 3 ? matchingPlan.tp3 : advisorTpLevel === 2 ? matchingPlan.tp2 : matchingPlan.tp1)
      : undefined;

    const finalTp =
      !isNaN(parsedTakeProfit) && parsedTakeProfit > 0
        ? parsedTakeProfit
        : selectedPlanTp;
    const finalSl =
      !isNaN(parsedStopLoss) && parsedStopLoss > 0
        ? parsedStopLoss
        : matchingPlan?.stopLoss;

    const submitted = await onSubmitOrder({
      symbol: activePair.symbol,
      type: orderType,
      side: orderSide,
      price: parsedPrice,
      amount: parsedAmount,
      total: parsedPrice * parsedAmount,
      leverage: spotLeverage,
      takeProfit: finalTp,
      stopLoss: finalSl,
      advisorTp1: matchingPlan?.tp1,
      advisorTp2: matchingPlan?.tp2,
      advisorTp3: matchingPlan?.tp3,
      advisorTpStep: matchingPlan ? advisorTpLevel : undefined,
      advisorTargetSource: matchingPlan?.source,
      advisorHorizon: matchingPlan?.horizon,
    });

    if (submitted === false) {
      setMessage({
        text: lang === 'ar'
          ? '🛡️ رفض المستشار الذكي فتح الصفقة لأن ظروف السوق الحالية غير مناسبة.'
          : '🛡️ Smart Advisor blocked this trade due to unfavorable market conditions.',
        type: 'refused',
      });
      setTimeout(() => setMessage(null), 5000);
      return;
    }

    setTakeProfit('');
    setStopLoss('');

    setMessage({
      text: lang === 'ar' 
        ? `عقد ${orderSide === 'BUY' ? 'شراء' : 'بيع'} تم تقديمه بقيمة ${(parsedPrice * parsedAmount).toLocaleString()} USDT` 
        : `Simulated ${orderSide} filled successfully!`,
      type: 'success',
    });

    // Auto clear alert
    setTimeout(() => setMessage(null), 4000);
  };

  const handleQuickTrade = async (percentage: number, side: OrderSide) => {
    const currentPrice = activePair.currentPrice;
    let computedAmount = 0;

    if (side === 'BUY') {
      const usdtToSpend = safeSpotUsdt * percentage;
      computedAmount = usdtToSpend / currentPrice;
    } else {
      computedAmount = selectedBaseBalance * percentage;
    }

    // Round safely according to platform precision mechanics
    computedAmount = parseFloat(computedAmount.toFixed(6));

    if (computedAmount <= 0) {
      setMessage({
        text: lang === 'ar'
          ? 'عذراً! المحفظة لا تحتوي على رصيد كافٍ لحساب هذه النسبة.'
          : 'Insufficient balance to calculate appropriate size.',
        type: 'refused',
      });
      return;
    }

    const totalValue = currentPrice * computedAmount;
    const requiredMargin = totalValue;

    if (requiredMargin < 1) {
      setMessage({
        text: lang === 'ar' ? 'الحد الأدنى لقيمة الصفقة الفورية هو 1 دولار.' : 'Minimum spot trade value is $1.',
        type: 'refused',
      });
      return;
    }

    if (side === 'BUY' && requiredMargin > portfolio.usdt) {
      setMessage({
        text: lang === 'ar' ? 'عذراً! رصيد USDT غير كافٍ لتوفير الهامش.' : 'Insufficient USDT margin balance.',
        type: 'refused',
      });
      return;
    }

    if (side === 'SELL' && computedAmount > selectedBaseBalance) {
      setMessage({
        text: lang === 'ar' ? `عذراً! لا تملك رصيد كافٍ من ${activePair.baseAsset} لإجراء البيع الفوري.` : `Insufficient ${activePair.baseAsset} balance.`,
        type: 'refused',
      });
      return;
    }

    setMessage({
      text: lang === 'ar' ? '🧠 جاري فحص الصفقة عبر المستشار الذكي قبل الفتح...' : '🧠 Reviewing trade setup with Smart Advisor...',
      type: 'success',
    });

    const quickPlan =
      useAdvisorTargets && isPlanPriceValidForSide(advisorPlan, side, currentPrice)
        ? advisorPlan
        : null;
    const quickPlanTp = quickPlan
      ? (advisorTpLevel === 3 ? quickPlan.tp3 : advisorTpLevel === 2 ? quickPlan.tp2 : quickPlan.tp1)
      : undefined;

    // Execute direct MARKET order placement synced with Advisor targets
    const submitted = await onSubmitOrder({
      symbol: activePair.symbol,
      type: 'MARKET',
      side: side,
      price: currentPrice,
      amount: computedAmount,
      total: totalValue,
      leverage: spotLeverage,
      takeProfit: quickPlanTp,
      stopLoss: quickPlan?.stopLoss,
      advisorTp1: quickPlan?.tp1,
      advisorTp2: quickPlan?.tp2,
      advisorTp3: quickPlan?.tp3,
      advisorTpStep: quickPlan ? advisorTpLevel : undefined,
      advisorTargetSource: quickPlan?.source,
      advisorHorizon: quickPlan?.horizon,
    });

    if (submitted === false) {
      setMessage({
        text: lang === 'ar'
          ? '🛡️ رفض المستشار الذكي فتح الصفقة لأن ظروف السوق الحالية غير مناسبة.'
          : '🛡️ Smart Advisor blocked this trade due to unfavorable market conditions.',
        type: 'refused',
      });
      setTimeout(() => setMessage(null), 5000);
      return;
    }

    // Populate values on manual form inputs for comprehensive logging feedback
    setAmount(computedAmount.toString());
    setPrice(currentPrice.toString());
    setOrderType('MARKET');
    setOrderSide(side);

    setMessage({
      text: lang === 'ar'
        ? `⚡ تم تنفيذ صفقة سوق فورية بنجاح: ${side === 'BUY' ? 'شراء' : 'بيع'} بمقدار ${computedAmount} (${activePair.baseAsset})`
        : `⚡ Instant Market ${side} executed! Size: ${computedAmount} ${activePair.baseAsset}`,
      type: 'success',
    });

    setTimeout(() => setMessage(null), 4000);
  };

  return (
    <div className="space-y-6" id="manual-trading-wrapper">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" id="manual-trading-root">
      
      {/* LEFT AREA: Order Placement Form (RTL/LTR compliant) */}
      <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg flex flex-col justify-between" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <div>
          {/* Spot Wallet Balance Summary (Live / Demo) */}
          <div className={`mb-4 p-3 rounded-lg border space-y-2 ${isLiveTrading ? 'bg-emerald-950/20 border-emerald-500/30' : 'bg-amber-950/20 border-amber-500/30'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-200">
                {lang === 'ar' ? 'رصيد المحفظة الفورية (Spot)' : 'Spot Wallet Balance'}
              </span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${isLiveTrading ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                {isLiveTrading ? (lang === 'ar' ? 'حقيقي ⚡' : 'LIVE ⚡') : (lang === 'ar' ? 'تجريبي 🧪' : 'DEMO 🧪')}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-400">{lang === 'ar' ? 'المتاح:' : 'Available:'}</span>
              <span className="font-black text-emerald-400">
                {safeSpotUsdt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">{lang === 'ar' ? `رصيد ${activePair.baseAsset}:` : `${activePair.baseAsset} Balance:`}</span>
              <span className="font-bold text-slate-200">
                {selectedBaseBalance.toFixed(baseKey === 'btc' ? 6 : 4)} {activePair.baseAsset}
              </span>
            </div>
            {!isLiveTrading && onResetDemoBalance && (
              <button
                type="button"
                onClick={onResetDemoBalance}
                className="w-full py-1.5 px-2.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[10px] font-bold transition cursor-pointer"
              >
                {lang === 'ar' ? '🔄 إعادة تعيين الرصيد التجريبي إلى 500 USDT' : '🔄 Reset Demo Balance to 500 USDT'}
              </button>
            )}
          </div>

          {/* Side Tabs (Buy/Sell) */}
          <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800 mb-4">
            <button
              type="button"
              onClick={() => setOrderSide('BUY')}
              className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${
                orderSide === 'BUY'
                  ? 'bg-emerald-600/90 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? d.buy : 'BUY POINT'}
            </button>
            <button
              type="button"
              onClick={() => setOrderSide('SELL')}
              className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${
                orderSide === 'SELL'
                  ? 'bg-rose-600/90 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? d.sell : 'SELL POINT'}
            </button>
          </div>

          {/* Global Settings Lock Toggle */}
          <div className="mb-5 flex items-center justify-between px-1 py-2 bg-slate-950/40 rounded-lg border border-slate-850/50">
            <div className="flex items-center gap-2">
              <div className={`p-1 rounded ${lockSettingsGlobally ? 'bg-emerald-500/10' : 'bg-slate-800'}`}>
                <Lock className={`w-3 h-3 ${lockSettingsGlobally ? 'text-emerald-500' : 'text-slate-500'}`} />
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-slate-200">
                  {lang === 'ar' ? 'تثبيت الإعدادات العامة' : 'Global Settings Lock'}
                </span>
                <span className="text-[8px] text-slate-500">
                  {lang === 'ar' ? 'مزامنة الكمية والأهداف عبر العملات' : 'Sync amount & goals across all assets'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLockSettingsGlobally(!lockSettingsGlobally)}
              className={`w-9 h-5 rounded-full transition-all relative ${lockSettingsGlobally ? 'bg-emerald-600' : 'bg-slate-700'}`}
            >
              <div className={`absolute top-1 w-3 h-3 bg-white rounded-full shadow-sm transition-all ${lockSettingsGlobally ? (lang === 'ar' ? 'right-5' : 'left-5') : (lang === 'ar' ? 'right-1' : 'left-1')}`} />
            </button>
          </div>

          {/* Form Action Title */}
          <h3 className="text-sm font-semibold text-slate-300 mb-4 flex items-center gap-1.5 border-b border-slate-850 pb-2">
            <span>
              {orderSide === 'BUY' 
                ? (lang === 'ar' ? 'تخصيص أمر الشراء المالي' : 'Buy Order Options') 
                : (lang === 'ar' ? 'تخصيص أمر البيع المالي' : 'Sell Order Options')}
            </span>
            <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${
              orderSide === 'BUY' ? 'bg-emerald-900/40 text-emerald-400' : 'bg-rose-900/40 text-rose-400'
            }`}>
              {activePair.symbol}
            </span>
          </h3>

          <form onSubmit={handlePlaceOrder} className="space-y-4">
            
            {/* Order Type Selection */}
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">{d.orderType}</label>
              <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-850">
                {['LIMIT', 'MARKET', 'STOP_LIMIT'].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setOrderType(t as OrderType)}
                    className={`py-1.5 text-[10px] rounded transition ${
                      orderType === t
                        ? 'bg-slate-800 text-slate-200 shadow'
                        : 'text-slate-500 hover:text-slate-350'
                    }`}
                  >
                    {t === 'LIMIT' ? (lang === 'ar' ? 'محدد' : 'LIMIT') :
                     t === 'MARKET' ? (lang === 'ar' ? 'السوق' : 'MARKET') :
                     (lang === 'ar' ? 'وقف الخسارة' : 'STOP-LIMIT')}
                  </button>
                ))}
              </div>
            </div>

            {/* Price Input (Hidden for pure market execution) */}
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">
                {lang === 'ar' ? `${d.price} (USDT)` : 'Target Price (USDT)'}
              </label>
              <input
                type="number"
                disabled={orderType === 'MARKET'}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                step="0.01"
                className="w-full bg-slate-950 text-slate-100 font-mono text-sm px-3 py-2 border border-slate-800 rounded-lg focus:outline-none focus:border-emerald-600 disabled:opacity-40"
              />
            </div>

            {/* Amount Input */}
            <div>
              <div className="flex justify-between items-center text-[10px] text-slate-400 mb-1">
                <span>{lang === 'ar' ? `${d.amount} (${activePair.baseAsset})` : 'Order Quantity'}</span>
                <span className="font-mono">
                  {orderSide === 'BUY'
                    ? (lang === 'ar' ? `المتاح: ${safeSpotUsdt.toFixed(2)} USDT` : `Avail: ${safeSpotUsdt.toFixed(2)} USDT`)
                    : (lang === 'ar' ? `المتاح: ${selectedBaseBalance.toFixed(baseKey === 'btc' ? 6 : 4)} ${activePair.baseAsset}` : `Avail: ${selectedBaseBalance.toFixed(baseKey === 'btc' ? 6 : 4)} ${activePair.baseAsset}`)}
                </span>
              </div>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                step="0.0001"
                className="w-full bg-slate-950 text-slate-100 font-mono text-sm px-3 py-2 border border-slate-800 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>

            {/* Advisor Targets Sync Control */}
            <div className="bg-indigo-950/25 border border-indigo-500/30 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useAdvisorTargets}
                    onChange={(e) => setUseAdvisorTargets(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <Target className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>{lang === 'ar' ? 'اعتماد أهداف المستشار تلقائياً' : 'Auto-Use Advisor Targets'}</span>
                </label>
                {advisorPlan && (
                  <button
                    type="button"
                    onClick={() => applyAdvisorPlanToForm(advisorPlan, advisorTpLevel)}
                    className="text-[9px] font-bold px-2 py-0.5 rounded bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 border border-indigo-500/30 cursor-pointer"
                  >
                    {lang === 'ar' ? 'تطبيق الآن' : 'Apply'}
                  </button>
                )}
              </div>

              {advisorPlan ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] font-mono">
                    <span className="text-slate-400">
                      SL: <span className="text-rose-400 font-bold">${formatAdvisorPrice(advisorPlan.stopLoss, activePair.currentPrice)}</span>
                    </span>
                    <div className="flex items-center gap-1">
                      {([1, 2, 3] as const).map((lvl) => {
                        const tpVal = lvl === 3 ? advisorPlan.tp3 : lvl === 2 ? advisorPlan.tp2 : advisorPlan.tp1;
                        return (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => setAdvisorTpLevel(lvl)}
                            className={`px-1.5 py-0.5 rounded border text-[9px] cursor-pointer transition ${
                              advisorTpLevel === lvl
                                ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200 font-bold'
                                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            TP{lvl}: ${formatAdvisorPrice(tpVal, activePair.currentPrice)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {advisorPlan.side !== orderSide && (
                    <p className="text-[9px] text-amber-400">
                      {lang === 'ar'
                        ? `⚠️ اتجاه أهداف المستشار المحفوظة (${advisorPlan.side === 'BUY' ? 'شراء' : 'بيع'}) مختلف عن الاتجاه الحالي؛ سيعتمد أهداف بوابة المستشار عند التنفيذ.`
                        : `⚠️ Saved plan direction (${advisorPlan.side}) differs from current side; live Advisor gate targets will be applied on submit.`}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[9px] text-slate-400">
                  {lang === 'ar'
                    ? 'عند التنفيذ سيتم جلب أهداف الدخول/الربح/الوقف من بوابة المستشار تلقائياً، أو حلّل العملة من تبويب المستشار لحفظ أهدافها هنا.'
                    : 'No saved plan yet — targets will be fetched automatically from the Advisor gate on execution.'}
                </p>
              )}
            </div>

            {/* Take Profit & Stop Loss Fields */}
            <div className="grid grid-cols-2 gap-3 bg-slate-950/20 p-3 rounded-lg border border-slate-850">
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-[10px] text-emerald-400 font-bold block">
                    {lang === 'ar' ? 'جني الأرباح (TP)' : 'Take Profit (TP)'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const basePrice = parseFloat(price) || activePair.currentPrice;
                      // +5% for BUY, -5% for SELL
                      const tpVal = orderSide === 'BUY' ? basePrice * 1.05 : basePrice * 0.95;
                      setTakeProfit(tpVal.toFixed(2));
                    }}
                    className="text-[8px] text-slate-500 hover:text-emerald-450 cursor-pointer font-bold transition font-mono"
                  >
                    {orderSide === 'BUY' ? '+5%' : '-5%'}
                  </button>
                </div>
                <input
                  type="number"
                  placeholder={lang === 'ar' ? 'اختياري' : 'Optional'}
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  step="0.01"
                  className="w-full bg-slate-950 text-slate-100 font-mono text-[11px] px-2.5 py-1.5 border border-slate-800 rounded-lg focus:outline-none focus:border-emerald-555"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-[10px] text-rose-400 font-bold flex items-center gap-1">
                    <input 
                      type="checkbox"
                      checked={useAiStopLoss}
                      onChange={(e) => setUseAiStopLoss(e.target.checked)}
                      className="accent-rose-500"
                    />
                    {lang === 'ar' ? 'وقف خسارة ذكي (AI)' : 'Smart Stop-Loss (AI)'}
                  </label>
                </div>
                <input
                  type="number"
                  placeholder="ATR Multiplier"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  step="0.1"
                  className="w-full bg-slate-950 text-slate-100 font-mono text-[11px] px-2.5 py-1.5 border border-slate-800 rounded-lg focus:outline-none focus:border-rose-555"
                />
                <span className="text-[8px] text-slate-500 mt-1 block">
                  {lang === 'ar' ? 'جيمني يراقب ويخرجك' : 'Gemini monitors & exits'}
                </span>
              </div>
            </div>

            {/* Spot Asset Ownership Mode (1x Instant Asset Ownership) */}
            <div className="bg-slate-950/50 p-3 rounded-lg border border-slate-800 space-y-1.5">
              <div className="flex justify-between items-center text-[10px]">
                <span className="text-slate-400 font-bold">
                  {lang === 'ar' ? 'نوع التملك الفوري (Spot):' : 'Spot Ownership Multiplier:'}
                </span>
                <span className="text-emerald-400 font-bold font-mono px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                  1x {lang === 'ar' ? 'امتلاك فعلي للأصل' : 'True Asset'}
                </span>
              </div>
              <p className="text-[9.5px] text-slate-400 leading-relaxed">
                {lang === 'ar'
                  ? 'يتم شراء وبيع العملة مباشرة من رصيد محفظتك الفورية (بدون رافعة أو تصفية)، وتتحرك قيمة عملاتك في المحفظة مع السعر اللحظي للسوق.'
                  : 'Coins are bought and sold directly from your Spot USDT wallet (1x real ownership, zero liquidation).'}
              </p>
            </div>

            {/* Transaction Alert Display */}
            {message && (
              <div className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                message.type === 'success' ? 'bg-emerald-900/30 text-emerald-400 border border-emerald-800/40' : 'bg-rose-900/30 text-rose-400 border border-rose-800/40'
              }`} id="order-message-banner">
                {message.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                <p>{message.text}</p>
              </div>
            )}

            {/* Submit Button with Professional Polish styling */}
            <button
              type="submit"
              className={`w-full py-3 rounded-lg font-bold text-xs text-white transition-all duration-200 mt-2 cursor-pointer ${
                orderSide === 'BUY'
                  ? 'bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-950/40 border border-emerald-500/20'
                  : 'bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-950/40 border border-rose-500/20'
              }`}
            >
              {orderSide === 'BUY' ? d.placeBuyOrder : d.placeSellOrder}
            </button>
          </form>

          {/* Quick-Access Market Trade Buttons Section */}
          <div className="mt-5 pt-4 border-t border-slate-850" id="quick-trade-buttons-root">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                {lang === 'ar' ? 'التداول السريع بضربة واحدة (سعر السوق)' : 'One-Click Quick Market Trade'}
              </span>
            </div>
            
            <div className="space-y-2">
              {/* Instant Market BUY buttons */}
              <div className="grid grid-cols-4 gap-1.5 items-center">
                <span className="text-[10px] text-emerald-400 font-bold">
                  {lang === 'ar' ? 'شراء فوري:' : 'Buy Market:'}
                </span>
                {[0.25, 0.50, 1.00].map((pct) => (
                  <button
                    key={`quick-buy-${pct}`}
                    type="button"
                    onClick={() => handleQuickTrade(pct, 'BUY')}
                    className="bg-slate-950 hover:bg-emerald-950/40 border border-slate-800 hover:border-emerald-700/30 text-slate-300 hover:text-emerald-400 text-[10px] font-mono font-bold py-1.5 px-2 rounded-lg transition-all cursor-pointer text-center select-none"
                  >
                    {pct * 100}%
                  </button>
                ))}
              </div>

              {/* Instant Market SELL buttons */}
              <div className="grid grid-cols-4 gap-1.5 items-center">
                <span className="text-[10px] text-rose-400 font-bold">
                  {lang === 'ar' ? 'بيع فوري:' : 'Sell Market:'}
                </span>
                {[0.25, 0.50, 1.00].map((pct) => (
                  <button
                    key={`quick-sell-${pct}`}
                    type="button"
                    onClick={() => handleQuickTrade(pct, 'SELL')}
                    className="bg-slate-950 hover:bg-rose-950/40 border border-slate-800 hover:border-rose-700/30 text-slate-300 hover:text-rose-400 text-[10px] font-mono font-bold py-1.5 px-2 rounded-lg transition-all cursor-pointer text-center select-none"
                  >
                    {pct * 100}%
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Short Balance/Info footer */}
        <div className="mt-5 border-t border-slate-850 pt-3 flex justify-between items-center text-[10px] text-slate-400">
          <span>{lang === 'ar' ? 'الإجمالي المطلوب للصفقة:' : 'Est. Spot Order Total:'}</span>
          <span className="font-mono text-slate-200 font-bold">
            ${(parseFloat(price || '0') * parseFloat(amount || '0')).toFixed(2)} USDT
          </span>
        </div>
      </div>

      {/* RIGHT AREA: Professional Order Book (RTL/LTR compliant) */}
      <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* Order Book Grid */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg flex flex-col justify-between" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
          <div>
            <h3 className="text-xs font-semibold text-slate-200 mb-3 block border-b border-slate-850 pb-2">
              {d.orderBook} - {activePair.symbol}
            </h3>
            
            {/* Book Header */}
            <div className="grid grid-cols-3 gap-2 text-[9px] text-slate-500 font-semibold mb-2 font-mono">
              <span className={lang === 'ar' ? 'text-right' : 'text-left'}>{d.price} (USDT)</span>
              <span className="text-center">{d.amount}</span>
              <span className={lang === 'ar' ? 'text-left' : 'text-right'}>{d.total}</span>
            </div>

            {/* Asks (Sells) - Red */}
            <div className="space-y-1" id="asks-list">
              {(orderBook?.asks || []).map((ask, i) => (
                <div key={`ask-${i}`} className="grid grid-cols-3 gap-2 text-xs font-mono relative py-0.5" style={{ contentVisibility: 'auto' }}>
                  {/* Depth gauge representation background */}
                  <div
                    className="absolute inset-y-0 right-0 bg-rose-950/20"
                    style={{ width: `${Number(ask?.depthPercent) || 0}%` }}
                  />
                  <span className={`text-rose-500 font-semibold z-10 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    ${(Number(ask?.price) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                  <span className="text-slate-300 text-center z-10">{(Number(ask?.amount) || 0).toFixed(4)}</span>
                  <span className={`text-slate-500 z-10 ${lang === 'ar' ? 'text-left' : 'text-right'}`}>
                    ${(Number(ask?.total) || 0).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>

            {/* Current Ticker Indicator */}
            <div className="my-3 py-2 border-y border-slate-850 flex items-center justify-between px-2 bg-slate-950/60 rounded" id="ticker-middle-display">
              <div className="flex items-center gap-2">
                <span className={`text-lg font-bold font-mono ${activePair.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ${activePair.currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
                {activePair.change24h >= 0 ? (
                  <ArrowUpLeft className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ArrowDownRight className="w-4 h-4 text-rose-400" />
                )}
              </div>
              <span className={`text-xs font-semibold font-mono ${activePair.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {activePair.change24h >= 0 ? '+' : ''}{activePair.change24h.toFixed(2)}%
              </span>
            </div>

            {/* Bids (Buys) - Green */}
            <div className="space-y-1" id="bids-list">
              {(orderBook?.bids || []).map((bid, i) => (
                <div key={`bid-${i}`} className="grid grid-cols-3 gap-2 text-xs font-mono relative py-0.5" style={{ contentVisibility: 'auto' }}>
                  {/* Depth gauge representation background */}
                  <div
                    className="absolute inset-y-0 left-0 bg-emerald-950/20"
                    style={{ width: `${Number(bid?.depthPercent) || 0}%` }}
                  />
                  <span className={`text-emerald-400 font-semibold z-10 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    ${(Number(bid?.price) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                  <span className="text-slate-300 text-center z-10">{(Number(bid?.amount) || 0).toFixed(4)}</span>
                  <span className={`text-slate-500 z-10 ${lang === 'ar' ? 'text-left' : 'text-right'}`}>
                    ${(Number(bid?.total) || 0).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Transactions log container */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg flex flex-col justify-between" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
          <div>
            <div className="flex items-center justify-between mb-3 border-b border-slate-850 pb-2">
              <h3 className="text-xs font-semibold text-slate-200">
                {d.recentOrders}
              </h3>
              {orders.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCSV}
                  className="flex items-center gap-1 bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-[10px] font-bold px-2 py-1.5 rounded-lg border border-slate-700 transition cursor-pointer shadow-sm select-none"
                  id="export-orders-csv-btn"
                  title={lang === 'ar' ? 'تصدير سجل صفقات التداول كملف محاسبي ضريبي CSV' : 'Export trade transactions for tax and portfolio accounting'}
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{lang === 'ar' ? 'تصدير CSV' : 'Export CSV'}</span>
                </button>
              )}
            </div>
            
            {orders.length === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-slate-500 text-xs px-4 text-center">
                <HelpCircle className="w-8 h-8 text-slate-600 mb-2" />
                <p>{d.noOrders}</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1" id="orders-log-list">
                {orders.map((ord) => {
                  const buySide = ord.side === 'BUY';
                  return (
                    <div 
                      key={ord.id} 
                      className={`p-3 rounded-lg text-[11px] space-y-1.5 transition-all ${
                        ord.isLive 
                          ? 'bg-gradient-to-br from-slate-900 via-slate-950 to-indigo-950/20 border border-indigo-500/35 shadow-[0_0_12px_rgba(99,102,241,0.15)] shadow-indigo-950/40' 
                          : 'bg-slate-950/80 border border-slate-850'
                      }`} 
                      style={{ contentVisibility: 'auto' }}
                    >
                      <div className="flex justify-between items-center">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-300">{ord.symbol}</span>
                          {ord.isLive ? (
                            <span className="bg-indigo-950 text-indigo-400 border border-indigo-500/30 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wide flex items-center gap-1">
                              <span className="w-1 h-1 rounded-full bg-indigo-400 animate-ping"></span>
                              {lang === 'ar' ? 'حقيقي API' : 'LIVE API'}
                            </span>
                          ) : (
                            <span className="bg-amber-950/40 text-amber-400 border border-amber-500/20 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wide flex items-center gap-1">
                              <span className="w-1 h-1 rounded-full bg-amber-400"></span>
                              {lang === 'ar' ? 'تجريبي' : 'DEMO'}
                            </span>
                          )}
                        </div>
                        <span className={`font-bold px-1.5 py-0.5 rounded text-[9px] ${
                          buySide ? 'bg-emerald-900/30 text-emerald-400' : 'bg-rose-900/30 text-rose-400'
                        }`}>
                          {buySide ? (lang === 'ar' ? 'شراء' : 'BUY') : (lang === 'ar' ? 'بيع' : 'SELL')}
                        </span>
                      </div>
                      
                      <div className="grid grid-cols-2 gap-y-1 text-slate-400 font-mono">
                        <div>
                          {lang === 'ar' ? 'السعر المحدد:' : 'Price:'}{' '}
                          <span className="text-slate-200 font-semibold">${(ord.price ?? 0).toLocaleString()}</span>
                        </div>
                        <div>
                          {lang === 'ar' ? 'الكمية:' : 'Qty:'}{' '}
                          <span className="text-slate-200 font-semibold">{ord.amount ?? 0}</span>
                        </div>
                        <div>
                          {lang === 'ar' ? 'الرافعة:' : 'Leverage:'}{' '}
                          <span className="text-amber-400 font-semibold">{ord.leverage ?? 1}x</span>
                        </div>
                        <div>
                          {lang === 'ar' ? 'الإجمالي:' : 'Total:'}{' '}
                          <span className="text-slate-200 font-bold">${(ord.total ?? 0).toLocaleString()}</span>
                        </div>
                        {typeof ord.profit === 'number' && (
                          <div className="col-span-2 flex items-center justify-between pt-0.5">
                            <span className="text-slate-400">{lang === 'ar' ? 'الربح/الخسارة المحققة:' : 'Realized PnL:'}</span>
                            <span className={`font-bold ${ord.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {ord.profit >= 0 ? '+' : ''}${ord.profit.toFixed(2)} USDT
                            </span>
                          </div>
                        )}
                        {ord.takeProfit && (
                          <div className="col-span-2 text-emerald-400">
                            {lang === 'ar' ? '🎯 جني أرباح (TP):' : '🎯 Take Profit (TP):'}{' '}
                            <span className="font-bold underline decoration-dotted decoration-emerald-500/50">${(ord.takeProfit ?? 0).toLocaleString()}</span>
                          </div>
                        )}
                        {ord.stopLoss && (
                          <div className="col-span-2 text-rose-450 font-semibold">
                            {lang === 'ar' ? '🛑 وقف خسارة (SL):' : '🛑 Stop Loss (SL):'}{' '}
                            <span className="font-bold underline decoration-dotted decoration-rose-500/50">${(ord.stopLoss ?? 0).toLocaleString()}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex justify-between items-center text-[9px] text-slate-500 border-t border-slate-900 pt-1.5">
                        <span className="font-mono">
                          {new Date(ord.timestamp).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', {
                            year: 'numeric',
                            month: '2-digit',
                            day: '2-digit',
                          })}{' '}
                          •{' '}
                          {new Date(ord.timestamp).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-US', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                        <span className="text-emerald-500 flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                          {lang === 'ar' ? d.filled : 'FILLED'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          
          <div className={`text-[10px] mt-4 leading-relaxed border-t pt-2 p-2.5 rounded-lg border transition-all ${
            isLiveTrading 
              ? 'text-emerald-400 bg-emerald-990/10 border-emerald-900/30 font-medium' 
              : 'text-slate-500 bg-slate-950/20 border-slate-850'
          }`}>
            {lang === 'ar' ? (
              isLiveTrading ? (
                <span>⚡ <strong>وضع التداول الحقيقي نشط:</strong> يتم إرسال وتنفيذ جميع الصفقات الفورية وتمرير الأوامر مباشرة إلى حسابك ومحفظتك في بينانس بصفة فورية مع مراعاة القيود الأمنية وسرعة الصقور!</span>
              ) : (
                '* تذكر: هذه عمليات تداول تجريبية في بيئة محاكاة معزولة لحماية أموالك من أي مخاطر أثناء إعداد البوتات الخاصة بك.'
              )
            ) : (
              isLiveTrading ? (
                <span>⚡ <strong>Live Trading Mode is Active:</strong> All spot trades are dispatched and settled directly on your real Binance account with extreme falcon speed and safety.</span>
              ) : (
                '* Note: Simulated offline margin terminal for risk-free system valuation and logic checking.'
              )
            )}
          </div>
        </div>

      </div>

    </div>

      {/* LIVE SPOT HOLDINGS, MANAGED AUTO-TRADES & FLOATING PNL */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg space-y-4" dir={lang === 'ar' ? 'rtl' : 'ltr'} id="spot-live-holdings-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-850 pb-3">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-400" />
            <h3 className="text-xs sm:text-sm font-bold text-slate-100">
              {lang === 'ar' ? 'صفقات الفوري المفتوحة والعملات المملوكة (مراقبة الارتداد والبيع التلقائي)' : 'Open Spot Trades & Live Holdings'}
            </h3>
            {managedSpotPositions.length > 0 && (
              <span className="text-[10px] font-mono font-bold bg-emerald-950/70 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded-full">
                {managedSpotPositions.length} {lang === 'ar' ? 'تلقائي' : 'auto'}
              </span>
            )}
          </div>
          <span className="text-[10px] font-mono text-slate-400">
            {lang === 'ar' ? 'القيمة الإجمالية للعملات:' : 'Total Coin Value:'}{' '}
            <strong className="text-emerald-400">
              ${(
                liveSpotHoldings.reduce((s, h) => s + h.marketValue, 0) +
                managedSpotPositions
                  .filter((mp) => !liveSpotHoldings.some((h) => h.symbol === mp.symbol))
                  .reduce((s, mp) => {
                    const lp = pairs.find((p) => p.symbol === mp.symbol)?.currentPrice || mp.entryPrice;
                    return s + lp * mp.qty;
                  }, 0)
              ).toFixed(2)} USDT
            </strong>
          </span>
        </div>

        {/* Active Bot-Managed Spot Trades (Buy Low → Wait for Rise → Auto-Sell Before Drop) */}
        {managedSpotPositions.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {managedSpotPositions.map((mp) => {
              const livePrice = pairs.find((p) => p.symbol === mp.symbol)?.currentPrice || mp.entryPrice;
              const marketValue = livePrice * mp.qty;
              const gross = (livePrice - mp.entryPrice) * mp.qty;
              const fees = (mp.entryPrice * mp.qty + livePrice * mp.qty) * 0.001;
              const floatingPnl = gross - fees;
              const floatingPct = mp.investedUsdt > 0 ? (floatingPnl / mp.investedUsdt) * 100 : 0;
              const isPos = floatingPnl >= 0;
              const peakPrice = mp.peakPrice > mp.entryPrice ? mp.peakPrice : Math.max(mp.entryPrice, livePrice);
              const peakGainPct = mp.entryPrice > 0 ? ((peakPrice - mp.entryPrice) / mp.entryPrice) * 100 : 0;
              const tpPrice = mp.entryPrice * (1 + mp.takeProfitPct / 100);
              const slPrice = mp.breakevenLocked
                ? mp.entryPrice * 1.0035
                : mp.entryPrice * (1 - mp.stopLossPct / 100);

              return (
                <div
                  key={mp.id}
                  className={`p-3.5 rounded-xl border space-y-2 transition ${
                    isPos ? 'bg-emerald-950/20 border-emerald-500/35' : 'bg-rose-950/15 border-rose-500/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-black text-sm text-slate-100">{mp.symbol}</span>
                        {mp.entryTimeframe && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-indigo-950/80 text-indigo-300 border border-indigo-500/40">
                            {lang === 'ar' ? `فريم ${mp.entryTimeframe}` : mp.entryTimeframe}
                          </span>
                        )}
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-500/30">
                          {mp.trailingActive
                            ? lang === 'ar' ? '🚀 يبيع قبل الهبوط' : '🚀 Peak-Sell'
                            : mp.breakevenLocked
                              ? lang === 'ar' ? '🛡️ ربح مؤمّن' : '🛡️ Locked'
                              : lang === 'ar' ? '⏳ ينتظر الصعود' : '⏳ Waiting Rise'}
                        </span>
                      </div>
                      <span className="block text-[10px] font-mono text-slate-400 mt-0.5">
                        {mp.qty.toFixed(mp.baseAsset === 'BTC' ? 6 : 4)} {mp.baseAsset}
                      </span>
                    </div>
                    <div className="text-left font-mono shrink-0">
                      <span className="block text-xs font-black text-slate-100">${marketValue.toFixed(2)}</span>
                      <span className={`text-[10px] font-bold ${isPos ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {isPos ? '+' : ''}${floatingPnl.toFixed(2)} ({isPos ? '+' : ''}{floatingPct.toFixed(2)}%)
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono text-slate-400 border-t border-slate-800/70 pt-2">
                    <span>{lang === 'ar' ? 'الشراء:' : 'Buy:'} ${mp.entryPrice.toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>
                    <span>{lang === 'ar' ? 'الآن:' : 'Now:'} ${livePrice.toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>
                    <span className="text-sky-300">{lang === 'ar' ? 'القمة:' : 'Peak:'} +{peakGainPct.toFixed(2)}%</span>
                    <span className="text-emerald-400">TP: ${tpPrice.toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>
                    <span className="text-rose-400">SL: ${slPrice.toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[9.5px] font-mono pt-1 border-t border-slate-800/50">
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Calendar className="w-2.5 h-2.5 text-slate-500" />
                      <span dir="ltr">{formatTradeDateTime(mp.openedAt, lang)}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/50 border border-sky-500/30 text-sky-300 font-bold">
                      <Clock className="w-2.5 h-2.5" />
                      <span>{formatOpenDuration(mp.openedAt, nowMs, lang)}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSellManagedSpotPosition?.(mp.id)}
                    className="w-full py-1.5 rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white text-[10px] font-bold transition cursor-pointer"
                  >
                    {lang === 'ar' ? `بيع الآن يدوياً ($${marketValue.toFixed(2)})` : `Sell Now ($${marketValue.toFixed(2)})`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {liveSpotHoldings.filter((h) => !managedSpotPositions.some((mp) => mp.symbol === h.symbol)).length === 0 ? (
          managedSpotPositions.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              {lang === 'ar'
                ? 'لا توجد صفقات فوري مفتوحة حالياً. أي صفقة يشتريها البوت التلقائي أو تشتريها يدوياً ستظهر هنا فوراً مع حركة الربح المباشرة.'
                : 'No open Spot trades yet. Any auto or manual Spot buy appears here immediately with live PnL.'}
            </div>
          ) : null
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {liveSpotHoldings
              .filter((h) => !managedSpotPositions.some((mp) => mp.symbol === h.symbol))
              .map((h) => {
                const isPos = h.floatingPnl >= 0;
                return (
                  <div
                    key={h.asset}
                    className={`p-3.5 rounded-xl border space-y-2 transition ${
                      isPos ? 'bg-emerald-950/15 border-emerald-500/25' : 'bg-rose-950/15 border-rose-500/25'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-black text-sm text-slate-100">{h.symbol}</span>
                        <span className="block text-[10px] font-mono text-slate-400">
                          {h.qty.toFixed(h.asset === 'BTC' ? 6 : 4)} {h.asset}
                        </span>
                      </div>
                      <div className="text-left font-mono">
                        <span className="block text-xs font-black text-slate-100">
                          ${h.marketValue.toFixed(2)}
                        </span>
                        <span className={`text-[10px] font-bold ${isPos ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isPos ? '+' : ''}${h.floatingPnl.toFixed(2)} ({isPos ? '+' : ''}{h.floatingPct.toFixed(2)}%)
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 border-t border-slate-800/70 pt-2">
                      <span>
                        {lang === 'ar' ? 'متوسط الشراء:' : 'Avg Entry:'} ${h.avgEntry.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                      </span>
                      <span>
                        {lang === 'ar' ? 'الحالي:' : 'Live:'} ${h.livePrice.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[9.5px] font-mono pt-1 border-t border-slate-800/50">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Calendar className="w-2.5 h-2.5 text-slate-500" />
                        <span className="font-sans text-slate-500">{lang === 'ar' ? 'تاريخ الفتح:' : 'Opened:'}</span>
                        <span dir="ltr">{formatTradeDateTime(h.openedAt, lang)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/50 border border-sky-500/30 text-sky-300 font-bold">
                        <Clock className="w-2.5 h-2.5" />
                        <span>{h.openedAt ? `${lang === 'ar' ? 'مفتوحة منذ:' : 'Open:'} ${formatOpenDuration(h.openedAt, nowMs, lang)}` : '--'}</span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                      {onAdoptManualSpotHolding && (
                        <button
                          type="button"
                          onClick={() =>
                            onAdoptManualSpotHolding({
                              symbol: h.symbol,
                              baseAsset: h.asset,
                              qty: h.qty,
                              entryPrice: h.avgEntry > 0 ? h.avgEntry : h.livePrice,
                              openedAt: h.openedAt,
                            })
                          }
                          className="w-full py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold transition cursor-pointer"
                        >
                          {lang === 'ar' ? '🤖 تفعيل البيع التلقائي بعد الصعود قبل الهبوط' : '🤖 Enable Smart Auto-Sell Before Drop'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          if (!(h.livePrice > 0)) return;
                          await onSubmitOrder({
                            symbol: h.symbol,
                            type: 'MARKET',
                            side: 'SELL',
                            price: h.livePrice,
                            amount: h.qty,
                            total: h.marketValue,
                            leverage: 1,
                            isClosing: true,
                          });
                        }}
                        className="w-full py-1.5 rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white text-[10px] font-bold transition cursor-pointer"
                      >
                        {lang === 'ar' ? `بيع فوري بالكامل ($${h.marketValue.toFixed(2)})` : `Market Sell 100% ($${h.marketValue.toFixed(2)})`}
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </div>

    </div>
  );
}

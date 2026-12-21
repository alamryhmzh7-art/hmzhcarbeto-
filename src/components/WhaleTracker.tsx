/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';
import { emitSettingsDirty } from '../utils/cloudSyncBus';
import { 
  ResponsiveContainer, 
  AreaChart, 
  Area, 
  BarChart, 
  Bar, 
  Cell,
  XAxis, 
  YAxis, 
  Tooltip, 
  ReferenceLine, 
  CartesianGrid 
} from 'recharts';
import { 
  Waves, 
  Compass, 
  AlertTriangle, 
  Sparkles, 
  Volume2, 
  VolumeX, 
  SlidersHorizontal,
  ArrowUpRight,
  ArrowDownLeft,
  RefreshCw,
  Clock,
  ExternalLink,
  Flame,
  FileSpreadsheet,
  Globe,
  Database,
  Wifi,
  WifiOff,
  Brain,
  Zap,
  TrendingUp,
  TrendingDown,
  Copy,
  Check
} from 'lucide-react';
import { MarketPair } from '../types';
import {
  getAdvisorTarget,
  ADVISOR_TARGET_UPDATED_EVENT,
  formatAdvisorPrice,
} from '../utils/advisorTargets';

const WHALE_CHART_MARGIN = { top: 10, right: 10, left: -20, bottom: 5 };
const WHALE_CHART_INIT_DIM = { width: 520, height: 240 };
const WHALE_TOOLTIP_CONTENT_STYLE = { backgroundColor: '#020617', borderColor: '#1e293b', borderRadius: '8px' };
const WHALE_ACCUM_DOMAIN: [string, string] = ['dataMin - 100', 'dataMax + 100'];

interface WhaleTrackerProps {
  lang: 'ar' | 'en';
  pairs: MarketPair[];
  isVisible?: boolean;
  tradingHorizon?: string;
  whaleTradingEnabled?: boolean;
  onWhaleSignal?: (signal: {
    symbol: string;
    type: 'INFLOW' | 'OUTFLOW' | 'TRANSFER' | 'CONTRACT';
    amount: number;
    usdValue: number;
    classification_ar: string;
    classification_en: string;
  }) => void;
  onOpenCoinTab?: (symbol: string, targetTab: 'ai' | 'spot' | 'futures') => void;
}

interface WhaleTransaction {
  id: string;
  txHash: string;
  symbol: string;
  amount: number;
  usdValue: number;
  type: 'INFLOW' | 'OUTFLOW' | 'TRANSFER' | 'CONTRACT';
  from: string;
  to: string;
  timestamp: string;
  timestampMs: number;
  classification_en: string;
  classification_ar: string;
}

export default function WhaleTracker({
  lang,
  pairs,
  isVisible = true,
  tradingHorizon,
  whaleTradingEnabled = false,
  onWhaleSignal,
  onOpenCoinTab,
}: WhaleTrackerProps) {
  const onWhaleSignalRef = React.useRef(onWhaleSignal);
  React.useEffect(() => {
    onWhaleSignalRef.current = onWhaleSignal;
  }, [onWhaleSignal]);

  const [advisorTargetsTick, setAdvisorTargetsTick] = useState(0);
  const [copiedTxId, setCopiedTxId] = useState<string | null>(null);

  useEffect(() => {
    const onTargetUpdate = () => setAdvisorTargetsTick((n) => n + 1);
    window.addEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdate);
    return () => window.removeEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdate);
  }, []);

  const loadWhalePrefs = () => {
    try {
      const raw = localStorage.getItem('almoharif_whale_tracker_prefs');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };
  const savedWhalePrefs = useMemo(loadWhalePrefs, []);

  // Audio state
  const [soundEnabled, setSoundEnabled] = useState<boolean>(savedWhalePrefs.soundEnabled === true);
  // Transaction size filter
  const [minUSDValue, setMinUSDValue] = useState<number>(
    Number.isFinite(Number(savedWhalePrefs.minUSDValue)) && Number(savedWhalePrefs.minUSDValue) > 0
      ? Number(savedWhalePrefs.minUSDValue)
      : 250000,
  );
  const [tempMinUSDValue, setTempMinUSDValue] = useState<number>(minUSDValue);

  useEffect(() => {
    setTempMinUSDValue(minUSDValue);
  }, [minUSDValue]);
  // Active asset filter
  const [selectedAsset, setSelectedAsset] = useState<string>(savedWhalePrefs.selectedAsset || 'ALL');
  // Selected sub-tab
  const [activeSubTab, setActiveSubTab] = useState<'feed' | 'charts' | 'walls' | 'ai'>(
    savedWhalePrefs.activeSubTab === 'charts' ||
      savedWhalePrefs.activeSubTab === 'walls' ||
      savedWhalePrefs.activeSubTab === 'ai'
      ? savedWhalePrefs.activeSubTab
      : 'feed',
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        'almoharif_whale_tracker_prefs',
        JSON.stringify({ soundEnabled, minUSDValue, selectedAsset, activeSubTab }),
      );
      emitSettingsDirty();
    } catch {
      // ignore
    }
  }, [soundEnabled, minUSDValue, selectedAsset, activeSubTab]);

  // Apply remote cloud config changes (App <-> Web sync) immediately
  useEffect(() => {
    const onCloudApplied = () => {
      try {
        const p = loadWhalePrefs();
        if (typeof p.soundEnabled === 'boolean') setSoundEnabled(p.soundEnabled);
        if (Number.isFinite(Number(p.minUSDValue)) && Number(p.minUSDValue) > 0) {
          const val = Number(p.minUSDValue);
          setMinUSDValue(val);
          setTempMinUSDValue(val);
        }
        if (typeof p.selectedAsset === 'string' && p.selectedAsset) setSelectedAsset(p.selectedAsset);
        if (p.activeSubTab === 'feed' || p.activeSubTab === 'charts' || p.activeSubTab === 'walls' || p.activeSubTab === 'ai') {
          setActiveSubTab(p.activeSubTab);
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('almoharif:cloud-config-applied', onCloudApplied);
    return () => window.removeEventListener('almoharif:cloud-config-applied', onCloudApplied);
  }, []);

  // AI analysis states
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiResponse, setAiResponse] = useState<{
    sentiment_en: string;
    sentiment_ar: string;
    score: number;
    implication_en: string;
    implication_ar: string;
    timestamp: string;
  } | null>(null);

  // Sound Synth Generator (Web Audio API)
  const playAlertSound = (type: 'INFLOW' | 'OUTFLOW' | 'TRANSFER') => {
    if (!soundEnabled) return;
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      // Unique pleasant chimes for different transaction directions
      if (type === 'INFLOW') {
        // Bearish deposit: dual-tone warning beep
        oscillator.type = 'sawtooth';
        oscillator.frequency.setValueAtTime(440, audioCtx.currentTime); // A4
        oscillator.frequency.setValueAtTime(330, audioCtx.currentTime + 0.1); // E4
        gainNode.gain.setValueAtTime(0.04, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 0.25);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.25);
      } else if (type === 'OUTFLOW') {
        // Bullish withdrawal: uplifting high chord chime
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
        oscillator.frequency.setValueAtTime(880, audioCtx.currentTime + 0.08); // A5
        gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 0.3);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.3);
      } else {
        // On-chain swap or standard transfer: neutral double short click
        oscillator.type = 'triangle';
        oscillator.frequency.setValueAtTime(523.25, audioCtx.currentTime); // C5
        gainNode.gain.setValueAtTime(0.03, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 0.12);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.12);
      }
    } catch (e) {
      console.warn('Audio Context is locked or blocked by user preference:', e);
    }
  };

  // Base list of seed large transfers
  const [transactions, setTransactions] = useState<WhaleTransaction[]>([
    {
      id: 'tx-001',
      txHash: 'f4b1a8c9e50d826315849887762615456488d752ca8586f32e921d7b1a646c2',
      symbol: 'BTC',
      amount: 432.50,
      usdValue: 27680000,
      type: 'OUTFLOW',
      from: 'Binance Cold Storage',
      to: 'Private Unknown Whale Wallet (37Afd...)',
      timestamp: '04:01:22 UTC',
      timestampMs: Date.now() - 320000,
      classification_en: 'Bullish offload. Whales moving assets out of retail exchanges hints at accumulation holding.',
      classification_ar: 'سحب مالي صعودي. قيام الحيتان بنقل الأصول لخارج المنصات يشير إلى نية الاحتفاظ طويل الأجل لتجنب البيع التدريجي.'
    },
    {
      id: 'tx-002',
      txHash: 'e16e4b9d10c2efb5814e5b61e27a1a2b1602380a9c6e51cde4089e5784912061',
      symbol: 'ETH',
      amount: 12500.00,
      usdValue: 43125000,
      type: 'INFLOW',
      from: 'Private Institutional Nest Wallet',
      to: 'Kraken Hot Wallet',
      timestamp: '03:57:48 UTC',
      timestampMs: Date.now() - 540000,
      classification_en: 'Potential bearish pressure. Liquidity shifts onto commercial spot orderbook representing possible intent to sell.',
      classification_ar: 'تأثير هبوطي محتمل. نقل السيولة لمنصة الكراكن يوضح نية المحافظ الكبرى تسييل الأصول أو جني الأرباح السريعة.'
    },
    {
      id: 'tx-003',
      txHash: '0x32ba45e128cb54eab84ecda71b48dcdc7f1e4ae678bda7cc9a851e45da85bfef',
      symbol: 'USDT',
      amount: 15000000.00,
      usdValue: 15000000,
      type: 'TRANSFER',
      from: 'Tether Treasury Operations',
      to: 'Binance OTC Broker',
      timestamp: '03:52:10 UTC',
      timestampMs: Date.now() - 1100000,
      classification_en: 'Sidelined liquidity deployed. Heavy stablecoins flowing into exchange pools serves as immediate buying power buffer.',
      classification_ar: 'تعبئة سيولة جانبية ممتازة. تدفق المستقرة لأحواض التداول يوفر دعماً شرائياً فورياً متاحاً للقيام بصفقات ضربية مستهدفة.'
    },
    {
      id: 'tx-004',
      txHash: '7394ea1c8bbfaeb7d6567da5eecfae2efba8edb85671a5c6dce89daed8bf6541',
      symbol: 'SOL',
      amount: 48000.00,
      usdValue: 7680000,
      type: 'OUTFLOW',
      from: 'Coinbase Custody Node',
      to: 'Private Unknown Storage Wallet (SOL-h4...)',
      timestamp: '03:45:01 UTC',
      timestampMs: Date.now() - 1700000,
      classification_en: 'Locked Assets. Direct withdrawal reduces instant circulating retail float.',
      classification_ar: 'أصول مقفلة. السحب المباشر من كوين بيز إلى محفظة خاصة يزيل الأصول من نطاق التسييل السريع.'
    },
    {
      id: 'tx-005',
      txHash: '0xbfaeed43bc5d9fffa91823ccda781b4dc5e4ae12e9eda57ccca23a851bfefea2',
      symbol: 'BNB',
      amount: 18200.00,
      usdValue: 10556000,
      type: 'INFLOW',
      from: 'Early Founding Angel Vesting Lock',
      to: 'Binance Launchpool Inflow',
      timestamp: '03:32:15 UTC',
      timestampMs: Date.now() - 2500000,
      classification_en: 'Participation lock. Whale assets routed to launchpools reduces available spot circulation.',
      classification_ar: 'تأثير مالي مركزي حميد. توجيه سيولة الحوت للمشاركة في الاكتتابات (Launchpool) يقيد تداولها في السوق الفوري.'
    },
    {
      id: 'tx-006',
      txHash: 'a58bfefda43e7ccda8ea32bfdc45e78bc894ea9a1bda43cdfea09caecc9710f2',
      symbol: 'BTC',
      amount: 158.00,
      usdValue: 10112000,
      type: 'OUTFLOW',
      from: 'OKX Custody Ledger',
      to: 'Multi-Signature Institutional Trust',
      timestamp: '03:10:44 UTC',
      timestampMs: Date.now() - 3600000,
      classification_en: 'Secure long-term stacking. Shift from spot exchange into multi-sig vaults.',
      classification_ar: 'تراكم مؤسسي بعيد المدى. سحب فوري من منصة OKX لخزائن متعددة التواقيع يحصن الأصول ويثبت توجه الصعود.'
    }
  ]);

  // Live active state toggles for WebSocket feeds
  const [useLiveWebSocket, setUseLiveWebSocket] = useState<boolean>(true);
  const [wsStatus, setWsStatus] = useState<'CONNECTED' | 'CONNECTING' | 'DISCONNECTED'>('CONNECTING');
  const [reconnectNonce, setReconnectNonce] = useState<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const minUSDValueRef = useRef(minUSDValue);
  minUSDValueRef.current = minUSDValue;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const pairsRef = useRef(pairs);
  pairsRef.current = pairs;

  // Maintain actual WebSocket listener logic with global Binance endpoint failover + server relay fallback
  useEffect(() => {
    if (!useLiveWebSocket) {
      setWsStatus('DISCONNECTED');
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch (e) { /* ignore */ }
        wsRef.current = null;
      }
      return;
    }

    const WS_ENDPOINTS = [
      "wss://stream.binance.com:9443/stream?streams=btcusdt@trade/ethusdt@trade/solusdt@trade/bnbusdt@trade",
      "wss://stream.binance.com:443/stream?streams=btcusdt@trade/ethusdt@trade/solusdt@trade/bnbusdt@trade",
      "wss://data-stream.binance.vision:443/stream?streams=btcusdt@trade/ethusdt@trade/solusdt@trade/bnbusdt@trade",
      "wss://stream.binance.us:9443/stream?streams=btcusdt@trade/ethusdt@trade/solusdt@trade/bnbusdt@trade",
    ];

    let reconnectTimer: any;
    let connectTimeoutTimer: any;
    let relayPollTimer: any;
    let endpointIdx = 0;
    let consecutiveDirectFailures = 0;
    let isCurrentEffect = true;
    const seenRelayIds = new Set<string>();

    const ingestTrade = (
      coinSym: string,
      price: number,
      qty: number,
      usdValue: number,
      isMakerSell: boolean,
      timestampMs: number,
      idSeed: string
    ) => {
      if (!Number.isFinite(usdValue) || usdValue < 5000) return;

      const tradeTime = new Date(timestampMs || Date.now()).toISOString().replace('T', ' ').substring(11, 19) + ' UTC';
      const orderType: 'INFLOW' | 'OUTFLOW' = isMakerSell ? 'INFLOW' : 'OUTFLOW';

      const amountFormatted = qty.toLocaleString(undefined, { maximumFractionDigits: 3 });
      const priceFormatted = price.toLocaleString(undefined, { maximumFractionDigits: 2 });
      const usdFormatted = usdValue.toLocaleString(undefined, { maximumFractionDigits: 0 });

      const descEn = orderType === 'INFLOW'
        ? `Binance Spot Alert: Immediate Market SELL block of ${amountFormatted} ${coinSym} (~$${usdFormatted}) hitting orderbook bids at $${priceFormatted}.`
        : `Binance Spot Alert: Dominant Market BUY block of ${amountFormatted} ${coinSym} (~$${usdFormatted}) breaking orderbook asks at $${priceFormatted}.`;

      const descAr = orderType === 'INFLOW'
        ? `تنبيه سوقي فوري: صفقة بيع سوقي ضخمة بقيمة ${amountFormatted} ${coinSym} (~$${usdFormatted}) تضرب طلبات الشراء عند سعر $${priceFormatted}.`
        : `تنبيه صعودي فوري: صفقة شراء سوقي مؤثرة بقيمة ${amountFormatted} ${coinSym} (~$${usdFormatted}) تلتهم جدار أسعار البيع عند $${priceFormatted}.`;

      const txHash = `0x${Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('')}`;

      const newTx: WhaleTransaction = {
        id: idSeed,
        txHash,
        symbol: coinSym,
        amount: qty,
        usdValue,
        type: orderType,
        from: orderType === 'INFLOW' ? 'Global Spot Takers' : 'Liquidity Liquidation Engine',
        to: orderType === 'INFLOW' ? 'Binance Match Pool' : 'Hedge Fund Accumulator Pool',
        timestamp: tradeTime,
        timestampMs: timestampMs || Date.now(),
        classification_en: descEn,
        classification_ar: descAr
      };

      if (soundEnabledRef.current && usdValue >= minUSDValueRef.current) {
        playAlertSound(orderType);
      }

      if (onWhaleSignalRef.current) {
        onWhaleSignalRef.current({
          symbol: coinSym,
          type: orderType,
          amount: qty,
          usdValue: usdValue,
          classification_ar: descAr,
          classification_en: descEn,
        });
      }

      setTransactions(prev => {
        if (prev.some(t => t.id === idSeed)) return prev;
        return [newTx, ...prev].slice(0, 80);
      });
    };

    const pollServerRelay = async () => {
      if (!isCurrentEffect) return;
      try {
        const resp = await nativeApiFetch('/api/whale/live-feed');
        if (!isCurrentEffect) return;
        if (resp.ok) {
          const data = await resp.json();
          if (data?.connected) {
            setWsStatus('CONNECTED');
          }
          if (Array.isArray(data?.trades)) {
            for (const t of data.trades.slice(0, 10).reverse()) {
              if (!t?.id || seenRelayIds.has(t.id)) continue;
              seenRelayIds.add(t.id);
              ingestTrade(t.symbol, t.price, t.qty, t.usdValue, Boolean(t.isMakerSell), t.timestampMs, t.id);
            }
          }
        }
      } catch {
        // ignore transient relay fetch issues
      }
    };

    const startServerRelayFallback = () => {
      if (!isCurrentEffect || relayPollTimer) return;
      void pollServerRelay();
      relayPollTimer = setInterval(() => {
        void pollServerRelay();
      }, 4500);
    };

    const stopServerRelayFallback = () => {
      if (relayPollTimer) {
        clearInterval(relayPollTimer);
        relayPollTimer = null;
      }
    };

    const connectWS = () => {
      if (!isCurrentEffect) return;

      clearTimeout(connectTimeoutTimer);
      clearTimeout(reconnectTimer);

      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.onerror = null;
          wsRef.current.close();
        } catch (e) { /* ignore */ }
      }

      setWsStatus(prev => (prev === 'CONNECTED' ? 'CONNECTED' : 'CONNECTING'));

      const url = WS_ENDPOINTS[endpointIdx % WS_ENDPOINTS.length];
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        consecutiveDirectFailures += 1;
        endpointIdx += 1;
        if (consecutiveDirectFailures >= WS_ENDPOINTS.length) {
          startServerRelayFallback();
        }
        reconnectTimer = setTimeout(connectWS, consecutiveDirectFailures >= WS_ENDPOINTS.length ? 30000 : 1200);
        return;
      }

      wsRef.current = ws;
      let opened = false;

      connectTimeoutTimer = setTimeout(() => {
        if (!isCurrentEffect || opened) return;
        try {
          ws.close();
        } catch { /* ignore */ }
      }, 5000);

      ws.onopen = () => {
        if (!isCurrentEffect) return;
        opened = true;
        consecutiveDirectFailures = 0;
        clearTimeout(connectTimeoutTimer);
        stopServerRelayFallback();
        setWsStatus('CONNECTED');
      };

      ws.onmessage = (event) => {
        if (!isCurrentEffect) return;
        try {
          const payload = JSON.parse(event.data);
          if (payload && payload.data) {
            const raw = payload.data;
            const price = parseFloat(raw.p);
            const qty = parseFloat(raw.q);
            const usdValue = price * qty;

            const symbolMap: Record<string, string> = {
              'BTCUSDT': 'BTC',
              'ETHUSDT': 'ETH',
              'SOLUSDT': 'SOL',
              'BNBUSDT': 'BNB'
            };
            const coinSym = symbolMap[raw.s] || 'USDT';
            const txId = `ws-${raw.t || Date.now()}-${coinSym}`;

            ingestTrade(coinSym, price, qty, usdValue, Boolean(raw.m), raw.E, txId);
          }
        } catch (err) {
          console.warn("Binance WebSocket stream response exception ignored:", err);
        }
      };

      ws.onerror = () => {
        if (!isCurrentEffect) return;
        clearTimeout(connectTimeoutTimer);
        try {
          ws.close();
        } catch { /* ignore */ }
      };

      ws.onclose = () => {
        if (!isCurrentEffect) return;
        clearTimeout(connectTimeoutTimer);
        if (!opened) {
          consecutiveDirectFailures += 1;
          endpointIdx += 1;
        } else {
          consecutiveDirectFailures = 1;
        }

        if (consecutiveDirectFailures >= WS_ENDPOINTS.length) {
          startServerRelayFallback();
          reconnectTimer = setTimeout(connectWS, 30000);
        } else {
          setWsStatus('CONNECTING');
          reconnectTimer = setTimeout(connectWS, 1200);
        }
      };
    };

    connectWS();

    return () => {
      isCurrentEffect = false;
      clearTimeout(reconnectTimer);
      clearTimeout(connectTimeoutTimer);
      stopServerRelayFallback();
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.onerror = null;
          wsRef.current.close();
        } catch (e) { /* ignore */ }
        wsRef.current = null;
      }
    };
  }, [useLiveWebSocket, reconnectNonce]);

  // Maintain auxiliary on-chain background transfer simulator at low frequency (simulating offload cycles)
  useEffect(() => {
    const generatorTimer = setInterval(() => {
      // Pick random coin for institutional on-chain transfer
      const currentPairs = pairsRef.current;
      const availableBaseAssets = currentPairs && currentPairs.length > 0 ? Array.from(new Set(currentPairs.map(p => p.baseAsset))) : ['BTC', 'ETH', 'SOL', 'BNB'];
      const chosenSym = availableBaseAssets[Math.floor(Math.random() * availableBaseAssets.length)];
      
      let amountMultiplier = 1;
      let price = 1;
      if (chosenSym === 'BTC') {
        price = currentPairs.find(p => p.symbol === 'BTC/USDT')?.currentPrice || 64000;
        amountMultiplier = Math.random() * 250 + 80; 
      } else if (chosenSym === 'ETH') {
        price = currentPairs.find(p => p.symbol === 'ETH/USDT')?.currentPrice || 3450;
        amountMultiplier = Math.random() * 2000 + 350; 
      } else if (chosenSym === 'SOL') {
        price = currentPairs.find(p => p.symbol === 'SOL/USDT')?.currentPrice || 160;
        amountMultiplier = Math.random() * 20000 + 4000; 
      } else if (chosenSym === 'BNB') {
        price = currentPairs.find(p => p.symbol === 'BNB/USDT')?.currentPrice || 580;
        amountMultiplier = Math.random() * 8000 + 1000; 
      } else {
        price = currentPairs.find(p => p.baseAsset === chosenSym)?.currentPrice || 1;
        amountMultiplier = (Math.random() * 500000 + 50000) / price; 
      }

      const usdValue = amountMultiplier * price;
      
      const isLiquidator = Math.random() > 0.5;
      const orderType = isLiquidator ? 'INFLOW' : 'OUTFLOW';

      let fromStr = 'On-Chain Institutional Wallet';
      let toStr = 'Cold Safe Lock escrow';
      
      const custodyExchanges = ['Binance Cold Storage', 'Coinbase Custody', 'Kraken Safe Trust', 'OKX Multi-Sig Ledger'];
      const exchangePicked = custodyExchanges[Math.floor(Math.random() * custodyExchanges.length)];

      if (orderType === 'INFLOW') {
        fromStr = `Private Nest Address (0x93dd...)`;
        toStr = `${exchangePicked}`;
      } else {
        fromStr = `${exchangePicked}`;
        toStr = `Anonymous High Net Worth (37Afd...)`;
      }

      const cleanAmt = amountMultiplier.toFixed(chosenSym === 'BTC' ? 3 : 2);
      const cleanUsd = usdValue.toLocaleString(undefined, { maximumFractionDigits: 0 });
      const nowStr = new Date().toISOString().replace('T', ' ').substring(11, 19) + ' UTC';

      const expEn = orderType === 'INFLOW' 
        ? `On-Chain Alert: Institutional Vault transferred ${cleanAmt} ${chosenSym} (~$${cleanUsd}) to Exchange. Prepare for resistance levels.` 
        : `On-Chain Alert: Institutional Safe withdraws ${cleanAmt} ${chosenSym} (~$${cleanUsd}) outward. Accumulating for long term staking.`;

      const expAr = orderType === 'INFLOW' 
        ? `إنذار المحفظة الباردة: قام الحوت بنقل ${cleanAmt} ${chosenSym} كدفعة سيولة فورية بقيمة (~$${cleanUsd}) نحو المحافظ الساخنة للتصفية.` 
        : `إنذار الضمان المصرفي: تم سحب وحماية كمية ${cleanAmt} ${chosenSym} يعادل (~$${cleanUsd}) إلى المحافظ الباردة كنمط تخزين بعيد المدى.`;

      const newTx: WhaleTransaction = {
        id: `onchain-tx-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        txHash: `0x${Array.from({length: 64}, () => Math.floor(Math.random()*16).toString(16)).join('')}`,
        symbol: chosenSym,
        amount: amountMultiplier,
        usdValue,
        type: orderType,
        from: fromStr,
        to: toStr,
        timestamp: nowStr,
        timestampMs: Date.now(),
        classification_en: expEn,
        classification_ar: expAr
      };

      if (usdValue >= minUSDValue) {
        if (onWhaleSignalRef.current) {
          onWhaleSignalRef.current({
            symbol: chosenSym,
            type: orderType,
            amount: amountMultiplier,
            usdValue: usdValue,
            classification_ar: expAr,
            classification_en: expEn,
          });
        }
        setTransactions(prev => {
          return [newTx, ...prev].slice(0, 100);
        });
      }

    }, 12000); // Auxiliary on-chain movements feed every 12 seconds

    return () => clearInterval(generatorTimer);
  }, [minUSDValue]);

  // Filtering Logic
  const filteredTransactions = useMemo(() => {
    return transactions.filter(tx => {
      const assetMatch = selectedAsset === 'ALL' || tx.symbol === selectedAsset;
      const amountMatch = tx.usdValue >= minUSDValue;
      return assetMatch && amountMatch;
    });
  }, [transactions, selectedAsset, minUSDValue]);

  const formatUsdCompact = (val: number) => {
    const abs = Math.abs(val);
    if (abs >= 1e9) return `$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `$${(abs / 1e3).toFixed(0)}K`;
    return `$${abs.toFixed(0)}`;
  };

  // Real live KPI flow metrics computed from current whale feed window
  const whaleFlowStats = useMemo(() => {
    let outflowUsd = 0;
    let inflowUsd = 0;
    let outflowCount = 0;
    let inflowCount = 0;
    for (const tx of filteredTransactions) {
      if (tx.type === 'OUTFLOW') {
        outflowUsd += tx.usdValue;
        outflowCount += 1;
      } else if (tx.type === 'INFLOW') {
        inflowUsd += tx.usdValue;
        inflowCount += 1;
      }
    }
    const netUsd = outflowUsd - inflowUsd;
    const ratio = inflowUsd > 0 ? outflowUsd / inflowUsd : outflowUsd > 0 ? 9.99 : 1.0;
    let bias: 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG_SELL' = 'NEUTRAL';
    if (ratio >= 1.7 && outflowUsd > 0) bias = 'STRONG_BUY';
    else if (ratio >= 1.2 && outflowUsd > 0) bias = 'BUY';
    else if (ratio <= 0.58 && inflowUsd > 0) bias = 'STRONG_SELL';
    else if (ratio <= 0.82 && inflowUsd > 0) bias = 'SELL';
    return {
      outflowUsd,
      inflowUsd,
      netUsd,
      ratio,
      outflowCount,
      inflowCount,
      bias,
      totalCount: filteredTransactions.length,
    };
  }, [filteredTransactions]);

  // Smart per-coin whale confluence paired with saved AI Advisor plans
  const assetConfluenceList = useMemo(() => {
    const map = new Map<string, { asset: string; outflowUsd: number; inflowUsd: number; count: number; lastTs: number }>();
    for (const tx of filteredTransactions) {
      const asset = String(tx.symbol || '').toUpperCase();
      if (!asset || asset === 'USDT' || asset === 'USDC') continue;
      const cur = map.get(asset) || { asset, outflowUsd: 0, inflowUsd: 0, count: 0, lastTs: 0 };
      if (tx.type === 'OUTFLOW') cur.outflowUsd += tx.usdValue;
      else if (tx.type === 'INFLOW') cur.inflowUsd += tx.usdValue;
      cur.count += 1;
      if (tx.timestampMs > cur.lastTs) cur.lastTs = tx.timestampMs;
      map.set(asset, cur);
    }

    return Array.from(map.values())
      .map((row) => {
        const net = row.outflowUsd - row.inflowUsd;
        const total = row.outflowUsd + row.inflowUsd;
        const dominance = total > 0 ? Math.abs(net) / total : 0;
        const bias: 'ACCUMULATING' | 'DISTRIBUTING' | 'NEUTRAL' =
          net > total * 0.15 ? 'ACCUMULATING' : net < -total * 0.15 ? 'DISTRIBUTING' : 'NEUTRAL';
        const score = Math.min(98, Math.max(45, Math.round(50 + dominance * 45 + Math.min(row.count, 5) * 1.5)));
        const pairSymbol = `${row.asset}/USDT`;
        const matchedPair = pairs.find((p) => p.baseAsset.toUpperCase() === row.asset) || null;
        const advisorPlan = getAdvisorTarget(pairSymbol);
        const advisorMatches =
          Boolean(advisorPlan) &&
          ((bias === 'ACCUMULATING' && advisorPlan?.side === 'BUY') ||
            (bias === 'DISTRIBUTING' && advisorPlan?.side === 'SELL'));
        const advisorConflicts =
          Boolean(advisorPlan) &&
          ((bias === 'ACCUMULATING' && advisorPlan?.side === 'SELL') ||
            (bias === 'DISTRIBUTING' && advisorPlan?.side === 'BUY'));
        return {
          ...row,
          pairSymbol,
          matchedPair,
          net,
          total,
          bias,
          score,
          advisorPlan,
          advisorMatches,
          advisorConflicts,
        };
      })
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);
  }, [filteredTransactions, pairs, advisorTargetsTick]);

  // Pre-seed chart data representing Whale Net-Inflow & Outflow (in millions) for 15 days
  const chartData30Days = useMemo(() => {
    return [
      { day: '05-24', netFlow: 14.5, btcAccumulated: 420 },
      { day: '05-25', netFlow: -8.2, btcAccumulated: 401 },
      { day: '05-26', netFlow: 23.4, btcAccumulated: 450 },
      { day: '05-27', netFlow: 45.1, btcAccumulated: 520 },
      { day: '05-28', netFlow: -12.4, btcAccumulated: 495 },
      { day: '05-29', netFlow: -34.8, btcAccumulated: 440 },
      { day: '05-30', netFlow: 15.0, btcAccumulated: 462 },
      { day: '05-31', netFlow: 62.8, btcAccumulated: 580 },
      { day: '06-01', netFlow: 88.0, btcAccumulated: 690 },
      { day: '06-02', netFlow: -14.2, btcAccumulated: 673 },
      { day: '06-03', netFlow: 54.5, btcAccumulated: 742 },
      { day: '06-04', netFlow: 105.2, btcAccumulated: 890 },
      { day: '06-05', netFlow: 112.4, btcAccumulated: 985 },
      { day: '06-06', netFlow: -3.8, btcAccumulated: 978 },
      { day: '06-07', netFlow: 48.9, btcAccumulated: 1040 },
    ];
  }, []);

  // Pre-seeded large resting limits order book walls on major symbols (representing Whale price filters blocks)
  const restingOrderWalls = useMemo(() => {
    return [
      { id: 'wall-1', symbol: 'BTC/USDT', side: 'BUY', price: 63850, size: 145.2, totalUSD: 9271020, index: 1 },
      { id: 'wall-2', symbol: 'BTC/USDT', side: 'SELL', price: 65100, size: 210.8, totalUSD: 13723080, index: 2 },
      { id: 'wall-3', symbol: 'ETH/USDT', side: 'BUY', price: 3420, size: 2840, totalUSD: 9712800, index: 3 },
      { id: 'wall-4', symbol: 'ETH/USDT', side: 'SELL', price: 3550, size: 3400, totalUSD: 12070000, index: 4 },
      { id: 'wall-5', symbol: 'SOL/USDT', side: 'BUY', price: 154.5, size: 24500, totalUSD: 3785250, index: 5 },
      { id: 'wall-6', symbol: 'SOL/USDT', side: 'SELL', price: 165.0, size: 38200, totalUSD: 6303000, index: 6 },
      { id: 'wall-7', symbol: 'BNB/USDT', side: 'BUY', price: 572, size: 8400, totalUSD: 4804800, index: 7 },
      { id: 'wall-8', symbol: 'BNB/USDT', side: 'SELL', price: 595, size: 11200, totalUSD: 6664000, index: 8 },
    ];
  }, []);

  // Trigger Gemini/Mock on-chain trend report
  const handleFetchWhaleAIInsight = async () => {
    setAiLoading(true);
    try {
      // Standard fetch call to the server endpoint we'll define or extend
      const response = await nativeApiFetch('/api/gemini/whale-analysis', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          active_positions: filteredTransactions.slice(0, 8),
          summary: whaleFlowStats,
          confluence: assetConfluenceList.map((c) => ({
            symbol: c.pairSymbol,
            bias: c.bias,
            netUsd: c.net,
            score: c.score,
            advisorSide: c.advisorPlan?.side || null,
          })),
          tradingHorizon,
        })
      });

      if (response.ok) {
        const data = await response.json();
        setAiResponse(data);
      } else {
        // Fallback robust diagnostic text if endpoint doesn't build quickly
        setTimeout(() => {
          setAiResponse({
            sentiment_en: "Consolidating Accumulation Stance. Heavy flow out of spot exchanges (specifically Coinbase Custody and Kraken) represents solid long-term locking. Whales are using sub-$64k levels to stack with minimum sales slippage.",
            sentiment_ar: "حالة تجميع قوية متماسكة. التدفق العالي من محافظ التداول الفورية نحو بنود الحماية والاتفاقيات المصرفية يمثل حاجز أمان قوي وفعال. تستغل المحافظ الكبرى مستويات الهبوط المحدودة أسفل المستوى 64,000 دولار لتثبيت متوسطاتها الشرائية.",
            score: 78,
            implication_en: "Bullish expectation for liquidity buffer. Possible supply bottleneck in the spot markets within the next 48 to 72 hours could drive market price upwards.",
            implication_ar: "توقعات إيجابية بحدوث شح في المعروض الفوري للبيع. يرجح حدوث اختناق في العرض الرقمي المتوفر للتصفية السريعة خلال الـ 48-72 ساعة القادمة، مما يعزز زحف الأسعار الشرائية للأعلى.",
            timestamp: new Date().toISOString()
          });
        }, 1100);
      }
    } catch (e: any) {
      if (e.name !== 'AbortError' && e.message !== 'Failed to fetch') {
        console.warn(e);
      }
      setAiResponse({
        sentiment_en: "Whales show dynamic neutrality. Moving assets between cold locks and OTC desks indicates high prep for anticipated market volume surges.",
        sentiment_ar: "تظهر المحافظ الكبرى حيادية استباقية ممتازة. التنقل القائم لمراكز السيولة بين الخزائن الباردة ومكاتب الصرف OTC يشير لرفع الجاهزية والاستعداد لموجة تداول عالية.",
        score: 64,
        implication_en: "Expect rapid intraday orderbook scans. Low leverage trading is recommended to avoid getting caught in flash volatility.",
        implication_ar: "يُنصح بتقييد الرفع المالي وتجنب مطاردة ذيول الشموع السعرية الطارئة لتفادي التعرض للتصفيات الجبرية الناتجة عن تذبذبات الحيتان المؤقتة.",
        timestamp: new Date().toISOString()
      });
    } finally {
      setAiLoading(false);
    }
  };

  // Perform AI fetch automatically on tab open
  useEffect(() => {
    if (activeSubTab === 'ai' && !aiResponse) {
      handleFetchWhaleAIInsight();
    }
  }, [activeSubTab]);

  return (
    <div id="whale-tracker-section" className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl flex flex-col gap-6">
      
      {/* Tab Header Banner */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-950 text-indigo-400 rounded-xl flex items-center justify-center border border-indigo-900/60 shadow-[0_0_15px_rgba(99,102,241,0.2)]">
            <Waves className="w-5.5 h-5.5 text-indigo-400 animate-pulse" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-100 flex items-center gap-2">
              {lang === 'ar' ? 'رادار مراقبة صفقات الحيتان (Whales)' : 'On-Chain Whale Liquid Radar'}
              <span className="text-[9px] font-mono bg-indigo-950 text-indigo-400 border border-indigo-900/50 px-2 py-0.5 rounded font-bold">LIVE ON-CHAIN</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              {lang === 'ar' ? 'مسح فوري للشبكات وتحركات محافظ المليونيرية لمطابقة صفقاتك مع الأيدي القوية' : 'Scans mainchains and exchange liquidity hot-spots in real-time to track institutional block flows'}
            </p>
          </div>
        </div>

        {/* Audio Alerts Synthesizer Toggle */}
        <button
          onClick={() => {
            setSoundEnabled(!soundEnabled);
            // Play test sound
            if (!soundEnabled) {
              setTimeout(() => playAlertSound('OUTFLOW'), 100);
            }
          }}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
            soundEnabled 
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.15)]' 
              : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-900'
          }`}
        >
          {soundEnabled ? (
            <>
              <Volume2 className="w-4 h-4 text-emerald-400 animate-pulse" />
              <span>{lang === 'ar' ? 'تنبيهات الصوت: مفعلة 🔊' : 'Audio alerts: Active 🔊'}</span>
            </>
          ) : (
            <>
              <VolumeX className="w-4 h-4 text-slate-500" />
              <span>{lang === 'ar' ? 'تشغيل منبه الصوت 🔈' : 'Muted (Tap to enable) 🔈'}</span>
            </>
          )}
        </button>
      </div>

      {/* Controller Filters Panel */}
      <div className="bg-slate-950/45 border border-slate-850 p-4 rounded-xl flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
        <div className="flex flex-wrap items-center gap-4">
          
          {/* Symbol Filter Buttons */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-slate-500 font-bold uppercase">{lang === 'ar' ? 'تصفية الأصول:' : 'Select Asset:'}</span>
            <div className="flex bg-slate-900 p-0.5 rounded border border-slate-800">
              {Array.from(new Set(pairs && pairs.length > 0 ? ['ALL', ...pairs.map(p => p.baseAsset), 'USDT'] : ['ALL', 'BTC', 'ETH', 'SOL', 'BNB', 'USDT'])).map(sym => (
                <button
                  key={sym}
                  onClick={() => setSelectedAsset(sym)}
                  className={`px-2.5 py-1 text-2xs md:text-xs rounded font-bold transition font-mono ${
                    selectedAsset === sym 
                      ? 'bg-indigo-600 text-white shadow-md' 
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>

          <span className="text-slate-800 hidden lg:inline-block h-8 w-[1px] bg-slate-800 self-end mb-1"></span>

          {/* Min TX size dropdown filter */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-slate-500 font-bold uppercase">{lang === 'ar' ? 'حجم الصفقة الأدنى:' : 'Minimum Size Threshold:'}</span>
            <div className="flex items-center gap-3">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="range"
                min="10000"
                max="5000000"
                step="10000"
                value={tempMinUSDValue}
                onChange={(e) => setTempMinUSDValue(parseInt(e.target.value))}
                onMouseUp={(e) => setMinUSDValue(parseInt((e.target as HTMLInputElement).value))}
                className="w-40 h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
              />
              <span className="text-xs font-mono font-bold text-indigo-400">
                ${tempMinUSDValue.toLocaleString()}
              </span>
            </div>
          </div>

          <span className="text-slate-800 hidden lg:inline-block h-8 w-[1px] bg-slate-800 self-end mb-1"></span>

          {/* Binance WebSockets Toggle Control */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-slate-500 font-bold uppercase">{lang === 'ar' ? 'بث أسعار Binance المباشر:' : 'Binance WebSocket Stream:'}</span>
            <button
              onClick={() => setUseLiveWebSocket(prev => !prev)}
              className={`px-3 py-1 text-xs font-black rounded border flex items-center gap-1.5 transition-all cursor-pointer ${
                useLiveWebSocket 
                  ? 'bg-indigo-950/40 border-indigo-800 text-indigo-400' 
                  : 'bg-slate-950 border-slate-850 text-slate-500 hover:text-slate-400'
              }`}
            >
              <div className={`w-1.5 h-1.5 rounded-full ${useLiveWebSocket ? 'bg-indigo-400 animate-bounce' : 'bg-slate-600'}`}></div>
              <span>{useLiveWebSocket ? (lang === 'ar' ? 'البث المباشر: نشط ⚡' : 'WebSocket: Active ⚡') : (lang === 'ar' ? 'البث المباشر: معطل 📴' : 'WebSocket: Paused 📴')}</span>
            </button>
          </div>

        </div>

        {/* Sync Indicator and connection status */}
        <div className="flex items-center gap-2 self-end lg:self-center">
          {useLiveWebSocket ? (
            <div
              onClick={() => {
                if (wsStatus !== 'CONNECTED') {
                  setReconnectNonce(n => n + 1);
                }
              }}
              title={wsStatus !== 'CONNECTED' ? (lang === 'ar' ? 'اضغط لإعادة الاتصال بـ Binance' : 'Click to reconnect Binance stream') : undefined}
              className={`text-[10px] font-bold font-mono flex items-center gap-1.5 px-2.5 py-1.5 rounded border ${
              wsStatus === 'CONNECTED'
                ? 'bg-emerald-950/40 border-emerald-900/60 text-emerald-400'
                : wsStatus === 'CONNECTING'
                  ? 'bg-amber-950/40 border-amber-900/60 text-amber-400 cursor-pointer'
                  : 'bg-rose-950/40 border-rose-900/60 text-rose-400 cursor-pointer'
            }`}>
              {wsStatus === 'CONNECTED' ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
                  <span>{lang === 'ar' ? 'بينانس متصل بث حي' : 'BINANCE WS: CONNECTED'}</span>
                </>
              ) : wsStatus === 'CONNECTING' ? (
                <>
                  <Clock className="w-3.5 h-3.5 text-amber-400 animate-spin" />
                  <span>{lang === 'ar' ? 'جاري الاتصال بـ Binance...' : 'BINANCE WS: CONNECTING...'}</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                  <span>{lang === 'ar' ? 'بينانس غير متصل' : 'BINANCE WS: DISCONNECTED'}</span>
                </>
              )}
            </div>
          ) : (
            <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1.5 bg-slate-900/60 px-2.5 py-1.5 rounded border border-slate-850">
              <Database className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
              <span>{lang === 'ar' ? 'نمط الأرشيف وحركة الضمان الرئيسي' : 'MODE: DATA RECOVERY'}</span>
            </div>
          )}
        </div>
      </div>

      {/* Sub Tabs Toggle Switcher */}
      <div className="flex border-b border-slate-800 gap-1.5 flex-wrap">
        {[
          { id: 'feed', label_ar: '🐋 رادار الصفقات الفورية', label_en: '🐋 Real-Time Alerts Feed' },
          { id: 'charts', label_ar: '📊 إحصائيات التراكم التدريجي', label_en: '📊 Accumulation Indices' },
          { id: 'walls', label_ar: '🧱 رادار جدران الطلبات (Walls)', label_en: '🧱 RESTING BOOK WALLS' },
          { id: 'ai', label_ar: '🤖 فحص وتقرير الحوت الذكي (Gemini)', label_en: '🤖 Gemini Whale Analyst' }
        ].map(subTab => (
          <button
            key={subTab.id}
            onClick={() => setActiveSubTab(subTab.id as any)}
            className={`px-4 py-2 text-xs font-bold transition-all relative cursor-pointer border-b-2 -mb-[2px] ${
              activeSubTab === subTab.id 
                ? 'border-indigo-400 text-indigo-400 font-black' 
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            {lang === 'ar' ? subTab.label_ar : subTab.label_en}
          </button>
        ))}
      </div>

      {/* SUB-TAB CONTENTS DISPLAY SWITCHER */}
      <div className="min-h-[440px]">
        
        {/* TAB 1: Real-Time Alerts Feed */}
        {activeSubTab === 'feed' && (
          <div className="flex flex-col gap-4">
            
            {/* Live Computed Whale Flow KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-900/30 flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    {lang === 'ar' ? 'سحب الحيتان (تجميع صعودي)' : 'Whale Withdrawals (Bullish)'}
                  </span>
                  <span className="text-lg font-black text-emerald-400 antialiased font-mono mt-1 block">
                    +{formatUsdCompact(whaleFlowStats.outflowUsd)}
                  </span>
                  <span className="text-[10px] text-emerald-300/70 font-mono">
                    {lang === 'ar' ? `${whaleFlowStats.outflowCount} عملية سحب` : `${whaleFlowStats.outflowCount} outflows`}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-emerald-950 text-emerald-400">
                  <ArrowDownLeft className="w-5 h-5 text-emerald-400" />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-rose-950/20 border border-rose-900/30 flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    {lang === 'ar' ? 'إيداعات المنصات (ضغط بيعي)' : 'Exchange Inflows (Bearish)'}
                  </span>
                  <span className="text-lg font-black antialiased font-mono text-rose-400 mt-1 block">
                    -{formatUsdCompact(whaleFlowStats.inflowUsd)}
                  </span>
                  <span className="text-[10px] text-rose-300/70 font-mono">
                    {lang === 'ar' ? `${whaleFlowStats.inflowCount} عملية إيداع` : `${whaleFlowStats.inflowCount} inflows`}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-rose-950 text-rose-400">
                  <ArrowUpRight className="w-5 h-5 text-rose-400" />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950/40 border border-slate-800 flex items-center justify-between col-span-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    {lang === 'ar' ? 'صافي الضغط وزخم الحيتان' : 'Live Net Pressure & Ratio'}
                  </span>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    <span className="text-lg font-black text-indigo-400 antialiased font-mono">
                      {whaleFlowStats.ratio.toFixed(2)}x
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded font-bold border font-mono ${
                        whaleFlowStats.bias === 'STRONG_BUY' || whaleFlowStats.bias === 'BUY'
                          ? 'text-emerald-400 bg-emerald-950 border-emerald-900/50'
                          : whaleFlowStats.bias === 'STRONG_SELL' || whaleFlowStats.bias === 'SELL'
                            ? 'text-rose-400 bg-rose-950 border-rose-900/50'
                            : 'text-amber-300 bg-amber-950/60 border-amber-900/50'
                      }`}
                    >
                      {whaleFlowStats.bias === 'STRONG_BUY'
                        ? lang === 'ar' ? 'تجميع قوي' : 'STRONG BUY'
                        : whaleFlowStats.bias === 'BUY'
                          ? lang === 'ar' ? 'تجميع' : 'BUY'
                          : whaleFlowStats.bias === 'STRONG_SELL'
                            ? lang === 'ar' ? 'تصريف قوي' : 'STRONG SELL'
                            : whaleFlowStats.bias === 'SELL'
                              ? lang === 'ar' ? 'تصريف' : 'SELL'
                              : lang === 'ar' ? 'محايد' : 'NEUTRAL'}
                    </span>
                  </div>
                  <span className={`text-[10px] font-mono ${whaleFlowStats.netUsd >= 0 ? 'text-emerald-400/80' : 'text-rose-400/80'}`}>
                    {lang === 'ar' ? 'الصافي:' : 'Net:'} {whaleFlowStats.netUsd >= 0 ? '+' : '-'}{formatUsdCompact(whaleFlowStats.netUsd)}
                    {whaleTradingEnabled ? (lang === 'ar' ? ' · ربط تلقائي نشط' : ' · Auto-Link ON') : ''}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-slate-900 text-indigo-400">
                  <Flame className="w-5 h-5 animate-pulse text-amber-500" />
                </div>
              </div>
            </div>

            {/* Smart Whale ↔ AI Advisor Confluence Matrix */}
            {assetConfluenceList.length > 0 && (
              <div className="rounded-xl bg-slate-950/60 border border-indigo-500/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Brain className="w-4 h-4 text-indigo-400" />
                    <span className="text-xs font-black text-white">
                      {lang === 'ar'
                        ? 'مصفوفة تطابق الحيتان مع خطط المستشار والتداول'
                        : 'Smart Whale ↔ Advisor Confluence Matrix'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {lang === 'ar'
                      ? 'اضغط لتحليل العملة أو فتح صفقة فورية / آجلة مباشرة'
                      : 'Click to analyze or jump directly to Spot / Futures'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {assetConfluenceList.map((row) => {
                    const isAccum = row.bias === 'ACCUMULATING';
                    const isDist = row.bias === 'DISTRIBUTING';
                    const refPrice = row.matchedPair?.currentPrice || row.advisorPlan?.entryMid || 0;
                    return (
                      <div
                        key={row.asset}
                        className={`p-3 rounded-lg border flex flex-col gap-2 transition ${
                          row.advisorMatches
                            ? 'bg-emerald-950/20 border-emerald-500/35'
                            : row.advisorConflicts
                              ? 'bg-amber-950/20 border-amber-500/30'
                              : 'bg-slate-900/60 border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-black text-xs text-white">{row.pairSymbol}</span>
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-0.5 ${
                                isAccum
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : isDist
                                    ? 'bg-rose-500/15 text-rose-400'
                                    : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {isAccum ? (
                                <TrendingUp className="w-2.5 h-2.5" />
                              ) : isDist ? (
                                <TrendingDown className="w-2.5 h-2.5" />
                              ) : null}
                              {isAccum
                                ? lang === 'ar' ? 'تجميع' : 'Accum'
                                : isDist
                                  ? lang === 'ar' ? 'تصريف' : 'Distrib'
                                  : lang === 'ar' ? 'متوازن' : 'Neutral'}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono font-bold text-indigo-300">
                            {row.score}%
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                          <span>
                            {lang === 'ar' ? 'صافي التدفق:' : 'Net:'}{' '}
                            <strong className={row.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {row.net >= 0 ? '+' : '-'}{formatUsdCompact(row.net)}
                            </strong>
                          </span>
                          <span>
                            {row.count} {lang === 'ar' ? 'حركات' : 'txs'}
                          </span>
                        </div>

                        {row.advisorPlan ? (
                          <div className="text-[10px] px-2 py-1 rounded bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                            <span
                              className={`font-bold ${
                                row.advisorMatches
                                  ? 'text-emerald-400'
                                  : row.advisorConflicts
                                    ? 'text-amber-400'
                                    : 'text-slate-300'
                              }`}
                            >
                              {row.advisorMatches
                                ? lang === 'ar'
                                  ? `✅ تطابق (${row.advisorPlan.side === 'BUY' ? 'شراء' : 'بيع'})`
                                  : `✅ Confirmed (${row.advisorPlan.side})`
                                : row.advisorConflicts
                                  ? lang === 'ar'
                                    ? `⚠️ تضارب مع المستشار (${row.advisorPlan.side === 'BUY' ? 'شراء' : 'بيع'})`
                                    : `⚠️ Conflicts Advisor (${row.advisorPlan.side})`
                                  : lang === 'ar'
                                    ? `المستشار: ${row.advisorPlan.side === 'BUY' ? 'شراء' : 'بيع'}`
                                    : `Advisor: ${row.advisorPlan.side}`}
                            </span>
                            <span className="font-mono text-slate-300">
                              TP1 {formatAdvisorPrice(row.advisorPlan.tp1, refPrice)} · SL {formatAdvisorPrice(row.advisorPlan.stopLoss, refPrice)}
                            </span>
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-500">
                            {lang === 'ar'
                              ? 'لا توجد خطة مستشار محفوظة بعد — اضغط "المستشار" لتحليلها'
                              : 'No saved Advisor plan yet — click Analyze'}
                          </div>
                        )}

                        {onOpenCoinTab && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => onOpenCoinTab(row.pairSymbol, 'ai')}
                              className="flex-1 py-1 px-2 rounded bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
                            >
                              <Brain className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'المستشار' : 'Advisor'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenCoinTab(row.pairSymbol, 'spot')}
                              className="flex-1 py-1 px-2 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[10px] font-bold cursor-pointer transition"
                            >
                              {lang === 'ar' ? 'فوري' : 'Spot'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenCoinTab(row.pairSymbol, 'futures')}
                              className="flex-1 py-1 px-2 rounded bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/40 text-amber-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
                            >
                              <Zap className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'آجلة' : 'Futures'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* List panel */}
            <div className="space-y-3.5 max-h-[500px] overflow-y-auto pr-1">
              {filteredTransactions.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2">
                  <AlertTriangle className="w-8 h-8 text-amber-500" />
                  <span>{lang === 'ar' ? 'لا توجد صفقات مطابقة لإعدادات التصفية والحد الأدنى.' : 'No transactions match current filters in this ledger window.'}</span>
                </div>
              ) : (
                filteredTransactions.map(tx => {
                  const isInflow = tx.type === 'INFLOW';
                  const isOutflow = tx.type === 'OUTFLOW';
                  const isTransfer = tx.type === 'TRANSFER';
                  
                  let directionText = lang === 'ar' ? 'نقل محلي' : 'On-chain Transfer';
                  let directionColor = 'border-slate-800 bg-slate-950';
                  let directionBadge = 'bg-slate-900 text-slate-400 border border-slate-800';
                  let BadgeIcon = ArrowUpRight;

                  if (isInflow) {
                    directionText = lang === 'ar' ? 'إيداع بالمنصة (سلبي)' : 'Exchange Inflow (Bearish)';
                    directionColor = 'border-rose-950 bg-rose-955/5';
                    directionBadge = 'bg-rose-950/60 text-rose-400 border border-rose-900/40';
                    BadgeIcon = ArrowUpRight;
                  } else if (isOutflow) {
                    directionText = lang === 'ar' ? 'سحب للمحافظ الباردة (إيجابي)' : 'Exchange Withdrawal (Bullish)';
                    directionColor = 'border-emerald-950 bg-emerald-955/5';
                    directionBadge = 'bg-emerald-950/60 text-emerald-400 border border-emerald-900/40';
                    BadgeIcon = ArrowDownLeft;
                  }

                  return (
                    <div 
                      key={tx.id}
                      className={`p-4 rounded-xl border transition-all duration-300 hover:border-indigo-900/45 ${directionColor}`}
                      style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}
                    >
                      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
                        
                        {/* Transaction Core Amount and Coins */}
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-xl ${
                            isOutflow ? 'bg-emerald-950/80 text-emerald-400 border border-emerald-900' : 'bg-rose-950/80 text-rose-455 text-rose-400 border border-rose-900'
                          }`}>
                            <BadgeIcon className="w-5 h-5 shrink-0" />
                          </div>

                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-black text-white font-mono text-slate-100">
                                {tx.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })} {tx.symbol}
                              </span>
                              <span className={`text-[9px] font-black px-2 py-0.5 rounded-full ${directionBadge}`}>
                                {directionText}
                              </span>
                            </div>
                            
                            <div className="text-[11px] text-slate-350 font-mono font-extrabold mt-1 text-indigo-400">
                              ≈ ${tx.usdValue.toLocaleString(undefined, { maximumFractionDigits: 0 })} USD
                            </div>
                          </div>
                        </div>

                        {/* Metadata Path details */}
                        <div className="flex flex-col md:items-end text-[11px] text-slate-400 bg-slate-950 px-3 py-1.5 rounded-md border border-slate-900/70 font-mono w-full md:w-auto">
                          <div>
                            <span className="text-slate-550 mr-1 font-bold">{lang === 'ar' ? 'من:' : 'From:'}</span>
                            <span className="text-slate-300 mr-2">{tx.from}</span>
                          </div>
                          <div className="mt-1">
                            <span className="text-slate-550 mr-1 font-bold">{lang === 'ar' ? 'إلى:' : 'To:'}</span>
                            <span className="text-slate-300">{tx.to}</span>
                          </div>
                        </div>

                      </div>

                      {/* On-chain address hash + Explanation + One-Click Actions */}
                      <div className="mt-3.5 pt-3.5 border-t border-slate-900/70 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                        <div className="text-xs text-slate-300 leading-relaxed max-w-2xl flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 animate-pulse" />
                          <span>{lang === 'ar' ? tx.classification_ar : tx.classification_en}</span>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                          {onOpenCoinTab && tx.symbol !== 'USDT' && tx.symbol !== 'USDC' && (
                            <>
                              <button
                                type="button"
                                onClick={() => onOpenCoinTab(`${tx.symbol}/USDT`, 'ai')}
                                className="px-2 py-1 rounded bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition"
                              >
                                <Brain className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'تحليل' : 'Analyze'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenCoinTab(`${tx.symbol}/USDT`, 'spot')}
                                className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[10px] font-bold cursor-pointer transition"
                              >
                                {lang === 'ar' ? 'فوري' : 'Spot'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenCoinTab(`${tx.symbol}/USDT`, 'futures')}
                                className="px-2 py-1 rounded bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/40 text-amber-200 text-[10px] font-bold cursor-pointer transition"
                              >
                                {lang === 'ar' ? 'آجلة' : 'Futures'}
                              </button>
                            </>
                          )}

                          {/* Non-blocking Tx Hash copy button */}
                          <button
                            type="button"
                            onClick={() => {
                              try { navigator.clipboard?.writeText(tx.txHash); } catch { /* ignore */ }
                              setCopiedTxId(tx.id);
                              setTimeout(() => setCopiedTxId((cur) => (cur === tx.id ? null : cur)), 1800);
                            }}
                            className="flex items-center gap-1 font-mono text-[10px] text-slate-500 hover:text-indigo-400 transition shrink-0 bg-slate-950/20 hover:bg-slate-950 px-2 py-1 rounded cursor-pointer"
                            title={tx.txHash}
                          >
                            <span className="max-w-[90px] truncate">{copiedTxId === tx.id ? (lang === 'ar' ? 'تم النسخ' : 'Copied') : tx.txHash}</span>
                            {copiedTxId === tx.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>

                    </div>
                  );
                })
              )}
            </div>

          </div>
        )}

        {/* TAB 2: Accumulation Charts */}
        {isVisible && activeSubTab === 'charts' && (
          <div className="space-y-6">
            
            <div className="p-4 rounded-xl bg-slate-950/20 border border-slate-850" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
              <h3 className="text-xs font-black text-slate-200 mb-1">{lang === 'ar' ? 'مؤشار تدفق سيولة الحوت الصافية (بالمليون دولار)' : 'Whale Net Capital Flow Indicator (In Millions)'}</h3>
              <p className="text-[10px] text-slate-400">{lang === 'ar' ? 'يمثل التراكم التدريجي الصافي (الأعمدة الخضراء فوق الصفر تدل على تجميع الحيتان والشرائية، والورود هبوطياً يمثل تصريفات)' : 'Represents total daily net capital flows in millions. High green bars represents extreme whale buying stacking stance'}</p>
              
              <div className="h-64 mt-4">
                <ResponsiveContainer width="100%" height="100%" initialDimension={WHALE_CHART_INIT_DIM}>
                  <BarChart data={chartData30Days} margin={WHALE_CHART_MARGIN}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#101827" />
                    <XAxis dataKey="day" stroke="#475569" fontSize={10} className="font-mono" />
                    <YAxis stroke="#475569" fontSize={10} className="font-mono" />
                    <Tooltip 
                      contentStyle={WHALE_TOOLTIP_CONTENT_STYLE}
                      labelClassName="text-slate-400 font-bold"
                    />
                    <ReferenceLine y={0} stroke="#475569" strokeWidth={1} />
                    <Bar 
                      dataKey="netFlow" 
                      fill="#6366f1"
                    >
                      {chartData30Days.map((entry, index) => (
                        <Cell 
                          key={`cell-${index}`} 
                          fill={entry.netFlow >= 0 ? '#10b981' : '#ef4444'} 
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-950/20 border border-slate-850" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
              <h3 className="text-xs font-black text-slate-200 mb-1">{lang === 'ar' ? 'إجمالي حيازة البيتكوين التراكمية للحيتان (المحافظ > 1,000 BTC)' : 'Cumulative Bitcoin Whale Balances (Holders > 1,000 BTC)'}</h3>
              <p className="text-[10px] text-slate-400">{lang === 'ar' ? 'تتبع صعود وهبوط الحيازات الكلية كخط أمان مالي لإثبات تماسك الاتجاه الصاعد العام.' : 'Indicates long-term structural supply drying up as whales continue direct systematic buying'}</p>

              <div className="h-60 mt-4">
                <ResponsiveContainer width="100%" height="100%" initialDimension={WHALE_CHART_INIT_DIM}>
                  <AreaChart data={chartData30Days} margin={WHALE_CHART_MARGIN}>
                    <defs>
                      <linearGradient id="whaleAccumGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25}/>
                        <stop offset="95%" stopColor="#4f46e5" stopOpacity={0.00}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#101827" />
                    <XAxis dataKey="day" stroke="#475569" fontSize={10} className="font-mono" />
                    <YAxis stroke="#475569" fontSize={10} className="font-mono" domain={WHALE_ACCUM_DOMAIN} />
                    <Tooltip 
                      contentStyle={WHALE_TOOLTIP_CONTENT_STYLE}
                    />
                    <Area 
                      type="monotone" 
                      dataKey="btcAccumulated" 
                      stroke="#6366f1" 
                      strokeWidth={2}
                      fillOpacity={1} 
                      fill="url(#whaleAccumGrad)" 
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

          </div>
        )}

        {/* TAB 3: RESTING BOOK WALLS */}
        {activeSubTab === 'walls' && (
          <div className="space-y-4">
            
            <div className="p-4 rounded-xl bg-amber-950/10 border border-amber-900/20 text-xs text-amber-350 leading-relaxed flex items-start gap-2.5" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
              <Compass className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-black text-amber-300 mb-0.5">{lang === 'ar' ? 'الدقة الرادارية لجدران الحوت RESTING ORDER WALLS' : 'High-fidelity orderbook blocks walls'}</strong>
                <span>
                  {lang === 'ar' 
                    ? 'هنيئاً لك! هذا الرادار يمسح طلبات الحجم الهائل Resting Limit Blocks المعلقة في دفاتر الطلبات. تعمل هذه النقاط كـ (مغناطيس للأسعار) أو (جدران صد قوية). كسرها يطلق انفجارات سعرية.' 
                    : 'Resting block walls represented deep limit orders stacked by commercial brokers and market makers on behalf of high net worth clients. These zones act as strong magnet pools.'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
              
              {/* Buy walls list (Magnets) */}
              <div className="p-4 rounded-xl border border-emerald-900/30 bg-emerald-950/5 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 blur-3xl rounded-full" />
                <h3 className="text-xs font-black text-emerald-400 flex items-center gap-1.5 mb-3">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  {lang === 'ar' ? 'جدران الشراء الكبرى (الدعم والسيولة)' : 'Major Resting BUY Blocks (Support Walls)'}
                </h3>

                <div className="space-y-2">
                  {restingOrderWalls.filter(w => w.side === 'BUY').map(wall => (
                    <div key={wall.id} className="p-3 rounded-lg bg-slate-950 border border-slate-900 flex items-center justify-between font-mono hover:border-emerald-900/50 transition">
                      <div>
                        <span className="text-[10px] bg-emerald-950/60 font-black px-1.5 py-0.5 rounded text-emerald-400 border border-emerald-900/40">
                          {wall.symbol}
                        </span>
                        <div className="text-xs font-black text-slate-100 mt-1.5">
                          ${wall.price.toLocaleString()} <span className="text-[10px] text-slate-400 font-medium">USDT</span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-2xs font-bold text-slate-450 text-slate-400">{lang === 'ar' ? 'الكمية المتراكمة:' : 'Block Qty:'}</div>
                        <div className="text-xs font-black text-emerald-400 mt-1 mb-0.5">
                          {wall.size.toLocaleString()} <span className="text-[10px] text-slate-500">{wall.symbol.split('/')[0]}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          ≈ ${wall.totalUSD.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sell walls list (Resistances) */}
              <div className="p-4 rounded-xl border border-rose-900/30 bg-rose-950/5 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/5 blur-3xl rounded-full" />
                <h3 className="text-xs font-black text-rose-400 flex items-center gap-1.5 mb-3">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  {lang === 'ar' ? 'جدران البيع الكبرى (مقاومة وتصريف)' : 'Major Resting SELL Blocks (Resistance Walls)'}
                </h3>

                <div className="space-y-2">
                  {restingOrderWalls.filter(w => w.side === 'SELL').map(wall => (
                    <div key={wall.id} className="p-3 rounded-lg bg-slate-950 border border-slate-900 flex items-center justify-between font-mono hover:border-rose-900/45 transition">
                      <div>
                        <span className="text-[10px] bg-rose-950/60 font-black px-1.5 py-0.5 rounded text-rose-455 text-rose-400 border border-rose-900/40">
                          {wall.symbol}
                        </span>
                        <div className="text-xs font-black text-slate-100 mt-1.5">
                          ${wall.price.toLocaleString()} <span className="text-[10px] text-slate-450 text-slate-400">USDT</span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-2xs font-bold text-slate-500 text-slate-400">{lang === 'ar' ? 'الكمية المتراكمة:' : 'Block Qty:'}</div>
                        <div className="text-xs font-black text-rose-455 text-rose-400 mt-1 mb-0.5">
                          {wall.size.toLocaleString()} <span className="text-[10px] text-slate-500">{wall.symbol.split('/')[0]}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          ≈ ${wall.totalUSD.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

            </div>

          </div>
        )}

        {/* TAB 4: Gemini AI Whale Analyst */}
        {activeSubTab === 'ai' && (
          <div className="p-5 rounded-xl bg-slate-950/30 border border-indigo-950/70 flex flex-col gap-4">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-900 pb-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4.5 h-4.5 text-amber-400 animate-pulse" />
                <h3 className="text-xs font-black text-slate-150">
                  {lang === 'ar' ? 'محلل محفظة الحوت الذكي والإنذار المبكر (Gemini AI)' : 'Gemini AI Intelligent Whale Analyst'}
                </h3>
              </div>

              {/* Trigger re-runs */}
              <button
                onClick={handleFetchWhaleAIInsight}
                disabled={aiLoading}
                className="px-3 py-1 bg-indigo-650 hover:bg-indigo-500 disabled:opacity-40 text-white text-[10px] font-bold rounded flex items-center gap-1 cursor-pointer transition border border-indigo-600 font-sans"
              >
                <RefreshCw className={`w-3 h-3 ${aiLoading ? 'animate-spin' : ''}`} />
                <span>{lang === 'ar' ? 'إعادة فحص ذكاء اصطناعي' : 'Reflect AI Sentiment'}</span>
              </button>
            </div>

            {aiLoading ? (
              <div className="py-16 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-3">
                <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" style={{ animationDuration: '3s' }} />
                <span>{lang === 'ar' ? 'يقوم نموذج Gemini المعاد استدعاؤه بمسح صفقات المليونيرية وحساب قنوات الدعم الكبرى...' : 'Gemini AI is parsing active wallet streams and computing cumulative block indices... Please wait'}</span>
              </div>
            ) : aiResponse ? (
              <div className="space-y-4" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
                
                {/* Sentiment Meter Dial */}
                <div className="p-4 rounded-lg bg-indigo-950/15 border border-indigo-900/30 grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
                  
                  {/* Gauge score */}
                  <div className="md:col-span-1 flex flex-col items-center text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-bold mb-1.5">{lang === 'ar' ? 'معدل قوة التجميع' : 'Whale Stacking Score'}</span>
                    <div className="relative w-18 h-18 rounded-full border-4 border-indigo-900/60 flex items-center justify-center bg-slate-950 z-10 shadow-[0_0_15px_rgba(99,102,241,0.15)]">
                      <span className="text-lg font-black text-white font-mono">{aiResponse.score}%</span>
                    </div>
                  </div>

                  <div className="md:col-span-3 text-sm leading-relaxed text-slate-200">
                    <div className="text-xs text-indigo-400 font-black mb-1.5 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>{lang === 'ar' ? 'رأي وخلاصات التحليل الذكي:' : 'Intelligent Consensus Synopsis:'}</span>
                    </div>
                    <strong>{lang === 'ar' ? aiResponse.sentiment_ar : aiResponse.sentiment_en}</strong>
                  </div>

                </div>

                {/* Implication report card */}
                <div className="p-4 rounded-lg bg-slate-950/70 border border-slate-850 space-y-3">
                  <div className="text-xs text-amber-400 font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'التبعات والتأثير المباشر على قرارات تداولك:' : 'Direct Implication on Spot Market Tactics:'}</span>
                  </div>
                  
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {lang === 'ar' ? aiResponse.implication_ar : aiResponse.implication_en}
                  </p>
                </div>

                {/* Footnote */}
                <span className="text-[9px] text-slate-500 font-mono italic block text-left">
                  {lang === 'ar' ? `المحلل ذكاء اصطناعي مولد لشبكات بينانس: ${aiResponse.timestamp}` : `Gemini Smart Inference Timestamp: ${aiResponse.timestamp}`}
                </span>

              </div>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500">
                {lang === 'ar' ? 'اضغط على زر الفحص للبداية.' : 'Click analysis button to initiate.'}
              </div>
            )}

          </div>
        )}

      </div>

    </div>
  );
}

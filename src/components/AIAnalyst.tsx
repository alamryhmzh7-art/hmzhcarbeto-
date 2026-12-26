/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import { ARABIC_DICT, INITIAL_PAIRS } from '../utils/marketData';
import { 
  Cpu, Send, Sparkles, AlertTriangle, RefreshCw, Star, Info, MessageSquare,
  TrendingUp, TrendingDown, Award, Zap, Activity, BarChart3, HelpCircle,
  ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Copy, Check
} from 'lucide-react';
import { MarketPair, TradingBot, AdvisorTargetPlan, AdvisorAction, AdvisorControlSettings } from '../types';
import { SmartAdvisorVerdict } from '../utils/smartAdvisor';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';
import {
  ADVISOR_TARGET_UPDATED_EVENT,
  formatAdvisorPrice,
  getAdvisorTarget,
  removeAdvisorTarget,
  saveAdvisorTarget,
} from '../utils/advisorTargets';
import {
  TradingHorizon,
  HorizonOverridesMap,
  loadStoredTradingHorizon,
  resolveEffectiveHorizonProfile,
} from '../engine/horizonProfiles';
import AIChartAnalyzer from './AIChartAnalyzer';

interface ActionExecStatus {
  state: 'pending' | 'running' | 'done' | 'cancelled' | 'error';
  messageAr?: string;
  messageEn?: string;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  actions?: AdvisorAction[];
  actionStatuses?: Record<string, ActionExecStatus>;
}

interface AIAnalystProps {
  lang: 'ar' | 'en';
  activeBots?: TradingBot[];
  allPairs?: MarketPair[];
  tradingHorizon?: TradingHorizon;
  horizonOverrides?: HorizonOverridesMap;
  controlSettings?: AdvisorControlSettings;
  onExecuteAction?: (action: AdvisorAction) => Promise<{ ok: boolean; messageAr: string; messageEn: string }>;
}

export default function AIAnalyst({
  lang,
  activeBots = [],
  allPairs = [],
  tradingHorizon: propHorizon,
  horizonOverrides,
  controlSettings,
  onExecuteAction,
}: AIAnalystProps) {
  const activeHorizon = propHorizon ?? loadStoredTradingHorizon();
  const activeHorizonProfile = resolveEffectiveHorizonProfile(activeHorizon, horizonOverrides);
  const d = ARABIC_DICT;
  const [autoControlEnabled, setAutoControlEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('almoharif_advisor_auto_control') !== 'false';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('almoharif_advisor_auto_control', String(autoControlEnabled));
    } catch {
      // ignore
    }
  }, [autoControlEnabled]);

  // Local chat items (persisted across app close/reopen)
  const defaultWelcomeMsg: ChatMessage = {
    id: 'welcome',
    sender: 'assistant',
    text: lang === 'ar'
      ? 'مرحباً بك! أنا مستشارك الذكي للتحليل والتحكم المباشر في المنصة. يمكنك سؤالي عن أي عملة **أو أن تطلب مني مباشرة**: فتح أي صفحة (مثل "افتح العقود الآجلة")، ضبط الإعدادات (مثل "ارفع الرافعة إلى 10x" أو "خلّي نسبة الارتداد 82%" أو "شغّل الرادار" أو "ابحث عن أفضل عملة")، أو تجهيز صفقة للتأكيد بضغطة واحدة.'
      : 'Welcome! I am your Gemini AI Trading Advisor with live platform control permissions. Ask me to analyze any coin, **or command me directly**: open pages, adjust leverage/horizon/rebound threshold/radar, scan all Binance coins, or prepare a trade for 1-tap confirmation.',
    timestamp: Date.now(),
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    return [defaultWelcomeMsg];
  });

  const [promptInput, setPromptInput] = useState<string>(() => {
    try {
      return localStorage.getItem('almoharif_ai_draft') || '';
    } catch {
      return '';
    }
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [subView, setSubView] = useState<'chat' | 'vision'>('chat');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem('almoharif_ai_selected_symbol');
      return saved || null;
    } catch {
      return null;
    }
  });
  const [tradeReviews, setTradeReviews] = useState<SmartAdvisorVerdict[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(false);
  const [isVolDropdownOpen, setIsVolDropdownOpen] = useState<boolean>(false);
  const [volOrderSymbols, setVolOrderSymbols] = useState<string[]>([]);
  const volOrderSymbolsRef = useRef<string[]>(volOrderSymbols);
  volOrderSymbolsRef.current = volOrderSymbols;
  const lastVolOrderRefreshRef = useRef<number>(0);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const [savedTargetsVersion, setSavedTargetsVersion] = useState<number>(0);

  useEffect(() => {
    const onTargetUpdate = () => setSavedTargetsVersion((v) => v + 1);
    window.addEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdate);
    return () => window.removeEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdate);
  }, []);

  const handleCopyMessage = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }).catch(() => {
      // fallback
    });
  };

  useEffect(() => {
    requestAnimationFrame(() => {
      const el = messagesContainerRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    });
  }, [messages, loading]);

  useEffect(() => {
    // Ensure chat starts at the latest message on mount
    requestAnimationFrame(() => {
      const el = messagesContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('almoharif_ai_draft', promptInput);
    } catch {
      // ignore
    }
  }, [promptInput]);

  useEffect(() => {
    try {
      if (selectedSymbol) {
        localStorage.setItem('almoharif_ai_selected_symbol', selectedSymbol);
      } else {
        localStorage.removeItem('almoharif_ai_selected_symbol');
      }
    } catch {
      // ignore
    }
  }, [selectedSymbol]);

  const fetchTradeReviews = useCallback(async (isManual = false) => {
    if (isManual) setReviewsLoading(true);
    try {
      const resp = await nativeApiFetch('/api/ai/trade-reviews');
      if (resp.ok) {
        const raw = await resp.text().catch(() => '');
        const data = raw ? JSON.parse(raw) : {};
        if (Array.isArray(data?.reviews)) {
          setTradeReviews(data.reviews);
        }
      }
    } catch {
      // ignore transient poll failure
    } finally {
      if (isManual) setReviewsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTradeReviews(false);
    const timer = setInterval(() => fetchTradeReviews(false), 12000);
    return () => clearInterval(timer);
  }, [fetchTradeReviews]);

  // Suggested prompts
  const suggestions = [
    {
      tag: 'grid_audit',
      label_ar: 'كيف أضبط بوت شبكي آمن لتراجع الأسعار؟',
      label_en: 'How do I set a safe Grid bot for a downtrend?',
      prompt: 'أريد معرفة كيفية حماية رأس مالي وتصميم بوت شبكي (Grid Bot) فعال عند حدوث تراجع أو هبوط في الأسواق، وما هي إرشادات الأمان الموصى بها لمفاتيح API في هذه الحالة؟',
    },
    {
      tag: 'api_security',
      label_ar: 'ما خطورة تفعيل خيار السحب (Withdraw) في الـ API؟',
      label_en: 'What is the danger of enabling API withdrawals?',
      prompt: 'اشرح لي بالتفصيل الفني ما خطورة تمكين صلاحيات السحب (Withdrawals) على مفاتيح API الخاصة بالبوتات، وكيف يقيّمني حمزه المحترف المالي من خطر تصفية الحساب أو تهريب الأرصدة؟',
    },
    {
      tag: 'dca_vs_grid',
      label_ar: 'متى يفضل بوت DCA على بوت الشبكة المعتاد؟',
      label_en: 'When is DCA preferred over Grid spot bots?',
      prompt: 'قارن لي بين مستويات أداء بوت DCA وبوت التداول الشبكي (Grid Bot) من حيث الكفاءة ومستويات المخاطرة، وكيف أختار البوت المناسب لزوج العملات BTC/USDT حالياً؟',
    },
  ];

  // Benchmark fallback bots to show realistic 24h background telemetry if no live bots exist
  const benchmarkBots = [
    { id: 'bench-1', symbol: 'BTC/USDT', type: 'GRID', status: 'RUNNING', accumulatedProfit: 14.50, arbitrageCount: 38 },
    { id: 'bench-2', symbol: 'SOL/USDT', type: 'DCA', status: 'RUNNING', accumulatedProfit: 9.85, arbitrageCount: 19 },
    { id: 'bench-3', symbol: 'ETH/USDT', type: 'RSI', status: 'RUNNING', accumulatedProfit: 6.20, arbitrageCount: 11 },
  ];

  // Merge live bots with benchmarks to offer richer 24h analysis as requested
  const reportedBots = activeBots.length > 0 ? activeBots : benchmarkBots;
  const isUsingRealBots = activeBots.length > 0;

  // Process pairs to calculate real high-fidelity Volatility rating: Volatility = ((High - Low) / Low) * 100
  const rawPairsList = allPairs.length > 0 ? allPairs : INITIAL_PAIRS;
  const pairsList = useMemo(
    () => Array.from(new Map(rawPairsList.map((p) => [p.symbol, p])).values()),
    [rawPairsList]
  );

  const parsedPairs = useMemo(
    () =>
      pairsList.map(p => {
        const price = Number(p.currentPrice) || 0;
        const low = p.low24h > 0 ? p.low24h : price * 0.96;
        const high = p.high24h > 0 ? p.high24h : price * 1.04;
        const rawVolatility = low > 0 ? ((high - low) / low) * 100 : 0;
        const volatility = parseFloat(Math.max(1.5, rawVolatility + Math.abs(p.change24h || 0) * 0.3).toFixed(2));
        return { ...p, volatility };
      }),
    [pairsList]
  );

  // Stabilize volatility sort order so opening/browsing the select dropdown or coin list never flickers/reorders every second
  useEffect(() => {
    if (isVolDropdownOpen || parsedPairs.length === 0) return;
    const now = Date.now();
    const curOrder = volOrderSymbolsRef.current;
    const knownSet = new Set(curOrder);
    const hasNewSymbol = parsedPairs.some((p) => !knownSet.has(p.symbol));
    if (curOrder.length === 0 || hasNewSymbol || now - lastVolOrderRefreshRef.current >= 30_000) {
      lastVolOrderRefreshRef.current = now;
      const nextOrder = [...parsedPairs].sort((a, b) => b.volatility - a.volatility).map((p) => p.symbol);
      setVolOrderSymbols(nextOrder);
      if (nextOrder[0]) {
        setSelectedSymbol((prev) => prev || nextOrder[0]);
      }
    }
  }, [parsedPairs, isVolDropdownOpen]);

  const sortedPairsByVol = useMemo(() => {
    if (volOrderSymbols.length === 0) {
      return [...parsedPairs].sort((a, b) => b.volatility - a.volatility);
    }
    const orderIdx = new Map(volOrderSymbols.map((sym, i) => [sym, i]));
    return [...parsedPairs].sort((a, b) => {
      const ia = orderIdx.get(a.symbol) ?? 9999;
      const ib = orderIdx.get(b.symbol) ?? 9999;
      return ia - ib;
    });
  }, [parsedPairs, volOrderSymbols]);

  const bestPair = sortedPairsByVol[0] || parsedPairs[0];
  const inspectedPair = (selectedSymbol ? parsedPairs.find((p) => p.symbol === selectedSymbol) : null) || bestPair;

  const executeAdvisorAction = useCallback(async (msgId: string, action: AdvisorAction) => {
    if (!onExecuteAction) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actionStatuses: {
                ...(m.actionStatuses || {}),
                [action.id]: { state: 'running' },
              },
            }
          : m
      )
    );
    try {
      const result = await onExecuteAction(action);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actionStatuses: {
                  ...(m.actionStatuses || {}),
                  [action.id]: {
                    state: result.ok ? 'done' : 'error',
                    messageAr: result.messageAr,
                    messageEn: result.messageEn,
                  },
                },
              }
            : m
        )
      );
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actionStatuses: {
                  ...(m.actionStatuses || {}),
                  [action.id]: {
                    state: 'error',
                    messageAr: err?.message || 'تعذر تنفيذ الأمر',
                    messageEn: err?.message || 'Failed to execute action',
                  },
                },
              }
            : m
        )
      );
    }
  }, [onExecuteAction]);

  const cancelAdvisorAction = useCallback((msgId: string, actionId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actionStatuses: {
                ...(m.actionStatuses || {}),
                [actionId]: {
                  state: 'cancelled',
                  messageAr: 'تم الإلغاء',
                  messageEn: 'Cancelled',
                },
              },
            }
          : m
      )
    );
  }, []);

  // Submit Question to /api/gemini/analysis server proxy
  const handleSubmitMessage = async (customPrompt?: string) => {
    const textToSend = customPrompt || promptInput;
    if (!textToSend.trim() || loading) return;

    const historySnapshot = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-8)
      .map((m) => ({
        id: m.id,
        sender: m.sender,
        text: m.text,
      }));

    // Append User Message
    const userMsg: ChatMessage = {
      id: Math.random().toString(),
      sender: 'user',
      text: textToSend,
      timestamp: Date.now(),
    };
    
    setMessages((prev) => [...prev, userMsg]);
    if (!customPrompt) setPromptInput('');
    setLoading(true);

    try {
      const response = await nativeApiFetch('/api/gemini/analysis', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: textToSend,
          lang,
          selectedSymbol: inspectedPair?.symbol || selectedSymbol || null,
          watchlistSymbols: parsedPairs.map((p) => p.symbol),
          history: historySnapshot,
          activeBotsSummary: reportedBots.slice(0, 8).map((b) => ({
            symbol: b.symbol,
            type: b.type,
            status: b.status,
            accumulatedProfit: b.accumulatedProfit,
            arbitrageCount: b.arbitrageCount,
          })),
          watchlistSummary: sortedPairsByVol.slice(0, 8).map((p) => ({
            symbol: p.symbol,
            price: p.currentPrice,
            change24h: p.change24h,
            volatility: p.volatility,
          })),
          tradingHorizon: activeHorizon,
          horizonOverrides: horizonOverrides || {},
          currentSettings: controlSettings || null,
        }),
      });

      const rawText = await response.text().catch(() => '');
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { error: rawText ? rawText.slice(0, 140) : 'Invalid response format' };
      }

      if (!response.ok) {
        throw new Error(data.error || 'Server error during API proxy request');
      }

      if (data?.advisorPlan && data.advisorPlan.tp1 > 0 && data.advisorPlan.stopLoss > 0) {
        saveAdvisorTarget(data.advisorPlan as AdvisorTargetPlan);
      }

      const returnedActions: AdvisorAction[] = Array.isArray(data?.actions) ? data.actions : [];
      const initialStatuses: Record<string, ActionExecStatus> = {};
      returnedActions.forEach((act) => {
        initialStatuses[act.id] = { state: 'pending' };
      });

      const msgId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Append Assistant Message
      const assistantMsg: ChatMessage = {
        id: msgId,
        sender: 'assistant',
        text: data.reply || (lang === 'ar' ? 'عذراً، لم أتمكن من الحصول على الإجابة من خادم Gemini.' : 'Unable to parse Gemini response.'),
        timestamp: Date.now(),
        actions: returnedActions,
        actionStatuses: initialStatuses,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      // Automatically run safe non-trade actions when direct control permission is ON
      if (autoControlEnabled && onExecuteAction && returnedActions.length > 0) {
        for (const act of returnedActions) {
          if (!act.needsConfirm) {
            void executeAdvisorAction(msgId, act);
          }
        }
      }
      // Refresh Advisor Gate monitor immediately so live coin checks appear without waiting 12s
      void fetchTradeReviews(false);
    } catch (err: any) {
      if (err.name !== 'AbortError' && err.message !== 'Failed to fetch') {
        console.warn(err);
      }
      const errMsg: ChatMessage = {
        id: Math.random().toString(),
        sender: 'assistant',
        text: lang === 'ar' 
          ? `❌ تعذر إتمام طلب التحليل من Gemini: ${err.message || 'يرجى التحقق من اتصال السيرفر ومفتاح API.'}` 
          : `❌ Gemini analysis request failed: ${err.message || 'Please check server connection and API key.'}`,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg max-w-5xl mx-auto flex flex-col min-h-[500px]" id="ai-analyst-wrapper" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      
      {/* Title block */}
      <div className="border-b border-slate-800 pb-3 mb-5 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-400 animate-pulse" />
            <span>{lang === 'ar' ? 'المستشار الذكي المباشر (Google Gemini)' : 'Live AI Analyst (Google Gemini)'}</span>
            <span className="text-[9px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 px-2.5 py-0.5 rounded-full font-mono font-black">
              {lang === 'ar' ? 'مطابق للمنصة 100% ⚡' : '100% Platform Parity ⚡'}
            </span>
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {lang === 'ar' ? 'تحليل ذكي تفاعلي متصل مباشرة بمحرك جيميناي وسجل البوتات ودفتر الحسابات' : 'Interactive AI advisor fully synced with Gemini, active bots and trade telemetry'}
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setAutoControlEnabled((v) => !v)}
            className={`px-3 py-1.5 rounded-xl border text-[10px] font-bold transition cursor-pointer flex items-center gap-1.5 ${
              autoControlEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title={
              lang === 'ar'
                ? 'صلاحية المستشار: تنفيذ أوامر الإعدادات وفتح الصفحات تلقائياً (الصفقات المالية تطلب تأكيداً بضغطة واحدة دائماً)'
                : 'Advisor Permissions: run settings & navigation commands directly (real trades always ask 1-tap confirmation)'
            }
          >
            <Zap className="w-3.5 h-3.5" />
            <span>
              {autoControlEnabled
                ? (lang === 'ar' ? 'صلاحية التحكم: مفعّلة ✓' : 'Direct Control: ON')
                : (lang === 'ar' ? 'صلاحية التحكم: مقترحات فقط' : 'Control: Confirm All')}
            </span>
          </button>
          <div className="w-10 h-10 rounded-xl bg-indigo-950/60 border border-indigo-500/30 flex items-center justify-center shadow-lg shadow-indigo-600/10">
            <Sparkles className="w-5 h-5 text-indigo-400" />
          </div>
        </div>
      </div>

      {/* Sub-view tab switcher: Chat Advisor vs AI Chart Vision */}
      <div className="flex items-center gap-2 mb-5 border-b border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setSubView('chat')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            subView === 'chat'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'bg-slate-950/60 border border-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          <Cpu className="w-4 h-4" />
          <span>{lang === 'ar' ? 'مستشار الدردشة الذكي (Chat)' : 'Live AI Chat Advisor'}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('vision')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            subView === 'vision'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'bg-slate-950/60 border border-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          <Sparkles className="w-4 h-4 text-yellow-300" />
          <span>{lang === 'ar' ? 'تحليل الشارتات بالصور (AI Chart Vision)' : 'AI Chart Vision & Candles'}</span>
        </button>
      </div>

      {subView === 'vision' ? (
        <AIChartAnalyzer lang={lang} />
      ) : (
        <>

      {/* Mandatory Smart Advisor Pre-Trade Gate Audit Feed */}
      <div className="bg-slate-950/75 border border-indigo-900/40 rounded-2xl p-4 mb-5 space-y-3" id="smart-advisor-trade-gate-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4.5 h-4.5 text-emerald-400" />
            <div>
              <h4 className="text-xs font-bold text-slate-100">
                {lang === 'ar'
                  ? 'بوابة فحص الصفقات الإلزامية قبل الفتح (Smart Advisor Gate)'
                  : 'Mandatory Pre-Trade Smart Advisor Gate'}
              </h4>
              <p className="text-[10px] text-slate-400">
                {lang === 'ar'
                  ? 'كل صفقة (آلية أو يدوية) تمر على المستشار الذكي لتحليل الاتجاه والمخاطر ومنع الصفقات الخاسرة قبل تنفيذها.'
                  : 'Every entry (bot or manual) is audited for trend, BTC regime, exhaustion & R:R before opening.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono px-2.5 py-0.5 rounded bg-emerald-950/60 text-emerald-400 border border-emerald-900/50 font-bold">
              {lang === 'ar' ? `مقبول: ${tradeReviews.filter((r) => r.approved).length}` : `Accepted: ${tradeReviews.filter((r) => r.approved).length}`}
            </span>
            <span className="text-[10px] font-mono px-2.5 py-0.5 rounded bg-rose-950/60 text-rose-400 border border-rose-900/50 font-bold">
              {lang === 'ar' ? `مرفوض: ${tradeReviews.filter((r) => !r.approved).length}` : `Rejected: ${tradeReviews.filter((r) => !r.approved).length}`}
            </span>
            <button
              type="button"
              onClick={() => fetchTradeReviews(true)}
              disabled={reviewsLoading}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 transition cursor-pointer disabled:opacity-50"
              title={lang === 'ar' ? 'تحديث سجل الفحص' : 'Refresh gate audit'}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reviewsLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {tradeReviews.length === 0 ? (
          <div className="text-[11px] text-slate-400 py-3 px-3 rounded-xl bg-slate-900/40 border border-slate-800/60 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-indigo-400 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'البوابة نشطة ومفعلة الآن — سيظهر هنا سجل كل صفقة يتم فحصها (مقبول أو مرفوض) تلقائياً قبل فتحها.'
                : 'Pre-trade gate is active — every evaluated trade setup (accepted or rejected) will appear here in real time.'}
            </span>
          </div>
        ) : (
          <div className="space-y-2 max-h-[190px] overflow-y-auto pr-1">
            {tradeReviews.slice(0, 12).map((rev) => (
              <div
                key={rev.id}
                className={`p-2.5 rounded-xl border text-[11px] flex flex-col gap-1 ${
                  rev.approved
                    ? 'bg-emerald-950/15 border-emerald-900/40'
                    : 'bg-rose-950/20 border-rose-900/50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {rev.approved ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <span className="font-mono font-bold text-slate-100">{rev.symbol}</span>
                    <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      rev.side === 'BUY' ? 'bg-emerald-900/50 text-emerald-300' : 'bg-rose-900/50 text-rose-300'
                    }`}>
                      {rev.side} • {rev.marketType}
                    </span>
                    <span className="text-[9px] font-mono text-slate-400 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800">
                      {rev.source}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[9.5px]">
                    <span className={rev.approved ? 'text-emerald-400 font-bold bg-emerald-950/50 px-2 py-0.5 rounded border border-emerald-900/50' : 'text-rose-400 font-bold bg-rose-950/50 px-2 py-0.5 rounded border border-rose-900/50'}>
                      {rev.approved ? (lang === 'ar' ? '✅ مقبول' : '✅ ACCEPTED') : (lang === 'ar' ? '❌ مرفوض' : '❌ REJECTED')}
                    </span>
                    <span className="text-slate-400">
                      {lang === 'ar' ? `ثقة ${rev.confidence}%` : `${rev.confidence}% conf`}
                    </span>
                    <span className="text-slate-500">
                      RSI {rev.rsi15m.toFixed(0)} | BTC {rev.btcTrend}
                    </span>
                    <span className="text-slate-500">
                      {new Date(rev.timestamp).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
                <p className="text-[10.5px] text-slate-300 leading-relaxed">
                  {lang === 'ar' ? rev.reasonAr : rev.reasonEn}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 24h Bots Performance Auditor & Volatility Ranker Section */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        
        {/* Card 1: 24h Bot Performance Auditor */}
        <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4.5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-850/50 pb-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4.5 h-4.5 text-emerald-400" />
              <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                {lang === 'ar' ? 'تقرير أداء البوتات (آخر 24 ساعة)' : '24h Trading Bots Audit Report'}
              </h4>
            </div>
            <span className={`text-[9px] px-2 py-0.5 rounded-full font-mono font-bold ${
              isUsingRealBots ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-900/40' : 'bg-indigo-950/60 text-indigo-300 border border-indigo-900/40'
            }`}>
              {isUsingRealBots 
                ? (lang === 'ar' ? '🟢 خيارات حية مفعلة' : '🟢 Live Account Active') 
                : (lang === 'ar' ? '🤖 محاكاة معيارية' : '🤖 Benchmark Simulated')
              }
            </span>
          </div>

          {/* Core Analytics Cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-slate-900/50 border border-slate-850 p-2.5 rounded-xl text-center">
              <span className="text-[9px] text-slate-500 block">
                {lang === 'ar' ? 'إجمالي الأرباح 24س' : '24h Total Profit'}
              </span>
              <span className="text-xs font-mono font-black text-emerald-400 block mt-0.5">
                +{reportedBots.reduce((acc, bot) => acc + (bot.accumulatedProfit || 0), 0).toFixed(2)} USDT
              </span>
            </div>
            
            <div className="bg-slate-900/50 border border-slate-850 p-2.5 rounded-xl text-center">
              <span className="text-[9px] text-slate-500 block">
                {lang === 'ar' ? 'صفقات رابحة 24س' : 'Arbitrage Hits'}
              </span>
              <span className="text-xs font-mono font-black text-indigo-300 block mt-0.5">
                {reportedBots.reduce((acc, bot) => acc + (bot.arbitrageCount || 0), 0)} ✨
              </span>
            </div>

            <div className="bg-slate-900/50 border border-slate-850 p-2.5 rounded-xl text-center">
              <span className="text-[9px] text-slate-500 block">
                {lang === 'ar' ? 'البوتات النشطة' : 'Active Bots'}
              </span>
              <span className="text-xs font-mono font-black text-slate-200 block mt-0.5">
                {reportedBots.length} {lang === 'ar' ? 'روبوت' : 'Bots'}
              </span>
            </div>
          </div>

          {/* Quick list of Bots */}
          <div className="space-y-1.5 max-h-[90px] overflow-y-auto pr-1">
            {reportedBots.map((bot, idx) => (
              <div key={idx} className="flex justify-between items-center text-[10px] bg-slate-900/30 hover:bg-slate-900/50 p-2 rounded-lg border border-slate-850/50">
                <div className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-bold text-slate-300">{bot.symbol}</span>
                  <span className="text-slate-500 font-mono">[{bot.type}]</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500 text-[9px]">{bot.arbitrageCount || 0} {lang === 'ar' ? 'صفقة' : 'hits'}</span>
                  <span className="text-emerald-400 font-bold font-mono">+{bot.accumulatedProfit?.toFixed(2)} USDT</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Card 2: Volatility Screener & Coin Inspector */}
        <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4.5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-850/50 pb-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4.5 h-4.5 text-indigo-400" />
              <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                {lang === 'ar' ? 'رادار فحص التقلب السعري (Volatility)' : 'Market Volatility Scanner & Screener'}
              </h4>
            </div>

            <select
              value={inspectedPair.symbol}
              onMouseDown={() => setIsVolDropdownOpen(true)}
              onFocus={() => setIsVolDropdownOpen(true)}
              onBlur={() => setIsVolDropdownOpen(false)}
              onChange={(e) => {
                setSelectedSymbol(e.target.value);
                setIsVolDropdownOpen(false);
              }}
              aria-label={lang === 'ar' ? 'اختر العملة للفحص' : 'Select coin to inspect'}
              className="bg-slate-900 border border-indigo-500/40 hover:border-indigo-400 text-indigo-200 text-[11px] font-mono font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:border-indigo-400 cursor-pointer"
              dir="ltr"
            >
              {sortedPairsByVol.map((p, idx) => (
                <option key={p.symbol} value={p.symbol} className="bg-slate-900 text-slate-100">
                  {`#${idx + 1} ${p.symbol} (${isVolDropdownOpen ? '•' : `${p.volatility}%`})`}
                </option>
              ))}
            </select>
          </div>

          {/* Volatility Leaderboard Grid */}
          <div className="grid grid-cols-2 gap-3.5">
            {/* Inspected Coin Badge Focus */}
            <div className="bg-indigo-950/20 border border-indigo-900/40 p-3 rounded-xl flex flex-col justify-between">
              <div>
                <span className="text-[8.5px] uppercase font-black text-indigo-400 tracking-wider block">
                  {inspectedPair.symbol === bestPair.symbol
                    ? (lang === 'ar' ? '⭐ الأعلى تقلبًا واسترداداً' : '⭐ Top Volatility Target')
                    : (lang === 'ar' ? '🔍 العملة المختارة للفحص' : '🔍 Selected Coin to Inspect')}
                </span>
                <span className="text-base font-black text-indigo-200 font-mono block mt-1">
                  {inspectedPair.symbol}
                </span>
                <span className="text-[10px] font-mono font-bold text-emerald-400 block mt-0.5">
                  {lang === 'ar' ? `التقلب: ${inspectedPair.volatility}%` : `Vol: ${inspectedPair.volatility}%`}
                  {inspectedPair.currentPrice > 0 ? ` • $${inspectedPair.currentPrice.toLocaleString()}` : ''}
                </span>
              </div>
              <div className="mt-2.5">
                <span className="text-[9px] text-slate-400 font-semibold block">
                  {lang === 'ar' ? `الحد الأقصى 24س: $${inspectedPair.high24h.toLocaleString()}` : `24h High: $${inspectedPair.high24h.toLocaleString()}`}
                </span>
                <span className="text-[9px] text-slate-400 font-semibold block">
                  {lang === 'ar' ? `الحد الأدنى 24س: $${inspectedPair.low24h.toLocaleString()}` : `24h Low: $${inspectedPair.low24h.toLocaleString()}`}
                </span>
              </div>
            </div>

            {/* Interactive List of Coins to Click & Inspect */}
            <div className="flex flex-col justify-between space-y-1.5">
              <span className="text-[9px] text-slate-500 font-black block uppercase">
                {lang === 'ar' ? 'اختر عملة أو اضغط للفحص (24س):' : 'Click any coin to inspect (24h):'}
              </span>
              <div className="space-y-1 max-h-[100px] overflow-y-auto pr-1">
                {sortedPairsByVol.map((p, index) => {
                  const isSelected = p.symbol === inspectedPair.symbol;
                  return (
                    <button
                      type="button"
                      key={p.symbol}
                      onClick={() => setSelectedSymbol(p.symbol)}
                      className={`w-full flex justify-between items-center text-[10px] p-1.5 rounded border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-950/60 border-indigo-500 text-white'
                          : 'bg-slate-900/50 hover:bg-slate-900 border-slate-850 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <span className="font-mono flex items-center gap-1">
                        <span className="text-slate-500 text-[9px]">#{index + 1}</span>
                        <span className={isSelected ? 'font-black text-indigo-200' : ''}>{p.symbol}</span>
                      </span>
                      <span className="font-mono text-emerald-400 font-bold bg-emerald-950/20 px-1 py-0.2 rounded text-[9.5px]">
                        {p.volatility}% {index === 0 && '🔥'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Call to action button to generate customized report */}
          <button
            type="button"
            onClick={() => {
              const reportPrompt = lang === 'ar'
                ? `أعطني توقعاً صريحاً ومباشراً لاتجاه السعر (صعودي 📈 أم هبوطي 📉) مع فحص صارم ضد الارتدادات الكاذبة لزوج ${inspectedPair.symbol} (السعر: $${inspectedPair.currentPrice.toLocaleString()}) على مدى (${activeHorizonProfile.labelAr} — ${activeHorizonProfile.timeframes.scannerLabel}): 1) التوقع الصريح لاتجاه السعر (صعودي أو هبوطي مع نسبة الثقة والهدف)، 2) ملخص سريع للسعر واتجاه البيتكوين، 3) هل يوجد ارتداد حقيقي قوي ومؤكد؟ وحدد نوعه بدقة، 4) ماذا أفعل الآن؟ (نصيحة عملية واضحة)، 5) نطاق الدخول والأهداف TP1/TP2/TP3 ووقف الخسارة SL.`
                : `Give an EXPLICIT, DIRECT price direction forecast (BULLISH 📈 or BEARISH 📉) plus a strict anti-fakeout check for ${inspectedPair.symbol} (Price: $${inspectedPair.currentPrice.toLocaleString()}) on (${activeHorizonProfile.labelEn} — ${activeHorizonProfile.timeframes.scannerLabel}): 1) explicit price direction forecast (Bullish or Bearish with confidence % & target), 2) brief snapshot & BTC trend, 3) is there a strong confirmed rebound?, 4) exact actionable advice on what to do now, 5) entry zone, TP1/TP2/TP3, and SL.`;
              handleSubmitMessage(reportPrompt);
            }}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40 shadow-md shadow-indigo-900/20"
          >
            <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
            <span>
              {lang === 'ar'
                ? `تقرير ${activeHorizonProfile.labelAr} الذكي لـ ${inspectedPair.symbol} ⚡`
                : `${activeHorizonProfile.labelEn} AI Report for ${inspectedPair.symbol} ⚡`}
            </span>
          </button>
        </div>

      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 items-stretch">
        
        {/* Left Side: Preset suggestions */}
        <div className="lg:col-span-4 space-y-3.5 flex flex-col justify-between bg-slate-950/40 p-4 rounded-xl border border-slate-850">
          <div>
            <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-2">
              {lang === 'ar' ? 'استفسارات شائعة موصى بها' : 'Suggested Inquiries'}
            </span>
            <div className="space-y-2">
              {suggestions.map((sug, i) => (
                <button
                  key={i}
                  onClick={() => handleSubmitMessage(sug.prompt)}
                  disabled={loading}
                  className="w-full text-right p-3 rounded-lg border border-slate-800 hover:border-indigo-800 bg-slate-950/60 hover:bg-slate-900/60 text-xs text-slate-300 transition duration-150 block leading-normal disabled:opacity-40"
                >
                  <div className="flex gap-2 items-start text-xs">
                    <MessageSquare className="w-4 h-4 shrink-0 text-indigo-400 mt-0.5" />
                    <span>{lang === 'ar' ? sug.label_ar : sug.label_en}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {(() => {
            void savedTargetsVersion;
            const currentPlan = inspectedPair?.symbol ? getAdvisorTarget(inspectedPair.symbol) : null;
            if (!currentPlan) return null;
            return (
              <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-lg p-3 space-y-2 text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {lang === 'ar'
                      ? `أهداف المستشار المفعّلة (${currentPlan.symbol})`
                      : `Synced Advisor Targets (${currentPlan.symbol})`}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAdvisorTarget(currentPlan.symbol)}
                    className="text-[9px] text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    {lang === 'ar' ? 'مسح' : 'Clear'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                  <div className="bg-slate-950/60 rounded p-1.5 border border-slate-800/60">
                    <span className="text-slate-500 block text-[9px]">{lang === 'ar' ? 'الاتجاه' : 'Direction'}</span>
                    <span className={currentPlan.side === 'BUY' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                      {currentPlan.side === 'BUY' ? 'LONG / BUY' : 'SHORT / SELL'}
                    </span>
                  </div>
                  <div className="bg-slate-950/60 rounded p-1.5 border border-slate-800/60">
                    <span className="text-slate-500 block text-[9px]">{lang === 'ar' ? 'وقف الخسارة (SL)' : 'Stop Loss'}</span>
                    <span className="text-rose-400 font-bold">${formatAdvisorPrice(currentPlan.stopLoss, currentPlan.entryMid)}</span>
                  </div>
                  <div className="bg-slate-950/60 rounded p-1.5 border border-slate-800/60 col-span-2 flex flex-wrap items-center justify-between gap-1">
                    <span className="text-emerald-400">TP1: ${formatAdvisorPrice(currentPlan.tp1, currentPlan.entryMid)}</span>
                    <span className="text-emerald-300">TP2: ${formatAdvisorPrice(currentPlan.tp2, currentPlan.entryMid)}</span>
                    <span className="text-teal-300">TP3: ${formatAdvisorPrice(currentPlan.tp3, currentPlan.entryMid)}</span>
                  </div>
                </div>
                <span className="block text-[9px] text-emerald-300/80">
                  {lang === 'ar'
                    ? '✓ مرتبط تلقائياً بتداول البوتات والتداول الفوري (Spot).'
                    : '✓ Automatically synced to Bot & Spot trading.'}
                </span>
              </div>
            );
          })()}

          <div className="border-t border-slate-850 pt-3 text-[10px] text-slate-500 leading-normal bg-slate-950/40 p-2.5 rounded-lg border border-slate-850">
            <div className="flex items-start gap-1.5 ">
              <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
              <p>
                {lang === 'ar' ? (
                  'المستشار متصل مباشرة بمحرك Google Gemini مع تزويده ببيانات السوق اللحظية وحالة البوتات وسياق المحادثة الكامل.'
                ) : (
                  'Advisor is connected directly to Google Gemini with live market telemetry, active bot status, and multi-turn conversation memory.'
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Right Side: Chat terminal loop */}
        <div className="lg:col-span-8 flex flex-col justify-between bg-slate-950 rounded-xl p-4 border border-slate-850 min-h-[380px]">
          
          {/* Scrollable messages box */}
          <div
            ref={messagesContainerRef}
            className="space-y-4 overflow-y-auto max-h-[350px] pr-1 flex-1 mb-4 flex flex-col gap-2"
            id="chat-messages-container"
          >
            {messages.map((msg) => {
              const isUser = msg.sender === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 max-w-[85%] ${
                    isUser ? (lang === 'ar' ? 'self-start' : 'self-end flex-row-reverse') : (lang === 'ar' ? 'self-end flex-row-reverse' : 'self-start')
                  }`}
                  style={{ contentVisibility: 'auto' }}
                >
                  {/* Chat Icon */}
                  <div className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[10px] font-bold ${
                    isUser ? 'bg-slate-800 text-slate-300' : 'bg-indigo-950 border border-indigo-800 text-indigo-400'
                  }`}>
                    {isUser ? 'U' : 'AI'}
                  </div>

                  <div className={`p-4 rounded-2xl text-xs space-y-1.5 leading-relaxed shadow-sm ${
                    isUser 
                      ? 'bg-slate-800 text-slate-200 rounded-tr-none' 
                      : 'bg-slate-900 border border-slate-850/80 text-slate-300 rounded-tl-none'
                  }`}>
                    
                    {/* Render exact markdown format */}
                    {isUser ? (
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    ) : (
                      <div className="markdown-body prose prose-invert max-w-none text-xs text-slate-100 space-y-2 leading-relaxed">
                        <ReactMarkdown>{msg.text}</ReactMarkdown>
                      </div>
                    )}

                    {/* Interactive Advisor Action Cards */}
                    {Array.isArray(msg.actions) && msg.actions.length > 0 && (
                      <div className="mt-2.5 space-y-1.5 border-t border-slate-800/70 pt-2.5">
                        {msg.actions.map((act) => {
                          const st = msg.actionStatuses?.[act.id] || { state: 'pending' as const };
                          const isHighRisk = act.type === 'OPEN_TRADE' || (act.type === 'SET_LIVE_MODE' && act.enabled);
                          return (
                            <div
                              key={act.id}
                              className={`rounded-xl border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                                st.state === 'done'
                                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                                  : st.state === 'error'
                                    ? 'bg-rose-950/30 border-rose-500/35 text-rose-200'
                                    : st.state === 'cancelled'
                                      ? 'bg-slate-900/50 border-slate-800 text-slate-500'
                                      : isHighRisk
                                        ? 'bg-amber-950/25 border-amber-500/40 text-amber-200'
                                        : 'bg-indigo-950/30 border-indigo-500/35 text-indigo-200'
                              }`}
                            >
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="font-bold flex items-center gap-1.5">
                                  {st.state === 'done' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  ) : st.state === 'error' ? (
                                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                  ) : st.state === 'running' ? (
                                    <RefreshCw className="w-3.5 h-3.5 text-indigo-300 animate-spin shrink-0" />
                                  ) : (
                                    <Zap className={`w-3.5 h-3.5 shrink-0 ${isHighRisk ? 'text-amber-400' : 'text-indigo-400'}`} />
                                  )}
                                  <span className="truncate">{lang === 'ar' ? act.labelAr : act.labelEn}</span>
                                </span>
                                {(st.messageAr || st.messageEn) && (
                                  <span className="text-[10px] opacity-85">
                                    {lang === 'ar' ? st.messageAr : st.messageEn}
                                  </span>
                                )}
                              </div>
                              {st.state === 'pending' && onExecuteAction && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => executeAdvisorAction(msg.id, act)}
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                                      isHighRisk
                                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                                    }`}
                                  >
                                    {lang === 'ar' ? (isHighRisk ? 'تأكيد التنفيذ' : 'تنفيذ الآن') : (isHighRisk ? 'Confirm' : 'Run')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => cancelAdvisorAction(msg.id, act.id)}
                                    className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                                  >
                                    {lang === 'ar' ? 'إلغاء' : 'Cancel'}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-800/60 mt-2 gap-3">
                      <span className="block text-[9px] text-slate-500 font-mono">
                        {new Date(msg.timestamp).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.text)}
                        className="flex items-center gap-1 text-[10px] text-indigo-400 hover:text-indigo-300 bg-indigo-950/40 hover:bg-indigo-950 px-2.5 py-1 rounded border border-indigo-900/40 transition cursor-pointer"
                        title={lang === 'ar' ? 'نسخ النص' : 'Copy text'}
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span className="text-emerald-400 font-bold">{lang === 'ar' ? 'تم النسخ' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'نسخ' : 'Copy'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Simulated server thinking states */}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-indigo-400 animate-pulse bg-indigo-950/20 p-3 rounded-lg border border-indigo-900/30 self-start">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>{d.aiThinking}</span>
              </div>
            )}
          </div>

          {/* Quick Command Chips & Form write input */}
          <div className="border-t border-slate-850 pt-2.5 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {(lang === 'ar'
                ? [
                    'ابحث عن أفضل 5 عملات بتوقع صعودي أو هبوطي',
                    'توقع اتجاه هذه العملة (صعودي / هبوطي)',
                    'شغّل رادار الارتداد',
                    'افتح العقود الآجلة',
                    'اضبط الرافعة على 8x',
                    'خلّي نسبة الارتداد 80%',
                  ]
                : [
                    'Find top 5 bullish & bearish forecasts',
                    'Forecast this coin direction (Bullish / Bearish)',
                    'Enable Rebound Radar',
                    'Open Futures page',
                    'Set leverage to 8x',
                    'Set min rebound 80%',
                  ]
              ).map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmitMessage(cmd)}
                  className="text-[10px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-indigo-950/70 border border-slate-800 hover:border-indigo-500/40 text-slate-300 hover:text-indigo-200 transition cursor-pointer disabled:opacity-40"
                >
                  ⚡ {cmd}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmitMessage();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder={d.aiPromptPlaceholder}
                disabled={loading}
                className="flex-1 bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-100 placeholder-slate-500 text-xs px-4 py-3 rounded-xl focus:outline-none focus:border-indigo-500 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={loading || !promptInput.trim()}
                className="px-4 py-3 bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-600 text-white rounded-xl transition flex items-center justify-center shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>

        </div>

      </div>
      </>
      )}

    </div>
  );
}

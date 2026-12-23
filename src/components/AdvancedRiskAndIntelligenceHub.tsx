import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  ShieldAlert,
  ShieldCheck,
  Activity,
  Zap,
  RotateCcw,
  Sliders,
  Server,
  Globe,
  Wifi,
  WifiOff,
  Newspaper,
  Layers,
  TrendingUp,
  Percent,
  CheckCircle2,
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Lock,
  Plus,
  Trash2,
  Key,
} from 'lucide-react';
import {
  ProtectionSettings,
} from '../utils/protectionGuard';
import {
  EconomicNewsEvent,
  NewsBlackoutStatus,
  generateCuratedNewsCalendar,
  evaluateNewsBlackout,
  loadNewsFilterSettings,
  saveNewsFilterSettings,
} from '../utils/economicNewsFilter';
import {
  probeGatewayLatency,
  classifyConnectionQuality,
  TechnicalHealthStatus,
} from '../utils/technicalCircuitBreaker';
import {
  SupportedExchange,
  ExchangeAccountProfile,
  EXCHANGES_REGISTRY,
  loadMultiExchangeConfig,
  saveMultiExchangeConfig,
} from '../utils/multiExchangeManager';
import {
  FuturesPosition,
  MarketPair,
} from '../types';
import {
  generateCompoundGrowthProjection,
} from '../utils/profitCompounding';
import {
  calculateDynamicPositionSize,
} from '../utils/dynamicSizing';

interface AdvancedRiskAndIntelligenceHubProps {
  lang: 'ar' | 'en';
  protection: ProtectionSettings;
  onUpdateProtection: (patch: Partial<ProtectionSettings>) => void;
  futuresPositions: FuturesPosition[];
  pairs: MarketPair[];
  totalEquityUsdt: number;
  onEmergencyPauseAll: () => void;
  onResetCircuitBreaker: () => void;
  onOpenSecurityTab?: () => void;
}

const COMPOUND_INIT_DIM = { width: 520, height: 200 };
const COMPOUND_MARGIN = { top: 8, right: 12, left: -12, bottom: 0 };
const COMPOUND_AXIS_TICK = { fill: '#64748b', fontSize: 10 };
const COMPOUND_TOOLTIP_STYLE = {
  backgroundColor: '#020617',
  borderColor: '#1e293b',
  borderRadius: '10px',
  fontSize: '12px',
};

export default function AdvancedRiskAndIntelligenceHub({
  lang,
  protection,
  onUpdateProtection,
  futuresPositions,
  pairs,
  totalEquityUsdt,
  onEmergencyPauseAll,
  onResetCircuitBreaker,
  onOpenSecurityTab,
}: AdvancedRiskAndIntelligenceHubProps) {
  const isAr = lang === 'ar';
  const formatCompoundTooltip = useCallback(
    (v: any, name: any) => [
      `$${Number(v).toLocaleString()}`,
      name === 'compoundCapital' ? (isAr ? 'رأس المال المركب' : 'Compounded') : (isAr ? 'رأس المال البسيط' : 'Linear'),
    ],
    [isAr],
  );

  // Sub-tabs: risk-protection vs intelligence-growth
  const [activeTab, setActiveTab] = useState<'risk' | 'growth'>('risk');

  // 1. Economic News Filter State
  const [curatedNews] = useState<EconomicNewsEvent[]>(() => generateCuratedNewsCalendar());
  const newsStatus: NewsBlackoutStatus = useMemo(() => {
    return evaluateNewsBlackout(
      {
        enabled: protection.newsFilterEnabled,
        preLockoutMinutes: protection.newsPreLockoutMin,
        postCooldownMinutes: protection.newsPostCooldownMin,
        filterCriticalOnly: false,
        autoResumeAfterCooldown: true,
        customEvents: [],
      },
      curatedNews,
    );
  }, [protection.newsFilterEnabled, protection.newsPreLockoutMin, protection.newsPostCooldownMin, curatedNews]);

  // 2. Technical Circuit Breaker State & Live Ping
  const [techStatus, setTechStatus] = useState<TechnicalHealthStatus>({
    isTripped: false,
    latencyMs: 120,
    averageLatencyMs: 125,
    consecutiveErrors: 0,
    consecutiveSuccesses: 5,
    lastCheckedAt: Date.now(),
    trippedAt: 0,
    tripReasonAr: '',
    tripReasonEn: '',
    isOnline: true,
    quality: 'EXCELLENT',
  });
  const [pinging, setPinging] = useState<boolean>(false);

  const handleTestPing = async () => {
    setPinging(true);
    const probe = await probeGatewayLatency();
    const quality = classifyConnectionQuality(probe.latencyMs, probe.ok, probe.ok ? 0 : 1);
    setTechStatus((prev) => ({
      ...prev,
      latencyMs: probe.latencyMs,
      averageLatencyMs: Math.round((prev.averageLatencyMs + probe.latencyMs) / 2),
      consecutiveErrors: probe.ok ? 0 : prev.consecutiveErrors + 1,
      consecutiveSuccesses: probe.ok ? prev.consecutiveSuccesses + 1 : 0,
      lastCheckedAt: Date.now(),
      quality,
    }));
    setPinging(false);
  };

  // 3. Multi-Exchange State
  const [multiConfig, setMultiConfig] = useState(() => loadMultiExchangeConfig());
  const [editingExchange, setEditingExchange] = useState<SupportedExchange | null>(null);
  const [tempApiKey, setTempApiKey] = useState('');
  const [tempApiSecret, setTempApiSecret] = useState('');
  const [tempPassphrase, setTempPassphrase] = useState('');

  const handleSelectActiveExchange = (ex: SupportedExchange) => {
    const updated = saveMultiExchangeConfig({ activeExchange: ex });
    setMultiConfig(updated);
  };

  const handleSaveExchangeAccount = (ex: SupportedExchange) => {
    const updatedAccounts = multiConfig.accounts.map((acc) => {
      if (acc.exchange === ex) {
        return {
          ...acc,
          apiKey: tempApiKey.trim() || acc.apiKey,
          apiSecret: tempApiSecret.trim() || acc.apiSecret,
          passphrase: tempPassphrase.trim() || acc.passphrase,
          isConnected: Boolean(tempApiKey.trim() || acc.apiKey),
          lastTested: Date.now(),
        };
      }
      return acc;
    });
    const updated = saveMultiExchangeConfig({ accounts: updatedAccounts });
    setMultiConfig(updated);
    setEditingExchange(null);
    setTempApiKey('');
    setTempApiSecret('');
    setTempPassphrase('');
  };

  // 4. Auto-Hedging Evaluation
  const hedgeablePositions = useMemo(() => {
    return (futuresPositions || []).filter((p) => {
      const roe = Number(p.unrealizedPnlPercent || 0);
      return roe <= protection.autoHedgeTriggerLossPct;
    });
  }, [futuresPositions, protection.autoHedgeTriggerLossPct]);

  // 5. Compounding Growth Projection Curve
  const compoundProjection = useMemo(() => {
    return generateCompoundGrowthProjection(
      Math.max(500, totalEquityUsdt),
      0.85,
      protection.compoundingRatePct,
      60,
    );
  }, [totalEquityUsdt, protection.compoundingRatePct]);

  // 6. Dynamic Sizing Simulator
  const [simSymbol, setSimSymbol] = useState<string>('BTC/USDT');
  const [simBaseAmount, setSimBaseAmount] = useState<number>(0.1);
  const simPair = useMemo(() => pairs.find((p) => p.symbol === simSymbol) || pairs[0], [pairs, simSymbol]);
  const simSizing = useMemo(() => {
    return calculateDynamicPositionSize(
      simBaseAmount,
      simPair,
      {
        enabled: protection.dynamicSizingEnabled,
        minScaleFactor: protection.dynamicMinScale,
        maxScaleFactor: protection.dynamicMaxScale,
        baselineVolatilityPct: 4.5,
        highVolatilityThresholdPct: 8.5,
        useAtrAdjustment: true,
      },
    );
  }, [simBaseAmount, simPair, protection.dynamicSizingEnabled, protection.dynamicMinScale, protection.dynamicMaxScale]);

  return (
    <div
      className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 space-y-6 shadow-2xl backdrop-blur-xl"
      dir={isAr ? 'rtl' : 'ltr'}
      id="advanced-risk-intelligence-hub"
    >
      {/* Top Header & Tab Switcher */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-indigo-500 to-sky-400 text-white shadow-lg shadow-indigo-500/20">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <span>{isAr ? 'منظومة إدارة المخاطر المتقدمة وذكاء النمو' : 'Advanced Risk & Intelligence Hub'}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 font-mono">
                  v2.0 Pro
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isAr
                  ? 'تصفية الأخبار الاقتصادية · الحماية الفنية · تعدد المنصات · التحوط التلقائي · إعادة الاستثمار التراكمي · الحجم الديناميكي'
                  : 'News Filter · Tech Circuit Breaker · Multi-Exchange · Auto-Hedging · Compounding · Dynamic Sizing'}
              </p>
            </div>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-950 border border-slate-800 self-stretch sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('risk')}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center gap-2 ${
              activeTab === 'risk'
                ? 'bg-gradient-to-r from-rose-600 to-amber-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            <span>{isAr ? 'إدارة المخاطر والحماية' : 'Risk & Protection'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('growth')}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center gap-2 ${
              activeTab === 'growth'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>{isAr ? 'ذكاء التداول والنمو' : 'Intelligence & Growth'}</span>
          </button>
        </div>
      </div>

      {/* Active News Blackout Urgent Notification Banner */}
      {newsStatus.inBlackout && (
        <div className="rounded-2xl border border-amber-500/60 bg-amber-950/40 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 shrink-0">
              <Newspaper className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-amber-300">
                {isAr ? 'حظر التداول التلقائي بسبب خبر اقتصادي وشيك / قيد الصدور' : 'Economic News Blackout Active'}
              </h3>
              <p className="text-xs text-amber-200/80 mt-0.5">
                {isAr ? newsStatus.reasonAr : newsStatus.reasonEn}
              </p>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-mono font-bold shrink-0">
            {newsStatus.minutesRemaining}m {isAr ? 'متبقية' : 'remaining'}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: إدارة المخاطر والحماية (Risk & Protection) */}
      {/* ===================================================================== */}
      {activeTab === 'risk' && (
        <div className="space-y-6">
          {/* Row 1: Economic News Filter & Technical Circuit Breaker */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 1. Economic News Filter Panel */}
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400">
                      <Newspaper className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {isAr ? 'تصفية الأخبار الاقتصادية القوية' : 'Economic News Filter'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {isAr
                          ? 'إيقاف التداول التلقائي تلقائياً قبل وبعد الأخبار عالية التأثير'
                          : 'Auto-pause automated bots before & after major market-moving news'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateProtection({ newsFilterEnabled: !protection.newsFilterEnabled })}
                    className={`px-3 py-1 rounded-xl text-xs font-black cursor-pointer transition ${
                      protection.newsFilterEnabled
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {protection.newsFilterEnabled ? (isAr ? 'مفعّل' : 'ENABLED') : (isAr ? 'معطّل' : 'DISABLED')}
                  </button>
                </div>

                {/* Pre / Post Lockout Windows */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'الإيقاف قبل الخبر' : 'Pre-News Lockout'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-white">
                        {protection.newsPreLockoutMin} {isAr ? 'دقيقة' : 'min'}
                      </span>
                      <input
                        type="range"
                        min={5}
                        max={120}
                        step={5}
                        value={protection.newsPreLockoutMin}
                        onChange={(e) => onUpdateProtection({ newsPreLockoutMin: Number(e.target.value) })}
                        className="w-24 accent-amber-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'التبريد بعد الخبر' : 'Post-News Cooldown'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-white">
                        {protection.newsPostCooldownMin} {isAr ? 'دقيقة' : 'min'}
                      </span>
                      <input
                        type="range"
                        min={5}
                        max={120}
                        step={5}
                        value={protection.newsPostCooldownMin}
                        onChange={(e) => onUpdateProtection({ newsPostCooldownMin: Number(e.target.value) })}
                        className="w-24 accent-amber-500 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                {/* Curated Upcoming Events Mini-Schedule */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400 font-bold">
                    <span>{isAr ? 'الأحداث الاقتصادية المرتقبة' : 'Upcoming High-Impact Events'}</span>
                    <span className="text-[10px] font-mono text-amber-400">
                      {newsStatus.nextUpcomingEvent
                        ? `${isAr ? 'الحدث القادم بعد' : 'Next in'}: ${Math.floor(newsStatus.minutesToNextEvent / 60)}h ${newsStatus.minutesToNextEvent % 60}m`
                        : '—'}
                    </span>
                  </div>

                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {curatedNews.map((ev) => {
                      const dt = new Date(ev.scheduledTime);
                      const isNear = ev.scheduledTime > Date.now() && ev.scheduledTime - Date.now() < 3600000 * 12;
                      return (
                        <div
                          key={ev.id}
                          className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                            isNear
                              ? 'bg-amber-950/20 border-amber-500/40 text-amber-200'
                              : 'bg-slate-900/60 border-slate-800/80 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                              {ev.impact}
                            </span>
                            <span className="font-bold truncate">{isAr ? ev.titleAr : ev.titleEn}</span>
                          </div>
                          <div className="text-right shrink-0 font-mono text-[11px] text-slate-400">
                            <span>{dt.toLocaleDateString(isAr ? 'ar-EG' : undefined, { month: 'short', day: 'numeric' })}</span>{' '}
                            <span className="text-white font-bold">{dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} UTC</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Technical Incident Circuit Breaker Panel */}
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400">
                      <Wifi className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {isAr ? 'الحماية من الأخطاء الفنية (Technical Circuit Breaker)' : 'Technical Circuit Breaker'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {isAr
                          ? 'إيقاف البوتات عند بطء الاستجابة أو انقطاع الاتصال لحماية رأس المال'
                          : 'Auto-pause bots during high latency, connection dropouts, or API failures'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateProtection({ techBreakerEnabled: !protection.techBreakerEnabled })}
                    className={`px-3 py-1 rounded-xl text-xs font-black cursor-pointer transition ${
                      protection.techBreakerEnabled
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {protection.techBreakerEnabled ? (isAr ? 'مفعّل' : 'ENABLED') : (isAr ? 'معطّل' : 'DISABLED')}
                  </button>
                </div>

                {/* Connection Health Gauge */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 block mb-0.5">{isAr ? 'زمن الاستجابة' : 'Latency'}</span>
                    <span className={`font-mono text-lg font-black ${
                      techStatus.latencyMs < 300 ? 'text-emerald-400' : techStatus.latencyMs < 800 ? 'text-amber-400' : 'text-rose-400'
                    }`}>
                      {techStatus.latencyMs}ms
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 block mb-0.5">{isAr ? 'حالة الاتصال' : 'Quality'}</span>
                    <span className={`font-mono text-xs font-black px-2 py-0.5 rounded-md inline-block mt-1 ${
                      techStatus.quality === 'EXCELLENT'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : techStatus.quality === 'GOOD'
                          ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                          : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    }`}>
                      {techStatus.quality}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 block mb-0.5">{isAr ? 'أخطاء متتالية' : 'Errors'}</span>
                    <span className="font-mono text-lg font-black text-slate-200">
                      {techStatus.consecutiveErrors} / {protection.techConsecutiveErrorThreshold}
                    </span>
                  </div>
                </div>

                {/* Sliders for threshold */}
                <div className="space-y-3 pt-1">
                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                      <span>{isAr ? 'الحد الأقصى لزمن الاستجابة المسموح به' : 'Max Allowed Latency'}</span>
                      <span className="font-mono text-white font-bold">{protection.techMaxLatencyMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={400}
                      max={3500}
                      step={100}
                      value={protection.techMaxLatencyMs}
                      onChange={(e) => onUpdateProtection({ techMaxLatencyMs: Number(e.target.value) })}
                      className="w-full accent-sky-500 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                      <span>{isAr ? 'عتبة الأخطاء المتتالية لإيقاف البوتات' : 'Consecutive Errors Threshold'}</span>
                      <span className="font-mono text-white font-bold">{protection.techConsecutiveErrorThreshold} {isAr ? 'محاولات' : 'errors'}</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={8}
                      step={1}
                      value={protection.techConsecutiveErrorThreshold}
                      onChange={(e) => onUpdateProtection({ techConsecutiveErrorThreshold: Number(e.target.value) })}
                      className="w-full accent-sky-500 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Bottom Test & Action buttons */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={pinging}
                  onClick={handleTestPing}
                  className="flex-1 py-2 px-3 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>{pinging ? (isAr ? 'جاري الفحص...' : 'Probing...') : (isAr ? 'فحص زمن الاستجابة الآن' : 'Test Ping Now')}</span>
                </button>

                <button
                  type="button"
                  onClick={onEmergencyPauseAll}
                  className="py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer transition"
                >
                  {isAr ? 'إيقاف طوارئ' : 'Pause All'}
                </button>
              </div>
            </div>
          </div>

          {/* Row 2: Multi-Exchange Hub (دعم تعدد المنصات) */}
          <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-400">
                  <ArrowRightLeft className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {isAr ? 'دعم تعدد المنصات (Multi-Exchange Hub)' : 'Multi-Exchange Hub'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {isAr
                      ? 'ربط وتوزيع الصفقات والبوتات عبر منصات بينانس، باي بيت، أو كيه إكس، كوكوين، جيت، وبيت جيت'
                      : 'Connect and route bots across Binance, Bybit, OKX, KuCoin, Gate.io, and Bitget'}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-3 py-1 rounded-xl">
                {isAr ? 'المنصة النشطة حالياً:' : 'Active Exchange:'} <b>{multiConfig.activeExchange}</b>
              </span>
            </div>

            {/* Exchange Cards Grid */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              {(Object.keys(EXCHANGES_REGISTRY) as SupportedExchange[]).map((exKey) => {
                const meta = EXCHANGES_REGISTRY[exKey];
                const acc = multiConfig.accounts.find((a) => a.exchange === exKey);
                const isActive = multiConfig.activeExchange === exKey;
                const isConn = acc?.isConnected;

                return (
                  <div
                    key={exKey}
                    onClick={() => handleSelectActiveExchange(exKey)}
                    className={`p-3.5 rounded-2xl border text-center transition cursor-pointer flex flex-col justify-between gap-2 relative ${
                      isActive
                        ? 'bg-indigo-950/40 border-indigo-500/70 shadow-lg shadow-indigo-500/10'
                        : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {isActive && (
                      <span className="absolute top-2 left-2 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                    <div>
                      <span className={`text-xs font-black block ${meta.color}`}>
                        {meta.name}
                      </span>
                      <span className="text-[10px] text-slate-400 block mt-0.5">
                        {meta.nameAr}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full inline-block ${
                        isConn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-500'
                      }`}>
                        {isConn ? (isAr ? 'متصل' : 'Connected') : (isAr ? 'جاهز للربط' : 'Ready')}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingExchange(exKey);
                        }}
                        className="text-[10px] text-slate-400 hover:text-white underline block mx-auto cursor-pointer"
                      >
                        {isAr ? 'تعديل المفاتيح' : 'Edit Keys'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Edit Exchange Keys Modal / Inline Form */}
            {editingExchange && (
              <div className="p-4 rounded-2xl bg-slate-900 border border-slate-700 space-y-3 animate-in fade-in">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-white flex items-center gap-2">
                    <Key className="w-3.5 h-3.5 text-indigo-400" />
                    <span>
                      {isAr ? `تحديث مفاتيح الـ API لمنصة ${editingExchange}` : `Configure ${editingExchange} API Keys`}
                    </span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingExchange(null)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    placeholder={isAr ? 'API Key (مفتاح الـ API)' : 'API Key'}
                    value={tempApiKey}
                    onChange={(e) => setTempApiKey(e.target.value)}
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    type="password"
                    placeholder={isAr ? 'API Secret (الرمز السري)' : 'API Secret'}
                    value={tempApiSecret}
                    onChange={(e) => setTempApiSecret(e.target.value)}
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none focus:border-indigo-500"
                  />
                  {EXCHANGES_REGISTRY[editingExchange].requiresPassphrase ? (
                    <input
                      type="password"
                      placeholder={isAr ? 'Passphrase (كلمة مرور الـ API)' : 'Passphrase'}
                      value={tempPassphrase}
                      onChange={(e) => setTempPassphrase(e.target.value)}
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none focus:border-indigo-500"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSaveExchangeAccount(editingExchange)}
                      className="py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black cursor-pointer transition"
                    >
                      {isAr ? 'حفظ وتفعيل المنصة' : 'Save & Enable'}
                    </button>
                  )}
                </div>

                {EXCHANGES_REGISTRY[editingExchange].requiresPassphrase && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleSaveExchangeAccount(editingExchange)}
                      className="py-2 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black cursor-pointer transition"
                    >
                      {isAr ? 'حفظ وتفعيل المنصة' : 'Save & Enable'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: ذكاء التداول والنمو (Intelligence & Growth) */}
      {/* ===================================================================== */}
      {activeTab === 'growth' && (
        <div className="space-y-6">
          {/* Row 1: Auto-Hedging & Dynamic Sizing */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 4. Auto-Hedging Engine Panel */}
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-rose-500/15 text-rose-400">
                      <Layers className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {isAr ? 'التحوط التلقائي (Auto-Hedging Engine)' : 'Auto-Hedging Engine'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {isAr
                          ? 'فتح مراكز معاكسة تلقائياً عند المخاطر المرتفعة لحماية رأس المال دون تصفية المراكز'
                          : 'Automatically opens inverse counter-positions to lock risk during sharp drawdowns'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateProtection({ autoHedgeEnabled: !protection.autoHedgeEnabled })}
                    className={`px-3 py-1 rounded-xl text-xs font-black cursor-pointer transition ${
                      protection.autoHedgeEnabled
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {protection.autoHedgeEnabled ? (isAr ? 'مفعّل' : 'ENABLED') : (isAr ? 'معطّل' : 'DISABLED')}
                  </button>
                </div>

                {/* Hedge Controls: Trigger Loss % & Hedge Ratio % */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'تراجع التفعيل (ROE)' : 'Trigger Drawdown'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-rose-400">
                        {protection.autoHedgeTriggerLossPct}%
                      </span>
                      <input
                        type="range"
                        min={-20}
                        max={-2}
                        step={0.5}
                        value={protection.autoHedgeTriggerLossPct}
                        onChange={(e) => onUpdateProtection({ autoHedgeTriggerLossPct: Number(e.target.value) })}
                        className="w-24 accent-rose-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'نسبة التحوط' : 'Hedge Ratio'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-indigo-300">
                        {protection.autoHedgeRatioPct}%
                      </span>
                      <input
                        type="range"
                        min={25}
                        max={100}
                        step={5}
                        value={protection.autoHedgeRatioPct}
                        onChange={(e) => onUpdateProtection({ autoHedgeRatioPct: Number(e.target.value) })}
                        className="w-24 accent-indigo-500 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                {/* Active Hedge Monitor */}
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                    <span>{isAr ? 'مراكز العقود المهددة بالتراجع' : 'Positions Exceeding Drawdown'}</span>
                    <span className="font-mono text-white font-bold">{hedgeablePositions.length}</span>
                  </div>
                  {hedgeablePositions.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      {isAr
                        ? 'جميع مراكزك المفتوحة في أمان حالياً (ضمن حدود الهامش الآمن).'
                        : 'All open positions are within safe margin limits.'}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {hedgeablePositions.map((pos) => (
                        <div key={pos.id} className="flex items-center justify-between text-xs font-mono p-1.5 rounded bg-slate-950">
                          <span className="text-white font-bold">{pos.symbol} ({pos.side})</span>
                          <span className="text-rose-400 font-bold">{pos.unrealizedPnlPercent?.toFixed(2)}%</span>
                          <span className="text-indigo-300 text-[10px]">{isAr ? 'تحوط نشط' : 'Hedged'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 6. Dynamic Position Sizing Panel */}
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-teal-500/15 text-teal-400">
                      <Activity className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {isAr ? 'التداول الديناميكي (Dynamic Position Sizing)' : 'Dynamic Position Sizing'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {isAr
                          ? 'تعديل حجم الصفقة تلقائياً بناءً على تقلبات وتذبذب السوق في الوقت الفعلي'
                          : 'Dynamically scales order sizes up during calm trends and down during high volatility'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateProtection({ dynamicSizingEnabled: !protection.dynamicSizingEnabled })}
                    className={`px-3 py-1 rounded-xl text-xs font-black cursor-pointer transition ${
                      protection.dynamicSizingEnabled
                        ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {protection.dynamicSizingEnabled ? (isAr ? 'مفعّل' : 'ENABLED') : (isAr ? 'معطّل' : 'DISABLED')}
                  </button>
                </div>

                {/* Dynamic Scaling Sliders */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'الحد الأدنى للتقلب العنيف' : 'Min Scale (Volatile)'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-amber-400">
                        {protection.dynamicMinScale}x
                      </span>
                      <input
                        type="range"
                        min={0.25}
                        max={0.80}
                        step={0.05}
                        value={protection.dynamicMinScale}
                        onChange={(e) => onUpdateProtection({ dynamicMinScale: Number(e.target.value) })}
                        className="w-24 accent-amber-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {isAr ? 'الحد الأقصى للاتجاه الهادئ' : 'Max Scale (Calm)'}
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-base font-bold text-emerald-400">
                        {protection.dynamicMaxScale}x
                      </span>
                      <input
                        type="range"
                        min={1.05}
                        max={1.80}
                        step={0.05}
                        value={protection.dynamicMaxScale}
                        onChange={(e) => onUpdateProtection({ dynamicMaxScale: Number(e.target.value) })}
                        className="w-24 accent-emerald-500 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Volatility Interactive Simulator */}
                <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
                  <span className="text-[11px] font-bold text-slate-400 block">
                    {isAr ? 'محاكاة الحجم الحي للعملة المحددة:' : 'Live Dynamic Sizing Simulator:'}
                  </span>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <select
                      value={simSymbol}
                      onChange={(e) => setSimSymbol(e.target.value)}
                      className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-mono text-white outline-none"
                    >
                      {pairs.map((p) => (
                        <option key={p.symbol} value={p.symbol}>{p.symbol}</option>
                      ))}
                    </select>

                    <span className="font-mono text-xs font-black text-teal-300">
                      {simSizing.labelAr}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {isAr ? simSizing.explanationAr : simSizing.explanationEn}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Profit Compounding Engine (إعادة استثمار الأرباح) */}
          <div className="rounded-2xl bg-slate-950/60 border border-slate-800/80 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {isAr ? 'إعادة استثمار الأرباح (Profit Compounding Engine)' : 'Profit Compounding Engine'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {isAr
                      ? 'إعادة ضخ جزء من الأرباح المحققة في رأس مال البوتات تلقائياً لتحقيق نمو تراكمي أسي'
                      : 'Automatically reinject a portion of realized profits into active bot capital for exponential compound growth'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">{isAr ? 'نسبة إعادة الضخ:' : 'Reinvest Rate:'}</span>
                  <span className="font-mono text-sm font-black text-emerald-400">
                    {protection.compoundingRatePct}%
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={protection.compoundingRatePct}
                    onChange={(e) => onUpdateProtection({ compoundingRatePct: Number(e.target.value) })}
                    className="w-24 accent-emerald-500 cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => onUpdateProtection({ autoCompoundingEnabled: !protection.autoCompoundingEnabled })}
                  className={`px-3 py-1 rounded-xl text-xs font-black cursor-pointer transition ${
                    protection.autoCompoundingEnabled
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  {protection.autoCompoundingEnabled ? (isAr ? 'مفعّل' : 'ENABLED') : (isAr ? 'معطّل' : 'DISABLED')}
                </button>
              </div>
            </div>

            {/* Compounding Growth Projection Chart */}
            <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold">
                <span>
                  {isAr
                    ? `مقارنة النمو خلال 60 يوماً: النمو التراكمي (${protection.compoundingRatePct}%) مقابل النمو الخطي البسيط`
                    : `60-Day Capital Projection: Compounding (${protection.compoundingRatePct}%) vs Linear Growth`}
                </span>
                <span className="font-mono text-emerald-400 text-xs font-black">
                  +${compoundProjection[compoundProjection.length - 1]?.bonusUsdt.toLocaleString()} {isAr ? 'أرباح إضافية مركبة' : 'Compound Bonus'}
                </span>
              </div>

              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%" initialDimension={COMPOUND_INIT_DIM}>
                  <AreaChart data={compoundProjection} margin={COMPOUND_MARGIN}>
                    <defs>
                      <linearGradient id="compGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="linearGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#64748b" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#64748b" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="label" tick={COMPOUND_AXIS_TICK} axisLine={false} tickLine={false} />
                    <YAxis tick={COMPOUND_AXIS_TICK} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={COMPOUND_TOOLTIP_STYLE}
                      formatter={formatCompoundTooltip}
                    />
                    <Area
                      type="monotone"
                      dataKey="linearCapital"
                      stroke="#64748b"
                      strokeWidth={1.8}
                      strokeDasharray="4 4"
                      fillOpacity={1}
                      fill="url(#linearGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="compoundCapital"
                      stroke="#10b981"
                      strokeWidth={2.4}
                      fillOpacity={1}
                      fill="url(#compGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

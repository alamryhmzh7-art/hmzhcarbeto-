import React, { useMemo, useState, useCallback } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from 'recharts';
import {
  ShieldAlert,
  ShieldCheck,
  Activity,
  TrendingUp,
  TrendingDown,
  Send,
  Lock,
  Play,
  Pause,
  RotateCcw,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  Waves,
  Gauge,
} from 'lucide-react';
import {
  ProtectionSettings,
  LivePerformanceMetrics,
} from '../utils/protectionGuard';

interface CommandPerformanceDashboardProps {
  lang: 'ar' | 'en';
  isLiveTrading: boolean;
  hasApiKeys: boolean;
  hasTelegramConfig: boolean;
  totalEquityUsdt: number;
  spotUsdt: number;
  futuresUsdt: number;
  activeBotsCount: number;
  openPositionsCount: number;
  metrics: LivePerformanceMetrics;
  protection: ProtectionSettings;
  onUpdateProtection: (patch: Partial<ProtectionSettings>) => void;
  onEmergencyPauseAll: () => void;
  onResetCircuitBreaker: () => void;
  onSendTestWhaleTelegram: () => Promise<boolean>;
  onOpenSecurityTab: () => void;
  onToggleLiveTrading: (nextLive: boolean) => void;
}

const CMD_PNL_INIT_DIM = { width: 520, height: 200 };
const CMD_PNL_MARGIN = { top: 8, right: 12, left: -12, bottom: 0 };
const CMD_AXIS_TICK = { fill: '#64748b', fontSize: 10 };
const CMD_TOOLTIP_STYLE = {
  backgroundColor: '#020617',
  borderColor: '#1e293b',
  borderRadius: '10px',
  fontSize: '12px',
};

export default function CommandPerformanceDashboard({
  lang,
  isLiveTrading,
  hasApiKeys,
  hasTelegramConfig,
  totalEquityUsdt,
  spotUsdt,
  futuresUsdt,
  activeBotsCount,
  openPositionsCount,
  metrics,
  protection,
  onUpdateProtection,
  onEmergencyPauseAll,
  onResetCircuitBreaker,
  onSendTestWhaleTelegram,
  onOpenSecurityTab,
  onToggleLiveTrading,
}: CommandPerformanceDashboardProps) {
  const isAr = lang === 'ar';
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [testFeedback, setTestFeedback] = useState<'ok' | 'fail' | null>(null);
  const formatPnlTooltip = useCallback(
    (v: any) => [`$${Number(v).toFixed(2)}`, isAr ? 'الصافي التراكمي' : 'Net P&L'],
    [isAr],
  );

  const drawdownUsdRatio = useMemo(() => {
    if (protection.maxDailyLossUsd <= 0) return 0;
    return Math.min(100, (metrics.todayLossUsd / protection.maxDailyLossUsd) * 100);
  }, [metrics.todayLossUsd, protection.maxDailyLossUsd]);

  const drawdownPctRatio = useMemo(() => {
    if (protection.maxDailyLossPct <= 0) return 0;
    return Math.min(100, (metrics.todayLossPct / protection.maxDailyLossPct) * 100);
  }, [metrics.todayLossPct, protection.maxDailyLossPct]);

  const worstRatio = Math.max(drawdownUsdRatio, drawdownPctRatio);

  const handleTestTelegram = async () => {
    setTestingTelegram(true);
    setTestFeedback(null);
    const ok = await onSendTestWhaleTelegram();
    setTestFeedback(ok ? 'ok' : 'fail');
    setTestingTelegram(false);
    setTimeout(() => setTestFeedback(null), 4000);
  };

  return (
    <div
      className="space-y-5 mb-6"
      dir={isAr ? 'rtl' : 'ltr'}
      id="command-performance-dashboard"
    >
      {/* Circuit Breaker Tripped Urgent Banner */}
      {protection.circuitBreakerTripped && (
        <div className="rounded-2xl border border-rose-500/60 bg-rose-950/40 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-rose-500/20 text-rose-400 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-rose-300">
                {isAr
                  ? 'تم تفعيل قاطع الدائرة لحماية رأس المال (Drawdown Guard)'
                  : 'Daily Drawdown Circuit Breaker Active'}
              </h3>
              <p className="text-xs text-rose-200/80 mt-0.5">
                {isAr
                  ? protection.circuitBreakerReasonAr || 'تم إيقاف البوتات والتداول التلقائي مؤقتاً لحماية رصيدك من خسائر إضافية.'
                  : protection.circuitBreakerReasonEn || 'Automated bots and new entries are paused to protect your equity.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onResetCircuitBreaker}
            className="shrink-0 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isAr ? 'إعادة التفعيل واستئناف' : 'Reset & Resume'}</span>
          </button>
        </div>
      )}

      {/* Advanced Risk & Intelligence Quick Status Bar */}
      <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-900/80 border border-slate-800 text-[11px] flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-slate-400">{isAr ? 'الحماية والذكاء المتقدم:' : 'Advanced Systems:'}</span>
          <span className={`px-2 py-0.5 rounded-lg font-bold border ${
            protection.newsFilterEnabled ? 'bg-amber-500/15 border-amber-500/30 text-amber-300' : 'bg-slate-800 border-slate-700 text-slate-500'
          }`}>
            📰 {isAr ? 'تصفية الأخبار' : 'News Filter'}: {protection.newsFilterEnabled ? (isAr ? 'نشط' : 'ON') : (isAr ? 'مغلق' : 'OFF')}
          </span>
          <span className={`px-2 py-0.5 rounded-lg font-bold border ${
            protection.techBreakerEnabled ? 'bg-sky-500/15 border-sky-500/30 text-sky-300' : 'bg-slate-800 border-slate-700 text-slate-500'
          }`}>
            ⚡ {isAr ? 'الحماية الفنية' : 'Tech Breaker'}: {protection.techBreakerEnabled ? `<${protection.techMaxLatencyMs}ms` : (isAr ? 'مغلق' : 'OFF')}
          </span>
          <span className={`px-2 py-0.5 rounded-lg font-bold border ${
            protection.autoHedgeEnabled ? 'bg-rose-500/15 border-rose-500/30 text-rose-300' : 'bg-slate-800 border-slate-700 text-slate-500'
          }`}>
            🛡️ {isAr ? 'التحوط' : 'Hedge'}: {protection.autoHedgeEnabled ? `${protection.autoHedgeRatioPct}%` : (isAr ? 'مغلق' : 'OFF')}
          </span>
          <span className={`px-2 py-0.5 rounded-lg font-bold border ${
            protection.autoCompoundingEnabled ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' : 'bg-slate-800 border-slate-700 text-slate-500'
          }`}>
            📈 {isAr ? 'التراكمي' : 'Compound'}: {protection.autoCompoundingEnabled ? `${protection.compoundingRatePct}%` : (isAr ? 'مغلق' : 'OFF')}
          </span>
          <span className={`px-2 py-0.5 rounded-lg font-bold border ${
            protection.dynamicSizingEnabled ? 'bg-teal-500/15 border-teal-500/30 text-teal-300' : 'bg-slate-800 border-slate-700 text-slate-500'
          }`}>
            ⚖️ {isAr ? 'الحجم الديناميكي' : 'Dynamic Sizing'}: {protection.dynamicSizingEnabled ? (isAr ? 'نشط' : 'ON') : (isAr ? 'مغلق' : 'OFF')}
          </span>
        </div>
        <a
          href="#advanced-risk-intelligence-hub"
          className="text-indigo-400 hover:text-indigo-300 font-bold underline cursor-pointer"
        >
          {isAr ? 'لوحة التحكم التفصيلية ⚙️' : 'Full Hub Controls ⚙️'}
        </a>
      </div>

      {/* Row 1: Live Performance KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span>{isAr ? 'إجمالي السيولة المتاحة' : 'Total Equity'}</span>
            <Gauge className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="mt-2 font-mono text-xl font-black text-white">
            ${totalEquityUsdt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
          <div className="mt-1 text-[10px] font-mono text-slate-400 flex items-center gap-2 flex-wrap">
            <span>{isAr ? 'فوري:' : 'Spot:'} ${spotUsdt.toFixed(0)}</span>
            <span>·</span>
            <span>{isAr ? 'آجلة:' : 'Fut:'} ${futuresUsdt.toFixed(0)}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span>{isAr ? 'أرباح / خسائر اليوم' : "Today's Realized P&L"}</span>
            {metrics.todayPnlUsd >= 0 ? (
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-400" />
            )}
          </div>
          <div
            className={`mt-2 font-mono text-xl font-black ${
              metrics.todayPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {metrics.todayPnlUsd >= 0 ? '+' : ''}${metrics.todayPnlUsd.toFixed(2)}
          </div>
          <div className="mt-1 text-[10px] font-mono text-slate-400">
            {isAr ? 'العائم:' : 'Unrealized:'}{' '}
            <span className={metrics.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {metrics.unrealizedPnlUsd >= 0 ? '+' : ''}${metrics.unrealizedPnlUsd.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span>{isAr ? 'نسبة النجاح (Win Rate)' : 'Win Rate'}</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-xl font-black text-white">
            {metrics.totalClosedTrades > 0 ? `${metrics.winRatePct.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-1 text-[10px] font-mono text-slate-400">
            {isAr
              ? `${metrics.winCount} رابحة / ${metrics.lossCount} خاسرة · PF ${metrics.profitFactor.toFixed(2)}`
              : `${metrics.winCount}W / ${metrics.lossCount}L · PF ${metrics.profitFactor.toFixed(2)}`}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span>{isAr ? 'أقصى تراجع / النشاط' : 'Max DD / Active'}</span>
            <ShieldCheck className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-xl font-black text-amber-300">
            {metrics.maxDrawdownPct.toFixed(2)}%
          </div>
          <div className="mt-1 text-[10px] font-mono text-slate-400">
            {isAr
              ? `${activeBotsCount} بوت نشط · ${openPositionsCount} مركز مفتوح`
              : `${activeBotsCount} bots · ${openPositionsCount} open pos`}
          </div>
        </div>
      </div>

      {/* Row 2: Live Cumulative P&L Chart + Daily Drawdown Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-sm font-black text-white">
                {isAr ? 'منحنى الأداء التراكمي الحي (Cumulative P&L)' : 'Live Cumulative P&L Curve'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {isAr
                  ? 'يُحسب مباشرة من الصفقات المغلقة الفعلية في الفوري والعقود الآجلة'
                  : 'Computed live from your real closed Spot & Futures trades'}
              </p>
            </div>
            <span
              className={`font-mono text-xs font-black px-2.5 py-1 rounded-lg border ${
                metrics.totalRealizedPnlUsd >= 0
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-400'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-400'
              }`}
            >
              {metrics.totalRealizedPnlUsd >= 0 ? '+' : ''}${metrics.totalRealizedPnlUsd.toFixed(2)}
            </span>
          </div>

          <div className="h-[200px] w-full">
            {metrics.totalClosedTrades === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800/70">
                <Activity className="w-6 h-6 text-slate-600 mb-2" />
                <span>
                  {isAr
                    ? 'سيظهر منحنى الأداء هنا تلقائياً فور إغلاق أول صفقة.'
                    : 'Your equity curve will populate here after your first closed trade.'}
                </span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" initialDimension={CMD_PNL_INIT_DIM}>
                <AreaChart data={metrics.equityCurve} margin={CMD_PNL_MARGIN}>
                  <defs>
                    <linearGradient id="cmdPnlGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="label" tick={CMD_AXIS_TICK} axisLine={false} tickLine={false} />
                  <YAxis tick={CMD_AXIS_TICK} axisLine={false} tickLine={false} />
                  <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                  <Tooltip
                    contentStyle={CMD_TOOLTIP_STYLE}
                    formatter={formatPnlTooltip}
                  />
                  <Area
                    type="monotone"
                    dataKey="pnl"
                    stroke="#10b981"
                    strokeWidth={2.2}
                    fillOpacity={1}
                    fill="url(#cmdPnlGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Daily Drawdown Circuit Breaker Panel */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className={`w-4 h-4 ${protection.drawdownGuardEnabled ? 'text-amber-400' : 'text-slate-500'}`} />
                <h3 className="text-xs font-black text-white">
                  {isAr ? 'سقف الخسارة اليومية (Drawdown)' : 'Daily Drawdown Guard'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onUpdateProtection({ drawdownGuardEnabled: !protection.drawdownGuardEnabled })}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                  protection.drawdownGuardEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                }`}
              >
                {protection.drawdownGuardEnabled ? (isAr ? 'مفعّل' : 'ON') : (isAr ? 'معطّل' : 'OFF')}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-slate-400 block">
                {isAr ? 'الحد بالدولار ($)' : 'Max Loss ($)'}
                <input
                  type="number"
                  min={10}
                  step={10}
                  value={protection.maxDailyLossUsd}
                  onChange={(e) => onUpdateProtection({ maxDailyLossUsd: Math.max(10, Number(e.target.value) || 250) })}
                  className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-indigo-500"
                />
              </label>
              <label className="text-[10px] text-slate-400 block">
                {isAr ? 'الحد بالنسبة (%)' : 'Max Loss (%)'}
                <input
                  type="number"
                  min={0.5}
                  max={50}
                  step={0.5}
                  value={protection.maxDailyLossPct}
                  onChange={(e) => onUpdateProtection({ maxDailyLossPct: Math.max(0.5, Math.min(50, Number(e.target.value) || 5)) })}
                  className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-indigo-500"
                />
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-slate-400">
                  {isAr ? 'الاستهلاك اليومي:' : 'Used today:'} ${metrics.todayLossUsd.toFixed(2)} ({metrics.todayLossPct.toFixed(2)}%)
                </span>
                <span className={worstRatio >= 80 ? 'text-rose-400 font-bold' : worstRatio >= 50 ? 'text-amber-400' : 'text-emerald-400'}>
                  {worstRatio.toFixed(0)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-950 overflow-hidden border border-slate-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    worstRatio >= 80 ? 'bg-rose-500' : worstRatio >= 50 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, worstRatio)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onEmergencyPauseAll}
              className="flex-1 py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>{isAr ? 'إيقاف طوارئ' : 'Pause All'}</span>
            </button>
            <button
              type="button"
              onClick={onResetCircuitBreaker}
              className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isAr ? 'استئناف' : 'Resume'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Row 3: Smart Execution Guard + Telegram Whale Alerts + Security Shortcut */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Slippage & Global Trailing Stop */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-black text-white">
                {isAr ? 'حماية الانزلاق والوقف المتحرك' : 'Slippage & Trailing Guard'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onUpdateProtection({ slippageGuardEnabled: !protection.slippageGuardEnabled })}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                protection.slippageGuardEnabled
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                  : 'bg-slate-800 text-slate-400 border border-slate-700'
              }`}
            >
              {protection.slippageGuardEnabled ? (isAr ? 'نشط' : 'ON') : (isAr ? 'مغلق' : 'OFF')}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="text-[10px] text-slate-400 block">
              {isAr ? 'الانزلاق%' : 'Slippage%'}
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={5}
                value={protection.maxSlippagePct}
                onChange={(e) => onUpdateProtection({ maxSlippagePct: Math.max(0.05, Math.min(5, Number(e.target.value) || 0.45)) })}
                className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-indigo-500"
              />
            </label>
            <label className="text-[10px] text-slate-400 block">
              {isAr ? 'تفعيل%' : 'Trail Act%'}
              <input
                type="number"
                step={0.1}
                min={0.2}
                max={20}
                value={protection.globalTrailingActivationPct}
                onChange={(e) => onUpdateProtection({ globalTrailingActivationPct: Math.max(0.2, Math.min(20, Number(e.target.value) || 1)) })}
                className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-indigo-500"
              />
            </label>
            <label className="text-[10px] text-slate-400 block">
              {isAr ? 'ارتداد%' : 'Callback%'}
              <input
                type="number"
                step={0.1}
                min={0.1}
                max={10}
                value={protection.globalTrailingCallbackPct}
                onChange={(e) => onUpdateProtection({ globalTrailingCallbackPct: Math.max(0.1, Math.min(10, Number(e.target.value) || 0.5)) })}
                className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-indigo-500"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-[11px] pt-1">
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={protection.globalTrailingEnabled}
                onChange={(e) => onUpdateProtection({ globalTrailingEnabled: e.target.checked })}
                className="accent-indigo-500"
              />
              <span>{isAr ? 'الوقف المتحرك التلقائي' : 'Global Trailing Stop'}</span>
            </label>
          </div>
        </div>

        {/* Telegram Whale Alerts */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Waves className="w-4 h-4 text-sky-400" />
              <h3 className="text-xs font-black text-white">
                {isAr ? 'تنبيهات الحيتان عبر تليجرام' : 'Telegram Whale Alerts'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onUpdateProtection({ telegramWhaleAlertsEnabled: !protection.telegramWhaleAlertsEnabled })}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                protection.telegramWhaleAlertsEnabled
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'bg-slate-800 text-slate-400 border border-slate-700'
              }`}
            >
              {protection.telegramWhaleAlertsEnabled ? (isAr ? 'مفعّل' : 'ON') : (isAr ? 'معطّل' : 'OFF')}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] text-slate-400 block">
              {isAr ? 'الحد الأدنى ($)' : 'Min Whale ($)'}
              <select
                value={protection.telegramWhaleMinUsd}
                onChange={(e) => onUpdateProtection({ telegramWhaleMinUsd: Number(e.target.value) })}
                className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-500"
              >
                <option value={250000}>$250K</option>
                <option value={500000}>$500K</option>
                <option value={1000000}>$1M</option>
                <option value={2000000}>$2M</option>
                <option value={5000000}>$5M</option>
              </select>
            </label>
            <label className="text-[10px] text-slate-400 block">
              {isAr ? 'التبريد (ثانية)' : 'Cooldown (s)'}
              <select
                value={protection.telegramWhaleCooldownSec}
                onChange={(e) => onUpdateProtection({ telegramWhaleCooldownSec: Number(e.target.value) })}
                className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-500"
              >
                <option value={30}>30s</option>
                <option value={60}>60s</option>
                <option value={120}>2m</option>
                <option value={300}>5m</option>
              </select>
            </label>
          </div>

          {hasTelegramConfig ? (
            <button
              type="button"
              disabled={testingTelegram}
              onClick={handleTestTelegram}
              className="w-full py-1.5 px-3 rounded-xl bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-60"
            >
              {testFeedback === 'ok' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : testFeedback === 'fail' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>
                {testingTelegram
                  ? isAr ? 'جاري الإرسال...' : 'Sending...'
                  : testFeedback === 'ok'
                    ? isAr ? 'تم إرسال تنبيه الحوت!' : 'Test alert sent!'
                    : testFeedback === 'fail'
                      ? isAr ? 'تعذر الإرسال — راجع بيانات البوت' : 'Failed — check bot settings'
                      : isAr ? 'إرسال تنبيه حوت تجريبي' : 'Send Test Whale Alert'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenSecurityTab}
              className="w-full py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-[11px] font-bold cursor-pointer transition"
            >
              {isAr ? 'اربط توكن تليجرام من تبويب الأمان' : 'Configure Telegram in Security'}
            </button>
          )}
        </div>

        {/* Encrypted API Keys & Cloud Mode Control */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-black text-white">
                {isAr ? 'الأمان والمزامنة السحابية' : 'Encrypted Keys & Cloud Sync'}
              </h3>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {isAr
                ? 'مفاتيح API مشفرة محلياً وسحابياً، وجميع حدود الحماية ووضع التجريبي/الحقيقي متزامنة لحظياً بين التطبيق والمنصة.'
                : 'API keys stay encrypted, and all protection limits & Demo/Live mode sync instantaneously between mobile and web.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleLiveTrading(!isLiveTrading)}
              className={`flex-1 py-2 px-3 rounded-xl text-[11px] font-bold border cursor-pointer transition ${
                isLiveTrading && hasApiKeys
                  ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30'
                  : 'bg-amber-600/20 border-amber-500/40 text-amber-300 hover:bg-amber-600/30'
              }`}
            >
              {isLiveTrading && hasApiKeys
                ? isAr ? 'الوضع: حقيقي' : 'Mode: Live'
                : isAr ? 'الوضع: تجريبي' : 'Mode: Demo'}
            </button>
            <button
              type="button"
              onClick={onOpenSecurityTab}
              className="flex-1 py-2 px-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold cursor-pointer transition"
            >
              {isAr ? 'إدارة المفاتيح' : 'Manage Keys'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

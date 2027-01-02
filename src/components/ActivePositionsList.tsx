import React from 'react';
import { FuturesPosition } from '../types';
import { X, TrendingUp, TrendingDown, Cpu, Sparkles, Target, ShieldCheck, BarChart2, AlertTriangle, Clock, Calendar } from 'lucide-react';
import { formatOpenDuration, formatTradeDateTime, parseTradeTimestamp, useNowTick } from '../utils/tradeTime';

interface ActivePositionsListProps {
  positions: FuturesPosition[];
  onClosePosition: (id: string) => void;
  onSelectSymbol?: (symbol: string, currentPrice?: number) => void;
  lang: 'ar' | 'en';
}

function formatPriceSmart(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0.00';
  if (price >= 100) return price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return price.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

export default function ActivePositionsList({ positions, onClosePosition, onSelectSymbol, lang }: ActivePositionsListProps) {
  const nowMs = useNowTick(1000, positions.length > 0);

  if (positions.length === 0) {
    return (
      <div className="text-center p-6 text-slate-500 text-xs">
        {lang === 'ar' ? 'لا توجد صفقات مفتوحة حالياً' : 'No active positions'}
      </div>
    );
  }

  return (
    <div className="space-y-2" id="active-positions-list">
      {positions.map((p) => {
        const isPositive = p.unrealizedPnl >= 0;

        // Liquidation price (live from Binance or exact fallback formula matching FuturesTrading.tsx)
        const hasLiveLiq = Number.isFinite(p.liquidationPrice) && p.liquidationPrice > 0;
        const safeLev = Math.max(1, Number(p.leverage) || 1);
        const safetyBuffer = 0.005;
        const computedLiq = p.side === 'LONG'
          ? Math.max(0, p.entryPrice * (1 - 1 / safeLev + safetyBuffer))
          : p.entryPrice * (1 + 1 / safeLev - safetyBuffer);
        const liqPrice = hasLiveLiq ? p.liquidationPrice : computedLiq;
        const liqDistPct = p.currentPrice > 0
          ? (p.side === 'LONG'
            ? ((p.currentPrice - liqPrice) / p.currentPrice) * 100
            : ((liqPrice - p.currentPrice) / p.currentPrice) * 100)
          : 100;
        const isLiqCritical = liqDistPct <= 5;
        const isLiqWarning = !isLiqCritical && liqDistPct <= 12;

        // Smart Trailing Calculation
        const isSmart = p.isSmartTrailing && p.activationPrice;
        const isActivated = isSmart && (p.side === 'LONG' ? p.currentPrice >= p.activationPrice! : p.currentPrice <= p.activationPrice!);
        
        let protectionPrice = 0;
        if (isSmart && p.trailingStopOffset && p.peakPrice) {
          const offset = p.trailingStopOffset / 100;
          protectionPrice = p.side === 'LONG' 
            ? p.peakPrice * (1 - offset)
            : p.peakPrice * (1 + offset);
        }

        return (
          <div
            key={p.id}
            className={`bg-slate-900 border p-3 rounded-lg flex flex-col gap-3 transition-colors ${
              isLiqCritical ? 'border-rose-500/70 shadow-sm shadow-rose-950/60' : 'border-slate-700'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectSymbol?.(p.symbol, p.currentPrice)}
                    className="group inline-flex items-center gap-1.5 font-black text-slate-100 hover:text-[#f0b90b] transition-colors cursor-pointer"
                    title={lang === 'ar' ? 'اضغط لفتح الرسم البياني لهذه العملة' : 'Click to open chart for this coin'}
                  >
                    <span className="group-hover:underline underline-offset-4">{p.symbol}</span>
                    <BarChart2 className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#f0b90b] transition-colors" />
                  </button>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${p.side === 'LONG' ? 'bg-emerald-900/50 text-emerald-300' : 'bg-rose-900/50 text-rose-300'}`}>
                    {p.side} {p.leverage}x
                  </span>
                  {(() => {
                    let storedTf: string | undefined;
                    let storedHz: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM' | undefined;
                    if (!p.entryTimeframe && typeof window !== 'undefined') {
                      try {
                        const raw = window.localStorage.getItem('almoharif_position_timeframes_v1');
                        if (raw) {
                          const parsed = JSON.parse(raw);
                          const nk = p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
                          const rec = parsed?.[nk];
                          if (rec && typeof rec.timeframe === 'string' && rec.timeframe.trim()) {
                            storedTf = rec.timeframe.trim();
                            if (rec.horizon === 'SHORT_TERM' || rec.horizon === 'MEDIUM_TERM' || rec.horizon === 'LONG_TERM') {
                              storedHz = rec.horizon;
                            }
                          }
                        }
                      } catch {
                        // ignore storage errors
                      }
                    }
                    const tf = p.entryTimeframe || storedTf;
                    const hz = p.entryHorizon || storedHz;
                    const inferredHz =
                      hz ||
                      (tf && /^(5m|15m|30m|1m|1s)$/i.test(tf)
                        ? 'SHORT_TERM'
                        : tf && /^(1h|2h|4h)$/i.test(tf)
                          ? 'MEDIUM_TERM'
                          : tf && /^(6h|1d|1w|1M)$/.test(tf)
                            ? 'LONG_TERM'
                            : undefined);
                    const hzLabelAr =
                      inferredHz === 'LONG_TERM'
                        ? 'طويل المدى'
                        : inferredHz === 'MEDIUM_TERM'
                          ? 'متوسط المدى'
                          : inferredHz === 'SHORT_TERM'
                            ? 'قصير المدى'
                            : '';
                    const hzLabelEn =
                      inferredHz === 'LONG_TERM'
                        ? 'Long'
                        : inferredHz === 'MEDIUM_TERM'
                          ? 'Medium'
                          : inferredHz === 'SHORT_TERM'
                            ? 'Short'
                            : '';
                    const colorCls =
                      inferredHz === 'LONG_TERM'
                        ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                        : inferredHz === 'MEDIUM_TERM'
                          ? 'bg-indigo-950/70 border-indigo-500/40 text-indigo-300'
                          : inferredHz === 'SHORT_TERM'
                            ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                            : 'bg-slate-950/70 border-slate-700 text-slate-400';

                    const label = tf
                      ? (lang === 'ar' ? `فريم ${tf}` : `TF ${tf}`)
                      : inferredHz
                        ? (lang === 'ar' ? hzLabelAr : hzLabelEn)
                        : (lang === 'ar' ? 'فريم غير مسجّل' : 'TF N/A');
                    const titleText = tf
                      ? (lang === 'ar'
                          ? `فريم الارتداد الحقيقي المسجّل عند فتح الصفقة: ${tf}${hzLabelAr ? ` (${hzLabelAr})` : ''}`
                          : `Actual rebound timeframe recorded at entry: ${tf}${hzLabelEn ? ` (${hzLabelEn})` : ''}`)
                      : (lang === 'ar'
                          ? 'صفقة مفتوحة قبل تفعيل تسجيل فريم الارتداد أو من خارج البوت'
                          : 'Opened before rebound timeframe tracking or externally on Binance');
                    return (
                      <span
                        className={`inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded border font-mono font-bold ${colorCls}`}
                        title={titleText}
                      >
                        <Clock className="w-2.5 h-2.5" />
                        <span>{label}</span>
                        {tf && hzLabelAr && (
                          <span className="font-sans opacity-80">• {lang === 'ar' ? hzLabelAr : hzLabelEn}</span>
                        )}
                      </span>
                    );
                  })()}
                  {p.isSmartTrailing && (
                    <span className="flex items-center gap-0.5 bg-indigo-900/50 text-indigo-300 text-[8px] px-1.5 py-0.5 rounded-full border border-indigo-500/30">
                      <Cpu className="w-2.5 h-2.5" />
                      AI
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded border font-mono font-bold ${
                      isLiqCritical
                        ? 'bg-rose-950/80 border-rose-500/70 text-rose-300 animate-pulse'
                        : isLiqWarning
                        ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                        : 'bg-slate-950/70 border-slate-700 text-amber-300'
                    }`}
                    title={
                      lang === 'ar'
                        ? hasLiveLiq
                          ? 'سعر التصفية المباشر من بينانس'
                          : 'سعر التصفية التقديري محسوب من سعر الدخول والرافعة'
                        : hasLiveLiq
                        ? 'Live Binance liquidation price'
                        : 'Estimated liquidation price from entry & leverage'
                    }
                  >
                    {isLiqCritical && <AlertTriangle className="w-2.5 h-2.5 text-rose-400" />}
                    <span>{lang === 'ar' ? 'التصفية:' : 'Liq:'}</span>
                    <span>${formatPriceSmart(liqPrice)}</span>
                    <span className="text-[8px] opacity-80">
                      ({Math.max(0, liqDistPct).toFixed(1)}%{!hasLiveLiq ? (lang === 'ar' ? ' تقديري' : ' est') : ''})
                    </span>
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1.5 font-mono">
                  <div>
                    <span className="text-slate-500">{lang === 'ar' ? 'الدخول:' : 'Entry:'}</span> ${formatPriceSmart(p.entryPrice)}
                  </div>
                  <div className="text-slate-400">
                    <span className="text-slate-500">
                      {p.id.startsWith('pos-live-') ? (lang === 'ar' ? 'Mark:' : 'Mark:') : (lang === 'ar' ? 'الحالي:' : 'Price:')}{' '}
                    </span>
                    ${formatPriceSmart(p.currentPrice)}
                  </div>
                  {p.takeProfit && p.takeProfit > 0 ? (
                    <div className="text-emerald-400/90">
                      <span className="text-emerald-600">TP:</span> ${formatPriceSmart(p.takeProfit)}
                    </div>
                  ) : null}
                  {p.stopLoss && p.stopLoss > 0 ? (
                    <div className="text-rose-400/90">
                      <span className="text-rose-600">SL:</span> ${formatPriceSmart(p.stopLoss)}
                    </div>
                  ) : null}
                </div>
                {(() => {
                  const openTs = parseTradeTimestamp(p.timestamp ?? (p as any).openTime);
                  const ageHours = openTs ? (nowMs - openTs) / 3600000 : 0;
                  const isLongOpen = ageHours >= 24;
                  return (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-[10px] font-mono">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Calendar className="w-2.5 h-2.5 text-slate-500" />
                        <span className="text-slate-500 font-sans">{lang === 'ar' ? 'تاريخ الفتح:' : 'Opened:'}</span>
                        <span dir="ltr">{formatTradeDateTime(openTs, lang)}</span>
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
                        <span>{formatOpenDuration(openTs, nowMs, lang)}</span>
                      </span>
                    </div>
                  );
                })()}
              </div>
              
              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <div className={`flex items-center justify-end gap-1 font-mono text-xs font-bold ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {isPositive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                    ${(Number(p.unrealizedPnl) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                  </div>
                  <div className={`text-[10px] font-mono ${isPositive ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {(Number(p.unrealizedPnlPercent) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%
                  </div>
                </div>

                <button
                  onClick={() => onClosePosition(p.id)}
                  className="p-1.5 rounded-full hover:bg-rose-900/40 text-slate-400 hover:text-rose-400 transition"
                  title={lang === 'ar' ? 'إغلاق' : 'Close'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Smart Trailing Monitor Bar */}
            {isSmart && (
              <div className="bg-slate-950/50 border border-indigo-900/20 rounded-md p-2 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className={`w-2 h-2 rounded-full ${isActivated ? 'bg-emerald-500 animate-pulse' : 'bg-slate-700'}`} />
                    <span className="text-[9px] font-bold text-slate-300 uppercase tracking-tighter">
                      {isActivated 
                        ? (lang === 'ar' ? 'ملاحقة السعر نشطة' : 'AI Trailing Active') 
                        : (lang === 'ar' ? 'في انتظار التفعيل' : 'Awaiting Activation')}
                    </span>
                  </div>
                  {isActivated && (
                    <div className="flex items-center gap-1 text-[8px] text-emerald-400 font-bold bg-emerald-400/10 px-1.5 py-0.5 rounded">
                      <ShieldCheck className="w-2.5 h-2.5" />
                      SECURED
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-[8px]">
                  <div className="space-y-0.5">
                    <div className="text-slate-500 flex items-center gap-1">
                      <Target className="w-2.5 h-2.5" />
                      {lang === 'ar' ? 'نقطة التعادل/التفعيل:' : 'Activation/BE:'}
                    </div>
                    <div className="text-slate-200 font-mono font-bold">${p.activationPrice?.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div className="space-y-0.5 text-right">
                    <div className="text-slate-500 flex items-center justify-end gap-1">
                      <Sparkles className="w-2.5 h-2.5 text-indigo-400" />
                      {lang === 'ar' ? 'حماية الربح الحالية:' : 'Current Protection:'}
                    </div>
                    <div className={`font-mono font-bold ${isActivated ? 'text-indigo-400' : 'text-slate-600'}`}>
                      {isActivated ? `$${protectionPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '---'}
                    </div>
                  </div>
                </div>

                {/* Progress Bar Visualization */}
                <div className="relative h-1 bg-slate-800 rounded-full overflow-hidden">
                  {!isActivated ? (
                    <div 
                      className="absolute left-0 top-0 h-full bg-indigo-500/40 transition-all duration-500"
                      style={{ 
                        width: `${Math.min(100, Math.max(0, (Math.abs(p.currentPrice - p.entryPrice) / Math.abs(p.activationPrice! - p.entryPrice)) * 100))}%` 
                      }}
                    />
                  ) : (
                    <div className="absolute left-0 top-0 h-full w-full bg-gradient-to-r from-emerald-600/20 via-emerald-500/40 to-emerald-400/20 animate-shimmer" />
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

import React, { useState, useEffect, useCallback } from 'react';
import { Sparkles, BrainCircuit, ChevronDown, ChevronUp, ShieldCheck, Flame, RefreshCw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { MarketPair } from '../types';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';

interface VerifiedReboundCandidate {
  symbol: string;
  rawSymbol: string;
  price: number;
  change24h: number;
  volume24h: number;
  signal: 'BUY' | 'SELL' | 'NONE';
  direction: 'BULLISH' | 'BEARISH' | 'NONE';
  quality: 'CONFIRMED_STRONG' | 'WEAK_FAKEOUT' | 'LATE' | 'NONE';
  strengthPct: number;
  isStrongConfirmed: boolean;
  isFakeoutWarning: boolean;
  decisionScore: number;
  rsi15m: number;
  rsi1h: number;
  volRatio: number;
  support: number;
  resistance: number;
  timeframe?: string;
  directionLabelAr: string;
  directionLabelEn: string;
  verdictAr: string;
  verdictEn: string;
  adviceAr: string;
  adviceEn: string;
  plan: {
    entryMin: number;
    entryMax: number;
    tp1: number;
    tp2: number;
    tp3: number;
    stopLoss: number;
    tp1Pct: number;
    tp2Pct: number;
    tp3Pct: number;
    slPct: number;
  };
}

interface TopOpportunitiesProps {
  lang: 'ar' | 'en';
  livePrices?: Record<string, string>;
  pairs: MarketPair[];
  reboundTimeframe?: string;
  reboundMinStrength?: number;
  tradingHorizon?: string;
  excludeSymbols?: string[];
}

const fmtPrice = (val: number) => {
  if (!Number.isFinite(val) || val <= 0) return '—';
  if (val >= 100) return val.toFixed(2);
  if (val >= 1) return val.toFixed(4);
  return val.toFixed(6);
};

export default function TopOpportunities({
  lang,
  reboundTimeframe = '5m',
  reboundMinStrength = 78,
  tradingHorizon = 'SHORT_TERM',
  excludeSymbols = [],
}: TopOpportunitiesProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<VerifiedReboundCandidate[]>([]);
  const [closest, setClosest] = useState<VerifiedReboundCandidate | null>(null);
  const [scannedTotal, setScannedTotal] = useState<number>(0);
  const [btcTrend, setBtcTrend] = useState<string>('SIDEWAYS');
  const [loading, setLoading] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<number>(0);

  const normalizeLocalHz = (h?: string): 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM' => {
    if (h === 'LONG_TERM') return 'LONG_TERM';
    if (h === 'MEDIUM_TERM') return 'MEDIUM_TERM';
    return 'SHORT_TERM';
  };

  // Sync directly with the user's selected global horizon (Short / Medium / Long)
  const [activeHorizon, setActiveHorizon] = useState<string>(() => normalizeLocalHz(tradingHorizon));
  useEffect(() => {
    if (tradingHorizon) {
      setActiveHorizon(normalizeLocalHz(tradingHorizon));
    }
  }, [tradingHorizon]);

  const horizonTimeframesMap: Record<string, { tf: string; hz: string }[]> = {
    SHORT_TERM: [
      { tf: '5m', hz: 'SHORT_TERM' },
      { tf: '15m', hz: 'SHORT_TERM' },
      { tf: '30m', hz: 'SHORT_TERM' },
    ],
    MEDIUM_TERM: [
      { tf: '1h', hz: 'MEDIUM_TERM' },
      { tf: '2h', hz: 'MEDIUM_TERM' },
      { tf: '4h', hz: 'MEDIUM_TERM' },
    ],
    LONG_TERM: [
      { tf: '6h', hz: 'LONG_TERM' },
      { tf: '1d', hz: 'LONG_TERM' },
      { tf: '1w', hz: 'LONG_TERM' },
      { tf: '1M', hz: 'LONG_TERM' },
    ],
    AUTO_ALL: [
      { tf: '5m', hz: 'SHORT_TERM' },
      { tf: '15m', hz: 'SHORT_TERM' },
      { tf: '30m', hz: 'SHORT_TERM' },
      { tf: '1h', hz: 'MEDIUM_TERM' },
      { tf: '2h', hz: 'MEDIUM_TERM' },
      { tf: '4h', hz: 'MEDIUM_TERM' },
      { tf: '6h', hz: 'LONG_TERM' },
      { tf: '1d', hz: 'LONG_TERM' },
    ],
  };
  const currentTfsLabel =
    activeHorizon === 'LONG_TERM'
      ? '6h / 1d / 1w / 1M'
      : activeHorizon === 'MEDIUM_TERM'
        ? '1h / 2h / 4h'
        : activeHorizon === 'AUTO_ALL'
          ? '5m–1d'
          : '5m / 15m / 30m';

  const isAr = lang === 'ar';
  const excludeKey = excludeSymbols.join('|');

  const fetchVerifiedOpportunities = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const targets = horizonTimeframesMap[activeHorizon] || horizonTimeframesMap.SHORT_TERM;

      const displayFloor = Math.min(68, reboundMinStrength);
      const responses = await Promise.all(
        targets.map(async (t) => {
          try {
            const resp = await nativeApiFetch('/api/scanner/best-rebound', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                timeframe: t.tf,
                minStrength: displayFloor,
                horizon: t.hz,
                excludeSymbols,
                force,
              }),
            });
            if (!resp.ok) return null;
            const d = await resp.json().catch(() => null);
            return d?.success ? { tf: t.tf, data: d } : null;
          } catch {
            return null;
          }
        })
      );

      const valid = responses.filter(Boolean) as { tf: string; data: any }[];
      if (valid.length === 0) return;

      const bySymbol = new Map<string, VerifiedReboundCandidate>();
      let bestClosest: VerifiedReboundCandidate | null = null;
      let maxScanned = 0;
      let macroBtc = 'SIDEWAYS';

      for (const item of valid) {
        maxScanned = Math.max(maxScanned, Number(item.data.scannedTotal) || 0);
        if (item.data.btcTrend) macroBtc = String(item.data.btcTrend);

        const list: VerifiedReboundCandidate[] = Array.isArray(item.data.topConfirmed)
          ? item.data.topConfirmed.filter(
              (c: VerifiedReboundCandidate) =>
                c.isStrongConfirmed && !c.isFakeoutWarning && c.strengthPct >= displayFloor
            )
          : [];

        for (const c of list) {
          const tagged = { ...c, timeframe: item.tf };
          const existing = bySymbol.get(c.symbol);
          if (!existing || tagged.strengthPct > existing.strengthPct) {
            bySymbol.set(c.symbol, tagged);
          }
        }

        if (item.data.closestCandidate) {
          const cand: VerifiedReboundCandidate = { ...item.data.closestCandidate, timeframe: item.tf };
          if (!bestClosest || cand.strengthPct > bestClosest.strengthPct) {
            bestClosest = cand;
          }
        }
      }

      const merged = Array.from(bySymbol.values())
        .sort((a, b) => b.strengthPct - a.strengthPct || b.decisionScore - a.decisionScore)
        .slice(0, 6);

      setConfirmed(merged);
      setClosest(bestClosest);
      setScannedTotal(maxScanned);
      setBtcTrend(macroBtc);
      setLastUpdated(Date.now());
    } catch {
      // Keep last valid snapshot silently on transient network error
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reboundMinStrength, activeHorizon, excludeKey]);

  useEffect(() => {
    void fetchVerifiedOpportunities(false);
    const timer = setInterval(() => void fetchVerifiedOpportunities(false), 30000);
    return () => clearInterval(timer);
  }, [fetchVerifiedOpportunities]);

  const horizonLabels: Record<string, { ar: string; en: string; tf: string }> = {
    AUTO_ALL: { ar: 'تلقائي (الكل)', en: 'Auto (All)', tf: 'ALL' },
    SHORT_TERM: { ar: 'قصير المدى', en: 'Short-Term', tf: '5m/15m/30m' },
    MEDIUM_TERM: { ar: 'متوسط المدى', en: 'Medium-Term', tf: '1h/2h/4h' },
    LONG_TERM: { ar: 'طويل المدى', en: 'Long-Term', tf: '6h/1d/1w/1M' },
  };

  return (
    <div className="bg-slate-950/60 p-4 md:p-6 rounded-2xl border border-slate-800 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 shadow-[0_0_20px_rgba(99,102,241,0.15)]">
            <BrainCircuit className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-100 flex items-center gap-2">
              {isAr ? 'رادار الفرص المؤكدة (ارتدادات + اختراقات مع الاتجاه)' : 'Confirmed Opportunities Radar (Rebounds + Breakouts)'}
            </h2>
            <p className="text-xs text-slate-400 font-medium">
              {isAr
                ? `المسح على فريمات ${currentTfsLabel} • الحد الأدنى ≥${reboundMinStrength}% • BTC: ${btcTrend}${scannedTotal ? ` • تم فحص ${scannedTotal} عملة` : ''}`
                : `Scanning ${currentTfsLabel} frames • Min ≥${reboundMinStrength}% • BTC: ${btcTrend}${scannedTotal ? ` • ${scannedTotal} scanned` : ''}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Horizon Switcher Tabs */}
          <div className="flex bg-slate-900 p-1 rounded-xl border border-slate-800">
            {(['AUTO_ALL', 'SHORT_TERM', 'MEDIUM_TERM', 'LONG_TERM'] as const).map((h) => {
              const active = activeHorizon === h;
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => setActiveHorizon(h)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isAr ? horizonLabels[h].ar : horizonLabels[h].en} ({horizonLabels[h].tf})
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void fetchVerifiedOpportunities(true)}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {confirmed.length === 0 ? (
        <div className="bg-slate-900/40 p-6 rounded-xl border border-slate-800 text-center text-slate-300 space-y-2">
          <ShieldCheck className="w-8 h-8 mx-auto text-emerald-400/80" />
          <p className="font-bold text-sm">
            {isAr
              ? `لا توجد فرصة مؤكدة (ارتداد أو اختراق) بقوة ≥${reboundMinStrength}% حالياً.`
              : `No confirmed rebound or breakout (≥${reboundMinStrength}%) right now.`}
          </p>
          <p className="text-xs text-slate-400 max-w-2xl mx-auto leading-relaxed">
            {closest
              ? isAr
                ? `الأقرب حالياً: ${closest.symbol} (${closest.timeframe || currentTfsLabel}) — ${closest.directionLabelAr} (${closest.strengthPct}%) • ${closest.verdictAr}`
                : `Closest: ${closest.symbol} (${closest.timeframe || currentTfsLabel}) — ${closest.directionLabelEn} (${closest.strengthPct}%) • ${closest.verdictEn}`
              : isAr
                ? 'تم فحص السوق للارتدادات والاختراقات مع الاتجاه بنفس محرك المستشار الذكي.'
                : 'Scanned for both rebounds and trend breakouts with the exact Smart Advisor engine.'}
          </p>
          {lastUpdated > 0 && (
            <p className="text-[10px] font-mono text-slate-500">
              {isAr ? 'آخر تحديث:' : 'Last scan:'}{' '}
              {new Date(lastUpdated).toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence>
            {confirmed.map((cand, idx) => {
              const isExpanded = expandedId === cand.symbol;
              const isBuy = cand.signal === 'BUY';
              const actionColor = isBuy ? 'text-emerald-400' : 'text-rose-400';
              const bgAction = isBuy
                ? 'bg-emerald-500/10 border-emerald-500/20'
                : 'bg-rose-500/10 border-rose-500/20';

              return (
                <motion.div
                  key={cand.symbol}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.3, delay: idx * 0.04 }}
                  className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-md hover:border-slate-700 transition-colors"
                >
                  <div
                    className="p-4 md:p-5 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 cursor-pointer"
                    onClick={() => setExpandedId(isExpanded ? null : cand.symbol)}
                  >
                    <div className="flex items-center gap-4 flex-1">
                      <div className={`w-12 h-12 flex items-center justify-center rounded-xl border shrink-0 ${bgAction}`}>
                        {isBuy ? (
                          <Sparkles className="w-6 h-6 text-emerald-400" />
                        ) : (
                          <Flame className="w-6 h-6 text-rose-400" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-black text-lg text-slate-100 tracking-tight">{cand.symbol}</h4>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${bgAction} ${actionColor}`}>
                            {isAr ? cand.directionLabelAr : (isBuy ? 'LONG' : 'SHORT')}
                          </span>
                          {cand.timeframe && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                              {cand.timeframe}
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                              cand.strengthPct >= reboundMinStrength
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {cand.strengthPct >= reboundMinStrength
                              ? isAr ? 'مؤكد — جاهز للدخول ✓' : 'CONFIRMED — READY ✓'
                              : isAr ? `مؤكد — مراقبة (<${reboundMinStrength}%)` : `CONFIRMED — WATCH`}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1 line-clamp-1">
                          {isAr ? cand.verdictAr : cand.verdictEn}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-6 self-stretch md:self-auto justify-between md:justify-end border-t border-slate-800/60 md:border-t-0 pt-3 md:pt-0">
                      <div className="flex items-center gap-5">
                        <div className="text-right">
                          <span className="text-[9px] text-slate-500 block uppercase font-bold font-mono">
                            {isAr ? 'قوة الارتداد' : 'Strength'}
                          </span>
                          <span className="font-mono text-sm font-black text-emerald-400">{cand.strengthPct}%</span>
                        </div>
                        <div className="text-right hidden sm:block">
                          <span className="text-[9px] text-slate-500 block uppercase font-bold font-mono">
                            {isAr ? 'الفوليوم' : 'Volume'}
                          </span>
                          <span className="font-mono text-sm font-bold text-slate-300">{cand.volRatio}x</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800/70 rounded-lg transition"
                      >
                        {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                      </button>
                    </div>
                  </div>

                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: 'auto' }}
                        exit={{ height: 0 }}
                        className="overflow-hidden border-t border-slate-800 bg-slate-950/60 text-xs"
                      >
                        <div className="p-5 space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div className="bg-slate-900 border border-slate-800 p-3 rounded-lg space-y-1">
                              <span className="text-slate-500 block text-[9px] font-bold uppercase">
                                {isAr ? 'نطاق الدخول' : 'Entry'}
                              </span>
                              <span className="font-mono text-sm font-bold text-slate-300">
                                ${fmtPrice(cand.plan.entryMin)} – ${fmtPrice(cand.plan.entryMax)}
                              </span>
                            </div>
                            <div className="bg-slate-900 border border-slate-800 p-3 rounded-lg space-y-1">
                              <span className="text-slate-500 block text-[9px] font-bold uppercase">
                                {isAr ? 'الأهداف (TP1 / TP2)' : 'Targets (TP1 / TP2)'}
                              </span>
                              <span className="font-mono text-sm font-bold text-emerald-400">
                                ${fmtPrice(cand.plan.tp1)} / ${fmtPrice(cand.plan.tp2)}
                              </span>
                            </div>
                            <div className="bg-slate-900 border border-slate-800 p-3 rounded-lg space-y-1">
                              <span className="text-slate-500 block text-[9px] font-bold uppercase">
                                {isAr ? 'وقف الخسارة (SL)' : 'Stop Loss'}
                              </span>
                              <span className="font-mono text-sm font-bold text-rose-400">
                                ${fmtPrice(cand.plan.stopLoss)} ({cand.plan.slPct}%)
                              </span>
                            </div>
                          </div>

                          <div className="bg-slate-900/40 p-3.5 rounded-xl border border-slate-800 text-slate-300 space-y-1.5">
                            <div className="flex flex-wrap gap-3 text-[11px] font-mono text-slate-400">
                              <span>RSI15: {cand.rsi15m.toFixed(1)}</span>
                              <span>RSI1h: {cand.rsi1h.toFixed(1)}</span>
                              <span>Vol: {cand.volRatio}x</span>
                              <span>Score: {cand.decisionScore}/100</span>
                            </div>
                            <p className="text-xs leading-relaxed">
                              {isAr ? cand.adviceAr : cand.adviceEn}
                            </p>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

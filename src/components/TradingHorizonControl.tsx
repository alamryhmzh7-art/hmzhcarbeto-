/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Zap,
  Waves,
  TrendingUp,
  ShieldCheck,
  Target,
  Sliders,
  RotateCcw,
  CheckCircle2,
  Clock,
  Layers,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from 'lucide-react';
import {
  HORIZON_ORDER,
  HORIZON_PROFILES,
  TradingHorizon,
  HorizonOverridesMap,
  HorizonCustomOverrides,
  resolveEffectiveHorizonProfile,
  computeHorizonTradePlan,
} from '../engine/horizonProfiles';
import { MarketPair } from '../types';

interface TradingHorizonControlProps {
  lang: 'ar' | 'en';
  horizon: TradingHorizon;
  onChangeHorizon: (next: TradingHorizon) => void;
  overrides: HorizonOverridesMap;
  onChangeOverrides: (next: HorizonOverridesMap) => void;
  activePair?: MarketPair;
  variant?: 'compact' | 'full';
  direction?: 'LONG' | 'SHORT';
  scopeLabelAr?: string;
  scopeLabelEn?: string;
  companionBadgeAr?: string;
  companionBadgeEn?: string;
  onApplyPlanToTrade?: (payload: {
    horizon: TradingHorizon;
    leverage: number;
    tp1Price: number;
    tp2Price: number;
    tp3Price: number;
    tp1Roe: number;
    tp2Roe: number;
    tp3Roe: number;
    slPrice: number;
    slRoe: number;
    maxConcurrentTrades: number;
  }) => void;
}

const ACCENT_STYLES: Record<
  'amber' | 'indigo' | 'emerald',
  {
    activeBtn: string;
    border: string;
    softBg: string;
    text: string;
    badge: string;
    dot: string;
    ring: string;
  }
> = {
  amber: {
    activeBtn: 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20',
    border: 'border-amber-500/40',
    softBg: 'bg-amber-950/20',
    text: 'text-amber-300',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
    ring: 'focus:border-amber-400',
  },
  indigo: {
    activeBtn: 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/25',
    border: 'border-indigo-500/45',
    softBg: 'bg-indigo-950/25',
    text: 'text-indigo-300',
    badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    dot: 'bg-indigo-400',
    ring: 'focus:border-indigo-400',
  },
  emerald: {
    activeBtn: 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20',
    border: 'border-emerald-500/40',
    softBg: 'bg-emerald-950/20',
    text: 'text-emerald-300',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
    ring: 'focus:border-emerald-400',
  },
};

const HorizonIcon = ({ id, className }: { id: TradingHorizon; className?: string }) => {
  if (id === 'SHORT_TERM') return <Zap className={className} />;
  if (id === 'MEDIUM_TERM') return <Waves className={className} />;
  return <TrendingUp className={className} />;
};

const fmtPrice = (val: number): string => {
  if (!Number.isFinite(val) || val <= 0) return '—';
  if (val >= 1000) return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (val >= 10) return `$${val.toFixed(3)}`;
  if (val >= 1) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(5)}`;
};

export default function TradingHorizonControl({
  lang,
  horizon,
  onChangeHorizon,
  overrides,
  onChangeOverrides,
  activePair,
  variant = 'full',
  direction = 'LONG',
  scopeLabelAr,
  scopeLabelEn,
  companionBadgeAr,
  companionBadgeEn,
  onApplyPlanToTrade,
}: TradingHorizonControlProps) {
  const isAr = lang === 'ar';
  const [showEditor, setShowEditor] = useState(false);
  const [planDir, setPlanDir] = useState<'LONG' | 'SHORT'>(direction);
  const [appliedFlash, setAppliedFlash] = useState(false);

  const profile = useMemo(
    () => resolveEffectiveHorizonProfile(horizon, overrides),
    [horizon, overrides]
  );
  const baseProfile = HORIZON_PROFILES[horizon];
  const style = ACCENT_STYLES[profile.accent];
  const hasCustom = Boolean(overrides[horizon] && Object.keys(overrides[horizon]!).length > 0);

  const tradePlan = useMemo(() => {
    const price = Number(activePair?.currentPrice) || 0;
    if (price <= 0) return null;
    return computeHorizonTradePlan({
      horizon,
      direction: planDir,
      currentPrice: price,
      high24h: activePair?.high24h,
      low24h: activePair?.low24h,
      leverage: profile.risk.recommendedLeverage,
      overrides,
    });
  }, [activePair?.currentPrice, activePair?.high24h, activePair?.low24h, horizon, planDir, profile.risk.recommendedLeverage, overrides]);

  const updateOverrideField = (field: keyof HorizonCustomOverrides, raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    onChangeOverrides({
      ...overrides,
      [horizon]: {
        ...(overrides[horizon] || {}),
        [field]: parsed,
      },
    });
  };

  const resetCurrentHorizon = () => {
    const next = { ...overrides };
    delete next[horizon];
    onChangeOverrides(next);
  };

  const handleApply = () => {
    if (!onApplyPlanToTrade) return;
    onApplyPlanToTrade({
      horizon,
      leverage: profile.risk.recommendedLeverage,
      tp1Price: tradePlan?.targets[0].price || 0,
      tp2Price: tradePlan?.targets[1].price || 0,
      tp3Price: tradePlan?.targets[2].price || 0,
      tp1Roe: profile.risk.tp1Roe,
      tp2Roe: profile.risk.tp2Roe,
      tp3Roe: profile.risk.tp3Roe,
      slPrice: tradePlan?.stopLoss.price || 0,
      slRoe: profile.risk.stopLossRoe,
      maxConcurrentTrades: profile.risk.maxConcurrentTrades,
    });
    setAppliedFlash(true);
    setTimeout(() => setAppliedFlash(false), 1800);
  };

  // Compact global selector bar (used right above trading tabs)
  if (variant === 'compact') {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/70 border ${style.border} rounded-xl px-3 py-2 shadow-sm`}
        dir={isAr ? 'rtl' : 'ltr'}
        id="global-trading-horizon-bar"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full ${style.dot} animate-pulse shrink-0`} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-black text-slate-100">
                {isAr
                  ? (scopeLabelAr || 'مدى التداول الذكي:')
                  : (scopeLabelEn || 'Smart Horizon:')}
              </span>
              <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${style.badge}`}>
                {profile.timeframes.scannerLabel}
              </span>
              {(isAr ? companionBadgeAr : companionBadgeEn) && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-slate-700 bg-slate-800/80 text-slate-300">
                  {isAr ? companionBadgeAr : companionBadgeEn}
                </span>
              )}
              <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                TP +{profile.risk.tp1Roe}%/+{profile.risk.tp2Roe}%/+{profile.risk.tp3Roe}% • SL -{profile.risk.stopLossRoe}% • {profile.risk.recommendedLeverage}x
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center bg-slate-950 p-1 rounded-lg border border-slate-800 gap-1">
          {HORIZON_ORDER.map((id) => {
            const p = HORIZON_PROFILES[id];
            const active = id === horizon;
            const st = ACCENT_STYLES[p.accent];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeHorizon(id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer ${
                  active ? st.activeBtn : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
                }`}
              >
                <HorizonIcon id={id} className="w-3.5 h-3.5" />
                <span>{isAr ? p.shortLabelAr : p.shortLabelEn}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Full intelligent command panel
  return (
    <div
      className={`bg-slate-900/90 border ${style.border} rounded-2xl p-4 sm:p-5 shadow-xl space-y-4`}
      dir={isAr ? 'rtl' : 'ltr'}
      id="smart-trading-horizon-panel"
    >
      {/* Header + 3-way selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className={`w-4.5 h-4.5 ${style.text}`} />
            <h3 className="text-sm font-black text-slate-100">
              {isAr ? 'محرك اختيار مدى التداول الذكي (Strategy Horizon Engine)' : 'Smart Trading Horizon Engine'}
            </h3>
            {hasCustom && (
              <span className="text-[9.5px] font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-amber-300 border border-amber-500/30">
                {isAr ? 'مُخصص' : 'Custom'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            {isAr ? profile.strategyNameAr : profile.strategyNameEn}
          </p>
        </div>

        <div className="grid grid-cols-3 bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1 shrink-0">
          {HORIZON_ORDER.map((id) => {
            const p = HORIZON_PROFILES[id];
            const active = id === horizon;
            const st = ACCENT_STYLES[p.accent];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeHorizon(id)}
                className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-3 py-2 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                  active ? st.activeBtn : 'text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                <HorizonIcon id={id} className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? p.labelAr : p.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Key metrics strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
          <div className="text-[10px] text-slate-500 flex items-center gap-1">
            <Layers className="w-3 h-3" />
            <span>{isAr ? 'الفريمات المعتمدة' : 'Timeframes'}</span>
          </div>
          <div className={`text-xs font-mono font-black mt-1 ${style.text}`}>
            {profile.timeframes.scannerLabel}
          </div>
        </div>

        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
          <div className="text-[10px] text-slate-500 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            <span>{isAr ? 'مدة الصفقة المتوقعة' : 'Expected Hold'}</span>
          </div>
          <div className="text-xs font-bold text-slate-200 mt-1">
            {isAr ? profile.holdWindowAr : profile.holdWindowEn}
          </div>
        </div>

        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
          <div className="text-[10px] text-slate-500 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span>{isAr ? 'الرافعة الموصى / الحد' : 'Rec. / Cap Lev'}</span>
          </div>
          <div className="text-xs font-mono font-black text-slate-100 mt-1">
            {profile.risk.recommendedLeverage}x <span className="text-slate-500 font-normal">/ {profile.risk.maxLeverageCap}x</span>
          </div>
        </div>

        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
          <div className="text-[10px] text-slate-500 flex items-center gap-1">
            <Target className="w-3 h-3 text-indigo-400" />
            <span>{isAr ? 'درجة الثقة للدخول' : 'Min AI Score'}</span>
          </div>
          <div className="text-xs font-mono font-black text-emerald-400 mt-1">
            ≥ {profile.filters.minScore}/100
          </div>
        </div>
      </div>

      {/* Stepped Targets (ROE%) & Live Price Plan */}
      <div className={`rounded-xl border ${style.border} ${style.softBg} p-3.5 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
            <Target className={`w-4 h-4 ${style.text}`} />
            {isAr
              ? `خطة الأهداف والحماية لـ ${activePair?.symbol || 'الصفقة'} (${profile.labelAr})`
              : `${activePair?.symbol || 'Trade'} Plan (${profile.labelEn})`}
          </span>

          <div className="flex items-center gap-1.5">
            <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setPlanDir('LONG')}
                className={`px-2 py-0.5 rounded cursor-pointer transition ${
                  planDir === 'LONG' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                LONG
              </button>
              <button
                type="button"
                onClick={() => setPlanDir('SHORT')}
                className={`px-2 py-0.5 rounded cursor-pointer transition ${
                  planDir === 'SHORT' ? 'bg-rose-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                SHORT
              </button>
            </div>
            {tradePlan && (
              <span className="text-[9.5px] font-mono text-slate-300 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                ATR {tradePlan.atrPct}%
              </span>
            )}
          </div>
        </div>

        {/* Entry / TP1 / TP2 / TP3 / SL cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-[11px] font-mono">
          <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2.5">
            <span className="text-[9.5px] text-slate-400 block font-sans">
              {isAr ? 'نطاق الدخول الأمثل' : 'Entry Zone'}
            </span>
            <span className="text-slate-100 font-bold block mt-0.5">
              {tradePlan ? `${fmtPrice(tradePlan.entryMin)} – ${fmtPrice(tradePlan.entryMax)}` : '—'}
            </span>
            {tradePlan && (
              <span className="text-[9px] text-slate-500 block mt-0.5">
                {isAr ? `الحالي: ${fmtPrice(tradePlan.currentPrice)}` : `Now: ${fmtPrice(tradePlan.currentPrice)}`}
              </span>
            )}
          </div>

          <div className="bg-emerald-950/25 border border-emerald-800/40 rounded-lg p-2.5">
            <span className="text-[9.5px] text-emerald-400 block font-sans font-bold">
              TP1 ({profile.risk.tp1AllocationPct}%)
            </span>
            <span className="text-emerald-300 font-black block mt-0.5">
              {tradePlan ? fmtPrice(tradePlan.targets[0].price) : `+${profile.risk.tp1Roe}% ROE`}
            </span>
            <span className="text-[9px] text-emerald-400/80 block mt-0.5">
              +{profile.risk.tp1Roe}% ROE {tradePlan ? `(+${tradePlan.targets[0].pct}%)` : ''}
            </span>
          </div>

          <div className="bg-emerald-950/35 border border-emerald-700/40 rounded-lg p-2.5">
            <span className="text-[9.5px] text-emerald-300 block font-sans font-bold">
              TP2 ({profile.risk.tp2AllocationPct}%)
            </span>
            <span className="text-emerald-200 font-black block mt-0.5">
              {tradePlan ? fmtPrice(tradePlan.targets[1].price) : `+${profile.risk.tp2Roe}% ROE`}
            </span>
            <span className="text-[9px] text-emerald-400/80 block mt-0.5">
              +{profile.risk.tp2Roe}% ROE {tradePlan ? `(+${tradePlan.targets[1].pct}%)` : ''}
            </span>
          </div>

          <div className="bg-emerald-950/45 border border-emerald-600/40 rounded-lg p-2.5">
            <span className="text-[9.5px] text-emerald-200 block font-sans font-bold">
              TP3 ({profile.risk.tp3AllocationPct}%)
            </span>
            <span className="text-emerald-100 font-black block mt-0.5">
              {tradePlan ? fmtPrice(tradePlan.targets[2].price) : `+${profile.risk.tp3Roe}% ROE`}
            </span>
            <span className="text-[9px] text-emerald-300/80 block mt-0.5">
              +{profile.risk.tp3Roe}% ROE {tradePlan ? `(+${tradePlan.targets[2].pct}%)` : ''}
            </span>
          </div>

          <div className="bg-rose-950/30 border border-rose-800/50 rounded-lg p-2.5 col-span-2 lg:col-span-1">
            <span className="text-[9.5px] text-rose-400 block font-sans font-bold">
              {isAr ? 'وقف الخسارة (SL)' : 'Stop Loss (SL)'}
            </span>
            <span className="text-rose-300 font-black block mt-0.5">
              {tradePlan ? fmtPrice(tradePlan.stopLoss.price) : `-${profile.risk.stopLossRoe}% ROE`}
            </span>
            <span className="text-[9px] text-rose-400/80 block mt-0.5">
              -{profile.risk.stopLossRoe}% ROE {tradePlan ? `(${tradePlan.stopLoss.pct}%)` : ''}
            </span>
          </div>
        </div>

        {/* Protection & Breakeven bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-300 pt-1 border-t border-slate-800/60">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              🛡️ {isAr ? 'حماية الدخول:' : 'Breakeven:'}{' '}
              <strong className="font-mono text-emerald-400">
                +{profile.risk.breakevenTriggerRoe}% → +{profile.risk.breakevenLockRoe}%
              </strong>
            </span>
            <span>
              📈 {isAr ? 'وقف متحرك:' : 'Trailing:'}{' '}
              <strong className="font-mono text-indigo-300">
                +{profile.risk.trailingTriggerRoe}% (-{profile.risk.trailingCallbackRoe}%)
              </strong>
            </span>
            {tradePlan && (
              <span>
                ⚖️ R:R (TP2): <strong className="font-mono text-amber-300">1:{tradePlan.riskRewardTp2}</strong>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Strategy rules + Action buttons */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <ul className="lg:col-span-8 space-y-1.5 text-[11px] text-slate-300 leading-relaxed">
          {(isAr ? profile.rulesAr : profile.rulesEn).map((rule, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${style.dot}`} />
              <span>{rule}</span>
            </li>
          ))}
        </ul>

        <div className="lg:col-span-4 flex flex-col gap-2">
          {onApplyPlanToTrade && (
            <button
              type="button"
              onClick={handleApply}
              className={`w-full py-2.5 px-3 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer ${
                appliedFlash ? 'bg-emerald-500 text-slate-950' : style.activeBtn
              }`}
            >
              {appliedFlash ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isAr ? 'تم تطبيق الضبط بنجاح!' : 'Strategy Applied!'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{isAr ? 'تطبيق الأهداف والإعدادات للبوت' : 'Apply Plan to Bot & Trade'}</span>
                </>
              )}
            </button>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowEditor((v) => !v)}
              className="flex-1 py-2 px-3 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{isAr ? 'تخصيص الأهداف والحماية' : 'Customize TP/SL'}</span>
              {showEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {hasCustom && (
              <button
                type="button"
                onClick={resetCurrentHorizon}
                className="py-2 px-2.5 bg-slate-950 hover:bg-rose-950/50 border border-slate-700 hover:border-rose-700 text-slate-300 hover:text-rose-300 rounded-xl transition cursor-pointer"
                title={isAr ? 'استعادة الإعدادات الذكية الافتراضية' : 'Reset to Smart Defaults'}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Expandable custom tuning drawer for the selected horizon */}
      {showEditor && (
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-200">
              {isAr
                ? `تعديل متقدم خاص بـ "${profile.labelAr}" (يُحفظ تلقائياً ويزامن بين الأجهزة)`
                : `Fine-tune "${profile.labelEn}" (Auto-saved & synced across devices)`}
            </span>
            <span className="text-[10px] font-mono text-slate-500">
              {isAr ? `الافتراضي: TP ${baseProfile.risk.tp1Roe}/${baseProfile.risk.tp2Roe}/${baseProfile.risk.tp3Roe}% | SL -${baseProfile.risk.stopLossRoe}%` : `Default: TP ${baseProfile.risk.tp1Roe}/${baseProfile.risk.tp2Roe}/${baseProfile.risk.tp3Roe}% | SL -${baseProfile.risk.stopLossRoe}%`}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            {[
              { key: 'tp1Roe' as const, label: 'TP1 ROE %', val: profile.risk.tp1Roe, min: 4, max: 200 },
              { key: 'tp2Roe' as const, label: 'TP2 ROE %', val: profile.risk.tp2Roe, min: 6, max: 350 },
              { key: 'tp3Roe' as const, label: 'TP3 ROE %', val: profile.risk.tp3Roe, min: 10, max: 600 },
              { key: 'stopLossRoe' as const, label: 'SL ROE %', val: profile.risk.stopLossRoe, min: 2, max: 45 },
              { key: 'leverage' as const, label: isAr ? `الرافعة (≤${profile.risk.maxLeverageCap})` : `Lev (≤${profile.risk.maxLeverageCap})`, val: profile.risk.recommendedLeverage, min: 1, max: profile.risk.maxLeverageCap },
              { key: 'trailingCallbackRoe' as const, label: isAr ? 'الوقف المتحرك %' : 'Trail %', val: profile.risk.trailingCallbackRoe, min: 1.5, max: 40 },
            ].map((field) => (
              <label key={field.key} className="space-y-1 block">
                <span className="text-[10px] text-slate-400 font-bold block">{field.label}</span>
                <input
                  type="number"
                  step="0.5"
                  min={field.min}
                  max={field.max}
                  value={field.val}
                  onChange={(e) => updateOverrideField(field.key, e.target.value)}
                  className={`w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono font-bold text-xs focus:outline-none ${style.ring}`}
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

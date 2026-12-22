/**
 * Unified Protection, Execution Guard & Live Performance Analytics Engine
 * Shared across Mobile App & Web Platform and synced two-way via Firestore.
 */

import { emitSettingsDirty } from './cloudSyncBus';
import { TradeOrder, FuturesPosition } from '../types';

export const PROTECTION_SETTINGS_STORAGE_KEY = 'almoharif_protection_settings_v1';
export const PROTECTION_SETTINGS_UPDATED_EVENT = 'almoharif:protection-settings-updated';

export interface ProtectionSettings {
  // Daily Drawdown Circuit Breaker
  drawdownGuardEnabled: boolean;
  maxDailyLossUsd: number;
  maxDailyLossPct: number;
  circuitBreakerTripped: boolean;
  circuitBreakerDate: string; // YYYY-MM-DD (UTC)
  circuitBreakerTrippedAt: number;
  circuitBreakerReasonAr: string;
  circuitBreakerReasonEn: string;

  // Smart Execution & Anti-Slippage + Global Trailing Stop
  slippageGuardEnabled: boolean;
  maxSlippagePct: number;
  globalTrailingEnabled: boolean;
  globalTrailingActivationPct: number;
  globalTrailingCallbackPct: number;
  mtfStrictMode: boolean;

  // External Telegram Whale Alert Channel
  telegramWhaleAlertsEnabled: boolean;
  telegramWhaleMinUsd: number;
  telegramWhaleCooldownSec: number;

  // 1. Economic News Filter (نظام تصفية الأخبار الاقتصادية)
  newsFilterEnabled: boolean;
  newsPreLockoutMin: number;
  newsPostCooldownMin: number;

  // 2. Technical Incident Circuit Breaker (نظام الحماية من الأخطاء الفنية)
  techBreakerEnabled: boolean;
  techMaxLatencyMs: number;
  techConsecutiveErrorThreshold: number;

  // 3. Auto-Hedging (ميزة التحوط التلقائي)
  autoHedgeEnabled: boolean;
  autoHedgeTriggerLossPct: number;
  autoHedgeRatioPct: number;

  // 4. Profit Compounding (إعادة استثمار الأرباح)
  autoCompoundingEnabled: boolean;
  compoundingRatePct: number;

  // 5. Dynamic Position Sizing (التداول الديناميكي المبني على تقلبات السوق)
  dynamicSizingEnabled: boolean;
  dynamicMinScale: number;
  dynamicMaxScale: number;
}

export const getUtcDateKey = (): string => new Date().toISOString().slice(0, 10);

export const DEFAULT_PROTECTION_SETTINGS: ProtectionSettings = {
  drawdownGuardEnabled: true,
  maxDailyLossUsd: 250,
  maxDailyLossPct: 5,
  circuitBreakerTripped: false,
  circuitBreakerDate: getUtcDateKey(),
  circuitBreakerTrippedAt: 0,
  circuitBreakerReasonAr: '',
  circuitBreakerReasonEn: '',

  slippageGuardEnabled: true,
  maxSlippagePct: 0.45,
  globalTrailingEnabled: true,
  globalTrailingActivationPct: 2.5,
  globalTrailingCallbackPct: 1.2,
  mtfStrictMode: true,

  telegramWhaleAlertsEnabled: true,
  telegramWhaleMinUsd: 500000,
  telegramWhaleCooldownSec: 60,

  newsFilterEnabled: true,
  newsPreLockoutMin: 30,
  newsPostCooldownMin: 30,

  techBreakerEnabled: true,
  techMaxLatencyMs: 1500,
  techConsecutiveErrorThreshold: 3,

  autoHedgeEnabled: true,
  autoHedgeTriggerLossPct: -5.0,
  autoHedgeRatioPct: 75,

  autoCompoundingEnabled: true,
  compoundingRatePct: 50,

  dynamicSizingEnabled: true,
  dynamicMinScale: 0.45,
  dynamicMaxScale: 1.35,
};

function sanitizeSettings(raw: any): ProtectionSettings {
  const today = getUtcDateKey();
  const s = raw && typeof raw === 'object' ? raw : {};
  const isSameDay = s.circuitBreakerDate === today;
  const clampNum = (v: any, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    drawdownGuardEnabled:
      typeof s.drawdownGuardEnabled === 'boolean'
        ? s.drawdownGuardEnabled
        : DEFAULT_PROTECTION_SETTINGS.drawdownGuardEnabled,
    maxDailyLossUsd: clampNum(s.maxDailyLossUsd, 10, 1000000, DEFAULT_PROTECTION_SETTINGS.maxDailyLossUsd),
    maxDailyLossPct: clampNum(s.maxDailyLossPct, 0.5, 50, DEFAULT_PROTECTION_SETTINGS.maxDailyLossPct),
    // Automatically clear yesterday's circuit breaker trip on a new UTC trading day
    circuitBreakerTripped: isSameDay ? s.circuitBreakerTripped === true : false,
    circuitBreakerDate: today,
    circuitBreakerTrippedAt: isSameDay ? Number(s.circuitBreakerTrippedAt || 0) : 0,
    circuitBreakerReasonAr: isSameDay && typeof s.circuitBreakerReasonAr === 'string' ? s.circuitBreakerReasonAr : '',
    circuitBreakerReasonEn: isSameDay && typeof s.circuitBreakerReasonEn === 'string' ? s.circuitBreakerReasonEn : '',

    slippageGuardEnabled:
      typeof s.slippageGuardEnabled === 'boolean'
        ? s.slippageGuardEnabled
        : DEFAULT_PROTECTION_SETTINGS.slippageGuardEnabled,
    maxSlippagePct: clampNum(s.maxSlippagePct, 0.05, 5, DEFAULT_PROTECTION_SETTINGS.maxSlippagePct),
    globalTrailingEnabled:
      typeof s.globalTrailingEnabled === 'boolean'
        ? s.globalTrailingEnabled
        : DEFAULT_PROTECTION_SETTINGS.globalTrailingEnabled,
    globalTrailingActivationPct: clampNum(
      s.globalTrailingActivationPct,
      0.2,
      20,
      DEFAULT_PROTECTION_SETTINGS.globalTrailingActivationPct,
    ),
    globalTrailingCallbackPct: clampNum(
      s.globalTrailingCallbackPct,
      0.1,
      10,
      DEFAULT_PROTECTION_SETTINGS.globalTrailingCallbackPct,
    ),
    mtfStrictMode:
      typeof s.mtfStrictMode === 'boolean'
        ? s.mtfStrictMode
        : DEFAULT_PROTECTION_SETTINGS.mtfStrictMode,

    telegramWhaleAlertsEnabled:
      typeof s.telegramWhaleAlertsEnabled === 'boolean'
        ? s.telegramWhaleAlertsEnabled
        : DEFAULT_PROTECTION_SETTINGS.telegramWhaleAlertsEnabled,
    telegramWhaleMinUsd: clampNum(
      s.telegramWhaleMinUsd,
      100000,
      50000000,
      DEFAULT_PROTECTION_SETTINGS.telegramWhaleMinUsd,
    ),
    telegramWhaleCooldownSec: clampNum(
      s.telegramWhaleCooldownSec,
      15,
      3600,
      DEFAULT_PROTECTION_SETTINGS.telegramWhaleCooldownSec,
    ),

    newsFilterEnabled:
      typeof s.newsFilterEnabled === 'boolean'
        ? s.newsFilterEnabled
        : DEFAULT_PROTECTION_SETTINGS.newsFilterEnabled,
    newsPreLockoutMin: clampNum(s.newsPreLockoutMin, 5, 180, DEFAULT_PROTECTION_SETTINGS.newsPreLockoutMin),
    newsPostCooldownMin: clampNum(s.newsPostCooldownMin, 5, 180, DEFAULT_PROTECTION_SETTINGS.newsPostCooldownMin),

    techBreakerEnabled:
      typeof s.techBreakerEnabled === 'boolean'
        ? s.techBreakerEnabled
        : DEFAULT_PROTECTION_SETTINGS.techBreakerEnabled,
    techMaxLatencyMs: clampNum(s.techMaxLatencyMs, 300, 5000, DEFAULT_PROTECTION_SETTINGS.techMaxLatencyMs),
    techConsecutiveErrorThreshold: clampNum(
      s.techConsecutiveErrorThreshold,
      2,
      10,
      DEFAULT_PROTECTION_SETTINGS.techConsecutiveErrorThreshold,
    ),

    autoHedgeEnabled:
      typeof s.autoHedgeEnabled === 'boolean'
        ? s.autoHedgeEnabled
        : DEFAULT_PROTECTION_SETTINGS.autoHedgeEnabled,
    autoHedgeTriggerLossPct: clampNum(
      s.autoHedgeTriggerLossPct,
      -25,
      -1,
      DEFAULT_PROTECTION_SETTINGS.autoHedgeTriggerLossPct,
    ),
    autoHedgeRatioPct: clampNum(s.autoHedgeRatioPct, 25, 100, DEFAULT_PROTECTION_SETTINGS.autoHedgeRatioPct),

    autoCompoundingEnabled:
      typeof s.autoCompoundingEnabled === 'boolean'
        ? s.autoCompoundingEnabled
        : DEFAULT_PROTECTION_SETTINGS.autoCompoundingEnabled,
    compoundingRatePct: clampNum(s.compoundingRatePct, 10, 100, DEFAULT_PROTECTION_SETTINGS.compoundingRatePct),

    dynamicSizingEnabled:
      typeof s.dynamicSizingEnabled === 'boolean'
        ? s.dynamicSizingEnabled
        : DEFAULT_PROTECTION_SETTINGS.dynamicSizingEnabled,
    dynamicMinScale: clampNum(s.dynamicMinScale, 0.2, 0.8, DEFAULT_PROTECTION_SETTINGS.dynamicMinScale),
    dynamicMaxScale: clampNum(s.dynamicMaxScale, 1.0, 2.0, DEFAULT_PROTECTION_SETTINGS.dynamicMaxScale),
  };
}

export function loadProtectionSettings(): ProtectionSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_PROTECTION_SETTINGS };
  try {
    const raw = window.localStorage.getItem(PROTECTION_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROTECTION_SETTINGS };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PROTECTION_SETTINGS };
  }
}

export function saveProtectionSettings(
  next: Partial<ProtectionSettings>,
  options?: { fromCloud?: boolean },
): ProtectionSettings {
  const merged = sanitizeSettings({
    ...loadProtectionSettings(),
    ...next,
    circuitBreakerDate: next.circuitBreakerDate || getUtcDateKey(),
  });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PROTECTION_SETTINGS_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(
        new CustomEvent(PROTECTION_SETTINGS_UPDATED_EVENT, {
          detail: { settings: merged, fromCloud: options?.fromCloud === true },
        }),
      );
      if (!options?.fromCloud) {
        emitSettingsDirty();
      }
    } catch {
      // ignore storage quota errors
    }
  }
  return merged;
}

export function evaluateSlippageProtection(
  expectedPrice: number,
  livePrice: number,
  side: 'BUY' | 'SELL',
  settings?: ProtectionSettings,
): { allowed: boolean; slippagePct: number; reasonAr?: string; reasonEn?: string } {
  const cfg = settings || loadProtectionSettings();
  if (!cfg.slippageGuardEnabled) return { allowed: true, slippagePct: 0 };
  if (!(expectedPrice > 0) || !(livePrice > 0)) return { allowed: true, slippagePct: 0 };

  // Adverse slippage is positive when buying above expected or selling below expected
  const adversePct =
    side === 'BUY'
      ? ((livePrice - expectedPrice) / expectedPrice) * 100
      : ((expectedPrice - livePrice) / expectedPrice) * 100;

  if (adversePct > cfg.maxSlippagePct) {
    return {
      allowed: false,
      slippagePct: adversePct,
      reasonAr: `🛡️ حارس الانزلاق السعري منع تنفيذ ${side === 'BUY' ? 'الشراء' : 'البيع'}: انحراف السعر ${adversePct.toFixed(2)}% يتجاوز الحد الآمن (${cfg.maxSlippagePct}%).`,
      reasonEn: `🛡️ Slippage guard blocked ${side}: adverse drift ${adversePct.toFixed(2)}% exceeds max limit (${cfg.maxSlippagePct}%).`,
    };
  }
  return { allowed: true, slippagePct: Math.max(0, adversePct) };
}

export function evaluateAdaptiveTrailingStop(params: {
  side: 'BUY' | 'SELL';
  entryPrice: number;
  peakPrice: number;
  currentPrice: number;
  activationPct: number;
  callbackPct: number;
}): { activated: boolean; triggered: boolean; gainPct: number; retracePct: number; stopPrice: number } {
  const { side, entryPrice, peakPrice, currentPrice, activationPct, callbackPct } = params;
  if (!(entryPrice > 0) || !(currentPrice > 0) || !(peakPrice > 0)) {
    return { activated: false, triggered: false, gainPct: 0, retracePct: 0, stopPrice: 0 };
  }
  if (side === 'BUY') {
    const bestPeak = Math.max(peakPrice, currentPrice);
    const peakGainPct = ((bestPeak - entryPrice) / entryPrice) * 100;
    const activated = peakGainPct >= activationPct;
    const retracePct = bestPeak > 0 ? ((bestPeak - currentPrice) / bestPeak) * 100 : 0;
    const stopPrice = bestPeak * (1 - callbackPct / 100);
    return {
      activated,
      triggered: activated && retracePct >= callbackPct,
      gainPct: peakGainPct,
      retracePct,
      stopPrice,
    };
  } else {
    const bestLow = Math.min(peakPrice, currentPrice);
    const peakGainPct = ((entryPrice - bestLow) / entryPrice) * 100;
    const activated = peakGainPct >= activationPct;
    const retracePct = bestLow > 0 ? ((currentPrice - bestLow) / bestLow) * 100 : 0;
    const stopPrice = bestLow * (1 + callbackPct / 100);
    return {
      activated,
      triggered: activated && retracePct >= callbackPct,
      gainPct: peakGainPct,
      retracePct,
      stopPrice,
    };
  }
}

export interface LivePerformanceMetrics {
  todayPnlUsd: number;
  todayLossUsd: number;
  todayLossPct: number;
  totalRealizedPnlUsd: number;
  unrealizedPnlUsd: number;
  winCount: number;
  lossCount: number;
  totalClosedTrades: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  equityCurve: Array<{ label: string; pnl: number; tradeNum: number }>;
}

export function computeLivePerformanceMetrics(
  orders: TradeOrder[],
  futuresPositions: FuturesPosition[],
  totalEquityUsdt: number,
  closedNotifications?: Array<{ id?: string; symbol?: string; profit?: number; timestamp?: number; aiExplanationAr?: string; aiExplanationEn?: string }>,
): LivePerformanceMetrics {
  const todayKey = getUtcDateKey();
  let todayPnlUsd = 0;
  let totalRealizedPnlUsd = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winCount = 0;
  let lossCount = 0;

  type PnlEvent = { timestamp: number; pnl: number; key: string };
  const events: PnlEvent[] = [];

  (orders || []).forEach((o) => {
    if (!o) return;
    const rawPnl =
      typeof (o as any).profit === 'number'
        ? (o as any).profit
        : typeof (o as any).realizedPnl === 'number'
          ? (o as any).realizedPnl
          : NaN;
    if (Number.isFinite(rawPnl) && rawPnl !== 0) {
      const ts = Number(o.timestamp || Date.now());
      events.push({ timestamp: ts, pnl: rawPnl, key: `${o.symbol || ''}:${Math.floor(ts / 5000)}:${rawPnl.toFixed(2)}` });
    }
  });

  // Include closed Futures & Spot trade results recorded in notificationsHistory (deduplicating against orders)
  const seenKeys = new Set(events.map((e) => e.key));
  (closedNotifications || []).forEach((n) => {
    if (!n || typeof n.profit !== 'number' || !Number.isFinite(n.profit) || n.profit === 0) return;
    const ts = Number(n.timestamp || Date.now());
    const key = `${n.symbol || ''}:${Math.floor(ts / 5000)}:${n.profit.toFixed(2)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    events.push({ timestamp: ts, pnl: n.profit, key });
  });

  events.sort((a, b) => a.timestamp - b.timestamp);

  let runningPnl = 0;
  let peakPnl = 0;
  let maxDrawdownUsd = 0;
  const equityCurve: Array<{ label: string; pnl: number; tradeNum: number }> = [
    { label: '0', pnl: 0, tradeNum: 0 },
  ];

  events.forEach((ev, idx) => {
    const pnl = ev.pnl;
    totalRealizedPnlUsd += pnl;
    const orderDay = new Date(ev.timestamp).toISOString().slice(0, 10);
    if (orderDay === todayKey) {
      todayPnlUsd += pnl;
    }
    if (pnl > 0) {
      winCount += 1;
      grossProfit += pnl;
    } else if (pnl < 0) {
      lossCount += 1;
      grossLoss += Math.abs(pnl);
    }

    runningPnl += pnl;
    if (runningPnl > peakPnl) peakPnl = runningPnl;
    const dd = peakPnl - runningPnl;
    if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;

    const dt = new Date(ev.timestamp);
    equityCurve.push({
      label: `${dt.getMonth() + 1}/${dt.getDate()}`,
      pnl: Number(runningPnl.toFixed(2)),
      tradeNum: idx + 1,
    });
  });

  const unrealizedPnlUsd = (futuresPositions || []).reduce(
    (sum, p) => sum + (Number.isFinite(Number(p.unrealizedPnl)) ? Number(p.unrealizedPnl) : 0),
    0,
  );

  const totalClosedTrades = winCount + lossCount;
  const winRatePct = totalClosedTrades > 0 ? (winCount / totalClosedTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
  const safeEquity = Math.max(totalEquityUsdt, 1);
  const todayLossUsd = Math.max(0, -todayPnlUsd);
  const todayLossPct = (todayLossUsd / safeEquity) * 100;
  const maxDrawdownPct = (maxDrawdownUsd / Math.max(safeEquity, peakPnl + safeEquity)) * 100;

  return {
    todayPnlUsd,
    todayLossUsd,
    todayLossPct,
    totalRealizedPnlUsd,
    unrealizedPnlUsd,
    winCount,
    lossCount,
    totalClosedTrades,
    winRatePct,
    profitFactor,
    maxDrawdownPct,
    equityCurve: equityCurve.slice(-30),
  };
}

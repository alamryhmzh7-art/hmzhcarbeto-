/**
 * Auto-Hedging Engine (ميزة التحوط التلقائي)
 * Automatically opens inverse counter-positions when market risk surges or open positions
 * experience sharp adverse drawdowns, neutralizing downside without premature liquidation.
 */

import { FuturesPosition, TradeOrder } from '../types';

export interface AutoHedgeSettings {
  enabled: boolean;
  triggerLossPct: number; // e.g. -5.0% unrealized ROE triggers hedge
  hedgeRatioPct: number; // e.g. 50% or 100% (Delta neutral)
  maxHedgePositions: number; // Max concurrent hedge positions (e.g. 2)
  autoUnwindEnabled: boolean; // Auto-close hedge when market recovers
  unwindGainPct: number; // Profit on hedge to start scaling out (e.g. +3.0%)
}

export const DEFAULT_AUTO_HEDGE_SETTINGS: AutoHedgeSettings = {
  enabled: true,
  triggerLossPct: -5.0,
  hedgeRatioPct: 75,
  maxHedgePositions: 2,
  autoUnwindEnabled: true,
  unwindGainPct: 3.5,
};

export const AUTO_HEDGE_STORAGE_KEY = 'almoharif_auto_hedge_v1';

export interface ActiveHedgeRelation {
  id: string;
  parentPositionId: string;
  symbol: string;
  parentSide: 'LONG' | 'SHORT';
  hedgeSide: 'LONG' | 'SHORT';
  hedgeAmount: number;
  hedgeEntryPrice: number;
  hedgeRatio: number;
  status: 'ACTIVE' | 'UNWOUND';
  createdAt: number;
  unrealizedPnl: number;
  protectedMarginUsdt: number;
}

export function loadAutoHedgeSettings(): AutoHedgeSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AUTO_HEDGE_SETTINGS };
  try {
    const raw = localStorage.getItem(AUTO_HEDGE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUTO_HEDGE_SETTINGS };
    const p = JSON.parse(raw);
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_AUTO_HEDGE_SETTINGS.enabled,
      triggerLossPct: Math.min(-1, Math.max(-25, Number(p.triggerLossPct) || -5.0)),
      hedgeRatioPct: Math.min(100, Math.max(25, Number(p.hedgeRatioPct) || 75)),
      maxHedgePositions: Math.min(5, Math.max(1, Number(p.maxHedgePositions) || 2)),
      autoUnwindEnabled: p.autoUnwindEnabled !== false,
      unwindGainPct: Math.min(20, Math.max(1, Number(p.unwindGainPct) || 3.5)),
    };
  } catch {
    return { ...DEFAULT_AUTO_HEDGE_SETTINGS };
  }
}

export function saveAutoHedgeSettings(next: Partial<AutoHedgeSettings>): AutoHedgeSettings {
  const current = loadAutoHedgeSettings();
  const merged = { ...current, ...next };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(AUTO_HEDGE_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }
  }
  return merged;
}

export interface HedgeRecommendation {
  shouldHedge: boolean;
  targetPosition: FuturesPosition | null;
  counterSide: 'BUY' | 'SELL';
  counterPositionSide: 'LONG' | 'SHORT';
  recommendedAmount: number;
  recommendedMarginUsdt: number;
  reasonAr: string;
  reasonEn: string;
}

/**
 * Evaluates active Futures positions against auto-hedge criteria
 */
export function evaluatePositionForAutoHedge(
  position: FuturesPosition,
  settings: AutoHedgeSettings,
  existingHedgeSymbols: Set<string> = new Set(),
): HedgeRecommendation {
  if (!settings.enabled || !position) {
    return {
      shouldHedge: false,
      targetPosition: null,
      counterSide: 'BUY',
      counterPositionSide: 'LONG',
      recommendedAmount: 0,
      recommendedMarginUsdt: 0,
      reasonAr: '',
      reasonEn: '',
    };
  }

  // Check if symbol already has an active counter-hedge to avoid infinite hedge looping
  if (existingHedgeSymbols.has(position.symbol)) {
    return {
      shouldHedge: false,
      targetPosition: null,
      counterSide: 'BUY',
      counterPositionSide: 'LONG',
      recommendedAmount: 0,
      recommendedMarginUsdt: 0,
      reasonAr: '',
      reasonEn: '',
    };
  }

  const roe = Number(position.unrealizedPnlPercent || 0);
  const isDrawdownBreached = roe <= settings.triggerLossPct;

  if (isDrawdownBreached) {
    const parentSideIsLong = position.side === 'LONG' || (position as any).side === 'BUY';
    const counterPositionSide: 'LONG' | 'SHORT' = parentSideIsLong ? 'SHORT' : 'LONG';
    const counterSide: 'BUY' | 'SELL' = parentSideIsLong ? 'SELL' : 'BUY';

    const ratio = Math.max(0.25, Math.min(1.0, settings.hedgeRatioPct / 100));
    const recommendedAmount = Number((position.amount * ratio).toFixed(4));
    const positionMargin = Number(position.margin || (position.entryPrice * position.amount) / (position.leverage || 1));
    const recommendedMarginUsdt = Number((positionMargin * ratio).toFixed(2));

    return {
      shouldHedge: true,
      targetPosition: position,
      counterSide,
      counterPositionSide,
      recommendedAmount,
      recommendedMarginUsdt,
      reasonAr: `🛡️ [تحوط تلقائي] تراجع المركز (${position.symbol} ${position.side}) إلى ${roe.toFixed(2)}% (تجاوز حد ${settings.triggerLossPct}%). فتح صفقة تحوط معاكسة ${counterPositionSide} بنسبة ${settings.hedgeRatioPct}% لحماية الهامش.`,
      reasonEn: `🛡️ [Auto-Hedge] Position (${position.symbol} ${position.side}) drawdown reached ${roe.toFixed(2)}% (threshold ${settings.triggerLossPct}%). Opening inverse ${counterPositionSide} hedge (${settings.hedgeRatioPct}%) to protect margin.`,
    };
  }

  return {
    shouldHedge: false,
    targetPosition: null,
    counterSide: 'BUY',
    counterPositionSide: 'LONG',
    recommendedAmount: 0,
    recommendedMarginUsdt: 0,
    reasonAr: '',
    reasonEn: '',
  };
}

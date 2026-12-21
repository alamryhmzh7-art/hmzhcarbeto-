import { AdvisorTargetPlan } from '../types';

export const ADVISOR_TARGETS_STORAGE_KEY = 'almoharif_advisor_targets_v1';
export const ADVISOR_TARGET_UPDATED_EVENT = 'almoharif:advisor-target-updated';
export const ADVISOR_TARGET_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function normalizeAdvisorKey(symbol: string): string {
  return String(symbol || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function formatAdvisorPrice(price: number, refPrice?: number): string {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return '0';
  const ref = Number(refPrice) > 0 ? Number(refPrice) : p;
  if (ref >= 1000) return p.toFixed(2);
  if (ref >= 1) return p.toFixed(4);
  if (ref >= 0.01) return p.toFixed(5);
  return p.toFixed(6);
}

export function loadAdvisorTargets(): Record<string, AdvisorTargetPlan> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ADVISOR_TARGETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, AdvisorTargetPlan> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const plan = val as AdvisorTargetPlan;
      if (
        plan &&
        typeof plan.tp1 === 'number' &&
        plan.tp1 > 0 &&
        typeof plan.stopLoss === 'number' &&
        plan.stopLoss > 0 &&
        typeof plan.updatedAt === 'number' &&
        now - plan.updatedAt < ADVISOR_TARGET_TTL_MS
      ) {
        cleaned[normalizeAdvisorKey(key || plan.cleanSymbol || plan.symbol)] = plan;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function getAdvisorTarget(
  symbol: string,
  expectedSide?: 'BUY' | 'SELL'
): AdvisorTargetPlan | null {
  const key = normalizeAdvisorKey(symbol);
  if (!key) return null;
  const all = loadAdvisorTargets();
  const plan = all[key];
  if (!plan) return null;
  if (expectedSide && plan.side !== expectedSide) return null;
  return plan;
}

export function saveAdvisorTarget(plan: AdvisorTargetPlan): void {
  if (typeof window === 'undefined' || !plan) return;
  const key = normalizeAdvisorKey(plan.cleanSymbol || plan.symbol);
  if (!key || !(plan.tp1 > 0) || !(plan.stopLoss > 0)) return;
  try {
    const all = loadAdvisorTargets();
    const existing = all[key];
    // Do not let a passive pre-trade gate plan overwrite a fresher explicit Gemini analysis plan for the same side
    if (
      plan.source === 'SMART_ADVISOR_GATE' &&
      existing &&
      existing.source === 'GEMINI_ANALYSIS' &&
      existing.side === plan.side &&
      Date.now() - existing.updatedAt < 6 * 60 * 60 * 1000
    ) {
      return;
    }
    all[key] = {
      ...plan,
      cleanSymbol: key,
      updatedAt: plan.updatedAt || Date.now(),
    };
    window.localStorage.setItem(ADVISOR_TARGETS_STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(
      new CustomEvent(ADVISOR_TARGET_UPDATED_EVENT, { detail: { symbol: plan.symbol, cleanSymbol: key, plan: all[key] } })
    );
  } catch {
    // ignore quota errors
  }
}

export function removeAdvisorTarget(symbol: string): void {
  if (typeof window === 'undefined') return;
  const key = normalizeAdvisorKey(symbol);
  if (!key) return;
  try {
    const all = loadAdvisorTargets();
    if (!all[key]) return;
    delete all[key];
    window.localStorage.setItem(ADVISOR_TARGETS_STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(
      new CustomEvent(ADVISOR_TARGET_UPDATED_EVENT, { detail: { symbol, cleanSymbol: key, plan: null } })
    );
  } catch {
    // ignore quota errors
  }
}

export function isPlanPriceValidForSide(
  plan: AdvisorTargetPlan | null | undefined,
  side: 'BUY' | 'SELL',
  currentPrice: number
): boolean {
  if (!plan || plan.side !== side || !(currentPrice > 0)) return false;
  if (!(plan.tp1 > 0) || !(plan.stopLoss > 0)) return false;
  if (side === 'BUY') {
    return plan.tp1 > currentPrice * 1.0005 && plan.stopLoss < currentPrice * 0.9995;
  }
  return plan.tp1 < currentPrice * 0.9995 && plan.stopLoss > currentPrice * 1.0005;
}

export interface FuturesPositionAdvisorTarget {
  symbol: string;
  cleanSymbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  step: 1 | 2 | 3;
  source: 'GEMINI_ANALYSIS' | 'SMART_ADVISOR_GATE';
  horizon?: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';
  updatedAt: number;
}

const FUTURES_POS_TARGETS_KEY = 'almoharif_futures_pos_targets_v1';

function futuresPosTargetKey(symbol: string, side: 'LONG' | 'SHORT'): string {
  return `${normalizeAdvisorKey(symbol)}:${side}`;
}

export function loadFuturesPositionTargets(): Record<string, FuturesPositionAdvisorTarget> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FUTURES_POS_TARGETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getFuturesPositionTargets(
  symbol: string,
  side: 'LONG' | 'SHORT'
): FuturesPositionAdvisorTarget | null {
  const all = loadFuturesPositionTargets();
  return all[futuresPosTargetKey(symbol, side)] || null;
}

export function saveFuturesPositionTargets(target: FuturesPositionAdvisorTarget): void {
  if (typeof window === 'undefined' || !target?.symbol) return;
  try {
    const all = loadFuturesPositionTargets();
    const key = futuresPosTargetKey(target.symbol, target.side);
    all[key] = {
      ...target,
      cleanSymbol: normalizeAdvisorKey(target.symbol),
      updatedAt: target.updatedAt || Date.now(),
    };
    window.localStorage.setItem(FUTURES_POS_TARGETS_KEY, JSON.stringify(all));
  } catch {
    // ignore quota errors
  }
}

export function removeFuturesPositionTargets(symbol: string, side: 'LONG' | 'SHORT'): void {
  if (typeof window === 'undefined' || !symbol) return;
  try {
    const all = loadFuturesPositionTargets();
    const key = futuresPosTargetKey(symbol, side);
    if (!all[key]) return;
    delete all[key];
    window.localStorage.setItem(FUTURES_POS_TARGETS_KEY, JSON.stringify(all));
  } catch {
    // ignore quota errors
  }
}

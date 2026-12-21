/**
 * Dynamic Position Sizing Engine (التداول الديناميكي المبني على تقلبات السوق)
 * Dynamically scales trade position sizing according to live market volatility:
 * - Downscales position size (0.4x - 0.7x) during extreme market volatility to protect equity.
 * - Upscales position size (1.1x - 1.4x) during calm, high-confluence trending markets for optimal capital velocity.
 */

import { MarketPair } from '../types';

export interface DynamicSizingSettings {
  enabled: boolean;
  minScaleFactor: number; // e.g. 0.40x (at peak volatility)
  maxScaleFactor: number; // e.g. 1.35x (at calm confluence)
  baselineVolatilityPct: number; // Standard expected 24h spread, e.g. 4.0%
  highVolatilityThresholdPct: number; // High volatility threshold, e.g. 8.0%
  useAtrAdjustment: boolean;
}

export const DEFAULT_DYNAMIC_SIZING_SETTINGS: DynamicSizingSettings = {
  enabled: true,
  minScaleFactor: 0.45,
  maxScaleFactor: 1.35,
  baselineVolatilityPct: 4.5,
  highVolatilityThresholdPct: 8.5,
  useAtrAdjustment: true,
};

export const DYNAMIC_SIZING_STORAGE_KEY = 'almoharif_dynamic_sizing_v1';

export function loadDynamicSizingSettings(): DynamicSizingSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_DYNAMIC_SIZING_SETTINGS };
  try {
    const raw = localStorage.getItem(DYNAMIC_SIZING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DYNAMIC_SIZING_SETTINGS };
    const p = JSON.parse(raw);
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_DYNAMIC_SIZING_SETTINGS.enabled,
      minScaleFactor: Math.min(0.8, Math.max(0.2, Number(p.minScaleFactor) || 0.45)),
      maxScaleFactor: Math.min(2.0, Math.max(1.0, Number(p.maxScaleFactor) || 1.35)),
      baselineVolatilityPct: Math.max(1.0, Number(p.baselineVolatilityPct) || 4.5),
      highVolatilityThresholdPct: Math.max(3.0, Number(p.highVolatilityThresholdPct) || 8.5),
      useAtrAdjustment: p.useAtrAdjustment !== false,
    };
  } catch {
    return { ...DEFAULT_DYNAMIC_SIZING_SETTINGS };
  }
}

export function saveDynamicSizingSettings(
  next: Partial<DynamicSizingSettings>,
): DynamicSizingSettings {
  const current = loadDynamicSizingSettings();
  const merged = { ...current, ...next };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(DYNAMIC_SIZING_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent('almoharif:dynamic-sizing-updated', { detail: merged }));
    } catch {
      // ignore
    }
  }
  return merged;
}

export interface DynamicSizingResult {
  multiplier: number;
  originalAmount: number;
  adjustedAmount: number;
  volatilityPct: number;
  riskCategory: 'LOW_VOLATILITY' | 'NORMAL' | 'HIGH_VOLATILITY' | 'EXTREME_VOLATILITY';
  labelAr: string;
  labelEn: string;
  explanationAr: string;
  explanationEn: string;
}

/**
 * Calculates dynamic size adjustment based on market volatility
 */
export function calculateDynamicPositionSize(
  baseAmount: number,
  pair: MarketPair | undefined | null,
  settings: DynamicSizingSettings,
): DynamicSizingResult {
  if (!settings.enabled || !(baseAmount > 0) || !pair) {
    return {
      multiplier: 1.0,
      originalAmount: baseAmount,
      adjustedAmount: baseAmount,
      volatilityPct: 0,
      riskCategory: 'NORMAL',
      labelAr: 'حجم عادي (1.0x)',
      labelEn: 'Standard Size (1.0x)',
      explanationAr: 'التداول الديناميكي معطّل، يتم استخدام الحجم الأساسي.',
      explanationEn: 'Dynamic sizing is disabled, using standard base size.',
    };
  }

  // Calculate 24h spread volatility: (High - Low) / CurrentPrice
  const high = Number(pair.high24h || pair.currentPrice);
  const low = Number(pair.low24h || pair.currentPrice);
  const current = Number(pair.currentPrice || 1);
  const spreadPct = current > 0 ? ((high - low) / current) * 100 : Math.abs(pair.change24h || 3);
  const volPct = Math.max(0.5, spreadPct);

  let multiplier = 1.0;
  let riskCategory: 'LOW_VOLATILITY' | 'NORMAL' | 'HIGH_VOLATILITY' | 'EXTREME_VOLATILITY' = 'NORMAL';

  if (volPct <= settings.baselineVolatilityPct * 0.7) {
    // Low volatility, stable market -> scale up within safety cap
    multiplier = settings.maxScaleFactor;
    riskCategory = 'LOW_VOLATILITY';
  } else if (volPct >= settings.highVolatilityThresholdPct * 1.5) {
    // Extreme volatility -> scale down to minimum
    multiplier = settings.minScaleFactor;
    riskCategory = 'EXTREME_VOLATILITY';
  } else if (volPct >= settings.highVolatilityThresholdPct) {
    // High volatility -> downscale
    const range = (settings.highVolatilityThresholdPct * 1.5) - settings.highVolatilityThresholdPct;
    const progress = Math.min(1, Math.max(0, (volPct - settings.highVolatilityThresholdPct) / range));
    multiplier = 0.75 - progress * (0.75 - settings.minScaleFactor);
    riskCategory = 'HIGH_VOLATILITY';
  } else {
    // Normal moderate volatility -> interpolate between maxScaleFactor and 0.85
    const range = settings.highVolatilityThresholdPct - (settings.baselineVolatilityPct * 0.7);
    const progress = Math.min(1, Math.max(0, (volPct - (settings.baselineVolatilityPct * 0.7)) / range));
    multiplier = settings.maxScaleFactor - progress * (settings.maxScaleFactor - 0.85);
    riskCategory = 'NORMAL';
  }

  multiplier = parseFloat(Math.min(settings.maxScaleFactor, Math.max(settings.minScaleFactor, multiplier)).toFixed(2));
  const adjustedAmount = parseFloat((baseAmount * multiplier).toFixed(4));

  const labelsAr = {
    LOW_VOLATILITY: `سوق هادئ ومؤكد (${multiplier}x 🚀)`,
    NORMAL: `تقلبات طبيعية (${multiplier}x ⚖️)`,
    HIGH_VOLATILITY: `تقلبات مرتفعة (${multiplier}x ⚠️)`,
    EXTREME_VOLATILITY: `تقلبات عاصفة (${multiplier}x 🛑)`,
  };

  const labelsEn = {
    LOW_VOLATILITY: `Calm & Confirmed (${multiplier}x 🚀)`,
    NORMAL: `Normal Volatility (${multiplier}x ⚖️)`,
    HIGH_VOLATILITY: `High Volatility (${multiplier}x ⚠️)`,
    EXTREME_VOLATILITY: `Extreme Volatility (${multiplier}x 🛑)`,
  };

  const expAr = `تم قياس تذبذب ${pair.symbol} بـ ${volPct.toFixed(1)}%. تم تعديل حجم الصفقة ديناميكياً من ${baseAmount} إلى ${adjustedAmount} (${multiplier}x) للتحكم الدقيق في المخاطرة.`;
  const expEn = `Measured ${pair.symbol} volatility at ${volPct.toFixed(1)}%. Dynamically scaled order size from ${baseAmount} to ${adjustedAmount} (${multiplier}x) for tight risk control.`;

  return {
    multiplier,
    originalAmount: baseAmount,
    adjustedAmount,
    volatilityPct: volPct,
    riskCategory,
    labelAr: labelsAr[riskCategory],
    labelEn: labelsEn[riskCategory],
    explanationAr: expAr,
    explanationEn: expEn,
  };
}

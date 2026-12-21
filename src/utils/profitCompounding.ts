/**
 * Profit Compounding Engine (إعادة استثمار الأرباح للنمو التراكمي)
 * Automatically reinjects a configurable percentage of realized trading profits
 * back into active bot allocations and capital base for exponential growth.
 */

export interface ProfitCompoundingSettings {
  enabled: boolean;
  compoundingRatePct: number; // e.g. 50% of realized profits are reinjected
  targetAllocation: 'ALL_BOTS' | 'WINNING_BOT_ONLY' | 'SPOT_FUTURES_SPLIT';
  minProfitThresholdUsdt: number; // Minimum profit to trigger compounding reinvestment
  totalCompoundedUsdt: number; // Lifetime compounded profit added back
  compoundingEventsCount: number;
}

export const DEFAULT_COMPOUNDING_SETTINGS: ProfitCompoundingSettings = {
  enabled: true,
  compoundingRatePct: 50,
  targetAllocation: 'WINNING_BOT_ONLY',
  minProfitThresholdUsdt: 1.0,
  totalCompoundedUsdt: 0,
  compoundingEventsCount: 0,
};

export const COMPOUNDING_STORAGE_KEY = 'almoharif_compounding_v1';
export const COMPOUNDING_UPDATED_EVENT = 'almoharif:compounding-updated';

export function loadCompoundingSettings(): ProfitCompoundingSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_COMPOUNDING_SETTINGS };
  try {
    const raw = localStorage.getItem(COMPOUNDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COMPOUNDING_SETTINGS };
    const p = JSON.parse(raw);
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_COMPOUNDING_SETTINGS.enabled,
      compoundingRatePct: Math.min(100, Math.max(10, Number(p.compoundingRatePct) || 50)),
      targetAllocation: p.targetAllocation || 'WINNING_BOT_ONLY',
      minProfitThresholdUsdt: Math.max(0.1, Number(p.minProfitThresholdUsdt) || 1.0),
      totalCompoundedUsdt: Math.max(0, Number(p.totalCompoundedUsdt) || 0),
      compoundingEventsCount: Math.max(0, Number(p.compoundingEventsCount) || 0),
    };
  } catch {
    return { ...DEFAULT_COMPOUNDING_SETTINGS };
  }
}

export function saveCompoundingSettings(
  next: Partial<ProfitCompoundingSettings>,
): ProfitCompoundingSettings {
  const current = loadCompoundingSettings();
  const merged: ProfitCompoundingSettings = {
    ...current,
    ...next,
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(COMPOUNDING_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent(COMPOUNDING_UPDATED_EVENT, { detail: merged }));
    } catch {
      // ignore
    }
  }
  return merged;
}

/**
 * Calculates reinvestment amount from a closed trade's profit.
 */
export function calculateCompoundingReinvestment(
  netProfit: number,
  settings: ProfitCompoundingSettings,
): { shouldReinvest: boolean; reinvestUsdt: number; retainedUsdt: number } {
  if (!settings.enabled || netProfit <= 0 || netProfit < settings.minProfitThresholdUsdt) {
    return { shouldReinvest: false, reinvestUsdt: 0, retainedUsdt: Math.max(0, netProfit) };
  }

  const rate = Math.min(1.0, Math.max(0.0, settings.compoundingRatePct / 100));
  const reinvestUsdt = parseFloat((netProfit * rate).toFixed(2));
  const retainedUsdt = parseFloat((netProfit - reinvestUsdt).toFixed(2));

  return {
    shouldReinvest: reinvestUsdt > 0,
    reinvestUsdt,
    retainedUsdt,
  };
}

/**
 * Generates an interactive compound growth projection curve
 * comparing static linear growth vs exponential compound growth.
 */
export function generateCompoundGrowthProjection(
  initialCapital: number,
  dailyReturnRatePct: number = 0.8,
  compoundingRatePct: number = 50,
  days: number = 60,
): Array<{ day: number; label: string; linearCapital: number; compoundCapital: number; bonusUsdt: number }> {
  const safeInitial = Math.max(100, initialCapital);
  const dailyRate = dailyReturnRatePct / 100;
  const compRatio = compoundingRatePct / 100;

  const points = [];
  let linear = safeInitial;
  let compound = safeInitial;

  for (let i = 0; i <= days; i += 5) {
    if (i === 0) {
      points.push({
        day: 0,
        label: 'اليوم 0',
        linearCapital: Math.round(linear),
        compoundCapital: Math.round(compound),
        bonusUsdt: 0,
      });
      continue;
    }

    // Linear growth: constant initial * dailyRate * days
    const linearGain = safeInitial * dailyRate * i;
    const currentLinear = safeInitial + linearGain;

    // Compound growth with partial reinvestment
    // Effective daily growth rate = dailyRate * compRatio
    const currentCompound = safeInitial * Math.pow(1 + dailyRate * compRatio, i);
    const bonusUsdt = Math.round(currentCompound - currentLinear);

    points.push({
      day: i,
      label: `يوم ${i}`,
      linearCapital: Math.round(currentLinear),
      compoundCapital: Math.round(currentCompound),
      bonusUsdt: Math.max(0, bonusUsdt),
    });
  }

  return points;
}

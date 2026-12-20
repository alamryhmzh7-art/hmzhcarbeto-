import { resolveEffectiveHorizonProfile, TradingHorizon } from './horizonProfiles';

export function evaluateRisk(
  price: number,
  direction: 'BUY' | 'SELL',
  volatility: number = 2, // standard 2%
  horizon: TradingHorizon = 'SHORT_TERM'
): { passed: boolean, tp: number, sl: number, rr: number } {
  const profile = resolveEffectiveHorizonProfile(horizon);

  // Protective horizon- & volatility-adjusted SL
  const scaledVol = volatility * profile.risk.slAtrMult * 0.72;
  const slRisk = Math.min(profile.risk.maxSlPricePct, Math.max(scaledVol, profile.risk.minSlPricePct));
  const tpMult =
    horizon === 'LONG_TERM' ? 3.2 : horizon === 'MEDIUM_TERM' ? 2.4 : 2.0;
  const tpTarget = slRisk * tpMult;

  let stopLossRef = price;
  let takeProfitRef = price;
  let rr = 0;

  if (direction === 'BUY') {
    stopLossRef = price * (1 - slRisk / 100);
    takeProfitRef = price * (1 + tpTarget / 100);
    rr = ((takeProfitRef - price) / price) / ((price - stopLossRef) / price);
  } else {
    stopLossRef = price * (1 + slRisk / 100);
    takeProfitRef = price * (1 - tpTarget / 100);
    rr = ((price - takeProfitRef) / price) / ((stopLossRef - price) / price);
  }

  const passed = rr >= 1.5;

  return {
    passed,
    tp: takeProfitRef,
    sl: stopLossRef,
    rr
  };
}

import { AdvisorTargetPlan } from '../types';
import { saveAdvisorTarget } from './advisorTargets';
import { nativeApiFetch } from './nativeExchangeGateway';

export interface SmartAdvisorVerdict {
  id: string;
  timestamp: number;
  symbol: string;
  cleanSymbol: string;
  side: 'BUY' | 'SELL';
  marketType: 'FUTURES' | 'SPOT';
  source: string;
  approved: boolean;
  bypassedForExit?: boolean;
  confidence: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  engineMode: 'GEMINI_AI' | 'QUANT_GUARD' | 'EXIT_BYPASS';
  decisionScore: number;
  price: number;
  rsi15m: number;
  rsi5m: number;
  btcTrend: 'UP' | 'DOWN' | 'SIDEWAYS';
  reasonAr: string;
  reasonEn: string;
  advisorPlan?: AdvisorTargetPlan;
}

export interface ConsultAdvisorParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  marketType: 'FUTURES' | 'SPOT';
  source: string;
  leverage?: number;
  price?: number;
  useTestnet?: boolean;
  reduceOnly?: boolean;
  isClosing?: boolean;
  positionSide?: string;
  tradingHorizon?: string;
  reboundTimeframe?: string;
  minReboundStrength?: number;
  confirmedReboundStrength?: number;
}

export async function consultSmartTradeAdvisor(
  params: ConsultAdvisorParams
): Promise<SmartAdvisorVerdict> {
  if (params.reduceOnly || params.isClosing) {
    return {
      id: `exit-${Date.now()}`,
      timestamp: Date.now(),
      symbol: params.symbol,
      cleanSymbol: params.symbol.toUpperCase().replace('/', ''),
      side: params.side,
      marketType: params.marketType,
      source: params.source,
      approved: true,
      bypassedForExit: true,
      confidence: 100,
      riskLevel: 'LOW',
      engineMode: 'EXIT_BYPASS',
      decisionScore: 100,
      price: params.price || 0,
      rsi15m: 50,
      rsi5m: 50,
      btcTrend: 'SIDEWAYS',
      reasonAr: 'أمر إغلاق أو حماية مركز قائم — مُجاز تلقائياً.',
      reasonEn: 'Exit/reduce-only order — automatically permitted.',
    };
  }

  try {
    const resp = await nativeApiFetch('/api/ai/advise-trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const data = await resp.json().catch(() => ({}));
    if (data?.verdict) {
      const verdict = data.verdict as SmartAdvisorVerdict;
      if (verdict.approved && verdict.advisorPlan) {
        saveAdvisorTarget(verdict.advisorPlan);
      }
      return verdict;
    }

    return {
      id: `adv-err-${Date.now()}`,
      timestamp: Date.now(),
      symbol: params.symbol,
      cleanSymbol: params.symbol.toUpperCase().replace('/', ''),
      side: params.side,
      marketType: params.marketType,
      source: params.source,
      approved: false,
      confidence: 0,
      riskLevel: 'HIGH',
      engineMode: 'QUANT_GUARD',
      decisionScore: 0,
      price: params.price || 0,
      rsi15m: 50,
      rsi5m: 50,
      btcTrend: 'SIDEWAYS',
      reasonAr: data?.error || 'تعذر الحصول على موافقة المستشار الذكي، تم إيقاف فتح الصفقة لحماية رأس المال.',
      reasonEn: data?.error || 'Unable to obtain Smart Advisor approval; trade blocked to protect capital.',
    };
  } catch {
    return {
      id: `adv-net-${Date.now()}`,
      timestamp: Date.now(),
      symbol: params.symbol,
      cleanSymbol: params.symbol.toUpperCase().replace('/', ''),
      side: params.side,
      marketType: params.marketType,
      source: params.source,
      approved: false,
      confidence: 0,
      riskLevel: 'HIGH',
      engineMode: 'QUANT_GUARD',
      decisionScore: 0,
      price: params.price || 0,
      rsi15m: 50,
      rsi5m: 50,
      btcTrend: 'SIDEWAYS',
      reasonAr: 'فشل الاتصال بخادم المستشار الذكي لفحص الصفقة قبل الفتح، تم المنع احتياطياً.',
      reasonEn: 'Network error reaching Smart Advisor gate; trade blocked defensively.',
    };
  }
}

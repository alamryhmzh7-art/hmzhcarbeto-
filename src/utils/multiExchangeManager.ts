/**
 * Multi-Exchange Hub (دعم تعدد المنصات)
 * Connect and route trading bots across multiple top cryptocurrency exchanges simultaneously:
 * Binance, Bybit, OKX, KuCoin, Gate.io, Bitget.
 */

export type SupportedExchange = 'Binance' | 'Bybit' | 'OKX' | 'KuCoin' | 'Gate.io' | 'Bitget';

export interface ExchangeAccountProfile {
  id: string;
  exchange: SupportedExchange;
  nickname: string;
  apiKey: string;
  apiSecret: string;
  passphrase?: string; // Required for OKX / KuCoin
  useTestnet: boolean;
  isConnected: boolean;
  lastTested: number;
  latencyMs: number;
  balanceUsdt: number;
  spotEnabled: boolean;
  futuresEnabled: boolean;
  notes?: string;
}

export interface MultiExchangeConfig {
  activeExchange: SupportedExchange;
  accounts: ExchangeAccountProfile[];
  botRouting: Record<string, string>; // botId -> accountProfileId
  autoFailoverEnabled: boolean;
}

export interface ExchangeMetadata {
  id: SupportedExchange;
  name: string;
  nameAr: string;
  color: string;
  bgColor: string;
  borderColor: string;
  requiresPassphrase: boolean;
  supportsFutures: boolean;
  supportsSpot: boolean;
  testnetSupported: boolean;
  rank: number;
}

export const EXCHANGES_REGISTRY: Record<SupportedExchange, ExchangeMetadata> = {
  Binance: {
    id: 'Binance',
    name: 'Binance',
    nameAr: 'بينانس',
    color: 'text-amber-400',
    bgColor: 'bg-amber-500/10',
    borderColor: 'border-amber-500/30',
    requiresPassphrase: false,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: true,
    rank: 1,
  },
  Bybit: {
    id: 'Bybit',
    name: 'Bybit',
    nameAr: 'باي بيت',
    color: 'text-orange-400',
    bgColor: 'bg-orange-500/10',
    borderColor: 'border-orange-500/30',
    requiresPassphrase: false,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: true,
    rank: 2,
  },
  OKX: {
    id: 'OKX',
    name: 'OKX',
    nameAr: 'أو كيه إكس',
    color: 'text-sky-400',
    bgColor: 'bg-sky-500/10',
    borderColor: 'border-sky-500/30',
    requiresPassphrase: true,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: true,
    rank: 3,
  },
  KuCoin: {
    id: 'KuCoin',
    name: 'KuCoin',
    nameAr: 'كوكوين',
    color: 'text-emerald-400',
    bgColor: 'bg-emerald-500/10',
    borderColor: 'border-emerald-500/30',
    requiresPassphrase: true,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: true,
    rank: 4,
  },
  'Gate.io': {
    id: 'Gate.io',
    name: 'Gate.io',
    nameAr: 'جيت آي أو',
    color: 'text-cyan-400',
    bgColor: 'bg-cyan-500/10',
    borderColor: 'border-cyan-500/30',
    requiresPassphrase: false,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: false,
    rank: 5,
  },
  Bitget: {
    id: 'Bitget',
    name: 'Bitget',
    nameAr: 'بيت جيت',
    color: 'text-teal-400',
    bgColor: 'bg-teal-500/10',
    borderColor: 'border-teal-500/30',
    requiresPassphrase: true,
    supportsFutures: true,
    supportsSpot: true,
    testnetSupported: true,
    rank: 6,
  },
};

export const MULTI_EXCHANGE_STORAGE_KEY = 'almoharif_multi_exchange_v1';
export const MULTI_EXCHANGE_UPDATED_EVENT = 'almoharif:multi-exchange-updated';

export const DEFAULT_MULTI_EXCHANGE_CONFIG: MultiExchangeConfig = {
  activeExchange: 'Binance',
  accounts: [
    {
      id: 'acc-binance-primary',
      exchange: 'Binance',
      nickname: 'Binance Primary',
      apiKey: '',
      apiSecret: '',
      useTestnet: false,
      isConnected: false,
      lastTested: 0,
      latencyMs: 0,
      balanceUsdt: 0,
      spotEnabled: true,
      futuresEnabled: true,
      notes: 'Main Trading Account',
    },
    {
      id: 'acc-bybit-secondary',
      exchange: 'Bybit',
      nickname: 'Bybit Hedge & Scalp',
      apiKey: '',
      apiSecret: '',
      useTestnet: false,
      isConnected: false,
      lastTested: 0,
      latencyMs: 0,
      balanceUsdt: 0,
      spotEnabled: true,
      futuresEnabled: true,
      notes: 'Secondary Hedge Account',
    },
    {
      id: 'acc-okx-algo',
      exchange: 'OKX',
      nickname: 'OKX Arbitrage',
      apiKey: '',
      apiSecret: '',
      passphrase: '',
      useTestnet: false,
      isConnected: false,
      lastTested: 0,
      latencyMs: 0,
      balanceUsdt: 0,
      spotEnabled: true,
      futuresEnabled: true,
      notes: 'High Frequency Grid',
    },
  ],
  botRouting: {},
  autoFailoverEnabled: true,
};

export function loadMultiExchangeConfig(): MultiExchangeConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_MULTI_EXCHANGE_CONFIG };
  try {
    const raw = localStorage.getItem(MULTI_EXCHANGE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MULTI_EXCHANGE_CONFIG };
    const p = JSON.parse(raw);
    const validExchanges: SupportedExchange[] = ['Binance', 'Bybit', 'OKX', 'KuCoin', 'Gate.io', 'Bitget'];
    const activeExchange = validExchanges.includes(p.activeExchange) ? p.activeExchange : 'Binance';
    const accounts = Array.isArray(p.accounts) && p.accounts.length > 0 ? p.accounts : DEFAULT_MULTI_EXCHANGE_CONFIG.accounts;
    return {
      activeExchange,
      accounts,
      botRouting: p.botRouting && typeof p.botRouting === 'object' ? p.botRouting : {},
      autoFailoverEnabled: p.autoFailoverEnabled !== false,
    };
  } catch {
    return { ...DEFAULT_MULTI_EXCHANGE_CONFIG };
  }
}

export function saveMultiExchangeConfig(next: Partial<MultiExchangeConfig>): MultiExchangeConfig {
  const current = loadMultiExchangeConfig();
  const merged: MultiExchangeConfig = {
    ...current,
    ...next,
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MULTI_EXCHANGE_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent(MULTI_EXCHANGE_UPDATED_EVENT, { detail: merged }));
    } catch {
      // ignore
    }
  }
  return merged;
}

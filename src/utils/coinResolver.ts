/**
 * Bilingual (Arabic + English) Cryptocurrency Coin Context Resolver.
 * Accurately extracts the requested coin/pair from user prompts or falls back
 * to UI-selected pair context only when coin analysis is requested.
 */

export interface CoinResolutionResult {
  symbol: string | null; // Normalized e.g. 'SOL/USDT'
  explicitCoinFound: boolean;
  isAnalysisIntent: boolean;
}

const ARABIC_AND_ENGLISH_ALIASES: [string, string][] = [
  // Multi-word / specific names first
  ['بيتكوين كاش', 'BCH/USDT'],
  ['بتكوين كاش', 'BCH/USDT'],
  ['bitcoin cash', 'BCH/USDT'],
  ['بينانس كوين', 'BNB/USDT'],
  ['تشين لينك', 'LINK/USDT'],
  ['لايت كوين', 'LTC/USDT'],
  ['لايتكوين', 'LTC/USDT'],
  ['تون كوين', 'TON/USDT'],
  ['تونكوين', 'TON/USDT'],
  ['دوج كوين', 'DOGE/USDT'],
  ['دوجكوين', 'DOGE/USDT'],
  ['شيبا اينو', 'SHIB/USDT'],
  ['shiba inu', 'SHIB/USDT'],
  ['dogecoin', 'DOGE/USDT'],
  ['cardano', 'ADA/USDT'],
  ['solana', 'SOL/USDT'],
  ['ethereum', 'ETH/USDT'],
  ['bitcoin', 'BTC/USDT'],
  ['ripple', 'XRP/USDT'],
  ['avalanche', 'AVAX/USDT'],
  ['chainlink', 'LINK/USDT'],
  ['polkadot', 'DOT/USDT'],
  ['polygon', 'POL/USDT'],
  ['arbitrum', 'ARB/USDT'],
  ['optimism', 'OP/USDT'],
  ['injective', 'INJ/USDT'],
  ['bittensor', 'TAO/USDT'],
  ['uniswap', 'UNI/USDT'],
  ['filecoin', 'FIL/USDT'],
  ['stellar', 'XLM/USDT'],
  ['hedera', 'HBAR/USDT'],
  ['algorand', 'ALGO/USDT'],
  ['litecoin', 'LTC/USDT'],
  ['toncoin', 'TON/USDT'],
  ['ethena', 'ENA/USDT'],
  ['cosmos', 'ATOM/USDT'],
  ['إيثيريوم', 'ETH/USDT'],
  ['ايثيريوم', 'ETH/USDT'],
  ['ايثريوم', 'ETH/USDT'],
  ['إيثريوم', 'ETH/USDT'],
  ['إيثيروم', 'ETH/USDT'],
  ['الايثيريوم', 'ETH/USDT'],
  ['الإيثيريوم', 'ETH/USDT'],
  ['بيتكوين', 'BTC/USDT'],
  ['البيتكوين', 'BTC/USDT'],
  ['بتكوين', 'BTC/USDT'],
  ['البتكوين', 'BTC/USDT'],
  ['سولانا', 'SOL/USDT'],
  ['السولانا', 'SOL/USDT'],
  ['عملة بينانس', 'BNB/USDT'],
  ['عملة بايننس', 'BNB/USDT'],
  ['ريبل', 'XRP/USDT'],
  ['الريبل', 'XRP/USDT'],
  ['كاردانو', 'ADA/USDT'],
  ['كردانو', 'ADA/USDT'],
  ['دوج', 'DOGE/USDT'],
  ['الدوج', 'DOGE/USDT'],
  ['شيبا', 'SHIB/USDT'],
  ['بيبي', 'PEPE/USDT'],
  ['البيبي', 'PEPE/USDT'],
  ['سوي', 'SUI/USDT'],
  ['افالانتش', 'AVAX/USDT'],
  ['أفالانش', 'AVAX/USDT'],
  ['افاكس', 'AVAX/USDT'],
  ['لينك', 'LINK/USDT'],
  ['ترون', 'TRX/USDT'],
  ['نير', 'NEAR/USDT'],
  ['اربيتروم', 'ARB/USDT'],
  ['أربيتروم', 'ARB/USDT'],
  ['اوبتميزم', 'OP/USDT'],
  ['أوبتيميزم', 'OP/USDT'],
  ['ابتوس', 'APT/USDT'],
  ['أبتوس', 'APT/USDT'],
  ['بولكادوت', 'DOT/USDT'],
  ['ماتيك', 'POL/USDT'],
  ['بوليجون', 'POL/USDT'],
  ['انجيكتف', 'INJ/USDT'],
  ['ريندر', 'RENDER/USDT'],
  ['بيتينسور', 'TAO/USDT'],
  ['تاو', 'TAO/USDT'],
  ['بونك', 'BONK/USDT'],
  ['فلوكي', 'FLOKI/USDT'],
  ['اينا', 'ENA/USDT'],
  ['إينا', 'ENA/USDT'],
  ['ترامب', 'TRUMP/USDT'],
  ['يوني', 'UNI/USDT'],
  ['افيه', 'AAVE/USDT'],
  ['آفي', 'AAVE/USDT'],
  ['فايلكوين', 'FIL/USDT'],
  ['ستيلار', 'XLM/USDT'],
  ['هيديرا', 'HBAR/USDT'],
  ['ألغوراند', 'ALGO/USDT'],
  ['الغوراند', 'ALGO/USDT'],
];

const KNOWN_TICKERS = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'SHIB', 'PEPE', 'SUI',
  'TON', 'AVAX', 'LINK', 'TRX', 'LTC', 'NEAR', 'ARB', 'OP', 'APT', 'DOT',
  'POL', 'MATIC', 'INJ', 'RENDER', 'RNDR', 'FET', 'TAO', 'BONK', 'WIF', 'FLOKI',
  'ENA', 'UNI', 'AAVE', 'ATOM', 'FIL', 'TRUMP', 'BOME', 'BCH', 'XLM', 'HBAR',
  'ALGO', 'SEI', 'TIA', 'JUP', 'PYTH', 'WLD', 'ORDI', 'STX', 'IMX', 'GALA',
  'SAND', 'MANA', 'CRV', 'LDO', 'MKR', 'RUNE', 'ETC', 'ICP', 'VET', 'FTM',
  'KAS', 'PAXG', 'XMR', 'ZEC', 'DASH', 'EOS', 'NEO', 'IOTA', 'XTZ', 'CFX',
  'PENGU', 'VIRTUAL', 'AIXBT', 'ONDO', 'HYPE', 'CAKE', 'ENA', 'STRK', 'ZK',
]);

const NON_COIN_UPPER_TOKENS = new Set([
  'RSI', 'EMA', 'SMA', 'MACD', 'ATR', 'ROI', 'API', 'DCA', 'BOT', 'USDT',
  'USD', 'USDC', 'BUSD', 'FDUSD', 'BUY', 'SELL', 'LONG', 'SHORT', 'HOLD',
  'HIGH', 'LOW', 'ALL', 'PRO', 'VIP', 'APK', 'URL', 'HTTP', 'HTTPS', 'JSON',
  'STOP', 'LOSS', 'TAKE', 'PROFIT', 'GRID', 'RISK', 'PNL', 'ROE', 'SPOT',
  'FUTURES', 'WHAT', 'HOW', 'WHEN', 'WHY', 'IS', 'ARE', 'FOR', 'THE', 'AND',
  'WITH', 'ANALYZE', 'ANALYSIS', 'REPORT', 'PRICE', 'TREND', 'COIN', 'PAIR',
  'CHECK', 'TELL', 'ABOUT', 'NOW', 'BEST', 'TODAY', 'TRADE',
]);

function normalizeToUsdtPair(rawBaseOrPair: string): string {
  const clean = rawBaseOrPair.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim();
  if (!clean) return 'BTC/USDT';
  if (clean.includes('/')) {
    const [b, q] = clean.split('/');
    return `${b}/${q || 'USDT'}`;
  }
  if (clean.endsWith('USDT') && clean.length > 4) {
    return `${clean.slice(0, -4)}/USDT`;
  }
  return `${clean}/USDT`;
}

export function resolveCoinIntentFromPrompt(
  prompt: string,
  selectedSymbol?: string | null,
  watchlistSymbols: string[] = []
): CoinResolutionResult {
  const raw = String(prompt || '').trim();
  const lower = raw.toLowerCase();
  const upper = raw.toUpperCase();

  // Build dynamic ticker set combining built-ins + user's watchlist symbols
  const allowedTickers = new Set(KNOWN_TICKERS);
  for (const sym of watchlistSymbols) {
    const norm = String(sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/USDT$/, '');
    if (norm.length >= 2 && norm.length <= 10 && !NON_COIN_UPPER_TOKENS.has(norm)) {
      allowedTickers.add(norm);
    }
  }

  // 1. Explicit XXX/USDT or XXXUSDT or XXX-USDT pair
  const explicitPairMatch = upper.match(/\b([A-Z0-9]{2,10})\s*[/-]\s*USDT\b|\b([A-Z0-9]{2,10})USDT\b/);
  if (explicitPairMatch) {
    const base = explicitPairMatch[1] || explicitPairMatch[2];
    if (base && !NON_COIN_UPPER_TOKENS.has(base)) {
      return {
        symbol: `${base}/USDT`,
        explicitCoinFound: true,
        isAnalysisIntent: true,
      };
    }
  }

  // 2. Cashtag / Hashtag ticker like $SOL or #PEPE
  const taggedMatch = upper.match(/[$#]([A-Z0-9]{2,10})\b/);
  if (taggedMatch && taggedMatch[1] && !NON_COIN_UPPER_TOKENS.has(taggedMatch[1])) {
    return {
      symbol: `${taggedMatch[1]}/USDT`,
      explicitCoinFound: true,
      isAnalysisIntent: true,
    };
  }

  // 3. Arabic & English coin names/aliases
  for (const [alias, pair] of ARABIC_AND_ENGLISH_ALIASES) {
    // For short ASCII aliases (<=4 chars) check word boundaries so we don't match inside random words
    if (/^[a-z0-9]+$/.test(alias)) {
      const rx = new RegExp(`\\b${alias}\\b`, 'i');
      if (rx.test(lower)) {
        return { symbol: pair, explicitCoinFound: true, isAnalysisIntent: true };
      }
    } else if (lower.includes(alias)) {
      return { symbol: pair, explicitCoinFound: true, isAnalysisIntent: true };
    }
  }

  // 4. Standalone known ticker tokens (works even if typed in lowercase like "sol" or "eth")
  const tokens = upper.split(/[^A-Z0-9]+/).filter(Boolean);
  for (const tok of tokens) {
    if (!NON_COIN_UPPER_TOKENS.has(tok) && allowedTickers.has(tok)) {
      return {
        symbol: `${tok}/USDT`,
        explicitCoinFound: true,
        isAnalysisIntent: true,
      };
    }
  }

  // 5. Explicit phrasing after Arabic coin keywords: "عملة XYZ" / "زوج XYZ"
  const afterKeyword = upper.match(/(?:عملة|زوج|COIN|PAIR|ANALYZE|ANALYSIS OF)\s+([A-Z0-9]{2,10})\b/);
  if (afterKeyword && afterKeyword[1] && !NON_COIN_UPPER_TOKENS.has(afterKeyword[1])) {
    return {
      symbol: `${afterKeyword[1]}/USDT`,
      explicitCoinFound: true,
      isAnalysisIntent: true,
    };
  }

  // 6. Check if prompt intends market-wide scan (e.g. Top 5 rebounds) vs analyzing currently selected coin
  const isMarketScanIntent =
    /(أفضل|افضل|أقوى|اقوى|خمس|5|top\s*5|best)\s*(?:خمس\s*)?(?:عملات|عملة|العملات|فرص|فرصة|ارتداد|ارتدادات|coins?|pairs?|rebounds?|opportunities)/i.test(raw) ||
    /(ابحث\s*لي|ابحثلي|ابحث\s*عن|رشح|ترشيح|دور\s*لي|فحص\s*السوق|افحص\s*السوق|scan\s*(?:all|binance|market|top))/i.test(raw) ||
    (/(أفضل|افضل|أقوى|اقوى|best|top)/i.test(raw) && /(ارتداد|ارتدادات|السوق|فرص|rebound|opportunit)/i.test(raw));

  const analysisKeywords = [
    'تحليل', 'حلل', 'فحص', 'افحص', 'دعم', 'مقاومة', 'سعر', 'اتجاه', 'توصية',
    'تقييم', 'العملة الحالية', 'هذه العملة', 'هاذي العمله', 'هاذي العملة', 'هذي العمله', 'هذي العملة', 'ذي العملة', 'ذي العمله', 'الزوج الحالي', 'فرصة', 'دخول', 'ارتداد',
    'analyze', 'analysis', 'inspect', 'support', 'resistance', 'target', 'entry',
    'technical', 'volatility', 'chart', 'current coin', 'selected coin', 'selected pair',
  ];
  const hasPlatformFaqOnly =
    lower.includes('اشتراك') ||
    lower.includes('باقة') ||
    lower.includes('باقات') ||
    lower.includes('api') ||
    lower.includes('مفتاح') ||
    lower.includes('سحب') ||
    lower.includes('subscribe') ||
    lower.includes('pricing') ||
    lower.includes('plan') ||
    lower.includes('withdraw') ||
    lower.includes('كيف يعمل') ||
    lower.includes('how it works');

  const isAnalysisIntent = !isMarketScanIntent && !hasPlatformFaqOnly && analysisKeywords.some((kw) => lower.includes(kw));

  if (isAnalysisIntent && selectedSymbol) {
    return {
      symbol: normalizeToUsdtPair(selectedSymbol),
      explicitCoinFound: false,
      isAnalysisIntent: true,
    };
  }

  return {
    symbol: null,
    explicitCoinFound: false,
    isAnalysisIntent: false,
  };
}

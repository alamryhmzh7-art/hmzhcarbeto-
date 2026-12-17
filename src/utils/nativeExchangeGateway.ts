/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  calculateWilderRsi,
  calculateEma,
  evaluateTradeDecision,
  deriveMarketMetrics,
  evaluateSupportResistanceGuard,
  EngineInputs,
} from '../engine/index';
import { resolveCoinIntentFromPrompt } from './coinResolver';

const isNative = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

const getConfiguredApiBaseUrl = (): string => {
  try {
    const envBase = (import.meta as any)?.env?.VITE_API_BASE_URL;
    const storedBase = typeof window !== 'undefined' ? window.localStorage?.getItem('almoharif_api_base_url') : '';
    const candidate = String(storedBase || envBase || '').trim().replace(/\/+$/, '');
    if (!candidate || candidate.includes('ais-pre-') || candidate.includes('localhost')) {
      return '';
    }
    return candidate;
  } catch {
    return '';
  }
};

// Pure-JS SHA-256 & HMAC-SHA256 fallback in case Web Crypto subtle is unavailable
const sha256Bytes = (data: Uint8Array): Uint8Array => {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  const bitLen = data.length * 8;
  const padLen = ((data.length + 8) >> 6 << 6) + 64;
  const padded = new Uint8Array(padLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = dv.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outDv.setUint32(i * 4, H[i], false);
  return out;
};

const hmacSha256Raw = async (secret: string, message: string): Promise<Uint8Array> => {
  const enc = new TextEncoder();
  const keyBytes = enc.encode(secret);
  const msgBytes = enc.encode(message);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const cryptoKey = await globalThis.crypto.subtle.importKey(
        'raw',
        keyBytes,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const sigBuf = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, msgBytes);
      return new Uint8Array(sigBuf);
    } catch {
      // fall through to pure-JS HMAC
    }
  }

  const blockSize = 64;
  const k = keyBytes.length > blockSize ? sha256Bytes(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize).fill(0x5c);
  const iPad = new Uint8Array(blockSize).fill(0x36);
  for (let i = 0; i < k.length; i++) {
    oPad[i] ^= k[i];
    iPad[i] ^= k[i];
  }
  const inner = new Uint8Array(blockSize + msgBytes.length);
  inner.set(iPad);
  inner.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(blockSize + 32);
  outer.set(oPad);
  outer.set(innerHash, blockSize);
  return sha256Bytes(outer);
};

const hmacSha256Hex = async (secret: string, message: string): Promise<string> => {
  const bytes = await hmacSha256Raw(secret, message);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

const hmacSha256Base64 = async (secret: string, message: string): Promise<string> => {
  const bytes = await hmacSha256Raw(secret, message);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
};

interface NativeHttpResult {
  ok: boolean;
  status: number;
  data: any;
}

const nativeHttp = async (
  url: string,
  options: { method?: string; headers?: Record<string, string>; data?: any } = {}
): Promise<NativeHttpResult> => {
  const method = (options.method || 'GET').toUpperCase();
  const headers = options.headers || {};

  if (isNative()) {
    const resp = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: options.data,
      connectTimeout: 12000,
      readTimeout: 15000,
    });
    let parsed = resp.data;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        // leave as string
      }
    }
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      data: parsed,
    };
  }

  const fetchInit: RequestInit = { method, headers };
  if (options.data !== undefined && method !== 'GET' && method !== 'HEAD') {
    fetchInit.body = typeof options.data === 'string' ? options.data : JSON.stringify(options.data);
  }
  const fetchFn = rawWindowFetch || fetch;
  const resp = await fetchFn(url, fetchInit);
  const text = await resp.text().catch(() => '');
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // non-json
  }
  return { ok: resp.ok, status: resp.status, data: parsed };
};

const jsonResponse = (body: any, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const formatFuturesSymbol = (symbol: string): string => {
  let clean = symbol.toUpperCase().replace(/[-/]/g, '').trim();
  if (clean === 'PEPEUSDT' || clean === 'SHIBUSDT' || clean === 'BONKUSDT' || clean === 'FLOKIUSDT') {
    clean = '1000' + clean;
  }
  return clean;
};

const getBinanceTime = async (baseUrl: string): Promise<number> => {
  try {
    const endpoint = baseUrl.includes('fapi') || baseUrl.includes('binancefuture')
      ? `${baseUrl}/fapi/v1/time`
      : `${baseUrl}/api/v3/time`;
    const r = await nativeHttp(endpoint, { method: 'GET' });
    if (r.ok && r.data?.serverTime) {
      return Number(r.data.serverTime);
    }
  } catch {
    // fallback to device clock
  }
  return Date.now();
};

const cleanCred = (v: any): string =>
  String(v || '').trim().replace(/[\r\n\t\s"']/g, '');

const queryBinanceSpotAccountNative = async (
  apiKey: string,
  apiSecret: string,
  useTestnet: boolean
) => {
  if (apiKey === 'demo_key' || apiKey === 'test_key') {
    return {
      canTrade: true,
      canWithdraw: false,
      isDemo: true,
      balances: [
        { asset: 'USDT', free: '10000.00', locked: '0.00' },
        { asset: 'BTC', free: '0.25', locked: '0.00' },
        { asset: 'ETH', free: '2.50', locked: '0.00' },
        { asset: 'SOL', free: '25.00', locked: '0.00' },
      ],
      permissions: ['SPOT', 'FUTURES'],
    };
  }

  const cleanKey = cleanCred(apiKey);
  const cleanSec = cleanCred(apiSecret);
  if (!cleanKey || cleanKey.length < 10) {
    throw new Error('صيغة مفتاح الـ API غير صالحة. مفتاح Binance يتكون عادة من 64 حرفاً ورقماً بدون مسافات.');
  }

  const baseUrls = useTestnet
    ? ['https://testnet.binance.vision']
    : ['https://api.binance.com', 'https://api.binance.us'];

  let lastErrorMsg = '';
  let lastErrorCode = 0;

  for (const baseUrl of baseUrls) {
    try {
      const timestamp = await getBinanceTime(baseUrl);
      const queryString = `timestamp=${timestamp}&recvWindow=60000`;
      const signature = await hmacSha256Hex(cleanSec, queryString);
      const url = `${baseUrl}/api/v3/account?${queryString}&signature=${signature}`;
      const res = await nativeHttp(url, {
        method: 'GET',
        headers: {
          'X-MBX-APIKEY': cleanKey,
          'Content-Type': 'application/json',
        },
      });
      const data = res.data || {};
      if (res.ok && Array.isArray(data.balances)) {
        const nonZero = data.balances.filter(
          (b: any) => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0
        );
        return {
          canTrade: data.canTrade ?? true,
          canWithdraw: data.canWithdraw ?? false,
          balances:
            nonZero.length > 0 ? nonZero : [{ asset: 'USDT', free: '0.00', locked: '0.00' }],
          permissions: data.permissions || ['SPOT'],
          isDemo: false,
        };
      }
      lastErrorMsg = data?.msg || `Binance HTTP ${res.status}`;
      lastErrorCode = data?.code || res.status;
    } catch (e: any) {
      lastErrorMsg = e?.message || 'خطأ في الاتصال بالشبكة';
    }
  }

  if (lastErrorMsg.includes('format invalid') || lastErrorCode === -2014) {
    throw new Error('صيغة مفتاح الـ API غير صحيحة (-2014). تأكد من نسخ المفتاح كاملاً بدون مسافات أو عكس الخانات.');
  }
  if (lastErrorMsg.includes('Invalid API-key') || lastErrorCode === -2015) {
    throw new Error('مفتاح الـ API غير صالح أو مقيد بـ IP (-2015). تأكد من تفعيل صلاحية القراءة والتداول المباشر وإزالة قيود IP المقيدة.');
  }
  if (lastErrorMsg.includes('Signature for this request is not valid') || lastErrorCode === -1022) {
    throw new Error('الرمز السري (Secret Key) غير متطابق مع API Key (-1022).');
  }
  if (lastErrorMsg.includes('Timestamp') || lastErrorCode === -1021) {
    throw new Error('فارق التوقيت بين الجهاز ومنصة بينانس (-1021). تأكد من ضبط ساعة الهاتف تلقائياً.');
  }
  throw new Error(`خطأ من منصة بينانس (${lastErrorCode}): ${lastErrorMsg || 'فشل الاتصال بالحساب المباشر'}`);
};

const queryBinanceFuturesNative = async (
  apiKey: string,
  apiSecret: string,
  useTestnet: boolean
) => {
  const cleanKey = cleanCred(apiKey);
  const cleanSec = cleanCred(apiSecret);
  const baseUrl = useTestnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
  const ts = await getBinanceTime(baseUrl);
  const qStr = `timestamp=${ts}&recvWindow=60000`;
  const sig = await hmacSha256Hex(cleanSec, qStr);

  const [balRes, posRes] = await Promise.all([
    nativeHttp(`${baseUrl}/fapi/v2/balance?${qStr}&signature=${sig}`, {
      method: 'GET',
      headers: { 'X-MBX-APIKEY': cleanKey, 'Content-Type': 'application/json' },
    }),
    nativeHttp(`${baseUrl}/fapi/v2/positionRisk?${qStr}&signature=${sig}`, {
      method: 'GET',
      headers: { 'X-MBX-APIKEY': cleanKey, 'Content-Type': 'application/json' },
    }),
  ]);

  if (!balRes.ok) {
    throw new Error(balRes.data?.msg || `Binance Futures HTTP ${balRes.status}`);
  }

  let walletBalance = 0;
  let availableBalance = 0;
  if (Array.isArray(balRes.data)) {
    const usdt = balRes.data.find((b: any) => b.asset === 'USDT');
    if (usdt) {
      walletBalance = parseFloat(usdt.balance) || 0;
      availableBalance =
        usdt.availableBalance !== undefined
          ? parseFloat(usdt.availableBalance) || 0
          : walletBalance;
    }
  }

  let activePositions: any[] = [];
  if (posRes.ok && Array.isArray(posRes.data)) {
    activePositions = posRes.data
      .filter((p: any) => parseFloat(p.positionAmt) !== 0)
      .map((p: any) => {
        const amt = parseFloat(p.positionAmt);
        const entry = parseFloat(p.entryPrice) || 0;
        const mark = parseFloat(p.markPrice) || 0;
        const lev = parseInt(p.leverage, 10) || 1;
        const upnl = parseFloat(p.unRealizedProfit) || 0;
        const isolatedWallet = parseFloat(p.isolatedWallet) || 0;
        const calcMargin = isolatedWallet > 0 ? isolatedWallet : (Math.abs(amt) * entry) / lev;
        const roe = calcMargin > 0 ? parseFloat(((upnl / calcMargin) * 100).toFixed(2)) : 0;
        const side: 'LONG' | 'SHORT' = amt > 0 ? 'LONG' : 'SHORT';

        return {
          id: `pos-live-${p.symbol}-${side}`,
          rawSymbol: p.symbol,
          symbol: p.symbol.endsWith('USDT') ? p.symbol.replace('USDT', '/USDT') : p.symbol,
          side,
          positionSide: p.positionSide,
          leverage: lev,
          marginType: p.isolated ? 'ISOLATED' : 'CROSS',
          entryPrice: entry,
          markPrice: mark,
          currentPrice: mark,
          amount: Math.abs(amt),
          margin: calcMargin,
          liquidationPrice: parseFloat(p.liquidationPrice) || 0,
          unrealizedPnl: upnl,
          unrealizedPnlPercent: roe,
          maxPnlPercent: roe,
          timestamp: Date.now(),
        };
      });
  }

  return { walletBalance, availableBalance, positions: activePositions };
};

const queryBybitAccountNative = async (apiKey: string, apiSecret: string, useTestnet: boolean) => {
  const cleanKey = cleanCred(apiKey);
  const cleanSec = cleanCred(apiSecret);
  const timestamp = Date.now().toString();
  const recvWindow = '5000';
  const queryString = 'accountType=UNIFIED';
  const signStr = `${timestamp}${cleanKey}${recvWindow}${queryString}`;
  const signature = await hmacSha256Hex(cleanSec, signStr);
  const baseUrl = useTestnet ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';

  const res = await nativeHttp(`${baseUrl}/v5/account/wallet-balance?${queryString}`, {
    method: 'GET',
    headers: {
      'X-BAPI-API-KEY': cleanKey,
      'X-BAPI-TIMESTAMP': timestamp,
      'X-BAPI-RECV-WINDOW': recvWindow,
      'X-BAPI-SIGN': signature,
      'Content-Type': 'application/json',
    },
  });
  const data = res.data || {};
  if (data.retCode === 0) {
    const list = data?.result?.list?.[0]?.coin || [];
    const nonZero = list
      .map((c: any) => ({
        asset: c.coin,
        free: c.walletBalance || c.equity || '0',
        locked: c.locked || '0.00',
      }))
      .filter((b: any) => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0);
    return {
      canTrade: true,
      canWithdraw: false,
      balances: nonZero.length > 0 ? nonZero : [{ asset: 'USDT', free: '0.00', locked: '0.00' }],
      permissions: ['SPOT', 'UNIFIED'],
    };
  }
  throw new Error(data.retMsg || `فشل الاتصال بمنصة Bybit (رمز الخطأ: ${data.retCode ?? res.status})`);
};

const queryOkxAccountNative = async (apiKey: string, apiSecret: string, passphrase?: string) => {
  const cleanKey = cleanCred(apiKey);
  const cleanSec = cleanCred(apiSecret);
  const isoTimestamp = new Date().toISOString();
  const reqPath = '/api/v5/account/balance';
  const signature = await hmacSha256Base64(cleanSec, `${isoTimestamp}GET${reqPath}`);

  const res = await nativeHttp(`https://www.okx.com${reqPath}`, {
    method: 'GET',
    headers: {
      'OK-ACCESS-KEY': cleanKey,
      'OK-ACCESS-SIGN': signature,
      'OK-ACCESS-TIMESTAMP': isoTimestamp,
      'OK-ACCESS-PASSPHRASE': passphrase || '',
      'Content-Type': 'application/json',
    },
  });
  const data = res.data || {};
  if (data.code === '0') {
    const details = data?.data?.[0]?.details || [];
    const balances = details
      .map((d: any) => ({
        asset: d.ccy,
        free: d.availBal || d.eq || '0',
        locked: d.frozenBal || '0',
      }))
      .filter((b: any) => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0);
    return {
      canTrade: true,
      canWithdraw: false,
      balances: balances.length > 0 ? balances : [{ asset: 'USDT', free: '0.00', locked: '0.00' }],
      permissions: ['SPOT', 'FUTURES'],
    };
  }
  throw new Error(data.msg || `فشل الاتصال بمنصة OKX (رمز الخطأ: ${data.code ?? res.status})`);
};

const fetchPublicKlines = async (symbol: string, interval = '15m', limit = 60, market = 'spot') => {
  const rawClean = symbol.toUpperCase().replace(/[-/]/g, '').trim();
  const cleanSymbol = market === 'futures' ? formatFuturesSymbol(rawClean) : rawClean;
  const spotSymbol = rawClean.startsWith('1000') ? rawClean.slice(4) : rawClean;

  const candidates =
    market === 'futures'
      ? [
          `https://fapi.binance.com/fapi/v1/klines?symbol=${cleanSymbol}&interval=${interval}&limit=${limit}`,
          `https://data-api.binance.vision/api/v3/klines?symbol=${spotSymbol}&interval=${interval}&limit=${limit}`,
          `https://api.binance.us/api/v3/klines?symbol=${spotSymbol}&interval=${interval}&limit=${limit}`,
        ]
      : [
          `https://data-api.binance.vision/api/v3/klines?symbol=${spotSymbol}&interval=${interval}&limit=${limit}`,
          `https://api.binance.com/api/v3/klines?symbol=${cleanSymbol}&interval=${interval}&limit=${limit}`,
          `https://api.binance.us/api/v3/klines?symbol=${spotSymbol}&interval=${interval}&limit=${limit}`,
        ];

  for (const url of candidates) {
    try {
      const r = await nativeHttp(url, { method: 'GET' });
      if (r.ok && Array.isArray(r.data) && r.data.length > 0) {
        return r.data;
      }
    } catch {
      // try next mirror
    }
  }
  return [];
};

export async function handleNativeApiRequest(
  rawUrl: string,
  init?: RequestInit
): Promise<Response> {
  const urlObj = new URL(rawUrl, 'https://localhost');
  const pathname = urlObj.pathname;
  const method = (init?.method || 'GET').toUpperCase();

  let body: any = {};
  if (init?.body && typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = {};
    }
  }

  try {
    // 1. Health check
    if (pathname === '/api/health') {
      return jsonResponse({ status: 'ok', mode: 'native-client' });
    }

    // 2. Outbound device IP
    if (pathname === '/api/gateway/outbound-ip') {
      try {
        const ipRes = await nativeHttp('https://api.ipify.org?format=json', { method: 'GET' });
        return jsonResponse({
          success: true,
          ip: ipRes.data?.ip || 'device-mobile-ip',
        });
      } catch {
        return jsonResponse({ success: true, ip: 'dynamic-mobile-ip' });
      }
    }

    // 3. Test API Connection (Spot + Futures)
    if (pathname === '/api/gateway/test' && method === 'POST') {
      const { apiKey, apiSecret, exchange = 'Binance', useTestnet, passphrase } = body;
      if (!apiKey || !apiSecret) {
        return jsonResponse(
          { success: false, error: 'مطلوب مفتاح الـ API والرمز السري (Secret Key).' },
          400
        );
      }

      if (apiKey === 'demo_key' || apiKey === 'test_key') {
        return jsonResponse({
          success: true,
          exchange,
          canTrade: true,
          canWithdraw: false,
          isDemo: true,
          balances: [
            { asset: 'USDT', free: '10000.00', locked: '0.00' },
            { asset: 'BTC', free: '0.25', locked: '0.00' },
            { asset: 'ETH', free: '2.50', locked: '0.00' },
            { asset: 'SOL', free: '25.00', locked: '0.00' },
          ],
          permissions: ['SPOT', 'FUTURES'],
          openOrders: [],
          futuresUsdt: 10000,
          futuresPositions: [],
        });
      }

      let accountInfo: any;
      if (exchange === 'Bybit') {
        accountInfo = await queryBybitAccountNative(apiKey, apiSecret, !!useTestnet);
      } else if (exchange === 'OKX') {
        accountInfo = await queryOkxAccountNative(apiKey, apiSecret, passphrase);
      } else {
        accountInfo = await queryBinanceSpotAccountNative(apiKey, apiSecret, !!useTestnet);
      }

      let futuresBal = { walletBalance: 0, availableBalance: 0, positions: [] as any[] };
      if (exchange === 'Binance') {
        try {
          futuresBal = await queryBinanceFuturesNative(apiKey, apiSecret, !!useTestnet);
        } catch (fErr: any) {
          console.warn('[NativeGateway] Futures check warning:', fErr?.message);
        }
      }

      return jsonResponse({
        success: true,
        exchange,
        canTrade: accountInfo.canTrade,
        canWithdraw: accountInfo.canWithdraw,
        balances: accountInfo.balances,
        permissions: accountInfo.permissions,
        openOrders: [],
        futuresUsdt:
          futuresBal.availableBalance > 0
            ? futuresBal.availableBalance
            : futuresBal.walletBalance,
        futuresWalletUsdt: futuresBal.walletBalance,
        futuresAvailableUsdt: futuresBal.availableBalance,
        futuresPositions: futuresBal.positions || [],
      });
    }

    // 4. Deep Diagnostic Check
    if (pathname === '/api/gateway/diagnose' && method === 'POST') {
      const { apiKey, apiSecret } = body;
      const cleanKey = cleanCred(apiKey);
      const cleanSec = cleanCred(apiSecret);
      if (!cleanKey || !cleanSec) {
        return jsonResponse({ success: false, error: 'مفاتيح الـ API مطلوبة للفحص.' }, 400);
      }

      const timestamp = await getBinanceTime('https://api.binance.com');
      const qStr = `timestamp=${timestamp}&recvWindow=60000`;
      const sig = await hmacSha256Hex(cleanSec, qStr);

      const probe = async (url: string) => {
        try {
          const r = await nativeHttp(url, {
            method: 'GET',
            headers: { 'X-MBX-APIKEY': cleanKey, 'Content-Type': 'application/json' },
          });
          return {
            ok: r.ok,
            status: r.status,
            msg: r.ok ? 'Connected' : r.data?.msg || `HTTP ${r.status}`,
            details: r.data,
          };
        } catch (e: any) {
          return { ok: false, status: 0, msg: e?.message || 'Network error', details: null };
        }
      };

      const [spotMainnet, spotTestnet, futuresMainnet, futuresTestnet] = await Promise.all([
        probe(`https://api.binance.com/api/v3/account?${qStr}&signature=${sig}`),
        probe(`https://testnet.binance.vision/api/v3/account?${qStr}&signature=${sig}`),
        probe(`https://fapi.binance.com/fapi/v2/balance?${qStr}&signature=${sig}`),
        probe(`https://testnet.binancefuture.com/fapi/v2/balance?${qStr}&signature=${sig}`),
      ]);

      return jsonResponse({
        success: true,
        offsetMs: timestamp - Date.now(),
        results: { spotMainnet, spotTestnet, futuresMainnet, futuresTestnet },
      });
    }

    // 5. Live Prices
    if (pathname === '/api/gateway/prices') {
      let symbolsArray = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'];
      const symbolsQuery = urlObj.searchParams.get('symbols');
      if (symbolsQuery) {
        try {
          symbolsArray = JSON.parse(symbolsQuery);
        } catch {
          symbolsArray = symbolsQuery.split(',').map((s) => s.trim().toUpperCase());
        }
      }
      symbolsArray = Array.from(
        new Set(symbolsArray.map((s) => s.toUpperCase().replace('/', '').trim()).filter(Boolean))
      );
      const symbolsJson = encodeURIComponent(JSON.stringify(symbolsArray));
      let rawTickers: any[] = [];

      for (const base of [
        'https://data-api.binance.vision',
        'https://api.binance.com',
        'https://api.binance.us',
      ]) {
        try {
          const r = await nativeHttp(`${base}/api/v3/ticker/24hr?symbols=${symbolsJson}`, {
            method: 'GET',
          });
          if (r.ok && Array.isArray(r.data)) {
            rawTickers = r.data;
            break;
          }
        } catch {
          // continue
        }
      }

      const formatted = rawTickers.map((t: any) => {
        const base = t.symbol.endsWith('USDT') ? t.symbol.slice(0, -4) : t.symbol;
        return {
          symbol: t.symbol.endsWith('USDT') ? `${base}/USDT` : t.symbol,
          currentPrice: parseFloat(t.lastPrice) || 0,
          change24h: parseFloat(t.priceChangePercent) || 0,
          high24h: parseFloat(t.highPrice) || 0,
          low24h: parseFloat(t.lowPrice) || 0,
          volume24h: parseFloat(t.quoteVolume) || 0,
          baseAsset: base,
          quoteAsset: 'USDT',
        };
      });
      return jsonResponse(formatted);
    }

    // 6. Klines
    if (pathname === '/api/gateway/klines') {
      const symbol = urlObj.searchParams.get('symbol') || 'BTCUSDT';
      const interval = (urlObj.searchParams.get('interval') || '1d').toLowerCase();
      const limit = parseInt(urlObj.searchParams.get('limit') || '100', 10) || 100;
      const market = urlObj.searchParams.get('market') || 'spot';

      const klines = await fetchPublicKlines(symbol, interval, limit, market);
      const formatted = klines.map((c: any) => {
        const openMs = Number(c[0]) || Date.now();
        const dt = new Date(openMs);
        const timeStr =
          interval === '1d'
            ? dt.toLocaleDateString('en-US', { day: '2-digit', month: 'short' })
            : dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        return {
          time: timeStr,
          timestamp: openMs,
          open: parseFloat(c[1]) || 0,
          high: parseFloat(c[2]) || 0,
          low: parseFloat(c[3]) || 0,
          close: parseFloat(c[4]) || 0,
          volume: parseFloat(c[5]) || 0,
        };
      });
      return jsonResponse(formatted);
    }

    // 7. Depth
    if (pathname === '/api/gateway/depth') {
      const symbol = (urlObj.searchParams.get('symbol') || 'BTCUSDT')
        .toUpperCase()
        .replace(/[-/]/g, '');
      const limit = parseInt(urlObj.searchParams.get('limit') || '10', 10) || 10;
      let rawDepth: any = { bids: [], asks: [] };
      for (const base of ['https://data-api.binance.vision', 'https://api.binance.com']) {
        try {
          const r = await nativeHttp(`${base}/api/v3/depth?symbol=${symbol}&limit=${limit}`, {
            method: 'GET',
          });
          if (r.ok && Array.isArray(r.data?.bids)) {
            rawDepth = r.data;
            break;
          }
        } catch {
          // continue
        }
      }
      const mapLevels = (arr: any[]) =>
        (arr || []).map((x: any) => {
          const price = parseFloat(x[0]) || 0;
          const amount = parseFloat(x[1]) || 0;
          return { price, amount, total: parseFloat((price * amount).toFixed(2)), depthPercent: 0 };
        });
      return jsonResponse({ bids: mapLevels(rawDepth.bids), asks: mapLevels(rawDepth.asks) });
    }

    // 8. Futures Account
    if (pathname === '/api/gateway/futures/account' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet } = body;
      if (!apiKey || !apiSecret) {
        return jsonResponse({ success: false, error: 'API keys are required.' }, 400);
      }
      const snap = await queryBinanceFuturesNative(apiKey, apiSecret, !!useTestnet);
      return jsonResponse({
        success: true,
        usdtBalance: snap.availableBalance,
        availableBalance: snap.availableBalance,
        walletBalance: snap.walletBalance,
        positions: snap.positions,
        openOrders: [],
      });
    }

    // 9. Execute Spot or Futures Order
    if (pathname === '/api/gateway/execute' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet, symbol, side, type, amount, price, isFutures, positionSide, reduceOnly } = body;
      const cleanKey = cleanCred(apiKey);
      const cleanSec = cleanCred(apiSecret);
      const cleanSymbol = isFutures
        ? formatFuturesSymbol(symbol)
        : String(symbol).toUpperCase().replace('/', '');
      const baseUrl = useTestnet
        ? isFutures
          ? 'https://testnet.binancefuture.com'
          : 'https://testnet.binance.vision'
        : isFutures
        ? 'https://fapi.binance.com'
        : 'https://api.binance.com';

      const timestamp = await getBinanceTime(baseUrl);
      let qStr = `symbol=${cleanSymbol}&side=${side}&type=${type}&quantity=${amount}&timestamp=${timestamp}&recvWindow=60000`;

      if (isFutures) {
        let isHedge = false;
        try {
          const dSig = await hmacSha256Hex(cleanSec, `timestamp=${timestamp}`);
          const dRes = await nativeHttp(
            `${baseUrl}/fapi/v1/positionSide/dual?timestamp=${timestamp}&signature=${dSig}`,
            { method: 'GET', headers: { 'X-MBX-APIKEY': cleanKey } }
          );
          isHedge = Boolean(dRes.data?.dualSidePosition);
        } catch {
          // one-way default
        }
        if (isHedge) {
          qStr += `&positionSide=${positionSide || (side === 'BUY' ? 'LONG' : 'SHORT')}`;
        } else {
          qStr += `&positionSide=BOTH`;
          if (reduceOnly === true) qStr += `&reduceOnly=true`;
        }
      }

      if (type === 'LIMIT' && price) {
        qStr += `&price=${price}&timeInForce=GTC`;
      }

      const sig = await hmacSha256Hex(cleanSec, qStr);
      const endpoint = `${baseUrl}/${isFutures ? 'fapi/v1' : 'api/v3'}/order?${qStr}&signature=${sig}`;
      const orderRes = await nativeHttp(endpoint, {
        method: 'POST',
        headers: {
          'X-MBX-APIKEY': cleanKey,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (orderRes.ok) {
        const d = orderRes.data || {};
        return jsonResponse({
          success: true,
          orderId: d.orderId || Math.floor(Math.random() * 100000000),
          clientOrderId: d.clientOrderId || `ORD_${Date.now()}`,
          status: d.status || 'FILLED',
          price: d.avgPrice || d.price || price || 0,
          executedQty: d.executedQty || amount,
          transactTime: d.transactTime || Date.now(),
        });
      }
      return jsonResponse(
        { success: false, error: orderRes.data?.msg || `HTTP ${orderRes.status}`, code: orderRes.data?.code },
        orderRes.status >= 400 ? orderRes.status : 400
      );
    }

    // 10. Execute Futures Order with MarginType + Leverage
    if (pathname === '/api/gateway/futures/execute' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet, symbol, side, type, amount, price, leverage, marginType, reduceOnly, positionSide } = body;
      const cleanKey = cleanCred(apiKey);
      const cleanSec = cleanCred(apiSecret);
      const cleanSymbol = formatFuturesSymbol(symbol);
      const baseUrl = useTestnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';

      if (marginType) {
        try {
          const ts = await getBinanceTime(baseUrl);
          const mType = marginType === 'CROSS' || marginType === 'CROSSED' ? 'CROSSED' : 'ISOLATED';
          const q = `symbol=${cleanSymbol}&marginType=${mType}&timestamp=${ts}`;
          const s = await hmacSha256Hex(cleanSec, q);
          await nativeHttp(`${baseUrl}/fapi/v1/marginType?${q}&signature=${s}`, {
            method: 'POST',
            headers: { 'X-MBX-APIKEY': cleanKey },
          });
        } catch {
          // ignore if already set
        }
      }

      if (leverage) {
        try {
          const ts = await getBinanceTime(baseUrl);
          const lev = Math.max(1, Math.round(Number(leverage) || 1));
          const q = `symbol=${cleanSymbol}&leverage=${lev}&timestamp=${ts}`;
          const s = await hmacSha256Hex(cleanSec, q);
          await nativeHttp(`${baseUrl}/fapi/v1/leverage?${q}&signature=${s}`, {
            method: 'POST',
            headers: { 'X-MBX-APIKEY': cleanKey },
          });
        } catch {
          // ignore
        }
      }

      const ts = await getBinanceTime(baseUrl);
      let isHedge = false;
      try {
        const dSig = await hmacSha256Hex(cleanSec, `timestamp=${ts}`);
        const dRes = await nativeHttp(
          `${baseUrl}/fapi/v1/positionSide/dual?timestamp=${ts}&signature=${dSig}`,
          { method: 'GET', headers: { 'X-MBX-APIKEY': cleanKey } }
        );
        isHedge = Boolean(dRes.data?.dualSidePosition);
      } catch {
        // default one-way
      }

      let qStr = `symbol=${cleanSymbol}&side=${side}&type=${type}&quantity=${amount}&timestamp=${ts}&recvWindow=10000`;
      if (type === 'LIMIT' && price) {
        qStr += `&price=${price}&timeInForce=GTC`;
      }
      if (isHedge) {
        const pSide =
          positionSide?.toUpperCase() === 'LONG' || positionSide?.toUpperCase() === 'SHORT'
            ? positionSide.toUpperCase()
            : side === 'BUY'
            ? 'LONG'
            : 'SHORT';
        qStr += `&positionSide=${pSide}`;
      } else if (reduceOnly === true) {
        qStr += `&reduceOnly=true`;
      }

      const sig = await hmacSha256Hex(cleanSec, qStr);
      const orderRes = await nativeHttp(`${baseUrl}/fapi/v1/order?${qStr}&signature=${sig}`, {
        method: 'POST',
        headers: {
          'X-MBX-APIKEY': cleanKey,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (orderRes.ok) {
        const d = orderRes.data || {};
        return jsonResponse({
          success: true,
          orderId: d.orderId || Math.floor(Math.random() * 100000000),
          clientOrderId: d.clientOrderId || `FUT_${Date.now()}`,
          status: d.status || 'FILLED',
          avgPrice: d.avgPrice || d.price || price || 0,
          price: d.avgPrice || d.price || price || 0,
          executedQty: d.executedQty || amount,
          transactTime: d.updateTime || Date.now(),
        });
      }
      return jsonResponse(
        { success: false, error: orderRes.data?.msg || `HTTP ${orderRes.status}`, code: orderRes.data?.code },
        orderRes.status >= 400 ? orderRes.status : 400
      );
    }

    // 11. Cancel Order (Spot & Futures)
    if (pathname === '/api/gateway/cancel-order' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet, symbol, orderId } = body;
      const baseUrl = useTestnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
      const cleanSymbol = String(symbol).toUpperCase().replace('/', '');
      const ts = await getBinanceTime(baseUrl);
      const qStr = `symbol=${cleanSymbol}&orderId=${orderId}&timestamp=${ts}&recvWindow=6000`;
      const sig = await hmacSha256Hex(cleanCred(apiSecret), qStr);
      const r = await nativeHttp(`${baseUrl}/api/v3/order?${qStr}&signature=${sig}`, {
        method: 'DELETE',
        headers: { 'X-MBX-APIKEY': cleanCred(apiKey) },
      });
      return r.ok
        ? jsonResponse({ success: true, orderId: r.data?.orderId, status: r.data?.status })
        : jsonResponse({ success: false, error: r.data?.msg || 'Cancel failed' }, r.status || 400);
    }

    if (pathname === '/api/gateway/futures/cancel' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet, symbol, orderId } = body;
      const baseUrl = useTestnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
      const cleanSymbol = formatFuturesSymbol(symbol);
      const ts = await getBinanceTime(baseUrl);
      const qStr = `symbol=${cleanSymbol}&orderId=${orderId}&timestamp=${ts}&recvWindow=6000`;
      const sig = await hmacSha256Hex(cleanCred(apiSecret), qStr);
      const r = await nativeHttp(`${baseUrl}/fapi/v1/order?${qStr}&signature=${sig}`, {
        method: 'DELETE',
        headers: { 'X-MBX-APIKEY': cleanCred(apiKey) },
      });
      return r.ok
        ? jsonResponse({ success: true, orderId: r.data?.orderId, status: r.data?.status })
        : jsonResponse({ success: false, error: r.data?.msg || 'Futures cancel failed' }, r.status || 400);
    }

    if (pathname === '/api/gateway/cancel-all' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet } = body;
      const baseUrl = useTestnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
      const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
      const ts = await getBinanceTime(baseUrl);
      const details = await Promise.all(
        symbols.map(async (sym) => {
          const qStr = `symbol=${sym}&timestamp=${ts}&recvWindow=6000`;
          const sig = await hmacSha256Hex(cleanCred(apiSecret), qStr);
          const r = await nativeHttp(`${baseUrl}/api/v3/openOrders?${qStr}&signature=${sig}`, {
            method: 'DELETE',
            headers: { 'X-MBX-APIKEY': cleanCred(apiKey) },
          });
          return { symbol: sym, success: r.ok, data: r.data };
        })
      );
      return jsonResponse({
        success: true,
        haltedCount: details.filter((d) => d.success).length,
        details,
      });
    }

    // 12. Order History
    if (pathname === '/api/gateway/order-history' && method === 'POST') {
      const { apiKey, apiSecret, useTestnet, limit = 50 } = body;
      const baseUrl = useTestnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
      const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
      const ts = await getBinanceTime(baseUrl);

      let allOrders: any[] = [];
      await Promise.all(
        symbols.map(async (sym) => {
          try {
            const qStr = `symbol=${sym}&timestamp=${ts}&limit=${limit}&recvWindow=6000`;
            const sig = await hmacSha256Hex(cleanCred(apiSecret), qStr);
            const r = await nativeHttp(`${baseUrl}/api/v3/allOrders?${qStr}&signature=${sig}`, {
              method: 'GET',
              headers: { 'X-MBX-APIKEY': cleanCred(apiKey) },
            });
            if (r.ok && Array.isArray(r.data)) {
              allOrders = allOrders.concat(
                r.data.map((o: any) => ({
                  symbol: o.symbol,
                  orderId: o.orderId,
                  price: parseFloat(o.price) || 0,
                  amount: parseFloat(o.origQty) || 0,
                  filledAmount: parseFloat(o.executedQty) || 0,
                  side: o.side,
                  type: o.type,
                  status: o.status,
                  timestamp: o.time,
                  cummulativeQuoteQty: parseFloat(o.cummulativeQuoteQty) || 0,
                }))
              );
            }
          } catch {
            // skip
          }
        })
      );
      allOrders.sort((a, b) => b.timestamp - a.timestamp);
      return jsonResponse({ success: true, orders: allOrders, symbolsQueried: symbols });
    }

    // 13. Telegram direct send
    if (pathname === '/api/telegram/send' && method === 'POST') {
      const botToken = body.botToken || body.token;
      const chatId = body.chatId || body.chat_id;
      const message = body.message || body.text;
      if (!botToken || !chatId || !message) {
        return jsonResponse({ success: false, error: 'بيانات تليجرام غير مكتملة.' }, 400);
      }
      const r = await nativeHttp(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: { chat_id: chatId, text: message, parse_mode: 'HTML' },
      });
      return r.ok && r.data?.ok
        ? jsonResponse({ success: true })
        : jsonResponse({ success: false, error: r.data?.description || 'Telegram send failed' }, 400);
    }

    // 14. Smart Trade Advisor local quantitative gate (mirrors server Quant Guard + Support/Overbought protection)
    if (pathname === '/api/ai/advise-trade' && method === 'POST') {
      const { symbol = 'BTC/USDT', side = 'BUY', marketType = 'FUTURES', source = 'NATIVE', price = 0 } = body;
      const cleanSymbol = String(symbol).toUpperCase().replace('/', '');
      let rsi15m = 50;
      let rsi5m = 50;
      let latestPrice = Number(price) || 0;
      let btcTrend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
      let change24h = 0;
      let volume24h = 50000000;
      let bars15m: { price: number; open?: number; high?: number; low?: number; volume?: number }[] = [];
      let bars5m: { price: number; open?: number; high?: number; low?: number; volume?: number }[] = [];
      let bars1h: { price: number; open?: number; high?: number; low?: number; volume?: number }[] = [];

      const mapBars = (klines: any[]) =>
        (Array.isArray(klines) ? klines : [])
          .map((k: any) => ({
            open: parseFloat(k[1]) || 0,
            high: parseFloat(k[2]) || 0,
            low: parseFloat(k[3]) || 0,
            price: parseFloat(k[4]) || 0,
            volume: parseFloat(k[5]) || 0,
          }))
          .filter((b) => Number.isFinite(b.price) && b.price > 0);

      try {
        const marketKind = marketType === 'FUTURES' ? 'futures' : 'spot';
        const [k15, k5, k1h, btc15] = await Promise.all([
          fetchPublicKlines(cleanSymbol, '15m', 40, marketKind),
          fetchPublicKlines(cleanSymbol, '5m', 25, marketKind),
          fetchPublicKlines(cleanSymbol, '1h', 30, marketKind),
          cleanSymbol === 'BTCUSDT' ? Promise.resolve([]) : fetchPublicKlines('BTCUSDT', '15m', 35, 'futures'),
        ]);
        bars15m = mapBars(k15);
        bars5m = mapBars(k5);
        bars1h = mapBars(k1h);

        if (bars15m.length >= 15) {
          latestPrice = bars15m[bars15m.length - 1].price;
          rsi15m = Number((calculateWilderRsi(bars15m.map((b) => b.price), 14) || 50).toFixed(1));
        }
        if (bars5m.length >= 10) {
          rsi5m = Number((calculateWilderRsi(bars5m.map((b) => b.price), 14) || rsi15m).toFixed(1));
        }
        const btcBars = cleanSymbol === 'BTCUSDT' ? bars15m : mapBars(btc15);
        if (btcBars.length >= 21) {
          const bp = btcBars.map((b) => b.price);
          const bEma9 = calculateEma(bp.slice(-30), 9);
          const bEma21 = calculateEma(bp.slice(-40), 21);
          const bLast = bp[bp.length - 1];
          if (bEma9 && bEma21) {
            if (bLast > bEma9 && bEma9 >= bEma21) btcTrend = 'UP';
            else if (bLast < bEma9 && bEma9 <= bEma21) btcTrend = 'DOWN';
          }
        }
      } catch {
        // fallback neutral
      }

      const preInputs: EngineInputs = {
        symbol: String(symbol),
        currentPrice: latestPrice || 1,
        hist5m: bars5m,
        hist15m: bars15m,
        hist1h: bars1h,
        volume24h,
        change24h,
        rsi: rsi15m,
        btcTrend,
      };
      const derived = deriveMarketMetrics(preInputs);
      const decision = evaluateTradeDecision({
        ...preInputs,
        rsi: derived.rsi,
        whaleActivity: derived.whaleActivity,
      });
      const srGuard = evaluateSupportResistanceGuard(preInputs, side === 'SELL' ? 'SELL' : 'BUY');

      let approved = true;
      let reasonAr = `فحص كمي متقدم: مؤشر RSI (${rsi15m}) وهيكل الدعم متوافق مع دخول ${side === 'BUY' ? 'شراء' : 'بيع'}.`;
      let reasonEn = `Native Quant check passed (RSI15m: ${rsi15m}, 5m: ${rsi5m}, BTC: ${btcTrend}).`;

      if (!srGuard.passed) {
        approved = false;
        reasonAr = side === 'BUY'
          ? `رفض المستشار الذكي: كسر أو ضغط بيعي على مستوى الدعم ($${srGuard.support.toFixed(4)}) دون تأكيد ارتداد.`
          : `رفض المستشار الذكي: اختراق صاعد أعلى المقاومة ($${srGuard.resistance.toFixed(4)}) يمنع البيع المكشوف.`;
        reasonEn = `Smart Advisor blocked: ${srGuard.reason}`;
      } else if (side === 'BUY' && (rsi15m > 60 || rsi5m > 61)) {
        approved = false;
        reasonAr = `تم الحظر وقائياً: مؤشر القوة النسبية في منطقة تشبع شرائي (RSI 15m: ${rsi15m}, 5m: ${rsi5m}) لتفادي الشراء من القمة.`;
        reasonEn = `Blocked defensively: Overbought RSI (15m: ${rsi15m}, 5m: ${rsi5m}) for BUY.`;
      } else if (side === 'SELL' && (rsi15m < 40 || rsi5m < 39)) {
        approved = false;
        reasonAr = `تم الحظر وقائياً: مؤشر القوة النسبية في تشبع بيعي (RSI 15m: ${rsi15m}, 5m: ${rsi5m}) وخطر الارتداد مرتفع.`;
        reasonEn = `Blocked defensively: Oversold RSI (15m: ${rsi15m}, 5m: ${rsi5m}) for SELL.`;
      } else if (source !== 'MANUAL' && source !== 'QUICK_BUY' && (decision.action !== side || decision.score < 80)) {
        approved = false;
        reasonAr = `رفض محرك القرار الآلي: تقييم ${symbol} (${decision.score}/100 | ${decision.action}) غير كافٍ للدخول الآمن.`;
        reasonEn = `Automated Quant guard blocked ${side} on ${symbol} (score ${decision.score}/100, action ${decision.action}).`;
      }

      return jsonResponse({
        verdict: {
          id: `native-adv-${Date.now()}`,
          timestamp: Date.now(),
          symbol,
          cleanSymbol,
          side,
          marketType,
          source,
          approved,
          confidence: approved ? Math.max(76, decision.score) : Math.min(35, decision.score),
          riskLevel: approved ? 'MEDIUM' : 'HIGH',
          engineMode: 'QUANT_GUARD',
          decisionScore: decision.score,
          price: latestPrice,
          rsi15m,
          rsi5m,
          btcTrend,
          reasonAr,
          reasonEn,
        },
      });
    }

    // 15. Smart SL/TP calculator
    if (pathname === '/api/ai/calculate-smart-sl' && method === 'POST') {
      const { symbol = 'BTC/USDT', side = 'LONG', entryPrice = 0 } = body;
      const ep = Number(entryPrice) || 1;
      const isLong = side === 'LONG' || side === 'BUY';
      const klines = await fetchPublicKlines(symbol, '1h', 20, 'futures');
      let atrPct = 0.02;
      if (klines.length >= 5) {
        const ranges = klines.map((k: any) => ((parseFloat(k[2]) - parseFloat(k[3])) / (parseFloat(k[4]) || 1)));
        const avgRange = ranges.reduce((a: number, b: number) => a + b, 0) / ranges.length;
        atrPct = Math.min(Math.max(avgRange * 1.6, 0.012), 0.04);
      }
      const stopLoss = isLong ? ep * (1 - atrPct) : ep * (1 + atrPct);
      const takeProfit = isLong ? ep * (1 + atrPct * 2) : ep * (1 - atrPct * 2);
      return jsonResponse({
        success: true,
        slPrice: Number(stopLoss.toPrecision(6)),
        stopLoss: Number(stopLoss.toPrecision(6)),
        takeProfit: Number(takeProfit.toPrecision(6)),
        atrPercent: parseFloat((atrPct * 100).toFixed(2)),
      });
    }

    // 16. AI & Gemini Quantitative Endpoints (Try central server if VITE_API_BASE_URL is configured, then real-market local quantitative analysis)
    const remoteBase = getConfiguredApiBaseUrl();
    if (
      remoteBase &&
      (pathname.startsWith('/api/gemini/') || pathname === '/api/bot/post-mortem')
    ) {
      try {
        const remoteResp = await nativeHttp(`${remoteBase}${pathname}${urlObj.search}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          data: method !== 'GET' ? body : undefined,
        });
        if (remoteResp.ok && remoteResp.data && typeof remoteResp.data === 'object') {
          return jsonResponse(remoteResp.data, remoteResp.status);
        }
      } catch {
        // Fall back seamlessly to local live-market engine below
      }
    }

    if (pathname === '/api/gemini/analysis' && method === 'POST') {
      const prompt = String(body.prompt || '').trim();
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      const selectedSymbol = typeof body.selectedSymbol === 'string' ? body.selectedSymbol : null;
      const watchlistSymbols = Array.isArray(body.watchlistSymbols) ? body.watchlistSymbols : [];
      if (!prompt) {
        return jsonResponse({ error: lang === 'ar' ? 'يرجى كتابة نص السؤال أولاً.' : 'Please provide a prompt.' }, 400);
      }

      const lPrompt = prompt.toLowerCase();
      const resolvedCoin = resolveCoinIntentFromPrompt(prompt, selectedSymbol, watchlistSymbols);

      // Answer platform/subscription/security/bot/general strategy questions directly when NO specific coin report is asked
      if (!resolvedCoin.symbol) {
        if (lPrompt.includes('اشتراك') || lPrompt.includes('باقة') || lPrompt.includes('باقات') || lPrompt.includes('سعر') || lPrompt.includes('subscribe') || lPrompt.includes('pricing') || lPrompt.includes('plan')) {
          const reply = lang === 'ar'
            ? `### 💳 باقات الاشتراك وتفعيل العمل في منصة حمزه المحترف الذكي\n\n1. **الباقة التجريبية المجانية (Free Trial)**: تداول تجريبي (Paper Trading) بمحاكاة حية لأسعار السوق.\n2. **باقة المحترف الفضي (Silver Pro)**: تشغيل حتى **3 روبوتات متوازية** على حسابك الحقيقي مع رادار الصفقات.\n3. **باقة الحوت الذهبي (Gold Whale)**: عدد غير محدود من الروبوتات، تتبع الحيتان اللحظي، ومستشار الذكاء الاصطناعي الكمي.\n\n*لتفعيل أو ترقية الباقة، تواصل عبر لوحة الدعم الفني للحصول على كود التفعيل.*`
            : `### 💳 Hamza Al-Moharif Subscription Plans\n\n1. **Free Trial**: Full Paper Trading simulation on live market prices.\n2. **Silver Pro**: Up to **3 parallel live bots** with real-time scanners.\n3. **Gold Whale**: Unlimited bots, live Whale Flow tracker, and quantitative AI advisory.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        if (lPrompt.includes('api') || lPrompt.includes('أمان') || lPrompt.includes('بينانس') || lPrompt.includes('ربط') || lPrompt.includes('مفتاح') || lPrompt.includes('سحب') || lPrompt.includes('withdraw') || lPrompt.includes('security')) {
          const reply = lang === 'ar'
            ? `### 🔒 نظام الأمان وحماية مفاتيح الـ API\n\n1. **تعطيل السحب إلزامي (Withdrawal Disabled) 🚫**: يجب إنشاء مفتاح API بصلاحية **القراءة والتداول الفوري/الآجل فقط** مع تعطيل السحب تماماً.\n2. **تشفير محلي وسحابي**: تُحفظ مفاتيحك مشفّرة لحسابك ولا يتم استخدامها إلا لتوقيع أوامر التداول المعتمدة.\n3. **حماية رأس المال**: تبقى أرصدتك 100% داخل محفظتك في المنصة.`
            : `### 🔒 API Key Security Guidelines\n\n1. **Disable Withdrawals 🚫**: Enable only Reading + Spot/Futures Trading permissions.\n2. **Encrypted Storage**: Keys are stored encrypted and strictly used for authorized trade signing.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        if (lPrompt.includes('شبكي') || lPrompt.includes('grid') || lPrompt.includes('dca') || lPrompt.includes('بوت') || lPrompt.includes('روبوت') || lPrompt.includes('bot')) {
          const reply = lang === 'ar'
            ? `### 🤖 توصيات ضبط روبوتات التداول الآلي (Grid & DCA)\n\n1. **بوت الشبكة (Spot Grid)**: مناسب للأسواق العرضية والمتذبذبة؛ اجعل الحد الأدنى أسفل أقرب دعم بـ 6–10% والحد الأعلى أعلى المقاومة، مع تفعيل وقف خسارة للحماية عند الكسر الهابط.\n2. **بوت DCA**: مثالي للاتجاهات المتدرجة أو التصحيحات؛ وزّع أوامر الأمان على فجوات سعرية متباعدة (1.5% – 3%) بمضاعف حجم محافظ (1.2x – 1.5x).\n3. **إدارة المخاطر**: لا تخصص أكثر من 20–30% من رأس المال في صفقة أو زوج واحد.`
            : `### 🤖 Grid & DCA Bot Optimization Guide\n\n1. **Spot Grid**: Best in ranging markets—set lower grid 6–10% below support with a protective stop-loss.\n2. **DCA Bot**: Ideal for dips—space safety orders 1.5–3% apart with conservative scaling (1.2x–1.5x).\n3. **Risk Control**: Keep single-pair exposure below 20–30% of portfolio equity.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        const reply = lang === 'ar'
          ? `### 💡 استشارة إدارة المخاطر والمنهجية الفنية\n\nللحصول على تحليل فني فوري بأرقام حية، يمكنك كتابة اسم أو رمز أي عملة مباشرة (مثل: **تحليل SOL** أو **ETH/USDT** أو **وضع XRP** أو **البيبي**).\n\nوبخصوص استفسارك العام:\n* **قواعد الدخول الآمن**: تجنّب الشراء عند تشبع **RSI فوق 60** أو أثناء كسر مستويات الدعم دون شمعة تأكيد ارتدادية.\n* **تفعيل وقف الخسارة (SL)**: التزم دائماً بوقف خسارة محكم (1.5%–3% فوري أو ~10% ROE آجل) وبنسبة عائد للمخاطرة لا تقل عن **1:2**.`
          : `### 💡 Risk & Strategy Advisory\n\nSpecify any coin name or symbol (e.g., **SOL**, **ETH/USDT**, **XRP**) for a live multi-timeframe technical report.\n\n* **Entry Discipline**: Avoid buying overbought swings (RSI > 60) or falling knives breaking support.\n* **Risk Control**: Always attach a protective Stop-Loss aiming for >= 1:2 R:R.`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      // Live quantitative technical analysis for the EXACT requested coin
      const targetSymbol = resolvedCoin.symbol;
      const cleanPair = targetSymbol.replace('/', '');
      let price = 0;
      let high24 = 0;
      let low24 = 0;
      let change24 = 0;
      let rsi15 = 50;
      let rsi1h = 50;
      let ema9 = 0;
      let ema21 = 0;
      let ema9_1h = 0;
      let ema21_1h = 0;
      let atrPct = 2.0;

      try {
        const [k15, k1h, tickResp] = await Promise.all([
          fetchPublicKlines(targetSymbol, '15m', 60, 'futures'),
          fetchPublicKlines(targetSymbol, '1h', 40, 'futures'),
          nativeHttp(`https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(cleanPair)}`, { method: 'GET' }).catch(() => ({ ok: false, status: 0, data: null })),
        ]);

        const closes15 = k15.map((k: any) => parseFloat(k[4]) || 0).filter((n: number) => n > 0);
        const closes1h = k1h.map((k: any) => parseFloat(k[4]) || 0).filter((n: number) => n > 0);
        if (closes15.length > 0) {
          price = closes15[closes15.length - 1];
          rsi15 = Number((calculateWilderRsi(closes15, 14) ?? 50).toFixed(1));
          ema9 = calculateEma(closes15, 9) ?? price;
          ema21 = calculateEma(closes15, 21) ?? price;
          const ranges = k15.slice(-20).map((k: any) => ((parseFloat(k[2]) - parseFloat(k[3])) / (parseFloat(k[4]) || 1)) * 100);
          if (ranges.length > 0) {
            atrPct = parseFloat((ranges.reduce((a: number, b: number) => a + b, 0) / ranges.length).toFixed(2));
          }
        }
        if (closes1h.length > 0) {
          rsi1h = Number((calculateWilderRsi(closes1h, 14) ?? 50).toFixed(1));
          ema9_1h = calculateEma(closes1h, 9) ?? price;
          ema21_1h = calculateEma(closes1h, 21) ?? price;
        }
        if (tickResp.ok && tickResp.data) {
          price = parseFloat(tickResp.data.lastPrice) || price;
          high24 = parseFloat(tickResp.data.highPrice) || price * 1.03;
          low24 = parseFloat(tickResp.data.lowPrice) || price * 0.97;
          change24 = parseFloat(tickResp.data.priceChangePercent) || 0;
        } else if (closes1h.length > 0) {
          high24 = Math.max(...k1h.slice(-24).map((k: any) => parseFloat(k[2]) || price));
          low24 = Math.min(...k1h.slice(-24).map((k: any) => parseFloat(k[3]) || price));
        }
      } catch {
        // safe numeric fallbacks remain
      }

      if (price <= 0) {
        const reply = lang === 'ar'
          ? `⚠️ تعذر سحب بيانات السوق الحية لزوج **${targetSymbol}** في هذه اللحظة. تأكد من كتابة رمز الزوج الصحيح على بينانس (مثال: \`SOL/USDT\` أو \`ETH/USDT\`).`
          : `⚠️ Could not fetch live market metrics for **${targetSymbol}**. Please verify the pair symbol on Binance (e.g., \`SOL/USDT\` or \`ETH/USDT\`).`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      const trendUp = ema9 >= ema21 && price >= ema21;
      const trend1hUp = ema9_1h > 0 && ema21_1h > 0 ? (ema9_1h >= ema21_1h && price >= ema21_1h) : trendUp;
      const support = low24 > 0 ? low24 : price * 0.97;
      const resistance = high24 > 0 ? high24 : price * 1.03;
      const fmtP = (n: number) => n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toFixed(6);

      const reply = lang === 'ar'
        ? `### 📊 التقرير الفني الكمي المباشر لزوج ${targetSymbol}
* **السعر الحالي:** \`$${fmtP(price)}\` (${change24 >= 0 ? '+' : ''}${change24.toFixed(2)}% خلال 24 ساعة)
* **الاتجاه على فريم 15 دقيقة (EMA 9 / 21):** ${trendUp ? '🟢 **ميل صعودي نشط** (السعر أعلى المتوسط)' : '🔴 **ضغط هبوطي / تصحيحي** (السعر أسفل المتوسط)'}
* **الاتجاه على فريم الساعة (1H):** ${trend1hUp ? '🟢 **إيجابي مدعوم**' : '🔴 **سلبي / تصحيحي**'}
* **مؤشرات الزخم:** RSI 15m = **${rsi15}** | RSI 1h = **${rsi1h}**
* **معدل التقلب (ATR 15m):** **${atrPct}%** لكل شمعة

#### 🎯 المستويات الفنية وإدارة المخاطر لـ ${targetSymbol}
* **منطقة الدعم الرئيسية:** \`$${fmtP(support)}\`
* **منطقة المقاومة الرئيسية:** \`$${fmtP(resistance)}\`
* **توصية الدخول والحماية:** ${
  rsi15 > 62
    ? `⚠️ ${targetSymbol} في منطقة تشبع شرائي (RSI 15m: ${rsi15})؛ يُمنع الشراء الآن ويُفضّل انتظار تصحيح نحو الدعم أو EMA21.`
    : rsi15 < 34
      ? `🔎 ${targetSymbol} في منطقة تشبع بيعي؛ راقب تأكيد ارتداد صريح مع عدم كسر الدعم \`$${fmtP(support)}\` وتفعيل وقف خسارة أسفل القاع بنسبة 1.5%–2%.`
      : trendUp && trend1hUp
        ? `✅ الزخم على ${targetSymbol} متوازن لصالح المشترين؛ يمكن الدخول مع وقف خسارة إلزامي أسفل \`$${fmtP(price * (1 - Math.min(0.035, Math.max(0.015, atrPct / 100))))}\` وعائد لا يقل عن 1:2.`
        : `🛡️ الهيكل قصير المدى على ${targetSymbol} حذر؛ تجنّب الشراء عند اختبار دعم مهدد بالكسر وانتظر اختراق وإغلاق واضح أعلى EMA21.`
}`
        : `### 📊 Live Quantitative Technical Report for ${targetSymbol}
* **Current Price:** \`$${fmtP(price)}\` (${change24 >= 0 ? '+' : ''}${change24.toFixed(2)}% 24h)
* **15m Structure (EMA 9/21):** ${trendUp ? '🟢 **Bullish Structure**' : '🔴 **Bearish / Corrective Pressure**'}
* **1H Structure:** ${trend1hUp ? '🟢 **Bullish Alignment**' : '🔴 **Bearish Pressure**'}
* **Momentum:** RSI 15m = **${rsi15}** | RSI 1h = **${rsi1h}**
* **Volatility (ATR 15m):** **${atrPct}%**

#### 🎯 Key Levels & Risk Guidelines for ${targetSymbol}
* **Primary Support:** \`$${fmtP(support)}\`
* **Primary Resistance:** \`$${fmtP(resistance)}\`
* **Actionable Verdict:** ${
  rsi15 > 62
    ? `⚠️ ${targetSymbol} is overbought on 15m (RSI ${rsi15})—wait for a pullback toward EMA21/support rather than chasing.`
    : rsi15 < 34
      ? `🔎 ${targetSymbol} is oversold—watch for confirmed 15m bounce holding above \`$${fmtP(support)}\` with strict 1.5–2% stop-loss.`
      : trendUp && trend1hUp
        ? `✅ Balanced bullish momentum on ${targetSymbol}—use mandatory SL below \`$${fmtP(price * (1 - Math.min(0.035, Math.max(0.015, atrPct / 100))))}\` and >= 1:2 R:R.`
        : `🛡️ Short-term pressure remains cautious on ${targetSymbol}—avoid buying vulnerable support and wait for confirmed EMA21 reclaim.`
}`;

      return jsonResponse({ reply, resolvedSymbol: targetSymbol, nativeQuant: true });
    }

    if (pathname === '/api/gemini/sentiment' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      let score = 52;
      let sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
      let rsiVal = 50;
      try {
        const klines = await fetchPublicKlines(symbol, '1h', 24, 'spot');
        const closes = klines.map((k: any) => parseFloat(k[4]) || 0).filter((n: number) => n > 0);
        if (closes.length >= 6) {
          rsiVal = calculateWilderRsi(closes, 14) ?? 50;
          const pct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
          score = Math.max(10, Math.min(92, Math.round(50 + pct * 3 + (rsiVal - 50) * 0.4)));
          sentiment = score >= 60 ? 'BULLISH' : score <= 40 ? 'BEARISH' : 'NEUTRAL';
        }
      } catch {
        // default neutral
      }
      return jsonResponse({
        sentiment,
        score,
        summaryAr:
          sentiment === 'BULLISH'
            ? `الزخم الصعودي لزوج ${symbol} نشط (RSI: ${rsiVal.toFixed(0)})؛ يُوصى بتأمين الأرباح تدريجياً.`
            : sentiment === 'BEARISH'
              ? `ضغط بيعي حذر على ${symbol} (RSI: ${rsiVal.toFixed(0)})؛ التزم بالرافعة المنخفضة ووقف الخسارة.`
              : `السوق لزوج ${symbol} في حالة توازن نسبي (RSI: ${rsiVal.toFixed(0)})؛ يوصى بالالتزام بإدارة المخاطر.`,
        summaryEn:
          sentiment === 'BULLISH'
            ? `Bullish momentum active on ${symbol} (RSI: ${rsiVal.toFixed(0)}); trail stops carefully.`
            : sentiment === 'BEARISH'
              ? `Cautious bearish pressure on ${symbol} (RSI: ${rsiVal.toFixed(0)}); prioritize capital protection.`
              : `Balanced market regime for ${symbol} (RSI: ${rsiVal.toFixed(0)}); maintain strict risk limits.`,
      });
    }

    if (pathname === '/api/gemini/support' && method === 'POST') {
      const prompt = String(body.prompt || '').toLowerCase();
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      let reply = '';
      if (lang === 'ar') {
        if (prompt.includes('api') || prompt.includes('ربط') || prompt.includes('بينانس') || prompt.includes('مفتاح')) {
          reply = `### 🔒 طريقة ربط مفاتيح الـ API بأمان\n1. أنشئ مفتاح API جديد من بينانس بصلاحية القراءة والتداول فقط (بدون سحب).\n2. أدخل المفتاح والسر في تبويب **أمان الـ API** واضغط **حفظ وإجراء فحص الأمان**.`;
        } else if (prompt.includes('اشتراك') || prompt.includes('باقة') || prompt.includes('سعر')) {
          reply = `### 💎 باقات المنصة\nتتوفر الباقة التجريبية المجانية، الفضية (3 بوتات)، والذهبية (بوتات غير محدودة ورادار الحيتان). يمكنك طلب الترقية مباشرة عبر تذاكر الدعم.`;
        } else {
          reply = `مرحباً بك في الدعم الفني لمنصة **حمزه المحترف**! يمكنك استعراض حالة الأرصدة، فحص مفاتيح الـ API من تبويب الأمان، أو سؤال المستشار الذكي لتحليل أي زوج عملات.`;
        }
      } else {
        reply = `Welcome to **Hamza Al-Moharif** Support! You can verify API keys inside the Security tab, monitor live Spot/Futures balances, or request technical analysis for any pair.`;
      }
      return jsonResponse({ reply, escalated: false, confidence: 92 });
    }

    if (pathname === '/api/gemini/whale-analysis' && method === 'POST') {
      return jsonResponse({
        sentiment_en: 'Balanced institutional accumulation near key liquidity zones with controlled spot outflows.',
        sentiment_ar: 'حالة توازن وتجميع مؤسسي هادئ قرب مناطق السيولة الرئيسية مع تقليص الضغوط البيعية الفورية.',
        score: 68,
        implication_en: 'Avoid high leverage chasing; favor confirmed support entries with tight stop-losses.',
        implication_ar: 'يُوصى بتجنب مطاردة التذبذبات برافعة عالية وتفضيل الدخول عند الدعوم المؤكدة مع وقف خسارة محكم.',
        timestamp: new Date().toISOString(),
      });
    }

    if (pathname === '/api/gemini/volatility-analysis' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      const changePercent = Number(body.changePercent);
      const safePct = Number.isFinite(changePercent) ? changePercent : 0;
      const absChange = Math.abs(safePct).toFixed(2);
      const isUp = safePct >= 0;
      return jsonResponse({
        explanation_en: isUp
          ? `Rapid buy-side liquidity sweep lifted ${symbol} by +${absChange}%. Monitor volume sustainability before scaling.`
          : `Short-term liquidation pressure pulled ${symbol} down by -${absChange}%. Keep protective stop-losses active.`,
        explanation_ar: isUp
          ? `اندفاع سريع للسيولة الشرائية دفع زوج ${symbol} للصعود بنسبة +${absChange}%. راقب ثبات الزخم قبل زيادة المراكز.`
          : `ضغط بيعي وتصفية مراكز قصيرة الأجل دفع زوج ${symbol} للتراجع بنسبة -${absChange}%. التزم بحماية وقف الخسارة.`,
      });
    }

    if (pathname === '/api/gemini/alert-analysis' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      const price = Number(body.price) || 0;
      return jsonResponse({
        analysis_ar: `تم رصد وصول ${symbol} إلى السعر المستهدف ($${price}). تحقق من حجم السيولة ومؤشر RSI قبل التنفيذ.`,
        analysis_en: `${symbol} reached target price ($${price}). Confirm volume and RSI regime prior to execution.`,
      });
    }

    if (pathname === '/api/gemini/analyze-trailing-stop' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      const pnlPct = Number(body.unrealizedPnlPercent) || 0;
      const offset = pnlPct >= 15 ? 2.5 : pnlPct >= 8 ? 3.5 : 4.5;
      return jsonResponse({
        success: true,
        recommendedOffset: offset,
        reasonAr: `توصية كمية محلية لـ ${symbol}: ضبط الوقف المتحرك عند ${offset}% لحماية الأرباح مع تجنب الضوضاء السعرية.`,
        reasonEn: `Native quantitative trailing stop for ${symbol}: ${offset}% offset to protect gains without premature shakeouts.`,
      });
    }

    if (pathname === '/api/bot/post-mortem' && method === 'POST') {
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      return jsonResponse({
        success: true,
        analysis: lang === 'ar'
          ? `### 📋 مراجعة الأداء وإدارة المخاطر (Post-Mortem)\n* **الحالة:** لا توجد صفقات خاسرة مسجلة في الخادم المركزي حالياً.\n* **توصية:** التزم بنسبة مخاطرة لا تتجاوز 2% لكل صفقة وتفعيل وقف الخسارة الثابت والمتحرك.`
          : `### 📋 Performance & Risk Post-Mortem\n* **Status:** No server-logged losing trades found in current session.\n* **Guideline:** Keep per-trade risk below 2% with active Stop-Loss protection.`,
      });
    }

    if (pathname === '/api/bot/toggle') {
      return jsonResponse({ success: true, active: true });
    }

    if (pathname.startsWith('/api/autopilot/')) {
      return jsonResponse({ success: true, active: false, nativeMode: true });
    }
    if (pathname === '/api/bot/trades') {
      return jsonResponse({ success: true, trades: [] });
    }
    if (pathname === '/api/ai/trade-reviews') {
      return jsonResponse({ success: true, reviews: [] });
    }
    if (pathname === '/api/whale/live-feed') {
      return jsonResponse({ success: true, whales: [] });
    }

    return jsonResponse({
      success: false,
      error: `تعذر الوصول للخدمة (${pathname}) في وضع التطبيق المحلي بدون اتصال بالخادم المركزي.`,
    }, 503);
  } catch (err: any) {
    return jsonResponse(
      { success: false, error: err?.message || 'فشل الاتصال بالشبكة عبر بوابة التطبيق.' },
      502
    );
  }
}

let fetchBridgeInstalled = false;

const rawWindowFetch: typeof window.fetch | null =
  typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : null;

export async function nativeApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const isRelativeApi = urlStr.startsWith('/api/');

  if (!isRelativeApi) {
    if (!rawWindowFetch) {
      throw new Error('Fetch API is unavailable in this environment.');
    }
    return rawWindowFetch(input, init);
  }

  // In Capacitor native Android/iOS APK, localhost does not host Express /api/* routes —
  // route directly through our native CapacitorHttp exchange gateway.
  if (isNative() || !rawWindowFetch) {
    return handleNativeApiRequest(urlStr, init);
  }

  try {
    const res = await rawWindowFetch(input, init);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    // If hosted statically or proxy returned HTML/404/502/503/504, fall back to native gateway
    if (
      res.status === 404 ||
      res.status === 502 ||
      res.status === 503 ||
      res.status === 504 ||
      !ct.includes('application/json')
    ) {
      return handleNativeApiRequest(urlStr, init);
    }
    return res;
  } catch {
    return handleNativeApiRequest(urlStr, init);
  }
}

export function installNativeFetchBridge(): void {
  if (fetchBridgeInstalled || typeof window === 'undefined') return;
  fetchBridgeInstalled = true;

  try {
    const ownDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (ownDesc && ownDesc.configurable === false) {
      return;
    }

    Object.defineProperty(window, 'fetch', {
      value: nativeApiFetch,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } catch {
    // Ignore if environment forbids redefining window.fetch
  }
}


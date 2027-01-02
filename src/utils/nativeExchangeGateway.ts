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
  detectFirstCandleRebound,
  evaluateRisk,
  EngineInputs,
  computeHorizonTradePlan,
  resolveEffectiveHorizonProfile,
  normalizeTradingHorizon,
} from '../engine/index';
import { resolveCoinIntentFromPrompt } from './coinResolver';
import { recordPositionTimeframe, removePositionTimeframe } from './positionTimeframes';

const getHorizonScanTfs = (hz: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM'): string[] => {
  if (hz === 'LONG_TERM') return ['6h', '1d', '1w', '1M'];
  if (hz === 'MEDIUM_TERM') return ['1h', '2h', '4h'];
  return ['5m', '15m', '30m'];
};

const getHorizonTriad = (hz: 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM'): { entry: string; anchor: string; macro: string } => {
  if (hz === 'LONG_TERM') return { entry: '6h', anchor: '1d', macro: '1w' };
  if (hz === 'MEDIUM_TERM') return { entry: '1h', anchor: '2h', macro: '4h' };
  return { entry: '5m', anchor: '15m', macro: '1h' };
};

const isNative = (): boolean => {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // ignore
  }
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean((window as any)?.Capacitor?.isNativePlatform?.())
    );
  } catch {
    return false;
  }
};

export const API_BASE_STORAGE_KEY = 'almoharif_api_base_url';
export const VPS_OFFLOAD_STORAGE_KEY = 'almoharif_vps_offload_enabled';
export const VPS_TOKEN_STORAGE_KEY = 'almoharif_vps_access_token';
const NATIVE_ADVISOR_REVIEWS_KEY = 'almoharif_native_advisor_reviews_v1';
const NATIVE_AUTOPILOT_KEY = 'almoharif_native_autopilot_v1';
const NATIVE_BOT_TRADES_KEY = 'almoharif_native_bot_trades_v1';
const NATIVE_BOT_ENABLED_KEY = 'almoharif_native_bot_enabled_v1';

const isBareIpv4WithOptionalPort = (val: string): boolean =>
  /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?(?:\/.*)?$/.test(val);

export const normalizeServerBaseUrl = (raw: string): string => {
  let cleaned = String(raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim()
    .replace(/\/+$/, '');
  if (!cleaned) return '';
  cleaned = cleaned.replace(/\/api(?:\/health)?$/i, '').replace(/\/+$/, '');
  if (!cleaned) return '';
  if (
    cleaned.includes('localhost') ||
    cleaned.includes('127.0.0.1') ||
    cleaned.startsWith('capacitor://') ||
    cleaned.startsWith('file://')
  ) {
    return '';
  }
  if (!/^https?:\/\//i.test(cleaned)) {
    return isBareIpv4WithOptionalPort(cleaned) ? `http://${cleaned}` : `https://${cleaned}`;
  }
  return cleaned;
};

const SHARED_PLATFORM_URL = 'https://ais-pre-u7un6hh2e475uaiehqhwxn-395727155540.europe-west2.run.app';

export const isCustomVpsServerUrl = (url: string): boolean => {
  const norm = normalizeServerBaseUrl(url);
  if (!norm) return false;
  return !norm.includes('ais-pre-') && !norm.includes('ais-dev-');
};

export const getStoredExplicitServerUrl = (): string => {
  try {
    const storedBase =
      typeof window !== 'undefined' ? window.localStorage?.getItem(API_BASE_STORAGE_KEY) : '';
    const envBase = (import.meta as any)?.env?.VITE_API_BASE_URL;
    return normalizeServerBaseUrl(String(storedBase || envBase || ''));
  } catch {
    return '';
  }
};

export const getVpsOffloadEnabled = (): boolean => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem(VPS_OFFLOAD_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
};

export const setVpsOffloadEnabled = (enabled: boolean): void => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VPS_OFFLOAD_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }
};

export const cleanVpsToken = (token: string | undefined | null): string => {
  let v = String(token || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim();
  if (/^export\s+/i.test(v)) {
    v = v.replace(/^export\s+/i, '').trim();
  }
  if (/^VPS_ACCESS_TOKEN\s*=/i.test(v)) {
    v = v.replace(/^VPS_ACCESS_TOKEN\s*=/i, '').trim();
  }
  if (/^Bearer\s+/i.test(v)) {
    v = v.replace(/^Bearer\s+/i, '').trim();
  }
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v;
};

export const getVpsAccessToken = (): string => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return cleanVpsToken(window.localStorage.getItem(VPS_TOKEN_STORAGE_KEY));
  } catch {
    return '';
  }
};

export const setVpsAccessToken = (token: string): string => {
  const cleaned = cleanVpsToken(token);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (cleaned) {
        window.localStorage.setItem(VPS_TOKEN_STORAGE_KEY, cleaned);
      } else {
        window.localStorage.removeItem(VPS_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
};

export const getConfiguredApiBaseUrl = (): string => {
  try {
    const explicit = getStoredExplicitServerUrl();
    if (explicit && (!isNative() || !explicit.includes('ais-dev-'))) return explicit;

    const originCandidate =
      !isNative() &&
      typeof window !== 'undefined' &&
      window.location?.origin &&
      /^https?:\/\//i.test(window.location.origin) &&
      !window.location.origin.includes('localhost')
        ? normalizeServerBaseUrl(window.location.origin)
        : '';
    if (originCandidate && (!isNative() || !originCandidate.includes('ais-dev-'))) return originCandidate;

    return SHARED_PLATFORM_URL;
  } catch {
    return SHARED_PLATFORM_URL;
  }
};

export const isUsingCustomVpsServer = (): boolean => {
  const explicit = getStoredExplicitServerUrl();
  return isCustomVpsServerUrl(explicit) && getVpsOffloadEnabled();
};

export const getVpsConnectionMode = (): 'vps' | 'platform' | 'local' => {
  if (isUsingCustomVpsServer()) return 'vps';
  const explicit = getStoredExplicitServerUrl();
  if (explicit) return 'platform';
  return isNative() ? 'local' : 'platform';
};

export const VPS_CONFIG_UPDATED_AT_KEY = 'almoharif_vps_config_updated_at';
export const VPS_CONFIG_UPDATED_EVENT = 'almoharif:vps-config-updated';

export const getVpsConfigUpdatedAt = (): number => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 0;
    const n = Number(window.localStorage.getItem(VPS_CONFIG_UPDATED_AT_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
};

export const setVpsConfigUpdatedAt = (ts: number): number => {
  const safeTs = Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : 0;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (safeTs > 0) {
        window.localStorage.setItem(VPS_CONFIG_UPDATED_AT_KEY, String(safeTs));
      } else {
        window.localStorage.removeItem(VPS_CONFIG_UPDATED_AT_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
  return safeTs;
};

export const getPersistedVpsConfig = (): {
  vpsServerUrl: string;
  vpsAccessToken: string;
  vpsOffloadEnabled: boolean;
  vpsUpdatedAt: number;
} => ({
  vpsServerUrl: getStoredExplicitServerUrl(),
  vpsAccessToken: getVpsAccessToken(),
  vpsOffloadEnabled: getVpsOffloadEnabled(),
  vpsUpdatedAt: getVpsConfigUpdatedAt(),
});

export const applyPersistedVpsConfig = (cfg: {
  vpsServerUrl?: string;
  vpsAccessToken?: string;
  vpsOffloadEnabled?: boolean;
  vpsUpdatedAt?: number;
}): {
  vpsServerUrl: string;
  vpsAccessToken: string;
  vpsOffloadEnabled: boolean;
  vpsUpdatedAt: number;
} => {
  const nextUrl =
    cfg.vpsServerUrl !== undefined
      ? setConfiguredApiBaseUrl(cfg.vpsServerUrl)
      : getStoredExplicitServerUrl();
  const nextToken =
    cfg.vpsAccessToken !== undefined
      ? setVpsAccessToken(cfg.vpsAccessToken)
      : getVpsAccessToken();
  let nextOffload = getVpsOffloadEnabled();
  if (typeof cfg.vpsOffloadEnabled === 'boolean') {
    setVpsOffloadEnabled(cfg.vpsOffloadEnabled);
    nextOffload = cfg.vpsOffloadEnabled;
  }
  const nextTs = setVpsConfigUpdatedAt(
    typeof cfg.vpsUpdatedAt === 'number' && cfg.vpsUpdatedAt > 0 ? cfg.vpsUpdatedAt : Date.now()
  );
  const payload = {
    vpsServerUrl: nextUrl,
    vpsAccessToken: nextToken,
    vpsOffloadEnabled: nextOffload,
    vpsUpdatedAt: nextTs,
  };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VPS_CONFIG_UPDATED_EVENT, { detail: payload }));
  }
  return payload;
};

export const setConfiguredApiBaseUrl = (url: string): string => {
  const normalized = normalizeServerBaseUrl(url);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (normalized) {
        window.localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(API_BASE_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage quota errors
  }
  return normalized;
};

const loadJsonStorage = <T>(key: string, fallback: T): T => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const saveJsonStorage = (key: string, value: any): void => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
};

const recordNativeAdvisorReview = (verdict: any): void => {
  if (!verdict || verdict.bypassedForExit) return;
  const existing = loadJsonStorage<any[]>(NATIVE_ADVISOR_REVIEWS_KEY, []);
  const deduped = [verdict, ...existing.filter((v) => v?.id !== verdict.id)].slice(0, 60);
  saveJsonStorage(NATIVE_ADVISOR_REVIEWS_KEY, deduped);
};

let whaleCache: { fetchedAt: number; trades: any[] } = { fetchedAt: 0, trades: [] };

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
  options: { method?: string; headers?: Record<string, string>; data?: any; timeoutMs?: number } = {}
): Promise<NativeHttpResult> => {
  const method = (options.method || 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD' && options.data !== undefined;
  const cleanHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.headers || {})) {
    if (v === undefined || v === null || v === '') continue;
    if (!hasBody && k.toLowerCase() === 'content-type') continue;
    cleanHeaders[k] = String(v);
  }

  const reqTimeout = Math.max(12000, Number(options.timeoutMs) || 15000);

  const parseResponsePayload = (raw: any): any => {
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return {};
      try {
        return JSON.parse(trimmed);
      } catch {
        return raw;
      }
    }
    return raw;
  };

  if (isNative()) {
    let nativeErr: any = null;
    try {
      const capReq: any = {
        url,
        method,
        headers: cleanHeaders,
        connectTimeout: Math.min(20000, reqTimeout),
        readTimeout: reqTimeout,
      };
      if (hasBody) {
        capReq.data = options.data;
      }
      const resp = await CapacitorHttp.request(capReq);
      const status = Number(resp?.status) || 0;
      const parsed = parseResponsePayload(resp?.data);
      if (status > 0) {
        return {
          ok: status >= 200 && status < 300,
          status,
          data: parsed,
        };
      }
      nativeErr = new Error('Native HTTP returned empty status (0)');
    } catch (err: any) {
      nativeErr = err;
    }

    // Only fall back to WebView fetch on safe idempotent GET/HEAD requests (never double-send orders)
    if (!hasBody && (method === 'GET' || method === 'HEAD') && rawWindowFetch) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), reqTimeout) : null;
      try {
        const resp = await rawWindowFetch(url, {
          method,
          headers: cleanHeaders,
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (timer) clearTimeout(timer);
        const text = await resp.text().catch(() => '');
        return {
          ok: resp.ok,
          status: resp.status,
          data: parseResponsePayload(text),
        };
      } catch (fallbackErr: any) {
        if (timer) clearTimeout(timer);
        const detail =
          nativeErr?.message || nativeErr?.errorMessage || fallbackErr?.message || 'Network error';
        throw new Error(detail);
      }
    }

    throw nativeErr || new Error('Native HTTP request failed');
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), reqTimeout) : null;
  try {
    const fetchInit: RequestInit = {
      method,
      headers: cleanHeaders,
      ...(controller ? { signal: controller.signal } : {}),
    };
    if (hasBody) {
      fetchInit.body = typeof options.data === 'string' ? options.data : JSON.stringify(options.data);
    }
    const fetchFn = rawWindowFetch || fetch;
    const resp = await fetchFn(url, fetchInit);
    if (timer) clearTimeout(timer);
    const text = await resp.text().catch(() => '');
    return { ok: resp.ok, status: resp.status, data: parseResponsePayload(text) };
  } catch (err: any) {
    if (timer) clearTimeout(timer);
    throw err;
  }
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

const forwardRequestToRemoteServer = async (
  remoteBase: string,
  pathname: string,
  search: string,
  method: string,
  initHeaders: HeadersInit | undefined,
  body: any,
  explicitToken?: string
): Promise<{ handled: boolean; response?: Response; htmlRedirect?: boolean; error?: string }> => {
  try {
    const incomingHeaders: Record<string, string> = {};
    if (initHeaders) {
      if (initHeaders instanceof Headers) {
        initHeaders.forEach((v, k) => {
          incomingHeaders[k] = v;
        });
      } else if (Array.isArray(initHeaders)) {
        initHeaders.forEach(([k, v]) => {
          incomingHeaders[k] = v;
        });
      } else {
        Object.assign(incomingHeaders, initHeaders);
      }
    }
    const normalizedIncoming: Record<string, string> = {};
    for (const [k, v] of Object.entries(incomingHeaders)) {
      const lower = k.toLowerCase();
      if (lower === 'x-vps-token' || lower === 'content-type' || lower === 'accept') continue;
      normalizedIncoming[k] = v;
    }
    const vpsToken = explicitToken !== undefined ? cleanVpsToken(explicitToken) : getVpsAccessToken();
    const hasAuthHeader = Object.keys(normalizedIncoming).some(
      (k) => k.toLowerCase() === 'authorization'
    );
    const sendJsonBody = method !== 'GET' && method !== 'HEAD' && body !== undefined;
    const mergedHeaders: Record<string, string> = {
      ...normalizedIncoming,
      ...(sendJsonBody ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
      ...(vpsToken ? { 'X-VPS-Token': vpsToken } : {}),
      ...(vpsToken && !hasAuthHeader ? { Authorization: `Bearer ${vpsToken}` } : {}),
    };

    const timeoutMs =
      pathname === '/api/gemini/chart-analysis'
        ? 50000
        : pathname.startsWith('/api/gemini/') || pathname.startsWith('/api/scanner/')
          ? 25000
          : pathname.startsWith('/api/gateway/execute') ||
              pathname.startsWith('/api/gateway/futures/execute') ||
              pathname === '/api/gateway/test' ||
              pathname === '/api/gateway/diagnose'
            ? 20000
            : 12000;

    const isHttpsWebToHttpVps =
      !isNative() &&
      typeof window !== 'undefined' &&
      window.location?.protocol === 'https:' &&
      /^http:\/\//i.test(remoteBase) &&
      Boolean(rawWindowFetch);

    let remoteResp: any;
    if (isHttpsWebToHttpVps && rawWindowFetch) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const abortTimer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const relayRes = await rawWindowFetch('/api/gateway/vps-relay', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(vpsToken ? { 'X-VPS-Token': vpsToken } : {}),
          },
          body: JSON.stringify({
            baseUrl: remoteBase,
            path: `${pathname}${search}`,
            method,
            body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
            token: vpsToken,
          }),
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (abortTimer) clearTimeout(abortTimer);
        const relayText = await relayRes.text().catch(() => '');
        let relayData: any = null;
        try {
          relayData = relayText ? JSON.parse(relayText) : null;
        } catch {
          relayData = relayText;
        }
        remoteResp = {
          ok: relayRes.ok,
          status: relayRes.status,
          data: relayData,
        };
      } catch (relayErr: any) {
        if (abortTimer) clearTimeout(abortTimer);
        throw relayErr;
      }
    } else {
      const remotePromise = nativeHttp(`${remoteBase}${pathname}${search}`, {
        method,
        headers: mergedHeaders,
        data: method !== 'GET' && method !== 'HEAD' ? body : undefined,
        timeoutMs,
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Remote VPS timeout')), timeoutMs)
      );
      remoteResp = await Promise.race([remotePromise, timeoutPromise]);
    }

    if (remoteResp?.status === 404 || remoteResp?.status === 405) {
      return {
        handled: true,
        response: jsonResponse(
          {
            success: false,
            routeMissing: true,
            status: remoteResp.status,
            error: 'السيرفر يعمل بنسخة قديمة ولا يحتوي على هذا المسار بعد. يرجى تحديث وبناء السيرفر ثم إعادة تشغيل PM2.',
          },
          remoteResp.status
        ),
      };
    }

    if (typeof remoteResp?.data === 'string' && remoteResp.data.toLowerCase().includes('<html')) {
      return { handled: false, htmlRedirect: true };
    }

    if (remoteResp?.data && typeof remoteResp.data === 'object') {
      const acceptErrorPayload =
        remoteResp.ok ||
        remoteResp.status === 400 ||
        remoteResp.status === 401 ||
        remoteResp.status === 403 ||
        remoteResp.status === 413 ||
        remoteResp.status === 429 ||
        (isUsingCustomVpsServer() && remoteResp.status < 502);
      if (acceptErrorPayload) {
        if (typeof window !== 'undefined') {
          if (remoteResp.status === 401 && remoteResp.data?.tokenRequired) {
            window.dispatchEvent(
              new CustomEvent('almoharif:vps-auth-error', {
                detail: { path: pathname, tokenUsed: vpsToken },
              })
            );
          } else if (remoteResp.ok && pathname !== '/api/health') {
            window.dispatchEvent(
              new CustomEvent('almoharif:vps-auth-ok', { detail: { tokenUsed: vpsToken } })
            );
          }
        }
        return {
          handled: true,
          response: jsonResponse(remoteResp.data, remoteResp.status),
        };
      }
    }
    return { handled: false, error: `HTTP ${remoteResp?.status || 'Network'}` };
  } catch (err: any) {
    return { handled: false, error: err?.message || 'Remote VPS unreachable' };
  }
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
    // 0. Custom VPS Server Offload:
    // When the mobile app is linked to the user's VPS, ALL API processing runs on the VPS
    // instead of the phone's CPU/network (Binance IP whitelist, 24/7 Autopilot, Scanner, AI).
    const remoteBase = getConfiguredApiBaseUrl();
    const customVpsActive = isUsingCustomVpsServer();
    if (customVpsActive && remoteBase && pathname.startsWith('/api/')) {
      const forwarded = await forwardRequestToRemoteServer(
        remoteBase,
        pathname,
        urlObj.search,
        method,
        init?.headers,
        body
      );
      if (forwarded.handled && forwarded.response) {
        return forwarded.response;
      }

      const isVpsAuthoritativeRoute =
        pathname === '/api/health' ||
        pathname.startsWith('/api/autopilot/') ||
        pathname === '/api/gateway/outbound-ip' ||
        pathname === '/api/gateway/execute' ||
        pathname === '/api/gateway/futures/execute' ||
        pathname === '/api/gateway/test' ||
        pathname === '/api/gateway/diagnose';
      if (isVpsAuthoritativeRoute) {
        return jsonResponse(
          {
            success: false,
            vpsUnreachable: true,
            error: `تعذر الوصول إلى سيرفر الـ VPS (${remoteBase}). تأكد أن PM2 يعمل وأن المنفذ مفتوح (${forwarded.error || 'Network error'}).`,
          },
          503
        );
      }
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

    // 5b. Full Live Binance USDT Coin Catalog (Spot & Futures)
    if (pathname === '/api/gateway/binance-coins') {
      const cacheKey = 'almoharif_binance_coins_cache_v1';
      const force = urlObj.searchParams.get('refresh') === '1';
      if (!force) {
        const cached = loadJsonStorage<{ timestamp: number; coins: any[] } | null>(cacheKey, null);
        if (cached && Array.isArray(cached.coins) && cached.coins.length > 50 && Date.now() - cached.timestamp < 10 * 60 * 1000) {
          return jsonResponse({ coins: cached.coins, cached: true, updatedAt: cached.timestamp });
        }
      }

      const excludedBases = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'EUR', 'DAI', 'AEUR', 'USD1', 'BUSD']);
      const leveragedSuffix = /(UP|DOWN|BULL|BEAR)$/;
      let rawTickers: any[] = [];
      for (const base of [
        'https://data-api.binance.vision',
        'https://api.binance.com',
        'https://api.binance.us',
      ]) {
        try {
          const r = await nativeHttp(`${base}/api/v3/ticker/24hr`, { method: 'GET' });
          if (r.ok && Array.isArray(r.data) && r.data.length > 50) {
            rawTickers = r.data;
            break;
          }
        } catch {
          // continue
        }
      }

      const futuresSet = new Set<string>();
      try {
        const fr = await nativeHttp('https://fapi.binance.com/fapi/v1/exchangeInfo', { method: 'GET' });
        if (fr.ok && Array.isArray(fr.data?.symbols)) {
          for (const s of fr.data.symbols) {
            if (s?.quoteAsset === 'USDT' && s?.contractType === 'PERPETUAL' && s?.status === 'TRADING') {
              futuresSet.add(String(s.symbol).toUpperCase());
            }
          }
        }
      } catch {
        // ignore futures lookup failures on mobile
      }

      const coins = rawTickers
        .filter((t: any) => {
          const sym = String(t?.symbol || '').toUpperCase();
          if (!sym.endsWith('USDT') || sym.length <= 4) return false;
          const base = sym.slice(0, -4);
          if (excludedBases.has(base)) return false;
          if (leveragedSuffix.test(base) && base.length > 4) return false;
          const price = parseFloat(t.lastPrice);
          const qVol = parseFloat(t.quoteVolume);
          return Number.isFinite(price) && price > 0 && Number.isFinite(qVol) && qVol > 0;
        })
        .map((t: any) => {
          const sym = String(t.symbol).toUpperCase();
          const base = sym.slice(0, -4);
          return {
            symbol: `${base}/USDT`,
            rawSymbol: sym,
            baseAsset: base,
            quoteAsset: 'USDT',
            currentPrice: parseFloat(t.lastPrice) || 0,
            change24h: parseFloat(t.priceChangePercent) || 0,
            high24h: parseFloat(t.highPrice) || 0,
            low24h: parseFloat(t.lowPrice) || 0,
            volume24h: parseFloat(t.quoteVolume) || 0,
            isFutures: futuresSet.has(sym),
          };
        })
        .sort((a: any, b: any) => b.volume24h - a.volume24h);

      if (coins.length > 0) {
        const payload = { timestamp: Date.now(), coins };
        saveJsonStorage(cacheKey, payload);
        return jsonResponse({ coins, cached: false, updatedAt: payload.timestamp });
      }
      return jsonResponse({ coins: [], error: 'Unable to load Binance coins' }, 503);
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
          interval === '1d' || interval === '3d' || interval === '1w' || interval === '1mo'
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
      const { apiKey, apiSecret, useTestnet, symbol, side, type, amount, price, leverage, marginType, reduceOnly, isClosing, positionSide, entryTimeframe, reboundTimeframe, entryHorizon, tradingHorizon, source } = body;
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
        const isExitNative = reduceOnly === true || isClosing === true;
        let recordedTf: string | undefined;
        let recordedHz: string | undefined;
        if (isExitNative) {
          removePositionTimeframe(cleanSymbol);
        } else {
          const tfRaw = String(entryTimeframe || reboundTimeframe || '').trim();
          const hzRaw = String(entryHorizon || tradingHorizon || '').trim();
          if (tfRaw) {
            const rec = recordPositionTimeframe(cleanSymbol, tfRaw, hzRaw || undefined, source ? String(source) : undefined);
            recordedTf = rec?.timeframe;
            recordedHz = rec?.horizon;
          }
        }
        return jsonResponse({
          success: true,
          orderId: d.orderId || Math.floor(Math.random() * 100000000),
          clientOrderId: d.clientOrderId || `FUT_${Date.now()}`,
          status: d.status || 'FILLED',
          avgPrice: d.avgPrice || d.price || price || 0,
          price: d.avgPrice || d.price || price || 0,
          executedQty: d.executedQty || amount,
          transactTime: d.updateTime || Date.now(),
          recordedTimeframe: recordedTf,
          recordedHorizon: recordedHz,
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

    // 14. Remote forwarding for platform intelligence, AI, whale, bot & autopilot routes
    // when using the default platform server URL (if custom VPS failed above, public routes may fall back here)
    const shouldForwardToPlatformServer =
      remoteBase &&
      !customVpsActive &&
      (pathname === '/api/health' ||
        pathname.startsWith('/api/gemini/') ||
        pathname.startsWith('/api/ai/') ||
        pathname.startsWith('/api/autopilot/') ||
        pathname.startsWith('/api/bot/') ||
        pathname.startsWith('/api/scanner/') ||
        pathname === '/api/whale/live-feed');

    if (shouldForwardToPlatformServer) {
      const forwarded = await forwardRequestToRemoteServer(
        remoteBase,
        pathname,
        urlObj.search,
        method,
        init?.headers,
        body
      );
      if (forwarded.handled && forwarded.response) {
        return forwarded.response;
      }
    }

    if (pathname === '/api/health') {
      const autoCfg = loadJsonStorage<any>(NATIVE_AUTOPILOT_KEY, null);
      const enabled = loadJsonStorage<boolean>(NATIVE_BOT_ENABLED_KEY, false);
      return jsonResponse({
        status: 'ok',
        timestamp: new Date().toISOString(),
        botEnabled: enabled,
        autopilotActive: Boolean(autoCfg?.enabled && autoCfg?.apiKey),
        nativeMode: true,
        linkedServer: remoteBase || null,
      });
    }

    // 15. Smart Trade Advisor local quantitative gate (mirrors server Quant Guard + Support/Overbought protection)
    if (pathname === '/api/ai/advise-trade' && method === 'POST') {
      const {
        symbol = 'BTC/USDT',
        side = 'BUY',
        marketType = 'FUTURES',
        source = 'NATIVE',
        price = 0,
        reduceOnly = false,
        isClosing = false,
      } = body;
      const cleanSymbol = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const displaySymbol = String(symbol).includes('/')
        ? String(symbol).toUpperCase()
        : cleanSymbol.endsWith('USDT')
          ? `${cleanSymbol.slice(0, -4)}/USDT`
          : cleanSymbol;
      const normalizedSide: 'BUY' | 'SELL' = String(side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY';

      if (reduceOnly === true || isClosing === true) {
        return jsonResponse({
          success: true,
          verdict: {
            id: `native-exit-${Date.now()}`,
            timestamp: Date.now(),
            symbol: displaySymbol,
            cleanSymbol,
            side: normalizedSide,
            marketType,
            source,
            approved: true,
            bypassedForExit: true,
            confidence: 100,
            riskLevel: 'LOW',
            engineMode: 'EXIT_BYPASS',
            decisionScore: 100,
            price: Number(price) || 0,
            rsi15m: 50,
            rsi5m: 50,
            btcTrend: 'SIDEWAYS',
            reasonAr: 'أمر إغلاق مركز قائم — مُجاز فوراً.',
            reasonEn: 'Closing/reduce-only order — permitted immediately.',
          },
        });
      }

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

      const storedHz = typeof window !== 'undefined' ? window.localStorage?.getItem('almoharif_trading_horizon_v1') : undefined;
      const horizonId = normalizeTradingHorizon(body.tradingHorizon || storedHz);
      const hTriad = getHorizonTriad(horizonId);
      try {
        const marketKind = marketType === 'FUTURES' ? 'futures' : 'spot';
        const [k15, k5, k1h, btc15, tickResp] = await Promise.all([
          fetchPublicKlines(cleanSymbol, hTriad.anchor, 60, marketKind),
          fetchPublicKlines(cleanSymbol, hTriad.entry, 25, marketKind),
          fetchPublicKlines(cleanSymbol, hTriad.macro, 30, marketKind),
          cleanSymbol === 'BTCUSDT' ? Promise.resolve([]) : fetchPublicKlines('BTCUSDT', hTriad.anchor, 35, 'futures'),
          nativeHttp(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(cleanSymbol)}`, {
            method: 'GET',
          }).catch(() => ({ ok: false, status: 0, data: null })),
        ]);
        bars15m = mapBars(k15);
        bars5m = mapBars(k5);
        bars1h = mapBars(k1h);

        if (tickResp.ok && tickResp.data && parseFloat(tickResp.data.lastPrice) > 0) {
          latestPrice = parseFloat(tickResp.data.lastPrice);
          change24h = parseFloat(tickResp.data.priceChangePercent) || 0;
          volume24h = parseFloat(tickResp.data.quoteVolume) || volume24h;
        }
        if (bars15m.length >= 15) {
          if (latestPrice <= 0) latestPrice = bars15m[bars15m.length - 1].price;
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
        symbol: displaySymbol,
        currentPrice: latestPrice || 1,
        hist5m: bars5m,
        hist15m: bars15m,
        hist1h: bars1h,
        volume24h,
        change24h,
        rsi: rsi15m,
        btcTrend,
        horizon: horizonId,
      };
      const derived = deriveMarketMetrics(preInputs);
      const enrichedInputs: EngineInputs = {
        ...preInputs,
        rsi: derived.rsi,
        whaleActivity: derived.whaleActivity,
        horizon: horizonId,
      };
      const decision = evaluateTradeDecision(enrichedInputs);
      const srGuard = evaluateSupportResistanceGuard(enrichedInputs, normalizedSide);
      const rebound = detectFirstCandleRebound(enrichedInputs);
      const enforcedMinRebound =
        Number.isFinite(Number(body.minReboundStrength)) && Number(body.minReboundStrength) > 0
          ? Math.max(68, Math.min(95, Number(body.minReboundStrength)))
          : 0;
      const isAutomatedSrc = source !== 'MANUAL' && source !== 'QUICK_BUY';
      const dirMatch = rebound.direction === (normalizedSide === 'BUY' ? 'BULLISH' : 'BEARISH');
      const isConfirmedRebound = rebound.isStrongConfirmed && !rebound.isFakeoutWarning && dirMatch;

      let approved = true;
      let reasonAr = `فحص كمي متقدم: مؤشر RSI ${hTriad.anchor} (${rsi15m}) وهيكل الدعم متوافق مع دخول ${normalizedSide === 'BUY' ? 'شراء' : 'بيع'}.`;
      let reasonEn = `Quant Guard passed (RSI ${hTriad.anchor}: ${rsi15m}, ${hTriad.entry}: ${rsi5m}, BTC: ${btcTrend}).`;

      if (!srGuard.passed) {
        approved = false;
        reasonAr =
          normalizedSide === 'BUY'
            ? `رفض المستشار الذكي: كسر أو ضغط بيعي على مستوى الدعم ($${srGuard.support.toFixed(4)}) دون تأكيد ارتداد.`
            : `رفض المستشار الذكي: اختراق صاعد أعلى المقاومة ($${srGuard.resistance.toFixed(4)}) يمنع البيع المكشوف.`;
        reasonEn = `Smart Advisor blocked: ${srGuard.reason}`;
      } else if (rebound.isLateMultiCandle && rebound.lateDirection === normalizedSide) {
        approved = false;
        reasonAr = `رفض المستشار الذكي: الدخول متأخر بعد عدة شموع اندفاعية (${rebound.reason || 'Late chase'}).`;
        reasonEn = `Smart Advisor blocked late entry: ${rebound.reason || 'Multi-candle extension'}`;
      } else if (normalizedSide === 'BUY' && (rsi15m > 60 || rsi5m > 61)) {
        approved = false;
        reasonAr = `تم الحظر وقائياً: مؤشر القوة النسبية في منطقة تشبع شرائي (RSI ${hTriad.anchor}: ${rsi15m}, ${hTriad.entry}: ${rsi5m}) لتفادي الشراء من القمة.`;
        reasonEn = `Blocked defensively: Overbought RSI (${hTriad.anchor}: ${rsi15m}, ${hTriad.entry}: ${rsi5m}) for BUY.`;
      } else if (normalizedSide === 'SELL' && (rsi15m < 40 || rsi5m < 39)) {
        approved = false;
        reasonAr = `تم الحظر وقائياً: مؤشر القوة النسبية في تشبع بيعي (RSI ${hTriad.anchor}: ${rsi15m}, ${hTriad.entry}: ${rsi5m}) وخطر الارتداد مرتفع.`;
        reasonEn = `Blocked defensively: Oversold RSI (${hTriad.anchor}: ${rsi15m}, ${hTriad.entry}: ${rsi5m}) for SELL.`;
      } else if (isAutomatedSrc && enforcedMinRebound > 0 && (!isConfirmedRebound || rebound.strengthPct < enforcedMinRebound)) {
        approved = false;
        reasonAr = `رفض المستشار الذكي (فلتر الارتداد الصارم): قوة الارتداد الحية (${rebound.strengthPct}%) أقل من الحد (${enforcedMinRebound}%) أو غير مؤكدة (${rebound.directionLabelAr}).`;
        reasonEn = `Smart Advisor blocked (Strict Rebound Gate): live strength ${rebound.strengthPct}% < ${enforcedMinRebound}% (${rebound.directionLabelEn}).`;
      } else if (isAutomatedSrc && !isConfirmedRebound && (decision.action !== normalizedSide || decision.score < 80)) {
        approved = false;
        reasonAr = `رفض محرك القرار الآلي: تقييم ${displaySymbol} (${decision.score}/100 | ${decision.action}) غير كافٍ للدخول الآمن.`;
        reasonEn = `Automated Quant guard blocked ${normalizedSide} on ${displaySymbol} (score ${decision.score}/100, action ${decision.action}).`;
      }

      const verdict = {
        id: `native-adv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        symbol: displaySymbol,
        cleanSymbol,
        side: normalizedSide,
        marketType,
        source,
        approved,
        confidence: approved ? Math.max(76, decision.score) : Math.min(35, decision.score),
        riskLevel: approved ? (decision.score >= 85 ? 'LOW' : 'MEDIUM') : 'HIGH',
        engineMode: 'QUANT_GUARD',
        decisionScore: decision.score,
        price: latestPrice,
        rsi15m,
        rsi5m,
        btcTrend,
        support: srGuard.support,
        resistance: srGuard.resistance,
        reasonAr,
        reasonEn,
      };
      recordNativeAdvisorReview(verdict);
      return jsonResponse({ success: true, verdict });
    }

    // 16. Smart SL/TP calculator
    if (pathname === '/api/ai/calculate-smart-sl' && method === 'POST') {
      const { symbol = 'BTC/USDT', side = 'LONG', entryPrice = 0, currentPrice = 0 } = body;
      const ep = Number(entryPrice) || Number(currentPrice) || 1;
      const isLong = side === 'LONG' || side === 'BUY';
      const klines = await fetchPublicKlines(symbol, '1h', 20, 'futures');
      let atrPct = 0.02;
      if (klines.length >= 5) {
        const ranges = klines.map((k: any) => (parseFloat(k[2]) - parseFloat(k[3])) / (parseFloat(k[4]) || 1));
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
        reason: `ATR-adjusted dynamic protection (${(atrPct * 100).toFixed(2)}% volatility band)`,
      });
    }

    // 17. Smart Financial Advisor (/api/gemini/analysis) — Context-aware multi-timeframe + active bots + watchlist scanner
    if (pathname === '/api/gemini/analysis' && method === 'POST') {
      const prompt = String(body.prompt || '').trim();
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      const selectedSymbol = typeof body.selectedSymbol === 'string' ? body.selectedSymbol : null;
      const watchlistSymbols = Array.isArray(body.watchlistSymbols) ? body.watchlistSymbols : [];
      const history = Array.isArray(body.history) ? body.history : [];
      const activeBotsSummary = Array.isArray(body.activeBotsSummary) ? body.activeBotsSummary : [];
      const watchlistSummary = Array.isArray(body.watchlistSummary) ? body.watchlistSummary : [];

      if (!prompt) {
        return jsonResponse({ error: lang === 'ar' ? 'يرجى كتابة نص السؤال أولاً.' : 'Please provide a prompt.' }, 400);
      }

      const lPrompt = prompt.toLowerCase();
      let resolvedCoin = resolveCoinIntentFromPrompt(prompt, selectedSymbol, watchlistSymbols);

      // Follow-up resolution from conversation history if prompt references the previous coin ("ماذا عن وقف الخسارة؟", "هل أدخل فيها الآن؟")
      if (!resolvedCoin.symbol && history.length > 0) {
        for (let i = history.length - 1; i >= 0; i--) {
          const histText = String(history[i]?.text || '');
          const fromHist = resolveCoinIntentFromPrompt(histText, null, watchlistSymbols);
          if (fromHist.symbol) {
            resolvedCoin = fromHist;
            break;
          }
        }
      }

      // A. Active Bots / Portfolio Performance Review when explicitly asked
      if (
        (lPrompt.includes('بوتات') ||
          lPrompt.includes('أدائي') ||
          lPrompt.includes('مراجعة البوت') ||
          lPrompt.includes('صفقاتي') ||
          lPrompt.includes('active bots') ||
          lPrompt.includes('my bots')) &&
        !resolvedCoin.symbol
      ) {
        const totalPnl = activeBotsSummary.reduce((acc: number, b: any) => acc + (Number(b?.accumulatedProfit) || 0), 0);
        const lines = activeBotsSummary.slice(0, 8).map((b: any) =>
          lang === 'ar'
            ? `* **${b.symbol}** (${b.type || 'BOT'} — ${b.status || 'RUNNING'}): صافي الربح \`${Number(b.accumulatedProfit || 0).toFixed(2)} USDT\` (${b.arbitrageCount || 0} دورة)`
            : `* **${b.symbol}** (${b.type || 'BOT'} — ${b.status || 'RUNNING'}): Net PnL \`${Number(b.accumulatedProfit || 0).toFixed(2)} USDT\` (${b.arbitrageCount || 0} cycles)`
        );
        const syncTip = !remoteBase && isNative()
          ? (lang === 'ar'
              ? `\n\n> 🔗 **لتفعيل محرك Gemini السحابي الكامل داخل التطبيق:** أدخل رابط الخادم في تبويب **أمان الـ API -> ربط التطبيق بالخادم المركزي**.`
              : `\n\n> 🔗 **Link Platform Server:** Add your published URL inside **API Security -> Central Server Link** for full cloud Gemini parity.`)
          : '';
        const reply = lang === 'ar'
          ? `### 🤖 تقييم البوتات النشطة وإدارة المحفظة\n* **إجمالي البوتات المراقبة:** ${activeBotsSummary.length}\n* **إجمالي الأرباح المتراكمة:** \`${totalPnl >= 0 ? '+' : ''}${totalPnl.toFixed(2)} USDT\`\n\n${lines.length > 0 ? lines.join('\n') : '* لا توجد بوتات نشطة حالياً.'}\n\n* **توصية المخاطر:** راقب مستويات التشبع (RSI > 60) وفعل وقف الخسارة المتدرج للحفاظ على الأرباح الصافية.${syncTip}`
          : `### 🤖 Active Bots & Portfolio Diagnostic\n* **Monitored Bots:** ${activeBotsSummary.length}\n* **Accumulated Net PnL:** \`${totalPnl >= 0 ? '+' : ''}${totalPnl.toFixed(2)} USDT\`\n\n${lines.length > 0 ? lines.join('\n') : '* No active bots currently running.'}\n\n* **Risk Note:** Enforce trailing protection and avoid overbought entries (RSI > 60).${syncTip}`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      // B. Top 5 Bullish & Bearish Rebound Scanner (Real ATR + Horizon-aware + Balanced Directions)
      if (
        !resolvedCoin.symbol &&
        (lPrompt.includes('أفضل') ||
          lPrompt.includes('افضل') ||
          lPrompt.includes('أقوى') ||
          lPrompt.includes('اقوى') ||
          lPrompt.includes('ارتداد') ||
          lPrompt.includes('خمس') ||
          /\b5\b/.test(lPrompt) ||
          lPrompt.includes('ابحث') ||
          lPrompt.includes('فرص') ||
          lPrompt.includes('فرصة') ||
          lPrompt.includes('ترشيح') ||
          lPrompt.includes('توصية') ||
          lPrompt.includes('السوق') ||
          lPrompt.includes('best') ||
          lPrompt.includes('rebound') ||
          lPrompt.includes('opportunity') ||
          lPrompt.includes('compare') ||
          lPrompt.includes('scan') ||
          lPrompt.includes('ماسح'))
      ) {
        const horizonId = normalizeTradingHorizon(body.tradingHorizon);
        const hProfile = resolveEffectiveHorizonProfile(horizonId, body.horizonOverrides);
        const majorDefaults = [
          'BTC/USDT',
          'ETH/USDT',
          'SOL/USDT',
          'XRP/USDT',
          'DOGE/USDT',
          'BNB/USDT',
          'ADA/USDT',
          'AVAX/USDT',
          'SUI/USDT',
          'PEPE/USDT',
          'LINK/USDT',
          'NEAR/USDT',
        ];
        const mergedMap = new Map<string, { symbol: string; price: number; change24h: number; volume24h: number }>();
        for (const item of watchlistSummary) {
          const sym = String(item?.symbol || '').trim();
          if (sym && !mergedMap.has(sym)) {
            mergedMap.set(sym, {
              symbol: sym,
              price: Number(item.price) || 0,
              change24h: Number(item.change24h) || 0,
              volume24h: Number((item as any).volume24h) || 25000000,
            });
          }
        }
        for (const sym of majorDefaults) {
          if (!mergedMap.has(sym)) {
            mergedMap.set(sym, { symbol: sym, price: 0, change24h: 0, volume24h: 25000000 });
          }
        }
        const candidates = Array.from(mergedMap.values()).slice(0, 10);

        interface NativeScanItem {
          sym: string;
          tf: string;
          direction: 'BULLISH' | 'BEARISH';
          confirmed: boolean;
          strengthPct: number;
          score: number;
          price: number;
          change24h: number;
          rsi15: number;
          rsi1h: number;
          volRatio: number;
          support: number;
          resistance: number;
          directionLabelAr: string;
          directionLabelEn: string;
          verdictAr: string;
          verdictEn: string;
          adviceAr: string;
          adviceEn: string;
          plan: ReturnType<typeof computeHorizonTradePlan>;
        }

        const scanTfs = getHorizonScanTfs(horizonId);
        const scanTriad = getHorizonTriad(horizonId);

        const evalPair = async (item: { symbol: string; price: number; change24h: number; volume24h: number }): Promise<NativeScanItem | null> => {
          const sym = item.symbol;
          try {
            const [kEntryRaw, kAnchorRaw, kMacroRaw] = await Promise.all([
              fetchPublicKlines(sym, scanTriad.entry, 30, 'futures'),
              fetchPublicKlines(sym, scanTriad.anchor, 48, 'futures'),
              fetchPublicKlines(sym, scanTriad.macro, 30, 'futures'),
            ]);
            const toBars = (arr: any[]) =>
              (Array.isArray(arr) ? arr : [])
                .map((k: any) => ({
                  open: parseFloat(k[1]) || 0,
                  high: parseFloat(k[2]) || 0,
                  low: parseFloat(k[3]) || 0,
                  price: parseFloat(k[4]) || 0,
                  volume: parseFloat(k[5]) || 0,
                }))
                .filter((b: any) => b.price > 0);
            const barsEntry = toBars(kEntryRaw);
            const barsAnchor = toBars(kAnchorRaw);
            const barsMacro = toBars(kMacroRaw);
            const primary = barsEntry.length >= 6 ? barsEntry : barsAnchor;
            if (primary.length < 6) return null;
            const lastP = primary[primary.length - 1].price || item.price || 0;
            if (lastP <= 0) return null;

            const closesMacro = barsMacro.map((b: any) => b.price);
            const rsi1h = closesMacro.length >= 15 ? Number((calculateWilderRsi(closesMacro, 14) ?? 50).toFixed(1)) : 50;

            const evalTf = (tf: string, activeBars: any[]): NativeScanItem | null => {
              if (activeBars.length < 6) return null;
              const preIn: EngineInputs = {
                symbol: sym,
                currentPrice: lastP,
                hist5m: activeBars,
                hist15m: barsAnchor.length >= 6 ? barsAnchor : activeBars,
                hist1h: barsMacro,
                volume24h: item.volume24h,
                change24h: item.change24h,
                btcTrend: 'SIDEWAYS',
                horizon: horizonId,
              };
              const der = deriveMarketMetrics(preIn);
              const enr = { ...preIn, rsi: der.rsi, whaleActivity: der.whaleActivity, horizon: horizonId };
              const dec = evaluateTradeDecision(enr);
              const rb = detectFirstCandleRebound(enr);
              const rbDir: 'BULLISH' | 'BEARISH' = rb.direction === 'BEARISH' ? 'BEARISH' : rb.direction === 'BULLISH' ? 'BULLISH' : (der.rsi >= 60 ? 'BEARISH' : 'BULLISH');
              const rbSide: 'BUY' | 'SELL' = rbDir === 'BEARISH' ? 'SELL' : 'BUY';
              const sr = evaluateSupportResistanceGuard(enr, rbSide);
              const confirmed = rb.isStrongConfirmed && !rb.isFakeoutWarning && rb.signal === rbSide && sr.passed;
              const dir: 'LONG' | 'SHORT' = rbSide === 'SELL' ? 'SHORT' : 'LONG';
              const plan = computeHorizonTradePlan({
                horizon: horizonId,
                direction: dir,
                currentPrice: lastP,
                bars: barsAnchor.length >= 8 ? barsAnchor : activeBars,
                leverage: hProfile.risk.recommendedLeverage,
                overrides: body.horizonOverrides,
                confirmationStatus: confirmed ? 'CONFIRMED' : 'PRELIMINARY',
              });
              const volSamples = activeBars.slice(-11, -1).map((b: any) => b.volume || 0).filter((v: number) => v > 0);
              const avgVol = volSamples.length >= 3 ? volSamples.reduce((s: number, v: number) => s + v, 0) / volSamples.length : 0;
              const lastVol = activeBars[activeBars.length - 1]?.volume || 0;
              const prevVol = activeBars.length >= 2 ? (activeBars[activeBars.length - 2]?.volume || 0) : 0;
              const prevSamples = activeBars.slice(-12, -2).map((b: any) => b.volume || 0).filter((v: number) => v > 0);
              const prevAvg = prevSamples.length >= 3 ? prevSamples.reduce((s: number, v: number) => s + v, 0) / prevSamples.length : avgVol;
              const isForming = avgVol > 0 && lastVol < avgVol * 0.65;
              const volRatio = Number((isForming ? Math.max(avgVol > 0 ? lastVol / avgVol : 1, prevAvg > 0 ? prevVol / prevAvg : 1) : (avgVol > 0 ? lastVol / avgVol : 1)).toFixed(2));
              return {
                sym,
                tf,
                direction: rbDir,
                confirmed,
                strengthPct: rb.strengthPct,
                score: dec.score,
                price: lastP,
                change24h: item.change24h,
                rsi15: der.rsi,
                rsi1h,
                volRatio,
                support: sr.support,
                resistance: sr.resistance,
                directionLabelAr: rb.directionLabelAr,
                directionLabelEn: rb.directionLabelEn,
                verdictAr: rb.verdictAr,
                verdictEn: rb.verdictEn,
                adviceAr: rb.adviceAr,
                adviceEn: rb.adviceEn,
                plan,
              };
            };

            const cEntry = evalTf(scanTfs[0] || scanTriad.entry, barsEntry);
            const cAnchor = evalTf(scanTriad.anchor, barsAnchor);
            if (!cEntry) return cAnchor;
            if (!cAnchor) return cEntry;
            if (cAnchor.confirmed && !cEntry.confirmed) return cAnchor;
            if (cEntry.confirmed && !cAnchor.confirmed) return cEntry;
            return cAnchor.strengthPct >= cEntry.strengthPct ? cAnchor : cEntry;
          } catch {
            return null;
          }
        };

        const evalResults: NativeScanItem[] = [];
        for (let i = 0; i < candidates.length; i += 5) {
          const batch = candidates.slice(i, i + 5);
          const res = await Promise.all(batch.map(evalPair));
          for (const r of res) if (r) evalResults.push(r);
        }

        evalResults.sort(
          (a, b) =>
            Number(b.confirmed) - Number(a.confirmed) ||
            b.strengthPct - a.strengthPct ||
            b.score - a.score
        );

        const picked: NativeScanItem[] = [];
        const usedSyms = new Set<string>();
        const topBull = evalResults.find((c) => c.direction === 'BULLISH' && c.confirmed) || evalResults.find((c) => c.direction === 'BULLISH');
        const topBear = evalResults.find((c) => c.direction === 'BEARISH' && c.confirmed) || evalResults.find((c) => c.direction === 'BEARISH');
        if (topBull) {
          picked.push(topBull);
          usedSyms.add(topBull.sym);
        }
        if (topBear && !usedSyms.has(topBear.sym)) {
          picked.push(topBear);
          usedSyms.add(topBear.sym);
        }
        for (const c of evalResults) {
          if (picked.length >= 5) break;
          if (!usedSyms.has(c.sym)) {
            picked.push(c);
            usedSyms.add(c.sym);
          }
        }
        picked.sort(
          (a, b) =>
            Number(b.confirmed) - Number(a.confirmed) ||
            b.strengthPct - a.strengthPct ||
            b.score - a.score
        );

        const cards = picked.slice(0, 5).map((r, idx) => {
          const forecastAr = r.direction === 'BEARISH' ? '📉 توقع هبوطي (Bearish)' : '📈 توقع صعودي (Bullish)';
          const forecastEn = r.direction === 'BEARISH' ? '📉 BEARISH Forecast' : '📈 BULLISH Forecast';
          const dirTagAr = r.direction === 'BEARISH'
            ? (r.confirmed ? '🔴 ارتداد هبوطي قوي ومؤكد (SHORT)' : '🟠 ارتداد هبوطي قيد التشكّل (SHORT)')
            : (r.confirmed ? '🟢 ارتداد صعودي قوي ومؤكد (LONG)' : '🟡 ارتداد صعودي قيد التشكّل (LONG)');
          const dirTagEn = r.direction === 'BEARISH'
            ? (r.confirmed ? '🔴 Strong Confirmed Bearish Rejection (SHORT)' : '🟠 Developing Bearish Setup (SHORT)')
            : (r.confirmed ? '🟢 Strong Confirmed Bullish Rebound (LONG)' : '🟡 Developing Bullish Setup (LONG)');
          return lang === 'ar'
            ? `**${idx + 1}. ${r.sym}** [${r.tf}] — **${forecastAr}** | ${dirTagAr}\n* **السعر:** \`$${r.plan.currentPrice}\` | **القوة:** **${r.strengthPct}%** | **RSI15:** ${r.rsi15.toFixed(1)} | **RSI1h:** ${r.rsi1h.toFixed(1)} | **فوليوم:** ${r.volRatio}x\n* **الشرح والأسباب:** ${r.verdictAr} — ${r.adviceAr} (دعم: \`$${r.support}\` | مقاومة: \`$${r.resistance}\`)\n* **الدخول:** \`$${r.plan.entryMin} – $${r.plan.entryMax}\` | **SL:** \`$${r.plan.stopLoss.price}\` (${r.plan.stopLoss.pct}%) | **TP1/TP2/TP3:** \`$${r.plan.targets[0].price}\` / \`$${r.plan.targets[1].price}\` / \`$${r.plan.targets[2].price}\``
            : `**${idx + 1}. ${r.sym}** [${r.tf}] — **${forecastEn}** | ${dirTagEn}\n* **Price:** \`$${r.plan.currentPrice}\` | **Strength:** **${r.strengthPct}%** | **RSI15:** ${r.rsi15.toFixed(1)} | **RSI1h:** ${r.rsi1h.toFixed(1)} | **Vol:** ${r.volRatio}x\n* **Reasons & Analysis:** ${r.verdictEn} — ${r.adviceEn} (Support: \`$${r.support}\` | Resistance: \`$${r.resistance}\`)\n* **Entry:** \`$${r.plan.entryMin} – $${r.plan.entryMax}\` | **SL:** \`$${r.plan.stopLoss.price}\` (${r.plan.stopLoss.pct}%) | **TP1/TP2/TP3:** \`$${r.plan.targets[0].price}\` / \`$${r.plan.targets[1].price}\` / \`$${r.plan.targets[2].price}\``;
        });
        const reply = lang === 'ar'
          ? `### 🎯 أفضل ${cards.length} عملات بتوقع اتجاه صريح الآن (صعودي + هبوطي) — ${hProfile.labelAr}\n${cards.join('\n\n')}\n\n* **تنبيه:** لا تخاطر بأكثر من 2% من الرصيد والتزم بوقف الخسارة.`
          : `### 🎯 Top ${cards.length} Bullish & Bearish Forecast Coins — ${hProfile.labelEn}\n${cards.join('\n\n')}\n\n* **Note:** Cap risk at 2% per trade and always enforce the stop-loss.`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      // C. General Platform / Subscription / API Security / Bot Settings advisory
      if (!resolvedCoin.symbol) {
        if (
          lPrompt.includes('اشتراك') ||
          lPrompt.includes('باقة') ||
          lPrompt.includes('باقات') ||
          lPrompt.includes('سعر') ||
          lPrompt.includes('subscribe') ||
          lPrompt.includes('pricing') ||
          lPrompt.includes('plan')
        ) {
          const reply =
            lang === 'ar'
              ? `### 💳 باقات الاشتراك وتفعيل العمل في منصة حمزه المحترف الذكي\n\n1. **الباقة التجريبية المجانية (Free Trial)**: تداول تجريبي (Paper Trading) بمحاكاة حية لأسعار السوق.\n2. **باقة المحترف الفضي (Silver Pro)**: تشغيل حتى **3 روبوتات متوازية** على حسابك الحقيقي مع رادار الصفقات.\n3. **باقة الحوت الذهبي (Gold Whale)**: عدد غير محدود من الروبوتات، تتبع الحيتان اللحظي، ومستشار الذكاء الاصطناعي الكمي.\n\n*لتفعيل أو ترقية الباقة، تواصل عبر لوحة الدعم الفني للحصول على كود التفعيل.*`
              : `### 💳 Hamza Al-Moharif Subscription Plans\n\n1. **Free Trial**: Full Paper Trading simulation on live market prices.\n2. **Silver Pro**: Up to **3 parallel live bots** with real-time scanners.\n3. **Gold Whale**: Unlimited bots, live Whale Flow tracker, and quantitative AI advisory.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        if (
          lPrompt.includes('api') ||
          lPrompt.includes('أمان') ||
          lPrompt.includes('بينانس') ||
          lPrompt.includes('ربط') ||
          lPrompt.includes('مفتاح') ||
          lPrompt.includes('سحب') ||
          lPrompt.includes('withdraw') ||
          lPrompt.includes('security')
        ) {
          const reply =
            lang === 'ar'
              ? `### 🔒 نظام الأمان وحماية مفاتيح الـ API\n\n1. **تعطيل السحب إلزامي (Withdrawal Disabled) 🚫**: يجب إنشاء مفتاح API بصلاحية **القراءة والتداول الفوري/الآجل فقط** مع تعطيل السحب تماماً.\n2. **تشفير محلي وسحابي**: تُحفظ مفاتيحك مشفّرة لحسابك ولا يتم استخدامها إلا لتوقيع أوامر التداول المعتمدة.\n3. **ربط الخادم المركزي**: لتوحيد الردود السحابية وتشغيل البوت التلقائي 24/7، أضف رابط المنصة في **أمان الـ API -> ربط التطبيق بالخادم المركزي**.`
              : `### 🔒 API Key Security Guidelines\n\n1. **Disable Withdrawals 🚫**: Enable only Reading + Spot/Futures Trading permissions.\n2. **Encrypted Storage**: Keys are stored encrypted and strictly used for authorized trade signing.\n3. **Central Server Sync**: Link your live platform URL under API Security for unified cloud Gemini & 24/7 Autopilot execution.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        if (
          lPrompt.includes('شبكي') ||
          lPrompt.includes('grid') ||
          lPrompt.includes('dca') ||
          lPrompt.includes('بوت') ||
          lPrompt.includes('روبوت') ||
          lPrompt.includes('bot')
        ) {
          const reply =
            lang === 'ar'
              ? `### 🤖 توصيات ضبط روبوتات التداول الآلي (Grid & DCA)\n\n1. **بوت الشبكة (Spot Grid)**: مناسب للأسواق العرضية والمتذبذبة؛ اجعل الحد الأدنى أسفل أقرب دعم بـ 6–10% والحد الأعلى أعلى المقاومة، مع تفعيل وقف خسارة للحماية عند الكسر الهابط.\n2. **بوت DCA**: مثالي للاتجاهات المتدرجة أو التصحيحات؛ وزّع أوامر الأمان على فجوات سعرية متباعدة (1.5% – 3%) بمضاعف حجم محافظ (1.2x – 1.5x).\n3. **إدارة المخاطر**: لا تخصص أكثر من 20–30% من رأس المال في صفقة أو زوج واحد.`
              : `### 🤖 Grid & DCA Bot Optimization Guide\n\n1. **Spot Grid**: Best in ranging markets—set lower grid 6–10% below support with a protective stop-loss.\n2. **DCA Bot**: Ideal for dips—space safety orders 1.5–3% apart with conservative scaling (1.2x–1.5x).\n3. **Risk Control**: Keep single-pair exposure below 20–30% of portfolio equity.`;
          return jsonResponse({ reply, nativeQuant: true });
        }

        const reply =
          lang === 'ar'
            ? `### 💡 استشارة إدارة المخاطر والمنهجية الفنية\n\nللحصول على تحليل فني فوري بأرقام حية، يمكنك كتابة اسم أو رمز أي عملة مباشرة (مثل: **تحليل SOL** أو **ETH/USDT** أو **وضع XRP** أو **البيبي**)، أو سؤالي عن **أفضل الفرص الآن** أو **تقييم البوتات النشطة**.\n\n* **قواعد الدخول الآمن**: تجنّب الشراء عند تشبع **RSI فوق 60** أو أثناء كسر مستويات الدعم دون شمعة تأكيد ارتدادية.\n* **تفعيل وقف الخسارة (SL)**: التزم دائماً بوقف خسارة محكم وعائد للمخاطرة لا يقل عن **1:2**.`
            : `### 💡 Risk & Strategy Advisory\n\nAsk for any coin (e.g., **SOL**, **ETH/USDT**, **XRP**), **top opportunities**, or **active bots review** for live telemetry analysis.\n\n* **Entry Discipline**: Avoid buying overbought swings (RSI > 60) or falling knives breaking support.\n* **Risk Control**: Always enforce protective Stop-Loss and >= 1:2 R:R.`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      // D. Live Multi-Timeframe Quantitative Technical Analysis for the EXACT requested coin
      const targetSymbol = resolvedCoin.symbol;
      const cleanPair = targetSymbol.replace('/', '');
      let price = 0;
      let high24 = 0;
      let low24 = 0;
      let change24 = 0;
      let volume24 = 0;
      let rsi15 = 50;
      let rsi1h = 50;
      let ema9 = 0;
      let ema21 = 0;
      let ema9_1h = 0;
      let ema21_1h = 0;
      let atrPct = 2.0;
      let bars5m: any[] = [];
      let bars15m: any[] = [];
      let bars1h: any[] = [];

      const mapK = (raw: any[]) =>
        (Array.isArray(raw) ? raw : [])
          .map((k: any) => ({
            open: parseFloat(k[1]) || 0,
            high: parseFloat(k[2]) || 0,
            low: parseFloat(k[3]) || 0,
            price: parseFloat(k[4]) || 0,
            volume: parseFloat(k[5]) || 0,
          }))
          .filter((b) => b.price > 0);

      const coinHorizonId = normalizeTradingHorizon(body.tradingHorizon);
      const coinTriad = getHorizonTriad(coinHorizonId);
      let btcTrend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
      try {
        const [k5, k15, k1h, tickResp, btcK15] = await Promise.all([
          fetchPublicKlines(targetSymbol, coinTriad.entry, 25, 'futures'),
          fetchPublicKlines(targetSymbol, coinTriad.anchor, 60, 'futures'),
          fetchPublicKlines(targetSymbol, coinTriad.macro, 40, 'futures'),
          nativeHttp(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(cleanPair)}`, { method: 'GET' }).catch(() => ({
            ok: false,
            status: 0,
            data: null,
          })),
          cleanPair === 'BTCUSDT' ? Promise.resolve([]) : fetchPublicKlines('BTC/USDT', coinTriad.anchor, 30, 'futures').catch(() => []),
        ]);

        bars5m = mapK(k5);
        bars15m = mapK(k15);
        bars1h = mapK(k1h);

        const btcBars = cleanPair === 'BTCUSDT' ? bars15m : mapK(btcK15);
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

        const closes15 = bars15m.map((b) => b.price);
        const closes1h = bars1h.map((b) => b.price);
        if (closes15.length > 0) {
          price = closes15[closes15.length - 1];
          rsi15 = Number((calculateWilderRsi(closes15, 14) ?? 50).toFixed(1));
          ema9 = calculateEma(closes15, 9) ?? price;
          ema21 = calculateEma(closes15, 21) ?? price;
          const ranges = bars15m.slice(-20).map((b) => ((b.high - b.low) / (b.price || 1)) * 100);
          if (ranges.length > 0) {
            atrPct = parseFloat((ranges.reduce((a: number, b: number) => a + b, 0) / ranges.length).toFixed(2));
          }
        }
        if (closes1h.length > 0) {
          rsi1h = Number((calculateWilderRsi(closes1h, 14) ?? 50).toFixed(1));
          ema9_1h = calculateEma(closes1h, 9) ?? price;
          ema21_1h = calculateEma(closes1h, 21) ?? price;
        }
        if (tickResp.ok && tickResp.data && parseFloat(tickResp.data.lastPrice) > 0) {
          price = parseFloat(tickResp.data.lastPrice) || price;
          high24 = parseFloat(tickResp.data.highPrice) || price * 1.03;
          low24 = parseFloat(tickResp.data.lowPrice) || price * 0.97;
          change24 = parseFloat(tickResp.data.priceChangePercent) || 0;
          volume24 = parseFloat(tickResp.data.quoteVolume) || 0;
        } else if (bars1h.length > 0) {
          high24 = Math.max(...bars1h.slice(-24).map((b) => b.high || price));
          low24 = Math.min(...bars1h.slice(-24).map((b) => b.low || price));
        }
      } catch {
        // safe numeric fallbacks remain
      }

      if (price <= 0) {
        const reply =
          lang === 'ar'
            ? `⚠️ تعذر سحب بيانات السوق الحية لزوج **${targetSymbol}** في هذه اللحظة. تأكد من كتابة رمز الزوج الصحيح على بينانس (مثال: \`SOL/USDT\` أو \`ETH/USDT\`).`
            : `⚠️ Could not fetch live market metrics for **${targetSymbol}**. Please verify the pair symbol on Binance (e.g., \`SOL/USDT\` or \`ETH/USDT\`).`;
        return jsonResponse({ reply, nativeQuant: true });
      }

      const engineInputs: EngineInputs = {
        symbol: targetSymbol,
        currentPrice: price,
        hist5m: bars5m,
        hist15m: bars15m,
        hist1h: bars1h,
        volume24h: volume24 || 25000000,
        change24h: change24,
        rsi: rsi15,
        btcTrend,
        horizon: coinHorizonId,
      };
      const derived = deriveMarketMetrics(engineInputs);
      const decision = evaluateTradeDecision({ ...engineInputs, rsi: rsi15, whaleActivity: derived.whaleActivity });
      const srBuy = evaluateSupportResistanceGuard(engineInputs, 'BUY');
      const rebound = detectFirstCandleRebound({ ...engineInputs, rsi: rsi15, whaleActivity: derived.whaleActivity });

      const srSell = evaluateSupportResistanceGuard(engineInputs, 'SELL');
      const rbDirSide: 'BUY' | 'SELL' = rebound.direction === 'BEARISH' ? 'SELL' : 'BUY';
      const srActive = rbDirSide === 'SELL' ? srSell : srBuy;
      const strictlyConfirmed = rebound.isStrongConfirmed && !rebound.isFakeoutWarning && srActive.passed;

      const trendUp = ema9 >= ema21 && price >= ema21;
      const trend1hUp = ema9_1h > 0 && ema21_1h > 0 ? ema9_1h >= ema21_1h && price >= ema21_1h : trendUp;
      const support = srBuy.support > 0 ? srBuy.support : low24 > 0 ? low24 : price * 0.97;
      const resistance = srBuy.resistance > 0 ? srBuy.resistance : high24 > 0 ? high24 : price * 1.03;
      const fmtP = (n: number) => (n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toFixed(6));

      const syncBanner =
        !remoteBase && isNative()
          ? lang === 'ar'
            ? `\n\n> ℹ️ *يعمل حالياً عبر محرك التحليل الكمي الحي للعملة. لتفعيل التحليل اللغوي المطابق من الخادم السحابي أضف رابط المنصة في تبويب **أمان الـ API**.*`
            : `\n\n> ℹ️ *Running live on-device quantitative engine. Link your platform server URL in **API Security** for identical cloud Gemini commentary.*`
          : '';

      const horizonId = normalizeTradingHorizon(body.tradingHorizon);
      const hProfile = resolveEffectiveHorizonProfile(horizonId, body.horizonOverrides);
      const planDir: 'LONG' | 'SHORT' = strictlyConfirmed
        ? (rebound.direction === 'BULLISH' ? 'LONG' : 'SHORT')
        : decision.action === 'SELL'
          ? 'SHORT'
          : (rsi15 >= 65 ? 'SHORT' : (rsi15 <= 46 || trendUp ? 'LONG' : 'SHORT'));
      const coinPlan = computeHorizonTradePlan({
        horizon: horizonId,
        direction: planDir,
        currentPrice: price,
        bars: bars15m.length >= 8 ? bars15m : bars1h,
        high24h: high24,
        low24h: low24,
        leverage: hProfile.risk.recommendedLeverage,
        overrides: body.horizonOverrides,
        confirmationStatus: strictlyConfirmed ? 'CONFIRMED' : 'PRELIMINARY',
      });

      let willReboundAr = rebound.verdictAr;
      let willReboundEn = rebound.verdictEn;
      let adviceLineAr = rebound.adviceAr;
      let adviceLineEn = rebound.adviceEn;
      if (rebound.isStrongConfirmed && !srActive.passed) {
        willReboundAr = rbDirSide === 'SELL'
          ? 'لا يوجد ارتداد هبوطي مؤكد — السعر يخترق مقاومة صعوداً (خطر استمرار الصعود)'
          : 'لا يوجد ارتداد صعودي مؤكد — السعر يضغط على دعم هش (خطر كسر هبوطي)';
        willReboundEn = rbDirSide === 'SELL'
          ? 'NO confirmed bearish rejection — price breaking resistance upwards'
          : 'NO confirmed bullish rebound — price pressuring weak support';
        adviceLineAr = 'لا تدخل الآن؛ انتظر تأكيد إغلاق شمعة انعكاس واضحة مع احترام مستوى الدعم/المقاومة.';
        adviceLineEn = 'Stay out until candle close confirms respect of key S/R.';
      } else if (!strictlyConfirmed && !rebound.isFakeoutWarning) {
        if (!srSell.passed) {
          willReboundAr = 'لا يوجد ارتداد هبوطي مؤكد — السعر يضغط/يخترق مقاومة صعوداً';
          willReboundEn = 'NO bearish rejection — price pressuring/breaking resistance upwards';
          adviceLineAr = 'لا تدخل بيع (SHORT) الآن؛ راقب إما ثبات الاختراق الصعودي أو ظهور شمعة رفض بيعي واضحة من المقاومة.';
          adviceLineEn = 'Avoid SHORT entries here; wait for breakout confirmation or a clear bearish rejection candle at resistance.';
        } else if (!srBuy.passed) {
          willReboundAr = 'كسر دعم هبوطي قيد التشكّل — لا يوجد ارتداد صعودي (احذر الشراء)';
          willReboundEn = 'Bearish support breakdown forming — NO bullish rebound (avoid LONG)';
          adviceLineAr = 'لا تدخل شراء الآن؛ الدعم مكسور — إما انتظار تماسك قاع جديد أو دراسة بيع (SHORT) إذا تأكد الكسر بفوليوم عالٍ.';
          adviceLineEn = 'Avoid LONG entries; support is weak/broken — wait for reclaim or confirmed bearish breakdown for SHORT.';
        } else if (rsi15 >= 65) {
          willReboundAr = 'منطقة تشبع شرائي عند مقاومة — ترقّب احتمال ارتداد هبوطي (تصحيح)';
          willReboundEn = 'Overbought zone near resistance — watch for potential bearish rejection/pullback';
          adviceLineAr = 'تجنب الشراء من القمة؛ راقب إغلاق شمعة حمراء انعكاسية أو ذيل علوي لدراسة بيع (SHORT) أو جني أرباح الشراء.';
          adviceLineEn = 'Do not chase highs; watch for a bearish reversal candle/wick for SHORT or take LONG profits.';
        }
      }

      const confirmAr = strictlyConfirmed
        ? 'مؤكد وقوي (اجتاز فلاتر الارتداد الكاذب)'
        : rebound.isFakeoutWarning || !srActive.passed
          ? 'تحذير: ضعيف / محتمل كاذب — لا تدخل'
          : 'غير مؤكد (انتظر إغلاق شمعة تأكيد)';
      const confirmEn = strictlyConfirmed
        ? 'Confirmed Strong (passed anti-fakeout filters)'
        : rebound.isFakeoutWarning || !srActive.passed
          ? 'Warning: Weak / Likely Fakeout — stay out'
          : 'Unconfirmed (await candle close)';

      const btcAr = btcTrend === 'UP' ? 'صاعد 🟢' : btcTrend === 'DOWN' ? 'هابط 🔴' : 'عرضي 🟡';
      const forecastConfidence = Math.max(
        55,
        Math.min(
          94,
          Math.round(
            strictlyConfirmed
              ? Math.max(74, rebound.strengthPct || 76)
              : 58 + Math.min(26, Math.abs(decision.score - 50) * 0.45 + (trendUp === trend1hUp ? 8 : 0))
          )
        )
      );
      const forecastLabelAr = planDir === 'LONG'
        ? (strictlyConfirmed ? `📈 صعودي مؤكد (Bullish — ثقة ${forecastConfidence}%)` : `📈 مرجّح صعودي (Bullish Bias — ثقة ${forecastConfidence}%)`)
        : (strictlyConfirmed ? `📉 هبوطي مؤكد (Bearish — ثقة ${forecastConfidence}%)` : `📉 مرجّح هبوطي (Bearish Bias — ثقة ${forecastConfidence}%)`);
      const forecastLabelEn = planDir === 'LONG'
        ? (strictlyConfirmed ? `📈 Confirmed BULLISH (${forecastConfidence}% confidence)` : `📈 BULLISH Bias (${forecastConfidence}% confidence)`)
        : (strictlyConfirmed ? `📉 Confirmed BEARISH (${forecastConfidence}% confidence)` : `📉 BEARISH Bias (${forecastConfidence}% confidence)`);
      const forecastReasonAr = planDir === 'LONG'
        ? `المرجح استهداف الصعود نحو \`$${fmtP(coinPlan.targets[0].price)}\` ثم \`$${fmtP(resistance)}\` طالما السعر ثابتاً أعلى \`$${fmtP(coinPlan.stopLoss.price)}\`.`
        : `المرجح استكمال الهبوط نحو \`$${fmtP(coinPlan.targets[0].price)}\` ثم \`$${fmtP(support)}\` طالما السعر يتداول أسفل \`$${fmtP(coinPlan.stopLoss.price)}\`.`;
      const forecastReasonEn = planDir === 'LONG'
        ? `Bullish trajectory favored toward \`$${fmtP(coinPlan.targets[0].price)}\` / resistance \`$${fmtP(resistance)}\` while holding above \`$${fmtP(coinPlan.stopLoss.price)}\`.`
        : `Bearish trajectory favored toward \`$${fmtP(coinPlan.targets[0].price)}\` / support \`$${fmtP(support)}\` while capped below \`$${fmtP(coinPlan.stopLoss.price)}\`.`;

      const reply =
        lang === 'ar'
          ? `### 📌 ملخص المستشار الشفاف: **${targetSymbol}**
* **توقع اتجاه السعر الصريح:** **${forecastLabelAr}** — ${forecastReasonAr}
* **نبذة سريعة:** السعر \`$${fmtP(price)}\` (${change24 >= 0 ? '+' : ''}${change24.toFixed(2)}% خلال 24س) — الاتجاه الآن ${trendUp && trend1hUp ? '🟢 صاعد' : !trendUp && !trend1hUp ? '🔴 هابط/تصحيحي' : '🟡 متذبذب'} | BTC: **${btcAr}**.
* **نوع وحكم الارتداد:** **${willReboundAr}** | الحالة: **${confirmAr}**
* **نسبة الارتداد / القوة:** **${rebound.strengthPct}%** (${rebound.directionLabelAr})
* **ماذا تفعل الآن؟ (النصيحة):** ${adviceLineAr}
* **مدى الارتداد:** **${hProfile.labelAr}** (${hProfile.timeframes.scannerLabel})
* **نطاق الدخول:** \`$${fmtP(coinPlan.entryMin)} – $${fmtP(coinPlan.entryMax)}\`
* **الأهداف:** **TP1:** \`$${fmtP(coinPlan.targets[0].price)}\` (+${coinPlan.targets[0].pct}%) | **TP2:** \`$${fmtP(coinPlan.targets[1].price)}\` (+${coinPlan.targets[1].pct}%) | **TP3:** \`$${fmtP(coinPlan.targets[2].price)}\` (+${coinPlan.targets[2].pct}% تقديري)
* **وقف الخسارة (SL):** \`$${fmtP(coinPlan.stopLoss.price)}\` (${coinPlan.stopLoss.pct}%)
* **السبب باختصار:** RSI 15m = **${rsi15}** | RSI 1h = **${rsi1h}** | دعم \`$${fmtP(support)}\` | مقاومة \`$${fmtP(resistance)}\` | تقييم النظام: **${decision.score}/100**.${syncBanner}`
          : `### 📌 Transparent Advisor Summary: **${targetSymbol}**
* **Explicit Price Forecast:** **${forecastLabelEn}** — ${forecastReasonEn}
* **Quick Snapshot:** Price \`$${fmtP(price)}\` (${change24 >= 0 ? '+' : ''}${change24.toFixed(2)}% 24h) — Structure is ${trendUp && trend1hUp ? '🟢 Bullish' : !trendUp && !trend1hUp ? '🔴 Bearish' : '🟡 Mixed'} | BTC: **${btcTrend}**.
* **Rebound Type & Verdict:** **${willReboundEn}** | Status: **${confirmEn}**
* **Rebound Strength:** **${rebound.strengthPct}%** (${rebound.directionLabelEn})
* **What to Do Now:** ${adviceLineEn}
* **Horizon:** **${hProfile.labelEn}** (${hProfile.timeframes.scannerLabel})
* **Entry Zone:** \`$${fmtP(coinPlan.entryMin)} – $${fmtP(coinPlan.entryMax)}\`
* **Targets:** **TP1:** \`$${fmtP(coinPlan.targets[0].price)}\` (+${coinPlan.targets[0].pct}%) | **TP2:** \`$${fmtP(coinPlan.targets[1].price)}\` (+${coinPlan.targets[1].pct}%) | **TP3:** \`$${fmtP(coinPlan.targets[2].price)}\` (+${coinPlan.targets[2].pct}% est.)
* **Stop Loss (SL):** \`$${fmtP(coinPlan.stopLoss.price)}\` (${coinPlan.stopLoss.pct}%)
* **Why (Brief):** RSI 15m **${rsi15}** | RSI 1h **${rsi1h}** | Support \`$${fmtP(support)}\` | Resistance \`$${fmtP(resistance)}\` | Score **${decision.score}/100**.${syncBanner}`;

      const advisorPlan = {
        symbol: targetSymbol,
        cleanSymbol: cleanPair,
        direction: planDir,
        side: (planDir === 'LONG' ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
        horizon: hProfile.id,
        horizonLabelAr: hProfile.shortLabelAr,
        horizonLabelEn: hProfile.labelEn,
        entryMin: coinPlan.entryMin,
        entryMax: coinPlan.entryMax,
        entryMid: Number(((coinPlan.entryMin + coinPlan.entryMax) / 2).toPrecision(6)),
        tp1: coinPlan.targets[0].price,
        tp2: coinPlan.targets[1].price,
        tp3: coinPlan.targets[2].price,
        tp1Pct: coinPlan.targets[0].pct,
        tp2Pct: coinPlan.targets[1].pct,
        tp3Pct: coinPlan.targets[2].pct,
        stopLoss: coinPlan.stopLoss.price,
        slPct: coinPlan.stopLoss.pct,
        support,
        resistance,
        confirmationStatus: coinPlan.confirmationStatus,
        source: 'GEMINI_ANALYSIS' as const,
        updatedAt: Date.now(),
      };

      return jsonResponse({ reply, resolvedSymbol: targetSymbol, nativeQuant: true, advisorPlan });
    }

    // 18. Sentiment Gauge (/api/gemini/sentiment) — Exact match for MarketGauge.tsx & server.ts
    if (pathname === '/api/gemini/sentiment' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      let score = 52;
      let rsiVal = 50;
      let changePct = 0;
      try {
        const klines = await fetchPublicKlines(symbol, '1h', 24, 'spot');
        const closes = klines.map((k: any) => parseFloat(k[4]) || 0).filter((n: number) => n > 0);
        if (closes.length >= 6) {
          rsiVal = calculateWilderRsi(closes, 14) ?? 50;
          changePct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
          score = Math.max(10, Math.min(92, Math.round(50 + changePct * 3 + (rsiVal - 50) * 0.45)));
        }
      } catch {
        // keep neutral
      }

      const classify = (s: number) => {
        if (s <= 20) return { en: 'Extreme Fear', ar: 'خوف شديد' };
        if (s <= 40) return { en: 'Fear', ar: 'خوف' };
        if (s <= 60) return { en: 'Neutral', ar: 'حيادي' };
        if (s <= 80) return { en: 'Greed', ar: 'طمع' };
        return { en: 'Extreme Greed', ar: 'طمع شديد' };
      };
      const cls = classify(score);
      const rationale_ar =
        score >= 60
          ? `الزخم الشرائي لزوج ${symbol} نشط (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% خلال 24 ساعة، RSI: ${rsiVal.toFixed(0)})؛ يُوصى بتأمين الأرباح وعدم الشراء عند القمم.`
          : score <= 40
            ? `ضغط بيعي حذر على ${symbol} (${changePct.toFixed(2)}% خلال 24 ساعة، RSI: ${rsiVal.toFixed(0)})؛ راقب تماسك الدعوم والتزم بوقف الخسارة.`
            : `السوق لزوج ${symbol} في حالة توازن حيادي (RSI: ${rsiVal.toFixed(0)})؛ يوصى بالالتزام بإدارة المخاطر وانتظار تأكيد الاتجاه.`;
      const rationale_en =
        score >= 60
          ? `Bullish momentum active on ${symbol} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% 24h, RSI: ${rsiVal.toFixed(0)}); trail stops and avoid overbought entries.`
          : score <= 40
            ? `Bearish pressure on ${symbol} (${changePct.toFixed(2)}% 24h, RSI: ${rsiVal.toFixed(0)}); verify support stability and protect capital.`
            : `Balanced regime for ${symbol} (RSI: ${rsiVal.toFixed(0)}); wait for directional breakout confirmation.`;

      return jsonResponse({
        score,
        classification: cls.en,
        classification_ar: cls.ar,
        rationale_en,
        rationale_ar,
      });
    }

    if (pathname === '/api/gemini/chart-analysis' && method === 'POST') {
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').trim() || 'image/jpeg';
      const promptText = String(body.prompt || '').trim();

      if (!imageBase64) {
        return jsonResponse(
          { error: lang === 'ar' ? 'صورة الشارت مفقودة' : 'Chart image data is missing' },
          400
        );
      }

      const inspectChartPixels = (
        b64: string,
        mime: string
      ): Promise<{
        ok: boolean;
        bullRatio: number;
        recentBullRatio: number;
        slopePct: number;
        latestHeightPct: number;
        supportZonePct: number;
        resistanceZonePct: number;
        candlePixels: number;
      }> =>
        new Promise((resolve) => {
          if (typeof document === 'undefined' || typeof Image === 'undefined') {
            resolve({
              ok: false,
              bullRatio: 0.5,
              recentBullRatio: 0.5,
              slopePct: 0,
              latestHeightPct: 50,
              supportZonePct: 30,
              resistanceZonePct: 75,
              candlePixels: 0,
            });
            return;
          }
          const img = new Image();
          img.onload = () => {
            try {
              const w = 320;
              const h = 200;
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('no-ctx');
              ctx.drawImage(img, 0, 0, w, h);
              const data = ctx.getImageData(0, 0, w, h).data;

              const xStart = Math.floor(w * 0.05);
              const xEnd = Math.floor(w * 0.85);
              const yStart = Math.floor(h * 0.1);
              const yEnd = Math.floor(h * 0.88);
              const plotW = Math.max(1, xEnd - xStart);
              const plotH = Math.max(1, yEnd - yStart);

              let bullTotal = 0;
              let bearTotal = 0;
              let recentBull = 0;
              let recentBear = 0;
              let leftYWeight = 0;
              let leftCount = 0;
              let rightYWeight = 0;
              let rightCount = 0;
              let latestYWeight = 0;
              let latestCount = 0;
              const rowBins = new Array<number>(10).fill(0);

              for (let y = yStart; y < yEnd; y++) {
                const heightPct = ((yEnd - y) / plotH) * 100;
                const binIdx = Math.min(9, Math.max(0, Math.floor(heightPct / 10)));
                for (let x = xStart; x < xEnd; x++) {
                  const idx = (y * w + x) * 4;
                  const r = data[idx];
                  const g = data[idx + 1];
                  const b = data[idx + 2];
                  const isBull = g > r * 1.16 && g > b * 1.12 && g > 70;
                  const isBear = r > g * 1.16 && r > b * 1.12 && r > 70;
                  if (!isBull && !isBear) continue;

                  if (isBull) bullTotal++;
                  else bearTotal++;

                  rowBins[binIdx]++;
                  const xNorm = (x - xStart) / plotW;
                  if (xNorm < 0.35) {
                    leftYWeight += heightPct;
                    leftCount++;
                  } else if (xNorm >= 0.65) {
                    rightYWeight += heightPct;
                    rightCount++;
                    if (isBull) recentBull++;
                    else recentBear++;
                    if (xNorm >= 0.82) {
                      latestYWeight += heightPct;
                      latestCount++;
                    }
                  }
                }
              }

              const candlePixels = bullTotal + bearTotal;
              if (candlePixels < 25) {
                resolve({
                  ok: false,
                  bullRatio: 0.5,
                  recentBullRatio: 0.5,
                  slopePct: 0,
                  latestHeightPct: 50,
                  supportZonePct: 30,
                  resistanceZonePct: 75,
                  candlePixels,
                });
                return;
              }

              const leftAvg = leftCount > 0 ? leftYWeight / leftCount : 50;
              const rightAvg = rightCount > 0 ? rightYWeight / rightCount : 50;
              const latestHeightPct = latestCount > 0 ? latestYWeight / latestCount : rightAvg;
              const latestBin = Math.min(9, Math.max(0, Math.floor(latestHeightPct / 10)));

              let supBin = Math.max(0, latestBin - 2);
              let supBest = -1;
              for (let bIdx = 0; bIdx <= Math.max(0, latestBin - 1); bIdx++) {
                if (rowBins[bIdx] > supBest) {
                  supBest = rowBins[bIdx];
                  supBin = bIdx;
                }
              }
              let resBin = Math.min(9, latestBin + 2);
              let resBest = -1;
              for (let bIdx = Math.min(9, latestBin + 1); bIdx <= 9; bIdx++) {
                if (rowBins[bIdx] > resBest) {
                  resBest = rowBins[bIdx];
                  resBin = bIdx;
                }
              }

              const bullRatio = bullTotal / candlePixels;
              const recentTotal = recentBull + recentBear;
              const recentBullRatio = recentTotal > 0 ? recentBull / recentTotal : bullRatio;
              const slopePct = rightAvg - leftAvg;

              resolve({
                ok: true,
                bullRatio,
                recentBullRatio,
                slopePct,
                latestHeightPct,
                supportZonePct: supBin * 10 + 5,
                resistanceZonePct: resBin * 10 + 5,
                candlePixels,
              });
            } catch {
              resolve({
                ok: false,
                bullRatio: 0.5,
                recentBullRatio: 0.5,
                slopePct: 0,
                latestHeightPct: 50,
                supportZonePct: 30,
                resistanceZonePct: 75,
                candlePixels: 0,
              });
            }
          };
          img.onerror = () => {
            resolve({
              ok: false,
              bullRatio: 0.5,
              recentBullRatio: 0.5,
              slopePct: 0,
              latestHeightPct: 50,
              supportZonePct: 30,
              resistanceZonePct: 75,
              candlePixels: 0,
            });
          };
          img.src = `data:${mime};base64,${b64}`;
        });

      const vision = await inspectChartPixels(imageBase64, mimeType);
      const detectedCoin = promptText
        ? resolveCoinIntentFromPrompt(promptText, null, [])
        : { symbol: null as string | null, coinNameAr: null as string | null };

      let coinSnap: {
        symbol: string;
        price: number;
        rsi: number;
        ema20: number;
        ema50: number;
        support: number;
        resistance: number;
        candleAr: string;
        candleEn: string;
      } | null = null;

      if (detectedCoin.symbol) {
        try {
          const visionHz = normalizeTradingHorizon(
            typeof window !== 'undefined' ? window.localStorage?.getItem('almoharif_trading_horizon_v1') : undefined
          );
          const visionTf = getHorizonTriad(visionHz).anchor;
          const klines = await fetchPublicKlines(detectedCoin.symbol, visionTf, 60, 'spot');
          const closes = klines.map((k: any) => parseFloat(k[4]) || 0).filter((n: number) => n > 0);
          const highs = klines.map((k: any) => parseFloat(k[2]) || 0).filter((n: number) => n > 0);
          const lows = klines.map((k: any) => parseFloat(k[3]) || 0).filter((n: number) => n > 0);
          const opens = klines.map((k: any) => parseFloat(k[1]) || 0).filter((n: number) => n > 0);
          if (closes.length >= 15) {
            const lastIdx = closes.length - 1;
            const c = closes[lastIdx];
            const o = opens[lastIdx];
            const h = highs[lastIdx];
            const l = lows[lastIdx];
            const bodySize = Math.abs(c - o);
            const upperWick = h - Math.max(c, o);
            const lowerWick = Math.min(c, o) - l;
            const rsi = calculateWilderRsi(closes, 14) ?? 50;
            const ema20 = calculateEma(closes, 20) ?? c;
            const ema50 = calculateEma(closes, 50) ?? c;
            const recentLows = lows.slice(-24);
            const recentHighs = highs.slice(-24);
            const support = Math.min(...recentLows);
            const resistance = Math.max(...recentHighs);
            let candleAr = c >= o ? 'شمعة شرائية صاعدة (Bullish Candle)' : 'شمعة بيعية هابطة (Bearish Candle)';
            let candleEn = c >= o ? 'Bullish Momentum Candle' : 'Bearish Pressure Candle';
            if (lowerWick > bodySize * 2 && c >= o) {
              candleAr = 'شمعة مطرقة ارتدادية (Hammer Reversal)';
              candleEn = 'Hammer Reversal Candlestick';
            } else if (upperWick > bodySize * 2 && c < o) {
              candleAr = 'شمعة شهاب بيعية (Shooting Star Rejection)';
              candleEn = 'Shooting Star Rejection Candlestick';
            } else if (bodySize <= (h - l) * 0.12) {
              candleAr = 'شمعة دوجي ترقب (Doji Indecision)';
              candleEn = 'Doji Indecision Candlestick';
            }
            coinSnap = {
              symbol: detectedCoin.symbol,
              price: c,
              rsi,
              ema20,
              ema50,
              support,
              resistance,
              candleAr,
              candleEn,
            };
          }
        } catch {
          // proceed with pure visual image analysis
        }
      }

      const bullScore =
        (vision.recentBullRatio - 0.5) * 70 +
        (vision.bullRatio - 0.5) * 35 +
        Math.max(-25, Math.min(25, vision.slopePct * 0.9)) +
        (coinSnap ? (coinSnap.price >= coinSnap.ema20 ? 12 : -12) + (coinSnap.rsi < 40 ? 10 : coinSnap.rsi > 68 ? -10 : 0) : 0);

      const isBullish = bullScore >= 0;
      const confidence = Math.min(89, Math.max(62, Math.round(64 + Math.abs(bullScore) * 0.55)));
      const bullPct = Math.round(vision.bullRatio * 100);
      const recentBullPct = Math.round(vision.recentBullRatio * 100);
      const slopeLabelAr =
        vision.slopePct > 4
          ? `مسار صاعد (+${vision.slopePct.toFixed(1)}% في ارتفاع القيعان والقمم)`
          : vision.slopePct < -4
            ? `مسار هابط (${vision.slopePct.toFixed(1)}% في تدرج القمم)`
            : 'تذبذب عرضي متماسك مع تجميع سعري';
      const slopeLabelEn =
        vision.slopePct > 4
          ? `Ascending price trajectory (+${vision.slopePct.toFixed(1)}% higher structure)`
          : vision.slopePct < -4
            ? `Descending price trajectory (${vision.slopePct.toFixed(1)}% lower highs)`
            : 'Sideways consolidation structure';

      const reply =
        lang === 'ar'
          ? `**التوقع السعري المباشر:** **${isBullish ? 'صعودي 📈 Bullish' : 'هبوطي 📉 Bearish'}** (نسبة الثقة: **${confidence}%**)${coinSnap ? ` — ${coinSnap.symbol}` : ''}\n\n` +
            `### 1) قراءة الشموع اليابانية والحركة البصرية للشارت\n` +
            `* **سيطرة الشموع في اللقطة:** نسبة الشموع الشرائية (الخضراء) **${bullPct}%** إجمالاً و**${recentBullPct}%** في الجزء الأيمن الأخير من الشارت.\n` +
            `* **اتجاه الهيكل العام:** ${slopeLabelAr} (المستوى السعري الأخير يتمركز عند ارتفاع **${Math.round(vision.latestHeightPct)}%** من نطاق الشارت).\n` +
            (coinSnap
              ? `* **قراءة السوق الحية (${coinSnap.symbol}):** السعر الحالي \`$${coinSnap.price}\` | النموذج المرصود: **${coinSnap.candleAr}** | مؤشر RSI: \`${coinSnap.rsi.toFixed(1)}\`.\n`
              : '') +
            `\n### 2) مستويات الدعم والمقاومة المرصودة\n` +
            (coinSnap
              ? `* **المقاومة القريبة (Resistance):** \`$${coinSnap.resistance}\` (المنطقة العليا عند **${Math.round(vision.resistanceZonePct)}%** من الشارت)\n` +
                `* **الدعم الرئيسي (Support):** \`$${coinSnap.support}\` (قاعدة التجميع عند **${Math.round(vision.supportZonePct)}%** من الشارت)\n`
              : `* **منطقة المقاومة البصرية (Resistance):** تتمركز عند أعلى كثافة عرض حول مستوى **${Math.round(vision.resistanceZonePct)}%** من ارتفاع الشارت.\n` +
                `* **منطقة الدعم البصرية (Support):** قاعدة ارتكاز وتجميع سيولة عند مستوى **${Math.round(vision.supportZonePct)}%** من ارتفاع الشارت.\n`) +
            `\n### 3) خطة التداول وإدارة المخاطر\n` +
            (isBullish
              ? `* **الاستراتيجية المقترحة:** **شراء (Long)** بعد تأكيد إغلاق شمعة صاعدة أعلى منطقة الدعم${coinSnap ? ` (دخول حول \`$${coinSnap.price}\`، الأهداف TP1: \`$${(coinSnap.price * 1.015).toFixed(4)}\` / TP2: \`$${coinSnap.resistance}\`، وقف الخسارة SL: \`$${(coinSnap.support * 0.994).toFixed(4)}\`)` : ' مع استهداف أقرب مقاومة مرصودة وتأمين الصفقة بوقف خسارة أسفل ذيل آخر قاع صاعد'}.\n`
              : `* **الاستراتيجية المقترحة:** **بيع / جني أرباح (Short)** مع اختبار المقاومة أو كسر الدعم${coinSnap ? ` (دخول حول \`$${coinSnap.price}\`، الأهداف TP1: \`$${(coinSnap.price * 0.985).toFixed(4)}\` / TP2: \`$${coinSnap.support}\`، وقف الخسارة SL: \`$${(coinSnap.resistance * 1.006).toFixed(4)}\`)` : ' مع وضع وقف خسارة أعلى آخر قمة هابطة مباشرة'}.\n`) +
            `\n> 📱 *تم تنفيذ التحليل عبر محرك قراءة الشارت المحلي داخل التطبيق (${vision.ok ? 'تحليل بكسل الشموع والسيولة' : 'التحليل البصري والكمي'}). لقراءة الأرقام المكتوبة على محور السعر عبر Gemini Vision السحابي، تأكد من ربط رابط النشر العام في تبويب الأمان.*`
          : `**Direct Price Forecast:** **${isBullish ? 'BULLISH 📈' : 'BEARISH 📉'}** (Confidence: **${confidence}%**)${coinSnap ? ` — ${coinSnap.symbol}` : ''}\n\n` +
            `### 1) Candlestick & Visual Structure Reading\n` +
            `* **Candle Dominance:** Bullish (green) candles represent **${bullPct}%** overall and **${recentBullPct}%** in the latest right-side price action.\n` +
            `* **Trend Structure:** ${slopeLabelEn} (latest candle cluster sits at **${Math.round(vision.latestHeightPct)}%** of vertical chart height).\n` +
            (coinSnap
              ? `* **Live Telemetry (${coinSnap.symbol}):** Price \`$${coinSnap.price}\` | Pattern: **${coinSnap.candleEn}** | RSI(14): \`${coinSnap.rsi.toFixed(1)}\`.\n`
              : '') +
            `\n### 2) Detected Support & Resistance Zones\n` +
            (coinSnap
              ? `* **Resistance:** \`$${coinSnap.resistance}\` (upper congestion around **${Math.round(vision.resistanceZonePct)}%** chart height)\n` +
                `* **Support:** \`$${coinSnap.support}\` (demand cluster around **${Math.round(vision.supportZonePct)}%** chart height)\n`
              : `* **Visual Resistance Zone:** Upper supply cluster located near **${Math.round(vision.resistanceZonePct)}%** of chart height.\n` +
                `* **Visual Support Zone:** Lower demand base located near **${Math.round(vision.supportZonePct)}%** of chart height.\n`) +
            `\n### 3) Trade Plan & Risk Management\n` +
            (isBullish
              ? `* **Suggested Bias:** **LONG** upon bullish candle confirmation above support${coinSnap ? ` (Entry near \`$${coinSnap.price}\`, TP1: \`$${(coinSnap.price * 1.015).toFixed(4)}\`, TP2: \`$${coinSnap.resistance}\`, SL: \`$${(coinSnap.support * 0.994).toFixed(4)}\`)` : ' targeting the upper resistance zone with SL below the recent swing low'}.\n`
              : `* **Suggested Bias:** **SHORT** on resistance rejection or support breakdown${coinSnap ? ` (Entry near \`$${coinSnap.price}\`, TP1: \`$${(coinSnap.price * 0.985).toFixed(4)}\`, TP2: \`$${coinSnap.support}\`, SL: \`$${(coinSnap.resistance * 1.006).toFixed(4)}\`)` : ' with protective SL strictly above the recent swing high'}.\n`) +
            `\n> 📱 *Analyzed via on-device App Chart Vision Engine. Link your public Publish server URL in Security settings to enable cloud Gemini Vision numeric axis OCR.*`;

      return jsonResponse({
        reply,
        model: 'local-chart-vision',
        localVision: true,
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
      const positions = Array.isArray(body.active_positions) ? body.active_positions : [];
      const inflows = positions.filter((p: any) => p?.type === 'INFLOW').length;
      const outflows = positions.filter((p: any) => p?.type === 'OUTFLOW').length;
      const netBullish = outflows >= inflows;
      const score = positions.length > 0 ? Math.min(88, Math.max(32, Math.round(50 + (outflows - inflows) * 8))) : 68;
      return jsonResponse({
        sentiment_en: netBullish
          ? 'Balanced institutional accumulation near key liquidity zones with dominant buy-side sweeps.'
          : 'Cautious distribution flow detected on spot orderbooks; monitor key support integrity.',
        sentiment_ar: netBullish
          ? 'توازن وتجميع مؤسسي واضح قرب مناطق السيولة الرئيسية مع تفوق طلبات الشراء القوية.'
          : 'تدفقات بيعية حذرة مرصودة على دفاتر الأوامر الفورية؛ يُوصى بمراقبة تماسك مستويات الدعم.',
        score,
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

    // 19. Alert Analysis (/api/gemini/alert-analysis) — Exact { reply } schema matching App.tsx & server.ts
    if (pathname === '/api/gemini/alert-analysis' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      const type = String(body.type || 'PRICE');
      const value = Number(body.value) || 0;
      const currentValue = Number(body.currentValue) || value;
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      const reply =
        lang === 'ar'
          ? `تم رصد تحقق تنبيه ${symbol} (${type}) عند ${currentValue}. يُنصح بمراجعة مؤشر القوة النسبية (RSI) وتماسك مستوى الدعم القريب قبل فتح أو تعديل الصفقة، مع تثبيت وقف خسارة محكم.`
          : `${symbol} ${type} alert triggered at ${currentValue}. Confirm RSI momentum and support/resistance integrity before executing, and enforce protective stop-loss.`;
      return jsonResponse({ reply });
    }

    // 20. Trailing Stop Analysis (/api/gemini/analyze-trailing-stop) — Exact { success, analysis: { callbackRate, activationProfitMargin, reasonEn, reasonAr } }
    if (pathname === '/api/gemini/analyze-trailing-stop' && method === 'POST') {
      const symbol = String(body.symbol || 'BTC/USDT');
      const marketData = Array.isArray(body.marketData) ? body.marketData : [];
      let avgVolatilityPct = 1.6;
      if (marketData.length >= 4) {
        const ranges = marketData
          .map((k: any) => {
            const hi = parseFloat(k?.high ?? k?.[2] ?? 0);
            const lo = parseFloat(k?.low ?? k?.[3] ?? 0);
            const cl = parseFloat(k?.close ?? k?.[4] ?? 0);
            return cl > 0 && hi >= lo ? ((hi - lo) / cl) * 100 : 0;
          })
          .filter((v: number) => v > 0);
        if (ranges.length > 0) {
          avgVolatilityPct = ranges.reduce((a: number, b: number) => a + b, 0) / ranges.length;
        }
      }
      const callbackRate = Number(Math.min(3.5, Math.max(0.8, avgVolatilityPct * 0.75)).toFixed(2));
      const activationProfitMargin = Number(Math.min(2.5, Math.max(0.45, callbackRate * 0.55)).toFixed(2));
      return jsonResponse({
        success: true,
        analysis: {
          callbackRate,
          activationProfitMargin,
          reasonAr: `حساب كمي للتقلب لزوج ${symbol}: التتبع يبدأ عند +${activationProfitMargin}% لتغطية العمولات، ونسبة تراجع ${callbackRate}% لتفادي ذيول التصفية.`,
          reasonEn: `ATR volatility calibration for ${symbol}: activates at +${activationProfitMargin}% with ${callbackRate}% callback to survive stop-hunts.`,
        },
      });
    }

    if (pathname === '/api/bot/post-mortem' && method === 'POST') {
      const lang: 'ar' | 'en' = body.lang === 'en' ? 'en' : 'ar';
      const trades = loadJsonStorage<any[]>(NATIVE_BOT_TRADES_KEY, []);
      const losing = trades.filter((t) => Number(t?.realizedPnl) < 0).slice(0, 5);
      if (losing.length === 0) {
        return jsonResponse({
          success: true,
          analysis:
            lang === 'ar'
              ? 'لا توجد صفقات خاسرة كافية للتحليل حالياً. أداء البوت مستقر.'
              : 'Not enough losing trades to analyze. Bot performance is stable.',
        });
      }
      const summaryLines = losing.map(
        (t) =>
          `* ${t.symbol} (${t.side || 'LONG'}): PnL \`${Number(t.realizedPnl).toFixed(2)} USDT\` | Entry ${t.entryPrice || 'N/A'} -> Exit ${t.exitPrice || 'N/A'}`
      );
      return jsonResponse({
        success: true,
        analysis:
          lang === 'ar'
            ? `### 📋 مراجعة الصفقات الخاسرة وإدارة المخاطر\n${summaryLines.join('\n')}\n\n* **التوصية:** فعّل فلتر التشبع (RSI < 59 للشراء) وتأكد من تماسك الدعم قبل الدخول.`
            : `### 📋 Losing Trades Post-Mortem\n${summaryLines.join('\n')}\n\n* **Action:** Enforce overbought RSI guard (<59 for longs) and structural support verification.`,
      });
    }

    if (pathname === '/api/bot/toggle') {
      const next = !loadJsonStorage<boolean>(NATIVE_BOT_ENABLED_KEY, false);
      saveJsonStorage(NATIVE_BOT_ENABLED_KEY, next);
      return jsonResponse({ success: true, botEnabled: next, active: next });
    }

    if (pathname === '/api/autopilot/sync' && method === 'POST') {
      const enabled = body.enabled === true;
      if (!enabled) {
        saveJsonStorage(NATIVE_AUTOPILOT_KEY, null);
        saveJsonStorage(NATIVE_BOT_ENABLED_KEY, false);
        return jsonResponse({ success: true, active: false });
      }
      const prev = loadJsonStorage<any>(NATIVE_AUTOPILOT_KEY, {});
      const mergedManaged = Array.from(
        new Set([...(Array.isArray(prev?.managedSymbols) ? prev.managedSymbols : []), ...(Array.isArray(body.managedSymbols) ? body.managedSymbols : [])])
      );
      const nextCfg = {
        ...prev,
        ...body,
        telegramBotToken:
          typeof body.telegramBotToken === 'string' && body.telegramBotToken.trim()
            ? body.telegramBotToken.trim()
            : (prev?.telegramBotToken || ''),
        telegramChatId:
          typeof body.telegramChatId === 'string' && body.telegramChatId.trim()
            ? body.telegramChatId.trim()
            : (prev?.telegramChatId || ''),
        enabled: true,
        managedSymbols: mergedManaged,
        updatedAt: Date.now(),
      };
      saveJsonStorage(NATIVE_AUTOPILOT_KEY, nextCfg);
      saveJsonStorage(NATIVE_BOT_ENABLED_KEY, true);
      return jsonResponse({ success: true, active: true, managedSymbols: mergedManaged, nativeMode: true });
    }

    if (pathname === '/api/autopilot/telegram' && method === 'POST') {
      const prev = loadJsonStorage<any>(NATIVE_AUTOPILOT_KEY, {}) || {};
      if (body.clear === true) {
        saveJsonStorage(NATIVE_AUTOPILOT_KEY, {
          ...prev,
          telegramBotToken: '',
          telegramChatId: '',
        });
        return jsonResponse({ success: true, telegramConfigured: false, whaleAlertsEnabled: false, nativeMode: true });
      }
      const nextToken =
        typeof body.telegramBotToken === 'string' && body.telegramBotToken.trim()
          ? body.telegramBotToken.trim()
          : (prev?.telegramBotToken || '');
      const nextChatId =
        typeof body.telegramChatId === 'string' && body.telegramChatId.trim()
          ? body.telegramChatId.trim()
          : (prev?.telegramChatId || '');
      saveJsonStorage(NATIVE_AUTOPILOT_KEY, {
        ...prev,
        telegramBotToken: nextToken,
        telegramChatId: nextChatId,
        whaleAlertsEnabled: Boolean(body.whaleAlertsEnabled),
        updatedAt: Date.now(),
      });
      return jsonResponse({
        success: true,
        telegramConfigured: Boolean(nextToken && nextChatId),
        whaleAlertsEnabled: Boolean(body.whaleAlertsEnabled),
        nativeMode: true,
      });
    }

    if (pathname === '/api/autopilot/session' && method === 'DELETE') {
      saveJsonStorage(NATIVE_AUTOPILOT_KEY, null);
      saveJsonStorage(NATIVE_BOT_ENABLED_KEY, false);
      return jsonResponse({ success: true, active: false });
    }

    if (pathname === '/api/autopilot/status') {
      const cfg = loadJsonStorage<any>(NATIVE_AUTOPILOT_KEY, null);
      return jsonResponse({
        success: true,
        active: Boolean(cfg?.enabled && cfg?.apiKey),
        telegramConfigured: Boolean(cfg?.telegramBotToken && cfg?.telegramChatId),
        whaleAlertsEnabled: Boolean(cfg?.whaleAlertsEnabled),
        lastTickAt: Date.now(),
        activePositionsCount: Array.isArray(cfg?.managedSymbols) ? cfg.managedSymbols.length : 0,
        managedSymbols: Array.isArray(cfg?.managedSymbols) ? cfg.managedSymbols : [],
        recentEvents: [],
        lastError: null,
        nativeMode: true,
      });
    }

    if (pathname === '/api/scanner/best-rebound') {
      const horizonId = normalizeTradingHorizon(body.horizon || urlObj.searchParams.get('horizon'));
      const allowedNativeTfs = getHorizonScanTfs(horizonId);
      const nativeTriad = getHorizonTriad(horizonId);
      const rawNativeTf = String(body.timeframe || urlObj.searchParams.get('timeframe') || allowedNativeTfs[0]);
      const timeframe = allowedNativeTfs.includes(rawNativeTf) ? rawNativeTf : allowedNativeTfs[0];
      const minStrength = Math.max(95, Math.min(99, Number(body.minStrength || urlObj.searchParams.get('minStrength') || 95)));
      const hProfile = resolveEffectiveHorizonProfile(horizonId);
      const normExSym = (s: string) =>
        String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^1000(?=(PEPE|SHIB|FLOKI|LUNC|XEC|BONK|RATS|SATS)USDT$)/, '');
      const excludeSet = new Set(
        (Array.isArray(body.excludeSymbols) ? body.excludeSymbols : [])
          .map((s: any) => normExSym(String(s || '')))
          .filter(Boolean)
      );
      const leverage = Math.max(1, Math.min(50, Number(body.leverage) || 8));

      const excludedBases = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'EUR', 'DAI', 'AEUR', 'USD1', 'BUSD', 'WBTC', 'STETH', 'PAXG']);
      const leveragedSuffix = /(UP|DOWN|BULL|BEAR)$/;
      let rows: any[] = [];
      try {
        const tickRes = await nativeHttp('https://data-api.binance.vision/api/v3/ticker/24hr', { method: 'GET' });
        if (tickRes.ok && Array.isArray(tickRes.data)) {
          rows = tickRes.data
            .map((t: any) => {
              const rawSym = String(t?.symbol || '').toUpperCase();
              if (!rawSym.endsWith('USDT') || rawSym.length <= 4) return null;
              const base = rawSym.slice(0, -4);
              if (excludedBases.has(base) || (leveragedSuffix.test(base) && base.length > 4)) return null;
              const price = parseFloat(t.lastPrice) || 0;
              const high24h = parseFloat(t.highPrice) || price;
              const low24h = parseFloat(t.lowPrice) || price;
              const change24h = parseFloat(t.priceChangePercent) || 0;
              const volume24h = parseFloat(t.quoteVolume) || 0;
              if (price <= 0 || volume24h < 15_000_000 || Math.abs(change24h) > 35) return null;
              const rangeSpan = Math.max(0, high24h - low24h);
              const rangePct = low24h > 0 ? (rangeSpan / low24h) * 100 : 0;
              const posInRange = rangeSpan > 0 ? (price - low24h) / rangeSpan : 0.5;
              const extremeProximity = Math.max(0, 0.5 - Math.abs(posInRange - 0.18), 0.5 - Math.abs(posInRange - 0.82));
              const healthyVolScore = rangePct >= 2.5 && rangePct <= 24 ? Math.min(18, rangePct * 1.1) : 2;
              const liqScore = Math.min(15, Math.max(0, (Math.log10(Math.max(1, volume24h)) - 6.8) * 6));
              return { rawSymbol: rawSym, symbol: `${base}/USDT`, price, high24h, low24h, change24h, volume24h, preScore: extremeProximity * 45 + healthyVolScore + liqScore };
            })
            .filter(Boolean)
            .sort((a: any, b: any) => b.preScore - a.preScore);
        }
      } catch {
        // empty fallback
      }

      const mapBars = (arr: any[]) =>
        (Array.isArray(arr) ? arr : [])
          .map((k: any) => ({
            open: parseFloat(k[1]) || 0,
            high: parseFloat(k[2]) || 0,
            low: parseFloat(k[3]) || 0,
            price: parseFloat(k[4]) || 0,
            volume: parseFloat(k[5]) || 0,
          }))
          .filter((b) => b.price > 0);

      let btcTrend: 'UP' | 'DOWN' | 'SIDEWAYS' = 'SIDEWAYS';
      try {
        const btcK = await fetchPublicKlines('BTC/USDT', nativeTriad.anchor, 30, 'spot');
        const bp = mapBars(btcK).map((b) => b.price);
        if (bp.length >= 21) {
          const b9 = calculateEma(bp.slice(-30), 9);
          const b21 = calculateEma(bp.slice(-40), 21);
          const last = bp[bp.length - 1];
          if (b9 && b21) {
            if (last > b9 && b9 >= b21) btcTrend = 'UP';
            else if (last < b9 && b9 <= b21) btcTrend = 'DOWN';
          }
        }
      } catch {
        // sideways fallback
      }

      const shortlist = rows.filter((r) => !excludeSet.has(normExSym(r.rawSymbol))).slice(0, 12);
      const evaluated: any[] = [];
      for (const coin of shortlist) {
        try {
          const [kTf, kAnchor, kMacro] = await Promise.all([
            fetchPublicKlines(coin.symbol, timeframe, 30, 'futures'),
            timeframe === nativeTriad.anchor ? Promise.resolve([]) : fetchPublicKlines(coin.symbol, nativeTriad.anchor, 48, 'futures'),
            timeframe === nativeTriad.macro ? Promise.resolve([]) : fetchPublicKlines(coin.symbol, nativeTriad.macro, 30, 'futures'),
          ]);
          const barsTf = mapBars(kTf);
          const bars15 = timeframe === nativeTriad.anchor ? barsTf : mapBars(kAnchor);
          const bars1h = timeframe === nativeTriad.macro ? barsTf : mapBars(kMacro);
          const primary = barsTf.length >= 6 ? barsTf : bars15;
          if (primary.length < 6) continue;
          const preInputs: EngineInputs = {
            symbol: coin.symbol,
            currentPrice: coin.price,
            hist5m: primary,
            hist15m: bars15.length >= 6 ? bars15 : primary,
            hist1h: bars1h,
            volume24h: coin.volume24h,
            change24h: coin.change24h,
            btcTrend,
            horizon: hProfile.id,
          };
          const derived = deriveMarketMetrics(preInputs);
          const enriched = { ...preInputs, rsi: derived.rsi, whaleActivity: derived.whaleActivity };
          const dec = evaluateTradeDecision(enriched);
          const rb = detectFirstCandleRebound(enriched);
          if (rb.quality === 'NONE' && rb.strengthPct <= 0) continue;
          const dirSide: 'BUY' | 'SELL' = rb.direction === 'BEARISH' ? 'SELL' : 'BUY';
          const sr = evaluateSupportResistanceGuard(enriched, dirSide);
          const rawPlan = computeHorizonTradePlan({
            horizon: hProfile.id,
            direction: dirSide === 'BUY' ? 'LONG' : 'SHORT',
            currentPrice: coin.price,
            bars: bars15.length >= 8 ? bars15 : primary,
            high24h: coin.high24h,
            low24h: coin.low24h,
            leverage,
            confirmationStatus: rb.isStrongConfirmed ? 'CONFIRMED' : 'PRELIMINARY',
          });
          evaluated.push({
            symbol: coin.symbol,
            rawSymbol: coin.rawSymbol,
            price: coin.price,
            change24h: coin.change24h,
            volume24h: coin.volume24h,
            signal: rb.signal,
            direction: rb.direction,
            quality: rb.quality,
            strengthPct: rb.strengthPct,
            isStrongConfirmed: rb.isStrongConfirmed && rb.signal === dirSide && sr.passed,
            isFakeoutWarning: rb.isFakeoutWarning || !sr.passed,
            decisionScore: dec.score,
            decisionAction: dec.action,
            rsi15m: derived.rsi,
            rsi1h: calculateWilderRsi(bars1h.map((b) => b.price), 14) ?? derived.rsi,
            volRatio: (() => {
              const vs = primary.slice(-11, -1).map((b: any) => b.volume || 0).filter((v: number) => v > 0);
              const av = vs.length >= 3 ? vs.reduce((s: number, v: number) => s + v, 0) / vs.length : 0;
              const lv = primary[primary.length - 1]?.volume || 0;
              const pv = primary.length >= 2 ? (primary[primary.length - 2]?.volume || 0) : 0;
              const pvs = primary.slice(-12, -2).map((b: any) => b.volume || 0).filter((v: number) => v > 0);
              const pav = pvs.length >= 3 ? pvs.reduce((s: number, v: number) => s + v, 0) / pvs.length : av;
              const forming = av > 0 && lv < av * 0.65;
              return Number((forming ? Math.max(av > 0 ? lv / av : 1, pav > 0 ? pv / pav : 1) : (av > 0 ? lv / av : 1)).toFixed(2));
            })(),
            support: rawPlan.support,
            resistance: rawPlan.resistance,
            directionLabelAr: rb.directionLabelAr,
            directionLabelEn: rb.directionLabelEn,
            verdictAr: rb.verdictAr,
            verdictEn: rb.verdictEn,
            adviceAr: rb.adviceAr,
            adviceEn: rb.adviceEn,
            plan: {
              entryMin: rawPlan.entryMin,
              entryMax: rawPlan.entryMax,
              tp1: rawPlan.targets[0].price,
              tp2: rawPlan.targets[1].price,
              tp3: rawPlan.targets[2].price,
              stopLoss: rawPlan.stopLoss.price,
              tp1Pct: rawPlan.targets[0].pct,
              tp2Pct: rawPlan.targets[1].pct,
              tp3Pct: rawPlan.targets[2].pct,
              slPct: rawPlan.stopLoss.pct,
            },
          });
        } catch {
          // continue next coin
        }
      }

      const confirmed = evaluated
        .filter((c) => c.isStrongConfirmed && c.strengthPct >= minStrength)
        .sort((a, b) => b.strengthPct - a.strengthPct || b.decisionScore - a.decisionScore);
      const closest =
        confirmed[0] ||
        evaluated.sort((a, b) => b.strengthPct - a.strengthPct)[0] ||
        null;

      return jsonResponse({
        success: true,
        timestamp: Date.now(),
        timeframe,
        horizon: hProfile.id,
        btcTrend,
        minStrength,
        scannedTotal: rows.length,
        deepScanned: shortlist.length,
        bestConfirmed: confirmed[0] || null,
        topConfirmed: confirmed.slice(0, 5),
        closestCandidate: closest,
      });
    }

    if (pathname === '/api/bot/trades') {
      const trades = loadJsonStorage<any[]>(NATIVE_BOT_TRADES_KEY, []);
      return jsonResponse({ success: true, trades });
    }

    if (pathname === '/api/ai/trade-reviews') {
      const reviews = loadJsonStorage<any[]>(NATIVE_ADVISOR_REVIEWS_KEY, []);
      return jsonResponse({ success: true, reviews });
    }

    // 21. Live Binance aggTrades Whale Feed fallback matching server.ts (/api/whale/live-feed)
    if (pathname === '/api/whale/live-feed') {
      const now = Date.now();
      if (now - whaleCache.fetchedAt > 3500) {
        const watchPairs = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];
        const results = await Promise.all(
          watchPairs.map(async (sym) => {
            try {
              const r = await nativeHttp(
                `https://data-api.binance.vision/api/v3/aggTrades?symbol=${sym}&limit=40`,
                { method: 'GET' }
              );
              if (!r.ok || !Array.isArray(r.data)) return [];
              const baseCoin = sym.replace(/USDT$/i, '');
              return r.data
                .map((tr: any) => {
                  const price = parseFloat(tr.p) || 0;
                  const qty = parseFloat(tr.q) || 0;
                  const usdValue = price * qty;
                  return {
                    id: `nat-agg-${baseCoin}-${tr.a}`,
                    symbol: baseCoin,
                    price,
                    qty,
                    usdValue,
                    isMakerSell: Boolean(tr.m),
                    timestampMs: Number(tr.T) || now,
                  };
                })
                .filter((item: any) => Number.isFinite(item.usdValue) && item.usdValue >= 15000);
            } catch {
              return [];
            }
          })
        );
        const flat = results
          .flat()
          .sort((a, b) => b.timestampMs - a.timestampMs)
          .slice(0, 30);
        whaleCache = { fetchedAt: now, trades: flat };
      }
      return jsonResponse({
        connected: true,
        wsUpdatedAt: whaleCache.fetchedAt || now,
        trades: whaleCache.trades,
      });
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
  typeof window !== 'undefined' && typeof (window as any).CapacitorWebFetch === 'function'
    ? (window as any).CapacitorWebFetch.bind(window)
    : typeof window !== 'undefined' && typeof window.fetch === 'function'
      ? window.fetch.bind(window)
      : typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : null;

const emitVpsAuthStatusFromResponse = (
  res: Response,
  pathname: string,
  tokenUsed: string
): void => {
  if (typeof window === 'undefined') return;
  if (res.status === 401) {
    window.dispatchEvent(
      new CustomEvent('almoharif:vps-auth-error', { detail: { path: pathname, tokenUsed } })
    );
  } else if (res.ok && pathname !== '/api/health') {
    window.dispatchEvent(
      new CustomEvent('almoharif:vps-auth-ok', { detail: { tokenUsed } })
    );
  }
};

export async function nativeApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const remoteBase = getConfiguredApiBaseUrl();
  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? normalizeServerBaseUrl(window.location.origin)
      : '';

  let relativeApiUrl: string | null = null;
  if (urlStr.startsWith('/api/')) {
    relativeApiUrl = urlStr;
  } else if (currentOrigin && urlStr.startsWith(`${currentOrigin}/api/`)) {
    relativeApiUrl = urlStr.slice(currentOrigin.length);
  } else if (remoteBase && urlStr.startsWith(`${remoteBase}/api/`)) {
    relativeApiUrl = urlStr.slice(remoteBase.length);
  }

  if (!relativeApiUrl) {
    if (!rawWindowFetch) {
      throw new Error('Fetch API is unavailable in this environment.');
    }
    return rawWindowFetch(input, init);
  }

  // Merge headers from Request object (if any) and init
  const mergedReqHeaders = new Headers(
    input instanceof Request ? input.headers : undefined
  );
  if (init?.headers) {
    new Headers(init.headers).forEach((val, key) => {
      mergedReqHeaders.set(key, val);
    });
  }
  const normalizedInit: RequestInit = {
    ...(input instanceof Request ? { method: input.method } : {}),
    ...init,
    headers: mergedReqHeaders,
  };
  if (input instanceof Request && !normalizedInit.body && input.method !== 'GET' && input.method !== 'HEAD') {
    try {
      const clonedText = await input.clone().text();
      if (clonedText) normalizedInit.body = clonedText;
    } catch {
      // ignore unreadable Request body
    }
  }

  // In Capacitor native Android/iOS APK, localhost does not host Express /api/* routes —
  // route through our gateway (which forwards to the configured VPS first when linked).
  if (isNative() || !rawWindowFetch) {
    return handleNativeApiRequest(relativeApiUrl, normalizedInit);
  }

  // On Web/PWA: if user linked an external custom VPS URL different from current origin, offload directly to VPS
  if (isUsingCustomVpsServer() && remoteBase && remoteBase !== currentOrigin) {
    return handleNativeApiRequest(relativeApiUrl, normalizedInit);
  }

  try {
    const vpsToken = getVpsAccessToken();
    const hdrs = new Headers(normalizedInit.headers);
    const isHostedPreviewOrigin =
      currentOrigin.includes('.run.app') ||
      currentOrigin.includes('ais-dev-') ||
      currentOrigin.includes('ais-pre-');
    if (vpsToken) {
      hdrs.delete('x-vps-token');
      hdrs.set('X-VPS-Token', vpsToken);
      // Do NOT send Authorization: Bearer to Google Cloud Run / AI Studio proxies (proxy intercepts Bearer tokens)
      if (!isHostedPreviewOrigin && !hdrs.has('authorization')) {
        hdrs.set('Authorization', `Bearer ${vpsToken}`);
      }
    }
    const nextInit: RequestInit = { ...normalizedInit, headers: hdrs };
    const fetchTarget: RequestInfo | URL = input instanceof Request ? relativeApiUrl : input;
    const res = await rawWindowFetch(fetchTarget, nextInit);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const isChartJsonError =
      relativeApiUrl.startsWith('/api/gemini/chart-analysis') &&
      ct.includes('application/json') &&
      (res.status === 400 || res.status === 413 || res.status === 500 || res.status === 503);
    // If hosted statically or proxy returned HTML/404/502/503/504, fall back to native gateway
    if (
      !isChartJsonError &&
      (res.status === 404 ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        !ct.includes('application/json'))
    ) {
      return handleNativeApiRequest(relativeApiUrl, nextInit);
    }
    emitVpsAuthStatusFromResponse(res, relativeApiUrl.split('?')[0], vpsToken);
    return res;
  } catch {
    return handleNativeApiRequest(relativeApiUrl, normalizedInit);
  }
}

export async function testPlatformServerConnection(
  candidateUrl: string,
  accessToken?: string
): Promise<{
  ok: boolean;
  normalizedUrl: string;
  error?: string;
  autopilotActive?: boolean;
  botEnabled?: boolean;
  telegramConfigured?: boolean;
  whaleAlertsEnabled?: boolean;
  lastTelegramSentAt?: number | null;
  lastTickAt?: number | null;
  outdatedServerBuild?: boolean;
  uptimeSec?: number;
  memoryMb?: number;
  serverMode?: string;
  tokenRequired?: boolean;
}> {
  const normalizedUrl = normalizeServerBaseUrl(candidateUrl);
  if (!normalizedUrl) {
    return {
      ok: false,
      normalizedUrl: '',
      error: 'يرجى إدخال رابط أو IP صالح للـ VPS (مثل http://1.2.3.4:3000 أو https://bot.domain.com بدون localhost).',
    };
  }
  const cleanToken = cleanVpsToken(accessToken !== undefined ? accessToken : getVpsAccessToken());
  const isHttpsWebToHttpVps =
    !isNative() &&
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    /^http:\/\//i.test(normalizedUrl) &&
    Boolean(rawWindowFetch);

  try {
    let resp: NativeHttpResult;
    if (isHttpsWebToHttpVps && rawWindowFetch) {
      const probeRes = await rawWindowFetch('/api/gateway/vps-probe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(cleanToken ? { 'X-VPS-Token': cleanToken } : {}),
        },
        body: JSON.stringify({ url: normalizedUrl, token: cleanToken }),
      });
      const probeData = await probeRes.json().catch(() => ({}));
      if (probeData?.errorCode) {
        return {
          ok: false,
          normalizedUrl,
          error: probeData.error || `فشل فحص الخادم (${probeData.errorCode}).`,
        };
      }
      if (!probeRes.ok && probeData?.status === undefined && !probeData?.data) {
        return {
          ok: false,
          normalizedUrl,
          tokenRequired: probeRes.status === 401 || Boolean(probeData?.tokenRequired),
          error: probeData?.error || `تعذر إتمام الفحص عبر البوابة (HTTP ${probeRes.status}).`,
        };
      }
      resp = {
        ok: Boolean(probeData?.ok),
        status: Number(probeData?.status ?? probeRes.status) || 0,
        data: probeData?.isHtml ? '<html>' : probeData?.data,
      };
    } else {
      const isHostedPreviewTarget =
        normalizedUrl.includes('.run.app') ||
        normalizedUrl.includes('ais-dev-') ||
        normalizedUrl.includes('ais-pre-');
      resp = await nativeHttp(`${normalizedUrl}/api/health`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(cleanToken
            ? {
                'X-VPS-Token': cleanToken,
                ...(!isHostedPreviewTarget ? { Authorization: `Bearer ${cleanToken}` } : {}),
              }
            : {}),
        },
        timeoutMs: 12000,
      });
    }

    if (resp.status === 401 || resp.data?.tokenRequired && resp.data?.tokenValid === false) {
      return {
        ok: false,
        normalizedUrl,
        tokenRequired: true,
        error: 'هذا السيرفر محمي برمز وصول (VPS_ACCESS_TOKEN). يرجى إدخال الرمز الصحيح.',
      };
    }

    if (
      resp.ok &&
      resp.data &&
      typeof resp.data === 'object' &&
      !Array.isArray(resp.data) &&
      resp.data.status === 'ok'
    ) {
      const hasTelegramField = typeof resp.data.telegramConfigured === 'boolean';
      return {
        ok: true,
        normalizedUrl,
        autopilotActive: Boolean(resp.data.autopilotActive),
        botEnabled: Boolean(resp.data.botEnabled),
        telegramConfigured: hasTelegramField ? Boolean(resp.data.telegramConfigured) : undefined,
        whaleAlertsEnabled: typeof resp.data.whaleAlertsEnabled === 'boolean' ? Boolean(resp.data.whaleAlertsEnabled) : undefined,
        lastTelegramSentAt: typeof resp.data.lastTelegramSentAt === 'number' ? resp.data.lastTelegramSentAt : null,
        lastTickAt: typeof resp.data.lastTickAt === 'number' ? resp.data.lastTickAt : null,
        outdatedServerBuild: !hasTelegramField,
        uptimeSec: typeof resp.data.uptimeSec === 'number' ? resp.data.uptimeSec : undefined,
        memoryMb: typeof resp.data.memoryMb === 'number' ? resp.data.memoryMb : undefined,
        serverMode: typeof resp.data.serverMode === 'string' ? resp.data.serverMode : undefined,
        tokenRequired: Boolean(resp.data.tokenRequired),
      };
    }
    return {
      ok: false,
      normalizedUrl,
      error:
        typeof resp.data === 'string' && resp.data.toLowerCase().includes('<html')
          ? 'هذا الرابط محمي بتسجيل دخول Google (رابط معاينة خاص). استخدم رابط الـ VPS المباشر أو رابط النشر العام.'
          : `فشل فحص الخادم (HTTP ${resp.status || 'Network'}). تأكد أن PM2 يعمل وأن المنفذ مفتوح في الجدار الناري.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      normalizedUrl,
      error: err?.message || 'تعذر الوصول إلى سيرفر الـ VPS.',
    };
  }
}

export function installNativeFetchBridge(): void {
  if (fetchBridgeInstalled || typeof window === 'undefined') return;
  fetchBridgeInstalled = true;

  try {
    const ownDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (ownDesc && ownDesc.configurable === false) {
      if (ownDesc.writable !== false) {
        window.fetch = nativeApiFetch;
      }
    } else {
      Object.defineProperty(window, 'fetch', {
        value: nativeApiFetch,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    if (typeof globalThis !== 'undefined' && globalThis !== window) {
      try {
        (globalThis as any).fetch = nativeApiFetch;
      } catch {
        // ignore if globalThis.fetch is read-only
      }
    }
  } catch {
    try {
      window.fetch = nativeApiFetch;
    } catch {
      // Ignore if environment forbids redefining window.fetch
    }
  }
}

// Auto-install bridge immediately on module evaluation
installNativeFetchBridge();


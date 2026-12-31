import { nativeApiFetch } from './nativeExchangeGateway';
/**
 * Technical Incident Circuit Breaker (نظام الحماية من الأخطاء الفنية)
 * Continuously monitors network connectivity, API round-trip latency, and consecutive failures.
 * Pauses automated execution during network dropouts or severe server lag to prevent execution anomalies.
 */

export interface TechnicalCircuitBreakerSettings {
  enabled: boolean;
  maxLatencyMs: number; // e.g. 1500ms
  consecutiveErrorThreshold: number; // e.g. 3 consecutive fails
  autoResumeOnRecovery: boolean;
  consecutiveSuccessRequired: number; // e.g. 3 consecutive good pings to auto-recover
  pingIntervalMs: number; // e.g. 8000ms
}

export const DEFAULT_TECH_BREAKER_SETTINGS: TechnicalCircuitBreakerSettings = {
  enabled: true,
  maxLatencyMs: 1500,
  consecutiveErrorThreshold: 3,
  autoResumeOnRecovery: true,
  consecutiveSuccessRequired: 3,
  pingIntervalMs: 8000,
};

export const TECH_BREAKER_STORAGE_KEY = 'almoharif_tech_breaker_v1';
export const TECH_BREAKER_STATUS_EVENT = 'almoharif:tech-breaker-status';

export interface TechnicalHealthStatus {
  isTripped: boolean;
  latencyMs: number;
  averageLatencyMs: number;
  consecutiveErrors: number;
  consecutiveSuccesses: number;
  lastCheckedAt: number;
  trippedAt: number;
  tripReasonAr: string;
  tripReasonEn: string;
  isOnline: boolean;
  quality: 'EXCELLENT' | 'GOOD' | 'DEGRADED' | 'CRITICAL';
}

export function loadTechBreakerSettings(): TechnicalCircuitBreakerSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_TECH_BREAKER_SETTINGS };
  try {
    const raw = localStorage.getItem(TECH_BREAKER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TECH_BREAKER_SETTINGS };
    const p = JSON.parse(raw);
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_TECH_BREAKER_SETTINGS.enabled,
      maxLatencyMs: Math.min(5000, Math.max(300, Number(p.maxLatencyMs) || 1500)),
      consecutiveErrorThreshold: Math.min(10, Math.max(2, Number(p.consecutiveErrorThreshold) || 3)),
      autoResumeOnRecovery: p.autoResumeOnRecovery !== false,
      consecutiveSuccessRequired: Math.min(10, Math.max(2, Number(p.consecutiveSuccessRequired) || 3)),
      pingIntervalMs: Math.min(30000, Math.max(3000, Number(p.pingIntervalMs) || 8000)),
    };
  } catch {
    return { ...DEFAULT_TECH_BREAKER_SETTINGS };
  }
}

export function saveTechBreakerSettings(
  next: Partial<TechnicalCircuitBreakerSettings>,
): TechnicalCircuitBreakerSettings {
  const current = loadTechBreakerSettings();
  const merged = { ...current, ...next };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(TECH_BREAKER_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }
  }
  return merged;
}

/**
 * Evaluates connection quality score and label
 */
export function classifyConnectionQuality(
  latencyMs: number,
  isOnline: boolean,
  errors: number,
): 'EXCELLENT' | 'GOOD' | 'DEGRADED' | 'CRITICAL' {
  if (!isOnline || errors >= 3) return 'CRITICAL';
  if (latencyMs <= 250 && errors === 0) return 'EXCELLENT';
  if (latencyMs <= 600 && errors <= 1) return 'GOOD';
  return 'DEGRADED';
}

/**
 * Non-blocking ping probe to measure gateway latency
 */
export async function probeGatewayLatency(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = performance.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await nativeApiFetch('/api/gateway/ping', {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const elapsed = Math.round(performance.now() - start);
    if (!res.ok) {
      return { ok: false, latencyMs: elapsed, error: `HTTP ${res.status}` };
    }
    return { ok: true, latencyMs: Math.max(1, elapsed) };
  } catch (err: any) {
    const elapsed = Math.round(performance.now() - start);
    return { ok: false, latencyMs: elapsed, error: err?.name === 'AbortError' ? 'Timeout (>4000ms)' : (err?.message || 'Network Error') };
  }
}

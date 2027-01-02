/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type PositionHorizon = 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM';

export interface RecordedPositionTimeframe {
  timeframe: string;
  horizon?: PositionHorizon;
  openedAt: number;
  source?: 'REBOUND_RADAR' | 'AUTOPILOT' | 'ALGO_BOT' | 'SMART_BOT' | 'WHALE_BOT' | 'MANUAL' | string;
}

export const POSITION_TIMEFRAMES_STORAGE_KEY = 'almoharif_position_timeframes_v1';
export const POSITION_TIMEFRAME_UPDATED_EVENT = 'almoharif:position-tf-updated';

export function normalizeSymbolKey(symbol: string): string {
  return String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function inferHorizonFromTimeframe(tf?: string | null): PositionHorizon | undefined {
  if (!tf) return undefined;
  const raw = String(tf).trim();
  if (/^(1s|1m|3m|5m|15m|30m)$/i.test(raw)) return 'SHORT_TERM';
  if (/^(1h|2h|4h|8h|12h)$/i.test(raw)) return 'MEDIUM_TERM';
  if (raw === '1M' || /^(6h|1d|3d|1w|1mo)$/i.test(raw)) return 'LONG_TERM';
  return undefined;
}

function normalizeHorizon(hz?: string | null, tf?: string | null): PositionHorizon | undefined {
  if (hz === 'SHORT_TERM' || hz === 'MEDIUM_TERM' || hz === 'LONG_TERM') return hz;
  return inferHorizonFromTimeframe(tf);
}

export function loadAllPositionTimeframes(): Record<string, RecordedPositionTimeframe> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(POSITION_TIMEFRAMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, RecordedPositionTimeframe> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const rec = v as any;
      if (rec && typeof rec.timeframe === 'string' && rec.timeframe.trim()) {
        out[normalizeSymbolKey(k)] = {
          timeframe: rec.timeframe.trim(),
          horizon: normalizeHorizon(rec.horizon, rec.timeframe),
          openedAt: typeof rec.openedAt === 'number' ? rec.openedAt : Date.now(),
          source: typeof rec.source === 'string' ? rec.source : undefined,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveAllPositionTimeframes(map: Record<string, RecordedPositionTimeframe>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(POSITION_TIMEFRAMES_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(POSITION_TIMEFRAME_UPDATED_EVENT, { detail: map }));
  } catch {
    // ignore storage quota errors
  }
}

export function recordPositionTimeframe(
  symbol: string,
  timeframe?: string | null,
  horizon?: string | null,
  source?: string,
  openedAt?: number
): RecordedPositionTimeframe | null {
  const key = normalizeSymbolKey(symbol);
  const tf = String(timeframe || '').trim();
  if (!key || !tf) return null;
  const resolvedHz = normalizeHorizon(horizon, tf);
  const entry: RecordedPositionTimeframe = {
    timeframe: tf,
    horizon: resolvedHz,
    openedAt: typeof openedAt === 'number' && openedAt > 0 ? openedAt : Date.now(),
    source: source || undefined,
  };
  const map = loadAllPositionTimeframes();
  map[key] = entry;
  saveAllPositionTimeframes(map);
  return entry;
}

export function getPositionTimeframe(symbol: string): RecordedPositionTimeframe | null {
  const key = normalizeSymbolKey(symbol);
  if (!key) return null;
  const map = loadAllPositionTimeframes();
  return map[key] || null;
}

export function removePositionTimeframe(symbol: string): void {
  const key = normalizeSymbolKey(symbol);
  if (!key) return;
  const map = loadAllPositionTimeframes();
  if (key in map) {
    delete map[key];
    saveAllPositionTimeframes(map);
  }
}

export function mergePositionTimeframes(
  incoming: Record<string, { timeframe?: string; horizon?: string; openedAt?: number; source?: string }>
): Record<string, RecordedPositionTimeframe> {
  const map = loadAllPositionTimeframes();
  let changed = false;
  for (const [rawKey, v] of Object.entries(incoming || {})) {
    const key = normalizeSymbolKey(rawKey);
    const tf = String(v?.timeframe || '').trim();
    if (!key || !tf) continue;
    const hz = normalizeHorizon(v?.horizon, tf);
    const ts = typeof v?.openedAt === 'number' && v.openedAt > 0 ? v.openedAt : Date.now();
    const existing = map[key];
    if (!existing || ts >= existing.openedAt || existing.timeframe !== tf) {
      map[key] = {
        timeframe: tf,
        horizon: hz,
        openedAt: existing ? Math.max(existing.openedAt, ts) : ts,
        source: v?.source || existing?.source,
      };
      changed = true;
    }
  }
  if (changed) {
    saveAllPositionTimeframes(map);
  }
  return map;
}

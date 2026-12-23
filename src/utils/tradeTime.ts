import { useEffect, useState } from 'react';

/**
 * Safely parses a numeric epoch timestamp or ISO date string into milliseconds.
 */
export function parseTradeTimestamp(ts: number | string | undefined | null): number | null {
  if (ts === undefined || ts === null || ts === '') return null;
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts) || ts <= 0) return null;
    // Handle second-level Unix timestamps defensively
    return ts < 1e12 ? ts * 1000 : ts;
  }
  const parsed = Date.parse(String(ts));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Formats a trade/position timestamp as a crisp numeric date and 24h time string.
 */
export function formatTradeDateTime(
  ts: number | string | undefined | null,
  lang: 'ar' | 'en',
): string {
  const ms = parseTradeTimestamp(ts);
  if (ms === null) return lang === 'ar' ? 'غير متوفر' : 'N/A';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
}

/**
 * Formats elapsed open/held duration since a timestamp (e.g., "12 د 05 ث" / "2d 4h").
 */
export function formatOpenDuration(
  ts: number | string | undefined | null,
  nowMs: number,
  lang: 'ar' | 'en',
): string {
  const ms = parseTradeTimestamp(ts);
  if (ms === null) return lang === 'ar' ? '--' : '--';
  const totalSec = Math.max(0, Math.floor((nowMs - ms) / 1000));

  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (lang === 'ar') {
    if (days > 0) return `${days} ي ${hours} س`;
    if (hours > 0) return `${hours} س ${mins} د`;
    if (mins > 0) return `${mins} د ${String(secs).padStart(2, '0')} ث`;
    return `${secs} ث`;
  }

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

/**
 * Lightweight live clock hook for updating open-position durations without redundant renders.
 */
export function useNowTick(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, enabled]);

  return now;
}

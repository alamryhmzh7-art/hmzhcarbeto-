/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Candlestick, MarketPair } from '../types';
import { generateHistoricalData } from '../utils/marketData';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';
import {
  Layers,
  ChartBar,
  Contrast,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Minus,
  Trash2,
} from 'lucide-react';

interface InteractiveChartProps {
  lang: 'ar' | 'en';
  activePair: MarketPair;
  market?: 'spot' | 'futures';
}

interface ChartPoint {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  label: string;
}

const TIMEFRAMES = ['1s', '1m', '5m', '15m', '30m', '1h', '2h', '4h', '1D'] as const;

function getIntervalSeconds(tf: string): number {
  switch (tf) {
    case '1s': return 1;
    case '1m': return 60;
    case '5m': return 300;
    case '15m': return 900;
    case '30m': return 1800;
    case '1h': return 3600;
    case '2h': return 7200;
    case '4h': return 14400;
    case '1D': return 86400;
    default: return 3600;
  }
}

function getPricePrecision(price: number): { precision: number; minMove: number } {
  if (!Number.isFinite(price) || price <= 0) return { precision: 2, minMove: 0.01 };
  if (price < 0.0001) return { precision: 8, minMove: 0.00000001 };
  if (price < 0.01) return { precision: 6, minMove: 0.000001 };
  if (price < 1) return { precision: 4, minMove: 0.0001 };
  if (price < 100) return { precision: 3, minMove: 0.001 };
  return { precision: 2, minMove: 0.01 };
}

function formatPriceValue(price: number, precision: number): string {
  if (!Number.isFinite(price)) return '0.00';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

function computeSmaPoints(data: ChartPoint[], period: number) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  if (data.length < period) return out;
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i].close;
    if (i >= period) sum -= data[i - period].close;
    if (i >= period - 1) {
      out.push({ time: data[i].time, value: sum / period });
    }
  }
  return out;
}

function computeEmaPoints(data: ChartPoint[], period: number = 9) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  if (data.length === 0) return out;
  const k = 2 / (period + 1);
  let prev = data[0].close;
  out.push({ time: data[0].time, value: prev });
  for (let i = 1; i < data.length; i++) {
    prev = data[i].close * k + prev * (1 - k);
    out.push({ time: data[i].time, value: prev });
  }
  return out;
}

export default function InteractiveChart({ lang, activePair, market = 'spot' }: InteractiveChartProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ma7SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma25SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const srPriceLinesRef = useRef<IPriceLine[]>([]);
  const customPriceLinesRef = useRef<IPriceLine[]>([]);
  const chartPointsRef = useRef<ChartPoint[]>([]);

  const loadChartPrefs = () => {
    try {
      const raw = localStorage.getItem('almoharif_chart_prefs');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };
  const initialChartPrefs = useMemo(loadChartPrefs, []);

  const readCachedCandles = useCallback((sym: string, tf: string, mkt: string): Candlestick[] => {
    try {
      const raw = localStorage.getItem('almoharif_chart_cache_v1');
      if (!raw) return [];
      const cache = JSON.parse(raw);
      const list = cache?.[`${sym}|${tf}|${mkt}`];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, []);

  const writeCachedCandles = useCallback((sym: string, tf: string, mkt: string, data: Candlestick[]) => {
    try {
      const raw = localStorage.getItem('almoharif_chart_cache_v1');
      const cache: Record<string, Candlestick[]> = raw ? JSON.parse(raw) : {};
      const key = `${sym}|${tf}|${mkt}`;
      cache[key] = data.slice(-100);
      const keys = Object.keys(cache);
      if (keys.length > 10) {
        keys.slice(0, keys.length - 10).forEach((k) => delete cache[k]);
      }
      localStorage.setItem('almoharif_chart_cache_v1', JSON.stringify(cache));
    } catch {
      // ignore storage quota
    }
  }, []);

  const [interval, setInterval] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('almoharif_chart_interval');
      return saved && (TIMEFRAMES as readonly string[]).includes(saved) ? saved : '1h';
    } catch {
      return '1h';
    }
  });
  const [candles, setCandles] = useState<Candlestick[]>(() =>
    readCachedCandles(activePair.symbol, interval, market),
  );
  const [hoveredPoint, setHoveredPoint] = useState<ChartPoint | null>(null);
  const [showMa, setShowMa] = useState<boolean>(() =>
    typeof initialChartPrefs.showMa === 'boolean' ? initialChartPrefs.showMa : true,
  );
  const [showEma, setShowEma] = useState<boolean>(() =>
    typeof initialChartPrefs.showEma === 'boolean' ? initialChartPrefs.showEma : true,
  );
  const [showSrLevels, setShowSrLevels] = useState<boolean>(() =>
    typeof initialChartPrefs.showSrLevels === 'boolean' ? initialChartPrefs.showSrLevels : true,
  );
  const [isHighContrast, setIsHighContrast] = useState<boolean>(() =>
    typeof initialChartPrefs.isHighContrast === 'boolean' ? initialChartPrefs.isHighContrast : false,
  );
  const [drawLineMode, setDrawLineMode] = useState<boolean>(false);
  const [customLinePrices, setCustomLinePrices] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(`almoharif_chart_lines_${activePair.symbol}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number' && Number.isFinite(n)) : [];
    } catch {
      return [];
    }
  });
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem('almoharif_chart_interval', interval);
    } catch {
      // ignore
    }
  }, [interval]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'almoharif_chart_prefs',
        JSON.stringify({ showMa, showEma, showSrLevels, isHighContrast }),
      );
    } catch {
      // ignore
    }
  }, [showMa, showEma, showSrLevels, isHighContrast]);

  useEffect(() => {
    try {
      localStorage.setItem(`almoharif_chart_lines_${activePair.symbol}`, JSON.stringify(customLinePrices));
    } catch {
      // ignore
    }
  }, [customLinePrices, activePair.symbol]);

  const drawLineModeRef = useRef(drawLineMode);
  drawLineModeRef.current = drawLineMode;
  const isHighContrastRef = useRef(isHighContrast);
  isHighContrastRef.current = isHighContrast;

  const liveScaleMultiplier = useMemo(() => {
    if (candles.length === 0 || !Number.isFinite(activePair.currentPrice) || activePair.currentPrice <= 0) {
      return 1;
    }
    const lastCandleClose = Number(candles[candles.length - 1]?.close);
    if (!Number.isFinite(lastCandleClose) || lastCandleClose <= 0) return 1;
    const ratio = lastCandleClose / activePair.currentPrice;
    if (ratio >= 500 && ratio <= 2000) return 1000;
    if (ratio >= 0.0005 && ratio <= 0.002) return 0.001;
    return 1;
  }, [candles, activePair.currentPrice]);

  const displayLivePrice = useMemo(() => {
    const raw = Number(activePair.currentPrice);
    if (!Number.isFinite(raw) || raw <= 0) {
      return Number(candles[candles.length - 1]?.close) || 0;
    }
    const scaled = raw * liveScaleMultiplier;
    const lastCandleClose = Number(candles[candles.length - 1]?.close);
    if (Number.isFinite(lastCandleClose) && lastCandleClose > 0) {
      const ratio = scaled / lastCandleClose;
      if (ratio < 0.2 || ratio > 5) return lastCandleClose;
    }
    return scaled;
  }, [activePair.currentPrice, liveScaleMultiplier, candles]);

  const { precision, minMove } = useMemo(
    () => getPricePrecision(candles[candles.length - 1]?.close || displayLivePrice || 100),
    [candles, displayLivePrice]
  );

  // Load real candlesticks from Binance gateway on symbol/interval/market change + silent background sync
  useEffect(() => {
    const cached = readCachedCandles(activePair.symbol, interval, market);
    if (cached.length > 0) {
      setCandles(cached);
    }

    const limit = interval === '1s' ? 180 : interval === '1m' ? 200 : interval === '5m' ? 180 : 160;
    const refreshMs = interval === '1s' ? 3000 : interval === '1m' ? 20000 : interval === '5m' ? 35000 : 60000;
    let isCurrent = true;
    const controller = new AbortController();

    const fetchLiveKlines = async (silent = false) => {
      if (!silent && cached.length === 0) setIsLoadingCandles(true);
      try {
        const res = await nativeApiFetch(
          `/api/gateway/klines?symbol=${encodeURIComponent(activePair.symbol)}&interval=${interval}&limit=${limit}&market=${market}`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = await res.json();
          if (isCurrent && Array.isArray(data) && data.length > 0) {
            setCandles(data);
            writeCachedCandles(activePair.symbol, interval, market, data);
            if (!silent) setHoveredPoint(null);
            setIsLoadingCandles(false);
            return;
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        // Fallback below on initial load
      }

      if (isCurrent && !silent && cached.length === 0) {
        const fallback = generateHistoricalData(activePair.symbol, limit, interval, activePair.currentPrice);
        setCandles(fallback);
        setHoveredPoint(null);
        setIsLoadingCandles(false);
      } else if (isCurrent) {
        setIsLoadingCandles(false);
      }
    };

    void fetchLiveKlines(cached.length > 0);
    const timer = window.setInterval(() => {
      void fetchLiveKlines(true);
    }, refreshMs);

    return () => {
      isCurrent = false;
      window.clearInterval(timer);
      controller.abort();
    };
  }, [activePair.symbol, interval, market, readCachedCandles, writeCachedCandles]);

  // Load saved user-drawn horizontal lines when switching trading pair
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`almoharif_chart_lines_${activePair.symbol}`);
      const parsed = raw ? JSON.parse(raw) : [];
      setCustomLinePrices(
        Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number' && Number.isFinite(n)) : [],
      );
    } catch {
      setCustomLinePrices([]);
    }
  }, [activePair.symbol]);

  // Convert candles into strictly ascending UTCTimestamp ChartPoints
  const chartPoints = useMemo<ChartPoint[]>(() => {
    if (candles.length === 0) return [];
    const stepSec = getIntervalSeconds(interval);
    const nowSec = Math.floor(Date.now() / 1000);
    const baseFallbackStart = nowSec - candles.length * stepSec;

    const mapped: ChartPoint[] = [];
    let lastTs = 0;

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      let ts = c.timestamp && c.timestamp > 0
        ? Math.floor(c.timestamp / 1000)
        : baseFallbackStart + i * stepSec;

      if (ts <= lastTs) {
        ts = lastTs + stepSec;
      }
      lastTs = ts;

      const d = new Date(ts * 1000);
      const label =
        interval === '1D'
          ? d.toISOString().slice(0, 10)
          : interval === '1s'
            ? `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
            : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

      mapped.push({
        time: ts as UTCTimestamp,
        open: Number(c.open) || 0,
        high: Number(c.high) || 0,
        low: Number(c.low) || 0,
        close: Number(c.close) || 0,
        volume: Number(c.volume) || 0,
        label,
      });
    }
    return mapped;
  }, [candles, interval]);

  // Initialize TradingView Lightweight Chart instance once
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#848e9c',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#181c23' },
        horzLines: { color: '#181c23' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#474d57',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2b3139',
        },
        horzLine: {
          color: '#474d57',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2b3139',
        },
      },
      rightPriceScale: {
        borderColor: '#2b3139',
        scaleMargins: {
          top: 0.08,
          bottom: 0.22,
        },
      },
      timeScale: {
        borderColor: '#2b3139',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 8,
        minBarSpacing: 2,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
      width: container.clientWidth || 600,
      height: container.clientHeight || 380,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#0ecb81',
      downColor: '#f6465d',
      borderVisible: false,
      wickUpColor: '#0ecb81',
      wickDownColor: '#f6465d',
      priceLineVisible: true,
      lastValueVisible: true,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top: 0.80,
        bottom: 0,
      },
    });

    const ma7Series = chart.addSeries(LineSeries, {
      color: '#f0b90b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ma25Series = chart.addSeries(LineSeries, {
      color: '#eb40c8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const emaSeries = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
        setHoveredPoint(null);
        return;
      }
      const pts = chartPointsRef.current;
      const match = pts.find((p) => p.time === param.time);
      if (match) {
        setHoveredPoint(match);
      } else {
        const bar = param.seriesData.get(candleSeries) as
          | { open: number; high: number; low: number; close: number; time: UTCTimestamp }
          | undefined;
        if (bar) {
          const d = new Date(Number(bar.time) * 1000);
          setHoveredPoint({
            time: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: 0,
            label: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
          });
        }
      }
    });

    chart.subscribeClick((param) => {
      if (!drawLineModeRef.current || !param.point) return;
      const clickedPrice = candleSeries.coordinateToPrice(param.point.y);
      if (clickedPrice !== null && Number.isFinite(clickedPrice) && clickedPrice > 0) {
        setCustomLinePrices((prev) => [...prev, Number(clickedPrice)]);
        setDrawLineMode(false);
      }
    });

    let wasVisible = container.clientWidth > 0 && container.clientHeight > 0;
    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width: Math.floor(width), height: Math.floor(height) });
        if (!wasVisible) {
          wasVisible = true;
          chart.priceScale('right').applyOptions({ autoScale: true });
          requestAnimationFrame(() => {
            chartRef.current?.timeScale().scrollToRealTime();
          });
        }
      } else {
        wasVisible = false;
      }
    });
    resizeObserver.observe(container);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ma7SeriesRef.current = ma7Series;
    ma25SeriesRef.current = ma25Series;
    emaSeriesRef.current = emaSeries;

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ma7SeriesRef.current = null;
      ma25SeriesRef.current = null;
      emaSeriesRef.current = null;
    };
  }, []);

  // Apply theme & high contrast options dynamically
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isHighContrast ? '#000000' : '#0b0e11' },
        textColor: isHighContrast ? '#e2e8f0' : '#848e9c',
      },
      grid: {
        vertLines: { color: isHighContrast ? '#161b22' : '#181c23' },
        horzLines: { color: isHighContrast ? '#1f2937' : '#181c23' },
      },
      timeScale: {
        secondsVisible: interval === '1s',
      },
    });

    candleSeries.applyOptions({
      upColor: isHighContrast ? '#00ff88' : '#0ecb81',
      downColor: isHighContrast ? '#ff0055' : '#f6465d',
      wickUpColor: isHighContrast ? '#00ff88' : '#0ecb81',
      wickDownColor: isHighContrast ? '#ff0055' : '#f6465d',
      priceFormat: {
        type: 'price',
        precision,
        minMove,
      },
    });
  }, [isHighContrast, precision, minMove, interval]);

  // Populate candlestick & volume series when historical candles update
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    chartPointsRef.current = chartPoints;
    if (chartPoints.length === 0) return;

    const bullVol = isHighContrastRef.current ? 'rgba(0, 255, 136, 0.35)' : 'rgba(14, 203, 129, 0.32)';
    const bearVol = isHighContrastRef.current ? 'rgba(255, 0, 85, 0.35)' : 'rgba(246, 70, 93, 0.32)';

    candleSeries.setData(
      chartPoints.map((p) => ({
        time: p.time,
        open: p.open,
        high: p.high,
        low: p.low,
        close: p.close,
      }))
    );

    volumeSeries.setData(
      chartPoints.map((p) => ({
        time: p.time,
        value: p.volume,
        color: p.close >= p.open ? bullVol : bearVol,
      }))
    );

    chart.priceScale('right').applyOptions({ autoScale: true });
    chart.timeScale().scrollToRealTime();
  }, [chartPoints]);

  // Update MA / EMA / volume contrast overlays without resetting live candle ticks or user pan/zoom
  useEffect(() => {
    const ma7Series = ma7SeriesRef.current;
    const ma25Series = ma25SeriesRef.current;
    const emaSeries = emaSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const pts = chartPointsRef.current;
    if (!ma7Series || !ma25Series || !emaSeries || !volumeSeries) return;

    if (pts.length === 0) {
      ma7Series.setData([]);
      ma25Series.setData([]);
      emaSeries.setData([]);
      return;
    }

    ma7Series.setData(showMa ? computeSmaPoints(pts, 7) : []);
    ma25Series.setData(showMa ? computeSmaPoints(pts, 25) : []);
    emaSeries.setData(showEma ? computeEmaPoints(pts, 9) : []);

    const bullVol = isHighContrast ? 'rgba(0, 255, 136, 0.35)' : 'rgba(14, 203, 129, 0.32)';
    const bearVol = isHighContrast ? 'rgba(255, 0, 85, 0.35)' : 'rgba(246, 70, 93, 0.32)';
    volumeSeries.setData(
      pts.map((p) => ({
        time: p.time,
        value: p.volume,
        color: p.close >= p.open ? bullVol : bearVol,
      }))
    );
  }, [chartPoints, showMa, showEma, isHighContrast]);

  // Stream real-time live tick price into the last candle (and roll over to new interval candle when period closes)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const pts = chartPointsRef.current;
    if (!candleSeries || pts.length === 0) return;
    const rawPrice = activePair.currentPrice;
    if (!Number.isFinite(rawPrice) || rawPrice <= 0) return;

    const livePrice = rawPrice * liveScaleMultiplier;
    const lastIdx = pts.length - 1;
    const last = pts[lastIdx];

    // Prevent extreme mismatched scale ticks from squashing the candle viewport
    if (last.close > 0) {
      const ratio = livePrice / last.close;
      if (ratio < 0.2 || ratio > 5) return;
    }

    const stepSec = getIntervalSeconds(interval);
    const nowBucketSec = Math.floor(Date.now() / 1000 / stepSec) * stepSec;

    if (nowBucketSec > Number(last.time)) {
      const d = new Date(nowBucketSec * 1000);
      const label =
        interval === '1D'
          ? d.toISOString().slice(0, 10)
          : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const newBar: ChartPoint = {
        time: nowBucketSec as UTCTimestamp,
        open: last.close,
        high: Math.max(last.close, livePrice),
        low: Math.min(last.close, livePrice),
        close: livePrice,
        volume: 0,
        label,
      };
      pts.push(newBar);
      candleSeries.update({
        time: newBar.time,
        open: newBar.open,
        high: newBar.high,
        low: newBar.low,
        close: newBar.close,
      });
      return;
    }

    const updatedHigh = Math.max(last.high, livePrice);
    const updatedLow = Math.min(last.low, livePrice);

    if (last.close === livePrice && last.high === updatedHigh && last.low === updatedLow) return;

    const nextLast: ChartPoint = {
      ...last,
      close: livePrice,
      high: updatedHigh,
      low: updatedLow,
    };
    pts[lastIdx] = nextLast;

    candleSeries.update({
      time: nextLast.time,
      open: nextLast.open,
      high: nextLast.high,
      low: nextLast.low,
      close: nextLast.close,
    });
  }, [activePair.currentPrice, liveScaleMultiplier, interval]);

  // Compute automatic Pivot + Volume Support & Resistance price lines
  const srLevels = useMemo(() => {
    if (chartPoints.length < 12) return [];
    const currentPrice = displayLivePrice || chartPoints[chartPoints.length - 1].close;
    const lows = chartPoints.map((c) => c.low);
    const highs = chartPoints.map((c) => c.high);
    const minP = Math.min(...lows);
    const maxP = Math.max(...highs);
    const range = maxP - minP;
    if (range <= 0) return [];

    type SR = { price: number; type: 'support' | 'resistance'; score: number };
    const candidates: SR[] = [];
    const win = 4;

    for (let i = win; i < chartPoints.length - win; i++) {
      const cur = chartPoints[i];
      const slice = chartPoints.slice(i - win, i + win + 1);
      if (cur.high === Math.max(...slice.map((s) => s.high))) {
        candidates.push({ price: cur.high, type: cur.high > currentPrice ? 'resistance' : 'support', score: cur.volume });
      }
      if (cur.low === Math.min(...slice.map((s) => s.low))) {
        candidates.push({ price: cur.low, type: cur.low > currentPrice ? 'resistance' : 'support', score: cur.volume });
      }
    }

    const mergeThreshold = range * 0.04;
    const pick = (items: SR[], type: 'support' | 'resistance') => {
      const sorted = items.sort((a, b) => b.score - a.score);
      const picked: SR[] = [];
      for (const item of sorted) {
        if (!picked.some((e) => Math.abs(e.price - item.price) < mergeThreshold)) {
          picked.push({ ...item, type });
        }
        if (picked.length >= 2) break;
      }
      return picked;
    };

    return [
      ...pick(candidates.filter((c) => c.price < currentPrice), 'support'),
      ...pick(candidates.filter((c) => c.price > currentPrice), 'resistance'),
    ];
  }, [chartPoints, activePair.currentPrice]);

  // Sync Support/Resistance price lines onto series
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    srPriceLinesRef.current.forEach((line) => {
      try {
        series.removePriceLine(line);
      } catch { /* ignore */ }
    });
    srPriceLinesRef.current = [];

    if (!showSrLevels) return;

    srLevels.forEach((lvl) => {
      const isResist = lvl.type === 'resistance';
      const line = series.createPriceLine({
        price: lvl.price,
        color: isResist
          ? (isHighContrast ? '#ff0055' : 'rgba(246, 70, 93, 0.75)')
          : (isHighContrast ? '#00ff88' : 'rgba(14, 203, 129, 0.75)'),
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: lang === 'ar' ? (isResist ? 'مقاومة' : 'دعم') : (isResist ? 'R' : 'S'),
      });
      srPriceLinesRef.current.push(line);
    });
  }, [srLevels, showSrLevels, isHighContrast, lang]);

  // Sync user-drawn horizontal price lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    customPriceLinesRef.current.forEach((line) => {
      try {
        series.removePriceLine(line);
      } catch { /* ignore */ }
    });
    customPriceLinesRef.current = [];

    customLinePrices.forEach((price, idx) => {
      const line = series.createPriceLine({
        price,
        color: '#f0b90b',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: lang === 'ar' ? `خط ${idx + 1}` : `Line ${idx + 1}`,
      });
      customPriceLinesRef.current.push(line);
    });
  }, [customLinePrices, lang]);

  // Zoom & Reset helpers
  const handleZoom = useCallback((factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const center = (range.from + range.to) / 2;
    const newSpan = Math.max(12, Math.min(400, span * factor));
    ts.setVisibleLogicalRange({
      from: center - newSpan / 2,
      to: center + newSpan / 2,
    });
  }, []);

  const handleResetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale('right').applyOptions({ autoScale: true });
    chart.timeScale().applyOptions({ barSpacing: 8, rightOffset: 6 });
    chart.timeScale().scrollToRealTime();
  }, []);

  const activePoint = hoveredPoint || chartPoints[chartPoints.length - 1];
  const isUp = activePoint ? activePoint.close >= activePoint.open : activePair.change24h >= 0;
  const candleChangePct =
    activePoint && activePoint.open > 0
      ? ((activePoint.close - activePoint.open) / activePoint.open) * 100
      : 0;

  return (
    <div
      className={`border rounded-xl p-3 sm:p-4 shadow-lg relative flex flex-col h-full transition-colors duration-300 ${
        isHighContrast ? 'bg-black border-slate-700' : 'bg-[#0b0e11] border-[#2b3139]'
      }`}
      id="trading-chart-wrapper"
    >
      {/* Top Binance-style Chart Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-2.5 pb-2.5 mb-2 border-b border-[#2b3139]">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-2">
            <ChartBar className={`w-4 h-4 ${isHighContrast ? 'text-amber-400' : 'text-[#f0b90b]'}`} />
            <span className="text-sm font-black text-white font-mono tracking-tight">
              {liveScaleMultiplier === 1000 && !activePair.symbol.startsWith('1000')
                ? `1000${activePair.symbol}`
                : activePair.symbol}
            </span>
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#2b3139] text-[#f0b90b] font-mono uppercase">
              {market === 'futures' ? (lang === 'ar' ? 'عقود دائمة' : 'PERP') : 'SPOT'}
            </span>
          </div>

          <span
            className={`text-sm font-mono font-black ${
              activePair.change24h >= 0 ? 'text-[#0ecb81]' : 'text-[#f6465d]'
            }`}
            dir="ltr"
          >
            ${formatPriceValue(displayLivePrice, precision)}
          </span>

          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
              activePair.change24h >= 0
                ? 'bg-[#0ecb81]/15 text-[#0ecb81]'
                : 'bg-[#f6465d]/15 text-[#f6465d]'
            }`}
            dir="ltr"
          >
            {activePair.change24h >= 0 ? '+' : ''}
            {activePair.change24h.toFixed(2)}%
          </span>

          <span className="text-[9px] bg-[#0ecb81]/10 text-[#0ecb81] font-mono px-1.5 py-0.5 rounded border border-[#0ecb81]/30 font-bold flex items-center gap-1 select-none">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0ecb81] animate-pulse inline-block" />
            <span>{lang === 'ar' ? 'بينانس مباشر' : 'BINANCE LIVE'}</span>
          </span>
        </div>

        {/* Timeframes + Indicators + Interactive Chart Tools */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Timeframe Bar */}
          <div className="flex items-center bg-[#161a1e] p-0.5 rounded-md border border-[#2b3139] overflow-x-auto max-w-full" dir="ltr">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setInterval(tf)}
                className={`px-2 py-1 text-[11px] rounded font-mono font-bold transition cursor-pointer shrink-0 ${
                  interval === tf
                    ? 'bg-[#2b3139] text-[#f0b90b]'
                    : 'text-[#848e9c] hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Indicator Toggles */}
          <button
            type="button"
            onClick={() => setShowMa(!showMa)}
            className={`px-2 py-1 text-[10px] rounded border font-mono font-bold transition cursor-pointer ${
              showMa
                ? 'bg-[#f0b90b]/15 text-[#f0b90b] border-[#f0b90b]/40'
                : 'bg-[#161a1e] text-[#848e9c] border-[#2b3139] hover:text-white'
            }`}
            title="MA(7) & MA(25)"
          >
            MA
          </button>

          <button
            type="button"
            onClick={() => setShowEma(!showEma)}
            className={`px-2 py-1 text-[10px] rounded border font-mono font-bold transition cursor-pointer ${
              showEma
                ? 'bg-sky-500/15 text-sky-400 border-sky-500/40'
                : 'bg-[#161a1e] text-[#848e9c] border-[#2b3139] hover:text-white'
            }`}
            title="EMA(9)"
          >
            EMA
          </button>

          <button
            type="button"
            onClick={() => setShowSrLevels(!showSrLevels)}
            className={`px-2 py-1 text-[10px] rounded border font-bold transition flex items-center gap-1 cursor-pointer ${
              showSrLevels
                ? 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/40'
                : 'bg-[#161a1e] text-[#848e9c] border-[#2b3139] hover:text-white'
            }`}
            title={lang === 'ar' ? 'مستويات الدعم والمقاومة' : 'Support / Resistance'}
          >
            <Layers className="w-3 h-3" />
            <span>{lang === 'ar' ? 'دعم/مقاومة' : 'S/R'}</span>
          </button>

          {/* Horizontal Price Line Tool */}
          <button
            type="button"
            onClick={() => setDrawLineMode((v) => !v)}
            className={`px-2 py-1 text-[10px] rounded border font-bold transition flex items-center gap-1 cursor-pointer ${
              drawLineMode
                ? 'bg-[#f0b90b] text-slate-950 border-[#f0b90b]'
                : 'bg-[#161a1e] text-[#848e9c] border-[#2b3139] hover:text-white'
            }`}
            title={lang === 'ar' ? 'انقر على الشارت لوضع خط سعر أفقي' : 'Click chart to place horizontal price line'}
          >
            <Minus className="w-3 h-3" />
            <span>{drawLineMode ? (lang === 'ar' ? 'انقر على الشارت' : 'Click Chart') : (lang === 'ar' ? 'خط سعر' : 'Line')}</span>
          </button>

          {customLinePrices.length > 0 && (
            <button
              type="button"
              onClick={() => setCustomLinePrices([])}
              className="p-1 text-[10px] rounded border bg-[#161a1e] text-rose-400 border-[#2b3139] hover:border-rose-500/40 cursor-pointer"
              title={lang === 'ar' ? 'مسح الخطوط المرسومة' : 'Clear drawn lines'}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}

          {/* Zoom & Reset Controls */}
          <div className="flex items-center bg-[#161a1e] rounded border border-[#2b3139]">
            <button
              type="button"
              onClick={() => handleZoom(0.75)}
              className="p-1 text-[#848e9c] hover:text-white cursor-pointer"
              title={lang === 'ar' ? 'تكبير' : 'Zoom In'}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(1.33)}
              className="p-1 text-[#848e9c] hover:text-white border-x border-[#2b3139] cursor-pointer"
              title={lang === 'ar' ? 'تصغير' : 'Zoom Out'}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="p-1 text-[#848e9c] hover:text-[#f0b90b] cursor-pointer"
              title={lang === 'ar' ? 'العودة لآخر شمعة' : 'Reset / Live Edge'}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsHighContrast(!isHighContrast)}
            className={`p-1 rounded border transition cursor-pointer ${
              isHighContrast
                ? 'bg-amber-950/60 text-amber-400 border-amber-700'
                : 'bg-[#161a1e] text-[#848e9c] border-[#2b3139] hover:text-white'
            }`}
            title={lang === 'ar' ? 'تباين عالي' : 'High Contrast'}
          >
            <Contrast className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Binance-style Compact OHLCV HUD Strip */}
      {activePoint && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono px-1 pb-2 text-[#848e9c]"
          dir="ltr"
        >
          <span className="text-slate-300 font-semibold">{activePoint.label}</span>
          <span>
            O:<span className={`ml-1 font-bold ${isUp ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>{formatPriceValue(activePoint.open, precision)}</span>
          </span>
          <span>
            H:<span className={`ml-1 font-bold ${isUp ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>{formatPriceValue(activePoint.high, precision)}</span>
          </span>
          <span>
            L:<span className={`ml-1 font-bold ${isUp ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>{formatPriceValue(activePoint.low, precision)}</span>
          </span>
          <span>
            C:<span className={`ml-1 font-bold ${isUp ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>{formatPriceValue(activePoint.close, precision)}</span>
          </span>
          <span className={`font-bold ${candleChangePct >= 0 ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>
            {candleChangePct >= 0 ? '+' : ''}
            {candleChangePct.toFixed(2)}%
          </span>
          {activePoint.volume > 0 && (
            <span>
              Vol:<span className="ml-1 text-slate-300">{activePoint.volume.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
            </span>
          )}
          {showMa && (
            <span className="hidden sm:inline text-[10px] text-[#f0b90b]">
              MA(7) / <span className="text-[#eb40c8]">MA(25)</span>
            </span>
          )}
          {showEma && (
            <span className="hidden sm:inline text-[10px] text-sky-400">
              EMA(9)
            </span>
          )}
        </div>
      )}

      {/* Main TradingView Lightweight-Charts Canvas (always LTR so time flows left->right and price scale sits on right like Binance) */}
      <div
        className={`flex-1 w-full min-h-[340px] rounded-lg relative overflow-hidden border ${
          isHighContrast ? 'bg-black border-slate-700' : 'bg-[#0b0e11] border-[#1e2329]'
        } ${drawLineMode ? 'cursor-crosshair' : ''}`}
        dir="ltr"
      >
        <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />

        {isLoadingCandles && chartPoints.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e11]/80 text-[#848e9c] text-xs font-medium pointer-events-none">
            {lang === 'ar' ? 'جاري تحميل الشموع الحية من بينانس...' : 'Loading live Binance candles...'}
          </div>
        )}

        {drawLineMode && (
          <div className="absolute top-2 left-2 z-10 bg-[#f0b90b] text-slate-950 text-[10px] font-black px-2 py-1 rounded shadow pointer-events-none">
            {lang === 'ar' ? 'انقر في أي مكان على الشارت لوضع خط السعر' : 'Click anywhere on chart to place price line'}
          </div>
        )}
      </div>
    </div>
  );
}

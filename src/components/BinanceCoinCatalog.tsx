import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Plus, Check, TrendingUp, Flame, Layers, Search } from 'lucide-react';
import { MarketPair } from '../types';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';

export interface BinanceCatalogCoin {
  symbol: string;
  rawSymbol: string;
  baseAsset: string;
  quoteAsset: string;
  currentPrice: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  isFutures: boolean;
}

interface BinanceCoinCatalogProps {
  lang: 'ar' | 'en';
  searchQuery: string;
  existingPairs: MarketPair[];
  onAddCoin: (coin: BinanceCatalogCoin) => void;
}

type CatalogFilter = 'ALL' | 'VOLUME' | 'GAINERS' | 'FUTURES';

const formatCompactVolume = (vol: number): string => {
  if (!Number.isFinite(vol) || vol <= 0) return '$0';
  if (vol >= 1e9) return `$${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `$${(vol / 1e6).toFixed(1)}M`;
  if (vol >= 1e3) return `$${(vol / 1e3).toFixed(0)}K`;
  return `$${vol.toFixed(0)}`;
};

const formatLivePrice = (price: number): string => {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (price >= 1000) return price.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString(undefined, { maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toFixed(5);
  return price.toFixed(7).replace(/0+$/, '');
};

export default function BinanceCoinCatalog({
  lang,
  searchQuery,
  existingPairs,
  onAddCoin,
}: BinanceCoinCatalogProps) {
  const [coins, setCoins] = useState<BinanceCatalogCoin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CatalogFilter>('ALL');

  const fetchCatalog = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await nativeApiFetch(`/api/gateway/binance-coins${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data?.coins) ? data.coins : [];
      setCoins(list);
      if (list.length === 0) {
        setError(lang === 'ar' ? 'لا توجد عملات متاحة حالياً.' : 'No coins available right now.');
      }
    } catch {
      setError(
        lang === 'ar'
          ? 'تعذر جلب قائمة عملات بينانس المباشرة حالياً. أعد المحاولة.'
          : 'Failed to load live Binance coin catalog. Please retry.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCatalog(false);
  }, []);

  const existingSet = useMemo(
    () => new Set(existingPairs.map((p) => p.baseAsset.toUpperCase())),
    [existingPairs]
  );

  const filteredCoins = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace('/', '').replace('USDT', '');
    let list = coins;

    if (filter === 'FUTURES') {
      list = list.filter((c) => c.isFutures);
    }

    if (q) {
      list = list.filter(
        (c) =>
          c.baseAsset.includes(q) ||
          c.symbol.includes(q) ||
          c.rawSymbol.includes(q)
      );
    }

    const sorted = [...list];
    if (filter === 'GAINERS') {
      sorted.sort((a, b) => b.change24h - a.change24h);
    } else if (filter === 'VOLUME' || filter === 'ALL' || filter === 'FUTURES') {
      sorted.sort((a, b) => b.volume24h - a.volume24h);
    }

    return sorted.slice(0, q ? 120 : 80);
  }, [coins, filter, searchQuery]);

  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'ALL' as const, labelAr: `الكل (${coins.length})`, labelEn: `All (${coins.length})`, icon: Layers },
            { id: 'VOLUME' as const, labelAr: 'الأعلى حجماً', labelEn: 'Top Vol', icon: Flame },
            { id: 'GAINERS' as const, labelAr: 'الأكثر صعوداً', labelEn: 'Gainers', icon: TrendingUp },
            { id: 'FUTURES' as const, labelAr: 'عقود آجلة', labelEn: 'Futures', icon: Search },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition cursor-pointer ${
                  active
                    ? 'bg-indigo-600/25 border-indigo-500/60 text-indigo-300'
                    : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{lang === 'ar' ? tab.labelAr : tab.labelEn}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => fetchCatalog(true)}
          disabled={loading}
          className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
          title={lang === 'ar' ? 'تحديث أسعار بينانس' : 'Refresh Binance catalog'}
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'ar' ? 'تحديث' : 'Refresh'}</span>
        </button>
      </div>

      {loading && coins.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-400 flex flex-col items-center gap-2 bg-slate-950/40 rounded-xl border border-slate-800/60">
          <RefreshCw className="w-5 h-5 text-indigo-400 animate-spin" />
          <span>{lang === 'ar' ? 'جاري تحميل جميع عملات بينانس المباشرة...' : 'Loading live Binance USDT pairs...'}</span>
        </div>
      ) : error && coins.length === 0 ? (
        <div className="py-6 px-3 text-center text-xs text-rose-400 bg-rose-950/20 rounded-xl border border-rose-900/40 space-y-2">
          <div>{error}</div>
          <button
            type="button"
            onClick={() => fetchCatalog(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[11px] font-bold cursor-pointer"
          >
            {lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      ) : filteredCoins.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800/60">
          {lang === 'ar' ? 'لا توجد عملة مطابقة لبحثك في بينانس.' : 'No matching Binance pair found.'}
        </div>
      ) : (
        <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
          {filteredCoins.map((coin) => {
            const added = existingSet.has(coin.baseAsset.toUpperCase());
            const isUp = coin.change24h >= 0;
            return (
              <div
                key={coin.rawSymbol}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-indigo-500/40 transition"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-black text-xs text-white">
                      {coin.baseAsset}
                      <span className="text-slate-500 font-normal">/USDT</span>
                    </span>
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      Spot
                    </span>
                    {coin.isFutures && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/25">
                        {lang === 'ar' ? 'آجلة' : 'Futures'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono mt-0.5">
                    <span className="text-slate-200 font-bold">${formatLivePrice(coin.currentPrice)}</span>
                    <span className={isUp ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                      {isUp ? '+' : ''}
                      {coin.change24h.toFixed(2)}%
                    </span>
                    <span className="text-slate-500">
                      {lang === 'ar' ? 'حجم:' : 'Vol:'} {formatCompactVolume(coin.volume24h)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={added}
                  onClick={() => onAddCoin(coin)}
                  className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                    added
                      ? 'bg-emerald-950/40 text-emerald-400 border border-emerald-900/40 cursor-default'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white active:scale-95'
                  }`}
                >
                  {added ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>{lang === 'ar' ? 'مضافة' : 'Added'}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3 h-3" />
                      <span>{lang === 'ar' ? 'إضافة' : 'Add'}</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

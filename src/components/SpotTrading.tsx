import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Bot, Hand } from 'lucide-react';
import ManualTrading from './ManualTrading';
import SpotAutoTrader, { SpotAutoActionRef, SpotAutoPosition } from './SpotAutoTrader';
import { ApiConnection, MarketPair, TradeOrder, UserPortfolio } from '../types';
import type { TradingHorizon } from '../engine';

interface SpotTradingProps {
  lang: 'ar' | 'en';
  activePair: string;
  pairs: MarketPair[];

  // Manual Trading Props
  onSubmitOrder: (order: Omit<TradeOrder, 'id' | 'timestamp' | 'status'>) => Promise<boolean> | boolean | void;
  orders: TradeOrder[];
  portfolio: UserPortfolio;
  isLiveTrading?: boolean;
  onResetDemoBalance?: () => void;
  apiConnection?: ApiConnection;
  onTriggerToast?: (toast: any) => void;
  onSelectPair?: (symbol: string, fallbackPrice?: number) => void;
  tradingHorizon?: TradingHorizon;
  spotTradingHorizon?: TradingHorizon;
  onChangeSpotHorizon?: (horizon: TradingHorizon) => void;
  reboundTimeframe?: string;
}

const SPOT_VIEW_KEY = 'almoharif_spot_subtab';

export default function SpotTrading(props: SpotTradingProps) {
  const activePairObj = props.pairs.find(p => p.symbol === props.activePair) || props.pairs[0];
  const [subTab, setSubTab] = useState<'auto' | 'manual'>(() => {
    try {
      const saved = localStorage.getItem(SPOT_VIEW_KEY);
      if (saved === 'auto' || saved === 'manual') return saved;
    } catch {
      // ignore
    }
    return 'auto';
  });
  const [autoActive, setAutoActive] = useState(false);
  const [autoPosCount, setAutoPosCount] = useState(0);
  const [managedPositions, setManagedPositions] = useState<SpotAutoPosition[]>([]);
  const spotAutoActionRef = useRef<SpotAutoActionRef | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SPOT_VIEW_KEY, subTab);
    } catch {
      // ignore
    }
  }, [subTab]);

  const handleAutoActiveChange = useCallback((active: boolean) => {
    setAutoActive(active);
  }, []);

  const handleAutoPosCountChange = useCallback((count: number) => {
    setAutoPosCount(count);
  }, []);

  const handlePositionsSync = useCallback((list: SpotAutoPosition[]) => {
    setManagedPositions(list);
  }, []);

  const handleSellManagedPosition = useCallback(async (id: string) => {
    await spotAutoActionRef.current?.sellPositionById(id);
  }, []);

  const handleAdoptManualHolding = useCallback((holding: {
    symbol: string;
    baseAsset: string;
    qty: number;
    entryPrice: number;
    openedAt?: number | null;
  }) => {
    spotAutoActionRef.current?.adoptHolding(holding);
  }, []);

  return (
    <div className="space-y-4">
      {/* Mode Switcher: Spot Auto-Trading vs Manual Spot Trading */}
      <div
        className="flex flex-wrap items-center gap-2 bg-slate-900 border border-slate-800 p-1.5 rounded-xl w-fit"
        dir={props.lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <button
          type="button"
          onClick={() => setSubTab('auto')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
            subTab === 'auto'
              ? 'bg-gradient-to-r from-emerald-600 to-indigo-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Bot className={`w-4 h-4 ${autoActive ? 'animate-pulse text-emerald-300' : ''}`} />
          <span>{props.lang === 'ar' ? 'تداول تلقائي ذكي ⚡' : 'Auto Trading Bot ⚡'}</span>
          {autoActive && (
            <span className="w-2 h-2 rounded-full bg-emerald-300 animate-ping" />
          )}
          {autoPosCount > 0 && (
            <span className="text-[10px] font-mono bg-slate-950/60 text-emerald-300 border border-emerald-500/40 px-1.5 py-0.2 rounded-full">
              {autoPosCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('manual')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
            subTab === 'manual'
              ? 'bg-slate-800 text-white border border-slate-700 shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Hand className="w-4 h-4" />
          <span>{props.lang === 'ar' ? 'تداول يدوي 🎯' : 'Manual Spot 🎯'}</span>
          {autoPosCount > 0 && (
            <span className="text-[10px] font-mono bg-slate-950/60 text-emerald-300 border border-emerald-500/40 px-1.5 py-0.2 rounded-full">
              {autoPosCount}
            </span>
          )}
        </button>
      </div>

      {/* Keep SpotAutoTrader mounted even when hidden so auto-buy & smart peak auto-sell stay live across tabs */}
      <div className={subTab === 'auto' ? 'block' : 'hidden'}>
        <SpotAutoTrader
          lang={props.lang}
          activePair={activePairObj}
          pairs={props.pairs}
          portfolio={props.portfolio}
          onSubmitOrder={props.onSubmitOrder}
          isLiveTrading={Boolean(props.isLiveTrading)}
          apiConnection={props.apiConnection}
          onTriggerToast={props.onTriggerToast}
          onSelectPair={props.onSelectPair}
          onActiveChange={handleAutoActiveChange}
          onPositionsCountChange={handleAutoPosCountChange}
          onPositionsSync={handlePositionsSync}
          orders={props.orders}
          tradingHorizon={props.spotTradingHorizon || props.tradingHorizon}
          spotTradingHorizon={props.spotTradingHorizon || props.tradingHorizon}
          onChangeSpotHorizon={props.onChangeSpotHorizon}
          reboundTimeframe={props.reboundTimeframe}
          actionRef={spotAutoActionRef}
        />
      </div>

      <div className={subTab === 'manual' ? 'block' : 'hidden'}>
        <ManualTrading
          lang={props.lang}
          activePair={activePairObj}
          pairs={props.pairs}
          onSubmitOrder={props.onSubmitOrder}
          orders={props.orders}
          portfolio={props.portfolio}
          isLiveTrading={props.isLiveTrading}
          onResetDemoBalance={props.onResetDemoBalance}
          managedSpotPositions={managedPositions}
          onSellManagedSpotPosition={handleSellManagedPosition}
          onAdoptManualSpotHolding={handleAdoptManualHolding}
        />
      </div>
    </div>
  );
}


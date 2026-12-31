import { useState, useEffect } from 'react';
import { nativeApiFetch } from './utils/nativeExchangeGateway';

export interface LiveCoin {
  symbol: string;
  price: string;
  change: number;
  high: number;
  low: number;
}

export function useLiveBinance(pairs: { symbol: string; [key: string]: any }[] = []) {
  const [liveCoins, setLiveCoins] = useState<LiveCoin[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const serializedSymbols = JSON.stringify(pairs.map(p => p.symbol));

  useEffect(() => {
    let isMounted = true;
    const rawSymbols: string[] = JSON.parse(serializedSymbols);
    const defaultSymbols = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT', 'ADA/USDT'];
    const baseList = rawSymbols.length > 0 ? rawSymbols : defaultSymbols;
    const seenTrackKeys = new Set<string>();
    const coinsToTrack: string[] = [];
    for (const sym of baseList) {
      const key = String(sym).toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (key && !seenTrackKeys.has(key)) {
        seenTrackKeys.add(key);
        coinsToTrack.push(sym);
      }
    }
    const formattedQuery = coinsToTrack.map(s => `"${s.replace('/', '')}"`).join(',');
    const symbolsJson = `[${formattedQuery}]`;

    const fetchPrices = async () => {
      try {
        const response = await nativeApiFetch(`/api/gateway/prices?symbols=${encodeURIComponent(symbolsJson)}`);
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        const dataArr = Array.isArray(data) ? data : [data];
        if (isMounted) {
          const seenRespKeys = new Set<string>();
          const formatted: LiveCoin[] = [];
          for (const item of dataArr) {
            if (!item?.symbol) continue;
            const respKey = String(item.symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (!respKey || seenRespKeys.has(respKey)) continue;
            seenRespKeys.add(respKey);
            formatted.push({
              symbol: item.symbol,
              price: Number(item.currentPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 4 }),
              change: Number(item.change24h || 0),
              high: Number(item.high24h || 0),
              low: Number(item.low24h || 0),
            });
          }
          setLiveCoins(formatted);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (err.name !== 'AbortError' && err.message !== 'Failed to fetch') {
          console.warn('Failed to fetch live prices in useLiveBinance hook. Error:', err.message);
        }
        setIsLoading(false);
      }
    };

    fetchPrices();

    let ws: WebSocket | null = null;
    let reconnectTimeout: NodeJS.Timeout | null = null;
    let lastWsTickAt = 0;

    const connectWS = () => {
      if (!isMounted) return;
      try {
        const streamNames = coinsToTrack
          .map((sym) => sym.replace('/', '').toLowerCase() + '@ticker')
          .join('/');

        ws = new WebSocket(`wss://stream.binance.us:9443/stream?streams=${streamNames}`);

        ws.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const parsedEvent = JSON.parse(event.data);
            const rawData = parsedEvent.data || parsedEvent;
            
            if (rawData && rawData.s) {
              lastWsTickAt = Date.now();
              const wsSymbol = rawData.s; // 'BTCUSDT'
              
              // Use a ref to store the latest data to avoid rapid state updates
              if (!(window as any).tickerDataRef) (window as any).tickerDataRef = {};
              (window as any).tickerDataRef[wsSymbol] = {
                price: parseFloat(rawData.c),
                change: parseFloat(rawData.P),
                high: parseFloat(rawData.h),
                low: parseFloat(rawData.l)
              };

              // Throttled state update
              if (!(window as any).tickerUpdateTimeout) {
                (window as any).tickerUpdateTimeout = setTimeout(() => {
                  setLiveCoins((prevCoins) => {
                    const latestData = (window as any).tickerDataRef;
                    if (!latestData) return prevCoins;
                    
                    return prevCoins.map((coin) => {
                      const wsSymbolForCoin = coin.symbol.replace('/', '');
                      const data = latestData[wsSymbolForCoin];
                      if (data) {
                        return {
                          ...coin,
                          price: data.price.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 4 }),
                          change: data.change,
                          high: data.high,
                          low: data.low
                        };
                      }
                      return coin;
                    });
                  });
                  (window as any).tickerUpdateTimeout = null;
                }, 500); // Throttled to 500ms
              }
              setIsLoading(false);
            }
          } catch (e) {
            // safe swallow
          }
        };

        ws.onclose = () => {
          if (isMounted) {
            reconnectTimeout = setTimeout(connectWS, 4050);
          }
        };

        ws.onerror = () => {
          if (ws) ws.close();
        };
      } catch (error) {
        console.error('WebSocket connection error in hook:', error);
      }
    };

    connectWS();

    // REST fallback runs only when WebSocket hasn't delivered ticks in the last 20s
    const interval = setInterval(() => {
      if (Date.now() - lastWsTickAt > 20000) {
        fetchPrices();
      }
    }, 15000);

    return () => {
      isMounted = false;
      if (ws) ws.close();
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      clearInterval(interval);
    };
  }, [serializedSymbols]);

  return { liveCoins, isLoading };
}

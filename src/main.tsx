import { installNativeFetchBridge } from './utils/nativeExchangeGateway';
installNativeFetchBridge();

import React, { Component, ReactNode, StrictMode } from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';

interface State {
  hasError: boolean;
  error: Error | null;
}

class TopErrorBoundary extends Component<{ children: ReactNode }, State> {
  public state: State = { hasError: false, error: null };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: any) {
    console.error('App top-level crash caught:', error, errorInfo);
    const msg = String(error?.message || '').toLowerCase();
    if (
      msg.includes('failed to fetch dynamically imported module') ||
      msg.includes('importing a module script failed') ||
      msg.includes('loading chunk')
    ) {
      try {
        const lastReload = Number(sessionStorage.getItem('almoharif_chunk_reload_ts') || '0');
        if (Date.now() - lastReload > 12000) {
          sessionStorage.setItem('almoharif_chunk_reload_ts', String(Date.now()));
          window.location.reload();
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  private handleClearAndReload = () => {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // ignore
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6" dir="rtl">
          <div className="max-w-md w-full bg-slate-900 border border-rose-900/50 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-950/50 rounded-xl border border-rose-900/50">
                <AlertTriangle className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h2 className="text-sm font-bold">عذراً، واجه التطبيق مشكلة مؤقتة في التحميل</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">تم رصد خطأ في العرض أو الذاكرة المؤقتة.</p>
              </div>
            </div>
            <div className="text-[11px] font-mono text-slate-400 bg-slate-950 p-3 rounded-xl border border-slate-800 max-h-32 overflow-y-auto">
              {this.state.error?.message || 'Unknown render error'}
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => window.location.reload()}
                className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-indigo-900/20"
              >
                <RefreshCw className="w-4 h-4" />
                <span>إعادة المحاولة</span>
              </button>
              <button
                onClick={this.handleClearAndReload}
                className="py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-rose-300 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border border-rose-900/30"
                title="مسح الذاكرة المؤقتة وإعادة التحميل النظيف"
              >
                <Trash2 className="w-4 h-4" />
                <span>تنظيف وإعادة تشغيل</span>
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TopErrorBoundary>
      <App />
    </TopErrorBoundary>
  </StrictMode>,
);

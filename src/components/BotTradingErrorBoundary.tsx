import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  lang?: 'ar' | 'en';
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class BotTradingErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('BotTradingErrorBoundary caught an error:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      const isAr = this.props.lang !== 'en';
      return (
        <div className="p-4 rounded-xl bg-slate-950 border border-rose-900/50 text-right space-y-3" dir={isAr ? 'rtl' : 'ltr'}>
          <div className="flex items-center gap-2 text-rose-400 font-bold text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 animate-pulse" />
            <span>{this.props.fallbackTitle || (isAr ? 'حدث خطأ غير متوقع أثناء عرض بيانات العملات' : 'An unexpected error occurred while rendering coin data')}</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed font-mono bg-slate-900/80 p-2 rounded border border-slate-800">
            {this.state.error?.stack || this.state.error?.message || (isAr ? 'خطأ في معالجة القائمة' : 'Error processing coin list')}
          </p>
          <button
            onClick={this.handleReset}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold rounded-lg transition flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isAr ? 'إعادة المحاولة والمتابعة' : 'Reset & Retry'}</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default BotTradingErrorBoundary;

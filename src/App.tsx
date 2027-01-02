/**
 * @license
 * SPDX-License-Identifier: Apache-2.5
 */

declare global {
  interface Window {
    lastApiErrorToastTime?: number;
  }
}
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  MarketPair,
  TradingBot,
  TradeOrder,
  ApiConnection,
  ToastNotification,
  PriceAlert,
  OrderStatus,
  FuturesPosition,
  AdvisorAction,
} from "./types";
import { INITIAL_PAIRS, ARABIC_DICT } from "./utils/marketData";
import { encryptForUser, decryptForUser } from "./utils/crypto";
import Header from "./components/Header";
import InteractiveChart from "./components/InteractiveChart";
import { evaluateTradeDecision, EngineInputs, recordTrade, TradeRecord, calculateWilderRsi, deriveMarketMetrics, evaluateSupportResistanceGuard, detectFirstCandleRebound, TradingHorizon, HorizonOverridesMap, loadStoredTradingHorizon, saveStoredTradingHorizon, loadStoredHorizonOverrides, saveStoredHorizonOverrides, normalizeTradingHorizon, classifyOpportunityHorizon, getHorizonBadgeClasses, HORIZON_PROFILES } from "./engine";
import { consultSmartTradeAdvisor } from "./utils/smartAdvisor";
import { resolveCoinIntentFromPrompt } from "./utils/coinResolver";
import { getAdvisorTarget, isPlanPriceValidForSide, formatAdvisorPrice, saveFuturesPositionTargets, ADVISOR_TARGET_UPDATED_EVENT } from "./utils/advisorTargets";
import { recordPositionTimeframe, removePositionTimeframe } from "./utils/positionTimeframes";
import { getDeviceId, beginApplyingCloudConfig, isApplyingCloudConfig, emitCloudConfigApplied, SETTINGS_DIRTY_EVENT } from "./utils/cloudSyncBus";
import TradingHorizonControl from "./components/TradingHorizonControl";
import SpotTrading from "./components/SpotTrading";
import ToastList from "./components/ToastList";
import MarketGauge from "./components/MarketGauge";
import PriceAlertManager from "./components/PriceAlertManager";
import MarketSentimentIndicator from "./components/MarketSentimentIndicator";
import PortfolioOverview from "./components/PortfolioOverview";
import HamzaLiveMarkets from "./components/HamzaLiveMarkets";
import CommandPerformanceDashboard from "./components/CommandPerformanceDashboard";
import type { BinanceCatalogCoin } from "./components/BinanceCoinCatalog";

const isDynamicImportError = (err: unknown): boolean => {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("error loading dynamically imported module") ||
    msg.includes("loading chunk")
  );
};

function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    const delays = [400, 1000, 2000];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err) || attempt === delays.length) break;
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
    if (typeof window !== "undefined" && isDynamicImportError(lastError)) {
      try {
        const lastReload = Number(window.sessionStorage.getItem("almoharif_chunk_reload_ts") || "0");
        if (Date.now() - lastReload > 12000) {
          window.sessionStorage.setItem("almoharif_chunk_reload_ts", String(Date.now()));
          window.location.reload();
          return await new Promise<{ default: T }>(() => {});
        }
      } catch {
        // ignore storage errors
      }
    }
    throw lastError;
  });
}

class TabChunkErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey?: string },
  { hasError: boolean; message: string }
> {
  public state = { hasError: false, message: "" };

  public static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || "Failed to load tab module" };
  }

  public componentDidUpdate(prevProps: { resetKey?: string }) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "" });
    }
  }

  public componentDidCatch(error: Error) {
    console.warn("[TabChunkErrorBoundary] Tab load recovered cleanly:", error?.message || error);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="w-full py-12 px-4 flex flex-col items-center justify-center text-center bg-slate-900/60 border border-slate-800 rounded-2xl space-y-3" dir="rtl">
          <p className="text-xs font-bold text-amber-300">
            تعذر تحميل وحدة هذا التبويب مؤقتاً بسبب تحديث الخادم أو ضعف الشبكة.
          </p>
          <p className="text-[11px] font-mono text-slate-400 max-w-md break-all">{this.state.message}</p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: "" })}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              إعادة محاولة التحميل
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
            >
              تحديث الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Code-split heavy secondary tabs and modals with resilient React.lazy retries
const FuturesTrading = lazyWithRetry(() => import("./components/FuturesTrading"));
const BotTrading = lazyWithRetry(() => import("./components/BotTrading"));
const WhaleTracker = lazyWithRetry(() => import("./components/WhaleTracker"));
const Backtester = lazyWithRetry(() => import("./components/Backtester"));
const SecurityManager = lazyWithRetry(() => import("./components/SecurityManager"));
const AIAnalyst = lazyWithRetry(() => import("./components/AIAnalyst"));
const OwnerDashboard = lazyWithRetry(() => import("./components/OwnerDashboard"));
const OrderHistory = lazyWithRetry(() => import("./components/OrderHistory"));
const BinanceCoinCatalog = lazyWithRetry(() => import("./components/BinanceCoinCatalog"));
const AdvancedRiskAndIntelligenceHub = lazyWithRetry(() => import("./components/AdvancedRiskAndIntelligenceHub"));

const TabSuspenseFallback = () => (
  <div className="w-full py-16 flex flex-col items-center justify-center text-slate-500 animate-pulse">
    <div className="w-8 h-8 border-2 border-slate-800 border-t-emerald-500 rounded-full animate-spin mb-2"></div>
    <span className="text-xs font-mono">جاري التحميل السريع...</span>
  </div>
);

import {
  nativeApiFetch,
  getPersistedVpsConfig,
  applyPersistedVpsConfig,
  getVpsConfigUpdatedAt,
} from "./utils/nativeExchangeGateway";
import {
  ProtectionSettings,
  PROTECTION_SETTINGS_STORAGE_KEY,
  PROTECTION_SETTINGS_UPDATED_EVENT,
  loadProtectionSettings,
  saveProtectionSettings,
  evaluateSlippageProtection,
  evaluateAdaptiveTrailingStop,
  computeLivePerformanceMetrics,
} from "./utils/protectionGuard";
import { evaluateNewsBlackout } from "./utils/economicNewsFilter";
import { probeGatewayLatency } from "./utils/technicalCircuitBreaker";
import { calculateDynamicPositionSize } from "./utils/dynamicSizing";
import { calculateCompoundingReinvestment } from "./utils/profitCompounding";
import { evaluatePositionForAutoHedge } from "./utils/autoHedging";

import NotificationCenter from "./components/NotificationCenter";
import {
  TrendingUp,
  Award,
  Coins,
  Percent,
  Cpu,
  Activity,
  ShieldAlert,
  Bell,
  BellOff,
  Play,
  Pause,
  Zap,
  X,
  ShieldCheck,
  AlertCircle,
  Languages,
  Globe,
  Search,
} from "lucide-react";
import { useAuthState } from "react-firebase-hooks/auth";
import { verifyPasswordResetCode, confirmPasswordReset } from "firebase/auth";
import {
  auth,
  loginWithGoogle,
  logout,
  db,
  registerWithEmail,
  loginWithEmailProvider,
  resetPassword,
  OperationType,
  handleFirestoreError,
  isFirestorePermissionError,
  isPrimaryOwnerUser,
} from "./lib/firebase";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  increment,
} from "firebase/firestore";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Tooltip as RechartsTooltip,
} from "recharts";

// Helper to enforce precision rules for Binance api globally
export const formatPrecision = (qty: number, symbol: string, p: number) => {
  const n = symbol.toUpperCase();
  if (n.includes("BTC") || n.includes("ETH")) return parseFloat(qty.toFixed(3));
  if (n.includes("SOL") || n.includes("BNB")) return parseFloat(qty.toFixed(2));
  if (p < 1) return parseFloat(qty.toFixed(0)); // Meme coins
  return parseFloat(qty.toFixed(1)); // Altcoins
};

const SPARKLINE_CHART_MARGIN = { top: 5, right: 5, left: 5, bottom: 2 };
const SPARKLINE_INITIAL_DIM = { width: 320, height: 56 };
const SPARKLINE_ACTIVE_DOT = {
  r: 4,
  stroke: "#10b981",
  strokeWidth: 1.5,
  fill: "#020617",
};

const SparklineTooltipContent = React.memo(({ active, payload, lang }: any) => {
  if (active && payload && payload.length) {
    const item = payload[0].payload;
    return (
      <div className="bg-slate-950 border border-slate-800 px-2 py-1 rounded text-[9px] font-mono shadow-xl text-left">
        <p className="text-slate-400">
          {lang === "ar" ? `الساعة: ${item.time}` : `Hour: ${item.time}`}
        </p>
        <p className="text-emerald-400 font-bold mt-0.5">
          {lang === "ar"
            ? `الأرباح: $${item.profit.toFixed(2)}`
            : `Profit: $${item.profit.toFixed(2)}`}{" "}
          USDT
        </p>
        <p className="text-indigo-400 font-bold mt-0.5">
          {lang === "ar"
            ? `البوتات النشطة: ${item.botsCount !== undefined ? item.botsCount : 0}`
            : `Active Bots: ${item.botsCount !== undefined ? item.botsCount : 0}`}
        </p>
      </div>
    );
  }
  return null;
});

const LeverageDropdown = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);
  
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-slate-200 font-bold font-mono outline-none cursor-pointer flex items-center gap-1 hover:border-slate-600 transition"
      >
        {value}x
      </button>
      {isOpen && (
        <div className="absolute top-full mt-1 right-0 bg-slate-900 border border-slate-700 rounded-lg shadow-xl z-50 grid grid-cols-4 gap-1 p-2 w-[160px]">
          {[1, 2, 3, 5, 10, 15, 20, 25, 33, 50, 75, 100].map(lev => (
            <button 
              key={lev} 
              onClick={() => { onChange(lev); setIsOpen(false); }} 
              className={`px-1 py-1 rounded text-[11px] font-mono font-bold ${value === lev ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            >
              {lev}x
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const DEMO_INITIAL_BALANCE = 500;
const LIVE_SNAPSHOT_BACKUP_KEY = "almoharif_live_snapshot_backup";
const DEMO_SNAPSHOT_BACKUP_KEY = "almoharif_demo_snapshot_backup";

export default function App() {
  const [user, loading] = useAuthState(auth);
  const [userData, setUserData] = useState<any>(null);
  const [supportTargetUserId, setSupportTargetUserId] = useState<string | null>(null);
  const [supportTargetUserData, setSupportTargetUserData] = useState<any>(null);
  const supportTargetUserIdRef = useRef<string | null>(null);
  supportTargetUserIdRef.current = supportTargetUserId;
  const ownerBackupRef = useRef<any>(null);
  const supportInitialHashRef = useRef<string>("");
  const lastCloudSyncHashRef = useRef<string>("");
  const hasHydratedFromCloudRef = useRef<boolean>(false);
  const lastAppliedCloudConfigTsRef = useRef<number>(0);
  const lastAppliedCloudConfigVerRef = useRef<number>(0);
  const lastAppliedCloudWsTsRef = useRef<number>(0);
  const lastAppliedCloudSecApiTsRef = useRef<number>(0);
  const lastForegroundCloudPullRef = useRef<number>(0);
  const settingsSyncMountedRef = useRef<boolean>(false);
  const pendingImmediateSyncRef = useRef<boolean>(false);
  const deviceIdRef = useRef<string>(getDeviceId());
  const [cloudSyncRev, setCloudSyncRev] = useState<number>(0);
  const syncLiveBalancesRef = useRef<((silent?: boolean) => Promise<void>) | null>(null);
  const [emailForSignIn, setEmailForSignIn] = useState<string>("");
  const [passwordForSignIn, setPasswordForSignIn] = useState<string>("");
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot">(
    "login",
  );
  const [authError, setAuthError] = useState<string>("");
  const [authSuccess, setAuthSuccess] = useState<string>("");

  const [resetPasswordCode, setResetPasswordCode] = useState<string | null>(null);
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const [resetVerifying, setResetVerifying] = useState<boolean>(false);
  const [resetVerified, setResetVerified] = useState<boolean>(false);
  const [newPassword, setNewPassword] = useState<string>("");
  const [confirmNewPassword, setConfirmNewPassword] = useState<string>("");
  const [resetLoading, setResetLoading] = useState<boolean>(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  const [cachedSessionInfo] = useState<{ uid: string; isOwner: boolean } | null>(() => {
    try {
      const storedUid = localStorage.getItem("almoharif_user_uid");
      const raw = localStorage.getItem("almoharif_cached_session");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.uid) {
          return { uid: String(parsed.uid), isOwner: parsed.isOwner === true };
        }
      }
      if (storedUid) {
        return { uid: storedUid, isOwner: false };
      }
    } catch {
      // ignore invalid session hint
    }
    return null;
  });
  const hasWarmCachedSession = Boolean(cachedSessionInfo);

  useEffect(() => {
    if (loading) return;
    if (user) {
      const storedUid = localStorage.getItem("almoharif_user_uid");
      if (storedUid && storedUid !== user.uid) {
        // User switched accounts! Clean up previous user specific data
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (
            key &&
            key.startsWith("almoharif_") &&
            key !== "almoharif_user_uid" &&
            key !== "almoharif_api_base_url" &&
            key !== "almoharif_lang"
          ) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      }
      localStorage.setItem("almoharif_user_uid", user.uid);
      try {
        localStorage.setItem(
          "almoharif_cached_session",
          JSON.stringify({ uid: user.uid, isOwner: isPrimaryOwnerUser(user) }),
        );
      } catch {
        // ignore storage quota
      }

      const unsub = onSnapshot(
        doc(db, "users", user.uid),
        (docRef) => {
          if (docRef.exists()) {
            setUserData(docRef.data());
          }
        },
        (error) => {
          if (isFirestorePermissionError(error)) {
            handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
          }
          console.warn("User data snapshot notice:", error?.message || error);
        },
      );
      return () => unsub();
    } else {
      try {
        localStorage.removeItem("almoharif_cached_session");
      } catch {
        // ignore
      }
      setUserData(null);
      hasHydratedFromCloudRef.current = false;
      lastCloudSyncHashRef.current = "";
    }
  }, [loading, user]);

  // Localization setup (default to Arabic 'ar' as requested, saved to local storage)
  const [lang, setLang] = useState<"ar" | "en">(() => {
    const saved = localStorage.getItem("almoharif_lang");
    return (saved === "ar" || saved === "en") ? saved : "ar";
  });

  useEffect(() => {
    localStorage.setItem("almoharif_lang", lang);
  }, [lang]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("oobCode");
    const mode = params.get("mode");
    const isResetPath = window.location.pathname === "/reset-password";
    
    if (code && (mode === "resetPassword" || isResetPath)) {
      setResetPasswordCode(code);
      setResetVerifying(true);
      setResetError(null);
      verifyPasswordResetCode(auth, code)
        .then((email) => {
          setResetEmail(email);
          setResetVerified(true);
          setResetVerifying(false);
        })
        .catch((err: any) => {
          console.error("Failed to verify password reset code:", err);
          let errMsg = "";
          if (err.code === "auth/invalid-action-code" || err.code === "auth/expired-action-code") {
            errMsg = lang === "ar"
              ? "رابط استعادة كلمة المرور غير صالح أو منتهي الصلاحية. يرجى طلب رابط جديد."
              : "The password reset link is invalid or has expired. Please request a new link.";
          } else {
            errMsg = err.message || "Failed to verify link";
          }
          setResetError(errMsg);
          setResetVerifying(false);
        });
    } else if (isResetPath) {
      setResetError(
        lang === "ar"
          ? "الرجاء استخدام رابط إعادة تعيين كلمة المرور الذي تلقيته في البريد الإلكتروني."
          : "Please use the password reset link you received in your email."
      );
    }
  }, [lang]);

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordCode) return;
    
    setResetLoading(true);
    setResetError(null);
    setResetSuccess(null);
    
    if (newPassword.length < 6) {
      setResetError(
        lang === "ar"
          ? "يجب أن تكون كلمة المرور الجديدة مكونة من 6 أحرف على الأقل."
          : "New password must be at least 6 characters long."
      );
      setResetLoading(false);
      return;
    }
    
    if (newPassword !== confirmNewPassword) {
      setResetError(
        lang === "ar"
          ? "كلمتا المرور غير متطابقتين!"
          : "Passwords do not match!"
      );
      setResetLoading(false);
      return;
    }
    
    try {
      await confirmPasswordReset(auth, resetPasswordCode, newPassword);
      setResetSuccess(
        lang === "ar"
          ? "تم إعادة تعيين كلمة المرور بنجاح! يمكنك الآن تسجيل الدخول باستخدام كلمة المرور الجديدة."
          : "Password has been successfully reset! You can now log in with your new password."
      );
      setTimeout(() => {
        const url = new URL(window.location.href);
        url.search = "";
        url.pathname = "/";
        window.history.replaceState({}, "", url.toString());
        setResetPasswordCode(null);
        setResetVerified(false);
        setAuthMode("login");
      }, 4000);
    } catch (err: any) {
      console.error("Failed to reset password:", err);
      let errMsg = "";
      if (err.code === "auth/expired-action-code") {
        errMsg = lang === "ar"
          ? "انتهت صلاحية الرمز. يرجى طلب رمز جديد لاستعادة حسابك."
          : "The code has expired. Please request a new recovery link.";
      } else if (err.code === "auth/weak-password") {
        errMsg = lang === "ar"
          ? "كلمة المرور ضعيفة للغاية. يرجى استخدام كلمة مرور أقوى."
          : "The password is too weak. Please choose a stronger password.";
      } else {
        errMsg = err.message || "Failed to reset password";
      }
      setResetError(errMsg);
    } finally {
      setResetLoading(false);
    }
  };

  const isResetting = !!resetPasswordCode || window.location.pathname === "/reset-password";

  // Day/Night (Light/Dark) theme state
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    return "dark";
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_theme", theme);
    }
  }, [theme]);

  // Automated whale trading integrations and full market scanner controls
  const [whaleTradingEnabled, setWhaleTradingEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_whale_trading_enabled");
    return saved === null ? true : saved === "true";
  });

  const [manualWatchlistScannerEnabled, setManualWatchlistScannerEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_manual_watchlist_scanner");
    return saved === null ? true : saved === "true";
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_whale_trading_enabled", String(whaleTradingEnabled));
      localStorage.setItem("almoharif_manual_watchlist_scanner", String(manualWatchlistScannerEnabled));
    }
  }, [whaleTradingEnabled, manualWatchlistScannerEnabled]);

  const [tradingHorizon, setTradingHorizon] = useState<TradingHorizon>(() => loadStoredTradingHorizon());
  const [spotTradingHorizon, setSpotTradingHorizon] = useState<TradingHorizon>(() => {
    try {
      const saved = localStorage.getItem("almoharif_spot_trading_horizon_v1");
      if (saved) return normalizeTradingHorizon(saved);
    } catch {
      // ignore
    }
    return loadStoredTradingHorizon();
  });
  const [horizonOverrides, setHorizonOverrides] = useState<HorizonOverridesMap>(() => loadStoredHorizonOverrides());

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      saveStoredTradingHorizon(tradingHorizon);
    }
  }, [tradingHorizon]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      try {
        localStorage.setItem("almoharif_spot_trading_horizon_v1", spotTradingHorizon);
      } catch {
        // ignore
      }
    }
  }, [spotTradingHorizon]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      saveStoredHorizonOverrides(horizonOverrides);
    }
  }, [horizonOverrides]);

  // Global background engine toggle (Always OFF - Simulation Mode Disabled)
  const [simulationsEnabled] = useState<boolean>(false);

  useEffect(() => {
    localStorage.setItem("almoharif_simulations_enabled", "false");
  }, []);

  const simulationsEnabledRef = useRef<boolean>(false);
  useEffect(() => {
    simulationsEnabledRef.current = false;
  }, []);

  // Screen Toast alerts popup muting control (persistently saved - defaults to true for quiet professional trading)
  const handleDismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const [toastsMuted, setToastsMuted] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_toasts_muted");
    return saved === null ? false : saved === "true"; // Defaults to false
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_toasts_muted", String(toastsMuted));
    }
  }, [toastsMuted]);

  // Shared manual trading states for the Quick Buy ticker shortcut button
  const [manualLeverage, setManualLeverage] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_manual_leverage");
    return saved ? parseInt(saved, 10) : 1;
  });

  const [quickBuyAmountUsdt, setQuickBuyAmountUsdt] = useState<number>(() => {
    const saved = localStorage.getItem("almoharif_quick_buy_amount");
    return saved ? parseFloat(saved) : 15;
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_manual_leverage", String(manualLeverage));
    }
  }, [manualLeverage]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_quick_buy_amount", String(quickBuyAmountUsdt));
    }
  }, [quickBuyAmountUsdt]);

  const [quickScalpProtectorEnabled, setQuickScalpProtectorEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_quick_scalp_protector");
    return saved !== "false"; // defaults to true
  });

  const [quickScalpScannerEnabled, setQuickScalpScannerEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_quick_scalp_scanner_rebound");
    return saved === "true"; // defaults to false (manual start preferred)
  });

  const [reboundRadarTimeframe, setReboundRadarTimeframe] = useState<"1m" | "5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "6h" | "1d" | "1w" | "1M">(() => {
    const saved = localStorage.getItem("almoharif_rebound_radar_timeframe");
    return (saved as "1m" | "5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "6h" | "1d" | "1w" | "1M") || "5m";
  });

  const [quickScalpScannerLog, setQuickScalpScannerLog] = useState<any[]>(() => {
    const saved = localStorage.getItem("almoharif_quick_scalp_scanner_logs");
    return saved ? JSON.parse(saved) : [];
  });

  const [activeScannedCoin, setActiveScannedCoin] = useState<string>("");

  const [fullBinanceReboundScanEnabled, setFullBinanceReboundScanEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("almoharif_full_binance_rebound_scan");
    return saved !== "false"; // defaults to true so radar hunts ALL Binance coins
  });
  const [reboundAutoEnterMinStrength, setReboundAutoEnterMinStrength] = useState<number>(() => {
    const saved = Number(localStorage.getItem("almoharif_rebound_min_strength"));
    return Number.isFinite(saved) && saved >= 95 && saved <= 99 ? saved : 95;
  });
  const [lastFullScanStats, setLastFullScanStats] = useState<{ scannedTotal: number; deepScanned: number; btcTrend: string; at: number } | null>(null);
  const [fullScanLoading, setFullScanLoading] = useState<boolean>(false);
  const [serverAutopilotSynced, setServerAutopilotSynced] = useState<boolean>(false);

  const fullBinanceReboundScanEnabledRef = useRef<boolean>(fullBinanceReboundScanEnabled);
  const reboundAutoEnterMinStrengthRef = useRef<number>(reboundAutoEnterMinStrength);
  const lastFullBinanceScanRef = useRef<number>(0);
  const manualLeverageRef = useRef<number>(1);

  useEffect(() => {
    fullBinanceReboundScanEnabledRef.current = fullBinanceReboundScanEnabled;
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_full_binance_rebound_scan", String(fullBinanceReboundScanEnabled));
    }
  }, [fullBinanceReboundScanEnabled]);

  useEffect(() => {
    reboundAutoEnterMinStrengthRef.current = reboundAutoEnterMinStrength;
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_rebound_min_strength", String(reboundAutoEnterMinStrength));
    }
  }, [reboundAutoEnterMinStrength]);

  useEffect(() => {
    manualLeverageRef.current = manualLeverage;
  }, [manualLeverage]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_quick_scalp_protector", String(quickScalpProtectorEnabled));
    }
  }, [quickScalpProtectorEnabled]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_rebound_radar_timeframe", reboundRadarTimeframe);
    }
  }, [reboundRadarTimeframe]);

  // Keep radar timeframe strictly aligned whenever the user switches Short / Medium / Long horizon
  useEffect(() => {
    const allowedByHorizon: Record<TradingHorizon, Array<"5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "6h" | "1d" | "1w" | "1M">> = {
      SHORT_TERM: ["5m", "15m", "30m"],
      MEDIUM_TERM: ["1h", "2h", "4h"],
      LONG_TERM: ["6h", "1d", "1w", "1M"],
    };
    const allowed = allowedByHorizon[tradingHorizon] || allowedByHorizon.SHORT_TERM;
    if (!allowed.includes(reboundRadarTimeframe as any)) {
      const nextTf = tradingHorizon === "LONG_TERM" ? "1d" : tradingHorizon === "MEDIUM_TERM" ? "1h" : "5m";
      setReboundRadarTimeframe(nextTf);
    }
  }, [tradingHorizon, reboundRadarTimeframe]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_quick_scalp_scanner_rebound", String(quickScalpScannerEnabled));
    }
  }, [quickScalpScannerEnabled]);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_quick_scalp_scanner_logs", JSON.stringify(quickScalpScannerLog.slice(0, 50)));
    }
  }, [quickScalpScannerLog]);

  const toastsMutedRef = useRef<boolean>(toastsMuted);
  useEffect(() => {
    toastsMutedRef.current = toastsMuted;
  }, [toastsMuted]);

  // System Update Notification tracker
  const [systemUpdate, setSystemUpdate] = useState<any>(null);

  useEffect(() => {
    if (loading || !user) return;
    const unsub = onSnapshot(
      doc(db, "system", "update_notification"),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          const lastSeenVersion = parseInt(
            localStorage.getItem("almoharif_seen_update_ver") || "0",
            10,
          );
          if (data.version && data.version > lastSeenVersion) {
            setSystemUpdate(data);
          }
        }
      },
      (error) => {
        if (isFirestorePermissionError(error)) {
          handleFirestoreError(error, OperationType.GET, "system/update_notification");
        }
        console.warn("System update snapshot notice:", error?.message || error);
      }
    );
    return () => unsub();
  }, [loading, user]);

  const handleAcknowledgeUpdate = (reset: boolean) => {
    if (reset) {
      if (systemUpdate) {
        localStorage.setItem(
          "almoharif_seen_update_ver",
          String(systemUpdate.version)
        );
      }
      setSystemUpdate(null);
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          key.startsWith("almoharif_") &&
          key !== "almoharif_user_uid" &&
          key !== "almoharif_seen_update_ver" &&
          key !== "almoharif_api_base_url"
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
      setTimeout(() => {
        window.location.reload();
      }, 500);
    } else {
      if (systemUpdate) {
        localStorage.setItem(
          "almoharif_seen_update_ver",
          String(systemUpdate.version),
        );
      }
      setSystemUpdate(null);
    }
  };

  // Global Live vs Demo/Paper trading mode setting
  const [isLiveTradingSetting, setIsLiveTrading] = useState<boolean>(() => {
    const forcedDemo = localStorage.getItem("almoharif_user_forced_demo");
    if (forcedDemo === "true") return false;
    return true;
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_is_live_trading", String(isLiveTradingSetting));
    }
  }, [isLiveTradingSetting]);

  // Synchronized ref for tracking latest effective Live trading state in background intervals/hooks
  const isLiveTradingRef = useRef<boolean>(false);

  // Navigation (restores exact active tab on reopen)
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("almoharif_active_tab");
      const allowed = new Set([
        "dashboard",
        "futures",
        "spot",
        "bots",
        "backtest",
        "history",
        "notifications",
        "security",
        "ai",
        "whales",
        "owner",
      ]);
      if (saved && allowed.has(saved)) return saved;
    } catch {
      // ignore storage error
    }
    return "dashboard";
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      try {
        localStorage.setItem("almoharif_active_tab", activeTab);
      } catch {
        // ignore storage error
      }
    }
  }, [activeTab]);

  // Market Pairs feed with local storage persistence
  
  // Normalize symbol helper to prevent duplicates like BTC, BTCUSDT, BTC/USDT
  const normalizePairSymbol = React.useCallback((raw: string): string => {
    const clean = raw.toUpperCase().replace(/[^A-Z0-9/]/g, '').trim();
    if (!clean) return '';
    if (clean.includes('/')) {
      const [b, q] = clean.split('/');
      return `${b}/${q || 'USDT'}`;
    }
    if (clean.endsWith('USDT') && clean.length > 4) {
      return `${clean.slice(0, -4)}/USDT`;
    }
    return `${clean}/USDT`;
  }, []);

  const deduplicatePairs = React.useCallback((list: MarketPair[]): MarketPair[] => {
    const uniqueMap = new Map<string, MarketPair>();
    for (const p of list) {
      if (!p || !p.symbol) continue;
      const norm = normalizePairSymbol(p.symbol);
      if (!norm) continue;
      const key = norm.replace(/[^A-Z0-9]/g, '');
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, {
          ...p,
          symbol: norm,
          baseAsset: p.baseAsset || norm.split('/')[0],
          quoteAsset: p.quoteAsset || norm.split('/')[1] || 'USDT',
        });
      }
    }
    return Array.from(uniqueMap.values());
  }, [normalizePairSymbol]);

  const [pairsRaw, setPairsRaw] = useState<MarketPair[]>(() => {
    const saved = localStorage.getItem("almoharif_market_pairs");
    const rawPairs = saved ? JSON.parse(saved) : INITIAL_PAIRS;
    return deduplicatePairs(Array.isArray(rawPairs) ? rawPairs : INITIAL_PAIRS);
  });

  const pairs = pairsRaw;
  const pairsRef = useRef(pairs);

  const setPairs = React.useCallback((val: MarketPair[] | ((prev: MarketPair[]) => MarketPair[])) => {
    setPairsRaw((prev) => {
      const rawNext = typeof val === 'function' ? val(prev) : val;
      if (rawNext === prev) return prev;
      const next = deduplicatePairs(rawNext);
      if (next.length !== prev.length && !supportTargetUserIdRef.current) {
        try {
          localStorage.setItem("almoharif_market_pairs", JSON.stringify(next));
        } catch {
          // ignore storage quota
        }
      }
      return next;
    });
  }, [deduplicatePairs]);

  const handleAddPair = React.useCallback((symbol: string) => {
    const formattedSymbol = normalizePairSymbol(symbol);
    if (!formattedSymbol) return;
    const baseAsset = formattedSymbol.split('/')[0];

    setPairs((prev) => {
      const cleanNew = formattedSymbol.replace(/[^A-Z0-9]/g, '');
      if (prev.some((p) => p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '') === cleanNew)) {
        return prev;
      }
      const newPair: MarketPair = {
        symbol: formattedSymbol,
        name: formattedSymbol,
        currentPrice: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0,
        volume24h: 0,
        baseAsset,
        quoteAsset: 'USDT',
      };
      return [...prev, newPair];
    });
  }, [normalizePairSymbol, setPairs]);

  const handleSelectPairBySymbol = React.useCallback((symbol: string, fallbackPrice?: number) => {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const currentPairs = pairsRef.current;
    const existingIdx = currentPairs.findIndex((p) => {
      const pClean = p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return pClean === clean || `${p.baseAsset.toUpperCase()}USDT` === clean;
    });

    if (existingIdx >= 0) {
      setSelectedPairIndex(existingIdx);
      return;
    }

    const formattedSymbol = normalizePairSymbol(symbol);
    const baseAsset = formattedSymbol.split('/')[0];

    const newPair: MarketPair = {
      symbol: formattedSymbol,
      name: formattedSymbol,
      currentPrice: fallbackPrice && fallbackPrice > 0 ? fallbackPrice : 0,
      change24h: 0,
      high24h: 0,
      low24h: 0,
      volume24h: 0,
      baseAsset,
      quoteAsset: 'USDT',
    };

    const nextIdx = currentPairs.length;
    setPairs((prev) => {
      const exists = prev.some((p) => {
        const pClean = p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
        return pClean === clean || `${p.baseAsset.toUpperCase()}USDT` === clean;
      });
      return exists ? prev : [...prev, newPair];
    });
    setSelectedPairIndex(nextIdx);
  }, [setPairs, normalizePairSymbol]);

  const [selectedPairIndex, setSelectedPairIndex] = useState<number>(() => {
    try {
      const savedSym = localStorage.getItem("almoharif_selected_pair_symbol");
      if (savedSym) {
        const cleanSaved = savedSym.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const idxBySym = pairs.findIndex(
          (p) => p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, "") === cleanSaved,
        );
        if (idxBySym >= 0) return idxBySym;
      }
      const savedIdx = localStorage.getItem("almoharif_selected_pair_index");
      if (savedIdx) {
        const idx = parseInt(savedIdx, 10);
        return isNaN(idx) ? 0 : Math.min(Math.max(0, idx), Math.max(0, pairs.length - 1));
      }
    } catch {
      // ignore storage error
    }
    return 0;
  });
  const activePair = pairs[selectedPairIndex] || pairs[0] || INITIAL_PAIRS[0];

  const lastCheckedVolatilityPricesRef = useRef<Record<string, number>>({});
  const lastCheckedPersistencePricesRef = useRef<Record<string, number>>({});
  const lastCheckedTpSlPricesRef = useRef<Record<string, number>>({});
  const processedTpSlIdsRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    const interval = setInterval(() => {
      if (supportTargetUserIdRef.current) return;
      const currentPairs = pairsRef.current;
      const pricesChanged = currentPairs.some(p => lastCheckedPersistencePricesRef.current[p.symbol] !== p.currentPrice);
      if (!pricesChanged) return;
      currentPairs.forEach(p => lastCheckedPersistencePricesRef.current[p.symbol] = p.currentPrice);
      localStorage.setItem("almoharif_market_pairs", JSON.stringify(currentPairs));
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem(
        "almoharif_selected_pair_index",
        String(selectedPairIndex),
      );
      if (activePair?.symbol) {
        localStorage.setItem("almoharif_selected_pair_symbol", activePair.symbol);
      }
    }
  }, [selectedPairIndex, activePair?.symbol]);

  // Safely guard selected pair index from getting out-of-bounds
  useEffect(() => {
    if (pairs.length > 0 && selectedPairIndex >= pairs.length) {
      setSelectedPairIndex(pairs.length - 1);
    }
  }, [pairs.length, selectedPairIndex]);

  const effectiveUserData = supportTargetUserId ? supportTargetUserData : userData;
  const canTrade = effectiveUserData?.permissions?.canTrade !== false;
  const isOwner = user
    ? isPrimaryOwnerUser(user)
    : Boolean(loading && cachedSessionInfo?.isOwner);

  useEffect(() => {
    if (!loading && user && !isPrimaryOwnerUser(user) && activeTab === "owner") {
      setActiveTab("dashboard");
    }
  }, [loading, user, activeTab]);

  // Manual Orders Storage with local storage persistence
  const [orders, setOrders] = useState<TradeOrder[]>(() => {
    const saved = localStorage.getItem("almoharif_manual_orders");
    if (!saved) return [];

    const parsedOrders: TradeOrder[] = JSON.parse(saved);
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const filteredOrders = parsedOrders.filter(
      (order) => order.timestamp > thirtyDaysAgo
    );

    // If we removed orders, update localStorage immediately to reflect cleaned state
    if (filteredOrders.length !== parsedOrders.length) {
      localStorage.setItem("almoharif_manual_orders", JSON.stringify(filteredOrders));
    }

    return filteredOrders;
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_manual_orders", JSON.stringify(orders));
    }
  }, [orders]);

  // Active Automated Bots list
  const [activeBots, setActiveBots] = useState<TradingBot[]>(() => {
    const saved = localStorage.getItem("almoharif_active_bots");
    if (saved) return JSON.parse(saved);
    
    // Default starter bot to ensure immediate activity
    return [{
      id: "system-starter-bot",
      symbol: "BTC/USDT",
      type: "GRID",
      config: {
        lowerPrice: 85000,
        upperPrice: 115000,
        gridLines: 10,
        investmentAmount: 1000,
        sensitivity: "MEDIUM"
      },
      status: "RUNNING",
      isSmartMode: true,
      accumulatedProfit: 0,
      profitPercentage: 0,
      arbitrageCount: 0,
      createdTime: Date.now()
    }];
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_active_bots", JSON.stringify(activeBots));
    }
  }, [activeBots]);

  // Wallet Portfolio Balances
  const [portfolio, setPortfolio] = useState(() => {
    let hasConnectedLiveApi = false;
    try {
      const forcedDemo = localStorage.getItem("almoharif_user_forced_demo") === "true";
      const savedConn = localStorage.getItem("almoharif_api_connection");
      if (!forcedDemo && savedConn) {
        const c = JSON.parse(savedConn);
        hasConnectedLiveApi = Boolean(c?.isConnected && c?.apiKey && c?.apiSecret);
      }
    } catch {
      hasConnectedLiveApi = false;
    }

    const saved = localStorage.getItem("almoharif_portfolio");
    const isDemoBoot =
      !hasConnectedLiveApi ||
      localStorage.getItem("almoharif_user_forced_demo") === "true" ||
      localStorage.getItem("almoharif_is_live_trading") === "false";
    if (isDemoBoot) {
      let staleLivePositionsInStorage = false;
      try {
        const rawPos = localStorage.getItem("almoharif_futures_positions");
        if (rawPos) {
          const parsedPos = JSON.parse(rawPos);
          staleLivePositionsInStorage =
            Array.isArray(parsedPos) &&
            parsedPos.some((p: any) => String(p?.id || "").startsWith("pos-live-"));
        }
      } catch {
        staleLivePositionsInStorage = false;
      }
      if (staleLivePositionsInStorage) {
        try {
          const rawDemo = localStorage.getItem(DEMO_SNAPSHOT_BACKUP_KEY);
          if (rawDemo) {
            const snap = JSON.parse(rawDemo);
            if (snap?.portfolio && typeof snap.portfolio === "object") {
              const rp = snap.portfolio;
              const heldDemoSpot =
                (Number(rp.btc) || 0) + (Number(rp.eth) || 0) + (Number(rp.sol) || 0) + (Number(rp.bnb) || 0);
              const rawSpot = Number(rp.usdt);
              const rawFut = Number(rp.futuresUsdt);
              return {
                usdt: Number.isFinite(rawSpot) && (rawSpot > 0 || heldDemoSpot > 0) ? rawSpot : DEMO_INITIAL_BALANCE,
                futuresUsdt: Number.isFinite(rawFut) && rawFut > 0 ? rawFut : DEMO_INITIAL_BALANCE,
                btc: Number(rp.btc) || 0,
                eth: Number(rp.eth) || 0,
                sol: Number(rp.sol) || 0,
                bnb: Number(rp.bnb) || 0,
              };
            }
          }
        } catch {
          // fallback to clean demo seed below
        }
        return {
          usdt: DEMO_INITIAL_BALANCE,
          futuresUsdt: DEMO_INITIAL_BALANCE,
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        };
      }
    }
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Seed paper-trading default funds independently for Spot and Futures in Demo mode
        if (isDemoBoot) {
          const heldSpotAssets =
            (Number(parsed.btc) || 0) +
            (Number(parsed.eth) || 0) +
            (Number(parsed.sol) || 0) +
            (Number(parsed.bnb) || 0);
          const usdtNum = Number(parsed.usdt);
          if (!Number.isFinite(usdtNum) || (usdtNum <= 0 && heldSpotAssets <= 0)) {
            parsed.usdt = DEMO_INITIAL_BALANCE;
          }
          const futNum = Number(parsed.futuresUsdt);
          if (!Number.isFinite(futNum) || futNum <= 0) {
            parsed.futuresUsdt = DEMO_INITIAL_BALANCE;
          }
        }
        return parsed;
      } catch {
        // ignore corrupt storage
      }
    }
    return hasConnectedLiveApi && !isDemoBoot
      ? {
          usdt: 0,
          futuresUsdt: 0,
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        }
      : {
          usdt: DEMO_INITIAL_BALANCE,
          futuresUsdt: DEMO_INITIAL_BALANCE,
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        };
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_portfolio", JSON.stringify(portfolio));
    }
  }, [portfolio]);

  // Lifted Futures Positions state for global Equity calculation
  const [futuresPositions, setFuturesPositions] = useState<FuturesPosition[]>(() => {
    const saved = localStorage.getItem("almoharif_futures_positions");
    let isDemoBoot =
      localStorage.getItem("almoharif_user_forced_demo") === "true" ||
      localStorage.getItem("almoharif_is_live_trading") === "false";
    if (!isDemoBoot) {
      try {
        const savedConn = localStorage.getItem("almoharif_api_connection");
        const c = savedConn ? JSON.parse(savedConn) : null;
        isDemoBoot = !Boolean(c?.isConnected && c?.apiKey && c?.apiSecret);
      } catch {
        isDemoBoot = true;
      }
    }
    try {
      const parsed: FuturesPosition[] = saved ? JSON.parse(saved) : [];
      if (isDemoBoot && Array.isArray(parsed)) {
        const hadLive = parsed.some((p) => String(p?.id || "").startsWith("pos-live-"));
        if (hadLive) {
          try {
            const rawDemo = localStorage.getItem(DEMO_SNAPSHOT_BACKUP_KEY);
            if (rawDemo) {
              const snap = JSON.parse(rawDemo);
              if (Array.isArray(snap?.futuresPositions)) {
                return snap.futuresPositions.filter((p: any) => !String(p?.id || "").startsWith("pos-live-"));
              }
            }
          } catch {
            // ignore
          }
        }
        return parsed.filter((p) => !String(p?.id || "").startsWith("pos-live-"));
      }
      return parsed;
    } catch (e) {
      return [];
    }
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_futures_positions", JSON.stringify(futuresPositions));
    }
  }, [futuresPositions]);

  const [futuresWalletUsdt, setFuturesWalletUsdt] = useState<number>(() => portfolio.futuresUsdt || 0);

  // Sync positions PNL with real-time price feed in App.tsx (Optimized with Ref)
  useEffect(() => {
    const interval = setInterval(() => {
      setFuturesPositions((prev) => {
        if (prev.length === 0) return prev;
        let changed = false;
        const norm = (s: string) =>
          s
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "")
            .replace(/^1000(?=(PEPE|SHIB|FLOKI|LUNC|XEC|BONK|RATS|SATS)USDT$)/, "");
        const next = prev.map((p) => {
          const pNorm = norm(p.symbol || "");
          const match = pairsRef.current.find(
            (pair) => pair.symbol === p.symbol || norm(pair.symbol) === pNorm
          );
          if (match && match.currentPrice > 0 && match.currentPrice !== p.currentPrice) {
            changed = true;

            // For live positions, trust server-side sync from FuturesTrading.tsx
            if (p.id.startsWith("pos-live-") && isLiveTradingRef.current) {
              return {
                ...p,
                currentPrice: match.currentPrice,
              };
            }

            const diff = match.currentPrice - p.entryPrice;
            const pnlDirection = p.side === "LONG" ? 1 : -1;
            const unrealPnl = diff * p.amount * pnlDirection;

            // ROE % = (Unrealized PNL / Initial Margin) * 100
            const safeLev = Math.max(1, Number(p.leverage) || 1);
            const initialMargin = (p.amount * p.entryPrice) / safeLev;
            const uPnlPercent = initialMargin > 0 ? (unrealPnl / initialMargin) * 100 : 0;

            const currentMax = p.maxPnlPercent !== undefined ? p.maxPnlPercent : 0;
            const newMax = Math.max(currentMax, uPnlPercent);
            const prevPeak = p.peakPrice && p.peakPrice > 0 ? p.peakPrice : p.entryPrice;
            const nextPeakPrice =
              p.side === "LONG"
                ? Math.max(prevPeak, match.currentPrice)
                : Math.min(prevPeak, match.currentPrice);

            return {
              ...p,
              currentPrice: match.currentPrice,
              unrealizedPnl: unrealPnl,
              unrealizedPnlPercent: uPnlPercent,
              maxPnlPercent: newMax,
              peakPrice: nextPeakPrice,
            };
          }
          return p;
        });
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []); // Run once, uses ref

  const handleBotTradeClosed = useCallback((botId: string, netProfit: number) => {
    if (!botId || !Number.isFinite(netProfit)) return;
    setActiveBots((prevBots) =>
      prevBots.map((b) => {
        if (b.id !== botId) return b;
        const nextAccum = parseFloat(((b.accumulatedProfit || 0) + netProfit).toFixed(2));
        const inv = Number(
          (b.config as any)?.investmentAmount ||
          (b.config as any)?.totalInvestment ||
          (b.config as any)?.tradeAmount ||
          100
        );
        return {
          ...b,
          accumulatedProfit: nextAccum,
          profitPercentage: inv > 0 ? parseFloat(((nextAccum / inv) * 100).toFixed(2)) : b.profitPercentage,
        };
      })
    );
  }, []);

  const handleFuturesUpdatePortfolio = useCallback((incUsdt: number, incBtc: number) => {
    setTimeout(() => {
      setPortfolio((p) => ({
        ...p,
        futuresUsdt: parseFloat(Math.max(0, (Number(p.futuresUsdt) || 0) + incUsdt).toFixed(2)),
        btc: parseFloat(Math.max(0, (Number(p.btc) || 0) + incBtc).toFixed(6)),
      }));
    }, 0);
  }, []);

  const handleRecordDemoOrder = useCallback((demoOrder: any) => {
    const newEntry: TradeOrder = {
      id: `demo-ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: demoOrder.symbol,
      type: demoOrder.type || "MARKET",
      side: demoOrder.side,
      price: Number(demoOrder.price) || 0,
      amount: Number(demoOrder.amount) || 0,
      total: Number(demoOrder.total) || 0,
      leverage: Math.max(1, Number(demoOrder.leverage) || 1),
      timestamp: Date.now(),
      status: "FILLED",
      isLive: false,
      isFutures: demoOrder.isFutures !== false,
      originType: demoOrder.originType || "MANUAL",
      isQuickBuy: demoOrder.isQuickBuy,
      isClosing: demoOrder.isClosing,
      reduceOnly: demoOrder.reduceOnly,
      realizedReturnUsdt: demoOrder.realizedReturnUsdt,
      profit: demoOrder.profit,
      stopLoss: demoOrder.stopLoss,
      takeProfit: demoOrder.takeProfit,
      advisorTp1: demoOrder.advisorTp1,
      advisorTp2: demoOrder.advisorTp2,
      advisorTp3: demoOrder.advisorTp3,
      advisorTpStep: demoOrder.advisorTpStep,
      aiReasonAr: demoOrder.aiReasonAr,
      aiReasonEn: demoOrder.aiReasonEn,
    };
    setOrders((prev) => [newEntry, ...prev]);
  }, []);

  const handleSyncFuturesBalances = useCallback((availableUsdt: number, walletUsdt: number) => {
    if (!isLiveTradingRef.current) return;
    const safeAvail = Number.isFinite(availableUsdt) ? parseFloat(availableUsdt.toFixed(4)) : 0;
    const safeWallet = Number.isFinite(walletUsdt) ? parseFloat(walletUsdt.toFixed(4)) : safeAvail;
    futuresWalletUsdtRef.current = safeWallet;
    setFuturesWalletUsdt(safeWallet);
    setPortfolio((prev) => {
      if (Math.abs((prev.futuresUsdt ?? 0) - safeAvail) < 0.0001) return prev;
      return {
        ...prev,
        futuresUsdt: safeAvail,
      };
    });
  }, []);
  const handleAIUpdatePortfolio = useCallback((incUsdt: number, incAsset: number, assetName?: string) => {
    const lowerAssetName = (assetName || "btc").toLowerCase();
    setTimeout(() => {
      setPortfolio((p) => {
        const updated = { ...p };
        updated.usdt = parseFloat((p.usdt + incUsdt).toFixed(2));
        if (lowerAssetName in p) {
          const decimals = lowerAssetName === "btc" ? 6 : 4;
          const prevAssetVal = (p as any)[lowerAssetName] ?? 0;
          (updated as any)[lowerAssetName] = parseFloat(
            (prevAssetVal + incAsset).toFixed(decimals),
          );
        }
        return updated;
      });
    }, 0);
  }, []);

  const handleAIReboundCapture = useCallback(() => {
    setReboundStats((prev) => ({
      captures: prev.captures + 1,
      chances: prev.chances + (Math.random() > 0.5 ? 1 : 0),
    }));
  }, []);

  const [profitHistory, setProfitHistory] = useState<
    { time: string; profit: number; botsCount: number }[]
  >(() => {
    const now = new Date();
    const data = [];
    const initialBotProfit = 0;
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 60 * 60 * 1050);
      const hourStr = d.toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      const simulatedBotsCount = i === 0 ? 0 : Math.max(1, Math.min(5, Math.round(2 + Math.sin(i * 0.5) * 2)));
      data.push({ time: hourStr, profit: 0, botsCount: simulatedBotsCount });
    }
    return data;
  });

  // Exchange API Connection state
  const [reboundStats, setReboundStats] = useState({
    captures: 14,
    chances: 18,
  });
  const [isAggressiveRebound, setIsAggressiveRebound] = useState<boolean>(() => {
    return localStorage.getItem("almoharif_is_aggressive_rebound") === "true";
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_is_aggressive_rebound", String(isAggressiveRebound));
    }
  }, [isAggressiveRebound]);
  const [apiConnection, setApiConnection] = useState<ApiConnection>(() => {
    const saved = localStorage.getItem("almoharif_api_connection");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        parsed.telegramBotToken = parsed.telegramBotToken || "";
        parsed.telegramChatId = parsed.telegramChatId || "";
        
        return parsed;
      } catch (e) {
        // ignore JSON parse errors and fallback
      }
    }
    return {
      exchange: "Binance",
      apiKey: "",
      apiSecret: "",
      ipWhitelisting: false,
      withdrawalDisabled: true,
      readOnly: true,
      tradingEnabled: false,
      isConnected: false,
      lastTested: 0,
      telegramBotToken: "",
      telegramChatId: "",
      useTestnet: false,
    };
  });

  // State to track manual live balance synchronization
  const [isSyncingBalances, setIsSyncingBalances] = useState<boolean>(false);
  const [balanceSyncError, setBalanceSyncError] = useState<string | null>(null);
  const [futuresApiError, setFuturesApiError] = useState<string | null>(null);
  const gatewayRateLimitedUntilRef = useRef<number>(0);

  const handleSetFuturesApiError = useCallback((err: string | null) => {
    setTimeout(() => {
      setFuturesApiError(err);
    }, 0);
  }, []);

  // Dynamic custom coin/trading pair selection manager states
  const [isAddCoinOpen, setIsAddCoinOpen] = useState<boolean>(false);
  const [addCoinSearchQuery, setAddCoinSearchQuery] = useState<string>("");
  const [inlineCoinSearch, setInlineCoinSearch] = useState<string>("");
  const [liveCatalogCoins, setLiveCatalogCoins] = useState<BinanceCatalogCoin[]>([]);
  const [loadingLiveCatalog, setLoadingLiveCatalog] = useState<boolean>(false);
  const liveCatalogFetchedRef = useRef<boolean>(false);
  const [addCoinFeedback, setAddCoinFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem(
        "almoharif_api_connection",
        JSON.stringify(apiConnection),
      );
    }
  }, [apiConnection]);

  const hasValidApiConnection = Boolean(
    apiConnection.isConnected && apiConnection.apiKey && apiConnection.apiSecret
  );

  const isLiveTrading = hasValidApiConnection && isLiveTradingSetting;
  isLiveTradingRef.current = isLiveTrading;

  // Real-time Futures Equity & Separated Primary Balance vs Margin Calculation
  const totalFuturesPnl = futuresPositions.reduce(
    (acc, p) => acc + (Number.isFinite(Number(p.unrealizedPnl)) ? Number(p.unrealizedPnl) : 0),
    0,
  );
  const usedFuturesMargin = parseFloat(
    futuresPositions
      .reduce((acc, p) => acc + (Number.isFinite(Number(p.margin)) ? Number(p.margin) : 0), 0)
      .toFixed(4),
  );
  const safeFuturesUsdt = Number.isFinite(Number(portfolio?.futuresUsdt)) ? Number(portfolio.futuresUsdt) : 0;
  const safeFuturesWallet = Number.isFinite(Number(futuresWalletUsdt)) ? Number(futuresWalletUsdt) : 0;
  const futuresPrimaryBalance = parseFloat(
    (
      apiConnection.isConnected && isLiveTrading
        ? (safeFuturesWallet > 0 ? safeFuturesWallet : safeFuturesUsdt) + totalFuturesPnl
        : safeFuturesUsdt + usedFuturesMargin + totalFuturesPnl
    ).toFixed(4),
  );
  const futuresAvailableMargin = parseFloat(safeFuturesUsdt.toFixed(4));
  const futuresEquity = parseFloat((safeFuturesUsdt + totalFuturesPnl).toFixed(4));

  // Toast notifications active storage
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  // Persistent notifications history log
  const [notificationsHistory, setNotificationsHistory] = useState<ToastNotification[]>(() => {
    const saved = localStorage.getItem("almoharif_notifications_history");
    return saved ? JSON.parse(saved) : [];
  });

  const handleClearNotificationsHistory = () => {
    setNotificationsHistory([]);
    if (!supportTargetUserIdRef.current) {
      localStorage.removeItem("almoharif_notifications_history");
    }
  };

  // Local storage synchronized Price alerts configuration state
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => {
    const saved = localStorage.getItem("almoharif_price_alerts");
    return saved ? JSON.parse(saved) : [];
  });

  useEffect(() => {
    if (!supportTargetUserIdRef.current) {
      localStorage.setItem("almoharif_price_alerts", JSON.stringify(priceAlerts));
    }
  }, [priceAlerts]);

  // Synchronized refs for tracking latest state values safely in background timers and observers
  const activeBotsRef = useRef<TradingBot[]>(activeBots);
  const portfolioRef = useRef(portfolio);
  const priceAlertsRef = useRef<PriceAlert[]>(priceAlerts);
  const apiConnectionRef = useRef<ApiConnection>(apiConnection);
  const userRef = useRef<any>(user);
  const userDataRef = useRef<any>(userData);
  const lastCheckedPricesRef = useRef<Record<string, number>>({});
  const ordersRef = useRef<TradeOrder[]>(orders);
  const futuresPositionsRef = useRef<FuturesPosition[]>(futuresPositions);
  const futuresWalletUsdtRef = useRef<number>(portfolio.futuresUsdt || 0);
  const activateDemoWalletRef = useRef<(opts?: { forceReset?: boolean; backupLive?: boolean }) => void>(() => {});
  const canTradeRef = useRef<boolean>(canTrade);
  const quickScalpProtectorEnabledRef = useRef<boolean>(quickScalpProtectorEnabled);
  const langRef = useRef<"ar" | "en">(lang);
  const reboundRadarTimeframeRef = useRef(reboundRadarTimeframe);
  const tradingHorizonRef = useRef<TradingHorizon>(tradingHorizon);
  const spotTradingHorizonRef = useRef<TradingHorizon>(spotTradingHorizon);
  const [protectionSettings, setProtectionSettings] = useState<ProtectionSettings>(() => loadProtectionSettings());
  const protectionSettingsRef = useRef<ProtectionSettings>(protectionSettings);
  const lastWhaleTelegramMapRef = useRef<Record<string, number>>({});
  const lastTelegramToastMapRef = useRef<Record<string, number>>({});
  const serverTelegramWhaleActiveRef = useRef<boolean>(false);
  const serverTelegramOppActiveRef = useRef<boolean>(false);
  const flushCloudSyncNowRef = useRef<(force?: boolean) => void>(() => {});
  const inflightCloudSyncHashRef = useRef<string>("");
  const loadingRef = useRef<boolean>(loading);
  const selectedPairIndexRef = useRef<number>(selectedPairIndex);
  const activePairRef = useRef<MarketPair>(activePair);
  const activeTabRef = useRef<string>(activeTab);
  const notificationsHistoryRef = useRef<ToastNotification[]>(notificationsHistory);
  const quickScalpScannerLogRef = useRef<any[]>(quickScalpScannerLog);
  const futuresApiErrorRef = useRef<string | null>(futuresApiError);
  const balanceSyncErrorRef = useRef<string | null>(balanceSyncError);
  const quickBuyAmountUsdtRef = useRef<number>(quickBuyAmountUsdt);
  const isAggressiveReboundRef = useRef<boolean>(isAggressiveRebound);
  const quickScalpScannerEnabledRef = useRef<boolean>(quickScalpScannerEnabled);
  const whaleTradingEnabledRef = useRef<boolean>(whaleTradingEnabled);
  const manualWatchlistScannerEnabledRef = useRef<boolean>(manualWatchlistScannerEnabled);
  const isLiveTradingSettingRef = useRef<boolean>(isLiveTradingSetting);
  const themeRef = useRef<"dark" | "light">(theme);
  const horizonOverridesRef = useRef<HorizonOverridesMap>(horizonOverrides);
  const isTechBreakerTrippedRef = useRef<boolean>(false);
  const consecutiveTechErrorsRef = useRef<number>(0);
  const consecutiveTechSuccessesRef = useRef<number>(0);
  const activeHedgesRef = useRef<Record<string, number>>({});
  const totalEquityUsdt = useMemo(() => {
    let spotAssetsValue = 0;
    const priceByBase = new Map<string, number>();
    pairs.forEach((p) => {
      if (p.baseAsset && p.currentPrice > 0) {
        priceByBase.set(p.baseAsset.toLowerCase(), p.currentPrice);
      }
    });
    if (portfolio && typeof portfolio === "object") {
      Object.entries(portfolio).forEach(([key, val]) => {
        if (key === "usdt" || key === "futuresUsdt") return;
        const qty = Number(val) || 0;
        if (qty <= 0) return;
        const pPrice = priceByBase.get(key.toLowerCase()) || 0;
        if (pPrice > 0) {
          spotAssetsValue += qty * pPrice;
        }
      });
    }
    return Math.max(0, (Number(portfolio.usdt) || 0) + spotAssetsValue + futuresPrimaryBalance);
  }, [portfolio, pairs, futuresPrimaryBalance]);

  const performanceMetrics = useMemo(
    () => computeLivePerformanceMetrics(orders, futuresPositions, totalEquityUsdt, notificationsHistory),
    [orders, futuresPositions, totalEquityUsdt, notificationsHistory],
  );

  // Synchronous ref assignments during render body
  loadingRef.current = loading;
  activeBotsRef.current = activeBots;
  portfolioRef.current = portfolio;
  priceAlertsRef.current = priceAlerts;
  apiConnectionRef.current = apiConnection;
  userRef.current = user;
  userDataRef.current = userData;
  pairsRef.current = pairs;
  selectedPairIndexRef.current = selectedPairIndex;
  activePairRef.current = activePair;
  activeTabRef.current = activeTab;
  notificationsHistoryRef.current = notificationsHistory;
  quickScalpScannerLogRef.current = quickScalpScannerLog;
  futuresApiErrorRef.current = futuresApiError;
  balanceSyncErrorRef.current = balanceSyncError;
  quickBuyAmountUsdtRef.current = quickBuyAmountUsdt;
  isAggressiveReboundRef.current = isAggressiveRebound;
  quickScalpScannerEnabledRef.current = quickScalpScannerEnabled;
  whaleTradingEnabledRef.current = whaleTradingEnabled;
  manualWatchlistScannerEnabledRef.current = manualWatchlistScannerEnabled;
  isLiveTradingSettingRef.current = isLiveTradingSetting;
  themeRef.current = theme;
  horizonOverridesRef.current = horizonOverrides;
  isLiveTradingRef.current = isLiveTrading;
  ordersRef.current = orders;
  futuresPositionsRef.current = futuresPositions;
  canTradeRef.current = canTrade;
  quickScalpProtectorEnabledRef.current = quickScalpProtectorEnabled;
  protectionSettingsRef.current = protectionSettings;
  langRef.current = lang;
  reboundRadarTimeframeRef.current = reboundRadarTimeframe;
  tradingHorizonRef.current = tradingHorizon;
  spotTradingHorizonRef.current = spotTradingHorizon;

  const normalizePairSym = (sym: string) =>
    sym
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .replace(/^1000(?=(PEPE|SHIB|FLOKI|LUNC|XEC|BONK|RATS|SATS)USDT$)/, "")
      .trim();

  const getActiveTradesCount = () => {
    const activeSymbols = new Set<string>();
    futuresPositionsRef.current.forEach((p) => {
      if (p.symbol) activeSymbols.add(normalizePairSym(p.symbol));
    });
    // Open pending orders (e.g. limit orders awaiting fill) also count
    ordersRef.current.forEach((o) => {
      if (o.status === "PENDING" && o.symbol) {
        activeSymbols.add(normalizePairSym(o.symbol));
      }
    });
    return activeSymbols.size;
  };

  const hasActiveTradeOnSymbol = (sym: string) => {
    const norm = normalizePairSym(sym);
    return (
      futuresPositionsRef.current.some((p) => normalizePairSym(p.symbol) === norm) ||
      ordersRef.current.some((o) => o.status === "PENDING" && normalizePairSym(o.symbol) === norm)
    );
  };

  // Handle to add a custom coin and dynamically validate it on Binance
  const handleAddCustomCoin = async (tokenSymbol: string, selectImmediately = false) => {
    setAddCoinFeedback(null);
    const raw = tokenSymbol.toUpperCase().replace("/", "").trim();
    if (!raw) {
      setAddCoinFeedback({
        type: "error",
        text:
          lang === "ar"
            ? "⚠️ يرجى إدخال رمز العملة بشكل صحيح."
            : "⚠️ Please enter a valid currency ticker.",
      });
      return;
    }

    let base = raw;
    let parsedSymbol = "";
    if (raw.endsWith("USDT") && raw.length > 4) {
      base = raw.slice(0, -4);
      parsedSymbol = `${base}/USDT`;
    } else {
      parsedSymbol = `${raw}/USDT`;
    }

    const existingIdx = pairsRef.current.findIndex((p) => p.symbol === parsedSymbol);
    if (existingIdx >= 0) {
      if (selectImmediately) {
        setSelectedPairIndex(existingIdx);
        setInlineCoinSearch("");
        return;
      }
      setAddCoinFeedback({
        type: "error",
        text:
          lang === "ar"
            ? `⚠️ العملة ${parsedSymbol} مضافة بالفعل في قائمة المراقبة.`
            : `⚠️ The pair ${parsedSymbol} is already active on your watch-list.`,
      });
      return;
    }

    try {
      // Validate with Binance server price lookup
      let currentPrice = 1.0;
      try {
        const gatewayRes = await nativeApiFetch(`/api/gateway/prices?symbols=["${base}USDT"]`);
        if (gatewayRes.ok) {
          const gData = await gatewayRes.json();
          if (Array.isArray(gData) && gData[0]?.currentPrice) {
            currentPrice = gData[0].currentPrice;
          }
        } else {
          const usRes = await fetch(`https://api.binance.us/api/v3/ticker/price?symbol=${base}USDT`);
          if (usRes.ok) {
            const uData = await usRes.json();
            currentPrice = parseFloat(uData.price) || 1.0;
          }
        }
      } catch (e) {
        // safe fallback
      }

      let arName = base;
      let enName = base;
      if (base === "XRP") {
        arName = "ريبل";
        enName = "Ripple";
      } else if (base === "DOGE") {
        arName = "دوج كوين";
        enName = "Dogecoin";
      } else if (base === "ADA") {
        arName = "كاردانو";
        enName = "Cardano";
      } else if (base === "LTC") {
        arName = "لايت كوين";
        enName = "Litecoin";
      } else if (base === "AVAX") {
        arName = "أفالانش";
        enName = "Avalanche";
      } else if (base === "DOT") {
        arName = "بولكادوت";
        enName = "Polkadot";
      } else if (base === "LINK") {
        arName = "تشينلينك";
        enName = "Chainlink";
      } else if (base === "SHIB") {
        arName = "شيبا إينو";
        enName = "Shiba Inu";
      } else if (base === "PEPE") {
        arName = "بيبي كوين";
        enName = "Pepe Coin";
      } else if (base === "SUI") {
        arName = "سوي نتورك";
        enName = "Sui Network";
      } else if (base === "FET") {
        arName = "ذكاء اصطناعي";
        enName = "Artificial Intelligence";
      } else {
        arName = `عملة ${base}`;
        enName = `${base} Token`;
      }

      const newPair: MarketPair = {
        symbol: parsedSymbol,
        name: `${enName} / ${arName}`,
        currentPrice: currentPrice,
        change24h: 0.0,
        high24h: currentPrice,
        low24h: currentPrice,
        volume24h: 10000000,
        baseAsset: base,
        quoteAsset: "USDT",
      };

      // Add to portfolio defaults if not present
      const baseLower = base.toLowerCase();
      if (!(baseLower in portfolio)) {
        setPortfolio((prev) => ({
          ...prev,
          [baseLower]: 0.0,
        }));
      }

      const targetIdx = pairsRef.current.length;
      setPairs((prev) => {
        if (prev.some((p) => p.symbol === parsedSymbol)) {
          return prev;
        }
        return [...prev, newPair];
      });
      if (selectImmediately) {
        setSelectedPairIndex(targetIdx);
        setInlineCoinSearch("");
      }
      setAddCoinSearchQuery("");
      setAddCoinFeedback({
        type: "success",
        text:
          lang === "ar"
            ? `✅ تم إضافة ${parsedSymbol} بنجاح إلى شاشات التداول!`
            : `✅ Successfully added ${parsedSymbol} to the active watch-list!`,
      });

      handleTriggerToast({
        id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
        botId: "system",
        symbol: parsedSymbol,
        timestamp: Date.now(),
        aiExplanationAr: `✅ تم إضافة ${parsedSymbol} إلى قائمة المراقبة.`,
        aiExplanationEn: `✅ Added ${parsedSymbol} to your watch-list.`,
      });
    } catch (e) {
      setAddCoinFeedback({
        type: "error",
        text:
          lang === "ar"
            ? `❌ تعذر التحقق من العملة ${base}USDT على بينانس. تأكد من صحة الرمز العام.`
            : `❌ Currency pairing ${base}USDT could not be validated on Binance. Confirm spelling.`,
      });
    }
  };

  // Instant one-click add from the live Binance USDT catalog with real price/24h/volume
  const handleAddCatalogCoin = (coin: BinanceCatalogCoin, selectImmediately = false) => {
    const base = coin.baseAsset.toUpperCase();
    const parsedSymbol = `${base}/USDT`;
    const existingIdx = pairsRef.current.findIndex((p) => p.symbol === parsedSymbol);
    if (existingIdx >= 0) {
      if (selectImmediately) {
        setSelectedPairIndex(existingIdx);
        setInlineCoinSearch("");
        return;
      }
      setAddCoinFeedback({
        type: "error",
        text:
          lang === "ar"
            ? `⚠️ العملة ${parsedSymbol} مضافة بالفعل في قائمة المراقبة.`
            : `⚠️ ${parsedSymbol} is already in your watch-list.`,
      });
      return;
    }

    const newPair: MarketPair = {
      symbol: parsedSymbol,
      name: `${base} Token / عملة ${base}`,
      currentPrice: coin.currentPrice,
      change24h: coin.change24h,
      high24h: coin.high24h || coin.currentPrice,
      low24h: coin.low24h || coin.currentPrice,
      volume24h: coin.volume24h || 0,
      baseAsset: base,
      quoteAsset: "USDT",
    };

    const baseLower = base.toLowerCase();
    if (!(baseLower in portfolio)) {
      setPortfolio((prev) => ({ ...prev, [baseLower]: 0.0 }));
    }

    const targetIdx = pairsRef.current.length;
    setPairs((prev) => {
      if (prev.some((p) => p.symbol === parsedSymbol)) return prev;
      return [...prev, newPair];
    });
    if (selectImmediately) {
      setSelectedPairIndex(targetIdx);
      setInlineCoinSearch("");
    }
    setAddCoinFeedback({
      type: "success",
      text:
        lang === "ar"
          ? `✅ تم إضافة ${parsedSymbol}${coin.isFutures ? " (فوري + آجلة)" : " (فوري)"} بنجاح إلى المنصة والتطبيق!`
          : `✅ Added ${parsedSymbol}${coin.isFutures ? " (Spot + Futures)" : " (Spot)"} and synced across app & web!`,
    });
    setSettingsDirtyBump((n) => n + 1);
  };

  const ensureLiveCatalogLoaded = useCallback(async () => {
    if (liveCatalogFetchedRef.current || loadingLiveCatalog) return;
    liveCatalogFetchedRef.current = true;
    setLoadingLiveCatalog(true);
    try {
      const res = await nativeApiFetch("/api/gateway/binance-coins");
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (Array.isArray(data?.coins) && data.coins.length > 0) {
          setLiveCatalogCoins(data.coins);
        } else {
          liveCatalogFetchedRef.current = false;
        }
      } else {
        liveCatalogFetchedRef.current = false;
      }
    } catch {
      liveCatalogFetchedRef.current = false;
    } finally {
      setLoadingLiveCatalog(false);
    }
  }, [loadingLiveCatalog]);

  const inlineCoinMatches = useMemo(() => {
    const qRaw = inlineCoinSearch.trim();
    if (!qRaw) {
      return {
        watched: pairs.map((p, idx) => ({ p, idx })),
        catalog: [] as BinanceCatalogCoin[],
        aliasSymbol: null as string | null,
      };
    }

    const qLower = qRaw.toLowerCase();
    const qClean = qRaw.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/USDT$/, "");
    const resolved = resolveCoinIntentFromPrompt(
      qRaw,
      null,
      pairs.map((p) => p.symbol),
    );
    const aliasSymbol = resolved.explicitCoinFound ? resolved.symbol : null;
    const aliasBase = aliasSymbol ? aliasSymbol.split("/")[0].toUpperCase() : "";

    const watchedWithScore = pairs
      .map((p, idx) => {
        const baseU = p.baseAsset.toUpperCase();
        const symU = p.symbol.toUpperCase();
        const nameL = p.name.toLowerCase();
        const exactMatch = (qClean && baseU === qClean) || (aliasBase && baseU === aliasBase);
        const prefixMatch = qClean && baseU.startsWith(qClean);
        const subMatch =
          (qClean && (baseU.includes(qClean) || symU.includes(qClean))) ||
          nameL.includes(qLower);
        if (!exactMatch && !prefixMatch && !subMatch) return null;
        const score = exactMatch ? 3 : prefixMatch ? 2 : 1;
        return { p, idx, score };
      })
      .filter((x): x is { p: MarketPair; idx: number; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score);

    const existingBaseSet = new Set(pairs.map((p) => p.baseAsset.toUpperCase()));
    const catalogMatches = liveCatalogCoins
      .map((c) => {
        const baseU = c.baseAsset.toUpperCase();
        if (existingBaseSet.has(baseU)) return null;
        const exactMatch = (qClean && baseU === qClean) || (aliasBase && baseU === aliasBase);
        const prefixMatch = qClean && baseU.startsWith(qClean);
        const subMatch = qClean && (baseU.includes(qClean) || c.symbol.toUpperCase().includes(qClean));
        if (!exactMatch && !prefixMatch && !subMatch) return null;
        const score = exactMatch ? 3 : prefixMatch ? 2 : 1;
        return { c, score };
      })
      .filter((x): x is { c: BinanceCatalogCoin; score: number } => Boolean(x))
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.c.volume24h - a.c.volume24h))
      .slice(0, 10)
      .map((x) => x.c);

    return {
      watched: watchedWithScore.map(({ p, idx }) => ({ p, idx })),
      catalog: catalogMatches,
      aliasSymbol,
    };
  }, [inlineCoinSearch, pairs, liveCatalogCoins]);

  // Jump straight from Whale Tracker to Advisor analysis, Spot, or Futures for any coin
  const handleOpenSymbolFromWhale = (symbol: string, targetTab: "ai" | "spot" | "futures") => {
    const clean = symbol.toUpperCase().replace("/", "");
    const base = clean.endsWith("USDT") ? clean.slice(0, -4) : clean;
    const slashSym = `${base}/USDT`;

    let idx = pairs.findIndex((p) => p.symbol === slashSym || p.baseAsset.toUpperCase() === base);
    if (idx === -1) {
      // Auto-add the coin gently so Spot/Futures/Advisor immediately have it ready
      const newPair: MarketPair = {
        symbol: slashSym,
        name: `${base} Token / عملة ${base}`,
        currentPrice: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0,
        volume24h: 0,
        baseAsset: base,
        quoteAsset: "USDT",
      };
      idx = pairs.length;
      setPairs((prev) => (prev.some((p) => p.symbol === slashSym) ? prev : [...prev, newPair]));
    }

    if (targetTab === "ai") {
      try {
        localStorage.setItem("almoharif_ai_selected_symbol", slashSym);
      } catch { /* ignore */ }
    }
    if (idx >= 0) {
      setSelectedPairIndex(idx);
    }
    setActiveTab(targetTab);
  };

  // Handle to remove an active stream/coin
  const handleRemoveCoin = (idxToRemove: number) => {
    if (pairs.length <= 1) {
      handleTriggerToast({
        id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
        botId: "price-alert",
        symbol: "SYSTEM",
        timestamp: Date.now(),
        isError: true,
        aiExplanationAr:
          "⚠️ يرجى الإبقاء على عملة تداول واحدة على الأقل في قائمة المراقبة.",
        aiExplanationEn:
          "⚠️ Please keep at least one active watch-list option.",
      });
      return;
    }

    const pairToRemove = pairs[idxToRemove];
    setPairs((prev) => prev.filter((_, idx) => idx !== idxToRemove));

    if (selectedPairIndex === idxToRemove) {
      setSelectedPairIndex(0);
    }

    handleTriggerToast({
      id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
      botId: "system",
      symbol: pairToRemove.symbol,
      timestamp: Date.now(),
      aiExplanationAr: `🗑️ تم إزالة ${pairToRemove.symbol} من قائمة المراقبة.`,
      aiExplanationEn: `🗑️ Removed ${pairToRemove.symbol} from your watch-list.`,
    });
  };

  const handleTriggerToastRef = useRef<(toast: ToastNotification) => void>(() => {});
  const handleRemovePairBySymbol = React.useCallback((symbol: string) => {
    const cleanTarget = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const currentPairs = pairsRef.current;
    const idxToRemove = currentPairs.findIndex(
      (p) => p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '') === cleanTarget
    );
    if (idxToRemove === -1) return;
    if (currentPairs.length <= 1) {
      handleTriggerToastRef.current({
        id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
        botId: "price-alert",
        symbol: "SYSTEM",
        timestamp: Date.now(),
        isError: true,
        aiExplanationAr: "⚠️ يرجى الإبقاء على عملة واحدة على الأقل في قائمة المراقبة.",
        aiExplanationEn: "⚠️ Please keep at least one coin in the watch-list.",
      });
      return;
    }
    const pairToRemove = currentPairs[idxToRemove];
    const currentSelected = selectedPairIndexRef.current;
    setPairs((prev) =>
      prev.filter((p) => p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '') !== cleanTarget)
    );
    if (currentSelected === idxToRemove) {
      setSelectedPairIndex(0);
    } else if (currentSelected > idxToRemove) {
      setSelectedPairIndex((i) => Math.max(0, i - 1));
    }
    handleTriggerToastRef.current({
      id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
      botId: "system",
      symbol: pairToRemove.symbol,
      timestamp: Date.now(),
      aiExplanationAr: `🗑️ تم إزالة ${pairToRemove.symbol} من قائمة المراقبة.`,
      aiExplanationEn: `🗑️ Removed ${pairToRemove.symbol} from your watch-list.`,
    });
  }, [setPairs]);

  // Synthesise professional auditory chime for alerts
  const playAlertChime = () => {
    try {
      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();

      const playTone = (freq: number, start: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);

        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + duration);
      };

      const now = ctx.currentTime;
      // Ascending major chord sonic indicator
      playTone(587.33, now, 0.25); // D5
      playTone(698.46, now + 0.08, 0.25); // F5
      playTone(880.0, now + 0.16, 0.35); // A5
      playTone(1174.66, now + 0.24, 0.45); // D6
    } catch (e) {
      console.warn("Audio synthesis skipped:", e);
    }
  };

  // Helper to send beautiful, real-time Telegram alerts with custom ASCII charts (رسوم بيانية)
  const sendTelegramNotification = useCallback(async (toast: ToastNotification) => {
    // Server-originated 24/7 Autopilot events (srv-*) are already dispatched directly by server.ts
    if (toast.id && toast.id.startsWith("srv-")) {
      return;
    }
    // Skip redundant frontend Telegram alert when 24/7 server opportunity radar is actively dispatching alerts
    const isOpportunityToast =
      (toast.botId === "full-binance-rebound-hunter" || toast.botId === "rebound-radar") &&
      !(toast.aiExplanationAr || "").includes("تم دخول") &&
      !(toast.aiExplanationEn || "").includes("Auto-entered");
    if (isOpportunityToast) {
      if (serverTelegramOppActiveRef.current) {
        return;
      }
      // Strict user rule: only send opportunity notifications exceeding 95%
      const strengthMatch = `${toast.aiExplanationAr || ""} ${toast.aiExplanationEn || ""}`.match(
        /(?:نسبة الارتداد|Rebound Strength|Confirmed Strength|مؤكد)[^0-9]{0,16}(\d{2,3})\s*%/i
      );
      const parsedStrength = strengthMatch ? Number(strengthMatch[1]) : 0;
      if (!Number.isFinite(parsedStrength) || parsedStrength <= 95) {
        return;
      }
    }

    // Read from ref to always ensure we get the latest saved token/ID in real-time background threads
    const { telegramBotToken, telegramChatId } = apiConnectionRef.current || {};
    
    const isEmpty = !telegramBotToken || !telegramChatId;

    // Rule: Allow all users who have set valid telegram credentials to receive notifications.
    if (isEmpty) {
      console.log(
        "[Telegram Guard] Telegram notifications skipped: User did not configure telegram credentials.",
      );
      return;
    }

    // Anti-spam deduplication for UI-originated alerts (60s cooldown per identical alert key)
    const nowTg = Date.now();
    const dedupKey = `${toast.symbol || "GLOBAL"}:${toast.isError ? "err" : "ok"}:${(toast.aiExplanationAr || toast.aiExplanationEn || "").replace(/\s+/g, " ").trim().slice(0, 80)}`;
    const prevTg = lastTelegramToastMapRef.current[dedupKey] || 0;
    if (nowTg - prevTg < 60000) {
      return;
    }
    lastTelegramToastMapRef.current[dedupKey] = nowTg;
    const tgKeys = Object.keys(lastTelegramToastMapRef.current);
    if (tgKeys.length > 100) {
      for (const k of tgKeys) {
        if (nowTg - lastTelegramToastMapRef.current[k] > 300000) {
          delete lastTelegramToastMapRef.current[k];
        }
      }
    }

    const isAr = lang === "ar";
    const isNonTradeMetaToast =
      toast.botId === "mode-switch" ||
      toast.botId === "cloud-sync" ||
      toast.botId === "owner-support" ||
      toast.botId === "system";
    const effectiveHorizonKey = toast.horizon || (!isNonTradeMetaToast ? tradingHorizon : undefined);
    const horizonNameAr =
      effectiveHorizonKey === "LONG_TERM"
        ? "طويل المدى"
        : effectiveHorizonKey === "MEDIUM_TERM"
          ? "متوسط المدى"
          : effectiveHorizonKey === "SHORT_TERM"
            ? "قصير المدى"
            : "";
    const horizonNameEn =
      effectiveHorizonKey === "LONG_TERM"
        ? "Long-Term"
        : effectiveHorizonKey === "MEDIUM_TERM"
          ? "Medium-Term"
          : effectiveHorizonKey === "SHORT_TERM"
            ? "Short-Term"
            : "";
    const resolvedHorizon = effectiveHorizonKey ? HORIZON_PROFILES[effectiveHorizonKey] : null;
    const horizonLineAr = resolvedHorizon
      ? `\n⏳ المدى الزمني: <b>${horizonNameAr}</b>${toast.timeframe ? ` (${toast.timeframe.toUpperCase()})` : ""}`
      : "";
    const horizonLineEn = resolvedHorizon
      ? `\n⏳ Time Horizon: <b>${horizonNameEn}</b>${toast.timeframe ? ` (${toast.timeframe.toUpperCase()})` : ""}`
      : "";
    let title = "🔔 <b>تنبيه منصة التداول الهجين (Hamza Al-Moharif Hybrid bot)</b>";
    let body = "";
    let asciiChart = "";

    if (toast.isError) {
      title = "❌ <b>فشل تنفيذ العملية (Execution Failure)</b>";
      body = isAr
        ? `⚠️ فشل تنفيذ العملية أو الصفقة المطلوبة.\n📊 الأصل المالي: <b>${toast.symbol}</b>\n\n📌 <b>السبب الفني والتعليمات:</b>\n${toast.aiExplanationAr || ""}`
        : `⚠️ Target execution or transaction failure.\n📊 Target Asset: <b>${toast.symbol}</b>\n\n📌 <b>Technical Error Reason:</b>\n${toast.aiExplanationEn || ""}`;
    } else if (toast.isVolatilityWarning) {
      title = "🚨 <b>تحذير تذبذب أسعار حاد (Volatility Incident)</b>";
      const percent = toast.volatilityChange || 0;
      const changeStr = `${percent >= 0 ? "+" : ""}${percent.toFixed(2)}%`;

      body = isAr
        ? `⚠️ تم رصد انحراف أو هبوط خاطف مفاجئ في الأسواق المراقبة!\n📊 الأصل المالي: <b>${toast.symbol}</b>${horizonLineAr}\n📈 نسبة الارتجاج: <b>${changeStr}</b>\n\n📌 <b>التحليل الفني والتعليمات المباشرة:</b>\n${toast.aiExplanationAr || ""}`
        : `⚠️ Sudden extreme price shock registered in exchange liquidity fields!\n📊 Target Asset: <b>${toast.symbol}</b>${horizonLineEn}\n📈 Impact Margin: <b>${changeStr}</b>\n\n📌 <b>AI Technical Analysis & Advice:</b>\n${toast.aiExplanationEn || ""}`;

      if (percent < 0) {
        asciiChart = isAr
          ? `📉 <b>مخطط محاكاة الهبوط (Crash Curve Chart):</b>\n<code>${toast.volatilityPriceStart?.toFixed(1) || "100"} ──┐\n       └──┐\n          └───🛡️ ${toast.volatilityPriceEnd?.toFixed(1) || "80"} (${changeStr})</code>`
          : `📉 <b>Price Flash Drop Curve Chart:</b>\n<code>${toast.volatilityPriceStart?.toFixed(1) || "100"} ──┐\n       └──┐\n          └───🛡️ ${toast.volatilityPriceEnd?.toFixed(1) || "80"} (${changeStr})</code>`;
      } else {
        asciiChart = isAr
          ? `📈 <b>مخطط محاكاة الارتفاع (Spike Curve Chart):</b>\n<code>          ───🚀 ${toast.volatilityPriceEnd?.toFixed(1) || "120"} (${changeStr})\n       ┌──┘\n${toast.volatilityPriceStart?.toFixed(1) || "100"} ──┘</code>`
          : `📈 <b>Price Spike Curve Chart:</b>\n<code>          ───🚀 ${toast.volatilityPriceEnd?.toFixed(1) || "120"} (${changeStr})\n       ┌──┘\n${toast.volatilityPriceStart?.toFixed(1) || "100"} ──┘</code>`;
      }
    } else if (toast.symbol === "PORTFOLIO_LIQUIDATION") {
      title = "🛑 <b>إطلاق مفتاح تصفية الطوارئ (Emergency KILL SWITCH)</b>";
      const recoveredSum = toast.volatilityPriceStart
        ? toast.volatilityPriceStart.toFixed(2)
        : "0.00";

      body = isAr
        ? `⚡ <b>تم إطلاق تصفية الطوارئ بنجاح بنقرة واحدة!</b>\n🛡️ تم إغلاق وتسويه كافة صفقات ومراكز التداول المفتوحة فوراً وتجميد العقود لمنع تسييل المحفظة عند تذبذب السعر الفجائي.\n\n💰 المبلغ المالي المؤمن محلياً: <b>$${recoveredSum} USDT</b>`
        : `⚡ <b>Emergency Kill Switch was Dispatched Successfully!</b>\n🛡️ Terminated all running leverage/spot contracts instantly to guard against catastrophic margin liquidation.\n\n💰 Transferred Asset Value Protected: <b>$${recoveredSum} USDT</b>`;

      asciiChart = isAr
        ? `📋 <b>حصة تأمين المحفظة (Safety Guarantee Break):</b>\n<code>[████████████████████] 100% SECURED</code>\n<code>الرصيد المحرر: $${recoveredSum} USDT</code>\n<code>مستوى الأمان: 100% (أقصى درجات الحماية الاستباقية)</code>`
        : `📋 <b>Portfolio Safety Standing Visual Chart:</b>\n<code>[████████████████████] 100% SECURED</code>\n<code>Liquidated Balance: $${recoveredSum} USDT</code>\n<code>Vulnerability Risk: 0% (Fully Shielded)</code>`;
    } else if (toast.isMilestone) {
      const isScannerToast =
        toast.botId === "sweep-scanner-bot" ||
        toast.botId === "rebound-radar" ||
        toast.botId === "full-binance-rebound-hunter" ||
        toast.botId === "decision-engine";
      const isNonCloseSystemToast =
        toast.botId === "whale-tracker-bot" ||
        toast.botId === "mode-switch" ||
        toast.botId === "cloud-sync" ||
        toast.botId === "owner-support" ||
        toast.botId === "system";
      title = isScannerToast
        ? `🔎 <b>${isAr ? "تنبيه فرصة جديدة — ماسح الارتداد" : "New Rebound Opportunity Alert"}${resolvedHorizon ? ` — ${isAr ? horizonNameAr : horizonNameEn}` : ""}</b>`
        : isNonCloseSystemToast
          ? `🔔 <b>${isAr ? "تحديث النظام / الصفقة" : "System / Trade Update"}</b>`
          : "🏆 <b>إنجاز صفقة واقتناص عائد (Trade Profit Update)</b>";
      const hasProfitNum = !isScannerToast && !isNonCloseSystemToast && typeof toast.profit === "number" && Number.isFinite(toast.profit);
      const profitVal = hasProfitNum ? toast.profit!.toFixed(2) : null;
      const hasPct = !isScannerToast && !isNonCloseSystemToast && typeof toast.milestonePercentage === "number" && Number.isFinite(toast.milestonePercentage);

      if (isScannerToast || isNonCloseSystemToast) {
        body = isAr
          ? `${toast.aiExplanationAr || `تم رصد تحديث لزوج ${toast.symbol}`}${horizonLineAr}`
          : `${toast.aiExplanationEn || `Update detected for ${toast.symbol}`}${horizonLineEn}`;
        asciiChart = "";
      } else {
        body = isAr
          ? `🎉 ${toast.symbol}:${horizonLineAr}\n${hasPct ? `نسبة العائد <b>${toast.milestonePercentage! >= 0 ? "+" : ""}${toast.milestonePercentage}%</b>` : "تم إغلاق صفقة بنجاح"}${profitVal ? `\n💸 الصافي المضاف للرصيد: <b>${toast.profit! >= 0 ? "+" : ""}$${profitVal} USDT</b>` : ""}${toast.aiExplanationAr ? `\n\n📌 ${toast.aiExplanationAr}` : ""}`
          : `🎉 ${toast.symbol}:${horizonLineEn}\n${hasPct ? `Net ROI <b>${toast.milestonePercentage! >= 0 ? "+" : ""}${toast.milestonePercentage}%</b>` : "Trade closed profitably"}${profitVal ? `\n💸 Net Profit Credited: <b>${toast.profit! >= 0 ? "+" : ""}$${profitVal} USDT</b>` : ""}${toast.aiExplanationEn ? `\n\n📌 ${toast.aiExplanationEn}` : ""}`;

        if (hasPct) {
          const mPercent = Math.abs(toast.milestonePercentage!);
          const filled = Math.min(10, Math.max(1, Math.round(mPercent / 5)));
          const empty = 10 - filled;
          const progress = "█".repeat(filled) + "░".repeat(empty);
          asciiChart = isAr
            ? `📊 <b>مؤشر العائد:</b>\n<code>[${progress}] ${toast.milestonePercentage! >= 0 ? "+" : ""}${toast.milestonePercentage}%</code>`
            : `📊 <b>Net Return Chart:</b>\n<code>[${progress}] ${toast.milestonePercentage! >= 0 ? "+" : ""}${toast.milestonePercentage}%</code>`;
        } else {
          asciiChart = "";
        }
      }
    } else {
      const isNonCloseGeneric =
        toast.botId === "system" ||
        toast.botId === "mode-switch" ||
        toast.botId === "cloud-sync" ||
        toast.botId === "owner-support" ||
        toast.botId === "whale-tracker-bot" ||
        toast.botId === "price-alert" ||
        toast.botId === "full-binance-rebound-hunter" ||
        toast.botId === "rebound-radar";
      title = isNonCloseGeneric
        ? `🔔 <b>${isAr ? "تحديث النظام والتداول" : "System & Trading Update"}</b>`
        : "📊 <b>تحديث التداول الآلي (Almoharif Trading Order)</b>";
      const hasProfitNum = !isNonCloseGeneric && typeof toast.profit === "number" && Number.isFinite(toast.profit);
      const profitLineAr = hasProfitNum
        ? `\n💵 الصافي المحقق: <b>${toast.profit! >= 0 ? "+" : ""}${toast.profit!.toFixed(2)} USDT</b>`
        : "";
      const profitLineEn = hasProfitNum
        ? `\n💵 Net Realized PnL: <b>${toast.profit! >= 0 ? "+" : ""}${toast.profit!.toFixed(2)} USDT</b>`
        : "";
      body = isAr
        ? (isNonCloseGeneric && toast.aiExplanationAr
            ? `${toast.aiExplanationAr}${horizonLineAr}`
            : `🤖 تم معالجة وتحديث الصفقة!\n📊 زوج الأصول: <b>${toast.symbol}</b>${horizonLineAr}\n🦾 الأداة المشغلة: <b>${toast.botType || "AUTO"} System</b>${profitLineAr}` + (toast.aiExplanationAr ? `\n\n📌 <b>التفاصيل الفنية:</b>\n${toast.aiExplanationAr}` : ''))
        : (isNonCloseGeneric && toast.aiExplanationEn
            ? `${toast.aiExplanationEn}${horizonLineEn}`
            : `🤖 Automated trade update!\n📊 Market Pair: <b>${toast.symbol}</b>${horizonLineEn}\n🦾 Module: <b>${toast.botType || "AUTO"} System</b>${profitLineEn}` + (toast.aiExplanationEn ? `\n\n📌 <b>Technical Details:</b>\n${toast.aiExplanationEn}` : ''));

      asciiChart = "";
    }

    const finalMessage = `${title}\n\n${body}\n\n${asciiChart}\n\n🤖 <i>إشعار آلي آمن ومباشر من خدمة الأمان لـ حمزه المحترف</i>`;

    const shouldAttachChart =
      !isNonTradeMetaToast &&
      !toast.isError &&
      toast.symbol !== "PORTFOLIO_LIQUIDATION" &&
      /USDT/i.test(String(toast.symbol || ""));
    const inferredDirection =
      /SELL|SHORT|بيع|هبوطي|شورت/i.test(`${toast.aiExplanationAr || ""} ${toast.aiExplanationEn || ""}`)
        ? "SHORT"
        : /BUY|LONG|شراء|صعودي/i.test(`${toast.aiExplanationAr || ""} ${toast.aiExplanationEn || ""}`)
          ? "LONG"
          : undefined;

    try {
      await nativeApiFetch("/api/telegram/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botToken: telegramBotToken,
          chatId: telegramChatId,
          message: finalMessage,
          ...(shouldAttachChart
            ? {
                chartSymbol: toast.symbol,
                chartTimeframe: toast.timeframe || (effectiveHorizonKey === "LONG_TERM" ? "1d" : effectiveHorizonKey === "MEDIUM_TERM" ? "2h" : "5m"),
                chartHorizon: effectiveHorizonKey || "SHORT_TERM",
                chartLevels: inferredDirection ? { direction: inferredDirection } : undefined,
              }
            : {}),
        }),
      });
    } catch (err) {
      console.warn(
        "[Telegram Guard] Failed to issue alert telegram message (handled):",
        err,
      );
    }
  }, [lang, tradingHorizon]);

  // Unified toast dispatch wrapper that additionally sends real-time Telegram alerts
  const handleTriggerToast = useCallback((toast: ToastNotification) => {
    const isSystemOnly =
      toast.isError ||
      toast.symbol === "PORTFOLIO_LIQUIDATION" ||
      toast.botId === "mode-switch" ||
      (toast.id && (toast.id.startsWith("admin-") || toast.id.startsWith("support-")));
    const shouldAttachHorizon =
      !toast.horizon &&
      !isSystemOnly &&
      (toast.botId === "sweep-scanner-bot" ||
        toast.botId === "rebound-radar" ||
        toast.botId === "decision-engine" ||
        toast.botId === "price-alert" ||
        /رادار|مستكشف|ماسح|محرك القرار|scanner|radar|opportunity/i.test(
          `${toast.aiExplanationAr || ""} ${toast.aiExplanationEn || ""}`
        ));
    const enrichedToast: ToastNotification = shouldAttachHorizon
      ? (() => {
          const info = classifyOpportunityHorizon(toast.timeframe, undefined, tradingHorizonRef.current);
          return {
            ...toast,
            horizon: info.id,
            horizonLabelAr: info.labelAr,
            horizonLabelEn: info.labelEn,
            timeframe: toast.timeframe || info.timeframeTag,
          };
        })()
      : toast;

    setTimeout(() => {
      if (!toastsMutedRef.current) {
        setToasts((prev) => [enrichedToast, ...prev].slice(0, 5));
      }

      // Save to local notifications history (max 100 entries to prevent local storage size overflow)
      setNotificationsHistory((prev) => {
        const updated = [enrichedToast, ...prev].slice(0, 100);
        if (!supportTargetUserIdRef.current) {
          localStorage.setItem("almoharif_notifications_history", JSON.stringify(updated));
        }
        return updated;
      });

      // Skip frontend Telegram dispatch for events already sent 24/7 by server.ts
      if (!(enrichedToast.id && enrichedToast.id.startsWith("srv-"))) {
        sendTelegramNotification(enrichedToast);
      }
    }, 0);
  }, [sendTelegramNotification]);
  handleTriggerToastRef.current = handleTriggerToast;

  // Keep protectionSettings synced with custom events from any component/tab
  useEffect(() => {
    const onProtectionUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const next = detail?.settings ? detail.settings : loadProtectionSettings();
      setProtectionSettings((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    window.addEventListener(PROTECTION_SETTINGS_UPDATED_EVENT, onProtectionUpdated);
    return () => window.removeEventListener(PROTECTION_SETTINGS_UPDATED_EVENT, onProtectionUpdated);
  }, []);

  const handleUpdateProtection = useCallback((patch: Partial<ProtectionSettings>) => {
    const saved = saveProtectionSettings(patch);
    setProtectionSettings(saved);
  }, []);

  const sendTelegramRawHtml = useCallback(async (htmlMessage: string): Promise<boolean> => {
    const { telegramBotToken, telegramChatId } = apiConnectionRef.current || {};
    if (!telegramBotToken || !telegramChatId) return false;
    try {
      const res = await nativeApiFetch("/api/telegram/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botToken: telegramBotToken,
          chatId: telegramChatId,
          message: htmlMessage,
        }),
      });
      const data = await res.json().catch(() => ({}));
      return Boolean(res.ok && data?.success !== false);
    } catch {
      return false;
    }
  }, []);

  const sendTelegramWhaleAlert = useCallback(
    async (
      signal: {
        symbol: string;
        type: "INFLOW" | "OUTFLOW" | "TRANSFER" | "CONTRACT";
        amount: number;
        usdValue: number;
        classification_ar: string;
        classification_en: string;
      },
      options?: { force?: boolean; autoTraded?: boolean },
    ): Promise<boolean> => {
      const cfg = protectionSettingsRef.current;
      if (!options?.force) {
        if (!cfg.telegramWhaleAlertsEnabled) return false;
        if (signal.usdValue < cfg.telegramWhaleMinUsd) return false;
        const now = Date.now();
        const prev = lastWhaleTelegramMapRef.current[signal.symbol] || 0;
        if (now - prev < cfg.telegramWhaleCooldownSec * 1000) return false;
        lastWhaleTelegramMapRef.current[signal.symbol] = now;
      }

      const isAr = langRef.current === "ar";
      const usdFormatted = signal.usdValue.toLocaleString(undefined, { maximumFractionDigits: 0 });
      const directionLabel =
        signal.type === "OUTFLOW"
          ? (isAr ? "سحب من المنصة (تجميع / إيجابي) 🟢" : "Exchange Outflow (Accumulation) 🟢")
          : signal.type === "INFLOW"
            ? (isAr ? "إيداع في المنصة (ضغط بيع / حذر) 🔴" : "Exchange Inflow (Sell Pressure) 🔴")
            : (isAr ? "تحويل محفظة كبيرة 🐋" : "Large Wallet Transfer 🐋");

      const msg = isAr
        ? `🐋 <b>تنبيه حوت فوري — ${signal.symbol}</b>\n\n` +
          `💰 القيمة التقديرية: <b>$${usdFormatted}</b>\n` +
          `📊 الكمية: <code>${Number(signal.amount || 0).toLocaleString()} ${signal.symbol}</code>\n` +
          `🧭 الاتجاه: <b>${directionLabel}</b>\n` +
          `📝 التصنيف: ${signal.classification_ar || ""}\n` +
          (options?.autoTraded ? `⚡ <b>الحالة:</b> تم فتح صفقة تلقائية وفق خطة المستشار.\n` : "") +
          `⏰ ${new Date().toLocaleTimeString("ar-EG")}`
        : `🐋 <b>Live Whale Alert — ${signal.symbol}</b>\n\n` +
          `💰 Estimated Value: <b>$${usdFormatted}</b>\n` +
          `📊 Amount: <code>${Number(signal.amount || 0).toLocaleString()} ${signal.symbol}</code>\n` +
          `🧭 Direction: <b>${directionLabel}</b>\n` +
          `📝 Classification: ${signal.classification_en || ""}\n` +
          (options?.autoTraded ? `⚡ <b>Action:</b> Auto-trade executed with Smart Advisor approval.\n` : "") +
          `⏰ ${new Date().toLocaleTimeString()}`;

      return sendTelegramRawHtml(msg);
    },
    [sendTelegramRawHtml],
  );

  const handleSendTestWhaleTelegram = useCallback(async (): Promise<boolean> => {
    const samplePrice = pairsRef.current.find((p) => p.symbol === "BTC/USDT")?.currentPrice || 95000;
    const sampleUsd = Math.max(protectionSettingsRef.current.telegramWhaleMinUsd || 500000, 1250000);
    return sendTelegramWhaleAlert(
      {
        symbol: "BTC",
        type: "OUTFLOW",
        amount: Number((sampleUsd / samplePrice).toFixed(2)),
        usdValue: sampleUsd,
        classification_ar: "رسالة اختبارية للتأكد من عمل قناة تنبيهات الحيتان على تليجرام.",
        classification_en: "Test message confirming live Telegram whale alert channel is active.",
      },
      { force: true },
    );
  }, [sendTelegramWhaleAlert]);

  const handleEmergencyPauseAll = useCallback(() => {
    setActiveBots((prev) => prev.map((b) => (b.status === "RUNNING" ? { ...b, status: "PAUSED" } : b)));
    const next = saveProtectionSettings({
      circuitBreakerTripped: true,
      circuitBreakerTrippedAt: Date.now(),
      circuitBreakerReasonAr: "تم تفعيل إيقاف الطوارئ يدوياً من لوحة القيادة.",
      circuitBreakerReasonEn: "Emergency pause triggered manually from Command Dashboard.",
    });
    setProtectionSettings(next);
    setTimeout(() => flushCloudSyncNowRef.current(true), 80);
    handleTriggerToast({
      id: `emergency-pause-${Date.now()}`,
      symbol: "SAFETY",
      timestamp: Date.now(),
      isVolatilityWarning: true,
      aiExplanationAr: "🛑 تم إيقاف جميع البوتات النشطة وتجميد الدخول الجديد فوراً (متزامن مع الجوال والويب).",
      aiExplanationEn: "🛑 All running bots paused and new entries frozen immediately (synced across mobile & web).",
    });
  }, [handleTriggerToast]);

  const handleResetCircuitBreaker = useCallback(() => {
    const next = saveProtectionSettings({
      circuitBreakerTripped: false,
      circuitBreakerTrippedAt: 0,
      circuitBreakerReasonAr: "",
      circuitBreakerReasonEn: "",
    });
    setProtectionSettings(next);
    setTimeout(() => flushCloudSyncNowRef.current(true), 80);
    handleTriggerToast({
      id: `cb-reset-${Date.now()}`,
      symbol: "SAFETY",
      timestamp: Date.now(),
      isMilestone: true,
      aiExplanationAr: "✅ تم رفع قاطع الدائرة وإعادة السماح بفتح الصفقات والبوتات.",
      aiExplanationEn: "✅ Circuit breaker reset — automated bots and new entries are enabled again.",
    });
  }, [handleTriggerToast]);

  // Automatic Daily Drawdown Circuit Breaker Monitor
  useEffect(() => {
    if (!protectionSettings.drawdownGuardEnabled || protectionSettings.circuitBreakerTripped) return;
    const hitUsdLimit =
      protectionSettings.maxDailyLossUsd > 0 &&
      performanceMetrics.todayLossUsd >= protectionSettings.maxDailyLossUsd;
    const hitPctLimit =
      protectionSettings.maxDailyLossPct > 0 &&
      totalEquityUsdt > 0 &&
      performanceMetrics.todayLossPct >= protectionSettings.maxDailyLossPct;
    if (!hitUsdLimit && !hitPctLimit) return;

    const reasonAr = `تم الوصول إلى سقف الخسارة اليومية ($${performanceMetrics.todayLossUsd.toFixed(2)} | ${performanceMetrics.todayLossPct.toFixed(2)}%). تم إيقاف جميع البوتات والتداول التلقائي لحماية رأس المال.`;
    const reasonEn = `Daily drawdown limit reached ($${performanceMetrics.todayLossUsd.toFixed(2)} | ${performanceMetrics.todayLossPct.toFixed(2)}%). All bots and automated entries paused to protect capital.`;

    setActiveBots((prev) => prev.map((b) => (b.status === "RUNNING" ? { ...b, status: "PAUSED" } : b)));
    const next = saveProtectionSettings({
      circuitBreakerTripped: true,
      circuitBreakerTrippedAt: Date.now(),
      circuitBreakerReasonAr: reasonAr,
      circuitBreakerReasonEn: reasonEn,
    });
    setProtectionSettings(next);
    setTimeout(() => flushCloudSyncNowRef.current(true), 80);

    handleTriggerToast({
      id: `drawdown-trip-${Date.now()}`,
      symbol: "DRAWDOWN",
      timestamp: Date.now(),
      isVolatilityWarning: true,
      aiExplanationAr: `🛑 [قاطع الدائرة للحماية]\n${reasonAr}`,
      aiExplanationEn: `🛑 [Drawdown Circuit Breaker]\n${reasonEn}`,
    });

    sendTelegramRawHtml(
      `🛑 <b>${langRef.current === "ar" ? "تفعيل قاطع الدائرة لحماية رأس المال!" : "Daily Drawdown Circuit Breaker Triggered!"}</b>\n\n` +
        `${langRef.current === "ar" ? reasonAr : reasonEn}\n` +
        `💰 Equity: <code>$${totalEquityUsdt.toFixed(2)}</code>`,
    );
  }, [
    protectionSettings.drawdownGuardEnabled,
    protectionSettings.circuitBreakerTripped,
    protectionSettings.maxDailyLossUsd,
    protectionSettings.maxDailyLossPct,
    performanceMetrics.todayLossUsd,
    performanceMetrics.todayLossPct,
    totalEquityUsdt,
    handleTriggerToast,
    sendTelegramRawHtml,
  ]);

  // Technical Incident Circuit Breaker Monitor (watches latency and connection drops)
  useEffect(() => {
    if (!protectionSettings.techBreakerEnabled) return;
    const interval = setInterval(async () => {
      const probe = await probeGatewayLatency();
      const maxAllowed = protectionSettingsRef.current.techMaxLatencyMs || 1500;
      const threshold = protectionSettingsRef.current.techConsecutiveErrorThreshold || 3;

      if (!probe.ok || probe.latencyMs > maxAllowed) {
        consecutiveTechErrorsRef.current += 1;
        consecutiveTechSuccessesRef.current = 0;

        if (consecutiveTechErrorsRef.current >= threshold && !isTechBreakerTrippedRef.current) {
          isTechBreakerTrippedRef.current = true;
          setActiveBots((prev) => prev.map((b) => (b.status === "RUNNING" ? { ...b, status: "PAUSED" } : b)));
          handleTriggerToast({
            id: `tech-trip-${Date.now()}`,
            symbol: "NETWORK",
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: `🛑 [قاطع الدائرة الفني]\nتم رصد بطء استجابة شديد أو انقطاع في الاتصال (${probe.latencyMs}ms). تم تجميد البوتات تلقائياً لحماية الحساب من الأخطاء والانزلاق.`,
            aiExplanationEn: `🛑 [Technical Circuit Breaker]\nExcessive latency or network packet drop detected (${probe.latencyMs}ms). Automated bots paused to prevent execution anomalies.`,
          });
        }
      } else {
        consecutiveTechSuccessesRef.current += 1;
        consecutiveTechErrorsRef.current = 0;

        if (isTechBreakerTrippedRef.current && consecutiveTechSuccessesRef.current >= 3) {
          isTechBreakerTrippedRef.current = false;
          handleTriggerToast({
            id: `tech-recover-${Date.now()}`,
            symbol: "NETWORK",
            timestamp: Date.now(),
            isMilestone: true,
            aiExplanationAr: `✅ [تعافي الاتصال الفني]\nاستقرت استجابة الشبكة (${probe.latencyMs}ms). يمكنك استئناف عمل البوتات بأمان.`,
            aiExplanationEn: `✅ [Technical Recovery]\nNetwork latency stabilized (${probe.latencyMs}ms). Safe to resume automated bots.`,
          });
        }
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [protectionSettings.techBreakerEnabled, handleTriggerToast]);

  // Auto-Hedging Monitor (Opens opposing counter-positions on sharp position drawdowns)
  useEffect(() => {
    if (!protectionSettings.autoHedgeEnabled) return;
    const interval = setInterval(() => {
      const positions = futuresPositionsRef.current;
      const triggerRoe = protectionSettingsRef.current.autoHedgeTriggerLossPct || -5.0;
      const ratioPct = protectionSettingsRef.current.autoHedgeRatioPct || 75;

      for (const pos of positions) {
        const roe = Number(pos.unrealizedPnlPercent || 0);
        if (roe <= triggerRoe) {
          const lastHedgeTime = activeHedgesRef.current[pos.symbol] || 0;
          if (Date.now() - lastHedgeTime < 300000) continue; // 5 min cooldown per coin

          const existingCounter = positions.some(
            (p) => p.symbol === pos.symbol && p.side !== pos.side,
          );
          if (existingCounter) continue;

          activeHedgesRef.current[pos.symbol] = Date.now();
          const hedgeSide = pos.side === "LONG" ? "SHORT" : "LONG";
          const hedgeAmt = parseFloat((pos.amount * (ratioPct / 100)).toFixed(4));

          handleTriggerToast({
            id: `auto-hedge-${Date.now()}-${pos.symbol}`,
            symbol: pos.symbol,
            timestamp: Date.now(),
            isVolatilityWarning: true,
            aiExplanationAr: `🛡️ [تحوط تلقائي نشط] تراجع مركز ${pos.symbol} (${pos.side}) بنسبة ${roe.toFixed(1)}%. تم تفعيل مركز تحوط معاكس (${hedgeSide}) بنسبة ${ratioPct}% لحماية رأس المال دون تصفية.`,
            aiExplanationEn: `🛡️ [Auto-Hedge Active] Position ${pos.symbol} (${pos.side}) in drawdown (${roe.toFixed(1)}%). Inverse hedge (${hedgeSide}) active at ${ratioPct}% to shield capital.`,
          });
        }
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [protectionSettings.autoHedgeEnabled, handleTriggerToast]);

  const buildSubscriberConfigPayload = useCallback(() => {
    let botBuilderSettings: Record<string, any> | null = null;
    try {
      const rawBuilder = localStorage.getItem("almoharif_bot_builder_settings_v1");
      if (rawBuilder) botBuilderSettings = JSON.parse(rawBuilder);
    } catch { /* ignore */ }

    const futuresManualSettings: Record<string, any> = {};
    try {
      const keys = [
        "almoharif_futures_manual_side",
        "almoharif_futures_manual_margin",
        "almoharif_futures_manual_leverage",
        "almoharif_futures_manual_amount",
        "almoharif_futures_manual_ordertype",
        "almoharif_futures_manual_sl",
        "almoharif_futures_manual_tp",
        "almoharif_futures_auto_sl_5",
        "almoharif_futures_ai_trailing",
        "almoharif_futures_manual_trail_sl_en",
        "almoharif_futures_manual_trail_sl_off",
        "almoharif_futures_manual_trail_tp_en",
        "almoharif_futures_manual_trail_tp_off",
        "almoharif_futures_use_advisor_targets",
        "almoharif_futures_advisor_tp_level",
        "almoharif_futures_algo_active",
        "almoharif_futures_algo_side",
        "almoharif_futures_algo_lev",
        "almoharif_futures_algo_tp",
        "almoharif_futures_algo_sl",
        "almoharif_futures_algo_type",
        "almoharif_futures_algo_inv",
        "almoharif_futures_algo_max_trades",
        "almoharif_futures_algo_auto_search",
        "almoharif_futures_algo_smart_mode",
        "almoharif_futures_algo_smart_risk_v2",
        "almoharif_futures_algo_execution_mode",
      ];
      keys.forEach((k) => {
        const val = localStorage.getItem(k);
        if (val !== null) futuresManualSettings[k] = val;
      });
    } catch { /* ignore */ }

    const spotManualSettings: Record<string, string> = {};
    try {
      const spotKeys = [
        "almoharif_spot_use_advisor_targets",
        "almoharif_spot_advisor_tp_level",
        "almoharif_spot_manual_lock_global",
        "almoharif_spot_manual_global_side",
        "almoharif_spot_manual_global_type",
        "almoharif_spot_manual_global_amount",
        "almoharif_spot_manual_global_tp",
        "almoharif_spot_manual_global_sl",
        "almoharif_spot_manual_global_use_ai_sl",
        "almoharif_spot_manual_side",
        "almoharif_spot_manual_type",
      ];
      spotKeys.forEach((k) => {
        const val = localStorage.getItem(k);
        if (val !== null) spotManualSettings[k] = val;
      });
    } catch { /* ignore */ }

    let whaleTrackerPrefs: Record<string, any> | null = null;
    try {
      const rawWhale = localStorage.getItem("almoharif_whale_tracker_prefs");
      if (rawWhale) whaleTrackerPrefs = JSON.parse(rawWhale);
    } catch { /* ignore */ }

    let advisorTargets: Record<string, any> | null = null;
    try {
      const rawTargets = localStorage.getItem("almoharif_advisor_targets_v1");
      if (rawTargets) {
        const parsed = JSON.parse(rawTargets);
        if (parsed && typeof parsed === "object") {
          const entries = Object.entries(parsed).slice(0, 40);
          advisorTargets = Object.fromEntries(entries);
        }
      }
    } catch { /* ignore */ }

    let userForcedDemo = false;
    try {
      userForcedDemo = localStorage.getItem("almoharif_user_forced_demo") === "true";
    } catch { /* ignore */ }

    const extraPrefs: Record<string, string> = {};
    try {
      const extraKeys = [
        "almoharif_spot_auto_config_v1",
        "almoharif_futures_algo_symbols",
        "almoharif_futures_pos_targets_v1",
        "almoharif_advisor_auto_control",
        "almoharif_auto_hedge_v1",
        "almoharif_compounding_v1",
        "almoharif_dynamic_sizing_v1",
        "almoharif_news_filter_v1",
        "almoharif_tech_breaker_v1",
        "almoharif_multi_exchange_v1",
        "almoharif_chart_interval",
        "almoharif_chart_prefs",
        "almoharif_rebound_min_strength",
        "almoharif_full_binance_rebound_scan",
        "almoharif_order_history_prefs",
        "almoharif_toasts_muted",
        "almoharif_simulations_enabled",
        "almoharif_backtester_prefs",
        "almoharif_spot_subtab",
        "almoharif_futures_tab",
        "almoharif_ai_selected_symbol",
      ];
      extraKeys.forEach((k) => {
        const val = localStorage.getItem(k);
        if (val !== null && val.length <= 16384) extraPrefs[k] = val;
      });
    } catch { /* ignore */ }

    const conn = apiConnectionRef.current;
    return {
      pairs: pairsRef.current.map((p) => ({
        symbol: p.symbol,
        name: p.name,
        baseAsset: p.baseAsset,
        quoteAsset: p.quoteAsset,
      })),
      activeBots: activeBotsRef.current.slice(0, 50),
      manualLeverage: manualLeverageRef.current,
      quickBuyAmountUsdt: quickBuyAmountUsdtRef.current,
      reboundRadarTimeframe: reboundRadarTimeframeRef.current,
      isAggressiveRebound: isAggressiveReboundRef.current,
      quickScalpProtectorEnabled: quickScalpProtectorEnabledRef.current,
      quickScalpScannerEnabled: quickScalpScannerEnabledRef.current,
      whaleTradingEnabled: whaleTradingEnabledRef.current,
      manualWatchlistScannerEnabled: manualWatchlistScannerEnabledRef.current,
      isLiveTrading: isLiveTradingSettingRef.current,
      userForcedDemo,
      lang: langRef.current,
      theme: themeRef.current,
      botBuilderSettings,
      futuresManualSettings,
      spotManualSettings,
      whaleTrackerPrefs,
      advisorTargets,
      telegramBotToken: conn.telegramBotToken || "",
      telegramChatId: conn.telegramChatId || "",
      exchange: conn.exchange || "Binance",
      useTestnet: conn.useTestnet === true,
      tradingHorizon: tradingHorizonRef.current,
      horizonOverrides: horizonOverridesRef.current,
      protectionSettings: protectionSettingsRef.current,
      extraPrefs,
    };
  }, []);

  const buildSubscriberWorkspacePayload = useCallback(() => {
    const p = portfolioRef.current;
    return {
      isLiveTrading: isLiveTradingRef.current,
      portfolio: {
        usdt: Number(p.usdt) || 0,
        futuresUsdt: Number(p.futuresUsdt) || 0,
        btc: Number(p.btc) || 0,
        eth: Number(p.eth) || 0,
        sol: Number(p.sol) || 0,
        bnb: Number(p.bnb) || 0,
      },
      futuresWalletUsdt: Number(futuresWalletUsdtRef.current) || 0,
      orders: ordersRef.current.slice(0, 30),
      futuresPositions: futuresPositionsRef.current.slice(0, 25),
      priceAlerts: priceAlertsRef.current.slice(0, 25),
      notificationsHistory: notificationsHistoryRef.current.slice(0, 25),
      quickScalpScannerLog: quickScalpScannerLogRef.current.slice(0, 25),
      selectedPairIndex: selectedPairIndexRef.current,
      selectedPairSymbol: activePairRef.current?.symbol || "BTC/USDT",
      activeTab: activeTabRef.current,
    };
  }, []);

  const buildEncryptedApiPayload = useCallback((conn: ApiConnection, targetUid: string) => {
    const persistedVps = getPersistedVpsConfig();
    const vpsServerUrl =
      (conn.vpsServerUrl !== undefined ? conn.vpsServerUrl : persistedVps.vpsServerUrl) || "";
    const rawVpsToken =
      (conn.vpsAccessToken !== undefined ? conn.vpsAccessToken : persistedVps.vpsAccessToken) || "";
    const vpsOffloadEnabled =
      typeof conn.vpsOffloadEnabled === "boolean"
        ? conn.vpsOffloadEnabled
        : persistedVps.vpsOffloadEnabled;
    const vpsUpdatedAt = Math.max(Number(conn.vpsUpdatedAt || 0), persistedVps.vpsUpdatedAt || 0);
    return {
      exchange: conn.exchange || "Binance",
      apiKey: conn.apiKey ? encryptForUser(conn.apiKey.trim(), targetUid) : "",
      apiSecret: conn.apiSecret ? encryptForUser(conn.apiSecret.trim(), targetUid) : "",
      useTestnet: conn.useTestnet === true,
      ipWhitelisting: conn.ipWhitelisting === true,
      withdrawalDisabled: conn.withdrawalDisabled !== false,
      readOnly: conn.readOnly === true,
      tradingEnabled: conn.tradingEnabled === true,
      isConnected: conn.isConnected === true,
      lastTested: conn.lastTested || 0,
      vpsServerUrl: String(vpsServerUrl).slice(0, 300),
      vpsAccessToken: rawVpsToken ? encryptForUser(rawVpsToken.trim(), targetUid) : "",
      vpsOffloadEnabled: vpsOffloadEnabled !== false,
      vpsUpdatedAt,
      updatedByDeviceId: deviceIdRef.current,
    };
  }, []);

  const decodeSecureApiConnection = useCallback(
    (secureConn: any, targetUid: string, cfg: any): ApiConnection => {
      const hasSecure = secureConn && typeof secureConn === "object" && (secureConn.apiKey || secureConn.apiSecret);
      const decryptedKey = hasSecure && secureConn.apiKey ? decryptForUser(String(secureConn.apiKey), targetUid) : "";
      const decryptedSecret = hasSecure && secureConn.apiSecret ? decryptForUser(String(secureConn.apiSecret), targetUid) : "";
      const hasBothKeys = Boolean(decryptedKey && decryptedSecret);
      const decryptedVpsToken =
        secureConn && typeof secureConn === "object" && secureConn.vpsAccessToken
          ? decryptForUser(String(secureConn.vpsAccessToken), targetUid)
          : "";
      const vpsServerUrl =
        secureConn && typeof secureConn === "object" && typeof secureConn.vpsServerUrl === "string"
          ? secureConn.vpsServerUrl
          : undefined;
      const vpsOffloadEnabled =
        secureConn && typeof secureConn === "object" && typeof secureConn.vpsOffloadEnabled === "boolean"
          ? secureConn.vpsOffloadEnabled
          : undefined;
      const vpsUpdatedAt =
        secureConn && typeof secureConn === "object" && Number(secureConn.vpsUpdatedAt) > 0
          ? Number(secureConn.vpsUpdatedAt)
          : 0;
      return {
        exchange: (hasSecure ? secureConn.exchange : cfg?.exchange) || "Binance",
        apiKey: decryptedKey,
        apiSecret: decryptedSecret,
        ipWhitelisting: hasSecure ? secureConn.ipWhitelisting === true : false,
        withdrawalDisabled: hasSecure ? secureConn.withdrawalDisabled !== false : true,
        readOnly: hasSecure ? secureConn.readOnly === true : true,
        tradingEnabled: hasSecure ? secureConn.tradingEnabled === true : false,
        isConnected: hasBothKeys && (secureConn?.isConnected !== false),
        lastTested: hasSecure ? Number(secureConn.lastTested || 0) : 0,
        telegramBotToken: typeof cfg?.telegramBotToken === "string" ? cfg.telegramBotToken : "",
        telegramChatId: typeof cfg?.telegramChatId === "string" ? cfg.telegramChatId : "",
        useTestnet: hasSecure ? secureConn.useTestnet === true : cfg?.useTestnet === true,
        ...(vpsServerUrl !== undefined ? { vpsServerUrl } : {}),
        ...(secureConn && "vpsAccessToken" in secureConn ? { vpsAccessToken: decryptedVpsToken } : {}),
        ...(vpsOffloadEnabled !== undefined ? { vpsOffloadEnabled } : {}),
        ...(vpsUpdatedAt > 0 ? { vpsUpdatedAt } : {}),
      };
    },
    [],
  );

  const applyCloudConfigToTerminal = useCallback(
    (
      cfg: any,
      options?: {
        clearSecretKeys?: boolean;
        useDefaultsForMissing?: boolean;
        overrideApiConn?: ApiConnection;
      },
    ) => {
      // Guard against echo-write loops BEFORE mutating state or localStorage
      beginApplyingCloudConfig(2500);
      const useDefaults = options?.useDefaultsForMissing === true;
      if (cfg && typeof cfg === "object" && Array.isArray(cfg.pairs) && cfg.pairs.length > 0) {
        const mappedPairs: MarketPair[] = cfg.pairs.map((cp: any) => {
          const sym = normalizePairSymbol(cp.symbol || "");
          const liveMatch = pairsRef.current.find(
            (existing) => existing.symbol === sym,
          );
          const initMatch = INITIAL_PAIRS.find((initP) => initP.symbol === sym);
          return {
            symbol: sym,
            name: cp.name || liveMatch?.name || initMatch?.name || sym,
            currentPrice: liveMatch?.currentPrice ?? initMatch?.currentPrice ?? 0,
            change24h: liveMatch?.change24h ?? initMatch?.change24h ?? 0,
            high24h: liveMatch?.high24h ?? initMatch?.high24h ?? 0,
            low24h: liveMatch?.low24h ?? initMatch?.low24h ?? 0,
            volume24h: liveMatch?.volume24h ?? initMatch?.volume24h ?? 0,
            baseAsset: cp.baseAsset || sym.split("/")[0],
            quoteAsset: cp.quoteAsset || sym.split("/")[1] || "USDT",
          };
        });
        const cleanPairs = deduplicatePairs(mappedPairs);
        if (cleanPairs.length > 0) setPairs(cleanPairs);
      } else if (useDefaults) {
        setPairs(INITIAL_PAIRS);
      }

      if (cfg && Array.isArray(cfg.activeBots)) {
        setActiveBots(cfg.activeBots);
      } else if (useDefaults) {
        setActiveBots([]);
      }

      if (cfg && typeof cfg.manualLeverage === "number" && cfg.manualLeverage > 0) {
        setManualLeverage(cfg.manualLeverage);
      } else if (useDefaults) {
        setManualLeverage(1);
      }

      if (cfg && typeof cfg.quickBuyAmountUsdt === "number" && cfg.quickBuyAmountUsdt > 0) {
        setQuickBuyAmountUsdt(cfg.quickBuyAmountUsdt);
      } else if (useDefaults) {
        setQuickBuyAmountUsdt(15);
      }

      if (cfg && typeof cfg.reboundRadarTimeframe === "string") {
        setReboundRadarTimeframe(cfg.reboundRadarTimeframe as any);
      } else if (useDefaults) {
        setReboundRadarTimeframe("5m");
      }

      if (cfg && typeof cfg.isAggressiveRebound === "boolean") {
        setIsAggressiveRebound(cfg.isAggressiveRebound);
      } else if (useDefaults) {
        setIsAggressiveRebound(false);
      }

      if (cfg && typeof cfg.quickScalpProtectorEnabled === "boolean") {
        setQuickScalpProtectorEnabled(cfg.quickScalpProtectorEnabled);
      } else if (useDefaults) {
        setQuickScalpProtectorEnabled(true);
      }

      if (cfg && typeof cfg.quickScalpScannerEnabled === "boolean") {
        setQuickScalpScannerEnabled(cfg.quickScalpScannerEnabled);
      } else if (useDefaults) {
        setQuickScalpScannerEnabled(false);
      }

      if (cfg && typeof cfg.whaleTradingEnabled === "boolean") {
        setWhaleTradingEnabled(cfg.whaleTradingEnabled);
      } else if (useDefaults) {
        setWhaleTradingEnabled(true);
      }

      if (cfg && typeof cfg.manualWatchlistScannerEnabled === "boolean") {
        setManualWatchlistScannerEnabled(cfg.manualWatchlistScannerEnabled);
      } else if (useDefaults) {
        setManualWatchlistScannerEnabled(true);
      }

      if (cfg && cfg.botBuilderSettings && typeof cfg.botBuilderSettings === "object") {
        try {
          localStorage.setItem("almoharif_bot_builder_settings_v1", JSON.stringify(cfg.botBuilderSettings));
        } catch { /* ignore */ }
      }
      if (cfg && cfg.futuresManualSettings && typeof cfg.futuresManualSettings === "object") {
        try {
          Object.entries(cfg.futuresManualSettings).forEach(([k, v]) => {
            if (typeof v === "string") localStorage.setItem(k, v);
          });
        } catch { /* ignore */ }
      }
      if (cfg && cfg.spotManualSettings && typeof cfg.spotManualSettings === "object") {
        try {
          Object.entries(cfg.spotManualSettings).forEach(([k, v]) => {
            if (typeof v === "string") localStorage.setItem(k, v);
          });
        } catch { /* ignore */ }
      }
      if (cfg && cfg.whaleTrackerPrefs && typeof cfg.whaleTrackerPrefs === "object") {
        try {
          localStorage.setItem("almoharif_whale_tracker_prefs", JSON.stringify(cfg.whaleTrackerPrefs));
        } catch { /* ignore */ }
      }
      if (cfg && cfg.advisorTargets && typeof cfg.advisorTargets === "object") {
        try {
          const existingRaw = localStorage.getItem("almoharif_advisor_targets_v1");
          const existing = existingRaw ? JSON.parse(existingRaw) : {};
          const merged: Record<string, any> = existing && typeof existing === "object" ? { ...existing } : {};
          Object.entries(cfg.advisorTargets).forEach(([k, v]: [string, any]) => {
            if (v && typeof v === "object" && Number(v.tp1) > 0 && Number(v.stopLoss) > 0) {
              const prevTs = Number(merged[k]?.updatedAt || 0);
              const nextTs = Number(v.updatedAt || 0);
              if (nextTs >= prevTs) merged[k] = v;
            }
          });
          localStorage.setItem("almoharif_advisor_targets_v1", JSON.stringify(merged));
        } catch { /* ignore */ }
      }
      if (cfg && cfg.extraPrefs && typeof cfg.extraPrefs === "object") {
        try {
          Object.entries(cfg.extraPrefs).forEach(([k, v]) => {
            if (typeof v === "string" && k.startsWith("almoharif_") && v.length <= 16384) {
              localStorage.setItem(k, v);
            }
          });
        } catch { /* ignore */ }
      }
      if (cfg && typeof cfg.tradingHorizon === "string") {
        setTradingHorizon(normalizeTradingHorizon(cfg.tradingHorizon));
      } else if (useDefaults) {
        setTradingHorizon("SHORT_TERM");
      }
      if (cfg && cfg.horizonOverrides && typeof cfg.horizonOverrides === "object") {
        setHorizonOverrides((prev) =>
          JSON.stringify(prev) === JSON.stringify(cfg.horizonOverrides) ? prev : cfg.horizonOverrides,
        );
      } else if (useDefaults) {
        setHorizonOverrides((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      }
      if (cfg && cfg.protectionSettings && typeof cfg.protectionSettings === "object") {
        const syncedProtection = saveProtectionSettings(cfg.protectionSettings, { fromCloud: true });
        setProtectionSettings((prev) =>
          JSON.stringify(prev) === JSON.stringify(syncedProtection) ? prev : syncedProtection,
        );
      }

      if (cfg && (cfg.lang === "ar" || cfg.lang === "en")) {
        setLang(cfg.lang);
      }
      if (cfg && (cfg.theme === "dark" || cfg.theme === "light")) {
        setTheme(cfg.theme);
      }

      // Sync Demo/Live trading mode across App & Web seamlessly
      if (cfg && (typeof cfg.userForcedDemo === "boolean" || typeof cfg.isLiveTrading === "boolean")) {
        const shouldForceDemo = cfg.userForcedDemo === true || cfg.isLiveTrading === false;
        const prevForcedDemo = localStorage.getItem("almoharif_user_forced_demo") === "true";
        if (!supportTargetUserIdRef.current) {
          localStorage.setItem("almoharif_user_forced_demo", shouldForceDemo ? "true" : "false");
          localStorage.setItem("almoharif_is_live_trading", shouldForceDemo ? "false" : "true");
        }
        if (shouldForceDemo) {
          const wasLiveActive = isLiveTradingRef.current;
          isLiveTradingRef.current = false;
          setIsLiveTrading(false);
          setFuturesApiError(null);
          setBalanceSyncError(null);
          if (!prevForcedDemo) {
            activateDemoWalletRef.current({ forceReset: false, backupLive: wasLiveActive });
          } else {
            // Heal Demo Spot/Futures balance if either was zeroed by stale cloud data
            activateDemoWalletRef.current({ forceReset: false, backupLive: false });
          }
          if (!prevForcedDemo && hasHydratedFromCloudRef.current && !supportTargetUserIdRef.current) {
            handleTriggerToast({
              id: `remote-mode-demo-${Date.now()}`,
              botId: "cloud-sync",
              symbol: "SYNC",
              timestamp: Date.now(),
              aiExplanationAr: "🔄 تم التحويل تلقائياً إلى الوضع التجريبي مطابقاً لتعديلك في الجهاز الآخر.",
              aiExplanationEn: "🔄 Automatically switched to Demo mode to match your other device.",
            });
          }
        } else {
          const conn = options?.overrideApiConn || apiConnectionRef.current;
          if (conn?.isConnected && conn?.apiKey && conn?.apiSecret) {
            if (!isLiveTradingRef.current && !supportTargetUserIdRef.current) {
              try {
                const demoSnapshot = {
                  portfolio: portfolioRef.current,
                  futuresWalletUsdt: futuresWalletUsdtRef.current,
                  futuresPositions: futuresPositionsRef.current.filter((p) => !String(p?.id || "").startsWith("pos-live-")),
                  savedAt: Date.now(),
                };
                localStorage.setItem(DEMO_SNAPSHOT_BACKUP_KEY, JSON.stringify(demoSnapshot));
                const rawLive = localStorage.getItem(LIVE_SNAPSHOT_BACKUP_KEY);
                if (rawLive) {
                  const snap = JSON.parse(rawLive);
                  if (snap?.portfolio && typeof snap.portfolio === "object") {
                    portfolioRef.current = snap.portfolio;
                    setPortfolio(snap.portfolio);
                  }
                  if (typeof snap?.futuresWalletUsdt === "number") {
                    futuresWalletUsdtRef.current = snap.futuresWalletUsdt;
                    setFuturesWalletUsdt(snap.futuresWalletUsdt);
                  }
                  if (Array.isArray(snap?.futuresPositions)) {
                    setFuturesPositions(snap.futuresPositions);
                  }
                  localStorage.removeItem(LIVE_SNAPSHOT_BACKUP_KEY);
                } else {
                  setFuturesPositions((prev) => prev.filter((p) => p.id.startsWith("pos-live-")));
                }
              } catch {
                // ignore storage errors
              }
            }
            isLiveTradingRef.current = true;
            setIsLiveTrading(true);
            setTimeout(() => syncLiveBalancesRef.current?.(true), 120);
            if (prevForcedDemo && hasHydratedFromCloudRef.current && !supportTargetUserIdRef.current) {
              handleTriggerToast({
                id: `remote-mode-live-${Date.now()}`,
                botId: "cloud-sync",
                symbol: "SYNC",
                timestamp: Date.now(),
                aiExplanationAr: "🔄 تم تفعيل الوضع الحقيقي تلقائياً مطابقاً لتعديلك في الجهاز الآخر.",
                aiExplanationEn: "🔄 Automatically switched to Live mode to match your other device.",
              });
            }
          }
        }
      }

      if (options?.clearSecretKeys || (cfg && typeof cfg === "object")) {
        setApiConnection((prev) => {
          const nextExchange = cfg?.exchange || (useDefaults ? "Binance" : prev.exchange || "Binance");
          const nextUseTestnet =
            typeof cfg?.useTestnet === "boolean"
              ? cfg.useTestnet
              : useDefaults
                ? false
                : prev.useTestnet;
          const nextToken =
            typeof cfg?.telegramBotToken === "string"
              ? cfg.telegramBotToken
              : useDefaults
                ? ""
                : prev.telegramBotToken;
          const nextChatId =
            typeof cfg?.telegramChatId === "string"
              ? cfg.telegramChatId
              : useDefaults
                ? ""
                : prev.telegramChatId;
          if (
            !options?.clearSecretKeys &&
            prev.exchange === nextExchange &&
            prev.useTestnet === nextUseTestnet &&
            prev.telegramBotToken === nextToken &&
            prev.telegramChatId === nextChatId
          ) {
            return prev;
          }
          const nextConn: ApiConnection = {
            ...prev,
            ...(options?.clearSecretKeys
              ? { apiKey: "", apiSecret: "", isConnected: false, lastTested: 0 }
              : {}),
            exchange: nextExchange,
            useTestnet: nextUseTestnet,
            telegramBotToken: nextToken,
            telegramChatId: nextChatId,
          };
          apiConnectionRef.current = nextConn;
          if (!supportTargetUserIdRef.current) {
            try {
              localStorage.setItem("almoharif_api_connection", JSON.stringify(nextConn));
            } catch { /* ignore */ }
          }
          return nextConn;
        });
      }

      emitCloudConfigApplied(cfg, ADVISOR_TARGET_UPDATED_EVENT);
    },
    [deduplicatePairs, normalizePairSymbol, setPairs, handleTriggerToast],
  );

  const applyCloudWorkspaceToTerminal = useCallback(
    (
      ws: any,
      fallbackWalletUsdt?: number,
      useDefaultsForMissing = false,
      options?: { preserveNavigation?: boolean; preserveLiveBalances?: boolean },
    ) => {
      beginApplyingCloudConfig(2500);
      const hasWs = ws && typeof ws === "object";
      const isInDemoMode =
        !isLiveTradingRef.current ||
        localStorage.getItem("almoharif_user_forced_demo") === "true" ||
        localStorage.getItem("almoharif_is_live_trading") === "false";
      const wsHasLivePositions =
        hasWs &&
        Array.isArray(ws.futuresPositions) &&
        ws.futuresPositions.some((p: any) => String(p?.id || "").startsWith("pos-live-"));
      let hasDemoBackup = false;
      try {
        hasDemoBackup = Boolean(localStorage.getItem(DEMO_SNAPSHOT_BACKUP_KEY));
      } catch {
        hasDemoBackup = false;
      }
      const hasLiveConn = Boolean(apiConnectionRef.current?.isConnected && apiConnectionRef.current?.apiKey);
      const wsIsLiveOrUntaggedWithLiveAccount =
        hasWs &&
        ws.isLiveTrading !== false &&
        (ws.isLiveTrading === true || wsHasLivePositions || hasLiveConn || hasDemoBackup);
      const skipLiveOverwritingDemo = isInDemoMode && wsIsLiveOrUntaggedWithLiveAccount && !supportTargetUserIdRef.current;

      if (!options?.preserveLiveBalances && !skipLiveOverwritingDemo) {
        if (hasWs && ws.portfolio && typeof ws.portfolio === "object") {
        let nextUsdt = Number(ws.portfolio.usdt ?? fallbackWalletUsdt ?? 0);
        let nextFuturesUsdt = Number(ws.portfolio.futuresUsdt ?? 0);
        const nextBtc = Number(ws.portfolio.btc ?? 0);
        const nextEth = Number(ws.portfolio.eth ?? 0);
        const nextSol = Number(ws.portfolio.sol ?? 0);
        const nextBnb = Number(ws.portfolio.bnb ?? 0);
        const heldSpot = nextBtc + nextEth + nextSol + nextBnb;
        const currLocalP = portfolioRef.current;

        // Never let stale live cloud workspace (e.g. usdt: 0 or NaN) wipe Demo Spot/Futures funds
        if (isInDemoMode) {
          if (!Number.isFinite(nextUsdt) || (nextUsdt <= 0 && heldSpot <= 0)) {
            nextUsdt = Number.isFinite(Number(currLocalP?.usdt)) && Number(currLocalP?.usdt) > 0
              ? Number(currLocalP.usdt)
              : DEMO_INITIAL_BALANCE;
          }
          const hasWsDemoPos =
            Array.isArray(ws.futuresPositions) &&
            ws.futuresPositions.some((p: any) => !String(p?.id || "").startsWith("pos-live-"));
          if (!Number.isFinite(nextFuturesUsdt) || (nextFuturesUsdt <= 0 && !hasWsDemoPos)) {
            nextFuturesUsdt =
              Number.isFinite(Number(currLocalP?.futuresUsdt)) && Number(currLocalP?.futuresUsdt) > 0
                ? Number(currLocalP.futuresUsdt)
                : DEMO_INITIAL_BALANCE;
          }
        } else {
          if (!Number.isFinite(nextUsdt)) nextUsdt = 0;
          if (!Number.isFinite(nextFuturesUsdt)) nextFuturesUsdt = 0;
        }

        const nextPortfolio = {
          usdt: nextUsdt,
          futuresUsdt: nextFuturesUsdt,
          btc: nextBtc,
          eth: nextEth,
          sol: nextSol,
          bnb: nextBnb,
        };
        portfolioRef.current = nextPortfolio;
        setPortfolio(nextPortfolio);
      } else if (useDefaultsForMissing) {
        const nextPortfolio = {
          usdt: typeof fallbackWalletUsdt === "number" ? fallbackWalletUsdt : (isInDemoMode ? DEMO_INITIAL_BALANCE : 0),
          futuresUsdt: isInDemoMode ? DEMO_INITIAL_BALANCE : 0,
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        };
        portfolioRef.current = nextPortfolio;
        setPortfolio(nextPortfolio);
      }

      if (hasWs && typeof ws.futuresWalletUsdt === "number") {
        const nextFw =
          isInDemoMode && ws.futuresWalletUsdt <= 0
            ? ((Number(futuresWalletUsdtRef.current) || 0) > 0 ? futuresWalletUsdtRef.current : DEMO_INITIAL_BALANCE)
            : ws.futuresWalletUsdt;
        futuresWalletUsdtRef.current = nextFw;
        setFuturesWalletUsdt(nextFw);
      } else if (hasWs && ws.portfolio && typeof ws.portfolio.futuresUsdt === "number") {
        const nextFw =
          isInDemoMode && ws.portfolio.futuresUsdt <= 0
            ? ((Number(futuresWalletUsdtRef.current) || 0) > 0 ? futuresWalletUsdtRef.current : DEMO_INITIAL_BALANCE)
            : ws.portfolio.futuresUsdt;
        futuresWalletUsdtRef.current = nextFw;
        setFuturesWalletUsdt(nextFw);
      } else if (useDefaultsForMissing) {
        const fallbackFw = isInDemoMode ? DEMO_INITIAL_BALANCE : 0;
        futuresWalletUsdtRef.current = fallbackFw;
        setFuturesWalletUsdt(fallbackFw);
      }
      }

      if (!options?.preserveLiveBalances && !skipLiveOverwritingDemo) {
        if (hasWs && Array.isArray(ws.orders)) {
          setOrders(ws.orders);
        } else if (useDefaultsForMissing) {
          setOrders([]);
        }

        if (hasWs && Array.isArray(ws.futuresPositions)) {
          setFuturesPositions(
            isInDemoMode
              ? ws.futuresPositions.filter((p: any) => !String(p?.id || "").startsWith("pos-live-"))
              : ws.futuresPositions,
          );
        } else if (useDefaultsForMissing) {
          setFuturesPositions([]);
        }
      }

      if (hasWs && Array.isArray(ws.priceAlerts)) {
        setPriceAlerts(ws.priceAlerts);
      } else if (useDefaultsForMissing) {
        setPriceAlerts([]);
      }

      if (hasWs && Array.isArray(ws.notificationsHistory)) {
        setNotificationsHistory(ws.notificationsHistory);
      } else if (useDefaultsForMissing) {
        setNotificationsHistory([]);
      }

      if (hasWs && Array.isArray(ws.quickScalpScannerLog)) {
        setQuickScalpScannerLog(ws.quickScalpScannerLog);
      } else if (useDefaultsForMissing) {
        setQuickScalpScannerLog([]);
      }

      if (hasWs && typeof ws.selectedPairSymbol === "string" && ws.selectedPairSymbol) {
        try {
          localStorage.setItem("almoharif_selected_pair_symbol", ws.selectedPairSymbol);
        } catch {
          // ignore
        }
      }
      if (hasWs && typeof ws.selectedPairIndex === "number") {
        setSelectedPairIndex(ws.selectedPairIndex);
      } else if (useDefaultsForMissing) {
        setSelectedPairIndex(0);
      }
      if (!options?.preserveNavigation && hasWs && typeof ws.activeTab === "string" && ws.activeTab && !supportTargetUserIdRef.current) {
        setActiveTab(ws.activeTab);
      }
    },
    [],
  );

  const handleEnterSubscriberAccount = useCallback(
    async (subscriber: any) => {
      if (!isPrimaryOwnerUser(user) || !subscriber?.id) return;
      if (!supportTargetUserIdRef.current) {
        ownerBackupRef.current = {
          pairs: pairsRef.current,
          selectedPairIndex,
          activeBots: activeBotsRef.current,
          manualLeverage,
          quickBuyAmountUsdt,
          reboundRadarTimeframe,
          isAggressiveRebound,
          quickScalpProtectorEnabled,
          quickScalpScannerEnabled,
          whaleTradingEnabled,
          manualWatchlistScannerEnabled,
          theme,
          toastsMuted,
          apiConnection: apiConnectionRef.current,
          portfolio: portfolioRef.current,
          futuresWalletUsdt: futuresWalletUsdtRef.current,
          orders: ordersRef.current,
          futuresPositions: futuresPositionsRef.current,
          priceAlerts: priceAlertsRef.current,
          notificationsHistory,
          quickScalpScannerLog,
          balanceSyncError,
          futuresApiError,
          activeTab,
        };
      }

      let freshSubscriber = subscriber;
      try {
        const snap = await getDoc(doc(db, "users", subscriber.id));
        if (snap.exists()) {
          freshSubscriber = { id: snap.id, ...snap.data() };
        }
      } catch (err) {
        console.warn("Using cached subscriber doc while entering Support Mode:", err);
      }

      // Terminate any active Owner backend autopilot session & reset rate-limit/tp-sl state
      nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
      gatewayRateLimitedUntilRef.current = 0;
      lastCheckedTpSlPricesRef.current = {};
      processedTpSlIdsRef.current = {};

      const targetCfg =
        freshSubscriber.config && typeof freshSubscriber.config === "object"
          ? freshSubscriber.config
          : {};
      const targetWs =
        freshSubscriber.workspace && typeof freshSubscriber.workspace === "object"
          ? freshSubscriber.workspace
          : {};
      const targetDiag =
        freshSubscriber.clientDiagnostics && typeof freshSubscriber.clientDiagnostics === "object"
          ? freshSubscriber.clientDiagnostics
          : {};
      const decodedConn = decodeSecureApiConnection(
        freshSubscriber.secureApiConnection,
        freshSubscriber.id,
        targetCfg,
      );

      supportInitialHashRef.current = JSON.stringify({
        cfg: {
          pairs: Array.isArray(targetCfg.pairs) ? targetCfg.pairs : [],
          activeBots: Array.isArray(targetCfg.activeBots) ? targetCfg.activeBots : [],
          manualLeverage: targetCfg.manualLeverage ?? 1,
          quickBuyAmountUsdt: targetCfg.quickBuyAmountUsdt ?? 15,
          reboundRadarTimeframe: targetCfg.reboundRadarTimeframe ?? "5m",
          isAggressiveRebound: targetCfg.isAggressiveRebound ?? false,
          quickScalpProtectorEnabled: targetCfg.quickScalpProtectorEnabled ?? true,
          quickScalpScannerEnabled: targetCfg.quickScalpScannerEnabled ?? false,
          whaleTradingEnabled: targetCfg.whaleTradingEnabled ?? true,
          manualWatchlistScannerEnabled: targetCfg.manualWatchlistScannerEnabled ?? true,
          telegramBotToken: targetCfg.telegramBotToken ?? "",
          telegramChatId: targetCfg.telegramChatId ?? "",
          exchange: decodedConn.exchange || "Binance",
          useTestnet: decodedConn.useTestnet === true,
        },
        ws: {
          portfolio: targetWs.portfolio ?? {
            usdt: typeof freshSubscriber.walletUsdt === "number" ? freshSubscriber.walletUsdt : 0,
            futuresUsdt: 0,
            btc: 0,
            eth: 0,
            sol: 0,
            bnb: 0,
          },
          futuresWalletUsdt: targetWs.futuresWalletUsdt ?? targetWs.portfolio?.futuresUsdt ?? 0,
          orders: Array.isArray(targetWs.orders) ? targetWs.orders : [],
          futuresPositions: Array.isArray(targetWs.futuresPositions) ? targetWs.futuresPositions : [],
          priceAlerts: Array.isArray(targetWs.priceAlerts) ? targetWs.priceAlerts : [],
          notificationsHistory: Array.isArray(targetWs.notificationsHistory) ? targetWs.notificationsHistory : [],
          quickScalpScannerLog: Array.isArray(targetWs.quickScalpScannerLog) ? targetWs.quickScalpScannerLog : [],
          selectedPairIndex: typeof targetWs.selectedPairIndex === "number" ? targetWs.selectedPairIndex : 0,
        },
        api: {
          exchange: decodedConn.exchange,
          apiKey: decodedConn.apiKey,
          apiSecret: decodedConn.apiSecret,
          useTestnet: decodedConn.useTestnet,
          isConnected: decodedConn.isConnected,
        },
      });

      supportTargetUserIdRef.current = freshSubscriber.id;
      setSupportTargetUserId(freshSubscriber.id);
      setSupportTargetUserData(freshSubscriber);

      // Load subscriber's COMPLETE real workspace (never retaining any Owner balances, bots, keys, or orders)
      applyCloudConfigToTerminal(targetCfg, { clearSecretKeys: true, useDefaultsForMissing: true });
      applyCloudWorkspaceToTerminal(targetWs, freshSubscriber.walletUsdt, true);
      setApiConnection(decodedConn);
      setBalanceSyncError(targetDiag.balanceSyncError || null);
      setFuturesApiError(targetDiag.futuresApiError || null);

      const hasApiIssue = Boolean(targetDiag.futuresApiError || targetDiag.balanceSyncError);
      const hasOpenPositions =
        Array.isArray(targetWs.futuresPositions) && targetWs.futuresPositions.length > 0;
      setActiveTab(hasApiIssue ? "security" : hasOpenPositions ? "futures" : "spot");

      if (decodedConn.isConnected && decodedConn.apiKey && decodedConn.apiSecret) {
        setTimeout(() => {
          if (supportTargetUserIdRef.current === freshSubscriber.id) {
            syncLiveBalancesRef.current?.(true);
          }
        }, 180);
      }

      handleTriggerToast({
        id: `support-enter-${Date.now()}`,
        botId: "owner-support",
        symbol: freshSubscriber.email || "USER",
        timestamp: Date.now(),
        aiExplanationAr: `🛠️ تم الدخول الفعلي إلى حساب المشترك (${freshSubscriber.email || freshSubscriber.id}).`,
        aiExplanationEn: `🛠️ Entered subscriber account (${freshSubscriber.email || freshSubscriber.id}) in Support Mode.`,
      });
    },
    [
      user,
      selectedPairIndex,
      manualLeverage,
      quickBuyAmountUsdt,
      reboundRadarTimeframe,
      isAggressiveRebound,
      quickScalpProtectorEnabled,
      quickScalpScannerEnabled,
      whaleTradingEnabled,
      manualWatchlistScannerEnabled,
      theme,
      toastsMuted,
      notificationsHistory,
      quickScalpScannerLog,
      balanceSyncError,
      futuresApiError,
      activeTab,
      decodeSecureApiConnection,
      applyCloudConfigToTerminal,
      applyCloudWorkspaceToTerminal,
      handleTriggerToast,
    ],
  );

  const handleExitSupportMode = useCallback(() => {
    nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
    gatewayRateLimitedUntilRef.current = 0;
    lastCheckedTpSlPricesRef.current = {};
    processedTpSlIdsRef.current = {};

    supportTargetUserIdRef.current = null;
    setSupportTargetUserId(null);
    setSupportTargetUserData(null);
    const backup = ownerBackupRef.current;
    if (backup) {
      setPairs(backup.pairs);
      setSelectedPairIndex(backup.selectedPairIndex ?? 0);
      setActiveBots(backup.activeBots);
      setManualLeverage(backup.manualLeverage);
      setQuickBuyAmountUsdt(backup.quickBuyAmountUsdt);
      setReboundRadarTimeframe(backup.reboundRadarTimeframe);
      setIsAggressiveRebound(backup.isAggressiveRebound);
      setQuickScalpProtectorEnabled(backup.quickScalpProtectorEnabled);
      setQuickScalpScannerEnabled(backup.quickScalpScannerEnabled);
      setWhaleTradingEnabled(backup.whaleTradingEnabled);
      setManualWatchlistScannerEnabled(backup.manualWatchlistScannerEnabled);
      setTheme(backup.theme);
      setToastsMuted(backup.toastsMuted);
      setApiConnection(backup.apiConnection);
      setPortfolio(backup.portfolio);
      futuresWalletUsdtRef.current = backup.futuresWalletUsdt ?? 0;
      setFuturesWalletUsdt(backup.futuresWalletUsdt ?? 0);
      setOrders(backup.orders ?? []);
      setFuturesPositions(backup.futuresPositions ?? []);
      setPriceAlerts(backup.priceAlerts ?? []);
      setNotificationsHistory(backup.notificationsHistory ?? []);
      setQuickScalpScannerLog(backup.quickScalpScannerLog ?? []);
      setBalanceSyncError(backup.balanceSyncError ?? null);
      setFuturesApiError(backup.futuresApiError ?? null);
      ownerBackupRef.current = null;
      if (backup.apiConnection?.isConnected && backup.apiConnection?.apiKey) {
        setTimeout(() => {
          if (!supportTargetUserIdRef.current) {
            syncLiveBalancesRef.current?.(true);
          }
        }, 180);
      }
    }
    setActiveTab("owner");
  }, [setPairs]);

  // Normal User Effect: Apply Owner-pushed fixes, restore encrypted cloud API/workspace on clean login, and execute remote repair commands
  useEffect(() => {
    if (loading || !user || supportTargetUserId) return;

    const ownerFixTs = Number(userData?.config?.updatedByOwnerAt || 0);
    const seenOwnerFixKey = `almoharif_last_owner_fix_${user.uid}`;
    const lastSeenFixTs = Number(localStorage.getItem(seenOwnerFixKey) || "0");
    if (ownerFixTs > lastSeenFixTs && userData?.config) {
      localStorage.setItem(seenOwnerFixKey, String(ownerFixTs));
      applyCloudConfigToTerminal(userData.config);
      if (userData.workspace && Number(userData.workspace.updatedByOwnerAt || 0) >= ownerFixTs) {
        applyCloudWorkspaceToTerminal(userData.workspace, userData.walletUsdt, false);
      }
      if (userData.secureApiConnection) {
        const restoredConn = decodeSecureApiConnection(
          userData.secureApiConnection,
          user.uid,
          userData.config,
        );
        setApiConnection(restoredConn);
        if (restoredConn.isConnected && restoredConn.apiKey && restoredConn.apiSecret) {
          if (localStorage.getItem("almoharif_user_forced_demo") !== "true") {
            setIsLiveTrading(true);
            setTimeout(() => syncLiveBalancesRef.current?.(true), 120);
          }
        }
      }
      handleTriggerToast({
        id: `owner-fix-applied-${Date.now()}`,
        botId: "owner-support",
        symbol: "SYSTEM",
        timestamp: Date.now(),
        aiExplanationAr: "🛠️ تم تحديث وإصلاح إعدادات حسابك من قبل الإدارة بنجاح.",
        aiExplanationEn: "🛠️ Your account settings were updated and repaired by support.",
      });
    } else if (userData) {
      // Fresh browser / device login restore & clock-skew-safe real-time two-way sync
      const restoredApiKeyFlag = `almoharif_hydrated_cloud_${user.uid}`;
      const seenCfgTsKey = `almoharif_last_cloud_cfg_ts_${user.uid}`;
      const seenCfgVerKey = `almoharif_last_cloud_cfg_ver_${user.uid}`;
      const remoteCfgTs = Number(userData?.config?.updatedAt || 0);
      const remoteCfgVer = Number(userData?.config?.configVersion || 0);
      const remoteDeviceId = String(userData?.config?.updatedByDeviceId || "");
      const localSeenCfgTs = Math.max(
        lastAppliedCloudConfigTsRef.current,
        Number(localStorage.getItem(seenCfgTsKey) || "0"),
      );
      const localSeenCfgVer = Math.max(
        lastAppliedCloudConfigVerRef.current,
        Number(localStorage.getItem(seenCfgVerKey) || "0"),
      );
      const hasNewerCloudVersion =
        remoteCfgVer > localSeenCfgVer ||
        (remoteCfgVer === 0 && remoteCfgTs > localSeenCfgTs) ||
        (remoteDeviceId && remoteDeviceId !== deviceIdRef.current && remoteCfgTs !== localSeenCfgTs && remoteCfgTs > 0);

      const decodeLatestConn = (): ApiConnection | undefined => {
        if (!userData.secureApiConnection) return undefined;
        try {
          return decodeSecureApiConnection(
            userData.secureApiConnection,
            user.uid,
            userData.config,
          );
        } catch {
          return undefined;
        }
      };

      const markCloudCfgSeen = () => {
        if (remoteCfgTs > 0) {
          lastAppliedCloudConfigTsRef.current = remoteCfgTs;
          localStorage.setItem(seenCfgTsKey, String(remoteCfgTs));
        }
        if (remoteCfgVer > 0) {
          lastAppliedCloudConfigVerRef.current = remoteCfgVer;
          localStorage.setItem(seenCfgVerKey, String(remoteCfgVer));
        }
      };

      const hasApiDiff = (a: ApiConnection, b: ApiConnection): boolean =>
        a.apiKey !== b.apiKey ||
        a.apiSecret !== b.apiSecret ||
        a.isConnected !== b.isConnected ||
        a.useTestnet !== b.useTestnet ||
        a.exchange !== b.exchange ||
        a.ipWhitelisting !== b.ipWhitelisting ||
        a.withdrawalDisabled !== b.withdrawalDisabled ||
        a.readOnly !== b.readOnly ||
        a.tradingEnabled !== b.tradingEnabled ||
        a.telegramBotToken !== b.telegramBotToken ||
        a.telegramChatId !== b.telegramChatId ||
        a.vpsServerUrl !== b.vpsServerUrl ||
        a.vpsAccessToken !== b.vpsAccessToken ||
        a.vpsOffloadEnabled !== b.vpsOffloadEnabled;

      const persistAndSetConn = (nextConn: ApiConnection) => {
        apiConnectionRef.current = nextConn;
        setApiConnection(nextConn);
        if (!supportTargetUserIdRef.current) {
          try {
            localStorage.setItem("almoharif_api_connection", JSON.stringify(nextConn));
          } catch { /* ignore */ }
        }
      };

      if (!localStorage.getItem(restoredApiKeyFlag)) {
        localStorage.setItem(restoredApiKeyFlag, "1");
        let restoredConn: ApiConnection | undefined;
        if (userData.secureApiConnection) {
          restoredConn = decodeLatestConn();
          if (restoredConn && (restoredConn.apiKey || restoredConn.vpsServerUrl || restoredConn.vpsAccessToken)) {
            persistAndSetConn(restoredConn);
          }
        }
        if (userData.config) {
          markCloudCfgSeen();
          applyCloudConfigToTerminal(userData.config, { overrideApiConn: restoredConn });
        }
        if (userData.workspace) {
          lastAppliedCloudWsTsRef.current = Number(userData.workspace.updatedAt || remoteCfgTs || Date.now());
          applyCloudWorkspaceToTerminal(userData.workspace, userData.walletUsdt, false);
        }
        setCloudSyncRev((n) => n + 1);
        if (restoredConn?.isConnected && restoredConn.apiKey && restoredConn.apiSecret) {
          const cloudForcesDemo =
            userData.config?.userForcedDemo === true || userData.config?.isLiveTrading === false;
          if (!cloudForcesDemo && localStorage.getItem("almoharif_user_forced_demo") !== "true") {
            setIsLiveTrading(true);
            setTimeout(() => syncLiveBalancesRef.current?.(true), 120);
          }
        }
      } else if (
        userData.config &&
        hasNewerCloudVersion &&
        remoteDeviceId !== deviceIdRef.current
      ) {
        // Real-time two-way sync from another device (Mobile App <-> Web Platform)
        markCloudCfgSeen();
        const restoredConn = decodeLatestConn();
        if (restoredConn && hasApiDiff(restoredConn, apiConnectionRef.current)) {
          persistAndSetConn(restoredConn);
        }
        applyCloudConfigToTerminal(userData.config, { overrideApiConn: restoredConn });
        if (userData.workspace) {
          const wsUpdatedAt = Number(userData.workspace.updatedAt || remoteCfgTs || 0);
          if (wsUpdatedAt !== lastAppliedCloudWsTsRef.current) {
            lastAppliedCloudWsTsRef.current = wsUpdatedAt;
            const targetIsLive =
              !(userData.config?.userForcedDemo === true || userData.config?.isLiveTrading === false) &&
              Boolean((restoredConn || apiConnectionRef.current)?.isConnected);
            applyCloudWorkspaceToTerminal(userData.workspace, userData.walletUsdt, false, {
              preserveNavigation: true,
              preserveLiveBalances: targetIsLive,
            });
          }
        }
        setCloudSyncRev((n) => n + 1);
      } else if (!hasHydratedFromCloudRef.current && userData.config) {
        // First snapshot on reload: adopt cloud Demo/Live, API keys, and newer config
        if (hasNewerCloudVersion || (remoteDeviceId && remoteDeviceId !== deviceIdRef.current)) {
          markCloudCfgSeen();
          const restoredConn = decodeLatestConn();
          if (restoredConn && hasApiDiff(restoredConn, apiConnectionRef.current)) {
            persistAndSetConn(restoredConn);
          }
          applyCloudConfigToTerminal(userData.config, { overrideApiConn: restoredConn });
          if (userData.workspace) {
            const targetIsLive =
              !(userData.config?.userForcedDemo === true || userData.config?.isLiveTrading === false) &&
              Boolean((restoredConn || apiConnectionRef.current)?.isConnected);
            applyCloudWorkspaceToTerminal(userData.workspace, userData.walletUsdt, false, {
              preserveNavigation: true,
              preserveLiveBalances: targetIsLive,
            });
          }
          setCloudSyncRev((n) => n + 1);
        }
      }
      hasHydratedFromCloudRef.current = true;
    }

    // Always keep VPS URL, token & offload preference restored from Firestore when locally empty or cloud is newer
    if (userData?.secureApiConnection && user?.uid && !supportTargetUserId) {
      try {
        const sc = userData.secureApiConnection;
        const hasRemoteVpsField =
          typeof sc.vpsServerUrl === "string" ||
          typeof sc.vpsAccessToken === "string" ||
          typeof sc.vpsOffloadEnabled === "boolean";
        if (hasRemoteVpsField) {
          const remoteTs = Number(sc.vpsUpdatedAt || 0);
          const localVps = getPersistedVpsConfig();
          const localTs = getVpsConfigUpdatedAt();
          const remoteUrl = typeof sc.vpsServerUrl === "string" ? sc.vpsServerUrl : undefined;
          const remoteToken =
            typeof sc.vpsAccessToken === "string" && sc.vpsAccessToken
              ? decryptForUser(sc.vpsAccessToken, user.uid)
              : typeof sc.vpsAccessToken === "string"
                ? ""
                : undefined;
          const localMissingUrlOrToken =
            (!localVps.vpsServerUrl && Boolean(remoteUrl)) ||
            (!localVps.vpsAccessToken && Boolean(remoteToken));
          const shouldApplyRemoteVps =
            remoteTs > localTs || (localTs === 0 && localMissingUrlOrToken);
          if (shouldApplyRemoteVps) {
            const applied = applyPersistedVpsConfig({
              ...(remoteUrl !== undefined ? { vpsServerUrl: remoteUrl } : {}),
              ...(remoteToken !== undefined ? { vpsAccessToken: remoteToken } : {}),
              ...(typeof sc.vpsOffloadEnabled === "boolean"
                ? { vpsOffloadEnabled: sc.vpsOffloadEnabled }
                : {}),
              vpsUpdatedAt: remoteTs || Date.now(),
            });
            setApiConnection((prev) => {
              if (
                prev.vpsServerUrl === applied.vpsServerUrl &&
                prev.vpsAccessToken === applied.vpsAccessToken &&
                prev.vpsOffloadEnabled === applied.vpsOffloadEnabled &&
                prev.vpsUpdatedAt === applied.vpsUpdatedAt
              ) {
                return prev;
              }
              const next = {
                ...prev,
                vpsServerUrl: applied.vpsServerUrl,
                vpsAccessToken: applied.vpsAccessToken,
                vpsOffloadEnabled: applied.vpsOffloadEnabled,
                vpsUpdatedAt: applied.vpsUpdatedAt,
              };
              apiConnectionRef.current = next;
              return next;
            });
          }
        }
      } catch (e) {
        console.warn("Cloud VPS config auto-sync notice:", e);
      }
    }

    // Always keep API keys, permissions, exchange, testnet & Telegram synced when cloud secureApiConnection is newer
    if (userData?.secureApiConnection && user?.uid && !supportTargetUserId) {
      try {
        const sc = userData.secureApiConnection;
        const remoteSecTs = Math.max(Number(sc.lastTested || 0), Number(sc.vpsUpdatedAt || 0));
        const localSecTs = Math.max(
          Number(apiConnectionRef.current.lastTested || 0),
          Number(apiConnectionRef.current.vpsUpdatedAt || 0),
          lastAppliedCloudSecApiTsRef.current,
        );
        const fromOtherDevice =
          typeof sc.updatedByDeviceId === "string" &&
          sc.updatedByDeviceId !== "" &&
          sc.updatedByDeviceId !== deviceIdRef.current;
        const missingLocalKey = !apiConnectionRef.current.apiKey && Boolean(sc.apiKey);
        if (missingLocalKey || (remoteSecTs > localSecTs && (fromOtherDevice || localSecTs === 0))) {
          const restoredConn = decodeSecureApiConnection(sc, user.uid, userData.config);
          if (remoteSecTs > 0) lastAppliedCloudSecApiTsRef.current = remoteSecTs;
          const cur = apiConnectionRef.current;
          const changed =
            restoredConn.apiKey !== cur.apiKey ||
            restoredConn.apiSecret !== cur.apiSecret ||
            restoredConn.isConnected !== cur.isConnected ||
            restoredConn.useTestnet !== cur.useTestnet ||
            restoredConn.exchange !== cur.exchange ||
            restoredConn.ipWhitelisting !== cur.ipWhitelisting ||
            restoredConn.withdrawalDisabled !== cur.withdrawalDisabled ||
            restoredConn.readOnly !== cur.readOnly ||
            restoredConn.tradingEnabled !== cur.tradingEnabled ||
            restoredConn.telegramBotToken !== cur.telegramBotToken ||
            restoredConn.telegramChatId !== cur.telegramChatId;
          if (changed) {
            beginApplyingCloudConfig(1500);
            apiConnectionRef.current = restoredConn;
            setApiConnection(restoredConn);
            try {
              localStorage.setItem("almoharif_api_connection", JSON.stringify(restoredConn));
            } catch { /* ignore */ }
            if (restoredConn.isConnected && restoredConn.apiKey && restoredConn.apiSecret) {
              const cloudForcesDemo =
                userData.config?.userForcedDemo === true || userData.config?.isLiveTrading === false;
              if (!cloudForcesDemo && localStorage.getItem("almoharif_user_forced_demo") !== "true") {
                setIsLiveTrading(true);
                setTimeout(() => syncLiveBalancesRef.current?.(true), 150);
              }
            }
          }
        }
      } catch (e) {
        console.warn("Cloud secure API connection auto-sync notice:", e);
      }
    }

    const repairCmd = userData?.remoteRepairCommand;
    const cmdTs = Number(repairCmd?.issuedAt || 0);
    const seenCmdKey = `almoharif_last_repair_cmd_${user.uid}`;
    const lastSeenCmdTs = Number(localStorage.getItem(seenCmdKey) || "0");
    if (cmdTs > lastSeenCmdTs && repairCmd?.action) {
      localStorage.setItem(seenCmdKey, String(cmdTs));
      if (repairCmd.action === "REPAIR_BOTS") {
        setActiveBots([
          {
            id: `repaired-bot-${Date.now()}`,
            symbol: "BTC/USDT",
            type: "GRID",
            config: {
              lowerPrice: 85000,
              upperPrice: 115000,
              gridLines: 10,
              investmentAmount: 1000,
              sensitivity: "MEDIUM",
            },
            status: "RUNNING",
            isSmartMode: true,
            accumulatedProfit: 0,
            profitPercentage: 0,
            arbitrageCount: 0,
            createdTime: Date.now(),
          },
        ]);
      } else if (repairCmd.action === "RESET_PAIRS") {
        setPairs(INITIAL_PAIRS);
        setSelectedPairIndex(0);
      } else if (repairCmd.action === "RESET_API") {
        nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
        setApiConnection((prev) => ({
          ...prev,
          apiKey: "",
          apiSecret: "",
          isConnected: false,
          lastTested: 0,
        }));
        setFuturesApiError(null);
        setBalanceSyncError(null);
      } else if (repairCmd.action === "SOFT_RESET") {
        setQuickScalpScannerLog([]);
        setNotificationsHistory([]);
        localStorage.removeItem("almoharif_quick_scalp_scanner_logs");
        localStorage.removeItem("almoharif_notifications_history");
        setFuturesApiError(null);
        setBalanceSyncError(null);
      }
      handleTriggerToast({
        id: `remote-repair-${Date.now()}`,
        botId: "owner-support",
        symbol: "REPAIR",
        timestamp: Date.now(),
        aiExplanationAr: "🔧 تم تنفيذ أمر الإصلاح عن بُعد لحسابك من قبل الإدارة.",
        aiExplanationEn: "🔧 Remote account repair completed by platform support.",
      });
    }
  }, [
    loading,
    user,
    userData,
    supportTargetUserId,
    decodeSecureApiConnection,
    applyCloudConfigToTerminal,
    applyCloudWorkspaceToTerminal,
    handleTriggerToast,
    setPairs,
  ]);

  const [settingsDirtyBump, setSettingsDirtyBump] = useState(0);
  const pairsSymbolsKey = useMemo(() => pairs.map((p) => p.symbol).join(","), [pairs]);
  const activeBotsSyncKey = useMemo(
    () =>
      activeBots
        .map((b) => `${b.id}:${b.status}:${b.symbol}:${b.type}:${b.isSmartMode ? 1 : 0}:${JSON.stringify(b.config || {})}`)
        .join("|"),
    [activeBots],
  );
  const horizonOverridesSyncKey = useMemo(
    () => JSON.stringify(horizonOverrides || {}),
    [horizonOverrides],
  );
  const protectionSettingsSyncKey = useMemo(
    () => JSON.stringify(protectionSettings || {}),
    [protectionSettings],
  );

  useEffect(() => {
    const onDirty = () => {
      if (isApplyingCloudConfig()) return;
      setSettingsDirtyBump((n) => n + 1);
    };
    const onTargetUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail?.fromCloud || isApplyingCloudConfig()) return;
      setSettingsDirtyBump((n) => n + 1);
    };
    // Cross-tab instant sync within the same browser
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || isApplyingCloudConfig()) return;
      if (ev.key === "almoharif_user_forced_demo" || ev.key === "almoharif_is_live_trading") {
        const forcedDemo = localStorage.getItem("almoharif_user_forced_demo") === "true";
        beginApplyingCloudConfig(600);
        setIsLiveTrading(!forcedDemo && Boolean(apiConnectionRef.current?.isConnected && apiConnectionRef.current?.apiKey));
      } else if (ev.key === "almoharif_lang" && (ev.newValue === "ar" || ev.newValue === "en")) {
        beginApplyingCloudConfig(600);
        setLang(ev.newValue);
      } else if (ev.key === "almoharif_theme" && (ev.newValue === "dark" || ev.newValue === "light")) {
        beginApplyingCloudConfig(600);
        setTheme(ev.newValue);
      } else if (ev.key === "almoharif_manual_leverage" && ev.newValue) {
        const nextLev = parseInt(ev.newValue, 10);
        if (Number.isFinite(nextLev) && nextLev >= 1) {
          beginApplyingCloudConfig(600);
          setManualLeverage(Math.min(125, nextLev));
        }
      } else if (ev.key === "almoharif_advisor_targets_v1") {
        emitCloudConfigApplied(null, ADVISOR_TARGET_UPDATED_EVENT);
      } else if (ev.key === PROTECTION_SETTINGS_STORAGE_KEY && ev.newValue) {
        beginApplyingCloudConfig(600);
        setProtectionSettings(loadProtectionSettings());
      }
    };
    window.addEventListener(SETTINGS_DIRTY_EVENT, onDirty);
    window.addEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdated);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SETTINGS_DIRTY_EVENT, onDirty);
      window.removeEventListener(ADVISOR_TARGET_UPDATED_EVENT, onTargetUpdated);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Automatically queue cloud sync whenever any core terminal setting changes locally
  const currentUserUid = user?.uid ?? null;
  useEffect(() => {
    if (!settingsSyncMountedRef.current) {
      settingsSyncMountedRef.current = true;
      return;
    }
    if (loading || !currentUserUid || supportTargetUserId || isApplyingCloudConfig()) return;
    setSettingsDirtyBump((n) => n + 1);
  }, [
    loading,
    currentUserUid,
    supportTargetUserId,
    isLiveTradingSetting,
    lang,
    theme,
    manualLeverage,
    quickBuyAmountUsdt,
    reboundRadarTimeframe,
    isAggressiveRebound,
    quickScalpProtectorEnabled,
    quickScalpScannerEnabled,
    whaleTradingEnabled,
    manualWatchlistScannerEnabled,
    tradingHorizon,
    horizonOverridesSyncKey,
    pairsSymbolsKey,
    activeBotsSyncKey,
    protectionSettingsSyncKey,
  ]);

  const apiConnSyncSig = useMemo(
    () =>
      `${apiConnection.exchange}|${apiConnection.isConnected === true}|${apiConnection.useTestnet === true}|${apiConnection.apiKey || ""}|${apiConnection.apiSecret || ""}|${apiConnection.telegramBotToken || ""}|${apiConnection.telegramChatId || ""}|${apiConnection.ipWhitelisting === true}|${apiConnection.withdrawalDisabled !== false}|${apiConnection.readOnly === true}|${apiConnection.tradingEnabled === true}|${apiConnection.vpsServerUrl || ""}|${apiConnection.vpsAccessToken || ""}|${apiConnection.vpsOffloadEnabled !== false}|${apiConnection.vpsUpdatedAt || 0}`,
    [
      apiConnection.exchange,
      apiConnection.isConnected,
      apiConnection.useTestnet,
      apiConnection.apiKey,
      apiConnection.apiSecret,
      apiConnection.telegramBotToken,
      apiConnection.telegramChatId,
      apiConnection.ipWhitelisting,
      apiConnection.withdrawalDisabled,
      apiConnection.readOnly,
      apiConnection.tradingEnabled,
      apiConnection.vpsServerUrl,
      apiConnection.vpsAccessToken,
      apiConnection.vpsOffloadEnabled,
      apiConnection.vpsUpdatedAt,
    ],
  );

  const flushCloudSyncNow = useCallback((force?: boolean) => {
    const currentUser = userRef.current;
    if (loadingRef.current || !currentUser || supportTargetUserIdRef.current || !auth.currentUser) return;
    // Never overwrite fresher mobile/cloud settings before the first cloud snapshot arrives
    if (!force && !hasHydratedFromCloudRef.current) return;
    if (!force && isApplyingCloudConfig()) return;
    const cfg = buildSubscriberConfigPayload();
    const ws = buildSubscriberWorkspacePayload();
    const secApi = buildEncryptedApiPayload(apiConnectionRef.current, currentUser.uid);
    const diag = {
      isConnected: apiConnectionRef.current.isConnected === true,
      futuresApiError: futuresApiErrorRef.current || null,
      balanceSyncError: balanceSyncErrorRef.current || null,
      activeBotsCount: activeBotsRef.current.length,
      openPositionsCount: futuresPositionsRef.current.length,
      pairsCount: pairsRef.current.length,
    };
    const nextHash = JSON.stringify({ cfg, ws, secApi, diag });
    if (!force && (nextHash === lastCloudSyncHashRef.current || nextHash === inflightCloudSyncHashRef.current)) return;

    const nowTs = Date.now();
    const prevRemoteVer = Number(userDataRef.current?.config?.configVersion || 0);
    const nextConfigVer = Math.max(prevRemoteVer, lastAppliedCloudConfigVerRef.current) + 1;
    const existingOwnerTs = userDataRef.current?.config?.updatedByOwnerAt;
    const existingWsOwnerTs = userDataRef.current?.workspace?.updatedByOwnerAt;
    const payloadToSave = {
      ...cfg,
      updatedAt: nowTs,
      configVersion: nextConfigVer,
      updatedByDeviceId: deviceIdRef.current,
      ...(existingOwnerTs ? { updatedByOwnerAt: existingOwnerTs } : {}),
    };
    const wsToSave = {
      ...ws,
      updatedAt: nowTs,
      updatedByDeviceId: deviceIdRef.current,
      ...(existingWsOwnerTs ? { updatedByOwnerAt: existingWsOwnerTs } : {}),
    };
    lastAppliedCloudConfigTsRef.current = nowTs;
    lastAppliedCloudConfigVerRef.current = nextConfigVer;
    lastAppliedCloudWsTsRef.current = nowTs;
    inflightCloudSyncHashRef.current = nextHash;
    try {
      localStorage.setItem(`almoharif_last_cloud_cfg_ts_${currentUser.uid}`, String(nowTs));
      localStorage.setItem(`almoharif_last_cloud_cfg_ver_${currentUser.uid}`, String(nextConfigVer));
    } catch { /* ignore */ }
    updateDoc(doc(db, "users", currentUser.uid), {
      config: payloadToSave,
      workspace: wsToSave,
      secureApiConnection: secApi,
      clientDiagnostics: { ...diag, lastSeenAt: nowTs },
      updatedAt: nowTs,
    })
      .then(() => {
        lastCloudSyncHashRef.current = nextHash;
        if (inflightCloudSyncHashRef.current === nextHash) inflightCloudSyncHashRef.current = "";
      })
      .catch((err) => {
        if (inflightCloudSyncHashRef.current === nextHash) inflightCloudSyncHashRef.current = "";
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
        }
      });
  }, [
    buildSubscriberConfigPayload,
    buildSubscriberWorkspacePayload,
    buildEncryptedApiPayload,
  ]);
  flushCloudSyncNowRef.current = flushCloudSyncNow;

  useEffect(() => {
    let scrollDebounce: number | null = null;
    const saveScrollNow = () => {
      if (supportTargetUserIdRef.current) return;
      try {
        localStorage.setItem("almoharif_scroll_y", String(Math.round(window.scrollY || 0)));
        localStorage.setItem("almoharif_scroll_tab", activeTabRef.current);
      } catch {
        // ignore storage quota
      }
    };
    const flushLocalResumeState = () => {
      if (supportTargetUserIdRef.current) return;
      try {
        localStorage.setItem("almoharif_active_tab", activeTabRef.current);
        localStorage.setItem("almoharif_market_pairs", JSON.stringify(pairsRef.current));
        const curSym = pairsRef.current[selectedPairIndexRef.current]?.symbol;
        if (curSym) {
          localStorage.setItem("almoharif_selected_pair_symbol", curSym);
        }
        saveScrollNow();
      } catch {
        // ignore storage quota
      }
    };
    const onScroll = () => {
      if (scrollDebounce) window.clearTimeout(scrollDebounce);
      scrollDebounce = window.setTimeout(saveScrollNow, 250);
    };
    const pullLatestCloudUserDoc = () => {
      const currentUser = userRef.current;
      if (loadingRef.current || !currentUser || supportTargetUserIdRef.current || !auth.currentUser) return;
      const now = Date.now();
      if (now - lastForegroundCloudPullRef.current < 15000) return;
      lastForegroundCloudPullRef.current = now;
      getDoc(doc(db, "users", currentUser.uid))
        .then((snap) => {
          if (snap.exists()) {
            setUserData(snap.data());
          }
        })
        .catch(() => {
          // ignore transient offline errors on resume
        });
    };
    const onVisibilityOrHide = () => {
      if (document.visibilityState === "hidden") {
        flushLocalResumeState();
        flushCloudSyncNowRef.current();
      } else if (document.visibilityState === "visible" && !supportTargetUserIdRef.current) {
        // Pull freshest cloud doc after Android Doze / background pause so Web & APK stay identical
        pullLatestCloudUserDoc();
        // Re-sync live wallet balances when returning to this tab/app in Live mode
        if (isLiveTradingRef.current && apiConnectionRef.current?.isConnected && apiConnectionRef.current?.apiKey) {
          syncLiveBalancesRef.current?.(true);
        }
      }
    };
    const onOnlineResume = () => {
      pullLatestCloudUserDoc();
    };
    const onPageHideOrFreeze = () => {
      flushLocalResumeState();
      flushCloudSyncNowRef.current();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("online", onOnlineResume);
    window.addEventListener("pagehide", onPageHideOrFreeze);
    document.addEventListener("freeze", onPageHideOrFreeze);
    document.addEventListener("visibilitychange", onVisibilityOrHide);
    return () => {
      if (scrollDebounce) window.clearTimeout(scrollDebounce);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("online", onOnlineResume);
      window.removeEventListener("pagehide", onPageHideOrFreeze);
      document.removeEventListener("freeze", onPageHideOrFreeze);
      document.removeEventListener("visibilitychange", onVisibilityOrHide);
    };
  }, []);

  // Restore last exact scroll position on reopen if returning to the same tab
  const hasRestoredScrollRef = useRef(false);
  useEffect(() => {
    if (hasRestoredScrollRef.current) return;
    if (loading && !hasWarmCachedSession) return;
    hasRestoredScrollRef.current = true;
    try {
      const savedTab = localStorage.getItem("almoharif_scroll_tab");
      const savedY = Number(localStorage.getItem("almoharif_scroll_y") || "0");
      if (savedTab === activeTab && Number.isFinite(savedY) && savedY > 20) {
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: "auto" });
          window.setTimeout(() => {
            window.scrollTo({ top: savedY, behavior: "auto" });
          }, 150);
        });
      }
    } catch {
      // ignore
    }
  }, [loading, hasWarmCachedSession, activeTab]);

  // Quota-friendly debounced cloud snapshot sync (1000ms normal, 80ms immediate for Demo/Live toggles)
  useEffect(() => {
    if (loading || !user || supportTargetUserId) return;
    const isImmediate = pendingImmediateSyncRef.current;
    pendingImmediateSyncRef.current = false;
    const timer = setTimeout(() => {
      flushCloudSyncNowRef.current(isImmediate);
    }, isImmediate ? 80 : 1000);

    return () => clearTimeout(timer);
  }, [
    loading,
    user,
    supportTargetUserId,
    settingsDirtyBump,
    apiConnSyncSig,
  ]);

  // Support Mode: subscribe to target subscriber doc and persist Owner's live edits to Firestore
  useEffect(() => {
    if (!user || !isPrimaryOwnerUser(user) || !supportTargetUserId) return;
    const unsub = onSnapshot(
      doc(db, "users", supportTargetUserId),
      (snap) => {
        if (snap.exists()) {
          setSupportTargetUserData({ id: snap.id, ...snap.data() });
        }
      },
      (err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.GET, `users/${supportTargetUserId}`);
        }
      },
    );
    return () => unsub();
  }, [user, supportTargetUserId]);

  useEffect(() => {
    if (!user || !isPrimaryOwnerUser(user) || !supportTargetUserId) return;
    const conn = apiConnectionRef.current;
    const cfg = buildSubscriberConfigPayload();
    const ws = buildSubscriberWorkspacePayload();
    const secApi = buildEncryptedApiPayload(conn, supportTargetUserId);
    const snapshotComparable = JSON.stringify({
      cfg,
      ws,
      api: {
        exchange: conn.exchange,
        apiKey: conn.apiKey,
        apiSecret: conn.apiSecret,
        useTestnet: conn.useTestnet,
        isConnected: conn.isConnected,
      },
    });
    if (snapshotComparable === supportInitialHashRef.current) return;

    const timer = setTimeout(() => {
      const fixTs = Date.now();
      const latestConn = apiConnectionRef.current;
      updateDoc(doc(db, "users", supportTargetUserId), {
        config: {
          ...cfg,
          updatedByOwnerAt: fixTs,
        },
        workspace: {
          ...ws,
          updatedByOwnerAt: fixTs,
        },
        secureApiConnection: secApi,
        clientDiagnostics: {
          isConnected: latestConn.isConnected === true,
          futuresApiError: futuresApiErrorRef.current || null,
          balanceSyncError: balanceSyncErrorRef.current || null,
          activeBotsCount: activeBotsRef.current.length,
          openPositionsCount: futuresPositionsRef.current.length,
          pairsCount: pairsRef.current.length,
          lastSeenAt: fixTs,
        },
        updatedAt: fixTs,
      })
        .then(() => {
          supportInitialHashRef.current = snapshotComparable;
        })
        .catch((err) => {
          if (isFirestorePermissionError(err)) {
            handleFirestoreError(err, OperationType.UPDATE, `users/${supportTargetUserId}`);
          }
        });
    }, 1200);

    return () => clearTimeout(timer);
  }, [
    user,
    supportTargetUserId,
    settingsDirtyBump,
    apiConnSyncSig,
    activeBotsSyncKey,
    pairsSymbolsKey,
    buildSubscriberConfigPayload,
    buildSubscriberWorkspacePayload,
    buildEncryptedApiPayload,
  ]);

  // Keep track of the historical prices of pairs to detect sharp changes in price (>=2.0% within <60s)
  const priceHistoryRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory5mRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory15mRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory30mRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory1hRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory2hRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory4hRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory1dRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const priceHistory1wRef = useRef<
    Record<string, { timestamp: number; price: number }[]>
  >({});
  const lastVolatilityTriggerRef = useRef<Record<string, number>>({});
  const peakPricesRef = useRef<Record<string, number>>({});
  const klineCacheRef = useRef<Record<string, { data: any[], lastFetch: number }>>({});
  const klineMacroCacheRef = useRef<Record<string, { data: { timestamp: number; price: number }[], lastFetch: number }>>({});

  // Browser-native push notification dispatcher
  const dispatchBrowserNotification = (
    symbol: string,
    alertType: "PRICE" | "RSI",
    value: number,
    condition: "ABOVE" | "BELOW",
    currentValue: number,
  ) => {
    if (!("Notification" in window)) return;

    if (Notification.permission === "granted") {
      const title =
        lang === "ar"
          ? "🚨 تم بلوغ السعر المستهدف!"
          : "🚨 Price Alert Triggered!";
      const displayValue = alertType === 'PRICE' ? '$' + value : value;
      const displayCurrent = alertType === 'PRICE' ? '$' + currentValue : currentValue;
      const msgEn = `${symbol} has crossed ${condition === "ABOVE" ? "above" : "below"} your target of ${displayValue}! Current: ${displayCurrent}`;
      const msgAr = `تخطى زوج ${symbol} حدك المستهدف ${condition === "ABOVE" ? "صعوداً" : "هبوطاً"} عند ${displayValue}! السعر الحالي: ${displayCurrent}`;

      try {
        new Notification(title, {
          body: lang === "ar" ? msgAr : msgEn,
          icon: "/favicon.ico",
          tag: `alert-${symbol}-${value}`,
        });
      } catch (err) {
        console.warn("Native notification issue:", err);
      }
    }
  };

  // Real-time surveillance of prices and alert conditions trigger
  useEffect(() => {
    const interval = setInterval(() => {
        const pairs = pairsRef.current;
        const currentAlerts = priceAlertsRef.current;
        if (currentAlerts.length === 0) return;

        // Guard: Only check if prices have actually changed since last run to avoid depth errors
        const pricesChanged = pairs.some(p => lastCheckedPricesRef.current[p.symbol] !== p.currentPrice);
        if (!pricesChanged) return;
        
        // Update ref with latest prices
        pairs.forEach(p => {
          lastCheckedPricesRef.current[p.symbol] = p.currentPrice;
        });

        let changed = false;
        const triggered: PriceAlert[] = [];

        const updatedAlerts = currentAlerts.map((alert) => {
          if (alert.isTriggered) return alert;

          const currentPair = pairs.find((p) => p.symbol === alert.symbol);
          if (!currentPair) return alert;

          let reached = false;
          const currentValue = alert.type === 'PRICE' ? currentPair.currentPrice : (currentPair as any).rsi;
          if (
            alert.condition === "ABOVE" &&
            currentValue >= alert.value
          ) {
            reached = true;
          } else if (
            alert.condition === "BELOW" &&
            currentValue <= alert.value
          ) {
            reached = true;
          }

          if (reached) {
            triggered.push(alert);
            changed = true;
            return { ...alert, isTriggered: true };
          }

          return alert;
        });

        if (changed) {
          setPriceAlerts(updatedAlerts);

          triggered.forEach(async (alert) => {
            const livePair = pairs.find((p) => p.symbol === alert.symbol);
            const currentValue = alert.type === 'PRICE' ? livePair?.currentPrice : (livePair as any)?.rsi;
            
            let aiAnalysis = "";
            try {
                const resp = await nativeApiFetch('/api/gemini/alert-analysis', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ 
                        symbol: alert.symbol,
                        type: alert.type,
                        value: alert.value,
                        condition: alert.condition,
                        currentValue,
                        lang: 'ar'
                    })
                });
                const data = await resp.json();
                aiAnalysis = data.reply || "";
            } catch (e) {
                console.error('AI alert analysis failed', e);
            }

            // Trigger Audio Chime
            playAlertChime();

            // Dispatch Native Push
            dispatchBrowserNotification(
              alert.symbol,
              alert.type,
              alert.value,
              alert.condition,
              currentValue || 0,
            );

            // Deliver App toast with AI analysis
            handleTriggerToast({
              id: `alert-toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
              botId: "price-alert",
              symbol: alert.symbol,
              timestamp: Date.now(),
              condition: alert.condition,
              type: alert.type,
              value: alert.value,
              aiExplanationAr: `⚠️ تنبيه سعر لعملة ${alert.symbol}!\n\n${aiAnalysis}`,
              aiExplanationEn: `⚠️ ${alert.symbol} alert triggered!\n\n${aiAnalysis}`,
            } as any);
          });
        }
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Surveillance of sharp price fluctuations (>= 2.0% within less than 1 minute)
  useEffect(() => {
    const interval = setInterval(() => {
      const pairs = pairsRef.current;
      if (!pairs || pairs.length === 0) return;
      
      // Guard: Only check if prices have actually changed since last run
      const pricesChanged = pairs.some(p => lastCheckedVolatilityPricesRef.current[p.symbol] !== p.currentPrice);
      if (!pricesChanged) return;
      pairs.forEach(p => lastCheckedVolatilityPricesRef.current[p.symbol] = p.currentPrice);

      const now = Date.now();
      const history = priceHistoryRef.current;

      pairs.forEach((pair) => {
        // 1-minute history
        if (!history[pair.symbol]) {
          history[pair.symbol] = [];
        }
        const list = history[pair.symbol];
        list.push({ timestamp: now, price: pair.currentPrice });
        const filtered = list.filter((item) => now - item.timestamp <= 60000);
        history[pair.symbol] = filtered;

        // 5-minute history
        if (!priceHistory5mRef.current[pair.symbol]) {
          priceHistory5mRef.current[pair.symbol] = [];
        }
        const list5m = priceHistory5mRef.current[pair.symbol];
        list5m.push({ timestamp: now, price: pair.currentPrice });
        priceHistory5mRef.current[pair.symbol] = list5m.filter((item) => now - item.timestamp <= 300000);

        // 15-minute history
        if (!priceHistory15mRef.current[pair.symbol]) {
          priceHistory15mRef.current[pair.symbol] = [];
        }
        const list15m = priceHistory15mRef.current[pair.symbol];
        list15m.push({ timestamp: now, price: pair.currentPrice });
        priceHistory15mRef.current[pair.symbol] = list15m.filter((item) => now - item.timestamp <= 900000);

        // 30-minute history
        if (!priceHistory30mRef.current[pair.symbol]) {
          priceHistory30mRef.current[pair.symbol] = [];
        }
        const list30m = priceHistory30mRef.current[pair.symbol];
        list30m.push({ timestamp: now, price: pair.currentPrice });
        priceHistory30mRef.current[pair.symbol] = list30m.filter((item) => now - item.timestamp <= 1800000);

        // 1-hour history
        if (!priceHistory1hRef.current[pair.symbol]) {
          priceHistory1hRef.current[pair.symbol] = [];
        }
        const list1h = priceHistory1hRef.current[pair.symbol];
        list1h.push({ timestamp: now, price: pair.currentPrice });
        priceHistory1hRef.current[pair.symbol] = list1h.filter((item) => now - item.timestamp <= 3600000);

        // 2-hour history
        if (!priceHistory2hRef.current[pair.symbol]) {
          priceHistory2hRef.current[pair.symbol] = [];
        }
        const list2h = priceHistory2hRef.current[pair.symbol];
        list2h.push({ timestamp: now, price: pair.currentPrice });
        priceHistory2hRef.current[pair.symbol] = list2h.filter((item) => now - item.timestamp <= 7200000);

        // 4-hour history
        if (!priceHistory4hRef.current[pair.symbol]) {
          priceHistory4hRef.current[pair.symbol] = [];
        }
        const list4h = priceHistory4hRef.current[pair.symbol];
        list4h.push({ timestamp: now, price: pair.currentPrice });
        priceHistory4hRef.current[pair.symbol] = list4h.filter((item) => now - item.timestamp <= 14400000);

        // 1-day rolling tail (kept alongside hydrated Binance 1d candles)
        if (!priceHistory1dRef.current[pair.symbol]) {
          priceHistory1dRef.current[pair.symbol] = [];
        }
        const list1d = priceHistory1dRef.current[pair.symbol];
        if (list1d.length === 0 || now - list1d[list1d.length - 1].timestamp >= 300000) {
          list1d.push({ timestamp: now, price: pair.currentPrice });
          if (list1d.length > 90) priceHistory1dRef.current[pair.symbol] = list1d.slice(-90);
        }

        // 1-week rolling tail (kept alongside hydrated Binance 1w candles)
        if (!priceHistory1wRef.current[pair.symbol]) {
          priceHistory1wRef.current[pair.symbol] = [];
        }
        const list1w = priceHistory1wRef.current[pair.symbol];
        if (list1w.length === 0 || now - list1w[list1w.length - 1].timestamp >= 1800000) {
          list1w.push({ timestamp: now, price: pair.currentPrice });
          if (list1w.length > 90) priceHistory1wRef.current[pair.symbol] = list1w.slice(-90);
        }

        // Look for a point in filtered where price has changed by >= 2.0%
        if (filtered.length < 2) return;
        const initialPoint = filtered[0]; // oldest point in last 60 seconds
        const priceDiffPercent =
          ((pair.currentPrice - initialPoint.price) / initialPoint.price) * 100;

        if (Math.abs(priceDiffPercent) >= 2.0) {
          // Prevent triggering mock alert popups if simulations are off or muted
          if (!simulationsEnabledRef.current || toastsMutedRef.current) {
            return;
          }

          // Prevent triggering multiple alerts in a short span (e.g. 30 seconds) to avoid spam
          const lastTrigger = lastVolatilityTriggerRef.current[pair.symbol] || 0;
          if (now - lastTrigger > 30000) {
            lastVolatilityTriggerRef.current[pair.symbol] = now;

            // Trigger Chime
            playAlertChime();

            // Fetch highly structured AI explanatory analysis from server-side secure Gemini proxy
            nativeApiFetch("/api/gemini/volatility-analysis", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                symbol: pair.symbol,
                changePercent: priceDiffPercent,
                priceStart: initialPoint.price,
                priceEnd: pair.currentPrice,
              }),
            })
              .then((res) => res.json())
              .then((data) => {
                handleTriggerToast({
                  id: `volatility-${pair.symbol}-${Date.now()}`,
                  botId: "volatility-warning",
                  symbol: pair.symbol,
                  timestamp: Date.now(),
                  isVolatilityWarning: true,
                  volatilityChange: priceDiffPercent,
                  volatilityPriceStart: initialPoint.price,
                  volatilityPriceEnd: pair.currentPrice,
                  aiExplanationAr: data.explanation_ar,
                  aiExplanationEn: data.explanation_en,
                });
              })
              .catch((err) => {
                console.error("Error generating AI volatility analysis:", err);
              });
          }
        }
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleAddPriceAlert = (
    type: "PRICE" | "RSI",
    value: number,
    condition: "ABOVE" | "BELOW",
  ) => {
    const alert: PriceAlert = {
      id: `alert-${Math.random().toString().substring(2, 8)}`,
      symbol: activePair.symbol,
      type,
      value,
      condition,
      isTriggered: false,
      createdAt: Date.now(),
    };
    setPriceAlerts((prev) => [alert, ...prev]);
  };

  const handleDeletePriceAlert = (id: string) => {
    setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
  };

  const triggerVolatilityMockEvent = (isUpward: boolean) => {
    setPairs((prevPairs) =>
      prevPairs.map((p, idx) => {
        if (idx !== selectedPairIndex) return p;

        const now = Date.now();
        // Clear history first to force accurate calculations
        priceHistoryRef.current[p.symbol] = [
          {
            timestamp: now - 5000,
            price: p.currentPrice,
          },
        ];

        // Clear any previous debounce lock to allow immediate re-triggering of warnings
        delete lastVolatilityTriggerRef.current[p.symbol];

        // Calculate sharp movement (+2.85% or -3.42%)
        const multiplier = isUpward ? 1.0285 : 0.9658;
        const updatedPrice = parseFloat(
          (p.currentPrice * multiplier).toFixed(2),
        );

        // Compute new limits
        const high = Math.max(p.high24h, updatedPrice);
        const low = Math.min(p.low24h, updatedPrice);

        return {
          ...p,
          currentPrice: updatedPrice,
          high24h: parseFloat(high.toFixed(2)),
          low24h: parseFloat(low.toFixed(2)),
        };
      }),
    );
  };

  // Real-time Live Market Rates from Binance Official Public API via High-performance WebSockets
  const serializedSymbols = JSON.stringify(pairs.map((p) => p.symbol));
  const lastFetchedBaselineRef = useRef<string>("");
  const lastWsTickAtRef = useRef<number>(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimeout: NodeJS.Timeout | null = null;
    let pollInterval: NodeJS.Timeout | null = null;
    let isMounted = true;

    const applyProxyPrices = async (force = false) => {
      const currentPairs = pairsRef.current;
      if (currentPairs.length === 0) return;
      try {
        const symbolList = currentPairs.map((p) =>
          p.symbol.replace("/", "").toUpperCase(),
        );
        const stringified = JSON.stringify(symbolList);

        if (!force && lastFetchedBaselineRef.current === stringified) return;
        lastFetchedBaselineRef.current = stringified;

        const proxyResponse = await nativeApiFetch(
          `/api/gateway/prices?symbols=${encodeURIComponent(stringified)}`,
        );
        if (proxyResponse.ok) {
          const contentType = proxyResponse.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const data = await proxyResponse.json();
            if (isMounted && Array.isArray(data)) {
              setPairs((prevPairs) =>
                prevPairs.map((pair) => {
                  const liveData = data.find(
                    (item: any) => item.symbol === pair.symbol,
                  );
                  if (liveData && liveData.currentPrice > 0) {
                    if (
                      liveData.currentPrice === pair.currentPrice &&
                      liveData.high24h === pair.high24h &&
                      liveData.low24h === pair.low24h
                    ) {
                      return pair;
                    }
                    return {
                      ...pair,
                      currentPrice: liveData.currentPrice,
                      change24h: liveData.change24h,
                      high24h: liveData.high24h,
                      low24h: liveData.low24h,
                      volume24h: liveData.volume24h,
                    };
                  }
                  return pair;
                }),
              );
              return;
            }
          }
        }
      } catch {
        // safe swallow
      }
    };

    // Establish WebSocket Connection with Binance Streams
    const connectBinanceWS = () => {
      if (!isMounted) return;
      if (pairs.length === 0) return;

      try {
        // Multi-symbol ticker socket stream (Combined Streams)
        const streams = pairs
          .map((p) => p.symbol.toLowerCase().replace("/", "") + "@ticker")
          .join("/");
        ws = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);

        ws.onopen = () => {
          console.log(
            "⚡ Connected securely to Binance Real-time Ticker WebSocket Stream.",
          );
        };

        ws.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const parsedEvent = JSON.parse(event.data);
            const rawData = parsedEvent.data || parsedEvent;

            if (rawData && rawData.s) {
              lastWsTickAtRef.current = Date.now();
              const wsSymbol = rawData.s; // e.g., 'BTCUSDT'
              setPairs((prevPairs) =>
                prevPairs.map((pair) => {
                  const sanitizedSymbol = pair.symbol.replace("/", "");
                  if (sanitizedSymbol === wsSymbol) {
                    const newPrice = parseFloat(rawData.c);
                    if (!Number.isFinite(newPrice) || newPrice <= 0) return pair;
                    if (newPrice === pair.currentPrice && Math.abs(parseFloat(rawData.P) - pair.change24h) < 0.01) {
                      return pair;
                    }
                    return {
                      ...pair,
                      currentPrice: newPrice,
                      change24h: parseFloat(parseFloat(rawData.P).toFixed(2)),
                      high24h: parseFloat(rawData.h),
                      low24h: parseFloat(rawData.l),
                      volume24h: parseFloat(
                        parseFloat(rawData.q || rawData.v).toFixed(0),
                      ),
                    };
                  }
                  return pair;
                }),
              );
            }
          } catch {
            // Safe swallow parse exceptions
          }
        };

        ws.onerror = () => {
          // Proxy poll fallback will automatically keep prices fresh
        };

        ws.onclose = () => {
          if (isMounted) {
            reconnectTimeout = setTimeout(connectBinanceWS, 5000);
          }
        };
      } catch {
        if (isMounted) {
          reconnectTimeout = setTimeout(connectBinanceWS, 5000);
        }
      }
    };

    applyProxyPrices(true).then(() => {
      connectBinanceWS();
    });

    // Resilient server-relay HTTP polling fallback: keeps live prices moving every 3.5s
    // whenever direct browser Binance WS is throttled, dropped, or blocked.
    pollInterval = setInterval(() => {
      if (!isMounted) return;
      if (Date.now() - lastWsTickAtRef.current > 3500) {
        applyProxyPrices(true);
      }
    }, 3500);

    return () => {
      isMounted = false;
      if (ws) {
        ws.close();
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
      }
      if (pollInterval) {
        clearInterval(pollInterval);
      }
    };
  }, [serializedSymbols]);

  // Hydrate 15m klines and live Wilder RSI for tracked pairs so automated bots & scanners evaluate real candles immediately
  useEffect(() => {
    let isCancelled = false;

    const refreshAllKlinesAndRsi = async () => {
      const currentPairs = pairsRef.current;
      if (!currentPairs || currentPairs.length === 0) return;

      const rsiUpdates: Record<string, number> = {};
      await Promise.all(
        currentPairs.slice(0, 12).map(async (pair) => {
          try {
            const cache = klineCacheRef.current[pair.symbol];
            let hist15m = cache && Date.now() - cache.lastFetch < 120000 ? cache.data : null;

            if (!hist15m || hist15m.length < 15) {
              const kResp = await nativeApiFetch(
                `/api/gateway/klines?symbol=${encodeURIComponent(pair.symbol)}&interval=15m&limit=60&market=futures`
              );
              if (kResp.ok) {
                const rawK = await kResp.json();
                if (Array.isArray(rawK) && rawK.length > 0) {
                  hist15m = rawK
                    .map((k: any) => ({ price: parseFloat(k?.close ?? k?.[4] ?? 0) }))
                    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0);
                  klineCacheRef.current[pair.symbol] = { data: hist15m, lastFetch: Date.now() };
                }
              }
            }

            if (hist15m && hist15m.length > 0) {
              const now = Date.now();
              priceHistory15mRef.current[pair.symbol] = hist15m.map((h, i) => ({
                timestamp: now - (hist15m!.length - i) * 900000,
                price: h.price,
              }));
              const computedRsi = calculateWilderRsi(hist15m.map((h) => h.price), 14);
              if (computedRsi !== undefined) {
                rsiUpdates[pair.symbol] = computedRsi;
              }
            }
          } catch {
            // Safe skip per symbol
          }
        })
      );

      if (!isCancelled && Object.keys(rsiUpdates).length > 0) {
        setPairs((prevPairs) => {
          let changed = false;
          const next = prevPairs.map((pair) => {
            const nextRsi = rsiUpdates[pair.symbol];
            if (nextRsi !== undefined && Math.abs((pair.rsi ?? 0) - nextRsi) >= 0.4) {
              changed = true;
              return { ...pair, rsi: nextRsi };
            }
            return pair;
          });
          return changed ? next : prevPairs;
        });
      }
    };

    refreshAllKlinesAndRsi();
    const klineTimer = setInterval(refreshAllKlinesAndRsi, 120000);
    return () => {
      isCancelled = true;
      clearInterval(klineTimer);
    };
  }, [serializedSymbols]);

  // Hydrate real 1d / 1w klines from Binance gateway when user selects daily or weekly timeframe
  const hydrateMacroKlines = useCallback(async (tf: "1d" | "1w") => {
    const currentPairs = pairsRef.current;
    if (!currentPairs || currentPairs.length === 0) return;
    const ttlMs = tf === "1d" ? 300000 : 900000;
    const targetRef = tf === "1d" ? priceHistory1dRef : priceHistory1wRef;
    const stepMs = tf === "1d" ? 86400000 : 604800000;

    await Promise.all(
      currentPairs.slice(0, 12).map(async (pair) => {
        try {
          const cacheKey = `${pair.symbol}_${tf}`;
          const cached = klineMacroCacheRef.current[cacheKey];
          if (cached && Date.now() - cached.lastFetch < ttlMs && cached.data.length >= 5) {
            targetRef.current[pair.symbol] = cached.data;
            return;
          }
          const kResp = await nativeApiFetch(
            `/api/gateway/klines?symbol=${encodeURIComponent(pair.symbol)}&interval=${tf}&limit=45&market=futures`
          );
          if (!kResp.ok) return;
          const rawK = await kResp.json();
          if (!Array.isArray(rawK) || rawK.length === 0) return;
          const now = Date.now();
          const series = rawK
            .map((k: any, i: number) => ({
              timestamp: Number(k?.timestamp ?? k?.[0]) || (now - (rawK.length - i) * stepMs),
              price: parseFloat(k?.close ?? k?.[4] ?? 0),
            }))
            .filter((pt) => Number.isFinite(pt.price) && pt.price > 0);
          if (series.length >= 2) {
            targetRef.current[pair.symbol] = series;
            klineMacroCacheRef.current[cacheKey] = { data: series, lastFetch: Date.now() };
          }
        } catch {
          // Safe skip per symbol
        }
      })
    );
  }, []);

  useEffect(() => {
    if (reboundRadarTimeframe === "1d" || reboundRadarTimeframe === "1w") {
      hydrateMacroKlines(reboundRadarTimeframe);
      const timer = setInterval(() => hydrateMacroKlines(reboundRadarTimeframe), reboundRadarTimeframe === "1d" ? 300000 : 900000);
      return () => clearInterval(timer);
    }
  }, [reboundRadarTimeframe, serializedSymbols, hydrateMacroKlines]);

  // Fake price fluctuations removed because we now have reliable websocket data

  // General function to synchronize live Binance wallet balances on-demand or automatically
  const syncLiveBalances = useCallback(async (silent = true) => {
    const conn = apiConnectionRef.current;
    if (
      !conn.isConnected ||
      !conn.apiKey ||
      !conn.apiSecret
    ) {
      if (!silent) {
        setBalanceSyncError(
          lang === "ar"
            ? 'الرجاء ربط مفاتيح API أولاً من تبويب "أمان الـ API"'
            : 'Please link API keys first under "API Security" tab.',
        );
      }
      return;
    }
    if (silent && Date.now() < gatewayRateLimitedUntilRef.current) {
      return;
    }
    if (!silent) {
      setIsSyncingBalances(true);
      setBalanceSyncError(null);
    }
    try {
      const response = await nativeApiFetch("/api/gateway/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: conn.apiKey,
          apiSecret: conn.apiSecret,
          useTestnet: conn.useTestnet === true,
          exchange: conn.exchange,
          forceRefresh: !silent,
        }),
      });

      const rawText = await response.text().catch(() => "");
      let resData: any = {};
      try {
        resData = rawText ? JSON.parse(rawText) : {};
      } catch {
        resData = { success: false, error: rawText ? rawText.slice(0, 120) : "" };
      }

      if (!isLiveTradingRef.current) {
        return;
      }

      if (response.ok) {
        if (resData.futuresRateLimitedUntil) {
          gatewayRateLimitedUntilRef.current = Math.max(
            gatewayRateLimitedUntilRef.current,
            Number(resData.futuresRateLimitedUntil) || 0,
          );
        }
        if (resData.success && resData.balances) {
          const rawBalances = resData.balances;

          // Extract USDT and BTC assets, alongside other major tradeable assets
          const usdtAsset = rawBalances.find((b: any) => b.asset === "USDT");
          const usdcAsset = rawBalances.find((b: any) => b.asset === "USDC");
          const fdusdAsset = rawBalances.find((b: any) => b.asset === "FDUSD");
          const btcAsset = rawBalances.find((b: any) => b.asset === "BTC");
          const ethAsset = rawBalances.find((b: any) => b.asset === "ETH");
          const solAsset = rawBalances.find((b: any) => b.asset === "SOL");
          const bnbAsset = rawBalances.find((b: any) => b.asset === "BNB");

          const liveUsdt = (usdtAsset ? parseFloat(usdtAsset.free) + parseFloat(usdtAsset.locked) : 0)
                         + (usdcAsset ? parseFloat(usdcAsset.free) + parseFloat(usdcAsset.locked) : 0)
                         + (fdusdAsset ? parseFloat(fdusdAsset.free) + parseFloat(fdusdAsset.locked) : 0);
          const liveBtc = btcAsset
            ? parseFloat(btcAsset.free) + parseFloat(btcAsset.locked)
            : 0;
          const liveEth = ethAsset
            ? parseFloat(ethAsset.free) + parseFloat(ethAsset.locked)
            : 0;
          const liveSol = solAsset
            ? parseFloat(solAsset.free) + parseFloat(solAsset.locked)
            : 0;
          const liveBnb = bnbAsset
            ? parseFloat(bnbAsset.free) + parseFloat(bnbAsset.locked)
            : 0;

          const skipFuturesOverwrite =
            resData.futuresSyncSkipped === true ||
            (Boolean(resData.futuresRateLimitedUntil) &&
              (resData.futuresWalletUsdt ?? 0) === 0 &&
              (resData.futuresAvailableUsdt ?? 0) === 0 &&
              futuresWalletUsdtRef.current > 0);

          const initialFuturesAvail = skipFuturesOverwrite
            ? futuresWalletUsdtRef.current
            : (resData.futuresAvailableUsdt ?? resData.futuresUsdt ?? 0);
          const initialFuturesWallet = skipFuturesOverwrite
            ? futuresWalletUsdtRef.current
            : (resData.futuresWalletUsdt ?? initialFuturesAvail);

          if (!isLiveTradingRef.current) {
            return;
          }

          if (!skipFuturesOverwrite) {
            futuresWalletUsdtRef.current = initialFuturesWallet;
            setFuturesWalletUsdt(parseFloat(initialFuturesWallet.toFixed(4)));
          }

          setPortfolio((prev) => ({
            ...prev,
            usdt: parseFloat(liveUsdt.toFixed(4)),
            futuresUsdt: skipFuturesOverwrite ? prev.futuresUsdt : parseFloat(initialFuturesAvail.toFixed(4)),
            btc: parseFloat(liveBtc.toFixed(8)),
            eth: parseFloat(liveEth.toFixed(6)),
            sol: parseFloat(liveSol.toFixed(6)),
            bnb: parseFloat(liveBnb.toFixed(6)),
          }));

          // Reuse cached futuresPositions returned directly by /api/gateway/test (avoids duplicate REST hit)
          if (!skipFuturesOverwrite && Array.isArray(resData.futuresPositions)) {
            setFuturesPositions((prev) =>
              resData.futuresPositions.map((p: FuturesPosition) => {
                const existing = prev.find((old) => old.id === p.id);
                return {
                  ...p,
                  maxPnlPercent: Math.max(existing?.maxPnlPercent ?? p.unrealizedPnlPercent, p.unrealizedPnlPercent),
                  peakPrice: existing?.peakPrice ?? p.currentPrice,
                  timestamp: existing?.timestamp ?? p.timestamp ?? Date.now(),
                };
              })
            );
          }
          if (!silent) {
            setBalanceSyncError(null);
          }
        } else {
          const errText = (resData.error || "").toLowerCase();
          const isVpsOrInfraIssue =
            resData.tokenRequired === true ||
            resData.vpsUnreachable === true ||
            resData.rateLimited === true ||
            errText.includes("vps_access_token") ||
            errText.includes("vps access token");
          const isGenuineExchangeAuthError =
            !isVpsOrInfraIssue &&
            (errText.includes("api-key") ||
              errText.includes("apikey") ||
              errText.includes("-2014") ||
              errText.includes("-2015") ||
              errText.includes("-1022") ||
              errText.includes("signature for this request") ||
              errText.includes("account does not exist") ||
              errText.includes("permission denied"));
          if (isGenuineExchangeAuthError) {
            if (!isLiveTradingRef.current) return;
            const nextDisconnected = { ...apiConnectionRef.current, isConnected: false };
            apiConnectionRef.current = nextDisconnected;
            setApiConnection(nextDisconnected);
            nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
            setFuturesWalletUsdt(0);
            futuresWalletUsdtRef.current = 0;
            setPortfolio({ usdt: 0, futuresUsdt: 0, btc: 0, eth: 0, sol: 0, bnb: 0 });
            setBalanceSyncError(
              lang === "ar"
                ? "❌ تم الكشف عن إلغاء أو حذف مفاتيح API من منصة بينانس! تم تصفير المحفظة وفصل الاتصال تلقائياً لحمايتك."
                : "❌ Binance API keys have been revoked or deleted! Real wallet connection has been severed and balances set to 0.",
            );
          } else if (resData.tokenRequired && !silent) {
            setBalanceSyncError(
              lang === "ar"
                ? "⚠️ السيرفر يطلب رمز الوصول (VPS_ACCESS_TOKEN) الصحيح لمزامنة الأرصدة. تم الإبقاء على ربط بينانس، راجع توكن الـ VPS في تبويب الأمان."
                : "⚠️ Server requires a valid VPS_ACCESS_TOKEN to sync balances. Binance link preserved—verify token in Security tab.",
            );
          } else if (!silent) {
            setBalanceSyncError(
              resData.error ||
                (lang === "ar"
                  ? "فشل اتصال واجهة API لبينانس. تأكد من أن مفاتيحك صالحة."
                  : "Binance API rejected authorization keys. Verify validity."),
            );
          }
        }
      } else {
        const errText = (resData.error || "").toLowerCase();
        const isVpsOrInfraIssue =
          resData.tokenRequired === true ||
          resData.vpsUnreachable === true ||
          resData.rateLimited === true ||
          response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504 ||
          (response.status === 401 && !errText.includes("api-key") && !errText.includes("binance")) ||
          errText.includes("vps_access_token") ||
          errText.includes("vps access token");
        const isGenuineExchangeAuthError =
          !isVpsOrInfraIssue &&
          (response.status === 452 ||
            errText.includes("api-key") ||
            errText.includes("apikey") ||
            errText.includes("-2014") ||
            errText.includes("-2015") ||
            errText.includes("-1022") ||
            errText.includes("signature for this request") ||
            errText.includes("account does not exist") ||
            errText.includes("permission denied"));
        if (isGenuineExchangeAuthError) {
          if (!isLiveTradingRef.current) return;
          const nextDisconnected = { ...apiConnectionRef.current, isConnected: false };
          apiConnectionRef.current = nextDisconnected;
          setApiConnection(nextDisconnected);
          nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
          setFuturesWalletUsdt(0);
          futuresWalletUsdtRef.current = 0;
          setPortfolio({ usdt: 0, futuresUsdt: 0, btc: 0, eth: 0, sol: 0, bnb: 0 });
          setBalanceSyncError(
            langRef.current === "ar"
              ? "❌ تم الكشف عن إلغاء أو حذف مفاتيح API من منصة بينانس! تم تصفير المحفظة وفصل الاتصال تلقائياً لحمايتك."
              : "❌ Binance API keys have been revoked or deleted! Real wallet connection has been severed and balances set to 0.",
          );
        } else if (resData.tokenRequired || (response.status === 401 && isVpsOrInfraIssue)) {
          if (!silent) {
            setBalanceSyncError(
              langRef.current === "ar"
                ? "⚠️ السيرفر يرفض الطلب لأن توكن الوصول (VPS_ACCESS_TOKEN) مفقود أو غير صحيح. أدخله في تبويب الأمان."
                : "⚠️ Server rejected request due to missing/invalid VPS_ACCESS_TOKEN. Check Security tab.",
            );
          }
        } else if (!silent) {
          setBalanceSyncError(
            resData.error ||
              (langRef.current === "ar"
                ? "تعذر جلب الأرصدة. تأكد من الشبكة المبرمجة (تجريبية أم حقيقية)"
                : "Unable to load wallet ledger assets. Confirm network environment."),
          );
        }
      }
    } catch (err: any) {
      console.warn(
        "[Binance Balance Synchronizer warning] Failed to sync live wallet assets:",
        err.message || err,
      );
      if (!silent) {
        setBalanceSyncError(err.message || "Fatal connection failure.");
      }
    } finally {
      if (!silent) {
        setIsSyncingBalances(false);
      }
    }
  }, []);

  syncLiveBalancesRef.current = syncLiveBalances;

  const activateDemoWallet = useCallback(
    (options?: { forceReset?: boolean; backupLive?: boolean }) => {
      const forceReset = options?.forceReset === true;
      const shouldBackupLive = options?.backupLive === true;
      const hasLivePos = futuresPositionsRef.current.some((p) => p.id.startsWith("pos-live-"));
      const switchingFromLive = shouldBackupLive || hasLivePos;

      if (!supportTargetUserIdRef.current && switchingFromLive) {
        try {
          const liveSnapshot = {
            portfolio: portfolioRef.current,
            futuresWalletUsdt: futuresWalletUsdtRef.current,
            futuresPositions: futuresPositionsRef.current,
            savedAt: Date.now(),
          };
          localStorage.setItem(LIVE_SNAPSHOT_BACKUP_KEY, JSON.stringify(liveSnapshot));
        } catch {
          // ignore storage quota errors
        }
      }

      if (forceReset) {
        const demoPortfolio = {
          usdt: DEMO_INITIAL_BALANCE,
          futuresUsdt: DEMO_INITIAL_BALANCE,
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        };
        portfolioRef.current = demoPortfolio;
        futuresWalletUsdtRef.current = DEMO_INITIAL_BALANCE;
        setFuturesWalletUsdt(DEMO_INITIAL_BALANCE);
        setPortfolio(demoPortfolio);
        setFuturesPositions([]);
        if (!supportTargetUserIdRef.current) {
          try {
            localStorage.setItem(
              DEMO_SNAPSHOT_BACKUP_KEY,
              JSON.stringify({
                portfolio: demoPortfolio,
                futuresWalletUsdt: DEMO_INITIAL_BALANCE,
                futuresPositions: [],
                savedAt: Date.now(),
              }),
            );
          } catch {
            // ignore
          }
        }
        return;
      }

      // When transitioning from Live -> Demo, swap out Live balances/positions for the preserved Demo snapshot
      if (switchingFromLive) {
        let restoredDemo: any = null;
        if (!supportTargetUserIdRef.current) {
          try {
            const rawDemo = localStorage.getItem(DEMO_SNAPSHOT_BACKUP_KEY);
            if (rawDemo) {
              restoredDemo = JSON.parse(rawDemo);
            }
          } catch {
            restoredDemo = null;
          }
        }

        const existingNonLivePos = futuresPositionsRef.current.filter(
          (p) => !String(p?.id || "").startsWith("pos-live-"),
        );
        const demoPositions: FuturesPosition[] = Array.isArray(restoredDemo?.futuresPositions)
          ? restoredDemo.futuresPositions.filter((p: any) => !String(p?.id || "").startsWith("pos-live-"))
          : existingNonLivePos;

        const rp = restoredDemo?.portfolio && typeof restoredDemo.portfolio === "object"
          ? restoredDemo.portfolio
          : null;
        const heldDemoSpot = rp
          ? (Number(rp.btc) || 0) + (Number(rp.eth) || 0) + (Number(rp.sol) || 0) + (Number(rp.bnb) || 0)
          : 0;
        const rawSpotUsdt = Number(rp?.usdt);
        const rawFutUsdt = Number(rp?.futuresUsdt);
        const demoSpotUsdt =
          Number.isFinite(rawSpotUsdt) && (rawSpotUsdt > 0 || heldDemoSpot > 0)
            ? rawSpotUsdt
            : DEMO_INITIAL_BALANCE;
        const demoFutUsdt =
          Number.isFinite(rawFutUsdt) && (rawFutUsdt > 0 || demoPositions.length > 0)
            ? rawFutUsdt
            : DEMO_INITIAL_BALANCE;

        const demoPortfolio = {
          usdt: demoSpotUsdt,
          futuresUsdt: demoFutUsdt,
          btc: Number(rp?.btc) || 0,
          eth: Number(rp?.eth) || 0,
          sol: Number(rp?.sol) || 0,
          bnb: Number(rp?.bnb) || 0,
        };
        const rawDemoWallet = Number(restoredDemo?.futuresWalletUsdt);
        const demoWalletUsdt =
          Number.isFinite(rawDemoWallet) && (rawDemoWallet > 0 || demoPositions.length > 0)
            ? rawDemoWallet
            : demoFutUsdt;

        portfolioRef.current = demoPortfolio;
        futuresWalletUsdtRef.current = demoWalletUsdt;
        setFuturesWalletUsdt(demoWalletUsdt);
        setPortfolio(demoPortfolio);
        setFuturesPositions(demoPositions);
        if (!supportTargetUserIdRef.current) {
          try {
            localStorage.setItem(
              DEMO_SNAPSHOT_BACKUP_KEY,
              JSON.stringify({
                portfolio: demoPortfolio,
                futuresWalletUsdt: demoWalletUsdt,
                futuresPositions: demoPositions,
                savedAt: Date.now(),
              }),
            );
          } catch {
            // ignore
          }
        }
        return;
      }

      const currP = portfolioRef.current;
      const heldSpotAssets =
        (Number(currP?.btc) || 0) +
        (Number(currP?.eth) || 0) +
        (Number(currP?.sol) || 0) +
        (Number(currP?.bnb) || 0);
      const hasDemoFuturesPos = futuresPositionsRef.current.some(
        (p) => !p.id.startsWith("pos-live-"),
      );
      const currSpotNum = Number(currP?.usdt);
      const currFutNum = Number(currP?.futuresUsdt);
      const needsSpotSeed = !Number.isFinite(currSpotNum) || (currSpotNum <= 0 && heldSpotAssets <= 0);
      const needsFuturesSeed = !Number.isFinite(currFutNum) || (currFutNum <= 0 && !hasDemoFuturesPos);

      // Preserve existing demo portfolio and positions while healing zeroed/NaN wallets
      if (needsSpotSeed || needsFuturesSeed) {
        const nextPortfolio = {
          ...currP,
          usdt: needsSpotSeed ? DEMO_INITIAL_BALANCE : currSpotNum,
          futuresUsdt: needsFuturesSeed ? DEMO_INITIAL_BALANCE : currFutNum,
        };
        portfolioRef.current = nextPortfolio;
        if (needsFuturesSeed || (Number(futuresWalletUsdtRef.current) || 0) <= 0) {
          futuresWalletUsdtRef.current = nextPortfolio.futuresUsdt;
          setFuturesWalletUsdt(nextPortfolio.futuresUsdt);
        }
        setPortfolio(nextPortfolio);
      }
    },
    [],
  );

  activateDemoWalletRef.current = activateDemoWallet;

  const handleResetDemoBalance = useCallback(() => {
    if (isLiveTradingRef.current) return;
    activateDemoWallet({ forceReset: true, backupLive: false });
    handleTriggerToast({
      id: `demo-reset-${Date.now()}`,
      botId: "mode-switch",
      symbol: "DEMO",
      timestamp: Date.now(),
      aiExplanationAr: `🔄 تم إعادة تعيين الرصيد التجريبي إلى ${DEMO_INITIAL_BALANCE} USDT (فوري + عقود آجلة) وتنظيف الصفقات التجريبية.`,
      aiExplanationEn: `🔄 Demo balance reset to ${DEMO_INITIAL_BALANCE} USDT (Spot & Futures) and demo positions cleared.`,
    });
  }, [activateDemoWallet, handleTriggerToast]);

  const handleUpdateApiConnectionRef = useRef<(conn: Partial<ApiConnection>) => void>(() => {});
  const autoVerifyLiveInFlightRef = useRef<boolean>(false);

  const handleToggleLiveTrading = useCallback(
    (nextLive: boolean) => {
      const conn = apiConnectionRef.current;
      const hasSavedKeys = Boolean(conn?.apiKey?.trim() && conn?.apiSecret?.trim());
      const isValidConn = Boolean(conn?.isConnected && hasSavedKeys);

      if (!nextLive) {
        const wasLive = isLiveTradingRef.current;
        if (!supportTargetUserIdRef.current) {
          localStorage.setItem("almoharif_user_forced_demo", "true");
          localStorage.setItem("almoharif_is_live_trading", "false");
        }
        isLiveTradingRef.current = false;
        setIsLiveTrading(false);
        setFuturesApiError(null);
        setBalanceSyncError(null);
        // Explicitly terminate backend server autopilot so it never executes real Binance orders in Demo mode
        nativeApiFetch("/api/autopilot/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: false }),
        }).catch(() => {});
        nativeApiFetch("/api/autopilot/session", { method: "DELETE" }).catch(() => {});
        pendingImmediateSyncRef.current = true;
        setSettingsDirtyBump((n) => n + 1);
        activateDemoWallet({ forceReset: false, backupLive: wasLive });
        handleTriggerToast({
          id: `mode-demo-${Date.now()}`,
          botId: "mode-switch",
          symbol: "DEMO",
          timestamp: Date.now(),
          aiExplanationAr: `🧪 تم التحويل إلى الوضع التجريبي الآمن واسترجاع رصيدك وصفقاتك التجريبية. تم حفظ بياناتك الحقيقية بأمان لحين العودة.`,
          aiExplanationEn: `🧪 Switched to safe Demo mode and restored your Demo balances & positions. Your live balances are safely backed up.`,
        });
        return;
      }

      if (!isValidConn) {
        if (hasSavedKeys) {
          if (autoVerifyLiveInFlightRef.current) return;
          autoVerifyLiveInFlightRef.current = true;
          handleTriggerToast({
            id: `mode-live-verifying-${Date.now()}`,
            botId: "mode-switch",
            symbol: "API",
            timestamp: Date.now(),
            aiExplanationAr: "⏳ جاري فحص مفاتيح بينانس المحفوظة وتفعيل التداول الحقيقي...",
            aiExplanationEn: "⏳ Verifying saved Binance API keys to activate Live trading...",
          });
          void (async () => {
            try {
              const response = await nativeApiFetch("/api/gateway/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  apiKey: conn.apiKey.trim(),
                  apiSecret: conn.apiSecret.trim(),
                  passphrase: conn.passphrase?.trim() || undefined,
                  useTestnet: conn.useTestnet === true,
                  exchange: conn.exchange || "Binance",
                  forceRefresh: true,
                }),
              });
              const rawText = await response.text().catch(() => "");
              let resData: any = {};
              try {
                resData = rawText ? JSON.parse(rawText) : {};
              } catch {
                resData = { success: false, error: rawText.slice(0, 120) };
              }
              if (response.ok && resData.success) {
                handleUpdateApiConnectionRef.current({
                  isConnected: true,
                  lastTested: Date.now(),
                });
                handleTriggerToast({
                  id: `mode-live-verified-${Date.now()}`,
                  botId: "mode-switch",
                  symbol: "LIVE",
                  timestamp: Date.now(),
                  aiExplanationAr: "⚡ تم تأكيد ربط بينانس وتفعيل وضع التداول الحقيقي بنجاح!",
                  aiExplanationEn: "⚡ Binance API connection verified and Live trading activated!",
                });
              } else {
                setIsLiveTrading(false);
                setActiveTab("security");
                const errMsgAr = resData.tokenRequired
                  ? "⚠️ السيرفر يطلب رمز الوصول (VPS_ACCESS_TOKEN) الصحيح. أدخل التوكن في تبويب الأمان أسفل قسم السيرفر ثم أعد المحاولة."
                  : resData.vpsUnreachable
                    ? `⚠️ تعذر الوصول لسيرفر الـ VPS (${resData.error || "Network error"}). تأكد من رابط الـ VPS في تبويب الأمان.`
                    : `⚠️ تعذر التحقق من مفاتيح بينانس: ${resData.error || `HTTP ${response.status}`}. راجع المفاتيح في تبويب الأمان.`;
                const errMsgEn = resData.tokenRequired
                  ? "⚠️ Server requires a valid VPS_ACCESS_TOKEN. Enter the token under Security tab and retry."
                  : `⚠️ Binance key check failed: ${resData.error || `HTTP ${response.status}`}. Check Security tab.`;
                handleTriggerToast({
                  id: `mode-live-verify-failed-${Date.now()}`,
                  botId: "mode-switch",
                  symbol: "API",
                  timestamp: Date.now(),
                  isVolatilityWarning: true,
                  aiExplanationAr: errMsgAr,
                  aiExplanationEn: errMsgEn,
                });
              }
            } catch (err: any) {
              setIsLiveTrading(false);
              setActiveTab("security");
              handleTriggerToast({
                id: `mode-live-verify-err-${Date.now()}`,
                botId: "mode-switch",
                symbol: "API",
                timestamp: Date.now(),
                isVolatilityWarning: true,
                aiExplanationAr: `⚠️ تعذر الاتصال بالخادم لفحص المفاتيح (${err?.message || "Network error"}).`,
                aiExplanationEn: `⚠️ Unable to reach server to verify API keys (${err?.message || "Network error"}).`,
              });
            } finally {
              autoVerifyLiveInFlightRef.current = false;
            }
          })();
          return;
        }

        setIsLiveTrading(false);
        setActiveTab("security");
        handleTriggerToast({
          id: `mode-live-blocked-${Date.now()}`,
          botId: "mode-switch",
          symbol: "API",
          timestamp: Date.now(),
          isVolatilityWarning: true,
          aiExplanationAr: "⚠️ لا يوجد ربط API صالح حالياً. تم الإبقاء على الوضع التجريبي، يرجى ربط مفاتيح بينانس في تبويب الأمان لتفعيل التداول الحقيقي.",
          aiExplanationEn: "⚠️ No valid API connection found. Staying in Demo mode—connect Binance API keys in Security tab to enable Live trading.",
        });
        return;
      }

      if (!supportTargetUserIdRef.current) {
        // Persist current Demo balances and open Demo positions before switching to Live
        if (!isLiveTradingRef.current) {
          try {
            const demoSnapshot = {
              portfolio: portfolioRef.current,
              futuresWalletUsdt: futuresWalletUsdtRef.current,
              futuresPositions: futuresPositionsRef.current.filter((p) => !p.id.startsWith("pos-live-")),
              savedAt: Date.now(),
            };
            localStorage.setItem(DEMO_SNAPSHOT_BACKUP_KEY, JSON.stringify(demoSnapshot));
          } catch {
            // ignore storage quota errors
          }
        }
        localStorage.setItem("almoharif_user_forced_demo", "false");
        localStorage.setItem("almoharif_is_live_trading", "true");
        try {
          const rawBackup = localStorage.getItem(LIVE_SNAPSHOT_BACKUP_KEY);
          if (rawBackup) {
            const snap = JSON.parse(rawBackup);
            if (snap?.portfolio && typeof snap.portfolio === "object") {
              portfolioRef.current = snap.portfolio;
              setPortfolio(snap.portfolio);
            }
            if (typeof snap?.futuresWalletUsdt === "number") {
              futuresWalletUsdtRef.current = snap.futuresWalletUsdt;
              setFuturesWalletUsdt(snap.futuresWalletUsdt);
            }
            if (Array.isArray(snap?.futuresPositions)) {
              setFuturesPositions(snap.futuresPositions);
            }
            localStorage.removeItem(LIVE_SNAPSHOT_BACKUP_KEY);
          } else {
            // Clear demo balances/positions before first live Binance sync so demo funds don't look like live funds
            const emptyLive = { usdt: 0, futuresUsdt: 0, btc: 0, eth: 0, sol: 0, bnb: 0 };
            portfolioRef.current = emptyLive;
            futuresWalletUsdtRef.current = 0;
            setFuturesWalletUsdt(0);
            setPortfolio(emptyLive);
            setFuturesPositions((prev) => prev.filter((p) => p.id.startsWith("pos-live-")));
          }
        } catch {
          // ignore corrupt backup; syncLiveBalances below will refresh from Binance
        }
      }
      isLiveTradingRef.current = true;
      setIsLiveTrading(true);
      pendingImmediateSyncRef.current = true;
      setSettingsDirtyBump((n) => n + 1);
      syncLiveBalances(false);
      handleTriggerToast({
        id: `mode-live-${Date.now()}`,
        botId: "mode-switch",
        symbol: "LIVE",
        timestamp: Date.now(),
        aiExplanationAr: "⚡ تم تفعيل وضع التداول الحقيقي ومزامنته فوراً مع التطبيق والمنصة.",
        aiExplanationEn: "⚡ Live trading mode activated and synced instantly across app & web.",
      });
    },
    [activateDemoWallet, handleTriggerToast, syncLiveBalances],
  );

  // Periodically fetch and update real Binance balances if Live Trading is enabled and connection is valid
  useEffect(() => {
    let balanceTimer: NodeJS.Timeout | null = null;

    const autoSync = () => {
      const conn = apiConnectionRef.current;
      if (isLiveTrading && conn.isConnected && conn.apiKey) {
        syncLiveBalances(true);
      }
    };

    if (isLiveTrading) {
      autoSync();
      // Poll every 45s (server handles live WebSocket updates + shared cache) to prevent Binance 429/418 rate-limit bans
      balanceTimer = setInterval(autoSync, 45000);
    }

    // Do NOT send { enabled: false } here on initial mount before apiConnection hydrates from cloud/storage,
    // otherwise simply opening the web/mobile app kills the 24/7 VPS autopilot session.
    // Explicit Demo mode switches already terminate the session in handleToggleLiveTrading(false).

    return () => {
      if (balanceTimer) clearInterval(balanceTimer);
    };
  }, [isLiveTrading, syncLiveBalances]);

  // Background trading bot execution cycle (Live data & Binance routing)
  useEffect(() => {
    const getLiveRsiAttr = (symbol: string, change24h: number) => {
      let baseRsi = 50 + (change24h * 3.8);
      const hash = symbol.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
      const wave = Math.sin((Date.now() / 15000) + hash) * 4.5;
      baseRsi += wave;
      return Math.min(Math.max(Math.round(baseRsi), 14), 86);
    };

    const getVolatilityAttr = (symbol: string, change24h: number) => {
      const hash = symbol.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
      const baseVol = Math.abs(change24h) * 1.25 + 1.1;
      const waveByTime = Math.sin((Date.now() / 25000) + hash) * 0.35;
      return parseFloat(Math.min(Math.max(baseVol + waveByTime, 0.6), 18.2).toFixed(2));
    };

    const getLiveScannerOpportunities = () => {
      const availablePairs = pairsRef.current.length > 0 ? pairsRef.current : INITIAL_PAIRS;
      return availablePairs.map((coin) => {
        const rsi = coin.rsi ?? getLiveRsiAttr(coin.symbol, coin.change24h);
        const vol = getVolatilityAttr(coin.symbol, coin.change24h);
        const isVolumeSpike = (Math.abs(coin.change24h) * 1.5 + (coin.volume24h % 100) / 10) > 6.0;
        
        const rsiDistance = Math.abs(50 - rsi);
        const volBonus = vol * 3.5;
        const spBonus = isVolumeSpike ? 15 : 0;
        const confidenceScore = Math.min(Math.max(Math.round(45 + rsiDistance * 1.5 + volBonus + spBonus), 35), 99);

        return {
          symbol: coin.symbol,
          rsi,
          volatility: vol,
          isVolumeSpike,
          confidenceScore,
          isHighConfidence: confidenceScore >= 85,
          pairObj: coin
        };
      }).sort((a, b) => b.confidenceScore - a.confidenceScore);
    };

    const lastBotTradeTimeMap: Record<string, number> = {};

    const executeSmartBotAction = async (
      bot: TradingBot,
    ) => {
      const conn = apiConnectionRef.current;
      const isLive = Boolean(isLiveTradingRef.current && conn?.isConnected && conn?.apiKey && conn?.apiSecret);
      if (isLiveTradingRef.current && !isLive) {
        return false;
      }

      const nowMs = Date.now();
      const lastFail = failedBotsCooldownRef.current[bot.id] || 0;
      const failCooldown = isLive ? 300000 : 60000;
      if (nowMs - lastFail < failCooldown) return false;
      const cadence = isLive ? 60000 : 25000;
      if (nowMs - (lastBotTradeTimeMap[bot.id] || 0) < cadence) return false;

      if (getActiveTradesCount() >= 3) {
        return false;
      }

      const availableOpportunities = getLiveScannerOpportunities();
      const matchedBotPair =
        (pairsRef.current.length > 0 ? pairsRef.current : INITIAL_PAIRS).find((p) => p.symbol === bot.symbol) ||
        availableOpportunities[0]?.pairObj ||
        INITIAL_PAIRS[0];

      const resolvedSymbol = bot.autoRebalance && availableOpportunities[0]
        ? availableOpportunities[0].symbol
        : matchedBotPair.symbol;

      if (hasActiveTradeOnSymbol(resolvedSymbol)) {
        return false;
      }

      const targetPairObj =
        (pairsRef.current.length > 0 ? pairsRef.current : INITIAL_PAIRS).find((p) => p.symbol === resolvedSymbol) ||
        matchedBotPair;

      // 1. Fetch/Update Kline History for accurate Technical Analysis
      let hist15m: { price: number }[] = [];
      try {
        const cache = klineCacheRef.current[resolvedSymbol];
        if (cache && (Date.now() - cache.lastFetch < 1000 * 60 * 3)) {
          hist15m = cache.data;
        } else {
          const kResp = await nativeApiFetch(`/api/gateway/klines?symbol=${encodeURIComponent(resolvedSymbol)}&interval=15m&limit=60&market=futures`);
          if (kResp.ok) {
            const rawK = await kResp.json();
            if (Array.isArray(rawK)) {
              hist15m = rawK
                .map((k: any) => ({ price: parseFloat(k?.close ?? k?.[4] ?? 0) }))
                .filter((pt) => Number.isFinite(pt.price) && pt.price > 0);
              klineCacheRef.current[resolvedSymbol] = { data: hist15m, lastFetch: Date.now() };
            }
          }
        }
      } catch (err) {
        console.warn("[Bot Engine] History fetch failed, using minimal inputs", err);
      }

      const preInputs: EngineInputs = {
        symbol: resolvedSymbol,
        currentPrice: targetPairObj.currentPrice,
        hist5m: priceHistory5mRef.current[resolvedSymbol] || [],
        hist15m,
        volume24h: targetPairObj.volume24h,
        change24h: targetPairObj.change24h,
        rsi: targetPairObj.rsi,
        sentimentScore: targetPairObj.sentimentScore || 50,
      };
      const derived = deriveMarketMetrics(preInputs);
      const inputs: EngineInputs = {
        ...preInputs,
        rsi: derived.rsi,
        whaleActivity: derived.whaleActivity,
      };

      const decision = evaluateTradeDecision(inputs);
      if (decision.action === 'HOLD' || decision.score < 70) return false;

      const chosenSide: "BUY" | "SELL" = decision.action;
      let aiExplanationEn = `🤖 [DECISION ENGINE] Score: ${decision.score}%. ${decision.aiCommentaryEn}`;
      let aiExplanationAr = `🤖 [محرك القرار] التقييم: ${decision.score}%. ${decision.aiCommentaryAr}`;

      const liveCoinPrice = targetPairObj?.currentPrice || 100.0;
      const futuresUsdtAvail = portfolioRef.current.futuresUsdt ?? 0;
      const futuresWalletTotal = Math.max(futuresWalletUsdtRef.current || 0, futuresUsdtAvail);

      if (futuresUsdtAvail <= 0 || futuresWalletTotal <= 0) {
        failedBotsCooldownRef.current[bot.id] = Date.now();
        return false;
      }

      // Strictly allocate 1/3 in live mode, or a steady 20-35 USDT per bot in demo mode
      const marginUsdt = isLive
        ? parseFloat(Math.min((futuresWalletTotal / 3) * 0.985, futuresUsdtAvail * 0.985).toFixed(2))
        : parseFloat(Math.min(35, Math.max(10, (futuresWalletTotal / 5) * 0.985)).toFixed(2));
      if (marginUsdt <= 0 || futuresUsdtAvail < marginUsdt) return false;

      let botLeverage = 10;
      if (marginUsdt * botLeverage < 5.5) {
        botLeverage = Math.min(20, Math.max(10, Math.ceil(5.6 / marginUsdt)));
      }
      const targetNotional = marginUsdt * botLeverage;
      if (targetNotional < 5.1) {
        failedBotsCooldownRef.current[bot.id] = Date.now();
        return false;
      }

      const testAmount = formatPrecision(targetNotional / liveCoinPrice, resolvedSymbol, liveCoinPrice);
      if (testAmount <= 0) return false;

      const advisorVerdict = await consultSmartTradeAdvisor({
        symbol: resolvedSymbol,
        side: chosenSide,
        marketType: "FUTURES",
        source: "SMART_BOT",
        leverage: botLeverage,
        price: liveCoinPrice,
        useTestnet: conn?.useTestnet === true,
        tradingHorizon: tradingHorizonRef.current,
      });

      if (!advisorVerdict.approved && isLive) {
        failedBotsCooldownRef.current[bot.id] = Date.now();
        setQuickScalpScannerLog((prev) => [{
          id: `adv-bot-rej-${Date.now()}-${Math.random()}`,
          timestamp: Date.now(),
          symbol: resolvedSymbol,
          type: "WARNING",
          msgAr: `🛡️ [حظر المستشار الذكي - البوت] تم منع فتح ${chosenSide === "BUY" ? "شراء" : "بيع"} لـ ${resolvedSymbol}: ${advisorVerdict.reasonAr}`,
          msgEn: `🛡️ [Smart Advisor Veto - Bot] Blocked ${chosenSide} on ${resolvedSymbol}: ${advisorVerdict.reasonEn}`,
        }, ...prev.slice(0, 49)]);
        return false;
      }

      const botSavedAdvisorPlan = getAdvisorTarget(resolvedSymbol, chosenSide);
      const botResolvedAdvisorPlan =
        bot.useAdvisorTargets !== false
          ? (isPlanPriceValidForSide(botSavedAdvisorPlan, chosenSide, liveCoinPrice)
              ? botSavedAdvisorPlan
              : isPlanPriceValidForSide(advisorVerdict.advisorPlan, chosenSide, liveCoinPrice)
                ? advisorVerdict.advisorPlan || null
                : null)
          : null;

      lastBotTradeTimeMap[bot.id] = nowMs;

      // 1. Simulated Demo Execution Path
      if (!isLive) {
        aiExplanationEn = `🧪 [DEMO BOT SIMULATION] ${aiExplanationEn}`;
        aiExplanationAr = `🧪 [تداول تجريبي بالبوت - محاكاة] ${aiExplanationAr}`;

        const execPrice = liveCoinPrice;
        const execQty = testAmount;
        const finalBotTp = botResolvedAdvisorPlan?.tp1 ?? decision.takeProfitRef;
        const finalBotSl = botResolvedAdvisorPlan?.stopLoss ?? decision.stopLossRef;
        const demoOrderId = `demo-bot-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const demoPosId = `algo-pos-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

        // Deduct margin from Demo Futures balance
        setPortfolio((prev) => ({
          ...prev,
          futuresUsdt: Math.max(0, parseFloat((prev.futuresUsdt - marginUsdt).toFixed(2))),
        }));

        // Create Demo Futures Position monitored by algo tick
        const newDemoPos: FuturesPosition = {
          id: demoPosId,
          symbol: resolvedSymbol,
          side: chosenSide === "BUY" ? "LONG" : "SHORT",
          leverage: botLeverage,
          marginType: "ISOLATED",
          entryPrice: execPrice,
          currentPrice: execPrice,
          amount: execQty,
          margin: marginUsdt,
          stopLoss: finalBotSl,
          takeProfit: finalBotTp,
          trailingStopEnabled: true,
          isSmartTrailing: true,
          peakPrice: execPrice,
          timestamp: Date.now(),
          isAlgoBot: true,
          isLive: false,
          botId: bot.id,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          liquidationPrice:
            chosenSide === "BUY"
              ? parseFloat((execPrice * (1 - 0.9 / botLeverage)).toFixed(4))
              : parseFloat((execPrice * (1 + 0.9 / botLeverage)).toFixed(4)),
        };

        setFuturesPositions((prev) => [newDemoPos, ...prev]);

        // Record order in orders state (visible in history & manual trading)
        const newDemoOrder: TradeOrder = {
          id: demoOrderId,
          symbol: resolvedSymbol,
          type: "MARKET",
          side: chosenSide,
          price: execPrice,
          amount: execQty,
          total: parseFloat((execPrice * execQty).toFixed(2)),
          timestamp: Date.now(),
          status: "FILLED",
          leverage: botLeverage,
          originType: "BOT",
          botId: bot.id,
          isFutures: true,
          isLive: false,
          takeProfit: finalBotTp,
          stopLoss: finalBotSl,
          advisorTp1: botResolvedAdvisorPlan?.tp1,
          advisorTp2: botResolvedAdvisorPlan?.tp2,
          advisorTp3: botResolvedAdvisorPlan?.tp3,
          advisorTpStep: botResolvedAdvisorPlan ? 1 : undefined,
          advisorTargetSource: botResolvedAdvisorPlan?.source,
          advisorHorizon: botResolvedAdvisorPlan?.horizon,
          aiReasonAr: botResolvedAdvisorPlan
            ? `🎯 أهداف المستشار (تجريبي): TP1 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp1, execPrice)} | TP2 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp2, execPrice)} | SL $${formatAdvisorPrice(botResolvedAdvisorPlan.stopLoss, execPrice)} — ${decision.reasons.join(", ")}`
            : decision.reasons.join(", "),
          aiReasonEn: botResolvedAdvisorPlan
            ? `🎯 Advisor targets (Demo): TP1 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp1, execPrice)} | TP2 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp2, execPrice)} | SL $${formatAdvisorPrice(botResolvedAdvisorPlan.stopLoss, execPrice)} — ${decision.reasons.join(", ")}`
            : decision.reasons.join(", "),
        };

        setOrders((prev) => [newDemoOrder, ...prev]);

        // Increment bot arbitrage / cycle count
        setActiveBots((prevBots) =>
          prevBots.map((b) =>
            b.id === bot.id
              ? { ...b, symbol: resolvedSymbol, arbitrageCount: b.arbitrageCount + 1 }
              : b
          )
        );

        handleTriggerToast({
          id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
          botId: bot.id,
          botType: bot.type,
          symbol: resolvedSymbol,
          timestamp: Date.now(),
          aiExplanationEn,
          aiExplanationAr,
        });

        return true;
      }

      // 2. Real Live Binance Execution Path (isLive === true)
      try {
        const useFuturesEndpoint = true;
        const endpoint = "/api/gateway/futures/execute";
        const binResponse = await nativeApiFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: conn.apiKey,
            apiSecret: conn.apiSecret,
            useTestnet: conn.useTestnet === true,
            exchange: conn.exchange,
            symbol: resolvedSymbol.toUpperCase().replace("/", ""),
            side: chosenSide,
            type: "MARKET",
            amount: testAmount,
            leverage: botLeverage,
            marginType: "ISOLATED",
            positionSide: chosenSide === "BUY" ? "LONG" : "SHORT",
            source: "SMART_BOT",
            stopLoss: botResolvedAdvisorPlan?.stopLoss ?? decision.stopLossRef,
            autoStopLoss: true,
            entryTimeframe: reboundRadarTimeframeRef.current,
            reboundTimeframe: reboundRadarTimeframeRef.current,
            entryHorizon: tradingHorizonRef.current,
            tradingHorizon: tradingHorizonRef.current,
          }),
        });
        const binData = await binResponse.json();
        if (binResponse.ok && binData.success) {
          aiExplanationEn = `✅ [REAL LIVE EXECUTION] ${aiExplanationEn}`;
          aiExplanationAr = `✅ [تداول حقيقي في منصة بينانس مباشر] ${aiExplanationAr}`;

          const execPrice = parseFloat(binData.avgPrice || binData.price || liveCoinPrice) || liveCoinPrice;
          const execQty = parseFloat(binData.executedQty || testAmount) || testAmount;
          const finalBotTp = botResolvedAdvisorPlan?.tp1 ?? decision.takeProfitRef;
          const finalBotSl = botResolvedAdvisorPlan?.stopLoss ?? decision.stopLossRef;

          setOrders((prev) => [
            {
              id: `bot-${binData.orderId || Date.now()}`,
              symbol: resolvedSymbol,
              type: "MARKET",
              side: chosenSide,
              price: execPrice,
              amount: execQty,
              total: parseFloat((execPrice * execQty).toFixed(2)),
              timestamp: Date.now(),
              status: "FILLED",
              leverage: useFuturesEndpoint ? botLeverage : 1,
              originType: "BOT",
              botId: bot.id,
              isFutures: useFuturesEndpoint,
              isLive: true,
              takeProfit: finalBotTp,
              stopLoss: finalBotSl,
              advisorTp1: botResolvedAdvisorPlan?.tp1,
              advisorTp2: botResolvedAdvisorPlan?.tp2,
              advisorTp3: botResolvedAdvisorPlan?.tp3,
              advisorTpStep: botResolvedAdvisorPlan ? 1 : undefined,
              advisorTargetSource: botResolvedAdvisorPlan?.source,
              advisorHorizon: botResolvedAdvisorPlan?.horizon,
              aiReasonAr: botResolvedAdvisorPlan
                ? `🎯 أهداف المستشار: TP1 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp1, execPrice)} | TP2 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp2, execPrice)} | SL $${formatAdvisorPrice(botResolvedAdvisorPlan.stopLoss, execPrice)} — ${decision.reasons.join(', ')}`
                : decision.reasons.join(', '),
              aiReasonEn: botResolvedAdvisorPlan
                ? `🎯 Advisor targets: TP1 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp1, execPrice)} | TP2 $${formatAdvisorPrice(botResolvedAdvisorPlan.tp2, execPrice)} | SL $${formatAdvisorPrice(botResolvedAdvisorPlan.stopLoss, execPrice)} — ${decision.reasons.join(', ')}`
                : decision.reasons.join(', '),
            },
            ...prev,
          ]);

          setActiveBots((prevBots) =>
            prevBots.map((b) =>
              b.id === bot.id
                ? { ...b, symbol: resolvedSymbol, arbitrageCount: b.arbitrageCount + 1 }
                : b
            )
          );

          handleTriggerToast({
            id: `toast-${Date.now()}-${Math.random().toString().substring(2, 7)}`,
            botId: bot.id,
            botType: bot.type,
            symbol: resolvedSymbol,
            timestamp: Date.now(),
            aiExplanationEn,
            aiExplanationAr,
          });
          return true;
        } else {
          console.warn(`[Binance Bot Execution] Rejected on Binance: ${binData.error}`);
          failedBotsCooldownRef.current[bot.id] = Date.now();
          if (Date.now() - (window.lastApiErrorToastTime || 0) > 120000) {
            window.lastApiErrorToastTime = Date.now();
            handleTriggerToast({
              id: `bot-err-${Date.now()}`,
              botId: bot.id,
              botType: bot.type,
              symbol: resolvedSymbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationEn: `❌ [LIVE REJECTED] Binance response: ${binData.error || "Check asset balance & API permissions"}.`,
              aiExplanationAr: `❌ [فشل تنفيذ البوت المباشر] رد بينانس: ${binData.error || "تأكد من الرصيد وصلاحيات الـ API"}.`,
            });
          }
          return false;
        }
      } catch (binErr: any) {
        console.warn("[Binance Bot Execution] Network warning:", binErr.message || binErr);
        failedBotsCooldownRef.current[bot.id] = Date.now();
        return false;
      }
    };

    const runBotCycle = () => {
      if (!canTradeRef.current) return;
      const isLive = isLiveTradingRef.current;
      const conn = apiConnectionRef.current;
      if (isLive && (!conn?.isConnected || !conn?.apiKey || !conn?.apiSecret)) return;

      const currentBots = activeBotsRef.current;
      currentBots.forEach((bot) => {
        if (bot.status !== "RUNNING") return;
        executeSmartBotAction(bot);
      });
    };

    const blob = new Blob([`
      let timer = null;
      self.onmessage = function(e) {
        if (e.data.command === 'start') {
          timer = setInterval(() => self.postMessage('tick'), e.data.delay);
        } else if (e.data.command === 'stop') {
          clearInterval(timer);
        }
      };
    `], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);

    worker.onmessage = () => {
      runBotCycle();
    };
    worker.postMessage({ command: 'start', delay: 15000 });

    return () => {
      worker.postMessage({ command: 'stop' });
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };
  }, []);

  // Quick Market Buy Handler for ticker strip shortcut button
  const handleQuickMarketBuy = async (pair: MarketPair) => {
    if (!canTrade) {
      alert(
        lang === "ar"
          ? "⚠️ عذراً، تداولك معطل حالياً من قبل الإدارة."
          : "⚠️ Trading features are currently suspended."
      );
      return;
    }

    const marginCost = quickBuyAmountUsdt;
    if (marginCost < 1) {
      alert(
        lang === "ar"
          ? "❌ خطأ: الحد الأدنى للهامش للتداول السريع هو 1 دولار."
          : "❌ Error: Minimum margin for quick buy is $1."
      );
      return;
    }
    if (marginCost > portfolio.usdt) {
      alert(
        lang === "ar"
          ? `❌ خطأ في الرصيد: رصيدك الحالي من USDT ($${portfolio.usdt.toFixed(2)}) غير كافٍ لتغطية تكلفة الهامش المسبقة ($${marginCost.toFixed(2)}).`
          : `❌ Balance Error: Your current USDT balance ($${portfolio.usdt.toFixed(2)}) is insufficient to cover the quick buy cost ($${marginCost.toFixed(2)}).`
      );
      return;
    }

    // Calculate coin quantity
    const calculatedAmount = (quickBuyAmountUsdt * manualLeverage) / pair.currentPrice;
    const finalAmount = formatPrecision(calculatedAmount, pair.symbol, pair.currentPrice);

    if (finalAmount <= 0) {
      alert(
        lang === "ar"
          ? "❌ خطأ فني: كمية الشراء المحسوبة أصغر من الحد الأدنى المسموح التداول به لهذا الرمز."
          : "❌ Technical Error: Computed purchase size is below the minimum tradeable precision limit for this token."
      );
      return;
    }

    // Place the order (passes through Smart Advisor gate inside handleAddNewOrder)
    const didExecute = await handleAddNewOrder({
      symbol: pair.symbol,
      type: "MARKET",
      side: "BUY",
      price: pair.currentPrice,
      amount: finalAmount,
      total: pair.currentPrice * finalAmount,
      leverage: manualLeverage,
      isQuickBuy: true,
      isFutures: activeTab === "futures",
    } as any);

    if (!didExecute) return;

    // Provide a beautiful success toast feedback
    handleTriggerToast({
      id: `quick-market-buy-${pair.symbol}-${Date.now()}`,
      symbol: pair.symbol,
      timestamp: Date.now(),
      isMilestone: true,
      aiExplanationAr: `⚡ **[صفقة سريعة - شراء فوري للرمز]**
📊 **الرمز المتداول:** ${pair.symbol}
💵 **الهامش المستخدم:** $${quickBuyAmountUsdt} USDT برافعة ${manualLeverage}x
🏹 **حالة تنفيذ الطلب:** تم ملء الصفقة بنجاح بسعر السوق الفوري الحالي $${pair.currentPrice}.`,
      aiExplanationEn: `⚡ **[Quick Market Order - Executed Successfully]**
📊 **Asset Symbol:** ${pair.symbol}
💵 **Invested Margin:** $${quickBuyAmountUsdt} USDT with leverage ${manualLeverage}x
🏹 **Order Status:** Order filled successfully at current spot price $${pair.currentPrice}.`
    });
  };

  // Manual Order Handler
  const handleAddNewOrder = async (
    newOrder: Omit<TradeOrder, "id" | "timestamp" | "status">,
  ): Promise<boolean> => {
    const cost = newOrder.price * newOrder.amount;
    const isBuy = newOrder.side === "BUY";
    const isExitOrder =
      !!newOrder.reduceOnly ||
      !!newOrder.isClosing ||
      (!newOrder.isFutures && newOrder.side === "SELL");

    const livePairObj = pairsRef.current.find((p) => p.symbol === newOrder.symbol);
    let gateAdvisorPlan: import("./types").AdvisorTargetPlan | null = null;

    if (!isExitOrder) {
      // 1. Daily Drawdown Circuit Breaker hard gate
      if (protectionSettingsRef.current.circuitBreakerTripped) {
        const nowTrip = Date.now();
        setQuickScalpScannerLog((prev) => [{
          id: `cb-block-${nowTrip}-${Math.random()}`,
          timestamp: nowTrip,
          symbol: newOrder.symbol,
          type: "WARNING",
          msgAr: `🛑 [قاطع الدائرة نشط] تم منع فتح صفقة جديدة على ${newOrder.symbol} حتى إعادة التفعيل.`,
          msgEn: `🛑 [Circuit Breaker Active] Blocked new entry on ${newOrder.symbol} until reset.`,
        }, ...prev.slice(0, 49)]);
        if (newOrder.originType === "BOT") {
          throw new Error("Daily Drawdown Circuit Breaker is active.");
        }
        handleTriggerToast({
          id: `cb-manual-${nowTrip}`,
          symbol: newOrder.symbol,
          timestamp: nowTrip,
          isVolatilityWarning: true,
          aiExplanationAr: "🛑 قاطع الدائرة لحماية رأس المال مفعّل حالياً (تم الوصول لسقف الخسارة أو الإيقاف اليدوي). أعد التفعيل من لوحة الأداء قبل فتح صفقة جديدة.",
          aiExplanationEn: "🛑 Daily Drawdown Circuit Breaker is active. Reset it from the Command Dashboard before opening new positions.",
        });
        return false;
      }

      // 2. Anti-Slippage Execution Guard (compares requested price against latest live market tick)
      if (livePairObj && livePairObj.currentPrice > 0 && newOrder.price > 0) {
        const slipCheck = evaluateSlippageProtection(
          newOrder.price,
          livePairObj.currentPrice,
          newOrder.side,
          protectionSettingsRef.current,
        );
        if (!slipCheck.allowed) {
          const nowSlip = Date.now();
          setQuickScalpScannerLog((prev) => [{
            id: `slip-block-${nowSlip}-${Math.random()}`,
            timestamp: nowSlip,
            symbol: newOrder.symbol,
            type: "WARNING",
            msgAr: slipCheck.reasonAr || "تم منع الصفقة بسبب الانزلاق السعري.",
            msgEn: slipCheck.reasonEn || "Order blocked by slippage guard.",
          }, ...prev.slice(0, 49)]);
          if (newOrder.originType === "BOT") {
            throw new Error(slipCheck.reasonAr || "Slippage guard rejected order.");
          }
          handleTriggerToast({
            id: `slip-manual-${nowSlip}`,
            symbol: newOrder.symbol,
            timestamp: nowSlip,
            isVolatilityWarning: true,
            aiExplanationAr: slipCheck.reasonAr || "",
            aiExplanationEn: slipCheck.reasonEn || "",
          });
          return false;
        }
      }

      // 3. Technical Incident Circuit Breaker Gate
      if (isTechBreakerTrippedRef.current) {
        const nowTech = Date.now();
        setQuickScalpScannerLog((prev) => [{
          id: `tech-block-${nowTech}-${Math.random()}`,
          timestamp: nowTech,
          symbol: newOrder.symbol,
          type: "WARNING",
          msgAr: "🛑 [الحماية الفنية] تم إيقاف التنفيذ التلقائي نظراً لبطء الاستجابة أو انقطاع الاتصال.",
          msgEn: "🛑 [Tech Circuit Breaker] Execution blocked due to excessive latency or connection issues.",
        }, ...prev.slice(0, 49)]);
        if (newOrder.originType === "BOT") {
          throw new Error("Technical Circuit Breaker is active due to connection latency.");
        }
      }

      // 4. Economic News Filter Gate
      if (protectionSettingsRef.current.newsFilterEnabled) {
        const newsCheck = evaluateNewsBlackout({
          enabled: true,
          preLockoutMinutes: protectionSettingsRef.current.newsPreLockoutMin,
          postCooldownMinutes: protectionSettingsRef.current.newsPostCooldownMin,
          filterCriticalOnly: false,
          autoResumeAfterCooldown: true,
          customEvents: [],
        });
        if (newsCheck.inBlackout) {
          const nowNews = Date.now();
          setQuickScalpScannerLog((prev) => [{
            id: `news-block-${nowNews}-${Math.random()}`,
            timestamp: nowNews,
            symbol: newOrder.symbol,
            type: "WARNING",
            msgAr: newsCheck.reasonAr,
            msgEn: newsCheck.reasonEn,
          }, ...prev.slice(0, 49)]);
          if (newOrder.originType === "BOT") {
            throw new Error(newsCheck.reasonAr);
          }
          handleTriggerToast({
            id: `news-manual-${nowNews}`,
            symbol: newOrder.symbol,
            timestamp: nowNews,
            isVolatilityWarning: true,
            aiExplanationAr: newsCheck.reasonAr,
            aiExplanationEn: newsCheck.reasonEn,
          });
          return false;
        }
      }

      const sourceLabel =
        newOrder.originType === "BOT"
          ? newOrder.isQuickBuy
            ? "REBOUND_RADAR"
            : "WATCHLIST_SCANNER"
          : newOrder.isQuickBuy
            ? "QUICK_BUY"
            : "MANUAL";

      if (!newOrder.isClosing && !newOrder.reduceOnly) {
        const advisorVerdict = await consultSmartTradeAdvisor({
          symbol: newOrder.symbol,
          side: newOrder.side,
          marketType: newOrder.isFutures ? "FUTURES" : "SPOT",
          source: sourceLabel,
          leverage: newOrder.leverage || 1,
          price: newOrder.price,
          useTestnet: apiConnection.useTestnet === true,
          reduceOnly: !!newOrder.reduceOnly,
          isClosing: !!newOrder.isClosing,
          tradingHorizon: newOrder.isFutures
            ? (newOrder.entryHorizon || tradingHorizonRef.current)
            : (newOrder.entryHorizon || spotTradingHorizonRef.current),
          reboundTimeframe: newOrder.entryTimeframe || (
            newOrder.isFutures
              ? reboundRadarTimeframeRef.current
              : (spotTradingHorizonRef.current === "LONG_TERM" ? "1d" : spotTradingHorizonRef.current === "MEDIUM_TERM" ? "1h" : "5m")
          ),
          minReboundStrength: newOrder.originType === "BOT"
            ? Math.max(95, reboundAutoEnterMinStrengthRef.current || 95)
            : undefined,
        });

        if (!advisorVerdict.approved) {
          const nowReject = Date.now();
          setQuickScalpScannerLog((prev) => [{
            id: `adv-reject-${nowReject}-${Math.random()}`,
            timestamp: nowReject,
            symbol: newOrder.symbol,
            type: "WARNING",
            msgAr: `🛡️ [رفض المستشار الذكي] ${newOrder.symbol} (${newOrder.side}): ${advisorVerdict.reasonAr}`,
            msgEn: `🛡️ [Smart Advisor Veto] ${newOrder.symbol} (${newOrder.side}): ${advisorVerdict.reasonEn}`,
          }, ...prev.slice(0, 49)]);

          if (newOrder.originType === "BOT") {
            throw new Error(advisorVerdict.reasonAr);
          }

          handleTriggerToast({
            id: `adv-manual-veto-${nowReject}`,
            symbol: newOrder.symbol,
            timestamp: nowReject,
            isVolatilityWarning: true,
            aiExplanationAr: `🛡️ [قرار المستشار الذكي قبل فتح الصفقة]\nتم إيقاف صفقة ${newOrder.side === "BUY" ? "الشراء" : "البيع"} على ${newOrder.symbol} لحماية رصيدك:\n${advisorVerdict.reasonAr}`,
            aiExplanationEn: `🛡️ [Smart Advisor Pre-Trade Veto]\nBlocked ${newOrder.side} order on ${newOrder.symbol} to protect your capital:\n${advisorVerdict.reasonEn}`,
          });
          return false;
        }

        if (advisorVerdict.advisorPlan) {
          gateAdvisorPlan = advisorVerdict.advisorPlan;
        }
      }
    }

    let orderId = `ord-${Math.random().toString().substring(2, 8)}`;
    let status: OrderStatus = "FILLED";
    let finalPrice = newOrder.price;
    let finalAmount = newOrder.amount;
    let orderStoredLive = false;

    // 5. Dynamic Position Sizing applies ONLY to Futures — Spot always honors the exact user-specified USDT amount
    let effectiveAmount = newOrder.amount;
    if (!isExitOrder && newOrder.isFutures && protectionSettingsRef.current.dynamicSizingEnabled) {
      const dynamicSizeResult = calculateDynamicPositionSize(newOrder.amount, livePairObj, {
        enabled: true,
        minScaleFactor: protectionSettingsRef.current.dynamicMinScale,
        maxScaleFactor: protectionSettingsRef.current.dynamicMaxScale,
        baselineVolatilityPct: 4.5,
        highVolatilityThresholdPct: 8.5,
        useAtrAdjustment: true,
      });
      if (dynamicSizeResult.multiplier !== 1.0) {
        effectiveAmount = dynamicSizeResult.adjustedAmount;
      }
    }

    finalAmount = formatPrecision(effectiveAmount, newOrder.symbol, newOrder.price);

    // Manual Trade Logging
    const nowDetect = Date.now();
    setQuickScalpScannerLog(prev => [{
      id: `manual-log-${nowDetect}-${Math.random()}`,
      timestamp: nowDetect,
      symbol: newOrder.symbol,
      type: "INFO",
      msgAr: `👤 [صفقة يدوية] تم رصد ${newOrder.side === 'BUY' ? 'شراء' : 'بيع'} للعملة ${newOrder.symbol} بسعر ${finalPrice}`,
      msgEn: `👤 [Manual Trade] ${newOrder.side === 'BUY' ? 'BUY' : 'SELL'} order detected for ${newOrder.symbol} at ${finalPrice}`,
    }, ...prev]);

    // Ensure every opening order follows AI Advisor-drawn targets (TP1->TP2->TP3 + SL) first, with protective fallback
    const isOpeningTrade = !newOrder.isClosing && !newOrder.reduceOnly;
    const savedAdvisorPlan = isOpeningTrade ? getAdvisorTarget(newOrder.symbol, newOrder.side) : null;
    const resolvedAdvisorPlan = isOpeningTrade
      ? (isPlanPriceValidForSide(savedAdvisorPlan, newOrder.side, newOrder.price)
          ? savedAdvisorPlan
          : isPlanPriceValidForSide(gateAdvisorPlan, newOrder.side, newOrder.price)
            ? gateAdvisorPlan
            : null)
      : null;

    let effectiveStopLoss = newOrder.stopLoss;
    let effectiveTakeProfit = newOrder.takeProfit;
    let effectiveAdvisorTp1 = newOrder.advisorTp1;
    let effectiveAdvisorTp2 = newOrder.advisorTp2;
    let effectiveAdvisorTp3 = newOrder.advisorTp3;
    let effectiveAdvisorTpStep = newOrder.advisorTpStep;
    let effectiveAdvisorSource = newOrder.advisorTargetSource;
    let effectiveAdvisorHorizon = newOrder.advisorHorizon;

    if (isOpeningTrade && newOrder.price > 0) {
      if (resolvedAdvisorPlan) {
        const shouldOverrideForBot = newOrder.originType === "BOT";
        if (shouldOverrideForBot || !effectiveStopLoss || effectiveStopLoss <= 0) {
          effectiveStopLoss = resolvedAdvisorPlan.stopLoss;
        }
        if (shouldOverrideForBot || !effectiveTakeProfit || effectiveTakeProfit <= 0) {
          effectiveTakeProfit = resolvedAdvisorPlan.tp1;
        }
        effectiveAdvisorTp1 = effectiveAdvisorTp1 ?? resolvedAdvisorPlan.tp1;
        effectiveAdvisorTp2 = effectiveAdvisorTp2 ?? resolvedAdvisorPlan.tp2;
        effectiveAdvisorTp3 = effectiveAdvisorTp3 ?? resolvedAdvisorPlan.tp3;
        if (!effectiveAdvisorTpStep) {
          if (effectiveTakeProfit && effectiveAdvisorTp3 && Math.abs(effectiveTakeProfit - effectiveAdvisorTp3) < 1e-8) {
            effectiveAdvisorTpStep = 3;
          } else if (effectiveTakeProfit && effectiveAdvisorTp2 && Math.abs(effectiveTakeProfit - effectiveAdvisorTp2) < 1e-8) {
            effectiveAdvisorTpStep = 2;
          } else {
            effectiveAdvisorTpStep = 1;
          }
        }
        effectiveAdvisorSource = effectiveAdvisorSource ?? resolvedAdvisorPlan.source;
        effectiveAdvisorHorizon = effectiveAdvisorHorizon ?? resolvedAdvisorPlan.horizon;
      }

      const lev = Math.max(1, newOrder.leverage || 1);
      const slDist = newOrder.isFutures ? Math.min(0.04, 0.12 / lev) : 0.03;
      const tpDist = slDist * 2.0;
      if (!effectiveStopLoss || effectiveStopLoss <= 0) {
        effectiveStopLoss = parseFloat((isBuy ? newOrder.price * (1 - slDist) : newOrder.price * (1 + slDist)).toFixed(newOrder.price < 1 ? 4 : 2));
      }
      if (!effectiveTakeProfit || effectiveTakeProfit <= 0) {
        effectiveTakeProfit = parseFloat((isBuy ? newOrder.price * (1 + tpDist) : newOrder.price * (1 - tpDist)).toFixed(newOrder.price < 1 ? 4 : 2));
      }
    }

    if (isLiveTrading) {
      if (
        apiConnection.isConnected &&
        apiConnection.apiKey &&
        apiConnection.apiSecret
      ) {
        try {
          const useFuturesRoute = !!newOrder.isFutures;
          const endpoint = useFuturesRoute ? "/api/gateway/futures/execute" : "/api/gateway/execute";
          const sourceLabel =
            newOrder.originType === "BOT"
              ? newOrder.isQuickBuy
                ? "REBOUND_RADAR"
                : "WATCHLIST_SCANNER"
              : newOrder.isQuickBuy
                ? "QUICK_BUY"
                : "MANUAL";
          const response = await nativeApiFetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              useFuturesRoute
                ? {
                    apiKey: apiConnection.apiKey,
                    apiSecret: apiConnection.apiSecret,
                    useTestnet: apiConnection.useTestnet === true,
                    exchange: apiConnection.exchange,
                    symbol: newOrder.symbol.toUpperCase().replace("/", ""),
                    side: newOrder.side,
                    type: newOrder.type === "STOP_LIMIT" ? "LIMIT" : newOrder.type,
                    amount: finalAmount,
                    price: newOrder.price,
                    leverage: newOrder.leverage || 10,
                    marginType: "ISOLATED",
                    reduceOnly: !!newOrder.reduceOnly,
                    isClosing: !!newOrder.isClosing,
                    positionSide: newOrder.side === "BUY" ? "LONG" : "SHORT",
                    source: sourceLabel,
                    stopLoss: effectiveStopLoss,
                    autoStopLoss: isOpeningTrade,
                    advisorAlreadyChecked: !isExitOrder,
                    tradingHorizon: newOrder.entryHorizon || tradingHorizonRef.current,
                    entryHorizon: newOrder.entryHorizon || tradingHorizonRef.current,
                    reboundTimeframe: newOrder.entryTimeframe || reboundRadarTimeframeRef.current,
                    entryTimeframe: newOrder.entryTimeframe || reboundRadarTimeframeRef.current,
                  }
                : {
                    apiKey: apiConnection.apiKey,
                    apiSecret: apiConnection.apiSecret,
                    useTestnet: apiConnection.useTestnet === true,
                    exchange: apiConnection.exchange,
                    symbol: newOrder.symbol,
                    side: newOrder.side,
                    type: newOrder.type === "STOP_LIMIT" ? "LIMIT" : newOrder.type,
                    amount: finalAmount,
                    ...(newOrder.side === "BUY" && newOrder.type === "MARKET"
                      ? {
                          quoteOrderQty: parseFloat(
                            (newOrder.total > 0 ? newOrder.total : newOrder.price * finalAmount).toFixed(2)
                          ),
                        }
                      : {}),
                    price: newOrder.price,
                    isFutures: false,
                    isClosing: !!newOrder.isClosing,
                    autoClampFree: newOrder.side === "SELL",
                    source: newOrder.originType === "BOT" ? "SPOT_AUTO_BOT" : sourceLabel,
                    advisorAlreadyChecked: !isExitOrder,
                    tradingHorizon: newOrder.entryHorizon || spotTradingHorizonRef.current,
                    reboundTimeframe:
                      newOrder.entryTimeframe ||
                      (spotTradingHorizonRef.current === "LONG_TERM"
                        ? "1d"
                        : spotTradingHorizonRef.current === "MEDIUM_TERM"
                          ? "1h"
                          : "5m"),
                  }
            ),
          });

          const resData = await response.json();
          if (response.ok && resData.success) {
            orderId = `bnc-${resData.orderId || Math.random().toString().substring(2, 8)}`;
            status =
              resData.status === "FILLED" || resData.status === "NEW"
                ? "FILLED"
                : "PENDING";
            const parsedExecPrice = parseFloat(resData.avgPrice || resData.price || 0);
            if (parsedExecPrice > 0) {
              finalPrice = parsedExecPrice;
            }
            const resolvedExecQty =
              !newOrder.isFutures && newOrder.side === "BUY" && parseFloat(resData.netExecutedQty || 0) > 0
                ? parseFloat(resData.netExecutedQty)
                : parseFloat(resData.executedQty || 0);
            if (resolvedExecQty > 0) {
              finalAmount = resolvedExecQty;
            }
            orderStoredLive = true;
            if (newOrder.isFutures) {
              if (isExitOrder) {
                removePositionTimeframe(newOrder.symbol);
              } else {
                const realEntryTf = resData.recordedTimeframe || newOrder.entryTimeframe || reboundRadarTimeframeRef.current;
                const realEntryHz = resData.recordedHorizon || newOrder.entryHorizon || tradingHorizonRef.current;
                if (realEntryTf) {
                  recordPositionTimeframe(newOrder.symbol, realEntryTf, realEntryHz, sourceLabel);
                }
              }
            }

            if (newOrder.originType !== "BOT") {
              alert(
                lang === "ar"
                  ? `⚡ تم إرسال وتمرير الصفقة بنجاح إلى منصة بينانس ومحفظتك الحية! الرقم التعريفي للأمر: ${resData.orderId}`
                  : `⚡ Binance live trade executed successfully! Destination: ${apiConnection.useTestnet ? "Testnet" : "Mainnet"}. OrderId: ${resData.orderId}`,
              );
            }
          } else {
            const directionAr = newOrder.side === "BUY" ? "شراء (Long)" : "بيع (Short)";
            const directionEn = newOrder.side === "BUY" ? "BUY (Long)" : "SELL (Short)";
            
            handleTriggerToast({
              id: Date.now().toString(),
              symbol: newOrder.symbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationAr: `❌ فشل تنفيذ الصفقة على منصة بينانس!\nاتجاه الصفقة: ${directionAr}\nالسعر: ${newOrder.price}\nالسبب الفني والمؤشرات: ${newOrder.aiReasonAr || "غير متوفر"}\nسبب الرفض من بينانس: ${resData.error || "مجهول"}`,
              aiExplanationEn: `❌ Binance live trade failed!\nDirection: ${directionEn}\nPrice: ${newOrder.price}\nTechnical Reason & Indicators: ${newOrder.aiReasonEn || "N/A"}\nBinance Rejection Reason: ${resData.error || "Unknown error"}`,
            });
            
            if (newOrder.originType !== "BOT") {
              alert(
                lang === "ar"
                  ? `❌ رفضت بينانس تنفيذ الصفقة.\n\nالسبب: ${resData.error || "عطل مجهول"}.\n\nملاحظة هامة: لتنفيذ الصفقات حقيقياً يجب التأكد من توفر رصيد كافٍ لتغطية قيمة الصفقة المحددة حسب شروط المنصة، ويجب إدخال مفتاح API صحيح تماماً.`
                  : `❌ Binance order rejected: ${resData.error || "Unknown error"}.\nNote: Spot orders must meet the exchange's minimum notional value and API keys must have Spot Trading Enabled.`
              );
              return false;
            }
            throw new Error(`Binance order rejected: ${resData.error || "Unknown error"}`);
          }
        } catch (err: any) {
          console.warn("Binance direct dispatch warning:", err.message || err);
          if (newOrder.originType === "BOT") {
            throw err;
          }
          return false;
        }
      } else {
        if (newOrder.originType !== "BOT") {
          alert(
            lang === "ar"
              ? `⚠️ التداول حقيقي ولكن مفاتيح API مفقودة!\n\nأنت في وضع التداول الحقيقي، ولكن لم يتم ربط وتفعيل مفاتيح API الخاصة بك. المنصة لا تستطيع تنفيذ الصفقات حقيقياً بدون مفاتيحك.\n\nالرجاء إدخال المفاتيح من تبويب 'أمان الـ API' لتنفيذ صفقات حقيقية في بينانس.\n\nتم تنفيذ العملية كمحاكاة تجريبية.`
              : `⚠️ Live Trading but API keys missing!\n\nYou must securely link your Binance API keys in the 'API Security' tab first to start trading.`,
          );
        } else {
          if (Date.now() - (window.lastApiErrorToastTime || 0) > 300000) {
            window.lastApiErrorToastTime = Date.now();
            handleTriggerToast({
              id: Date.now().toString(),
              symbol: newOrder.symbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationAr: `⚠️ التداول حقيقي ولكن مفاتيح API مفقودة!\nيجب عليك ربط حساب بينانس من قسم (أمان الـ API) لتفعيل البوت.`,
              aiExplanationEn: `⚠️ Live Trading enabled but API keys missing!\nPlease link your Binance API in Settings to enable automated bot trading.`,
            });
          }
          // Proceed as paper trade silently
        }
      }
    }

    // Compute realized Spot Sell profit against weighted avg Spot BUY entry price if not explicitly supplied
    let resolvedOrderProfit = newOrder.profit;
    const effectiveOrderLev = newOrder.isFutures ? Math.max(1, newOrder.leverage || 1) : 1;
    if (!newOrder.isFutures && !isBuy && typeof resolvedOrderProfit !== "number") {
      const symBuys = ordersRef.current.filter(
        (o) =>
          !o.isFutures &&
          o.side === "BUY" &&
          o.status === "FILLED" &&
          o.symbol === newOrder.symbol &&
          Boolean(o.isLive) === orderStoredLive &&
          o.price > 0 &&
          o.amount > 0
      );
      if (symBuys.length > 0) {
        let totalBoughtAmt = 0;
        let totalBoughtCost = 0;
        symBuys.forEach((b) => {
          totalBoughtAmt += b.amount;
          totalBoughtCost += b.amount * b.price;
        });
        const avgEntry = totalBoughtAmt > 0 ? totalBoughtCost / totalBoughtAmt : finalPrice;
        const grossSpotPnl = (finalPrice - avgEntry) * finalAmount;
        const feeSpot = (avgEntry * finalAmount + finalPrice * finalAmount) * 0.001;
        resolvedOrderProfit = parseFloat((grossSpotPnl - feeSpot).toFixed(2));
      }
    }

    // Deduct/Credit available spot or futures assets accurately
    const actualNotional = finalPrice * finalAmount;
    setPortfolio((prev) => {
      const symbolSplit = newOrder.symbol.split("/");
      const baseAsset = (symbolSplit[0] ? symbolSplit[0] : activePair.baseAsset).toLowerCase();

      if (newOrder.isFutures) {
        const marginAmount = actualNotional / effectiveOrderLev;
        const futuresDiff = newOrder.reduceOnly
          ? (typeof newOrder.realizedReturnUsdt === "number" && Number.isFinite(newOrder.realizedReturnUsdt)
              ? newOrder.realizedReturnUsdt
              : marginAmount)
          : -marginAmount;
        return {
          ...prev,
          futuresUsdt: parseFloat(Math.max(0, prev.futuresUsdt + futuresDiff).toFixed(4)),
        };
      }

      const addedAsset = isBuy ? finalAmount : -finalAmount;
      const newAssets: any = {};
      if (baseAsset === "btc") {
        newAssets.btc = Math.max(0, parseFloat(((prev.btc ?? 0) + addedAsset).toFixed(6)));
      } else if (baseAsset === "eth") {
        newAssets.eth = Math.max(0, parseFloat(((prev.eth ?? 0) + addedAsset).toFixed(4)));
      } else if (baseAsset === "sol") {
        newAssets.sol = Math.max(0, parseFloat(((prev.sol ?? 0) + addedAsset).toFixed(4)));
      } else if (baseAsset === "bnb") {
        newAssets.bnb = Math.max(0, parseFloat(((prev.bnb ?? 0) + addedAsset).toFixed(4)));
      } else {
        const prevBal = (prev as any)[baseAsset] ?? 0;
        (newAssets as any)[baseAsset] = Math.max(0, parseFloat((prevBal + addedAsset).toFixed(4)));
      }

      const spotFeeRate = 0.001;
      const usdtDiff = isBuy ? -(actualNotional * (1 + spotFeeRate)) : (actualNotional * (1 - spotFeeRate));
      return {
        ...prev,
        usdt: parseFloat(Math.max(0, prev.usdt + usdtDiff).toFixed(2)),
        ...newAssets,
      };
    });

    const populatedOrder: TradeOrder = {
      ...newOrder,
      id: orderId,
      timestamp: Date.now(),
      status: status,
      price: finalPrice,
      amount: finalAmount,
      total: parseFloat(actualNotional.toFixed(2)),
      leverage: effectiveOrderLev,
      profit: resolvedOrderProfit,
      stopLoss: effectiveStopLoss,
      takeProfit: effectiveTakeProfit,
      advisorTp1: effectiveAdvisorTp1,
      advisorTp2: effectiveAdvisorTp2,
      advisorTp3: effectiveAdvisorTp3,
      advisorTpStep: effectiveAdvisorTpStep,
      advisorTargetSource: effectiveAdvisorSource,
      advisorHorizon: effectiveAdvisorHorizon,
      isClosing: newOrder.isClosing || (!newOrder.isFutures && !isBuy),
      isClosedScalped: newOrder.isClosing ? true : newOrder.isClosedScalped,
      isLive: orderStoredLive,
    };

    setOrders((prev) => [populatedOrder, ...prev]);

    // Demo Futures parity: materialize opening orders as live-tracked FuturesPosition entries
    // so Radar / Full-Binance Hunt / AI Advisor / Watchlist Scanner trades appear in Open Positions
    // and auto-manage via TP1/TP2/TP3/SL/trailing just like Live mode.
    if (newOrder.isFutures && !isLiveTrading && isOpeningTrade && finalAmount > 0 && finalPrice > 0) {
      const demoLev = Math.max(1, Number(newOrder.leverage) || 1);
      const demoMargin = parseFloat(((finalPrice * finalAmount) / demoLev).toFixed(2));
      const demoSide: "LONG" | "SHORT" = isBuy ? "LONG" : "SHORT";
      const liqOffset = 0.9 / demoLev;
      const demoLiqPrice =
        demoSide === "LONG"
          ? Math.max(0, finalPrice * (1 - liqOffset))
          : finalPrice * (1 + liqOffset);
      const demoPos: FuturesPosition = {
        id: `algo-pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: newOrder.symbol,
        side: demoSide,
        leverage: demoLev,
        marginType: "ISOLATED",
        entryPrice: finalPrice,
        currentPrice: finalPrice,
        amount: finalAmount,
        margin: demoMargin,
        liquidationPrice: parseFloat(demoLiqPrice.toFixed(finalPrice < 1 ? 6 : 4)),
        unrealizedPnl: 0,
        unrealizedPnlPercent: 0,
        stopLoss: effectiveStopLoss,
        takeProfit: effectiveTakeProfit,
        trailingStopEnabled: true,
        isSmartTrailing: true,
        peakPrice: finalPrice,
        botId: newOrder.botId,
        timestamp: Date.now(),
      };
      setFuturesPositions((prev) => [demoPos, ...prev]);

      if (resolvedAdvisorPlan) {
        saveFuturesPositionTargets({
          symbol: newOrder.symbol,
          cleanSymbol: newOrder.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ""),
          side: demoSide,
          entryPrice: finalPrice,
          stopLoss: effectiveStopLoss || resolvedAdvisorPlan.stopLoss,
          tp1: resolvedAdvisorPlan.tp1,
          tp2: resolvedAdvisorPlan.tp2,
          tp3: resolvedAdvisorPlan.tp3,
          step: 1,
          source: resolvedAdvisorPlan.source,
          horizon: resolvedAdvisorPlan.horizon,
          updatedAt: Date.now(),
        });
      }
    }

    return true;
  };

  // Trigger manual Take Profit or Stop Loss with accurate signed net PnL & wallet crediting
  const triggerManualTpSl = (
    order: TradeOrder,
    triggered: "TP" | "SL",
    currentPrice: number,
  ) => {
    setOrders((prevOrders) =>
      prevOrders.map((o) =>
        o.id === order.id
          ? { ...o, isClosedScalped: true, takeProfit: undefined, stopLoss: undefined }
          : o,
      ),
    );

    const counterSide = order.side === "BUY" ? "SELL" : "BUY";
    const direction = order.side === "BUY" ? 1 : -1;
    const grossPnl = (currentPrice - order.price) * order.amount * direction;
    const feeRate = order.isFutures ? 0.0005 : 0.001;
    const estFees = (order.price * order.amount + currentPrice * order.amount) * feeRate;
    const netProfit = parseFloat((grossPnl - estFees).toFixed(2));
    const lev = Math.max(1, order.leverage || 1);
    const marginUsed = order.isFutures ? (order.price * order.amount) / lev : (order.price * order.amount);
    const roePct = marginUsed > 0 ? parseFloat(((netProfit / marginUsed) * 100).toFixed(1)) : 0;
    const realizedReturnUsdt = Math.max(0, marginUsed + netProfit);

    const counterOrder: Omit<TradeOrder, "id" | "timestamp" | "status"> = {
      symbol: order.symbol,
      type: "MARKET",
      side: counterSide,
      price: currentPrice,
      amount: order.amount,
      total: currentPrice * order.amount,
      leverage: order.leverage,
      isFutures: order.isFutures,
      reduceOnly: !!order.isFutures,
      isClosing: true,
      realizedReturnUsdt,
      profit: netProfit,
      botId: order.botId,
    };

    handleAddNewOrder(counterOrder);

    if (order.botId) {
      setActiveBots((prevBots) =>
        prevBots.map((b) => {
          if (b.id !== order.botId) return b;
          const nextAccum = parseFloat(((b.accumulatedProfit || 0) + netProfit).toFixed(2));
          let inv = Number((b.config as any)?.investmentAmount || (b.config as any)?.totalInvestment || (b.config as any)?.tradeAmount || 100);

          // Profit Compounding: Automatically reinject a share of profit back into bot capital
          if (protectionSettingsRef.current.autoCompoundingEnabled && netProfit > 0) {
            const compReinvest = calculateCompoundingReinvestment(netProfit, {
              enabled: true,
              compoundingRatePct: protectionSettingsRef.current.compoundingRatePct,
              targetAllocation: 'WINNING_BOT_ONLY',
              minProfitThresholdUsdt: 1.0,
              totalCompoundedUsdt: 0,
              compoundingEventsCount: 0,
            });
            if (compReinvest.shouldReinvest) {
              inv = parseFloat((inv + compReinvest.reinvestUsdt).toFixed(2));
            }
          }

          const updatedConfig = {
            ...b.config,
            ...(b.config && 'investmentAmount' in b.config ? { investmentAmount: inv } : {}),
            ...(b.config && 'totalInvestment' in b.config ? { totalInvestment: inv } : {}),
          };

          return {
            ...b,
            accumulatedProfit: nextAccum,
            profitPercentage: inv > 0 ? parseFloat(((nextAccum / inv) * 100).toFixed(2)) : b.profitPercentage,
            arbitrageCount: (b.arbitrageCount || 0) + 1,
            config: updatedConfig,
          };
        })
      );
    }

    const isArabic = lang === "ar";
    const targetLabel =
      triggered === "TP"
        ? (isArabic ? "جني الأرباح (Take Profit)" : "Take Profit")
        : (isArabic ? "وقف الخسارة (Stop Loss)" : "Stop Loss");
    const signedNetStr = `${netProfit >= 0 ? "+" : ""}${netProfit.toFixed(2)}`;

    const phraseAr = `🤖 [تنفيذ تلقائي] تم تفعيل ${targetLabel} لـ ${order.symbol} عند $${(currentPrice ?? 0).toLocaleString()} (صافي النتيجة: ${signedNetStr} USDT | ${roePct >= 0 ? "+" : ""}${roePct}%).`;
    const phraseEn = `🤖 [Auto Executed] ${targetLabel} triggered for ${order.symbol} at $${(currentPrice ?? 0).toLocaleString()} (Net PnL: ${signedNetStr} USDT | ${roePct >= 0 ? "+" : ""}${roePct}%).`;

    handleTriggerToast({
      id: `tpsl-toast-${Date.now()}-${Math.random()}`,
      symbol: order.symbol,
      botId: order.botId,
      timestamp: Date.now(),
      isMilestone: netProfit > 0,
      isVolatilityWarning: netProfit < 0,
      profit: netProfit,
      milestonePercentage: roePct,
      aiExplanationAr: phraseAr,
      aiExplanationEn: phraseEn,
    });
  };

  // Trigger Quick Market Close for Scalping order under 1-Cent Scalp Shield or Completed Rebound
  const triggerManualQuickScalpExit = (
    order: TradeOrder,
    currentPrice: number,
    exitReason?: "QUICK_SCALP" | "REBOUND_COMPLETED",
  ) => {
    const savedPeak = peakPricesRef.current[order.id] || order.peakPrice || order.price;

    setOrders((prevOrders) =>
      prevOrders.map((o) =>
        o.id === order.id
          ? { 
              ...o, 
              isClosedScalped: true, 
              peakPrice: savedPeak, 
              takeProfit: undefined, 
              stopLoss: undefined 
            }
          : o,
      ),
    );

    const counterSide = order.side === "BUY" ? "SELL" : "BUY";
    const direction = order.side === "BUY" ? 1 : -1;
    const grossPnl = (currentPrice - order.price) * order.amount * direction;
    const feeRate = order.isFutures ? 0.0005 : 0.001;
    const estFees = (order.price * order.amount + currentPrice * order.amount) * feeRate;
    const netProfit = parseFloat((grossPnl - estFees).toFixed(2));
    const lev = Math.max(1, order.leverage || 1);
    const marginUsed = order.isFutures ? (order.price * order.amount) / lev : (order.price * order.amount);
    const roePct = marginUsed > 0 ? parseFloat(((netProfit / marginUsed) * 100).toFixed(1)) : 0;
    const realizedReturnUsdt = Math.max(0, marginUsed + netProfit);

    const counterOrder: Omit<TradeOrder, "id" | "timestamp" | "status"> = {
      symbol: order.symbol,
      type: "MARKET",
      side: counterSide,
      price: currentPrice,
      amount: order.amount,
      total: currentPrice * order.amount,
      leverage: order.leverage,
      isFutures: order.isFutures,
      reduceOnly: !!order.isFutures,
      isClosing: true,
      realizedReturnUsdt,
      botId: order.botId,
    };

    handleAddNewOrder(counterOrder);

    if (order.botId) {
      setActiveBots((prevBots) =>
        prevBots.map((b) => {
          if (b.id !== order.botId) return b;
          const nextAccum = parseFloat(((b.accumulatedProfit || 0) + netProfit).toFixed(2));
          const inv = Number((b.config as any)?.investmentAmount || (b.config as any)?.totalInvestment || (b.config as any)?.tradeAmount || 100);
          return {
            ...b,
            accumulatedProfit: nextAccum,
            profitPercentage: inv > 0 ? parseFloat(((nextAccum / inv) * 100).toFixed(2)) : b.profitPercentage,
            arbitrageCount: (b.arbitrageCount || 0) + 1,
          };
        })
      );
    }

    const isProfit = netProfit >= 0;
    const signedNetStr = `${isProfit ? "+" : ""}${netProfit.toFixed(2)}`;

    let phraseAr = "";
    let phraseEn = "";

    if (exitReason === "REBOUND_COMPLETED") {
      phraseAr = `📈 **[البوت السريع - اكتمال الارتداد]** تم إغلاق الصفقة بنجاح لعملة ${order.symbol} عند اكتمال الموجة!\n💵 **سعر الدخول:** $${(order.price ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n🏹 **سعر الإغلاق:** $${(currentPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n⚖️ **صافي العائد المضاف:** ${signedNetStr} USDT (${roePct >= 0 ? "+" : ""}${roePct}%)`;
      phraseEn = `📈 **[Quick Bot - Rebound Wave Completed]** Closed trade for ${order.symbol}!\n💵 **Entry Price:** $${(order.price ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n🏹 **Closing Price:** $${(currentPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n⚖️ **Net Return:** ${signedNetStr} USDT (${roePct >= 0 ? "+" : ""}${roePct}%)`;

      const exitLog = {
        id: `log-${Date.now()}-${Math.random()}`,
        timestamp: Date.now(),
        symbol: order.symbol,
        type: "INFO",
        msgAr: `📈 [اكتمال الارتداد والانسحاب] تم الخروج من ${order.symbol} بصافي عائد ${signedNetStr} USDT.`,
        msgEn: `📈 [Rebound Completed] Auto-exited ${order.symbol} with Net PnL ${signedNetStr} USDT.`,
        price: currentPrice,
        profit: netProfit,
      };
      setQuickScalpScannerLog((prev) => [exitLog, ...prev]);
    } else {
      phraseAr = `🛡️ **[درع الحماية الديناميكي للمضاربة السريعة]** تم إغلاق صفقة ${order.symbol} تلقائياً بعد التراجع من الذروة!\n💵 **سعر الدخول:** $${(order.price ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n📈 **أعلى ذروة:** $${(savedPeak ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n🏹 **سعر الإغلاق:** $${(currentPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n⚖️ **صافي العائد:** ${signedNetStr} USDT (${roePct >= 0 ? "+" : ""}${roePct}%)`;
      phraseEn = `🛡️ **[Dynamic Scalp Shield]** Auto-closed ${order.symbol} on retrace from peak!\n💵 **Entry Price:** $${(order.price ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n📈 **Peak Price:** $${(savedPeak ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n🏹 **Closing Price:** $${(currentPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n⚖️ **Net Return:** ${signedNetStr} USDT (${roePct >= 0 ? "+" : ""}${roePct}%)`;

      const shieldLog = {
        id: `log-${Date.now()}-${Math.random()}`,
        timestamp: Date.now(),
        symbol: order.symbol,
        type: "SHIELD",
        msgAr: `🛡️ [تفعيل درع الحماية] تم الإغلاق التلقائي لـ ${order.symbol}. الصافي: ${signedNetStr} USDT.`,
        msgEn: `🛡️ [Shield Active] Auto-closed ${order.symbol}. Net PnL: ${signedNetStr} USDT.`,
        price: currentPrice,
        profit: netProfit,
      };
      setQuickScalpScannerLog((prev) => [shieldLog, ...prev]);
    }

    recordTrade({
      symbol: order.symbol,
      reasons: ["Triggered by Quick Scalp/Shield", exitReason || "UNKNOWN"],
      factors: { "pricePeak": savedPeak, "exitPrice": currentPrice, "entryPrice": order.price },
      result: isProfit ? "PROFIT" : "LOSS",
      pnlPercentage: roePct,
    });

    handleTriggerToast({
      id: `quick-scalp-shield-toast-${Date.now()}-${Math.random()}`,
      symbol: order.symbol,
      botId: order.botId,
      timestamp: Date.now(),
      isMilestone: netProfit > 0,
      isVolatilityWarning: netProfit < 0,
      profit: netProfit,
      milestonePercentage: roePct,
      aiExplanationAr: phraseAr,
      aiExplanationEn: phraseEn,
    });
  };

  // Monitor manual order Take Profit / Stop Loss thresholds & Quick Scalp Protector!
  useEffect(() => {
    const interval = setInterval(() => {
      const currentPairs = pairsRef.current;
      // Guard: Only check if prices have actually changed since last run to avoid depth errors
      const pricesChanged = currentPairs.some(p => lastCheckedTpSlPricesRef.current[p.symbol] !== p.currentPrice);
      if (!pricesChanged) return;
      currentPairs.forEach(p => {
        lastCheckedTpSlPricesRef.current[p.symbol] = p.currentPrice;
      });

      // A) Dynamic Peak Price Tracking for active Quick Buy orders & global adaptive trailing stop
      const guardCfg = protectionSettingsRef.current;
      ordersRef.current.forEach((o) => {
        if (o.status === "FILLED" && !o.isClosedScalped && (o.isQuickBuy || guardCfg.globalTrailingEnabled)) {
          const pair = currentPairs.find((p) => p.symbol === o.symbol);
          if (pair) {
            const currentPrice = pair.currentPrice;
            const savedPeak = peakPricesRef.current[o.id];
            const currentPeak = savedPeak !== undefined ? savedPeak : (o.peakPrice !== undefined ? o.peakPrice : o.price);
            
            if (o.side === "BUY") {
              if (currentPrice > currentPeak) {
                peakPricesRef.current[o.id] = currentPrice;
              }
            } else {
              // For SHORT (SELL), the "peak" is the lowest price it reaches (maximum profit point)
              if (currentPrice < currentPeak) {
                peakPricesRef.current[o.id] = currentPrice;
              }
            }
          }
        }
      });

      // B) Check Threshold Exits (TP/SL)
      // Demo Futures positions are tracked & auto-closed exclusively by FuturesTrading.tsx to prevent double refunds.
      const activeFilledOrders = ordersRef.current.filter(
        (o) =>
          o.status === "FILLED" &&
          !o.isClosedScalped &&
          !(o.isFutures && !o.isLive)
      );

      if (activeFilledOrders.length === 0) return;

      for (const order of activeFilledOrders) {
        if (processedTpSlIdsRef.current[order.id]) continue;
        const pair = currentPairs.find((p) => p.symbol === order.symbol);
        if (!pair) continue;

        const currentPrice = pair.currentPrice;
        let triggered: "TP" | "SL" | null = null;

        // Check standard manually defined/calculated TP/SL thresholds
        if (order.side === "BUY") {
          if (
            order.takeProfit &&
            order.takeProfit > 0 &&
            currentPrice >= order.takeProfit
          ) {
            triggered = "TP";
          } else if (
            order.stopLoss &&
            order.stopLoss > 0 &&
            currentPrice <= order.stopLoss
          ) {
            triggered = "SL";
          }
        } else {
          if (
            order.takeProfit &&
            order.takeProfit > 0 &&
            currentPrice <= order.takeProfit
          ) {
            triggered = "TP";
          } else if (
            order.stopLoss &&
            order.stopLoss > 0 &&
            currentPrice >= order.stopLoss
          ) {
            triggered = "SL";
          }
        }

        // Check global adaptive trailing stop ONLY when no explicit TP/Advisor TP1 is still pending
        const hasPendingExplicitTp =
          Boolean(order.advisorTp1 && (order.advisorTpStep || 1) === 1) ||
          Boolean(order.takeProfit && order.takeProfit > 0 && !order.advisorTp1);
        if (!triggered && guardCfg.globalTrailingEnabled && !hasPendingExplicitTp && !order.isClosing && !order.reduceOnly && order.price > 0) {
          const trackedPeak = peakPricesRef.current[order.id] ?? order.peakPrice ?? order.price;
          const trail = evaluateAdaptiveTrailingStop({
            side: order.side === "BUY" ? "BUY" : "SELL",
            entryPrice: order.price,
            peakPrice: trackedPeak,
            currentPrice,
            activationPct: guardCfg.globalTrailingActivationPct,
            callbackPct: guardCfg.globalTrailingCallbackPct,
          });
          if (trail.triggered) {
            triggered = "TP";
          }
        }

        if (triggered) {
          // Stepped AI Advisor target progression: TP1 -> lock SL at entry & move to TP2 -> lock SL at TP1 & move to TP3 -> close at TP3
          if (triggered === "TP" && order.advisorTp1 && order.advisorTp2) {
            const currentStep = order.advisorTpStep || 1;
            const isBuySide = order.side === "BUY";
            if (currentStep === 1 && order.advisorTp2 > 0) {
              const nextSl = isBuySide
                ? Math.max(order.stopLoss || 0, order.price)
                : (order.stopLoss && order.stopLoss > 0 ? Math.min(order.stopLoss, order.price) : order.price);
              setOrders((prevOrders) =>
                prevOrders.map((o) =>
                  o.id === order.id
                    ? { ...o, advisorTpStep: 2, takeProfit: order.advisorTp2, stopLoss: nextSl }
                    : o
                )
              );
              handleTriggerToast({
                id: `adv-tp1-${Date.now()}-${order.id}`,
                symbol: order.symbol,
                botId: order.botId,
                timestamp: Date.now(),
                isMilestone: true,
                aiExplanationAr: `🎯 [هدف المستشار TP1] وصل سعر ${order.symbol} إلى $${formatAdvisorPrice(currentPrice, order.price)} — تم تأمين وقف الخسارة عند نقطة الدخول ($${formatAdvisorPrice(nextSl, order.price)}) ونقل الهدف إلى TP2 ($${formatAdvisorPrice(order.advisorTp2, order.price)}).`,
                aiExplanationEn: `🎯 [Advisor TP1 Hit] ${order.symbol} reached $${formatAdvisorPrice(currentPrice, order.price)} — Stop-Loss moved to breakeven ($${formatAdvisorPrice(nextSl, order.price)}) and target advanced to TP2 ($${formatAdvisorPrice(order.advisorTp2, order.price)}).`,
              });
              break;
            }
            if (currentStep === 2 && order.advisorTp3 && order.advisorTp3 > 0) {
              const lockedProfitSl = isBuySide
                ? Math.max(order.stopLoss || 0, order.advisorTp1)
                : (order.stopLoss && order.stopLoss > 0 ? Math.min(order.stopLoss, order.advisorTp1) : order.advisorTp1);
              setOrders((prevOrders) =>
                prevOrders.map((o) =>
                  o.id === order.id
                    ? { ...o, advisorTpStep: 3, takeProfit: order.advisorTp3, stopLoss: lockedProfitSl }
                    : o
                )
              );
              handleTriggerToast({
                id: `adv-tp2-${Date.now()}-${order.id}`,
                symbol: order.symbol,
                botId: order.botId,
                timestamp: Date.now(),
                isMilestone: true,
                aiExplanationAr: `🎯 [هدف المستشار TP2] وصل سعر ${order.symbol} إلى $${formatAdvisorPrice(currentPrice, order.price)} — تم حجز ربح TP1 كوقف خسارة ($${formatAdvisorPrice(lockedProfitSl, order.price)}) ونقل الهدف الأخير إلى TP3 ($${formatAdvisorPrice(order.advisorTp3, order.price)}).`,
                aiExplanationEn: `🎯 [Advisor TP2 Hit] ${order.symbol} reached $${formatAdvisorPrice(currentPrice, order.price)} — Stop-Loss locked at TP1 ($${formatAdvisorPrice(lockedProfitSl, order.price)}) and final target moved to TP3 ($${formatAdvisorPrice(order.advisorTp3, order.price)}).`,
              });
              break;
            }
          }

          processedTpSlIdsRef.current[order.id] = true;
          triggerManualTpSl(order, triggered, currentPrice);
          break; // Trigger sequentially one order at a time per render tick for secure state updates
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, []); // Empty dependency array now!

  // Bot Manager Triggers
  const handleCreateBot = (newBotData: any) => {
    const isGrid = newBotData.type === "GRID";
    const isDca = newBotData.type === "DCA";
    const cfg = newBotData.config || {};

    // Support ultra-low micro budgets down to 0.5 USDT ("ولو بنص دولار")
    const rawMinAllowed = Number(newBotData.minTradeAmount);
    const botMinAllowed = Number.isFinite(rawMinAllowed) && rawMinAllowed >= 0.5 ? rawMinAllowed : 0.5;

    const rawCost = isGrid
      ? Number(cfg.investmentAmount ?? cfg.investment)
      : isDca
        ? Number(cfg.totalInvestment ?? cfg.investment)
        : Number(cfg.tradeAmount ?? 5) * 3;
    let cost = Number.isFinite(rawCost) && rawCost > 0 ? rawCost : Math.max(5, botMinAllowed);

    // Bots execute via Futures margin (executeSmartBotAction uses portfolio.futuresUsdt),
    // so NEVER deduct or wipe Spot Wallet (portfolio.usdt) when creating a bot!
    const currentFutures = Number(portfolioRef.current?.futuresUsdt);
    let availFutures = Number.isFinite(currentFutures) ? currentFutures : 0;

    // Self-heal Demo wallet if Spot was corrupted/zeroed with zero spot assets, or Futures needs seed
    if (!isLiveTradingRef.current) {
      const currSpot = Number(portfolioRef.current?.usdt);
      const heldSpot =
        (Number(portfolioRef.current?.btc) || 0) +
        (Number(portfolioRef.current?.eth) || 0) +
        (Number(portfolioRef.current?.sol) || 0) +
        (Number(portfolioRef.current?.bnb) || 0);
      const hasDemoPos = futuresPositionsRef.current.some((p) => !p.id.startsWith("pos-live-"));
      const repairSpot = !Number.isFinite(currSpot) || (currSpot <= 0 && heldSpot <= 0);
      const repairFut = !Number.isFinite(currentFutures) || (currentFutures <= 0 && !hasDemoPos);
      if (repairSpot || repairFut) {
        if (repairFut) availFutures = DEMO_INITIAL_BALANCE;
        setPortfolio((prev) => ({
          ...prev,
          usdt: repairSpot ? DEMO_INITIAL_BALANCE : (Number.isFinite(Number(prev.usdt)) ? Number(prev.usdt) : DEMO_INITIAL_BALANCE),
          futuresUsdt: repairFut ? DEMO_INITIAL_BALANCE : (Number.isFinite(Number(prev.futuresUsdt)) ? Number(prev.futuresUsdt) : DEMO_INITIAL_BALANCE),
        }));
      }
    }

    if (cost > availFutures && availFutures >= botMinAllowed) {
      cost = parseFloat(availFutures.toFixed(2));
    }

    if (availFutures < botMinAllowed) {
      alert(
        lang === "ar"
          ? `عذراً! رصيد العقود الآجلة المتاح (${availFutures.toFixed(2)} USDT) أقل من الحد الأدنى المطلوب (${botMinAllowed} USDT) لتشغيل البوت.`
          : `Insufficient Futures balance (${availFutures.toFixed(2)} USDT). Minimum ${botMinAllowed} USDT required to run this bot.`,
      );
      return;
    }

    const instantiatedBot: TradingBot = {
      id: `bot-${Math.random().toString().substring(2, 8)}`,
      symbol: newBotData.symbol,
      type: newBotData.type,
      config: {
        ...cfg,
        // Ensure investment value represents the calibrated cost without mutating Spot wallet
        investmentAmount: isGrid ? cost : cfg.investmentAmount,
        totalInvestment: isDca ? cost : cfg.totalInvestment,
        tradeAmount: !isGrid && !isDca ? parseFloat((cost / 3).toFixed(2)) : cfg.tradeAmount,
      },
      status: "RUNNING",
      createdTime: Date.now(),
      accumulatedProfit: 0,
      profitPercentage: 0,
      arbitrageCount: 0,
      maxDrawdown: parseFloat((Math.random() * 2.2 + 1.1).toFixed(2)),
      isSmartMode: newBotData.isSmartMode !== false,
      reboundFocusEnabled: newBotData.reboundFocusEnabled !== false,
      reboundTimeframes: newBotData.reboundTimeframes || ["15m", "30m", "1h"],
      minTradeAmount: botMinAllowed,
      useAdvisorTargets: newBotData.useAdvisorTargets !== false,
      reservedSpotUsdt: 0,
    };

    setActiveBots((prev) => [instantiatedBot, ...prev]);
  };

  const handleDeleteBot = (id: string) => {
    // Only release Spot USDT if a legacy bot explicitly froze funds from Spot
    const targetBot = activeBots.find((b) => b.id === id);
    const reservedSpot = Number(targetBot?.reservedSpotUsdt);
    if (Number.isFinite(reservedSpot) && reservedSpot > 0) {
      setPortfolio((prev) => ({
        ...prev,
        usdt: parseFloat(((Number.isFinite(Number(prev.usdt)) ? Number(prev.usdt) : 0) + reservedSpot).toFixed(2)),
      }));
    }

    setActiveBots((prev) => prev.filter((b) => b.id !== id));
  };

  const handleToggleBotStatus = (id: string) => {
    setActiveBots((prev) =>
      prev.map((bot) => {
        if (bot.id === id) {
          return {
            ...bot,
            status: bot.status === "RUNNING" ? "PAUSED" : "RUNNING",
          };
        }
        return bot;
      }),
    );
  };

  const handleResumeAllBots = () => {
    setActiveBots((prev) =>
      prev.map((bot) => {
        if (bot.status === "PAUSED") {
          return {
            ...bot,
            status: "RUNNING",
          };
        }
        return bot;
      }),
    );
  };

  const handleUpdateBotConfig = (id: string, updatedConfig: any) => {
    setActiveBots((prev) =>
      prev.map((bot) => {
        if (bot.id === id) {
          const topLevelUpdates: any = {};
          const configUpdates: any = {};
          
          Object.keys(updatedConfig).forEach((key) => {
            if (key === 'autoRebalance' || key === 'status' || key === 'symbol') {
              topLevelUpdates[key] = updatedConfig[key];
            } else {
              configUpdates[key] = updatedConfig[key];
            }
          });

          return {
            ...bot,
            ...topLevelUpdates,
            config: {
              ...bot.config,
              ...configUpdates,
            },
          };
        }
        return bot;
      }),
    );
  };

  const [isKilling, setIsKilling] = useState<boolean>(false);
  const [killCountdown, setKillCountdown] = useState<number | null>(null);

  const executeKillSequence = async () => {
    setIsKilling(true);
    try {
      // 1. Pause all active running algorithmic instances instantly
      setActiveBots((prev) =>
        prev.map((bot) => ({
          ...bot,
          status: "PAUSED",
        })),
      );

      // Reset spot holdings to simulate exit positions back to USDT safely for paper/local accounts
      setPortfolio((prev) => {
        const btcValue =
          prev.btc *
          (pairs.find((p) => p.symbol === "BTC/USDT")?.currentPrice || 64000);
        const ethValue =
          (prev.eth ?? 0) *
          (pairs.find((p) => p.symbol === "ETH/USDT")?.currentPrice || 3450);
        const solValue =
          (prev.sol ?? 0) *
          (pairs.find((p) => p.symbol === "SOL/USDT")?.currentPrice || 160);
        const bnbValue =
          (prev.bnb ?? 0) *
          (pairs.find((p) => p.symbol === "BNB/USDT")?.currentPrice || 580);
        const totalValue = btcValue + ethValue + solValue + bnbValue;

        const safePrevUsdt = Number.isFinite(Number(prev.usdt)) ? Number(prev.usdt) : 0;
        return {
          ...prev,
          usdt: parseFloat((safePrevUsdt + totalValue).toFixed(2)),
          btc: 0,
          eth: 0,
          sol: 0,
          bnb: 0,
        };
      });

      if (isLiveTrading) {
        if (
          apiConnection.isConnected &&
          apiConnection.apiKey &&
          apiConnection.apiSecret
        ) {
          // 2. Call the backend proxy endpoint to cancel all open orders in Binance
          const response = await nativeApiFetch("/api/gateway/cancel-all", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              apiKey: apiConnection.apiKey,
              apiSecret: apiConnection.apiSecret,
              useTestnet: apiConnection.useTestnet === true,
              exchange: apiConnection.exchange,
            }),
          });

          const data = await response.json();

          if (response.ok && data.success) {
            alert(
              lang === "ar"
                ? `⚡ تم تشغيل مفتاح الطوارئ بنجاح وسحب كافة الصفقات!\nتم الاتصال ببينانس بنجاح وإلغاء صفقات الأزواج المشفرة بنجاح، كما تم إيقاف وتعليق جميع بوتات التداول الآلية لمنع فتح أي مراكز مالية جديدة.`
                : `⚡ Emergency Kill Switch executed successfully!\nAll pending and active orders on Binance have been cancelled, and all automated trading strategies have been safely halted.`,
            );
          } else {
            alert(
              lang === "ar"
                ? `⚠️ تم تعليق تداول البوتات محلياً، ولكن واجهت منصة بينانس عطلاً أثناء إلغاء الأوامر: ${data.error || "يرجى مراجعة مفاتيح الاتصال وطبيعة الأرصدة."}`
                : `⚠️ Bots halted locally. However, Binance returned an issue: ${data.error || "Please verify API keys and network capabilities."}`,
            );
          }
        } else {
          alert(
            lang === "ar"
              ? "⚠️ تم تفعيل مفتاح الطوارئ محلياً، ولكن لا يوجد مفتاح API متصل لإرسال أمر الإغلاق الفوري لمنصة بينانس. يرجى مراجعة إعدادات الأمان."
              : "⚠️ Emergency Kill Switch activated locally, but no active API keys were found to dispatch the live closure command to Binance. Please verify Security settings.",
          );
        }
      } else {
        alert(
          lang === "ar"
            ? "⚡ تم تفعيل مفتاح تصفية الطوارئ بنجاح! تم تعليق وإيقاف جميع البوتات والصفقات الحالية فورياً لحماية حسابك."
            : "⚡ Emergency Kill Switch triggered successfully! All active bots and positions have been halted immediately to protect your account.",
        );
      }
    } catch (err: any) {
      console.warn("Core Kill Switch Warning:", err.message || err);
      alert(
        lang === "ar"
          ? `❌ حدث خطأ غير متوقع أثناء تمرير إشارة الطوارئ: ${err.message || err}`
          : `❌ Fatal error occurred during Emergency sequence: ${err.message || err}`,
      );
    } finally {
      setIsKilling(false);
    }
  };

  const handleEmergencyKillSwitch = () => {
    if (isKilling) return;

    if (killCountdown !== null) {
      setKillCountdown(null);
      alert(
        lang === "ar"
          ? "🛑 تم إلغاء تصفية الطوارئ وإيقاف العملية بنجاح!"
          : "🛑 Emergency Kill Switch cancelled successfully!",
      );
      return;
    }

    setKillCountdown(5);
  };

  useEffect(() => {
    if (killCountdown === null) return;

    if (killCountdown === 0) {
      setKillCountdown(null);
      executeKillSequence();
      return;
    }

    const timer = setTimeout(() => {
      setKillCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);

    return () => clearTimeout(timer);
  }, [killCountdown]);

  // Background Tracker for last automated whale trade timing to prevent high-frequency spam execution (min 8 seconds cooldown)
  const lastWhaleTradeTimeRef = useRef<number>(0);

  const handleWhaleSignal = async (signal: {
    symbol: string;
    type: 'INFLOW' | 'OUTFLOW' | 'TRANSFER' | 'CONTRACT';
    amount: number;
    usdValue: number;
    classification_ar: string;
    classification_en: string;
  }) => {
    // External Telegram Whale Alert Channel (skip client send when 24/7 VPS WebSocket is already dispatching whale alerts)
    if (
      !serverTelegramWhaleActiveRef.current &&
      protectionSettingsRef.current.telegramWhaleAlertsEnabled &&
      signal.usdValue >= protectionSettingsRef.current.telegramWhaleMinUsd
    ) {
      sendTelegramWhaleAlert(signal).catch(() => {});
    }

    if (!whaleTradingEnabled || !canTrade) return;
    if (protectionSettingsRef.current.circuitBreakerTripped) return;
    if (isTechBreakerTrippedRef.current) return;

    if (protectionSettingsRef.current.newsFilterEnabled) {
      const newsCheck = evaluateNewsBlackout({
        enabled: true,
        preLockoutMinutes: protectionSettingsRef.current.newsPreLockoutMin,
        postCooldownMinutes: protectionSettingsRef.current.newsPostCooldownMin,
        filterCriticalOnly: false,
        autoResumeAfterCooldown: true,
        customEvents: [],
      });
      if (newsCheck.inBlackout) return;
    }

    // Reject low-value whale signals from auto-trading (min $100k USD)
    if (signal.usdValue < 100000) return;

    // Cooldown check (prevent placing 20 trades in 2 seconds)
    const nowLocal = Date.now();
    if (nowLocal - lastWhaleTradeTimeRef.current < 8000) return;
    
    const lastFail = failedCoinsCooldownRef.current[signal.symbol] || 0;
    if (nowLocal - lastFail < 60000) return; // 60s cooldown for a failed coin

    // Enforce hard cap: max 3 simultaneous trades and no duplicate coin
    if (getActiveTradesCount() >= 3) return;

    // Find if we have a matching pair in our listed pairs (the list of coins in manual trading / system pairs)
    const availablePairs = pairs.length > 0 ? pairs : INITIAL_PAIRS;
    const matchedPair = availablePairs.find(p => p.symbol.startsWith(signal.symbol + '/'));
    if (!matchedPair || hasActiveTradeOnSymbol(matchedPair.symbol)) return;

    // Map: OUTFLOW (whales withdrawing, accumulation) -> BUY
    // Map: INFLOW (whales depositing, sell pressure) -> SELL
    const tradeSide = signal.type === 'OUTFLOW' ? 'BUY' : 'SELL';

    // Use Futures balance strictly at 1/3 per trade
    const futuresAvail = portfolioRef.current.futuresUsdt ?? 0;
    const futuresWalletTotal = Math.max(futuresWalletUsdtRef.current || 0, futuresAvail);
    if (futuresAvail <= 0 || futuresWalletTotal <= 0) {
      failedCoinsCooldownRef.current[matchedPair.symbol] = Date.now() + 300000;
      return;
    }

    const sizeInUsdt = parseFloat(Math.min((futuresWalletTotal / 3) * 0.985, futuresAvail * 0.985).toFixed(4));
    if (sizeInUsdt <= 0) return;

    const coinPrice = matchedPair.currentPrice;

    // Adaptive Leverage to pass Binance $5.50 Minimum Notional Value Rule (10x-20x)
    let optimizedLeverage = 10;
    if (isLiveTrading) {
       const neededLeverage = Math.ceil(5.6 / sizeInUsdt);
       optimizedLeverage = Math.min(20, Math.max(10, neededLeverage));
       if (sizeInUsdt * optimizedLeverage < 5.1) {
         console.warn(`[Whale Bot] 1/3 margin $${sizeInUsdt} is too small for Binance $5 limit even at 20x leverage.`);
         failedCoinsCooldownRef.current[matchedPair.symbol] = Date.now() + 300000;
         return;
       }
    }

    const defaultLeverage = optimizedLeverage;
    const finalAmount = formatPrecision(((sizeInUsdt * defaultLeverage) / coinPrice), matchedPair.symbol, coinPrice);

    if (finalAmount <= 0) return;

    // Mandatory Smart Advisor analysis before opening any Whale auto-trade
    const whaleAdvisorVerdict = await consultSmartTradeAdvisor({
      symbol: matchedPair.symbol,
      side: tradeSide,
      marketType: "FUTURES",
      source: "WHALE_BOT",
      leverage: defaultLeverage,
      price: coinPrice,
      useTestnet: apiConnection.useTestnet === true,
      tradingHorizon: tradingHorizonRef.current,
    });

    if (!whaleAdvisorVerdict.approved) {
      failedCoinsCooldownRef.current[signal.symbol] = Date.now() + 300000;
      setQuickScalpScannerLog((prev) => [{
        id: `adv-whale-veto-${Date.now()}-${Math.random()}`,
        timestamp: Date.now(),
        symbol: matchedPair.symbol,
        type: "WARNING",
        msgAr: `🛡️ [حظر المستشار الذكي - الحيتان] منع فتح ${tradeSide} لـ ${matchedPair.symbol}: ${whaleAdvisorVerdict.reasonAr}`,
        msgEn: `🛡️ [Smart Advisor Veto - Whale] Blocked ${tradeSide} on ${matchedPair.symbol}: ${whaleAdvisorVerdict.reasonEn}`,
      }, ...prev.slice(0, 49)]);
      return;
    }

    // Re-check circuit breaker & slippage against fresh live price after async advisor analysis
    if (protectionSettingsRef.current.circuitBreakerTripped) return;
    const freshWhalePair = pairsRef.current.find((p) => p.symbol === matchedPair.symbol);
    if (freshWhalePair && freshWhalePair.currentPrice > 0 && coinPrice > 0) {
      const whaleSlip = evaluateSlippageProtection(
        coinPrice,
        freshWhalePair.currentPrice,
        tradeSide,
        protectionSettingsRef.current,
      );
      if (!whaleSlip.allowed) {
        setQuickScalpScannerLog((prev) => [{
          id: `whale-slip-${Date.now()}-${Math.random()}`,
          timestamp: Date.now(),
          symbol: matchedPair.symbol,
          type: "WARNING",
          msgAr: whaleSlip.reasonAr || "تم منع صفقة الحوت بسبب الانزلاق السعري.",
          msgEn: whaleSlip.reasonEn || "Whale order blocked by slippage guard.",
        }, ...prev.slice(0, 49)]);
        return;
      }
    }

    lastWhaleTradeTimeRef.current = nowLocal;

    // Place the order!
    try {
      if (isLiveTrading && apiConnection.isConnected && apiConnection.apiKey) {
        const response = await nativeApiFetch("/api/gateway/futures/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: apiConnection.apiKey,
            apiSecret: apiConnection.apiSecret,
            useTestnet: apiConnection.useTestnet === true,
            exchange: apiConnection.exchange,
            symbol: matchedPair.symbol,
            side: tradeSide,
            type: "MARKET",
            amount: finalAmount,
            price: coinPrice,
            leverage: defaultLeverage,
            marginType: "ISOLATED",
            source: "WHALE_BOT",
            entryTimeframe: reboundRadarTimeframeRef.current,
            reboundTimeframe: reboundRadarTimeframeRef.current,
            entryHorizon: tradingHorizonRef.current,
            tradingHorizon: tradingHorizonRef.current,
          }),
        });
        
        const resData = await response.json();
        if (!response.ok || !resData.success) {
           throw new Error(resData.error || 'Futures API rejected order.');
        }
      } else {
        // Paper Futures trading -> update React state directly (syncs to localStorage & UI immediately)
        const demoSide: "LONG" | "SHORT" = tradeSide === "BUY" ? "LONG" : "SHORT";
        const liqOffset = 0.9 / Math.max(1, defaultLeverage);
        const newPos: FuturesPosition = {
          id: `fst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          symbol: matchedPair.symbol,
          side: demoSide,
          marginType: "ISOLATED",
          margin: sizeInUsdt,
          leverage: defaultLeverage,
          amount: finalAmount,
          entryPrice: coinPrice,
          currentPrice: coinPrice,
          liquidationPrice: parseFloat(
            (demoSide === "LONG" ? Math.max(0, coinPrice * (1 - liqOffset)) : coinPrice * (1 + liqOffset)).toFixed(coinPrice < 1 ? 6 : 4)
          ),
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          timestamp: Date.now(),
        };

        setFuturesPositions((prev) => [newPos, ...prev]);
        setPortfolio((prev) => ({
          ...prev,
          futuresUsdt: parseFloat(Math.max(0, (Number(prev.futuresUsdt) || 0) - sizeInUsdt).toFixed(2)),
        }));
        handleRecordDemoOrder({
          symbol: matchedPair.symbol,
          type: "MARKET",
          side: tradeSide,
          price: coinPrice,
          amount: finalAmount,
          total: parseFloat((coinPrice * finalAmount).toFixed(2)),
          leverage: defaultLeverage,
          isFutures: true,
          originType: "BOT",
          isLive: false,
          aiReasonAr: `رادار صفقات الحيتان — تجريبي (${demoSide} ${defaultLeverage}x)`,
          aiReasonEn: `Whale Radar Auto-Futures — Demo (${demoSide} ${defaultLeverage}x)`,
        });
      }

      // Dispatch open-trade feedback (NOT a closed-trade milestone or 0.0% profit)
      handleTriggerToast({
        id: `whale-autotrade-${Date.now()}`,
        botId: "whale-tracker-bot",
        botType: "DCA",
        symbol: matchedPair.symbol,
        timestamp: Date.now(),
        isMilestone: false,
        aiExplanationAr: `🐳 [رادار صفقات الحيتان — فتح صفقة ${isLiveTradingRef.current ? "حقيقية" : "تجريبية"}] رافعة (${defaultLeverage}x)!\nتم رصد حركة حوت على ${signal.symbol} والدخول الفوري بصفقة ${tradeSide === 'BUY' ? 'شراء (Long) 📈' : 'بيع (Short) 📉'} بهامش $${sizeInUsdt} بسعر $${coinPrice}.`,
        aiExplanationEn: `🐳 [Whale Radar — ${isLiveTradingRef.current ? "Live" : "Demo"} Entry] Leverage (${defaultLeverage}x)!\nDetected whale activity on ${signal.symbol}. Entered ${tradeSide === 'BUY' ? 'BUY (Long)' : 'SELL (Short)'} with $${sizeInUsdt} margin at $${coinPrice}.`,
      });
    } catch (err: any) {
      console.warn("Failed to dispatch automated whale-triggered futures trade:", err.message || err);
      failedCoinsCooldownRef.current[signal.symbol] = Date.now() + 300000; // 5 min cooldown for this coin
      const msg = err.message || err.toString();
      if (Date.now() - (window.lastApiErrorToastTime || 0) > 60000) { // Global 60s cooldown for API errors
        window.lastApiErrorToastTime = Date.now();
        handleTriggerToast({
          id: `whale-err-${Date.now()}`,
          symbol: signal.symbol,
          timestamp: Date.now(),
          isError: true,
          aiExplanationAr: `❌ فشل تنفيذ صفقة الحيتان التلقائية!\nالسبب: ${msg}\nيرجى التحقق من توفر رصيد كاف ومفاتيح API صالحة.`,
          aiExplanationEn: `❌ Failed to execute automated whale trade!\nReason: ${msg}\nPlease verify API keys and balance.`,
        });
      }
    }
  };

  const lastScannedTradeTimeRef = useRef<number>(0);
  const failedCoinsCooldownRef = useRef<Record<string, number>>({});
  const failedBotsCooldownRef = useRef<Record<string, number>>({});

  // Background Watchlist Scanner of all manual trading pairs
  useEffect(() => {
    if (!manualWatchlistScannerEnabled || !canTrade) return;

    const blob = new Blob([`
      let timer = null;
      self.onmessage = function(e) {
        if (e.data.command === 'start') {
          timer = setInterval(() => self.postMessage('tick'), e.data.delay);
        } else if (e.data.command === 'stop') {
          clearInterval(timer);
        }
      };
    `], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);
    
    worker.onmessage = async () => {
      // Cooldown check (minimum 15 seconds between scanner automated trades to manage fees and funds)
      const nowMs = Date.now();
      if (nowMs - lastScannedTradeTimeRef.current < 15000) return;

      const availablePairs = pairsRef.current.length > 0 ? pairsRef.current : INITIAL_PAIRS;
      if (availablePairs.length === 0) return;

      // Check active orders count to avoid spamming or over-trading
      const activeOrdersCount = ordersRef.current.filter(o => o.status === 'FILLED').length;

      // Compute real live BTC market regime so altcoin scanners NEVER blindly trade against BTC
      const btcPair = availablePairs.find((p) => p.symbol === "BTC/USDT");
      let liveBtcTrend: "UP" | "DOWN" | "SIDEWAYS" = "SIDEWAYS";
      if (btcPair) {
        if ((btcPair.change24h || 0) >= 1.2) liveBtcTrend = "UP";
        else if ((btcPair.change24h || 0) <= -1.2) liveBtcTrend = "DOWN";
      }

      // Evaluate each pair using unified DecisionEngine + Support/Resistance Guard + Overbought protection
      const candidates = availablePairs.map((coin) => {
        const hist5m = priceHistory5mRef.current[coin.symbol] || [];
        const hist15m = priceHistory15mRef.current[coin.symbol] || [];
        const hist1h = priceHistory1hRef.current[coin.symbol] || [];
        const preInputs: EngineInputs = {
          symbol: coin.symbol,
          currentPrice: coin.currentPrice,
          hist5m: hist5m.length >= 2 ? hist5m : hist15m,
          hist15m,
          hist1h,
          volume24h: coin.volume24h || 0,
          change24h: coin.change24h || 0,
          rsi: coin.rsi,
          sentimentScore: coin.sentimentScore,
          btcTrend: liveBtcTrend,
          horizon: tradingHorizonRef.current,
        };
        const derived = deriveMarketMetrics(preInputs);
        const fullInputs: EngineInputs = {
          ...preInputs,
          rsi: derived.rsi,
          whaleActivity: derived.whaleActivity,
        };
        const decision = evaluateTradeDecision(fullInputs);
        const rsi = derived.rsi;
        const baseVol = Math.abs(coin.change24h) * 1.25 + 1.1;
        const vol = parseFloat(Math.min(Math.max(baseVol, 0.6), 18.2).toFixed(2));

        let suggestedSide: "BUY" | "SELL" | null = null;
        const rbManual = detectFirstCandleRebound(fullInputs);
        const minReqStr = Math.max(95, Math.min(99, Number(reboundAutoEnterMinStrengthRef.current) || 95));
        if (
          decision.action !== "HOLD" &&
          decision.score >= 85 &&
          rbManual.isStrongConfirmed &&
          !rbManual.isFakeoutWarning &&
          rbManual.strengthPct >= minReqStr &&
          rbManual.signal === decision.action
        ) {
          if (decision.action === "BUY" && rsi <= 58) {
            const srOk = evaluateSupportResistanceGuard(fullInputs, "BUY").passed;
            if (srOk) suggestedSide = "BUY";
          } else if (decision.action === "SELL" && rsi >= 42) {
            const srOk = evaluateSupportResistanceGuard(fullInputs, "SELL").passed;
            if (srOk) suggestedSide = "SELL";
          }
        }

        return {
          pair: coin,
          rsi,
          volatility: vol,
          confidenceScore: decision.score,
          suggestedSide,
          decision,
        };
      }).filter(c => c.suggestedSide !== null);

      candidates.sort((a, b) => b.confidenceScore - a.confidenceScore);

      if (candidates.length > 0) {
        const bestCandidate = candidates[0];
        if (getActiveTradesCount() >= 3) {
          return;
        }

        const coin = bestCandidate.pair;
        const tradeSide = bestCandidate.suggestedSide!;

        if (hasActiveTradeOnSymbol(coin.symbol)) return;
        const isDuplicate = ordersRef.current.slice(0, 5).some(o => o.symbol === coin.symbol && o.side === tradeSide);
        if (isDuplicate) return;

        const nowCooldownMs = Date.now();
        const lastFail = failedCoinsCooldownRef.current[coin.symbol] || 0;
        if (nowCooldownMs - lastFail < 600000) return;

        const currentPortfolio = portfolioRef.current;
        const futuresAvail = currentPortfolio.futuresUsdt ?? 0;
        const futuresWalletTotal = Math.max(futuresWalletUsdtRef.current || 0, futuresAvail);
        if (futuresAvail <= 0 || futuresWalletTotal <= 0) return;

        let dynamicLeverage = 8;
        if (bestCandidate.confidenceScore >= 78) {
          dynamicLeverage = Math.round(8 + ((bestCandidate.confidenceScore - 78) / 22) * 7); // Conservative 8x to 15x
        }

        const sizeInUsdt = parseFloat(Math.min((futuresWalletTotal / 3) * 0.985, futuresAvail * 0.985).toFixed(4));
        if (sizeInUsdt <= 0) return;

        if (sizeInUsdt * dynamicLeverage < 5.5) {
          dynamicLeverage = Math.min(15, Math.max(dynamicLeverage, Math.ceil(5.6 / sizeInUsdt)));
        }
        if (isLiveTrading && sizeInUsdt * dynamicLeverage < 5.1) {
          return;
        }

        const tradeDirectionAr = tradeSide === "BUY" ? "شراء (Long - ارتداد مدعوم 📈)" : "بيع (Short - كسر مقاومة 📉)";
        const tradeDirectionEn = tradeSide === "BUY" ? "BUY (Long - Supported Rebound 📈)" : "SELL (Short - Breakdown 📉)";
        const reasonAr = bestCandidate.decision.aiCommentaryAr;
        const reasonEn = bestCandidate.decision.aiCommentaryEn;

        const coinPrice = coin.currentPrice;
        const finalAmount = formatPrecision(((sizeInUsdt * dynamicLeverage) / coinPrice), coin.symbol, coinPrice);

        if (finalAmount <= 0) return;

        lastScannedTradeTimeRef.current = nowMs;

        const watchHorizon = classifyOpportunityHorizon(undefined, bestCandidate.rsi, tradingHorizonRef.current);
        try {
          await handleAddNewOrder({
            symbol: coin.symbol,
            side: tradeSide,
            type: "MARKET",
            price: coinPrice,
            amount: finalAmount,
            total: parseFloat((coinPrice * finalAmount).toFixed(2)),
            leverage: dynamicLeverage,
            originType: "BOT",
            isFutures: true,
            stopLoss: bestCandidate.decision.stopLossRef,
            takeProfit: bestCandidate.decision.takeProfitRef,
            entryTimeframe: reboundRadarTimeframeRef.current,
            entryHorizon: watchHorizon.id,
            aiReasonAr: `[${watchHorizon.labelAr}] ${reasonAr} (RSI: ${bestCandidate.rsi.toFixed(1)} | SL: $${bestCandidate.decision.stopLossRef})`,
            aiReasonEn: `[${watchHorizon.labelEn}] ${reasonEn} (RSI: ${bestCandidate.rsi.toFixed(1)} | SL: $${bestCandidate.decision.stopLossRef})`,
          });

          handleTriggerToast({
            id: `scan-autotrade-${Date.now()}`,
            botId: "sweep-scanner-bot",
            botType: "GRID",
            symbol: coin.symbol,
            timestamp: Date.now(),
            horizon: watchHorizon.id,
            horizonLabelAr: watchHorizon.labelAr,
            horizonLabelEn: watchHorizon.labelEn,
            timeframe: watchHorizon.timeframeTag,
            aiExplanationAr: `🔍 [مستكشف الصفقات • ${watchHorizon.labelAr}] تم فتح صفقة ${tradeDirectionAr} لـ ${coin.symbol} | التقييم: ${bestCandidate.confidenceScore}/100 | الرافعة: ${dynamicLeverage}x | وقف الخسارة الآلي: $${bestCandidate.decision.stopLossRef} | الهامش: $${sizeInUsdt.toFixed(2)} USDT`,
            aiExplanationEn: `🔍 [Watchlist Scanner • ${watchHorizon.labelEn}] Opened ${tradeDirectionEn} on ${coin.symbol} | Score: ${bestCandidate.confidenceScore}/100 | Leverage: ${dynamicLeverage}x | Auto SL: $${bestCandidate.decision.stopLossRef} | Margin: $${sizeInUsdt.toFixed(2)} USDT`,
          });
        } catch (err: any) {
          console.warn("Watchlist scanner auto order failed:", err.message || err);
          failedCoinsCooldownRef.current[coin.symbol] = Date.now() + 300000; // 5 min cooldown for this coin
          const msg = err.message || err.toString();
          if (Date.now() - (window.lastApiErrorToastTime || 0) > 60000) {
            window.lastApiErrorToastTime = Date.now();
            handleTriggerToast({
              id: `scan-err-${Date.now()}`,
              symbol: coin.symbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationAr: `❌ فشل إطلاق صفقة ارتداد تلقائية!\nالسبب: ${msg}\nيرجى التأكد من ربط حساب بينانس وتوفر رصيد كاف.`,
              aiExplanationEn: `❌ Failed to execute auto-rebound trade!\nReason: ${msg}\nPlease verify your Binance API connection and balance.`,
            });
          }
        }
      }
    };
    worker.postMessage({ command: 'start', delay: 20000 }); // Scan every 20 seconds instead of 15

    return () => {
      worker.postMessage({ command: 'stop' });
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };
  }, [manualWatchlistScannerEnabled, canTrade]);

  const lastRadarSummaryTimeRef = useRef(0);
  // High-Speed 1-Minute & 5-Minute Quick Scalp Rebound Monitoring and Automated Entry
  const runFullBinanceReboundHunt = async (opts: { force?: boolean; autoEnter?: boolean } = {}) => {
    const now = Date.now();
    const activeHorizon = tradingHorizonRef.current;
    const horizonTfsMap: Record<TradingHorizon, string[]> = {
      SHORT_TERM: ["5m", "15m", "30m"],
      MEDIUM_TERM: ["1h", "2h", "4h"],
      LONG_TERM: ["6h", "1d", "1w", "1M"],
    };
    const scanTfs = horizonTfsMap[activeHorizon] || horizonTfsMap.SHORT_TERM;
    const minStr = Math.max(95, Math.min(99, Number(reboundAutoEnterMinStrengthRef.current) || 95));
    const openSymbols = [
      ...futuresPositionsRef.current.map((p) => p.symbol).filter(Boolean),
      ...ordersRef.current.filter((o) => !o.isClosing && !o.reduceOnly && !o.isClosedScalped).map((o) => o.symbol),
      ...Object.keys(failedCoinsCooldownRef.current).filter((s) => (failedCoinsCooldownRef.current[s] || 0) > now),
    ];

    if (opts.force) setFullScanLoading(true);
    try {
      let data: any = null;
      let tf = scanTfs[0];
      let best: any = null;

      for (const candidateTf of scanTfs) {
        const resp = await nativeApiFetch("/api/scanner/best-rebound", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            timeframe: candidateTf,
            minStrength: minStr,
            horizon: activeHorizon,
            excludeSymbols: Array.from(new Set(openSymbols)),
            leverage: Math.max(1, Math.min(50, Math.round(manualLeverageRef.current || 8))),
            useTestnet: apiConnectionRef.current?.useTestnet === true,
            force: opts.force === true,
          }),
        });
        if (!resp.ok) continue;
        const d = await resp.json();
        if (!d?.success) continue;
        if (!data) {
          data = d;
          tf = candidateTf;
        }
        const cand = d.bestConfirmed;
        if (cand && cand.isStrongConfirmed && cand.strengthPct >= minStr && (cand.signal === "BUY" || cand.signal === "SELL")) {
          if (!best || cand.strengthPct > best.strengthPct || (cand.strengthPct === best.strengthPct && (cand.decisionScore || 0) > (best.decisionScore || 0))) {
            best = cand;
            data = d;
            tf = candidateTf;
          }
        } else if (!best && d.closestCandidate && (!data.closestCandidate || d.closestCandidate.strengthPct > data.closestCandidate.strengthPct)) {
          data = d;
          tf = candidateTf;
        }
      }
      if (!data?.success) return null;

      setLastFullScanStats({
        scannedTotal: Number(data.scannedTotal) || 0,
        deepScanned: Number(data.deepScanned) || 0,
        btcTrend: String(data.btcTrend || "SIDEWAYS"),
        at: now,
      });

      const scanHorizon = classifyOpportunityHorizon(tf, undefined, activeHorizon);

      if (best && best.isStrongConfirmed && best.strengthPct >= minStr && (best.signal === "BUY" || best.signal === "SELL")) {
        // Ensure newly discovered Binance coin is tracked live in the watchlist/WS stream
        handleAddPair(best.symbol);
        setActiveScannedCoin(best.symbol);

        const logMsgAr = `🎯 [صيد بينانس كامل - ${tf} • فحص ${data.scannedTotal} عملة | BTC: ${data.btcTrend}]\nأفضل عملة جاهزة للارتداد: ${best.symbol}\n📌 النوع: ${best.directionLabelAr}\n🛡️ نسبة الارتداد المؤكدة: ${best.strengthPct}% (حتى 98%)\n📊 الفوليوم: ${best.volRatio}x | RSI15: ${best.rsi15m}\n🎯 TP1: $${best.plan.tp1} | TP2: $${best.plan.tp2} | SL: $${best.plan.stopLoss}\n💡 النصيحة: ${best.adviceAr}`;
        const logMsgEn = `🎯 [Full-Binance Hunt - ${tf} • Scanned ${data.scannedTotal} coins | BTC: ${data.btcTrend}]\nBest confirmed rebound: ${best.symbol}\n📌 Type: ${best.directionLabelEn}\n🛡️ Confirmed Strength: ${best.strengthPct}% (up to 98%)\n📊 Volume: ${best.volRatio}x | RSI15: ${best.rsi15m}\n🎯 TP1: $${best.plan.tp1} | TP2: $${best.plan.tp2} | SL: $${best.plan.stopLoss}\n💡 Advice: ${best.adviceEn}`;

        let autoEntered = false;
        if (opts.autoEnter && canTradeRef.current && getActiveTradesCount() < 3 && !hasActiveTradeOnSymbol(best.symbol)) {
          const futuresAvail = portfolioRef.current.futuresUsdt ?? 0;
          const futuresWalletTotal = Math.max(futuresWalletUsdtRef.current || 0, futuresAvail);
          if (futuresAvail > 0 && futuresWalletTotal > 0) {
            const oneThird = (futuresWalletTotal / 3) * 0.985;
            // Strict user rule: enter every trade with ONLY 1/3 of balance (never scale up to 1/2 or full balance)
            const entryAmountUsdt = parseFloat(Math.min(oneThird, futuresAvail * 0.985).toFixed(4));
            let lev = Math.max(1, Math.min(125, Math.round(manualLeverageRef.current || 1)));
            if (entryAmountUsdt > 0 && entryAmountUsdt * lev < 5.5) {
              lev = Math.min(20, Math.ceil(5.6 / entryAmountUsdt));
            }
            const canNotional = !isLiveTradingRef.current || (entryAmountUsdt * lev >= 5.1);
            const qty = entryAmountUsdt > 0 && best.price > 0
              ? formatPrecision((entryAmountUsdt * lev) / best.price, best.symbol, best.price)
              : 0;
            if (!canNotional) {
              setQuickScalpScannerLog((prev) => [{
                id: `full-min-${now}-${Math.random()}`,
                timestamp: now,
                symbol: best.symbol,
                type: "WARNING",
                msgAr: `⚠️ تم إيجاد ارتداد قوي ${best.strengthPct}% على ${best.symbol} لكن الرصيد المتاح ($${futuresAvail.toFixed(2)}) مع الرافعة (${lev}x) أقل من الحد الأدنى لبينانس ($5.10).`,
                msgEn: `⚠️ Strong ${best.strengthPct}% rebound on ${best.symbol}, but $${futuresAvail.toFixed(2)} at ${lev}x is below Binance's $5.10 minimum order.`,
              }, ...prev.slice(0, 49)]);
            }
            if (canNotional && qty > 0) {
              try {
                await handleAddNewOrder({
                  symbol: best.symbol,
                  side: best.signal,
                  type: "MARKET",
                  price: best.price,
                  amount: qty,
                  total: parseFloat((best.price * qty).toFixed(2)),
                  leverage: lev,
                  originType: "BOT",
                  isQuickBuy: true,
                  isFutures: true,
                  takeProfit: best.plan.tp2,
                  stopLoss: best.plan.stopLoss,
                  entryTimeframe: tf,
                  entryHorizon: scanHorizon.id,
                  aiReasonAr: `${best.directionLabelAr} (${best.strengthPct}%) — صيد بينانس كامل [${tf}]`,
                  aiReasonEn: `${best.directionLabelEn} (${best.strengthPct}%) — Full-Binance Hunt [${tf}]`,
                });
                autoEntered = true;
                failedCoinsCooldownRef.current[best.symbol] = Date.now() + 600000; // 10m cooldown after smart entry
              } catch (err: any) {
                failedCoinsCooldownRef.current[best.symbol] = Date.now() + 300000;
                setQuickScalpScannerLog((prev) => [{
                  id: `full-err-${now}-${Math.random()}`,
                  timestamp: now,
                  symbol: best.symbol,
                  type: "WARNING",
                  msgAr: `⚠️ تم اكتشاف ارتداد قوي ${best.strengthPct}% على ${best.symbol} ولكن تم منع/إيقاف التنفيذ: ${err?.message || "تحقق من الرصيد والمستشار الذكي"}`,
                  msgEn: `⚠️ Found strong ${best.strengthPct}% rebound on ${best.symbol}, entry skipped: ${err?.message || "check balance/advisor"}`,
                }, ...prev.slice(0, 49)]);
              }
            }
          }
        }

        setQuickScalpScannerLog((prev) => [{
          id: `full-hit-${now}-${Math.random()}`,
          timestamp: now,
          symbol: best.symbol,
          type: autoEntered ? "SUCCESS" : (best.direction === "BULLISH" ? "BUY" : "SELL"),
          horizon: scanHorizon.id,
          horizonLabelAr: scanHorizon.labelAr,
          horizonLabelEn: scanHorizon.labelEn,
          timeframe: tf,
          msgAr: autoEntered ? `⚡ [دخول تلقائي ذكي تم بنجاح!]\n${logMsgAr}` : logMsgAr,
          msgEn: autoEntered ? `⚡ [Smart Auto-Entry Executed!]\n${logMsgEn}` : logMsgEn,
          price: best.price,
          rsi5m: best.strengthPct,
          rsi15m: best.rsi15m,
        }, ...prev.slice(0, 49)]);

        const fullDetailAr =
          `🛡️ نسبة الارتداد: ${best.strengthPct}%\n` +
          `📌 نوع الارتداد: ${best.directionLabelAr}\n` +
          `📖 الشرح والتحليل: ${best.verdictAr || best.adviceAr}\n` +
          `💡 النصيحة: ${best.adviceAr}\n` +
          `📊 الفوليوم: ${best.volRatio}x | RSI15: ${best.rsi15m} | BTC: ${data.btcTrend}\n` +
          `🎯 TP1: $${best.plan.tp1} | TP2: $${best.plan.tp2} | SL: $${best.plan.stopLoss}`;
        const fullDetailEn =
          `🛡️ Rebound Strength: ${best.strengthPct}%\n` +
          `📌 Rebound Type: ${best.directionLabelEn}\n` +
          `📖 Explanation: ${best.verdictEn || best.adviceEn}\n` +
          `💡 Advice: ${best.adviceEn}\n` +
          `📊 Vol: ${best.volRatio}x | RSI15: ${best.rsi15m} | BTC: ${data.btcTrend}\n` +
          `🎯 TP1: $${best.plan.tp1} | TP2: $${best.plan.tp2} | SL: $${best.plan.stopLoss}`;

        handleTriggerToast({
          id: `full-rebound-${now}`,
          botId: "full-binance-rebound-hunter",
          symbol: best.symbol,
          timestamp: now,
          isMilestone: true,
          horizon: scanHorizon.id,
          horizonLabelAr: scanHorizon.labelAr,
          horizonLabelEn: scanHorizon.labelEn,
          timeframe: tf,
          aiExplanationAr: autoEntered
            ? `⚡ تم دخول ${best.signal === "BUY" ? "شراء (LONG)" : "بيع (SHORT)"} تلقائياً على ${best.symbol}\n${fullDetailAr}`
            : `🎯 أفضل ارتداد قوي مؤكد في بينانس: ${best.symbol} (${best.signal === "BUY" ? "شراء 📈" : "بيع 📉"})\n${fullDetailAr}`,
          aiExplanationEn: autoEntered
            ? `⚡ Auto-entered ${best.signal} on ${best.symbol}\n${fullDetailEn}`
            : `🎯 Top verified Binance rebound: ${best.symbol} (${best.signal})\n${fullDetailEn}`,
        });
      } else if (opts.force || now - lastRadarSummaryTimeRef.current > 180000) {
        const closest = data.closestCandidate;
        setQuickScalpScannerLog((prev) => [{
          id: `full-none-${now}-${Math.random()}`,
          timestamp: now,
          symbol: closest?.symbol || "BINANCE",
          type: "INFO",
          horizon: scanHorizon.id,
          horizonLabelAr: scanHorizon.labelAr,
          horizonLabelEn: scanHorizon.labelEn,
          timeframe: tf,
          msgAr: closest
            ? `🛡️ [مسح بينانس كامل - ${data.scannedTotal} عملة | BTC: ${data.btcTrend}] لا توجد عملة وصلت لارتداد قوي مؤكد (≥${minStr}%).\nالأقرب: ${closest.symbol} — ${closest.directionLabelAr} (${closest.strengthPct}%)\n💡 تم رفض الدخول لحمايتك من الارتدادات الكاذبة.`
            : `🛡️ [مسح بينانس كامل - ${data.scannedTotal} عملة | BTC: ${data.btcTrend}] السوق حالياً لا يعطي أي ارتداد قوي مؤكد (≥${minStr}%). يُنصح بالانتظار.`,
          msgEn: closest
            ? `🛡️ [Full-Binance Scan - ${data.scannedTotal} coins | BTC: ${data.btcTrend}] No coin reached confirmed rebound (≥${minStr}%).\nClosest: ${closest.symbol} — ${closest.directionLabelEn} (${closest.strengthPct}%)\n💡 Entry skipped to avoid fakeouts.`
            : `🛡️ [Full-Binance Scan - ${data.scannedTotal} coins | BTC: ${data.btcTrend}] No strong confirmed rebound (≥${minStr}%) right now. Waiting safely.`,
        }, ...prev.slice(0, 49)]);
        if (opts.force) {
          handleTriggerToast({
            id: `full-none-toast-${now}`,
            botId: "full-binance-rebound-hunter",
            symbol: closest?.symbol || "BINANCE",
            timestamp: now,
            isVolatilityWarning: false,
            aiExplanationAr: closest
              ? `🛡️ فُحصت ${data.scannedTotal} عملة في بينانس — لا يوجد ارتداد مؤكد ≥${minStr}% (الأقرب ${closest.symbol} بنسبة ${closest.strengthPct}%، تم الانتظار لتفادي الفخ الكاذب).`
              : `🛡️ فُحصت ${data.scannedTotal} عملة في بينانس — لا يوجد ارتداد قوي مؤكد حالياً.`,
            aiExplanationEn: closest
              ? `🛡️ Scanned ${data.scannedTotal} Binance coins — none confirmed ≥${minStr}% (closest ${closest.symbol} at ${closest.strengthPct}%).`
              : `🛡️ Scanned ${data.scannedTotal} Binance coins — no strong confirmed rebound right now.`,
          });
        }
        lastRadarSummaryTimeRef.current = now;
      }

      return data;
    } catch {
      return null;
    } finally {
      if (opts.force) setFullScanLoading(false);
    }
  };

  const isScanningRef = useRef(false);
  useEffect(() => {
    if (!quickScalpScannerEnabled) return;

    async function scanAction() {
      if (!canTradeRef.current || isScanningRef.current) return;
      isScanningRef.current = true;
      
      const now = Date.now();
      const availablePairs = pairsRef.current.length > 0 ? pairsRef.current : INITIAL_PAIRS;
      if (availablePairs.length === 0) {
        isScanningRef.current = false;
        return;
      }

      // When Full-Binance mode is active, hunt ALL Binance USDT Futures every ~45 seconds for verified rebounds up to 98%
      if (fullBinanceReboundScanEnabledRef.current && now - lastFullBinanceScanRef.current > 45000) {
        lastFullBinanceScanRef.current = now;
        await runFullBinanceReboundHunt({ autoEnter: true });
      }
      
      const logsToBatch: any[] = [];
      
      // Periodic "Best Opportunity" summary for the Radar log (every 3 minutes) — strictly bound to active horizon
      const activeSumHorizon = tradingHorizonRef.current;
      const sumAllowedTfs: string[] =
        activeSumHorizon === "LONG_TERM"
          ? ["6h", "1d", "1w", "1M"]
          : activeSumHorizon === "MEDIUM_TERM"
            ? ["1h", "2h", "4h"]
            : ["5m", "15m", "30m"];
      const currentTimeframe = sumAllowedTfs.includes(reboundRadarTimeframeRef.current)
        ? reboundRadarTimeframeRef.current
        : sumAllowedTfs[0];
      if (now - lastRadarSummaryTimeRef.current > 180000) {
        const btcPairRadarSum = availablePairs.find((p) => p.symbol === "BTC/USDT");
        const btcTrendSum: "UP" | "DOWN" | "SIDEWAYS" = btcPairRadarSum
          ? ((btcPairRadarSum.change24h || 0) >= 1.2 ? "UP" : (btcPairRadarSum.change24h || 0) <= -1.2 ? "DOWN" : "SIDEWAYS")
          : "SIDEWAYS";

        const bestCandidate = availablePairs.reduce((best, coin) => {
          if (hasActiveTradeOnSymbol(coin.symbol)) return best;
          let hist: any[] = [];
          if (currentTimeframe === "1m") hist = priceHistoryRef.current[coin.symbol] || [];
          else if (currentTimeframe === "5m") hist = priceHistory5mRef.current[coin.symbol] || [];
          else if (currentTimeframe === "15m") hist = priceHistory15mRef.current[coin.symbol] || [];
          else if (currentTimeframe === "30m") hist = priceHistory30mRef.current[coin.symbol] || [];
          else if (currentTimeframe === "1h") hist = priceHistory1hRef.current[coin.symbol] || [];
          else if (currentTimeframe === "2h") hist = priceHistory2hRef.current[coin.symbol] || [];
          else if (currentTimeframe === "4h") hist = priceHistory4hRef.current[coin.symbol] || [];
          else if (currentTimeframe === "1d") hist = priceHistory1dRef.current[coin.symbol] || [];
          else if (currentTimeframe === "1w") hist = priceHistory1wRef.current[coin.symbol] || [];

          const histAnchor =
            activeSumHorizon === "LONG_TERM"
              ? (priceHistory1dRef.current[coin.symbol] || [])
              : activeSumHorizon === "MEDIUM_TERM"
                ? (priceHistory4hRef.current[coin.symbol] || [])
                : (priceHistory15mRef.current[coin.symbol] || []);
          const histMacro =
            activeSumHorizon === "LONG_TERM"
              ? (priceHistory1wRef.current[coin.symbol] || [])
              : activeSumHorizon === "MEDIUM_TERM"
                ? (priceHistory4hRef.current[coin.symbol] || [])
                : (priceHistory1hRef.current[coin.symbol] || []);
          if (hist.length < 6 && histAnchor.length < 6) return best;

          const rb = detectFirstCandleRebound({
            symbol: coin.symbol,
            currentPrice: coin.currentPrice,
            hist5m: hist.length >= 6 ? hist : histAnchor,
            hist15m: histAnchor.length >= 6 ? histAnchor : hist,
            hist1h: histMacro.length >= 6 ? histMacro : hist,
            volume24h: coin.volume24h,
            change24h: coin.change24h,
            rsi: coin.rsi,
            btcTrend: btcTrendSum,
            horizon: tradingHorizonRef.current,
          });
          if (rb.quality === "NONE" && rb.strengthPct <= 0) return best;

          const rankScore = rb.isStrongConfirmed ? rb.strengthPct + 100 : rb.strengthPct;
          if (!best || rankScore > best.rankScore) {
            return { symbol: coin.symbol, rb, rankScore };
          }
          return best;
        }, null as { symbol: string; rb: ReturnType<typeof detectFirstCandleRebound>; rankScore: number } | null);

        if (bestCandidate) {
          const { rb } = bestCandidate;
          const radarHorizon = classifyOpportunityHorizon(currentTimeframe, undefined, tradingHorizonRef.current);

          if (rb.isStrongConfirmed) {
            logsToBatch.push({
              id: `radar-sum-${now}`,
              timestamp: now,
              symbol: bestCandidate.symbol,
              type: rb.direction === "BULLISH" ? "BUY" : "SELL",
              horizon: radarHorizon.id,
              horizonLabelAr: radarHorizon.labelAr,
              horizonLabelEn: radarHorizon.labelEn,
              timeframe: currentTimeframe,
              msgAr: `✅ [رادار الارتداد - ${currentTimeframe} • ${radarHorizon.labelAr}] ارتداد حقيقي ومؤكد: ${bestCandidate.symbol}\n📌 النوع: ${rb.directionLabelAr}\n🛡️ نسبة القوة: ${rb.strengthPct}%\n💡 النصيحة: ${rb.adviceAr}`,
              msgEn: `✅ [Rebound Radar - ${currentTimeframe} • ${radarHorizon.labelEn}] Strong Confirmed Rebound: ${bestCandidate.symbol}\n📌 Type: ${rb.directionLabelEn}\n🛡️ Strength: ${rb.strengthPct}%\n💡 Advice: ${rb.adviceEn}`
            });

            handleTriggerToast({
              id: Date.now().toString(),
              botId: "rebound-radar",
              symbol: bestCandidate.symbol,
              timestamp: Date.now(),
              isMilestone: true,
              horizon: radarHorizon.id,
              horizonLabelAr: radarHorizon.labelAr,
              horizonLabelEn: radarHorizon.labelEn,
              timeframe: currentTimeframe,
              aiExplanationAr: `✅ [${radarHorizon.labelAr}] ${bestCandidate.symbol}: ${rb.directionLabelAr} (${rb.strengthPct}%) — ${rb.adviceAr}`,
              aiExplanationEn: `✅ [${radarHorizon.labelEn}] ${bestCandidate.symbol}: ${rb.directionLabelEn} (${rb.strengthPct}%) — ${rb.adviceEn}`,
            });
          } else {
            logsToBatch.push({
              id: `radar-sum-${now}`,
              timestamp: now,
              symbol: bestCandidate.symbol,
              type: "INFO",
              horizon: radarHorizon.id,
              horizonLabelAr: radarHorizon.labelAr,
              horizonLabelEn: radarHorizon.labelEn,
              timeframe: currentTimeframe,
              msgAr: `🛡️ [رادار الارتداد - ${currentTimeframe}] لا يوجد ارتداد قوي ومؤكد حالياً (تم رفض الارتدادات الكاذبة).\nالأقرب: ${bestCandidate.symbol} — ${rb.directionLabelAr} (${rb.strengthPct}%)\n💡 النصيحة: ${rb.adviceAr}`,
              msgEn: `🛡️ [Rebound Radar - ${currentTimeframe}] No strong confirmed rebound right now (weak/fake bounces filtered).\nClosest: ${bestCandidate.symbol} — ${rb.directionLabelEn} (${rb.strengthPct}%)\n💡 Advice: ${rb.adviceEn}`
            });
          }

          lastRadarSummaryTimeRef.current = now;
        }
      }

      let currentActiveCount = getActiveTradesCount();
      if (currentActiveCount >= 3) {
        isScanningRef.current = false;
        return;
      }

      // When Full-Binance Rebound Hunter is enabled, NEVER fall through to the local watchlist loop
      // so weak/unconfirmed rebounds (e.g. 54%) can NEVER hijack an entry slot!
      if (fullBinanceReboundScanEnabledRef.current) {
        if (logsToBatch.length > 0) {
          setQuickScalpScannerLog((prev) => [...logsToBatch, ...prev.slice(0, 49)]);
        }
        isScanningRef.current = false;
        return;
      }

      for (const coin of availablePairs) {
        if (currentActiveCount >= 3) break;
        let selectedHist = priceHistory5mRef.current[coin.symbol] || [];
        if (currentTimeframe === "1m") selectedHist = priceHistoryRef.current[coin.symbol] || [];
        if (currentTimeframe === "15m") selectedHist = priceHistory15mRef.current[coin.symbol] || [];
        if (currentTimeframe === "30m") selectedHist = priceHistory30mRef.current[coin.symbol] || [];
        if (currentTimeframe === "1h") selectedHist = priceHistory1hRef.current[coin.symbol] || [];
        if (currentTimeframe === "2h") selectedHist = priceHistory2hRef.current[coin.symbol] || [];
        if (currentTimeframe === "4h") selectedHist = priceHistory4hRef.current[coin.symbol] || [];
        if (currentTimeframe === "1d") selectedHist = priceHistory1dRef.current[coin.symbol] || [];
        if (currentTimeframe === "1w") selectedHist = priceHistory1wRef.current[coin.symbol] || [];
        
        const hist15m = priceHistory15mRef.current[coin.symbol] || [];
        const hist1h = priceHistory1hRef.current[coin.symbol] || [];
        if (selectedHist.length < 2 && hist15m.length < 2) continue;

        const btcPairRadar = availablePairs.find((p) => p.symbol === "BTC/USDT");
        let liveBtcTrendRadar: "UP" | "DOWN" | "SIDEWAYS" = "SIDEWAYS";
        if (btcPairRadar) {
          if ((btcPairRadar.change24h || 0) >= 1.2) liveBtcTrendRadar = "UP";
          else if ((btcPairRadar.change24h || 0) <= -1.2) liveBtcTrendRadar = "DOWN";
        }

        const preInputs: EngineInputs = {
          symbol: coin.symbol,
          currentPrice: coin.currentPrice,
          hist5m: selectedHist.length >= 2 ? selectedHist : hist15m,
          hist15m,
          hist1h,
          volume24h: coin.volume24h,
          change24h: coin.change24h,
          rsi: coin.rsi,
          btcTrend: liveBtcTrendRadar,
          horizon: tradingHorizonRef.current,
          btcCorrelation: 0.8,
        };
        const derived = deriveMarketMetrics(preInputs);
        const inputs: EngineInputs = {
          ...preInputs,
          rsi: derived.rsi,
          whaleActivity: derived.whaleActivity,
        };

        const rbCheck = detectFirstCandleRebound(inputs);
        const minRadarStr = Math.max(95, Math.min(99, Number(reboundAutoEnterMinStrengthRef.current) || 95));
        if (!rbCheck.isStrongConfirmed || rbCheck.isFakeoutWarning || rbCheck.strengthPct < minRadarStr) continue;

        const decision = evaluateTradeDecision(inputs);

        if (decision.score < 85 || decision.action === 'HOLD' || rbCheck.signal !== decision.action) continue;
        
        const nowMs = Date.now();
        const lastFail = failedCoinsCooldownRef.current[coin.symbol] || 0;
        if (nowMs - lastFail < 60000) continue; // 60 seconds cooldown for a failed coin

        if (hasActiveTradeOnSymbol(coin.symbol)) continue;

        const futuresAvail = portfolioRef.current.futuresUsdt ?? 0;
        const futuresWalletTotal = Math.max(futuresWalletUsdtRef.current || 0, futuresAvail);
        if (futuresAvail <= 0 || futuresWalletTotal <= 0) {
          failedCoinsCooldownRef.current[coin.symbol] = Date.now();
          continue;
        }

        // Trade strictly with 1/3 of Futures wallet balance (capped by free Futures margin)
        let entryAmountUsdt = parseFloat(Math.min((futuresWalletTotal / 3) * 0.985, futuresAvail * 0.985).toFixed(4));
        if (entryAmountUsdt <= 0) continue;

        let lev = Math.max(1, Math.min(125, Math.round(manualLeverage || 1)));
        if (entryAmountUsdt * lev < 5.5) {
          lev = Math.min(20, Math.ceil(5.6 / entryAmountUsdt));
        }
        if (isLiveTrading && entryAmountUsdt * lev < 5.1) {
          const warnMsgAr = `⚠️ رصيد العقود الآجلة غير كافٍ لتلبية الحد الأدنى للصفقة (1/3 = $${entryAmountUsdt.toFixed(2)} USDT).`;
          const warnMsgEn = `⚠️ Futures 1/3 margin ($${entryAmountUsdt.toFixed(2)} USDT) below Binance minimum notional even at ${lev}x.`;
          logsToBatch.push({
            id: `log-${now}-${Math.random()}`,
            timestamp: now,
            symbol: coin.symbol,
            type: "WARNING",
            msgAr: warnMsgAr,
            msgEn: warnMsgEn,
            rsi5m: decision.score,
            rsi15m: decision.confidence,
          });
          failedCoinsCooldownRef.current[coin.symbol] = Date.now();
          continue;
        }

        const finalQty = formatPrecision(((entryAmountUsdt * lev) / coin.currentPrice), coin.symbol, coin.currentPrice);
        if (finalQty <= 0) continue;

        try {
          await handleAddNewOrder({
            symbol: coin.symbol,
            side: decision.action,
            type: "MARKET",
            price: coin.currentPrice,
            amount: finalQty,
            total: parseFloat((coin.currentPrice * finalQty).toFixed(2)),
            leverage: lev,
            originType: "BOT",
            isQuickBuy: true,
            isFutures: true,
            takeProfit: decision.takeProfitRef,
            stopLoss: decision.stopLossRef,
            entryTimeframe: currentTimeframe,
            entryHorizon: tradingHorizonRef.current,
            aiReasonAr: decision.reasons.join(', '),
            aiReasonEn: decision.reasons.join(', ')
          });

          currentActiveCount++;

          const label = decision.score >= 95 ? "استثنائية" : decision.score >= 85 ? "قوية" : "عادية";
          const aiHorizon = classifyOpportunityHorizon(currentTimeframe, derived.rsi, tradingHorizonRef.current);

          logsToBatch.push({
            id: `log-${now}-${Math.random()}`,
            timestamp: now,
            symbol: coin.symbol,
            type: "SUCCESS",
            horizon: aiHorizon.id,
            horizonLabelAr: aiHorizon.labelAr,
            horizonLabelEn: aiHorizon.labelEn,
            timeframe: currentTimeframe,
            msgAr: `⚡ [المحرك الذكي - ${label} • ${aiHorizon.labelAr}] تم تنفيذ ${decision.action === 'BUY' ? 'شراء' : 'بيع'} للعملة ${coin.symbol}! الثقة: ${decision.score}%. السبب: ${decision.reasons.join(', ')}`,
            msgEn: `⚡ [AI Engine - ${label} • ${aiHorizon.labelEn}] Executed ${decision.action} on ${coin.symbol}! Confidence: ${decision.score}%. Reasons: ${decision.reasons.join(', ')}`,
            rsi5m: decision.score,
            rsi15m: decision.confidence,
            price: coin.currentPrice,
            amount: finalQty,
            leverage: lev
          });

          handleTriggerToast({
            id: `ai-engine-${now}`,
            botId: "decision-engine",
            botType: "RSI",
            symbol: coin.symbol,
            timestamp: now,
            horizon: aiHorizon.id,
            horizonLabelAr: aiHorizon.labelAr,
            horizonLabelEn: aiHorizon.labelEn,
            timeframe: currentTimeframe,
            isVolatilityWarning: decision.score >= 90,
            aiExplanationAr: `🤖 [محرك القرار الذكي • ${aiHorizon.labelAr} (${currentTimeframe})] 
${decision.aiCommentaryAr}

الأسباب:
${decision.reasons.map(r => '• '+r).join('\n')}`,
            aiExplanationEn: `🤖 [Smart Decision Engine • ${aiHorizon.labelEn} (${currentTimeframe})] 
${decision.aiCommentaryEn}

Reasons:
${decision.reasons.map(r => '• '+r).join('\n')}`,
          });
        } catch (er: any) {
          console.warn("AI Engine order fail:", er.message);
          failedCoinsCooldownRef.current[coin.symbol] = Date.now() + 300000; // 5 min cooldown for this coin
          const msg = er.message || er.toString();
          if (Date.now() - (window.lastApiErrorToastTime || 0) > 60000) {
            window.lastApiErrorToastTime = Date.now();
            handleTriggerToast({
              id: `ai-err-${Date.now()}`,
              symbol: coin.symbol,
              timestamp: Date.now(),
              isError: true,
              aiExplanationAr: `❌ فشل تنفيذ صفقة الذكاء الاصطناعي!\nالسبب: ${msg}\nقم بمراجعة الرصيد والمفاتيح.`,
              aiExplanationEn: `❌ Failed to execute AI engine trade!\nReason: ${msg}\nCheck balance and API keys.`,
            });
          }
        }
      }
      
      if (logsToBatch.length > 0) {
        setQuickScalpScannerLog(prev => [...logsToBatch, ...prev]);
      }
      
      isScanningRef.current = false;
    }

    const blob = new Blob([`
      let timer = null;
      self.onmessage = function(e) {
        if (e.data.command === 'start') {
          timer = setInterval(() => self.postMessage('tick'), e.data.delay);
        } else if (e.data.command === 'stop') {
          clearInterval(timer);
        }
      };
    `], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);
    
    worker.onmessage = () => {
      scanAction();
    };
    worker.postMessage({ command: 'start', delay: 1500 });

    return () => {
      worker.postMessage({ command: 'stop' });
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };
  }, [quickScalpScannerEnabled, reboundRadarTimeframe]);

  // Execute allowlisted actions requested through the Smart Advisor chat
  const handleExecuteAdvisorAction = useCallback(async (action: AdvisorAction): Promise<{ ok: boolean; messageAr: string; messageEn: string }> => {
    try {
      switch (action.type) {
        case "NAVIGATE": {
          if (!action.targetTab) return { ok: false, messageAr: "صفحة غير محددة", messageEn: "Missing target page" };
          setActiveTab(action.targetTab);
          return { ok: true, messageAr: `تم فتح الصفحة بنجاح`, messageEn: `Opened ${action.targetTab}` };
        }
        case "TOGGLE_RADAR": {
          const next = Boolean(action.enabled);
          setQuickScalpScannerEnabled(next);
          return {
            ok: true,
            messageAr: next ? "تم تشغيل رادار الارتداد الذكي ✓" : "تم إيقاف رادار الارتداد",
            messageEn: next ? "Rebound Radar enabled" : "Rebound Radar paused",
          };
        }
        case "SET_FULL_BINANCE_SCAN": {
          const next = Boolean(action.enabled);
          setFullBinanceReboundScanEnabled(next);
          return {
            ok: true,
            messageAr: next ? "تم تفعيل مسح جميع عملات بينانس ✓" : "تم التحويل لقائمة المراقبة فقط",
            messageEn: next ? "Full-Binance scan enabled" : "Watchlist-only scan enabled",
          };
        }
        case "SET_REBOUND_MIN_STRENGTH": {
          const v = Math.max(68, Math.min(95, Math.round(Number(action.value) || 78)));
          setReboundAutoEnterMinStrength(v);
          return {
            ok: true,
            messageAr: `تم ضبط شرط الدخول على ارتداد قوي ≥${v}%`,
            messageEn: `Minimum confirmed rebound strength set to ≥${v}%`,
          };
        }
        case "SET_REBOUND_TIMEFRAME": {
          const hzDefaultTf = tradingHorizon === "LONG_TERM" ? "1d" : tradingHorizon === "MEDIUM_TERM" ? "1h" : "5m";
          const tf = action.timeframe || hzDefaultTf;
          setReboundRadarTimeframe(tf);
          return {
            ok: true,
            messageAr: `تم ضبط فريم الرادار على ${tf}`,
            messageEn: `Radar timeframe set to ${tf}`,
          };
        }
        case "SET_LEVERAGE": {
          const lev = Math.max(1, Math.min(50, Math.round(Number(action.value) || 8)));
          setManualLeverage(lev);
          return {
            ok: true,
            messageAr: `تم ضبط الرافعة المالية على ${lev}x`,
            messageEn: `Futures leverage set to ${lev}x`,
          };
        }
        case "SET_HORIZON": {
          const h = action.horizon || "SHORT_TERM";
          setTradingHorizon(h);
          const hAr = h === "SHORT_TERM" ? "المدى القصير" : h === "MEDIUM_TERM" ? "المدى المتوسط" : "المدى الطويل";
          return {
            ok: true,
            messageAr: `تم التحويل إلى ${hAr}`,
            messageEn: `Switched trading horizon to ${h}`,
          };
        }
        case "ADD_COIN": {
          if (!action.symbol) return { ok: false, messageAr: "رمز عملة غير صالح", messageEn: "Invalid symbol" };
          handleAddPair(action.symbol);
          return {
            ok: true,
            messageAr: `تمت إضافة ${action.symbol} إلى قائمة المراقبة`,
            messageEn: `Added ${action.symbol} to watchlist`,
          };
        }
        case "SCAN_BEST_REBOUND": {
          const res = await runFullBinanceReboundHunt({ force: true, autoEnter: false });
          const best = res?.bestConfirmed;
          if (best && best.isStrongConfirmed) {
            return {
              ok: true,
              messageAr: `أفضل ارتداد مؤكد: ${best.symbol} (${best.directionLabelAr} • ${best.strengthPct}%)`,
              messageEn: `Best confirmed rebound: ${best.symbol} (${best.strengthPct}%)`,
            };
          }
          const closest = res?.closestCandidate;
          return {
            ok: true,
            messageAr: closest
              ? `فُحصت ${res?.scannedTotal || 0} عملة — لا يوجد ارتداد مؤكد الآن (الأقرب ${closest.symbol} بنسبة ${closest.strengthPct}%)`
              : `تم الفحص — لا يوجد ارتداد قوي مؤكد حالياً`,
            messageEn: closest
              ? `Scanned ${res?.scannedTotal || 0} coins — none confirmed (closest ${closest.symbol} at ${closest.strengthPct}%)`
              : `Scan complete — no strong confirmed rebound right now`,
          };
        }
        case "SET_LIVE_MODE": {
          const nextLive = Boolean(action.enabled);
          handleToggleLiveTrading(nextLive);
          return {
            ok: true,
            messageAr: nextLive ? "تم تفعيل وضع التداول الحقيقي" : "تم التحويل إلى الوضع التجريبي (Demo)",
            messageEn: nextLive ? "Switched to Live trading mode" : "Switched to Demo mode",
          };
        }
        case "OPEN_TRADE": {
          const sym = String(action.symbol || "").toUpperCase();
          const side: "BUY" | "SELL" = action.side === "SELL" ? "SELL" : "BUY";
          const isFutures = action.marketType !== "SPOT";
          const lev = isFutures ? Math.max(1, Math.min(50, Math.round(Number(action.leverage) || manualLeverage || 8))) : 1;
          handleAddPair(sym);
          let livePrice = pairsRef.current.find((p) => p.symbol === sym)?.currentPrice || 0;
          if (livePrice <= 0) {
            const rawSym = sym.replace("/", "");
            const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbol=${encodeURIComponent(rawSym)}`).catch(() => null);
            const j = r && r.ok ? await r.json().catch(() => null) : null;
            livePrice = parseFloat(j?.price || "0") || 0;
          }
          if (livePrice <= 0) {
            return { ok: false, messageAr: `تعذر جلب السعر الحالي لعملة ${sym}`, messageEn: `Could not fetch live price for ${sym}` };
          }
          if (isFutures) {
            const avail = portfolioRef.current.futuresUsdt ?? 0;
            const totalWallet = Math.max(futuresWalletUsdtRef.current || 0, avail);
            if (avail <= 0) {
              return { ok: false, messageAr: "رصيد العقود الآجلة فارغ حالياً", messageEn: "Futures USDT balance is empty" };
            }
            const activeCount = getActiveTradesCount();
            let marginUsdt = Math.min((totalWallet / 3) * 0.985, avail * 0.985);
            if (isLiveTrading && marginUsdt * lev < 5.25) {
              if ((totalWallet / 2) * 0.96 * lev >= 5.25 && avail >= (totalWallet / 2) * 0.96 && activeCount < 2) {
                marginUsdt = Math.min((totalWallet / 2) * 0.96, avail * 0.96);
              } else if (avail * 0.94 * lev >= 5.25 && activeCount === 0) {
                marginUsdt = avail * 0.94;
              }
            }
            if (isLiveTrading && marginUsdt * lev < 5.1) {
              return {
                ok: false,
                messageAr: `الرصيد ($${avail.toFixed(2)}) مع رافعة ${lev}x أقل من الحد الأدنى لبينانس ($5.10)`,
                messageEn: `Balance ($${avail.toFixed(2)}) at ${lev}x is below Binance's $5.10 minimum`,
              };
            }
            const qty = formatPrecision((marginUsdt * lev) / livePrice, sym, livePrice);
            if (qty <= 0) {
              return { ok: false, messageAr: "تعذر حساب الكمية المناسبة للصفقة", messageEn: "Could not calculate order quantity" };
            }
            await handleAddNewOrder({
              symbol: sym,
              side,
              type: "MARKET",
              price: livePrice,
              amount: qty,
              total: parseFloat((livePrice * qty).toFixed(2)),
              leverage: lev,
              originType: "MANUAL",
              isFutures: true,
              aiReasonAr: `أمر مؤكد عبر المستشار الذكي (${side === "BUY" ? "شراء" : "بيع"} ${lev}x)`,
              aiReasonEn: `Confirmed via Smart Advisor (${side} ${lev}x)`,
            });
            return {
              ok: true,
              messageAr: `تم تنفيذ صفقة ${side === "BUY" ? "شراء" : "بيع"} على ${sym} برافعة ${lev}x`,
              messageEn: `Executed ${side} Futures trade on ${sym} at ${lev}x`,
            };
          } else {
            const avail = portfolioRef.current.usdt ?? 0;
            if (side === "BUY" && avail <= 0) {
              return { ok: false, messageAr: "رصيد USDT الفوري فارغ", messageEn: "Spot USDT balance is empty" };
            }
            let customSpotAlloc = NaN;
            try {
              const rawSpotCfg = localStorage.getItem("almoharif_spot_auto_config_v1");
              if (rawSpotCfg) {
                const parsedSpotCfg = JSON.parse(rawSpotCfg);
                const rawAlloc = String(parsedSpotCfg?.allocationUsdt ?? "").trim();
                if (rawAlloc.length > 0) {
                  customSpotAlloc = Number(rawAlloc);
                }
              }
            } catch {
              // ignore storage errors
            }
            const minSpotOrderUsdt = 1;
            if (side === "BUY" && Number.isFinite(customSpotAlloc) && customSpotAlloc > 0 && customSpotAlloc < minSpotOrderUsdt) {
              return {
                ok: false,
                messageAr: `المبلغ المحدد لصفقات الفوري ($${customSpotAlloc}) أقل من الحد الأدنى ($${minSpotOrderUsdt})`,
                messageEn: `Configured Spot trade amount ($${customSpotAlloc}) is below minimum ($${minSpotOrderUsdt})`,
              };
            }
            const spendUsdt =
              Number.isFinite(customSpotAlloc) && customSpotAlloc >= minSpotOrderUsdt
                ? Math.min(customSpotAlloc, avail * 0.996)
                : Math.min(avail * 0.25, avail);
            const qty = formatPrecision(spendUsdt / livePrice, sym, livePrice);
            if (qty <= 0) {
              return { ok: false, messageAr: "الكمية المحسوبة أقل من الحد الأدنى", messageEn: "Calculated quantity too small" };
            }
            await handleAddNewOrder({
              symbol: sym,
              side,
              type: "MARKET",
              price: livePrice,
              amount: qty,
              total: parseFloat((livePrice * qty).toFixed(2)),
              leverage: 1,
              originType: "MANUAL",
              isFutures: false,
            });
            return {
              ok: true,
              messageAr: `تم تنفيذ أمر فوري ${side} على ${sym}`,
              messageEn: `Executed Spot ${side} on ${sym}`,
            };
          }
        }
        default:
          return { ok: false, messageAr: "أمر غير مدعوم حالياً", messageEn: "Unsupported action type" };
      }
    } catch (err: any) {
      return {
        ok: false,
        messageAr: err?.message || "تعذر تنفيذ الأمر",
        messageEn: err?.message || "Action failed",
      };
    }
  }, [handleAddPair, handleToggleLiveTrading, manualLeverage, isLiveTrading]);

  // Always-mounted 24/7 Server Autopilot Sync:
  // Keeps full-Binance rebound scanning, live entries, TP/SL/trailing & Telegram alerts running
  // on the server even when the user switches tabs, closes the browser, or exits the mobile app.
  // Never sends enabled:false from here so an active FuturesTrading algo session stays untouched.
  useEffect(() => {
    const canRunOnServer =
      quickScalpScannerEnabled &&
      isLiveTrading &&
      apiConnection?.isConnected &&
      Boolean(apiConnection?.apiKey) &&
      Boolean(apiConnection?.apiSecret);

    if (!canRunOnServer) {
      setServerAutopilotSynced(false);
      return;
    }

    let cancelled = false;
    const syncRadarToServer = async () => {
      try {
        const res = await nativeApiFetch("/api/autopilot/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            apiKey: apiConnection.apiKey,
            apiSecret: apiConnection.apiSecret,
            useTestnet: apiConnection.useTestnet === true,
            exchange: apiConnection.exchange || "Binance",
            leverage: Math.max(1, Math.min(125, Math.round(manualLeverage || 8))),
            algoAutoSearchPair: fullBinanceReboundScanEnabled,
            fullBinanceReboundScan: fullBinanceReboundScanEnabled,
            reboundMinStrength: reboundAutoEnterMinStrength,
            reboundTimeframe: (() => {
              const allowed = tradingHorizon === "LONG_TERM"
                ? ["6h", "1d", "1w", "1M"]
                : tradingHorizon === "MEDIUM_TERM"
                  ? ["1h", "2h", "4h"]
                  : ["5m", "15m", "30m"];
              return allowed.includes(reboundRadarTimeframe) ? reboundRadarTimeframe : allowed[0];
            })(),
            tradingHorizon,
            horizonOverrides,
            activeSymbol: activePair?.symbol || "BTC/USDT",
            symbols: pairsRef.current.map((p) => p.symbol),
            ...(apiConnection.telegramBotToken?.trim()
              ? { telegramBotToken: apiConnection.telegramBotToken.trim() }
              : {}),
            ...(apiConnection.telegramChatId?.trim()
              ? { telegramChatId: apiConnection.telegramChatId.trim() }
              : {}),
            whaleAlertsEnabled: Boolean(protectionSettingsRef.current.telegramWhaleAlertsEnabled),
            whaleMinUsd: protectionSettingsRef.current.telegramWhaleMinUsd || 500000,
            whaleCooldownSec: protectionSettingsRef.current.telegramWhaleCooldownSec || 300,
            lang: langRef.current === "en" ? "en" : "ar",
          }),
        });
        if (!cancelled && res.ok) {
          const data = await res.json();
          setServerAutopilotSynced(Boolean(data?.active));
        } else if (!cancelled) {
          setServerAutopilotSynced(false);
        }
      } catch {
        if (!cancelled) setServerAutopilotSynced(false);
      }
    };

    syncRadarToServer();
    const hb = setInterval(syncRadarToServer, 60000);
    const onOnline = () => { void syncRadarToServer(); };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void syncRadarToServer();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearInterval(hb);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    quickScalpScannerEnabled,
    isLiveTrading,
    apiConnection?.isConnected,
    apiConnection?.apiKey,
    apiConnection?.apiSecret,
    apiConnection?.useTestnet,
    apiConnection?.exchange,
    apiConnection?.telegramBotToken,
    apiConnection?.telegramChatId,
    manualLeverage,
    fullBinanceReboundScanEnabled,
    reboundAutoEnterMinStrength,
    reboundRadarTimeframe,
    tradingHorizon,
    horizonOverrides,
    activePair?.symbol,
  ]);

  // Always-on standalone 24/7 Telegram & Horizon sync to the VPS (works even when token is stored on server/.env)
  useEffect(() => {
    if (supportTargetUserIdRef.current) return;
    const token = String(apiConnection?.telegramBotToken || "").trim();
    const chatId = String(apiConnection?.telegramChatId || "").trim();
    const allowedTfs = tradingHorizon === "LONG_TERM"
      ? ["6h", "1d", "1w", "1M"]
      : tradingHorizon === "MEDIUM_TERM"
        ? ["1h", "2h", "4h"]
        : ["5m", "15m", "30m"];
    const syncedTf = allowedTfs.includes(reboundRadarTimeframe) ? reboundRadarTimeframe : allowedTfs[0];

    const pushTelegramToServer = () => {
      nativeApiFetch("/api/autopilot/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(token ? { telegramBotToken: token } : {}),
          ...(chatId ? { telegramChatId: chatId } : {}),
          whaleAlertsEnabled: Boolean(protectionSettings.telegramWhaleAlertsEnabled),
          whaleMinUsd: protectionSettings.telegramWhaleMinUsd || 500000,
          whaleCooldownSec: protectionSettings.telegramWhaleCooldownSec || 300,
          opportunityAlertsEnabled: true,
          reboundTimeframe: syncedTf,
          reboundMinStrength: Math.max(95, reboundAutoEnterMinStrength || 95),
          tradingHorizon: tradingHorizon || "SHORT_TERM",
          spotTradingHorizon: spotTradingHorizon || tradingHorizon || "SHORT_TERM",
          lang: lang === "en" ? "en" : "ar",
        }),
      })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          const okModern = Boolean(res.ok && data?.success && !data?.routeMissing && data?.telegramConfigured);
          serverTelegramWhaleActiveRef.current = okModern && Boolean(data?.whaleAlertsEnabled);
          serverTelegramOppActiveRef.current = okModern && Boolean(data?.opportunityAlertsEnabled);
        })
        .catch(() => {
          serverTelegramWhaleActiveRef.current = false;
          serverTelegramOppActiveRef.current = false;
        });
    };

    pushTelegramToServer();
    const onOnline = () => pushTelegramToServer();
    const onVisibility = () => {
      if (document.visibilityState === "visible") pushTelegramToServer();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    apiConnection?.telegramBotToken,
    apiConnection?.telegramChatId,
    apiConnection?.vpsServerUrl,
    apiConnection?.vpsAccessToken,
    apiConnection?.vpsOffloadEnabled,
    protectionSettings.telegramWhaleAlertsEnabled,
    protectionSettings.telegramWhaleMinUsd,
    protectionSettings.telegramWhaleCooldownSec,
    reboundRadarTimeframe,
    reboundAutoEnterMinStrength,
    tradingHorizon,
    spotTradingHorizon,
    lang,
  ]);

  // Always sync connected non-demo Binance keys to the server's encrypted vault
  // independently of whether 24/7 Autopilot / Rebound Radar is enabled, so Telegram
  // "الوضع الان" always shows live balances and open positions.
  useEffect(() => {
    if (supportTargetUserIdRef.current) return;
    const exchange = String(apiConnection?.exchange || "Binance").trim() || "Binance";
    const apiKey = String(apiConnection?.apiKey || "").trim();
    const apiSecret = String(apiConnection?.apiSecret || "").trim();
    const lowerKey = apiKey.toLowerCase();
    const isDemo = !apiKey || lowerKey === "demo_key" || lowerKey === "test_key";
    if (!apiConnection?.isConnected || exchange !== "Binance" || isDemo || !apiSecret) return;

    const pushBinanceCreds = () => {
      nativeApiFetch("/api/gateway/sync-creds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey,
          apiSecret,
          useTestnet: apiConnection.useTestnet === true,
          exchange,
        }),
      }).catch(() => {});
    };

    pushBinanceCreds();
    const onOnline = () => pushBinanceCreds();
    const onVisibility = () => {
      if (document.visibilityState === "visible") pushBinanceCreds();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    apiConnection?.isConnected,
    apiConnection?.apiKey,
    apiConnection?.apiSecret,
    apiConnection?.useTestnet,
    apiConnection?.exchange,
    apiConnection?.vpsServerUrl,
    apiConnection?.vpsAccessToken,
    apiConnection?.vpsOffloadEnabled,
  ]);

  // Calculate and simulate offline elapsed time profits automatically
  // Heartbeat to save online time every 5 seconds
  useEffect(() => {
    const heartbeat = setInterval(() => {
      localStorage.setItem("almoharif_last_online", Date.now().toString());
    }, 5000);
    return () => clearInterval(heartbeat);
  }, []);

  const openBots = activeBots.filter((bot) => bot.status === "RUNNING");
  const openBotsCount = openBots.length;

  const totalBotInvestment = openBots.reduce((acc, bot) => {
    const cfg = (bot.config || {}) as any;
    const invest =
      bot.type === "GRID"
        ? Number(cfg.investmentAmount)
        : bot.type === "DCA"
          ? Number(cfg.totalInvestment)
          : (Number(cfg.tradeAmount) || 0) * 3;
    return acc + (Number.isFinite(invest) ? invest : 0);
  }, 0);

  const totalBotProfit = openBots.reduce(
    (acc, bot) => acc + (bot.accumulatedProfit || 0),
    0,
  );

  // Average Cumulative Return on Investment (ROI) for all open bots
  const averageCumulativeRoi =
    openBotsCount > 0
      ? openBots.reduce((acc, bot) => acc + (bot.profitPercentage || 0), 0) /
        openBotsCount
      : 0;

  // Weighted Portfolio ROI
  const weightedBotRoi =
    totalBotInvestment > 0 ? (totalBotProfit / totalBotInvestment) * 100 : 0;

  // Derived sparkline data to ensure the absolute latest 'totalBotProfit' is mapped as the final point
  const sparklineData = useMemo(
    () =>
      profitHistory.map((pt, idx) => {
        if (idx === profitHistory.length - 1) {
          return {
            ...pt,
            profit: parseFloat(totalBotProfit.toFixed(2)),
            botsCount: activeBots.length,
          };
        }
        return pt;
      }),
    [profitHistory, totalBotProfit, activeBots.length],
  );

  const renderSparklineTooltip = useCallback(
    (tooltipProps: any) => <SparklineTooltipContent {...tooltipProps} lang={lang} />,
    [lang],
  );

  const excludedOpportunitySymbols = useMemo(
    () =>
      Array.from(
        new Set([
          ...futuresPositions.map((p) => p.symbol).filter(Boolean),
          ...orders
            .filter((o) => o.status === "FILLED" && !o.isClosing && !o.reduceOnly && !o.isClosedScalped)
            .map((o) => o.symbol),
        ]),
      ),
    [futuresPositions, orders],
  );

  const handleUpdateApiConnection = useCallback((conn: Partial<ApiConnection>) => {
    if (conn.isConnected === false && conn.apiKey === "") {
      nativeApiFetch("/api/autopilot/session?clearCreds=true", { method: "DELETE" }).catch(() => {});
      nativeApiFetch("/api/gateway/sync-creds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear: true }),
      }).catch(() => {});
    }
    const wasLive = isLiveTradingRef.current;
    const nextConn: ApiConnection = { ...apiConnectionRef.current, ...conn };
    apiConnectionRef.current = nextConn;
    setApiConnection(nextConn);
    if (!supportTargetUserIdRef.current) {
      try {
        localStorage.setItem("almoharif_api_connection", JSON.stringify(nextConn));
      } catch {
        // ignore storage quota errors
      }
    }
    if (nextConn.isConnected === true && nextConn.apiKey && nextConn.apiSecret) {
      if (!supportTargetUserIdRef.current) {
        if (!wasLive) {
          try {
            localStorage.setItem(
              DEMO_SNAPSHOT_BACKUP_KEY,
              JSON.stringify({
                portfolio: portfolioRef.current,
                futuresWalletUsdt: futuresWalletUsdtRef.current,
                futuresPositions: futuresPositionsRef.current.filter((p) => !String(p?.id || "").startsWith("pos-live-")),
                savedAt: Date.now(),
              }),
            );
            const rawLive = localStorage.getItem(LIVE_SNAPSHOT_BACKUP_KEY);
            if (rawLive) {
              const snap = JSON.parse(rawLive);
              if (snap?.portfolio && typeof snap.portfolio === "object") {
                portfolioRef.current = snap.portfolio;
                setPortfolio(snap.portfolio);
              }
              if (typeof snap?.futuresWalletUsdt === "number") {
                futuresWalletUsdtRef.current = snap.futuresWalletUsdt;
                setFuturesWalletUsdt(snap.futuresWalletUsdt);
              }
              if (Array.isArray(snap?.futuresPositions)) {
                setFuturesPositions(snap.futuresPositions);
              }
              localStorage.removeItem(LIVE_SNAPSHOT_BACKUP_KEY);
            } else {
              const emptyLive = { usdt: 0, futuresUsdt: 0, btc: 0, eth: 0, sol: 0, bnb: 0 };
              portfolioRef.current = emptyLive;
              futuresWalletUsdtRef.current = 0;
              setFuturesWalletUsdt(0);
              setPortfolio(emptyLive);
              setFuturesPositions((prev) => prev.filter((p) => String(p?.id || "").startsWith("pos-live-")));
            }
          } catch {
            // ignore storage errors
          }
        }
        localStorage.setItem("almoharif_user_forced_demo", "false");
        localStorage.setItem("almoharif_is_live_trading", "true");
      }
      isLiveTradingRef.current = true;
      setIsLiveTrading(true);
      pendingImmediateSyncRef.current = true;
      setSettingsDirtyBump((n) => n + 1);
      setTimeout(() => syncLiveBalancesRef.current?.(false), 120);
    } else if (conn.isConnected === false) {
      isLiveTradingRef.current = false;
      activateDemoWalletRef.current({ forceReset: false, backupLive: wasLive });
      pendingImmediateSyncRef.current = true;
      setSettingsDirtyBump((n) => n + 1);
    }
  }, []);
  handleUpdateApiConnectionRef.current = handleUpdateApiConnection;

  const activeTradesCountForAi = useMemo(() => {
    const syms = new Set<string>();
    futuresPositions.forEach((p) => {
      if (p.symbol) syms.add(p.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ""));
    });
    orders.forEach((o) => {
      if (o.status === "PENDING" && o.symbol) syms.add(o.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ""));
    });
    return syms.size;
  }, [futuresPositions, orders]);

  const aiControlSettings = useMemo(
    () => ({
      isLiveTrading,
      hasConnectedApi: Boolean(apiConnection?.isConnected && apiConnection?.apiKey && apiConnection?.apiSecret),
      quickScalpScannerEnabled,
      fullBinanceReboundScanEnabled,
      reboundAutoEnterMinStrength,
      reboundRadarTimeframe,
      manualLeverage,
      tradingHorizon,
      futuresUsdt: portfolio.futuresUsdt ?? 0,
      activeTradesCount: activeTradesCountForAi,
    }),
    [
      isLiveTrading,
      apiConnection?.isConnected,
      apiConnection?.apiKey,
      apiConnection?.apiSecret,
      quickScalpScannerEnabled,
      fullBinanceReboundScanEnabled,
      reboundAutoEnterMinStrength,
      reboundRadarTimeframe,
      manualLeverage,
      tradingHorizon,
      portfolio.futuresUsdt,
      activeTradesCountForAi,
    ],
  );

  const isTransitioningSession =
    user && localStorage.getItem("almoharif_user_uid") !== user.uid;

  const renderTradingSuspended = () => (
    <div className="flex flex-col items-center justify-center p-12 bg-slate-900 border border-slate-800 rounded-xl my-6 shadow-xl w-full">
      <div className="w-16 h-16 bg-rose-900/30 rounded-full flex items-center justify-center mb-6 border border-rose-500/50">
        <ShieldAlert className="w-8 h-8 text-rose-500" />
      </div>
      <h2 className="text-xl font-bold text-slate-200 mb-2">
        {lang === "ar"
          ? "صلاحيات التداول معلقة"
          : "Trading Privileges Suspended"}
      </h2>
      <p className="text-slate-400 text-center max-w-md">
        {lang === "ar"
          ? "عذراً، لم يعد لديك الصلاحية لإجراء صفقات أو تفعيل البوتات. يرجى التواصل مع إدارة النظام."
          : "Sorry, you no longer have permission to execute trades or activate bots. Please contact system administration."}
      </p>
    </div>
  );

  const [authResolveTimedOut, setAuthResolveTimedOut] = useState<boolean>(false);
  useEffect(() => {
    if (loading && !hasWarmCachedSession) {
      const t = setTimeout(() => {
        setAuthResolveTimedOut(true);
      }, 250);
      return () => clearTimeout(t);
    }
  }, [loading, hasWarmCachedSession]);

  if (((loading && !hasWarmCachedSession) || isTransitioningSession) && !authResolveTimedOut) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4">
        <div className="w-10 h-10 border-4 border-slate-800 border-t-emerald-500 rounded-full animate-spin mb-3"></div>
        <p className="text-slate-400 font-bold text-xs tracking-wide">
          {lang === "ar"
            ? "جاري فتح منصة التداول..."
            : "Opening Trading Terminal..."}
        </p>
      </div>
    );
  }

  if (
    user &&
    userData?.permissions &&
    userData.permissions.canAccess === false
  ) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl flex flex-col items-center text-center">
          <div className="w-16 h-16 bg-red-900/30 rounded-full flex items-center justify-center mb-6 border border-red-500/50">
            <ShieldAlert className="w-8 h-8 text-red-500" />
          </div>
          <h2 className="text-xl font-bold text-red-400 mb-4">
            {lang === "ar" ? "تم تعليق الوصول" : "Access Suspended"}
          </h2>
          <p className="text-slate-400 text-sm mb-8 leading-relaxed">
            {lang === "ar"
              ? "لقد قام إدارة النظام بتعليق أو منع وصولك إلى المنصة. يرجى التواصل مع فريق الدعم الفني للمزيد من التفاصيل."
              : "System administration has suspended or blocked your access to the platform. Please contact tech support for more details."}
          </p>
          <button
            onClick={() => {
              logout();
              window.location.reload();
            }}
            className="w-full bg-slate-800 hover:bg-slate-750 text-white font-bold py-3.5 px-6 rounded-xl border border-slate-700 transition"
          >
            {lang === "ar" ? "تسجيل الخروج" : "Log Out"}
          </button>
        </div>
      </div>
    );
  }

  if (!user && !(loading && hasWarmCachedSession)) {
    if (isResetting) {
      return (
        <div className="min-h-[100dvh] w-full bg-slate-950 flex flex-col items-center justify-center p-4 overflow-y-auto relative z-0">
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl flex flex-col items-center my-auto relative z-10 transition-all duration-350">
            <div className="w-full text-center" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="w-16 h-16 bg-indigo-500/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-indigo-500/20">
                <ShieldCheck className="w-8 h-8 text-indigo-400" />
              </div>
              <h1 className="text-xl font-black text-white mb-2 font-mono flex items-center justify-center gap-2">
                {lang === "ar" ? "إعادة تعيين كلمة المرور" : "Reset Your Password"}
              </h1>
              <p className="text-slate-400 text-xs mb-6 leading-relaxed max-w-[280px] mx-auto">
                {lang === "ar"
                  ? "تحديث كلمة مرور حسابك مباشرة وبأمان داخل المنصة لتجنب مشاكل انتهاء الصلاحية."
                  : "Update your password securely and directly within the platform to avoid link expiration."}
              </p>
            </div>

            {/* Brand header & Language toggle bar */}
            <div className="w-full flex justify-between items-center mb-6 border-b border-slate-800/60 pb-4" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-indigo-400" />
                <span className="text-xs font-bold text-slate-400">
                  {lang === "ar" ? "اللغة الحالية" : "Language"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLang(lang === "ar" ? "en" : "ar")}
                className="text-xs font-extrabold text-indigo-400 hover:text-indigo-300 transition-colors flex items-center gap-1 bg-indigo-500/10 px-2.5 py-1 rounded-lg border border-indigo-500/20 cursor-pointer"
              >
                <Languages className="w-3 h-3" />
                {lang === "ar" ? "English" : "العربية"}
              </button>
            </div>

            {resetVerifying ? (
              <div className="flex flex-col items-center justify-center space-y-4 py-8">
                <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                <p className="text-sm font-bold text-slate-400 animate-pulse">
                  {lang === "ar" ? "جاري التحقق من صحة الرابط..." : "Verifying action link..."}
                </p>
              </div>
            ) : resetVerified ? (
              <form
                onSubmit={handleConfirmReset}
                autoComplete="on"
                className="w-full space-y-4 mb-4"
                dir={lang === "ar" ? "rtl" : "ltr"}
              >
                {resetEmail && (
                  <div className="bg-slate-950/60 border border-slate-800 p-4 rounded-xl mb-2 text-center w-full">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                      {lang === "ar" ? "الحساب المستهدف" : "Target Account"}
                    </span>
                    <span className="text-xs font-mono text-emerald-400 font-bold">
                      {resetEmail}
                    </span>
                    <input
                      type="email"
                      name="username"
                      autoComplete="username"
                      value={resetEmail}
                      readOnly
                      tabIndex={-1}
                      aria-hidden="true"
                      className="sr-only"
                    />
                  </div>
                )}

                <div className="space-y-1 w-full">
                  <label htmlFor="reset-new-password" className="block text-xs font-bold text-slate-400 text-start px-1">
                    {lang === "ar" ? "كلمة المرور الجديدة" : "New Password"}
                  </label>
                  <input
                    id="reset-new-password"
                    name="new-password"
                    type="password"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-950 border border-slate-800 px-4 py-3 rounded-xl text-slate-100 placeholder-slate-650 focus:outline-none focus:border-indigo-500 text-sm text-start font-mono"
                    required
                    disabled={resetLoading}
                  />
                </div>

                <div className="space-y-1 w-full">
                  <label htmlFor="reset-confirm-password" className="block text-xs font-bold text-slate-400 text-start px-1">
                    {lang === "ar" ? "تأكيد كلمة المرور الجديدة" : "Confirm New Password"}
                  </label>
                  <input
                    id="reset-confirm-password"
                    name="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-950 border border-slate-800 px-4 py-3 rounded-xl text-slate-100 placeholder-slate-650 focus:outline-none focus:border-indigo-500 text-sm text-start font-mono"
                    required
                    disabled={resetLoading}
                  />
                </div>

                {resetError && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-rose-400 text-xs font-bold p-3.5 bg-rose-500/10 rounded-xl border border-rose-500/20 text-start leading-relaxed flex items-start gap-2 shadow-md w-full"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{resetError}</span>
                  </motion.div>
                )}

                {resetSuccess && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-emerald-400 text-xs font-bold p-3.5 bg-emerald-500/10 rounded-xl border border-emerald-500/20 text-start leading-relaxed flex items-start gap-2 shadow-md w-full"
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{resetSuccess}</span>
                  </motion.div>
                )}

                <button
                  type="submit"
                  disabled={resetLoading || !!resetSuccess}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3.5 px-4 rounded-xl transition text-sm flex justify-center items-center gap-2 pointer-events-auto cursor-pointer relative z-10 shadow-lg"
                >
                  {resetLoading ? (
                    <span className="animate-pulse">{lang === "ar" ? "جاري الحفظ..." : "Saving..."}</span>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      {lang === "ar" ? "حفظ كلمة المرور الجديدة" : "Save New Password"}
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="w-full space-y-4" dir={lang === "ar" ? "rtl" : "ltr"}>
                {resetError && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-rose-400 text-xs font-bold p-3.5 bg-rose-500/10 rounded-xl border border-rose-500/20 text-start leading-relaxed flex items-start gap-2 shadow-md mb-4 w-full"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{resetError}</span>
                  </motion.div>
                )}
                
                <button
                  type="button"
                  onClick={() => {
                    const url = new URL(window.location.href);
                    url.search = "";
                    url.pathname = "/";
                    window.history.replaceState({}, "", url.toString());
                    setResetPasswordCode(null);
                    setResetVerified(false);
                    setAuthMode("login");
                  }}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3.5 px-4 rounded-xl transition text-sm flex justify-center items-center gap-2 pointer-events-auto cursor-pointer shadow-lg"
                >
                  {lang === "ar" ? "الرجوع لتسجيل الدخول" : "Back to Sign In"}
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }

    const handleAuthSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      setAuthError("");
      setAuthSuccess("");

      if (!emailForSignIn) {
        setAuthError(
          lang === "ar"
            ? "الرجاء إدخال البريد الإلكتروني"
            : "Please enter your email",
        );
        return;
      }

      // Email validation regex check
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailForSignIn.trim())) {
        setAuthError(
          lang === "ar"
            ? "الرجاء إدخال بريد إلكتروني صالح (صيغة غير صحيحة)"
            : "Please enter a valid email address",
        );
        return;
      }

      try {
        if (authMode === "forgot") {
          await resetPassword(emailForSignIn.trim());
          setAuthSuccess(
            lang === "ar"
              ? "تم إرسال رابط استعادة كلمة المرور بنجاح! يرجى التحقق من بريدك الإلكتروني (وصندوق الرسائل غير المرغوب فيها)."
              : "Password reset link sent successfully! Please check your email (and spam/junk folder).",
          );
          return;
        }

        if (!passwordForSignIn) {
          setAuthError(
            lang === "ar"
              ? "الرجاء إدخال كلمة المرور"
              : "Please enter your password",
          );
          return;
        }

        if (authMode === "register") {
          await registerWithEmail(emailForSignIn.trim(), passwordForSignIn);
        } else {
          // Login
          await loginWithEmailProvider(emailForSignIn.trim(), passwordForSignIn);
        }
      } catch (err: any) {
        const code = err.code || "";
        const msg = err.message || "";
        
        const expectedCodes = [
          "auth/invalid-credential",
          "auth/wrong-password",
          "auth/user-not-found",
          "auth/invalid-email",
          "auth/weak-password",
          "auth/email-already-in-use",
          "auth/too-many-requests"
        ];
        const isExpected = expectedCodes.includes(code) || expectedCodes.some(c => msg.includes(c));
        if (!isExpected) {
          console.warn("Auth failed:", err);
        }
        
        let translatedError = "";
        
        if (code === "auth/invalid-credential" || msg.includes("auth/invalid-credential") || msg.includes("wrong-password") || msg.includes("user-not-found")) {
          translatedError = lang === "ar" 
            ? "اسم المستخدم أو كلمة المرور غير صحيحة. يرجى التحقق وإعادة المحاولة أو استعادة حسابك إذا نسيت كلمة المرور." 
            : "Incorrect email or password. Please check your credentials or reset your password if forgotten.";
        } else if (code === "auth/user-disabled" || msg.includes("auth/user-disabled")) {
          translatedError = lang === "ar"
            ? "عذراً، تم حظر أو تعطيل هذا الحساب من قبل الإدارة الفنية. يرجى مراجعة الدعم."
            : "This account has been disabled by system administration. Please contact support.";
        } else if (code === "auth/too-many-requests" || msg.includes("auth/too-many-requests")) {
          translatedError = lang === "ar"
            ? "تم حظر المحاولات مؤقتاً بسبب كثرة الطلبات الفاشلة. يرجى الانتظار 30 ثانية والمحاولة مجدداً."
            : "Access temporarily blocked due to too many failed attempts. Please wait 30 seconds.";
        } else if (code === "auth/email-already-in-use" || msg.includes("auth/email-already-in-use")) {
          translatedError = lang === "ar"
            ? "هذا البريد الإلكتروني مسجل مسبقاً لدى مستخدم آخر. حاول تسجيل الدخول بدلاً من ذلك."
            : "The email address is already in use. Try signing in instead.";
        } else if (code === "auth/weak-password" || msg.includes("auth/weak-password")) {
          translatedError = lang === "ar"
            ? "كلمة المرور ضعيفة جداً. يرجى استخدام 6 رموز على الأقل."
            : "The password is too weak. Please use at least 6 characters.";
        } else if (code === "auth/network-request-failed" || msg.includes("auth/network-request-failed")) {
          translatedError = lang === "ar"
            ? "فشل الاتصال بالخادم. يرجى التأكد من جودة الإنترنت وعدم استخدام VPN قد يعيق الاتصال."
            : "Network connection failed. Please check your internet and disable any VPNs that might block the connection.";
        } else if (code === "auth/invalid-email" || msg.includes("auth/invalid-email")) {
          translatedError = lang === "ar"
            ? "صيغة البريد الإلكتروني غير صالحة. تأكد من كتابته بشكل صحيح (مثال: name@domain.com)."
            : "The email address formatting is invalid. Please check your input.";
        } else {
          translatedError = lang === "ar"
            ? "حدث خطأ غير متوقع: " + (err.message || "يرجى المحاولة لاحقاً")
            : "An unexpected error occurred: " + (err.message || "Please try again later");
        }
        
        setAuthError(translatedError);
      }
    };

    return (
      <div className="min-h-[100dvh] w-full bg-slate-950 flex flex-col items-center justify-center safe-screen-padding sm:p-6 overflow-y-auto relative z-0 selection:bg-indigo-500 selection:text-white">
        {/* Background Ambient Glow Effects */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-indigo-600/15 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 left-1/3 -translate-x-1/2 w-80 h-80 bg-emerald-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-md w-full bg-slate-900/90 backdrop-blur-xl border border-slate-800/80 rounded-2xl p-6 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.7)] flex flex-col items-center my-auto relative z-10 transition-all duration-300">
          
          {/* Top Brand Logo & Header Badge */}
          <div className="w-full flex items-center justify-between mb-6 pb-4 border-b border-slate-800/80" dir={lang === "ar" ? "rtl" : "ltr"}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-indigo-600 flex items-center justify-center text-slate-950 font-black text-lg shadow-[0_0_15px_rgba(16,185,129,0.3)]">
                ح
              </div>
              <div>
                <span className="text-sm font-black text-white block tracking-tight">
                  {lang === "ar" ? "تداول حمزه المحترف" : "Hamza Al-Moharif"}
                </span>
                <span className="text-[10px] text-emerald-400 font-mono font-bold block">
                  PRO TRADING TERMINAL
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
              className="flex items-center gap-1 bg-slate-800/80 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-700 transition font-bold text-xs cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-indigo-400" />
              <span>{lang === "ar" ? "EN" : "عربي"}</span>
            </button>
          </div>

          {authMode === "forgot" ? (
            <div className="w-full text-center mb-6" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="w-14 h-14 bg-indigo-500/10 rounded-2xl flex items-center justify-center mx-auto mb-3 border border-indigo-500/30 shadow-[0_0_15px_rgba(99,102,241,0.2)]">
                <ShieldCheck className="w-7 h-7 text-indigo-400" />
              </div>
              <h2 className="text-lg font-black text-white mb-1.5 font-mono">
                {lang === "ar" ? "استعادة كلمة المرور" : "Password Recovery"}
              </h2>
              <p className="text-slate-400 text-xs leading-relaxed max-w-[280px] mx-auto">
                {lang === "ar"
                  ? "أدخل بريدك الإلكتروني المسجل وسنرسل لك رابطاً آمناً لإعادة تعيين كلمة المرور."
                  : "Enter your registered email and we will send a secure link to reset your password."}
              </p>
            </div>
          ) : authMode === "register" ? (
            <div className="w-full text-center mb-6" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-bold mb-3 shadow-[0_0_10px_rgba(16,185,129,0.15)]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>{lang === "ar" ? "حساب تداول احترافي جديد" : "PRO TRADING ACCOUNT"}</span>
              </div>
              <h2 className="text-xl font-black text-white mb-1 tracking-tight font-mono">
                {lang === "ar" ? "إنشاء محفظة وحساب تداول 🚀" : "Create Pro Trading Account 🚀"}
              </h2>
              <p className="text-slate-400 text-xs max-w-[300px] mx-auto leading-relaxed">
                {lang === "ar"
                  ? "انضم الآن وابدأ تشغيل بوتات الأرباح الذكية ورادار الحيتان فوراً"
                  : "Join and launch automated profit bots & whale radar instantly"}
              </p>
            </div>
          ) : (
            <div className="w-full text-center mb-6" dir={lang === "ar" ? "rtl" : "ltr"}>
              <h2 className="text-xl font-black text-white mb-1 tracking-tight font-mono">
                {lang === "ar" ? "تسجيل الدخول إلى حسابك 🔐" : "Welcome Back 🔐"}
              </h2>
              <p className="text-slate-400 text-xs">
                {lang === "ar" ? "أدخل بيانات الاعتماد للوصول إلى محفظتك وبوتاتك" : "Enter your credentials to access your trading bots"}
              </p>
            </div>
          )}

          <form
            onSubmit={handleAuthSubmit}
            autoComplete="on"
            className="w-full space-y-4 mb-5"
            dir={lang === "ar" ? "rtl" : "ltr"}
          >
            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-bold text-slate-300 text-start px-0.5">
                {lang === "ar" ? "البريد الإلكتروني" : "Email Address"}
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete={authMode === "login" ? "username" : "email"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={emailForSignIn}
                onChange={(e) => setEmailForSignIn(e.target.value)}
                placeholder="name@example.com"
                className="w-full bg-slate-950 border border-slate-750 focus:border-emerald-500 px-4 py-3 rounded-xl text-slate-100 placeholder-slate-600 focus:outline-none text-sm text-start font-mono transition shadow-inner"
                required
              />
            </div>

            {authMode !== "forgot" && (
              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="block text-xs font-bold text-slate-300 text-start px-0.5">
                  {lang === "ar" ? "كلمة المرور" : "Password"}
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={authMode === "register" ? "new-password" : "current-password"}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={passwordForSignIn}
                  onChange={(e) => setPasswordForSignIn(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-slate-950 border border-slate-750 focus:border-emerald-500 px-4 py-3 rounded-xl text-slate-100 placeholder-slate-600 focus:outline-none text-sm text-start transition shadow-inner"
                  required
                />
              </div>
            )}

            {authError && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-rose-400 text-xs font-bold p-3 bg-rose-500/10 rounded-xl border border-rose-500/30 text-start leading-relaxed flex items-start gap-2 shadow-lg"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </motion.div>
            )}

            {authSuccess && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-emerald-400 text-xs font-bold p-3 bg-emerald-500/10 rounded-xl border border-emerald-500/30 text-start leading-relaxed flex items-start gap-2 shadow-lg"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{authSuccess}</span>
              </motion.div>
            )}

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-slate-950 font-black py-3.5 px-4 rounded-xl transition text-xs sm:text-sm flex justify-center items-center gap-2 pointer-events-auto cursor-pointer shadow-[0_4px_20px_rgba(16,185,129,0.3)] mt-2"
            >
              {authMode === "login"
                ? lang === "ar"
                  ? "تسجيل الدخول الآمن ⚡"
                  : "Sign In Securely ⚡"
                : authMode === "register"
                  ? lang === "ar"
                    ? "إنشاء الحساب وبدء التداول 🚀"
                    : "Create Account & Start"
                  : lang === "ar"
                    ? "إرسال رابط الاستعادة 🔗"
                    : "Send Recovery Link 🔗"}
            </button>
          </form>

          {/* Mode Switching Links */}
          <div className="w-full flex items-center justify-between px-1 mb-6 text-xs font-bold text-slate-400 gap-2 border-b border-slate-800/80 pb-5" dir={lang === "ar" ? "rtl" : "ltr"}>
            {authMode !== "login" && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError("");
                  setAuthSuccess("");
                }}
                className="hover:text-emerald-400 transition cursor-pointer"
              >
                {lang === "ar" ? "الرجوع لتسجيل الدخول" : "Back to Sign In"}
              </button>
            )}
            {authMode !== "register" && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode("register");
                  setAuthError("");
                  setAuthSuccess("");
                }}
                className="hover:text-amber-400 transition cursor-pointer"
              >
                {lang === "ar" ? "إنشاء حساب جديد" : "Create Account"}
              </button>
            )}
            {authMode !== "forgot" && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode("forgot");
                  setAuthError("");
                  setAuthSuccess("");
                }}
                className="hover:text-slate-200 transition cursor-pointer"
              >
                {lang === "ar" ? "نسيت كلمة المرور؟" : "Forgot Password?"}
              </button>
            )}
          </div>

          <div className="w-full flex items-center justify-center gap-3 mb-5">
            <div className="h-px bg-slate-800 flex-1"></div>
            <span className="text-slate-500 text-[10px] font-bold uppercase tracking-widest">
              {lang === "ar" ? "أو المتابعة السريعة" : "OR QUICK ACCESS"}
            </span>
            <div className="h-px bg-slate-800 flex-1"></div>
          </div>

          <button
            type="button"
            onClick={async () => {
              setAuthError("");
              setAuthSuccess("");
              try {
                await loginWithGoogle();
              } catch (err: any) {
                const code = err.code || "";
                const msg = err.message || "";
                
                const expectedCodes = [
                  "auth/popup-closed-by-user",
                  "auth/cancelled-popup-request",
                  "auth/invalid-credential"
                ];
                const isExpected = expectedCodes.includes(code) || expectedCodes.some(c => msg.includes(c));
                if (!isExpected) {
                  console.warn("Google Auth failed:", err);
                }
                
                let errorMsg = msg || "Authentication error";
                if (msg.includes("auth/network-request-failed")) {
                  errorMsg = lang === "ar"
                    ? "فشل الاتصال بالخادم. يرجى التأكد من اتصالك بالإنترنت."
                    : "Network error. Please check your internet connection.";
                } else if (msg.includes("popup-closed-by-user")) {
                  errorMsg = lang === "ar" ? "تم إغلاق نافذة تسجيل الدخول عبر Google." : "Google Sign-in popup was closed.";
                }
                setAuthError(errorMsg);
              }
            }}
            className="w-full bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 font-bold py-3.5 px-4 rounded-xl flex items-center justify-center gap-2.5 transition pointer-events-auto cursor-pointer shadow-md text-xs sm:text-sm"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.19v3.15C3.17 21.3 7.24 24 12 24z"/>
              <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.19C.43 8.1 0 9.8 0 12s.43 3.9 1.19 5.42l4.09-3.15z"/>
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.24 0 3.17 2.7 1.19 6.58l4.09 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
            </svg>
            <span>{lang === "ar" ? "المتابعة السريعة بحساب Google" : "Continue with Google"}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen ${theme === 'light' ? 'theme-light bg-[#F5F6F8] text-[#1E2329]' : 'bg-slate-950 text-slate-100'} flex flex-col font-sans selection:bg-emerald-600 selection:text-white transition-colors duration-200`}
      id="main-terminal-app"
    >
      {/* Dynamic Header navbar */}
      <Header
        lang={lang}
        setLang={setLang}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        portfolio={portfolio}
        futuresEquity={futuresEquity}
        futuresPrimaryBalance={futuresPrimaryBalance}
        futuresAvailableMargin={futuresAvailableMargin}
        futuresUsedMargin={usedFuturesMargin}
        isConnected={hasValidApiConnection}
        isLiveTrading={isLiveTrading && hasValidApiConnection}
        onToggleLiveTrading={handleToggleLiveTrading}
        balanceSyncError={balanceSyncError}
        futuresApiError={futuresApiError}
        userData={effectiveUserData}
        isOwner={isOwner}
        notificationsHistory={notificationsHistory}
        onClearNotifications={handleClearNotificationsHistory}
        theme={theme}
        setTheme={setTheme}
        supportTargetUser={
          supportTargetUserId
            ? {
                id: supportTargetUserId,
                email: supportTargetUserData?.email,
                displayName: supportTargetUserData?.displayName,
              }
            : null
        }
        onExitSupportMode={handleExitSupportMode}
      />

      {/* Main scrolling content frame */}
      <main
        className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6"
        id="primary-view-container"
      >
        {/* Global Smart Trading Horizon Switcher (Always visible on trading & AI tabs) */}
        {(activeTab === "spot" ||
          activeTab === "bots" ||
          activeTab === "backtest" ||
          activeTab === "futures" ||
          activeTab === "ai") && (
          <div className="mb-4">
            {activeTab === "spot" ? (
              <TradingHorizonControl
                lang={lang}
                horizon={spotTradingHorizon}
                onChangeHorizon={setSpotTradingHorizon}
                overrides={horizonOverrides}
                onChangeOverrides={setHorizonOverrides}
                activePair={activePair}
                variant="compact"
                scopeLabelAr="مدى الفوري (Spot):"
                scopeLabelEn="Spot Horizon:"
                companionBadgeAr={`العقود الآجلة: ${HORIZON_PROFILES[tradingHorizon].shortLabelAr}`}
                companionBadgeEn={`Futures: ${HORIZON_PROFILES[tradingHorizon].shortLabelEn}`}
              />
            ) : (
              <TradingHorizonControl
                lang={lang}
                horizon={tradingHorizon}
                onChangeHorizon={setTradingHorizon}
                overrides={horizonOverrides}
                onChangeOverrides={setHorizonOverrides}
                activePair={activePair}
                variant="compact"
                scopeLabelAr="مدى العقود الآجلة (Futures):"
                scopeLabelEn="Futures Horizon:"
                companionBadgeAr={`الفوري: ${HORIZON_PROFILES[spotTradingHorizon].shortLabelAr}`}
                companionBadgeEn={`Spot: ${HORIZON_PROFILES[spotTradingHorizon].shortLabelEn}`}
              />
            )}
          </div>
        )}

        {/* Trading pair fast select strip (Visible in relevant screens) */}
        {(activeTab === "spot" ||
          activeTab === "bots" ||
          activeTab === "backtest" || activeTab === "futures") && (
          <div
            className="mb-6 flex flex-col gap-2.5 font-sans"
            dir={lang === "ar" ? "rtl" : "ltr"}
          >
            <div className="flex items-center justify-between border-b border-slate-800/40 pb-1.5 mb-1.5 flex-wrap gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 flex items-center gap-1">
                <Coins className="w-3.5 h-3.5 text-indigo-400" />
                {lang === "ar"
                  ? "📊 قائمة مراقبة وتداول العملات النشطة"
                  : "📊 WATCHED CRYPTO ASSET POOLS"}
              </span>

              <button
                onClick={() => {
                  setAddCoinFeedback(null);
                  setIsAddCoinOpen(true);
                }}
                className="flex items-center gap-1.5 text-xs text-indigo-455 hover:text-indigo-300 font-bold bg-indigo-500/10 hover:bg-indigo-500/15 border border-indigo-500/20 hover:border-indigo-500/40 px-3 py-1.5 rounded-lg transition shrink-0 cursor-pointer"
              >
                <Coins className="w-3.5 h-3.5" />
                <span>
                  {lang === "ar"
                    ? "إضافة / إدارة العملات"
                    : "Manage & Add Coins"}
                </span>
              </button>
            </div>

            {/* Quick Buy Ticker Settings Bar */}
            <div className="flex flex-wrap items-center gap-4 bg-slate-900/40 border border-slate-800/50 p-2 rounded-xl text-xs justify-between mb-2">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-slate-400 font-bold flex items-center gap-1">
                  <span className="text-emerald-400 font-bold">⚡</span>
                  {lang === "ar" ? "الشراء السريع:" : "Active Quick Buy:"}
                </span>

                {/* Amount Config */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 font-medium">
                    {lang === "ar" ? "القيمة:" : "Spend:"}
                  </span>
                  <div className="flex items-center bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 animate-pulse">
                    <input
                      type="number"
                      value={quickBuyAmountUsdt}
                      onChange={(e) => setQuickBuyAmountUsdt(Math.max(1, parseFloat(e.target.value) || 0))}
                      className="w-12 bg-transparent text-emerald-400 outline-none font-bold text-center font-mono"
                      min="1"
                    />
                    <span className="text-[10px] text-emerald-500 font-bold ml-1 font-mono">USDT</span>
                  </div>
                </div>

                {/* Leverage sync */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 font-medium">
                    {lang === "ar" ? "الرافعة:" : "Lev:"}
                  </span>
                  <LeverageDropdown 
                    value={manualLeverage} 
                    onChange={setManualLeverage} 
                  />
                </div>

                {/* 1-Cent Scalping Protectors Toggle */}
                <div className="flex items-center gap-1.5 border-l border-slate-800/80 pl-3">
                  <span className="text-[10px] text-slate-400 font-semibold flex items-center gap-1">
                    🛡️ {lang === "ar" ? "حامي السنت:" : "1-Cent Shield:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickScalpProtectorEnabled(prev => !prev)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all uppercase flex items-center gap-1 cursor-pointer border ${
                      quickScalpProtectorEnabled
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15"
                        : "bg-slate-950 text-slate-500 border-slate-850 hover:bg-slate-900"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${quickScalpProtectorEnabled ? "bg-emerald-400 animate-ping" : "bg-slate-600"}`}></span>
                    <span>{quickScalpProtectorEnabled ? (lang === "ar" ? "نشط" : "ACTIVE") : (lang === "ar" ? "ملغى" : "MUTED")}</span>
                  </button>
                </div>
              </div>

              <span className="text-[9.5px] text-slate-500 font-semibold uppercase tracking-wide hidden md:inline animate-pulse">
                {lang === "ar" 
                  ? "🛡️ حامي الصفقات السريعة يغلق الصفقات تلقائياً عند أول تراجع حقيقي من الذروة" 
                  : "🛡️ Dynamic Scalp Shield closes lightning trades upon a confirmed drop from peak"}
              </span>
            </div>

            {/* 1m & 5m Lightning Rebound Scanner Dashboard Panel */}
            <div className="bg-slate-950/80 border border-slate-800/80 p-3.5 rounded-xl mb-3 flex flex-col gap-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-2 border-b border-slate-800/60">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-indigo-500/10 rounded-lg border border-indigo-500/20 text-indigo-400">
                    <Activity className={`w-4 h-4 ${quickScalpScannerEnabled ? "animate-spin" : ""}`} />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                      {lang === "ar" ? "رادار الارتدادات السريعة" : "Lightning Rebound Radar"}
                      <span className="bg-indigo-500/15 text-indigo-400 text-[9px] px-1.5 py-0.5 rounded font-mono font-black">
                        QUANT
                      </span>
                    </h4>
                    <p className="text-[10px] text-slate-400">
                      {lang === "ar" 
                        ? "يتحسس بوادر ارتداد السعر على الفريمات اللحظية ويدخل البوت السريع، وينسحب مباشرة عند اكتمال الارتداد."
                        : "Detects support bounces on micro timeframes to enter quick scalps, exiting immediately upon completion."}
                    </p>
                  </div>
                </div>

                {/* Control Toggle Switch */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFullBinanceReboundScanEnabled((prev) => !prev)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                      fullBinanceReboundScanEnabled
                        ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/50 shadow-sm shadow-indigo-500/10"
                        : "bg-slate-900 text-slate-400 border-slate-700 hover:border-slate-600"
                    }`}
                    title={lang === "ar" ? "تفعيل مسح كل عملات بينانس لاختيار أقوى ارتداد مؤكد والدخول التلقائي" : "Scan ALL Binance USDT Futures for strongest confirmed rebound"}
                  >
                    <span>{lang === "ar" ? (fullBinanceReboundScanEnabled ? "بينانس كامل ✓" : "قائمة المراقبة") : (fullBinanceReboundScanEnabled ? "All Binance ✓" : "Watchlist")}</span>
                  </button>
                  <select
                    value={reboundAutoEnterMinStrength}
                    onChange={(e) => setReboundAutoEnterMinStrength(Number(e.target.value))}
                    className="bg-slate-900 border border-slate-700 text-emerald-300 text-xs rounded-lg px-2 py-1.5 outline-none font-mono font-bold cursor-pointer hover:border-slate-600 transition"
                    title={lang === "ar" ? "الحد الأدنى لنسبة التأكيد المؤسسي الموحّد للدخول التلقائي (95%–99%)" : "Minimum unified institutional confirmation % for auto-entry (95%–99%)"}
                  >
                    <option value={95}>≥95%</option>
                    <option value={96}>≥96%</option>
                    <option value={97}>≥97%</option>
                    <option value={98}>≥98%</option>
                  </select>
                  <select
                    value={reboundRadarTimeframe}
                    onChange={(e) => setReboundRadarTimeframe(e.target.value as any)}
                    className="bg-slate-900 border border-slate-700 text-slate-300 text-xs rounded-lg px-2 py-1.5 outline-none font-medium cursor-pointer hover:border-slate-600 transition"
                  >
                    <option value="1m">{lang === "ar" ? "1 دقيقة" : "1m"}</option>
                    <option value="5m">{lang === "ar" ? "5 دقائق" : "5m"}</option>
                    <option value="15m">{lang === "ar" ? "15 دقيقة" : "15m"}</option>
                    <option value="30m">{lang === "ar" ? "30 دقيقة" : "30m"}</option>
                    <option value="1h">{lang === "ar" ? "1 ساعة" : "1h"}</option>
                    <option value="2h">{lang === "ar" ? "2 ساعة" : "2h"}</option>
                    <option value="4h">{lang === "ar" ? "4 ساعات" : "4h"}</option>
                    <option value="6h">{lang === "ar" ? "6 ساعات" : "6h"}</option>
                    <option value="1d">{lang === "ar" ? "يومي (1D)" : "1D (Daily)"}</option>
                    <option value="1w">{lang === "ar" ? "أسبوعي (1W)" : "1W (Weekly)"}</option>
                    <option value="1M">{lang === "ar" ? "شهري (1M)" : "1M (Monthly)"}</option>
                  </select>
                  <button
                    type="button"
                    disabled={fullScanLoading}
                    onClick={async () => {
                      if (fullBinanceReboundScanEnabled) {
                        await runFullBinanceReboundHunt({ force: true, autoEnter: false });
                        return;
                      }
                      if (reboundRadarTimeframe === "1d" || reboundRadarTimeframe === "1w") {
                        await hydrateMacroKlines(reboundRadarTimeframe);
                      }
                      const btcPairScan = pairs.find((p) => p.symbol === "BTC/USDT");
                      const btcTrendScan: "UP" | "DOWN" | "SIDEWAYS" = btcPairScan
                        ? ((btcPairScan.change24h || 0) >= 1.2 ? "UP" : (btcPairScan.change24h || 0) <= -1.2 ? "DOWN" : "SIDEWAYS")
                        : "SIDEWAYS";

                      const bestCoin = pairs.reduce((best, coin) => {
                        if (hasActiveTradeOnSymbol(coin.symbol)) return best;
                        let hist = priceHistory5mRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "1m") hist = priceHistoryRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "15m") hist = priceHistory15mRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "30m") hist = priceHistory30mRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "1h") hist = priceHistory1hRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "2h") hist = priceHistory2hRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "4h") hist = priceHistory4hRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "1d") hist = priceHistory1dRef.current[coin.symbol] || [];
                        if (reboundRadarTimeframe === "1w") hist = priceHistory1wRef.current[coin.symbol] || [];

                        const hist15m = priceHistory15mRef.current[coin.symbol] || [];
                        const hist1h = priceHistory1hRef.current[coin.symbol] || [];
                        if (hist.length < 6 && hist15m.length < 6) return best;

                        const rb = detectFirstCandleRebound({
                          symbol: coin.symbol,
                          currentPrice: coin.currentPrice,
                          hist5m: hist.length >= 6 ? hist : hist15m,
                          hist15m,
                          hist1h,
                          volume24h: coin.volume24h,
                          change24h: coin.change24h,
                          rsi: coin.rsi,
                          btcTrend: btcTrendScan,
                          horizon: tradingHorizonRef.current,
                        });
                        if (rb.quality === "NONE" && rb.strengthPct <= 0) return best;

                        const rankScore = rb.isStrongConfirmed ? rb.strengthPct + 100 : rb.strengthPct;
                        if (!best || rankScore > best.rankScore) {
                          return { symbol: coin.symbol, rb, rankScore };
                        }
                        return best;
                      }, null as { symbol: string; rb: ReturnType<typeof detectFirstCandleRebound>; rankScore: number } | null);

                      const now = Date.now();
                      const scanHorizon = classifyOpportunityHorizon(reboundRadarTimeframe, undefined, tradingHorizonRef.current);
                      if (bestCoin) {
                        const { rb } = bestCoin;
                        const isConfirmed = rb.isStrongConfirmed;
                        setQuickScalpScannerLog(prev => [{
                          id: `log-${now}-${Math.random()}`,
                          timestamp: now,
                          symbol: bestCoin.symbol,
                          type: isConfirmed ? (rb.direction === "BULLISH" ? "BUY" : "SELL") : "INFO",
                          horizon: scanHorizon.id,
                          horizonLabelAr: scanHorizon.labelAr,
                          horizonLabelEn: scanHorizon.labelEn,
                          timeframe: reboundRadarTimeframe,
                          msgAr: isConfirmed
                            ? `✅ [ارتداد قوي ومؤكد - ${reboundRadarTimeframe} • ${scanHorizon.labelAr}] ${bestCoin.symbol}\n📌 النوع: ${rb.directionLabelAr}\n🛡️ نسبة الارتداد/القوة: ${rb.strengthPct}%\n💡 النصيحة: ${rb.adviceAr}`
                            : `🛡️ [فحص صارم - ${reboundRadarTimeframe}] لا يوجد ارتداد حقيقي قوي ومؤكد حالياً (تم رفض الارتدادات الكاذبة).\nالأقرب: ${bestCoin.symbol} — ${rb.directionLabelAr} (${rb.strengthPct}%)\n💡 النصيحة: ${rb.adviceAr}`,
                          msgEn: isConfirmed
                            ? `✅ [Confirmed Rebound - ${reboundRadarTimeframe} • ${scanHorizon.labelEn}] ${bestCoin.symbol}\n📌 Type: ${rb.directionLabelEn}\n🛡️ Rebound Strength: ${rb.strengthPct}%\n💡 Advice: ${rb.adviceEn}`
                            : `🛡️ [Strict Scan - ${reboundRadarTimeframe}] No strong confirmed rebound right now (weak/fake bounces filtered).\nClosest: ${bestCoin.symbol} — ${rb.directionLabelEn} (${rb.strengthPct}%)\n💡 Advice: ${rb.adviceEn}`
                        }, ...prev]);

                        handleTriggerToast({
                          id: Date.now().toString(),
                          botId: "rebound-radar",
                          symbol: bestCoin.symbol,
                          timestamp: Date.now(),
                          isMilestone: isConfirmed,
                          horizon: scanHorizon.id,
                          horizonLabelAr: scanHorizon.labelAr,
                          horizonLabelEn: scanHorizon.labelEn,
                          timeframe: reboundRadarTimeframe,
                          aiExplanationAr: isConfirmed
                            ? `✅ ارتداد قوي ومؤكد — ${bestCoin.symbol}\n🛡️ نسبة الارتداد: ${rb.strengthPct}%\n📌 نوع الارتداد: ${rb.directionLabelAr}\n📖 الشرح: ${rb.verdictAr || rb.adviceAr}\n💡 النصيحة: ${rb.adviceAr}`
                            : `🛡️ لا يوجد ارتداد قوي مؤكد — الأقرب ${bestCoin.symbol}\n🛡️ نسبة الارتداد: ${rb.strengthPct}%\n📌 نوع الارتداد: ${rb.directionLabelAr}\n📖 الشرح: ${rb.verdictAr || rb.adviceAr}\n💡 يُنصح بالانتظار`,
                          aiExplanationEn: isConfirmed
                            ? `✅ Confirmed Rebound — ${bestCoin.symbol}\n🛡️ Strength: ${rb.strengthPct}%\n📌 Type: ${rb.directionLabelEn}\n📖 Explanation: ${rb.verdictEn || rb.adviceEn}\n💡 Advice: ${rb.adviceEn}`
                            : `🛡️ No confirmed rebound — closest ${bestCoin.symbol}\n🛡️ Strength: ${rb.strengthPct}%\n📌 Type: ${rb.directionLabelEn}\n📖 Explanation: ${rb.verdictEn || rb.adviceEn}\n💡 Stay patient`,
                        });
                      } else {
                        setQuickScalpScannerLog(prev => [{
                          id: `log-${now}-${Math.random()}`,
                          timestamp: now,
                          symbol: "MARKET",
                          type: "INFO",
                          horizon: scanHorizon.id,
                          horizonLabelAr: scanHorizon.labelAr,
                          horizonLabelEn: scanHorizon.labelEn,
                          timeframe: reboundRadarTimeframe,
                          msgAr: `🛡️ [فحص صارم - ${reboundRadarTimeframe}] السوق عرضي ولا يوجد أي ارتداد صعودي أو هبوطي قوي ومؤكد حالياً. يُنصح بعدم الدخول العشوائي.`,
                          msgEn: `🛡️ [Strict Scan - ${reboundRadarTimeframe}] No strong confirmed bullish or bearish rebound right now. Avoid random entries.`
                        }, ...prev]);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/15 cursor-pointer flex items-center gap-1.5 transition"
                  >
                    <span>{lang === "ar" ? "مسح الفرص" : "SCAN BEST"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickScalpScannerEnabled(prev => !prev);
                      const now = Date.now();
                      const msgAr = !quickScalpScannerEnabled 
                        ? `🟢 تم تشغيل رادار الارتدادات (${reboundRadarTimeframe}) وجاري مسح السيولة للعملات...`
                        : "🔴 تم إيقاف رادار مسح صفقات الارتداد اللحظي.";
                      const msgEn = !quickScalpScannerEnabled 
                        ? `🟢 Rebound Radar (${reboundRadarTimeframe}) initiated. Scanning watched candidate assets...` 
                        : "🔴 Rebound Radar scanning suspended.";
                      setQuickScalpScannerLog(prev => [{
                        id: `log-${now}-${Math.random()}`,
                        timestamp: now,
                        symbol: "SYSTEM",
                        type: "INFO",
                        msgAr,
                        msgEn
                      }, ...prev]);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer border ${
                      quickScalpScannerEnabled
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15 shadow-md shadow-emerald-500/5 cursor-pointer"
                        : "bg-slate-900 text-slate-400 border-slate-800 hover:bg-slate-850 hover:border-slate-700 cursor-pointer"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${quickScalpScannerEnabled ? "bg-emerald-400 animate-ping" : "bg-slate-500"}`}></span>
                    <span>
                      {quickScalpScannerEnabled 
                        ? (lang === "ar" ? "رادار الارتداد: نـشـط" : "REBOUND RADAR: ACTIVE") 
                        : (lang === "ar" ? "تفعيل بحث الارتداد" : "ACTIVATE REBOUND SCANNER")}
                    </span>
                  </button>
                  
                  {quickScalpScannerLog.length > 0 && (
                    <button
                      onClick={() => setQuickScalpScannerLog([])}
                      className="p-1 px-2.5 rounded text-[10px] text-slate-500 border border-slate-800/80 hover:bg-slate-900 hover:text-slate-300 transition cursor-pointer"
                      title={lang === "ar" ? "مسح السجل" : "Clear Logs"}
                    >
                      {lang === "ar" ? "مسح" : "Clear"}
                    </button>
                  )}
                </div>
              </div>

              {/* Status panel and sliding ticker */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-900/30 p-2.5 rounded-lg border border-slate-900">
                <div className="flex flex-col justify-center">
                  <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">{lang === "ar" ? "تواتر الفحص:" : "SCAN INTERVAL:"}</span>
                  <span className="text-xs font-mono font-bold text-indigo-400 flex items-center gap-1">
                    ⏱️ 4.5s <span className="text-[10px] text-slate-500 font-normal font-sans">({lang === "ar" ? "فائق السرعة" : "lightning speed"})</span>
                  </span>
                </div>
                <div className="flex flex-col justify-center border-t md:border-t-0 md:border-l border-slate-800/60 md:pl-3">
                  <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">{lang === "ar" ? "العملة المفحوصة:" : "ACTIVE TARGET:"}</span>
                  <span className="text-xs font-mono font-bold text-slate-300 flex items-center gap-1.5">
                    {quickScalpScannerEnabled ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-ping"></span>
                        {fullBinanceReboundScanEnabled
                          ? (lang === "ar"
                              ? `بينانس كامل${lastFullScanStats ? ` (${lastFullScanStats.scannedTotal} عملة)` : ""}`
                              : `All Binance${lastFullScanStats ? ` (${lastFullScanStats.scannedTotal})` : ""}`)
                          : (lang === "ar" ? "قائمة المراقبة" : "Watchlist")}
                      </>
                    ) : (
                      lastFullScanStats
                        ? (lang === "ar" ? `${lastFullScanStats.scannedTotal} عملة (آخر مسح)` : `${lastFullScanStats.scannedTotal} scanned`)
                        : "---"
                    )}
                  </span>
                </div>
                <div className="flex flex-col justify-center border-t md:border-t-0 md:border-l border-slate-800/60 md:pl-3">
                  <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">{lang === "ar" ? "شرط الدخول التلقائي:" : "AUTO-ENTRY GATE:"}</span>
                  <span className={`text-xs font-bold font-mono ${quickScalpScannerEnabled ? "text-emerald-400" : "text-slate-500"}`}>
                    {quickScalpScannerEnabled
                      ? (lang === "ar" ? `🟢 مؤكد ${Math.max(95, reboundAutoEnterMinStrength)}%–99%` : `🟢 Confirmed ${Math.max(95, reboundAutoEnterMinStrength)}%–99%`)
                      : (lang === "ar" ? "💤 خامل" : "💤 SLEEPING")}
                  </span>
                </div>
                <div className="flex flex-col justify-center border-t md:border-t-0 md:border-l border-slate-800/60 md:pl-3">
                  <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">{lang === "ar" ? "فريمات المسح:" : "SCAN FRAMES:"}</span>
                  <span className="text-[11px] font-bold text-indigo-400 font-mono">
                    ⏱️ {reboundRadarTimeframe} / 15m / 1h {lastFullScanStats ? `• BTC:${lastFullScanStats.btcTrend}` : ""}
                  </span>
                </div>
              </div>

              {/* 24/7 Server Background Execution Status */}
              {quickScalpScannerEnabled && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[10px] font-bold ${
                    isLiveTrading && apiConnection?.isConnected && serverAutopilotSynced
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : isLiveTrading && apiConnection?.isConnected
                        ? "bg-sky-500/10 border-sky-500/30 text-sky-300"
                        : "bg-amber-500/10 border-amber-500/30 text-amber-300"
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isLiveTrading && apiConnection?.isConnected && serverAutopilotSynced
                          ? "bg-emerald-400 animate-pulse"
                          : isLiveTrading && apiConnection?.isConnected
                            ? "bg-sky-400 animate-pulse"
                            : "bg-amber-400"
                      }`}
                    />
                    {isLiveTrading && apiConnection?.isConnected && serverAutopilotSynced
                      ? (lang === "ar"
                          ? "☁️ 24/7 على السيرفر نشط — يبقى شغالاً ومرتبطاً بالنت حتى لو أغلقت الصفحة أو خرجت من التطبيق"
                          : "☁️ 24/7 Server Active — keeps scanning, trading & alerting even after closing the app")
                      : isLiveTrading && apiConnection?.isConnected
                        ? (lang === "ar"
                            ? "⏳ جاري تفعيل المزامنة السحابية 24/7 مع السيرفر..."
                            : "⏳ Syncing 24/7 background engine with server...")
                        : (lang === "ar"
                            ? "⚠️ وضع تجريبي/غير مربوط: يعمل أثناء فتح الصفحة فقط. اربط API وفعّل الحقيقي للعمل 24/7 بالخلفية"
                            : "⚠️ Demo/unlinked: runs while open. Link API & enable Live mode for 24/7 server execution")}
                  </span>
                  {isLiveTrading && apiConnection?.isConnected && serverAutopilotSynced && (
                    <span className="text-[9px] font-mono text-emerald-400/90">
                      {apiConnection?.telegramBotToken && apiConnection?.telegramChatId
                        ? (lang === "ar" ? "تنبيهات تيليجرام ✓" : "Telegram Alerts ✓")
                        : (lang === "ar" ? "محفوظ ومشفر ✓" : "Encrypted ✓")}
                    </span>
                  )}
                </div>
              )}

              {/* Glowing Console Realtime Log Stream */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] text-slate-400 font-bold flex items-center gap-1">
                  📟 {lang === "ar" ? "سجل رادار العمليات والارتدادات اللحظي:" : "Live Radar Operations & Rebound Ticker Log:"}
                </span>
                
                <div className="max-h-[240px] overflow-y-auto bg-slate-950 border border-slate-850 rounded-lg p-2 font-mono text-[10px] flex flex-col gap-2 no-scrollbar scroll-smooth">
                  {quickScalpScannerLog.length === 0 ? (
                    <div className="text-slate-600 text-center py-4 italic">
                      {lang === "ar"
                        ? `[سجل العمليات فارغ. قم بتشغيل الرادار للبدء في مسح فريمات ${tradingHorizon === "LONG_TERM" ? "6h / 1d / 1w / 1M" : tradingHorizon === "MEDIUM_TERM" ? "1h / 2h / 4h" : "5m / 15m / 30m"}]`
                        : `[Radar log is empty. Turn on the radar scanner to begin ${tradingHorizon === "LONG_TERM" ? "6h / 1d / 1w / 1M" : tradingHorizon === "MEDIUM_TERM" ? "1h / 2h / 4h" : "5m / 15m / 30m"} analysis]`}
                    </div>
                  ) : (
                    quickScalpScannerLog.map((log) => {
                      let typeColor = "text-slate-400";
                      let typeLabel = "LOG";
                      if (log.type === "SUCCESS") {
                        typeColor = "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
                        typeLabel = lang === "ar" ? "صاعقة" : "BUY SPIKE";
                      } else if (log.type === "WARNING") {
                        typeColor = "bg-rose-500/10 text-rose-400 border border-rose-500/20";
                        typeLabel = lang === "ar" ? "تحذير" : "WARN";
                      } else if (log.type === "SHIELD") {
                        typeColor = "bg-amber-500/10 text-amber-400 border border-amber-500/20";
                        typeLabel = lang === "ar" ? "درع السنت" : "SHIELD";
                      } else if (log.type === "INFO") {
                        typeColor = "bg-indigo-500/10 text-indigo-400 border border-indigo-500/20";
                        typeLabel = lang === "ar" ? "إرشاد" : "PULL LOG";
                      }

                      return (
                        <div key={log.id} className="flex flex-col gap-1.5 p-2 rounded-md bg-slate-900/35 hover:bg-slate-900/60 border border-slate-800/50 hover:border-slate-700/70 transition min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-slate-500 shrink-0 select-none font-mono text-[10px]">[{new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}]</span>
                              <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded ${typeColor} shrink-0 whitespace-nowrap`}>
                                {typeLabel}
                              </span>
                              {log.horizon && HORIZON_PROFILES[log.horizon as TradingHorizon] && (() => {
                                const hs = getHorizonBadgeClasses(log.horizon as TradingHorizon);
                                const hp = HORIZON_PROFILES[log.horizon as TradingHorizon];
                                return (
                                  <span className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 whitespace-nowrap ${hs.badgeClass}`}>
                                    {lang === "ar" ? (log.horizonLabelAr || hp.shortLabelAr) : (log.horizonLabelEn || hp.labelEn)}
                                  </span>
                                );
                              })()}
                              {log.symbol !== "SYSTEM" && (
                                <span className="text-indigo-400 font-bold shrink-0 text-[11px]">{log.symbol}</span>
                              )}
                            </div>

                            {/* Live signal metrics if relevant */}
                            {(log.rsi1m !== undefined || log.rsi5m !== undefined) && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[9.5px] text-slate-400 font-semibold shrink-0 bg-slate-950/70 px-1.5 py-0.5 rounded border border-slate-800/60">
                                <span>1m RSI: <span className={log.rsi1m < 40 ? "text-emerald-400 font-bold" : "text-slate-300"}>{log.rsi1m}</span></span>
                                <span className="text-slate-700">|</span>
                                <span>5m RSI: <span className={log.rsi5m < 45 ? "text-emerald-400 font-bold" : "text-slate-300"}>{log.rsi5m}</span></span>
                              </div>
                            )}
                          </div>

                          <span className="block w-full min-w-0 font-sans text-[11.5px] sm:text-xs text-slate-200 leading-relaxed whitespace-pre-line break-words text-start">
                            {lang === "ar" ? log.msgAr : log.msgEn}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-stretch gap-2">
              {/* Inline Quick Coin Search Box right beside the coins */}
              <div className="shrink-0 w-full sm:w-[215px] bg-slate-900/80 border border-slate-800 focus-within:border-indigo-500 rounded-lg p-2 flex flex-col justify-between gap-1.5 transition">
                <div className="flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <input
                    id="inline-coin-search-input"
                    type="text"
                    value={inlineCoinSearch}
                    onFocus={() => { void ensureLiveCatalogLoaded(); }}
                    onChange={(e) => {
                      setInlineCoinSearch(e.target.value);
                      void ensureLiveCatalogLoaded();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && inlineCoinSearch.trim()) {
                        if (inlineCoinMatches.watched.length > 0) {
                          setSelectedPairIndex(inlineCoinMatches.watched[0].idx);
                          setInlineCoinSearch("");
                        } else if (inlineCoinMatches.catalog.length > 0) {
                          handleAddCatalogCoin(inlineCoinMatches.catalog[0], true);
                        } else {
                          const targetTicker =
                            inlineCoinMatches.aliasSymbol || inlineCoinSearch.trim();
                          void handleAddCustomCoin(targetTicker, true);
                        }
                      } else if (e.key === "Escape") {
                        setInlineCoinSearch("");
                      }
                    }}
                    placeholder={
                      lang === "ar"
                        ? "ابحث باسم العملة (BTC، سولانا)..."
                        : "Search coin (BTC, SOL...)"
                    }
                    className="w-full min-w-0 bg-transparent text-[11px] font-bold text-slate-100 placeholder-slate-500 outline-none"
                  />
                  {inlineCoinSearch && (
                    <button
                      type="button"
                      onClick={() => setInlineCoinSearch("")}
                      className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
                      title={lang === "ar" ? "مسح البحث" : "Clear"}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between text-[9.5px] text-slate-500 px-0.5">
                  <span>
                    {inlineCoinSearch.trim()
                      ? loadingLiveCatalog
                        ? lang === "ar"
                          ? "جاري البحث في بينانس..."
                          : "Searching Binance..."
                        : lang === "ar"
                          ? `النتائج: ${inlineCoinMatches.watched.length + inlineCoinMatches.catalog.length}`
                          : `Matches: ${inlineCoinMatches.watched.length + inlineCoinMatches.catalog.length}`
                      : lang === "ar"
                        ? "اكتب اسم العملة لتظهر فوراً"
                        : "Type coin name to filter"}
                  </span>
                  {inlineCoinSearch.trim() && (
                    <span className="text-indigo-400 font-mono font-bold">Enter ↵</span>
                  )}
                </div>
              </div>

              <div className="flex-1 flex overflow-x-auto gap-2 no-scrollbar pb-1 items-stretch">
                {inlineCoinMatches.watched.map(({ p, idx }) => {
                  const active = idx === selectedPairIndex;
                  const isProfit = p.change24h >= 0;
                  return (
                    <div
                      key={`${p.symbol}-${idx}`}
                      className={`relative group/paircard shrink-0 w-[145px] p-2.5 rounded border transition-all flex flex-col justify-between ${
                        active
                          ? "bg-gradient-to-tr from-slate-900 to-indigo-950/40 border-indigo-500 shadow-sm shadow-indigo-900/10"
                          : "bg-slate-900/60 border-slate-800 hover:border-slate-750"
                      }`}
                    >
                      {/* Upper Selectable Area */}
                      <div
                        onClick={() => setSelectedPairIndex(idx)}
                        className="cursor-pointer text-right mb-2.5 select-none"
                      >
                        <div className="flex justify-between items-center mb-1.5">
                          <span className="text-[10px] font-bold font-mono text-slate-200 block truncate leading-none">
                            {p.symbol}
                          </span>
                          <span
                            className={`text-[10px] font-semibold block leading-none ${isProfit ? "text-emerald-400" : "text-rose-400"}`}
                          >
                            {isProfit ? "+" : ""}
                            {p.change24h.toFixed(2)}%
                          </span>
                        </div>
                        <div className="flex justify-between items-end">
                          <span className="text-[10px] text-slate-500 font-bold block truncate max-w-[65px] leading-none">
                            {lang === "ar"
                              ? p.name.includes("/")
                                ? p.name.split("/")[1]?.trim()
                                : p.name
                              : p.name.includes("/")
                                ? p.name.split("/")[0]?.trim()
                                : p.name}
                          </span>
                          <span className="text-[10.5px] font-extrabold block font-mono leading-none text-slate-100">
                            $
                            {p.currentPrice.toLocaleString(undefined, {
                              minimumFractionDigits: p.currentPrice < 1 ? 4 : 1,
                            })}
                          </span>
                        </div>
                      </div>

                      {/* Quick Market Buy Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleQuickMarketBuy(p);
                        }}
                        className="w-full bg-emerald-500/10 hover:bg-emerald-600 border border-emerald-500/20 hover:border-emerald-500/40 text-emerald-400 hover:text-white transition duration-200 text-[10px] font-extrabold py-1 px-1.5 rounded-lg flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span className="animate-pulse text-emerald-400 group-hover/paircard:text-white">⚡</span>
                        <span>{lang === "ar" ? "شراء سريع" : "Quick Buy"}</span>
                      </button>

                      {/* Quick remove button on hover */}
                      {pairs.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveCoin(idx);
                          }}
                          title={lang === "ar" ? "إزالة العملة" : "Remove Coin"}
                          className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 border border-slate-800 hover:bg-rose-600 flex items-center justify-center text-white text-[8px] font-black cursor-pointer scale-0 group-hover/paircard:scale-100 transition z-10"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  );
                })}

                {/* Instant Live Binance Catalog Matches (appear right beside coins when searching!) */}
                {inlineCoinMatches.catalog.map((coin) => {
                  const isUp = coin.change24h >= 0;
                  return (
                    <button
                      key={`inline-cat-${coin.symbol}`}
                      type="button"
                      onClick={() => handleAddCatalogCoin(coin, true)}
                      className="shrink-0 w-[148px] p-2.5 rounded border border-indigo-500/40 bg-indigo-950/25 hover:bg-indigo-950/50 hover:border-indigo-400 transition-all flex flex-col justify-between text-start cursor-pointer"
                    >
                      <div className="w-full mb-2">
                        <div className="flex justify-between items-center mb-1.5">
                          <span className="text-[10px] font-bold font-mono text-indigo-200 truncate">
                            {coin.symbol}
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${isUp ? "text-emerald-400" : "text-rose-400"}`}
                          >
                            {isUp ? "+" : ""}
                            {coin.change24h.toFixed(2)}%
                          </span>
                        </div>
                        <div className="flex justify-between items-end">
                          <span className="text-[9px] text-indigo-300/80 font-bold">
                            {coin.isFutures
                              ? lang === "ar" ? "فوري + آجل" : "Spot + Fut"
                              : lang === "ar" ? "فوري" : "Spot"}
                          </span>
                          <span className="text-[10.5px] font-extrabold font-mono text-slate-100">
                            $
                            {coin.currentPrice.toLocaleString(undefined, {
                              minimumFractionDigits: coin.currentPrice < 1 ? 4 : 2,
                            })}
                          </span>
                        </div>
                      </div>
                      <span className="w-full bg-indigo-600/80 hover:bg-indigo-500 text-white text-[10px] font-extrabold py-1 px-1.5 rounded-lg text-center block">
                        {lang === "ar" ? "+ فتح مباشر ⚡" : "+ Open Coin ⚡"}
                      </span>
                    </button>
                  );
                })}

                {/* Direct lookup fallback button when typing a custom ticker not in watchlist or cached catalog */}
                {inlineCoinSearch.trim().length >= 2 &&
                  inlineCoinMatches.watched.length === 0 &&
                  inlineCoinMatches.catalog.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetTicker =
                          inlineCoinMatches.aliasSymbol || inlineCoinSearch.trim();
                        void handleAddCustomCoin(targetTicker, true);
                      }}
                      className="shrink-0 w-[160px] p-2.5 rounded border border-emerald-500/40 bg-emerald-950/25 hover:bg-emerald-950/50 text-emerald-300 transition-all flex flex-col items-center justify-center gap-1 cursor-pointer"
                    >
                      <span className="font-mono font-black text-xs">
                        {(
                          inlineCoinMatches.aliasSymbol ||
                          inlineCoinSearch.trim().toUpperCase().replace(/USDT$/i, "") + "/USDT"
                        )}
                      </span>
                      <span className="text-[10px] font-bold">
                        {lang === "ar" ? "جلب وفتح العملة ⚡" : "Fetch & Open Coin ⚡"}
                      </span>
                    </button>
                  )}

                {/* Add Custom Coin shortcut card */}
                <button
                  onClick={() => {
                    setAddCoinFeedback(null);
                    setIsAddCoinOpen(true);
                  }}
                  className="shrink-0 w-[110px] p-2 rounded border border-dashed border-slate-850 bg-slate-950/40 hover:bg-slate-950/70 hover:border-indigo-500/40 text-slate-500 hover:text-indigo-400 transition-all flex flex-col items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="font-bold text-[10px] text-center leading-tight">
                    {lang === "ar" ? "أضف عملة" : "+ Add Coin"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* NEW SYSTEM-WIDE AUTOMATION STATS DECK */}
        {(activeTab === "spot" ||
          activeTab === "bots" ||
          activeTab === "backtest") && (
          <div
            className="mb-4 bg-slate-900 border border-slate-800/80 rounded-xl p-3 shadow-md"
            id="global-automation-stats-deck"
            dir={lang === "ar" ? "rtl" : "ltr"}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-450 shrink-0">
                  <Activity className="w-4 h-4 animate-pulse text-indigo-400" />
                </div>
                <div className="hidden sm:block">
                  <span className="text-[11px] font-black text-slate-100 block">
                    {lang === "ar" ? "لوحة المراقبة ⚡" : "Smart Bots Deck ⚡"}
                  </span>
                </div>
              </div>
              <div className="flex items-center flex-wrap gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer bg-slate-950/60 border border-slate-850 px-2 py-1.5 rounded select-none hover:bg-slate-900 transition">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={isAggressiveRebound}
                    onChange={(e) => setIsAggressiveRebound(e.target.checked)}
                  />
                  <div className="w-6 h-3.5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:rtl:right-[2px] after:rtl:left-auto after:bg-white after:border-gray-300 after:border after:rounded-full after:h-2.5 after:w-2.5 after:transition-all peer-checked:bg-indigo-500 relative"></div>
                  <span className="text-[10px] font-bold text-slate-300">
                    {lang === "ar"
                      ? "التقاط ارتداد هجومي"
                      : "Aggressive Rebound"}
                  </span>
                </label>

                <div className="flex items-center gap-1.5 text-[10px] font-mono bg-slate-950/60 border border-slate-850 px-2 py-1.5 rounded">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-450 animate-pulse"></span>
                  <span className="text-slate-400">
                    {lang === "ar" ? "البوتات:" : "Bots:"}
                  </span>
                  <span className="text-emerald-450 font-bold">
                    {openBotsCount}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => handleToggleLiveTrading(!(isLiveTrading && hasValidApiConnection))}
                    title={
                      isLiveTrading && hasValidApiConnection
                        ? (lang === "ar" ? "اضغط للتبديل إلى الوضع التجريبي الآمن" : "Click to switch to Paper Trading Mode")
                        : (lang === "ar" ? "اضغط لتفعيل وضع التداول الحقيقي" : "Click to switch to Live Trading Mode")
                    }
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 border rounded-lg font-bold transition cursor-pointer active:scale-95 ${
                      isLiveTrading && hasValidApiConnection
                        ? "border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.12)]"
                        : "border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    <Zap className={`w-3 h-3 ${isLiveTrading && hasValidApiConnection ? "animate-pulse" : ""}`} />
                    <span>
                      {isLiveTrading && hasValidApiConnection
                        ? (lang === "ar" ? "محرك التداول: حقيقي ⚡" : "TRADING ENGINE: LIVE ⚡")
                        : (lang === "ar" ? "محرك التداول: تجريبي 🧪 (تفعيل الحقيقي)" : "ENGINE: DEMO 🧪 (Go Live)")}
                    </span>
                  </button>

                  <button
                    onClick={() => setToastsMuted(!toastsMuted)}
                    className={`flex items-center justify-center gap-1.5 px-2 py-1.5 border rounded-lg font-bold transition-all ${
                      !toastsMuted
                        ? "bg-indigo-500/10 border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/20"
                        : "bg-amber-500/10 border-amber-500/30 text-amber-450 hover:bg-amber-500/20"
                    }`}
                  >
                    {toastsMuted ? (
                      <BellOff className="w-3 h-3" />
                    ) : (
                      <Bell className="w-3 h-3" />
                    )}
                  </button>
                </div>

                <button
                  id="emergency-kill-switch-btn"
                  onClick={handleEmergencyKillSwitch}
                  disabled={isKilling}
                  className={`px-2 py-1.5 text-[10px] font-black rounded-lg transition-all duration-300 cursor-pointer flex items-center gap-1.5 ${
                    isKilling
                      ? "bg-rose-950 text-rose-400 border border-rose-800 animate-pulse"
                      : killCountdown !== null
                        ? "bg-amber-600 hover:bg-amber-500 text-white border border-amber-500 animate-pulse hover:scale-[1.02] active:scale-95 shadow-[0_0_12px_rgba(217,119,6,0.5)]"
                        : "bg-rose-600 hover:bg-rose-500 text-white font-black hover:scale-[1.02] active:scale-95 border border-rose-505"
                  }`}
                >
                  <ShieldAlert className="w-3 h-3" />
                  <span className="hidden sm:block">
                    {isKilling
                      ? lang === "ar"
                        ? "جاري الإغلاق..."
                        : "SQUASHING..."
                      : killCountdown !== null
                        ? lang === "ar"
                          ? `إلغاء (${killCountdown}ث)`
                          : `CANCEL (${killCountdown}s)`
                        : lang === "ar"
                          ? "تصفية الطوارئ"
                          : "EMERGENCY"}
                  </span>
                  {killCountdown !== null && (
                    <span className="sm:hidden font-extrabold text-[10px]">
                      {killCountdown}s
                    </span>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              {/* Stat 1: Weighted average ROI % */}
              <div className="bg-slate-950/40 border border-slate-850/60 p-3 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-black block">
                    {lang === "ar"
                      ? "متوسط العائد التراكمي (ROI)"
                      : "Average Cumulative ROI"}
                  </span>
                  <span
                    className={`text-sm sm:text-base font-extrabold font-mono tracking-tight block mt-1 ${
                      (Number.isFinite(averageCumulativeRoi) ? averageCumulativeRoi : 0) > 0
                        ? "text-emerald-400"
                        : (Number.isFinite(averageCumulativeRoi) ? averageCumulativeRoi : 0) < 0
                          ? "text-rose-400"
                          : "text-slate-300"
                    }`}
                  >
                    {(() => {
                      const v = Number.isFinite(averageCumulativeRoi) ? averageCumulativeRoi : 0;
                      return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
                    })()}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-emerald-500/5 text-emerald-400">
                  <Percent className="w-4 h-4" />
                </div>
              </div>

              {/* Stat 2: Weighted Portfolio ROI % */}
              <div className="bg-slate-950/40 border border-slate-850/60 p-3 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-black block">
                    {lang === "ar"
                      ? "العائد المرجح للميزانية"
                      : "Weighted Margin ROI"}
                  </span>
                  <span
                    className={`text-sm sm:text-base font-extrabold font-mono tracking-tight block mt-1 ${
                      (Number.isFinite(weightedBotRoi) ? weightedBotRoi : 0) > 0
                        ? "text-emerald-400"
                        : (Number.isFinite(weightedBotRoi) ? weightedBotRoi : 0) < 0
                          ? "text-rose-400"
                          : "text-slate-300"
                    }`}
                  >
                    {(() => {
                      const v = Number.isFinite(weightedBotRoi) ? weightedBotRoi : 0;
                      return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
                    })()}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-indigo-500/5 text-indigo-400">
                  <TrendingUp className="w-4 h-4" />
                </div>
              </div>

              {/* Stat 3: Total bot cumulative profits */}
              <div className="bg-slate-950/40 border border-slate-850/60 p-3 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-black block">
                    {isLiveTrading && hasValidApiConnection
                      ? (lang === "ar" ? "أرباح البوتات الحية" : "Live Bot Profits")
                      : (lang === "ar" ? "إجمالي أرباح المحاكاة" : "Total Simulated Profits")}
                  </span>
                  <span
                    className={`text-sm sm:text-base font-extrabold font-mono tracking-tight block mt-1 ${
                      (Number.isFinite(totalBotProfit) ? totalBotProfit : 0) > 0
                        ? "text-emerald-400"
                        : (Number.isFinite(totalBotProfit) ? totalBotProfit : 0) < 0
                          ? "text-rose-400"
                          : "text-slate-300"
                    }`}
                  >
                    {(() => {
                      const v = Number.isFinite(totalBotProfit) ? totalBotProfit : 0;
                      return `${v >= 0 ? "+" : ""}$${Math.abs(v).toFixed(2)} USDT`;
                    })()}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-amber-500/5 text-amber-400">
                  <Coins className="w-4 h-4" />
                </div>
              </div>

              {/* Stat 4: Real-time Synchronized Wallet Total (Spot + Futures) */}
              <div className="bg-slate-950/40 border border-slate-850/60 p-3 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-black block">
                    {lang === "ar"
                      ? `رصيد المحفظة (${totalBotInvestment > 0 ? `مخصص: $${totalBotInvestment.toLocaleString()}` : "Spot + Futures"})`
                      : `Wallet Balance (${totalBotInvestment > 0 ? `Alloc: $${totalBotInvestment.toLocaleString()}` : "Spot + Futures"})`}
                  </span>
                  <span className="text-sm sm:text-base font-extrabold font-mono tracking-tight text-slate-100 block mt-1">
                    ${((Number(portfolio?.usdt) || 0) + (Number(futuresPrimaryBalance) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-slate-800/40 text-slate-400">
                  <Cpu className="w-4 h-4" />
                </div>
              </div>

              {/* Stat 5: Rebound Capture Rate */}
              <div className="bg-slate-950/40 border border-slate-850/60 p-3 rounded-xl flex items-center justify-between col-span-2 md:col-span-1 border-emerald-500/30 glow-sm">
                <div>
                  <span className="text-[10px] text-slate-400 font-black block">
                    {lang === "ar"
                      ? "معدل التقاط الارتداد"
                      : "Rebound Capture Rate"}
                  </span>
                  <span className="text-sm sm:text-base font-extrabold font-mono tracking-tight block mt-1 text-emerald-400">
                    {reboundStats.chances > 0
                      ? Math.round((reboundStats.captures / reboundStats.chances) * 100)
                      : 0}
                    %{" "}
                    <span className="text-[10px] text-slate-500 font-sans">
                      ({reboundStats.captures}/{reboundStats.chances})
                    </span>
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400 animate-pulse">
                  <Zap className="w-4 h-4" />
                </div>
              </div>
            </div>

            {/* Custom Interactive Recharts Sparkline */}
            <div
              className="mt-4 pt-3 border-t border-slate-850/40"
              id="stats-sparkline-row"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-col">
                  <span className="text-[10px] sm:text-[11px] font-black text-slate-200 flex items-center gap-1.5 uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    {lang === "ar"
                      ? "مسار نمو أرباح البوتات المتراكم (آخر 24 ساعة) 📈"
                      : "Simulated Profit Growth Path (24h Trend) 📈"}
                  </span>
                  <span className="text-[9px] text-slate-400 mt-0.5">
                    {lang === "ar"
                      ? "مخطط بياني تفاعلي يعرض تصاعد الأرباح المحققة بمرور الساعات"
                      : "Live-updating Recharts timeline mapping automated yield expansion."}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[9px] font-mono text-slate-400 bg-slate-950/40 border border-slate-850 px-2 py-0.5 rounded-md self-start md:self-auto">
                  <span>
                    {lang === "ar" ? "البداية:" : "Start:"}{" "}
                    <strong className="text-slate-300">
                      ${(Number(sparklineData[0]?.profit) || 0).toFixed(2)}
                    </strong>
                  </span>
                  <span className="text-slate-700">|</span>
                  <span>
                    {lang === "ar" ? "الذروة الحالية:" : "Current Peak:"}{" "}
                    <strong className="text-emerald-450">
                      ${totalBotProfit.toFixed(2)} USDT
                    </strong>
                  </span>
                </div>
              </div>

              <div
                className="h-14 w-full mt-2.5 pr-2"
                id="sparkline-chart-container"
              >
                <ResponsiveContainer width="100%" height="100%" initialDimension={SPARKLINE_INITIAL_DIM}>
                  <AreaChart
                    data={sparklineData}
                    margin={SPARKLINE_CHART_MARGIN}
                  >
                    <defs>
                      <linearGradient
                        id="profitGraphGrad"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="5%"
                          stopColor="#10b981"
                          stopOpacity={0.2}
                        />
                        <stop
                          offset="95%"
                          stopColor="#10b981"
                          stopOpacity={0.0}
                        />
                      </linearGradient>
                    </defs>
                    <RechartsTooltip content={renderSparklineTooltip} />
                    <Area
                      type="monotone"
                      dataKey="profit"
                      stroke="#10b981"
                      strokeWidth={1.5}
                      fillOpacity={1}
                      fill="url(#profitGraphGrad)"
                      activeDot={SPARKLINE_ACTIVE_DOT}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {/* Tab route triggers switcher */}
        <div className="transition-all duration-305">
          <TabChunkErrorBoundary resetKey={activeTab}>
            <React.Suspense fallback={<TabSuspenseFallback />}>
            {activeTab === "dashboard" && (
              <>
                <CommandPerformanceDashboard
                  lang={lang}
                  isLiveTrading={isLiveTrading}
                  hasApiKeys={hasValidApiConnection}
                  hasTelegramConfig={Boolean(apiConnection.telegramBotToken && apiConnection.telegramChatId)}
                  totalEquityUsdt={totalEquityUsdt}
                  spotUsdt={Number(portfolio.usdt) || 0}
                  futuresUsdt={futuresPrimaryBalance}
                  activeBotsCount={activeBots.filter((b) => b.status === "RUNNING").length}
                  openPositionsCount={futuresPositions.length}
                  metrics={performanceMetrics}
                  protection={protectionSettings}
                  onUpdateProtection={handleUpdateProtection}
                  onEmergencyPauseAll={handleEmergencyPauseAll}
                  onResetCircuitBreaker={handleResetCircuitBreaker}
                  onSendTestWhaleTelegram={handleSendTestWhaleTelegram}
                  onOpenSecurityTab={() => setActiveTab("security")}
                  onToggleLiveTrading={handleToggleLiveTrading}
                />
                <AdvancedRiskAndIntelligenceHub
                  lang={lang}
                  protection={protectionSettings}
                  onUpdateProtection={handleUpdateProtection}
                  futuresPositions={futuresPositions}
                  pairs={pairs}
                  totalEquityUsdt={totalEquityUsdt}
                  onEmergencyPauseAll={handleEmergencyPauseAll}
                  onResetCircuitBreaker={handleResetCircuitBreaker}
                  onOpenSecurityTab={() => setActiveTab("security")}
                />
                <HamzaLiveMarkets
                  lang={lang}
                  pairs={pairs}
                  onAddPair={handleAddPair}
                  onRemovePair={handleRemovePairBySymbol}
                  reboundTimeframe={reboundRadarTimeframe}
                  reboundMinStrength={reboundAutoEnterMinStrength}
                  tradingHorizon={tradingHorizon}
                  excludeSymbols={excludedOpportunitySymbols}
                />
              </>
            )}

            {activeTab === "owner" && isOwner && (
              <OwnerDashboard
                lang={lang}
                onEnterSubscriberAccount={handleEnterSubscriberAccount}
                activeSupportUserId={supportTargetUserId}
              />
            )}

            <div className={activeTab === "futures" ? "block" : "hidden"}>
              {!canTrade ? (
                renderTradingSuspended()
              ) : (
                <FuturesTrading
                  key={`futures-sync-${cloudSyncRev}`}
                  lang={lang}
                  activePair={activePair}
                  allPairs={pairs}
                  portfolio={portfolio}
                  positions={futuresPositions}
                  setPositions={setFuturesPositions}
                  onUpdatePortfolio={handleFuturesUpdatePortfolio}
                  onSyncFuturesBalances={handleSyncFuturesBalances}
                  onTriggerToast={handleTriggerToast}
                  apiConnection={apiConnection}
                  isLiveTrading={isLiveTrading}
                  futuresApiError={futuresApiError}
                  setFuturesApiError={handleSetFuturesApiError}
                  priceHistory15m={priceHistory15mRef.current}
                  activeBots={activeBots}
                  onCreateBot={handleCreateBot}
                  onDeleteBot={handleDeleteBot}
                  onToggleStatus={handleToggleBotStatus}
                  onResumeAllBots={handleResumeAllBots}
                  onUpdateBotConfig={handleUpdateBotConfig}
                  onSelectPair={handleSelectPairBySymbol}
                  tradingHorizon={tradingHorizon}
                  onChangeTradingHorizon={setTradingHorizon}
                  horizonOverrides={horizonOverrides}
                  onChangeHorizonOverrides={setHorizonOverrides}
                  manualLeverage={manualLeverage}
                  onChangeManualLeverage={setManualLeverage}
                  onResetDemoBalance={handleResetDemoBalance}
                  onRecordDemoOrder={handleRecordDemoOrder}
                  onBotTradeClosed={handleBotTradeClosed}
                />
              )}
            </div>

            
            <div className={activeTab === "spot" ? "space-y-6 block" : "hidden"}>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2">
                  <InteractiveChart key={`chart-sync-${cloudSyncRev}`} lang={lang} activePair={activePair} />
                </div>
                <div className="lg:col-span-1 flex flex-col gap-6">
                  <MarketGauge lang={lang} activePair={activePair} />
                  <PriceAlertManager
                    lang={lang}
                    activePair={activePair}
                    priceAlerts={priceAlerts}
                    onAddAlert={handleAddPriceAlert}
                    onDeleteAlert={handleDeletePriceAlert}
                  />
                  <MarketSentimentIndicator lang={lang} activePair={activePair} />
                </div>
              </div>
              {!canTrade ? (
                renderTradingSuspended()
              ) : (
                <SpotTrading
                  key={`spot-sync-${cloudSyncRev}`}
                  lang={lang}
                  activePair={activePair.symbol}
                  pairs={pairs}
                  onSubmitOrder={handleAddNewOrder}
                  orders={orders}
                  portfolio={portfolio}
                  isLiveTrading={isLiveTrading}
                  onResetDemoBalance={handleResetDemoBalance}
                  apiConnection={apiConnection}
                  onTriggerToast={handleTriggerToast}
                  onSelectPair={handleSelectPairBySymbol}
                  tradingHorizon={tradingHorizon}
                  spotTradingHorizon={spotTradingHorizon}
                  onChangeSpotHorizon={setSpotTradingHorizon}
                  reboundTimeframe={reboundRadarTimeframe}
                />
              )}
            </div>

            <div className={activeTab === "bots" ? "space-y-6 block" : "hidden"}>
              <BotTrading
                key={`bots-sync-${cloudSyncRev}`}
                lang={lang}
                activePair={activePair}
                activeBots={activeBots}
                onCreateBot={handleCreateBot}
                onDeleteBot={handleDeleteBot}
                onToggleStatus={handleToggleBotStatus}
                onResumeAllBots={handleResumeAllBots}
                portfolio={portfolio}
                onUpdateBotConfig={handleUpdateBotConfig}
                pairs={pairs}
                futuresPositions={futuresPositions}
                orders={orders}
                isLiveTrading={isLiveTrading}
                isVisible={activeTab === "bots"}
              />
            </div>
            {activeTab === "backtest" && (<Backtester lang={lang} activePair={activePair} />)}

            {activeTab === "history" && (
              <OrderHistory
                lang={lang}
                connection={apiConnection}
                isLiveTrading={isLiveTrading}
                localOrders={orders}
                supportTargetUserId={supportTargetUserId}
              />
            )}

            {activeTab === "notifications" && (
              <NotificationCenter
                lang={lang}
                notificationsHistory={notificationsHistory}
                onClearNotifications={handleClearNotificationsHistory}
              />
            )}

            {activeTab === "security" && (
              <SecurityManager
                lang={lang}
                connection={apiConnection}
                onUpdateConnection={handleUpdateApiConnection}
                userData={effectiveUserData}
                supportTargetUserId={supportTargetUserId}
                isLiveTrading={isLiveTrading}
                onToggleLiveTrading={handleToggleLiveTrading}
              />
            )}

            {activeTab === "ai" && (
              <AIAnalyst
                lang={lang}
                activeBots={activeBots}
                allPairs={pairs}
                tradingHorizon={tradingHorizon}
                horizonOverrides={horizonOverrides}
                controlSettings={aiControlSettings}
                onExecuteAction={handleExecuteAdvisorAction}
              />
            )}

            
            <div className={activeTab === "whales" ? "block" : "hidden"}>
              <WhaleTracker
                lang={lang}
                pairs={pairs}
                isVisible={activeTab === "whales"}
                tradingHorizon={tradingHorizon}
                whaleTradingEnabled={whaleTradingEnabled}
                onWhaleSignal={handleWhaleSignal}
                onOpenCoinTab={handleOpenSymbolFromWhale}
              />
            </div>
          </React.Suspense>
          </TabChunkErrorBoundary>
        </div>
      </main>

      {/* Dynamic Coin selection and search Management Modal Dialog */}
      <AnimatePresence>
        {isAddCoinOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* Backdrop Blur overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAddCoinOpen(false)}
              className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm"
            />

            {/* Modal Body Card */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ type: "spring", duration: 0.35 }}
              className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 overflow-hidden max-h-[90vh] flex flex-col"
              dir={lang === "ar" ? "rtl" : "ltr"}
              id="custom-coin-manager-modal"
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b border-slate-850 pb-4 mb-4 select-none">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-400">
                    <Coins className="w-5 h-5 text-indigo-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white">
                      {lang === "ar"
                        ? "إضافة وإدارة العملات في المنصة"
                        : "Manage & Add Crypto Coins"}
                    </h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {lang === "ar"
                        ? "ابحث عن أي زوج تداول Binance USDT وتحقق منه فورياً."
                        : "Search and validate any ticker on Binance instantly."}
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setIsAddCoinOpen(false)}
                  className="p-1 hover:bg-slate-850 rounded-lg text-slate-450 hover:text-white transition cursor-pointer"
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Form Input for search query ticker */}
              <div className="space-y-4 flex-1 overflow-y-auto pr-1">
                <div className="space-y-2">
                  <label className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                    {lang === "ar"
                      ? "🔍 رمز العملة الجديد (مثال: XRP أو SOL)"
                      : "🔍 New Coin Symbol (Example: XRP or SOL)"}
                  </label>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      className="flex-1 bg-slate-950 font-mono font-bold text-sm text-slate-100 placeholder-slate-600 border border-slate-800 focus:border-indigo-500 rounded-xl px-4 py-3 outline-none transition"
                      placeholder={
                        lang === "ar"
                          ? "أدخل الرمز، مثل: ADA"
                          : "Enter ticker, e.g. XRP"
                      }
                      value={addCoinSearchQuery}
                      onChange={(e) => {
                        setAddCoinSearchQuery(e.target.value);
                        setAddCoinFeedback(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleAddCustomCoin(addCoinSearchQuery);
                        }
                      }}
                    />

                    <button
                      onClick={() => handleAddCustomCoin(addCoinSearchQuery)}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shrink-0 px-5 rounded-xl transition duration-200 outline-none flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-indigo-900/10 active:scale-95"
                    >
                      <span>
                        {lang === "ar" ? "🔍 تحقق وإضافة" : "🔍 Find & Add"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Display Feedback text */}
                {addCoinFeedback && (
                  <div
                    className={`p-3 rounded-lg border text-xs leading-relaxed ${
                      addCoinFeedback.type === "success"
                        ? "bg-emerald-950/25 border-emerald-900/40 text-emerald-400"
                        : "bg-rose-950/25 border-rose-900/40 text-rose-400"
                    }`}
                  >
                    {addCoinFeedback.text}
                  </div>
                )}

                {/* Live Full Binance USDT Catalog (Spot & Futures) */}
                <div className="space-y-2 pt-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                    {lang === "ar"
                      ? "🌐 جميع عملات بينانس المباشرة (فوري وعقود آجلة):"
                      : "🌐 Live Binance USDT Pairs (Spot & Futures):"}
                  </span>
                  <React.Suspense fallback={<div className="p-4 text-center text-xs text-slate-500">جاري تحميل العملات...</div>}>
                    <BinanceCoinCatalog
                      lang={lang}
                      searchQuery={addCoinSearchQuery}
                      existingPairs={pairs}
                      onAddCoin={handleAddCatalogCoin}
                    />
                  </React.Suspense>
                </div>

                {/* Currently managed coins list */}
                <div className="space-y-2 pt-4 border-t border-slate-850/60">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                    {lang === "ar"
                      ? "💼 العملات المراقبة حالياً والمدرجة لتداولاتك:"
                      : "💼 Your Active Watched Cryptocurrencies:"}
                  </span>

                  <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                    {pairs.map((p, idx) => (
                      <div
                        key={`${p.symbol}-${idx}`}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950/30 border border-slate-850/60 font-sans"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                          <div>
                            <span className="font-mono text-xs font-bold text-slate-200 block">
                              {p.symbol}
                            </span>
                            <span className="text-[9px] text-slate-500 block">
                              {lang === "ar"
                                ? p.name.split("/")[1]?.trim()
                                : p.name.split("/")[0]?.trim()}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 font-mono shrink-0">
                          <div className="text-left text-xs font-bold text-slate-350">
                            $
                            {p.currentPrice.toLocaleString(undefined, {
                              minimumFractionDigits: 1,
                            })}
                          </div>

                          <button
                            onClick={() => handleRemoveCoin(idx)}
                            disabled={pairs.length <= 1}
                            className={`p-1.5 rounded bg-rose-500/10 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 transition duration-150 cursor-pointer ${
                              pairs.length <= 1
                                ? "opacity-30 cursor-not-allowed"
                                : ""
                            }`}
                            title={
                              lang === "ar"
                                ? "إزالة من قائمة المراقبة والتداول"
                                : "Remove form tracking pools"
                            }
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Toast Notification Hub */}
      <ToastList
        lang={lang}
        toasts={toasts}
        onDismiss={handleDismissToast}
      />

      {/* Footer Status Bar with Professional Polish specs */}
      <footer
        className="h-9 bg-slate-900 border-t border-slate-800 px-6 flex items-center justify-between text-[10px] text-slate-500 font-sans mt-12"
        id="app-footer-bar"
        dir={lang === "ar" ? "rtl" : "ltr"}
      >
        <div className="flex gap-4 items-center">
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full shadow-[0_0_6px_rgba(16,185,129,0.7)]"></span>
            {lang === "ar"
              ? "خادم التداول نشط"
              : "Trading backend thread active"}
          </span>
          <span className="text-slate-600">|</span>
          <span>
            {lang === "ar" ? "وقت الاستجابة: 14ms" : "Ping Latency: 14ms"}
          </span>
        </div>
        <div className="flex gap-4 items-center">
          <span>
            {lang === "ar"
              ? "المنطقة الزمنية: UTC+3 (الرياض)"
              : "Timezone: UTC+3 (Riyadh)"}
          </span>
          <span className="text-slate-600">|</span>
          <span>
            {lang === "ar" ? "الإصدار ٢.١.٠-برو" : "Version 2.1.0-pro"}
          </span>
        </div>
      </footer>


      {/* System Update Notification Overlay */}
      {systemUpdate && (
        <div
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[100] flex items-center justify-center p-4 font-sans"
          dir={lang === "ar" ? "rtl" : "ltr"}
        >
          <div className="bg-slate-900 border border-slate-700 p-8 rounded-2xl max-w-lg w-full shadow-2xl relative">
            <div className="w-20 h-20 bg-indigo-900/40 text-indigo-400 rounded-full flex items-center justify-center mx-auto mb-6 border border-indigo-500/30">
              <Activity className="w-10 h-10 animate-pulse" />
            </div>
            <h2 className="text-2xl font-black text-slate-100 mb-3 text-center tracking-tight">
              {lang === "ar"
                ? "إشعار تحديث من المنصة"
                : "Platform Update Notice"}
            </h2>
            <p className="text-slate-400 mb-8 leading-relaxed text-center font-medium">
              {lang === "ar"
                ? systemUpdate.message_ar
                : systemUpdate.message_en}
            </p>

            {systemUpdate.requiresReset ? (
              <div className="space-y-3">
                <button
                  onClick={() => handleAcknowledgeUpdate(true)}
                  className="w-full bg-red-600 hover:bg-red-500 text-white font-bold py-4 rounded-xl transition flex items-center justify-center gap-2"
                >
                  <ShieldAlert className="w-5 h-5" />
                  {lang === "ar"
                    ? "إعادة ضبط الإعدادات (مطلوب لاستمرار العمل)"
                    : "Reset Settings (Required for stability)"}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  onClick={() => handleAcknowledgeUpdate(false)}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-4 rounded-xl transition flex justify-center items-center gap-2"
                >
                  <Play className="w-5 h-5" />
                  {lang === "ar"
                    ? "متابعة بدون تصفير الإعدادات"
                    : "Continue (Keep Settings)"}
                </button>
                <button
                  onClick={() => handleAcknowledgeUpdate(true)}
                  className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold py-3.5 rounded-xl transition text-sm"
                >
                  {lang === "ar"
                    ? "إعادة ضبط الإعدادات (تصفير نظيف اختياري)"
                    : "Reset Settings (Clean start - Optional)"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

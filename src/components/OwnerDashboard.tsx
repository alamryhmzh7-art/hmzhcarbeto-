import React, { useState, useEffect, useRef } from "react";
import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
  isFirestorePermissionError,
  isPrimaryOwnerEmail,
  isPrimaryOwnerUser,
} from "../lib/firebase";
import {
  doc,
  onSnapshot,
  collection,
  query,
  orderBy,
  limit,
  addDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
} from "firebase/firestore";
import {
  Wallet,
  Download,
  Activity,
  ExternalLink,
  MessageSquare,
  Send,
  Reply,
  AlertCircle,
  Shield,
  ShieldOff,
  Ban,
  Wrench,
  LogIn,
  RefreshCw,
  Trash2,
  X,
  CheckCircle2,
  Search,
  Pause,
  Play,
} from "lucide-react";

interface OwnerDashboardProps {
  lang: "ar" | "en";
  onEnterSubscriberAccount?: (subscriber: any) => Promise<void> | void;
  activeSupportUserId?: string | null;
}

export default function OwnerDashboard({
  lang,
  onEnterSubscriberAccount,
  activeSupportUserId,
}: OwnerDashboardProps) {
  const [platformBalance, setPlatformBalance] = useState<number>(0);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState<string>("");
  const [enteringSubscriberId, setEnteringSubscriberId] = useState<string | null>(null);
  const [editingSubscriber, setEditingSubscriber] = useState<any | null>(null);
  const [editDisplayName, setEditDisplayName] = useState<string>("");
  const [editCanAccess, setEditCanAccess] = useState<boolean>(true);
  const [editCanTrade, setEditCanTrade] = useState<boolean>(true);
  const [editWalletUsdt, setEditWalletUsdt] = useState<number>(0);
  const [editLeverage, setEditLeverage] = useState<number>(1);
  const [editQuickBuyUsdt, setEditQuickBuyUsdt] = useState<number>(15);
  const [editTimeframe, setEditTimeframe] = useState<string>("5m");
  const [editAggressiveRebound, setEditAggressiveRebound] = useState<boolean>(false);
  const [editScalpProtector, setEditScalpProtector] = useState<boolean>(true);
  const [editScalpScanner, setEditScalpScanner] = useState<boolean>(false);
  const [editWhaleTrading, setEditWhaleTrading] = useState<boolean>(true);
  const [editTelegramToken, setEditTelegramToken] = useState<string>("");
  const [editTelegramChatId, setEditTelegramChatId] = useState<string>("");
  const [editBots, setEditBots] = useState<any[]>([]);
  const [editPairs, setEditPairs] = useState<any[]>([]);
  const [savingSubscriber, setSavingSubscriber] = useState<boolean>(false);
  const [repairFeedback, setRepairFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [tickets, setTickets] = useState<
    {
      id: string;
      userId: string;
      lastMessageAt: any;
      needsOwnerAttention: boolean;
    }[]
  >([]);
  const [unresolvedQueries, setUnresolvedQueries] = useState<any[]>([]);
  const [activeTicket, setActiveTicket] = useState<string | null>(null);
  const [ticketMessages, setTicketMessages] = useState<any[]>([]);
  const [replyMsg, setReplyMsg] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const cleanedLegacyRolesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!auth.currentUser) return;
    const unsub = onSnapshot(
      doc(db, "platform", "wallet"),
      (docRef) => {
        if (docRef.exists()) {
          setPlatformBalance(docRef.data().balanceUsdt || 0);
        }
      },
      (error) => {
        if (isFirestorePermissionError(error)) {
          handleFirestoreError(error, OperationType.GET, "platform/wallet");
        }
        console.warn("OwnerDashboard snapshot notice:", error);
      },
    );

    const tktsQ = query(
      collection(db, "support_tickets"),
      orderBy("lastMessageAt", "desc"),
      limit(50),
    );
    const unsubTkts = onSnapshot(
      tktsQ,
      (snap) => {
        const fetched = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as any,
        );
        setTickets(fetched);
      },
      (err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, "support_tickets");
        }
        console.warn("tktsQ notice:", err);
      },
    );

    const unresQ = query(
      collection(db, "unresolved_queries"),
      orderBy("createdAt", "desc"),
      limit(50),
    );
    const unsubUnres = onSnapshot(
      unresQ,
      (snap) => {
        const fetched = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setUnresolvedQueries(fetched);
      },
      (err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, "unresolved_queries");
        }
        console.warn("unresQ notice:", err);
      },
    );

    const usersQ = query(
      collection(db, "users"),
      limit(100),
    );
    const unsubUsers = onSnapshot(
      usersQ,
      (snap) => {
        let fetched = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        fetched.sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));
        setUsersList(fetched);
      },
      (err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, "users");
        }
        console.warn("usersQ notice:", err);
      },
    );

    return () => {
      unsub();
      unsubTkts();
      unsubUnres();
      unsubUsers();
    };
  }, []);

  useEffect(() => {
    if (!isPrimaryOwnerUser(auth.currentUser) || usersList.length === 0) return;

    usersList.forEach((usr) => {
      if (
        usr?.id &&
        !isPrimaryOwnerEmail(usr.email) &&
        usr.role === "OWNER" &&
        !cleanedLegacyRolesRef.current.has(usr.id)
      ) {
        cleanedLegacyRolesRef.current.add(usr.id);
        updateDoc(doc(db, "users", usr.id), {
          role: "USER",
          updatedAt: Date.now(),
        }).catch((err) => {
          cleanedLegacyRolesRef.current.delete(usr.id);
          if (isFirestorePermissionError(err)) {
            handleFirestoreError(err, OperationType.UPDATE, `users/${usr.id}`);
          }
          console.warn("Failed to normalize legacy user role:", err);
        });
      }
    });
  }, [usersList]);

  useEffect(() => {
    if (!activeTicket || !auth.currentUser) return;
    const msgsQ = query(
      collection(db, "support_tickets", activeTicket, "messages"),
      orderBy("createdAt", "asc"),
      limit(100),
    );
    const unsubMsgs = onSnapshot(
      msgsQ,
      (snap) => {
        const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setTicketMessages(msgs);
        setTimeout(
          () => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }),
          100,
        );
      },
      (err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, `support_tickets/${activeTicket}/messages`);
        }
        console.warn("msgsQ notice:", err);
      },
    );
    return () => unsubMsgs();
  }, [activeTicket]);

  const withdraw = () => {
    alert(
      lang === "ar"
        ? "تم تقديم طلب السحب إلى بينانس بنجاح! سيتم التنفيذ قريباً."
        : "Withdrawal request to Binance submitted successfully! It will be processed soon.",
    );
  };

  const toggleUserAccess = async (userId: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, "users", userId), {
        "permissions.canAccess": !currentStatus,
        updatedAt: Date.now(),
      });
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
      }
      console.error("Failed to toggle user access:", err);
    }
  };

  const toggleUserTrading = async (userId: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, "users", userId), {
        "permissions.canTrade": !currentStatus,
        updatedAt: Date.now(),
      });
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
      }
      console.error("Failed to toggle user trading:", err);
    }
  };

  const openSubscriberEditor = (usr: any) => {
    const cfg = usr?.config && typeof usr.config === "object" ? usr.config : {};
    setEditingSubscriber(usr);
    setEditDisplayName(usr?.displayName || "");
    setEditCanAccess(usr?.permissions?.canAccess !== false);
    setEditCanTrade(usr?.permissions?.canTrade !== false);
    setEditWalletUsdt(typeof usr?.walletUsdt === "number" ? usr.walletUsdt : 0);
    setEditLeverage(typeof cfg.manualLeverage === "number" ? cfg.manualLeverage : 1);
    setEditQuickBuyUsdt(
      typeof cfg.quickBuyAmountUsdt === "number" ? cfg.quickBuyAmountUsdt : 15,
    );
    setEditTimeframe(cfg.reboundRadarTimeframe || "5m");
    setEditAggressiveRebound(cfg.isAggressiveRebound === true);
    setEditScalpProtector(cfg.quickScalpProtectorEnabled !== false);
    setEditScalpScanner(cfg.quickScalpScannerEnabled === true);
    setEditWhaleTrading(cfg.whaleTradingEnabled !== false);
    setEditTelegramToken(cfg.telegramBotToken || "");
    setEditTelegramChatId(cfg.telegramChatId || "");
    setEditBots(Array.isArray(cfg.activeBots) ? cfg.activeBots : []);
    setEditPairs(Array.isArray(cfg.pairs) ? cfg.pairs : []);
    setRepairFeedback(null);
  };

  const handleSaveSubscriberChanges = async () => {
    if (!editingSubscriber?.id) return;
    setSavingSubscriber(true);
    setRepairFeedback(null);
    const targetId = editingSubscriber.id;
    const prevCfg =
      editingSubscriber.config && typeof editingSubscriber.config === "object"
        ? editingSubscriber.config
        : {};
    const nextConfig = {
      ...prevCfg,
      manualLeverage: Math.max(1, Math.min(125, Number(editLeverage) || 1)),
      quickBuyAmountUsdt: Math.max(1, Number(editQuickBuyUsdt) || 15),
      reboundRadarTimeframe: editTimeframe || "5m",
      isAggressiveRebound: editAggressiveRebound,
      quickScalpProtectorEnabled: editScalpProtector,
      quickScalpScannerEnabled: editScalpScanner,
      whaleTradingEnabled: editWhaleTrading,
      telegramBotToken: editTelegramToken.trim(),
      telegramChatId: editTelegramChatId.trim(),
      activeBots: editBots,
      pairs: editPairs,
      updatedByOwnerAt: Date.now(),
    };

    try {
      await updateDoc(doc(db, "users", targetId), {
        displayName: editDisplayName.trim(),
        walletUsdt: Math.max(0, Number(editWalletUsdt) || 0),
        permissions: {
          canAccess: editCanAccess,
          canTrade: editCanTrade,
        },
        config: nextConfig,
        updatedAt: Date.now(),
      });
      setEditingSubscriber((prev: any) =>
        prev
          ? {
              ...prev,
              displayName: editDisplayName.trim(),
              walletUsdt: Math.max(0, Number(editWalletUsdt) || 0),
              permissions: { canAccess: editCanAccess, canTrade: editCanTrade },
              config: nextConfig,
            }
          : null,
      );
      setRepairFeedback({
        type: "success",
        text:
          lang === "ar"
            ? "✅ تم حفظ التعديلات وإرسالها مباشرة لحساب المشترك!"
            : "✅ Changes saved and pushed to subscriber account!",
      });
    } catch (err: any) {
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${targetId}`);
      }
      setRepairFeedback({
        type: "error",
        text:
          lang === "ar"
            ? `❌ تعذر حفظ التعديلات: ${err?.message || "خطأ غير متوقع"}`
            : `❌ Failed to save changes: ${err?.message || "Unexpected error"}`,
      });
    } finally {
      setSavingSubscriber(false);
    }
  };

  const handleDispatchRemoteRepair = async (
    action: "REPAIR_BOTS" | "RESET_PAIRS" | "RESET_API" | "SOFT_RESET",
  ) => {
    if (!editingSubscriber?.id) return;
    setSavingSubscriber(true);
    setRepairFeedback(null);
    const targetId = editingSubscriber.id;
    const prevCfg =
      editingSubscriber.config && typeof editingSubscriber.config === "object"
        ? editingSubscriber.config
        : {};
    const cmdPayload = {
      action,
      issuedAt: Date.now(),
      issuedBy: auth.currentUser?.email || "owner",
    };

    const updateFields: Record<string, any> = {
      remoteRepairCommand: cmdPayload,
      updatedAt: Date.now(),
    };

    if (action === "REPAIR_BOTS") {
      const cleanBot = [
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
      ];
      setEditBots(cleanBot);
      updateFields.config = {
        ...prevCfg,
        activeBots: cleanBot,
        updatedByOwnerAt: Date.now(),
      };
    } else if (action === "RESET_PAIRS") {
      const defaultPairs = [
        { symbol: "BTC/USDT", name: "Bitcoin / بيتكوين", baseAsset: "BTC", quoteAsset: "USDT" },
        { symbol: "ETH/USDT", name: "Ethereum / إيثريوم", baseAsset: "ETH", quoteAsset: "USDT" },
        { symbol: "SOL/USDT", name: "Solana / سولانا", baseAsset: "SOL", quoteAsset: "USDT" },
        { symbol: "BNB/USDT", name: "BNB / بينانس كوين", baseAsset: "BNB", quoteAsset: "USDT" },
      ];
      setEditPairs(defaultPairs);
      updateFields.config = {
        ...prevCfg,
        pairs: defaultPairs,
        updatedByOwnerAt: Date.now(),
      };
    } else if (action === "RESET_API") {
      updateFields.secureApiConnection = {};
      updateFields.clientDiagnostics = {
        ...(editingSubscriber.clientDiagnostics || {}),
        isConnected: false,
        futuresApiError: null,
        balanceSyncError: null,
      };
    }

    try {
      await updateDoc(doc(db, "users", targetId), updateFields);
      const labelAr =
        action === "REPAIR_BOTS"
          ? "إصلاح البوتات"
          : action === "RESET_PAIRS"
            ? "إعادة ضبط العملات"
            : action === "RESET_API"
              ? "فك تعليق وإعادة ضبط ربط API"
              : "تنظيف الكاش وإصلاح الواجهة";
      setRepairFeedback({
        type: "success",
        text:
          lang === "ar"
            ? `🔧 تم إرسال أمر (${labelAr}) إلى حساب المشترك بنجاح!`
            : `🔧 Remote repair (${action}) dispatched successfully!`,
      });
    } catch (err: any) {
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${targetId}`);
      }
      setRepairFeedback({
        type: "error",
        text:
          lang === "ar"
            ? `❌ فشل تنفيذ الإصلاح: ${err?.message || "خطأ غير متوقع"}`
            : `❌ Repair failed: ${err?.message || "Unexpected error"}`,
      });
    } finally {
      setSavingSubscriber(false);
    }
  };

  const handlePublishUpdate = async (resetReq: boolean) => {
    try {
      await setDoc(doc(db, "system", "update_notification"), {
        version: Date.now(),
        message_ar: resetReq
          ? "تم إطلاق تحديث رئيسي للمنصة. بعض الإعدادات تحتاج إلى إعادة ضبط لتتوافق مع الإصدار الجديد."
          : "تم إطلاق تحديث جديد للمنصة يتضمن إضافات وتحسينات! إعداداتك محفوظة.",
        message_en: resetReq
          ? "A major platform update has been deployed. Some settings require a reset to align with the new version."
          : "A new platform update is out with new features and improvements! Your settings are retained.",
        requiresReset: resetReq,
        timestamp: serverTimestamp(),
      });
      alert(
        lang === "ar"
          ? "تم إرسال إشعار التحديث للمستخدمين بنجاح!"
          : "Update notification broadcasted to all users successfully!",
      );
    } catch (err) {
      console.error(err);
      alert("Failed to publish update notification.");
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyMsg.trim() || !activeTicket) return;
    const text = replyMsg;
    setReplyMsg("");
    await addDoc(collection(db, "support_tickets", activeTicket, "messages"), {
      role: "owner",
      text: text,
      createdAt: serverTimestamp(),
    });
    // Unmark needsOwnerAttention indicator since we just replied
    await setDoc(
      doc(db, "support_tickets", activeTicket),
      {
        lastMessageAt: serverTimestamp(),
        needsOwnerAttention: false,
        unreadUser: true,
      },
      { merge: true },
    );
  };

  return (
    <div
      className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <h2 className="text-xl font-bold flex items-center gap-2">
        👑{" "}
        {lang === "ar"
          ? "لوحة تحكم المنصة والإدارة"
          : "Platform & Admin Dashboard"}
      </h2>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-bold text-slate-400 mb-6 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-indigo-400" />
              {lang === "ar"
                ? "محفظة المنصة (العمولات المتراكمة)"
                : "Platform Wallet (Accumulated Commissions)"}
            </h3>

            <div className="flex flex-col items-start gap-4">
              <div className="text-5xl font-black font-mono text-emerald-400 tracking-tighter">
                {platformBalance.toLocaleString("en-US", {
                  style: "currency",
                  currency: "USD",
                })}
              </div>
              <button
                onClick={withdraw}
                className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-6 rounded-lg transition shadow-lg mt-2"
              >
                <Download className="w-5 h-5" />
                {lang === "ar"
                  ? "سحب الأرباح التلقائي إلى بينانس"
                  : "Auto Withdraw Profits to Binance"}
                <ExternalLink className="w-4 h-4 ml-2 opacity-50" />
              </button>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-bold text-slate-400 mb-4 flex items-center gap-2">
              <Activity className="w-5 h-5 text-indigo-400" />
              {lang === "ar"
                ? "إحصائيات الشبكة الحية والمستخدمين"
                : "Live Network & Users Stats"}
            </h3>
            <p className="text-xs text-slate-500 max-w-xl leading-relaxed mb-4">
              {lang === "ar"
                ? "يتم تخصيم نسبة 10% من أرباح المتداولين على المنصة عبر بوتات التداول الآلية وتوريدها مباشرة إلى محفظة المنصة."
                : "A 10% commission is deducted from trader profits via automated trading bots and directly transferred to the platform wallet."}
            </p>
            <div className="bg-slate-950/50 rounded-lg border border-slate-800 p-4 max-h-[420px] overflow-y-auto">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                <h4 className="text-xs font-bold text-slate-300">
                  {lang === "ar" ? "المستخدمين المسجلين" : "Registered Users"} (
                  {usersList.length})
                </h4>
                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 right-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    placeholder={lang === "ar" ? "بحث بالإيميل أو الاسم..." : "Search email or name..."}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg pr-8 pl-2.5 py-1.5 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div className="space-y-2">
                {usersList
                  .filter((usr) => {
                    const q = userSearchQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      (usr.email || "").toLowerCase().includes(q) ||
                      (usr.displayName || "").toLowerCase().includes(q) ||
                      (usr.id || "").toLowerCase().includes(q)
                    );
                  })
                  .map((usr, i) => {
                  const canAccess = usr.permissions?.canAccess !== false;
                  const canTrade = usr.permissions?.canTrade !== false;
                  const isRowOwner = isPrimaryOwnerEmail(usr.email);
                  const diag = usr.clientDiagnostics || {};
                  const hasApiErr = Boolean(diag.futuresApiError || diag.balanceSyncError);
                  const isActiveSupport = activeSupportUserId === usr.id;

                  return (
                    <div
                      key={usr.id || i}
                      className={`flex flex-col gap-2 text-[10px] p-2.5 rounded border transition ${
                        isActiveSupport
                          ? "bg-amber-950/20 border-amber-500/40"
                          : "bg-slate-900/50 border-slate-850"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-col">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-emerald-400 font-bold">
                              {usr.email || usr.id}
                            </span>
                            {usr.displayName && (
                              <span className="text-[10px] text-slate-300 font-semibold">
                                ({usr.displayName})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            <span
                              className={`text-[9px] font-bold ${
                                isRowOwner ? "text-amber-400" : "text-slate-500"
                              }`}
                            >
                              {isRowOwner
                                ? lang === "ar"
                                  ? "👑 المالك"
                                  : "👑 OWNER"
                                : lang === "ar"
                                  ? "عضو (USER)"
                                  : "USER"}
                            </span>
                            {!isRowOwner && hasApiErr && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 font-bold">
                                ⚠️ {lang === "ar" ? "عطل في الربط" : "API Issue"}
                              </span>
                            )}
                            {!isRowOwner && !hasApiErr && diag.isConnected && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">
                                🟢 {lang === "ar" ? "متصل" : "Connected"}
                              </span>
                            )}
                            {!isRowOwner && typeof diag.activeBotsCount === "number" && (
                              <span className="text-[9px] text-slate-400 font-mono">
                                🤖 {diag.activeBotsCount}
                              </span>
                            )}
                          </div>
                        </div>

                        {!isRowOwner && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onEnterSubscriberAccount && (
                              <button
                                disabled={enteringSubscriberId === usr.id}
                                onClick={async () => {
                                  setEnteringSubscriberId(usr.id);
                                  try {
                                    await onEnterSubscriberAccount(usr);
                                  } finally {
                                    setEnteringSubscriberId(null);
                                  }
                                }}
                                className={`flex items-center gap-1 px-2 py-1 rounded border font-bold transition cursor-pointer disabled:opacity-60 ${
                                  isActiveSupport
                                    ? "bg-amber-500 text-slate-950 border-amber-400"
                                    : "bg-indigo-600/20 border-indigo-500/40 text-indigo-300 hover:bg-indigo-600/40"
                                }`}
                                title={
                                  lang === "ar"
                                    ? "الدخول الفعلي إلى حساب المشترك وإصلاحه مباشرة"
                                    : "Enter subscriber account to fix issues"
                                }
                              >
                                <LogIn className="w-3 h-3" />
                                {enteringSubscriberId === usr.id
                                  ? lang === "ar"
                                    ? "جاري الدخول..."
                                    : "Entering..."
                                  : isActiveSupport
                                    ? lang === "ar"
                                      ? "قيد التحكم"
                                      : "Active"
                                    : lang === "ar"
                                      ? "دخول للحساب"
                                      : "Enter Account"}
                              </button>
                            )}

                            <button
                              onClick={() => openSubscriberEditor(usr)}
                              className="flex items-center gap-1 px-2 py-1 rounded border bg-amber-950/30 border-amber-700/50 text-amber-300 hover:bg-amber-900/40 font-bold transition cursor-pointer"
                              title={
                                lang === "ar"
                                  ? "إدارة وإصلاح إعدادات المشترك عن بُعد"
                                  : "Manage & Repair subscriber settings"
                              }
                            >
                              <Wrench className="w-3 h-3" />
                              {lang === "ar" ? "إدارة وإصلاح" : "Manage & Fix"}
                            </button>

                            <button
                              onClick={() => toggleUserTrading(usr.id, canTrade)}
                              className={`flex items-center gap-1 px-2 py-1 rounded border transition cursor-pointer ${
                                canTrade
                                  ? "bg-sky-950/30 border-sky-900/50 text-sky-400 hover:bg-sky-900/50"
                                  : "bg-slate-800/50 border-slate-700/50 text-slate-500 hover:bg-slate-700/50"
                              }`}
                              title={
                                lang === "ar"
                                  ? "صلاحية التداول (تفعيل/إيقاف)"
                                  : "Trading Access"
                              }
                            >
                              <Activity className="w-3 h-3" />
                              {canTrade
                                ? lang === "ar"
                                  ? "تداول مفعل"
                                  : "Trade ON"
                                : lang === "ar"
                                  ? "تداول معلق"
                                  : "Trade OFF"}
                            </button>

                            <button
                              onClick={() => toggleUserAccess(usr.id, canAccess)}
                              className={`flex items-center gap-1 px-2 py-1 rounded border transition cursor-pointer ${
                                canAccess
                                  ? "bg-emerald-950/30 border-emerald-900/50 text-emerald-400 hover:bg-emerald-900/50"
                                  : "bg-red-950/30 border-red-900/50 text-red-400 hover:bg-red-900/50"
                              }`}
                              title={
                                lang === "ar"
                                  ? "صلاحية النظام (باند)"
                                  : "System Access"
                              }
                            >
                              {canAccess ? (
                                <Shield className="w-3 h-3" />
                              ) : (
                                <Ban className="w-3 h-3" />
                              )}
                              {canAccess
                                ? lang === "ar"
                                  ? "وصول مفعل"
                                  : "Access ON"
                                : lang === "ar"
                                  ? "باند (محظور)"
                                  : "Banned"}
                            </button>

                            <button
                              onClick={async () => {
                                if (
                                  confirm(
                                    lang === "ar"
                                      ? "هل أنت متأكد من حذف هذا المستخدم؟"
                                      : "Are you sure you want to delete this user?",
                                  )
                                ) {
                                  try {
                                    await deleteDoc(doc(db, "users", usr.id));
                                  } catch (err) {
                                    if (isFirestorePermissionError(err)) {
                                      handleFirestoreError(err, OperationType.DELETE, `users/${usr.id}`);
                                    }
                                    console.error("Failed to delete user:", err);
                                  }
                                }
                              }}
                              className="flex items-center gap-1 px-2 py-1 rounded border bg-red-950/30 border-red-900/50 text-red-400 hover:bg-red-900/50 transition cursor-pointer"
                              title={lang === "ar" ? "حذف المستخدم" : "Delete User"}
                            >
                              <Trash2 className="w-3 h-3" />
                              {lang === "ar" ? "حذف" : "Delete"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-bold text-sky-400 mb-4 flex items-center gap-2">
              <AlertCircle className="w-5 h-5" />
              {lang === "ar"
                ? "نظام إشعارات تحديث المنصة"
                : "Platform Update Notifications"}
            </h3>
            <p className="text-xs text-slate-400 mb-4 leading-relaxed">
              {lang === "ar"
                ? "عند إرسال إشعار تحديث من هنا، سيظهر كإعلان ملء الشاشة لجميع المتداولين عند دخولهم المنصة لإعلامهم بالتحديثات، دون التأثير على إعداداتهم المحفوظة (إلا إذا اخترت الإشعار الشامل)."
                : "Broadcasting an update notification will show a full-screen announcement to all users without wiping their saved configurations."}
            </p>
            <div className="flex flex-col gap-3">
              <button
                onClick={() => handlePublishUpdate(false)}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold py-3 p-4 rounded-xl transition text-xs text-center"
              >
                {lang === "ar"
                  ? "إعلان تحديث روتيني (تحسينات، إضافات - بدون طلب إعادة ضبط)"
                  : "Publish Routine Update (Keep Settings)"}
              </button>

              <button
                onClick={() => handlePublishUpdate(true)}
                className="bg-red-900/30 hover:bg-red-800/40 text-red-400 border border-red-500/30 font-bold py-3 p-4 rounded-xl transition text-xs text-center"
              >
                {lang === "ar"
                  ? "إعلان تحديث جذري (توجيه المستخدمين لإعادة ضبط الإعدادات)"
                  : "Publish Major Update (Instruct users to Reset)"}
              </button>
            </div>
          </div>
        </div>

        {/* Support Tickets Console */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl flex flex-col overflow-hidden h-[600px]">
          <div className="p-4 bg-indigo-600/10 border-b border-indigo-500/20 flex justify-between items-center">
            <h3 className="text-sm font-bold text-indigo-400 flex items-center gap-2">
              <MessageSquare className="w-5 h-5" />
              {lang === "ar"
                ? "تذاكر الدعم المحولة (Support Desk)"
                : "Escalated Support Desk"}
            </h3>
          </div>

          <div className="flex flex-1 overflow-hidden">
            {/* Tickets list */}
            <div className="w-2/5 border-l border-slate-800 overflow-y-auto bg-slate-950/30">
              {tickets.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  {lang === "ar" ? "لا توجد رسائل" : "No messages"}
                </div>
              ) : (
                tickets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setActiveTicket(t.id)}
                    className={`w-full text-left p-4 border-b border-slate-800 transition ${activeTicket === t.id ? "bg-indigo-600/10 border-indigo-500/30" : "hover:bg-slate-800/50"}`}
                  >
                    <div className="flex items-start justify-between">
                      <div
                        className="text-xs font-bold text-slate-300 truncate w-[70%]"
                        dir="ltr"
                      >
                        {t.id.slice(0, 8)}...
                      </div>
                      {t.needsOwnerAttention && (
                        <AlertCircle className="w-4 h-4 text-amber-500 animate-pulse" />
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1">
                      {t.lastMessageAt?.toDate?.().toLocaleString()}
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* Active Ticket Chat */}
            <div className="w-3/5 flex flex-col bg-slate-950">
              {!activeTicket ? (
                <div className="flex-1 flex items-center justify-center text-slate-500 text-xs">
                  {lang === "ar"
                    ? "اختر تذكرة للرد عليها"
                    : "Select a ticket to reply"}
                </div>
              ) : (
                <>
                  <div className="p-3 bg-slate-900 border-b border-slate-800 text-xs font-mono text-slate-400">
                    User: {activeTicket.slice(0, 10)}...
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {ticketMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.role === "owner" ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[85%] p-3 rounded-xl text-xs leading-relaxed ${
                            msg.role === "owner"
                              ? "bg-emerald-600 text-white rounded-br-sm"
                              : msg.role === "bot"
                                ? "bg-slate-800 text-slate-300 rounded-bl-sm border border-slate-700 italic"
                                : "bg-indigo-600 text-white rounded-bl-sm"
                          }`}
                        >
                          <div className="text-[9px] opacity-50 mb-1 uppercase tracking-wider">
                            {msg.role}
                          </div>
                          <p className="whitespace-pre-wrap">{msg.text}</p>
                        </div>
                      </div>
                    ))}
                    <div ref={chatEndRef} />
                  </div>
                  <form
                    onSubmit={handleReply}
                    className="p-3 bg-slate-900 border-t border-slate-800 flex gap-2"
                  >
                    <input
                      type="text"
                      value={replyMsg}
                      onChange={(e) => setReplyMsg(e.target.value)}
                      placeholder={
                        lang === "ar" ? "أدخل ردك..." : "Type reply..."
                      }
                      className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      className="bg-emerald-600 hover:bg-emerald-500 p-2.5 rounded-lg text-white transition"
                    >
                      <Reply className="w-4 h-4" />
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Unresolved AI Queries */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
        <h3 className="text-sm font-bold text-amber-500 mb-6 flex items-center gap-2">
          <AlertCircle className="w-5 h-5" />
          {lang === "ar"
            ? "استفسارات الذكاء الاصطناعي غير المحلولة (لم يتمكن النظام من فهمها)"
            : "Unresolved AI Queries"}
        </h3>

        <div className="space-y-4">
          {unresolvedQueries.length === 0 ? (
            <p className="text-slate-500 text-sm">
              {lang === "ar"
                ? "لا توجد استفسارات معلقة."
                : "No unresolved queries."}
            </p>
          ) : (
            unresolvedQueries.map((q) => (
              <div
                key={q.id}
                className="bg-slate-950 border border-slate-800 rounded-lg p-4 flex flex-col gap-2"
              >
                <div className="flex justify-between items-start">
                  <span className="text-xs text-slate-500 font-mono">
                    User: {q.userId?.slice(0, 8)}...
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {q.createdAt?.toDate?.().toLocaleString()}
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-white">
                    <span className="text-indigo-400">User:</span> {q.userQuery}
                  </p>
                  <p className="text-sm text-slate-400 mt-1">
                    <span className="text-slate-500">AI Response:</span>{" "}
                    {q.botReply}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      {/* Subscriber Remote Control & Repair Modal */}
      {editingSubscriber && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          dir={lang === "ar" ? "rtl" : "ltr"}
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {lang === "ar"
                      ? "التحكم بحساب المشترك وإصلاحه عن بُعد"
                      : "Subscriber Remote Control & Repair"}
                  </h3>
                  <p className="text-xs font-mono text-emerald-400">
                    {editingSubscriber.email || editingSubscriber.id}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onEnterSubscriberAccount && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingSubscriber;
                      setEditingSubscriber(null);
                      onEnterSubscriberAccount(target);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    {lang === "ar" ? "الدخول لحسابه مباشرة" : "Enter Account"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingSubscriber(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {repairFeedback && (
                <div
                  className={`p-3 rounded-xl border font-bold flex items-center gap-2 ${
                    repairFeedback.type === "success"
                      ? "bg-emerald-950/30 border-emerald-500/40 text-emerald-300"
                      : "bg-rose-950/30 border-rose-500/40 text-rose-300"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{repairFeedback.text}</span>
                </div>
              )}

              {/* Live Client Diagnostics */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2">
                <h4 className="font-bold text-slate-300 flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-sky-400" />
                  {lang === "ar" ? "تشخيص حالة الحساب" : "Account Diagnostics"}
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                    <span className="text-slate-500 block">
                      {lang === "ar" ? "حالة ربط API" : "API Status"}
                    </span>
                    <span className="font-bold text-slate-200">
                      {editingSubscriber.clientDiagnostics?.isConnected
                        ? lang === "ar"
                          ? "🟢 متصل"
                          : "🟢 Connected"
                        : lang === "ar"
                          ? "⚪ غير متصل"
                          : "⚪ Disconnected"}
                    </span>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                    <span className="text-slate-500 block">
                      {lang === "ar" ? "البوتات" : "Bots"}
                    </span>
                    <span className="font-bold font-mono text-indigo-400">
                      {editingSubscriber.clientDiagnostics?.activeBotsCount ?? editBots.length}
                    </span>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                    <span className="text-slate-500 block">
                      {lang === "ar" ? "الصفقات المفتوحة" : "Open Trades"}
                    </span>
                    <span className="font-bold font-mono text-emerald-400">
                      {editingSubscriber.clientDiagnostics?.openPositionsCount ?? 0}
                    </span>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                    <span className="text-slate-500 block">
                      {lang === "ar" ? "آخر نشاط" : "Last Active"}
                    </span>
                    <span className="font-mono text-slate-300">
                      {editingSubscriber.clientDiagnostics?.lastSeenAt
                        ? new Date(
                            editingSubscriber.clientDiagnostics.lastSeenAt,
                          ).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "---"}
                    </span>
                  </div>
                </div>

                {(editingSubscriber.clientDiagnostics?.futuresApiError ||
                  editingSubscriber.clientDiagnostics?.balanceSyncError) && (
                  <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg p-2.5 text-rose-300 text-[11px] font-mono">
                    ⚠️{" "}
                    {editingSubscriber.clientDiagnostics?.futuresApiError ||
                      editingSubscriber.clientDiagnostics?.balanceSyncError}
                  </div>
                )}
              </div>

              {/* One-Click Remote Repairs */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
                <h4 className="font-bold text-amber-400 flex items-center gap-1.5">
                  <RefreshCw className="w-4 h-4" />
                  {lang === "ar"
                    ? "أدوات الإصلاح السريع عن بُعد (بضغطة واحدة)"
                    : "One-Click Remote Repair Actions"}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={savingSubscriber}
                    onClick={() => handleDispatchRemoteRepair("REPAIR_BOTS")}
                    className="p-2.5 rounded-lg border border-indigo-500/30 bg-indigo-950/30 hover:bg-indigo-900/40 text-indigo-300 font-bold text-start transition cursor-pointer disabled:opacity-50"
                  >
                    🤖{" "}
                    {lang === "ar"
                      ? "إصلاح البوتات المتوقفة أو التالفة"
                      : "Repair Stuck / Broken Bots"}
                  </button>
                  <button
                    type="button"
                    disabled={savingSubscriber}
                    onClick={() => handleDispatchRemoteRepair("RESET_PAIRS")}
                    className="p-2.5 rounded-lg border border-sky-500/30 bg-sky-950/30 hover:bg-sky-900/40 text-sky-300 font-bold text-start transition cursor-pointer disabled:opacity-50"
                  >
                    🪙{" "}
                    {lang === "ar"
                      ? "إعادة ضبط قائمة العملات الافتراضية"
                      : "Reset Watched Pairs List"}
                  </button>
                  <button
                    type="button"
                    disabled={savingSubscriber}
                    onClick={() => handleDispatchRemoteRepair("RESET_API")}
                    className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 font-bold text-start transition cursor-pointer disabled:opacity-50"
                  >
                    🔌{" "}
                    {lang === "ar"
                      ? "فك تعليق وإعادة ضبط مفاتيح API"
                      : "Reset Broken API Connection"}
                  </button>
                  <button
                    type="button"
                    disabled={savingSubscriber}
                    onClick={() => handleDispatchRemoteRepair("SOFT_RESET")}
                    className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-950/30 hover:bg-amber-900/40 text-amber-300 font-bold text-start transition cursor-pointer disabled:opacity-50"
                  >
                    🧹{" "}
                    {lang === "ar"
                      ? "تنظيف الكاش والسجلات وإصلاح الواجهة"
                      : "Clear Cache & Soft Reset UI"}
                  </button>
                </div>
              </div>

              {/* Subscriber Settings & Permissions Editor */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-4">
                <h4 className="font-bold text-slate-200">
                  {lang === "ar"
                    ? "تعديل بيانات وإعدادات المشترك"
                    : "Edit Subscriber Profile & Trading Settings"}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {lang === "ar" ? "اسم المشترك" : "Display Name"}
                    </label>
                    <input
                      type="text"
                      value={editDisplayName}
                      onChange={(e) => setEditDisplayName(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {lang === "ar" ? "رصيد المحفظة (USDT)" : "Wallet USDT"}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={editWalletUsdt}
                      onChange={(e) => setEditWalletUsdt(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {lang === "ar" ? "الرافعة الافتراضية (x)" : "Default Leverage (x)"}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={125}
                      value={editLeverage}
                      onChange={(e) => setEditLeverage(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {lang === "ar" ? "قيمة الشراء السريع (USDT)" : "Quick Buy Amount (USDT)"}
                    </label>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={editQuickBuyUsdt}
                      onChange={(e) => setEditQuickBuyUsdt(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {lang === "ar" ? "فريم رادار الارتداد" : "Rebound Timeframe"}
                    </label>
                    <select
                      value={editTimeframe}
                      onChange={(e) => setEditTimeframe(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    >
                      {["1m", "5m", "15m", "30m", "1h", "2h", "4h", "1d", "1w"].map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-4 pt-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCanAccess}
                        onChange={(e) => setEditCanAccess(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span className="text-slate-200 font-bold">
                        {lang === "ar" ? "السماح بالدخول" : "Allow Access"}
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCanTrade}
                        onChange={(e) => setEditCanTrade(e.target.checked)}
                        className="accent-sky-500"
                      />
                      <span className="text-slate-200 font-bold">
                        {lang === "ar" ? "السماح بالتداول" : "Allow Trading"}
                      </span>
                    </label>
                  </div>
                </div>

                {/* Feature Switches */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editScalpProtector}
                      onChange={(e) => setEditScalpProtector(e.target.checked)}
                    />
                    <span>{lang === "ar" ? "درع السكالب" : "Scalp Shield"}</span>
                  </label>
                  <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editScalpScanner}
                      onChange={(e) => setEditScalpScanner(e.target.checked)}
                    />
                    <span>{lang === "ar" ? "رادار الارتداد" : "Rebound Radar"}</span>
                  </label>
                  <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editAggressiveRebound}
                      onChange={(e) => setEditAggressiveRebound(e.target.checked)}
                    />
                    <span>{lang === "ar" ? "ارتداد هجومي" : "Aggressive"}</span>
                  </label>
                  <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editWhaleTrading}
                      onChange={(e) => setEditWhaleTrading(e.target.checked)}
                    />
                    <span>{lang === "ar" ? "تداول الحيتان" : "Whale Sync"}</span>
                  </label>
                </div>

                {/* Telegram Config */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Telegram Bot Token
                    </label>
                    <input
                      type="text"
                      value={editTelegramToken}
                      onChange={(e) => setEditTelegramToken(e.target.value)}
                      placeholder="123456:ABC..."
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Telegram Chat ID
                    </label>
                    <input
                      type="text"
                      value={editTelegramChatId}
                      onChange={(e) => setEditTelegramChatId(e.target.value)}
                      placeholder="987654321"
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                {/* Subscriber Bots Management */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-300">
                      {lang === "ar"
                        ? `بوتات المشترك (${editBots.length})`
                        : `Subscriber Bots (${editBots.length})`}
                    </span>
                  </div>
                  {editBots.length === 0 ? (
                    <p className="text-slate-500 text-[11px]">
                      {lang === "ar" ? "لا توجد بوتات مسجلة" : "No bots saved"}
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {editBots.map((bot, idx) => (
                        <div
                          key={bot.id || idx}
                          className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5"
                        >
                          <div className="flex items-center gap-2 font-mono">
                            <span className="text-emerald-400 font-bold">{bot.symbol}</span>
                            <span className="text-slate-400">{bot.type}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded ${
                                bot.status === "RUNNING"
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-amber-500/15 text-amber-400"
                              }`}
                            >
                              {bot.status || "PAUSED"}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEditBots((prev) =>
                                  prev.map((b, bIdx) =>
                                    bIdx === idx
                                      ? {
                                          ...b,
                                          status:
                                            b.status === "RUNNING" ? "PAUSED" : "RUNNING",
                                        }
                                      : b,
                                  ),
                                )
                              }
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                              title={lang === "ar" ? "تشغيل / إيقاف" : "Toggle"}
                            >
                              {bot.status === "RUNNING" ? (
                                <Pause className="w-3 h-3 text-amber-400" />
                              ) : (
                                <Play className="w-3 h-3 text-emerald-400" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditBots((prev) => prev.filter((_, bIdx) => bIdx !== idx))
                              }
                              className="p-1 rounded bg-rose-950/40 hover:bg-rose-900/50 text-rose-400 cursor-pointer"
                              title={lang === "ar" ? "حذف البوت" : "Delete Bot"}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Subscriber Pairs Management */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <span className="font-bold text-slate-300 block">
                    {lang === "ar"
                      ? `قائمة عملات المشترك (${editPairs.length})`
                      : `Subscriber Watched Pairs (${editPairs.length})`}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {editPairs.map((pair, pIdx) => (
                      <span
                        key={pair.symbol || pIdx}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 border border-slate-800 font-mono text-[11px] text-slate-200"
                      >
                        {pair.symbol}
                        <button
                          type="button"
                          onClick={() =>
                            setEditPairs((prev) => prev.filter((_, idx) => idx !== pIdx))
                          }
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingSubscriber(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition cursor-pointer"
              >
                {lang === "ar" ? "إغلاق" : "Close"}
              </button>
              <button
                type="button"
                disabled={savingSubscriber}
                onClick={handleSaveSubscriberChanges}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
              >
                {savingSubscriber
                  ? lang === "ar"
                    ? "جاري الحفظ..."
                    : "Saving..."
                  : lang === "ar"
                    ? "حفظ وإرسال الإصلاحات للمشترك"
                    : "Save & Push Fixes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { ApiConnection } from '../types';
import { ARABIC_DICT } from '../utils/marketData';
import { encryptForUser, decryptForUser } from '../utils/crypto';
import {
  nativeApiFetch,
  normalizeServerBaseUrl,
  getStoredExplicitServerUrl,
  setConfiguredApiBaseUrl,
  testPlatformServerConnection,
  getVpsOffloadEnabled,
  setVpsOffloadEnabled,
  getVpsAccessToken,
  setVpsAccessToken,
  getVpsConnectionMode,
  getVpsConfigUpdatedAt,
  applyPersistedVpsConfig,
  VPS_CONFIG_UPDATED_EVENT,
} from '../utils/nativeExchangeGateway';
import { getDeviceId } from '../utils/cloudSyncBus';
import { auth, db, OperationType, handleFirestoreError, isFirestorePermissionError, isPrimaryOwnerUser } from '../lib/firebase';
import { updatePassword, updateProfile } from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { 
  Shield, Lock, AlertTriangle, CheckCircle, Server, RefreshCw, 
  ShieldCheck, ShieldAlert, Check, X, KeyRound, Fingerprint, 
  Send, MessageSquare, Bot, BookOpen, ChevronDown, ChevronUp, 
  Info, Terminal, Activity, User, Mail, Eye, EyeOff, Save,
  Compass, Zap, Award, Coins, Flame, Pocket
} from 'lucide-react';

interface SecurityManagerProps {
  lang: 'ar' | 'en';
  connection: ApiConnection;
  onUpdateConnection: (conn: Partial<ApiConnection>) => void;
  userData?: any;
  supportTargetUserId?: string | null;
  isLiveTrading?: boolean;
  onToggleLiveTrading?: (nextLive: boolean) => void;
}

const PRESET_AVATARS = [
  { id: 'sentinel', label: 'Sentinel', color: 'bg-indigo-600/20 text-indigo-400 border-indigo-500/30', icon: Shield },
  { id: 'bull', label: 'Bull Trader', color: 'bg-emerald-600/20 text-emerald-400 border-emerald-500/30', icon: Flame },
  { id: 'gold', label: 'Gold Miner', color: 'bg-amber-600/20 text-amber-400 border-amber-500/30', icon: Coins },
  { id: 'grid', label: 'Grid Wizard', color: 'bg-sky-600/20 text-sky-400 border-sky-500/30', icon: Compass },
  { id: 'quantum', label: 'Quantum AI', color: 'bg-violet-600/20 text-violet-400 border-violet-500/30', icon: Zap },
  { id: 'phoenix', label: 'High Yield', color: 'bg-rose-600/20 text-rose-400 border-rose-500/30', icon: Award },
];

export default function SecurityManager({
  lang,
  connection,
  onUpdateConnection,
  userData,
  supportTargetUserId,
  isLiveTrading,
  onToggleLiveTrading,
}: SecurityManagerProps) {
  const d = ARABIC_DICT;

  // Tabs: profile, security, credentials, telegram
  const [activeSubTab, setActiveSubTab] = useState<'profile' | 'security' | 'credentials' | 'telegram'>('credentials');

  // Collapsible guide state
  const [showGuide, setShowGuide] = useState<boolean>(false);

  // Profile Settings States
  const [displayName, setDisplayName] = useState<string>('');
  const [selectedAvatar, setSelectedAvatar] = useState<string>('sentinel');
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [updatingProfileState, setUpdatingProfileState] = useState<boolean>(false);

  // Security / Password States
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showNewPass, setShowNewPass] = useState<boolean>(false);
  const [showConfirmPass, setShowConfirmPass] = useState<boolean>(false);
  const [securitySuccess, setSecuritySuccess] = useState<string | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [updatingPasswordState, setUpdatingPasswordState] = useState<boolean>(false);

  // Form states local copies for Binance
  const [exchange, setExchange] = useState<ApiConnection['exchange']>(connection.exchange);
  const [apiKey, setApiKey] = useState<string>(connection.apiKey);
  const [apiSecret, setApiSecret] = useState<string>(connection.apiSecret);
  const [passphrase, setPassphrase] = useState<string>(connection.passphrase || '');
  const [useTestnet, setUseTestnet] = useState<boolean>(connection.useTestnet === true);
  const [ipWhitelisting, setIpWhitelisting] = useState<boolean>(connection.ipWhitelisting);
  const [withdrawalDisabled, setWithdrawalDisabled] = useState<boolean>(connection.withdrawalDisabled);
  const [readOnly, setReadOnly] = useState<boolean>(connection.readOnly);
  const [tradingEnabled, setTradingEnabled] = useState<boolean>(connection.tradingEnabled);
  
  // Telegram Integration State
  const [telegramBotToken, setTelegramBotToken] = useState<string>(connection.telegramBotToken || '');
  const [telegramChatId, setTelegramChatId] = useState<string>(connection.telegramChatId || '');
  const [telegramTesting, setTelegramTesting] = useState<boolean>(false);
  const [telegramFeedback, setTelegramFeedback] = useState<string | null>(null);

  const [testing, setTesting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Diagnostic Logs UI States
  const [diagnosing, setDiagnosing] = useState<boolean>(false);
  const [diagnosticData, setDiagnosticData] = useState<any | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);

  // Dynamic outbound egress IP detection
  const [serverOutboundIp, setServerOutboundIp] = useState<string | null>(null);
  const [loadingIp, setLoadingIp] = useState<boolean>(false);

  // Central VPS / Platform Server URL sync (persisted in both localStorage & Firestore across restarts/devices)
  const [platformServerUrl, setPlatformServerUrl] = useState<string>(() => {
    const localUrl = getStoredExplicitServerUrl();
    if (localUrl) return localUrl;
    if (typeof connection.vpsServerUrl === 'string' && connection.vpsServerUrl.trim()) {
      return connection.vpsServerUrl.trim();
    }
    if (typeof userData?.secureApiConnection?.vpsServerUrl === 'string' && userData.secureApiConnection.vpsServerUrl.trim()) {
      return userData.secureApiConnection.vpsServerUrl.trim();
    }
    return '';
  });
  const [vpsTokenInput, setVpsTokenInput] = useState<string>(() => {
    const localTok = getVpsAccessToken();
    if (localTok) return localTok;
    if (connection.vpsAccessToken) return connection.vpsAccessToken;
    const targetUid = supportTargetUserId || auth.currentUser?.uid;
    if (targetUid && userData?.secureApiConnection?.vpsAccessToken) {
      return decryptForUser(String(userData.secureApiConnection.vpsAccessToken), targetUid);
    }
    return '';
  });
  const [showVpsToken, setShowVpsToken] = useState<boolean>(false);
  const [vpsOffload, setVpsOffload] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.localStorage?.getItem('almoharif_vps_offload_enabled') !== null) {
      return getVpsOffloadEnabled();
    }
    if (typeof connection.vpsOffloadEnabled === 'boolean') return connection.vpsOffloadEnabled;
    if (typeof userData?.secureApiConnection?.vpsOffloadEnabled === 'boolean') {
      return userData.secureApiConnection.vpsOffloadEnabled;
    }
    return getVpsOffloadEnabled();
  });
  const [vpsMode, setVpsMode] = useState<'vps' | 'platform' | 'local'>(() => getVpsConnectionMode());
  const [vpsTelemetry, setVpsTelemetry] = useState<{
    uptimeSec?: number;
    memoryMb?: number;
    autopilotActive?: boolean;
    botEnabled?: boolean;
    telegramConfigured?: boolean;
    whaleAlertsEnabled?: boolean;
    outdatedServerBuild?: boolean;
    serverMode?: string;
  } | null>(null);
  const [serverSyncing, setServerSyncing] = useState<boolean>(false);
  const [vpsNeedsToken, setVpsNeedsToken] = useState<boolean>(false);
  const [serverSyncFeedback, setServerSyncFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [copiedIpDone, setCopiedIpDone] = useState<boolean>(false);
  const manualVpsSyncingRef = useRef<boolean>(false);
  const lastAutoVerifiedKeyRef = useRef<string>('');
  const autoVerifySeqRef = useRef<number>(0);

  const persistVpsConfigEverywhere = (next: {
    vpsServerUrl?: string;
    vpsAccessToken?: string;
    vpsOffloadEnabled?: boolean;
  }) => {
    const nowTs = Date.now();
    const applied = applyPersistedVpsConfig({
      ...(next.vpsServerUrl !== undefined ? { vpsServerUrl: next.vpsServerUrl } : {}),
      ...(next.vpsAccessToken !== undefined ? { vpsAccessToken: next.vpsAccessToken } : {}),
      ...(next.vpsOffloadEnabled !== undefined ? { vpsOffloadEnabled: next.vpsOffloadEnabled } : {}),
      vpsUpdatedAt: nowTs,
    });
    setVpsMode(getVpsConnectionMode());
    onUpdateConnection({
      vpsServerUrl: applied.vpsServerUrl,
      vpsAccessToken: applied.vpsAccessToken,
      vpsOffloadEnabled: applied.vpsOffloadEnabled,
      vpsUpdatedAt: applied.vpsUpdatedAt,
    });
    const targetUid = supportTargetUserId || auth.currentUser?.uid;
    if (targetUid) {
      // Persist to Firestore in the background so slow/offline mobile networks never block the VPS connect button
      void updateDoc(doc(db, 'users', targetUid), {
        'secureApiConnection.vpsServerUrl': applied.vpsServerUrl.slice(0, 300),
        'secureApiConnection.vpsAccessToken': applied.vpsAccessToken
          ? encryptForUser(applied.vpsAccessToken, targetUid)
          : '',
        'secureApiConnection.vpsOffloadEnabled': applied.vpsOffloadEnabled,
        'secureApiConnection.vpsUpdatedAt': applied.vpsUpdatedAt,
        'secureApiConnection.updatedByDeviceId': getDeviceId(),
        updatedAt: nowTs,
      }).catch((err) => {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
        }
        console.warn('[SecurityManager] VPS cloud save notice:', err);
      });
    }
    return applied;
  };

  // Keep UI inputs synchronized if cloud hydration updates VPS settings after opening this tab
  useEffect(() => {
    const onVpsUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail || typeof detail !== 'object') return;
      if (typeof detail.vpsServerUrl === 'string') setPlatformServerUrl(detail.vpsServerUrl);
      if (typeof detail.vpsAccessToken === 'string') setVpsTokenInput(detail.vpsAccessToken);
      if (typeof detail.vpsOffloadEnabled === 'boolean') setVpsOffload(detail.vpsOffloadEnabled);
      setVpsMode(getVpsConnectionMode());
    };
    window.addEventListener(VPS_CONFIG_UPDATED_EVENT, onVpsUpdated);
    return () => window.removeEventListener(VPS_CONFIG_UPDATED_EVENT, onVpsUpdated);
  }, []);

  // Also hydrate directly from userData if localStorage was wiped on reopen
  useEffect(() => {
    const sc = userData?.secureApiConnection;
    const targetUid = supportTargetUserId || auth.currentUser?.uid;
    if (!sc || !targetUid) return;
    const remoteTs = Number(sc.vpsUpdatedAt || 0);
    const localTs = getVpsConfigUpdatedAt();
    const localUrl = getStoredExplicitServerUrl();
    const localToken = getVpsAccessToken();
    const remoteUrl = typeof sc.vpsServerUrl === 'string' ? sc.vpsServerUrl : '';
    const remoteToken = sc.vpsAccessToken ? decryptForUser(String(sc.vpsAccessToken), targetUid) : '';
    const localMissing = (!localUrl && Boolean(remoteUrl)) || (!localToken && Boolean(remoteToken));
    if (remoteTs > localTs || (localTs === 0 && localMissing)) {
      const applied = applyPersistedVpsConfig({
        ...(typeof sc.vpsServerUrl === 'string' ? { vpsServerUrl: remoteUrl } : {}),
        ...(typeof sc.vpsAccessToken === 'string' ? { vpsAccessToken: remoteToken } : {}),
        ...(typeof sc.vpsOffloadEnabled === 'boolean' ? { vpsOffloadEnabled: sc.vpsOffloadEnabled } : {}),
        vpsUpdatedAt: remoteTs || Date.now(),
      });
      setPlatformServerUrl(applied.vpsServerUrl);
      setVpsTokenInput(applied.vpsAccessToken);
      setVpsOffload(applied.vpsOffloadEnabled);
      setVpsMode(getVpsConnectionMode());
    }
  }, [
    userData?.secureApiConnection?.vpsServerUrl,
    userData?.secureApiConnection?.vpsAccessToken,
    userData?.secureApiConnection?.vpsOffloadEnabled,
    userData?.secureApiConnection?.vpsUpdatedAt,
    supportTargetUserId,
  ]);

  const handleToggleVpsOffload = (next: boolean) => {
    setVpsOffload(next);
    setVpsOffloadEnabled(next);
    setVpsMode(getVpsConnectionMode());
    void persistVpsConfigEverywhere({
      vpsServerUrl: platformServerUrl.trim(),
      vpsAccessToken: vpsTokenInput,
      vpsOffloadEnabled: next,
    });
    void fetchOutboundIp();
  };

  const handleClearVpsUrl = () => {
    setPlatformServerUrl('');
    setVpsTokenInput('');
    setVpsTelemetry(null);
    setVpsNeedsToken(false);
    void persistVpsConfigEverywhere({
      vpsServerUrl: '',
      vpsAccessToken: '',
      vpsOffloadEnabled: vpsOffload,
    });
    setServerSyncFeedback({
      ok: true,
      msg:
        lang === 'ar'
          ? 'ℹ️ تم فصل رابط الـ VPS المخصص؛ يعمل التطبيق الآن بالوضع التلقائي.'
          : 'ℹ️ Custom VPS link cleared; app reverted to automatic mode.',
    });
    void fetchOutboundIp();
  };

  const handleSaveAndTestServerUrl = async (targetUrl?: string) => {
    const candidate = (targetUrl ?? platformServerUrl).trim();
    if (!candidate) {
      handleClearVpsUrl();
      return;
    }

    const normalizedCandidate = normalizeServerBaseUrl(candidate);
    // Persist URL, sanitized token, and offload preference IMMEDIATELY (both localStorage & Firestore)
    // so the user's entered values stay saved even if the app closes or the probe temporarily fails.
    manualVpsSyncingRef.current = true;
    const saved = persistVpsConfigEverywhere({
      vpsServerUrl: normalizedCandidate || candidate,
      vpsAccessToken: vpsTokenInput,
      vpsOffloadEnabled: vpsOffload,
    });
    if (saved.vpsServerUrl) {
      setPlatformServerUrl(saved.vpsServerUrl);
    }
    setVpsTokenInput(saved.vpsAccessToken);

    setServerSyncing(true);
    setServerSyncFeedback(null);
    let res: Awaited<ReturnType<typeof testPlatformServerConnection>>;
    try {
      res = await testPlatformServerConnection(candidate, saved.vpsAccessToken);
    } finally {
      setServerSyncing(false);
      manualVpsSyncingRef.current = false;
    }

    if (res.ok) {
      if (res.normalizedUrl && res.normalizedUrl !== saved.vpsServerUrl) {
        manualVpsSyncingRef.current = true;
        try {
          persistVpsConfigEverywhere({
            vpsServerUrl: res.normalizedUrl,
            vpsAccessToken: saved.vpsAccessToken,
            vpsOffloadEnabled: vpsOffload,
          });
        } finally {
          manualVpsSyncingRef.current = false;
        }
      }
      lastAutoVerifiedKeyRef.current = `${res.normalizedUrl}|${saved.vpsAccessToken}`;
      setVpsNeedsToken(false);
      setPlatformServerUrl(res.normalizedUrl);
      setVpsMode(getVpsConnectionMode());
      setVpsTelemetry({
        uptimeSec: res.uptimeSec,
        memoryMb: res.memoryMb,
        autopilotActive: res.autopilotActive,
        botEnabled: res.botEnabled,
        telegramConfigured: res.telegramConfigured,
        whaleAlertsEnabled: res.whaleAlertsEnabled,
        outdatedServerBuild: res.outdatedServerBuild,
        serverMode: res.serverMode,
      });
      setServerSyncFeedback({
        ok: true,
        msg:
          lang === 'ar'
            ? `✅ تم ربط تطبيق الجوال بسيرفر الـ VPS (${res.normalizedUrl}) وحفظ بياناته بشكل دائم! يتم الآن تنفيذ جميع التحليلات، مسح السوق، وتداول البوت على السيرفر 24/7 بدلاً من موارد الهاتف.`
            : `✅ Linked to VPS (${res.normalizedUrl}) and saved persistently! All AI, market scanning & 24/7 bot execution now run on the VPS.`,
      });
      void fetchOutboundIp();
    } else {
      lastAutoVerifiedKeyRef.current = '';
      setVpsTelemetry(null);
      setVpsNeedsToken(Boolean(res.tokenRequired));
      setServerSyncFeedback({
        ok: false,
        msg:
          lang === 'ar'
            ? res.tokenRequired
              ? `🔐 السيرفر (${res.normalizedUrl || candidate}) يعمل ويرد، لكنه محمي برمز وصول (VPS_ACCESS_TOKEN). انسخ نفس القيمة الموجودة في ملف .env على السيرفر والصقها في خانة التوكن المحددة أعلاه ثم اضغط «حفظ وربط السيرفر».`
              : `⚠️ ${res.error || 'تعذر التحقق من رابط السيرفر.'} (تم الاحتفاظ بالبيانات المدخلة دون حذف)`
            : `⚠️ ${res.error || 'Failed to verify VPS server URL.'} (Your entered data remains saved.)`,
      });
    }
  };

  // Auto-verify already saved VPS link + token (including after Firestore hydration on fresh APK launch,
  // network reconnect, or resuming from background) when opening Security settings.
  useEffect(() => {
    let cancelled = false;

    const resolveOriginUrl = () =>
      typeof window !== 'undefined' &&
      window.location?.origin &&
      /^https?:\/\//i.test(window.location.origin) &&
      !window.location.origin.includes('localhost') &&
      !window.location.origin.includes('127.0.0.1')
        ? window.location.origin.replace(/\/+$/, '')
        : '';

    const runAutoVerify = async (force = false) => {
      if (manualVpsSyncingRef.current) return;
      const storedUrl = getStoredExplicitServerUrl();
      const storedToken = getVpsAccessToken();
      if (storedToken) {
        setVpsTokenInput(storedToken);
      }

      const targetUrl = storedUrl || resolveOriginUrl();
      if (!targetUrl) {
        lastAutoVerifiedKeyRef.current = '';
        return;
      }

      if (storedUrl) {
        setPlatformServerUrl(storedUrl);
      }

      const verifyKey = `${targetUrl}|${storedToken}`;
      if (!force && lastAutoVerifiedKeyRef.current === verifyKey) {
        return;
      }
      lastAutoVerifiedKeyRef.current = verifyKey;
      const seq = ++autoVerifySeqRef.current;

      const res = await testPlatformServerConnection(targetUrl, storedToken);
      if (cancelled || seq !== autoVerifySeqRef.current || manualVpsSyncingRef.current) return;
      setVpsMode(getVpsConnectionMode());
      if (res.ok) {
        setVpsNeedsToken(false);
        setVpsTelemetry({
          uptimeSec: res.uptimeSec,
          memoryMb: res.memoryMb,
          autopilotActive: res.autopilotActive,
          botEnabled: res.botEnabled,
          telegramConfigured: res.telegramConfigured,
          whaleAlertsEnabled: res.whaleAlertsEnabled,
          outdatedServerBuild: res.outdatedServerBuild,
          serverMode: res.serverMode,
        });
        if (storedUrl || res.tokenRequired) {
          setServerSyncFeedback({
            ok: true,
            msg:
              lang === 'ar'
                ? `✅ متصل حالياً بالسيرفر (${res.normalizedUrl}) مع تمرير التوكن بنجاح.`
                : `✅ Connected to server (${res.normalizedUrl}) with verified access token.`,
          });
        }
      } else if (storedUrl || res.tokenRequired) {
        lastAutoVerifiedKeyRef.current = '';
        setVpsTelemetry(null);
        setVpsNeedsToken(Boolean(res.tokenRequired));
        setServerSyncFeedback({
          ok: false,
          msg:
            lang === 'ar'
              ? res.tokenRequired
                ? `🔐 السيرفر (${res.normalizedUrl || targetUrl}) يعمل ويرد، لكنه يطلب رمز الوصول (VPS_ACCESS_TOKEN) الصحيح من ملف .env على السيرفر.`
                : `⚠️ ${res.error || 'تعذر التحقق من رابط السيرفر.'}`
              : `⚠️ ${res.error || 'Failed to verify VPS server URL.'}`,
        });
      }
    };

    void runAutoVerify(true);

    const onVpsHydrated = (ev: Event) => {
      if (manualVpsSyncingRef.current) return;
      const detail = (ev as CustomEvent)?.detail;
      const nextUrl =
        typeof detail?.vpsServerUrl === 'string'
          ? detail.vpsServerUrl
          : getStoredExplicitServerUrl();
      if (!nextUrl) {
        lastAutoVerifiedKeyRef.current = '';
        setVpsTelemetry(null);
        return;
      }
      void runAutoVerify(false);
    };
    const onOnline = () => {
      void runAutoVerify(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !lastAutoVerifiedKeyRef.current) {
        void runAutoVerify(true);
      }
    };

    const onAuthError = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const currentToken = getVpsAccessToken();
      if (detail && typeof detail.tokenUsed === 'string' && detail.tokenUsed !== currentToken) {
        return; // ignore stale response from before user updated token
      }
      lastAutoVerifiedKeyRef.current = '';
      setVpsNeedsToken(true);
      setServerSyncFeedback({
        ok: false,
        msg:
          lang === 'ar'
            ? '⚠️ السيرفر يرفض الطلبات لأن رمز الوصول (VPS_ACCESS_TOKEN) مفقود أو غير صحيح.'
            : '⚠️ Server rejected requests because VPS_ACCESS_TOKEN is missing or invalid.',
      });
    };
    const onAuthOk = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const currentToken = getVpsAccessToken();
      if (detail && typeof detail.tokenUsed === 'string' && detail.tokenUsed !== currentToken) {
        return;
      }
      setVpsNeedsToken(false);
      setServerSyncFeedback((prev) => {
        if (prev && !prev.ok && prev.msg.includes('VPS_ACCESS_TOKEN')) {
          return {
            ok: true,
            msg:
              lang === 'ar'
                ? '✅ تم التحقق من تمرير رمز الوصول (VPS_ACCESS_TOKEN) بنجاح.'
                : '✅ VPS access token verified successfully.',
          };
        }
        return prev;
      });
    };
    window.addEventListener(VPS_CONFIG_UPDATED_EVENT, onVpsHydrated);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('almoharif:vps-auth-error', onAuthError);
    window.addEventListener('almoharif:vps-auth-ok', onAuthOk);

    return () => {
      cancelled = true;
      window.removeEventListener(VPS_CONFIG_UPDATED_EVENT, onVpsHydrated);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('almoharif:vps-auth-error', onAuthError);
      window.removeEventListener('almoharif:vps-auth-ok', onAuthOk);
    };
  }, [lang]);

  // Sync profile values when userData or support target changes
  useEffect(() => {
    if (userData) {
      setDisplayName(
        userData.displayName ||
          (!supportTargetUserId ? auth.currentUser?.displayName : '') ||
          ''
      );
      setSelectedAvatar(userData.avatarId || 'sentinel');
    } else {
      setDisplayName(!supportTargetUserId ? auth.currentUser?.displayName || '' : '');
      setSelectedAvatar('sentinel');
    }
  }, [userData?.displayName, userData?.avatarId, supportTargetUserId]);

  useEffect(() => {
    setExchange(connection.exchange);
    setApiKey(connection.apiKey || '');
    setApiSecret(connection.apiSecret || '');
    setUseTestnet(connection.useTestnet === true);
    setIpWhitelisting(connection.ipWhitelisting);
    setWithdrawalDisabled(connection.withdrawalDisabled);
    setReadOnly(connection.readOnly);
    setTradingEnabled(connection.tradingEnabled);
    setTelegramBotToken(connection.telegramBotToken || '');
    setTelegramChatId(connection.telegramChatId || '');
  }, [
    supportTargetUserId,
    connection.exchange,
    connection.apiKey,
    connection.apiSecret,
    connection.useTestnet,
    connection.ipWhitelisting,
    connection.withdrawalDisabled,
    connection.readOnly,
    connection.tradingEnabled,
    connection.isConnected,
    connection.telegramBotToken,
    connection.telegramChatId,
  ]);

  const fetchOutboundIp = async () => {
    setLoadingIp(true);
    try {
      const res = await nativeApiFetch('/api/gateway/outbound-ip');
      if (res.ok) {
        const body = await res.json();
        if (body.success) {
          setServerOutboundIp(body.ip);
        } else {
          setServerOutboundIp('dynamic-pool');
        }
      } else {
        setServerOutboundIp('dynamic-pool');
      }
    } catch {
      setServerOutboundIp('dynamic-pool');
    } finally {
      setLoadingIp(false);
    }
  };

  useEffect(() => {
    fetchOutboundIp();
  }, []);

  // Security dynamic audit calculation variables
  const hasKeys = apiKey.trim() !== '' && apiSecret.trim() !== '';
  const isWithdrawalSafe = withdrawalDisabled; 
  const isIpConfigured = ipWhitelisting;

  let securityGrade: 'A+' | 'B' | 'F' | 'N/A' = 'N/A';
  if (hasKeys) {
    if (!isWithdrawalSafe) {
      securityGrade = 'F'; 
    } else if (isIpConfigured) {
      securityGrade = 'A+'; 
    } else {
      securityGrade = 'B'; 
    }
  }

  // Handle profile update
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSuccess(null);
    setProfileError(null);
    setUpdatingProfileState(true);

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setProfileError(lang === 'ar' ? 'يجب تسجيل الدخول أولاً' : 'You must be logged in');
      setUpdatingProfileState(false);
      return;
    }

    const targetUid = supportTargetUserId || currentUser.uid;
    try {
      // Only update Firebase Auth displayName when editing the signed-in user's own account
      if (!supportTargetUserId) {
        await updateProfile(currentUser, {
          displayName: displayName,
        });
      }

      // Update Firestore user document (own or subscriber target in Support Mode)
      const userDocRef = doc(db, 'users', targetUid);
      await updateDoc(userDocRef, {
        displayName: displayName,
        avatarId: selectedAvatar,
        updatedAt: Date.now()
      });

      setProfileSuccess(
        lang === 'ar' 
          ? (supportTargetUserId ? '🎉 تم تحديث ملف المشترك بنجاح!' : '🎉 تم تحديث الملف الشخصي بنجاح!') 
          : (supportTargetUserId ? '🎉 Subscriber profile updated!' : '🎉 Profile updated successfully!')
      );
    } catch (err: any) {
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
      }
      console.error('Failed to update profile:', err);
      setProfileError(err.message || 'Error occurred while updating profile');
    } finally {
      setUpdatingProfileState(false);
    }
  };

  // Handle password update
  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecuritySuccess(null);
    setSecurityError(null);

    if (supportTargetUserId) {
      setSecurityError(
        lang === 'ar'
          ? '⚠️ لا يمكن تغيير كلمة مرور المشترك مباشرة من وضع التحكم. يمكن للمشترك استعادتها من شاشة تسجيل الدخول.'
          : '⚠️ Subscriber password cannot be changed from Support Mode.'
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setSecurityError(
        lang === 'ar' 
          ? '❌ كلمات المرور غير متطابقة!' 
          : '❌ Passwords do not match!'
      );
      return;
    }

    if (newPassword.length < 6) {
      setSecurityError(
        lang === 'ar' 
          ? '❌ يجب أن تكون كلمة المرور ٦ أحرف على الأقل' 
          : '❌ Password must be at least 6 characters'
      );
      return;
    }

    setUpdatingPasswordState(true);
    const currentUser = auth.currentUser;

    if (!currentUser) {
      setSecurityError(lang === 'ar' ? 'يجب تسجيل الدخول أولاً' : 'You must be logged in');
      setUpdatingPasswordState(false);
      return;
    }

    try {
      await updatePassword(currentUser, newPassword);
      setSecuritySuccess(
        lang === 'ar' 
          ? '🔒 تم تغيير كلمة المرور بنجاح! يرجى استخدامها في تسجيل الدخول القادم.' 
          : '🔒 Password changed successfully! Use it for your next sign in.'
      );
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      console.error('Failed to change password:', err);
      let msg = err.message || 'Error updating password';
      if (err.code === 'auth/requires-recent-login') {
        msg = lang === 'ar'
          ? '🔒 لدواعي الأمان، يتطلب هذا الإجراء تسجيل دخول حديث. يرجى تسجيل الخروج والعودة مجدداً لتغيير كلمة المرور.'
          : '🔒 For security reasons, this action requires a recent login. Please log out and sign in again to update password.';
      }
      setSecurityError(msg);
    } finally {
      setUpdatingPasswordState(false);
    }
  };

  // Handle saving credentials with security check
  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setFeedback(null);

    const trimmedKey = apiKey.trim();
    const trimmedSecret = apiSecret.trim();

    if (!trimmedKey || !trimmedSecret) {
      setTesting(false);
      setFeedback(
        lang === 'ar'
          ? '⚠️ يرجى إدخال مفتاح الـ API والرمز السري (Secret Key) أولاً.'
          : '⚠️ Please enter both API Key and Secret Key first.'
      );
      return;
    }

    if (!withdrawalDisabled) {
      setTesting(false);
      setFeedback(
        lang === 'ar'
          ? '⚠️ تحذير خطير للغاية! السحب مُمكّن! يرجى تعطيل صلاحيات السحب (Withdrawal) فوراً من المنصة لحماية رأس مالك.'
          : '⚠️ CRITICAL RISK: Withdrawal permissions are enabled! Turn off withdrawals in Binance console.'
      );
      onUpdateConnection({ isConnected: false });
      return;
    }

    try {
      const response = await nativeApiFetch('/api/gateway/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: trimmedKey,
          apiSecret: trimmedSecret,
          passphrase: passphrase.trim() || undefined,
          useTestnet,
          exchange,
          forceRefresh: true,
        }),
      });

      const rawText = await response.text().catch(() => '');
      let resData: any = {};
      try {
        resData = rawText ? JSON.parse(rawText) : {};
      } catch {
        resData = { success: false, error: rawText.slice(0, 120) };
      }
      setTesting(false);

      const exchangeDisplayName = exchange === 'Bybit' ? (lang === 'ar' ? 'باي بيت (Bybit)' : 'Bybit')
        : exchange === 'OKX' ? (lang === 'ar' ? 'أو كي إكس (OKX)' : 'OKX')
        : (lang === 'ar' ? 'بينانس (Binance)' : 'Binance');

      if (response.ok && resData.success) {
        const activeBalances = Array.isArray(resData.balances)
          ? resData.balances
              .filter((b: any) => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0)
              .map((b: any) => `${b.asset}: ${parseFloat(b.free).toFixed(3)}`)
              .slice(0, 4)
              .join(', ')
          : '';

        const balancesNote = activeBalances
          ? (lang === 'ar' ? ` الأرصدة المسترجعة: ${activeBalances}` : ` Balances: ${activeBalances}`)
          : '';

        const updatedPayload: Partial<ApiConnection> = {
          exchange,
          apiKey: trimmedKey,
          apiSecret: trimmedSecret,
          passphrase: passphrase.trim() || undefined,
          ipWhitelisting,
          withdrawalDisabled,
          readOnly,
          tradingEnabled,
          isConnected: true,
          useTestnet,
          lastTested: Date.now(),
        };
        onUpdateConnection(updatedPayload);

        // Persist encrypted credentials immediately to Firestore in background (dot-notation preserves VPS link fields)
        const targetUid = supportTargetUserId || auth.currentUser?.uid;
        if (targetUid) {
          const nowTs = Date.now();
          void updateDoc(doc(db, 'users', targetUid), {
            'secureApiConnection.exchange': exchange,
            'secureApiConnection.apiKey': encryptForUser(trimmedKey, targetUid),
            'secureApiConnection.apiSecret': encryptForUser(trimmedSecret, targetUid),
            'secureApiConnection.ipWhitelisting': ipWhitelisting,
            'secureApiConnection.withdrawalDisabled': withdrawalDisabled,
            'secureApiConnection.readOnly': readOnly,
            'secureApiConnection.tradingEnabled': tradingEnabled,
            'secureApiConnection.isConnected': true,
            'secureApiConnection.useTestnet': useTestnet,
            'secureApiConnection.lastTested': nowTs,
            'secureApiConnection.updatedByDeviceId': getDeviceId(),
            updatedAt: nowTs,
          }).catch((cloudErr) => {
            console.warn('[SecurityManager] Immediate cloud API save skipped:', cloudErr);
          });
        }

        setFeedback(
          lang === 'ar'
            ? `✅ تم التحقق من المفاتيح وحفظها وربط حساب ${exchangeDisplayName} بنجاح! الاتصال (${useTestnet ? 'تجريبية Testnet' : 'حقيقية Live'}) قائم ومؤمن.${balancesNote}`
            : `✅ Verified, saved, and linked ${exchange} (${useTestnet ? 'Testnet' : 'Live'}) API successfully!${balancesNote}`
        );
      } else {
        const isVpsOrTransient =
          Boolean(resData?.tokenRequired) ||
          Boolean(resData?.vpsUnreachable) ||
          Boolean(resData?.rateLimited) ||
          response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504;

        onUpdateConnection({
          exchange,
          apiKey: trimmedKey,
          apiSecret: trimmedSecret,
          passphrase: passphrase.trim() || undefined,
          ipWhitelisting,
          withdrawalDisabled,
          readOnly,
          tradingEnabled,
          isConnected: isVpsOrTransient ? Boolean(connection.isConnected) : false,
          useTestnet,
          lastTested: Date.now(),
        });

        setFeedback(
          resData?.tokenRequired
            ? (lang === 'ar'
                ? '⚠️ تم حفظ المفاتيح، لكن السيرفر يطلب رمز الوصول (VPS_ACCESS_TOKEN) الصحيح أولاً. أدخل التوكن في خانة ربط الـ VPS بالأسفل ثم أعد الفحص.'
                : '⚠️ Keys saved, but server requires a valid VPS_ACCESS_TOKEN first. Enter the token in the VPS Link section below and re-test.')
            : (lang === 'ar'
                ? `⚠️ تم حفظ المفاتيح محلياً، ولكن تعذر التحقق من منصة ${exchangeDisplayName}: ${resData.error || `HTTP ${response.status}`}`
                : `⚠️ Credentials saved locally, but ${exchange} verification failed: ${resData.error || `HTTP ${response.status}`}`)
        );
      }
    } catch (err: any) {
      setTesting(false);
      onUpdateConnection({
        exchange,
        apiKey: trimmedKey,
        apiSecret: trimmedSecret,
        passphrase: passphrase.trim() || undefined,
        ipWhitelisting,
        withdrawalDisabled,
        readOnly,
        tradingEnabled,
        isConnected: Boolean(connection.isConnected),
        useTestnet,
        lastTested: Date.now(),
      });
      setFeedback(
        lang === 'ar'
          ? `❌ تعذر الاتصال ببوابة التداول (${err?.message || 'تحقق من الإنترنت'}). يرجى التأكد من اتصال الشبكة والمحاولة مجدداً.`
          : `❌ Unable to reach exchange gateway (${err?.message || 'Check internet'}). Please check connection and try again.`
      );
    }
  };

  // Handle saving Telegram Bot & Chat configurations
  const handleSaveTelegram = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanToken = telegramBotToken.trim();
    const cleanChatId = telegramChatId.trim();
    onUpdateConnection({
      telegramBotToken: cleanToken,
      telegramChatId: cleanChatId,
    });
    if (!cleanToken || !cleanChatId) {
      setTelegramFeedback(
        lang === 'ar'
          ? '⚠️ تم الحفظ محلياً، لكن يرجى إدخال التوكن و Chat ID لتفعيل إشعارات السيرفر 24/7.'
          : '⚠️ Saved locally, but enter both Bot Token and Chat ID to activate 24/7 VPS alerts.'
      );
      return;
    }
    try {
      const syncRes = await nativeApiFetch('/api/autopilot/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramBotToken: cleanToken,
          telegramChatId: cleanChatId,
          lang: lang === 'en' ? 'en' : 'ar',
        }),
      });
      const syncData = await syncRes.json().catch(() => ({}));
      if (syncRes.ok && syncData?.success && !syncData?.nativeMode) {
        setTelegramFeedback(
          lang === 'ar'
            ? '✅ تم حفظ إعدادات تليجرام ومزامنتها مباشرة مع السيرفر 24/7! ستصلك الإشعارات حتى والجوال مغلق.'
            : '✅ Telegram settings saved and synced to the 24/7 VPS server! Alerts will arrive even when your phone is off.'
        );
      } else if (syncRes.status === 404 || syncData?.routeMissing) {
        // Older VPS build: fall back to /api/autopilot/sync if Binance keys are linked
        const hasKeys = Boolean(connection.apiKey && connection.apiSecret && connection.isConnected);
        if (hasKeys) {
          await nativeApiFetch('/api/autopilot/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              enabled: true,
              apiKey: connection.apiKey,
              apiSecret: connection.apiSecret,
              useTestnet: connection.useTestnet === true,
              exchange: connection.exchange || 'Binance',
              telegramBotToken: cleanToken,
              telegramChatId: cleanChatId,
            }),
          }).catch(() => {});
        }
        setTelegramFeedback(
          lang === 'ar'
            ? '⚠️ تم حفظ بيانات تليجرام، لكن سيرفر الـ VPS يعمل بنسخة قديمة ولا يدعم المزامنة المستقلة بعد. يرجى تحديث وبناء السيرفر وإعادة تشغيل PM2 لتفعيل الإشعارات 24/7.'
            : '⚠️ Telegram credentials saved, but your VPS is running an older server build without standalone Telegram sync. Update, rebuild, and restart PM2 on your VPS for 24/7 alerts.'
        );
      } else if (syncRes.status === 401 || syncData?.tokenRequired) {
        setTelegramFeedback(
          lang === 'ar'
            ? '⚠️ تم الحفظ محلياً وسحابياً، لكن السيرفر رفض المزامنة بسبب خطأ في رمز الوصول (VPS_ACCESS_TOKEN). راجع تبويب السيرفر.'
            : '⚠️ Saved locally/cloud, but the VPS rejected sync due to an invalid VPS_ACCESS_TOKEN.'
        );
      } else {
        setTelegramFeedback(
          lang === 'ar'
            ? '✅ تم حفظ إعدادات تليجرام، لكن تأكد من ربط السيرفر الـ VPS وتوكن الوصول لتعمل 24/7 والجوال مغلق.'
            : '✅ Telegram settings saved, but verify your VPS link and access token for 24/7 offline alerts.'
        );
      }
    } catch {
      setTelegramFeedback(
        lang === 'ar'
          ? '✅ تم حفظ إعدادات تليجرام محلياً وسحابياً (تعذرت المزامنة الفورية مع الـ VPS — سيتم إعادة المحاولة تلقائياً).'
          : '✅ Telegram settings saved locally/cloud (instant VPS sync failed — will retry automatically).'
      );
    }
  };

  // Dispatch a secure test telegram notification through backend gateway
  const handleTestTelegram = async () => {
    const cleanToken = telegramBotToken.trim();
    const cleanChatId = telegramChatId.trim();
    if (!cleanToken || !cleanChatId) {
      setTelegramFeedback(
        lang === 'ar'
          ? '⚠️ يرجى تزويد بوت تليجرام ومعرف المستخدم (Chat ID) أولاً لبدء الفحص.'
          : '⚠️ Please supply Bot Token and Chat ID to initiate the check.'
      );
      return;
    }

    setTelegramTesting(true);
    setTelegramFeedback(null);

    try {
      const messageText = lang === 'ar'
        ? `🔔 <b>بوابة أمان التداول الهجين (Hamza Al-Moharif Emergency Portal)</b>\n\n✅ تم تفعيل اتصال البوت وتأمينه بنجاح!\n⏱️ تفاصيل الإرسال: <code>${new Date().toISOString()}</code>\n🔒 نظام الحماية: <b>نشط ويعمل بالكامل</b>`
        : `🔔 <b>Hybrid Bot Security Portal (Hamza Al-Moharif Emergency Portal)</b>\n\n✅ Bot connection has been initialized and secured successfully!\n⏱️ Dispatch time: <code>${new Date().toISOString()}</code>\n🔒 Protection Shield: <b>ACTIVE & FUNCTIONAL</b>`;

      const response = await nativeApiFetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botToken: cleanToken,
          chatId: cleanChatId,
          message: messageText
        })
      });

      const resData = await response.json();
      setTelegramTesting(false);

      if (response.ok && resData.success) {
        // Persist verified credentials to the 24/7 VPS server immediately
        onUpdateConnection({
          telegramBotToken: cleanToken,
          telegramChatId: cleanChatId,
        });
        nativeApiFetch('/api/autopilot/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telegramBotToken: cleanToken,
            telegramChatId: cleanChatId,
            lang: lang === 'en' ? 'en' : 'ar',
          }),
        }).catch(() => {});
        setTelegramFeedback(
          lang === 'ar'
            ? '🚀 رائع! تم إرسال رسالة الاختبار وحفظها على السيرفر 24/7. تحقق من هاتفك!'
            : '🚀 Outstanding! Test message sent and synced to the 24/7 server. Check your Telegram app!'
        );
      } else {
        setTelegramFeedback(
          lang === 'ar'
            ? `❌ فشل الارتباط: ${resData.error || 'يرجى التحقق من صحة التوكين والآي دي المكتوبين.'}`
            : `❌ Connection Rejected: ${resData.error || 'Please double-check your bot token and chat ID.'}`
        );
      }
    } catch (err: any) {
      setTelegramTesting(false);
      setTelegramFeedback(
        lang === 'ar'
          ? `❌ خطأ في الاتصال بالخادم: ${err.message}`
          : `❌ Server gateway error: ${err.message}`
      );
    }
  };

  // Trigger Diagnostic Check to run full endpoint audit and check Spot & Futures compliance
  const handleRunDiagnostics = async () => {
    if (!apiKey || !apiSecret) {
      setDiagnosticError(
        lang === 'ar'
          ? '⚠️ يرجى تزويد مفاتيح الـ API والـ Secret أولاً لبدء الفحص التشخيصي.'
          : '⚠️ Please supply API Key and Secret first to initiate diagnostics.'
      );
      return;
    }

    setDiagnosing(true);
    setDiagnosticError(null);
    setDiagnosticData(null);

    try {
      const response = await nativeApiFetch('/api/gateway/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey, apiSecret })
      });

      const resData = await response.json();
      if (response.ok && resData.success) {
        setDiagnosticData(resData);
      } else {
        setDiagnosticError(resData.error || `HTTP REST rejection error code: ${response.status}`);
        setDiagnosticData(resData); 
      }
    } catch (err: any) {
      setDiagnosticError(err.message || 'Fatal network crash or CORS policy blocking the fetch connection.');
    } finally {
      setDiagnosing(false);
    }
  };

  const activeAvatarInfo = PRESET_AVATARS.find(a => a.id === selectedAvatar) || PRESET_AVATARS[0];
  const AvatarIcon = activeAvatarInfo.icon;

  return (
    <div className="max-w-6xl mx-auto space-y-6" id="saas-settings-dashboard" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Header Info */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col md:flex-row items-center justify-between gap-6 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-500/5 rounded-full blur-3xl pointer-events-none"></div>
        <div className="flex items-center gap-4 relative z-10 w-full md:w-auto">
          <div className={`w-16 h-16 rounded-full border-2 border-indigo-500/30 flex items-center justify-center shrink-0 ${activeAvatarInfo.color}`}>
            <AvatarIcon className="w-8 h-8" />
          </div>
          <div className="text-right sm:text-left">
            <h2 className="text-lg font-black text-slate-100 flex items-center gap-2">
              <span>{displayName || (lang === 'ar' ? 'عضو حمزه المحترف' : 'Hamza Al-Moharif Member')}</span>
              {!supportTargetUserId && isPrimaryOwnerUser(auth.currentUser) && (
                <span className="text-[10px] bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 px-2 py-0.5 rounded-full font-black">
                  {lang === 'ar' ? '👑 المالك' : '👑 OWNER'}
                </span>
              )}
              {supportTargetUserId && (
                <span className="text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-full font-black">
                  {lang === 'ar' ? '🛠️ وضع إصلاح حساب المشترك' : '🛠️ Support Mode'}
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-1 font-mono flex items-center gap-1.5 justify-center sm:justify-start">
              <Mail className="w-3.5 h-3.5 text-slate-500" />
              <span>{supportTargetUserId ? (userData?.email || supportTargetUserId) : (auth.currentUser?.email || (userData?.email || 'N/A'))}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 w-full md:w-auto justify-end">
          <div className="text-right">
            <span className="text-[10px] text-slate-400 uppercase tracking-widest block font-bold">
              {lang === 'ar' ? 'مستوى أمان الربط' : 'API Connection Safety'}
            </span>
            <div className="flex items-center gap-1.5 mt-1 justify-end">
              <span className={`text-xs font-black px-2.5 py-1 rounded ${
                securityGrade === 'A+' ? 'bg-emerald-500/10 text-emerald-400' :
                securityGrade === 'B' ? 'bg-indigo-500/10 text-indigo-400' :
                securityGrade === 'F' ? 'bg-rose-500/10 text-rose-400' : 'bg-slate-800 text-slate-400'
              }`}>
                {securityGrade}
              </span>
              <span className="text-xs text-slate-300 font-bold">
                {securityGrade === 'A+' ? (lang === 'ar' ? 'حصين ومثالي' : 'Ultra Secure') :
                 securityGrade === 'B' ? (lang === 'ar' ? 'مؤمن وقابل للتحسين' : 'Secure (Improveable)') :
                 securityGrade === 'F' ? (lang === 'ar' ? 'مخاطرة عالية' : 'High Risk') : (lang === 'ar' ? 'غير مربوط' : 'Not Connected')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Main SaaS Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        
        {/* Sidebar Nav */}
        <div className="lg:col-span-1 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-1.5 self-start shadow-md">
          <button
            onClick={() => setActiveSubTab('profile')}
            className={`w-full px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-bold transition-all ${
              activeSubTab === 'profile' 
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/15' 
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            <User className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'الملف الشخصي' : 'Profile Settings'}</span>
          </button>

          <button
            onClick={() => setActiveSubTab('security')}
            className={`w-full px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-bold transition-all ${
              activeSubTab === 'security' 
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/15' 
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'كلمة المرور والأمان' : 'Security & Password'}</span>
          </button>

          <button
            onClick={() => setActiveSubTab('credentials')}
            className={`w-full px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-bold transition-all ${
              activeSubTab === 'credentials' 
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/15' 
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'مفاتيح التداول (Binance)' : 'Binance API Keys'}</span>
          </button>

          <button
            onClick={() => setActiveSubTab('telegram')}
            className={`w-full px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-bold transition-all ${
              activeSubTab === 'telegram' 
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/15' 
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'إشعارات تليجرام' : 'Telegram Alerts'}</span>
          </button>
        </div>

        {/* Dynamic Display Panel */}
        <div className="lg:col-span-3 bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-md min-h-[480px] flex flex-col justify-between">
          
          {/* TAB 1: PROFILE SETTINGS */}
          {activeSubTab === 'profile' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2 pb-2 border-b border-slate-800">
                  <User className="w-5 h-5 text-indigo-400" />
                  <span>{lang === 'ar' ? 'تعديل الملف الشخصي' : 'Personal Profile Settings'}</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {lang === 'ar' ? 'قم بتعديل اسمك المكتوب واختيار أيقونة مستخدم مخصصة تليق بك.' : 'Manage your displayed identity and visual crypto avatar across the workspace.'}
                </p>
              </div>

              <form onSubmit={handleUpdateProfile} className="space-y-6">
                {/* Avatar Selection Grid */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-3">
                    {lang === 'ar' ? 'اختر أيقونة المستخدم المخصصة:' : 'Choose Custom Crypto Avatar:'}
                  </label>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                    {PRESET_AVATARS.map((av) => {
                      const AvIcon = av.icon;
                      const isSelected = selectedAvatar === av.id;
                      return (
                        <button
                          key={av.id}
                          type="button"
                          onClick={() => setSelectedAvatar(av.id)}
                          className={`p-3 rounded-xl border flex flex-col items-center gap-2 transition cursor-pointer ${
                            isSelected 
                              ? 'bg-indigo-600/15 border-indigo-500 text-indigo-400 shadow-md ring-1 ring-indigo-500/20' 
                              : 'bg-slate-950/40 border-slate-800 text-slate-400 hover:bg-slate-950/80 hover:text-slate-200'
                          }`}
                        >
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 border ${av.color}`}>
                            <AvIcon className="w-5 h-5" />
                          </div>
                          <span className="text-[10px] font-bold">{av.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Display Name Input */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      {lang === 'ar' ? 'اسم المستخدم المعروض' : 'Display Name'}
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={lang === 'ar' ? 'أدخل اسمك المفضل' : 'e.g. Hamza Al-Amri'}
                      className="w-full bg-slate-950 text-slate-200 text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      {lang === 'ar' ? 'البريد الإلكتروني (غير قابل للتغيير)' : 'Email Address (Read-only)'}
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        disabled
                        value={supportTargetUserId ? (userData?.email || supportTargetUserId) : (auth.currentUser?.email || userData?.email || 'N/A')}
                        className="w-full bg-slate-950/50 text-slate-500 text-xs px-3 py-2.5 border border-slate-850 rounded-lg focus:outline-none cursor-not-allowed select-none"
                      />
                      <div className="absolute inset-y-0 right-3 flex items-center">
                        <span className="text-[9px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full font-bold">
                          {lang === 'ar' ? '✓ حساب موثق' : '✓ Verified'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {profileSuccess && (
                  <div className="text-emerald-400 text-xs font-bold p-3 bg-emerald-500/5 rounded-xl border border-emerald-500/10">
                    {profileSuccess}
                  </div>
                )}

                {profileError && (
                  <div className="text-rose-400 text-xs font-bold p-3 bg-rose-500/5 rounded-xl border border-rose-500/10">
                    {profileError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={updatingProfileState}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold rounded-xl transition flex items-center gap-2 self-start cursor-pointer shadow-lg"
                >
                  {updatingProfileState ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{lang === 'ar' ? 'حفظ التغييرات الشخصية' : 'Save Profile Changes'}</span>
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: PLATFORM SECURITY */}
          {activeSubTab === 'security' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2 pb-2 border-b border-slate-800">
                  <Lock className="w-5 h-5 text-indigo-400" />
                  <span>{lang === 'ar' ? 'الأمان وتغيير كلمة المرور' : 'Platform Security & Password'}</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {lang === 'ar' ? 'لتغيير كلمة مرور حسابك، أدخل كلمة المرور الجديدة وقم بتأكيدها.' : 'Secure your account by rotating passwords regularly.'}
                </p>
                {supportTargetUserId && (
                  <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
                    {lang === 'ar'
                      ? '🛠️ تغيير كلمة المرور معطّل أثناء وضع التحكم في حساب المشترك لحماية حسابك وحساب المشترك.'
                      : '🛠️ Password editing is disabled during Subscriber Support Mode.'}
                  </div>
                )}
              </div>

              <form onSubmit={handleUpdatePassword} className="space-y-4 max-w-lg">
                {/* New Password */}
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">
                    {lang === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPass ? 'text' : 'password'}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full bg-slate-950 text-slate-200 text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPass(!showNewPass)}
                      className="absolute inset-y-0 right-3 flex items-center text-slate-500 hover:text-slate-300 transition"
                    >
                      {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Confirm Password */}
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">
                    {lang === 'ar' ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPass ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full bg-slate-950 text-slate-200 text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPass(!showConfirmPass)}
                      className="absolute inset-y-0 right-3 flex items-center text-slate-500 hover:text-slate-300 transition"
                    >
                      {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {securitySuccess && (
                  <div className="text-emerald-400 text-xs font-bold p-3 bg-emerald-500/5 rounded-xl border border-emerald-500/10 leading-relaxed">
                    {securitySuccess}
                  </div>
                )}

                {securityError && (
                  <div className="text-rose-400 text-xs font-bold p-3 bg-rose-500/5 rounded-xl border border-rose-500/10 leading-relaxed">
                    {securityError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={updatingPasswordState}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer shadow-lg"
                >
                  {updatingPasswordState ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                  <span>{lang === 'ar' ? 'تغيير كلمة المرور' : 'Update Security Password'}</span>
                </button>
              </form>
            </div>
          )}

          {/* TAB 3: BINANCE API CREDENTIALS */}
          {activeSubTab === 'credentials' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-indigo-400" />
                  <span>{d.apiVault}</span>
                </h3>
                <Shield className="w-5 h-5 text-indigo-500 shrink-0" />
              </div>

              {onToggleLiveTrading && (
                <div
                  className={`rounded-xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isLiveTrading && connection.isConnected
                      ? 'bg-emerald-950/25 border-emerald-500/35'
                      : 'bg-amber-950/20 border-amber-500/35'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-xs font-black flex items-center gap-2 text-slate-100">
                      <Zap className={`w-4 h-4 ${isLiveTrading && connection.isConnected ? 'text-emerald-400 animate-pulse' : 'text-amber-400'}`} />
                      <span>
                        {isLiveTrading && connection.isConnected
                          ? (lang === 'ar' ? 'الوضع الحالي: التداول الحقيقي نشط ⚡' : 'Current Mode: Live Trading Active ⚡')
                          : connection.isConnected
                            ? (lang === 'ar' ? 'الوضع الحالي: الوضع التجريبي الآمن 🧪' : 'Current Mode: Safe Paper Trading 🧪')
                            : (lang === 'ar' ? 'الوضع الحالي: وضع المحاكاة (غير مربوط) 🧪' : 'Current Mode: Demo Mode (Unlinked) 🧪')}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {connection.isConnected
                        ? (isLiveTrading
                            ? (lang === 'ar' ? 'تُنفذ الصفقات وتُزامن الأرصدة مباشرة من حسابك في المنصة.' : 'Orders & balances sync directly with your live exchange account.')
                            : (lang === 'ar' ? 'مفاتيح الـ API مربوطة وجاهزة — يمكنك تفعيل التداول الحقيقي بضغطة زر.' : 'API keys are linked & ready — switch to Live Trading with one click.'))
                        : connection.apiKey && connection.apiSecret
                          ? (lang === 'ar' ? 'مفاتيح الـ API محفوظة وتنتظر تأكيد الربط — اضغط "تفعيل التداول الحقيقي" لإعادة فحصها وتنشيطها فوراً.' : 'API keys are saved and awaiting verification — click "Activate Live Trading" to verify & connect.')
                          : (lang === 'ar' ? 'اربط مفاتيح الـ API أدناه ثم فعّل التداول الحقيقي.' : 'Link your API keys below to enable Live Trading.')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleLiveTrading(!(Boolean(isLiveTrading) && Boolean(connection.isConnected)))}
                    className={`px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer shrink-0 shadow-md active:scale-95 ${
                      isLiveTrading && connection.isConnected
                        ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    }`}
                  >
                    {isLiveTrading && connection.isConnected
                      ? (lang === 'ar' ? 'التبديل للوضع التجريبي 🧪' : 'Switch to Paper Mode 🧪')
                      : (lang === 'ar' ? 'تفعيل التداول الحقيقي ⚡' : 'Activate Live Trading ⚡')}
                  </button>
                </div>
              )}

              {/* Extreme Warning Area */}
              <div className="bg-rose-950/25 border border-rose-900/40 rounded-xl p-4" id="critical-withdrawal-warn">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-bold text-rose-400 uppercase">{d.apiWarn}</h4>
                    <ul className="text-xs text-slate-300 space-y-1 list-disc list-inside">
                      <li>{d.warn1}</li>
                      <li>{d.warn2}</li>
                      <li>{d.warn3}</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Collapsible Connection Guide */}
              <div className="bg-slate-950/40 border border-slate-800/80 rounded-xl overflow-hidden" id="binance-api-technical-guide">
                <button
                  type="button"
                  onClick={() => setShowGuide(prev => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-800/40 transition-colors cursor-pointer select-none"
                >
                  <div className="flex items-center gap-2.5">
                    <BookOpen className="w-4 h-4 text-indigo-400 shrink-0" />
                    <span className="text-xs font-bold text-slate-200">
                      {lang === 'ar' ? '📖 دليل الربط واستخراج صلاحيات التداول والمود الحقيقي' : '📖 Connection Guide: Spot & Futures API Permission Settings'}
                    </span>
                  </div>
                  {showGuide ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </button>

                {showGuide && (
                  <div className="p-4 border-t border-slate-850 bg-slate-900/10 space-y-4" style={{ direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs text-slate-300 leading-normal">
                      <div className="space-y-2 pb-4 border-b lg:border-b-0 lg:border-l border-slate-800 lg:pl-5">
                        <strong className="text-indigo-400 block font-bold">🇸🇦 إرشادات بينانس (بالعربية)</strong>
                        <p className="text-[11px] leading-relaxed">
                          ١. ادخل لحسابك في <strong>Binance</strong> وافتح صفحة <strong>إدارة الـ API</strong>.<br />
                          ٢. أنشئ مفتاحاً جديداً (منشأ بواسطة النظام) باسم <code className="bg-slate-950 px-1 py-0.5 rounded font-mono text-indigo-400">Hamza Trade Bot</code>.<br />
                          ٣. اضغط على <strong>تعديل القيود (Edit Restrictions)</strong> ونفذ الآتي:<br />
                          - تفعيل <strong>قراءة الأرصدة (Enable Reading)</strong>.<br />
                          - تفعيل <strong>التداول الفوري والمارجن (Enable Spot & Margin Trading)</strong>.<br />
                          - تفعيل <strong>عقود الفيوتشرز (Enable Futures)</strong> للعمل بالكامل عقود آجلة.<br />
                          - 🚫 <strong>حظر خيار السحب تماماً (Enable Withdrawals يجب أن يكون موصداً بالكامل)</strong>.<br />
                          ٤. انسخ المفتاحين والزقهما في الحقول المخصصة.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <strong className="text-indigo-400 block font-bold">🇬🇧 Binance Steps (English)</strong>
                        <p className="text-[11px] leading-relaxed">
                          1. Login to <strong>Binance</strong>, head to account safety, and open <strong>API Management</strong>.<br />
                          2. Generate a system-generated API key pair named <code className="bg-slate-950 px-1 py-0.5 rounded font-mono text-indigo-400">Hamza Trade Bot</code>.<br />
                          3. Set constraints inside Binance console:<br />
                          - Check <strong>"Enable Reading"</strong>.<br />
                          - Check <strong>"Enable Spot & Margin Trading"</strong>.<br />
                          - Check <strong>"Enable Futures"</strong> for futures trading loops.<br />
                          - 🚫 <strong>Do NOT check "Enable Withdrawals" (Withdrawals must stay strictly disabled!)</strong>.<br />
                          4. Copy the API Key and Secret and paste them below.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Config Forms Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Form panel */}
                <div>
                  <form onSubmit={handleSaveAndTest} className="space-y-4">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">{d.exchange}</label>
                      <select
                        value={exchange}
                        onChange={(e) => setExchange(e.target.value as any)}
                        className="w-full bg-slate-950 text-slate-100 text-xs px-3 py-2 border border-slate-800 rounded-lg focus:outline-none"
                      >
                        <option value="Binance">Binance (بينانس)</option>
                        <option value="Bybit">Bybit (باي بيت)</option>
                        <option value="OKX">OKX (أو كيه إكس)</option>
                        <option value="KuCoin">KuCoin (كوكوين)</option>
                        <option value="Gate.io">Gate.io (جيت آي أو)</option>
                        <option value="Bitget">Bitget (بيت جيت)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">
                        {lang === 'ar' ? 'بيئة تداول الحساب' : 'Target Network Mode'}
                      </label>
                      <select
                        value={useTestnet ? 'testnet' : 'mainnet'}
                        onChange={(e) => setUseTestnet(e.target.value === 'testnet')}
                        className="w-full bg-slate-950 text-indigo-400 text-xs px-3 py-2 border border-slate-800 rounded-lg focus:outline-none font-bold"
                      >
                        <option value="testnet">{exchange} Testnet (تجريبي أموال وهمية آمنة)</option>
                        <option value="mainnet">{exchange} Live Mainnet (تداول حقيقي في محفظتك)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">{d.apiKey}</label>
                      <input
                        type="text"
                        required
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="e.g. bG9jYWxob3N0YXBp..."
                        className="w-full bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">{d.apiSecret}</label>
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={apiSecret}
                        onChange={(e) => setApiSecret(e.target.value)}
                        placeholder="••••••••••••••••••••••••••••••••••••"
                        className="w-full bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    {(exchange === 'OKX' || exchange === 'KuCoin' || exchange === 'Bitget') && (
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">
                          {lang === 'ar' ? 'كلمة مرور الـ API (Passphrase)' : 'API Passphrase'}
                        </label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={passphrase}
                          onChange={(e) => setPassphrase(e.target.value)}
                          placeholder="Passphrase"
                          className="w-full bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    )}

                    {feedback && (
                      <div className="text-xs leading-relaxed p-3 rounded-lg border bg-slate-950 border-slate-800 text-indigo-300">
                        {feedback}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={testing}
                      className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 rounded-xl text-white text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer shadow-lg"
                    >
                      {testing ? <RefreshCw className="w-4 h-4 animate-spin" /> : null}
                      <span>{d.saveApiKeys}</span>
                    </button>
                  </form>
                </div>

                {/* Audit Checkbox panel */}
                <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/60 flex flex-col justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-slate-300 mb-4 block uppercase border-b border-slate-800 pb-1.5">
                      {lang === 'ar' ? 'فحص صلاحيات القيود (Auditing Permissions)' : 'Authorization Scopes Audit'}
                    </h4>

                    <div className="space-y-4">
                      {/* Withdrawal checkbox */}
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          id="withdraw_chk"
                          checked={!withdrawalDisabled}
                          onChange={(e) => setWithdrawalDisabled(!e.target.checked)}
                          className="w-4 h-4 text-rose-600 bg-slate-950 rounded border-slate-800 focus:ring-rose-500 mt-0.5"
                        />
                        <div>
                          <label htmlFor="withdraw_chk" className="text-xs font-bold text-slate-200 select-none flex items-center gap-1.5">
                            {lang === 'ar' ? 'تمكين خيار السحب المالي (Withdrawal)' : 'Enable Withdrawals'}
                            <span className="text-[8px] bg-rose-900/50 text-rose-400 px-1 py-0.5 rounded font-bold">⚠️ خطر جداً</span>
                          </label>
                          <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                            {lang === 'ar' ? 'تمكين هذا الخيار يسرب صلاحية تحويل الأموال المتاحة. عطل الصلاحية دائماً لحماية محفظتك.' : 'Withdrawal must be unchecked for any automated software application.'}
                          </p>
                        </div>
                      </div>

                      {/* Read-only check */}
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          id="readonly_chk"
                          checked={readOnly}
                          onChange={(e) => setReadOnly(e.target.checked)}
                          className="w-4 h-4 text-indigo-600 bg-slate-950 rounded border-slate-800 focus:ring-indigo-500 mt-0.5"
                        />
                        <div>
                          <label htmlFor="readonly_chk" className="text-xs font-bold text-slate-200 select-none">
                            {lang === 'ar' ? 'صلاحية قراءة المحفظة والأرصدة (Read-Only)' : 'Audit Portfolio Balances'}
                          </label>
                          <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                            {lang === 'ar' ? 'يسمح للبوت بقراءة الأرصدة الحالية وسجل التداول لتعديل متوسط تكاليف الشراء بدقة.' : 'Grants readable logs of current orders to allow Grid calibrations.'}
                          </p>
                        </div>
                      </div>

                      {/* Trading check */}
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          id="trade_chk"
                          checked={tradingEnabled}
                          onChange={(e) => setTradingEnabled(e.target.checked)}
                          className="w-4 h-4 text-indigo-600 bg-slate-950 rounded border-slate-800 focus:ring-indigo-500 mt-0.5"
                        />
                        <div>
                          <label htmlFor="trade_chk" className="text-xs font-bold text-slate-200 select-none">
                            {lang === 'ar' ? 'صلاحية التداول الفوري والفيوتشرز (Trade)' : 'Execute Spot Transactions'}
                          </label>
                          <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                            {lang === 'ar' ? 'يسمح للبوت بتقديم وحذف أوامر البيع والشراء بسلاسة داخل حدود الشبكة المحددة.' : 'Allows placing and cancellation of grid steps on limits.'}
                          </p>
                        </div>
                      </div>

                      {/* IP whitelisting */}
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          id="ip_chk"
                          checked={ipWhitelisting}
                          onChange={(e) => setIpWhitelisting(e.target.checked)}
                          className="w-4 h-4 text-indigo-600 bg-slate-950 rounded border-slate-800 focus:ring-indigo-500 mt-0.5"
                        />
                        <div>
                          <label htmlFor="ip_chk" className="text-xs font-bold text-slate-200 select-none flex items-center gap-1.5">
                            {d.ipWhitelist}
                            <span className="text-[8px] bg-emerald-900/60 text-emerald-400 px-1 py-0.5 rounded font-bold">منصوح به</span>
                          </label>
                          <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                            {lang === 'ar' ? 'تقييد قبول الصفقات للمفاتيح فقط من عناوين الآي بي الخاصة بخودام السيرفر الآمنة.' : 'Whitelisting locks execution down to safe proxy nodes only.'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {connection.isConnected && (
                    <div className="bg-emerald-950/40 border border-emerald-900/30 p-3 rounded-lg flex items-center gap-2 text-emerald-400 text-xs mt-4">
                      <CheckCircle className="w-4 h-4 shrink-0" />
                      <span>{d.testedOk}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* VPS / Central Server API Bridge (Runs 24/7 Bot & Heavy Processing on VPS Instead of Phone) */}
              <div className="border-t border-slate-800 pt-6 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Bot className="w-5 h-5 text-emerald-400 shrink-0" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wide">
                          {lang === 'ar'
                            ? '🚀 ربط تطبيق الجوال بسيرفر الـ VPS (تشغيل 24/7 + معالجة سحابية)'
                            : '🚀 VPS Server API Link (24/7 PM2 Bot & Cloud Offload)'}
                        </h4>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                            vpsMode === 'vps'
                              ? vpsTelemetry
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : serverSyncFeedback && !serverSyncFeedback.ok
                                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                              : vpsMode === 'platform'
                                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                                : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {vpsMode === 'vps'
                            ? vpsTelemetry
                              ? (lang === 'ar' ? '⚡ متصل بـ VPS (مؤكّد)' : '⚡ VPS Connected')
                              : serverSyncFeedback && !serverSyncFeedback.ok
                                ? (lang === 'ar' ? '⚠️ خطأ في اتصال الـ VPS' : '⚠️ VPS Auth/Link Error')
                                : (lang === 'ar' ? '⏳ جاري التحقق من VPS...' : '⏳ Verifying VPS...')
                            : vpsMode === 'platform'
                              ? (lang === 'ar' ? '☁️ متصل بخادم المنصة' : '☁️ Platform Linked')
                              : (lang === 'ar' ? '📱 وضع الهاتف المحلي' : '📱 Local Phone Mode')}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {lang === 'ar'
                          ? 'أدخل عنوان الـ VPS الخاص بك (مثل http://YOUR_VPS_IP:3000 أو https://bot.yourdomain.com) لتمرير كافة أوامر التداول، الفحص، والذكاء الاصطناعي عبر السيرفر 24/7 بدلاً من الهاتف.'
                          : 'Enter your VPS URL (e.g. http://YOUR_VPS_IP:3000 or https://bot.yourdomain.com) so all trading, scanning, and AI offload to your 24/7 PM2 VPS.'}
                      </p>
                    </div>
                  </div>
                  {typeof window !== 'undefined' &&
                    /^https?:\/\//i.test(window.location?.origin || '') &&
                    !window.location.origin.includes('localhost') &&
                    !window.location.origin.includes('127.0.0.1') &&
                    !window.location.origin.includes('ais-dev-') && (
                      <button
                        type="button"
                        onClick={() => handleSaveAndTestServerUrl(window.location.origin)}
                        className="text-[10px] px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold cursor-pointer shrink-0"
                      >
                        {lang === 'ar' ? 'استخدام رابط هذا السيرفر تلقائياً' : 'Use Current Server URL'}
                      </button>
                    )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="url"
                    dir="ltr"
                    autoComplete="off"
                    spellCheck={false}
                    value={platformServerUrl}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setPlatformServerUrl(raw);
                      const trimmed = raw.trim();
                      if (
                        /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?(\/.*)?$/i.test(trimmed) ||
                        /^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(trimmed)
                      ) {
                        setConfiguredApiBaseUrl(trimmed);
                      }
                    }}
                    onBlur={() => {
                      const trimmed = platformServerUrl.trim();
                      if (!trimmed) return;
                      const normalized = normalizeServerBaseUrl(trimmed);
                      if (normalized) {
                        setPlatformServerUrl(normalized);
                        if (normalized !== getStoredExplicitServerUrl()) {
                          persistVpsConfigEverywhere({
                            vpsServerUrl: normalized,
                            vpsAccessToken: vpsTokenInput,
                            vpsOffloadEnabled: vpsOffload,
                          });
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveAndTestServerUrl();
                      }
                    }}
                    placeholder="http://YOUR_VPS_IP:3000 or https://bot.yourdomain.com"
                    className="sm:col-span-2 bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none focus:border-emerald-500"
                  />
                  <div className="relative">
                    <input
                      type={showVpsToken ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      value={vpsTokenInput}
                      onChange={(e) => {
                        const rawVal = e.target.value;
                        setVpsTokenInput(rawVal);
                        setVpsAccessToken(rawVal);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSaveAndTestServerUrl();
                        }
                      }}
                      onBlur={() => {
                        const prevToken = getVpsAccessToken();
                        const cleaned = setVpsAccessToken(vpsTokenInput);
                        if (cleaned !== vpsTokenInput) {
                          setVpsTokenInput(cleaned);
                        }
                        if (cleaned !== prevToken && (cleaned || getVpsConfigUpdatedAt() > 0)) {
                          persistVpsConfigEverywhere({
                            vpsServerUrl: platformServerUrl.trim() || undefined,
                            vpsAccessToken: cleaned,
                            vpsOffloadEnabled: vpsOffload,
                          });
                        }
                      }}
                      placeholder={
                        vpsNeedsToken
                          ? (lang === 'ar' ? 'أدخل VPS_ACCESS_TOKEN المطلوب من .env' : 'Enter required VPS_ACCESS_TOKEN')
                          : (lang === 'ar' ? 'VPS_ACCESS_TOKEN (مطلوب إذا كان مفعّلاً على السيرفر)' : 'VPS_ACCESS_TOKEN (if set on server)')
                      }
                      className={`w-full bg-slate-950 text-slate-200 font-mono text-xs pl-3 pr-9 py-2.5 border rounded-lg focus:outline-none transition ${
                        vpsNeedsToken
                          ? 'border-amber-500 ring-1 ring-amber-500/40 focus:border-amber-400'
                          : 'border-slate-800 focus:border-emerald-500'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowVpsToken((prev) => !prev)}
                      aria-label={showVpsToken ? 'Hide VPS token' : 'Show VPS token'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showVpsToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={vpsOffload}
                      onChange={(e) => handleToggleVpsOffload(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                    />
                    <span className="text-[11px] font-semibold text-slate-200">
                      {lang === 'ar'
                        ? 'اعتماد كلي على السيرفر (توجيه كل الطلبات والمعالجة إلى الـ VPS لتخفيف الحمل عن الهاتف)'
                        : 'Full VPS Offload (route all exchange, scanner & AI API calls through VPS)'}
                    </span>
                  </label>
                  <div className="flex items-center gap-2 shrink-0">
                    {platformServerUrl && (
                      <button
                        type="button"
                        onClick={handleClearVpsUrl}
                        className="px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold rounded-lg transition cursor-pointer"
                      >
                        {lang === 'ar' ? 'فصل' : 'Disconnect'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={serverSyncing}
                      onClick={() => handleSaveAndTestServerUrl()}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold rounded-lg transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
                    >
                      {serverSyncing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                      <span>{lang === 'ar' ? 'حفظ وربط السيرفر' : 'Save & Connect VPS'}</span>
                    </button>
                  </div>
                </div>

                {vpsTelemetry && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono">
                      <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-slate-500 block">{lang === 'ar' ? 'وضع السيرفر' : 'MODE'}</span>
                        <span className="text-emerald-400 font-bold">{vpsTelemetry.serverMode || 'production'}</span>
                      </div>
                      <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-slate-500 block">{lang === 'ar' ? 'مدة التشغيل' : 'UPTIME'}</span>
                        <span className="text-slate-200 font-bold">
                          {typeof vpsTelemetry.uptimeSec === 'number'
                            ? vpsTelemetry.uptimeSec >= 3600
                              ? `${Math.floor(vpsTelemetry.uptimeSec / 3600)}h ${Math.floor((vpsTelemetry.uptimeSec % 3600) / 60)}m`
                              : `${Math.floor(vpsTelemetry.uptimeSec / 60)}m ${vpsTelemetry.uptimeSec % 60}s`
                            : 'LIVE'}
                        </span>
                      </div>
                      <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-slate-500 block">{lang === 'ar' ? 'الذاكرة' : 'RAM'}</span>
                        <span className="text-sky-400 font-bold">{vpsTelemetry.memoryMb ? `${vpsTelemetry.memoryMb} MB` : 'OK'}</span>
                      </div>
                      <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-slate-500 block">{lang === 'ar' ? 'بوت 24/7' : '24/7 BOT'}</span>
                        <span className={vpsTelemetry.autopilotActive ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                          {vpsTelemetry.autopilotActive
                            ? (lang === 'ar' ? '🟢 نشط' : '🟢 ACTIVE')
                            : (lang === 'ar' ? '🟡 جاهز' : '🟡 STANDBY')}
                        </span>
                      </div>
                      <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-slate-500 block">{lang === 'ar' ? 'تليجرام 24/7' : 'TG 24/7'}</span>
                        <span
                          className={
                            vpsTelemetry.outdatedServerBuild
                              ? 'text-rose-400 font-bold'
                              : vpsTelemetry.telegramConfigured
                                ? 'text-emerald-400 font-bold'
                                : 'text-amber-300 font-bold'
                          }
                        >
                          {vpsTelemetry.outdatedServerBuild
                            ? (lang === 'ar' ? '⚠️ نسخة قديمة' : '⚠️ OLD BUILD')
                            : vpsTelemetry.telegramConfigured
                              ? (lang === 'ar' ? '🟢 مفعّل' : '🟢 READY')
                              : (lang === 'ar' ? '🟡 غير مضبوط' : '🟡 UNSET')}
                        </span>
                      </div>
                    </div>

                    {vpsTelemetry.outdatedServerBuild && (
                      <div className="text-[11px] p-3 rounded-lg border bg-rose-950/25 border-rose-500/35 text-rose-200 leading-relaxed">
                        {lang === 'ar'
                          ? '⚠️ تنبيه: سيرفر الـ VPS متصل لكنه لا يزال يعمل بنسخة قديمة لا تحتوي على تحديث إشعارات تليجرام 24/7 المستقلة. حدّث ملفات السيرفر ونفّذ إعادة البناء وإعادة تشغيل PM2 (npm run build && pm2 reload ecosystem.config.cjs --update-env).'
                          : '⚠️ Notice: Your VPS is reachable, but it is still running an older build without standalone 24/7 Telegram alerts. Pull the latest code, run npm run build, and reload PM2.'}
                      </div>
                    )}
                  </div>
                )}

                {serverSyncFeedback && (
                  <div
                    className={`text-[11px] p-3 rounded-lg border leading-relaxed ${
                      serverSyncFeedback.ok
                        ? 'bg-emerald-950/25 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-950/25 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    {serverSyncFeedback.msg}
                  </div>
                )}
              </div>

              {/* Dynamic Outbound IP section */}
              <div className="border-t border-slate-800 pt-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Server className="w-5 h-5 text-indigo-400 shrink-0" />
                  <div>
                    <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wide">
                      {lang === 'ar' ? '🌐 عنوان IP الخادم الموثوق لـ Binance API' : '🌐 Server Outbound IP Whitelisting'}
                    </h4>
                    <p className="text-[10px] text-slate-400">
                      {lang === 'ar' ? 'عند ربطك بالـ VPS يظهر هنا IP سيرفر الـ VPS مباشرة لتثبيته في إعدادات Binance API وحماية حسابك.' : 'Whitelist your VPS outbound IP inside Binance API Management to restrict trading access.'}
                    </p>
                  </div>
                </div>

                <div className="bg-slate-950/40 border border-slate-800 p-4 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-slate-300 block">
                      {vpsMode === 'vps'
                        ? (lang === 'ar' ? '🎯 عنوان IP الصادر من سيرفر الـ VPS:' : '🎯 Active VPS Outbound IP:')
                        : (lang === 'ar' ? '🎯 عنوان IP الصادر من الخادم الحالي:' : '🎯 Current Server Outbound IP:')}
                    </span>
                    <p className="text-[10px] text-slate-500 leading-normal">
                      {lang === 'ar' ? 'هذا عنوان الـ IP المعتمد الذي تُرسل منه الصفقات والاتصالات إلى المنصة.' : 'Outbound server IP used when routing exchange requests.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {loadingIp ? (
                      <span className="text-xs text-slate-500">{lang === 'ar' ? 'جاري الكشف...' : 'Detecting...'}</span>
                    ) : (
                      <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-lg">
                        <span className="font-mono text-emerald-400 text-xs font-black select-all tracking-wider">
                          {serverOutboundIp || 'Dynamic Pool IP'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (serverOutboundIp) {
                              void navigator.clipboard?.writeText(serverOutboundIp);
                              setCopiedIpDone(true);
                              setTimeout(() => setCopiedIpDone(false), 2000);
                            }
                          }}
                          className="text-[10px] text-indigo-400 hover:text-indigo-300 font-bold cursor-pointer"
                        >
                          {copiedIpDone ? (lang === 'ar' ? 'تم النسخ ✓' : 'Copied ✓') : (lang === 'ar' ? 'نسخ' : 'Copy')}
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={fetchOutboundIp}
                      className="p-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 rounded-lg cursor-pointer transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="bg-amber-950/10 border border-amber-900/20 p-3 rounded-xl text-[10px] leading-relaxed text-slate-400">
                  {vpsMode === 'vps'
                    ? (lang === 'ar'
                        ? '✅ ميزة الـ VPS: يمتلك سيرفر الـ VPS عنوان IP ثابتاً؛ يمكنك لصقه بأمان في خانة "Restrict access to trusted IPs only" داخل Binance API مع تفعيل صلاحية التداول فقط وإغلاق السحب.'
                        : '✅ VPS Advantage: Your VPS has a static outbound IP you can safely whitelist in Binance API ("Restrict access to trusted IPs only") with withdrawals disabled.')
                    : (lang === 'ar'
                        ? '⚠️ ملاحظة الخوادم السحابية: إذا كنت تستخدم خادماً سحابياً مرناً بـ IP متغير فاختر Unrestricted IP في بينانس، أما عند الربط بـ VPS ثابت فثبّت الـ IP الظاهر أعلاه.'
                        : '⚠️ Cloud Note: Dynamic cloud servers use rotating egress IPs, whereas a dedicated VPS provides a static IP you can whitelist above.')}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: TELEGRAM LIVE ALERTS */}
          {activeSubTab === 'telegram' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2 pb-2 border-b border-slate-800">
                  <MessageSquare className="w-5 h-5 text-indigo-400" />
                  <span>{lang === 'ar' ? 'ربط إشعارات التداول الفورية بتليجرام' : 'Telegram Alerts Gateway'}</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {lang === 'ar' ? 'قم بإدخال بيانات البوت الخاص بك لتلقي تقارير الصفقات وأوامر الطوارئ مباشرة على هاتفك.' : 'Configure custom Telegram push delivery to receive instant trading signal outputs.'}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Telegram Form */}
                <form onSubmit={handleSaveTelegram} className="space-y-4">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      {lang === 'ar' ? 'رمز توكين البوت (Bot Token)' : 'Telegram Bot Token'}
                    </label>
                    <input
                      type="text"
                      required
                      value={telegramBotToken}
                      onChange={(e) => setTelegramBotToken(e.target.value)}
                      placeholder="7736364858:AAGHy5aos..."
                      className="w-full bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      {lang === 'ar' ? 'معرف الدردشة الخاص بك (Chat ID)' : 'Your Chat ID'}
                    </label>
                    <input
                      type="text"
                      required
                      value={telegramChatId}
                      onChange={(e) => setTelegramChatId(e.target.value)}
                      placeholder="e.g. 129485739"
                      className="w-full bg-slate-950 text-slate-200 font-mono text-xs px-3 py-2.5 border border-slate-800 rounded-lg focus:outline-none"
                    />
                  </div>

                  {telegramFeedback && (
                    <div className="text-xs p-3 rounded-lg border bg-slate-950 border-slate-800 text-indigo-300 leading-relaxed">
                      {telegramFeedback}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-3 pt-2">
                    <button
                      type="submit"
                      className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-xl text-white text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                    >
                      <Save className="w-4 h-4" />
                      <span>{lang === 'ar' ? 'حفظ إعدادات تليجرام' : 'Save Config'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleTestTelegram}
                      disabled={telegramTesting}
                      className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 rounded-xl text-slate-200 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border border-slate-700"
                    >
                      {telegramTesting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>{lang === 'ar' ? 'إرسال إشعار فحص' : 'Send Test Notification'}</span>
                    </button>
                  </div>
                </form>

                {/* Technical Diagnostic Audits block */}
                <div className="bg-slate-950/40 p-4 border border-slate-800/60 rounded-xl flex flex-col justify-between">
                  <div className="space-y-4">
                    <div>
                      <h4 className="text-xs font-bold text-slate-300 flex items-center gap-2 border-b border-slate-800 pb-1.5 uppercase">
                        <Terminal className="w-4 h-4 text-emerald-400" />
                        <span>{lang === 'ar' ? 'التشخيص الفني والاتصال' : 'Technical Diagnostics Audit'}</span>
                      </h4>
                      <p className="text-[10px] text-slate-500 mt-1 leading-normal">
                        {lang === 'ar' ? 'اضغط لفحص الاتصال بـ Binance API والتحقق من حساب عقود الفيوتشرز وقرارات البيع والشراء.' : 'Trigger instant verification request directly against live REST nodes.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleRunDiagnostics}
                      disabled={diagnosing}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {diagnosing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                      <span>{lang === 'ar' ? 'تشغيل فحص الاتصال ومطابقة الصفقات' : 'Run Diagnostics & Matching Check'}</span>
                    </button>

                    {diagnosticError && (
                      <div className="text-rose-400 text-[10px] leading-relaxed p-2.5 bg-rose-950/20 border border-rose-900/30 rounded-lg">
                        ⚠️ Error: {diagnosticError}
                      </div>
                    )}

                    {diagnosticData && (
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        <div className="text-[10px] bg-slate-950 p-2.5 rounded-lg border border-slate-800 font-mono space-y-1">
                          <p className="text-emerald-400">✓ REST API Status: Active</p>
                          <p className="text-slate-400">Symbol Checked: BTCUSDT</p>
                          <p className="text-slate-300">Dual Position Mode: {diagnosticData.dualMode ? 'Hedge Mode' : 'One-Way Mode'}</p>
                          <p className="text-slate-300">Server Time: {new Date(diagnosticData.serverTime).toLocaleTimeString()}</p>
                          <p className="text-slate-500">Latency: {diagnosticData.latencyMs}ms</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CloudOff,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Server,
  Smartphone,
  Undo2,
  Volume2,
} from 'lucide-react';
import { DEFAULT_CLOUD_ORIGIN, normalizeCloudOrigin } from '@/lib/cloudOrigin';
import {
  COSTEO_VOICE_TAB_META,
  formatBogotaExactTime,
  tryResolveLocalFastVoiceCommand,
  type CosteoVoiceTabKey,
  type ResolvedVoiceCommandResult,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';
import {
  CosteoVoiceAudioController,
  type VoiceAudioCapturePayload,
  type VoiceControllerState,
} from '@/lib/costeoVoiceAudioController';
import {
  getNativeAudioRouteState,
  isNativeCapacitorRuntime,
  startNativePocketSession,
  stopNativePocketSession,
  subscribeCosteoHandsFreeEvents,
  syncNativeActiveCosteoTab,
  triggerNativeManualTurn,
  type CosteoAudioRouteKind,
} from '@/lib/costeoHandsFreeNativeBridge';
import {
  COLD_ROOM_FETCH_TIMEOUT_MS,
  COSTEO_VOICE_OUTBOX_CHANGED_EVENT,
  authenticateOfflineCosteoUser,
  canUserAccessCosteoVoice,
  drainCosteoVoiceOutboxSingleFlight,
  enqueueOfflineColdRoomTurn,
  fetchWithColdRoomTimeout,
  getVoiceOutboxPendingCount,
  isColdRoomNetworkFailure,
  loadOfflineCosteoSnapshot,
  saveOfflineCosteoSnapshot,
  saveOfflineCosteoUsers,
  undoOfflineVoiceRegistros,
  type OfflineCosteoUserRecord,
} from '@/lib/costeoOfflineVoiceQueue';
import type { CargoPermissions } from '@/lib/rbacPermissions';

const SESSION_STORAGE_KEY = 'eliana_costeo_mobile_session_v1';
const CLOUD_URL_STORAGE_KEY = 'eliana_costeo_voice_cloud_url_v1';
const APK_LAN_CONFIG_STORAGE_KEY = 'eliana_apk_lan_config_v2';

const MOBILE_TABS_ORDER: CosteoVoiceTabKey[] = [
  'BODEGA',
  'COCINA_APERTURA',
  'TRASLADOS',
  'DEVOLUCIONES',
  'COCINA_CIERRE',
  'CONSUMOS',
  'MERMAS',
];

interface AuthenticatedCosteoUser {
  username: string;
  name: string;
  role: string;
  cargo?: string;
  permissions?: Partial<CargoPermissions> | null;
  token: string | null;
  isOfflineSession: boolean;
}

export interface MobileVoiceFeedEntry {
  id: string;
  insumoId?: string;
  nombre: string;
  qtyLabel: string;
  baseQty: number;
  baseUnit: string;
  unitPrice: number;
  total: number;
  tab: CosteoVoiceTabKey;
  tabLabel: string;
  horaExacta: string;
  registroIds: string[];
  pendingOffline: boolean;
}

export interface CosteoMobileVoiceScreenProps {
  onExitToComandero: () => void;
  onRbacRejected?: (message: string) => void;
}

function resolveInitialCloudUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_CLOUD_ORIGIN;
  try {
    const dedicated = window.localStorage.getItem(CLOUD_URL_STORAGE_KEY);
    if (dedicated && dedicated.trim()) {
      return normalizeCloudOrigin(dedicated);
    }
    const apkCfgRaw = window.localStorage.getItem(APK_LAN_CONFIG_STORAGE_KEY);
    if (apkCfgRaw) {
      const parsed = JSON.parse(apkCfgRaw) as { cloudUrl?: string };
      if (parsed?.cloudUrl) return normalizeCloudOrigin(parsed.cloudUrl);
    }
  } catch {
    // Ignorar errores de storage
  }
  return DEFAULT_CLOUD_ORIGIN;
}

function resolveApiBaseUrl(configuredCloudUrl: string): string {
  if (typeof window === 'undefined') return '';
  const isCapacitorOrLocalShell =
    isNativeCapacitorRuntime() ||
    window.location.protocol === 'file:' ||
    (window.location.hostname === 'localhost' && window.location.port === '');
  if (isCapacitorOrLocalShell) {
    return normalizeCloudOrigin(configuredCloudUrl);
  }
  return '';
}

function getTodayBogotaDateStr(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(parts)) return parts;
  } catch {
    // Fallback ISO
  }
  return new Date().toISOString().slice(0, 10);
}

export default function CosteoMobileVoiceScreen({
  onExitToComandero,
  onRbacRejected,
}: CosteoMobileVoiceScreenProps) {
  const [cloudUrl, setCloudUrl] = useState<string>(() => resolveInitialCloudUrl());
  const [showServerInput, setShowServerInput] = useState(false);
  const [session, setSession] = useState<AuthenticatedCosteoUser | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthenticatedCosteoUser;
      if (parsed && canUserAccessCosteoVoice(parsed)) {
        return parsed;
      }
    } catch {
      // Ignorar sesión corrupta
    }
    return null;
  });

  // Estado de login
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Estado operativo de Costeo por Voz
  const [fecha, setFecha] = useState<string>(() => getTodayBogotaDateStr());
  const [activeTab, setActiveTab] = useState<CosteoVoiceTabKey>('BODEGA');
  const [hasConfirmedTabInSession, setHasConfirmedTabInSession] = useState(false);
  const [pocketModeActive, setPocketModeActive] = useState(false);
  const [controllerState, setControllerState] = useState<VoiceControllerState>('IDLE');
  const [audioRoute, setAudioRoute] = useState<CosteoAudioRouteKind>('DEVICE_SPEAKER');
  const [headsetName, setHeadsetName] = useState<string | null>(null);
  const [interimText, setInterimText] = useState('');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<VoiceCatalogCandidate[]>([]);
  const [preciosVigentes, setPreciosVigentes] = useState<
    Record<string, { unitPrice?: number } | number>
  >({});
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [feedEntries, setFeedEntries] = useState<MobileVoiceFeedEntry[]>([]);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncingOutbox, setSyncingOutbox] = useState(false);

  const controllerRef = useRef<CosteoVoiceAudioController | null>(null);
  const scoAnnounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handsFreeActiveRef = useRef(false);

  const apiBaseUrl = useMemo(() => resolveApiBaseUrl(cloudUrl), [cloudUrl]);

  const recentEntriesForVoice = useMemo<VoiceRecentEntry[]>(
    () =>
      feedEntries
        .filter((e) => e.tab === activeTab)
        .slice(0, 10)
        .map((e) => ({
          id: e.registroIds[0] || e.id,
          nombre: e.nombre,
          cantidad: e.baseQty,
          unidad: e.baseUnit,
          total: e.total,
          hora: e.horaExacta,
          tab: e.tab,
          insumoId: e.insumoId,
        })),
    [activeTab, feedEntries]
  );

  const tabSummary = useMemo(() => {
    const inTab = feedEntries.filter((e) => e.tab === activeTab);
    return {
      count: inTab.length,
      total: inTab.reduce((acc, e) => acc + e.total, 0),
    };
  }, [activeTab, feedEntries]);

  const latestCtxRef = useRef({
    session,
    apiBaseUrl,
    fecha,
    activeTab,
    hasConfirmedTabInSession,
    pocketModeActive,
    catalog,
    preciosVigentes,
    recentEntriesForVoice,
    tabSummary,
    feedEntries,
  });

  useEffect(() => {
    latestCtxRef.current = {
      session,
      apiBaseUrl,
      fecha,
      activeTab,
      hasConfirmedTabInSession,
      pocketModeActive,
      catalog,
      preciosVigentes,
      recentEntriesForVoice,
      tabSummary,
      feedEntries,
    };
  });

  const buildAuthHeaders = useCallback(
    (token?: string | null): Record<string, string> => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token && token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
      return headers;
    },
    []
  );

  // Salida segura a Comandero deteniendo ForegroundService, MediaSession y Bluetooth SCO (§5.1)
  const handleSafeExitToComandero = useCallback(async () => {
    if (scoAnnounceTimerRef.current) {
      clearTimeout(scoAnnounceTimerRef.current);
      scoAnnounceTimerRef.current = null;
    }
    handsFreeActiveRef.current = false;
    setPocketModeActive(false);
    controllerRef.current?.setPocketServiceRunning(false);
    controllerRef.current?.stopAll();
    await stopNativePocketSession();
    onExitToComandero();
  }, [onExitToComandero]);

  const handleLogoutAndExit = useCallback(async () => {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignorar
    }
    setSession(null);
    await handleSafeExitToComandero();
  }, [handleSafeExitToComandero]);

  // Login Bearer online + fallback SHA-256 offline con rechazo inmediato a meseros (§5.1)
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uname = usernameInput.trim().toLowerCase();
    const secret = passwordInput.trim();
    if (!uname || !secret) {
      setAuthError('Ingresa tu usuario y contraseña o PIN.');
      return;
    }

    setAuthLoading(true);
    setAuthError(null);

    const normalizedCloud = normalizeCloudOrigin(cloudUrl);
    setCloudUrl(normalizedCloud);
    try {
      window.localStorage.setItem(CLOUD_URL_STORAGE_KEY, normalizedCloud);
    } catch {
      // Ignorar
    }
    const targetBase = resolveApiBaseUrl(normalizedCloud);

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('OFFLINE_NETWORK');
      }

      const res = await fetchWithColdRoomTimeout(
        `${targetBase}/api/auth/login`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: uname, password: secret }),
        },
        6000
      );

      const data = (await res.json().catch(() => ({}))) as {
        user?: {
          username: string;
          name: string;
          role: string;
          cargo?: string;
          permissions?: Partial<CargoPermissions> | null;
        };
        token?: string;
        offlineUsers?: OfflineCosteoUserRecord[];
        error?: string;
      };

      if (!res.ok || !data.user) {
        setAuthError(data.error || 'Usuario o contraseña incorrectos.');
        return;
      }

      if (Array.isArray(data.offlineUsers) && data.offlineUsers.length > 0) {
        void saveOfflineCosteoUsers(data.offlineUsers);
      }

      // Gate RBAC estricto (§5.1): rechazar meseros y regresar de inmediato a COMANDERO
      if (!canUserAccessCosteoVoice(data.user)) {
        const msg = `Acceso denegado a ${data.user.name}: Costeo por Voz es exclusivo para Bodega y Administración.`;
        onRbacRejected?.(msg);
        await handleSafeExitToComandero();
        return;
      }

      const nextSession: AuthenticatedCosteoUser = {
        username: data.user.username,
        name: data.user.name,
        role: data.user.role,
        cargo: data.user.cargo,
        permissions: data.user.permissions,
        token: data.token || null,
        isOfflineSession: false,
      };
      try {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
      } catch {
        // Ignorar
      }
      setPasswordInput('');
      setSession(nextSession);
    } catch (err) {
      if (!isColdRoomNetworkFailure(err)) {
        setAuthError('No fue posible validar tus credenciales.');
        return;
      }

      // Validación offline SHA-256 contra offlineUsers cacheados en IndexedDB
      const offAuth = await authenticateOfflineCosteoUser({
        username: uname,
        secret,
      });

      if (!offAuth.ok) {
        if (offAuth.code === 'FORBIDDEN_RBAC') {
          onRbacRejected?.(offAuth.error);
          await handleSafeExitToComandero();
          return;
        }
        setAuthError(offAuth.error);
        return;
      }

      const nextSession: AuthenticatedCosteoUser = {
        username: offAuth.user.username,
        name: offAuth.user.name,
        role: offAuth.user.role,
        cargo: offAuth.user.cargo,
        permissions: offAuth.user.permissions,
        token: null,
        isOfflineSession: true,
      };
      try {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
      } catch {
        // Ignorar
      }
      setPasswordInput('');
      setSession(nextSession);
    } finally {
      setAuthLoading(false);
    }
  };

  // Cargar catálogo + preciosVigentes al autenticarse y persistir snapshot en IndexedDB
  const hydrateCatalogAndSheet = useCallback(async () => {
    const ctx = latestCtxRef.current;
    if (!ctx.session) return;
    setLoadingCatalog(true);

    const cached = await loadOfflineCosteoSnapshot();
    if (cached && cached.catalog.length > 0) {
      setCatalog(cached.catalog);
      setPreciosVigentes(cached.preciosVigentes || {});
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoadingCatalog(false);
      return;
    }

    try {
      const headers = buildAuthHeaders(ctx.session.token);
      const [catRes, sheetRes, platosRes] = await Promise.all([
        fetchWithColdRoomTimeout(`${ctx.apiBaseUrl}/api/catalogo`, { headers }, 7000),
        fetchWithColdRoomTimeout(
          `${ctx.apiBaseUrl}/api/costeo-diario?fecha=${encodeURIComponent(ctx.fecha)}`,
          { headers },
          7000
        ),
        fetchWithColdRoomTimeout(`${ctx.apiBaseUrl}/api/productos-venta`, { headers }, 7000),
      ]);

      const [catJson, sheetJson, platosJson] = await Promise.all([
        catRes.ok ? catRes.json().catch(() => null) : Promise.resolve(null),
        sheetRes.ok ? sheetRes.json().catch(() => null) : Promise.resolve(null),
        platosRes.ok ? platosRes.json().catch(() => null) : Promise.resolve(null),
      ]);

      const baseInsumos: VoiceCatalogCandidate[] = Array.isArray(catJson?.data)
        ? (catJson.data as VoiceCatalogCandidate[])
        : [];
      const platos: VoiceCatalogCandidate[] = Array.isArray(platosJson?.data)
        ? (platosJson.data as Array<Record<string, unknown>>).map((p) => ({
            id: `plato-${String(p.id || '')}`,
            codigo: String(p.codigo || ''),
            nombre: String(p.nombre || ''),
            categoria: 'Consumido de Productos para la Venta',
            unidad_medida: String(p.unidad || 'Und'),
            costo_unitario_kg: Number(
              p.precio_total || p.precio_neto || p.precio_venta || p.costo_estimado || 0
            ),
            esPlatoVenta: true,
          }))
        : [];

      const combinedCatalog = [...baseInsumos, ...platos];
      const sheetsList = Array.isArray(sheetJson?.sheets)
        ? (sheetJson.sheets as Array<{
            dateStr?: string;
            preciosVigentes?: Record<string, { unitPrice?: number } | number>;
          }>)
        : [];
      const activeSheet =
        sheetsList.find((s) => s.dateStr === ctx.fecha) || sheetsList[0] || null;
      const nextPrecios = activeSheet?.preciosVigentes || {};

      if (combinedCatalog.length > 0) {
        setCatalog(combinedCatalog);
        setPreciosVigentes(nextPrecios);
        await saveOfflineCosteoSnapshot({
          fecha: ctx.fecha,
          catalog: combinedCatalog,
          preciosVigentes: nextPrecios,
        });
      }
    } catch {
      // Mantiene snapshot offline de IndexedDB si la señal de bodega es débil
    } finally {
      setLoadingCatalog(false);
    }
  }, [buildAuthHeaders]);

  useEffect(() => {
    if (!session) return;
    void hydrateCatalogAndSheet();
    void getVoiceOutboxPendingCount().then((cnt) => setOfflineQueueCount(cnt));
  }, [fecha, hydrateCatalogAndSheet, session]);

  const handleDrainOutbox = useCallback(async () => {
    const ctx = latestCtxRef.current;
    if (!ctx.session) return;
    setSyncingOutbox(true);
    try {
      const report = await drainCosteoVoiceOutboxSingleFlight({
        baseUrl: ctx.apiBaseUrl,
        authToken: ctx.session.token,
      });
      setOfflineQueueCount(report.remainingCount);
      if (report.processedCount > 0) {
        setFeedEntries((prev) =>
          prev.map((item) =>
            report.remainingCount === 0 ? { ...item, pendingOffline: false } : item
          )
        );
        setStatusBanner(
          `Sincronizados ${report.processedCount} registro(s) pendientes del cuarto frío.`
        );
      }
    } finally {
      setSyncingOutbox(false);
    }
  }, []);

  useEffect(() => {
    if (!session) return undefined;
    const onOutboxChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ pendingCount?: number }>;
      if (typeof custom.detail?.pendingCount === 'number') {
        setOfflineQueueCount(custom.detail.pendingCount);
      } else {
        void getVoiceOutboxPendingCount().then((cnt) => setOfflineQueueCount(cnt));
      }
    };
    const onOnline = () => {
      void handleDrainOutbox();
    };
    window.addEventListener(COSTEO_VOICE_OUTBOX_CHANGED_EVENT, onOutboxChanged);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener(COSTEO_VOICE_OUTBOX_CHANGED_EVENT, onOutboxChanged);
      window.removeEventListener('online', onOnline);
    };
  }, [handleDrainOutbox, session]);

  // Persistir ADD_ITEMS online o degradar a IndexedDB si falla la red
  const saveItemsOnlineOrQueue = useCallback(
    async (
      result: ResolvedVoiceCommandResult,
      targetTab: CosteoVoiceTabKey
    ): Promise<{ ids: string[]; savedOffline: boolean; ttsOverride?: string | null }> => {
      const ctx = latestCtxRef.current;
      const uiTipo = COSTEO_VOICE_TAB_META[targetTab].uiTipo;
      const idempKeys = result.items.map(
        (_, i) =>
          `voz-mob-${ctx.fecha}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`
      );

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('OFFLINE_COLD_ROOM');
      }

      const res = await fetchWithColdRoomTimeout(
        `${ctx.apiBaseUrl}/api/costeo-diario`,
        {
          method: 'POST',
          headers: buildAuthHeaders(ctx.session?.token),
          body: JSON.stringify({
            action: 'BATCH_INSERT_POS',
            fecha: ctx.fecha,
            targetView: targetTab,
            movimientos: result.items.map((item, idx) => ({
              tipo: uiTipo,
              insumo_id: item.esPlatoVenta ? null : item.insumoId,
              nombre_insumo: item.nombre,
              categoria: item.categoria,
              cantidad: item.baseQty,
              unidad: item.baseUnit,
              costo_unitario: item.unitPrice,
              total: item.total,
              observaciones: item.observaciones,
              idempotency_key: idempKeys[idx],
            })),
          }),
        },
        COLD_ROOM_FETCH_TIMEOUT_MS
      );

      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        movimientos?: Array<{ id?: string }>;
        error?: string;
      };

      if (!res.ok || json.success === false) {
        if (isColdRoomNetworkFailure(res.status)) {
          throw new Error('OFFLINE_COLD_ROOM');
        }
        throw new Error(json.error || `HTTP_${res.status}`);
      }

      const ids = Array.isArray(json.movimientos)
        ? json.movimientos.map((m, idx) => String(m?.id || idempKeys[idx]))
        : idempKeys;
      return { ids, savedOffline: false };
    },
    [buildAuthHeaders]
  );

  const handleUndoEntry = useCallback(
    async (entry: MobileVoiceFeedEntry) => {
      const ctx = latestCtxRef.current;
      const localIds = entry.registroIds.filter((id) => id.startsWith('voz-off-'));
      const remoteIds = entry.registroIds.filter((id) => !id.startsWith('voz-off-'));

      setFeedEntries((prev) => prev.filter((e) => e.id !== entry.id));

      if (localIds.length > 0) {
        await undoOfflineVoiceRegistros({
          registroIds: localIds,
          fecha: ctx.fecha,
          activeTab: entry.tab,
        });
      }

      if (remoteIds.length > 0) {
        try {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            throw new Error('OFFLINE');
          }
          const res = await fetchWithColdRoomTimeout(
            `${ctx.apiBaseUrl}/api/costeo-diario`,
            {
              method: 'POST',
              headers: buildAuthHeaders(ctx.session?.token),
              body: JSON.stringify({
                action: 'DELETE_ITEM',
                fecha: ctx.fecha,
                registroIds: remoteIds,
              }),
            },
            COLD_ROOM_FETCH_TIMEOUT_MS
          );
          if (!res.ok) throw new Error('DELETE_FAILED');
        } catch {
          await undoOfflineVoiceRegistros({
            registroIds: remoteIds,
            fecha: ctx.fecha,
            activeTab: entry.tab,
          });
        }
      }

      const cnt = await getVoiceOutboxPendingCount();
      setOfflineQueueCount(cnt);
      controllerRef.current?.beepSuccess();
    },
    [buildAuthHeaders]
  );

  const applyResolvedCommand = useCallback(
    async (
      result: ResolvedVoiceCommandResult,
      rawTranscriptForFallback?: string
    ): Promise<void> => {
      const ctrl = controllerRef.current;
      const ctx = latestCtxRef.current;

      if (result.intent === 'IGNORE_CHATTER') {
        if (handsFreeActiveRef.current) {
          void ctrl?.startListening({ useVadSilence: true, handsFreeTurn: true, playBeep: false });
        }
        return;
      }

      if (handsFreeActiveRef.current) {
        ctrl?.resetHandsFreeWatchdog();
      }

      let ttsToSpeak = result.ttsMessage;
      let nextResume: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' = handsFreeActiveRef.current
        ? 'ACTIVE_TURN'
        : ctx.pocketModeActive
          ? 'STANDBY'
          : 'NONE';

      if (result.intent === 'PAUSE') {
        handsFreeActiveRef.current = false;
        ctrl?.beepPause();
        nextResume = ctx.pocketModeActive ? 'STANDBY' : 'NONE';
      } else if (result.intent === 'SWITCH_TAB' && result.targetTab) {
        setActiveTab(result.targetTab);
        setHasConfirmedTabInSession(true);
        void syncNativeActiveCosteoTab({
          activeTab: result.targetTab,
          activeTabLabel: COSTEO_VOICE_TAB_META[result.targetTab].label,
        });
        ctrl?.beepSuccess();
      } else if (result.intent === 'UNDO_LAST') {
        const latestInTab = ctx.feedEntries.find((f) => f.tab === ctx.activeTab);
        if (latestInTab) {
          await handleUndoEntry(latestInTab);
        } else {
          ctrl?.beepError();
        }
      } else if (result.intent === 'ADD_ITEMS' && result.items.length > 0) {
        const targetTab = result.targetTab || ctx.activeTab;
        if (result.targetTab && result.targetTab !== ctx.activeTab) {
          setActiveTab(result.targetTab);
          setHasConfirmedTabInSession(true);
        }

        let savedIds: string[] = [];
        let pendingOffline = false;

        try {
          const onlineSaved = await saveItemsOnlineOrQueue(result, targetTab);
          savedIds = onlineSaved.ids;
        } catch (err) {
          if (isColdRoomNetworkFailure(err) || (err instanceof Error && err.message === 'OFFLINE_COLD_ROOM')) {
            const offRes = await enqueueOfflineColdRoomTurn({
              transcript:
                rawTranscriptForFallback ||
                result.items.map((it) => `${it.qtyInput} ${it.rawUnit} de ${it.nombre}`).join(' y '),
              activeTab: targetTab,
              fecha: ctx.fecha,
              catalog: ctx.catalog,
              preciosVigentes: ctx.preciosVigentes,
              recentEntries: ctx.recentEntriesForVoice,
            });
            savedIds = offRes.localRegistroIds;
            pendingOffline = true;
            ttsToSpeak = offRes.ttsMessage || ttsToSpeak;
            const cnt = await getVoiceOutboxPendingCount();
            setOfflineQueueCount(cnt);
          } else {
            const errMsg = 'No se pudo guardar el registro.';
            setErrorBanner(errMsg);
            ctrl?.beepError();
            if (ctrl) await ctrl.speak(errMsg, nextResume);
            return;
          }
        }

        const newFeedRows: MobileVoiceFeedEntry[] = result.items.map((item, idx) => ({
          id: `mfeed-${Date.now()}-${idx}`,
          insumoId: item.insumoId,
          nombre: item.nombre,
          qtyLabel:
            item.factorToBase !== 1
              ? `${item.baseQty} ${item.baseUnit} (${item.qtyInput} ${item.eqShortLabel})`
              : `${item.baseQty} ${item.baseUnit}`,
          baseQty: item.baseQty,
          baseUnit: item.baseUnit,
          unitPrice: item.unitPrice,
          total: item.total,
          tab: targetTab,
          tabLabel: COSTEO_VOICE_TAB_META[targetTab].label,
          horaExacta: result.horaExacta || formatBogotaExactTime(),
          registroIds: [savedIds[idx] || savedIds[0] || `tmp-${Date.now()}-${idx}`],
          pendingOffline,
        }));

        setFeedEntries((prev) => [...newFeedRows, ...prev]);
        setHasConfirmedTabInSession(true);
        ctrl?.beepSuccess();
      }

      if (ttsToSpeak && ctrl) {
        await ctrl.speak(ttsToSpeak, nextResume);
      } else if (nextResume === 'ACTIVE_TURN') {
        void ctrl?.startListening({ useVadSilence: true, handsFreeTurn: true, playBeep: false });
      } else if (nextResume === 'STANDBY') {
        ctrl?.startWakeWordStandby();
      }
    },
    [handleUndoEntry, saveItemsOnlineOrQueue]
  );

  const processVoiceTurn = useCallback(
    async (payload: VoiceAudioCapturePayload) => {
      const ctrl = controllerRef.current;
      const ctx = latestCtxRef.current;
      setErrorBanner(null);
      const transcript = String(payload.transcript || '').trim();

      if (transcript) {
        setInterimText(transcript);
      }

      // 1. Fast-path local de comandos de navegación/control
      if (transcript && !payload.audioBase64) {
        const fast = tryResolveLocalFastVoiceCommand(transcript, {
          activeTab: ctx.activeTab,
          fecha: ctx.fecha,
          catalog: ctx.catalog,
          preciosVigentes: ctx.preciosVigentes,
          recentEntries: ctx.recentEntriesForVoice,
          tabCount: ctx.tabSummary.count,
          tabTotal: ctx.tabSummary.total,
        });
        if (fast) {
          await applyResolvedCommand(fast, transcript);
          return;
        }
      }

      const fallbackToColdRoom = async () => {
        const off = await enqueueOfflineColdRoomTurn({
          transcript: transcript || undefined,
          audioBase64: payload.audioBase64 || undefined,
          mimeType: payload.mimeType || undefined,
          activeTab: ctx.activeTab,
          fecha: ctx.fecha,
          catalog: ctx.catalog,
          preciosVigentes: ctx.preciosVigentes,
          recentEntries: ctx.recentEntriesForVoice,
        });
        const cnt = await getVoiceOutboxPendingCount();
        setOfflineQueueCount(cnt);

        if (off.route === 'OFFLINE_FAST_CATALOG' && off.result && off.result.items.length > 0) {
          const targetTab = off.result.targetTab || ctx.activeTab;
          if (off.result.targetTab && off.result.targetTab !== ctx.activeTab) {
            setActiveTab(off.result.targetTab);
          }
          const rows: MobileVoiceFeedEntry[] = off.result.items.map((item, idx) => ({
            id: `mfeed-off-${Date.now()}-${idx}`,
            insumoId: item.insumoId,
            nombre: item.nombre,
            qtyLabel:
              item.factorToBase !== 1
                ? `${item.baseQty} ${item.baseUnit} (${item.qtyInput} ${item.eqShortLabel})`
                : `${item.baseQty} ${item.baseUnit}`,
            baseQty: item.baseQty,
            baseUnit: item.baseUnit,
            unitPrice: item.unitPrice,
            total: item.total,
            tab: targetTab,
            tabLabel: COSTEO_VOICE_TAB_META[targetTab].label,
            horaExacta: off.horaExacta,
            registroIds: [off.localRegistroIds[idx] || off.localRegistroIds[0]],
            pendingOffline: true,
          }));
          setFeedEntries((prev) => [...rows, ...prev]);
          setHasConfirmedTabInSession(true);
          ctrl?.beepSuccess();
        } else if (
          off.route === 'OFFLINE_LOCAL_COMMAND' &&
          off.result?.intent === 'SWITCH_TAB' &&
          off.result.targetTab
        ) {
          setActiveTab(off.result.targetTab);
          setHasConfirmedTabInSession(true);
          ctrl?.beepSuccess();
        }

        const nextResume: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' = handsFreeActiveRef.current
          ? 'ACTIVE_TURN'
          : ctx.pocketModeActive
            ? 'STANDBY'
            : 'NONE';

        if (off.ttsMessage && ctrl) {
          await ctrl.speak(off.ttsMessage, nextResume);
        } else if (nextResume === 'ACTIVE_TURN') {
          void ctrl?.startListening({ useVadSilence: true, handsFreeTurn: true, playBeep: false });
        } else if (nextResume === 'STANDBY') {
          ctrl?.startWakeWordStandby();
        }
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await fallbackToColdRoom();
        return;
      }

      try {
        const res = await fetchWithColdRoomTimeout(
          `${ctx.apiBaseUrl}/api/costeo-diario/voz`,
          {
            method: 'POST',
            headers: buildAuthHeaders(ctx.session?.token),
            body: JSON.stringify({
              transcript: transcript || undefined,
              audioBase64: payload.audioBase64 || undefined,
              mimeType: payload.mimeType || undefined,
              activeTab: ctx.activeTab,
              fecha: ctx.fecha,
              recentEntries: ctx.recentEntriesForVoice.slice(0, 8),
              preciosVigentes: ctx.preciosVigentes,
              tabCount: ctx.tabSummary.count,
              tabTotal: ctx.tabSummary.total,
            }),
          },
          COLD_ROOM_FETCH_TIMEOUT_MS
        );

        if (isColdRoomNetworkFailure(res.status)) {
          await fallbackToColdRoom();
          return;
        }

        const data = (await res.json().catch(() => ({}))) as {
          rawTranscript?: string;
          ttsMessage?: string;
          result?: ResolvedVoiceCommandResult;
        };

        if (!res.ok || !data.result) {
          const msg = data.ttsMessage || 'No pude interpretar el dictado.';
          setErrorBanner(msg);
          ctrl?.beepError();
          if (ctrl) {
            await ctrl.speak(
              msg,
              handsFreeActiveRef.current
                ? 'ACTIVE_TURN'
                : ctx.pocketModeActive
                  ? 'STANDBY'
                  : 'NONE'
            );
          }
          return;
        }

        if (data.rawTranscript) {
          setInterimText(data.rawTranscript);
        }
        await applyResolvedCommand(data.result, data.rawTranscript || transcript);
      } catch (err) {
        if (isColdRoomNetworkFailure(err)) {
          await fallbackToColdRoom();
          return;
        }
        setErrorBanner('Error procesando comando de voz.');
        ctrl?.beepError();
      }
    },
    [applyResolvedCommand, buildAuthHeaders]
  );

  // Inicializar controlador de audio y eventos nativos Bluetooth SCO / ForegroundService SOLO tras autenticarse (§3)
  useEffect(() => {
    if (!session) return undefined;

    const ctrl = new CosteoVoiceAudioController({
      onStateChange: (st) => setControllerState(st),
      onInterimTranscript: (txt) => setInterimText(txt),
      onCaptureComplete: (payload) => {
        void processVoiceTurn(payload);
      },
      onWakeWordDetected: (remainder) => {
        handsFreeActiveRef.current = true;
        setErrorBanner(null);
        if (remainder.trim().length > 1) {
          void processVoiceTurn({ transcript: remainder, hadWakeWord: true });
        } else {
          const tabLabel = COSTEO_VOICE_TAB_META[latestCtxRef.current.activeTab].label;
          void controllerRef.current?.speak(`Te escucho en ${tabLabel}.`, 'ACTIVE_TURN');
        }
      },
      onInactivityTimeout: () => {
        handsFreeActiveRef.current = false;
        controllerRef.current?.beepPause();
        void controllerRef.current?.speak(
          'Sesión en pausa. Di Oye Eliana o pulsa el botón de tu diadema para continuar.',
          'STANDBY'
        );
      },
      onHardwareTrigger: (notice) => {
        if (notice.action === 'OPEN_TURN' || notice.action === 'INTERRUPT_TTS') {
          handsFreeActiveRef.current = true;
        }
      },
      onError: (msg) => setErrorBanner(msg),
    });

    controllerRef.current = ctrl;
    let cancelled = false;
    let unsubscribeNative: (() => void) | null = null;

    void getNativeAudioRouteState().then((routeState) => {
      if (cancelled) return;
      const route =
        routeState.audioRoute === 'WEB_DEFAULT' ? 'DEVICE_SPEAKER' : routeState.audioRoute;
      setAudioRoute(route);
      setHeadsetName(routeState.deviceName || null);
      ctrl.setAudioRoute(route);
    });

    void subscribeCosteoHandsFreeEvents({
      onVoiceTurnCaptured: (ev) => {
        if (cancelled || !ev.transcript) return;
        handsFreeActiveRef.current = true;
        void processVoiceTurn({
          transcript: ev.transcript,
          hadWakeWord: ev.hadWakeWord ?? true,
        });
      },
      onWakeWordTriggered: (ev) => {
        if (cancelled) return;
        handsFreeActiveRef.current = true;
        const rem = String(ev.remainder || '').trim();
        if (rem.length > 1) {
          void processVoiceTurn({ transcript: rem, hadWakeWord: true });
        } else {
          const tabLabel = COSTEO_VOICE_TAB_META[latestCtxRef.current.activeTab].label;
          void ctrl.speak(`Te escucho en ${tabLabel}.`, 'ACTIVE_TURN');
        }
      },
      onHeadsetConnected: (ev) => {
        if (cancelled) return;
        const nextRoute = ev.audioRoute || 'BLUETOOTH_SCO';
        setAudioRoute(nextRoute);
        setHeadsetName(ev.deviceName || 'Diadema Bluetooth');
        ctrl.setAudioRoute(nextRoute);

        // Auto-anuncio auditivo al conectar diadema tras estabilizar SCO 350ms (§5.3.2)
        if (scoAnnounceTimerRef.current) clearTimeout(scoAnnounceTimerRef.current);
        scoAnnounceTimerRef.current = setTimeout(() => {
          if (cancelled) return;
          handsFreeActiveRef.current = true;
          const ctx = latestCtxRef.current;
          const tabLabel = COSTEO_VOICE_TAB_META[ctx.activeTab].label;
          const announcement = ctx.hasConfirmedTabInSession
            ? `Diadema conectada. Pestaña actual: ${tabLabel}. Di un insumo o indica a cuál pestaña cambiar.`
            : 'Diadema conectada. ¿En cuál pestaña vas a registrar?';
          setStatusBanner(announcement);
          void ctrl.speak(announcement, 'ACTIVE_TURN');
        }, 350);
      },
      onHeadsetDisconnected: (ev) => {
        if (cancelled) return;
        if (scoAnnounceTimerRef.current) {
          clearTimeout(scoAnnounceTimerRef.current);
          scoAnnounceTimerRef.current = null;
        }
        // Fallback inmediato a micrófono/altavoz interno con cola anti-eco 260ms sin abortar sesión (§5.3.3)
        const fallbackRoute = ev.audioRoute || 'DEVICE_SPEAKER';
        setAudioRoute(fallbackRoute);
        setHeadsetName(null);
        ctrl.setAudioRoute(fallbackRoute);
        setStatusBanner('Diadema desconectada. Continuando con micrófono y altavoz del celular.');
      },
      onMediaButtonPressed: () => {
        if (cancelled) return;
        handsFreeActiveRef.current = true;
        ctrl.triggerHardwareTurnToggle('NATIVE_MEDIA_BUTTON');
      },
      onServiceStateChanged: (ev) => {
        if (cancelled) return;
        setPocketModeActive(ev.running && ev.pocketMode);
        ctrl.setPocketServiceRunning(ev.running && ev.pocketMode);
        if (ev.audioRoute) {
          setAudioRoute(ev.audioRoute);
          ctrl.setAudioRoute(ev.audioRoute);
        }
        if (ev.error) {
          setErrorBanner(ev.error);
        }
      },
    }).then((unsub) => {
      if (cancelled) unsub();
      else unsubscribeNative = unsub;
    });

    return () => {
      cancelled = true;
      if (scoAnnounceTimerRef.current) {
        clearTimeout(scoAnnounceTimerRef.current);
        scoAnnounceTimerRef.current = null;
      }
      unsubscribeNative?.();
      ctrl.dispose();
      controllerRef.current = null;
      void stopNativePocketSession();
    };
  }, [processVoiceTurn, session]);

  const handleSelectTab = (tab: CosteoVoiceTabKey) => {
    setActiveTab(tab);
    setHasConfirmedTabInSession(true);
    void syncNativeActiveCosteoTab({
      activeTab: tab,
      activeTabLabel: COSTEO_VOICE_TAB_META[tab].label,
    });
  };

  const handleTogglePocketMode = async () => {
    const ctrl = controllerRef.current;
    const nextPocket = !pocketModeActive;
    setErrorBanner(null);

    if (nextPocket) {
      const tabLabel = COSTEO_VOICE_TAB_META[activeTab].label;
      const nativeRes = await startNativePocketSession({
        activeTab,
        activeTabLabel: tabLabel,
        preferBluetoothSco: true,
      });
      setPocketModeActive(true);
      ctrl?.setPocketServiceRunning(true);
      ctrl?.setHardwareTriggerEnabled(true);
      if (nativeRes.audioRoute && nativeRes.audioRoute !== 'WEB_DEFAULT') {
        setAudioRoute(nativeRes.audioRoute);
        ctrl?.setAudioRoute(nativeRes.audioRoute);
      }
      if (!nativeRes.running) {
        // Respaldo WebView cuando corre en navegador móvil sin servicio FGS nativo
        ctrl?.startWakeWordStandby();
      }
      setStatusBanner(
        `Modo Bolsillo activo en ${tabLabel}. Puedes bloquear la pantalla y usar "Oye Eliana" o el botón de tu diadema.`
      );
    } else {
      handsFreeActiveRef.current = false;
      setPocketModeActive(false);
      ctrl?.setPocketServiceRunning(false);
      ctrl?.setHardwareTriggerEnabled(false);
      ctrl?.stopAll();
      await stopNativePocketSession();
      setStatusBanner('Modo Bolsillo detenido.');
    }
  };

  const handlePrimaryMicPress = async () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setErrorBanner(null);

    if (controllerState === 'LISTENING') {
      ctrl.commitAndStopTurn(true);
      return;
    }

    if (pocketModeActive) {
      const triggeredNative = await triggerNativeManualTurn({
        activeTab,
        activeTabLabel: COSTEO_VOICE_TAB_META[activeTab].label,
      });
      if (triggeredNative) return;
    }

    handsFreeActiveRef.current = pocketModeActive;
    await ctrl.startListening({
      useVadSilence: true,
      handsFreeTurn: pocketModeActive,
      playBeep: true,
    });
  };

  // Vista 1: Gate de autenticación RBAC antes de solicitar cualquier permiso de audio/Bluetooth
  if (!session) {
    return (
      <div
        data-testid="costeo-mobile-login-screen"
        className="min-h-screen w-full bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            data-testid="costeo-mobile-back-comandero"
            onClick={() => void handleSafeExitToComandero()}
            className="h-10 px-3 bg-white border border-slate-300 text-xs font-mono font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver a Mesas</span>
          </button>
          <button
            type="button"
            onClick={() => setShowServerInput((v) => !v)}
            className="h-10 px-3 bg-white border border-slate-300 text-xs font-mono font-bold uppercase inline-flex items-center gap-1.5 text-slate-600 cursor-pointer"
          >
            <Server className="w-3.5 h-3.5" />
            <span>Servidor</span>
          </button>
        </div>

        <div className="w-full max-w-sm mx-auto my-6 bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-1">
            <Lock className="w-4 h-4 text-slate-700" />
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Bodega &amp; Costeo · Manos Libres
            </span>
          </div>
          <h1 className="text-lg font-extrabold text-slate-900 mb-1">
            Ingreso a Costeo por Voz
          </h1>
          <p className="text-xs text-slate-600 mb-4">
            Exclusivo para personal de Bodega, Costos y Administración.
          </p>

          {showServerInput && (
            <div className="mb-3">
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-500 mb-1">
                Servidor Nube
              </label>
              <input
                type="url"
                value={cloudUrl}
                onChange={(e) => setCloudUrl(e.target.value)}
                placeholder={DEFAULT_CLOUD_ORIGIN}
                className="w-full h-10 px-3 border border-slate-300 text-xs font-mono bg-slate-50 outline-none focus:border-slate-900"
              />
            </div>
          )}

          {authError && (
            <div
              data-testid="costeo-mobile-auth-error"
              className="mb-3 p-2.5 border border-rose-300 bg-rose-50 text-rose-700 text-xs font-semibold flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3">
            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-600 mb-1">
                Usuario
              </label>
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                data-testid="costeo-mobile-username"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="ej. bodega"
                className="w-full h-11 px-3 border border-slate-300 text-sm bg-white outline-none focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-600 mb-1">
                Contraseña o PIN
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  data-testid="costeo-mobile-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••"
                  className="w-full h-11 pl-3 pr-10 border border-slate-300 text-sm bg-white outline-none focus:border-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={authLoading}
              data-testid="costeo-mobile-login-submit"
              className="w-full h-11 bg-slate-900 text-white font-mono text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {authLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verificando…</span>
                </>
              ) : (
                <span>Entrar a Costeo Voz</span>
              )}
            </button>
          </form>
        </div>

        <div className="text-center font-mono text-[10px] text-slate-400">
          Soporta operación sin Wi-Fi en cuarto frío tras primer ingreso
        </div>
      </div>
    );
  }

  const isScoActive = audioRoute === 'BLUETOOTH_SCO' || audioRoute === 'BLE_HEADSET';
  const activeTabMeta = COSTEO_VOICE_TAB_META[activeTab];

  // Vista 2: Operación Manos Libres Bluetooth & Bolsillo con scroll controlado
  return (
    <div
      data-testid="costeo-mobile-voice-screen"
      className="h-screen w-full bg-[#0D0F12] text-[#F4F4F6] flex flex-col overflow-hidden select-none"
    >
      {/* Cabecera compacta: Usuario, Ruta de Audio SCO, Cola Offline y Salida */}
      <header className="shrink-0 px-3 py-2.5 bg-[#14171C] border-b border-zinc-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] font-bold uppercase text-emerald-400">
              {session.name}
            </span>
            {session.isOfflineSession && (
              <span className="px-1.5 py-0.5 bg-amber-500/20 border border-amber-500/40 font-mono text-[9px] font-bold text-amber-300 uppercase">
                Auth Local
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span
              data-testid="costeo-mobile-audio-route"
              className={`inline-flex items-center gap-1 font-mono text-[10px] font-bold ${
                isScoActive ? 'text-emerald-300' : 'text-zinc-400'
              }`}
            >
              <Headphones className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[150px]">
                {isScoActive ? `SCO · ${headsetName || 'Diadema CVC'}` : 'Mic/Altavoz Celular'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {offlineQueueCount > 0 && (
            <button
              type="button"
              data-testid="costeo-mobile-offline-queue"
              onClick={() => void handleDrainOutbox()}
              disabled={syncingOutbox}
              className="h-9 px-2.5 border border-amber-500/50 bg-amber-500/15 text-amber-300 font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
            >
              {syncingOutbox ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudOff className="w-3.5 h-3.5" />
              )}
              <span>Cola {offlineQueueCount}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleLogoutAndExit()}
            title="Cerrar sesión de Bodega"
            className="h-9 px-2.5 border border-zinc-700 bg-zinc-900 text-zinc-300 font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Comandero</span>
          </button>
        </div>
      </header>

      {/* Selector de fecha + 7 Pestañas táctiles */}
      <div className="shrink-0 px-3 py-2 bg-[#111318] border-b border-zinc-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase text-zinc-400">Fecha:</span>
            <input
              type="date"
              value={fecha}
              onChange={(e) => e.target.value && setFecha(e.target.value)}
              className="h-7 px-2 bg-zinc-900 border border-zinc-700 text-xs font-mono text-zinc-100"
            />
          </div>
          <span className="font-mono text-[10px] text-zinc-400">
            {loadingCatalog
              ? 'Sincronizando catálogo…'
              : `${catalog.length} insumos listos`}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Pestañas de Costeo Diario"
          className="grid grid-cols-4 sm:grid-cols-7 gap-1"
        >
          {MOBILE_TABS_ORDER.map((tabKey) => {
            const meta = COSTEO_VOICE_TAB_META[tabKey];
            const isSelected = activeTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`costeo-mobile-tab-${tabKey}`}
                onClick={() => handleSelectTab(tabKey)}
                className={`h-9 px-1.5 border font-mono text-[10px] font-bold uppercase truncate transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-500 border-emerald-400 text-[#09110D]'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                {meta.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Switch Modo Bolsillo (Pantalla Bloqueada) + Botón principal de turno */}
      <div className="shrink-0 px-3 py-2.5 bg-[#14171C] border-b border-zinc-800 space-y-2">
        <div className="flex items-center justify-between gap-3 p-2.5 border border-zinc-800 bg-[#0D0F12]">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-zinc-100">
              <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Modo Bolsillo (Pantalla Bloqueada)</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Mantiene escucha &ldquo;Oye Eliana&rdquo;, botón Play/Pause y audio SCO con celular bloqueado.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pocketModeActive}
            data-testid="costeo-mobile-pocket-switch"
            onClick={() => void handleTogglePocketMode()}
            className={`shrink-0 h-9 px-3 border font-mono text-[11px] font-extrabold uppercase cursor-pointer transition-colors ${
              pocketModeActive
                ? 'bg-emerald-500 border-emerald-400 text-[#09110D]'
                : 'bg-zinc-800 border-zinc-700 text-zinc-300'
            }`}
          >
            {pocketModeActive ? 'ACTIVO' : 'APAGADO'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="costeo-mobile-mic-btn"
            onClick={() => void handlePrimaryMicPress()}
            className={`flex-1 h-12 px-4 border font-mono text-xs font-extrabold uppercase flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              controllerState === 'LISTENING'
                ? 'bg-emerald-600 border-emerald-400 text-white'
                : controllerState === 'SPEAKING'
                  ? 'bg-blue-600 border-blue-400 text-white'
                  : controllerState === 'STANDBY_WAKE_WORD' || pocketModeActive
                    ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                    : 'bg-zinc-100 border-white text-zinc-950'
            }`}
          >
            {controllerState === 'PROCESSING' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Procesando…</span>
              </>
            ) : controllerState === 'LISTENING' ? (
              <>
                <Mic className="w-4 h-4" />
                <span>Escuchando en {activeTabMeta.label} (Toca para enviar)</span>
              </>
            ) : controllerState === 'SPEAKING' ? (
              <>
                <Volume2 className="w-4 h-4" />
                <span>Confirmando por audio…</span>
              </>
            ) : controllerState === 'STANDBY_WAKE_WORD' || pocketModeActive ? (
              <>
                <Radio className="w-4 h-4" />
                <span>Esperando &ldquo;Oye Eliana&rdquo; o botón diadema</span>
              </>
            ) : (
              <>
                <MicOff className="w-4 h-4" />
                <span>Dictar en {activeTabMeta.label}</span>
              </>
            )}
          </button>

          {feedEntries.length > 0 && (
            <button
              type="button"
              data-testid="costeo-mobile-undo-latest"
              onClick={() => void handleUndoEntry(feedEntries[0])}
              className="h-12 px-3 border border-rose-500/50 bg-rose-500/15 text-rose-300 font-mono text-[11px] font-bold uppercase inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
              <span>Deshacer</span>
            </button>
          )}
        </div>

        {(errorBanner || interimText || statusBanner) && (
          <div className="px-2.5 py-1.5 border border-zinc-800 bg-zinc-950 font-mono text-[11px] truncate">
            {errorBanner ? (
              <span className="text-rose-400 font-bold">{errorBanner}</span>
            ) : interimText ? (
              <span className="text-emerald-300">“{interimText}”</span>
            ) : (
              <span className="text-zinc-400">{statusBanner}</span>
            )}
          </div>
        )}
      </div>

      {/* Feed cronológico HH:mm:ss con scroll vertical garantizado (Regla 3) */}
      <main className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase text-zinc-400 px-1">
          <span>
            Pestaña {activeTabMeta.label}: {tabSummary.count} reg.
          </span>
          <span className="font-bold text-zinc-200">
            Total: ${tabSummary.total.toLocaleString('es-CO')}
          </span>
        </div>

        {feedEntries.length === 0 ? (
          <div className="border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
            Aún no hay dictados en esta sesión. Conecta tu diadema Bluetooth o pulsa{' '}
            <strong className="text-zinc-300">Dictar en {activeTabMeta.label}</strong>.
          </div>
        ) : (
          feedEntries.map((entry) => (
            <div
              key={entry.id}
              data-testid="costeo-mobile-feed-row"
              className="p-2.5 border border-zinc-800 bg-[#14171C] flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono text-[10px] font-extrabold text-blue-400 tabular-nums">
                    {entry.horaExacta}
                  </span>
                  <span className="px-1.5 py-0.5 border border-zinc-700 bg-zinc-900 font-mono text-[9px] font-bold uppercase text-zinc-300">
                    {entry.tabLabel}
                  </span>
                  {entry.pendingOffline ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/40 font-mono text-[9px] font-bold text-amber-300">
                      <CloudOff className="w-2.5 h-2.5" />
                      <span>En cola</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-mono text-[9px] text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <div className="text-xs font-bold text-zinc-100 truncate mt-0.5">
                  {entry.nombre}
                </div>
                <div className="font-mono text-[10.5px] text-zinc-400">
                  {entry.qtyLabel} · ${entry.unitPrice.toLocaleString('es-CO')}/{entry.baseUnit}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs font-extrabold text-zinc-100 tabular-nums">
                  ${entry.total.toLocaleString('es-CO')}
                </span>
                <button
                  type="button"
                  aria-label={`Deshacer ${entry.nombre}`}
                  onClick={() => void handleUndoEntry(entry)}
                  className="w-8 h-8 border border-rose-500/40 text-rose-400 flex items-center justify-center cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </main>
    </div>
  );
}

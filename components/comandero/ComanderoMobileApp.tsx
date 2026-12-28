'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Loader2, Lock, RefreshCw, Settings, WifiOff, X } from 'lucide-react';
import ComanderoLanSetupScreen from '@/components/comandero/ComanderoLanSetupScreen';
import ComanderoPinScreen from '@/components/comandero/ComanderoPinScreen';
import ComanderoTablesScreen from '@/components/comandero/ComanderoTablesScreen';
import ComanderoOrderScreen from '@/components/comandero/ComanderoOrderScreen';
import ComanderoMyMovementsModal from '@/components/comandero/ComanderoMyMovementsModal';
import KitchenKanbanBoard, {
  mergeKdsOrdenesWithPendingLocks,
  type PendingKdsMove,
} from '@/components/cocina/KitchenKanbanBoard';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import { saveCachedEmpresaConfig } from '@/lib/empresaConfig';
import { DEFAULT_ELIANA_POS_CONFIG, syncEmpresaToPosConfig } from '@/lib/posConfig';
import { isUuidString } from '@/lib/menuDelDiaClassifier';
import {
  buildAtomicGroupConsolidationPayload,
  buildKitchenComandaThermalTicket,
  buildPrecuentaThermalTicket,
  filterOrderKitchenItems,
} from '@/lib/posSharedOrderCore';
import { normalizeCloudOrigin } from '@/lib/cloudOrigin';
import { verifyAdminSettingsAccess } from '@/lib/posApiClient';
import { resolvePrinterForAction } from '@/lib/posPeripheralManager';
import { isTicketOwnedByWaiterStrict, resolveVisibleOpenTickets } from '@/lib/posTicketVisibility';
import type { ApplyMenuDiaSurchargePayload } from '@/hooks/pos/useMenuDelDiaFlow';
import PosCompoundWizardModal from '@/components/pos/PosCompoundWizardModal';
import PosTableManualStateModal from '@/components/pos/PosTableManualStateModal';
import {
  fetchComanderoStateSmart,
  loadCachedComanderoOperarios,
  loadComanderoLanConfig,
  printComandaSmart,
  probeLanHost,
  saveComanderoLanConfig,
  sendComanderoOpSmart,
  triggerLanAutoHeal,
  waitComanderoLanChange,
  type ComanderoLanConfig,
  type ComanderoLanState,
  type ConnectionTransportMode,
} from '@/lib/comanderoLanClient';
import {
  appendOrConsolidateOptimisticItem,
  applyOptimisticManualTableState,
  applyOptimisticOpenTable,
  cancelOptimisticUncommandedOrder,
  consolidateUpdatedGroupItemInOrder,
  createOptimisticOrderBase,
  generatePosUuid,
  markOptimisticOrderCommanded,
  markOptimisticOrderPrecuenta,
  removeOptimisticPendingItem,
  updateOptimisticGroupItemInOrder,
  updateOptimisticItemQtyOrPrice,
  updateOptimisticOrderNote,
  sanitizeOrderGeneralNote,
} from '@/lib/posOptimisticEngine';
import {
  createPendingOrderIntentStore,
  type PendingOrderIntentStore,
  type ReconcileSnapshotInput,
} from '@/lib/posOptimisticReconciler';
import {
  createPosOrderMutationQueue,
  type PosOrderMutationQueue,
} from '@/lib/posOrderMutationQueue';
import {
  deserializeGroupInstanceFromItem,
  type ComposerGeneratedItemPayload,
  type PromotedGroupItemUpdate,
} from '@/lib/posGroupComposerEngine';
import { formatPeripheralTestSlip, formatThermalTicket } from '@/lib/posHardwareBridge';
import localManifestJson from '@/config/pos-release-manifest.json';
import { compareSemver } from '@/lib/posUpdater';
import {
  COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS,
  resolveComanderoPollIntervalMs,
  shouldRunFocusRefresh,
} from '@/lib/posCloudPollingPolicy';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import type {
  ComponenteCompuestoElegido,
  OperarioPos,
  PosMesa,
  PosOrden,
  PosOrdenItem,
  ProductoVenta,
} from '@/components/pos/types';

async function triggerHaptic(style: ImpactStyle = ImpactStyle.Light) {
  try {
    await Haptics.impact({ style });
  } catch {
    // ignore outside native Capacitor
  }
}

function buildComanderoOpError(res: { code?: string; error?: string }): Error & {
  status?: number;
  code?: string;
  isOffline?: boolean;
  isNetworkError?: boolean;
} {
  const code = String(res.code || '').toUpperCase();
  const msg = res.error || 'Error en operación de comandero.';
  const err = new Error(msg) as Error & {
    status?: number;
    code?: string;
    isOffline?: boolean;
    isNetworkError?: boolean;
  };
  err.code = code || undefined;

  if (
    code === 'WAITING_ESTABLISHMENT_WIFI' ||
    code === 'RESTAURANT_OFFLINE' ||
    code === 'NETWORK_ERROR' ||
    code === 'TIMEOUT' ||
    code === 'OFFLINE'
  ) {
    err.isOffline = true;
    err.isNetworkError = true;
    return err;
  }

  const httpMatch = msg.match(/Error HTTP (\d{3})/i);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    err.status = status;
    if (status >= 500) {
      err.isNetworkError = true;
    }
    return err;
  }

  err.status = 400;
  return err;
}

export default function ComanderoMobileApp() {
  const [lanConfig, setLanConfig] = useState<ComanderoLanConfig>(() => loadComanderoLanConfig());
  const [showLanSetup, setShowLanSetup] = useState(() => {
    const cfg = loadComanderoLanConfig();
    return !cfg.boundCajaId || (!cfg.deviceToken && !cfg.hostIp);
  });
  const [transportMode, setTransportMode] = useState<ConnectionTransportMode>('WAITING_ESTABLISHMENT_WIFI');
  const [lastCloudAttemptFailed, setLastCloudAttemptFailed] = useState(false);
  const [consecutiveMisses, setConsecutiveMisses] = useState(0);
  const [state, setState] = useState<ComanderoLanState>(() => ({
    mesas: [],
    ordenes: [],
    productos: [],
    categorias: [],
    operarios: loadCachedComanderoOperarios(),
  }));
  const [activeWaiter, setActiveWaiter] = useState<OperarioPos | null>(null);
  const [activeOrdenId, setActiveOrdenId] = useState<string | null>(null);
  const [explicitForeignPreviewOrderId, setExplicitForeignPreviewOrderId] = useState<string | null>(null);
  const [showKitchenKanban, setShowKitchenKanban] = useState(false);
  const [compoundTarget, setCompoundTarget] = useState<ProductoVenta | null>(null);
  const [manualStateMesaTarget, setManualStateMesaTarget] = useState<PosMesa | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryingWifi, setRetryingWifi] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const [isStandby, setIsStandby] = useState(false);
  const [documentHidden, setDocumentHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const lastSyncAtRef = useRef<number>(0);
  const lastVersionOnlineCheckAtRef = useRef<number>(0);
  const [showMyMovements, setShowMyMovements] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [showAdminAuthModal, setShowAdminAuthModal] = useState(false);
  const [adminCredDraft, setAdminCredDraft] = useState('');
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [adminAuthBusy, setAdminAuthBusy] = useState(false);
  const [apkUpdateInfo, setApkUpdateInfo] = useState<{ version: string; apkUrl: string } | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const SAVED_WAITER_KEY = 'eliana_apk_saved_waiter_v1';

  const intentStoreRef = useRef<PendingOrderIntentStore | null>(null);
  if (!intentStoreRef.current) {
    intentStoreRef.current = createPendingOrderIntentStore();
  }
  const mutationQueueRef = useRef<PosOrderMutationQueue | null>(null);
  if (!mutationQueueRef.current) {
    const q = createPosOrderMutationQueue();
    q.registerAliasResolver((k) => intentStoreRef.current?.resolveCanonicalOrderId(k) ?? k);
    mutationQueueRef.current = q;
  }
  const latestOrdenesRef = useRef<PosOrden[]>(state.ordenes);
  const latestMesasRef = useRef<PosMesa[]>(state.mesas);
  const activeOrdenIdRef = useRef<string | null>(activeOrdenId);
  activeOrdenIdRef.current = activeOrdenId;
  const transportModeRef = useRef<ConnectionTransportMode>(transportMode);
  transportModeRef.current = transportMode;
  const onlineRetryTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const syncFromServerRef = useRef<(forceFull?: boolean) => Promise<ComanderoLanState | null>>(async () => null);

  const catalogVersionRef = useRef<string | undefined>(undefined);
  const forceFullInFlightRef = useRef(false);
  const activeMesaNumeroRef = useRef<number | null>(null);
  const pollCycleRef = useRef(0);
  const debouncedSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openingOrderLockRef = useRef(false);
  const pendingKdsMovesRef = useRef<Record<string, PendingKdsMove>>({});
  const hasCatalogRef = useRef(false);
  hasCatalogRef.current = state.productos.length > 0 && state.operarios.length > 0;

  const commitOptimisticOrdersAndMesas = useCallback(
    (nextOrdenes: PosOrden[], nextMesas?: PosMesa[]) => {
      latestOrdenesRef.current = nextOrdenes;
      if (nextMesas !== undefined) {
        latestMesasRef.current = nextMesas;
      }
      setState((prev) => ({
        ...prev,
        ordenes: nextOrdenes,
        ...(nextMesas !== undefined ? { mesas: nextMesas } : {}),
      }));
    },
    []
  );

  const applyReconciledSnapshot = useCallback(
    (params: {
      incomingOrders: PosOrden[];
      incomingMesas?: PosMesa[];
      requestStartedAtMs: number;
      requestEpoch: number;
      incomingLanVersion?: number | null;
      source: ReconcileSnapshotInput['source'];
      extraStatePatch?: Partial<ComanderoLanState> | ((prev: ComanderoLanState) => Partial<ComanderoLanState>);
    }): boolean => {
      const intentStore = intentStoreRef.current!;
      if (params.incomingLanVersion != null && params.source === 'MUTATION_RESPONSE') {
        intentStore.observeLanVersion(params.incomingLanVersion, true);
      }
      const incomingWithKds = mergeKdsOrdenesWithPendingLocks(
        params.incomingOrders,
        pendingKdsMovesRef.current
      );
      const recResult = intentStore.reconcileIncomingOrdersSnapshot(
        {
          incomingOrders: incomingWithKds,
          incomingMesas: params.incomingMesas ?? latestMesasRef.current,
          currentOrders: latestOrdenesRef.current,
          currentMesas: latestMesasRef.current,
          requestStartedAtMs: params.requestStartedAtMs,
          requestEpoch: params.requestEpoch,
          incomingLanVersion: params.incomingLanVersion ?? null,
          source: params.source,
        },
        {
          activeOrderId: activeOrdenIdRef.current,
        }
      );

      if (!recResult.accepted) {
        return false;
      }

      latestOrdenesRef.current = recResult.orders;
      latestMesasRef.current = recResult.mesas;

      if (
        recResult.remappedActiveOrderId &&
        recResult.remappedActiveOrderId !== activeOrdenIdRef.current
      ) {
        activeOrdenIdRef.current = recResult.remappedActiveOrderId;
        setActiveOrdenId(recResult.remappedActiveOrderId);
      }

      setState((prev) => ({
        ...prev,
        ...(typeof params.extraStatePatch === 'function'
          ? params.extraStatePatch(prev)
          : params.extraStatePatch || {}),
        mesas: recResult.mesas,
        ordenes: recResult.orders,
      }));
      return true;
    },
    []
  );

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 2800);
  }, []);

  const themeMode = lanConfig.theme || 'LIGHT';
  const t = getComanderoTheme(themeMode);

  useEffect(() => {
    try {
      void StatusBar.setOverlaysWebView({ overlay: false });
      void StatusBar.setBackgroundColor({ color: themeMode === 'DARK' ? '#141419' : '#FFFFFF' });
      void StatusBar.setStyle({ style: themeMode === 'DARK' ? Style.Dark : Style.Light });
    } catch {
      // ignore outside native Android
    }
  }, [themeMode]);

  const handleIpAutoHealed = useCallback(
    (newIp: string) => {
      setLanConfig((prev) => {
        if (!newIp || prev.hostIp === newIp) return prev;
        const updated: ComanderoLanConfig = { ...prev, hostIp: newIp };
        saveComanderoLanConfig(updated);
        return updated;
      });
      notify('ok', `IP de Caja Principal actualizada automáticamente: ${newIp}`);
    },
    [notify]
  );

  const syncFromServer = useCallback(async (forceFull = false): Promise<ComanderoLanState | null> => {
    if (!lanConfig.boundCajaId || (!lanConfig.deviceToken && !lanConfig.hostIp)) return null;

    pollCycleRef.current += 1;
    const useLite = !forceFull && hasCatalogRef.current;

    const intentStore = intentStoreRef.current!;
    const requestStartedAtMs = Date.now();
    const requestEpoch = intentStore.getCurrentEpoch();
    const res = await fetchComanderoStateSmart(lanConfig, handleIpAutoHealed, { lite: useLite });
    setTransportMode(res.transport);
    if (res.transport === 'CLOUD_CONNECTED') {
      setLastCloudAttemptFailed(false);
    }
    if (res.unboundByAdmin) {
      const cleared: ComanderoLanConfig = {
        ...lanConfig,
        deviceToken: '',
        boundCajaId: '',
        boundCajaNombre: '',
      };
      saveComanderoLanConfig(cleared);
      setLanConfig(cleared);
      setActiveOrdenId(null);
      setActiveWaiter(null);
      setShowLanSetup(true);
      notify('err', 'Este dispositivo fue liberado desde Administración POS.');
      return null;
    }
    if (res.ok) {
      lastSyncAtRef.current = Date.now();
      setConsecutiveMisses(0);
      if (res.unchanged) {
        return res.state;
      }
      if (res.state.idMap) {
        for (const [fromId, toId] of Object.entries(res.state.idMap)) {
          if (fromId && toId) {
            intentStore.registerIdAlias(fromId, toId, 'ORDER');
          }
        }
      }
      if (!res.isLite && res.state.empresaConfig) {
        const savedEmp = saveCachedEmpresaConfig(res.state.empresaConfig);
        syncEmpresaToPosConfig(savedEmp);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('eliana-principios-updated'));
        }
      }
      const incomingCatVer = res.state.catalogVersion;
      if (!res.isLite && incomingCatVer) {
        const prevCatVer = catalogVersionRef.current;
        catalogVersionRef.current = incomingCatVer;
        if (prevCatVer && prevCatVer !== incomingCatVer && typeof window !== 'undefined') {
          window.dispatchEvent(new Event('eliana-grupos-updated'));
        }
      } else if (
        res.isLite &&
        incomingCatVer &&
        catalogVersionRef.current &&
        incomingCatVer !== catalogVersionRef.current &&
        !forceFullInFlightRef.current
      ) {
        forceFullInFlightRef.current = true;
        void syncFromServer(true).finally(() => {
          forceFullInFlightRef.current = false;
        });
      }
      const snapshotSource: ReconcileSnapshotInput['source'] =
        res.transport === 'LAN_CONNECTED' ? 'LAN_GET' : 'CLOUD_POLL';
      applyReconciledSnapshot({
        incomingOrders: res.state.ordenes,
        incomingMesas: res.state.mesas,
        requestStartedAtMs,
        requestEpoch,
        incomingLanVersion: res.state.lanVersion ?? null,
        source: snapshotSource,
        extraStatePatch: (prev) => ({
          productos:
            res.isLite || res.state.productos.length === 0 ? prev.productos : res.state.productos,
          categorias:
            res.isLite || !res.state.categorias?.length ? prev.categorias : res.state.categorias,
          operarios:
            res.isLite || res.state.operarios.length === 0 ? prev.operarios : res.state.operarios,
          cajasCatalogo: res.state.cajasCatalogo || prev.cajasCatalogo,
          dispositivos: res.state.dispositivos || prev.dispositivos,
          idMap: { ...(prev.idMap || {}), ...(res.state.idMap || {}) },
          lanVersion: res.state.lanVersion,
          catalogVersion: incomingCatVer ?? prev.catalogVersion,
          syncedAt: res.state.syncedAt,
        }),
      });
      return res.state;
    }

    setConsecutiveMisses((c) => c + 1);
    return null;
  }, [lanConfig, handleIpAutoHealed, notify, applyReconciledSnapshot]);
  syncFromServerRef.current = syncFromServer;

  useEffect(() => {
    const onVis = () => {
      setDocumentHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVis);
    let capHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        setDocumentHidden(!isActive);
      })
        .then((h) => {
          capHandle = h;
        })
        .catch(() => {});
    } catch {
      // ignore outside native Capacitor
    }
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (capHandle) void capHandle.remove().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!lanConfig.boundCajaId || (!lanConfig.deviceToken && !lanConfig.hostIp)) return;
    const pollIntervalMs = resolveComanderoPollIntervalMs({
      transportMode,
      hasActiveWaiter: Boolean(activeWaiter),
      isStandby: isStandby && !activeWaiter,
      documentHidden,
      consecutiveMisses,
    });
    if (pollIntervalMs === null) return;

    if (!hasCatalogRef.current) {
      void syncFromServer(true);
    } else if (shouldRunFocusRefresh(lastSyncAtRef.current, Date.now(), 10_000)) {
      void syncFromServer(false);
    }
    const poll = setInterval(() => {
      void syncFromServer(false);
    }, pollIntervalMs);
    return () => clearInterval(poll);
  }, [
    lanConfig.hostIp,
    lanConfig.deviceToken,
    lanConfig.boundCajaId,
    transportMode,
    activeWaiter,
    isStandby,
    documentHidden,
    consecutiveMisses,
    syncFromServer,
  ]);

  // Suscripción Long-Poll instantánea (<25ms) cuando está en Wi-Fi LAN directa
  const lanVersionRef = useRef<number>(state.lanVersion || 1);
  lanVersionRef.current = state.lanVersion || 1;
  useEffect(() => {
    if (!lanConfig.hostIp || transportMode !== 'LAN_CONNECTED') return;
    const ctrl = new AbortController();
    let active = true;
    const loop = async () => {
      while (active && !ctrl.signal.aborted) {
        const intentStore = intentStoreRef.current!;
        const requestStartedAtMs = Date.now();
        const requestEpoch = intentStore.getCurrentEpoch();
        const res = await waitComanderoLanChange(lanConfig, lanVersionRef.current, ctrl.signal);
        if (!active || ctrl.signal.aborted) break;
        if (res.ok && !res.unchanged) {
          lanVersionRef.current = res.state.lanVersion || lanVersionRef.current + 1;
          if (res.state.idMap) {
            for (const [fromId, toId] of Object.entries(res.state.idMap)) {
              if (fromId && toId) {
                intentStore.registerIdAlias(fromId, toId, 'ORDER');
              }
            }
          }
          if (
            res.state.catalogVersion &&
            catalogVersionRef.current &&
            res.state.catalogVersion !== catalogVersionRef.current &&
            !forceFullInFlightRef.current
          ) {
            forceFullInFlightRef.current = true;
            void syncFromServer(true).finally(() => {
              forceFullInFlightRef.current = false;
            });
          }
          applyReconciledSnapshot({
            incomingOrders: res.state.ordenes,
            incomingMesas: res.state.mesas,
            requestStartedAtMs,
            requestEpoch,
            incomingLanVersion: res.state.lanVersion ?? null,
            source: 'LAN_WAIT',
            extraStatePatch: {
              lanVersion: res.state.lanVersion,
              syncedAt: res.state.syncedAt,
            },
          });
        } else if (!res.ok) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }
    };
    void loop();
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [lanConfig, transportMode, applyReconciledSnapshot, syncFromServer]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!activeWaiter) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const isF4 = e.key === 'F4' && !e.shiftKey;
      const isAltL = e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l';
      const isCtrlShiftL = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'l';
      if (!isF4 && !isAltL && !isCtrlShiftL) return;
      e.preventDefault();
      setActiveOrdenId(null);
      setActiveWaiter(null);
      setIsStandby(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeWaiter]);

  useEffect(() => {
    let active = true;
    const base = normalizeCloudOrigin(lanConfig.cloudUrl);
    const fetchWithAbort = (url: string, timeoutMs = 3000): Promise<Response> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      return fetch(url, { cache: 'no-store', signal: controller?.signal }).finally(() => {
        if (timer) clearTimeout(timer);
      });
    };

    const cachedEmp = loadCachedEmpresaConfig();
    const hasCachedEmpresa = Boolean(
      cachedEmp && typeof cachedEmp.nombre_comercial === 'string' && cachedEmp.nombre_comercial.trim()
    );
    if (!hasCachedEmpresa && !lanConfig.hostIp) {
      fetchWithAbort(`${base}/api/empresa`, 3000)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('empresa_http_error'))))
        .then((d) => {
          if (!active || !d?.empresa) return;
          setLastCloudAttemptFailed(false);
          const emp = saveCachedEmpresaConfig(d.empresa);
          syncEmpresaToPosConfig(emp);
        })
        .catch(() => {
          if (active) setLastCloudAttemptFailed(true);
        });
    }

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const checkApkVersion = (isRetry = false) => {
      fetchWithAbort(`${base}/api/pos/version`, 3000)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('version_http_error'))))
        .then((v) => {
          if (!active || !v?.appVersion) return;
          setLastCloudAttemptFailed(false);
          const localVer = String((localManifestJson as { appVersion?: string }).appVersion || '0.0.0');
          if (compareSemver(String(v.appVersion), localVer) > 0) {
            setApkUpdateInfo({
              version: String(v.appVersion),
              apkUrl: String(v.androidApkUrl || `${base}/api/pos/download-apk`),
            });
          } else {
            setApkUpdateInfo(null);
          }
        })
        .catch(() => {
          if (!active) return;
          setLastCloudAttemptFailed(true);
          if (!isRetry && !retryTimer) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (active) checkApkVersion(true);
            }, 6000);
          }
        });
    };
    const onOnline = () => {
      if (!active) return;
      setConsecutiveMisses(0);
      onlineRetryTimersRef.current.forEach((id) => clearTimeout(id));
      onlineRetryTimersRef.current = [];
      for (const delayMs of [400, 3_000, 8_000]) {
        const timerId = setTimeout(() => {
          if (!active) return;
          const mode = transportModeRef.current;
          if (mode !== 'WAITING_ESTABLISHMENT_WIFI' && mode !== 'RESTAURANT_OFFLINE') {
            onlineRetryTimersRef.current.forEach((id) => clearTimeout(id));
            onlineRetryTimersRef.current = [];
            return;
          }
          void syncFromServerRef.current(false);
        }, delayMs);
        onlineRetryTimersRef.current.push(timerId);
      }
      if (!shouldRunFocusRefresh(lastVersionOnlineCheckAtRef.current, Date.now(), 30_000)) return;
      lastVersionOnlineCheckAtRef.current = Date.now();
      checkApkVersion(true);
    };
    window.addEventListener('online', onOnline);
    checkApkVersion(false);
    const verTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      checkApkVersion(true);
    }, 2 * 60 * 60 * 1000);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      onlineRetryTimersRef.current.forEach((id) => clearTimeout(id));
      onlineRetryTimersRef.current = [];
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(verTimer);
    };
  }, [lanConfig.cloudUrl, lanConfig.hostIp]);

  // Sonda liviana exclusiva en estado degradado (0 sondas cuando está conectado)
  useEffect(() => {
    const isDegraded =
      transportMode === 'WAITING_ESTABLISHMENT_WIFI' || transportMode === 'RESTAURANT_OFFLINE';
    if (!isDegraded) {
      onlineRetryTimersRef.current.forEach((id) => clearTimeout(id));
      onlineRetryTimersRef.current = [];
      return;
    }
    if (showLanSetup || documentHidden || (isStandby && !activeWaiter)) return;
    if (!lanConfig.boundCajaId || (!lanConfig.deviceToken && !lanConfig.hostIp)) return;

    let cancelled = false;
    let probeInFlight = false;
    const cloudBase = normalizeCloudOrigin(lanConfig.cloudUrl);

    const runDegradedProbe = async () => {
      if (cancelled || probeInFlight) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      probeInFlight = true;
      try {
        let healthy = false;
        if (lanConfig.hostIp) {
          const lanRes = await probeLanHost(lanConfig.hostIp, lanConfig.port || 4545, 1200);
          if (lanRes?.ok === true) healthy = true;
        }
        if (!healthy && lanConfig.deviceToken && !cancelled) {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
          try {
            const res = await fetch(`${cloudBase}/api/health`, {
              method: 'GET',
              cache: 'no-store',
              signal: controller?.signal,
            });
            if (res.ok) {
              const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
              if (data?.ok === true) healthy = true;
            }
          } catch {
            // fallo transitorio de red/DNS; siguiente ciclo reintentará
          } finally {
            if (timer) clearTimeout(timer);
          }
        }
        if (!cancelled && healthy) {
          setConsecutiveMisses(0);
          void syncFromServer(false);
        }
      } finally {
        probeInFlight = false;
      }
    };

    const probeTimer = setInterval(() => {
      void runDegradedProbe();
    }, COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(probeTimer);
    };
  }, [
    transportMode,
    showLanSetup,
    documentHidden,
    isStandby,
    activeWaiter,
    lanConfig.boundCajaId,
    lanConfig.hostIp,
    lanConfig.port,
    lanConfig.deviceToken,
    lanConfig.cloudUrl,
    syncFromServer,
  ]);

  // Transición transparente si la orden temp-*/off-ord-* se graduó a UUID en Supabase; solo salir si la mesa realmente se liberó/facturó y venció el settle
  useEffect(() => {
    if (!activeOrdenId) {
      activeMesaNumeroRef.current = null;
      return;
    }
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const canonicalActiveId = intentStore.resolveCanonicalOrderId(activeOrdenId) ?? activeOrdenId;

    const found = state.ordenes.find(
      (o) =>
        o.id === activeOrdenId ||
        o.id === canonicalActiveId ||
        intentStore.areEquivalentOrderIds(o.id, activeOrdenId)
    );
    if (found && (found.estado === 'ABIERTA' || found.estado === 'PRECUENTA')) {
      activeMesaNumeroRef.current = found.mesa_numero ?? activeMesaNumeroRef.current;
      if (found.id !== activeOrdenId) {
        intentStore.registerIdAlias(activeOrdenId, found.id, 'ORDER');
        activeOrdenIdRef.current = found.id;
        setActiveOrdenId(found.id);
      }
      return;
    }

    // Verificar si la misma mesa sigue abierta bajo un nuevo UUID
    if (activeMesaNumeroRef.current !== null) {
      const sameMesaOpen = state.ordenes.find(
        (o) =>
          o.mesa_numero === activeMesaNumeroRef.current &&
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')
      );
      if (sameMesaOpen) {
        intentStore.registerIdAlias(activeOrdenId, sameMesaOpen.id, 'ORDER');
        activeOrdenIdRef.current = sameMesaOpen.id;
        setActiveOrdenId(sameMesaOpen.id);
        return;
      }
    }

    if (
      mutationQueue.hasInFlightMutations() ||
      mutationQueue.getPendingCount(activeOrdenId) > 0 ||
      intentStore.isOrderProtected(activeOrdenId)
    ) {
      return;
    }

    activeOrdenIdRef.current = null;
    setActiveOrdenId(null);
    activeMesaNumeroRef.current = null;
    notify('ok', 'Mesa actualizada o liberada desde Caja.');
  }, [state.ordenes, activeOrdenId, notify]);

  // Botón físico / gesto Atrás nativo en Android
  const navStateRef = useRef({ showLanSetup, compoundTarget, activeOrdenId, activeWaiter });
  navStateRef.current = { showLanSetup, compoundTarget, activeOrdenId, activeWaiter };

  useEffect(() => {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('backButton', () => {
        const cur = navStateRef.current;
        if (cur.compoundTarget) {
          setCompoundTarget(null);
          return;
        }
        if (cur.showLanSetup && lanConfig.hostIp && lanConfig.boundCajaId) {
          setShowLanSetup(false);
          return;
        }
        if (cur.activeOrdenId) {
          setActiveOrdenId(null);
          return;
        }
        if (cur.activeWaiter) {
          setActiveWaiter(null);
        }
      }).then((h) => {
        listenerHandle = h;
      });
    } catch {
      // ignore outside native Capacitor
    }
    return () => {
      if (listenerHandle) void listenerHandle.remove();
    };
  }, [lanConfig.hostIp, lanConfig.boundCajaId]);

  const activeOrden = useMemo(() => {
    if (!activeOrdenId) return null;
    const intentStore = intentStoreRef.current;
    const canonical = intentStore?.resolveCanonicalOrderId(activeOrdenId) ?? activeOrdenId;
    return (
      state.ordenes.find(
        (o) =>
          o.id === activeOrdenId ||
          o.id === canonical ||
          Boolean(intentStore?.areEquivalentOrderIds(o.id, activeOrdenId))
      ) || null
    );
  }, [state.ordenes, activeOrdenId]);

  const activeWaiterIdentity = useMemo(
    () =>
      activeWaiter?.nombre_cajero
        ? {
            id: activeWaiter.id,
            username: activeWaiter.username,
            nombre: activeWaiter.nombre_cajero,
          }
        : null,
    [activeWaiter?.id, activeWaiter?.username, activeWaiter?.nombre_cajero]
  );

  const activeTicketVisibility = useMemo(
    () =>
      resolveVisibleOpenTickets({
        openOrders: state.ordenes.filter(
          (o) => o.estado === 'ABIERTA' || o.estado === 'PRECUENTA'
        ),
        visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
        activeWaiter: activeWaiterIdentity,
        currentActiveOrderId: activeOrdenId,
        explicitForeignPreviewOrderId,
      }),
    [state.ordenes, activeWaiterIdentity, activeOrdenId, explicitForeignPreviewOrderId]
  );

  const isActiveOrderForeign = Boolean(
    activeOrden &&
      (activeTicketVisibility.isActiveOrderForeignReadOnly ||
        !isTicketOwnedByWaiterStrict(activeOrden, activeWaiterIdentity))
  );

  const activeMesa = useMemo(() => {
    if (!activeOrden?.mesa_numero) return null;
    return state.mesas.find((m) => m.numero === activeOrden.mesa_numero) || null;
  }, [state.mesas, activeOrden?.mesa_numero]);

  const handleToggleTheme = () => {
    const nextTheme = themeMode === 'DARK' ? 'LIGHT' : 'DARK';
    const nextCfg: ComanderoLanConfig = { ...lanConfig, theme: nextTheme };
    setLanConfig(nextCfg);
    saveComanderoLanConfig(nextCfg);
  };

  const handleManualRetryWifi = async () => {
    setRetryingWifi(true);
    try {
      const ok = await syncFromServer();
      if (!ok) {
        await triggerLanAutoHeal(lanConfig, handleIpAutoHealed);
        await syncFromServer();
      }
    } finally {
      setRetryingWifi(false);
    }
  };

  const handleOpenMesa = (mesa: PosMesa) => {
    if (!activeWaiter || openingOrderLockRef.current) return;
    if (mesa.orden_activa_id) {
      const targetOrd = state.ordenes.find((o) => o.id === mesa.orden_activa_id);
      const isForeignMesa =
        targetOrd !== undefined
          ? !isTicketOwnedByWaiterStrict(targetOrd, activeWaiterIdentity)
          : !isTicketOwnedByWaiterStrict(
              { id: mesa.orden_activa_id, mesero_nombre: mesa.mesero_actual, canal_venta: 'SALON_MESA' },
              activeWaiterIdentity
            );
      setExplicitForeignPreviewOrderId(isForeignMesa ? mesa.orden_activa_id : null);
      activeMesaNumeroRef.current = mesa.numero;
      setActiveOrdenId(mesa.orden_activa_id);
      return;
    }
    const existingOpen = state.ordenes.find(
      (o) =>
        (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
        o.mesa_numero === mesa.numero
    );
    if (existingOpen) {
      const isForeignExisting = !isTicketOwnedByWaiterStrict(existingOpen, activeWaiterIdentity);
      setExplicitForeignPreviewOrderId(isForeignExisting ? existingOpen.id : null);
      activeMesaNumeroRef.current = mesa.numero;
      setActiveOrdenId(existingOpen.id);
      return;
    }
    setExplicitForeignPreviewOrderId(null);

    openingOrderLockRef.current = true;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const newUuid = generatePosUuid();
    const opt = applyOptimisticOpenTable({
      ordenes: latestOrdenesRef.current,
      mesas: latestMesasRef.current,
      mesaNumero: mesa.numero,
      cajaNombre: lanConfig.boundCajaNombre || 'COMANDERO',
      cajeroNombre: activeWaiter.nombre_cajero,
      meseroNombre: activeWaiter.nombre_cajero,
      ordenId: newUuid,
    });
    const { token: orderToken } = intentStore.beginOrderMutation(newUuid);
    intentStore.recordPendingCreatedOrder(opt.orden);
    intentStore.recordMesaPatch(mesa.numero, {
      estado: 'OCUPADA',
      orden_activa_id: opt.orden.id,
      mesero_actual: activeWaiter.nombre_cajero,
    });
    commitOptimisticOrdersAndMesas(opt.ordenes, opt.mesas);
    activeMesaNumeroRef.current = mesa.numero;
    activeOrdenIdRef.current = opt.orden.id;
    setActiveOrdenId(opt.orden.id);
    void triggerHaptic(ImpactStyle.Light);
    openingOrderLockRef.current = false;

    void mutationQueue
      .enqueue({
        orderKey: newUuid,
        tableLocks: [mesa.numero],
        actionName: 'ABRIR_O_AGREGAR_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrderId,
            canal_venta: 'SALON_MESA',
            mesa_numero: mesa.numero,
            mesero_nombre: activeWaiter.nombre_cajero,
            cajero_nombre: activeWaiter.nombre_cajero,
            items: [],
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          if (res.orden?.id && res.orden.id !== resolvedOrderId) {
            intentStore.registerIdAlias(resolvedOrderId, res.orden.id, 'ORDER');
            intentStore.registerIdAlias(newUuid, res.orden.id, 'ORDER');
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: newUuid, mesaNumero: mesa.numero });
          intentStore.endOrderMutation(newUuid, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo abrir la mesa.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(newUuid, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(newUuid, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleCreateParaLlevar = () => {
    if (!activeWaiter || openingOrderLockRef.current) return;
    openingOrderLockRef.current = true;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const newUuid = generatePosUuid();
    const newOrd = createOptimisticOrderBase({
      id: newUuid,
      cajaNombre: lanConfig.boundCajaNombre || 'COMANDERO',
      cajeroNombre: activeWaiter.nombre_cajero,
      meseroNombre: activeWaiter.nombre_cajero,
      canalVenta: 'MOSTRADOR_LLEVAR',
    });
    const { token: orderToken } = intentStore.beginOrderMutation(newUuid);
    intentStore.recordPendingCreatedOrder(newOrd);
    commitOptimisticOrdersAndMesas([newOrd, ...latestOrdenesRef.current]);
    activeOrdenIdRef.current = newUuid;
    setActiveOrdenId(newUuid);
    void triggerHaptic(ImpactStyle.Light);
    openingOrderLockRef.current = false;

    void mutationQueue
      .enqueue({
        orderKey: newUuid,
        actionName: 'ABRIR_O_AGREGAR_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrderId,
            canal_venta: 'MOSTRADOR_LLEVAR',
            mesero_nombre: activeWaiter.nombre_cajero,
            cajero_nombre: activeWaiter.nombre_cajero,
            items: [],
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          if (res.orden?.id && res.orden.id !== resolvedOrderId) {
            intentStore.registerIdAlias(resolvedOrderId, res.orden.id, 'ORDER');
            intentStore.registerIdAlias(newUuid, res.orden.id, 'ORDER');
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: newUuid });
          intentStore.endOrderMutation(newUuid, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo crear el pedido.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(newUuid, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(newUuid, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const scheduleQuickLanSync = useCallback(() => {
    if (debouncedSyncTimerRef.current) clearTimeout(debouncedSyncTimerRef.current);
    if (transportMode !== 'LAN_CONNECTED') return;
    debouncedSyncTimerRef.current = setTimeout(() => {
      const q = mutationQueueRef.current;
      if (!q || (!q.hasInFlightMutations() && q.getPendingCount() === 0)) {
        void syncFromServer(false);
      }
    }, 350);
  }, [transportMode, syncFromServer]);

  const addProductDirect = (
    prod: ProductoVenta,
    componentes?: ComponenteCompuestoElegido[],
    extraUnitPrice = 0,
    notas?: string,
    cantidad = 1
  ): string | void => {
    if (!activeOrden || !activeWaiter) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const unitPrice = Number(prod.precio_total || 0) + extraUnitPrice;
    const tempItemId = generatePosUuid();
    const safeProductoId = isUuidString(prod.id) ? prod.id : null;
    const targetOrderId = activeOrden.id;
    const canal = activeOrden.canal_venta;
    const mesaNum = activeOrden.mesa_numero;
    const waiterName = activeWaiter.nombre_cajero;
    const hasCompoundComponents = Array.isArray(componentes) && componentes.length > 0;
    const itemBase = {
      id: tempItemId,
      producto_id: safeProductoId,
      codigo_producto: prod.codigo,
      nombre_producto: prod.nombre,
      categoria: prod.categoria,
      estacion_comanda: 'COCINA_PARRILLA' as const,
      cantidad,
      unidad: 'Und',
      precio_unitario: unitPrice,
      tarifa_impuesto: prod.tarifa_impoconsumo ?? 8,
      notas_comanda: notas || null,
      componentes_compuesto: componentes || null,
    };

    const currentOrdenes = latestOrdenesRef.current;
    let consolidatedItem: PosOrdenItem | null = null;
    let nextOrdenes: PosOrden[];
    if (!hasCompoundComponents) {
      const preview = appendOrConsolidateOptimisticItem(currentOrdenes, targetOrderId, itemBase);
      nextOrdenes = preview.ordenes;
      if (preview.consolidated) {
        consolidatedItem = preview.item;
      }
    } else {
      nextOrdenes = currentOrdenes.map((ord) => {
        if (ord.id !== targetOrderId) return ord;
        const nextItems: PosOrdenItem[] = [
          ...(ord.items || []),
          {
            ...itemBase,
            orden_id: ord.id,
            subtotal: Math.round(cantidad * unitPrice),
            estado_comanda: 'PENDIENTE',
          },
        ];
        const nextSub = nextItems
          .filter((i) => i.estado_comanda !== 'ANULADO')
          .reduce((a, b) => a + Number(b.subtotal || 0), 0);
        return {
          ...ord,
          items: nextItems,
          subtotal_bruto: nextSub,
          gran_total: Math.max(
            0,
            nextSub - Number(ord.descuento || 0) + Number(ord.propina || 0) + Number(ord.costo_domicilio || 0)
          ),
        };
      });
    }

    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    if (consolidatedItem) {
      intentStore.recordItemPatch(targetOrderId, consolidatedItem.id, {
        cantidad: consolidatedItem.cantidad,
        subtotal: consolidatedItem.subtotal,
        precio_unitario: consolidatedItem.precio_unitario,
      });
    } else {
      intentStore.recordPendingCreatedItem(targetOrderId, {
        ...itemBase,
        orden_id: targetOrderId,
        subtotal: Math.round(cantidad * unitPrice),
        estado_comanda: 'PENDIENTE',
      });
    }

    // 1. Actualización optimista síncrona en <1ms
    commitOptimisticOrdersAndMesas(nextOrdenes);
    void triggerHaptic(ImpactStyle.Light);

    // 2. Envío secuencial por cola FIFO
    const canonicalItemIdForCoalesce = consolidatedItem
      ? intentStore.resolveCanonicalItemId(consolidatedItem.id) ?? consolidatedItem.id
      : undefined;

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        coalesceKey: canonicalItemIdForCoalesce ? `QTY:${canonicalItemIdForCoalesce}` : undefined,
        actionName: consolidatedItem ? 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD' : 'ABRIR_O_AGREGAR_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          if (consolidatedItem) {
            const resolvedItemId =
              intentStore.resolveCanonicalItemId(consolidatedItem.id) ?? consolidatedItem.id;
            const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
              orden_id: resolvedOrderId,
              item_id: resolvedItemId,
              cantidad: consolidatedItem.cantidad,
              precio_unitario: consolidatedItem.precio_unitario,
              notas_comanda: consolidatedItem.notas_comanda ?? null,
            });
            if (!res.success) {
              throw buildComanderoOpError(res);
            }
            if (typeof res.lanVersion === 'number') {
              intentStore.observeLanVersion(res.lanVersion, true);
            }
            return res;
          }
          const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrderId,
            canal_venta: canal,
            mesa_numero: mesaNum,
            mesero_nombre: waiterName,
            items: [
              {
                id: tempItemId,
                producto_id: safeProductoId,
                codigo_producto: prod.codigo,
                nombre_producto: prod.nombre,
                categoria: prod.categoria,
                cantidad,
                precio_unitario: unitPrice,
                notas_comanda: notas || null,
                componentes_compuesto: componentes || null,
              },
            ],
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          if (res.orden?.id && res.orden.id !== resolvedOrderId) {
            intentStore.registerIdAlias(resolvedOrderId, res.orden.id, 'ORDER');
          }
          const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
          const matched =
            realItems.find((ri) => ri.id === tempItemId) ||
            [...realItems]
              .reverse()
              .find((ri) => (ri.producto_id || '') === (safeProductoId || '') && ri.estado_comanda !== 'ANULADO');
          if (matched?.id && matched.id !== tempItemId) {
            intentStore.registerIdAlias(tempItemId, matched.id, 'ITEM');
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({
            orderId: targetOrderId,
            itemId: consolidatedItem ? consolidatedItem.id : tempItemId,
          });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo agregar el producto.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });

    return consolidatedItem?.id || tempItemId;
  };

  const handleApplyMenuDiaSurcharge = (payload: ApplyMenuDiaSurchargePayload) => {
    if (!activeOrden || !activeWaiter) return;
    const recargo = Math.round(Number(payload.surcharge || 0));
    if (recargo <= 0 || recargo > 20000) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = payload.ordenId || activeOrden.id;
    const surchargeKey = `${payload.menuGroupId}:${recargo}`;

    const patchedItems: Array<{ id: string; patch: Partial<PosOrdenItem> }> = [];
    const nextOrdenes = latestOrdenesRef.current.map((ord) => {
      if (ord.id !== targetOrderId) return ord;
      let updated = false;
      const nextItems = (ord.items || []).map((it) => {
        if (it.estado_comanda === 'ANULADO') return it;
        const comps = Array.isArray(it.componentes_compuesto) ? it.componentes_compuesto : [];
        const matchesItem =
          (payload.itemId && it.id === payload.itemId) ||
          (comps.some((c) => c.grupo === 'MENU_GRUPO' && c.opcion === payload.menuGroupId) &&
            comps.some((c) => c.grupo === 'MENU_ROL' && c.opcion === 'PROTEINA'));
        if (!matchesItem) return it;
        if (comps.some((c) => c.grupo === 'RECARGO_APLICADO' && c.opcion === surchargeKey)) {
          return it;
        }
        updated = true;
        const nextPrecio = Math.max(0, Math.round(Number(it.precio_unitario || 0)) + recargo);
        const nextSub = Math.round(Math.max(0.01, Number(it.cantidad || 1)) * nextPrecio);
        const tarifa = Number(it.tarifa_impuesto ?? 8);
        const nextImp =
          tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;
        const nextComps = [...comps, { grupo: 'RECARGO_APLICADO', opcion: surchargeKey }];
        patchedItems.push({
          id: it.id,
          patch: {
            precio_unitario: nextPrecio,
            subtotal: nextSub,
            impuesto_valor: nextImp,
            componentes_compuesto: nextComps,
          },
        });
        return {
          ...it,
          precio_unitario: nextPrecio,
          subtotal: nextSub,
          impuesto_valor: nextImp,
          componentes_compuesto: nextComps,
        };
      });
      if (!updated) return ord;
      const nextSub = nextItems
        .filter((i) => i.estado_comanda !== 'ANULADO')
        .reduce((a, b) => a + Number(b.subtotal || 0), 0);
      return {
        ...ord,
        items: nextItems,
        subtotal_bruto: nextSub,
        gran_total: Math.max(
          0,
          nextSub - Number(ord.descuento || 0) + Number(ord.propina || 0) + Number(ord.costo_domicilio || 0)
        ),
      };
    });

    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    for (const pi of patchedItems) {
      intentStore.recordItemPatch(targetOrderId, pi.id, pi.patch);
    }
    commitOptimisticOrdersAndMesas(nextOrdenes);

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'APLICAR_RECARGO_MENU_DIA',
        execute: async ({ resolvedOrderId }) => {
          const resolvedItemId = payload.itemId
            ? intentStore.resolveCanonicalItemId(payload.itemId) ?? payload.itemId
            : payload.itemId;
          const res = await sendComanderoOpSmart(lanConfig, 'APLICAR_RECARGO_MENU_DIA', {
            orden_id: resolvedOrderId,
            item_id: resolvedItemId,
            menu_group_id: payload.menuGroupId,
            recargo,
            surcharge_key: surchargeKey,
            idempotency_key: surchargeKey,
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          for (const pi of patchedItems) {
            intentStore.rollbackIntentOn4xx({ orderId: targetOrderId, itemId: pi.id });
          }
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo aplicar el recargo.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleAddProduct = (
    prod: ProductoVenta,
    componentes?: ComponenteCompuestoElegido[],
    extraUnitPrice = 0,
    notas?: string
  ): string | void => {
    if (isActiveOrderForeign) return;
    if ((prod.grupos_compuesto?.length || 0) > 0 && !componentes) {
      setCompoundTarget(prod);
      return;
    }
    return addProductDirect(prod, componentes, extraUnitPrice, notas);
  };

  const handleAddGroupItems = (groupItems: ComposerGeneratedItemPayload[]) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || !activeWaiter || groupItems.length === 0) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const canal = activeOrden.canal_venta;
    const mesaNum = activeOrden.mesa_numero;
    const waiterName = activeWaiter.nombre_cajero;

    const prepared: Array<{
      tempId: string;
      safeProdId: string | null;
      source: ComposerGeneratedItemPayload;
      consolidatedItem?: PosOrdenItem;
      createdItem?: PosOrdenItem;
    }> = [];

    let nextOrdenes = latestOrdenesRef.current;
    for (const gItem of groupItems) {
      const tempId = generatePosUuid();
      const safeProdId = isUuidString(gItem.producto_id) ? gItem.producto_id : null;
      const prodMatch = state.productos.find((p) => p.id === gItem.producto_id);
      const itemInput = {
        id: tempId,
        producto_id: safeProdId,
        codigo_producto: gItem.codigo_producto,
        nombre_producto: gItem.nombre_producto,
        categoria: prodMatch?.categoria || 'PLATOS',
        estacion_comanda: 'COCINA_PARRILLA' as const,
        cantidad: gItem.cantidad,
        unidad: 'Und',
        precio_unitario: gItem.precio_unitario,
        tarifa_impuesto: gItem.tarifa_impuesto,
        notas_comanda: gItem.notas_comanda || null,
        componentes_compuesto: gItem.componentes_compuesto,
      };
      const resOpt = appendOrConsolidateOptimisticItem(nextOrdenes, targetOrderId, itemInput);
      nextOrdenes = resOpt.ordenes;
      prepared.push({
        tempId,
        safeProdId,
        source: gItem,
        consolidatedItem: resOpt.consolidated ? resOpt.item : undefined,
        createdItem: resOpt.consolidated ? undefined : resOpt.item,
      });
    }

    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    for (const p of prepared) {
      if (p.consolidatedItem) {
        intentStore.recordItemPatch(targetOrderId, p.consolidatedItem.id, {
          cantidad: p.consolidatedItem.cantidad,
          subtotal: p.consolidatedItem.subtotal,
          precio_unitario: p.consolidatedItem.precio_unitario,
          notas_comanda: p.consolidatedItem.notas_comanda,
          componentes_compuesto: p.consolidatedItem.componentes_compuesto,
        });
      } else if (p.createdItem) {
        intentStore.recordPendingCreatedItem(targetOrderId, p.createdItem);
      }
    }

    commitOptimisticOrdersAndMesas(nextOrdenes);
    void triggerHaptic(ImpactStyle.Light);

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'ABRIR_O_AGREGAR_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          const consolidated = prepared.filter((p) => Boolean(p.consolidatedItem));
          const toInsert = prepared.filter((p) => !p.consolidatedItem);

          for (const p of consolidated) {
            const cItem = p.consolidatedItem!;
            const resolvedItemId =
              intentStore.resolveCanonicalItemId(cItem.id) ?? cItem.id;
            const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_GRUPO_ORDEN', {
              orden_id: resolvedOrderId,
              item_id: resolvedItemId,
              group_instance_id: p.source.group_instance_id,
              producto_id: cItem.producto_id,
              codigo_producto: cItem.codigo_producto,
              nombre_producto: cItem.nombre_producto,
              cantidad: cItem.cantidad,
              precio_unitario: cItem.precio_unitario,
              notas_comanda: cItem.notas_comanda,
              componentes_compuesto: cItem.componentes_compuesto,
            });
            if (!res.success) {
              throw buildComanderoOpError(res);
            }
            if (typeof res.lanVersion === 'number') {
              intentStore.observeLanVersion(res.lanVersion, true);
            }
          }

          if (toInsert.length > 0) {
            const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
              orden_id: resolvedOrderId,
              canal_venta: canal,
              mesa_numero: mesaNum,
              mesero_nombre: waiterName,
              items: toInsert.map((p) => {
                const prodMatch = state.productos.find((prod) => prod.id === p.source.producto_id);
                return {
                  id: p.tempId,
                  producto_id: p.safeProdId,
                  codigo_producto: p.source.codigo_producto,
                  nombre_producto: p.source.nombre_producto,
                  categoria: prodMatch?.categoria || 'General',
                  cantidad: p.source.cantidad,
                  precio_unitario: p.source.precio_unitario,
                  notas_comanda: p.source.notas_comanda || null,
                  componentes_compuesto: p.source.componentes_compuesto,
                };
              }),
            });
            if (!res.success) {
              throw buildComanderoOpError(res);
            }
            if (typeof res.lanVersion === 'number') {
              intentStore.observeLanVersion(res.lanVersion, true);
            }
            if (res.orden?.id && res.orden.id !== resolvedOrderId) {
              intentStore.registerIdAlias(resolvedOrderId, res.orden.id, 'ORDER');
            }
            const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
            for (const p of toInsert) {
              const matched =
                realItems.find((ri) => ri.id === p.tempId) ||
                realItems.find(
                  (ri) =>
                    deserializeGroupInstanceFromItem(ri)?.meta.group_instance_id ===
                    p.source.group_instance_id
                );
              if (matched?.id && matched.id !== p.tempId) {
                intentStore.registerIdAlias(p.tempId, matched.id, 'ITEM');
              }
            }
          }
          return { success: true };
        },
        onDefinitive4xxRollback: (err) => {
          for (const p of prepared) {
            intentStore.rollbackIntentOn4xx({
              orderId: targetOrderId,
              itemId: p.consolidatedItem ? p.consolidatedItem.id : p.tempId,
            });
          }
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo agregar el grupo.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleUpdateGroupItem = (payload: ComposerGeneratedItemPayload, explicitItemId?: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || !activeWaiter) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const safeProductoId = isUuidString(payload.producto_id) ? payload.producto_id : null;
    const currentOrder =
      latestOrdenesRef.current.find(
        (o) => o.id === targetOrderId || intentStore.areEquivalentOrderIds(o.id, targetOrderId)
      ) || activeOrden;
    const matchedInOrder = (currentOrder.items || []).find((it) => {
      if (it.estado_comanda !== 'PENDIENTE') return false;
      if (explicitItemId && it.id === explicitItemId) return true;
      return deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === payload.group_instance_id;
    });
    const rawItemId = matchedInOrder?.id || explicitItemId || '';

    const patchObj = {
      group_instance_id: payload.group_instance_id,
      producto_id: safeProductoId,
      codigo_producto: payload.codigo_producto,
      nombre_producto: payload.nombre_producto,
      cantidad: payload.cantidad,
      precio_unitario: payload.precio_unitario,
      tarifa_impuesto: payload.tarifa_impuesto,
      notas_comanda: payload.notas_comanda,
      componentes_compuesto: payload.componentes_compuesto,
    };

    const previewUpdated = updateOptimisticGroupItemInOrder(
      latestOrdenesRef.current,
      targetOrderId,
      rawItemId,
      patchObj
    );
    const consPreview = consolidateUpdatedGroupItemInOrder(
      previewUpdated,
      targetOrderId,
      rawItemId,
      payload.group_instance_id
    );

    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    const consRemovedId = consPreview.consolidatedIntoItem ? consPreview.removedItemId : null;
    if (consRemovedId) {
      intentStore.markItemDeleted({
        itemId: consRemovedId,
        orderId: targetOrderId,
        groupInstanceId: payload.group_instance_id ?? null,
      });
    }
    if (consPreview.consolidatedIntoItem) {
      const targetItem = consPreview.consolidatedIntoItem;
      intentStore.recordItemPatch(targetOrderId, targetItem.id, {
        cantidad: targetItem.cantidad,
        precio_unitario: targetItem.precio_unitario,
        subtotal: targetItem.subtotal,
        notas_comanda: targetItem.notas_comanda,
        componentes_compuesto: targetItem.componentes_compuesto,
      });
    } else if (rawItemId) {
      intentStore.recordItemPatch(targetOrderId, rawItemId, {
        producto_id: safeProductoId,
        codigo_producto: payload.codigo_producto,
        nombre_producto: payload.nombre_producto,
        cantidad: payload.cantidad,
        precio_unitario: payload.precio_unitario,
        tarifa_impuesto: payload.tarifa_impuesto,
        notas_comanda: payload.notas_comanda,
        componentes_compuesto: payload.componentes_compuesto,
      });
    }

    commitOptimisticOrdersAndMesas(consPreview.ordenes);
    void triggerHaptic(ImpactStyle.Light);

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'ACTUALIZAR_ITEM_GRUPO_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          if (consPreview.consolidatedIntoItem && consPreview.removedItemId) {
            const targetItem = consPreview.consolidatedIntoItem;
            const resolvedTargetId =
              intentStore.resolveCanonicalItemId(targetItem.id) ?? targetItem.id;
            const resolvedRemovedId =
              intentStore.resolveCanonicalItemId(consPreview.removedItemId) ??
              consPreview.removedItemId;
            const atomic = buildAtomicGroupConsolidationPayload({
              ordenId: resolvedOrderId,
              targetItemId: resolvedTargetId,
              mergeAndRemoveItemId: resolvedRemovedId,
              groupInstanceId: payload.group_instance_id,
              productoId: targetItem.producto_id,
              codigoProducto: targetItem.codigo_producto,
              nombreProducto: targetItem.nombre_producto,
              cantidad: targetItem.cantidad,
              precioUnitario: targetItem.precio_unitario,
              subtotal: targetItem.subtotal,
              componentesJson: targetItem.componentes_compuesto,
              nota: targetItem.notas_comanda ?? null,
            });
            const resAtomic = await sendComanderoOpSmart(lanConfig, atomic.action, atomic.payload);
            if (!resAtomic.success) {
              throw buildComanderoOpError(resAtomic);
            }
            if (typeof resAtomic.lanVersion === 'number') {
              intentStore.observeLanVersion(resAtomic.lanVersion, true);
            }
            return resAtomic;
          }
          const resolvedItemId = rawItemId
            ? intentStore.resolveCanonicalItemId(rawItemId) ?? rawItemId
            : '';
          const atomic = buildAtomicGroupConsolidationPayload({
            ordenId: resolvedOrderId,
            targetItemId: resolvedItemId,
            groupInstanceId: payload.group_instance_id,
            productoId: safeProductoId,
            codigoProducto: payload.codigo_producto,
            nombreProducto: payload.nombre_producto,
            cantidad: payload.cantidad,
            precioUnitario: payload.precio_unitario,
            componentesJson: payload.componentes_compuesto,
            nota: payload.notas_comanda,
          });
          const res = await sendComanderoOpSmart(lanConfig, atomic.action, atomic.payload);
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({
            orderId: targetOrderId,
            itemId: consRemovedId || rawItemId || undefined,
          });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo actualizar la selección del menú.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleChangeQty = (item: PosOrdenItem, delta: number) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || delta === 0) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;

    // Leer SIEMPRE la última cantidad optimista vigente (jamás del closure viejo)
    const currentOrder = latestOrdenesRef.current.find(
      (o) => o.id === targetOrderId || intentStore.areEquivalentOrderIds(o.id, targetOrderId)
    );
    const canonicalItemId = intentStore.resolveCanonicalItemId(item.id) ?? item.id;
    const latestItem =
      currentOrder?.items?.find(
        (it) =>
          it.id === item.id ||
          it.id === canonicalItemId ||
          (intentStore.resolveCanonicalItemId(it.id) ?? it.id) === canonicalItemId
      ) ?? (delta > 0 ? item : null);

    if (!latestItem) return;

    if (delta > 0 && latestItem.estado_comanda !== 'PENDIENTE') {
      addProductDirect(
        {
          id: latestItem.producto_id || '',
          codigo: latestItem.codigo_producto,
          nombre: latestItem.nombre_producto,
          categoria: latestItem.categoria,
          precio_total: Number(latestItem.precio_unitario || 0),
          precio_neto: Number(latestItem.precio_unitario || 0),
          tarifa_impoconsumo: latestItem.tarifa_impuesto,
        },
        latestItem.componentes_compuesto || undefined,
        0,
        latestItem.notas_comanda || undefined,
        delta
      );
      return;
    }

    const nextQty = Number(latestItem.cantidad || 1) + delta;
    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    const groupInstanceId =
      deserializeGroupInstanceFromItem(latestItem)?.meta.group_instance_id ?? null;

    if (nextQty <= 0) {
      intentStore.markItemDeleted({
        itemId: latestItem.id,
        orderId: targetOrderId,
        groupInstanceId,
      });
    } else {
      const nextSub = Math.round(nextQty * Number(latestItem.precio_unitario || 0));
      intentStore.recordItemPatch(targetOrderId, latestItem.id, {
        cantidad: nextQty,
        subtotal: nextSub,
      });
    }

    // 1. Actualización optimista síncrona inmediata
    const nextOrdenes =
      nextQty <= 0
        ? removeOptimisticPendingItem(latestOrdenesRef.current, targetOrderId, latestItem.id)
        : updateOptimisticItemQtyOrPrice(
            latestOrdenesRef.current,
            targetOrderId,
            latestItem.id,
            nextQty
          );
    commitOptimisticOrdersAndMesas(nextOrdenes);
    void triggerHaptic(ImpactStyle.Light);

    // 2. Encolar con coalescencia por ítem canónico
    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        coalesceKey: `QTY:${canonicalItemId}`,
        actionName: nextQty <= 0 ? 'ANULAR_ITEM_ORDEN' : 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
        execute: async ({ resolvedOrderId }) => {
          const resolvedItemId =
            intentStore.resolveCanonicalItemId(latestItem.id) ?? latestItem.id;
          const res =
            nextQty <= 0
              ? await sendComanderoOpSmart(lanConfig, 'ANULAR_ITEM_ORDEN', {
                  orden_id: resolvedOrderId,
                  item_id: resolvedItemId,
                })
              : await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
                  orden_id: resolvedOrderId,
                  item_id: resolvedItemId,
                  cantidad: nextQty,
                  precio_unitario: Number(latestItem.precio_unitario || 0),
                });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({
            orderId: targetOrderId,
            itemId: latestItem.id,
          });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo actualizar la cantidad.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleUpdateNote = (item: PosOrdenItem, note: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const cleanNote = note.trim();
    const canonicalItemId = intentStore.resolveCanonicalItemId(item.id) ?? item.id;
    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    intentStore.recordItemPatch(targetOrderId, item.id, { notas_comanda: cleanNote });
    commitOptimisticOrdersAndMesas(
      updateOptimisticItemQtyOrPrice(
        latestOrdenesRef.current,
        targetOrderId,
        item.id,
        item.cantidad,
        item.precio_unitario,
        cleanNote
      )
    );

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        coalesceKey: `NOTE_ITEM:${canonicalItemId}`,
        actionName: 'ACTUALIZAR_NOTA_ITEM',
        execute: async ({ resolvedOrderId }) => {
          const resolvedItemId = intentStore.resolveCanonicalItemId(item.id) ?? item.id;
          const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_NOTA_ITEM', {
            orden_id: resolvedOrderId,
            item_id: resolvedItemId,
            notas_comanda: cleanNote,
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: targetOrderId, itemId: item.id });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo guardar la nota.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleUpdateOrderNote = (note: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const cleanObs = sanitizeOrderGeneralNote(note);
    const canonicalOrderId = intentStore.resolveCanonicalOrderId(targetOrderId) ?? targetOrderId;
    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    intentStore.recordOrderPatch(targetOrderId, { observaciones: cleanObs });
    commitOptimisticOrdersAndMesas(
      updateOptimisticOrderNote(latestOrdenesRef.current, targetOrderId, cleanObs)
    );

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        coalesceKey: `NOTE_ORD:${canonicalOrderId}`,
        actionName: 'ACTUALIZAR_NOTA_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_NOTA_ORDEN', {
            orden_id: resolvedOrderId,
            observaciones: cleanObs,
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: targetOrderId });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo guardar la nota del ticket.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleRemoveItem = (item: PosOrdenItem) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    if (item.estado_comanda !== 'PENDIENTE') {
      notify('err', 'Este producto ya fue comandado; requiere autorización en Caja.');
      return;
    }
    const groupInstanceId = deserializeGroupInstanceFromItem(item)?.meta.group_instance_id ?? null;
    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    intentStore.markItemDeleted({
      itemId: item.id,
      orderId: targetOrderId,
      groupInstanceId,
    });
    commitOptimisticOrdersAndMesas(
      removeOptimisticPendingItem(latestOrdenesRef.current, targetOrderId, item.id)
    );
    void triggerHaptic(ImpactStyle.Light);

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'ANULAR_ITEM_ORDEN',
        execute: async ({ resolvedOrderId }) => {
          const resolvedItemId = intentStore.resolveCanonicalItemId(item.id) ?? item.id;
          const res = await sendComanderoOpSmart(lanConfig, 'ANULAR_ITEM_ORDEN', {
            orden_id: resolvedOrderId,
            item_id: resolvedItemId,
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: targetOrderId, itemId: item.id });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo quitar el producto.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleCancelUncommandedOrder = () => {
    if (!activeOrden) return;
    const hasCommanded = (activeOrden.items || []).some(
      (it) => it.estado_comanda === 'COMANDADO' || Boolean(it.comandado_at)
    );
    if (hasCommanded) {
      notify('err', 'Este ticket ya fue comandado; requiere autorización en Caja.');
      return;
    }
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const rawId = activeOrden.id;
    const mesaNum = activeOrden.mesa_numero;
    const { token: orderToken } = intentStore.beginOrderMutation(rawId);
    intentStore.markOrderDeleted(rawId, 'CANCELLED');
    if (mesaNum) {
      intentStore.recordMesaPatch(mesaNum, {
        estado: 'LIBRE',
        orden_activa_id: null,
        mesero_actual: null,
      });
    }
    const next = cancelOptimisticUncommandedOrder(
      latestOrdenesRef.current,
      latestMesasRef.current,
      rawId
    );
    commitOptimisticOrdersAndMesas(next.ordenes, next.mesas);
    activeMesaNumeroRef.current = null;
    activeOrdenIdRef.current = null;
    setActiveOrdenId(null);
    void triggerHaptic(ImpactStyle.Medium);
    notify('ok', 'Ticket cancelado y mesa liberada.');

    void mutationQueue
      .enqueue({
        orderKey: rawId,
        tableLocks: mesaNum ? [mesaNum] : undefined,
        actionName: 'ANULAR_ORDEN_COMPLETA',
        execute: async ({ resolvedOrderId }) => {
          const res = await sendComanderoOpSmart(lanConfig, 'ANULAR_ORDEN_COMPLETA', {
            orden_id: resolvedOrderId,
            motivo: 'Ticket sin comandar cancelado desde comandero',
            cajero_nombre: activeWaiter?.nombre_cajero,
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({
            orderId: rawId,
            mesaNumero: mesaNum ?? undefined,
          });
          intentStore.endOrderMutation(rawId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo cancelar el ticket.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(rawId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(rawId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleCancelCommandedOrder = async (payload: { motivo: string; authorizer_pin: string }) => {
    if (!activeOrden || !activeWaiter) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const rawId = activeOrden.id;
    const mesaNum = activeOrden.mesa_numero;
    const res = await mutationQueue.enqueue({
      orderKey: rawId,
      tableLocks: mesaNum ? [mesaNum] : undefined,
      actionName: 'ANULAR_ORDEN_COMPLETA',
      execute: async ({ resolvedOrderId }) => {
        const opRes = await sendComanderoOpSmart(lanConfig, 'ANULAR_ORDEN_COMPLETA', {
          orden_id: resolvedOrderId,
          motivo: payload.motivo,
          authorizer_pin: payload.authorizer_pin,
          cajero_nombre: activeWaiter.nombre_cajero,
        });
        if (!opRes.success) {
          throw new Error(opRes.error || 'No se pudo autorizar la cancelación del ticket.');
        }
        return opRes;
      },
    });
    intentStore.markOrderDeleted(rawId, 'CANCELLED');
    if (mesaNum) {
      intentStore.recordMesaPatch(mesaNum, {
        estado: 'LIBRE',
        orden_activa_id: null,
        mesero_actual: null,
      });
    }
    const next = cancelOptimisticUncommandedOrder(
      latestOrdenesRef.current,
      latestMesasRef.current,
      rawId
    );
    commitOptimisticOrdersAndMesas(next.ordenes, next.mesas);
    activeMesaNumeroRef.current = null;
    activeOrdenIdRef.current = null;
    setActiveOrdenId(null);
    void triggerHaptic(ImpactStyle.Medium);
    notify('ok', `Ticket cancelado (Autorizó: ${res.authorizerName || 'Administrador'}).`);
    void syncFromServer(false);
  };

  const handleSendComanda = (
    promotedUpdates?: PromotedGroupItemUpdate[],
    meta?: { idempotencyKey?: string; notaGeneral?: string }
  ) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || !activeWaiter) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const resolvedPrintOrderId = intentStore.resolveCanonicalOrderId(targetOrderId) ?? targetOrderId;
    const cleanNotaGeneral =
      meta?.notaGeneral !== undefined
        ? meta.notaGeneral.trim()
        : (activeOrden.observaciones || '').trim();
    const promotedByItemId = new Map<string, PromotedGroupItemUpdate>();
    if (promotedUpdates && promotedUpdates.length > 0) {
      for (const u of promotedUpdates) {
        promotedByItemId.set(u.item_id, u);
      }
    }
    const activeItems = (activeOrden.items || [])
      .filter((it) => it.estado_comanda !== 'ANULADO')
      .map((it) => {
        const promo = promotedByItemId.get(it.id);
        return promo ? { ...it, componentes_compuesto: promo.componentes_compuesto } : it;
      });
    const comandables = filterOrderKitchenItems(activeItems, state.productos, state.categorias);
    const pendingItems = comandables.filter((it) => it.estado_comanda === 'PENDIENTE');
    const isResend = pendingItems.length === 0 && comandables.length > 0;
    const itemsToPrint = isResend ? comandables : pendingItems;
    if (comandables.length === 0) {
      notify('ok', 'Estos productos no requieren comanda en cocina.');
      activeMesaNumeroRef.current = null;
      activeOrdenIdRef.current = null;
      setActiveOrdenId(null);
      return;
    }
    const snapshotOrden = activeOrden;
    const waiterName = activeWaiter.nombre_cajero;

    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    if (meta?.notaGeneral !== undefined) {
      intentStore.recordOrderPatch(targetOrderId, { observaciones: cleanNotaGeneral });
    }
    for (const it of pendingItems) {
      const promo = promotedByItemId.get(it.id);
      intentStore.recordItemPatch(targetOrderId, it.id, {
        estado_comanda: 'COMANDADO',
        ...(promo ? { componentes_compuesto: promo.componentes_compuesto } : {}),
      });
    }

    let nextOrdenes = latestOrdenesRef.current;
    if (promotedUpdates && promotedUpdates.length > 0) {
      nextOrdenes = nextOrdenes.map((ord) => {
        if (ord.id !== targetOrderId) return ord;
        return {
          ...ord,
          items: (ord.items || []).map((it) => {
            const promo = promotedByItemId.get(it.id);
            return promo ? { ...it, componentes_compuesto: promo.componentes_compuesto } : it;
          }),
        };
      });
    }
    nextOrdenes = markOptimisticOrderCommanded(nextOrdenes, targetOrderId).map((ord) =>
      ord.id === targetOrderId && meta?.notaGeneral !== undefined
        ? { ...ord, observaciones: cleanNotaGeneral }
        : ord
    );
    commitOptimisticOrdersAndMesas(nextOrdenes);
    void triggerHaptic(ImpactStyle.Medium);
    notify('ok', isResend ? 'Reenvío de comanda enviado a cocina.' : 'Comanda enviada a cocina.');
    activeMesaNumeroRef.current = null;
    activeOrdenIdRef.current = null;
    setActiveOrdenId(null);

    if (itemsToPrint.length > 0) {
      const ticket = formatThermalTicket(
        buildKitchenComandaThermalTicket({
          orden: snapshotOrden,
          items: itemsToPrint,
          cajaNombre: lanConfig.boundCajaNombre || 'Comandero Móvil',
          cajeroNombre: waiterName,
          meseroNombre: waiterName,
          notaGeneral:
            meta?.notaGeneral !== undefined
              ? cleanNotaGeneral
              : snapshotOrden.observaciones || null,
          isResend,
          footer: `Mesero: ${waiterName}`,
        })
      );
      const currentCaja =
        (state.cajasCatalogo || []).find((c) => c.id === lanConfig.boundCajaId) || null;
      const resolvedCmdPrinter = resolvePrinterForAction({
        purpose: 'COMANDA',
        currentCaja,
        cajasCatalogo: state.cajasCatalogo || [],
        dispositivos: state.dispositivos || [],
        fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
      });
      void printComandaSmart(
        lanConfig,
        ticket,
        resolvedCmdPrinter.direccion || '',
        resolvedPrintOrderId,
        'COCINA',
        resolvedCmdPrinter.targetLanHost ? { overrideHostIp: resolvedCmdPrinter.targetLanHost } : undefined
      ).catch(() => {});
    }

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'ENVIAR_COMANDA',
        execute: async ({ resolvedOrderId }) => {
          if (promotedUpdates && promotedUpdates.length > 0) {
            for (const promo of promotedUpdates) {
              const matchedItem = (snapshotOrden.items || []).find((it) => it.id === promo.item_id);
              if (!matchedItem) continue;
              const resolvedItemId =
                intentStore.resolveCanonicalItemId(promo.item_id) ?? promo.item_id;
              const promoRes = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_GRUPO_ORDEN', {
                orden_id: resolvedOrderId,
                item_id: resolvedItemId,
                group_instance_id: promo.group_instance_id,
                producto_id: matchedItem.producto_id,
                codigo_producto: matchedItem.codigo_producto,
                nombre_producto: matchedItem.nombre_producto,
                cantidad: matchedItem.cantidad,
                precio_unitario: matchedItem.precio_unitario,
                notas_comanda: matchedItem.notas_comanda,
                componentes_compuesto: promo.componentes_compuesto,
              });
              if (!promoRes.success) {
                throw buildComanderoOpError(promoRes);
              }
            }
          }
          const payload: Record<string, unknown> = {
            orden_id: resolvedOrderId,
            solo_pendientes: true,
          };
          if (meta?.idempotencyKey) payload.idempotency_key = meta.idempotencyKey;
          if (meta?.notaGeneral !== undefined) payload.nota_general = cleanNotaGeneral;
          const res = await sendComanderoOpSmart(lanConfig, 'ENVIAR_COMANDA', payload);
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({ orderId: targetOrderId });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo enviar la comanda.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handlePrintPrecuenta = () => {
    if (!activeOrden) return;
    const intentStore = intentStoreRef.current!;
    const mutationQueue = mutationQueueRef.current!;
    const targetOrderId = activeOrden.id;
    const snapshotOrden = activeOrden;
    const mesaNum = snapshotOrden.mesa_numero;
    const { token: orderToken } = intentStore.beginOrderMutation(targetOrderId);
    intentStore.recordOrderPatch(targetOrderId, { estado: 'PRECUENTA' });
    if (mesaNum) {
      intentStore.recordMesaPatch(mesaNum, { estado: 'PRECUENTA_IMPRESA' });
    }
    const next = markOptimisticOrderPrecuenta(
      latestOrdenesRef.current,
      latestMesasRef.current,
      targetOrderId
    );
    commitOptimisticOrdersAndMesas(next.ordenes, next.mesas);
    void triggerHaptic(ImpactStyle.Light);
    notify('ok', 'Precuenta enviada a impresora.');

    const resolvedOrdId = intentStore.resolveCanonicalOrderId(targetOrderId) ?? targetOrderId;
    const prevPrintSeq = Number(
      (
        latestMesasRef.current.find((m) => m.orden_activa_id === targetOrderId) as
          | { precuenta_impresa_count?: number }
          | undefined
      )?.precuenta_impresa_count || 0
    );
    const nextPrintSeq = prevPrintSeq + 1;
    const precuentaJobKey = `precuenta:${resolvedOrdId}:${nextPrintSeq}`;

    const precuentaConsecutivo = mesaNum
      ? `MESA-${mesaNum}`
      : `ORD-${String(resolvedOrdId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}`;

    let precuentaTicketText = '';
    let precuentaPrinterAddr = '';
    let lanPrintPromise: Promise<{ success: boolean; error?: string }> | null = null;

    if (lanConfig.hostIp) {
      const activos = (snapshotOrden.items || []).filter((it) => it.estado_comanda !== 'ANULADO');
      const waiterName = activeWaiter?.nombre_cajero || snapshotOrden.mesero_nombre || 'Mesero';
      const currentCaja =
        (state.cajasCatalogo || []).find((c) => c.id === lanConfig.boundCajaId) || null;
      const resolvedPrinter = resolvePrinterForAction({
        purpose: 'PRECUENTA',
        currentCaja,
        cajasCatalogo: state.cajasCatalogo || [],
        dispositivos: state.dispositivos || [],
        fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
      });
      precuentaPrinterAddr = resolvedPrinter.direccion || '';
      precuentaTicketText = formatThermalTicket(
        buildPrecuentaThermalTicket({
          orden: snapshotOrden,
          itemsActivos: activos,
          cajaNombre: lanConfig.boundCajaNombre || 'Comandero Móvil',
          cajeroNombre: waiterName,
          meseroNombre: waiterName,
          footer: `Solicitada desde ${lanConfig.boundCajaNombre || 'Comandero Móvil'}`,
        })
      );
      lanPrintPromise = printComandaSmart(
        lanConfig,
        precuentaTicketText,
        precuentaPrinterAddr,
        resolvedOrdId,
        'PRECUENTA',
        {
          lanOnly: true,
          jobKey: precuentaJobKey,
          ticketKind: 'PRECUENTA',
          title: 'PRECUENTA',
          consecutivo: precuentaConsecutivo,
          ...(resolvedPrinter.targetLanHost ? { overrideHostIp: resolvedPrinter.targetLanHost } : {}),
        }
      ).catch(() => ({ success: false, error: 'LAN print error' }));
    }

    void mutationQueue
      .enqueue({
        orderKey: targetOrderId,
        actionName: 'IMPRIMIR_PRECUENTA',
        execute: async ({ resolvedOrderId }) => {
          const lanPrintRes = lanPrintPromise ? await lanPrintPromise : null;
          const alreadyPrintedViaLan = Boolean(lanPrintRes?.success);
          const res = await sendComanderoOpSmart(lanConfig, 'IMPRIMIR_PRECUENTA', {
            orden_id: resolvedOrderId,
            cajero_nombre: activeWaiter?.nombre_cajero,
            ...(alreadyPrintedViaLan ? { skip_queue_print: true } : {}),
          });
          if (!res.success) {
            throw buildComanderoOpError(res);
          }
          if (typeof res.lanVersion === 'number') {
            intentStore.observeLanVersion(res.lanVersion, true);
          }
          if (lanPrintRes && !lanPrintRes.success && precuentaTicketText && !('content' in res && res.content)) {
            await printComandaSmart(
              lanConfig,
              precuentaTicketText,
              precuentaPrinterAddr,
              resolvedOrderId,
              'PRECUENTA',
              {
                jobKey: precuentaJobKey,
                ticketKind: 'PRECUENTA',
                title: 'PRECUENTA',
                consecutivo: precuentaConsecutivo,
              }
            ).catch(() => {});
          }
          return res;
        },
        onDefinitive4xxRollback: (err) => {
          intentStore.rollbackIntentOn4xx({
            orderId: targetOrderId,
            mesaNumero: mesaNum ?? undefined,
          });
          intentStore.endOrderMutation(targetOrderId, orderToken, { failed4xx: true });
          notify('err', err.message || 'No se pudo imprimir precuenta.');
          void syncFromServer(false);
        },
      })
      .then(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      })
      .catch(() => {
        intentStore.endOrderMutation(targetOrderId, orderToken, { settleMs: 6000 });
        scheduleQuickLanSync();
      });
  };

  const handleTestPrintTerminal = async () => {
    if (!activeWaiter || testingPrint) return;
    setTestingPrint(true);
    try {
      const currentCaja =
        (state.cajasCatalogo || []).find((c) => c.id === lanConfig.boundCajaId) || null;
      const resolvedCmdPrinter = resolvePrinterForAction({
        purpose: 'COMANDA',
        currentCaja,
        cajasCatalogo: state.cajasCatalogo || [],
        dispositivos: state.dispositivos || [],
        fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
      });
      const printerName = resolvedCmdPrinter.dispositivo?.nombre || 'Impresora de Comandas';
      const printerAddr = resolvedCmdPrinter.direccion || '';
      const testSlip = formatPeripheralTestSlip({
        nombre: `${lanConfig.boundCajaNombre || 'Comandero'} -> ${printerName}`,
        conexion: resolvedCmdPrinter.targetLanHost ? 'LAN_DIRECTA' : 'PUENTE_COMANDERO',
        direccion: printerAddr || 'DEFAULT',
        anchoMm: resolvedCmdPrinter.anchoPapel,
      });
      const res = await printComandaSmart(
        lanConfig,
        testSlip,
        printerAddr,
        'test',
        'COCINA',
        resolvedCmdPrinter.targetLanHost
          ? { overrideHostIp: resolvedCmdPrinter.targetLanHost }
          : undefined
      );
      if (res.success) {
        notify('ok', `Ticket de prueba enviado a ${printerName}.`);
      } else {
        notify('err', res.error || 'No se pudo enviar la prueba de impresión.');
      }
    } finally {
      setTestingPrint(false);
    }
  };

  const requestOpenAdminLanSetup = useCallback(() => {
    setAdminCredDraft('');
    setAdminAuthError(null);
    setShowAdminAuthModal(true);
  }, []);

  const handleVerifyAdminLanSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminCredDraft.trim() || adminAuthBusy) return;
    setAdminAuthBusy(true);
    setAdminAuthError(null);
    try {
      const res = await verifyAdminSettingsAccess(adminCredDraft.trim(), {
        lanHost: lanConfig.hostIp ? `${lanConfig.hostIp}:${lanConfig.port}` : null,
        lanKey: lanConfig.lanKey || null,
        operarios: state.operarios,
      });
      if (res.ok) {
        setShowAdminAuthModal(false);
        setAdminCredDraft('');
        setShowLanSetup(true);
      } else if (res.code === 'INSUFFICIENT_PERMISSIONS') {
        setAdminAuthError('El usuario no tiene permisos de Administrador para abrir Ajustes.');
      } else if (res.code === 'NO_CONNECTION') {
        setAdminAuthError('Sin conexión para validar credenciales en este momento.');
      } else {
        setAdminAuthError('PIN o contraseña de Administrador incorrectos.');
      }
    } finally {
      setAdminAuthBusy(false);
    }
  };

  const hostLabel = lanConfig.hostIp ? `${lanConfig.hostIp}:${lanConfig.port}` : 'Nube ELIANA';
  const isBound = Boolean(lanConfig.boundCajaId && (lanConfig.deviceToken || lanConfig.hostIp));
  const showWifiLockOverlay =
    !showLanSetup &&
    isBound &&
    (transportMode === 'RESTAURANT_OFFLINE' ||
      (transportMode === 'WAITING_ESTABLISHMENT_WIFI' && consecutiveMisses >= 2));

  return (
    <>
      {toast && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-[100] px-4 py-2 border font-mono text-xs font-bold max-w-[92vw] text-center ${
            toast.type === 'ok'
              ? 'bg-[#111111] border-[#2E2E38] text-white'
              : 'bg-[#BE123C] border-[#BE123C] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {!bootSplashDone && (
        <ElianaBootSplash
          ready={true}
          minDurationMs={950}
          onFinished={() => setBootSplashDone(true)}
        />
      )}

      {showLanSetup ? (
        <ComanderoLanSetupScreen
          initialConfig={lanConfig}
          themeMode={themeMode}
          canCancel={isBound}
          updateAvailableVersion={apkUpdateInfo?.version || null}
          onTriggerUpdate={
            apkUpdateInfo
              ? () => {
                  window.open(apkUpdateInfo.apkUrl, '_blank', 'noopener,noreferrer');
                }
              : undefined
          }
          onCancel={() => setShowLanSetup(false)}
          onConnected={(nextCfg) => {
            saveComanderoLanConfig(nextCfg);
            setLanConfig(nextCfg);
            setConsecutiveMisses(0);
            setShowLanSetup(false);
          }}
        />
      ) : showKitchenKanban ? (
        <div className="fixed inset-0 w-full h-dvh-safe overflow-hidden">
          <KitchenKanbanBoard
            ordenes={state.ordenes}
            nowMs={nowMs}
            themeMode={themeMode}
            busy={busy}
            onRefresh={() => void syncFromServer()}
            onBack={() => setShowKitchenKanban(false)}
            backLabel="Salir de Cocina"
            onMoveEstado={async (ordenId, nextEstado) => {
              pendingKdsMovesRef.current[ordenId] = {
                estado: nextEstado,
                expiresAt: Date.now() + 8000,
              };
              setState((prev) => ({
                ...prev,
                ordenes: prev.ordenes.map((o) =>
                  o.id === ordenId
                    ? { ...o, estado_cocina: nextEstado, cocina_updated_at: new Date().toISOString() }
                    : o
                ),
              }));
              const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ESTADO_COCINA', {
                orden_id: ordenId,
                estado_cocina: nextEstado,
              });
              if (!res.success) {
                delete pendingKdsMovesRef.current[ordenId];
              }
              void syncFromServer();
            }}
          />
        </div>
      ) : isStandby && !activeWaiter ? (
        <ElianaBrandStandbyScreen
          terminalLabel={lanConfig.boundCajaNombre}
          hasPendingUpdate={Boolean(apkUpdateInfo?.version)}
          targetUpdateVersion={apkUpdateInfo?.version || null}
          onInstallAndRestart={
            apkUpdateInfo
              ? () => {
                  window.open(apkUpdateInfo.apkUrl, '_blank', 'noopener,noreferrer');
                }
              : undefined
          }
          onWake={() => setIsStandby(false)}
        />
      ) : !activeWaiter ? (
        <ComanderoPinScreen
          operarios={state.operarios}
          hostLabel={hostLabel}
          boundCajaNombre={lanConfig.boundCajaNombre}
          transportMode={transportMode}
          themeMode={themeMode}
          lanHost={lanConfig.hostIp}
          lanPort={lanConfig.port}
          lanKey={lanConfig.lanKey}
          cloudBridgeConfig={{
            cloudUrl: lanConfig.cloudUrl,
            deviceToken: lanConfig.deviceToken,
            deviceId: lanConfig.deviceId,
          }}
          pauseKeyboardCapture={showAdminAuthModal}
          updateAvailableVersion={apkUpdateInfo?.version || null}
          onTriggerUpdate={
            apkUpdateInfo
              ? () => {
                  window.open(apkUpdateInfo.apkUrl, '_blank', 'noopener,noreferrer');
                }
              : undefined
          }
          onToggleTheme={handleToggleTheme}
          onOpenLanSetup={requestOpenAdminLanSetup}
          onOpenKitchenKanban={() => setShowKitchenKanban(true)}
          onRefreshState={() => void syncFromServer()}
          onSelectWaiter={(w) => {
            void triggerHaptic(ImpactStyle.Light);
            try {
              localStorage.removeItem(SAVED_WAITER_KEY);
            } catch {}
            setActiveWaiter(w);
          }}
        />
      ) : activeOrden ? (
        <ComanderoOrderScreen
          orden={activeOrden}
          mesa={activeMesa}
          productos={state.productos}
          categorias={state.categorias}
          busy={busy}
          themeMode={themeMode}
          isForeignOrder={isActiveOrderForeign}
          onBackToTables={() => {
            setExplicitForeignPreviewOrderId(null);
            setActiveOrdenId(null);
          }}
          onAddProduct={handleAddProduct}
          onAddGroupItems={handleAddGroupItems}
          onUpdateGroupItem={handleUpdateGroupItem}
          onApplyMenuDiaSurcharge={handleApplyMenuDiaSurcharge}
          onChangeQty={(it, d) => void handleChangeQty(it, d)}
          onUpdateNote={(it, n) => void handleUpdateNote(it, n)}
          onUpdateOrderNote={(n) => void handleUpdateOrderNote(n)}
          onRemoveItem={(it) => void handleRemoveItem(it)}
          onSendComanda={(promoted, meta) => void handleSendComanda(promoted, meta)}
          onNotify={notify}
          onPrintPrecuenta={() => void handlePrintPrecuenta()}
          onCancelUncommandedOrder={() => handleCancelUncommandedOrder()}
          onCancelCommandedOrder={handleCancelCommandedOrder}
          waiterName={activeWaiter.nombre_cajero}
          onSwitchWaiter={() => {
            try {
              localStorage.removeItem(SAVED_WAITER_KEY);
            } catch {}
            setActiveOrdenId(null);
            setActiveWaiter(null);
            setIsStandby(false);
            setExplicitForeignPreviewOrderId(null);
          }}
        />
      ) : (
        <ComanderoTablesScreen
          waiter={activeWaiter}
          mesas={state.mesas}
          ordenes={state.ordenes}
          hostLabel={hostLabel}
          boundCajaNombre={lanConfig.boundCajaNombre}
          transportMode={transportMode}
          nowMs={nowMs}
          themeMode={themeMode}
          updateAvailableVersion={apkUpdateInfo?.version || null}
          onTriggerUpdate={
            apkUpdateInfo
              ? () => {
                  window.open(apkUpdateInfo.apkUrl, '_blank', 'noopener,noreferrer');
                }
              : undefined
          }
          onToggleTheme={handleToggleTheme}
          onOpenLanSetup={requestOpenAdminLanSetup}
          onOpenKitchenKanban={() => setShowKitchenKanban(true)}
          onOpenMyMovements={() => setShowMyMovements(true)}
          onTestPrint={() => void handleTestPrintTerminal()}
          testingPrint={testingPrint}
          onRefreshState={() => void syncFromServer()}
          onLogoutWaiter={() => {
            try {
              localStorage.removeItem(SAVED_WAITER_KEY);
            } catch {}
            setActiveOrdenId(null);
            setActiveWaiter(null);
            setIsStandby(false);
            setExplicitForeignPreviewOrderId(null);
          }}
          onSelectMesa={(m) => void handleOpenMesa(m)}
          onManageManualTableState={(m) => setManualStateMesaTarget(m)}
          onSelectOrdenParaLlevar={(o) => {
            setExplicitForeignPreviewOrderId(null);
            setActiveOrdenId(o.id);
          }}
          onCreateParaLlevar={() => void handleCreateParaLlevar()}
        />
      )}

      {showWifiLockOverlay && (
        <div
          data-pos-theme={themeMode}
          className={`fixed inset-0 z-[90] ${t.canvas} bg-opacity-95 flex items-center justify-center p-5`}
        >
          <div className={`w-full max-w-sm ${t.surface} border ${t.border} p-5 space-y-4 text-center`}>
            <div className="w-12 h-12 mx-auto border border-rose-500/40 bg-rose-500/10 text-rose-500 flex items-center justify-center">
              <WifiOff className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-rose-500`}>
                {transportMode === 'RESTAURANT_OFFLINE'
                  ? 'RESTAURANTE SIN INTERNET'
                  : 'SIN CONEXIÓN'}
              </div>
              <h2 className="text-base font-bold">
                {transportMode === 'RESTAURANT_OFFLINE'
                  ? 'Caja Principal está operando sin internet local'
                  : 'Esperando conexión para sincronizar comandas'}
              </h2>
              <p className={`text-xs ${t.muted} leading-relaxed`}>
                {transportMode === 'RESTAURANT_OFFLINE'
                  ? `Para no perder pedidos en cocina mientras regresa el internet en el local, registra temporalmente los pedidos en los comanderos por cable o en Caja.`
                  : `La comandera ${lanConfig.boundCajaNombre} perdió conexión tanto con internet como con la red local.`}
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={retryingWifi}
                onClick={() => void handleManualRetryWifi()}
                className={`w-full h-11 ${t.primaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60`}
              >
                {retryingWifi ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                <span>{retryingWifi ? 'Buscando Caja Principal...' : 'Reintentar Conexión'}</span>
              </button>
              <button
                type="button"
                onClick={requestOpenAdminLanSetup}
                className={`w-full h-10 border ${t.secondaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer`}
              >
                <Settings className="w-4 h-4" />
                <span>Ajustes de Red / Terminal</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {manualStateMesaTarget && activeWaiter && (
        <PosTableManualStateModal
          mesa={manualStateMesaTarget}
          busy={busy}
          onClose={() => setManualStateMesaTarget(null)}
          onOpenNewOrderOnMesa={(mesaObj) => {
            setManualStateMesaTarget(null);
            handleOpenMesa(mesaObj);
          }}
          onSubmitState={async ({ mesa, estadoManual, motivo }) => {
            setManualStateMesaTarget(null);
            const intentStore = intentStoreRef.current!;
            const mutationQueue = mutationQueueRef.current!;
            const orderKey = mesa.orden_activa_id || `mesa-${mesa.numero}`;
            const { token: orderToken } = intentStore.beginOrderMutation(orderKey);
            const nextMesas = applyOptimisticManualTableState({
              mesas: latestMesasRef.current,
              mesaId: mesa.id,
              mesaNumero: mesa.numero,
              estadoManual,
              motivo,
              usuarioNombre: activeWaiter.nombre_cajero,
              meseroNombre: activeWaiter.nombre_cajero,
            });
            const patchedMesa = nextMesas.find((m) => m.numero === mesa.numero);
            if (patchedMesa) {
              intentStore.recordMesaPatch(mesa.numero, {
                estado: patchedMesa.estado,
                estado_manual: patchedMesa.estado_manual,
                mesero_actual: patchedMesa.mesero_actual,
              });
            }
            commitOptimisticOrdersAndMesas(latestOrdenesRef.current, nextMesas);
            void triggerHaptic(ImpactStyle.Light);
            notify(
              'ok',
              estadoManual
                ? `${mesa.nombre} actualizada.`
                : `${mesa.nombre} liberada.`
            );
            void mutationQueue
              .enqueue({
                orderKey,
                tableLocks: [mesa.numero],
                actionName: 'CAMBIAR_ESTADO_MANUAL_MESA',
                execute: async () => {
                  const res = await sendComanderoOpSmart(lanConfig, 'CAMBIAR_ESTADO_MANUAL_MESA', {
                    mesa_id: mesa.id,
                    mesa_numero: mesa.numero,
                    estado_manual: estadoManual,
                    motivo,
                    cajero_nombre: activeWaiter.nombre_cajero,
                    mesero_nombre: activeWaiter.nombre_cajero,
                  });
                  if (!res.success) {
                    throw buildComanderoOpError(res);
                  }
                  if (typeof res.lanVersion === 'number') {
                    intentStore.observeLanVersion(res.lanVersion, true);
                  }
                  return res;
                },
                onDefinitive4xxRollback: (err) => {
                  intentStore.rollbackIntentOn4xx({ mesaNumero: mesa.numero });
                  intentStore.endOrderMutation(orderKey, orderToken, { failed4xx: true });
                  notify('err', err.message || 'No se pudo actualizar el estado de la mesa.');
                  void syncFromServer(false);
                },
              })
              .then(() => {
                intentStore.endOrderMutation(orderKey, orderToken, { settleMs: 6000 });
                scheduleQuickLanSync();
              })
              .catch(() => {
                intentStore.endOrderMutation(orderKey, orderToken, { settleMs: 6000 });
                scheduleQuickLanSync();
              });
          }}
        />
      )}

      {showMyMovements && activeWaiter && (
        <ComanderoMyMovementsModal
          isOpen={showMyMovements}
          waiterName={activeWaiter.nombre_cajero}
          isDark={themeMode === 'DARK'}
          cloudUrl={lanConfig.cloudUrl}
          deviceToken={lanConfig.deviceToken}
          deviceId={lanConfig.deviceId}
          localOrdenesFallback={state.ordenes}
          preferLocalOnly={
            (typeof navigator !== 'undefined' && !navigator.onLine) ||
            (transportMode === 'LAN_CONNECTED' && lastCloudAttemptFailed)
          }
          isOnline={(typeof navigator === 'undefined' || navigator.onLine !== false) && !lastCloudAttemptFailed}
          lanConnected={transportMode === 'LAN_CONNECTED'}
          onClose={() => setShowMyMovements(false)}
        />
      )}

      {showAdminAuthModal && (
        <div
          data-pos-theme={themeMode}
          onClick={() => !adminAuthBusy && setShowAdminAuthModal(false)}
          className="fixed inset-0 z-[110] bg-black/65 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleVerifyAdminLanSetup(e)}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm ${t.surface} border ${t.border} p-5 space-y-4`}
          >
            <div className="flex items-center justify-between border-b pb-2.5 border-inherit">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-blue-500" />
                <span className="font-bold text-sm">Acceso Admin · Ajustes / Impresoras</span>
              </div>
              <button
                type="button"
                disabled={adminAuthBusy}
                onClick={() => setShowAdminAuthModal(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs ${t.muted}`}>
              Ingresa tu PIN o contraseña de Administrador para configurar red, terminal o impresoras.
            </p>
            <input
              type="password"
              autoFocus
              value={adminCredDraft}
              onChange={(e) => setAdminCredDraft(e.target.value)}
              placeholder="PIN o contraseña Admin"
              className={`w-full h-11 px-3 border ${t.input} font-mono text-sm tracking-[0.12em] outline-none`}
            />
            {adminAuthError && (
              <div className="p-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold text-center">
                {adminAuthError}
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={adminAuthBusy}
                onClick={() => setShowAdminAuthModal(false)}
                className={`flex-1 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={adminAuthBusy || !adminCredDraft.trim()}
                className={`flex-1 h-10 ${t.primaryBtn} text-xs font-bold uppercase tracking-[0.06em] disabled:opacity-40 cursor-pointer`}
              >
                {adminAuthBusy ? 'Verificando...' : 'Ingresar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {compoundTarget && (
        <PosCompoundWizardModal
          producto={compoundTarget}
          busyAction={busy}
          onClose={() => setCompoundTarget(null)}
          onConfirm={async ({ producto, precioUnitario, notasComanda, componentes }) => {
            setCompoundTarget(null);
            await addProductDirect(
              producto,
              componentes,
              Math.max(0, precioUnitario - Number(producto.precio_total || 0)),
              notasComanda
            );
          }}
        />
      )}
    </>
  );
}

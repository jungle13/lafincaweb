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
import { verifyAdminSettingsAccess } from '@/lib/posApiClient';
import { resolvePrinterForAction } from '@/lib/posPeripheralManager';
import { isTicketOwnedByWaiterStrict, resolveVisibleOpenTickets } from '@/lib/posTicketVisibility';
import type { ApplyMenuDiaSurchargePayload } from '@/hooks/pos/useMenuDelDiaFlow';
import PosCompoundWizardModal from '@/components/pos/PosCompoundWizardModal';
import PosTableManualStateModal from '@/components/pos/PosTableManualStateModal';
import {
  fetchComanderoStateSmart,
  loadComanderoLanConfig,
  printComandaSmart,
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
  reconcileServerOrdersWithTombstonesAndInFlight,
  registerDeletedItemTombstone,
  removeOptimisticPendingItem,
  rollbackDeletedItemTombstone,
  updateOptimisticGroupItemInOrder,
  updateOptimisticItemQtyOrPrice,
  updateOptimisticOrderNote,
  sanitizeOrderGeneralNote,
  type DeletedItemTombstone,
} from '@/lib/posOptimisticEngine';
import {
  deserializeGroupInstanceFromItem,
  type ComposerGeneratedItemPayload,
  type PromotedGroupItemUpdate,
} from '@/lib/posGroupComposerEngine';
import { formatPeripheralTestSlip, formatThermalTicket } from '@/lib/posHardwareBridge';
import localManifestJson from '@/config/pos-release-manifest.json';
import { compareSemver } from '@/lib/posUpdater';
import type {
  ComponenteCompuestoElegido,
  OperarioPos,
  PosMesa,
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

export default function ComanderoMobileApp() {
  const [lanConfig, setLanConfig] = useState<ComanderoLanConfig>(() => loadComanderoLanConfig());
  const [showLanSetup, setShowLanSetup] = useState(() => {
    const cfg = loadComanderoLanConfig();
    return !cfg.boundCajaId || (!cfg.deviceToken && !cfg.hostIp);
  });
  const [transportMode, setTransportMode] = useState<ConnectionTransportMode>('WAITING_ESTABLISHMENT_WIFI');
  const [lastCloudAttemptFailed, setLastCloudAttemptFailed] = useState(false);
  const [consecutiveMisses, setConsecutiveMisses] = useState(0);
  const [state, setState] = useState<ComanderoLanState>({
    mesas: [],
    ordenes: [],
    productos: [],
    categorias: [],
    operarios: [],
  });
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
  const [showMyMovements, setShowMyMovements] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [showAdminAuthModal, setShowAdminAuthModal] = useState(false);
  const [adminCredDraft, setAdminCredDraft] = useState('');
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [adminAuthBusy, setAdminAuthBusy] = useState(false);
  const [apkUpdateInfo, setApkUpdateInfo] = useState<{ version: string; apkUrl: string } | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const SAVED_WAITER_KEY = 'eliana_apk_saved_waiter_v1';

  useEffect(() => {
    if (activeWaiter || isStandby || state.operarios.length === 0) return;
    try {
      const raw = localStorage.getItem(SAVED_WAITER_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { id?: string; username?: string };
      const match = state.operarios.find(
        (o) => (parsed.id && o.id === parsed.id) || (parsed.username && o.username === parsed.username)
      );
      if (match) setActiveWaiter(match);
    } catch {}
  }, [state.operarios, activeWaiter, isStandby]);

  const idMapRef = useRef<Record<string, string>>({});
  const itemIdMapRef = useRef<Record<string, string>>({});
  const catalogVersionRef = useRef<string | undefined>(undefined);
  const forceFullInFlightRef = useRef(false);
  const activeMesaNumeroRef = useRef<number | null>(null);
  const inFlightMutationsRef = useRef(0);
  const inFlightOrderIdsRef = useRef<Set<string>>(new Set());
  const deletedItemTombstonesRef = useRef<Map<string, DeletedItemTombstone>>(new Map());
  const lastOrderMutationAtRef = useRef<number>(0);
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const pollCycleRef = useRef(0);
  const debouncedSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openingOrderLockRef = useRef(false);
  const pendingKdsMovesRef = useRef<Record<string, PendingKdsMove>>({});
  const hasCatalogRef = useRef(false);
  hasCatalogRef.current = state.productos.length > 0 && state.operarios.length > 0;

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
    const useLite = !forceFull && hasCatalogRef.current && pollCycleRef.current % 15 !== 0;

    const fetchStartedAtMs = Date.now();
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
      setConsecutiveMisses(0);
      if (res.state.idMap) {
        idMapRef.current = { ...idMapRef.current, ...res.state.idMap };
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
      setState((prev) => ({
        mesas: res.state.mesas,
        // No pisar el carrito optimista mientras haya mutaciones en vuelo ni los movimientos KDS recientes
        ordenes: reconcileServerOrdersWithTombstonesAndInFlight({
          localOrders: prev.ordenes,
          serverOrders: mergeKdsOrdenesWithPendingLocks(res.state.ordenes, pendingKdsMovesRef.current),
          inFlightOrderIds: inFlightOrderIdsRef.current,
          tombstones: deletedItemTombstonesRef.current,
          fetchStartedAtMs,
          lastLocalMutationAtMs: lastOrderMutationAtRef.current,
        }),
        productos: res.isLite || res.state.productos.length === 0 ? prev.productos : res.state.productos,
        categorias: res.isLite || !res.state.categorias?.length ? prev.categorias : res.state.categorias,
        operarios: res.isLite || res.state.operarios.length === 0 ? prev.operarios : res.state.operarios,
        cajasCatalogo: res.state.cajasCatalogo || prev.cajasCatalogo,
        dispositivos: res.state.dispositivos || prev.dispositivos,
        idMap: { ...(prev.idMap || {}), ...(res.state.idMap || {}) },
        lanVersion: res.state.lanVersion,
        catalogVersion: incomingCatVer ?? prev.catalogVersion,
        syncedAt: res.state.syncedAt,
      }));
      return res.state;
    }

    setConsecutiveMisses((c) => c + 1);
    return null;
  }, [lanConfig, handleIpAutoHealed, notify]);

  useEffect(() => {
    if (!lanConfig.boundCajaId || (!lanConfig.deviceToken && !lanConfig.hostIp)) return;
    void syncFromServer(true);
    const poll = setInterval(() => {
      void syncFromServer(false);
    }, transportMode === 'LAN_CONNECTED' ? 6000 : 2500);
    return () => clearInterval(poll);
  }, [lanConfig.hostIp, lanConfig.deviceToken, lanConfig.boundCajaId, transportMode, syncFromServer]);

  // Suscripción Long-Poll instantánea (<25ms) cuando está en Wi-Fi LAN directa
  const lanVersionRef = useRef<number>(state.lanVersion || 1);
  lanVersionRef.current = state.lanVersion || 1;
  useEffect(() => {
    if (!lanConfig.hostIp || transportMode !== 'LAN_CONNECTED') return;
    const ctrl = new AbortController();
    let active = true;
    const loop = async () => {
      while (active && !ctrl.signal.aborted) {
        const fetchStartedAtMs = Date.now();
        const res = await waitComanderoLanChange(lanConfig, lanVersionRef.current, ctrl.signal);
        if (!active || ctrl.signal.aborted) break;
        if (res.ok && !res.unchanged) {
          lanVersionRef.current = res.state.lanVersion || lanVersionRef.current + 1;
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
          setState((prev) => ({
            ...prev,
            mesas: res.state.mesas,
            ordenes: reconcileServerOrdersWithTombstonesAndInFlight({
              localOrders: prev.ordenes,
              serverOrders: mergeKdsOrdenesWithPendingLocks(res.state.ordenes, pendingKdsMovesRef.current),
              inFlightOrderIds: inFlightOrderIdsRef.current,
              tombstones: deletedItemTombstonesRef.current,
              fetchStartedAtMs,
              lastLocalMutationAtMs: lastOrderMutationAtRef.current,
            }),
            lanVersion: res.state.lanVersion,
            syncedAt: res.state.syncedAt,
          }));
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
  }, [lanConfig, transportMode]);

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
    const base = String(lanConfig.cloudUrl || 'https://lafincaweb.vercel.app').replace(/\/+$/, '');
    const fetchWithAbort = (url: string, timeoutMs = 3000): Promise<Response> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      return fetch(url, { cache: 'no-store', signal: controller?.signal }).finally(() => {
        if (timer) clearTimeout(timer);
      });
    };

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

    const checkApkVersion = () => {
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
          if (active) setLastCloudAttemptFailed(true);
        });
    };
    checkApkVersion();
    const verTimer = setInterval(checkApkVersion, 30 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(verTimer);
    };
  }, [lanConfig.cloudUrl]);

  // Transición transparente si la orden off-ord-* se graduó a UUID en Supabase; solo salir si la mesa realmente se liberó/facturó
  useEffect(() => {
    if (!activeOrdenId) {
      activeMesaNumeroRef.current = null;
      return;
    }
    const found = state.ordenes.find((o) => o.id === activeOrdenId);
    if (found) {
      if (found.estado === 'ABIERTA' || found.estado === 'PRECUENTA') {
        activeMesaNumeroRef.current = found.mesa_numero ?? activeMesaNumeroRef.current;
        return;
      }
    }

    // 1. Verificar si el ID temporal fue mapeado al UUID real en idMap
    const mappedId = idMapRef.current[activeOrdenId];
    if (mappedId && mappedId !== activeOrdenId) {
      const mappedOrd = state.ordenes.find(
        (o) => o.id === mappedId && (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')
      );
      if (mappedOrd) {
        setActiveOrdenId(mappedOrd.id);
        return;
      }
    }

    // 2. Verificar si la misma mesa sigue abierta bajo un nuevo UUID
    if (activeMesaNumeroRef.current !== null) {
      const sameMesaOpen = state.ordenes.find(
        (o) =>
          o.mesa_numero === activeMesaNumeroRef.current &&
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')
      );
      if (sameMesaOpen) {
        idMapRef.current[activeOrdenId] = sameMesaOpen.id;
        setActiveOrdenId(sameMesaOpen.id);
        return;
      }
    }

    if (inFlightMutationsRef.current > 0) return;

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

  const activeOrden = useMemo(
    () => state.ordenes.find((o) => o.id === activeOrdenId) || null,
    [state.ordenes, activeOrdenId]
  );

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
    const newUuid = generatePosUuid();
    const opt = applyOptimisticOpenTable({
      ordenes: state.ordenes,
      mesas: state.mesas,
      mesaNumero: mesa.numero,
      cajaNombre: lanConfig.boundCajaNombre || 'COMANDERO',
      cajeroNombre: activeWaiter.nombre_cajero,
      meseroNombre: activeWaiter.nombre_cajero,
      ordenId: newUuid,
    });
    setState((prev) => ({ ...prev, ordenes: opt.ordenes, mesas: opt.mesas }));
    activeMesaNumeroRef.current = mesa.numero;
    setActiveOrdenId(opt.orden.id);
    void triggerHaptic(ImpactStyle.Light);
    openingOrderLockRef.current = false;

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
          orden_id: newUuid,
          canal_venta: 'SALON_MESA',
          mesa_numero: mesa.numero,
          mesero_nombre: activeWaiter.nombre_cajero,
          cajero_nombre: activeWaiter.nombre_cajero,
          items: [],
        });
        if (!res.success) {
          notify('err', res.error || 'No se pudo abrir la mesa.');
          void syncFromServer(false);
        } else if (res.orden?.id && res.orden.id !== newUuid) {
          idMapRef.current[newUuid] = res.orden.id;
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleCreateParaLlevar = () => {
    if (!activeWaiter || openingOrderLockRef.current) return;
    openingOrderLockRef.current = true;
    const newUuid = generatePosUuid();
    const newOrd = createOptimisticOrderBase({
      id: newUuid,
      cajaNombre: lanConfig.boundCajaNombre || 'COMANDERO',
      cajeroNombre: activeWaiter.nombre_cajero,
      meseroNombre: activeWaiter.nombre_cajero,
      canalVenta: 'MOSTRADOR_LLEVAR',
    });
    setState((prev) => ({ ...prev, ordenes: [newOrd, ...prev.ordenes] }));
    setActiveOrdenId(newUuid);
    void triggerHaptic(ImpactStyle.Light);
    openingOrderLockRef.current = false;

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
          orden_id: newUuid,
          canal_venta: 'MOSTRADOR_LLEVAR',
          mesero_nombre: activeWaiter.nombre_cajero,
          cajero_nombre: activeWaiter.nombre_cajero,
          items: [],
        });
        if (!res.success) {
          notify('err', res.error || 'No se pudo crear el pedido.');
          void syncFromServer(false);
        } else if (res.orden?.id && res.orden.id !== newUuid) {
          idMapRef.current[newUuid] = res.orden.id;
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const scheduleQuickLanSync = useCallback(() => {
    if (debouncedSyncTimerRef.current) clearTimeout(debouncedSyncTimerRef.current);
    debouncedSyncTimerRef.current = setTimeout(() => {
      if (inFlightMutationsRef.current === 0) {
        void syncFromServer(false);
      }
    }, 350);
  }, [syncFromServer]);

  const addProductDirect = (
    prod: ProductoVenta,
    componentes?: ComponenteCompuestoElegido[],
    extraUnitPrice = 0,
    notas?: string,
    cantidad = 1
  ): string | void => {
    if (!activeOrden || !activeWaiter) return;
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

    let consolidatedItem: PosOrdenItem | null = null;
    if (!hasCompoundComponents) {
      const preview = appendOrConsolidateOptimisticItem(state.ordenes, targetOrderId, itemBase);
      if (preview.consolidated) {
        consolidatedItem = preview.item;
      }
    }

    // 1. Actualización optimista en <1ms (sin bloquear tarjetas)
    setState((prev) => ({
      ...prev,
      ordenes: !hasCompoundComponents
        ? appendOrConsolidateOptimisticItem(prev.ordenes, targetOrderId, itemBase).ordenes
        : prev.ordenes.map((ord) => {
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
              gran_total: Math.max(0, nextSub - Number(ord.descuento || 0) + Number(ord.propina || 0) + Number(ord.costo_domicilio || 0)),
            };
          }),
    }));
    void triggerHaptic(ImpactStyle.Light);

    // 2. Envío secuencial en segundo plano
    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        if (consolidatedItem) {
          const resolvedItemId = itemIdMapRef.current[consolidatedItem.id] || consolidatedItem.id;
          const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
            orden_id: resolvedOrdId,
            item_id: resolvedItemId,
            cantidad: consolidatedItem.cantidad,
            precio_unitario: consolidatedItem.precio_unitario,
            notas_comanda: consolidatedItem.notas_comanda ?? null,
          });
          if (!res.success) {
            notify('err', res.error || 'No se pudo actualizar la cantidad.');
            void syncFromServer(false);
          }
          return;
        }
        const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
          orden_id: resolvedOrdId,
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
          notify('err', res.error || 'No se pudo agregar el producto.');
          void syncFromServer(false);
        } else {
          const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
          const matched =
            realItems.find((ri) => ri.id === tempItemId) ||
            [...realItems]
              .reverse()
              .find((ri) => (ri.producto_id || '') === (safeProductoId || '') && ri.estado_comanda !== 'ANULADO');
          if (matched?.id) {
            itemIdMapRef.current[tempItemId] = matched.id;
          }
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
    return consolidatedItem?.id || tempItemId;
  };

  const handleApplyMenuDiaSurcharge = (payload: ApplyMenuDiaSurchargePayload) => {
    if (!activeOrden || !activeWaiter) return;
    const recargo = Math.round(Number(payload.surcharge || 0));
    if (recargo <= 0 || recargo > 20000) return;
    const targetOrderId = payload.ordenId || activeOrden.id;
    const surchargeKey = `${payload.menuGroupId}:${recargo}`;

    setState((prev) => ({
      ...prev,
      ordenes: prev.ordenes.map((ord) => {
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
          return {
            ...it,
            precio_unitario: nextPrecio,
            subtotal: nextSub,
            impuesto_valor: nextImp,
            componentes_compuesto: [...comps, { grupo: 'RECARGO_APLICADO', opcion: surchargeKey }],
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
      }),
    }));

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        const res = await sendComanderoOpSmart(lanConfig, 'APLICAR_RECARGO_MENU_DIA', {
          orden_id: resolvedOrdId,
          item_id: payload.itemId,
          menu_group_id: payload.menuGroupId,
          recargo,
          surcharge_key: surchargeKey,
          idempotency_key: surchargeKey,
        });
        if (!res.success) {
          notify('err', res.error || 'No se pudo aplicar el recargo.');
          void syncFromServer(false);
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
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
    const targetOrderId = activeOrden.id;
    const canal = activeOrden.canal_venta;
    const mesaNum = activeOrden.mesa_numero;
    const waiterName = activeWaiter.nombre_cajero;

    const prepared: Array<{
      tempId: string;
      safeProdId: string | null;
      source: ComposerGeneratedItemPayload;
      consolidatedItem?: PosOrdenItem;
    }> = [];

    setState((prev) => {
      let nextOrdenes = prev.ordenes;
      for (const gItem of groupItems) {
        const tempId = generatePosUuid();
        const safeProdId = isUuidString(gItem.producto_id) ? gItem.producto_id : null;
        const prodMatch = state.productos.find((p) => p.id === gItem.producto_id);
        const resOpt = appendOrConsolidateOptimisticItem(nextOrdenes, targetOrderId, {
          id: tempId,
          producto_id: safeProdId,
          codigo_producto: gItem.codigo_producto,
          nombre_producto: gItem.nombre_producto,
          categoria: prodMatch?.categoria || 'PLATOS',
          estacion_comanda: 'COCINA_PARRILLA',
          cantidad: gItem.cantidad,
          unidad: 'Und',
          precio_unitario: gItem.precio_unitario,
          tarifa_impuesto: gItem.tarifa_impuesto,
          notas_comanda: gItem.notas_comanda || null,
          componentes_compuesto: gItem.componentes_compuesto,
        });
        nextOrdenes = resOpt.ordenes;
        prepared.push({
          tempId,
          safeProdId,
          source: gItem,
          consolidatedItem: resOpt.consolidated ? resOpt.item : undefined,
        });
      }
      return { ...prev, ordenes: nextOrdenes };
    });
    void triggerHaptic(ImpactStyle.Light);

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        const consolidated = prepared.filter((p) => Boolean(p.consolidatedItem));
        const toInsert = prepared.filter((p) => !p.consolidatedItem);

        for (const p of consolidated) {
          const cItem = p.consolidatedItem!;
          const resolvedItemId = itemIdMapRef.current[cItem.id] || cItem.id;
          const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_GRUPO_ORDEN', {
            orden_id: resolvedOrdId,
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
            notify('err', res.error || 'No se pudo actualizar el grupo en la orden.');
            void syncFromServer(false);
          }
        }

        if (toInsert.length > 0) {
          const res = await sendComanderoOpSmart(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrdId,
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
            notify('err', res.error || 'No se pudo agregar el grupo.');
            void syncFromServer(false);
          } else {
            const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
            for (const p of toInsert) {
              const matched =
                realItems.find((ri) => ri.id === p.tempId) ||
                realItems.find(
                  (ri) =>
                    deserializeGroupInstanceFromItem(ri)?.meta.group_instance_id ===
                    p.source.group_instance_id
                );
              if (matched?.id) {
                itemIdMapRef.current[p.tempId] = matched.id;
              }
            }
          }
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleUpdateGroupItem = (payload: ComposerGeneratedItemPayload, explicitItemId?: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || !activeWaiter) return;
    const targetOrderId = activeOrden.id;
    const safeProductoId = isUuidString(payload.producto_id) ? payload.producto_id : null;
    const matchedInOrder = (activeOrden.items || []).find((it) => {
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
      state.ordenes,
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

    setState((prev) => {
      const updated = updateOptimisticGroupItemInOrder(prev.ordenes, targetOrderId, rawItemId, patchObj);
      return {
        ...prev,
        ordenes: consolidateUpdatedGroupItemInOrder(
          updated,
          targetOrderId,
          rawItemId,
          payload.group_instance_id
        ).ordenes,
      };
    });
    void triggerHaptic(ImpactStyle.Light);

    const consRemovedId = consPreview.consolidatedIntoItem ? consPreview.removedItemId : null;
    const consResolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
    const consMappedRemovedId = consRemovedId ? itemIdMapRef.current[consRemovedId] || null : null;
    if (consRemovedId) {
      registerDeletedItemTombstone(deletedItemTombstonesRef.current, {
        ordenId: consResolvedOrdId,
        itemId: consRemovedId,
        mappedServerItemId: consMappedRemovedId,
        groupInstanceId: payload.group_instance_id ?? null,
      });
    }

    lastOrderMutationAtRef.current = Date.now();
    inFlightMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrderId);
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        if (consPreview.consolidatedIntoItem && consPreview.removedItemId) {
          const targetItem = consPreview.consolidatedIntoItem;
          const resolvedTargetId = itemIdMapRef.current[targetItem.id] || targetItem.id;
          const resolvedRemovedId =
            itemIdMapRef.current[consPreview.removedItemId] || consPreview.removedItemId;
          const atomic = buildAtomicGroupConsolidationPayload({
            ordenId: resolvedOrdId,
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
            if (consRemovedId) {
              rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, consRemovedId);
              if (consMappedRemovedId) {
                rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, consMappedRemovedId);
              }
            }
            notify('err', resAtomic.error || 'No se pudo consolidar el ítem de grupo.');
            void syncFromServer(false);
          }
          return;
        }
        const resolvedItemId = rawItemId ? itemIdMapRef.current[rawItemId] || rawItemId : '';
        const atomic = buildAtomicGroupConsolidationPayload({
          ordenId: resolvedOrdId,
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
          notify('err', res.error || 'No se pudo actualizar la selección del menú.');
          void syncFromServer(false);
        }
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrderId);
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleChangeQty = (item: PosOrdenItem, delta: number) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden || delta === 0) return;
    if (delta > 0 && item.estado_comanda !== 'PENDIENTE') {
      addProductDirect(
        {
          id: item.producto_id || '',
          codigo: item.codigo_producto,
          nombre: item.nombre_producto,
          categoria: item.categoria,
          precio_total: Number(item.precio_unitario || 0),
          precio_neto: Number(item.precio_unitario || 0),
          tarifa_impoconsumo: item.tarifa_impuesto,
        },
        item.componentes_compuesto || undefined,
        0,
        item.notas_comanda || undefined,
        delta
      );
      return;
    }

    const nextQty = Number(item.cantidad || 1) + delta;
    const targetOrderId = activeOrden.id;

    const resolvedOrdIdForTomb = idMapRef.current[targetOrderId] || targetOrderId;
    const mappedItemIdForTomb = itemIdMapRef.current[item.id] || null;
    if (nextQty <= 0) {
      const groupInstanceId = deserializeGroupInstanceFromItem(item)?.meta.group_instance_id ?? null;
      registerDeletedItemTombstone(deletedItemTombstonesRef.current, {
        ordenId: resolvedOrdIdForTomb,
        itemId: item.id,
        mappedServerItemId: mappedItemIdForTomb,
        groupInstanceId,
      });
    }

    // 1. Actualización optimista inmediata
    setState((prev) => ({
      ...prev,
      ordenes:
        nextQty <= 0
          ? removeOptimisticPendingItem(prev.ordenes, targetOrderId, item.id)
          : updateOptimisticItemQtyOrPrice(prev.ordenes, targetOrderId, item.id, nextQty),
    }));
    void triggerHaptic(ImpactStyle.Light);

    // 2. Envío secuencial en segundo plano
    lastOrderMutationAtRef.current = Date.now();
    inFlightMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrderId);
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        const resolvedItemId = itemIdMapRef.current[item.id] || item.id;
        const res =
          nextQty <= 0
            ? await sendComanderoOpSmart(lanConfig, 'ANULAR_ITEM_ORDEN', {
                orden_id: resolvedOrdId,
                item_id: resolvedItemId,
              })
            : await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
                orden_id: resolvedOrdId,
                item_id: resolvedItemId,
                cantidad: nextQty,
                precio_unitario: Number(item.precio_unitario || 0),
              });
        if (!res.success) {
          if (nextQty <= 0) {
            rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, item.id);
            if (mappedItemIdForTomb) {
              rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, mappedItemIdForTomb);
            }
          }
          notify('err', res.error || 'No se pudo actualizar la cantidad.');
          void syncFromServer(false);
        }
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrderId);
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleUpdateNote = (item: PosOrdenItem, note: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const targetOrderId = activeOrden.id;
    const cleanNote = note.trim();
    const prevNote = item.notas_comanda;
    setState((prev) => ({
      ...prev,
      ordenes: updateOptimisticItemQtyOrPrice(
        prev.ordenes,
        targetOrderId,
        item.id,
        item.cantidad,
        item.precio_unitario,
        cleanNote
      ),
    }));
    lastOrderMutationAtRef.current = Date.now();
    inFlightMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrderId);
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_NOTA_ITEM', {
          orden_id: idMapRef.current[targetOrderId] || targetOrderId,
          item_id: itemIdMapRef.current[item.id] || idMapRef.current[item.id] || item.id,
          notas_comanda: cleanNote,
        });
        if (!res.success) {
          setState((prev) => ({
            ...prev,
            ordenes: updateOptimisticItemQtyOrPrice(
              prev.ordenes,
              targetOrderId,
              item.id,
              item.cantidad,
              item.precio_unitario,
              prevNote ?? ''
            ),
          }));
          notify('err', res.error || 'No se pudo guardar la nota.');
          void syncFromServer(false);
        }
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrderId);
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleUpdateOrderNote = (note: string) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const targetOrderId = activeOrden.id;
    const prevObs = activeOrden.observaciones ?? null;
    const cleanObs = sanitizeOrderGeneralNote(note);
    setState((prev) => ({
      ...prev,
      ordenes: updateOptimisticOrderNote(prev.ordenes, targetOrderId, cleanObs),
    }));
    lastOrderMutationAtRef.current = Date.now();
    inFlightMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrderId);
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_NOTA_ORDEN', {
          orden_id: idMapRef.current[targetOrderId] || targetOrderId,
          observaciones: cleanObs,
        });
        if (!res.success) {
          setState((prev) => ({
            ...prev,
            ordenes: updateOptimisticOrderNote(prev.ordenes, targetOrderId, prevObs),
          }));
          notify('err', res.error || 'No se pudo guardar la nota del ticket.');
          void syncFromServer(false);
        }
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrderId);
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleRemoveItem = (item: PosOrdenItem) => {
    if (isActiveOrderForeign) return;
    if (!activeOrden) return;
    const targetOrderId = activeOrden.id;
    if (item.estado_comanda !== 'PENDIENTE') {
      notify('err', 'Este producto ya fue comandado; requiere autorización en Caja.');
      return;
    }
    const resolvedOrdIdForTomb = idMapRef.current[targetOrderId] || targetOrderId;
    const mappedItemIdForTomb = itemIdMapRef.current[item.id] || null;
    const groupInstanceId = deserializeGroupInstanceFromItem(item)?.meta.group_instance_id ?? null;
    registerDeletedItemTombstone(deletedItemTombstonesRef.current, {
      ordenId: resolvedOrdIdForTomb,
      itemId: item.id,
      mappedServerItemId: mappedItemIdForTomb,
      groupInstanceId,
    });

    setState((prev) => ({
      ...prev,
      ordenes: removeOptimisticPendingItem(prev.ordenes, targetOrderId, item.id),
    }));
    void triggerHaptic(ImpactStyle.Light);

    lastOrderMutationAtRef.current = Date.now();
    inFlightMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrderId);
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ANULAR_ITEM_ORDEN', {
          orden_id: idMapRef.current[targetOrderId] || targetOrderId,
          item_id: itemIdMapRef.current[item.id] || item.id,
        });
        if (!res.success) {
          rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, item.id);
          if (mappedItemIdForTomb) {
            rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, mappedItemIdForTomb);
          }
          notify('err', res.error || 'No se pudo quitar el producto.');
          void syncFromServer(false);
        }
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrderId);
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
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
    const rawId = activeOrden.id;
    const targetId = idMapRef.current[rawId] || rawId;
    const next = cancelOptimisticUncommandedOrder(state.ordenes, state.mesas, rawId);
    setState((prev) => ({ ...prev, ordenes: next.ordenes, mesas: next.mesas }));
    activeMesaNumeroRef.current = null;
    setActiveOrdenId(null);
    void triggerHaptic(ImpactStyle.Medium);
    notify('ok', 'Ticket cancelado y mesa liberada.');

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'ANULAR_ORDEN_COMPLETA', {
          orden_id: targetId,
          motivo: 'Ticket sin comandar cancelado desde comandero',
          cajero_nombre: activeWaiter?.nombre_cajero,
        });
        if (!res.success) {
          notify('err', res.error || 'No se pudo cancelar el ticket.');
          void syncFromServer(false);
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handleCancelCommandedOrder = async (payload: { motivo: string; authorizer_pin: string }) => {
    if (!activeOrden || !activeWaiter) return;
    const rawId = activeOrden.id;
    const targetId = idMapRef.current[rawId] || rawId;
    const res = await sendComanderoOpSmart(lanConfig, 'ANULAR_ORDEN_COMPLETA', {
      orden_id: targetId,
      motivo: payload.motivo,
      authorizer_pin: payload.authorizer_pin,
      cajero_nombre: activeWaiter.nombre_cajero,
    });
    if (!res.success) {
      throw new Error(res.error || 'No se pudo autorizar la cancelación del ticket.');
    }
    const next = cancelOptimisticUncommandedOrder(state.ordenes, state.mesas, rawId);
    setState((prev) => ({ ...prev, ordenes: next.ordenes, mesas: next.mesas }));
    activeMesaNumeroRef.current = null;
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
    const targetOrderId = activeOrden.id;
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
      setActiveOrdenId(null);
      return;
    }
    const snapshotOrden = activeOrden;
    const waiterName = activeWaiter.nombre_cajero;

    setState((prev) => {
      let nextOrdenes = prev.ordenes;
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
      return {
        ...prev,
        ordenes: markOptimisticOrderCommanded(nextOrdenes, targetOrderId).map((ord) =>
          ord.id === targetOrderId && meta?.notaGeneral !== undefined
            ? { ...ord, observaciones: cleanNotaGeneral }
            : ord
        ),
      };
    });
    void triggerHaptic(ImpactStyle.Medium);
    notify('ok', isResend ? 'Reenvío de comanda enviado a cocina.' : 'Comanda enviada a cocina.');
    activeMesaNumeroRef.current = null;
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
        idMapRef.current[targetOrderId] || targetOrderId,
        'COCINA',
        resolvedCmdPrinter.targetLanHost ? { overrideHostIp: resolvedCmdPrinter.targetLanHost } : undefined
      ).catch(() => {});
    }

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
        if (promotedUpdates && promotedUpdates.length > 0) {
          for (const promo of promotedUpdates) {
            const matchedItem = (snapshotOrden.items || []).find((it) => it.id === promo.item_id);
            if (!matchedItem) continue;
            const resolvedItemId = itemIdMapRef.current[promo.item_id] || promo.item_id;
            await sendComanderoOpSmart(lanConfig, 'ACTUALIZAR_ITEM_GRUPO_ORDEN', {
              orden_id: resolvedOrdId,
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
          }
        }
        const payload: Record<string, unknown> = {
          orden_id: resolvedOrdId,
          solo_pendientes: true,
        };
        if (meta?.idempotencyKey) payload.idempotency_key = meta.idempotencyKey;
        if (meta?.notaGeneral !== undefined) payload.nota_general = cleanNotaGeneral;
        const res = await sendComanderoOpSmart(lanConfig, 'ENVIAR_COMANDA', payload);
        if (!res.success) {
          notify('err', res.error || 'No se pudo enviar la comanda.');
          void syncFromServer(false);
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
    });
  };

  const handlePrintPrecuenta = () => {
    if (!activeOrden) return;
    const targetOrderId = activeOrden.id;
    const snapshotOrden = activeOrden;
    const next = markOptimisticOrderPrecuenta(state.ordenes, state.mesas, targetOrderId);
    setState((prev) => ({ ...prev, ordenes: next.ordenes, mesas: next.mesas }));
    void triggerHaptic(ImpactStyle.Light);
    notify('ok', 'Precuenta enviada a impresora.');

    const resolvedOrdId = idMapRef.current[targetOrderId] || targetOrderId;
    const prevPrintSeq = Number(
      (state.mesas.find((m) => m.orden_activa_id === targetOrderId) as { precuenta_impresa_count?: number } | undefined)
        ?.precuenta_impresa_count || 0
    );
    const nextPrintSeq = prevPrintSeq + 1;
    const precuentaJobKey = `precuenta:${resolvedOrdId}:${nextPrintSeq}`;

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
          ...(resolvedPrinter.targetLanHost ? { overrideHostIp: resolvedPrinter.targetLanHost } : {}),
        }
      ).catch(() => ({ success: false, error: 'LAN print error' }));
    }

    inFlightMutationsRef.current += 1;
    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await sendComanderoOpSmart(lanConfig, 'IMPRIMIR_PRECUENTA', {
          orden_id: resolvedOrdId,
          cajero_nombre: activeWaiter?.nombre_cajero,
        });
        if (!res.success) {
          notify('err', res.error || 'No se pudo imprimir precuenta.');
          void syncFromServer(false);
        } else if (lanPrintPromise && precuentaTicketText) {
          const lanPrintRes = await lanPrintPromise;
          if (!lanPrintRes.success && !('content' in res && res.content)) {
            await printComandaSmart(
              lanConfig,
              precuentaTicketText,
              precuentaPrinterAddr,
              resolvedOrdId,
              'PRECUENTA',
              { jobKey: precuentaJobKey }
            ).catch(() => {});
          }
        }
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        scheduleQuickLanSync();
      }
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
          onWake={() => setIsStandby(false)}
        />
      ) : !activeWaiter ? (
        <ComanderoPinScreen
          operarios={state.operarios}
          hostLabel={hostLabel}
          boundCajaNombre={lanConfig.boundCajaNombre}
          transportMode={transportMode}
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
          onRefreshState={() => void syncFromServer()}
          onSelectWaiter={(w, rememberDevice = true) => {
            void triggerHaptic(ImpactStyle.Light);
            try {
              if (rememberDevice) {
                localStorage.setItem(
                  SAVED_WAITER_KEY,
                  JSON.stringify({ id: w.id, username: w.username })
                );
              } else {
                localStorage.removeItem(SAVED_WAITER_KEY);
              }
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
            setState((prev) => ({
              ...prev,
              mesas: applyOptimisticManualTableState({
                mesas: prev.mesas,
                mesaId: mesa.id,
                mesaNumero: mesa.numero,
                estadoManual,
                motivo,
                usuarioNombre: activeWaiter.nombre_cajero,
                meseroNombre: activeWaiter.nombre_cajero,
              }),
            }));
            void triggerHaptic(ImpactStyle.Light);
            notify(
              'ok',
              estadoManual
                ? `${mesa.nombre} actualizada.`
                : `${mesa.nombre} liberada.`
            );
            inFlightMutationsRef.current += 1;
            mutationChainRef.current = mutationChainRef.current.then(async () => {
              try {
                const res = await sendComanderoOpSmart(lanConfig, 'CAMBIAR_ESTADO_MANUAL_MESA', {
                  mesa_id: mesa.id,
                  mesa_numero: mesa.numero,
                  estado_manual: estadoManual,
                  motivo,
                  cajero_nombre: activeWaiter.nombre_cajero,
                  mesero_nombre: activeWaiter.nombre_cajero,
                });
                if (!res.success) {
                  notify('err', res.error || 'No se pudo actualizar el estado de la mesa.');
                  void syncFromServer(false);
                }
              } finally {
                inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
                scheduleQuickLanSync();
              }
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

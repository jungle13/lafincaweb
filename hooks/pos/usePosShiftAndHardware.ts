import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { OperarioPos, PosCaja, PosDispositivo } from '@/components/pos/types';
import { BOUND_CAJA_CACHE_KEY, getPosCloudCircuitState, posFetch } from '@/lib/posApiClient';
import {
  DEFAULT_ELIANA_POS_CONFIG,
  loadElianaPosConfig,
  saveElianaPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import {
  isTauriDesktop,
  lanSavePeripherals,
  printThermalTicket,
  readScaleWeightOnce,
  setDesktopFullscreen,
  subscribeThermalPrintQueue,
  syncLanNodeConfigToRust,
  toggleDesktopFullscreen,
  type ThermalPrintQueueStatus,
  type ThermalTicketData,
} from '@/lib/posHardwareBridge';
import {
  autoDiscoverAndRegisterPeripherals,
  resolvePrinterForAction,
  saveOfflinePeripheralsCache,
  type PrintPurpose,
} from '@/lib/posPeripheralManager';
import { deduplicatePrintersAndRemapCajas } from '@/lib/posPrinterDeduplicator';
import {
  isLoopbackOrSelfLanHost,
  isSameIpv4Subnet24,
} from '@/lib/posMultiTerminal';
import { resolveEffectiveLanHostForRole } from '@/lib/posLanRouting';
import {
  applyPosUiScale,
  applyShortcutsVisibilityAttr,
  resolveEffectiveUiScale,
  stepUiScalePct,
} from '@/lib/posUiScaleEngine';
import {
  getLocalIpAddress,
  getOrCreateDeviceId,
  setBoundTerminalCajaNombre,
} from '@/lib/terminalIdentity';

export const POS_THEME_STORAGE_KEY = 'eliana_costeo_pos_theme_v1';
export const POS_MUTE_PRINTER_ALERTS_KEY = 'eliana_pos_mute_printer_alerts_v1';
const CAJAS_CATALOGO_CACHE_KEY = 'eliana_cajas_catalogo_v1';

/** Lee la preferencia local para silenciar notificaciones de error de impresora en esta PC. */
export function readMutePrinterAlertsPreference(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return false;
  try {
    return targetStorage.getItem(POS_MUTE_PRINTER_ALERTS_KEY) === '1';
  } catch {
    return false;
  }
}

export type PrinterTargetKind = 'CAJA' | 'COCINA' | 'PRECUENTA';

export interface FailedPrintItem {
  id: string;
  ticket: ThermalTicketData;
  error: string;
}

export interface UsePosShiftAndHardwareParams {
  dispositivos: PosDispositivo[];
  loading: boolean;
  sesionActiva: { estado?: string | null } | null | undefined;
  activeWaiter: OperarioPos | null;
  setActiveWaiter: React.Dispatch<React.SetStateAction<OperarioPos | null>>;
  isStandaloneDesktop: boolean;
  notify: (type: 'ok' | 'err', text: string) => void;
  onPeripheralsFound: () => void;
  onForceCloseTab?: () => void;
  onForceCloseWebExit: () => void;
}

/** Deriva el rol de terminal a partir del registro `boundCaja`. */
export function deriveTerminalRoleFromCaja(
  caja: Pick<PosCaja, 'tipo_terminal' | 'es_principal'>
): ElianaPosConfig['rolTerminal'] {
  if (caja.tipo_terminal === 'COMANDERO_SALON') return 'COMANDERO';
  return caja.es_principal ? 'PRINCIPAL' : 'SECUNDARIA';
}

/**
 * Determina el rol efectivo (`PRINCIPAL` / `SECUNDARIA` / `COMANDERO`) e `ipCajaPrincipal`
 * aplicando el blindaje anti split-brain:
 * Solo mantiene/promueve una caja Desktop (`CAJA_COBRO` / `CAJA_FACTURACION`) como `PRINCIPAL`
 * en `127.0.0.1:4545` cuando:
 *   a) `posConfig.forzarNodoPrincipalLocal === true`, O
 *   b) `bound.es_principal === true`, O
 *   c) `principalRow.ip_local` existe en catálogo pero pertenece a una subred `/24` distinta de `ipLocal`, O
 *   d) No existe ninguna `principalRow` con `ip_local` válida en `cajasCatalogo`.
 *
 * Si `bound.es_principal === false`, `forzarNodoPrincipalLocal !== true` y `principalRow.ip_local`
 * pertenece a la misma subred `/24` que `ipLocal`, permanece como `SECUNDARIA` apuntando a esa `principalRow`.
 */
export function resolveDesktopCajaRoleAndLanHost(params: {
  bound: Pick<PosCaja, 'tipo_terminal' | 'es_principal' | 'nombre'> | null;
  cajasCatalogo?: ReadonlyArray<Pick<PosCaja, 'es_principal' | 'ip_local'>>;
  ipLocal?: string;
  posConfig: Pick<ElianaPosConfig, 'rolTerminal' | 'ipCajaPrincipal' | 'forzarNodoPrincipalLocal'>;
  isDesktop?: boolean;
}): { rolTerminal: ElianaPosConfig['rolTerminal']; ipCajaPrincipal: string } {
  const { bound, cajasCatalogo = [], ipLocal = '', posConfig, isDesktop = false } = params;

  if (bound?.tipo_terminal === 'COMANDERO_SALON') {
    const principalRow = cajasCatalogo.find((c) => c.es_principal && c.ip_local && String(c.ip_local).trim());
    const nextHost = principalRow?.ip_local
      ? principalRow.ip_local.includes(':')
        ? principalRow.ip_local.trim()
        : `${principalRow.ip_local.trim()}:4545`
      : posConfig.ipCajaPrincipal;
    return { rolTerminal: 'COMANDERO', ipCajaPrincipal: nextHost };
  }

  const principalRow = cajasCatalogo.find((c) => c.es_principal && c.ip_local && String(c.ip_local).trim());
  const normalizedPrincipalHost = principalRow?.ip_local
    ? principalRow.ip_local.includes(':')
      ? principalRow.ip_local.trim()
      : `${principalRow.ip_local.trim()}:4545`
    : '';

  if (posConfig.forzarNodoPrincipalLocal === true) {
    return { rolTerminal: 'PRINCIPAL', ipCajaPrincipal: '127.0.0.1:4545' };
  }

  if (bound?.es_principal === true) {
    return { rolTerminal: 'PRINCIPAL', ipCajaPrincipal: '127.0.0.1:4545' };
  }

  if (!isDesktop) {
    const role = bound ? deriveTerminalRoleFromCaja(bound) : posConfig.rolTerminal;
    return {
      rolTerminal: role,
      ipCajaPrincipal:
        role === 'PRINCIPAL' ? '127.0.0.1:4545' : normalizedPrincipalHost || posConfig.ipCajaPrincipal,
    };
  }

  // Desktop CAJA_COBRO / CAJA_FACTURACION con es_principal !== true y sin forzado local
  if (!normalizedPrincipalHost) {
    // (d) No existe ninguna principalRow con ip_local válida en catálogo
    return { rolTerminal: 'PRINCIPAL', ipCajaPrincipal: '127.0.0.1:4545' };
  }

  const hasRealLocalIp = Boolean(ipLocal.trim()) && !isLoopbackOrSelfLanHost(ipLocal);
  if (hasRealLocalIp && !isSameIpv4Subnet24(normalizedPrincipalHost, ipLocal)) {
    // (c) principalRow.ip_local pertenece a otra subred /24
    return { rolTerminal: 'PRINCIPAL', ipCajaPrincipal: '127.0.0.1:4545' };
  }

  // Anti split-brain: misma subred /24 (o IP local aún no resuelta) -> mantener SECUNDARIA apuntando a principalRow
  return { rolTerminal: 'SECUNDARIA', ipCajaPrincipal: normalizedPrincipalHost };
}

/** Fusiona el catálogo de cajas con la caja vinculada actual sin perder asignaciones de impresora. */
export function mergeCatalogoWithBoundCaja(
  cat: PosCaja[],
  currentBound: PosCaja | null
): PosCaja | null {
  if (!currentBound?.id) return currentBound;
  const fresh = cat.find((c) => c.id === currentBound.id);
  if (!fresh) return currentBound;
  return { ...currentBound, ...fresh };
}

/** Restaura la caja vinculada desde `BOUND_CAJA_CACHE_KEY` sin depender de red. */
export function restoreBoundCajaFromStorage(
  storage?: Pick<Storage, 'getItem'> | null
): PosCaja | null {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return null;
  try {
    const raw = targetStorage.getItem(BOUND_CAJA_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PosCaja;
    return parsed?.id ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Hidrata de forma síncrona la configuración inicial del POS en el Render 1
 * evitando el falso flash `PRINCIPAL` / `127.0.0.1:4545` en terminales Comandero.
 */
export function resolveInitialHydratedPosConfig(): ElianaPosConfig {
  if (typeof window === 'undefined') return DEFAULT_ELIANA_POS_CONFIG;
  const cfg: ElianaPosConfig = { ...loadElianaPosConfig() };
  const isDesktop = isTauriDesktop();
  const isLanHostedWebInit = !isDesktop && window.location.port === '4545';

  if (isLanHostedWebInit && window.location.host) {
    cfg.rolTerminal = 'COMANDERO';
    cfg.ipCajaPrincipal = window.location.host;
    return cfg;
  }

  const isComanderoRoute = window.location.pathname.startsWith('/comandero');
  if (isComanderoRoute) {
    cfg.rolTerminal = 'COMANDERO';
  }

  const boundStored = restoreBoundCajaFromStorage();
  if (boundStored) {
    let cachedCat: PosCaja[] = [];
    try {
      const rawCat = window.localStorage.getItem(CAJAS_CATALOGO_CACHE_KEY);
      if (rawCat) cachedCat = JSON.parse(rawCat) as PosCaja[];
    } catch {
      // ignore
    }
    const resolved = resolveDesktopCajaRoleAndLanHost({
      bound: boundStored,
      cajasCatalogo: cachedCat,
      ipLocal: '',
      posConfig: cfg,
      isDesktop,
    });
    cfg.rolTerminal = isComanderoRoute ? 'COMANDERO' : resolved.rolTerminal;
    cfg.ipCajaPrincipal = resolved.ipCajaPrincipal;
    cfg.nombreCaja = boundStored.nombre || cfg.nombreCaja;
  }

  return cfg;
}

/** Mapea el destino operativo POS hacia el propósito de `resolvePrinterForAction`. */
export function mapPrinterTargetToPurpose(kind: PrinterTargetKind): PrintPurpose {
  if (kind === 'COCINA') return 'COMANDA';
  if (kind === 'PRECUENTA') return 'PRECUENTA';
  return 'RECIBO';
}

/**
 * Sincroniza el estado de turno abierto con Tauri (`eliana-shift-state-changed`)
 * y ejecuta `allow_close_app` cuando `forceCloseMode` detecta que el turno cerró.
 */
export function syncShiftStateWithTauri(params: {
  loading: boolean;
  isComanderoMode: boolean;
  sesionEstado?: string | null;
  forceCloseMode: boolean;
  onForceCloseWebExit: () => void;
  win?: Window;
}): { emittedIsOpen: boolean | null; invokedAllowClose: boolean } {
  const { loading, isComanderoMode, sesionEstado, forceCloseMode, onForceCloseWebExit } = params;
  if (loading) return { emittedIsOpen: null, invokedAllowClose: false };

  const targetWin = params.win ?? (typeof window !== 'undefined' ? window : undefined);
  const isOpen = !isComanderoMode && sesionEstado === 'ABIERTA';

  if (targetWin) {
    targetWin.dispatchEvent(new CustomEvent('eliana-shift-state-changed', { detail: { isOpen } }));
  }

  let invokedAllowClose = false;
  if (forceCloseMode && !isOpen) {
    const w = targetWin as unknown as
      | {
          __TAURI__?: { core?: { invoke?: (cmd: string) => Promise<unknown> } };
          __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> };
        }
      | undefined;
    const invokeFn = w?.__TAURI__?.core?.invoke || w?.__TAURI_INTERNALS__?.invoke;
    if (invokeFn && (params.win ? Boolean(w?.__TAURI__ || w?.__TAURI_INTERNALS__) : isTauriDesktop())) {
      void invokeFn('allow_close_app');
      invokedAllowClose = true;
    } else {
      onForceCloseWebExit();
    }
  }

  return { emittedIsOpen: isOpen, invokedAllowClose };
}

function computeCajasCatalogoFingerprint(cat: PosCaja[]): string {
  return cat
    .map((c) =>
      [
        c.id ?? '',
        c.nombre ?? '',
        c.es_principal ? '1' : '0',
        c.tipo_terminal ?? '',
        c.device_id ?? '',
        c.ip_local ?? '',
        c.impresora_recibos_id ?? '',
        c.impresora_comandas_id ?? '',
        c.monedero_dispositivo_id ?? '',
      ].join('|')
    )
    .join(';;');
}

export function usePosShiftAndHardware({
  dispositivos,
  loading,
  sesionActiva,
  activeWaiter,
  setActiveWaiter,
  isStandaloneDesktop,
  notify,
  onPeripheralsFound,
  onForceCloseTab,
  onForceCloseWebExit,
}: UsePosShiftAndHardwareParams) {
  const [posConfig, setPosConfig] = useState<ElianaPosConfig>(() => resolveInitialHydratedPosConfig());
  const [deviceId, setDeviceId] = useState('');
  const [ipLocal, setIpLocal] = useState('127.0.0.1');
  const [boundCaja, setBoundCaja] = useState<PosCaja | null>(() => restoreBoundCajaFromStorage());
  const [cajasLibres, setCajasLibres] = useState<PosCaja[]>([]);
  const [cajasCatalogo, setCajasCatalogo] = useState<PosCaja[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(CAJAS_CATALOGO_CACHE_KEY);
      return raw ? (JSON.parse(raw) as PosCaja[]) : [];
    } catch {
      return [];
    }
  });
  const [themeMode, setThemeMode] = useState<'LIGHT' | 'DARK'>('LIGHT');
  const [forceCloseMode, setForceCloseMode] = useState(false);
  const [printQueueStatus, setPrintQueueStatus] = useState<ThermalPrintQueueStatus>({
    pendingCount: 0,
    activeLabel: null,
    lastError: null,
  });
  const [failedPrints, setFailedPrints] = useState<FailedPrintItem[]>([]);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1366
  );

  const peripheralAutoScanDoneRef = useRef(false);
  const cajasCatalogoRef = useRef<PosCaja[]>(cajasCatalogo);
  cajasCatalogoRef.current = cajasCatalogo;
  const refreshCajasInFlightRef = useRef<Promise<void> | null>(null);
  const lastRefreshCajasAtRef = useRef<number>(0);
  const bootstrapDoneRef = useRef(false);

  const isLanHostedWeb =
    typeof window !== 'undefined' &&
    !isTauriDesktop() &&
    window.location.port === '4545';

  const isComanderoMode =
    posConfig.rolTerminal === 'COMANDERO' ||
    boundCaja?.tipo_terminal === 'COMANDERO_SALON' ||
    isLanHostedWeb ||
    (typeof window !== 'undefined' && window.location.pathname.startsWith('/comandero'));

  const effectiveLanHost = resolveEffectiveLanHostForRole({
    rolTerminal: posConfig.rolTerminal,
    ipCajaPrincipal: posConfig.ipCajaPrincipal,
    ipLocal,
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(POS_THEME_STORAGE_KEY);
      if (saved === 'DARK' || saved === 'LIGHT') {
        setThemeMode(saved);
      } else {
        const cfg = loadElianaPosConfig();
        if (cfg.themeDesktop === 'DARK') setThemeMode('DARK');
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === 'DARK' ? 'LIGHT' : 'DARK';
      try {
        localStorage.setItem(POS_THEME_STORAGE_KEY, next);
        const cfg = loadElianaPosConfig();
        saveElianaPosConfig({ ...cfg, themeDesktop: next });
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const resolvePrinterTarget = useCallback(
    (kind: PrinterTargetKind) => {
      const route = resolvePrinterForAction({
        purpose: mapPrinterTargetToPurpose(kind),
        currentCaja: boundCaja,
        cajasCatalogo,
        dispositivos,
        fallbackConfig: posConfig,
      });
      return route.direccion;
    },
    [dispositivos, boundCaja, cajasCatalogo, posConfig]
  );

  const safePrintTicket = useCallback(
    async (
      ticket: ThermalTicketData,
      targetKind: PrinterTargetKind = 'CAJA',
      options?: { allowDuplicate?: boolean }
    ) => {
      const route = resolvePrinterForAction({
        purpose: mapPrinterTargetToPurpose(targetKind),
        currentCaja: boundCaja,
        cajasCatalogo,
        dispositivos,
        fallbackConfig: posConfig,
      });
      const res = await printThermalTicket(ticket, route.direccion, {
        ...options,
        targetLanHost: route.targetLanHost,
        isLocalToCurrentTerminal: route.isLocalToCurrentTerminal,
      });
      if (!res.ok) {
        const errMsg = res.error || 'Error de conexión con impresora térmica';
        setFailedPrints((prev) => [
          ...prev,
          { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ticket, error: errMsg },
        ]);
        if (!readMutePrinterAlertsPreference()) {
          notify('err', `Error imprimiendo (${targetKind}): ${errMsg}`);
        }
      }
      return res;
    },
    [notify, boundCaja, cajasCatalogo, dispositivos, posConfig]
  );

  useEffect(() => {
    if (peripheralAutoScanDoneRef.current) return;
    if (!boundCaja?.id || posConfig.rolTerminal === 'COMANDERO') return;
    peripheralAutoScanDoneRef.current = true;
    void autoDiscoverAndRegisterPeripherals({
      cajaId: boundCaja.id,
      rolTerminal: posConfig.rolTerminal,
    }).then((found) => {
      if (found.length > 0) {
        onPeripheralsFound();
      }
    });
  }, [boundCaja?.id, posConfig.rolTerminal, onPeripheralsFound]);

  const toggleBrowserFullscreen = useCallback(() => {
    if (isTauriDesktop()) {
      void toggleDesktopFullscreen();
      return;
    }
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (isComanderoMode && isStandaloneDesktop) {
      void setDesktopFullscreen(true);
    }
  }, [isComanderoMode, isStandaloneDesktop]);

  const syncCatalogoAndBoundCaja = useCallback((cat: PosCaja[]) => {
    const nextFp = computeCajasCatalogoFingerprint(cat);
    setCajasCatalogo((prev) => {
      if (computeCajasCatalogoFingerprint(prev) === nextFp) {
        return prev;
      }
      try {
        localStorage.setItem(CAJAS_CATALOGO_CACHE_KEY, JSON.stringify(cat));
      } catch {
        // ignore
      }
      return cat;
    });
    setBoundCaja((prev) => {
      const merged = mergeCatalogoWithBoundCaja(cat, prev);
      if (merged && merged !== prev) {
        try {
          localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
      }
      return merged;
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPeripheralsUpdated = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          caja?: PosCaja;
          cajasCatalogo?: PosCaja[];
          dispositivos?: PosDispositivo[];
        }>
      )?.detail;
      const updatedCaja = detail?.caja;
      const incomingCatalogo = Array.isArray(detail?.cajasCatalogo)
        ? detail.cajasCatalogo
        : null;
      const incomingDevs = Array.isArray(detail?.dispositivos)
        ? detail.dispositivos
        : null;

      if (!updatedCaja?.id && !incomingCatalogo && !incomingDevs) return;

      let nextCatSnapshot: PosCaja[] = cajasCatalogoRef.current;
      if (incomingCatalogo || updatedCaja?.id) {
        setCajasCatalogo((prevCat) => {
          let nextCat = incomingCatalogo ? [...incomingCatalogo] : [...prevCat];
          if (updatedCaja?.id) {
            const exists = nextCat.some((c) => c.id === updatedCaja.id);
            nextCat = exists
              ? nextCat.map((c) => (c.id === updatedCaja.id ? { ...c, ...updatedCaja } : c))
              : [...nextCat, updatedCaja];
          }
          if (incomingDevs) {
            const dedup = deduplicatePrintersAndRemapCajas(incomingDevs, nextCat);
            nextCat = dedup.cajas;
            saveOfflinePeripheralsCache(dedup.dispositivos, nextCat);
          }
          nextCatSnapshot = nextCat;
          try {
            localStorage.setItem(CAJAS_CATALOGO_CACHE_KEY, JSON.stringify(nextCat));
          } catch {
            // ignore
          }
          return nextCat;
        });
      }

      if (updatedCaja?.id || incomingCatalogo) {
        setBoundCaja((prevBound) => {
          if (!prevBound?.id) return prevBound;
          const match =
            (updatedCaja?.id === prevBound.id ? updatedCaja : null) ||
            incomingCatalogo?.find((c) => c.id === prevBound.id) ||
            null;
          if (!match) return prevBound;
          const merged = { ...prevBound, ...match };
          try {
            localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
          return merged;
        });
      }

      // Sincronizar en vivo hacia LanStore :4545 para propagar a todas las terminales LAN
      if (effectiveLanHost && (incomingCatalogo || incomingDevs || updatedCaja?.id)) {
        const shouldPushFull = Boolean(incomingCatalogo || incomingDevs);
        if (shouldPushFull) {
          const dedup = deduplicatePrintersAndRemapCajas(
            incomingDevs ?? dispositivos,
            incomingCatalogo ?? nextCatSnapshot
          );
          void lanSavePeripherals(effectiveLanHost, {
            op: 'SYNC_CATALOG',
            cajasCatalogo: dedup.cajas,
            dispositivos: dedup.dispositivos,
            dirty_for_cloud: false,
          });
        } else if (updatedCaja?.id) {
          void lanSavePeripherals(effectiveLanHost, {
            op: 'ASSIGN_CAJA',
            caja: updatedCaja as unknown as Record<string, unknown>,
            dirty_for_cloud: false,
          });
        }
      }
    };
    window.addEventListener('eliana-peripherals-updated', onPeripheralsUpdated);
    return () => window.removeEventListener('eliana-peripherals-updated', onPeripheralsUpdated);
  }, [dispositivos, effectiveLanHost]);

  const refreshTerminalCajas = useCallback(
    async (devId: string, ip: string, opts?: { timeoutMs?: number; force?: boolean }) => {
      if (isLanHostedWeb) return;
      if (refreshCajasInFlightRef.current) {
        return refreshCajasInFlightRef.current;
      }
      const nowMs = Date.now();
      if (!opts?.force && nowMs - lastRefreshCajasAtRef.current < 2500) {
        return;
      }
      if (getPosCloudCircuitState().isOpen) {
        const restored = restoreBoundCajaFromStorage();
        if (restored) {
          setBoundCaja((prev) =>
            prev && prev.id === restored.id && prev.nombre === restored.nombre ? prev : restored
          );
          setBoundTerminalCajaNombre(restored.nombre);
        }
        return;
      }
      lastRefreshCajasAtRef.current = nowMs;
      const run = (async () => {
        try {
          const res = await posFetch(
            `/api/pos/cajas?device_id=${encodeURIComponent(devId)}&ip=${encodeURIComponent(ip)}`,
            opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : undefined
          );
          const data = await res.json();
          if (data.success) {
            const bound = ((data.boundCaja || data.caja) as PosCaja | null) || null;
            setBoundCaja((prev) => {
              if (!bound && !prev) return prev;
              if (
                prev &&
                bound &&
                computeCajasCatalogoFingerprint([prev]) === computeCajasCatalogoFingerprint([bound])
              ) {
                return prev;
              }
              return bound;
            });
            setCajasLibres((prev) => {
              const nextLibres = (data.cajasLibres as PosCaja[]) || [];
              if (computeCajasCatalogoFingerprint(prev) === computeCajasCatalogoFingerprint(nextLibres)) {
                return prev;
              }
              return nextLibres;
            });
            const cat = Array.isArray(data.cajasCatalogo) ? (data.cajasCatalogo as PosCaja[]) : [];
            if (cat.length > 0) {
              syncCatalogoAndBoundCaja(cat);
            }
            const isDesktop = isTauriDesktop();
            if (bound?.nombre) {
              setBoundTerminalCajaNombre(bound.nombre);
              try {
                localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(bound));
              } catch {
                // ignore storage error
              }
            }
            setPosConfig((prev) => {
              const resolved = resolveDesktopCajaRoleAndLanHost({
                bound,
                cajasCatalogo: cat.length > 0 ? cat : cajasCatalogoRef.current,
                ipLocal: ip,
                posConfig: prev,
                isDesktop,
              });
              const nextNombre = bound?.nombre || prev.nombreCaja;
              if (
                prev.rolTerminal === resolved.rolTerminal &&
                prev.ipCajaPrincipal === resolved.ipCajaPrincipal &&
                prev.nombreCaja === nextNombre
              ) {
                return prev;
              }
              const next: ElianaPosConfig = {
                ...prev,
                rolTerminal: resolved.rolTerminal,
                ipCajaPrincipal: resolved.ipCajaPrincipal,
                nombreCaja: nextNombre,
              };
              saveElianaPosConfig(next);
              void syncLanNodeConfigToRust(next, devId);
              return next;
            });
          }
        } catch {
          const restored = restoreBoundCajaFromStorage();
          if (restored) {
            setBoundCaja((prev) =>
              prev && prev.id === restored.id && prev.nombre === restored.nombre ? prev : restored
            );
            setBoundTerminalCajaNombre(restored.nombre);
          }
        } finally {
          refreshCajasInFlightRef.current = null;
        }
      })();
      refreshCajasInFlightRef.current = run;
      return run;
    },
    [isLanHostedWeb, syncCatalogoAndBoundCaja]
  );

  const refreshTerminalCajasRef = useRef(refreshTerminalCajas);
  refreshTerminalCajasRef.current = refreshTerminalCajas;

  useEffect(() => {
    if (bootstrapDoneRef.current) return;
    bootstrapDoneRef.current = true;
    const cfg = loadElianaPosConfig();
    if (isLanHostedWeb && typeof window !== 'undefined' && window.location.host) {
      cfg.rolTerminal = 'COMANDERO';
      cfg.ipCajaPrincipal = window.location.host;
      saveElianaPosConfig(cfg);
    } else {
      const boundStoredInit = restoreBoundCajaFromStorage();
      let cachedCat: PosCaja[] = [];
      try {
        const rawCat = localStorage.getItem(CAJAS_CATALOGO_CACHE_KEY);
        if (rawCat) cachedCat = JSON.parse(rawCat) as PosCaja[];
      } catch {
        // ignore
      }
      if (boundStoredInit) {
        const resolved = resolveDesktopCajaRoleAndLanHost({
          bound: boundStoredInit,
          cajasCatalogo: cachedCat,
          ipLocal: '',
          posConfig: cfg,
          isDesktop: isTauriDesktop(),
        });
        cfg.rolTerminal = resolved.rolTerminal;
        cfg.ipCajaPrincipal = resolved.ipCajaPrincipal;
        cfg.nombreCaja = boundStoredInit.nombre;
        saveElianaPosConfig(cfg);
      }
    }
    setPosConfig((prev) => {
      if (
        prev.rolTerminal === cfg.rolTerminal &&
        prev.ipCajaPrincipal === cfg.ipCajaPrincipal &&
        prev.nombreCaja === cfg.nombreCaja &&
        prev.urlServidorNube === cfg.urlServidorNube &&
        prev.themeDesktop === cfg.themeDesktop
      ) {
        return prev;
      }
      return cfg;
    });
    const dId = getOrCreateDeviceId();
    setDeviceId(dId);
    void syncLanNodeConfigToRust(cfg, dId);
    getLocalIpAddress().then((ip) => {
      setIpLocal(ip);
      if (!isLanHostedWeb && isTauriDesktop()) {
        const boundStored = restoreBoundCajaFromStorage();
        let cachedCat: PosCaja[] = [];
        try {
          const rawCat = localStorage.getItem(CAJAS_CATALOGO_CACHE_KEY);
          if (rawCat) cachedCat = JSON.parse(rawCat) as PosCaja[];
        } catch {
          // ignore
        }
        if (boundStored && boundStored.tipo_terminal !== 'COMANDERO_SALON') {
          const latestCfg = loadElianaPosConfig();
          const resolved = resolveDesktopCajaRoleAndLanHost({
            bound: boundStored,
            cajasCatalogo: cachedCat,
            ipLocal: ip,
            posConfig: latestCfg,
            isDesktop: true,
          });
          if (
            latestCfg.rolTerminal !== resolved.rolTerminal ||
            latestCfg.ipCajaPrincipal !== resolved.ipCajaPrincipal
          ) {
            const nextCfg: ElianaPosConfig = {
              ...latestCfg,
              rolTerminal: resolved.rolTerminal,
              ipCajaPrincipal: resolved.ipCajaPrincipal,
            };
            saveElianaPosConfig(nextCfg);
            setPosConfig(nextCfg);
            void syncLanNodeConfigToRust(nextCfg, dId);
          }
        }
      }
      void refreshTerminalCajasRef.current(dId, ip, { force: true });
    });
  }, [isLanHostedWeb]);

  const effectiveScaleDecimal = useMemo(
    () => resolveEffectiveUiScale(posConfig, viewportWidth),
    [posConfig, viewportWidth]
  );
  const effectiveScalePct = Math.round(effectiveScaleDecimal * 100);

  useEffect(() => {
    void applyPosUiScale(effectiveScaleDecimal);
  }, [effectiveScaleDecimal]);

  const showShortcuts = posConfig.mostrarAtajosTeclado !== false;

  useEffect(() => {
    applyShortcutsVisibilityAttr(showShortcuts);
  }, [showShortcuts]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    return subscribeThermalPrintQueue((st) => setPrintQueueStatus(st));
  }, []);

  const handleAdjustUiScale = useCallback((deltaSteps: number | 'AUTO') => {
    setPosConfig((prev) => {
      const next: ElianaPosConfig =
        deltaSteps === 'AUTO'
          ? { ...prev, escalaInterfazModo: 'AUTO', escalaInterfazPct: 100 }
          : {
              ...prev,
              escalaInterfazModo: 'MANUAL',
              escalaInterfazPct: stepUiScalePct(
                prev.escalaInterfazModo === 'MANUAL' && typeof prev.escalaInterfazPct === 'number'
                  ? prev.escalaInterfazPct
                  : Math.round(resolveEffectiveUiScale(prev, window.innerWidth) * 100),
                deltaSteps
              ),
            };
      saveElianaPosConfig(next);
      return next;
    });
  }, []);

  const handleToggleShowShortcuts = useCallback(() => {
    setPosConfig((prev) => {
      const next: ElianaPosConfig = {
        ...prev,
        mostrarAtajosTeclado: prev.mostrarAtajosTeclado === false ? true : false,
      };
      saveElianaPosConfig(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onZoomKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey) return;
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        handleAdjustUiScale(1);
      } else if (e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        handleAdjustUiScale(-1);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        handleAdjustUiScale('AUTO');
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      handleAdjustUiScale(e.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('keydown', onZoomKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onZoomKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [handleAdjustUiScale]);

  useEffect(() => {
    if (!isComanderoMode || !activeWaiter) return;
    const sec = Math.max(10, Number(posConfig.autoBloqueoMeseroSegundos ?? 45));
    let timer = setTimeout(() => setActiveWaiter(null), sec * 1000);
    let lastReset = Date.now();
    const reset = () => {
      const now = Date.now();
      if (now - lastReset < 10000) return;
      lastReset = now;
      clearTimeout(timer);
      timer = setTimeout(() => setActiveWaiter(null), sec * 1000);
    };
    window.addEventListener('pointerdown', reset, { passive: true });
    window.addEventListener('keydown', reset, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [isComanderoMode, activeWaiter, posConfig.autoBloqueoMeseroSegundos, setActiveWaiter]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('forceClose') === '1' && !isComanderoMode) {
      setForceCloseMode(true);
      onForceCloseTab?.();
    }
  }, [isComanderoMode, onForceCloseTab]);

  useEffect(() => {
    syncShiftStateWithTauri({
      loading,
      isComanderoMode,
      sesionEstado: sesionActiva?.estado,
      forceCloseMode,
      onForceCloseWebExit: () => {
        setForceCloseMode(false);
        onForceCloseWebExit();
      },
    });
  }, [loading, isComanderoMode, sesionActiva, forceCloseMode, onForceCloseWebExit]);

  const handlePesarGramera = useCallback(async () => {
    try {
      const kg = await readScaleWeightOnce();
      if (kg === null) notify('err', 'Gramera no conectada o sin lectura disponible.');
      else notify('ok', `Gramera: ${Math.round(kg * 1000)} g (${kg.toFixed(3)} kg)`);
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Gramera no conectada');
    }
  }, [notify]);

  return {
    posConfig,
    setPosConfig,
    deviceId,
    ipLocal,
    setIpLocal,
    boundCaja,
    setBoundCaja,
    cajasLibres,
    setCajasLibres,
    cajasCatalogo,
    setCajasCatalogo,
    syncCatalogoAndBoundCaja,
    effectiveLanHost,
    isLanHostedWeb,
    isComanderoMode,
    themeMode,
    toggleThemeMode,
    forceCloseMode,
    setForceCloseMode,
    printQueueStatus,
    failedPrints,
    setFailedPrints,
    effectiveScaleDecimal,
    effectiveScalePct,
    showShortcuts,
    handleAdjustUiScale,
    handleToggleShowShortcuts,
    resolvePrinterTarget,
    safePrintTicket,
    refreshTerminalCajas,
    handlePesarGramera,
    toggleBrowserFullscreen,
  };
}

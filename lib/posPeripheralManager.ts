import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import {
  loadElianaPosConfig,
  saveElianaPosConfig,
  type ElianaPosConfig,
  type ModeloCajon,
} from '@/lib/posConfig';
import { posFetch } from '@/lib/posApiClient';
import {
  getDesktopDiagnostics,
  isTauriDesktop,
  lanRemoteOpenDrawer,
  listWindowsPrintersDetailed,
  openCashDrawer,
  scanLanPrinters,
} from '@/lib/posHardwareBridge';

export type PrintPurpose = 'RECIBO' | 'COMANDA' | 'PRECUENTA';

export const PERIPHERALS_OFFLINE_CACHE_KEY = 'eliana_pos_peripherals_cache_v2';

export interface OfflinePeripheralsCache {
  dispositivos: PosDispositivo[];
  cajas: PosCaja[];
  updatedAt: number;
}

export function loadOfflinePeripheralsCache(): OfflinePeripheralsCache {
  if (typeof window === 'undefined') {
    return { dispositivos: [], cajas: [], updatedAt: 0 };
  }
  try {
    const raw = localStorage.getItem(PERIPHERALS_OFFLINE_CACHE_KEY);
    if (!raw) return { dispositivos: [], cajas: [], updatedAt: 0 };
    const parsed = JSON.parse(raw) as Partial<OfflinePeripheralsCache>;
    return {
      dispositivos: Array.isArray(parsed.dispositivos) ? parsed.dispositivos : [],
      cajas: Array.isArray(parsed.cajas) ? parsed.cajas : [],
      updatedAt: Number(parsed.updatedAt || 0),
    };
  } catch {
    return { dispositivos: [], cajas: [], updatedAt: 0 };
  }
}

export function saveOfflinePeripheralsCache(
  dispositivos: PosDispositivo[],
  cajas?: PosCaja[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadOfflinePeripheralsCache();
    const next: OfflinePeripheralsCache = {
      dispositivos,
      cajas: cajas !== undefined ? cajas : prev.cajas,
      updatedAt: Date.now(),
    };
    localStorage.setItem(PERIPHERALS_OFFLINE_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export interface ResolvedPrinterRoute {
  dispositivo: PosDispositivo | null;
  direccion: string;
  targetLanHost: string | null;
  isLocalToCurrentTerminal?: boolean;
  anchoPapel: 58 | 80;
}

function isUsbSpoolTarget(dir: string | undefined | null): boolean {
  const low = String(dir || '').trim().toLowerCase();
  return low.startsWith('usb:') || low.startsWith('win:') || low.startsWith('spool:');
}

/**
 * Resuelve la impresora física exacta para una operación (Recibo, Comanda o Precuenta)
 * respetando contingencias de cocina, asignación explícita por terminal, caché offline y cola USB de Windows.
 */
export function resolvePrinterForAction(params: {
  purpose: PrintPurpose;
  currentCaja?: PosCaja | null;
  cajasCatalogo: PosCaja[];
  dispositivos: PosDispositivo[];
  fallbackConfig: ElianaPosConfig;
}): ResolvedPrinterRoute {
  const { purpose, currentCaja, cajasCatalogo, dispositivos, fallbackConfig } = params;
  const cached = dispositivos.length > 0 ? dispositivos : loadOfflinePeripheralsCache().dispositivos;
  const activePrinters = cached.filter((d) => d.activo && d.tipo === 'IMPRESORA_TERMICA');

  let chosen: PosDispositivo | null = null;

  if (purpose === 'COMANDA') {
    const contingencia = activePrinters.find((d) => d.es_contingencia_cocina);
    if (contingencia) {
      chosen = contingencia;
    } else if (currentCaja?.impresora_comandas_id) {
      chosen = activePrinters.find((d) => d.id === currentCaja.impresora_comandas_id) || null;
    }
    if (!chosen) {
      chosen =
        activePrinters.find((d) => d.rol_uso === 'COMANDAS_COCINA' || d.rol_uso === 'AMBOS') ||
        null;
    }
  } else if (purpose === 'PRECUENTA') {
    if (currentCaja?.impresora_recibos_id) {
      chosen = activePrinters.find((d) => d.id === currentCaja.impresora_recibos_id) || null;
    }
    if (!chosen && currentCaja?.impresora_comandas_id) {
      chosen = activePrinters.find((d) => d.id === currentCaja.impresora_comandas_id) || null;
    }
    if (!chosen && currentCaja?.id) {
      chosen =
        activePrinters.find(
          (d) =>
            d.caja_asignada_id === currentCaja.id &&
            (d.rol_uso === 'RECIBOS_CAJA' || d.rol_uso === 'AMBOS' || d.rol_uso === 'COMANDAS_COCINA' || d.rol_uso === 'SIN_ASIGNAR')
        ) || null;
    }
    if (!chosen) {
      const principal = cajasCatalogo.find((c) => c.es_principal);
      if (principal?.impresora_recibos_id) {
        chosen = activePrinters.find((d) => d.id === principal.impresora_recibos_id) || null;
      }
      if (!chosen && principal?.impresora_comandas_id) {
        chosen = activePrinters.find((d) => d.id === principal.impresora_comandas_id) || null;
      }
    }
    if (!chosen) {
      chosen =
        activePrinters.find((d) => d.rol_uso === 'RECIBOS_CAJA' || d.rol_uso === 'AMBOS') ||
        activePrinters.find((d) => d.rol_uso === 'COMANDAS_COCINA') ||
        activePrinters.find((d) => isUsbSpoolTarget(d.direccion)) ||
        null;
    }
  } else {
    if (currentCaja?.impresora_recibos_id) {
      chosen = activePrinters.find((d) => d.id === currentCaja.impresora_recibos_id) || null;
    }
    if (!chosen && currentCaja?.id) {
      chosen =
        activePrinters.find(
          (d) =>
            d.caja_asignada_id === currentCaja.id &&
            (d.rol_uso === 'RECIBOS_CAJA' || d.rol_uso === 'AMBOS' || d.rol_uso === 'SIN_ASIGNAR')
        ) || null;
    }
    if (!chosen) {
      chosen =
        activePrinters.find((d) => d.rol_uso === 'RECIBOS_CAJA' || d.rol_uso === 'AMBOS') ||
        activePrinters.find((d) => isUsbSpoolTarget(d.direccion)) ||
        null;
    }
  }

  if (!chosen) {
    const rawFallback = fallbackConfig.ipImpresora || '';
    const effectiveFallback =
      !rawFallback || rawFallback === '127.0.0.1:9100' || rawFallback === 'localhost:9100'
        ? 'usb:default'
        : rawFallback;
    return {
      dispositivo: null,
      direccion: effectiveFallback,
      targetLanHost: null,
      anchoPapel: fallbackConfig.anchoTicketMm || 58,
    };
  }

  let targetLanHost: string | null = null;
  let isLocalToCurrentTerminal = false;
  if (isUsbSpoolTarget(chosen.direccion)) {
    const isCurrentComandero =
      currentCaja?.tipo_terminal === 'COMANDERO_SALON' ||
      fallbackConfig.rolTerminal === 'COMANDERO';
    if (chosen.caja_host_usb_id && currentCaja?.id && chosen.caja_host_usb_id === currentCaja.id) {
      targetLanHost = null;
      isLocalToCurrentTerminal = true;
    } else if (chosen.caja_host_usb_id && chosen.caja_host_usb_id !== currentCaja?.id) {
      const hostCaja = cajasCatalogo.find((c) => c.id === chosen!.caja_host_usb_id);
      targetLanHost =
        hostCaja?.ip_local ||
        chosen.host_ip_lan ||
        fallbackConfig.ipCajaPrincipal ||
        null;
    } else if (!chosen.caja_host_usb_id && isCurrentComandero) {
      const principal = cajasCatalogo.find((c) => c.es_principal);
      targetLanHost =
        principal?.ip_local ||
        chosen.host_ip_lan ||
        fallbackConfig.ipCajaPrincipal ||
        null;
    }
  }

  return {
    dispositivo: chosen,
    direccion: chosen.direccion,
    targetLanHost,
    ...(isLocalToCurrentTerminal ? { isLocalToCurrentTerminal: true } : {}),
    anchoPapel: chosen.ancho_papel === 80 ? 80 : 58,
  };
}

/**
 * Evalúa permisos por rol de terminal para apertura de cajón monedero RJ11.
 */
export function canTerminalOpenDrawer(
  actorCaja: Pick<PosCaja, 'id' | 'es_principal' | 'tipo_terminal' | 'monedero_dispositivo_id'> | null | undefined,
  targetDispositivoId: string
): { ok: boolean; reason?: string } {
  if (!actorCaja) return { ok: false, reason: 'Terminal no identificada.' };
  if (actorCaja.tipo_terminal === 'COMANDERO_SALON') {
    return { ok: false, reason: 'Los Comanderos de Salón no tienen permitido abrir cajones monederos.' };
  }
  if (actorCaja.es_principal) {
    return { ok: true };
  }
  if (!actorCaja.monedero_dispositivo_id || actorCaja.monedero_dispositivo_id !== targetDispositivoId) {
    return {
      ok: false,
      reason: 'Esta Caja Auxiliar solo tiene permiso para abrir su propio cajón monedero asignado.',
    };
  }
  return { ok: true };
}

export function getAccessibleDrawersForTerminal(
  actorCaja: PosCaja | null | undefined,
  dispositivos: PosDispositivo[]
): PosDispositivo[] {
  if (!actorCaja || actorCaja.tipo_terminal === 'COMANDERO_SALON') return [];
  const source = dispositivos.length > 0 ? dispositivos : loadOfflinePeripheralsCache().dispositivos;
  const withDrawer = source.filter((d) => d.activo && d.tiene_monedero_rj11);
  if (actorCaja.es_principal) return withDrawer;
  if (!actorCaja.monedero_dispositivo_id) return [];
  return withDrawer.filter((d) => d.id === actorCaja.monedero_dispositivo_id);
}

/**
 * Dispara el pulso al cajón monedero RJ11 (local vía Spooler/TCP o remoto vía host LAN si es USB en otra caja).
 */
export async function executeOpenTargetDrawer(params: {
  targetDispositivo: PosDispositivo;
  actorCaja: PosCaja | null | undefined;
  cajasCatalogo: PosCaja[];
}): Promise<{ ok: boolean; error?: string }> {
  const { targetDispositivo, actorCaja, cajasCatalogo } = params;
  const perm = canTerminalOpenDrawer(actorCaja, targetDispositivo.id);
  if (!perm.ok) return { ok: false, error: perm.reason };

  const model = (targetDispositivo.modelo_monedero || 'UNIVERSAL_RJ11') as ModeloCajon;
  const isLocalUsb =
    isUsbSpoolTarget(targetDispositivo.direccion) &&
    (!targetDispositivo.caja_host_usb_id || targetDispositivo.caja_host_usb_id === actorCaja?.id);

  if (isUsbSpoolTarget(targetDispositivo.direccion) && !isLocalUsb) {
    const hostCaja = cajasCatalogo.find((c) => c.id === targetDispositivo.caja_host_usb_id);
    const hostIp = hostCaja?.ip_local || targetDispositivo.host_ip_lan;
    if (!hostIp) {
      return { ok: false, error: 'La caja donde está conectado este cajón monedero USB está desconectada.' };
    }
    return lanRemoteOpenDrawer(hostIp, { printerIp: targetDispositivo.direccion, model });
  }

  return openCashDrawer(targetDispositivo.direccion, model);
}

/**
 * Auto-descubrimiento silencioso Plug & Play al iniciar Caja Principal o Auxiliar.
 * Usa `winspool.drv` nativo (`listWindowsPrintersDetailed`) + escaneo LAN `:9100`,
 * persiste en caché local offline y sincroniza con el servidor vía `posFetch`.
 */
export async function autoDiscoverAndRegisterPeripherals(params: {
  cajaId?: string | null;
  rolTerminal: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
}): Promise<PosDispositivo[]> {
  if (!isTauriDesktop() || params.rolTerminal === 'COMANDERO') return [];
  try {
    const [lanAddrs, winDetails, diag] = await Promise.all([
      params.rolTerminal === 'PRINCIPAL' ? scanLanPrinters() : Promise.resolve([]),
      listWindowsPrintersDetailed(),
      getDesktopDiagnostics(),
    ]);

    const localIp = diag.ok ? diag.data.localIp : '';
    const primaryUsb = winDetails.find((w) => w.is_default && !w.is_network_port) || winDetails[0] || null;

    if (primaryUsb) {
      const cfg = loadElianaPosConfig();
      if (!cfg.ipImpresora || cfg.ipImpresora === '127.0.0.1:9100' || cfg.ipImpresora === 'usb:default') {
        saveElianaPosConfig({
          ...cfg,
          ipImpresora: `usb:${primaryUsb.name}`,
          modeloCajon: 'UNIVERSAL_RJ11',
        });
      }
    }

    const detected = [
      ...lanAddrs.map((addr, idx) => ({
        direccion: addr,
        tipo: 'IMPRESORA_TERMICA' as const,
        conexion: 'LAN_9100' as const,
        nombre: `Impresora de Red #${idx + 1}`,
        ancho_papel: 58,
        tiene_monedero_rj11: false,
        modelo_hardware: 'GENERICA_TERMICA',
        modelo_monedero: 'UNIVERSAL_RJ11',
      })),
      ...winDetails.map((w, idx) => ({
        direccion: `usb:${w.name}`,
        tipo: 'IMPRESORA_TERMICA' as const,
        conexion: 'USB_WINDOWS' as const,
        nombre: w.name,
        caja_host_usb_id: params.cajaId || null,
        host_ip_lan: localIp ? `${localIp}:4545` : null,
        ancho_papel: 58,
        tiene_monedero_rj11: Boolean(w.is_default || idx === 0),
        modelo_hardware: 'GENERICA_TERMICA',
        modelo_monedero: 'UNIVERSAL_RJ11',
      })),
    ];

    if (detected.length === 0) {
      return loadOfflinePeripheralsCache().dispositivos;
    }

    try {
      const res = await posFetch('/api/admin-pos/dispositivos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'AUTO_REGISTER_DETECTED',
          caja_id: params.cajaId || null,
          detected,
        }),
      });
      const data = await res.json();
      if (data?.success && Array.isArray(data.dispositivos)) {
        saveOfflinePeripheralsCache(data.dispositivos);
        return data.dispositivos;
      }
    } catch {
      // Sin internet: construir y persistir lista local offline inmediata
    }

    const existingOffline = loadOfflinePeripheralsCache().dispositivos;
    if (existingOffline.length > 0) return existingOffline;

    const syntheticLocal: PosDispositivo[] = detected.map((d, i) => ({
      id: `local-dev-${i + 1}`,
      nombre: d.nombre,
      tipo: d.tipo,
      conexion: d.conexion,
      direccion: d.direccion,
      rol_uso: i === 0 ? 'RECIBOS_CAJA' : 'SIN_ASIGNAR',
      caja_asignada_id: i === 0 ? params.cajaId || null : null,
      caja_host_usb_id: 'caja_host_usb_id' in d ? d.caja_host_usb_id : null,
      host_ip_lan: 'host_ip_lan' in d ? d.host_ip_lan : null,
      tiene_monedero_rj11: d.tiene_monedero_rj11,
      modelo_monedero: 'UNIVERSAL_RJ11',
      modelo_hardware: 'GENERICA_TERMICA',
      ancho_papel: 58,
      es_contingencia_cocina: false,
      estado_conexion: 'ONLINE_LOCAL',
      activo: true,
    }));
    saveOfflinePeripheralsCache(syntheticLocal);
    return syntheticLocal;
  } catch {
    return loadOfflinePeripheralsCache().dispositivos;
  }
}

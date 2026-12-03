import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import type { ElianaPosConfig, ModeloCajon } from '@/lib/posConfig';
import {
  getDesktopDiagnostics,
  isTauriDesktop,
  lanRemoteOpenDrawer,
  listWindowsPrinters,
  openCashDrawer,
  scanLanPrinters,
} from '@/lib/posHardwareBridge';

export type PrintPurpose = 'RECIBO' | 'COMANDA' | 'PRECUENTA';

export interface ResolvedPrinterRoute {
  dispositivo: PosDispositivo | null;
  direccion: string;
  targetLanHost: string | null;
  anchoPapel: 58 | 80;
}

/**
 * Resuelve la impresora física exacta para una operación (Recibo, Comanda o Precuenta)
 * respetando contingencias de cocina, asignación explícita por terminal y enrutamiento USB remoto.
 */
export function resolvePrinterForAction(params: {
  purpose: PrintPurpose;
  currentCaja?: PosCaja | null;
  cajasCatalogo: PosCaja[];
  dispositivos: PosDispositivo[];
  fallbackConfig: ElianaPosConfig;
}): ResolvedPrinterRoute {
  const { purpose, currentCaja, cajasCatalogo, dispositivos, fallbackConfig } = params;
  const activePrinters = dispositivos.filter((d) => d.activo && d.tipo === 'IMPRESORA_TERMICA');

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
  }

  if (!chosen) {
    return {
      dispositivo: null,
      direccion: fallbackConfig.ipImpresora || '127.0.0.1:9100',
      targetLanHost: null,
      anchoPapel: fallbackConfig.anchoTicketMm || 58,
    };
  }

  let targetLanHost: string | null = null;
  if (chosen.direccion.startsWith('usb:') && chosen.caja_host_usb_id && chosen.caja_host_usb_id !== currentCaja?.id) {
    const hostCaja = cajasCatalogo.find((c) => c.id === chosen!.caja_host_usb_id);
    if (hostCaja?.ip_local) {
      targetLanHost = hostCaja.ip_local;
    } else if (chosen.host_ip_lan) {
      targetLanHost = chosen.host_ip_lan;
    }
  }

  return {
    dispositivo: chosen,
    direccion: chosen.direccion,
    targetLanHost,
    anchoPapel: chosen.ancho_papel === 80 ? 80 : 58,
  };
}

/**
 * Evalúa permisos por rol de terminal para apertura de cajón monedero RJ11 24V.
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

/**
 * Lista los monederos físicos disponibles para la terminal actual:
 * - Caja Principal: todos los dispositivos con monedero RJ11.
 * - Caja Auxiliar: solo el suyo asignado.
 * - Comandero: lista vacía.
 */
export function getAccessibleDrawersForTerminal(
  actorCaja: PosCaja | null | undefined,
  dispositivos: PosDispositivo[]
): PosDispositivo[] {
  if (!actorCaja || actorCaja.tipo_terminal === 'COMANDERO_SALON') return [];
  const withDrawer = dispositivos.filter((d) => d.activo && d.tiene_monedero_rj11);
  if (actorCaja.es_principal) return withDrawer;
  if (!actorCaja.monedero_dispositivo_id) return [];
  return withDrawer.filter((d) => d.id === actorCaja.monedero_dispositivo_id);
}

/**
 * Dispara el pulso 24V al monedero RJ11 (local o remoto vía host LAN si es USB en otra caja).
 */
export async function executeOpenTargetDrawer(params: {
  targetDispositivo: PosDispositivo;
  actorCaja: PosCaja | null | undefined;
  cajasCatalogo: PosCaja[];
}): Promise<{ ok: boolean; error?: string }> {
  const { targetDispositivo, actorCaja, cajasCatalogo } = params;
  const perm = canTerminalOpenDrawer(actorCaja, targetDispositivo.id);
  if (!perm.ok) return { ok: false, error: perm.reason };

  const model = (targetDispositivo.modelo_monedero || '3NSTAR_CD350') as ModeloCajon;
  const isLocalUsb =
    targetDispositivo.direccion.startsWith('usb:') &&
    (!targetDispositivo.caja_host_usb_id || targetDispositivo.caja_host_usb_id === actorCaja?.id);

  if (targetDispositivo.direccion.startsWith('usb:') && !isLocalUsb) {
    const hostCaja = cajasCatalogo.find((c) => c.id === targetDispositivo.caja_host_usb_id);
    const hostIp = hostCaja?.ip_local || targetDispositivo.host_ip_lan;
    if (!hostIp) {
      return { ok: false, error: 'La caja donde está conectado este monedero USB está desconectada.' };
    }
    return lanRemoteOpenDrawer(hostIp, { printerIp: targetDispositivo.direccion, model });
  }

  return openCashDrawer(targetDispositivo.direccion, model);
}

/**
 * Auto-descubrimiento silencioso Plug & Play al iniciar Caja Principal o Auxiliar.
 */
export async function autoDiscoverAndRegisterPeripherals(params: {
  cajaId?: string | null;
  rolTerminal: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
}): Promise<PosDispositivo[]> {
  if (!isTauriDesktop() || params.rolTerminal === 'COMANDERO') return [];
  try {
    const [lanAddrs, usbNames, diag] = await Promise.all([
      params.rolTerminal === 'PRINCIPAL' ? scanLanPrinters() : Promise.resolve([]),
      listWindowsPrinters(),
      getDesktopDiagnostics(),
    ]);

    const localIp = diag.ok ? diag.data.localIp : '';
    const detected = [
      ...lanAddrs.map((addr, idx) => ({
        direccion: addr,
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        nombre: `Impresora Red #${idx + 1}`,
        ancho_papel: 58,
        modelo_hardware: '3NSTAR_RPT006',
        modelo_monedero: '3NSTAR_CD350',
      })),
      ...usbNames.map((name) => ({
        direccion: `usb:${name}`,
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'USB_WINDOWS',
        nombre: `Impresora USB (${name})`,
        caja_host_usb_id: params.cajaId || null,
        host_ip_lan: localIp ? `${localIp}:4545` : null,
        ancho_papel: 58,
        modelo_hardware: '3NSTAR_RPT006',
        modelo_monedero: '3NSTAR_CD350',
      })),
    ];

    if (detected.length === 0) return [];

    const res = await fetch('/api/admin-pos/dispositivos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'AUTO_REGISTER_DETECTED',
        caja_id: params.cajaId || null,
        detected,
      }),
    });
    const data = await res.json();
    return data?.success && Array.isArray(data.dispositivos) ? data.dispositivos : [];
  } catch {
    return [];
  }
}

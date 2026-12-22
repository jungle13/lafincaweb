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
  lanGetPeripherals,
  lanRemoteOpenDrawer,
  lanSavePeripherals,
  listWindowsPrintersDetailed,
  openCashDrawer,
  scanLanPrinters,
} from '@/lib/posHardwareBridge';
import {
  buildCanonicalPrinterKey,
  deduplicatePrintersAndRemapCajas,
} from '@/lib/posPrinterDeduplicator';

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

/** Genera un UUID v4 determinístico válido a partir de una clave canónica (evita IDs `local-dev-*`). */
export function buildDeterministicUuidV4(seed: string): string {
  const hash = (s: string, salt: number): number => {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const h1 = hash(seed, 0x11).toString(16).padStart(8, '0');
  const h2 = hash(seed, 0x22).toString(16).padStart(8, '0');
  const h3 = hash(seed, 0x33).toString(16).padStart(8, '0');
  const h4 = hash(seed, 0x44).toString(16).padStart(8, '0');
  const raw = `${h1}${h2}${h3}${h4}`;
  const part1 = raw.slice(0, 8);
  const part2 = raw.slice(8, 12);
  const part3 = `4${raw.slice(13, 16)}`;
  const variantNibble = ['8', '9', 'a', 'b'][parseInt(raw[16], 16) % 4];
  const part4 = `${variantNibble}${raw.slice(17, 20)}`;
  const part5 = raw.slice(20, 32);
  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

/**
 * Actualiza `eliana_pos_config_v1.ipImpresora` ÚNICAMENTE si `currentCajaId != null && targetCajaId === currentCajaId`,
 * evitando que editar otra terminal contamine la configuración local.
 */
export function syncLocalPrinterConfigForCaja(params: {
  targetCajaId?: string | null;
  currentCajaId?: string | null;
  targetDireccion?: string | null;
}): boolean {
  const { targetCajaId, currentCajaId, targetDireccion } = params;
  if (!currentCajaId || !targetCajaId || targetCajaId !== currentCajaId) return false;
  const cleanDir = String(targetDireccion || '').trim();
  if (!cleanDir) return false;
  const cfg = loadElianaPosConfig();
  saveElianaPosConfig({
    ...cfg,
    ipImpresora: cleanDir,
    modeloCajon: 'UNIVERSAL_RJ11',
  });
  return true;
}

function resolveLanSyncHost(explicitHost?: string | null): string {
  const trimmed = String(explicitHost || '').trim();
  if (trimmed) return trimmed;
  const cfg = loadElianaPosConfig();
  if (cfg.rolTerminal === 'PRINCIPAL') return '127.0.0.1:4545';
  return String(cfg.ipCajaPrincipal || '').trim();
}

function dispatchPeripheralsUpdatedEvent(detail: {
  caja?: PosCaja;
  cajasCatalogo?: PosCaja[];
  dispositivos?: PosDispositivo[];
}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('eliana-peripherals-updated', { detail }));
}

export async function saveCajaPrinterAssignmentDual(params: {
  cajaId: string;
  impresora_recibos_id: string | null;
  impresora_comandas_id: string | null;
  monedero_dispositivo_id?: string | null;
  lanHost?: string | null;
  currentCajaId?: string | null;
}): Promise<{ ok: boolean; via: 'CLOUD_AND_LAN' | 'LAN_ONLY'; caja?: PosCaja; error?: string }> {
  const host = resolveLanSyncHost(params.lanHost);
  const patch = {
    id: params.cajaId,
    impresora_recibos_id: params.impresora_recibos_id || null,
    impresora_comandas_id: params.impresora_comandas_id || null,
    monedero_dispositivo_id: params.monedero_dispositivo_id || null,
  };

  try {
    const res = await posFetch('/api/admin-pos/cajas', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ASSIGN_PERIPHERALS',
        ...patch,
      }),
    });
    const data = (await res.json()) as { success?: boolean; caja?: PosCaja; error?: string };
    if (res.ok && data?.success && data.caja) {
      const lanRes = host
        ? await lanSavePeripherals(host, {
            op: 'ASSIGN_CAJA',
            caja: data.caja as unknown as Record<string, unknown>,
            dirty_for_cloud: false,
          })
        : null;
      const nextCajas = Array.isArray(lanRes?.cajasCatalogo)
        ? (lanRes.cajasCatalogo as PosCaja[])
        : undefined;
      const nextDevs = Array.isArray(lanRes?.dispositivos)
        ? (lanRes.dispositivos as PosDispositivo[])
        : undefined;
      if (nextDevs) saveOfflinePeripheralsCache(nextDevs, nextCajas);
      dispatchPeripheralsUpdatedEvent({
        caja: data.caja,
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'CLOUD_AND_LAN', caja: data.caja };
    }
    if (res.status >= 400 && res.status < 500) {
      return { ok: false, via: 'CLOUD_AND_LAN', error: data?.error || `HTTP ${res.status}` };
    }
  } catch {
    // Fallback offline a LanStore :4545
  }

  if (host) {
    const lanRes = await lanSavePeripherals(host, {
      op: 'ASSIGN_CAJA',
      caja: patch,
      dirty_for_cloud: true,
    });
    if (lanRes?.success) {
      const nextCajas = lanRes.cajasCatalogo as PosCaja[];
      const nextDevs = lanRes.dispositivos as PosDispositivo[];
      saveOfflinePeripheralsCache(nextDevs, nextCajas);
      const updated = nextCajas.find((c) => c.id === params.cajaId);
      dispatchPeripheralsUpdatedEvent({
        caja: updated,
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'LAN_ONLY', caja: updated };
    }
  }

  return { ok: false, via: 'LAN_ONLY', error: 'Sin conexión con Servidor ni Caja Principal (:4545).' };
}

export async function upsertPrinterDeviceDual(params: {
  dispositivo: Partial<PosDispositivo> & { nombre: string; direccion: string };
  lanHost?: string | null;
}): Promise<{ ok: boolean; via: 'CLOUD_AND_LAN' | 'LAN_ONLY'; dispositivo?: PosDispositivo; error?: string }> {
  const host = resolveLanSyncHost(params.lanHost);
  const canonicalKey = buildCanonicalPrinterKey({
    ...params.dispositivo,
    id: String(params.dispositivo.id || ''),
  });
  const stableId =
    params.dispositivo.id && !String(params.dispositivo.id).startsWith('local-dev-')
      ? String(params.dispositivo.id)
      : buildDeterministicUuidV4(canonicalKey);
  const isUpdate =
    Boolean(params.dispositivo.id) &&
    !String(params.dispositivo.id).startsWith('local-dev-') &&
    Boolean(params.dispositivo.activo !== undefined);

  const payload = {
    ...params.dispositivo,
    id: stableId,
    activo: params.dispositivo.activo !== false,
  };

  try {
    const res = await posFetch('/api/admin-pos/dispositivos', {
      method: isUpdate ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      success?: boolean;
      dispositivo?: PosDispositivo;
      error?: string;
    };
    if (res.ok && data?.success && data.dispositivo) {
      const lanRes = host
        ? await lanSavePeripherals(host, {
            op: 'UPSERT_DEVICE',
            dispositivo: data.dispositivo as unknown as Record<string, unknown>,
            dirty_for_cloud: false,
          })
        : null;
      const nextCajas = Array.isArray(lanRes?.cajasCatalogo)
        ? (lanRes.cajasCatalogo as PosCaja[])
        : undefined;
      const nextDevs = Array.isArray(lanRes?.dispositivos)
        ? (lanRes.dispositivos as PosDispositivo[])
        : undefined;
      if (nextDevs) saveOfflinePeripheralsCache(nextDevs, nextCajas);
      dispatchPeripheralsUpdatedEvent({
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'CLOUD_AND_LAN', dispositivo: data.dispositivo };
    }
    if (res.status >= 400 && res.status < 500) {
      return { ok: false, via: 'CLOUD_AND_LAN', error: data?.error || `HTTP ${res.status}` };
    }
  } catch {
    // Fallback offline a LanStore :4545
  }

  if (host) {
    const lanRes = await lanSavePeripherals(host, {
      op: 'UPSERT_DEVICE',
      dispositivo: payload as unknown as Record<string, unknown>,
      dirty_for_cloud: true,
    });
    if (lanRes?.success) {
      const nextCajas = lanRes.cajasCatalogo as PosCaja[];
      const nextDevs = lanRes.dispositivos as PosDispositivo[];
      saveOfflinePeripheralsCache(nextDevs, nextCajas);
      const saved = nextDevs.find((d) => d.id === stableId) || (payload as PosDispositivo);
      dispatchPeripheralsUpdatedEvent({
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'LAN_ONLY', dispositivo: saved };
    }
  }

  return { ok: false, via: 'LAN_ONLY', error: 'Sin conexión con Servidor ni Caja Principal (:4545).' };
}

export async function deletePrinterDeviceDual(params: {
  dispositivoId: string;
  lanHost?: string | null;
}): Promise<{ ok: boolean; via: 'CLOUD_AND_LAN' | 'LAN_ONLY'; error?: string }> {
  const host = resolveLanSyncHost(params.lanHost);
  try {
    const res = await posFetch(
      `/api/admin-pos/dispositivos?id=${encodeURIComponent(params.dispositivoId)}`,
      { method: 'DELETE' }
    );
    const data = (await res.json()) as { success?: boolean; error?: string };
    if (res.ok && data?.success) {
      const lanRes = host
        ? await lanSavePeripherals(host, {
            op: 'DELETE_DEVICE',
            dispositivo_id: params.dispositivoId,
            dirty_for_cloud: false,
          })
        : null;
      const nextCajas = Array.isArray(lanRes?.cajasCatalogo)
        ? (lanRes.cajasCatalogo as PosCaja[])
        : undefined;
      const nextDevs = Array.isArray(lanRes?.dispositivos)
        ? (lanRes.dispositivos as PosDispositivo[])
        : undefined;
      if (nextDevs) saveOfflinePeripheralsCache(nextDevs, nextCajas);
      dispatchPeripheralsUpdatedEvent({
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'CLOUD_AND_LAN' };
    }
    if (res.status >= 400 && res.status < 500) {
      return { ok: false, via: 'CLOUD_AND_LAN', error: data?.error || `HTTP ${res.status}` };
    }
  } catch {
    // Fallback offline a LanStore :4545
  }

  if (host) {
    const lanRes = await lanSavePeripherals(host, {
      op: 'DELETE_DEVICE',
      dispositivo_id: params.dispositivoId,
      dirty_for_cloud: true,
    });
    if (lanRes?.success) {
      const nextCajas = lanRes.cajasCatalogo as PosCaja[];
      const nextDevs = lanRes.dispositivos as PosDispositivo[];
      saveOfflinePeripheralsCache(nextDevs, nextCajas);
      dispatchPeripheralsUpdatedEvent({
        cajasCatalogo: nextCajas,
        dispositivos: nextDevs,
      });
      return { ok: true, via: 'LAN_ONLY' };
    }
  }

  return { ok: false, via: 'LAN_ONLY', error: 'Sin conexión con Servidor ni Caja Principal (:4545).' };
}

/**
 * Reconcilia con la nube las mutaciones pendientes de `pendingPeripheralSync` almacenadas en `LanStore :4545`
 * y emite `ACK_PERIPHERAL_SYNC` al confirmarlas.
 */
export async function reconcilePendingPeripheralSyncWithCloud(
  lanHost: string
): Promise<{ syncedCount: number; remainingCount: number }> {
  const host = resolveLanSyncHost(lanHost);
  if (!host) return { syncedCount: 0, remainingCount: 0 };

  const snap = await lanGetPeripherals(host);
  if (!snap || snap.pendingPeripheralSync.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  const ackedIds: string[] = [];
  for (const mut of snap.pendingPeripheralSync) {
    const mutId = String(mut.mutation_id || '').trim();
    try {
      if (mut.op === 'ASSIGN_CAJA' && mut.caja?.id) {
        const res = await posFetch('/api/admin-pos/cajas', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'ASSIGN_PERIPHERALS',
            ...mut.caja,
          }),
        });
        if (res.ok) {
          if (mutId) ackedIds.push(mutId);
        }
      } else if (mut.op === 'UPSERT_DEVICE' && mut.dispositivo) {
        const res = await posFetch('/api/admin-pos/dispositivos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mut.dispositivo),
        });
        if (res.ok) {
          if (mutId) ackedIds.push(mutId);
        }
      } else if (mut.op === 'DELETE_DEVICE' && mut.dispositivo_id) {
        const res = await posFetch(
          `/api/admin-pos/dispositivos?id=${encodeURIComponent(mut.dispositivo_id)}`,
          { method: 'DELETE' }
        );
        if (res.ok) {
          if (mutId) ackedIds.push(mutId);
        }
      } else if (mutId) {
        ackedIds.push(mutId);
      }
    } catch {
      // Detener drenaje ante fallo de red; se reintentará en el siguiente ciclo
      break;
    }
  }

  if (ackedIds.length > 0) {
    await lanSavePeripherals(host, {
      op: 'ACK_PERIPHERAL_SYNC',
      acked_ids: ackedIds,
    });
  }

  return {
    syncedCount: ackedIds.length,
    remainingCount: Math.max(0, snap.pendingPeripheralSync.length - ackedIds.length),
  };
}

/**
 * Auto-descubrimiento silencioso Plug & Play al iniciar Caja Principal o Auxiliar.
 * Usa `winspool.drv` nativo (`listWindowsPrintersDetailed`) + escaneo LAN `:9100`,
 * persiste en caché local offline y sincroniza con el servidor vía `posFetch`.
 */
export async function autoDiscoverAndRegisterPeripherals(params: {
  cajaId?: string | null;
  rolTerminal: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
  isSettingsAdminAuthorized?: boolean;
}): Promise<PosDispositivo[]> {
  if (!isTauriDesktop()) return [];
  const canScanLan =
    params.rolTerminal !== 'COMANDERO' || params.isSettingsAdminAuthorized === true;
  if (params.rolTerminal === 'COMANDERO' && !canScanLan) return [];
  try {
    const [lanAddrs, winDetails, diag] = await Promise.all([
      canScanLan ? scanLanPrinters() : Promise.resolve([]),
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
    const dedupExisting = deduplicatePrintersAndRemapCajas(
      existingOffline.filter((d) => !String(d.id || '').startsWith('local-dev-')),
      loadOfflinePeripheralsCache().cajas
    ).dispositivos;
    if (dedupExisting.length > 0) return dedupExisting;

    const syntheticLocal: PosDispositivo[] = detected.map((d, i) => {
      const canonicalKey = buildCanonicalPrinterKey({
        id: '',
        nombre: d.nombre,
        tipo: d.tipo,
        conexion: d.conexion,
        direccion: d.direccion,
        caja_host_usb_id: 'caja_host_usb_id' in d ? d.caja_host_usb_id : null,
      });
      return {
        id: buildDeterministicUuidV4(canonicalKey),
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
      };
    });
    const dedupLocal = deduplicatePrintersAndRemapCajas(
      syntheticLocal,
      loadOfflinePeripheralsCache().cajas
    ).dispositivos;
    saveOfflinePeripheralsCache(dedupLocal);
    return dedupLocal;
  } catch {
    return loadOfflinePeripheralsCache().dispositivos;
  }
}

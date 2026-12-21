'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Kanban,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  getDesktopDiagnostics,
  isTauriDesktop,
  lanGetPeripherals,
  lanSavePeripherals,
  listWindowsPrintersDetailed,
  openCashDrawer,
  openSuiteModuleWindow,
  scanLanPrinters,
  sendRawTicketOutput,
  testPrinterConnection,
  type WindowsPrinterDetailInfo,
} from '@/lib/posHardwareBridge';
import { loadElianaPosConfig, saveElianaPosConfig } from '@/lib/posConfig';
import { buildDesktopSuiteSsoUrl, getStoredDesktopToken, posFetch } from '@/lib/posApiClient';
import {
  deletePrinterDeviceDual,
  loadOfflinePeripheralsCache,
  resolvePrinterForAction,
  saveCajaPrinterAssignmentDual,
  saveOfflinePeripheralsCache,
  upsertPrinterDeviceDual,
} from '@/lib/posPeripheralManager';
import {
  deduplicatePrintersAndRemapCajas,
  formatPrinterDisplayLabel,
} from '@/lib/posPrinterDeduplicator';
import {
  buildAdvancedNetworkPrinterPayload,
  buildShortPrinterTestSlip,
  classifyPrinterOriginBadge,
  mergeMultiOriginDetectedPrinters,
  validateAdvancedNetworkPrinterInput,
} from '@/lib/printerSettingsUxModel';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';

interface AdminDispositivosCocinaTabProps {
  notify: (type: 'ok' | 'err', text: string) => void;
  rolTerminal?: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
  currentCajaId?: string | null;
}

export default function AdminDispositivosCocinaTab({
  notify,
  rolTerminal = 'PRINCIPAL',
  currentCajaId = null,
}: AdminDispositivosCocinaTabProps) {
  const [dispositivos, setDispositivos] = useState<PosDispositivo[]>([]);
  const [cajas, setCajas] = useState<PosCaja[]>([]);
  const [selectedCajaId, setSelectedCajaId] = useState<string>(currentCajaId || '');
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [testingSlot, setTestingSlot] = useState<'COMANDA' | 'PRECUENTA' | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Acordeón colapsado por defecto: "Agregar impresora de red por IP (Avanzado)"
  const [showAdvancedIp, setShowAdvancedIp] = useState(false);
  const [ipForm, setIpForm] = useState({
    nombre: '',
    ip: '',
    puerto: '9100',
    anchoPapel: 80 as 58 | 80,
  });
  const [testingIpConn, setTestingIpConn] = useState(false);
  const [ipConnStatus, setIpConnStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savingIpDevice, setSavingIpDevice] = useState(false);

  const getLanHost = useCallback(() => {
    const cfg = loadElianaPosConfig();
    if (cfg.ipCajaPrincipal && cfg.ipCajaPrincipal.trim()) {
      return cfg.ipCajaPrincipal.trim();
    }
    const principal = cajas.find((c) => c.es_principal);
    if (principal?.ip_local && principal.ip_local.trim()) {
      return principal.ip_local.trim();
    }
    if (rolTerminal === 'PRINCIPAL' && isTauriDesktop()) {
      return '127.0.0.1:4545';
    }
    return '';
  }, [cajas, rolTerminal]);

  const applyCatalogState = useCallback(
    (nextDevs: PosDispositivo[], nextCajas: PosCaja[]) => {
      const deduped = deduplicatePrintersAndRemapCajas(nextDevs, nextCajas);
      setDispositivos(deduped.dispositivos);
      setCajas(deduped.cajas);
      saveOfflinePeripheralsCache(deduped.dispositivos, deduped.cajas);
      return deduped;
    },
    []
  );

  const loadDispositivos = useCallback(async () => {
    setLoading(true);
    try {
      const cfg = loadElianaPosConfig();
      const lanHost =
        cfg.ipCajaPrincipal?.trim() || (rolTerminal === 'PRINCIPAL' && isTauriDesktop() ? '127.0.0.1:4545' : '');

      // 1. Intentar nube primero
      try {
        const res = await posFetch('/api/admin-pos/dispositivos', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data?.success) {
          const nextDevs = Array.isArray(data.dispositivos) ? (data.dispositivos as PosDispositivo[]) : [];
          const nextCajas = Array.isArray(data.cajas) ? (data.cajas as PosCaja[]) : [];
          applyCatalogState(nextDevs, nextCajas);
          return;
        }
      } catch {
        // Fallback a LanStore :4545
      }

      // 2. Fallback Modo Local vía LanStore :4545
      if (lanHost) {
        const lanSnap = await lanGetPeripherals(lanHost);
        if (lanSnap?.success) {
          applyCatalogState(
            lanSnap.dispositivos as PosDispositivo[],
            lanSnap.cajasCatalogo as PosCaja[]
          );
          return;
        }
      }

      // 3. Último respaldo: caché local
      const cached = loadOfflinePeripheralsCache();
      if (cached.dispositivos.length > 0 || cached.cajas.length > 0) {
        applyCatalogState(cached.dispositivos, cached.cajas);
      }
    } finally {
      setLoading(false);
    }
  }, [applyCatalogState, rolTerminal]);

  useEffect(() => {
    void loadDispositivos();
  }, [loadDispositivos]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        caja?: PosCaja;
        cajasCatalogo?: PosCaja[];
        dispositivos?: PosDispositivo[];
      }>).detail;
      if (!detail) return;
      if (Array.isArray(detail.dispositivos) || Array.isArray(detail.cajasCatalogo)) {
        applyCatalogState(
          detail.dispositivos ?? dispositivos,
          detail.cajasCatalogo ?? cajas
        );
      } else if (detail.caja) {
        setCajas((curr) =>
          curr.map((c) => (c.id === detail.caja!.id ? { ...c, ...detail.caja } : c))
        );
      }
    };
    window.addEventListener('eliana-peripherals-updated', handler);
    return () => window.removeEventListener('eliana-peripherals-updated', handler);
  }, [applyCatalogState, cajas, dispositivos]);

  const cajasVisibles = useMemo(() => {
    if (rolTerminal === 'SECUNDARIA' && currentCajaId) {
      return cajas.filter((c) => c.id === currentCajaId);
    }
    return cajas;
  }, [cajas, rolTerminal, currentCajaId]);

  useEffect(() => {
    if (selectedCajaId && cajasVisibles.some((c) => c.id === selectedCajaId)) return;
    if (currentCajaId && cajasVisibles.some((c) => c.id === currentCajaId)) {
      setSelectedCajaId(currentCajaId);
      return;
    }
    if (cajasVisibles[0]?.id) {
      setSelectedCajaId(cajasVisibles[0].id);
    }
  }, [cajasVisibles, currentCajaId, selectedCajaId]);

  const activeCaja = useMemo(
    () =>
      cajasVisibles.find((c) => c.id === selectedCajaId) ||
      cajas.find((c) => c.id === currentCajaId) ||
      cajasVisibles[0] ||
      null,
    [cajas, cajasVisibles, currentCajaId, selectedCajaId]
  );

  const impresoras = useMemo(
    () => dispositivos.filter((d) => d.tipo === 'IMPRESORA_TERMICA' && d.activo !== false),
    [dispositivos]
  );

  const destinoComandasActual = useMemo(
    () => impresoras.find((d) => d.es_contingencia_cocina) || null,
    [impresoras]
  );

  const monederosDisponibles = useMemo(
    () => impresoras.filter((d) => d.tiene_monedero_rj11),
    [impresoras]
  );

  const syncPrimaryLocalPrinterConfig = useCallback(
    (targetCajaId: string, targetDireccion: string) => {
      if (!targetDireccion || !currentCajaId || targetCajaId !== currentCajaId) return;
      const cfg = loadElianaPosConfig();
      saveElianaPosConfig({
        ...cfg,
        ipImpresora: targetDireccion,
        modeloCajon: 'UNIVERSAL_RJ11',
      });
    },
    [currentCajaId]
  );

  const isSelectedComandera =
    activeCaja?.tipo_terminal === 'COMANDERO_SALON' || rolTerminal === 'COMANDERO';

  const selectedComandasPrinter = useMemo(
    () =>
      activeCaja?.impresora_comandas_id
        ? impresoras.find((d) => d.id === activeCaja.impresora_comandas_id) || null
        : null,
    [activeCaja?.impresora_comandas_id, impresoras]
  );

  const selectedPrecuentaPrinter = useMemo(
    () =>
      activeCaja?.impresora_recibos_id
        ? impresoras.find((d) => d.id === activeCaja.impresora_recibos_id) || null
        : null,
    [activeCaja?.impresora_recibos_id, impresoras]
  );

  const comandasBadge = useMemo(
    () =>
      selectedComandasPrinter
        ? classifyPrinterOriginBadge(selectedComandasPrinter, cajas, activeCaja?.id || currentCajaId)
        : null,
    [activeCaja?.id, cajas, currentCajaId, selectedComandasPrinter]
  );

  const precuentaBadge = useMemo(
    () =>
      selectedPrecuentaPrinter
        ? classifyPrinterOriginBadge(selectedPrecuentaPrinter, cajas, activeCaja?.id || currentCajaId)
        : null,
    [activeCaja?.id, cajas, currentCajaId, selectedPrecuentaPrinter]
  );

  const showComanderaRelayNote =
    isSelectedComandera &&
    (comandasBadge?.kind === 'VIA_PRINCIPAL' || precuentaBadge?.kind === 'VIA_PRINCIPAL');

  // 1-clic: Detectar impresoras en paralelo (Windows local + Caja Principal :4545 + TCP :9100)
  const handleAutoDetect = async () => {
    setScanning(true);
    try {
      const lanHost = getLanHost();
      const [localWinRes, lanPeriphsRes, lanAddrsRes, diagRes] = await Promise.all([
        isTauriDesktop() ? listWindowsPrintersDetailed() : Promise.resolve([] as WindowsPrinterDetailInfo[]),
        lanHost ? lanGetPeripherals(lanHost) : Promise.resolve(null),
        isTauriDesktop() ? scanLanPrinters() : Promise.resolve([] as string[]),
        isTauriDesktop() ? getDesktopDiagnostics() : Promise.resolve(null),
      ]);

      const localIp = diagRes && diagRes.ok ? diagRes.data.localIp : '';
      const merged = mergeMultiOriginDetectedPrinters({
        existingDispositivos: [
          ...dispositivos,
          ...((lanPeriphsRes?.dispositivos as PosDispositivo[]) || []),
        ],
        existingCajas:
          cajas.length > 0 ? cajas : ((lanPeriphsRes?.cajasCatalogo as PosCaja[]) || []),
        localWindowsPrinters: localWinRes,
        localCajaId: currentCajaId || activeCaja?.id || null,
        localIpLan: localIp || null,
        principalWindowsPrinters: lanPeriphsRes?.windowsPrinters || [],
        principalCajaId: lanPeriphsRes?.hostCajaId || null,
        principalIpLan: lanPeriphsRes?.hostIpLan || lanHost || null,
        lanTcpAddresses: lanAddrsRes,
      });

      if (merged.detectedPayloads.length === 0 && merged.dispositivos.length === 0) {
        notify(
          'err',
          'No se detectaron impresoras USB ni de red. Verifica que estén encendidas o usa "Agregar impresora de red por IP (Avanzado)".'
        );
        return;
      }

      // Intentar registro idempotente Online + sincronización LAN :4545
      let syncedOnline = false;
      try {
        if (merged.detectedPayloads.length > 0) {
          const res = await posFetch('/api/admin-pos/dispositivos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'AUTO_REGISTER_DETECTED',
              caja_id: currentCajaId || activeCaja?.id || null,
              detected: merged.detectedPayloads.map((d) => ({
                direccion: d.direccion,
                tipo: d.tipo,
                conexion: d.conexion,
                nombre: d.nombre,
                port_name: d.port_name || null,
                is_network_port: Boolean(d.is_network_port),
                caja_host_usb_id: d.caja_host_usb_id,
                host_ip_lan: d.host_ip_lan,
                tiene_monedero_rj11: d.tiene_monedero_rj11,
                ancho_papel: d.ancho_papel,
                modelo_hardware: d.modelo_hardware,
                modelo_monedero: d.modelo_monedero,
              })),
            }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.success) {
            syncedOnline = true;
            const nextDevs = Array.isArray(data.dispositivos)
              ? (data.dispositivos as PosDispositivo[])
              : merged.dispositivos;
            const nextCajas = Array.isArray(data.cajas)
              ? (data.cajas as PosCaja[])
              : merged.cajas;
            const clean = applyCatalogState(nextDevs, nextCajas);
            if (lanHost) {
              await lanSavePeripherals(lanHost, {
                op: 'SYNC_CATALOG',
                dispositivos: clean.dispositivos,
                cajasCatalogo: clean.cajas,
                dirty_for_cloud: false,
              });
            }
            notify(
              'ok',
              `Detección completa: ${clean.dispositivos.length} impresora(s) lista(s) sin duplicados.`
            );
            return;
          }
        }
      } catch {
        // Fallback a Modo Local :4545
      }

      if (!syncedOnline) {
        const clean = applyCatalogState(merged.dispositivos, merged.cajas);
        if (lanHost) {
          await lanSavePeripherals(lanHost, {
            op: 'SYNC_CATALOG',
            dispositivos: clean.dispositivos,
            cajasCatalogo: clean.cajas,
            dirty_for_cloud: true,
          });
        }
        notify(
          'ok',
          `Modo local: ${clean.dispositivos.length} impresora(s) sincronizada(s) sin duplicados.`
        );
      }
    } finally {
      setScanning(false);
    }
  };

  // Mantenimiento seguro: consolidar duplicados heredados sin perder asignaciones
  const handleCleanDuplicates = async () => {
    setCleaning(true);
    try {
      const lanHost = getLanHost();
      try {
        const res = await posFetch('/api/admin-pos/dispositivos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'DEDUPLICATE_AND_CLEAN' }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          const nextDevs = Array.isArray(data.dispositivos)
            ? (data.dispositivos as PosDispositivo[])
            : dispositivos;
          const nextCajas = Array.isArray(data.cajas)
            ? (data.cajas as PosCaja[])
            : cajas;
          const clean = applyCatalogState(nextDevs, nextCajas);
          if (lanHost) {
            await lanSavePeripherals(lanHost, {
              op: 'SYNC_CATALOG',
              dispositivos: clean.dispositivos,
              cajasCatalogo: clean.cajas,
              dirty_for_cloud: false,
            });
          }
          const removed = Number(data.removedCount || 0) + clean.removedIds.length;
          notify(
            'ok',
            removed > 0
              ? `Se consolidaron ${removed} duplicado(s) sin perder ninguna asignación.`
              : 'No se encontraron impresoras duplicadas.'
          );
          return;
        }
      } catch {
        // Fallback Modo Local
      }

      const clean = applyCatalogState(dispositivos, cajas);
      if (lanHost) {
        await lanSavePeripherals(lanHost, {
          op: 'SYNC_CATALOG',
          dispositivos: clean.dispositivos,
          cajasCatalogo: clean.cajas,
          dirty_for_cloud: true,
        });
      }
      notify(
        'ok',
        clean.removedIds.length > 0
          ? `Se consolidaron ${clean.removedIds.length} duplicado(s) en modo local.`
          : 'No se encontraron impresoras duplicadas.'
      );
    } finally {
      setCleaning(false);
    }
  };

  // Asignación dual (Online + :4545) de Comandas / Precuentas / Cajón Monedero
  const handleAssignTerminalPeripherals = async (
    caja: PosCaja,
    patch: {
      impresora_recibos_id?: string | null;
      impresora_comandas_id?: string | null;
      monedero_dispositivo_id?: string | null;
    }
  ) => {
    const prevCajas = cajas;
    const nextRecibosId =
      patch.impresora_recibos_id !== undefined
        ? patch.impresora_recibos_id
        : caja.impresora_recibos_id ?? null;
    const nextComandasId =
      patch.impresora_comandas_id !== undefined
        ? patch.impresora_comandas_id
        : caja.impresora_comandas_id ?? null;
    const nextMonederoId =
      caja.tipo_terminal === 'COMANDERO_SALON'
        ? null
        : patch.monedero_dispositivo_id !== undefined
          ? patch.monedero_dispositivo_id
          : caja.monedero_dispositivo_id ?? null;

    const optimisticCaja: PosCaja = {
      ...caja,
      impresora_recibos_id: nextRecibosId,
      impresora_comandas_id: nextComandasId,
      monedero_dispositivo_id: nextMonederoId,
    };
    setCajas((curr) => curr.map((item) => (item.id === caja.id ? optimisticCaja : item)));
    setSavingId(`caja-${caja.id}`);

    try {
      if (patch.impresora_recibos_id !== undefined && nextRecibosId) {
        const assignedRecibo = dispositivos.find((d) => d.id === nextRecibosId);
        if (assignedRecibo?.direccion) {
          syncPrimaryLocalPrinterConfig(caja.id, assignedRecibo.direccion);
        }
      }

      const res = await saveCajaPrinterAssignmentDual({
        cajaId: caja.id,
        impresora_recibos_id: nextRecibosId,
        impresora_comandas_id: nextComandasId,
        monedero_dispositivo_id: nextMonederoId,
        lanHost: getLanHost() || null,
        currentCajaId,
      });

      if (res.ok) {
        if (res.caja) {
          const nextList = prevCajas.map((item) =>
            item.id === caja.id ? { ...item, ...res.caja } : item
          );
          setCajas(nextList);
          saveOfflinePeripheralsCache(dispositivos, nextList);
        }
        notify(
          'ok',
          res.via === 'CLOUD_AND_LAN'
            ? `Impresoras de ${caja.nombre} guardadas y sincronizadas.`
            : `Impresoras de ${caja.nombre} guardadas en modo local (Caja Principal).`
        );
      } else {
        setCajas(prevCajas);
        notify('err', res.error || 'No se pudo guardar la asignación.');
      }
    } finally {
      setSavingId(null);
    }
  };

  // Probar comanda o precuenta por la ruta real (spooler local, TCP :9100 o relevo :4545)
  const handleTestSlot = async (kind: 'COMANDA' | 'PRECUENTA', explicitDevice?: PosDispositivo) => {
    setTestingSlot(kind);
    try {
      const cfg = loadElianaPosConfig();
      const targetCaja = activeCaja || null;
      const resolved = explicitDevice
        ? (() => {
            const route = resolvePrinterForAction({
              purpose: kind === 'COMANDA' ? 'COMANDA' : 'PRECUENTA',
              currentCaja: targetCaja,
              cajasCatalogo: cajas,
              dispositivos: [explicitDevice],
              fallbackConfig: cfg,
            });
            return {
              ...route,
              dispositivo: explicitDevice,
              direccion: explicitDevice.direccion,
              anchoPapel: (explicitDevice.ancho_papel === 80 ? 80 : 58) as 58 | 80,
            };
          })()
        : resolvePrinterForAction({
            purpose: kind === 'COMANDA' ? 'COMANDA' : 'PRECUENTA',
            currentCaja: targetCaja,
            cajasCatalogo: cajas,
            dispositivos,
            fallbackConfig: cfg,
          });

      if (!resolved.direccion) {
        notify(
          'err',
          `Selecciona primero una impresora para ${kind === 'COMANDA' ? 'Comandas' : 'Precuentas'}.`
        );
        return;
      }

      const badge = resolved.dispositivo
        ? classifyPrinterOriginBadge(resolved.dispositivo, cajas, targetCaja?.id || currentCajaId)
        : null;

      const slipText = buildShortPrinterTestSlip({
        kind,
        printerName: resolved.dispositivo?.nombre || resolved.direccion,
        originLabel: badge?.label || (resolved.targetLanHost ? 'Vía Caja Principal (:4545)' : 'Directa'),
        anchoMm: resolved.anchoPapel,
        terminalName: targetCaja?.nombre || 'Terminal POS',
      });

      const printRes = await sendRawTicketOutput(
        `Prueba ${kind === 'COMANDA' ? 'Comanda' : 'Precuenta'}`,
        slipText,
        { ...cfg, anchoTicketMm: resolved.anchoPapel },
        resolved.direccion,
        undefined,
        {
          allowDuplicate: true,
          targetLanHost: resolved.targetLanHost,
          isLocalToCurrentTerminal: resolved.isLocalToCurrentTerminal,
        }
      );

      if (printRes.ok) {
        notify(
          'ok',
          `Tirilla de prueba de ${kind === 'COMANDA' ? 'comanda' : 'precuenta'} enviada a ${resolved.dispositivo?.nombre || resolved.direccion}.`
        );
      } else {
        notify('err', printRes.error || 'No se pudo imprimir la tirilla de prueba.');
      }
    } finally {
      setTestingSlot(null);
    }
  };

  const handleTestDrawer = async (d: PosDispositivo) => {
    const res = await openCashDrawer(d.direccion, 'UNIVERSAL_RJ11');
    if (res.ok) notify('ok', `Pulso de apertura enviado al cajón monedero vía ${d.nombre}.`);
    else notify('err', res.error || 'No se pudo abrir el cajón monedero.');
  };

  const handleUpdateDispositivo = async (d: PosDispositivo, patch: Partial<PosDispositivo>) => {
    setSavingId(d.id);
    try {
      const merged: PosDispositivo = { ...d, ...patch };
      const res = await upsertPrinterDeviceDual({
        dispositivo: merged,
        lanHost: getLanHost() || null,
      });
      if (res.ok) {
        const nextList = dispositivos.map((x) =>
          x.id === d.id ? (res.dispositivo || merged) : x
        );
        applyCatalogState(nextList, cajas);
        notify('ok', `${merged.nombre} actualizado.`);
      } else {
        notify('err', res.error || 'No se pudo actualizar la impresora.');
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteDispositivo = async (d: PosDispositivo) => {
    setSavingId(d.id);
    try {
      const res = await deletePrinterDeviceDual({
        dispositivoId: d.id,
        lanHost: getLanHost() || null,
      });
      if (res.ok) {
        const filtered = dispositivos.filter((x) => x.id !== d.id);
        const cleanedCajas = cajas.map((c) => ({
          ...c,
          impresora_recibos_id: c.impresora_recibos_id === d.id ? null : c.impresora_recibos_id,
          impresora_comandas_id: c.impresora_comandas_id === d.id ? null : c.impresora_comandas_id,
          monedero_dispositivo_id:
            c.monedero_dispositivo_id === d.id ? null : c.monedero_dispositivo_id,
        }));
        applyCatalogState(filtered, cleanedCajas);
        setConfirmDeleteId(null);
        notify('ok', `${d.nombre} eliminada.`);
      } else {
        notify('err', res.error || 'No se pudo eliminar la impresora.');
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleSetContingencia = async (targetId: string) => {
    setSavingId('contingencia');
    try {
      const res = await posFetch('/api/admin-pos/dispositivos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SET_CONTINGENCIA_COCINA', id: targetId }),
      });
      const data = await res.json();
      if (data?.success) {
        notify(
          'ok',
          targetId
            ? 'Destino de comandas desviado correctamente.'
            : 'Contingencia desactivada (vuelve a la ruta normal).'
        );
        await loadDispositivos();
      }
    } finally {
      setSavingId(null);
    }
  };

  // Acordeón IP Avanzado: probar conexión antes de guardar
  const handleTestAdvancedIp = async () => {
    const v = validateAdvancedNetworkPrinterInput(ipForm);
    if (!v.ok) {
      setIpConnStatus({ ok: false, message: v.error || 'Revisa la IP y el puerto.' });
      return;
    }
    setTestingIpConn(true);
    setIpConnStatus(null);
    try {
      if (isTauriDesktop()) {
        const direct = await testPrinterConnection(v.direccion);
        if (direct.ok) {
          setIpConnStatus({
            ok: true,
            message: `Conexión directa exitosa con ${v.direccion}.`,
          });
          return;
        }
        // Fallback: si falla directo, intentar probar vía Caja Principal :4545
        const lanHost = getLanHost();
        if (lanHost && rolTerminal !== 'PRINCIPAL') {
          const cfg = loadElianaPosConfig();
          const relay = await sendRawTicketOutput(
            'Prueba conexión IP',
            buildShortPrinterTestSlip({
              kind: 'COMANDA',
              printerName: v.normalizedNombre,
              originLabel: `Red IP (${v.normalizedIp})`,
              anchoMm: v.normalizedAnchoPapel,
              terminalName: activeCaja?.nombre || 'Terminal',
            }),
            { ...cfg, anchoTicketMm: v.normalizedAnchoPapel },
            v.direccion,
            undefined,
            { allowDuplicate: true, targetLanHost: lanHost }
          );
          if (relay.ok) {
            setIpConnStatus({
              ok: true,
              message: `Conexión exitosa vía Caja Principal hacia ${v.direccion}.`,
            });
            return;
          }
        }
        setIpConnStatus({
          ok: false,
          message: direct.error || `No responde el puerto ${v.normalizedPort} en ${v.normalizedIp}.`,
        });
        return;
      }

      // En navegador / Android, intentar vía relevo Caja Principal :4545 si existe
      const lanHost = getLanHost();
      if (lanHost) {
        const cfg = loadElianaPosConfig();
        const relay = await sendRawTicketOutput(
          'Prueba conexión IP',
          buildShortPrinterTestSlip({
            kind: 'COMANDA',
            printerName: v.normalizedNombre,
            originLabel: `Red IP (${v.normalizedIp})`,
            anchoMm: v.normalizedAnchoPapel,
            terminalName: activeCaja?.nombre || 'Terminal',
          }),
          { ...cfg, anchoTicketMm: v.normalizedAnchoPapel },
          v.direccion,
          undefined,
          { allowDuplicate: true, targetLanHost: lanHost }
        );
        if (relay.ok) {
          setIpConnStatus({
            ok: true,
            message: `Prueba enviada correctamente a ${v.direccion} vía Caja Principal.`,
          });
          return;
        }
        setIpConnStatus({
          ok: false,
          message: relay.error || `No se pudo alcanzar ${v.direccion} desde Caja Principal.`,
        });
        return;
      }

      setIpConnStatus({
        ok: false,
        message: 'La prueba TCP directa requiere la app de escritorio o una Caja Principal conectada.',
      });
    } finally {
      setTestingIpConn(false);
    }
  };

  const handleSaveAdvancedIp = async (e: React.FormEvent) => {
    e.preventDefault();
    const built = buildAdvancedNetworkPrinterPayload(ipForm);
    if (!built.ok) {
      setIpConnStatus({ ok: false, message: built.error });
      return;
    }
    setSavingIpDevice(true);
    try {
      const res = await upsertPrinterDeviceDual({
        dispositivo: built.payload,
        lanHost: getLanHost() || null,
      });
      if (res.ok) {
        if (res.dispositivo) {
          applyCatalogState([...dispositivos, res.dispositivo], cajas);
        } else {
          await loadDispositivos();
        }
        setIpForm({ nombre: '', ip: '', puerto: '9100', anchoPapel: 80 });
        setIpConnStatus({ ok: true, message: `Impresora "${built.payload.nombre}" guardada.` });
        notify('ok', `Impresora de red "${built.payload.nombre}" guardada.`);
      } else {
        setIpConnStatus({ ok: false, message: res.error || 'No se pudo guardar la impresora.' });
        notify('err', res.error || 'No se pudo guardar la impresora.');
      }
    } finally {
      setSavingIpDevice(false);
    }
  };

  const renderBadgeClass = (kind: 'LOCAL_USB' | 'VIA_PRINCIPAL' | 'NETWORK_IP') => {
    if (kind === 'LOCAL_USB') {
      return 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800';
    }
    if (kind === 'VIA_PRINCIPAL') {
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800';
    }
    return 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-200 dark:border-violet-800';
  };

  return (
    <div className="space-y-4 text-zinc-900 dark:text-zinc-100">
      {/* Cabecera principal: Detección 1-clic + Limpiar duplicados */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-zinc-950 dark:text-white">
            Gestión de Impresoras
          </h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
            Detecta en un clic las impresoras de esta PC, de la Caja Principal y de la red local sin duplicados.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleAutoDetect()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {scanning ? 'Detectando...' : 'Detectar impresoras'}
          </button>
          <button
            type="button"
            disabled={cleaning || loading}
            onClick={() => void handleCleanDuplicates()}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {cleaning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Limpiar duplicados
          </button>
          <button
            type="button"
            onClick={() => void loadDispositivos()}
            className="p-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer"
            title="Refrescar"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bloque Principal Destacado: Impresoras de este terminal */}
      <div className="bg-white dark:bg-zinc-900 border-2 border-zinc-900 dark:border-zinc-500 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
              Impresoras de este terminal
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Asigna dónde salen las comandas y las precuentas. Los cambios se sincronizan al instante en todas las terminales.
            </p>
          </div>
          {cajasVisibles.length > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <label className="font-semibold text-zinc-700 dark:text-zinc-300">Terminal:</label>
              <select
                value={activeCaja?.id || ''}
                onChange={(e) => setSelectedCajaId(e.target.value)}
                className="px-2.5 py-1.5 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold"
              >
                {cajasVisibles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                    {c.tipo_terminal === 'COMANDERO_SALON'
                      ? ' (Comandera)'
                      : c.es_principal
                        ? ' (Caja Principal)'
                        : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {activeCaja ? (
          <div className="space-y-3">
            {/* Selector 1: Impresora de Comandas */}
            <div className="p-3 border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 flex flex-wrap items-end justify-between gap-3">
              <div className="flex-1 min-w-[230px] space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Impresora de Comandas (Cocina / Barra)
                  </label>
                  {comandasBadge && (
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono font-semibold border ${renderBadgeClass(comandasBadge.kind)}`}
                    >
                      {comandasBadge.label}
                    </span>
                  )}
                </div>
                <select
                  disabled={savingId === `caja-${activeCaja.id}`}
                  value={activeCaja.impresora_comandas_id || ''}
                  onChange={(e) =>
                    void handleAssignTerminalPeripherals(activeCaja, {
                      impresora_comandas_id: e.target.value || null,
                    })
                  }
                  className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                >
                  <option value="">Automática (según ruta general)</option>
                  {impresoras.map((imp) => (
                    <option key={imp.id} value={imp.id}>
                      {formatPrinterDisplayLabel(imp, cajas, activeCaja.id)} ({imp.ancho_papel || 58} mm)
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={testingSlot === 'COMANDA'}
                onClick={() => void handleTestSlot('COMANDA')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-zinc-900 dark:border-zinc-400 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-900 dark:text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {testingSlot === 'COMANDA' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                Probar comanda
              </button>
            </div>

            {/* Selector 2: Impresora de Precuentas y Recibos */}
            <div className="p-3 border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 flex flex-wrap items-end justify-between gap-3">
              <div className="flex-1 min-w-[230px] space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Impresora de Precuentas y Recibos
                  </label>
                  {precuentaBadge && (
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono font-semibold border ${renderBadgeClass(precuentaBadge.kind)}`}
                    >
                      {precuentaBadge.label}
                    </span>
                  )}
                </div>
                <select
                  disabled={savingId === `caja-${activeCaja.id}`}
                  value={activeCaja.impresora_recibos_id || ''}
                  onChange={(e) =>
                    void handleAssignTerminalPeripherals(activeCaja, {
                      impresora_recibos_id: e.target.value || null,
                    })
                  }
                  className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                >
                  <option value="">
                    {isSelectedComandera ? 'Automática (Caja Principal)' : 'Automática / USB Local'}
                  </option>
                  {impresoras.map((imp) => (
                    <option key={imp.id} value={imp.id}>
                      {formatPrinterDisplayLabel(imp, cajas, activeCaja.id)} ({imp.ancho_papel || 58} mm)
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={testingSlot === 'PRECUENTA'}
                onClick={() => void handleTestSlot('PRECUENTA')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-zinc-900 dark:border-zinc-400 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-900 dark:text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {testingSlot === 'PRECUENTA' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                Probar precuenta
              </button>
            </div>

            {showComanderaRelayNote && (
              <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Se imprimirá al instante a través de la Caja Principal, incluso sin internet.
                </span>
              </div>
            )}

            {/* Cajón monedero discreto solo para CAJA_PRINCIPAL / CAJA_SECUNDARIA */}
            {!isSelectedComandera && (
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                  Cajón Monedero RJ11 (vinculado a la impresora de recibos):
                </span>
                <select
                  disabled={savingId === `caja-${activeCaja.id}`}
                  value={activeCaja.monedero_dispositivo_id || ''}
                  onChange={(e) =>
                    void handleAssignTerminalPeripherals(activeCaja, {
                      monedero_dispositivo_id: e.target.value || null,
                    })
                  }
                  className="px-2.5 py-1.5 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 min-w-[220px]"
                >
                  <option value="">Usar la impresora de recibos de esta caja</option>
                  {monederosDisponibles.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre_monedero || `Cajón en ${m.nombre}`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 text-xs text-zinc-500 dark:text-zinc-400">
            No se encontró el registro de terminal todavía. Pulsa <b>Detectar impresoras</b> o verifica la conexión con Caja Principal.
          </div>
        )}
      </div>

      {/* Desvío de contingencia y KDS Cocina (compacto) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-zinc-900 dark:text-white">
              Desvío temporal de comandas (Contingencia)
            </div>
            {destinoComandasActual && (
              <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-mono text-[10px] font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> ACTIVA
              </span>
            )}
          </div>
          <select
            value={destinoComandasActual?.id || ''}
            disabled={savingId === 'contingencia'}
            onChange={(e) => void handleSetContingencia(e.target.value)}
            className="w-full px-3 py-1.5 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
          >
            <option value="">Normal (según impresora de cada terminal)</option>
            {impresoras.map((imp) => (
              <option key={imp.id} value={imp.id}>
                Desviar todo a: {imp.nombre}
              </option>
            ))}
          </select>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-3.5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-zinc-900 dark:text-white">
              Pantalla Cocina Kanban (KDS)
            </div>
            <div className="text-[11px] text-zinc-600 dark:text-zinc-400">
              Funciona en paralelo a las impresoras térmicas.
            </div>
          </div>
          <a
            href="/cocina"
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              if (!isTauriDesktop()) return;
              e.preventDefault();
              const url = buildDesktopSuiteSsoUrl('/cocina', getStoredDesktopToken());
              void openSuiteModuleWindow({
                moduleKey: 'COCINA_KDS',
                title: 'Cocina Kanban (KDS)',
                url,
              });
            }}
            className="px-3 py-2 bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-white text-white dark:text-zinc-950 font-mono text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 shrink-0"
          >
            <Kanban className="w-3.5 h-3.5" />
            Abrir KDS
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Lista de impresoras detectadas/registradas */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-zinc-900 dark:text-white">
            Impresoras detectadas y registradas ({impresoras.length})
          </h3>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Cargando impresoras...
          </div>
        ) : impresoras.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <Printer className="w-7 h-7 mx-auto text-zinc-400" />
            <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              Aún no hay impresoras registradas
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
              Pulsa <b>Detectar impresoras</b> para encontrar las impresoras de esta PC, de la Caja Principal y de la red local.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 p-4">
            {impresoras.map((d) => {
              const badge = classifyPrinterOriginBadge(d, cajas, activeCaja?.id || currentCajaId);
              const isConfirmingDelete = confirmDeleteId === d.id;
              return (
                <div
                  key={d.id}
                  className="p-3.5 border border-zinc-200 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-800/40 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {d.conexion === 'USB_WINDOWS' ? (
                          <Usb className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        ) : (
                          <Wifi className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                        )}
                        <input
                          type="text"
                          defaultValue={d.nombre}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val && val !== d.nombre) {
                              void handleUpdateDispositivo(d, { nombre: val });
                            }
                          }}
                          className="font-bold text-xs text-zinc-950 dark:text-white bg-transparent border-b border-transparent hover:border-zinc-300 dark:hover:border-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-300 outline-none px-0.5 w-full min-w-0"
                        />
                      </div>
                      <select
                        value={d.ancho_papel === 80 ? 80 : 58}
                        disabled={savingId === d.id}
                        onChange={(e) =>
                          void handleUpdateDispositivo(d, {
                            ancho_papel: Number(e.target.value) === 80 ? 80 : 58,
                          })
                        }
                        className="px-1.5 py-0.5 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 font-mono text-[10px] font-bold text-zinc-900 dark:text-zinc-100 shrink-0"
                      >
                        <option value={58}>58 mm</option>
                        <option value={80}>80 mm</option>
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-mono font-semibold border ${renderBadgeClass(badge.kind)}`}
                      >
                        {badge.label}
                      </span>
                      <span className="px-2 py-0.5 bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px] text-zinc-600 dark:text-zinc-300 truncate max-w-full">
                        {badge.endpointLabel}
                      </span>
                    </div>

                    {!isSelectedComandera && (
                      <label className="flex items-center gap-2 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(d.tiene_monedero_rj11)}
                          onChange={(e) =>
                            void handleUpdateDispositivo(d, {
                              tiene_monedero_rj11: e.target.checked,
                            })
                          }
                        />
                        <span>Cajón monedero RJ11 conectado</span>
                      </label>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-700">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handleTestSlot('PRECUENTA', d)}
                        className="px-2 py-1 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[10px] font-semibold text-zinc-800 dark:text-zinc-100 cursor-pointer"
                      >
                        Imprimir prueba
                      </button>
                      {d.tiene_monedero_rj11 && !isSelectedComandera && (
                        <button
                          type="button"
                          onClick={() => void handleTestDrawer(d)}
                          className="px-2 py-1 border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-[10px] font-semibold text-amber-900 dark:text-amber-200 cursor-pointer"
                        >
                          Probar cajón
                        </button>
                      )}
                    </div>

                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={savingId === d.id}
                          onClick={() => void handleDeleteDispositivo(d)}
                          className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 border border-zinc-300 dark:border-zinc-600 text-[10px] font-semibold text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(d.id)}
                        className="p-1.5 text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        title="Eliminar impresora"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Acordeón colapsado por defecto: Agregar impresora de red por IP (Avanzado) */}
      <div className="border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900">
        <button
          type="button"
          onClick={() => setShowAdvancedIp((v) => !v)}
          className="w-full px-4 py-3 text-left text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-between cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
        >
          <span>Agregar impresora de red por IP (Avanzado)</span>
          {showAdvancedIp ? (
            <ChevronUp className="w-4 h-4 text-zinc-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-zinc-500" />
          )}
        </button>

        {showAdvancedIp && (
          <form
            onSubmit={(e) => void handleSaveAdvancedIp(e)}
            className="p-4 border-t border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 space-y-3"
          >
            <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
              Úsalo solo si tu impresora térmica está conectada por cable de red con IP fija y no apareció en la detección automática.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block mb-1">
                  Nombre
                </label>
                <input
                  type="text"
                  value={ipForm.nombre}
                  onChange={(e) => setIpForm({ ...ipForm, nombre: e.target.value })}
                  placeholder="Ej: Barra o Cocina Caliente"
                  className="w-full px-2.5 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block mb-1">
                  IP de la impresora
                </label>
                <input
                  type="text"
                  value={ipForm.ip}
                  onChange={(e) => {
                    setIpForm({ ...ipForm, ip: e.target.value });
                    setIpConnStatus(null);
                  }}
                  placeholder="Ej: 192.168.1.200"
                  className="w-full px-2.5 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 font-mono text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block mb-1">
                  Puerto
                </label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={ipForm.puerto}
                  onChange={(e) => {
                    setIpForm({ ...ipForm, puerto: e.target.value });
                    setIpConnStatus(null);
                  }}
                  placeholder="9100"
                  className="w-full px-2.5 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 font-mono text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block mb-1">
                  Ancho de papel
                </label>
                <select
                  value={ipForm.anchoPapel}
                  onChange={(e) =>
                    setIpForm({
                      ...ipForm,
                      anchoPapel: Number(e.target.value) === 58 ? 58 : 80,
                    })
                  }
                  className="w-full px-2.5 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value={80}>80 mm</option>
                  <option value={58}>58 mm</option>
                </select>
              </div>
            </div>

            {ipConnStatus && (
              <div
                className={`px-3 py-2 border text-xs font-medium ${
                  ipConnStatus.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                }`}
              >
                {ipConnStatus.message}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={testingIpConn}
                onClick={() => void handleTestAdvancedIp()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {testingIpConn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Probar conexión
              </button>
              <button
                type="submit"
                disabled={savingIpDevice}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingIpDevice && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Guardar impresora
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

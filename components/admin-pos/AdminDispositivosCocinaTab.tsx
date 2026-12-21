'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Kanban,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  formatPeripheralTestSlip,
  getDesktopDiagnostics,
  isTauriDesktop,
  listWindowsPrintersDetailed,
  openCashDrawer,
  openSuiteModuleWindow,
  scanLanPrinters,
  sendRawTicketOutput,
  type WindowsPrinterDetailInfo,
} from '@/lib/posHardwareBridge';
import { loadElianaPosConfig, saveElianaPosConfig } from '@/lib/posConfig';
import { buildDesktopSuiteSsoUrl, getStoredDesktopToken, posFetch } from '@/lib/posApiClient';
import {
  loadOfflinePeripheralsCache,
  saveOfflinePeripheralsCache,
} from '@/lib/posPeripheralManager';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';

interface AdminDispositivosCocinaTabProps {
  notify: (type: 'ok' | 'err', text: string) => void;
  rolTerminal?: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
  currentCajaId?: string | null;
}

const ROL_USO_LABELS: Record<PosDispositivo['rol_uso'], string> = {
  RECIBOS_CAJA: 'Recibos / Facturas (Caja)',
  COMANDAS_COCINA: 'Comandas de Cocina',
  AMBOS: 'Recibos + Comandas',
  KDS_COCINA: 'Pantalla Kanban Cocina',
  SIN_ASIGNAR: 'Sin asignar',
};

export default function AdminDispositivosCocinaTab({
  notify,
  rolTerminal = 'PRINCIPAL',
  currentCajaId = null,
}: AdminDispositivosCocinaTabProps) {
  const [dispositivos, setDispositivos] = useState<PosDispositivo[]>([]);
  const [cajas, setCajas] = useState<PosCaja[]>([]);
  const [winPrinters, setWinPrinters] = useState<WindowsPrinterDetailInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newForm, setNewForm] = useState({
    nombre: '',
    tipo: 'IMPRESORA_TERMICA' as PosDispositivo['tipo'],
    conexion: (isTauriDesktop() ? 'USB_WINDOWS' : 'LAN_9100') as PosDispositivo['conexion'],
    direccion: '',
    rol_uso: 'RECIBOS_CAJA' as PosDispositivo['rol_uso'],
    caja_asignada_id: '',
    tiene_monedero_rj11: true,
    modelo_hardware: 'GENERICA_TERMICA',
  });

  const refreshWindowsQueues = useCallback(async () => {
    if (!isTauriDesktop()) return [];
    const list = await listWindowsPrintersDetailed();
    setWinPrinters(list);
    return list;
  }, []);

  const loadDispositivos = useCallback(async () => {
    setLoading(true);
    try {
      if (isTauriDesktop()) {
        void refreshWindowsQueues();
      }
      const res = await posFetch('/api/admin-pos/dispositivos', { cache: 'no-store' });
      const data = await res.json();
      if (data?.success) {
        const nextDevs = Array.isArray(data.dispositivos) ? (data.dispositivos as PosDispositivo[]) : [];
        const nextCajas = Array.isArray(data.cajas) ? (data.cajas as PosCaja[]) : [];
        setDispositivos(nextDevs);
        setCajas(nextCajas);
        saveOfflinePeripheralsCache(nextDevs, nextCajas);
        return;
      }
      const cached = loadOfflinePeripheralsCache();
      if (cached.dispositivos.length > 0 || cached.cajas.length > 0) {
        setDispositivos(cached.dispositivos);
        setCajas(cached.cajas);
      }
    } catch {
      const cached = loadOfflinePeripheralsCache();
      setDispositivos(cached.dispositivos);
      setCajas(cached.cajas);
    } finally {
      setLoading(false);
    }
  }, [refreshWindowsQueues]);

  useEffect(() => {
    void loadDispositivos();
  }, [loadDispositivos]);

  const impresoras = useMemo(
    () => dispositivos.filter((d) => d.tipo === 'IMPRESORA_TERMICA' && d.activo),
    [dispositivos]
  );

  const destinoComandasActual = useMemo(() => {
    return (
      impresoras.find((d) => d.es_contingencia_cocina) ||
      impresoras.find((d) => d.rol_uso === 'COMANDAS_COCINA' || d.rol_uso === 'AMBOS') ||
      null
    );
  }, [impresoras]);

  const syncPrimaryLocalPrinterConfig = useCallback((targetDireccion: string) => {
    if (!targetDireccion) return;
    const cfg = loadElianaPosConfig();
    saveElianaPosConfig({
      ...cfg,
      ipImpresora: targetDireccion,
      modeloCajon: 'UNIVERSAL_RJ11',
    });
  }, []);

  const handleAutoDetect = async () => {
    if (!isTauriDesktop()) {
      notify(
        'err',
        'La auto-detección de impresoras USB y Red funciona desde el aplicativo de escritorio en el establecimiento.'
      );
      return;
    }
    setScanning(true);
    try {
      const [lanAddrs, winDetails, diag] = await Promise.all([
        scanLanPrinters(),
        refreshWindowsQueues(),
        getDesktopDiagnostics(),
      ]);

      const localIp = diag.ok ? diag.data.localIp : '';
      const detected = [
        ...winDetails.map((w, idx) => ({
          direccion: `usb:${w.name}`,
          tipo: 'IMPRESORA_TERMICA' as const,
          conexion: 'USB_WINDOWS' as const,
          nombre: w.name,
          caja_host_usb_id: currentCajaId || null,
          host_ip_lan: localIp ? `${localIp}:4545` : null,
          tiene_monedero_rj11: Boolean(w.is_default || idx === 0),
          ancho_papel: 58,
          modelo_hardware: 'GENERICA_TERMICA',
          modelo_monedero: 'UNIVERSAL_RJ11',
        })),
        ...lanAddrs.map((addr, idx) => ({
          direccion: addr,
          tipo: 'IMPRESORA_TERMICA' as const,
          conexion: 'LAN_9100' as const,
          nombre: `Impresora de Red #${idx + 1}`,
          tiene_monedero_rj11: false,
          ancho_papel: 58,
          modelo_hardware: 'GENERICA_TERMICA',
          modelo_monedero: 'UNIVERSAL_RJ11',
        })),
      ];

      if (detected.length === 0) {
        notify(
          'err',
          'No se detectaron impresoras instaladas en Windows ni encendidas en red (:9100). Verifica que el cable USB esté conectado y reconocida en Impresoras de Windows.'
        );
        return;
      }

      const preferredLocal =
        winDetails.find((w) => w.is_default && !w.is_network_port) || winDetails[0] || null;
      if (preferredLocal) {
        syncPrimaryLocalPrinterConfig(`usb:${preferredLocal.name}`);
      } else if (lanAddrs[0]) {
        syncPrimaryLocalPrinterConfig(lanAddrs[0]);
      }

      try {
        const res = await posFetch('/api/admin-pos/dispositivos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'AUTO_REGISTER_DETECTED',
            caja_id: currentCajaId || null,
            detected,
          }),
        });
        const data = await res.json();
        if (data?.success) {
          notify('ok', `Detectadas y configuradas ${detected.length} impresora(s) en este equipo.`);
          await loadDispositivos();
          return;
        }
        notify('err', data?.error || 'Error sincronizando impresoras en el servidor.');
      } catch {
        const localFallback: PosDispositivo[] = detected.map((d, i) => ({
          id: `local-dev-${i + 1}`,
          nombre: d.nombre,
          tipo: d.tipo,
          conexion: d.conexion,
          direccion: d.direccion,
          rol_uso: i === 0 ? 'RECIBOS_CAJA' : 'SIN_ASIGNAR',
          caja_asignada_id: i === 0 ? currentCajaId : null,
          caja_host_usb_id: 'caja_host_usb_id' in d ? d.caja_host_usb_id : null,
          host_ip_lan: 'host_ip_lan' in d ? d.host_ip_lan : null,
          tiene_monedero_rj11: d.tiene_monedero_rj11,
          modelo_monedero: 'UNIVERSAL_RJ11',
          modelo_hardware: 'GENERICA_TERMICA',
          ancho_papel: 58,
          es_contingencia_cocina: false,
          estado_conexion: 'MODO LOCAL',
          activo: true,
        }));
        setDispositivos(localFallback);
        saveOfflinePeripheralsCache(localFallback);
        notify('ok', `Detectadas ${detected.length} impresora(s) y activadas localmente (sin internet).`);
      }
    } finally {
      setScanning(false);
    }
  };

  const handleUpdateDispositivo = async (d: PosDispositivo, patch: Partial<PosDispositivo>) => {
    setSavingId(d.id);
    try {
      const merged: PosDispositivo = { ...d, ...patch };
      if (merged.rol_uso === 'RECIBOS_CAJA' || merged.rol_uso === 'AMBOS') {
        syncPrimaryLocalPrinterConfig(merged.direccion);
      }
      const nextLocal = dispositivos.map((x) => (x.id === d.id ? merged : x));
      setDispositivos(nextLocal);
      saveOfflinePeripheralsCache(nextLocal, cajas);

      if (d.id.startsWith('local-dev-')) {
        notify('ok', `${merged.nombre} actualizado en este equipo.`);
        return;
      }

      const res = await posFetch('/api/admin-pos/dispositivos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merged),
      });
      const data = await res.json();
      if (data?.success) {
        notify('ok', `${merged.nombre} actualizado.`);
        await loadDispositivos();
      } else {
        notify('err', data?.error || 'Error guardando dispositivo');
      }
    } catch {
      notify('ok', 'Cambio guardado localmente en este terminal.');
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
            : 'Contingencia desactivada (vuelve a Cocina principal).'
        );
        await loadDispositivos();
      }
    } finally {
      setSavingId(null);
    }
  };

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
      patch.impresora_recibos_id !== undefined ? patch.impresora_recibos_id : caja.impresora_recibos_id ?? null;
    const nextComandasId =
      patch.impresora_comandas_id !== undefined ? patch.impresora_comandas_id : caja.impresora_comandas_id ?? null;
    const nextMonederoId =
      patch.monedero_dispositivo_id !== undefined
        ? patch.monedero_dispositivo_id
        : caja.monedero_dispositivo_id ?? null;

    const optimisticCaja: PosCaja = {
      ...caja,
      impresora_recibos_id: nextRecibosId,
      impresora_comandas_id: nextComandasId,
      monedero_dispositivo_id: caja.tipo_terminal === 'COMANDERO_SALON' ? null : nextMonederoId,
    };
    setCajas((curr) => curr.map((item) => (item.id === caja.id ? optimisticCaja : item)));
    setSavingId(`caja-${caja.id}`);
    try {
      if (currentCajaId != null && caja.id === currentCajaId) {
        const assignedRecibo = dispositivos.find((d) => d.id === nextRecibosId);
        if (assignedRecibo?.direccion) {
          syncPrimaryLocalPrinterConfig(assignedRecibo.direccion);
        }
      }

      const res = await posFetch('/api/admin-pos/cajas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_PERIPHERALS',
          id: caja.id,
          impresora_recibos_id: nextRecibosId,
          impresora_comandas_id: nextComandasId,
          monedero_dispositivo_id: nextMonederoId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const updatedCaja: PosCaja = data.caja ? (data.caja as PosCaja) : optimisticCaja;
        const nextCajasList = prevCajas.map((item) => (item.id === caja.id ? { ...item, ...updatedCaja } : item));
        setCajas(nextCajasList);
        saveOfflinePeripheralsCache(dispositivos, nextCajasList);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('eliana-peripherals-updated', { detail: { caja: updatedCaja } }));
        }
        notify('ok', `Periféricos de ${caja.nombre} actualizados.`);
      } else {
        setCajas(prevCajas);
        notify('err', data?.error || `Error asignando periféricos (HTTP ${res.status})`);
      }
    } catch (err: unknown) {
      setCajas(prevCajas);
      notify('err', err instanceof Error ? err.message : 'Error de red asignando periféricos');
    } finally {
      setSavingId(null);
    }
  };

  const monederosDisponibles = useMemo(
    () => dispositivos.filter((d) => d.activo && d.tiene_monedero_rj11),
    [dispositivos]
  );

  const cajasVisibles = useMemo(() => {
    if (rolTerminal === 'SECUNDARIA' && currentCajaId) {
      return cajas.filter((c) => c.id === currentCajaId);
    }
    return cajas;
  }, [cajas, rolTerminal, currentCajaId]);

  const handleTestPrint = async (d: PosDispositivo) => {
    const cfg = loadElianaPosConfig();
    const rawText = formatPeripheralTestSlip({
      nombre: d.nombre,
      conexion: d.conexion === 'USB_WINDOWS' ? 'USB / Cola Windows' : 'Red Ethernet',
      direccion: d.direccion,
      anchoMm: d.ancho_papel === 80 ? 80 : 58,
    });
    const res = await sendRawTicketOutput(
      `Prueba ${d.nombre}`,
      rawText,
      { ...cfg, anchoTicketMm: d.ancho_papel === 80 ? 80 : 58 },
      d.direccion,
      undefined,
      { allowDuplicate: true }
    );
    if (res.ok) notify('ok', `Tirilla de prueba enviada a ${d.nombre}.`);
    else notify('err', res.error || 'No se pudo imprimir en este equipo.');
  };

  const handleTestDrawer = async (d: PosDispositivo) => {
    const res = await openCashDrawer(d.direccion, 'UNIVERSAL_RJ11');
    if (res.ok) notify('ok', `Pulso de apertura enviado al cajón monedero vía ${d.nombre}.`);
    else notify('err', res.error || 'No se pudo abrir el cajón monedero.');
  };

  const openAddDeviceModal = async () => {
    const list = await refreshWindowsQueues();
    const firstWin = list[0];
    setNewForm({
      nombre: firstWin ? firstWin.name : '',
      tipo: 'IMPRESORA_TERMICA',
      conexion: firstWin ? 'USB_WINDOWS' : 'LAN_9100',
      direccion: firstWin ? `usb:${firstWin.name}` : '',
      rol_uso: 'RECIBOS_CAJA',
      caja_asignada_id: currentCajaId || '',
      tiene_monedero_rj11: true,
      modelo_hardware: 'GENERICA_TERMICA',
    });
    setShowAddModal(true);
  };

  return (
    <div className="space-y-4">
      {/* Banner superior: Destino de Comandas + Contingencia + Pantalla Kanban */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-zinc-200 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                ENRUTAMIENTO DE COMANDAS EN VIVO
              </div>
              <h3 className="text-sm font-semibold text-zinc-950">
                Destino actual de Comandas:{' '}
                <span className="text-blue-700">
                  {destinoComandasActual
                    ? destinoComandasActual.nombre
                    : 'Impresora configurada en cada Caja'}
                </span>
              </h3>
              <p className="text-xs text-zinc-600 mt-0.5">
                Si la impresora de Cocina se queda sin papel o falla, desvía todas las comandas de Cajas y Comanderos en 1 clic:
              </p>
            </div>
            {destinoComandasActual?.es_contingencia_cocina && (
              <span className="px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-semibold shrink-0 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                CONTINGENCIA
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={destinoComandasActual?.es_contingencia_cocina ? destinoComandasActual.id : ''}
              disabled={savingId === 'contingencia'}
              onChange={(e) => void handleSetContingencia(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-2 border border-zinc-300 bg-white text-xs font-medium"
            >
              <option value="">Normal (Impresora asignada a Cocina)</option>
              {impresoras.map((imp) => (
                <option key={imp.id} value={imp.id}>
                  Desviar todo a: {imp.nombre} ({imp.direccion})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-white border border-zinc-200 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              PANTALLA DE COCINA KANBAN (KDS)
            </div>
            <h3 className="text-sm font-semibold text-zinc-950">
              Tablero en Vivo: Nuevo → Preparando → Listo
            </h3>
            <p className="text-xs text-zinc-600 mt-0.5">
              Funciona independiente a las impresoras térmicas en tablets, PC Comandero o cualquier navegador.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
              className="px-4 py-2 bg-[#111111] hover:bg-zinc-800 text-white font-mono text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-2"
            >
              <Kanban className="w-4 h-4" />
              Abrir Pantalla Cocina Kanban
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Listado de dispositivos hardware (PASO 1) */}
      <div className="bg-white border border-zinc-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-blue-700">
              PASO 1 · DETECTAR Y PROBAR IMPRESORAS Y CAJONES
            </div>
            <h2 className="text-sm font-bold text-zinc-950 mt-0.5">
              Equipos Conectados ({dispositivos.length})
            </h2>
            <p className="text-[11px] text-zinc-600">
              Primero detecta las impresoras USB/Red, marca cuál tiene el cable RJ11 del cajón monedero y prueba que impriman o abran el cajón.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleAutoDetect()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {scanning ? 'Buscando en Windows y Red...' : 'Auto-Detectar Impresoras'}
            </button>
            <button
              type="button"
              onClick={() => void openAddDeviceModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#111111] hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Agregar Dispositivo
            </button>
            <button
              type="button"
              onClick={() => void loadDispositivos()}
              className="p-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 cursor-pointer"
              title="Refrescar"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-zinc-500">Cargando dispositivos...</div>
        ) : dispositivos.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Printer className="w-8 h-8 mx-auto text-zinc-400" />
            <div className="text-sm font-semibold text-zinc-800">Aún no hay impresoras registradas</div>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Presiona <b>Auto-Detectar Impresoras</b> para reconocer al instante todas las impresoras térmicas instaladas por USB en Windows o conectadas por red local sin escribir puertos manualmente.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 p-4">
            {dispositivos.map((d) => (
              <div
                key={d.id}
                className="p-4 border border-zinc-200 bg-zinc-50/40 flex flex-col justify-between gap-3 hover:border-zinc-400 transition-colors"
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {d.conexion === 'USB_WINDOWS' ? (
                        <Usb className="w-4 h-4 text-blue-600 shrink-0" />
                      ) : (
                        <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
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
                        className="font-bold text-sm text-zinc-950 bg-transparent border-b border-transparent hover:border-zinc-300 focus:border-[#111111] outline-none px-0.5 w-full min-w-0"
                      />
                    </div>
                    <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[10px] font-semibold flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3 h-3" /> {d.estado_conexion || 'ONLINE'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="px-2 py-0.5 bg-zinc-100 border border-zinc-200 font-mono text-[10px] text-zinc-700 truncate">
                      {d.direccion || d.conexion}
                    </span>
                    <select
                      value={d.ancho_papel || 58}
                      disabled={savingId === d.id}
                      onChange={(e) =>
                        void handleUpdateDispositivo(d, { ancho_papel: Number(e.target.value) === 80 ? 80 : 58 })
                      }
                      className="px-2 py-0.5 border border-zinc-300 bg-white font-mono text-[10px] font-bold"
                    >
                      <option value={58}>58 mm</option>
                      <option value={80}>80 mm</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 p-2 border border-zinc-200 bg-white cursor-pointer text-xs font-semibold text-zinc-800">
                    <input
                      type="checkbox"
                      checked={d.tiene_monedero_rj11}
                      onChange={(e) =>
                        void handleUpdateDispositivo(d, { tiene_monedero_rj11: e.target.checked })
                      }
                    />
                    <span>Tiene Cajón Monedero conectado (RJ11)</span>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {d.tipo === 'IMPRESORA_TERMICA' && (
                      <button
                        type="button"
                        onClick={() => void handleTestPrint(d)}
                        className="px-2.5 py-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-semibold text-zinc-800 cursor-pointer"
                      >
                        Imprimir Prueba
                      </button>
                    )}
                    {d.tiene_monedero_rj11 && (
                      <button
                        type="button"
                        onClick={() => void handleTestDrawer(d)}
                        className="px-2.5 py-1.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 cursor-pointer"
                      >
                        Probar Cajón
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (d.id.startsWith('local-dev-')) {
                        const filtered = dispositivos.filter((x) => x.id !== d.id);
                        setDispositivos(filtered);
                        saveOfflinePeripheralsCache(filtered, cajas);
                        notify('ok', 'Dispositivo eliminado.');
                        return;
                      }
                      const res = await posFetch(`/api/admin-pos/dispositivos?id=${d.id}`, {
                        method: 'DELETE',
                      });
                      const data = await res.json();
                      if (data?.success) {
                        notify('ok', 'Dispositivo eliminado.');
                        await loadDispositivos();
                      }
                    }}
                    className="p-1.5 text-zinc-400 hover:text-red-600 cursor-pointer"
                    title="Eliminar"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Matriz de Asignación de Periféricos por Terminal (PASO 2) */}
      <div className="bg-white border border-zinc-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 bg-zinc-50">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-blue-700">
            PASO 2 · ¿DÓNDE SALE CADA DOCUMENTO? (POR TERMINAL)
          </div>
          <h3 className="text-sm font-bold text-zinc-900 mt-0.5">
            Asignación de Facturas, Comandas y Cajón Monedero
          </h3>
          <p className="text-xs text-zinc-600 mt-0.5">
            Elige en cada columna qué impresora usa cada terminal para Recibos/Prefacturas y qué impresora recibe las comandas de cocina. Las Comanderas no manejan cajón ni facturación, pero sí imprimen prefacturas y comandas.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-white border-b border-zinc-200 text-zinc-600 font-medium">
              <tr>
                <th className="px-4 py-2.5">Terminal</th>
                <th className="px-3 py-2.5">Impresora Recibos / Facturas</th>
                <th className="px-3 py-2.5">Impresora Comandas Cocina</th>
                <th className="px-4 py-2.5">Cajón Monedero (RJ11)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {cajasVisibles.map((c) => {
                const isComandero = c.tipo_terminal === 'COMANDERO_SALON';
                const rowDisabled = savingId === `caja-${c.id}` || rolTerminal === 'SECUNDARIA';
                return (
                  <tr key={c.id} className="hover:bg-zinc-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-zinc-900">{c.nombre}</div>
                      <div className="text-[11px] text-zinc-500">
                        {isComandero ? 'Comandero Salón' : c.es_principal ? 'Caja Principal' : 'Caja Auxiliar'}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        disabled={rowDisabled}
                        value={c.impresora_recibos_id || ''}
                        onChange={(e) =>
                          void handleAssignTerminalPeripherals(c, {
                            impresora_recibos_id: e.target.value || null,
                          })
                        }
                        className="w-full min-w-[180px] px-2.5 py-1.5 border border-zinc-300 bg-white text-xs"
                      >
                        <option value="">{isComandero ? 'Automática (Caja Principal)' : 'Automática / USB Local'}</option>
                        {impresoras.map((imp) => (
                          <option key={imp.id} value={imp.id}>
                            {imp.nombre} ({imp.ancho_papel || 58}mm)
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        disabled={rowDisabled}
                        value={c.impresora_comandas_id || ''}
                        onChange={(e) =>
                          void handleAssignTerminalPeripherals(c, {
                            impresora_comandas_id: e.target.value || null,
                          })
                        }
                        className="w-full min-w-[180px] px-2.5 py-1.5 border border-zinc-300 bg-white text-xs"
                      >
                        <option value="">Según ruta general de Cocina</option>
                        {impresoras.map((imp) => (
                          <option key={imp.id} value={imp.id}>
                            {imp.nombre} ({imp.ancho_papel || 58}mm)
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {isComandero ? (
                        <span className="px-2 py-0.5 bg-zinc-100 border border-zinc-200 text-zinc-500 text-[11px]">
                          Bloqueado (Comandera)
                        </span>
                      ) : (
                        <select
                          disabled={rowDisabled}
                          value={c.monedero_dispositivo_id || ''}
                          onChange={(e) =>
                            void handleAssignTerminalPeripherals(c, {
                              monedero_dispositivo_id: e.target.value || null,
                            })
                          }
                          className="w-full min-w-[180px] px-2.5 py-1.5 border border-zinc-300 bg-white text-xs"
                        >
                          <option value="">En impresora local de esta Caja</option>
                          {monederosDisponibles.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.nombre_monedero || `Monedero en ${m.nombre}`}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-zinc-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const cleanDir =
                newForm.conexion === 'USB_WINDOWS' && newForm.direccion && !newForm.direccion.toLowerCase().startsWith('usb:')
                  ? `usb:${newForm.direccion}`
                  : newForm.direccion.trim();
              if (!cleanDir && (newForm.conexion === 'USB_WINDOWS' || newForm.conexion === 'LAN_9100')) {
                notify('err', 'Selecciona la impresora de Windows o ingresa la IP de red.');
                return;
              }
              if (newForm.rol_uso === 'RECIBOS_CAJA' || newForm.rol_uso === 'AMBOS') {
                syncPrimaryLocalPrinterConfig(cleanDir);
              }
              try {
                const res = await posFetch('/api/admin-pos/dispositivos', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    ...newForm,
                    direccion: cleanDir,
                    caja_asignada_id: newForm.caja_asignada_id || null,
                  }),
                });
                const data = await res.json();
                if (data?.success) {
                  setShowAddModal(false);
                  notify('ok', 'Dispositivo registrado y listo para usar.');
                  await loadDispositivos();
                } else {
                  notify('err', data?.error || 'Error registrando dispositivo');
                }
              } catch {
                const offlineDev: PosDispositivo = {
                  id: `local-dev-${Date.now()}`,
                  nombre: newForm.nombre.trim() || 'Impresora Local',
                  tipo: newForm.tipo,
                  conexion: newForm.conexion,
                  direccion: cleanDir,
                  rol_uso: newForm.rol_uso,
                  caja_asignada_id: newForm.caja_asignada_id || null,
                  tiene_monedero_rj11: newForm.tiene_monedero_rj11,
                  modelo_hardware: 'GENERICA_TERMICA',
                  modelo_monedero: 'UNIVERSAL_RJ11',
                  ancho_papel: 58,
                  es_contingencia_cocina: false,
                  estado_conexion: 'MODO LOCAL',
                  activo: true,
                };
                const nextList = [...dispositivos, offlineDev];
                setDispositivos(nextList);
                saveOfflinePeripheralsCache(nextList, cajas);
                setShowAddModal(false);
                notify('ok', 'Dispositivo guardado localmente en este equipo.');
              }
            }}
            className="bg-white border border-zinc-300 max-w-md w-full p-5 space-y-3"
          >
            <h3 className="font-semibold text-sm text-zinc-950">Agregar Dispositivo</h3>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-semibold block mb-1">Conexión</label>
                <select
                  value={newForm.conexion}
                  onChange={(e) => {
                    const nextConn = e.target.value as PosDispositivo['conexion'];
                    const firstWin = winPrinters[0];
                    setNewForm({
                      ...newForm,
                      conexion: nextConn,
                      direccion:
                        nextConn === 'USB_WINDOWS' && firstWin
                          ? `usb:${firstWin.name}`
                          : nextConn === 'LAN_9100'
                            ? ''
                            : newForm.direccion,
                      nombre:
                        nextConn === 'USB_WINDOWS' && firstWin && !newForm.nombre
                          ? firstWin.name
                          : newForm.nombre,
                    });
                  }}
                  className="w-full px-2.5 py-2 border border-zinc-300 bg-white"
                >
                  <option value="USB_WINDOWS">USB / Impresora instalada en Windows</option>
                  <option value="LAN_9100">Red Ethernet Directa (:9100)</option>
                  <option value="TERMINAL_APP">Pantalla / Tablet</option>
                  <option value="HID_USB">Lector de Código de Barras USB</option>
                </select>
              </div>

              {newForm.conexion === 'USB_WINDOWS' ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">Impresora reconocida por Windows</label>
                    <button
                      type="button"
                      onClick={() => void refreshWindowsQueues()}
                      className="text-[11px] font-medium text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Actualizar lista
                    </button>
                  </div>
                  {winPrinters.length > 0 ? (
                    <select
                      value={newForm.direccion}
                      onChange={(e) => {
                        const val = e.target.value;
                        const plainName = val.replace(/^usb:/i, '');
                        setNewForm({
                          ...newForm,
                          direccion: val,
                          nombre: plainName || newForm.nombre,
                        });
                      }}
                      className="w-full px-2.5 py-2 border border-zinc-300 bg-white font-medium"
                    >
                      {winPrinters.map((wp) => (
                        <option key={wp.name} value={`usb:${wp.name}`}>
                          {wp.name} ({wp.port_name})
                          {wp.is_default ? ' — Predeterminada' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={newForm.direccion.replace(/^usb:/i, '')}
                      onChange={(e) =>
                        setNewForm({
                          ...newForm,
                          direccion: e.target.value ? `usb:${e.target.value}` : '',
                        })
                      }
                      placeholder="Nombre exacto en Impresoras de Windows"
                      className="w-full px-2.5 py-2 border border-zinc-300"
                    />
                  )}
                </div>
              ) : newForm.conexion === 'LAN_9100' ? (
                <div>
                  <label className="font-semibold block mb-1">Dirección IP de la Impresora</label>
                  <input
                    type="text"
                    value={newForm.direccion}
                    onChange={(e) => setNewForm({ ...newForm, direccion: e.target.value })}
                    placeholder="Ej: 192.168.1.200:9100"
                    className="w-full px-2.5 py-2 border border-zinc-300 font-mono"
                  />
                </div>
              ) : null}

              <div>
                <label className="font-semibold block mb-1">Nombre Identificador</label>
                <input
                  type="text"
                  required
                  value={newForm.nombre}
                  onChange={(e) => setNewForm({ ...newForm, nombre: e.target.value })}
                  placeholder="Ej: Impresora Principal Caja o Cocina"
                  className="w-full px-3 py-2 border border-zinc-300"
                />
              </div>

              <div>
                <label className="font-semibold block mb-1">Función</label>
                <select
                  value={newForm.rol_uso}
                  onChange={(e) =>
                    setNewForm({ ...newForm, rol_uso: e.target.value as PosDispositivo['rol_uso'] })
                  }
                  className="w-full px-2.5 py-2 border border-zinc-300 bg-white"
                >
                  {Object.entries(ROL_USO_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 cursor-pointer font-semibold pt-1">
                <input
                  type="checkbox"
                  checked={newForm.tiene_monedero_rj11}
                  onChange={(e) => setNewForm({ ...newForm, tiene_monedero_rj11: e.target.checked })}
                />
                <span>Tiene Cajón Monedero conectado por cable RJ11</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-2 border border-zinc-300 text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-[#111111] text-white text-xs font-semibold cursor-pointer"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

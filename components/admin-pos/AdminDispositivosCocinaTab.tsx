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
  isTauriDesktop,
  listWindowsPrinters,
  openCashDrawer,
  scanLanPrinters,
  sendRawTicketOutput,
} from '@/lib/posHardwareBridge';
import { loadElianaPosConfig } from '@/lib/posConfig';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';

interface AdminDispositivosCocinaTabProps {
  notify: (type: 'ok' | 'err', text: string) => void;
  rolTerminal?: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
  currentCajaId?: string | null;
}

const ROL_USO_LABELS: Record<PosDispositivo['rol_uso'], string> = {
  RECIBOS_CAJA: 'Recibos / Precuentas (Caja)',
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
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newForm, setNewForm] = useState({
    nombre: '',
    tipo: 'IMPRESORA_TERMICA' as PosDispositivo['tipo'],
    conexion: 'LAN_9100' as PosDispositivo['conexion'],
    direccion: '',
    rol_uso: 'COMANDAS_COCINA' as PosDispositivo['rol_uso'],
    caja_asignada_id: '',
    tiene_monedero_rj11: false,
    modelo_hardware: '3NSTAR_RPT006',
  });

  const loadDispositivos = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin-pos/dispositivos', { cache: 'no-store' });
      const data = await res.json();
      if (data?.success) {
        setDispositivos(data.dispositivos || []);
        setCajas(data.cajas || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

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

  const handleAutoDetect = async () => {
    if (!isTauriDesktop()) {
      notify('err', 'La auto-detección de impresoras Ethernet/USB funciona desde ELIANA POS Escritorio en el local.');
      return;
    }
    setScanning(true);
    try {
      const [lanAddrs, usbNames] = await Promise.all([scanLanPrinters(), listWindowsPrinters()]);
      const detected = [
        ...lanAddrs.map((addr, idx) => ({
          direccion: addr,
          tipo: 'IMPRESORA_TERMICA',
          conexion: 'LAN_9100',
          nombre: `Impresora 3nStar Red #${idx + 1}`,
        })),
        ...usbNames.map((name) => ({
          direccion: `usb:${name}`,
          tipo: 'IMPRESORA_TERMICA',
          conexion: 'USB_WINDOWS',
          nombre: `Impresora USB (${name})`,
        })),
      ];

      if (detected.length === 0) {
        notify('err', 'No se detectaron impresoras encendidas en red (:9100) ni USB en este PC.');
        return;
      }

      const res = await fetch('/api/admin-pos/dispositivos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'AUTO_REGISTER_DETECTED', detected }),
      });
      const data = await res.json();
      if (data?.success) {
        notify('ok', `Detectadas y sincronizadas ${detected.length} impresora(s).`);
        await loadDispositivos();
      } else {
        notify('err', data?.error || 'Error registrando impresoras detectadas.');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleUpdateDispositivo = async (d: PosDispositivo, patch: Partial<PosDispositivo>) => {
    setSavingId(d.id);
    try {
      const merged = { ...d, ...patch };
      const res = await fetch('/api/admin-pos/dispositivos', {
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
    } finally {
      setSavingId(null);
    }
  };

  const handleSetContingencia = async (targetId: string) => {
    setSavingId('contingencia');
    try {
      const res = await fetch('/api/admin-pos/dispositivos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SET_CONTINGENCIA_COCINA', id: targetId }),
      });
      const data = await res.json();
      if (data?.success) {
        notify('ok', targetId ? 'Destino de comandas desviado correctamente.' : 'Contingencia desactivada (vuelve a Cocina principal).');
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
    setSavingId(`caja-${caja.id}`);
    try {
      const res = await fetch('/api/admin-pos/cajas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_PERIPHERALS',
          id: caja.id,
          impresora_recibos_id:
            patch.impresora_recibos_id !== undefined ? patch.impresora_recibos_id : caja.impresora_recibos_id ?? null,
          impresora_comandas_id:
            patch.impresora_comandas_id !== undefined ? patch.impresora_comandas_id : caja.impresora_comandas_id ?? null,
          monedero_dispositivo_id:
            patch.monedero_dispositivo_id !== undefined ? patch.monedero_dispositivo_id : caja.monedero_dispositivo_id ?? null,
        }),
      });
      const data = await res.json();
      if (data?.success) {
        notify('ok', `Periféricos de ${caja.nombre} actualizados.`);
        await loadDispositivos();
      } else {
        notify('err', data?.error || 'Error asignando periféricos');
      }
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
      conexion: d.conexion === 'USB_WINDOWS' ? 'USB Local' : 'Red Ethernet',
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
    if (res.ok) notify('ok', `Tirilla de prueba 58mm enviada a ${d.nombre}.`);
    else notify('err', res.error || 'No se pudo imprimir en este equipo.');
  };

  const handleTestDrawer = async (d: PosDispositivo) => {
    const res = await openCashDrawer(d.direccion, '3NSTAR_CD350');
    if (res.ok) notify('ok', `Pulso 24V enviado al monedero 3nStar CD350 vía ${d.nombre}.`);
    else notify('err', res.error || 'No se pudo abrir el monedero.');
  };

  return (
    <div className="space-y-4">
      {/* Banner superior: Destino de Comandas + Contingencia + Pantalla Kanban */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-zinc-200 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                ENRUTAMIENTO DE COMANDAS EN VIVO
              </div>
              <h3 className="text-sm font-bold text-zinc-950">
                Destino actual de Comandas:{' '}
                <span className="text-blue-700">
                  {destinoComandasActual ? destinoComandasActual.nombre : 'Impresora configurada en cada Caja'}
                </span>
              </h3>
              <p className="text-xs text-zinc-600 mt-0.5">
                Si la impresora de Cocina se queda sin papel o falla, desvía todas las comandas de Cajas y Comanderos en 1 clic:
              </p>
            </div>
            {destinoComandasActual?.es_contingencia_cocina && (
              <span className="px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-bold shrink-0 flex items-center gap-1">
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
              className="flex-1 min-w-[220px] px-3 py-2 border border-zinc-300 bg-white text-xs font-bold"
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
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-700">
              PANTALLA DE COCINA KANBAN (KDS)
            </div>
            <h3 className="text-sm font-bold text-zinc-950">
              Tablero en Vivo: Nuevo → Preparando → Listo
            </h3>
            <p className="text-xs text-zinc-600 mt-0.5">
              Funciona independiente a las impresoras térmicas en tablets Android, PC Comandero o cualquier navegador.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/cocina"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 bg-[#111111] hover:bg-zinc-800 text-white font-mono text-xs font-bold uppercase tracking-wider inline-flex items-center gap-2"
            >
              <Kanban className="w-4 h-4" />
              Abrir Pantalla Cocina Kanban
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Listado de dispositivos hardware */}
      <div className="bg-white border border-zinc-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-zinc-950">
              Impresoras Térmicas (3nStar RPT006), Monederos (CD350) y Periféricos
            </h2>
            <p className="text-[11px] text-zinc-500">
              El cajón monedero 3nStar CD350 va conectado por cable RJ11 detrás de la impresora de su Caja (marca &quot;Tiene Monedero RJ11&quot;).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleAutoDetect()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {scanning ? 'Buscando en Red y USB...' : 'Auto-Detectar Impresoras'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#111111] hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Agregar Manual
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
            <div className="text-sm font-bold text-zinc-800">Aún no hay impresoras registradas</div>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Abre ELIANA POS Escritorio en la Caja Principal y presiona <b>Auto-Detectar Impresoras</b> para encontrar automáticamente tus impresoras 3nStar RPT006 por red o USB sin buscar IPs en consola.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200">
            {dispositivos.map((d) => (
              <div key={d.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-zinc-50/70">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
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
                      className="font-bold text-sm text-zinc-950 bg-transparent border-b border-transparent hover:border-zinc-300 focus:border-[#111111] outline-none px-0.5"
                    />
                    <span className="px-2 py-0.5 bg-zinc-100 border border-zinc-200 font-mono text-[10px] font-semibold text-zinc-700">
                      {d.direccion || d.conexion}
                    </span>
                    <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[10px] font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> {d.estado_conexion || 'ONLINE'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-zinc-500 font-semibold">Función:</span>
                      <select
                        value={d.rol_uso}
                        disabled={savingId === d.id}
                        onChange={(e) =>
                          void handleUpdateDispositivo(d, {
                            rol_uso: e.target.value as PosDispositivo['rol_uso'],
                          })
                        }
                        className="px-2 py-1 border border-zinc-300 bg-white font-semibold text-xs"
                      >
                        {Object.entries(ROL_USO_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-zinc-500 font-semibold">Caja:</span>
                      <select
                        value={d.caja_asignada_id || ''}
                        disabled={savingId === d.id}
                        onChange={(e) =>
                          void handleUpdateDispositivo(d, {
                            caja_asignada_id: e.target.value || null,
                          })
                        }
                        className="px-2 py-1 border border-zinc-300 bg-white font-semibold text-xs"
                      >
                        <option value="">Compartida / Cocina</option>
                        {cajas.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nombre}
                          </option>
                        ))}
                      </select>
                    </div>

                    <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-zinc-800">
                      <input
                        type="checkbox"
                        checked={d.tiene_monedero_rj11}
                        onChange={(e) =>
                          void handleUpdateDispositivo(d, { tiene_monedero_rj11: e.target.checked })
                        }
                      />
                      <span>Tiene Monedero CD350 (RJ11)</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {d.tipo === 'IMPRESORA_TERMICA' && (
                    <button
                      type="button"
                      onClick={() => void handleTestPrint(d)}
                      className="px-3 py-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-800 cursor-pointer"
                    >
                      Imprimir Prueba
                    </button>
                  )}
                  {d.tiene_monedero_rj11 && (
                    <button
                      type="button"
                      onClick={() => void handleTestDrawer(d)}
                      className="px-3 py-1.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 cursor-pointer"
                    >
                      Probar Cajón
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch(`/api/admin-pos/dispositivos?id=${d.id}`, {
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

      {/* Matriz de Asignación de Periféricos por Terminal (Cambio en Caliente) */}
      <div className="bg-white border border-zinc-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 bg-[#FAFAFA]">
          <h3 className="text-sm font-semibold text-zinc-900">
            Asignación de Impresoras y Cajones Monederos por Terminal
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Asigna en vivo qué impresora y monedero usa cada Caja. Las Comanderas solo envían comandas (no tienen caja ni monedero).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-white border-b border-zinc-200 text-zinc-600 font-medium">
              <tr>
                <th className="px-4 py-2.5">Terminal</th>
                <th className="px-3 py-2.5">Impresora Recibos / Facturas</th>
                <th className="px-3 py-2.5">Impresora Comandas Cocina</th>
                <th className="px-4 py-2.5">Cajón Monedero (3nStar CD350)</th>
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
                      {isComandero ? (
                        <span className="text-[11px] text-zinc-400">No aplica en Comandera</span>
                      ) : (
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
                          <option value="">Por defecto / Local</option>
                          {impresoras.map((imp) => (
                            <option key={imp.id} value={imp.id}>
                              {imp.nombre} ({imp.ancho_papel || 58}mm)
                            </option>
                          ))}
                        </select>
                      )}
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
                          <option value="">Sin monedero asignado</option>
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
              const res = await fetch('/api/admin-pos/dispositivos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  ...newForm,
                  caja_asignada_id: newForm.caja_asignada_id || null,
                }),
              });
              const data = await res.json();
              if (data?.success) {
                setShowAddModal(false);
                notify('ok', 'Dispositivo registrado.');
                await loadDispositivos();
              } else {
                notify('err', data?.error || 'Error registrando dispositivo');
              }
            }}
            className="bg-white border border-zinc-300 max-w-md w-full p-5 space-y-3"
          >
            <h3 className="font-bold text-sm text-zinc-950">Agregar Dispositivo</h3>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-semibold block mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  value={newForm.nombre}
                  onChange={(e) => setNewForm({ ...newForm, nombre: e.target.value })}
                  placeholder="Ej: Impresora Cocina 3nStar"
                  className="w-full px-3 py-2 border border-zinc-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Conexión</label>
                  <select
                    value={newForm.conexion}
                    onChange={(e) =>
                      setNewForm({ ...newForm, conexion: e.target.value as PosDispositivo['conexion'] })
                    }
                    className="w-full px-2.5 py-2 border border-zinc-300 bg-white"
                  >
                    <option value="LAN_9100">Red Ethernet (:9100)</option>
                    <option value="USB_WINDOWS">USB Windows</option>
                    <option value="TERMINAL_APP">Pantalla / Tablet</option>
                    <option value="HID_USB">Lector Barras USB</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Dirección IP o USB</label>
                  <input
                    type="text"
                    value={newForm.direccion}
                    onChange={(e) => setNewForm({ ...newForm, direccion: e.target.value })}
                    placeholder="192.168.1.200:9100"
                    className="w-full px-2.5 py-2 border border-zinc-300 font-mono"
                  />
                </div>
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
                <span>Tiene Cajón Monedero 3nStar CD350 conectado (RJ11)</span>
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
                className="px-4 py-2 bg-[#111111] text-white text-xs font-bold cursor-pointer"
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

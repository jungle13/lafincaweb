'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Printer,
  Filter,
  BookmarkPlus,
  Trash2,
  ShieldAlert,
  RefreshCw,
  Receipt,
  Calculator,
  Activity,
  Package,
  Flame,
  Users,
  CreditCard,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import {
  exportReportToExcel,
  exportReportToPdf,
  exportReportToThermal,
  type ReportDetailLevel,
  type ReportPayload,
  type ReportPresetType,
} from '@/lib/reportsExporter';

const PRESET_CARDS: Array<{
  id: ReportPresetType;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'VENTAS_DETALLADAS', label: 'Ventas Detalladas', desc: 'Factura por factura, ítems, medios y turnos', icon: Receipt },
  { id: 'CORTES_CAJA', label: 'Cortes de Caja (X/Z)', desc: 'Base, salidas, efectivo contado y descuadres', icon: Calculator },
  { id: 'BITACORA_AUDITORIA', label: 'Bitácora Auditable', desc: 'Cajón, anulaciones, descuentos y alertas', icon: Activity },
  { id: 'PRODUCTOS_CONSUMOS', label: 'Productos y Consumos', desc: 'Ranking de platos, consumos y devoluciones', icon: Package },
  { id: 'COSTEO_MERMAS', label: 'Costeo y Mermas', desc: 'Hoja de costos, mermas de cocina e inventario', icon: Flame },
  { id: 'PERSONAL_PROPINAS', label: 'Personal y Propinas', desc: 'Ventas, tickets y propinas por colaborador', icon: Users },
  { id: 'CLIENTES_CARTERA', label: 'Cartera y Créditos', desc: 'Créditos otorgados, abonos y saldos', icon: CreditCard },
];

function shiftDate(days: number): string {
  const base = new Date(`${getColombiaDateStr()}T12:00:00-05:00`);
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

export default function ReportsStudioView() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const hoy = useMemo(() => getColombiaDateStr(), []);
  const [tipo, setTipo] = useState<ReportPresetType>('VENTAS_DETALLADAS');
  const [nivel, setNivel] = useState<ReportDetailLevel>('ESTANDAR');
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hoy);
  const [caja, setCaja] = useState('TODAS');
  const [usuario, setUsuario] = useState('TODOS');
  const [turno, setTurno] = useState('TODOS');
  const [metodo, setMetodo] = useState('TODOS');
  const [canal, setCanal] = useState('TODOS');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [reportData, setReportData] = useState<
    (ReportPayload & {
      catalogos?: { usuarios?: any[]; cajas?: any[] };
      plantillas?: any[];
    }) | null
  >(null);

  const [showSaveModal, setShowSaveModal] = useState(false);
  const [tplNombre, setTplNombre] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    if (typeof window === 'undefined') return {};
    const tk =
      localStorage.getItem('eliana_auth_token') ||
      localStorage.getItem('auth_token') ||
      localStorage.getItem('token') ||
      '';
    return tk ? { Authorization: `Bearer ${tk}`, 'X-Eliana-Token': tk } : {};
  }, []);

  const fetchReport = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({
        desde,
        hasta,
        tipo,
        nivel,
        caja,
        usuario,
        turno,
        metodo,
        canal,
      });
      const res = await fetch(`/api/informes?${qs.toString()}`, {
        headers: authHeaders(),
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error cargando informe');
      setReportData(json);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error consultando informes');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, desde, hasta, tipo, nivel, caja, usuario, turno, metodo, canal, authHeaders]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplNombre.trim()) return;
    setSavingTpl(true);
    try {
      const res = await fetch('/api/informes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          nombre: tplNombre.trim(),
          descripcion: tplDesc.trim(),
          tipo_base: tipo,
          nivel_detalle: nivel,
          configuracion: { caja, usuario, turno, metodo, canal },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo guardar');
      setShowSaveModal(false);
      setTplNombre('');
      setTplDesc('');
      setStatusMsg(`Plantilla "${json.plantilla?.nombre}" guardada.`);
      await fetchReport();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error guardando plantilla');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      const res = await fetch(`/api/informes?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error('Error eliminando plantilla');
      await fetchReport();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error eliminando plantilla');
    }
  };

  const applyTemplate = (tpl: any) => {
    if (tpl.tipo_base) setTipo(tpl.tipo_base as ReportPresetType);
    if (tpl.nivel_detalle) setNivel(tpl.nivel_detalle as ReportDetailLevel);
    const cfg = tpl.configuracion || {};
    if (cfg.caja) setCaja(cfg.caja);
    if (cfg.usuario) setUsuario(cfg.usuario);
    if (cfg.turno) setTurno(cfg.turno);
    if (cfg.metodo) setMetodo(cfg.metodo);
    if (cfg.canal) setCanal(cfg.canal);
    setStatusMsg(`Plantilla "${tpl.nombre}" aplicada.`);
  };

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto mt-16 bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
        <h2 className="text-lg font-extrabold text-zinc-900">Acceso Exclusivo de Administración</h2>
        <p className="text-sm text-zinc-600">
          El Centro de Informes y Exportación Gerencial solo está disponible para usuarios con rol Administrador.
        </p>
      </div>
    );
  }

  const kpis = reportData?.kpis;
  const usuariosList = reportData?.catalogos?.usuarios || [];
  const cajasList = reportData?.catalogos?.cajas || [];
  const plantillas = reportData?.plantillas || [];

  return (
    <div className="space-y-4">
      {/* Header + Botones de Exportación */}
      <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-zinc-950 tracking-tight">
            Centro de Informes Gerenciales y Auditoría
          </h1>
          <p className="text-xs text-zinc-500">
            Arma, filtra, guarda plantillas y exporta en PDF Carta, Excel multi-hoja (.xlsx) o Térmica 80mm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="px-3 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 flex items-center gap-1.5 cursor-pointer"
          >
            <BookmarkPlus className="w-4 h-4 text-blue-600" />
            Guardar Plantilla
          </button>

          <button
            type="button"
            disabled={!reportData || loading}
            onClick={() => reportData && exportReportToPdf(reportData)}
            className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" />
            PDF Carta
          </button>

          <button
            type="button"
            disabled={!reportData || loading}
            onClick={() => reportData && exportReportToExcel(reportData)}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Excel (.xlsx)
          </button>

          <button
            type="button"
            disabled={!reportData || loading}
            onClick={async () => {
              if (!reportData) return;
              const res = await exportReportToThermal(reportData, user?.name || user?.username || 'ADMIN');
              setStatusMsg(
                res.ok
                  ? 'Informe enviado a impresora térmica 80mm y archivado en PDF.'
                  : `Térmica: ${res.error || 'Impresora no disponible'}`
              );
            }}
            className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            Térmica 80mm
          </button>
        </div>
      </div>

      {/* 7 Tarjetas de Informes Predefinidos */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {PRESET_CARDS.map((card) => {
          const Icon = card.icon;
          const active = tipo === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setTipo(card.id)}
              className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col gap-1 ${
                active
                  ? 'bg-zinc-950 text-white border-zinc-950 shadow-sm'
                  : 'bg-white text-zinc-800 border-zinc-200 hover:border-zinc-400'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-amber-400' : 'text-zinc-500'}`} />
              <div className="text-xs font-extrabold leading-tight">{card.label}</div>
              <div className={`text-[10px] leading-snug ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>
                {card.desc}
              </div>
            </button>
          );
        })}
      </div>

      {/* Plantillas guardadas */}
      {plantillas.length > 0 && (
        <div className="bg-white border border-zinc-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mr-1">
            Mis Plantillas:
          </span>
          {plantillas.map((tpl: any) => (
            <div
              key={tpl.id}
              className="inline-flex items-center gap-1 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1 text-xs font-bold text-blue-900"
            >
              <button type="button" onClick={() => applyTemplate(tpl)} className="cursor-pointer hover:underline">
                {tpl.nombre}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteTemplate(tpl.id)}
                title="Eliminar plantilla"
                className="text-blue-400 hover:text-rose-600 cursor-pointer ml-1"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Barra de Filtros */}
      <div className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-700">
            <Filter className="w-4 h-4 text-zinc-500" />
            Filtros del Informe
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { label: 'Hoy', d: hoy, h: hoy },
              { label: 'Ayer', d: shiftDate(-1), h: shiftDate(-1) },
              { label: 'Últimos 7 días', d: shiftDate(-6), h: hoy },
              { label: 'Este mes', d: `${hoy.slice(0, 7)}-01`, h: hoy },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setDesde(p.d);
                  setHasta(p.h);
                }}
                className="px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-bold text-zinc-700 cursor-pointer"
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={fetchReport}
              disabled={loading}
              className="px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-800 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Desde</label>
            <input
              type="date"
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Hasta</label>
            <input
              type="date"
              value={hasta}
              onChange={(e) => setHasta(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Caja / Comandera</label>
            <select
              value={caja}
              onChange={(e) => setCaja(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="TODAS">Todas</option>
              {cajasList.map((c: any) => (
                <option key={c.id} value={c.nombre}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Usuario / Mesero</label>
            <select
              value={usuario}
              onChange={(e) => setUsuario(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="TODOS">Todos</option>
              {usuariosList.map((u: any) => (
                <option key={u.id} value={u.nombre_cajero}>
                  {u.nombre_cajero} ({u.cargo_area})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Turno</label>
            <select
              value={turno}
              onChange={(e) => setTurno(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="TODOS">Todos</option>
              {(reportData?.sesiones || []).map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.fecha} T#{s.numero_turno} ({s.caja_nombre})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Medio Pago</label>
            <select
              value={metodo}
              onChange={(e) => setMetodo(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="TODOS">Todos</option>
              <option value="EFECTIVO">Efectivo</option>
              <option value="DATAFONO">Datáfono</option>
              <option value="TRANSFERENCIA">Transferencia</option>
              <option value="CREDITO">Crédito</option>
              <option value="MIXTO">Mixto</option>
              <option value="CONSUMO_INTERNO">Consumo Interno</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Canal</label>
            <select
              value={canal}
              onChange={(e) => setCanal(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="TODOS">Todos</option>
              <option value="SALON_MESA">Mesas Salón</option>
              <option value="DOMICILIO">Domicilios</option>
              <option value="MOSTRADOR">Mostrador</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-0.5">Nivel Detalle</label>
            <select
              value={nivel}
              onChange={(e) => setNivel(e.target.value as ReportDetailLevel)}
              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-bold bg-zinc-50"
            >
              <option value="RESUMIDO">Resumido</option>
              <option value="ESTANDAR">Estándar</option>
              <option value="FORENSE">Forense Completo</option>
            </select>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex justify-between">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="cursor-pointer underline">
            Cerrar
          </button>
        </div>
      )}

      {/* KPIs */}
      {kpis && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Ventas Netas</div>
            <div className="text-lg font-extrabold text-zinc-950">${formatMoney(kpis.ventasNetas)}</div>
            <div className="text-[11px] text-zinc-500">{kpis.facturasVentaCount} facturas</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Efectivo</div>
            <div className="text-lg font-extrabold text-emerald-700">${formatMoney(kpis.totalEfectivo)}</div>
            <div className="text-[11px] text-zinc-500">Salidas: ${formatMoney(kpis.totalSalidasCaja)}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Datáfono / Transf.</div>
            <div className="text-lg font-extrabold text-blue-700">
              ${formatMoney(kpis.totalDatafono + kpis.totalTransferencia)}
            </div>
            <div className="text-[11px] text-zinc-500">
              Dat: ${formatMoney(kpis.totalDatafono)} · Trf: ${formatMoney(kpis.totalTransferencia)}
            </div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Créditos / Consumos</div>
            <div className="text-lg font-extrabold text-amber-700">${formatMoney(kpis.totalCredito)}</div>
            <div className="text-[11px] text-zinc-500">Consumos: ${formatMoney(kpis.totalConsumoInterno)}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Devoluciones / Mermas</div>
            <div className="text-lg font-extrabold text-rose-700">${formatMoney(kpis.totalDevoluciones)}</div>
            <div className="text-[11px] text-zinc-500">Mermas: ${formatMoney(kpis.totalMermasValor)}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-3">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Cuadre Turnos</div>
            <div
              className={`text-lg font-extrabold ${
                kpis.diferenciaCuadreAcumulada < 0
                  ? 'text-rose-700'
                  : kpis.diferenciaCuadreAcumulada > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {kpis.diferenciaCuadreAcumulada >= 0 ? '+' : ''}
              ${formatMoney(kpis.diferenciaCuadreAcumulada)}
            </div>
            <div className="text-[11px] text-zinc-500">{kpis.alertasCriticas} alertas altas/críticas</div>
          </div>
        </div>
      )}

      {/* Vista Previa Hoja Carta */}
      <div className="bg-white border border-zinc-300 rounded-xl overflow-hidden shadow-sm">
        <div className="px-4 py-2.5 bg-zinc-900 text-white flex items-center justify-between text-xs font-bold">
          <span>
            Vista Previa Hoja — {PRESET_CARDS.find((c) => c.id === tipo)?.label} ({nivel})
          </span>
          <span className="text-zinc-300">
            {desde} a {hasta}
          </span>
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          {tipo === 'VENTAS_DETALLADAS' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Factura</th>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Caja</th>
                  <th className="px-3 py-2">Cajero / Mesero</th>
                  <th className="px-3 py-2">Canal</th>
                  <th className="px-3 py-2">Medio</th>
                  <th className="px-3 py-2">Detalle Productos</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.ordenes || []).map((o: any) => (
                  <tr key={o.id} className="hover:bg-zinc-50">
                    <td className="px-3 py-2 font-bold text-zinc-900">{o.consecutivo}</td>
                    <td className="px-3 py-2 text-zinc-600">{o.fecha}</td>
                    <td className="px-3 py-2">{o.caja_nombre}</td>
                    <td className="px-3 py-2">
                      {o.cajero_nombre} / {o.mesero_nombre || 'N/A'}
                    </td>
                    <td className="px-3 py-2">
                      {o.canal_venta === 'SALON_MESA'
                        ? `Mesa ${o.mesa_numero ?? ''}`
                        : o.canal_venta === 'DOMICILIO'
                          ? `Domicilio (${o.cliente_nombre || ''})`
                          : 'Mostrador'}
                    </td>
                    <td className="px-3 py-2 font-semibold">{o.metodo_pago}</td>
                    <td className="px-3 py-2 text-zinc-600">
                      {nivel === 'RESUMIDO'
                        ? `${(o.items || []).length} ítems`
                        : (o.items || [])
                            .filter((it: any) => it.estado_comanda !== 'ANULADO')
                            .map((it: any) => `${it.cantidad}x ${it.nombre_producto}`)
                            .join(', ')}
                    </td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(o.gran_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'CORTES_CAJA' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Turno</th>
                  <th className="px-3 py-2">Caja</th>
                  <th className="px-3 py-2">Cajero</th>
                  <th className="px-3 py-2 text-right">Base</th>
                  <th className="px-3 py-2 text-right">Venta POS</th>
                  <th className="px-3 py-2 text-right">Salidas</th>
                  <th className="px-3 py-2 text-right">Contado</th>
                  <th className="px-3 py-2 text-right">Diferencia</th>
                  <th className="px-3 py-2">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.sesiones || []).map((s: any) => (
                  <tr key={s.id} className="hover:bg-zinc-50">
                    <td className="px-3 py-2">{s.fecha}</td>
                    <td className="px-3 py-2 font-bold">#{s.numero_turno || 1}</td>
                    <td className="px-3 py-2">{s.caja_nombre}</td>
                    <td className="px-3 py-2">{s.cajero_nombre}</td>
                    <td className="px-3 py-2 text-right">${formatMoney(s.efectivo_inicial)}</td>
                    <td className="px-3 py-2 text-right font-semibold">${formatMoney(s.venta_pos)}</td>
                    <td className="px-3 py-2 text-right text-rose-700">${formatMoney(s.total_salidas)}</td>
                    <td className="px-3 py-2 text-right">${formatMoney(s.efectivo_cierre)}</td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(s.diferencia_cuadre)}</td>
                    <td className="px-3 py-2">{s.estado}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'BITACORA_AUDITORIA' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Riesgo</th>
                  <th className="px-3 py-2">Evento</th>
                  <th className="px-3 py-2">Caja</th>
                  <th className="px-3 py-2">Usuario</th>
                  <th className="px-3 py-2 text-right">Valor</th>
                  <th className="px-3 py-2">Descripción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.auditoria || []).map((a: any) => (
                  <tr key={a.id} className="hover:bg-zinc-50">
                    <td className="px-3 py-2">{a.fecha}</td>
                    <td className="px-3 py-2 font-bold">{a.nivel_riesgo}</td>
                    <td className="px-3 py-2 font-semibold">{a.tipo_alerta}</td>
                    <td className="px-3 py-2">{a.caja_nombre}</td>
                    <td className="px-3 py-2">{a.usuario_cajero}</td>
                    <td className="px-3 py-2 text-right font-bold">${formatMoney(a.valor_afectado)}</td>
                    <td className="px-3 py-2 text-zinc-600">{a.descripcion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'PRODUCTOS_CONSUMOS' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Producto</th>
                  <th className="px-3 py-2">Categoría</th>
                  <th className="px-3 py-2 text-right">Cantidad</th>
                  <th className="px-3 py-2 text-right">Total Facturado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.productosRanking || []).map((p) => (
                  <tr key={p.nombre} className="hover:bg-zinc-50">
                    <td className="px-3 py-2 font-bold">{p.nombre}</td>
                    <td className="px-3 py-2">{p.categoria}</td>
                    <td className="px-3 py-2 text-right font-semibold">{p.cantidad}</td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(p.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'COSTEO_MERMAS' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2">Insumo</th>
                  <th className="px-3 py-2">Categoría</th>
                  <th className="px-3 py-2 text-right">Cantidad</th>
                  <th className="px-3 py-2 text-right">Valor</th>
                  <th className="px-3 py-2">Observaciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.costeoCocina || []).map((c: any) => (
                  <tr key={c.id} className="hover:bg-zinc-50">
                    <td className="px-3 py-2">{c.fecha}</td>
                    <td className="px-3 py-2 font-bold">{c.tipo}</td>
                    <td className="px-3 py-2 font-semibold">{c.nombre_insumo}</td>
                    <td className="px-3 py-2">{c.categoria}</td>
                    <td className="px-3 py-2 text-right">
                      {c.cantidad} {c.unidad}
                    </td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(c.valor_total)}</td>
                    <td className="px-3 py-2 text-zinc-600">{c.observaciones}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'PERSONAL_PROPINAS' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Colaborador</th>
                  <th className="px-3 py-2 text-right">Tickets</th>
                  <th className="px-3 py-2 text-right">Ventas</th>
                  <th className="px-3 py-2 text-right">Propinas</th>
                  <th className="px-3 py-2 text-right">Consumos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.personalResumen || []).map((p) => (
                  <tr key={p.nombre} className="hover:bg-zinc-50">
                    <td className="px-3 py-2 font-bold">{p.nombre}</td>
                    <td className="px-3 py-2 text-right">{p.facturas}</td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(p.ventas)}</td>
                    <td className="px-3 py-2 text-right text-emerald-700 font-bold">${formatMoney(p.propinas)}</td>
                    <td className="px-3 py-2 text-right text-purple-700">${formatMoney(p.consumos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tipo === 'CLIENTES_CARTERA' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-100 text-zinc-700 font-bold sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2">Cliente</th>
                  <th className="px-3 py-2">Factura</th>
                  <th className="px-3 py-2">Caja</th>
                  <th className="px-3 py-2 text-right">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(reportData?.creditos || []).map((cr: any) => (
                  <tr key={cr.id} className="hover:bg-zinc-50">
                    <td className="px-3 py-2">{cr.fecha}</td>
                    <td className="px-3 py-2 font-bold">{cr.tipo}</td>
                    <td className="px-3 py-2">{cr.cliente_nombre}</td>
                    <td className="px-3 py-2">{cr.orden_consecutivo || '-'}</td>
                    <td className="px-3 py-2">{cr.caja_nombre}</td>
                    <td className="px-3 py-2 text-right font-extrabold">${formatMoney(cr.monto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Modal Guardar Plantilla */}
      {showSaveModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTemplate}
            className="bg-white rounded-2xl border border-zinc-200 max-w-md w-full p-5 space-y-3 shadow-xl"
          >
            <h3 className="text-base font-extrabold text-zinc-900">Guardar Plantilla de Informe</h3>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Nombre de la Plantilla *</label>
              <input
                type="text"
                required
                value={tplNombre}
                onChange={(e) => setTplNombre(e.target.value)}
                placeholder="Ej: Cierre Caja Principal + Auditoría"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Descripción (opcional)</label>
              <input
                type="text"
                value={tplDesc}
                onChange={(e) => setTplDesc(e.target.value)}
                placeholder="Filtros habituales para revisión gerencial"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSaveModal(false)}
                className="px-3.5 py-2 rounded-lg border border-zinc-300 text-xs font-bold text-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingTpl}
                className="px-4 py-2 rounded-lg bg-zinc-950 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {savingTpl ? 'Guardando...' : 'Guardar Plantilla'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

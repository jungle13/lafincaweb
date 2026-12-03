'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  BookmarkPlus,
  Calculator,
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Flame,
  Landmark,
  Layers,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Scale,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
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

interface HubCard {
  id: ReportPresetType;
  label: string;
  desc: string;
  badge: string;
  group: 'CONTABLE' | 'OPERATIVO';
  icon: React.ComponentType<{ className?: string }>;
}

const HUB_CARDS: HubCard[] = [
  {
    id: 'ESTADO_RESULTADOS',
    label: 'Estado de Resultados (P&G)',
    desc: 'Ingresos 4140, costos 6140/7205, gastos 51xx/52xx desglosados y links directos.',
    badge: 'PUC 4-5-6-7',
    group: 'CONTABLE',
    icon: TrendingUp,
  },
  {
    id: 'INFORME_GASTOS',
    label: 'Informe de Gastos (Operativos y Admin)',
    desc: 'Gastos Operativos (52xx), Administrativos y Fijos (51xx) con soporte DS / RC.',
    badge: 'PUC 51 / 52',
    group: 'CONTABLE',
    icon: Wallet,
  },
  {
    id: 'FLUJO_CAJA',
    label: 'Flujo de Caja',
    desc: 'Entradas de efectivo/bancos vs. egresos CE, caja menor y préstamos.',
    badge: '1105 / 1110',
    group: 'CONTABLE',
    icon: Landmark,
  },
  {
    id: 'BALANCE_GENERAL',
    label: 'Balance General',
    desc: 'Activos, pasivos por pagar e impuestos, y patrimonio del período.',
    badge: '1 - 2 - 3',
    group: 'CONTABLE',
    icon: Scale,
  },
  {
    id: 'AUXILIAR_PUC',
    label: 'Balance de Prueba y Auxiliar PUC',
    desc: 'Movimientos Débito/Crédito por cuenta de 4 dígitos y asientos.',
    badge: 'PARTIDA DOBLE',
    group: 'CONTABLE',
    icon: Layers,
  },
  {
    id: 'ANEXO_TRIBUTARIO',
    label: 'Anexo Tributario DIAN',
    desc: 'Impoconsumo 8%, IVA, Retefuente (F.350), ReteICA y Doc. Soporte.',
    badge: 'DIAN / 2365',
    group: 'CONTABLE',
    icon: FileText,
  },
  {
    id: 'CARTERA_CXP_CXC',
    label: 'Cartera CxP y Préstamos CxC',
    desc: 'Facturas pendientes por pagar y préstamos empleados/socios.',
    badge: '2205 / 1365',
    group: 'CONTABLE',
    icon: CreditCard,
  },
  {
    id: 'VENTAS_DETALLADAS',
    label: 'Ventas Detalladas POS',
    desc: 'Factura por factura, ítems, medios de pago y turnos.',
    badge: 'POS',
    group: 'OPERATIVO',
    icon: Receipt,
  },
  {
    id: 'CORTES_CAJA',
    label: 'Cortes de Caja (X / Z)',
    desc: 'Base inicial, salidas, efectivo contado y descuadres.',
    badge: 'ARQUEO',
    group: 'OPERATIVO',
    icon: Calculator,
  },
  {
    id: 'BITACORA_AUDITORIA',
    label: 'Bitácora Auditable',
    desc: 'Aperturas de cajón, anulaciones, descuentos y alertas.',
    badge: 'CONTROL',
    group: 'OPERATIVO',
    icon: Activity,
  },
  {
    id: 'PRODUCTOS_CONSUMOS',
    label: 'Productos y Consumos',
    desc: 'Ranking de platos vendidos, consumos internos y devoluciones.',
    badge: 'MENÚ',
    group: 'OPERATIVO',
    icon: Package,
  },
  {
    id: 'COSTEO_MERMAS',
    label: 'Costeo y Mermas',
    desc: 'Hoja de costos diaria, mermas de cocina e inventario.',
    badge: 'COCINA',
    group: 'OPERATIVO',
    icon: Flame,
  },
  {
    id: 'INFORME_COSTOS',
    label: 'Costos Directos e Insumos',
    desc: 'Desglose por categoría (Carnes, Verduras, Hielos, MOD) y soportes DS / RC.',
    badge: 'COSTEO',
    group: 'OPERATIVO',
    icon: Package,
  },
  {
    id: 'PERSONAL_PROPINAS',
    label: 'Personal y Propinas',
    desc: 'Tickets, ventas y propinas distribuidas por colaborador.',
    badge: 'SERVICIO',
    group: 'OPERATIVO',
    icon: Users,
  },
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
  const [selectedReport, setSelectedReport] = useState<ReportPresetType | null>(null);
  const [nivel, setNivel] = useState<ReportDetailLevel>('ESTANDAR');
  const [desde, setDesde] = useState(`${hoy.slice(0, 7)}-01`);
  const [hasta, setHasta] = useState(hoy);
  const [caja, setCaja] = useState('TODAS');
  const [usuario, setUsuario] = useState('TODOS');
  const [turno, setTurno] = useState('TODOS');
  const [metodo, setMetodo] = useState('TODOS');
  const [canal, setCanal] = useState('TODOS');
  const [showExtraFilters, setShowExtraFilters] = useState(false);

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
        tipo: selectedReport || 'ESTADO_RESULTADOS',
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
  }, [isAdmin, desde, hasta, selectedReport, nivel, caja, usuario, turno, metodo, canal, authHeaders]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplNombre.trim() || !selectedReport) return;
    setSavingTpl(true);
    try {
      const res = await fetch('/api/informes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          nombre: tplNombre.trim(),
          tipo_base: selectedReport,
          nivel_detalle: nivel,
          configuracion: { caja, usuario, turno, metodo, canal },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo guardar');
      setShowSaveModal(false);
      setTplNombre('');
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
      await fetch(`/api/informes?id=${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() });
      await fetchReport();
    } catch {
      // ignore
    }
  };

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto mt-16 bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
        <h2 className="text-lg font-extrabold text-zinc-900">Acceso Exclusivo de Administración</h2>
        <p className="text-sm text-zinc-600">
          El Centro de Informes Contables y Gerenciales solo está disponible para Administradores.
        </p>
      </div>
    );
  }

  const plantillas = reportData?.plantillas || [];
  const periodos = reportData?.contabilidad?.periodos || [];
  const activeCard = HUB_CARDS.find((c) => c.id === selectedReport) || null;
  const isPosReport = activeCard?.group === 'OPERATIVO';
  const er = reportData?.contabilidad?.estadoResultados as any;
  const fc = reportData?.contabilidad?.flujoCaja;
  const bg = reportData?.contabilidad?.balanceGeneral;
  const at = reportData?.contabilidad?.anexoTributario;
  const [expandedCatKey, setExpandedCatKey] = useState<string | null>(null);
  const activePeriodoId = useMemo(() => {
    const found = periodos.find((p: any) => p.fecha_inicio === desde && p.fecha_fin === hasta);
    return found?.id || `per-${desde.slice(0, 7)}`;
  }, [periodos, desde, hasta]);

  const buildCategoriaHref = (cat: any) => {
    if (cat.grupoContable === 'CUENTA_POR_COBRAR' || (cat.totalFacturas === 0 && cat.totalCajaPos > 0)) {
      return '/libros-apoyo';
    }
    return `/compras?categoria=${encodeURIComponent(cat.nombre)}&periodo=${encodeURIComponent(activePeriodoId)}&tab=INSUMOS`;
  };

  // ==================== NIVEL 1: MINI HUB MINIMALISTA ====================
  if (!selectedReport) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-zinc-950 tracking-tight">
              Centro de Informes Contables y Gerenciales
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              Selecciona el informe financiero, tributario u operativo que deseas consultar o exportar.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/compras/categorias"
              className="px-3 py-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-800 inline-flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Categorías
            </Link>
            <select
              value={`${desde}|${hasta}`}
              onChange={(e) => {
                const [d, h] = e.target.value.split('|');
                if (d && h) {
                  setDesde(d);
                  setHasta(h);
                }
              }}
              className="px-3 py-2 border border-zinc-300 rounded-lg text-xs font-bold bg-white"
            >
              <option value={`${hoy.slice(0, 7)}-01|${hoy}`}>Mes Actual ({hoy.slice(0, 7)})</option>
              {periodos.map((p: any) => (
                <option key={p.id} value={`${p.fecha_inicio}|${p.fecha_fin}`}>
                  {p.nombre} ({p.estado})
                </option>
              ))}
              <option value={`${hoy}|${hoy}`}>Solo Hoy ({hoy})</option>
            </select>
          </div>
        </div>

        {plantillas.length > 0 && (
          <div className="bg-white border border-zinc-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Plantillas Guardadas:</span>
            {plantillas.map((tpl: any) => (
              <div key={tpl.id} className="inline-flex items-center gap-1 bg-zinc-100 border border-zinc-200 rounded-lg px-2.5 py-1 text-xs font-bold text-zinc-800">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedReport(tpl.tipo_base as ReportPresetType);
                    if (tpl.nivel_detalle) setNivel(tpl.nivel_detalle);
                  }}
                  className="cursor-pointer hover:underline"
                >
                  {tpl.nombre}
                </button>
                <button type="button" onClick={() => handleDeleteTemplate(tpl.id)} className="text-zinc-400 hover:text-rose-600 cursor-pointer">
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Bloque 1: Contabilidad y Tributaria */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500 px-1">
            Estados Financieros e Impuestos (Norma Colombiana — PUC 4 Dígitos)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {HUB_CARDS.filter((c) => c.group === 'CONTABLE').map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setSelectedReport(card.id)}
                  className="group bg-white border border-zinc-200 hover:border-zinc-950 rounded-xl p-4 text-left transition cursor-pointer flex items-start justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <Icon className="w-4 h-4 text-indigo-700" />
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-[10px] font-bold text-zinc-600">
                        {card.badge}
                      </span>
                    </div>
                    <div className="text-sm font-extrabold text-zinc-950">{card.label}</div>
                    <div className="text-xs text-zinc-500 leading-relaxed">{card.desc}</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-950 shrink-0 mt-1" />
                </button>
              );
            })}
          </div>
        </section>

        {/* Bloque 2: Operativos POS y Costos */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500 px-1">
            Operación POS, Costeo de Cocina y Auditoría
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {HUB_CARDS.filter((c) => c.group === 'OPERATIVO').map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setSelectedReport(card.id)}
                  className="group bg-white border border-zinc-200 hover:border-zinc-950 rounded-xl p-4 text-left transition cursor-pointer flex items-start justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <Icon className="w-4 h-4 text-emerald-700" />
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-[10px] font-bold text-zinc-600">
                        {card.badge}
                      </span>
                    </div>
                    <div className="text-sm font-extrabold text-zinc-950">{card.label}</div>
                    <div className="text-xs text-zinc-500 leading-relaxed">{card.desc}</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-950 shrink-0 mt-1" />
                </button>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // ==================== NIVEL 2: VISTA ENFOCADA DEL INFORME ====================
  return (
    <div className="space-y-4">
      {/* Cabecera limpia de 1 línea */}
      <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSelectedReport(null)}
            className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Hub de Informes
          </button>
          <div>
            <h1 className="text-base font-extrabold text-zinc-950">{activeCard?.label}</h1>
            <p className="text-[11px] text-zinc-500">{activeCard?.desc}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="px-3 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-indigo-600" />
            Guardar
          </button>
          <button
            type="button"
            disabled={!reportData || loading}
            onClick={() => reportData && exportReportToPdf(reportData)}
            className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" />
            PDF Carta
          </button>
          <button
            type="button"
            disabled={!reportData || loading}
            onClick={() => reportData && exportReportToExcel(reportData)}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Excel (.xlsx)
          </button>
          {isPosReport && (
            <button
              type="button"
              disabled={!reportData || loading}
              onClick={async () => {
                if (!reportData) return;
                const res = await exportReportToThermal(reportData, user?.name || user?.username || 'ADMIN');
                setStatusMsg(res.ok ? 'Enviado a térmica 80mm.' : `Térmica: ${res.error || 'No disponible'}`);
              }}
              className="px-3.5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              Térmica
            </button>
          )}
        </div>
      </div>

      {/* Barra de Período Minimalista */}
      <div className="bg-white border border-zinc-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold" />
          <span className="text-xs text-zinc-400">a</span>
          <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold" />
          <select value={nivel} onChange={(e) => setNivel(e.target.value as ReportDetailLevel)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-bold bg-zinc-50">
            <option value="RESUMIDO">Ejecutivo</option>
            <option value="ESTANDAR">PUC 4 Dígitos</option>
            <option value="FORENSE">Detallado</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          {[
            { label: 'Hoy', d: hoy, h: hoy },
            { label: '7 días', d: shiftDate(-6), h: hoy },
            { label: 'Este mes', d: `${hoy.slice(0, 7)}-01`, h: hoy },
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setDesde(p.d);
                setHasta(p.h);
              }}
              className="px-2.5 py-1 rounded border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-bold text-zinc-700 cursor-pointer"
            >
              {p.label}
            </button>
          ))}
          {isPosReport && (
            <button
              type="button"
              onClick={() => setShowExtraFilters((v) => !v)}
              className="px-2.5 py-1 rounded border border-zinc-300 bg-white text-[11px] font-bold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Filtros POS
            </button>
          )}
          <button
            type="button"
            onClick={fetchReport}
            disabled={loading}
            className="px-2.5 py-1 rounded bg-zinc-900 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {isPosReport && showExtraFilters && (
          <div className="w-full grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-zinc-100">
            <select value={caja} onChange={(e) => setCaja(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TODAS">Caja: Todas</option>
              {(reportData?.catalogos?.cajas || []).map((c: any) => (
                <option key={c.id} value={c.nombre}>{c.nombre}</option>
              ))}
            </select>
            <select value={usuario} onChange={(e) => setUsuario(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TODOS">Usuario: Todos</option>
              {(reportData?.catalogos?.usuarios || []).map((u: any) => (
                <option key={u.id} value={u.nombre_cajero}>{u.nombre_cajero}</option>
              ))}
            </select>
            <select value={turno} onChange={(e) => setTurno(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TODOS">Turno: Todos</option>
              {(reportData?.sesiones || []).map((s: any) => (
                <option key={s.id} value={s.id}>{s.fecha} T#{s.numero_turno}</option>
              ))}
            </select>
            <select value={metodo} onChange={(e) => setMetodo(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TODOS">Medio: Todos</option>
              <option value="EFECTIVO">Efectivo</option>
              <option value="DATAFONO">Datáfono</option>
              <option value="TRANSFERENCIA">Transferencia</option>
              <option value="CREDITO">Crédito</option>
            </select>
            <select value={canal} onChange={(e) => setCanal(e.target.value)} className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TODOS">Canal: Todos</option>
              <option value="SALON_MESA">Mesas</option>
              <option value="DOMICILIO">Domicilios</option>
              <option value="MOSTRADOR">Mostrador</option>
            </select>
          </div>
        )}
      </div>

      {errorMsg && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>}
      {statusMsg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">{statusMsg}</div>}

      {/* Hoja de Informe Limpia */}
      <div className="bg-white border border-zinc-300 rounded-xl overflow-hidden">
        {selectedReport === 'ESTADO_RESULTADOS' && er && (
          <table className="w-full text-[13px] text-left">
            <thead className="bg-zinc-900 text-white font-medium">
              <tr>
                <th className="px-4 py-2.5">PUC</th>
                <th className="px-4 py-2.5">Concepto (Estado de Resultados)</th>
                <th className="px-4 py-2.5 text-right">Valor ($ COP)</th>
                <th className="px-4 py-2.5 text-right">% s/ Ingresos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <tr>
                <td className="px-4 py-2 font-mono text-xs">4140</td>
                <td className="px-4 py-2">
                  <Link href="/ventas" target="_blank" className="hover:underline inline-flex items-center gap-1 text-zinc-900">
                    Ingresos Operacionales Brutos (Restaurante)
                    <ExternalLink className="w-3 h-3 text-zinc-400" />
                  </Link>
                </td>
                <td className="px-4 py-2 text-right font-medium tabular-nums">${formatMoney(er.ingresosBrutos)}</td>
                <td className="px-4 py-2 text-right">—</td>
              </tr>
              <tr>
                <td className="px-4 py-2 font-mono text-xs">4175</td>
                <td className="px-4 py-2 text-rose-700">(-) Devoluciones en Ventas</td>
                <td className="px-4 py-2 text-right text-rose-700 tabular-nums">-${formatMoney(er.devolucionesVentas)}</td>
                <td className="px-4 py-2 text-right">—</td>
              </tr>
              <tr className="bg-zinc-50 font-semibold">
                <td className="px-4 py-2.5"></td>
                <td className="px-4 py-2.5">Ingresos Operacionales Netos</td>
                <td className="px-4 py-2.5 text-right tabular-nums">${formatMoney(er.ingresosNetos)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">100.0%</td>
              </tr>

              {/* Bloque Costos de Venta */}
              <tr className="bg-emerald-50/60">
                <td className="px-4 py-2 font-mono text-xs text-emerald-800">6 / 7</td>
                <td className="px-4 py-2 font-semibold text-emerald-900">Costos Directos de Venta y Producción</td>
                <td className="px-4 py-2 text-right font-semibold text-rose-700 tabular-nums">-${formatMoney(er.totalCostos)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {er.ingresosNetos > 0 ? ((er.totalCostos / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                </td>
              </tr>
              {(er.costosDirectosDetalle || []).map((cat: any) => (
                <tr key={cat.id} className="hover:bg-zinc-50">
                  <td className="px-4 py-2 font-mono text-xs text-zinc-500">{cat.cuentaPuc}</td>
                  <td className="px-4 py-2 pl-7">
                    <Link
                      href={buildCategoriaHref(cat)}
                      target="_blank"
                      className="text-sky-700 hover:underline inline-flex items-center gap-1.5"
                    >
                      <span>{cat.nombre}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Link>
                    <span className="ml-2 text-[11px] text-zinc-400">({cat.cantidadSoportes} doc.)</span>
                  </td>
                  <td className="px-4 py-2 text-right text-rose-700 tabular-nums">-${formatMoney(cat.total)}</td>
                  <td className="px-4 py-2 text-right text-zinc-500 tabular-nums">
                    {er.ingresosNetos > 0 ? ((cat.total / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                  </td>
                </tr>
              ))}

              <tr className="bg-blue-50/70 font-semibold">
                <td className="px-4 py-2.5"></td>
                <td className="px-4 py-2.5">Utilidad Bruta</td>
                <td className="px-4 py-2.5 text-right tabular-nums">${formatMoney(er.utilidadBruta)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{er.margenBrutoPct}%</td>
              </tr>

              {/* Bloque Gastos Operativos */}
              <tr className="bg-sky-50/60">
                <td className="px-4 py-2 font-mono text-xs text-sky-800">52xx</td>
                <td className="px-4 py-2 font-semibold text-sky-900">Gastos Operativos (Ventas y Restaurante)</td>
                <td className="px-4 py-2 text-right font-semibold text-rose-700 tabular-nums">-${formatMoney(er.totalGastosOperativos || 0)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {er.ingresosNetos > 0 ? (((er.totalGastosOperativos || 0) / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                </td>
              </tr>
              {(er.gastosOperativosDetalle || []).map((cat: any) => (
                <tr key={cat.id} className="hover:bg-zinc-50">
                  <td className="px-4 py-2 font-mono text-xs text-zinc-500">{cat.cuentaPuc}</td>
                  <td className="px-4 py-2 pl-7">
                    <Link
                      href={buildCategoriaHref(cat)}
                      target="_blank"
                      className="text-sky-700 hover:underline inline-flex items-center gap-1.5"
                    >
                      <span>{cat.nombre}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Link>
                    {cat.esGastoFijo && (
                      <span className="ml-2 px-1.5 py-0.5 border border-amber-200 bg-amber-50 text-amber-800 text-[10.5px]">Fijo</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right text-rose-700 tabular-nums">-${formatMoney(cat.total)}</td>
                  <td className="px-4 py-2 text-right text-zinc-500 tabular-nums">
                    {er.ingresosNetos > 0 ? ((cat.total / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                  </td>
                </tr>
              ))}

              {/* Bloque Gastos Administrativos */}
              <tr className="bg-amber-50/60">
                <td className="px-4 py-2 font-mono text-xs text-amber-800">51xx</td>
                <td className="px-4 py-2 font-semibold text-amber-900">Gastos Administrativos y Fijos</td>
                <td className="px-4 py-2 text-right font-semibold text-rose-700 tabular-nums">-${formatMoney(er.totalGastosAdministrativos || 0)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {er.ingresosNetos > 0 ? (((er.totalGastosAdministrativos || 0) / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                </td>
              </tr>
              {(er.gastosAdministrativosDetalle || []).map((cat: any) => (
                <tr key={cat.id} className="hover:bg-zinc-50">
                  <td className="px-4 py-2 font-mono text-xs text-zinc-500">{cat.cuentaPuc}</td>
                  <td className="px-4 py-2 pl-7">
                    <Link
                      href={buildCategoriaHref(cat)}
                      target="_blank"
                      className="text-sky-700 hover:underline inline-flex items-center gap-1.5"
                    >
                      <span>{cat.nombre}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Link>
                    {cat.esGastoFijo && (
                      <span className="ml-2 px-1.5 py-0.5 border border-amber-200 bg-amber-50 text-amber-800 text-[10.5px]">Fijo</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right text-rose-700 tabular-nums">-${formatMoney(cat.total)}</td>
                  <td className="px-4 py-2 text-right text-zinc-500 tabular-nums">
                    {er.ingresosNetos > 0 ? ((cat.total / er.ingresosNetos) * 100).toFixed(1) : '0.0'}%
                  </td>
                </tr>
              ))}

              <tr className={`font-semibold text-[14px] ${er.utilidadNeta >= 0 ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}`}>
                <td className="px-4 py-3 font-mono text-xs">3605</td>
                <td className="px-4 py-3">Resultado Neto del Ejercicio</td>
                <td className="px-4 py-3 text-right tabular-nums">${formatMoney(er.utilidadNeta)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{er.margenNetoPct}%</td>
              </tr>

              {/* Bloque Conciliatorio Cuentas por Cobrar (Créditos y Préstamos) */}
              {(er.cuentasPorCobrarDetalle || []).length > 0 && (
                <>
                  <tr className="bg-violet-50/70">
                    <td className="px-4 py-2 font-mono text-xs text-violet-800">13xx</td>
                    <td className="px-4 py-2 font-medium text-violet-900">
                      Informativo: Cuentas por Cobrar / Créditos Otorgados (No afectan utilidad)
                    </td>
                    <td className="px-4 py-2 text-right font-medium text-violet-800 tabular-nums">
                      ${formatMoney(er.totalCuentasPorCobrarPeriodo || 0)}
                    </td>
                    <td className="px-4 py-2 text-right text-violet-700">Activo</td>
                  </tr>
                  {(er.cuentasPorCobrarDetalle || []).map((cat: any) => (
                    <tr key={cat.id} className="hover:bg-zinc-50">
                      <td className="px-4 py-2 font-mono text-xs text-zinc-500">{cat.cuentaPuc}</td>
                      <td className="px-4 py-2 pl-7">
                        <Link
                          href={buildCategoriaHref(cat)}
                          target="_blank"
                          className="text-violet-700 hover:underline inline-flex items-center gap-1.5"
                        >
                          <span>{cat.nombre}</span>
                          <ExternalLink className="w-3 h-3 opacity-60" />
                        </Link>
                        <span className="ml-2 text-[11px] text-zinc-400">({cat.cantidadSoportes} mov.)</span>
                      </td>
                      <td className="px-4 py-2 text-right text-violet-800 tabular-nums">${formatMoney(cat.total)}</td>
                      <td className="px-4 py-2 text-right text-zinc-400">—</td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        )}

        {(selectedReport === 'INFORME_COSTOS' || selectedReport === 'INFORME_GASTOS') && er && (
          <div className="divide-y divide-zinc-200">
            {(selectedReport === 'INFORME_COSTOS'
              ? [{ titulo: 'Costos Directos de Venta y Producción (PUC 6140 / 7205)', items: er.costosDirectosDetalle || [] }]
              : [
                  { titulo: 'Gastos Operativos de Ventas y Restaurante (PUC 52xx)', items: er.gastosOperativosDetalle || [] },
                  { titulo: 'Gastos Administrativos y Fijos (PUC 51xx)', items: er.gastosAdministrativosDetalle || [] },
                ]
            ).map((grupo) => {
              const subtotalGrupo = grupo.items.reduce((a: number, c: any) => a + Number(c.total || 0), 0);
              return (
                <div key={grupo.titulo}>
                  <div className="px-4 py-3 bg-[#FAFAFA] border-b border-zinc-200 flex items-center justify-between">
                    <h3 className="text-[14px] font-semibold text-zinc-900">{grupo.titulo}</h3>
                    <span className="text-[14px] font-semibold text-zinc-900 tabular-nums">
                      Total: ${formatMoney(subtotalGrupo)}
                    </span>
                  </div>
                  <table className="w-full text-[13px] text-left">
                    <thead className="bg-white border-b border-zinc-200 text-zinc-500 text-[12px] font-medium">
                      <tr>
                        <th className="px-4 py-2.5">Categoría (clic para ver soportes)</th>
                        <th className="px-3 py-2.5">PUC</th>
                        <th className="px-3 py-2.5 text-right">Facturas (DS)</th>
                        <th className="px-3 py-2.5 text-right">Caja POS (RC)</th>
                        <th className="px-3 py-2.5 text-right">Total</th>
                        <th className="px-4 py-2.5 text-right">Insumos / Facturas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {grupo.items.map((cat: any) => {
                        const isExpanded = expandedCatKey === cat.id;
                        return (
                          <React.Fragment key={cat.id}>
                            <tr
                              onClick={() => setExpandedCatKey(isExpanded ? null : cat.id)}
                              className="hover:bg-zinc-50 cursor-pointer"
                            >
                              <td className="px-4 py-2.5 font-medium text-zinc-900 flex items-center gap-2">
                                {isExpanded ? <ChevronDown className="w-4 h-4 text-zinc-500" /> : <ChevronRight className="w-4 h-4 text-zinc-400" />}
                                <span>{cat.nombre}</span>
                                {cat.esGastoFijo && (
                                  <span className="px-1.5 py-0.5 border border-amber-200 bg-amber-50 text-amber-800 text-[11px]">Fijo</span>
                                )}
                                <span className="text-xs text-zinc-400">({cat.cantidadSoportes})</span>
                              </td>
                              <td className="px-3 py-2.5 font-mono text-xs text-zinc-600">{cat.cuentaPuc}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-zinc-700">${formatMoney(cat.totalFacturas)}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-zinc-700">${formatMoney(cat.totalCajaPos)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-zinc-900">${formatMoney(cat.total)}</td>
                              <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <Link
                                  href={buildCategoriaHref(cat)}
                                  target="_blank"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-zinc-300 text-xs text-sky-700 hover:bg-sky-50"
                                >
                                  Abrir módulo <ExternalLink className="w-3 h-3" />
                                </Link>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr>
                                <td colSpan={6} className="bg-[#FAFAFA] px-6 py-3 border-b border-zinc-200">
                                  {(cat.soportes || []).length === 0 ? (
                                    <div className="text-xs text-zinc-500 py-2">Sin documentos registrados en este período.</div>
                                  ) : (
                                    <table className="w-full text-xs bg-white border border-zinc-200">
                                      <thead className="bg-zinc-100 text-zinc-600 font-medium">
                                        <tr>
                                          <th className="px-3 py-2">Consecutivo</th>
                                          <th className="px-3 py-2">Tipo Soporte</th>
                                          <th className="px-3 py-2">Fecha</th>
                                          <th className="px-3 py-2">Proveedor / Beneficiario</th>
                                          <th className="px-3 py-2">N° Factura Prov.</th>
                                          <th className="px-3 py-2">Descripción</th>
                                          <th className="px-3 py-2">Egreso / CE</th>
                                          <th className="px-3 py-2 text-right">Valor Total</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-zinc-100">
                                        {cat.soportes.map((s: any) => (
                                          <tr key={`${s.origen}-${s.id}`} className="hover:bg-zinc-50">
                                            <td className="px-3 py-2 font-mono font-medium text-sky-700">
                                              {s.compraId ? (
                                                <Link href={`/compras/${s.compraId}`} target="_blank" className="hover:underline">
                                                  {s.consecutivoSistema}
                                                </Link>
                                              ) : (
                                                s.consecutivoSistema
                                              )}
                                            </td>
                                            <td className="px-3 py-2 text-zinc-600">{s.tipoSoporte}</td>
                                            <td className="px-3 py-2 whitespace-nowrap">{s.fecha}</td>
                                            <td className="px-3 py-2 font-medium text-zinc-800">{s.proveedor}</td>
                                            <td className="px-3 py-2">{s.numeroFactura}</td>
                                            <td className="px-3 py-2 text-zinc-600 max-w-xs truncate">{s.descripcion}</td>
                                            <td className="px-3 py-2 font-mono text-zinc-600">{s.comprobanteEgreso || 'Pendiente'}</td>
                                            <td className="px-3 py-2 text-right font-medium tabular-nums">${formatMoney(s.valorTotal)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        )}

        {selectedReport === 'FLUJO_CAJA' && fc && (
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900 text-white font-bold">
              <tr><th className="px-4 py-2.5">Concepto Flujo de Efectivo (PUC 1105 + 1110)</th><th className="px-4 py-2.5 text-right">Valor ($ COP)</th></tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <tr><td className="px-4 py-2.5">(+) Entradas en Efectivo (Caja 1105)</td><td className="px-4 py-2.5 text-right font-bold text-emerald-700">${formatMoney(fc.entradasEfectivo)}</td></tr>
              <tr><td className="px-4 py-2.5">(+) Entradas en Bancos / Datáfonos / Transf. (1110)</td><td className="px-4 py-2.5 text-right font-bold text-emerald-700">${formatMoney(fc.entradasBancos)}</td></tr>
              <tr><td className="px-4 py-2.5">(-) Pagos a Proveedores vía Comprobantes de Egreso (CE)</td><td className="px-4 py-2.5 text-right font-bold text-rose-700">-${formatMoney(fc.salidasEgresosCE)}</td></tr>
              <tr><td className="px-4 py-2.5">(-) Salidas Operativas de Caja Menor</td><td className="px-4 py-2.5 text-right font-bold text-rose-700">-${formatMoney(fc.salidasCajaMenorOperativa)}</td></tr>
              <tr><td className="px-4 py-2.5">(-) Desembolsos por Préstamos Empleados / Socios (1365 / 1325)</td><td className="px-4 py-2.5 text-right font-bold text-amber-700">-${formatMoney(fc.salidasPrestamos)}</td></tr>
              <tr><td className="px-4 py-2.5">(-) Devoluciones en Efectivo POS</td><td className="px-4 py-2.5 text-right font-bold text-rose-700">-${formatMoney(fc.devolucionesEfectivo)}</td></tr>
              <tr className="bg-zinc-100 font-extrabold text-sm"><td className="px-4 py-3">FLUJO NETO DE EFECTIVO DEL PERÍODO</td><td className="px-4 py-3 text-right">${formatMoney(fc.flujoNetoPeriodo)}</td></tr>
            </tbody>
          </table>
        )}

        {selectedReport === 'BALANCE_GENERAL' && bg && (
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-900 text-white font-bold">
                <tr><th className="px-4 py-2.5">PUC</th><th className="px-4 py-2.5">Activos</th><th className="px-4 py-2.5 text-right">Saldo</th></tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {bg.activos.map((a) => (
                  <tr key={a.codigo}><td className="px-4 py-2 font-mono">{a.codigo}</td><td className="px-4 py-2">{a.nombre}</td><td className="px-4 py-2 text-right font-bold">${formatMoney(a.valor)}</td></tr>
                ))}
                <tr className="bg-zinc-100 font-extrabold"><td className="px-4 py-2.5"></td><td className="px-4 py-2.5">TOTAL ACTIVOS</td><td className="px-4 py-2.5 text-right">${formatMoney(bg.totalActivos)}</td></tr>
              </tbody>
            </table>
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-800 text-white font-bold">
                <tr><th className="px-4 py-2.5">PUC</th><th className="px-4 py-2.5">Pasivos y Patrimonio</th><th className="px-4 py-2.5 text-right">Saldo</th></tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {bg.pasivos.map((p) => (
                  <tr key={p.codigo}><td className="px-4 py-2 font-mono">{p.codigo}</td><td className="px-4 py-2">{p.nombre}</td><td className="px-4 py-2 text-right font-bold">${formatMoney(p.valor)}</td></tr>
                ))}
                <tr className="bg-zinc-50 font-extrabold"><td className="px-4 py-2"></td><td className="px-4 py-2">TOTAL PASIVOS</td><td className="px-4 py-2 text-right">${formatMoney(bg.totalPasivos)}</td></tr>
                {bg.patrimonio.map((pt) => (
                  <tr key={pt.codigo}><td className="px-4 py-2 font-mono">{pt.codigo}</td><td className="px-4 py-2">{pt.nombre}</td><td className="px-4 py-2 text-right font-bold">${formatMoney(pt.valor)}</td></tr>
                ))}
                <tr className="bg-zinc-100 font-extrabold"><td className="px-4 py-2.5"></td><td className="px-4 py-2.5">TOTAL PASIVO + PATRIMONIO</td><td className="px-4 py-2.5 text-right">${formatMoney(bg.totalPasivos + bg.totalPatrimonio)}</td></tr>
              </tbody>
            </table>
          </div>
        )}

        {selectedReport === 'AUXILIAR_PUC' && reportData?.contabilidad?.balancePrueba && (
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900 text-white font-bold">
              <tr><th className="px-4 py-2.5">PUC</th><th className="px-4 py-2.5">Cuenta</th><th className="px-4 py-2.5">Clase</th><th className="px-4 py-2.5 text-right">Débitos</th><th className="px-4 py-2.5 text-right">Créditos</th><th className="px-4 py-2.5 text-right">Saldo</th></tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {reportData.contabilidad.balancePrueba.map((b) => (
                <tr key={b.codigo} className="hover:bg-zinc-50">
                  <td className="px-4 py-2 font-mono font-bold">{b.codigo}</td>
                  <td className="px-4 py-2 font-semibold">{b.nombre}</td>
                  <td className="px-4 py-2 text-zinc-500">{b.clase}</td>
                  <td className="px-4 py-2 text-right">${formatMoney(b.debito)}</td>
                  <td className="px-4 py-2 text-right">${formatMoney(b.credito)}</td>
                  <td className="px-4 py-2 text-right font-extrabold">${formatMoney(b.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {selectedReport === 'ANEXO_TRIBUTARIO' && at && (
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900 text-white font-bold">
              <tr><th className="px-4 py-2.5">Concepto Tributario DIAN</th><th className="px-4 py-2.5">PUC</th><th className="px-4 py-2.5 text-right">Valor ($ COP)</th></tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <tr><td className="px-4 py-2.5">Impoconsumo Generado en Ventas (8%)</td><td className="px-4 py-2.5 font-mono">2495</td><td className="px-4 py-2.5 text-right font-bold">${formatMoney(at.impoconsumoGenerado)}</td></tr>
              <tr><td className="px-4 py-2.5">IVA Generado en Ventas</td><td className="px-4 py-2.5 font-mono">2408</td><td className="px-4 py-2.5 text-right font-bold">${formatMoney(at.ivaGenerado)}</td></tr>
              <tr><td className="px-4 py-2.5">IVA Pagado en Compras (Mayor Valor del Costo)</td><td className="px-4 py-2.5 font-mono">—</td><td className="px-4 py-2.5 text-right font-bold">${formatMoney(at.ivaEnCompras)}</td></tr>
              <tr><td className="px-4 py-2.5">Retención en la Fuente por Pagar (Formulario 350)</td><td className="px-4 py-2.5 font-mono">2365</td><td className="px-4 py-2.5 text-right font-bold text-rose-700">${formatMoney(at.retefuentePorPagar)}</td></tr>
              <tr><td className="px-4 py-2.5">ReteICA Practicado por Pagar</td><td className="px-4 py-2.5 font-mono">2368</td><td className="px-4 py-2.5 text-right font-bold text-rose-700">${formatMoney(at.reteicaPorPagar)}</td></tr>
              <tr><td className="px-4 py-2.5">Documentos Soporte Emitidos (No Resp. IVA)</td><td className="px-4 py-2.5 font-mono">DS</td><td className="px-4 py-2.5 text-right font-bold">{at.documentosSoporte.length}</td></tr>
            </tbody>
          </table>
        )}

        {selectedReport === 'CARTERA_CXP_CXC' && reportData?.contabilidad && (
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900 text-white font-bold">
              <tr><th className="px-4 py-2.5">Fecha</th><th className="px-4 py-2.5">Factura</th><th className="px-4 py-2.5">Proveedor (CxP)</th><th className="px-4 py-2.5">Estado</th><th className="px-4 py-2.5 text-right">Saldo Pendiente</th></tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {reportData.contabilidad.carteraCxP.map((c: any) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">{c.fecha}</td>
                  <td className="px-4 py-2 font-bold">{c.numero_factura}</td>
                  <td className="px-4 py-2">{c.proveedor}</td>
                  <td className="px-4 py-2 font-bold">{c.estado_pago}</td>
                  <td className="px-4 py-2 text-right font-extrabold text-rose-700">${formatMoney(c.saldo_pendiente)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {isPosReport && (
          <div className="overflow-x-auto max-h-[540px]">
            {selectedReport === 'VENTAS_DETALLADAS' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Factura</th><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Caja</th><th className="px-3 py-2">Cajero / Mesero</th><th className="px-3 py-2">Medio</th><th className="px-3 py-2 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.ordenes || []).map((o: any) => (
                    <tr key={o.id}><td className="px-3 py-2 font-bold">{o.consecutivo}</td><td className="px-3 py-2">{o.fecha}</td><td className="px-3 py-2">{o.caja_nombre}</td><td className="px-3 py-2">{o.cajero_nombre} / {o.mesero_nombre || 'N/A'}</td><td className="px-3 py-2">{o.metodo_pago}</td><td className="px-3 py-2 text-right font-extrabold">${formatMoney(o.gran_total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {selectedReport === 'CORTES_CAJA' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Turno</th><th className="px-3 py-2">Caja</th><th className="px-3 py-2">Cajero</th><th className="px-3 py-2 text-right">Venta POS</th><th className="px-3 py-2 text-right">Diferencia</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.sesiones || []).map((s: any) => (
                    <tr key={s.id}><td className="px-3 py-2">{s.fecha}</td><td className="px-3 py-2 font-bold">#{s.numero_turno}</td><td className="px-3 py-2">{s.caja_nombre}</td><td className="px-3 py-2">{s.cajero_nombre}</td><td className="px-3 py-2 text-right">${formatMoney(s.venta_pos)}</td><td className="px-3 py-2 text-right font-extrabold">${formatMoney(s.diferencia_cuadre)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {selectedReport === 'BITACORA_AUDITORIA' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Riesgo</th><th className="px-3 py-2">Evento</th><th className="px-3 py-2">Usuario</th><th className="px-3 py-2">Descripción</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.auditoria || []).map((a: any) => (
                    <tr key={a.id}><td className="px-3 py-2">{a.fecha}</td><td className="px-3 py-2 font-bold">{a.nivel_riesgo}</td><td className="px-3 py-2">{a.tipo_alerta}</td><td className="px-3 py-2">{a.usuario_cajero}</td><td className="px-3 py-2">{a.descripcion}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {selectedReport === 'PRODUCTOS_CONSUMOS' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Producto</th><th className="px-3 py-2">Categoría</th><th className="px-3 py-2 text-right">Cantidad</th><th className="px-3 py-2 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.productosRanking || []).map((p) => (
                    <tr key={p.nombre}><td className="px-3 py-2 font-bold">{p.nombre}</td><td className="px-3 py-2">{p.categoria}</td><td className="px-3 py-2 text-right">{p.cantidad}</td><td className="px-3 py-2 text-right font-extrabold">${formatMoney(p.total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {selectedReport === 'COSTEO_MERMAS' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Insumo</th><th className="px-3 py-2 text-right">Valor</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.costeoCocina || []).map((c: any) => (
                    <tr key={c.id}><td className="px-3 py-2">{c.fecha}</td><td className="px-3 py-2 font-bold">{c.tipo}</td><td className="px-3 py-2">{c.nombre_insumo}</td><td className="px-3 py-2 text-right font-extrabold">${formatMoney(c.valor_total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {selectedReport === 'PERSONAL_PROPINAS' && (
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-100 text-zinc-700 font-bold border-b border-zinc-200">
                  <tr><th className="px-3 py-2">Colaborador</th><th className="px-3 py-2 text-right">Tickets</th><th className="px-3 py-2 text-right">Ventas</th><th className="px-3 py-2 text-right">Propinas</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {(reportData?.personalResumen || []).map((p) => (
                    <tr key={p.nombre}><td className="px-3 py-2 font-bold">{p.nombre}</td><td className="px-3 py-2 text-right">{p.facturas}</td><td className="px-3 py-2 text-right font-extrabold">${formatMoney(p.ventas)}</td><td className="px-3 py-2 text-right text-emerald-700 font-bold">${formatMoney(p.propinas)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {showSaveModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveTemplate} className="bg-white rounded-2xl border border-zinc-200 max-w-md w-full p-5 space-y-3 shadow-xl">
            <h3 className="text-base font-extrabold text-zinc-900">Guardar Plantilla de Informe</h3>
            <input type="text" required value={tplNombre} onChange={(e) => setTplNombre(e.target.value)} placeholder="Nombre de la plantilla..." className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSaveModal(false)} className="px-3.5 py-2 rounded-lg border border-zinc-300 text-xs font-bold cursor-pointer">Cancelar</button>
              <button type="submit" disabled={savingTpl} className="px-4 py-2 rounded-lg bg-zinc-950 text-white text-xs font-bold cursor-pointer">{savingTpl ? 'Guardando...' : 'Guardar'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

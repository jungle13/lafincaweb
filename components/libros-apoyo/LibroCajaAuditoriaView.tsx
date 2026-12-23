'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  Download,
  FileSpreadsheet,
  Loader2,
  Monitor,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatMoney } from '@/lib/formatters';
import {
  printCashCloseThermalTicket,
  printThermalTicket,
} from '@/lib/posHardwareBridge';
import {
  buildDailyZGeneralThermalTicket,
  type DailyZGeneralStatus,
  type ThermalEmpresaHeader,
} from '@/lib/posCashCloseCore';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';

interface TurnoDetalle {
  id: string;
  caja_nombre: string;
  cajero_nombre: string;
  numero_turno: number;
  estado: string;
  hora_apertura: string;
  hora_cierre: string | null;
  efectivo_inicial: number;
  efectivo_cierre: number | null;
  valor_datafonos: number;
  valor_otros_medios: number;
  observaciones: string | null;
  ventasEfectivo: number;
  ventasTransferencia: number;
  ventasDatafono: number;
  ventasCredito: number;
  totalFacturado: number;
  cantidadTickets: number;
  totalEntradas: number;
  totalAbonosEfectivo: number;
  totalSalidas: number;
  totalDevoluciones: number;
  efectivoEsperado: number;
  efectivoContado: number | null;
  descuadre: number | null;
}

interface CajaResumen {
  id: string | null;
  nombre: string;
  es_principal: boolean;
  cantidadTurnos: number;
  tieneTurnoAbierto: boolean;
  efectivoEsperadoActual: number;
  efectivoEsperadoDia: number;
  totalBase: number;
  totalEfectivo: number;
  totalTransferencia: number;
  totalDatafono: number;
  totalCredito: number;
  totalEntradas: number;
  totalSalidas: number;
  totalDevoluciones: number;
  totalFacturado: number;
  cobradoDeComandas: number;
  cobradoDirectoEnCaja: number;
  cantidadTickets: number;
  turnos: TurnoDetalle[];
}

interface ComanderaResumen {
  id: string | null;
  nombre: string;
  totalComandadoCobrado: number;
  totalAbiertoSalon: number;
  totalCancelado: number;
  cantidadTickets: number;
  cantidadCobrados: number;
  cantidadAbiertos: number;
  cantidadCancelados: number;
  totalEfectivo: number;
  totalTransferencia: number;
  totalDatafono: number;
}

interface TicketItem {
  id: string;
  codigo_producto: string;
  nombre_producto: string;
  categoria: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  notas_comanda: string | null;
  estado_comanda: string;
  comandado_at: string | null;
}

interface TicketAuditoria {
  id: string;
  consecutivo: string;
  fecha: string;
  caja_nombre: string;
  comandera_origen_nombre: string | null;
  cajero_nombre: string;
  mesero_nombre: string | null;
  canal_venta: string;
  mesa_numero: number | null;
  cliente_nombre: string | null;
  cliente_telefono: string | null;
  subtotal_bruto: number;
  descuento: number;
  motivo_descuento: string | null;
  propina: number;
  costo_domicilio: number;
  gran_total: number;
  metodo_pago: string;
  pago_efectivo: number;
  pago_datafono: number;
  pago_transferencia: number;
  pago_credito: number;
  efectivo_recibido: number;
  cambio_entregado: number;
  estado: string;
  observaciones: string | null;
  cancelado_motivo: string | null;
  created_at: string;
  pagado_at: string | null;
  closed_at: string | null;
  duracion_minutos: number | null;
  items: TicketItem[];
}

interface AuditoriaDiaResponse {
  success: boolean;
  fecha: string;
  dailyZGeneralStatus?: DailyZGeneralStatus;
  resumenMediosPago: {
    totalEfectivo: number;
    totalTransferencia: number;
    totalDatafono: number;
    totalCredito: number;
    totalConsumoInterno: number;
    totalPropinas: number;
    totalVendido: number;
    totalDevoluciones: number;
    totalSalidas: number;
    totalEntradas: number;
    totalAbonosEfectivo: number;
    cantidadFacturadas: number;
    cantidadAbiertas: number;
    cantidadAnuladas: number;
  };
  cajasResumen: CajaResumen[];
  comanderasResumen: ComanderaResumen[];
  conciliacionComanderasVsCajas: {
    sumaComanderasCobradas: number;
    sumaCajasPorComandas: number;
    sumaCajasDirecto: number;
    totalFacturadoCajas: number;
    cuadraExacto: boolean;
  };
  tickets: TicketAuditoria[];
  salidas: any[];
  entradas: any[];
  devoluciones: any[];
  auditoriaEventos: any[];
}

type DayTabKey = 'RESUMEN' | 'ARQUEOS' | 'MOVIMIENTOS' | 'TICKETS' | 'BITACORA';

interface LibroCajaAuditoriaViewProps {
  fecha: string;
  dateTitle?: string;
  statusBadges?: React.ReactNode;
  headerExtraActions?: React.ReactNode;
  egresosSheetSlot?: React.ReactNode;
  isAdmin?: boolean;
  refreshSignal?: number;
  onRefreshAll?: () => void;
}

export default function LibroCajaAuditoriaView({
  fecha,
  dateTitle,
  statusBadges,
  headerExtraActions,
  egresosSheetSlot,
  isAdmin = true,
  refreshSignal = 0,
  onRefreshAll,
}: LibroCajaAuditoriaViewProps) {
  const [activeDayTab, setActiveDayTab] = useState<DayTabKey>('RESUMEN');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AuditoriaDiaResponse | null>(null);

  // Filtros compartidos entre pestañas
  const [selectedCajaFilter, setSelectedCajaFilter] = useState<string | null>(null);
  const [selectedComanderaFilter, setSelectedComanderaFilter] = useState<string | null>(null);

  // Sub-tabs en Movimientos
  const [movSubTab, setMovSubTab] = useState<'HOJA' | 'SALIDAS' | 'ENTRADAS' | 'DEVOLUCIONES'>(
    egresosSheetSlot ? 'HOJA' : 'SALIDAS'
  );

  // Filtros dedicados en Pestaña 4 (Todos los Tickets - Split Pane)
  const [ticketEstadoFilter, setTicketEstadoFilter] = useState<'TODOS' | 'FACTURADA' | 'ABIERTA' | 'PRECUENTA' | 'ANULADA'>('TODOS');
  const [ticketMetodoFilter, setTicketMetodoFilter] = useState<string>('TODOS');
  const [ticketSearch, setTicketSearch] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const ticketListRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Nota de resolución de arqueo
  const [resolvingTurno, setResolvingTurno] = useState<TurnoDetalle | null>(null);
  const [resolucionNota, setResolucionNota] = useState('');
  const [savingResolucion, setSavingResolucion] = useState(false);

  const loadAuditoria = useCallback(async () => {
    if (!fecha) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/libros-apoyo/auditoria-dia?fecha=${encodeURIComponent(fecha)}&t=${Date.now()}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'No se pudo cargar la auditoría diaria.');
      }
      setData(json as AuditoriaDiaResponse);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error consultando auditoría');
    } finally {
      setLoading(false);
    }
  }, [fecha]);

  useEffect(() => {
    setSelectedCajaFilter(null);
    setSelectedComanderaFilter(null);
    setSelectedTicketId(null);
    void loadAuditoria();
  }, [fecha, loadAuditoria]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadAuditoria();
    }
  }, [refreshSignal, loadAuditoria]);

  const filteredCajas = useMemo(() => {
    if (!data) return [];
    if (!selectedCajaFilter) return data.cajasResumen;
    return data.cajasResumen.filter(
      (c) => c.nombre.trim().toLowerCase() === selectedCajaFilter.trim().toLowerCase()
    );
  }, [data, selectedCajaFilter]);

  const filteredSalidas = useMemo(() => {
    if (!data) return [];
    if (!selectedCajaFilter) return data.salidas;
    return data.salidas.filter(
      (s: any) => String(s.caja_nombre || '').trim().toLowerCase() === selectedCajaFilter.trim().toLowerCase()
    );
  }, [data, selectedCajaFilter]);

  const filteredEntradas = useMemo(() => {
    if (!data) return [];
    if (!selectedCajaFilter) return data.entradas;
    return data.entradas.filter(
      (e: any) => String(e.caja_nombre || '').trim().toLowerCase() === selectedCajaFilter.trim().toLowerCase()
    );
  }, [data, selectedCajaFilter]);

  const filteredDevoluciones = useMemo(() => {
    if (!data) return [];
    if (!selectedCajaFilter) return data.devoluciones;
    return data.devoluciones.filter(
      (d: any) => String(d.caja_nombre || '').trim().toLowerCase() === selectedCajaFilter.trim().toLowerCase()
    );
  }, [data, selectedCajaFilter]);

  const filteredBitacora = useMemo(() => {
    if (!data) return [];
    if (!selectedCajaFilter) return data.auditoriaEventos;
    return data.auditoriaEventos.filter(
      (a: any) => String(a.caja_nombre || '').trim().toLowerCase() === selectedCajaFilter.trim().toLowerCase()
    );
  }, [data, selectedCajaFilter]);

  const filteredTickets = useMemo(() => {
    if (!data) return [];
    const q = ticketSearch.trim().toLowerCase();
    return data.tickets.filter((t) => {
      if (selectedCajaFilter && t.caja_nombre.trim().toLowerCase() !== selectedCajaFilter.trim().toLowerCase()) {
        return false;
      }
      if (selectedComanderaFilter) {
        if (selectedComanderaFilter === '__DIRECTO__') {
          if (t.comandera_origen_nombre) return false;
        } else if (
          (t.comandera_origen_nombre || '').trim().toLowerCase() !== selectedComanderaFilter.trim().toLowerCase()
        ) {
          return false;
        }
      }
      if (ticketEstadoFilter !== 'TODOS' && t.estado !== ticketEstadoFilter) return false;
      if (ticketMetodoFilter !== 'TODOS' && t.metodo_pago !== ticketMetodoFilter) return false;
      if (!q) return true;
      return (
        (t.consecutivo || '').toLowerCase().includes(q) ||
        (t.mesero_nombre || '').toLowerCase().includes(q) ||
        (t.cajero_nombre || '').toLowerCase().includes(q) ||
        (t.cliente_nombre || '').toLowerCase().includes(q) ||
        String(t.mesa_numero || '').includes(q) ||
        t.items.some((it) => it.nombre_producto.toLowerCase().includes(q))
      );
    });
  }, [data, selectedCajaFilter, selectedComanderaFilter, ticketEstadoFilter, ticketMetodoFilter, ticketSearch]);

  // Mantener ticket seleccionado válido en Split-Pane
  const selectedTicket = useMemo(() => {
    if (filteredTickets.length === 0) return null;
    if (selectedTicketId) {
      const found = filteredTickets.find((t) => t.id === selectedTicketId);
      if (found) return found;
    }
    return filteredTickets[0];
  }, [filteredTickets, selectedTicketId]);

  const filteredTicketsTotal = useMemo(
    () =>
      filteredTickets
        .filter((t) => t.estado !== 'ANULADA')
        .reduce((acc, t) => acc + Number(t.gran_total || 0), 0),
    [filteredTickets]
  );

  // Navegación ↑ ↓ en Pestaña 4 (Todos los Tickets)
  useEffect(() => {
    if (activeDayTab !== 'TICKETS' || filteredTickets.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const curIdx = filteredTickets.findIndex((t) => t.id === selectedTicket?.id);
      const nextIdx =
        e.key === 'ArrowDown'
          ? Math.min(filteredTickets.length - 1, Math.max(0, curIdx) + 1)
          : Math.max(0, (curIdx < 0 ? 0 : curIdx) - 1);
      const nextTicket = filteredTickets[nextIdx];
      if (nextTicket) {
        setSelectedTicketId(nextTicket.id);
        ticketListRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeDayTab, filteredTickets, selectedTicket?.id]);

  const handleSaveResolucion = async () => {
    if (!resolvingTurno || !resolucionNota.trim()) return;
    setSavingResolucion(true);
    try {
      const res = await fetch('/api/libros-apoyo/auditoria-dia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GUARDAR_NOTA_AUDITORIA_SESION',
          sesion_id: resolvingTurno.id,
          nota: resolucionNota.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo guardar');
      setResolvingTurno(null);
      setResolucionNota('');
      await loadAuditoria();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Error guardando nota');
    } finally {
      setSavingResolucion(false);
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const r = data.resumenMediosPago;
    const c = data.conciliacionComanderasVsCajas;
    const scopeLabel = selectedCajaFilter || selectedComanderaFilter || 'Todas las Terminales';

    const sheet1 = XLSX.utils.json_to_sheet([
      { Concepto: 'Fecha Auditoría', Valor: fecha },
      { Concepto: 'Filtro Aplicado', Valor: scopeLabel },
      { Concepto: 'Total Vendido Facturado (Día Global)', Valor: r.totalVendido },
      { Concepto: 'Efectivo', Valor: r.totalEfectivo },
      { Concepto: 'Transferencias / Nequi', Valor: r.totalTransferencia },
      { Concepto: 'Datáfono', Valor: r.totalDatafono },
      { Concepto: 'Crédito / Cartera', Valor: r.totalCredito },
      { Concepto: 'Consumos Internos', Valor: r.totalConsumoInterno },
      { Concepto: 'Entradas Efectivo (F7)', Valor: r.totalEntradas },
      { Concepto: 'Salidas / Gastos Efectivo (F8)', Valor: r.totalSalidas },
      { Concepto: 'Devoluciones Efectivo', Valor: r.totalDevoluciones },
      { Concepto: 'Suma Comanderas Cobradas', Valor: c.sumaComanderasCobradas },
      { Concepto: 'Cobrado en Cajas desde Comandas', Valor: c.sumaCajasPorComandas },
      { Concepto: 'Cobrado Directo en Cajas', Valor: c.sumaCajasDirecto },
      { Concepto: 'Conciliación Exacta', Valor: c.cuadraExacto ? 'SI' : 'REVISAR' },
    ]);
    XLSX.utils.book_append_sheet(wb, sheet1, 'Resumen Día');

    const turnosRows = filteredCajas.flatMap((cj) =>
      cj.turnos.map((t) => ({
        Caja: cj.nombre,
        Turno: `Turno #${t.numero_turno}`,
        Cajero: t.cajero_nombre,
        Estado: t.estado,
        Apertura: new Date(t.hora_apertura).toLocaleTimeString('es-CO'),
        Cierre: t.hora_cierre ? new Date(t.hora_cierre).toLocaleTimeString('es-CO') : 'Abierto',
        Base_Inicial: t.efectivo_inicial,
        Ventas_Efectivo: t.ventasEfectivo,
        Entradas_F7: t.totalEntradas,
        Salidas_F8: t.totalSalidas,
        Devoluciones: t.totalDevoluciones,
        Efectivo_Esperado: t.efectivoEsperado,
        Efectivo_Contado: t.efectivoContado ?? '',
        Descuadre: t.descuadre ?? '',
        Total_Facturado_Turno: t.totalFacturado,
        Observaciones: t.observaciones || '',
      }))
    );
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(turnosRows), 'Cajas y Turnos');

    const tRows = filteredTickets.map((t) => ({
      Consecutivo: t.consecutivo,
      Estado: t.estado,
      Hora_Creacion: new Date(t.created_at).toLocaleTimeString('es-CO'),
      Hora_Cobro: t.pagado_at ? new Date(t.pagado_at).toLocaleTimeString('es-CO') : '',
      Duracion_Min: t.duracion_minutos ?? '',
      Canal: t.canal_venta,
      Mesa: t.mesa_numero ?? '',
      Comandera_Origen: t.comandera_origen_nombre || 'Directo en Caja',
      Caja_Cobro: t.caja_nombre,
      Mesero: t.mesero_nombre || '',
      Cajero: t.cajero_nombre,
      Metodo_Pago: t.metodo_pago,
      Efectivo: t.pago_efectivo,
      Transferencia: t.pago_transferencia,
      Datafono: t.pago_datafono,
      Credito: t.pago_credito,
      Recibido_Efectivo: t.efectivo_recibido,
      Cambio: t.cambio_entregado,
      Total: t.gran_total,
      Notas: t.observaciones || t.cancelado_motivo || '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tRows), 'Tickets');

    const auditRows = filteredBitacora.map((a: any) => ({
      Hora: new Date(a.created_at).toLocaleTimeString('es-CO'),
      Caja: a.caja_nombre,
      Tipo: a.tipo_alerta,
      Riesgo: a.nivel_riesgo,
      Cajero: a.usuario_cajero,
      Autorizado_Por: a.autorizado_por || '',
      Ticket: a.orden_consecutivo || '',
      Valor: a.valor_afectado || 0,
      Descripcion: a.descripcion,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows), 'Bitácora');

    XLSX.writeFile(wb, `auditoria-libro-caja-${fecha}.xlsx`);
  };

  const handleExportPdf = () => {
    if (!data) return;
    const emp = loadCachedEmpresaConfig();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const r = data.resumenMediosPago;
    const c = data.conciliacionComanderasVsCajas;
    const scopeLabel = selectedCajaFilter || selectedComanderaFilter || 'Todas las Cajas';

    doc.setFontSize(14);
    doc.text(`${emp.nombre_comercial || 'ELIANA'} — Auditoría Libro de Caja (${fecha})`, 14, 15);
    doc.setFontSize(9.5);
    doc.text(`Alcance: ${scopeLabel}   |   Total Vendido Día: ${formatMoney(r.totalVendido)}`, 14, 21);
    doc.text(
      `Efectivo: ${formatMoney(r.totalEfectivo)}  |  Transf: ${formatMoney(r.totalTransferencia)}  |  Datáfono: ${formatMoney(r.totalDatafono)}  |  Crédito: ${formatMoney(r.totalCredito)}`,
      14,
      26
    );
    doc.text(
      `Conciliación Comanderas (${formatMoney(c.sumaComanderasCobradas)}) vs Cajas Comanda (${formatMoney(c.sumaCajasPorComandas)}) + Directo (${formatMoney(c.sumaCajasDirecto)})`,
      14,
      31
    );

    autoTable(doc, {
      startY: 36,
      head: [['Caja / Turno', 'Cajero', 'Estado', 'Base', 'V. Efec.', 'Ent/Sal', 'Esperado', 'Contado', 'Descuadre']],
      body: filteredCajas.flatMap((cj) =>
        cj.turnos.map((t) => [
          `${cj.nombre} T#${t.numero_turno}`,
          t.cajero_nombre,
          t.estado,
          formatMoney(t.efectivo_inicial),
          formatMoney(t.ventasEfectivo),
          `+${formatMoney(t.totalEntradas)} / -${formatMoney(t.totalSalidas + t.totalDevoluciones)}`,
          formatMoney(t.efectivoEsperado),
          t.efectivoContado !== null ? formatMoney(t.efectivoContado) : 'Abierto',
          t.descuadre !== null ? formatMoney(t.descuadre) : '—',
        ])
      ),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [24, 24, 27] },
    });

    const afterTurnosY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 70;
    autoTable(doc, {
      startY: afterTurnosY + 6,
      head: [['Ticket', 'Estado', 'Origen', 'Caja', 'Mesero', 'Pago', 'Total']],
      body: filteredTickets.slice(0, 150).map((t) => [
        t.consecutivo,
        t.estado,
        t.comandera_origen_nombre || 'Directo Caja',
        t.caja_nombre,
        t.mesero_nombre || t.cajero_nombre,
        t.metodo_pago,
        formatMoney(t.gran_total),
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [30, 64, 175] },
    });

    doc.save(`auditoria-libro-caja-${fecha}.pdf`);
  };

  const handleExportSingleTicketPdf = (t: TicketAuditoria) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`Detalle de Ticket ${t.consecutivo} (${t.estado})`, 14, 16);
    doc.setFontSize(9.5);
    doc.text(`Fecha: ${t.fecha}   |   Mesa/Canal: ${t.mesa_numero ? `Mesa ${t.mesa_numero}` : t.canal_venta}`, 14, 22);
    doc.text(`Origen: ${t.comandera_origen_nombre || 'Directo en Caja'}   |   Caja Cobro: ${t.caja_nombre}   |   Mesero: ${t.mesero_nombre || '—'}   |   Cajero: ${t.cajero_nombre}`, 14, 27);
    doc.text(`Pago: ${t.metodo_pago} (Efec ${formatMoney(t.pago_efectivo)} · Transf ${formatMoney(t.pago_transferencia)} · Dat ${formatMoney(t.pago_datafono)} · Créd ${formatMoney(t.pago_credito)})`, 14, 32);

    autoTable(doc, {
      startY: 37,
      head: [['Producto', 'Cant.', 'Unitario', 'Subtotal', 'Estado', 'Notas']],
      body: t.items.map((it) => [
        it.nombre_producto,
        String(it.cantidad),
        formatMoney(it.precio_unitario),
        formatMoney(it.subtotal),
        it.estado_comanda,
        it.notas_comanda || '',
      ]),
      styles: { fontSize: 8.5 },
    });
    doc.save(`ticket-${t.consecutivo}.pdf`);
  };

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col overflow-hidden bg-slate-50">
      {/* Cabecera Fija del Día Abierto (sin DatePicker ni Hoy/Ayer) */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="px-2.5 py-1 rounded-md bg-slate-900 text-white font-mono font-bold text-xs shrink-0">
            {dateTitle || fecha}
          </span>
          {statusBadges}
          {selectedCajaFilter && (
            <button
              type="button"
              onClick={() => setSelectedCajaFilter(null)}
              className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-300 text-blue-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-blue-100"
            >
              <span>Caja: {selectedCajaFilter}</span>
              <X className="w-3 h-3" />
            </button>
          )}
          {selectedComanderaFilter && (
            <button
              type="button"
              onClick={() => setSelectedComanderaFilter(null)}
              className="px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-300 text-indigo-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-indigo-100"
            >
              <span>
                Origen: {selectedComanderaFilter === '__DIRECTO__' ? 'Directo en Caja' : selectedComanderaFilter}
              </span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {headerExtraActions}
          <button
            type="button"
            disabled={!data?.dailyZGeneralStatus}
            onClick={() => {
              const zStatus = data?.dailyZGeneralStatus;
              if (!zStatus) return;
              const emp = loadCachedEmpresaConfig();
              const empHeader: ThermalEmpresaHeader = {
                nombreComercial: emp?.nombre_comercial || emp?.razon_social || 'ELIANA POS',
                razonSocial: emp?.razon_social,
                nit: emp?.nit,
                regimen: emp?.lema_fiscal,
                horaEmision: new Date().toLocaleTimeString('es-CO', {
                  timeZone: 'America/Bogota',
                  hour12: false,
                }),
              };
              const rawText = buildDailyZGeneralThermalTicket(zStatus, empHeader, 42);
              void printCashCloseThermalTicket({
                title: `CIERRE Z GENERAL DEL DIA - ${zStatus.fecha}`,
                rawText,
                categoria: 'Cortes',
                anchoMm: 80,
                consecutivo: `Z-GENERAL-${zStatus.fecha}`,
              });
            }}
            className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir Cierre Z General</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadAuditoria();
              onRefreshAll?.();
            }}
            disabled={loading}
            className="px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={handleExportPdf}
            className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar PDF</span>
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={handleExportExcel}
            className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Exportar Excel</span>
          </button>
        </div>
      </div>

      {/* Sistema de 5 Pestañas Shadcn UI */}
      <Tabs
        value={activeDayTab}
        onValueChange={(v) => setActiveDayTab(v as DayTabKey)}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2 flex items-center justify-between gap-2 overflow-x-auto">
          <TabsList>
            <TabsTrigger value="RESUMEN">1. Resumen y Cajas</TabsTrigger>
            <TabsTrigger value="ARQUEOS">
              2. Turnos y Arqueos {data ? `(${filteredCajas.reduce((a, c) => a + c.turnos.length, 0)})` : ''}
            </TabsTrigger>
            <TabsTrigger value="MOVIMIENTOS">3. Movimientos y Egresos</TabsTrigger>
            <TabsTrigger value="TICKETS">
              4. Todos los Tickets {data ? `(${filteredTickets.length})` : ''}
            </TabsTrigger>
            <TabsTrigger value="BITACORA">
              5. Bitácora {data ? `(${filteredBitacora.length})` : ''}
            </TabsTrigger>
          </TabsList>

          {activeDayTab !== 'TICKETS' && data && (
            <button
              type="button"
              onClick={() => {
                setSelectedCajaFilter(null);
                setSelectedComanderaFilter(null);
                setActiveDayTab('TICKETS');
              }}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Explorar Todos los Tickets ({data.tickets.length})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {loading && !data ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-xs font-medium">Cargando auditoría de {fecha}...</span>
          </div>
        ) : error ? (
          <div className="p-5">
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-semibold">
              {error}
            </div>
          </div>
        ) : data ? (
          <>
            {/* PESTAÑA 1: RESUMEN Y CAJAS */}
            <TabsContent value="RESUMEN" className="overflow-y-auto p-3 sm:p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-600" /> Total Vendido
                  </div>
                  <div className="text-lg font-extrabold font-mono text-slate-900 mt-1 tabular-nums">
                    {formatMoney(data.resumenMediosPago.totalVendido)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {data.resumenMediosPago.cantidadFacturadas} cobrados · {data.resumenMediosPago.cantidadAbiertas} abiertos
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <Wallet className="w-3.5 h-3.5 text-emerald-600" /> Efectivo Ventas
                  </div>
                  <div className="text-lg font-extrabold font-mono text-emerald-700 mt-1 tabular-nums">
                    {formatMoney(data.resumenMediosPago.totalEfectivo)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <Smartphone className="w-3.5 h-3.5 text-blue-600" /> Transferencias
                  </div>
                  <div className="text-lg font-extrabold font-mono text-blue-700 mt-1 tabular-nums">
                    {formatMoney(data.resumenMediosPago.totalTransferencia)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <CreditCard className="w-3.5 h-3.5 text-violet-600" /> Datáfono
                  </div>
                  <div className="text-lg font-extrabold font-mono text-violet-700 mt-1 tabular-nums">
                    {formatMoney(data.resumenMediosPago.totalDatafono)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <ArrowDownLeft className="w-3.5 h-3.5 text-sky-600" /> Entradas / Abonos
                  </div>
                  <div className="text-lg font-extrabold font-mono text-sky-700 mt-1 tabular-nums">
                    {formatMoney(data.resumenMediosPago.totalEntradas + data.resumenMediosPago.totalAbonosEfectivo)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <ArrowUpRight className="w-3.5 h-3.5 text-rose-600" /> Salidas + Dev.
                  </div>
                  <div className="text-lg font-extrabold font-mono text-rose-600 mt-1 tabular-nums">
                    -{formatMoney(data.resumenMediosPago.totalSalidas + data.resumenMediosPago.totalDevoluciones)}
                  </div>
                </div>
              </div>

              {/* Control Pre-Cierre */}
              <div className="bg-slate-900 text-white rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Control Pre-Cierre · Efectivo Exacto que Debe Haber en Cada Caja
                  </div>
                  <div className="text-xs text-slate-300 mt-0.5">
                    Base Inicial + Ventas Efectivo + Entradas/Abonos − Salidas (F8) − Devoluciones
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {data.cajasResumen.map((cj) => (
                    <div key={cj.nombre} className="px-3 py-1.5 bg-white/10 border border-white/15 rounded-lg">
                      <div className="text-[10px] font-mono text-slate-300">{cj.nombre}</div>
                      <div className="text-sm font-extrabold font-mono text-emerald-400 tabular-nums">
                        {formatMoney(cj.efectivoEsperadoActual)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Banner Conciliación Comanderas <-> Cajas */}
              <div
                className={`border rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 ${
                  data.conciliacionComanderasVsCajas.cuadraExacto
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-2">
                  {data.conciliacionComanderasVsCajas.cuadraExacto ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span className="text-xs font-bold">
                    Conciliación Comanderas ↔ Cajas: Comandado y Cobrado ({formatMoney(data.conciliacionComanderasVsCajas.sumaComanderasCobradas)}) = Recaudado en Cajas por Comanda ({formatMoney(data.conciliacionComanderasVsCajas.sumaCajasPorComandas)})
                  </span>
                </div>
                <div className="text-xs font-mono font-bold">
                  + Directo Caja: {formatMoney(data.conciliacionComanderasVsCajas.sumaCajasDirecto)} = Total: {formatMoney(data.conciliacionComanderasVsCajas.totalFacturadoCajas)}
                </div>
              </div>

              {/* Tarjetas de Cajas y Comanderas con Flujo Guiado */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase text-slate-600 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Monitor className="w-3.5 h-3.5" /> Cajas Recaudadoras ({data.cajasResumen.length})
                    </span>
                    <span className="text-[10px] font-normal text-slate-500">Clic en caja → Turnos y Arqueos</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {data.cajasResumen.map((cj) => {
                      const active = selectedCajaFilter?.toLowerCase() === cj.nombre.toLowerCase();
                      return (
                        <div
                          key={cj.nombre}
                          onClick={() => {
                            setSelectedComanderaFilter(null);
                            setSelectedCajaFilter(cj.nombre);
                            setActiveDayTab('ARQUEOS');
                          }}
                          className={`p-3.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between gap-2 ${
                            active
                              ? 'bg-blue-50 border-blue-600 ring-2 ring-blue-500/20'
                              : 'bg-white border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-xs text-slate-900">{cj.nombre}</span>
                              <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${cj.tieneTurnoAbierto ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                                {cj.cantidadTurnos} turno(s)
                              </span>
                            </div>
                            <div className="text-lg font-extrabold font-mono text-slate-900 mt-1 tabular-nums">
                              {formatMoney(cj.totalFacturado)}
                            </div>
                            <div className="mt-1.5 text-[11px] text-slate-600 space-y-0.5 font-mono">
                              <div className="flex justify-between">
                                <span>De Comandas:</span>
                                <span className="font-bold">{formatMoney(cj.cobradoDeComandas)}</span>
                              </div>
                              <div className="flex justify-between">
                                <span>Directo Caja:</span>
                                <span className="font-bold">{formatMoney(cj.cobradoDirectoEnCaja)}</span>
                              </div>
                              <div className="flex justify-between text-emerald-700">
                                <span>Efec. Esperado:</span>
                                <span className="font-bold">{formatMoney(cj.efectivoEsperadoDia)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-700">Ver Arqueo →</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedComanderaFilter(null);
                                setSelectedCajaFilter(cj.nombre);
                                setActiveDayTab('TICKETS');
                              }}
                              className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Tickets ({cj.cantidadTickets})
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase text-slate-600 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5" /> Comanderas ({data.comanderasResumen.length})
                    </span>
                    <span className="text-[10px] font-normal text-slate-500">Clic → Ver Tickets de esa Comandera</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {data.comanderasResumen.map((cm) => {
                      const active = selectedComanderaFilter?.toLowerCase() === cm.nombre.toLowerCase();
                      return (
                        <button
                          key={cm.nombre}
                          type="button"
                          onClick={() => {
                            setSelectedCajaFilter(null);
                            setSelectedComanderaFilter(cm.nombre);
                            setActiveDayTab('TICKETS');
                          }}
                          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                            active
                              ? 'bg-indigo-50 border-indigo-600 ring-2 ring-indigo-500/20'
                              : 'bg-white border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs text-slate-900">{cm.nombre}</span>
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-slate-100 text-slate-700">
                              {cm.cantidadCobrados} cobrados
                            </span>
                          </div>
                          <div className="text-lg font-extrabold font-mono text-blue-700 mt-1 tabular-nums">
                            {formatMoney(cm.totalComandadoCobrado)}
                          </div>
                          <div className="mt-1.5 text-[11px] text-slate-600 space-y-0.5 font-mono">
                            <div className="flex justify-between">
                              <span>Abierto Salón:</span>
                              <span className="font-bold text-amber-700">{formatMoney(cm.totalAbiertoSalon)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Cancelados ({cm.cantidadCancelados}):</span>
                              <span className="font-bold text-rose-600">{formatMoney(cm.totalCancelado)}</span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* PESTAÑA 2: TURNOS Y ARQUEOS */}
            <TabsContent value="ARQUEOS" className="overflow-y-auto p-3 sm:p-5 space-y-4">
              {/* Selector Rápido de Caja dentro de Turnos y Arqueos */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedCajaFilter(null)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    !selectedCajaFilter ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Todas las Cajas ({data.cajasResumen.length})
                </button>
                {data.cajasResumen.map((cj) => {
                  const active = selectedCajaFilter?.toLowerCase() === cj.nombre.toLowerCase();
                  return (
                    <button
                      key={cj.nombre}
                      type="button"
                      onClick={() => setSelectedCajaFilter(cj.nombre)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {cj.nombre} ({cj.turnos.length})
                    </button>
                  );
                })}
              </div>

              {filteredCajas.every((cj) => cj.turnos.length === 0) ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                  No hay turnos registrados para el {fecha}{selectedCajaFilter ? ` en ${selectedCajaFilter}` : ''}.
                </div>
              ) : (
                filteredCajas.map((cj) =>
                  cj.turnos.length > 0 ? (
                    <div key={cj.nombre} className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                      <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-sm text-slate-900">{cj.nombre}</span>
                          <span className="ml-2 text-xs font-mono text-slate-600">
                            Facturado: {formatMoney(cj.totalFacturado)} · Esperado Efectivo: {formatMoney(cj.efectivoEsperadoDia)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedComanderaFilter(null);
                            setSelectedCajaFilter(cj.nombre);
                            setActiveDayTab('TICKETS');
                          }}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span>Ver Tickets de esta Caja ({cj.cantidadTickets})</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="divide-y divide-slate-200">
                        {cj.turnos.map((t) => {
                          const descuadre = t.descuadre;
                          return (
                            <div key={t.id} className="p-4 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="px-2 py-0.5 bg-slate-900 text-white font-mono text-[10px] font-bold rounded">
                                    TURNO #{t.numero_turno}
                                  </span>
                                  <span className="font-bold text-xs text-slate-900">{t.cajero_nombre}</span>
                                  <span className="text-[11px] font-mono text-slate-500">
                                    {new Date(t.hora_apertura).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                                    {t.hora_cierre
                                      ? ` → ${new Date(t.hora_cierre).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`
                                      : ' (ABIERTO)'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  {descuadre === null ? (
                                    <span className="px-2 py-0.5 bg-blue-50 border border-blue-200 text-blue-700 font-mono text-[10px] font-bold rounded">
                                      EN CURSO · ESPERADO {formatMoney(t.efectivoEsperado)}
                                    </span>
                                  ) : descuadre === 0 ? (
                                    <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[10px] font-bold rounded">
                                      CUADRE EXACTO ($0)
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 text-rose-700 font-mono text-[10px] font-bold rounded">
                                      DESCUADRE: {descuadre > 0 ? `+${formatMoney(descuadre)} (Sobrante)` : `${formatMoney(descuadre)} (Faltante)`}
                                    </span>
                                  )}
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setResolvingTurno(t);
                                        setResolucionNota('');
                                      }}
                                      className="px-2.5 py-1 border border-slate-300 rounded-lg text-[11px] font-semibold hover:bg-slate-50 cursor-pointer"
                                    >
                                      + Nota Auditoría
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-[11px] font-mono bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                <div><span className="text-slate-500 block">Base</span><b>{formatMoney(t.efectivo_inicial)}</b></div>
                                <div><span className="text-slate-500 block">V. Efectivo</span><b className="text-emerald-700">{formatMoney(t.ventasEfectivo)}</b></div>
                                <div><span className="text-slate-500 block">Transf.</span><b className="text-blue-700">{formatMoney(t.ventasTransferencia)}</b></div>
                                <div><span className="text-slate-500 block">Datáfono</span><b className="text-violet-700">{formatMoney(t.ventasDatafono)}</b></div>
                                <div><span className="text-slate-500 block">Entradas F7</span><b className="text-sky-700">+{formatMoney(t.totalEntradas)}</b></div>
                                <div><span className="text-slate-500 block">Salidas/Dev</span><b className="text-rose-600">-{formatMoney(t.totalSalidas + t.totalDevoluciones)}</b></div>
                                <div><span className="text-slate-500 block">Esperado</span><b>{formatMoney(t.efectivoEsperado)}</b></div>
                                <div><span className="text-slate-500 block">Contado</span><b>{t.efectivoContado !== null ? formatMoney(t.efectivoContado) : 'Abierto'}</b></div>
                              </div>

                              {t.observaciones && (
                                <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 px-3 py-1.5 rounded-lg">
                                  <b>Anotaciones / Resolución:</b> {t.observaciones}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null
                )
              )}
            </TabsContent>

            {/* PESTAÑA 3: MOVIMIENTOS Y EGRESOS */}
            <TabsContent value="MOVIMIENTOS" className="overflow-y-auto p-3 sm:p-5 space-y-4">
              <div className="flex items-center gap-1.5 flex-wrap">
                {egresosSheetSlot && (
                  <button
                    type="button"
                    onClick={() => setMovSubTab('HOJA')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      movSubTab === 'HOJA' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    Hoja de Egresos / Ajustes
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMovSubTab('SALIDAS')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    movSubTab === 'SALIDAS' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  Salidas F8 / Recibos RC ({filteredSalidas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMovSubTab('ENTRADAS')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    movSubTab === 'ENTRADAS' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  Entradas F7 ({filteredEntradas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMovSubTab('DEVOLUCIONES')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    movSubTab === 'DEVOLUCIONES' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  Devoluciones POS ({filteredDevoluciones.length})
                </button>
              </div>

              {movSubTab === 'HOJA' && egresosSheetSlot}

              {movSubTab === 'SALIDAS' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-mono text-[10px] uppercase border-b border-slate-200">
                        <tr>
                          <th className="p-2.5 text-left">Recibo</th>
                          <th className="p-2.5 text-left">Caja</th>
                          <th className="p-2.5 text-left">Concepto</th>
                          <th className="p-2.5 text-left">Categoría</th>
                          <th className="p-2.5 text-left">Responsable</th>
                          <th className="p-2.5 text-right">Valor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSalidas.map((s: any) => (
                          <tr key={s.id}>
                            <td className="p-2.5 font-mono font-bold">{s.soporte_factura || '—'}</td>
                            <td className="p-2.5">{s.caja_nombre || '—'}</td>
                            <td className="p-2.5 font-medium">{s.concepto}</td>
                            <td className="p-2.5 text-slate-500">{s.categoria}</td>
                            <td className="p-2.5">{s.responsable_caja || '—'}</td>
                            <td className="p-2.5 text-right font-mono font-bold text-rose-600">{formatMoney(s.valor_pagado)}</td>
                          </tr>
                        ))}
                        {filteredSalidas.length === 0 && (
                          <tr><td colSpan={6} className="p-8 text-center text-slate-500">Sin salidas de efectivo registradas.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {movSubTab === 'ENTRADAS' && (
                <div className="space-y-2">
                  {filteredEntradas.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                      Sin entradas F7 registradas en esta fecha.
                    </div>
                  ) : (
                    filteredEntradas.map((e: any) => (
                      <div key={e.id} className="bg-white p-3 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold">{e.caja_nombre}</span> · <span>{e.descripcion}</span>
                        </div>
                        <span className="font-mono font-bold text-emerald-700">+{formatMoney(e.valor_afectado)}</span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {movSubTab === 'DEVOLUCIONES' && (
                <div className="space-y-2">
                  {filteredDevoluciones.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                      Sin devoluciones POS registradas en esta fecha.
                    </div>
                  ) : (
                    filteredDevoluciones.map((d: any) => (
                      <div key={d.id} className="bg-white p-3 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                        <div>
                          <span className="font-mono font-bold">{d.orden_consecutivo || '—'}</span> ·{' '}
                          <span>{d.nombre_producto} (x{d.cantidad_devuelta})</span> ·{' '}
                          <span className="text-slate-500">{d.motivo}</span>
                        </div>
                        <span className="font-mono font-bold text-rose-600">
                          -{formatMoney(d.valor_devuelto ?? d.monto_devuelto ?? 0)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </TabsContent>

            {/* PESTAÑA 4: TODOS LOS TICKETS — ESTACIÓN SPLIT-PANE DEDICADA SIN SCROLL INFINITO */}
            <TabsContent value="TICKETS" className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Barra Fija de Filtros de Tickets */}
              <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={ticketSearch}
                      onChange={(e) => setTicketSearch(e.target.value)}
                      placeholder="Buscar consecutivo, mesa, mesero o producto..."
                      className="h-8 pl-8 pr-3 border border-slate-300 rounded-lg text-xs outline-none bg-white w-56 sm:w-64"
                    />
                  </div>

                  <select
                    value={selectedCajaFilter || 'TODAS'}
                    onChange={(e) => setSelectedCajaFilter(e.target.value === 'TODAS' ? null : e.target.value)}
                    className="h-8 px-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                  >
                    <option value="TODAS">Todas las Cajas</option>
                    {data.cajasResumen.map((c) => (
                      <option key={c.nombre} value={c.nombre}>{c.nombre}</option>
                    ))}
                  </select>

                  <select
                    value={selectedComanderaFilter || 'TODAS'}
                    onChange={(e) => setSelectedComanderaFilter(e.target.value === 'TODAS' ? null : e.target.value)}
                    className="h-8 px-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                  >
                    <option value="TODAS">Todos los Orígenes</option>
                    <option value="__DIRECTO__">Directo en Caja</option>
                    {data.comanderasResumen.map((cm) => (
                      <option key={cm.nombre} value={cm.nombre}>{cm.nombre}</option>
                    ))}
                  </select>

                  <select
                    value={ticketEstadoFilter}
                    onChange={(e) => setTicketEstadoFilter(e.target.value as any)}
                    className="h-8 px-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                  >
                    <option value="TODOS">Todos los estados</option>
                    <option value="FACTURADA">Cobrados</option>
                    <option value="ABIERTA">Abiertos</option>
                    <option value="PRECUENTA">Precuenta</option>
                    <option value="ANULADA">Anulados</option>
                  </select>

                  <select
                    value={ticketMetodoFilter}
                    onChange={(e) => setTicketMetodoFilter(e.target.value)}
                    className="h-8 px-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                  >
                    <option value="TODOS">Todos los pagos</option>
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="TRANSFERENCIA">Transferencia</option>
                    <option value="DATAFONO">Datáfono</option>
                    <option value="MIXTO">Mixto</option>
                    <option value="CREDITO">Crédito</option>
                    <option value="CONSUMO_INTERNO">Consumo Interno</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 text-xs font-mono font-bold text-slate-700">
                  <span>{filteredTickets.length} tickets</span>
                  <span className="px-2 py-1 bg-slate-900 text-white rounded-md">{formatMoney(filteredTicketsTotal)}</span>
                </div>
              </div>

              {/* Split-Pane Master (Izquierda) + Detail 360° (Derecha) */}
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
                {/* Lista Izquierda */}
                <div className="w-full lg:w-[42%] h-64 lg:h-full border-b lg:border-b-0 lg:border-r border-slate-200 bg-white overflow-y-auto divide-y divide-slate-100 shrink-0">
                  {filteredTickets.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500">
                      No hay tickets para los filtros seleccionados.
                    </div>
                  ) : (
                    filteredTickets.map((t, idx) => {
                      const active = selectedTicket?.id === t.id;
                      return (
                        <button
                          key={t.id}
                          ref={(el) => {
                            ticketListRefs.current[idx] = el;
                          }}
                          type="button"
                          onClick={() => setSelectedTicketId(t.id)}
                          className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-blue-50 border-l-4 border-l-blue-600'
                              : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-extrabold text-xs text-slate-900">{t.consecutivo}</span>
                              <span
                                className={`px-1.5 py-0.5 font-mono text-[9.5px] font-bold rounded ${
                                  t.estado === 'FACTURADA'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : t.estado === 'ANULADA'
                                      ? 'bg-rose-100 text-rose-700'
                                      : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {t.estado}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-700">
                                {t.mesa_numero ? `Mesa ${t.mesa_numero}` : t.canal_venta}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {new Date(t.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                              {' · '}
                              <span className="text-blue-700 font-medium">{t.comandera_origen_nombre || 'Directo'}</span>
                              {' → '}
                              <span>{t.caja_nombre}</span>
                              {t.mesero_nombre ? ` · ${t.mesero_nombre}` : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-extrabold text-xs text-slate-900 tabular-nums">
                              {formatMoney(t.gran_total)}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {t.estado === 'FACTURADA' ? t.metodo_pago : `${t.items.length} ítems`}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Detalle 360° Permanente Derecho (No Editable) */}
                <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-4 sm:p-5">
                  {selectedTicket ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                        <div>
                          <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                            RADIOGRAFÍA COMPLETA DEL TICKET (SOLO LECTURA)
                          </div>
                          <h3 className="font-extrabold text-base text-slate-900 mt-0.5">
                            {selectedTicket.consecutivo} · {selectedTicket.mesa_numero ? `Mesa ${selectedTicket.mesa_numero}` : selectedTicket.canal_venta} · {selectedTicket.estado}
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const isAnulada = selectedTicket.estado === 'ANULADA';
                              void printThermalTicket({
                                titulo: isAnulada ? 'TICKET CANCELADO' : 'COPIA DE TICKET POS',
                                esAnulado: isAnulada,
                                motivoAnulacion: isAnulada ? (selectedTicket.cancelado_motivo || selectedTicket.observaciones || 'Ticket anulado') : null,
                                anuladoPor: isAnulada ? selectedTicket.cajero_nombre : null,
                                consecutivo: selectedTicket.consecutivo,
                                fecha: selectedTicket.created_at ? new Date(selectedTicket.created_at).toLocaleString('es-CO') : '',
                                caja: selectedTicket.caja_nombre,
                                cajero: selectedTicket.cajero_nombre,
                                mesero: selectedTicket.mesero_nombre || selectedTicket.cajero_nombre,
                                canal: (selectedTicket.canal_venta as 'SALON_MESA' | 'DOMICILIO' | 'MOSTRADOR_LLEVAR') || 'MOSTRADOR_LLEVAR',
                                mesaNumero: selectedTicket.mesa_numero,
                                clienteNombre: selectedTicket.cliente_nombre,
                                items: selectedTicket.items.map((it) => ({
                                  nombre: it.nombre_producto,
                                  cantidad: it.cantidad,
                                  precioUnitario: it.precio_unitario,
                                  subtotal: it.subtotal,
                                  notas: it.notas_comanda,
                                })),
                                subtotal: selectedTicket.gran_total,
                                descuento: selectedTicket.descuento,
                                total: isAnulada ? 0 : selectedTicket.gran_total,
                                metodoPago: isAnulada ? 'ANULADO ($0)' : selectedTicket.metodo_pago,
                                pagoEfectivo: isAnulada ? 0 : selectedTicket.pago_efectivo,
                                pagoDatafono: isAnulada ? 0 : selectedTicket.pago_datafono,
                                pagoTransferencia: isAnulada ? 0 : selectedTicket.pago_transferencia,
                                efectivoRecibido: isAnulada ? undefined : selectedTicket.efectivo_recibido,
                                cambio: isAnulada ? undefined : selectedTicket.cambio_entregado,
                              });
                            }}
                            className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Imprimir Ticket</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportSingleTicketPdf(selectedTicket)}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF Ticket</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                        <div><span className="text-slate-500 block text-[10px] uppercase">Hora Apertura</span><b>{new Date(selectedTicket.created_at).toLocaleTimeString('es-CO')}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Hora Cobro/Cierre</span><b>{selectedTicket.pagado_at || selectedTicket.closed_at ? new Date(selectedTicket.pagado_at || selectedTicket.closed_at!).toLocaleTimeString('es-CO') : 'Abierto'}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Duración</span><b>{selectedTicket.duracion_minutos !== null ? `${selectedTicket.duracion_minutos} min` : 'En curso'}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Comandera Origen</span><b>{selectedTicket.comandera_origen_nombre || 'Directo en Caja'}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Caja Cobro</span><b>{selectedTicket.caja_nombre}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Mesero</span><b>{selectedTicket.mesero_nombre || '—'}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Cajero</span><b>{selectedTicket.cajero_nombre}</b></div>
                        <div><span className="text-slate-500 block text-[10px] uppercase">Cliente</span><b>{selectedTicket.cliente_nombre || 'General'}</b></div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 font-mono text-xs">
                        <div><span className="text-slate-600 block text-[10px]">Pago ({selectedTicket.metodo_pago})</span><b className="text-sm">{formatMoney(selectedTicket.gran_total)}</b></div>
                        <div><span className="text-slate-600 block text-[10px]">Efectivo</span><b>{formatMoney(selectedTicket.pago_efectivo)}</b></div>
                        <div><span className="text-slate-600 block text-[10px]">Transferencia</span><b>{formatMoney(selectedTicket.pago_transferencia)}</b></div>
                        <div><span className="text-slate-600 block text-[10px]">Datáfono</span><b>{formatMoney(selectedTicket.pago_datafono)}</b></div>
                        <div><span className="text-slate-600 block text-[10px]">Recibido / Cambio</span><b>{formatMoney(selectedTicket.efectivo_recibido)} / {formatMoney(selectedTicket.cambio_entregado)}</b></div>
                      </div>

                      {(selectedTicket.observaciones || selectedTicket.cancelado_motivo || selectedTicket.motivo_descuento) && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 space-y-1 text-xs">
                          {selectedTicket.cancelado_motivo && <div><b>Motivo Anulación:</b> {selectedTicket.cancelado_motivo}</div>}
                          {selectedTicket.motivo_descuento && <div><b>Descuento ({formatMoney(selectedTicket.descuento)}):</b> {selectedTicket.motivo_descuento}</div>}
                          {selectedTicket.observaciones && <div><b>Notas:</b> {selectedTicket.observaciones}</div>}
                        </div>
                      )}

                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-slate-600 font-mono text-[10px] uppercase border-b border-slate-200">
                            <tr>
                              <th className="p-2.5 text-left">Producto / Notas</th>
                              <th className="p-2.5 text-center">Cant</th>
                              <th className="p-2.5 text-right">Unit</th>
                              <th className="p-2.5 text-center">Estado</th>
                              <th className="p-2.5 text-right">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selectedTicket.items.map((it) => (
                              <tr key={it.id} className={it.estado_comanda === 'ANULADO' ? 'opacity-50 line-through' : ''}>
                                <td className="p-2.5">
                                  <div className="font-semibold text-slate-900">{it.nombre_producto}</div>
                                  {it.notas_comanda && <div className="text-[11px] text-amber-700 font-medium">Nota: {it.notas_comanda}</div>}
                                </td>
                                <td className="p-2.5 text-center font-mono">{it.cantidad}</td>
                                <td className="p-2.5 text-right font-mono">{formatMoney(it.precio_unitario)}</td>
                                <td className="p-2.5 text-center font-mono text-[10px]">{it.estado_comanda}</td>
                                <td className="p-2.5 text-right font-mono font-bold">{formatMoney(it.subtotal)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-slate-500">
                      Selecciona un ticket de la lista izquierda para consultar su detalle completo.
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>

            {/* PESTAÑA 5: BITÁCORA DE AUDITORÍA */}
            <TabsContent value="BITACORA" className="overflow-y-auto p-3 sm:p-5 space-y-2">
              {filteredBitacora.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                  <Clock className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  Sin eventos de bitácora registrados para esta fecha.
                </div>
              ) : (
                filteredBitacora.map((a: any) => (
                  <div key={a.id} className="bg-white p-3 border border-slate-200 rounded-xl flex items-start justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                          a.nivel_riesgo === 'ALTO' ? 'bg-rose-100 text-rose-700' : a.nivel_riesgo === 'MEDIO' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-700'
                        }`}>
                          {a.tipo_alerta}
                        </span>
                        <span className="font-bold text-slate-900">{a.caja_nombre}</span>
                        <span className="text-slate-500 font-mono">{new Date(a.created_at).toLocaleTimeString('es-CO')}</span>
                        {a.autorizado_por && <span className="text-blue-700 font-semibold">Autorizó: {a.autorizado_por}</span>}
                      </div>
                      <div className="text-slate-700">{a.descripcion}</div>
                    </div>
                    {Number(a.valor_afectado || 0) > 0 && (
                      <span className="font-mono font-bold shrink-0">{formatMoney(a.valor_afectado)}</span>
                    )}
                  </div>
                ))
              )}
            </TabsContent>
          </>
        ) : null}
      </Tabs>

      {/* Modal Nota de Resolución de Arqueo */}
      {resolvingTurno && (
        <div
          onClick={() => !savingResolucion && setResolvingTurno(null)}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-4 space-y-3 shadow-xl"
          >
            <div className="font-bold text-sm">
              Registrar Nota de Auditoría — {resolvingTurno.caja_nombre} (Turno #{resolvingTurno.numero_turno})
            </div>
            <textarea
              rows={3}
              value={resolucionNota}
              onChange={(e) => setResolucionNota(e.target.value)}
              placeholder="Ej: Descuadre de $5.000 aclarado por recibo de domicilio pendiente..."
              className="w-full p-2.5 border border-slate-300 rounded-lg text-xs outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolvingTurno(null)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingResolucion || !resolucionNota.trim()}
                onClick={() => void handleSaveResolucion()}
                className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                {savingResolucion ? 'Guardando...' : 'Guardar Nota'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

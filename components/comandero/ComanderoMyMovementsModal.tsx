'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Calendar, Download, FileText, Layers, List, Loader2, RefreshCw, X } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import { posFetch } from '@/lib/posApiClient';
import type { PosOrden, PosOrdenItem } from '@/components/pos/types';

export type MovementsDataSource = 'CLOUD' | 'LOCAL_FALLBACK' | null;

export function resolveMovementsConnectionBadge(params: {
  dataSource: MovementsDataSource;
  isOnline?: boolean;
  lanConnected?: boolean;
}): 'LAN Offline' | 'Modo local' | null {
  if (params.dataSource !== 'LOCAL_FALLBACK' || params.isOnline !== false) {
    return null;
  }
  return params.lanConnected ? 'LAN Offline' : 'Modo local';
}

export type EstadoCobroMovimiento = 'COBRADO' | 'SIN_COBRAR' | 'CANCELADO';

export interface MovimientoOrden {
  id: string;
  consecutivo: string;
  fecha: string;
  canal_venta: string;
  mesa_numero: number | null;
  mesero_nombre: string | null;
  creado_por_usuario?: string | null;
  caja_nombre: string;
  metodo_pago: string;
  gran_total: number;
  estado: string;
  estado_movimiento: 'GENERADO' | 'COMANDADO' | 'COBRADO' | 'CANCELADO';
  estado_cobro: EstadoCobroMovimiento;
  hora_comanda: string;
  created_at: string;
  pagado_at?: string | null;
  items: PosOrdenItem[];
}

export function classifyOrderCobroStatus(estado: string | null | undefined): EstadoCobroMovimiento {
  const up = String(estado || '').trim().toUpperCase();
  if (up === 'FACTURADA') return 'COBRADO';
  if (up === 'ANULADA' || up === 'DEVUELTA') return 'CANCELADO';
  return 'SIN_COBRAR';
}

export function buildLocalWaiterMovements(
  ordenes: PosOrden[],
  waiterName: string,
  fecha: string
): {
  ordenes: MovimientoOrden[];
  totalCobrado: number;
  totalSinCobrar: number;
  cantidadTotal: number;
  cantidadCobrados: number;
  cantidadSinCobrar: number;
  cantidadComandados: number;
  cantidadCancelados: number;
} {
  const target = String(waiterName || '').trim().toLowerCase();
  const targetFecha = String(fecha || '').trim();

  const filtered = (ordenes || []).filter((o) => {
    if (!target) return false;
    const m = String(o.mesero_nombre || '').trim().toLowerCase();
    const c = String((o as PosOrden & { creado_por_usuario?: string | null }).creado_por_usuario || '')
      .trim()
      .toLowerCase();
    const isOwner = (Boolean(m) && m === target) || (Boolean(c) && c === target);
    if (!isOwner) return false;

    const estadoUpper = String(o.estado || '').trim().toUpperCase();
    const isOpen = estadoUpper === 'ABIERTA' || estadoUpper === 'PRECUENTA';
    if (isOpen) return true;
    const ordFecha = String(o.fecha || (o.created_at ? o.created_at.slice(0, 10) : '')).trim();
    return !targetFecha || ordFecha === targetFecha;
  });

  const enriched: MovimientoOrden[] = filtered
    .map((o) => {
      const itemsActivos = (Array.isArray(o.items) ? o.items : [])
        .filter((it) => it.estado_comanda !== 'ANULADO')
        .sort((a, b) =>
          String((a as PosOrdenItem & { created_at?: string }).created_at || '').localeCompare(
            String((b as PosOrdenItem & { created_at?: string }).created_at || '')
          )
        );
      const comandadosTimestamps = itemsActivos
        .map((it) => it.comandado_at)
        .filter((ts): ts is string => typeof ts === 'string' && ts.trim().length > 0)
        .sort((a, b) => a.localeCompare(b));
      const hasComandados = itemsActivos.some(
        (it) => it.estado_comanda === 'COMANDADO' || Boolean(it.comandado_at)
      );
      const estadoCobro = classifyOrderCobroStatus(o.estado);
      let estadoMovimiento: MovimientoOrden['estado_movimiento'] = 'GENERADO';
      if (estadoCobro === 'COBRADO') estadoMovimiento = 'COBRADO';
      else if (estadoCobro === 'CANCELADO') estadoMovimiento = 'CANCELADO';
      else if (hasComandados) estadoMovimiento = 'COMANDADO';

      return {
        id: o.id,
        consecutivo: o.consecutivo,
        fecha: o.fecha,
        canal_venta: o.canal_venta,
        mesa_numero: o.mesa_numero,
        mesero_nombre: o.mesero_nombre,
        creado_por_usuario: (o as PosOrden & { creado_por_usuario?: string | null }).creado_por_usuario ?? null,
        caja_nombre: o.caja_nombre,
        metodo_pago: o.metodo_pago,
        gran_total: Number(o.gran_total || 0),
        estado: o.estado,
        estado_movimiento: estadoMovimiento,
        estado_cobro: estadoCobro,
        hora_comanda: comandadosTimestamps[0] || o.created_at || '',
        created_at: o.created_at || '',
        pagado_at: o.pagado_at ?? null,
        items: itemsActivos,
      };
    })
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const totalCobrado = enriched
    .filter((o) => o.estado_cobro === 'COBRADO' && o.metodo_pago !== 'CONSUMO_INTERNO')
    .reduce((acc, o) => acc + Number(o.gran_total || 0), 0);

  const totalSinCobrar = enriched
    .filter((o) => o.estado_cobro === 'SIN_COBRAR')
    .reduce((acc, o) => acc + Number(o.gran_total || 0), 0);

  return {
    ordenes: enriched,
    totalCobrado,
    totalSinCobrar,
    cantidadTotal: enriched.length,
    cantidadCobrados: enriched.filter((o) => o.estado_cobro === 'COBRADO').length,
    cantidadSinCobrar: enriched.filter((o) => o.estado_cobro === 'SIN_COBRAR').length,
    cantidadComandados: enriched.filter((o) => o.estado_movimiento === 'COMANDADO').length,
    cantidadCancelados: enriched.filter((o) => o.estado_cobro === 'CANCELADO').length,
  };
}

interface ComanderoMyMovementsModalProps {
  isOpen: boolean;
  waiterName: string;
  isDark?: boolean;
  cloudUrl?: string;
  deviceToken?: string;
  deviceId?: string;
  localOrdenesFallback?: PosOrden[];
  preferLocalOnly?: boolean;
  isOnline?: boolean;
  lanConnected?: boolean;
  presentation?: 'modal' | 'fullscreen';
  onClose: () => void;
}

export default function ComanderoMyMovementsModal({
  isOpen,
  waiterName,
  isDark = false,
  cloudUrl = '',
  deviceToken = '',
  deviceId = '',
  localOrdenesFallback,
  preferLocalOnly = false,
  isOnline,
  lanConnected = false,
  presentation = 'modal',
  onClose,
}: ComanderoMyMovementsModalProps) {
  const [fecha, setFecha] = useState(() => getColombiaDateStr());
  const [viewMode, setViewMode] = useState<'RESUMEN' | 'DETALLE'>('RESUMEN');
  const [cobroFiltro, setCobroFiltro] = useState<'TODAS' | 'SIN_COBRAR' | 'COBRADAS'>('TODAS');
  const [loading, setLoading] = useState(false);
  const [dataSource, setDataSource] = useState<MovementsDataSource>(null);
  const [error, setError] = useState<string | null>(null);
  const [ordenes, setOrdenes] = useState<MovimientoOrden[]>([]);
  const [totalCobrado, setTotalCobrado] = useState(0);
  const [totalSinCobrar, setTotalSinCobrar] = useState(0);
  const [counts, setCounts] = useState({ total: 0, cobrados: 0, sinCobrar: 0, comandados: 0, cancelados: 0 });

  const fetchMovements = useCallback(async () => {
    if (!isOpen || !waiterName) return;
    setError(null);
    setDataSource(null);

    const applyLocalSnapshot = () => {
      const snap = buildLocalWaiterMovements(localOrdenesFallback || [], waiterName, fecha);
      setOrdenes(snap.ordenes);
      setTotalCobrado(snap.totalCobrado);
      setTotalSinCobrar(snap.totalSinCobrar);
      setCounts({
        total: snap.cantidadTotal,
        cobrados: snap.cantidadCobrados,
        sinCobrar: snap.cantidadSinCobrar,
        comandados: snap.cantidadComandados,
        cancelados: snap.cantidadCancelados,
      });
      setDataSource('LOCAL_FALLBACK');
      setError(null);
    };

    const isOfflineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;
    if ((preferLocalOnly || isOfflineBrowser) && Array.isArray(localOrdenesFallback)) {
      applyLocalSnapshot();
      setLoading(false);
      return;
    }

    setLoading(true);
    const trimmedCloudUrl = cloudUrl ? cloudUrl.trim().replace(/\/+$/, '') : '';
    const controller = trimmedCloudUrl && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 6000) : null;
    try {
      const queryPath = `/api/pos/mis-movimientos?fecha=${encodeURIComponent(fecha)}&usuario=${encodeURIComponent(waiterName)}`;
      const headers: Record<string, string> = {};
      if (deviceToken && deviceId) {
        headers['Authorization'] = `Bearer ${deviceToken}`;
        headers['X-Eliana-Device-Token'] = deviceToken;
        headers['X-Eliana-Device-Id'] = deviceId;
      }
      const res = trimmedCloudUrl
        ? await fetch(`${trimmedCloudUrl}${queryPath}`, {
            headers,
            cache: 'no-store',
            signal: controller?.signal,
          })
        : await posFetch(queryPath, {
            timeoutMs: 6000,
            headers,
            cache: 'no-store',
          });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudieron consultar tus movimientos.');
      }
      const normalized: MovimientoOrden[] = (Array.isArray(data.ordenes) ? data.ordenes : []).map((o: any) => ({
        ...o,
        estado_cobro: o.estado_cobro || classifyOrderCobroStatus(o.estado),
        hora_comanda: o.hora_comanda || o.created_at,
      }));
      setOrdenes(normalized);
      setDataSource('CLOUD');
      setTotalCobrado(Number(data.totalCobrado || 0));
      setTotalSinCobrar(
        data.totalSinCobrar !== undefined
          ? Number(data.totalSinCobrar || 0)
          : normalized
              .filter((o) => o.estado_cobro === 'SIN_COBRAR')
              .reduce((acc, o) => acc + Number(o.gran_total || 0), 0)
      );
      setCounts({
        total: Number(data.cantidadTotal || normalized.length),
        cobrados:
          data.cantidadCobrados !== undefined
            ? Number(data.cantidadCobrados || 0)
            : normalized.filter((o) => o.estado_cobro === 'COBRADO').length,
        sinCobrar:
          data.cantidadSinCobrar !== undefined
            ? Number(data.cantidadSinCobrar || 0)
            : normalized.filter((o) => o.estado_cobro === 'SIN_COBRAR').length,
        comandados: Number(data.cantidadComandados || 0),
        cancelados: Number(data.cantidadCancelados || 0),
      });
    } catch (err: unknown) {
      if (Array.isArray(localOrdenesFallback)) {
        applyLocalSnapshot();
      } else {
        setError(err instanceof Error ? err.message : 'Error consultando movimientos');
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setLoading(false);
    }
  }, [isOpen, waiterName, fecha, cloudUrl, deviceToken, deviceId, localOrdenesFallback, preferLocalOnly]);

  useEffect(() => {
    if (isOpen) void fetchMovements();
  }, [isOpen, fetchMovements]);

  const ordenesFiltradas = useMemo(() => {
    if (cobroFiltro === 'SIN_COBRAR') return ordenes.filter((o) => o.estado_cobro === 'SIN_COBRAR');
    if (cobroFiltro === 'COBRADAS') return ordenes.filter((o) => o.estado_cobro === 'COBRADO');
    return ordenes;
  }, [ordenes, cobroFiltro]);

  const handleExportPdf = () => {
    const emp = loadCachedEmpresaConfig();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`${emp.pos_nombre || 'ELIANA POS'} — Mis Movimientos (${waiterName})`, 14, 16);
    doc.setFontSize(9.5);
    doc.text(`Fecha: ${fecha}   |   Vista: ${viewMode === 'RESUMEN' ? 'Resumen por Documento' : 'Detalle por Producto'}`, 14, 22);
    doc.text(
      `Total Cobrado: ${formatMoney(totalCobrado)} (${counts.cobrados})   |   Sin Cobrar: ${formatMoney(totalSinCobrar)} (${counts.sinCobrar})   |   Cancelados: ${counts.cancelados}`,
      14,
      27
    );

    if (viewMode === 'RESUMEN') {
      autoTable(doc, {
        startY: 32,
        head: [['Documento', 'Hora', 'Canal / Mesa', 'Estado', 'Pago', 'Total']],
        body: ordenesFiltradas.map((o) => [
          o.consecutivo,
          new Date(o.hora_comanda || o.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
          o.mesa_numero ? `Mesa ${o.mesa_numero}` : o.canal_venta,
          o.estado_cobro === 'COBRADO' ? 'Cobrado' : o.estado_cobro === 'CANCELADO' ? 'Cancelado' : 'Sin cobrar',
          o.estado_cobro === 'COBRADO' ? o.metodo_pago : '—',
          formatMoney(o.gran_total),
        ]),
        styles: { fontSize: 8.5 },
        headStyles: { fillColor: [24, 24, 27] },
      });
    } else {
      const rows: Array<[string, string, string, string, string]> = [];
      for (const o of ordenesFiltradas) {
        rows.push([
          `${o.consecutivo} (${o.mesa_numero ? `Mesa ${o.mesa_numero}` : o.canal_venta})`,
          o.estado_cobro === 'COBRADO' ? 'Cobrado' : o.estado_cobro === 'CANCELADO' ? 'Cancelado' : 'Sin cobrar',
          new Date(o.hora_comanda || o.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
          o.estado_cobro === 'COBRADO' ? o.metodo_pago : '—',
          formatMoney(o.gran_total),
        ]);
        for (const it of o.items || []) {
          rows.push([
            `   • ${it.nombre_producto}${it.notas_comanda ? ` [${it.notas_comanda}]` : ''}`,
            `x${it.cantidad}`,
            '',
            formatMoney(it.precio_unitario),
            formatMoney(it.subtotal),
          ]);
        }
      }
      autoTable(doc, {
        startY: 32,
        head: [['Documento / Insumo', 'Cant / Estado', 'Hora', 'Pago / Unit.', 'Subtotal / Total']],
        body: rows,
        styles: { fontSize: 8 },
        headStyles: { fillColor: [24, 24, 27] },
      });
    }

    const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 40;
    doc.setFontSize(11);
    doc.text(`TOTAL COBRADO POR ${waiterName.toUpperCase()} (${fecha}): ${formatMoney(totalCobrado)}`, 14, finalY + 10);
    doc.save(`mis-movimientos-${waiterName.toLowerCase().replace(/\s+/g, '-')}-${fecha}.pdf`);
  };

  const connectionBadge = resolveMovementsConnectionBadge({
    dataSource,
    isOnline,
    lanConnected,
  });

  if (!isOpen) return null;

  const surfaceCls = isDark ? 'bg-[#141419] border-[#2E2E38] text-[#F4F4F6]' : 'bg-white border-zinc-300 text-zinc-900';
  const panelCls = isDark ? 'bg-[#1B1B22] border-[#2E2E38]' : 'bg-zinc-50 border-zinc-200';
  const mutedCls = isDark ? 'text-zinc-400' : 'text-zinc-500';

  const getCobroBadge = (st: EstadoCobroMovimiento) => {
    if (st === 'COBRADO') {
      return { label: 'Cobrado', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600' };
    }
    if (st === 'CANCELADO') {
      return { label: 'Cancelado', cls: 'bg-rose-500/15 border-rose-500/40 text-rose-500' };
    }
    return { label: 'Sin cobrar', cls: 'bg-amber-500/15 border-amber-500/40 text-amber-600' };
  };

  const isFullscreen = presentation === 'fullscreen';

  const contentCard = (
    <div
      onClick={isFullscreen ? undefined : (e) => e.stopPropagation()}
      className={
        isFullscreen
          ? `w-full h-dvh-safe flex flex-col overflow-hidden safe-area-pb ${surfaceCls}`
          : `w-full max-w-3xl border shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden ${surfaceCls}`
      }
    >
      {isFullscreen ? (
        <header className={`px-3 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${panelCls}`}>
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Volver a mesas"
              className={`w-9 h-9 border flex items-center justify-center shrink-0 cursor-pointer ${
                isDark ? 'border-[#2E2E38] hover:bg-[#23232D]' : 'border-zinc-300 hover:bg-zinc-100'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-sm sm:text-base truncate">Mis Ventas</h1>
                {connectionBadge && (
                  <span className="px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/15 text-amber-600 font-mono text-[9.5px] font-bold uppercase shrink-0">
                    {connectionBadge}
                  </span>
                )}
              </div>
              <div className={`font-mono text-[10px] font-semibold truncate ${mutedCls}`}>
                {waiterName}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchMovements()}
            disabled={loading}
            aria-label="Refrescar mis ventas"
            className={`w-9 h-9 border flex items-center justify-center shrink-0 cursor-pointer ${
              isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-300 bg-white hover:bg-zinc-50'
            }`}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </header>
      ) : (
        <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${panelCls}`}>
          <div className="min-w-0">
            <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] ${mutedCls} flex items-center gap-2`}>
              <span>MOVIMIENTOS PERSONALES DEL MESERO</span>
              {connectionBadge && (
                <span className="px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/15 text-amber-600">
                  {connectionBadge}
                </span>
              )}
            </div>
            <h3 className="font-extrabold text-sm sm:text-base truncate">
              Mis Ventas y Comandas · {waiterName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`w-8 h-8 border flex items-center justify-center cursor-pointer ${
              isDark ? 'border-[#2E2E38] hover:bg-[#23232D]' : 'border-zinc-300 hover:bg-zinc-100'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

        <div className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${isDark ? 'border-[#2E2E38]' : 'border-zinc-200'}`}>
          <div className="flex items-center gap-2">
            <div className="relative flex items-center">
              <Calendar className={`w-3.5 h-3.5 absolute left-2.5 pointer-events-none ${mutedCls}`} />
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className={`h-9 pl-8 pr-2.5 border text-xs font-mono font-bold outline-none ${
                  isDark ? 'bg-[#09090B] border-[#2E2E38] text-[#F4F4F6]' : 'bg-white border-zinc-300 text-zinc-900'
                }`}
              />
            </div>
            <button
              type="button"
              onClick={() => void fetchMovements()}
              disabled={loading}
              className={`h-9 px-2.5 border flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-300 bg-white hover:bg-zinc-50'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className={`flex border divide-x ${isDark ? 'border-[#2E2E38] divide-[#2E2E38]' : 'border-zinc-300 divide-zinc-300'}`}>
              {([
                { key: 'TODAS', label: `Todas (${counts.total})` },
                { key: 'SIN_COBRAR', label: `Sin cobrar (${counts.sinCobrar})` },
                { key: 'COBRADAS', label: `Cobradas (${counts.cobrados})` },
              ] as const).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setCobroFiltro(f.key)}
                  className={`h-9 px-2.5 font-mono text-[10px] font-bold uppercase whitespace-nowrap cursor-pointer ${
                    cobroFiltro === f.key
                      ? f.key === 'SIN_COBRAR'
                        ? 'bg-amber-500 text-zinc-950'
                        : f.key === 'COBRADAS'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#1D4ED8] text-white'
                      : `${mutedCls}`
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className={`flex border divide-x ${isDark ? 'border-[#2E2E38] divide-[#2E2E38]' : 'border-zinc-300 divide-zinc-300'}`}>
              <button
                type="button"
                onClick={() => setViewMode('RESUMEN')}
                className={`h-9 px-2.5 font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer ${
                  viewMode === 'RESUMEN' ? 'bg-[#1D4ED8] text-white' : `${mutedCls}`
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Resumen</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('DETALLE')}
                className={`h-9 px-2.5 font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer ${
                  viewMode === 'DETALLE' ? 'bg-[#1D4ED8] text-white' : `${mutedCls}`
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Detalle</span>
              </button>
            </div>

            <button
              type="button"
              disabled={ordenesFiltradas.length === 0}
              onClick={handleExportPdf}
              className="h-9 px-3 bg-zinc-900 text-white font-mono text-[10px] font-bold uppercase flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className={`grid grid-cols-2 sm:grid-cols-4 border-b divide-x ${isDark ? 'border-[#2E2E38] divide-[#2E2E38]' : 'border-zinc-200 divide-zinc-200'} shrink-0`}>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Total Sin Cobrar</div>
            <div className="font-mono text-sm font-extrabold text-amber-600 tabular-nums">{formatMoney(totalSinCobrar)}</div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Total Cobrado</div>
            <div className="font-mono text-sm font-extrabold text-emerald-600 tabular-nums">{formatMoney(totalCobrado)}</div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Sin Cobrar / Cobradas</div>
            <div className="font-mono text-sm font-bold tabular-nums">
              <span className="text-amber-600">{counts.sinCobrar}</span>
              <span className={`mx-1 ${mutedCls}`}>/</span>
              <span className="text-emerald-600">{counts.cobrados}</span>
            </div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Canceladas</div>
            <div className="font-mono text-sm font-bold text-rose-500 tabular-nums">{counts.cancelados}</div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cargando movimientos...</span>
            </div>
          ) : error ? (
            <div className="p-4 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs text-center">
              {error}
            </div>
          ) : ordenesFiltradas.length === 0 ? (
            <div className={`py-12 text-center text-xs ${mutedCls}`}>
              <FileText className="w-7 h-7 mx-auto mb-2 opacity-40" />
              No tienes comandas registradas para el filtro seleccionado ({fecha}).
            </div>
          ) : (
            ordenesFiltradas.map((ord) => {
              const badge = getCobroBadge(ord.estado_cobro);
              const horaLabel = new Date(ord.hora_comanda || ord.created_at).toLocaleTimeString('es-CO', {
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <div key={ord.id} className={`border p-3 space-y-2 ${panelCls}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-extrabold text-xs">{ord.consecutivo}</span>
                        <span className={`px-1.5 py-0.5 border font-mono text-[9.5px] font-bold uppercase ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className={`font-mono text-[10px] font-semibold ${mutedCls}`}>
                          {ord.mesa_numero ? `Mesa ${ord.mesa_numero}` : ord.canal_venta}
                        </span>
                        <span className={`font-mono text-[10px] ${mutedCls}`}>{horaLabel}</span>
                      </div>
                      <div className={`font-mono text-[10px] mt-0.5 ${mutedCls}`}>
                        {ord.estado_cobro === 'COBRADO'
                          ? `${ord.metodo_pago} · ${ord.caja_nombre}`
                          : ord.estado_movimiento === 'COMANDADO'
                          ? 'Enviada a cocina'
                          : ord.estado_cobro === 'CANCELADO'
                          ? 'Orden cancelada'
                          : 'Pendiente de cobro'}
                      </div>
                    </div>
                    <div className="font-mono text-sm font-extrabold tabular-nums shrink-0">
                      {formatMoney(ord.gran_total)}
                    </div>
                  </div>

                  {viewMode === 'DETALLE' && (ord.items || []).length > 0 && (
                    <div className={`pt-2 border-t space-y-1 ${isDark ? 'border-[#2E2E38]' : 'border-zinc-200'}`}>
                      {ord.items.map((it) => (
                        <div key={it.id} className="flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <span className="font-semibold">{it.cantidad}x {it.nombre_producto}</span>
                            {it.notas_comanda && (
                              <span className="ml-1.5 text-[10px] text-amber-600">[{it.notas_comanda}]</span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums shrink-0">{formatMoney(it.subtotal)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className={`px-4 py-2.5 border-t flex items-center justify-between gap-3 text-xs font-mono font-bold shrink-0 ${panelCls}`}>
          <span className="text-amber-600">SIN COBRAR: {formatMoney(totalSinCobrar)}</span>
          <span className="text-emerald-600">COBRADO: {formatMoney(totalCobrado)}</span>
        </div>
    </div>
  );

  if (isFullscreen) {
    return contentCard;
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
    >
      {contentCard}
    </div>
  );
}

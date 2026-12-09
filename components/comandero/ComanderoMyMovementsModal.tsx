'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, Download, FileText, Layers, List, Loader2, RefreshCw, X } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import type { PosOrdenItem } from '@/components/pos/types';

interface MovimientoOrden {
  id: string;
  consecutivo: string;
  fecha: string;
  canal_venta: string;
  mesa_numero: number | null;
  mesero_nombre: string | null;
  caja_nombre: string;
  metodo_pago: string;
  gran_total: number;
  estado: string;
  estado_movimiento: 'GENERADO' | 'COMANDADO' | 'COBRADO' | 'CANCELADO';
  created_at: string;
  pagado_at?: string | null;
  items: PosOrdenItem[];
}

interface ComanderoMyMovementsModalProps {
  isOpen: boolean;
  waiterName: string;
  isDark?: boolean;
  cloudUrl?: string;
  deviceToken?: string;
  deviceId?: string;
  onClose: () => void;
}

export default function ComanderoMyMovementsModal({
  isOpen,
  waiterName,
  isDark = false,
  cloudUrl = '',
  deviceToken = '',
  deviceId = '',
  onClose,
}: ComanderoMyMovementsModalProps) {
  const [fecha, setFecha] = useState(() => getColombiaDateStr());
  const [viewMode, setViewMode] = useState<'RESUMEN' | 'DETALLE'>('RESUMEN');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ordenes, setOrdenes] = useState<MovimientoOrden[]>([]);
  const [totalCobrado, setTotalCobrado] = useState(0);
  const [counts, setCounts] = useState({ total: 0, cobrados: 0, comandados: 0, cancelados: 0 });

  const fetchMovements = useCallback(async () => {
    if (!isOpen || !waiterName) return;
    setLoading(true);
    setError(null);
    try {
      const base = cloudUrl ? cloudUrl.replace(/\/+$/, '') : '';
      const url = `${base}/api/pos/mis-movimientos?fecha=${encodeURIComponent(fecha)}&usuario=${encodeURIComponent(waiterName)}`;
      const headers: Record<string, string> = {};
      if (deviceToken && deviceId) {
        headers['Authorization'] = `Bearer ${deviceToken}`;
        headers['X-Eliana-Device-Token'] = deviceToken;
        headers['X-Eliana-Device-Id'] = deviceId;
      }
      const res = await fetch(url, { headers, cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudieron consultar tus movimientos.');
      }
      setOrdenes(Array.isArray(data.ordenes) ? data.ordenes : []);
      setTotalCobrado(Number(data.totalCobrado || 0));
      setCounts({
        total: Number(data.cantidadTotal || 0),
        cobrados: Number(data.cantidadCobrados || 0),
        comandados: Number(data.cantidadComandados || 0),
        cancelados: Number(data.cantidadCancelados || 0),
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error consultando movimientos');
    } finally {
      setLoading(false);
    }
  }, [isOpen, waiterName, fecha, cloudUrl, deviceToken, deviceId]);

  useEffect(() => {
    if (isOpen) void fetchMovements();
  }, [isOpen, fetchMovements]);

  const handleExportPdf = () => {
    const emp = loadCachedEmpresaConfig();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`${emp.pos_nombre || 'ELIANA POS'} — Mis Movimientos (${waiterName})`, 14, 16);
    doc.setFontSize(9.5);
    doc.text(`Fecha: ${fecha}   |   Vista: ${viewMode === 'RESUMEN' ? 'Resumen por Documento' : 'Detalle por Producto'}`, 14, 22);
    doc.text(`Total Cobrado: ${formatMoney(totalCobrado)}   |   Cobrados: ${counts.cobrados}   |   Comandados: ${counts.comandados}   |   Cancelados: ${counts.cancelados}`, 14, 27);

    if (viewMode === 'RESUMEN') {
      autoTable(doc, {
        startY: 32,
        head: [['Documento', 'Hora', 'Canal / Mesa', 'Estado', 'Pago', 'Total']],
        body: ordenes.map((o) => [
          o.consecutivo,
          new Date(o.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
          o.mesa_numero ? `Mesa ${o.mesa_numero}` : o.canal_venta,
          o.estado_movimiento,
          o.estado === 'FACTURADA' ? o.metodo_pago : '—',
          formatMoney(o.gran_total),
        ]),
        styles: { fontSize: 8.5 },
        headStyles: { fillColor: [24, 24, 27] },
      });
    } else {
      const rows: Array<[string, string, string, string, string]> = [];
      for (const o of ordenes) {
        rows.push([
          `${o.consecutivo} (${o.mesa_numero ? `Mesa ${o.mesa_numero}` : o.canal_venta})`,
          o.estado_movimiento,
          new Date(o.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
          o.estado === 'FACTURADA' ? o.metodo_pago : '—',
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

  if (!isOpen) return null;

  const surfaceCls = isDark ? 'bg-[#141419] border-[#2E2E38] text-[#F4F4F6]' : 'bg-white border-zinc-300 text-zinc-900';
  const panelCls = isDark ? 'bg-[#1B1B22] border-[#2E2E38]' : 'bg-zinc-50 border-zinc-200';
  const mutedCls = isDark ? 'text-zinc-400' : 'text-zinc-500';

  const getBadgeCls = (st: MovimientoOrden['estado_movimiento']) => {
    if (st === 'COBRADO') return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600';
    if (st === 'COMANDADO') return 'bg-blue-500/15 border-blue-500/40 text-blue-600';
    if (st === 'CANCELADO') return 'bg-rose-500/15 border-rose-500/40 text-rose-500';
    return 'bg-amber-500/15 border-amber-500/40 text-amber-600';
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-3xl border shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden ${surfaceCls}`}
      >
        <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${panelCls}`}>
          <div className="min-w-0">
            <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] ${mutedCls}`}>
              MOVIMIENTOS PERSONALES DEL MESERO
            </div>
            <h3 className="font-extrabold text-sm sm:text-base truncate">
              Mis Ventas y Movimientos · {waiterName}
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

          <div className="flex items-center gap-1.5">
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
              disabled={ordenes.length === 0}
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
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Total Cobrado</div>
            <div className="font-mono text-sm font-extrabold text-emerald-600 tabular-nums">{formatMoney(totalCobrado)}</div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Cobrados</div>
            <div className="font-mono text-sm font-bold tabular-nums">{counts.cobrados}</div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Comandados</div>
            <div className="font-mono text-sm font-bold text-blue-600 tabular-nums">{counts.comandados}</div>
          </div>
          <div className="p-2.5">
            <div className={`font-mono text-[9.5px] uppercase ${mutedCls}`}>Cancelados</div>
            <div className="font-mono text-sm font-bold text-rose-500 tabular-nums">{counts.cancelados}</div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cargando movimientos...</span>
            </div>
          ) : error ? (
            <div className="p-4 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs text-center">
              {error}
            </div>
          ) : ordenes.length === 0 ? (
            <div className={`py-12 text-center text-xs ${mutedCls}`}>
              <FileText className="w-7 h-7 mx-auto mb-2 opacity-40" />
              No tienes movimientos registrados para el {fecha}.
            </div>
          ) : (
            ordenes.map((ord) => (
              <div key={ord.id} className={`border p-3 space-y-2 ${panelCls}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-extrabold text-xs">{ord.consecutivo}</span>
                      <span className={`px-1.5 py-0.5 border font-mono text-[9.5px] font-bold uppercase ${getBadgeCls(ord.estado_movimiento)}`}>
                        {ord.estado_movimiento}
                      </span>
                      <span className={`font-mono text-[10px] ${mutedCls}`}>
                        {ord.mesa_numero ? `Mesa ${ord.mesa_numero}` : ord.canal_venta}
                      </span>
                    </div>
                    <div className={`font-mono text-[10px] mt-0.5 ${mutedCls}`}>
                      {new Date(ord.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                      {ord.estado === 'FACTURADA' ? ` · ${ord.metodo_pago} · ${ord.caja_nombre}` : ''}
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
            ))
          )}
        </div>

        <div className={`px-4 py-2.5 border-t flex items-center justify-between text-xs font-mono font-bold shrink-0 ${panelCls}`}>
          <span>TOTAL COBRADO ({fecha})</span>
          <span className="text-sm font-extrabold text-emerald-600 tabular-nums">{formatMoney(totalCobrado)}</span>
        </div>
      </div>
    </div>
  );
}

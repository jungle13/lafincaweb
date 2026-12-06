'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  History,
  Package,
  RefreshCw,
  Search,
} from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import { formatMoney } from '@/lib/formatters';
import { formatColombiaTime } from '@/lib/dateUtils';
import KardexMovementModal, { type KardexInsumoRow } from '@/components/kardex/KardexMovementModal';
import type { KardexMovimiento, KardexTipoMovimiento } from '@/types/categorias';

interface KardexMovEnriched extends KardexMovimiento {
  insumo?: {
    id: string;
    codigo?: string | null;
    nombre: string;
    subcategoria_concepto?: string | null;
    unidad_medida: string;
    tipo_control_inventario: string;
  } | null;
}

export default function KardexPage() {
  const [tab, setTab] = useState<'EXISTENCIAS' | 'LEDGER'>('EXISTENCIAS');
  const [modoFilter, setModoFilter] = useState<'ALL' | 'KARDEX_POS' | 'CONTROL_BODEGA'>('ALL');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [search, setSearch] = useState('');
  const [tipoMovFilter, setTipoMovFilter] = useState('TODOS');

  const [existencias, setExistencias] = useState<KardexInsumoRow[]>([]);
  const [movimientos, setMovimientos] = useState<KardexMovEnriched[]>([]);
  const [resumen, setResumen] = useState({ totalInsumosControlados: 0, bajosStock: 0, valorTotalInventario: 0 });
  const [loading, setLoading] = useState(true);

  const [modalTarget, setModalTarget] = useState<{
    insumo: KardexInsumoRow;
    tipo: KardexTipoMovimiento;
  } | null>(null);

  const loadKardex = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (modoFilter !== 'ALL') qs.set('modo', modoFilter);
      if (tipoMovFilter !== 'TODOS') qs.set('tipo_movimiento', tipoMovFilter);
      const res = await posFetch(`/api/kardex?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setExistencias(json.existencias || []);
        setMovimientos(json.movimientos || []);
        setResumen(json.resumen || { totalInsumosControlados: 0, bajosStock: 0, valorTotalInventario: 0 });
      }
    } finally {
      setLoading(false);
    }
  }, [modoFilter, tipoMovFilter]);

  useEffect(() => {
    void loadKardex();
  }, [loadKardex]);

  const filteredExistencias = useMemo(() => {
    const q = search.trim().toLowerCase();
    return existencias.filter((i) => {
      if (onlyLowStock && Number(i.stock_actual_base || 0) > Number(i.stock_minimo_base || 0)) {
        return false;
      }
      if (!q) return true;
      return (
        i.nombre.toLowerCase().includes(q) ||
        (i.codigo || '').toLowerCase().includes(q) ||
        (i.subcategoria_concepto || i.categoria || '').toLowerCase().includes(q)
      );
    });
  }, [existencias, onlyLowStock, search]);

  const filteredMovimientos = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return movimientos;
    return movimientos.filter(
      (m) =>
        (m.insumo?.nombre || '').toLowerCase().includes(q) ||
        (m.referencia_documento || '').toLowerCase().includes(q) ||
        (m.observacion || '').toLowerCase().includes(q)
    );
  }, [movimientos, search]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-neutral-200 p-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-neutral-900 text-white flex items-center justify-center shrink-0">
            <ArrowDownUp className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-base font-bold text-neutral-900">Kardex e Inventario Maestro</h1>
            <p className="text-xs text-neutral-500">
              Control desacoplado por insumo (`KARDEX_POS` y `CONTROL_BODEGA`). Excluye ítems de `SOLO_COSTO`.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadKardex()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-neutral-200 p-3.5">
          <div className="text-[11px] font-semibold uppercase text-neutral-500">Insumos con Kardex</div>
          <div className="text-lg font-bold text-neutral-900 mt-0.5">{resumen.totalInsumosControlados}</div>
        </div>
        <div className="bg-white border border-neutral-200 p-3.5">
          <div className="text-[11px] font-semibold uppercase text-amber-700">Stock Bajo / Agotado</div>
          <div className="text-lg font-bold text-amber-700 mt-0.5">{resumen.bajosStock}</div>
        </div>
        <div className="bg-white border border-neutral-200 p-3.5">
          <div className="text-[11px] font-semibold uppercase text-neutral-500">Valorizado en Bodega/POS</div>
          <div className="text-lg font-bold font-mono text-neutral-900 mt-0.5">
            ${formatMoney(resumen.valorTotalInventario)}
          </div>
        </div>
      </div>

      {/* Controles */}
      <div className="bg-white border border-neutral-200 p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setTab('EXISTENCIAS')}
            className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 ${
              tab === 'EXISTENCIAS' ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white text-neutral-700 border-neutral-300'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Existencias ({filteredExistencias.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('LEDGER')}
            className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 ${
              tab === 'LEDGER' ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white text-neutral-700 border-neutral-300'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Ledger de Movimientos ({filteredMovimientos.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar insumo o doc..."
              className="h-8 pl-8 pr-2.5 border border-neutral-300 text-xs outline-none focus:border-neutral-900"
            />
          </div>

          {tab === 'EXISTENCIAS' ? (
            <>
              <select
                value={modoFilter}
                onChange={(e) => setModoFilter(e.target.value as 'ALL' | 'KARDEX_POS' | 'CONTROL_BODEGA')}
                className="h-8 px-2 border border-neutral-300 bg-white text-xs font-semibold"
              >
                <option value="ALL">Todos los modos</option>
                <option value="KARDEX_POS">Kardex Automático POS (1:1)</option>
                <option value="CONTROL_BODEGA">Control de Bodega</option>
              </select>
              <button
                type="button"
                onClick={() => setOnlyLowStock((v) => !v)}
                className={`h-8 px-2.5 border text-xs font-semibold inline-flex items-center gap-1 ${
                  onlyLowStock ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-800 border-amber-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Solo Stock Bajo
              </button>
            </>
          ) : (
            <select
              value={tipoMovFilter}
              onChange={(e) => setTipoMovFilter(e.target.value)}
              className="h-8 px-2 border border-neutral-300 bg-white text-xs font-semibold"
            >
              <option value="TODOS">Todos los movimientos</option>
              <option value="COMPRA">Compra</option>
              <option value="VENTA_POS">Venta POS</option>
              <option value="TRASLADO_COCINA">Traslado a Cocina</option>
              <option value="MERMA">Merma</option>
              <option value="DANO_PERDIDA">Daño / Pérdida</option>
              <option value="AJUSTE_FISICO">Ajuste Físico</option>
              <option value="DEVOLUCION">Devolución</option>
            </select>
          )}
        </div>
      </div>

      {/* Tabla */}
      {tab === 'EXISTENCIAS' ? (
        <div className="bg-white border border-neutral-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] font-bold uppercase text-neutral-600">
              <tr>
                <th className="py-2.5 px-3">Insumo</th>
                <th className="py-2.5 px-3">Subcategoría</th>
                <th className="py-2.5 px-3">Modo Control</th>
                <th className="py-2.5 px-3 text-right">Stock Actual</th>
                <th className="py-2.5 px-3 text-right">Costo Base</th>
                <th className="py-2.5 px-3 text-right">Valorizado</th>
                <th className="py-2.5 px-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredExistencias.map((i) => {
                const isLow = Number(i.stock_actual_base || 0) <= Number(i.stock_minimo_base || 0);
                const val = Number(i.stock_actual_base || 0) * Number(i.costo_unitario_base || 0);
                return (
                  <tr key={i.id} className="hover:bg-neutral-50">
                    <td className="py-2 px-3 font-semibold text-neutral-900">{i.nombre}</td>
                    <td className="py-2 px-3 text-neutral-600">{i.subcategoria_concepto || i.categoria}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 text-[10.5px] font-semibold border ${
                          i.tipo_control_inventario === 'KARDEX_POS'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-neutral-100 text-neutral-800 border-neutral-300'
                        }`}
                      >
                        {i.tipo_control_inventario === 'KARDEX_POS' ? 'Kardex POS (1:1)' : 'Control Bodega'}
                      </span>
                    </td>
                    <td className={`py-2 px-3 text-right font-mono font-bold ${isLow ? 'text-amber-700' : 'text-neutral-900'}`}>
                      {i.stock_actual_base} {i.unidad_medida}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">${formatMoney(i.costo_unitario_base)}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold">${formatMoney(val)}</td>
                    <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => setModalTarget({ insumo: i, tipo: 'TRASLADO_COCINA' })}
                        className="px-2 py-1 text-[11px] font-semibold border border-neutral-300 hover:bg-neutral-100"
                      >
                        Traslado
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalTarget({ insumo: i, tipo: 'MERMA' })}
                        className="px-2 py-1 text-[11px] font-semibold border border-rose-200 text-rose-700 hover:bg-rose-50"
                      >
                        Merma
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalTarget({ insumo: i, tipo: 'AJUSTE_FISICO' })}
                        className="px-2 py-1 text-[11px] font-semibold border border-sky-200 text-sky-800 hover:bg-sky-50"
                      >
                        Ajuste
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] font-bold uppercase text-neutral-600">
              <tr>
                <th className="py-2.5 px-3">Fecha / Hora</th>
                <th className="py-2.5 px-3">Insumo</th>
                <th className="py-2.5 px-3">Movimiento</th>
                <th className="py-2.5 px-3">Doc. / Origen</th>
                <th className="py-2.5 px-3 text-right">Cantidad</th>
                <th className="py-2.5 px-3 text-right">Stock Resultante</th>
                <th className="py-2.5 px-3 text-right">Costo Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredMovimientos.map((m) => (
                <tr key={m.id} className="hover:bg-neutral-50">
                  <td className="py-2 px-3 font-mono text-neutral-600">
                    {m.fecha} · {formatColombiaTime(m.created_at)}
                  </td>
                  <td className="py-2 px-3 font-semibold text-neutral-900">{m.insumo?.nombre || 'Insumo'}</td>
                  <td className="py-2 px-3">
                    <span className="px-2 py-0.5 text-[10.5px] font-semibold bg-neutral-100 border border-neutral-200">
                      {m.tipo_movimiento}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-neutral-600">
                    {m.referencia_documento || m.origen_modulo}
                    {m.observacion ? ` · ${m.observacion}` : ''}
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-mono font-bold ${
                      Number(m.cantidad_base) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {Number(m.cantidad_base) >= 0 ? '+' : ''}
                    {m.cantidad_base} {m.unidad_base}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-semibold">
                    {m.stock_resultante} {m.unidad_base}
                  </td>
                  <td className="py-2 px-3 text-right font-mono">${formatMoney(m.costo_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalTarget && (
        <KardexMovementModal
          insumo={modalTarget.insumo}
          initialTipo={modalTarget.tipo}
          onSuccess={() => void loadKardex()}
          onClose={() => setModalTarget(null)}
        />
      )}
    </div>
  );
}

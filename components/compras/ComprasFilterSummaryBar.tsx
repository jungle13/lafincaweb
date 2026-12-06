'use client';

import React from 'react';
import { Filter, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';

interface ComprasFilterSummaryBarProps {
  searchQuery: string;
  filterCategoria: string;
  filterProveedor: string;
  filterEstadoPago: 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
  selectedInsumo?: string | null;
  onlyCartera?: boolean;
  countLabel: string;
  totalCausado: number;
  totalPagado?: number | null;
  saldoPendiente?: number | null;
  onClearSearch: () => void;
  onClearCategoria: () => void;
  onClearProveedor: () => void;
  onClearEstadoPago: () => void;
  onClearInsumo?: () => void;
  onClearAll: () => void;
}

export default function ComprasFilterSummaryBar({
  searchQuery,
  filterCategoria,
  filterProveedor,
  filterEstadoPago,
  selectedInsumo,
  onlyCartera = false,
  countLabel,
  totalCausado,
  totalPagado,
  saldoPendiente,
  onClearSearch,
  onClearCategoria,
  onClearProveedor,
  onClearEstadoPago,
  onClearInsumo,
  onClearAll,
}: ComprasFilterSummaryBarProps) {
  const hasAnyFilter =
    Boolean(searchQuery.trim()) ||
    filterCategoria !== 'TODAS' ||
    filterProveedor !== 'TODOS' ||
    filterEstadoPago !== 'TODOS' ||
    Boolean(selectedInsumo) ||
    onlyCartera;

  if (!hasAnyFilter) return null;

  return (
    <div className="bg-sky-50/80 border border-sky-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-sky-900 mr-1">
          <Filter className="w-3.5 h-3.5" /> Filtro activo:
        </span>

        {onlyCartera && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-200 text-sky-900 font-medium">
            Solo Saldo Pendiente
          </span>
        )}

        {filterCategoria !== 'TODAS' && (
          <button
            type="button"
            onClick={onClearCategoria}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-300 text-sky-900 font-medium hover:bg-sky-100 cursor-pointer"
          >
            Categoría: <b>{filterCategoria}</b>
            <X className="w-3 h-3" />
          </button>
        )}

        {filterProveedor !== 'TODOS' && (
          <button
            type="button"
            onClick={onClearProveedor}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-300 text-sky-900 font-medium hover:bg-sky-100 cursor-pointer"
          >
            Proveedor: <b>{filterProveedor}</b>
            <X className="w-3 h-3" />
          </button>
        )}

        {filterEstadoPago !== 'TODOS' && (
          <button
            type="button"
            onClick={onClearEstadoPago}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-300 text-sky-900 font-medium hover:bg-sky-100 cursor-pointer"
          >
            Estado: <b>{filterEstadoPago}</b>
            <X className="w-3 h-3" />
          </button>
        )}

        {selectedInsumo && onClearInsumo && (
          <button
            type="button"
            onClick={onClearInsumo}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-300 text-sky-900 font-medium hover:bg-sky-100 cursor-pointer"
          >
            Insumo: <b>{selectedInsumo}</b>
            <X className="w-3 h-3" />
          </button>
        )}

        {searchQuery.trim() && (
          <button
            type="button"
            onClick={onClearSearch}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-sky-300 text-sky-900 font-medium hover:bg-sky-100 cursor-pointer"
          >
            Buscar: <b>&ldquo;{searchQuery.trim()}&rdquo;</b>
            <X className="w-3 h-3" />
          </button>
        )}

        <button
          type="button"
          onClick={onClearAll}
          className="ml-1 text-[11.5px] font-semibold text-sky-800 underline hover:text-sky-950 cursor-pointer"
        >
          Limpiar filtros
        </button>
      </div>

      {/* Totales recalculados del filtro */}
      <div className="flex flex-wrap items-center gap-3 font-mono text-[12px]">
        <span className="font-sans text-neutral-600 font-medium">{countLabel}</span>
        <span className="text-neutral-900">
          Total: <b>${formatMoney(totalCausado)}</b>
        </span>
        {typeof totalPagado === 'number' && (
          <span className="text-emerald-700">
            Pagado: <b>${formatMoney(totalPagado)}</b>
          </span>
        )}
        {typeof saldoPendiente === 'number' && (
          <span className="text-amber-700">
            Por Pagar: <b>${formatMoney(saldoPendiente)}</b>
          </span>
        )}
      </div>
    </div>
  );
}

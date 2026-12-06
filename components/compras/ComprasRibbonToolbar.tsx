'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronUp,
  Columns,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderTree,
  Layers,
  Package,
  Plus,
  Receipt,
  Search,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { ComprasColumnConfig, ComprasViewMode } from '@/lib/comprasExportEngine';

type RibbonTab = 'ACCIONES' | 'VISTA' | 'FILTROS' | 'EXPORTAR';

interface ComprasRibbonToolbarProps {
  viewMode: ComprasViewMode;
  onChangeViewMode: (v: ComprasViewMode) => void;
  columns: ComprasColumnConfig[];
  onToggleColumn: (id: string) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  filterCategoria: string;
  onChangeFilterCategoria: (c: string) => void;
  filterProveedor: string;
  onChangeFilterProveedor: (p: string) => void;
  filterEstadoPago: 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
  onChangeFilterEstadoPago: (e: 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO') => void;
  categoriasDisponibles: string[];
  proveedoresDisponibles: string[];
  selectedFacturasCount: number;
  onNuevaFactura: () => void;
  onOpenIA: () => void;
  onOpenPagoMasivo: () => void;
  onExportExcel: (scope: 'VISTA_ACTUAL' | 'CONSOLIDADO_MES') => void;
  onExportPdf: (scope: 'VISTA_ACTUAL' | 'CONSOLIDADO_MES') => void;
}

const VISTAS: Array<{ id: ComprasViewMode; label: string; icon: React.ReactNode }> = [
  { id: 'CATEGORIAS', label: 'Por Categorías', icon: <FolderTree className="w-4 h-4" /> },
  { id: 'FACTURAS', label: 'Solo Facturas', icon: <FileText className="w-4 h-4" /> },
  { id: 'PROVEEDOR', label: 'Por Proveedor', icon: <Users className="w-4 h-4" /> },
  { id: 'INSUMO', label: 'Por Insumo', icon: <Package className="w-4 h-4" /> },
  { id: 'EGRESOS', label: 'Comprobantes (CE)', icon: <Receipt className="w-4 h-4" /> },
  { id: 'CARTERA', label: 'Pagado vs. Por Pagar', icon: <Wallet className="w-4 h-4" /> },
];

export default function ComprasRibbonToolbar({
  viewMode,
  onChangeViewMode,
  columns,
  onToggleColumn,
  searchQuery,
  onChangeSearch,
  filterCategoria,
  onChangeFilterCategoria,
  filterProveedor,
  onChangeFilterProveedor,
  filterEstadoPago,
  onChangeFilterEstadoPago,
  categoriasDisponibles,
  proveedoresDisponibles,
  selectedFacturasCount,
  onNuevaFactura,
  onOpenIA,
  onOpenPagoMasivo,
  onExportExcel,
  onExportPdf,
}: ComprasRibbonToolbarProps) {
  const [activeTab, setActiveTab] = useState<RibbonTab>('ACCIONES');
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('compras_ribbon_collapsed') === '1';
  });

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('compras_ribbon_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    filterCategoria !== 'TODAS' ||
    filterProveedor !== 'TODOS' ||
    filterEstadoPago !== 'TODOS';

  return (
    <div className="bg-white border border-neutral-200 shadow-2xs">
      {/* Barra de pestañas Ribbon */}
      <div className="flex flex-wrap items-center justify-between border-b border-neutral-200 bg-neutral-50 px-2">
        <div className="flex items-center gap-0.5">
          {(
            [
              { id: 'ACCIONES', label: 'Inicio / Acciones' },
              { id: 'VISTA', label: 'Vista y Columnas' },
              { id: 'FILTROS', label: 'Filtros' },
              { id: 'EXPORTAR', label: 'Exportar' },
            ] as Array<{ id: RibbonTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                if (collapsed) toggleCollapse();
              }}
              className={`px-3.5 py-2 text-[12px] font-semibold border-b-2 transition-colors ${
                activeTab === t.id && !collapsed
                  ? 'border-neutral-900 text-neutral-950 bg-white'
                  : 'border-transparent text-neutral-600 hover:text-neutral-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 pr-1">
          {selectedFacturasCount > 0 && (
            <button
              type="button"
              onClick={onOpenPagoMasivo}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Generar Egreso ({selectedFacturasCount})
            </button>
          )}
          <button
            type="button"
            onClick={toggleCollapse}
            title={collapsed ? 'Expandir cinta de herramientas' : 'Contraer cinta de herramientas'}
            className="p-1.5 text-neutral-500 hover:text-neutral-900"
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Cuerpo expandido del Ribbon */}
      {!collapsed && (
        <div className="p-3 bg-white">
          {activeTab === 'ACCIONES' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onNuevaFactura}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-neutral-900 text-white text-[12px] font-semibold hover:bg-neutral-800"
              >
                <Plus className="w-4 h-4" />
                Causar Factura
              </button>

              <button
                type="button"
                onClick={onOpenIA}
                className="inline-flex items-center gap-2 px-3.5 py-2 border border-amber-300 bg-amber-50 text-amber-900 text-[12px] font-semibold hover:bg-amber-100"
              >
                <Sparkles className="w-4 h-4 text-amber-600" />
                Carga Masiva IA
              </button>

              <Link
                href="/compras/egresos/nuevo"
                className="inline-flex items-center gap-2 px-3.5 py-2 border border-neutral-300 bg-white text-neutral-800 text-[12px] font-semibold hover:bg-neutral-50"
              >
                <CreditCard className="w-4 h-4 text-emerald-700" />
                Emitir Egreso (CE)
              </Link>

              <div className="h-6 w-px bg-neutral-200 mx-1 hidden sm:block" />

              <Link
                href="/compras/categorias"
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-neutral-200 bg-neutral-50 text-neutral-700 text-[12px] font-medium hover:bg-neutral-100"
              >
                <Layers className="w-3.5 h-3.5" />
                Categorías y Subcategorías
              </Link>

              <Link
                href="/catalogo"
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-neutral-200 bg-neutral-50 text-neutral-700 text-[12px] font-medium hover:bg-neutral-100"
              >
                <Package className="w-3.5 h-3.5" />
                Catálogo Insumos
              </Link>
            </div>
          )}

          {activeTab === 'VISTA' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mr-2">
                  Agrupar por:
                </span>
                {VISTAS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onChangeViewMode(v.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border transition-colors ${
                      viewMode === v.id
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-50'
                    }`}
                  >
                    {v.icon}
                    {v.label}
                  </button>
                ))}
              </div>

              {columns.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mr-1">
                    <Columns className="w-3.5 h-3.5" /> Columnas:
                  </span>
                  {columns.map((col) => (
                    <label
                      key={col.id}
                      className="inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] bg-neutral-50 border border-neutral-200 cursor-pointer hover:bg-neutral-100"
                    >
                      <input
                        type="checkbox"
                        checked={col.visible}
                        onChange={() => onToggleColumn(col.id)}
                      />
                      <span>{col.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'FILTROS' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-center">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onChangeSearch(e.target.value)}
                  placeholder="Buscar factura, proveedor, insumo..."
                  className="w-full h-8 pl-8 pr-2 text-[12px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
                />
              </div>

              <select
                value={filterCategoria}
                onChange={(e) => onChangeFilterCategoria(e.target.value)}
                className="h-8 px-2 text-[12px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
              >
                <option value="TODAS">Todas las Categorías / Subcategorías</option>
                {categoriasDisponibles.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={filterProveedor}
                onChange={(e) => onChangeFilterProveedor(e.target.value)}
                className="h-8 px-2 text-[12px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
              >
                <option value="TODOS">Todos los Proveedores</option>
                {proveedoresDisponibles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>

              <select
                value={filterEstadoPago}
                onChange={(e) =>
                  onChangeFilterEstadoPago(e.target.value as 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO')
                }
                className="h-8 px-2 text-[12px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
              >
                <option value="TODOS">Todos los Estados de Pago</option>
                <option value="PENDIENTE">Pendientes por Pagar</option>
                <option value="PARCIAL">Con Abono Parcial</option>
                <option value="PAGADO">Pagadas</option>
              </select>
            </div>
          )}

          {activeTab === 'EXPORTAR' && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 pr-3 border-r border-neutral-200">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                  Vista Actual:
                </span>
                <button
                  type="button"
                  onClick={() => onExportPdf('VISTA_ACTUAL')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => onExportExcel('VISTA_ACTUAL')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                  Informe Completo del Mes:
                </span>
                <button
                  type="button"
                  onClick={() => onExportPdf('CONSOLIDADO_MES')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800"
                >
                  <Download className="w-3.5 h-3.5" /> PDF Consolidado
                </button>
                <button
                  type="button"
                  onClick={() => onExportExcel('CONSOLIDADO_MES')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold bg-emerald-700 text-white hover:bg-emerald-800"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel Multi-Hoja
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Barra compacta de chips de filtro activos (siempre visible cuando hay filtros) */}
      {hasActiveFilters && (
        <div className="px-3 py-1.5 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 text-neutral-500 font-semibold">
            <Filter className="w-3 h-3" /> Filtros:
          </span>
          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-neutral-300 text-neutral-800"
            >
              &ldquo;{searchQuery.trim()}&rdquo; <X className="w-3 h-3" />
            </button>
          )}
          {filterCategoria !== 'TODAS' && (
            <button
              type="button"
              onClick={() => onChangeFilterCategoria('TODAS')}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-neutral-300 text-neutral-800"
            >
              Cat: {filterCategoria} <X className="w-3 h-3" />
            </button>
          )}
          {filterProveedor !== 'TODOS' && (
            <button
              type="button"
              onClick={() => onChangeFilterProveedor('TODOS')}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-neutral-300 text-neutral-800"
            >
              Prov: {filterProveedor} <X className="w-3 h-3" />
            </button>
          )}
          {filterEstadoPago !== 'TODOS' && (
            <button
              type="button"
              onClick={() => onChangeFilterEstadoPago('TODOS')}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-neutral-300 text-neutral-800"
            >
              Estado: {filterEstadoPago} <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

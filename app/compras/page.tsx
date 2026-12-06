'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Edit2,
  Trash2,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { posFetch } from '@/lib/posApiClient';
import type {
  CompraFacturaGroup,
  ComprasResponse,
  MesComprasResumen,
} from '@/services/comprasService';
import {
  exportComprasExcel,
  exportComprasPdf,
  type ComprasColumnConfig,
  type ComprasViewMode,
  type EgresoExportRow,
} from '@/lib/comprasExportEngine';
import ComprasMonthSelectorView from '@/components/compras/ComprasMonthSelectorView';
import ComprasRibbonToolbar from '@/components/compras/ComprasRibbonToolbar';
import ImportadorMasivoFacturasIAModal from '@/components/compras/ImportadorMasivoFacturasIAModal';
import EmitirEgresoMasivoModal from '@/components/compras/EmitirEgresoMasivoModal';

const DEFAULT_FACTURA_COLUMNS: ComprasColumnConfig[] = [
  { id: 'fecha', label: 'Fecha', visible: true },
  { id: 'doc_soporte', label: 'Doc. Soporte', visible: true },
  { id: 'numero_factura', label: 'N° Factura', visible: true },
  { id: 'proveedor', label: 'Proveedor', visible: true },
  { id: 'clasificacion', label: 'Subcategoría', visible: true },
  { id: 'valor_total', label: 'Total Causado', visible: true },
  { id: 'valor_pagado', label: 'Pagado', visible: true },
  { id: 'saldo_pendiente', label: 'Por Pagar', visible: true },
  { id: 'estado_pago', label: 'Estado / CE', visible: true },
];

function ComprasInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const periodoParam = searchParams.get('periodo');

  // Meses
  const [meses, setMeses] = useState<MesComprasResumen[]>([]);
  const [loadingMeses, setLoadingMeses] = useState(true);

  // Datos del mes activo
  const [data, setData] = useState<ComprasResponse | null>(null);
  const [egresos, setEgresos] = useState<EgresoExportRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // Controles Ribbon
  const [viewMode, setViewMode] = useState<ComprasViewMode>('CATEGORIAS');
  const [columns, setColumns] = useState<ComprasColumnConfig[]>(DEFAULT_FACTURA_COLUMNS);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategoria, setFilterCategoria] = useState('TODAS');
  const [filterProveedor, setFilterProveedor] = useState('TODOS');
  const [filterEstadoPago, setFilterEstadoPago] = useState<'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO'>('TODOS');
  const [sortKey, setSortKey] = useState<string>('fecha');
  const [sortAsc, setSortAsc] = useState(false);

  // Expansión en vista categorías / proveedor y selección múltiple
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});

  // Modales
  const [iaOpen, setIaOpen] = useState(false);
  const [pagoMasivoOpen, setPagoMasivoOpen] = useState(false);

  const loadMeses = useCallback(async () => {
    setLoadingMeses(true);
    try {
      const res = await posFetch('/api/compras?view=MESES', { cache: 'no-store' });
      const json = await res.json();
      if (json.success) setMeses(json.meses || []);
    } finally {
      setLoadingMeses(false);
    }
  }, []);

  const loadMesData = useCallback(async (periodoId: string) => {
    setLoadingData(true);
    setSelectedIds({});
    try {
      const [compRes, egRes] = await Promise.all([
        posFetch(`/api/compras?periodo_id=${encodeURIComponent(periodoId)}`, { cache: 'no-store' }),
        posFetch(`/api/egresos?periodo_id=${encodeURIComponent(periodoId)}`, { cache: 'no-store' }),
      ]);
      const compJson = await compRes.json();
      if (compJson.success) {
        setData(compJson);
        const autoExpand: Record<string, boolean> = {};
        for (const cp of compJson.porCategoriaPrincipal || []) {
          autoExpand[cp.categoria_principal_nombre] = true;
        }
        setExpandedKeys(autoExpand);
      }
      const egJson = await egRes.json();
      if (egJson.success) {
        const mapped: EgresoExportRow[] = (egJson.egresos || []).map((e: Record<string, unknown>) => {
          const facs = Array.isArray(e.facturas) ? e.facturas : [];
          const textos = facs
            .map((f: Record<string, unknown>) => {
              const comp = f.compra as Record<string, unknown> | undefined;
              return comp?.numero_factura ? String(comp.numero_factura) : '';
            })
            .filter(Boolean);
          return {
            consecutivo: String(e.consecutivo || ''),
            fecha_pago: String(e.fecha_pago || ''),
            proveedor_nombre: String(e.proveedor_nombre || ''),
            medio_pago: String(e.medio_pago || ''),
            banco_cuenta: (e.banco_cuenta as string) || null,
            valor_total: Number(e.valor_total || 0),
            estado: String(e.estado || 'ACTIVO'),
            facturas_texto: textos.join(', ') || '-',
          };
        });
        setEgresos(mapped);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    loadMeses();
  }, [loadMeses]);

  useEffect(() => {
    if (periodoParam) {
      loadMesData(periodoParam);
    }
  }, [periodoParam, loadMesData]);

  const activeMesNombre = useMemo(() => {
    if (!periodoParam) return '';
    return meses.find((m) => m.periodo_id === periodoParam)?.nombre || periodoParam.replace('per-', '');
  }, [meses, periodoParam]);

  const isColVisible = (id: string) => columns.find((c) => c.id === id)?.visible ?? true;

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortAsc((a) => !a);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  // Filtrado de facturas según Ribbon
  const filteredFacturas = useMemo(() => {
    const base = data?.facturas || [];
    const q = searchQuery.trim().toLowerCase();
    const list = base.filter((f) => {
      if (filterProveedor !== 'TODOS' && f.proveedor !== filterProveedor) return false;
      if (filterEstadoPago !== 'TODOS' && f.estado_pago !== filterEstadoPago) return false;
      if (viewMode === 'CARTERA' && f.saldo_pendiente <= 0) return false;
      if (filterCategoria !== 'TODAS') {
        const hasCat = f.items.some(
          (i) => i.subcategoria_nombre === filterCategoria || i.categoria_principal_nombre === filterCategoria
        );
        if (!hasCat && f.categoria !== filterCategoria) return false;
      }
      if (q) {
        const hit =
          f.numero_factura.toLowerCase().includes(q) ||
          (f.consecutivo_causacion && f.consecutivo_causacion.toLowerCase().includes(q)) ||
          f.proveedor.toLowerCase().includes(q) ||
          f.categoria.toLowerCase().includes(q) ||
          f.items.some((i) => i.nombre_insumo.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === 'valor_total') return (a.valor_total - b.valor_total) * dir;
      if (sortKey === 'valor_pagado') return (a.valor_pagado - b.valor_pagado) * dir;
      if (sortKey === 'saldo_pendiente') return (a.saldo_pendiente - b.saldo_pendiente) * dir;
      if (sortKey === 'proveedor') return a.proveedor.localeCompare(b.proveedor) * dir;
      if (sortKey === 'numero_factura') return a.numero_factura.localeCompare(b.numero_factura) * dir;
      return a.fecha.localeCompare(b.fecha) * dir;
    });
  }, [data, searchQuery, filterProveedor, filterEstadoPago, filterCategoria, viewMode, sortKey, sortAsc]);

  const filteredInsumos = useMemo(() => {
    const base = data?.insumos || [];
    const q = searchQuery.trim().toLowerCase();
    return base.filter((i) => {
      if (filterCategoria !== 'TODAS' && i.subcategoria_nombre !== filterCategoria) return false;
      if (filterProveedor !== 'TODOS' && !i.proveedores.includes(filterProveedor)) return false;
      if (q && !i.nombre_insumo.toLowerCase().includes(q) && !i.subcategoria_nombre.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, searchQuery, filterCategoria, filterProveedor]);

  const filteredCategorias = useMemo(() => {
    const base = data?.porCategoriaPrincipal || [];
    const q = searchQuery.trim().toLowerCase();
    return base
      .map((cp) => ({
        ...cp,
        subcategorias: cp.subcategorias.filter((s) => {
          if (filterCategoria !== 'TODAS' && s.subcategoria_nombre !== filterCategoria && cp.categoria_principal_nombre !== filterCategoria) {
            return false;
          }
          if (q) {
            return (
              s.subcategoria_nombre.toLowerCase().includes(q) ||
              cp.categoria_principal_nombre.toLowerCase().includes(q) ||
              s.items.some((it) => it.nombre_insumo.toLowerCase().includes(q) || it.proveedor.toLowerCase().includes(q))
            );
          }
          return true;
        }),
      }))
      .filter((cp) => cp.subcategorias.length > 0);
  }, [data, searchQuery, filterCategoria]);

  const selectedFacturasList = useMemo(
    () => (data?.facturas || []).filter((f) => selectedIds[f.id] && f.saldo_pendiente > 0),
    [data, selectedIds]
  );

  const handleDeleteFactura = async (f: CompraFacturaGroup) => {
    if (!confirm(`¿Eliminar la factura ${f.numero_factura} de ${f.proveedor}?`)) return;
    const res = await posFetch(`/api/compras/${f.id}`, { method: 'DELETE' });
    const json = await res.json();
    if (!json.success) {
      alert(json.error || 'No se pudo eliminar');
      return;
    }
    if (periodoParam) {
      loadMesData(periodoParam);
      loadMeses();
    }
  };

  // Vista 1: Selección de Mes
  if (!periodoParam) {
    return (
      <>
        <ComprasMonthSelectorView
          meses={meses}
          loading={loadingMeses}
          onSelectMes={(pId) => router.push(`/compras?periodo=${encodeURIComponent(pId)}`)}
          onNuevaFactura={() => router.push('/compras/nueva')}
          onOpenIA={() => setIaOpen(true)}
        />
        <ImportadorMasivoFacturasIAModal
          isOpen={iaOpen}
          onClose={() => setIaOpen(false)}
          onSuccess={() => {
            loadMeses();
          }}
        />
      </>
    );
  }

  // Vista 2: Facturas Proveedores del Mes
  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-900 p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Header limpio sin dropdown de mes */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.push('/compras')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Meses
            </button>
            <div>
              <h1 className="text-[20px] font-bold tracking-tight">Facturas Proveedores</h1>
              <p className="text-[12px] text-neutral-500">{activeMesNombre}</p>
            </div>
          </div>

          {/* KPIs compactos */}
          {data && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">Causado: </span>
                <b className="font-mono text-neutral-900">${formatMoney(data.kpis.totalDinero)}</b>
              </div>
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">Pagado: </span>
                <b className="font-mono text-emerald-700">${formatMoney(data.kpis.totalPagado)}</b>
              </div>
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">Por Pagar: </span>
                <b className="font-mono text-amber-700">${formatMoney(data.kpis.saldoPendiente)}</b>
              </div>
            </div>
          )}
        </div>

        {/* Cinta Ribbon Colapsable */}
        <ComprasRibbonToolbar
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          columns={viewMode === 'FACTURAS' || viewMode === 'CARTERA' ? columns : []}
          onToggleColumn={(id) =>
            setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)))
          }
          searchQuery={searchQuery}
          onChangeSearch={setSearchQuery}
          filterCategoria={filterCategoria}
          onChangeFilterCategoria={setFilterCategoria}
          filterProveedor={filterProveedor}
          onChangeFilterProveedor={setFilterProveedor}
          filterEstadoPago={filterEstadoPago}
          onChangeFilterEstadoPago={setFilterEstadoPago}
          categoriasDisponibles={data?.categorias || []}
          proveedoresDisponibles={data?.proveedores || []}
          selectedFacturasCount={selectedFacturasList.length}
          onNuevaFactura={() => router.push('/compras/nueva')}
          onOpenIA={() => setIaOpen(true)}
          onOpenPagoMasivo={() => setPagoMasivoOpen(true)}
          onExportExcel={(scope) =>
            data &&
            exportComprasExcel({
              scope,
              mesNombre: activeMesNombre,
              viewMode,
              data,
              egresos,
            })
          }
          onExportPdf={(scope) =>
            data &&
            exportComprasPdf({
              scope,
              mesNombre: activeMesNombre,
              viewMode,
              data,
              egresos,
            })
          }
        />

        {loadingData ? (
          <div className="bg-white border border-neutral-200 p-10 text-center text-[13px] text-neutral-500">
            Cargando información de {activeMesNombre}...
          </div>
        ) : !data ? null : (
          <>
            {/* VISTA 1: POR CATEGORÍAS Y SUBCATEGORÍAS */}
            {viewMode === 'CATEGORIAS' && (
              <div className="space-y-3">
                {filteredCategorias.length === 0 ? (
                  <div className="bg-white border border-neutral-200 p-8 text-center text-[13px] text-neutral-500">
                    No hay registros para los filtros seleccionados.
                  </div>
                ) : (
                  filteredCategorias.map((cp) => {
                    const isOpen = expandedKeys[cp.categoria_principal_nombre] ?? true;
                    return (
                      <div key={cp.categoria_principal_nombre} className="bg-white border border-neutral-200">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedKeys((p) => ({
                              ...p,
                              [cp.categoria_principal_nombre]: !isOpen,
                            }))
                          }
                          className="w-full px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-neutral-100"
                        >
                          <div className="flex items-center gap-2">
                            {isOpen ? (
                              <ChevronDown className="w-4 h-4 text-neutral-500" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-neutral-500" />
                            )}
                            <span className="text-[13px] font-bold text-neutral-900">
                              {cp.categoria_principal_nombre}
                            </span>
                            <span className="text-[11px] text-neutral-500">({cp.num_items} ítems)</span>
                          </div>
                          <div className="flex items-center gap-4 text-[12px] font-mono">
                            <span>
                              Causado: <b>${formatMoney(cp.total_causado)}</b>
                            </span>
                            <span className="text-emerald-700">
                              Pagado: <b>${formatMoney(cp.total_pagado)}</b>
                            </span>
                            <span className="text-amber-700">
                              Por pagar: <b>${formatMoney(cp.saldo_pendiente)}</b>
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-[12.5px]">
                              <thead>
                                <tr className="border-b border-neutral-200 text-neutral-500 text-[11px] uppercase bg-white">
                                  <th className="py-2 px-4 text-left font-semibold">Subcategoría</th>
                                  <th className="py-2 px-3 text-right font-semibold">Ítems</th>
                                  <th className="py-2 px-3 text-right font-semibold">Total Causado</th>
                                  <th className="py-2 px-3 text-right font-semibold">Total Pagado</th>
                                  <th className="py-2 px-4 text-right font-semibold">Saldo Pendiente</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-neutral-100">
                                {cp.subcategorias.map((sub) => (
                                  <tr key={sub.subcategoria_nombre} className="hover:bg-neutral-50">
                                    <td className="py-2 px-4 font-medium text-neutral-800">
                                      {sub.subcategoria_nombre}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono text-neutral-600">
                                      {sub.num_items}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono font-semibold">
                                      ${formatMoney(sub.total_causado)}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono text-emerald-700">
                                      ${formatMoney(sub.total_pagado)}
                                    </td>
                                    <td className="py-2 px-4 text-right font-mono text-amber-700">
                                      ${formatMoney(sub.saldo_pendiente)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* VISTA 2 Y 6: SOLO FACTURAS / PAGADO VS POR PAGAR */}
            {(viewMode === 'FACTURAS' || viewMode === 'CARTERA') && (
              <div className="bg-white border border-neutral-200 overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-600">
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          onChange={(e) => {
                            const next: Record<string, boolean> = {};
                            if (e.target.checked) {
                              for (const f of filteredFacturas) {
                                if (f.saldo_pendiente > 0) next[f.id] = true;
                              }
                            }
                            setSelectedIds(next);
                          }}
                        />
                      </th>
                      {isColVisible('fecha') && (
                        <th className="py-2.5 px-3 text-left cursor-pointer" onClick={() => toggleSort('fecha')}>
                          <span className="inline-flex items-center gap-1">
                            Fecha <ArrowUpDown className="w-3 h-3" />
                          </span>
                        </th>
                      )}
                      {isColVisible('doc_soporte') && <th className="py-2.5 px-3 text-left">Doc. Soporte</th>}
                      {isColVisible('numero_factura') && (
                        <th
                          className="py-2.5 px-3 text-left cursor-pointer"
                          onClick={() => toggleSort('numero_factura')}
                        >
                          <span className="inline-flex items-center gap-1">
                            Factura <ArrowUpDown className="w-3 h-3" />
                          </span>
                        </th>
                      )}
                      {isColVisible('proveedor') && (
                        <th className="py-2.5 px-3 text-left cursor-pointer" onClick={() => toggleSort('proveedor')}>
                          <span className="inline-flex items-center gap-1">
                            Proveedor <ArrowUpDown className="w-3 h-3" />
                          </span>
                        </th>
                      )}
                      {isColVisible('clasificacion') && <th className="py-2.5 px-3 text-left">Clasificación</th>}
                      {isColVisible('valor_total') && (
                        <th
                          className="py-2.5 px-3 text-right cursor-pointer"
                          onClick={() => toggleSort('valor_total')}
                        >
                          <span className="inline-flex items-center gap-1">
                            Total <ArrowUpDown className="w-3 h-3" />
                          </span>
                        </th>
                      )}
                      {isColVisible('valor_pagado') && (
                        <th
                          className="py-2.5 px-3 text-right cursor-pointer"
                          onClick={() => toggleSort('valor_pagado')}
                        >
                          Pagado
                        </th>
                      )}
                      {isColVisible('saldo_pendiente') && (
                        <th
                          className="py-2.5 px-3 text-right cursor-pointer"
                          onClick={() => toggleSort('saldo_pendiente')}
                        >
                          Por Pagar
                        </th>
                      )}
                      {isColVisible('estado_pago') && <th className="py-2.5 px-3 text-center">Estado / CE</th>}
                      <th className="py-2.5 px-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredFacturas.map((f) => (
                      <tr key={f.id} className="hover:bg-neutral-50">
                        <td className="py-2 px-3">
                          {f.saldo_pendiente > 0 && (
                            <input
                              type="checkbox"
                              checked={Boolean(selectedIds[f.id])}
                              onChange={() =>
                                setSelectedIds((prev) => ({ ...prev, [f.id]: !prev[f.id] }))
                              }
                            />
                          )}
                        </td>
                        {isColVisible('fecha') && <td className="py-2 px-3 whitespace-nowrap">{f.fecha}</td>}
                        {isColVisible('doc_soporte') && (
                          <td className="py-2 px-3 font-mono text-[11.5px] text-neutral-600">
                            {f.consecutivo_causacion || '-'}
                          </td>
                        )}
                        {isColVisible('numero_factura') && (
                          <td className="py-2 px-3 font-semibold text-neutral-900">{f.numero_factura}</td>
                        )}
                        {isColVisible('proveedor') && <td className="py-2 px-3">{f.proveedor}</td>}
                        {isColVisible('clasificacion') && (
                          <td className="py-2 px-3 text-neutral-600">{f.categoria}</td>
                        )}
                        {isColVisible('valor_total') && (
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            ${formatMoney(f.valor_total)}
                          </td>
                        )}
                        {isColVisible('valor_pagado') && (
                          <td className="py-2 px-3 text-right font-mono text-emerald-700">
                            ${formatMoney(f.valor_pagado)}
                          </td>
                        )}
                        {isColVisible('saldo_pendiente') && (
                          <td className="py-2 px-3 text-right font-mono text-amber-700">
                            ${formatMoney(f.saldo_pendiente)}
                          </td>
                        )}
                        {isColVisible('estado_pago') && (
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 text-[10.5px] font-semibold border ${
                                f.estado_pago === 'PAGADO'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : f.estado_pago === 'PARCIAL'
                                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {f.estado_pago}
                              {f.comprobante_egreso ? ` · ${f.comprobante_egreso}` : ''}
                            </span>
                          </td>
                        )}
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Link
                              href={`/compras/${f.id}/editar`}
                              className="p-1 text-neutral-500 hover:text-neutral-900"
                              title="Editar"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleDeleteFactura(f)}
                              className="p-1 text-neutral-400 hover:text-rose-600"
                              title="Eliminar"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* VISTA 3: POR PROVEEDOR */}
            {viewMode === 'PROVEEDOR' && (
              <div className="bg-white border border-neutral-200 overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-600">
                      <th className="py-2.5 px-4 text-left">Proveedor</th>
                      <th className="py-2.5 px-3 text-right">Facturas</th>
                      <th className="py-2.5 px-3 text-right">Total Causado</th>
                      <th className="py-2.5 px-3 text-right">Total Pagado</th>
                      <th className="py-2.5 px-4 text-right">Saldo Por Pagar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.porProveedor
                      .filter(
                        (p) =>
                          (filterProveedor === 'TODOS' || p.proveedor === filterProveedor) &&
                          (!searchQuery.trim() ||
                            p.proveedor.toLowerCase().includes(searchQuery.trim().toLowerCase()))
                      )
                      .map((p) => (
                        <tr key={p.proveedor} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-4 font-semibold text-neutral-900">{p.proveedor}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{p.num_facturas}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold">
                            ${formatMoney(p.total_causado)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                            ${formatMoney(p.total_pagado)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-amber-700">
                            ${formatMoney(p.saldo_pendiente)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* VISTA 4: POR INSUMO */}
            {viewMode === 'INSUMO' && (
              <div className="bg-white border border-neutral-200 overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-600">
                      <th className="py-2.5 px-4 text-left">Insumo / Concepto</th>
                      <th className="py-2.5 px-3 text-left">Subcategoría</th>
                      <th className="py-2.5 px-3 text-right">Cantidad</th>
                      <th className="py-2.5 px-3 text-left">Unidad</th>
                      <th className="py-2.5 px-3 text-right">Costo Prom.</th>
                      <th className="py-2.5 px-3 text-right">Último Costo</th>
                      <th className="py-2.5 px-4 text-right">Total Dinero</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredInsumos.map((i, idx) => (
                      <tr key={`${i.nombre_insumo}-${idx}`} className="hover:bg-neutral-50">
                        <td className="py-2.5 px-4 font-semibold text-neutral-900">{i.nombre_insumo}</td>
                        <td className="py-2.5 px-3 text-neutral-600">{i.subcategoria_nombre}</td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          {Number(i.cantidad_total.toFixed(2))}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600">{i.unidad}</td>
                        <td className="py-2.5 px-3 text-right font-mono">${formatMoney(i.costo_promedio)}</td>
                        <td className="py-2.5 px-3 text-right font-mono">${formatMoney(i.ultimo_costo)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">
                          ${formatMoney(i.total_dinero)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* VISTA 5: COMPROBANTES DE EGRESO */}
            {viewMode === 'EGRESOS' && (
              <div className="bg-white border border-neutral-200 overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-600">
                      <th className="py-2.5 px-4 text-left">Comprobante (CE)</th>
                      <th className="py-2.5 px-3 text-left">Fecha Pago</th>
                      <th className="py-2.5 px-3 text-left">Proveedor</th>
                      <th className="py-2.5 px-3 text-left">Medio / Cuenta</th>
                      <th className="py-2.5 px-3 text-left">Facturas Pagadas</th>
                      <th className="py-2.5 px-4 text-right">Valor Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {egresos.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-neutral-500">
                          No hay comprobantes de egreso en {activeMesNombre}.
                        </td>
                      </tr>
                    ) : (
                      egresos.map((e, idx) => (
                        <tr key={`${e.consecutivo}-${idx}`} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-4 font-mono font-bold text-neutral-900">
                            {e.consecutivo}
                          </td>
                          <td className="py-2.5 px-3">{e.fecha_pago}</td>
                          <td className="py-2.5 px-3 font-medium">{e.proveedor_nombre}</td>
                          <td className="py-2.5 px-3 text-neutral-600">
                            {e.medio_pago} {e.banco_cuenta ? `· ${e.banco_cuenta}` : ''}
                          </td>
                          <td className="py-2.5 px-3 text-neutral-600">{e.facturas_texto}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700">
                            ${formatMoney(e.valor_total)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      <ImportadorMasivoFacturasIAModal
        isOpen={iaOpen}
        onClose={() => setIaOpen(false)}
        onSuccess={() => {
          if (periodoParam) loadMesData(periodoParam);
          loadMeses();
        }}
      />

      <EmitirEgresoMasivoModal
        isOpen={pagoMasivoOpen}
        onClose={() => setPagoMasivoOpen(false)}
        facturas={selectedFacturasList}
        onSuccess={() => {
          if (periodoParam) loadMesData(periodoParam);
          loadMeses();
        }}
      />
    </div>
  );
}

export default function ComprasPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#fafafa] flex items-center justify-center text-[13px] text-neutral-500">
          Cargando Facturas Proveedores...
        </div>
      }
    >
      <ComprasInner />
    </Suspense>
  );
}

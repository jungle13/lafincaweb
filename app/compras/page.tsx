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
  Eye,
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
import ComprasFilterSummaryBar from '@/components/compras/ComprasFilterSummaryBar';
import FacturaQuickViewModal from '@/components/compras/FacturaQuickViewModal';
import InsumoComprasMesView from '@/components/compras/InsumoComprasMesView';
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
  const [selectedInsumo, setSelectedInsumo] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<string>('fecha');
  const [sortAsc, setSortAsc] = useState(false);

  // Expansión en vista categorías / selección múltiple
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});

  // Modales
  const [iaOpen, setIaOpen] = useState(false);
  const [pagoMasivoOpen, setPagoMasivoOpen] = useState(false);
  const [quickViewFactura, setQuickViewFactura] = useState<CompraFacturaGroup | null>(null);

  // Sincronización inicial desde query params (deep links)
  useEffect(() => {
    const viewP = searchParams.get('view');
    const provP = searchParams.get('proveedor');
    const catP = searchParams.get('categoria');
    const estP = searchParams.get('estado');
    const insP = searchParams.get('insumo');
    if (viewP && ['CATEGORIAS', 'FACTURAS', 'PROVEEDOR', 'INSUMO', 'EGRESOS', 'CARTERA'].includes(viewP)) {
      setViewMode(viewP as ComprasViewMode);
    }
    if (provP) setFilterProveedor(provP);
    if (catP) setFilterCategoria(catP);
    if (estP && ['TODOS', 'PENDIENTE', 'PARCIAL', 'PAGADO'].includes(estP)) {
      setFilterEstadoPago(estP as 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO');
    }
    if (insP) {
      setSelectedInsumo(insP);
      setViewMode('INSUMO_DETALLE');
    }
  }, [searchParams]);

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
    const hasLineFilter =
      filterProveedor !== 'TODOS' ||
      filterEstadoPago !== 'TODOS' ||
      Boolean(q) ||
      filterCategoria !== 'TODAS';

    if (!hasLineFilter) return base;

    // Recalcular totales por insumo desde las líneas que cumplen los filtros activos
    const insMap = new Map<
      string,
      {
        nombre_insumo: string;
        categoria: string;
        categoria_principal_nombre: string;
        subcategoria_nombre: string;
        unidad: string;
        cantidad_total: number;
        total_dinero: number;
        ultimo_costo: number;
        ultima_fecha: string;
        num_compras: number;
        proveedores: Set<string>;
      }
    >();

    for (const l of data?.lineas || []) {
      if (filterProveedor !== 'TODOS' && l.proveedor !== filterProveedor) continue;
      if (filterEstadoPago !== 'TODOS' && (l.estado_pago_factura || 'PENDIENTE') !== filterEstadoPago) {
        continue;
      }
      if (
        filterCategoria !== 'TODAS' &&
        l.subcategoria_nombre !== filterCategoria &&
        l.categoria_principal_nombre !== filterCategoria
      ) {
        continue;
      }
      if (q) {
        const hit =
          l.nombre_insumo.toLowerCase().includes(q) ||
          (l.subcategoria_nombre || '').toLowerCase().includes(q) ||
          l.proveedor.toLowerCase().includes(q) ||
          l.numero_factura.toLowerCase().includes(q);
        if (!hit) continue;
      }

      const key = `${l.nombre_insumo.toLowerCase()}__${(l.unidad || 'Und').toLowerCase()}`;
      if (!insMap.has(key)) {
        insMap.set(key, {
          nombre_insumo: l.nombre_insumo,
          categoria: l.subcategoria_nombre || l.categoria,
          categoria_principal_nombre: l.categoria_principal_nombre || 'SIN CATEGORÍA PRINCIPAL',
          subcategoria_nombre: l.subcategoria_nombre || l.categoria,
          unidad: l.unidad || 'Und',
          cantidad_total: 0,
          total_dinero: 0,
          ultimo_costo: l.costo_unitario,
          ultima_fecha: l.fecha,
          num_compras: 0,
          proveedores: new Set(),
        });
      }
      const entry = insMap.get(key)!;
      entry.cantidad_total += Number(l.cantidad || 0);
      entry.total_dinero += Number(l.valor_compra || 0);
      entry.num_compras += 1;
      entry.proveedores.add(l.proveedor);
      if (l.fecha >= entry.ultima_fecha) {
        entry.ultima_fecha = l.fecha;
        entry.ultimo_costo = l.costo_unitario;
      }
    }

    return Array.from(insMap.values())
      .map((e) => ({
        nombre_insumo: e.nombre_insumo,
        categoria: e.categoria,
        categoria_principal_nombre: e.categoria_principal_nombre,
        subcategoria_nombre: e.subcategoria_nombre,
        unidad: e.unidad,
        cantidad_total: e.cantidad_total,
        costo_promedio: e.cantidad_total > 0 ? Math.round(e.total_dinero / e.cantidad_total) : e.ultimo_costo,
        ultimo_costo: e.ultimo_costo,
        total_dinero: e.total_dinero,
        num_compras: e.num_compras,
        proveedores: Array.from(e.proveedores),
        ultima_fecha: e.ultima_fecha,
      }))
      .sort((a, b) => b.total_dinero - a.total_dinero);
  }, [data, searchQuery, filterCategoria, filterProveedor, filterEstadoPago]);

  const filteredCategorias = useMemo(() => {
    const base = data?.porCategoriaPrincipal || [];
    const q = searchQuery.trim().toLowerCase();
    const facturaRatioMap = new Map<string, number>();
    for (const f of data?.facturas || []) {
      const ratio = f.valor_total > 0 ? f.valor_pagado / f.valor_total : f.estado_pago === 'PAGADO' ? 1 : 0;
      facturaRatioMap.set(f.id, ratio);
    }

    // Si no hay filtros de proveedor, estado o búsqueda, usar resumen pre-calculado filtrando categoría
    if (filterProveedor === 'TODOS' && filterEstadoPago === 'TODOS' && !q) {
      if (filterCategoria === 'TODAS') return base;
      return base
        .map((cp) => {
          if (cp.categoria_principal_nombre === filterCategoria) return cp;
          const subs = cp.subcategorias.filter((s) => s.subcategoria_nombre === filterCategoria);
          const total_causado = subs.reduce((a, s) => a + s.total_causado, 0);
          const total_pagado = subs.reduce((a, s) => a + s.total_pagado, 0);
          return {
            ...cp,
            num_items: subs.reduce((a, s) => a + s.num_items, 0),
            total_causado,
            total_pagado,
            saldo_pendiente: Math.max(0, total_causado - total_pagado),
            subcategorias: subs,
          };
        })
        .filter((cp) => cp.subcategorias.length > 0);
    }

    // Recalcular categorías en vivo según proveedor / estado / búsqueda
    const prinMap = new Map<
      string,
      {
        categoria_principal_id: string | null;
        categoria_principal_nombre: string;
        orden_visual: number;
        total_causado: number;
        total_pagado: number;
        num_items: number;
        subs: Map<
          string,
          {
            subcategoria_id: string | null;
            subcategoria_nombre: string;
            num_items: number;
            total_causado: number;
            total_pagado: number;
            saldo_pendiente: number;
            items: NonNullable<ComprasResponse['lineas']>;
          }
        >;
      }
    >();

    for (const l of data?.lineas || []) {
      if (filterProveedor !== 'TODOS' && l.proveedor !== filterProveedor) continue;
      if (filterEstadoPago !== 'TODOS' && (l.estado_pago_factura || 'PENDIENTE') !== filterEstadoPago) {
        continue;
      }
      const pNombre = l.categoria_principal_nombre || 'SIN CATEGORÍA PRINCIPAL';
      const sNombre = l.subcategoria_nombre || l.categoria || 'Sin Subcategoría';
      if (filterCategoria !== 'TODAS' && sNombre !== filterCategoria && pNombre !== filterCategoria) {
        continue;
      }
      if (q) {
        const hit =
          sNombre.toLowerCase().includes(q) ||
          pNombre.toLowerCase().includes(q) ||
          l.nombre_insumo.toLowerCase().includes(q) ||
          l.proveedor.toLowerCase().includes(q);
        if (!hit) continue;
      }

      if (!prinMap.has(pNombre)) {
        const meta = base.find((b) => b.categoria_principal_nombre === pNombre);
        prinMap.set(pNombre, {
          categoria_principal_id: l.categoria_principal_id || null,
          categoria_principal_nombre: pNombre,
          orden_visual: meta?.orden_visual ?? 500,
          total_causado: 0,
          total_pagado: 0,
          num_items: 0,
          subs: new Map(),
        });
      }
      const pEntry = prinMap.get(pNombre)!;
      const pagadoItem = Math.round(l.valor_compra * (facturaRatioMap.get(l.compra_id) ?? 0));
      pEntry.total_causado += l.valor_compra;
      pEntry.total_pagado += pagadoItem;
      pEntry.num_items += 1;

      if (!pEntry.subs.has(sNombre)) {
        pEntry.subs.set(sNombre, {
          subcategoria_id: l.subcategoria_id || null,
          subcategoria_nombre: sNombre,
          num_items: 0,
          total_causado: 0,
          total_pagado: 0,
          saldo_pendiente: 0,
          items: [],
        });
      }
      const sEntry = pEntry.subs.get(sNombre)!;
      sEntry.num_items += 1;
      sEntry.total_causado += l.valor_compra;
      sEntry.total_pagado += pagadoItem;
      sEntry.saldo_pendiente = Math.max(0, sEntry.total_causado - sEntry.total_pagado);
      sEntry.items.push(l);
    }

    return Array.from(prinMap.values())
      .map((p) => ({
        categoria_principal_id: p.categoria_principal_id,
        categoria_principal_nombre: p.categoria_principal_nombre,
        orden_visual: p.orden_visual,
        total_causado: p.total_causado,
        total_pagado: p.total_pagado,
        saldo_pendiente: Math.max(0, p.total_causado - p.total_pagado),
        num_items: p.num_items,
        subcategorias: Array.from(p.subs.values()).sort((a, b) => b.total_causado - a.total_causado),
      }))
      .sort((a, b) => a.orden_visual - b.orden_visual);
  }, [data, searchQuery, filterCategoria, filterProveedor, filterEstadoPago]);

  const filteredProveedores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.porProveedor || []).filter(
      (p) =>
        (filterProveedor === 'TODOS' || p.proveedor === filterProveedor) &&
        (!q || p.proveedor.toLowerCase().includes(q))
    );
  }, [data, filterProveedor, searchQuery]);

  const filteredEgresos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return egresos.filter((e) => {
      if (filterProveedor !== 'TODOS' && e.proveedor_nombre !== filterProveedor) return false;
      if (q) {
        const hit =
          e.consecutivo.toLowerCase().includes(q) ||
          e.proveedor_nombre.toLowerCase().includes(q) ||
          e.facturas_texto.toLowerCase().includes(q) ||
          e.medio_pago.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [egresos, filterProveedor, searchQuery]);

  const filteredInsumoDetalleLineas = useMemo(() => {
    if (!selectedInsumo) return [];
    const target = selectedInsumo.toLowerCase();
    const q = searchQuery.trim().toLowerCase();
    return (data?.lineas || []).filter((l) => {
      if (l.nombre_insumo.toLowerCase() !== target) return false;
      if (filterProveedor !== 'TODOS' && l.proveedor !== filterProveedor) return false;
      if (filterEstadoPago !== 'TODOS' && (l.estado_pago_factura || 'PENDIENTE') !== filterEstadoPago) {
        return false;
      }
      if (
        filterCategoria !== 'TODAS' &&
        l.subcategoria_nombre !== filterCategoria &&
        l.categoria_principal_nombre !== filterCategoria
      ) {
        return false;
      }
      if (q) {
        const hit =
          l.numero_factura.toLowerCase().includes(q) ||
          l.proveedor.toLowerCase().includes(q) ||
          (l.detalle || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [data, selectedInsumo, filterProveedor, filterEstadoPago, filterCategoria, searchQuery]);

  const hasActiveFilter =
    Boolean(searchQuery.trim()) ||
    filterCategoria !== 'TODAS' ||
    filterProveedor !== 'TODOS' ||
    filterEstadoPago !== 'TODOS' ||
    viewMode === 'CARTERA' ||
    viewMode === 'INSUMO_DETALLE';

  // Totales dinámicos según la vista y los filtros aplicados
  const activeTotals = useMemo(() => {
    if (viewMode === 'FACTURAS' || viewMode === 'CARTERA') {
      const causado = filteredFacturas.reduce((a, f) => a + f.valor_total, 0);
      const pagado = filteredFacturas.reduce((a, f) => a + f.valor_pagado, 0);
      const pendiente = filteredFacturas.reduce((a, f) => a + f.saldo_pendiente, 0);
      return {
        countLabel: `${filteredFacturas.length} factura(s)`,
        causado,
        pagado,
        pendiente,
        showPago: true,
      };
    }
    if (viewMode === 'PROVEEDOR') {
      const causado = filteredProveedores.reduce((a, p) => a + p.total_causado, 0);
      const pagado = filteredProveedores.reduce((a, p) => a + p.total_pagado, 0);
      const pendiente = filteredProveedores.reduce((a, p) => a + p.saldo_pendiente, 0);
      return {
        countLabel: `${filteredProveedores.length} proveedor(es)`,
        causado,
        pagado,
        pendiente,
        showPago: true,
      };
    }
    if (viewMode === 'INSUMO') {
      const causado = filteredInsumos.reduce((a, i) => a + i.total_dinero, 0);
      return {
        countLabel: `${filteredInsumos.length} insumo(s)`,
        causado,
        pagado: null,
        pendiente: null,
        showPago: false,
      };
    }
    if (viewMode === 'INSUMO_DETALLE') {
      const causado = filteredInsumoDetalleLineas.reduce((a, l) => a + Number(l.valor_compra || 0), 0);
      return {
        countLabel: `${filteredInsumoDetalleLineas.length} compra(s)`,
        causado,
        pagado: null,
        pendiente: null,
        showPago: false,
      };
    }
    if (viewMode === 'EGRESOS') {
      const causado = filteredEgresos.reduce((a, e) => a + e.valor_total, 0);
      return {
        countLabel: `${filteredEgresos.length} comprobante(s)`,
        causado,
        pagado: null,
        pendiente: null,
        showPago: false,
      };
    }
    // CATEGORIAS
    const causado = filteredCategorias.reduce((a, c) => a + c.total_causado, 0);
    const pagado = filteredCategorias.reduce((a, c) => a + c.total_pagado, 0);
    const pendiente = filteredCategorias.reduce((a, c) => a + c.saldo_pendiente, 0);
    const totalSubs = filteredCategorias.reduce((a, c) => a + c.subcategorias.length, 0);
    return {
      countLabel: `${totalSubs} subcategoría(s)`,
      causado,
      pagado,
      pendiente,
      showPago: true,
    };
  }, [
    viewMode,
    filteredFacturas,
    filteredProveedores,
    filteredInsumos,
    filteredInsumoDetalleLineas,
    filteredEgresos,
    filteredCategorias,
  ]);

  const handleDrillProveedor = useCallback((proveedor: string) => {
    setFilterProveedor(proveedor);
    setSelectedInsumo(null);
    setViewMode('FACTURAS');
  }, []);

  const handleDrillCategoria = useCallback((catOrSub: string) => {
    setFilterCategoria(catOrSub);
    setSelectedInsumo(null);
    setViewMode('INSUMO');
  }, []);

  const handleDrillInsumo = useCallback((insumoNombre: string) => {
    setSelectedInsumo(insumoNombre);
    setViewMode('INSUMO_DETALLE');
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setSearchQuery('');
    setFilterCategoria('TODAS');
    setFilterProveedor('TODOS');
    setFilterEstadoPago('TODOS');
    if (viewMode === 'INSUMO_DETALLE') {
      setSelectedInsumo(null);
      setViewMode('INSUMO');
    }
  }, [viewMode]);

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

          {/* KPIs compactos (reactivos al filtro activo) */}
          {data && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">
                  {hasActiveFilter ? 'Filtrado: ' : 'Causado: '}
                </span>
                <b className="font-mono text-neutral-900">
                  ${formatMoney(hasActiveFilter ? activeTotals.causado : data.kpis.totalDinero)}
                </b>
              </div>
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">Pagado: </span>
                <b className="font-mono text-emerald-700">
                  $
                  {formatMoney(
                    hasActiveFilter && activeTotals.pagado !== null
                      ? activeTotals.pagado
                      : data.kpis.totalPagado
                  )}
                </b>
              </div>
              <div className="px-3 py-1.5 bg-white border border-neutral-200">
                <span className="text-neutral-500">Por Pagar: </span>
                <b className="font-mono text-amber-700">
                  $
                  {formatMoney(
                    hasActiveFilter && activeTotals.pendiente !== null
                      ? activeTotals.pendiente
                      : data.kpis.saldoPendiente
                  )}
                </b>
              </div>
            </div>
          )}
        </div>

        {/* Cinta Ribbon Colapsable */}
        <ComprasRibbonToolbar
          viewMode={viewMode === 'INSUMO_DETALLE' ? 'INSUMO' : viewMode}
          onChangeViewMode={(nextView) => {
            setSelectedInsumo(null);
            setViewMode(nextView);
          }}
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
            <ComprasFilterSummaryBar
              searchQuery={searchQuery}
              filterCategoria={filterCategoria}
              filterProveedor={filterProveedor}
              filterEstadoPago={filterEstadoPago}
              selectedInsumo={viewMode === 'INSUMO_DETALLE' ? selectedInsumo : null}
              onlyCartera={viewMode === 'CARTERA'}
              countLabel={activeTotals.countLabel}
              totalCausado={activeTotals.causado}
              totalPagado={activeTotals.pagado}
              saldoPendiente={activeTotals.pendiente}
              onClearSearch={() => setSearchQuery('')}
              onClearCategoria={() => setFilterCategoria('TODAS')}
              onClearProveedor={() => setFilterProveedor('TODOS')}
              onClearEstadoPago={() => setFilterEstadoPago('TODOS')}
              onClearInsumo={() => {
                setSelectedInsumo(null);
                setViewMode('INSUMO');
              }}
              onClearAll={handleClearAllFilters}
            />

            {/* VISTA 1: POR CATEGORÍAS Y SUBCATEGORÍAS */}
            {viewMode === 'CATEGORIAS' && (
              <div className="space-y-3">
                {filteredCategorias.length === 0 ? (
                  <div className="bg-white border border-neutral-200 p-8 text-center text-[13px] text-neutral-500">
                    No hay registros para los filtros seleccionados.
                  </div>
                ) : (
                  <>
                    {filteredCategorias.map((cp) => {
                      const isOpen = expandedKeys[cp.categoria_principal_nombre] ?? true;
                      return (
                        <div key={cp.categoria_principal_nombre} className="bg-white border border-neutral-200">
                          <div className="w-full px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedKeys((p) => ({
                                    ...p,
                                    [cp.categoria_principal_nombre]: !isOpen,
                                  }))
                                }
                                className="p-0.5 text-neutral-500 hover:text-neutral-900 cursor-pointer"
                                title={isOpen ? 'Contraer' : 'Expandir'}
                              >
                                {isOpen ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDrillCategoria(cp.categoria_principal_nombre)}
                                className="text-[13px] font-bold text-neutral-900 hover:text-sky-700 hover:underline cursor-pointer text-left"
                                title="Ver todos los insumos de esta categoría"
                              >
                                {cp.categoria_principal_nombre}
                              </button>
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
                          </div>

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
                                      <td className="py-2 px-4 font-medium">
                                        <button
                                          type="button"
                                          onClick={() => handleDrillCategoria(sub.subcategoria_nombre)}
                                          className="text-neutral-800 hover:text-sky-700 hover:underline font-semibold cursor-pointer text-left"
                                          title="Ver insumos comprados de esta categoría"
                                        >
                                          {sub.subcategoria_nombre}
                                        </button>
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
                    })}

                    <div className="bg-white border border-neutral-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-bold">
                      <span className="text-neutral-700">Total Categorías Mostradas:</span>
                      <div className="flex items-center gap-4 font-mono">
                        <span className="text-neutral-950">Causado: ${formatMoney(activeTotals.causado)}</span>
                        <span className="text-emerald-700">Pagado: ${formatMoney(activeTotals.pagado ?? 0)}</span>
                        <span className="text-amber-700">Por Pagar: ${formatMoney(activeTotals.pendiente ?? 0)}</span>
                      </div>
                    </div>
                  </>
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
                          <td className="py-2 px-3 font-semibold text-neutral-900">
                            <button
                              type="button"
                              onClick={() => setQuickViewFactura(f)}
                              className="text-left text-neutral-900 underline decoration-neutral-300 hover:text-sky-700 hover:decoration-sky-600 cursor-pointer"
                              title="Vista rápida de factura e insumos"
                            >
                              {f.numero_factura}
                            </button>
                          </td>
                        )}
                        {isColVisible('proveedor') && (
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() => handleDrillProveedor(f.proveedor)}
                              className="text-left hover:text-sky-700 hover:underline cursor-pointer"
                              title="Filtrar todas las facturas de este proveedor"
                            >
                              {f.proveedor}
                            </button>
                          </td>
                        )}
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
                              href={`/compras/${f.id}?periodo=${encodeURIComponent(periodoParam)}`}
                              className="p-1 text-neutral-500 hover:text-sky-700"
                              title="Ver factura"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              href={`/compras/${f.id}/editar?periodo=${encodeURIComponent(periodoParam)}`}
                              className="p-1 text-neutral-500 hover:text-neutral-900"
                              title="Editar"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleDeleteFactura(f)}
                              className="p-1 text-neutral-400 hover:text-rose-600 cursor-pointer"
                              title="Eliminar"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {filteredFacturas.length > 0 && (
                    <tfoot>
                      <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                        <td
                          colSpan={
                            1 +
                            (isColVisible('fecha') ? 1 : 0) +
                            (isColVisible('doc_soporte') ? 1 : 0) +
                            (isColVisible('numero_factura') ? 1 : 0) +
                            (isColVisible('proveedor') ? 1 : 0) +
                            (isColVisible('clasificacion') ? 1 : 0)
                          }
                          className="py-2.5 px-3 text-right text-neutral-700"
                        >
                          Totales ({filteredFacturas.length} facturas):
                        </td>
                        {isColVisible('valor_total') && (
                          <td className="py-2.5 px-3 text-right font-mono text-neutral-950">
                            ${formatMoney(activeTotals.causado)}
                          </td>
                        )}
                        {isColVisible('valor_pagado') && (
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                            ${formatMoney(activeTotals.pagado ?? 0)}
                          </td>
                        )}
                        {isColVisible('saldo_pendiente') && (
                          <td className="py-2.5 px-3 text-right font-mono text-amber-700">
                            ${formatMoney(activeTotals.pendiente ?? 0)}
                          </td>
                        )}
                        {isColVisible('estado_pago') && <td />}
                        <td />
                      </tr>
                    </tfoot>
                  )}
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
                    {filteredProveedores.map((p) => (
                      <tr key={p.proveedor} className="hover:bg-neutral-50">
                        <td className="py-2.5 px-4 font-semibold">
                          <button
                            type="button"
                            onClick={() => handleDrillProveedor(p.proveedor)}
                            className="text-left text-neutral-900 hover:text-sky-700 hover:underline cursor-pointer"
                            title="Ver facturas de este proveedor"
                          >
                            {p.proveedor}
                          </button>
                        </td>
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
                  {filteredProveedores.length > 0 && (
                    <tfoot>
                      <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                        <td className="py-2.5 px-4 text-right text-neutral-700">
                          Totales ({filteredProveedores.length} proveedores):
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          {filteredProveedores.reduce((a, p) => a + p.num_facturas, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-neutral-950">
                          ${formatMoney(activeTotals.causado)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                          ${formatMoney(activeTotals.pagado ?? 0)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-amber-700">
                          ${formatMoney(activeTotals.pendiente ?? 0)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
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
                        <td className="py-2.5 px-4 font-semibold">
                          <button
                            type="button"
                            onClick={() => handleDrillInsumo(i.nombre_insumo)}
                            className="text-left text-neutral-900 hover:text-sky-700 hover:underline cursor-pointer"
                            title="Ver todas las compras de este insumo en el mes"
                          >
                            {i.nombre_insumo}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600">
                          <button
                            type="button"
                            onClick={() => handleDrillCategoria(i.subcategoria_nombre)}
                            className="hover:text-sky-700 hover:underline cursor-pointer"
                          >
                            {i.subcategoria_nombre}
                          </button>
                        </td>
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
                  {filteredInsumos.length > 0 && (
                    <tfoot>
                      <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                        <td colSpan={6} className="py-2.5 px-4 text-right text-neutral-700">
                          Total Insumos Filtrados ({filteredInsumos.length}):
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-neutral-950">
                          ${formatMoney(activeTotals.causado)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}

            {/* VISTA 4B: HISTORIAL DE COMPRAS DEL INSUMO EN EL MES */}
            {viewMode === 'INSUMO_DETALLE' && selectedInsumo && (
              <InsumoComprasMesView
                insumoNombre={selectedInsumo}
                mesNombre={activeMesNombre}
                periodoId={periodoParam}
                lineas={filteredInsumoDetalleLineas}
                onBack={() => {
                  setSelectedInsumo(null);
                  setViewMode('INSUMO');
                }}
                onSelectProveedor={handleDrillProveedor}
              />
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
                    {filteredEgresos.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-neutral-500">
                          No hay comprobantes de egreso en {activeMesNombre} con los filtros actuales.
                        </td>
                      </tr>
                    ) : (
                      filteredEgresos.map((e, idx) => (
                        <tr key={`${e.consecutivo}-${idx}`} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-4 font-mono font-bold text-neutral-900">
                            {e.consecutivo}
                          </td>
                          <td className="py-2.5 px-3">{e.fecha_pago}</td>
                          <td className="py-2.5 px-3 font-medium">
                            <button
                              type="button"
                              onClick={() => handleDrillProveedor(e.proveedor_nombre)}
                              className="text-left hover:text-sky-700 hover:underline cursor-pointer"
                            >
                              {e.proveedor_nombre}
                            </button>
                          </td>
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
                  {filteredEgresos.length > 0 && (
                    <tfoot>
                      <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                        <td colSpan={5} className="py-2.5 px-4 text-right text-neutral-700">
                          Total Egresos ({filteredEgresos.length}):
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-700">
                          ${formatMoney(activeTotals.causado)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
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

      <FacturaQuickViewModal
        factura={quickViewFactura}
        periodoId={periodoParam}
        onClose={() => setQuickViewFactura(null)}
        onSelectProveedor={handleDrillProveedor}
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

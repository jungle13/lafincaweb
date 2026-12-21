'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { 
  Beef, 
  Search, 
  Plus, 
  Edit2, 
  Trash2, 
  Save, 
  X, 
  Loader2, 
  HelpCircle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  FileDown,
  UtensilsCrossed,
  BookOpen
} from 'lucide-react';
import Modal from '@/components/ui/Modal';
import ExportCatalogoPdfModal from '@/components/catalogo/ExportCatalogoPdfModal';
import SubcategoriaQuickPicker from '@/components/contabilidad/SubcategoriaQuickPicker';
import { posFetch } from '@/lib/posApiClient';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';
import { formatMoney, normalizeStr } from '@/lib/formatters';
import { getCachedData, setCachedData, invalidateCache } from '@/lib/dataCache';
import { usePersistedState } from '@/lib/usePersistedState';
import {
  MEDIDA_SISTEMA_OPTIONS,
  PRESENTACION_COMPRA_OPTIONS,
  TIPO_CONTROL_INVENTARIO_OPTIONS,
  getDefaultBaseUnitFromMedida,
} from '@/lib/inventoryConversionEngine';
import type {
  MedidaSistema,
  PresentacionCompra,
  TipoControlInventario,
} from '@/types/categorias';

const CACHE_KEY = 'catalogo_insumos_list';

export type TipoMedida = MedidaSistema;

export interface CatalogoInsumo {
  id: string;
  codigo: string;
  nombre: string;
  categoria: string;
  subcategoria_id?: string | null;
  subcategoria_concepto?: string | null;
  unidad_medida: string;
  tipo_medida: TipoMedida;
  medida_sistema?: MedidaSistema;
  presentacion_compra?: PresentacionCompra;
  unidades_por_presentacion?: number;
  tipo_control_inventario?: TipoControlInventario;
  costo_unitario_base?: number;
  stock_actual_base?: number;
  stock_minimo_base?: number;
  peso_estandar_porcion_kg: number;
  costo_unitario_kg: number;
  stock_minimo_kg: number;
  es_carne: boolean;
  activo: boolean;
  observaciones?: string;
  productos_pos_vinculados?: Array<{ id: string; nombre: string }>;
}

type SortField = 
  | 'codigo'
  | 'nombre'
  | 'categoria'
  | 'unidad_medida'
  | 'tipo_medida'
  | 'peso_estandar_porcion_kg'
  | 'rendimiento'
  | 'costo_unitario_kg'
  | 'stock_minimo_kg';

export default function CatalogoPage() {
  const cached = getCachedData<CatalogoInsumo[]>(CACHE_KEY);
  const [insumos, setInsumos] = useState<CatalogoInsumo[]>(() => cached || []);
  const [loading, setLoading] = useState(!cached);
  const [searchQuery, setSearchQuery] = usePersistedState<string>('catalogo_search_query', '');
  const [selectedCat, setSelectedCat] = usePersistedState<string>('catalogo_selected_cat', 'ALL');

  // Sorting
  const [sortField, setSortField] = usePersistedState<SortField>('catalogo_sort_field', 'nombre');
  const [sortAsc, setSortAsc] = usePersistedState<boolean>('catalogo_sort_asc', true);

  // Modals & Form
  const [modalMode, setModalMode] = useState<'CREATE' | 'EDIT' | null>(null);
  const [selectedItem, setSelectedItem] = useState<CatalogoInsumo | null>(null);
  const [saving, setSaving] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Form State
  const [formCodigo, setFormCodigo] = useState('');
  const [formNombre, setFormNombre] = useState('');
  const [formCategoria, setFormCategoria] = useState('');
  const [formSubcategoriaId, setFormSubcategoriaId] = useState<string | null>(null);
  const [formSubcategoriaNombre, setFormSubcategoriaNombre] = useState<string | null>(null);
  const [hierarchyOptions, setHierarchyOptions] = useState<HierarchyFlatOption[]>([]);
  const [productosPos, setProductosPos] = useState<Array<{ id: string; nombre: string; insumo_id?: string | null }>>([]);
  const [formUnidad, setFormUnidad] = useState('Kg');
  const [formTipoMedida, setFormTipoMedida] = useState<TipoMedida>('KGS_Y_UNIDADES');
  const [formPresentacionCompra, setFormPresentacionCompra] = useState<PresentacionCompra>('UNIDAD');
  const [formUnidadesPorPresentacion, setFormUnidadesPorPresentacion] = useState('1');
  const [formTipoControlInventario, setFormTipoControlInventario] = useState<TipoControlInventario>('SOLO_COSTO');
  const [formProductoPosId, setFormProductoPosId] = useState<string>('');
  const [formPesoGramos, setFormPesoGramos] = useState('333');
  const [formCostoUnitario, setFormCostoUnitario] = useState('');
  const [formStockMinimo, setFormStockMinimo] = useState('');
  const [formEsCarne, setFormEsCarne] = useState(false);
  const [formObservaciones, setFormObservaciones] = useState('');

  const loadCatalogo = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const [res, catRes, posRes] = await Promise.all([
        posFetch(`/api/catalogo?fresh=1&t=${Date.now()}`, { cache: 'no-store' }),
        posFetch('/api/contabilidad/categorias', { cache: 'no-store' }),
        posFetch('/api/productos-venta', { cache: 'no-store' }),
      ]);
      const data = await res.json();
      if (data.data) {
        setInsumos(data.data);
        setCachedData(CACHE_KEY, data.data);
      }
      const catJson = await catRes.json();
      if (catJson?.flatOptions) {
        setHierarchyOptions(catJson.flatOptions);
      }
      const posJson = await posRes.json();
      if (Array.isArray(posJson?.data)) {
        setProductosPos(posJson.data);
      }
    } catch (e) {
      console.error('Error cargando catalogo:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalogo(Boolean(cached));
  }, []);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const filteredInsumos = useMemo(() => {
    const cleanSearch = normalizeStr(searchQuery);
    return insumos.filter((item) => {
      if (selectedCat === 'CARNES' && !item.es_carne) return false;
      if (selectedCat !== 'ALL' && selectedCat !== 'CARNES') {
        const subName = normalizeStr(item.subcategoria_concepto || item.categoria || '');
        if (subName !== normalizeStr(selectedCat)) return false;
      }

      if (!cleanSearch) return true;
      const name = normalizeStr(item.nombre);
      const code = normalizeStr(item.codigo || '');
      return name.includes(cleanSearch) || code.includes(cleanSearch);
    });
  }, [insumos, selectedCat, searchQuery]);

  const sortedInsumos = useMemo(() => {
    return [...filteredInsumos].sort((a, b) => {
      let valA: any = a[sortField as keyof CatalogoInsumo];
      let valB: any = b[sortField as keyof CatalogoInsumo];

      if (sortField === 'rendimiento') {
        valA = a.peso_estandar_porcion_kg > 0 ? 1 / a.peso_estandar_porcion_kg : 0;
        valB = b.peso_estandar_porcion_kg > 0 ? 1 / b.peso_estandar_porcion_kg : 0;
      }

      if (typeof valA === 'string') {
        valA = valA.toLowerCase();
        valB = (valB || '').toLowerCase();
        return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }

      valA = Number(valA) || 0;
      valB = Number(valB) || 0;
      return sortAsc ? valA - valB : valB - valA;
    });
  }, [filteredInsumos, sortField, sortAsc]);

  const totalInsumos = insumos.length;
  const totalCarnes = insumos.filter((i) => i.es_carne).length;

  const linkedInsumoIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of productosPos) {
      if (p.insumo_id) set.add(p.insumo_id);
    }
    return set;
  }, [productosPos]);

  // Conteo dinámico estandarizado por cada subcategoría activa
  const dynamicSubcategoryTabs = useMemo(() => {
    const countMap = new Map<string, { label: string; count: number }>();
    for (const item of insumos) {
      const label = (item.subcategoria_concepto || item.categoria || 'Sin Subcategoría').trim();
      const key = normalizeStr(label);
      const curr = countMap.get(key);
      if (curr) curr.count += 1;
      else countMap.set(key, { label, count: 1 });
    }
    return Array.from(countMap.values()).sort((a, b) => a.label.localeCompare(b.label, 'es'));
  }, [insumos]);

  // Sincronizar automáticamente unidad base según la Medida en Sistema (4 unidades)
  const handleTipoMedidaChange = (t: TipoMedida) => {
    setFormTipoMedida(t);
    setFormUnidad(getDefaultBaseUnitFromMedida(t));
    if (t === 'UNIDADES' || t === 'PAQUETES' || t === 'KGS') {
      setFormEsCarne(false);
    } else if (t === 'KGS_Y_UNIDADES') {
      setFormEsCarne(true);
      if (!formPesoGramos || parseFloat(formPesoGramos) <= 0) {
        setFormPesoGramos('333');
      }
    }
  };

  const handleSubcategoriaSelect = (opt: HierarchyFlatOption) => {
    setFormSubcategoriaId(opt.subcategoria_id);
    setFormSubcategoriaNombre(opt.subcategoria_nombre);
    setFormCategoria(opt.subcategoria_nombre);
    if (opt.medida_sistema_sugerida) {
      handleTipoMedidaChange(opt.medida_sistema_sugerida);
    }
    if (opt.tipo_control_inventario_sugerido) {
      setFormTipoControlInventario(opt.tipo_control_inventario_sugerido);
    }
  };

  const openCreateModal = () => {
    setSelectedItem(null);
    const nextNum = totalInsumos + 1;
    setFormCodigo(`INS-${String(nextNum).padStart(3, '0')}`);
    setFormNombre('');
    const defaultOpt = hierarchyOptions.find((o) => o.activa && o.aplica_factura_proveedor) || hierarchyOptions[0];
    setFormCategoria(defaultOpt?.subcategoria_nombre || '');
    setFormSubcategoriaId(defaultOpt?.subcategoria_id || null);
    setFormSubcategoriaNombre(defaultOpt?.subcategoria_nombre || null);
    const sugMedida = defaultOpt?.medida_sistema_sugerida || 'UNIDADES';
    setFormTipoMedida(sugMedida);
    setFormUnidad(getDefaultBaseUnitFromMedida(sugMedida));
    setFormPresentacionCompra('UNIDAD');
    setFormUnidadesPorPresentacion('1');
    setFormTipoControlInventario(defaultOpt?.tipo_control_inventario_sugerido || 'SOLO_COSTO');
    setFormProductoPosId('');
    setFormPesoGramos('333');
    setFormCostoUnitario('0');
    setFormStockMinimo('5');
    setFormEsCarne(sugMedida === 'KGS_Y_UNIDADES');
    setFormObservaciones('');
    setModalMode('CREATE');
  };

  const openEditModal = (item: CatalogoInsumo) => {
    setSelectedItem(item);
    setFormCodigo(item.codigo || '');
    setFormNombre(item.nombre);
    setFormCategoria(item.subcategoria_concepto || item.categoria || '');
    setFormSubcategoriaId(item.subcategoria_id || null);
    setFormSubcategoriaNombre(item.subcategoria_concepto || item.categoria || null);
    const m = (item.medida_sistema || item.tipo_medida || 'UNIDADES') as TipoMedida;
    setFormTipoMedida(m);
    setFormUnidad(item.unidad_medida || getDefaultBaseUnitFromMedida(m));
    setFormPresentacionCompra(item.presentacion_compra || 'UNIDAD');
    setFormUnidadesPorPresentacion(String(item.unidades_por_presentacion || 1));
    setFormTipoControlInventario(item.tipo_control_inventario || 'SOLO_COSTO');
    setFormProductoPosId(item.productos_pos_vinculados?.[0]?.id || '');
    const pesoKg = item.peso_estandar_porcion_kg || 0;
    setFormPesoGramos(pesoKg > 0 ? String(Math.round(pesoKg * 1000)) : '333');
    setFormCostoUnitario(String(item.costo_unitario_base ?? item.costo_unitario_kg ?? 0));
    setFormStockMinimo(String(item.stock_minimo_base ?? item.stock_minimo_kg ?? 0));
    setFormEsCarne(item.es_carne);
    setFormObservaciones(item.observaciones || '');
    setModalMode('EDIT');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formNombre.trim()) return alert('El nombre es obligatorio.');
    if (!formSubcategoriaId) return alert('Debes seleccionar una Subcategoría del sistema.');

    setSaving(true);
    try {
      const pesoKg = formTipoMedida === 'KGS_Y_UNIDADES' ? (parseFloat(formPesoGramos) || 333) / 1000 : 0;
      const unitsPerPres = Math.max(0.0001, parseFloat(formUnidadesPorPresentacion) || 1);
      const costoBase = parseFloat(formCostoUnitario) || 0;
      const stockMin = parseFloat(formStockMinimo) || 0;

      const payload = {
        id: selectedItem?.id,
        codigo: formCodigo.trim(),
        nombre: formNombre.trim(),
        categoria: formSubcategoriaNombre || formCategoria,
        subcategoria_id: formSubcategoriaId,
        subcategoria_concepto: formSubcategoriaNombre,
        unidad_medida: formUnidad,
        tipo_medida: formTipoMedida,
        medida_sistema: formTipoMedida,
        presentacion_compra: formPresentacionCompra,
        unidades_por_presentacion: unitsPerPres,
        tipo_control_inventario: formTipoControlInventario,
        producto_pos_id: formTipoControlInventario === 'KARDEX_POS' ? (formProductoPosId || null) : null,
        peso_estandar_porcion_kg: Number(pesoKg.toFixed(3)),
        costo_unitario_kg: costoBase,
        costo_unitario_base: costoBase,
        stock_minimo_kg: stockMin,
        stock_minimo_base: stockMin,
        es_carne: formTipoMedida === 'KGS_Y_UNIDADES' && formEsCarne,
        activo: true,
        observaciones: formObservaciones.trim(),
      };

      const method = modalMode === 'CREATE' ? 'POST' : 'PUT';
      const res = await posFetch('/api/catalogo', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Error al guardar insumo');

      setModalMode(null);
      invalidateCache(CACHE_KEY);
      invalidateCache(CACHE_KEY);
      await loadCatalogo();
      // Notificar a otras pestañas/pantallas (ej. Costeo Diario / Input Inteligente) para sincronización automática
      try {
        localStorage.setItem('catalogo_insumos_updated', Date.now().toString());
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('catalogo_sync_channel');
          ch.postMessage('reload');
          ch.close();
        }
      } catch (e) {}
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: CatalogoInsumo) => {
    if (!confirm(`¿Estás seguro de eliminar "${item.nombre}" del catálogo?`)) return;

    try {
      const res = await posFetch(`/api/catalogo?id=${item.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Error al eliminar');

      invalidateCache(CACHE_KEY);
      await loadCatalogo();
      // Notificar a otras pestañas/pantallas para sincronización automática
      try {
        localStorage.setItem('catalogo_insumos_updated', Date.now().toString());
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('catalogo_sync_channel');
          ch.postMessage('reload');
          ch.close();
        }
      } catch (e) {}
    } catch (err: any) {
      alert(err.message);
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 opacity-40 group-hover:opacity-100" />;
    }
    return sortAsc ? (
      <ArrowUp className="w-3 h-3 text-slate-900 font-bold" />
    ) : (
      <ArrowDown className="w-3 h-3 text-slate-900 font-bold" />
    );
  };

  // Cálculo en vivo de rendimiento teórico
  const liveRendimiento = useMemo(() => {
    const grams = parseFloat(formPesoGramos);
    if (!isNaN(grams) && grams > 0) {
      return (1000 / grams).toFixed(2);
    }
    return '0.00';
  }, [formPesoGramos]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-slate-400">
        <Loader2 className="w-7 h-7 animate-spin text-slate-600" />
        <p className="text-xs font-normal">Cargando Catálogo de Carnes e Insumos...</p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-3 font-normal animate-fade-in text-xs">
      {/* Barra superior contigua de navegación del Catálogo */}
      <nav
        aria-label="Navegación de Catálogo"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-slate-100/90 border border-slate-200 rounded-xl p-1"
      >
        <Link
          href="/productos-venta"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap text-slate-600 hover:text-slate-900 hover:bg-white transition-colors flex items-center gap-1.5"
        >
          <UtensilsCrossed className="w-3.5 h-3.5" />
          <span>Productos para la Venta</span>
        </Link>
        <Link
          href="/catalogo"
          className="px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap bg-slate-900 text-white shadow-2xs flex items-center gap-1.5"
        >
          <Beef className="w-3.5 h-3.5" />
          <span>Insumos de Preparación</span>
        </Link>
        <Link
          href="/recetas"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap text-slate-600 hover:text-slate-900 hover:bg-white transition-colors flex items-center gap-1.5"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Recetas y Costeo</span>
        </Link>
      </nav>
      
      {/* ------------------------------------------------------------ */}
      {/* BARRA SUPERIOR SOBRIA (Estilo GitHub / Costeo Diario)         */}
      {/* ------------------------------------------------------------ */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 px-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Beef className="w-4 h-4 text-slate-700" />
          <h1 className="text-sm font-bold text-slate-900 tracking-tight">
            Catálogo de Carnes e Insumos
          </h1>
          <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-medium border border-slate-200 font-mono">
            {filteredInsumos.length} {filteredInsumos.length === 1 ? 'insumo' : 'insumos'}
          </span>
        </div>

        {/* Acciones: Buscador, Exportar y Nuevo Insumo */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por nombre o código..."
              className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50/60 hover:bg-white focus:bg-white rounded-md border border-slate-200 focus:border-slate-400 outline-none text-slate-800 placeholder-slate-400 transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={() => setIsExportModalOpen(true)}
            className="px-2.5 h-8 bg-white hover:bg-slate-50 active:scale-98 text-slate-700 border border-slate-200 rounded-md text-xs font-medium flex items-center gap-1.5 shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
            title="Exportar Catálogo de Insumos a PDF"
          >
            <FileDown className="w-3.5 h-3.5 text-slate-600" />
            <span>Exportar PDF</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="px-3 h-8 bg-slate-900 hover:bg-slate-800 active:scale-98 text-white rounded-md text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nuevo Insumo</span>
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------------ */}
      {/* FILTROS DE CATEGORÍA MINIMALISTAS Y ESTANDARIZADOS          */}
      {/* ------------------------------------------------------------ */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-nowrap select-none">
        {[
          { key: 'ALL', label: `Todos (${totalInsumos})` },
          { key: 'CARNES', label: `Carnes (${totalCarnes})` },
          ...dynamicSubcategoryTabs.map((t) => ({
            key: t.label,
            label: `${t.label} (${t.count})`,
          })),
        ].map((cat) => {
          const isSelected = selectedCat === cat.key;
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => setSelectedCat(cat.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all whitespace-nowrap cursor-pointer border ${
                isSelected
                  ? 'bg-slate-900 border-slate-900 text-white shadow-2xs font-semibold'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* ------------------------------------------------------------ */}
      {/* TABLA PRINCIPAL SOBRIA (Estilo GitHub)                       */}
      {/* ------------------------------------------------------------ */}
      <div className="hidden md:block w-full border border-slate-200 rounded-lg bg-white shadow-2xs overflow-hidden">
        <div className="relative max-h-[calc(100vh-210px)] overflow-y-auto overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase tracking-wider select-none shadow-2xs">
              <tr>
                <th 
                  onClick={() => handleSort('codigo')}
                  className="py-2.5 px-3 cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Código</span>
                    {renderSortIcon('codigo')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('nombre')}
                  className="py-2.5 px-3 cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Materia Prima / Corte</span>
                    {renderSortIcon('nombre')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('categoria')}
                  className="py-2.5 px-3 cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Categoría</span>
                    {renderSortIcon('categoria')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('unidad_medida')}
                  className="py-2.5 px-3 cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Unidad</span>
                    {renderSortIcon('unidad_medida')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('tipo_medida')}
                  className="py-2.5 px-3 cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Medida Sistema</span>
                    {renderSortIcon('tipo_medida')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('peso_estandar_porcion_kg')}
                  className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center justify-end gap-1.5">
                    <span>Peso Estándar</span>
                    {renderSortIcon('peso_estandar_porcion_kg')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('rendimiento')}
                  className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="inline-flex items-center gap-1" title="Porciones teóricas que rinde 1 Kg (1 / Peso)">
                      <span>Rendimiento</span>
                      <HelpCircle className="w-3 h-3 text-slate-400" />
                    </span>
                    {renderSortIcon('rendimiento')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('costo_unitario_kg')}
                  className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center justify-end gap-1.5">
                    <span>Costo Base / Kg</span>
                    {renderSortIcon('costo_unitario_kg')}
                  </div>
                </th>

                <th 
                  onClick={() => handleSort('stock_minimo_kg')}
                  className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100/70 transition-colors group whitespace-nowrap"
                >
                  <div className="flex items-center justify-end gap-1.5">
                    <span>Stock Mínimo</span>
                    {renderSortIcon('stock_minimo_kg')}
                  </div>
                </th>

                <th className="py-2.5 px-3 text-center whitespace-nowrap">Acciones</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 text-slate-700 bg-white">
              {sortedInsumos.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No se encontraron insumos con el filtro seleccionado.
                  </td>
                </tr>
              ) : (
                sortedInsumos.map((item) => {
                  const pesoGramos = Math.round((item.peso_estandar_porcion_kg || 0.35) * 1000);
                  const rendimiento = item.peso_estandar_porcion_kg > 0 ? (1 / item.peso_estandar_porcion_kg).toFixed(2) : '-';

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors group">
                      {/* Código */}
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400">
                        {item.codigo || item.id.slice(0, 8)}
                      </td>

                      {/* Nombre Clicable para editar */}
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="font-semibold text-slate-900 hover:text-orange-600 transition-colors cursor-pointer text-left"
                          >
                            {item.nombre}
                          </button>
                          {linkedInsumoIds.has(item.id) && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                              Venta Directa POS
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Categoría */}
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                          {item.subcategoria_concepto || item.categoria}
                        </span>
                      </td>

                      {/* Unidad */}
                      <td className="py-2 px-3 text-slate-500 font-mono">
                        {item.unidad_medida || 'Kg'}
                      </td>

                      {/* Medida Sistema */}
                      <td className="py-2 px-3 whitespace-nowrap">
                        {item.tipo_medida === 'UNIDADES' && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                            Unidades
                          </span>
                        )}
                        {item.tipo_medida === 'PAQUETES' && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                            Bolsa/Paquete
                          </span>
                        )}
                        {item.tipo_medida === 'KGS' && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                            Solo Kilogramos
                          </span>
                        )}
                        {item.tipo_medida === 'KGS_Y_UNIDADES' && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                            Kgs y Unidades
                          </span>
                        )}
                      </td>

                      {/* Peso estándar */}
                      <td className="py-2 px-3 text-right font-mono">
                        {item.tipo_medida === 'KGS_Y_UNIDADES' && item.peso_estandar_porcion_kg > 0 ? (
                          <span className="text-slate-800">
                            {pesoGramos} g <span className="text-slate-400 text-[11px]">({item.peso_estandar_porcion_kg.toFixed(3)} Kg)</span>
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>

                      {/* Rendimiento Teórico */}
                      <td className="py-2 px-3 text-right font-mono">
                        {item.es_carne ? (
                          <span className="text-slate-800">
                            ~{rendimiento} <span className="text-slate-400 text-[11px]">porc/Kg</span>
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>

                      {/* Costo Base */}
                      <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                        ${formatMoney(item.costo_unitario_kg)}
                      </td>

                      {/* Stock Mínimo */}
                      <td className="py-2 px-3 text-right font-mono text-slate-600">
                        {item.stock_minimo_kg} {item.unidad_medida || 'Kg'}
                      </td>

                      {/* Acciones */}
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            title="Editar Insumo"
                            className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            title="Eliminar Insumo"
                            className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ------------------------------------------------------------ */}
      {/* VISTA MÓVIL EN TARJETAS MINIMALISTAS                         */}
      {/* ------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-2 md:hidden">
        {sortedInsumos.map((item) => {
          const pesoGramos = Math.round((item.peso_estandar_porcion_kg || 0.35) * 1000);
          const rendimiento = item.peso_estandar_porcion_kg > 0 ? (1 / item.peso_estandar_porcion_kg).toFixed(2) : '-';
          const showPorcionInfo = item.tipo_medida === 'KGS_Y_UNIDADES' || item.es_carne;

          return (
            <div key={item.id} className="p-3 bg-white border border-slate-200 rounded-xl space-y-2 text-xs shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    className="font-bold text-slate-900 text-left hover:text-orange-600 text-xs block truncate w-full"
                  >
                    {item.nombre}
                  </button>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1">
                    <span className="font-mono text-[10px] text-slate-400">{item.codigo}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 text-slate-700 font-medium border border-slate-200">
                      {item.subcategoria_concepto || item.categoria}
                    </span>
                    {linkedInsumoIds.has(item.id) && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        Venta Directa POS
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-mono font-black text-xs text-slate-900 block">
                    ${formatMoney(item.costo_unitario_kg)}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    por {item.unidad_medida || 'Kg'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <div className="flex items-center gap-2 flex-wrap font-mono text-[10px] text-slate-600">
                  <span className="bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                    Min: <strong>{item.stock_minimo_kg} {item.unidad_medida || 'Kg'}</strong>
                  </span>
                  {showPorcionInfo && (
                    <span className="bg-blue-50/70 text-blue-800 px-2 py-0.5 rounded border border-blue-200/70">
                      {pesoGramos}g (~{rendimiento} porc/Kg)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/80"
                    title="Editar Insumo"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item)}
                    className="p-1.5 rounded-lg bg-rose-50/60 hover:bg-rose-100 text-rose-600 border border-rose-200/60"
                    title="Eliminar Insumo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ------------------------------------------------------------ */}
      {/* MODAL CREAR / EDITAR (Espacioso, Estético y Minimalista)     */}
      {/* ------------------------------------------------------------ */}
      <Modal
        isOpen={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={modalMode === 'CREATE' ? 'Crear Nuevo Insumo' : `Editar: ${selectedItem?.nombre}`}
        icon={<Beef className="w-5 h-5 text-slate-700" />}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-6 bg-white py-2">
          
          {/* Fila 1: Código y Nombre con espacio holgado */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div>
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Código
              </label>
              <input
                type="text"
                value={formCodigo}
                onChange={(e) => setFormCodigo(e.target.value)}
                placeholder="Ej. CAR-001"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 outline-none text-slate-800 font-mono text-sm bg-white transition-all shadow-2xs"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Nombre del Insumo / Corte *
              </label>
              <input
                type="text"
                required
                value={formNombre}
                onChange={(e) => setFormNombre(e.target.value)}
                placeholder="Ej. Punta de anca importada"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 outline-none text-slate-800 font-medium text-sm bg-white transition-all shadow-2xs"
              />
            </div>
          </div>

          {/* Fila 2: Subcategoría Única y Medición Principal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Subcategoría *
              </label>
              <SubcategoriaQuickPicker
                valueId={formSubcategoriaId}
                valueNombre={formSubcategoriaNombre}
                options={hierarchyOptions}
                contextFilter="ALL"
                onChange={handleSubcategoriaSelect}
              />
              <p className="mt-1.5 text-[11px] text-slate-500">
                Fuente única de categorías activas (sin PUC bloqueante).
              </p>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Medida en Sistema *
              </label>
              <select
                value={formTipoMedida}
                onChange={(e) => handleTipoMedidaChange(e.target.value as TipoMedida)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 text-slate-900 bg-white font-medium text-sm cursor-pointer outline-none transition-all shadow-2xs truncate"
              >
                {MEDIDA_SISTEMA_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Fila 2B: Conversión de Compra y Modo de Inventario (Kardex) */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-700 font-semibold mb-1.5 text-xs uppercase tracking-wider">
                  Presentación de Compra
                </label>
                <select
                  value={formPresentacionCompra}
                  onChange={(e) => setFormPresentacionCompra(e.target.value as PresentacionCompra)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 outline-none"
                >
                  {PRESENTACION_COMPRA_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1.5 text-xs uppercase tracking-wider">
                  Unidades base por {formPresentacionCompra.toLowerCase()}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={formUnidadesPorPresentacion}
                  onChange={(e) => setFormUnidadesPorPresentacion(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white font-mono text-sm text-slate-900 outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  1 {formPresentacionCompra} = <b>{Number(formUnidadesPorPresentacion || 1)}</b> {formUnidad} base
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-slate-700 font-semibold mb-1.5 text-xs uppercase tracking-wider">
                  Control de Inventario (Kardex)
                </label>
                <select
                  value={formTipoControlInventario}
                  onChange={(e) => setFormTipoControlInventario(e.target.value as TipoControlInventario)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 outline-none"
                >
                  {TIPO_CONTROL_INVENTARIO_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  {TIPO_CONTROL_INVENTARIO_OPTIONS.find((m) => m.value === formTipoControlInventario)?.description}
                </p>
              </div>

              {formTipoControlInventario === 'KARDEX_POS' && (
                <div>
                  <label className="block text-slate-700 font-semibold mb-1.5 text-xs uppercase tracking-wider">
                    Producto POS vinculado (1:1)
                  </label>
                  <select
                    value={formProductoPosId}
                    onChange={(e) => setFormProductoPosId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 outline-none"
                  >
                    <option value="">Sin vincular aún</option>
                    {productosPos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Bloque Condicional: Porcionado & Rendimiento (Solo para KGS_Y_UNIDADES) */}
          {formTipoMedida === 'KGS_Y_UNIDADES' && (
            <div className="p-5 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 text-xs uppercase tracking-wider">
                  Porcionado y Gramaje Estándar
                </span>
                <span className="text-xs text-slate-600 font-mono bg-white px-2.5 py-1 rounded-md border border-slate-200">
                  Rinde ~<strong className="text-slate-900 font-bold">{liveRendimiento}</strong> porciones / Kg
                </span>
              </div>

              <div>
                <label className="block text-slate-600 mb-1.5 text-xs font-medium">
                  Peso promedio por porción individual (en gramos)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={formPesoGramos}
                    onChange={(e) => setFormPesoGramos(e.target.value)}
                    placeholder="Ej: 333"
                    className="w-full h-11 pl-3.5 pr-20 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 text-slate-900 bg-white font-mono text-sm outline-none transition-all shadow-2xs"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-mono pointer-events-none">
                    gramos
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Fila 3: Costo Base y Stock Mínimo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Costo Base ($ COP / {formUnidad})
              </label>
              <input
                type="number"
                step="100"
                value={formCostoUnitario}
                onChange={(e) => setFormCostoUnitario(e.target.value)}
                placeholder="Ej. 24000"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 text-slate-900 font-mono text-sm outline-none bg-white transition-all shadow-2xs"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-2 text-xs uppercase tracking-wider">
                Stock Mínimo ({formUnidad})
              </label>
              <input
                type="number"
                step="1"
                value={formStockMinimo}
                onChange={(e) => setFormStockMinimo(e.target.value)}
                placeholder="Ej. 10"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-200 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 text-slate-900 font-mono text-sm outline-none bg-white transition-all shadow-2xs"
              />
            </div>
          </div>

          {/* Botones de Acción con mayor presencia y holgura */}
          <div className="flex items-center justify-end gap-3 pt-6 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setModalMode(null)}
              className="h-11 px-5 rounded-lg text-slate-700 bg-slate-100 hover:bg-slate-200 font-medium text-xs md:text-sm cursor-pointer transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-11 px-6 rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-98 text-white font-semibold text-xs md:text-sm flex items-center gap-2 shadow-sm transition-all disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{modalMode === 'CREATE' ? 'Crear Insumo' : 'Guardar Cambios'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal de Exportación a PDF y Excel */}
      <ExportCatalogoPdfModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        insumos={insumos}
        initialCategory={selectedCat}
        initialSearch={searchQuery}
      />
    </div>
  );
}

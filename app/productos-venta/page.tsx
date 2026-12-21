'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import {
  UtensilsCrossed,
  Search,
  Plus,
  Edit2,
  Trash2,
  Save,
  Loader2,
  Check,
  X,
  CheckCircle2,
  Layers,
  FolderKanban,
  Beef,
  BookOpen,
  RotateCcw,
} from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import PosCategoriasManagerPanel, { type PosCategoriaRow } from '@/components/admin-pos/PosCategoriasManagerPanel';
import PosGroupsAndMenuManager from '@/components/pos/PosGroupsAndMenuManager';
import type { ProductoVenta as PosProductoVenta, PosCategoria } from '@/components/pos/types';
import { formatMoney } from '@/lib/formatters';
import { posFetch } from '@/lib/posApiClient';
import { getCachedData, setCachedData, invalidateCache } from '@/lib/dataCache';
import {
  buildDynamicCategoryTabs,
  computeProductTaxSplit,
  normalizeCategoryKey,
  normalizeTaxRate,
} from '@/lib/posCatalogUnifiedHelpers';

const CACHE_KEY = 'productos_venta_list';

type PageTab = 'PRODUCTOS' | 'CATEGORIAS' | 'GRUPOS';

export interface ProductoVenta {
  id: string;
  codigo: string;
  nombre: string;
  categoria: string;
  subcategoria?: string;
  unidad?: string;
  precio_neto: number;
  tarifa_impoconsumo: number;
  impoconsumo: number;
  tarifa_iva: number;
  iva: number;
  precio_total: number;
  es_receta: boolean;
  requiere_comanda?: boolean;
  controla_inventario?: boolean;
  insumo_id?: string | null;
  es_compuesto?: boolean;
  es_grupo_menu_dia?: boolean;
  modo_precio?: 'PRECIO_PLATO_BASE' | 'PRECIO_OPCION_PRINCIPAL' | null;
  paso_menu_dia?: string | null;
  precio_editable_pos?: boolean;
  activo: boolean;
  updated_at?: string | null;
}

interface InsumoOption {
  id: string;
  nombre: string;
  codigo?: string;
  tipo_control_inventario?: string;
}

export default function ProductosVentaPage() {
  const cached = getCachedData<ProductoVenta[]>(CACHE_KEY);
  const [activeTab, setActiveTab] = useState<PageTab>('PRODUCTOS');
  const [productos, setProductos] = useState<ProductoVenta[]>(() => cached || []);
  const [categoriasPos, setCategoriasPos] = useState<PosCategoriaRow[]>([]);
  const [insumosOptions, setInsumosOptions] = useState<InsumoOption[]>([]);
  const [posFullProductos, setPosFullProductos] = useState<PosProductoVenta[]>([]);
  const [posFullLoading, setPosFullLoading] = useState(false);

  const [loading, setLoading] = useState(!cached);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(null);

  // Edición rápida inline de precio
  const [quickPriceId, setQuickPriceId] = useState<string | null>(null);
  const [quickPriceValue, setQuickPriceValue] = useState('');
  const [quickPriceSaving, setQuickPriceSaving] = useState(false);

  // Confirmación inline de eliminación / desactivación
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal State
  const [modalMode, setModalMode] = useState<'CREATE' | 'EDIT' | null>(null);
  const [selectedItem, setSelectedItem] = useState<ProductoVenta | null>(null);
  const [saving, setSaving] = useState(false);

  // Form Fields
  const [formCodigo, setFormCodigo] = useState('');
  const [formNombre, setFormNombre] = useState('');
  const [formTipoProducto, setFormTipoProducto] = useState<'PLATO_PREPARADO' | 'VENTA_DIRECTA'>('PLATO_PREPARADO');
  const [formCategoria, setFormCategoria] = useState('PLATOS');
  const [formSubcategoria, setFormSubcategoria] = useState('');
  const [formUnidad, setFormUnidad] = useState('ud');
  const [formPrecioTotal, setFormPrecioTotal] = useState<string>('20000');
  const [formTarifaImp, setFormTarifaImp] = useState<number>(8);
  const [formRequiereComanda, setFormRequiereComanda] = useState(true);
  const [formActivo, setFormActivo] = useState(true);
  const [formInsumoId, setFormInsumoId] = useState<string>('');

  // Leer deep-link ?tab=PRODUCTOS|CATEGORIAS|GRUPOS vía window.location.search (compatible SSG)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = String(params.get('tab') || '').toUpperCase();
    if (tabParam === 'CATEGORIAS') setActiveTab('CATEGORIAS');
    else if (tabParam === 'GRUPOS') setActiveTab('GRUPOS');
    else if (tabParam === 'PRODUCTOS') setActiveTab('PRODUCTOS');
  }, []);

  const handleTabChange = (next: string) => {
    const validTab: PageTab =
      next === 'CATEGORIAS' || next === 'GRUPOS' ? next : 'PRODUCTOS';
    setActiveTab(validTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', validTab);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const loadProductos = useCallback(async (silent = false, withInactive = includeInactive) => {
    try {
      if (!silent) setLoading(true);
      const qs = withInactive ? '&include_inactive=1' : '';
      const res = await posFetch(`/api/productos-venta?t=${Date.now()}${qs}`, { cache: 'no-store' });
      const json = await res.json();
      if (Array.isArray(json.data)) {
        setProductos(json.data);
        if (!withInactive) setCachedData(CACHE_KEY, json.data);
      }
    } catch (err) {
      console.error('Error cargando productos:', err);
    } finally {
      setLoading(false);
    }
  }, [includeInactive]);

  const loadCategoriasPos = useCallback(async () => {
    try {
      const res = await posFetch(`/api/admin-pos/categorias?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && Array.isArray(json?.categorias)) {
        setCategoriasPos(json.categorias);
      }
    } catch (err) {
      console.error('Error cargando categorías POS:', err);
    }
  }, []);

  const loadInsumosOptions = useCallback(async () => {
    try {
      const res = await posFetch('/api/catalogo?fresh=1', { cache: 'no-store' });
      const json = await res.json();
      if (Array.isArray(json?.data)) {
        setInsumosOptions(json.data);
      }
    } catch {
      // Opcional: si falla no bloquea catálogo de venta
    }
  }, []);

  const loadPosFullProductos = useCallback(async () => {
    try {
      setPosFullLoading(true);
      const res = await posFetch('/api/pos?scope=full', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && Array.isArray(json?.productos)) {
        setPosFullProductos(json.productos);
      }
      if (res.ok && Array.isArray(json?.categorias) && categoriasPos.length === 0) {
        setCategoriasPos(
          json.categorias.map((c: PosCategoriaRow) => ({
            id: String(c.id || ''),
            nombre: String(c.nombre || '').toUpperCase(),
            es_inventariable: Boolean(c.es_inventariable),
            requiere_comanda: c.requiere_comanda !== false,
            orden: Number(c.orden ?? 0),
            activa: c.activa !== false,
          }))
        );
      }
    } catch (err) {
      console.error('Error cargando grupos POS:', err);
    } finally {
      setPosFullLoading(false);
    }
  }, [categoriasPos.length]);

  useEffect(() => {
    void loadProductos(Boolean(cached), includeInactive);
    void loadCategoriasPos();
    void loadInsumosOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadProductos(false, includeInactive);
  }, [includeInactive, loadProductos]);

  useEffect(() => {
    if (activeTab === 'GRUPOS' && posFullProductos.length === 0) {
      void loadPosFullProductos();
    }
  }, [activeTab, posFullProductos.length, loadPosFullProductos]);

  // Pestañas dinámicas: 100% de productos visibles (incluye categorías legadas no registradas)
  const categoryTabs = useMemo(
    () => buildDynamicCategoryTabs(productos, categoriasPos, { includeInactive }),
    [productos, categoriasPos, includeInactive]
  );

  // Opciones de categoría para el selector del modal (reales + categoría actual si es legada)
  const modalCategoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoriasPos) {
      const key = normalizeCategoryKey(c.nombre);
      if (key) map.set(key, c.activa === false ? `${key} (Inactiva)` : key);
    }
    const currentKey = normalizeCategoryKey(formCategoria);
    if (currentKey && !map.has(currentKey)) {
      map.set(currentKey, `${currentKey} (Legada)`);
    }
    if (map.size === 0) {
      map.set('PLATOS', 'PLATOS');
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [categoriasPos, formCategoria]);

  // Filtrado de productos
  const filteredProductos = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return productos.filter((p) => {
      if (selectedCat !== 'ALL') {
        const key = normalizeCategoryKey(p.categoria) || 'SIN CATEGORÍA';
        if (key !== selectedCat) return false;
      }
      if (q) {
        const matchNombre = (p.nombre || '').toLowerCase().includes(q);
        const matchCodigo = (p.codigo || '').toLowerCase().includes(q);
        const matchCat = (p.categoria || '').toLowerCase().includes(q);
        const matchSub = (p.subcategoria || '').toLowerCase().includes(q);
        if (!matchNombre && !matchCodigo && !matchCat && !matchSub) return false;
      }
      return true;
    });
  }, [productos, selectedCat, searchQuery]);

  // Cálculo tributario en vivo (respeta 0% excluido vs 8% impoconsumo)
  const liveSplit = useMemo(
    () => computeProductTaxSplit(parseFloat(formPrecioTotal) || 0, formTarifaImp),
    [formPrecioTotal, formTarifaImp]
  );

  const openCreateModal = () => {
    const defaultCat = categoryTabs[0]?.key || 'PLATOS';
    const defaultCatRow = categoriasPos.find((c) => normalizeCategoryKey(c.nombre) === defaultCat);
    setSelectedItem(null);
    setFormCodigo(`PRD-${String(productos.length + 1).padStart(3, '0')}`);
    setFormNombre('');
    setFormTipoProducto('PLATO_PREPARADO');
    setFormCategoria(defaultCat);
    setFormSubcategoria(defaultCat);
    setFormUnidad('ud');
    setFormPrecioTotal('20000');
    setFormTarifaImp(8);
    setFormRequiereComanda(defaultCatRow ? defaultCatRow.requiere_comanda !== false : true);
    setFormActivo(true);
    setFormInsumoId('');
    setModalMode('CREATE');
  };

  const openEditModal = (p: ProductoVenta) => {
    const isDirecta = !p.es_receta || Boolean(p.insumo_id) || Boolean(p.controla_inventario);
    setSelectedItem(p);
    setFormCodigo(p.codigo || '');
    setFormNombre(p.nombre || '');
    setFormTipoProducto(isDirecta ? 'VENTA_DIRECTA' : 'PLATO_PREPARADO');
    setFormCategoria(normalizeCategoryKey(p.categoria) || 'PLATOS');
    setFormSubcategoria(p.subcategoria || p.categoria || '');
    setFormUnidad(p.unidad || 'ud');
    setFormPrecioTotal(String(p.precio_total ?? 0));
    setFormTarifaImp(normalizeTaxRate(p.tarifa_impoconsumo));
    setFormRequiereComanda(p.requiere_comanda !== false);
    setFormActivo(p.activo !== false);
    setFormInsumoId(p.insumo_id || '');
    setModalMode('EDIT');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formNombre.trim()) return;

    try {
      setSaving(true);
      setFeedback(null);
      const isDirecta = formTipoProducto === 'VENTA_DIRECTA';
      const payload = {
        id: selectedItem?.id,
        codigo: formCodigo.trim(),
        nombre: formNombre.trim(),
        categoria: formCategoria,
        subcategoria: formSubcategoria.trim() || formCategoria,
        unidad: formUnidad.trim() || 'ud',
        precio_total: Number(formPrecioTotal) || 0,
        tarifa_impoconsumo: formTarifaImp,
        es_receta: !isDirecta,
        requiere_comanda: formRequiereComanda,
        controla_inventario: isDirecta && Boolean(formInsumoId),
        insumo_id: isDirecta && formInsumoId ? formInsumoId : null,
        tipo_control_inventario: isDirecta && formInsumoId ? 'KARDEX_POS' : undefined,
        activo: formActivo,
      };

      const method = modalMode === 'CREATE' ? 'POST' : 'PUT';
      const res = await posFetch('/api/productos-venta', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Error al guardar producto');

      setModalMode(null);
      invalidateCache(CACHE_KEY);
      await loadProductos(true, includeInactive);
      setFeedback({
        type: 'ok',
        text: modalMode === 'CREATE' ? `Producto "${payload.nombre}" creado.` : `Producto "${payload.nombre}" actualizado.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al guardar producto.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickPriceSave = async (item: ProductoVenta) => {
    const numeric = Math.max(0, Math.round(Number(quickPriceValue) || 0));
    if (!Number.isFinite(numeric)) return;
    try {
      setQuickPriceSaving(true);
      setFeedback(null);
      const tarifa = normalizeTaxRate(item.tarifa_impoconsumo);
      const res = await posFetch('/api/productos-venta', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          precio_total: numeric,
          tarifa_impoconsumo: tarifa,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'No se pudo actualizar el precio.');
      setQuickPriceId(null);
      invalidateCache(CACHE_KEY);
      await loadProductos(true, includeInactive);
      setFeedback({
        type: 'ok',
        text: `Precio de "${item.nombre}" actualizado a $${formatMoney(numeric)} (${tarifa}%).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error actualizando precio.',
      });
    } finally {
      setQuickPriceSaving(false);
    }
  };

  const handleDelete = async (p: ProductoVenta) => {
    try {
      setFeedback(null);
      const res = await posFetch(`/api/productos-venta?id=${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Error al eliminar');
      setConfirmDeleteId(null);
      invalidateCache(CACHE_KEY);
      await loadProductos(true, includeInactive);
      setFeedback({
        type: 'info',
        text: data.softDeleted
          ? `"${p.nombre}" fue desactivado (soft-delete) para proteger el historial de ventas y recetas.`
          : `"${p.nombre}" fue eliminado del catálogo.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al desactivar producto.',
      });
    }
  };

  const handleReactivate = async (p: ProductoVenta) => {
    try {
      setFeedback(null);
      const res = await posFetch('/api/productos-venta', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, activo: true }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'No se pudo reactivar');
      invalidateCache(CACHE_KEY);
      await loadProductos(true, includeInactive);
      setFeedback({ type: 'ok', text: `"${p.nombre}" reactivado en el catálogo.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al reactivar producto.',
      });
    }
  };

  const refreshAll = async () => {
    invalidateCache(CACHE_KEY);
    await Promise.all([loadProductos(true, includeInactive), loadCategoriasPos()]);
    if (activeTab === 'GRUPOS') {
      await loadPosFullProductos();
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-3 font-normal animate-fade-in text-xs pb-8">
      {/* Barra superior contigua de navegación del Catálogo */}
      <nav
        aria-label="Navegación de Catálogo"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-slate-100/90 border border-slate-200 rounded-xl p-1"
      >
        <Link
          href="/productos-venta"
          className="px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap bg-slate-900 text-white shadow-2xs flex items-center gap-1.5"
        >
          <UtensilsCrossed className="w-3.5 h-3.5" />
          <span>Productos para la Venta</span>
        </Link>
        <Link
          href="/catalogo"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap text-slate-600 hover:text-slate-900 hover:bg-white transition-colors flex items-center gap-1.5"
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

      {/* Tabs unificados de Productos POS */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3 px-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-slate-700" />
              <h1 className="text-sm font-bold text-slate-900 tracking-tight">
                Catálogo POS Unificado
              </h1>
              <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-medium border border-slate-200 font-mono">
                {productos.length}
              </span>
            </div>

            <TabsList>
              <TabsTrigger value="PRODUCTOS">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>Productos de Venta</span>
              </TabsTrigger>
              <TabsTrigger value="CATEGORIAS">
                <FolderKanban className="w-3.5 h-3.5" />
                <span>Categorías POS</span>
              </TabsTrigger>
              <TabsTrigger value="GRUPOS">
                <Layers className="w-3.5 h-3.5" />
                <span>Grupos y Menú del Día</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {activeTab === 'PRODUCTOS' && (
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap w-full md:w-auto">
              <div className="relative flex-1 sm:w-60">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar código o nombre..."
                  className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50/60 hover:bg-white focus:bg-white rounded-md border border-slate-200 focus:border-slate-400 outline-none text-slate-800 placeholder-slate-400 transition-colors"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 cursor-pointer whitespace-nowrap select-none">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(e) => setIncludeInactive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Ver inactivos</span>
              </label>

              <button
                type="button"
                onClick={openCreateModal}
                className="px-3 h-8 bg-slate-900 hover:bg-slate-800 active:scale-98 text-white rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs transition-all whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nuevo Producto</span>
              </button>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'info'
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: PRODUCTOS DE VENTA */}
        <TabsContent value="PRODUCTOS" className="space-y-2.5">
          {/* Chips dinámicos desde pos_categorias + legadas (suma = 100%) */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-nowrap select-none">
            <button
              type="button"
              onClick={() => setSelectedCat('ALL')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-all whitespace-nowrap cursor-pointer border ${
                selectedCat === 'ALL'
                  ? 'bg-slate-900 border-slate-900 text-white shadow-2xs font-semibold'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              Todos ({productos.length})
            </button>
            {categoryTabs.map((cat) => {
              const isSelected = selectedCat === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setSelectedCat(cat.key)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all whitespace-nowrap cursor-pointer border inline-flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-slate-900 border-slate-900 text-white shadow-2xs font-semibold'
                      : cat.isLegacy
                      ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span>{cat.label} ({cat.count})</span>
                  {cat.isLegacy && (
                    <span className="text-[9px] font-bold uppercase px-1 rounded bg-amber-200/80 text-amber-950">
                      Legada
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tabla Desktop */}
          <div className="w-full border border-slate-200 rounded-lg bg-white shadow-2xs overflow-hidden hidden md:block">
            <div className="relative max-h-[calc(100vh-290px)] overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase tracking-wider select-none shadow-2xs">
                  <tr>
                    <th className="py-2.5 px-3 whitespace-nowrap">Código</th>
                    <th className="py-2.5 px-3">Producto / Descripción</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Categoría</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Tarifa</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Neto</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Impoconsumo</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Precio Total (Edición rápida)</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Tipo / Comanda</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-400" />
                        <span>Cargando catálogo de productos...</span>
                      </td>
                    </tr>
                  ) : filteredProductos.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400">
                        No se encontraron productos con el filtro seleccionado.
                      </td>
                    </tr>
                  ) : (
                    filteredProductos.map((item) => {
                      const tarifa = normalizeTaxRate(item.tarifa_impoconsumo);
                      const split = computeProductTaxSplit(item.precio_total, tarifa);
                      const isQuickEditing = quickPriceId === item.id;
                      const isConfirmDel = confirmDeleteId === item.id;

                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors group ${
                            item.activo ? 'hover:bg-slate-50/70' : 'bg-slate-50/70 text-slate-400'
                          }`}
                        >
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                            {item.codigo}
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                className={`font-semibold text-left cursor-pointer hover:text-orange-600 transition-colors ${
                                  item.activo ? 'text-slate-900' : 'text-slate-500 line-through'
                                }`}
                              >
                                {item.nombre}
                              </button>
                              {!item.activo && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200 text-slate-600">
                                  INACTIVO
                                </span>
                              )}
                              {(item.es_compuesto || item.es_grupo_menu_dia) && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  GRUPO
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                              {normalizeCategoryKey(item.categoria) || 'SIN CATEGORÍA'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                tarifa === 0
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {tarifa === 0 ? '0% Excluido' : `${tarifa}%`}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">
                            ${formatMoney(split.precioNeto)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">
                            ${formatMoney(split.impoconsumo)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                            {isQuickEditing ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleQuickPriceSave(item);
                                }}
                                className="inline-flex items-center justify-end gap-1"
                              >
                                <input
                                  type="number"
                                  min={0}
                                  step={50}
                                  value={quickPriceValue}
                                  onChange={(e) => setQuickPriceValue(e.target.value)}
                                  autoFocus
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setQuickPriceId(null);
                                  }}
                                  className="w-24 h-7 px-2 text-right rounded border border-slate-400 bg-white text-xs font-mono font-bold outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={quickPriceSaving}
                                  className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                                  title="Guardar precio (Enter)"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setQuickPriceId(null)}
                                  className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                                  title="Cancelar"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickPriceId(item.id);
                                  setQuickPriceValue(String(Math.round(Number(item.precio_total || 0))));
                                }}
                                title="Clic para editar precio rápido"
                                className="px-2 py-0.5 rounded hover:bg-amber-50 hover:text-amber-900 border border-transparent hover:border-amber-200 transition-colors cursor-pointer"
                              >
                                ${formatMoney(item.precio_total)}
                              </button>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {item.es_receta ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Cocina</span>
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                  {item.insumo_id ? 'Directo · Kardex' : 'Directo'}
                                </span>
                              )}
                              {item.requiere_comanda === false && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                  Sin comanda
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            {isConfirmDel ? (
                              <div className="inline-flex items-center gap-1">
                                <span className="text-[10px] text-rose-700 font-semibold">¿Desactivar?</span>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(item)}
                                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Sí
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(item)}
                                  title="Editar Producto"
                                  className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                {item.activo ? (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(item.id)}
                                    title="Desactivar / Eliminar"
                                    className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void handleReactivate(item)}
                                    title="Reactivar Producto"
                                    className="p-1 rounded hover:bg-emerald-50 text-emerald-600 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Vista Móvil */}
          <div className="grid grid-cols-1 gap-2 md:hidden">
            {filteredProductos.map((item) => {
              const tarifa = normalizeTaxRate(item.tarifa_impoconsumo);
              const split = computeProductTaxSplit(item.precio_total, tarifa);
              return (
                <div key={item.id} className="p-3 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="font-bold text-slate-900 text-left block truncate"
                      >
                        {item.nombre}
                      </button>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        <span className="font-mono text-[10px] text-slate-400">{item.codigo}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                          {normalizeCategoryKey(item.categoria)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-50 border border-slate-200">
                          {tarifa === 0 ? '0%' : `${tarifa}%`}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-100 font-mono text-[11px]">
                    <div className="bg-slate-50 p-1.5 rounded">
                      <span className="text-[9px] font-sans text-slate-400 block">Neto</span>
                      <span>${formatMoney(split.precioNeto)}</span>
                    </div>
                    <div className="bg-slate-50 p-1.5 rounded">
                      <span className="text-[9px] font-sans text-slate-400 block">Imp.</span>
                      <span>${formatMoney(split.impoconsumo)}</span>
                    </div>
                    <div className="bg-orange-50 border border-orange-200 p-1.5 rounded text-right">
                      <span className="text-[9px] font-sans font-bold text-orange-800 block">Total</span>
                      <span className="font-black">${formatMoney(item.precio_total)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </TabsContent>

        {/* TAB 2: CATEGORÍAS POS */}
        <TabsContent value="CATEGORIAS">
          <PosCategoriasManagerPanel
            productos={productos}
            onChanged={refreshAll}
          />
        </TabsContent>

        {/* TAB 3: GRUPOS Y MENÚ DEL DÍA */}
        <TabsContent value="GRUPOS" className="min-h-0">
          {posFullLoading && posFullProductos.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
              Cargando grupos y Menú del Día...
            </div>
          ) : (
            <PosGroupsAndMenuManager
              mode="embedded"
              isOpen={true}
              productos={posFullProductos}
              categorias={categoriasPos as unknown as PosCategoria[]}
              onDataChanged={async () => {
                await loadPosFullProductos();
                await refreshAll();
              }}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* MODAL CREAR / EDITAR PRODUCTO */}
      <Modal
        isOpen={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={modalMode === 'CREATE' ? 'Crear Producto para la Venta' : `Editar: ${selectedItem?.nombre}`}
        icon={<UtensilsCrossed className="w-5 h-5 text-slate-700" />}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4 bg-white py-1">
          {/* Tipo de producto */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setFormTipoProducto('PLATO_PREPARADO');
                setFormInsumoId('');
                setFormRequiereComanda(true);
              }}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                formTipoProducto === 'PLATO_PREPARADO'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="text-xs font-bold">Plato preparado (Cocina / Receta)</div>
              <div className={`text-[10px] mt-0.5 ${formTipoProducto === 'PLATO_PREPARADO' ? 'text-slate-300' : 'text-slate-500'}`}>
                Se vincula a fichas técnicas y comanda de cocina.
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFormTipoProducto('VENTA_DIRECTA');
              }}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                formTipoProducto === 'VENTA_DIRECTA'
                  ? 'border-blue-700 bg-blue-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="text-xs font-bold">Venta directa sin preparación</div>
              <div className={`text-[10px] mt-0.5 ${formTipoProducto === 'VENTA_DIRECTA' ? 'text-blue-100' : 'text-slate-500'}`}>
                Bebidas, empacados o desechables (vínculo opcional Kardex POS).
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-slate-700 font-semibold mb-1 text-[11px] uppercase tracking-wider">
                Código POS
              </label>
              <input
                type="text"
                value={formCodigo}
                onChange={(e) => setFormCodigo(e.target.value)}
                placeholder="Ej. 41"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:border-slate-400 outline-none text-slate-800 font-mono text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-semibold mb-1 text-[11px] uppercase tracking-wider">
                Nombre del Producto *
              </label>
              <input
                type="text"
                required
                value={formNombre}
                onChange={(e) => setFormNombre(e.target.value)}
                placeholder="Ej. Churrasco 400g o Coca-Cola 400ml"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:border-slate-400 outline-none text-slate-800 font-medium text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-700 font-semibold mb-1 text-[11px] uppercase tracking-wider">
                Categoría POS (BD Real)
              </label>
              <select
                value={formCategoria}
                onChange={(e) => {
                  const newCat = e.target.value;
                  setFormCategoria(newCat);
                  setFormSubcategoria(newCat);
                  const found = categoriasPos.find((c) => normalizeCategoryKey(c.nombre) === newCat);
                  if (found) setFormRequiereComanda(found.requiere_comanda !== false);
                }}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-slate-800 text-sm outline-none cursor-pointer"
              >
                {modalCategoryOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1 text-[11px] uppercase tracking-wider">
                Subcategoría / Etiqueta
              </label>
              <input
                type="text"
                value={formSubcategoria}
                onChange={(e) => setFormSubcategoria(e.target.value)}
                placeholder="Opcional"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-slate-800 text-sm outline-none"
              />
            </div>
          </div>

          {formTipoProducto === 'VENTA_DIRECTA' && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 space-y-1.5">
              <label className="block text-blue-900 font-semibold text-xs">
                Vincular a Insumo de Inventario (Kardex POS) — opcional
              </label>
              <select
                value={formInsumoId}
                onChange={(e) => setFormInsumoId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-blue-200 bg-white text-slate-800 text-xs outline-none cursor-pointer"
              >
                <option value="">— Sin vínculo directo a insumo —</option>
                {insumosOptions.map((ins) => (
                  <option key={ins.id} value={ins.id}>
                    {ins.codigo ? `[${ins.codigo}] ` : ''}{ins.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Precios e Impuesto */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 text-xs uppercase tracking-wider">
                Precio e Impuesto (COP)
              </span>
              <div className="inline-flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setFormTarifaImp(8)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                    formTarifaImp === 8 ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Impoconsumo 8%
                </button>
                <button
                  type="button"
                  onClick={() => setFormTarifaImp(0)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                    formTarifaImp === 0 ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Excluido 0%
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">Precio Venta Total *</label>
                <input
                  type="number"
                  min={0}
                  step={50}
                  required
                  value={formPrecioTotal}
                  onChange={(e) => setFormPrecioTotal(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 text-slate-900 font-mono text-sm font-bold bg-white outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-500 font-medium mb-1 text-[11px]">Precio Neto Base</label>
                <div className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white flex items-center font-mono text-sm text-slate-700">
                  ${formatMoney(liveSplit.precioNeto)}
                </div>
              </div>
              <div>
                <label className="block text-slate-500 font-medium mb-1 text-[11px]">
                  Impoconsumo ({liveSplit.tarifaImpoconsumo}%)
                </label>
                <div className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white flex items-center font-mono text-sm text-slate-700">
                  ${formatMoney(liveSplit.impoconsumo)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-lg cursor-pointer">
              <div>
                <p className="font-semibold text-slate-800 text-xs">Requiere comanda (Cocina / Barra)</p>
                <p className="text-[10px] text-slate-500">Envía ticket al enviar la orden en POS o comandero.</p>
              </div>
              <input
                type="checkbox"
                checked={formRequiereComanda}
                onChange={(e) => setFormRequiereComanda(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-lg cursor-pointer">
              <div>
                <p className="font-semibold text-slate-800 text-xs">Producto activo en carta POS</p>
                <p className="text-[10px] text-slate-500">Si se desactiva, se oculta sin borrar su historial.</p>
              </div>
              <input
                type="checkbox"
                checked={formActivo}
                onChange={(e) => setFormActivo(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 cursor-pointer"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setModalMode(null)}
              className="h-10 px-4 rounded-lg text-slate-700 bg-slate-100 hover:bg-slate-200 font-medium text-xs cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{modalMode === 'CREATE' ? 'Crear Producto' : 'Guardar Cambios'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

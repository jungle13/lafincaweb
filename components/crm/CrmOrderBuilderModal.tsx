'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { PRINCIPIO_QUICK_TAGS, SIN_SOPA_VIRTUAL_ID } from '@/lib/menuDelDiaClassifier';
import type { CrmPedidoRecord } from '@/components/crm/CrmClientBitacoraView';

export interface CrmCatalogProduct {
  id: string;
  codigo?: string | null;
  nombre: string;
  categoria?: string | null;
  subcategoria?: string | null;
  unidad?: string | null;
  precio_total: number;
  paso_menu_dia?: 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | null;
  orden_menu_dia?: number | null;
}

export interface CrmCatalogInsumo {
  id: string;
  codigo?: string | null;
  nombre: string;
  subcategoria_concepto?: string | null;
  categoria?: string | null;
  unidad_medida?: string | null;
  costo_unitario_base?: number | null;
  costo_unitario_kg?: number | null;
}

interface CartLine {
  key: string;
  producto_id: string | null;
  insumo_id: string | null;
  codigo_producto: string | null;
  nombre_producto: string;
  categoria: string;
  unidad: string;
  cantidad: number;
  precio_unitario: number;
  notas_item?: string;
  es_menu_dia?: boolean;
  detalle_compuesto?: Array<{ grupo: string; opcion: string; producto_ref_id?: string | null }> | null;
}

type CatTabId = 'TODOS' | 'MENU_DIA' | 'ENTRADAS' | 'PLATOS' | 'BEBIDAS';
type ModalZone = 'SEARCH' | 'CATEGORIES' | 'LEFT_GRID' | 'RIGHT_PANEL';

interface CrmOrderBuilderModalProps {
  clienteId: string;
  clienteNombre: string;
  clienteEmpresa?: string | null;
  usuarioNombre: string;
  productosPos: CrmCatalogProduct[];
  insumosCatalog?: CrmCatalogInsumo[];
  editingOrder?: CrmPedidoRecord | null;
  onCreated: () => void;
  onClose: () => void;
}

export default function CrmOrderBuilderModal({
  clienteId,
  clienteNombre,
  clienteEmpresa,
  usuarioNombre,
  productosPos,
  editingOrder = null,
  onCreated,
  onClose,
}: CrmOrderBuilderModalProps) {
  const [catTab, setCatTab] = useState<CatTabId>('TODOS');
  const [search, setSearch] = useState('');
  const [fechaEntrega, setFechaEntrega] = useState(() => editingOrder?.fecha_entrega || getColombiaDateStr());
  const [horaSugerida, setHoraSugerida] = useState(() => editingOrder?.hora_entrega_sugerida || '');
  const [modalidad, setModalidad] = useState<'POR_DEFINIR' | 'DOMICILIO' | 'SALON_MESA' | 'RECOGER'>(
    () => (editingOrder?.modalidad_sugerida as any) || 'POR_DEFINIR'
  );
  const [anotaciones, setAnotaciones] = useState(() => editingOrder?.anotaciones_pedido || '');
  const [cart, setCart] = useState<CartLine[]>(() => {
    if (!editingOrder?.items) return [];
    return editingOrder.items.map((it, idx) => ({
      key: `${it.producto_id || it.nombre_producto}__edit_${idx}`,
      producto_id: it.producto_id || null,
      insumo_id: null,
      codigo_producto: it.codigo_producto || null,
      nombre_producto: it.nombre_producto,
      categoria: it.categoria || 'GENERAL',
      unidad: it.unidad || 'Und',
      cantidad: Number(it.cantidad || 1),
      precio_unitario: Number(it.precio_unitario || 0),
      notas_item: it.notas_item || '',
      es_menu_dia:
        Array.isArray(it.detalle_compuesto) &&
        it.detalle_compuesto.some((c: any) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA'),
      detalle_compuesto: it.detalle_compuesto || null,
    }));
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Armador Menú del Día
  const [menuSopaProd, setMenuSopaProd] = useState<CrmCatalogProduct | null>(null);
  const [menuSinSopa, setMenuSinSopa] = useState(false);
  const [menuPrincipioTag, setMenuPrincipioTag] = useState<string>('');
  const [menuPrincipioProd, setMenuPrincipioProd] = useState<CrmCatalogProduct | null>(null);
  const [menuProteina, setMenuProteina] = useState<CrmCatalogProduct | null>(null);

  // Navegación espacial por teclado
  const [zone, setZone] = useState<ModalZone>('SEARCH');
  const [focusedLeftIdx, setFocusedLeftIdx] = useState(0);
  const [focusedRightIdx, setFocusedRightIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const catBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const leftBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fechaRef = useRef<HTMLInputElement | null>(null);
  const horaRef = useRef<HTMLInputElement | null>(null);
  const modalidadRef = useRef<HTMLSelectElement | null>(null);
  const anotacionesRef = useRef<HTMLInputElement | null>(null);
  const itemNoteRefs = useRef<Array<HTMLInputElement | null>>([]);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const menuDiaOpciones = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byOrder = (a: CrmCatalogProduct, b: CrmCatalogProduct) =>
      Number(a.orden_menu_dia ?? 100) - Number(b.orden_menu_dia ?? 100) || a.nombre.localeCompare(b.nombre, 'es');
    const matchQ = (p: CrmCatalogProduct) =>
      !q || p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q);
    return {
      sopas: productosPos.filter((p) => p.paso_menu_dia === 'SOPA' && matchQ(p)).sort(byOrder),
      principios: productosPos.filter((p) => p.paso_menu_dia === 'PRINCIPIO' && matchQ(p)).sort(byOrder),
      proteinas: productosPos.filter((p) => p.paso_menu_dia === 'PROTEINA' && matchQ(p)).sort(byOrder),
    };
  }, [productosPos, search]);

  const availableTabs = useMemo(() => {
    const hasEntradas = productosPos.some((p) => String(p.categoria || '').toUpperCase().includes('ENTRAD'));
    const hasPlatos = productosPos.some((p) => {
      const c = String(p.categoria || '').toUpperCase();
      return c.includes('PLATO') || c.includes('ASADO') || c.includes('CHOCLO');
    });
    const hasBebidas = productosPos.some((p) => {
      const c = String(p.categoria || '').toUpperCase();
      return c.includes('BEBIDA') || c.includes('JUGO') || c.includes('LICOR');
    });
    const tabs: Array<{ id: CatTabId; label: string }> = [
      { id: 'TODOS', label: 'Todos POS' },
      { id: 'MENU_DIA', label: 'Menú del Día' },
    ];
    if (hasEntradas) tabs.push({ id: 'ENTRADAS', label: 'Entradas' });
    if (hasPlatos) tabs.push({ id: 'PLATOS', label: 'Platos' });
    if (hasBebidas) tabs.push({ id: 'BEBIDAS', label: 'Bebidas' });
    return tabs;
  }, [productosPos]);

  const filteredPool = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productosPos
      .filter((p) => {
        const cat = String(p.categoria || '').toUpperCase();
        if (catTab === 'ENTRADAS' && !cat.includes('ENTRAD')) return false;
        if (catTab === 'PLATOS' && !cat.includes('PLATO') && !cat.includes('ASADO') && !cat.includes('CHOCLO')) {
          return false;
        }
        if (catTab === 'BEBIDAS' && !cat.includes('BEBIDA') && !cat.includes('JUGO') && !cat.includes('LICOR')) {
          return false;
        }
        if (!q) return true;
        return p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q);
      })
      .slice(0, 60)
      .map((p) => ({
        id: p.id,
        codigo: p.codigo || null,
        nombre: p.nombre,
        categoria: p.categoria || 'GENERAL',
        unidad: p.unidad || 'Und',
        precio: Math.round(Number(p.precio_total || 0)),
      }));
  }, [catTab, search, productosPos]);

  // Lista plana de botones en izquierda para navegación 100% determinista con flechas
  const leftItemCount = useMemo(() => {
    if (catTab !== 'MENU_DIA') return filteredPool.length;
    return (
      1 + // Sin Sopa
      menuDiaOpciones.sopas.length +
      PRINCIPIO_QUICK_TAGS.length +
      menuDiaOpciones.principios.length +
      menuDiaOpciones.proteinas.length +
      1 // Botón Agregar Menú del Día
    );
  }, [catTab, filteredPool.length, menuDiaOpciones]);

  useEffect(() => {
    setFocusedLeftIdx((i) => Math.min(Math.max(0, leftItemCount - 1), i));
  }, [leftItemCount]);

  useEffect(() => {
    setTimeout(() => searchInputRef.current?.focus(), 20);
  }, []);

  const addToCart = (item: {
    producto_id: string | null;
    insumo_id: string | null;
    codigo_producto: string | null;
    nombre_producto: string;
    categoria: string;
    unidad: string;
    precio_unitario: number;
    notas_item?: string;
    es_menu_dia?: boolean;
    detalle_compuesto?: Array<{ grupo: string; opcion: string; producto_ref_id?: string | null }> | null;
  }) => {
    const noteKey = (item.notas_item || '').trim();
    const menuKey = item.es_menu_dia ? 'MD' : '';
    const key = `${item.producto_id || item.insumo_id || item.nombre_producto}__${menuKey}__${noteKey}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, cantidad: c.cantidad + 1 } : c));
      }
      return [...prev, { ...item, key, cantidad: 1 }];
    });
  };

  const handleAgregarMenuDia = () => {
    if (!menuProteina) {
      setError('Selecciona al menos la Proteína para armar el Menú del Día.');
      return;
    }
    setError(null);

    const notasProteina: string[] = [];
    if (menuPrincipioTag) notasProteina.push(`Principio: ${menuPrincipioTag}`);
    if (menuSinSopa) notasProteina.push('SIN SOPA');

    const compBase = [{ grupo: 'ORIGEN', opcion: 'MENU_DIA' }];

    // 1. Proteína con su precio real de BD
    addToCart({
      producto_id: menuProteina.id,
      insumo_id: null,
      codigo_producto: menuProteina.codigo || null,
      nombre_producto: menuProteina.nombre,
      categoria: menuProteina.categoria || 'PLATOS',
      unidad: menuProteina.unidad || 'Und',
      precio_unitario: Math.round(Number(menuProteina.precio_total || 0)),
      notas_item: notasProteina.join(' · ') || undefined,
      es_menu_dia: true,
      detalle_compuesto: compBase,
    });

    // 2. Porción de Principio con precio real de BD (si eligió una)
    if (menuPrincipioProd) {
      addToCart({
        producto_id: menuPrincipioProd.id,
        insumo_id: null,
        codigo_producto: menuPrincipioProd.codigo || null,
        nombre_producto: menuPrincipioProd.nombre,
        categoria: menuPrincipioProd.categoria || 'ENTRADAS',
        unidad: menuPrincipioProd.unidad || 'Und',
        precio_unitario: Math.round(Number(menuPrincipioProd.precio_total || 0)),
        notas_item: menuPrincipioTag ? `Principio: ${menuPrincipioTag}` : undefined,
        es_menu_dia: true,
        detalle_compuesto: compBase,
      });
    }

    // 3. Sopa con precio real de BD (si eligió sopa y no marcó Sin Sopa)
    if (menuSopaProd && !menuSinSopa) {
      addToCart({
        producto_id: menuSopaProd.id,
        insumo_id: null,
        codigo_producto: menuSopaProd.codigo || null,
        nombre_producto: menuSopaProd.nombre,
        categoria: menuSopaProd.categoria || 'ENTRADAS',
        unidad: menuSopaProd.unidad || 'Und',
        precio_unitario: Math.round(Number(menuSopaProd.precio_total || 0)),
        es_menu_dia: true,
        detalle_compuesto: compBase,
      });
    }

    setMenuSopaProd(null);
    setMenuSinSopa(false);
    setMenuPrincipioTag('');
    setMenuPrincipioProd(null);
    setMenuProteina(null);
  };

  const focusRightControl = (idx: number) => {
    const rightControls: Array<HTMLElement | null> = [
      fechaRef.current,
      horaRef.current,
      modalidadRef.current,
      anotacionesRef.current,
      ...cart.map((_, i) => itemNoteRefs.current[i] || null),
      submitBtnRef.current,
    ];
    const clamped = Math.max(0, Math.min(rightControls.length - 1, idx));
    setFocusedRightIdx(clamped);
    setZone('RIGHT_PANEL');
    rightControls[clamped]?.focus();
  };

  const totalCuenta = useMemo(
    () => cart.reduce((acc, it) => acc + Math.round(it.cantidad * it.precio_unitario), 0),
    [cart]
  );

  const handleConfirmOrder = async () => {
    if (!fechaEntrega) {
      setError('La fecha de entrega es obligatoria.');
      return;
    }
    if (cart.length === 0) {
      setError('Agrega al menos un producto al pedido.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingOrder ? 'EDITAR_PEDIDO_CRM' : 'CREAR_PEDIDO_CRM',
          ...(editingOrder ? { pedido_id: editingOrder.id } : { cliente_id: clienteId }),
          fecha_entrega: fechaEntrega,
          hora_entrega_sugerida: horaSugerida.trim() || null,
          modalidad_sugerida: modalidad,
          anotaciones_pedido: anotaciones.trim() || null,
          creado_por_nombre: usuarioNombre,
          usuario_nombre: usuarioNombre,
          items: cart.map((c) => ({
            producto_id: c.producto_id,
            insumo_id: c.insumo_id,
            codigo_producto: c.codigo_producto,
            nombre_producto: c.nombre_producto,
            categoria: c.categoria,
            unidad: c.unidad,
            cantidad: c.cantidad,
            precio_unitario: c.precio_unitario,
            notas_item: c.notas_item?.trim() || null,
            detalle_compuesto: c.es_menu_dia ? [{ grupo: 'ORIGEN', opcion: 'MENU_DIA' }] : c.detalle_compuesto || null,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Error guardando pedido CRM');
      }
      onCreated();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error guardando pedido');
    } finally {
      setSaving(false);
    }
  };

  // Manejador maestro de teclado espacial dentro del modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;

      if (zone === 'SEARCH') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setZone('CATEGORIES');
          const catIdx = Math.max(0, availableTabs.findIndex((t) => t.id === catTab));
          catBtnRefs.current[catIdx]?.focus();
        } else if (e.key === 'ArrowRight' && searchInputRef.current) {
          const el = searchInputRef.current;
          if ((el.selectionStart ?? 0) >= el.value.length) {
            e.preventDefault();
            focusRightControl(0);
          }
        } else if (e.key === 'Enter' && catTab !== 'MENU_DIA' && filteredPool[0]) {
          e.preventDefault();
          const it = filteredPool[0];
          addToCart({
            producto_id: it.id,
            insumo_id: null,
            codigo_producto: it.codigo,
            nombre_producto: it.nombre,
            categoria: it.categoria,
            unidad: it.unidad,
            precio_unitario: it.precio,
          });
          setSearch('');
        }
        return;
      }

      if (zone === 'CATEGORIES') {
        const curIdx = Math.max(0, availableTabs.findIndex((t) => t.id === catTab));
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (curIdx >= availableTabs.length - 1) {
            focusRightControl(0);
          } else {
            const next = curIdx + 1;
            setCatTab(availableTabs[next].id);
            setFocusedLeftIdx(0);
            catBtnRefs.current[next]?.focus();
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = Math.max(0, curIdx - 1);
          setCatTab(availableTabs[prev].id);
          setFocusedLeftIdx(0);
          catBtnRefs.current[prev]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setZone('SEARCH');
          searchInputRef.current?.focus();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (leftItemCount > 0) {
            setZone('LEFT_GRID');
            setFocusedLeftIdx(0);
            leftBtnRefs.current[0]?.focus();
            leftBtnRefs.current[0]?.scrollIntoView({ block: 'nearest' });
          }
        }
        return;
      }

      if (zone === 'LEFT_GRID') {
        const cols = catTab === 'MENU_DIA' ? 3 : typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (catTab !== 'MENU_DIA' && ((focusedLeftIdx + 1) % cols === 0 || focusedLeftIdx >= leftItemCount - 1)) {
            focusRightControl(0);
          } else if (focusedLeftIdx >= leftItemCount - 1) {
            focusRightControl(0);
          } else {
            const next = focusedLeftIdx + 1;
            setFocusedLeftIdx(next);
            leftBtnRefs.current[next]?.focus();
            leftBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = Math.max(0, focusedLeftIdx - 1);
          setFocusedLeftIdx(prev);
          leftBtnRefs.current[prev]?.focus();
          leftBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const step = catTab === 'MENU_DIA' ? 1 : cols;
          const next = Math.min(leftItemCount - 1, focusedLeftIdx + step);
          setFocusedLeftIdx(next);
          leftBtnRefs.current[next]?.focus();
          leftBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const step = catTab === 'MENU_DIA' ? 1 : cols;
          if (focusedLeftIdx - step < 0) {
            setZone('CATEGORIES');
            const catIdx = Math.max(0, availableTabs.findIndex((t) => t.id === catTab));
            catBtnRefs.current[catIdx]?.focus();
          } else {
            const prev = focusedLeftIdx - step;
            setFocusedLeftIdx(prev);
            leftBtnRefs.current[prev]?.focus();
            leftBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
          }
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          leftBtnRefs.current[focusedLeftIdx]?.click();
        }
        return;
      }

      if (zone === 'RIGHT_PANEL') {
        const rightLen = 5 + cart.length;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          focusRightControl(Math.min(rightLen - 1, focusedRightIdx + 1));
        } else if (e.key === 'ArrowUp') {
          if (activeEl?.tagName === 'SELECT') return;
          e.preventDefault();
          focusRightControl(Math.max(0, focusedRightIdx - 1));
        } else if (e.key === 'ArrowLeft') {
          const isInput = activeEl?.tagName === 'INPUT';
          const caretAtStart = isInput
            ? ((activeEl as HTMLInputElement).selectionStart ?? 0) === 0
            : true;
          if (caretAtStart && activeEl?.getAttribute('type') !== 'date') {
            e.preventDefault();
            setZone('LEFT_GRID');
            leftBtnRefs.current[focusedLeftIdx]?.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Render helpers para asignar refs secuenciales en Menú del Día
  let menuRefCursor = 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3">
      <div className="bg-white border border-neutral-300 w-full max-w-6xl h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-900 text-white flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <ShoppingBag className="w-4 h-4" />
              {editingOrder ? `Editar Pedido ${editingOrder.codigo_pedido}` : 'Generar Pedido para Caja POS'} — {clienteNombre}
              {clienteEmpresa ? ` (${clienteEmpresa})` : ''}
            </h3>
            <p className="text-[11px] text-neutral-300">
              Flechas ↑↓←→ navegan categorías, productos y panel derecho · Enter agrega · Esc cierra.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-neutral-300 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body 2 columnas */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          {/* Izquierda: Catálogo / Menú del Día */}
          <div className="lg:col-span-7 flex flex-col border-r border-neutral-200 min-h-0 overflow-hidden">
            <div className="p-3 border-b border-neutral-200 bg-neutral-50 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={search}
                  onFocus={() => setZone('SEARCH')}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar plato, menú del día, entrada o bebida..."
                  className="w-full h-9 pl-9 pr-3 border border-neutral-300 bg-white text-xs font-medium outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {availableTabs.map((t, tIdx) => (
                  <button
                    key={t.id}
                    ref={(el) => {
                      catBtnRefs.current[tIdx] = el;
                    }}
                    type="button"
                    onFocus={() => setZone('CATEGORIES')}
                    onClick={() => {
                      setCatTab(t.id);
                      setFocusedLeftIdx(0);
                      setZone('CATEGORIES');
                    }}
                    className={`px-2.5 py-1 text-[11px] font-bold border cursor-pointer outline-none ${
                      catTab === t.id
                        ? zone === 'CATEGORIES'
                          ? 'bg-blue-600 text-white border-blue-700 ring-2 ring-blue-400'
                          : 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {catTab === 'MENU_DIA' ? (
                <div className="space-y-4">
                  <div className="p-2.5 bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold flex items-center gap-2">
                    <Utensils className="w-4 h-4" />
                    Armador Rápido de Menú del Día (Precios reales de BD + Tags de Principio sin costo)
                  </div>

                  {/* 1. Sopa */}
                  <div>
                    <div className="text-[11px] font-bold uppercase text-neutral-500 mb-1.5">1. Sopa (Opcional)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(() => {
                        const idx = menuRefCursor++;
                        return (
                          <button
                            key={SIN_SOPA_VIRTUAL_ID}
                            ref={(el) => {
                              leftBtnRefs.current[idx] = el;
                            }}
                            type="button"
                            onFocus={() => {
                              setZone('LEFT_GRID');
                              setFocusedLeftIdx(idx);
                            }}
                            onClick={() => {
                              setMenuSinSopa((v) => !v);
                              setMenuSopaProd(null);
                            }}
                            className={`px-2.5 py-1.5 text-xs font-semibold border cursor-pointer flex items-center gap-1.5 ${
                              menuSinSopa
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-amber-50/70 text-amber-950 border-amber-300 hover:bg-amber-100'
                            } ${zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''}`}
                          >
                            <span>Sin Sopa</span>
                            <span className="font-mono text-[10.5px] opacity-80">$0</span>
                          </button>
                        );
                      })()}
                      {menuDiaOpciones.sopas.map((s) => {
                        const idx = menuRefCursor++;
                        const isSel = menuSopaProd?.id === s.id && !menuSinSopa;
                        return (
                          <button
                            key={s.id}
                            ref={(el) => {
                              leftBtnRefs.current[idx] = el;
                            }}
                            type="button"
                            onFocus={() => {
                              setZone('LEFT_GRID');
                              setFocusedLeftIdx(idx);
                            }}
                            onClick={() => {
                              setMenuSinSopa(false);
                              setMenuSopaProd(isSel ? null : s);
                            }}
                            className={`px-2.5 py-1.5 text-xs font-semibold border cursor-pointer flex items-center gap-1.5 ${
                              isSel ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300 hover:bg-neutral-50'
                            } ${zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''}`}
                          >
                            <span>{s.nombre}</span>
                            <span className="font-mono text-[10.5px] opacity-80">{formatMoney(s.precio_total)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Principio: Tags Rápidos ($0) + Porciones con precio real */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase text-neutral-500">
                      2. Principio — Tags Rápidos (Sin costo extra · Nota cocina)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {PRINCIPIO_QUICK_TAGS.map((tag) => {
                        const idx = menuRefCursor++;
                        const isSel = menuPrincipioTag === tag;
                        return (
                          <button
                            key={tag}
                            ref={(el) => {
                              leftBtnRefs.current[idx] = el;
                            }}
                            type="button"
                            onFocus={() => {
                              setZone('LEFT_GRID');
                              setFocusedLeftIdx(idx);
                            }}
                            onClick={() => setMenuPrincipioTag(isSel ? '' : tag)}
                            className={`px-2.5 py-1 text-xs font-semibold border cursor-pointer ${
                              isSel
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-white border-neutral-300 text-neutral-800 hover:bg-amber-50'
                            } ${zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''}`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>

                    {menuDiaOpciones.principios.length > 0 && (
                      <>
                        <div className="text-[10.5px] font-bold uppercase text-neutral-400 pt-1">
                          Porción de Principio Adicional (Precio BD)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {menuDiaOpciones.principios.map((p) => {
                            const idx = menuRefCursor++;
                            const isSel = menuPrincipioProd?.id === p.id;
                            return (
                              <button
                                key={p.id}
                                ref={(el) => {
                                  leftBtnRefs.current[idx] = el;
                                }}
                                type="button"
                                onFocus={() => {
                                  setZone('LEFT_GRID');
                                  setFocusedLeftIdx(idx);
                                }}
                                onClick={() => setMenuPrincipioProd(isSel ? null : p)}
                                className={`px-2.5 py-1.5 text-xs font-semibold border cursor-pointer flex items-center gap-1.5 ${
                                  isSel
                                    ? 'bg-neutral-900 text-white border-neutral-900'
                                    : 'bg-white border-neutral-300 hover:bg-neutral-50'
                                } ${zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''}`}
                              >
                                <span>{p.nombre}</span>
                                <span className="font-mono text-[10.5px] opacity-80">{formatMoney(p.precio_total)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>

                  {/* 3. Proteína */}
                  <div>
                    <div className="text-[11px] font-bold uppercase text-neutral-500 mb-1.5">3. Proteína *</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {menuDiaOpciones.proteinas.map((pr) => {
                        const idx = menuRefCursor++;
                        const isSel = menuProteina?.id === pr.id;
                        return (
                          <button
                            key={pr.id}
                            ref={(el) => {
                              leftBtnRefs.current[idx] = el;
                            }}
                            type="button"
                            onFocus={() => {
                              setZone('LEFT_GRID');
                              setFocusedLeftIdx(idx);
                            }}
                            onClick={() => setMenuProteina(pr)}
                            className={`p-2.5 text-left border cursor-pointer ${
                              isSel ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300 hover:bg-neutral-50'
                            } ${zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''}`}
                          >
                            <div className="text-xs font-bold">{pr.nombre}</div>
                            <div className="text-[11px] font-mono opacity-80">{formatMoney(pr.precio_total)}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {(() => {
                    const idx = menuRefCursor++;
                    const sumaMenu =
                      Math.round(Number(menuProteina?.precio_total || 0)) +
                      Math.round(Number(menuPrincipioProd?.precio_total || 0)) +
                      (!menuSinSopa ? Math.round(Number(menuSopaProd?.precio_total || 0)) : 0);
                    return (
                      <button
                        ref={(el) => {
                          leftBtnRefs.current[idx] = el;
                        }}
                        type="button"
                        onFocus={() => {
                          setZone('LEFT_GRID');
                          setFocusedLeftIdx(idx);
                        }}
                        onClick={handleAgregarMenuDia}
                        className={`w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer ${
                          zone === 'LEFT_GRID' && focusedLeftIdx === idx ? 'ring-2 ring-blue-600' : ''
                        }`}
                      >
                        + Agregar Menú del Día al Pedido ({formatMoney(sumaMenu)})
                      </button>
                    );
                  })()}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {filteredPool.map((it, idx) => (
                    <button
                      key={it.id}
                      ref={(el) => {
                        leftBtnRefs.current[idx] = el;
                      }}
                      type="button"
                      onFocus={() => {
                        setZone('LEFT_GRID');
                        setFocusedLeftIdx(idx);
                      }}
                      onClick={() =>
                        addToCart({
                          producto_id: it.id,
                          insumo_id: null,
                          codigo_producto: it.codigo,
                          nombre_producto: it.nombre,
                          categoria: it.categoria,
                          unidad: it.unidad,
                          precio_unitario: it.precio,
                        })
                      }
                      className={`p-2.5 text-left border bg-white hover:border-neutral-900 hover:bg-neutral-50 flex flex-col justify-between min-h-[76px] cursor-pointer outline-none ${
                        zone === 'LEFT_GRID' && focusedLeftIdx === idx
                          ? 'border-blue-600 ring-2 ring-blue-600 bg-blue-50/40'
                          : 'border-neutral-200'
                      }`}
                    >
                      <div className="text-xs font-bold text-neutral-900 line-clamp-2">{it.nombre}</div>
                      <div className="flex items-center justify-between mt-2 text-[11px]">
                        <span className="text-neutral-500 truncate">{it.categoria}</span>
                        <span className="font-mono font-extrabold text-neutral-900">{formatMoney(it.precio)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Derecha: Resumen de Cuenta + Fecha Entrega + Anotaciones + Notas por plato */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-neutral-50">
            <div className="p-3 border-b border-neutral-200 bg-white grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="font-bold text-neutral-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Fecha de Entrega *
                </label>
                <input
                  ref={fechaRef}
                  type="date"
                  required
                  value={fechaEntrega}
                  onFocus={() => {
                    setZone('RIGHT_PANEL');
                    setFocusedRightIdx(0);
                  }}
                  onChange={(e) => setFechaEntrega(e.target.value)}
                  className="w-full h-8 px-2 border border-neutral-300 font-semibold bg-white focus:border-blue-600 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-neutral-700 block mb-1">Hora / Modalidad</label>
                <div className="flex gap-1">
                  <input
                    ref={horaRef}
                    type="text"
                    value={horaSugerida}
                    onFocus={() => {
                      setZone('RIGHT_PANEL');
                      setFocusedRightIdx(1);
                    }}
                    onChange={(e) => setHoraSugerida(e.target.value)}
                    placeholder="12:30 PM"
                    className="w-20 h-8 px-1.5 border border-neutral-300 bg-white focus:border-blue-600 outline-none"
                  />
                  <select
                    ref={modalidadRef}
                    value={modalidad}
                    onFocus={() => {
                      setZone('RIGHT_PANEL');
                      setFocusedRightIdx(2);
                    }}
                    onChange={(e) => setModalidad(e.target.value as any)}
                    className="flex-1 h-8 px-1.5 border border-neutral-300 bg-white font-semibold focus:border-blue-600 outline-none"
                  >
                    <option value="POR_DEFINIR">Por definir</option>
                    <option value="DOMICILIO">Domicilio</option>
                    <option value="SALON_MESA">Mesa</option>
                    <option value="RECOGER">Recoger</option>
                  </select>
                </div>
              </div>
              <div className="col-span-2">
                <label className="font-bold text-neutral-700 block mb-1">Anotaciones Generales del Pedido</label>
                <input
                  ref={anotacionesRef}
                  type="text"
                  value={anotaciones}
                  onFocus={() => {
                    setZone('RIGHT_PANEL');
                    setFocusedRightIdx(3);
                  }}
                  onChange={(e) => setAnotaciones(e.target.value)}
                  placeholder="Ej. Empacar por separado, incluir cubiertos, entregar en portería..."
                  className="w-full h-8 px-2.5 border border-neutral-300 bg-white focus:border-blue-600 outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-neutral-200 p-2 space-y-1.5">
              {cart.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-400">
                  Selecciona productos de la izquierda para armar la cuenta.
                </div>
              ) : (
                cart.map((c, idx) => (
                  <div key={c.key} className="bg-white p-2.5 border border-neutral-200 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-neutral-900 truncate">
                          {c.es_menu_dia && (
                            <span className="mr-1.5 px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 text-[9.5px] font-bold uppercase align-middle">
                              Menú del Día
                            </span>
                          )}
                          {c.nombre_producto}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-600">{formatMoney(c.precio_unitario)} c/u</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((it) => (it.key === c.key ? { ...it, cantidad: Math.max(0, it.cantidad - 1) } : it))
                                .filter((it) => it.cantidad > 0)
                            )
                          }
                          className="w-6 h-6 border border-neutral-300 flex items-center justify-center hover:bg-neutral-100 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-6 text-center font-mono text-xs font-bold">{c.cantidad}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) => prev.map((it) => (it.key === c.key ? { ...it, cantidad: it.cantidad + 1 } : it)))
                          }
                          className="w-6 h-6 border border-neutral-300 flex items-center justify-center hover:bg-neutral-100 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <span className="w-20 text-right font-mono text-xs font-extrabold text-neutral-900">
                          {formatMoney(c.cantidad * c.precio_unitario)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((it) => it.key !== c.key))}
                          className="p-1 text-neutral-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Nota individual de comanda por plato */}
                    <input
                      ref={(el) => {
                        itemNoteRefs.current[idx] = el;
                      }}
                      type="text"
                      value={c.notas_item || ''}
                      onFocus={() => {
                        setZone('RIGHT_PANEL');
                        setFocusedRightIdx(4 + idx);
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCart((prev) => prev.map((it) => (it.key === c.key ? { ...it, notas_item: val } : it)));
                      }}
                      placeholder="Nota de comanda para este plato (ej. sin cebolla, término 3/4...)"
                      className="w-full h-7 px-2 border border-neutral-200 bg-neutral-50 text-[11px] text-neutral-800 placeholder:text-neutral-400 focus:bg-white focus:border-blue-600 outline-none"
                    />
                  </div>
                ))
              )}
            </div>

            {error && (
              <div className="mx-3 mb-2 p-2 bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                {error}
              </div>
            )}

            <div className="p-3 border-t border-neutral-200 bg-white space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-neutral-500">Total Cuenta</span>
                <span className="text-xl font-mono font-black text-neutral-950">{formatMoney(totalCuenta)}</span>
              </div>
              <button
                ref={submitBtnRef}
                type="button"
                disabled={saving || cart.length === 0}
                onFocus={() => {
                  setZone('RIGHT_PANEL');
                  setFocusedRightIdx(4 + cart.length);
                }}
                onClick={() => void handleConfirmOrder()}
                className="w-full py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer focus:ring-2 focus:ring-blue-600 outline-none"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {editingOrder ? 'Guardar Cambios del Pedido' : 'Enviar Pedido a Pedidos CRM (Cajas POS)'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

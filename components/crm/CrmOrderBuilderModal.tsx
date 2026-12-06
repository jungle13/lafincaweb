'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Loader2, Minus, Plus, Search, ShoppingBag, Trash2, Utensils, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';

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
  detalle_compuesto?: Array<{ grupo: string; opcion: string; producto_ref_id?: string | null }> | null;
}

interface CrmOrderBuilderModalProps {
  clienteId: string;
  clienteNombre: string;
  clienteEmpresa?: string | null;
  usuarioNombre: string;
  productosPos: CrmCatalogProduct[];
  insumosCatalog: CrmCatalogInsumo[];
  onCreated: () => void;
  onClose: () => void;
}

export default function CrmOrderBuilderModal({
  clienteId,
  clienteNombre,
  clienteEmpresa,
  usuarioNombre,
  productosPos,
  insumosCatalog,
  onCreated,
  onClose,
}: CrmOrderBuilderModalProps) {
  const [catTab, setCatTab] = useState<'TODOS' | 'MENU_DIA' | 'PLATOS' | 'BEBIDAS' | 'DESECHABLES' | 'INSUMOS'>('TODOS');
  const [search, setSearch] = useState('');
  const [fechaEntrega, setFechaEntrega] = useState(() => getColombiaDateStr());
  const [horaSugerida, setHoraSugerida] = useState('');
  const [modalidad, setModalidad] = useState<'POR_DEFINIR' | 'DOMICILIO' | 'SALON_MESA' | 'RECOGER'>('POR_DEFINIR');
  const [anotaciones, setAnotaciones] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Armador Menú del Día
  const [menuSopa, setMenuSopa] = useState<string>('');
  const [menuPrincipio, setMenuPrincipio] = useState<string>('');
  const [menuProteina, setMenuProteina] = useState<CrmCatalogProduct | null>(null);

  const menuDiaOpciones = useMemo(() => {
    const sopas = productosPos.filter((p) => p.paso_menu_dia === 'SOPA');
    const principios = productosPos.filter((p) => p.paso_menu_dia === 'PRINCIPIO');
    const proteinas = productosPos.filter((p) => p.paso_menu_dia === 'PROTEINA');
    return { sopas, principios, proteinas };
  }, [productosPos]);

  const filteredPool = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (catTab === 'INSUMOS') {
      return insumosCatalog
        .filter((i) => !q || i.nombre.toLowerCase().includes(q) || (i.codigo || '').toLowerCase().includes(q))
        .slice(0, 40)
        .map((i) => ({
          kind: 'INSUMO' as const,
          id: i.id,
          codigo: i.codigo || null,
          nombre: i.nombre,
          categoria: i.subcategoria_concepto || i.categoria || 'Insumos',
          unidad: i.unidad_medida || 'Und',
          precio: Math.round(Number(i.costo_unitario_base || i.costo_unitario_kg || 0)),
        }));
    }

    return productosPos
      .filter((p) => {
        const cat = String(p.categoria || '').toUpperCase();
        if (catTab === 'PLATOS' && !cat.includes('PLATO') && !cat.includes('ASADO') && !cat.includes('CHOCLO')) {
          return false;
        }
        if (catTab === 'BEBIDAS' && !cat.includes('BEBIDA') && !cat.includes('JUGO') && !cat.includes('LICOR')) {
          return false;
        }
        if (catTab === 'DESECHABLES' && !cat.includes('DESECHABLE') && !cat.includes('EMPAQUE')) {
          return false;
        }
        if (!q) return true;
        return p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q);
      })
      .slice(0, 48)
      .map((p) => ({
        kind: 'PROD' as const,
        id: p.id,
        codigo: p.codigo || null,
        nombre: p.nombre,
        categoria: p.categoria || 'GENERAL',
        unidad: p.unidad || 'Und',
        precio: Math.round(Number(p.precio_total || 0)),
      }));
  }, [catTab, search, productosPos, insumosCatalog]);

  const addToCart = (item: {
    producto_id: string | null;
    insumo_id: string | null;
    codigo_producto: string | null;
    nombre_producto: string;
    categoria: string;
    unidad: string;
    precio_unitario: number;
    notas_item?: string;
    detalle_compuesto?: Array<{ grupo: string; opcion: string; producto_ref_id?: string | null }> | null;
  }) => {
    const compKey = item.detalle_compuesto ? JSON.stringify(item.detalle_compuesto) : '';
    const key = `${item.producto_id || item.insumo_id || item.nombre_producto}__${compKey}`;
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
    const comp = [
      ...(menuSopa ? [{ grupo: 'SOPA', opcion: menuSopa }] : []),
      ...(menuPrincipio ? [{ grupo: 'PRINCIPIO', opcion: menuPrincipio }] : []),
      { grupo: 'PROTEINA', opcion: menuProteina.nombre, producto_ref_id: menuProteina.id },
    ];
    addToCart({
      producto_id: menuProteina.id,
      insumo_id: null,
      codigo_producto: menuProteina.codigo || 'MENU',
      nombre_producto: `Menú del Día · ${menuProteina.nombre}`,
      categoria: menuProteina.categoria || 'PLATOS',
      unidad: 'Und',
      precio_unitario: Math.round(Number(menuProteina.precio_total || 0)),
      notas_item: [menuSopa, menuPrincipio].filter(Boolean).join(' + ') || undefined,
      detalle_compuesto: comp,
    });
    setMenuSopa('');
    setMenuPrincipio('');
    setMenuProteina(null);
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
          action: 'CREAR_PEDIDO_CRM',
          cliente_id: clienteId,
          fecha_entrega: fechaEntrega,
          hora_entrega_sugerida: horaSugerida.trim() || null,
          modalidad_sugerida: modalidad,
          anotaciones_pedido: anotaciones.trim() || null,
          creado_por_nombre: usuarioNombre,
          items: cart.map((c) => ({
            producto_id: c.producto_id,
            insumo_id: c.insumo_id,
            codigo_producto: c.codigo_producto,
            nombre_producto: c.nombre_producto,
            categoria: c.categoria,
            unidad: c.unidad,
            cantidad: c.cantidad,
            precio_unitario: c.precio_unitario,
            notas_item: c.notas_item || null,
            detalle_compuesto: c.detalle_compuesto || null,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Error enviando pedido a Caja POS');
      }
      onCreated();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error creando pedido');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3">
      <div className="bg-white border border-neutral-300 w-full max-w-6xl h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-900 text-white flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <ShoppingBag className="w-4 h-4" />
              Generar Pedido para Caja POS — {clienteNombre}
              {clienteEmpresa ? ` (${clienteEmpresa})` : ''}
            </h3>
            <p className="text-[11px] text-neutral-300">
              Arma el pedido igual que en caja. Al confirmar, aparecerá en el módulo Pedidos CRM de las Cajas.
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
                  type="text"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar plato, menú del día, bebida, desechable o insumo..."
                  className="w-full h-9 pl-9 pr-3 border border-neutral-300 bg-white text-xs font-medium outline-none focus:border-neutral-900"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'TODOS', label: 'Todos POS' },
                    { id: 'MENU_DIA', label: 'Menú del Día' },
                    { id: 'PLATOS', label: 'Platos' },
                    { id: 'BEBIDAS', label: 'Bebidas' },
                    { id: 'DESECHABLES', label: 'Desechables' },
                    { id: 'INSUMOS', label: 'Insumos Catálogo' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCatTab(t.id)}
                    className={`px-2.5 py-1 text-[11px] font-bold border cursor-pointer ${
                      catTab === t.id
                        ? 'bg-neutral-900 text-white border-neutral-900'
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
                  <div className="p-3 bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold flex items-center gap-2">
                    <Utensils className="w-4 h-4" />
                    Armador Rápido de Menú del Día (Sopa + Principio + Proteína)
                  </div>

                  <div>
                    <div className="text-[11px] font-bold uppercase text-neutral-500 mb-1.5">1. Sopa (Opcional)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {menuDiaOpciones.sopas.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setMenuSopa(menuSopa === s.nombre ? '' : s.nombre)}
                          className={`px-2.5 py-1.5 text-xs font-semibold border cursor-pointer ${
                            menuSopa === s.nombre ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300'
                          }`}
                        >
                          {s.nombre}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-bold uppercase text-neutral-500 mb-1.5">2. Principio (Opcional)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {menuDiaOpciones.principios.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setMenuPrincipio(menuPrincipio === p.nombre ? '' : p.nombre)}
                          className={`px-2.5 py-1.5 text-xs font-semibold border cursor-pointer ${
                            menuPrincipio === p.nombre ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300'
                          }`}
                        >
                          {p.nombre}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-bold uppercase text-neutral-500 mb-1.5">3. Proteína *</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {menuDiaOpciones.proteinas.map((pr) => (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => setMenuProteina(pr)}
                          className={`p-2.5 text-left border cursor-pointer ${
                            menuProteina?.id === pr.id ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300 hover:bg-neutral-50'
                          }`}
                        >
                          <div className="text-xs font-bold">{pr.nombre}</div>
                          <div className="text-[11px] font-mono opacity-80">{formatMoney(pr.precio_total)}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleAgregarMenuDia}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    + Agregar Menú del Día al Pedido
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {filteredPool.map((it) => (
                    <button
                      key={`${it.kind}-${it.id}`}
                      type="button"
                      onClick={() =>
                        addToCart({
                          producto_id: it.kind === 'PROD' ? it.id : null,
                          insumo_id: it.kind === 'INSUMO' ? it.id : null,
                          codigo_producto: it.codigo,
                          nombre_producto: it.nombre,
                          categoria: it.categoria,
                          unidad: it.unidad,
                          precio_unitario: it.precio,
                        })
                      }
                      className="p-2.5 text-left border border-neutral-200 bg-white hover:border-neutral-900 hover:bg-neutral-50 flex flex-col justify-between min-h-[76px] cursor-pointer"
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

          {/* Derecha: Resumen de Cuenta + Fecha Entrega + Anotaciones */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-neutral-50">
            <div className="p-3 border-b border-neutral-200 bg-white grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="font-bold text-neutral-700 block mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Fecha de Entrega *
                </label>
                <input
                  type="date"
                  required
                  value={fechaEntrega}
                  onChange={(e) => setFechaEntrega(e.target.value)}
                  className="w-full h-8 px-2 border border-neutral-300 font-semibold bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-neutral-700 block mb-1">Hora / Modalidad</label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={horaSugerida}
                    onChange={(e) => setHoraSugerida(e.target.value)}
                    placeholder="12:30 PM"
                    className="w-20 h-8 px-1.5 border border-neutral-300 bg-white"
                  />
                  <select
                    value={modalidad}
                    onChange={(e) => setModalidad(e.target.value as any)}
                    className="flex-1 h-8 px-1.5 border border-neutral-300 bg-white font-semibold"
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
                  type="text"
                  value={anotaciones}
                  onChange={(e) => setAnotaciones(e.target.value)}
                  placeholder="Ej. Empacar por separado, incluir cubiertos, entregar en portería..."
                  className="w-full h-8 px-2.5 border border-neutral-300 bg-white"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-neutral-200 p-2 space-y-1">
              {cart.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-400">
                  Selecciona productos de la izquierda para armar la cuenta.
                </div>
              ) : (
                cart.map((c) => (
                  <div key={c.key} className="bg-white p-2.5 border border-neutral-200 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-neutral-900 truncate">{c.nombre_producto}</div>
                      {c.notas_item && <div className="text-[10.5px] text-neutral-500">{c.notas_item}</div>}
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
                        className="w-6 h-6 border border-neutral-300 flex items-center justify-center hover:bg-neutral-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center font-mono text-xs font-bold">{c.cantidad}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => prev.map((it) => (it.key === c.key ? { ...it, cantidad: it.cantidad + 1 } : it)))
                        }
                        className="w-6 h-6 border border-neutral-300 flex items-center justify-center hover:bg-neutral-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <span className="w-20 text-right font-mono text-xs font-extrabold text-neutral-900">
                        {formatMoney(c.cantidad * c.precio_unitario)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((it) => it.key !== c.key))}
                        className="p-1 text-neutral-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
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
                type="button"
                disabled={saving || cart.length === 0}
                onClick={() => void handleConfirmOrder()}
                className="w-full py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Enviar Pedido a Pedidos CRM (Cajas POS)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

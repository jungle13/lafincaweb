'use client';

import React, { useMemo, useState } from 'react';
import { Check, Layers, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { PosProductoGrupo, ProductoVenta } from './types';

interface DraftOption {
  id?: string;
  producto_ref_id?: string | null;
  nombre: string;
  precio_adicional: number;
  disponible: boolean;
  orden: number;
}

interface DraftGroup {
  id?: string;
  nombre: string;
  orden: number;
  obligatorio: boolean;
  min_selecciones: number;
  max_selecciones: number;
  opciones: DraftOption[];
}

interface PosCompoundConfigModalProps {
  producto: ProductoVenta;
  productosCatalogo: ProductoVenta[];
  busyAction: boolean;
  onClose: () => void;
  onSave: (payload: {
    producto_id: string;
    es_compuesto: boolean;
    precio_editable_pos: boolean;
    grupos: DraftGroup[];
  }) => Promise<void>;
}

const MENU_DIA_TEMPLATE: DraftGroup[] = [
  {
    nombre: 'Sopa',
    orden: 0,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    opciones: [
      { nombre: 'Sopa del Día', precio_adicional: 0, disponible: true, orden: 0 },
      { nombre: 'Sin Sopa', precio_adicional: 0, disponible: true, orden: 1 },
    ],
  },
  {
    nombre: 'Proteína',
    orden: 1,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    opciones: [
      { nombre: 'Carne Asada', precio_adicional: 0, disponible: true, orden: 0 },
      { nombre: 'Pechuga a la Plancha', precio_adicional: 0, disponible: true, orden: 1 },
      { nombre: 'Cerdo Asado', precio_adicional: 0, disponible: true, orden: 2 },
    ],
  },
  {
    nombre: 'Principio',
    orden: 2,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    opciones: [
      { nombre: 'Frijol', precio_adicional: 0, disponible: true, orden: 0 },
      { nombre: 'Lenteja', precio_adicional: 0, disponible: true, orden: 1 },
      { nombre: 'Ensalada / Tajada', precio_adicional: 0, disponible: true, orden: 2 },
    ],
  },
];

function toDraftGroups(grupos?: PosProductoGrupo[]): DraftGroup[] {
  if (!grupos || grupos.length === 0) return [];
  return [...grupos]
    .sort((a, b) => a.orden - b.orden)
    .map((g, gIdx) => ({
      id: g.id,
      nombre: g.nombre,
      orden: gIdx,
      obligatorio: g.obligatorio,
      min_selecciones: g.min_selecciones,
      max_selecciones: g.max_selecciones,
      opciones: [...(g.opciones || [])]
        .sort((a, b) => a.orden - b.orden)
        .map((o, oIdx) => ({
          id: o.id,
          producto_ref_id: o.producto_ref_id ?? null,
          nombre: o.nombre,
          precio_adicional: Number(o.precio_adicional || 0),
          disponible: o.disponible !== false,
          orden: oIdx,
        })),
    }));
}

export default function PosCompoundConfigModal({
  producto,
  productosCatalogo,
  busyAction,
  onClose,
  onSave,
}: PosCompoundConfigModalProps) {
  const [esCompuesto, setEsCompuesto] = useState<boolean>(Boolean(producto.es_compuesto));
  const [precioEditable, setPrecioEditable] = useState<boolean>(Boolean(producto.precio_editable_pos));
  const [grupos, setGrupos] = useState<DraftGroup[]>(() => toDraftGroups(producto.grupos_compuesto));
  const [importTargetIdx, setImportTargetIdx] = useState<number | null>(null);
  const [importSearch, setImportSearch] = useState('');

  const catalogMatches = useMemo(() => {
    const q = importSearch.trim().toLowerCase();
    return productosCatalogo
      .filter((p) => p.id !== producto.id)
      .filter(
        (p) =>
          !q ||
          p.nombre.toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q)
      )
      .slice(0, 24);
  }, [importSearch, producto.id, productosCatalogo]);

  const applyTemplate = () => {
    setEsCompuesto(true);
    setGrupos(MENU_DIA_TEMPLATE.map((g) => ({ ...g, opciones: g.opciones.map((o) => ({ ...o })) })));
  };

  const addGroup = () => {
    setEsCompuesto(true);
    setGrupos((prev) => [
      ...prev,
      {
        nombre: `Paso ${prev.length + 1}`,
        orden: prev.length,
        obligatorio: true,
        min_selecciones: 1,
        max_selecciones: 1,
        opciones: [{ nombre: 'Opción 1', precio_adicional: 0, disponible: true, orden: 0 }],
      },
    ]);
  };

  const removeGroup = (gIdx: number) => {
    setGrupos((prev) => prev.filter((_, idx) => idx !== gIdx).map((g, i) => ({ ...g, orden: i })));
  };

  const updateGroup = (gIdx: number, patch: Partial<DraftGroup>) => {
    setGrupos((prev) => prev.map((g, idx) => (idx === gIdx ? { ...g, ...patch } : g)));
  };

  const addOption = (gIdx: number, nombre = '', prodId?: string | null) => {
    setGrupos((prev) =>
      prev.map((g, idx) => {
        if (idx !== gIdx) return g;
        return {
          ...g,
          opciones: [
            ...g.opciones,
            {
              producto_ref_id: prodId ?? null,
              nombre: nombre || `Opción ${g.opciones.length + 1}`,
              precio_adicional: 0,
              disponible: true,
              orden: g.opciones.length,
            },
          ],
        };
      })
    );
  };

  const updateOption = (gIdx: number, oIdx: number, patch: Partial<DraftOption>) => {
    setGrupos((prev) =>
      prev.map((g, idx) =>
        idx !== gIdx
          ? g
          : {
              ...g,
              opciones: g.opciones.map((o, j) => (j === oIdx ? { ...o, ...patch } : o)),
            }
      )
    );
  };

  const removeOption = (gIdx: number, oIdx: number) => {
    setGrupos((prev) =>
      prev.map((g, idx) =>
        idx !== gIdx
          ? g
          : {
              ...g,
              opciones: g.opciones.filter((_, j) => j !== oIdx).map((o, j) => ({ ...o, orden: j })),
            }
      )
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave({
      producto_id: producto.id,
      es_compuesto: esCompuesto,
      precio_editable_pos: precioEditable,
      grupos: grupos.map((g, gIdx) => ({
        ...g,
        orden: gIdx,
        opciones: g.opciones
          .filter((o) => o.nombre.trim().length > 0)
          .map((o, oIdx) => ({ ...o, nombre: o.nombre.trim(), orden: oIdx })),
      })),
    });
  };

  return (
    <div className="fixed inset-0 z-[9995] bg-zinc-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-zinc-300 max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between bg-zinc-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-800">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-zinc-950">
                Configurar Plato Compuesto / Menú del Día
              </h3>
              <p className="text-[11px] text-zinc-500">
                Producto: <b className="text-zinc-800">{producto.nombre}</b>
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-zinc-50 p-3.5 rounded-xl border border-zinc-200">
            <label className="flex items-center gap-2.5 text-xs font-bold text-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={esCompuesto}
                onChange={(e) => setEsCompuesto(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              Activar asistente paso a paso al vender
            </label>
            <label className="flex items-center gap-2.5 text-xs font-bold text-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={precioEditable}
                onChange={(e) => setPrecioEditable(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              Permitir ajustar precio en caja (POS)
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={applyTemplate}
                className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Plantilla Menú del Día (Sopa + Proteína + Principio)
              </button>
              <button
                type="button"
                onClick={addGroup}
                className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar Paso / Categoría
              </button>
            </div>
            <span className="text-[11px] text-zinc-500">
              Desmarca opciones que no estén disponibles hoy sin borrarlas.
            </span>
          </div>

          {grupos.length === 0 ? (
            <div className="py-10 text-center border-2 border-dashed border-zinc-200 rounded-xl text-xs text-zinc-500">
              No hay pasos configurados. Haz clic en <b>Plantilla Menú del Día</b> o <b>Agregar Paso</b>.
            </div>
          ) : (
            <div className="space-y-4">
              {grupos.map((g, gIdx) => (
                <div key={gIdx} className="border border-zinc-200 rounded-xl overflow-hidden bg-white">
                  <div className="px-3.5 py-2.5 bg-zinc-100 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <span className="px-2 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-bold">
                        Paso {gIdx + 1}
                      </span>
                      <input
                        type="text"
                        value={g.nombre}
                        onChange={(e) => updateGroup(gIdx, { nombre: e.target.value })}
                        placeholder="Ej: Proteína, Sopa, Principio"
                        className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-xs font-bold flex-1"
                      />
                    </div>
                    <div className="flex items-center gap-3 text-[11px]">
                      <label className="flex items-center gap-1 font-semibold text-zinc-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={g.obligatorio}
                          onChange={(e) =>
                            updateGroup(gIdx, {
                              obligatorio: e.target.checked,
                              min_selecciones: e.target.checked ? 1 : 0,
                            })
                          }
                        />
                        Obligatorio
                      </label>
                      <button
                        type="button"
                        onClick={() => setImportTargetIdx(importTargetIdx === gIdx ? null : gIdx)}
                        className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold border border-blue-200 cursor-pointer"
                      >
                        + Importar del Catálogo
                      </button>
                      <button
                        type="button"
                        onClick={() => removeGroup(gIdx)}
                        className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        title="Eliminar paso"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {importTargetIdx === gIdx && (
                    <div className="p-3 bg-blue-50/70 border-b border-blue-200 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={importSearch}
                          onChange={(e) => setImportSearch(e.target.value)}
                          placeholder="Buscar plato o insumo existente (ej: carne, pollo, sopa)..."
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setImportTargetIdx(null)}
                          className="text-xs font-bold text-blue-800 px-2 cursor-pointer"
                        >
                          Cerrar
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                        {catalogMatches.map((prod) => (
                          <button
                            key={prod.id}
                            type="button"
                            onClick={() => addOption(gIdx, prod.nombre, prod.id)}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-600 hover:text-white border border-blue-200 text-[11px] font-semibold cursor-pointer transition-colors"
                          >
                            + {prod.nombre}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="p-3 space-y-2">
                    {g.opciones.map((o, oIdx) => (
                      <div key={oIdx} className="flex items-center gap-2">
                        <label
                          className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-600 shrink-0 cursor-pointer"
                          title="Disponible hoy"
                        >
                          <input
                            type="checkbox"
                            checked={o.disponible}
                            onChange={(e) => updateOption(gIdx, oIdx, { disponible: e.target.checked })}
                            className="w-4 h-4 accent-emerald-600"
                          />
                          Hoy
                        </label>
                        <input
                          type="text"
                          value={o.nombre}
                          onChange={(e) => updateOption(gIdx, oIdx, { nombre: e.target.value })}
                          placeholder="Nombre de la opción"
                          className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                            o.disponible ? 'border-zinc-300 bg-white' : 'border-zinc-200 bg-zinc-100 text-zinc-400 line-through'
                          }`}
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[11px] text-zinc-500">+$</span>
                          <input
                            type="number"
                            min={0}
                            step={500}
                            value={o.precio_adicional}
                            onChange={(e) => updateOption(gIdx, oIdx, { precio_adicional: Number(e.target.value || 0) })}
                            className="w-20 px-2 py-1.5 rounded-lg border border-zinc-300 text-xs font-bold tabular-nums text-right"
                            title="Recargo adicional si aplica"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeOption(gIdx, oIdx)}
                          className="p-1.5 text-zinc-400 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addOption(gIdx)}
                      className="text-[11px] font-bold text-blue-700 hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Añadir opción manual
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-zinc-300 bg-white text-xs font-semibold text-zinc-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busyAction}
            className="px-5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            {busyAction ? 'Guardando...' : 'Guardar Configuración'}
          </button>
        </div>
      </form>
    </div>
  );
}

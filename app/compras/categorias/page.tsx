'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';

interface CategoriaRow {
  id: string;
  codigo_slug: string;
  nombre: string;
  grupo_contable: 'COSTO_DIRECTO' | 'GASTO_OPERATIVO' | 'GASTO_ADMINISTRATIVO' | 'CUENTA_POR_COBRAR';
  cuenta_puc_codigo: string;
  es_gasto_fijo: boolean;
  aplica_facturas_proveedor: boolean;
  aplica_pos_caja_menor: boolean;
  orden_visual: number;
  activa: boolean;
  descripcion?: string | null;
}

interface PucRow {
  codigo: string;
  nombre: string;
  clase: string;
}

const GRUPOS: Array<{
  id: CategoriaRow['grupo_contable'];
  title: string;
  sub: string;
  badgeClass: string;
}> = [
  {
    id: 'COSTO_DIRECTO',
    title: 'Costos Directos (PUC 6140 / 7205)',
    sub: 'Materia prima, hielos, empaques y mano de obra directa de cocina.',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    id: 'GASTO_OPERATIVO',
    title: 'Gastos Operativos de Ventas y Restaurante (PUC 52xx)',
    sub: 'Arrendamiento, servicios públicos, gas, nómina operativa/GIT, aseo y mantenimiento.',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  {
    id: 'GASTO_ADMINISTRATIVO',
    title: 'Gastos Administrativos y Fijos (PUC 51xx)',
    sub: 'Nómina admin, seguridad social, SISO, contadora, Dataico, telefonía, internet, seguros e impuestos.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    id: 'CUENTA_POR_COBRAR',
    title: 'Cuentas por Cobrar — Créditos y Préstamos (PUC 13xx)',
    sub: 'Activos exigibles a empleados, socios/administradores y clientes (no distorsionan utilidad).',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
  },
];

export default function GestionCategoriasPage() {
  const [categorias, setCategorias] = useState<CategoriaRow[]>([]);
  const [pucCuentas, setPucCuentas] = useState<PucRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Nueva categoría
  const [newNombre, setNewNombre] = useState('');
  const [newGrupo, setNewGrupo] = useState<CategoriaRow['grupo_contable']>('GASTO_OPERATIVO');
  const [newPuc, setNewPuc] = useState('5295');
  const [newFijo, setNewFijo] = useState(false);
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  // Edición inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Partial<CategoriaRow>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/contabilidad/categorias?all=1', { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setCategorias(json.categorias || []);
        setPucCuentas(json.pucCuentas || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleGrupoChange = (g: CategoriaRow['grupo_contable']) => {
    setNewGrupo(g);
    if (g === 'COSTO_DIRECTO') setNewPuc('6140');
    else if (g === 'GASTO_OPERATIVO') setNewPuc('5295');
    else if (g === 'GASTO_ADMINISTRATIVO') setNewPuc('5195');
    else setNewPuc('1365');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNombre.trim()) return;
    setCreating(true);
    setMsg(null);
    try {
      const res = await fetch('/api/contabilidad/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: newNombre.trim(),
          grupo_contable: newGrupo,
          cuenta_puc_codigo: newPuc,
          es_gasto_fijo: newFijo,
          descripcion: newDesc.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error creando categoría');
      setNewNombre('');
      setNewDesc('');
      setNewFijo(false);
      setMsg({ type: 'ok', text: `Categoría "${json.categoria.nombre}" creada.` });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    setMsg(null);
    try {
      const res = await fetch('/api/contabilidad/categorias', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...editDraft }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error actualizando');
      setEditingId(null);
      setEditDraft({});
      setMsg({ type: 'ok', text: 'Categoría actualizada y sincronizada en el sistema.' });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    }
  };

  const handleDelete = async (cat: CategoriaRow) => {
    if (!window.confirm(`¿Eliminar o desactivar la categoría "${cat.nombre}"?`)) return;
    setMsg(null);
    try {
      const res = await fetch(`/api/contabilidad/categorias?id=${encodeURIComponent(cat.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error eliminando');
      setMsg({
        type: 'ok',
        text: json.message || `Categoría "${cat.nombre}" eliminada.`,
      });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    }
  };

  const byGrupo = useMemo(() => {
    return GRUPOS.map((g) => ({
      ...g,
      items: categorias.filter((c) => c.grupo_contable === g.id),
    }));
  }, [categorias]);

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[13px] text-[#52525B]">
            <Link href="/compras" className="hover:text-[#18181B] flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" />
              Facturas Proveedores
            </Link>
            <span>/</span>
            <Link href="/informes" className="hover:text-[#18181B]">
              Centro de Informes
            </Link>
          </div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[#18181B]">
            Categorías Contables Maestras (Costos, Gastos y CxC)
          </h1>
          <p className="text-[13.5px] text-[#52525B]">
            Crea, edita o reasigna las categorías disponibles en Facturas Proveedores, Salidas POS y Reportes Financieros.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          className="h-9 px-3.5 border border-[#D4D4D8] bg-white hover:bg-[#FAFAFA] text-[13px] font-medium text-[#18181B] flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {msg && (
        <div
          className={`px-3.5 py-2.5 border text-[13px] ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Formulario Nueva Categoría */}
      <form onSubmit={handleCreate} className="border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-3">
        <div className="text-[14px] font-medium text-[#18181B]">Agregar nueva categoría contable</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <input
            type="text"
            required
            value={newNombre}
            onChange={(e) => setNewNombre(e.target.value)}
            placeholder="Nombre (ej. Hielos, Publicidad...)"
            className="h-9 px-3 border border-[#D4D4D8] bg-white text-[13px] outline-none focus:border-[#18181B]"
          />
          <select
            value={newGrupo}
            onChange={(e) => handleGrupoChange(e.target.value as CategoriaRow['grupo_contable'])}
            className="h-9 px-2.5 border border-[#D4D4D8] bg-white text-[13px] outline-none"
          >
            <option value="COSTO_DIRECTO">Costo Directo (6140 / 7205)</option>
            <option value="GASTO_OPERATIVO">Gasto Operativo (52xx)</option>
            <option value="GASTO_ADMINISTRATIVO">Gasto Administrativo (51xx)</option>
            <option value="CUENTA_POR_COBRAR">Cuenta por Cobrar (13xx)</option>
          </select>
          <select
            value={newPuc}
            onChange={(e) => setNewPuc(e.target.value)}
            className="h-9 px-2.5 border border-[#D4D4D8] bg-white text-[13px] outline-none"
          >
            {pucCuentas.map((p) => (
              <option key={p.codigo} value={p.codigo}>
                {p.codigo} — {p.nombre}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Descripción breve (opcional)"
            className="h-9 px-3 border border-[#D4D4D8] bg-white text-[13px] outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[13px] text-[#3F3F46] cursor-pointer">
              <input
                type="checkbox"
                checked={newFijo}
                onChange={(e) => setNewFijo(e.target.checked)}
                className="w-4 h-4 accent-[#18181B]"
              />
              Gasto Fijo
            </label>
            <button
              type="submit"
              disabled={creating}
              className="h-9 px-4 bg-[#18181B] text-white text-[13px] font-medium flex items-center gap-1.5 hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Crear
            </button>
          </div>
        </div>
      </form>

      {/* Secciones por Grupo Contable */}
      <div className="space-y-4">
        {byGrupo.map((grp) => (
          <section key={grp.id} className="border border-[#E4E4E7] bg-white">
            <div className="px-4 py-3 border-b border-[#E4E4E7] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-medium text-[#18181B]">{grp.title}</h2>
                <p className="text-[12.5px] text-[#52525B]">{grp.sub}</p>
              </div>
              <span className={`px-2.5 py-0.5 border text-[12px] font-medium ${grp.badgeClass}`}>
                {grp.items.filter((i) => i.activa).length} activas
              </span>
            </div>

            <div className="eliana-table-wrap">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-[12px] font-medium text-[#52525B] bg-white">
                    <th className="py-2.5 px-4">Categoría</th>
                    <th className="py-2.5 px-3">Cuenta PUC</th>
                    <th className="py-2.5 px-3">Tipo</th>
                    <th className="py-2.5 px-3">Descripción</th>
                    <th className="py-2.5 px-3 text-center">Estado</th>
                    <th className="py-2.5 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F4F5] text-[13.5px]">
                  {grp.items.map((cat) => {
                    const isEd = editingId === cat.id;
                    return (
                      <tr key={cat.id} className={cat.activa ? 'hover:bg-[#FAFAFA]' : 'bg-zinc-50 opacity-60'}>
                        <td className="py-2.5 px-4 font-medium text-[#18181B]">
                          {isEd ? (
                            <input
                              type="text"
                              value={editDraft.nombre ?? cat.nombre}
                              onChange={(e) => setEditDraft((d) => ({ ...d, nombre: e.target.value }))}
                              className="h-8 w-full px-2 border border-[#D4D4D8] text-[13px]"
                            />
                          ) : (
                            cat.nombre
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {isEd ? (
                            <select
                              value={editDraft.cuenta_puc_codigo ?? cat.cuenta_puc_codigo}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, cuenta_puc_codigo: e.target.value }))
                              }
                              className="h-8 px-2 border border-[#D4D4D8] text-[12.5px] bg-white"
                            >
                              {pucCuentas.map((p) => (
                                <option key={p.codigo} value={p.codigo}>
                                  {p.codigo} — {p.nombre}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono text-[12.5px] text-[#3F3F46] bg-[#F4F4F5] px-2 py-0.5 border border-[#E4E4E7]">
                              {cat.cuenta_puc_codigo}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {isEd ? (
                            <label className="flex items-center gap-1.5 text-[12.5px]">
                              <input
                                type="checkbox"
                                checked={editDraft.es_gasto_fijo ?? cat.es_gasto_fijo}
                                onChange={(e) =>
                                  setEditDraft((d) => ({ ...d, es_gasto_fijo: e.target.checked }))
                                }
                              />
                              Fijo
                            </label>
                          ) : cat.es_gasto_fijo ? (
                            <span className="text-[12px] px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200">
                              Fijo
                            </span>
                          ) : (
                            <span className="text-[12px] text-[#71717A]">Variable</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[13px] text-[#52525B] max-w-xs truncate">
                          {isEd ? (
                            <input
                              type="text"
                              value={editDraft.descripcion ?? cat.descripcion ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, descripcion: e.target.value }))}
                              className="h-8 w-full px-2 border border-[#D4D4D8] text-[12.5px]"
                            />
                          ) : (
                            cat.descripcion || '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`text-[12px] px-2 py-0.5 border ${
                              cat.activa
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                            }`}
                          >
                            {cat.activa ? 'Activa' : 'Inactiva'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {isEd ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(cat.id)}
                                className="h-7 px-2.5 bg-[#18181B] text-white text-[12px] flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditDraft({});
                                }}
                                className="h-7 w-7 border border-[#D4D4D8] flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(cat.id);
                                  setEditDraft({
                                    nombre: cat.nombre,
                                    cuenta_puc_codigo: cat.cuenta_puc_codigo,
                                    es_gasto_fijo: cat.es_gasto_fijo,
                                    descripcion: cat.descripcion || '',
                                  });
                                }}
                                title="Editar categoría"
                                className="h-7 w-7 border border-[#E4E4E7] hover:bg-[#F4F4F5] flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5 text-[#3F3F46]" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(cat)}
                                title="Eliminar o desactivar"
                                className="h-7 w-7 border border-[#E4E4E7] hover:bg-rose-50 hover:border-rose-200 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

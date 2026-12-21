'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Edit2,
  FolderKanban,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import {
  findMissingLegacyCategories,
  normalizeCategoryKey,
  type PosCategoriaLike,
  type ProductoCatalogoLike,
} from '@/lib/posCatalogUnifiedHelpers';

export interface PosCategoriaRow extends PosCategoriaLike {
  id: string;
  nombre: string;
  es_inventariable: boolean;
  requiere_comanda: boolean;
  orden: number;
  activa: boolean;
}

export interface PosCategoriasManagerPanelProps {
  /** Lista opcional de productos para calcular conteos y detectar categorías legadas */
  productos?: ProductoCatalogoLike[];
  /** Callback al crear, editar, reordenar o eliminar categorías */
  onChanged?: () => Promise<void> | void;
  /** Título opcional del encabezado */
  title?: string;
}

export default function PosCategoriasManagerPanel({
  productos = [],
  onChanged,
  title = 'Categorías POS',
}: PosCategoriasManagerPanelProps) {
  const [categorias, setCategorias] = useState<PosCategoriaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  // Creación rápida
  const [newNombre, setNewNombre] = useState('');
  const [newInv, setNewInv] = useState(false);
  const [newComanda, setNewComanda] = useState(true);
  const [creating, setCreating] = useState(false);

  // Renombrado inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  // Confirmación inline 2 pasos y manejo 409
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [conflictDelete, setConflictDelete] = useState<{
    id: string;
    nombre: string;
    productosCount: number;
    reassignTo: string;
  } | null>(null);

  const loadCategorias = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await posFetch(`/api/admin-pos/categorias?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'No se pudieron cargar las categorías.');
      }
      const rows: PosCategoriaRow[] = Array.isArray(json.categorias)
        ? json.categorias.map((c: Partial<PosCategoriaRow>) => ({
            id: String(c.id || ''),
            nombre: String(c.nombre || '').trim().toUpperCase(),
            es_inventariable: Boolean(c.es_inventariable),
            requiere_comanda: c.requiere_comanda !== false,
            orden: Number(c.orden ?? 0),
            activa: c.activa !== false,
          }))
        : [];
      rows.sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'));
      setCategorias(rows);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando categorías POS.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCategorias();
  }, [loadCategorias]);

  const productCountsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of productos) {
      const key = normalizeCategoryKey(p.categoria);
      if (!key) continue;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [productos]);

  const legacyCategories = useMemo(
    () => findMissingLegacyCategories(productos, categorias),
    [productos, categorias]
  );

  const notifyChanged = async () => {
    await onChanged?.();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeCategoryKey(newNombre);
    if (!clean) return;
    try {
      setCreating(true);
      setFeedback(null);
      const nextOrden = categorias.length > 0 ? Math.max(...categorias.map((c) => c.orden)) + 1 : 1;
      const res = await posFetch('/api/admin-pos/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: clean,
          es_inventariable: newInv,
          requiere_comanda: newComanda,
          orden: nextOrden,
          activa: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Error creando categoría.');
      setNewNombre('');
      setNewInv(false);
      setNewComanda(true);
      await loadCategorias(true);
      await notifyChanged();
      setFeedback({ type: 'ok', text: `Categoría "${clean}" creada correctamente.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error creando categoría.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRegisterLegacy = async (nombreLegacy: string) => {
    try {
      setBusyId(`legacy:${nombreLegacy}`);
      setFeedback(null);
      const nextOrden = categorias.length > 0 ? Math.max(...categorias.map((c) => c.orden)) + 1 : 1;
      const res = await posFetch('/api/admin-pos/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: normalizeCategoryKey(nombreLegacy),
          es_inventariable: false,
          requiere_comanda: true,
          orden: nextOrden,
          activa: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo registrar.');
      await loadCategorias(true);
      await notifyChanged();
      setFeedback({ type: 'ok', text: `Categoría legada "${nombreLegacy}" registrada en pos_categorias.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando categoría legada.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const updateCategory = async (
    cat: PosCategoriaRow,
    patch: Partial<Pick<PosCategoriaRow, 'nombre' | 'es_inventariable' | 'requiere_comanda' | 'orden' | 'activa'>>,
    successMsg?: string
  ) => {
    try {
      setBusyId(cat.id);
      setFeedback(null);
      const res = await posFetch('/api/admin-pos/categorias', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: cat.id,
          old_nombre: cat.nombre,
          nombre: patch.nombre !== undefined ? normalizeCategoryKey(patch.nombre) : cat.nombre,
          es_inventariable: patch.es_inventariable ?? cat.es_inventariable,
          requiere_comanda: patch.requiere_comanda ?? cat.requiere_comanda,
          orden: patch.orden ?? cat.orden,
          activa: patch.activa ?? cat.activa,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Error actualizando categoría.');
      setEditingId(null);
      setConflictDelete(null);
      await loadCategorias(true);
      await notifyChanged();
      if (successMsg) setFeedback({ type: 'ok', text: successMsg });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error actualizando categoría.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReorder = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= categorias.length) return;
    const current = categorias[index];
    const neighbor = categorias[targetIdx];
    const currentOrd = current.orden === neighbor.orden ? index + 1 : current.orden;
    const neighborOrd = current.orden === neighbor.orden ? targetIdx + 1 : neighbor.orden;

    try {
      setBusyId(current.id);
      setFeedback(null);
      await Promise.all([
        posFetch('/api/admin-pos/categorias', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: current.id,
            nombre: current.nombre,
            orden: neighborOrd,
          }),
        }),
        posFetch('/api/admin-pos/categorias', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: neighbor.id,
            nombre: neighbor.nombre,
            orden: currentOrd,
          }),
        }),
      ]);
      await loadCategorias(true);
      await notifyChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error reordenando categorías.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (cat: PosCategoriaRow, reassignTo?: string) => {
    try {
      setBusyId(cat.id);
      setFeedback(null);
      const query = reassignTo
        ? `?id=${encodeURIComponent(cat.id)}&reassign_to=${encodeURIComponent(reassignTo)}`
        : `?id=${encodeURIComponent(cat.id)}`;
      const res = await posFetch(`/api/admin-pos/categorias${query}`, {
        method: 'DELETE',
      });
      const json = await res.json();

      if (res.status === 409) {
        const candidates = categorias.filter((c) => c.id !== cat.id && c.activa);
        setConfirmDeleteId(null);
        setConflictDelete({
          id: cat.id,
          nombre: cat.nombre,
          productosCount: Number(json?.productosCount || 0),
          reassignTo: candidates[0]?.nombre || '',
        });
        setFeedback({
          type: 'warn',
          text: json?.error || 'La categoría tiene productos asociados.',
        });
        return;
      }

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Error eliminando categoría.');
      }

      setConfirmDeleteId(null);
      setConflictDelete(null);
      await loadCategorias(true);
      await notifyChanged();
      setFeedback({
        type: 'ok',
        text: reassignTo
          ? `Categoría "${cat.nombre}" eliminada y sus productos reasignados a "${reassignTo}".`
          : `Categoría "${cat.nombre}" eliminada.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error eliminando categoría.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Encabezado y formulario de creación rápida */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
              {categorias.length} registradas
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadCategorias()}
            disabled={loading}
            className="h-8 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>

        <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newNombre}
            onChange={(e) => setNewNombre(e.target.value)}
            placeholder="Nueva categoría (Ej. ENTRADAS, POSTRES, DESECHABLES)"
            className="flex-1 min-w-[220px] h-9 px-3 rounded-lg border border-slate-200 focus:border-slate-400 outline-none bg-slate-50 focus:bg-white text-xs font-medium uppercase"
          />
          <label className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={newInv}
              onChange={(e) => setNewInv(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span className="text-[11px] font-medium text-slate-700">Controla Stock (F4)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={newComanda}
              onChange={(e) => setNewComanda(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span className="text-[11px] font-medium text-slate-700">Imprime Comanda</span>
          </label>
          <button
            type="submit"
            disabled={creating || !newNombre.trim()}
            className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Crear Categoría</span>
          </button>
        </form>

        {feedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Categorías legadas detectadas en productos sin fila en pos_categorias */}
      {legacyCategories.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-amber-900 font-semibold text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Categorías legadas detectadas en productos sin registro en <code className="font-mono">pos_categorias</code>:
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {legacyCategories.map((leg) => (
              <div
                key={leg.nombre}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-xs"
              >
                <span className="font-bold text-slate-900">{leg.nombre}</span>
                <span className="text-[10px] font-mono text-slate-500">({leg.count})</span>
                <button
                  type="button"
                  disabled={busyId === `legacy:${leg.nombre}`}
                  onClick={() => void handleRegisterLegacy(leg.nombre)}
                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                >
                  {busyId === `legacy:${leg.nombre}` ? 'Registrando...' : 'Registrar'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Panel de resolución 409 (desactivar o reasignar) */}
      {conflictDelete && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs text-amber-950">
              <strong>No se puede eliminar &quot;{conflictDelete.nombre}&quot;</strong> porque tiene{' '}
              <strong>{conflictDelete.productosCount}</strong> producto(s) asociado(s). Puedes desactivarla o
              reasignar esos productos a otra categoría antes de eliminarla.
            </div>
            <button
              type="button"
              onClick={() => setConflictDelete(null)}
              className="text-amber-700 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyId === conflictDelete.id}
              onClick={() => {
                const target = categorias.find((c) => c.id === conflictDelete.id);
                if (target) {
                  void updateCategory(
                    target,
                    { activa: false },
                    `Categoría "${target.nombre}" desactivada sin perder productos.`
                  );
                }
              }}
              className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Desactivar categoría
            </button>
            {categorias.filter((c) => c.id !== conflictDelete.id).length > 0 && (
              <>
                <span className="text-[11px] text-amber-900 font-medium">o reasignar productos a:</span>
                <select
                  value={conflictDelete.reassignTo}
                  onChange={(e) =>
                    setConflictDelete((prev) => (prev ? { ...prev, reassignTo: e.target.value } : null))
                  }
                  className="h-8 px-2.5 rounded-lg border border-amber-300 bg-white text-xs text-slate-800"
                >
                  {categorias
                    .filter((c) => c.id !== conflictDelete.id)
                    .map((c) => (
                      <option key={c.id} value={c.nombre}>
                        {c.nombre}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!conflictDelete.reassignTo || busyId === conflictDelete.id}
                  onClick={() => {
                    const target = categorias.find((c) => c.id === conflictDelete.id);
                    if (target) {
                      void handleDelete(target, conflictDelete.reassignTo);
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Reasignar y eliminar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tabla de categorías */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <div className="overflow-x-auto max-h-[calc(100vh-300px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-3 whitespace-nowrap">Orden</th>
                <th className="py-2.5 px-3">Nombre</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Productos</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Controla Stock (F4)</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Imprime Comanda Cocina</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Activa</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1" />
                    Cargando categorías POS...
                  </td>
                </tr>
              ) : categorias.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No hay categorías registradas aún.
                  </td>
                </tr>
              ) : (
                categorias.map((cat, idx) => {
                  const isBusy = busyId === cat.id;
                  const count = productCountsByCategory.get(cat.nombre) || 0;
                  const isEditing = editingId === cat.id;
                  const isConfirmingDel = confirmDeleteId === cat.id;

                  return (
                    <tr
                      key={cat.id}
                      className={`transition-colors ${
                        cat.activa ? 'hover:bg-slate-50/80' : 'bg-slate-50/60 text-slate-400'
                      }`}
                    >
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span className="font-mono text-[11px] w-5 text-center">{cat.orden}</span>
                          <button
                            type="button"
                            disabled={isBusy || idx === 0}
                            onClick={() => void handleReorder(idx, -1)}
                            title="Subir orden"
                            className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || idx === categorias.length - 1}
                            onClick={() => void handleReorder(idx, 1)}
                            title="Bajar orden"
                            className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </td>

                      <td className="py-2 px-3 font-semibold text-slate-900">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (!editingName.trim()) return;
                              void updateCategory(
                                cat,
                                { nombre: editingName },
                                `Categoría renombrada a "${normalizeCategoryKey(editingName)}".`
                              );
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              autoFocus
                              className="h-7 px-2 rounded border border-slate-300 text-xs font-bold uppercase bg-white outline-none focus:border-slate-500"
                            />
                            <button
                              type="submit"
                              disabled={isBusy}
                              className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                              title="Guardar nombre"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                              title="Cancelar"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        ) : (
                          <span className={cat.activa ? '' : 'line-through text-slate-400'}>{cat.nombre}</span>
                        )}
                      </td>

                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                          {count}
                        </span>
                      </td>

                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updateCategory(cat, { es_inventariable: !cat.es_inventariable })
                          }
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                            cat.es_inventariable
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          {cat.es_inventariable ? 'Sí' : 'No'}
                        </button>
                      </td>

                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updateCategory(cat, { requiere_comanda: !cat.requiere_comanda })
                          }
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                            cat.requiere_comanda
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          {cat.requiere_comanda ? 'Sí' : 'No'}
                        </button>
                      </td>

                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateCategory(cat, { activa: !cat.activa })}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                            cat.activa
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-slate-200 text-slate-600 border-slate-300'
                          }`}
                        >
                          {cat.activa ? 'Activa' : 'Inactiva'}
                        </button>
                      </td>

                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {isConfirmingDel ? (
                          <div className="inline-flex items-center gap-1">
                            <span className="text-[10px] font-semibold text-rose-700 mr-1">¿Eliminar?</span>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(cat)}
                              className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Sí
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingId(cat.id);
                                setEditingName(cat.nombre);
                              }}
                              title="Renombrar categoría"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(cat.id)}
                              title="Eliminar categoría"
                              className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
    </div>
  );
}

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import type {
  CategoriaPrincipal,
  GrupoPosSalida,
  NaturalezaGerencial,
  Subcategoria,
} from '@/types/categorias';

const NATURALEZAS: Array<{ value: NaturalezaGerencial; label: string; badge: string }> = [
  { value: 'COSTO_DIRECTO', label: 'Costo Directo', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { value: 'MANO_DE_OBRA', label: 'Mano de Obra', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
  { value: 'GASTO_OPERATIVO', label: 'Gasto Operativo', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { value: 'GASTO_FIJO', label: 'Gasto Fijo', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { value: 'GASTO_ADMINISTRATIVO', label: 'Gasto Administrativo', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'CUENTA_POR_COBRAR', label: 'Préstamos / CxC', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
];

const GRUPOS_POS: Array<{ value: GrupoPosSalida | ''; label: string }> = [
  { value: '', label: 'Sin botón POS' },
  { value: 'INSUMOS_COSTOS', label: '1. Insumos (Costos)' },
  { value: 'GASTOS', label: '2. Gastos' },
  { value: 'PAGO_TURNO', label: '3. Pago de Turno' },
  { value: 'PRESTAMOS_VALES', label: '4. Préstamos (Vales, Créditos)' },
];

export default function GestionCategoriasPage() {
  const [principales, setPrincipales] = useState<CategoriaPrincipal[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Crear Categoría Principal
  const [showNewPrincipal, setShowNewPrincipal] = useState(false);
  const [newPNombre, setNewPNombre] = useState('');
  const [newPNaturaleza, setNewPNaturaleza] = useState<NaturalezaGerencial>('GASTO_OPERATIVO');
  const [newPAplicaFactura, setNewPAplicaFactura] = useState(true);
  const [newPVisiblePos, setNewPVisiblePos] = useState(false);
  const [newPGrupoPos, setNewPGrupoPos] = useState<GrupoPosSalida | ''>('');
  const [newPPuc, setNewPPuc] = useState('');
  const [saving, setSaving] = useState(false);

  // Editar Principal inline
  const [editingPrincipalId, setEditingPrincipalId] = useState<string | null>(null);
  const [draftPrincipal, setDraftPrincipal] = useState<Partial<CategoriaPrincipal>>({});

  // Crear Subcategoría inline por principal
  const [addingSubForId, setAddingSubForId] = useState<string | null>(null);
  const [newSubNombre, setNewSubNombre] = useState('');
  const [newSubVisiblePos, setNewSubVisiblePos] = useState(true);
  const [newSubPuc, setNewSubPuc] = useState('');

  // Editar Subcategoría inline
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [draftSub, setDraftSub] = useState<Partial<Subcategoria>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await posFetch('/api/contabilidad/categorias?all=1', { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setPrincipales(json.principales || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreatePrincipal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPNombre.trim()) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await posFetch('/api/contabilidad/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: 'PRINCIPAL',
          nombre: newPNombre.trim(),
          naturaleza_gerencial: newPNaturaleza,
          aplica_factura_proveedor: newPAplicaFactura,
          visible_en_pos: newPVisiblePos,
          grupo_pos: newPVisiblePos ? (newPGrupoPos || null) : null,
          codigo_puc: newPPuc.trim() || null,
          orden_visual: (principales.length + 1) * 10,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error creando categoría principal');
      setNewPNombre('');
      setNewPPuc('');
      setShowNewPrincipal(false);
      setMsg({ type: 'ok', text: 'Categoría principal creada.' });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error creando categoría' });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePrincipal = async (id: string) => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await posFetch('/api/contabilidad/categorias', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: 'PRINCIPAL',
          id,
          ...draftPrincipal,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error actualizando categoría');
      setEditingPrincipalId(null);
      setMsg({ type: 'ok', text: 'Categoría principal actualizada.' });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error actualizando' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSub = async (principalId: string) => {
    if (!newSubNombre.trim()) return;
    setSaving(true);
    setMsg(null);
    try {
      const parent = principales.find((p) => p.id === principalId);
      const nextOrden = ((parent?.subcategorias?.length || 0) + 1) * 10;
      const res = await posFetch('/api/contabilidad/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: 'SUBCATEGORIA',
          categoria_principal_id: principalId,
          nombre: newSubNombre.trim(),
          visible_en_pos: newSubVisiblePos,
          codigo_puc: newSubPuc.trim() || null,
          orden_visual: nextOrden,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error creando subcategoría');
      setNewSubNombre('');
      setNewSubPuc('');
      setAddingSubForId(null);
      setMsg({ type: 'ok', text: 'Subcategoría agregada.' });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error creando subcategoría' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSub = async (id: string) => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await posFetch('/api/contabilidad/categorias', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: 'SUBCATEGORIA',
          id,
          ...draftSub,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error actualizando subcategoría');
      setEditingSubId(null);
      setMsg({ type: 'ok', text: 'Subcategoría actualizada.' });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error actualizando subcategoría' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (level: 'PRINCIPAL' | 'SUBCATEGORIA', id: string, nombre: string) => {
    if (!confirm(`¿Eliminar o desactivar "${nombre}"? Si tiene movimientos históricos, se desactivará sin perder datos.`)) {
      return;
    }
    setMsg(null);
    try {
      const res = await posFetch(`/api/contabilidad/categorias?level=${level}&id=${id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error eliminando');
      setMsg({
        type: 'ok',
        text: json.message || (json.deleted ? `"${nombre}" eliminada.` : `"${nombre}" desactivada.`),
      });
      await loadData();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error eliminando' });
    }
  };

  const movePrincipal = async (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= principales.length) return;
    const copy = [...principales];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    const items = copy.map((p, i) => ({ id: p.id, orden_visual: (i + 1) * 10 }));
    setPrincipales(copy);
    await posFetch('/api/contabilidad/categorias', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 'REORDER', target: 'PRINCIPAL', items }),
    });
  };

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-900 p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-neutral-200 p-4">
          <div className="flex items-center gap-3">
            <Link
              href="/compras"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Facturas Proveedores
            </Link>
            <div>
              <h1 className="text-[18px] font-bold tracking-tight">Categorías y Subcategorías</h1>
              <p className="text-[12px] text-neutral-500">
                Estructura parametrizable para Facturas Proveedores, Salidas de Caja POS e Informes.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
            <button
              type="button"
              onClick={() => setShowNewPrincipal((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Nueva Categoría Principal
            </button>
          </div>
        </div>

        {msg && (
          <div
            className={`px-4 py-2.5 text-[12.5px] font-medium border flex items-center justify-between ${
              msg.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <span>{msg.text}</span>
            <button type="button" onClick={() => setMsg(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Formulario Nueva Categoría Principal */}
        {showNewPrincipal && (
          <form
            onSubmit={handleCreatePrincipal}
            className="bg-white border border-neutral-300 p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Nombre Categoría Principal *</label>
              <input
                type="text"
                required
                value={newPNombre}
                onChange={(e) => setNewPNombre(e.target.value)}
                placeholder="Ej. GASTOS DE MERCADEO"
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Naturaleza</label>
              <select
                value={newPNaturaleza}
                onChange={(e) => setNewPNaturaleza(e.target.value as NaturalezaGerencial)}
                className="w-full h-9 px-2 text-[12.5px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
              >
                {NATURALEZAS.map((n) => (
                  <option key={n.value} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Botón Caja POS</label>
              <select
                value={newPVisiblePos ? newPGrupoPos : ''}
                onChange={(e) => {
                  const val = e.target.value as GrupoPosSalida | '';
                  setNewPGrupoPos(val);
                  setNewPVisiblePos(Boolean(val));
                }}
                className="w-full h-9 px-2 text-[12.5px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
              >
                {GRUPOS_POS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Código PUC (Opcional)</label>
              <input
                type="text"
                value={newPPuc}
                onChange={(e) => setNewPPuc(e.target.value)}
                placeholder="Ej. 5235"
                className="w-full h-9 px-2.5 text-[12.5px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2 justify-end">
              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-neutral-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newPAplicaFactura}
                  onChange={(e) => setNewPAplicaFactura(e.target.checked)}
                />
                En Facturas
              </label>
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-4 bg-neutral-900 text-white text-[12.5px] font-semibold hover:bg-neutral-800 disabled:opacity-50"
              >
                Crear
              </button>
            </div>
          </form>
        )}

        {/* Listado Jerárquico */}
        <div className="space-y-4">
          {principales.map((prin, idx) => {
            const nat = NATURALEZAS.find((n) => n.value === prin.naturaleza_gerencial);
            const isEditingPrin = editingPrincipalId === prin.id;
            const subs = prin.subcategorias || [];

            return (
              <div
                key={prin.id}
                className={`bg-white border ${prin.activa ? 'border-neutral-200' : 'border-neutral-200 opacity-60'}`}
              >
                {/* Cabecera Categoría Principal */}
                <div className="p-3.5 bg-neutral-50/70 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
                  {isEditingPrin ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={draftPrincipal.nombre ?? ''}
                        onChange={(e) => setDraftPrincipal({ ...draftPrincipal, nombre: e.target.value })}
                        className="h-8 px-2.5 text-[13px] font-bold border border-neutral-400 bg-white min-w-[240px]"
                      />
                      <select
                        value={draftPrincipal.naturaleza_gerencial ?? prin.naturaleza_gerencial}
                        onChange={(e) =>
                          setDraftPrincipal({
                            ...draftPrincipal,
                            naturaleza_gerencial: e.target.value as NaturalezaGerencial,
                          })
                        }
                        className="h-8 px-2 text-[12px] border border-neutral-300 bg-white"
                      >
                        {NATURALEZAS.map((n) => (
                          <option key={n.value} value={n.value}>
                            {n.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={draftPrincipal.visible_en_pos ? (draftPrincipal.grupo_pos || '') : ''}
                        onChange={(e) => {
                          const val = e.target.value as GrupoPosSalida | '';
                          setDraftPrincipal({
                            ...draftPrincipal,
                            visible_en_pos: Boolean(val),
                            grupo_pos: val || null,
                          });
                        }}
                        className="h-8 px-2 text-[12px] border border-neutral-300 bg-white"
                      >
                        {GRUPOS_POS.map((g) => (
                          <option key={g.value} value={g.value}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                      <label className="inline-flex items-center gap-1 text-[11.5px]">
                        <input
                          type="checkbox"
                          checked={Boolean(draftPrincipal.aplica_factura_proveedor)}
                          onChange={(e) =>
                            setDraftPrincipal({ ...draftPrincipal, aplica_factura_proveedor: e.target.checked })
                          }
                        />
                        Facturas
                      </label>
                      <input
                        type="text"
                        value={draftPrincipal.codigo_puc ?? ''}
                        onChange={(e) => setDraftPrincipal({ ...draftPrincipal, codigo_puc: e.target.value })}
                        placeholder="PUC (opc.)"
                        className="h-8 w-20 px-2 text-[12px] border border-neutral-300 bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleSavePrincipal(prin.id)}
                        className="h-8 px-2.5 bg-emerald-600 text-white text-[12px] font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPrincipalId(null)}
                        className="h-8 px-2 border border-neutral-300 bg-white text-[12px]"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-bold text-neutral-900">{prin.nombre}</span>
                        {nat && (
                          <span className={`px-2 py-0.5 text-[10.5px] font-semibold border ${nat.badge}`}>
                            {nat.label}
                          </span>
                        )}
                        {prin.aplica_factura_proveedor && (
                          <span className="px-2 py-0.5 text-[10.5px] font-medium bg-neutral-100 text-neutral-700 border border-neutral-200">
                            Facturas Proveedores
                          </span>
                        )}
                        {prin.visible_en_pos && (
                          <span className="px-2 py-0.5 text-[10.5px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                            POS: {GRUPOS_POS.find((g) => g.value === prin.grupo_pos)?.label || 'Visible'}
                          </span>
                        )}
                        {prin.codigo_puc && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono bg-neutral-100 text-neutral-500">
                            PUC {prin.codigo_puc}
                          </span>
                        )}
                        {!prin.activa && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold bg-rose-100 text-rose-700">
                            Inactiva
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => movePrincipal(idx, -1)}
                          disabled={idx === 0}
                          title="Subir"
                          className="p-1.5 text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePrincipal(idx, 1)}
                          disabled={idx === principales.length - 1}
                          title="Bajar"
                          className="p-1.5 text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingSubForId(prin.id);
                            setNewSubVisiblePos(prin.visible_en_pos);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold bg-white border border-neutral-300 hover:bg-neutral-100"
                        >
                          <Plus className="w-3 h-3" /> Subcategoría
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPrincipalId(prin.id);
                            setDraftPrincipal(prin);
                          }}
                          title="Editar"
                          className="p-1.5 text-neutral-500 hover:text-neutral-900"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete('PRINCIPAL', prin.id, prin.nombre)}
                          title="Eliminar / Desactivar"
                          className="p-1.5 text-neutral-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Form inline nueva Subcategoría */}
                {addingSubForId === prin.id && (
                  <div className="px-4 py-2.5 bg-emerald-50/50 border-b border-neutral-200 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      autoFocus
                      value={newSubNombre}
                      onChange={(e) => setNewSubNombre(e.target.value)}
                      placeholder="Nombre de nueva subcategoría..."
                      className="h-8 px-2.5 text-[12.5px] border border-neutral-300 bg-white min-w-[220px]"
                    />
                    <input
                      type="text"
                      value={newSubPuc}
                      onChange={(e) => setNewSubPuc(e.target.value)}
                      placeholder="PUC (opcional)"
                      className="h-8 w-28 px-2 text-[12px] border border-neutral-300 bg-white"
                    />
                    <label className="inline-flex items-center gap-1.5 text-[11.5px] text-neutral-700">
                      <input
                        type="checkbox"
                        checked={newSubVisiblePos}
                        onChange={(e) => setNewSubVisiblePos(e.target.checked)}
                      />
                      Visible en POS
                    </label>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleCreateSub(prin.id)}
                      className="h-8 px-3 bg-neutral-900 text-white text-[12px] font-semibold"
                    >
                      Agregar
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingSubForId(null)}
                      className="h-8 px-2.5 border border-neutral-300 bg-white text-[12px]"
                    >
                      Cancelar
                    </button>
                  </div>
                )}

                {/* Tabla de Subcategorías */}
                <div className="divide-y divide-neutral-100">
                  {subs.length === 0 ? (
                    <div className="px-4 py-3 text-[12px] text-neutral-400">
                      Sin subcategorías. Agrega una con el botón &ldquo;+ Subcategoría&rdquo;.
                    </div>
                  ) : (
                    subs.map((sub) => {
                      const isEditingSub = editingSubId === sub.id;
                      return (
                        <div
                          key={sub.id}
                          className={`px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] ${
                            sub.activa ? 'hover:bg-neutral-50' : 'opacity-50 bg-neutral-50'
                          }`}
                        >
                          {isEditingSub ? (
                            <div className="flex-1 flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={draftSub.nombre ?? ''}
                                onChange={(e) => setDraftSub({ ...draftSub, nombre: e.target.value })}
                                className="h-7 px-2 text-[12.5px] border border-neutral-400 bg-white min-w-[200px]"
                              />
                              <input
                                type="text"
                                value={draftSub.codigo_puc ?? ''}
                                onChange={(e) => setDraftSub({ ...draftSub, codigo_puc: e.target.value })}
                                placeholder="PUC (opc.)"
                                className="h-7 w-24 px-2 text-[12px] border border-neutral-300 bg-white"
                              />
                              <label className="inline-flex items-center gap-1 text-[11.5px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(draftSub.visible_en_pos)}
                                  onChange={(e) =>
                                    setDraftSub({ ...draftSub, visible_en_pos: e.target.checked })
                                  }
                                />
                                Visible POS
                              </label>
                              <button
                                type="button"
                                onClick={() => handleSaveSub(sub.id)}
                                className="h-7 px-2.5 bg-emerald-600 text-white text-[11.5px] font-semibold"
                              >
                                Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSubId(null)}
                                className="h-7 px-2 border border-neutral-300 bg-white text-[11.5px]"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-neutral-400" />
                                <span className="font-medium text-neutral-800">{sub.nombre}</span>
                                {sub.codigo_puc && (
                                  <span className="text-[10px] font-mono text-neutral-400">
                                    PUC {sub.codigo_puc}
                                  </span>
                                )}
                                {prin.visible_en_pos && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 border ${
                                      sub.visible_en_pos
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-neutral-100 text-neutral-500 border-neutral-200'
                                    }`}
                                  >
                                    {sub.visible_en_pos ? 'POS Activo' : 'Oculta en POS'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSubId(sub.id);
                                    setDraftSub(sub);
                                  }}
                                  className="p-1 text-neutral-400 hover:text-neutral-900"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete('SUBCATEGORIA', sub.id, sub.nombre)}
                                  className="p-1 text-neutral-400 hover:text-rose-600"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

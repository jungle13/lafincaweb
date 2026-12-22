'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import {
  canDeactivateOrDeleteCliente,
  filterClientesAdmin,
  type ClientesAdminStatusFilter,
  type PosClienteAdminRecord,
} from '@/lib/posAdminUsersClientsHelpers';

export interface AdminClientesPanelProps {
  onChanged?: () => Promise<void> | void;
  notify?: (type: 'ok' | 'err', text: string) => void;
  title?: string;
}

const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

function formatCop(value?: number | null): string {
  return copFormatter.format(Math.max(0, Math.round(Number(value || 0))));
}

export default function AdminClientesPanel({
  onChanged,
  notify,
  title = 'Directorio de Clientes POS',
}: AdminClientesPanelProps) {
  const [clientes, setClientes] = useState<PosClienteAdminRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ClientesAdminStatusFilter>('ACTIVOS');

  // Confirmación inline de 2 clics sin diálogos nativos
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal crear/editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSaldo, setEditingSaldo] = useState(0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [barrio, setBarrio] = useState('');
  const [etiqueta, setEtiqueta] = useState('DOMICILIO');
  const [notas, setNotas] = useState('');
  const [activo, setActivo] = useState(true);

  const emitNotify = useCallback((type: 'ok' | 'err', text: string) => {
    if (notifyRef.current) {
      notifyRef.current(type, text);
    } else {
      setLocalMsg({ type, text });
      setTimeout(() => setLocalMsg(null), 3500);
    }
  }, []);

  const loadClientes = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await posFetch(`/api/admin-pos/clientes?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        const errText = data?.error || `No se pudieron cargar los clientes (HTTP ${res.status}).`;
        setLoadError(errText);
        emitNotify('err', errText);
        return;
      }
      setClientes(Array.isArray(data.clientes) ? data.clientes : []);
    } catch {
      const errText = 'Error de conexión al cargar clientes.';
      setLoadError(errText);
      emitNotify('err', errText);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClientes();
  }, [loadClientes]);

  const counts = useMemo(() => {
    let activos = 0;
    let conSaldo = 0;
    let inactivos = 0;
    let totalCartera = 0;
    for (const c of clientes) {
      if (c.activo !== false) activos += 1;
      else inactivos += 1;
      const saldo = Math.max(0, Number(c.saldo_cartera || 0));
      if (saldo > 0) {
        conSaldo += 1;
        totalCartera += saldo;
      }
    }
    return { activos, conSaldo, inactivos, todos: clientes.length, totalCartera };
  }, [clientes]);

  const filtered = useMemo(
    () => filterClientesAdmin(clientes, { query, statusFilter }),
    [clientes, query, statusFilter]
  );

  const openCreateModal = () => {
    setEditingId(null);
    setEditingSaldo(0);
    setNombre('');
    setTelefono('');
    setDireccion('');
    setBarrio('');
    setEtiqueta('DOMICILIO');
    setNotas('');
    setActivo(true);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (c: PosClienteAdminRecord) => {
    setEditingId(c.id);
    setEditingSaldo(Math.max(0, Number(c.saldo_cartera || 0)));
    setNombre(c.nombre || '');
    setTelefono(c.telefono || '');
    setDireccion(c.direccion || '');
    setBarrio(c.barrio || '');
    setEtiqueta(c.etiqueta || 'DOMICILIO');
    setNotas(c.notas || '');
    setActivo(c.activo !== false);
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (editingId && !activo) {
      const guard = canDeactivateOrDeleteCliente(editingSaldo);
      if (!guard.allowed) {
        setFormError(guard.error);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        nombre: nombre.trim(),
        telefono: telefono.trim(),
        direccion: direccion.trim(),
        barrio: barrio.trim(),
        etiqueta: etiqueta.trim() || 'DOMICILIO',
        notas: notas.trim(),
        activo,
      };
      const res = await posFetch('/api/admin-pos/clientes', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setFormError(data?.error || 'No se pudo guardar el cliente.');
        return;
      }
      setModalOpen(false);
      emitNotify('ok', editingId ? 'Cliente actualizado.' : 'Cliente creado.');
      await loadClientes();
      if (onChanged) await onChanged();
    } catch {
      setFormError('Error de conexión al guardar cliente.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: PosClienteAdminRecord) => {
    const guard = canDeactivateOrDeleteCliente(c.saldo_cartera);
    if (!guard.allowed) {
      emitNotify('err', guard.error);
      setConfirmDeleteId(null);
      return;
    }

    setBusyId(c.id);
    try {
      const res = await posFetch(
        `/api/admin-pos/clientes?id=${encodeURIComponent(c.id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        emitNotify('err', data?.error || 'No se pudo eliminar el cliente.');
      } else {
        emitNotify(
          'ok',
          data.softDeleted
            ? `${c.nombre} desactivado (tiene historial).`
            : `${c.nombre} eliminado.`
        );
        setConfirmDeleteId(null);
        await loadClientes();
        if (onChanged) await onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E4E4E7] overflow-hidden">
        {/* Encabezado */}
        <div className="px-5 py-4 border-b border-[#E4E4E7] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#111111]">{title}</h2>
            <p className="text-[11px] text-[#52525B] mt-0.5">
              Fuente maestra de Domicilios y Cartera (F12). Saldo total en cartera:{' '}
              <span className="font-mono font-bold text-[#BE123C]">
                {formatCop(counts.totalCartera)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.05em] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo Cliente
          </button>
        </div>

        {localMsg && (
          <div
            className={`mx-4 mt-3 px-3.5 py-2 text-xs font-semibold border ${
              localMsg.type === 'ok'
                ? 'bg-[#EAF6EF] text-[#15803D] border-[#B9DEC8]'
                : 'bg-[#FBECEE] text-[#BE123C] border-[#E7BDC5]'
            }`}
          >
            {localMsg.text}
          </div>
        )}

        {/* Buscador y chips de filtro */}
        <div className="p-4 border-b border-[#E4E4E7] bg-[#FAFAFA] space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nombre, teléfono, dirección o barrio..."
              className="w-full h-9 pl-9 pr-3 border border-[#E4E4E7] bg-white text-xs text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'ACTIVOS', label: `Activos (${counts.activos})` },
                { id: 'CON_SALDO', label: `Con saldo en cartera (${counts.conSaldo})` },
                { id: 'INACTIVOS', label: `Inactivos (${counts.inactivos})` },
                { id: 'TODOS', label: `Todos (${counts.todos})` },
              ] as const
            ).map((chip) => {
              const active = statusFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStatusFilter(chip.id)}
                  className={`px-3 py-1.5 text-[11px] font-semibold border cursor-pointer transition-colors ${
                    active
                      ? chip.id === 'CON_SALDO'
                        ? 'bg-[#BE123C] text-white border-[#BE123C]'
                        : 'bg-[#111111] text-white border-[#111111]'
                      : 'bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#111111] hover:text-[#111111]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tabla */}
        {loading ? (
          <div className="p-8 text-center font-mono text-xs text-[#52525B]">
            Cargando clientes y saldos de cartera...
          </div>
        ) : loadError ? (
          <div className="p-6 m-4 border border-[#E7BDC5] bg-[#FBECEE] text-[#BE123C] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs font-semibold">{loadError}</div>
            <button
              type="button"
              onClick={() => void loadClientes()}
              className="px-4 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.06em] cursor-pointer shrink-0"
            >
              Reintentar
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#71717A]">
            No hay clientes que coincidan con los filtros seleccionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#E4E4E7] text-[#52525B] font-mono text-[10px] uppercase">
                <tr>
                  <th className="py-3 px-4">Cliente</th>
                  <th className="py-3 px-4">Teléfono</th>
                  <th className="py-3 px-4">Dirección / Barrio</th>
                  <th className="py-3 px-4 text-right">Saldo Cartera</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {filtered.map((c) => {
                  const saldo = Math.max(0, Number(c.saldo_cartera || 0));
                  const hasSaldo = saldo > 0;
                  const isActive = c.activo !== false;
                  const confirmingDelete = confirmDeleteId === c.id;

                  return (
                    <tr
                      key={c.id}
                      className={`hover:bg-[#FAFAFA]/70 ${!isActive ? 'bg-slate-50/80 opacity-80' : ''}`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-bold text-[#111111]">{c.nombre}</div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F4F4F5] text-[#52525B] border border-[#E4E4E7]">
                            {c.etiqueta || 'DOMICILIO'}
                          </span>
                          {c.notas && (
                            <span className="text-[11px] text-[#71717A] truncate max-w-[180px]">
                              {c.notas}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[#111111]">
                        {c.telefono || '—'}
                      </td>
                      <td className="py-3 px-4 text-[#52525B]">
                        <div>{c.direccion || '—'}</div>
                        {c.barrio && (
                          <div className="text-[11px] text-[#71717A]">{c.barrio}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono">
                        <span
                          className={`inline-block px-2 py-0.5 font-bold ${
                            hasSaldo
                              ? 'bg-[#FBECEE] text-[#BE123C] border border-[#E7BDC5]'
                              : 'text-[#52525B]'
                          }`}
                        >
                          {formatCop(saldo)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border ${
                            isActive
                              ? 'bg-[#EAF6EF] text-[#15803D] border-[#B9DEC8]'
                              : 'bg-[#FBECEE] text-[#BE123C] border-[#E7BDC5]'
                          }`}
                        >
                          {isActive ? (
                            <UserCheck className="w-3 h-3" />
                          ) : (
                            <UserX className="w-3 h-3" />
                          )}
                          {isActive ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {confirmingDelete ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === c.id}
                                onClick={() => void handleDelete(c)}
                                className="px-2 py-1 text-[10px] font-mono font-bold uppercase bg-[#BE123C] text-white cursor-pointer"
                              >
                                Sí, eliminar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 text-[10px] font-mono border border-[#E4E4E7] bg-white cursor-pointer"
                              >
                                No
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(c)}
                                title="Editar cliente"
                                className="p-1.5 border border-[#E4E4E7] bg-white hover:bg-[#FAFAFA] text-[#111111] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={hasSaldo}
                                onClick={() => setConfirmDeleteId(c.id)}
                                title={
                                  hasSaldo
                                    ? 'Bloqueado: tiene saldo pendiente en cartera'
                                    : 'Desactivar o eliminar cliente'
                                }
                                className={`p-1.5 border ${
                                  hasSaldo
                                    ? 'border-[#E7BDC5] bg-[#FBECEE] text-[#BE123C] opacity-60 cursor-not-allowed'
                                    : 'border-[#E4E4E7] bg-white hover:bg-[#FBECEE] text-[#71717A] hover:text-[#BE123C] cursor-pointer'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Crear / Editar Cliente */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="bg-white border border-[#E4E4E7] max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-3.5 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2.5">
              <h3 className="text-sm font-bold text-[#111111]">
                {editingId ? 'Editar Cliente POS' : 'Nuevo Cliente POS'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#71717A] hover:text-[#111111] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block font-bold text-[#111111] mb-1">Nombre completo</label>
              <input
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Carlos Pérez"
                className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-[#111111] mb-1">Teléfono</label>
                <input
                  type="tel"
                  required
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="Ej: 300 123 4567"
                  className="w-full h-9 px-3 border border-[#E4E4E7] font-mono outline-none focus:border-[#111111]"
                />
              </div>
              <div>
                <label className="block font-bold text-[#111111] mb-1">Etiqueta</label>
                <select
                  value={etiqueta}
                  onChange={(e) => setEtiqueta(e.target.value)}
                  className="w-full h-9 px-3 border border-[#E4E4E7] bg-white outline-none focus:border-[#111111]"
                >
                  <option value="DOMICILIO">DOMICILIO</option>
                  <option value="CREDITO">CREDITO</option>
                  <option value="FRECUENTE">FRECUENTE</option>
                  <option value="EMPRESA">EMPRESA</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-bold text-[#111111] mb-1">Dirección domicilio</label>
              <input
                type="text"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                placeholder="Ej: Cra 10 # 12-34 Apto 201"
                className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
              />
            </div>

            <div>
              <label className="block font-bold text-[#111111] mb-1">Barrio</label>
              <input
                type="text"
                value={barrio}
                onChange={(e) => setBarrio(e.target.value)}
                placeholder="Ej: Centro"
                className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
              />
            </div>

            <div>
              <label className="block font-bold text-[#111111] mb-1">Notas (opcional)</label>
              <input
                type="text"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Referencias de entrega o crédito"
                className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
              />
            </div>

            <div className="border border-[#E4E4E7] bg-[#FAFAFA] p-3 space-y-1.5">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={activo}
                  disabled={editingSaldo > 0}
                  onChange={(e) => setActivo(e.target.checked)}
                  className="w-4 h-4"
                />
                <span className="font-bold text-[#111111]">
                  Activo (habilitado para domicilios y crédito)
                </span>
              </label>
              {editingSaldo > 0 && (
                <p className="flex items-center gap-1.5 text-[11px] text-[#BE123C] font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Saldo pendiente de {formatCop(editingSaldo)}: no se puede desactivar hasta saldar cartera.
                </p>
              )}
            </div>

            {formError && (
              <div className="px-3 py-2 bg-[#FBECEE] border border-[#E7BDC5] text-[#BE123C] font-semibold">
                {formError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E4E7]">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 h-9 border border-[#E4E4E7] bg-white text-[#52525B] font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {saving ? 'Guardando...' : 'Guardar Cliente'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

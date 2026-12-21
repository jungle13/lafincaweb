'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Edit3,
  MapPin,
  Phone,
  Save,
  Search,
  StickyNote,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  findDuplicateClienteByPhone,
  normalizePhoneDigits,
  normalizeSearchText,
  searchPosClientes,
  validatePosClienteInput,
} from '@/lib/posClientesUtils';
import type { ClienteCreditoResumen, PosCliente } from '@/components/pos/types';

export type PosClientsFilterMode = 'ACTIVOS' | 'CON_SALDO' | 'INACTIVOS' | 'TODOS';

export interface PosClientsReturnContext {
  returnTo: 'VENTAS' | 'CARTERA' | 'TICKET';
  initialQuery?: string;
  ordenConsecutivo?: string | null;
}

export interface PosClienteFormDraft {
  nombre: string;
  telefono: string;
  direccion: string;
  notas: string;
}

export interface PosClienteSavePayload {
  id?: string;
  nombre: string;
  telefono: string;
  direccion: string;
  notas: string;
}

export interface PosClientsModuleViewProps {
  clientes: PosCliente[];
  creditosClientes: ClienteCreditoResumen[];
  busyAction?: boolean;
  returnContext?: PosClientsReturnContext | null;
  hasActiveOrder?: boolean;
  activeOrderConsecutivo?: string | null;
  onCreateCliente: (payload: Omit<PosClienteSavePayload, 'id'>) => Promise<PosCliente>;
  onUpdateCliente: (payload: PosClienteSavePayload & { id: string }) => Promise<PosCliente>;
  onDeleteOrDeactivateCliente: (cliente: PosCliente, saldoCartera: number) => Promise<void>;
  onUseClienteInTicket: (cliente: PosCliente) => void;
  onCancelReturnContext?: () => void;
}

const formatMoney = (val: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Math.round(Number(val) || 0));

/**
 * Cruza un cliente con los resúmenes de cartera usando:
 * 1) `cliente_id` exacto
 * 2) fallback por `telefono_normalizado` (>= 7 dígitos)
 * 3) fallback por nombre normalizado exacto
 */
export function getClienteSaldoCartera(
  cliente: Pick<PosCliente, 'id' | 'nombre' | 'telefono' | 'telefono_normalizado'>,
  creditosClientes: ReadonlyArray<ClienteCreditoResumen>
): number {
  if (!cliente || !Array.isArray(creditosClientes) || creditosClientes.length === 0) return 0;

  const targetId = String(cliente.id || '').trim();
  const targetPhone = normalizePhoneDigits(cliente.telefono_normalizado || cliente.telefono);
  const targetName = normalizeSearchText(cliente.nombre);

  let matchedSaldo = 0;
  for (const cred of creditosClientes) {
    if (!cred) continue;
    const credId = String(cred.cliente_id || '').trim();
    const credPhone = normalizePhoneDigits(cred.cliente_telefono);
    const credName = normalizeSearchText(cred.cliente_nombre);

    const idMatch = Boolean(targetId && credId && targetId === credId);
    const phoneMatch =
      !credId &&
      targetPhone.length >= 7 &&
      credPhone.length >= 7 &&
      targetPhone === credPhone;
    const nameMatch =
      !credId &&
      credPhone.length < 7 &&
      Boolean(targetName && credName && targetName === credName);

    if (idMatch || phoneMatch || nameMatch) {
      matchedSaldo += Math.max(0, Number(cred.saldo || 0));
    }
  }
  return matchedSaldo;
}

/**
 * Filtra y enriquece el directorio de clientes para la vista `CLIENTES`.
 */
export function filterPosClientesDirectory(
  clientes: ReadonlyArray<PosCliente>,
  creditosClientes: ReadonlyArray<ClienteCreditoResumen>,
  options: { query?: string; filterMode?: PosClientsFilterMode }
): Array<{ cliente: PosCliente; saldoCartera: number }> {
  const mode: PosClientsFilterMode = options.filterMode || 'ACTIVOS';
  const searched = searchPosClientes(clientes, options.query || '');

  return searched
    .map((cliente) => ({
      cliente,
      saldoCartera: getClienteSaldoCartera(cliente, creditosClientes),
    }))
    .filter(({ cliente, saldoCartera }) => {
      const isActivo = cliente.activo !== false;
      if (mode === 'ACTIVOS') return isActivo;
      if (mode === 'INACTIVOS') return !isActivo;
      if (mode === 'CON_SALDO') return saldoCartera > 0;
      return true;
    })
    .sort((a, b) => {
      if (a.saldoCartera !== b.saldoCartera) return b.saldoCartera - a.saldoCartera;
      return String(a.cliente.nombre || '').localeCompare(String(b.cliente.nombre || ''), 'es');
    });
}

/**
 * Regla de negocio: bloquea desactivar o eliminar clientes con saldo pendiente > 0.
 */
export function canDeleteOrDeactivateCliente(saldoCartera: number): {
  allowed: boolean;
  reason?: string;
} {
  if (Number(saldoCartera || 0) > 0) {
    return {
      allowed: false,
      reason: `No se puede desactivar ni eliminar: tiene saldo pendiente en cartera (${formatMoney(
        saldoCartera
      )}).`,
    };
  }
  return { allowed: true };
}

/**
 * Prellena el formulario corto desde el texto que el cajero había escrito en F12 / Cartera / Alt+C,
 * y decide cuál es el primer campo obligatorio faltante para enfocarlo automáticamente.
 */
export function prefillClienteFormFromQuery(initialQuery?: string | null): {
  nombre: string;
  telefono: string;
  focusField: 'nombre' | 'telefono';
} {
  const raw = String(initialQuery ?? '').trim();
  if (!raw) {
    return { nombre: '', telefono: '', focusField: 'nombre' };
  }
  const digits = normalizePhoneDigits(raw);
  const letters = raw.replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ]/g, '');
  const looksLikePhone = digits.length >= 3 && digits.length >= letters.length;

  if (looksLikePhone) {
    return { nombre: '', telefono: raw, focusField: 'nombre' };
  }
  return { nombre: raw, telefono: '', focusField: 'telefono' };
}

function getReturnBannerText(ctx: PosClientsReturnContext): string {
  if (ctx.returnTo === 'VENTAS') {
    return ctx.ordenConsecutivo
      ? `Creando cliente para continuar cobro de Ticket #${ctx.ordenConsecutivo}`
      : 'Creando cliente para continuar cobro';
  }
  if (ctx.returnTo === 'CARTERA') {
    return 'Creando cliente desde Cartera';
  }
  return ctx.ordenConsecutivo
    ? `Creando cliente para asignar a Ticket #${ctx.ordenConsecutivo}`
    : 'Creando cliente para asignar al ticket activo';
}

export default function PosClientsModuleView({
  clientes,
  creditosClientes,
  busyAction = false,
  returnContext = null,
  hasActiveOrder = false,
  activeOrderConsecutivo = null,
  onCreateCliente,
  onUpdateCliente,
  onDeleteOrDeactivateCliente,
  onUseClienteInTicket,
  onCancelReturnContext,
}: PosClientsModuleViewProps) {
  const [editingClienteId, setEditingClienteId] = useState<string | null>(null);
  const [form, setForm] = useState<PosClienteFormDraft>({
    nombre: '',
    telefono: '',
    direccion: '',
    notas: '',
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<PosClientsFilterMode>('ACTIVOS');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const nombreRef = useRef<HTMLInputElement | null>(null);
  const telefonoRef = useRef<HTMLInputElement | null>(null);

  // Al entrar con contexto de retorno (F12 / Cartera / Alt+C), prellenar y enfocar el primer campo faltante
  useEffect(() => {
    if (!returnContext) return;
    setEditingClienteId(null);
    setSubmitError(null);
    setSubmitSuccess(null);
    const prefilled = prefillClienteFormFromQuery(returnContext.initialQuery);
    setForm({
      nombre: prefilled.nombre,
      telefono: prefilled.telefono,
      direccion: '',
      notas: '',
    });
    const timer = window.setTimeout(() => {
      if (prefilled.focusField === 'telefono') {
        telefonoRef.current?.focus();
      } else {
        nombreRef.current?.focus();
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [returnContext]);

  // Limpiar confirmación inline de 2 clics si cambia el filtro o búsqueda
  useEffect(() => {
    setConfirmDeleteId(null);
  }, [filterMode, searchQuery]);

  const validation = useMemo(
    () =>
      validatePosClienteInput({
        nombre: form.nombre,
        telefono: form.telefono,
        direccion: form.direccion,
        notas: form.notas,
      }),
    [form.nombre, form.telefono, form.direccion, form.notas]
  );

  const duplicateMatch = useMemo(
    () => findDuplicateClienteByPhone(clientes, form.telefono, editingClienteId),
    [clientes, form.telefono, editingClienteId]
  );

  const directoryEntries = useMemo(
    () =>
      filterPosClientesDirectory(clientes, creditosClientes, {
        query: searchQuery,
        filterMode,
      }),
    [clientes, creditosClientes, searchQuery, filterMode]
  );

  const counts = useMemo(() => {
    let activos = 0;
    let conSaldo = 0;
    let inactivos = 0;
    for (const cli of clientes) {
      if (cli.activo !== false) activos += 1;
      else inactivos += 1;
      if (getClienteSaldoCartera(cli, creditosClientes) > 0) conSaldo += 1;
    }
    return { activos, conSaldo, inactivos, todos: clientes.length };
  }, [clientes, creditosClientes]);

  const resetFormToCreate = () => {
    setEditingClienteId(null);
    setForm({ nombre: '', telefono: '', direccion: '', notas: '' });
    setSubmitError(null);
    window.setTimeout(() => nombreRef.current?.focus(), 20);
  };

  const startEditCliente = (cli: PosCliente) => {
    setEditingClienteId(cli.id);
    setForm({
      nombre: cli.nombre || '',
      telefono: cli.telefono || '',
      direccion: cli.direccion || '',
      notas: cli.notas || '',
    });
    setSubmitError(null);
    setSubmitSuccess(null);
    window.setTimeout(() => nombreRef.current?.focus(), 20);
  };

  const handleSave = async () => {
    setSubmitError(null);
    setSubmitSuccess(null);

    if (!validation.valid) {
      setSubmitError(validation.error || 'Verifica los campos obligatorios.');
      if (validation.nombre.length < 2) {
        nombreRef.current?.focus();
      } else {
        telefonoRef.current?.focus();
      }
      return;
    }

    if (duplicateMatch) {
      setSubmitError(
        `El teléfono ya está registrado a nombre de "${duplicateMatch.nombre}". Edita o selecciona esa ficha.`
      );
      telefonoRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      if (editingClienteId) {
        const updated = await onUpdateCliente({
          id: editingClienteId,
          nombre: validation.nombre,
          telefono: validation.telefono,
          direccion: validation.direccion,
          notas: validation.notas,
        });
        setSubmitSuccess(`Cliente actualizado: ${updated.nombre}`);
        setEditingClienteId(null);
        setForm({ nombre: '', telefono: '', direccion: '', notas: '' });
        if (returnContext) {
          onUseClienteInTicket(updated);
        }
      } else {
        const created = await onCreateCliente({
          nombre: validation.nombre,
          telefono: validation.telefono,
          direccion: validation.direccion,
          notas: validation.notas,
        });
        setSubmitSuccess(`Cliente creado: ${created.nombre}`);
        setForm({ nombre: '', telefono: '', direccion: '', notas: '' });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el cliente.';
      setSubmitError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSave();
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSave();
      return;
    }
    if (e.key === 'Escape' && editingClienteId) {
      e.preventDefault();
      resetFormToCreate();
    }
  };

  const handleDeleteClick = async (cli: PosCliente, saldoCartera: number) => {
    const check = canDeleteOrDeactivateCliente(saldoCartera);
    if (!check.allowed) {
      setSubmitError(check.reason || 'Cliente con saldo pendiente en cartera.');
      return;
    }
    if (confirmDeleteId !== cli.id) {
      setConfirmDeleteId(cli.id);
      return;
    }
    setDeletingId(cli.id);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      await onDeleteOrDeactivateCliente(cli, saldoCartera);
      setConfirmDeleteId(null);
      if (editingClienteId === cli.id) {
        resetFormToCreate();
      }
      setSubmitSuccess(`Cliente "${cli.nombre}" desactivado / eliminado correctamente.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo desactivar o eliminar el cliente.';
      setSubmitError(msg);
    } finally {
      setDeletingId(null);
    }
  };

  const isEditing = Boolean(editingClienteId);
  const canUseInTicket = Boolean(returnContext || hasActiveOrder);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-zinc-50 text-zinc-950 overflow-hidden">
      {/* Cabecera compacta del módulo */}
      <div className="shrink-0 px-4 py-2.5 bg-white border-b border-zinc-200 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Users className="w-5 h-5 text-zinc-800 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-zinc-950 truncate">
              Gestionar Clientes POS
            </h2>
            <p className="text-[11px] text-zinc-500 truncate">
              Registro rápido offline-first sincronizado con Cartera, Domicilios y Cobro F12.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 bg-zinc-100 border border-zinc-200 text-[10px] font-mono font-bold text-zinc-700">
            <span className="eliana-kbd">Shift+F9</span>
            <span>Clientes</span>
          </span>
          {returnContext && onCancelReturnContext && (
            <button
              type="button"
              onClick={onCancelReturnContext}
              className="px-2.5 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Volver</span>
            </button>
          )}
        </div>
      </div>

      {/* Layout estricto de 2 paneles con scroll independiente controlado */}
      <div className="flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden">
        {/* Panel Izquierdo: Formulario Corto Integrado (NO modal) */}
        <section className="md:col-span-4 border-b md:border-b-0 md:border-r border-zinc-200 bg-white flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {returnContext && (
              <div
                data-testid="clients-return-banner"
                className="p-2.5 bg-blue-50 border border-blue-200 text-blue-950 text-xs flex items-start gap-2"
              >
                <UserPlus className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold">{getReturnBannerText(returnContext)}</div>
                  <div className="text-[11px] text-blue-800">
                    Al guardar volverás automáticamente con este cliente seleccionado.
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isEditing ? (
                  <Edit3 className="w-4 h-4 text-amber-600" />
                ) : (
                  <UserPlus className="w-4 h-4 text-emerald-700" />
                )}
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-zinc-900">
                  {isEditing ? 'Editar Cliente' : 'Nuevo Cliente Rápido'}
                </h3>
              </div>
              {isEditing && (
                <button
                  type="button"
                  onClick={resetFormToCreate}
                  className="text-[11px] font-semibold text-zinc-600 hover:text-zinc-950 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancelar edición</span>
                </button>
              )}
            </div>

            <form onSubmit={handleFormSubmit} onKeyDown={handleFormKeyDown} className="space-y-3">
              {/* Nombre * */}
              <div className="space-y-1">
                <label
                  htmlFor="pos-client-nombre"
                  className="block text-[11px] font-bold uppercase tracking-wide text-zinc-700"
                >
                  Nombre <span className="text-red-600">*</span>
                </label>
                <input
                  id="pos-client-nombre"
                  ref={nombreRef}
                  type="text"
                  autoComplete="off"
                  value={form.nombre}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, nombre: e.target.value }));
                    if (submitError) setSubmitError(null);
                  }}
                  placeholder="Ej. María Gómez"
                  className="w-full px-3 py-2 bg-white border border-zinc-300 text-sm font-medium outline-none focus:border-zinc-900"
                />
              </div>

              {/* Teléfono * */}
              <div className="space-y-1">
                <label
                  htmlFor="pos-client-telefono"
                  className="block text-[11px] font-bold uppercase tracking-wide text-zinc-700"
                >
                  Teléfono <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pos-client-telefono"
                    ref={telefonoRef}
                    type="tel"
                    autoComplete="off"
                    value={form.telefono}
                    onChange={(e) => {
                      setForm((prev) => ({ ...prev, telefono: e.target.value }));
                      if (submitError) setSubmitError(null);
                    }}
                    placeholder="Ej. 300 123 4567"
                    className={`w-full pl-8 pr-3 py-2 bg-white border text-sm font-mono outline-none ${
                      duplicateMatch
                        ? 'border-amber-500 focus:border-amber-600'
                        : 'border-zinc-300 focus:border-zinc-900'
                    }`}
                  />
                </div>
                {duplicateMatch && (
                  <div
                    data-testid="duplicate-phone-alert"
                    className="p-2 bg-amber-50 border border-amber-300 text-amber-950 text-[11px] space-y-1.5"
                  >
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Este teléfono ya pertenece a <strong>{duplicateMatch.nombre}</strong> (
                        {duplicateMatch.telefono}).
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pl-5">
                      <button
                        type="button"
                        onClick={() => startEditCliente(duplicateMatch)}
                        className="font-bold underline text-amber-900 hover:text-amber-700 cursor-pointer"
                      >
                        Editar ficha existente
                      </button>
                      {canUseInTicket && (
                        <button
                          type="button"
                          onClick={() => onUseClienteInTicket(duplicateMatch)}
                          className="font-bold underline text-blue-800 hover:text-blue-600 cursor-pointer"
                        >
                          Seleccionar este cliente
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Dirección / Domicilio */}
              <div className="space-y-1">
                <label
                  htmlFor="pos-client-direccion"
                  className="block text-[11px] font-bold uppercase tracking-wide text-zinc-700"
                >
                  Dirección / Domicilio
                </label>
                <div className="relative">
                  <MapPin className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pos-client-direccion"
                    type="text"
                    autoComplete="off"
                    value={form.direccion}
                    onChange={(e) => setForm((prev) => ({ ...prev, direccion: e.target.value }))}
                    placeholder="Opcional: Carrera, calle, apto..."
                    className="w-full pl-8 pr-3 py-2 bg-white border border-zinc-300 text-xs outline-none focus:border-zinc-900"
                  />
                </div>
              </div>

              {/* Notas / Referencia */}
              <div className="space-y-1">
                <label
                  htmlFor="pos-client-notas"
                  className="block text-[11px] font-bold uppercase tracking-wide text-zinc-700"
                >
                  Notas / Referencia
                </label>
                <div className="relative">
                  <StickyNote className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5 pointer-events-none" />
                  <textarea
                    id="pos-client-notas"
                    rows={2}
                    value={form.notas}
                    onChange={(e) => setForm((prev) => ({ ...prev, notas: e.target.value }))}
                    placeholder="Opcional: Referencia, empresa o indicaciones..."
                    className="w-full pl-8 pr-3 py-2 bg-white border border-zinc-300 text-xs outline-none focus:border-zinc-900 resize-none"
                  />
                </div>
              </div>

              {submitError && (
                <div className="p-2.5 bg-red-50 border border-red-300 text-red-900 text-xs font-medium flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {submitSuccess && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-medium flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
              )}

              <div className="pt-1 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={saving || busyAction}
                  className="flex-1 py-2.5 px-3 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {saving
                      ? 'Guardando...'
                      : isEditing
                        ? 'Guardar Cambios'
                        : returnContext
                          ? 'Guardar y Continuar'
                          : 'Crear Cliente'}
                  </span>
                </button>
                {isEditing && (
                  <button
                    type="button"
                    onClick={resetFormToCreate}
                    className="py-2.5 px-3 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
              <p className="text-[10.5px] text-zinc-500">
                Atajo: <span className="eliana-kbd">Enter</span> o{' '}
                <span className="eliana-kbd">Ctrl+Enter</span> para guardar rápido.
              </p>
            </form>
          </div>
        </section>

        {/* Panel Derecho: Directorio Completo */}
        <section className="md:col-span-8 flex flex-col min-h-0 overflow-hidden bg-zinc-50">
          {/* Buscador + Filtros */}
          <div className="shrink-0 p-3 bg-white border-b border-zinc-200 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre o teléfono (multitoken)..."
                className="w-full pl-9 pr-8 py-2 bg-white border border-zinc-300 text-xs font-medium outline-none focus:border-zinc-900"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-1 text-zinc-400 hover:text-zinc-800 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  title="Limpiar búsqueda"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ACTIVOS', label: 'Activos', count: counts.activos },
                  { id: 'CON_SALDO', label: 'Con Saldo en Cartera', count: counts.conSaldo },
                  { id: 'INACTIVOS', label: 'Inactivos', count: counts.inactivos },
                  { id: 'TODOS', label: 'Todos', count: counts.todos },
                ] as const
              ).map((tab) => {
                const active = filterMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterMode(tab.id)}
                    className={`px-2.5 py-1 border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1 py-0.2 font-mono text-[10px] ${
                        active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lista scrollable de clientes */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-200 bg-white">
            {directoryEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                No se encontraron clientes para el filtro actual.
              </div>
            ) : (
              directoryEntries.map(({ cliente, saldoCartera }) => {
                const isInactive = cliente.activo === false;
                const deleteCheck = canDeleteOrDeactivateCliente(saldoCartera);
                const isConfirmingDelete = confirmDeleteId === cliente.id;
                const isBeingEdited = editingClienteId === cliente.id;

                return (
                  <div
                    key={cliente.id}
                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isBeingEdited ? 'bg-amber-50/70' : isInactive ? 'bg-zinc-50/80' : 'hover:bg-zinc-50'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zinc-950 truncate">
                          {cliente.nombre}
                        </span>
                        {isInactive && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-zinc-200 text-zinc-700">
                            Inactivo
                          </span>
                        )}
                        {saldoCartera > 0 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-bold bg-red-100 text-red-800 border border-red-200">
                            <Wallet className="w-3 h-3" />
                            <span>Saldo: {formatMoney(saldoCartera)}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-600">
                        <span className="font-mono font-semibold">
                          {cliente.telefono || 'Sin teléfono'}
                        </span>
                        {cliente.direccion && (
                          <span className="truncate max-w-xs">{cliente.direccion}</span>
                        )}
                        {cliente.notas && (
                          <span className="italic text-zinc-500 truncate max-w-xs">
                            {cliente.notas}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditCliente(cliente)}
                        className="px-2.5 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-[11px] font-semibold text-zinc-800 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Editar</span>
                      </button>

                      <button
                        type="button"
                        disabled={isInactive}
                        onClick={() => onUseClienteInTicket(cliente)}
                        title={
                          isInactive
                            ? 'Cliente inactivo'
                            : activeOrderConsecutivo
                              ? `Usar en Ticket #${activeOrderConsecutivo}`
                              : 'Usar en Ticket / Cobro'
                        }
                        className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Usar en Ticket</span>
                      </button>

                      <button
                        type="button"
                        disabled={!deleteCheck.allowed || deletingId === cliente.id || busyAction}
                        title={
                          !deleteCheck.allowed
                            ? deleteCheck.reason
                            : isConfirmingDelete
                              ? 'Haz clic de nuevo para confirmar'
                              : 'Desactivar / Eliminar cliente'
                        }
                        onClick={() => void handleDeleteClick(cliente, saldoCartera)}
                        className={`px-2.5 py-1.5 border text-[11px] font-semibold inline-flex items-center gap-1 ${
                          !deleteCheck.allowed
                            ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed'
                            : isConfirmingDelete
                              ? 'bg-red-600 border-red-700 text-white cursor-pointer'
                              : 'bg-white hover:bg-red-50 border-zinc-300 text-red-700 cursor-pointer'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          {deletingId === cliente.id
                            ? 'Procesando...'
                            : isConfirmingDelete
                              ? 'Confirmar'
                              : 'Desactivar / Eliminar'}
                        </span>
                      </button>
                      {isConfirmingDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 bg-white border border-zinc-300 text-[11px] font-semibold text-zinc-600 hover:bg-zinc-100 cursor-pointer"
                        >
                          No
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

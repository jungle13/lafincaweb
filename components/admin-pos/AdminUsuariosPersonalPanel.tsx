'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  KeyRound,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import type { PosCargoRecord } from '@/lib/rbacPermissions';
import {
  filterOperariosAdmin,
  resolveOperarioCredentialsPayload,
  type OperariosAdminStatusFilter,
} from '@/lib/posAdminUsersClientsHelpers';
import { generateSuggestedUniqueFourDigitPin } from '@/lib/posPinAuthEngine';
import AdminCargosAccesosTab from './AdminCargosAccesosTab';

export interface OperarioAdminRow {
  id: string;
  username: string;
  nombre_cajero: string;
  rol?: string;
  rol_sistema: string;
  cargo_area: string;
  telefono: string;
  correo: string;
  caja_predeterminada?: string;
  activo: boolean;
  has_pos_pin?: boolean;
  has_password?: boolean;
  has_valid_4digit_pin?: boolean;
  pin_conflict?: boolean;
}

export interface AdminUsuariosPersonalPanelProps {
  currentUsername?: string;
  onChanged?: () => Promise<void> | void;
  notify?: (type: 'ok' | 'err', text: string) => void;
  title?: string;
}

const DEFAULT_CARGO_NAMES = [
  'Servicio',
  'Cajero',
  'Bodega',
  'Cocinero',
  'Domiciliario',
  'Vigilante',
  'Administración',
];

function roleBadgeLabel(rolSistema?: string | null): string {
  const key = String(rolSistema || '').toUpperCase();
  if (key === 'ADMIN') return 'Admin';
  if (key === 'GESTOR') return 'Gestor';
  if (key === 'BODEGA') return 'Bodega';
  if (key === 'OPERATIVO_POS') return 'Operativo POS';
  if (key === 'SIN_ACCESO') return 'Sin acceso';
  return key || 'Operativo POS';
}

export default function AdminUsuariosPersonalPanel({
  currentUsername,
  onChanged,
  notify,
  title = 'Usuarios y Roles',
}: AdminUsuariosPersonalPanelProps) {
  const [subView, setSubView] = useState<'USUARIOS' | 'CARGOS'>('USUARIOS');
  const [operarios, setOperarios] = useState<OperarioAdminRow[]>([]);
  const [cargos, setCargos] = useState<PosCargoRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  // Filtros
  const [query, setQuery] = useState('');
  const [cargoFilter, setCargoFilter] = useState<string>('TODOS');
  const [statusFilter, setStatusFilter] = useState<OperariosAdminStatusFilter>('ACTIVOS');

  // Confirmación inline de 2 pasos sin diálogos nativos
  const [confirmToggleId, setConfirmToggleId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal Crear / Editar en 1 paso
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [nombreCajero, setNombreCajero] = useState('');
  const [username, setUsername] = useState('');
  const [cargoArea, setCargoArea] = useState('Servicio');
  const [activo, setActivo] = useState(true);
  const [passwordAccess, setPasswordAccess] = useState('');
  const [useSeparatePosPin, setUseSeparatePosPin] = useState(false);
  const [separatePosPin, setSeparatePosPin] = useState('');
  const [cajaPredeterminada, setCajaPredeterminada] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');

  const emitNotify = useCallback((type: 'ok' | 'err', text: string) => {
    if (notifyRef.current) {
      notifyRef.current(type, text);
    } else {
      setLocalMsg({ type, text });
      setTimeout(() => setLocalMsg(null), 3500);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await posFetch(`/api/operarios?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        const errText = data?.error || `No se pudieron cargar los usuarios (HTTP ${res.status}).`;
        setLoadError(errText);
        emitNotify('err', errText);
        return;
      }
      setOperarios(Array.isArray(data.operarios) ? data.operarios : []);
      setCargos(Array.isArray(data.cargos) ? data.cargos : []);
    } catch {
      const errText = 'Error de conexión al cargar usuarios y cargos.';
      setLoadError(errText);
      emitNotify('err', errText);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const cargoOptions = useMemo(() => {
    if (cargos.length > 0) return cargos.map((c) => c.nombre);
    return DEFAULT_CARGO_NAMES;
  }, [cargos]);

  const cargosByName = useMemo(() => {
    const map = new Map<string, PosCargoRecord>();
    for (const c of cargos) {
      if (c?.nombre) map.set(c.nombre.trim().toLowerCase(), c);
    }
    return map;
  }, [cargos]);

  const statusCounts = useMemo(() => {
    let activos = 0;
    let inactivos = 0;
    for (const op of operarios) {
      if (op.activo !== false) activos += 1;
      else inactivos += 1;
    }
    return { activos, inactivos, todos: operarios.length };
  }, [operarios]);

  const filteredOperarios = useMemo(
    () =>
      filterOperariosAdmin(operarios, {
        query,
        cargoFilter,
        statusFilter,
      }),
    [operarios, query, cargoFilter, statusFilter]
  );

  const openCreateModal = () => {
    setEditingId(null);
    setNombreCajero('');
    setUsername('');
    setCargoArea(
      cargoOptions.find((c) => c.toLowerCase() === 'servicio') ||
        cargoOptions[0] ||
        'Servicio'
    );
    setActivo(true);
    setPasswordAccess('');
    setUseSeparatePosPin(false);
    setSeparatePosPin('');
    setCajaPredeterminada('');
    setTelefono('');
    setCorreo('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (op: OperarioAdminRow) => {
    setEditingId(op.id);
    setNombreCajero(op.nombre_cajero || '');
    setUsername(op.username || '');
    setCargoArea(op.cargo_area || cargoOptions[0] || 'Servicio');
    setActivo(op.activo !== false);
    setPasswordAccess('');
    setUseSeparatePosPin(false);
    setSeparatePosPin('');
    setCajaPredeterminada(op.caja_predeterminada || '');
    setTelefono(op.telefono || '');
    setCorreo(op.correo || '');
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const isCreate = !editingId;
    const credCheck = resolveOperarioCredentialsPayload({
      password_sistema: useSeparatePosPin ? passwordAccess : undefined,
      password_pin: useSeparatePosPin ? undefined : passwordAccess,
      pos_pin: useSeparatePosPin ? separatePosPin : undefined,
      isCreate,
    });
    if (!credCheck.valid) {
      setFormError(credCheck.error);
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        nombre_cajero: nombreCajero.trim(),
        cargo_area: cargoArea,
        activo,
        caja_predeterminada: cajaPredeterminada.trim(),
        telefono: telefono.trim(),
        correo: correo.trim(),
        ...credCheck.fields,
      };
      if (editingId) {
        payload.id = editingId;
      } else {
        payload.username = username.trim().toLowerCase().replace(/\s+/g, '');
      }

      const res = await posFetch('/api/operarios', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setFormError(data?.error || 'No se pudo guardar el usuario.');
        return;
      }

      setModalOpen(false);
      emitNotify('ok', editingId ? 'Usuario actualizado.' : 'Usuario creado.');
      await loadData();
      if (onChanged) await onChanged();
    } catch {
      setFormError('Error de conexión al guardar usuario.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActivo = async (op: OperarioAdminRow) => {
    setBusyId(op.id);
    try {
      const nextActivo = op.activo === false;
      const res = await posFetch('/api/operarios', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: op.id, activo: nextActivo }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        emitNotify('err', data?.error || 'No se pudo cambiar el estado.');
      } else {
        emitNotify(
          'ok',
          nextActivo
            ? `${op.nombre_cajero} reactivado.`
            : `${op.nombre_cajero} desactivado.`
        );
        setConfirmToggleId(null);
        await loadData();
        if (onChanged) await onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (op: OperarioAdminRow) => {
    setBusyId(op.id);
    try {
      const res = await posFetch(`/api/operarios?id=${encodeURIComponent(op.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        emitNotify('err', data?.error || 'No se pudo eliminar el usuario.');
      } else {
        emitNotify('ok', `${op.nombre_cajero} eliminado.`);
        setConfirmDeleteId(null);
        await loadData();
        if (onChanged) await onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Encabezado y selector de Sub-vista */}
      <div className="bg-white border border-[#E4E4E7] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-[#111111] text-white flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#111111]">{title}</h2>
            <p className="text-[11px] text-[#52525B] mt-0.5">
              Gestiona en un solo lugar Admin, Gestor, Bodega, Cajero, Mesero, Domiciliario y Cocina, junto con sus permisos RBAC.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#E4E4E7] bg-[#FAFAFA]">
            <button
              type="button"
              onClick={() => setSubView('USUARIOS')}
              className={`inline-flex items-center gap-1.5 px-3 h-9 font-mono text-[11px] font-bold uppercase cursor-pointer transition-colors ${
                subView === 'USUARIOS'
                  ? 'bg-[#111111] text-white'
                  : 'text-[#52525B] hover:text-[#111111] hover:bg-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Directorio ({operarios.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('CARGOS')}
              className={`inline-flex items-center gap-1.5 px-3 h-9 font-mono text-[11px] font-bold uppercase border-l border-[#E4E4E7] cursor-pointer transition-colors ${
                subView === 'CARGOS'
                  ? 'bg-[#111111] text-white'
                  : 'text-[#52525B] hover:text-[#111111] hover:bg-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Cargos y Permisos ({cargos.length})
            </button>
          </div>

          {subView === 'USUARIOS' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-[11px] font-bold uppercase tracking-[0.05em] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Nuevo Usuario
            </button>
          )}
        </div>
      </div>

      {localMsg && (
        <div
          className={`px-3.5 py-2 text-xs font-semibold border ${
            localMsg.type === 'ok'
              ? 'bg-[#EAF6EF] text-[#15803D] border-[#B9DEC8]'
              : 'bg-[#FBECEE] text-[#BE123C] border-[#E7BDC5]'
          }`}
        >
          {localMsg.text}
        </div>
      )}

      {subView === 'CARGOS' ? (
        <AdminCargosAccesosTab
          cargos={cargos}
          operarios={operarios}
          onReload={async () => {
            await loadData();
            if (onChanged) await onChanged();
          }}
          notify={emitNotify}
          hideUsersDirectory={true}
        />
      ) : (
        <div className="bg-white border border-[#E4E4E7] overflow-hidden">
          {/* Barra de búsqueda y filtros */}
          <div className="p-4 border-b border-[#E4E4E7] bg-[#FAFAFA] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar por nombre, @usuario o teléfono..."
                  className="w-full h-9 pl-9 pr-3 border border-[#E4E4E7] bg-white text-xs text-[#111111] outline-none focus:border-[#111111]"
                />
              </div>

              <div className="inline-flex border border-[#E4E4E7] bg-white shrink-0">
                {(
                  [
                    { id: 'ACTIVOS', label: `Activos (${statusCounts.activos})` },
                    { id: 'INACTIVOS', label: `Inactivos (${statusCounts.inactivos})` },
                    { id: 'TODOS', label: `Todos (${statusCounts.todos})` },
                  ] as const
                ).map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`px-3 h-9 text-[11px] font-mono font-bold uppercase cursor-pointer whitespace-nowrap ${
                      idx > 0 ? 'border-l border-[#E4E4E7]' : ''
                    } ${
                      statusFilter === st.id
                        ? 'bg-[#111111] text-white'
                        : 'text-[#52525B] hover:bg-[#FAFAFA]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Chips por Cargo */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {['TODOS', ...cargoOptions].map((cargo) => {
                const active = cargoFilter.toLowerCase() === cargo.toLowerCase();
                return (
                  <button
                    key={cargo}
                    type="button"
                    onClick={() => setCargoFilter(cargo)}
                    className={`px-2.5 py-1 text-[11px] font-semibold border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#111111] hover:text-[#111111]'
                    }`}
                  >
                    {cargo === 'TODOS' ? 'Todos los cargos' : cargo}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tabla unificada */}
          {loading ? (
            <div className="p-8 text-center font-mono text-xs text-[#52525B]">
              Cargando directorio de usuarios...
            </div>
          ) : loadError ? (
            <div className="p-6 m-4 border border-[#E7BDC5] bg-[#FBECEE] text-[#BE123C] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs font-semibold">{loadError}</div>
              <button
                type="button"
                onClick={() => void loadData()}
                className="px-4 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.06em] cursor-pointer shrink-0"
              >
                Reintentar
              </button>
            </div>
          ) : filteredOperarios.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#71717A]">
              No hay usuarios que coincidan con el filtro actual.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAFAFA] border-b border-[#E4E4E7] text-[#52525B] font-mono text-[10px] uppercase">
                  <tr>
                    <th className="py-3 px-4">Usuario / Colaborador</th>
                    <th className="py-3 px-4">Cargo y Rol</th>
                    <th className="py-3 px-4">Acceso / Caja</th>
                    <th className="py-3 px-4">Contacto (Opcional)</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEAE2]">
                  {filteredOperarios.map((op) => {
                    const isRootAdmin = op.username.toLowerCase() === 'admin';
                    const isSelf =
                      Boolean(currentUsername) &&
                      op.username.toLowerCase() === currentUsername?.toLowerCase();
                    const isActive = op.activo !== false;
                    const confirmingToggle = confirmToggleId === op.id;
                    const confirmingDelete = confirmDeleteId === op.id;
                    const opCargo = cargosByName.get(String(op.cargo_area || '').trim().toLowerCase());
                    const needsComanderoPin =
                      isActive &&
                      Boolean(opCargo?.acceso_comandas) &&
                      !Boolean(opCargo?.es_domiciliario);
                    const missingFourDigitPin =
                      needsComanderoPin && op.has_valid_4digit_pin === false;

                    return (
                      <tr
                        key={op.id}
                        className={`hover:bg-[#FAFAFA]/70 ${!isActive ? 'bg-slate-50/80 opacity-80' : ''}`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-bold text-[#111111]">{op.nombre_cajero}</div>
                          <div className="font-mono text-[11px] text-[#71717A]">@{op.username}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] font-semibold text-[11px]">
                              {op.cargo_area || 'Servicio'}
                            </span>
                            <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#52525B] border border-[#E4E4E7] font-mono text-[10px] uppercase">
                              {roleBadgeLabel(op.rol_sistema)}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {op.pin_conflict ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-bold border bg-[#FBECEE] text-[#BE123C] border-[#E7BDC5]">
                                <KeyRound className="w-3 h-3" />
                                PIN duplicado — Cambiar
                              </span>
                            ) : missingFourDigitPin ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-bold border bg-[#FEF3C7] text-[#B45309] border-[#FCD34D]">
                                <KeyRound className="w-3 h-3" />
                                Falta PIN 4 dígitos
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono border ${
                                  op.has_valid_4digit_pin || op.has_pos_pin
                                    ? 'bg-[#EAF6EF] text-[#15803D] border-[#B9DEC8]'
                                    : 'bg-[#F4F4F5] text-[#71717A] border-[#E4E4E7]'
                                }`}
                              >
                                <KeyRound className="w-3 h-3" />
                                {op.has_valid_4digit_pin || op.has_pos_pin ? 'PIN OK' : 'Sin PIN'}
                              </span>
                            )}
                            {op.caja_predeterminada && (
                              <span className="text-[11px] text-[#52525B] font-mono">
                                {op.caja_predeterminada}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#52525B]">
                          <div>{op.telefono || '—'}</div>
                          {op.correo && (
                            <div className="text-[11px] text-[#71717A] truncate max-w-[180px]">
                              {op.correo}
                            </div>
                          )}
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
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            {confirmingToggle ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === op.id}
                                  onClick={() => void handleToggleActivo(op)}
                                  className="px-2 py-1 text-[10px] font-mono font-bold uppercase bg-[#111111] text-white cursor-pointer"
                                >
                                  {isActive ? 'Confirmar baja' : 'Confirmar alta'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmToggleId(null)}
                                  className="px-2 py-1 text-[10px] font-mono border border-[#E4E4E7] bg-white cursor-pointer"
                                >
                                  No
                                </button>
                              </>
                            ) : confirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === op.id}
                                  onClick={() => void handleDelete(op)}
                                  className="px-2 py-1 text-[10px] font-mono font-bold uppercase bg-[#BE123C] text-white cursor-pointer"
                                >
                                  Sí, borrar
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
                                  onClick={() => openEditModal(op)}
                                  title="Editar usuario"
                                  className="p-1.5 border border-[#E4E4E7] bg-white hover:bg-[#FAFAFA] text-[#111111] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {!isRootAdmin && !isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeleteId(null);
                                      setConfirmToggleId(op.id);
                                    }}
                                    title={isActive ? 'Desactivar usuario' : 'Reactivar usuario'}
                                    className="px-2 py-1 border border-[#E4E4E7] bg-white hover:bg-[#FAFAFA] text-[10px] font-mono font-bold uppercase text-[#52525B] cursor-pointer"
                                  >
                                    {isActive ? 'Desactivar' : 'Activar'}
                                  </button>
                                )}
                                {!isRootAdmin && !isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmToggleId(null);
                                      setConfirmDeleteId(op.id);
                                    }}
                                    title="Eliminar usuario"
                                    className="p-1.5 border border-[#E4E4E7] bg-white hover:bg-[#FBECEE] text-[#71717A] hover:text-[#BE123C] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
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
      )}

      {/* Modal Creación / Edición en 1 paso */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="bg-white border border-[#E4E4E7] max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#111111]">
                  {editingId ? 'Editar Usuario' : 'Nuevo Usuario del Sistema'}
                </h3>
                <p className="text-[11px] text-[#71717A]">
                  Solo nombre, @usuario, cargo y clave son obligatorios. Teléfono y correo son opcionales.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#71717A] hover:text-[#111111] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-bold text-[#111111] mb-1">Nombre completo</label>
                <input
                  type="text"
                  required
                  value={nombreCajero}
                  onChange={(e) => setNombreCajero(e.target.value)}
                  placeholder="Ej: MARÍA FERNANDA GÓMEZ"
                  className="w-full h-9 px-3 border border-[#E4E4E7] font-semibold outline-none focus:border-[#111111]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#111111] mb-1">@usuario</label>
                <input
                  type="text"
                  required
                  disabled={Boolean(editingId)}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Ej: maria"
                  className="w-full h-9 px-3 border border-[#E4E4E7] font-mono outline-none focus:border-[#111111] disabled:bg-[#F4F4F5]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#111111] mb-1">Cargo</label>
                <select
                  value={cargoArea}
                  onChange={(e) => setCargoArea(e.target.value)}
                  className="w-full h-9 px-3 border border-[#E4E4E7] bg-white font-semibold outline-none focus:border-[#111111]"
                >
                  {cargoOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 border border-[#E4E4E7] bg-[#FAFAFA] p-3 space-y-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block font-bold text-[#111111]">
                      {editingId
                        ? 'Contraseña de acceso (dejar vacío para conservar actual)'
                        : 'Contraseña / PIN de acceso'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const suggested = generateSuggestedUniqueFourDigitPin([]);
                        if (useSeparatePosPin) {
                          setSeparatePosPin(suggested);
                        } else {
                          setPasswordAccess(suggested);
                        }
                      }}
                      className="px-2 py-0.5 border border-[#1D4ED8] bg-white hover:bg-[#EFF6FF] text-[#1D4ED8] font-mono text-[10px] font-bold uppercase cursor-pointer shrink-0"
                    >
                      Generar PIN
                    </button>
                  </div>
                  <input
                    type="text"
                    required={!editingId}
                    value={passwordAccess}
                    onChange={(e) => setPasswordAccess(e.target.value)}
                    placeholder={
                      editingId
                        ? 'Dejar vacío para no cambiar'
                        : 'PIN único de 4 dígitos o contraseña web'
                    }
                    className="w-full h-9 px-3 border border-[#E4E4E7] bg-white font-mono outline-none focus:border-[#111111]"
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useSeparatePosPin}
                    onChange={(e) => {
                      setUseSeparatePosPin(e.target.checked);
                      if (!e.target.checked) setSeparatePosPin('');
                    }}
                    className="w-4 h-4"
                  />
                  <span className="font-semibold text-[#111111]">
                    Usar PIN POS independiente (4 dígitos)
                  </span>
                </label>

                {useSeparatePosPin && (
                  <div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={separatePosPin}
                      onChange={(e) =>
                        setSeparatePosPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="PIN único de 4 dígitos para Comandera/POS (ej: 4580)"
                      className="w-full h-9 px-3 border border-[#1D4ED8] bg-white font-mono outline-none"
                    />
                    <p className="text-[10px] text-[#52525B] mt-1">
                      Exactamente 4 dígitos numéricos y único entre usuarios activos. Independiente de la contraseña Web/Desktop.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-[#111111] mb-1">
                  Caja predeterminada <span className="font-normal text-[#71717A]">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={cajaPredeterminada}
                  onChange={(e) => setCajaPredeterminada(e.target.value)}
                  placeholder="Ej: CAJA PRINCIPAL"
                  className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={activo}
                    onChange={(e) => setActivo(e.target.checked)}
                    className="w-4 h-4"
                  />
                  <span className="font-bold text-[#111111]">Usuario activo</span>
                </label>
              </div>

              <div>
                <label className="block font-bold text-[#111111] mb-1">
                  Teléfono <span className="font-normal text-[#71717A]">(opcional)</span>
                </label>
                <input
                  type="tel"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="Ej: 310 555 1234"
                  className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#111111] mb-1">
                  Correo <span className="font-normal text-[#71717A]">(opcional)</span>
                </label>
                <input
                  type="email"
                  value={correo}
                  onChange={(e) => setCorreo(e.target.value)}
                  placeholder="usuario@restaurante.com"
                  className="w-full h-9 px-3 border border-[#E4E4E7] outline-none focus:border-[#111111]"
                />
              </div>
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
                {saving ? 'Guardando...' : 'Guardar Usuario'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

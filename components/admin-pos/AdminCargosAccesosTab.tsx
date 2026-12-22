'use client';

import React, { useState } from 'react';
import { KeyRound, Plus, ShieldCheck, Trash2, Check, X } from 'lucide-react';
import type { CargoPermissions, PosCargoRecord } from '@/lib/rbacPermissions';
import { posFetch } from '@/lib/posApiClient';

interface OperarioItem {
  id: string;
  username: string;
  nombre_cajero: string;
  cargo_area: string;
  rol_sistema: string;
  activo: boolean;
}

interface AdminCargosAccesosTabProps {
  cargos: PosCargoRecord[];
  operarios: OperarioItem[];
  onReload: () => Promise<void>;
  notify: (type: 'ok' | 'err', text: string) => void;
  hideUsersDirectory?: boolean;
}

const PERMISSION_COLS: Array<{ key: keyof CargoPermissions; label: string; short: string }> = [
  { key: 'acceso_admin_total', label: 'Admin Total (Todo el Sistema)', short: 'Admin Total' },
  { key: 'acceso_pos_caja', label: 'POS Caja', short: 'POS Caja' },
  { key: 'acceso_comandas', label: 'Comanderas', short: 'Comandas' },
  { key: 'acceso_libro_caja', label: 'Libro de Caja', short: 'Libro Caja' },
  { key: 'acceso_costeo', label: 'Costeo Diario', short: 'Costeo' },
  { key: 'acceso_ingreso_rapido', label: 'Ingreso Rápido', short: 'Ing. Rápido' },
  { key: 'es_domiciliario', label: 'Repartidor Domicilios', short: 'Domicilios' },
  { key: 'aplica_consumo_personal', label: 'Consumos Internos', short: 'Consumos' },
];

export default function AdminCargosAccesosTab({
  cargos,
  operarios,
  onReload,
  notify,
  hideUsersDirectory = false,
}: AdminCargosAccesosTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newCargoName, setNewCargoName] = useState('');
  const [showNewCargo, setShowNewCargo] = useState(false);
  const [pinModalUser, setPinModalUser] = useState<OperarioItem | null>(null);
  const [newPinValue, setNewPinValue] = useState('1234');
  const [confirmDeleteCargoId, setConfirmDeleteCargoId] = useState<string | null>(null);

  const handleTogglePerm = async (cargo: PosCargoRecord, field: keyof CargoPermissions) => {
    if (cargo.nombre.toLowerCase() === 'administración') {
      notify('err', 'El cargo Administración siempre conserva acceso total.');
      return;
    }
    setBusyId(cargo.id);
    try {
      const nextVal = !cargo[field];
      const res = await posFetch('/api/admin-pos/cargos', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cargo.id, [field]: nextVal }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        notify('err', data?.error || 'Error actualizando permiso');
      } else {
        notify('ok', `Permiso actualizado en ${cargo.nombre}.`);
        await onReload();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateCargo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCargoName.trim()) return;
    setBusyId('NEW_CARGO');
    try {
      const res = await posFetch('/api/admin-pos/cargos', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: newCargoName.trim(), aplica_consumo_personal: true }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        notify('err', data?.error || 'No se pudo crear el cargo');
      } else {
        setNewCargoName('');
        setShowNewCargo(false);
        notify('ok', `Cargo "${data.cargo.nombre}" creado.`);
        await onReload();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCargo = async (cargo: PosCargoRecord) => {
    setBusyId(cargo.id);
    setConfirmDeleteCargoId(null);
    try {
      const res = await posFetch(`/api/admin-pos/cargos?id=${cargo.id}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        notify('err', data?.error || 'No se pudo eliminar');
      } else {
        notify('ok', `Cargo "${cargo.nombre}" eliminado.`);
        await onReload();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeUserCargo = async (op: OperarioItem, nextCargo: string) => {
    setBusyId(op.id);
    try {
      const res = await posFetch('/api/operarios', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: op.id, cargo_area: nextCargo }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        notify('err', data?.error || 'Error cambiando cargo');
      } else {
        notify('ok', `${op.nombre_cajero} asignado a ${nextCargo}.`);
        await onReload();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveNewPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinModalUser) return;
    if (newPinValue.trim().length < 4) {
      notify('err', 'La contraseña / PIN debe tener mínimo 4 dígitos.');
      return;
    }
    setBusyId(pinModalUser.id);
    try {
      const res = await posFetch('/api/operarios', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: pinModalUser.id, password_pin: newPinValue.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        notify('err', data?.error || 'Error actualizando contraseña');
      } else {
        notify('ok', `Contraseña de ${pinModalUser.nombre_cajero} actualizada.`);
        setPinModalUser(null);
        await onReload();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Matriz de Cargos y Permisos */}
      <div className="bg-white border border-[#E4E4E7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
              <h2 className="text-sm font-bold text-[#111111]">Matriz de Cargos y Accesos al Sistema</h2>
            </div>
            <p className="text-[11px] text-[#52525B] mt-0.5">
              Define exactamente a qué módulos tiene acceso cada cargo en Web, Desktop y Comanderos.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewCargo((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.06em] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo Cargo
          </button>
        </div>

        {showNewCargo && (
          <form onSubmit={(e) => void handleCreateCargo(e)} className="px-5 py-3 bg-[#FAFAFA] border-b border-[#E4E4E7] flex flex-wrap items-center gap-2">
            <input
              required
              value={newCargoName}
              onChange={(e) => setNewCargoName(e.target.value)}
              placeholder="Nombre del nuevo cargo (Ej: Parrillero, Supervisor Turno)"
              className="flex-1 min-w-[220px] h-9 px-3 border border-[#E4E4E7] bg-white text-xs outline-none"
            />
            <button
              type="submit"
              disabled={busyId === 'NEW_CARGO'}
              className="h-9 px-4 bg-[#1D4ED8] text-white font-mono text-[11px] font-bold uppercase cursor-pointer disabled:opacity-50"
            >
              Crear Cargo
            </button>
            <button
              type="button"
              onClick={() => setShowNewCargo(false)}
              className="h-9 px-3 border border-[#E4E4E7] bg-white text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAFAFA] border-b border-[#E4E4E7] text-[#52525B] font-mono text-[10px] uppercase">
              <tr>
                <th className="py-3 px-4">Cargo</th>
                {PERMISSION_COLS.map((col) => (
                  <th key={col.key} className="py-3 px-2.5 text-center" title={col.label}>
                    {col.short}
                  </th>
                ))}
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAE2]">
              {cargos.map((cargo) => {
                const isRootAdmin = cargo.nombre.toLowerCase() === 'administración';
                return (
                  <tr key={cargo.id} className="hover:bg-[#FAFAFA]/60">
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#111111]">{cargo.nombre}</div>
                      {cargo.es_sistema && (
                        <span className="font-mono text-[9px] text-[#71717A] uppercase">Base Sistema</span>
                      )}
                    </td>
                    {PERMISSION_COLS.map((col) => {
                      const checked = Boolean(cargo[col.key]);
                      return (
                        <td key={col.key} className="py-3 px-2.5 text-center">
                          <button
                            type="button"
                            disabled={busyId === cargo.id || isRootAdmin}
                            onClick={() => void handleTogglePerm(cargo, col.key)}
                            className={`w-7 h-7 border inline-flex items-center justify-center transition-colors ${
                              checked
                                ? 'bg-[#111111] border-[#111111] text-white'
                                : 'bg-white border-[#E4E4E7] text-transparent hover:border-[#71717A]'
                            } ${isRootAdmin ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      );
                    })}
                    <td className="py-3 px-4 text-right">
                      {!cargo.es_sistema && (
                        confirmDeleteCargoId === cargo.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === cargo.id}
                              onClick={() => void handleDeleteCargo(cargo)}
                              className="px-2 py-1 bg-[#BE123C] text-white font-mono text-[10px] font-bold uppercase cursor-pointer"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCargoId(null)}
                              className="px-2 py-1 border border-[#E4E4E7] bg-white text-[#52525B] font-mono text-[10px] cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === cargo.id}
                            onClick={() => setConfirmDeleteCargoId(cargo.id)}
                            title="Eliminar cargo"
                            className="p-1.5 text-[#71717A] hover:text-[#BE123C] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Asignación rápida de Cargo y Contraseña por Usuario */}
      {!hideUsersDirectory && (
        <div className="bg-white border border-[#E4E4E7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E4E7]">
          <h3 className="text-sm font-bold text-[#111111]">Control de Accesos y Claves por Usuario</h3>
          <p className="text-[11px] text-[#52525B] mt-0.5">
            Asigna cargos y restablece contraseñas unificadas (mínimo 4 dígitos) para ingreso Web, Desktop y PIN de Comandera.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAFAFA] border-b border-[#E4E4E7] text-[#52525B] font-mono text-[10px] uppercase">
              <tr>
                <th className="py-2.5 px-4">Colaborador</th>
                <th className="py-2.5 px-4">Usuario</th>
                <th className="py-2.5 px-4">Cargo Asignado</th>
                <th className="py-2.5 px-4">Rol Derivado</th>
                <th className="py-2.5 px-4 text-right">Contraseña</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAE2]">
              {operarios.map((op) => {
                const isProtectedAdmin = op.username.toLowerCase() === 'admin';
                return (
                  <tr key={op.id} className="hover:bg-[#FAFAFA]/60">
                    <td className="py-2.5 px-4 font-bold text-[#111111]">{op.nombre_cajero}</td>
                    <td className="py-2.5 px-4 font-mono text-[#52525B]">@{op.username}</td>
                    <td className="py-2.5 px-4">
                      <select
                        disabled={busyId === op.id || isProtectedAdmin}
                        value={op.cargo_area}
                        onChange={(e) => void handleChangeUserCargo(op, e.target.value)}
                        className="h-8 px-2.5 border border-[#E4E4E7] bg-white text-xs font-semibold outline-none disabled:opacity-60"
                      >
                        {cargos.map((c) => (
                          <option key={c.id} value={c.nombre}>
                            {c.nombre}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[#52525B]">{op.rol_sistema}</td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setPinModalUser(op);
                          setNewPinValue('1234');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 h-8 border border-[#E4E4E7] bg-[#FAFAFA] hover:bg-white text-[11px] font-semibold cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" /> Cambiar Clave
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {pinModalUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form onSubmit={(e) => void handleSaveNewPin(e)} className="bg-white border border-[#E4E4E7] max-w-xs w-full p-5 space-y-3 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2">
              <h4 className="font-bold text-sm">Cambiar Clave — {pinModalUser.nombre_cajero}</h4>
              <button type="button" onClick={() => setPinModalUser(null)} className="p-1 text-[#71717A] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[#52525B]">
              Mínimo 4 dígitos. Se aplicará igual para inicio de sesión y PIN de comandera.
            </p>
            <input
              required
              minLength={4}
              type="text"
              value={newPinValue}
              onChange={(e) => setNewPinValue(e.target.value)}
              placeholder="Ej: 1234"
              className="w-full h-10 px-3 border border-[#E4E4E7] font-mono text-sm outline-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPinModalUser(null)} className="px-3 h-9 border border-[#E4E4E7] text-xs cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={busyId === pinModalUser.id} className="px-4 h-9 bg-[#111111] text-white font-mono text-xs font-bold uppercase cursor-pointer">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

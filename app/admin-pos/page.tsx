'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  Users,
  MapPin,
  UserCheck,
  Tags,
  Plus,
  Pencil,
  Trash2,
  X,
  Check,
  Monitor,
  ShieldAlert,
  Unlink,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import AdminDispositivosCocinaTab from '@/components/admin-pos/AdminDispositivosCocinaTab';
import AdminPosCierresZTab from '@/components/admin-pos/AdminPosCierresZTab';
import AdminUsuariosPersonalPanel from '@/components/admin-pos/AdminUsuariosPersonalPanel';
import AdminClientesPanel from '@/components/admin-pos/AdminClientesPanel';
import PosCategoriasManagerPanel from '@/components/admin-pos/PosCategoriasManagerPanel';
import type { PosCargoRecord } from '@/lib/rbacPermissions';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';
import { type AdminPosTab, resolveAdminPosTabFromSearch } from '@/lib/adminPosTabResolver';
import { posFetch } from '@/lib/posApiClient';
import {
  CASHIER_FILTER_CHANNELS,
  DEFAULT_CASHIER_TICKET_FILTER,
  normalizeCashierFilterKey,
  sanitizeCashierTicketFilter,
  type CashierFilterChannelKey,
  type CashierTicketVisibilityFilter,
} from '@/lib/posCashierTicketFilter';

interface CajaAdmin {
  id: string;
  nombre: string;
  es_principal: boolean;
  tipo_terminal?: 'CAJA_COBRO' | 'COMANDERO_SALON';
  device_id?: string | null;
  ip_local?: string;
  ultima_conexion_at?: string | null;
  activa: boolean;
  vinculada?: boolean;
  turno_abierto?: boolean;
  ticket_visibility_filter?: CashierTicketVisibilityFilter | null;
}

interface Operario {
  id: string;
  username: string;
  nombre_cajero: string;
  cargo_area: string;
  telefono: string;
  correo: string;
  rol_sistema: 'GESTOR' | 'OPERATIVO_POS';
  activo: boolean;
}

interface Zona {
  id: string;
  nombre: string;
  orden: number;
}

interface Mesa {
  id: string;
  numero: number;
  nombre: string;
  zona: string;
  capacidad: number;
  estado: string;
}

interface Cliente {
  id: string;
  nombre: string;
  telefono: string;
  direccion: string;
  barrio: string;
  correo: string;
  notas: string;
}

interface Categoria {
  id: string;
  nombre: string;
  es_inventariable: boolean;
  orden: number;
}

export default function AdminPosPage() {
  const { user } = useAuth();
  const isAdmin = hasFullSuiteAccess(user);

  const [tab, setTab] = useState<AdminPosTab>('CAJAS');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [cajas, setCajas] = useState<CajaAdmin[]>([]);
  const [operarios, setOperarios] = useState<Operario[]>([]);
  const [cargos, setCargos] = useState<PosCargoRecord[]>([]);
  const [zonas, setZonas] = useState<Zona[]>([]);
  const [mesas, setMesas] = useState<Mesa[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);

  // Modales simples CRUD
  const [modalCaja, setModalCaja] = useState<(Partial<CajaAdmin> & { password_caja?: string }) | null>(null);
  const [modalZona, setModalZona] = useState<(Partial<Zona> & { old_nombre?: string }) | null>(null);
  const [modalMesa, setModalMesa] = useState<Partial<Mesa> | null>(null);

  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setMsg({ type, text });
    if (notifyTimerRef.current) {
      clearTimeout(notifyTimerRef.current);
    }
    notifyTimerRef.current = setTimeout(() => {
      setMsg(null);
      notifyTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rCaj, rOp, rZm, rCl, rCat] = await Promise.all([
        posFetch('/api/admin-pos/cajas', { cache: 'no-store' }),
        posFetch('/api/operarios', { cache: 'no-store' }),
        posFetch('/api/admin-pos/zonas-mesas', { cache: 'no-store' }),
        posFetch('/api/admin-pos/clientes', { cache: 'no-store' }),
        posFetch('/api/admin-pos/categorias', { cache: 'no-store' }),
      ]);
      const [dCaj, dOp, dZm, dCl, dCat] = await Promise.all([
        rCaj.json().catch(() => null),
        rOp.json().catch(() => null),
        rZm.json().catch(() => null),
        rCl.json().catch(() => null),
        rCat.json().catch(() => null),
      ]);
      if (rCaj.ok && dCaj?.success) setCajas(dCaj.cajas || []);
      if (rOp.ok && dOp?.success) {
        setOperarios(dOp.operarios || []);
        if (Array.isArray(dOp.cargos)) setCargos(dOp.cargos);
      }
      if (rZm.ok && dZm?.success) {
        setZonas(dZm.zonas || []);
        setMesas(dZm.mesas || []);
      }
      if (rCl.ok && dCl?.success) setClientes(dCl.clientes || []);
      if (rCat.ok && dCat?.success) setCategorias(dCat.categorias || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void loadAll();
  }, [isAdmin, loadAll]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const resolved = resolveAdminPosTabFromSearch(window.location.search);
    setTab(resolved.tab);
    if (resolved.shouldCleanUrl) {
      window.history.replaceState(null, '', '/admin-pos');
    }
  }, []);

  if (!isAdmin) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-sm text-center space-y-2">
          <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
          <h2 className="font-bold text-slate-900 text-base">Acceso Restringido</h2>
          <p className="text-xs text-slate-500">Solo el Administrador puede gestionar la configuración del Punto POS.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] bg-[#FFFFFF] px-2.5 sm:px-6 lg:px-8 py-4 sm:py-6">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Header Editorial 1px */}
        <div className="bg-[#FFFFFF] border border-[#E4E4E7] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#71717A] mb-0.5">
              CONFIGURACIÓN TERMINAL
            </div>
            <h1 className="text-base sm:text-lg font-bold text-[#111111]">Administración POS</h1>
            <p className="text-xs text-[#52525B] mt-0.5">
              Gestión centralizada de personal operativo, zonas y mesas, clientes y categorías de alimentos.
            </p>
          </div>

          {msg && (
            <div
              className={`px-3.5 py-2 text-xs font-semibold border ${
                msg.type === 'ok'
                  ? 'bg-[#EAF6EF] text-[#15803D] border-[#B9DEC8]'
                  : 'bg-[#FBECEE] text-[#BE123C] border-[#E7BDC5]'
              }`}
            >
              {msg.text}
            </div>
          )}
        </div>

        {/* Pestañas Editoriales 1px con scroll horizontal táctil */}
        <div className="flex items-center overflow-x-auto no-scrollbar border border-[#E4E4E7] bg-[#FAFAFA]">
          {(
            [
              { id: 'CAJAS', label: `Cajas (${cajas.length})`, icon: Monitor },
              { id: 'DISPOSITIVOS', label: 'Dispositivos y Cocina', icon: Printer },
              { id: 'USUARIOS', label: `Usuarios y Roles (${operarios.length})`, icon: Users },
              { id: 'MESAS', label: `Zonas (${zonas.length}) y Mesas (${mesas.length})`, icon: MapPin },
              { id: 'CLIENTES', label: `Clientes (${clientes.length})`, icon: UserCheck },
              { id: 'CATEGORIAS', label: `Categorías (${categorias.length})`, icon: Tags },
              { id: 'CIERRES_Z', label: 'Cierres y Z General', icon: ShieldCheck },
            ] as const
          ).map((t, idx) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 h-10 font-mono text-[11px] font-bold uppercase tracking-[0.06em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  idx > 0 ? 'border-l border-[#E4E4E7]' : ''
                } ${
                  active
                    ? 'bg-[#111111] text-white'
                    : 'bg-[#FAFAFA] text-[#52525B] hover:bg-white hover:text-[#111111]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="bg-[#FFFFFF] border border-[#E4E4E7] p-10 text-center font-mono text-xs text-[#52525B]">
            Cargando configuración POS...
          </div>
        ) : (
          <>
            {/* TAB DISPOSITIVOS Y COCINA (IMPRESORAS TÉRMICAS, CAJONES MONEDEROS, KANBAN) */}
            {tab === 'DISPOSITIVOS' && <AdminDispositivosCocinaTab notify={notify} />}

            {/* TAB 0: CAJAS / TERMINALES POS */}
            {tab === 'CAJAS' && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Cajas / Terminales del Negocio</h2>
                    <p className="text-[11px] text-slate-500">
                      Cada computador POS selecciona una caja libre la primera vez y queda vinculado por su IP e identificador único.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setModalCaja({
                        nombre: '',
                        password_caja: '1234',
                        es_principal: cajas.length === 0,
                        activa: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Nueva Caja
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="py-3 px-4">Nombre de Caja</th>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Vinculación Dispositivo</th>
                        <th className="py-3 px-4">IP Local</th>
                        <th className="py-3 px-4">Turno Hoy</th>
                        <th className="py-3 px-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cajas.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-bold text-slate-900">{c.nombre}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2.5 py-1 rounded-lg font-semibold ${
                                c.es_principal
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {c.tipo_terminal === 'COMANDERO_SALON'
                                ? 'Comandero (Solo Pedidos)'
                                : c.es_principal
                                  ? 'Principal (Cobra)'
                                  : 'Auxiliar (Cobra)'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2.5 py-1 rounded-lg font-semibold ${
                                c.vinculada
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-zinc-100 text-zinc-600'
                              }`}
                            >
                              {c.vinculada
                                ? c.tipo_terminal === 'COMANDERO_SALON'
                                  ? 'Vinculado (Comandero)'
                                  : 'Vinculada a PC'
                                : 'Libre'}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-600">{c.ip_local || '—'}</td>
                          <td className="py-3 px-4">
                            {c.turno_abierto ? (
                              <span className="text-emerald-700 font-bold">Abierto</span>
                            ) : (
                              <span className="text-slate-400">Cerrado</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right space-x-1">
                            {c.vinculada && (
                              <button
                                type="button"
                                title="Liberar PC vinculado para usar esta caja en otro computador"
                                onClick={async () => {
                                  const res = await posFetch('/api/admin-pos/cajas', {
                                    method: 'PUT',
                                    cache: 'no-store',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ id: c.id, action: 'LIBERAR_PC' }),
                                  });
                                  const d = await res.json().catch(() => null);
                                  if (res.ok && d?.success) { notify('ok', `${c.nombre} liberada.`); void loadAll(); }
                                  else notify('err', d?.error || 'Error');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
                              >
                                <Unlink className="w-3 h-3" /> Liberar Dispositivo
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setModalCaja({
                                  ...c,
                                  password_caja: '',
                                  ticket_visibility_filter: sanitizeCashierTicketFilter(
                                    c.ticket_visibility_filter ?? DEFAULT_CASHIER_TICKET_FILTER
                                  ),
                                })
                              }
                              className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await posFetch(`/api/admin-pos/cajas?id=${c.id}`, { method: 'DELETE', cache: 'no-store' });
                                const d = await res.json().catch(() => null);
                                if (res.ok && d?.success) { notify('ok', 'Caja eliminada.'); void loadAll(); }
                                else notify('err', d?.error || 'Error');
                              }}
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Tarjeta App Móvil Android ELIANA Comandero (.apk) */}
                <div className="p-4 sm:p-5 border-t border-[#E4E4E7] bg-[#FAFAFA] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#15803D]">
                      APP MÓVIL ANDROID INSTALABLE
                    </div>
                    <h3 className="text-sm font-bold text-[#111111]">
                      ELIANA Comandero (.apk) — Meseros en Datos Móviles (4G/5G) o Wi-Fi
                    </h3>
                    <p className="text-xs text-[#52525B] mt-0.5">
                      Instala el APK en los teléfonos de los meseros: solo escogen su comandera e ingresan la contraseña de terminal (sin configurar IPs ni depender de la misma red).
                    </p>
                  </div>
                  <a
                    href="https://github.com/jungle13/lafincaweb/releases/download/comandero-apk-latest/ELIANA-Comandero.apk"
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 h-10 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.08em] inline-flex items-center justify-center whitespace-nowrap shrink-0"
                  >
                    Descargar APK Android
                  </a>
                </div>
              </div>
            )}

            {/* TAB USUARIOS Y ROLES (UNIFICADO) */}
            {tab === 'USUARIOS' && (
              <AdminUsuariosPersonalPanel
                currentUsername={user?.username}
                onChanged={loadAll}
                notify={notify}
                title="Usuarios y Roles"
              />
            )}

            {/* TAB 2: ZONAS Y MESAS */}
            {tab === 'MESAS' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden h-fit">
                  <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Zonas / Ubicaciones</h2>
                    <button
                      type="button"
                      onClick={() => setModalZona({ nombre: '', orden: zonas.length + 1 })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Zona
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {zonas.map((z) => (
                      <div key={z.id} className="px-4 py-3 flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">{z.nombre}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setModalZona({ ...z, old_nombre: z.nombre })}
                            className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await posFetch(`/api/admin-pos/zonas-mesas?kind=ZONA&id=${z.id}`, { method: 'DELETE', cache: 'no-store' });
                              const d = await res.json().catch(() => null);
                              if (res.ok && d?.success) { notify('ok', 'Zona eliminada.'); void loadAll(); }
                              else notify('err', d?.error || 'Error');
                            }}
                            className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Mesas Configuradas</h2>
                    <button
                      type="button"
                      onClick={() =>
                        setModalMesa({
                          numero: (mesas[mesas.length - 1]?.numero || 0) + 1,
                          nombre: `Mesa ${(mesas[mesas.length - 1]?.numero || 0) + 1}`,
                          zona: zonas[0]?.nombre || 'Salón Principal',
                          capacidad: 4,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Nueva Mesa
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                        <tr>
                          <th className="py-3 px-4">#</th>
                          <th className="py-3 px-4">Nombre</th>
                          <th className="py-3 px-4">Zona</th>
                          <th className="py-3 px-4">Capacidad</th>
                          <th className="py-3 px-4 text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {mesas.map((m) => (
                          <tr key={m.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono text-slate-500">{m.numero}</td>
                            <td className="py-3 px-4 font-semibold text-slate-900">{m.nombre}</td>
                            <td className="py-3 px-4 text-slate-700">{m.zona}</td>
                            <td className="py-3 px-4 text-slate-600">{m.capacidad} pers.</td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setModalMesa({ ...m })}
                                className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await posFetch(`/api/admin-pos/zonas-mesas?kind=MESA&id=${m.id}`, { method: 'DELETE', cache: 'no-store' });
                                  const d = await res.json().catch(() => null);
                                  if (res.ok && d?.success) { notify('ok', 'Mesa eliminada.'); void loadAll(); }
                                  else notify('err', d?.error || 'Error');
                                }}
                                className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CLIENTES */}
            {tab === 'CLIENTES' && (
              <AdminClientesPanel onChanged={loadAll} notify={notify} />
            )}

            {/* TAB 4: CATEGORÍAS DE ALIMENTOS */}
            {tab === 'CATEGORIAS' && (
              <PosCategoriasManagerPanel onChanged={loadAll} />
            )}

            {/* TAB 5: CIERRES Y Z GENERAL */}
            {tab === 'CIERRES_Z' && (
              <AdminPosCierresZTab notify={notify} />
            )}
          </>
        )}
      </div>

      {/* Modal Caja */}
      {modalCaja && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await posFetch('/api/admin-pos/cajas', {
                  method: modalCaja.id ? 'PUT' : 'POST',
                  cache: 'no-store',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(modalCaja),
                });
                const d = await res.json().catch(() => null);
                if (!res.ok || !d?.success) notify('err', d?.error || 'Error guardando caja');
                else {
                  setModalCaja(null);
                  notify('ok', 'Caja guardada.');
                  void loadAll();
                }
              } finally {
                setBusy(false);
              }
            }}
            className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[90vh] flex flex-col shadow-xl text-xs overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 shrink-0">
              <h3 className="font-bold text-sm text-slate-900">{modalCaja.id ? 'Editar Caja' : 'Nueva Caja'}</h3>
              <button type="button" onClick={() => setModalCaja(null)} className="p-1 text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
            <input
              required
              placeholder="Nombre (Ej: CAJA PRINCIPAL, CAJA DOMICILIOS)"
              value={modalCaja.nombre || ''}
              onChange={(e) => setModalCaja({ ...modalCaja, nombre: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl uppercase font-semibold"
            />
            <input
              required={!modalCaja.id}
              type="password"
              placeholder={modalCaja.id ? 'Nueva contraseña (opcional)' : 'Contraseña de apertura'}
              value={modalCaja.password_caja || ''}
              onChange={(e) => setModalCaja({ ...modalCaja, password_caja: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600 block">Tipo de Terminal</label>
              <select
                value={modalCaja.tipo_terminal || 'CAJA_COBRO'}
                onChange={(e) => {
                  const val = e.target.value as 'CAJA_COBRO' | 'COMANDERO_SALON';
                  setModalCaja({
                    ...modalCaja,
                    tipo_terminal: val,
                    es_principal: val === 'COMANDERO_SALON' ? false : modalCaja.es_principal,
                  });
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold bg-white"
              >
                <option value="CAJA_COBRO">Caja de Cobro (Cobra, Cajón y Corte X/Z)</option>
                <option value="COMANDERO_SALON">Comandero de Salón (Solo Pedidos/Comandas · $0 Dinero)</option>
              </select>
            </div>
            {modalCaja.tipo_terminal !== 'COMANDERO_SALON' && (
              <>
                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(modalCaja.es_principal)}
                    onChange={(e) => setModalCaja({ ...modalCaja, es_principal: e.target.checked })}
                    className="w-4 h-4 rounded"
                  />
                  <span className="font-semibold text-slate-700">Marcar como Caja Principal</span>
                </label>

                {/* Filtro visual predeterminado de tickets */}
                {(() => {
                  const preset = sanitizeCashierTicketFilter(
                    modalCaja.ticket_visibility_filter ?? DEFAULT_CASHIER_TICKET_FILTER
                  );
                  const updatePreset = (next: CashierTicketVisibilityFilter) =>
                    setModalCaja({ ...modalCaja, ticket_visibility_filter: next });
                  const toggleCh = (ch: CashierFilterChannelKey) => {
                    const exists = preset.channels.includes(ch);
                    updatePreset({
                      ...preset,
                      channels: exists
                        ? preset.channels.filter((c) => c !== ch)
                        : [...preset.channels, ch],
                    });
                  };
                  const toggleTerm = (idOrName: string) => {
                    const norm = normalizeCashierFilterKey(idOrName);
                    if (!norm) return;
                    const exists = preset.terminalKeys.includes(norm);
                    updatePreset({
                      ...preset,
                      terminalKeys: exists
                        ? preset.terminalKeys.filter((k) => k !== norm)
                        : [...preset.terminalKeys, norm],
                    });
                  };
                  const toggleOp = (uname: string) => {
                    const norm = normalizeCashierFilterKey(uname);
                    if (!norm) return;
                    const exists = preset.userKeys.includes(norm);
                    updatePreset({
                      ...preset,
                      userKeys: exists
                        ? preset.userKeys.filter((k) => k !== norm)
                        : [...preset.userKeys, norm],
                    });
                  };

                  return (
                    <div className="mt-2 p-3 rounded-xl border border-slate-200 bg-slate-50/80 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wide">
                          Filtro visual predeterminado de tickets
                        </span>
                        <button
                          type="button"
                          onClick={() => updatePreset(DEFAULT_CASHIER_TICKET_FILTER)}
                          className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                        >
                          Limpiar (Ver todos)
                        </button>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 block">
                          Canales {preset.channels.length === 0 ? '(Todos)' : `(${preset.channels.length})`}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {CASHIER_FILTER_CHANNELS.map((ch) => {
                            const active = preset.channels.includes(ch.key);
                            return (
                              <button
                                key={ch.key}
                                type="button"
                                onClick={() => toggleCh(ch.key)}
                                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  active
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                {ch.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 block">
                          Terminales origen {preset.terminalKeys.length === 0 ? '(Todas)' : `(${preset.terminalKeys.length})`}
                        </span>
                        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                          {cajas.map((term) => {
                            const normId = normalizeCashierFilterKey(term.id);
                            const normName = normalizeCashierFilterKey(term.nombre);
                            const active =
                              preset.terminalKeys.includes(normId) ||
                              preset.terminalKeys.includes(normName);
                            return (
                              <button
                                key={term.id}
                                type="button"
                                onClick={() => toggleTerm(term.id)}
                                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                {term.nombre}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 block">
                          Usuarios / Meseros {preset.userKeys.length === 0 ? '(Todos)' : `(${preset.userKeys.length})`}
                        </span>
                        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                          {operarios
                            .filter((o) => o.activo)
                            .map((op) => {
                              const normU = normalizeCashierFilterKey(op.username || op.nombre_cajero);
                              const active = preset.userKeys.includes(normU);
                              return (
                                <button
                                  key={op.id}
                                  type="button"
                                  onClick={() => toggleOp(op.username || op.nombre_cajero)}
                                  className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                    active
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  {op.nombre_cajero}
                                </button>
                              );
                            })}
                        </div>
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                        <input
                          type="checkbox"
                          checked={preset.alwaysShowNewLocalTickets}
                          onChange={(e) =>
                            updatePreset({
                              ...preset,
                              alwaysShowNewLocalTickets: e.target.checked,
                            })
                          }
                          className="w-3.5 h-3.5 accent-blue-600"
                        />
                        <span className="text-[11px] font-semibold text-slate-700">
                          Mostrar siempre tickets nuevos creados en esta caja
                        </span>
                      </label>
                    </div>
                  );
                })()}
              </>
            )}
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
              <button type="button" onClick={() => setModalCaja(null)} className="px-4 py-2 rounded-xl text-slate-600 cursor-pointer">Cancelar</button>
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold cursor-pointer"><Check className="w-3.5 h-3.5" /> Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Zona */}
      {modalZona && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await posFetch('/api/admin-pos/zonas-mesas', {
                  method: modalZona.id ? 'PUT' : 'POST',
                  cache: 'no-store',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ kind: 'ZONA', ...modalZona }),
                });
                const d = await res.json().catch(() => null);
                if (!res.ok || !d?.success) notify('err', d?.error || 'Error');
                else { setModalZona(null); notify('ok', 'Zona guardada.'); void loadAll(); }
              } finally { setBusy(false); }
            }}
            className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <h3 className="font-bold text-sm text-slate-900">{modalZona.id ? 'Editar Zona' : 'Nueva Zona'}</h3>
            <input required placeholder="Nombre de la zona (Ej: Terraza, Segundo Piso)" value={modalZona.nombre || ''} onChange={(e) => setModalZona({ ...modalZona, nombre: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalZona(null)} className="px-4 py-2 rounded-xl text-slate-600 cursor-pointer">Cancelar</button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold cursor-pointer">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Mesa */}
      {modalMesa && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await posFetch('/api/admin-pos/zonas-mesas', {
                  method: modalMesa.id ? 'PUT' : 'POST',
                  cache: 'no-store',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ kind: 'MESA', ...modalMesa }),
                });
                const d = await res.json().catch(() => null);
                if (!res.ok || !d?.success) notify('err', d?.error || 'Error');
                else { setModalMesa(null); notify('ok', 'Mesa guardada.'); void loadAll(); }
              } finally { setBusy(false); }
            }}
            className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-3 shadow-xl text-xs"
          >
            <h3 className="font-bold text-sm text-slate-900">{modalMesa.id ? 'Editar Mesa' : 'Nueva Mesa'}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" required placeholder="Número" value={modalMesa.numero || ''} onChange={(e) => setModalMesa({ ...modalMesa, numero: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
              <input type="number" required placeholder="Capacidad" value={modalMesa.capacidad || 4} onChange={(e) => setModalMesa({ ...modalMesa, capacidad: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            </div>
            <input required placeholder="Nombre (Ej: Mesa 1)" value={modalMesa.nombre || ''} onChange={(e) => setModalMesa({ ...modalMesa, nombre: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            <select value={modalMesa.zona || zonas[0]?.nombre || 'Salón Principal'} onChange={(e) => setModalMesa({ ...modalMesa, zona: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
              {zonas.map((z) => <option key={z.id} value={z.nombre}>{z.nombre}</option>)}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalMesa(null)} className="px-4 py-2 rounded-xl text-slate-600 cursor-pointer">Cancelar</button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold cursor-pointer">Guardar</button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
}

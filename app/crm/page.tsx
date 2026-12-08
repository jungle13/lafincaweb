'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  ClipboardList,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  Users,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { formatCrmWhatsappGreeting, loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import { useAuth } from '@/context/AuthContext';
import CrmClientBitacoraView, {
  type CrmBitacoraRecord,
  type CrmClienteRecord,
  type CrmPedidoRecord,
} from '@/components/crm/CrmClientBitacoraView';
import CrmOrderBuilderModal, {
  type CrmCatalogInsumo,
  type CrmCatalogProduct,
} from '@/components/crm/CrmOrderBuilderModal';

export default function CrmPage() {
  const { user } = useAuth();
  const usuarioActual = user?.username || 'Asesor CRM';
  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN' || ['admin', 'eliana'].includes(String(user?.username || '').toLowerCase());

  const [tab, setTab] = useState<'CLIENTES' | 'PEDIDOS'>('CLIENTES');
  const [clientes, setClientes] = useState<CrmClienteRecord[]>([]);
  const [pedidos, setPedidos] = useState<CrmPedidoRecord[]>([]);
  const [bitacora, setBitacora] = useState<CrmBitacoraRecord[]>([]);
  const [productosPos, setProductosPos] = useState<CrmCatalogProduct[]>([]);
  const [insumosCatalog, setInsumosCatalog] = useState<CrmCatalogInsumo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const [activeClienteId, setActiveClienteId] = useState<string | null>(null);
  const [showOrderBuilder, setShowOrderBuilder] = useState(false);
  const [editingOrder, setEditingOrder] = useState<CrmPedidoRecord | null>(null);

  // Nuevo / Editar cliente (Empresa opcional, Contacto y Teléfono obligatorios)
  const [showNewClient, setShowNewClient] = useState(false);
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [contacto, setContacto] = useState('');
  const [telefono, setTelefono] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [direccion, setDireccion] = useState('');
  const [barrio, setBarrio] = useState('');
  const [notas, setNotas] = useState('');

  const notifyToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const loadCrm = useCallback(async (withCatalog = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/crm${withCatalog ? '?include_catalog=1' : ''}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.success) {
        setClientes(data.clientes || []);
        setPedidos(data.pedidos || []);
        setBitacora(data.bitacora || []);
        if (Array.isArray(data.productosPos)) setProductosPos(data.productosPos);
        if (Array.isArray(data.insumosCatalog)) setInsumosCatalog(data.insumosCatalog);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCrm(true);
  }, [loadCrm]);

  const filteredClientes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clientes;
    return clientes.filter(
      (c) =>
        c.nombre_contacto.toLowerCase().includes(q) ||
        c.telefono.toLowerCase().includes(q) ||
        (c.empresa_entidad || '').toLowerCase().includes(q) ||
        (c.barrio || '').toLowerCase().includes(q) ||
        c.codigo.toLowerCase().includes(q)
    );
  }, [clientes, search]);

  const activeCliente = useMemo(
    () => clientes.find((c) => c.id === activeClienteId) || null,
    [clientes, activeClienteId]
  );

  // Navegación con flechas ↑↓ y Enter sobre la lista de clientes
  useEffect(() => {
    if (activeCliente || showNewClient || showOrderBuilder || tab !== 'CLIENTES') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(Math.max(0, filteredClientes.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && target?.tagName !== 'INPUT' && filteredClientes[selectedIdx]) {
        e.preventDefault();
        setActiveClienteId(filteredClientes[selectedIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCliente, showNewClient, showOrderBuilder, tab, filteredClientes, selectedIdx]);

  const openEditClient = (cli: CrmClienteRecord) => {
    setEditingClientId(cli.id);
    setContacto(cli.nombre_contacto || '');
    setTelefono(cli.telefono || '');
    setEmpresa(cli.empresa_entidad || '');
    setDireccion(cli.direccion || '');
    setBarrio(cli.barrio || '');
    setNotas(cli.notas || '');
    setShowNewClient(true);
  };

  const handleDeleteClient = async (cli: CrmClienteRecord) => {
    if (!window.confirm(`¿Eliminar al cliente "${cli.nombre_contacto}"? Si tiene pedidos históricos se conservará su historial contable y se ocultará del directorio.`)) {
      return;
    }
    const res = await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ELIMINAR_CLIENTE', cliente_id: cli.id }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      if (activeClienteId === cli.id) setActiveClienteId(null);
      notifyToast(`Cliente "${cli.nombre_contacto}" eliminado del directorio.`);
      await loadCrm(false);
    } else {
      notifyToast(json.error || 'No se pudo eliminar el cliente');
    }
  };

  const handleCancelPedido = async (p: CrmPedidoRecord) => {
    const estaComandado =
      Boolean(p.comandado_at) || ['COMANDADO_COCINA', 'EN_RUTA_DOMICILIO'].includes(p.estado_operativo);
    if (estaComandado && !isAdmin) {
      notifyToast('Solo un usuario Administrativo puede cancelar un pedido que ya fue comandado.');
      return;
    }
    const motivo = window.prompt(
      estaComandado
        ? `CANCELACIÓN ADMINISTRATIVA de ${p.codigo_pedido} (los platos comandados se enviarán a MERMAS). Ingresa el motivo obligatorio:`
        : `Motivo de cancelación para ${p.codigo_pedido} (opcional):`,
      ''
    );
    if (motivo === null) return;
    if (estaComandado && !motivo.trim()) {
      notifyToast('El motivo es obligatorio para cancelar un pedido comandado.');
      return;
    }
    const res = await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ANULAR_PEDIDO_CRM',
        pedido_id: p.id,
        motivo: motivo.trim() || 'Cancelado desde CRM',
        usuario_nombre: usuarioActual,
      }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      notifyToast(
        json.teniaComanda
          ? `Pedido ${p.codigo_pedido} cancelado y platos enviados a Mermas.`
          : `Pedido ${p.codigo_pedido} cancelado.`
      );
      await loadCrm(false);
    } else {
      notifyToast(json.error || 'No se pudo cancelar el pedido');
    }
  };

  const handleCreateCliente = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: editingClientId ? 'ACTUALIZAR_CLIENTE' : 'CREAR_CLIENTE',
        ...(editingClientId ? { id: editingClientId } : {}),
        nombre_contacto: contacto,
        telefono,
        empresa_entidad: empresa || null,
        direccion,
        barrio,
        notas,
      }),
    });
    const json = await res.json();
    if (res.ok && json.success && json.cliente) {
      const wasEdit = Boolean(editingClientId);
      setEditingClientId(null);
      setContacto('');
      setTelefono('');
      setEmpresa('');
      setDireccion('');
      setBarrio('');
      setNotas('');
      setShowNewClient(false);
      notifyToast(wasEdit ? 'Cliente actualizado.' : 'Cliente registrado. Abriendo bitácora...');
      await loadCrm(false);
      setActiveClienteId(json.cliente.id);
    } else {
      notifyToast(json.error || 'Error guardando cliente');
    }
  };

  const handleEnviarMenu = async (cli: CrmClienteRecord) => {
    const res = await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'REGISTRAR_ENVIO_MENU',
        cliente_id: cli.id,
        usuario_nombre: usuarioActual,
      }),
    });
    if (res.ok) {
      notifyToast(`Envío de menú registrado para ${cli.nombre_contacto}.`);
      void loadCrm(false);
      const digits = cli.telefono.replace(/\D/g, '');
      if (digits.length >= 10 && typeof window !== 'undefined') {
        const emp = loadCachedEmpresaConfig();
        const msg = encodeURIComponent(formatCrmWhatsappGreeting(emp, cli.nombre_contacto));
        window.open(`https://wa.me/57${digits.slice(-10)}?text=${msg}`, '_blank');
      }
    }
  };

  const kpis = useMemo(() => {
    const enCurso = pedidos.filter((p) => !['COBRADO', 'ANULADO'].includes(p.estado_operativo)).length;
    const pendientesCaja = pedidos.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length;
    const totalPedidos = pedidos
      .filter((p) => p.estado_operativo !== 'ANULADO')
      .reduce((acc, p) => acc + Number(p.gran_total || 0), 0);
    return { totalClientes: clientes.length, enCurso, pendientesCaja, totalPedidos };
  }, [clientes, pedidos]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-bold shadow-lg">
          {toast}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 px-5 py-4 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Briefcase className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">CRM Seguimiento de Clientes y Pedidos</h1>
            <p className="text-xs text-slate-500">
              Bitácora de llamadas, envío de menú por WhatsApp y generación de pedidos sincronizados con Caja POS.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingClientId(null);
              setContacto('');
              setTelefono('');
              setEmpresa('');
              setDireccion('');
              setBarrio('');
              setNotas('');
              setShowNewClient((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo Cliente
          </button>
          <button
            type="button"
            onClick={() => void loadCrm(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Formulario Nuevo Cliente */}
      {showNewClient && (
        <form onSubmit={handleCreateCliente} className="bg-white border border-slate-300 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="font-bold text-slate-700 block mb-1">Nombre de Contacto *</label>
            <input
              type="text"
              required
              autoFocus
              value={contacto}
              onChange={(e) => setContacto(e.target.value)}
              placeholder="Ej. María Fernanda López"
              className="w-full h-9 px-2.5 border border-slate-300"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Número de Contacto *</label>
            <input
              type="text"
              required
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Ej. 318 421 7095"
              className="w-full h-9 px-2.5 border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Empresa / Entidad (Opcional)</label>
            <input
              type="text"
              value={empresa}
              onChange={(e) => setEmpresa(e.target.value)}
              placeholder="Opcional si es persona natural"
              className="w-full h-9 px-2.5 border border-slate-300"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Dirección</label>
            <input
              type="text"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
              className="w-full h-9 px-2.5 border border-slate-300"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Barrio / Zona</label>
            <input
              type="text"
              value={barrio}
              onChange={(e) => setBarrio(e.target.value)}
              className="w-full h-9 px-2.5 border border-slate-300"
            />
          </div>
          <div className="flex items-end gap-2">
            <button type="submit" className="h-9 px-4 bg-slate-900 text-white font-bold cursor-pointer">
              {editingClientId ? 'Guardar Cambios' : 'Guardar e Ir a Bitácora'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNewClient(false);
                setEditingClientId(null);
              }}
              className="h-9 px-3 border border-slate-300 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {activeCliente ? (
        <CrmClientBitacoraView
          cliente={activeCliente}
          bitacora={bitacora.filter((b) => b.cliente_id === activeCliente.id)}
          pedidos={pedidos.filter((p) => p.cliente_id === activeCliente.id)}
          usuarioActual={usuarioActual}
          isAdmin={isAdmin}
          onBack={() => setActiveClienteId(null)}
          onRefresh={() => void loadCrm(false)}
          onEnviarMenu={handleEnviarMenu}
          onOpenOrderBuilder={() => {
            setEditingOrder(null);
            setShowOrderBuilder(true);
          }}
          onEditCliente={openEditClient}
          onDeleteCliente={handleDeleteClient}
          onEditPedido={(p) => {
            setEditingOrder(p);
            setShowOrderBuilder(true);
          }}
          onCancelPedido={handleCancelPedido}
        />
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase">Clientes Registrados</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">{kpis.totalClientes}</div>
            </div>
            <div className="bg-white border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase">Pedidos en Curso</div>
              <div className="text-lg font-bold text-emerald-700 mt-0.5">{kpis.enCurso}</div>
            </div>
            <div className="bg-white border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase">Pendientes en Caja POS</div>
              <div className="text-lg font-bold text-amber-700 mt-0.5">{kpis.pendientesCaja}</div>
            </div>
            <div className="bg-white border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Pedidos CRM</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">{formatMoney(kpis.totalPedidos)}</div>
            </div>
          </div>

          {/* Tabs + Buscador */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTab('CLIENTES')}
                className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                  tab === 'CLIENTES' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                <Users className="w-3.5 h-3.5" /> Clientes y Bitácora ({clientes.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('PEDIDOS')}
                className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                  tab === 'PEDIDOS' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" /> Pedidos Enviados a Caja ({pedidos.length})
              </button>
            </div>

            <div className="relative w-full sm:w-80">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSelectedIdx(0);
                }}
                placeholder="Buscar contacto, teléfono o empresa..."
                className="w-full h-8 pl-8 pr-2.5 border border-slate-300 text-xs outline-none focus:border-slate-900"
              />
            </div>
          </div>

          {tab === 'CLIENTES' ? (
            <div className="bg-white border border-slate-200 divide-y divide-slate-100">
              {filteredClientes.map((cli, idx) => (
                <div
                  key={cli.id}
                  onClick={() => {
                    setSelectedIdx(idx);
                    setActiveClienteId(cli.id);
                  }}
                  className={`p-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer ${
                    idx === selectedIdx ? 'bg-slate-50 border-l-4 border-l-slate-900' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 bg-slate-900 text-white font-mono text-[10.5px] font-bold">
                        {cli.codigo}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{cli.nombre_contacto}</span>
                      {cli.empresa_entidad && (
                        <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700">
                          {cli.empresa_entidad}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="w-3 h-3 text-slate-400" /> {cli.telefono || 'Sin teléfono'}
                      </span>
                      {cli.direccion && <span className="text-slate-500">{cli.direccion}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openEditClient(cli)}
                      title="Editar cliente"
                      className="p-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteClient(cli)}
                      title="Eliminar cliente"
                      className="p-1.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleEnviarMenu(cli)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Enviar Menú
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveClienteId(cli.id)}
                      className="px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" /> Bitácora / Pedido
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Pedido</th>
                    <th className="py-2.5 px-3">Entrega</th>
                    <th className="py-2.5 px-3">Cliente</th>
                    <th className="py-2.5 px-3">Gestor CRM</th>
                    <th className="py-2.5 px-3">Estado en Caja POS</th>
                    <th className="py-2.5 px-3">Factura / Pago</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pedidos.map((p) => {
                    const estaComandado =
                      Boolean(p.comandado_at) || ['COMANDADO_COCINA', 'EN_RUTA_DOMICILIO'].includes(p.estado_operativo);
                    const estaCerrado = ['COBRADO', 'ANULADO'].includes(p.estado_operativo);
                    return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-bold text-slate-900">{p.codigo_pedido}</td>
                      <td className="py-2 px-3 font-mono font-bold">{p.fecha_entrega}</td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-slate-900">{p.cliente_nombre}</div>
                        <div className="text-[11px] text-slate-500">{p.cliente_empresa || p.cliente_telefono}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-700">{p.creado_por_nombre}</td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900">{p.estado_operativo}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.caja_asignada_nombre ? `${p.caja_asignada_nombre} (${p.cajero_asignado_nombre || ''})` : 'Esperando caja'}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-[11px]">
                        {p.factura_consecutivo ? (
                          <span className="font-mono font-bold text-emerald-700">
                            {p.factura_consecutivo} · {p.metodo_pago_final}
                          </span>
                        ) : p.motivo_anulacion ? (
                          <span className="text-rose-700 font-semibold">Anulado: {p.motivo_anulacion}</span>
                        ) : (
                          <span className="text-slate-400">Pendiente</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-extrabold">{formatMoney(p.gran_total)}</td>
                      <td className="py-2 px-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          {!estaComandado && !estaCerrado && (
                            <button
                              type="button"
                              onClick={() => {
                                const cli = clientes.find((c) => c.id === p.cliente_id);
                                if (cli) setActiveClienteId(cli.id);
                                setEditingOrder(p);
                                setShowOrderBuilder(true);
                              }}
                              title="Editar pedido"
                              className="p-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!estaCerrado && (!estaComandado || isAdmin) && (
                            <button
                              type="button"
                              onClick={() => void handleCancelPedido(p)}
                              title={estaComandado ? 'Cancelar pedido comandado (Admin -> Mermas)' : 'Cancelar pedido'}
                              className="p-1 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
        </>
      )}

      {showOrderBuilder && (activeCliente || editingOrder) && (
        <CrmOrderBuilderModal
          clienteId={activeCliente?.id || editingOrder?.cliente_id || ''}
          clienteNombre={activeCliente?.nombre_contacto || editingOrder?.cliente_nombre || 'Cliente'}
          clienteEmpresa={activeCliente?.empresa_entidad ?? editingOrder?.cliente_empresa}
          usuarioNombre={usuarioActual}
          productosPos={productosPos}
          insumosCatalog={insumosCatalog}
          editingOrder={editingOrder}
          onCreated={() => {
            notifyToast(editingOrder ? 'Pedido actualizado.' : 'Pedido enviado a Pedidos CRM en Cajas POS.');
            setEditingOrder(null);
            void loadCrm(false);
          }}
          onClose={() => {
            setShowOrderBuilder(false);
            setEditingOrder(null);
          }}
        />
      )}
    </div>
  );
}

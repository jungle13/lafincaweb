'use client';

import React, { useState } from 'react';
import {
  ArrowLeft,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  ShoppingBag,
  Trash2,
  User,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { formatColombiaTime } from '@/lib/dateUtils';

export interface CrmClienteRecord {
  id: string;
  codigo: string;
  nombre_contacto: string;
  telefono: string;
  empresa_entidad?: string | null;
  direccion?: string | null;
  barrio?: string | null;
  correo?: string | null;
  etapa_seguimiento: string;
  ultimo_envio_menu?: string | null;
  ultima_interaccion_at?: string | null;
  ultimo_pedido_at?: string | null;
  notas?: string | null;
}

export interface CrmBitacoraRecord {
  id: string;
  cliente_id: string;
  tipo_evento: string;
  resultado_llamada?: string | null;
  telefono_marcado?: string | null;
  nota: string;
  usuario_nombre: string;
  pedido_id?: string | null;
  fecha_evento: string;
}

export interface CrmPedidoRecord {
  id: string;
  codigo_pedido: string;
  cliente_id: string;
  cliente_nombre: string;
  cliente_empresa?: string | null;
  cliente_telefono: string;
  fecha_entrega: string;
  hora_entrega_sugerida?: string | null;
  modalidad_sugerida: string;
  anotaciones_pedido?: string | null;
  gran_total: number;
  total_items: number;
  creado_por_nombre: string;
  estado_operativo: string;
  caja_asignada_nombre?: string | null;
  cajero_asignado_nombre?: string | null;
  canal_ejecucion_pos?: string | null;
  mesa_asignada?: number | null;
  domiciliario_asignado?: string | null;
  comandado_at?: string | null;
  cobrado_at?: string | null;
  factura_consecutivo?: string | null;
  metodo_pago_final?: string | null;
  valor_cobrado?: number | null;
  anulado_at?: string | null;
  anulado_por?: string | null;
  motivo_anulacion?: string | null;
  created_at: string;
  items?: Array<{
    id: string;
    producto_id?: string | null;
    codigo_producto?: string | null;
    nombre_producto: string;
    categoria?: string | null;
    unidad?: string | null;
    cantidad: number;
    precio_unitario: number;
    subtotal: number;
    notas_item?: string | null;
    detalle_compuesto?: Array<{ grupo: string; opcion: string; producto_ref_id?: string | null }> | null;
  }>;
}

interface CrmClientBitacoraViewProps {
  cliente: CrmClienteRecord;
  bitacora: CrmBitacoraRecord[];
  pedidos: CrmPedidoRecord[];
  usuarioActual: string;
  isAdmin: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onEnviarMenu: (cliente: CrmClienteRecord) => void;
  onOpenOrderBuilder: () => void;
  onEditCliente: (cliente: CrmClienteRecord) => void;
  onDeleteCliente: (cliente: CrmClienteRecord) => void;
  onEditPedido: (pedido: CrmPedidoRecord) => void;
  onCancelPedido: (pedido: CrmPedidoRecord) => void;
}

const ESTADO_LABELS: Record<string, { label: string; cls: string }> = {
  PENDIENTE_CAJA: { label: 'Sin caja asignada', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  TOMADO_EN_CAJA: { label: 'Tomado en Caja', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  EN_ESPERA_CAJA: { label: 'En Espera en Caja', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  COMANDADO_COCINA: { label: 'Comandado a Cocina', cls: 'bg-purple-50 text-purple-800 border-purple-200' },
  EN_RUTA_DOMICILIO: { label: 'En Ruta Domicilio', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  COBRADO: { label: 'Cobrado / Facturado', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  ANULADO: { label: 'Cancelado / Anulado', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

export default function CrmClientBitacoraView({
  cliente,
  bitacora,
  pedidos,
  usuarioActual,
  isAdmin,
  onBack,
  onRefresh,
  onEnviarMenu,
  onOpenOrderBuilder,
  onEditCliente,
  onDeleteCliente,
  onEditPedido,
  onCancelPedido,
}: CrmClientBitacoraViewProps) {
  const [tipoEvento, setTipoEvento] = useState<'LLAMADA' | 'INTENTO_CONTACTO' | 'NOTA'>('LLAMADA');
  const [resultado, setResultado] = useState('Contestó');
  const [telefonoMarcado, setTelefonoMarcado] = useState(cliente.telefono || '');
  const [quienLlamo, setQuienLlamo] = useState(usuarioActual);
  const [nota, setNota] = useState('');
  const [saving, setSaving] = useState(false);

  const handleLogEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nota.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REGISTRAR_BITACORA',
          cliente_id: cliente.id,
          tipo_evento: tipoEvento,
          resultado_llamada: tipoEvento === 'NOTA' ? null : resultado,
          telefono_marcado: telefonoMarcado.trim() || cliente.telefono,
          usuario_nombre: quienLlamo.trim() || usuarioActual,
          nota: nota.trim(),
        }),
      });
      if (res.ok) {
        setNota('');
        onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Cabecera Cliente */}
      <div className="bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Listado
          </button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 bg-slate-900 text-white font-mono text-[11px] font-bold">
                {cliente.codigo}
              </span>
              <h2 className="text-base font-bold text-slate-900">{cliente.nombre_contacto}</h2>
              {cliente.empresa_entidad && (
                <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700">
                  {cliente.empresa_entidad}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-mono font-semibold">
                <Phone className="w-3.5 h-3.5 text-slate-400" /> {cliente.telefono}
              </span>
              {cliente.direccion && <span>Dir: {cliente.direccion}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onEditCliente(cliente)}
            className="px-2.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            title="Editar cliente"
          >
            <Pencil className="w-3.5 h-3.5" /> Editar
          </button>
          <button
            type="button"
            onClick={() => onDeleteCliente(cliente)}
            className="px-2.5 py-2 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            title="Eliminar cliente"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onEnviarMenu(cliente)}
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <MessageCircle className="w-3.5 h-3.5" /> Enviar Menú
          </button>
          <button
            type="button"
            onClick={onOpenOrderBuilder}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" /> + Generar Pedido
          </button>
        </div>
      </div>

      {/* Registro Rápido en Bitácora */}
      <form onSubmit={handleLogEvent} className="bg-white border border-slate-200 p-4 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Registrar Seguimiento / Llamada en Bitácora
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          <select
            value={tipoEvento}
            onChange={(e) => setTipoEvento(e.target.value as any)}
            className="h-9 px-2.5 border border-slate-300 bg-white font-semibold"
          >
            <option value="LLAMADA">Llamada Realizada</option>
            <option value="INTENTO_CONTACTO">Intento de Contacto</option>
            <option value="NOTA">Nota General</option>
          </select>
          <select
            value={resultado}
            onChange={(e) => setResultado(e.target.value)}
            disabled={tipoEvento === 'NOTA'}
            className="h-9 px-2.5 border border-slate-300 bg-white font-semibold disabled:opacity-50"
          >
            <option value="Contestó">Contestó</option>
            <option value="No contesta">No contesta</option>
            <option value="Ocupado / Buzón">Ocupado / Buzón</option>
            <option value="Volver a llamar">Volver a llamar</option>
          </select>
          <input
            type="text"
            value={telefonoMarcado}
            onChange={(e) => setTelefonoMarcado(e.target.value)}
            placeholder="Teléfono marcado"
            className="h-9 px-2.5 border border-slate-300 font-mono"
          />
          <input
            type="text"
            value={quienLlamo}
            onChange={(e) => setQuienLlamo(e.target.value)}
            placeholder="Quién realizó la gestión"
            className="h-9 px-2.5 border border-slate-300 font-semibold"
          />
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            required
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            placeholder="Escribe qué se habló, acuerdos, menú de interés o motivo..."
            className="flex-1 h-9 px-3 border border-slate-300 text-xs outline-none focus:border-slate-900"
          />
          <button
            type="submit"
            disabled={saving}
            className="px-4 h-9 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Guardar Nota
          </button>
        </div>
      </form>

      {/* Grid 2 columnas: Bitácora + Pedidos y Trazabilidad POS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-white border border-slate-200 p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Bitácora de Comunicación ({bitacora.length})
          </h3>
          <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
            {bitacora.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">Sin registros en bitácora aún.</div>
            ) : (
              bitacora.map((ev) => (
                <div key={ev.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-800">
                      {ev.tipo_evento}
                      {ev.resultado_llamada ? ` · ${ev.resultado_llamada}` : ''}
                    </span>
                    <span className="font-mono text-slate-500">
                      {String(ev.fecha_evento).slice(0, 10)} {formatColombiaTime(ev.fecha_evento)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">{ev.nota}</p>
                  <div className="text-[10.5px] text-slate-500 flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3 h-3" /> {ev.usuario_nombre}
                    </span>
                    {ev.telefono_marcado && <span className="font-mono">Tel: {ev.telefono_marcado}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Pedidos y Trazabilidad en Caja POS ({pedidos.length})
          </h3>
          <div className="space-y-2.5 max-h-[460px] overflow-y-auto">
            {pedidos.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">Este cliente aún no tiene pedidos generados.</div>
            ) : (
              pedidos.map((p) => {
                const st = ESTADO_LABELS[p.estado_operativo] || { label: p.estado_operativo, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
                const estaComandado =
                  Boolean(p.comandado_at) ||
                  ['COMANDADO_COCINA', 'EN_RUTA_DOMICILIO'].includes(p.estado_operativo);
                const estaCerrado = ['COBRADO', 'ANULADO'].includes(p.estado_operativo);
                const puedeEditar = !estaComandado && !estaCerrado;
                const puedeAnular = !estaCerrado && (!estaComandado || isAdmin);
                return (
                  <div key={p.id} className="border border-slate-200 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-slate-900">{p.codigo_pedido}</span>
                        <span className={`px-2 py-0.5 text-[10.5px] font-bold border ${st.cls}`}>{st.label}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-extrabold text-slate-950">{formatMoney(p.gran_total)}</span>
                        {puedeEditar && (
                          <button
                            type="button"
                            onClick={() => onEditPedido(p)}
                            className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Editar
                          </button>
                        )}
                        {puedeAnular && (
                          <button
                            type="button"
                            onClick={() => onCancelPedido(p)}
                            className="px-2 py-1 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> {estaComandado ? 'Cancelar (Admin)' : 'Cancelar'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Entrega: <b>{p.fecha_entrega}</b> {p.hora_entrega_sugerida || ''}</span>
                      <span>Gestor CRM: <b>{p.creado_por_nombre}</b></span>
                    </div>
                    <div className="text-[11px] bg-slate-50 border border-slate-200 p-2 space-y-0.5">
                      <div>
                        Caja POS: <b>{p.caja_asignada_nombre || 'Sin caja asignada aún'}</b>
                        {p.cajero_asignado_nombre ? ` · Cajero: ${p.cajero_asignado_nombre}` : ''}
                      </div>
                      {p.canal_ejecucion_pos && (
                        <div>
                          Ejecución: <b>{p.canal_ejecucion_pos}</b>
                          {p.mesa_asignada ? ` (Mesa ${p.mesa_asignada})` : ''}
                          {p.domiciliario_asignado ? ` · Repartidor: ${p.domiciliario_asignado}` : ''}
                        </div>
                      )}
                      {p.comandado_at && (
                        <div className="text-purple-700 font-semibold">
                          Comandado a cocina: {formatColombiaTime(p.comandado_at)}
                        </div>
                      )}
                      {p.estado_operativo === 'COBRADO' && (
                        <div className="text-emerald-700 font-bold">
                          Factura: {p.factura_consecutivo} · {p.metodo_pago_final} · Hora: {formatColombiaTime(p.cobrado_at)}
                        </div>
                      )}
                      {p.estado_operativo === 'ANULADO' && (
                        <div className="text-rose-700 font-bold">
                          Anulado por {p.anulado_por}: {p.motivo_anulacion}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

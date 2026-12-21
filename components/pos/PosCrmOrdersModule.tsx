'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Calendar, CheckCircle2, Clock, Phone, ShoppingBag, User } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { CrmPedidoRecord } from '@/components/crm/CrmClientBitacoraView';

interface PosCrmOrdersModuleProps {
  pedidos: CrmPedidoRecord[];
  currentCajaNombre: string;
  busyAction: boolean;
  isOnline?: boolean;
  onTomarPedidoEnCaja: (pedido: CrmPedidoRecord) => Promise<void>;
}

export default function PosCrmOrdersModule({
  pedidos,
  currentCajaNombre,
  busyAction,
  isOnline = true,
  onTomarPedidoEnCaja,
}: PosCrmOrdersModuleProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [detailPedido, setDetailPedido] = useState<CrmPedidoRecord | null>(null);

  // Permanece visible hasta que se cobre o se anule
  const activos = useMemo(
    () => pedidos.filter((p) => p.estado_operativo !== 'COBRADO' && p.estado_operativo !== 'ANULADO'),
    [pedidos]
  );

  useEffect(() => {
    if (selectedIdx >= activos.length) {
      setSelectedIdx(Math.max(0, activos.length - 1));
    }
  }, [activos.length, selectedIdx]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (detailPedido) {
        if (e.key === 'Escape') setDetailPedido(null);
        return;
      }
      if (activos.length === 0) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(activos.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && activos[selectedIdx]) {
        e.preventDefault();
        setDetailPedido(activos[selectedIdx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activos, selectedIdx, detailPedido]);

  return (
    <div className="flex-1 flex flex-col p-4 overflow-y-auto space-y-4 bg-zinc-100">
      <div className="flex items-center justify-between bg-white border border-zinc-200 rounded-xl px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-zinc-900">Pedidos CRM</h2>
            <p className="text-xs text-zinc-500">
              Pedidos programados desde CRM. Permanecen aquí hasta ser cobrados como un ticket normal en caja.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1.5 rounded-lg">
          <Bell className="w-4 h-4" />
          <span>{activos.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length} sin tomar en caja</span>
        </div>
      </div>

      {!isOnline && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950"
        >
          Modo sin internet: mostrando últimos pedidos CRM sincronizados. Para tomar un pedido nuevo en caja se requiere conexión al servidor.
        </div>
      )}

      {activos.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center text-sm text-zinc-400">
          No hay pedidos CRM pendientes por cobrar en este momento.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {activos.map((p, idx) => {
            const lockedByOther =
              Boolean(p.caja_asignada_nombre) &&
              p.caja_asignada_nombre?.toLowerCase() !== currentCajaNombre.toLowerCase();
            return (
              <div
                key={p.id}
                onClick={() => {
                  setSelectedIdx(idx);
                  setDetailPedido(p);
                }}
                className={`bg-white rounded-xl border-2 p-4 flex flex-col justify-between cursor-pointer transition shadow-xs ${
                  idx === selectedIdx ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-zinc-200 hover:border-zinc-400'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-zinc-900 text-white">
                      {p.codigo_pedido}
                    </span>
                    <span
                      className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded border ${
                        p.estado_operativo === 'PENDIENTE_CAJA'
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-sky-100 text-sky-900 border-sky-300'
                      }`}
                    >
                      {p.caja_asignada_nombre ? `${p.caja_asignada_nombre} · ${p.estado_operativo}` : 'NUEVO · SIN CAJA'}
                    </span>
                  </div>

                  {/* Fecha Entrega Grande */}
                  <div className="bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-indigo-950">
                      <Calendar className="w-5 h-5 text-indigo-600 shrink-0" />
                      <div>
                        <div className="text-[10px] font-bold uppercase text-indigo-700">Fecha de Entrega</div>
                        <div className="text-lg font-black font-mono leading-tight">{p.fecha_entrega}</div>
                      </div>
                    </div>
                    {p.hora_entrega_sugerida && (
                      <span className="text-xs font-extrabold text-indigo-800 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" /> {p.hora_entrega_sugerida}
                      </span>
                    )}
                  </div>

                  {/* Cliente Grande */}
                  <div>
                    <div className="text-lg font-black text-zinc-950 leading-snug">{p.cliente_nombre}</div>
                    {p.cliente_empresa && (
                      <div className="text-xs font-bold text-indigo-700">{p.cliente_empresa}</div>
                    )}
                    <div className="text-xs text-zinc-600 font-mono flex items-center gap-1.5 mt-0.5">
                      <Phone className="w-3.5 h-3.5 text-zinc-400" /> {p.cliente_telefono}
                    </div>
                    <div className="text-[11px] text-zinc-500 flex items-center gap-1 mt-1">
                      <User className="w-3 h-3" /> Gestor CRM: <b>{p.creado_por_nombre}</b>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-zinc-200 flex items-center justify-between gap-2">
                  <div className="text-lg font-mono font-black text-zinc-950">{formatMoney(p.gran_total)}</div>
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setDetailPedido(p)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold cursor-pointer"
                    >
                      Ver Detalle
                    </button>
                    <button
                      type="button"
                      disabled={busyAction || lockedByOther || !isOnline}
                      title={!isOnline ? 'Se requiere conexión al servidor para tomar pedidos CRM en caja.' : undefined}
                      onClick={() => void onTomarPedidoEnCaja(p)}
                      className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {p.caja_asignada_nombre === currentCajaNombre ? 'Abrir Ticket' : 'Generar Ticket'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Detalle del Pedido CRM */}
      {detailPedido && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-200 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-zinc-900 text-white">
                    {detailPedido.codigo_pedido}
                  </span>
                  <span className="text-sm font-bold text-indigo-700">Entrega: {detailPedido.fecha_entrega}</span>
                </div>
                <h3 className="text-xl font-black text-zinc-950 mt-1">{detailPedido.cliente_nombre}</h3>
                {detailPedido.anotaciones_pedido && (
                  <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 p-2 rounded mt-2">
                    <b>Nota:</b> {detailPedido.anotaciones_pedido}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailPedido(null)}
                className="px-2.5 py-1 text-xs font-bold border border-zinc-300 rounded cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 border border-zinc-200 rounded-lg">
              {(detailPedido.items || []).map((it) => (
                <div key={it.id} className="p-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-zinc-900">
                      {it.cantidad}x {it.nombre_producto}
                    </div>
                    {it.notas_item && <div className="text-[11px] text-zinc-500">{it.notas_item}</div>}
                  </div>
                  <div className="font-mono font-bold text-zinc-900">{formatMoney(it.subtotal)}</div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-zinc-200">
              <div>
                <div className="text-[11px] font-bold uppercase text-zinc-500">Total Pedido</div>
                <div className="text-xl font-mono font-black text-zinc-950">{formatMoney(detailPedido.gran_total)}</div>
              </div>
              <button
                type="button"
                disabled={busyAction || !isOnline}
                title={!isOnline ? 'Se requiere conexión al servidor para tomar pedidos CRM en caja.' : undefined}
                onClick={async () => {
                  const target = detailPedido;
                  setDetailPedido(null);
                  await onTomarPedidoEnCaja(target);
                }}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Generar Ticket y Abrir en Caja
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

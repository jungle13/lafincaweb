'use client';

import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ChefHat, Clock, Flame, RefreshCw, Utensils } from 'lucide-react';
import { formatDurationHMS } from '@/lib/empresaConfig';
import type { EstadoCocinaKds, PosOrden } from '@/components/pos/types';

interface KitchenKanbanBoardProps {
  ordenes: PosOrden[];
  nowMs?: number;
  themeMode?: 'LIGHT' | 'DARK';
  busy?: boolean;
  onMoveEstado: (ordenId: string, nextEstado: EstadoCocinaKds) => Promise<void> | void;
  onRefresh?: () => void;
  onBack?: () => void;
  backLabel?: string;
}

const COLUMNS: Array<{
  id: 'NUEVO' | 'PREPARANDO' | 'LISTO';
  title: string;
  accent: string;
  badgeBg: string;
  nextEstado: EstadoCocinaKds;
  nextLabel: string;
}> = [
  {
    id: 'NUEVO',
    title: '1. Pedido Nuevo',
    accent: 'border-t-4 border-t-blue-600',
    badgeBg: 'bg-blue-100 text-blue-900 border-blue-300',
    nextEstado: 'PREPARANDO',
    nextLabel: 'Empezar a Preparar',
  },
  {
    id: 'PREPARANDO',
    title: '2. En Preparación',
    accent: 'border-t-4 border-t-amber-500',
    badgeBg: 'bg-amber-100 text-amber-950 border-amber-300',
    nextEstado: 'LISTO',
    nextLabel: 'Marcar Listo',
  },
  {
    id: 'LISTO',
    title: '3. Listo para Entregar',
    accent: 'border-t-4 border-t-emerald-600',
    badgeBg: 'bg-emerald-100 text-emerald-950 border-emerald-300',
    nextEstado: 'ENTREGADO',
    nextLabel: 'Entregado (Ocultar)',
  },
];

function getOrdenLocationLabel(o: PosOrden): string {
  if (o.canal_venta === 'SALON_MESA') {
    if (Array.isArray(o.mesas_unidas) && o.mesas_unidas.length > 1) {
      return `Mesas ${o.mesas_unidas.join(' + ')}`;
    }
    return o.mesa_numero ? `Mesa ${o.mesa_numero}` : 'Salón';
  }
  if (o.canal_venta === 'DOMICILIO') return `Domicilio · ${o.cliente_nombre || ''}`;
  return `Mostrador · ${o.consecutivo}`;
}

export default function KitchenKanbanBoard({
  ordenes,
  nowMs = Date.now(),
  themeMode = 'LIGHT',
  busy = false,
  onMoveEstado,
  onRefresh,
  onBack,
  backLabel = 'Volver',
}: KitchenKanbanBoardProps) {
  const [movingId, setMovingId] = useState<string | null>(null);
  const isDark = themeMode === 'DARK';

  const kdsTicketsByCol = useMemo(() => {
    const map: Record<'NUEVO' | 'PREPARANDO' | 'LISTO', PosOrden[]> = {
      NUEVO: [],
      PREPARANDO: [],
      LISTO: [],
    };
    for (const o of ordenes) {
      if (o.estado === 'ANULADA') continue;
      const itemsKds = (o.items || []).filter(
        (it) =>
          it.estado_comanda === 'COMANDADO' ||
          it.estado_kds === 'CANCELADO' ||
          (it.estado_comanda === 'ANULADO' && Boolean(it.comandado_at))
      );
      if (itemsKds.length === 0) continue;
      const st = o.estado_cocina || 'NUEVO';
      if (st === 'NUEVO' || st === 'PENDIENTE') map.NUEVO.push({ ...o, items: itemsKds });
      else if (st === 'PREPARANDO') map.PREPARANDO.push({ ...o, items: itemsKds });
      else if (st === 'LISTO') map.LISTO.push({ ...o, items: itemsKds });
    }
    return map;
  }, [ordenes]);

  const handleAdvance = async (ordenId: string, nextEstado: EstadoCocinaKds) => {
    setMovingId(ordenId);
    try {
      await onMoveEstado(ordenId, nextEstado);
    } finally {
      setMovingId(null);
    }
  };

  return (
    <div
      data-pos-theme={themeMode}
      className={`h-full flex flex-col overflow-hidden select-none ${
        isDark ? 'bg-[#0D0D0F] text-[#F4F4F6]' : 'bg-white text-[#111111]'
      }`}
    >
      <div
        className={`px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
          isDark ? 'bg-[#141419] border-[#242429]' : 'bg-white border-zinc-200'
        }`}
      >
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`px-3 py-1.5 border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                isDark
                  ? 'bg-[#1B1B22] border-[#2E2E38] text-[#F4F4F6]'
                  : 'bg-white border-zinc-300 hover:bg-zinc-50 text-zinc-900'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {backLabel}
            </button>
          )}
          <div className="flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-blue-600" />
            <div>
              <h2 className="text-sm font-black tracking-tight">Pantalla de Cocina (Kanban)</h2>
              <p className="text-[11px] text-zinc-500">
                Sincronizado en vivo con Cajas y Comanderos
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 border border-blue-200 bg-blue-50 text-blue-900 font-mono text-[11px] font-bold">
            Nuevos: {kdsTicketsByCol.NUEVO.length}
          </span>
          <span className="px-2.5 py-1 border border-amber-200 bg-amber-50 text-amber-900 font-mono text-[11px] font-bold">
            Preparando: {kdsTicketsByCol.PREPARANDO.length}
          </span>
          <span className="px-2.5 py-1 border border-emerald-200 bg-emerald-50 text-emerald-900 font-mono text-[11px] font-bold">
            Listos: {kdsTicketsByCol.LISTO.length}
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className={`p-2 border cursor-pointer ${
                isDark
                  ? 'bg-[#1B1B22] border-[#2E2E38] text-[#F4F4F6]'
                  : 'bg-white border-zinc-300 hover:bg-zinc-50 text-zinc-700'
              }`}
              title="Actualizar tablero"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 grid grid-cols-1 md:grid-cols-3 gap-3">
        {COLUMNS.map((col) => {
          const cards = kdsTicketsByCol[col.id];
          return (
            <div
              key={col.id}
              className={`border flex flex-col min-h-[260px] overflow-hidden ${col.accent} ${
                isDark ? 'bg-[#121216] border-[#242429]' : 'bg-[#FAFAFA] border-zinc-200'
              }`}
            >
              <div
                className={`px-3.5 py-2.5 border-b flex items-center justify-between shrink-0 ${
                  isDark ? 'bg-[#16161B] border-[#242429]' : 'bg-white border-zinc-200'
                }`}
              >
                <span className="font-mono text-xs font-black uppercase tracking-wider">
                  {col.title}
                </span>
                <span className={`px-2 py-0.5 border font-mono text-xs font-bold ${col.badgeBg}`}>
                  {cards.length}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                {cards.length === 0 ? (
                  <div className="py-12 text-center text-xs text-zinc-400">
                    Sin pedidos en esta columna
                  </div>
                ) : (
                  cards.map((o) => {
                    const startIso =
                      o.cocina_updated_at || o.created_at || new Date(nowMs).toISOString();
                    const isMoving = movingId === o.id || busy;

                    return (
                      <div
                        key={o.id}
                        className={`border p-3 space-y-2.5 ${
                          isDark ? 'bg-[#18181E] border-[#2E2E38]' : 'bg-white border-zinc-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 pb-2">
                          <div>
                            <div className="font-black text-sm flex items-center gap-1.5">
                              <Utensils className="w-3.5 h-3.5 text-zinc-500" />
                              <span>{getOrdenLocationLabel(o)}</span>
                            </div>
                            <div className="text-[11px] text-zinc-500 font-medium">
                              {o.mesero_nombre || o.cajero_nombre || 'Mesero'} · {o.consecutivo}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 bg-zinc-100 border border-zinc-200 font-mono text-[11px] font-bold text-zinc-800 flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            {formatDurationHMS(startIso, nowMs)}
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          {o.items.map((it) => {
                            const isCanceled =
                              it.estado_kds === 'CANCELADO' || it.estado_comanda === 'ANULADO';
                            return (
                              <div
                                key={it.id}
                                className={`text-xs ${
                                  isCanceled ? 'line-through text-rose-600 bg-rose-50 px-1.5 py-0.5' : ''
                                }`}
                              >
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="font-bold">
                                    {it.cantidad}x {it.nombre_producto}
                                  </span>
                                  {isCanceled && (
                                    <span className="font-mono text-[10px] font-black text-rose-700">
                                      CANCELADO
                                    </span>
                                  )}
                                </div>
                                {it.notas_comanda && !isCanceled && (
                                  <div className="mt-0.5 px-2 py-0.5 bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-950">
                                    Nota: {it.notas_comanda}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="pt-1 flex items-center gap-1.5">
                          {col.id !== 'NUEVO' && (
                            <button
                              type="button"
                              disabled={isMoving}
                              onClick={() =>
                                void handleAdvance(
                                  o.id,
                                  col.id === 'PREPARANDO' ? 'NUEVO' : 'PREPARANDO'
                                )
                              }
                              className="px-2.5 py-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold cursor-pointer"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isMoving}
                            onClick={() => void handleAdvance(o.id, col.nextEstado)}
                            className={`flex-1 py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                              col.id === 'NUEVO'
                                ? 'bg-blue-600 hover:bg-blue-700 text-white'
                                : col.id === 'PREPARANDO'
                                  ? 'bg-amber-500 hover:bg-amber-600 text-zinc-950'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {col.id === 'NUEVO' ? (
                              <Flame className="w-3.5 h-3.5" />
                            ) : col.id === 'PREPARANDO' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowRight className="w-3.5 h-3.5" />
                            )}
                            <span>{col.nextLabel}</span>
                          </button>
                        </div>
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
  );
}

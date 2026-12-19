'use client';

import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ChefHat, Clock, Flame, GripVertical, RefreshCw, Utensils } from 'lucide-react';
import { formatDurationHMS } from '@/lib/empresaConfig';
import { sortAndGroupMenuDelDiaItems } from '@/lib/menuDelDiaClassifier';
import { extractManualNoteFromComanda } from '@/lib/posGroupComposerEngine';
import type { EstadoCocinaKds, PosOrden } from '@/components/pos/types';

export interface PendingKdsMove {
  estado: EstadoCocinaKds;
  expiresAt: number;
}

/**
 * Fusiona la lista de órdenes recibida del servidor respetando movimientos KDS
 * recién ejecutados por el usuario para eliminar el rebote visual durante el polling.
 */
export function mergeKdsOrdenesWithPendingLocks(
  incoming: PosOrden[],
  pendingMap: Record<string, PendingKdsMove>,
  nowMs = Date.now()
): PosOrden[] {
  return incoming.map((o) => {
    const lock = pendingMap[o.id];
    if (!lock) return o;
    if (o.estado_cocina === lock.estado || nowMs > lock.expiresAt) {
      delete pendingMap[o.id];
      return o;
    }
    return { ...o, estado_cocina: lock.estado };
  });
}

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
  const [draggedOrderId, setDraggedOrderId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<EstadoCocinaKds | null>(null);
  const [touchDrag, setTouchDrag] = useState<{
    orden: PosOrden;
    x: number;
    y: number;
    overCol: EstadoCocinaKds | null;
  } | null>(null);
  const touchStartRef = useRef<{
    orden: PosOrden;
    sourceCol: 'NUEVO' | 'PREPARANDO' | 'LISTO';
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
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

  const detectColAtPoint = (x: number, y: number): EstadoCocinaKds | null => {
    if (typeof document === 'undefined') return null;
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const colEl = el?.closest('[data-kds-col]') as HTMLElement | null;
    const val = colEl?.getAttribute('data-kds-col');
    if (val === 'NUEVO' || val === 'PREPARANDO' || val === 'LISTO' || val === 'ENTREGADO') {
      return val;
    }
    return null;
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

      <div className="flex-1 min-h-0 overflow-y-auto p-3 grid grid-cols-1 md:grid-cols-3 gap-3 relative">
        {COLUMNS.map((col) => {
          const cards = kdsTicketsByCol[col.id];
          const isDropTarget = dragOverCol === col.id || touchDrag?.overCol === col.id;
          return (
            <div
              key={col.id}
              data-kds-col={col.id}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverCol !== col.id) setDragOverCol(col.id);
              }}
              onDragLeave={() => {
                if (dragOverCol === col.id) setDragOverCol(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const droppedId = draggedOrderId || e.dataTransfer.getData('text/plain');
                setDragOverCol(null);
                setDraggedOrderId(null);
                if (droppedId) {
                  void handleAdvance(droppedId, col.id);
                }
              }}
              className={`border flex flex-col min-h-[260px] overflow-hidden transition-all ${col.accent} ${
                isDropTarget ? 'ring-2 ring-blue-500 border-blue-500' : ''
              } ${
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
                        draggable={!isMoving}
                        onDragStart={(e) => {
                          setDraggedOrderId(o.id);
                          e.dataTransfer.setData('text/plain', o.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggedOrderId(null);
                          setDragOverCol(null);
                        }}
                        onTouchStart={(e) => {
                          if (isMoving || e.touches.length !== 1) return;
                          const touch = e.touches[0];
                          touchStartRef.current = {
                            orden: o,
                            sourceCol: col.id,
                            x: touch.clientX,
                            y: touch.clientY,
                            active: false,
                          };
                        }}
                        onTouchMove={(e) => {
                          const st = touchStartRef.current;
                          if (!st || st.orden.id !== o.id || e.touches.length !== 1) return;
                          const touch = e.touches[0];
                          const dx = touch.clientX - st.x;
                          const dy = touch.clientY - st.y;
                          if (!st.active && Math.hypot(dx, dy) > 10) {
                            st.active = true;
                          }
                          if (st.active) {
                            e.preventDefault();
                            const over = detectColAtPoint(touch.clientX, touch.clientY);
                            setTouchDrag({
                              orden: o,
                              x: touch.clientX,
                              y: touch.clientY,
                              overCol: over,
                            });
                          }
                        }}
                        onTouchEnd={() => {
                          const st = touchStartRef.current;
                          touchStartRef.current = null;
                          if (st?.active && touchDrag?.overCol && touchDrag.overCol !== col.id) {
                            void handleAdvance(o.id, touchDrag.overCol);
                          }
                          setTouchDrag(null);
                        }}
                        onTouchCancel={() => {
                          touchStartRef.current = null;
                          setTouchDrag(null);
                        }}
                        className={`border p-3 space-y-2.5 cursor-grab active:cursor-grabbing ${
                          draggedOrderId === o.id || touchDrag?.orden.id === o.id ? 'opacity-45' : ''
                        } ${
                          isDark ? 'bg-[#18181E] border-[#2E2E38]' : 'bg-white border-zinc-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 pb-2">
                          <div>
                            <div className="font-semibold text-sm flex items-center gap-1.5">
                              <GripVertical className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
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

                        {o.observaciones?.trim() && (
                          <div className="px-2.5 py-1.5 bg-sky-100 border border-sky-300 text-sky-950 text-xs font-semibold leading-snug break-words">
                            <span className="font-mono text-[10px] font-black uppercase tracking-wide mr-1">
                              Nota Ticket:
                            </span>
                            {o.observaciones.trim()}
                          </div>
                        )}

                        <div className="space-y-1.5">
                          {(() => {
                            const groupedItems = sortAndGroupMenuDelDiaItems(o.items);
                            const menuSeqCount = new Set(
                              groupedItems
                                .map((g) => g.menuSequence)
                                .filter((s): s is number => s !== null)
                            ).size;

                            return groupedItems.map((g) => {
                              const it = g.item;
                              const isCanceled =
                                it.estado_kds === 'CANCELADO' || it.estado_comanda === 'ANULADO';
                              const structuredOptions = (
                                Array.isArray(it.componentes_compuesto)
                                  ? it.componentes_compuesto
                                  : []
                              )
                                .filter(
                                  (c) =>
                                    Boolean(c) &&
                                    c.grupo !== '__GROUP_META__' &&
                                    c.grupo !== 'ORIGEN' &&
                                    c.grupo !== 'MENU_GRUPO' &&
                                    c.grupo !== 'MENU_ROL'
                                )
                                .sort((a, b) => (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0));
                              const displayNote =
                                structuredOptions.length > 0
                                  ? extractManualNoteFromComanda(it.notas_comanda)
                                  : (it.notas_comanda ?? '').trim();

                              return (
                                <div
                                  key={it.id}
                                  className={`text-xs ${
                                    isCanceled ? 'line-through text-rose-600 bg-rose-50 px-1.5 py-0.5' : ''
                                  }`}
                                >
                                  {g.isMenuDia && g.isGroupHeader && (
                                    <div className="mb-0.5">
                                      <span className="inline-block px-1.5 py-0.5 bg-blue-100 border border-blue-300 text-blue-900 font-mono text-[10px] font-black">
                                        {g.menuSequence !== null && menuSeqCount > 1
                                          ? `[MENÚ #${g.menuSequence}]`
                                          : '[MENÚ]'}
                                      </span>
                                    </div>
                                  )}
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
                                  {structuredOptions.length > 0 && (
                                    <div
                                      className={`mt-0.5 pl-2.5 space-y-0.5 text-[11px] ${
                                        isDark ? 'text-zinc-300' : 'text-zinc-700'
                                      }`}
                                    >
                                      {structuredOptions.map((opt, idx) => (
                                        <div key={`${it.id}-opt-${idx}`}>
                                          + <span className="font-semibold">{opt.grupo}:</span>{' '}
                                          {opt.opcion}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {displayNote && !isCanceled && (
                                    <div className="mt-0.5 px-2 py-0.5 bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-950">
                                      Nota: {displayNote}
                                    </div>
                                  )}
                                </div>
                              );
                            });
                          })()}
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

      {/* Zona rápida de soltado "Entregado" al arrastrar con mouse o dedo */}
      {(draggedOrderId || touchDrag) && (
        <div
          data-kds-col="ENTREGADO"
          onDragOver={(e) => {
            e.preventDefault();
            if (dragOverCol !== 'ENTREGADO') setDragOverCol('ENTREGADO');
          }}
          onDragLeave={() => {
            if (dragOverCol === 'ENTREGADO') setDragOverCol(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            const droppedId = draggedOrderId || e.dataTransfer.getData('text/plain');
            setDragOverCol(null);
            setDraggedOrderId(null);
            if (droppedId) void handleAdvance(droppedId, 'ENTREGADO');
          }}
          className={`mx-3 mb-3 py-3 border-2 border-dashed text-center text-xs font-semibold transition-colors ${
            dragOverCol === 'ENTREGADO' || touchDrag?.overCol === 'ENTREGADO'
              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
              : 'border-zinc-300 bg-zinc-50 text-zinc-600'
          }`}
        >
          Soltar aquí para marcar como ENTREGADO (Ocultar del tablero)
        </div>
      )}

      {/* Tarjeta flotante siguiendo el dedo en móvil/tablet */}
      {touchDrag && (
        <div
          style={{
            position: 'fixed',
            left: Math.max(12, touchDrag.x - 110),
            top: Math.max(12, touchDrag.y - 36),
            width: 220,
            pointerEvents: 'none',
            zIndex: 9999,
          }}
          className="border-2 border-blue-600 bg-white text-zinc-900 p-2.5 shadow-lg"
        >
          <div className="text-xs font-semibold truncate">{getOrdenLocationLabel(touchDrag.orden)}</div>
          <div className="text-[11px] text-zinc-500">
            {touchDrag.orden.items.length} ítem(s) · {touchDrag.overCol ? `Soltar en ${touchDrag.overCol}` : 'Arrastra a una columna'}
          </div>
        </div>
      )}
    </div>
  );
}

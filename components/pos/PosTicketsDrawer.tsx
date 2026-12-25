'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { List, Plus, Search, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';
import type { PosOrden } from './types';

/**
 * Kill-switch centralizado de WP-UX-05 / WP-UX-06.
 * Si se cambia a `false`, el POS opera 100% con la barra horizontal original de pestañas (TABS),
 * oculta la opción en `⋮`, oculta el botón `Tickets (N)` y desactiva el atajo `Shift+↓`.
 */
export const ENABLE_TICKETS_DRAWER = true;

export const TICKETS_NAV_MODE_STORAGE_KEY = 'eliana_pos_ticket_nav_mode';
export const TICKETS_DRAWER_SHORTCUT_LABEL = 'SHIFT+↓';
export const TICKET_STALE_MINUTES = 45;

export type TicketNavMode = 'DRAWER' | 'TABS';
export type TicketDrawerChannelFilter = 'ALL' | 'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO';

export const DRAWER_CHANNEL_ORDER: ReadonlyArray<TicketDrawerChannelFilter> = [
  'ALL',
  'SALON_MESA',
  'MOSTRADOR_LLEVAR',
  'DOMICILIO',
];

export function readStoredTicketNavMode(): TicketNavMode {
  if (typeof window === 'undefined') return 'TABS';
  try {
    const raw = window.localStorage.getItem(TICKETS_NAV_MODE_STORAGE_KEY);
    return raw === 'DRAWER' ? 'DRAWER' : 'TABS';
  } catch {
    return 'TABS';
  }
}

export function persistTicketNavMode(mode: TicketNavMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TICKETS_NAV_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

/**
 * Formatea segundos transcurridos como reloj `HH:MM:SS` (ej. `00:28:14`, `01:05:32`).
 */
export function formatTicketElapsedHms(elapsedSeconds: number): string {
  const safe = Number.isFinite(elapsedSeconds) ? Math.max(0, Math.floor(elapsedSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Determina si un ticket sigue pendiente de cobro total (sin cobrar o con pago parcial > 0).
 * Excluye cualquier ticket facturado/pagado/cerrado/anulado o con saldo restante <= 0.
 */
export function isOrderPendingPayment(order: PosOrden): boolean {
  const status = String(order.estado || '').toUpperCase();
  if (
    status === 'FACTURADA' ||
    status === 'PAGADA' ||
    status === 'CERRADA' ||
    status === 'ANULADA' ||
    status === 'DEVUELTA'
  ) {
    return false;
  }

  const paidFromDetail = (order.pagos_detalle || []).reduce(
    (acc, pago) => acc + Math.max(0, Number(pago.monto_aplicado || 0)),
    0
  );
  const total = Math.max(0, Number(order.gran_total || 0));

  // Un ticket abierto aún vacío (total === 0) sigue pendiente de construcción/cobro.
  if (total <= 0) {
    return status === 'ABIERTA' || status === 'PRECUENTA';
  }

  const remaining = total - paidFromDetail;
  return remaining > 0;
}

export interface TicketStatusMeta {
  status: 'COMMANDED' | 'PENDING' | 'STALE';
  hasPending: boolean;
  isStale: boolean;
  elapsedSeconds: number;
  elapsedHms: string;
  minutesElapsed: number;
  itemCount: number;
}

export function getTicketStatusMeta(order: PosOrden, nowMs: number = Date.now()): TicketStatusMeta {
  const activeItems = (order.items || []).filter((item) => item.estado_comanda !== 'ANULADO');
  const hasPending = activeItems.some((item) => item.estado_comanda === 'PENDIENTE');
  const rawItemCount = activeItems.reduce((acc, item) => acc + Math.max(0, Number(item.cantidad || 0)), 0);
  const itemCount = Number.isInteger(rawItemCount) ? rawItemCount : Number(rawItemCount.toFixed(1));

  const createdRaw = order.created_at || order.updated_at || null;
  let elapsedSeconds = 0;
  if (createdRaw) {
    const parsed = Date.parse(createdRaw);
    if (Number.isFinite(parsed)) {
      elapsedSeconds = Math.max(0, Math.floor((nowMs - parsed) / 1000));
    }
  }
  const minutesElapsed = Math.floor(elapsedSeconds / 60);
  const elapsedHms = formatTicketElapsedHms(elapsedSeconds);
  const isStale = minutesElapsed >= TICKET_STALE_MINUTES;
  const status: TicketStatusMeta['status'] = isStale
    ? 'STALE'
    : hasPending
      ? 'PENDING'
      : 'COMMANDED';

  return { status, hasPending, isStale, elapsedSeconds, elapsedHms, minutesElapsed, itemCount };
}

export function summarizeTicketAlertState(orders: PosOrden[], nowMs: number = Date.now()): {
  hasStale: boolean;
  hasPending: boolean;
  pendingCount: number;
} {
  let hasStale = false;
  let hasPending = false;
  let pendingCount = 0;
  for (const order of orders) {
    if (!isOrderPendingPayment(order)) continue;
    const meta = getTicketStatusMeta(order, nowMs);
    if (meta.isStale) hasStale = true;
    if (meta.hasPending) {
      hasPending = true;
      pendingCount += 1;
    }
  }
  return { hasStale, hasPending, pendingCount };
}

export function cycleDrawerChannel(
  current: TicketDrawerChannelFilter,
  delta: 1 | -1
): TicketDrawerChannelFilter {
  const idx = DRAWER_CHANNEL_ORDER.indexOf(current);
  const safeIdx = idx >= 0 ? idx : 0;
  const nextIdx = (safeIdx + delta + DRAWER_CHANNEL_ORDER.length) % DRAWER_CHANNEL_ORDER.length;
  return DRAWER_CHANNEL_ORDER[nextIdx];
}

function defaultOrderLabel(order: PosOrden): string {
  if (order.canal_venta === 'SALON_MESA' && order.mesa_numero != null) {
    return `Mesa ${order.mesa_numero}`;
  }
  if (order.canal_venta === 'DOMICILIO') {
    return order.cliente_nombre?.trim() || order.consecutivo || 'Domicilio';
  }
  return order.cliente_nombre?.trim() || order.consecutivo || 'Mostrador';
}

export interface PosTicketsDrawerTriggerProps {
  count: number;
  hasPending: boolean;
  hasStale: boolean;
  isOpen: boolean;
  showButtonShortcuts: boolean;
  onClick: () => void;
}

export function PosTicketsDrawerTrigger({
  count,
  hasPending,
  hasStale,
  isOpen,
  showButtonShortcuts,
  onClick,
}: PosTicketsDrawerTriggerProps) {
  return (
    <button
      type="button"
      data-testid="open-tickets-drawer-btn"
      aria-expanded={isOpen}
      onClick={onClick}
      title={`Abrir listado de tickets (${TICKETS_DRAWER_SHORTCUT_LABEL})`}
      className={`px-2.5 py-1 border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
        isOpen
          ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:border-blue-500 dark:text-blue-100'
          : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-100 dark:hover:bg-slate-700'
      }`}
    >
      <span className="relative flex items-center">
        <List className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        {(hasStale || hasPending) && (
          <span
            data-testid="tickets-drawer-alert-dot"
            className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ${
              hasStale ? 'bg-red-500' : 'bg-amber-500'
            }`}
          />
        )}
      </span>
      <span className="tabular-nums">Tickets ({count})</span>
      {showButtonShortcuts && (
        <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 dark:bg-slate-700 border border-zinc-200 dark:border-slate-600 text-[10px] font-mono font-semibold text-zinc-600 dark:text-slate-200">
          {TICKETS_DRAWER_SHORTCUT_LABEL}
        </span>
      )}
    </button>
  );
}

export interface PosTicketsDrawerProps {
  isOpen: boolean;
  orders: PosOrden[];
  activeOrderId: string | null;
  showButtonShortcuts: boolean;
  onSelectOrder: (order: PosOrden) => void;
  onCreateNewTicket: () => void;
  onClose: () => void;
  getOrderLabel?: (order: PosOrden) => string;
}

export default function PosTicketsDrawer({
  isOpen,
  orders,
  activeOrderId,
  showButtonShortcuts,
  onSelectOrder,
  onCreateNewTicket,
  onClose,
  getOrderLabel = defaultOrderLabel,
}: PosTicketsDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState<TicketDrawerChannelFilter>('ALL');
  const [onlyPending, setOnlyPending] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Reloj en vivo HH:MM:SS activo únicamente mientras el drawer está abierto.
  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen]);

  // Solo tickets sin cobrar o cobrados parcialmente (saldo pendiente > 0).
  const unpaidOrders = useMemo(
    () => orders.filter(isOrderPendingPayment),
    [orders]
  );

  const channelCounts = useMemo(() => {
    let mesas = 0;
    let mostrador = 0;
    let domi = 0;
    let pending = 0;
    for (const order of unpaidOrders) {
      if (order.canal_venta === 'SALON_MESA') mesas += 1;
      else if (order.canal_venta === 'DOMICILIO') domi += 1;
      else mostrador += 1;

      if (getTicketStatusMeta(order, nowMs).hasPending) {
        pending += 1;
      }
    }
    return {
      all: unpaidOrders.length,
      mesas,
      mostrador,
      domi,
      pending,
    };
  }, [unpaidOrders, nowMs]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unpaidOrders.filter((order) => {
      if (channelFilter !== 'ALL' && order.canal_venta !== channelFilter) {
        return false;
      }
      if (onlyPending && !getTicketStatusMeta(order, nowMs).hasPending) {
        return false;
      }
      if (!q) return true;

      const label = getOrderLabel(order).toLowerCase();
      const mesero = (order.mesero_nombre || '').toLowerCase();
      const cliente = (order.cliente_nombre || '').toLowerCase();
      const consecutivo = (order.consecutivo || '').toLowerCase();
      const mesaStr = order.mesa_numero != null ? `mesa ${order.mesa_numero}` : '';

      return (
        label.includes(q) ||
        mesero.includes(q) ||
        cliente.includes(q) ||
        consecutivo.includes(q) ||
        mesaStr.includes(q)
      );
    });
  }, [unpaidOrders, channelFilter, onlyPending, searchQuery, getOrderLabel, nowMs]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    const activeIdx = activeOrderId
      ? unpaidOrders.findIndex((order) => order.id === activeOrderId)
      : 0;
    setFocusedIndex(activeIdx >= 0 ? activeIdx : 0);
    const rafId = typeof window !== 'undefined'
      ? window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        })
      : 0;
    return () => {
      if (rafId && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isOpen, activeOrderId, unpaidOrders]);

  useEffect(() => {
    setFocusedIndex((prev) => {
      if (filteredOrders.length === 0) return 0;
      return Math.min(prev, filteredOrders.length - 1);
    });
  }, [filteredOrders.length]);

  useEffect(() => {
    if (!isOpen) return;
    const el = itemRefs.current[focusedIndex];
    if (el) {
      ensureElementVisibleInScrollContainer(el, { behavior: 'auto', marginPx: 8 });
    }
  }, [isOpen, focusedIndex, filteredOrders.length]);

  if (!isOpen) return null;

  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const isSearchFocused = document.activeElement === searchInputRef.current;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      if (filteredOrders.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      setFocusedIndex((prev) => Math.min(filteredOrders.length - 1, prev + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      if (filteredOrders.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      setFocusedIndex((prev) => Math.max(0, prev - 1));
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const canSwitchTab = !isSearchFocused || searchQuery.length === 0;
      if (canSwitchTab) {
        e.preventDefault();
        e.stopPropagation();
        setChannelFilter((prev) =>
          cycleDrawerChannel(prev, e.key === 'ArrowRight' ? 1 : -1)
        );
        setFocusedIndex(0);
        return;
      }
    }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      onCreateNewTicket();
      onClose();
      return;
    }
    if (e.key === 'Enter') {
      const targetOrder = filteredOrders[focusedIndex];
      if (targetOrder) {
        e.preventDefault();
        e.stopPropagation();
        onSelectOrder(targetOrder);
        onClose();
      }
      return;
    }
    // Type-ahead: si el input no tiene foco, enfocar y capturar la tecla imprimible o Backspace.
    if (!isSearchFocused && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
        setSearchQuery((prev) => prev.slice(0, -1));
        setFocusedIndex(0);
        return;
      }
      if (e.key.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
        setSearchQuery((prev) => prev + e.key);
        setFocusedIndex(0);
      }
    }
  };

  const segmentItems: Array<{ id: TicketDrawerChannelFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'Todas', count: channelCounts.all },
    { id: 'SALON_MESA', label: 'Mesas', count: channelCounts.mesas },
    { id: 'MOSTRADOR_LLEVAR', label: 'Mostr.', count: channelCounts.mostrador },
    { id: 'DOMICILIO', label: 'Domi', count: channelCounts.domi },
  ];

  return (
    <div
      data-testid="pos-tickets-drawer-overlay"
      data-pos-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label="Listado de tickets"
      onKeyDown={handlePanelKeyDown}
      className="fixed inset-0 z-[70] flex"
    >
      {/* Backdrop con blur sin redimensionar ni mover el lienzo principal */}
      <div
        data-testid="pos-tickets-drawer-backdrop"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/20 dark:bg-black/40 backdrop-blur-[3px]"
      />

      {/* Panel izquierdo flotante */}
      <aside className="relative z-10 w-[320px] sm:w-[348px] max-w-[90vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col">
        {/* Cabecera + Acción principal */}
        <div className="p-3 border-b border-slate-200 dark:border-slate-700 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Tickets abiertos ({unpaidOrders.length})
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar listado de tickets"
              className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            data-testid="drawer-new-ticket-btn"
            onClick={() => {
              onCreateNewTicket();
              onClose();
            }}
            className="w-full py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Ticket</span>
            {showButtonShortcuts && (
              <span className="px-1.5 py-0.5 rounded bg-blue-700/80 border border-blue-400/50 text-[9.5px] font-mono text-blue-50">
                SHIFT+ENTER
              </span>
            )}
          </button>

          {/* Buscador instantáneo */}
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="drawer-search-input"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setFocusedIndex(0);
              }}
              placeholder="Buscar mesa, mesero o cliente"
              autoFocus
              className="w-full pl-8 pr-16 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            {showButtonShortcuts && (
              <span className="absolute right-2 px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 text-[9.5px] font-mono font-semibold text-slate-600 dark:text-slate-300 pointer-events-none">
                {TICKETS_DRAWER_SHORTCUT_LABEL}
              </span>
            )}
          </div>

          {/* Segmentador de canal */}
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            {segmentItems.map((seg) => {
              const active = channelFilter === seg.id;
              return (
                <button
                  key={seg.id}
                  type="button"
                  data-testid={`drawer-channel-${seg.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    setChannelFilter(seg.id);
                    setFocusedIndex(0);
                  }}
                  className={`py-1 px-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {seg.label} {seg.count}
                </button>
              );
            })}
          </div>

          {/* Chip Solo pendientes */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="drawer-only-pending-chip"
              aria-pressed={onlyPending}
              onClick={() => {
                setOnlyPending((prev) => !prev);
                setFocusedIndex(0);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums ${
                onlyPending
                  ? 'bg-amber-100 border-amber-500 text-amber-950 dark:bg-amber-950/60 dark:border-amber-500 dark:text-amber-100'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
              <span>Solo pendientes ({channelCounts.pending})</span>
            </button>

            <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium">
              ↑↓←→ · Enter · Esc
            </span>
          </div>
        </div>

        {/* Lista vertical con scroll controlado */}
        <div
          data-testid="drawer-tickets-list"
          className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
        >
          {filteredOrders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No hay tickets que coincidan con el filtro actual.
            </div>
          ) : (
            filteredOrders.map((order, idx) => {
              const meta = getTicketStatusMeta(order, nowMs);
              const isActive = order.id === activeOrderId;
              const isFocused = idx === focusedIndex;
              const label = getOrderLabel(order);
              const secondaryActor =
                order.mesero_nombre?.trim() ||
                order.cliente_nombre?.trim() ||
                order.creado_por_usuario?.trim() ||
                (order.canal_venta === 'SALON_MESA' ? 'Salón' : order.canal_venta === 'DOMICILIO' ? 'Domicilio' : 'Mostrador');

              const dotClass =
                meta.status === 'STALE'
                  ? 'bg-red-500'
                  : meta.status === 'PENDING'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';

              return (
                <button
                  key={order.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  data-testid={`drawer-ticket-row-${order.id}`}
                  aria-current={isActive ? 'true' : undefined}
                  onMouseEnter={() => setFocusedIndex(idx)}
                  onClick={() => {
                    onSelectOrder(order);
                    onClose();
                  }}
                  className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer border-l-4 ${
                    isActive
                      ? 'bg-blue-100/90 dark:bg-blue-900/60 border-l-blue-600 ring-1 ring-inset ring-blue-400/70 dark:ring-blue-500/60'
                      : isFocused
                        ? 'bg-blue-50/90 dark:bg-slate-800/90 border-l-blue-500 ring-1 ring-inset ring-blue-300/60 dark:ring-blue-700/60'
                        : 'bg-transparent hover:bg-blue-50/90 dark:hover:bg-slate-800/80 border-l-transparent hover:border-l-blue-500'
                  }`}
                >
                  {/* Línea 1: punto estado + nombre cuenta + total formateado */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        data-testid={`drawer-ticket-dot-${meta.status.toLowerCase()}`}
                        className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`}
                      />
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {label}
                      </span>
                    </span>
                    <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {formatMoney(order.gran_total)}
                    </span>
                  </div>

                  {/* Línea 2: mesero/cliente + reloj HH:MM:SS · N ítems */}
                  <div className="mt-1 pl-4 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400 truncate">
                      {secondaryActor}
                    </span>
                    <span className="shrink-0 tabular-nums font-mono text-slate-500 dark:text-slate-400">
                      <span className={meta.isStale ? 'text-red-600 dark:text-red-400 font-bold' : ''}>
                        {meta.elapsedHms}
                      </span>
                      <span> · {meta.itemCount} {meta.itemCount === 1 ? 'ítem' : 'ítems'}</span>
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}

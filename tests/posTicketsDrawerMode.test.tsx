import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PosTicketsDrawer, {
  ENABLE_TICKETS_DRAWER,
  TICKETS_DRAWER_SHORTCUT_LABEL,
  TICKETS_NAV_MODE_STORAGE_KEY,
  PosTicketsDrawerTrigger,
  cycleDrawerChannel,
  formatTicketElapsedHms,
  getTicketStatusMeta,
  isOrderPendingPayment,
  persistTicketNavMode,
  readStoredTicketNavMode,
  summarizeTicketAlertState,
} from '@/components/pos/PosTicketsDrawer';
import type { PosOrden, PosOrdenItem } from '@/components/pos/types';
import { filterOrdersForCashierDisplay } from '@/lib/posCashierTicketFilter';

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: overrides.id ?? 'item-1',
    orden_id: overrides.orden_id ?? 'ord-1',
    producto_id: overrides.producto_id ?? 'prod-1',
    codigo_producto: overrides.codigo_producto ?? 'P01',
    nombre_producto: overrides.nombre_producto ?? 'Churrasco',
    categoria: overrides.categoria ?? 'CARNES',
    estacion_comanda: overrides.estacion_comanda ?? 'COCINA_PARRILLA',
    cantidad: overrides.cantidad ?? 1,
    unidad: overrides.unidad ?? 'UND',
    precio_unitario: overrides.precio_unitario ?? 30000,
    subtotal: overrides.subtotal ?? 30000,
    notas_comanda: overrides.notas_comanda ?? null,
    estado_comanda: overrides.estado_comanda ?? 'COMANDADO',
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  const id = overrides.id ?? 'ord-1';
  return {
    id,
    consecutivo: overrides.consecutivo ?? `TK-${id}`,
    fecha: overrides.fecha ?? '2026-12-24',
    caja_id: overrides.caja_id ?? 'caja-1',
    caja_nombre: overrides.caja_nombre ?? 'CAJA PRINCIPAL',
    cajero_nombre: overrides.cajero_nombre ?? 'Eliana',
    mesero_nombre: overrides.mesero_nombre ?? 'Carlos',
    canal_venta: overrides.canal_venta ?? 'SALON_MESA',
    mesa_numero: overrides.mesa_numero ?? 4,
    cliente_nombre: overrides.cliente_nombre ?? null,
    cliente_telefono: overrides.cliente_telefono ?? null,
    cliente_direccion: overrides.cliente_direccion ?? null,
    domiciliario_nombre: overrides.domiciliario_nombre ?? null,
    costo_domicilio: overrides.costo_domicilio ?? 0,
    estado_domicilio: overrides.estado_domicilio ?? null,
    subtotal_bruto: overrides.subtotal_bruto ?? 30000,
    descuento: overrides.descuento ?? 0,
    propina: overrides.propina ?? 0,
    gran_total: overrides.gran_total ?? 30000,
    metodo_pago: overrides.metodo_pago ?? 'EFECTIVO',
    pago_efectivo: overrides.pago_efectivo ?? 0,
    pago_datafono: overrides.pago_datafono ?? 0,
    pago_transferencia: overrides.pago_transferencia ?? 0,
    estado: overrides.estado ?? 'ABIERTA',
    precuenta_impresa_veces: overrides.precuenta_impresa_veces ?? 0,
    created_at: overrides.created_at ?? new Date(Date.now() - 10 * 60_000).toISOString(),
    items: overrides.items ?? [makeItem({ orden_id: id })],
    pagos_detalle: overrides.pagos_detalle ?? [],
  };
}

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-UX-05 / WP-UX-06: PosTicketsDrawer y limpieza de Ventas', () => {
  it('mantiene kill-switch ENABLE_TICKETS_DRAWER, cero imports next/*, LF y shortcut SHIFT+↓', () => {
    expect(ENABLE_TICKETS_DRAWER).toBe(true);
    expect(TICKETS_NAV_MODE_STORAGE_KEY).toBe('eliana_pos_ticket_nav_mode');
    expect(TICKETS_DRAWER_SHORTCUT_LABEL).toBe('SHIFT+↓');

    const drawerSrc = readRepoFile('components/pos/PosTicketsDrawer.tsx');
    expect(drawerSrc).not.toMatch(/from\s+['"]next\//);
    expect(drawerSrc).not.toMatch(/\r\n/);
    expect(drawerSrc).toContain('ensureElementVisibleInScrollContainer');
    expect(drawerSrc).not.toMatch(/ALT\+B/i);
    // Sin doble "+" junto al ícono <Plus />
    expect(drawerSrc).not.toContain('+ Nuevo Ticket');
    expect(drawerSrc).toContain('<span>Nuevo Ticket</span>');
    // Reloj en vivo, navegación ←/→ y type-ahead automático
    expect(drawerSrc).toContain('setInterval');
    expect(drawerSrc).toContain("e.key === 'ArrowLeft' || e.key === 'ArrowRight'");
    expect(drawerSrc).toContain("e.key === 'Backspace'");
    expect(drawerSrc).toContain('e.key.length === 1');
  });

  it('envuelve intacto TABS, elimina Alt+B por Shift+↓ y limpia Nota Ticket / Exist. / +/- en CANT.', () => {
    const shellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    expect(shellSrc).toContain("(!ENABLE_TICKETS_DRAWER || ticketNavMode === 'TABS')");
    expect(shellSrc).toContain('toggle-ticket-nav-mode-btn');
    expect(shellSrc).toContain('Vista tickets');
    expect(shellSrc).toContain('<PosTicketsDrawerTrigger');
    expect(shellSrc).toContain('<PosTicketsDrawer');
    // Disponible en Principal, Auxiliar y Comandero PC (sin bloqueo isComanderoMode en el toggle)
    expect(shellSrc).toContain("ticketNavMode === 'DRAWER' && activeTab === 'VENTAS'");
    // Limpieza WP-UX-06
    expect(shellSrc).not.toContain('<span>Nota Ticket</span>');
    expect(shellSrc).not.toContain('>Exist.</th>');
    expect(shellSrc).not.toContain('min-w-[26px] text-center">{it.cantidad}');

    const kbSrc = readRepoFile('hooks/pos/usePosKeyboardNavigation.ts');
    expect(kbSrc).toContain('onToggleTicketsDrawer');
    expect(kbSrc).toContain("e.key === 'ArrowDown'");
    expect(kbSrc).toContain('e.shiftKey');
    expect(kbSrc).not.toMatch(/e\.altKey\s*&&(?:\s*!e\.\w+\s*&&)?\s*e\.key\.toLowerCase\(\)\s*===\s*'b'/);
    expect(kbSrc).not.toMatch(/\r\n/);
  });

  it('formatea reloj en vivo HH:MM:SS y cicla canales ←/→', () => {
    expect(formatTicketElapsedHms(0)).toBe('00:00:00');
    expect(formatTicketElapsedHms(28 * 60 + 14)).toBe('00:28:14');
    expect(formatTicketElapsedHms(3600 + 5 * 60 + 32)).toBe('01:05:32');
    expect(formatTicketElapsedHms(25 * 3600 + 41 * 60 + 9)).toBe('25:41:09');

    expect(cycleDrawerChannel('ALL', 1)).toBe('SALON_MESA');
    expect(cycleDrawerChannel('SALON_MESA', 1)).toBe('MOSTRADOR_LLEVAR');
    expect(cycleDrawerChannel('MOSTRADOR_LLEVAR', 1)).toBe('DOMICILIO');
    expect(cycleDrawerChannel('DOMICILIO', 1)).toBe('ALL');
    expect(cycleDrawerChannel('ALL', -1)).toBe('DOMICILIO');
  });

  it('filtra estrictamente solo tickets sin cobrar o con pago parcial', () => {
    const unpaid = makeOrder({ id: 'o-unpaid', estado: 'ABIERTA', gran_total: 50000, pagos_detalle: [] });
    const partial = makeOrder({
      id: 'o-partial',
      estado: 'ABIERTA',
      gran_total: 50000,
      pagos_detalle: [{ numero_pago: 1, metodo_pago: 'EFECTIVO', monto_aplicado: 20000, monto_recibido: 20000, cambio_devuelto: 0, items_pagados: [] }],
    });
    const paid100 = makeOrder({
      id: 'o-paid100',
      estado: 'ABIERTA',
      gran_total: 50000,
      pagos_detalle: [{ numero_pago: 1, metodo_pago: 'EFECTIVO', monto_aplicado: 50000, monto_recibido: 50000, cambio_devuelto: 0, items_pagados: [] }],
    });
    const billed = makeOrder({ id: 'o-billed', estado: 'FACTURADA', gran_total: 50000 });
    const voided = makeOrder({ id: 'o-void', estado: 'ANULADA', gran_total: 50000 });
    const legacyPagada = makeOrder({ id: 'o-pagada', estado: 'PAGADA' as PosOrden['estado'], gran_total: 50000 });
    const legacyCerrada = makeOrder({ id: 'o-cerrada', estado: 'CERRADA' as PosOrden['estado'], gran_total: 50000 });
    const emptyOpen = makeOrder({ id: 'o-empty', estado: 'ABIERTA', gran_total: 0, items: [] });

    expect(isOrderPendingPayment(unpaid)).toBe(true);
    expect(isOrderPendingPayment(partial)).toBe(true);
    expect(isOrderPendingPayment(emptyOpen)).toBe(true);
    expect(isOrderPendingPayment(paid100)).toBe(false);
    expect(isOrderPendingPayment(billed)).toBe(false);
    expect(isOrderPendingPayment(voided)).toBe(false);
    expect(isOrderPendingPayment(legacyPagada)).toBe(false);
    expect(isOrderPendingPayment(legacyCerrada)).toBe(false);

    const html = renderToStaticMarkup(
      <PosTicketsDrawer
        isOpen={true}
        orders={[unpaid, partial, paid100, billed, voided, legacyPagada, legacyCerrada]}
        activeOrderId={unpaid.id}
        showButtonShortcuts={true}
        onSelectOrder={vi.fn()}
        onCreateNewTicket={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(html).toContain('Todas 2');
    expect(html).toContain('drawer-ticket-row-o-unpaid');
    expect(html).toContain('drawer-ticket-row-o-partial');
    expect(html).not.toContain('drawer-ticket-row-o-paid100');
    expect(html).not.toContain('drawer-ticket-row-o-billed');
    expect(html).not.toContain('drawer-ticket-row-o-void');
  });

  it('usa default TABS y persiste Listado/Pestañas en localStorage', () => {
    const storage = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
      },
    };

    try {
      expect(readStoredTicketNavMode()).toBe('TABS');
      persistTicketNavMode('DRAWER');
      expect(storage.get('eliana_pos_ticket_nav_mode')).toBe('DRAWER');
      expect(readStoredTicketNavMode()).toBe('DRAWER');
      persistTicketNavMode('TABS');
      expect(readStoredTicketNavMode()).toBe('TABS');
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('renderiza overlay fixed con backdrop-blur, reloj HH:MM:SS, hover/selección vivos y puntos de estado', () => {
    const now = Date.now();
    const orders: PosOrden[] = [
      makeOrder({
        id: 'ord-cmd',
        canal_venta: 'SALON_MESA',
        mesa_numero: 2,
        mesero_nombre: 'Ana',
        created_at: new Date(now - 12 * 60_000).toISOString(),
        items: [makeItem({ id: 'i1', orden_id: 'ord-cmd', estado_comanda: 'COMANDADO', cantidad: 2 })],
      }),
      makeOrder({
        id: 'ord-pend',
        canal_venta: 'MOSTRADOR_LLEVAR',
        mesa_numero: null,
        cliente_nombre: 'Juan',
        mesero_nombre: null,
        created_at: new Date(now - 8 * 60_000).toISOString(),
        items: [makeItem({ id: 'i2', orden_id: 'ord-pend', estado_comanda: 'PENDIENTE', cantidad: 1 })],
      }),
      makeOrder({
        id: 'ord-stale',
        canal_venta: 'DOMICILIO',
        mesa_numero: null,
        cliente_nombre: 'Marta',
        mesero_nombre: null,
        created_at: new Date(now - (65 * 60 + 32) * 1000).toISOString(),
        items: [makeItem({ id: 'i3', orden_id: 'ord-stale', estado_comanda: 'COMANDADO', cantidad: 3 })],
      }),
    ];

    expect(getTicketStatusMeta(orders[0], now).status).toBe('COMMANDED');
    expect(getTicketStatusMeta(orders[1], now).status).toBe('PENDING');
    expect(getTicketStatusMeta(orders[2], now).status).toBe('STALE');
    expect(getTicketStatusMeta(orders[2], now).elapsedHms).toBe('01:05:32');

    const alerts = summarizeTicketAlertState(orders, now);
    expect(alerts).toEqual({ hasStale: true, hasPending: true, pendingCount: 1 });

    const htmlOpen = renderToStaticMarkup(
      <PosTicketsDrawer
        isOpen={true}
        orders={orders}
        activeOrderId="ord-cmd"
        showButtonShortcuts={true}
        onSelectOrder={vi.fn()}
        onCreateNewTicket={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(htmlOpen).toContain('fixed inset-0 z-[70]');
    expect(htmlOpen).toContain('backdrop-blur-[3px]');
    expect(htmlOpen).toContain('SHIFT+ENTER');
    expect(htmlOpen).toContain('SHIFT+↓');
    expect(htmlOpen).not.toContain('ALT+B');
    expect(htmlOpen).toContain('Todas 3');
    expect(htmlOpen).toContain('Mesas 1');
    expect(htmlOpen).toContain('Mostr. 1');
    expect(htmlOpen).toContain('Domi 1');
    expect(htmlOpen).toContain('Solo pendientes (1)');
    expect(htmlOpen).toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(htmlOpen).toContain('bg-blue-100/90');
    expect(htmlOpen).toContain('ring-1 ring-inset ring-blue-400/70');
    expect(htmlOpen).toContain('hover:bg-blue-50/90');
  });

  it('respeta showButtonShortcuts en PosTicketsDrawerTrigger con SHIFT+↓', () => {
    const withShortcuts = renderToStaticMarkup(
      <PosTicketsDrawerTrigger
        count={4}
        hasPending={true}
        hasStale={false}
        isOpen={false}
        showButtonShortcuts={true}
        onClick={vi.fn()}
      />
    );
    expect(withShortcuts).toContain('Tickets (4)');
    expect(withShortcuts).toContain('SHIFT+↓');
    expect(withShortcuts).toContain('bg-amber-500');

    const withoutShortcuts = renderToStaticMarkup(
      <PosTicketsDrawerTrigger
        count={4}
        hasPending={false}
        hasStale={true}
        isOpen={true}
        showButtonShortcuts={false}
        onClick={vi.fn()}
      />
    );
    expect(withoutShortcuts).toContain('Tickets (4)');
    expect(withoutShortcuts).not.toContain('eliana-kbd');
    expect(withoutShortcuts).toContain('bg-red-500');
  });

  it('es compatible con el filtro visual de WP-UX-03 (filterOrdersForCashierDisplay)', () => {
    const orders: PosOrden[] = [
      makeOrder({ id: 'o-mesa', canal_venta: 'SALON_MESA', mesa_numero: 1 }),
      makeOrder({ id: 'o-domi', canal_venta: 'DOMICILIO', mesa_numero: null, cliente_nombre: 'Luisa' }),
    ];

    const filtered = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: {
        terminalKeys: [],
        userKeys: [],
        channels: ['MESAS_SALON'],
        alwaysShowNewLocalTickets: true,
      },
      currentCajaId: 'caja-1',
      currentCajaNombre: 'CAJA PRINCIPAL',
      sessionCreatedOrderIds: new Set(),
      resolveCanonicalOrderId: (id) => id,
      cajasCatalogo: [],
      operarios: [],
    });

    const html = renderToStaticMarkup(
      <PosTicketsDrawer
        isOpen={true}
        orders={filtered.visibleOrders}
        activeOrderId={filtered.visibleOrders[0]?.id ?? null}
        showButtonShortcuts={false}
        onSelectOrder={vi.fn()}
        onCreateNewTicket={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(html).toContain('Todas 1');
    expect(html).toContain('Mesas 1');
    expect(html).toContain('Domi 0');
    expect(html).not.toContain('Luisa');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PosMesa, PosOrden, PosOrdenItem } from '@/components/pos/types';
import { createPendingOrderIntentStore } from '@/lib/posOptimisticReconciler';

function makeItem(overrides: Partial<PosOrdenItem> & { grupo_instancia_id?: string | null } = {}): PosOrdenItem {
  return {
    id: 'item-1',
    orden_id: 'ord-1',
    producto_id: 'prod-1',
    codigo_producto: 'P01',
    nombre_producto: 'Choclo Especial',
    categoria: 'ASADOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'UND',
    precio_unitario: 15000,
    subtotal: 15000,
    notas_comanda: null,
    estado_comanda: 'PENDIENTE',
    ...overrides,
  } as PosOrdenItem;
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'POS-001',
    fecha: '2026-12-22',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Cajero',
    mesero_nombre: null,
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: 15000,
    descuento: 0,
    propina: 0,
    gran_total: 15000,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    items: [makeItem()],
    ...overrides,
  };
}

function makeMesa(overrides: Partial<PosMesa> = {}): PosMesa {
  return {
    id: 'mesa-4',
    numero: 4,
    nombre: 'Mesa 4',
    zona: 'Salón',
    capacidad: 4,
    estado: 'OCUPADA',
    orden_activa_id: 'ord-1',
    mesero_actual: 'Ana',
    abierta_at: '2026-12-22T12:00:00Z',
    ...overrides,
  };
}

describe('lib/posOptimisticReconciler', () => {
  it('1. descarta snapshots con incomingLanVersion < highestLanVersion (REGRESSIVE_LAN_VERSION)', () => {
    const store = createPendingOrderIntentStore();
    expect(store.observeLanVersion(10, true)).toBe(true);
    expect(store.getHighestLanVersion()).toBe(10);

    const current = [makeOrder({ id: 'ord-10' })];
    const result = store.reconcileIncomingOrdersSnapshot({
      incomingOrders: [makeOrder({ id: 'ord-old' })],
      currentOrders: current,
      requestStartedAtMs: 1000,
      requestEpoch: store.getCurrentEpoch(),
      incomingLanVersion: 9,
      source: 'LAN_WAIT',
      nowMs: 1200,
    });

    expect(result.accepted).toBe(false);
    expect(result.skipReason).toBe('REGRESSIVE_LAN_VERSION');
    expect(result.orders).toEqual(current);
  });

  it('2. impide resurrección de órdenes e ítems con tombstone vigente (incluyendo grupo_instancia_id)', () => {
    const store = createPendingOrderIntentStore();
    const t0 = 10_000;

    store.markOrderDeleted('ord-anulada', 'CANCELLED', 25_000, t0);
    store.markItemDeleted({
      itemId: 'item-del',
      orderId: 'ord-1',
      groupInstanceId: 'grp-inst-99',
      ttlMs: 25_000,
      nowMs: t0,
    });

    const staleIncoming: PosOrden[] = [
      makeOrder({ id: 'ord-anulada', estado: 'ABIERTA' }),
      makeOrder({
        id: 'ord-1',
        items: [
          makeItem({ id: 'item-keep', orden_id: 'ord-1' }),
          makeItem({ id: 'item-del', orden_id: 'ord-1' }),
          makeItem({
            id: 'item-clone-by-gid',
            orden_id: 'ord-1',
            grupo_instancia_id: 'grp-inst-99',
          }),
        ],
      }),
    ];

    const res = store.reconcileIncomingOrdersSnapshot({
      incomingOrders: staleIncoming,
      currentOrders: [],
      requestStartedAtMs: 5_000,
      requestEpoch: store.getCurrentEpoch(),
      source: 'CLOUD_POLL',
      nowMs: t0 + 3_000,
    });

    expect(res.accepted).toBe(true);
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0].id).toBe('ord-1');
    expect(res.orders[0].items.map((i) => i.id)).toEqual(['item-keep']);
  });

  it('3. promoción transitiva temp-1 -> off-ord-2 -> uuid-3 sin duplicación y con remapeo atómico de foco', () => {
    const store = createPendingOrderIntentStore();
    const t0 = 20_000;

    const tempOrd = makeOrder({
      id: 'temp-1',
      items: [makeItem({ id: 'temp-item-1', orden_id: 'temp-1' })],
    });
    store.recordPendingCreatedOrder(tempOrd, 6_000, t0);

    // Promoción en dos saltos + prueba de ciclo seguro
    store.registerIdAlias('temp-1', 'off-ord-2', 'ORDER');
    store.registerIdAlias('off-ord-2', 'uuid-3', 'ORDER');
    store.registerIdAlias('uuid-3', 'temp-1', 'ORDER'); // ciclo deliberado
    store.registerIdAlias('temp-item-1', 'off-item-2', 'ITEM');
    store.registerIdAlias('off-item-2', 'uuid-item-3', 'ITEM');

    expect(store.resolveCanonicalOrderId('temp-1')).toBe('uuid-3');
    expect(store.resolveCanonicalItemId('temp-item-1')).toBe('uuid-item-3');
    expect(store.areEquivalentOrderIds('temp-1', 'uuid-3')).toBe(true);

    const res = store.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [
          makeOrder({
            id: 'uuid-3',
            items: [makeItem({ id: 'uuid-item-3', orden_id: 'uuid-3' })],
          }),
        ],
        currentOrders: [tempOrd],
        requestStartedAtMs: t0 - 100,
        requestEpoch: store.getCurrentEpoch(),
        source: 'OUTBOX_SYNC',
        nowMs: t0 + 500,
      },
      { activeOrderId: 'temp-1', selectedItemId: 'temp-item-1' }
    );

    expect(res.accepted).toBe(true);
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0].id).toBe('uuid-3');
    expect(res.orders[0].items).toHaveLength(1);
    expect(res.orders[0].items[0].id).toBe('uuid-item-3');
    expect(res.remappedActiveOrderId).toBe('uuid-3');
    expect(res.remappedSelectedItemId).toBe('uuid-item-3');
  });

  it('4. overlays granulares sobreviven a snapshots viejos, convergen al llegar del servidor y rollbackIntentOn4xx revierte limpio', () => {
    const store = createPendingOrderIntentStore();
    const t0 = 50_000;

    // Creación pendiente de orden + ítem
    const pendingOrd = makeOrder({
      id: 'ord-new',
      items: [makeItem({ id: 'it-new', orden_id: 'ord-new', cantidad: 1 })],
    });
    const mut = store.beginOrderMutation('ord-new', t0);
    store.recordPendingCreatedOrder(pendingOrd, 6_000, t0);
    store.recordOrderPatch('ord-new', { mesero_nombre: 'Carlos', canal_venta: 'MOSTRADOR_LLEVAR', mesa_numero: null }, 6_000, t0);
    store.recordItemPatch('ord-new', 'it-new', { cantidad: 3, notas_comanda: 'Sin sal' }, 6_000, t0);
    store.recordMesaPatch(4, { estado: 'LIBRE', orden_activa_id: null }, 6_000, t0);
    store.endOrderMutation('ord-new', mut.token, { settleMs: 6_000, nowMs: t0 + 100 });

    // Snapshot viejo (iniciado antes del commit) no trae ord-new y trae mesa 4 ocupada
    const rStale = store.reconcileIncomingOrdersSnapshot({
      incomingOrders: [],
      incomingMesas: [makeMesa({ numero: 4, estado: 'OCUPADA', orden_activa_id: 'ord-old' })],
      currentOrders: [pendingOrd],
      requestStartedAtMs: t0 - 200,
      requestEpoch: mut.epoch,
      source: 'CLOUD_POLL',
      nowMs: t0 + 500,
    });

    expect(rStale.accepted).toBe(true);
    expect(rStale.orders).toHaveLength(1);
    expect(rStale.orders[0].mesero_nombre).toBe('Carlos');
    expect(rStale.orders[0].canal_venta).toBe('MOSTRADOR_LLEVAR');
    expect(rStale.orders[0].items[0].cantidad).toBe(3);
    expect(rStale.orders[0].items[0].notas_comanda).toBe('Sin sal');
    expect(rStale.mesas[0].estado).toBe('LIBRE');

    // Rollback explícito ante 4xx limpia overlays y creación pendiente
    store.rollbackIntentOn4xx({ orderId: 'ord-new', mesaNumero: 4 });
    const rAfterRollback = store.reconcileIncomingOrdersSnapshot({
      incomingOrders: [],
      incomingMesas: [makeMesa({ numero: 4, estado: 'OCUPADA', orden_activa_id: 'ord-old' })],
      currentOrders: [pendingOrd],
      requestStartedAtMs: t0 + 600,
      requestEpoch: store.getCurrentEpoch(),
      source: 'CLOUD_POLL',
      nowMs: t0 + 700,
    });
    expect(rAfterRollback.orders).toHaveLength(0);
    expect(rAfterRollback.mesas[0].estado).toBe('OCUPADA');
  });

  it('5. tiene 0 imports next/* y 0 imports react en lib/posOptimisticReconciler.ts', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'lib/posOptimisticReconciler.ts'),
      'utf8'
    );
    expect(src).not.toMatch(/from\s+['"]next(\/|['"])/);
    expect(src).not.toMatch(/from\s+['"]react(\/|['"])/);
  });
});

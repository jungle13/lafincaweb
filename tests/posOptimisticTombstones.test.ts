import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DELETED_ITEM_TOMBSTONE_TTL_MS,
  reconcileServerOrdersWithTombstonesAndInFlight,
  registerDeletedItemTombstone,
  rollbackDeletedItemTombstone,
  type DeletedItemTombstone,
} from '@/lib/posOptimisticEngine';
import type { PosOrden, PosOrdenItem } from '@/components/pos/types';

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: 'item-1',
    orden_id: 'ord-1',
    producto_id: 'prod-1',
    codigo_producto: 'P001',
    nombre_producto: 'Churrasco',
    categoria: 'CARNES',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'UND',
    precio_unitario: 32000,
    subtotal: 32000,
    tarifa_impuesto: 8,
    impuesto_valor: 2370,
    estado_comanda: 'PENDIENTE',
    notas_comanda: null,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'MESA 4',
    fecha: '2026-12-18',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Eliana',
    mesero_nombre: 'Ana',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    mesas_unidas: [4],
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: 32000,
    descuento: 0,
    propina: 0,
    gran_total: 32000,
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

describe('WP-02 posOptimisticTombstones', () => {
  it('impide resurrección en carrera GET(T0) -> DELETE(T1) -> ACK(T2) -> llegada GET viejo(T3) y recalcula totales', () => {
    const t0 = 1_000_000;
    const t1 = 1_000_200;
    const t3 = 1_000_400;
    const t4 = 1_000_600;

    const itemKeep = makeItem({
      id: 'item-keep',
      nombre_producto: 'Bandeja',
      precio_unitario: 20000,
      subtotal: 20000,
      tarifa_impuesto: 8,
    });
    const itemDelete = makeItem({
      id: 'item-del',
      nombre_producto: 'Agua sin gas',
      precio_unitario: 5000,
      subtotal: 5000,
      tarifa_impuesto: 0,
    });

    const staleServerOrder = makeOrder({
      costo_domicilio: 4000,
      descuento: 2000,
      propina: 1000,
      subtotal_bruto: 25000,
      gran_total: 28000,
      items: [itemKeep, itemDelete],
    });

    const tombstones = new Map<string, DeletedItemTombstone>();
    registerDeletedItemTombstone(tombstones, {
      ordenId: 'ord-1',
      itemId: 'item-del',
      nowMs: t1,
    });

    // Simula que en T2 el ACK ya limpió inFlightOrderIds, pero en T3 aterriza el GET de T0
    const afterStale = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: [],
      serverOrders: [staleServerOrder],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: t0,
      lastLocalMutationAtMs: t1,
      nowMs: t3,
    }) as Array<PosOrden & { impoconsumo?: number }>;

    expect(afterStale).toHaveLength(1);
    expect(afterStale[0].items.map((i) => i.id)).toEqual(['item-keep']);
    expect(afterStale[0].subtotal_bruto).toBe(20000);
    // gran_total = 20000 - 2000 + 1000 + 4000 = 23000
    expect(afterStale[0].gran_total).toBe(23000);
    // base gravada 8% = 20000 + 4000 (domicilio) - 2000 (descuento) = 22000 => impo = 22000 - round(22000/1.08) = 1630
    expect(afterStale[0].impoconsumo).toBe(1630);
    expect(tombstones.has('item-del')).toBe(true);

    // En T4 llega un GET fresco iniciado después de T1 donde el ítem ya no viene: limpia el tombstone
    const freshServerOrder = makeOrder({
      costo_domicilio: 4000,
      descuento: 2000,
      propina: 1000,
      subtotal_bruto: 20000,
      gran_total: 23000,
      items: [itemKeep],
    });
    const afterFresh = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: afterStale,
      serverOrders: [freshServerOrder],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: t4,
      lastLocalMutationAtMs: t1,
      nowMs: t4 + 50,
    });
    expect(afterFresh[0].items.map((i) => i.id)).toEqual(['item-keep']);
    expect(tombstones.size).toBe(0);
  });

  it('filtra ítems por mappedServerItemId y por groupInstanceId (__GROUP_META__)', () => {
    const t0 = 2_000_000;
    const t1 = 2_000_100;

    const tombstones = new Map<string, DeletedItemTombstone>();
    registerDeletedItemTombstone(tombstones, {
      ordenId: 'ord-1',
      itemId: 'opt-item-temp-1',
      mappedServerItemId: 'srv-uuid-1',
      nowMs: t1,
    });
    registerDeletedItemTombstone(tombstones, {
      ordenId: 'ord-1',
      itemId: 'opt-group-local',
      groupInstanceId: 'grp-inst-abc',
      nowMs: t1,
    });

    const serverOrder = makeOrder({
      items: [
        makeItem({ id: 'srv-uuid-1', nombre_producto: 'Temporal mapeado', subtotal: 8000 }),
        makeItem({
          id: 'srv-group-other-uuid',
          nombre_producto: 'Menú compuesto',
          subtotal: 18000,
          componentes_compuesto: [
            {
              grupo: '__GROUP_META__',
              opcion: 'COMPLETO',
              group_instance_id: 'grp-inst-abc',
              status: 'COMPLETO',
            },
          ],
        }),
        makeItem({ id: 'srv-keep', nombre_producto: 'Limonada', subtotal: 6000 }),
      ],
    });

    const result = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: [],
      serverOrders: [serverOrder],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: t0,
      lastLocalMutationAtMs: t1,
      nowMs: t1 + 200,
    });

    expect(result[0].items.map((i) => i.id)).toEqual(['srv-keep']);
    expect(result[0].subtotal_bruto).toBe(6000);
    expect(result[0].gran_total).toBe(6000);
  });

  it('hace rollback inmediato ante error 403/500 para no ocultar el ítem durante 15s', () => {
    const t0 = 3_000_000;
    const t1 = 3_000_100;

    const tombstones = new Map<string, DeletedItemTombstone>();
    registerDeletedItemTombstone(tombstones, {
      ordenId: 'ord-1',
      itemId: 'item-local-err',
      mappedServerItemId: 'srv-item-err',
      nowMs: t1,
    });
    expect(tombstones.size).toBe(1);

    // Simula rechazo 403 (PIN inválido) o 500: rollback por ID local o mapeado
    const removed = rollbackDeletedItemTombstone(tombstones, 'srv-item-err');
    expect(removed).toBe(true);
    expect(tombstones.size).toBe(0);

    const serverOrder = makeOrder({
      items: [makeItem({ id: 'srv-item-err', nombre_producto: 'No borrable', subtotal: 12000 })],
    });
    const refreshed = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: [],
      serverOrders: [serverOrder],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: t0,
      lastLocalMutationAtMs: t1,
      nowMs: t1 + 100,
    });
    expect(refreshed[0].items.map((i) => i.id)).toEqual(['srv-item-err']);
  });

  it('expira tombstones automáticamente después de 15s (TTL)', () => {
    const t1 = 4_000_000;
    const tombstones = new Map<string, DeletedItemTombstone>();
    registerDeletedItemTombstone(tombstones, {
      ordenId: 'ord-1',
      itemId: 'item-ttl',
      nowMs: t1,
    });
    expect(DEFAULT_DELETED_ITEM_TOMBSTONE_TTL_MS).toBe(15_000);

    const serverOrder = makeOrder({
      items: [makeItem({ id: 'item-ttl', subtotal: 9000 })],
    });
    const afterExpiry = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: [],
      serverOrders: [serverOrder],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: t1 - 50,
      lastLocalMutationAtMs: t1,
      nowMs: t1 + DEFAULT_DELETED_ITEM_TOMBSTONE_TTL_MS + 1,
    });
    expect(tombstones.size).toBe(0);
    expect(afterExpiry[0].items.map((i) => i.id)).toEqual(['item-ttl']);
  });
});

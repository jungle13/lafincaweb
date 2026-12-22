import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PosMesa, PosOrden, PosOrdenItem } from '@/components/pos/types';
import {
  createPendingOrderIntentStore,
  type ReconcileSnapshotInput,
} from '@/lib/posOptimisticReconciler';
import { createPosOrderMutationQueue } from '@/lib/posOrderMutationQueue';
import {
  removeOptimisticPendingItem,
  updateOptimisticItemQtyOrPrice,
} from '@/lib/posOptimisticEngine';

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: overrides.id ?? 'temp-item-1',
    orden_id: overrides.orden_id ?? 'temp-ord-1',
    producto_id: overrides.producto_id ?? 'prod-churrasco',
    codigo_producto: overrides.codigo_producto ?? 'CHU-01',
    nombre_producto: overrides.nombre_producto ?? 'Churrasco',
    categoria: overrides.categoria ?? 'ASADOS',
    estacion_comanda: overrides.estacion_comanda ?? 'COCINA_PARRILLA',
    cantidad: overrides.cantidad ?? 1,
    unidad: overrides.unidad ?? 'Und',
    precio_unitario: overrides.precio_unitario ?? 35000,
    subtotal: overrides.subtotal ?? 35000,
    tarifa_impuesto: overrides.tarifa_impuesto ?? 8,
    estado_comanda: overrides.estado_comanda ?? 'PENDIENTE',
    notas_comanda: overrides.notas_comanda ?? null,
    componentes_compuesto: overrides.componentes_compuesto ?? null,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  const items = overrides.items ?? [makeItem({ orden_id: overrides.id ?? 'temp-ord-1' })];
  const sub = items
    .filter((i) => i.estado_comanda !== 'ANULADO')
    .reduce((acc, it) => acc + Number(it.subtotal || 0), 0);
  return {
    id: overrides.id ?? 'temp-ord-1',
    consecutivo: overrides.consecutivo ?? 'ORD-001',
    fecha: overrides.fecha ?? '2026-12-22',
    canal_venta: overrides.canal_venta ?? 'SALON_MESA',
    mesa_numero: overrides.mesa_numero ?? 4,
    estado: overrides.estado ?? 'ABIERTA',
    mesero_nombre: overrides.mesero_nombre ?? 'CARLOS',
    caja_nombre: overrides.caja_nombre ?? 'COMANDERO-1',
    cajero_nombre: overrides.cajero_nombre ?? 'CARLOS',
    cliente_nombre: overrides.cliente_nombre ?? null,
    items,
    subtotal_bruto: overrides.subtotal_bruto ?? sub,
    descuento: overrides.descuento ?? 0,
    propina: overrides.propina ?? 0,
    costo_domicilio: overrides.costo_domicilio ?? 0,
    gran_total: overrides.gran_total ?? sub,
    ...overrides,
  } as PosOrden;
}

function makeMesa(numero: number, overrides: Partial<PosMesa> = {}): PosMesa {
  return {
    id: overrides.id ?? `mesa-${numero}`,
    numero,
    nombre: overrides.nombre ?? `Mesa ${numero}`,
    zona: overrides.zona ?? 'Salón',
    capacidad: overrides.capacidad ?? 4,
    estado: overrides.estado ?? 'LIBRE',
    orden_activa_id: overrides.orden_activa_id ?? null,
    mesero_actual: overrides.mesero_actual ?? null,
    abierta_at: overrides.abierta_at ?? null,
    ...overrides,
  } as PosMesa;
}

describe('WP-REB-03 — Comandero Android Cero Rebote (Estrés + Regresión)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('1. Ráfaga de 20 clics rápidos +/- con coalescencia y GET desordenados (100ms..3000ms): 0 rebotes y convergencia exacta', async () => {
    vi.useFakeTimers();

    const intentStore = createPendingOrderIntentStore();
    const queue = createPosOrderMutationQueue();
    queue.registerAliasResolver((k) => intentStore.resolveCanonicalOrderId(k) ?? k);

    const orderId = 'uuid-ord-100';
    const itemId = 'uuid-item-100';
    let currentOrders: PosOrden[] = [
      makeOrder({
        id: orderId,
        items: [makeItem({ id: itemId, orden_id: orderId, cantidad: 1, precio_unitario: 10000, subtotal: 10000 })],
      }),
    ];
    let currentMesas: PosMesa[] = [makeMesa(4, { estado: 'OCUPADA', orden_activa_id: orderId })];

    const sentQuantities: number[] = [];
    const observedVisibleQuantities: number[] = [];

    const clickQty = (delta: number) => {
      const ord = currentOrders.find((o) => o.id === orderId)!;
      const latestItem = ord.items!.find((it) => it.id === itemId)!;
      const nextQty = Number(latestItem.cantidad) + delta;
      const { token } = intentStore.beginOrderMutation(orderId);
      intentStore.recordItemPatch(orderId, itemId, {
        cantidad: nextQty,
        subtotal: nextQty * 10000,
      });
      currentOrders = updateOptimisticItemQtyOrPrice(currentOrders, orderId, itemId, nextQty);
      observedVisibleQuantities.push(
        Number(currentOrders[0].items!.find((it) => it.id === itemId)!.cantidad)
      );

      void queue
        .enqueue({
          orderKey: orderId,
          coalesceKey: `QTY:${itemId}`,
          actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
          execute: async () => {
            sentQuantities.push(nextQty);
            await new Promise((r) => setTimeout(r, 120));
            return { success: true };
          },
        })
        .finally(() => {
          intentStore.endOrderMutation(orderId, token, { settleMs: 6000 });
        });
    };

    // Secuencia de 20 clics rápidos: 15 veces +1, 5 veces -1 => delta neto +10 => final 11
    const deltas = [
      1, 1, 1, 1, 1, // -> 6
      -1, 1, 1, 1, -1, // -> 7
      1, 1, 1, -1, 1, // -> 9
      1, -1, 1, -1, 1, // -> 11
    ];
    expect(deltas).toHaveLength(20);

    // Disparar los 20 clics en intervalos de 10ms mientras GETs atrasados llegan a 100ms..3000ms
    const staleSnapshots: Array<{ delayMs: number; staleQty: number; startedAt: number; epoch: number; source: ReconcileSnapshotInput['source'] }> = [
      { delayMs: 100, staleQty: 1, startedAt: Date.now() - 50, epoch: 0, source: 'CLOUD_POLL' },
      { delayMs: 450, staleQty: 2, startedAt: Date.now(), epoch: 1, source: 'LAN_GET' },
      { delayMs: 1200, staleQty: 5, startedAt: Date.now() + 20, epoch: 2, source: 'CLOUD_POLL' },
      { delayMs: 3000, staleQty: 3, startedAt: Date.now() + 40, epoch: 3, source: 'LAN_GET' },
    ];

    for (let i = 0; i < deltas.length; i++) {
      clickQty(deltas[i]);
      await vi.advanceTimersByTimeAsync(10);
    }

    // Cantidad visible inmediatamente tras los 20 clics debe ser exactamente 11
    expect(observedVisibleQuantities[observedVisibleQuantities.length - 1]).toBe(11);

    // Programar bombardeo de respuestas GET desordenadas (100ms..3000ms)
    for (const snap of staleSnapshots) {
      setTimeout(() => {
        const res = intentStore.reconcileIncomingOrdersSnapshot({
          incomingOrders: [
            makeOrder({
              id: orderId,
              items: [
                makeItem({
                  id: itemId,
                  orden_id: orderId,
                  cantidad: snap.staleQty,
                  precio_unitario: 10000,
                  subtotal: snap.staleQty * 10000,
                }),
              ],
            }),
          ],
          incomingMesas: currentMesas,
          currentOrders,
          currentMesas,
          requestStartedAtMs: snap.startedAt,
          requestEpoch: snap.epoch,
          source: snap.source,
        });
        if (res.accepted) {
          currentOrders = res.orders;
          currentMesas = res.mesas;
        }
        const visibleAfterGet = Number(
          currentOrders[0].items!.find((it) => it.id === itemId)!.cantidad
        );
        // JAMÁS debe rebotar hacia atrás al valor viejo del GET atrasado
        expect(visibleAfterGet).toBe(11);
      }, snap.delayMs);
    }

    await vi.advanceTimersByTimeAsync(3500);

    // Coalescencia: de 20 clics, solo se enviaron muy pocas mutaciones (primera en vuelo + coalescidas)
    // y la última enviada fue exactamente 11
    expect(sentQuantities.length).toBeLessThan(10);
    expect(sentQuantities[sentQuantities.length - 1]).toBe(11);
    expect(Number(currentOrders[0].items!.find((it) => it.id === itemId)!.cantidad)).toBe(11);
  });

  it('2. Ciclo completo Online y Offline (temp-* -> off-ord-* -> uuid -> anular) bajo bombardeo LAN_WAIT/CLOUD_POLL: 0 reversiones y 0 expulsiones de activeOrdenId', async () => {
    const intentStore = createPendingOrderIntentStore();
    const queue = createPosOrderMutationQueue();
    queue.registerAliasResolver((k) => intentStore.resolveCanonicalOrderId(k) ?? k);

    let activeOrdenId: string | null = 'temp-ord-1';
    const tempItemId = 'temp-item-1';
    const tempItem2Id = 'temp-item-2';

    const initialOrder = makeOrder({
      id: 'temp-ord-1',
      mesa_numero: 7,
      mesero_nombre: 'CARLOS',
      items: [],
    });

    let currentOrders: PosOrden[] = [initialOrder];
    let currentMesas: PosMesa[] = [
      makeMesa(7, { estado: 'OCUPADA', orden_activa_id: 'temp-ord-1', mesero_actual: 'CARLOS' }),
    ];

    // Paso 1: Crear ticket (temp-ord-1)
    const { token: tOpen } = intentStore.beginOrderMutation('temp-ord-1');
    intentStore.recordPendingCreatedOrder(initialOrder);
    intentStore.recordMesaPatch(7, { estado: 'OCUPADA', orden_activa_id: 'temp-ord-1', mesero_actual: 'CARLOS' });

    // Bombardeo CLOUD_POLL mientras la mutación está en vuelo: debe rechazarse por época obsoleta
    const pollDuringFlight = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [],
        incomingMesas: [makeMesa(7, { estado: 'LIBRE', orden_activa_id: null })],
        currentOrders,
        currentMesas,
        requestStartedAtMs: Date.now() - 200,
        requestEpoch: 0,
        incomingLanVersion: 10,
        source: 'CLOUD_POLL',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(pollDuringFlight.accepted).toBe(false);
    expect(pollDuringFlight.skipReason).toBe('STALE_EPOCH_DURING_MUTATION');

    // Promoción Offline: temp-ord-1 -> off-ord-77 (simula fallo de red/offline que NO hace rollback)
    await expect(
      queue.enqueue({
        orderKey: 'temp-ord-1',
        tableLocks: [7],
        actionName: 'ABRIR_O_AGREGAR_ORDEN',
        execute: async () => {
          const netErr = new Error('Sin conexión') as Error & { isOffline?: boolean };
          netErr.isOffline = true;
          throw netErr;
        },
        onDefinitive4xxRollback: () => {
          throw new Error('NO debe hacer rollback ante error offline/red');
        },
      })
    ).rejects.toThrow('Sin conexión');
    intentStore.endOrderMutation('temp-ord-1', tOpen, { settleMs: 6000 });

    // Bombardeo CLOUD_POLL durante ventana de asentamiento post-ACK: preserva temp-ord-1 y mesa OCUPADA
    const pollDuringSettle = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [],
        incomingMesas: [makeMesa(7, { estado: 'LIBRE', orden_activa_id: null })],
        currentOrders,
        currentMesas,
        requestStartedAtMs: Date.now() - 200,
        requestEpoch: intentStore.getCurrentEpoch(),
        incomingLanVersion: 10,
        source: 'CLOUD_POLL',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(pollDuringSettle.accepted).toBe(true);
    expect(pollDuringSettle.orders.some((o) => o.id === 'temp-ord-1')).toBe(true);
    expect(pollDuringSettle.mesas.find((m) => m.numero === 7)?.estado).toBe('OCUPADA');
    expect(pollDuringSettle.remappedActiveOrderId).toBe('temp-ord-1');
    currentOrders = pollDuringSettle.orders;
    currentMesas = pollDuringSettle.mesas;

    // LanStore promueve temp-ord-1 -> off-ord-77
    intentStore.registerIdAlias('temp-ord-1', 'off-ord-77', 'ORDER');
    intentStore.observeLanVersion(12, true);
    const recAfterOff = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [makeOrder({ id: 'off-ord-77', mesa_numero: 7, items: [] })],
        incomingMesas: [makeMesa(7, { estado: 'OCUPADA', orden_activa_id: 'off-ord-77' })],
        currentOrders,
        currentMesas,
        requestStartedAtMs: Date.now(),
        requestEpoch: intentStore.getCurrentEpoch(),
        incomingLanVersion: 12,
        source: 'LAN_WAIT',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(recAfterOff.remappedActiveOrderId).toBe('off-ord-77');
    activeOrdenId = recAfterOff.remappedActiveOrderId;
    currentOrders = recAfterOff.orders;
    currentMesas = recAfterOff.mesas;

    // Paso 2: Agregar 2 ítems y eliminar 1
    const item1 = makeItem({ id: tempItemId, orden_id: 'off-ord-77', nombre_producto: 'Churrasco' });
    const item2 = makeItem({ id: tempItem2Id, orden_id: 'off-ord-77', nombre_producto: 'Limonada', precio_unitario: 6000, subtotal: 6000 });
    intentStore.recordPendingCreatedItem('off-ord-77', item1);
    intentStore.recordPendingCreatedItem('off-ord-77', item2);
    currentOrders = currentOrders.map((o) =>
      o.id === 'off-ord-77' ? { ...o, items: [item1, item2] } : o
    );

    intentStore.markItemDeleted({ itemId: tempItem2Id, orderId: 'off-ord-77' });
    currentOrders = removeOptimisticPendingItem(currentOrders, 'off-ord-77', tempItem2Id);

    // Cambiar mesero
    intentStore.recordOrderPatch('off-ord-77', { mesero_nombre: 'LAURA' });
    currentOrders = currentOrders.map((o) =>
      o.id === 'off-ord-77' ? { ...o, mesero_nombre: 'LAURA' } : o
    );

    // Bombardeo con LAN_WAIT regresivo (lanVersion: 11 < 12) -> DEBE ser descartado
    const regressiveWait = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [],
        incomingMesas: currentMesas,
        currentOrders,
        currentMesas,
        requestStartedAtMs: Date.now() - 100,
        requestEpoch: 0,
        incomingLanVersion: 11,
        source: 'LAN_WAIT',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(regressiveWait.accepted).toBe(false);
    expect(regressiveWait.skipReason).toBe('REGRESSIVE_LAN_VERSION');

    // Paso 3: Promoción final a Supabase UUID (off-ord-77 -> uuid-supabase-999)
    const uuidOrder = 'uuid-supabase-999';
    const uuidItem1 = 'uuid-item-999';
    intentStore.registerIdAlias('off-ord-77', uuidOrder, 'ORDER');
    intentStore.registerIdAlias(tempItemId, uuidItem1, 'ITEM');

    // Snapshot trae aún item2 borrado y mesero viejo, pero con requestStartedAtMs anterior al patch
    const recAfterUuid = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [
          makeOrder({
            id: uuidOrder,
            mesa_numero: 7,
            mesero_nombre: 'CARLOS',
            items: [
              makeItem({ id: uuidItem1, orden_id: uuidOrder, nombre_producto: 'Churrasco' }),
              makeItem({ id: tempItem2Id, orden_id: uuidOrder, nombre_producto: 'Limonada' }),
            ],
          }),
        ],
        incomingMesas: [makeMesa(7, { estado: 'OCUPADA', orden_activa_id: uuidOrder })],
        currentOrders,
        currentMesas,
        requestStartedAtMs: Date.now() - 500,
        requestEpoch: 0,
        incomingLanVersion: 13,
        source: 'CLOUD_POLL',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(recAfterUuid.accepted).toBe(true);
    expect(recAfterUuid.remappedActiveOrderId).toBe(uuidOrder);
    activeOrdenId = recAfterUuid.remappedActiveOrderId;
    const finalOrder = recAfterUuid.orders.find((o) => o.id === uuidOrder)!;
    expect(finalOrder).toBeDefined();
    expect(finalOrder.mesero_nombre).toBe('LAURA');
    expect(finalOrder.items!.map((i) => i.id)).toEqual([uuidItem1]);

    // Paso 4: Anular ticket -> tombstone impide resurrección ante snapshot atrasado
    intentStore.markOrderDeleted(uuidOrder, 'CANCELLED');
    intentStore.recordMesaPatch(7, { estado: 'LIBRE', orden_activa_id: null, mesero_actual: null });

    const recAfterCancel = intentStore.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [finalOrder],
        incomingMesas: [makeMesa(7, { estado: 'OCUPADA', orden_activa_id: uuidOrder })],
        currentOrders: [],
        currentMesas: [makeMesa(7, { estado: 'LIBRE', orden_activa_id: null })],
        requestStartedAtMs: Date.now() - 100,
        requestEpoch: 0,
        incomingLanVersion: 14,
        source: 'CLOUD_POLL',
      },
      { activeOrderId: activeOrdenId }
    );
    expect(recAfterCancel.orders.some((o) => o.id === uuidOrder)).toBe(false);
    expect(recAfterCancel.mesas.find((m) => m.numero === 7)?.estado).toBe('LIBRE');
  });

  it('3. Aserciones estáticas en ComanderoMobileApp.tsx y ComanderoOrderScreen.tsx (9 flujos, activeOrdenId, coalescencia y 0 imports next/*)', () => {
    const mobileAppPath = resolve(process.cwd(), 'components/comandero/ComanderoMobileApp.tsx');
    const orderScreenPath = resolve(process.cwd(), 'components/comandero/ComanderoOrderScreen.tsx');
    const mobileSrc = readFileSync(mobileAppPath, 'utf8');
    const orderSrc = readFileSync(orderScreenPath, 'utf8');

    // 0 imports next/*
    expect(mobileSrc).not.toMatch(/from\s+['"]next\//);
    expect(orderSrc).not.toMatch(/from\s+['"]next\//);

    // Núcleo único anti-rebote
    expect(mobileSrc).toContain('createPendingOrderIntentStore');
    expect(mobileSrc).toContain('createPosOrderMutationQueue');
    expect(mobileSrc).toContain('reconcileIncomingOrdersSnapshot');
    expect(mobileSrc).toContain('registerAliasResolver');
    expect(mobileSrc).toContain('observeLanVersion');

    // Embudo único (sin reconciliador parcial viejo)
    expect(mobileSrc).not.toContain('reconcileServerOrdersWithTombstonesAndInFlight');
    expect(mobileSrc).not.toContain('inFlightOrderIdsRef');

    // Protección de activeOrdenId con resolveCanonicalOrderId
    expect(mobileSrc).toContain('resolveCanonicalOrderId(activeOrdenId)');
    expect(mobileSrc).toContain('isOrderProtected(activeOrdenId)');

    // Cobertura de los 9 flujos antes descubiertos + ráfagas +/-
    expect(mobileSrc).toContain('recordPendingCreatedOrder');
    expect(mobileSrc).toContain('recordPendingCreatedItem');
    expect(mobileSrc).toContain('recordItemPatch');
    expect(mobileSrc).toContain('recordOrderPatch');
    expect(mobileSrc).toContain('recordMesaPatch');
    expect(mobileSrc).toContain('markOrderDeleted');
    expect(mobileSrc).toContain('markItemDeleted');
    expect(mobileSrc).toContain('tableLocks');
    expect(mobileSrc).toContain('rollbackIntentOn4xx');
    expect(mobileSrc).toContain("actionName: 'APLICAR_RECARGO_MENU_DIA'");
    expect(mobileSrc).toContain("actionName: 'ENVIAR_COMANDA'");
    expect(mobileSrc).toContain("actionName: 'IMPRIMIR_PRECUENTA'");
    expect(mobileSrc).toContain("actionName: 'CAMBIAR_ESTADO_MANUAL_MESA'");
    expect(mobileSrc).toContain("estado_comanda: 'COMANDADO'");

    // Ráfagas rápidas +/- con latestOrdenesRef y coalesceKey
    expect(mobileSrc).toContain('latestOrdenesRef.current');
    expect(mobileSrc).toContain('coalesceKey: `QTY:${canonicalItemId}`');

    // ComanderoOrderScreen.tsx no bloquea +/- con busy y usa onChangeQtyRef
    expect(orderSrc).toContain('onChangeQtyRef');
    expect(orderSrc).toContain('Disminuir cantidad');
    expect(orderSrc).toContain('Aumentar cantidad');
  });
});

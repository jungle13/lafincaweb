import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PosMesa, PosOrden, PosOrdenItem } from '@/components/pos/types';
import { createOptimisticOrderBase } from '@/lib/posOptimisticEngine';
import { createPendingOrderIntentStore } from '@/lib/posOptimisticReconciler';
import { createPosOrderMutationQueue } from '@/lib/posOrderMutationQueue';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeMesa(numero: number, ordenActivaId: string | null = null): PosMesa {
  return {
    id: `mesa-${numero}`,
    numero,
    nombre: `Mesa ${numero}`,
    zona: 'SALÓN',
    capacidad: 4,
    estado: ordenActivaId ? 'OCUPADA' : 'LIBRE',
    orden_activa_id: ordenActivaId,
    mesero_actual: null,
    abierta_at: null,
    orden_activa: null,
  };
}

function makeItem(
  id: string,
  ordenId: string,
  nombre = 'Churrasco',
  cantidad = 1,
  precio = 32000
): PosOrdenItem {
  return {
    id,
    orden_id: ordenId,
    producto_id: 'prod-1',
    codigo_producto: 'P-01',
    nombre_producto: nombre,
    categoria: 'ASADOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad,
    unidad: 'Und',
    precio_unitario: precio,
    subtotal: cantidad * precio,
    tarifa_impuesto: 8,
    estado_comanda: 'PENDIENTE',
    notas_comanda: null,
  };
}

describe('WP-REB-02 — Integración Cero Rebote Desktop (7 categorías + ID promotion + contratos)', () => {
  it('simula las 7 categorías operativas frente a CLOUD_POLL atrasado y self-echo LAN_WAIT con 0 reversiones', async () => {
    const store = createPendingOrderIntentStore();
    const queue = createPosOrderMutationQueue();
    queue.registerAliasResolver((k) => store.resolveCanonicalOrderId(k) ?? k);

    let currentMesas: PosMesa[] = [makeMesa(1), makeMesa(2), makeMesa(3)];
    let currentOrders: PosOrden[] = [];
    let activeOrderId: string | null = null;
    let selectedItemId: string | null = null;

    const applySnapshot = (
      incomingOrders: PosOrden[],
      incomingMesas: PosMesa[],
      opts: {
        startedAtMs: number;
        requestEpoch: number;
        source: 'CLOUD_POLL' | 'LAN_WAIT' | 'LAN_GET' | 'MUTATION_RESPONSE';
        incomingLanVersion?: number | null;
      }
    ) => {
      const res = store.reconcileIncomingOrdersSnapshot(
        {
          incomingOrders,
          incomingMesas,
          currentOrders,
          currentMesas,
          requestStartedAtMs: opts.startedAtMs,
          requestEpoch: opts.requestEpoch,
          incomingLanVersion: opts.incomingLanVersion ?? null,
          source: opts.source,
        },
        { activeOrderId, selectedItemId }
      );
      if (res.accepted) {
        currentOrders = res.orders;
        currentMesas = res.mesas;
        activeOrderId = res.remappedActiveOrderId;
        selectedItemId = res.remappedSelectedItemId;
      }
      return res;
    };

    // 1. CREACIÓN DE TICKET (Mesa 1)
    const stalePollStartMs = Date.now() - 50;
    const stalePollEpoch = store.getCurrentEpoch();
    const tempOrdId = 'temp-ord-100';
    const createdOrd = createOptimisticOrderBase({
      id: tempOrdId,
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Eliana',
      meseroNombre: 'Eliana',
      canalVenta: 'SALON_MESA',
      mesaNumero: 1,
    });
    store.recordPendingCreatedOrder(createdOrd);
    store.recordMesaPatch(1, { estado: 'OCUPADA', orden_activa_id: tempOrdId, mesero_actual: 'Eliana' });
    currentOrders = [createdOrd];
    currentMesas = currentMesas.map((m) =>
      m.numero === 1 ? { ...m, estado: 'OCUPADA', orden_activa_id: tempOrdId } : m
    );
    activeOrderId = tempOrdId;

    const mut1 = store.beginOrderMutation(tempOrdId);
    await queue.enqueue({
      orderKey: tempOrdId,
      tableLocks: [1],
      actionName: 'ABRIR_O_AGREGAR_ORDEN',
      execute: async () => {
        store.observeLanVersion(10, true);
      },
    });
    store.endOrderMutation(tempOrdId, mut1.token, { settleMs: 6000 });

    // Snapshot atrasado de CLOUD_POLL sin la orden nueva + self-echo LAN_WAIT regresivo (ver=9 < 10)
    applySnapshot([], [makeMesa(1), makeMesa(2), makeMesa(3)], {
      startedAtMs: stalePollStartMs,
      requestEpoch: stalePollEpoch,
      source: 'CLOUD_POLL',
    });
    expect(currentOrders.some((o) => o.id === tempOrdId)).toBe(true);
    expect(currentMesas.find((m) => m.numero === 1)?.orden_activa_id).toBe(tempOrdId);

    const echoRes = applySnapshot([], [makeMesa(1), makeMesa(2), makeMesa(3)], {
      startedAtMs: Date.now(),
      requestEpoch: store.getCurrentEpoch(),
      source: 'LAN_WAIT',
      incomingLanVersion: 9,
    });
    expect(echoRes.accepted).toBe(false);
    expect(echoRes.skipReason).toBe('REGRESSIVE_LAN_VERSION');

    // 3. AGREGAR ÍTEM + 5. RÁFAGA +/+/- CON COALESCENCIA
    const tempItemId = 'temp-item-1';
    const item1 = makeItem(tempItemId, tempOrdId, 'Punta de Anca', 1, 45000);
    store.recordPendingCreatedItem(tempOrdId, item1);
    currentOrders = currentOrders.map((o) =>
      o.id === tempOrdId ? { ...o, items: [item1] } : o
    );
    selectedItemId = tempItemId;

    const qtyCalls: number[] = [];
    let releaseFirstQty!: () => void;
    const firstQtyGate = new Promise<void>((r) => {
      releaseFirstQty = r;
    });

    const p1 = queue.enqueue({
      orderKey: tempOrdId,
      actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      execute: async () => {
        qtyCalls.push(2);
        await firstQtyGate;
      },
    });
    // Ráfaga +, +, - mientras el primer POST está en vuelo -> coalescencia a qty=3
    store.recordItemPatch(tempOrdId, tempItemId, { cantidad: 3, subtotal: 135000 });
    const p2 = queue.enqueue({
      orderKey: tempOrdId,
      coalesceKey: `QTY:${tempItemId}`,
      actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      execute: async () => {
        qtyCalls.push(3);
      },
    });
    const p3 = queue.enqueue({
      orderKey: tempOrdId,
      coalesceKey: `QTY:${tempItemId}`,
      actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      execute: async () => {
        qtyCalls.push(4);
      },
    });
    const p4 = queue.enqueue({
      orderKey: tempOrdId,
      coalesceKey: `QTY:${tempItemId}`,
      actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      execute: async () => {
        qtyCalls.push(3);
      },
    });
    releaseFirstQty();
    await Promise.all([p1, p2, p3, p4]);
    expect(qtyCalls).toEqual([2, 3]); // p2 y p3 coalescidos en p4 (neto 3)

    // Snapshot atrasado con cantidad=1 no revierte cantidad=3
    applySnapshot(
      [{ ...createdOrd, items: [makeItem(tempItemId, tempOrdId, 'Punta de Anca', 1, 45000)] }],
      currentMesas,
      {
        startedAtMs: stalePollStartMs,
        requestEpoch: stalePollEpoch,
        source: 'CLOUD_POLL',
      }
    );
    expect(currentOrders[0].items?.[0].cantidad).toBe(3);

    // 6. CAMBIAR MESERO / MESA / UNIR MESA
    const absorbedOrdId = 'ord-absorbed-2';
    const absorbedOrd = createOptimisticOrderBase({
      id: absorbedOrdId,
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Carlos',
      canalVenta: 'SALON_MESA',
      mesaNumero: 2,
    });
    store.recordOrderPatch(tempOrdId, {
      mesero_nombre: 'Maria',
      mesas_unidas: [1, 2],
      mesa_numero: 1,
    });
    store.markOrderDeleted(absorbedOrdId, 'MERGED');
    applySnapshot(
      [
        { ...createdOrd, mesero_nombre: 'Eliana', items: [makeItem(tempItemId, tempOrdId, 'Punta de Anca', 3, 45000)] },
        absorbedOrd,
      ],
      currentMesas,
      {
        startedAtMs: stalePollStartMs,
        requestEpoch: stalePollEpoch,
        source: 'CLOUD_POLL',
      }
    );
    expect(currentOrders.some((o) => o.id === absorbedOrdId)).toBe(false);
    expect(currentOrders.find((o) => o.id === tempOrdId)?.mesero_nombre).toBe('Maria');

    // 7. COMANDAR COCINA Y SOLICITAR PRECUENTA
    store.recordOrderPatch(tempOrdId, { estado: 'PRECUENTA', estado_cocina: 'NUEVO' });
    store.recordItemPatch(tempOrdId, tempItemId, { estado_comanda: 'COMANDADO', estado_kds: 'NUEVO' });
    applySnapshot(
      [{ ...createdOrd, estado: 'ABIERTA', items: [makeItem(tempItemId, tempOrdId, 'Punta de Anca', 3, 45000)] }],
      currentMesas,
      {
        startedAtMs: stalePollStartMs,
        requestEpoch: stalePollEpoch,
        source: 'CLOUD_POLL',
      }
    );
    expect(currentOrders[0].estado).toBe('PRECUENTA');
    expect(currentOrders[0].items?.[0].estado_comanda).toBe('COMANDADO');

    // 4. QUITAR ÍTEM (tombstone impermeable)
    store.markItemDeleted({ itemId: tempItemId, orderId: tempOrdId });
    applySnapshot(
      [{ ...createdOrd, items: [makeItem(tempItemId, tempOrdId, 'Punta de Anca', 3, 45000)] }],
      currentMesas,
      {
        startedAtMs: stalePollStartMs,
        requestEpoch: stalePollEpoch,
        source: 'CLOUD_POLL',
      }
    );
    expect(currentOrders[0].items?.length ?? 0).toBe(0);

    // 2. ELIMINAR / ANULAR TICKET (tombstone de orden completa + liberación de mesa)
    store.markOrderDeleted(tempOrdId, 'CANCELLED');
    store.recordMesaPatch(1, { estado: 'LIBRE', orden_activa_id: null, mesero_actual: null });
    applySnapshot([createdOrd], [makeMesa(1, tempOrdId), makeMesa(2), makeMesa(3)], {
      startedAtMs: stalePollStartMs,
      requestEpoch: stalePollEpoch,
      source: 'CLOUD_POLL',
    });
    expect(currentOrders.some((o) => o.id === tempOrdId)).toBe(false);
    expect(currentMesas.find((m) => m.numero === 1)?.estado).toBe('LIBRE');
  });

  it('promueve IDs temp-* -> off-ord-* -> uuid preservando remappedActiveOrderId y remappedSelectedItemId', () => {
    const store = createPendingOrderIntentStore();
    const tempOrdId = 'temp-ord-1';
    const lanOrdId = 'off-ord-101';
    const realOrdUuid = '11111111-1111-4111-8111-111111111111';

    const tempItemId = 'temp-item-1';
    const lanItemId = 'off-item-202';
    const realItemUuid = '22222222-2222-4222-8222-222222222222';

    const ord = createOptimisticOrderBase({
      id: tempOrdId,
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Eliana',
      canalVenta: 'MOSTRADOR_LLEVAR',
      items: [makeItem(tempItemId, tempOrdId)],
    });
    store.recordPendingCreatedOrder(ord);
    store.registerIdAlias(tempOrdId, lanOrdId, 'ORDER');
    store.registerIdAlias(tempItemId, lanItemId, 'ITEM');

    // Paso 1: LAN promueve temp -> off-ord
    const r1 = store.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [{ ...ord, id: lanOrdId, items: [makeItem(lanItemId, lanOrdId)] }],
        incomingMesas: [],
        currentOrders: [ord],
        currentMesas: [],
        requestStartedAtMs: Date.now(),
        requestEpoch: store.getCurrentEpoch(),
        source: 'LAN_GET',
      },
      { activeOrderId: tempOrdId, selectedItemId: tempItemId }
    );
    expect(r1.accepted).toBe(true);
    expect(r1.orders).toHaveLength(1);
    expect(r1.orders[0].id).toBe(lanOrdId);
    expect(r1.remappedActiveOrderId).toBe(lanOrdId);
    expect(r1.remappedSelectedItemId).toBe(lanItemId);

    // Paso 2: Cloud Outbox promueve off-ord -> uuid
    store.registerIdAlias(lanOrdId, realOrdUuid, 'ORDER');
    store.registerIdAlias(lanItemId, realItemUuid, 'ITEM');
    const r2 = store.reconcileIncomingOrdersSnapshot(
      {
        incomingOrders: [{ ...ord, id: realOrdUuid, items: [makeItem(realItemUuid, realOrdUuid)] }],
        incomingMesas: [],
        currentOrders: r1.orders,
        currentMesas: [],
        requestStartedAtMs: Date.now(),
        requestEpoch: store.getCurrentEpoch(),
        source: 'OUTBOX_SYNC',
      },
      { activeOrderId: r1.remappedActiveOrderId, selectedItemId: r1.remappedSelectedItemId }
    );
    expect(r2.accepted).toBe(true);
    expect(r2.orders).toHaveLength(1);
    expect(r2.orders[0].id).toBe(realOrdUuid);
    expect(r2.remappedActiveOrderId).toBe(realOrdUuid);
    expect(r2.remappedSelectedItemId).toBe(realItemUuid);
  });

  it('cumple los contratos estáticos de WP-REB-02 (núcleo único, anti-ping-pong, 7 categorías y cero next/*)', () => {
    const shell = readRepoFile('components/pos/PosAppShell.tsx');
    const muts = readRepoFile('hooks/pos/usePosOrderMutations.ts');
    const menu = readRepoFile('hooks/pos/useMenuDelDiaFlow.ts');
    const desktopMain = readRepoFile('pos-desktop/main.tsx');

    // Núcleo único en PosAppShell
    expect(shell).toContain('createPendingOrderIntentStore');
    expect(shell).toContain('createPosOrderMutationQueue');
    expect(shell).toContain('reconcileIncomingOrdersSnapshot');
    expect(shell).toContain('registerAliasResolver');
    expect(shell).toContain('remappedActiveOrderId');
    expect(shell).toContain('remappedSelectedItemId');
    expect(shell).toContain('snapshot_fetched_at_ms');

    // Anti-ping-pong en PosAppShell y pos-desktop/main.tsx
    expect(shell).toContain('epochChangedDuringFetch');
    expect(shell).toContain('lanVersionChangedDuringFetch');
    expect(shell).toContain('queueHasPendingOrInFlight');
    expect(desktopMain).toContain('lanChangedDuringFetch');
    expect(desktopMain).toContain('snapshot_fetched_at_ms');

    // Ausencia de enqueueOrderMutation(null, ...) en handleAppendMenuDiaNote
    expect(muts).not.toContain('enqueueOrderMutation(null,');
    expect(muts).toContain('coalesceKey: `QTY:${canonicalItemId}`');

    // Mutaciones directas en PosAppShell pasan por runQueuedOrderMutation + overlay
    for (const action of [
      'ASIGNAR_MESERO_ORDEN',
      'ACTUALIZAR_NOTA_ITEM',
      'ACTUALIZAR_NOTA_ORDEN',
      'CAMBIAR_ESTADO_MANUAL_MESA',
      'TOMAR_PEDIDO_CRM_EN_CAJA',
    ]) {
      expect(shell).toContain(`actionName: '${action}'`);
    }

    // Cero imports next/* en los módulos compartidos
    for (const src of [shell, muts, menu, desktopMain]) {
      expect(src).not.toMatch(/from\s+['"]next\//);
    }
  });
});

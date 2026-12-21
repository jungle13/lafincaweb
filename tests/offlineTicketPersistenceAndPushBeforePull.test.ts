import { describe, expect, it } from 'vitest';
import {
  buildSnapshotPayloadWithReconciledOrders,
  createOptimisticOrderBase,
  generatePosUuid,
  reconcileServerOrdersWithTombstonesAndInFlight,
  shouldBlockCloudPayloadForPendingOutbox,
  shouldPreserveLocalOrdersOverStaleSnapshot,
  shouldReconcileLanStateAfterMutation,
  type DeletedItemTombstone,
} from '../lib/posOptimisticEngine';
import type { PosOrden } from '../components/pos/types';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeOrder(params: {
  id: string;
  canal: 'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO';
  mesa?: number;
  items?: PosOrden['items'];
}): PosOrden {
  return createOptimisticOrderBase({
    id: params.id,
    cajaNombre: 'CAJA PRINCPIAL PRUEBAS',
    cajeroNombre: 'Eliana',
    canalVenta: params.canal,
    mesaNumero: params.mesa,
    items: params.items ?? [],
  });
}

describe('WP-OFF-02: Persistencia offline, UUID v4 0ms y Push-Before-Pull', () => {
  it('1. Apertura de mesa, mostrador, domicilio y ráfaga de 5 productos sin internet usa UUID v4 desde 0ms y 0 opt-ord-*', () => {
    const mesaUuid = generatePosUuid();
    const mostradorUuid = generatePosUuid();
    const domicilioUuid = generatePosUuid();

    for (const id of [mesaUuid, mostradorUuid, domicilioUuid]) {
      expect(id).toMatch(UUID_V4_RE);
      expect(id.startsWith('opt-ord-')).toBe(false);
    }

    const burstItems = Array.from({ length: 5 }, (_, idx) => {
      const itemId = generatePosUuid();
      expect(itemId).toMatch(UUID_V4_RE);
      return {
        id: itemId,
        orden_id: mesaUuid,
        producto_id: `prod-${idx + 1}`,
        codigo_producto: `P0${idx + 1}`,
        nombre_producto: `Producto ${idx + 1}`,
        categoria: 'PLATOS',
        cantidad: 1,
        unidad: 'Und',
        precio_unitario: 15000 + idx * 1000,
        subtotal: 15000 + idx * 1000,
        tarifa_impuesto: 8,
        estacion_comanda: 'COCINA_PARRILLA',
        notas_comanda: null,
        estado_comanda: 'PENDIENTE' as const,
      };
    });

    const mesaOrd = makeOrder({ id: mesaUuid, canal: 'SALON_MESA', mesa: 4, items: burstItems });
    const mostradorOrd = makeOrder({ id: mostradorUuid, canal: 'MOSTRADOR_LLEVAR' });
    const domicilioOrd = makeOrder({ id: domicilioUuid, canal: 'DOMICILIO' });

    const localOrders = [mesaOrd, mostradorOrd, domicilioOrd];
    expect(localOrders).toHaveLength(3);
    expect(localOrders.every((o) => UUID_V4_RE.test(o.id) && !o.id.startsWith('opt-ord-'))).toBe(true);
    expect(mesaOrd.items).toHaveLength(5);

    // En ráfaga (>1 mutación en vuelo), no ejecutar lanGetState que rebote en memoria
    expect(shouldReconcileLanStateAfterMutation(5)).toBe(false);
    expect(shouldReconcileLanStateAfterMutation(2)).toBe(false);
    expect(shouldReconcileLanStateAfterMutation(1)).toBe(true);
    expect(shouldReconcileLanStateAfterMutation(0)).toBe(true);

    // Verificar en código fuente que usePosOrderMutations no genere opt-ord-*
    const src = readFileSync(
      resolve(process.cwd(), 'hooks/pos/usePosOrderMutations.ts'),
      'utf8'
    );
    expect(src).not.toContain('`opt-ord-${Date.now()}');
  });

  it('2. fetchPosState(live) a los 350ms con snapshot viejo en localStorage conserva los 3 tickets abiertos', () => {
    const mesaUuid = generatePosUuid();
    const mostradorUuid = generatePosUuid();
    const domicilioUuid = generatePosUuid();

    const localOrders = [
      makeOrder({ id: mesaUuid, canal: 'SALON_MESA', mesa: 2 }),
      makeOrder({ id: mostradorUuid, canal: 'MOSTRADOR_LLEVAR' }),
      makeOrder({ id: domicilioUuid, canal: 'DOMICILIO' }),
    ];

    // Snapshot viejo sin ninguno de los 3 tickets nuevos
    const staleServerOrders: PosOrden[] = [];

    // Caso A: mientras las mutaciones siguen en vuelo
    const inFlight = new Set<string>([mesaUuid, mostradorUuid, domicilioUuid]);
    const mergedInFlight = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders,
      serverOrders: staleServerOrders,
      inFlightOrderIds: inFlight,
      tombstones: new Map(),
      fetchStartedAtMs: 1_350,
      lastLocalMutationAtMs: 1_000,
      nowMs: 1_350,
    });
    expect(mergedInFlight.map((o) => o.id)).toEqual([mesaUuid, mostradorUuid, domicilioUuid]);

    // Caso B: fallback extremo a offlineQueue en localStorage aunque inFlight ya se liberó
    expect(
      shouldPreserveLocalOrdersOverStaleSnapshot({
        offlineQueueLength: 1,
        localOrdersCount: localOrders.length,
      })
    ).toBe(true);
    expect(
      shouldPreserveLocalOrdersOverStaleSnapshot({
        offlineQueueLength: 0,
        localOrdersCount: localOrders.length,
      })
    ).toBe(false);

    // Snapshot actualizado con órdenes reconciliadas jamás pierde tickets recién creados
    const snap = buildSnapshotPayloadWithReconciledOrders(
      { success: true, ordenes: staleServerOrders, mesas: [] },
      mergedInFlight
    );
    expect((snap.ordenes as PosOrden[]).map((o) => o.id)).toEqual([
      mesaUuid,
      mostradorUuid,
      domicilioUuid,
    ]);
  });

  it('3. Reconexión con pendingOps o offlineQueue pendientes activa Push-Before-Pull en Caja Principal', () => {
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'PRINCIPAL',
        pendingLanCount: 2,
        offlineQueueLength: 0,
        lanPendingOpsLength: 0,
      })
    ).toBe(true);

    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'PRINCIPAL',
        pendingLanCount: 0,
        offlineQueueLength: 1,
        lanPendingOpsLength: 0,
      })
    ).toBe(true);

    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'PRINCIPAL',
        pendingLanCount: 0,
        offlineQueueLength: 0,
        lanPendingOpsLength: 3,
      })
    ).toBe(true);

    // Una vez drenadas ambas colas, se permite aplicar el snapshot de la nube
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'PRINCIPAL',
        pendingLanCount: 0,
        offlineQueueLength: 0,
        lanPendingOpsLength: 0,
      })
    ).toBe(false);

    // Terminales secundarias no drenan outbox LAN de la principal, pero sí bloquean cloud si tienen offlineQueue local (WP-RES-04)
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'SECUNDARIA',
        pendingLanCount: 5,
        offlineQueueLength: 0,
        lanPendingOpsLength: 4,
      })
    ).toBe(false);
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'SECUNDARIA',
        pendingLanCount: 0,
        offlineQueueLength: 2,
        lanPendingOpsLength: 0,
      })
    ).toBe(true);
  });

  it('4. Compatibilidad intacta con tombstones: snapshot viejo no resucita ítems eliminados', () => {
    const ordenId = generatePosUuid();
    const keepItemId = generatePosUuid();
    const deletedItemId = generatePosUuid();

    const serverOrd = makeOrder({
      id: ordenId,
      canal: 'SALON_MESA',
      mesa: 5,
      items: [
        {
          id: keepItemId,
          orden_id: ordenId,
          producto_id: 'p1',
          codigo_producto: 'P1',
          nombre_producto: 'Bandeja',
          categoria: 'PLATOS',
          cantidad: 1,
          unidad: 'Und',
          precio_unitario: 20000,
          subtotal: 20000,
          tarifa_impuesto: 8,
          estacion_comanda: 'COCINA_PARRILLA',
          notas_comanda: null,
          estado_comanda: 'PENDIENTE',
        },
        {
          id: deletedItemId,
          orden_id: ordenId,
          producto_id: 'p2',
          codigo_producto: 'P2',
          nombre_producto: 'Jugo Borrado',
          categoria: 'BEBIDAS',
          cantidad: 1,
          unidad: 'Und',
          precio_unitario: 5000,
          subtotal: 5000,
          tarifa_impuesto: 8,
          estacion_comanda: 'BEBIDAS_BAR',
          notas_comanda: null,
          estado_comanda: 'PENDIENTE',
        },
      ],
    });

    const tombstones = new Map<string, DeletedItemTombstone>([
      [
        deletedItemId,
        {
          ordenId,
          itemId: deletedItemId,
          deletedAtMs: 5_000,
          expiresAtMs: 20_000,
        },
      ],
    ]);

    const reconciled = reconcileServerOrdersWithTombstonesAndInFlight({
      localOrders: [],
      serverOrders: [serverOrd],
      inFlightOrderIds: new Set(),
      tombstones,
      fetchStartedAtMs: 4_800,
      lastLocalMutationAtMs: 5_000,
      nowMs: 5_500,
    });

    expect(reconciled).toHaveLength(1);
    expect(reconciled[0].items.map((i) => i.id)).toEqual([keepItemId]);
    expect(reconciled[0].subtotal_bruto).toBe(20000);

    const persisted = buildSnapshotPayloadWithReconciledOrders(
      { success: true, ordenes: [serverOrd] },
      reconciled
    );
    expect((persisted.ordenes as PosOrden[])[0].items.map((i) => i.id)).toEqual([keepItemId]);
  });
});

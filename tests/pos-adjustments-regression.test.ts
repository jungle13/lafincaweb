import { describe, expect, it } from 'vitest';
import type { PosOrden, PosOrdenItem, ProductoVenta } from '@/components/pos/types';
import {
  appendOrConsolidateOptimisticItem,
  consolidateUpdatedGroupItemInOrder,
  createOptimisticOrderBase,
  updateOptimisticGroupItemInOrder,
  updateOptimisticItemQtyOrPrice,
} from '@/lib/posOptimisticEngine';
import {
  applyComposerBatchEnqueue,
  applyComposerEscape,
  applyComposerOptionPick,
  createInitialGroupComposerState,
  deserializeGroupInstanceFromItem,
} from '@/lib/posGroupComposerEngine';

const ARROZ_CAMARON_ID = '11111111-1111-4111-8111-111111111112';
const BANDEJA_SOLA_ID = '22222222-2222-4222-8222-222222222104';

function makeOrder(items: PosOrdenItem[] = []): PosOrden {
  return {
    ...createOptimisticOrderBase({
      id: 'ord-1',
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Cajero',
      canalVenta: 'SALON_MESA',
      mesaNumero: 1,
      items,
    }),
    consecutivo: 'MESA 1',
    fecha: '2026-12-17',
  };
}

describe('Ajuste 1: consolidación de ítems no-grupo PENDIENTE y protección COMANDADO', () => {
  it('consolida en 1 sola fila al re-agregar o incrementar PENDIENTE, recalculando subtotal e impuesto_valor', () => {
    const initial = [makeOrder()];
    const r1 = appendOrConsolidateOptimisticItem(initial, 'ord-1', {
      id: 'it-1',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      tarifa_impuesto: 8,
      notas_comanda: null,
    });
    expect(r1.consolidated).toBe(false);
    expect(r1.ordenes[0].items).toHaveLength(1);

    // Re-agregar el mismo producto sin nota consolida en la misma fila (1 -> 2)
    const r2 = appendOrConsolidateOptimisticItem(r1.ordenes, 'ord-1', {
      id: 'it-2',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      tarifa_impuesto: 8,
      notas_comanda: null,
    });
    expect(r2.consolidated).toBe(true);
    expect(r2.ordenes[0].items).toHaveLength(1);
    expect(r2.ordenes[0].items![0].cantidad).toBe(2);
    expect(r2.ordenes[0].items![0].subtotal).toBe(54000);
    expect(r2.ordenes[0].items![0].impuesto_valor).toBe(4000);

    // Incremento directo con + (2 -> 3) recalcula subtotal e impuesto_valor en la misma fila
    const r3 = updateOptimisticItemQtyOrPrice(r2.ordenes, 'ord-1', 'it-1', 3);
    expect(r3[0].items).toHaveLength(1);
    expect(r3[0].items![0].cantidad).toBe(3);
    expect(r3[0].items![0].subtotal).toBe(81000);
    expect(r3[0].items![0].impuesto_valor).toBe(6000);

    // Nota distinta se mantiene en fila separada
    const r4 = appendOrConsolidateOptimisticItem(r3, 'ord-1', {
      id: 'it-3',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      tarifa_impuesto: 8,
      notas_comanda: 'Sin cebolla',
    });
    expect(r4.consolidated).toBe(false);
    expect(r4.ordenes[0].items).toHaveLength(2);
  });

  it('protege ítems COMANDADO y solo consolida sobre PENDIENTE equivalente', () => {
    const commanded: PosOrdenItem = {
      id: 'it-cmd',
      orden_id: 'ord-1',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      subtotal: 27000,
      tarifa_impuesto: 8,
      estado_comanda: 'COMANDADO',
      notas_comanda: null,
    };

    const r1 = appendOrConsolidateOptimisticItem([makeOrder([commanded])], 'ord-1', {
      id: 'it-pend',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      tarifa_impuesto: 8,
      notas_comanda: null,
    });
    expect(r1.consolidated).toBe(false);
    expect(r1.ordenes[0].items).toHaveLength(2);
    expect(r1.ordenes[0].items![0].cantidad).toBe(1);
    expect(r1.ordenes[0].items![0].estado_comanda).toBe('COMANDADO');
    expect(r1.ordenes[0].items![1].estado_comanda).toBe('PENDIENTE');

    // Un segundo + desde COMANDADO consolida en la fila PENDIENTE existente (1 -> 2), sin tocar COMANDADO
    const r2 = appendOrConsolidateOptimisticItem(r1.ordenes, 'ord-1', {
      id: 'it-pend-2',
      producto_id: ARROZ_CAMARON_ID,
      codigo_producto: '12',
      nombre_producto: 'Arroz con camaron',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 27000,
      tarifa_impuesto: 8,
      notas_comanda: null,
    });
    expect(r2.consolidated).toBe(true);
    expect(r2.ordenes[0].items).toHaveLength(2);
    expect(r2.ordenes[0].items![0].cantidad).toBe(1);
    expect(r2.ordenes[0].items![1].cantidad).toBe(2);
  });
});

describe('Ajuste 3: flujo inmediato Bandeja sola (borrador EN_CONSTRUCCION -> actualización -> cancelación vacía)', () => {
  const bandejaSola: ProductoVenta = {
    id: BANDEJA_SOLA_ID,
    codigo: '104',
    nombre: 'Bandeja sola',
    categoria: 'PLATOS',
    precio_total: 17000,
    precio_neto: 15741,
    tarifa_impoconsumo: 8,
    es_compuesto: true,
    modo_precio: 'PRECIO_PLATO_BASE',
    grupos_compuesto: [
      {
        id: 'grp-prot',
        producto_id: BANDEJA_SOLA_ID,
        nombre: 'PROTEÍNAS',
        orden: 1,
        obligatorio: true,
        min_selecciones: 1,
        max_selecciones: 1,
        opciones: [
          {
            id: 'opt-higado',
            grupo_id: 'grp-prot',
            nombre: 'Hígado en Bisteck',
            precio_adicional: 0,
            orden: 1,
            disponible: true,
          },
        ],
      },
    ],
  };

  const catalogById = new Map<string, ProductoVenta>([[bandejaSola.id, bandejaSola]]);

  it('inserta borrador EN_CONSTRUCCION inmediato al seleccionar Bandeja sola y actualiza la misma fila al elegir proteína', () => {
    const startState = createInitialGroupComposerState('GRUPOS');
    const enq = applyComposerBatchEnqueue({
      state: { ...startState, activeGroupProductId: bandejaSola.id },
      parent: bandejaSola,
      qty: 1,
      catalogById,
      generateInstanceId: () => 'gi-bandeja-1',
    });

    expect(enq.mutation.type).toBe('INSERT_ITEMS');
    if (enq.mutation.type !== 'INSERT_ITEMS') return;
    expect(enq.mutation.items).toHaveLength(1);
    expect(enq.mutation.items[0].precio_unitario).toBe(17000);
    expect(enq.nextState.activeGroupInstanceId).toBe('gi-bandeja-1');
    expect(enq.nextState.queueInstanceIds).toEqual(['gi-bandeja-1']);

    const draftItem: PosOrdenItem = {
      id: 'item-draft-1',
      orden_id: 'ord-1',
      producto_id: enq.mutation.items[0].producto_id,
      codigo_producto: enq.mutation.items[0].codigo_producto,
      nombre_producto: enq.mutation.items[0].nombre_producto,
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: enq.mutation.items[0].precio_unitario,
      subtotal: 17000,
      estado_comanda: 'PENDIENTE',
      notas_comanda: enq.mutation.items[0].notas_comanda,
      componentes_compuesto: enq.mutation.items[0].componentes_compuesto,
    };

    const parsedDraft = deserializeGroupInstanceFromItem(draftItem);
    expect(parsedDraft?.meta.status).toBe('EN_CONSTRUCCION');
    expect(parsedDraft?.selections).toHaveLength(0);

    // Elegir Hígado en Bisteck actualiza la MISMA fila vía UPDATE_ITEM
    const pick = applyComposerOptionPick({
      state: enq.nextState,
      parent: bandejaSola,
      grupo: bandejaSola.grupos_compuesto![0],
      opcion: bandejaSola.grupos_compuesto![0].opciones[0],
      items: [draftItem],
      catalogById,
      generateInstanceId: () => 'gi-unused',
    });

    expect(pick.mutation.type).toBe('UPDATE_ITEM');
    if (pick.mutation.type !== 'UPDATE_ITEM') return;
    expect(pick.mutation.item_id).toBe('item-draft-1');
    expect(pick.nextState.activeGroupInstanceId).toBeNull();
    expect(pick.nextState.queueInstanceIds).toEqual([]);

    const updatedOrders = updateOptimisticGroupItemInOrder(
      [makeOrder([draftItem])],
      'ord-1',
      'item-draft-1',
      pick.mutation.payload
    );
    expect(updatedOrders[0].items).toHaveLength(1);
    const parsedDone = deserializeGroupInstanceFromItem(updatedOrders[0].items![0]);
    expect(parsedDone?.meta.status).toBe('COMPLETO');
    expect(parsedDone?.selections[0].opcion_nombre).toBe('Hígado en Bisteck');
  });

  it('elimina el borrador vacío si se cancela con ESC o <- GRUPOS sin elegir proteína', () => {
    const startState = createInitialGroupComposerState('GRUPOS');
    const enq = applyComposerBatchEnqueue({
      state: { ...startState, activeGroupProductId: bandejaSola.id },
      parent: bandejaSola,
      qty: 1,
      catalogById,
      generateInstanceId: () => 'gi-bandeja-empty',
    });
    if (enq.mutation.type !== 'INSERT_ITEMS') return;

    const draftItem: PosOrdenItem = {
      id: 'item-draft-empty',
      orden_id: 'ord-1',
      producto_id: enq.mutation.items[0].producto_id,
      codigo_producto: enq.mutation.items[0].codigo_producto,
      nombre_producto: enq.mutation.items[0].nombre_producto,
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 17000,
      subtotal: 17000,
      estado_comanda: 'PENDIENTE',
      notas_comanda: enq.mutation.items[0].notas_comanda,
      componentes_compuesto: enq.mutation.items[0].componentes_compuesto,
    };

    const esc = applyComposerEscape(enq.nextState, [draftItem]);
    expect(esc.emptyDraftItemIdsToRemove).toEqual(['item-draft-empty']);
    expect(esc.nextState.activeGroupInstanceId).toBeNull();
    expect(esc.nextState.queueInstanceIds).toEqual([]);
  });

  it('consolida borrador #2 al completar si coincide en proteína y nota, y mantiene separado si difiere', () => {
    const startState = createInitialGroupComposerState('GRUPOS');
    const enq = applyComposerBatchEnqueue({
      state: { ...startState, activeGroupProductId: bandejaSola.id },
      parent: bandejaSola,
      qty: 2,
      catalogById,
      generateInstanceId: (() => {
        let idx = 0;
        return () => `gi-batch-${++idx}`;
      })(),
    });
    if (enq.mutation.type !== 'INSERT_ITEMS') return;

    const item1: PosOrdenItem = {
      id: 'item-b1',
      orden_id: 'ord-1',
      producto_id: enq.mutation.items[0].producto_id,
      codigo_producto: enq.mutation.items[0].codigo_producto,
      nombre_producto: enq.mutation.items[0].nombre_producto,
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 17000,
      subtotal: 17000,
      tarifa_impuesto: 8,
      estado_comanda: 'PENDIENTE',
      notas_comanda: enq.mutation.items[0].notas_comanda,
      componentes_compuesto: enq.mutation.items[0].componentes_compuesto,
    };
    const item2: PosOrdenItem = {
      ...item1,
      id: 'item-b2',
      notas_comanda: enq.mutation.items[1].notas_comanda,
      componentes_compuesto: enq.mutation.items[1].componentes_compuesto,
    };

    // Completar #1 con Hígado en Bisteck
    const pick1 = applyComposerOptionPick({
      state: enq.nextState,
      parent: bandejaSola,
      grupo: bandejaSola.grupos_compuesto![0],
      opcion: bandejaSola.grupos_compuesto![0].opciones[0],
      items: [item1, item2],
      catalogById,
    });
    if (pick1.mutation.type !== 'UPDATE_ITEM') return;
    let orders = updateOptimisticGroupItemInOrder([makeOrder([item1, item2])], 'ord-1', 'item-b1', pick1.mutation.payload);
    expect(pick1.nextState.activeGroupInstanceId).toBe('gi-batch-2');

    // Completar #2 con la misma proteína -> debe consolidar en 1 sola fila con cantidad 2
    const pick2 = applyComposerOptionPick({
      state: pick1.nextState,
      parent: bandejaSola,
      grupo: bandejaSola.grupos_compuesto![0],
      opcion: bandejaSola.grupos_compuesto![0].opciones[0],
      items: orders[0].items!,
      catalogById,
    });
    if (pick2.mutation.type !== 'UPDATE_ITEM') return;
    orders = updateOptimisticGroupItemInOrder(orders, 'ord-1', 'item-b2', pick2.mutation.payload);
    const cons = consolidateUpdatedGroupItemInOrder(orders, 'ord-1', 'item-b2', pick2.mutation.payload.group_instance_id);
    expect(cons.consolidatedIntoItem?.id).toBe('item-b1');
    expect(cons.removedItemId).toBe('item-b2');
    expect(cons.ordenes[0].items).toHaveLength(1);
    expect(cons.ordenes[0].items![0].cantidad).toBe(2);
    expect(cons.ordenes[0].items![0].subtotal).toBe(34000);
  });
});

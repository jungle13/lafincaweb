import { describe, expect, test } from 'vitest';
import {
  appendOptimisticItemToOrder,
  applyOptimisticOpenTable,
  cancelOptimisticUncommandedOrder,
  createOptimisticOrderBase,
  generatePosUuid,
  markOptimisticOrderCommanded,
  markOptimisticOrderPrecuenta,
  mergeOptimisticOrders,
  mergeServerSnapshotRespectingInFlight,
  moveOrChangeOptimisticOrderChannel,
  removeOptimisticPendingItem,
  updateOptimisticItemQtyOrPrice,
} from '@/lib/posOptimisticEngine';
import {
  clearAllNavLayersForTest,
  getTopmostNavLayerId,
  hasActiveModalNavLayer,
  isTopmostNavLayer,
  pickBestSpatialNeighbor,
  registerNavLayer,
  shouldArrowMoveSpatiallyFromInput,
  unregisterNavLayer,
} from '@/lib/elianaKeyboardNavEngine';
import {
  clampUiScalePct,
  computeAutoUiScale,
  resolveEffectiveUiScale,
  stepUiScalePct,
} from '@/lib/posUiScaleEngine';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import type { PosMesa } from '@/components/pos/types';

describe('ELIANA POS v1.9 — Motor Optimista <1ms, Escala Adaptativa y Navegación LIFO', () => {
  const sampleMesas: PosMesa[] = [
    { id: 'm1', numero: 1, nombre: 'Mesa 1', zona: 'Salón', capacidad: 4, estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null },
    { id: 'm2', numero: 2, nombre: 'Mesa 2', zona: 'Salón', capacidad: 4, estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null },
  ];

  test('1. generatePosUuid produce UUID v4 canónicos RFC4122 únicos', () => {
    const u1 = generatePosUuid();
    const u2 = generatePosUuid();
    expect(u1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(u2).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(u1).not.toBe(u2);
  });

  test('2. Abrir mesa en 0ms ocupa la mesa y evita duplicados ante doble clic inmediato', () => {
    const r1 = applyOptimisticOpenTable({
      ordenes: [],
      mesas: sampleMesas,
      mesaNumero: 1,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'ANDREA',
    });
    expect(r1.ordenes).toHaveLength(1);
    expect(r1.mesas[0].estado).toBe('OCUPADA');
    expect(r1.mesas[0].orden_activa_id).toBe(r1.orden.id);

    // Segundo intento inmediato sobre Mesa 1 reutiliza la misma orden (0 duplicados)
    const r2 = applyOptimisticOpenTable({
      ordenes: r1.ordenes,
      mesas: r1.mesas,
      mesaNumero: 1,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'ANDREA',
    });
    expect(r2.ordenes).toHaveLength(1);
    expect(r2.orden.id).toBe(r1.orden.id);
  });

  test('3. Agregar, actualizar, eliminar ítem PENDIENTE, comandar, precuenta y cancelar en 0ms', () => {
    const ord = createOptimisticOrderBase({
      cajaNombre: 'Caja 1',
      cajeroNombre: 'ANDREA',
      canalVenta: 'MOSTRADOR_LLEVAR',
    });
    const added = appendOptimisticItemToOrder([ord], ord.id, {
      producto_id: 'p1',
      codigo_producto: '001',
      nombre_producto: 'Baby Beef',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 45000,
      notas_comanda: null,
    });
    expect(added.ordenes[0].gran_total).toBe(45000);

    const updated = updateOptimisticItemQtyOrPrice(
      added.ordenes,
      ord.id,
      added.item.id,
      2,
      45000,
      'Término 3/4'
    );
    expect(updated[0].gran_total).toBe(90000);
    expect(updated[0].items?.[0].notas_comanda).toBe('Término 3/4');

    const removed = removeOptimisticPendingItem(updated, ord.id, added.item.id);
    expect(removed[0].items).toHaveLength(0);
    expect(removed[0].gran_total).toBe(0);

    const readded = appendOptimisticItemToOrder(removed, ord.id, {
      producto_id: 'p2',
      codigo_producto: '002',
      nombre_producto: 'Sopa del día',
      categoria: 'SOPAS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 12000,
      notas_comanda: null,
    });
    const commanded = markOptimisticOrderCommanded(readded.ordenes, ord.id, 'Sin cilantro');
    expect(commanded[0].items?.[0].estado_comanda).toBe('COMANDADO');
    expect(commanded[0].items?.[0].notas_comanda).toBe('Sin cilantro');

    const prec = markOptimisticOrderPrecuenta(commanded, sampleMesas, ord.id);
    expect(prec.ordenes[0].estado).toBe('PRECUENTA');
    expect(prec.ordenes[0].precuenta_impresa_veces).toBe(1);
  });

  test('4. Cambio de mesa, unión de órdenes, cancelación sin comandar y preservación in-flight', () => {
    const o1 = applyOptimisticOpenTable({
      ordenes: [],
      mesas: sampleMesas,
      mesaNumero: 1,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'CARLOS',
    });
    const withItem1 = appendOptimisticItemToOrder(o1.ordenes, o1.orden.id, {
      producto_id: 'p1',
      codigo_producto: '010',
      nombre_producto: 'Churrasco',
      categoria: 'PLATOS',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 38000,
      notas_comanda: null,
    });

    const moved = moveOrChangeOptimisticOrderChannel({
      ordenes: withItem1.ordenes,
      mesas: o1.mesas,
      ordenId: o1.orden.id,
      canalVenta: 'SALON_MESA',
      mesaNumero: 2,
    });
    expect(moved.mesas[0].estado).toBe('LIBRE');
    expect(moved.mesas[1].estado).toBe('OCUPADA');
    expect(moved.ordenes[0].mesa_numero).toBe(2);

    // Abrir Mesa 1 de nuevo y unir Mesa 1 hacia Mesa 2
    const o2 = applyOptimisticOpenTable({
      ordenes: moved.ordenes,
      mesas: moved.mesas,
      mesaNumero: 1,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'CARLOS',
    });
    const withItem2 = appendOptimisticItemToOrder(o2.ordenes, o2.orden.id, {
      producto_id: 'p3',
      codigo_producto: '020',
      nombre_producto: 'Limonada',
      categoria: 'BEBIDAS',
      estacion_comanda: 'BEBIDAS_BAR',
      cantidad: 1,
      unidad: 'Und',
      precio_unitario: 8000,
      notas_comanda: null,
    });
    const merged = mergeOptimisticOrders({
      ordenes: withItem2.ordenes,
      mesas: o2.mesas,
      ordenOrigenId: o2.orden.id,
      ordenDestinoId: o1.orden.id,
    });
    expect(merged.ordenes).toHaveLength(1);
    expect(merged.ordenes[0].gran_total).toBe(46000);
    expect(merged.mesas[0].estado).toBe('LIBRE');

    // mergeServerSnapshotRespectingInFlight no pisa la orden en vuelo
    const staleServer = [{ ...o1.orden, items: [], gran_total: 0 }];
    const safeMerged = mergeServerSnapshotRespectingInFlight(
      merged.ordenes,
      staleServer,
      new Set([o1.orden.id])
    );
    expect(safeMerged[0].gran_total).toBe(46000);

    // Cancelación sin comandar libera mesa inmediatamente
    const cancelled = cancelOptimisticUncommandedOrder(merged.ordenes, merged.mesas, o1.orden.id);
    expect(cancelled.ordenes).toHaveLength(0);
    expect(cancelled.mesas[1].estado).toBe('LIBRE');
  });

  test('5. Pila LIFO de navegación por teclado y cálculo espacial 2D entre inputs/botones', () => {
    clearAllNavLayersForTest();
    expect(hasActiveModalNavLayer()).toBe(false);

    registerNavLayer('modal-cobro', 30);
    registerNavLayer('modal-pin-supervisor', 50);
    expect(getTopmostNavLayerId()).toBe('modal-pin-supervisor');
    expect(isTopmostNavLayer('modal-pin-supervisor')).toBe(true);
    expect(isTopmostNavLayer('modal-cobro')).toBe(false);
    expect(hasActiveModalNavLayer()).toBe(true);

    unregisterNavLayer('modal-pin-supervisor');
    expect(isTopmostNavLayer('modal-cobro')).toBe(true);
    unregisterNavLayer('modal-cobro');
    expect(hasActiveModalNavLayer()).toBe(false);

    const originRect = { left: 20, right: 120, top: 20, bottom: 56, width: 100, height: 36 };
    const candidates = [
      { id: 'right-btn', rect: { left: 140, right: 240, top: 20, bottom: 56, width: 100, height: 36 } },
      { id: 'down-btn', rect: { left: 20, right: 120, top: 76, bottom: 112, width: 100, height: 36 } },
    ];
    expect(pickBestSpatialNeighbor(originRect, candidates, 'RIGHT')?.id).toBe('right-btn');
    expect(pickBestSpatialNeighbor(originRect, candidates, 'DOWN')?.id).toBe('down-btn');
    expect(shouldArrowMoveSpatiallyFromInput(null, 'ArrowDown')).toBe(true);
  });

  test('6. Motor de Escala UI (70%-140% / Auto) y visibilidad de atajos .eliana-kbd', () => {
    expect(computeAutoUiScale(1024, 768)).toBe(0.8);
    expect(computeAutoUiScale(1366, 768)).toBe(0.94);
    expect(computeAutoUiScale(1920, 1080)).toBe(1.0);
    expect(computeAutoUiScale(2560, 1440)).toBe(1.12);

    expect(clampUiScalePct(40)).toBe(70);
    expect(clampUiScalePct(200)).toBe(140);
    expect(stepUiScalePct(100, -1)).toBe(95);
    expect(stepUiScalePct(100, 2)).toBe(110);

    expect(
      resolveEffectiveUiScale({ escalaInterfazModo: 'MANUAL', escalaInterfazPct: 85 }, 1920, 1080)
    ).toBe(0.85);
    expect(DEFAULT_ELIANA_POS_CONFIG.escalaInterfazModo).toBe('AUTO');
    expect(DEFAULT_ELIANA_POS_CONFIG.mostrarAtajosTeclado).toBe(true);
  });
});

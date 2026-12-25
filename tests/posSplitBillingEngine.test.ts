import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SPLIT_PARENT_TAG_REGEX,
  applyLocalSplitToParentAndCreateChild,
  buildLockedInvoicedItemsFromSubcuentas,
  buildSplitChildObservaciones,
  computeSplitSelectionSummary,
  coupleCompoundGroupSelections,
  extractSplitParentOrderId,
  isItemUnitSplittable,
  stripSplitParentTag,
} from '@/lib/posSplitBillingEngine';
import { sanitizeOrderGeneralNote } from '@/lib/posOptimisticEngine';
import { calcularServicioVoluntario } from '@/components/pos/PosCheckoutModal';
import type { PosOrden, PosOrdenItem } from '@/components/pos/types';

function makeItem(overrides: Partial<PosOrdenItem> & { id: string; subtotal: number }): PosOrdenItem {
  const cantidad = overrides.cantidad ?? 1;
  return {
    orden_id: 'ord-parent-1',
    producto_id: `prod-${overrides.id}`,
    codigo_producto: overrides.id.toUpperCase(),
    nombre_producto: overrides.nombre_producto ?? `Producto ${overrides.id}`,
    categoria: overrides.categoria ?? 'PARRILLA',
    estacion_comanda: overrides.estacion_comanda ?? 'COCINA_PARRILLA',
    cantidad,
    unidad: overrides.unidad ?? 'UND',
    precio_unitario: overrides.precio_unitario ?? Math.round(overrides.subtotal / cantidad),
    tarifa_impuesto: overrides.tarifa_impuesto ?? 8,
    impuesto_valor: overrides.impuesto_valor ?? 0,
    notas_comanda: overrides.notas_comanda ?? null,
    componentes_compuesto: overrides.componentes_compuesto ?? null,
    estado_comanda: overrides.estado_comanda ?? 'COMANDADO',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    consecutivo: 'MESA 5',
    fecha: '2026-12-24',
    caja_nombre: 'Caja Principal',
    cajero_nombre: 'Ana',
    mesero_nombre: 'Laura',
    canal_venta: 'SALON_MESA',
    mesa_numero: 5,
    mesas_unidas: [5],
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    observaciones: null,
    subtotal_bruto: 0,
    descuento: 0,
    propina: 0,
    gran_total: 0,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    items: [],
    pagos_detalle: [],
    ...overrides,
  };
}

describe('WP-SPLIT-01 Motor puro de Cobro Dividido (lib/posSplitBillingEngine.ts)', () => {
  it('1. Mesa de $307.000 con selección parcial de $118.000 calcula exactamente $118.000 y domicilio $0', () => {
    const items = [
      makeItem({ id: 'a', nombre_producto: 'Punta de Anca', cantidad: 1, subtotal: 68000 }),
      makeItem({ id: 'b', nombre_producto: 'Churrasco', cantidad: 1, subtotal: 50000 }),
      makeItem({ id: 'c', nombre_producto: 'Picada Familiar', cantidad: 1, subtotal: 189000 }),
    ];

    const summary = computeSplitSelectionSummary(items, { a: 1, b: 1 }, 6000);
    expect(summary.isPartialSplit).toBe(true);
    expect(summary.isFullRemainingSettlement).toBe(false);
    expect(summary.subtotalSeleccionado).toBe(118000);
    expect(summary.subtotalRestante).toBe(189000);
    expect(summary.costoDomicilioAplicado).toBe(0);
    expect(summary.totalACobrar).toBe(118000);

    // Liquidación total incluye domicilio
    const full = computeSplitSelectionSummary(items, { a: 1, b: 1, c: 1 }, 6000);
    expect(full.isPartialSplit).toBe(false);
    expect(full.isFullRemainingSettlement).toBe(true);
    expect(full.costoDomicilioAplicado).toBe(6000);
    expect(full.totalACobrar).toBe(313000);
  });

  it('2. División por unidad 1 de 2 en línea de $70.000 da subChild=$35.000 y subRemaining=$35.000 sin deriva', () => {
    const callo = makeItem({
      id: 'callo',
      nombre_producto: 'CALLO SUDADO',
      cantidad: 2,
      precio_unitario: 35000,
      subtotal: 70000,
    });
    expect(isItemUnitSplittable(callo)).toBe(true);

    const summary = computeSplitSelectionSummary([callo], { callo: 1 }, 5000);
    expect(summary.isPartialSplit).toBe(true);
    expect(summary.isFullRemainingSettlement).toBe(false);
    expect(summary.costoDomicilioAplicado).toBe(0);
    expect(summary.totalACobrar).toBe(35000);
    expect(summary.breakdown[0]).toMatchObject({
      item_id: 'callo',
      cantidadOriginal: 2,
      cantidadSeleccionada: 1,
      cantidadRestante: 1,
      isUnitSplit: true,
      subtotalChild: 35000,
      subtotalRemaining: 35000,
    });
    expect(summary.breakdown[0].subtotalChild + summary.breakdown[0].subtotalRemaining).toBe(70000);

    // Verifica invariante en división impar (3 unidades de $10.000 total -> 1/3 y 2/3 suman exacto $10.000)
    const impar = makeItem({ id: 'impar', cantidad: 3, precio_unitario: 3333, subtotal: 10000 });
    const sImpar = computeSplitSelectionSummary([impar], { impar: 1 }, 0);
    expect(sImpar.breakdown[0].subtotalChild + sImpar.breakdown[0].subtotalRemaining).toBe(10000);
  });

  it('3. Acopla atómicamente platos compuestos / Menú del Día y trata líneas decimales como indivisibles', () => {
    const menuMain = makeItem({
      id: 'm1',
      nombre_producto: 'Corriente Res',
      cantidad: 1,
      subtotal: 18000,
      componentes_compuesto: [
        { grupo: 'Proteína', opcion: 'Res Asada', group_instance_id: 'grp-menu-1' },
      ],
    });
    const menuSopa = makeItem({
      id: 'm2',
      nombre_producto: 'Sopa del Día',
      cantidad: 1,
      subtotal: 0,
      componentes_compuesto: [
        { grupo: 'Sopa', opcion: 'Sancocho', group_instance_id: 'grp-menu-1' },
      ],
    });
    const menuOtro = makeItem({
      id: 'm3',
      nombre_producto: 'Corriente Pollo',
      cantidad: 1,
      subtotal: 18000,
      componentes_compuesto: [
        {
          grupo: 'Proteína',
          opcion: 'Pollo',
          menuGroupId: 'grp-menu-2',
        } as unknown as NonNullable<PosOrdenItem['componentes_compuesto']>[number],
      ],
    });
    const menuOtroPrincipio = makeItem({
      id: 'm4',
      nombre_producto: 'Principio Lenteja',
      cantidad: 1,
      subtotal: 0,
      componentes_compuesto: [
        {
          grupo: 'Principio',
          opcion: 'Lenteja',
          menuGroupId: 'grp-menu-2',
        } as unknown as NonNullable<PosOrdenItem['componentes_compuesto']>[number],
      ],
    });
    const peso = makeItem({
      id: 'peso',
      nombre_producto: 'Carne por Kilo',
      cantidad: 0.45,
      unidad: 'KG',
      precio_unitario: 40000,
      subtotal: 18000,
    });

    const items = [menuMain, menuSopa, menuOtro, menuOtroPrincipio, peso];
    expect(isItemUnitSplittable(menuMain)).toBe(false);
    expect(isItemUnitSplittable(peso)).toBe(false);

    // Seleccionar m1 debe seleccionar también su hermano m2
    const sel1 = coupleCompoundGroupSelections(items, {}, 'm1');
    expect(sel1).toEqual({ m1: 1, m2: 1 });

    // Desmarcar m2 debe desmarcar también m1
    const sel2 = coupleCompoundGroupSelections(items, sel1, 'm2');
    expect(sel2).toEqual({});

    // Acoplamiento por menuGroupId
    const sel3 = coupleCompoundGroupSelections(items, {}, 'm3');
    expect(sel3).toEqual({ m3: 1, m4: 1 });

    // Línea decimal 0.45 kg es indivisible (ignora intento de 0.2)
    const selPeso = coupleCompoundGroupSelections(items, {}, 'peso', 0.2);
    expect(selPeso).toEqual({ peso: 0.45 });
    const pesoSummary = computeSplitSelectionSummary([peso], { peso: 0.2 }, 0);
    expect(pesoSummary.isFullRemainingSettlement).toBe(true);
    expect(pesoSummary.totalACobrar).toBe(18000);
  });

  it('4. Extrae/sanitiza [SPLIT-PARENT:<uuid>], proyecta ítems bloqueados y aplica split optimista', () => {
    const parentId = '11111111-2222-4333-8444-555555555555';
    const childId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const obs = buildSplitChildObservaciones(parentId, 'Pago cliente ventana');

    expect(SPLIT_PARENT_TAG_REGEX.test(obs)).toBe(true);
    expect(extractSplitParentOrderId(obs)).toBe(parentId);
    expect(stripSplitParentTag(obs)).toBe('Pago cliente ventana');
    expect(sanitizeOrderGeneralNote(obs)).toBe('Pago cliente ventana');
    expect(sanitizeOrderGeneralNote(`[SPLIT-PARENT:${parentId}]`)).toBeNull();

    const parent = makeOrder({
      id: parentId,
      subtotal_bruto: 70000,
      gran_total: 70000,
      items: [
        makeItem({
          id: 'callo',
          orden_id: parentId,
          nombre_producto: 'CALLO SUDADO',
          cantidad: 2,
          precio_unitario: 35000,
          subtotal: 70000,
        }),
      ],
    });

    const { updatedParent, childOrder } = applyLocalSplitToParentAndCreateChild({
      parentOrder: parent,
      subOrdenId: childId,
      selections: [{ item_id: 'callo', cantidad: 1, new_item_id: 'callo-child-1' }],
      consecutivoChild: 'POS-261224-00010',
      metodoPago: 'DATAFONO',
      pagoEfectivo: 0,
      pagoDatafono: 35000,
      pagoTransferencia: 0,
      nota: 'Comensal 1',
      nowIso: '2026-12-24T20:15:00.000Z',
    });

    expect(updatedParent.estado).toBe('ABIERTA');
    expect(updatedParent.items).toHaveLength(1);
    expect(updatedParent.items[0].cantidad).toBe(1);
    expect(updatedParent.items[0].subtotal).toBe(35000);
    expect(updatedParent.gran_total).toBe(35000);

    expect(childOrder.id).toBe(childId);
    expect(childOrder.estado).toBe('FACTURADA');
    expect(childOrder.estado_cocina).toBe('ENTREGADO');
    expect(childOrder.gran_total).toBe(35000);
    expect(extractSplitParentOrderId(childOrder.observaciones)).toBe(parentId);
    expect(childOrder.items[0].id).toBe('callo-child-1');
    expect(childOrder.items[0].estado_comanda).toBe('ENTREGADO');

    const locked = buildLockedInvoicedItemsFromSubcuentas([childOrder]);
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({
      sub_orden_id: childId,
      item_id: 'callo-child-1',
      nombre_producto: 'CALLO SUDADO',
      cantidad: 1,
      subtotal: 35000,
      consecutivo: 'POS-261224-00010',
      metodo_pago: 'DATAFONO',
    });
  });

  it('5. Verifica limpieza UI en PosCheckoutModal.tsx, export de calcularServicioVoluntario y 0 imports next/*', () => {
    expect(typeof calcularServicioVoluntario).toBe('function');
    expect(calcularServicioVoluntario(20000, 0.1)).toBe(2000);

    const engineSrc = readFileSync(resolve(process.cwd(), 'lib/posSplitBillingEngine.ts'), 'utf8');
    expect(engineSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(engineSrc).not.toMatch(/from\s+['"]next\//);

    const modalSrc = readFileSync(resolve(process.cwd(), 'components/pos/PosCheckoutModal.tsx'), 'utf8');
    expect(modalSrc).not.toMatch(/from\s+['"]next\//);
    expect(modalSrc).not.toContain('RIGHT_PROPINA');
    expect(modalSrc).not.toContain('Servicio Voluntario (0% Imp.)');
    expect(modalSrc).not.toContain('Servicio Voluntario (0%):');
    expect(modalSrc).not.toContain('Descuento Global ($):');
    expect(modalSrc).not.toContain('<Trash2');
    expect(modalSrc).not.toMatch(/<Plus\s+className=/);
    expect(modalSrc).toContain('export function calcularServicioVoluntario');
    expect(modalSrc).toContain('Facturado · {lit.consecutivo} ({lit.metodo_pago})');
    expect(modalSrc).toContain('ConfirmarCobroSubcuentaPayload');
  });
});

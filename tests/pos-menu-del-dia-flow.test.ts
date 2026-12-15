import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PosOrdenItem, ProductoVenta } from '@/components/pos/types';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import {
  buildMenuDiaComponentes,
  EN_MESA_VIRTUAL_PRODUCT,
  getMenuDelDiaItems,
  isUuidString,
  PARA_LLEVAR_VIRTUAL_PRODUCT,
  resolveMenuComponentProduct,
  SIN_PRINCIPIO_VIRTUAL_PRODUCT,
  SIN_SOPA_VIRTUAL_PRODUCT,
  sortAndGroupMenuDelDiaItems,
  type MenuDelDiaItemRole,
} from '@/lib/menuDelDiaClassifier';
import { enforceCols, formatThermalItemsBlock58 } from '@/lib/thermal58Layout';
import {
  createInitialMenuDelDiaFlowState,
  formatMenuDiaNote,
  resolvePrincipioTargetItem,
  shouldTriggerPrincipioModal,
  transitionAfterPickMenuProduct,
  transitionAfterPickPrincipioTag,
  useMenuDelDiaFlow,
  type AppendMenuDiaProductMeta,
  type ApplyMenuDiaSurchargePayload,
  type MenuDelDiaFlowState,
} from '@/hooks/pos/useMenuDelDiaFlow';

const SAMPLE_PRODUCTS: ProductoVenta[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    codigo: '101',
    nombre: 'Churrasco',
    categoria: 'PLATOS',
    precio_total: 20000,
    precio_neto: 20000,
    tarifa_impoconsumo: 8,
    paso_menu_dia: 'PROTEINA',
    requiere_comanda: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    codigo: '62',
    nombre: 'Porc principio',
    categoria: 'ACOMPAÑAMIENTOS',
    precio_total: 7500,
    precio_neto: 7500,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    codigo: '201',
    nombre: 'Frijoles',
    categoria: 'ACOMPAÑAMIENTOS',
    precio_total: 5000,
    precio_neto: 5000,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    codigo: '301',
    nombre: 'Sopa de pastas',
    categoria: 'SOPAS',
    precio_total: 5000,
    precio_neto: 5000,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  },
  {
    id: '55555555-5555-4555-8555-555555555555',
    codigo: '302',
    nombre: 'Sancocho domingo',
    categoria: 'SOPAS',
    precio_total: 6000,
    precio_neto: 6000,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    codigo: '901',
    nombre: 'Desechable Menú',
    categoria: 'DESECHABLES',
    precio_total: 1000,
    precio_neto: 1000,
    tarifa_impoconsumo: 0,
    requiere_comanda: false,
  },
];

function makeOrderItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: 'opt-item-1',
    orden_id: 'opt-ord-1',
    producto_id: SAMPLE_PRODUCTS[0].id,
    codigo_producto: '101',
    nombre_producto: 'Churrasco',
    categoria: 'PLATOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'Und',
    precio_unitario: 20000,
    subtotal: 20000,
    tarifa_impuesto: 8,
    notas_comanda: null,
    estado_comanda: 'PENDIENTE',
    ...overrides,
  };
}

function simulateFourStepMenu(params: {
  principioName: string;
  sopaOption: { nombre: string; recargo: number };
  paraLlevar: boolean;
}) {
  const orderItems: PosOrdenItem[] = [];
  const optimisticMap: Record<string, string> = {};
  const groupId = 'md-test-1';

  const appendReal = (prod: ProductoVenta, meta: AppendMenuDiaProductMeta): string => {
    const tempId = `temp-${orderItems.length + 1}`;
    const realId = `real-${orderItems.length + 1}`;
    optimisticMap[tempId] = realId;
    orderItems.push(
      makeOrderItem({
        id: tempId,
        producto_id: prod.id,
        codigo_producto: prod.codigo,
        nombre_producto: prod.nombre,
        categoria: prod.categoria,
        precio_unitario: prod.precio_total,
        subtotal: prod.precio_total,
        tarifa_impuesto: prod.tarifa_impoconsumo ?? 8,
        componentes_compuesto: buildMenuDiaComponentes(meta.menuGroupId, meta.menuRole),
      })
    );
    return tempId;
  };

  const applySurcharge = (payload: ApplyMenuDiaSurchargePayload) => {
    const resolvedId = payload.itemId ? optimisticMap[payload.itemId] || payload.itemId : null;
    const target = orderItems.find(
      (it) =>
        it.id === payload.itemId ||
        optimisticMap[it.id] === resolvedId ||
        (it.componentes_compuesto || []).some(
          (c) => c.grupo === 'MENU_ROL' && c.opcion === 'PROTEINA'
        )
    );
    if (target) {
      target.precio_unitario += payload.surcharge;
      target.subtotal = target.cantidad * target.precio_unitario;
    }
  };

  let state = createInitialMenuDelDiaFlowState();
  const protId = appendReal(SAMPLE_PRODUCTS[0], { menuGroupId: groupId, menuRole: 'PROTEINA' });
  state = transitionAfterPickMenuProduct(state, SAMPLE_PRODUCTS[0]);

  const princOpt = getMenuDelDiaItems(SAMPLE_PRODUCTS, state.step, '', {
    customPrincipioTags: ['Frijoles', 'Lentejas'],
  }).suggestions.find((p) => p.nombre === params.principioName)!;
  const princResolved = resolveMenuComponentProduct(princOpt, SAMPLE_PRODUCTS, 'PRINCIPIO');
  appendReal(princResolved, { menuGroupId: groupId, menuRole: 'PRINCIPIO' });
  state = transitionAfterPickMenuProduct(state, princOpt);

  const sopaOpt = getMenuDelDiaItems(SAMPLE_PRODUCTS, state.step, '', {
    customSopaOptions: [params.sopaOption],
  }).suggestions.find((p) => p.nombre === params.sopaOption.nombre)!;
  const sopaResolved = resolveMenuComponentProduct(sopaOpt, SAMPLE_PRODUCTS, 'SOPA');
  appendReal(sopaResolved, { menuGroupId: groupId, menuRole: 'SOPA' });
  if (params.sopaOption.recargo > 0) {
    applySurcharge({ itemId: protId, menuGroupId: groupId, surcharge: params.sopaOption.recargo });
  }
  state = transitionAfterPickMenuProduct(state, sopaOpt);

  if (params.paraLlevar) {
    const llevarResolved = resolveMenuComponentProduct(
      PARA_LLEVAR_VIRTUAL_PRODUCT,
      SAMPLE_PRODUCTS,
      'LLEVAR'
    );
    appendReal(llevarResolved, { menuGroupId: groupId, menuRole: 'LLEVAR' });
    state = transitionAfterPickMenuProduct(state, PARA_LLEVAR_VIRTUAL_PRODUCT);
  } else {
    state = transitionAfterPickMenuProduct(state, EN_MESA_VIRTUAL_PRODUCT);
  }

  return { orderItems, state, princResolved, sopaResolved };
}

describe('useMenuDelDiaFlow (4 pasos) + Ticket + Tirilla 58mm', () => {
  it('(a) Menú normal en mesa = $20.000 con 3 insumos reales (proteína $20.000, principio $0, sopa $0)', () => {
    const { orderItems, state, princResolved, sopaResolved } = simulateFourStepMenu({
      principioName: 'Frijoles',
      sopaOption: { nombre: 'Sopa de pastas', recargo: 0 },
      paraLlevar: false,
    });

    expect(state.step).toBe('PROTEINA');
    expect(orderItems).toHaveLength(3);
    expect(orderItems.map((i) => i.precio_unitario)).toEqual([20000, 0, 0]);
    expect(orderItems.reduce((acc, i) => acc + i.subtotal, 0)).toBe(20000);
    expect(princResolved.requiere_comanda).toBe(true);
    expect(sopaResolved.requiere_comanda).toBe(true);

    const tax = calcularDiscriminacionImpoconsumo({
      items: orderItems.map((it) => ({
        subtotal: it.subtotal,
        tarifaImpoconsumo: it.tarifa_impuesto,
      })),
    });
    expect(tax.totalFinal).toBe(20000);
    expect(tax.baseGravable8 + tax.impoconsumo8).toBe(20000);
    expect(tax.baseGravable8).toBe(18519);
    expect(tax.impoconsumo8).toBe(1481);
  });

  it('(b) Menú con Sancocho domingo en mesa = $21.000 (proteína absorbe +$1.000, sopa $0)', () => {
    const { orderItems } = simulateFourStepMenu({
      principioName: 'Frijoles',
      sopaOption: { nombre: 'Sancocho domingo', recargo: 1000 },
      paraLlevar: false,
    });

    expect(orderItems).toHaveLength(3);
    expect(orderItems[0].precio_unitario).toBe(21000);
    expect(orderItems[1].precio_unitario).toBe(0);
    expect(orderItems[2].precio_unitario).toBe(0);
    expect(orderItems.reduce((acc, i) => acc + i.subtotal, 0)).toBe(21000);

    const tax = calcularDiscriminacionImpoconsumo({
      items: orderItems.map((it) => ({
        subtotal: it.subtotal,
        tarifaImpoconsumo: it.tarifa_impuesto,
      })),
    });
    expect(tax.totalFinal).toBe(21000);
    expect(tax.baseGravable8).toBe(19444);
    expect(tax.impoconsumo8).toBe(1556);
  });

  it('(c) Menú con Sancocho domingo para llevar = $22.000 (desechable $1.000 con requiere_comanda = false)', () => {
    const { orderItems } = simulateFourStepMenu({
      principioName: 'Frijoles',
      sopaOption: { nombre: 'Sancocho domingo', recargo: 1000 },
      paraLlevar: true,
    });

    expect(orderItems).toHaveLength(4);
    expect(orderItems.map((i) => i.precio_unitario)).toEqual([21000, 0, 0, 1000]);
    expect(orderItems.reduce((acc, i) => acc + i.subtotal, 0)).toBe(22000);

    const desechableProd = resolveMenuComponentProduct(
      PARA_LLEVAR_VIRTUAL_PRODUCT,
      SAMPLE_PRODUCTS,
      'LLEVAR'
    );
    expect(desechableProd.categoria).toBe('DESECHABLES');
    expect(desechableProd.requiere_comanda).toBe(false);

    const tax = calcularDiscriminacionImpoconsumo({
      items: orderItems.map((it) => ({
        subtotal: it.subtotal,
        tarifaImpoconsumo: it.tarifa_impuesto,
      })),
    });
    expect(tax.totalFinal).toBe(22000);
    expect(tax.totalGravado8).toBe(21000);
    expect(tax.excluido0).toBe(1000);
    expect(tax.baseGravable8 + tax.impoconsumo8 + tax.excluido0).toBe(22000);
  });

  it('(c-bis) Principio con mayor valor a la proteína (ej. +$2.000) + Sopa con recargo (+$1.000) se acumulan en la proteína', () => {
    const orderItems: PosOrdenItem[] = [];
    const groupId = 'md-princ-recargo';

    const princOpts = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', '', {
      customPrincipioOptions: [
        { nombre: 'Frijoles especiales', recargo: 2000, producto_id: null },
      ],
    }).suggestions;
    const princ = princOpts.find((p) => p.nombre === 'Frijoles especiales')!;
    expect(princ.precio_total).toBe(0);
    expect(princ.recargo_menu_dia).toBe(2000);

    const prot = makeOrderItem({
      id: 'prot-rec',
      precio_unitario: 20000,
      subtotal: 20000,
      componentes_compuesto: buildMenuDiaComponentes(groupId, 'PROTEINA'),
    });
    orderItems.push(prot);
    // Simula recargo en Paso 2 (Principio) + recargo en Paso 3 (Sopa)
    prot.precio_unitario += princ.recargo_menu_dia ?? 0;
    prot.precio_unitario += 1000;
    prot.subtotal = prot.precio_unitario;

    expect(prot.precio_unitario).toBe(23000);
    expect(prot.subtotal).toBe(23000);
  });

  it('(d) TAG MENÚ DEL DÍA en agrupación y tirilla 58mm omitiendo valores $0 del menú', () => {
    const { orderItems } = simulateFourStepMenu({
      principioName: 'Frijoles',
      sopaOption: { nombre: 'Sancocho domingo', recargo: 1000 },
      paraLlevar: true,
    });

    // Desordenamos para validar que el agrupador restaura PROTEINA -> PRINCIPIO -> SOPA -> LLEVAR
    const shuffled = [orderItems[2], orderItems[3], orderItems[0], orderItems[1]];
    const grouped = sortAndGroupMenuDelDiaItems(shuffled);
    expect(grouped.map((g) => g.menuRole)).toEqual(['PROTEINA', 'PRINCIPIO', 'SOPA', 'LLEVAR']);
    expect(grouped[0].isGroupHeader).toBe(true);
    expect(grouped[1].isGroupHeader).toBe(false);

    const lines = formatThermalItemsBlock58(
      grouped.map((g) => ({
        cantidad: g.item.cantidad,
        nombre: g.item.nombre_producto,
        subtotal: g.item.subtotal,
        componentesCompuesto: g.item.componentes_compuesto,
      })),
      32,
      { isComanda: false }
    );

    expect(lines[0]).toBe('[MENÚ DEL DÍA]');
    const joined = enforceCols(lines, 32);
    expect(joined).toContain('Churrasco');
    expect(joined).toContain('$21.000');
    expect(joined).toContain('Frijoles');
    expect(joined).toContain('Sancocho domingo');
    expect(joined).toContain('Desechable Menú');
    expect(joined).toContain('$1.000');
    // Regla explícita: líneas $0 del Menú del Día NO imprimen "$0" en la tirilla
    expect(joined).not.toContain('$0');
    for (const ln of lines) {
      expect(ln.length).toBeLessThanOrEqual(32);
    }
  });

  it('preserva Porc principio ($7.500) fuera del panel y helpers de notas/principio', () => {
    const step2Items = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', '', {
      customPrincipioTags: ['Frijoles', 'Lentejas'],
    });
    expect(step2Items.suggestions.some((p) => p.codigo === '62')).toBe(false);

    const porcPrincipio = SAMPLE_PRODUCTS[1];
    expect(shouldTriggerPrincipioModal(porcPrincipio, undefined)).toBe(true);
    expect(shouldTriggerPrincipioModal(porcPrincipio, { viaMenuDiaPanel: false })).toBe(true);
    expect(shouldTriggerPrincipioModal(porcPrincipio, { viaMenuDiaPanel: true })).toBe(false);
    expect(shouldTriggerPrincipioModal(porcPrincipio, { notas_comanda: 'Principio: Frijoles' })).toBe(false);

    expect(formatMenuDiaNote(null, 'Sin Principio')).toBe('Sin Principio');
    expect(formatMenuDiaNote('Sin Principio', 'sin principio')).toBe('Sin Principio');

    const target = resolvePrincipioTargetItem([
      makeOrderItem({ id: 'it-1', nombre_producto: 'Churrasco' }),
      makeOrderItem({ id: 'it-2', nombre_producto: 'Porc principio', codigo_producto: '62' }),
    ]);
    expect(target?.id).toBe('it-2');

    let st: MenuDelDiaFlowState = { ...createInitialMenuDelDiaFlowState(), step: 'PRINCIPIO' };
    st = transitionAfterPickPrincipioTag(st, 'Sin Principio');
    expect(st.step).toBe('SOPA');
    expect(SIN_PRINCIPIO_VIRTUAL_PRODUCT.precio_total).toBe(0);
    expect(SIN_SOPA_VIRTUAL_PRODUCT.precio_total).toBe(0);
  });

  it('renders hook initial state and menuDiaFlatItems cleanly in React', () => {
    let capturedStep = '';
    let capturedFlatNames: string[] = [];

    function Harness() {
      const flow = useMenuDelDiaFlow({
        productos: SAMPLE_PRODUCTS,
        captureInput: '',
        opcionesPrincipioMenu: ['Frijoles', 'Lentejas'],
        opcionesSopaMenu: [{ nombre: 'Sancocho domingo', recargo: 1000 }],
        itemsActivos: [],
        ordenActivaId: undefined,
        onAppendMenuProduct: vi.fn(),
        onAddSurchargeToMenuProteina: vi.fn(),
        onAppendNoteToItem: vi.fn(),
        onClearCaptureAndFocus: vi.fn(),
        onFocusCapture: vi.fn(),
      });
      capturedStep = flow.menuDiaStep;
      capturedFlatNames = flow.menuDiaFlatItems.map((p) => p.nombre);
      return React.createElement('div', null, flow.menuDiaStep);
    }

    const html = renderToStaticMarkup(React.createElement(Harness));
    expect(html).toContain('PROTEINA');
    expect(capturedStep).toBe('PROTEINA');
    expect(capturedFlatNames).toContain('Churrasco');
  });

  it('sanitizes non-UUID virtual product IDs to null and enforces idempotent surcharge with 8%/0% tax', () => {
    expect(isUuidString('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuidString('__PRINCIPIO_TAG__Frijoles')).toBe(false);
    expect(isUuidString(SIN_PRINCIPIO_VIRTUAL_PRODUCT.id)).toBe(false);
    expect(isUuidString(SIN_SOPA_VIRTUAL_PRODUCT.id)).toBe(false);

    const safeProductoId = (rawId?: string | null) => (isUuidString(rawId) ? rawId : null);
    expect(safeProductoId('__SOPA_TAG__Sancocho')).toBeNull();
    expect(safeProductoId('11111111-1111-4111-8111-111111111111')).toBe(
      '11111111-1111-4111-8111-111111111111'
    );

    const applyIdempotentSurcharge = (
      item: PosOrdenItem,
      recargo: number,
      surchargeKey: string
    ): { item: PosOrdenItem; deduplicated: boolean } => {
      const comps = Array.isArray(item.componentes_compuesto) ? item.componentes_compuesto : [];
      if (comps.some((c) => c.grupo === 'RECARGO_APLICADO' && c.opcion === surchargeKey)) {
        return { item, deduplicated: true };
      }
      const nextPrecio = Math.max(0, Math.round(Number(item.precio_unitario || 0)) + recargo);
      const nextSub = Math.round(Math.max(0.01, Number(item.cantidad || 1)) * nextPrecio);
      const tarifa = Number(item.tarifa_impuesto ?? 8);
      const nextImp =
        tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;
      return {
        deduplicated: false,
        item: {
          ...item,
          precio_unitario: nextPrecio,
          subtotal: nextSub,
          impuesto_valor: nextImp,
          componentes_compuesto: [...comps, { grupo: 'RECARGO_APLICADO', opcion: surchargeKey }],
        },
      };
    };

    const base8 = makeOrderItem({
      id: 'it-prot-8',
      precio_unitario: 20000,
      subtotal: 20000,
      tarifa_impuesto: 8,
      componentes_compuesto: buildMenuDiaComponentes('mg-1', 'PROTEINA'),
    });
    const first8 = applyIdempotentSurcharge(base8, 2000, 'mg-1:2000');
    expect(first8.deduplicated).toBe(false);
    expect(first8.item.precio_unitario).toBe(22000);
    expect(first8.item.impuesto_valor).toBe(22000 - Math.round(22000 / 1.08));

    const retry8 = applyIdempotentSurcharge(first8.item, 2000, 'mg-1:2000');
    expect(retry8.deduplicated).toBe(true);
    expect(retry8.item.precio_unitario).toBe(22000);

    const base0 = makeOrderItem({
      id: 'it-prot-0',
      precio_unitario: 20000,
      subtotal: 20000,
      tarifa_impuesto: 0,
      componentes_compuesto: buildMenuDiaComponentes('mg-2', 'PROTEINA'),
    });
    const first0 = applyIdempotentSurcharge(base0, 1000, 'mg-2:1000');
    expect(first0.item.precio_unitario).toBe(21000);
    expect(first0.item.impuesto_valor).toBe(0);
  });
});

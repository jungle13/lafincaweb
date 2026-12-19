import { describe, expect, it } from 'vitest';
import {
  buildMenuDiaComponentes,
  doesItemRequireKitchenComanda,
} from '@/lib/menuDelDiaClassifier';
import {
  findIncompletePendingGroupInstances,
  formatGroupSelectionsNote,
  promoteIncompleteGroupInstancesToComplete,
  serializeGroupInstanceComponentes,
  type GroupInstanceMeta,
  type GroupSelectionEntry,
} from '@/lib/posGroupComposerEngine';
import {
  buildComandaIdempotencyKey,
  getConfirmSendItemDisplay,
  shouldAcceptComandaConfirm,
} from '@/components/pos/PosConfirmSendComandaModal';
import type { PosOrdenItem, ProductoVenta } from '@/components/pos/types';

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: overrides.id ?? 'item-1',
    orden_id: overrides.orden_id ?? 'ord-1',
    producto_id: overrides.producto_id ?? 'prod-1',
    codigo_producto: overrides.codigo_producto ?? '01',
    nombre_producto: overrides.nombre_producto ?? 'Bandeja Especial',
    categoria: overrides.categoria ?? 'PLATOS FUERTES',
    estacion_comanda: overrides.estacion_comanda ?? 'COCINA_PARRILLA',
    cantidad: overrides.cantidad ?? 1,
    unidad: overrides.unidad ?? 'UND',
    precio_unitario: overrides.precio_unitario ?? 20000,
    subtotal: overrides.subtotal ?? 20000,
    estado_comanda: overrides.estado_comanda ?? 'PENDIENTE',
    notas_comanda: overrides.notas_comanda ?? null,
    ...overrides,
  };
}

describe('WP-03 · doesItemRequireKitchenComanda', () => {
  const productos: Array<Pick<ProductoVenta, 'id' | 'requiere_comanda'>> = [
    { id: 'prod-plato', requiere_comanda: true },
    { id: 'prod-bebida', requiere_comanda: false },
    { id: 'prod-bebida-caliente', requiere_comanda: true },
    { id: 'prod-sin-flag', requiere_comanda: undefined },
  ];
  const categorias = [
    { nombre: 'PLATOS FUERTES', requiere_comanda: true },
    { nombre: 'BEBIDAS', requiere_comanda: false },
    { nombre: 'POSTRES', requiere_comanda: true },
  ];

  it('incluye platos comandables y excluye bebidas, desechables e insumos', () => {
    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-plato', categoria: 'PLATOS FUERTES' }),
        productos,
        categorias
      )
    ).toBe(true);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-bebida', categoria: 'BEBIDAS' }),
        productos,
        categorias
      )
    ).toBe(false);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-sin-flag', categoria: 'DESECHABLES' }),
        productos,
        categorias
      )
    ).toBe(false);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-sin-flag', categoria: 'INSUMOS' }),
        productos,
        categorias
      )
    ).toBe(false);
  });

  it('prioriza flag del producto sobre categoría y categoría sobre fallback', () => {
    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-bebida-caliente', categoria: 'BEBIDAS' }),
        productos,
        categorias
      )
    ).toBe(true);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: 'prod-sin-flag', categoria: 'POSTRES' }),
        productos,
        categorias
      )
    ).toBe(true);

    // Fallback sin catálogo ni categorías (p. ej. Comandero offline)
    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: null, categoria: 'BEBIDAS' })
      )
    ).toBe(false);
    expect(
      doesItemRequireKitchenComanda(
        makeItem({ producto_id: null, categoria: 'CARNES' })
      )
    ).toBe(true);
  });

  it('excluye MENU_ROL LLEVAR y siempre incluye PRINCIPIO y SOPA', () => {
    expect(
      doesItemRequireKitchenComanda(
        makeItem({
          producto_id: 'prod-plato',
          categoria: 'DESECHABLES',
          componentes_compuesto: buildMenuDiaComponentes('grp-1', 'LLEVAR'),
        }),
        productos,
        categorias
      )
    ).toBe(false);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({
          producto_id: 'prod-bebida',
          categoria: 'BEBIDAS',
          componentes_compuesto: buildMenuDiaComponentes('grp-1', 'PRINCIPIO'),
        }),
        productos,
        categorias
      )
    ).toBe(true);

    expect(
      doesItemRequireKitchenComanda(
        makeItem({
          producto_id: 'prod-bebida',
          categoria: 'BEBIDAS',
          componentes_compuesto: buildMenuDiaComponentes('grp-1', 'SOPA'),
        }),
        productos,
        categorias
      )
    ).toBe(true);
  });
});

describe('WP-03 · PosConfirmSendComandaModal helpers', () => {
  it('renderiza chips limpios desde componentes_compuesto sin repetir tags [Grupo: Opción] en la nota manual', () => {
    const meta: GroupInstanceMeta = {
      group_instance_id: 'inst-1',
      parent_producto_id: 'menu-dia',
      parent_nombre: 'Menú del Día',
      es_grupo_menu_dia: true,
      modo_precio: 'PRECIO_OPCION_PRINCIPAL',
      status: 'COMPLETO',
    };
    const selections: GroupSelectionEntry[] = [
      {
        grupo_id: 'g-1',
        grupo_nombre: 'Proteína',
        grupo_orden: 1,
        opcion_id: 'o-1',
        opcion_nombre: 'Pechuga',
        codigo_rapido: 'P1',
        producto_ref_id: null,
        precio_base_opcion: 20000,
        recargo_precio: 0,
      },
      {
        grupo_id: 'g-2',
        grupo_nombre: 'Principio',
        grupo_orden: 2,
        opcion_id: 'o-2',
        opcion_nombre: 'Frijoles',
        codigo_rapido: 'F1',
        producto_ref_id: null,
        precio_base_opcion: 0,
        recargo_precio: 0,
      },
    ];
    const item = makeItem({
      componentes_compuesto: serializeGroupInstanceComponentes(meta, selections),
      notas_comanda: formatGroupSelectionsNote(selections, 'Sin cebolla'),
    });

    const display = getConfirmSendItemDisplay(item);
    expect(display.chips).toEqual([
      { grupo: 'Proteína', opcion: 'Pechuga' },
      { grupo: 'Principio', opcion: 'Frijoles' },
    ]);
    expect(display.manualNote).toBe('Sin cebolla');
    expect(display.manualNote).not.toContain('Proteína:');
    expect(display.manualNote).not.toContain('Principio:');
  });

  it('devuelve nota manual vacía cuando solo había tags automáticos de grupo', () => {
    const meta: GroupInstanceMeta = {
      group_instance_id: 'inst-2',
      parent_producto_id: 'menu-dia',
      parent_nombre: 'Menú del Día',
      es_grupo_menu_dia: true,
      modo_precio: 'PRECIO_OPCION_PRINCIPAL',
      status: 'COMPLETO',
    };
    const selections: GroupSelectionEntry[] = [
      {
        grupo_id: 'g-1',
        grupo_nombre: 'Proteína',
        grupo_orden: 1,
        opcion_id: 'o-1',
        opcion_nombre: 'Carne asada',
        codigo_rapido: 'C1',
        producto_ref_id: null,
        precio_base_opcion: 20000,
        recargo_precio: 0,
      },
    ];
    const item = makeItem({
      componentes_compuesto: serializeGroupInstanceComponentes(meta, selections),
      notas_comanda: formatGroupSelectionsNote(selections, ''),
    });

    const display = getConfirmSendItemDisplay(item);
    expect(display.chips).toEqual([{ grupo: 'Proteína', opcion: 'Carne asada' }]);
    expect(display.manualNote).toBe('');
  });

  it('integra y promueve ítems EN_CONSTRUCCION en un solo paso sin perder selecciones ni nota manual', () => {
    const parentProd: ProductoVenta = {
      id: 'menu-dia',
      codigo: 'MD',
      nombre: 'Menú del Día',
      categoria: 'PLATOS FUERTES',
      precio_total: 20000,
      precio_neto: 20000,
      es_compuesto: true,
      grupos_compuesto: [
        {
          id: 'g-1',
          producto_id: 'menu-dia',
          nombre: 'Proteína',
          orden: 1,
          obligatorio: true,
          min_selecciones: 1,
          max_selecciones: 1,
          opciones: [],
        },
        {
          id: 'g-2',
          producto_id: 'menu-dia',
          nombre: 'Principio',
          orden: 2,
          obligatorio: true,
          min_selecciones: 1,
          max_selecciones: 1,
          opciones: [],
        },
      ],
    };
    const incompleteMeta: GroupInstanceMeta = {
      group_instance_id: 'inst-inc-1',
      parent_producto_id: 'menu-dia',
      parent_nombre: 'Menú del Día',
      es_grupo_menu_dia: true,
      modo_precio: 'PRECIO_OPCION_PRINCIPAL',
      status: 'EN_CONSTRUCCION',
    };
    const partialSelections: GroupSelectionEntry[] = [
      {
        grupo_id: 'g-1',
        grupo_nombre: 'Proteína',
        grupo_orden: 1,
        opcion_id: 'o-1',
        opcion_nombre: 'Lomo de cerdo',
        codigo_rapido: 'L1',
        producto_ref_id: null,
        precio_base_opcion: 20000,
        recargo_precio: 0,
      },
    ];
    const incompleteItem = makeItem({
      id: 'item-inc',
      producto_id: 'menu-dia',
      componentes_compuesto: serializeGroupInstanceComponentes(incompleteMeta, partialSelections),
      notas_comanda: formatGroupSelectionsNote(partialSelections, 'Bien cocido'),
    });

    const catalogById = new Map<string, ProductoVenta>([['menu-dia', parentProd]]);
    const found = findIncompletePendingGroupInstances([incompleteItem], catalogById);
    expect(found).toHaveLength(1);
    expect(found[0].missingGroupNames).toEqual(['Principio']);

    const promoted = promoteIncompleteGroupInstancesToComplete([incompleteItem]);
    expect(promoted).toHaveLength(1);
    expect(promoted[0].item_id).toBe('item-inc');
    const promotedItem = makeItem({
      ...incompleteItem,
      componentes_compuesto: promoted[0].componentes_compuesto,
    });
    expect(findIncompletePendingGroupInstances([promotedItem], catalogById)).toHaveLength(0);
    const display = getConfirmSendItemDisplay(promotedItem);
    expect(display.chips).toEqual([{ grupo: 'Proteína', opcion: 'Lomo de cerdo' }]);
    expect(display.manualNote).toBe('Bien cocido');
  });

  it('genera idempotencyKey estable y bloquea doble envío mientras isSubmitting o clave repetida', () => {
    const key = buildComandaIdempotencyKey('ord-42', 1734567890123);
    expect(key).toBe('cmd-ord-42-1734567890123');

    // Primer envío válido
    expect(
      shouldAcceptComandaConfirm({
        isSubmitting: false,
        idempotencyKey: key,
        lastSubmittedKey: null,
        pendingCount: 2,
      })
    ).toBe(true);

    // Bloqueado si ya se envió con la misma clave (doble clic / Enter repetido en mismo tick)
    expect(
      shouldAcceptComandaConfirm({
        isSubmitting: false,
        idempotencyKey: key,
        lastSubmittedKey: key,
        pendingCount: 2,
      })
    ).toBe(false);

    // Bloqueado mientras está enviando
    expect(
      shouldAcceptComandaConfirm({
        isSubmitting: true,
        idempotencyKey: key,
        lastSubmittedKey: null,
        pendingCount: 2,
      })
    ).toBe(false);

    // Bloqueado si no hay ítems pendientes
    expect(
      shouldAcceptComandaConfirm({
        isSubmitting: false,
        idempotencyKey: key,
        lastSubmittedKey: null,
        pendingCount: 0,
      })
    ).toBe(false);
  });
});

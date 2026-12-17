import { describe, expect, it } from 'vitest';
import {
  applyComposerBatchEnqueue,
  applyComposerOptionPick,
  canConsolidatePendingItems,
  createInitialGroupComposerState,
  deserializeGroupInstanceFromItem,
  findIncompletePendingGroupInstances,
  focusGroupInstanceFromTicket,
  parseSearchShortcut,
  promoteIncompleteGroupInstancesToComplete,
  selectComposerCategoryStep,
  type ComposerGeneratedItemPayload,
  type GroupComposerState,
  type PosOrdenItem,
  type PosProductoGrupo,
  type PosProductoGrupoOpcion,
  type ProductoVenta,
} from '@/lib/posGroupComposerEngine';

const BANDEJA_PROTEINAS_17 = [
  'Hígado en Bisteck',
  'Lomo asado',
  'Carne molida',
  'Chicharrón',
  'Costilla',
  'Costilla de res sudada',
  'Morrillo encebollado',
  'Pescado sudado',
  'Pescado frito',
  'Pollo apanado',
  'Chuleta de pescado',
  'Filete de pollo en salsa de cilantro',
  'Carne de res a la criolla',
  'Lomo de cerdo encebollado',
  'Carne desmechada',
  'Sobrebarriga a la criolla',
  'Pollo en salsa de Champiñones',
];

function makeCatalog() {
  const chuleta: ProductoVenta = {
    id: '7c0bc5d4-1de3-4cc3-ae8a-d1704c4d4306',
    codigo: '14',
    nombre: 'Chuleta de cerdo',
    categoria: 'PLATOS',
    precio_total: 20000,
    precio_neto: 18519,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  };

  const bistecHigado: ProductoVenta = {
    id: 'prod-bistec-higado',
    codigo: '15',
    nombre: 'Hígado en Bisteck',
    categoria: 'PLATOS',
    precio_total: 20000,
    precio_neto: 18519,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
  };

  const promo2x1: ProductoVenta = {
    id: 'prod-2x1',
    codigo: '2x1',
    nombre: 'Promo Limonada 2x1',
    categoria: 'BEBIDAS',
    precio_total: 9000,
    precio_neto: 8333,
    tarifa_impoconsumo: 8,
    requiere_comanda: false,
  };

  const grpProteina: PosProductoGrupo = {
    id: 'grp-menu-proteina',
    producto_id: 'prod-menu-dia',
    nombre: 'PROTEÍNA',
    orden: 1,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    es_paso_precio_principal: true,
    opciones: [
      {
        id: 'opt-chuleta',
        grupo_id: 'grp-menu-proteina',
        producto_ref_id: chuleta.id,
        nombre: 'Chuleta de cerdo',
        codigo_rapido: '14',
        precio_adicional: 0,
        disponible: true,
        orden: 1,
      },
      {
        id: 'opt-higado',
        grupo_id: 'grp-menu-proteina',
        producto_ref_id: bistecHigado.id,
        nombre: 'Hígado en Bisteck',
        codigo_rapido: '15',
        precio_adicional: 0,
        disponible: true,
        orden: 2,
      },
    ],
  };

  const grpPrincipio: PosProductoGrupo = {
    id: 'grp-menu-principio',
    producto_id: 'prod-menu-dia',
    nombre: 'PRINCIPIO',
    orden: 2,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    es_paso_precio_principal: false,
    opciones: [
      {
        id: 'opt-frijoles',
        grupo_id: 'grp-menu-principio',
        nombre: 'Fríjoles',
        codigo_rapido: null,
        precio_adicional: 0,
        disponible: true,
        orden: 1,
      },
      {
        id: 'opt-sin-principio',
        grupo_id: 'grp-menu-principio',
        nombre: 'Sin Principio',
        codigo_rapido: '00',
        precio_adicional: 0,
        disponible: true,
        orden: 2,
      },
    ],
  };

  const grpSopa: PosProductoGrupo = {
    id: 'grp-menu-sopa',
    producto_id: 'prod-menu-dia',
    nombre: 'SOPA',
    orden: 3,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    es_paso_precio_principal: false,
    opciones: [
      {
        id: 'opt-sopa-pastas',
        grupo_id: 'grp-menu-sopa',
        nombre: 'Sopa de pastas',
        codigo_rapido: null,
        precio_adicional: 0,
        disponible: true,
        orden: 1,
      },
      {
        id: 'opt-sancocho-domingo',
        grupo_id: 'grp-menu-sopa',
        nombre: 'Sancocho domingo',
        codigo_rapido: null,
        precio_adicional: 1000,
        disponible: true,
        orden: 2,
      },
    ],
  };

  const grpLlevar: PosProductoGrupo = {
    id: 'grp-menu-llevar',
    producto_id: 'prod-menu-dia',
    nombre: 'LLEVAR / DESECHABLE',
    orden: 4,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    es_paso_precio_principal: false,
    opciones: [
      {
        id: 'opt-en-mesa',
        grupo_id: 'grp-menu-llevar',
        nombre: 'En mesa',
        codigo_rapido: '00',
        precio_adicional: 0,
        disponible: true,
        orden: 1,
      },
      {
        id: 'opt-desechable',
        grupo_id: 'grp-menu-llevar',
        nombre: 'Desechable (Para llevar)',
        codigo_rapido: 'DES',
        precio_adicional: 1000,
        disponible: true,
        orden: 2,
      },
    ],
  };

  const menuDelDia: ProductoVenta = {
    id: 'prod-menu-dia',
    codigo: 'MENU-DIA',
    nombre: 'MENÚ DEL DÍA',
    categoria: 'PLATOS',
    precio_total: 20000,
    precio_neto: 18519,
    tarifa_impoconsumo: 8,
    es_compuesto: true,
    es_grupo_menu_dia: true,
    modo_precio: 'PRECIO_OPCION_PRINCIPAL',
    grupos_compuesto: [grpProteina, grpPrincipio, grpSopa, grpLlevar],
  };

  const bandejaProteinasOpciones: PosProductoGrupoOpcion[] = BANDEJA_PROTEINAS_17.map(
    (nombre, idx) => ({
      id: `opt-bandeja-${idx + 1}`,
      grupo_id: 'grp-bandeja-proteinas',
      nombre,
      codigo_rapido: null,
      precio_adicional: 0,
      disponible: true,
      orden: idx + 1,
    }),
  );

  const bandejaSola: ProductoVenta = {
    id: '9bc2142b-3c7f-4cc3-9e17-13f82d1b0261',
    codigo: '104',
    nombre: 'Bandeja sola',
    categoria: 'PLATOS',
    precio_total: 17000,
    precio_neto: 15741,
    tarifa_impoconsumo: 8,
    es_compuesto: true,
    es_grupo_menu_dia: false,
    modo_precio: 'PRECIO_PLATO_BASE',
    grupos_compuesto: [
      {
        id: 'grp-bandeja-proteinas',
        producto_id: '9bc2142b-3c7f-4cc3-9e17-13f82d1b0261',
        nombre: 'PROTEÍNAS',
        orden: 1,
        obligatorio: true,
        min_selecciones: 1,
        max_selecciones: 1,
        es_paso_precio_principal: false,
        opciones: bandejaProteinasOpciones,
      },
    ],
  };

  const catalog = [menuDelDia, bandejaSola, chuleta, bistecHigado, promo2x1];
  const catalogById = new Map(catalog.map((p) => [p.id, p]));

  return {
    catalog,
    catalogById,
    menuDelDia,
    bandejaSola,
    chuleta,
    bistecHigado,
    promo2x1,
    grpProteina,
    grpPrincipio,
    grpSopa,
    grpLlevar,
  };
}

function toOrderItem(
  id: string,
  payload: ComposerGeneratedItemPayload,
  estado_comanda: PosOrdenItem['estado_comanda'] = 'PENDIENTE',
): PosOrdenItem {
  return {
    id,
    orden_id: 'ord-1',
    producto_id: payload.producto_id,
    codigo_producto: payload.codigo_producto,
    nombre_producto: payload.nombre_producto,
    categoria: 'PLATOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: payload.cantidad,
    unidad: 'UN',
    precio_unitario: payload.precio_unitario,
    subtotal: payload.precio_unitario * payload.cantidad,
    tarifa_impuesto: payload.tarifa_impuesto,
    impuesto_valor: 0,
    notas_comanda: payload.notas_comanda,
    componentes_compuesto: payload.componentes_compuesto,
    estado_comanda,
  };
}

describe('posGroupComposerEngine (WP-02)', () => {
  it('1. Bloqueo Cero Huérfanos: rechaza avanzar a PRINCIPIO/SOPA/LLEVAR sin proteína activa', () => {
    const { menuDelDia, grpPrincipio, grpSopa, grpProteina, catalogById } = makeCatalog();
    const state: GroupComposerState = {
      ...createInitialGroupComposerState('MENU_DEL_DIA'),
      activeGroupProductId: menuDelDia.id,
      activeCategoryId: grpProteina.id,
    };

    const stepAttempt = selectComposerCategoryStep(state, menuDelDia, grpPrincipio.id, []);
    expect(stepAttempt.allowed).toBe(false);
    expect(stepAttempt.reason).toBe('Elige primero la Proteína para iniciar el Menú del Día');
    expect(stepAttempt.nextState.activeCategoryId).toBe(grpProteina.id);

    const pickAttempt = applyComposerOptionPick({
      state,
      parent: menuDelDia,
      grupo: grpSopa,
      opcion: grpSopa.opciones[0],
      items: [],
      catalogById,
    });
    expect(pickAttempt.mutation.type).toBe('NONE');
    expect(pickAttempt.rejectedReason).toBe('Elige primero la Proteína para iniciar el Menú del Día');
  });

  it('2 & 3. Inicio normal de MENÚ DEL DÍA y retroceso en EN_CONSTRUCCION (edita, NO duplica, recalcula $21.000 -> $20.000)', () => {
    const { menuDelDia, grpProteina, grpPrincipio, grpSopa, catalogById } = makeCatalog();
    let seq = 0;
    const genId = () => `inst-${++seq}`;

    const initialState: GroupComposerState = {
      ...createInitialGroupComposerState('MENU_DEL_DIA'),
      activeGroupProductId: menuDelDia.id,
      activeCategoryId: grpProteina.id,
    };

    const step1 = applyComposerOptionPick({
      state: initialState,
      parent: menuDelDia,
      grupo: grpProteina,
      opcion: grpProteina.opciones[0], // Chuleta $20k
      items: [],
      catalogById,
      generateInstanceId: genId,
    });

    expect(step1.mutation.type).toBe('INSERT_ITEMS');
    if (step1.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');
    expect(step1.nextState.activeGroupInstanceId).toBe('inst-1');
    expect(step1.nextState.queueInstanceIds).toEqual(['inst-1']);
    expect(step1.nextState.activeCategoryId).toBe(grpPrincipio.id);

    let items: PosOrdenItem[] = [toOrderItem('opt-uuid-1', step1.mutation.items[0])];

    // Selecciona Sancocho domingo (+$1.000) -> $21.000
    const stepSopaSancocho = applyComposerOptionPick({
      state: step1.nextState,
      parent: menuDelDia,
      grupo: grpSopa,
      opcion: grpSopa.opciones[1],
      items,
      catalogById,
    });
    expect(stepSopaSancocho.mutation.type).toBe('UPDATE_ITEM');
    if (stepSopaSancocho.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    expect(stepSopaSancocho.mutation.payload.precio_unitario).toBe(21000);
    items = [toOrderItem('real-uuid-1', stepSopaSancocho.mutation.payload)];

    // Retroceso manual al paso 1 PROTEÍNA (flag camelCase manualBacktrackActive)
    const backToProt = selectComposerCategoryStep(
      stepSopaSancocho.nextState,
      menuDelDia,
      grpProteina.id,
      items,
    );
    expect(backToProt.allowed).toBe(true);
    expect(backToProt.nextState.manualBacktrackActive).toBe(true);
    expect(backToProt.nextState.activeGroupInstanceId).toBe('inst-1');

    // Cambia a Hígado en Bisteck ($20k)
    const replaceProt = applyComposerOptionPick({
      state: backToProt.nextState,
      parent: menuDelDia,
      grupo: grpProteina,
      opcion: grpProteina.opciones[1],
      items,
      catalogById,
    });
    expect(replaceProt.mutation.type).toBe('UPDATE_ITEM');
    if (replaceProt.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    expect(replaceProt.mutation.payload.nombre_producto).toBe('Hígado en Bisteck');
    expect(replaceProt.mutation.payload.precio_unitario).toBe(21000);
    expect(items.length).toBe(1);
    items = [toOrderItem('real-uuid-1', replaceProt.mutation.payload)];

    // Retroceso a SOPA y cambia Sancocho domingo (+$1k) -> Sopa de pastas ($0)
    const backToSopa = selectComposerCategoryStep(
      replaceProt.nextState,
      menuDelDia,
      grpSopa.id,
      items,
    );
    expect(backToSopa.nextState.manualBacktrackActive).toBe(true);

    const replaceSopa = applyComposerOptionPick({
      state: backToSopa.nextState,
      parent: menuDelDia,
      grupo: grpSopa,
      opcion: grpSopa.opciones[0], // Sopa de pastas $0
      items,
      catalogById,
    });
    expect(replaceSopa.mutation.type).toBe('UPDATE_ITEM');
    if (replaceSopa.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    expect(replaceSopa.mutation.payload.precio_unitario).toBe(20000);
    expect(replaceSopa.mutation.payload.group_instance_id).toBe('inst-1');
  });

  it('4 & 5. Atajo 14x2 encola 2 instancias, avanza inst1 -> inst2 y al cerrar inst2 vuelve a Paso 1 con activeGroupInstanceId = null', () => {
    const { menuDelDia, grpProteina, grpPrincipio, grpSopa, grpLlevar, catalogById } = makeCatalog();
    let seq = 0;
    const genId = () => `inst-${++seq}`;

    const batch = applyComposerBatchEnqueue({
      state: createInitialGroupComposerState('MENU_DEL_DIA'),
      parent: menuDelDia,
      qty: 2,
      initialSelection: { grupo: grpProteina, opcion: grpProteina.opciones[0] },
      catalogById,
      generateInstanceId: genId,
    });

    expect(batch.mutation.type).toBe('INSERT_ITEMS');
    if (batch.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');
    expect(batch.mutation.items).toHaveLength(2);
    expect(batch.nextState.queueInstanceIds).toEqual(['inst-1', 'inst-2']);
    expect(batch.nextState.activeGroupInstanceId).toBe('inst-1');
    expect(batch.nextState.activeCategoryId).toBe(grpPrincipio.id);

    let items: PosOrdenItem[] = [
      toOrderItem('row-1', batch.mutation.items[0]),
      toOrderItem('row-2', batch.mutation.items[1]),
    ];

    // Completa inst-1: PRINCIPIO -> SOPA -> LLEVAR
    const p1 = applyComposerOptionPick({
      state: batch.nextState,
      parent: menuDelDia,
      grupo: grpPrincipio,
      opcion: grpPrincipio.opciones[0],
      items,
      catalogById,
    });
    if (p1.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    items[0] = toOrderItem('row-1', p1.mutation.payload);

    const s1 = applyComposerOptionPick({
      state: p1.nextState,
      parent: menuDelDia,
      grupo: grpSopa,
      opcion: grpSopa.opciones[0],
      items,
      catalogById,
    });
    if (s1.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    items[0] = toOrderItem('row-1', s1.mutation.payload);

    const l1 = applyComposerOptionPick({
      state: s1.nextState,
      parent: menuDelDia,
      grupo: grpLlevar,
      opcion: grpLlevar.opciones[0],
      items,
      catalogById,
    });
    if (l1.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    items[0] = toOrderItem('row-1', l1.mutation.payload);

    // Salto automático a inst-2 en PRINCIPIO
    expect(l1.nextState.activeGroupInstanceId).toBe('inst-2');
    expect(l1.nextState.queueInstanceIds).toEqual(['inst-2']);
    expect(l1.nextState.activeCategoryId).toBe(grpPrincipio.id);

    // Completa inst-2
    const p2 = applyComposerOptionPick({
      state: l1.nextState,
      parent: menuDelDia,
      grupo: grpPrincipio,
      opcion: grpPrincipio.opciones[1],
      items,
      catalogById,
    });
    if (p2.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    items[1] = toOrderItem('row-2', p2.mutation.payload);

    const s2 = applyComposerOptionPick({
      state: p2.nextState,
      parent: menuDelDia,
      grupo: grpSopa,
      opcion: grpSopa.opciones[0],
      items,
      catalogById,
    });
    if (s2.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    items[1] = toOrderItem('row-2', s2.mutation.payload);

    const l2 = applyComposerOptionPick({
      state: s2.nextState,
      parent: menuDelDia,
      grupo: grpLlevar,
      opcion: grpLlevar.opciones[1], // Desechable +$1.000
      items,
      catalogById,
    });
    if (l2.mutation.type !== 'UPDATE_ITEM') throw new Error('expected UPDATE_ITEM');
    expect(l2.mutation.payload.precio_unitario).toBe(21000);

    // Cierre de la última instancia: vuelve al Paso 1 (PROTEÍNA) con activeGroupInstanceId = null
    expect(l2.nextState.queueInstanceIds).toEqual([]);
    expect(l2.nextState.activeGroupInstanceId).toBeNull();
    expect(l2.nextState.activeCategoryId).toBe(grpProteina.id);
    expect(l2.nextState.manualBacktrackActive).toBe(false);
  });

  it('6. Clic manual en ticket izquierdo mantiene group_instance_id aunque cambie PosOrdenItem.id y bloquea COMANDADO', () => {
    const { catalog, menuDelDia, grpProteina, grpPrincipio, catalogById } = makeCatalog();
    const res = applyComposerOptionPick({
      state: createInitialGroupComposerState('MENU_DEL_DIA'),
      parent: menuDelDia,
      grupo: grpProteina,
      opcion: grpProteina.opciones[0],
      items: [],
      catalogById,
      generateInstanceId: () => 'immutable-gid-99',
    });
    if (res.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');

    // Simula llegada de UUID real de Supabase reemplazando id optimista
    const syncedItem = toOrderItem('supabase-uuid-777', res.mutation.items[0], 'PENDIENTE');
    const focused = focusGroupInstanceFromTicket(
      createInitialGroupComposerState('TODAS'),
      syncedItem,
      catalog,
    );

    expect(focused.rootTab).toBe('MENU_DEL_DIA');
    expect(focused.activeGroupInstanceId).toBe('immutable-gid-99');
    expect(focused.activeCategoryId).toBe(grpPrincipio.id);

    // Si está COMANDADO, no permite enfocar ni editar
    const commandedItem = toOrderItem('supabase-uuid-777', res.mutation.items[0], 'COMANDADO');
    const baseline = createInitialGroupComposerState('TODAS');
    expect(focusGroupInstanceFromTicket(baseline, commandedItem, catalog)).toBe(baseline);
  });

  it('7 & 8. BANDEJA SOLA (17 opciones a $0): 1 clic completa al instante, 104x2 encola 2, y no-fusión con COMANDADO', () => {
    const { bandejaSola, catalogById } = makeCatalog();
    const grpProteinas = bandejaSola.grupos_compuesto![0];
    expect(grpProteinas.opciones).toHaveLength(17);
    expect(grpProteinas.opciones.every((o) => o.precio_adicional === 0)).toBe(true);

    let seq = 0;
    const pickCostilla = applyComposerOptionPick({
      state: {
        ...createInitialGroupComposerState('GRUPOS'),
        activeGroupProductId: bandejaSola.id,
        activeCategoryId: grpProteinas.id,
      },
      parent: bandejaSola,
      grupo: grpProteinas,
      opcion: grpProteinas.opciones[4], // Costilla
      items: [],
      catalogById,
      generateInstanceId: () => `bs-${++seq}`,
    });

    expect(pickCostilla.mutation.type).toBe('INSERT_ITEMS');
    if (pickCostilla.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');
    const itemA = toOrderItem('row-a', pickCostilla.mutation.items[0], 'PENDIENTE');
    expect(itemA.codigo_producto).toBe('104');
    expect(itemA.nombre_producto).toBe('Bandeja sola');
    expect(itemA.precio_unitario).toBe(17000);
    expect(itemA.notas_comanda).toBe('[PROTEÍNAS: Costilla]');
    expect(deserializeGroupInstanceFromItem(itemA)?.meta.status).toBe('COMPLETO');
    expect(pickCostilla.nextState.activeGroupInstanceId).toBeNull();

    // Otro toque idéntico -> consolidable si ambos PENDIENTE
    const pickCostilla2 = applyComposerOptionPick({
      state: pickCostilla.nextState,
      parent: bandejaSola,
      grupo: grpProteinas,
      opcion: grpProteinas.opciones[4],
      items: [itemA],
      catalogById,
      generateInstanceId: () => `bs-${++seq}`,
    });
    if (pickCostilla2.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');
    const itemB = toOrderItem('row-b', pickCostilla2.mutation.items[0], 'PENDIENTE');
    expect(canConsolidatePendingItems(itemA, itemB)).toBe(true);

    // Jamás fusionar PENDIENTE con COMANDADO
    const itemACommanded = { ...itemA, estado_comanda: 'COMANDADO' as const };
    expect(canConsolidatePendingItems(itemACommanded, itemB)).toBe(false);

    // 104x2 encola 2 Bandejas solas EN_CONSTRUCCION esperando proteína
    const batch104 = applyComposerBatchEnqueue({
      state: createInitialGroupComposerState('GRUPOS'),
      parent: bandejaSola,
      qty: 2,
      catalogById,
      generateInstanceId: () => `bs-${++seq}`,
    });
    expect(batch104.mutation.type).toBe('INSERT_ITEMS');
    if (batch104.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');
    expect(batch104.mutation.items).toHaveLength(2);
    expect(batch104.nextState.rootTab).toBe('GRUPOS');
    expect(batch104.nextState.activeGroupProductId).toBe(bandejaSola.id);
    expect(batch104.nextState.queueInstanceIds).toHaveLength(2);
    expect(batch104.nextState.activeGroupInstanceId).toBe(batch104.nextState.queueInstanceIds[0]);
  });

  it('9. parseSearchShortcut: anti-colisión literal 2x1, multiplicadores 1..5 y bloqueo OUT_OF_RANGE_QTY', () => {
    const { catalog, promo2x1 } = makeCatalog();

    expect(parseSearchShortcut('2x1', catalog)).toEqual({
      kind: 'EXACT_LITERAL_CODE',
      product: promo2x1,
      qty: 1,
    });
    expect(parseSearchShortcut('14x2', catalog)).toEqual({
      kind: 'MULTIPLIED_CODE',
      code: '14',
      qty: 2,
    });
    expect(parseSearchShortcut('104X5', catalog)).toEqual({
      kind: 'MULTIPLIED_CODE',
      code: '104',
      qty: 5,
    });
    expect(parseSearchShortcut('14x6', catalog)).toEqual({
      kind: 'OUT_OF_RANGE_QTY',
      code: '14',
      attemptedQty: 6,
    });
    expect(parseSearchShortcut('14x0', catalog)).toEqual({
      kind: 'OUT_OF_RANGE_QTY',
      code: '14',
      attemptedQty: 0,
    });
    expect(parseSearchShortcut('chuleta', catalog)).toEqual({
      kind: 'PLAIN_QUERY',
      query: 'chuleta',
    });
  });

  it('10. Detecta instancias EN_CONSTRUCCION pendientes y las promueve a COMPLETO al comandar/cobrar', () => {
    const { menuDelDia, grpProteina, catalogById } = makeCatalog();
    const res = applyComposerOptionPick({
      state: createInitialGroupComposerState('MENU_DEL_DIA'),
      parent: menuDelDia,
      grupo: grpProteina,
      opcion: grpProteina.opciones[0],
      items: [],
      catalogById,
      generateInstanceId: () => 'pending-inst-1',
    });
    if (res.mutation.type !== 'INSERT_ITEMS') throw new Error('expected INSERT_ITEMS');

    const pendingItem = toOrderItem('row-pending', res.mutation.items[0], 'PENDIENTE');
    const summary = findIncompletePendingGroupInstances([pendingItem], catalogById);
    expect(summary).toHaveLength(1);
    expect(summary[0].missingGroupNames).toEqual([
      'PRINCIPIO',
      'SOPA',
      'LLEVAR / DESECHABLE',
    ]);

    const promotions = promoteIncompleteGroupInstancesToComplete([pendingItem]);
    expect(promotions).toHaveLength(1);
    expect(promotions[0].item_id).toBe('row-pending');
    expect(promotions[0].group_instance_id).toBe('pending-inst-1');
    expect(promotions[0].componentes_compuesto[0].status).toBe('COMPLETO');
  });
});

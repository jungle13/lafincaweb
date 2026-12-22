import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildAtomicGroupConsolidationPayload,
  buildDynamicCategoryChips,
  buildKitchenComandaThermalTicket,
  buildPrecuentaThermalTicket,
  filterOrderKitchenItems,
  filterPosCatalogProducts,
} from '../lib/posSharedOrderCore';
import {
  reconcileComposerStateWithPendingItems,
  serializeGroupInstanceComponentes,
  type GroupComposerState,
} from '../lib/posGroupComposerEngine';
import {
  resolveComanderoSyncIndicatorState,
  resolveSilentSyncIndicatorState,
} from '../lib/posSyncDiagnostics';
import type {
  PosCategoria,
  PosOrdenItem,
  ProductoVenta,
} from '../components/pos/types';

const ROOT = resolve(__dirname, '..');

function makeProduct(overrides: Partial<ProductoVenta>): ProductoVenta {
  return {
    id: overrides.id || 'prod-1',
    codigo: overrides.codigo || '10',
    nombre: overrides.nombre || 'Producto Demo',
    categoria: overrides.categoria || 'PARRILLA',
    precio_total: overrides.precio_total ?? 25000,
    precio_neto: overrides.precio_neto ?? 23148,
    tarifa_impoconsumo: overrides.tarifa_impoconsumo ?? 8,
    ...overrides,
  };
}

function makeOrderItem(overrides: Partial<PosOrdenItem>): PosOrdenItem {
  return {
    id: overrides.id || 'item-1',
    orden_id: overrides.orden_id || 'ord-1',
    producto_id: overrides.producto_id ?? 'prod-1',
    codigo_producto: overrides.codigo_producto || '10',
    nombre_producto: overrides.nombre_producto || 'Producto Demo',
    categoria: overrides.categoria || 'PARRILLA',
    estacion_comanda: overrides.estacion_comanda || 'COCINA_PARRILLA',
    cantidad: overrides.cantidad ?? 1,
    unidad: overrides.unidad || 'Und',
    precio_unitario: overrides.precio_unitario ?? 25000,
    subtotal: overrides.subtotal ?? 25000,
    tarifa_impuesto: overrides.tarifa_impuesto ?? 8,
    estado_comanda: overrides.estado_comanda || 'PENDIENTE',
    notas_comanda: overrides.notas_comanda ?? null,
    componentes_compuesto: overrides.componentes_compuesto ?? null,
  };
}

describe('WP-PAR-04 — Núcleo compartido Desktop ↔ Android', () => {
  it('1. buildDynamicCategoryChips y filterPosCatalogProducts filtran igual por pos_categorias y NxM', () => {
    const categorias: PosCategoria[] = [
      { id: 'c-2', nombre: 'Jugos en Jarra', es_inventariable: false, requiere_comanda: true, orden: 2, activa: true },
      { id: 'c-1', nombre: 'Parrilla', es_inventariable: false, requiere_comanda: true, orden: 1, activa: true },
      { id: 'c-3', nombre: 'Inactiva', es_inventariable: false, requiere_comanda: false, orden: 3, activa: false },
    ];
    const productos: ProductoVenta[] = [
      makeProduct({ id: 'p-1', codigo: '14', nombre: 'Churrasco', categoria: 'Parrilla' }),
      makeProduct({ id: 'p-2', codigo: '45', nombre: 'Jarra de Mora', categoria: 'Jugos en Jarra' }),
      makeProduct({ id: 'p-3', codigo: '99', nombre: 'Postre Especial', categoria: 'Postres' }),
      makeProduct({ id: 'p-4', codigo: 'MD', nombre: 'Menú del Día', categoria: 'Menú', es_grupo_menu_dia: true }),
    ];

    const chips = buildDynamicCategoryChips(productos, categorias);
    expect(chips.map((c) => c.label)).toEqual(['Parrilla', 'Jugos en Jarra', 'Postres']);

    const byCategory = filterPosCatalogProducts({
      productos,
      rootTab: 'TODAS',
      categoryFilter: 'Jugos en Jarra',
      searchQuery: '',
      posCategorias: categorias,
    });
    expect(byCategory.map((p) => p.id)).toEqual(['p-2']);

    const byShortcut = filterPosCatalogProducts({
      productos,
      rootTab: 'TODAS',
      categoryFilter: 'TODAS',
      searchQuery: '14x2',
      posCategorias: categorias,
    });
    expect(byShortcut.map((p) => p.id)).toEqual(['p-1']);
  });

  it('2. filterOrderKitchenItems respeta pos_categorias.requiere_comanda = true (ej. Jugos en Jarra)', () => {
    const categorias: PosCategoria[] = [
      { id: 'c-jugo', nombre: 'JUGOS EN JARRA', es_inventariable: false, requiere_comanda: true, activa: true },
      { id: 'c-beb', nombre: 'BEBIDAS', es_inventariable: false, requiere_comanda: false, activa: true },
    ];
    const productos: ProductoVenta[] = [
      makeProduct({ id: 'p-jarra', nombre: 'Jarra Lulo', categoria: 'JUGOS EN JARRA', requiere_comanda: undefined }),
      makeProduct({ id: 'p-gaseosa', nombre: 'Gaseosa', categoria: 'BEBIDAS', requiere_comanda: false }),
    ];
    const items: PosOrdenItem[] = [
      makeOrderItem({ id: 'i-1', producto_id: 'p-jarra', nombre_producto: 'Jarra Lulo', categoria: 'JUGOS EN JARRA' }),
      makeOrderItem({ id: 'i-2', producto_id: 'p-gaseosa', nombre_producto: 'Gaseosa', categoria: 'BEBIDAS' }),
    ];

    const kitchenItems = filterOrderKitchenItems(items, productos, categorias);
    expect(kitchenItems.map((i) => i.id)).toEqual(['i-1']);
  });

  it('3. buildAtomicGroupConsolidationPayload genera un único payload ACTUALIZAR_ITEM_GRUPO_ORDEN con merge_and_remove_item_id', () => {
    const result = buildAtomicGroupConsolidationPayload({
      ordenId: 'ord-123',
      targetItemId: 'item-keep',
      mergeAndRemoveItemId: 'item-remove',
      groupInstanceId: 'grp-inst-1',
      cantidad: 2,
      precioUnitario: 20000,
      subtotal: 40000,
      nota: 'Sin cebolla',
    });

    expect(result.action).toBe('ACTUALIZAR_ITEM_GRUPO_ORDEN');
    expect(result.payload).toMatchObject({
      orden_id: 'ord-123',
      item_id: 'item-keep',
      merge_and_remove_item_id: 'item-remove',
      group_instance_id: 'grp-inst-1',
      cantidad: 2,
      precio_unitario: 20000,
      subtotal: 40000,
      notas_comanda: 'Sin cebolla',
    });
  });

  it('4. reconcileComposerStateWithPendingItems limpia pasos fantasma y regresa rootTab a TODAS', () => {
    const activeState: GroupComposerState = {
      rootTab: 'GRUPOS',
      activeGroupProductId: 'grp-prod-1',
      activeCategoryId: 'cat-1',
      activeGroupInstanceId: 'inst-1',
      queueInstanceIds: ['inst-1'],
      manualBacktrackActive: true,
    };

    const resetEmpty = reconcileComposerStateWithPendingItems(activeState, {
      activeOrderId: 'ord-1',
      pendingGroupItems: [],
    });
    expect(resetEmpty).toEqual({
      rootTab: 'TODAS',
      activeGroupProductId: null,
      activeCategoryId: null,
      activeGroupInstanceId: null,
      queueInstanceIds: [],
      manualBacktrackActive: false,
    });

    const resetWaiterChange = reconcileComposerStateWithPendingItems(activeState, {
      activeOrderId: 'ord-1',
      prevWaiterKey: 'LUCERO',
      activeWaiterKey: 'MARIA',
      pendingGroupItems: [
        makeOrderItem({
          id: 'it-1',
          estado_comanda: 'PENDIENTE',
          componentes_compuesto: serializeGroupInstanceComponentes(
            {
              group_instance_id: 'inst-1',
              parent_producto_id: 'grp-prod-1',
              parent_nombre: 'Combo',
              es_grupo_menu_dia: false,
              modo_precio: 'PRECIO_PLATO_BASE',
              status: 'EN_CONSTRUCCION',
            },
            []
          ),
        }),
      ],
    });
    expect(resetWaiterChange.rootTab).toBe('TODAS');
    expect(resetWaiterChange.activeGroupInstanceId).toBeNull();
    expect(resetWaiterChange.activeGroupProductId).toBeNull();
    expect(resetWaiterChange.activeCategoryId).toBeNull();
  });

  it('5. buildKitchenComandaThermalTicket y buildPrecuentaThermalTicket agrupan Menú del Día y preservan notaGeneral', () => {
    const orden = {
      consecutivo: 'ORD-100',
      canal_venta: 'SALON_MESA' as const,
      mesa_numero: 5,
      mesero_nombre: 'LUCERO',
      cliente_nombre: 'Carlos Pérez',
      cliente_telefono: null,
      cliente_direccion: null,
      domiciliario_nombre: null,
      observaciones: 'Empacar aparte',
      subtotal_bruto: 20000,
      descuento: 0,
      costo_domicilio: 0,
    };
    const items: PosOrdenItem[] = [
      makeOrderItem({
        id: 'i-sopa',
        nombre_producto: 'Sopa del Día',
        precio_unitario: 0,
        subtotal: 0,
        componentes_compuesto: [
          { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
          { grupo: 'MENU_GRUPO', opcion: 'md-1' },
          { grupo: 'MENU_ROL', opcion: 'SOPA' },
        ],
      }),
      makeOrderItem({
        id: 'i-prot',
        nombre_producto: 'Carne Asada',
        precio_unitario: 20000,
        subtotal: 20000,
        componentes_compuesto: [
          { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
          { grupo: 'MENU_GRUPO', opcion: 'md-1' },
          { grupo: 'MENU_ROL', opcion: 'PROTEINA' },
        ],
      }),
    ];

    const comanda = buildKitchenComandaThermalTicket({
      orden,
      items,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'LUCERO',
      fecha: '21/12/2026',
    });
    expect(comanda.titulo).toBe('COMANDA COCINA');
    expect(comanda.notaGeneral).toBe('Empacar aparte');
    expect(comanda.items.map((i) => i.nombre)).toEqual(['Carne Asada', 'Sopa del Día']);

    const precuenta = buildPrecuentaThermalTicket({
      orden,
      itemsActivos: items,
      cajaNombre: 'Caja 1',
      cajeroNombre: 'LUCERO',
      fecha: '21/12/2026',
    });
    expect(precuenta.titulo).toBe('PRECUENTA');
    expect(precuenta.notaGeneral).toBe('Empacar aparte');
    expect(precuenta.clienteNombre).toBe('Carlos Pérez');
    expect(precuenta.total).toBe(20000);
    expect(precuenta.items.map((i) => i.nombre)).toEqual(['Carne Asada', 'Sopa del Día']);
  });

  it('6. resolveSilentSyncIndicatorState y resolveComanderoSyncIndicatorState usan 3 estados silenciosos con terminalLabel parametrizado', () => {
    const auxLocal = resolveSilentSyncIndicatorState({
      isOnline: false,
      circuitOpen: false,
      isActivelySyncing: false,
      terminalLabel: 'Caja Auxiliar 2',
    });
    expect(auxLocal.variant).toBe('LOCAL');
    expect(auxLocal.label).toBe('Modo local');
    expect(auxLocal.title).toContain('Caja Auxiliar 2');
    expect(auxLocal.title).not.toContain('Caja Principal');

    const cmdOnline = resolveComanderoSyncIndicatorState({
      transportMode: 'LAN_CONNECTED',
      isSyncing: false,
      terminalLabel: 'Comandero Salón',
    });
    expect(cmdOnline.variant).toBe('ONLINE');
    expect(cmdOnline.label).toBe('En línea');
    expect(cmdOnline.label).not.toMatch(/\d+\.\d+\.\d+\.\d+/);

    const cmdSync = resolveComanderoSyncIndicatorState({
      transportMode: 'CLOUD_CONNECTED',
      isSyncing: true,
      terminalLabel: 'Comandero Salón',
    });
    expect(cmdSync.variant).toBe('SYNCING');
    expect(cmdSync.label).toBe('Sincronizando');

    const cmdOffline = resolveComanderoSyncIndicatorState({
      transportMode: 'WAITING_ESTABLISHMENT_WIFI',
      terminalLabel: 'Comandero Salón',
    });
    expect(cmdOffline.variant).toBe('LOCAL');
    expect(cmdOffline.label).toBe('Modo local');
    expect(cmdOffline.title).toContain('Comandero Salón');
    expect(cmdOffline.title).not.toContain('Caja Principal');
  });

  it('7. Contratos estáticos: categorias en ComanderoLanState, núcleo compartido en Android, cero next/* y cero código muerto', () => {
    const lanClient = readFileSync(resolve(ROOT, 'lib/comanderoLanClient.ts'), 'utf8');
    expect(lanClient).toContain('categorias?: PosCategoria[]');

    const core = readFileSync(resolve(ROOT, 'lib/posSharedOrderCore.ts'), 'utf8');
    expect(core).not.toMatch(/from\s+['"]react['"]/);
    expect(core).not.toMatch(/from\s+['"]next\//);

    const mobileApp = readFileSync(resolve(ROOT, 'components/comandero/ComanderoMobileApp.tsx'), 'utf8');
    expect(mobileApp).toContain('ACTUALIZAR_ESTADO_COCINA');
    expect(mobileApp).not.toContain('AVANZAR_KDS_COCINA');
    expect(mobileApp).toContain('filterOrderKitchenItems');
    expect(mobileApp).toContain('buildAtomicGroupConsolidationPayload');
    expect(mobileApp).toContain('buildKitchenComandaThermalTicket');
    expect(mobileApp).toContain('buildPrecuentaThermalTicket');
    expect(mobileApp).toContain('verifyAdminSettingsAccess');
    expect(mobileApp).not.toContain('handleTransferMesa');
    expect(mobileApp).not.toContain('handleUnirMesa');
    expect(mobileApp).not.toMatch(/from\s+['"]next\//);
    expect(mobileApp).not.toMatch(/window\.(prompt|confirm)\s*\(/);

    const orderScreen = readFileSync(resolve(ROOT, 'components/comandero/ComanderoOrderScreen.tsx'), 'utf8');
    expect(orderScreen).not.toContain('tableActionMode');
    expect(orderScreen).toContain('buildDynamicCategoryChips');
    expect(orderScreen).toContain('filterPosCatalogProducts');
    expect(orderScreen).toContain('reconcileComposerStateWithPendingItems');
    expect(orderScreen).not.toMatch(/from\s+['"]next\//);
    expect(orderScreen).not.toMatch(/window\.(prompt|confirm)\s*\(/);
  });
});

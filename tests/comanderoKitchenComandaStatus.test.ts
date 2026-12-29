import { describe, expect, it } from 'vitest';
import { evaluateOrderKitchenComandaStatus } from '@/lib/posSharedOrderCore';
import type { PosCategoria, PosOrdenItem, ProductoVenta } from '@/components/pos/types';

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: overrides.id ?? 'it-1',
    orden_id: 'ord-1',
    producto_id: overrides.producto_id ?? 'prod-churrasco',
    codigo_producto: overrides.codigo_producto ?? 'COD-1',
    nombre_producto: overrides.nombre_producto ?? 'Churrasco',
    categoria: overrides.categoria ?? 'CARNES',
    cantidad: overrides.cantidad ?? 1,
    unidad: overrides.unidad ?? 'UND',
    precio_unitario: 30000,
    subtotal: 30000,
    estado_comanda: overrides.estado_comanda ?? 'PENDIENTE',
    estacion_comanda: overrides.estacion_comanda ?? 'COCINA_PARRILLA',
    componentes_compuesto: overrides.componentes_compuesto ?? null,
    notas_comanda: overrides.notas_comanda ?? null,
    ...overrides,
  };
}

const CATEGORIAS: Array<Pick<PosCategoria, 'nombre' | 'requiere_comanda'>> = [
  { nombre: 'CARNES', requiere_comanda: true },
  { nombre: 'BEBIDAS', requiere_comanda: false },
  { nombre: 'DESECHABLES', requiere_comanda: false },
];

const PRODUCTOS: Array<Pick<ProductoVenta, 'id' | 'requiere_comanda'> & { categoria?: string | null }> = [
  { id: 'prod-churrasco', categoria: 'CARNES', requiere_comanda: true },
  { id: 'prod-mojarra', categoria: 'CARNES', requiere_comanda: true },
  { id: 'prod-gaseosa', categoria: 'BEBIDAS', requiere_comanda: false },
  { id: 'prod-desechable', categoria: 'DESECHABLES', requiere_comanda: false },
  { id: 'prod-menu-llevar', categoria: 'CARNES', requiere_comanda: true },
];

describe('evaluateOrderKitchenComandaStatus', () => {
  it('returns NONE for empty or null items', () => {
    expect(evaluateOrderKitchenComandaStatus([], PRODUCTOS, CATEGORIAS)).toEqual({
      kind: 'NONE',
      badgeLabel: null,
      hasPendingAlert: false,
      totalCommandableItems: 0,
      pendingCommandableItems: 0,
      sentCommandableItems: 0,
      pendingCommandableUnits: 0,
      sentCommandableUnits: 0,
    });
    expect(evaluateOrderKitchenComandaStatus(null, PRODUCTOS, CATEGORIAS).kind).toBe('NONE');
  });

  it('returns NONE when order only has drinks/disposables (requiere_comanda=false)', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'd1', producto_id: 'prod-gaseosa', categoria: 'BEBIDAS', nombre_producto: 'Coca-Cola', cantidad: 2 }),
        makeItem({ id: 'd2', producto_id: 'prod-desechable', categoria: 'DESECHABLES', nombre_producto: 'Caja icopor', cantidad: 1 }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('NONE');
    expect(res.badgeLabel).toBeNull();
    expect(res.hasPendingAlert).toBe(false);
    expect(res.pendingCommandableUnits).toBe(0);
  });

  it('returns POR_COMANDAR counting only commandable units when mixed with drinks', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'c1', producto_id: 'prod-churrasco', cantidad: 2, estado_comanda: 'PENDIENTE' }),
        makeItem({ id: 'd1', producto_id: 'prod-gaseosa', categoria: 'BEBIDAS', nombre_producto: 'Gaseosa', cantidad: 3, estado_comanda: 'PENDIENTE' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('POR_COMANDAR');
    expect(res.badgeLabel).toBe('POR COMANDAR (2)');
    expect(res.hasPendingAlert).toBe(true);
    expect(res.pendingCommandableItems).toBe(1);
    expect(res.pendingCommandableUnits).toBe(2);
    expect(res.sentCommandableItems).toBe(0);
  });

  it('returns COMANDADO with zero alert when dishes are sent and a new drink is pending', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'c1', producto_id: 'prod-churrasco', cantidad: 2, estado_comanda: 'COMANDADO' }),
        makeItem({ id: 'd1', producto_id: 'prod-gaseosa', categoria: 'BEBIDAS', nombre_producto: 'Gaseosa', cantidad: 2, estado_comanda: 'PENDIENTE' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('COMANDADO');
    expect(res.badgeLabel).toBe('COMANDADO');
    expect(res.hasPendingAlert).toBe(false);
    expect(res.pendingCommandableItems).toBe(0);
    expect(res.pendingCommandableUnits).toBe(0);
    expect(res.sentCommandableUnits).toBe(2);
  });

  it('returns PARCIAL when at least one dish is sent and another commandable dish is pending', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'c1', producto_id: 'prod-churrasco', cantidad: 1, estado_comanda: 'COMANDADO' }),
        makeItem({ id: 'c2', producto_id: 'prod-mojarra', cantidad: 2, estado_comanda: 'PENDIENTE' }),
        makeItem({ id: 'd1', producto_id: 'prod-gaseosa', categoria: 'BEBIDAS', nombre_producto: 'Gaseosa', cantidad: 4, estado_comanda: 'PENDIENTE' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('PARCIAL');
    expect(res.badgeLabel).toBe('PARCIAL (2 pend.)');
    expect(res.hasPendingAlert).toBe(true);
    expect(res.pendingCommandableItems).toBe(1);
    expect(res.pendingCommandableUnits).toBe(2);
    expect(res.sentCommandableItems).toBe(1);
  });

  it('ignores ANULADO items completely', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'a1', producto_id: 'prod-churrasco', cantidad: 3, estado_comanda: 'ANULADO' }),
        makeItem({ id: 'c1', producto_id: 'prod-mojarra', cantidad: 1, estado_comanda: 'ENTREGADO' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('COMANDADO');
    expect(res.badgeLabel).toBe('COMANDADO');
    expect(res.hasPendingAlert).toBe(false);
    expect(res.totalCommandableItems).toBe(1);
  });

  it('treats items with comandado_at as already sent', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'c1', producto_id: 'prod-churrasco', cantidad: 1, estado_comanda: 'PENDIENTE', comandado_at: '2026-12-28T12:00:00Z' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('COMANDADO');
    expect(res.hasPendingAlert).toBe(false);
  });

  it('excludes Menu del Dia LLEVAR role and includes PROTEINA/PRINCIPIO/SOPA roles', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({
          id: 'm1',
          producto_id: 'prod-menu-llevar',
          nombre_producto: 'Contenedor llevar',
          categoria: 'CARNES',
          estado_comanda: 'PENDIENTE',
          componentes_compuesto: [
            { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
            { grupo: 'MENU_ROL', opcion: 'LLEVAR' },
          ],
        }),
        makeItem({
          id: 'm2',
          producto_id: 'prod-churrasco',
          nombre_producto: 'Sopa del día',
          categoria: 'BEBIDAS',
          estado_comanda: 'PENDIENTE',
          componentes_compuesto: [
            { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
            { grupo: 'MENU_ROL', opcion: 'SOPA' },
          ],
        }),
        makeItem({
          id: 'm3',
          producto_id: 'prod-mojarra',
          nombre_producto: 'Principio frijol',
          categoria: 'CARNES',
          estado_comanda: 'PENDIENTE',
          componentes_compuesto: [
            { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
            { grupo: 'MENU_ROL', opcion: 'PRINCIPIO' },
          ],
        }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('POR_COMANDAR');
    expect(res.pendingCommandableItems).toBe(2);
    expect(res.badgeLabel).toBe('POR COMANDAR (2)');
  });

  it('resolves empty item categoria from productos catalog before evaluating pos_categorias', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [
        makeItem({ id: 'd1', producto_id: 'prod-gaseosa', categoria: '', nombre_producto: 'Agua', cantidad: 2, estado_comanda: 'PENDIENTE' }),
        makeItem({ id: 'c1', producto_id: 'prod-churrasco', categoria: undefined, nombre_producto: 'Asado', cantidad: 1, estado_comanda: 'PENDIENTE' }),
      ],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.kind).toBe('POR_COMANDAR');
    expect(res.pendingCommandableItems).toBe(1);
    expect(res.badgeLabel).toBe('POR COMANDAR (1)');
  });

  it('formats decimal pending quantities cleanly without trailing zeros', () => {
    const res = evaluateOrderKitchenComandaStatus(
      [makeItem({ id: 'c1', producto_id: 'prod-churrasco', cantidad: 1.5, estado_comanda: 'PENDIENTE' })],
      PRODUCTOS,
      CATEGORIAS
    );
    expect(res.badgeLabel).toBe('POR COMANDAR (1.5)');
  });
});

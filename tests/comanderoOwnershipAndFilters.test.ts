import { describe, expect, it } from 'vitest';
import {
  COMANDERO_FORBIDDEN_ACTIONS,
  COMANDERO_OWNED_MUTATION_ACTIONS,
  COMANDERO_TABLE_FILTERS,
  filterComanderoTables,
  filterOwnedOpenOrders,
  isComanderoActionAllowed,
  isOrderOwnedByWaiter,
} from '@/lib/posMultiTerminal';

describe('WP-04 — Propiedad de mesas/tickets, bloqueos de comandero y filtros', () => {
  it('normaliza espacios, tildes y mayúsculas/minúsculas sin bypass isAdmin', () => {
    const orden = { mesero_nombre: '  María Pérez  ', creado_por_usuario: 'maria.p' };
    expect(isOrderOwnedByWaiter(orden, 'maria perez')).toBe(true);
    expect(isOrderOwnedByWaiter(orden, 'MARIA PEREZ ')).toBe(true);
    expect(isOrderOwnedByWaiter(orden, 'Carlos Gomez')).toBe(false);
    // Regla estricta WP-PAR-03: cero bypass por isAdmin en listas de Comandera
    expect(isOrderOwnedByWaiter(orden, 'Carlos Gomez', true)).toBe(false);
  });

  it('usa creado_por_usuario cuando mesero_nombre está vacío o nulo (si no es MOSTRADOR)', () => {
    const orden = { mesero_nombre: null, creado_por_usuario: '  Lucía Torres ' };
    expect(isOrderOwnedByWaiter(orden, 'lucia torres')).toBe(true);
    expect(isOrderOwnedByWaiter(orden, 'Pedro')).toBe(false);
  });

  it('rechaza órdenes sin propietario registrado o nulas (cero apropiación)', () => {
    expect(isOrderOwnedByWaiter({ mesero_nombre: '', creado_por_usuario: null }, 'Cualquiera')).toBe(false);
    expect(isOrderOwnedByWaiter(null, 'Cualquiera')).toBe(false);
  });

  it('bloquea ASIGNAR_MESERO_ORDEN en COMANDERO y permite mutaciones de mesa/cliente/domicilio solo sobre ticket propio', () => {
    expect(COMANDERO_FORBIDDEN_ACTIONS.has('ASIGNAR_MESERO_ORDEN')).toBe(true);
    expect(isComanderoActionAllowed('ASIGNAR_MESERO_ORDEN', true).allowed).toBe(false);
    // Caja principal conserva acceso total
    expect(isComanderoActionAllowed('ASIGNAR_MESERO_ORDEN', false).allowed).toBe(true);

    // Permitidas en COMANDERO pero obligatoriamente sujetas a propiedad del ticket
    for (const action of [
      'CAMBIAR_CANAL_ORDEN',
      'UNIR_MESAS',
      'UNIR_MESA_CONTIGUA',
      'SEPARAR_MESA_CONTIGUA',
      'ASIGNAR_CLIENTE_ORDEN',
      'ACTUALIZAR_DATOS_DOMICILIO',
    ]) {
      expect(COMANDERO_FORBIDDEN_ACTIONS.has(action)).toBe(false);
      expect(isComanderoActionAllowed(action, true).allowed).toBe(true);
      expect(COMANDERO_OWNED_MUTATION_ACTIONS.has(action)).toBe(true);
    }

    // Siempre permite imprimir precuenta en comandero
    expect(isComanderoActionAllowed('IMPRIMIR_PRECUENTA', true).allowed).toBe(true);

    // Incluye todas las mutaciones de orden sujetas a propiedad
    for (const action of [
      'ABRIR_O_AGREGAR_ORDEN',
      'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      'ACTUALIZAR_ITEM_GRUPO_ORDEN',
      'ACTUALIZAR_NOTA_ITEM',
      'ANULAR_ITEM_ORDEN',
      'ENVIAR_COMANDA',
      'ANULAR_ORDEN_COMPLETA',
    ]) {
      expect(COMANDERO_OWNED_MUTATION_ACTIONS.has(action)).toBe(true);
    }
  });

  it('mantiene orden exacto de filtros: TODAS, ASIGNADAS A MÍ, OCUPADAS, LIBRES', () => {
    expect(COMANDERO_TABLE_FILTERS.map((f) => f.label)).toEqual([
      'TODAS',
      'ASIGNADAS A MÍ',
      'OCUPADAS',
      'LIBRES',
    ]);
  });

  it('filtra mesas por TODAS, ASIGNADAS A MÍ, OCUPADAS y LIBRES', () => {
    const ordenesMap = new Map<string, { mesero_nombre?: string | null; creado_por_usuario?: string | null }>([
      ['ord-1', { mesero_nombre: '  Ana Maria ' }],
      ['ord-2', { mesero_nombre: 'Carlos' }],
    ]);
    const mesas = [
      { id: 'm1', estado: 'OCUPADA', mesero_actual: null, orden_activa_id: 'ord-1' },
      { id: 'm2', estado: 'OCUPADA', mesero_actual: 'Carlos', orden_activa_id: 'ord-2' },
      { id: 'm3', estado: 'LIBRE', mesero_actual: null, orden_activa_id: null },
      { id: 'm4', estado: 'PRECUENTA_IMPRESA', mesero_actual: 'ana maria', orden_activa_id: null },
    ];
    const lookup = (id: string) => ordenesMap.get(id);

    expect(filterComanderoTables(mesas, 'TODAS', 'Ana Maria', lookup).map((m) => m.id)).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
    ]);
    expect(filterComanderoTables(mesas, 'ASIGNADAS_A_MI', 'ana maria', lookup).map((m) => m.id)).toEqual([
      'm1',
      'm4',
    ]);
    expect(filterComanderoTables(mesas, 'OCUPADAS', 'Ana Maria', lookup).map((m) => m.id)).toEqual([
      'm1',
      'm2',
      'm4',
    ]);
    expect(filterComanderoTables(mesas, 'LIBRES', 'Ana Maria', lookup).map((m) => m.id)).toEqual([
      'm3',
    ]);
  });

  it('filtra Mis Tickets únicamente a órdenes abiertas del propietario (sin bypass admin)', () => {
    const ordenes = [
      { id: 'o1', estado: 'ABIERTA', mesero_nombre: '  Ana Maria ' },
      { id: 'o2', estado: 'PRECUENTA', mesero_nombre: null, creado_por_usuario: 'ana maria' },
      { id: 'o3', estado: 'ABIERTA', mesero_nombre: 'Carlos' },
      { id: 'o4', estado: 'FACTURADA', mesero_nombre: 'Ana Maria' },
      { id: 'o5', estado: 'ANULADA', mesero_nombre: 'Ana Maria' },
    ];

    expect(filterOwnedOpenOrders(ordenes, 'ANA MARIA', false).map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(filterOwnedOpenOrders(ordenes, 'ANA MARIA', true).map((o) => o.id)).toEqual(['o1', 'o2']);
  });
});

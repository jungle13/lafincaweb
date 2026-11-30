import { describe, expect, it } from 'vitest';
import {
  formatOrdenMesasLabel,
  getContiguousTableAnalysis,
  getOrdenMesaNumeros,
} from '@/lib/posContiguousTables';
import type { PosMesa, PosOrden } from '@/components/pos/types';

function makeMesas(): PosMesa[] {
  const list: PosMesa[] = [];
  for (let i = 1; i <= 10; i++) {
    list.push({
      id: `m-${i}`,
      numero: i,
      nombre: `Mesa ${i}`,
      zona: 'Salón Principal',
      capacidad: 4,
      estado: 'LIBRE',
      orden_activa_id: null,
      mesero_actual: null,
      abierta_at: null,
    });
  }
  for (let i = 11; i <= 16; i++) {
    list.push({
      id: `m-${i}`,
      numero: i,
      nombre: `Mesa ${i}`,
      zona: 'Terraza',
      capacidad: 4,
      estado: 'LIBRE',
      orden_activa_id: null,
      mesero_actual: null,
      abierta_at: null,
    });
  }
  return list;
}

function makeOrden(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'POS-001',
    fecha: '2026-11-30',
    caja_nombre: 'Caja 1',
    cajero_nombre: 'Admin',
    mesero_nombre: null,
    canal_venta: 'SALON_MESA',
    mesa_numero: 9,
    mesas_unidas: [9],
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: 20000,
    descuento: 0,
    propina: 0,
    gran_total: 20000,
    metodo_pago: 'PENDIENTE',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    items: [],
    ...overrides,
  };
}

describe('Pos Contiguous Tables Engine', () => {
  it('permite unir únicamente mesas contiguas inmediatas de la misma zona (sin mesas en medio)', () => {
    const mesas = makeMesas();
    mesas[8].estado = 'OCUPADA'; // Mesa 9
    mesas[8].orden_activa_id = 'ord-1';
    const orden = makeOrden({ mesa_numero: 9, mesas_unidas: [9] });

    const analysis = getContiguousTableAnalysis(orden, mesas);
    expect(analysis.currentZone).toBe('Salón Principal');
    expect(analysis.contiguousCandidates.map((c) => c.mesa.numero)).toEqual([8, 10]);
    expect(analysis.nonContiguousInZone.map((m) => m.numero)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // Nunca cruza de Salón Principal (10) a Terraza (11)
    expect(analysis.contiguousCandidates.some((c) => c.mesa.numero === 11)).toBe(false);
  });

  it('al unir Mesa 9 + 10, la siguiente contigua válida es solo Mesa 8 y solo permite separar extremos', () => {
    const mesas = makeMesas();
    [7, 8, 9].forEach((idx) => {
      // Mesas 8, 9, 10
      mesas[idx].estado = 'OCUPADA';
      mesas[idx].orden_activa_id = 'ord-1';
    });
    const orden = makeOrden({ mesa_numero: 8, mesas_unidas: [8, 9, 10] });

    expect(getOrdenMesaNumeros(orden, mesas)).toEqual([8, 9, 10]);
    expect(formatOrdenMesasLabel(orden, mesas)).toBe('Mesa 8 + 9 + 10');

    const analysis = getContiguousTableAnalysis(orden, mesas);
    expect(analysis.contiguousCandidates.map((c) => c.mesa.numero)).toEqual([7]);
    expect(analysis.detachableEdgeMesas.map((m) => m.numero)).toEqual([8, 10]);
  });
});

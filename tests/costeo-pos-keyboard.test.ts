import { describe, expect, it } from 'vitest';
import {
  buildDraftPartialFromInput,
  computeGridNavigation,
  isPrintableSearchKey,
  summarizeDraftPartials,
} from '@/lib/costeoPosKeyboardEngine';
import { getPosEquivalenceOptions, type PosCatalogItem } from '@/lib/posInsumosHelper';

describe('Costeo POS Keyboard & Multi-Measure Engine', () => {
  const samplePork: PosCatalogItem = {
    id: 'ins-chicharron',
    nombre: 'Chicharrón',
    categoria: 'Carnes y Proteínas',
    unidad_medida: 'Kg',
    es_carne: true,
    peso_estandar_porcion_kg: 0.333,
    costo_unitario_kg: 16900,
  };

  it('navega correctamente en 2D y sube a CATEGORIES desde la primera fila', () => {
    expect(
      computeGridNavigation({ currentIndex: 0, totalItems: 10, columns: 4, key: 'ArrowRight' })
    ).toEqual({ zone: 'GRID', index: 1 });

    expect(
      computeGridNavigation({ currentIndex: 1, totalItems: 10, columns: 4, key: 'ArrowDown' })
    ).toEqual({ zone: 'GRID', index: 5 });

    expect(
      computeGridNavigation({ currentIndex: 2, totalItems: 10, columns: 4, key: 'ArrowUp' })
    ).toEqual({ zone: 'CATEGORIES', index: 2 });

    expect(
      computeGridNavigation({ currentIndex: 6, totalItems: 10, columns: 4, key: 'ArrowUp' })
    ).toEqual({ zone: 'GRID', index: 2 });
  });

  it('combina múltiples medidas del mismo insumo (porciones + kg entero) en un solo lote', () => {
    const eqOptions = getPosEquivalenceOptions(samplePork);
    const porcEq = eqOptions.find((e) => e.isPortion)!;
    const kgEq = eqOptions.find((e) => e.id === 'kg')!;

    const p1 = buildDraftPartialFromInput({
      item: samplePork,
      eq: porcEq,
      qtyInput: 10,
      unitPrice: 16900,
      isConsumosView: false,
      consumoResponsable: '',
      draftId: 'd-1',
    });

    const p2 = buildDraftPartialFromInput({
      item: samplePork,
      eq: kgEq,
      qtyInput: 2.5,
      unitPrice: 16900,
      isConsumosView: false,
      consumoResponsable: '',
      draftId: 'd-2',
    });

    expect(p1.baseQty).toBe(3.33);
    expect(p2.baseQty).toBe(2.5);

    const summary = summarizeDraftPartials([p1, p2]);
    expect(summary.totalBaseQty).toBe(5.83);
    expect(summary.baseUnit).toBe('Kg');
    expect(summary.count).toBe(2);
    expect(summary.totalCost).toBe(p1.total + p2.total);
  });

  it('distingue letras de auto-búsqueda frente a teclas de control', () => {
    expect(isPrintableSearchKey({ key: 'c' })).toBe(true);
    expect(isPrintableSearchKey({ key: 'Ñ' })).toBe(true);
    expect(isPrintableSearchKey({ key: 'F5' })).toBe(false);
    expect(isPrintableSearchKey({ key: 'ArrowDown' })).toBe(false);
    expect(isPrintableSearchKey({ key: ' ' })).toBe(false);
    expect(isPrintableSearchKey({ key: 'c', ctrlKey: true })).toBe(false);
  });
});

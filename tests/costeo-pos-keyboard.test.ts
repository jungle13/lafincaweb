import { describe, expect, it } from 'vitest';
import {
  buildCountedTodayBoard,
  buildDraftPartialFromInput,
  computeGridNavigation,
  computeParallelListNavigation,
  formatSpanishWeekday,
  isPrintableSearchKey,
  removeLastDraftPartial,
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

  it('formatea el día de la semana en español sin desfase de zona horaria', () => {
    expect(formatSpanishWeekday('2026-11-16', 'long')).toBe('lunes');
    expect(formatSpanishWeekday('2026-11-16', 'short')).toBe('lun');
    expect(formatSpanishWeekday('2026-11-22', 'long')).toBe('domingo');
  });

  it('salta al panel paralelo con ArrowLeft desde el borde izquierdo y navega Editar/Eliminar', () => {
    expect(
      computeGridNavigation({
        currentIndex: 4,
        totalItems: 10,
        columns: 4,
        key: 'ArrowLeft',
        hasParallelItems: true,
      })
    ).toEqual({ zone: 'PARALLEL_LIST', index: 0 });

    expect(
      computeParallelListNavigation({
        currentIndex: 0,
        totalItems: 3,
        currentAction: 'EDIT',
        key: 'ArrowRight',
      })
    ).toEqual({ zone: 'PARALLEL_LIST', index: 0, action: 'DELETE' });

    expect(
      computeParallelListNavigation({
        currentIndex: 0,
        totalItems: 3,
        currentAction: 'DELETE',
        key: 'ArrowRight',
      })
    ).toEqual({ zone: 'GRID', index: 0, action: 'EDIT' });
  });

  it('elimina el último insumo del lote activo con Supr (removeLastDraftPartial)', () => {
    const eqOptions = getPosEquivalenceOptions(samplePork);
    const kgEq = eqOptions.find((e) => e.id === 'kg')!;
    const p1 = buildDraftPartialFromInput({
      item: samplePork,
      eq: kgEq,
      qtyInput: 2,
      unitPrice: 16900,
      isConsumosView: false,
      consumoResponsable: '',
      draftId: 'd-1',
    });
    const p2 = buildDraftPartialFromInput({
      item: samplePork,
      eq: kgEq,
      qtyInput: 3,
      unitPrice: 16900,
      isConsumosView: false,
      consumoResponsable: '',
      draftId: 'd-2',
    });

    const { nextMap, removed } = removeLastDraftPartial({ 'ins-chicharron': [p1, p2] }, 'ins-chicharron');
    expect(removed?.draftId).toBe('d-2');
    expect(nextMap['ins-chicharron']).toHaveLength(1);
  });

  it('construye tablero F5 multicolumna con unidades + Kg, Mermas y Bodega unificada', () => {
    const board = buildCountedTodayBoard(
      {
        categories: [
          {
            name: 'Carnes y Proteínas',
            items: [
              {
                name: 'Chicharrón',
                unit: 'Kg',
                unitPrice: 16900,
                registros: [
                  {
                    id: 'r-1',
                    tipo: 'BODEGA_A_COCINA',
                    cantidad: 3.33,
                    unidad: 'Kg',
                    costoUnitario: 16900,
                    total: 56277,
                    observaciones: 'Chicharrón (10 Und · 333g/und)',
                  },
                  {
                    id: 'r-2',
                    tipo: 'MERMA',
                    cantidad: 1,
                    unidad: 'Kg',
                    costoUnitario: 16900,
                    total: 16900,
                    observaciones: 'Motivo: Dañado',
                  },
                  {
                    id: 'r-3',
                    tipo: 'BODEGA_CIERRE',
                    cantidad: 5,
                    unidad: 'Kg',
                    costoUnitario: 16900,
                    total: 84500,
                  },
                ],
              },
            ],
          },
        ],
      },
      [samplePork]
    );

    expect(board.columns).toHaveLength(7);
    expect(board.costoTraslados).toBe(56277);
    expect(board.costoMermas).toBe(16900);
    expect(board.costoBodega).toBe(84500);
    expect(board.totalMovedCost).toBe(56277 + 16900 + 84500);
    const trasladosCol = board.columns.find((c) => c.key === 'TRASLADOS')!;
    expect(trasladosCol.items[0].unitsLabel).toBe('10 Porc');
    expect(trasladosCol.items[0].baseLabel).toBe('3.33 Kg');
  });
});

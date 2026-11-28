import { describe, expect, it } from 'vitest';
import {
  buildCompoundSummaryNote,
  calculateCompoundUnitPrice,
} from '@/components/pos/PosCompoundWizardModal';
import type { ComponenteCompuestoElegido } from '@/components/pos/types';

describe('Menú del Día / Platos Compuestos', () => {
  const sampleComponentes: ComponenteCompuestoElegido[] = [
    {
      grupo: 'Sopa',
      opcion: 'Ajiaco',
      precio_adicional: 0,
    },
    {
      grupo: 'Proteína',
      opcion: 'Churrasco Especial',
      precio_adicional: 4000,
    },
    {
      grupo: 'Principio',
      opcion: 'Frijol',
      precio_adicional: 0,
    },
  ];

  it('mantiene precio base fijo cuando las opciones no tienen recargo', () => {
    const sinRecargo = sampleComponentes.map((c) => ({ ...c, precio_adicional: 0 }));
    expect(calculateCompoundUnitPrice(20000, sinRecargo)).toBe(20000);
  });

  it('suma correctamente los recargos opcionales de componentes al precio base', () => {
    expect(calculateCompoundUnitPrice(20000, sampleComponentes)).toBe(24000);
  });

  it('construye la nota de comanda legible para cocina con todos los componentes y nota extra', () => {
    expect(buildCompoundSummaryNote(sampleComponentes, 'Sin cilantro')).toBe(
      '[Sopa: Ajiaco | Proteína: Churrasco Especial | Principio: Frijol] Sin cilantro'
    );
    expect(buildCompoundSummaryNote(sampleComponentes, '   ')).toBe(
      '[Sopa: Ajiaco | Proteína: Churrasco Especial | Principio: Frijol]'
    );
  });
});

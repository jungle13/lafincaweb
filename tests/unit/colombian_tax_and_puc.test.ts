import { describe, expect, it } from 'vitest';
import {
  CAJA_MENOR_TIPOS_CONTABLES,
  computeNitCheckDigit,
  computePosProductTaxBreakdown,
  inferPucFromCategory,
  suggestPurchaseTaxesAndWithholdings,
} from '@/lib/colombianTaxEngine';

describe('Motor Contable PUC 4D y Tributario DIAN (Colombia)', () => {
  it('calcula correctamente el Dígito de Verificación (Módulo 11 DIAN) para NITs', () => {
    expect(computeNitCheckDigit('900123456')).toBe('8');
    expect(computeNitCheckDigit('890900608')).toBe('9');
    expect(computeNitCheckDigit('')).toBe('');
  });

  it('sugiere Documento Soporte para No Responsable de IVA y exime Retefuente en Régimen Simple (RST)', () => {
    const dsRes = suggestPurchaseTaxesAndWithholdings({
      subtotalBase: 2000000,
      concepto: 'COMPRAS_GENERAL',
      proveedor: {
        tipo_persona: 'NATURAL',
        regimen_tributario: 'NO_RESPONSABLE_IVA',
        declarante_renta: false,
      },
    });
    expect(dsRes.tipoDocumento).toBe('DOCUMENTO_SOPORTE');
    expect(dsRes.retefuentePct).toBe(3.5);
    expect(dsRes.valorRetefuente).toBe(70000);

    const rstRes = suggestPurchaseTaxesAndWithholdings({
      subtotalBase: 3000000,
      concepto: 'COMPRAS_GENERAL',
      proveedor: {
        tipo_persona: 'JURIDICA',
        regimen_tributario: 'REGIMEN_SIMPLE',
        declarante_renta: true,
      },
    });
    expect(rstRes.retefuentePct).toBe(0);
    expect(rstRes.valorRetefuente).toBe(0);
  });

  it('respeta tope de 27 UVT en compras y calcula Impoconsumo 8% vs IVA 19% sin mezclarlos', () => {
    const underUvt = suggestPurchaseTaxesAndWithholdings({
      subtotalBase: 500000,
      concepto: 'COMPRAS_GENERAL',
      proveedor: { tipo_persona: 'JURIDICA', regimen_tributario: 'RESPONSABLE_IVA', declarante_renta: true },
    });
    expect(underUvt.valorRetefuente).toBe(0);

    const inc = computePosProductTaxBreakdown(108000, 'IMPOCONSUMO_8');
    expect(inc.precio_neto).toBe(100000);
    expect(inc.impoconsumo).toBe(8000);
    expect(inc.iva).toBe(0);
    expect(inc.puc_impuesto).toBe('2495');

    const iva = computePosProductTaxBreakdown(119000, 'IVA_19');
    expect(iva.precio_neto).toBe(100000);
    expect(iva.iva).toBe(19000);
    expect(iva.impoconsumo).toBe(0);
    expect(iva.puc_impuesto).toBe('2408');
  });

  it('asigna cuentas PUC de 4 dígitos correctas a Libro de Caja Menor y categorías de compras', () => {
    const prestamoEmp = CAJA_MENOR_TIPOS_CONTABLES.find((t) => t.id === 'PRESTAMO_EMPLEADO')!;
    expect(prestamoEmp.pucDebito).toBe('1365');
    expect(prestamoEmp.afectaPyG).toBe(false);

    const prestamoAdmin = CAJA_MENOR_TIPOS_CONTABLES.find((t) => t.id === 'PRESTAMO_ADMIN_SOCIO')!;
    expect(prestamoAdmin.pucDebito).toBe('1325');
    expect(prestamoAdmin.afectaPyG).toBe(false);

    const turnoCocina = CAJA_MENOR_TIPOS_CONTABLES.find((t) => t.id === 'TURNO_COCINA')!;
    expect(turnoCocina.pucDebito).toBe('7205');
    expect(turnoCocina.afectaPyG).toBe(true);

    expect(inferPucFromCategory('Carnes y Proteínas')).toEqual({ pucCausacion: '6140', pucPasivo: '2205' });
    expect(inferPucFromCategory('Gastos Arrendamientos')).toEqual({ pucCausacion: '5120', pucPasivo: '2335' });
  });
});

import { describe, expect, it } from 'vitest';
import {
  inferPdfCategoryFromTitle,
  type PrintablePdfCategory,
} from '../lib/posHardwareBridge';

describe('WP-F4-03: Reorganización de subcarpetas de tirillas en Impresiones_POS', () => {
  it('enruta títulos de abonos a Abonos sin colisionar con Comprobantes_de_Pago ni Cierres_y_Tickets', () => {
    const abonoTitles = [
      'COMPROBANTE DE ABONO CARTERA',
      'Comprobante de Abono Cartera',
      'COMPROBANTE DE ABONO CRÉDITO',
      'COMPROBANTE DE ABONO CREDITO',
      'ABONO CARTERA',
      'RECIBO DE ABONO',
      'COPIA COMPROBANTE DE ABONO CARTERA',
    ];

    for (const title of abonoTitles) {
      const cat: PrintablePdfCategory = inferPdfCategoryFromTitle(title);
      expect(cat, title).toBe('Abonos');
      expect(cat, title).not.toBe('Comprobantes_de_Pago');
      expect(cat, title).not.toBe('Cierres_y_Tickets');
    }
  });

  it('enruta comprobantes de pago, documento equivalente, consumo interno y tickets cancelados a Comprobantes_de_Pago', () => {
    const pagoTitles = [
      'COMPROBANTE DE PAGO',
      'COPIA COMPROBANTE DE PAGO',
      'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS',
      'DOCUMENTO EQUIVALENTE ELECTRONICO POS',
      'FACTURA',
      'FACTURA POS',
      'VALE DE CONSUMO INTERNO',
      'CONSUMO INTERNO',
      'TICKET CANCELADO',
    ];

    for (const title of pagoTitles) {
      expect(inferPdfCategoryFromTitle(title), title).toBe('Comprobantes_de_Pago');
    }
  });

  it('enruta precuentas, prefacturas y órdenes de despacho a Precuentas', () => {
    const precuentaTitles = [
      'PRECUENTA',
      'PRE-CUENTA',
      'PREFACTURA',
      'ORDEN DE DESPACHO',
      'orden de despacho',
    ];

    for (const title of precuentaTitles) {
      expect(inferPdfCategoryFromTitle(title), title).toBe('Precuentas');
    }
  });

  it('enruta comandas y anulaciones de comanda a Comandas', () => {
    const comandaTitles = [
      'COMANDA',
      'COMANDA COCINA',
      'COMANDA BARRA',
      'COMANDA REMOTA',
      'COMANDA REMOTA 4G',
      'ANULACIÓN DE COMANDA',
      'ANULACION DE COMANDA',
    ];

    for (const title of comandaTitles) {
      expect(inferPdfCategoryFromTitle(title), title).toBe('Comandas');
    }
  });

  it('enruta cortes X/Z, reportes de ventas, recibos de caja, salidas, apertura, prueba y fallback a Cierres_y_Tickets', () => {
    const cierreTitles = [
      'CORTE X',
      'CORTE Z',
      'CORTE DE CAJERO (X)',
      'CORTE DEL DÍA (Z)',
      'CIERRE',
      'COPIA CIERRE X — CAJA PRINCIPAL',
      'INFORME DE VENTAS',
      'TIRA DE VENTAS',
      'TIRA DETALLADA DE VENTAS',
      'REPORTE DE VENTAS',
      'REPORTE RESUMIDO DE VENTAS',
      'SALIDA DE EFECTIVO',
      'RECIBO DE CAJA',
      'RECIBO RC-000123',
      'APERTURA MANUAL DE CAJÓN',
      'APERTURA MANUAL DE CAJON',
      'PRUEBA DE IMPRESION',
      'PRUEBA DE IMPRESIÓN',
      'DOCUMENTO DESCONOCIDO',
      '',
    ];

    for (const title of cierreTitles) {
      expect(inferPdfCategoryFromTitle(title), title).toBe('Cierres_y_Tickets');
    }
  });
});

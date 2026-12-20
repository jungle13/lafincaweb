import { describe, expect, it } from 'vitest';
import {
  buildSalesReport,
  computeDisplayPriceForTaxMode,
  type SalesReportAbonoInput,
  type SalesReportDevolucionInput,
  type SalesReportMode,
  type SalesReportOrderInput,
} from '../lib/posSalesReportEngine';

const SAMPLE_ORDERS: SalesReportOrderInput[] = [
  {
    id: 'ord-1',
    consecutivo: 'POS-001',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Ana',
    mesero_nombre: 'Carlos',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    metodo_pago: 'EFECTIVO',
    gran_total: 40000,
    descuento: 0,
    propina: 2000,
    pago_efectivo: 40000,
    efectivo_recibido: 50000,
    cambio_entregado: 10000,
    pagado_at: '2026-12-20T17:10:00.000Z',
    items: [
      {
        producto_id: 'prod-bandeja',
        nombre_producto: 'Bandeja Sola',
        cantidad: 1,
        precio_unitario: 18000,
        subtotal: 18000,
        tarifa_impuesto: 8,
      },
      {
        producto_id: 'prod-menu',
        nombre_producto: 'Menú del Día',
        cantidad: 1,
        precio_unitario: 16000,
        subtotal: 16000,
        tarifa_impuesto: 8,
      },
      {
        producto_id: 'prod-agua',
        nombre_producto: 'Botella de Agua',
        cantidad: 1,
        precio_unitario: 4000,
        subtotal: 4000,
        tarifa_impuesto: 0,
      },
    ],
  },
  {
    id: 'ord-2',
    consecutivo: 'POS-002',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Ana',
    mesero_nombre: 'Laura',
    canal_venta: 'DOMICILIO',
    cliente_nombre: 'Pedro Gómez',
    metodo_pago: 'MIXTO',
    gran_total: 25000,
    costo_domicilio: 3000,
    pago_efectivo: 10000,
    pago_datafono: 10000,
    pago_transferencia: 5000,
    efectivo_recibido: 10000,
    cambio_entregado: 0,
    pagado_at: '2026-12-20T17:25:00.000Z',
    items: [
      {
        producto_id: 'prod-bandeja',
        nombre_producto: 'Bandeja Sola',
        cantidad: 1,
        precio_unitario: 22000,
        subtotal: 22000,
        tarifa_impuesto: 8,
      },
    ],
  },
  {
    id: 'ord-3',
    consecutivo: 'POS-003',
    caja_nombre: 'CAJA 2',
    cajero_nombre: 'Luis',
    mesero_nombre: 'Luis',
    canal_venta: 'MOSTRADOR_LLEVAR',
    metodo_pago: 'CREDITO',
    cliente_nombre: 'María López',
    gran_total: 16000,
    pago_credito: 16000,
    pagado_at: '2026-12-20T17:40:00.000Z',
    items: [
      {
        producto_id: 'prod-menu',
        nombre_producto: 'Menú del Día',
        cantidad: 1,
        precio_unitario: 16000,
        subtotal: 16000,
        tarifa_impuesto: 8,
      },
    ],
  },
  {
    id: 'ord-4',
    consecutivo: 'POS-004',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Ana',
    mesero_nombre: 'Ana',
    canal_venta: 'MOSTRADOR_LLEVAR',
    metodo_pago: 'CONSUMO_INTERNO',
    cliente_nombre: 'Personal Cocina',
    gran_total: 12000,
    pagado_at: '2026-12-20T17:50:00.000Z',
    items: [
      {
        producto_id: 'prod-bandeja',
        nombre_producto: 'Bandeja Sola',
        cantidad: 1,
        precio_unitario: 12000,
        subtotal: 12000,
        tarifa_impuesto: 8,
      },
    ],
  },
];

const SAMPLE_DEVS: SalesReportDevolucionInput[] = [
  {
    id: 'dev-1',
    orden_id: 'ord-1',
    orden_consecutivo: 'POS-001',
    nombre_producto: 'Botella de Agua',
    cantidad_devuelta: 1,
    valor_devuelto: 4000,
    metodo_reembolso: 'EFECTIVO',
    motivo: 'Cambio de bebida',
  },
];

const SAMPLE_ABONOS: SalesReportAbonoInput[] = [
  {
    id: 'ab-1',
    cliente_nombre: 'María López',
    orden_consecutivo: 'POS-003',
    monto: 6000,
    metodo_pago: 'EFECTIVO',
  },
  {
    id: 'ab-2',
    cliente_nombre: 'María López',
    orden_consecutivo: 'POS-003',
    monto: 4000,
    metodo_pago: 'TRANSFERENCIA',
  },
];

describe('posSalesReportEngine (WP-F3-09)', () => {
  it('respeta <= 32 cols en 58mm y <= 42 cols en 80mm con títulos únicos sin "/" en todos los modos y sub-desgloses', () => {
    const configs: Array<{
      mode: SalesReportMode;
      cajaDetail?: 'RESUMIDO' | 'DETALLADO';
      canalDetail?: 'SOLO_COMPROBANTES' | 'COMPROBANTES_CON_DETALLE' | 'INSUMOS_VENDIDOS';
      metodoDetail?: 'COMPROBANTES_Y_VALOR' | 'COMPROBANTES_CON_DETALLE' | 'INSUMOS_CANTIDADES_Y_TOTAL';
    }> = [
      { mode: 'POR_CAJA', cajaDetail: 'RESUMIDO' },
      { mode: 'POR_CAJA', cajaDetail: 'DETALLADO' },
      { mode: 'POR_INSUMO' },
      { mode: 'POR_CANAL', canalDetail: 'SOLO_COMPROBANTES' },
      { mode: 'POR_CANAL', canalDetail: 'COMPROBANTES_CON_DETALLE' },
      { mode: 'POR_CANAL', canalDetail: 'INSUMOS_VENDIDOS' },
      { mode: 'POR_METODO_PAGO', metodoDetail: 'COMPROBANTES_Y_VALOR' },
      { mode: 'POR_METODO_PAGO', metodoDetail: 'COMPROBANTES_CON_DETALLE' },
      { mode: 'POR_METODO_PAGO', metodoDetail: 'INSUMOS_CANTIDADES_Y_TOTAL' },
    ];

    for (const width of [58, 80] as const) {
      const maxCols = width === 58 ? 32 : 42;
      for (const cfg of configs) {
        const res = buildSalesReport({
          fecha: '2026-12-20',
          scopeLabel: 'DIA COMPLETO',
          impresoPor: 'Ana',
          cajaActual: 'CAJA PRINCIPAL',
          anchoMm: width,
          mode: cfg.mode,
          cajaDetail: cfg.cajaDetail,
          canalDetail: cfg.canalDetail,
          metodoDetail: cfg.metodoDetail,
          taxDisplayMode: 'CON_IMPOCONSUMO',
          ordenes: SAMPLE_ORDERS,
          devoluciones: SAMPLE_DEVS,
          abonosCredito: SAMPLE_ABONOS,
        });

        expect(res.title).not.toContain('/');
        for (const line of res.lines) {
          expect(line.length).toBeLessThanOrEqual(maxCols);
        }
        expect(res.text).toContain('MOVIMIENTO DE DINERO');
        expect(res.text).toContain('DISCRIMINACION FISCAL');
        expect(res.text).toContain('TOTAL GENERAL:');
      }
    }
  });

  it('consolida POR_INSUMO sin duplicados y aplica promedio ponderado con "*" cuando varía el precio', () => {
    const res = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_INSUMO',
      taxDisplayMode: 'CON_IMPOCONSUMO',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: SAMPLE_ABONOS,
    });

    // Bandeja Sola (2 unidades en ventas comerciales: 18000 + 22000 = 40000 -> 20000*)
    // Consumo interno NO suma a ventas comerciales
    const bandejas = res.consolidatedItems.filter((r) => r.key === 'id:prod-bandeja');
    expect(bandejas).toHaveLength(1);
    expect(bandejas[0].cantidad).toBe(2);
    expect(bandejas[0].totalOriginalConImpuesto).toBe(40000);
    expect(bandejas[0].precioVariable).toBe(true);
    expect(bandejas[0].precioUnitarioDisplay).toBe(20000);
    expect(res.text).toContain('$20.000*');

    const menus = res.consolidatedItems.filter((r) => r.key === 'id:prod-menu');
    expect(menus).toHaveLength(1);
    expect(menus[0].cantidad).toBe(2);
    expect(menus[0].precioVariable).toBe(false);
    expect(menus[0].totalOriginalConImpuesto).toBe(32000);
  });

  it('blinda PAGO MIXTO agrupándolo en su propia sección sin duplicar cantidades y desglosa movimiento real en el pie', () => {
    const res = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_METODO_PAGO',
      metodoDetail: 'INSUMOS_CANTIDADES_Y_TOTAL',
      taxDisplayMode: 'CON_IMPOCONSUMO',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: SAMPLE_ABONOS,
    });

    expect(res.summary.cantidadPagosMixtos).toBe(1);
    expect(res.text).toContain('MEDIO: PAGO MIXTO (1)');
    // En el resumen financiero del pie SÍ se desglosa en cada medio real
    expect(res.summary.ventasEfectivo).toBe(50000); // 40000 (ord-1) + 10000 (ord-2 mixto)
    expect(res.summary.ventasDatafono).toBe(10000); // 10000 (ord-2 mixto)
    expect(res.summary.ventasTransferencia).toBe(5000); // 5000 (ord-2 mixto)
    expect(res.summary.ventasCredito).toBe(16000); // 16000 (ord-3)

    // Ninguna ocurrencia duplicada de POS-002 en el reporte
    const occurrencesPos002 = res.text.split('POS-002').length - 1;
    expect(occurrencesPos002).toBeLessThanOrEqual(1);
  });

  it('incluye abonos de cartera en el pie financiero sin inflar ventas comerciales ni Impoconsumo', () => {
    const withoutAbonos = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_CAJA',
      cajaDetail: 'RESUMIDO',
      taxDisplayMode: 'CON_IMPOCONSUMO',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: [],
    });

    const withAbonos = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_CAJA',
      cajaDetail: 'RESUMIDO',
      taxDisplayMode: 'CON_IMPOCONSUMO',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: SAMPLE_ABONOS,
    });

    expect(withAbonos.summary.abonosEfectivo).toBe(6000);
    expect(withAbonos.summary.abonosTransferencia).toBe(4000);
    expect(withAbonos.summary.abonosTotal).toBe(10000);
    expect(withAbonos.summary.totalGeneral).toBe(withoutAbonos.summary.totalGeneral);
    expect(withAbonos.summary.impoconsumo8).toBe(withoutAbonos.summary.impoconsumo8);
    expect(withAbonos.summary.baseGravable8).toBe(withoutAbonos.summary.baseGravable8);
  });

  it('garantiza invarianza matemática exacta al alternar CON_IMPOCONSUMO vs SIN_IMPOCONSUMO_BASE', () => {
    const withInc = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_INSUMO',
      taxDisplayMode: 'CON_IMPOCONSUMO',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: SAMPLE_ABONOS,
    });

    const withoutInc = buildSalesReport({
      fecha: '2026-12-20',
      scopeLabel: 'DIA COMPLETO',
      impresoPor: 'Ana',
      cajaActual: 'CAJA PRINCIPAL',
      anchoMm: 80,
      mode: 'POR_INSUMO',
      taxDisplayMode: 'SIN_IMPOCONSUMO_BASE',
      ordenes: SAMPLE_ORDERS,
      devoluciones: SAMPLE_DEVS,
      abonosCredito: SAMPLE_ABONOS,
    });

    // Los precios de insumos gravados (8%) SÍ cambian a precio base
    const menuInc = withInc.consolidatedItems.find((r) => r.key === 'id:prod-menu')!;
    const menuBase = withoutInc.consolidatedItems.find((r) => r.key === 'id:prod-menu')!;
    expect(menuInc.precioUnitarioDisplay).toBe(16000);
    expect(menuBase.precioUnitarioDisplay).toBe(Math.round(16000 / 1.08));
    expect(computeDisplayPriceForTaxMode(16000, 8, 'SIN_IMPOCONSUMO_BASE')).toBe(
      Math.round(16000 / 1.08)
    );

    // Los insumos excluidos (0%) NO cambian
    const aguaInc = withInc.consolidatedItems.find((r) => r.key === 'id:prod-agua')!;
    const aguaBase = withoutInc.consolidatedItems.find((r) => r.key === 'id:prod-agua')!;
    expect(aguaInc.precioUnitarioDisplay).toBe(4000);
    expect(aguaBase.precioUnitarioDisplay).toBe(4000);

    // Invarianza estricta al peso en resumen financiero y fiscal
    expect(withoutInc.summary.totalGeneral).toBe(withInc.summary.totalGeneral);
    expect(withoutInc.summary.ventasEfectivo).toBe(withInc.summary.ventasEfectivo);
    expect(withoutInc.summary.ventasDatafono).toBe(withInc.summary.ventasDatafono);
    expect(withoutInc.summary.ventasTransferencia).toBe(withInc.summary.ventasTransferencia);
    expect(withoutInc.summary.ventasCredito).toBe(withInc.summary.ventasCredito);
    expect(withoutInc.summary.abonosTotal).toBe(withInc.summary.abonosTotal);
    expect(withoutInc.summary.baseGravable8).toBe(withInc.summary.baseGravable8);
    expect(withoutInc.summary.impoconsumo8).toBe(withInc.summary.impoconsumo8);
    expect(withoutInc.summary.excluido0).toBe(withInc.summary.excluido0);
    expect(withoutInc.summary.propina0).toBe(withInc.summary.propina0);
  });
});

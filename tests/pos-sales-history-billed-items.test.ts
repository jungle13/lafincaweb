import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PosSalesHistoryView, {
  getBilledTicketItems,
  isPostPaymentAnnulledTicket,
} from '@/components/pos/PosSalesHistoryView';
import type { DevolucionDia, PosOrden, PosOrdenItem } from '@/components/pos/types';

function makeItem(overrides: Partial<PosOrdenItem> & Pick<PosOrdenItem, 'id' | 'nombre_producto'>): PosOrdenItem {
  return {
    orden_id: 'ord-1',
    producto_id: `prod-${overrides.id}`,
    codigo_producto: `COD-${overrides.id}`,
    categoria: 'PLATOS',
    estacion_comanda: 'COCINA_PARRILLA',
    unidad: 'UND',
    cantidad: 1,
    precio_unitario: 10000,
    subtotal: 10000,
    notas_comanda: null,
    estado_comanda: 'COMANDADO',
    ...overrides,
  };
}

function makeOrden(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'POS-00100',
    fecha: '2026-12-15',
    caja_nombre: 'CAJA PRINCIPAL',
    sesion_caja_id: 'ses-1',
    cajero_nombre: 'Eliana',
    mesero_nombre: 'Carlos',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    observaciones: null,
    subtotal_bruto: 20000,
    descuento: 0,
    propina: 0,
    gran_total: 20000,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 20000,
    pago_datafono: 0,
    pago_transferencia: 0,
    pago_credito: 0,
    estado: 'FACTURADA',
    precuenta_impresa_veces: 0,
    created_at: '2026-12-15T12:00:00.000Z',
    pagado_at: '2026-12-15T12:20:00.000Z',
    items: [],
    ...overrides,
  };
}

function makeDev(overrides: Partial<DevolucionDia> = {}): DevolucionDia {
  return {
    id: 'dev-1',
    fecha: '2026-12-15',
    orden_id: 'ord-1',
    orden_consecutivo: 'POS-00100',
    caja_nombre: 'CAJA PRINCIPAL',
    sesion_caja_id: 'ses-1',
    item_id: 'it-cobrado-2',
    nombre_producto: 'Limonada Natural',
    cantidad_devuelta: 1,
    valor_devuelto: 8000,
    metodo_reembolso: 'EFECTIVO',
    motivo: 'Cambio de bebida',
    afecta_costo: true,
    created_at: '2026-12-15T12:25:00.000Z',
    ...overrides,
  };
}

describe('F5 Detalle de Ticket — Filtro Ítems Cobrados vs Pre-Cobro', () => {
  it('1) excluye ítems ANULADO pre-cobro, suma $20.000 cobrados y bloquea re-devolución de ítem devuelto post-pago', () => {
    const preAnulado1 = makeItem({
      id: 'it-pre-1',
      nombre_producto: 'Bandeja Pre-Cobro Errada 1',
      precio_unitario: 20000,
      subtotal: 20000,
      estado_comanda: 'ANULADO',
      estado_kds: 'CANCELADO',
      anulado_por: 'Eliana',
      motivo_anulacion: 'Error digitación antes de cobrar',
    });
    const preAnulado2 = makeItem({
      id: 'it-pre-2',
      nombre_producto: 'Bandeja Pre-Cobro Errada 2',
      precio_unitario: 20000,
      subtotal: 20000,
      estado_comanda: 'ANULADO',
      estado_kds: 'CANCELADO',
      anulado_por: 'Eliana',
      motivo_anulacion: 'Cliente cambió pedido',
    });
    const cobrado1 = makeItem({
      id: 'it-cobrado-1',
      nombre_producto: 'Churrasco Mediano',
      precio_unitario: 12000,
      subtotal: 12000,
      estado_comanda: 'COMANDADO',
    });
    const cobrado2 = makeItem({
      id: 'it-cobrado-2',
      nombre_producto: 'Limonada Natural',
      precio_unitario: 8000,
      subtotal: 8000,
      estado_comanda: 'COMANDADO',
    });

    const orden = makeOrden({
      id: 'ord-mix-20k',
      gran_total: 20000,
      subtotal_bruto: 20000,
      items: [preAnulado1, preAnulado2, cobrado1, cobrado2],
    });
    const dev = makeDev({
      orden_id: 'ord-mix-20k',
      item_id: 'it-cobrado-2',
      nombre_producto: 'Limonada Natural',
      cantidad_devuelta: 1,
      valor_devuelto: 8000,
    });

    const billed = getBilledTicketItems(orden, [dev]);
    expect(billed.map((i) => i.id)).toEqual(['it-cobrado-1', 'it-cobrado-2']);
    expect(billed.reduce((acc, i) => acc + i.subtotal, 0)).toBe(20000);

    const html = renderToStaticMarkup(
      React.createElement(PosSalesHistoryView, {
        currentCajaNombre: 'CAJA PRINCIPAL',
        cajasAbiertasHoy: ['CAJA PRINCIPAL'],
        ordenesFacturadas: [orden],
        consumosInternosHoy: [],
        devolucionesDia: [dev],
        initialSelectedOrdenId: 'ord-mix-20k',
        busyAction: false,
        onReimprimirOrden: vi.fn(async () => {}),
        onDevolverItem: vi.fn(async () => {}),
        onDevolverTicketCompleto: vi.fn(async () => {}),
      })
    );

    expect(html).not.toContain('Bandeja Pre-Cobro Errada 1');
    expect(html).not.toContain('Bandeja Pre-Cobro Errada 2');
    expect(html).toContain('Churrasco Mediano');
    expect(html).toContain('Limonada Natural');
    expect(html).toContain('DEVUELTO');
    expect(html).toContain('✓ Devuelto');

    // Solo debe existir un botón "Devolver" por ítem (para Churrasco Mediano), además de "Devolver Ticket Completo"
    const itemReturnButtons = html.match(/>(?:<svg[^>]*>.*?<\/svg>)?\s*Devolver<\/button>/g) || [];
    expect(itemReturnButtons).toHaveLength(1);
    expect(html).toContain('Devolver Ticket Completo');
  });

  it('2) ticket $20.000 devuelto al 100% post-pago: suma visual $20.000, cero botones Devolver y badge ✓ Ticket Devuelto', () => {
    const preAnulado1 = makeItem({
      id: 'it-pre-a',
      nombre_producto: 'Plato Pre-Cobro 1',
      precio_unitario: 20000,
      subtotal: 20000,
      estado_comanda: 'ANULADO',
      anulado_por: 'Eliana',
      motivo_anulacion: 'Error previo',
    });
    const preAnulado2 = makeItem({
      id: 'it-pre-b',
      nombre_producto: 'Plato Pre-Cobro 2',
      precio_unitario: 20000,
      subtotal: 20000,
      estado_comanda: 'ANULADO',
      anulado_por: 'Eliana',
      motivo_anulacion: 'Error previo 2',
    });
    const cobrado = makeItem({
      id: 'it-cobrado-full',
      nombre_producto: 'Punta de Anca',
      precio_unitario: 20000,
      subtotal: 20000,
      estado_comanda: 'COMANDADO',
    });

    const ordenDevuelta = makeOrden({
      id: 'ord-dev-100',
      estado: 'DEVUELTA',
      gran_total: 20000,
      subtotal_bruto: 20000,
      items: [preAnulado1, preAnulado2, cobrado],
    });
    const devFull = makeDev({
      id: 'dev-full-1',
      orden_id: 'ord-dev-100',
      item_id: 'it-cobrado-full',
      nombre_producto: 'Punta de Anca',
      cantidad_devuelta: 1,
      valor_devuelto: 20000,
    });

    const billed = getBilledTicketItems(ordenDevuelta, [devFull]);
    expect(billed).toHaveLength(1);
    expect(billed[0].subtotal).toBe(20000);

    const html = renderToStaticMarkup(
      React.createElement(PosSalesHistoryView, {
        currentCajaNombre: 'CAJA PRINCIPAL',
        cajasAbiertasHoy: ['CAJA PRINCIPAL'],
        ordenesFacturadas: [ordenDevuelta],
        consumosInternosHoy: [],
        devolucionesDia: [devFull],
        initialSelectedOrdenId: 'ord-dev-100',
        busyAction: false,
        onReimprimirOrden: vi.fn(async () => {}),
        onDevolverItem: vi.fn(async () => {}),
        onDevolverTicketCompleto: vi.fn(async () => {}),
      })
    );

    expect(html).not.toContain('Plato Pre-Cobro 1');
    expect(html).not.toContain('Plato Pre-Cobro 2');
    expect(html).toContain('Punta de Anca');
    expect(html).toContain('✓ Ticket Devuelto');
    expect(html).toContain('✓ Devuelto');
    expect(html).not.toContain('Devolver Ticket Completo');
    const itemReturnButtons = html.match(/>(?:<svg[^>]*>.*?<\/svg>)?\s*Devolver<\/button>/g) || [];
    expect(itemReturnButtons).toHaveLength(0);
  });

  it('3) excluye anulados pre-cobro al reimprimir, descarta orden cancelada sin cobro y renderiza ANULADO POST-PAGO sin botón Devolver', () => {
    const canceladaSinCobro = makeOrden({
      id: 'ord-cancel-precobro',
      consecutivo: 'POS-00099',
      estado: 'ANULADA',
      pagado_at: null,
      pagos_detalle: [],
      observaciones: null,
      items: [
        makeItem({
          id: 'it-cancel-1',
          nombre_producto: 'Sopa Cancelada Sin Cobro',
          estado_comanda: 'ANULADO',
          anulado_por: 'Eliana',
          motivo_anulacion: 'Mesa se retiró',
        }),
      ],
    });

    expect(isPostPaymentAnnulledTicket(canceladaSinCobro)).toBe(false);
    expect(getBilledTicketItems(canceladaSinCobro)).toEqual([]);

    const anuladaPostPago = makeOrden({
      id: 'ord-anulada-post',
      consecutivo: 'POS-00101',
      estado: 'ANULADA',
      pagado_at: '2026-12-15T13:00:00.000Z',
      observaciones: '[ANULADO por Eliana: Error en medio de pago]',
      items: [
        makeItem({
          id: 'it-pre-ignored',
          nombre_producto: 'Producto Pre-Cobro Descartado',
          estado_comanda: 'ANULADO',
          anulado_por: 'Mesero',
          motivo_anulacion: 'Equivocado antes de pagar',
        }),
        makeItem({
          id: 'it-post-annulled',
          nombre_producto: 'Sobrebarriga a la Plancha',
          precio_unitario: 20000,
          subtotal: 20000,
          estado_comanda: 'ANULADO',
          anulado_por: null,
          motivo_anulacion: null,
        }),
      ],
    });

    expect(isPostPaymentAnnulledTicket(anuladaPostPago)).toBe(true);
    const billedPostAnnulled = getBilledTicketItems(anuladaPostPago);
    expect(billedPostAnnulled.map((i) => i.id)).toEqual(['it-post-annulled']);

    const html = renderToStaticMarkup(
      React.createElement(PosSalesHistoryView, {
        currentCajaNombre: 'CAJA PRINCIPAL',
        cajasAbiertasHoy: ['CAJA PRINCIPAL'],
        ordenesFacturadas: [],
        consumosInternosHoy: [],
        ordenesAnuladas: [canceladaSinCobro, anuladaPostPago],
        devolucionesDia: [],
        initialSelectedOrdenId: 'ord-anulada-post',
        busyAction: false,
        onReimprimirOrden: vi.fn(async () => {}),
        onDevolverItem: vi.fn(async () => {}),
        onDevolverTicketCompleto: vi.fn(async () => {}),
      })
    );

    expect(html).not.toContain('Producto Pre-Cobro Descartado');
    expect(html).not.toContain('Sopa Cancelada Sin Cobro');
    expect(html).toContain('Sobrebarriga a la Plancha');
    expect(html).toContain('ANULADO POST-PAGO');
    expect(html).not.toContain('Devolver Ticket Completo');
    const itemReturnButtons = html.match(/>(?:<svg[^>]*>.*?<\/svg>)?\s*Devolver<\/button>/g) || [];
    expect(itemReturnButtons).toHaveLength(0);
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PosReturnsModal from '@/components/pos/PosReturnsModal';
import type { PosOrden } from '@/components/pos/types';
import {
  buildPosReturnRpcPayload,
  computeExpectedCashAfterReturns,
  normalizeReturnManualAmount,
  shouldOpenDrawerOnReturn,
  simulateReturnDistribution,
} from '@/lib/posReturnsEngine';

describe('Devoluciones POS — Monto $0, Imputación a Costo y Arqueo', () => {
  it('1) preserva explícitamente valor_devuelto_manual = 0 (nunca lo sobrescribe por $14.500)', () => {
    expect(normalizeReturnManualAmount(0)).toBe(0);
    expect(normalizeReturnManualAmount('0')).toBe(0);
    expect(normalizeReturnManualAmount(undefined)).toBeUndefined();
    expect(normalizeReturnManualAmount('')).toBeUndefined();

    const payloadItem = buildPosReturnRpcPayload(
      {
        orden_id: 'ord-menu-1',
        item_id: 'item-prot-1',
        cantidad_devuelta: 1,
        valor_devuelto_manual: 0,
        afecta_costo: true,
        motivo: 'Cambio de plato sin reembolso',
      },
      {
        es_ticket_completo: false,
        fecha: '2026-12-15',
        caja_nombre: 'CAJA PRINCIPAL',
        cajero_nombre: 'Eliana',
      }
    );

    expect(payloadItem.valor_devuelto_manual).toBe(0);
    expect(payloadItem.afecta_costo).toBe(true);
    expect(shouldOpenDrawerOnReturn(0)).toBe(false);

    const payloadTicket = buildPosReturnRpcPayload(
      {
        orden_id: 'ord-menu-1',
        valor_devuelto_manual: 0,
        afecta_costo: false,
        motivo: 'Cortesía / ajuste en $0',
      },
      {
        es_ticket_completo: true,
        fecha: '2026-12-15',
        caja_nombre: 'CAJA PRINCIPAL',
        cajero_nombre: 'Eliana',
      }
    );

    expect(payloadTicket.valor_devuelto_manual).toBe(0);
    expect(payloadTicket.afecta_costo).toBe(false);

    // Simulación sobre Menú del Día ($14.500 Proteína + $0 Sopa + $0 Principio)
    const distZero = simulateReturnDistribution(
      [
        { id: 'it-prot', cantidad: 1, precio_unitario: 14500 },
        { id: 'it-sopa', cantidad: 1, precio_unitario: 0 },
        { id: 'it-prin', cantidad: 1, precio_unitario: 0 },
      ],
      0
    );
    expect(distZero).toEqual([
      { id: 'it-prot', valor_devuelto: 0 },
      { id: 'it-prin', valor_devuelto: 0 },
      { id: 'it-sopa', valor_devuelto: 0 },
    ]);
    expect(distZero.reduce((a, r) => a + r.valor_devuelto, 0)).toBe(0);
  });

  it('2) aplica round_cop_50 en monto manual parcial y conserva total teórico cuando se omite', () => {
    expect(normalizeReturnManualAmount(7233)).toBe(7250);
    expect(shouldOpenDrawerOnReturn(7233)).toBe(true);
    expect(shouldOpenDrawerOnReturn(undefined)).toBe(true);

    const distDefault = simulateReturnDistribution(
      [
        { id: 'it-prot', cantidad: 1, precio_unitario: 14500 },
        { id: 'it-sopa', cantidad: 1, precio_unitario: 0 },
      ],
      undefined
    );
    expect(distDefault.reduce((a, r) => a + r.valor_devuelto, 0)).toBe(14500);

    const distPartial = simulateReturnDistribution(
      [
        { id: 'it-1', cantidad: 1, precio_unitario: 10000 },
        { id: 'it-2', cantidad: 1, precio_unitario: 4500 },
      ],
      7233
    );
    expect(distPartial.reduce((a, r) => a + r.valor_devuelto, 0)).toBe(7250);
  });

  it('3) propaga afecta_costo true/false y renderiza pregunta obligatoria en PosReturnsModal', () => {
    const withCost = buildPosReturnRpcPayload(
      { orden_id: 'ord-1', item_id: 'it-1', afecta_costo: true },
      { es_ticket_completo: false, fecha: '2026-12-15', caja_nombre: 'CAJA PRINCIPAL', cajero_nombre: 'Eliana' }
    );
    const withoutCost = buildPosReturnRpcPayload(
      { orden_id: 'ord-1', item_id: 'it-1', afecta_costo: false },
      { es_ticket_completo: false, fecha: '2026-12-15', caja_nombre: 'CAJA PRINCIPAL', cajero_nombre: 'Eliana' }
    );
    const legacyDefault = buildPosReturnRpcPayload(
      { orden_id: 'ord-1', item_id: 'it-1' },
      { es_ticket_completo: false, fecha: '2026-12-15', caja_nombre: 'CAJA PRINCIPAL', cajero_nombre: 'Eliana' }
    );

    expect(withCost.afecta_costo).toBe(true);
    expect(withoutCost.afecta_costo).toBe(false);
    expect(legacyDefault.afecta_costo).toBe(true);

    const ordenSample: PosOrden = {
      id: 'ord-1',
      consecutivo: 'POS-261215-00010',
      fecha: '2026-12-15',
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'Eliana',
      mesero_nombre: 'Carlos',
      canal_venta: 'SALON_MESA',
      mesa_numero: 2,
      cliente_nombre: null,
      cliente_telefono: null,
      cliente_direccion: null,
      domiciliario_nombre: null,
      costo_domicilio: 0,
      estado_domicilio: null,
      subtotal_bruto: 14500,
      descuento: 0,
      propina: 0,
      gran_total: 14500,
      metodo_pago: 'EFECTIVO',
      pago_efectivo: 14500,
      pago_datafono: 0,
      pago_transferencia: 0,
      estado: 'FACTURADA',
      precuenta_impresa_veces: 0,
      items: [
        {
          id: 'it-1',
          orden_id: 'ord-1',
          producto_id: 'p-1',
          codigo_producto: '100',
          nombre_producto: 'Almuerzo del Día',
          categoria: 'MENU DEL DIA',
          estacion_comanda: 'COCINA_PARRILLA',
          cantidad: 1,
          unidad: 'Und',
          precio_unitario: 14500,
          subtotal: 14500,
          notas_comanda: null,
          estado_comanda: 'ENTREGADO',
        },
      ],
    };

    const html = renderToStaticMarkup(
      React.createElement(PosReturnsModal, {
        ordenesFacturadas: [ordenSample],
        devolucionesDia: [],
        busyAction: false,
        onClose: vi.fn(),
        onReimprimirOrden: vi.fn(),
        onDevolverItem: vi.fn(),
      })
    );
    expect(html).toContain('Almuerzo del Día');
    expect(html).toContain('Devolver');
  });

  it('4) respeta la fórmula canónica de arqueo (rpc_calcular_cierre_caja) con devoluciones en $0 y $14.500', () => {
    const esperadoConCero = computeExpectedCashAfterReturns({
      efectivoInicial: 200_000,
      ventasEfectivo: 14_500,
      devolucionesEfectivo: [{ valor_devuelto: 0, metodo_reembolso: 'EFECTIVO' }],
    });
    expect(esperadoConCero).toBe(214_500);

    const esperadoConReembolso = computeExpectedCashAfterReturns({
      efectivoInicial: 200_000,
      ventasEfectivo: 14_500,
      devolucionesEfectivo: [{ valor_devuelto: 14_500, metodo_reembolso: 'EFECTIVO' }],
    });
    expect(esperadoConReembolso).toBe(200_000);
  });
});

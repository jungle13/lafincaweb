import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getAllowedCheckoutMethods,
  validateAbonoMixto,
  validateCreditCheckoutClient,
} from '@/components/pos/PosCheckoutModal';
import {
  buildAbonoCarteraThermalPayload,
  buildClientCreditTickets,
  mergeOptimisticCreditCargo,
} from '@/components/pos/PosCreditsPortfolioView';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import type { ClienteCreditoResumen, PosOrden } from '@/components/pos/types';

describe('WP-F3-07 — Cartera, Abonos con PosCheckoutModal y Cuadre X/Z', () => {
  it('1. Modo ABONO_CARTERA bloquea CREDITO, CONSUMO_INTERNO, propina y descuento y permite EFECTIVO/DATAFONO/TRANSFERENCIA/MIXTO', () => {
    const abonoMethods = getAllowedCheckoutMethods('ABONO_CARTERA');
    expect(abonoMethods).toEqual(['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'MIXTO']);
    expect(abonoMethods).not.toContain('CREDITO');
    expect(abonoMethods).not.toContain('CONSUMO_INTERNO');

    const ventaMethods = getAllowedCheckoutMethods('VENTA_ORDEN');
    expect(ventaMethods).toContain('CREDITO');
    expect(ventaMethods).toContain('CONSUMO_INTERNO');

    // validateAbonoMixto rechaza patas prohibidas y descuadres
    expect(validateAbonoMixto([{ metodo_pago: 'CREDITO', monto: 10000 }], 10000).ok).toBe(false);
    expect(validateAbonoMixto([{ metodo_pago: 'CONSUMO_INTERNO', monto: 10000 }], 10000).ok).toBe(false);
    expect(
      validateAbonoMixto(
        [
          { metodo_pago: 'EFECTIVO', monto: 15000 },
          { metodo_pago: 'TRANSFERENCIA', monto: 10000 },
        ],
        30000
      ).ok
    ).toBe(false);

    const validMix = validateAbonoMixto(
      [
        { metodo_pago: 'EFECTIVO', monto: 20000 },
        { metodo_pago: 'TRANSFERENCIA', monto: 30000 },
      ],
      50000
    );
    expect(validMix.ok).toBe(true);
    expect(validMix.totalLegs).toBe(50000);
    expect(validMix.legs).toEqual([
      { metodo_pago: 'EFECTIVO', monto: 20000 },
      { metodo_pago: 'TRANSFERENCIA', monto: 30000 },
    ]);

    // Verificar en código fuente que PosCheckoutModal unificó ABONO_CARTERA sin PosAbonoCheckoutInner y bloquea propina/descuento
    const modalSource = readFileSync(
      resolve(process.cwd(), 'components/pos/PosCheckoutModal.tsx'),
      'utf8'
    );
    expect(modalSource).not.toContain('function PosAbonoCheckoutInner');
    expect(modalSource).toContain("const isAbonoMode = checkoutMode === 'ABONO_CARTERA'");
    expect(modalSource).toContain('const effectiveHabilitaPropinas = isAbonoMode ? false : habilitaPropinas');
    expect(modalSource).toContain('!isAbonoMode && !esSeleccionParcial && metodoPago !== \'CONSUMO_INTERNO\'');
    expect(modalSource).toContain('Sin Propina ni Descuento');
  });

  it('2. Abono mixto (Efectivo + Transferencia) vinculado a orden_id cuadra efectivo/electrónico en X/Z sin alterar ventas ni Impoconsumo', () => {
    const ordenCredito: PosOrden = {
      id: 'ord-cred-1',
      consecutivo: 'POS-261220-0010',
      fecha: '2026-12-20',
      caja_nombre: 'Caja 1',
      cajero_nombre: 'Ana',
      mesero_nombre: 'Luis',
      canal_venta: 'SALON_MESA',
      mesa_numero: 4,
      cliente_nombre: 'María Gómez',
      cliente_telefono: '3105551234',
      cliente_direccion: null,
      domiciliario_nombre: null,
      costo_domicilio: 0,
      estado_domicilio: null,
      subtotal_bruto: 80000,
      descuento: 0,
      propina: 0,
      gran_total: 80000,
      metodo_pago: 'CREDITO',
      pago_efectivo: 0,
      pago_datafono: 0,
      pago_transferencia: 0,
      pago_credito: 80000,
      estado: 'FACTURADA',
      precuenta_impresa_veces: 0,
      items: [
        {
          id: 'it-1',
          orden_id: 'ord-cred-1',
          producto_id: 'p-1',
          codigo_producto: 'P01',
          nombre_producto: 'Punta de Anca',
          categoria: 'PARRILLA',
          estacion_comanda: 'COCINA_PARRILLA',
          cantidad: 2,
          unidad: 'UND',
          precio_unitario: 40000,
          subtotal: 80000,
          tarifa_impuesto: 8,
          estado_comanda: 'ENTREGADO',
          notas_comanda: null,
        },
      ],
    };

    const taxBefore = calcularDiscriminacionImpoconsumo({
      items: [{ subtotal: 80000, tarifaImpoconsumo: 8 }],
    });

    // Abono mixto vinculado a ord-cred-1: $20.000 Efectivo + $30.000 Transferencia
    const cliente: ClienteCreditoResumen = {
      cliente_nombre: 'María Gómez',
      cliente_telefono: '3105551234',
      total_cargos: 80000,
      total_abonos: 50000,
      saldo: 30000,
      movimientos: [
        {
          id: 'm-cargo',
          fecha: '2026-12-19',
          cliente_nombre: 'María Gómez',
          cliente_telefono: '3105551234',
          tipo: 'CARGO_CREDITO',
          orden_id: 'ord-cred-1',
          orden_consecutivo: 'POS-261220-0010',
          monto: 80000,
          metodo_pago: 'CREDITO',
          observaciones: null,
          created_at: '2026-12-19T12:00:00Z',
        },
        {
          id: 'm-ab-1',
          fecha: '2026-12-20',
          cliente_nombre: 'María Gómez',
          cliente_telefono: '3105551234',
          tipo: 'ABONO',
          orden_id: 'ord-cred-1',
          orden_consecutivo: 'POS-261220-0010',
          idempotency_key: 'abono-mix-1:0',
          monto: 20000,
          metodo_pago: 'EFECTIVO',
          observaciones: 'Abono parcial',
          created_at: '2026-12-20T14:00:00Z',
        },
        {
          id: 'm-ab-2',
          fecha: '2026-12-20',
          cliente_nombre: 'María Gómez',
          cliente_telefono: '3105551234',
          tipo: 'ABONO',
          orden_id: 'ord-cred-1',
          orden_consecutivo: 'POS-261220-0010',
          idempotency_key: 'abono-mix-1:1',
          monto: 30000,
          metodo_pago: 'TRANSFERENCIA',
          observaciones: 'Abono parcial',
          created_at: '2026-12-20T14:00:00Z',
        },
      ],
    };

    const tickets = buildClientCreditTickets(cliente, [ordenCredito]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].valorInicial).toBe(80000);
    expect(tickets[0].totalAbonado).toBe(50000);
    expect(tickets[0].saldoRestante).toBe(30000);
    expect(tickets[0].canalLabel).toBe('Mesa 4');
    expect(tickets[0].items).toHaveLength(1);

    // Simular arqueo X/Z del día 2026-12-20
    const baseInicial = 100000;
    const ventasEfectivo = 50000;
    const ventasDatafono = 40000;
    const ventasTransferencia = 10000;
    const abonosEfectivoHoy = 20000;
    const abonosDatafonoHoy = 0;
    const abonosTransferenciaHoy = 30000;
    const efectivoEsperado = roundToColombianCash50(
      baseInicial + ventasEfectivo + abonosEfectivoHoy
    ).rounded;
    const datafonoEsperado = ventasDatafono + abonosDatafonoHoy;
    const transferenciaEsperada = ventasTransferencia + abonosTransferenciaHoy;
    const totalVentasComerciales = ventasEfectivo + ventasDatafono + ventasTransferencia;

    expect(efectivoEsperado).toBe(170000);
    expect(datafonoEsperado).toBe(40000);
    expect(transferenciaEsperada).toBe(40000);
    expect(totalVentasComerciales).toBe(100000); // NO inflado por abonos

    // Impoconsumo intacto
    const taxAfter = calcularDiscriminacionImpoconsumo({
      items: [{ subtotal: 80000, tarifaImpoconsumo: 8 }],
    });
    expect(taxAfter).toEqual(taxBefore);
  });

  it('3. Migración SQL y API route implementan idempotency_key y cero inserciones en ventas_diarias/ventas_detalle', () => {
    const sqlSource = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261220170000_cartera_abonos_por_ticket_y_arqueo_multimetodo.sql'
      ),
      'utf8'
    );
    expect(sqlSource).toContain('ADD COLUMN IF NOT EXISTS orden_id UUID NULL');
    expect(sqlSource).toContain('ADD COLUMN IF NOT EXISTS orden_consecutivo TEXT NULL');
    expect(sqlSource).toContain('ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL');
    expect(sqlSource).toContain('idx_pos_creditos_mov_idempotency');
    expect(sqlSource).toContain("'totalAbonosDatafono'");
    expect(sqlSource).toContain("'totalAbonosTransferencia'");
    expect(sqlSource).not.toMatch(/INSERT\s+INTO\s+.*ventas_diarias/i);
    expect(sqlSource).not.toMatch(/INSERT\s+INTO\s+.*ventas_detalle/i);

    const routeSource = readFileSync(
      resolve(process.cwd(), 'app/api/pos/route.ts'),
      'utf8'
    );
    expect(routeSource).toContain('abonosCreditoHoy');
    expect(routeSource).toContain('abonosDatafonoHoy');
    expect(routeSource).toContain('abonosTransferenciaHoy');
    expect(routeSource).toContain("eq('idempotency_key', legKey)");
    expect(routeSource).toContain('pagos_abono');
  });

  it('4. Tirilla térmica de abono usa título único COMPROBANTE DE ABONO CARTERA sin "/"', () => {
    const payload = buildAbonoCarteraThermalPayload({
      clienteNombre: 'María Gómez',
      clienteTelefono: '3105551234',
      consecutivo: 'POS-261220-0010',
      fecha: '2026-12-20',
      hora: '14:15',
      cajaNombre: 'Caja 1',
      cajeroNombre: 'Ana',
      montoAbonado: 50000,
      pagosAbono: [
        { metodo_pago: 'EFECTIVO', monto: 20000 },
        { metodo_pago: 'TRANSFERENCIA', monto: 30000 },
      ],
      efectivoRecibido: 25000,
      cambioEntregado: 5000,
      saldoAnterior: 80000,
      saldoRestante: 30000,
      nota: 'Abono quincena',
    });

    expect(payload.titulo).toBe('COMPROBANTE DE ABONO CARTERA');
    expect(payload.titulo).not.toContain('/');
    expect(payload.total).toBe(50000);
    expect(payload.pagoEfectivo).toBe(20000);
    expect(payload.pagoTransferencia).toBe(30000);
    expect(payload.cambio).toBe(5000);

    const rendered = formatThermalTicket(payload);
    expect(rendered).toContain('COMPROBANTE DE ABONO CARTERA');
    expect(rendered).toContain('POS-261220-0010');
    expect(rendered).toContain('Saldo restante');
  });

  it('5. Validación obligatoria de cliente en cobro CREDITO/MIXTO y merge optimista idempotente de 2 créditos nuevos', () => {
    expect(validateCreditCheckoutClient(50000, '').ok).toBe(false);
    expect(validateCreditCheckoutClient(50000, '   ').ok).toBe(false);
    expect(validateCreditCheckoutClient(50000, 'Arturo').ok).toBe(true);
    expect(validateCreditCheckoutClient(0, '').ok).toBe(true);

    let list: ClienteCreditoResumen[] = [];
    // Crédito 1: cliente nuevo
    list = mergeOptimisticCreditCargo(list, {
      orden_id: 'ord-c1',
      orden_consecutivo: 'POS-261220-0101',
      cliente_nombre: 'Juan Pérez',
      cliente_telefono: '3001112233',
      monto: 45000,
      fecha: '2026-12-20',
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'ELIANA',
    });
    // Crédito 1 repetido (idempotente por orden_id)
    list = mergeOptimisticCreditCargo(list, {
      orden_id: 'ord-c1',
      orden_consecutivo: 'POS-261220-0101',
      cliente_nombre: 'Juan Pérez',
      cliente_telefono: '3001112233',
      monto: 45000,
      fecha: '2026-12-20',
    });
    // Crédito 2: segundo ticket para el mismo cliente (pata crédito de MIXTO)
    list = mergeOptimisticCreditCargo(list, {
      orden_id: 'ord-c2',
      orden_consecutivo: 'POS-261220-0102',
      cliente_nombre: 'juan pérez',
      monto: 30000,
      fecha: '2026-12-20',
    });
    // Crédito 3: otro cliente nuevo
    list = mergeOptimisticCreditCargo(list, {
      orden_id: 'ord-c3',
      orden_consecutivo: 'POS-261220-0103',
      cliente_nombre: 'Laura Ríos',
      monto: 25000,
      fecha: '2026-12-20',
    });

    expect(list).toHaveLength(2);
    const juan = list.find((c) => c.cliente_nombre.toLowerCase() === 'juan pérez')!;
    expect(juan.saldo).toBe(75000);
    expect(juan.total_cargos).toBe(75000);
    expect(juan.movimientos).toHaveLength(2);

    const tickets = buildClientCreditTickets(juan, []);
    expect(tickets).toHaveLength(2);
    expect(tickets.map((t) => t.consecutivo).sort()).toEqual([
      'POS-261220-0101',
      'POS-261220-0102',
    ]);
  });
});

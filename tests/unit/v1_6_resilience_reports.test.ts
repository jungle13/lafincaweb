import { describe, expect, it, beforeEach } from 'vitest';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { getTableWaiters, getDeliveryDrivers } from '@/lib/staffFilters';
import {
  clearPrintGuardCache,
  computePrintFingerprint,
  formatDetailedSalesStripTicket,
  sendRawTicketOutput,
} from '@/lib/posHardwareBridge';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';

describe('ELIANA POS v1.6.0 — Moneda COP, Personal Real, PrintGuard y Tira F5', () => {
  beforeEach(() => {
    clearPrintGuardCache();
  });

  it('redondea efectivo esperado y devoluciones impares a múltiplos de $50 COP', () => {
    expect(roundToColombianCash50(367667).rounded).toBe(367650);
    expect(roundToColombianCash50(20333).rounded).toBe(20350);
    expect(roundToColombianCash50(50450).rounded).toBe(50450);
    expect(roundToColombianCash50(0).rounded).toBe(0);
  });

  it('filtra Alt+M estrictamente a cargo Servicio y domicilios a Domiciliario', () => {
    const staff = [
      { id: '1', username: 'ana', nombre_cajero: 'ANA', cargo_area: 'Cocinero' },
      { id: '2', username: 'juan', nombre_cajero: 'JUAN DAVID', cargo_area: 'Bodega' },
      { id: '3', username: 'pepe', nombre_cajero: 'PEPE DOMI', cargo_area: 'Domiciliario' },
      { id: '4', username: 'carolina', nombre_cajero: 'CAROLINA', cargo_area: 'Servicio' },
      { id: '5', username: 'daniela', nombre_cajero: 'DANIELA', cargo_area: 'Servicio' },
    ];

    const waiters = getTableWaiters(staff as any);
    expect(waiters.map((w) => w.nombre_cajero)).toEqual(['CAROLINA', 'DANIELA']);

    const drivers = getDeliveryDrivers(staff as any);
    expect(drivers.map((d) => d.nombre_cajero)).toEqual(['PEPE DOMI']);
  });

  it('PrintGuard bloquea duplicados en <10s pero permite reimpresión explícita con allowDuplicate', async () => {
    const cfg = { ...DEFAULT_ELIANA_POS_CONFIG, modoOffline: true };
    const fp1 = computePrintFingerprint('FACTURA POS', 'CONTENIDO UNICO', 'POS-1');
    const fp2 = computePrintFingerprint('FACTURA POS', 'CONTENIDO UNICO', 'POS-1');
    expect(fp1).toBe(fp2);

    const first = await sendRawTicketOutput(
      'FACTURA POS',
      'CONTENIDO TEST PRINTGUARD',
      cfg,
      undefined,
      { categoria: 'Comprobantes_de_Pago', consecutivo: 'POS-999' }
    );
    expect(first.ok).toBe(true);
    expect(first.deduplicated).toBeUndefined();

    const second = await sendRawTicketOutput(
      'FACTURA POS',
      'CONTENIDO TEST PRINTGUARD',
      cfg,
      undefined,
      { categoria: 'Comprobantes_de_Pago', consecutivo: 'POS-999' }
    );
    expect(second.ok).toBe(true);
    expect(second.deduplicated).toBe(true);

    const forced = await sendRawTicketOutput(
      'FACTURA POS',
      'CONTENIDO TEST PRINTGUARD',
      cfg,
      undefined,
      { categoria: 'Comprobantes_de_Pago', consecutivo: 'POS-999' },
      { allowDuplicate: true }
    );
    expect(forced.ok).toBe(true);
    expect(forced.deduplicated).toBeUndefined();
  });

  it('formatea la tira detallada F5 agrupada por turno con detalle de ítems, medios y devoluciones', () => {
    const strip = formatDetailedSalesStripTicket({
      fecha: '2026-12-02',
      scopeLabel: 'TODO EL DIA POR TURNOS',
      impresoPor: 'ADMIN',
      cajaActual: 'CAJA PRINCIPAL',
      sesiones: [
        {
          id: 'ses-1',
          numero_turno: 1,
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'ELIANA',
          hora_apertura: '2026-12-02T13:00:00Z',
        },
      ],
      ordenes: [
        {
          id: 'ord-1',
          consecutivo: 'POS-261202-001',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'ELIANA',
          mesero_nombre: 'CAROLINA',
          canal_venta: 'DOMICILIO',
          cliente_nombre: 'Carlos Perez',
          cliente_direccion: 'Calle 10 # 5-20',
          metodo_pago: 'MIXTO',
          gran_total: 55000,
          pago_efectivo: 30000,
          pago_transferencia: 25000,
          propina: 5000,
          sesion_caja_id: 'ses-1',
          pagado_at: '2026-12-02T15:30:00Z',
          items: [
            { nombre_producto: 'Churrasco', cantidad: 1, precio_unitario: 50000, subtotal: 50000 },
          ],
        },
      ],
      devoluciones: [
        {
          orden_consecutivo: 'POS-261202-001',
          nombre_producto: 'Gaseosa',
          valor_devuelto: 5000,
          metodo_reembolso: 'EFECTIVO',
          motivo: 'Cambio de producto',
        },
      ],
    });

    expect(strip).toContain('TURNO #1');
    expect(strip).toContain('POS-261202-001');
    expect(strip).toContain('Calle 10 # 5-20');
    expect(strip).toContain('Churrasco');
    expect(strip).toContain('EF:$30.000 | TRF:$25.000');
    expect(strip).toContain('DEVOLUCIONES (1)');
    expect(strip).toContain('TOTAL NETO:');
    expect(strip).toContain('$50.000');
  });
});

import { describe, expect, it } from 'vitest';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';

describe('ELIANA POS v1.4.0 — Precuenta, Coherencia Replicable y Hardware', () => {
  it('DEFAULT_ELIANA_POS_CONFIG no incluye zonas quemadas y mantiene Servicio Voluntario 0% por defecto (WP-F4-02)', () => {
    expect(DEFAULT_ELIANA_POS_CONFIG.zonasMesas).toEqual([]);
    expect(DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas).toBe(true);
    expect(DEFAULT_ELIANA_POS_CONFIG.porcentajePropinaSugerida).toBe(0);
  });

  it('formatThermalTicket imprime Precuenta sin propina y muestra ítems comandados-devueltos en $0', () => {
    const ticket = formatThermalTicket(
      {
        titulo: 'PRECUENTA',
        subtitulo: 'Documento informativo - No es factura',
        consecutivo: 'ORD-101',
        fecha: '2026-12-02 13:30',
        caja: 'CAJA PRINCIPAL',
        cajero: 'ADMIN',
        canal: 'SALON_MESA',
        mesaNumero: 3,
        items: [
          {
            nombre: 'Prom baby beef (2x1)',
            cantidad: 1,
            precioUnitario: 106000,
            subtotal: 106000,
            devuelto: false,
          },
          {
            nombre: 'Vive 100 grde',
            cantidad: 1,
            precioUnitario: 0,
            subtotal: 0,
            devuelto: true,
          },
        ],
        subtotal: 106000,
        propina: 0,
        total: 106000,
      },
      DEFAULT_ELIANA_POS_CONFIG
    );

    expect(ticket).toContain('PRECUENTA');
    expect(ticket).not.toContain('PROPINA:');
    expect(ticket).toContain('(COMANDADO - DEVUELTO)');
    expect(ticket).toContain('$0');
    expect(ticket).not.toContain('SERV. VOLUNTARIO SUG.');
    expect(ticket).not.toContain('TOTAL CON SERVICIO:');
    expect(ticket).toContain('TOTAL A PAGAR:');
    expect(ticket).toContain('$106.000');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import {
  applyOptimisticManualTableState,
  applyOptimisticOpenTable,
} from '@/lib/posOptimisticEngine';
import {
  isLanCurrentlyIsolated,
  markLanFailureForCircuitBreaker,
  resetLanIsolationState,
} from '@/lib/comanderoLanClient';
import type { PosMesa } from '@/components/pos/types';

describe('ELIANA POS v2.0.0 — Winspool, Estados de Mesa sin Ticket, Mesero y Cancelar Cobro', () => {
  test('formatThermalTicket incluye siempre el nombre del Mesero en Facturas, Precuentas y Comandas (58mm)', () => {
    const factura = formatThermalTicket({
      titulo: 'FACTURA DE VENTA POS',
      consecutivo: 'POS-261204-00012',
      fecha: '4/12/2026, 8:17:20 p. m.',
      caja: 'CAJA PRINCIPAL',
      cajero: 'ADMINISTRADORA',
      mesero: 'CARLOS PEREZ',
      canal: 'SALON_MESA',
      mesaNumero: 2,
      items: [
        { nombre: 'Cazuela de camaron', cantidad: 1, precioUnitario: 48500, subtotal: 48500 },
      ],
      subtotal: 48500,
      total: 48500,
    });
    expect(factura).toContain('Cajero: ADMINISTRADORA');
    expect(factura).toContain('Mesero: CARLOS PEREZ');
    expect(factura).toContain('Canal: MESA 2');

    // Si en SALON_MESA no venía mesero explícito, hace fallback al operador que atendió
    const precuenta = formatThermalTicket({
      titulo: 'PRECUENTA',
      consecutivo: 'POS-261204-00013',
      fecha: '4/12/2026, 8:20:00 p. m.',
      caja: 'CAJA PRINCIPAL',
      cajero: 'LAURA GOMEZ',
      canal: 'SALON_MESA',
      mesaNumero: 5,
      items: [{ nombre: 'Limonada', cantidad: 1, precioUnitario: 6000, subtotal: 6000 }],
      subtotal: 6000,
      total: 6000,
    });
    expect(precuenta).toContain('Mesero: LAURA GOMEZ');
  });

  test('Cero menciones de marcas/modelos de hardware en textos visibles de UI', () => {
    const uiFiles = [
      'components/admin-pos/AdminDispositivosCocinaTab.tsx',
      'components/pos/PosTerminalSettingsModal.tsx',
      'components/pos/PosAppShell.tsx',
      'components/pos/PosCashCutView.tsx',
    ];
    const forbidden = /\b(3nStar|RPT006|CD350|Torrey|Rhino|Kretz|Epson|Star Micronics|Citizen|PosLine)\b/i;

    for (const rel of uiFiles) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(forbidden);
    }
  });

  test('applyOptimisticManualTableState permite ocupar mesa sin ticket con motivo, liberar y limpiar al abrir orden', () => {
    const baseMesas: PosMesa[] = [
      {
        id: 'm-1',
        numero: 1,
        nombre: 'Mesa 1',
        zona: 'Salón',
        capacidad: 4,
        estado: 'LIBRE',
        orden_activa_id: null,
        mesero_actual: null,
        abierta_at: null,
      },
    ];

    const marked = applyOptimisticManualTableState({
      mesas: baseMesas,
      mesaNumero: 1,
      estadoManual: 'OCUPADA_PAGADA',
      motivo: 'Pagó por adelantado — consumiendo en mesa',
      usuarioNombre: 'Carlos',
      meseroNombre: 'Carlos',
    });

    expect(marked[0].estado_manual).toBe('OCUPADA_PAGADA');
    expect(marked[0].motivo_estado).toBe('Pagó por adelantado — consumiendo en mesa');
    expect(marked[0].mesero_actual).toBe('Carlos');

    // Al abrir una orden nueva sobre esa mesa, limpia el estado manual y pasa a OCUPADA
    const opened = applyOptimisticOpenTable({
      ordenes: [],
      mesas: marked,
      mesaNumero: 1,
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Carlos',
      meseroNombre: 'Carlos',
    });
    expect(opened.mesas[0].estado).toBe('OCUPADA');
    expect(opened.mesas[0].estado_manual).toBeNull();
    expect(opened.mesas[0].motivo_estado).toBeNull();

    // Liberación manual directa
    const freed = applyOptimisticManualTableState({
      mesas: marked,
      mesaNumero: 1,
      estadoManual: null,
      motivo: '',
      usuarioNombre: 'Carlos',
    });
    expect(freed[0].estado_manual).toBeNull();
    expect(freed[0].estado).toBe('LIBRE');
  });

  test('Circuit-breaker de AP Isolation evita timeouts LAN repetidos cuando hay token Cloud', () => {
    resetLanIsolationState();
    const t0 = 1_700_000_000_000;
    expect(isLanCurrentlyIsolated(t0)).toBe(false);

    markLanFailureForCircuitBreaker(true, t0);
    expect(isLanCurrentlyIsolated(t0)).toBe(false);

    markLanFailureForCircuitBreaker(true, t0 + 100);
    expect(isLanCurrentlyIsolated(t0 + 150)).toBe(false);

    markLanFailureForCircuitBreaker(true, t0 + 200);
    expect(isLanCurrentlyIsolated(t0 + 250)).toBe(true);

    // Pasados 25s permite re-probar silenciosamente
    expect(isLanCurrentlyIsolated(t0 + 26_000)).toBe(false);
    resetLanIsolationState();
  });

  test('PosCheckoutModal incluye botón de cancelar cobro y opción de mantener mesa ocupada tras pago adelantado', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'components/pos/PosCheckoutModal.tsx'),
      'utf8'
    );
    expect(src).toContain('Cancelar confirmación de pago y mantener cuenta (Esc)');
    expect(src).toContain('Cancelar cobro y volver al pedido (Esc)');
    expect(src).toContain('El cliente pagó por adelantado y sigue ocupando la mesa');
  });
});

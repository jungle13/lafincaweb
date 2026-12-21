import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildClientCreditTickets,
  computeCarteraRecaudoResumen,
  filterCarteraClientes,
} from '@/components/pos/PosCreditsPortfolioView';
import { getAllowedCheckoutMethods } from '@/components/pos/PosCheckoutModal';
import { inferPdfCategoryFromTitle } from '@/lib/posHardwareBridge';
import type { ClienteCreditoResumen } from '@/components/pos/types';

function makeEntries(clientes: ClienteCreditoResumen[]) {
  return clientes.map((cliente) => {
    const tickets = buildClientCreditTickets(cliente, []);
    const openTicketsCount = tickets.filter((t) => t.saldoRestante > 0).length;
    return { cliente, tickets, openTicketsCount };
  });
}

const SAMPLE_CARTERA: ClienteCreditoResumen[] = [
  {
    cliente_id: 'cli-1',
    cliente_nombre: 'Ana María López',
    cliente_telefono: '310-555-1111',
    total_cargos: 100000,
    total_abonos: 40000,
    saldo: 60000,
    movimientos: [
      {
        id: 'm1',
        fecha: '2026-12-20',
        cliente_id: 'cli-1',
        cliente_nombre: 'Ana María López',
        cliente_telefono: '310-555-1111',
        tipo: 'CARGO_CREDITO',
        orden_id: 'ord-1',
        orden_consecutivo: 'POS-261220-0010',
        monto: 100000,
        metodo_pago: 'CREDITO',
        sesion_caja_id: 'ses-activa',
        observaciones: null,
        created_at: '2026-12-20T12:00:00Z',
      },
      {
        id: 'm2',
        fecha: '2026-12-20',
        cliente_id: 'cli-1',
        cliente_nombre: 'Ana María López',
        cliente_telefono: '310-555-1111',
        tipo: 'ABONO',
        orden_id: 'ord-1',
        orden_consecutivo: 'POS-261220-0010',
        idempotency_key: 'ab-1:0',
        monto: 15000,
        metodo_pago: 'EFECTIVO',
        sesion_caja_id: 'ses-activa',
        observaciones: null,
        created_at: '2026-12-20T14:00:00Z',
      },
      {
        id: 'm3',
        fecha: '2026-12-20',
        cliente_id: 'cli-1',
        cliente_nombre: 'Ana María López',
        cliente_telefono: '310-555-1111',
        tipo: 'ABONO',
        orden_id: 'ord-1',
        orden_consecutivo: 'POS-261220-0010',
        idempotency_key: 'ab-1:1',
        monto: 25000,
        metodo_pago: 'TRANSFERENCIA',
        sesion_caja_id: 'ses-activa',
        observaciones: null,
        created_at: '2026-12-20T14:00:00Z',
      },
    ],
  },
  {
    cliente_id: 'cli-2',
    cliente_nombre: 'Pedro Ruiz',
    cliente_telefono: '315 222 3344',
    total_cargos: 50000,
    total_abonos: 50000,
    saldo: 0,
    movimientos: [
      {
        id: 'm4',
        fecha: '2026-12-10',
        cliente_id: 'cli-2',
        cliente_nombre: 'Pedro Ruiz',
        cliente_telefono: '315 222 3344',
        tipo: 'CARGO_CREDITO',
        orden_id: 'ord-2',
        orden_consecutivo: 'OFF-C1-261210-005',
        monto: 50000,
        metodo_pago: 'CREDITO',
        sesion_caja_id: 'ses-vieja',
        observaciones: null,
        created_at: '2026-12-10T10:00:00Z',
      },
      {
        id: 'm5',
        fecha: '2026-12-15',
        cliente_id: 'cli-2',
        cliente_nombre: 'Pedro Ruiz',
        cliente_telefono: '315 222 3344',
        tipo: 'ABONO',
        orden_id: 'ord-2',
        orden_consecutivo: 'OFF-C1-261210-005',
        idempotency_key: 'ab-2',
        monto: 50000,
        metodo_pago: 'DATAFONO',
        sesion_caja_id: 'ses-vieja',
        observaciones: null,
        created_at: '2026-12-15T16:00:00Z',
      },
    ],
  },
];

describe('WP-F4-07 — Cartera Integral, Abono Unificado sobre F12 y Tirilla en Abonos', () => {
  it('1. Filtros de PosCreditsPortfolioView (estado, nombre/teléfono/consecutivo, período/rango) y Resumen de Recaudo Total', () => {
    const entries = makeEntries(SAMPLE_CARTERA);

    // Estado: PENDIENTE (default) / PAZ_Y_SALVO / TODOS
    expect(filterCarteraClientes(entries, { estado: 'PENDIENTE' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-1']);
    expect(filterCarteraClientes(entries, { estado: 'PAZ_Y_SALVO' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-2']);
    expect(filterCarteraClientes(entries, { estado: 'TODOS' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-1', 'cli-2']);

    // Buscador unificado: nombre, teléfono normalizado, consecutivo POS-... y OFF-...
    expect(filterCarteraClientes(entries, { estado: 'TODOS', query: 'ana maria' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-1']);
    expect(filterCarteraClientes(entries, { estado: 'TODOS', query: '3152223344' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-2']);
    expect(filterCarteraClientes(entries, { estado: 'TODOS', query: 'POS-261220-0010' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-1']);
    expect(filterCarteraClientes(entries, { estado: 'TODOS', query: 'OFF-C1-261210-005' }).map((e) => e.cliente.cliente_id)).toEqual(['cli-2']);

    // Período / rango de fechas
    expect(
      filterCarteraClientes(entries, {
        estado: 'TODOS',
        periodo: 'TURNO_ACTUAL',
        activeSesionId: 'ses-activa',
        todayStr: '2026-12-20',
      }).map((e) => e.cliente.cliente_id)
    ).toEqual(['cli-1']);
    expect(
      filterCarteraClientes(entries, {
        estado: 'TODOS',
        periodo: 'RANGO',
        fechaDesde: '2026-12-01',
        fechaHasta: '2026-12-16',
        todayStr: '2026-12-20',
      }).map((e) => e.cliente.cliente_id)
    ).toEqual(['cli-2']);

    // Resumen de Recaudo Total (Efectivo / Datáfono / Transferencia)
    const recTodos = computeCarteraRecaudoResumen(entries, { periodo: 'TODOS' });
    expect(recTodos).toEqual({
      totalCarteraPendiente: 60000,
      totalRecaudado: 90000,
      recaudoEfectivo: 15000,
      recaudoDatafono: 50000,
      recaudoTransferencia: 25000,
      cantidadAbonos: 3,
    });

    const recHoy = computeCarteraRecaudoResumen(entries, {
      periodo: 'HOY',
      todayStr: '2026-12-20',
    });
    expect(recHoy).toEqual({
      totalCarteraPendiente: 60000,
      totalRecaudado: 40000,
      recaudoEfectivo: 15000,
      recaudoDatafono: 0,
      recaudoTransferencia: 25000,
      cantidadAbonos: 2,
    });
  });

  it('2. Unificación en PosCheckoutModal.tsx: sin PosAbonoCheckoutInner, billetes navegables, monto editable, bloqueos y RJ11', () => {
    const abonoMethods = getAllowedCheckoutMethods('ABONO_CARTERA');
    expect(abonoMethods).toEqual(['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'MIXTO']);
    expect(abonoMethods).not.toContain('CREDITO');
    expect(abonoMethods).not.toContain('CONSUMO_INTERNO');

    const modalSrc = readFileSync(
      resolve(process.cwd(), 'components/pos/PosCheckoutModal.tsx'),
      'utf8'
    );
    expect(modalSrc).not.toContain('PosAbonoCheckoutInner');
    expect(modalSrc).toContain("checkoutMode === 'ABONO_CARTERA'");
    expect(modalSrc).toContain('Monto a Abonar ($)');
    expect(modalSrc).toContain('Saldo Total');
    expect(modalSrc).toContain('50%');
    expect(modalSrc).toContain('RIGHT_BILLETES');
    expect(modalSrc).toContain('Devuelta / Cambio a entregar:');
    expect(modalSrc).toContain('Falta para completar en Efectivo:');
    expect(modalSrc).toContain("e.ctrlKey && e.key === 'Enter'");
    expect(modalSrc).toContain('await openCashDrawer()');
    expect(modalSrc).toContain('const effectiveHabilitaPropinas = isAbonoMode ? false : habilitaPropinas');
    expect(modalSrc).not.toMatch(/from\s+['"]next\//);
  });

  it('3. Contratos estáticos: Shift+F5, scroll max-h-48, cliente_id en API/SYNC_OUTBOX_BATCH/Rust y carpeta Abonos', () => {
    const kbdSrc = readFileSync(
      resolve(process.cwd(), 'hooks/pos/usePosKeyboardNavigation.ts'),
      'utf8'
    );
    expect(kbdSrc).toContain("e.key === 'F5' && e.shiftKey");
    expect(kbdSrc).toContain("ctx.setActiveTab('CARTERA')");
    expect(kbdSrc).toContain("e.key === 'F5' && !e.shiftKey");
    expect(kbdSrc).not.toMatch(/from\s+['"]next\//);

    const shellSrc = readFileSync(
      resolve(process.cwd(), 'components/pos/PosAppShell.tsx'),
      'utf8'
    );
    expect(shellSrc).toContain("badge: 'Shift+F5'");
    expect(shellSrc).toContain("openCreateClientInModule({ returnTo: 'CARTERA' })");
    expect(shellSrc).toContain('cliente_id: cliente_id || null');
    expect(shellSrc).toContain('buildAbonoCarteraThermalPayload');

    const portfolioSrc = readFileSync(
      resolve(process.cwd(), 'components/pos/PosCreditsPortfolioView.tsx'),
      'utf8'
    );
    expect(portfolioSrc).toContain('flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden');
    expect(portfolioSrc).toContain('max-h-48 overflow-y-auto pr-1');
    expect(portfolioSrc).toContain('Insumos Consumidos ({ticket.items.length})');
    expect(portfolioSrc).toContain('Historial de Abonos Aplicados ({ticket.abonos.length})');
    expect(portfolioSrc).toContain('+ Crear Cliente');
    expect(portfolioSrc).not.toMatch(/from\s+['"]next\//);

    const routeSrc = readFileSync(resolve(process.cwd(), 'app/api/pos/route.ts'), 'utf8');
    expect(routeSrc).toContain('cliente_id: cleanClienteId');
    expect(routeSrc).toContain('idMap[rawOp.temp_cliente_id]');

    expect(inferPdfCategoryFromTitle('COMPROBANTE DE ABONO CARTERA')).toBe('Abonos');
  });
});

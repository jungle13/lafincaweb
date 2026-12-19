import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildLocalWaiterMovements,
  classifyOrderCobroStatus,
} from '@/components/comandero/ComanderoMyMovementsModal';
import type { PosOrden } from '@/components/pos/types';

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

function makeOrden(overrides: Partial<PosOrden> & { creado_por_usuario?: string | null }): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'ORD-001',
    fecha: '2026-12-18',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Caja 1',
    mesero_nombre: 'Maria Perez',
    canal_venta: 'SALON_MESA',
    mesa_numero: 1,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado: 'ABIERTA',
    subtotal_bruto: 25000,
    descuento: 0,
    impoconsumo: 1852,
    propina: 0,
    gran_total: 25000,
    metodo_pago: 'PENDIENTE',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    pago_credito: 0,
    cambio_devuelto: 0,
    created_at: '2026-12-18T12:00:00.000Z',
    items: [],
    ...overrides,
  } as PosOrden;
}

describe('WP-07: Mis Comandas (REQ-07), Cambio instantáneo de mesera (REQ-09) y Depuración UI (REQ-10)', () => {
  it('clasifica estado_cobro en SIN_COBRAR, COBRADO y CANCELADO', () => {
    expect(classifyOrderCobroStatus('ABIERTA')).toBe('SIN_COBRAR');
    expect(classifyOrderCobroStatus('PRECUENTA')).toBe('SIN_COBRAR');
    expect(classifyOrderCobroStatus('FACTURADA')).toBe('COBRADO');
    expect(classifyOrderCobroStatus('ANULADA')).toBe('CANCELADO');
    expect(classifyOrderCobroStatus('DEVUELTA')).toBe('CANCELADO');
  });

  it('fallback LAN filtra estrictamente por propietario, incluye abiertas de medianoche y calcula totales', () => {
    const localOrders: PosOrden[] = [
      // Propia abierta del día anterior (cruzó medianoche) -> debe incluirse como SIN_COBRAR
      makeOrden({
        id: 'ord-mid',
        consecutivo: 'ORD-010',
        fecha: '2026-12-17',
        mesero_nombre: '  Maria Perez  ',
        estado: 'ABIERTA',
        gran_total: 30000,
        created_at: '2026-12-17T23:50:00.000Z',
        items: [
          {
            id: 'it-1',
            orden_id: 'ord-mid',
            producto_id: 'p-1',
            codigo_producto: 'P001',
            nombre_producto: 'Bandeja',
            categoria: 'PLATOS',
            estacion_comanda: 'COCINA_PARRILLA',
            unidad: 'UND',
            notas_comanda: '',
            cantidad: 1,
            precio_unitario: 30000,
            subtotal: 30000,
            tarifa_impuesto: 8,
            impuesto_valor: 2222,
            estado_comanda: 'COMANDADO',
            comandado_at: '2026-12-17T23:52:00.000Z',
          } as PosOrden['items'][number],
        ],
      }),
      // Propia por creado_por_usuario en PRECUENTA -> SIN_COBRAR
      makeOrden({
        id: 'ord-prec',
        consecutivo: 'ORD-011',
        fecha: '2026-12-18',
        mesero_nombre: null,
        creado_por_usuario: 'maria perez',
        estado: 'PRECUENTA',
        gran_total: 15000,
        created_at: '2026-12-18T13:00:00.000Z',
      }),
      // Propia FACTURADA -> COBRADO
      makeOrden({
        id: 'ord-fact',
        consecutivo: 'ORD-012',
        fecha: '2026-12-18',
        mesero_nombre: 'MARIA PEREZ',
        estado: 'FACTURADA',
        metodo_pago: 'EFECTIVO',
        gran_total: 40000,
        created_at: '2026-12-18T12:30:00.000Z',
      }),
      // Propia ANULADA -> CANCELADO
      makeOrden({
        id: 'ord-anul',
        consecutivo: 'ORD-013',
        fecha: '2026-12-18',
        mesero_nombre: 'Maria Perez',
        estado: 'ANULADA',
        gran_total: 12000,
        created_at: '2026-12-18T11:00:00.000Z',
      }),
      // De OTRO mesero -> EXCLUIDA
      makeOrden({
        id: 'ord-other',
        consecutivo: 'ORD-014',
        fecha: '2026-12-18',
        mesero_nombre: 'Carlos Gomez',
        estado: 'ABIERTA',
        gran_total: 99000,
      }),
      // Sin propietario -> EXCLUIDA en fallback estricto
      makeOrden({
        id: 'ord-none',
        consecutivo: 'ORD-015',
        fecha: '2026-12-18',
        mesero_nombre: null,
        creado_por_usuario: null,
        estado: 'ABIERTA',
        gran_total: 77000,
      }),
    ];

    const snap = buildLocalWaiterMovements(localOrders, '  Maria Perez ', '2026-12-18');
    expect(snap.cantidadTotal).toBe(4);
    expect(snap.cantidadSinCobrar).toBe(2);
    expect(snap.cantidadCobrados).toBe(1);
    expect(snap.cantidadCancelados).toBe(1);
    expect(snap.totalSinCobrar).toBe(45000);
    expect(snap.totalCobrado).toBe(40000);

    const mid = snap.ordenes.find((o) => o.id === 'ord-mid');
    expect(mid?.estado_cobro).toBe('SIN_COBRAR');
    expect(mid?.hora_comanda).toBe('2026-12-17T23:52:00.000Z');
    expect(snap.ordenes.some((o) => o.id === 'ord-other')).toBe(false);
    expect(snap.ordenes.some((o) => o.id === 'ord-none')).toBe(false);
  });

  it('API mis-movimientos conserva auth dual, incluye abiertas de medianoche y expone estado_cobro', () => {
    const src = readRepoFile('app/api/pos/mis-movimientos/route.ts');
    expect(src).toContain('AUTH_COOKIE_NAME');
    expect(src).toContain('x-eliana-device-token');
    expect(src).toContain(".or(`fecha.eq.${fecha},estado.in.(ABIERTA,PRECUENTA)`)");
    expect(src).toContain('estado_cobro');
    expect(src).toContain('hora_comanda');
    expect(src).toContain('totalSinCobrar');
    expect(src).toContain('cantidadSinCobrar');
    expect(src).toContain('cantidadCobrados');
  });

  it('PosWaiterPinGate y ComanderoPinScreen numeran 1..15 sin corte en 9, eliminan "$0 Caja" y usan buffer multi-dígito', () => {
    const gateSrc = readRepoFile('components/pos/PosWaiterPinGate.tsx');
    const pinSrc = readRepoFile('components/comandero/ComanderoPinScreen.tsx');
    const modalSrc = readRepoFile('components/comandero/ComanderoMyMovementsModal.tsx');

    // Sin "$0 Caja" y con etiqueta corregida
    expect(gateSrc).not.toContain('$0 Caja');
    expect(gateSrc).toContain('Comandero de Salón · Pedidos');
    expect(pinSrc).not.toContain('$0 Caja');
    expect(modalSrc).not.toContain('$0 Caja');

    // Sin corte idx < 9 y con numeración {idx + 1} en ambas pantallas
    expect(gateSrc).not.toContain('idx < 9');
    expect(gateSrc).toContain('{idx + 1}');
    expect(pinSrc).toContain('{idx + 1}');

    // Buffer numérico multi-dígito de 450ms para 1..15
    expect(gateSrc).toContain('digitBufferRef');
    expect(gateSrc).toContain('450');
    expect(gateSrc).toContain('isEditableTarget');

    // Simulación lógica del buffer para índices 1..15
    const total = 15;
    let buf = '';
    let focused = 0;
    const press = (key: string) => {
      let next = `${buf}${key}`;
      let parsed = Number(next);
      if (!parsed || parsed > total) {
        next = key;
        parsed = Number(next);
      }
      buf = next;
      if (parsed >= 1 && parsed <= total) focused = parsed - 1;
    };
    press('1');
    expect(focused).toBe(0);
    press('2');
    expect(focused).toBe(11); // usuario #12
    buf = '';
    press('1');
    press('5');
    expect(focused).toBe(14); // usuario #15
    press('4');
    expect(focused).toBe(3); // reinicia a usuario #4 al exceder 15
  });

  it('cambio de mesera va directo al selector sin pasar por Standby y PosWaiterPinGate protege hashWaiterPin con mutex', () => {
    const mobileSrc = readRepoFile('components/comandero/ComanderoMobileApp.tsx');
    const shellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    const gateSrc = readRepoFile('components/pos/PosWaiterPinGate.tsx');
    const modalSrc = readRepoFile('components/comandero/ComanderoMyMovementsModal.tsx');

    // onSwitchWaiter y onLogoutWaiter llevan directo al selector (setIsStandby(false))
    const switchStart = mobileSrc.indexOf('onSwitchWaiter={() =>');
    const switchBlock = mobileSrc.slice(switchStart, switchStart + 260);
    expect(switchBlock).toContain('setIsStandby(false)');
    expect(switchBlock).not.toContain('setIsStandby(true)');

    const logoutStart = mobileSrc.indexOf('onLogoutWaiter={() =>');
    const logoutBlock = mobileSrc.slice(logoutStart, logoutStart + 260);
    expect(logoutBlock).toContain('setIsStandby(false)');
    expect(logoutBlock).not.toContain('setIsStandby(true)');

    // handleCloseUserSessionOnly en PosAppShell (modo comandero) usa setStandbyMode(false)
    const closeStart = shellSrc.indexOf('const handleCloseUserSessionOnly = useCallback');
    const closeBlock = shellSrc.slice(closeStart, closeStart + 320);
    expect(closeBlock).toContain('setStandbyMode(false)');
    expect(closeBlock).not.toContain('setStandbyMode(true)');

    // Mutex verifyingRef con liberación en finally
    expect(gateSrc).toContain('verifyingRef.current');
    expect(gateSrc).toContain('finally');
    expect(gateSrc).toContain('clearPendingWaiter');

    // Exportación PDF y fallback LAN presentes
    expect(modalSrc).toContain('handleExportPdf');
    expect(modalSrc).toContain('localOrdenesFallback');

    // Cero imports exclusivos de Next.js en componentes compartidos
    for (const rel of [
      'components/comandero/ComanderoMyMovementsModal.tsx',
      'components/comandero/ComanderoPinScreen.tsx',
      'components/comandero/ComanderoTablesScreen.tsx',
      'components/comandero/ComanderoMobileApp.tsx',
      'components/pos/PosWaiterPinGate.tsx',
      'components/pos/PosAppShell.tsx',
    ]) {
      expect(readRepoFile(rel)).not.toMatch(/from\s+['"]next\//);
    }
  });
});

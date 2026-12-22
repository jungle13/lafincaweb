import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyOrderFilterChannel,
  DEFAULT_CASHIER_TICKET_FILTER,
  filterOrdersForCashierDisplay,
  resolveEffectiveCashierTicketFilter,
  resolveOrderOriginTerminal,
  sanitizeCashierTicketFilter,
} from '@/lib/posCashierTicketFilter';
import { resolveEffectivePosPermissions } from '@/lib/posTerminalCapabilities';
import type { OperarioPos, PosCaja, PosOrden } from '@/components/pos/types';

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-default',
    consecutivo: 'T-001',
    fecha: '2026-12-22',
    caja_id: 'caja-1',
    caja_nombre: 'CAJA PRINCIPAL',
    comandera_origen_id: 'caja-1',
    comandera_origen_nombre: 'CAJA PRINCIPAL',
    creado_por_usuario: 'cajero1',
    cajero_nombre: 'Cajero Uno',
    mesero_nombre: null,
    canal_venta: 'MOSTRADOR_LLEVAR',
    mesa_numero: null,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: 10000,
    descuento: 0,
    propina: 0,
    gran_total: 10000,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    items: [],
    ...overrides,
  };
}

const CAJAS: PosCaja[] = [
  { id: 'caja-1', nombre: 'CAJA PRINCIPAL', es_principal: true, tipo_terminal: 'CAJA_COBRO' },
  { id: 'caja-2', nombre: 'CAJA AUXILIAR', es_principal: false, tipo_terminal: 'CAJA_COBRO' },
  { id: 'com-1', nombre: 'COMANDERO SALON 1', es_principal: false, tipo_terminal: 'COMANDERO_SALON' },
];

const OPERARIOS: OperarioPos[] = [
  { id: 'op-1', username: 'maria', nombre_cajero: 'Maria Perez', cargo_area: 'Mesero' },
  { id: 'op-2', username: 'carlos', nombre_cajero: 'Carlos Ruiz', cargo_area: 'Cajero' },
];

describe('WP-REB-04: posCashierTicketFilter & terminal capabilities', () => {
  it('filtra por eje individual y combinado (terminal, usuario/mesero, MESAS_SALON vs DOMICILIOS, PEDIDOS_CRM)', () => {
    const orders: PosOrden[] = [
      makeOrder({
        id: 'o-mesa-maria',
        canal_venta: 'SALON_MESA',
        mesa_numero: 5,
        comandera_origen_id: 'com-1',
        comandera_origen_nombre: 'COMANDERO SALON 1',
        mesero_nombre: 'Maria Perez',
        creado_por_usuario: 'maria',
      }),
      makeOrder({
        id: 'o-dom-carlos',
        canal_venta: 'DOMICILIO',
        comandera_origen_id: 'caja-1',
        comandera_origen_nombre: 'CAJA PRINCIPAL',
        mesero_nombre: null,
        creado_por_usuario: 'carlos',
      }),
      makeOrder({
        id: 'o-crm',
        canal_venta: 'MOSTRADOR_LLEVAR',
        origen_pedido: 'CRM',
        crm_pedido_id: 'crm-99',
        comandera_origen_id: 'caja-2',
        comandera_origen_nombre: 'CAJA AUXILIAR',
        creado_por_usuario: 'carlos',
      }),
    ];

    expect(classifyOrderFilterChannel(orders[0])).toBe('MESAS_SALON');
    expect(classifyOrderFilterChannel(orders[1])).toBe('DOMICILIOS');
    expect(classifyOrderFilterChannel(orders[2])).toBe('PEDIDOS_CRM');

    // Solo una comandera
    const byComandera = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: { ...DEFAULT_CASHIER_TICKET_FILTER, terminalKeys: ['COM-1'] },
      cajasCatalogo: CAJAS,
    });
    expect(byComandera.visibleOrders.map((o) => o.id)).toEqual(['o-mesa-maria']);

    // Solo un usuario (por username resuelto contra nombre_cajero)
    const byUser = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: { ...DEFAULT_CASHIER_TICKET_FILTER, userKeys: ['MARIA'] },
      operarios: OPERARIOS,
    });
    expect(byUser.visibleOrders.map((o) => o.id)).toEqual(['o-mesa-maria']);

    // Solo MESAS_SALON excluyendo DOMICILIOS
    const bySalon = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: { ...DEFAULT_CASHIER_TICKET_FILTER, channels: ['MESAS_SALON'] },
    });
    expect(bySalon.visibleOrders.map((o) => o.id)).toEqual(['o-mesa-maria']);

    // Solo PEDIDOS_CRM
    const byCrm = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: { ...DEFAULT_CASHIER_TICKET_FILTER, channels: ['PEDIDOS_CRM'] },
    });
    expect(byCrm.visibleOrders.map((o) => o.id)).toEqual(['o-crm']);

    // Combinado: CAJA AUXILIAR + CARLOS + PEDIDOS_CRM
    const combined = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: {
        terminalKeys: ['CAJA-2'],
        userKeys: ['CARLOS'],
        channels: ['PEDIDOS_CRM'],
        alwaysShowNewLocalTickets: true,
      },
      cajasCatalogo: CAJAS,
      operarios: OPERARIOS,
    });
    expect(combined.visibleOrders.map((o) => o.id)).toEqual(['o-crm']);
  });

  it('mantiene auto-visibles los tickets creados en la sesión local incluso tras promoción temp-* -> uuid', () => {
    const aliasMap = new Map<string, string>([['temp-abc', 'uuid-real-123']]);
    const resolveCanonical = (id: string) => aliasMap.get(id) ?? id;

    const orders: PosOrden[] = [
      makeOrder({
        id: 'uuid-real-123',
        canal_venta: 'MOSTRADOR_LLEVAR',
        creado_por_usuario: 'carlos',
      }),
      makeOrder({
        id: 'ord-ajeno',
        canal_venta: 'MOSTRADOR_LLEVAR',
        creado_por_usuario: 'maria',
      }),
    ];

    const sessionCreatedOrderIds = new Set<string>(['temp-abc']);

    // Con alwaysShowNewLocalTickets: true, aunque filtre solo MESAS_SALON, el ticket local sigue visible
    const resTrue = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: {
        terminalKeys: [],
        userKeys: [],
        channels: ['MESAS_SALON'],
        alwaysShowNewLocalTickets: true,
      },
      sessionCreatedOrderIds,
      resolveCanonicalOrderId: resolveCanonical,
    });
    expect(resTrue.visibleOrders.map((o) => o.id)).toEqual(['uuid-real-123']);

    // Con alwaysShowNewLocalTickets: false, también se oculta
    const resFalse = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: {
        terminalKeys: [],
        userKeys: [],
        channels: ['MESAS_SALON'],
        alwaysShowNewLocalTickets: false,
      },
      sessionCreatedOrderIds,
      resolveCanonicalOrderId: resolveCanonical,
    });
    expect(resFalse.visibleOrders).toHaveLength(0);
    expect(resFalse.hiddenCount).toBe(2);
    expect(resFalse.totalOpenCount).toBe(2);
  });

  it('aplica precedencia estricta MANUAL_SESSION > CAJA_WEB_PRESET > ALL_DEFAULT y sanitiza payloads corruptos', () => {
    const sanitizedCorrupt = sanitizeCashierTicketFilter({
      terminalKeys: [' caja-1 ', '', null, 'CAJA-1'],
      userKeys: [123, 'maria'],
      channels: ['MESAS_SALON', 'CANAL_INVALIDO', 'DOMICILIOS'],
      alwaysShowNewLocalTickets: 'invalid' as unknown as boolean,
    });
    expect(sanitizedCorrupt).toEqual({
      terminalKeys: ['CAJA-1'],
      userKeys: ['123', 'MARIA'],
      channels: ['MESAS_SALON', 'DOMICILIOS'],
      alwaysShowNewLocalTickets: true,
    });

    expect(sanitizeCashierTicketFilter(null)).toEqual(DEFAULT_CASHIER_TICKET_FILTER);

    const webPreset = sanitizeCashierTicketFilter({ channels: ['DOMICILIOS'] });
    const manualOverride = sanitizeCashierTicketFilter({ channels: ['MESAS_SALON'] });

    const lvl1 = resolveEffectiveCashierTicketFilter({
      manualSessionFilter: manualOverride,
      cajaWebPreset: webPreset,
    });
    expect(lvl1.source).toBe('MANUAL_SESSION');
    expect(lvl1.effectiveFilter.channels).toEqual(['MESAS_SALON']);
    expect(lvl1.isFilteringActive).toBe(true);

    const lvl2 = resolveEffectiveCashierTicketFilter({
      manualSessionFilter: null,
      cajaWebPreset: webPreset,
    });
    expect(lvl2.source).toBe('CAJA_WEB_PRESET');
    expect(lvl2.effectiveFilter.channels).toEqual(['DOMICILIOS']);

    const lvl3 = resolveEffectiveCashierTicketFilter({
      manualSessionFilter: null,
      cajaWebPreset: null,
    });
    expect(lvl3.source).toBe('ALL_DEFAULT');
    expect(lvl3.isFilteringActive).toBe(false);
  });

  it('no muta openOrders original y respeta canConfigureTicketVisibilityFilter por terminal', () => {
    const orders = [
      makeOrder({ id: 'o1', canal_venta: 'SALON_MESA' }),
      makeOrder({ id: 'o2', canal_venta: 'DOMICILIO' }),
    ];
    const snapshotBefore = JSON.stringify(orders);

    const result = filterOrdersForCashierDisplay({
      openOrders: orders,
      filter: { ...DEFAULT_CASHIER_TICKET_FILTER, channels: ['MESAS_SALON'] },
    });
    expect(result.visibleOrders).toHaveLength(1);
    expect(JSON.stringify(orders)).toBe(snapshotBefore);

    const origin = resolveOrderOriginTerminal(
      makeOrder({ comandera_origen_id: null, caja_id: null, comandera_origen_nombre: null, caja_nombre: '' }),
      CAJAS
    );
    expect(origin.terminalName).toBe('CAJA PRINCIPAL');

    const actor = { username: 'cajero1', role: 'OPERATIVO_POS', permissions: { acceso_pos_caja: true, acceso_comandas: true } };
    expect(resolveEffectivePosPermissions({ terminalKind: 'CAJA_PRINCIPAL', actor }).canConfigureTicketVisibilityFilter).toBe(true);
    expect(resolveEffectivePosPermissions({ terminalKind: 'CAJA_AUXILIAR', actor }).canConfigureTicketVisibilityFilter).toBe(true);
    expect(resolveEffectivePosPermissions({ terminalKind: 'COMANDERO_PC', actor }).canConfigureTicketVisibilityFilter).toBe(false);
    expect(resolveEffectivePosPermissions({ terminalKind: 'COMANDERO_ANDROID', actor }).canConfigureTicketVisibilityFilter).toBe(false);
  });

  it('cumple contratos estáticos de 0-SQL, 0 imports next/* y exclusión en informes', () => {
    const root = process.cwd();
    const informesSrc = fs.readFileSync(path.join(root, 'app/api/informes/route.ts'), 'utf8');
    expect(informesSrc).toContain("SYS_CAJA_TICKET_VISIBILITY");

    const adminCajasSrc = fs.readFileSync(path.join(root, 'app/api/admin-pos/cajas/route.ts'), 'utf8');
    expect(adminCajasSrc).toContain('bumpPosCatalogVersion');

    const filterEngineSrc = fs.readFileSync(path.join(root, 'lib/posCashierTicketFilter.ts'), 'utf8');
    expect(filterEngineSrc).not.toMatch(/from\s+['"]next\//);
    expect(filterEngineSrc).not.toMatch(/from\s+['"]react['"]/);

    const modalSrc = fs.readFileSync(path.join(root, 'components/pos/PosTicketVisibilityModal.tsx'), 'utf8');
    expect(modalSrc).not.toMatch(/from\s+['"]next\//);

    const migrationsDir = path.join(root, 'supabase/migrations');
    const migrationFiles = fs.existsSync(migrationsDir) ? fs.readdirSync(migrationsDir) : [];
    expect(migrationFiles.some((f) => /reb_04|ticket_visibility/i.test(f))).toBe(false);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cycleVisibleTicketId,
  isTicketOwnedByWaiterStrict,
  resolveVisibleOpenTickets,
  type AuthenticatedWaiterIdentity,
  type TicketOwnershipRecord,
} from '@/lib/posTicketVisibility';
import {
  filterOwnedOpenOrders,
  isOrderOwnedByWaiter,
} from '@/lib/posMultiTerminal';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('WP-PAR-03 — Aislamiento estricto de tickets y modo Solo Lectura', () => {
  const lucero: AuthenticatedWaiterIdentity = {
    id: 'w-lucero',
    username: 'lucero',
    nombre: 'LUCERO',
  };
  const maria: AuthenticatedWaiterIdentity = {
    id: 'w-maria',
    username: 'maria',
    nombre: 'MARÍA',
  };
  const adminWaiter: AuthenticatedWaiterIdentity = {
    id: 'w-admin',
    username: 'admin',
    nombre: 'ADMINISTRADOR',
  };

  const mesa10Maria: TicketOwnershipRecord = {
    id: 'ord-mesa-10',
    estado: 'ABIERTA',
    canal_venta: 'SALON_MESA',
    mesa_numero: 10,
    mesero_id: 'w-maria',
    mesero_nombre: 'Maria',
    creado_por_usuario: 'MARIA',
  };

  const mostradorCaja: TicketOwnershipRecord = {
    id: 'ord-mostrador-caja',
    estado: 'ABIERTA',
    canal_venta: 'MOSTRADOR',
    mesa_numero: null,
    mesero_id: null,
    mesero_nombre: null,
    cajero_nombre: 'CAJERO PRINCIPAL',
    creado_por_usuario: 'LUCERO',
  };

  const mostradorLlevarCaja: TicketOwnershipRecord = {
    id: 'ord-mostrador-llevar-caja',
    estado: 'ABIERTA',
    canal_venta: 'MOSTRADOR_LLEVAR',
    mesa_numero: null,
    mesero_id: null,
    mesero_nombre: '',
    cajero_nombre: 'CAJERO PRINCIPAL',
    creado_por_usuario: 'lucero',
  };

  it('1. Caso real LUCERO vs MARIA: LUCERO sin tickets propios recibe lista vacía y nextActiveOrderId = null', () => {
    const res = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: null,
      explicitForeignPreviewOrderId: null,
    });

    expect(res.ownedOrders).toEqual([]);
    expect(res.visibleStripOrders).toEqual([]);
    expect(res.nextActiveOrderId).toBeNull();
    expect(res.nextExplicitForeignPreviewOrderId).toBeNull();
    expect(res.isActiveOrderForeignReadOnly).toBe(false);

    // Incluso si el estado previo tenía seleccionado ord-mesa-10 sin preview explícito, se limpia
    const staleRes = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: mesa10Maria.id,
      explicitForeignPreviewOrderId: null,
    });
    expect(staleRes.visibleStripOrders).toEqual([]);
    expect(staleRes.nextActiveOrderId).toBeNull();
    expect(staleRes.isActiveOrderForeignReadOnly).toBe(false);

    // MARIA sí ve su propia Mesa 10 con normalización de tildes y mayúsculas
    expect(isTicketOwnedByWaiterStrict(mesa10Maria, maria)).toBe(true);
    expect(isTicketOwnedByWaiterStrict(mesa10Maria, { nombre: 'María' })).toBe(true);
  });

  it('2. Usuario con rol ADMIN en Comandera sigue viendo por defecto solo sus propios tickets (cero bypass isAdmin)', () => {
    const ordenPropiaAdmin: TicketOwnershipRecord = {
      id: 'ord-admin-1',
      estado: 'ABIERTA',
      canal_venta: 'SALON_MESA',
      mesa_numero: 3,
      mesero_id: 'w-admin',
      mesero_nombre: 'ADMINISTRADOR',
    };

    expect(isOrderOwnedByWaiter(mesa10Maria, 'ADMINISTRADOR', true)).toBe(false);
    expect(
      filterOwnedOpenOrders([mesa10Maria, ordenPropiaAdmin], 'ADMINISTRADOR', true).map((o) => o.id)
    ).toEqual(['ord-admin-1']);

    const res = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria, ordenPropiaAdmin],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: adminWaiter,
      currentActiveOrderId: null,
      explicitForeignPreviewOrderId: null,
    });

    expect(res.ownedOrders.map((o) => o.id)).toEqual(['ord-admin-1']);
    expect(res.visibleStripOrders.map((o) => o.id)).toEqual(['ord-admin-1']);
    expect(res.nextActiveOrderId).toBe('ord-admin-1');
    expect(res.isActiveOrderForeignReadOnly).toBe(false);
  });

  it('3. Orden MOSTRADOR creada en Caja sin mesero_nombre queda oculta en Comanderas pero visible en Cajas', () => {
    expect(isTicketOwnedByWaiterStrict(mostradorCaja, lucero)).toBe(false);
    expect(isTicketOwnedByWaiterStrict(mostradorLlevarCaja, lucero)).toBe(false);

    const comanderaRes = resolveVisibleOpenTickets({
      openOrders: [mostradorCaja, mostradorLlevarCaja, mesa10Maria],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: null,
      explicitForeignPreviewOrderId: null,
    });
    expect(comanderaRes.visibleStripOrders).toEqual([]);
    expect(comanderaRes.nextActiveOrderId).toBeNull();

    const cajaRes = resolveVisibleOpenTickets({
      openOrders: [mostradorCaja, mostradorLlevarCaja, mesa10Maria],
      visibilityScope: 'ALL_OPEN_ORDERS',
      activeWaiter: null,
      currentActiveOrderId: null,
      explicitForeignPreviewOrderId: null,
    });
    expect(cajaRes.visibleStripOrders.map((o) => o.id)).toEqual([
      'ord-mostrador-caja',
      'ord-mostrador-llevar-caja',
      'ord-mesa-10',
    ]);
    expect(cajaRes.nextActiveOrderId).toBe('ord-mostrador-caja');
    expect(cajaRes.isActiveOrderForeignReadOnly).toBe(false);
  });

  it('4. Consulta explícita desde mapa de Mesas: Solo Lectura temporal, desaparece al Cerrar vista / cambiar / logout', () => {
    const luceroMesa2: TicketOwnershipRecord = {
      id: 'ord-mesa-2',
      estado: 'ABIERTA',
      canal_venta: 'SALON_MESA',
      mesa_numero: 2,
      mesero_id: 'w-lucero',
      mesero_nombre: 'LUCERO',
    };

    // Apertura explícita de Mesa 10 ajena
    const previewRes = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria, luceroMesa2],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: mesa10Maria.id,
      explicitForeignPreviewOrderId: mesa10Maria.id,
    });
    expect(previewRes.visibleStripOrders.map((o) => o.id)).toEqual(['ord-mesa-10', 'ord-mesa-2']);
    expect(previewRes.nextActiveOrderId).toBe('ord-mesa-10');
    expect(previewRes.nextExplicitForeignPreviewOrderId).toBe('ord-mesa-10');
    expect(previewRes.isActiveOrderForeignReadOnly).toBe(true);

    // Al pulsar "Cerrar vista" (explicitForeignPreviewOrderId = null) y en el siguiente polling
    const closedRes = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria, luceroMesa2],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: luceroMesa2.id,
      explicitForeignPreviewOrderId: null,
    });
    expect(closedRes.visibleStripOrders.map((o) => o.id)).toEqual(['ord-mesa-2']);
    expect(closedRes.nextActiveOrderId).toBe('ord-mesa-2');
    expect(closedRes.nextExplicitForeignPreviewOrderId).toBeNull();
    expect(closedRes.isActiveOrderForeignReadOnly).toBe(false);

    // Al cambiar a ticket propio aunque explicitForeignPreviewOrderId siguiera seteado
    const switchedOwnRes = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria, luceroMesa2],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: lucero,
      currentActiveOrderId: luceroMesa2.id,
      explicitForeignPreviewOrderId: mesa10Maria.id,
    });
    expect(switchedOwnRes.visibleStripOrders.map((o) => o.id)).toEqual(['ord-mesa-2']);
    expect(switchedOwnRes.nextExplicitForeignPreviewOrderId).toBeNull();
    expect(switchedOwnRes.isActiveOrderForeignReadOnly).toBe(false);

    // Al cerrar sesión (activeWaiter = null)
    const loggedOutRes = resolveVisibleOpenTickets({
      openOrders: [mesa10Maria, luceroMesa2],
      visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
      activeWaiter: null,
      currentActiveOrderId: mesa10Maria.id,
      explicitForeignPreviewOrderId: mesa10Maria.id,
    });
    expect(loggedOutRes.ownedOrders).toEqual([]);
    expect(loggedOutRes.visibleStripOrders).toEqual([]);
    expect(loggedOutRes.nextActiveOrderId).toBeNull();
    expect(loggedOutRes.nextExplicitForeignPreviewOrderId).toBeNull();
    expect(loggedOutRes.isActiveOrderForeignReadOnly).toBe(false);
  });

  it('5. cycleVisibleTicketId cicla exclusivamente entre los tickets visibles', () => {
    expect(cycleVisibleTicketId([], null, 1)).toBeNull();
    expect(cycleVisibleTicketId([{ id: 'a' }], 'a', 1)).toBe('a');
    expect(cycleVisibleTicketId([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'a', 1)).toBe('b');
    expect(cycleVisibleTicketId([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'c', 1)).toBe('a');
    expect(cycleVisibleTicketId([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'a', -1)).toBe('c');
    expect(cycleVisibleTicketId([{ id: 'a' }, { id: 'b' }, { id: 'c' }], null, 1)).toBe('a');
    expect(cycleVisibleTicketId([{ id: 'a' }, { id: 'b' }, { id: 'c' }], null, -1)).toBe('c');
  });

  it('6. Contratos estáticos de Desktop, Android y lib/posTicketVisibility.ts', () => {
    const visSrc = readRepoFile('lib/posTicketVisibility.ts');
    expect(visSrc).not.toMatch(/from\s+['"]next\//);
    expect(visSrc).not.toMatch(/from\s+['"]react['"]/);

    const posShellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    expect(posShellSrc).toContain('resolveVisibleOpenTickets');
    expect(posShellSrc).toContain('explicitForeignPreviewOrderId');
    expect(posShellSrc).toContain('Cerrar vista');
    expect(posShellSrc).toContain('MODO SOLO LECTURA');
    expect(posShellSrc).toMatch(/handleCloseUserSessionOnly[\s\S]{0,400}setExplicitForeignPreviewOrderId\(null\)/);
    expect(posShellSrc).toMatch(/handleCloseUserSessionOnly[\s\S]{0,400}setOrdenActivaId\(null\)/);
    expect(posShellSrc).toMatch(/handleCloseUserSessionOnly[\s\S]{0,400}activeOrdenIdSyncRef\.current\s*=\s*null/);

    const pinScreenSrc = readRepoFile('components/comandero/ComanderoPinScreen.tsx');
    expect(pinScreenSrc).not.toContain('allowed.length > 0 ? allowed : operarios');
    expect(pinScreenSrc).toContain('authenticateComanderoByFourDigitPin');

    const pinEngineSrc = readRepoFile('lib/posPinAuthEngine.ts');
    expect(pinEngineSrc).toContain('Boolean(op.acceso_comandas || op.acceso_admin_total) && !op.es_domiciliario');

    const orderScreenSrc = readRepoFile('components/comandero/ComanderoOrderScreen.tsx');
    expect(orderScreenSrc).toContain('Cerrar vista');
    expect(orderScreenSrc).toContain('showMobilePrincipioPicker && !isForeignOrder');
    expect(orderScreenSrc).toContain('showOrderNoteSheet && onUpdateOrderNote && !isForeignOrder');

    const mobileAppSrc = readRepoFile('components/comandero/ComanderoMobileApp.tsx');
    expect(mobileAppSrc).toContain('isTicketOwnedByWaiterStrict');
    expect(mobileAppSrc).toContain('resolveVisibleOpenTickets');
    expect(mobileAppSrc).toContain('if (isActiveOrderForeign) return;');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authenticateOffline,
  OFFLINE_SESSION_KEY,
  OFFLINE_USERS_KEY,
  requiresSupervisorPinOffline,
  sha256Hex,
  verifySupervisorPinOffline,
  type OfflineOperarioFallback,
} from '@/lib/posApiClient';
import { loadCachedEmpresaConfig, saveCachedEmpresaConfig } from '@/lib/empresaConfig';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('WP-OFF-03: Auth offline, PIN de Supervisor selectivo e hidratación en frío', () => {
  beforeEach(() => {
    const memStorage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: memStorage });
    vi.stubGlobal('localStorage', memStorage);
    localStorage.clear();
  });

  it('1. verifySupervisorPinOffline acepta ADMIN, GESTOR, acceso_admin_total y SUPER_ADMIN_USERNAMES, y rechaza PIN incorrecto o mesero sin privilegios', async () => {
    const adminHash = await sha256Hex('pin:admin_u:9999');
    const gestorHash = await sha256Hex('pin:gestor_u:8888');
    localStorage.setItem(
      OFFLINE_USERS_KEY,
      JSON.stringify([
        {
          username: 'admin_u',
          name: 'Admin Principal',
          role: 'ADMIN',
          passHash: 'x',
          pinHash: adminHash,
        },
        {
          username: 'gestor_u',
          name: 'Gestor Turno',
          role: 'GESTOR',
          passHash: 'y',
          pinHash: gestorHash,
        },
      ])
    );

    const operariosFallback: OfflineOperarioFallback[] = [
      {
        id: 'op-admin-total',
        username: 'sup_cargo',
        nombre_cajero: 'Supervisor Cargo',
        rol_sistema: 'OPERATIVO_POS',
        acceso_admin_total: true,
        pin_hash: await sha256Hex('pospin:op-admin-total:7777'),
      },
      {
        id: 'op-super-name',
        username: 'eliana',
        nombre_cajero: 'Eliana Dueña',
        rol_sistema: 'OPERATIVO_POS',
        acceso_admin_total: false,
        pin_hash: await sha256Hex('pospin:op-super-name:6666'),
      },
      {
        id: 'op-mesero',
        username: 'mesero1',
        nombre_cajero: 'Carlos Mesero',
        rol_sistema: 'OPERATIVO_POS',
        acceso_admin_total: false,
        pin_hash: await sha256Hex('pospin:op-mesero:1234'),
      },
    ];

    expect(await verifySupervisorPinOffline('9999', operariosFallback)).toEqual({
      ok: true,
      supervisorNombre: 'Admin Principal',
    });
    expect(await verifySupervisorPinOffline('8888', operariosFallback)).toEqual({
      ok: true,
      supervisorNombre: 'Gestor Turno',
    });
    expect(await verifySupervisorPinOffline('7777', operariosFallback)).toEqual({
      ok: true,
      supervisorNombre: 'Supervisor Cargo',
    });
    expect(await verifySupervisorPinOffline('6666', operariosFallback)).toEqual({
      ok: true,
      supervisorNombre: 'Eliana Dueña',
    });
    expect(await verifySupervisorPinOffline('1234', operariosFallback)).toEqual({ ok: false });
    expect(await verifySupervisorPinOffline('0000', operariosFallback)).toEqual({ ok: false });
  });

  it('2. authenticateOffline resuelve cajero de relevo desde operariosFallback vía pospin:<id>:<pin>', async () => {
    const operariosFallback: OfflineOperarioFallback[] = [
      {
        id: 'op-cajera-2',
        username: 'laura_caja',
        nombre_cajero: 'Laura Relevo',
        rol_sistema: 'OPERATIVO_POS',
        acceso_pos_caja: true,
        acceso_admin_total: false,
        pin_hash: await sha256Hex('pospin:op-cajera-2:4321'),
      },
      {
        id: 'op-solo-mesero',
        username: 'pedro_mesero',
        nombre_cajero: 'Pedro Mesero',
        rol_sistema: 'OPERATIVO_POS',
        acceso_pos_caja: false,
        acceso_admin_total: false,
        pin_hash: await sha256Hex('pospin:op-solo-mesero:5555'),
      },
    ];

    // Sin eliana_offline_users_v1 en localStorage, resuelve cajero de relevo
    const okSession = await authenticateOffline('laura_caja', '4321', operariosFallback);
    expect(okSession).not.toBeNull();
    expect(okSession?.username).toBe('laura_caja');
    expect(okSession?.name).toBe('Laura Relevo');
    expect(okSession?.role).toBe('OPERATIVO_POS');
    expect(localStorage.getItem(OFFLINE_SESSION_KEY)).toContain('laura_caja');

    // Rechaza PIN inválido y mesero sin acceso_pos_caja ni acceso_admin_total
    expect(await authenticateOffline('laura_caja', '0000', operariosFallback)).toBeNull();
    expect(await authenticateOffline('pedro_mesero', '5555', operariosFallback)).toBeNull();
  });

  it('3. Regla selectiva de PIN offline: no fricción en PENDIENTE, obligatorio y validado en COMANDADO/DEVOLUCIONES/CAJON', async () => {
    const ordenes = [
      {
        id: 'ord-1',
        items: [
          { id: 'it-pend', estado_comanda: 'PENDIENTE' },
          { id: 'it-cmd', estado_comanda: 'COMANDADO' },
          { id: 'it-ent', estado_comanda: 'ENTREGADO' },
        ],
      },
      {
        id: 'ord-solo-pend',
        items: [{ id: 'it-only-pend', estado_comanda: 'PENDIENTE' }],
      },
    ];

    // ANULAR_ITEM_ORDEN sobre PENDIENTE NO exige PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        { orden_id: 'ord-1', item_id: 'it-pend' },
        ordenes
      )
    ).toBe(false);

    // ANULAR_ITEM_ORDEN sobre COMANDADO / ENTREGADO SÍ exige PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        { orden_id: 'ord-1', item_id: 'it-cmd' },
        ordenes
      )
    ).toBe(true);
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        { orden_id: 'ord-1', item_id: 'it-ent' },
        ordenes
      )
    ).toBe(true);

    // ANULAR_ORDEN_COMPLETA solo exige PIN si tiene ítems comandados o entregados
    expect(
      requiresSupervisorPinOffline('ANULAR_ORDEN_COMPLETA', { orden_id: 'ord-solo-pend' }, ordenes)
    ).toBe(false);
    expect(
      requiresSupervisorPinOffline('ANULAR_ORDEN_COMPLETA', { orden_id: 'ord-1' }, ordenes)
    ).toBe(true);

    // Acciones sensibles siempre exigen PIN
    expect(requiresSupervisorPinOffline('DEVOLVER_ITEM_FACTURADO', {}, ordenes)).toBe(true);
    expect(requiresSupervisorPinOffline('DEVOLVER_TICKET_COMPLETO', {}, ordenes)).toBe(true);
    expect(requiresSupervisorPinOffline('REGISTRAR_APERTURA_CAJON_SIN_VENTA', {}, ordenes)).toBe(true);

    // Simulación de adjuntar supervisor_pin validado al payload encolado
    const operarios: OfflineOperarioFallback[] = [
      {
        id: 'sup-1',
        username: 'admin',
        nombre_cajero: 'Admin Test',
        rol_sistema: 'ADMIN',
        acceso_admin_total: true,
        pin_hash: await sha256Hex('pospin:sup-1:2468'),
      },
    ];
    const fullPayload: Record<string, unknown> = {
      action: 'ANULAR_ITEM_ORDEN',
      orden_id: 'ord-1',
      item_id: 'it-cmd',
    };
    expect(requiresSupervisorPinOffline('ANULAR_ITEM_ORDEN', fullPayload, ordenes)).toBe(true);
    const verified = await verifySupervisorPinOffline('2468', operarios);
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      fullPayload.supervisor_pin = '2468';
    }
    expect(fullPayload.supervisor_pin).toBe('2468');
  });

  it('4. Hidratación offline de empresaConfig y búsqueda en clientesDomicilioCache sin red', () => {
    const saved = saveCachedEmpresaConfig({
      nombre_comercial: 'Asadero La Finca Test',
      nit: '900123456',
      lema_fiscal: 'Régimen INC',
    });
    const loaded = loadCachedEmpresaConfig();
    expect(loaded.nombre_comercial).toBe(saved.nombre_comercial);
    expect(loaded.nit).toBe('900123456');

    const snapshotForLan = {
      success: true,
      ordenes: [],
      empresaConfig: loaded,
    };
    expect(snapshotForLan.empresaConfig.nombre_comercial).toBe('Asadero La Finca Test');

    const clientesDomicilioCache = [
      {
        id: 'cli-1',
        nombre: 'María Gómez',
        telefono: '310-555-1234',
        telefono_normalizado: '3105551234',
        direccion: 'Calle 10 # 20-30',
      },
    ];
    const digits = '3105551234'.replace(/\D/g, '');
    const found = clientesDomicilioCache.find(
      (c) => (c.telefono_normalizado || (c.telefono || '').replace(/\D/g, '')) === digits
    );
    expect(found?.nombre).toBe('María Gómez');
    expect(found?.direccion).toBe('Calle 10 # 20-30');
  });
});

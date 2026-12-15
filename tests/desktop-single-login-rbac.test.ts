import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import localManifest from '@/config/pos-release-manifest.json';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { AUTH_COOKIE_NAME, CAJERO_COOKIE_NAME } from '@/lib/authServer';
import {
  BOUND_CAJA_CACHE_KEY,
  clearDesktopAuthSession,
  DESKTOP_TOKEN_KEY,
  OFFLINE_SESSION_KEY,
} from '@/lib/posApiClient';
import {
  computeHubUpdateState,
  filterSuiteModulesForUser,
  type PosReleaseManifest,
} from '@/lib/posUpdater';
import {
  canUserAccessHub,
  canUserAccessPath,
  resolvePostLoginDestination,
} from '@/lib/rbacPermissions';

const BASE = localManifest as PosReleaseManifest;

describe('Desktop Single-Login & 3-Level RBAC', () => {
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
  });

  it('(a) OPERATIVO_POS va directo a POS, no accede al Hub y ve [] módulos en Hub', () => {
    const cajero = { username: 'maria', role: 'OPERATIVO_POS' };
    const state = computeHubUpdateState(BASE, null, null, '1.0.0');

    expect(resolvePostLoginDestination(cajero)).toBe('POS');
    expect(canUserAccessHub(cajero)).toBe(false);
    expect(filterSuiteModulesForUser(state.modules, cajero)).toEqual([]);
  });

  it('(b) BODEGA accede al Hub con 3 módulos exactos y bloquea módulos administrativos y Libro de Caja', () => {
    const bodega = { username: 'juan', role: 'BODEGA' };
    const state = computeHubUpdateState(BASE, null, null, '1.0.0');

    expect(resolvePostLoginDestination(bodega)).toBe('HUB');
    expect(canUserAccessHub(bodega)).toBe(true);
    expect(filterSuiteModulesForUser(state.modules, bodega).map((m) => m.key)).toEqual([
      'POS',
      'COSTEO_DIARIO',
      'INVENTARIO_CONSOLIDADO',
    ]);

    for (const blockedPath of [
      '/informes',
      '/libros-apoyo',
      '/admin-pos',
      '/compras',
      '/ventas',
      '/crm',
      '/notificaciones',
    ]) {
      expect(canUserAccessPath(bodega, blockedPath)).toBe(false);
    }
  });

  it('(c) ADMIN accede al Hub con 17 módulos y PosOpenShiftGate hereda usuario autenticado sin pedir contraseña de cajero', () => {
    const admin = { username: 'admin', role: 'ADMIN' };
    const state = computeHubUpdateState(BASE, null, null, '1.0.0');

    expect(resolvePostLoginDestination(admin)).toBe('HUB');
    expect(canUserAccessHub(admin)).toBe(true);
    expect(filterSuiteModulesForUser(state.modules, admin)).toHaveLength(17);

    const gateSource = fs.readFileSync(
      path.join(process.cwd(), 'components/pos/PosShiftGateModal.tsx'),
      'utf8'
    );
    expect(gateSource).toContain('authenticatedUser?:');
    expect(gateSource).toContain('const hasInheritedUser = Boolean(authenticatedUser?.username)');
    expect(gateSource).toContain("cashier_password: ''");
    expect(gateSource).toContain('Volver al Hub');
    expect(gateSource).toContain('Cambiar de Usuario / Cerrar Sesión');
  });

  it('(d) Logout global limpia sesiones preservando device_id y caja vinculada, y expira ambas cookies en /api/auth/logout', async () => {
    const store = new Map<string, string>([
      [DESKTOP_TOKEN_KEY, 'tok_123'],
      [OFFLINE_SESSION_KEY, '{"username":"maria"}'],
      ['eliana_auth_session', '{"username":"maria"}'],
      ['la_finca_auth_session', '{"username":"maria"}'],
      ['eliana_device_id_v1', 'dev-uuid-keep'],
      [BOUND_CAJA_CACHE_KEY, '{"cajaId":"c1","cajaNombre":"Caja 1"}'],
    ]);

    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;

    (globalThis as Record<string, unknown>).window = {};
    (globalThis as Record<string, unknown>).localStorage = mockStorage;

    clearDesktopAuthSession();

    expect(store.has(DESKTOP_TOKEN_KEY)).toBe(false);
    expect(store.has(OFFLINE_SESSION_KEY)).toBe(false);
    expect(store.has('eliana_auth_session')).toBe(false);
    expect(store.has('la_finca_auth_session')).toBe(false);
    expect(store.get('eliana_device_id_v1')).toBe('dev-uuid-keep');
    expect(store.get(BOUND_CAJA_CACHE_KEY)).toBe('{"cajaId":"c1","cajaNombre":"Caja 1"}');

    const res = await logoutPost();
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`) && c.includes('Max-Age=0'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith(`${CAJERO_COOKIE_NAME}=`) && c.includes('Max-Age=0'))).toBe(true);
  });
});

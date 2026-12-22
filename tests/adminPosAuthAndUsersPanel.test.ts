import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  authorizeAdminOrGestorRequest,
  resolveVerifiedRequestSession,
  signAdminAccessToken,
  signAuthToken,
} from '@/lib/authServer';
import {
  DESKTOP_SERVER_URL_KEY,
  getApiBaseUrl,
  isStandaloneTauriPosShell,
} from '@/lib/posApiClient';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeMockRequest(headersInit: Record<string, string> = {}) {
  const headers = new Headers(headersInit);
  return { headers };
}

describe('WP-BUG-01: resolveVerifiedRequestSession & authorizeAdminOrGestorRequest', () => {
  it('autoriza 200 por cookie @admin aunque Authorization tenga eliana_dt_*', async () => {
    const adminCookie = await signAuthToken({
      username: 'admin',
      name: 'Admin',
      role: 'ADMIN',
    });

    const req = makeMockRequest({
      cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(adminCookie)}`,
      authorization: 'Bearer eliana_dt_fake_device_token_12345',
    });

    const resolved = await resolveVerifiedRequestSession(req);
    expect(resolved.source).toBe('cookie');
    expect(resolved.session?.username).toBe('admin');
    expect(resolved.deviceToken).toBe('eliana_dt_fake_device_token_12345');

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(true);
    expect(auth.status).toBe(200);
    expect(auth.role).toBe('ADMIN');
  });

  it('autoriza 200 por cookie @admin aunque Authorization tenga un JWT vencido', async () => {
    const adminCookie = await signAuthToken({
      username: 'admin',
      name: 'Admin',
      role: 'ADMIN',
    });
    const expiredJwt = await signAuthToken(
      {
        username: 'admin',
        name: 'Admin',
        role: 'ADMIN',
      },
      -60
    );

    const req = makeMockRequest({
      cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(adminCookie)}`,
      authorization: `Bearer ${expiredJwt}`,
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(true);
    expect(auth.status).toBe(200);
    expect(auth.source).toBe('cookie');
  });

  it('autoriza 200 por Authorization Bearer JWT admin cuando no hay cookie', async () => {
    const adminJwt = await signAuthToken({
      username: 'eliana',
      name: 'Eliana',
      role: 'ADMIN',
    });

    const req = makeMockRequest({
      authorization: `Bearer ${adminJwt}`,
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(true);
    expect(auth.status).toBe(200);
    expect(auth.source).toBe('authorization-bearer');
  });

  it('autoriza 200 por header X-Eliana-Admin-Access válido', async () => {
    const adminAccessTok = await signAdminAccessToken('Admin POS', 'admin');
    const req = makeMockRequest({
      [ADMIN_ACCESS_HEADER]: adminAccessTok,
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(true);
    expect(auth.status).toBe(200);
    expect(auth.source).toBe('admin-access-header');
    expect(auth.session?.scope).toBe('POS_TERMINAL_ADMIN');
  });

  it('cae a x-eliana-token válido cuando cookie y bearer son inválidos o de dispositivo', async () => {
    const gestorJwt = await signAuthToken({
      username: 'gestor_prueba',
      name: 'Gestor',
      role: 'GESTOR',
    });
    const req = makeMockRequest({
      cookie: `${AUTH_COOKIE_NAME}=invalid.token`,
      authorization: 'Bearer eliana_dt_device_only',
      'x-eliana-token': gestorJwt,
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(true);
    expect(auth.status).toBe(200);
    expect(auth.source).toBe('x-eliana-token');
  });

  it('rechaza 403 a usuario OPERATIVO_POS autenticado', async () => {
    const opJwt = await signAuthToken({
      username: 'mesero1',
      name: 'Mesero Uno',
      role: 'OPERATIVO_POS',
    });
    const req = makeMockRequest({
      cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(opJwt)}`,
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(true);
    expect(auth.authorized).toBe(false);
    expect(auth.status).toBe(403);
  });

  it('rechaza 401 sin credenciales válidas (incluyendo solo eliana_dt_*)', async () => {
    const req = makeMockRequest({
      authorization: 'Bearer eliana_dt_device_only',
    });

    const auth = await authorizeAdminOrGestorRequest(req);
    expect(auth.authenticated).toBe(false);
    expect(auth.authorized).toBe(false);
    expect(auth.status).toBe(401);
  });
});

describe('WP-BUG-01: isStandaloneTauriPosShell & getApiBaseUrl', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;

  function mockBrowserEnv(url: string, storage: Record<string, string> = {}, withTauri = true) {
    const parsed = new URL(url);
    const store = new Map<string, string>(Object.entries(storage));
    const localStorageMock = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    };
    const windowMock: Record<string, unknown> = {
      location: {
        href: parsed.href,
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port,
        origin: parsed.origin,
        pathname: parsed.pathname,
      },
      localStorage: localStorageMock,
    };
    if (withTauri) {
      windowMock.__TAURI_INTERNALS__ = {};
    }
    vi.stubGlobal('window', windowMock);
    vi.stubGlobal('localStorage', localStorageMock);
  }

  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalWindow !== undefined) {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalLocalStorage !== undefined) {
      (globalThis as { localStorage?: unknown }).localStorage = originalLocalStorage;
    }
  });

  it('retorna mismo origen relativo "" en ventana Suite con __TAURI_INTERNALS__ sobre localhost:3000', () => {
    mockBrowserEnv('http://localhost:3000/admin-pos', {}, true);
    expect(isStandaloneTauriPosShell()).toBe(false);
    expect(getApiBaseUrl()).toBe('');
  });

  it('retorna mismo origen relativo "" en ventana Suite con __TAURI_INTERNALS__ sobre lafincaweb.vercel.app', () => {
    mockBrowserEnv('https://lafincaweb.vercel.app/admin-pos', {}, true);
    expect(isStandaloneTauriPosShell()).toBe(false);
    expect(getApiBaseUrl()).toBe('');
  });

  it('resuelve DESKTOP_SERVER_URL_KEY / DEFAULT_CLOUD_ORIGIN en shell http://tauri.localhost', () => {
    mockBrowserEnv('http://tauri.localhost/', {}, true);
    expect(isStandaloneTauriPosShell()).toBe(true);
    expect(getApiBaseUrl()).toBe('https://lafincaweb.vercel.app');

    mockBrowserEnv(
      'http://tauri.localhost/',
      { [DESKTOP_SERVER_URL_KEY]: 'http://192.168.1.50:3000' },
      true
    );
    expect(isStandaloneTauriPosShell()).toBe(true);
    expect(getApiBaseUrl()).toBe('http://192.168.1.50:3000');
  });

  it('resuelve DESKTOP_SERVER_URL_KEY / DEFAULT_CLOUD_ORIGIN en shell Vite http://localhost:1420', () => {
    mockBrowserEnv('http://localhost:1420/', {}, true);
    expect(isStandaloneTauriPosShell()).toBe(true);
    expect(getApiBaseUrl()).toBe('https://lafincaweb.vercel.app');

    mockBrowserEnv(
      'http://localhost:1420/',
      { [DESKTOP_SERVER_URL_KEY]: 'http://localhost:3000' },
      true
    );
    expect(isStandaloneTauriPosShell()).toBe(true);
    expect(getApiBaseUrl()).toBe('http://localhost:3000');
  });
});

describe('WP-BUG-01: regresión anti-loop y contratos estáticos', () => {
  it('AdminUsuariosPersonalPanel y AdminClientesPanel usan notifyRef, loadError, Reintentar y finally', () => {
    for (const file of [
      'components/admin-pos/AdminUsuariosPersonalPanel.tsx',
      'components/admin-pos/AdminClientesPanel.tsx',
    ]) {
      const src = readRepoFile(file);
      expect(src).toContain('notifyRef');
      expect(src).toContain('loadError');
      expect(src).toContain('Reintentar');
      expect(src).toContain('finally');
      expect(src).toContain('setLoading(false)');
    }
  });

  it('app/admin-pos/page.tsx memoriza notify con useCallback y usa posFetch en lugar de fetch crudo', () => {
    const src = readRepoFile('app/admin-pos/page.tsx');
    expect(src).toMatch(/const\s+notify\s*=\s*useCallback\(/);
    expect(src).toContain('notifyTimerRef');
    expect(src).toContain('posFetch(');
    expect(src).not.toMatch(/\bfetch\s*\(/);
  });

  it('AdminCargosAccesosTab migra a posFetch y elimina window.confirm', () => {
    const src = readRepoFile('components/admin-pos/AdminCargosAccesosTab.tsx');
    expect(src).toContain('posFetch(');
    expect(src).not.toMatch(/\bfetch\s*\(/);
    expect(src).not.toContain('window.confirm');
    expect(src).toContain('confirmDeleteCargoId');
  });

  it('cero imports next/* en lib/authServer.ts, lib/posApiClient.ts y components/admin-pos/*', () => {
    const adminPosDir = path.join(ROOT, 'components/admin-pos');
    const adminPosFiles = fs
      .readdirSync(adminPosDir)
      .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
      .map((f) => path.posix.join('components/admin-pos', f));

    const targets = ['lib/authServer.ts', 'lib/posApiClient.ts', ...adminPosFiles];
    for (const rel of targets) {
      const src = readRepoFile(rel);
      expect(src, `${rel} no debe importar next/*`).not.toMatch(/from\s+['"]next\//);
      expect(src, `${rel} no debe usar import('next/*')`).not.toMatch(/import\(\s*['"]next\//);
    }
  });

  it('middleware.ts es compatible con Edge Runtime (sin node:crypto) y amplía X-Eliana-Admin-Access', () => {
    const src = readRepoFile('middleware.ts');
    expect(src).not.toMatch(/from\s+['"]node:/);
    expect(src).toContain("pathname.startsWith('/api/admin-pos/')");
    expect(src).toContain("pathname.startsWith('/api/operarios')");
    expect(src).toContain("pathname.startsWith('/api/productos-venta')");
  });
});

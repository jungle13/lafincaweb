import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  DEFAULT_CLOUD_ORIGIN,
  DEPRECATED_CLOUD_ORIGINS,
  isDeprecatedCloudOrigin,
  normalizeCloudOrigin,
} from '@/lib/cloudOrigin';
import { loadComanderoLanConfig } from '@/lib/comanderoLanClient';
import {
  buildDesktopSuiteSsoUrl,
  DESKTOP_SERVER_URL_KEY,
  formatNonJsonHttpError,
  getApiBaseUrl,
  getPosCloudBaseUrl,
  getPosCloudCircuitState,
  normalizePosCloudOrigin,
  parseJsonSafe,
  probePosCloudHealthAndResetCircuit,
  recordPosCloudFailure,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import { resolveSafeRedirectOrigin } from '@/lib/ssoRedirectOrigin';
import { prepareDeterministicOutboxChunk } from '@/lib/posOutboxSyncEngine';
import { summarizeOutboxOperation } from '@/lib/posSyncDiagnostics';

const ROOT = path.resolve(__dirname, '..');

function createMockLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('WP-SYNC-03: normalización de URLs Cloud/Desktop y SSO', () => {
  beforeEach(() => {
    resetPosCloudCircuit();
    const mockStorage = createMockLocalStorage();
    vi.stubGlobal('localStorage', mockStorage);
    vi.stubGlobal('window', {
      localStorage: mockStorage,
      location: { origin: 'http://tauri.localhost', hostname: 'tauri.localhost' },
      dispatchEvent: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetPosCloudCircuit();
  });

  it('normaliza 0.0.0.0, ::, hosts locales sin esquema, RFC1918 y dominios públicos', () => {
    expect(normalizePosCloudOrigin('')).toBe('https://eliana-pos.vercel.app');
    expect(normalizePosCloudOrigin('http://0.0.0.0:3000/admin-pos')).toBe('http://localhost:3000');
    expect(normalizePosCloudOrigin('http://[::]:3000/cocina')).toBe('http://localhost:3000');
    expect(normalizePosCloudOrigin('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizePosCloudOrigin('127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(normalizePosCloudOrigin('192.168.1.50:3000')).toBe('http://192.168.1.50:3000');
    expect(normalizePosCloudOrigin('10.0.0.5:3000')).toBe('http://10.0.0.5:3000');
    expect(normalizePosCloudOrigin('172.20.10.2:3000')).toBe('http://172.20.10.2:3000');
    expect(normalizePosCloudOrigin('servidor.local:3000')).toBe('http://servidor.local:3000');
    expect(normalizePosCloudOrigin('eliana-pos.vercel.app')).toBe('https://eliana-pos.vercel.app');
    expect(normalizePosCloudOrigin('https://eliana-pos.vercel.app/admin-pos/')).toBe(
      'https://eliana-pos.vercel.app'
    );
  });

  it('buildDesktopSuiteSsoUrl sanea 0.0.0.0 y bloquea open-redirects', () => {
    localStorage.setItem(DESKTOP_SERVER_URL_KEY, 'http://0.0.0.0:3000/admin-pos');

    expect(buildDesktopSuiteSsoUrl('/admin-pos', null)).toBe('http://localhost:3000/admin-pos');
    expect(buildDesktopSuiteSsoUrl('/admin-pos', 'tok_123')).toBe(
      'http://localhost:3000/api/auth/sso?token=tok_123&next=%2Fadmin-pos'
    );
    expect(buildDesktopSuiteSsoUrl('//evil.com/phish', 'tok_123')).toBe(
      'http://localhost:3000/api/auth/sso?token=tok_123&next=%2F'
    );
    expect(buildDesktopSuiteSsoUrl('https://evil.com', null)).toBe('http://localhost:3000/');
    expect(buildDesktopSuiteSsoUrl('/cocina', 't')).not.toContain('0.0.0.0');
    expect(buildDesktopSuiteSsoUrl('/cocina', 't')).not.toContain('tauri.localhost');
  });

  it('resolveSafeRedirectOrigin reemplaza 0.0.0.0 por localhost respetando Host y x-forwarded-*', () => {
    const reqLocalhost = new NextRequest('http://0.0.0.0:3000/api/auth/sso?next=%2Fadmin-pos', {
      headers: { host: 'localhost:3000' },
    });
    expect(resolveSafeRedirectOrigin(reqLocalhost)).toBe('http://localhost:3000');

    const reqZero = new NextRequest('http://0.0.0.0:3000/api/auth/sso?next=%2Fadmin-pos', {
      headers: { host: '0.0.0.0:3000' },
    });
    expect(resolveSafeRedirectOrigin(reqZero)).toBe('http://localhost:3000');

    const reqForwarded = new NextRequest('http://0.0.0.0:3000/api/auth/sso?next=%2Fadmin-pos', {
      headers: {
        'x-forwarded-host': 'eliana-pos.vercel.app, proxy.internal',
        'x-forwarded-proto': 'https, http',
      },
    });
    expect(resolveSafeRedirectOrigin(reqForwarded)).toBe('https://eliana-pos.vercel.app');
  });

  it('probePosCloudHealthAndResetCircuit hace bypass en OPEN y cierra a CLOSED con 200 OK', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    recordPosCloudFailure('simulated_outage');
    expect(getPosCloudCircuitState().status).toBe('OPEN');

    const res = await probePosCloudHealthAndResetCircuit('0.0.0.0:3000');
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(getPosCloudCircuitState().status).toBe('CLOSED');
    expect(localStorage.getItem(DESKTOP_SERVER_URL_KEY)).toBe('http://localhost:3000');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prepareDeterministicOutboxChunk aplica fallback seq legado, blockedDetails e ignoreBackoff', () => {
    const now = 10_000;
    const ops = [
      { op_id: 'off-op-1000-2', action: 'FACTURAR_ORDEN', orden_id: 'ord-1' },
      { op_id: 'off-op-1000-1', action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'ord-1' },
    ];
    const retryMap = new Map([['off-op-1000-1', { count: 1, nextRetryAt: now + 30_000 }]]);

    const blocked = prepareDeterministicOutboxChunk(ops, retryMap, {}, now, 25);
    expect(blocked.readyOps).toHaveLength(0);
    expect(blocked.blockedDetails['off-op-1000-1']).toEqual({
      reason: 'BACKOFF',
      nextRetryAt: now + 30_000,
    });
    expect(blocked.blockedDetails['off-op-1000-2']).toEqual({
      reason: 'PARENT_ENTITY',
      parentEntity: 'orden:ord-1',
    });

    const forced = prepareDeterministicOutboxChunk(ops, retryMap, {}, now, 25, undefined, {
      ignoreBackoff: true,
    });
    expect(forced.readyOps.map((o) => o.op_id)).toEqual(['off-op-1000-1', 'off-op-1000-2']);
  });

  it('summarizeOutboxOperation produce resúmenes legibles para operaciones clave', () => {
    expect(
      summarizeOutboxOperation({
        action: 'FACTURAR_ORDEN',
        consecutivo_offline: 'OFF-CAJA1-261221-0003',
        mesa_numero: '4',
        gran_total: 48500,
        cliente_nombre: 'Juan Pérez',
      })
    ).toBe('Factura OFF-CAJA1-261221-0003 · Mesa 4 · $48.500 · Juan Pérez');

    expect(
      summarizeOutboxOperation({
        action: 'MOVIMIENTO_EFECTIVO_CAJA',
        tipo: 'SALIDA',
        consecutivo_offline: 'RC-OFF-261221-0002',
        insumo_nombre: 'Cilantro',
        valor: 12000,
      })
    ).toBe('Salida F8 RC-OFF-261221-0002 · Cilantro · $12.000');

    expect(
      summarizeOutboxOperation({
        action: 'REGISTRAR_ABONO_CREDITO',
        cliente_nombre: 'María Gómez',
        monto_abonado: 25000,
        metodo_pago: 'EFECTIVO',
      })
    ).toBe('Abono cartera · María Gómez · $25.000 · EFECTIVO');
  });

  it('cumple contratos estáticos de SSO, Desktop y Rust', () => {
    const ssoSource = fs.readFileSync(path.join(ROOT, 'app/api/auth/sso/route.ts'), 'utf8');
    expect(ssoSource).not.toMatch(/new\s+URL\([^,]+,\s*req\.url\)/);
    expect(ssoSource).toContain('resolveSafeRedirectOrigin(req)');

    const desktopMainSource = fs.readFileSync(path.join(ROOT, 'pos-desktop/main.tsx'), 'utf8');
    expect(desktopMainSource).toContain('buildDesktopSuiteSsoUrl(');
    expect(desktopMainSource).toContain('normalizePosCloudOrigin(');

    const cocinaTabSource = fs.readFileSync(
      path.join(ROOT, 'components/admin-pos/AdminDispositivosCocinaTab.tsx'),
      'utf8'
    );
    expect(cocinaTabSource).toContain("buildDesktopSuiteSsoUrl('/cocina'");
    expect(cocinaTabSource).toContain('openSuiteModuleWindow(');

    const rustSource = fs.readFileSync(path.join(ROOT, 'src-tauri/src/main.rs'), 'utf8');
    expect(rustSource).toContain('fn sanitize_outbound_desktop_url(');
    expect(rustSource).toMatch(/sanitize_outbound_desktop_url\(&url\)/);
  });

  it('auto-migra dominios retirados (lafincaweb.vercel.app) a DEFAULT_CLOUD_ORIGIN en Desktop y Comandero', () => {
    expect(DEPRECATED_CLOUD_ORIGINS).toContain('https://lafincaweb.vercel.app');
    expect(isDeprecatedCloudOrigin('https://lafincaweb.vercel.app')).toBe(true);
    expect(isDeprecatedCloudOrigin('https://LAFINCAWEB.VERCEL.APP/api/auth/login')).toBe(true);
    expect(isDeprecatedCloudOrigin('lafincaweb.vercel.app/')).toBe(true);
    expect(isDeprecatedCloudOrigin('https://eliana-pos.vercel.app')).toBe(false);

    expect(normalizeCloudOrigin('https://lafincaweb.vercel.app')).toBe(DEFAULT_CLOUD_ORIGIN);
    expect(normalizeCloudOrigin('https://lafincaweb.vercel.app/')).toBe(DEFAULT_CLOUD_ORIGIN);
    expect(normalizePosCloudOrigin('https://lafincaweb.vercel.app/api/pos')).toBe(
      DEFAULT_CLOUD_ORIGIN
    );

    localStorage.setItem(DESKTOP_SERVER_URL_KEY, 'https://lafincaweb.vercel.app');
    expect(getPosCloudBaseUrl()).toBe(DEFAULT_CLOUD_ORIGIN);
    expect(localStorage.getItem(DESKTOP_SERVER_URL_KEY)).toBe(DEFAULT_CLOUD_ORIGIN);

    localStorage.setItem(DESKTOP_SERVER_URL_KEY, 'https://lafincaweb.vercel.app/');
    expect(getApiBaseUrl()).toBe(DEFAULT_CLOUD_ORIGIN);
    expect(localStorage.getItem(DESKTOP_SERVER_URL_KEY)).toBe(DEFAULT_CLOUD_ORIGIN);

    localStorage.setItem(
      'eliana_apk_lan_config_v2',
      JSON.stringify({
        hostIp: '192.168.1.10',
        port: 4545,
        cloudUrl: 'https://lafincaweb.vercel.app',
      })
    );
    const migratedLan = loadComanderoLanConfig();
    expect(migratedLan.cloudUrl).toBe(DEFAULT_CLOUD_ORIGIN);
    const persistedLan = JSON.parse(localStorage.getItem('eliana_apk_lan_config_v2') || '{}');
    expect(persistedLan.cloudUrl).toBe(DEFAULT_CLOUD_ORIGIN);
  });

  it('maneja respuestas no-JSON (HTTP 402 Payment required / HTML) sin lanzar SyntaxError', async () => {
    const res402 = new Response('Payment required', {
      status: 402,
      headers: { 'Content-Type': 'text/plain' },
    });
    const parsed402 = await parseJsonSafe(res402);
    expect(parsed402.ok).toBe(false);
    expect(formatNonJsonHttpError(res402.status, parsed402.rawText)).toBe(
      'Error del servidor (HTTP 402): Payment required Verifica la URL del servidor nube.'
    );

    const resHtml = new Response('<html><body><h1>Service Unavailable</h1></body></html>', {
      status: 503,
      headers: { 'Content-Type': 'text/html' },
    });
    const parsedHtml = await parseJsonSafe(resHtml);
    expect(parsedHtml.ok).toBe(false);
    expect(formatNonJsonHttpError(resHtml.status, parsedHtml.rawText)).toBe(
      'Error del servidor (HTTP 503): Service Unavailable Verifica la URL del servidor nube.'
    );
  });
});

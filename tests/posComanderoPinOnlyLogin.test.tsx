import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashWaiterPin } from '@/lib/posMultiTerminal';
import {
  COMANDERO_OPERARIOS_CACHE_KEY,
  loadCachedComanderoOperarios,
  saveCachedComanderoOperarios,
} from '@/lib/comanderoLanClient';
import { authenticateComanderoByFourDigitPin } from '@/lib/posApiClient';
import type { OperarioPos } from '@/components/pos/types';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

async function makeOperario(
  overrides: Partial<OperarioPos> & { id: string; rawPin: string }
): Promise<OperarioPos> {
  const { rawPin, ...rest } = overrides;
  const pin_hash = await hashWaiterPin(overrides.id, rawPin);
  return {
    username: overrides.username || `user_${overrides.id}`,
    nombre_cajero: overrides.nombre_cajero || `Mesero ${overrides.id}`,
    cargo_area: overrides.cargo_area || 'Servicio',
    has_pin: true,
    pin_hash,
    acceso_comandas: true,
    acceso_admin_total: false,
    es_domiciliario: false,
    ...rest,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WP-PIN-02: Login Solo-PIN en Comanderas (PC y Android)', () => {
  it('elimina por completo la grilla de usuarios y selectores de tarjeta en ComanderoPinScreen y PosWaiterPinGate', () => {
    const mobilePin = readRepoFile('components/comandero/ComanderoPinScreen.tsx');
    const pcPin = readRepoFile('components/pos/PosWaiterPinGate.tsx');

    // Comandera Android / Móvil
    expect(mobilePin).not.toContain('selectedWaiter');
    expect(mobilePin).not.toContain('waiterCardRefs');
    expect(mobilePin).not.toContain('focusedIdx');
    expect(mobilePin).not.toContain('Selecciona tu Usuario');
    expect(mobilePin).not.toContain('meseros.map');
    expect(mobilePin).toContain('authenticateComanderoByFourDigitPin');
    expect(mobilePin).toContain('pauseKeyboardCapture');
    expect(mobilePin).toContain('PIN incorrecto');
    expect(mobilePin).toContain('PIN duplicado en el sistema. Pide al Administrador asignar un PIN único.');
    expect(mobilePin).toContain('Este usuario no tiene permiso para Comanderas.');

    // Comandera PC / Web
    expect(pcPin).not.toContain('pendingWaiter');
    expect(pcPin).not.toContain('waiterCardRefs');
    expect(pcPin).not.toContain('focusedIdx');
    expect(pcPin).not.toContain('Selecciona tu usuario para tomar pedidos y comandar');
    expect(pcPin).not.toContain('meserosList.map');
    expect(pcPin).not.toContain('sm:hidden');
    expect(pcPin).toContain('authenticateComanderoByFourDigitPin');
    expect(pcPin).toContain('pauseKeyboardCapture');
    expect(pcPin).toContain('onAuthenticated');
  });

  it('authenticateComanderoByFourDigitPin resuelve en Capa 1 (Local), Capa 2 (LAN :4545) y Capa 3 (Cloud)', async () => {
    const mesera1 = await makeOperario({ id: 'op-1', nombre_cajero: 'Ana', rawPin: '2468' });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    // Capa 1: Local rápido sin red
    const localOk = await authenticateComanderoByFourDigitPin({
      pin: '2468',
      operarios: [mesera1],
      lanHost: '192.168.1.50',
    });
    expect(localOk.ok).toBe(true);
    if (localOk.ok) {
      expect(localOk.layer).toBe('LOCAL');
      expect(localOk.waiter.id).toBe('op-1');
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Capa 2: Fallback LAN :4545 cuando el directorio local está vacío
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, waiter: { id: 'op-lan', nombre_cajero: 'Luis' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const lanOk = await authenticateComanderoByFourDigitPin<OperarioPos>({
      pin: '5519',
      operarios: [],
      lanHost: '192.168.1.50',
      lanKey: 'k-test',
    });
    expect(lanOk.ok).toBe(true);
    if (lanOk.ok) {
      expect(lanOk.layer).toBe('LAN');
      expect(lanOk.waiter.id).toBe('op-lan');
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('http://192.168.1.50:4545/lan/verify-waiter-pin');

    // Capa 3: Fallback Cloud comandero-bridge cuando LAN no responde
    fetchSpy.mockRejectedValueOnce(new Error('LAN timeout'));
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, waiter: { id: 'op-cloud', nombre_cajero: 'Clara' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const cloudOk = await authenticateComanderoByFourDigitPin<OperarioPos>({
      pin: '7391',
      operarios: [],
      lanHost: '192.168.1.50',
      cloudBridgeConfig: {
        cloudUrl: 'https://lafincaweb.vercel.app',
        deviceToken: 'tok-abc',
        deviceId: 'apk-1',
      },
    });
    expect(cloudOk.ok).toBe(true);
    if (cloudOk.ok) {
      expect(cloudOk.layer).toBe('CLOUD');
      expect(cloudOk.waiter.id).toBe('op-cloud');
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(String(fetchSpy.mock.calls[2][0])).toBe(
      'https://lafincaweb.vercel.app/api/pos/comandero-bridge'
    );
  });

  it('bloquea AMBIGUOUS_PIN e INSUFFICIENT_PERMISSIONS sin escalar innecesariamente', async () => {
    const dupA = await makeOperario({ id: 'op-a', rawPin: '4826' });
    const dupB = await makeOperario({ id: 'op-b', rawPin: '4826' });
    const domi = await makeOperario({
      id: 'op-dom',
      rawPin: '9137',
      acceso_comandas: true,
      es_domiciliario: true,
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const amb = await authenticateComanderoByFourDigitPin({
      pin: '4826',
      operarios: [dupA, dupB],
      lanHost: '192.168.1.50',
    });
    expect(amb.ok).toBe(false);
    if (!amb.ok) {
      expect(amb.code).toBe('AMBIGUOUS_PIN');
      expect(amb.layer).toBe('LOCAL');
    }

    const denied = await authenticateComanderoByFourDigitPin({
      pin: '9137',
      operarios: [domi],
      lanHost: '192.168.1.50',
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.code).toBe('INSUFFICIENT_PERMISSIONS');
      expect(denied.layer).toBe('LOCAL');
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('persiste caché offline de operarios y elimina auto-login silencioso por SAVED_WAITER_KEY en ComanderoMobileApp', async () => {
    const mockStorage = createMockStorage();
    vi.stubGlobal('window', { localStorage: mockStorage });

    expect(COMANDERO_OPERARIOS_CACHE_KEY).toBe('eliana_comandero_operarios_cache_v1');
    const op = await makeOperario({ id: 'op-cache', nombre_cajero: 'Sofía', rawPin: '6042' });
    saveCachedComanderoOperarios([op]);
    const loaded = loadCachedComanderoOperarios();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('op-cache');
    expect(loaded[0].pin_hash).toBe(op.pin_hash);

    // Lista vacía no sobrescribe caché válida
    saveCachedComanderoOperarios([]);
    expect(loadCachedComanderoOperarios()).toHaveLength(1);

    const mobileAppSrc = readRepoFile('components/comandero/ComanderoMobileApp.tsx');
    expect(mobileAppSrc).toContain('loadCachedComanderoOperarios()');
    expect(mobileAppSrc).not.toMatch(/localStorage\.getItem\(\s*SAVED_WAITER_KEY\s*\)/);
    expect(mobileAppSrc).not.toMatch(/localStorage\.setItem\(\s*SAVED_WAITER_KEY\s*,/);
    expect(mobileAppSrc).toContain('pauseKeyboardCapture={showAdminAuthModal}');
  });

  it('mantiene cero imports next/* y finales de línea LF en todos los archivos tocados', () => {
    const files = [
      'lib/comanderoLanClient.ts',
      'lib/posApiClient.ts',
      'components/comandero/ComanderoPinScreen.tsx',
      'components/comandero/ComanderoMobileApp.tsx',
      'components/pos/PosWaiterPinGate.tsx',
      'components/pos/PosAppShell.tsx',
    ];
    for (const rel of files) {
      const src = readRepoFile(rel);
      expect(src, `${rel} no debe importar next/*`).not.toMatch(/from\s+['"]next\//);
      expect(src, `${rel} debe usar LF`).not.toContain('\r\n');
    }
  });
});

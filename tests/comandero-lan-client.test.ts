import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  bindLanTerminal,
  buildLanBaseUrl,
  discoverPrimaryServerOnSubnet,
  fetchComanderoStateSmart,
  normalizeHostIp,
  probeLanHost,
  sendComanderoOpSmart,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';

const BASE_CFG: ComanderoLanConfig = {
  hostIp: '192.168.80.18',
  port: 4545,
  establishmentNodeId: 'pc-principal-uuid',
  deviceId: 'apk-device-1',
  boundCajaId: 'caja-cmd-1',
  boundCajaNombre: 'COMANDERO CELULAR 1',
  lanKey: 'mi-llave-lan',
  theme: 'LIGHT',
};

describe('comanderoLanClient (Strict Establishment LAN)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });

  it('normalizes host IPs and builds clean :4545 LAN URLs', () => {
    expect(normalizeHostIp('http://192.168.80.18:4545/comandero')).toBe('192.168.80.18');
    expect(normalizeHostIp('  192.168.1.55  ')).toBe('192.168.1.55');
    expect(buildLanBaseUrl('http://192.168.80.18:4545', 4545)).toBe('http://192.168.80.18:4545');
  });

  it('probes /lan/health and reads establishmentNodeId', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          service: 'Eliana POS LAN',
          version: '1.1.0',
          isPrimaryServer: true,
          cajaNombre: 'CAJA PRINCIPAL',
          establishmentNodeId: 'pc-principal-uuid',
          requiresLanKey: true,
        }),
      })
    );

    const res = await probeLanHost('192.168.80.18', 4545);
    expect(res).not.toBeNull();
    expect(res?.isPrimaryServer).toBe(true);
    expect(res?.establishmentNodeId).toBe('pc-principal-uuid');
    expect(res?.requiresLanKey).toBe(true);
  });

  it('discovers primary server matching expected establishmentNodeId', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('192.168.80.10:')) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              isPrimaryServer: true,
              establishmentNodeId: 'otro-restaurante',
            }),
          };
        }
        if (url.includes('192.168.80.18:')) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              isPrimaryServer: true,
              cajaNombre: 'CAJA PRINCIPAL',
              establishmentNodeId: 'pc-principal-uuid',
            }),
          };
        }
        throw new Error('timeout');
      })
    );

    const found = await discoverPrimaryServerOnSubnet('192.168.80', 4545, undefined, 'pc-principal-uuid');
    expect(found?.hostIp).toBe('192.168.80.18');
  });

  it('sends /lan/action with boundCajaNombre and X-Eliana-Lan-Key header', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, lanQueued: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await sendComanderoOpSmart(BASE_CFG, 'ENVIAR_COMANDA', { orden_id: 'ord-1' });
    expect(out.success).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://192.168.80.18:4545/lan/action');
    expect(init.headers['X-Eliana-Lan-Key']).toBe('mi-llave-lan');
    expect(JSON.parse(init.body).caja_nombre).toBe('COMANDERO CELULAR 1');
  });

  it('blocks operations outside establishment Wi-Fi instead of using 4G', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('LAN unreachable')));

    const stateRes = await fetchComanderoStateSmart(BASE_CFG);
    expect(stateRes.ok).toBe(false);
    expect(stateRes.transport).toBe('WAITING_ESTABLISHMENT_WIFI');

    const opRes = await sendComanderoOpSmart(BASE_CFG, 'ABRIR_O_AGREGAR_ORDEN', { mesa_numero: 4 });
    expect(opRes.success).toBe(false);
    expect(opRes.code).toBe('WAITING_ESTABLISHMENT_WIFI');
  });

  it('detects when Admin POS reassigns the device binding to another terminal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          mesas: [],
          ordenes: [],
          productos: [],
          operarios: [],
          cajasCatalogo: [
            {
              id: 'caja-cmd-1',
              nombre: 'COMANDERO CELULAR 1',
              device_id: 'otro-dispositivo-distinto',
            },
          ],
        }),
      })
    );

    const res = await fetchComanderoStateSmart(BASE_CFG);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.unboundByAdmin).toBe(true);
    }
  });

  it('binds terminal via POST /lan/bind-terminal with hashed password', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        terminal: {
          id: 'caja-cmd-1',
          nombre: 'COMANDERO CELULAR 1',
          tipo_terminal: 'COMANDERO_SALON',
          vinculada: true,
          device_id: 'apk-device-1',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await bindLanTerminal('192.168.80.18', 4545, 'mi-llave-lan', {
      cajaId: 'caja-cmd-1',
      password: '123',
      deviceId: 'apk-device-1',
    });
    expect(res.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://192.168.80.18:4545/lan/bind-terminal');
    expect(JSON.parse(init.body).passwordHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  buildLanBaseUrl,
  discoverPrimaryServerOnSubnet,
  fetchComanderoStateSmart,
  flushComanderoOutbox,
  getComanderoOutbox,
  normalizeHostIp,
  probeLanHost,
  sendComanderoOpSmart,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';

const BASE_CFG: ComanderoLanConfig = {
  hostIp: '192.168.80.18',
  port: 4545,
  lanKey: 'mi-llave-lan',
  terminalAlias: 'Comandero Mesero 1',
  theme: 'LIGHT',
  cloudUrl: 'https://lafincaweb.vercel.app',
  cloudToken: 'jwt-test-token',
};

describe('comanderoLanClient', () => {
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

  it('probes /lan/health and identifies primary server metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          service: 'Eliana POS LAN',
          version: '1.0.9',
          isPrimaryServer: true,
          cajaNombre: 'CAJA PRINCIPAL',
          requiresLanKey: true,
        }),
      })
    );

    const res = await probeLanHost('192.168.80.18', 4545);
    expect(res).not.toBeNull();
    expect(res?.isPrimaryServer).toBe(true);
    expect(res?.cajaNombre).toBe('CAJA PRINCIPAL');
    expect(res?.requiresLanKey).toBe(true);
  });

  it('discovers primary server across /24 subnet skipping non-primary terminals', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('192.168.80.10:')) {
          return {
            ok: true,
            json: async () => ({ ok: true, isPrimaryServer: false, cajaNombre: 'CAJA AUXILIAR' }),
          };
        }
        if (url.includes('192.168.80.18:')) {
          return {
            ok: true,
            json: async () => ({ ok: true, isPrimaryServer: true, cajaNombre: 'CAJA PRINCIPAL' }),
          };
        }
        throw new Error('timeout');
      })
    );

    const found = await discoverPrimaryServerOnSubnet('192.168.80', 4545);
    expect(found?.hostIp).toBe('192.168.80.18');
    expect(found?.isPrimaryServer).toBe(true);
  });

  it('sends /lan/action (never /lan/op) with X-Eliana-Lan-Key header', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, lanQueued: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await sendComanderoOpSmart(BASE_CFG, 'ENVIAR_COMANDA', { orden_id: 'ord-1' });
    expect(out.success).toBe(true);
    expect(out.transport).toBe('LAN_WIFI');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://192.168.80.18:4545/lan/action');
    expect(init.headers['X-Eliana-Lan-Key']).toBe('mi-llave-lan');
  });

  it('falls back automatically to CLOUD_4G when LAN :4545 is unreachable', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith('http://192.168.80.18:4545')) {
        throw new Error('LAN timeout');
      }
      return {
        ok: true,
        json: async () => ({ success: true, orden: { id: 'ord-cloud-1' } }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await sendComanderoOpSmart(BASE_CFG, 'ABRIR_O_AGREGAR_ORDEN', { mesa_numero: 4 });
    expect(out.success).toBe(true);
    expect(out.transport).toBe('CLOUD_4G');
    expect(fetchMock.mock.calls[1][0]).toBe('https://lafincaweb.vercel.app/api/pos');
  });

  it('queues operation in Outbox during total blackout and flushes FIFO when network returns', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network')));

    const queued = await sendComanderoOpSmart(BASE_CFG, 'ENVIAR_COMANDA', { orden_id: 'ord-9' });
    expect(queued.success).toBe(true);
    expect(queued.queuedOffline).toBe(true);
    expect(getComanderoOutbox().length).toBe(1);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      })
    );
    const flushed = await flushComanderoOutbox(BASE_CFG);
    expect(flushed).toBe(1);
    expect(getComanderoOutbox().length).toBe(0);
  });

  it('fetches state via CLOUD_4G when LAN fails and auto-heals dynamic DHCP IP', async () => {
    const healed = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.startsWith('http://192.168.80.18:4545')) throw new Error('offline');
        if (url.includes('/api/pos/cajas')) {
          return {
            ok: true,
            json: async () => ({
              cajas: [{ es_principal: true, ip_local: '192.168.80.25' }],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            success: true,
            mesas: [{ id: 'm1', numero: 1, nombre: 'Mesa 1', zona: 'Salón', estado: 'LIBRE', capacidad: 4 }],
            ordenes: [],
            productos: [],
            operarios: [],
          }),
        };
      })
    );

    const stateRes = await fetchComanderoStateSmart(BASE_CFG, healed);
    expect(stateRes.ok).toBe(true);
    expect(stateRes.transport).toBe('CLOUD_4G');
    await new Promise((r) => setTimeout(r, 20));
    expect(healed).toHaveBeenCalledWith('192.168.80.25');
  });
});

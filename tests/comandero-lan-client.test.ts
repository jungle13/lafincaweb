import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  buildLanBaseUrl,
  discoverPrimaryServerOnSubnet,
  normalizeHostIp,
  probeLanHost,
  sendComanderoOp,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';

describe('comanderoLanClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
          version: '1.0.8',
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

  it('sends /lan/op with X-Eliana-Lan-Key header and idempotency key', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, lanQueued: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const cfg: ComanderoLanConfig = {
      hostIp: '192.168.80.18',
      port: 4545,
      lanKey: 'mi-llave-lan',
      terminalAlias: 'Comandero Mesero 1',
      theme: 'LIGHT',
    };

    const out = await sendComanderoOp(cfg, 'ENVIAR_COMANDA', { orden_id: 'ord-1' });
    expect(out.success).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://192.168.80.18:4545/lan/op');
    expect(init.headers['X-Eliana-Lan-Key']).toBe('mi-llave-lan');
    const body = JSON.parse(init.body);
    expect(body.action).toBe('ENVIAR_COMANDA');
    expect(body.orden_id).toBe('ord-1');
    expect(body.idempotency_key).toMatch(/^apk-/);
  });
});

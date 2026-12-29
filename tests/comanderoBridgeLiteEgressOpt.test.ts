import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hashDeviceToken } from '@/lib/comanderoBridgeSecurity';

const { mockGetPosCatalogVersionCached, mockCreateClient, queryCalls } = vi.hoisted(() => ({
  mockGetPosCatalogVersionCached: vi.fn(async () => 'cv1:test000000000001'),
  queryCalls: [] as Array<{
    table: string;
    select?: string;
    inFilter?: [string, unknown[]];
    orFilter?: string;
  }>,
  mockCreateClient: vi.fn(),
}));

vi.mock('@/lib/posCatalogCache', () => ({
  getPosCatalogVersionCached: mockGetPosCatalogVersionCached,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mockCreateClient,
}));

function buildMockSupabase() {
  const token = 'eliana_dt_test_lite_token';
  const tokenHash = hashDeviceToken(token);

  const makeChain = (table: string) => {
    const rec: {
      table: string;
      select?: string;
      inFilter?: [string, unknown[]];
      orFilter?: string;
    } = { table };

    const resolveRows = () => {
      if (table === 'pos_mesas') {
        return { data: [{ id: 'm1', numero: 1, estado: 'OCUPADA' }], error: null };
      }
      if (table === 'pos_ordenes') {
        return {
          data: [
            {
              id: 'ord-1',
              estado: 'ABIERTA',
              gran_total: 25000,
              updated_at: '2026-12-28T12:00:00.000Z',
              items: [{ id: 'it-1', created_at: '2026-12-28T12:00:00.000Z' }],
            },
          ],
          error: null,
        };
      }
      if (table === 'libro_caja_sesiones') {
        return { data: [{ id: 'ses-1', caja_nombre: 'CAJA 1' }], error: null };
      }
      return { data: [], error: null };
    };

    const chain: Record<string, any> = {
      select: (cols: string) => {
        rec.select = cols;
        queryCalls.push(rec);
        return chain;
      },
      eq: () => chain,
      in: (col: string, vals: unknown[]) => {
        rec.inFilter = [col, vals];
        return chain;
      },
      or: (expr: string) => {
        rec.orFilter = expr;
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      update: () => chain,
      maybeSingle: async () => {
        if (table === 'pos_cajas') {
          return {
            data: {
              id: 'caja-cmd-1',
              nombre: 'COMANDERO 1',
              es_principal: true,
              tipo_terminal: 'COMANDERO_SALON',
              device_id: 'dev-1',
              device_token_hash: tokenHash,
              activa: true,
              allow_cloud_mobile: true,
              ip_local: '192.168.1.10',
              ultima_conexion_at: new Date().toISOString(),
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(resolveRows()).then(resolve, reject),
    };
    return chain;
  };

  return {
    token,
    client: {
      from: (table: string) => makeChain(table),
    },
  };
}

describe('WP-APK-CLOUD-EGRESS-OPT-01 — GET /api/pos/comandero-bridge?lite=1', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    queryCalls.length = 0;
    mockGetPosCatalogVersionCached.mockClear();
  });

  it('filtra ABIERTA/PRECUENTA, omite pagos_detalle, usa TTL 30s y micro-caché 2.5s en lite=1', async () => {
    const { token, client } = buildMockSupabase();
    mockCreateClient.mockReturnValue(client);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T15:00:00.000Z'));

    const { GET } = await import('@/app/api/pos/comandero-bridge/route');

    const req1 = new NextRequest('http://localhost/api/pos/comandero-bridge?lite=1', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Eliana-Device-Id': 'dev-1',
      },
    });
    const res1 = await GET(req1);
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);
    expect(body1.ordenes).toHaveLength(1);

    const ordenesCalls1 = queryCalls.filter((c) => c.table === 'pos_ordenes');
    expect(ordenesCalls1).toHaveLength(1);
    expect(ordenesCalls1[0].select).toBe('*, items:pos_orden_items(*)');
    expect(ordenesCalls1[0].select).not.toContain('pagos_detalle');
    expect(ordenesCalls1[0].inFilter).toEqual(['estado', ['ABIERTA', 'PRECUENTA']]);
    expect(ordenesCalls1[0].orFilter).toBeUndefined();
    expect(mockGetPosCatalogVersionCached).toHaveBeenCalledTimes(1);
    expect(mockGetPosCatalogVersionCached).toHaveBeenCalledWith(client, null, 30_000);

    // Segunda llamada dentro de 2.5s: hit de micro-caché sin consultar pos_ordenes/pos_mesas/catalogVersion
    vi.advanceTimersByTime(1_000);
    queryCalls.length = 0;
    const req2 = new NextRequest('http://localhost/api/pos/comandero-bridge?lite=1', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Eliana-Device-Id': 'dev-1',
      },
    });
    const res2 = await GET(req2);
    expect(res2.status).toBe(200);
    expect(queryCalls.filter((c) => c.table === 'pos_ordenes')).toHaveLength(0);
    expect(queryCalls.filter((c) => c.table === 'pos_mesas')).toHaveLength(0);
    expect(mockGetPosCatalogVersionCached).toHaveBeenCalledTimes(1);

    // Tercera llamada pasado 2.5s: expira micro-caché y vuelve a consultar
    vi.advanceTimersByTime(2_000);
    queryCalls.length = 0;
    const req3 = new NextRequest('http://localhost/api/pos/comandero-bridge?lite=1', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Eliana-Device-Id': 'dev-1',
      },
    });
    const res3 = await GET(req3);
    expect(res3.status).toBe(200);
    expect(queryCalls.filter((c) => c.table === 'pos_ordenes')).toHaveLength(1);
    expect(queryCalls.filter((c) => c.table === 'pos_mesas')).toHaveLength(1);
    expect(mockGetPosCatalogVersionCached).toHaveBeenCalledTimes(2);
  });

  it('mantiene pagos_detalle y filtro .or() cuando lite no es 1', async () => {
    const { token, client } = buildMockSupabase();
    mockCreateClient.mockReturnValue(client);

    const { GET } = await import('@/app/api/pos/comandero-bridge/route');
    const req = new NextRequest('http://localhost/api/pos/comandero-bridge', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Eliana-Device-Id': 'dev-1',
      },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);

    const ordenesCalls = queryCalls.filter((c) => c.table === 'pos_ordenes');
    expect(ordenesCalls).toHaveLength(1);
    expect(ordenesCalls[0].select).toContain('pagos_detalle:pos_orden_pagos(*)');
    expect(ordenesCalls[0].orFilter).toContain('estado.in.(ABIERTA,PRECUENTA)');
    expect(mockGetPosCatalogVersionCached).toHaveBeenCalledWith(client);
  });
});

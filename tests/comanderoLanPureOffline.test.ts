import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchComanderoStateSmart,
  isLanCurrentlyIsolated,
  resetLanIsolationState,
  sendComanderoOpSmart,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';
import { buildLocalWaiterMovements } from '@/components/comandero/ComanderoMyMovementsModal';
import type { PosOrden } from '@/components/pos/types';

const baseConfig: ComanderoLanConfig = {
  hostIp: '192.168.80.18',
  port: 4545,
  cloudUrl: 'https://lafincaweb.vercel.app',
  deviceToken: 'eliana_dt_test_token_123',
  establishmentNodeId: 'node-1',
  deviceId: 'apk-device-1',
  boundCajaId: 'caja-cmd-1',
  boundCajaNombre: 'Comandero 1',
  lanKey: 'lan-secret',
  theme: 'LIGHT',
};

describe('WP-OFF-06: Comandero LAN pura sin internet', () => {
  beforeEach(() => {
    resetLanIsolationState();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetLanIsolationState();
    vi.unstubAllGlobals();
  });

  it('1. FOREIGN_ORDER_READONLY (403 / success:false) retorna de inmediato con deviceToken activo sin ir a nube ni aislar LAN', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          code: 'FOREIGN_ORDER_READONLY',
          error: 'Esta mesa pertenece a otro mesero.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendComanderoOpSmart(baseConfig, 'ABRIR_O_AGREGAR_ORDEN', {
      orden_id: 'ord-ajena-1',
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe('FOREIGN_ORDER_READONLY');
    expect(res.error).toContain('otro mesero');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('http://192.168.80.18:4545/lan/action');
    expect(isLanCurrentlyIsolated()).toBe(false);

    // Repetir 4 rechazos de negocio tampoco debe activar el circuit breaker
    for (let i = 0; i < 4; i += 1) {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, code: 'COMANDERO_FORBIDDEN', error: 'No permitido' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      );
      const r = await sendComanderoOpSmart(baseConfig, 'FACTURAR_ORDEN', { orden_id: 'ord-1' });
      expect(r.success).toBe(false);
      expect(r.code).toBe('COMANDERO_FORBIDDEN');
    }
    expect(isLanCurrentlyIsolated()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('2. HTTP 421 NOT_PRIMARY_SERVER permite failover hacia la nube', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            code: 'NOT_PRIMARY_SERVER',
            error: 'Esta terminal no es la Caja Principal.',
          }),
          { status: 421, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: true, orden: { id: 'ord-ok-cloud' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendComanderoOpSmart(baseConfig, 'ENVIAR_COMANDA', { orden_id: 'ord-1' });
    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/lan/action');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('/api/pos/comandero-bridge');
  });

  it('3. Si fallan LAN y Cloud, lanIsolatedUntilMs queda en 0 y se dispara auto-heal DHCP incluso con deviceToken', async () => {
    const scannedUrls: string[] = [];
    const onIpAutoHealed = vi.fn();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/lan/health')) {
        scannedUrls.push(url);
        if (url.startsWith('http://192.168.80.25:4545/lan/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              service: 'Eliana POS LAN',
              isPrimaryServer: true,
              establishmentNodeId: 'node-1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error('EHOSTUNREACH');
      }
      throw new Error('OFFLINE');
    });
    vi.stubGlobal('fetch', fetchMock);

    // 3 ciclos seguidos fallando tanto LAN como Cloud
    for (let i = 0; i < 3; i += 1) {
      const res = await fetchComanderoStateSmart(baseConfig, onIpAutoHealed);
      expect(res.ok).toBe(false);
      expect(isLanCurrentlyIsolated()).toBe(false);
    }

    // Dar un tick para que el auto-heal en background complete el primer lote de subred 192.168.80.*
    await new Promise((r) => setTimeout(r, 40));

    expect(isLanCurrentlyIsolated()).toBe(false);
    expect(scannedUrls.some((u) => u.startsWith('http://192.168.80.25:4545/lan/health'))).toBe(true);
    expect(onIpAutoHealed).toHaveBeenCalledWith('192.168.80.25');
  });

  it('4. buildLocalWaiterMovements muestra Sin cobrar y Cobradas creadas/facturadas offline filtradas por propietario', () => {
    const fechaHoy = '2026-12-19';
    const ordenes: PosOrden[] = [
      {
        id: 'ord-open-1',
        consecutivo: 'MESA 3',
        fecha: fechaHoy,
        caja_nombre: 'Caja Principal',
        canal_venta: 'SALON_MESA',
        mesa_numero: 3,
        mesero_nombre: 'Carlos Mesero',
        estado: 'ABIERTA',
        subtotal_bruto: 25000,
        descuento: 0,
        impoconsumo: 1852,
        gran_total: 25000,
        metodo_pago: 'PENDIENTE',
        created_at: `${fechaHoy}T12:00:00.000Z`,
        items: [
          {
            id: 'it-1',
            producto_id: 'prod-1',
            nombre_producto: 'Bandeja Paisa',
            cantidad: 1,
            precio_unitario: 25000,
            subtotal: 25000,
            estado_comanda: 'COMANDADO',
            comandado_at: `${fechaHoy}T12:01:00.000Z`,
          },
        ],
      } as unknown as PosOrden,
      {
        id: 'ord-paid-1',
        consecutivo: 'OFF-CP-261219-0007',
        fecha: fechaHoy,
        caja_nombre: 'Caja Principal',
        canal_venta: 'SALON_MESA',
        mesa_numero: 5,
        mesero_nombre: 'Carlos Mesero',
        estado: 'FACTURADA',
        subtotal_bruto: 40000,
        descuento: 0,
        impoconsumo: 2963,
        gran_total: 40000,
        metodo_pago: 'EFECTIVO',
        created_at: `${fechaHoy}T11:30:00.000Z`,
        pagado_at: `${fechaHoy}T12:15:00.000Z`,
        items: [
          {
            id: 'it-2',
            producto_id: 'prod-2',
            nombre_producto: 'Churrasco',
            cantidad: 1,
            precio_unitario: 40000,
            subtotal: 40000,
            estado_comanda: 'COMANDADO',
            comandado_at: `${fechaHoy}T11:31:00.000Z`,
          },
        ],
      } as unknown as PosOrden,
      {
        id: 'ord-other-1',
        consecutivo: 'OFF-CP-261219-0008',
        fecha: fechaHoy,
        caja_nombre: 'Caja Principal',
        canal_venta: 'SALON_MESA',
        mesa_numero: 8,
        mesero_nombre: 'Otro Mesero',
        estado: 'FACTURADA',
        subtotal_bruto: 99000,
        descuento: 0,
        impoconsumo: 7333,
        gran_total: 99000,
        metodo_pago: 'EFECTIVO',
        created_at: `${fechaHoy}T11:45:00.000Z`,
        items: [],
      } as unknown as PosOrden,
    ];

    const res = buildLocalWaiterMovements(ordenes, 'Carlos Mesero', fechaHoy);
    expect(res.cantidadTotal).toBe(2);
    expect(res.cantidadSinCobrar).toBe(1);
    expect(res.cantidadCobrados).toBe(1);
    expect(res.totalSinCobrar).toBe(25000);
    expect(res.totalCobrado).toBe(40000);
    expect(res.ordenes.map((o) => o.id).sort()).toEqual(['ord-open-1', 'ord-paid-1']);
  });
});

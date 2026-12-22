import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import { DEFAULT_ELIANA_POS_CONFIG, saveElianaPosConfig } from '@/lib/posConfig';
import { canTerminalOpenDrawer, resolvePrinterForAction } from '@/lib/posPeripheralManager';
import { isComanderoActionAllowed } from '@/lib/posMultiTerminal';
import {
  clearPrintGuardCache,
  openCashDrawer,
  sendRawTicketOutput,
} from '@/lib/posHardwareBridge';
import { printComandaSmart, type ComanderoLanConfig } from '@/lib/comanderoLanClient';
import { mergeCatalogoWithBoundCaja } from '@/hooks/pos/usePosShiftAndHardware';

const mockCajaState: Record<string, any> = {
  id: 'cmd-1',
  nombre: 'COMANDERO 1',
  es_principal: false,
  tipo_terminal: 'COMANDERO_SALON',
  device_id: 'dev-cmd-1',
  ip_local: '192.168.1.25',
  ultima_conexion_at: '2026-12-15T10:00:00Z',
  activa: true,
  pairing_code: 'ABC123',
  allow_cloud_mobile: true,
  impresora_recibos_id: null,
  impresora_comandas_id: 'imp-cocina',
  monedero_dispositivo_id: null,
};

vi.mock('@/lib/authServer', () => ({
  AUTH_COOKIE_NAME: 'la_finca_token',
  ADMIN_ACCESS_HEADER: 'x-eliana-admin-access',
  checkRateLimit: () => ({ allowed: true }),
  normalizeSystemRole: () => 'ADMIN',
  verifyAuthToken: async () => ({ username: 'admin', role: 'ADMIN', name: 'Admin' }),
  verifyAdminAccessToken: async () => null,
  resolveVerifiedRequestSession: async () => ({
    session: { username: 'admin', role: 'ADMIN', name: 'Admin' },
    source: 'cookie',
    deviceToken: null,
  }),
  authorizeAdminOrGestorRequest: async () => ({
    authenticated: true,
    authorized: true,
    status: 200,
    session: { username: 'admin', role: 'ADMIN', name: 'Admin' },
    role: 'ADMIN',
    source: 'cookie',
  }),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'pos_cajas') {
        const builder: any = {
          _updatePayload: null as Record<string, unknown> | null,
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          limit: () => builder,
          single: async () => {
            if (builder._updatePayload) {
              Object.assign(mockCajaState, builder._updatePayload);
            }
            return { data: { ...mockCajaState }, error: null };
          },
          maybeSingle: async () => ({ data: { ...mockCajaState }, error: null }),
          update: (payload: Record<string, unknown>) => {
            builder._updatePayload = payload;
            return builder;
          },
          then: (resolve: (val: any) => void) =>
            resolve({ data: [{ ...mockCajaState }], error: null }),
        };
        return builder;
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
              limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
            limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        }),
      };
    },
  }),
}));

describe('v2.3.5 - Impresión Comanderas y Asignación de Impresoras', () => {
  beforeEach(() => {
    clearPrintGuardCache();
    mockCajaState.impresora_recibos_id = null;
    mockCajaState.impresora_comandas_id = 'imp-cocina';
    mockCajaState.monedero_dispositivo_id = null;
    const store = new Map<string, string>();
    vi.stubGlobal('window', { location: { pathname: '/pos', port: '' } });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('persiste impresora_recibos_id e impresora_comandas_id en COMANDERO_SALON, rechaza monedero con 400 y sobrevive al refresco', async () => {
    const { PUT: putAdminCaja } = await import('@/app/api/admin-pos/cajas/route');
    const { GET: getPosCajas } = await import('@/app/api/pos/cajas/route');

    const badReq = new NextRequest('http://localhost/api/admin-pos/cajas', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ASSIGN_PERIPHERALS',
        id: 'cmd-1',
        impresora_recibos_id: 'imp-tickets-caja',
        monedero_dispositivo_id: 'mon-1',
      }),
    });
    const badRes = await putAdminCaja(badReq);
    expect(badRes.status).toBe(400);

    const okReq = new NextRequest('http://localhost/api/admin-pos/cajas', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ASSIGN_PERIPHERALS',
        id: 'cmd-1',
        impresora_recibos_id: 'imp-tickets-caja',
        impresora_comandas_id: 'imp-cocina-usb',
        monedero_dispositivo_id: null,
      }),
    });
    const okRes = await putAdminCaja(okReq);
    const okJson = await okRes.json();
    expect(okRes.status).toBe(200);
    expect(okJson.success).toBe(true);
    expect(okJson.caja.impresora_recibos_id).toBe('imp-tickets-caja');
    expect(okJson.caja.impresora_comandas_id).toBe('imp-cocina-usb');
    expect(okJson.caja.monedero_dispositivo_id).toBeNull();

    const getRes = await getPosCajas(
      new NextRequest('http://localhost/api/pos/cajas?device_id=dev-cmd-1')
    );
    const getJson = await getRes.json();
    expect(getJson.success).toBe(true);
    expect(getJson.boundCaja.impresora_recibos_id).toBe('imp-tickets-caja');
    expect(getJson.cajasCatalogo[0].impresora_recibos_id).toBe('imp-tickets-caja');

    const merged = mergeCatalogoWithBoundCaja(getJson.cajasCatalogo, {
      id: 'cmd-1',
      nombre: 'COMANDERO 1',
      es_principal: false,
      tipo_terminal: 'COMANDERO_SALON',
      impresora_recibos_id: null,
      impresora_comandas_id: null,
    });
    expect(merged?.impresora_recibos_id).toBe('imp-tickets-caja');
    expect(merged?.impresora_comandas_id).toBe('imp-cocina-usb');
  });

  it('envía COMANDA y PRECUENTA desde COMANDERO a usb:* y 192.168.1.x:9100 vía :4545/lan/print y cae a ENCOLAR_IMPRESION_COMANDA si LAN falla', async () => {
    const comandero: PosCaja = {
      id: 'cmd-1',
      nombre: 'COMANDERO 1',
      es_principal: false,
      tipo_terminal: 'COMANDERO_SALON',
      impresora_recibos_id: 'imp-usb-recibos',
      impresora_comandas_id: 'imp-lan-cocina',
    };
    const principal: PosCaja = {
      id: 'caja-1',
      nombre: 'CAJA PRINCIPAL',
      es_principal: true,
      tipo_terminal: 'CAJA_COBRO',
      ip_local: '192.168.1.51:4545',
    };
    const dispositivos: PosDispositivo[] = [
      {
        id: 'imp-usb-recibos',
        nombre: 'EPSON TM-T88V',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'USB_WINDOWS',
        direccion: 'usb:EPSON TM-T88V ReceiptE4',
        rol_uso: 'RECIBOS_CAJA',
        caja_host_usb_id: 'caja-1',
        host_ip_lan: '192.168.1.51:4545',
        tiene_monedero_rj11: true,
        modelo_hardware: 'GENERICA_TERMICA',
        ancho_papel: 58,
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
      {
        id: 'imp-lan-cocina',
        nombre: 'Cocina Red',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.115:9100',
        rol_uso: 'COMANDAS_COCINA',
        tiene_monedero_rj11: false,
        modelo_hardware: 'GENERICA_TERMICA',
        ancho_papel: 58,
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
    ];

    const routeComanda = resolvePrinterForAction({
      purpose: 'COMANDA',
      currentCaja: comandero,
      cajasCatalogo: [principal, comandero],
      dispositivos,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    const routePrecuenta = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: comandero,
      cajasCatalogo: [principal, comandero],
      dispositivos,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    expect(routeComanda.direccion).toBe('192.168.1.115:9100');
    expect(routePrecuenta.direccion).toBe('usb:EPSON TM-T88V ReceiptE4');
    expect(routePrecuenta.targetLanHost).toBe('192.168.1.51:4545');

    const cfg = {
      ...DEFAULT_ELIANA_POS_CONFIG,
      rolTerminal: 'COMANDERO' as const,
      nombreCaja: 'COMANDERO 1',
      ipCajaPrincipal: '192.168.1.51:4545',
    };
    saveElianaPosConfig(cfg);

    const calls: Array<{ url: string; body: any }> = [];
    const fetchOkMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchOkMock);

    const resLan = await sendRawTicketOutput(
      'PRECUENTA',
      'PREFACTURA MESA 4',
      cfg,
      routePrecuenta.direccion,
      undefined,
      { targetLanHost: routePrecuenta.targetLanHost, allowDuplicate: true }
    );
    expect(resLan.ok).toBe(true);
    expect(calls[0].url).toBe('http://192.168.1.51:4545/lan/print');
    expect(calls[0].body.printerIp).toBe('usb:EPSON TM-T88V ReceiptE4');

    // Simular fallo LAN -> fallback automático a ENCOLAR_IMPRESION_COMANDA
    const fallbackCalls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        fallbackCalls.push({ url, body });
        if (url.includes('/lan/print')) {
          return new Response(JSON.stringify({ success: false, error: 'LAN unreachable' }), { status: 503 });
        }
        return new Response(JSON.stringify({ success: true, id: 'cola-1' }), { status: 200 });
      })
    );

    const resCloud = await sendRawTicketOutput(
      'COMANDA COCINA',
      'COMANDA MESA 4',
      cfg,
      routeComanda.direccion,
      undefined,
      { allowDuplicate: true }
    );
    expect(resCloud.ok).toBe(true);
    expect(fallbackCalls.some((c) => c.body?.action === 'ENCOLAR_IMPRESION_COMANDA')).toBe(true);

    const lanCfg: ComanderoLanConfig = {
      hostIp: '192.168.1.51',
      port: 4545,
      lanKey: '',
      boundCajaId: 'cmd-1',
      boundCajaNombre: 'COMANDERO 1',
      deviceId: 'dev-cmd-1',
      deviceToken: 'eliana_dt_test_123456',
      cloudUrl: 'https://lafincaweb.vercel.app',
      establishmentNodeId: 'est-1',
      theme: 'LIGHT',
    };
    const mobileRes = await printComandaSmart(
      lanCfg,
      'PREFACTURA MESA 4',
      'usb:EPSON TM-T88V ReceiptE4',
      'ord-4',
      'PRECUENTA'
    );
    expect(mobileRes.success).toBe(true);
  });

  it('mantiene bloqueos de seguridad en COMANDERO (sin F12, sin cajón monedero y PIN en anulaciones comandadas)', async () => {
    expect(isComanderoActionAllowed('FACTURAR_ORDEN', true).allowed).toBe(false);
    expect(isComanderoActionAllowed('REGISTRAR_APERTURA_CAJON_SIN_VENTA', true).allowed).toBe(false);
    expect(isComanderoActionAllowed('ANULAR_ITEM_ORDEN', true, 'COMANDADO')).toEqual({
      allowed: true,
      requiresSupervisor: true,
    });
    expect(
      canTerminalOpenDrawer(
        { id: 'cmd-1', es_principal: false, tipo_terminal: 'COMANDERO_SALON', monedero_dispositivo_id: null },
        'imp-usb-recibos'
      ).ok
    ).toBe(false);

    saveElianaPosConfig({
      ...DEFAULT_ELIANA_POS_CONFIG,
      rolTerminal: 'COMANDERO',
    });
    const drawerRes = await openCashDrawer('usb:EPSON TM-T88V ReceiptE4');
    expect(drawerRes.ok).toBe(false);
  });
});

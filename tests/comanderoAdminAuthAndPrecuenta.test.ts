import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getPosAdminAccessToken,
  setPosAdminAccessToken,
  verifyAdminSettingsAccess,
} from '@/lib/posApiClient';
import { resolvePrinterForAction } from '@/lib/posPeripheralManager';
import { sendRawTicketOutput } from '@/lib/posHardwareBridge';
import { DEFAULT_ELIANA_POS_CONFIG, type ElianaPosConfig } from '@/lib/posConfig';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import { sha256PureHex } from '@/lib/sha256Pure';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('WP-PRT-01: verifyAdminSettingsAccess (Online + LAN + Fallback)', () => {
  beforeEach(() => {
    setPosAdminAccessToken(null);
    vi.stubGlobal('window', {
      location: { origin: 'http://localhost:3000', hostname: 'localhost' },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setPosAdminAccessToken(null);
  });

  it('retorna OK y adminAccessToken cuando la validación Online aprueba un ADMIN/GESTOR', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          code: 'OK',
          authorizerName: 'Eliana Admin',
          adminAccessToken: 'tok-ephemeral-123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await verifyAdminSettingsAccess('MiClaveAdmin', {
      lanHost: '192.168.1.10:4545',
    });

    expect(res.ok).toBe(true);
    expect(res.code).toBe('OK');
    expect(res.authorizerName).toBe('Eliana Admin');
    expect(res.adminAccessToken).toBe('tok-ephemeral-123');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/pos');
    expect(JSON.parse(String(init.body))).toMatchObject({
      action: 'VERIFY_ADMIN_SETTINGS_ACCESS',
      credential: 'MiClaveAdmin',
    });

    setPosAdminAccessToken(res.adminAccessToken || null);
    expect(getPosAdminAccessToken()).toBe('tok-ephemeral-123');
  });

  it('retorna INSUFFICIENT_PERMISSIONS (403) para CAJERO/MESERO sin permisos admin', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ok: false, code: 'INSUFFICIENT_PERMISSIONS' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const res = await verifyAdminSettingsAccess('1111', { lanHost: '192.168.1.10:4545' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INSUFFICIENT_PERMISSIONS');
  });

  it('retorna INVALID_CREDENTIALS (401) con credencial errónea', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ok: false, code: 'INVALID_CREDENTIALS' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const res = await verifyAdminSettingsAccess('wrong-pass', { lanHost: '192.168.1.10:4545' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_CREDENTIALS');
  });

  it('respalda con POST :4545/lan/verify-admin cuando no hay internet', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, code: 'OK', authorizerName: 'Eliana LAN' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await verifyAdminSettingsAccess('4321', {
      lanHost: '192.168.1.50',
      lanKey: 'mi-llave-lan',
    });

    expect(res.ok).toBe(true);
    expect(res.code).toBe('OK');
    expect(res.authorizerName).toBe('Eliana LAN');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://192.168.1.50:4545/lan/verify-admin');
    expect(fetchMock.mock.calls[0][1].headers['X-Eliana-Lan-Key']).toBe('mi-llave-lan');
  });

  it('retorna NO_CONNECTION cuando no hay red ni operarios cacheados', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Network down')));

    const res = await verifyAdminSettingsAccess('1234', {
      operarios: [],
      lanHost: '192.168.1.50:4545',
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('NO_CONNECTION');
  });

  it('distingue INSUFFICIENT_PERMISSIONS vs OK usando pass_hash local cuando cae la red', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const operarios = [
      {
        id: 'op-admin',
        username: 'eliana',
        nombre_cajero: 'Eliana',
        rol_sistema: 'ADMIN',
        is_admin_authorizer: true,
        pass_hash: sha256PureHex('pospass:op-admin:ClaveSecreta'),
      },
      {
        id: 'op-mesero',
        username: 'carlos',
        nombre_cajero: 'Carlos',
        rol_sistema: 'OPERATIVO_POS',
        is_admin_authorizer: false,
        pin_hash: sha256PureHex('pospin:op-mesero:2222'),
      },
    ];

    const resWaiter = await verifyAdminSettingsAccess('2222', { operarios });
    expect(resWaiter).toEqual({ ok: false, code: 'INSUFFICIENT_PERMISSIONS' });

    const resAdmin = await verifyAdminSettingsAccess('ClaveSecreta', { operarios });
    expect(resAdmin.ok).toBe(true);
    expect(resAdmin.code).toBe('OK');
    expect(resAdmin.authorizerName).toBe('Eliana');
  });
});

describe('WP-PRT-01: resolvePrinterForAction y ruteo de sendRawTicketOutput', () => {
  const cajaPrincipal: PosCaja = {
    id: 'caja-principal',
    nombre: 'CAJA PRINCIPAL',
    es_principal: true,
    tipo_terminal: 'CAJA_COBRO',
    ip_local: '192.168.1.10',
    activa: true,
    impresora_recibos_id: 'dev-usb-principal',
    impresora_comandas_id: 'dev-usb-principal',
  };

  const comanderaPc: PosCaja = {
    id: 'cmd-pc-1',
    nombre: 'COMANDERA SALON',
    es_principal: false,
    tipo_terminal: 'COMANDERO_SALON',
    ip_local: '192.168.1.25',
    activa: true,
    impresora_recibos_id: 'dev-usb-cmd',
    impresora_comandas_id: 'dev-usb-cmd',
  };

  const baseCfg: ElianaPosConfig = {
    ...DEFAULT_ELIANA_POS_CONFIG,
    rolTerminal: 'COMANDERO',
    ipCajaPrincipal: '192.168.1.10:4545',
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Comandera PC con USB propia resuelve isLocalToCurrentTerminal = true y targetLanHost = null', () => {
    const devUsbCmd: PosDispositivo = {
      id: 'dev-usb-cmd',
      nombre: 'Impresora Comandera',
      tipo: 'IMPRESORA_TERMICA',
      rol_uso: 'AMBOS',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:ImpresoraComandera',
      ancho_papel: 80,
      caja_host_usb_id: 'cmd-pc-1',
      tiene_monedero_rj11: false,
      modelo_hardware: 'ESC/POS',
      es_contingencia_cocina: false,
      estado_conexion: 'ONLINE',
      activo: true,
    };

    const route = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: comanderaPc,
      cajasCatalogo: [cajaPrincipal, comanderaPc],
      dispositivos: [devUsbCmd],
      fallbackConfig: baseCfg,
    });

    expect(route.isLocalToCurrentTerminal).toBe(true);
    expect(route.targetLanHost).toBeNull();
    expect(route.direccion).toBe('usb:ImpresoraComandera');
  });

  it('Comandera PC con USB de Caja Principal (explícita o legada sin caja_host_usb_id) resuelve targetLanHost hacia Caja Principal', () => {
    const devUsbLegacy: PosDispositivo = {
      id: 'dev-usb-principal',
      nombre: 'Impresora Caja Principal',
      tipo: 'IMPRESORA_TERMICA',
      rol_uso: 'AMBOS',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:EPSON-TM-T20',
      ancho_papel: 80,
      caja_host_usb_id: null,
      tiene_monedero_rj11: false,
      modelo_hardware: 'ESC/POS',
      es_contingencia_cocina: false,
      estado_conexion: 'ONLINE',
      activo: true,
    };

    const route = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: { ...comanderaPc, impresora_recibos_id: 'dev-usb-principal' },
      cajasCatalogo: [cajaPrincipal, comanderaPc],
      dispositivos: [devUsbLegacy],
      fallbackConfig: { ...baseCfg, ipCajaPrincipal: '' },
    });

    expect(route.targetLanHost).toBe('192.168.1.10');
    expect(route.isLocalToCurrentTerminal).toBeUndefined();
  });

  it('sendRawTicketOutput imprime USB local de Comandera PC sin desviarla a Caja Principal', async () => {
    const invokeMock = vi.fn().mockResolvedValue('OK');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: { invoke: invokeMock },
      location: { origin: 'http://tauri.localhost', hostname: 'tauri.localhost' },
    });

    const res = await sendRawTicketOutput(
      'PRECUENTA',
      'TICKET USB LOCAL',
      baseCfg,
      'usb:ImpresoraComandera',
      undefined,
      { isLocalToCurrentTerminal: true, allowDuplicate: true }
    );

    expect(res.ok).toBe(true);
    expect(res.mode).toBe('tauri');
    expect(invokeMock).toHaveBeenCalledWith('print_escpos_ticket', {
      printerIp: 'usb:ImpresoraComandera',
      content: 'TICKET USB LOCAL',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sendRawTicketOutput en Comandera PC con TCP :9100 intenta socket directo antes de relevo :4545', async () => {
    const invokeMock = vi.fn().mockResolvedValue('OK');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: { invoke: invokeMock },
      location: { origin: 'http://tauri.localhost', hostname: 'tauri.localhost' },
    });

    const res = await sendRawTicketOutput(
      'COMANDA COCINA',
      'TICKET TCP DIRECTO',
      baseCfg,
      '192.168.1.200:9100',
      undefined,
      { allowDuplicate: true }
    );

    expect(res.ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('print_escpos_ticket', {
      printerIp: '192.168.1.200:9100',
      content: 'TICKET TCP DIRECTO',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('WP-PRT-01: Contratos estáticos de seguridad, CORS y puentes', () => {
  it('app/api/pos/route.ts emite password_sistema->pass_hash, is_admin_authorizer y VERIFY_ADMIN_SETTINGS_ACCESS', () => {
    const src = readProjectFile('app/api/pos/route.ts');
    expect(src).toContain('password_sistema');
    expect(src).toContain('pass_hash');
    expect(src).toContain('is_admin_authorizer');
    expect(src).toContain('VERIFY_ADMIN_SETTINGS_ACCESS');
    expect(src).toContain('signAdminAccessToken');
    expect(src).toContain('srv:');
  });

  it('app/api/pos/comandero-bridge/route.ts incluye campos de ruteo USB, hashes admin y título PRECUENTA', () => {
    const src = readProjectFile('app/api/pos/comandero-bridge/route.ts');
    expect(src).toContain('password_sistema');
    expect(src).toContain('pass_hash');
    expect(src).toContain('is_admin_authorizer');
    expect(src).toContain('caja_host_usb_id');
    expect(src).toContain('host_ip_lan');
    expect(src).toContain('es_contingencia_cocina');
    expect(src).toContain("titulo: 'PRECUENTA'");
  });

  it('middleware.ts verifica X-Eliana-Admin-Access con Edge Web Crypto y lo expone en CORS', () => {
    const src = readProjectFile('middleware.ts');
    expect(src).toContain('X-Eliana-Admin-Access');
    expect(src).toContain('verifyAdminAccessToken');
    expect(src).not.toContain("from 'crypto'");
    expect(src).not.toContain("from 'node:crypto'");
  });

  it('PosAppShell.tsx pasa operarios y canAccessSupportDiagnostics ampliado en ambos puntos de Ajustes', () => {
    const src = readProjectFile('components/pos/PosAppShell.tsx');
    const calls = src.match(/verifyAdminSettingsAccess\(cred,\s*\{[\s\S]*?operarios,/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(src).toContain('isSettingsAdminAuthorized || canAccessSupportDiagnostics');
    expect(src).toContain('setPosAdminAccessToken(null)');
  });

  it('ComanderoMobileApp.tsx no bloquea la impresión LAN de Precuenta por transportMode previo', () => {
    const src = readProjectFile('components/comandero/ComanderoMobileApp.tsx');
    const idx = src.indexOf('const handlePrintPrecuenta =');
    expect(idx).toBeGreaterThan(-1);
    const fnBody = src.slice(idx, idx + 3600);
    expect(fnBody).toContain('if (lanConfig.hostIp)');
    expect(fnBody).not.toContain("if (transportMode === 'LAN_CONNECTED')");
    expect(fnBody).toContain('precuenta:${resolvedOrdId}:${nextPrintSeq}');
  });
});

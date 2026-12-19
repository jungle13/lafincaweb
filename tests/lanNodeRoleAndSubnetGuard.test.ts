import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractIpv4Subnet24Prefix,
  isSameIpv4Subnet24,
  sortSesionesByActiveCaja,
} from '@/lib/posMultiTerminal';
import { resolveDesktopCajaRoleAndLanHost } from '@/hooks/pos/usePosShiftAndHardware';
import { posFetch } from '@/lib/posApiClient';

describe('WP-OFF-01 — Blindaje de rol LAN, subred /24 y fast-fail posFetch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('1. isSameIpv4Subnet24 compara los 3 primeros octetos limpiando protocolo y puerto :4545', () => {
    expect(isSameIpv4Subnet24('192.168.1.51', '192.168.1.52')).toBe(true);
    expect(isSameIpv4Subnet24('http://192.168.1.51:4545', 'https://192.168.1.99:4545/lan/state')).toBe(true);
    expect(isSameIpv4Subnet24('192.168.80.18:4545', '192.168.1.51:4545')).toBe(false);
    expect(isSameIpv4Subnet24('http://192.168.80.18', '192.168.1.51')).toBe(false);
    expect(isSameIpv4Subnet24('', '192.168.1.51')).toBe(false);
    expect(isSameIpv4Subnet24('192.168.1', '192.168.1.51')).toBe(false);
    expect(isSameIpv4Subnet24('999.168.1.1', '192.168.1.51')).toBe(false);
  });

  it('2. Caja Desktop con es_principal=false en 192.168.80.18 frente a principal en 192.168.1.51 se mantiene PRINCIPAL local', () => {
    const result = resolveDesktopCajaRoleAndLanHost({
      bound: {
        nombre: 'CAJA PRINCPIAL PRUEBAS',
        es_principal: false,
        tipo_terminal: 'CAJA_COBRO',
      },
      cajasCatalogo: [
        { es_principal: true, ip_local: '192.168.1.51' },
        { es_principal: false, ip_local: '192.168.80.18' },
      ],
      ipLocal: '192.168.80.18',
      posConfig: {
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '192.168.1.51:4545',
        forzarNodoPrincipalLocal: false,
      },
      isDesktop: true,
    });

    expect(result.rolTerminal).toBe('PRINCIPAL');
    expect(result.ipCajaPrincipal).toBe('127.0.0.1:4545');
  });

  it('3. Anti split-brain: caja auxiliar en la misma subred 192.168.1.52 permanece SECUNDARIA apuntando a 192.168.1.51:4545', () => {
    const sameSubnet = resolveDesktopCajaRoleAndLanHost({
      bound: {
        nombre: 'CAJA AUXILIAR 2',
        es_principal: false,
        tipo_terminal: 'CAJA_COBRO',
      },
      cajasCatalogo: [
        { es_principal: true, ip_local: '192.168.1.51' },
        { es_principal: false, ip_local: '192.168.1.52' },
      ],
      ipLocal: '192.168.1.52',
      posConfig: {
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '192.168.1.51:4545',
        forzarNodoPrincipalLocal: false,
      },
      isDesktop: true,
    });

    expect(sameSubnet.rolTerminal).toBe('SECUNDARIA');
    expect(sameSubnet.ipCajaPrincipal).toBe('192.168.1.51:4545');

    // Si el usuario activa forzarNodoPrincipalLocal, sí promueve a PRINCIPAL local
    const forced = resolveDesktopCajaRoleAndLanHost({
      bound: {
        nombre: 'CAJA AUXILIAR 2',
        es_principal: false,
        tipo_terminal: 'CAJA_COBRO',
      },
      cajasCatalogo: [{ es_principal: true, ip_local: '192.168.1.51' }],
      ipLocal: '192.168.1.52',
      posConfig: {
        rolTerminal: 'PRINCIPAL',
        ipCajaPrincipal: '192.168.1.51:4545',
        forzarNodoPrincipalLocal: true,
      },
      isDesktop: true,
    });
    expect(forced.rolTerminal).toBe('PRINCIPAL');
    expect(forced.ipCajaPrincipal).toBe('127.0.0.1:4545');

    // Sin principalRow válida en catálogo, promueve a PRINCIPAL local
    const noPrincipal = resolveDesktopCajaRoleAndLanHost({
      bound: {
        nombre: 'CAJA UNICA',
        es_principal: false,
        tipo_terminal: 'CAJA_COBRO',
      },
      cajasCatalogo: [{ es_principal: false, ip_local: '192.168.1.52' }],
      ipLocal: '192.168.1.52',
      posConfig: {
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '127.0.0.1:4545',
        forzarNodoPrincipalLocal: false,
      },
      isDesktop: true,
    });
    expect(noPrincipal.rolTerminal).toBe('PRINCIPAL');
    expect(noPrincipal.ipCajaPrincipal).toBe('127.0.0.1:4545');
  });

  it('4. extractIpv4Subnet24Prefix devuelve exactamente 3 octetos y sortSesionesByActiveCaja prioriza "CAJA PRINCPIAL PRUEBAS"', () => {
    expect(extractIpv4Subnet24Prefix('192.168.80.18:4545')).toBe('192.168.80');
    expect(extractIpv4Subnet24Prefix('http://192.168.1.51:4545/lan/health')).toBe('192.168.1');
    expect(extractIpv4Subnet24Prefix('192.168.80')).toBe('192.168.80');
    expect(extractIpv4Subnet24Prefix('invalid-host')).toBeNull();

    const ordered = sortSesionesByActiveCaja(
      [
        { id: 's-aux', caja_nombre: 'CAJA PRINCIPAL SUR', numero_turno: 3 },
        { id: 's-typo-1', caja_nombre: 'CAJA PRINCPIAL PRUEBAS', numero_turno: 1 },
        { id: 's-typo-2', caja_nombre: 'caja princpial pruebas', numero_turno: 2 },
      ],
      'CAJA PRINCPIAL PRUEBAS'
    );

    expect(ordered.map((s) => s.id)).toEqual(['s-typo-2', 's-typo-1', 's-aux']);
  });

  it('5. posFetch hace fast-fail cuando navigator.onLine=false y no encadena proxy tras TimeoutError/AbortError', async () => {
    const fetchSpy = vi.fn();
    const invokeSpy = vi.fn();
    const storageMock = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('localStorage', storageMock);
    vi.stubGlobal('window', {
      __TAURI__: { core: { invoke: invokeSpy } },
      localStorage: storageMock,
    });

    await expect(posFetch('/api/pos', { timeoutMs: 7500 })).rejects.toThrow(/offline/i);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(invokeSpy).not.toHaveBeenCalled();

    // Con onLine=true y TimeoutError en fetch(), no debe invocar desktop_http_proxy
    vi.stubGlobal('navigator', { onLine: true });
    const timeoutErr = new Error('The operation timed out.');
    timeoutErr.name = 'TimeoutError';
    fetchSpy.mockRejectedValueOnce(timeoutErr);

    await expect(posFetch('https://example.com/api/pos', { timeoutMs: 7500 })).rejects.toThrow(
      /timed out/i
    );
    expect(invokeSpy).not.toHaveBeenCalled();

    // Con AbortError tampoco debe invocar desktop_http_proxy
    const abortErr = new Error('Aborted.');
    abortErr.name = 'AbortError';
    fetchSpy.mockRejectedValueOnce(abortErr);

    await expect(posFetch('https://example.com/api/pos', { timeoutMs: 7500 })).rejects.toThrow(
      /Aborted/i
    );
    expect(invokeSpy).not.toHaveBeenCalled();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateBridgeGuards,
  generateDeviceToken,
  hashDeviceToken,
  isPrincipalOnlineByHeartbeat,
} from '@/lib/comanderoBridgeSecurity';
import {
  fetchComanderoStateSmart,
  sendComanderoOpSmart,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';

const ORIGINAL_FETCH = global.fetch;

afterEach(() => {
  global.fetch = ORIGINAL_FETCH;
  vi.restoreAllMocks();
});

describe('Comandero Cloud Token & Security Guards', () => {
  it('genera tokens únicos y hash SHA-256 determinista', () => {
    const t1 = generateDeviceToken();
    const t2 = generateDeviceToken();
    expect(t1).not.toBe(t2);
    expect(t1.startsWith('eliana_dt_')).toBe(true);
    expect(hashDeviceToken(t1)).toBe(hashDeviceToken(t1));
    expect(hashDeviceToken(t1)).not.toBe(t1);
  });

  it('bloquea operaciones cuando no hay turno abierto o Caja Principal perdió internet', () => {
    const now = Date.parse('2026-12-02T17:00:00.000Z');

    const ok = evaluateBridgeGuards({
      terminalFound: true,
      terminalActiva: true,
      allowCloudMobile: true,
      tokenMatches: true,
      hasOpenShift: true,
      principalLastSeenIso: '2026-12-02T16:59:45.000Z',
      nowMs: now,
    });
    expect(ok.ok).toBe(true);

    const noShift = evaluateBridgeGuards({
      terminalFound: true,
      terminalActiva: true,
      allowCloudMobile: true,
      tokenMatches: true,
      hasOpenShift: false,
      principalLastSeenIso: '2026-12-02T16:59:55.000Z',
      nowMs: now,
    });
    expect(noShift.ok).toBe(false);
    if (!noShift.ok) expect(noShift.code).toBe('NO_OPEN_SHIFT');

    const hybridWithOpenShift = evaluateBridgeGuards({
      terminalFound: true,
      terminalActiva: true,
      allowCloudMobile: true,
      tokenMatches: true,
      hasOpenShift: true,
      principalLastSeenIso: '2026-12-02T16:58:00.000Z',
      nowMs: now,
    });
    expect(hybridWithOpenShift.ok).toBe(true);

    const revoked = evaluateBridgeGuards({
      terminalFound: true,
      terminalActiva: true,
      allowCloudMobile: true,
      tokenMatches: false,
      hasOpenShift: true,
      principalLastSeenIso: '2026-12-02T16:59:55.000Z',
      nowMs: now,
    });
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) expect(revoked.code).toBe('UNBOUND_TERMINAL');

    expect(isPrincipalOnlineByHeartbeat('2026-12-02T16:59:30.000Z', now)).toBe(true);
    expect(isPrincipalOnlineByHeartbeat(null, now)).toBe(false);
  });
});

describe('Comandero Client Dual-Path (Cloud Token sin IP local)', () => {
  const cloudOnlyConfig: ComanderoLanConfig = {
    hostIp: '',
    port: 4545,
    cloudUrl: 'https://eliana-pos.vercel.app',
    deviceToken: 'eliana_dt_testtoken123',
    establishmentNodeId: '',
    deviceId: 'apk-device-1',
    boundCajaId: 'caja-cmd-1',
    boundCajaNombre: 'COMANDERO CELULAR 1',
    lanKey: '',
    theme: 'LIGHT',
  };

  it('sincroniza estado por Nube Token en datos móviles y detecta revocación Admin POS', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          success: true,
          mesas: [{ id: 'm1', numero: 1, estado: 'LIBRE' }],
          ordenes: [],
          cajaPrincipalOnline: true,
          turnoCajaAbierto: true,
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: { get: () => null },
        json: async () => ({
          success: false,
          unbound: true,
          code: 'UNBOUND_TERMINAL',
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    const first = await fetchComanderoStateSmart(cloudOnlyConfig, undefined, { lite: true });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.transport).toBe('CLOUD_CONNECTED');
      expect(first.state.mesas).toHaveLength(1);
    }

    const second = await fetchComanderoStateSmart(cloudOnlyConfig, undefined, { lite: true });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.unboundByAdmin).toBe(true);
    }
  });

  it('envía operaciones al puente con Authorization Bearer cuando opera fuera de la red local', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, orden: { id: 'ord-1' } }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const res = await sendComanderoOpSmart(cloudOnlyConfig, 'ABRIR_O_AGREGAR_ORDEN', {
      canal_venta: 'SALON_MESA',
      mesa_numero: 3,
      items: [],
    });
    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://eliana-pos.vercel.app/api/pos/comandero-bridge');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer eliana_dt_testtoken123');
    expect(headers['X-Eliana-Device-Id']).toBe('apk-device-1');
  });
});

import { describe, expect, it } from 'vitest';
import {
  isNotPrimaryServerLanError,
  resolveEffectiveLanHostForRole,
  resolveLanActionErrorOutcome,
  resolveTerminalBusStrategy,
} from '@/lib/posLanRouting';

describe('Enrutamiento LAN SECUNDARIA y fallback 421 NOT_PRIMARY_SERVER', () => {
  it('SECUNDARIA nunca usa loopback ni su propia IP local como destino de /lan/action', () => {
    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '127.0.0.1:4545',
        ipLocal: '192.168.1.52',
      })
    ).toBe('');

    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: 'localhost:4545',
        ipLocal: '192.168.1.52',
      })
    ).toBe('');

    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '192.168.1.52:4545',
        ipLocal: '192.168.1.52',
      })
    ).toBe('');

    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '',
        ipLocal: '192.168.1.52',
      })
    ).toBe('');
  });

  it('SECUNDARIA conserva una IP remota válida de Caja Principal y PRINCIPAL usa 127.0.0.1:4545', () => {
    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'SECUNDARIA',
        ipCajaPrincipal: '192.168.1.51:4545',
        ipLocal: '192.168.1.52',
      })
    ).toBe('192.168.1.51:4545');

    expect(
      resolveEffectiveLanHostForRole({
        rolTerminal: 'PRINCIPAL',
        ipCajaPrincipal: '192.168.1.99:4545',
        ipLocal: '192.168.1.51',
      })
    ).toBe('127.0.0.1:4545');
  });

  it('sin IP remota válida, SECUNDARIA online enruta directo a CLOUD_DIRECT', () => {
    const effectiveHost = resolveEffectiveLanHostForRole({
      rolTerminal: 'SECUNDARIA',
      ipCajaPrincipal: '127.0.0.1:4545',
      ipLocal: '192.168.1.52',
    });

    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: true,
        lanHostReachable: Boolean(effectiveHost),
        isCloudOnline: true,
        action: 'ANULAR_ORDEN_COMPLETA',
      })
    ).toBe('CLOUD_DIRECT');

    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: true,
        lanHostReachable: Boolean(effectiveHost),
        isCloudOnline: false,
        action: 'ANULAR_ORDEN_COMPLETA',
      })
    ).toBe('LOCAL_OFFLINE_QUEUE');
  });

  it('421 NOT_PRIMARY_SERVER hace fallback a Cloud cuando hay internet y lanza error cuando está offline', () => {
    const err421 = {
      success: false,
      status: 421,
      code: 'NOT_PRIMARY_SERVER',
      error: 'Este PC (CAJA AUXILIAR 1 - SECUNDARIA) no es la Caja Principal. Conéctate a la IP de la Caja Principal.',
    };

    expect(isNotPrimaryServerLanError(err421)).toBe(true);
    expect(resolveLanActionErrorOutcome({ lanRes: err421, isCloudOnline: true })).toBe('FALLBACK_CLOUD');
    expect(resolveLanActionErrorOutcome({ lanRes: err421, isCloudOnline: false })).toBe('THROW_ERROR');

    // Errores de negocio normales (400/403) NO disparan fallback a Cloud
    const err400 = { success: false, status: 400, code: 'INVALID_REQUEST', error: 'Motivo requerido' };
    expect(isNotPrimaryServerLanError(err400)).toBe(false);
    expect(resolveLanActionErrorOutcome({ lanRes: err400, isCloudOnline: true })).toBe('THROW_ERROR');
  });
});

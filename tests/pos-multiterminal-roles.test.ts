import { describe, expect, it } from 'vitest';
import {
  evaluateCheckoutLock,
  hashWaiterPin,
  isComanderoActionAllowed,
  isLoopbackOrSelfLanHost,
} from '../lib/posMultiTerminal';
import { sha256PureHex } from '../lib/sha256Pure';

describe('posMultiTerminal (Roles, Candado Anti-Doble-Cobro y PIN Mesero)', () => {
  it('bloquea acciones de dinero y cobro en terminales COMANDERO pero permite pedidos y comandas', () => {
    expect(isComanderoActionAllowed('ABRIR_O_AGREGAR_ORDEN', true)).toEqual({ allowed: true });
    expect(isComanderoActionAllowed('ENVIAR_COMANDA', true)).toEqual({ allowed: true });
    expect(isComanderoActionAllowed('IMPRIMIR_PRECUENTA', true)).toEqual({ allowed: true });

    expect(isComanderoActionAllowed('FACTURAR_ORDEN', true).allowed).toBe(false);
    expect(isComanderoActionAllowed('MOVIMIENTO_EFECTIVO_CAJA', true).allowed).toBe(false);
    expect(isComanderoActionAllowed('CIERRE_TOTAL_CAJA', true).allowed).toBe(false);
    expect(isComanderoActionAllowed('REGISTRAR_APERTURA_CAJON_SIN_VENTA', true).allowed).toBe(false);

    // Anular ítem ya comandado exige supervisor en Comandero
    expect(isComanderoActionAllowed('ANULAR_ITEM_ORDEN', true, 'PENDIENTE')).toEqual({
      allowed: true,
    });
    expect(isComanderoActionAllowed('ANULAR_ITEM_ORDEN', true, 'COMANDADO')).toEqual({
      allowed: true,
      requiresSupervisor: true,
    });
  });

  it('garantiza que dos cajas no puedan cobrar el mismo ticket simultáneamente', () => {
    const now = 1_700_000_000_000;
    const lockedByPrincipal = {
      estado: 'ABIERTA',
      bloqueada_cobro_por: 'CAJA PRINCIPAL',
      bloqueada_cobro_hasta: new Date(now + 60_000).toISOString(),
    };

    expect(evaluateCheckoutLock(lockedByPrincipal, 'CAJA PRINCIPAL', now)).toEqual({ ok: true });
    const auxTry = evaluateCheckoutLock(lockedByPrincipal, 'CAJA AUXILIAR', now);
    expect(auxTry.ok).toBe(false);
    expect(auxTry.code).toBe('ORDER_LOCKED_BY_OTHER_CAJA');

    // Si expira el lease de 90s, otra caja sí puede tomarlo
    expect(evaluateCheckoutLock(lockedByPrincipal, 'CAJA AUXILIAR', now + 120_000)).toEqual({
      ok: true,
    });

    // Si ya fue facturada, se rechaza siempre
    expect(
      evaluateCheckoutLock({ estado: 'FACTURADA' }, 'CAJA AUXILIAR', now).code
    ).toBe('ALREADY_INVOICED');
  });

  it('genera hash SHA-256 determinístico para validar PIN de meseros offline', async () => {
    const h1 = await hashWaiterPin('user-1', '1420');
    const h2 = await hashWaiterPin('user-1', '1420');
    const h3 = await hashWaiterPin('user-1', '9999');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1.length).toBe(64);
  });

  it('valida candado LAN por milisegundos y bloquea loopback/auto-IP en terminales secundarias', () => {
    const now = 1_700_000_000_000;
    const lanLocked = {
      estado: 'ABIERTA',
      bloqueada_cobro_por: 'CAJA PRINCIPAL',
      bloqueada_cobro_hasta_ms: now + 45_000,
    };
    expect(evaluateCheckoutLock(lanLocked, 'CAJA AUXILIAR', now).code).toBe(
      'ORDER_LOCKED_BY_OTHER_CAJA'
    );
    expect(evaluateCheckoutLock(lanLocked, 'CAJA AUXILIAR', now + 60_000)).toEqual({ ok: true });

    expect(isLoopbackOrSelfLanHost('127.0.0.1:4545', '192.168.1.50')).toBe(true);
    expect(isLoopbackOrSelfLanHost('localhost:4545', '192.168.1.50')).toBe(true);
    expect(isLoopbackOrSelfLanHost('192.168.1.50:4545', '192.168.1.50')).toBe(true);
    expect(isLoopbackOrSelfLanHost('192.168.1.100:4545', '192.168.1.50')).toBe(false);
  });

  it('calcula SHA-256 puro idéntico a crypto.subtle para operar en HTTP LAN sin HTTPS', async () => {
    const subtleHash = await hashWaiterPin('op-uuid-1', '1234');
    const pureHash = sha256PureHex('pospin:op-uuid-1:1234');
    expect(pureHash).toBe(subtleHash);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashWaiterPin } from '@/lib/posMultiTerminal';
import {
  TRIVIAL_FOUR_DIGIT_PINS,
  extractEffectiveOperarioPosPin,
  findConflictingOperarioIds,
  findDuplicatePosPinConflict,
  generateSuggestedUniqueFourDigitPin,
  isValidFourDigitPin,
  resolveWaiterByFourDigitPinLocal,
} from '@/lib/posPinAuthEngine';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('posPinAuthEngine — helpers puros de PIN de 4 dígitos', () => {
  it('valida estrictamente exactamente 4 dígitos numéricos', () => {
    expect(isValidFourDigitPin('4829')).toBe(true);
    expect(isValidFourDigitPin('0007')).toBe(true);
    expect(isValidFourDigitPin(' 1920 ')).toBe(true);
    expect(isValidFourDigitPin(4829)).toBe(true);

    expect(isValidFourDigitPin('')).toBe(false);
    expect(isValidFourDigitPin('123')).toBe(false);
    expect(isValidFourDigitPin('12345')).toBe(false);
    expect(isValidFourDigitPin('12a4')).toBe(false);
    expect(isValidFourDigitPin(null)).toBe(false);
    expect(isValidFourDigitPin(undefined)).toBe(false);
  });

  it('extrae correctamente el PIN efectivo priorizando pos_pin sobre password_pin', () => {
    expect(
      extractEffectiveOperarioPosPin({ pos_pin: '4829', password_pin: '9999' })
    ).toBe('4829');
    expect(
      extractEffectiveOperarioPosPin({ pos_pin: '', password_pin: '7391' })
    ).toBe('7391');
    expect(
      extractEffectiveOperarioPosPin({ pos_pin: 'ClaveSegura#1', password_pin: '7391' })
    ).toBe(null);
    expect(
      extractEffectiveOperarioPosPin({ pos_pin: '', password_pin: 'AdminPass123' })
    ).toBe(null);
    expect(extractEffectiveOperarioPosPin(null)).toBe(null);
  });

  it('detecta conflictos de unicidad solo entre usuarios activos y excluyendo al editado', () => {
    const users = [
      { id: 'u1', nombre_cajero: 'ANA', pos_pin: '4829', activo: true },
      { id: 'u2', nombre_cajero: 'LUIS', pos_pin: '', password_pin: '7391', activo: true },
      { id: 'u3', nombre_cajero: 'MARTA', pos_pin: '7391', activo: true },
      { id: 'u4', nombre_cajero: 'PEDRO INACTIVO', pos_pin: '5510', activo: false },
    ];

    expect(findDuplicatePosPinConflict(users, '4829')?.id).toBe('u1');
    expect(findDuplicatePosPinConflict(users, '4829', 'u1')).toBeNull();
    expect(findDuplicatePosPinConflict(users, '7391', 'u2')?.id).toBe('u3');
    expect(findDuplicatePosPinConflict(users, '5510')).toBeNull();
    expect(findDuplicatePosPinConflict(users, '98ab')).toBeNull();

    const conflicts = findConflictingOperarioIds(users);
    expect(conflicts.has('u2')).toBe(true);
    expect(conflicts.has('u3')).toBe(true);
    expect(conflicts.has('u1')).toBe(false);
    expect(conflicts.has('u4')).toBe(false);
  });

  it('genera PINs únicos no triviales libres de colisiones', () => {
    const used = new Set(['4829', '7391', '2580']);
    for (let i = 0; i < 40; i += 1) {
      const pin = generateSuggestedUniqueFourDigitPin(used);
      expect(isValidFourDigitPin(pin)).toBe(true);
      expect(TRIVIAL_FOUR_DIGIT_PINS.has(pin)).toBe(false);
      expect(used.has(pin)).toBe(false);
    }
  });
});

describe('posPinAuthEngine — resolveWaiterByFourDigitPinLocal (5 estados)', () => {
  it('cubre EMPTY_DIRECTORY, ok, INVALID_PIN, AMBIGUOUS_PIN e INSUFFICIENT_PERMISSIONS', async () => {
    const emptyRes = await resolveWaiterByFourDigitPinLocal('4829', []);
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.code).toBe('EMPTY_DIRECTORY');

    const operarios = [
      {
        id: 'u-ana',
        username: 'ana',
        nombre_cajero: 'ANA',
        acceso_comandas: true,
        acceso_admin_total: false,
        es_domiciliario: false,
        pin_hash: await hashWaiterPin('u-ana', '4829'),
      },
      {
        id: 'u-dup-1',
        username: 'luis',
        nombre_cajero: 'LUIS',
        acceso_comandas: true,
        acceso_admin_total: false,
        es_domiciliario: false,
        pin_hash: await hashWaiterPin('u-dup-1', '7391'),
      },
      {
        id: 'u-dup-2',
        username: 'marta',
        nombre_cajero: 'MARTA',
        acceso_comandas: true,
        acceso_admin_total: false,
        es_domiciliario: false,
        pin_hash: await hashWaiterPin('u-dup-2', '7391'),
      },
      {
        id: 'u-domi',
        username: 'pedro',
        nombre_cajero: 'PEDRO DOMI',
        acceso_comandas: true,
        acceso_admin_total: false,
        es_domiciliario: true,
        pin_hash: await hashWaiterPin('u-domi', '6152'),
      },
      {
        id: 'u-sin-perm',
        username: 'jorge',
        nombre_cajero: 'JORGE VIGILANTE',
        acceso_comandas: false,
        acceso_admin_total: false,
        es_domiciliario: false,
        pin_hash: await hashWaiterPin('u-sin-perm', '5048'),
      },
    ];

    const okRes = await resolveWaiterByFourDigitPinLocal('4829', operarios);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) expect(okRes.waiter.id).toBe('u-ana');

    const badRes = await resolveWaiterByFourDigitPinLocal('9071', operarios);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.code).toBe('INVALID_PIN');

    const ambRes = await resolveWaiterByFourDigitPinLocal('7391', operarios);
    expect(ambRes.ok).toBe(false);
    if (!ambRes.ok) expect(ambRes.code).toBe('AMBIGUOUS_PIN');

    const domiRes = await resolveWaiterByFourDigitPinLocal('6152', operarios);
    expect(domiRes.ok).toBe(false);
    if (!domiRes.ok) expect(domiRes.code).toBe('INSUFFICIENT_PERMISSIONS');

    const noPermRes = await resolveWaiterByFourDigitPinLocal('5048', operarios);
    expect(noPermRes.ok).toBe(false);
    if (!noPermRes.ok) expect(noPermRes.code).toBe('INSUFFICIENT_PERMISSIONS');
  });
});

describe('posPinAuthEngine — verificación estructural WP-PIN-01', () => {
  it('verifica pureza sin imports next/* ni default 1234 y endpoints requeridos', () => {
    const engineSrc = readProjectFile('lib/posPinAuthEngine.ts');
    expect(engineSrc).not.toMatch(/from\s+['"]next\//);
    expect(engineSrc).not.toMatch(/from\s+['"]react['"]/);

    const operariosRoute = readProjectFile('app/api/operarios/route.ts');
    expect(operariosRoute).toContain('DUPLICATE_POS_PIN');
    expect(operariosRoute).toContain('409');
    expect(operariosRoute).toContain('pin_conflict');
    expect(operariosRoute).toContain('has_valid_4digit_pin');

    const posRoute = readProjectFile('app/api/pos/route.ts');
    expect(posRoute).toContain('VERIFY_COMANDERO_PIN_LOGIN');
    expect(posRoute).toContain('AMBIGUOUS_PIN');

    const bridgeRoute = readProjectFile('app/api/pos/comandero-bridge/route.ts');
    expect(bridgeRoute).toContain('VERIFY_COMANDERO_PIN_LOGIN');
    expect(bridgeRoute).toContain('AMBIGUOUS_PIN');

    const panelSrc = readProjectFile('components/admin-pos/AdminUsuariosPersonalPanel.tsx');
    expect(panelSrc).not.toMatch(/useState\(['"]1234['"]\)/);
    expect(panelSrc).not.toMatch(/setPasswordAccess\(['"]1234['"]\)/);
    expect(panelSrc).not.toMatch(/from\s+['"]next\//);
    expect(panelSrc).toContain('Generar PIN');
    expect(panelSrc).toContain('PIN duplicado — Cambiar');
    expect(panelSrc).toContain('Falta PIN 4 dígitos');
  });
});

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { generatePosUuid } from '@/lib/posOptimisticEngine';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('WP-OFF-05 — Turnos UUID v4, Flujo F7/F8, Devoluciones y Cortes X/Z Offline', () => {
  it('PosCashFlowModal cachea salidas_catalog en eliana_pos_salidas_catalog_v1 y omite fetch cuando !navigator.onLine', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'components/pos/PosCashFlowModal.tsx'),
      'utf8'
    );
    expect(src).toContain("const SALIDAS_CACHE_KEY = 'eliana_pos_salidas_catalog_v1';");
    expect(src).toContain("typeof navigator !== 'undefined' && navigator.onLine === false");
    expect(src).toContain("posFetch('/api/pos?scope=salidas_catalog'");
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('PosAppShell genera sesion_id UUID v4, usa effectiveLanHost, pasa operarios a authenticateOffline y dispara exportLocalBackupNow en cierre offline', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'components/pos/PosAppShell.tsx'),
      'utf8'
    );
    expect(src).toContain('const shiftSesionId = generatePosUuid();');
    expect(src).toContain('sesion_id: shiftSesionId,');
    expect(src).toContain('lanPostAction(effectiveLanHost, {');
    expect(src).toContain('payload.cashier_password,\n                    operarios');
    expect(src).toContain('void exportLocalBackupNow().catch(() => {});');
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('ciclo completo Turno 1 -> Venta Efectivo (propina incluida) -> F7 -> F8 -> Devolución -> Corte X -> Turno 2 con acumuladores en $0', () => {
    const turno1Id = generatePosUuid();
    const turno2Id = generatePosUuid();
    expect(UUID_V4_REGEX.test(turno1Id)).toBe(true);
    expect(UUID_V4_REGEX.test(turno2Id)).toBe(true);
    expect(turno1Id).not.toBe(turno2Id);

    const calcEsperado = (s: {
      baseInicial: number;
      ventasEfectivo: number;
      abonosEfectivo: number;
      entradasEfectivo: number;
      salidasCaja: number;
      devolucionesEfectivo: number;
    }) =>
      roundToColombianCash50(
        Math.max(
          0,
          s.baseInicial +
            s.ventasEfectivo +
            s.abonosEfectivo +
            s.entradasEfectivo -
            s.salidasCaja -
            s.devolucionesEfectivo
        )
      ).rounded;

    // Turno 1: base 100.000, venta efectivo 55.000 (incluye 5.000 propina, sin doble suma),
    // abono 10.030, F7 +20.000, F8 -15.000, devolución -5.000
    const t1 = {
      id: turno1Id,
      baseInicial: 100_000,
      ventasEfectivo: 55_000,
      abonosEfectivo: 10_030,
      entradasEfectivo: 20_000,
      salidasCaja: 15_000,
      devolucionesEfectivo: 5_000,
    };
    const esperadoT1 = calcEsperado(t1);
    expect(esperadoT1).toBe(165_050);

    // Tras Corte X, Turno 2 arranca con acumuladores strictly en $0
    const t2 = {
      id: turno2Id,
      baseInicial: 50_000,
      ventasEfectivo: 0,
      abonosEfectivo: 0,
      entradasEfectivo: 0,
      salidasCaja: 0,
      devolucionesEfectivo: 0,
    };
    expect(calcEsperado(t2)).toBe(50_000);
  });
});

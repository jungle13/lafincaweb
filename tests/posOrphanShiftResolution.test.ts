import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildForceCloseOpenShiftPayload,
  canDirectForceCloseOrphanShift,
  extractOrphanOpenShiftInfo,
  formatOrphanShiftBannerMessage,
  formatOrphanShiftConflictMessage,
  requiresPinForForceClose,
} from '@/lib/posShiftResolutionModel';

const repoRoot = process.cwd();
const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

describe('WP-BUG-02 — lib/posShiftResolutionModel', () => {
  it('extrae OrphanOpenShiftInfo y formatea mensajes claros sin el literal forzar_cierre_previo', () => {
    const info = extractOrphanOpenShiftInfo({
      id: 'ses-prev-1',
      fecha: '2026-12-20',
      numero_turno: 2,
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'Eliana Gómez',
      efectivo_inicial: 250000,
      hora_apertura: '2026-12-20T08:15:00.000Z',
    });

    expect(info).toEqual({
      id: 'ses-prev-1',
      fecha: '2026-12-20',
      numero_turno: 2,
      caja_nombre: 'CAJA PRINCIPAL',
      usuario_cajero: 'Eliana Gómez',
      monto_inicial: 250000,
      hora_apertura: '2026-12-20T08:15:00.000Z',
    });

    const banner = formatOrphanShiftBannerMessage(info!);
    const conflict = formatOrphanShiftConflictMessage(info!);

    expect(banner).toContain('CAJA PRINCIPAL');
    expect(banner).toContain('Turno #2');
    expect(banner).toContain('2026-12-20');
    expect(banner).toContain('Eliana Gómez');
    expect(banner).not.toContain('forzar_cierre_previo');

    expect(conflict).toContain('CAJA PRINCIPAL');
    expect(conflict).toContain('Turno #2');
    expect(conflict).toContain('2026-12-20');
    expect(conflict).toContain('Eliana Gómez');
    expect(conflict).not.toContain('forzar_cierre_previo');
  });

  it('retorna null cuando faltan id o fecha en extractOrphanOpenShiftInfo', () => {
    expect(extractOrphanOpenShiftInfo(null)).toBeNull();
    expect(extractOrphanOpenShiftInfo({ id: '', fecha: '2026-12-20' })).toBeNull();
    expect(extractOrphanOpenShiftInfo({ id: 'abc', fecha: '' })).toBeNull();
  });

  it('valida permisos ADMIN/GESTOR/super-admin vs OPERATIVO_POS y arma payload', () => {
    expect(canDirectForceCloseOrphanShift({ role: 'ADMIN', username: 'otro' })).toBe(true);
    expect(canDirectForceCloseOrphanShift({ role: 'GESTOR', username: 'sup' })).toBe(true);
    expect(
      canDirectForceCloseOrphanShift({
        role: 'OPERATIVO_POS',
        username: 'cajero1',
        permissions: { acceso_admin_total: true },
      })
    ).toBe(true);
    expect(canDirectForceCloseOrphanShift({ role: 'OPERATIVO_POS', username: 'eliana' })).toBe(true);

    expect(canDirectForceCloseOrphanShift({ role: 'OPERATIVO_POS', username: 'cajero1' })).toBe(false);
    expect(canDirectForceCloseOrphanShift(null)).toBe(false);

    expect(requiresPinForForceClose({ role: 'ADMIN', username: 'admin' })).toBe(false);
    expect(requiresPinForForceClose({ role: 'OPERATIVO_POS', username: 'cajero1' })).toBe(true);

    const payload = buildForceCloseOpenShiftPayload(
      {
        caja_id: 'caja-1',
        caja_nombre: 'CAJA PRINCIPAL',
        cashier_username: 'cajero1',
        efectivo_inicial: 200000,
        device_id: 'dev-1',
        ip_local: '127.0.0.1',
      },
      { supervisor_pin: '1234', autorizado_por: 'Admin' }
    );
    expect(payload.forzar_cierre_previo).toBe(true);
    expect(payload.supervisor_pin).toBe('1234');
    expect(payload.autorizado_por).toBe('Admin');
  });
});

describe('WP-BUG-02 — Contratos estáticos Online + UI', () => {
  it('app/api/pos/route.ts expone orphanSesionActiva, valida 403, audita CIERRE_FORZADO_TURNO_PREVIO y recalcula fecha de sesión cerrada', () => {
    const src = readRepoFile('app/api/pos/route.ts');

    expect(src).toContain('orphanSesionActiva');
    expect(src).toContain('FORBIDDEN_FORCE_CLOSE_PREVIOUS_SHIFT');
    expect(src).toContain("tipo_alerta: 'CIERRE_FORZADO_TURNO_PREVIO'");
    expect(src).toContain("nivel_riesgo: 'ALTO'");
    expect(src).toContain("estado_revision: 'PENDIENTE_REVISION_ADMIN'");
    expect(src).toContain('resolveVerifiedRequestSession(request)');
    expect(src).toContain('recalcularHojaDiaria(targetSesionFecha');
    expect(src).toContain('formatOrphanShiftConflictMessage');
    expect(src).not.toContain('autoriza forzar_cierre_previo');
  });

  it('PosShiftGateModal.tsx ofrece 2 caminos, confirmación inline, cero window.confirm y cero literal forzar_cierre_previo en UI', () => {
    const src = readRepoFile('components/pos/PosShiftGateModal.tsx');

    expect(src).toContain('Retomar turno del');
    expect(src).toContain('para cerrarlo (Corte Z)');
    expect(src).toContain('Forzar cierre del turno anterior y abrir hoy');
    expect(src).toContain('Confirmar cierre administrativo y abrir hoy');
    expect(src).not.toContain('window.confirm');
    const jsxStart = src.indexOf('  return (');
    const jsxOnly = jsxStart >= 0 ? src.slice(jsxStart) : src;
    expect(jsxOnly).not.toContain('forzar_cierre_previo');
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('PosAppShell.tsx blinda polling con resumedOrphanDateRef y monta PosSupervisorPinModal en la rama !sesionActiva', () => {
    const src = readRepoFile('components/pos/PosAppShell.tsx');

    expect(src).toContain('resumedOrphanDateRef');
    expect(src).toContain('fechaOverride');
    expect(src).toContain('Cerrando turno pendiente del');
    expect(src).toContain('canManageResumedOrphan');
    expect(src).toContain('ORPHAN_OPEN_SHIFT_PREVIOUS_DATE');

    const gateIdx = src.indexOf('<PosOpenShiftGate');
    const gateEndIdx = src.indexOf('<PosBusyIndicator', gateIdx + 10);
    const gateSlice = gateEndIdx > gateIdx ? src.slice(gateIdx, gateEndIdx) : src.slice(gateIdx, gateIdx + 12000);
    expect(gateSlice).toContain('<PosSupervisorPinModal');
  });
});

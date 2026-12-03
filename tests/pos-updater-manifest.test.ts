import { describe, expect, it } from 'vitest';
import localManifest from '@/config/pos-release-manifest.json';
import {
  compareSemver,
  computeHubUpdateState,
  filterSuiteModulesForUser,
  isRemoteNewer,
  type PosReleaseManifest,
} from '@/lib/posUpdater';

const BASE = localManifest as PosReleaseManifest;

describe('ELIANA Suite Hub & Auto-Updater Manifest', () => {
  it('compara versiones semánticas multi-dígito correctamente', () => {
    expect(compareSemver('1.10.0', '1.2.0')).toBe(1);
    expect(compareSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(isRemoteNewer('1.0.0', '1.0.1')).toBe(true);
    expect(isRemoteNewer('1.2.0', '1.1.9')).toBe(false);
  });

  it('marca ACTUALIZACIÓN DISPONIBLE solo en los módulos web que cambiaron en el release remoto', () => {
    const remote: PosReleaseManifest = {
      ...BASE,
      appVersion: '1.1.0',
      publishedAt: '2026-12-01',
      releaseNotes: ['Mejoras en Costeo Diario y Libro de Caja'],
      modules: {
        ...BASE.modules,
        COSTEO_DIARIO: {
          ...BASE.modules.COSTEO_DIARIO,
          version: '1.1.0',
          changelog: 'Nuevo cierre automático de cocina',
        },
        LIBRO_CAJA: {
          ...BASE.modules.LIBRO_CAJA,
          version: '1.1.0',
          changelog: 'Conciliación instantánea de abonos',
        },
      },
    };

    const state = computeHubUpdateState(BASE, remote, null, '1.0.0');
    expect(state.hasAppUpdate).toBe(true);
    expect(state.targetVersion).toBe('1.1.0');
    expect(state.updatedModulesCount).toBe(2);
    expect(state.modules.length).toBe(17);

    const costeo = state.modules.find((m) => m.key === 'COSTEO_DIARIO');
    const libro = state.modules.find((m) => m.key === 'LIBRO_CAJA');
    const compras = state.modules.find((m) => m.key === 'COMPRAS');

    expect(costeo?.hasModuleUpdate).toBe(true);
    expect(costeo?.remoteVersion).toBe('1.1.0');
    expect(libro?.hasModuleUpdate).toBe(true);
    expect(compras?.hasModuleUpdate).toBe(false);
    expect(compras?.remoteVersion).toBe(compras?.localVersion);
  });

  it('otorga los 17 módulos a admin, eliana y arturo, y solo POS + Libro de Caja a cajeros', () => {
    const state = computeHubUpdateState(BASE, null, null, '1.0.0');

    expect(filterSuiteModulesForUser(state.modules, { username: 'admin', role: 'ADMIN' })).toHaveLength(17);
    expect(filterSuiteModulesForUser(state.modules, { username: 'eliana', role: 'GESTOR' })).toHaveLength(17);
    expect(filterSuiteModulesForUser(state.modules, { username: 'arturo', role: 'GESTOR' })).toHaveLength(17);

    const cajeroMods = filterSuiteModulesForUser(state.modules, {
      username: 'maria',
      role: 'OPERATIVO_POS',
    });
    expect(cajeroMods.map((m) => m.key)).toEqual(['POS', 'LIBRO_CAJA']);
  });
});

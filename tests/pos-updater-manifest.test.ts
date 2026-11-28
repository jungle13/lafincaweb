import { describe, expect, it } from 'vitest';
import localManifest from '@/config/pos-release-manifest.json';
import {
  compareSemver,
  computeHubUpdateState,
  isRemoteNewer,
  type PosReleaseManifest,
} from '@/lib/posUpdater';

const BASE = localManifest as PosReleaseManifest;

describe('ELIANA Hub & Auto-Updater Manifest', () => {
  it('compara versiones semánticas multi-dígito correctamente', () => {
    expect(compareSemver('1.10.0', '1.2.0')).toBe(1);
    expect(compareSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(isRemoteNewer('1.0.0', '1.0.1')).toBe(true);
    expect(isRemoteNewer('1.2.0', '1.1.9')).toBe(false);
  });

  it('marca ACTUALIZACIÓN DISPONIBLE solo en los módulos que cambiaron en el release remoto', () => {
    const remote: PosReleaseManifest = {
      ...BASE,
      appVersion: '1.1.0',
      publishedAt: '2026-12-01',
      releaseNotes: ['Mejoras en Ventas F1 y Catálogo F3'],
      modules: {
        ...BASE.modules,
        VENTAS: {
          ...BASE.modules.VENTAS,
          version: '1.1.0',
          changelog: 'Nuevo cobro ultrarrápido',
        },
        PRODUCTOS: {
          ...BASE.modules.PRODUCTOS,
          version: '1.1.0',
          changelog: 'Importador masivo de combos',
        },
      },
    };

    const state = computeHubUpdateState(BASE, remote, null, '1.0.0');
    expect(state.hasAppUpdate).toBe(true);
    expect(state.targetVersion).toBe('1.1.0');
    expect(state.updatedModulesCount).toBe(2);

    const ventas = state.modules.find((m) => m.key === 'VENTAS');
    const productos = state.modules.find((m) => m.key === 'PRODUCTOS');
    const mesas = state.modules.find((m) => m.key === 'MESAS');

    expect(ventas?.hasModuleUpdate).toBe(true);
    expect(ventas?.remoteVersion).toBe('1.1.0');
    expect(productos?.hasModuleUpdate).toBe(true);
    expect(mesas?.hasModuleUpdate).toBe(false);
    expect(mesas?.remoteVersion).toBe(mesas?.localVersion);
  });

  it('mantiene todos los módulos operativos cuando no hay internet (remoteManifest = null)', () => {
    const state = computeHubUpdateState(BASE, null, null, '1.0.0');
    expect(state.hasAppUpdate).toBe(false);
    expect(state.updatedModulesCount).toBe(0);
    expect(state.modules.length).toBe(8);
  });
});

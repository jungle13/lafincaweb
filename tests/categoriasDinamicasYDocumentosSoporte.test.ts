import { describe, expect, it } from 'vitest';
import localManifest from '@/config/pos-release-manifest.json';
import {
  computeHubUpdateState,
  SUITE_MODULE_ORDER,
  type PosReleaseManifest,
} from '@/lib/posUpdater';

describe('Hub POS: actualización WEB_SUITE sin falso aviso binario + módulo INFORMES', () => {
  it('incluye el módulo INFORMES en SUITE_MODULE_ORDER y en el manifiesto', () => {
    expect(SUITE_MODULE_ORDER).toContain('INFORMES');
    expect((localManifest as PosReleaseManifest).modules.INFORMES.href).toBe('/informes');
    expect((localManifest as PosReleaseManifest).modules.INFORMES.executionMode).toBe('WEB_SUITE');
  });

  it('marca como actualizados los módulos WEB_SUITE cuando ya fueron sincronizados localmente', () => {
    const remote: PosReleaseManifest = {
      ...(localManifest as PosReleaseManifest),
      modules: {
        ...(localManifest as PosReleaseManifest).modules,
        COMPRAS: {
          ...(localManifest as PosReleaseManifest).modules.COMPRAS,
          version: '1.7.0',
        },
      },
    };

    const baseVer = (localManifest as PosReleaseManifest).appVersion || '2.0.0';
    const sinSync = computeHubUpdateState(localManifest as PosReleaseManifest, remote, null, baseVer, {});
    const comprasSinSync = sinSync.modules.find((m) => m.key === 'COMPRAS');
    expect(comprasSinSync?.hasModuleUpdate).toBe(true);

    const conSync = computeHubUpdateState(localManifest as PosReleaseManifest, remote, null, baseVer, {
      COMPRAS: '1.7.0',
    });
    const comprasConSync = conSync.modules.find((m) => m.key === 'COMPRAS');
    expect(comprasConSync?.hasModuleUpdate).toBe(false);
    expect(conSync.hasAppUpdate).toBe(false);
  });
});

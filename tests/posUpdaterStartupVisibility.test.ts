import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeUpdateProgressPercent,
  PosUpdateActionButton,
} from '@/components/pos/PosGlobalUpdateBanner';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-UPD-01 — Visibilidad global del botón Actualizar desde el arranque', () => {
  it('PosGlobalUpdateBanner tiene 0 imports next/*, renderiza estados y marca data-eliana-no-wake="true"', () => {
    const src = readRepoFile('components/pos/PosGlobalUpdateBanner.tsx');
    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).toContain('data-eliana-no-wake="true"');
    expect(src).toContain('stopPropagation');

    const emptyHtml = renderToStaticMarkup(
      React.createElement(PosUpdateActionButton, {
        available: false,
        installing: false,
        error: null,
      })
    );
    expect(emptyHtml).toBe('');

    const availableHtml = renderToStaticMarkup(
      React.createElement(PosUpdateActionButton, {
        available: true,
        targetVersion: '2.4.0',
        onTriggerUpdate: () => {},
      })
    );
    expect(availableHtml).toContain('Actualizar v2.4.0');
    expect(availableHtml).toContain('data-eliana-no-wake="true"');

    const downloadingHtml = renderToStaticMarkup(
      React.createElement(PosUpdateActionButton, {
        available: true,
        targetVersion: '2.4.0',
        installing: true,
        progress: 42,
        onTriggerUpdate: () => {},
      })
    );
    expect(downloadingHtml).toContain('Descargando 42%...');

    const installingHtml = renderToStaticMarkup(
      React.createElement(PosUpdateActionButton, {
        available: true,
        targetVersion: '2.4.0',
        installing: true,
        progress: null,
        onTriggerUpdate: () => {},
      })
    );
    expect(installingHtml).toContain('Instalando...');

    const errorHtml = renderToStaticMarkup(
      React.createElement(PosUpdateActionButton, {
        available: true,
        targetVersion: '2.4.0',
        error: 'Sin red al descargar',
        onTriggerUpdate: () => {},
      })
    );
    expect(errorHtml).toContain('Sin red al descargar');
    expect(errorHtml).toContain('Reintentar');

    expect(computeUpdateProgressPercent({ downloaded: 50, total: 100, phase: 'DOWNLOADING' })).toBe(50);
    expect(computeUpdateProgressPercent({ downloaded: 100, total: 100, phase: 'INSTALLING' })).toBe(100);
    expect(computeUpdateProgressPercent(null)).toBeNull();
  });

  it('pos-desktop/main.tsx unifica flags, hace await getDesktopAppVersion(), reintentos y listener online', () => {
    const mainSrc = readRepoFile('pos-desktop/main.tsx');
    expect(mainSrc).toContain('await getDesktopAppVersion()');
    expect(mainSrc).toContain('const hasPendingDesktopUpdate = binaryUpdateAvailable || hubState.hasAppUpdate;');
    expect(mainSrc).toContain('const targetDesktopVersion = binaryUpdateVersion || hubState.targetVersion;');
    expect(mainSrc).toContain('6000');
    expect(mainSrc).toContain('20000');
    expect(mainSrc).toContain("window.addEventListener('online'");
    expect(mainSrc).toContain('PosUpdateActionButton');
    expect(mainSrc).toContain('PosFirstTimeTerminalWizard');
    expect(mainSrc).toContain('ElianaBrandStandbyScreen');
    expect(mainSrc).toContain('ElianaLoginSurface');
    expect(mainSrc).toContain('updateError={updateError}');
  });

  it('PosShiftGateModal, PosAppShell, Standby, Wizard y Comandero Android exponen Actualizar', () => {
    const shiftGateSrc = readRepoFile('components/pos/PosShiftGateModal.tsx');
    expect(shiftGateSrc).toContain('PosUpdateActionButton');
    expect(shiftGateSrc).toContain('hasPendingUpdate');

    const appShellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    expect(appShellSrc).toContain('PosUpdateActionButton');
    expect(appShellSrc).toContain('available={isStandaloneDesktop && hasPendingUpdate}');
    expect(appShellSrc).toContain('cashierDisplayResult.hiddenCount > 0 || hasPendingUpdate');
    expect(appShellSrc).toContain('readOnlyDailyCloseView');
    expect(appShellSrc).toContain('TURNO ACTIVO DE OTRO USUARIO');

    const standbySrc = readRepoFile('components/brand/ElianaBrandStandbyScreen.tsx');
    expect(standbySrc).not.toMatch(/from\s+['"]next\//);
    expect(standbySrc).toContain('[data-eliana-no-wake="true"]');
    expect(standbySrc).toContain('PosUpdateActionButton');
    expect(standbySrc).toContain('stopPropagation');

    const wizardSrc = readRepoFile('components/pos/PosFirstTimeTerminalWizard.tsx');
    expect(wizardSrc).toContain('PosUpdateActionButton');

    const mobileSrc = readRepoFile('components/comandero/ComanderoMobileApp.tsx');
    expect(mobileSrc).toContain("window.addEventListener('online'");
    expect(mobileSrc).toContain('6000');
    expect(mobileSrc).toContain('ComanderoLanSetupScreen');
    expect(mobileSrc).toContain('ElianaBrandStandbyScreen');
    expect(mobileSrc).toContain('updateAvailableVersion={apkUpdateInfo?.version || null}');

    const pinSrc = readRepoFile('components/comandero/ComanderoPinScreen.tsx');
    expect(pinSrc).toContain('Actualizar v{updateAvailableVersion}');

    const tablesSrc = readRepoFile('components/comandero/ComanderoTablesScreen.tsx');
    expect(tablesSrc).toContain('Actualizar v{updateAvailableVersion}');

    const lanSetupSrc = readRepoFile('components/comandero/ComanderoLanSetupScreen.tsx');
    expect(lanSetupSrc).toContain('PosUpdateActionButton');
  });
});

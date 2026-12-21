import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveCashierSyncIndicatorState } from '../lib/posSyncDiagnostics';

const ROOT = resolve(__dirname, '..');

describe('WP-AUTO-03 — Indicador silencioso de 3 estados para cajero', () => {
  it('resolveCashierSyncIndicatorState devuelve exactamente ONLINE, SYNCING y LOCAL sin jerga técnica', () => {
    const online = resolveCashierSyncIndicatorState({
      isOnline: true,
      circuitOpen: false,
      isActivelySyncing: false,
    });
    expect(online).toEqual({
      variant: 'ONLINE',
      label: 'En línea',
      title: 'Conectado y operando con normalidad.',
      dotClass: 'bg-emerald-500',
    });

    const syncing = resolveCashierSyncIndicatorState({
      isOnline: true,
      circuitOpen: false,
      isActivelySyncing: true,
    });
    expect(syncing.variant).toBe('SYNCING');
    expect(syncing.label).toBe('Sincronizando');
    expect(syncing.title).toBe(
      'Actualizando datos en segundo plano. Puedes seguir operando con normalidad.'
    );
    expect(syncing.dotClass).toContain('bg-blue-500');
    expect(syncing.label).not.toMatch(/\d+\/\d+/);

    const localOffline = resolveCashierSyncIndicatorState({
      isOnline: false,
      circuitOpen: false,
      isActivelySyncing: false,
    });
    expect(localOffline).toEqual({
      variant: 'LOCAL',
      label: 'Modo local',
      title: 'Trabajando en Caja Principal. Todas tus ventas y cierres están seguros.',
      dotClass: 'bg-amber-400',
    });

    const localCircuit = resolveCashierSyncIndicatorState({
      isOnline: true,
      circuitOpen: true,
      isActivelySyncing: true,
    });
    expect(localCircuit).toEqual({
      variant: 'LOCAL',
      label: 'Modo local',
      title: 'Trabajando en Caja Principal. Todas tus ventas y cierres están seguros.',
      dotClass: 'bg-amber-400',
    });
  });

  it('PosAppShell mantiene UI 100% silenciosa para el cajero y registra atajo Ctrl+Shift+Alt+D', () => {
    const src = readFileSync(resolve(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');

    // Sin banner rojo/ámbar de cuarentena ni botón de reintentar cuarentena
    expect(src).not.toContain('payload preservado, requiere revisión');
    expect(src).not.toContain('Reintentar cuarentena');

    // Sin toasts técnicos de sincronización / cuarentena
    expect(src).not.toContain('cuarentena SQLite');
    expect(src).not.toContain('operaciones LAN subidas al servidor');
    expect(src).not.toContain('Guardado en respaldo local');

    // Badge del cajero sin onClick hacia el inspector
    expect(src).not.toContain('onClick={() => setShowSyncInspector(true)}');
    expect(src).toContain('resolveCashierSyncIndicatorState');
    expect(src).toContain('cursor-default');

    // Atajo global de soporte técnico Ctrl + Shift + Alt + D
    expect(src).toContain("e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyD'");
    expect(src).toContain('setShowSyncInspector((prev) => !prev)');

    // Props de soporte pasadas al modal de configuración
    expect(src).toContain('canAccessSupportDiagnostics={isSettingsAdminAuthorized || canAccessSupportDiagnostics}');
    expect(src).toContain('onOpenSyncInspector={() => setShowSyncInspector(true)}');
    expect(src).toContain('pendingSyncCount={pendingLanCount + offlineQueue.length}');
    expect(src).toContain('quarantinedCount={quarantinedOpsCount}');
  });

  it('PosTerminalSettingsModal condiciona Soporte y Diagnóstico estrictamente a canAccessSupportDiagnostics', () => {
    const src = readFileSync(
      resolve(ROOT, 'components/pos/PosTerminalSettingsModal.tsx'),
      'utf8'
    );

    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).toContain('canAccessSupportDiagnostics = false');
    expect(src).toContain("canAccessSupportDiagnostics\n                ? [{ id: 'SOPORTE' as const, label: '4. Soporte y Diagnóstico'");
    expect(src).toContain("canAccessSupportDiagnostics && tab === 'SOPORTE'");
    expect(src).toContain('Abrir Inspector Avanzado de Sincronización');
    expect(src).toContain('eliana_pos_local.db');
    expect(src).toContain('onOpenSyncInspector?.()');
  });
});

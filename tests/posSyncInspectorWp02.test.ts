import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildSanitizedSyncDiagnosticJson,
  resolvePosSyncBadgeState,
  summarizeOutboxOperation,
} from '../lib/posSyncDiagnostics';

const ROOT = resolve(__dirname, '..');

describe('WP-SYNC-02 — lib/posSyncDiagnostics', () => {
  it('summarizeOutboxOperation genera etiquetas humanas legibles para operaciones clave', () => {
    const factura = summarizeOutboxOperation({
      action: 'FACTURAR_ORDEN',
      consecutivo: 'OFF-CAJA1-261221-0003',
      mesa_numero: '4',
      gran_total: 48500,
      cliente_nombre: 'Juan Pérez',
    });
    expect(factura).toContain('OFF-CAJA1-261221-0003');
    expect(factura).toContain('Mesa 4');
    expect(factura).toContain('$48.500');
    expect(factura).toContain('Juan Pérez');

    const salidaF8 = summarizeOutboxOperation({
      action: 'MOVIMIENTO_EFECTIVO_CAJA',
      tipo: 'SALIDA',
      consecutivo: 'RC-OFF-261221-0002',
      items_detalle: [{ insumo_id: 'ins-1', nombre: 'Cilantro' }],
      valor: 12000,
    });
    expect(salidaF8).toContain('Salida F8');
    expect(salidaF8).toContain('RC-OFF-261221-0002');
    expect(salidaF8).toContain('Cilantro');
    expect(salidaF8).toContain('$12.000');

    const abono = summarizeOutboxOperation({
      action: 'REGISTRAR_ABONO_CREDITO',
      recibo_numero: 'RC-OFF-261221-0009',
      cliente_nombre: 'María Gómez',
      monto: 25000,
      metodo_pago: 'EFECTIVO',
    });
    expect(abono).toContain('Abono cartera');
    expect(abono).toContain('RC-OFF-261221-0009');
    expect(abono).toContain('María Gómez');
    expect(abono).toContain('$25.000');

    const apertura = summarizeOutboxOperation({
      action: 'ABRIR_TURNO_CAJA',
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'ELIANA',
      efectivo_inicial: 100000,
    });
    expect(apertura).toContain('Apertura de turno');
    expect(apertura).toContain('CAJA PRINCIPAL');
    expect(apertura).toContain('ELIANA');
    expect(apertura).toContain('$100.000');

    const cliente = summarizeOutboxOperation({
      action: 'CREAR_CLIENTE_POS',
      nombre: 'Carlos Ruiz',
      documento: '1020304050',
    });
    expect(cliente).toContain('Cliente nuevo');
    expect(cliente).toContain('Carlos Ruiz');
    expect(cliente).toContain('1020304050');

    const insumo = summarizeOutboxOperation({
      action: 'CREAR_INSUMO_RAPIDO_POS',
      nombre: 'Cebolla larga',
      unidad_medida: 'KG',
    });
    expect(insumo).toContain('Insumo rápido');
    expect(insumo).toContain('Cebolla larga');
    expect(insumo).toContain('KG');
  });

  it('buildSanitizedSyncDiagnosticJson redacta campos sensibles y preserva telemetría y colas', () => {
    const json = buildSanitizedSyncDiagnosticJson({
      generatedAtIso: '2026-12-21T11:00:00.000Z',
      serverUrl: 'http://localhost:3000',
      rolTerminal: 'PRINCIPAL',
      effectiveLanHost: '127.0.0.1:4545',
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'ELIANA',
      isOnline: true,
      lanConnected: false,
      circuit: { status: 'OPEN', isOpen: true, failureCount: 3, nextProbeAtMs: 998877 },
      telemetry: {
        phase: 'ERROR',
        lastHealthCheck: {
          ok: false,
          status: 503,
          latencyMs: 210,
          checkedAtIso: '2026-12-21T10:59:58.000Z',
          error: 'HTTP 503',
        },
        lastSyncError: {
          endpoint: 'POST /api/pos (SYNC_OUTBOX_BATCH)',
          httpStatus: 401,
          message: 'No autorizado',
          timestampIso: '2026-12-21T10:59:59.000Z',
          opId: 'off-op-1',
        },
        lastSuccessAtIso: null,
      },
      pendingLanOps: [
        {
          op_id: 'off-op-1',
          action: 'ANULAR_ITEM_ORDEN',
          supervisor_pin: '7531',
          authorization: 'Bearer secret-xyz',
          token: 'eliana_dt_abc',
          pin: '9999',
        },
      ],
      localOfflineQueue: [],
      quarantinedOps: [{ op_id: 'q-1', reason: 'HTTP 422', payload: { cajero_pin: '4321' } }],
    });

    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain('7531');
    expect(serialized).not.toContain('secret-xyz');
    expect(serialized).not.toContain('eliana_dt_abc');
    expect(serialized).not.toContain('9999');
    expect(serialized).not.toContain('4321');
    expect(serialized).toContain('[REDACTED]');

    expect(json.circuit).toMatchObject({ status: 'OPEN', isOpen: true });
    expect((json.telemetry as Record<string, unknown>).lastSyncError).toMatchObject({
      httpStatus: 401,
      message: 'No autorizado',
    });
    expect((json.telemetry as Record<string, unknown>).lastHealthCheck).toMatchObject({
      ok: false,
      status: 503,
      latencyMs: 210,
    });
    expect((json.queues as Record<string, unknown>).pendingLanCount).toBe(1);
    expect((json.queues as Record<string, unknown>).quarantinedCount).toBe(1);
  });

  it('resolvePosSyncBadgeState distingue los 5 estados semánticos del badge superior', () => {
    const base = {
      syncingProgress: null,
      quarantinedOpsCount: 0,
      pendingTotal: 0,
      isOnline: true,
      circuitOpen: false,
      lastSyncError: null,
      phase: 'IDLE' as const,
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'ELIANA',
    };

    expect(
      resolvePosSyncBadgeState({ ...base, syncingProgress: { current: 2, total: 5 } })
    ).toMatchObject({ variant: 'SYNCING', label: 'Sincronizando 2/5' });

    expect(
      resolvePosSyncBadgeState({ ...base, quarantinedOpsCount: 2 })
    ).toMatchObject({ variant: 'QUARANTINE', label: 'Cuarentena (2)' });

    expect(
      resolvePosSyncBadgeState({ ...base, pendingTotal: 3, phase: 'WAITING_BACKOFF' })
    ).toMatchObject({ variant: 'ERROR_SYNC', label: 'En espera reintento (3)' });

    expect(
      resolvePosSyncBadgeState({ ...base, isOnline: false, pendingTotal: 4 })
    ).toMatchObject({ variant: 'OFFLINE_LAN', label: 'Offline LAN (4 pend.)' });

    expect(resolvePosSyncBadgeState(base)).toMatchObject({
      variant: 'ONLINE',
      label: 'En línea',
    });
  });
});

describe('WP-SYNC-02 — Contratos estáticos de UI y ausencia de imports next/*', () => {
  it('PosSyncInspectorDrawer cumple confirmación inline 2 pasos, refresco 1s solo abierto, scroll controlado y cero next/*', () => {
    const src = readFileSync(
      resolve(ROOT, 'components/pos/PosSyncInspectorDrawer.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).not.toContain('window.confirm');
    expect(src).toContain('¿Confirmar descarte definitivo?');
    expect(src).toContain('Sí, descartar');
    expect(src).toContain('Cancelar');
    expect(src).toContain('if (!open)');
    expect(src).toContain('1000');
    expect(src).toContain('flex-1 min-h-0 overflow-y-auto');
    expect(src).toContain('lanDiscardQuarantinedOp');
    expect(src).toContain('buildSanitizedSyncDiagnosticJson');
    expect(src).toContain('Copiado');
  });

  it('PosSyncDiagnostics no importa React ni Next.js', () => {
    const src = readFileSync(resolve(ROOT, 'lib/posSyncDiagnostics.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]react['"]/);
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('PosAppShell usa indicador sereno de 3 estados y restringe PosSyncInspectorDrawer a Admin / atajo Ctrl+Shift+Alt+D', () => {
    const src = readFileSync(resolve(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');
    expect(src).toContain('resolveCashierSyncIndicatorState');
    expect(src).toContain('<PosSyncInspectorDrawer');
    expect(src).toContain('canAccessSupportDiagnostics');
    expect(src).toContain("e.code === 'KeyD'");
    expect(src).toContain('e.ctrlKey && e.shiftKey && e.altKey');
    expect(src).toContain("indicator.variant === 'SYNCING'");
    expect(src).toContain("indicator.variant === 'LOCAL'");
  });
});

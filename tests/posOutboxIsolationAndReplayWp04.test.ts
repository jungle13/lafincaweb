import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractOutboxBlockingKeys,
  extractOutboxDependencyKeys,
  extractOutboxEntityKeys,
  prepareDeterministicOutboxChunk,
  type OutboxRetryMeta,
} from '@/lib/posOutboxSyncEngine';

describe('WP-SYNC-04 · Aislamiento orden: vs sesion: y replay idempotente', () => {
  it('mantiene extractOutboxEntityKeys como alias exacto de extractOutboxDependencyKeys', () => {
    const op = {
      op_id: 'off-op-1-1',
      action: 'ABRIR_O_AGREGAR_ORDEN',
      orden_id: 'orden-A',
      sesion_caja_id: 'sesion-1',
      cliente_id: 'cli-1',
      items_detalle: [{ insumo_id: 'ins-1' }],
    };

    const depKeys = extractOutboxDependencyKeys(op);
    expect(extractOutboxEntityKeys(op)).toEqual(depKeys);
    expect(depKeys).toContain('sesion:sesion-1');
    expect(depKeys).toContain('orden:orden-A');
    expect(depKeys).toContain('cliente:cli-1');
    expect(depKeys).toContain('insumo:ins-1');
  });

  it('extractOutboxBlockingKeys nunca incluye sesion: para acciones de orden, caja menor, abonos ni cierre', () => {
    const orderActions = [
      'ABRIR_O_AGREGAR_ORDEN',
      'ACTUALIZAR_ITEM_GRUPO_ORDEN',
      'ANULAR_ITEM_ORDEN',
      'ENVIAR_COMANDA',
      'CAMBIAR_CANAL_ORDEN',
      'ASIGNAR_MESERO_ORDEN',
      'ACTUALIZAR_DATOS_DOMICILIO',
      'DESPACHAR_DOMICILIO_CONTRAENTREGA',
      'IMPRIMIR_PRECUENTA',
      'REGISTRAR_PAGO_PARCIAL',
      'ELIMINAR_PAGO_PARCIAL',
      'FACTURAR_ORDEN',
      'ANULAR_ORDEN_COMPLETA',
      'ACTUALIZAR_ESTADO_COCINA',
      'TRANSFERIR_MESA',
    ];

    for (const action of orderActions) {
      const keys = extractOutboxBlockingKeys({
        action,
        sesion_caja_id: 'sesion-1',
        sesion_id: 'sesion-1',
        temp_sesion_id: 'temp-ses-1',
        orden_id: 'orden-A',
        orden_origen_id: 'orden-origen',
        orden_destino_id: 'orden-destino',
      });
      expect(keys.some((k) => k.startsWith('sesion:'))).toBe(false);
      expect(keys).toContain('orden:orden-A');
    }

    for (const action of [
      'MOVIMIENTO_EFECTIVO_CAJA',
      'REGISTRAR_ABONO_CREDITO',
      'CIERRE_PARCIAL_TURNO',
      'CIERRE_TOTAL_CAJA',
    ]) {
      const keys = extractOutboxBlockingKeys({
        action,
        sesion_caja_id: 'sesion-1',
        sesion_id: 'sesion-1',
        temp_sesion_id: 'temp-ses-1',
      });
      expect(keys.some((k) => k.startsWith('sesion:'))).toBe(false);
    }

    expect(
      extractOutboxBlockingKeys({
        action: 'ABRIR_TURNO_CAJA',
        sesion_id: 'sesion-1',
        temp_sesion_id: 'temp-ses-1',
      })
    ).toEqual(['sesion:sesion-1', 'sesion:temp-ses-1']);

    expect(
      extractOutboxBlockingKeys({
        action: 'CREAR_CLIENTE_POS',
        id: 'cli-1',
        sesion_caja_id: 'sesion-1',
      })
    ).toEqual(['cliente:cli-1']);

    expect(
      extractOutboxBlockingKeys({
        action: 'ACTUALIZAR_CLIENTE_POS',
        cliente_id: 'cli-2',
        sesion_caja_id: 'sesion-1',
      })
    ).toEqual(['cliente:cli-2']);

    expect(
      extractOutboxBlockingKeys({
        action: 'CREAR_INSUMO_RAPIDO_POS',
        id: 'ins-9',
        sesion_caja_id: 'sesion-1',
      })
    ).toEqual(['insumo:ins-9']);
  });

  it('aisla orden-A en backoff sin congelar orden-B de la misma sesion-1', () => {
    const now = 1_700_000_000_000;
    const ops = [
      {
        op_id: 'off-op-1-1',
        seq: 1,
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'orden-A',
        sesion_caja_id: 'sesion-1',
      },
      {
        op_id: 'off-op-1-2',
        seq: 2,
        action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN',
        orden_id: 'orden-A',
        sesion_caja_id: 'sesion-1',
      },
      {
        op_id: 'off-op-1-3',
        seq: 3,
        action: 'FACTURAR_ORDEN',
        orden_id: 'orden-A',
        sesion_caja_id: 'sesion-1',
      },
      {
        op_id: 'off-op-1-4',
        seq: 4,
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'orden-B',
        sesion_caja_id: 'sesion-1',
      },
      {
        op_id: 'off-op-1-5',
        seq: 5,
        action: 'FACTURAR_ORDEN',
        orden_id: 'orden-B',
        sesion_caja_id: 'sesion-1',
      },
    ];

    const retryMap = new Map<string, OutboxRetryMeta>([
      ['off-op-1-1', { count: 2, nextRetryAt: now + 30_000 }],
    ]);

    const res = prepareDeterministicOutboxChunk(ops, retryMap, {}, now, 25);

    expect(res.blockedEntities).toContain('orden:orden-A');
    expect(res.blockedEntities).not.toContain('sesion:sesion-1');

    expect(res.blockedByBackoffOpIds).toEqual(['off-op-1-1', 'off-op-1-2', 'off-op-1-3']);
    expect(res.blockedDetails['off-op-1-1']).toEqual({
      reason: 'BACKOFF',
      nextRetryAt: now + 30_000,
    });
    expect(res.blockedDetails['off-op-1-2']).toEqual({
      reason: 'PARENT_ENTITY',
      parentEntity: 'orden:orden-A',
    });
    expect(res.blockedDetails['off-op-1-3']).toEqual({
      reason: 'PARENT_ENTITY',
      parentEntity: 'orden:orden-A',
    });

    expect(res.readyOps.map((o) => o.op_id)).toEqual(['off-op-1-4', 'off-op-1-5']);
  });

  it('preserva la dependencia de turno: si ABRIR_TURNO_CAJA está en backoff, órdenes de sesion-1 esperan', () => {
    const now = 1_700_000_000_000;
    const ops = [
      {
        op_id: 'off-op-2-1',
        seq: 1,
        action: 'ABRIR_TURNO_CAJA',
        sesion_id: 'sesion-1',
        temp_sesion_id: 'sesion-1',
      },
      {
        op_id: 'off-op-2-2',
        seq: 2,
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'orden-A',
        sesion_caja_id: 'sesion-1',
      },
      {
        op_id: 'off-op-2-3',
        seq: 3,
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'orden-C',
        sesion_caja_id: 'sesion-2',
      },
    ];

    const retryMap = new Map<string, OutboxRetryMeta>([
      ['off-op-2-1', { count: 1, nextRetryAt: now + 10_000 }],
    ]);

    const res = prepareDeterministicOutboxChunk(ops, retryMap, {}, now, 25);

    expect(res.blockedEntities).toContain('sesion:sesion-1');
    expect(res.blockedByBackoffOpIds).toEqual(['off-op-2-1', 'off-op-2-2']);
    expect(res.blockedDetails['off-op-2-2']).toEqual({
      reason: 'PARENT_ENTITY',
      parentEntity: 'sesion:sesion-1',
    });
    expect(res.readyOps.map((o) => o.op_id)).toEqual(['off-op-2-3']);
  });

  it('verifica contratos de servidor en app/api/pos/route.ts y sin next/* en módulos POS', () => {
    const root = process.cwd();
    const routeSrc = fs.readFileSync(path.join(root, 'app/api/pos/route.ts'), 'utf8');

    // Separación dependencyKeys vs blockingKeys en SYNC_OUTBOX_BATCH
    expect(routeSrc).toContain("from '@/lib/posOutboxSyncEngine'");
    expect(routeSrc).toContain('extractOutboxDependencyKeys');
    expect(routeSrc).toContain('extractOutboxBlockingKeys');
    expect(routeSrc).toContain('const blockedBy = dependencyKeys.find((k) => blockedEntities.has(k));');
    expect(routeSrc).toContain('for (const k of blockingKeys) blockedEntities.add(k);');

    // Idempotencia exclusiva para __from_outbox_batch === true
    expect(routeSrc).toContain('const fromOutboxBatchGlobal = body.__from_outbox_batch === true;');
    expect(routeSrc).toContain('if (!fromOutboxBatchGlobal) return null;');
    expect(routeSrc).toContain('alreadySynced: true');
    expect(routeSrc).toContain(
      "return st === 'FACTURADA' || st === 'ANULADA' || st === 'DEVUELTA' || st === 'CERRADA';"
    );

    // Invariantes preservados: CREDIT_REGISTERED_CLIENT_REQUIRED intacto y 422/409 para llamadas live
    expect(routeSrc).toContain("code: 'CREDIT_REGISTERED_CLIENT_REQUIRED'");
    expect(routeSrc).toContain('{ status: 409 }');
    expect(routeSrc).toContain('{ status: 422 }');

    // Cero imports next/* en engine y drawer
    const engineSrc = fs.readFileSync(path.join(root, 'lib/posOutboxSyncEngine.ts'), 'utf8');
    const drawerSrc = fs.readFileSync(
      path.join(root, 'components/pos/PosSyncInspectorDrawer.tsx'),
      'utf8'
    );
    expect(engineSrc).not.toMatch(/from\s+['"]next\//);
    expect(drawerSrc).not.toMatch(/from\s+['"]next\//);
    expect(drawerSrc).toContain('Descartar todas las cuarentenas');
    expect(drawerSrc).not.toContain('window.confirm');
  });
});

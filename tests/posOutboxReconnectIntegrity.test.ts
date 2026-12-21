import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractOutboxEntityKeys,
  prepareDeterministicOutboxChunk,
  remapOutboxOperationPayload,
  type OutboxOperation,
  type OutboxRetryMeta,
} from '../lib/posOutboxSyncEngine';
import { shouldBlockCloudPayloadForPendingOutbox } from '../lib/posOptimisticEngine';

const ROOT = process.cwd();

describe('WP-RES-04: lib/posOutboxSyncEngine.ts', () => {
  it('extractOutboxEntityKeys cubre las 4 familias (sesion, cliente, insumo, orden)', () => {
    const opCliente: OutboxOperation = {
      action: 'CREAR_CLIENTE_POS',
      id: 'cli-uuid-1',
      temp_cliente_id: 'tmp-cli-1',
      sesion_id: 'ses-1',
      sesion_caja_id: 'ses-1',
      temp_sesion_id: 'tmp-ses-1',
    };
    const keysCli = extractOutboxEntityKeys(opCliente);
    expect(keysCli).toContain('sesion:ses-1');
    expect(keysCli).toContain('sesion:tmp-ses-1');
    expect(keysCli).toContain('cliente:cli-uuid-1');
    expect(keysCli).toContain('cliente:tmp-cli-1');

    const opInsumo: OutboxOperation = {
      action: 'CREAR_INSUMO_RAPIDO_POS',
      id: 'ins-uuid-1',
      temp_insumo_id: 'tmp-ins-1',
    };
    const keysIns = extractOutboxEntityKeys(opInsumo);
    expect(keysIns).toContain('insumo:ins-uuid-1');
    expect(keysIns).toContain('insumo:tmp-ins-1');

    const opSalida: OutboxOperation = {
      action: 'MOVIMIENTO_EFECTIVO_CAJA',
      sesion_caja_id: 'ses-1',
      items_detalle: [
        { insumo_id: 'ins-a', cantidad: 2 },
        { insumo_id: 'ins-b', cantidad: 1 },
      ],
    };
    const keysSalida = extractOutboxEntityKeys(opSalida);
    expect(keysSalida).toContain('sesion:ses-1');
    expect(keysSalida).toContain('insumo:ins-a');
    expect(keysSalida).toContain('insumo:ins-b');

    const opTransfer: OutboxOperation = {
      action: 'TRASLADAR_MESA',
      orden_id: 'ord-1',
      temp_orden_id: 'tmp-ord-1',
      orden_origen_id: 'ord-orig',
      orden_destino_id: 'ord-dest',
    };
    const keysOrd = extractOutboxEntityKeys(opTransfer);
    expect(keysOrd).toContain('orden:ord-1');
    expect(keysOrd).toContain('orden:tmp-ord-1');
    expect(keysOrd).toContain('orden:ord-orig');
    expect(keysOrd).toContain('orden:ord-dest');
  });

  it('bloqueo transitivo anti-cuarentena retiene hija y nieta cuando padre está en backoff', () => {
    const nowMs = 1_000_000;
    const ops: OutboxOperation[] = [
      // Padre en backoff: CREAR_CLIENTE_POS
      { seq: 1, op_id: 'op-cli', action: 'CREAR_CLIENTE_POS', id: 'tmp-cli-1' },
      // Hija: FACTURAR_ORDEN vinculada al cliente temporal y a la orden ord-1
      {
        seq: 2,
        op_id: 'op-fac',
        action: 'FACTURAR_ORDEN',
        orden_id: 'ord-1',
        cliente_id: 'tmp-cli-1',
      },
      // Nieta: REGISTRAR_ABONO_CREDITO vinculada solo a ord-1 (no repite cliente_id)
      {
        seq: 3,
        op_id: 'op-abono',
        action: 'REGISTRAR_ABONO_CREDITO',
        orden_id: 'ord-1',
      },
      // Operación independiente: otra orden sin relación con tmp-cli-1 ni ord-1
      {
        seq: 4,
        op_id: 'op-indep-1',
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'ord-2',
      },
      // Operación independiente: salida F8 en otra sesión
      {
        seq: 5,
        op_id: 'op-indep-2',
        action: 'MOVIMIENTO_EFECTIVO_CAJA',
        sesion_caja_id: 'ses-indep',
      },
    ];

    const retryMap = new Map<string, OutboxRetryMeta>([
      ['op-cli', { count: 2, nextRetryAt: nowMs + 10_000 }],
    ]);

    const res = prepareDeterministicOutboxChunk(ops, retryMap, {}, nowMs, 25);
    const preparedIds = res.preparedOps.map((o) => o.op_id);
    expect(preparedIds).toEqual(['op-indep-1', 'op-indep-2']);
    expect(res.blockedByBackoffOpIds).toEqual(['op-cli', 'op-fac', 'op-abono']);
    expect(res.blockedEntities).toContain('cliente:tmp-cli-1');
    expect(res.blockedEntities).toContain('orden:ord-1');
  });

  it('bloqueo transitivo también aplica cuando ABRIR_O_AGREGAR_ORDEN está en backoff', () => {
    const nowMs = 2_000_000;
    const ops: OutboxOperation[] = [
      { seq: 1, op_id: 'op-open', action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'tmp-ord-9', temp_orden_id: 'tmp-ord-9' },
      { seq: 2, op_id: 'op-fact', action: 'FACTURAR_ORDEN', orden_id: 'tmp-ord-9' },
      { seq: 3, op_id: 'op-other', action: 'MOVIMIENTO_EFECTIVO_CAJA', sesion_caja_id: 'ses-ok' },
    ];
    const retryMap = new Map<string, OutboxRetryMeta>([
      ['op-open', { count: 1, nextRetryAt: nowMs + 5_000 }],
    ]);

    const res = prepareDeterministicOutboxChunk(ops, retryMap, {}, nowMs, 25);
    expect(res.preparedOps.map((o) => o.op_id)).toEqual(['op-other']);
    expect(res.blockedByBackoffOpIds).toEqual(['op-open', 'op-fact']);
  });

  it('remapOutboxOperationPayload es inmutable y remapea todos los campos incluyendo items_detalle[].insumo_id', () => {
    const original: OutboxOperation = {
      op_id: 'op-100',
      action: 'MOVIMIENTO_EFECTIVO_CAJA',
      sesion_id: 'tmp-ses',
      sesion_caja_id: 'tmp-ses',
      temp_sesion_id: 'tmp-ses',
      cliente_id: 'tmp-cli',
      temp_cliente_id: 'tmp-cli',
      orden_id: 'tmp-ord',
      temp_orden_id: 'tmp-ord',
      orden_origen_id: 'tmp-orig',
      orden_destino_id: 'tmp-dest',
      item_id: 'tmp-item',
      insumo_id: 'tmp-ins-1',
      temp_insumo_id: 'tmp-ins-1',
      items_detalle: [
        { insumo_id: 'tmp-ins-1', cantidad: 3 },
        { insumo_id: 'tmp-ins-2', cantidad: 5 },
        { insumo_id: 'srv-ins-fijo', cantidad: 1 },
      ],
    };
    const idMap: Record<string, string> = {
      'tmp-ses': 'srv-ses',
      'tmp-cli': 'srv-cli',
      'tmp-ord': 'srv-ord',
      'tmp-orig': 'srv-orig',
      'tmp-dest': 'srv-dest',
      'tmp-item': 'srv-item',
      'tmp-ins-1': 'srv-ins-1',
      'tmp-ins-2': 'srv-ins-2',
    };

    const mapped = remapOutboxOperationPayload(original, idMap);
    expect(mapped.sesion_id).toBe('srv-ses');
    expect(mapped.sesion_caja_id).toBe('srv-ses');
    expect(mapped.temp_sesion_id).toBe('srv-ses');
    expect(mapped.cliente_id).toBe('srv-cli');
    expect(mapped.temp_cliente_id).toBe('srv-cli');
    expect(mapped.orden_id).toBe('srv-ord');
    expect(mapped.temp_orden_id).toBe('srv-ord');
    expect(mapped.orden_origen_id).toBe('srv-orig');
    expect(mapped.orden_destino_id).toBe('srv-dest');
    expect(mapped.item_id).toBe('srv-item');
    expect(mapped.insumo_id).toBe('srv-ins-1');
    expect(mapped.temp_insumo_id).toBe('srv-ins-1');
    expect(mapped.items_detalle).toEqual([
      { insumo_id: 'srv-ins-1', cantidad: 3 },
      { insumo_id: 'srv-ins-2', cantidad: 5 },
      { insumo_id: 'srv-ins-fijo', cantidad: 1 },
    ]);

    // Inmutabilidad: el original no debe haber sido mutado
    expect(original.sesion_id).toBe('tmp-ses');
    expect((original.items_detalle as Array<{ insumo_id: string }>)[0].insumo_id).toBe('tmp-ins-1');
  });

  it('mantiene remapeo de CREAR_INSUMO_RAPIDO_POS -> MOVIMIENTO_EFECTIVO_CAJA entre lotes > 25 ops', () => {
    const ops: OutboxOperation[] = [];
    ops.push({
      seq: 1,
      op_id: 'op-ins-create',
      action: 'CREAR_INSUMO_RAPIDO_POS',
      id: 'tmp-ins-new',
      temp_insumo_id: 'tmp-ins-new',
      queuedAt: '2026-12-20T10:00:00Z',
    });
    for (let i = 2; i <= 25; i += 1) {
      ops.push({
        seq: i,
        op_id: `op-fill-${i}`,
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: `ord-${i}`,
      });
    }
    ops.push({
      seq: 26,
      op_id: 'op-salida-26',
      action: 'MOVIMIENTO_EFECTIVO_CAJA',
      sesion_caja_id: 'tmp-ses-1',
      insumo_id: 'tmp-ins-new',
      items_detalle: [{ insumo_id: 'tmp-ins-new', cantidad: 4 }],
    });

    const idMap: Record<string, string> = {};
    const batch1 = prepareDeterministicOutboxChunk(ops, new Map(), idMap, 1_000, 25);
    expect(batch1.preparedOps).toHaveLength(25);
    expect(batch1.preparedOps[0].queuedAt).toBeUndefined();

    // Simula idMap devuelto por servidor tras lote 1
    idMap['tmp-ins-new'] = 'srv-ins-canonical';
    idMap['tmp-ses-1'] = 'srv-ses-canonical';

    const readySet = new Set(batch1.readyOps);
    const remaining = ops.filter((o) => !readySet.has(o));
    const batch2 = prepareDeterministicOutboxChunk(remaining, new Map(), idMap, 1_000, 25, batch1.blockedEntities);
    expect(batch2.preparedOps).toHaveLength(1);
    expect(batch2.preparedOps[0].op_id).toBe('op-salida-26');
    expect(batch2.preparedOps[0].sesion_caja_id).toBe('srv-ses-canonical');
    expect(batch2.preparedOps[0].insumo_id).toBe('srv-ins-canonical');
    expect(batch2.preparedOps[0].items_detalle).toEqual([
      { insumo_id: 'srv-ins-canonical', cantidad: 4 },
    ]);
  });
});

describe('WP-RES-04: Contratos de route.ts, PosAppShell.tsx y shouldBlockCloudPayloadForPendingOutbox', () => {
  it('shouldBlockCloudPayloadForPendingOutbox bloquea también en Cajas Secundarias si offlineQueueLength > 0', () => {
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'SECUNDARIA',
        pendingLanCount: 0,
        offlineQueueLength: 1,
        lanPendingOpsLength: 0,
      })
    ).toBe(true);
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'SECUNDARIA',
        pendingLanCount: 2,
        offlineQueueLength: 0,
        lanPendingOpsLength: 2,
      })
    ).toBe(false);
    expect(
      shouldBlockCloudPayloadForPendingOutbox({
        rolTerminal: 'PRINCIPAL',
        pendingLanCount: 0,
        offlineQueueLength: 0,
        lanPendingOpsLength: 1,
      })
    ).toBe(true);
  });

  it('app/api/pos/route.ts delega insumo: a extractOutboxDependencyKeys/BlockingKeys, remapea items_detalle y captura subData?.insumo?.id', () => {
    const src = readFileSync(join(ROOT, 'app/api/pos/route.ts'), 'utf8');
    const engineSrc = readFileSync(join(ROOT, 'lib/posOutboxSyncEngine.ts'), 'utf8');
    expect(src).toContain('extractOutboxDependencyKeys');
    expect(src).toContain('extractOutboxBlockingKeys');
    expect(engineSrc).toContain('insumo:${val}');
    expect(engineSrc).toContain('CREAR_INSUMO_RAPIDO_POS');
    expect(src).toContain('resolvedOp.items_detalle = resolvedOp.items_detalle.map');
    expect(src).toContain('if (subData?.insumo?.id)');
  });

  it('PosAppShell.tsx usa single-flight real, bypassCircuit en /api/health, remapeo de ordenActivaId y rehidratación condicional', () => {
    const src = readFileSync(join(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');
    expect(src).toContain('const syncPromiseRef = useRef<Promise<void> | null>(null);');
    expect(src).toContain('prepareDeterministicOutboxChunk');
    expect(src).toContain('remapOutboxOperationPayload');
    expect(src).toContain('bypassCircuit: true');
    expect(src).toContain('recordPosCloudSuccess()');
    expect(src).toMatch(
      /setOrdenActivaId\(\(prev\) =>\s*\(?prev && (batchNewMappings|newMappings)\[prev\] \? \1\[prev\] : prev\)?\s*\);/
    );
    expect(src).toContain('if (afterAckOpsLength === 0 && remainingLocalLength === 0)');
    // WP-SYNC-01 estabilizó syncBidirectionalWithCloud usando posRuntimeRef (deps: [notify])
    // y el efecto de timers depende únicamente de [isLanHostedWeb, posConfig.rolTerminal, syncBidirectionalWithCloud].
    expect(src).toContain('const posRuntimeRef = useRef({');
    expect(src).toContain('[notify]');
    expect(src).toContain(
      '[isLanHostedWeb, posConfig.rolTerminal, syncBidirectionalWithCloud]'
    );
    // Verifica que syncBidirectionalWithCloud NO cierre modales activos al terminar
    const syncStart = src.indexOf('const syncBidirectionalWithCloud = useCallback');
    const syncEnd = src.indexOf('syncBidirectionalFnRef.current = syncBidirectionalWithCloud;', syncStart);
    const syncBody = src.slice(syncStart, syncEnd);
    expect(syncBody).not.toContain('setCashFlowModal(null)');
    expect(syncBody).not.toContain('setShowCheckoutModal(false)');
    expect(syncBody).not.toContain('setActiveGroupInstanceId(null)');
  });
});

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  compactAndPrioritizeOutboxOps,
  prepareDeterministicOutboxChunk,
  type OutboxOperation,
} from '@/lib/posOutboxSyncEngine';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('WP-AUTO-01 — Time-budget, lotes pequeños, coalescencia, priorización causal y pausa de polling', () => {
  it('1. Coalescencia de ACTUALIZAR_ITEM_GRUPO_ORDEN: 4 seguidas antes de ENVIAR_COMANDA se compactan en 1 + 3 autoAckOpIds, pero NO fusiona a través de ENVIAR_COMANDA', () => {
    const opsBeforeBarrier: OutboxOperation[] = [
      { op_id: 'op-1', seq: 1, action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'ord-1', item_id: 'it-1' },
      { op_id: 'op-2', seq: 2, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-1', item_id: 'it-1', notas_comanda: 'paso 1' },
      { op_id: 'op-3', seq: 3, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-1', item_id: 'it-1', notas_comanda: 'paso 2' },
      { op_id: 'op-4', seq: 4, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-1', item_id: 'it-1', notas_comanda: 'paso 3' },
      { op_id: 'op-5', seq: 5, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-1', item_id: 'it-1', notas_comanda: 'final' },
      { op_id: 'op-6', seq: 6, action: 'ENVIAR_COMANDA', orden_id: 'ord-1' },
      { op_id: 'op-7', seq: 7, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-1', item_id: 'it-1', notas_comanda: 'post-comanda' },
    ];

    const res = compactAndPrioritizeOutboxOps(opsBeforeBarrier);
    expect(res.autoAckOpIds).toEqual(['op-2', 'op-3', 'op-4']);
    expect(res.compactedOps.map((o) => o.op_id)).toEqual(['op-1', 'op-5', 'op-6', 'op-7']);
    expect(res.compactedOps[1].notas_comanda).toBe('final');
    expect(res.compactedOps[3].notas_comanda).toBe('post-comanda');
  });

  it('2. Colapso de orden nacida y anulada localmente sin comanda vs preservación estricta con ENVIAR_COMANDA o CAJA_CON_AUDITORIA', () => {
    const pureLocalCancel: OutboxOperation[] = [
      { op_id: 'a-1', seq: 1, action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'ord-local' },
      { op_id: 'a-2', seq: 2, action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN', orden_id: 'ord-local', item_id: 'it-a' },
      { op_id: 'a-3', seq: 3, action: 'ACTUALIZAR_NOTA_ORDEN', orden_id: 'ord-local', notas: 'nota' },
      { op_id: 'a-4', seq: 4, action: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD', orden_id: 'ord-local', item_id: 'it-a' },
      { op_id: 'a-5', seq: 5, action: 'ANULAR_ORDEN_COMPLETA', orden_id: 'ord-local' },
    ];

    const collapsed = compactAndPrioritizeOutboxOps(pureLocalCancel);
    expect(collapsed.autoAckOpIds).toEqual(['a-2', 'a-3', 'a-4']);
    expect(collapsed.compactedOps.map((o) => o.op_id)).toEqual(['a-1', 'a-5']);

    const withComanda: OutboxOperation[] = [
      { op_id: 'b-1', seq: 1, action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'ord-cmd' },
      { op_id: 'b-2', seq: 2, action: 'ACTUALIZAR_NOTA_ITEM', orden_id: 'ord-cmd', item_id: 'it-b' },
      { op_id: 'b-3', seq: 3, action: 'ENVIAR_COMANDA', orden_id: 'ord-cmd' },
      { op_id: 'b-4', seq: 4, action: 'ANULAR_ORDEN_COMPLETA', orden_id: 'ord-cmd' },
    ];
    const preservedComanda = compactAndPrioritizeOutboxOps(withComanda);
    expect(preservedComanda.autoAckOpIds).toEqual([]);
    expect(preservedComanda.compactedOps.map((o) => o.op_id)).toEqual(['b-1', 'b-2', 'b-3', 'b-4']);

    const withAudit: OutboxOperation[] = [
      { op_id: 'c-1', seq: 1, action: 'ABRIR_O_AGREGAR_ORDEN', orden_id: 'ord-aud' },
      { op_id: 'c-2', seq: 2, action: 'ACTUALIZAR_NOTA_ORDEN', orden_id: 'ord-aud' },
      {
        op_id: 'c-3',
        seq: 3,
        action: 'ANULAR_ORDEN_COMPLETA',
        orden_id: 'ord-aud',
        modo_autorizacion: 'CAJA_CON_AUDITORIA',
      },
    ];
    const preservedAudit = compactAndPrioritizeOutboxOps(withAudit);
    expect(preservedAudit.autoAckOpIds).toEqual([]);
    expect(preservedAudit.compactedOps.map((o) => o.op_id)).toEqual(['c-1', 'c-2', 'c-3']);
  });

  it('3. Priorización causal: ABRIR_TURNO_CAJA(S2) se adelanta delante de ventas de S2 sin cruzar CIERRE_PARCIAL_TURNO(S1); CREAR_CLIENTE_POS y CREAR_INSUMO_RAPIDO_POS delante de dependientes', () => {
    const ops: OutboxOperation[] = [
      { op_id: 'close-s1', seq: 10, action: 'CIERRE_PARCIAL_TURNO', sesion_id: 'S1' },
      { op_id: 'sale-s2-cli', seq: 20, action: 'FACTURAR_ORDEN', orden_id: 'ord-20', sesion_caja_id: 'S2', cliente_id: 'cli-new' },
      { op_id: 'egreso-ins', seq: 30, action: 'MOVIMIENTO_EFECTIVO_CAJA', sesion_id: 'S2', items_detalle: [{ insumo_id: 'ins-new', cantidad: 1 }] },
      { op_id: 'create-cli', seq: 150, action: 'CREAR_CLIENTE_POS', id: 'cli-new' },
      { op_id: 'create-ins', seq: 160, action: 'CREAR_INSUMO_RAPIDO_POS', id: 'ins-new' },
      { op_id: 'open-s2', seq: 166, action: 'ABRIR_TURNO_CAJA', sesion_id: 'S2' },
    ];

    const res = compactAndPrioritizeOutboxOps(ops);
    const ids = res.compactedOps.map((o) => o.op_id);
    expect(ids.indexOf('close-s1')).toBe(0);
    expect(ids.indexOf('open-s2')).toBeLessThan(ids.indexOf('sale-s2-cli'));
    expect(ids.indexOf('open-s2')).toBeGreaterThan(ids.indexOf('close-s1'));
    expect(ids.indexOf('create-cli')).toBeLessThan(ids.indexOf('sale-s2-cli'));
    expect(ids.indexOf('create-ins')).toBeLessThan(ids.indexOf('egreso-ins'));
  });

  it('4. Contratos: timeoutMs 25000ms en posApiClient, chunkSize default 6, BATCH_TIME_BUDGET_MS 4500ms + partialBatch en route.ts, pausa de polling en PosAppShell.tsx', () => {
    // chunkSize default = 6
    const manyOps: OutboxOperation[] = Array.from({ length: 10 }, (_, idx) => ({
      op_id: `op-${idx + 1}`,
      seq: idx + 1,
      action: 'ABRIR_O_AGREGAR_ORDEN',
      orden_id: `ord-${idx + 1}`,
    }));
    const chunk = prepareDeterministicOutboxChunk(manyOps, new Map(), {}, Date.now());
    expect(chunk.readyOps).toHaveLength(6);

    // Timeout default 25000ms en lib/posApiClient.ts
    const apiClientSrc = readRepoFile('lib/posApiClient.ts');
    expect(apiClientSrc).toMatch(/if \(body\.includes\('"SYNC_OUTBOX_BATCH"'\)\) return 25000;/);

    // Time-budget 4500ms y partialBatch en app/api/pos/route.ts
    const routeSrc = readRepoFile('app/api/pos/route.ts');
    expect(routeSrc).toContain('BATCH_TIME_BUDGET_MS');
    expect(routeSrc).toContain('4500');
    expect(routeSrc).toContain('processedCount > 0 && Date.now() - batchStartedAtMs >= BATCH_TIME_BUDGET_MS');
    expect(routeSrc).toContain('partialBatch: budgetStopped');
    expect(routeSrc).toContain('deferredCount:');

    // chunkSize = 6, timeoutMs: 25000, ACK incremental, compactAndPrioritizeOutboxOps y pausa de polling en PosAppShell.tsx
    const shellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    expect(shellSrc).toContain('compactAndPrioritizeOutboxOps');
    expect(shellSrc).toContain('const chunkSize = 6;');
    expect(shellSrc).toContain('timeoutMs: 25000');
    expect(shellSrc).toContain('partialBatch');
    const guardMatches = shellSrc.match(
      /syncBidirectionalInFlightRef\.current \|\| Boolean\(syncPromiseRef\.current\)/g
    );
    expect((guardMatches || []).length).toBeGreaterThanOrEqual(4);
  });
});

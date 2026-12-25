import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CANONICAL_POS_ACTIONS } from '@/lib/posLanRouting';
import { COMANDERO_FORBIDDEN_ACTIONS, isComanderoActionAllowed } from '@/lib/posMultiTerminal';
import {
  compactAndPrioritizeOutboxOps,
  extractOutboxBlockingKeys,
  extractOutboxDependencyKeys,
  remapOutboxOperationPayload,
} from '@/lib/posOutboxSyncEngine';

describe('WP-SPLIT-02: FACTURAR_SUBCUENTA_ORDEN routing, outbox & route.ts safeguards', () => {
  it('registers FACTURAR_SUBCUENTA_ORDEN in CANONICAL_POS_ACTIONS and blocks it for comanderos', () => {
    expect(CANONICAL_POS_ACTIONS.has('FACTURAR_SUBCUENTA_ORDEN')).toBe(true);
    expect(COMANDERO_FORBIDDEN_ACTIONS.has('FACTURAR_SUBCUENTA_ORDEN')).toBe(true);

    const check = isComanderoActionAllowed('FACTURAR_SUBCUENTA_ORDEN', true);
    expect(check.allowed).toBe(false);
  });

  it('tracks causal dependencies and blocking keys for both orden_origen_id and sub_orden_id', () => {
    const splitOp = {
      op_id: 'op-split-1',
      action: 'FACTURAR_SUBCUENTA_ORDEN',
      orden_origen_id: 'ord-parent-1',
      sub_orden_id: 'ord-child-1',
      sesion_caja_id: 'ses-1',
      selections: [{ item_id: 'item-a', cantidad: 1, new_item_id: 'item-a-sub' }],
    };

    const depKeys = extractOutboxDependencyKeys(splitOp);
    expect(depKeys).toContain('orden:ord-parent-1');
    expect(depKeys).toContain('orden:ord-child-1');
    expect(depKeys).toContain('sesion:ses-1');

    const blockKeys = extractOutboxBlockingKeys(splitOp);
    expect(blockKeys).toContain('orden:ord-parent-1');
    expect(blockKeys).toContain('orden:ord-child-1');
    expect(blockKeys).not.toContain('sesion:ses-1');
  });

  it('remaps orden_origen_id, sub_orden_id, and selections[].item_id/new_item_id without mutating original', () => {
    const rawOp = {
      op_id: 'op-split-2',
      action: 'FACTURAR_SUBCUENTA_ORDEN',
      orden_origen_id: 'tmp-parent',
      sub_orden_id: 'tmp-child',
      selections: [
        { item_id: 'tmp-it-1', cantidad: 1, new_item_id: 'tmp-new-1' },
        { item_id: 'real-it-2', cantidad: 1 },
      ],
    };

    const remapped = remapOutboxOperationPayload(rawOp, {
      'tmp-parent': 'uuid-parent-real',
      'tmp-child': 'uuid-child-real',
      'tmp-it-1': 'uuid-it-1-real',
      'tmp-new-1': 'uuid-new-1-real',
    });

    expect(remapped.orden_origen_id).toBe('uuid-parent-real');
    expect(remapped.sub_orden_id).toBe('uuid-child-real');
    expect(remapped.selections).toEqual([
      { item_id: 'uuid-it-1-real', cantidad: 1, new_item_id: 'uuid-new-1-real' },
      { item_id: 'real-it-2', cantidad: 1 },
    ]);
    // Inmutabilidad
    expect(rawOp.orden_origen_id).toBe('tmp-parent');
    expect(rawOp.sub_orden_id).toBe('tmp-child');
    expect(rawOp.selections[0].item_id).toBe('tmp-it-1');
  });

  it('treats FACTURAR_SUBCUENTA_ORDEN as a barrier for coalescing ACTUALIZAR_ITEM_GRUPO_ORDEN on parent', () => {
    const { compactedOps, autoAckOpIds } = compactAndPrioritizeOutboxOps([
      {
        op_id: 'op-1',
        seq: 1,
        action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN',
        orden_id: 'ord-parent-1',
        group_instance_id: 'grp-1',
      },
      {
        op_id: 'op-2',
        seq: 2,
        action: 'FACTURAR_SUBCUENTA_ORDEN',
        orden_origen_id: 'ord-parent-1',
        sub_orden_id: 'ord-child-1',
        selections: [{ item_id: 'it-1', cantidad: 1 }],
      },
      {
        op_id: 'op-3',
        seq: 3,
        action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN',
        orden_id: 'ord-parent-1',
        group_instance_id: 'grp-1',
      },
    ]);

    expect(autoAckOpIds).toEqual([]);
    expect(compactedOps.map((o) => o.op_id)).toEqual(['op-1', 'op-2', 'op-3']);
  });

  it('verifies structural safeguards in app/api/pos/route.ts', () => {
    const routePath = path.resolve(process.cwd(), 'app/api/pos/route.ts');
    const source = fs.readFileSync(routePath, 'utf8');

    // Handler exists and checks idempotency
    expect(source).toContain("if (action === 'FACTURAR_SUBCUENTA_ORDEN')");
    expect(source).toContain('alreadyInvoiced: true');

    // Trampa A: mesa_numero: null before rpc_facturar_orden
    const handlerStart = source.indexOf("if (action === 'FACTURAR_SUBCUENTA_ORDEN')");
    const handlerEnd = source.indexOf("// 8. Cierre Parcial o Cierre Total", handlerStart);
    const handlerSlice = source.slice(handlerStart, handlerEnd);
    expect(handlerSlice).toContain("rpc_abrir_o_agregar_orden");
    expect(handlerSlice).toContain('mesa_numero: null');
    expect(handlerSlice).toContain("rpc_facturar_orden");

    // Trampa B: estado_cocina: 'ENTREGADO' and buildSplitChildObservaciones
    expect(handlerSlice).toContain("estado_cocina: 'ENTREGADO'");
    expect(handlerSlice).toContain('buildSplitChildObservaciones(ordenOrigenId, notaUsuario)');

    // SYNC_OUTBOX_BATCH does not overwrite idMap[rawOp.orden_origen_id]
    expect(source).toContain("if (resolvedActionUpper === 'FACTURAR_SUBCUENTA_ORDEN')");
    expect(source).toContain('idMap[rawOp.sub_orden_id] = newOrdId');
    expect(source).not.toContain('idMap[rawOp.orden_origen_id] = newOrdId');

    // Zero new non-HTTP exports
    const exportMatches = source
      .split('\n')
      .filter((line) => line.startsWith('export '));
    expect(exportMatches).toEqual([
      "export const dynamic = 'force-dynamic';",
      'export const revalidate = 0;',
      'export async function GET(request: Request) {',
      'export async function POST(request: NextRequest) {',
    ]);
  });

  it('verifies zero next/* imports in modified lib/* modules', () => {
    for (const rel of [
      'lib/posLanRouting.ts',
      'lib/posMultiTerminal.ts',
      'lib/posOutboxSyncEngine.ts',
    ]) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(/from\s+['"]next\//);
    }
  });
});

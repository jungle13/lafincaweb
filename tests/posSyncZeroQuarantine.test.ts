import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePendingGroupItemForUpdate } from '@/lib/posMultiTerminal';

const ROOT = process.cwd();

function createMockSupabase(rows: Array<Record<string, unknown>>) {
  return {
    from() {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const chain = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => String(r[col] ?? '') === String(val ?? ''));
          return chain;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => String(r[col] ?? '') !== String(val ?? ''));
          return chain;
        },
        async maybeSingle() {
          const match = rows.find((r) => filters.every((fn) => fn(r))) || null;
          return { data: match, error: null };
        },
        then(resolve: (v: { data: Array<Record<string, unknown>>; error: null }) => unknown) {
          const matched = rows.filter((r) => filters.every((fn) => fn(r)));
          return Promise.resolve(resolve({ data: matched, error: null }));
        },
      };
      return chain;
    },
  };
}

describe('WP-AUTO-02 — Zero-Quarantine y Autonomía Cierre X/Z', () => {
  const ordenId = '11111111-1111-4111-8111-111111111111';
  const itemId = '22222222-2222-4222-8222-222222222222';
  const groupInstId = 'grp-inst-001';

  it('resolvePendingGroupItemForUpdate retorna ok: true si el ítem está PENDIENTE', async () => {
    const sb = createMockSupabase([
      {
        id: itemId,
        orden_id: ordenId,
        estado_comanda: 'PENDIENTE',
        componentes_compuesto: [{ grupo: '__GROUP_META__', group_instance_id: groupInstId }],
      },
    ]);
    const res = await resolvePendingGroupItemForUpdate(sb, ordenId, itemId, groupInstId);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.item.id).toBe(itemId);
    }
  });

  it('resolvePendingGroupItemForUpdate identifica existingNonPendingState COMANDADO / ENTREGADO / ANULADO sin romper el 403 interactivo', async () => {
    for (const state of ['COMANDADO', 'ENTREGADO', 'ANULADO'] as const) {
      const sb = createMockSupabase([
        {
          id: itemId,
          orden_id: ordenId,
          estado_comanda: state,
          componentes_compuesto: [{ grupo: '__GROUP_META__', group_instance_id: groupInstId }],
        },
      ]);

      const byId = await resolvePendingGroupItemForUpdate(sb, ordenId, itemId, null);
      expect(byId.ok).toBe(false);
      if (!byId.ok) {
        expect(byId.status).toBe(403);
        expect(byId.existingNonPendingState).toBe(state);
      }

      const byGroup = await resolvePendingGroupItemForUpdate(sb, ordenId, null, groupInstId);
      expect(byGroup.ok).toBe(false);
      if (!byGroup.ok) {
        expect(byGroup.status).toBe(403);
        expect(byGroup.existingNonPendingState).toBe(state);
      }
    }

    const sbEmpty = createMockSupabase([]);
    const missing = await resolvePendingGroupItemForUpdate(sbEmpty, ordenId, itemId, groupInstId);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.status).toBe(404);
      expect(missing.existingNonPendingState).toBeUndefined();
    }
  });

  it('app/api/pos/route.ts cumple los contratos de idempotencia global, crédito contingencia y sesiones reconciliadas', () => {
    const routeSrc = readFileSync(join(ROOT, 'app/api/pos/route.ts'), 'utf8');

    // 1. fromOutboxBatchGlobal antes de if (isComanderoReq)
    const idxOutboxGlobal = routeSrc.indexOf('const fromOutboxBatchGlobal = body.__from_outbox_batch === true;');
    const idxComanderoGuard = routeSrc.indexOf('if (isComanderoReq) {');
    expect(idxOutboxGlobal).toBeGreaterThan(-1);
    expect(idxComanderoGuard).toBeGreaterThan(-1);
    expect(idxOutboxGlobal).toBeLessThan(idxComanderoGuard);

    // 2. isFinalizedOrderState ampliado con FACTURADA, ANULADA, DEVUELTA, CERRADA
    expect(routeSrc).toMatch(/st === 'FACTURADA' \|\| st === 'ANULADA' \|\| st === 'DEVUELTA' \|\| st === 'CERRADA'/);

    // 3. Guardia global temprana sobre OUTBOX_ORDER_MUTATION_ACTIONS
    expect(routeSrc).toContain('OUTBOX_ORDER_MUTATION_ACTIONS.has(action)');
    for (const act of [
      'ABRIR_O_AGREGAR_ORDEN',
      'ACTUALIZAR_ITEM_GRUPO_ORDEN',
      'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      'ACTUALIZAR_NOTA_ITEM',
      'ACTUALIZAR_NOTA_ORDEN',
      'ANULAR_ITEM_ORDEN',
      'ENVIAR_COMANDA',
      'IMPRIMIR_PRECUENTA',
      'CAMBIAR_CANAL_ORDEN',
      'ASIGNAR_MESERO_ORDEN',
      'ASIGNAR_CLIENTE_ORDEN',
      'ASIGNAR_DOMICILIARIO_ORDEN',
      'ACTUALIZAR_DATOS_DOMICILIO',
      'ACTUALIZAR_ESTADO_DOMICILIO',
      'DESPACHAR_DOMICILIO_CONTRAENTREGA',
      'REGISTRAR_PAGO_PARCIAL',
      'ELIMINAR_PAGO_PARCIAL',
      'ACTUALIZAR_ESTADO_COCINA',
      'APLICAR_RECARGO_MENU_DIA',
      'CONVERTIR_O_REVERTIR_GRUPO',
      'FACTURAR_ORDEN',
      'ANULAR_ORDEN_COMPLETA',
    ]) {
      expect(routeSrc).toContain(`'${act}'`);
    }

    // 4. Rescate ampliado en ABRIR_O_AGREGAR_ORDEN
    expect(routeSrc).toContain('/cerrada|facturada|anulada|devuelta/i.test(msg)');

    // 5. Eliminación del bloque duplicado ACTUALIZAR_ITEM_GRUPO_ORDEN
    const matches = routeSrc.match(/if \(action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN'\)/g) || [];
    expect(matches.length).toBe(1);

    // 6. FACTURAR_ORDEN ignora ORDER_LOCKED_BY_OTHER_CAJA solo en outbox y preserva CREDIT_REGISTERED_CLIENT_REQUIRED en vivo
    expect(routeSrc).toContain("fromOutboxBatchGlobal && lockStatus.code === 'ORDER_LOCKED_BY_OTHER_CAJA'");
    expect(routeSrc).toContain('async function resolveOrCreateContingencyCreditClient(');
    expect(routeSrc).toContain("etiqueta: 'CONTINGENCIA_OFFLINE'");
    expect(routeSrc).toContain("code: 'CREDIT_REGISTERED_CLIENT_REQUIRED'");

    // 7. Reconciliación de sesion_caja_id e idempotencia alreadyClosed en cortes X/Z
    expect(routeSrc).toContain('async function ensureOutboxSessionReconciled(');
    expect(routeSrc).toContain('alreadyClosed: true');
    expect(routeSrc).toContain("existingEstado === 'CERRADA_PARCIAL'");
    expect(routeSrc).toContain("estado: 'CERRADA_TOTAL'");
  });

  it('PosAppShell.tsx implementa auto-requeue único y fast-path local 0ms en cierre y apertura de turno', () => {
    const shellSrc = readFileSync(join(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');

    expect(shellSrc).toContain("eliana_autoheal_quarantine_v1");
    expect(shellSrc).toContain('await lanRetryQuarantinedOps(cur.effectiveLanHost);');
    expect(shellSrc).toContain('const isLocalShift =');
    expect(shellSrc).toContain('const isLocalCierre =');
    expect(shellSrc).toContain("applyPosPayload(freshLan, Date.now(), { persistSnapshot: true, scope: 'lan' });");
  });

  it('lib/posMultiTerminal.ts y components/pos/PosAppShell.tsx no importan next/*', () => {
    const multiSrc = readFileSync(join(ROOT, 'lib/posMultiTerminal.ts'), 'utf8');
    const shellSrc = readFileSync(join(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');
    expect(multiSrc).not.toMatch(/from\s+['"]next\//);
    expect(shellSrc).not.toMatch(/from\s+['"]next\//);
  });
});

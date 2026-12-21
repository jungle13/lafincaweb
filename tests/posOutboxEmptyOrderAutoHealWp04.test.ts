import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const readSource = (relPath: string) =>
  fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('WP-AUTO-04 — Clasificación P0001, auto-reconciliación FACTURAR_ORDEN y backoff/anti-parpadeo', () => {
  const routeSrc = readSource('app/api/pos/route.ts');
  const shellSrc = readSource('components/pos/PosAppShell.tsx');

  describe('app/api/pos/route.ts', () => {
    it('clasifica P0001 y errores de orden sin artículos activos como HTTP 422 (nunca 500)', () => {
      expect(routeSrc).toContain('function isEmptyActiveItemsError');
      expect(routeSrc).toContain('function isPostgresBusinessValidationError');
      expect(routeSrc).toContain("code === 'P0001'");
      expect(routeSrc).toContain('no tiene artículos activos para facturar');

      // Catch global devuelve 422 ante errores de validación de negocio PostgreSQL
      const globalCatchIdx = routeSrc.lastIndexOf('logger.error(\'post_pos_failed\'');
      expect(globalCatchIdx).toBeGreaterThan(-1);
      const beforeGlobalCatch = routeSrc.slice(globalCatchIdx - 420, globalCatchIdx);
      expect(beforeGlobalCatch).toContain('isPostgresBusinessValidationError(err)');
      expect(beforeGlobalCatch).toContain('status: 422');
    });

    it('auto-reconcilia FACTURAR_ORDEN solo con fromOutboxBatchGlobal === true', () => {
      expect(routeSrc).toContain('if (fromOutboxBatchGlobal && emptyOrderErr)');
      expect(routeSrc).toContain("eq('idempotency_key', idempKey)");
      expect(routeSrc).toContain('[REF-OFFLINE: ${consecOffline}]');
      expect(routeSrc).toContain('alreadyInvoiced: true');
      expect(routeSrc).toContain('alreadySynced: true');

      // Reconstrucción desde pagos_detalle[].items_pagados (o body.items)
      expect(routeSrc).toContain('pago?.items_pagados');
      expect(routeSrc).toContain('body.items');
      expect(routeSrc).toContain('Math.round(subtotal / cantidad)');
      expect(routeSrc).toContain("estado_comanda: 'COMANDADO'");
      expect(routeSrc).toContain("from('productos_venta')");
      expect(routeSrc).toContain('await recalcularTotalesOrden(String(ordRow.id))');
      expect(routeSrc).toContain("supabase.rpc('rpc_facturar_orden', rpcFacturarArgs)");
    });

    it('responde 422 ORDER_EMPTY_NO_ACTIVE_ITEMS si no hay ítems reconstruibles o falla el reintento', () => {
      expect(routeSrc).toContain("code: 'ORDER_EMPTY_NO_ACTIVE_ITEMS'");
      expect(routeSrc).toContain('{ status: 422 }');
    });
  });

  describe('components/pos/PosAppShell.tsx', () => {
    it('no contiene imports de next/*', () => {
      expect(shellSrc).not.toMatch(/from\s+['"]next\//);
    });

    it('aplica backoff obligatorio para 4xx (5s→15s→30s, cuarentena a los 3) y 5xx (10s→30s→60s→300s)', () => {
      expect(shellSrc).toContain('const fourXxScheduleMs = [5000, 15000, 30000];');
      expect(shellSrc).toContain('if (nextTries >= 3)');
      expect(shellSrc).toContain('lanQuarantinePendingOp(cur.effectiveLanHost');
      expect(shellSrc).toContain('const fiveXxScheduleMs = [10000, 30000, 60000, 300000];');
      expect(shellSrc).toContain('failedLanOpRetriesRef.current.set(opId,');
    });

    it('no activa setSyncingProgress antes de verificar preparedOps.length > 0', () => {
      const checkIdx = shellSrc.indexOf('if (preparedOps.length === 0)');
      const startProgressIdx = shellSrc.indexOf(
        'setSyncingProgress({ current: Math.min(totalOps, processed), total: totalOps });'
      );
      expect(checkIdx).toBeGreaterThan(-1);
      expect(startProgressIdx).toBeGreaterThan(checkIdx);

      const beforeCheck = shellSrc.slice(checkIdx - 400, checkIdx);
      expect(beforeCheck).not.toContain('setSyncingProgress(');
    });

    it('aplica retardo suave (>= 500ms) para el estado visual SYNCING evitando parpadeo', () => {
      expect(shellSrc).toContain('const [showSyncingBadge, setShowSyncingBadge] = useState(false);');
      expect(shellSrc).toContain('isActivelySyncing: showSyncingBadge');
      const match = shellSrc.match(/setTimeout\(\(\)\s*=>\s*\{\s*setShowSyncingBadge\(true\);\s*\},\s*(\d+)\)/);
      expect(match).not.toBeNull();
      const delayMs = Number(match?.[1] || 0);
      expect(delayMs).toBeGreaterThanOrEqual(500);
    });
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function listFilesRecursive(dirRel: string, exts: string[]): string[] {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(rel, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(rel);
    }
  }
  return results;
}

describe('WP-SPLIT-03: Orquestación UI de cobro dividido independiente', () => {
  it('1. usePosOrderMutations construye FACTURAR_SUBCUENTA_ORDEN con propina/descuento 0, imprime solo la subcuenta y mantiene O_parent abierta', () => {
    const src = readRepoFile('hooks/pos/usePosOrderMutations.ts');

    // Función exportada y conectada
    expect(src).toContain('executeConfirmarCobroSubcuenta');
    expect(src).toContain('handleConfirmarCobroSubcuenta');
    expect(src).toContain("executePosAction('FACTURAR_SUBCUENTA_ORDEN'");

    // Extraer el cuerpo de executeConfirmarCobroSubcuenta
    const startIdx = src.indexOf('const executeConfirmarCobroSubcuenta = useCallback(');
    const endIdx = src.indexOf('const handleConfirmarCobroSubcuenta = useCallback(');
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    const fnBody = src.slice(startIdx, endIdx);

    // Payload exige propina: 0 y descuento: 0
    expect(fnBody).toMatch(/propina:\s*0/);
    expect(fnBody).toMatch(/descuento:\s*0/);
    expect(fnBody).toContain('orden_origen_id: resolvedParentId');
    expect(fnBody).toContain('sub_orden_id: subOrdenId');
    expect(fnBody).toContain('new_item_id: generatePosUuid()');
    expect(fnBody).toContain('applyLocalSplitToParentAndCreateChild');

    // Tirilla térmica / PDF independiente solo con los items de la subcuenta
    expect(fnBody).toContain('enqueueThermalPrintJob');
    expect(fnBody).toContain('safePrintTicket(ticketData)');
    expect(fnBody).toContain('childTicketItems.map');
    expect(fnBody).toContain('costoDomicilio: 0');
    expect(fnBody).toContain('stripSplitParentTag');

    // NO cierra modal, NO limpia ordenActivaId y NO libera mesas
    expect(fnBody).not.toContain('setShowCobroModal(false)');
    expect(fnBody).not.toContain('setOrdenActivaId(null)');
    expect(fnBody).not.toContain('activeOrdenIdSyncRef.current = null');
    expect(fnBody).not.toContain('setMesas(');

    // Registra intentStoreRef y crédito si pago_credito > 0
    expect(fnBody).toContain('recordPendingCreatedOrder(finalChild)');
    expect(fnBody).toContain('recordOrderPatch(parentOrderId');
    expect(fnBody).toContain('onCreditOrderInvoiced?.(');

    // Retorna booleano explícito
    expect(fnBody).toContain('return true;');
    expect(fnBody).toContain('return false;');

    // Liquidación final sobre O_parent también fuerza propina: 0 y descuento: 0
    const finalStart = src.indexOf('const executeConfirmarCobro = useCallback(');
    expect(finalStart).toBeGreaterThan(-1);
    const finalBody = src.slice(finalStart, startIdx);
    expect(finalBody).toContain("executePosAction('FACTURAR_ORDEN'");
    expect(finalBody).toMatch(/propina:\s*0/);
    expect(finalBody).toMatch(/descuento:\s*0/);
    expect(finalBody).toContain('stripSplitParentTag(ordenActiva.observaciones)');
  });

  it('2. PosAppShell calcula subcuentasFacturadasActiva con extractSplitParentOrderId, conecta onConfirmarCobroSubcuenta y retira callbacks legacy', () => {
    const src = readRepoFile('components/pos/PosAppShell.tsx');

    expect(src).toContain('extractSplitParentOrderId');
    expect(src).toContain('const subcuentasFacturadasActiva = useMemo');
    expect(src).toContain("o.estado === 'FACTURADA'");
    expect(src).toContain('extractSplitParentOrderId(o.observaciones) === activeParentId');

    expect(src).toContain('subcuentasFacturadas={subcuentasFacturadasActiva}');
    expect(src).toContain('onConfirmarCobroSubcuenta=');
    expect(src).toContain('handleConfirmarCobroSubcuenta');

    // Sin referencias legacy en PosAppShell
    expect(src).not.toContain('onRegistrarPagoParcial');
    expect(src).not.toContain('onEliminarPagoParcial');
  });

  it('3. PosSalesHistoryView muestra badge Cuenta Dividida y oculta [SPLIT-PARENT:...] con stripSplitParentTag', () => {
    const src = readRepoFile('components/pos/PosSalesHistoryView.tsx');

    expect(src).toContain("from '@/lib/posSplitBillingEngine'");
    expect(src).toContain('extractSplitParentOrderId(o.observaciones)');
    expect(src).toContain('extractSplitParentOrderId(ordenActiva.observaciones)');
    expect(src).toContain('Cuenta Dividida');
    expect(src).toContain('stripSplitParentTag(ordenActiva.observaciones)');
    expect(src).toContain('stripSplitParentTag(c.observaciones)');
  });

  it('4. Cero imports next/* en hooks/pos/* y components/pos/*', () => {
    const files = [
      ...listFilesRecursive('hooks/pos', ['.ts', '.tsx']),
      ...listFilesRecursive('components/pos', ['.ts', '.tsx']),
    ];
    expect(files.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    const nextImportRegex = /from\s+['"]next(\/[^'"]*)?['"]|import\s*\(\s*['"]next(\/[^'"]*)?['"]\s*\)/;
    for (const rel of files) {
      const content = readRepoFile(rel);
      if (nextImportRegex.test(content)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});

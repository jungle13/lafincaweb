import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeComanderoActorFields } from '@/lib/comanderoLanClient';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('WP-APK-FIX-OWNERSHIP-AND-UI-01 — Actor identity normalization', () => {
  it('populates both cajero_nombre and mesero_nombre when only mesero_nombre is provided', () => {
    const out = normalizeComanderoActorFields({
      orden_id: 'ord-1',
      mesero_nombre: '  CAROLINA  ',
    });
    expect(out.cajero_nombre).toBe('CAROLINA');
    expect(out.mesero_nombre).toBe('CAROLINA');
    expect(out.orden_id).toBe('ord-1');
  });

  it('populates both cajero_nombre and mesero_nombre when only cajero_nombre is provided', () => {
    const out = normalizeComanderoActorFields({
      orden_id: 'ord-2',
      cajero_nombre: '  LUIS ',
    });
    expect(out.cajero_nombre).toBe('LUIS');
    expect(out.mesero_nombre).toBe('LUIS');
  });

  it('keeps payload unchanged when neither actor field is present', () => {
    const input = { orden_id: 'ord-3', solo_pendientes: true };
    expect(normalizeComanderoActorFields(input)).toEqual(input);
  });
});

describe('WP-APK-FIX-OWNERSHIP-AND-UI-01 — ComanderoMobileApp ownership & navigation invariants', () => {
  const src = readRepoFile('components/comandero/ComanderoMobileApp.tsx');

  it('defines buildWaiterActorPayload returning cajero_nombre, mesero_nombre and usuario', () => {
    expect(src).toContain('export function buildWaiterActorPayload(waiterName: string)');
    expect(src).toContain('cajero_nombre: clean,');
    expect(src).toContain('mesero_nombre: clean,');
    expect(src).toContain('usuario: clean,');
  });

  it('injects buildWaiterActorPayload into all Comandero mutations including Menú del Día', () => {
    const matches = src.match(/\.\.\.buildWaiterActorPayload\(/g) || [];
    // handleOpenMesa, handleCreateParaLlevar, addProductDirect (x2),
    // handleApplyMenuDiaSurcharge, handleAddGroupItems (x2),
    // handleUpdateGroupItem (x2), handleChangeQty (x2),
    // handleUpdateNote, handleUpdateOrderNote, handleRemoveItem,
    // handleSendComanda (x2) = 16 call sites
    expect(matches.length).toBeGreaterThanOrEqual(16);
    expect(src).toContain('APLICAR_RECARGO_MENU_DIA');
    expect(src).toContain('...atomic.payload,\n              ...buildWaiterActorPayload(waiterSnapshot),');
    expect(src).toContain('...atomic.payload,\n            ...buildWaiterActorPayload(waiterSnapshot),');
  });

  it('normalizes actor fields in sendComanderoOpSmart before sending to LAN or Cloud', () => {
    const lanSrc = readRepoFile('lib/comanderoLanClient.ts');
    expect(lanSrc).toContain('const normalizedPayload = normalizeComanderoActorFields(payload);');
    expect(lanSrc).toContain('...normalizedPayload,');
  });

  it('seals creado_por_usuario and origin terminal fields on optimistic open mesa / para llevar', () => {
    expect(src).toContain('creado_por_usuario: waiterSnapshot,');
    expect(src).toContain('comandera_origen_id: lanConfig.boundCajaId || null,');
    expect(src).toContain('creadoPorUsuario: waiterSnapshot,');
    expect(src).toContain('comanderaOrigenId: lanConfig.boundCajaId || null,');
  });

  it('handles showMyMovements first in Android backButton and clears explicitForeignPreviewOrderId', () => {
    const backIdx = src.indexOf("addListener('backButton'");
    expect(backIdx).toBeGreaterThan(-1);
    const backSlice = src.slice(backIdx, backIdx + 700);
    expect(backSlice).toContain('if (cur.showMyMovements)');
    expect(backSlice).toContain('setShowMyMovements(false);');
    expect(backSlice).toContain('setExplicitForeignPreviewOrderId(null);');

    const selectWaiterIdx = src.indexOf('onSelectWaiter={(w) => {');
    expect(selectWaiterIdx).toBeGreaterThan(-1);
    expect(src.slice(selectWaiterIdx, selectWaiterIdx + 260)).toContain(
      'setExplicitForeignPreviewOrderId(null);'
    );
  });

  it('renders Mis Ventas as fullscreen primary view and removes manual table state modal in APK', () => {
    expect(src).toContain('presentation="fullscreen"');
    expect(src).not.toContain('PosTableManualStateModal');
    expect(src).not.toContain('onManageManualTableState=');
  });

  it('contains zero next/* imports in Comandero components', () => {
    for (const rel of [
      'components/comandero/ComanderoMobileApp.tsx',
      'components/comandero/ComanderoTablesScreen.tsx',
      'components/comandero/ComanderoOrderScreen.tsx',
      'components/comandero/ComanderoMyMovementsModal.tsx',
      'lib/comanderoLanClient.ts',
    ]) {
      expect(readRepoFile(rel)).not.toMatch(/from\s+['"]next\//);
    }
  });
});

describe('WP-APK-FIX-OWNERSHIP-AND-UI-01 — UI Parity with COMANDERO_PC', () => {
  it('blocks manual state editing in ComanderoTablesScreen when onManageManualTableState is absent', () => {
    const tablesSrc = readRepoFile('components/comandero/ComanderoTablesScreen.tsx');
    expect(tablesSrc).toContain("Gestionado en Caja");
    expect(tablesSrc).toContain('{onManageManualTableState && (');
  });

  it('replaces destructive onSwitchWaiter button with informational badge and renames Prefactura to Precuenta', () => {
    const orderSrc = readRepoFile('components/comandero/ComanderoOrderScreen.tsx');
    expect(orderSrc).not.toContain('title="Cambiar de Mesero"');
    expect(orderSrc).toContain('title="Mesero titular"');
    expect(orderSrc).not.toContain('Prefactura');
    expect(orderSrc).toContain('Imprimir Precuenta');
    expect(orderSrc).toContain('<span>Precuenta</span>');
  });

  it('keeps presentation=modal default in ComanderoMyMovementsModal and implements fullscreen layout with scroll', () => {
    const modalSrc = readRepoFile('components/comandero/ComanderoMyMovementsModal.tsx');
    expect(modalSrc).toContain("presentation?: 'modal' | 'fullscreen';");
    expect(modalSrc).toContain("presentation = 'modal',");
    expect(modalSrc).toContain('w-full h-dvh-safe flex flex-col overflow-hidden safe-area-pb');
    expect(modalSrc).toContain('aria-label="Volver a mesas"');
    expect(modalSrc).toContain('<ArrowLeft className="w-4 h-4" />');
    expect(modalSrc).toContain('flex-1 min-h-0 overflow-y-auto');
  });
});

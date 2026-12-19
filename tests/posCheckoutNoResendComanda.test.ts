import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

describe('WP-01: Blindaje anti-reenvío de comandas al cobrar y cola de impresión', () => {
  it('PosCheckoutModal no intercepta handlePrimaryRightAction para enviar comanda y muestra alerta no bloqueante', () => {
    const src = readRepoFile('components/pos/PosCheckoutModal.tsx');
    const start = src.indexOf('const handlePrimaryRightAction = useCallback');
    const end = src.indexOf('// Navegación con flechas', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const handlerBlock = src.slice(start, end);

    expect(handlerBlock).not.toContain('onRequestSendComandaBeforePay');
    expect(handlerBlock).not.toContain('hasPendingKitchenItems');

    expect(src).toContain('sin comandar en cocina.');
    expect(src).toContain('Enviar pendientes a cocina');
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('PosAppShell filtra comandados por doesOrderItemRequireComanda antes de imprimir cocina', () => {
    const src = readRepoFile('components/pos/PosAppShell.tsx');
    expect(src).toContain('comandadosRaw.filter(doesOrderItemRequireComanda)');
    expect(src).toContain('if (comandadosFiltrados.length === 0)');
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('app/api/pos/route.ts reclama impresiones solo con claim_print=1 y usa estado IMPRESO', () => {
    const src = readRepoFile('app/api/pos/route.ts');
    expect(src).not.toContain("cajaNombre.toUpperCase().includes('PRINCIPAL')");
    expect(src).toContain("update({ estado: 'IMPRESO' })");
    expect(src).not.toContain("update({ estado: 'IMPRESA' })");
  });

  it('app/api/pos/comandero-bridge/route.ts delega ENVIAR_COMANDA a rpc_pos_enviar_comanda', () => {
    const src = readRepoFile('app/api/pos/comandero-bridge/route.ts');
    const start = src.indexOf("if (action === 'ENVIAR_COMANDA')");
    const end = src.indexOf("if (action === 'AVANZAR_KDS_COCINA')", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = src.slice(start, end);
    expect(block).toContain("supabase.rpc('rpc_pos_enviar_comanda'");
  });

  it('Migración WP-01 blinda rpc_pos_enviar_comanda, rpc_facturar_orden y rpc_reclamar_impresiones_pendientes', () => {
    const sql = readRepoFile('supabase/migrations/20261219100000_wp01_comandas_cobro_y_cola_impresion.sql');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rpc_pos_enviar_comanda');
    expect(sql).toContain("UPPER(BTRIM(COALESCE(comp->>'grupo', ''))) = 'MENU_ROL'");
    expect(sql).toContain("UPPER(BTRIM(COALESCE(comp->>'opcion', ''))) = 'LLEVAR'");
    expect(sql).toContain("COALESCE(comp->>'grupo', '') <> '__GROUP_META__'");
    expect(sql).toContain("NULLIF(comp->>'producto_ref_id', '')");
    expect(sql).toContain("SET estado_comanda = 'ENTREGADO'");
    expect(sql).toContain("AND created_at >= NOW() - INTERVAL '2 hours'");
    expect(sql).toContain("AND fecha = (NOW() AT TIME ZONE 'America/Bogota')::DATE");
  });
});

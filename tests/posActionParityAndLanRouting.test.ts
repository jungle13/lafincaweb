import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_POS_ACTIONS,
  CLOUD_ONLY_CATALOG_ADMIN_ACTIONS,
  EPHEMERAL_NO_OUTBOX_ACTIONS,
  normalizePosActionAlias,
  resolveTerminalBusStrategy,
} from '@/lib/posLanRouting';

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

describe('WP-PAR-01 — lib/posLanRouting.ts', () => {
  it('normaliza los 6 alias retrocompatibles de acciones POS', () => {
    expect(normalizePosActionAlias('ELIMINAR_ITEM_PENDIENTE')).toBe('ANULAR_ITEM_ORDEN');
    expect(normalizePosActionAlias('ACTUALIZAR_CANTIDAD')).toBe('ACTUALIZAR_ITEM_PRECIO_CANTIDAD');
    expect(normalizePosActionAlias('AVANZAR_KDS_COCINA')).toBe('ACTUALIZAR_ESTADO_COCINA');
    expect(normalizePosActionAlias('MARCAR_IMPRESION_REMOTA')).toBe('CONFIRMAR_IMPRESION_REMOTA');
    expect(normalizePosActionAlias('ANULAR_ORDEN')).toBe('ANULAR_ORDEN_COMPLETA');
    expect(normalizePosActionAlias('ESTADO_MANUAL_MESA')).toBe('CAMBIAR_ESTADO_MANUAL_MESA');
  });

  it('mantiene conjuntos canónicos, efímeros y cloud-only bien definidos', () => {
    expect(CANONICAL_POS_ACTIONS.has('ACTUALIZAR_ESTADO_DOMICILIO')).toBe(true);
    expect(CANONICAL_POS_ACTIONS.has('FACTURAR_ORDEN')).toBe(true);
    expect(CANONICAL_POS_ACTIONS.has('ACTUALIZAR_ESTADO_COCINA')).toBe(true);
    expect(CANONICAL_POS_ACTIONS.has('CERRAR_TURNO_CAJA')).toBe(true);
    expect(CANONICAL_POS_ACTIONS.has('REABRIR_JORNADA_ADMIN')).toBe(true);

    expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('PROBAR_IMPRESION_TERMINAL')).toBe(true);
    expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('ENCOLAR_IMPRESION_COMANDA')).toBe(true);
    expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('CONFIRMAR_IMPRESION_REMOTA')).toBe(true);
    expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('MARCAR_IMPRESION_REMOTA')).toBe(true);

    expect(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has('GUARDAR_PRODUCTO_POS')).toBe(true);
    expect(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has('CREAR_INSUMO_RAPIDO_POS')).toBe(true);
    expect(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has('TOMAR_PEDIDO_CRM_EN_CAJA')).toBe(true);
  });

  it('enruta LAN-First en AUXILIAR/COMANDERO aun con isCloudOnline === true', () => {
    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: true,
        lanHostReachable: true,
        isCloudOnline: true,
        action: 'ABRIR_O_AGREGAR_ORDEN',
      })
    ).toBe('LAN_PRIMARY_4545');

    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: true,
        lanHostReachable: true,
        isCloudOnline: true,
        action: 'FACTURAR_ORDEN',
      })
    ).toBe('LAN_PRIMARY_4545');
  });

  it('enruta Cloud directo para CLOUD_ONLY_CATALOG_ADMIN_ACTIONS o si :4545 cae', () => {
    for (const adminAction of Array.from(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS)) {
      expect(
        resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst: true,
          lanHostReachable: true,
          isCloudOnline: true,
          action: adminAction,
        })
      ).toBe('CLOUD_DIRECT');
    }

    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: true,
        lanHostReachable: false,
        isCloudOnline: true,
        action: 'ENVIAR_COMANDA',
      })
    ).toBe('CLOUD_DIRECT');

    expect(
      resolveTerminalBusStrategy({
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        isCloudOnline: false,
        action: 'ENVIAR_COMANDA',
      })
    ).toBe('LOCAL_OFFLINE_QUEUE');
  });
});

describe('WP-PAR-01 — Contratos estáticos de paridad y cero imports prohibidos', () => {
  it('lib/posLanRouting.ts no importa React ni next/*', () => {
    const src = readRepoFile('lib/posLanRouting.ts');
    expect(src).not.toMatch(/from\s+['"]react['"]/);
    expect(src).not.toMatch(/from\s+['"]next(\/[^'"]*)?['"]/);
  });

  it('app/api/pos/route.ts normaliza alias, soporta ACTUALIZAR_ESTADO_DOMICILIO, merge_and_remove_item_id y { id } singular', () => {
    const src = readRepoFile('app/api/pos/route.ts');
    expect(src).toContain('normalizePosActionAlias');
    expect(src).toContain('PROBAR_IMPRESION_TERMINAL');
    expect(src).toContain('ignoredOutboxAction: true');
    expect(src).toContain("if (action === 'ACTUALIZAR_ESTADO_DOMICILIO')");
    expect(src).toContain('syncCrmOrderLifecycle');
    expect(src).toContain('merge_and_remove_item_id');
    expect(src).toContain("typeof body.id === 'string'");

    // Cero exports no-HTTP en route.ts
    const nonHttpExports = Array.from(
      src.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_]+)/gm)
    )
      .map((m) => m[1])
      .filter((name) => !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'dynamic', 'runtime', 'maxDuration', 'revalidate'].includes(name));
    expect(nonHttpExports).toEqual([]);
  });

  it('app/api/pos/comandero-bridge/route.ts incluye APLICAR_RECARGO_MENU_DIA, ACTUALIZAR_ESTADO_COCINA, p_nota_general y merge_and_remove_item_id', () => {
    const src = readRepoFile('app/api/pos/comandero-bridge/route.ts');
    expect(src).toContain("if (action === 'APLICAR_RECARGO_MENU_DIA')");
    expect(src).toContain("rawAction === 'ACTUALIZAR_ESTADO_COCINA'");
    expect(src).toContain('p_nota_general: rawNotaGeneral');
    expect(src).not.toContain("p_nota_general: ''");
    expect(src).toContain('merge_and_remove_item_id');

    const nonHttpExports = Array.from(
      src.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_]+)/gm)
    )
      .map((m) => m[1])
      .filter((name) => !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'dynamic', 'runtime', 'maxDuration', 'revalidate'].includes(name));
    expect(nonHttpExports).toEqual([]);
  });

  it('PosAppShell.tsx activa lanWaitChange con lanHostReachable y habilita pushHotCatalogMirrorToLan en CAJA_AUXILIAR', () => {
    const src = readRepoFile('components/pos/PosAppShell.tsx');
    expect(src).toContain('resolveTerminalBusStrategy');
    expect(src).toContain('lanHostReachable');
    expect(src).toContain('usesPrimaryLanBusFirst');
    expect(src).toContain("posConfig.rolTerminal === 'SECUNDARIA'");
    expect(src).toContain('lanWaitChange(');
    expect(src).toContain('lanPostAction(effectiveLanHost, fullPayload)');
  });
});

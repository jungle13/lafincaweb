import { readFileSync } from 'fs';
import { join } from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  bumpPosCatalogVersion,
  getInsumosCatalogCache,
  getPosCatalogCache,
  getPosCatalogVersionCached,
  getRecetasDefaultCache,
  invalidatePosCatalogCache,
  setInsumosCatalogCache,
  setPosCatalogCache,
  setRecetasDefaultCache,
  type CatalogVersionSupabaseLike,
} from '@/lib/posCatalogCache';
import { OFFLINE_USERS_KEY, pruneOfflineUsersCache, type OfflineUserRecord } from '@/lib/posApiClient';

type MockTableState = {
  count: number;
  latest?: Record<string, unknown> | null;
};

function createMockSupabase(initial: Record<string, MockTableState>, empresaUpdatedAt: string) {
  const state: Record<string, MockTableState> = {};
  for (const [k, v] of Object.entries(initial)) {
    state[k] = { count: v.count, latest: v.latest ? { ...v.latest } : null };
  }
  let empUpdated = empresaUpdatedAt;

  const sb: CatalogVersionSupabaseLike = {
    from(table: string) {
      let isUpdate = false;
      let updatePayload: Record<string, unknown> | null = null;
      let isHeadCount = false;

      const builder: any = {
        select(_cols?: string, opts?: { count?: string; head?: boolean }) {
          if (opts?.head) isHeadCount = true;
          return builder;
        },
        update(payload: Record<string, unknown>) {
          isUpdate = true;
          updatePayload = payload;
          return builder;
        },
        eq() {
          if (isUpdate && table === 'empresa_config' && updatePayload?.updated_at) {
            empUpdated = String(updatePayload.updated_at);
            return Promise.resolve({ data: { updated_at: empUpdated }, error: null });
          }
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        maybeSingle() {
          if (table === 'empresa_config') {
            return Promise.resolve({ data: { updated_at: empUpdated }, error: null });
          }
          return Promise.resolve({ data: state[table]?.latest ?? null, error: null });
        },
        then(onFulfilled: (val: unknown) => unknown, onRejected?: (err: unknown) => unknown) {
          const payload = isHeadCount
            ? { count: state[table]?.count ?? 0, error: null }
            : { data: state[table]?.latest ? [state[table].latest] : [], error: null };
          return Promise.resolve(payload).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };

  return {
    sb,
    setTable(table: string, next: MockTableState) {
      state[table] = next;
    },
    setEmpresaUpdatedAt(ts: string) {
      empUpdated = ts;
    },
    getEmpresaUpdatedAt() {
      return empUpdated;
    },
  };
}

function baseTables(): Record<string, MockTableState> {
  return {
    productos_venta: { count: 217, latest: { updated_at: '2026-12-21T10:00:00.000Z' } },
    pos_categorias: { count: 8, latest: { id: 'cat-1' } },
    pos_producto_grupos: { count: 3, latest: { created_at: '2026-12-20T10:00:00.000Z' } },
    pos_producto_grupo_opciones: { count: 15, latest: { created_at: '2026-12-20T11:00:00.000Z' } },
    catalogo_insumos: { count: 120, latest: { updated_at: '2026-12-21T09:00:00.000Z' } },
    libro_caja_usuarios: { count: 10, latest: { created_at: '2026-12-19T08:00:00.000Z' } },
    pos_cargos: { count: 5, latest: { id: 'cargo-1' } },
    pos_clientes: { count: 40, latest: { updated_at: '2026-12-21T08:30:00.000Z' } },
    pos_zonas: { count: 2, latest: { id: 'zona-1' } },
  };
}

function readRepoFile(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), 'utf8');
}

describe('WP-CAT-01 — posCatalogCache & catalogVersion determinístico', () => {
  beforeEach(() => {
    invalidatePosCatalogCache();
  });

  it('produce el mismo cv1:<16-hex> en lecturas sin cambios (preservando 304)', async () => {
    const mock = createMockSupabase(baseTables(), '2026-12-21T10:00:00.000Z');
    const v1 = await getPosCatalogVersionCached(mock.sb, '2026-12-21T10:00:00.000Z');
    const v2 = await getPosCatalogVersionCached(mock.sb, '2026-12-21T10:00:00.000Z');
    invalidatePosCatalogCache();
    const v3 = await getPosCatalogVersionCached(mock.sb, '2026-12-21T10:00:00.000Z');

    expect(v1).toMatch(/^cv1:[0-9a-f]{16}$/);
    expect(v2).toBe(v1);
    expect(v3).toBe(v1);
  });

  it('reacciona a cambios en empresa_config, productos, categorías, grupos, insumos, usuarios, cargos y clientes', async () => {
    const mock = createMockSupabase(baseTables(), '2026-12-21T10:00:00.000Z');
    const baseVer = await getPosCatalogVersionCached(mock.sb, null);

    const mutations: Array<() => void> = [
      () => mock.setEmpresaUpdatedAt('2026-12-21T10:05:00.000Z'),
      () => mock.setTable('productos_venta', { count: 218, latest: { updated_at: '2026-12-21T10:06:00.000Z' } }),
      () => mock.setTable('pos_categorias', { count: 9, latest: { id: 'cat-2' } }),
      () => mock.setTable('pos_producto_grupos', { count: 4, latest: { created_at: '2026-12-21T10:07:00.000Z' } }),
      () => mock.setTable('catalogo_insumos', { count: 121, latest: { updated_at: '2026-12-21T10:08:00.000Z' } }),
      () => mock.setTable('libro_caja_usuarios', { count: 11, latest: { created_at: '2026-12-21T10:09:00.000Z' } }),
      () => mock.setTable('pos_cargos', { count: 6, latest: { id: 'cargo-2' } }),
      () => mock.setTable('pos_clientes', { count: 41, latest: { updated_at: '2026-12-21T10:10:00.000Z' } }),
    ];

    let prev = baseVer;
    for (const mutate of mutations) {
      mutate();
      invalidatePosCatalogCache();
      const next = await getPosCatalogVersionCached(mock.sb, null);
      expect(next).toMatch(/^cv1:[0-9a-f]{16}$/);
      expect(next).not.toBe(prev);
      prev = next;
    }
  });

  it('bumpPosCatalogVersion invalida todas las cachés en 0ms y avanza empresa_config.updated_at', async () => {
    const mock = createMockSupabase(baseTables(), '2026-12-21T10:00:00.000Z');
    setPosCatalogCache([{ id: 'c1' }], [{ id: 'd1' }], 60_000);
    setInsumosCatalogCache([{ id: 'i1' }], 60_000);
    setRecetasDefaultCache({ recetas: [] }, 60_000);
    const beforeVer = await getPosCatalogVersionCached(mock.sb, null);

    expect(getPosCatalogCache()).not.toBeNull();
    expect(getInsumosCatalogCache()).not.toBeNull();
    expect(getRecetasDefaultCache()).not.toBeNull();

    await bumpPosCatalogVersion(mock.sb);

    expect(getPosCatalogCache()).toBeNull();
    expect(getInsumosCatalogCache()).toBeNull();
    expect(getRecetasDefaultCache()).toBeNull();
    expect(mock.getEmpresaUpdatedAt()).not.toBe('2026-12-21T10:00:00.000Z');

    const afterVer = await getPosCatalogVersionCached(mock.sb, null);
    expect(afterVer).not.toBe(beforeVer);
  });
});

describe('WP-CAT-01 — pruneOfflineUsersCache', () => {
  it('elimina usuarios desactivados o removidos y preserva los activos', () => {
    const store = new Map<string, string>();
    const fakeLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    };
    const prevWindow = (globalThis as any).window;
    const prevLS = (globalThis as any).localStorage;
    (globalThis as any).window = { localStorage: fakeLocalStorage };
    (globalThis as any).localStorage = fakeLocalStorage;

    try {
      const cached: OfflineUserRecord[] = [
        { username: 'admin', name: 'Admin', role: 'ADMIN', passHash: 'h1' },
        { username: 'mesero1', name: 'Mesero 1', role: 'OPERATIVO_POS', passHash: 'h2' },
        { username: 'exmesero', name: 'Ex Mesero', role: 'OPERATIVO_POS', passHash: 'h3' },
      ];
      fakeLocalStorage.setItem(OFFLINE_USERS_KEY, JSON.stringify(cached));

      const removed = pruneOfflineUsersCache([
        { username: 'admin', activo: true },
        { username: 'mesero1', activo: false },
      ]);

      expect(removed).toBe(2);
      const remaining = JSON.parse(fakeLocalStorage.getItem(OFFLINE_USERS_KEY) || '[]') as OfflineUserRecord[];
      expect(remaining.map((u) => u.username)).toEqual(['admin']);
    } finally {
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
      if (prevLS === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLS;
    }
  });
});

describe('WP-CAT-01 — Contratos estáticos de arquitectura y sincronización', () => {
  it('lib/posCatalogCache.ts no importa next/* ni node:crypto', () => {
    const src = readRepoFile('lib/posCatalogCache.ts');
    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).not.toMatch(/from\s+['"](?:node:)?crypto['"]/);
  });

  it('todas las rutas mutadoras Web/Admin invocan bumpPosCatalogVersion y no exportan helpers no-HTTP', () => {
    const routes = [
      'app/api/productos-venta/route.ts',
      'app/api/catalogo/route.ts',
      'app/api/recetas/route.ts',
      'app/api/operarios/route.ts',
      'app/api/empresa/route.ts',
      'app/api/admin-pos/categorias/route.ts',
      'app/api/admin-pos/clientes/route.ts',
      'app/api/admin-pos/cargos/route.ts',
      'app/api/admin-pos/zonas-mesas/route.ts',
      'app/api/admin-pos/cajas/route.ts',
      'app/api/admin-pos/dispositivos/route.ts',
    ];
    for (const r of routes) {
      const src = readRepoFile(r);
      expect(src, `${r} debe llamar bumpPosCatalogVersion`).toContain('bumpPosCatalogVersion(');
      expect(src, `${r} no debe exportar invalidateCatalogCache`).not.toMatch(/export\s+function\s+invalidate/);
    }
    const catalogoSrc = readRepoFile('app/api/catalogo/route.ts');
    expect(catalogoSrc).toContain('private, no-store');
    expect(catalogoSrc).not.toContain('s-maxage=30');
  });

  it('PosAppShell.tsx corrige lastCatalogVersionRef + force: true + pruneOfflineUsersCache', () => {
    const src = readRepoFile('components/pos/PosAppShell.tsx');
    expect(src).toContain('catalogRefreshInFlightRef');
    expect(src).toContain("fetchPosStateRef.current?.('full', { force: true })");
    expect(src).toContain('pruneOfflineUsersCache(');
  });

  it('pos-desktop/main.tsx rastrea keepaliveCatalogVersionRef y sincroniza LanStore :4545', () => {
    const src = readRepoFile('pos-desktop/main.tsx');
    expect(src).toContain('keepaliveCatalogVersionRef');
    expect(src).toContain('lanSyncSnapshot(');
    expect(src).toContain('127.0.0.1:4545');
  });
});

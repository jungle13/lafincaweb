import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDynamicCategoryTabs,
  computeProductTaxSplit,
  findMissingLegacyCategories,
  normalizeTaxRate,
} from '@/lib/posCatalogUnifiedHelpers';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('WP-CAT-02 — Catálogo Unificado Web (Productos, Categorías POS, Grupos e Impuestos)', () => {
  describe('buildDynamicCategoryTabs', () => {
    it('garantiza que la suma de pestañas equivale al 100% de los 217 productos incluyendo ENTRADAS, DESECHABLES y legadas', () => {
      const posCategorias = [
        { id: 'c1', nombre: 'PLATOS', orden: 1, activa: true, es_inventariable: false, requiere_comanda: true },
        { id: 'c2', nombre: 'BEBIDAS', orden: 2, activa: true, es_inventariable: true, requiere_comanda: false },
        { id: 'c3', nombre: 'ENTRADAS', orden: 3, activa: true, es_inventariable: false, requiere_comanda: true },
        { id: 'c4', nombre: 'DESECHABLES', orden: 4, activa: true, es_inventariable: true, requiere_comanda: false },
        { id: 'c5', nombre: 'OTROS', orden: 5, activa: true, es_inventariable: false, requiere_comanda: true },
      ];

      const productos = [
        ...Array.from({ length: 96 }, (_, i) => ({ id: `pl-${i}`, categoria: 'PLATOS', activo: true })),
        ...Array.from({ length: 60 }, (_, i) => ({ id: `be-${i}`, categoria: 'BEBIDAS', activo: true })),
        ...Array.from({ length: 24 }, (_, i) => ({ id: `en-${i}`, categoria: 'ENTRADAS', activo: true })),
        ...Array.from({ length: 12 }, (_, i) => ({ id: `de-${i}`, categoria: 'DESECHABLES', activo: true })),
        ...Array.from({ length: 5 }, (_, i) => ({ id: `ot-${i}`, categoria: 'OTROS', activo: true })),
        // Categorías legadas sin fila en pos_categorias (20 productos)
        ...Array.from({ length: 14 }, (_, i) => ({ id: `po-${i}`, categoria: 'PORCIONES', activo: true })),
        ...Array.from({ length: 6 }, (_, i) => ({ id: `so-${i}`, categoria: 'SOPAS LEGADAS', activo: true })),
      ];

      expect(productos).toHaveLength(217);

      const tabs = buildDynamicCategoryTabs(productos, posCategorias);
      const totalCount = tabs.reduce((acc, t) => acc + t.count, 0);
      expect(totalCount).toBe(217);

      const entradasTab = tabs.find((t) => t.key === 'ENTRADAS');
      expect(entradasTab?.count).toBe(24);
      expect(entradasTab?.isLegacy).toBe(false);

      const desechablesTab = tabs.find((t) => t.key === 'DESECHABLES');
      expect(desechablesTab?.count).toBe(12);
      expect(desechablesTab?.esInventariable).toBe(true);

      const porcionesTab = tabs.find((t) => t.key === 'PORCIONES');
      expect(porcionesTab?.count).toBe(14);
      expect(porcionesTab?.isLegacy).toBe(true);

      const missingLegacy = findMissingLegacyCategories(productos, posCategorias);
      expect(missingLegacy).toEqual([
        { nombre: 'PORCIONES', count: 14 },
        { nombre: 'SOPAS LEGADAS', count: 6 },
      ]);
    });

    it('excluye productos inactivos cuando includeInactive es false y los incluye cuando es true', () => {
      const posCategorias = [{ id: 'c1', nombre: 'PLATOS', orden: 1, activa: true }];
      const productos = [
        { categoria: 'PLATOS', activo: true },
        { categoria: 'PLATOS', activo: false },
      ];
      expect(buildDynamicCategoryTabs(productos, posCategorias)[0].count).toBe(1);
      expect(buildDynamicCategoryTabs(productos, posCategorias, { includeInactive: true })[0].count).toBe(2);
    });
  });

  describe('normalizeTaxRate y computeProductTaxSplit', () => {
    it('preserva explícitamente 0 (0% excluido) y jamás lo convierte en 8%', () => {
      expect(normalizeTaxRate(0)).toBe(0);
      expect(normalizeTaxRate('0')).toBe(0);
      expect(normalizeTaxRate('0.0')).toBe(0);
      expect(normalizeTaxRate(null)).toBe(8);
      expect(normalizeTaxRate(undefined)).toBe(8);
      expect(normalizeTaxRate('')).toBe(8);
      expect(normalizeTaxRate(8)).toBe(8);
      expect(normalizeTaxRate('8')).toBe(8);
    });

    it('calcula neto + impoconsumo exactos en enteros COP para 0% y 8%', () => {
      const excluded = computeProductTaxSplit(15000, 0);
      expect(excluded).toEqual({
        precioTotal: 15000,
        tarifaImpoconsumo: 0,
        precioNeto: 15000,
        impoconsumo: 0,
      });

      const taxed = computeProductTaxSplit(21600, 8);
      expect(taxed).toEqual({
        precioTotal: 21600,
        tarifaImpoconsumo: 8,
        precioNeto: 20000,
        impoconsumo: 1600,
      });

      const rounded = computeProductTaxSplit(20000, '8');
      expect(rounded.precioNeto + rounded.impoconsumo).toBe(20000);
      expect(Number.isInteger(rounded.precioNeto)).toBe(true);
      expect(Number.isInteger(rounded.impoconsumo)).toBe(true);
    });
  });

  describe('Contratos estáticos WP-CAT-02', () => {
    it('elimina listas quemadas en app/productos-venta/page.tsx e integra pestañas y edición rápida', () => {
      const src = readRepoFile('app/productos-venta/page.tsx');
      expect(src).not.toContain('CATEGORIAS_PRODUCTOS');
      expect(src).not.toContain('SUBCATEGORIAS_PLATOS');
      expect(src).not.toContain('CATEGORY_LABELS');
      expect(src).not.toContain('SUBCATEGORY_LABELS');
      expect(src).toContain('Categorías POS');
      expect(src).toContain('Grupos y Menú del Día');
      expect(src).toContain('buildDynamicCategoryTabs');
      expect(src).toContain('handleQuickPriceSave');
      expect(src).toContain('Excluido 0%');
      expect(src).toContain('Impoconsumo 8%');
      expect(src).not.toContain('useSearchParams');
    });

    it('verifica soft-delete seguro y uso de helpers tributarios en app/api/productos-venta/route.ts', () => {
      const src = readRepoFile('app/api/productos-venta/route.ts');
      expect(src).toContain('normalizeTaxRate');
      expect(src).toContain('computeProductTaxSplit');
      expect(src).toContain('include_inactive');
      expect(src).toContain('softDeleted');
      expect(src).toContain('pos_orden_items');
      expect(src).toContain('recetas_detalle');
      expect(src).toContain('pos_producto_grupo_opciones');
      expect(src).toContain('bumpPosCatalogVersion');
    });

    it('verifica protección 409 y cascada updated_at en app/api/admin-pos/categorias/route.ts', () => {
      const src = readRepoFile('app/api/admin-pos/categorias/route.ts');
      expect(src).toContain('status: 409');
      expect(src).toContain('updated_at');
      expect(src).toContain('reassign_to');
      expect(src).toContain('requiere_comanda');
      expect(src).toContain('activa');
      expect(src).toContain('bumpPosCatalogVersion');
    });

    it('verifica wrapper fino en PosMenuDelDiaAdminModal.tsx y 0 imports next/* en módulos compartidos', () => {
      const wrapper = readRepoFile('components/pos/PosMenuDelDiaAdminModal.tsx');
      expect(wrapper).toContain('PosGroupsAndMenuManager');
      expect(wrapper).toContain('mode="modal"');

      const sharedFiles = [
        'lib/posCatalogUnifiedHelpers.ts',
        'components/admin-pos/PosCategoriasManagerPanel.tsx',
        'components/pos/PosGroupsAndMenuManager.tsx',
      ];
      for (const rel of sharedFiles) {
        const content = readRepoFile(rel);
        expect(content, `${rel} no debe importar next/*`).not.toMatch(/from\s+['"]next\//);
      }
    });
  });
});

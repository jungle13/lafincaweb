import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeInsumoKey } from '@/lib/categoryHierarchyEngine';
import type {
  CatalogoInsumoPos,
  ContabilidadCategoriaPos,
  SubcategoriaPosOption,
} from '@/components/pos/types';

const ROOT = process.cwd();
const routeSource = readFileSync(join(ROOT, 'app/api/pos/route.ts'), 'utf8');
const typesSource = readFileSync(join(ROOT, 'components/pos/types.ts'), 'utf8');

describe('WP-RES-01 — Contratos API POS, catálogos F8 y paridad offline', () => {
  it('extrae loadSalidasCatalogData y lo reutiliza en salidas_catalog y scope=full con categoriasContables reales', () => {
    expect(routeSource).toContain('async function loadSalidasCatalogData(');
    expect(routeSource).toContain("from('contabilidad_categorias')");
    expect(routeSource).toContain(".eq('aplica_pos_caja_menor', true)");
    expect(routeSource).toContain("hierarchyRes.flatOptions.filter((o) => o.visible_en_pos === true)");
    expect(routeSource).not.toContain('categoriasContables: []');

    // Reutilizado en salidas_catalog y en Promise.all de scope === 'full'
    const calls = routeSource.match(/loadSalidasCatalogData\(supabase\)/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(2);

    // Expuesto condicionalmente solo cuando salidasCatalogData !== null (scope === 'full')
    expect(routeSource).toContain('...(salidasCatalogData !== null');
    expect(routeSource).toContain('insumos: salidasCatalogData.insumos');
    expect(routeSource).toContain('subcategoriasPos: salidasCatalogData.subcategoriasPos');
    expect(routeSource).toContain('categoriasContables: salidasCatalogData.categoriasContables');
    expect(routeSource).toContain('conceptosGastoRecientes: salidasCatalogData.conceptosGastoRecientes');
    expect(routeSource).toContain('categoriasGastoRecientes: salidasCatalogData.categoriasGastoRecientes');
  });

  it('CREAR_INSUMO_RAPIDO_POS bloquea COMANDERO, respeta UUID v4 y reconcilia colisiones 23505', () => {
    const start = routeSource.indexOf("if (action === 'CREAR_INSUMO_RAPIDO_POS')");
    const end = routeSource.indexOf("if (action === 'MOVIMIENTO_EFECTIVO_CAJA')");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = routeSource.slice(start, end);

    expect(block).toContain("code: 'COMANDERO_FORBIDDEN'");
    expect(block).toContain('status: 403');
    expect(block).toContain('isValidUuidV4(requestedIdRaw)');
    expect(block).toContain('...(canonicalId ? { id: canonicalId } : {})');
    expect(block).toContain("eq('nombre_normalizado', nombreNorm)");
    expect(block).toContain("code === '23505'");
    expect(block).toContain('reconciled: true');
  });

  it('MOVIMIENTO_EFECTIVO_CAJA conserva presentación, desactiva guardia 15s con idemp/outbox y anexa [REF-OFFLINE:]', () => {
    const start = routeSource.indexOf("if (action === 'MOVIMIENTO_EFECTIVO_CAJA')");
    const end = routeSource.indexOf("if (action === 'ANULAR_ORDEN_COMPLETA')");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = routeSource.slice(start, end);

    // Conserva presentacion_compra y unidades_por_presentacion en itemsDetalle
    expect(block).toContain('presentacion_compra: it?.presentacion_compra');
    expect(block).toContain('unidades_por_presentacion:');

    // Desactiva guardia heurística de 15s cuando viene idempotency_key o __from_outbox_batch
    expect(block).toContain('const fromOutboxBatch = body.__from_outbox_batch === true;');
    expect(block).toContain('if (!idempKey && !fromOutboxBatch)');

    // Trazabilidad idempotente [REF-OFFLINE: RC-OFF-...]
    expect(block).toContain("body.consecutivo_offline");
    expect(block).toContain("conceptoTexto.includes('[REF-OFFLINE:')");
    expect(block).toContain('[REF-OFFLINE: ${consecutivoOffline}]');
    expect(block).toContain('concepto: conceptoPersistido');
  });

  it('normaliza nombres de insumo sin tildes ni mayúsculas y mantiene tipos F8 sin imports next/*', () => {
    expect(normalizeInsumoKey('  Limón   Tahití  ')).toBe('limon tahiti');
    expect(typesSource).not.toMatch(/from\s+['"]next\//);

    const insumoSample: CatalogoInsumoPos = {
      id: '11111111-1111-4111-8111-111111111111',
      nombre: 'Tomate Chonto',
      unidad_medida: 'Kg',
      presentacion_compra: 'BULTO',
      unidades_por_presentacion: 25,
      activo: true,
    };
    const catSample: ContabilidadCategoriaPos = {
      id: 'cat-1',
      nombre: 'Insumos Cocina',
      activa: true,
      aplica_pos_caja_menor: true,
    };
    const subSample: SubcategoriaPosOption = {
      subcategoria_id: 'sub-1',
      subcategoria_nombre: 'Verduras',
      visible_en_pos: true,
    };
    expect(insumoSample.activo).toBe(true);
    expect(catSample.aplica_pos_caja_menor).toBe(true);
    expect(subSample.visible_en_pos).toBe(true);
  });
});

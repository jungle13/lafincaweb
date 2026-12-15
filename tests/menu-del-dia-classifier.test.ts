import { describe, expect, it } from 'vitest';
import {
  buildSopaVirtualProducts,
  getMenuDelDiaItems,
} from '@/lib/menuDelDiaClassifier';
import { normalizeOpcionesSopaMenu } from '@/lib/empresaConfig';
import type { ProductoVenta } from '@/components/pos/types';

const SAMPLE_PRODUCTS: ProductoVenta[] = [
  { id: '1', codigo: '78', nombre: 'Porc res', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7000, precio_neto: 7000 },
  { id: '2', codigo: '137', nombre: 'Porcion pollo', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7000, precio_neto: 7000 },
  { id: '3', codigo: '62', nombre: 'Porc principio', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7500, precio_neto: 7500 },
  { id: '4', codigo: '86', nombre: 'Porc arroz', categoria: 'ACOMPAÑAMIENTOS', precio_total: 3500, precio_neto: 3500 },
  { id: '5', codigo: '61', nombre: 'Sopa sola', categoria: 'ACOMPAÑAMIENTOS', precio_total: 5000, precio_neto: 5000 },
  { id: '6', codigo: '116', nombre: 'Sancocho dom', categoria: 'ACOMPAÑAMIENTOS', precio_total: 6000, precio_neto: 6000 },
  { id: '7', codigo: '73', nombre: 'Agua tarro', categoria: 'BEBIDAS', precio_total: 2800, precio_neto: 2800 },
  { id: '8', codigo: '201', nombre: 'Ejecutivo Res', categoria: 'MENU DEL DIA', precio_total: 20000, precio_neto: 18519 },
  { id: '9', codigo: '202', nombre: 'Pechuga Plancha', categoria: 'MENU DEL DIA', precio_total: 20000, precio_neto: 18519 },
  { id: '10', codigo: '203', nombre: 'Porcion especial', categoria: 'ACOMPAÑAMIENTOS', precio_total: 20000, precio_neto: 18519 },
  { id: '11', codigo: '204', nombre: 'Churrasco', categoria: 'CARNES', precio_total: 32000, precio_neto: 29630 },
  { id: '12', codigo: '205', nombre: 'Jarra limonada', categoria: 'BEBIDAS', precio_total: 20000, precio_neto: 18519 },
];

describe('menuDelDiaClassifier', () => {
  it('PROTEINA — muestra únicamente proteínas de $20.000 y excluye porciones sueltas', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PROTEINA', '');
    const names = res.suggestions.map((p) => p.nombre);
    expect(names).toEqual(['Ejecutivo Res', 'Pechuga Plancha']);
    expect(names).not.toContain('Porc res');
    expect(names).not.toContain('Porcion pollo');
    expect(names).not.toContain('Porcion especial');
    expect(names).not.toContain('Churrasco');
    expect(names).not.toContain('Jarra limonada');
  });

  it('PROTEINA — respeta paso_menu_dia=PROTEINA pero sigue filtrando precio $20.000 y excluyendo porciones', () => {
    const withDbConfig: ProductoVenta[] = [
      { id: 'p1', codigo: '301', nombre: 'Sobrebarriga', categoria: 'MENU DEL DIA', precio_total: 20000, precio_neto: 18519, paso_menu_dia: 'PROTEINA', orden_menu_dia: 1 },
      { id: 'p2', codigo: '302', nombre: 'Porc cerdo', categoria: 'ACOMPAÑAMIENTOS', precio_total: 20000, precio_neto: 18519, paso_menu_dia: 'PROTEINA', orden_menu_dia: 2 },
      { id: 'p3', codigo: '303', nombre: 'Porc res', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7000, precio_neto: 7000, paso_menu_dia: 'PROTEINA', orden_menu_dia: 3 },
      { id: 'p4', codigo: '304', nombre: 'Lengua en salsa', categoria: 'MENU DEL DIA', precio_total: 20000, precio_neto: 18519, paso_menu_dia: null },
    ];

    const res = getMenuDelDiaItems(withDbConfig, 'PROTEINA', '');
    expect(res.suggestions.map((p) => p.nombre)).toEqual(['Sobrebarriga']);
  });

  it('PRINCIPIO — muestra únicamente opciones_principio_menu a $0 (+ Sin Principio) y excluye explícitamente Porc principio ($7.500)', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', '', {
      customPrincipioTags: ['Frijoles', 'Lentejas', 'Porc principio'],
    });
    expect(res.suggestions.map((p) => p.nombre)).toEqual([
      'Frijoles',
      'Lentejas',
      'Sin Principio',
    ]);
    for (const item of res.suggestions) {
      expect(item.precio_total).toBe(0);
    }

    const searchByName = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', 'principio', {
      customPrincipioTags: ['Frijoles', 'Lentejas'],
    });
    expect(searchByName.suggestions.map((p) => p.nombre)).toEqual(['Sin Principio']);
    expect(searchByName.extraMatches.map((p) => p.nombre)).not.toContain('Porc principio');

    const searchByCode = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', '62', {
      customPrincipioTags: ['Frijoles', 'Lentejas'],
    });
    expect(searchByCode.suggestions).toHaveLength(0);
    expect(searchByCode.extraMatches).toHaveLength(0);
  });

  it('SOPA — muestra Sin Sopa ($0) + opciones_sopa_menu con precio visible $0 conservando recargo_menu_dia interno', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'SOPA', '', {
      customSopaOptions: [
        { nombre: 'Sopa de pastas', recargo: 0, producto_id: null },
        { nombre: 'Sancocho domingo', recargo: 1000, producto_id: null },
      ],
    });
    expect(res.suggestions.map((p) => p.nombre)).toEqual([
      'Sin Sopa',
      'Sopa de pastas',
      'Sancocho domingo',
    ]);
    for (const item of res.suggestions) {
      expect(item.precio_total).toBe(0);
    }
    expect(res.suggestions[0]?.recargo_menu_dia).toBe(0);
    expect(res.suggestions[1]?.recargo_menu_dia).toBe(0);
    expect(res.suggestions[2]?.recargo_menu_dia).toBe(1000);
    expect(res.suggestions.map((p) => p.nombre)).not.toContain('Sopa sola');
    expect(res.suggestions.map((p) => p.nombre)).not.toContain('Sancocho dom');
  });

  it('SOPA / Hilo 2 — propaga producto_ref_id válido y sanitiza UUIDs inválidos o recargos negativos', () => {
    const validUuid = '123e4567-e89b-12d3-a456-426614174000';
    const normalized = normalizeOpcionesSopaMenu([
      { nombre: 'Sancocho domingo', recargo: 1000, producto_id: validUuid },
      { nombre: 'Crema de auyama', recargo: -500, producto_id: 'abc' },
    ]);

    expect(normalized).toEqual([
      { nombre: 'Sancocho domingo', recargo: 1000, producto_id: validUuid },
      { nombre: 'Crema de auyama', recargo: 0, producto_id: null },
    ]);

    const virtualSopas = buildSopaVirtualProducts(normalized);
    expect(virtualSopas[0]?.producto_ref_id).toBe(validUuid);
    expect(virtualSopas[0]?.recargo_menu_dia).toBe(1000);
    expect(virtualSopas[0]?.precio_total).toBe(0);
    expect(virtualSopas[1]?.producto_ref_id).toBeNull();
    expect(virtualSopas[1]?.recargo_menu_dia).toBe(0);
  });

  it('Búsqueda extraMatches — permite buscar productos fuera de sugerencias (ej. agua en SOPA)', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'SOPA', 'agua', {
      customSopaOptions: [{ nombre: 'Sopa de pastas', recargo: 0, producto_id: null }],
    });
    expect(res.suggestions).toHaveLength(0);
    expect(res.extraMatches.map((p) => p.nombre)).toContain('Agua tarro');
  });
});

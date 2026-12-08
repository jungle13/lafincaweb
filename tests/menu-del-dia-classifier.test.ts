import { describe, expect, it } from 'vitest';
import { getMenuDelDiaItems } from '@/lib/menuDelDiaClassifier';
import type { ProductoVenta } from '@/components/pos/types';

const SAMPLE_PRODUCTS: ProductoVenta[] = [
  { id: '1', codigo: '78', nombre: 'Porc res', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7000, precio_neto: 7000 },
  { id: '2', codigo: '137', nombre: 'Porcion pollo', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7000, precio_neto: 7000 },
  { id: '3', codigo: '62', nombre: 'Porc principio', categoria: 'ACOMPAÑAMIENTOS', precio_total: 7500, precio_neto: 7500 },
  { id: '4', codigo: '86', nombre: 'Porc arroz', categoria: 'ACOMPAÑAMIENTOS', precio_total: 3500, precio_neto: 3500 },
  { id: '5', codigo: '61', nombre: 'Sopa sola', categoria: 'ACOMPAÑAMIENTOS', precio_total: 5000, precio_neto: 5000 },
  { id: '6', codigo: '116', nombre: 'Sancocho dom', categoria: 'ACOMPAÑAMIENTOS', precio_total: 6000, precio_neto: 6000 },
  { id: '7', codigo: '73', nombre: 'Agua tarro', categoria: 'BEBIDAS', precio_total: 2800, precio_neto: 2800 },
];

describe('menuDelDiaClassifier', () => {
  it('classifies protein portions without mixing principio or sopa', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PROTEINA', '');
    const names = res.suggestions.map((p) => p.nombre);
    expect(names).toContain('Porc res');
    expect(names).toContain('Porcion pollo');
    expect(names).not.toContain('Porc principio');
    expect(names).not.toContain('Sopa sola');
  });

  it('classifies principio portions and sopas cleanly', () => {
    const princ = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'PRINCIPIO', '').suggestions.map((p) => p.nombre);
    expect(princ).toContain('Porc principio');
    expect(princ).toContain('Sin Principio');

    const sopas = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'SOPA', '').suggestions.map((p) => p.nombre);
    expect(sopas).toContain('Sopa sola');
    expect(sopas).toContain('Sancocho dom');
  });

  it('allows searching and adding any extra product outside suggested category', () => {
    const res = getMenuDelDiaItems(SAMPLE_PRODUCTS, 'SOPA', 'agua');
    expect(res.suggestions).toHaveLength(0);
    expect(res.extraMatches.map((p) => p.nombre)).toContain('Agua tarro');
  });
});

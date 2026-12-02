import { describe, expect, it } from 'vitest';
import {
  getMenuDelDiaItems,
  SIN_SOPA_VIRTUAL_ID,
} from '@/lib/menuDelDiaClassifier';
import type { ProductoVenta } from '@/components/pos/types';

const SAMPLE_PRODS: ProductoVenta[] = [
  {
    id: '1',
    codigo: '86',
    nombre: 'Porc arroz',
    categoria: 'ENTRADAS',
    precio_total: 3500,
    precio_neto: 3241,
    paso_menu_dia: 'PRINCIPIO',
    orden_menu_dia: 20,
  },
  {
    id: '2',
    codigo: '62',
    nombre: 'Porc principio',
    categoria: 'ENTRADAS',
    precio_total: 7500,
    precio_neto: 6944,
    paso_menu_dia: 'PRINCIPIO',
    orden_menu_dia: 1,
  },
  {
    id: '3',
    codigo: '61',
    nombre: 'Sopa sola',
    categoria: 'ENTRADAS',
    precio_total: 5000,
    precio_neto: 4630,
    paso_menu_dia: 'SOPA',
    orden_menu_dia: 1,
  },
  {
    id: '4',
    codigo: '116',
    nombre: 'Sancocho dom',
    categoria: 'ENTRADAS',
    precio_total: 6000,
    precio_neto: 5556,
    paso_menu_dia: 'SOPA',
    orden_menu_dia: 2,
  },
  {
    id: '5',
    codigo: '311',
    nombre: 'Cazuela de camaron',
    categoria: 'PLATOS',
    precio_total: 48500,
    precio_neto: 44907,
    paso_menu_dia: null,
    orden_menu_dia: 100,
  },
  {
    id: '6',
    codigo: '78',
    nombre: 'Porc res',
    categoria: 'ENTRADAS',
    precio_total: 7000,
    precio_neto: 6481,
    paso_menu_dia: 'PROTEINA',
    orden_menu_dia: 20,
  },
];

describe('menuDelDiaClassifier v1.5.0', () => {
  it('coloca Porc principio de #1 por defecto en PRINCIPIO', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'PRINCIPIO', '');
    expect(suggestions.length).toBe(2);
    expect(suggestions[0].nombre).toBe('Porc principio');
  });

  it('muestra Sin Sopa ($0), Sopa sola y Sancocho dom en SOPA y excluye cazuelas', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'SOPA', '');
    const names = suggestions.map((s) => s.nombre);
    expect(names).toEqual(['Sin Sopa', 'Sopa sola', 'Sancocho dom']);
    expect(suggestions[0].id).toBe(SIN_SOPA_VIRTUAL_ID);
    expect(suggestions[0].precio_total).toBe(0);
    expect(names.some((n) => n.toLowerCase().includes('cazuela'))).toBe(false);
  });

  it('respeta paso_menu_dia en PROTEINA', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'PROTEINA', '');
    expect(suggestions.map((s) => s.nombre)).toEqual(['Porc res']);
  });
});

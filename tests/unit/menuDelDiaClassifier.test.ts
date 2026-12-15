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
  {
    id: '7',
    codigo: '201',
    nombre: 'Ejecutivo Res',
    categoria: 'MENU DEL DIA',
    precio_total: 20000,
    precio_neto: 18519,
    paso_menu_dia: 'PROTEINA',
    orden_menu_dia: 1,
  },
];

describe('menuDelDiaClassifier (reglas vigentes)', () => {
  it('muestra opciones rápidas de PRINCIPIO a $0 (+ Sin Principio) y excluye Porc principio', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'PRINCIPIO', '');
    const names = suggestions.map((s) => s.nombre);
    expect(suggestions.length).toBeGreaterThan(1);
    expect(names).not.toContain('Porc principio');
    expect(names[names.length - 1]).toBe('Sin Principio');
    expect(suggestions.every((s) => s.precio_total === 0)).toBe(true);
  });

  it('muestra Sin Sopa ($0) y opciones rápidas de SOPA y excluye cazuelas', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'SOPA', '');
    const names = suggestions.map((s) => s.nombre);
    expect(suggestions.length).toBeGreaterThan(1);
    expect(suggestions[0].id).toBe(SIN_SOPA_VIRTUAL_ID);
    expect(suggestions[0].nombre).toBe('Sin Sopa');
    expect(suggestions[0].precio_total).toBe(0);
    expect(names.some((n) => n.toLowerCase().includes('cazuela'))).toBe(false);
  });

  it('respeta paso_menu_dia en PROTEINA filtrando proteínas de $20.000', () => {
    const { suggestions } = getMenuDelDiaItems(SAMPLE_PRODS, 'PROTEINA', '');
    expect(suggestions.map((s) => s.nombre)).toEqual(['Ejecutivo Res']);
  });
});

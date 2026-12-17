import { describe, expect, it } from 'vitest';
import type { PosOrdenItem } from '@/components/pos/types';
import {
  extractMenuDiaMeta,
  sortAndGroupMenuDelDiaItems,
} from '@/lib/menuDelDiaClassifier';
import {
  enforceCols,
  formatThermalItemsBlock58,
  getPaperCols,
  type ThermalTicketItemInput,
} from '@/lib/thermal58Layout';

function makeOrderItem(overrides: Partial<PosOrdenItem>): PosOrdenItem {
  return {
    id: 'item-1',
    orden_id: 'ord-1',
    producto_id: 'prod-1',
    codigo_producto: '01',
    nombre_producto: 'Producto',
    categoria: 'PLATOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'UND',
    precio_unitario: 17000,
    subtotal: 17000,
    tarifa_impuesto: 8,
    impuesto_valor: 1259,
    notas_comanda: null,
    estado_comanda: 'COMANDADO',
    ...overrides,
  };
}

describe('WP-07: Tirilla térmica 58mm/80mm y clasificador retrocompatible de grupos', () => {
  it('formatea BANDEJA SOLA en 58mm (<=32 cols) y 80mm (<=42 cols) con nombres largos sin duplicar notas ni __GROUP_META__', () => {
    const items: ThermalTicketItemInput[] = [
      {
        cantidad: 1,
        nombre: 'Bandeja sola',
        subtotal: 17000,
        notas: '[PROTEÍNAS: Filete de pollo en salsa de cilantro] · sin ensalada',
        componentesCompuesto: [
          {
            grupo: '__GROUP_META__',
            opcion: 'COMPLETO',
            group_instance_id: 'grp_1',
            es_grupo_menu_dia: false,
            status: 'COMPLETO',
          },
          {
            grupo: 'PROTEÍNAS',
            opcion: 'Filete de pollo en salsa de cilantro',
            grupo_orden: 1,
            precio_adicional: 0,
          },
        ],
      },
      {
        cantidad: 1,
        nombre: 'Bandeja sola',
        subtotal: 17000,
        notas: '[PROTEÍNAS: Pollo en salsa de Champiñones]',
        componentesCompuesto: [
          {
            grupo: '__GROUP_META__',
            opcion: 'COMPLETO',
            group_instance_id: 'grp_2',
            es_grupo_menu_dia: false,
            status: 'COMPLETO',
          },
          {
            grupo: 'PROTEÍNAS',
            opcion: 'Pollo en salsa de Champiñones',
            grupo_orden: 1,
            precio_adicional: 0,
          },
        ],
      },
    ];

    const lines58 = formatThermalItemsBlock58(items, getPaperCols(58), { isComanda: false });
    const text58 = enforceCols(lines58, 32);

    for (const ln of lines58) {
      expect(ln.length).toBeLessThanOrEqual(32);
    }
    expect(text58).toContain('1x Bandeja sola');
    expect(text58).toContain('$17.000');
    expect(text58).toContain('+ PROTEÍNAS: Filete de pollo');
    expect(text58).toContain('  en salsa de cilantro');
    expect(text58).toContain('+ PROTEÍNAS: Pollo en salsa de');
    expect(text58).toContain('  Champiñones');
    expect(text58).toContain('* sin ensalada');
    expect(text58).not.toContain('__GROUP_META__');
    expect(text58).not.toContain('[PROTEÍNAS:');

    const lines80 = formatThermalItemsBlock58(items, getPaperCols(80), { isComanda: true });
    const text80 = enforceCols(lines80, 42);
    for (const ln of lines80) {
      expect(ln.length).toBeLessThanOrEqual(42);
    }
    expect(text80).not.toContain('$17.000');
    expect(text80).not.toContain('__GROUP_META__');
  });

  it('formatea MENÚ DEL DÍA múltiple (14x2) con recargo Sancocho domingo en recibo y oculta precios en comanda', () => {
    const items: ThermalTicketItemInput[] = [
      {
        cantidad: 1,
        nombre: 'Churrasco',
        subtotal: 21000,
        notas: '[Principio: Frijoles | Sopa: Sancocho domingo | Llevar: En mesa] · bien asado',
        componentesCompuesto: [
          {
            grupo: '__GROUP_META__',
            opcion: 'COMPLETO',
            group_instance_id: 'menu_1',
            es_grupo_menu_dia: true,
            status: 'COMPLETO',
          },
          { grupo: 'Principio', opcion: 'Frijoles', grupo_orden: 1, precio_adicional: 0 },
          {
            grupo: 'Sopa',
            opcion: 'Sancocho domingo',
            grupo_orden: 2,
            precio_adicional: 1000,
          },
          { grupo: 'Llevar', opcion: 'En mesa', grupo_orden: 3, precio_adicional: 0 },
        ],
      },
      {
        cantidad: 1,
        nombre: 'Filete de pollo en salsa de cilantro',
        subtotal: 20000,
        notas: '[Principio: Lentejas | Sopa: Sin Sopa | Llevar: En mesa]',
        componentesCompuesto: [
          {
            grupo: '__GROUP_META__',
            opcion: 'COMPLETO',
            group_instance_id: 'menu_2',
            es_grupo_menu_dia: true,
            status: 'COMPLETO',
          },
          { grupo: 'Principio', opcion: 'Lentejas', grupo_orden: 1, precio_adicional: 0 },
          { grupo: 'Sopa', opcion: 'Sin Sopa', grupo_orden: 2, precio_adicional: 0 },
          { grupo: 'Llevar', opcion: 'En mesa', grupo_orden: 3, precio_adicional: 0 },
        ],
      },
    ];

    const receiptLines58 = formatThermalItemsBlock58(items, 32, { isComanda: false });
    const receiptText58 = enforceCols(receiptLines58, 32);

    for (const ln of receiptLines58) {
      expect(ln.length).toBeLessThanOrEqual(32);
    }
    expect(receiptText58).toContain('[MENÚ DEL DÍA #1]');
    expect(receiptText58).toContain('[MENÚ DEL DÍA #2]');
    expect(receiptText58).toContain('$21.000');
    expect(receiptText58).toContain('(+$1.000)');
    expect(receiptText58).toContain('* bien asado');
    expect(receiptText58).not.toContain('__GROUP_META__');
    expect(receiptText58).not.toContain('[Principio:');

    const comandaLines58 = formatThermalItemsBlock58(items, 32, { isComanda: true });
    const comandaText58 = enforceCols(comandaLines58, 32);
    for (const ln of comandaLines58) {
      expect(ln.length).toBeLessThanOrEqual(32);
    }
    expect(comandaText58).toContain('[MENÚ DEL DÍA #1]');
    expect(comandaText58).toContain('[MENÚ DEL DÍA #2]');
    expect(comandaText58).not.toContain('$21.000');
    expect(comandaText58).not.toContain('(+$1.000)');
  });

  it('conserva compatibilidad con tickets legacy multi-fila MENU_GRUPO', () => {
    const legacyItems: ThermalTicketItemInput[] = [
      {
        cantidad: 1,
        nombre: 'Menú del Día · Churrasco',
        subtotal: 20000,
        componentesCompuesto: [
          { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
          { grupo: 'MENU_GRUPO', opcion: 'leg_1' },
          { grupo: 'MENU_ROL', opcion: 'PROTEINA' },
        ],
      },
      {
        cantidad: 1,
        nombre: 'Menú del Día · Frijoles',
        subtotal: 0,
        componentesCompuesto: [
          { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
          { grupo: 'MENU_GRUPO', opcion: 'leg_1' },
          { grupo: 'MENU_ROL', opcion: 'PRINCIPIO' },
        ],
      },
    ];

    const lines = formatThermalItemsBlock58(legacyItems, 32, { isComanda: false });
    for (const ln of lines) {
      expect(ln.length).toBeLessThanOrEqual(32);
    }
    const text = enforceCols(lines, 32);
    expect(text).toContain('[MENÚ DEL DÍA]');
    expect(text).toContain('Churrasco');
    expect(text).toContain('$20.000');
    expect(text).toContain('+ 1x Frijoles');
    expect(text).not.toContain('$0');
  });

  it('sortAndGroupMenuDelDiaItems y extractMenuDiaMeta reconocen unificados y legacy', () => {
    const unifiedMenu1 = makeOrderItem({
      id: 'u-1',
      nombre_producto: 'Churrasco',
      componentes_compuesto: [
        {
          grupo: '__GROUP_META__',
          opcion: 'COMPLETO',
          group_instance_id: 'grp_m1',
          es_grupo_menu_dia: true,
        },
      ],
    });
    const bandeja = makeOrderItem({
      id: 'b-1',
      nombre_producto: 'Bandeja sola',
      componentes_compuesto: [
        {
          grupo: '__GROUP_META__',
          opcion: 'COMPLETO',
          group_instance_id: 'grp_b1',
          es_grupo_menu_dia: false,
        },
      ],
    });
    const legacyMenu2Prot = makeOrderItem({
      id: 'l-1',
      nombre_producto: 'Menú del Día · Pechuga',
      componentes_compuesto: [
        { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
        { grupo: 'MENU_GRUPO', opcion: 'leg_2' },
        { grupo: 'MENU_ROL', opcion: 'PROTEINA' },
      ],
    });
    const legacyMenu2Sopa = makeOrderItem({
      id: 'l-2',
      nombre_producto: 'Menú del Día · Sancocho',
      componentes_compuesto: [
        { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
        { grupo: 'MENU_GRUPO', opcion: 'leg_2' },
        { grupo: 'MENU_ROL', opcion: 'SOPA' },
      ],
    });

    expect(extractMenuDiaMeta(bandeja.componentes_compuesto, bandeja.nombre_producto)).toEqual({
      isMenuDia: false,
      menuGroupId: null,
      menuRole: null,
    });

    const grouped = sortAndGroupMenuDelDiaItems([
      unifiedMenu1,
      bandeja,
      legacyMenu2Sopa,
      legacyMenu2Prot,
    ]);

    expect(grouped.map((g) => g.item.id)).toEqual(['u-1', 'b-1', 'l-1', 'l-2']);
    expect(grouped[0].menuSequence).toBe(1);
    expect(grouped[1].isMenuDia).toBe(false);
    expect(grouped[1].menuSequence).toBeNull();
    expect(grouped[2].menuSequence).toBe(2);
    expect(grouped[3].menuSequence).toBe(2);
  });
});

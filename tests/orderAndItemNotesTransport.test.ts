import { describe, expect, it } from 'vitest';
import type { PosOrden, PosOrdenItem } from '@/components/pos/types';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import {
  COMANDERO_OWNED_MUTATION_ACTIONS,
  isOrderOwnedByWaiter,
} from '@/lib/posMultiTerminal';
import {
  sanitizeOrderGeneralNote,
  updateOptimisticItemQtyOrPrice,
  updateOptimisticOrderNote,
} from '@/lib/posOptimisticEngine';
import {
  deserializeGroupInstanceFromItem,
  extractManualNoteFromComanda,
  formatGroupSelectionsNote,
  serializeGroupInstanceComponentes,
  type GroupInstanceMeta,
  type GroupSelectionEntry,
} from '@/lib/posGroupComposerEngine';

function buildOrden(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'POS-1001',
    fecha: '2026-12-18',
    caja_nombre: 'Caja Principal',
    cajero_nombre: 'Maria Perez',
    mesero_nombre: 'Maria Perez',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    observaciones: null,
    subtotal_bruto: 25000,
    descuento: 0,
    propina: 0,
    gran_total: 25000,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    created_at: '2026-12-18T12:00:00Z',
    items: [],
    ...overrides,
  };
}

describe('WP-06 — Notas por ítem y nota general del ticket', () => {
  it('ACTUALIZAR_NOTA_ORDEN exige propiedad en comandero y sanitiza observaciones sin mezclar cancelado_motivo', () => {
    expect(COMANDERO_OWNED_MUTATION_ACTIONS.has('ACTUALIZAR_NOTA_ORDEN')).toBe(true);

    const orden = buildOrden({
      mesero_nombre: 'Maria Perez',
      observaciones: null,
    });
    expect(isOrderOwnedByWaiter(orden, 'Maria Perez', false)).toBe(true);
    expect(isOrderOwnedByWaiter(orden, 'Carlos Gomez', false)).toBe(false);
    // Regla estricta WP-PAR-03: cero bypass por isAdmin en aislamiento de Comandera
    expect(isOrderOwnedByWaiter(orden, 'Carlos Gomez', true)).toBe(false);

    expect(sanitizeOrderGeneralNote('   \n  ')).toBeNull();
    expect(sanitizeOrderGeneralNote('')).toBeNull();

    const longRaw = `  Primera línea\r\nSegunda línea ${'x'.repeat(300)}`;
    const sanitized = sanitizeOrderGeneralNote(longRaw);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.length).toBeLessThanOrEqual(280);
    expect(sanitized!.includes('\n')).toBe(false);

    const updated = updateOptimisticOrderNote([orden], 'ord-1', '  Empacar postre aparte  ');
    expect(updated[0].observaciones).toBe('Empacar postre aparte');
    expect((updated[0] as unknown as Record<string, unknown>).cancelado_motivo).toBeUndefined();

    const cleared = updateOptimisticOrderNote(updated, 'ord-1', '   ');
    expect(cleared[0].observaciones).toBeNull();
  });

  it('preserva tags __GROUP_META__ y componentes_compuesto al editar la nota manual de un ítem sin duplicarlos', () => {
    const initialSelections: GroupSelectionEntry[] = [
      {
        grupo_id: 'grp-prot',
        grupo_nombre: 'Proteína',
        grupo_orden: 1,
        opcion_id: 'opt-res',
        opcion_nombre: 'Asado de Res',
        precio_base_opcion: 0,
        recargo_precio: 0,
      },
      {
        grupo_id: 'grp-princ',
        grupo_nombre: 'Principio',
        grupo_orden: 2,
        opcion_id: 'opt-frijol',
        opcion_nombre: 'Frijol',
        precio_base_opcion: 0,
        recargo_precio: 0,
      },
    ];
    const initialMeta: GroupInstanceMeta = {
      group_instance_id: 'ginst-1',
      parent_producto_id: 'prod-menu',
      parent_nombre: 'Menú del Día',
      status: 'COMPLETO',
      es_grupo_menu_dia: true,
      modo_precio: 'PRECIO_PLATO_BASE',
    };
    const item: PosOrdenItem = {
      id: 'item-1',
      orden_id: 'ord-1',
      producto_id: 'prod-menu',
      codigo_producto: 'MENU-1',
      nombre_producto: 'Menú del Día',
      categoria: 'MENÚ DEL DÍA',
      unidad: 'UND',
      estacion_comanda: 'COCINA_PARRILLA',
      cantidad: 1,
      precio_unitario: 18000,
      subtotal: 18000,
      tarifa_impuesto: 8,
      impuesto_valor: 1333,
      estado_comanda: 'PENDIENTE',
      notas_comanda: formatGroupSelectionsNote(initialSelections, 'Sin ensalada'),
      componentes_compuesto: serializeGroupInstanceComponentes(initialMeta, initialSelections),
    };

    const manualOnly = extractManualNoteFromComanda(item.notas_comanda);
    expect(manualOnly).toBe('Sin ensalada');

    const parsed = deserializeGroupInstanceFromItem(item);
    expect(parsed).not.toBeNull();
    const updatedNote = formatGroupSelectionsNote(parsed!.selections, 'Término 3/4');
    expect(updatedNote.match(/Proteína:/g)?.length ?? 0).toBe(1);
    expect(updatedNote.match(/Principio:/g)?.length ?? 0).toBe(1);
    expect(extractManualNoteFromComanda(updatedNote)).toBe('Término 3/4');

    const orden = buildOrden({ items: [item] });
    const nextOrdenes = updateOptimisticItemQtyOrPrice(
      [orden],
      'ord-1',
      'item-1',
      1,
      18000,
      updatedNote
    );
    expect(nextOrdenes[0].items![0].notas_comanda).toBe(updatedNote);
    expect(nextOrdenes[0].items![0].componentes_compuesto).toEqual(item.componentes_compuesto);
  });

  it('envuelve NOTA TICKET respetando <= 32 columnas (58mm) y <= 42 columnas (80mm) y la omite si está vacía', () => {
    const longNote =
      'Cliente con prisa, por favor empacar salsas y postres completamente aparte y enviar cubiertos extra.';

    const baseTicket = {
      titulo: 'COMANDA COCINA',
      consecutivo: 'POS-1001',
      fecha: '18/12/2026 12:00',
      caja: 'Caja Principal',
      cajero: 'Maria Perez',
      mesero: 'Maria Perez',
      canal: 'SALON_MESA' as const,
      mesaNumero: 4,
      items: [
        {
          nombre: 'Bandeja Paisa',
          cantidad: 1,
          precioUnitario: 25000,
          subtotal: 25000,
          notas: 'Sin cebolla',
        },
      ],
      subtotal: 25000,
      total: 25000,
    };

    const ticket58 = formatThermalTicket(
      { ...baseTicket, notaGeneral: longNote },
      { ...DEFAULT_ELIANA_POS_CONFIG, anchoTicketMm: 58 }
    );
    expect(ticket58).toContain('NOTA:');
    for (const line of ticket58.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(32);
    }

    const ticket80 = formatThermalTicket(
      { ...baseTicket, notaGeneral: longNote },
      { ...DEFAULT_ELIANA_POS_CONFIG, anchoTicketMm: 80 }
    );
    expect(ticket80).toContain('NOTA:');
    for (const line of ticket80.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(42);
    }

    const ticketEmpty = formatThermalTicket(
      { ...baseTicket, notaGeneral: '   ' },
      { ...DEFAULT_ELIANA_POS_CONFIG, anchoTicketMm: 58 }
    );
    expect(ticketEmpty).not.toContain('NOTA:');
  });
});

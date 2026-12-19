import { describe, expect, it } from 'vitest';
import {
  TABLE_DIGIT_BUFFER_RESET_MS,
  findMatchingTableIndex,
  getComanderoMesaGridColumns,
  getPosMesaGridColumns,
  moveTableScreenFocus,
  nextTableDigitBuffer,
} from '@/lib/tableGridKeyboardEngine';

describe('tableGridKeyboardEngine', () => {
  describe('findMatchingTableIndex', () => {
    const mesas = [
      { numero: 10, nombre: 'Mesa 10' },
      { numero: 12, nombre: 'Mesa 12' },
      { numero: 1, nombre: 'Mesa 1' },
      { numero: 2, nombre: 'Mesa 2' },
      { numero: 25, nombre: 'Mesa 25' },
    ];

    it('prioriza coincidencia exacta sobre prefijo (1 vs 10/12)', () => {
      expect(findMatchingTableIndex(mesas, '1')).toBe(2);
      expect(findMatchingTableIndex(mesas, '12')).toBe(1);
      expect(findMatchingTableIndex(mesas, '2')).toBe(3);
    });

    it('usa coincidencia por prefijo si no hay número exacto', () => {
      const sinTres = [{ numero: 10 }, { numero: 31 }, { numero: 32 }];
      expect(findMatchingTableIndex(sinTres, '3')).toBe(1);
    });

    it('retorna -1 si no hay coincidencia o la consulta está vacía', () => {
      expect(findMatchingTableIndex(mesas, '')).toBe(-1);
      expect(findMatchingTableIndex(mesas, '   ')).toBe(-1);
      expect(findMatchingTableIndex(mesas, '99')).toBe(-1);
      expect(findMatchingTableIndex([], '1')).toBe(-1);
    });
  });

  describe('nextTableDigitBuffer', () => {
    it('concatena dígitos dentro de la ventana de 1500ms', () => {
      const first = nextTableDigitBuffer('', '1', 9999);
      expect(first).toBe('1');
      expect(nextTableDigitBuffer(first, '2', TABLE_DIGIT_BUFFER_RESET_MS - 1)).toBe('12');
    });

    it('reinicia el buffer si transcurren >= 1500ms entre teclas', () => {
      expect(nextTableDigitBuffer('1', '2', TABLE_DIGIT_BUFFER_RESET_MS)).toBe('2');
      expect(nextTableDigitBuffer('12', '5', 2000)).toBe('5');
    });

    it('ignora caracteres no numéricos', () => {
      expect(nextTableDigitBuffer('12', 'a', 100)).toBe('12');
    });
  });

  describe('column helpers alineados con CSS', () => {
    it('calcula columnas reales de PosAppShell (2/3/4/6)', () => {
      expect(getPosMesaGridColumns(375)).toBe(2);
      expect(getPosMesaGridColumns(640)).toBe(3);
      expect(getPosMesaGridColumns(768)).toBe(4);
      expect(getPosMesaGridColumns(1279)).toBe(4);
      expect(getPosMesaGridColumns(1280)).toBe(6);
    });

    it('calcula columnas reales de ComanderoTablesScreen (2/3/4)', () => {
      expect(getComanderoMesaGridColumns(375)).toBe(2);
      expect(getComanderoMesaGridColumns(640)).toBe(3);
      expect(getComanderoMesaGridColumns(768)).toBe(4);
      expect(getComanderoMesaGridColumns(1440)).toBe(4);
    });
  });

  describe('moveTableScreenFocus', () => {
    it('salta en 1 solo toque FILTERS <-> TABLES sin paradas fantasma', () => {
      const down = moveTableScreenFocus(
        { zone: 'FILTERS', filterIdx: 2, tableIdx: 7 },
        'ArrowDown',
        { filtersCount: 4, tablesCount: 12, cols: 4 }
      );
      expect(down).toEqual({ zone: 'TABLES', filterIdx: 2, tableIdx: 0 });

      const upFromFirstRow = moveTableScreenFocus(
        { zone: 'TABLES', filterIdx: 2, tableIdx: 3 },
        'ArrowUp',
        { filtersCount: 4, tablesCount: 12, cols: 4 }
      );
      expect(upFromFirstRow).toEqual({ zone: 'FILTERS', filterIdx: 2, tableIdx: 3 });
    });

    it.each([2, 3, 4, 6])('navega 2D correctamente con %i columnas', (cols) => {
      const tablesCount = cols * 3;
      const down = moveTableScreenFocus(
        { zone: 'TABLES', filterIdx: 0, tableIdx: 1 },
        'ArrowDown',
        { filtersCount: 4, tablesCount, cols }
      );
      expect(down.zone).toBe('TABLES');
      expect(down.tableIdx).toBe(1 + cols);

      const up = moveTableScreenFocus(
        { zone: 'TABLES', filterIdx: 0, tableIdx: 1 + cols },
        'ArrowUp',
        { filtersCount: 4, tablesCount, cols }
      );
      expect(up.zone).toBe('TABLES');
      expect(up.tableIdx).toBe(1);
    });

    it('respeta límites de bordes en FILTERS y TABLES', () => {
      expect(
        moveTableScreenFocus(
          { zone: 'FILTERS', filterIdx: 0, tableIdx: 0 },
          'ArrowLeft',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'FILTERS', filterIdx: 0, tableIdx: 0 });

      expect(
        moveTableScreenFocus(
          { zone: 'FILTERS', filterIdx: 3, tableIdx: 0 },
          'ArrowRight',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'FILTERS', filterIdx: 3, tableIdx: 0 });

      expect(
        moveTableScreenFocus(
          { zone: 'FILTERS', filterIdx: 1, tableIdx: 0 },
          'ArrowUp',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'FILTERS', filterIdx: 1, tableIdx: 0 });

      expect(
        moveTableScreenFocus(
          { zone: 'FILTERS', filterIdx: 1, tableIdx: 0 },
          'ArrowDown',
          { filtersCount: 4, tablesCount: 0, cols: 4 }
        )
      ).toEqual({ zone: 'FILTERS', filterIdx: 1, tableIdx: 0 });

      expect(
        moveTableScreenFocus(
          { zone: 'TABLES', filterIdx: 0, tableIdx: 0 },
          'ArrowLeft',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'TABLES', filterIdx: 0, tableIdx: 0 });

      expect(
        moveTableScreenFocus(
          { zone: 'TABLES', filterIdx: 0, tableIdx: 7 },
          'ArrowRight',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'TABLES', filterIdx: 0, tableIdx: 7 });

      expect(
        moveTableScreenFocus(
          { zone: 'TABLES', filterIdx: 0, tableIdx: 6 },
          'ArrowDown',
          { filtersCount: 4, tablesCount: 8, cols: 4 }
        )
      ).toEqual({ zone: 'TABLES', filterIdx: 0, tableIdx: 7 });
    });
  });
});

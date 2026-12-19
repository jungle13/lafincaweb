export const TABLE_DIGIT_BUFFER_RESET_MS = 1500;

export type TableScreenFocusZone = 'FILTERS' | 'TABLES';
export type TableGridArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export interface TableScreenFocusState {
  zone: TableScreenFocusZone;
  filterIdx: number;
  tableIdx: number;
}

export interface TableScreenFocusCounts {
  filtersCount: number;
  tablesCount: number;
  cols: number;
}

/**
 * Columnas reales de `F2: MESAS` en `PosAppShell.tsx`:
 * `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6`
 */
export function getPosMesaGridColumns(windowWidth: number): number {
  if (windowWidth >= 1280) return 6;
  if (windowWidth >= 768) return 4;
  if (windowWidth >= 640) return 3;
  return 2;
}

/**
 * Columnas reales de mesas en `ComanderoTablesScreen.tsx`:
 * `grid-cols-2 sm:grid-cols-3 md:grid-cols-4`
 */
export function getComanderoMesaGridColumns(windowWidth: number): number {
  if (windowWidth >= 768) return 4;
  if (windowWidth >= 640) return 3;
  return 2;
}

/**
 * Concatena dígitos mientras transcurran menos de `resetMs` (por defecto 1500ms)
 * entre pulsaciones; pasado ese tiempo reinicia el buffer con el nuevo dígito.
 */
export function nextTableDigitBuffer(
  currentQuery: string,
  digit: string,
  elapsedMs: number,
  resetMs: number = TABLE_DIGIT_BUFFER_RESET_MS
): string {
  const cleanDigit = digit.replace(/\D/g, '').slice(0, 1);
  if (!cleanDigit) return currentQuery;
  const cleanCurrent = currentQuery.replace(/\D/g, '');
  if (!cleanCurrent || elapsedMs >= resetMs) {
    return cleanDigit;
  }
  return cleanCurrent + cleanDigit;
}

/**
 * Busca el índice de mesa priorizando coincidencia exacta por número
 * y luego coincidencia por prefijo textual del número.
 */
export function findMatchingTableIndex(
  mesas: ReadonlyArray<{ numero: number; nombre?: string }>,
  queryDigits: string
): number {
  const digits = queryDigits.replace(/\D/g, '');
  if (!digits || mesas.length === 0) return -1;

  const targetNum = Number(digits);
  const exactIdx = mesas.findIndex((m) => Number(m.numero) === targetNum);
  if (exactIdx >= 0) return exactIdx;

  return mesas.findIndex((m) => String(m.numero).startsWith(digits));
}

/**
 * Navegación 2D pura entre barra de filtros y grilla de mesas sin paradas fantasma.
 * - `ArrowDown` desde `FILTERS` baja en 1 toque a `TABLES` índice `0`.
 * - `ArrowUp` desde la primera fila de `TABLES` (`tableIdx < cols`) sube en 1 toque a `FILTERS`.
 */
export function moveTableScreenFocus(
  state: TableScreenFocusState,
  key: TableGridArrowKey,
  counts: TableScreenFocusCounts
): TableScreenFocusState {
  const cols = Math.max(1, Math.floor(counts.cols));
  const filtersCount = Math.max(0, Math.floor(counts.filtersCount));
  const tablesCount = Math.max(0, Math.floor(counts.tablesCount));

  const filterIdx =
    filtersCount > 0 ? Math.min(Math.max(0, state.filterIdx), filtersCount - 1) : 0;
  const tableIdx =
    tablesCount > 0 ? Math.min(Math.max(0, state.tableIdx), tablesCount - 1) : 0;

  if (state.zone === 'FILTERS') {
    if (key === 'ArrowLeft') {
      return {
        zone: 'FILTERS',
        filterIdx: Math.max(0, filterIdx - 1),
        tableIdx,
      };
    }
    if (key === 'ArrowRight') {
      return {
        zone: 'FILTERS',
        filterIdx: filtersCount > 0 ? Math.min(filtersCount - 1, filterIdx + 1) : 0,
        tableIdx,
      };
    }
    if (key === 'ArrowDown' && tablesCount > 0) {
      return {
        zone: 'TABLES',
        filterIdx,
        tableIdx: 0,
      };
    }
    return {
      zone: 'FILTERS',
      filterIdx,
      tableIdx,
    };
  }

  // zone === 'TABLES'
  if (tablesCount === 0) {
    return {
      zone: 'FILTERS',
      filterIdx,
      tableIdx: 0,
    };
  }

  if (key === 'ArrowLeft') {
    return {
      zone: 'TABLES',
      filterIdx,
      tableIdx: Math.max(0, tableIdx - 1),
    };
  }
  if (key === 'ArrowRight') {
    return {
      zone: 'TABLES',
      filterIdx,
      tableIdx: Math.min(tablesCount - 1, tableIdx + 1),
    };
  }
  if (key === 'ArrowDown') {
    return {
      zone: 'TABLES',
      filterIdx,
      tableIdx: Math.min(tablesCount - 1, tableIdx + cols),
    };
  }

  // ArrowUp
  if (tableIdx < cols) {
    return {
      zone: 'FILTERS',
      filterIdx,
      tableIdx,
    };
  }
  return {
    zone: 'TABLES',
    filterIdx,
    tableIdx: tableIdx - cols,
  };
}

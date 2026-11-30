/**
 * Utilidades de moneda colombiana (COP).
 * La moneda de mínima denominación circulante en Colombia es de $50 COP.
 */

export interface ColombianRoundingResult {
  original: number;
  rounded: number;
  adjustment: number;
}

/**
 * Aproxima un valor en pesos colombianos (COP) al múltiplo de $50 más cercano,
 * acorde con la moneda circulante mínima en Colombia ($50 COP).
 *
 * Ejemplos:
 * - 46.281 -> rounded: 46.300, adjustment: +19
 * - 46.274 -> rounded: 46.250, adjustment: -24
 * - 46.275 -> rounded: 46.300, adjustment: +25
 * - 31.560 -> rounded: 31.550, adjustment: -10
 */
export function roundToColombianCash50(amount: number): ColombianRoundingResult {
  const cleanOriginal = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  const rounded = Math.round(cleanOriginal / 50) * 50;
  return {
    original: cleanOriginal,
    rounded,
    adjustment: rounded - cleanOriginal,
  };
}

/**
 * Formatea un valor numérico o cadena de dígitos con puntos separadores de miles (es-CO).
 * Ej: 50000 -> "50.000", "1250000" -> "1.250.000", 0 -> "0", "" -> ""
 */
export function formatMilesCOP(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return Math.max(0, Math.round(value)).toLocaleString('es-CO');
  }
  const digits = String(value).replace(/\D+/g, '');
  if (!digits) return '';
  const num = Number(digits);
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('es-CO');
}

/**
 * Extrae el valor entero en pesos desde una cadena formateada con puntos de miles.
 * Ej: "50.000" -> 50000, "1.250.000" -> 1250000, "" -> 0
 */
export function parseMilesCOP(formatted: string | number | null | undefined): number {
  if (typeof formatted === 'number') return Number.isFinite(formatted) ? Math.max(0, Math.round(formatted)) : 0;
  if (!formatted) return 0;
  const digits = String(formatted).replace(/\D+/g, '');
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

const COLOMBIA_TZ = 'America/Bogota';

/**
 * Devuelve la fecha actual (o de un Date dado) en formato YYYY-MM-DD
 * usando siempre la zona horaria oficial de Colombia (America/Bogota, UTC-5),
 * evitando el desfase a partir de las 7:00 p. m. que produce toISOString() en UTC.
 */
export function getColombiaDateStr(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: COLOMBIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

/**
 * Formatea una fecha/hora ISO (o fallback legado "HH:MM" / "HH:MM:SS")
 * a hora local de Colombia (ej: "2:35:00 p. m."). Nunca retorna "" para horas legadas válidas.
 */
export function formatColombiaTime(input?: string | Date | null): string {
  if (!input) return '';
  if (typeof input === 'string') {
    const raw = input.trim();
    if (!raw) return '';
    const legacyMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
    if (legacyMatch) {
      const hh = Number(legacyMatch[1]);
      const mm = Number(legacyMatch[2]);
      const ss = legacyMatch[3] !== undefined ? Number(legacyMatch[3]) : 0;
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59) {
        const hh2 = String(hh).padStart(2, '0');
        const mm2 = String(mm).padStart(2, '0');
        const ss2 = String(ss).padStart(2, '0');
        const anchored = new Date(`2026-01-01T${hh2}:${mm2}:${ss2}-05:00`);
        if (!Number.isNaN(anchored.getTime())) {
          return new Intl.DateTimeFormat('es-CO', {
            timeZone: COLOMBIA_TZ,
            hour: 'numeric',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
          }).format(anchored);
        }
      }
    }
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: COLOMBIA_TZ,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(dt);
  }
  if (Number.isNaN(input.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: COLOMBIA_TZ,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(input);
}

/**
 * Sanitiza un valor de hora_apertura (ISO-8601 o string legado "HH:MM" / "HH:MM:SS" de outbox)
 * garantizando siempre un timestamp ISO-8601 válido anclado a America/Bogota (-05:00).
 */
export function sanitizeColombiaTimeToIso(
  input?: unknown,
  fechaRef?: string | null,
  fallbackNow: Date = new Date()
): string {
  const safeFallbackDate =
    typeof fechaRef === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaRef.trim())
      ? fechaRef.trim()
      : getColombiaDateStr(fallbackNow);

  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return input.toISOString();
  }

  if (typeof input === 'string') {
    const raw = input.trim();
    if (raw) {
      const legacyMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
      if (legacyMatch) {
        const hh = Number(legacyMatch[1]);
        const mm = Number(legacyMatch[2]);
        const ss = legacyMatch[3] !== undefined ? Number(legacyMatch[3]) : 0;
        if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59) {
          const hh2 = String(hh).padStart(2, '0');
          const mm2 = String(mm).padStart(2, '0');
          const ss2 = String(ss).padStart(2, '0');
          const dt = new Date(`${safeFallbackDate}T${hh2}:${mm2}:${ss2}-05:00`);
          if (!Number.isNaN(dt.getTime())) {
            return `${safeFallbackDate}T${hh2}:${mm2}:${ss2}-05:00`;
          }
        }
      } else {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
            return raw;
          }
          return parsed.toISOString();
        }
      }
    }
  }

  return fallbackNow.toISOString();
}

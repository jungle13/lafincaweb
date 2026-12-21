/**
 * Utilidades puras para gestión de clientes POS (cero imports de React ni Next.js).
 * Compatible con Next.js App Router, Vite Desktop (Tauri) y Vite Comandero.
 */

export interface PosClienteLike {
  id: string;
  nombre: string;
  telefono?: string | null;
  telefono_normalizado?: string | null;
  direccion?: string | null;
  barrio?: string | null;
  notas?: string | null;
  activo?: boolean;
}

export interface ValidatePosClienteInputParams {
  nombre?: string | null;
  telefono?: string | null;
  direccion?: string | null;
  notas?: string | null;
}

export interface ValidatePosClienteResult {
  valid: boolean;
  error?: string;
  nombre: string;
  telefono: string;
  telefono_normalizado: string;
  direccion: string;
  notas: string;
}

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuidV4(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4_REGEX.test(value.trim());
}

/**
 * Extrae únicamente dígitos canónicos de un teléfono.
 */
export function normalizePhoneDigits(telefono?: string | null): string {
  return String(telefono ?? '').replace(/\D/g, '');
}

/**
 * Normaliza texto para búsquedas sin tildes ni distinción de mayúsculas.
 */
export function normalizeSearchText(text?: string | null): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Valida entrada mínima de cliente POS:
 * - nombre obligatorio >= 2 caracteres
 * - telefono obligatorio con >= 7 dígitos normalizados
 * - direccion y notas opcionales
 */
export function validatePosClienteInput(
  input: ValidatePosClienteInputParams
): ValidatePosClienteResult {
  const nombre = String(input?.nombre ?? '').trim();
  const telefono = String(input?.telefono ?? '').trim();
  const telefono_normalizado = normalizePhoneDigits(telefono);
  const direccion = String(input?.direccion ?? '').trim();
  const notas = String(input?.notas ?? '').trim();

  if (nombre.length < 2) {
    return {
      valid: false,
      error: 'El nombre del cliente es obligatorio (mínimo 2 caracteres).',
      nombre,
      telefono,
      telefono_normalizado,
      direccion,
      notas,
    };
  }

  if (telefono_normalizado.length < 7) {
    return {
      valid: false,
      error: 'El teléfono del cliente es obligatorio (mínimo 7 dígitos).',
      nombre,
      telefono,
      telefono_normalizado,
      direccion,
      notas,
    };
  }

  return {
    valid: true,
    nombre,
    telefono,
    telefono_normalizado,
    direccion,
    notas,
  };
}

/**
 * Busca un cliente duplicado por teléfono normalizado (>= 7 dígitos).
 * Si se indica excludeId, ignora esa ficha (útil al editar).
 */
export function findDuplicateClienteByPhone<T extends PosClienteLike>(
  clientes: ReadonlyArray<T>,
  telefono?: string | null,
  excludeId?: string | null
): T | null {
  const targetDigits = normalizePhoneDigits(telefono);
  if (targetDigits.length < 7) return null;
  const cleanExclude = String(excludeId ?? '').trim();

  for (const cliente of clientes) {
    if (!cliente) continue;
    if (cleanExclude && String(cliente.id).trim() === cleanExclude) continue;
    const candidateDigits = normalizePhoneDigits(
      cliente.telefono_normalizado || cliente.telefono
    );
    if (candidateDigits.length >= 7 && candidateDigits === targetDigits) {
      return cliente;
    }
  }
  return null;
}

/**
 * Búsqueda simultánea por nombre (sin tildes / case-insensitive) o teléfono normalizado.
 */
export function searchPosClientes<T extends PosClienteLike>(
  clientes: ReadonlyArray<T>,
  query?: string | null
): T[] {
  const rawQuery = String(query ?? '').trim();
  if (!rawQuery) return [...clientes];

  const textQuery = normalizeSearchText(rawQuery);
  const textTokens = textQuery ? textQuery.split(/\s+/).filter(Boolean) : [];
  const digitsQuery = normalizePhoneDigits(rawQuery);

  return clientes.filter((c) => {
    if (!c) return false;
    const normName = normalizeSearchText(c.nombre);
    const nameMatch =
      textTokens.length > 0 && textTokens.every((tok) => normName.includes(tok));
    const phoneDigits = normalizePhoneDigits(c.telefono_normalizado || c.telefono);
    const phoneMatch = digitsQuery.length > 0 && phoneDigits.includes(digitsQuery);
    return nameMatch || phoneMatch;
  });
}

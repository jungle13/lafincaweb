/**
 * Motor puro de autenticación y unicidad de PIN de 4 dígitos para Comanderas.
 * CERO imports de react o next/*. Compatible con Node, Vitest, Next.js y Vite/Tauri.
 */

import { hashWaiterPin } from './posMultiTerminal';

export const FOUR_DIGIT_PIN_REGEX = /^\d{4}$/;

export const TRIVIAL_FOUR_DIGIT_PINS: ReadonlySet<string> = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '1234',
  '4321',
]);

export interface OperarioPinRecord {
  id?: string | null;
  username?: string | null;
  nombre_cajero?: string | null;
  pos_pin?: string | number | null;
  password_pin?: string | number | null;
  activo?: boolean | null;
}

export interface OperarioPinAuthCandidate {
  id: string;
  username?: string | null;
  nombre_cajero?: string | null;
  cargo_area?: string | null;
  rol_sistema?: string | null;
  pin_hash?: string | null;
  has_pin?: boolean | null;
  acceso_comandas?: boolean | null;
  acceso_admin_total?: boolean | null;
  acceso_pos_caja?: boolean | null;
  es_domiciliario?: boolean | null;
  aplica_consumo_personal?: boolean | null;
  activo?: boolean | null;
}

export type ResolveWaiterPinErrorCode =
  | 'INVALID_PIN'
  | 'AMBIGUOUS_PIN'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'EMPTY_DIRECTORY';

export type ResolveWaiterByPinResult<T extends OperarioPinAuthCandidate = OperarioPinAuthCandidate> =
  | { ok: true; waiter: T }
  | { ok: false; code: ResolveWaiterPinErrorCode; error: string };

export const AMBIGUOUS_PIN_ERROR_MESSAGE =
  'PIN duplicado entre varios usuarios. Pide al Administrador asignar un PIN único en Administración POS.';

export function isValidFourDigitPin(pin: unknown): boolean {
  if (typeof pin !== 'string' && typeof pin !== 'number') return false;
  return FOUR_DIGIT_PIN_REGEX.test(String(pin).trim());
}

/**
 * Obtiene el PIN efectivo de 4 dígitos de un operario:
 * - Si `pos_pin` está presente, lo usa únicamente si cumple `^\d{4}$` (sin caer a `password_pin`).
 * - Si `pos_pin` está vacío, usa `password_pin` únicamente si cumple `^\d{4}$`.
 */
export function extractEffectiveOperarioPosPin(
  row: OperarioPinRecord | null | undefined
): string | null {
  if (!row) return null;
  const rawPosPin = String(row.pos_pin ?? '').trim();
  if (rawPosPin.length > 0) {
    return isValidFourDigitPin(rawPosPin) ? rawPosPin : null;
  }
  const rawPwdPin = String(row.password_pin ?? '').trim();
  return isValidFourDigitPin(rawPwdPin) ? rawPwdPin : null;
}

/**
 * Busca si otro usuario activo ya tiene asignado el mismo PIN efectivo de 4 dígitos.
 */
export function findDuplicatePosPinConflict<T extends OperarioPinRecord>(
  existingUsers: ReadonlyArray<T>,
  candidatePin: unknown,
  excludeUserId?: string | null
): T | null {
  if (!isValidFourDigitPin(candidatePin)) return null;
  const cleanCandidate = String(candidatePin).trim();
  const excludeId = String(excludeUserId ?? '').trim();

  for (const user of existingUsers) {
    if (!user || user.activo === false) continue;
    const userId = String(user.id ?? '').trim();
    if (excludeId && userId === excludeId) continue;
    const effectivePin = extractEffectiveOperarioPosPin(user);
    if (effectivePin === cleanCandidate) {
      return user;
    }
  }
  return null;
}

/**
 * Devuelve el conjunto de IDs de usuarios activos que comparten el mismo PIN efectivo de 4 dígitos.
 */
export function findConflictingOperarioIds(
  users: ReadonlyArray<OperarioPinRecord>
): Set<string> {
  const byPin = new Map<string, string[]>();
  for (const user of users) {
    if (!user || user.activo === false) continue;
    const id = String(user.id ?? '').trim();
    if (!id) continue;
    const effectivePin = extractEffectiveOperarioPosPin(user);
    if (!effectivePin) continue;
    const list = byPin.get(effectivePin);
    if (list) list.push(id);
    else byPin.set(effectivePin, [id]);
  }
  const conflicted = new Set<string>();
  byPin.forEach((ids) => {
    if (ids.length > 1) {
      for (const id of ids) conflicted.add(id);
    }
  });
  return conflicted;
}

/**
 * Genera un PIN aleatorio de 4 dígitos libre de colisiones, evitando secuencias triviales.
 */
export function generateSuggestedUniqueFourDigitPin(
  usedPins: ReadonlyArray<string | null | undefined> | ReadonlySet<string | null | undefined>
): string {
  const used = new Set<string>();
  usedPins.forEach((raw) => {
    if (isValidFourDigitPin(raw)) {
      used.add(String(raw).trim());
    }
  });

  for (let attempt = 0; attempt < 5000; attempt += 1) {
    const n = Math.floor(Math.random() * 10000);
    const candidate = String(n).padStart(4, '0');
    if (TRIVIAL_FOUR_DIGIT_PINS.has(candidate) || used.has(candidate)) continue;
    return candidate;
  }

  for (let n = 102; n <= 9998; n += 1) {
    const candidate = String(n).padStart(4, '0');
    if (TRIVIAL_FOUR_DIGIT_PINS.has(candidate) || used.has(candidate)) continue;
    return candidate;
  }

  return '2580';
}

/**
 * Resuelve un mesero/operario elegible para comandera usando únicamente su PIN de 4 dígitos
 * contra los hashes SHA-256 (`pospin:{id}:{pin}`) del directorio local.
 */
export async function resolveWaiterByFourDigitPinLocal<
  T extends OperarioPinAuthCandidate,
>(
  pin: unknown,
  operarios: ReadonlyArray<T>
): Promise<ResolveWaiterByPinResult<T>> {
  const cleanPin = String(pin ?? '').trim();
  if (!isValidFourDigitPin(cleanPin)) {
    return {
      ok: false,
      code: 'INVALID_PIN',
      error: 'El PIN debe ser de exactamente 4 dígitos numéricos.',
    };
  }

  if (!Array.isArray(operarios) || operarios.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_DIRECTORY',
      error: 'No hay usuarios cargados localmente. Verifica la conexión e intenta de nuevo.',
    };
  }

  const eligibleMatches: T[] = [];
  let matchedWithoutPermission = false;

  for (const op of operarios) {
    if (!op || !op.id || op.activo === false) continue;
    const storedHash = String(op.pin_hash ?? '').trim();
    if (!storedHash) continue;

    const candidateHash = await hashWaiterPin(String(op.id), cleanPin);
    if (storedHash.toLowerCase() !== candidateHash.toLowerCase()) continue;

    const isEligible =
      Boolean(op.acceso_comandas || op.acceso_admin_total) && !op.es_domiciliario;

    if (isEligible) {
      eligibleMatches.push(op);
    } else {
      matchedWithoutPermission = true;
    }
  }

  if (eligibleMatches.length === 1) {
    return { ok: true, waiter: eligibleMatches[0] };
  }

  if (eligibleMatches.length > 1) {
    return {
      ok: false,
      code: 'AMBIGUOUS_PIN',
      error: AMBIGUOUS_PIN_ERROR_MESSAGE,
    };
  }

  if (matchedWithoutPermission) {
    return {
      ok: false,
      code: 'INSUFFICIENT_PERMISSIONS',
      error: 'Este usuario no tiene permiso para ingresar en comanderas.',
    };
  }

  return {
    ok: false,
    code: 'INVALID_PIN',
    error: 'PIN incorrecto. Verifica e intenta de nuevo.',
  };
}

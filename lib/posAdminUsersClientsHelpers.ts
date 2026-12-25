/**
 * Helpers puros para administración unificada de Usuarios (Personal + Roles)
 * y Clientes POS (con cruce determinístico de saldo en cartera).
 *
 * CERO imports de React ni next/*. Compatible con Node, Vitest, Next.js y Vite/Tauri.
 */

import { normalizePhoneDigits, normalizeSearchText } from './posClientesUtils';

export interface OperarioCredentialsInput {
  password_pin?: string | null;
  password_sistema?: string | null;
  pos_pin?: string | null;
  isCreate: boolean;
}

export interface OperarioCredentialsFields {
  password_pin?: string;
  password_sistema?: string;
  pos_pin?: string;
}

export type ResolveOperarioCredentialsResult =
  | { valid: true; fields: OperarioCredentialsFields }
  | { valid: false; error: string };

/**
 * Resuelve las credenciales de un operario para POST/PUT:
 * - Clave unificada: si llega `password_pin` (sin `password_sistema`), llena
 *   `password_sistema`, `password_pin` y `pos_pin` (o respeta `pos_pin` separado
 *   si se envía explícitamente).
 * - PIN POS diferenciado opcional: si llega `pos_pin` explícito distinto, debe
 *   ser numérico de al menos 4 dígitos.
 * - En PUT (`isCreate: false`): omite campos vacíos para preservar claves existentes.
 */
export function resolveOperarioCredentialsPayload(
  input: OperarioCredentialsInput
): ResolveOperarioCredentialsResult {
  const rawUnified = String(input?.password_pin ?? '').trim();
  const rawSistema = String(input?.password_sistema ?? '').trim();
  const rawPosPin = String(input?.pos_pin ?? '').trim();

  const hasSistemaOrUnified = rawSistema.length > 0 || rawUnified.length > 0;
  const effectivePassword = rawSistema.length > 0 ? rawSistema : rawUnified;

  if (input.isCreate && !hasSistemaOrUnified && rawPosPin.length === 0) {
    return {
      valid: false,
      error: 'La contraseña / PIN es obligatoria (mínimo 4 caracteres).',
    };
  }

  if (hasSistemaOrUnified && effectivePassword.length < 4) {
    return {
      valid: false,
      error: 'La contraseña de acceso debe tener al menos 4 caracteres.',
    };
  }

  if (rawPosPin.length > 0) {
    if (!/^\d{4,}$/.test(rawPosPin)) {
      return {
        valid: false,
        error: 'El PIN POS independiente debe ser numérico de al menos 4 dígitos.',
      };
    }
  }

  const fields: OperarioCredentialsFields = {};

  if (rawSistema.length > 0) {
    fields.password_sistema = effectivePassword;
    if (rawPosPin.length > 0) {
      fields.pos_pin = rawPosPin;
      fields.password_pin = rawUnified.length > 0 ? rawUnified : effectivePassword;
    } else if (input.isCreate) {
      fields.pos_pin = effectivePassword;
      fields.password_pin = effectivePassword;
    } else if (rawUnified.length > 0) {
      fields.password_pin = rawUnified;
    }
  } else if (rawUnified.length > 0) {
    fields.password_pin = rawUnified;
    fields.password_sistema = rawUnified;
    fields.pos_pin = rawPosPin.length > 0 ? rawPosPin : rawUnified;
  } else if (rawPosPin.length > 0) {
    // Solo se actualiza el PIN POS independiente en PUT (o creación rara con solo PIN)
    fields.pos_pin = rawPosPin;
    if (input.isCreate) {
      fields.password_pin = rawPosPin;
      fields.password_sistema = rawPosPin;
    }
  }

  return { valid: true, fields };
}

export interface PosClienteAdminRecord {
  id: string;
  nombre: string;
  telefono?: string | null;
  telefono_normalizado?: string | null;
  direccion?: string | null;
  barrio?: string | null;
  correo?: string | null;
  notas?: string | null;
  etiqueta?: string | null;
  activo?: boolean;
  total_pedidos?: number | null;
  total_comprado?: number | null;
  ultima_compra_at?: string | null;
  updated_at?: string | null;
  saldo_cartera?: number;
}

export interface SaldoCreditoRpcRow {
  cliente_id?: string | null;
  cliente_nombre?: string | null;
  cliente_telefono?: string | null;
  saldo?: number | string | null;
}

/**
 * Cruza clientes de `pos_clientes` con saldos de `rpc_saldos_creditos_clientes`
 * usando la regla determinística:
 *   1) `cliente_id`
 *   2) `telefono_normalizado` (cuando el row RPC no trae `cliente_id`, >= 7 dígitos)
 *   3) `nombre` normalizado (cuando el row RPC no trae `cliente_id` ni teléfono >= 7)
 */
export function enrichClientesWithSaldoCartera<T extends PosClienteAdminRecord>(
  clientes: ReadonlyArray<T>,
  saldosRows: ReadonlyArray<SaldoCreditoRpcRow> | null | undefined
): Array<T & { saldo_cartera: number }> {
  const safeSaldos = Array.isArray(saldosRows) ? saldosRows : [];

  return clientes.map((cliente) => {
    const targetId = String(cliente?.id ?? '').trim();
    const targetPhone = normalizePhoneDigits(
      cliente?.telefono_normalizado || cliente?.telefono
    );
    const targetName = normalizeSearchText(cliente?.nombre);

    let matchedSaldo = 0;
    for (const row of safeSaldos) {
      if (!row) continue;
      const rowId = String(row.cliente_id ?? '').trim();
      const rowPhone = normalizePhoneDigits(row.cliente_telefono);
      const rowName = normalizeSearchText(row.cliente_nombre);

      const idMatch = Boolean(targetId && rowId && targetId === rowId);
      const phoneMatch =
        !rowId &&
        targetPhone.length >= 7 &&
        rowPhone.length >= 7 &&
        targetPhone === rowPhone;
      const nameMatch =
        !rowId &&
        rowPhone.length < 7 &&
        Boolean(targetName && rowName && targetName === rowName);

      if (idMatch || phoneMatch || nameMatch) {
        matchedSaldo += Math.max(0, Number(row.saldo || 0));
      }
    }

    return {
      ...cliente,
      saldo_cartera: Math.max(0, Math.round(matchedSaldo)),
    };
  });
}

export type CanDeactivateOrDeleteClienteResult =
  | { allowed: true }
  | { allowed: false; code: 'PENDING_CREDIT_BALANCE'; error: string };

/**
 * Bloquea desactivar o eliminar clientes con saldo pendiente en cartera (> 0).
 */
export function canDeactivateOrDeleteCliente(
  saldoCartera?: number | string | null
): CanDeactivateOrDeleteClienteResult {
  const numericSaldo = Number(saldoCartera || 0);
  if (Number.isFinite(numericSaldo) && numericSaldo > 0) {
    return {
      allowed: false,
      code: 'PENDING_CREDIT_BALANCE',
      error: 'No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera',
    };
  }
  return { allowed: true };
}

export type ClientesAdminStatusFilter = 'ACTIVOS' | 'CON_SALDO' | 'INACTIVOS' | 'TODOS';

export interface FilterClientesAdminOptions {
  query?: string | null;
  statusFilter?: ClientesAdminStatusFilter | string | null;
}

/**
 * Filtra clientes POS en panel administrativo por texto (nombre, teléfono,
 * dirección o barrio) y estado (`ACTIVOS` | `CON_SALDO` | `INACTIVOS` | `TODOS`).
 */
export function filterClientesAdmin<T extends PosClienteAdminRecord>(
  clientes: ReadonlyArray<T>,
  options: FilterClientesAdminOptions = {}
): T[] {
  const status = String(options.statusFilter || 'ACTIVOS').trim().toUpperCase();
  const rawQuery = String(options.query || '').trim();
  const normQuery = normalizeSearchText(rawQuery);
  const digitsQuery = normalizePhoneDigits(rawQuery);
  const tokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];

  return clientes.filter((c) => {
    if (!c) return false;
    const isActive = c.activo !== false;
    const saldo = Math.max(0, Number(c.saldo_cartera || 0));

    if (status === 'ACTIVOS' && !isActive) return false;
    if (status === 'INACTIVOS' && isActive) return false;
    if (status === 'CON_SALDO' && saldo <= 0) return false;

    if (!rawQuery) return true;

    const haystack = normalizeSearchText(
      [c.nombre, c.direccion, c.barrio, c.etiqueta].filter(Boolean).join(' ')
    );
    const textMatch =
      tokens.length > 0 && tokens.every((tok) => haystack.includes(tok));
    const phoneDigits = normalizePhoneDigits(c.telefono_normalizado || c.telefono);
    const phoneMatch = digitsQuery.length > 0 && phoneDigits.includes(digitsQuery);

    return textMatch || phoneMatch;
  });
}

export interface OperarioAdminRecord {
  id: string;
  username: string;
  nombre_cajero: string;
  cargo_area?: string | null;
  rol_sistema?: string | null;
  telefono?: string | null;
  correo?: string | null;
  caja_predeterminada?: string | null;
  activo?: boolean;
  has_pos_pin?: boolean;
  has_password?: boolean;
  has_valid_4digit_pin?: boolean;
  pin_conflict?: boolean;
}

export type OperariosAdminStatusFilter = 'ACTIVOS' | 'INACTIVOS' | 'TODOS';

export interface FilterOperariosAdminOptions {
  query?: string | null;
  cargoFilter?: string | null;
  statusFilter?: OperariosAdminStatusFilter | string | null;
}

/**
 * Filtra operarios/usuarios por texto (nombre, @usuario o teléfono), cargo
 * y estado (`ACTIVOS` | `INACTIVOS` | `TODOS`).
 */
export function filterOperariosAdmin<T extends OperarioAdminRecord>(
  operarios: ReadonlyArray<T>,
  options: FilterOperariosAdminOptions = {}
): T[] {
  const status = String(options.statusFilter || 'ACTIVOS').trim().toUpperCase();
  const cargoFilter = normalizeSearchText(options.cargoFilter || 'TODOS');
  const rawQuery = String(options.query || '').trim().replace(/^@+/, '');
  const normQuery = normalizeSearchText(rawQuery);
  const digitsQuery = normalizePhoneDigits(rawQuery);
  const tokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];

  return operarios.filter((op) => {
    if (!op) return false;
    const isActive = op.activo !== false;

    if (status === 'ACTIVOS' && !isActive) return false;
    if (status === 'INACTIVOS' && isActive) return false;

    if (cargoFilter && cargoFilter !== 'todos') {
      const opCargo = normalizeSearchText(op.cargo_area);
      if (opCargo !== cargoFilter) return false;
    }

    if (!rawQuery) return true;

    const haystack = normalizeSearchText(
      [op.nombre_cajero, op.username, op.cargo_area].filter(Boolean).join(' ')
    );
    const textMatch =
      tokens.length > 0 && tokens.every((tok) => haystack.includes(tok));
    const phoneDigits = normalizePhoneDigits(op.telefono);
    const phoneMatch = digitsQuery.length > 0 && phoneDigits.includes(digitsQuery);

    return textMatch || phoneMatch;
  });
}

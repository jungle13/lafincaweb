import { SUPER_ADMIN_USERNAMES, type CargoPermissions } from '@/lib/rbacPermissions';

export interface OrphanOpenShiftInfo {
  id: string;
  fecha: string;
  numero_turno: number;
  caja_nombre: string;
  usuario_cajero: string;
  monto_inicial: number;
  hora_apertura: string | null;
}

export interface ShiftResolutionUserLike {
  username?: string | null;
  name?: string | null;
  role?: string | null;
  permissions?: Partial<CargoPermissions> | null;
}

export interface OpenShiftBasePayload {
  caja_id: string;
  caja_nombre: string;
  password?: string;
  cashier_username: string;
  cashier_password?: string;
  efectivo_inicial: number;
  device_id: string;
  ip_local: string;
  sesion_id?: string;
  fecha?: string;
}

export interface ForceCloseOpenShiftPayload extends OpenShiftBasePayload {
  forzar_cierre_previo: true;
  supervisor_pin?: string;
  autorizado_por?: string;
}

export function extractOrphanOpenShiftInfo(
  raw: Record<string, unknown> | null | undefined
): OrphanOpenShiftInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const fecha = String(raw.fecha || '').trim();
  if (!id || !fecha) return null;

  const numeroTurnoRaw = Number(raw.numero_turno ?? 1);
  const numero_turno = Number.isFinite(numeroTurnoRaw) && numeroTurnoRaw > 0 ? Math.trunc(numeroTurnoRaw) : 1;
  const caja_nombre = String(raw.caja_nombre || 'CAJA PRINCIPAL').trim() || 'CAJA PRINCIPAL';
  const usuario_cajero = String(raw.cajero_nombre || raw.usuario_cajero || raw.usuario_username || 'Cajero').trim() || 'Cajero';
  const montoRaw = Number(raw.efectivo_inicial ?? raw.monto_inicial ?? raw.base_inicial ?? 0);
  const monto_inicial = Number.isFinite(montoRaw) ? montoRaw : 0;
  const hora_apertura = raw.hora_apertura ? String(raw.hora_apertura).trim() || null : null;

  return {
    id,
    fecha,
    numero_turno,
    caja_nombre,
    usuario_cajero,
    monto_inicial,
    hora_apertura,
  };
}

export function formatOrphanShiftBannerMessage(orphan: OrphanOpenShiftInfo): string {
  return `La caja ${orphan.caja_nombre} conserva abierto el Turno #${orphan.numero_turno} del ${orphan.fecha} (abierto por ${orphan.usuario_cajero}). Elige cómo resolverlo antes de operar el día de hoy.`;
}

export function formatOrphanShiftConflictMessage(orphan: OrphanOpenShiftInfo): string {
  return `La caja "${orphan.caja_nombre}" tiene un turno abierto sin cerrar de la fecha ${orphan.fecha} (Turno #${orphan.numero_turno}, abierto por ${orphan.usuario_cajero}). Retómalo para hacer Corte Z o solicita cierre administrativo autorizado.`;
}

export function canDirectForceCloseOrphanShift(
  user: ShiftResolutionUserLike | null | undefined
): boolean {
  if (!user) return false;
  const cleanRole = String(user.role || '').trim().toUpperCase();
  if (cleanRole === 'ADMIN' || cleanRole === 'GESTOR') return true;
  if (user.permissions?.acceso_admin_total === true) return true;
  const cleanUsername = String(user.username || '').trim().toLowerCase();
  if (cleanUsername && (SUPER_ADMIN_USERNAMES as readonly string[]).includes(cleanUsername)) {
    return true;
  }
  return false;
}

export function requiresPinForForceClose(
  user: ShiftResolutionUserLike | null | undefined
): boolean {
  return !canDirectForceCloseOrphanShift(user);
}

export function buildForceCloseOpenShiftPayload(
  base: OpenShiftBasePayload,
  options?: {
    supervisor_pin?: string | null;
    autorizado_por?: string | null;
  }
): ForceCloseOpenShiftPayload {
  const payload: ForceCloseOpenShiftPayload = {
    ...base,
    forzar_cierre_previo: true,
  };
  const pin = String(options?.supervisor_pin || '').trim();
  if (pin) {
    payload.supervisor_pin = pin;
  }
  const autorizadoPor = String(options?.autorizado_por || '').trim();
  if (autorizadoPor) {
    payload.autorizado_por = autorizadoPor;
  }
  return payload;
}

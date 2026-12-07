import { createHash, randomBytes } from 'crypto';

export const PRINCIPAL_HEARTBEAT_MAX_AGE_MS = 300_000;

export function generateDeviceToken(): string {
  return `eliana_dt_${randomBytes(24).toString('hex')}`;
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(`eliana:device-token:${token.trim()}`).digest('hex');
}

export function generatePairingCode(seed = ''): string {
  const raw = createHash('sha256')
    .update(`${seed}:${Date.now()}:${randomBytes(8).toString('hex')}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return raw;
}

export interface BridgeGuardInput {
  terminalFound: boolean;
  terminalActiva: boolean;
  allowCloudMobile: boolean;
  tokenMatches: boolean;
  hasOpenShift: boolean;
  principalLastSeenIso: string | null;
  nowMs?: number;
}

export type BridgeGuardResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      code:
        | 'UNBOUND_TERMINAL'
        | 'TERMINAL_INACTIVE'
        | 'CLOUD_MOBILE_DISABLED'
        | 'NO_OPEN_SHIFT'
        | 'RESTAURANT_OFFLINE';
      error: string;
    };

export function isPrincipalOnlineByHeartbeat(
  principalLastSeenIso: string | null,
  nowMs = Date.now()
): boolean {
  if (!principalLastSeenIso) return false;
  const ts = Date.parse(principalLastSeenIso);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= PRINCIPAL_HEARTBEAT_MAX_AGE_MS;
}

export function evaluateBridgeGuards(input: BridgeGuardInput): BridgeGuardResult {
  if (!input.terminalFound || !input.tokenMatches) {
    return {
      ok: false,
      status: 401,
      code: 'UNBOUND_TERMINAL',
      error: 'Este dispositivo fue liberado o su token expiró. Vuelve a vincular la comandera.',
    };
  }
  if (!input.terminalActiva) {
    return {
      ok: false,
      status: 403,
      code: 'TERMINAL_INACTIVE',
      error: 'Esta comandera está desactivada en Administración POS.',
    };
  }
  if (!input.allowCloudMobile) {
    return {
      ok: false,
      status: 403,
      code: 'CLOUD_MOBILE_DISABLED',
      error: 'Esta comandera tiene deshabilitado el acceso móvil en la nube.',
    };
  }
  if (!input.hasOpenShift) {
    return {
      ok: false,
      status: 409,
      code: 'NO_OPEN_SHIFT',
      error: 'No hay turno de caja abierto en el restaurante. Abre turno en Caja Principal primero.',
    };
  }
  // Mientras haya turno abierto en el restaurante, permitir operar por Puente Seguro Híbrido
  // incluso ante microcortes del heartbeat de Caja Principal o AP Isolation del router.
  return { ok: true };
}

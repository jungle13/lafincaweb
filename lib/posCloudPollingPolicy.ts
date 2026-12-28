/**
 * Motor puro de politica de polling, backoff exponencial y frescura Cloud (WP-CLOUD-OPT-01).
 * Cero imports de React o next/* para uso seguro en Web, Desktop Tauri y APK Android.
 */

export const POS_CLOUD_POLL_ACTIVE_MS = 30_000;
export const POS_CLOUD_POLL_IDLE_MS = 180_000;
export const POS_CLOUD_POLL_FALLBACK_ACTIVE_MS = 20_000;

export const PRINCIPAL_KEEPALIVE_OPEN_SHIFT_MS = 60_000;
export const PRINCIPAL_KEEPALIVE_IDLE_MS = 180_000;

export const COMANDERO_POLL_LAN_MS = 25_000;
export const COMANDERO_POLL_CLOUD_ACTIVE_MS = 12_000;
export const COMANDERO_POLL_CLOUD_PIN_MS = 45_000;
export const COMANDERO_POLL_OFFLINE_BASE_MS = 15_000;
export const COMANDERO_POLL_OFFLINE_MAX_MS = 120_000;

export const CLOUD_RETRY_BASE_MS = 15_000;
export const CLOUD_RETRY_MAX_MS = 300_000;
export const FOCUS_REFRESH_MIN_COOLDOWN_MS = 15_000;

export const POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS = 12_000;
export const COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS = 15_000;
export const POS_ONLINE_EVENT_RETRY_DELAYS_MS = [300, 2_500, 6_000, 12_000] as const;

export type PosTerminalRole = 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
export type ComanderoTransportMode =
  | 'LAN_CONNECTED'
  | 'CLOUD_CONNECTED'
  | 'RESTAURANT_OFFLINE'
  | 'WAITING_ESTABLISHMENT_WIFI';

export interface PosCloudPollIntervalInput {
  isLanHostedWeb: boolean;
  usesPrimaryLanBusFirst: boolean;
  lanHostReachable: boolean;
  rolTerminal: PosTerminalRole;
  hasOpenShift: boolean;
  isStandby: boolean;
  isWaiterPinGate: boolean;
  documentHidden: boolean;
  isOnline: boolean;
}

export interface PrincipalKeepaliveIntervalInput {
  isPrincipal: boolean;
  isActivePosView: boolean;
  isStandby: boolean;
  documentHidden: boolean;
  hasOpenShiftOwner: boolean;
}

export interface ComanderoPollIntervalInput {
  transportMode: ComanderoTransportMode;
  hasActiveWaiter: boolean;
  isStandby: boolean;
  documentHidden: boolean;
  consecutiveMisses: number;
}

export interface OutboxRetryEntry {
  count: number;
  nextRetryAt: number;
}

export function resolvePosCloudPollIntervalMs(
  input: PosCloudPollIntervalInput
): number | null {
  if (input.isLanHostedWeb) return null;
  if (input.usesPrimaryLanBusFirst && input.lanHostReachable) return null;

  if (input.rolTerminal === 'PRINCIPAL') {
    if ((input.isStandby || input.documentHidden) && !input.hasOpenShift) {
      return null;
    }
    if (input.documentHidden && input.hasOpenShift) {
      return POS_CLOUD_POLL_IDLE_MS;
    }
    if (!input.hasOpenShift || input.isStandby) {
      return POS_CLOUD_POLL_IDLE_MS;
    }
    return POS_CLOUD_POLL_ACTIVE_MS;
  }

  // Terminales secundarios / comandera PC en fallback Cloud (LAN :4545 no responde)
  if (input.isStandby || input.documentHidden) {
    return null;
  }
  if (input.isWaiterPinGate || !input.hasOpenShift) {
    return POS_CLOUD_POLL_IDLE_MS;
  }
  return POS_CLOUD_POLL_FALLBACK_ACTIVE_MS;
}

export function resolvePrincipalKeepaliveIntervalMs(
  input: PrincipalKeepaliveIntervalInput
): number | null {
  if (!input.isPrincipal || input.isActivePosView) {
    return null;
  }
  if ((input.isStandby || input.documentHidden) && !input.hasOpenShiftOwner) {
    return null;
  }
  if (input.hasOpenShiftOwner) {
    return PRINCIPAL_KEEPALIVE_OPEN_SHIFT_MS;
  }
  return PRINCIPAL_KEEPALIVE_IDLE_MS;
}

export function resolveComanderoPollIntervalMs(
  input: ComanderoPollIntervalInput
): number | null {
  if (input.isStandby || input.documentHidden) {
    return null;
  }
  if (input.transportMode === 'LAN_CONNECTED') {
    return COMANDERO_POLL_LAN_MS;
  }
  if (input.transportMode === 'CLOUD_CONNECTED') {
    return input.hasActiveWaiter
      ? COMANDERO_POLL_CLOUD_ACTIVE_MS
      : COMANDERO_POLL_CLOUD_PIN_MS;
  }
  const misses = Math.max(0, Math.min(3, Math.floor(input.consecutiveMisses || 0)));
  return Math.min(
    COMANDERO_POLL_OFFLINE_MAX_MS,
    COMANDERO_POLL_OFFLINE_BASE_MS * Math.pow(2, misses)
  );
}

export function computeCloudRetryBackoffMs(
  failureCount: number,
  baseMs = CLOUD_RETRY_BASE_MS,
  maxMs = CLOUD_RETRY_MAX_MS
): number {
  const safeFailures = Math.max(1, Math.floor(failureCount || 1));
  const safeBase = Math.max(1000, baseMs);
  const safeMax = Math.max(safeBase, maxMs);
  const exponent = Math.min(10, safeFailures - 1);
  return Math.min(safeMax, safeBase * Math.pow(2, exponent));
}

function extractOutboxOpId(op: Record<string, unknown>): string | null {
  const raw = op.id ?? op.op_id ?? op.opId ?? op.client_op_id ?? op.idempotency_key;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return null;
}

export function getEarliestOutboxReadyAtMs(
  ops: ReadonlyArray<Record<string, unknown>>,
  retryMap: ReadonlyMap<string, OutboxRetryEntry>
): number | null {
  if (!ops || ops.length === 0) return null;

  let earliest: number | null = null;
  for (const op of ops) {
    const id = extractOutboxOpId(op);
    const entry = id ? retryMap.get(id) : undefined;
    if (!entry || entry.nextRetryAt <= 0) {
      return 0;
    }
    if (earliest === null || entry.nextRetryAt < earliest) {
      earliest = entry.nextRetryAt;
    }
  }
  return earliest;
}

export function shouldRunFocusRefresh(
  lastFetchAtMs: number,
  nowMs: number,
  minCooldownMs = FOCUS_REFRESH_MIN_COOLDOWN_MS
): boolean {
  if (!Number.isFinite(lastFetchAtMs) || lastFetchAtMs <= 0) return true;
  if (!Number.isFinite(nowMs)) return false;
  return nowMs - lastFetchAtMs >= Math.max(0, minCooldownMs);
}

export interface OfflineHealthRecoveryProbeInput {
  isLanHostedWeb: boolean;
  navigatorOffline: boolean;
  isOnline: boolean;
  circuitOpen: boolean;
  lanConnected: boolean;
  pendingLanCount: number;
  offlineQueueLength: number;
}

export function shouldRunOfflineHealthRecoveryProbe(
  input: OfflineHealthRecoveryProbeInput
): boolean {
  if (input.isLanHostedWeb || input.navigatorOffline) return false;
  return (
    !input.isOnline ||
    input.circuitOpen ||
    input.lanConnected ||
    input.pendingLanCount > 0 ||
    input.offlineQueueLength > 0
  );
}

export interface OfflineRecoveryDelayInput {
  shouldProbe: boolean;
  isOnline: boolean;
  circuitOpen: boolean;
  earliestOutboxReadyAtMs: number | null;
  nowMs: number;
}

export function resolveOfflineRecoveryDelayMs(
  params: OfflineRecoveryDelayInput
): number | null {
  if (!params.shouldProbe) return null;
  if (!params.isOnline || params.circuitOpen) {
    return POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS;
  }
  return params.earliestOutboxReadyAtMs && params.earliestOutboxReadyAtMs > params.nowMs
    ? Math.min(30_000, Math.max(1_000, params.earliestOutboxReadyAtMs - params.nowMs + 100))
    : POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS;
}

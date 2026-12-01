import type { OperarioPos, PosCaja, PosMesa, PosOrden, ProductoVenta } from '@/components/pos/types';
import { sha256PureHex } from '@/lib/sha256Pure';

export type ConnectionTransportMode = 'LAN_CONNECTED' | 'WAITING_ESTABLISHMENT_WIFI';

export interface ComanderoLanConfig {
  hostIp: string;
  port: number;
  establishmentNodeId: string;
  deviceId: string;
  boundCajaId: string;
  boundCajaNombre: string;
  lanKey: string;
  theme: 'LIGHT' | 'DARK';
}

export interface ComanderoHealthResult {
  ok: boolean;
  service: string;
  version?: string;
  isPrimaryServer: boolean;
  rolTerminal?: string;
  cajaNombre?: string;
  establishmentNodeId?: string;
  localIp?: string;
  requiresLanKey?: boolean;
  hostIp: string;
  port: number;
}

export interface LanTerminalInfo {
  id: string;
  nombre: string;
  es_principal: boolean;
  tipo_terminal: 'CAJA_COBRO' | 'COMANDERO_SALON';
  vinculada: boolean;
  device_id: string | null;
  ip_local: string | null;
  ultima_conexion_at?: string | null;
}

export interface ComanderoLanState {
  mesas: PosMesa[];
  ordenes: PosOrden[];
  productos: ProductoVenta[];
  operarios: OperarioPos[];
  cajasCatalogo?: PosCaja[];
  idMap?: Record<string, string>;
  lanVersion?: number;
  syncedAt?: string;
}

const STORAGE_KEY = 'eliana_apk_lan_config_v2';
const LEGACY_STORAGE_KEY = 'eliana_apk_lan_config_v1';
const DEVICE_ID_KEY = 'eliana_apk_device_id_v1';

export function getOrCreateComanderoDeviceId(): string {
  if (typeof window === 'undefined') return 'apk-device-ssr';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `apk-${crypto.randomUUID()}`
        : `apk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `apk-${Date.now()}`;
  }
}

export const DEFAULT_COMANDERO_LAN_CONFIG: ComanderoLanConfig = {
  hostIp: '',
  port: 4545,
  establishmentNodeId: '',
  deviceId: '',
  boundCajaId: '',
  boundCajaNombre: '',
  lanKey: '',
  theme: 'LIGHT',
};

export function normalizeHostIp(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .trim();
}

export function buildLanBaseUrl(hostIp: string, port = 4545): string {
  const cleanHost = normalizeHostIp(hostIp);
  const cleanPort = Number.isFinite(port) && port > 0 ? Math.trunc(port) : 4545;
  return `http://${cleanHost}:${cleanPort}`;
}

export function loadComanderoLanConfig(): ComanderoLanConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_COMANDERO_LAN_CONFIG };
  const devId = getOrCreateComanderoDeviceId();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COMANDERO_LAN_CONFIG, deviceId: devId };
    const parsed = JSON.parse(raw) as Partial<ComanderoLanConfig>;
    return {
      hostIp: normalizeHostIp(parsed.hostIp || ''),
      port: Number(parsed.port) > 0 ? Number(parsed.port) : 4545,
      establishmentNodeId: String(parsed.establishmentNodeId || ''),
      deviceId: String(parsed.deviceId || devId),
      boundCajaId: String(parsed.boundCajaId || ''),
      boundCajaNombre: String(parsed.boundCajaNombre || ''),
      lanKey: String(parsed.lanKey || ''),
      theme: parsed.theme === 'DARK' ? 'DARK' : 'LIGHT',
    };
  } catch {
    return { ...DEFAULT_COMANDERO_LAN_CONFIG, deviceId: devId };
  }
}

export function saveComanderoLanConfig(cfg: ComanderoLanConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: ComanderoLanConfig = {
      ...cfg,
      hostIp: normalizeHostIp(cfg.hostIp),
      port: Number(cfg.port) > 0 ? Number(cfg.port) : 4545,
      deviceId: cfg.deviceId || getOrCreateComanderoDeviceId(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

function buildLanHeaders(lanKey?: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  const k = String(lanKey || '').trim();
  if (k) {
    headers['X-Eliana-Lan-Key'] = k;
  }
  return headers;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, { ...init, signal: controller?.signal });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function probeLanHost(
  hostIp: string,
  port = 4545,
  timeoutMs = 1300
): Promise<ComanderoHealthResult | null> {
  const cleanHost = normalizeHostIp(hostIp);
  if (!cleanHost) return null;
  try {
    const res = await fetchWithTimeout(
      `${buildLanBaseUrl(cleanHost, port)}/lan/health`,
      { method: 'GET', cache: 'no-store' },
      timeoutMs
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (!data || data.ok !== true) return null;
    return {
      ok: true,
      service: String(data.service || 'Eliana POS LAN'),
      version: data.version ? String(data.version) : undefined,
      isPrimaryServer: data.isPrimaryServer === true,
      rolTerminal: data.rolTerminal ? String(data.rolTerminal) : undefined,
      cajaNombre: data.cajaNombre ? String(data.cajaNombre) : undefined,
      establishmentNodeId: data.establishmentNodeId ? String(data.establishmentNodeId) : undefined,
      localIp: data.localIp ? String(data.localIp) : undefined,
      requiresLanKey: data.requiresLanKey === true,
      hostIp: cleanHost,
      port,
    };
  } catch {
    return null;
  }
}

export async function discoverPrimaryServerOnSubnet(
  subnetPrefix: string,
  port = 4545,
  onProgress?: (checked: number, total: number) => void,
  expectedNodeId?: string
): Promise<ComanderoHealthResult | null> {
  const cleanPrefix = String(subnetPrefix || '')
    .trim()
    .replace(/\.$/, '');
  const parts = cleanPrefix.split('.');
  if (parts.length !== 3) return null;

  const hosts: string[] = [];
  for (let i = 1; i <= 254; i += 1) {
    hosts.push(`${cleanPrefix}.${i}`);
  }

  const batchSize = 28;
  let checked = 0;
  for (let offset = 0; offset < hosts.length; offset += batchSize) {
    const slice = hosts.slice(offset, offset + batchSize);
    const results = await Promise.all(slice.map((ip) => probeLanHost(ip, port, 900)));
    checked += slice.length;
    onProgress?.(checked, hosts.length);
    const primary = results.find((r) => {
      if (!r || !r.ok || !r.isPrimaryServer) return false;
      if (expectedNodeId && r.establishmentNodeId) {
        return r.establishmentNodeId === expectedNodeId;
      }
      return true;
    });
    if (primary) return primary;
  }
  return null;
}

export async function fetchLanTerminals(
  hostIp: string,
  port = 4545,
  lanKey = ''
): Promise<{ ok: boolean; terminals: LanTerminalInfo[]; error?: string }> {
  const baseUrl = buildLanBaseUrl(hostIp, port);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/lan/terminals`,
      { method: 'GET', headers: buildLanHeaders(lanKey), cache: 'no-store' },
      2500
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        terminals: [],
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    const list = Array.isArray(data.terminals) ? (data.terminals as LanTerminalInfo[]) : [];
    return { ok: true, terminals: list };
  } catch {
    return { ok: false, terminals: [], error: 'No se pudo consultar la lista de comanderos en Caja Principal.' };
  }
}

export async function bindLanTerminal(
  hostIp: string,
  port: number,
  lanKey: string,
  params: { cajaId: string; password: string; deviceId: string }
): Promise<{ ok: true; terminal: LanTerminalInfo } | { ok: false; error: string }> {
  const baseUrl = buildLanBaseUrl(hostIp, port);
  try {
    const passwordHash = params.password.trim()
      ? await sha256PureHex(params.password.trim())
      : '';
    const res = await fetchWithTimeout(
      `${baseUrl}/lan/bind-terminal`,
      {
        method: 'POST',
        headers: buildLanHeaders(lanKey, true),
        body: JSON.stringify({
          cajaId: params.cajaId,
          passwordHash,
          deviceId: params.deviceId,
          deviceKind: 'ANDROID_APK',
        }),
      },
      3000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || !data?.terminal) {
      return { ok: false, error: data?.error || `No se pudo vincular (HTTP ${res.status}).` };
    }
    return { ok: true, terminal: data.terminal as LanTerminalInfo };
  } catch {
    return { ok: false, error: 'Sin conexión con Caja Principal para vincular el dispositivo.' };
  }
}

function normalizeStatePayload(data: Record<string, unknown>): ComanderoLanState {
  return {
    mesas: Array.isArray(data?.mesas) ? (data.mesas as PosMesa[]) : [],
    ordenes: Array.isArray(data?.ordenes) ? (data.ordenes as PosOrden[]) : [],
    productos: Array.isArray(data?.productos) ? (data.productos as ProductoVenta[]) : [],
    operarios: Array.isArray(data?.operarios) ? (data.operarios as OperarioPos[]) : [],
    cajasCatalogo: Array.isArray(data?.cajasCatalogo) ? (data.cajasCatalogo as PosCaja[]) : undefined,
    idMap: data?.idMap && typeof data.idMap === 'object' ? (data.idMap as Record<string, string>) : undefined,
    lanVersion: typeof data?.lanVersion === 'number' ? data.lanVersion : undefined,
    syncedAt: data?.syncedAt ? String(data.syncedAt) : undefined,
  };
}

let consecutiveLanFailures = 0;
let autoHealRunning = false;
let lastAutoHealTs = 0;

const AUTO_HEAL_SUBNETS = ['192.168.80', '192.168.1', '192.168.0', '192.168.10', '192.168.20', '192.168.100', '10.0.0'];

export async function triggerLanAutoHeal(
  cfg: ComanderoLanConfig,
  onIpAutoHealed?: (newIp: string) => void
): Promise<string | null> {
  if (autoHealRunning) return null;
  autoHealRunning = true;
  try {
    const parts = normalizeHostIp(cfg.hostIp).split('.');
    const currentPrefix = parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '';
    const prefixes = currentPrefix
      ? [currentPrefix, ...AUTO_HEAL_SUBNETS.filter((p) => p !== currentPrefix)]
      : AUTO_HEAL_SUBNETS;

    for (const prefix of prefixes) {
      const found = await discoverPrimaryServerOnSubnet(
        prefix,
        cfg.port,
        undefined,
        cfg.establishmentNodeId || undefined
      );
      if (found?.hostIp) {
        if (found.hostIp !== cfg.hostIp) {
          onIpAutoHealed?.(found.hostIp);
        }
        return found.hostIp;
      }
    }
    return null;
  } finally {
    autoHealRunning = false;
  }
}

export async function fetchComanderoStateSmart(
  cfg: ComanderoLanConfig,
  onIpAutoHealed?: (newIp: string) => void,
  options?: { lite?: boolean }
): Promise<
  | { ok: true; transport: 'LAN_CONNECTED'; state: ComanderoLanState; unboundByAdmin?: boolean; isLite?: boolean }
  | { ok: false; transport: 'WAITING_ESTABLISHMENT_WIFI'; error: string }
> {
  if (!cfg.hostIp) {
    return {
      ok: false,
      transport: 'WAITING_ESTABLISHMENT_WIFI',
      error: 'Configura la conexión Wi-Fi con Caja Principal.',
    };
  }

  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  const queryParts: string[] = [];
  if (cfg.boundCajaNombre) queryParts.push(`caja=${encodeURIComponent(cfg.boundCajaNombre)}`);
  if (options?.lite) queryParts.push('lite=1');
  const qs = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/lan/state${qs}`,
      { method: 'GET', headers: buildLanHeaders(cfg.lanKey), cache: 'no-store' },
      1600
    );
    if (res.ok) {
      const data = await res.json();
      const normalized = normalizeStatePayload(data);
      consecutiveLanFailures = 0;

      let unboundByAdmin = false;
      if (cfg.boundCajaId && Array.isArray(normalized.cajasCatalogo) && normalized.cajasCatalogo.length > 0) {
        const myRow = normalized.cajasCatalogo.find((c) => c.id === cfg.boundCajaId);
        if (!myRow || (myRow.device_id !== cfg.deviceId && myRow.device_id !== null)) {
          unboundByAdmin = Boolean(myRow && myRow.device_id !== cfg.deviceId);
        } else if (myRow && !myRow.device_id) {
          // Liberada explícitamente en Administración POS
          unboundByAdmin = true;
        }
      }

      return { ok: true, transport: 'LAN_CONNECTED', state: normalized, unboundByAdmin, isLite: Boolean(options?.lite) };
    }
  } catch {
    consecutiveLanFailures += 1;
  }

  const now = Date.now();
  if (consecutiveLanFailures >= 2 && now - lastAutoHealTs > 15000) {
    lastAutoHealTs = now;
    void triggerLanAutoHeal(cfg, onIpAutoHealed);
  }

  return {
    ok: false,
    transport: 'WAITING_ESTABLISHMENT_WIFI',
    error: 'Esperando conexión a la red Wi-Fi del establecimiento.',
  };
}

export async function sendComanderoOpSmart(
  cfg: ComanderoLanConfig,
  action: string,
  payload: Record<string, unknown>
): Promise<{
  success: boolean;
  code?: string;
  error?: string;
  orden?: PosOrden;
  [k: string]: unknown;
}> {
  if (!cfg.hostIp) {
    return {
      success: false,
      code: 'WAITING_ESTABLISHMENT_WIFI',
      error: 'Sin conexión a la red Wi-Fi del establecimiento.',
    };
  }

  const bodyObj = {
    action,
    caja_nombre: cfg.boundCajaNombre || 'COMANDERO',
    caja_id: cfg.boundCajaId || null,
    device_id: cfg.deviceId || null,
    rol_terminal: 'COMANDERO',
    idempotency_key:
      typeof payload.idempotency_key === 'string' && payload.idempotency_key
        ? payload.idempotency_key
        : `apk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...payload,
  };

  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/lan/action`,
      {
        method: 'POST',
        headers: buildLanHeaders(cfg.lanKey, true),
        body: JSON.stringify(bodyObj),
      },
      2500
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success !== false) {
      consecutiveLanFailures = 0;
      return { success: true, ...data };
    }
    return {
      success: false,
      code: data?.code,
      error: data?.error || `Error HTTP ${res.status}`,
    };
  } catch {
    consecutiveLanFailures += 1;
    return {
      success: false,
      code: 'WAITING_ESTABLISHMENT_WIFI',
      error: 'Sin conexión con Caja Principal en la red Wi-Fi del establecimiento.',
    };
  }
}

export async function printComandaSmart(
  cfg: ComanderoLanConfig,
  content: string,
  printerIp = ''
): Promise<{ success: boolean; error?: string }> {
  if (!content.trim() || !cfg.hostIp) return { success: true };

  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/lan/print`,
      {
        method: 'POST',
        headers: buildLanHeaders(cfg.lanKey, true),
        body: JSON.stringify({ printerIp, content }),
      },
      2500
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) return { success: true };
    return { success: false, error: data?.error || 'Error imprimiendo en cocina.' };
  } catch {
    return { success: false, error: 'Sin conexión Wi-Fi con Caja Principal para imprimir.' };
  }
}

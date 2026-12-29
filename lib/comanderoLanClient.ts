import type { OperarioPos, PosCaja, PosCategoria, PosMesa, PosOrden, ProductoVenta } from '@/components/pos/types';
import {
  DEFAULT_CLOUD_ORIGIN,
  isDeprecatedCloudOrigin,
  normalizeCloudOrigin,
} from '@/lib/cloudOrigin';
import { sha256PureHex } from '@/lib/sha256Pure';

export type ConnectionTransportMode =
  | 'LAN_CONNECTED'
  | 'CLOUD_CONNECTED'
  | 'RESTAURANT_OFFLINE'
  | 'WAITING_ESTABLISHMENT_WIFI';

export const DEFAULT_CLOUD_URL = DEFAULT_CLOUD_ORIGIN;

export interface ComanderoLanConfig {
  hostIp: string;
  port: number;
  cloudUrl?: string;
  deviceToken?: string;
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
  categorias?: PosCategoria[];
  operarios: OperarioPos[];
  cajasCatalogo?: PosCaja[];
  dispositivos?: import('@/components/pos/types').PosDispositivo[];
  empresaConfig?: Partial<import('@/lib/empresaConfig').EmpresaConfig>;
  idMap?: Record<string, string>;
  lanVersion?: number;
  catalogVersion?: string;
  syncedAt?: string;
}

const STORAGE_KEY = 'eliana_apk_lan_config_v2';
const LEGACY_STORAGE_KEY = 'eliana_apk_lan_config_v1';
const DEVICE_ID_KEY = 'eliana_apk_device_id_v1';
export const COMANDERO_OPERARIOS_CACHE_KEY = 'eliana_comandero_operarios_cache_v1';

export function saveCachedComanderoOperarios(operarios: OperarioPos[]): void {
  if (typeof window === 'undefined') return;
  if (!Array.isArray(operarios) || operarios.length === 0) return;
  try {
    window.localStorage.setItem(COMANDERO_OPERARIOS_CACHE_KEY, JSON.stringify(operarios));
  } catch {
    // ignore storage errors
  }
}

export function loadCachedComanderoOperarios(): OperarioPos[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COMANDERO_OPERARIOS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OperarioPos[]) : [];
  } catch {
    return [];
  }
}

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
  cloudUrl: DEFAULT_CLOUD_URL,
  deviceToken: '',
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
    const rawCloudUrl = String(parsed.cloudUrl || '');
    const normalizedCloudUrl = normalizeCloudOrigin(rawCloudUrl);
    const shouldPersistMigration = Boolean(rawCloudUrl && isDeprecatedCloudOrigin(rawCloudUrl));
    const config: ComanderoLanConfig = {
      hostIp: normalizeHostIp(parsed.hostIp || ''),
      port: Number(parsed.port) > 0 ? Number(parsed.port) : 4545,
      cloudUrl: normalizedCloudUrl,
      deviceToken: String(parsed.deviceToken || ''),
      establishmentNodeId: String(parsed.establishmentNodeId || ''),
      deviceId: String(parsed.deviceId || devId),
      boundCajaId: String(parsed.boundCajaId || ''),
      boundCajaNombre: String(parsed.boundCajaNombre || ''),
      lanKey: String(parsed.lanKey || ''),
      theme: parsed.theme === 'DARK' ? 'DARK' : 'LIGHT',
    };
    if (shouldPersistMigration) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      } catch {
        // ignore storage errors
      }
    }
    return config;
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
      cloudUrl: normalizeCloudOrigin(cfg.cloudUrl),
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
    categorias: Array.isArray(data?.categorias) ? (data.categorias as PosCategoria[]) : undefined,
    operarios: Array.isArray(data?.operarios) ? (data.operarios as OperarioPos[]) : [],
    cajasCatalogo: Array.isArray(data?.cajasCatalogo) ? (data.cajasCatalogo as PosCaja[]) : undefined,
    dispositivos: Array.isArray(data?.dispositivos)
      ? (data.dispositivos as import('@/components/pos/types').PosDispositivo[])
      : undefined,
    empresaConfig:
      data?.empresaConfig && typeof data.empresaConfig === 'object'
        ? (data.empresaConfig as Partial<import('@/lib/empresaConfig').EmpresaConfig>)
        : undefined,
    idMap: data?.idMap && typeof data.idMap === 'object' ? (data.idMap as Record<string, string>) : undefined,
    lanVersion: typeof data?.lanVersion === 'number' ? data.lanVersion : undefined,
    catalogVersion: data?.catalogVersion
      ? String(data.catalogVersion)
      : data?.catalog_version
        ? String(data.catalog_version)
        : undefined,
    syncedAt: data?.syncedAt ? String(data.syncedAt) : undefined,
  };
}

let consecutiveLanFailures = 0;
let lanIsolatedUntilMs = 0;
let lanSilentProbeRunning = false;
let autoHealRunning = false;
let lastAutoHealTs = 0;

export function isLanCurrentlyIsolated(nowMs = Date.now()): boolean {
  return lanIsolatedUntilMs > nowMs;
}

export function markLanFailureForCircuitBreaker(cloudReachable: boolean, nowMs = Date.now()): void {
  consecutiveLanFailures += 1;
  if (cloudReachable && consecutiveLanFailures >= 3) {
    lanIsolatedUntilMs = nowMs + 25_000;
  } else if (!cloudReachable) {
    lanIsolatedUntilMs = 0;
  }
}

function recordLanFailureOnly(): void {
  consecutiveLanFailures += 1;
}

function isolateLanAfterConfirmedCloudFallback(nowMs = Date.now()): void {
  if (consecutiveLanFailures >= 3) {
    lanIsolatedUntilMs = nowMs + 25_000;
  }
}

function clearLanIsolationWindowOnly(): void {
  lanIsolatedUntilMs = 0;
}

export function resetLanIsolationState(): void {
  consecutiveLanFailures = 0;
  lanIsolatedUntilMs = 0;
  lastAutoHealTs = 0;
}

function maybeTriggerSilentLanRecoveryProbe(cfg: ComanderoLanConfig): void {
  if (lanSilentProbeRunning || !cfg.hostIp) return;
  lanSilentProbeRunning = true;
  void probeLanHost(cfg.hostIp, cfg.port, 1200)
    .then((found) => {
      if (found) {
        resetLanIsolationState();
      } else {
        lanIsolatedUntilMs = Date.now() + 20_000;
      }
    })
    .finally(() => {
      lanSilentProbeRunning = false;
    });
}

const AUTO_HEAL_SUBNETS = ['192.168.80', '192.168.1', '192.168.0', '192.168.10', '192.168.20', '192.168.100', '10.0.0'];

export async function triggerLanAutoHeal(
  cfg: ComanderoLanConfig,
  onIpAutoHealed?: (newIp: string) => void
): Promise<string | null> {
  if (autoHealRunning) return null;
  autoHealRunning = true;
  try {
    const cleanHost = normalizeHostIp(cfg.hostIp);
    const parts = cleanHost.split('.').filter((p) => /^\d+$/.test(p));
    const currentPrefix = parts.length >= 3 ? parts.slice(0, 3).join('.') : '';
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

export async function fetchCloudComanderos(
  cloudUrl = DEFAULT_CLOUD_URL,
  deviceId = ''
): Promise<{
  ok: boolean;
  terminals: LanTerminalInfo[];
  principalIpLocal?: string;
  boundCaja?: LanTerminalInfo | null;
  issuedToken?: string;
  error?: string;
}> {
  const base = String(cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
  try {
    const qs = new URLSearchParams({ include_comanderos: '1' });
    if (deviceId) qs.set('device_id', deviceId);
    qs.set('issue_token', '1');
    const res = await fetchWithTimeout(
      `${base}/api/pos/cajas?${qs.toString()}`,
      { method: 'GET', cache: 'no-store' },
      5500
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return { ok: false, terminals: [], error: data?.error || `HTTP ${res.status}` };
    }
    const rawList = Array.isArray(data.cajasCatalogo) ? (data.cajasCatalogo as LanTerminalInfo[]) : [];
    const comanderos = rawList.filter((c) => c.tipo_terminal === 'COMANDERO_SALON');
    const principalIpLocal = data.principalInfo?.ip_local ? normalizeHostIp(String(data.principalInfo.ip_local)) : '';
    const boundCaja = data.bound && data.boundCaja ? (data.boundCaja as LanTerminalInfo) : null;
    const issuedToken = data.device_token ? String(data.device_token) : undefined;
    return { ok: true, terminals: comanderos, principalIpLocal, boundCaja, issuedToken };
  } catch {
    return {
      ok: false,
      terminals: [],
      error: 'No se pudo conectar con el servidor ELIANA. Revisa tu conexión a internet.',
    };
  }
}

export async function bindCloudTerminal(
  cloudUrl: string,
  params: { cajaId?: string; pairingCode?: string; password: string; deviceId: string }
): Promise<
  | { ok: true; terminal: LanTerminalInfo; deviceToken: string; principalIpLocal: string }
  | { ok: false; error: string }
> {
  const base = String(cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
  try {
    const res = await fetchWithTimeout(
      `${base}/api/pos/cajas`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'VINCULAR_Y_VALIDAR_CAJA',
          caja_id: params.cajaId || undefined,
          pairing_code: params.pairingCode || undefined,
          password_caja: params.password.trim(),
          device_id: params.deviceId,
        }),
      },
      6000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || !data?.caja || !data?.device_token) {
      return { ok: false, error: data?.error || `No se pudo vincular (${res.status}).` };
    }
    return {
      ok: true,
      terminal: data.caja as LanTerminalInfo,
      deviceToken: String(data.device_token),
      principalIpLocal: data.principalInfo?.ip_local
        ? normalizeHostIp(String(data.principalInfo.ip_local))
        : '',
    };
  } catch {
    return { ok: false, error: 'Sin internet para vincular la comandera con la nube ELIANA.' };
  }
}

function buildCloudHeaders(cfg: ComanderoLanConfig, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (cfg.deviceToken) headers['Authorization'] = `Bearer ${cfg.deviceToken}`;
  if (cfg.deviceId) headers['X-Eliana-Device-Id'] = cfg.deviceId;
  return headers;
}

const CLOUD_BRIDGE_ETAG_CACHE_MAX = 16;
const cloudBridgeEtagCache = new Map<
  string,
  {
    etag: string;
    state: ComanderoLanState;
    turnoCajaAbierto: boolean;
    cajaPrincipalOnline: boolean;
  }
>();

export async function fetchComanderoStateSmart(
  cfg: ComanderoLanConfig,
  onIpAutoHealed?: (newIp: string) => void,
  options?: { lite?: boolean }
): Promise<
  | {
      ok: true;
      transport: 'LAN_CONNECTED' | 'CLOUD_CONNECTED' | 'RESTAURANT_OFFLINE';
      state: ComanderoLanState;
      unboundByAdmin?: boolean;
      isLite?: boolean;
      unchanged?: boolean;
      turnoCajaAbierto?: boolean;
      cajaPrincipalOnline?: boolean;
    }
  | { ok: false; transport: 'WAITING_ESTABLISHMENT_WIFI'; error: string; unboundByAdmin?: boolean }
> {
  const hasLanHost = Boolean(cfg.hostIp);
  const hasCloudToken = Boolean(cfg.deviceToken);

  if (!hasLanHost && !hasCloudToken) {
    return {
      ok: false,
      transport: 'WAITING_ESTABLISHMENT_WIFI',
      error: 'Vincula esta comandera primero.',
    };
  }

  // 1. Intentar LAN directa si tenemos IP y el router Wi-Fi no presenta AP Isolation activo
  const nowStart = Date.now();
  let lanAttemptFailed = false;
  const skipLanForIsolation = hasCloudToken && isLanCurrentlyIsolated(nowStart);
  if (hasLanHost && !skipLanForIsolation) {
    const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
    const queryParts: string[] = [];
    if (cfg.boundCajaNombre) queryParts.push(`caja=${encodeURIComponent(cfg.boundCajaNombre)}`);
    if (options?.lite) queryParts.push('lite=1');
    const qs = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/state${qs}`,
        { method: 'GET', headers: buildLanHeaders(cfg.lanKey), cache: 'no-store' },
        hasCloudToken ? 1500 : 2500
      );
      if (res.ok) {
        const data = await res.json();
        const normalized = normalizeStatePayload(data);
        resetLanIsolationState();
        if (!options?.lite && normalized.operarios.length > 0) {
          saveCachedComanderoOperarios(normalized.operarios);
        }

        let unboundByAdmin = false;
        if (cfg.boundCajaId && Array.isArray(normalized.cajasCatalogo) && normalized.cajasCatalogo.length > 0) {
          const myRow = normalized.cajasCatalogo.find((c) => c.id === cfg.boundCajaId);
          // Solo marcar como reasignada si la caché LAN muestra explícitamente que OTRO device_id tomó esta comandera;
          // nunca marcar unbound cuando myRow.device_id es null porque la caché LAN puede estar desactualizada respecto a la nube.
          if (myRow && myRow.device_id && myRow.device_id !== cfg.deviceId) {
            unboundByAdmin = true;
          }
        }

        return {
          ok: true,
          transport: 'LAN_CONNECTED',
          state: normalized,
          unboundByAdmin,
          isLite: Boolean(options?.lite),
        };
      }
      lanAttemptFailed = true;
      recordLanFailureOnly();
    } catch {
      lanAttemptFailed = true;
      recordLanFailureOnly();
    }
  } else if (hasLanHost && hasCloudToken && lanIsolatedUntilMs > 0 && nowStart >= lanIsolatedUntilMs - 5000) {
    maybeTriggerSilentLanRecoveryProbe(cfg);
  }

  // 2. Vía Universal Multi-Red (Datos Móviles 4G / otro Wi-Fi / Router con aislamiento) vía Puente Seguro Token
  if (hasCloudToken) {
    const cloudBase = String(cfg.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
    const isLite = Boolean(options?.lite);
    const qs = isLite ? '?lite=1' : '';
    const cacheKey = cfg.boundCajaId || cfg.deviceId || 'default';
    const cachedLite = isLite ? cloudBridgeEtagCache.get(cacheKey) : undefined;
    const reqHeaders = buildCloudHeaders(cfg);
    if (cachedLite?.etag) {
      reqHeaders['If-None-Match'] = cachedLite.etag;
    }
    try {
      const res = await fetchWithTimeout(
        `${cloudBase}/api/pos/comandero-bridge${qs}`,
        { method: 'GET', headers: reqHeaders, cache: 'no-store' },
        5000
      );
      if (isLite && res.status === 304 && cachedLite) {
        if (lanAttemptFailed) {
          isolateLanAfterConfirmedCloudFallback();
        }
        return {
          ok: true,
          transport: cachedLite.cajaPrincipalOnline ? 'CLOUD_CONNECTED' : 'RESTAURANT_OFFLINE',
          state: cachedLite.state,
          isLite: true,
          unchanged: true,
          turnoCajaAbierto: cachedLite.turnoCajaAbierto,
          cajaPrincipalOnline: cachedLite.cajaPrincipalOnline,
        };
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || data?.unbound || data?.code === 'UNBOUND_TERMINAL') {
        return {
          ok: false,
          transport: 'WAITING_ESTABLISHMENT_WIFI',
          unboundByAdmin: true,
          error: data?.error || 'Esta comandera fue liberada desde Administración POS.',
        };
      }
      if (res.ok && data?.success) {
        if (lanAttemptFailed) {
          isolateLanAfterConfirmedCloudFallback();
        }
        const normalized = normalizeStatePayload(data);
        if (!isLite && normalized.operarios.length > 0) {
          saveCachedComanderoOperarios(normalized.operarios);
        }
        const principalIp = data?.principalIpLocal ? normalizeHostIp(String(data.principalIpLocal)) : '';
        if (principalIp && principalIp !== cfg.hostIp) {
          onIpAutoHealed?.(principalIp);
        }
        const turnoAbierto = data?.turnoCajaAbierto !== false;
        const principalOnline = data?.cajaPrincipalOnline !== false || turnoAbierto;
        if (isLite) {
          const etag = res.headers.get('etag') || res.headers.get('ETag') || '';
          if (etag) {
            if (cloudBridgeEtagCache.has(cacheKey)) {
              cloudBridgeEtagCache.delete(cacheKey);
            } else if (cloudBridgeEtagCache.size >= CLOUD_BRIDGE_ETAG_CACHE_MAX) {
              const oldest = cloudBridgeEtagCache.keys().next().value;
              if (oldest !== undefined) cloudBridgeEtagCache.delete(oldest);
            }
            cloudBridgeEtagCache.set(cacheKey, {
              etag,
              state: normalized,
              turnoCajaAbierto: turnoAbierto,
              cajaPrincipalOnline: principalOnline,
            });
          }
        }
        return {
          ok: true,
          transport: principalOnline ? 'CLOUD_CONNECTED' : 'RESTAURANT_OFFLINE',
          state: normalized,
          isLite,
          turnoCajaAbierto: turnoAbierto,
          cajaPrincipalOnline: principalOnline,
        };
      }
      // Si la nube también falla (sin internet), no congelar LAN
      clearLanIsolationWindowOnly();
    } catch {
      // Sin internet ni LAN: mantener lanIsolatedUntilMs = 0 para reintentar LAN de inmediato
      clearLanIsolationWindowOnly();
    }
  }

  const now = Date.now();
  if (hasLanHost && consecutiveLanFailures >= 2 && now - lastAutoHealTs > 15000) {
    lastAutoHealTs = now;
    void triggerLanAutoHeal(cfg, onIpAutoHealed);
  }

  return {
    ok: false,
    transport: 'WAITING_ESTABLISHMENT_WIFI',
    error: hasCloudToken
      ? 'Sin conexión a internet ni a Caja Principal.'
      : 'Esperando conexión a la red Wi-Fi del establecimiento.',
  };
}

export function normalizeComanderoActorFields(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const rawCajero = typeof payload.cajero_nombre === 'string' ? payload.cajero_nombre.trim() : '';
  const rawMesero = typeof payload.mesero_nombre === 'string' ? payload.mesero_nombre.trim() : '';
  const actor = rawCajero || rawMesero;
  if (!actor) return payload;
  return {
    ...payload,
    cajero_nombre: actor,
    mesero_nombre: actor,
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
  const hasLanHost = Boolean(cfg.hostIp);
  const hasCloudToken = Boolean(cfg.deviceToken);
  if (!hasLanHost && !hasCloudToken) {
    return {
      success: false,
      code: 'WAITING_ESTABLISHMENT_WIFI',
      error: 'Vincula esta comandera primero.',
    };
  }

  const normalizedPayload = normalizeComanderoActorFields(payload);
  const bodyObj = {
    action,
    caja_nombre: cfg.boundCajaNombre || 'COMANDERO',
    caja_id: cfg.boundCajaId || null,
    device_id: cfg.deviceId || null,
    rol_terminal: 'COMANDERO',
    idempotency_key:
      typeof normalizedPayload.idempotency_key === 'string' && normalizedPayload.idempotency_key
        ? normalizedPayload.idempotency_key
        : `apk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...normalizedPayload,
  };

  let lanOpFailed = false;
  const skipOpLan = hasCloudToken && isLanCurrentlyIsolated();
  if (hasLanHost && !skipOpLan) {
    const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/action`,
        {
          method: 'POST',
          headers: buildLanHeaders(cfg.lanKey, true),
          body: JSON.stringify(bodyObj),
        },
        hasCloudToken ? 2200 : 3500
      );
      let hasValidJson = false;
      let data: Record<string, unknown> = {};
      try {
        const parsed = await res.json();
        if (parsed && typeof parsed === 'object') {
          hasValidJson = true;
          data = parsed as Record<string, unknown>;
        }
      } catch {
        hasValidJson = false;
      }

      if (res.ok && data?.success !== false) {
        resetLanIsolationState();
        return { success: true, ...data };
      }

      const isNotPrimaryError =
        res.status === 421 || String(data?.code || '').toUpperCase() === 'NOT_PRIMARY_SERVER';
      const isBusinessHttpStatus =
        res.status === 400 ||
        res.status === 401 ||
        res.status === 403 ||
        res.status === 404 ||
        res.status === 409 ||
        res.status === 422;

      if (!isNotPrimaryError && (isBusinessHttpStatus || (hasValidJson && data?.success === false))) {
        resetLanIsolationState();
        return {
          success: false,
          code: data?.code ? String(data.code) : undefined,
          error: data?.error ? String(data.error) : `Error HTTP ${res.status}`,
        };
      }

      if (!hasCloudToken && !isNotPrimaryError) {
        return {
          success: false,
          code: data?.code ? String(data.code) : undefined,
          error: data?.error ? String(data.error) : `Error HTTP ${res.status}`,
        };
      }
      lanOpFailed = true;
      recordLanFailureOnly();
    } catch {
      lanOpFailed = true;
      recordLanFailureOnly();
    }
  }

  if (hasCloudToken) {
    const cloudBase = String(cfg.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
    try {
      const res = await fetchWithTimeout(
        `${cloudBase}/api/pos/comandero-bridge`,
        {
          method: 'POST',
          headers: buildCloudHeaders(cfg, true),
          body: JSON.stringify(bodyObj),
        },
        6000
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        if (lanOpFailed) {
          isolateLanAfterConfirmedCloudFallback();
        }
        return { success: true, ...data };
      }
      clearLanIsolationWindowOnly();
      return {
        success: false,
        code: data?.code,
        error: data?.error || `Error HTTP ${res.status}`,
      };
    } catch {
      clearLanIsolationWindowOnly();
      return {
        success: false,
        code: 'WAITING_ESTABLISHMENT_WIFI',
        error: 'Sin conexión a internet ni a Caja Principal.',
      };
    }
  }

  return {
    success: false,
    code: 'WAITING_ESTABLISHMENT_WIFI',
    error: 'Sin conexión con Caja Principal en la red Wi-Fi del establecimiento.',
  };
}

export async function printComandaSmart(
  cfg: ComanderoLanConfig,
  content: string,
  printerIp = '',
  ordenId?: string,
  estacion = 'COCINA',
  options?: {
    lanOnly?: boolean;
    overrideHostIp?: string;
    jobKey?: string;
    ticketKind?: 'COMANDA' | 'PRECUENTA';
    title?: string;
    consecutivo?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!content.trim()) return { success: true };

  const effectiveKind: 'COMANDA' | 'PRECUENTA' =
    options?.ticketKind ||
    (String(estacion || '').trim().toUpperCase() === 'PRECUENTA' ? 'PRECUENTA' : 'COMANDA');
  const effectiveEstacion = effectiveKind === 'PRECUENTA' ? 'PRECUENTA' : estacion || 'COCINA';
  const effectiveTitle =
    options?.title || (effectiveKind === 'PRECUENTA' ? 'PRECUENTA' : 'COMANDA COCINA');
  const effectiveConsecutivo =
    options?.consecutivo || (ordenId ? `ORD-${String(ordenId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}` : 'TICKET');

  const jobKey =
    (options?.jobKey && options.jobKey.trim()) ||
    `cmd-${cfg.deviceId || 'term'}-${ordenId || 'test'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const effectiveHostIp = options?.overrideHostIp || cfg.hostIp;
  let lanPrintFailed = false;
  const skipPrintLan = Boolean(cfg.deviceToken) && isLanCurrentlyIsolated();
  if (effectiveHostIp && !skipPrintLan) {
    const baseUrl = buildLanBaseUrl(effectiveHostIp, cfg.port);
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/print`,
        {
          method: 'POST',
          headers: buildLanHeaders(cfg.lanKey, true),
          body: JSON.stringify({
            printerIp,
            content,
            job_key: jobKey,
            ticket_type: effectiveKind,
            title: effectiveTitle,
            consecutivo: effectiveConsecutivo,
          }),
        },
        3200
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        resetLanIsolationState();
        return { success: true };
      }
      lanPrintFailed = true;
      recordLanFailureOnly();
    } catch {
      lanPrintFailed = true;
      recordLanFailureOnly();
    }
  }

  if (options?.lanOnly) {
    return { success: false, error: 'LAN print unavailable' };
  }

  if (cfg.deviceToken) {
    const cloudBase = String(cfg.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
    try {
      const res = await fetchWithTimeout(
        `${cloudBase}/api/pos/comandero-bridge`,
        {
          method: 'POST',
          headers: buildCloudHeaders(cfg, true),
          body: JSON.stringify({
            action: 'ENCOLAR_IMPRESION_COMANDA',
            orden_id: ordenId || null,
            estacion: effectiveEstacion,
            printer_ip: printerIp || null,
            contenido_escpos: content,
            job_key: jobKey,
            device_id: cfg.deviceId,
            cajero_nombre: cfg.boundCajaNombre || 'Comandero',
          }),
        },
        4500
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        if (lanPrintFailed) {
          isolateLanAfterConfirmedCloudFallback();
        }
        return { success: true };
      }
      clearLanIsolationWindowOnly();
      return { success: false, error: data?.error || 'Error enviando comanda a impresora.' };
    } catch {
      clearLanIsolationWindowOnly();
      return { success: false, error: 'Sin conexión para imprimir comanda.' };
    }
  }

  return { success: false, error: 'Sin conexión Wi-Fi con Caja Principal para imprimir.' };
}

export async function waitComanderoLanChange(
  cfg: ComanderoLanConfig,
  sinceVersion: number,
  signal?: AbortSignal
): Promise<{ ok: true; state: ComanderoLanState; unchanged?: boolean } | { ok: false }> {
  if (!cfg.hostIp || (cfg.deviceToken && isLanCurrentlyIsolated())) return { ok: false };
  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  const qs = new URLSearchParams({
    since_version: String(sinceVersion),
    timeout_ms: '10000',
    lite: '1',
  });
  if (cfg.boundCajaNombre) qs.set('caja', cfg.boundCajaNombre);
  try {
    const res = await fetch(`${baseUrl}/lan/wait-change?${qs.toString()}`, {
      method: 'GET',
      headers: buildLanHeaders(cfg.lanKey),
      cache: 'no-store',
      signal: signal || AbortSignal.timeout(12500),
    });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    if (data?.unchanged) {
      return {
        ok: true,
        unchanged: true,
        state: {
          mesas: [],
          ordenes: [],
          productos: [],
          operarios: [],
          lanVersion: Number(data?.lanVersion || sinceVersion),
        },
      };
    }
    return { ok: true, state: normalizeStatePayload(data) };
  } catch {
    return { ok: false };
  }
}

import type { OperarioPos, PosMesa, PosOrden, ProductoVenta } from '@/components/pos/types';
import { getColombiaDateStr } from '@/lib/dateUtils';

export type ConnectionTransportMode = 'LAN_WIFI' | 'CLOUD_4G' | 'OFFLINE_QUEUE';

export interface ComanderoLanConfig {
  hostIp: string;
  port: number;
  lanKey: string;
  terminalAlias: string;
  theme: 'LIGHT' | 'DARK';
  cloudUrl: string;
  cloudToken: string;
  cloudUserLabel?: string;
}

export interface ComanderoHealthResult {
  ok: boolean;
  service: string;
  version?: string;
  isPrimaryServer: boolean;
  rolTerminal?: string;
  cajaNombre?: string;
  requiresLanKey?: boolean;
  hostIp: string;
  port: number;
}

export interface ComanderoLanState {
  mesas: PosMesa[];
  ordenes: PosOrden[];
  productos: ProductoVenta[];
  operarios: OperarioPos[];
  lanVersion?: number;
  syncedAt?: string;
}

export interface OutboxOp {
  id: string;
  action: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

const STORAGE_KEY = 'eliana_apk_lan_config_v1';
const CACHE_STATE_KEY = 'eliana_apk_cached_state_v1';
const OUTBOX_KEY = 'eliana_apk_outbox_v1';

export const DEFAULT_CLOUD_URL = 'https://lafincaweb.vercel.app';

export const DEFAULT_COMANDERO_LAN_CONFIG: ComanderoLanConfig = {
  hostIp: '',
  port: 4545,
  lanKey: '',
  terminalAlias: 'Comandero Móvil',
  theme: 'LIGHT',
  cloudUrl: DEFAULT_CLOUD_URL,
  cloudToken: '',
  cloudUserLabel: '',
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

export function normalizeCloudUrl(raw?: string): string {
  const s = String(raw || DEFAULT_CLOUD_URL).trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_CLOUD_URL;
  return s.startsWith('http') ? s : `https://${s}`;
}

export function loadComanderoLanConfig(): ComanderoLanConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_COMANDERO_LAN_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COMANDERO_LAN_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ComanderoLanConfig>;
    return {
      hostIp: normalizeHostIp(parsed.hostIp || ''),
      port: Number(parsed.port) > 0 ? Number(parsed.port) : 4545,
      lanKey: String(parsed.lanKey || ''),
      terminalAlias: String(parsed.terminalAlias || 'Comandero Móvil'),
      theme: parsed.theme === 'DARK' ? 'DARK' : 'LIGHT',
      cloudUrl: normalizeCloudUrl(parsed.cloudUrl),
      cloudToken: String(parsed.cloudToken || ''),
      cloudUserLabel: String(parsed.cloudUserLabel || ''),
    };
  } catch {
    return { ...DEFAULT_COMANDERO_LAN_CONFIG };
  }
}

export function saveComanderoLanConfig(cfg: ComanderoLanConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: ComanderoLanConfig = {
      ...cfg,
      hostIp: normalizeHostIp(cfg.hostIp),
      port: Number(cfg.port) > 0 ? Number(cfg.port) : 4545,
      cloudUrl: normalizeCloudUrl(cfg.cloudUrl),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

function loadCachedState(): ComanderoLanState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_STATE_KEY);
    return raw ? (JSON.parse(raw) as ComanderoLanState) : null;
  } catch {
    return null;
  }
}

function saveCachedState(state: ComanderoLanState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHE_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function getComanderoOutbox(): OutboxOp[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveComanderoOutbox(ops: OutboxOp[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch {
    // ignore storage errors
  }
}

function enqueueOutboxOp(action: string, payload: Record<string, unknown>): OutboxOp {
  const list = getComanderoOutbox();
  const entry: OutboxOp = {
    id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    action,
    payload,
    createdAt: Date.now(),
  };
  list.push(entry);
  saveComanderoOutbox(list);
  return entry;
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

function buildCloudHeaders(token: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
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

export async function loginCloudBackup(
  cloudUrl: string,
  username: string,
  password: string
): Promise<{ ok: true; token: string; userLabel: string } | { ok: false; error: string }> {
  const base = normalizeCloudUrl(cloudUrl);
  try {
    const res = await fetchWithTimeout(
      `${base}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password: password.trim() }),
      },
      7000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || !data?.token) {
      return { ok: false, error: data?.error || 'Credenciales inválidas en Nube.' };
    }
    return {
      ok: true,
      token: String(data.token),
      userLabel: String(data.user?.name || data.user?.username || username),
    };
  } catch {
    return { ok: false, error: 'Sin acceso a Internet / Nube para validar respaldo 4G.' };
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
      requiresLanKey: data.requiresLanKey === true,
      hostIp: cleanHost,
      port,
    };
  } catch {
    return null;
  }
}

/**
 * Escanea un prefijo de subred /24 (ej: "192.168.80") en lotes concurrentes
 * buscando el PC con `isPrimaryServer: true` en el puerto `:4545`.
 */
export async function discoverPrimaryServerOnSubnet(
  subnetPrefix: string,
  port = 4545,
  onProgress?: (checked: number, total: number) => void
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

  const batchSize = 26;
  let checked = 0;
  for (let offset = 0; offset < hosts.length; offset += batchSize) {
    const slice = hosts.slice(offset, offset + batchSize);
    const results = await Promise.all(slice.map((ip) => probeLanHost(ip, port, 950)));
    checked += slice.length;
    onProgress?.(checked, hosts.length);
    const primary = results.find((r) => r && r.ok && r.isPrimaryServer);
    if (primary) return primary;
  }
  return null;
}

function normalizeStatePayload(data: Record<string, unknown>): ComanderoLanState {
  return {
    mesas: Array.isArray(data?.mesas) ? (data.mesas as PosMesa[]) : [],
    ordenes: Array.isArray(data?.ordenes) ? (data.ordenes as PosOrden[]) : [],
    productos: Array.isArray(data?.productos) ? (data.productos as ProductoVenta[]) : [],
    operarios: Array.isArray(data?.operarios) ? (data.operarios as OperarioPos[]) : [],
    lanVersion: typeof data?.lanVersion === 'number' ? data.lanVersion : undefined,
    syncedAt: data?.syncedAt ? String(data.syncedAt) : undefined,
  };
}

let consecutiveLanFailures = 0;
let lastAutoHealTs = 0;
let lastCloudIpCheckTs = 0;

export async function fetchComanderoStateSmart(
  cfg: ComanderoLanConfig,
  onIpAutoHealed?: (newIp: string) => void
): Promise<
  | { ok: true; transport: ConnectionTransportMode; state: ComanderoLanState }
  | { ok: false; transport: ConnectionTransportMode; error: string }
> {
  // 1. Prioridad 1: Wi-Fi Local (:4545)
  if (cfg.hostIp) {
    const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/state`,
        { method: 'GET', headers: buildLanHeaders(cfg.lanKey), cache: 'no-store' },
        1500
      );
      if (res.ok) {
        const data = await res.json();
        const normalized = normalizeStatePayload(data);
        consecutiveLanFailures = 0;
        saveCachedState(normalized);
        return { ok: true, transport: 'LAN_WIFI', state: normalized };
      }
    } catch {
      consecutiveLanFailures += 1;
    }
  }

  // 2. Prioridad 2: Respaldo automático por Datos Móviles 4G / Nube
  if (cfg.cloudToken) {
    const cloudBase = normalizeCloudUrl(cfg.cloudUrl);
    try {
      const fecha = getColombiaDateStr();
      const res = await fetchWithTimeout(
        `${cloudBase}/api/pos?fecha=${encodeURIComponent(fecha)}&scope=full`,
        { method: 'GET', headers: buildCloudHeaders(cfg.cloudToken), cache: 'no-store' },
        6500
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.success) {
          const normalized = normalizeStatePayload(data);
          saveCachedState(normalized);

          // Auto-curación DHCP vía nube cada 30s si Caja Principal reportó nueva IP local
          const now = Date.now();
          if (now - lastCloudIpCheckTs > 30000) {
            lastCloudIpCheckTs = now;
            void fetchWithTimeout(
              `${cloudBase}/api/pos/cajas`,
              { method: 'GET', headers: buildCloudHeaders(cfg.cloudToken), cache: 'no-store' },
              3500
            )
              .then((r) => (r.ok ? r.json() : null))
              .then((cj) => {
                const cajas = Array.isArray(cj?.cajas) ? cj.cajas : [];
                const principal = cajas.find((c: Record<string, unknown>) => c.es_principal === true);
                const newIp = normalizeHostIp(String(principal?.ip_local || ''));
                if (newIp && newIp !== cfg.hostIp) {
                  onIpAutoHealed?.(newIp);
                }
              })
              .catch(() => {});
          }

          return { ok: true, transport: 'CLOUD_4G', state: normalized };
        }
      }
    } catch {
      // fallback a caché offline
    }
  }

  // 3. Auto-curación DHCP local en segundo plano si Wi-Fi cambió la IP de Caja Principal
  const now = Date.now();
  if (cfg.hostIp && consecutiveLanFailures >= 2 && now - lastAutoHealTs > 25000) {
    lastAutoHealTs = now;
    const parts = normalizeHostIp(cfg.hostIp).split('.');
    if (parts.length === 4) {
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      void discoverPrimaryServerOnSubnet(prefix, cfg.port).then((found) => {
        if (found?.hostIp && found.hostIp !== cfg.hostIp) {
          onIpAutoHealed?.(found.hostIp);
        }
      });
    }
  }

  const cached = loadCachedState();
  if (cached) {
    return { ok: true, transport: 'OFFLINE_QUEUE', state: cached };
  }
  return {
    ok: false,
    transport: 'OFFLINE_QUEUE',
    error: 'Sin conexión LAN ni 4G con la Caja Principal.',
  };
}

async function dispatchDirectOp(
  cfg: ComanderoLanConfig,
  action: string,
  payload: Record<string, unknown>,
  preferCloud = false
): Promise<{
  success: boolean;
  transport?: ConnectionTransportMode;
  code?: string;
  error?: string;
  orden?: PosOrden;
  [k: string]: unknown;
}> {
  const bodyObj = {
    action,
    caja_nombre: cfg.terminalAlias || 'Comandero Móvil',
    idempotency_key:
      typeof payload.idempotency_key === 'string' && payload.idempotency_key
        ? payload.idempotency_key
        : `apk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...payload,
  };

  // Vía 1: LAN Wi-Fi (/lan/action)
  if (!preferCloud && cfg.hostIp) {
    const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/action`,
        {
          method: 'POST',
          headers: buildLanHeaders(cfg.lanKey, true),
          body: JSON.stringify(bodyObj),
        },
        2200
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        consecutiveLanFailures = 0;
        return { success: true, transport: 'LAN_WIFI', ...data };
      }
      if (res.status === 401 || res.status === 421) {
        return {
          success: false,
          code: data?.code,
          error: data?.error || `Error HTTP ${res.status}`,
        };
      }
    } catch {
      consecutiveLanFailures += 1;
    }
  }

  // Vía 2: Failover 4G / Nube (/api/pos)
  if (cfg.cloudToken) {
    const cloudBase = normalizeCloudUrl(cfg.cloudUrl);
    try {
      const res = await fetchWithTimeout(
        `${cloudBase}/api/pos`,
        {
          method: 'POST',
          headers: buildCloudHeaders(cfg.cloudToken, true),
          body: JSON.stringify(bodyObj),
        },
        7000
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        return { success: true, transport: 'CLOUD_4G', ...data };
      }
      if (res.status >= 400 && res.status < 500) {
        return {
          success: false,
          code: data?.code,
          error: data?.error || `Error HTTP ${res.status}`,
        };
      }
    } catch {
      // network error -> fallback outbox
    }
  }

  return {
    success: false,
    code: 'NETWORK_UNAVAILABLE',
    error: 'Sin conexión LAN ni 4G en este momento.',
  };
}

export async function sendComanderoOpSmart(
  cfg: ComanderoLanConfig,
  action: string,
  payload: Record<string, unknown>,
  options?: { allowQueue?: boolean }
): Promise<{
  success: boolean;
  transport?: ConnectionTransportMode;
  queuedOffline?: boolean;
  code?: string;
  error?: string;
  orden?: PosOrden;
  [k: string]: unknown;
}> {
  const direct = await dispatchDirectOp(cfg, action, payload);
  if (direct.success) return direct;

  if (direct.code === 'NETWORK_UNAVAILABLE' && options?.allowQueue !== false) {
    const idempotency_key =
      typeof payload.idempotency_key === 'string' && payload.idempotency_key
        ? payload.idempotency_key
        : `apk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    enqueueOutboxOp(action, { ...payload, idempotency_key });
    return {
      success: true,
      transport: 'OFFLINE_QUEUE',
      queuedOffline: true,
    };
  }

  return direct;
}

export async function flushComanderoOutbox(cfg: ComanderoLanConfig): Promise<number> {
  const queue = getComanderoOutbox();
  if (queue.length === 0) return 0;

  const remaining: OutboxOp[] = [];
  let flushed = 0;

  for (let i = 0; i < queue.length; i += 1) {
    const op = queue[i];
    const res = await dispatchDirectOp(cfg, op.action, op.payload);
    if (res.success) {
      flushed += 1;
    } else if (res.code === 'NETWORK_UNAVAILABLE') {
      remaining.push(...queue.slice(i));
      break;
    } else {
      // Error de negocio definitivo (ej: ítem ya no existe); descartar para no atascar la cola
    }
  }

  saveComanderoOutbox(remaining);
  return flushed;
}

export async function printComandaSmart(
  cfg: ComanderoLanConfig,
  content: string,
  ordenId?: string | null,
  estacion = 'COCINA',
  printerIp = ''
): Promise<{ success: boolean; error?: string }> {
  if (!content.trim()) return { success: true };

  // 1. Directo por LAN (:4545/lan/print)
  if (cfg.hostIp) {
    const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/lan/print`,
        {
          method: 'POST',
          headers: buildLanHeaders(cfg.lanKey, true),
          body: JSON.stringify({ printerIp, content }),
        },
        2200
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) return { success: true };
    } catch {
      // fallback a cola en nube si hay 4G
    }
  }

  // 2. Cola remota vía 4G / Nube para que Caja Principal imprima en Cocina
  if (cfg.cloudToken) {
    const cloudRes = await dispatchDirectOp(
      cfg,
      'ENCOLAR_IMPRESION_COMANDA',
      {
        orden_id: ordenId || null,
        estacion,
        printer_ip: printerIp || null,
        contenido_escpos: content,
      },
      true
    );
    return { success: cloudRes.success, error: cloudRes.error };
  }

  return { success: false, error: 'Sin conexión LAN ni 4G para imprimir comanda.' };
}

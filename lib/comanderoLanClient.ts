import type { OperarioPos, PosMesa, PosOrden, ProductoVenta } from '@/components/pos/types';

export interface ComanderoLanConfig {
  hostIp: string;
  port: number;
  lanKey: string;
  terminalAlias: string;
  theme: 'LIGHT' | 'DARK';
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

const STORAGE_KEY = 'eliana_apk_lan_config_v1';

export const DEFAULT_COMANDERO_LAN_CONFIG: ComanderoLanConfig = {
  hostIp: '',
  port: 4545,
  lanKey: '',
  terminalAlias: 'Comandero Móvil',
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

export async function probeLanHost(
  hostIp: string,
  port = 4545,
  timeoutMs = 1300
): Promise<ComanderoHealthResult | null> {
  const cleanHost = normalizeHostIp(hostIp);
  if (!cleanHost) return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${buildLanBaseUrl(cleanHost, port)}/lan/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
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
  } finally {
    if (timer) clearTimeout(timer);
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

export async function fetchComanderoState(
  cfg: ComanderoLanConfig
): Promise<{ ok: true; state: ComanderoLanState } | { ok: false; code?: string; error: string }> {
  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  try {
    const res = await fetch(`${baseUrl}/lan/state`, {
      method: 'GET',
      headers: buildLanHeaders(cfg.lanKey),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        code: data?.code,
        error: data?.error || `Error HTTP ${res.status} al consultar Caja Principal`,
      };
    }
    return {
      ok: true,
      state: {
        mesas: Array.isArray(data?.mesas) ? data.mesas : [],
        ordenes: Array.isArray(data?.ordenes) ? data.ordenes : [],
        productos: Array.isArray(data?.productos) ? data.productos : [],
        operarios: Array.isArray(data?.operarios) ? data.operarios : [],
        lanVersion: typeof data?.lanVersion === 'number' ? data.lanVersion : undefined,
        syncedAt: data?.syncedAt ? String(data.syncedAt) : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      code: 'LAN_UNREACHABLE',
      error: `Sin conexión con Caja Principal (${cfg.hostIp}:${cfg.port}). Verifica Wi-Fi local.`,
    };
  }
}

export async function sendComanderoOp(
  cfg: ComanderoLanConfig,
  action: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; code?: string; error?: string; orden?: PosOrden; [k: string]: unknown }> {
  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  try {
    const res = await fetch(`${baseUrl}/lan/op`, {
      method: 'POST',
      headers: buildLanHeaders(cfg.lanKey, true),
      body: JSON.stringify({
        action,
        caja_nombre: cfg.terminalAlias || 'Comandero Móvil',
        idempotency_key: `apk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        ...payload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      return {
        success: false,
        code: data?.code,
        error: data?.error || `Error HTTP ${res.status}`,
      };
    }
    return { success: true, ...data };
  } catch {
    return {
      success: false,
      code: 'LAN_UNREACHABLE',
      error: 'No se pudo enviar la operación a Caja Principal por Red Local.',
    };
  }
}

export async function printViaPrimaryLan(
  cfg: ComanderoLanConfig,
  content: string,
  printerIp = ''
): Promise<{ success: boolean; error?: string }> {
  if (!content.trim()) return { success: true };
  const baseUrl = buildLanBaseUrl(cfg.hostIp, cfg.port);
  try {
    const res = await fetch(`${baseUrl}/lan/print`, {
      method: 'POST',
      headers: buildLanHeaders(cfg.lanKey, true),
      body: JSON.stringify({ printerIp, content }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data?.success),
      error: data?.error,
    };
  } catch {
    return { success: false, error: 'Error de red enviando impresión a Caja Principal.' };
  }
}

'use client';

import { isTauriDesktop } from '@/lib/posHardwareBridge';
import { sha256HexSafe } from '@/lib/sha256Pure';
import type { CargoPermissions } from '@/lib/rbacPermissions';

export const DESKTOP_TOKEN_KEY = 'eliana_desktop_auth_token_v1';
export const OFFLINE_SESSION_KEY = 'eliana_cached_session_v1';
export const OFFLINE_USERS_KEY = 'eliana_offline_users_v1';
export const BOUND_CAJA_CACHE_KEY = 'eliana_bound_caja_v1';
export const DESKTOP_SERVER_URL_KEY = 'eliana_pos_server_url';

export interface OfflineUserRecord {
  username: string;
  name: string;
  role: 'ADMIN' | 'GESTOR' | 'BODEGA' | 'OPERATIVO_POS' | 'SIN_ACCESO';
  cargo?: string;
  permissions?: CargoPermissions;
  passHash: string;
  pinHash?: string;
}

export interface CachedSessionUser {
  username: string;
  name: string;
  role: 'ADMIN' | 'GESTOR' | 'BODEGA' | 'OPERATIVO_POS' | 'SIN_ACCESO';
  cargo?: string;
  permissions?: CargoPermissions;
  cachedAt: number;
}

const DEFAULT_CLOUD_ORIGIN = 'https://lafincaweb.vercel.app';

export function getApiBaseUrl(): string {
  if (!isTauriDesktop()) return '';
  if (typeof window === 'undefined') return DEFAULT_CLOUD_ORIGIN;
  const raw = localStorage.getItem(DESKTOP_SERVER_URL_KEY) || DEFAULT_CLOUD_ORIGIN;
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    return parsed.origin;
  } catch {
    return DEFAULT_CLOUD_ORIGIN;
  }
}

export function getStoredDesktopToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(DESKTOP_TOKEN_KEY);
}

export function saveDesktopAuthSession(
  user: { username: string; name: string; role: string; cargo?: string; permissions?: CargoPermissions },
  token?: string,
  offlineUsers?: OfflineUserRecord[]
) {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem(DESKTOP_TOKEN_KEY, token);
  }
  const normalizedRole =
    user.role === 'ADMIN' || user.role === 'GESTOR' || user.role === 'BODEGA' || user.role === 'SIN_ACCESO'
      ? user.role
      : 'OPERATIVO_POS';
  const session: CachedSessionUser = {
    username: user.username,
    name: user.name,
    role: normalizedRole,
    ...(user.cargo ? { cargo: user.cargo } : {}),
    ...(user.permissions ? { permissions: user.permissions } : {}),
    cachedAt: Date.now(),
  };
  localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
  if (Array.isArray(offlineUsers) && offlineUsers.length > 0) {
    localStorage.setItem(OFFLINE_USERS_KEY, JSON.stringify(offlineUsers));
  }
}

export function getCachedOfflineSession(): CachedSessionUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSessionUser;
    // Vigencia de 14 días para operación offline
    if (Date.now() - (parsed.cachedAt || 0) > 14 * 24 * 60 * 60 * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearDesktopAuthSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(DESKTOP_TOKEN_KEY);
  localStorage.removeItem(OFFLINE_SESSION_KEY);
  localStorage.removeItem('eliana_auth_session');
  localStorage.removeItem('la_finca_auth_session');
}

export async function sha256Hex(input: string): Promise<string> {
  return sha256HexSafe(input);
}

export async function authenticateOffline(
  username: string,
  password: string
): Promise<CachedSessionUser | null> {
  if (typeof window === 'undefined') return null;
  const cleanUser = username.trim().toLowerCase();
  const cleanPass = password.trim();
  if (!cleanUser || !cleanPass) return null;

  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (!raw) return null;
    const users = JSON.parse(raw) as OfflineUserRecord[];
    const hash = await sha256Hex(`${cleanUser}:${cleanPass}`);
    const found = users.find((u) => u.username === cleanUser && u.passHash === hash);
    if (!found) return null;
    const session: CachedSessionUser = {
      username: found.username,
      name: found.name,
      role: found.role,
      cachedAt: Date.now(),
    };
    localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
    return session;
  } catch {
    return null;
  }
}

export async function verifySupervisorPinOffline(
  pin: string,
  operariosFallback?: Array<{
    id: string;
    nombre_cajero?: string;
    rol_sistema?: string;
    pin_hash?: string;
  }>
): Promise<{ ok: true; supervisorNombre: string } | { ok: false }> {
  if (typeof window === 'undefined') return { ok: false };
  const cleanPin = pin.trim();
  if (!cleanPin) return { ok: false };
  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (raw) {
      const users = JSON.parse(raw) as OfflineUserRecord[];
      for (const u of users) {
        if (u.role !== 'ADMIN' && u.role !== 'GESTOR') continue;
        const expectedPinHash = await sha256Hex(`pin:${u.username}:${cleanPin}`);
        const expectedPassHash = await sha256Hex(`${u.username}:${cleanPin}`);
        if (u.pinHash === expectedPinHash || u.passHash === expectedPassHash) {
          return { ok: true, supervisorNombre: u.name || u.username };
        }
      }
    }
    if (Array.isArray(operariosFallback) && operariosFallback.length > 0) {
      for (const op of operariosFallback) {
        if (op.rol_sistema !== 'ADMIN' && op.rol_sistema !== 'GESTOR') continue;
        if (!op.pin_hash) continue;
        const expectedWaiterPinHash = await sha256Hex(`pospin:${op.id}:${cleanPin}`);
        if (op.pin_hash === expectedWaiterPinHash) {
          return { ok: true, supervisorNombre: op.nombre_cajero || 'Supervisor' };
        }
      }
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function getDeviceTokenFromBinding(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('eliana_pos_terminal_binding_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { deviceToken?: string };
    return parsed?.deviceToken ? String(parsed.deviceToken).trim() : null;
  } catch {
    return null;
  }
}

function getUnifiedDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    localStorage.getItem('eliana_pos_device_id') ||
    localStorage.getItem('eliana_pos_device_id_v1') ||
    null
  );
}

async function invokeDesktopHttpProxy(
  url: string,
  method: string,
  headers: Headers,
  body: BodyInit | null | undefined,
  timeoutMs: number
): Promise<Response | null> {
  if (!isTauriDesktop() || typeof window === 'undefined') return null;
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
    __TAURI_INTERNALS__?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  };
  const invokeFn = w.__TAURI__?.core?.invoke || w.__TAURI_INTERNALS__?.invoke;
  if (!invokeFn) return null;

  const headerMap: Record<string, string> = {};
  headers.forEach((value, key) => {
    headerMap[key] = value;
  });

  let bodyStr: string | undefined;
  if (typeof body === 'string') {
    bodyStr = body;
  } else if (body instanceof URLSearchParams) {
    bodyStr = body.toString();
  }

  try {
    const res = await invokeFn<{ status: number; body: string; content_type: string }>('desktop_http_proxy', {
      req: {
        url,
        method,
        headers: headerMap,
        body: bodyStr,
        timeout_ms: timeoutMs,
      },
    });
    return new Response(res.body, {
      status: res.status,
      headers: { 'Content-Type': res.content_type || 'application/json' },
    });
  } catch {
    return null;
  }
}

export async function posFetch(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 8000, headers, ...rest } = init;

  // Fast-fail real cuando el navegador/WebView ya reporta estar offline
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('Sin conexión a internet (offline).');
    offlineErr.name = 'TypeError';
    throw offlineErr;
  }

  const baseUrl = getApiBaseUrl();
  const fullUrl = path.startsWith('http') ? path : `${baseUrl}${path}`;

  const mergedHeaders = new Headers(headers || {});
  const token = getStoredDesktopToken() || getDeviceTokenFromBinding();
  if (token && !mergedHeaders.has('Authorization')) {
    mergedHeaders.set('Authorization', `Bearer ${token}`);
  }
  if (!mergedHeaders.has('X-Eliana-Device-Id')) {
    const devId = getUnifiedDeviceId();
    if (devId && devId.trim()) {
      mergedHeaders.set('X-Eliana-Device-Id', devId.trim());
    }
  }

  const startedAt = Date.now();
  try {
    return await fetch(fullUrl, {
      ...rest,
      headers: mergedHeaders,
      signal: rest.signal || AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const errName = (err as { name?: string } | null)?.name || '';
    const isAbortOrTimeout = errName === 'TimeoutError' || errName === 'AbortError';
    const elapsedMs = Date.now() - startedAt;

    // Fallback nativo Rust: únicamente ante fallos rápidos (<1500ms) típicos de CORS/TLS en WebView2.
    // Nunca encadenar un segundo timeout tras AbortError/TimeoutError.
    if (
      !isAbortOrTimeout &&
      elapsedMs < 1500 &&
      isTauriDesktop() &&
      fullUrl.startsWith('http')
    ) {
      const proxyRes = await invokeDesktopHttpProxy(
        fullUrl,
        String(rest.method || 'GET').toUpperCase(),
        mergedHeaders,
        rest.body,
        Math.min(timeoutMs, 3000)
      );
      if (proxyRes) return proxyRes;
    }
    throw err;
  }
}

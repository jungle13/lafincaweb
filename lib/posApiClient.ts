'use client';

import { isTauriDesktop } from '@/lib/posHardwareBridge';
import { sha256HexSafe } from '@/lib/sha256Pure';
import { computeCloudRetryBackoffMs } from './posCloudPollingPolicy';
import { SUPER_ADMIN_USERNAMES, type CargoPermissions } from '@/lib/rbacPermissions';
import {
  canCancelCommandedWithAudit,
  isValidMotivoCodigoAnulacion,
  type PoliticaAnulacionComandados,
  type RolTerminal,
} from '@/lib/posConfig';
import {
  AMBIGUOUS_PIN_ERROR_MESSAGE,
  isValidFourDigitPin,
  resolveWaiterByFourDigitPinLocal,
  type OperarioPinAuthCandidate,
  type ResolveWaiterPinErrorCode,
} from '@/lib/posPinAuthEngine';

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

import {
  DEFAULT_CLOUD_ORIGIN,
  DEPRECATED_CLOUD_ORIGINS,
  isDeprecatedCloudOrigin,
  normalizeCloudOrigin,
} from '@/lib/cloudOrigin';
export {
  DEFAULT_CLOUD_ORIGIN,
  DEPRECATED_CLOUD_ORIGINS,
  isDeprecatedCloudOrigin,
  normalizeCloudOrigin,
};

function shouldInferHttpScheme(rawWithoutScheme: string): boolean {
  const hostPortPart = rawWithoutScheme.split('/')[0]?.split('?')[0]?.split('#')[0]?.trim() || '';
  if (!hostPortPart) return false;
  if (hostPortPart.startsWith('[')) {
    // IPv6 literal ej. [::1], [::], [::1]:3000
    return true;
  }
  const hasExplicitPort = /^[^:\s]+:\d+$/.test(hostPortPart);
  if (hasExplicitPort) return true;
  const hostname = hostPortPart.split(':')[0].toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.local')
  ) {
    return true;
  }
  // IPv4 privada RFC1918: 10.*, 192.168.*, 172.16..31.*
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function normalizePosCloudOrigin(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return DEFAULT_CLOUD_ORIGIN;
  if (isDeprecatedCloudOrigin(trimmed)) return DEFAULT_CLOUD_ORIGIN;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `${shouldInferHttpScheme(trimmed) ? 'http' : 'https'}://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (isDeprecatedCloudOrigin(parsed.origin)) {
      return DEFAULT_CLOUD_ORIGIN;
    }
    if (
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname === '::' ||
      parsed.hostname === '[::]'
    ) {
      parsed.hostname = 'localhost';
    }
    return parsed.origin;
  } catch {
    return DEFAULT_CLOUD_ORIGIN;
  }
}

function readAndMigrateStoredCloudOrigin(): string | null {
  try {
    const stored = localStorage.getItem(DESKTOP_SERVER_URL_KEY);
    if (!stored || !stored.trim()) return null;
    if (isDeprecatedCloudOrigin(stored)) {
      try {
        localStorage.setItem(DESKTOP_SERVER_URL_KEY, DEFAULT_CLOUD_ORIGIN);
      } catch {
        // ignore storage errors
      }
      return DEFAULT_CLOUD_ORIGIN;
    }
    return normalizePosCloudOrigin(stored);
  } catch {
    return null;
  }
}

export function getPosCloudBaseUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_CLOUD_ORIGIN;
  const migrated = readAndMigrateStoredCloudOrigin();
  if (migrated) return migrated;
  if (
    !isTauriDesktop() &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin) &&
    !window.location.hostname.toLowerCase().endsWith('tauri.localhost')
  ) {
    return normalizePosCloudOrigin(window.location.origin);
  }
  return DEFAULT_CLOUD_ORIGIN;
}

/**
 * Distingue el shell standalone de Tauri (`tauri.localhost`, esquema `tauri:` o
 * puerto dev Vite `:1420`) de una ventana WebView2 Suite (`suite_*`) que ya
 * navega sobre un origen HTTP(S) real de Next.js (`localhost:3000`, IP LAN `:3000`,
 * `eliana-pos.vercel.app`).
 */
export function isStandaloneTauriPosShell(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = String(window.location?.protocol || '').toLowerCase();
  const hostname = String(window.location?.hostname || '').toLowerCase();
  const port = String(window.location?.port || '');
  if (proto === 'tauri:') return true;
  if (hostname === 'tauri.localhost' || hostname.endsWith('.tauri.localhost')) return true;
  if (port === '1420') return true;
  return false;
}

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return isTauriDesktop() ? DEFAULT_CLOUD_ORIGIN : '';
  }
  if (!isStandaloneTauriPosShell()) return '';
  return readAndMigrateStoredCloudOrigin() || DEFAULT_CLOUD_ORIGIN;
}

export function buildDesktopSuiteSsoUrl(
  targetPath: string,
  token?: string | null
): string {
  const rawPath = (targetPath || '/').trim();
  const safePath =
    rawPath.startsWith('/') && !rawPath.startsWith('//') && !rawPath.startsWith('/\\')
      ? rawPath
      : '/';
  const base = getPosCloudBaseUrl();
  const cleanToken = (token || '').trim();
  if (cleanToken) {
    return `${base}/api/auth/sso?token=${encodeURIComponent(cleanToken)}&next=${encodeURIComponent(safePath)}`;
  }
  return `${base}${safePath}`;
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
    const parsed = JSON.parse(raw) as Partial<CachedSessionUser> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.username !== 'string' || !parsed.username.trim()) {
      return null;
    }
    // Vigencia de 14 días para operación offline
    if (Date.now() - Number(parsed.cachedAt || 0) > 14 * 24 * 60 * 60 * 1000) {
      return null;
    }
    return parsed as CachedSessionUser;
  } catch {
    return null;
  }
}

export function clearDesktopAuthSession() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(DESKTOP_TOKEN_KEY);
    localStorage.removeItem(OFFLINE_SESSION_KEY);
    localStorage.removeItem('eliana_auth_session');
    localStorage.removeItem('la_finca_auth_session');
  } catch {
    // ignore storage errors
  }
}

export async function sha256Hex(input: string): Promise<string> {
  return sha256HexSafe(input);
}

export interface OfflineOperarioFallback {
  id: string;
  username?: string;
  nombre_cajero?: string;
  rol_sistema?: string;
  acceso_admin_total?: boolean;
  acceso_pos_caja?: boolean;
  pin_hash?: string;
  pass_hash?: string;
  is_admin_authorizer?: boolean;
}

export type AdminSettingsAccessCode =
  | 'OK'
  | 'INVALID_CREDENTIALS'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'NO_CONNECTION';

export interface AdminSettingsAccessResult {
  ok: boolean;
  code: AdminSettingsAccessCode;
  authorizerName?: string;
  adminAccessToken?: string;
}

let inMemoryAdminAccessToken: string | null = null;

export function setPosAdminAccessToken(token: string | null): void {
  inMemoryAdminAccessToken = token && token.trim() ? token.trim() : null;
}

export function getPosAdminAccessToken(): string | null {
  return inMemoryAdminAccessToken;
}

export async function verifyAdminSettingsAccess(
  credential: string,
  options?: {
    username?: string;
    operarios?: OfflineOperarioFallback[];
    lanHost?: string | null;
    lanKey?: string | null;
  }
): Promise<AdminSettingsAccessResult> {
  const cleanCred = String(credential || '').trim();
  if (!cleanCred) {
    return { ok: false, code: 'INVALID_CREDENTIALS' };
  }
  const cleanUser = options?.username ? String(options.username).trim().toLowerCase() : undefined;

  // 1) Online: POST /api/pos action VERIFY_ADMIN_SETTINGS_ACCESS
  if (!isNavigatorExplicitlyOffline()) {
    try {
      const res = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'VERIFY_ADMIN_SETTINGS_ACCESS',
          credential: cleanCred,
          ...(cleanUser ? { username: cleanUser } : {}),
        }),
        timeoutMs: 4500,
        bypassCircuit: true,
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: AdminSettingsAccessCode;
        authorizerName?: string;
        adminAccessToken?: string;
      } | null;
      if (data && data.code) {
        if (res.ok && data.ok && data.code === 'OK') {
          return {
            ok: true,
            code: 'OK',
            authorizerName: data.authorizerName,
            adminAccessToken: data.adminAccessToken,
          };
        }
        if (res.status === 403 || data.code === 'INSUFFICIENT_PERMISSIONS') {
          return { ok: false, code: 'INSUFFICIENT_PERMISSIONS' };
        }
        if (res.status === 401 || data.code === 'INVALID_CREDENTIALS') {
          return { ok: false, code: 'INVALID_CREDENTIALS' };
        }
      }
    } catch {
      // Caer a respaldo LAN :4545
    }
  }

  // 2) Respaldo LAN: POST http://<lanHost>:4545/lan/verify-admin
  const rawHost = String(options?.lanHost || '').trim();
  if (rawHost) {
    const cleanHost = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const hostWithPort = cleanHost.includes(':') ? cleanHost : `${cleanHost}:4545`;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const lk = String(options?.lanKey || '').trim();
      if (lk) headers['X-Eliana-Lan-Key'] = lk;
      const lanRes = await fetch(`http://${hostWithPort}/lan/verify-admin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          credential: cleanCred,
          ...(cleanUser ? { username: cleanUser } : {}),
        }),
        signal: AbortSignal.timeout(3000),
      });
      const lanData = (await lanRes.json().catch(() => null)) as {
        ok?: boolean;
        code?: AdminSettingsAccessCode;
        authorizerName?: string;
      } | null;
      if (lanData && lanData.code) {
        if (lanRes.ok && lanData.ok && lanData.code === 'OK') {
          return {
            ok: true,
            code: 'OK',
            authorizerName: lanData.authorizerName,
          };
        }
        if (lanRes.status === 403 || lanData.code === 'INSUFFICIENT_PERMISSIONS') {
          return { ok: false, code: 'INSUFFICIENT_PERMISSIONS' };
        }
        if (lanRes.status === 401 || lanData.code === 'INVALID_CREDENTIALS') {
          return { ok: false, code: 'INVALID_CREDENTIALS' };
        }
      }
    } catch {
      // Caer a caché local en memoria / OFFLINE_USERS_KEY
    }
  }

  // 3) Caché local: operarios en memoria y/o OFFLINE_USERS_KEY
  let hadAnyCachedUsers = false;
  let matchedNonAdmin = false;

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(OFFLINE_USERS_KEY);
      if (raw) {
        const users = JSON.parse(raw) as OfflineUserRecord[];
        if (Array.isArray(users) && users.length > 0) {
          hadAnyCachedUsers = true;
          for (const u of users) {
            const uLower = (u.username || '').trim().toLowerCase();
            if (cleanUser && uLower !== cleanUser) continue;
            const expectedPinHash = await sha256Hex(`pin:${u.username}:${cleanCred}`);
            const expectedPassHash = await sha256Hex(`${u.username}:${cleanCred}`);
            const matches = u.pinHash === expectedPinHash || u.passHash === expectedPassHash;
            if (!matches) continue;
            const hasAdminPriv =
              u.role === 'ADMIN' ||
              u.role === 'GESTOR' ||
              isSuperAdminUsername(u.username);
            if (hasAdminPriv) {
              return { ok: true, code: 'OK', authorizerName: u.name || u.username };
            }
            matchedNonAdmin = true;
          }
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const ops = options?.operarios;
  if (Array.isArray(ops) && ops.length > 0) {
    hadAnyCachedUsers = true;
    for (const op of ops) {
      const opUser = (op.username || '').trim().toLowerCase();
      if (cleanUser && opUser !== cleanUser) continue;
      if (!op.pin_hash && !op.pass_hash) continue;
      const expectedPinHash = op.pin_hash ? await sha256Hex(`pospin:${op.id}:${cleanCred}`) : '';
      const expectedPassHash = op.pass_hash ? await sha256Hex(`pospass:${op.id}:${cleanCred}`) : '';
      const matches =
        (Boolean(op.pin_hash) && op.pin_hash === expectedPinHash) ||
        (Boolean(op.pass_hash) && op.pass_hash === expectedPassHash);
      if (!matches) continue;
      const hasAdminPriv =
        op.is_admin_authorizer === true ||
        (op.is_admin_authorizer !== false &&
          (op.rol_sistema === 'ADMIN' ||
            op.rol_sistema === 'GESTOR' ||
            op.acceso_admin_total === true ||
            isSuperAdminUsername(op.username)));
      if (hasAdminPriv) {
        return {
          ok: true,
          code: 'OK',
          authorizerName: op.nombre_cajero || op.username || 'Administrador',
        };
      }
      matchedNonAdmin = true;
    }
  }

  if (matchedNonAdmin) return { ok: false, code: 'INSUFFICIENT_PERMISSIONS' };
  if (hadAnyCachedUsers) return { ok: false, code: 'INVALID_CREDENTIALS' };
  return { ok: false, code: 'NO_CONNECTION' };
}

export interface ComanderoCloudBridgeAuthConfig {
  cloudUrl?: string;
  deviceToken?: string;
  deviceId?: string;
}

export interface AuthenticateComanderoPinParams<
  T extends OperarioPinAuthCandidate = OperarioPinAuthCandidate,
> {
  pin: string;
  operarios?: ReadonlyArray<T>;
  lanHost?: string | null;
  lanPort?: number;
  lanKey?: string | null;
  cloudBridgeConfig?: ComanderoCloudBridgeAuthConfig | null;
}

export type AuthenticateComanderoPinLayer = 'LOCAL' | 'LAN' | 'CLOUD';

export type AuthenticateComanderoPinResult<
  T extends OperarioPinAuthCandidate = OperarioPinAuthCandidate,
> =
  | { ok: true; waiter: T; layer: AuthenticateComanderoPinLayer }
  | {
      ok: false;
      code: ResolveWaiterPinErrorCode;
      error: string;
      layer?: AuthenticateComanderoPinLayer;
    };

/**
 * Autenticación unificada por PIN de 4 dígitos para Comanderas (PC y Android) en 3 capas:
 * 1. Local / Offline (<1 ms) contra hashes SHA-256 del directorio en memoria/caché.
 * 2. LAN (:4545) POST /lan/verify-waiter-pin si hay `lanHost` configurado.
 * 3. Cloud POST /api/pos/comandero-bridge (con `cloudBridgeConfig.deviceToken`) o POST /api/pos.
 */
export async function authenticateComanderoByFourDigitPin<
  T extends OperarioPinAuthCandidate = OperarioPinAuthCandidate,
>(
  params: AuthenticateComanderoPinParams<T>
): Promise<AuthenticateComanderoPinResult<T>> {
  const cleanPin = String(params.pin ?? '').trim();
  if (!isValidFourDigitPin(cleanPin)) {
    return {
      ok: false,
      code: 'INVALID_PIN',
      error: 'El PIN debe ser de exactamente 4 dígitos numéricos.',
      layer: 'LOCAL',
    };
  }

  // Capa 1: Local / Offline (<1 ms)
  const localResult = await resolveWaiterByFourDigitPinLocal<T>(
    cleanPin,
    params.operarios ?? []
  );
  if (localResult.ok) {
    return { ok: true, waiter: localResult.waiter, layer: 'LOCAL' };
  }
  if (
    localResult.code === 'AMBIGUOUS_PIN' ||
    localResult.code === 'INSUFFICIENT_PERMISSIONS'
  ) {
    return { ...localResult, layer: 'LOCAL' };
  }

  // Capa 2: LAN (:4545) cuando dio EMPTY_DIRECTORY o INVALID_PIN y hay lanHost
  const rawHost = String(params.lanHost || '').trim();
  if (rawHost) {
    const cleanHost = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const defaultPort =
      typeof params.lanPort === 'number' && params.lanPort > 0
        ? Math.trunc(params.lanPort)
        : 4545;
    const hostWithPort = cleanHost.includes(':') ? cleanHost : `${cleanHost}:${defaultPort}`;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const lk = String(params.lanKey || '').trim();
      if (lk) headers['X-Eliana-Lan-Key'] = lk;
      const lanRes = await fetch(`http://${hostWithPort}/lan/verify-waiter-pin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ pin: cleanPin }),
        signal: AbortSignal.timeout(3000),
      });
      const lanData = (await lanRes.json().catch(() => null)) as {
        ok?: boolean;
        code?: ResolveWaiterPinErrorCode;
        error?: string;
        waiter?: T;
      } | null;
      if (lanData) {
        if (lanRes.ok && lanData.ok && lanData.waiter) {
          return { ok: true, waiter: lanData.waiter, layer: 'LAN' };
        }
        if (lanRes.status === 409 || lanData.code === 'AMBIGUOUS_PIN') {
          return {
            ok: false,
            code: 'AMBIGUOUS_PIN',
            error: lanData.error || AMBIGUOUS_PIN_ERROR_MESSAGE,
            layer: 'LAN',
          };
        }
        if (lanRes.status === 403 || lanData.code === 'INSUFFICIENT_PERMISSIONS') {
          return {
            ok: false,
            code: 'INSUFFICIENT_PERMISSIONS',
            error: lanData.error || 'Este usuario no tiene permiso para Comanderas.',
            layer: 'LAN',
          };
        }
      }
    } catch {
      // LAN no disponible; continuar con Capa 3 (Cloud)
    }
  }

  // Capa 3: Cloud (comandero-bridge si hay deviceToken, o /api/pos en Web/Desktop)
  if (!isNavigatorExplicitlyOffline()) {
    try {
      let cloudRes: Response;
      const bridgeToken = String(params.cloudBridgeConfig?.deviceToken || '').trim();
      if (bridgeToken) {
        const cloudBase = String(params.cloudBridgeConfig?.cloudUrl || DEFAULT_CLOUD_ORIGIN).replace(
          /\/+$/,
          ''
        );
        const bridgeHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bridgeToken}`,
        };
        const bridgeDeviceId = String(params.cloudBridgeConfig?.deviceId || '').trim();
        if (bridgeDeviceId) {
          bridgeHeaders['X-Eliana-Device-Id'] = bridgeDeviceId;
        }
        cloudRes = await fetch(`${cloudBase}/api/pos/comandero-bridge`, {
          method: 'POST',
          headers: bridgeHeaders,
          body: JSON.stringify({
            action: 'VERIFY_COMANDERO_PIN_LOGIN',
            pin: cleanPin,
          }),
          signal: AbortSignal.timeout(4500),
        });
      } else {
        cloudRes = await posFetch('/api/pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'VERIFY_COMANDERO_PIN_LOGIN',
            pin: cleanPin,
          }),
          timeoutMs: 4500,
          bypassCircuit: true,
        });
      }

      const cloudData = (await cloudRes.json().catch(() => null)) as {
        ok?: boolean;
        code?: ResolveWaiterPinErrorCode;
        error?: string;
        waiter?: T;
      } | null;
      if (cloudData) {
        if (cloudRes.ok && cloudData.ok && cloudData.waiter) {
          return { ok: true, waiter: cloudData.waiter, layer: 'CLOUD' };
        }
        if (cloudRes.status === 409 || cloudData.code === 'AMBIGUOUS_PIN') {
          return {
            ok: false,
            code: 'AMBIGUOUS_PIN',
            error: cloudData.error || AMBIGUOUS_PIN_ERROR_MESSAGE,
            layer: 'CLOUD',
          };
        }
        if (cloudRes.status === 403 || cloudData.code === 'INSUFFICIENT_PERMISSIONS') {
          return {
            ok: false,
            code: 'INSUFFICIENT_PERMISSIONS',
            error: cloudData.error || 'Este usuario no tiene permiso para Comanderas.',
            layer: 'CLOUD',
          };
        }
        if (cloudRes.status === 401 || cloudData.code === 'INVALID_PIN') {
          return {
            ok: false,
            code: 'INVALID_PIN',
            error: cloudData.error || 'PIN incorrecto.',
            layer: 'CLOUD',
          };
        }
      }
    } catch {
      // Sin conectividad Cloud; retornar resultado local
    }
  }

  return { ...localResult, layer: 'LOCAL' };
}

function isSuperAdminUsername(username?: string): boolean {
  const clean = (username || '').trim().toLowerCase();
  return !!clean && (SUPER_ADMIN_USERNAMES as readonly string[]).includes(clean);
}

/**
 * Depura `eliana_offline_users_v1` eliminando usuarios que ya no están activos
 * en la lista de `operarios` recibida en `scope === 'full'`.
 */
export function pruneOfflineUsersCache(
  operarios: Array<{ username?: string | null; activo?: boolean | null }>
): number {
  if (typeof window === 'undefined' || !Array.isArray(operarios)) return 0;
  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (!raw) return 0;
    const cached = JSON.parse(raw) as OfflineUserRecord[];
    if (!Array.isArray(cached) || cached.length === 0) return 0;

    const activeUsernames = new Set<string>();
    for (const op of operarios) {
      if (op?.activo === false) continue;
      const u = String(op?.username || '').trim().toLowerCase();
      if (u) activeUsernames.add(u);
    }

    const filtered = cached.filter((u) => {
      const uLower = String(u?.username || '').trim().toLowerCase();
      return Boolean(uLower) && activeUsernames.has(uLower);
    });

    const removed = cached.length - filtered.length;
    if (removed > 0) {
      localStorage.setItem(OFFLINE_USERS_KEY, JSON.stringify(filtered));
    }
    return removed;
  } catch {
    return 0;
  }
}

export async function authenticateOffline(
  username: string,
  password: string,
  operariosFallback?: OfflineOperarioFallback[]
): Promise<CachedSessionUser | null> {
  if (typeof window === 'undefined') return null;
  const cleanUser = username.trim().toLowerCase();
  const cleanPass = password.trim();
  if (!cleanUser || !cleanPass) return null;

  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (raw) {
      const users = JSON.parse(raw) as OfflineUserRecord[];
      const hash = await sha256Hex(`${cleanUser}:${cleanPass}`);
      const found = users.find((u) => u.username === cleanUser && u.passHash === hash);
      if (found) {
        const session: CachedSessionUser = {
          username: found.username,
          name: found.name,
          role: found.role,
          cachedAt: Date.now(),
        };
        localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
        return session;
      }
    }

    // Relevo de cajero offline vía operariosFallback (ej. Corte X sin sesión previa en localStorage)
    if (Array.isArray(operariosFallback) && operariosFallback.length > 0) {
      for (const op of operariosFallback) {
        if (!op.pin_hash) continue;
        if (!op.acceso_pos_caja && !op.acceso_admin_total && !isSuperAdminUsername(op.username)) {
          continue;
        }
        const opUser = (op.username || '').trim().toLowerCase();
        if (opUser !== cleanUser) continue;
        const expectedPinHash = await sha256Hex(`pospin:${op.id}:${cleanPass}`);
        if (op.pin_hash === expectedPinHash) {
          const derivedRole: CachedSessionUser['role'] =
            op.acceso_admin_total || op.rol_sistema === 'ADMIN' || isSuperAdminUsername(op.username)
              ? 'ADMIN'
              : op.rol_sistema === 'GESTOR'
                ? 'GESTOR'
                : op.rol_sistema === 'BODEGA'
                  ? 'BODEGA'
                  : 'OPERATIVO_POS';
          const session: CachedSessionUser = {
            username: opUser,
            name: op.nombre_cajero || op.username || opUser,
            role: derivedRole,
            cachedAt: Date.now(),
          };
          localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
          return session;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifySupervisorPinOffline(
  pin: string,
  operariosFallback?: OfflineOperarioFallback[]
): Promise<{ ok: true; supervisorNombre: string } | { ok: false }> {
  if (typeof window === 'undefined') return { ok: false };
  const cleanPin = pin.trim();
  if (!cleanPin) return { ok: false };
  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (raw) {
      const users = JSON.parse(raw) as OfflineUserRecord[];
      for (const u of users) {
        const hasAdminPriv =
          u.role === 'ADMIN' ||
          u.role === 'GESTOR' ||
          isSuperAdminUsername(u.username);
        if (!hasAdminPriv) continue;
        const expectedPinHash = await sha256Hex(`pin:${u.username}:${cleanPin}`);
        const expectedPassHash = await sha256Hex(`${u.username}:${cleanPin}`);
        if (u.pinHash === expectedPinHash || u.passHash === expectedPassHash) {
          return { ok: true, supervisorNombre: u.name || u.username };
        }
      }
    }
    if (Array.isArray(operariosFallback) && operariosFallback.length > 0) {
      for (const op of operariosFallback) {
        const hasAdminPriv =
          op.rol_sistema === 'ADMIN' ||
          op.rol_sistema === 'GESTOR' ||
          op.acceso_admin_total === true ||
          isSuperAdminUsername(op.username);
        if (!hasAdminPriv) continue;
        if (!op.pin_hash) continue;
        const expectedWaiterPinHash = await sha256Hex(`pospin:${op.id}:${cleanPin}`);
        if (op.pin_hash === expectedWaiterPinHash) {
          return { ok: true, supervisorNombre: op.nombre_cajero || op.username || 'Supervisor' };
        }
      }
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export function requiresSupervisorPinOffline(
  action: string,
  payload: Record<string, unknown>,
  ordenes?: Array<{
    id?: string;
    items?: Array<{
      id?: string;
      estado_comanda?: string;
      notas_comanda?: string | null;
    }>;
  }>,
  policyContext?: {
    politicaAnulacionComandados?: PoliticaAnulacionComandados | string | null;
    rolTerminal?: RolTerminal | string | null;
    permitirAnulacionAuditoriaEnSecundaria?: boolean;
  }
): boolean {
  if (
    action === 'DEVOLVER_ITEM_FACTURADO' ||
    action === 'DEVOLVER_TICKET_COMPLETO' ||
    action === 'REGISTRAR_APERTURA_CAJON_SIN_VENTA'
  ) {
    return true;
  }

  const isCommandedState = (estado: unknown): boolean => {
    const up = String(estado || '').trim().toUpperCase();
    return up === 'COMANDADO' || up === 'ENTREGADO';
  };

  const isAuditBypassValid = (): boolean => {
    const rol = String(policyContext?.rolTerminal ?? payload.rol_terminal ?? 'PRINCIPAL')
      .trim()
      .toUpperCase();
    if (rol === 'COMANDERO') return false;
    const allowedByPolicy = canCancelCommandedWithAudit({
      politicaAnulacionComandados: policyContext?.politicaAnulacionComandados,
      rolTerminal: rol,
      permitirAnulacionAuditoriaEnSecundaria:
        policyContext?.permitirAnulacionAuditoriaEnSecundaria,
    });
    if (!allowedByPolicy) return false;
    const modoAuth = String(payload.modo_autorizacion || '').trim().toUpperCase();
    if (modoAuth !== 'CAJA_CON_AUDITORIA') return false;
    if (!isValidMotivoCodigoAnulacion(payload.motivo_codigo)) return false;
    if (
      String(payload.motivo_codigo).trim().toUpperCase() === 'OTRO' &&
      !String(payload.motivo || '').trim()
    ) {
      return false;
    }
    return true;
  };

  if (action === 'ANULAR_ITEM_ORDEN') {
    const checkCommanded = (): boolean => {
      if (isCommandedState(payload.estado_comanda)) {
        return true;
      }
      const targetItemId = String(payload.item_id || '').trim();
      const targetOrdenId = String(payload.orden_id || '').trim();
      if (!targetItemId || !Array.isArray(ordenes)) {
        return false;
      }
      const candidateOrders = targetOrdenId
        ? ordenes.filter((o) => String(o.id || '').trim() === targetOrdenId)
        : ordenes;
      for (const ord of candidateOrders) {
        if (!Array.isArray(ord.items)) continue;
        for (const it of ord.items) {
          if (String(it.id || '').trim() === targetItemId) {
            return isCommandedState(it.estado_comanda);
          }
        }
      }
      return false;
    };
    const isCmd = checkCommanded();
    if (!isCmd) return false;
    if (isAuditBypassValid()) return false;
    return true;
  }

  if (action === 'ANULAR_ORDEN_COMPLETA') {
    const targetOrdenId = String(payload.orden_id || '').trim();
    if (!targetOrdenId || !Array.isArray(ordenes)) {
      return false;
    }
    const ord = ordenes.find((o) => String(o.id || '').trim() === targetOrdenId);
    if (!ord || !Array.isArray(ord.items)) {
      return false;
    }
    const hasCmd = ord.items.some((it) => isCommandedState(it.estado_comanda));
    if (!hasCmd) return false;
    if (isAuditBypassValid()) return false;
    return true;
  }

  return false;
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

  const hardTimeoutMs = Math.max(1500, Number(timeoutMs || 8000) + 1200);
  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    const invokePromise = invokeFn<{ status: number; body: string; content_type: string }>('desktop_http_proxy', {
      req: {
        url,
        method,
        headers: headerMap,
        body: bodyStr,
        timeout_ms: timeoutMs,
      },
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error(`desktop_http_proxy timeout (${hardTimeoutMs}ms)`));
      }, hardTimeoutMs);
    });
    const res = await Promise.race([invokePromise, timeoutPromise]);
    const isNullBodyStatus = res.status === 204 || res.status === 205 || res.status === 304;
    return new Response(isNullBodyStatus ? null : res.body, {
      status: res.status,
      headers: { 'Content-Type': res.content_type || 'application/json' },
    });
  } catch {
    return null;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export const POS_CLOUD_CIRCUIT_COOLDOWN_MS = 15_000;
export const POS_CLOUD_POLLING_MAX_COOLDOWN_MS = 60_000;
export const POS_CLOUD_FORCE_SYNC_EVENT = 'eliana-pos-force-cloud-sync';
export const POS_CLOUD_CIRCUIT_CLOSED_EVENT = 'eliana-pos-cloud-circuit-closed';
export const POS_CLOUD_CIRCUIT_READY_EVENT = 'eliana-pos-cloud-circuit-ready';
export const POS_CLOUD_CIRCUIT_STATE_EVENT = 'eliana-pos-cloud-circuit-state';

const OFFLINE_CIRCUIT_RECHECK_MS = 5_000;
const RECONNECT_GRACE_WINDOW_MS = 8_000;

export type PosCloudCircuitStatus = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface PosCloudCircuitState {
  status: PosCloudCircuitStatus;
  isOpen: boolean;
  failureCount: number;
  openedAtMs: number | null;
  nextProbeAtMs: number | null;
  lastReason: string | null;
}

export class PosCloudUnavailableError extends Error {
  readonly code = 'POS_CLOUD_UNAVAILABLE';
  constructor(message = 'Servidor en nube temporalmente no disponible (circuito abierto).') {
    super(message);
    this.name = 'PosCloudUnavailableError';
  }
}

let posCloudCircuitState: {
  status: PosCloudCircuitStatus;
  failureCount: number;
  openedAtMs: number | null;
  lastReason: string | null;
  lastFailureKind: 'mutation' | 'polling' | 'network' | null;
} = {
  status: 'CLOSED',
  failureCount: 0,
  openedAtMs: null,
  lastReason: null,
  lastFailureKind: null,
};

let circuitHalfOpenTimer: ReturnType<typeof setTimeout> | null = null;
let pendingHalfOpenOnOnline = false;
let reconnectGraceUntilMs = 0;

function clearCircuitHalfOpenTimer(): void {
  if (circuitHalfOpenTimer !== null) {
    clearTimeout(circuitHalfOpenTimer);
    circuitHalfOpenTimer = null;
  }
}

function dispatchCircuitStateEvent(status: PosCloudCircuitStatus): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(POS_CLOUD_CIRCUIT_STATE_EVENT, {
        detail: { status, isOpen: status === 'OPEN' },
      })
    );
  }
}

function dispatchCircuitReadyEvent(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POS_CLOUD_CIRCUIT_READY_EVENT));
  }
}

function scheduleCircuitHalfOpenTimer(cooldownMs: number): void {
  clearCircuitHalfOpenTimer();
  if (typeof setTimeout === 'undefined') return;
  const delayMs = isNavigatorExplicitlyOffline()
    ? OFFLINE_CIRCUIT_RECHECK_MS
    : Math.max(50, cooldownMs + 50);
  circuitHalfOpenTimer = setTimeout(() => {
    circuitHalfOpenTimer = null;
    if (posCloudCircuitState.status !== 'OPEN') return;
    if (isNavigatorExplicitlyOffline()) {
      pendingHalfOpenOnOnline = true;
      scheduleCircuitHalfOpenTimer(OFFLINE_CIRCUIT_RECHECK_MS);
      return;
    }
    pendingHalfOpenOnOnline = false;
    posCloudCircuitState.status = 'HALF_OPEN';
    dispatchCircuitStateEvent('HALF_OPEN');
    dispatchCircuitReadyEvent();
  }, delayMs);
}

function isNavigatorExplicitlyOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function getCurrentCircuitCooldownMs(): number {
  const raw =
    posCloudCircuitState.failureCount > 0
      ? computeCloudRetryBackoffMs(posCloudCircuitState.failureCount)
      : POS_CLOUD_CIRCUIT_COOLDOWN_MS;
  return posCloudCircuitState.lastFailureKind === 'polling'
    ? Math.min(raw, POS_CLOUD_POLLING_MAX_COOLDOWN_MS)
    : raw;
}

export function getPosCloudCircuitState(nowMs = Date.now()): PosCloudCircuitState {
  const cooldownMs = getCurrentCircuitCooldownMs();
  if (isNavigatorExplicitlyOffline()) {
    return {
      status: 'OPEN',
      isOpen: true,
      failureCount: Math.max(1, posCloudCircuitState.failureCount),
      openedAtMs: posCloudCircuitState.openedAtMs ?? nowMs,
      nextProbeAtMs: nowMs + POS_CLOUD_CIRCUIT_COOLDOWN_MS,
      lastReason: posCloudCircuitState.lastReason || 'offline',
    };
  }

  if (
    posCloudCircuitState.status === 'OPEN' &&
    (pendingHalfOpenOnOnline ||
      (posCloudCircuitState.openedAtMs !== null &&
        nowMs - posCloudCircuitState.openedAtMs >= cooldownMs))
  ) {
    pendingHalfOpenOnOnline = false;
    posCloudCircuitState.status = 'HALF_OPEN';
    clearCircuitHalfOpenTimer();
    dispatchCircuitStateEvent('HALF_OPEN');
    if (typeof window !== 'undefined' && typeof setTimeout !== 'undefined') {
      setTimeout(() => {
        dispatchCircuitReadyEvent();
      }, 0);
    }
  }

  return {
    status: posCloudCircuitState.status,
    isOpen: posCloudCircuitState.status === 'OPEN',
    failureCount: posCloudCircuitState.failureCount,
    openedAtMs: posCloudCircuitState.openedAtMs,
    nextProbeAtMs:
      posCloudCircuitState.status === 'OPEN' && posCloudCircuitState.openedAtMs !== null
        ? posCloudCircuitState.openedAtMs + cooldownMs
        : null,
    lastReason: posCloudCircuitState.lastReason,
  };
}

export function preparePosCloudCircuitForReconnect(nowMs = Date.now()): void {
  clearCircuitHalfOpenTimer();
  pendingHalfOpenOnOnline = false;
  posCloudCircuitState.failureCount = Math.min(posCloudCircuitState.failureCount, 1);
  reconnectGraceUntilMs = nowMs + RECONNECT_GRACE_WINDOW_MS;
  if (posCloudCircuitState.status === 'OPEN') {
    posCloudCircuitState.status = 'HALF_OPEN';
    dispatchCircuitStateEvent('HALF_OPEN');
    dispatchCircuitReadyEvent();
  }
}

export function recordPosCloudSuccess(): void {
  clearCircuitHalfOpenTimer();
  pendingHalfOpenOnOnline = false;
  reconnectGraceUntilMs = 0;
  const prevStatus = posCloudCircuitState.status;
  const wasDegraded =
    prevStatus !== 'CLOSED' || posCloudCircuitState.failureCount > 0;
  posCloudCircuitState = {
    status: 'CLOSED',
    failureCount: 0,
    openedAtMs: null,
    lastReason: null,
    lastFailureKind: null,
  };
  if (prevStatus !== 'CLOSED') {
    dispatchCircuitStateEvent('CLOSED');
  }
  if (wasDegraded && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POS_CLOUD_CIRCUIT_CLOSED_EVENT));
  }
}

export function recordPosCloudFailure(
  reason?: string,
  opts?: { kind?: 'mutation' | 'polling' | 'network'; nowMs?: number }
): PosCloudCircuitState {
  const nowMs = opts?.nowMs ?? Date.now();
  const kind = opts?.kind ?? 'mutation';
  const inReconnectGrace = nowMs < reconnectGraceUntilMs;
  const nextFailures = inReconnectGrace
    ? Math.min(1, posCloudCircuitState.failureCount + 1)
    : posCloudCircuitState.failureCount + 1;
  const threshold =
    kind === 'polling' && posCloudCircuitState.status !== 'HALF_OPEN' ? 2 : 1;

  posCloudCircuitState.failureCount = nextFailures;
  posCloudCircuitState.lastReason = reason || posCloudCircuitState.lastReason || 'cloud_failure';
  posCloudCircuitState.lastFailureKind = kind;

  if (isNavigatorExplicitlyOffline() || nextFailures >= threshold) {
    const prevStatus = posCloudCircuitState.status;
    posCloudCircuitState.status = 'OPEN';
    posCloudCircuitState.openedAtMs = nowMs;
    if (isNavigatorExplicitlyOffline()) {
      pendingHalfOpenOnOnline = true;
      scheduleCircuitHalfOpenTimer(OFFLINE_CIRCUIT_RECHECK_MS);
    } else {
      scheduleCircuitHalfOpenTimer(getCurrentCircuitCooldownMs());
    }
    if (prevStatus !== 'OPEN') {
      dispatchCircuitStateEvent('OPEN');
    }
  }

  return getPosCloudCircuitState(nowMs);
}

export function resetPosCloudCircuit(): void {
  clearCircuitHalfOpenTimer();
  pendingHalfOpenOnOnline = false;
  reconnectGraceUntilMs = 0;
  const prevStatus = posCloudCircuitState.status;
  posCloudCircuitState = {
    status: 'CLOSED',
    failureCount: 0,
    openedAtMs: null,
    lastReason: null,
    lastFailureKind: null,
  };
  if (prevStatus !== 'CLOSED') {
    dispatchCircuitStateEvent('CLOSED');
  }
}

export async function probePosCloudHealthLightweight(timeoutMs = 3500): Promise<boolean> {
  try {
    const res = await posFetch('/api/health', {
      cache: 'no-store',
      timeoutMs,
      bypassCircuit: true,
    });
    const parsed = await parseJsonSafe<{ ok?: boolean }>(res);
    if (res.ok && parsed.ok && Boolean(parsed.data?.ok)) {
      recordPosCloudSuccess();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const TRANSPORT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'EPIPE',
  'FETCH_FAILED',
  'POS_CLOUD_UNAVAILABLE',
]);

const NON_RETRIABLE_HTTP_STATUSES = new Set([400, 401, 403, 404, 409, 422]);

export function isRetriableCloudOutageError(
  err: unknown,
  httpStatus?: number | null,
  bodyOrCode?: unknown
): boolean {
  if (
    err instanceof PosCloudUnavailableError ||
    (err as { name?: string } | null)?.name === 'PosCloudUnavailableError'
  ) {
    return true;
  }
  if (isNavigatorExplicitlyOffline()) {
    return true;
  }

  if (typeof httpStatus === 'number' && Number.isFinite(httpStatus)) {
    if (NON_RETRIABLE_HTTP_STATUSES.has(httpStatus)) {
      return false;
    }
    if (
      httpStatus === 429 ||
      httpStatus === 502 ||
      httpStatus === 503 ||
      httpStatus === 504 ||
      (httpStatus >= 520 && httpStatus <= 524)
    ) {
      return true;
    }
    if (httpStatus === 402) {
      const hasBusinessCode = (() => {
        if (!bodyOrCode || typeof bodyOrCode !== 'object') return false;
        const codeRaw = (bodyOrCode as { code?: unknown }).code;
        if (typeof codeRaw !== 'string') return false;
        const upper = codeRaw.trim().toUpperCase();
        return Boolean(upper && upper !== 'DEPLOYMENT_DISABLED');
      })();
      if (!hasBusinessCode) return true;
    }
    if (httpStatus === 500) {
      const hasBusinessCode = (() => {
        if (!bodyOrCode || typeof bodyOrCode !== 'object') return false;
        const codeRaw = (bodyOrCode as { code?: unknown }).code;
        if (typeof codeRaw !== 'string') return false;
        const upper = codeRaw.trim().toUpperCase();
        if (!upper) return false;
        if (TRANSPORT_ERROR_CODES.has(upper) || upper.startsWith('UND_ERR_')) return false;
        return true;
      })();
      if (hasBusinessCode) return false;

      if (err instanceof SyntaxError) return true;

      const textSample =
        typeof bodyOrCode === 'string'
          ? bodyOrCode
          : bodyOrCode && typeof bodyOrCode === 'object'
            ? String(
                (bodyOrCode as { error?: unknown; message?: unknown }).error ??
                  (bodyOrCode as { message?: unknown }).message ??
                  ''
              )
            : '';
      const trimmed = textSample.trim();
      if (!trimmed) return true;
      if (/<(!doctype|html|head|body)\b/i.test(trimmed)) return true;
      if (
        /fetch failed|econnreset|etimedout|econnrefused|enotfound|upstream|bad gateway|gateway time-?out|service unavailable|socket hang up/i.test(
          trimmed
        )
      ) {
        return true;
      }
      return false;
    }
  }

  if (err instanceof SyntaxError || err instanceof TypeError) {
    return true;
  }
  const errName = (err as { name?: string } | null)?.name || '';
  if (errName === 'AbortError' || errName === 'TimeoutError' || errName === 'TypeError') {
    return true;
  }
  if (
    err instanceof Error &&
    /failed to fetch|fetch failed|network|econnreset|etimedout|econnrefused|enotfound|upstream|timeout|aborted|offline|sin conexi[oó]n/i.test(
      err.message
    )
  ) {
    return true;
  }
  return false;
}

export function formatNonJsonHttpError(status: number, rawText?: string): string {
  const cleaned = String(rawText || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const snippet = cleaned.length > 120 ? `${cleaned.slice(0, 117)}...` : cleaned;
  const base = snippet
    ? `Error del servidor (HTTP ${status}): ${snippet}`
    : `Error del servidor (HTTP ${status}): respuesta inválida no JSON.`;
  if (status === 402 || status === 404 || status === 502 || status === 503) {
    return `${base} Verifica la URL del servidor nube.`;
  }
  return base;
}

export async function parseJsonSafe<T = Record<string, unknown>>(
  res: Response
): Promise<
  | { ok: true; data: T; rawText: string }
  | { ok: false; data: null; rawText: string; error: SyntaxError }
> {
  const rawText = await res.text();
  if (!rawText || !rawText.trim()) {
    return {
      ok: false,
      data: null,
      rawText: rawText || '',
      error: new SyntaxError('Respuesta vacía del servidor.'),
    };
  }
  try {
    const parsed = JSON.parse(rawText) as T;
    return { ok: true, data: parsed, rawText };
  } catch (e) {
    const synErr =
      e instanceof SyntaxError
        ? e
        : new SyntaxError(e instanceof Error ? e.message : 'JSON inválido del servidor.');
    return { ok: false, data: null, rawText, error: synErr };
  }
}

function resolveDefaultPosFetchTimeoutMs(
  path: string,
  method: string,
  body: BodyInit | null | undefined
): number {
  if (path.includes('/api/health')) return 2500;
  if (path.includes('scope=full')) return 5000;
  if (path.includes('scope=live')) return 4000;
  if (method === 'POST') {
    if (typeof body === 'string') {
      if (body.includes('"SYNC_OUTBOX_BATCH"')) return 25000;
      if (body.includes('"CIERRE_PARCIAL_TURNO"') || body.includes('"CIERRE_TOTAL_CAJA"')) {
        return 5000;
      }
    }
    return 3500;
  }
  return 8000;
}

async function closeCircuitIfValidCloudJson(pathOrUrl: string, res: Response): Promise<void> {
  if (!res.ok) return;
  const cleanPath = (() => {
    try {
      if (/^https?:\/\//i.test(pathOrUrl)) {
        return new URL(pathOrUrl).pathname;
      }
    } catch {
      // fallback to manual strip
    }
    return pathOrUrl.split('?')[0].split('#')[0];
  })();
  const isHealthOrPos =
    cleanPath === '/api/health' ||
    cleanPath === '/api/pos' ||
    cleanPath === '/api/pos/cajas' ||
    cleanPath.startsWith('/api/pos/cajas/') ||
    cleanPath === '/api/pos/kds' ||
    cleanPath.startsWith('/api/pos/kds/');
  if (!isHealthOrPos) return;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('json')) return;
  try {
    const clone = res.clone();
    const raw = await clone.text();
    if (!raw || !raw.trim()) return;
    const trimmed = raw.trim();
    if (trimmed.startsWith('<')) return;
    JSON.parse(trimmed);
    recordPosCloudSuccess();
  } catch {
    // Respuesta no-JSON o portal cautivo: no cerrar circuito
  }
}

export async function probePosCloudHealthAndResetCircuit(
  serverUrlOverride?: string
): Promise<{
  ok: boolean;
  latencyMs: number;
  status?: number;
  baseUrl: string;
  error?: string;
}> {
  if (typeof serverUrlOverride === 'string') {
    const rawOverride = serverUrlOverride.trim();
    if (rawOverride && typeof window !== 'undefined') {
      const normalized = normalizePosCloudOrigin(rawOverride);
      try {
        localStorage.setItem(DESKTOP_SERVER_URL_KEY, normalized);
      } catch {
        // ignore storage error
      }
    }
  }
  const baseUrl =
    getApiBaseUrl() || (typeof window !== 'undefined' ? window.location?.origin || '' : '');
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsed = () =>
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);

  try {
    const res = await posFetch('/api/health', {
      cache: 'no-store',
      timeoutMs: 5000,
      bypassCircuit: true,
    });
    const parsed = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
    const latencyMs = elapsed();
    if (res.ok && parsed.ok && Boolean(parsed.data?.ok)) {
      resetPosCloudCircuit();
      recordPosCloudSuccess();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(POS_CLOUD_FORCE_SYNC_EVENT, { detail: { forceNow: true } })
        );
      }
      return { ok: true, latencyMs, status: res.status, baseUrl };
    }
    return {
      ok: false,
      latencyMs,
      status: res.status,
      baseUrl,
      error: parsed.ok
        ? parsed.data?.error || `Respuesta HTTP ${res.status}`
        : `HTTP ${res.status}: respuesta no JSON`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      latencyMs: elapsed(),
      baseUrl,
      error: err instanceof Error ? err.message : 'No se pudo conectar al servidor',
    };
  }
}

function isDeviceTokenAllowedEndpoint(path: string, method: string): boolean {
  const cleanPath = path.split('?')[0].split('#')[0];
  if (
    cleanPath === '/api/pos' ||
    cleanPath.startsWith('/api/pos/kds') ||
    cleanPath.startsWith('/api/pos/cajas') ||
    cleanPath.startsWith('/api/admin-pos/dispositivos')
  ) {
    return true;
  }
  if (cleanPath.startsWith('/api/admin-pos/cajas') && method === 'PUT') {
    return true;
  }
  return false;
}

const POS_ETAG_CACHE_MAX_SIZE = 32;
const posEtagCache = new Map<
  string,
  { etag: string; bodyText: string; contentType: string }
>();

export function clearPosEtagCache(): void {
  posEtagCache.clear();
}

function getPosEtagCacheEntry(url: string) {
  const entry = posEtagCache.get(url);
  if (!entry) return undefined;
  posEtagCache.delete(url);
  posEtagCache.set(url, entry);
  return entry;
}

function setPosEtagCacheEntry(
  url: string,
  entry: { etag: string; bodyText: string; contentType: string }
): void {
  if (posEtagCache.has(url)) {
    posEtagCache.delete(url);
  } else if (posEtagCache.size >= POS_ETAG_CACHE_MAX_SIZE) {
    const oldestKey = posEtagCache.keys().next().value;
    if (oldestKey !== undefined) posEtagCache.delete(oldestKey);
  }
  posEtagCache.set(url, entry);
}

async function resolveEtagResponse(
  path: string,
  fullUrl: string,
  res: Response,
  cached: { etag: string; bodyText: string; contentType: string } | undefined,
  retryWithoutEtag?: () => Promise<Response>
): Promise<Response> {
  if (res.status === 304 && cached) {
    recordPosCloudSuccess();
    const outHeaders: Record<string, string> = {
      'Content-Type': cached.contentType,
      'X-Eliana-From-Etag-304': '1',
    };
    if (cached.etag) {
      outHeaders['ETag'] = cached.etag;
    }
    return new Response(cached.bodyText, {
      status: 200,
      headers: outHeaders,
    });
  }
  let effectiveRes = res;
  if (effectiveRes.status === 304 && !cached && retryWithoutEtag) {
    effectiveRes = await retryWithoutEtag();
  }
  if (effectiveRes.status === 304) {
    return new Response(JSON.stringify({ ok: false, error: 'HTTP 304 sin caché local' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  await closeCircuitIfValidCloudJson(path, effectiveRes);
  if (effectiveRes.status === 200) {
    const etag = effectiveRes.headers.get('etag') || effectiveRes.headers.get('ETag') || '';
    if (etag) {
      try {
        const bodyText = await effectiveRes.clone().text();
        setPosEtagCacheEntry(fullUrl, {
          etag,
          bodyText,
          contentType: effectiveRes.headers.get('content-type') || 'application/json',
        });
      } catch {
        // ignore clone/body error
      }
    }
  }
  return effectiveRes;
}

export async function posFetch(
  path: string,
  init: RequestInit & {
    timeoutMs?: number;
    bypassCircuit?: boolean;
    useEtagCache?: boolean;
  } = {}
): Promise<Response> {
  const { timeoutMs, bypassCircuit = false, useEtagCache = false, headers, ...rest } = init;
  const method = String(rest.method || 'GET').toUpperCase();
  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && timeoutMs > 0
      ? timeoutMs
      : resolveDefaultPosFetchTimeoutMs(path, method, rest.body);

  // Fast-fail real cuando el navegador/WebView ya reporta estar offline
  if (isNavigatorExplicitlyOffline()) {
    const offlineErr = new Error('Sin conexión a internet (offline).');
    offlineErr.name = 'TypeError';
    throw offlineErr;
  }

  // Fast-fail 0ms cuando el circuit breaker está OPEN y no se fuerza bypass
  if (!bypassCircuit && getPosCloudCircuitState().isOpen) {
    throw new PosCloudUnavailableError();
  }

  const baseUrl = getApiBaseUrl();
  const fullUrl = path.startsWith('http') ? path : `${baseUrl}${path}`;
  const isSameOrigin = !path.startsWith('http') && baseUrl === '';

  const mergedHeaders = new Headers(headers || {});
  const rawStoredToken = getStoredDesktopToken();
  const desktopUserJwt =
    rawStoredToken && !rawStoredToken.startsWith('eliana_dt_') ? rawStoredToken : null;
  const deviceToken = getDeviceTokenFromBinding();
  if (!mergedHeaders.has('Authorization')) {
    if (desktopUserJwt) {
      mergedHeaders.set('Authorization', `Bearer ${desktopUserJwt}`);
    } else if (deviceToken && isDeviceTokenAllowedEndpoint(path, method)) {
      mergedHeaders.set('Authorization', `Bearer ${deviceToken}`);
    }
  }
  if (!mergedHeaders.has('X-Eliana-Device-Id')) {
    const devId = getUnifiedDeviceId();
    if (devId && devId.trim()) {
      mergedHeaders.set('X-Eliana-Device-Id', devId.trim());
    }
  }
  if (
    inMemoryAdminAccessToken &&
    !mergedHeaders.has('X-Eliana-Admin-Access') &&
    (path.includes('/api/admin-pos/') ||
      path.includes('/api/pos/cajas') ||
      path.includes('/api/operarios') ||
      path.includes('/api/productos-venta'))
  ) {
    mergedHeaders.set('X-Eliana-Admin-Access', inMemoryAdminAccessToken);
  }

  const cachedEtagEntry =
    method === 'GET' && useEtagCache ? getPosEtagCacheEntry(fullUrl) : undefined;
  if (cachedEtagEntry?.etag && !mergedHeaders.has('If-None-Match')) {
    mergedHeaders.set('If-None-Match', cachedEtagEntry.etag);
  }

  const startedAt = Date.now();
  try {
    const fetchInit: RequestInit = {
      ...rest,
      ...(method === 'GET' && useEtagCache ? { cache: rest.cache ?? 'no-store' } : {}),
      credentials:
        rest.credentials ??
        (isSameOrigin ? 'same-origin' : isStandaloneTauriPosShell() ? 'omit' : 'include'),
      headers: mergedHeaders,
      signal: rest.signal || AbortSignal.timeout(effectiveTimeoutMs),
    };
    const res = await fetch(fullUrl, fetchInit);
    if (method === 'GET' && useEtagCache) {
      return await resolveEtagResponse(path, fullUrl, res, cachedEtagEntry, () => {
        const cleanHeaders = new Headers(mergedHeaders);
        cleanHeaders.delete('If-None-Match');
        return fetch(fullUrl, {
          ...fetchInit,
          headers: cleanHeaders,
          cache: 'no-store',
        });
      });
    }
    await closeCircuitIfValidCloudJson(path, res);
    return res;
  } catch (err) {
    const errName = (err as { name?: string } | null)?.name || '';
    const isAbortOrTimeout = errName === 'TimeoutError' || errName === 'AbortError';
    const elapsedMs = Date.now() - startedAt;

    // Fallback nativo Rust: únicamente en el shell standalone Tauri (`tauri.localhost` / `:1420`)
    // ante fallos de red/CORS/TLS en WebView2. En ventanas Suite HTTP(S)
    // con sesión por cookie HttpOnly no se usa el proxy Rust sin cookie jar.
    if (
      !isAbortOrTimeout &&
      !rest.signal?.aborted &&
      isTauriDesktop() &&
      isStandaloneTauriPosShell() &&
      fullUrl.startsWith('http')
    ) {
      const proxyTimeoutMs = Math.max(2500, Math.min(5000, effectiveTimeoutMs - elapsedMs + 1500));
      const proxyHeaders = new Headers(mergedHeaders);
      proxyHeaders.delete('If-None-Match');
      const proxyRes = await invokeDesktopHttpProxy(
        fullUrl,
        method,
        proxyHeaders,
        rest.body,
        proxyTimeoutMs
      );
      if (proxyRes) {
        if (method === 'GET' && useEtagCache) {
          return await resolveEtagResponse(path, fullUrl, proxyRes, cachedEtagEntry, async () => {
            const cleanHeaders = new Headers(proxyHeaders);
            cleanHeaders.delete('If-None-Match');
            const retryRes = await invokeDesktopHttpProxy(
              fullUrl,
              method,
              cleanHeaders,
              rest.body,
              proxyTimeoutMs
            );
            return (
              retryRes ||
              new Response(JSON.stringify({ ok: false, error: 'HTTP 304 sin caché local' }), {
                status: 502,
                headers: { 'Content-Type': 'application/json' },
              })
            );
          });
        }
        await closeCircuitIfValidCloudJson(path, proxyRes);
        return proxyRes;
      }
    }
    throw err;
  }
}

import { SUPER_ADMIN_USERNAMES, type CargoPermissions } from '@/lib/rbacPermissions';

export const AUTH_COOKIE_NAME = 'la_finca_token';
export const CAJERO_COOKIE_NAME = 'la_finca_cajero_token';
export const ADMIN_ACCESS_HEADER = 'x-eliana-admin-access';
export const POS_TERMINAL_ADMIN_SCOPE = 'POS_TERMINAL_ADMIN';

export type AuthEnforcementMode = 'audit' | 'enforce';

export type SystemRole = 'ADMIN' | 'GESTOR' | 'BODEGA' | 'OPERATIVO_POS' | 'SIN_ACCESO';

export interface VerifiedSession {
  username: string;
  name: string;
  role: SystemRole | 'admin' | 'cajero';
  cargo?: string;
  permissions?: CargoPermissions;
  scope?: string;
  iat: number;
  exp: number;
}

export function normalizeSystemRole(rawRole: string | undefined | null, username?: string | null): SystemRole {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanRole = String(rawRole || '').trim().toUpperCase();
  if ((SUPER_ADMIN_USERNAMES as readonly string[]).includes(cleanUser) || cleanRole === 'ADMIN') return 'ADMIN';
  if (cleanRole === 'GESTOR' || cleanRole === 'SUPERVISOR') return 'GESTOR';
  if (cleanRole === 'BODEGA') return 'BODEGA';
  if (cleanRole === 'SIN_ACCESO') return 'SIN_ACCESO';
  if (cleanRole === 'OPERATIVO_POS' || cleanRole === 'CAJERO' || cleanRole === 'MESERO') return 'OPERATIVO_POS';
  return 'OPERATIVO_POS';
}

interface ServerUserRecord {
  password: string;
  name: string;
}

// Credenciales por defecto solo en servidor (unificadas a 1234, mín. 4 dígitos).
const DEFAULT_SERVER_USERS: Record<string, ServerUserRecord> = {
  admin: { password: '1234', name: 'Admin' },
  eliana: { password: '1234', name: 'Eliana' },
  arturo: { password: '1234', name: 'Arturo' },
  jackeline: { password: '1234', name: 'Jackeline' },
};

function getAuthSecret(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'dev-only-lafinca-fallback-secret-change-in-prod'
  );
}

export function getAuthEnforcementMode(): AuthEnforcementMode {
  if (process.env.AUTH_ENFORCEMENT === 'audit') return 'audit';
  if (process.env.AUTH_ENFORCEMENT === 'enforce') return 'enforce';
  return process.env.NODE_ENV === 'production' ? 'enforce' : 'audit';
}

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxAttempts = 10,
  windowMs = 300_000
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cur = rateLimitStore.get(key);
  if (!cur || now > cur.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (cur.count >= maxAttempts) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)) };
  }
  cur.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const secretBytes = new TextEncoder().encode(getAuthSecret());
  return crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

export async function signAuthToken(
  payload: {
    username: string;
    name: string;
    role: SystemRole | 'admin' | 'cajero';
    cargo?: string;
    permissions?: CargoPermissions;
    scope?: string;
  },
  ttlSeconds = 2592000 // 30 días
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: VerifiedSession = {
    username: payload.username,
    name: payload.name,
    role: payload.role,
    ...(payload.cargo ? { cargo: payload.cargo } : {}),
    ...(payload.permissions ? { permissions: payload.permissions } : {}),
    ...(payload.scope ? { scope: payload.scope } : {}),
    iat: now,
    exp: now + ttlSeconds,
  };

  const payloadBytes = new TextEncoder().encode(JSON.stringify(fullPayload));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await importHmacKey('sign');
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));

  return `${payloadB64}.${sigB64}`;
}

export async function verifyAuthToken(token: string | undefined | null): Promise<VerifiedSession | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importHmacKey('verify');
    const sigBytes = fromBase64Url(sigB64);
    const sigBuffer = new Uint8Array(sigBytes).buffer;
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBuffer,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = JSON.parse(payloadJson) as VerifiedSession;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.username || !parsed.exp || parsed.exp < now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getServerUsersMap(): Record<string, ServerUserRecord> {
  let usersMap: Record<string, ServerUserRecord> = DEFAULT_SERVER_USERS;
  if (process.env.AUTH_USERS_JSON) {
    try {
      const parsed = JSON.parse(process.env.AUTH_USERS_JSON);
      if (parsed && typeof parsed === 'object') {
        usersMap = parsed;
      }
    } catch (e) {
      console.error('[authServer] AUTH_USERS_JSON inválido, usando mapa por defecto:', e);
    }
  }
  return usersMap;
}

export async function signAdminAccessToken(
  authorizerName: string,
  username: string,
  ttlSeconds = 1800 // 30 minutos
): Promise<string> {
  return signAuthToken(
    {
      username,
      name: authorizerName,
      role: 'ADMIN',
      scope: POS_TERMINAL_ADMIN_SCOPE,
    },
    ttlSeconds
  );
}

export async function verifyAdminAccessToken(
  token: string | undefined | null
): Promise<VerifiedSession | null> {
  const session = await verifyAuthToken(token);
  if (!session || session.scope !== POS_TERMINAL_ADMIN_SCOPE) return null;
  return session;
}

export function validateAdminCredentials(
  username: string,
  password: string
): { username: string; name: string } | null {
  const cleanUser = username.trim().toLowerCase();
  const cleanPass = password.trim();
  if (!cleanUser || !cleanPass) return null;

  const usersMap = getServerUsersMap();
  const record = usersMap[cleanUser];
  if (record && record.password === cleanPass) {
    return { username: cleanUser, name: record.name || cleanUser };
  }
  return null;
}

export function logSecurityAudit(route: string, method: string, reason: string, extra?: string): void {
  const mode = getAuthEnforcementMode();
  console.warn(
    `[SECURITY_AUDIT] mode=${mode} route=${route} method=${method} reason=${reason}${extra ? ` ${extra}` : ''}`
  );
}

export type AuthRequestSource =
  | 'admin-access-header'
  | 'cookie'
  | 'authorization-bearer'
  | 'x-eliana-token';

export interface AuthRequestLike {
  headers: Pick<Headers, 'get'>;
  cookies?: {
    get(name: string): { value?: string } | undefined;
  };
}

export interface ResolvedRequestSession {
  session: VerifiedSession | null;
  source: AuthRequestSource | null;
  deviceToken: string | null;
}

export type AdminOrGestorAuthResult =
  | {
      authenticated: true;
      authorized: true;
      status: 200;
      session: VerifiedSession;
      role: SystemRole;
      source: AuthRequestSource;
      error?: undefined;
    }
  | {
      authenticated: false;
      authorized: false;
      status: 401;
      session: null;
      role: null;
      source: null;
      error: string;
    }
  | {
      authenticated: true;
      authorized: false;
      status: 403;
      session: VerifiedSession;
      role: SystemRole;
      source: AuthRequestSource;
      error: string;
    };

function parseCookieValue(cookieHeader: string | null | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      const rawVal = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(rawVal) || null;
      } catch {
        return rawVal || null;
      }
    }
  }
  return null;
}

function extractBearerHeaderToken(headers: Pick<Headers, 'get'>): string | null {
  const authHeader = headers.get('authorization') || headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  return token || null;
}

function isDeviceToken(token: string | null | undefined): boolean {
  return Boolean(token && token.trim().startsWith('eliana_dt_'));
}

export function extractDeviceTokenFromRequest(req: AuthRequestLike): string | null {
  const bearer = extractBearerHeaderToken(req.headers);
  if (isDeviceToken(bearer)) return bearer!.trim();
  const xTok = (req.headers.get('x-eliana-token') || '').trim();
  if (isDeviceToken(xTok)) return xTok;
  const cookieTok =
    req.cookies?.get(AUTH_COOKIE_NAME)?.value?.trim() ||
    parseCookieValue(req.headers.get('cookie'), AUTH_COOKIE_NAME)?.trim() ||
    '';
  if (isDeviceToken(cookieTok)) return cookieTok;
  return null;
}

/**
 * Resuelve la sesión verificada evaluando secuencialmente múltiples fuentes
 * sin cortocircuitar cuando una fuente contiene un token inválido, vencido
 * o de dispositivo (`eliana_dt_*`).
 *
 * Orden:
 *  1. Header `x-eliana-admin-access` -> verifyAdminAccessToken
 *  2. Cookie `la_finca_token` (no `eliana_dt_*`) -> verifyAuthToken
 *  3. Header `Authorization: Bearer <tok>` (no `eliana_dt_*`) -> verifyAuthToken
 *  4. Header `x-eliana-token` (no `eliana_dt_*`) -> verifyAuthToken
 */
export async function resolveVerifiedRequestSession(
  req: AuthRequestLike,
  options?: { acceptAdminAccessHeader?: boolean }
): Promise<ResolvedRequestSession> {
  const acceptAdminAccess = options?.acceptAdminAccessHeader !== false;
  const deviceToken = extractDeviceTokenFromRequest(req);

  if (acceptAdminAccess) {
    const adminAccessTok = (req.headers.get(ADMIN_ACCESS_HEADER) || '').trim();
    if (adminAccessTok) {
      const adminSession = await verifyAdminAccessToken(adminAccessTok);
      if (adminSession) {
        return { session: adminSession, source: 'admin-access-header', deviceToken };
      }
    }
  }

  const cookieTok =
    req.cookies?.get(AUTH_COOKIE_NAME)?.value?.trim() ||
    parseCookieValue(req.headers.get('cookie'), AUTH_COOKIE_NAME)?.trim() ||
    '';
  if (cookieTok && !isDeviceToken(cookieTok)) {
    const cookieSession = await verifyAuthToken(cookieTok);
    if (cookieSession) {
      return { session: cookieSession, source: 'cookie', deviceToken };
    }
  }

  const bearerTok = extractBearerHeaderToken(req.headers);
  if (bearerTok && !isDeviceToken(bearerTok)) {
    const bearerSession = await verifyAuthToken(bearerTok);
    if (bearerSession) {
      return { session: bearerSession, source: 'authorization-bearer', deviceToken };
    }
  }

  const xTok = (req.headers.get('x-eliana-token') || '').trim();
  if (xTok && !isDeviceToken(xTok)) {
    const xSession = await verifyAuthToken(xTok);
    if (xSession) {
      return { session: xSession, source: 'x-eliana-token', deviceToken };
    }
  }

  return { session: null, source: null, deviceToken };
}

export async function authorizeAdminOrGestorRequest(
  req: AuthRequestLike,
  options?: { acceptAdminAccessHeader?: boolean }
): Promise<AdminOrGestorAuthResult> {
  const { session, source } = await resolveVerifiedRequestSession(req, options);
  if (!session || !source) {
    return {
      authenticated: false,
      authorized: false,
      status: 401,
      session: null,
      role: null,
      source: null,
      error: 'No autorizado. Inicia sesión nuevamente.',
    };
  }

  const cleanUser = String(session.username || '').trim().toLowerCase();
  const isSuperAdmin = (SUPER_ADMIN_USERNAMES as readonly string[]).includes(cleanUser);
  const role = normalizeSystemRole(session.role, session.username);
  const hasAdminTotal = session.permissions?.acceso_admin_total === true;

  if (role === 'ADMIN' || role === 'GESTOR' || hasAdminTotal || isSuperAdmin) {
    return {
      authenticated: true,
      authorized: true,
      status: 200,
      session,
      role,
      source,
    };
  }

  return {
    authenticated: true,
    authorized: false,
    status: 403,
    session,
    role,
    source,
    error: 'Acceso denegado: se requiere rol ADMIN o GESTOR.',
  };
}

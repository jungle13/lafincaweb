import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  CAJERO_COOKIE_NAME,
  extractDeviceTokenFromRequest,
  getAuthEnforcementMode,
  logSecurityAudit,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { resolveEffectivePermissions } from '@/lib/rbacPermissions';

const PUBLIC_API_PREFIXES = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/auth/sso',
  '/api/pos/version',
  '/api/pos/download-apk',
  '/api/pos/cajas',
  '/api/pos/comandero-bridge',
  '/api/pos/distancia-domicilio',
  '/api/empresa',
  '/api/health',
  '/api/telemetry/client-error',
  '/api/telegram/webhook',
];

const ADMIN_ONLY_API_PREFIXES = [
  '/api/compras',
  '/api/ventas',
  '/api/costeo-diario',
  '/api/operarios',
  '/api/admin-pos',
  '/api/proveedores',
  '/api/catalogo',
  '/api/recetas',
  '/api/crm',
  '/api/periodos',
  '/api/informes',
  '/api/notificaciones',
  '/api/auditoria-cocina',
];

function unauthorizedResponse(route: string, hint: string, status = 401) {
  return NextResponse.json(
    {
      error: status === 403 ? 'Acceso denegado para tu rol' : 'No autorizado',
      code: status === 403 ? 'FORBIDDEN_ROLE' : 'AUTH_REQUIRED',
      route,
      hint,
    },
    { status }
  );
}

function resolveCorsOrigin(req: NextRequest): string | null {
  const origin = req.headers.get('origin') || '';
  if (
    origin === 'tauri://localhost' ||
    origin === 'http://tauri.localhost' ||
    origin === 'https://tauri.localhost' ||
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    origin === 'capacitor://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return origin;
  }
  return null;
}

function applyCorsHeaders(res: NextResponse, origin: string | null): NextResponse {
  if (!origin) return res;
  res.headers.set('Access-Control-Allow-Origin', origin);
  res.headers.set('Access-Control-Allow-Credentials', 'true');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Eliana-Token, X-Eliana-Admin-Access, X-Eliana-Lan-Key, X-Eliana-Device-Id, X-Eliana-Device-Token, If-None-Match, Cache-Control, Pragma'
  );
  res.headers.set('Access-Control-Expose-Headers', 'ETag, X-Eliana-From-Etag-304');
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}

const DEVICE_TOKEN_CACHE_TTL_MS = 60_000;
const DEVICE_TOKEN_CACHE_MAX_SIZE = 64;
const deviceTokenValidCache = new Map<string, number>();

async function verifyDeviceTokenInMiddleware(token: string, deviceId: string): Promise<boolean> {
  if (!token.startsWith('eliana_dt_') || !deviceId) return false;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !serviceKey) return false;
  try {
    const data = new TextEncoder().encode(`eliana:device-token:${token.trim()}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const cacheKey = `${deviceId}:${hashHex}`;
    const now = Date.now();
    const cachedExpiry = deviceTokenValidCache.get(cacheKey);
    if (cachedExpiry !== undefined) {
      if (cachedExpiry > now) {
        return true;
      }
      deviceTokenValidCache.delete(cacheKey);
    }
    const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/pos_cajas?select=id&device_id=eq.${encodeURIComponent(deviceId)}&device_token_hash=eq.${hashHex}&activa=eq.true&limit=1`;
    const res = await fetch(url, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const rows = await res.json();
    const isValid = Array.isArray(rows) && rows.length > 0;
    if (isValid) {
      if (deviceTokenValidCache.size >= DEVICE_TOKEN_CACHE_MAX_SIZE) {
        const oldestKey = deviceTokenValidCache.keys().next().value;
        if (oldestKey !== undefined) deviceTokenValidCache.delete(oldestKey);
      }
      deviceTokenValidCache.set(cacheKey, now + DEVICE_TOKEN_CACHE_TTL_MS);
    }
    return isValid;
  } catch {
    return false;
  }
}

async function resolveEdgeUserSession(req: NextRequest) {
  const cookieTok = req.cookies.get(AUTH_COOKIE_NAME)?.value?.trim();
  if (cookieTok && !cookieTok.startsWith('eliana_dt_')) {
    const cookieSession = await verifyAuthToken(cookieTok);
    if (cookieSession) return cookieSession;
  }

  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearerTok = authHeader.slice(7).trim();
    if (bearerTok && !bearerTok.startsWith('eliana_dt_')) {
      const bearerSession = await verifyAuthToken(bearerTok);
      if (bearerSession) return bearerSession;
    }
  }

  const xTok = (req.headers.get('x-eliana-token') || '').trim();
  if (xTok && !xTok.startsWith('eliana_dt_')) {
    const xSession = await verifyAuthToken(xTok);
    if (xSession) return xSession;
  }

  return null;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (!pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  const corsOrigin = resolveCorsOrigin(req);
  if (req.method === 'OPTIONS') {
    return applyCorsHeaders(new NextResponse(null, { status: 204 }), corsOrigin);
  }

  // Rutas públicas explícitas (auth y webhook de Telegram con su propio secreto)
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return applyCorsHeaders(NextResponse.next(), corsOrigin);
  }

  const mode = getAuthEnforcementMode();

  // Token efímero de sesión Admin en terminal (X-Eliana-Admin-Access, scope=POS_TERMINAL_ADMIN)
  // Compatible 100% con Edge Runtime (Web Crypto API, sin node:crypto).
  if (
    pathname.startsWith('/api/admin-pos/') ||
    pathname.startsWith('/api/operarios') ||
    pathname.startsWith('/api/productos-venta')
  ) {
    const adminAccessTok = req.headers.get(ADMIN_ACCESS_HEADER)?.trim();
    if (adminAccessTok && (await verifyAdminAccessToken(adminAccessTok))) {
      return applyCorsHeaders(NextResponse.next(), corsOrigin);
    }
  }

  const adminSession = await resolveEdgeUserSession(req);
  const deviceToken = extractDeviceTokenFromRequest(req);

  // Usuario con sesión principal válida (ADMIN, GESTOR, BODEGA, OPERATIVO_POS o legacy admin)
  if (
    adminSession &&
    (adminSession.role === 'ADMIN' ||
      adminSession.role === 'GESTOR' ||
      adminSession.role === 'BODEGA' ||
      adminSession.role === 'OPERATIVO_POS' ||
      adminSession.role === 'admin')
  ) {
    const normRole = normalizeSystemRole(adminSession.role, adminSession.username);
    const perms = resolveEffectivePermissions({
      username: adminSession.username,
      role: normRole,
      cargoArea: adminSession.cargo,
      cargoRecord: adminSession.permissions,
    });

    const isCosteoRoute = pathname.startsWith('/api/costeo-diario');
    const isCatalogRead = (pathname.startsWith('/api/catalogo') || pathname.startsWith('/api/periodos')) && req.method === 'GET';
    const isPosHardwareConfig =
      pathname.startsWith('/api/admin-pos/dispositivos') ||
      (pathname.startsWith('/api/admin-pos/cajas') && (req.method === 'GET' || req.method === 'PUT'));
    const isAdminOnly = ADMIN_ONLY_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));

    if (!perms.acceso_admin_total && isAdminOnly) {
      const allowedByBodega =
        (isCosteoRoute && (perms.acceso_costeo || perms.acceso_ingreso_rapido)) ||
        (isCatalogRead && (perms.acceso_costeo || perms.acceso_ingreso_rapido)) ||
        (isPosHardwareConfig && perms.acceso_pos_caja);

      if (!allowedByBodega) {
        logSecurityAudit(pathname, req.method, 'FORBIDDEN_ROLE', `user=${adminSession.username}`);
        if (mode === 'enforce') {
          return applyCorsHeaders(
            unauthorizedResponse(
              pathname,
              'Tu cargo no tiene permisos para acceder a este módulo administrativo.',
              403
            ),
            corsOrigin
          );
        }
      }
    }

    if (
      pathname.startsWith('/api/libros-apoyo') &&
      !perms.acceso_admin_total &&
      (!perms.acceso_libro_caja || normRole === 'BODEGA')
    ) {
      logSecurityAudit(pathname, req.method, 'FORBIDDEN_ROLE', `user=${adminSession.username}`);
      if (mode === 'enforce') {
        return applyCorsHeaders(
          unauthorizedResponse(
            pathname,
            'Tu cargo no tiene permisos para acceder al Libro de Caja.',
            403
          ),
          corsOrigin
        );
      }
    }
    return applyCorsHeaders(NextResponse.next(), corsOrigin);
  }

  // Portal de cajeros (/api/libros-apoyo): permite POST (LOGIN_CAJERO se valida dentro del route) o cookie de cajero
  if (pathname.startsWith('/api/libros-apoyo')) {
    const cajeroToken = req.cookies.get(CAJERO_COOKIE_NAME)?.value;
    const cajeroSession = await verifyAuthToken(cajeroToken);

    if (cajeroSession && cajeroSession.role === 'cajero') {
      return applyCorsHeaders(NextResponse.next(), corsOrigin);
    }

    // Permitir que POST /api/libros-apoyo llegue al handler para LOGIN_CAJERO;
    // el handler valida la sesión para las demás acciones.
    if (req.method === 'POST') {
      return applyCorsHeaders(NextResponse.next(), corsOrigin);
    }

    logSecurityAudit(pathname, req.method, 'MISSING_CAJERO_OR_ADMIN_SESSION');
    if (mode === 'enforce') {
      return applyCorsHeaders(
        unauthorizedResponse(
          pathname,
          'Falta sesión válida de cajero o administrador (la_finca_cajero_token / la_finca_token).'
        ),
        corsOrigin
      );
    }

    const res = NextResponse.next();
    res.headers.set('x-security-audit', 'missing-cajero-or-admin-session');
    return applyCorsHeaders(res, corsOrigin);
  }

  // Comanderos de Escritorio / Cajas vinculados con device_token (eliana_dt_...) sin usuario personal
  if (
    (pathname === '/api/pos' ||
      pathname.startsWith('/api/pos/kds') ||
      pathname.startsWith('/api/admin-pos/dispositivos') ||
      (pathname.startsWith('/api/admin-pos/cajas') && req.method === 'PUT')) &&
    deviceToken?.startsWith('eliana_dt_')
  ) {
    const deviceId = (req.headers.get('x-eliana-device-id') || '').trim();
    if (await verifyDeviceTokenInMiddleware(deviceToken, deviceId)) {
      return applyCorsHeaders(NextResponse.next(), corsOrigin);
    }
  }

  // Resto de rutas /api/* requieren sesión admin
  logSecurityAudit(pathname, req.method, 'MISSING_ADMIN_SESSION');

  if (mode === 'enforce') {
    return applyCorsHeaders(
      unauthorizedResponse(
        pathname,
        'Falta cookie HttpOnly la_finca_token o expiró la sesión. Inicia sesión nuevamente.'
      ),
      corsOrigin
    );
  }

  const res = NextResponse.next();
  res.headers.set('x-security-audit', 'missing-admin-session');
  return applyCorsHeaders(res, corsOrigin);
}

export const config = {
  matcher: ['/api/:path*'],
};

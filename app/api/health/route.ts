import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getAuthEnforcementMode } from '@/lib/authServer';
import { createLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const logger = createLogger('api.health');
const HEALTH_CACHE_TTL_MS = 10_000;
let lastHealthyPayload: {
  ok: true;
  status: 'healthy';
  dbLatencyMs: number;
  checks: {
    hasServiceRole: boolean;
    hasAuthSecret: boolean;
    authEnforcement: ReturnType<typeof getAuthEnforcementMode>;
  };
  timestamp: string;
  cachedAtMs: number;
} | null = null;

function buildCorsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get('origin')?.trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Eliana-Token, X-Eliana-Lan-Key, X-Eliana-Device-Id, X-Eliana-Device-Token, If-None-Match, Cache-Control, Pragma',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function GET(req: NextRequest) {
  const corsHeaders = buildCorsHeaders(req);
  const now = Date.now();
  if (lastHealthyPayload && now - lastHealthyPayload.cachedAtMs < HEALTH_CACHE_TTL_MS) {
    const { cachedAtMs: _cachedAtMs, ...body } = lastHealthyPayload;
    void _cachedAtMs;
    return NextResponse.json(body, { status: 200, headers: corsHeaders });
  }

  const startedAt = now;
  const checks = {
    hasServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    hasAuthSecret: Boolean(process.env.AUTH_SECRET),
    authEnforcement: getAuthEnforcementMode(),
  };

  try {
    const { error } = await supabase
      .from('pos_cajas')
      .select('id')
      .limit(1);

    const dbLatencyMs = Date.now() - startedAt;

    if (error) {
      lastHealthyPayload = null;
      logger.warn('health_check_degraded', { durationMs: dbLatencyMs, code: error.code });
      return NextResponse.json(
        {
          ok: false,
          status: 'degraded',
          dbLatencyMs,
          error: error.message,
          checks,
          timestamp: new Date().toISOString(),
        },
        { status: 503, headers: corsHeaders }
      );
    }

    const body = {
      ok: true as const,
      status: 'healthy' as const,
      dbLatencyMs,
      checks,
      timestamp: new Date().toISOString(),
    };
    lastHealthyPayload = { ...body, cachedAtMs: Date.now() };
    return NextResponse.json(body, { status: 200, headers: corsHeaders });
  } catch (err: unknown) {
    lastHealthyPayload = null;
    const dbLatencyMs = Date.now() - startedAt;
    logger.error('health_check_exception', err, { durationMs: dbLatencyMs });
    return NextResponse.json(
      {
        ok: false,
        status: 'degraded',
        dbLatencyMs,
        error: err instanceof Error ? err.message : 'Error verificando salud del sistema',
        checks,
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: corsHeaders }
    );
  }
}

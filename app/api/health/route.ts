import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getAuthEnforcementMode } from '@/lib/authServer';
import { createLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const logger = createLogger('api.health');

function buildCorsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get('origin')?.trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Eliana-Token, X-Eliana-Lan-Key, X-Eliana-Device-Id, X-Eliana-Device-Token, Cache-Control, Pragma',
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
  const startedAt = Date.now();
  const checks = {
    hasServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    hasAuthSecret: Boolean(process.env.AUTH_SECRET),
    authEnforcement: getAuthEnforcementMode(),
  };

  try {
    const { error } = await supabase
      .from('pos_cajas')
      .select('id', { count: 'exact', head: true });

    const dbLatencyMs = Date.now() - startedAt;

    if (error) {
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

    return NextResponse.json(
      {
        ok: true,
        status: 'healthy',
        dbLatencyMs,
        checks,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (err: unknown) {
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

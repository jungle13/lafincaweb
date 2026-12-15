import { NextRequest, NextResponse } from 'next/server';
import manifest from '@/config/pos-release-manifest.json';

function buildCorsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get('origin')?.trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Eliana-Token, X-Eliana-Lan-Key, X-Eliana-Device-Id, X-Eliana-Device-Token, Cache-Control, Pragma',
    'Cache-Control': 'no-store, max-age=0',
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
  const payload = {
    ...manifest,
    androidApkUrl:
      (manifest as Record<string, unknown>).androidApkUrl ||
      'https://lafincaweb.vercel.app/api/pos/download-apk',
  };
  return NextResponse.json(payload, { status: 200, headers: buildCorsHeaders(req) });
}

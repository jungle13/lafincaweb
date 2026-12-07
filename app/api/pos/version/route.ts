import { NextResponse } from 'next/server';
import manifest from '@/config/pos-release-manifest.json';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Eliana-Token, X-Eliana-Lan-Key, X-Eliana-Device-Id, X-Eliana-Device-Token, Cache-Control, Pragma',
  'Cache-Control': 'no-store, max-age=0',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(manifest, { status: 200, headers: CORS_HEADERS });
}

import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, CAJERO_COOKIE_NAME } from '@/lib/authServer';

export const dynamic = 'force-dynamic';

export async function POST() {
  const response = NextResponse.json({ success: true });
  const cookieOpts = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  };
  response.cookies.set(AUTH_COOKIE_NAME, '', cookieOpts);
  response.cookies.set(CAJERO_COOKIE_NAME, '', cookieOpts);
  return response;
}

import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '@/lib/authServer';
import { hasFullSuiteAccess, isCashierAllowedPath } from '@/lib/suiteAccess';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rawNext = req.nextUrl.searchParams.get('next') || '/';
  const safeNext =
    rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
  const token = (req.nextUrl.searchParams.get('token') || '').trim();

  if (!token) {
    return NextResponse.redirect(new URL(safeNext, req.url));
  }

  const verified = await verifyAuthToken(token);
  if (!verified) {
    return NextResponse.redirect(new URL(safeNext, req.url));
  }

  const targetPath =
    hasFullSuiteAccess(verified) || isCashierAllowedPath(safeNext)
      ? safeNext
      : '/libros-apoyo';

  const res = NextResponse.redirect(new URL(targetPath, req.url));
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 16,
  });
  return res;
}

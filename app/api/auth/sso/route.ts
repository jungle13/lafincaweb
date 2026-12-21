import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '@/lib/authServer';
import { hasFullSuiteAccess, isCashierAllowedPath } from '@/lib/suiteAccess';
import { resolveSafeRedirectOrigin } from '@/lib/ssoRedirectOrigin';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rawNext = req.nextUrl.searchParams.get('next') || '/';
  const safeNext =
    rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
  const token = (req.nextUrl.searchParams.get('token') || '').trim();
  const safeOrigin = resolveSafeRedirectOrigin(req);

  if (!token) {
    return NextResponse.redirect(new URL(safeNext, safeOrigin));
  }

  const verified = await verifyAuthToken(token);
  if (!verified) {
    return NextResponse.redirect(new URL(safeNext, safeOrigin));
  }

  const targetPath =
    hasFullSuiteAccess(verified) || isCashierAllowedPath(safeNext)
      ? safeNext
      : '/libros-apoyo';

  const res = NextResponse.redirect(new URL(targetPath, safeOrigin));
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 16,
  });
  return res;
}

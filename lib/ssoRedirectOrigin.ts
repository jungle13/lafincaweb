export interface RedirectOriginRequestLike {
  headers: { get(name: string): string | null };
  nextUrl: {
    origin: string;
    protocol: string;
  };
}

function firstHeaderValue(raw: string | null): string {
  if (!raw) return '';
  return raw.split(',')[0]?.trim() || '';
}

export function resolveSafeRedirectOrigin(req: RedirectOriginRequestLike): string {
  const forwardedHost = firstHeaderValue(req.headers.get('x-forwarded-host'));
  const hostHeader = forwardedHost || firstHeaderValue(req.headers.get('host'));
  const forwardedProto = firstHeaderValue(req.headers.get('x-forwarded-proto'));
  const rawProto = (forwardedProto || req.nextUrl.protocol || 'http:')
    .replace(/:$/, '')
    .toLowerCase();
  const safeProto = rawProto === 'https' ? 'https' : 'http';

  const candidate = hostHeader ? `${safeProto}://${hostHeader}` : req.nextUrl.origin;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname === '::' ||
      parsed.hostname === '[::]'
    ) {
      parsed.hostname = 'localhost';
    }
    return parsed.origin;
  } catch {
    const fallback = new URL(req.nextUrl.origin);
    if (
      fallback.hostname === '0.0.0.0' ||
      fallback.hostname === '::' ||
      fallback.hostname === '[::]'
    ) {
      fallback.hostname = 'localhost';
    }
    return fallback.origin;
  }
}

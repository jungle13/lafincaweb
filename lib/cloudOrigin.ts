const RAW_DEFAULT_CLOUD_ORIGIN = 'https://eliana-pos.vercel.app';

export const DEFAULT_CLOUD_ORIGIN = (
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_APP_URL?.trim()) ||
  RAW_DEFAULT_CLOUD_ORIGIN
).replace(/\/+$/, '');

export const DEPRECATED_CLOUD_ORIGINS: readonly string[] = [
  'https://lafincaweb.vercel.app',
];

function extractCanonicalOriginForCompare(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export function isDeprecatedCloudOrigin(rawUrl?: string | null): boolean {
  const candidate = extractCanonicalOriginForCompare(rawUrl);
  if (!candidate) return false;
  return DEPRECATED_CLOUD_ORIGINS.some(
    (deprecated) => extractCanonicalOriginForCompare(deprecated) === candidate
  );
}

export function normalizeCloudOrigin(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_CLOUD_ORIGIN;
  if (isDeprecatedCloudOrigin(trimmed)) return DEFAULT_CLOUD_ORIGIN;
  return trimmed;
}

export interface CachedCajasDispositivosEntry {
  expiresAt: number;
  cajasCatalogo: Array<Record<string, unknown>>;
  dispositivos: Array<Record<string, unknown>>;
}

let cachedEntry: CachedCajasDispositivosEntry | null = null;

export function getPosCatalogCache(): CachedCajasDispositivosEntry | null {
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry;
  }
  return null;
}

export function setPosCatalogCache(
  cajasCatalogo: Array<Record<string, unknown>>,
  dispositivos: Array<Record<string, unknown>>,
  ttlMs = 30_000
): void {
  cachedEntry = {
    expiresAt: Date.now() + ttlMs,
    cajasCatalogo,
    dispositivos,
  };
}

export function invalidatePosCatalogCache(): void {
  cachedEntry = null;
}

export interface CachedCajasDispositivosEntry {
  expiresAt: number;
  cajasCatalogo: Array<Record<string, unknown>>;
  dispositivos: Array<Record<string, unknown>>;
}

export interface CachedInsumosEntry {
  expiresAt: number;
  data: Array<Record<string, unknown>>;
}

export interface CachedRecetasDefaultEntry {
  expiresAt: number;
  data: unknown;
}

interface CachedCatalogVersionEntry {
  expiresAt: number;
  rpcVersion: string;
  version: string;
}

let cachedEntry: CachedCajasDispositivosEntry | null = null;
let cachedInsumosEntry: CachedInsumosEntry | null = null;
let cachedRecetasDefaultEntry: CachedRecetasDefaultEntry | null = null;
let cachedCatalogVersionEntry: CachedCatalogVersionEntry | null = null;

const CATALOG_VERSION_TTL_MS = 2_000;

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

export function getInsumosCatalogCache(): Array<Record<string, unknown>> | null {
  if (cachedInsumosEntry && cachedInsumosEntry.expiresAt > Date.now()) {
    return cachedInsumosEntry.data;
  }
  return null;
}

export function setInsumosCatalogCache(
  data: Array<Record<string, unknown>>,
  ttlMs = 60_000
): void {
  cachedInsumosEntry = {
    expiresAt: Date.now() + ttlMs,
    data,
  };
}

export function invalidateInsumosCatalogCache(): void {
  cachedInsumosEntry = null;
}

export function getRecetasDefaultCache(): unknown | null {
  if (cachedRecetasDefaultEntry && cachedRecetasDefaultEntry.expiresAt > Date.now()) {
    return cachedRecetasDefaultEntry.data;
  }
  return null;
}

export function setRecetasDefaultCache(data: unknown, ttlMs = 30_000): void {
  cachedRecetasDefaultEntry = {
    expiresAt: Date.now() + ttlMs,
    data,
  };
}

export function invalidateRecetasDefaultCache(): void {
  cachedRecetasDefaultEntry = null;
}

export function invalidatePosCatalogCache(): void {
  cachedEntry = null;
  cachedCatalogVersionEntry = null;
  cachedInsumosEntry = null;
  cachedRecetasDefaultEntry = null;
}

/**
 * Hash determinístico puro en JS de 64 bits en hexadecimal (16 chars).
 */
export function computeCatalogVersionHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `cv1:${hex1}${hex2}`;
}

export type CatalogVersionSupabaseLike = {
  from: (table: string) => any;
};

async function readTableMeta(
  sb: CatalogVersionSupabaseLike,
  table: string,
  orderCol?: string
): Promise<string> {
  try {
    const qCount = sb.from(table).select('*', { count: 'exact', head: true });
    const qLatest = orderCol
      ? sb.from(table).select(orderCol).order(orderCol, { ascending: false }).limit(1).maybeSingle()
      : null;

    const [countRes, latestRes] = await Promise.all([
      Promise.resolve(qCount),
      qLatest ? Promise.resolve(qLatest) : Promise.resolve(null),
    ]);

    const countVal =
      countRes && typeof countRes.count === 'number' ? String(countRes.count) : '';
    const latestRow = latestRes && latestRes.data && typeof latestRes.data === 'object'
      ? (latestRes.data as Record<string, unknown>)
      : null;
    const latestVal = orderCol && latestRow && latestRow[orderCol] != null
      ? String(latestRow[orderCol])
      : '';

    return `${table}:${countVal}@${latestVal}`;
  } catch {
    return `${table}:err`;
  }
}

async function readEmpresaUpdatedAt(sb: CatalogVersionSupabaseLike): Promise<string> {
  try {
    const res = await Promise.resolve(
      sb.from('empresa_config').select('updated_at').eq('id', 1).maybeSingle()
    );
    const val = res?.data && typeof res.data === 'object'
      ? (res.data as Record<string, unknown>).updated_at
      : '';
    return val ? String(val) : '';
  } catch {
    return '';
  }
}

/**
 * Invalida todas las cachés en memoria en 0ms y avanza de forma no bloqueante
 * el reloj maestro `empresa_config.updated_at` (WHERE id = 1).
 */
export async function bumpPosCatalogVersion(sb?: CatalogVersionSupabaseLike | null): Promise<void> {
  invalidatePosCatalogCache();
  if (!sb) return;
  try {
    await Promise.resolve(
      sb.from('empresa_config').update({ updated_at: new Date().toISOString() }).eq('id', 1)
    );
  } catch {
    // No bloqueante: la invalidación local en memoria ya ocurrió en 0ms
  }
}

/**
 * Firma determinística global `cv1:<16-hex>` con TTL corto (2_000ms),
 * invalidada en 0ms por `invalidatePosCatalogCache()`.
 */
export async function getPosCatalogVersionCached(
  sb: CatalogVersionSupabaseLike,
  rpcCatalogVersion?: string | null,
  ttlMs = CATALOG_VERSION_TTL_MS
): Promise<string> {
  const cleanRpc = rpcCatalogVersion ? String(rpcCatalogVersion).trim() : '';
  const now = Date.now();
  if (
    cachedCatalogVersionEntry &&
    cachedCatalogVersionEntry.expiresAt > now &&
    cachedCatalogVersionEntry.rpcVersion === cleanRpc
  ) {
    return cachedCatalogVersionEntry.version;
  }

  const [
    empresaUpdatedAt,
    productosMeta,
    categoriasMeta,
    gruposMeta,
    opcionesMeta,
    insumosMeta,
    usuariosMeta,
    cargosMeta,
    clientesMeta,
    zonasMeta,
  ] = await Promise.all([
    readEmpresaUpdatedAt(sb),
    readTableMeta(sb, 'productos_venta', 'updated_at'),
    readTableMeta(sb, 'pos_categorias', 'id'),
    readTableMeta(sb, 'pos_producto_grupos', 'created_at'),
    readTableMeta(sb, 'pos_producto_grupo_opciones', 'created_at'),
    readTableMeta(sb, 'catalogo_insumos', 'updated_at'),
    readTableMeta(sb, 'libro_caja_usuarios', 'created_at'),
    readTableMeta(sb, 'pos_cargos', 'id'),
    readTableMeta(sb, 'pos_clientes', 'updated_at'),
    readTableMeta(sb, 'pos_zonas', 'id'),
  ]);

  const rawSignature = [
    `rpc:${cleanRpc}`,
    `emp:${empresaUpdatedAt}`,
    productosMeta,
    categoriasMeta,
    gruposMeta,
    opcionesMeta,
    insumosMeta,
    usuariosMeta,
    cargosMeta,
    clientesMeta,
    zonasMeta,
  ].join('|');

  const version = computeCatalogVersionHash(rawSignature);
  cachedCatalogVersionEntry = {
    expiresAt: now + ttlMs,
    rpcVersion: cleanRpc,
    version,
  };
  return version;
}

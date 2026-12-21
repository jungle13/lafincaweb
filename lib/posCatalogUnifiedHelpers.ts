/**
 * Helpers puros de catálogo unificado (Productos POS, Categorías e Impuestos).
 * Regla estricta: CERO imports de React ni de `next/*` (compatible con Vitest, Web y Vite Desktop).
 */

export interface PosCategoriaLike {
  id?: string | null;
  nombre: string;
  orden?: number | null;
  activa?: boolean | null;
  es_inventariable?: boolean | null;
  requiere_comanda?: boolean | null;
}

export interface ProductoCatalogoLike {
  categoria?: string | null;
  activo?: boolean | null;
}

export interface DynamicCategoryTab {
  key: string;
  label: string;
  count: number;
  orden: number;
  activa: boolean;
  isLegacy: boolean;
  esInventariable: boolean;
  requiereComanda: boolean;
}

export interface ProductTaxSplit {
  precioTotal: number;
  tarifaImpoconsumo: number;
  precioNeto: number;
  impoconsumo: number;
}

/**
 * Normaliza la tarifa de Impoconsumo respetando explícitamente 0% (excluido).
 * Prohibido usar `parseFloat(v) || 8.0` porque convierte 0 en 8.
 */
export function normalizeTaxRate(raw: unknown): number {
  if (raw === null || raw === undefined) return 8;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return 8;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return 8;
    return parsed === 0 ? 0 : parsed;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return 8;
    return raw === 0 ? 0 : raw;
  }
  return 8;
}

/**
 * Calcula en enteros COP exactos el desglose precio neto + impoconsumo.
 * Cuando `tarifa === 0`, `impoconsumo` es estrictamente 0 y `precioNeto === precioTotal`.
 */
export function computeProductTaxSplit(
  precioTotalRaw: number,
  tarifaRaw?: unknown
): ProductTaxSplit {
  const precioTotal = Math.max(0, Math.round(Number(precioTotalRaw) || 0));
  const tarifaImpoconsumo = normalizeTaxRate(tarifaRaw);

  if (tarifaImpoconsumo === 0) {
    return {
      precioTotal,
      tarifaImpoconsumo: 0,
      precioNeto: precioTotal,
      impoconsumo: 0,
    };
  }

  const factor = 1 + tarifaImpoconsumo / 100;
  const precioNeto = Math.round(precioTotal / factor);
  const impoconsumo = precioTotal - precioNeto;

  return {
    precioTotal,
    tarifaImpoconsumo,
    precioNeto,
    impoconsumo,
  };
}

/**
 * Normaliza la clave de categoría para comparaciones exactas sin problemas de espacios/mayúsculas.
 */
export function normalizeCategoryKey(raw: string | null | undefined): string {
  return String(raw || '').trim().toUpperCase();
}

/**
 * Construye pestañas dinámicas de categorías combinando `pos_categorias` (ordenadas por `orden`)
 * más chips automáticos derivados para cualquier categoría legada presente en `productos_venta`
 * que no tenga fila aún en `pos_categorias` (`isLegacy: true`).
 * Garantiza que la suma de `count` de todas las pestañas sea exactamente igual al 100% de los
 * productos considerados.
 */
export function buildDynamicCategoryTabs<T extends ProductoCatalogoLike>(
  productos: T[],
  posCategorias: PosCategoriaLike[],
  options?: { includeInactive?: boolean }
): DynamicCategoryTab[] {
  const includeInactive = Boolean(options?.includeInactive);
  const scopedProductos = includeInactive
    ? productos
    : productos.filter((p) => p.activo !== false);

  const counts = new Map<string, number>();
  const originalLabel = new Map<string, string>();

  for (const prod of scopedProductos) {
    const rawCat = String(prod.categoria || '').trim();
    const key = rawCat ? rawCat.toUpperCase() : 'SIN CATEGORÍA';
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!originalLabel.has(key)) {
      originalLabel.set(key, rawCat ? rawCat.toUpperCase() : 'SIN CATEGORÍA');
    }
  }

  const registeredKeys = new Set<string>();
  const orderedRegistered = [...(posCategorias || [])].sort((a, b) => {
    const ordA = Number(a.orden ?? 999);
    const ordB = Number(b.orden ?? 999);
    if (ordA !== ordB) return ordA - ordB;
    return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
  });

  const tabs: DynamicCategoryTab[] = [];

  for (const cat of orderedRegistered) {
    const key = normalizeCategoryKey(cat.nombre);
    if (!key || registeredKeys.has(key)) continue;
    registeredKeys.add(key);

    const count = counts.get(key) || 0;
    const isActiva = cat.activa !== false;

    // Mostrar si está activa o si aún tiene productos asignados
    if (!isActiva && count === 0 && !includeInactive) continue;

    tabs.push({
      key,
      label: key,
      count,
      orden: Number(cat.orden ?? 999),
      activa: isActiva,
      isLegacy: false,
      esInventariable: Boolean(cat.es_inventariable),
      requiereComanda: cat.requiere_comanda !== false,
    });
  }

  const legacyKeys = Array.from(counts.keys())
    .filter((k) => !registeredKeys.has(k))
    .sort((a, b) => a.localeCompare(b, 'es'));

  let legacyOrder = 10000;
  for (const key of legacyKeys) {
    tabs.push({
      key,
      label: originalLabel.get(key) || key,
      count: counts.get(key) || 0,
      orden: legacyOrder++,
      activa: true,
      isLegacy: true,
      esInventariable: false,
      requiereComanda: true,
    });
  }

  return tabs;
}

/**
 * Extrae las categorías legadas (no registradas aún en `pos_categorias`) con su conteo de productos.
 */
export function findMissingLegacyCategories(
  productos: ProductoCatalogoLike[],
  posCategorias: PosCategoriaLike[]
): Array<{ nombre: string; count: number }> {
  return buildDynamicCategoryTabs(productos, posCategorias, { includeInactive: true })
    .filter((t) => t.isLegacy && t.count > 0 && t.key !== 'SIN CATEGORÍA')
    .map((t) => ({ nombre: t.key, count: t.count }));
}

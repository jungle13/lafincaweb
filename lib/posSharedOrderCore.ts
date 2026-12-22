import type {
  ComponenteCompuestoElegido,
  PosCategoria,
  PosOrden,
  PosOrdenItem,
  PosRootCatalogTab,
  ProductoVenta,
} from '@/components/pos/types';
import {
  doesItemRequireKitchenComanda,
  sortAndGroupMenuDelDiaItems,
} from '@/lib/menuDelDiaClassifier';
import {
  getGroupParentProducts,
  isMenuDelDiaGroupProduct,
  parseSearchShortcut,
} from '@/lib/posGroupComposerEngine';
import type { ThermalTicketData } from '@/lib/posHardwareBridge';

export interface DynamicCategoryChip {
  id: string;
  label: string;
  requiereComanda?: boolean;
  orden: number;
}

function normText(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Construye los chips dinámicos de categoría desde `pos_categorias` activas ordenadas por `orden`,
 * preservando categorías presentes en productos activos para que ningún ítem quede oculto.
 */
export function buildDynamicCategoryChips(
  productos: ReadonlyArray<Pick<ProductoVenta, 'categoria' | 'es_grupo_menu_dia' | 'es_compuesto' | 'codigo'>>,
  posCategorias?: ReadonlyArray<PosCategoria>
): DynamicCategoryChip[] {
  const byNorm = new Map<string, DynamicCategoryChip>();

  const sortedCats = Array.isArray(posCategorias)
    ? [...posCategorias]
        .filter((c) => c && c.activa !== false && String(c.nombre || '').trim().length > 0)
        .sort((a, b) => {
          const ordDiff = Number(a.orden ?? 100) - Number(b.orden ?? 100);
          if (ordDiff !== 0) return ordDiff;
          return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
        })
    : [];

  for (const cat of sortedCats) {
    const label = String(cat.nombre || '').trim();
    const key = normText(label);
    if (!key || byNorm.has(key)) continue;
    byNorm.set(key, {
      id: label,
      label,
      requiereComanda: cat.requiere_comanda,
      orden: Number(cat.orden ?? 100),
    });
  }

  let fallbackOrder = 1000;
  for (const prod of productos) {
    if (isMenuDelDiaGroupProduct(prod)) continue;
    const label = String(prod.categoria || '').trim();
    if (!label) continue;
    const key = normText(label);
    if (byNorm.has(key)) continue;
    byNorm.set(key, {
      id: label,
      label,
      orden: fallbackOrder++,
    });
  }

  return Array.from(byNorm.values()).sort((a, b) => {
    const ordDiff = a.orden - b.orden;
    if (ordDiff !== 0) return ordDiff;
    return a.label.localeCompare(b.label, 'es');
  });
}

export interface FilterPosCatalogProductsParams {
  productos: ReadonlyArray<ProductoVenta>;
  rootTab: PosRootCatalogTab;
  categoryFilter?: string | null;
  searchQuery?: string | null;
  posCategorias?: ReadonlyArray<PosCategoria>;
}

/**
 * Filtro canónico compartido Desktop ↔ Android:
 * - Aplica `parseSearchShortcut` (`NxM`, código rápido, texto normalizado).
 * - Filtra por pestaña raíz (`TODAS` / `MENU_DEL_DIA` / `GRUPOS`).
 * - Filtra por chip de categoría dinámica (`pos_categorias`).
 */
export function filterPosCatalogProducts(
  params: FilterPosCatalogProductsParams
): ProductoVenta[] {
  const { productos, rootTab, categoryFilter, searchQuery, posCategorias } = params;
  const rawQuery = String(searchQuery || '').trim();
  const parsed = parseSearchShortcut(rawQuery, productos);

  const normalizedTerm =
    parsed.kind === 'MULTIPLIED_CODE'
      ? normText(parsed.code)
      : parsed.kind === 'EXACT_LITERAL_CODE'
        ? normText(parsed.product.codigo || '')
        : normText(rawQuery);

  const cleanCat = String(categoryFilter || '').trim();
  const isAllCategories =
    !cleanCat ||
    cleanCat.toUpperCase() === 'TODAS' ||
    cleanCat.toUpperCase() === 'ALL';

  const activeCategoryNames = new Set(
    (posCategorias || [])
      .filter((c) => c && c.activa !== false && c.nombre)
      .map((c) => normText(c.nombre))
  );
  const filterCatNorm = normText(cleanCat);

  const baseList: ProductoVenta[] =
    rootTab === 'GRUPOS'
      ? getGroupParentProducts(productos as ProductoVenta[], '')
      : rootTab === 'MENU_DEL_DIA'
        ? productos.filter((p) => isMenuDelDiaGroupProduct(p))
        : productos.filter((p) => !isMenuDelDiaGroupProduct(p));

  return baseList.filter((p) => {
    if (!isAllCategories && rootTab === 'TODAS') {
      const prodCatNorm = normText(p.categoria || 'General');
      if (prodCatNorm !== filterCatNorm) return false;
      // Preserve items even if category isn't in posCategorias
      if (activeCategoryNames.size > 0 && !activeCategoryNames.has(filterCatNorm) && prodCatNorm !== filterCatNorm) {
        return false;
      }
    }

    if (!normalizedTerm) return true;
    const matchName = normText(p.nombre).includes(normalizedTerm);
    const matchCode = normText(p.codigo || '').includes(normalizedTerm);
    if (parsed.kind === 'EXACT_LITERAL_CODE' && p.id === parsed.product.id) return true;
    if (parsed.kind === 'MULTIPLIED_CODE') {
      return normText(p.codigo || '') === normalizedTerm || matchCode || matchName;
    }
    return matchName || matchCode;
  });
}

/**
 * Envoltorio obligatorio sobre `doesItemRequireKitchenComanda` para garantizar
 * que `pos_categorias.requiere_comanda` se evalúe idéntico en Escritorio y Android.
 */
export function filterOrderKitchenItems<
  T extends Pick<PosOrdenItem, 'producto_id' | 'categoria' | 'nombre_producto' | 'componentes_compuesto'>,
>(
  items: ReadonlyArray<T>,
  productos?: ReadonlyArray<Pick<ProductoVenta, 'id' | 'requiere_comanda'>>,
  categorias?: ReadonlyArray<Pick<PosCategoria, 'nombre' | 'requiere_comanda'>>
): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return items.filter((item) => doesItemRequireKitchenComanda(item, productos, categorias));
}

export interface AtomicGroupConsolidationParams {
  ordenId: string;
  targetItemId?: string | null;
  mergeAndRemoveItemId?: string | null;
  groupInstanceId?: string | null;
  productoId?: string | null;
  codigoProducto?: string | null;
  nombreProducto?: string | null;
  cantidad: number;
  precioUnitario: number;
  subtotal?: number;
  componentesJson?: ComponenteCompuestoElegido[] | null;
  nota?: string | null;
}

export interface AtomicGroupConsolidationPayload {
  action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN';
  payload: Record<string, unknown>;
}

/**
 * Construye una única petición atómica `ACTUALIZAR_ITEM_GRUPO_ORDEN` con
 * `merge_and_remove_item_id` opcional, erradicando el patrón antiguo de 2 requests.
 */
export function buildAtomicGroupConsolidationPayload(
  params: AtomicGroupConsolidationParams
): AtomicGroupConsolidationPayload {
  const safeCantidad = Math.max(1, Number(params.cantidad || 1));
  const safePrecio = Math.max(0, Math.round(Number(params.precioUnitario || 0)));
  const safeSubtotal =
    params.subtotal !== undefined
      ? Math.max(0, Math.round(Number(params.subtotal || 0)))
      : Math.round(safeCantidad * safePrecio);

  const payload: Record<string, unknown> = {
    orden_id: params.ordenId,
    cantidad: safeCantidad,
    precio_unitario: safePrecio,
    subtotal: safeSubtotal,
  };

  if (params.targetItemId) {
    payload.item_id = params.targetItemId;
  }
  if (params.mergeAndRemoveItemId && params.mergeAndRemoveItemId !== params.targetItemId) {
    payload.merge_and_remove_item_id = params.mergeAndRemoveItemId;
  }
  if (params.groupInstanceId) {
    payload.group_instance_id = params.groupInstanceId;
  }
  if (params.productoId !== undefined) {
    payload.producto_id = params.productoId;
  }
  if (params.codigoProducto !== undefined) {
    payload.codigo_producto = params.codigoProducto;
  }
  if (params.nombreProducto !== undefined) {
    payload.nombre_producto = params.nombreProducto;
  }
  if (params.componentesJson !== undefined) {
    payload.componentes_compuesto = params.componentesJson;
  }
  if (params.nota !== undefined) {
    payload.notas_comanda = params.nota;
  }

  return {
    action: 'ACTUALIZAR_ITEM_GRUPO_ORDEN',
    payload,
  };
}

export interface BuildKitchenComandaTicketParams {
  orden: Pick<
    PosOrden,
    | 'consecutivo'
    | 'canal_venta'
    | 'mesa_numero'
    | 'mesero_nombre'
    | 'cliente_nombre'
    | 'cliente_telefono'
    | 'cliente_direccion'
    | 'domiciliario_nombre'
    | 'observaciones'
  >;
  items: PosOrdenItem[];
  cajaNombre: string;
  cajeroNombre: string;
  meseroNombre?: string | null;
  notaGeneral?: string | null;
  isResend?: boolean;
  fecha?: string;
  footer?: string;
}

/**
 * Constructor puro único de `ThermalTicketData` para comandas de cocina/barra
 * compartido entre Escritorio y Android APK.
 */
export function buildKitchenComandaThermalTicket(
  params: BuildKitchenComandaTicketParams
): ThermalTicketData {
  const { orden, items, cajaNombre, cajeroNombre, meseroNombre, notaGeneral, isResend, fecha, footer } = params;
  const grouped = sortAndGroupMenuDelDiaItems(items);
  const hasBar = items.some((x) => x.estacion_comanda === 'BEBIDAS_BAR');
  const hasCocina = items.some((x) => x.estacion_comanda !== 'BEBIDAS_BAR');
  const titulo = hasBar && hasCocina ? 'COMANDA' : hasBar ? 'COMANDA BARRA' : 'COMANDA COCINA';
  const totalSub = items.reduce((a, b) => a + Number(b.subtotal || 0), 0);
  const effectiveMesero = meseroNombre || orden.mesero_nombre || cajeroNombre;
  const effectiveNotaGeneral =
    notaGeneral !== undefined ? (notaGeneral || '').trim() || null : (orden.observaciones || '').trim() || null;

  return {
    titulo,
    ...(isResend ? { subtitulo: '*** REENVÍO ***' } : {}),
    consecutivo: orden.consecutivo,
    fecha: fecha || new Date().toLocaleString('es-CO'),
    caja: cajaNombre,
    cajero: cajeroNombre,
    mesero: effectiveMesero,
    canal: orden.canal_venta,
    mesaNumero: orden.mesa_numero,
    clienteNombre: orden.cliente_nombre,
    clienteTelefono: orden.cliente_telefono,
    clienteDireccion: orden.cliente_direccion,
    domiciliarioNombre: orden.domiciliario_nombre,
    notaGeneral: effectiveNotaGeneral,
    items: grouped.map(({ item: it }) => ({
      nombre: it.nombre_producto,
      cantidad: it.cantidad,
      precioUnitario: it.precio_unitario,
      subtotal: it.subtotal,
      notas: it.notas_comanda,
      componentesCompuesto: it.componentes_compuesto,
    })),
    subtotal: totalSub,
    total: totalSub,
    ...(footer ? { footer } : {}),
  };
}

export interface BuildPrecuentaTicketParams {
  orden: Pick<
    PosOrden,
    | 'consecutivo'
    | 'canal_venta'
    | 'mesa_numero'
    | 'mesero_nombre'
    | 'cliente_nombre'
    | 'cliente_telefono'
    | 'cliente_direccion'
    | 'domiciliario_nombre'
    | 'observaciones'
    | 'subtotal_bruto'
    | 'descuento'
    | 'costo_domicilio'
  >;
  itemsActivos: PosOrdenItem[];
  devueltosComandados?: PosOrdenItem[];
  prodTarifaMap?: ReadonlyMap<string, number>;
  cajaNombre: string;
  cajeroNombre: string;
  meseroNombre?: string | null;
  fecha?: string;
  footer?: string;
}

/**
 * Constructor puro único de `ThermalTicketData` para PRECUENTA
 * compartido entre Escritorio y Android APK.
 */
export function buildPrecuentaThermalTicket(
  params: BuildPrecuentaTicketParams
): ThermalTicketData {
  const {
    orden,
    itemsActivos,
    devueltosComandados = [],
    prodTarifaMap,
    cajaNombre,
    cajeroNombre,
    meseroNombre,
    fecha,
    footer,
  } = params;
  const groupedActivos = sortAndGroupMenuDelDiaItems(itemsActivos);
  const effectiveMesero = meseroNombre || orden.mesero_nombre || cajeroNombre;
  const subtotalBruto = Number(orden.subtotal_bruto || 0);
  const descuento = Number(orden.descuento || 0);
  const costoDomicilio = Number(orden.costo_domicilio || 0);
  const total = Math.max(0, subtotalBruto - descuento + costoDomicilio);

  return {
    titulo: 'PRECUENTA',
    consecutivo: orden.consecutivo,
    fecha: fecha || new Date().toLocaleString('es-CO'),
    caja: cajaNombre,
    cajero: cajeroNombre,
    mesero: effectiveMesero,
    canal: orden.canal_venta,
    mesaNumero: orden.mesa_numero,
    clienteNombre: orden.cliente_nombre,
    clienteTelefono: orden.cliente_telefono,
    clienteDireccion: orden.cliente_direccion,
    domiciliarioNombre: orden.domiciliario_nombre,
    notaGeneral: (orden.observaciones || '').trim() || null,
    items: [
      ...groupedActivos.map(({ item: it }) => ({
        nombre: it.nombre_producto,
        cantidad: it.cantidad,
        precioUnitario: it.precio_unitario,
        subtotal: it.subtotal,
        tarifaImpoconsumo:
          it.tarifa_impuesto ?? (it.producto_id && prodTarifaMap ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
        notas: it.notas_comanda,
        componentesCompuesto: it.componentes_compuesto,
        devuelto: false,
      })),
      ...devueltosComandados.map((it) => ({
        nombre: it.nombre_producto,
        cantidad: it.cantidad,
        precioUnitario: 0,
        subtotal: 0,
        notas: it.motivo_anulacion || undefined,
        devuelto: true,
      })),
    ],
    subtotal: subtotalBruto,
    descuento,
    propina: 0,
    costoDomicilio,
    total,
    ...(footer ? { footer } : {}),
  };
}

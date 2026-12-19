import type {
  ComponenteCompuestoElegido,
  PosOrdenItem,
  ProductoVenta,
} from '@/components/pos/types';
import {
  DEFAULT_OPCIONES_PRINCIPIO_MENU,
  DEFAULT_OPCIONES_SOPA_MENU,
  loadCachedEmpresaConfig,
  normalizeOpcionesPrincipioDetalle,
  normalizeOpcionesSopaMenu,
  type OpcionRapidaMenu,
  type OpcionSopaMenu,
} from '@/lib/empresaConfig';
import { loadElianaPosConfig } from '@/lib/posConfig';

export type MenuDelDiaStep = 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | 'LLEVAR';
export type MenuDelDiaItemRole = 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | 'LLEVAR';

export const MENU_DEL_DIA_STEPS: Array<{
  id: MenuDelDiaStep;
  stepNum: number;
  label: string;
  placeholder: string;
}> = [
  {
    id: 'PROTEINA',
    stepNum: 1,
    label: 'Proteína',
    placeholder: 'Buscar proteína en porción o cualquier insumo...',
  },
  {
    id: 'PRINCIPIO',
    stepNum: 2,
    label: 'Principio',
    placeholder: 'Buscar principio en porción o cualquier insumo...',
  },
  {
    id: 'SOPA',
    stepNum: 3,
    label: 'Sopa',
    placeholder: 'Buscar sopa o cualquier insumo...',
  },
  {
    id: 'LLEVAR',
    stepNum: 4,
    label: '¿Llevar?',
    placeholder: 'Elegir En mesa ($0) o Para llevar (+$1.000)...',
  },
];

function normText(s?: string | null): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const NON_PROTEIN_PORTION_KW = [
  'principio',
  'arroz',
  'arepa',
  'ensalada',
  'maduro',
  'aguacate',
  'papa',
  'sopa',
  'sancocho',
  'huevo',
  'mazamorra',
];

export const MENU_DEL_DIA_PROTEINA_PRECIO = 20000;

const NON_PROTEIN_CATEGORIES = new Set([
  'BEBIDAS',
  'LICORES',
  'GASEOSAS',
  'JUGOS',
  'DESECHABLES',
  'INSUMOS',
]);

export const PRINCIPIO_TAG_PREFIX = '__PRINCIPIO_TAG__';
export const SOPA_TAG_PREFIX = '__SOPA_TAG__';

export function buildPrincipioVirtualProducts(
  options?: readonly (string | OpcionRapidaMenu)[] | null
): ProductoVenta[] {
  const normalized: OpcionRapidaMenu[] = Array.isArray(options)
    ? options
        .map((item) =>
          typeof item === 'string'
            ? { nombre: item.trim(), recargo: 0, producto_id: null }
            : {
                nombre: String(item?.nombre ?? '').trim(),
                recargo: Math.max(0, Math.round(Number(item?.recargo ?? 0)) || 0),
                producto_id: item?.producto_id ?? null,
              }
        )
        .filter((opt) => Boolean(opt.nombre) && !isPorcPrincipioProduct({ codigo: '', nombre: opt.nombre }))
    : [];
  return normalized.map((opt, idx) => ({
    id: `${PRINCIPIO_TAG_PREFIX}${opt.nombre}`,
    codigo: '',
    nombre: opt.nombre,
    categoria: 'ENTRADAS',
    precio_total: 0,
    precio_neto: 0,
    recargo_menu_dia: opt.recargo,
    producto_ref_id: opt.producto_id ?? null,
    paso_menu_dia: 'PRINCIPIO',
    orden_menu_dia: 100 + idx,
  }));
}

export function buildSopaVirtualProducts(options?: readonly OpcionSopaMenu[] | null): ProductoVenta[] {
  const cleanOptions = normalizeOpcionesSopaMenu(options);
  return cleanOptions.map((opt, idx) => ({
    id: `${SOPA_TAG_PREFIX}${opt.nombre}`,
    codigo: '',
    nombre: opt.nombre,
    categoria: 'ENTRADAS',
    precio_total: 0,
    precio_neto: 0,
    recargo_menu_dia: opt.recargo,
    producto_ref_id: opt.producto_id ?? null,
    paso_menu_dia: 'SOPA',
    orden_menu_dia: 100 + idx,
  }));
}

export const PRINCIPIO_VIRTUAL_PRODUCTS: ProductoVenta[] = [];
const PRINCIPIO_KW = [
  'principio',
  'frijol',
  'lenteja',
  'garbanzo',
  'arroz',
  'ensalada',
  'maduro',
  'arepa',
  'papa cocida',
  'tajada',
  'verdura',
];

export const SIN_PRINCIPIO_VIRTUAL_ID = '__SIN_PRINCIPIO__';

export const SIN_PRINCIPIO_VIRTUAL_PRODUCT: ProductoVenta = {
  id: SIN_PRINCIPIO_VIRTUAL_ID,
  codigo: '00',
  nombre: 'Sin Principio',
  categoria: 'ENTRADAS',
  precio_total: 0,
  precio_neto: 0,
  paso_menu_dia: 'PRINCIPIO',
  orden_menu_dia: 1,
};

export const SIN_SOPA_VIRTUAL_ID = '__SIN_SOPA__';

export const SIN_SOPA_VIRTUAL_PRODUCT: ProductoVenta = {
  id: SIN_SOPA_VIRTUAL_ID,
  codigo: '00',
  nombre: 'Sin Sopa',
  categoria: 'ENTRADAS',
  precio_total: 0,
  precio_neto: 0,
  recargo_menu_dia: 0,
  paso_menu_dia: 'SOPA',
  orden_menu_dia: 0,
};

export const MENU_DEL_DIA_LLEVAR_PRECIO = 1000;
export const EN_MESA_VIRTUAL_ID = '__MENU_EN_MESA__';
export const PARA_LLEVAR_VIRTUAL_ID = '__MENU_PARA_LLEVAR__';

export const EN_MESA_VIRTUAL_PRODUCT: ProductoVenta = {
  id: EN_MESA_VIRTUAL_ID,
  codigo: '00',
  nombre: 'En mesa',
  categoria: 'SERVICIO',
  precio_total: 0,
  precio_neto: 0,
  paso_menu_dia: 'LLEVAR',
  orden_menu_dia: 0,
  requiere_comanda: false,
};

export const PARA_LLEVAR_VIRTUAL_PRODUCT: ProductoVenta = {
  id: PARA_LLEVAR_VIRTUAL_ID,
  codigo: 'DES',
  nombre: 'Desechable (Para llevar)',
  categoria: 'DESECHABLES',
  precio_total: MENU_DEL_DIA_LLEVAR_PRECIO,
  precio_neto: MENU_DEL_DIA_LLEVAR_PRECIO,
  paso_menu_dia: 'LLEVAR',
  orden_menu_dia: 1,
  requiere_comanda: false,
};

const SOPA_KW = ['sopa', 'sancocho', 'caldo', 'crema', 'mondongo', 'ajiaco'];

function isPortionKeyword(n: string): boolean {
  return /\bporc?\b|\bpor\./i.test(n) || n.includes('porcion') || n.startsWith('por ');
}

export function isMenuProteina20k(prod: ProductoVenta): boolean {
  if (Number(prod.precio_total) !== MENU_DEL_DIA_PROTEINA_PRECIO) return false;
  const cat = String(prod.categoria || '').trim().toUpperCase();
  if (NON_PROTEIN_CATEGORIES.has(cat)) return false;
  if (isPorcPrincipioProduct(prod)) return false;
  const n = normText(prod.nombre);
  if (!n || isPortionKeyword(n)) return false;
  if (NON_PROTEIN_PORTION_KW.some((k) => n.includes(k))) return false;
  if (SOPA_KW.some((k) => n.includes(k))) return false;
  return true;
}

export function isMenuDelDiaSuggestion(
  prod: ProductoVenta,
  step: MenuDelDiaStep,
  hasDbConfig = false
): boolean {
  if (step === 'PROTEINA') {
    if (hasDbConfig && prod.paso_menu_dia !== 'PROTEINA') return false;
    return isMenuProteina20k(prod);
  }

  if (hasDbConfig) {
    return prod.paso_menu_dia === step;
  }

  const n = normText(prod.nombre);

  if (step === 'SOPA') {
    if (n.includes('cazuela')) return false;
    return SOPA_KW.some((k) => n.includes(k));
  }

  if (n.includes('sopa') || n.includes('sancocho')) return false;
  if (n.includes('principio')) return true;
  return isPortionKeyword(n) && PRINCIPIO_KW.some((k) => n.includes(k));
}

export function getPrincipioOptionsList(): string[] {
  const posTags = loadElianaPosConfig().opcionesPrincipioMenu;
  const empTags = loadCachedEmpresaConfig().opciones_principio_menu;
  if (Array.isArray(posTags)) return posTags;
  if (Array.isArray(empTags)) return empTags;
  return DEFAULT_OPCIONES_PRINCIPIO_MENU;
}

export function getPrincipioDetailedOptionsList(): OpcionRapidaMenu[] {
  const posCfg = loadElianaPosConfig();
  const empCfg = loadCachedEmpresaConfig();
  if (Array.isArray(posCfg.opcionesPrincipioDetalleMenu)) {
    return normalizeOpcionesPrincipioDetalle(posCfg.opcionesPrincipioDetalleMenu);
  }
  if (Array.isArray(empCfg.opciones_principio_detalles)) {
    return normalizeOpcionesPrincipioDetalle(empCfg.opciones_principio_detalles);
  }
  return normalizeOpcionesPrincipioDetalle(null, getPrincipioOptionsList());
}

export function getSopaOptionsList(): OpcionSopaMenu[] {
  const posSopas = loadElianaPosConfig().opcionesSopaMenu;
  const empSopas = loadCachedEmpresaConfig().opciones_sopa_menu;
  if (Array.isArray(posSopas)) return normalizeOpcionesSopaMenu(posSopas);
  if (Array.isArray(empSopas)) return normalizeOpcionesSopaMenu(empSopas);
  return DEFAULT_OPCIONES_SOPA_MENU;
}

export function isPorcPrincipioProduct(prod: Pick<ProductoVenta, 'codigo' | 'nombre'> | null | undefined): boolean {
  if (!prod) return false;
  const code = String(prod.codigo || '').trim();
  const n = normText(prod.nombre);
  return code === '62' || n.includes('porc principio');
}

export function getMenuDelDiaItems(
  productos: ProductoVenta[],
  step: MenuDelDiaStep,
  searchQuery: string,
  options?: {
    includePrincipioTags?: boolean;
    customPrincipioTags?: string[];
    customPrincipioOptions?: OpcionRapidaMenu[];
    customSopaOptions?: OpcionSopaMenu[];
  }
): { suggestions: ProductoVenta[]; extraMatches: ProductoVenta[] } {
  const q = normText(searchQuery);
  const matchesQuery = (p: ProductoVenta) =>
    normText(p.nombre).includes(q) || normText(p.codigo).includes(q);

  if (step === 'PRINCIPIO') {
    const dynamicPrincipios: ReadonlyArray<string | OpcionRapidaMenu> =
      options?.customPrincipioOptions !== undefined
        ? options.customPrincipioOptions
        : options?.customPrincipioTags !== undefined
          ? options.customPrincipioTags
          : getPrincipioDetailedOptionsList();
    const allPrincipioSuggestions = [
      ...buildPrincipioVirtualProducts(dynamicPrincipios),
      SIN_PRINCIPIO_VIRTUAL_PRODUCT,
    ];
    if (!q) {
      return { suggestions: allPrincipioSuggestions, extraMatches: [] };
    }
    const suggestions = allPrincipioSuggestions.filter(matchesQuery);
    const suggestionIds = new Set(suggestions.map((s) => s.id));
    const extraMatches = productos
      .filter((p) => !isPorcPrincipioProduct(p) && !suggestionIds.has(p.id) && matchesQuery(p))
      .slice(0, 24);
    return { suggestions, extraMatches };
  }

  if (step === 'SOPA') {
    const dynamicSopas =
      options?.customSopaOptions !== undefined
        ? options.customSopaOptions
        : getSopaOptionsList();
    const allSopaSuggestions = [
      SIN_SOPA_VIRTUAL_PRODUCT,
      ...buildSopaVirtualProducts(dynamicSopas),
    ];
    if (!q) {
      return { suggestions: allSopaSuggestions, extraMatches: [] };
    }
    const suggestions = allSopaSuggestions.filter(matchesQuery);
    const suggestionIds = new Set(suggestions.map((s) => s.id));
    const extraMatches = productos
      .filter((p) => !suggestionIds.has(p.id) && matchesQuery(p))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { suggestions, extraMatches };
  }

  if (step === 'LLEVAR') {
    const baseLlevar = [EN_MESA_VIRTUAL_PRODUCT, PARA_LLEVAR_VIRTUAL_PRODUCT];
    if (!q) {
      return { suggestions: baseLlevar, extraMatches: [] };
    }
    return { suggestions: baseLlevar.filter(matchesQuery), extraMatches: [] };
  }

  // PROTEINA: únicamente proteínas de $20.000 (excluye porciones sueltas)
  const hasProteinaDbConfig = productos.some(
    (p) => p.paso_menu_dia === 'PROTEINA' && isMenuProteina20k(p)
  );
  const baseSuggestions = productos
    .filter((p) => isMenuDelDiaSuggestion(p, 'PROTEINA', hasProteinaDbConfig))
    .sort((a, b) => {
      const ordDiff = Number(a.orden_menu_dia ?? 100) - Number(b.orden_menu_dia ?? 100);
      if (ordDiff !== 0) return ordDiff;
      return a.nombre.localeCompare(b.nombre, 'es');
    });

  if (!q) {
    return { suggestions: baseSuggestions, extraMatches: [] };
  }

  const suggestions = baseSuggestions.filter(matchesQuery);
  const suggestionIds = new Set(suggestions.map((s) => s.id));
  const extraMatches = productos
    .filter((p) => !suggestionIds.has(p.id) && matchesQuery(p))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  return { suggestions, extraMatches };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidString(id?: string | null): boolean {
  return Boolean(id && UUID_REGEX.test(id.trim()));
}

const DESECHABLE_KW = /desechable|icopor|portacomida|empaque|contenedor|para llevar/i;

export function resolveMenuComponentProduct(
  optionProd: ProductoVenta,
  productos: ProductoVenta[],
  role: MenuDelDiaItemRole
): ProductoVenta {
  if (role === 'PROTEINA') {
    return optionProd;
  }

  if (role === 'LLEVAR') {
    const matched =
      productos.find(
        (p) =>
          String(p.categoria || '').trim().toUpperCase() === 'DESECHABLES' &&
          Number(p.precio_total) === MENU_DEL_DIA_LLEVAR_PRECIO
      ) ||
      productos.find(
        (p) =>
          String(p.categoria || '').trim().toUpperCase() === 'DESECHABLES' ||
          DESECHABLE_KW.test(normText(p.nombre))
      );
    const base = matched ?? PARA_LLEVAR_VIRTUAL_PRODUCT;
    return {
      ...base,
      categoria: 'DESECHABLES',
      precio_total: MENU_DEL_DIA_LLEVAR_PRECIO,
      precio_neto: MENU_DEL_DIA_LLEVAR_PRECIO,
      tarifa_impoconsumo: matched?.tarifa_impoconsumo ?? 8,
      requiere_comanda: false,
    };
  }

  // PRINCIPIO o SOPA ($0 en Menú del Día, con requiere_comanda = true)
  const targetNorm = normText(optionProd.nombre);
  const matched =
    (isUuidString(optionProd.producto_ref_id)
      ? productos.find((p) => p.id === optionProd.producto_ref_id)
      : undefined) ||
    (isUuidString(optionProd.id) ? productos.find((p) => p.id === optionProd.id) : undefined) ||
    productos.find((p) => {
      if (role === 'PRINCIPIO' && isPorcPrincipioProduct(p)) return false;
      return normText(p.nombre) === targetNorm;
    });

  const matchedCat = String(matched?.categoria || '').trim().toUpperCase();
  const safeCat =
    matched && !NON_PROTEIN_CATEGORIES.has(matchedCat) ? matched.categoria : 'ACOMPAÑAMIENTOS';

  return {
    ...(matched ?? optionProd),
    id: matched?.id ?? optionProd.id,
    codigo: matched?.codigo || optionProd.codigo || '00',
    nombre: optionProd.nombre,
    categoria: safeCat,
    precio_total: 0,
    precio_neto: 0,
    tarifa_impoconsumo: matched?.tarifa_impoconsumo ?? 8,
    requiere_comanda: true,
  };
}

export function buildMenuDiaComponentes(
  menuGroupId: string,
  role: MenuDelDiaItemRole
): ComponenteCompuestoElegido[] {
  return [
    { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
    { grupo: 'MENU_GRUPO', opcion: menuGroupId },
    { grupo: 'MENU_ROL', opcion: role },
  ];
}

export function extractMenuDiaMeta(
  componentes?: ReadonlyArray<{
    grupo: string;
    opcion: string;
    group_instance_id?: string;
    es_grupo_menu_dia?: boolean;
  }> | null,
  nombreProducto?: string | null
): {
  isMenuDia: boolean;
  menuGroupId: string | null;
  menuRole: MenuDelDiaItemRole | null;
} {
  const list = Array.isArray(componentes) ? componentes : [];
  const groupMeta = list.find((c) => c?.grupo === '__GROUP_META__');
  if (groupMeta) {
    const isMenuDia = Boolean(groupMeta.es_grupo_menu_dia);
    return {
      isMenuDia,
      menuGroupId: isMenuDia ? groupMeta.group_instance_id || null : null,
      menuRole: isMenuDia ? 'PROTEINA' : null,
    };
  }

  const hasOrigen = list.some((c) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA');
  const legacyPrefix = String(nombreProducto || '').startsWith('Menú del Día · ');
  const groupEntry = list.find((c) => c?.grupo === 'MENU_GRUPO' && Boolean(c?.opcion));
  const roleEntry = list.find((c) => c?.grupo === 'MENU_ROL' && Boolean(c?.opcion));
  const rawRole = String(roleEntry?.opcion || '').toUpperCase();
  const menuRole: MenuDelDiaItemRole | null =
    rawRole === 'PROTEINA' || rawRole === 'PRINCIPIO' || rawRole === 'SOPA' || rawRole === 'LLEVAR'
      ? (rawRole as MenuDelDiaItemRole)
      : null;

  return {
    isMenuDia: hasOrigen || legacyPrefix || Boolean(groupEntry?.opcion),
    menuGroupId: groupEntry?.opcion || null,
    menuRole,
  };
}

const DEFAULT_NON_COMANDA_CATEGORIES = new Set(['BEBIDAS', 'DESECHABLES', 'INSUMOS']);

/**
 * Predicado puro compartido entre POS, Comandero y vista previa de confirmación.
 * Replica la regla canónica de `rpc_pos_enviar_comanda` y `LanStore`:
 * - Excluye ítems de Menú del Día con rol `LLEVAR`.
 * - Incluye ítems de Menú del Día con rol `PRINCIPIO` o `SOPA`.
 * - Respeta `productos_venta.requiere_comanda` y luego `pos_categorias.requiere_comanda`.
 * - Como fallback, excluye `BEBIDAS`, `DESECHABLES` e `INSUMOS`.
 */
export function doesItemRequireKitchenComanda(
  item: Pick<PosOrdenItem, 'producto_id' | 'categoria' | 'nombre_producto' | 'componentes_compuesto'>,
  productos?: ReadonlyArray<Pick<ProductoVenta, 'id' | 'requiere_comanda'>>,
  categorias?: ReadonlyArray<{ nombre?: string | null; requiere_comanda?: boolean | null }>
): boolean {
  const meta = extractMenuDiaMeta(item.componentes_compuesto, item.nombre_producto);
  if (meta.menuRole === 'LLEVAR') return false;
  if (meta.menuRole === 'PRINCIPIO' || meta.menuRole === 'SOPA') return true;

  if (item.producto_id && Array.isArray(productos)) {
    const prod = productos.find((p) => p.id === item.producto_id);
    if (prod?.requiere_comanda !== undefined) return Boolean(prod.requiere_comanda);
  }

  const catUpper = String(item.categoria || '').trim().toUpperCase();
  if (Array.isArray(categorias)) {
    const cat = categorias.find((c) => String(c.nombre || '').trim().toUpperCase() === catUpper);
    if (cat?.requiere_comanda !== undefined && cat.requiere_comanda !== null) {
      return Boolean(cat.requiere_comanda);
    }
  }

  return !DEFAULT_NON_COMANDA_CATEGORIES.has(catUpper);
}

const ROLE_ORDER: Record<MenuDelDiaItemRole, number> = {
  PROTEINA: 1,
  PRINCIPIO: 2,
  SOPA: 3,
  LLEVAR: 4,
};

export interface GroupedPosOrdenItem {
  item: PosOrdenItem;
  isMenuDia: boolean;
  menuGroupId: string | null;
  menuRole: MenuDelDiaItemRole | null;
  isGroupHeader: boolean;
  isGroupLast: boolean;
  menuSequence: number | null;
}

export function sortAndGroupMenuDelDiaItems(items: PosOrdenItem[]): GroupedPosOrdenItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const groupsById = new Map<string, PosOrdenItem[]>();
  const emittedGroups = new Set<string>();
  const sequenceByGroup = new Map<string, number>();
  let nextSeq = 1;

  for (const it of items) {
    const meta = extractMenuDiaMeta(it.componentes_compuesto, it.nombre_producto);
    if (meta.menuGroupId) {
      if (!groupsById.has(meta.menuGroupId)) {
        groupsById.set(meta.menuGroupId, []);
        sequenceByGroup.set(meta.menuGroupId, nextSeq++);
      }
      groupsById.get(meta.menuGroupId)!.push(it);
    }
  }

  const out: GroupedPosOrdenItem[] = [];
  for (const it of items) {
    const meta = extractMenuDiaMeta(it.componentes_compuesto, it.nombre_producto);
    if (!meta.menuGroupId) {
      out.push({
        item: it,
        isMenuDia: meta.isMenuDia,
        menuGroupId: null,
        menuRole: meta.menuRole,
        isGroupHeader: meta.isMenuDia,
        isGroupLast: meta.isMenuDia,
        menuSequence: null,
      });
      continue;
    }

    if (emittedGroups.has(meta.menuGroupId)) continue;
    emittedGroups.add(meta.menuGroupId);

    const groupItems = [...(groupsById.get(meta.menuGroupId) || [])].sort((a, b) => {
      const ra = extractMenuDiaMeta(a.componentes_compuesto, a.nombre_producto).menuRole;
      const rb = extractMenuDiaMeta(b.componentes_compuesto, b.nombre_producto).menuRole;
      const wa = ra ? ROLE_ORDER[ra] : 99;
      const wb = rb ? ROLE_ORDER[rb] : 99;
      return wa - wb;
    });

    const seq = sequenceByGroup.get(meta.menuGroupId) ?? null;
    groupItems.forEach((git, idx) => {
      const gmeta = extractMenuDiaMeta(git.componentes_compuesto, git.nombre_producto);
      out.push({
        item: git,
        isMenuDia: true,
        menuGroupId: meta.menuGroupId,
        menuRole: gmeta.menuRole,
        isGroupHeader: idx === 0,
        isGroupLast: idx === groupItems.length - 1,
        menuSequence: seq,
      });
    });
  }

  return out;
}

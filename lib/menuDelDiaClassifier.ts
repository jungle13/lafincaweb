import type { ProductoVenta } from '@/components/pos/types';
import { DEFAULT_OPCIONES_PRINCIPIO_MENU, loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import { loadElianaPosConfig } from '@/lib/posConfig';

export type MenuDelDiaStep = 'PROTEINA' | 'PRINCIPIO' | 'SOPA';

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

export const PRINCIPIO_TAG_PREFIX = '__PRINCIPIO_TAG__';

export function buildPrincipioVirtualProducts(tags?: readonly string[] | null): ProductoVenta[] {
  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => String(t || '').trim()).filter(Boolean)
    : [];
  return cleanTags.map((tag, idx) => ({
    id: `${PRINCIPIO_TAG_PREFIX}${tag}`,
    codigo: '',
    nombre: tag,
    categoria: 'ENTRADAS',
    precio_total: 0,
    precio_neto: 0,
    paso_menu_dia: 'PRINCIPIO',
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
  paso_menu_dia: 'SOPA',
  orden_menu_dia: 0,
};

const SOPA_KW = ['sopa', 'sancocho', 'caldo', 'crema', 'mondongo', 'ajiaco'];

function isPortionKeyword(n: string): boolean {
  return /\bporc?\b|\bpor\./i.test(n) || n.includes('porcion') || n.startsWith('por ');
}

export function isMenuDelDiaSuggestion(
  prod: ProductoVenta,
  step: MenuDelDiaStep,
  hasDbConfig = false
): boolean {
  if (hasDbConfig) {
    return prod.paso_menu_dia === step;
  }

  const n = normText(prod.nombre);
  const sub = normText(prod.subcategoria);

  if (step === 'SOPA') {
    if (n.includes('cazuela')) return false;
    return SOPA_KW.some((k) => n.includes(k));
  }

  if (step === 'PRINCIPIO') {
    if (n.includes('sopa') || n.includes('sancocho')) return false;
    if (n.includes('principio')) return true;
    return isPortionKeyword(n) && PRINCIPIO_KW.some((k) => n.includes(k));
  }

  // PROTEINA: porciones cárnicas/proteicas (excluye acompañamientos/sopas) o platos marcados en MENU DEL DIA
  if (sub === 'menu del dia') return true;
  if (isPortionKeyword(n)) {
    return !NON_PROTEIN_PORTION_KW.some((k) => n.includes(k));
  }
  return false;
}

export function getPrincipioOptionsList(): string[] {
  const posTags = loadElianaPosConfig().opcionesPrincipioMenu;
  const empTags = loadCachedEmpresaConfig().opciones_principio_menu;
  if (Array.isArray(posTags) && posTags.length > 0) return posTags;
  if (Array.isArray(empTags) && empTags.length > 0) return empTags;
  return DEFAULT_OPCIONES_PRINCIPIO_MENU;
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
  options?: { includePrincipioTags?: boolean; customPrincipioTags?: string[] }
): { suggestions: ProductoVenta[]; extraMatches: ProductoVenta[] } {
  const q = normText(searchQuery);
  const hasDbConfig = productos.some((p) => Boolean(p.paso_menu_dia));
  const baseSuggestions = productos
    .filter((p) => isMenuDelDiaSuggestion(p, step, hasDbConfig))
    .sort((a, b) => {
      const ordDiff = Number(a.orden_menu_dia ?? 100) - Number(b.orden_menu_dia ?? 100);
      if (ordDiff !== 0) return ordDiff;
      return a.nombre.localeCompare(b.nombre, 'es');
    });

  if (step === 'PRINCIPIO') {
    const porcPrincipio = productos.filter(
      (p) => normText(p.nombre).includes('porc principio') || String(p.codigo || '').trim() === '62'
    );
    const basePrincipio = porcPrincipio.length > 0 ? porcPrincipio.slice(0, 1) : baseSuggestions.slice(0, 1);
    const dynamicTags =
      Array.isArray(options?.customPrincipioTags) && options.customPrincipioTags.length > 0
        ? options.customPrincipioTags
        : getPrincipioOptionsList();
    const dynamicPrincipios = buildPrincipioVirtualProducts(dynamicTags);
    if (options?.includePrincipioTags && !q) {
      return {
        suggestions: [...dynamicPrincipios, SIN_PRINCIPIO_VIRTUAL_PRODUCT],
        extraMatches: [],
      };
    }
    const combined = q
      ? [...basePrincipio, ...dynamicPrincipios, SIN_PRINCIPIO_VIRTUAL_PRODUCT]
      : [...basePrincipio, SIN_PRINCIPIO_VIRTUAL_PRODUCT];
    if (!q) {
      return { suggestions: combined, extraMatches: [] };
    }
    const filtered = combined.filter(
      (p) => normText(p.nombre).includes(q) || normText(p.codigo).includes(q)
    );
    const extras = productos.filter(
      (p) =>
        !filtered.some((s) => s.id === p.id) &&
        (normText(p.nombre).includes(q) || normText(p.codigo).includes(q))
    );
    return { suggestions: filtered, extraMatches: extras.slice(0, 24) };
  }

  // En 3. SOPA incluir siempre la opción integrada "Sin Sopa ($0)" de primero
  const allSuggestions =
    step === 'SOPA' ? [SIN_SOPA_VIRTUAL_PRODUCT, ...baseSuggestions] : baseSuggestions;

  if (!q) {
    return { suggestions: allSuggestions, extraMatches: [] };
  }

  const matchesQuery = (p: ProductoVenta) =>
    normText(p.nombre).includes(q) || normText(p.codigo).includes(q);

  const suggestions = allSuggestions.filter(matchesQuery);
  const suggestionIds = new Set(suggestions.map((s) => s.id));
  const extraMatches = productos
    .filter((p) => !suggestionIds.has(p.id) && matchesQuery(p))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  return { suggestions, extraMatches };
}

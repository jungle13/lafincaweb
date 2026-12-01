import type { ProductoVenta } from '@/components/pos/types';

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

const PRINCIPIO_KW = [
  'principio',
  'frijol',
  'lenteja',
  'garbanzo',
  'arroz',
  'ensalada',
  'maduro',
  'arepa',
  'aguacate',
  'papa cocida',
  'tajada',
  'verdura',
];

const SOPA_KW = ['sopa', 'sancocho', 'caldo', 'crema', 'mondongo', 'ajiaco', 'cazuela'];

function isPortionKeyword(n: string): boolean {
  return /\bporc?\b|\bpor\./i.test(n) || n.includes('porcion') || n.startsWith('por ');
}

export function isMenuDelDiaSuggestion(prod: ProductoVenta, step: MenuDelDiaStep): boolean {
  const n = normText(prod.nombre);
  const sub = normText(prod.subcategoria);

  if (step === 'SOPA') {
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

export function getMenuDelDiaItems(
  productos: ProductoVenta[],
  step: MenuDelDiaStep,
  searchQuery: string
): { suggestions: ProductoVenta[]; extraMatches: ProductoVenta[] } {
  const q = normText(searchQuery);
  const allSuggestions = productos
    .filter((p) => isMenuDelDiaSuggestion(p, step))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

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

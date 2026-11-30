import {
  PosCatalogItem,
  PosEquivalenceOption,
  resolveOfficialBaseUnit,
} from '@/lib/posInsumosHelper';

export type CosteoFocusZone =
  | 'TOP_BAR'
  | 'CATEGORIES'
  | 'GRID'
  | 'CALC_UNITS'
  | 'CALC_ADD_PARTIAL'
  | 'CALC_COMMIT';

export interface DraftPartialCount {
  draftId: string;
  insumoId: string;
  insumoNombre: string;
  esPlatoVenta?: boolean;
  categoria: string;
  eqId: string;
  eqShortLabel: string;
  qtyInput: number;
  baseQty: number;
  baseUnit: string;
  unitPrice: number;
  total: number;
  observaciones?: string;
}

export function computeGridNavigation(params: {
  currentIndex: number;
  totalItems: number;
  columns: number;
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
}): { zone: 'GRID' | 'CATEGORIES'; index: number } {
  const { currentIndex, totalItems, columns, key } = params;
  if (totalItems <= 0) {
    return { zone: 'CATEGORIES', index: 0 };
  }
  const cols = Math.max(1, columns);
  const idx = Math.max(0, Math.min(totalItems - 1, currentIndex));

  if (key === 'ArrowLeft') {
    return { zone: 'GRID', index: Math.max(0, idx - 1) };
  }
  if (key === 'ArrowRight') {
    return { zone: 'GRID', index: Math.min(totalItems - 1, idx + 1) };
  }
  if (key === 'ArrowUp') {
    if (idx - cols < 0) {
      return { zone: 'CATEGORIES', index: idx };
    }
    return { zone: 'GRID', index: idx - cols };
  }
  // ArrowDown
  return { zone: 'GRID', index: Math.min(totalItems - 1, idx + cols) };
}

export function buildDraftPartialFromInput(params: {
  item: PosCatalogItem;
  eq: PosEquivalenceOption;
  qtyInput: number;
  unitPrice: number;
  isConsumosView: boolean;
  consumoResponsable: string;
  draftId?: string;
}): DraftPartialCount {
  const { item, eq, qtyInput, unitPrice, isConsumosView, consumoResponsable, draftId } = params;
  const baseUnit = eq.baseUnit || resolveOfficialBaseUnit(item);
  const baseQty = Number((qtyInput * eq.factorToBase).toFixed(2));
  const total = Math.round(baseQty * unitPrice);

  const obsParts: string[] = [];
  if (isConsumosView && consumoResponsable.trim()) {
    obsParts.push(`Resp: ${consumoResponsable.trim()}`);
  }
  if (eq.isPortion) {
    obsParts.push(`${item.nombre} (${qtyInput} Und · ${Math.round(eq.factorToBase * 1000)}g/und)`);
  } else if (eq.factorToBase !== 1) {
    obsParts.push(`${qtyInput} ${eq.shortLabel} = ${baseQty} ${baseUnit}`);
  }

  const targetCategoria = isConsumosView
    ? item.esPlatoVenta
      ? 'Consumido de Productos para la Venta'
      : 'Consumido del Catálogo de Insumos y Carne'
    : item.categoria || 'Verduras e Insumos';

  return {
    draftId: draftId || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    insumoId: item.id,
    insumoNombre: item.nombre,
    esPlatoVenta: item.esPlatoVenta,
    categoria: targetCategoria,
    eqId: eq.id,
    eqShortLabel: eq.shortLabel,
    qtyInput,
    baseQty,
    baseUnit,
    unitPrice,
    total,
    observaciones: obsParts.join(' · ') || undefined,
  };
}

export function summarizeDraftPartials(partials: DraftPartialCount[]): {
  totalBaseQty: number;
  baseUnit: string;
  totalCost: number;
  count: number;
} {
  if (partials.length === 0) {
    return { totalBaseQty: 0, baseUnit: 'Kg', totalCost: 0, count: 0 };
  }
  const totalBaseQty = Number(
    partials.reduce((acc, p) => acc + Number(p.baseQty || 0), 0).toFixed(2)
  );
  const totalCost = partials.reduce((acc, p) => acc + Number(p.total || 0), 0);
  return {
    totalBaseQty,
    baseUnit: partials[0].baseUnit || 'Kg',
    totalCost: Math.round(totalCost),
    count: partials.length,
  };
}

export function isPrintableSearchKey(e: {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.key.length !== 1) return false;
  return /^[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]$/.test(e.key);
}

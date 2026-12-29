import {
  PosCatalogItem,
  PosEquivalenceOption,
  resolveOfficialBaseUnit,
} from '@/lib/posInsumosHelper';

export type CosteoFocusZone =
  | 'TOP_BAR'
  | 'CATEGORIES'
  | 'GRID'
  | 'PARALLEL_LIST'
  | 'CALC_UNITS'
  | 'CALC_ADD_PARTIAL'
  | 'CALC_COMMIT';

export type CosteoVoiceMode = 'OFF' | 'PTT_HOLD' | 'PTT_TAP' | 'HANDS_FREE';

export function shouldInterceptSpaceForVoice(params: {
  voiceMode: CosteoVoiceMode;
  isInputFocused?: boolean;
  hasBlockingModal?: boolean;
}): boolean {
  if (params.voiceMode === 'OFF' || params.voiceMode === 'HANDS_FREE') return false;
  if (params.isInputFocused) return false;
  if (params.hasBlockingModal) return false;
  return true;
}

export type ParallelListAction = 'EDIT' | 'DELETE';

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
  hasParallelItems?: boolean;
}): { zone: 'GRID' | 'CATEGORIES' | 'PARALLEL_LIST'; index: number } {
  const { currentIndex, totalItems, columns, key, hasParallelItems } = params;
  if (totalItems <= 0) {
    if (key === 'ArrowLeft' && hasParallelItems) {
      return { zone: 'PARALLEL_LIST', index: 0 };
    }
    return { zone: 'CATEGORIES', index: 0 };
  }
  const cols = Math.max(1, columns);
  const idx = Math.max(0, Math.min(totalItems - 1, currentIndex));

  if (key === 'ArrowLeft') {
    if (idx % cols === 0 && hasParallelItems) {
      return { zone: 'PARALLEL_LIST', index: 0 };
    }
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

export function computeParallelListNavigation(params: {
  currentIndex: number;
  totalItems: number;
  currentAction: ParallelListAction;
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
}): { zone: 'PARALLEL_LIST' | 'GRID'; index: number; action: ParallelListAction } {
  const { currentIndex, totalItems, currentAction, key } = params;
  if (totalItems <= 0) {
    return { zone: 'GRID', index: 0, action: 'EDIT' };
  }
  const idx = Math.max(0, Math.min(totalItems - 1, currentIndex));

  if (key === 'ArrowUp') {
    return { zone: 'PARALLEL_LIST', index: Math.max(0, idx - 1), action: currentAction };
  }
  if (key === 'ArrowDown') {
    return { zone: 'PARALLEL_LIST', index: Math.min(totalItems - 1, idx + 1), action: currentAction };
  }
  if (key === 'ArrowLeft') {
    return { zone: 'PARALLEL_LIST', index: idx, action: 'EDIT' };
  }
  // ArrowRight
  if (currentAction === 'EDIT') {
    return { zone: 'PARALLEL_LIST', index: idx, action: 'DELETE' };
  }
  return { zone: 'GRID', index: 0, action: 'EDIT' };
}

export function removeLastDraftPartial(
  draftsByInsumoId: Record<string, DraftPartialCount[]>,
  insumoId: string
): { nextMap: Record<string, DraftPartialCount[]>; removed: DraftPartialCount | null } {
  const list = draftsByInsumoId[insumoId];
  if (!list || list.length === 0) {
    return { nextMap: draftsByInsumoId, removed: null };
  }
  const removed = list[list.length - 1];
  const remaining = list.slice(0, -1);
  const nextMap = { ...draftsByInsumoId };
  if (remaining.length === 0) {
    delete nextMap[insumoId];
  } else {
    nextMap[insumoId] = remaining;
  }
  return { nextMap, removed };
}

export function buildDraftPartialFromInput(params: {
  item: PosCatalogItem;
  eq: PosEquivalenceOption;
  qtyInput: number;
  unitPrice: number;
  isConsumosView: boolean;
  consumoResponsable: string;
  isMermasView?: boolean;
  mermaMotivo?: string;
  draftId?: string;
}): DraftPartialCount {
  const {
    item,
    eq,
    qtyInput,
    unitPrice,
    isConsumosView,
    consumoResponsable,
    isMermasView,
    mermaMotivo,
    draftId,
  } = params;
  const baseUnit = eq.baseUnit || resolveOfficialBaseUnit(item);
  const baseQty = Number((qtyInput * eq.factorToBase).toFixed(2));
  const total = Math.round(baseQty * unitPrice);

  const obsParts: string[] = [];
  if (isConsumosView && consumoResponsable.trim()) {
    obsParts.push(`Resp: ${consumoResponsable.trim()}`);
  }
  if (isMermasView && mermaMotivo && mermaMotivo.trim()) {
    obsParts.push(`Motivo: ${mermaMotivo.trim()}`);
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

const WEEKDAYS_LONG = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

export function formatSpanishWeekday(
  dateStr: string,
  style: 'long' | 'short' = 'long'
): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayIdx = dt.getUTCDay();
  return style === 'short' ? WEEKDAYS_SHORT[dayIdx] : WEEKDAYS_LONG[dayIdx];
}

export type F5ColumnKey =
  | 'TRASLADOS'
  | 'COCINA_APERTURA'
  | 'COCINA_CIERRE'
  | 'BODEGA'
  | 'DEVOLUCIONES'
  | 'CONSUMOS'
  | 'MERMAS';

export interface F5BoardItem {
  id: string;
  itemName: string;
  categoria: string;
  baseQty: number;
  baseUnit: string;
  unitsLabel?: string;
  baseLabel: string;
  unitPrice: number;
  total: number;
  hora?: string;
  observaciones?: string;
  uiTipo: string;
  columnKey: F5ColumnKey;
}

export interface F5BoardColumn {
  key: F5ColumnKey;
  title: string;
  shortTitle: string;
  items: F5BoardItem[];
  subtotalCost: number;
  itemsCount: number;
}

export interface F5BoardSummary {
  columns: F5BoardColumn[];
  totalMovedCost: number;
  totalMovements: number;
  costoTraslados: number;
  costoCocinaApertura: number;
  costoCocinaCierre: number;
  costoBodega: number;
  costoDevoluciones: number;
  costoConsumos: number;
  costoMermas: number;
}

export function extractDualQuantityDisplay(params: {
  qty: number;
  unit: string;
  observaciones?: string;
  pesoPorcionKg?: number;
}): { unitsLabel?: string; baseLabel: string } {
  const { qty, unit, observaciones, pesoPorcionKg } = params;
  const u = (unit || 'Kg').trim();
  const baseLabel = `${Number(qty.toFixed(2))} ${u}`;
  const obs = String(observaciones || '');

  // 1. Buscar conteo explícito en observaciones: "(10 Und · 333g/und)" o "Equiv. 10 Porc"
  const undMatch = obs.match(/\((\d+(?:[.,]\d+)?)\s*(Und|Porc|Porciones)\b/i);
  if (undMatch) {
    const n = undMatch[1].replace(',', '.');
    return { unitsLabel: `${n} Porc`, baseLabel };
  }
  const equivMatch = obs.match(/(?:Equiv\.?\s*)?(\d+(?:[.,]\d+)?)\s*(Porc|Porciones|Und|Lb)\b/i);
  if (equivMatch && u.toLowerCase() === 'kg') {
    const n = equivMatch[1].replace(',', '.');
    const lbl = equivMatch[2].toLowerCase().startsWith('lb') ? 'Lb' : 'Porc';
    return { unitsLabel: `${n} ${lbl}`, baseLabel };
  }

  // 2. Si está en Kg y el catálogo tiene peso estándar de porción, calcular equivalencia aproximada
  if (u.toLowerCase() === 'kg' && pesoPorcionKg && pesoPorcionKg > 0 && qty > 0) {
    const approxPorc = Number((qty / pesoPorcionKg).toFixed(1));
    return { unitsLabel: `≈ ${approxPorc} Porc`, baseLabel };
  }

  return { unitsLabel: undefined, baseLabel };
}

const F5_COLUMN_DEFS: Array<{
  key: F5ColumnKey;
  title: string;
  shortTitle: string;
  uiTipos: string[];
}> = [
  { key: 'TRASLADOS', title: 'Traslados a Cocina', shortTitle: 'Traslados', uiTipos: ['BODEGA_A_COCINA'] },
  { key: 'COCINA_APERTURA', title: 'Cocina Apertura', shortTitle: 'Cocina Ap.', uiTipos: ['INVENTARIO_INICIAL_COCINA'] },
  { key: 'COCINA_CIERRE', title: 'Cocina Cierre', shortTitle: 'Cocina Cie.', uiTipos: ['COCINA_CIERRE'] },
  { key: 'BODEGA', title: 'Bodega', shortTitle: 'Bodega', uiTipos: ['BODEGA_CIERRE', 'BODEGA_APERTURA'] },
  { key: 'DEVOLUCIONES', title: 'Devoluciones', shortTitle: 'Devoluc.', uiTipos: ['DEVOLUCION_COCINA'] },
  { key: 'CONSUMOS', title: 'Consumos', shortTitle: 'Consumos', uiTipos: ['CONSUMO'] },
  { key: 'MERMAS', title: 'Mermas', shortTitle: 'Mermas', uiTipos: ['MERMA'] },
];

export function buildCountedTodayBoard(
  sheet: {
    categories?: Array<{
      name: string;
      items: Array<{
        name: string;
        unit: string;
        unitPrice: number;
        registros?: Array<{
          id: string;
          tipo: string;
          cantidad: number;
          unidad?: string;
          costoUnitario?: number;
          total: number;
          hora?: string;
          observaciones?: string;
        }>;
      }>;
    }>;
  } | null,
  catalog: PosCatalogItem[]
): F5BoardSummary {
  const catByName = new Map<string, PosCatalogItem>();
  for (const c of catalog || []) {
    if (c.nombre) catByName.set(c.nombre.toLowerCase().trim(), c);
  }

  const colMap = new Map<F5ColumnKey, F5BoardItem[]>();
  F5_COLUMN_DEFS.forEach((def) => colMap.set(def.key, []));

  for (const cat of sheet?.categories || []) {
    for (const it of cat.items || []) {
      const catItem = catByName.get(it.name.toLowerCase().trim());
      const pesoPorcionKg = catItem?.peso_estandar_porcion_kg
        ? Number(catItem.peso_estandar_porcion_kg)
        : undefined;

      for (const reg of it.registros || []) {
        const def = F5_COLUMN_DEFS.find((d) => d.uiTipos.includes(reg.tipo));
        if (!def) continue;

        const qty = Number(reg.cantidad || 0);
        const unit = reg.unidad || it.unit || 'Kg';
        const total = Math.round(Number(reg.total || 0));
        const unitPrice = Number(reg.costoUnitario || it.unitPrice || 0);
        const dual = extractDualQuantityDisplay({
          qty,
          unit,
          observaciones: reg.observaciones,
          pesoPorcionKg,
        });

        colMap.get(def.key)!.push({
          id: reg.id,
          itemName: it.name,
          categoria: cat.name,
          baseQty: qty,
          baseUnit: unit,
          unitsLabel: dual.unitsLabel,
          baseLabel: dual.baseLabel,
          unitPrice,
          total,
          hora: reg.hora,
          observaciones: reg.observaciones,
          uiTipo: reg.tipo,
          columnKey: def.key,
        });
      }
    }
  }

  const columns: F5BoardColumn[] = F5_COLUMN_DEFS.map((def) => {
    const items = colMap.get(def.key) || [];
    const subtotalCost = items.reduce((acc, item) => acc + item.total, 0);
    return {
      key: def.key,
      title: def.title,
      shortTitle: def.shortTitle,
      items,
      subtotalCost,
      itemsCount: items.length,
    };
  });

  const costOf = (k: F5ColumnKey) => columns.find((c) => c.key === k)?.subtotalCost || 0;
  const totalMovements = columns.reduce((acc, c) => acc + c.itemsCount, 0);
  const totalMovedCost = columns.reduce((acc, c) => acc + c.subtotalCost, 0);

  return {
    columns,
    totalMovedCost,
    totalMovements,
    costoTraslados: costOf('TRASLADOS'),
    costoCocinaApertura: costOf('COCINA_APERTURA'),
    costoCocinaCierre: costOf('COCINA_CIERRE'),
    costoBodega: costOf('BODEGA'),
    costoDevoluciones: costOf('DEVOLUCIONES'),
    costoConsumos: costOf('CONSUMOS'),
    costoMermas: costOf('MERMAS'),
  };
}

import type { DraftPartialCount } from '@/lib/costeoPosKeyboardEngine';
import { formatBogotaExactTime } from '@/lib/costeoVoiceEngine';

export interface CosteoSheetRegistro {
  id: string;
  hora?: string;
  tipo: string;
  cantidad: number;
  unidad?: string;
  costoUnitario?: number;
  total: number;
  observaciones?: string;
}

export interface CosteoSheetCategory {
  id: string;
  name: string;
  items: Array<{
    id: string;
    name: string;
    qty: number;
    unit: string;
    unitPrice: number;
    total: number;
    registros?: CosteoSheetRegistro[];
  }>;
}

export interface CosteoSheetLike {
  id: string;
  dateStr: string;
  title: string;
  posSales: number;
  preciosVigentes?: Record<string, any>;
  categories: CosteoSheetCategory[];
}

function nowHoraLabel(): string {
  try {
    return formatBogotaExactTime();
  } catch {
    return '00:00:00';
  }
}

export function ensureSheetForDate<T extends CosteoSheetLike>(
  sheets: T[],
  dateStr: string
): T[] {
  if (sheets.some((s) => s.dateStr === dateStr)) return sheets;
  const blank = {
    id: dateStr,
    dateStr,
    title: `${dateStr} - Hoja Costeo Cocina`,
    posSales: 0,
    categories: [],
  } as unknown as T;
  return [blank, ...sheets];
}

export function applyOptimisticBatchInsert<T extends CosteoSheetLike>(
  sheets: T[],
  params: {
    dateStr: string;
    uiTipo: string;
    entries: Array<DraftPartialCount & { horaExacta?: string }>;
    tempIds: string[];
  }
): T[] {
  const { dateStr, uiTipo, entries, tempIds } = params;
  const ensured = ensureSheetForDate(sheets, dateStr);
  const hora = nowHoraLabel();

  return ensured.map((sheet) => {
    if (sheet.dateStr !== dateStr) return sheet;

    const nextCategories = sheet.categories.map((c) => ({
      ...c,
      items: c.items.map((it) => ({
        ...it,
        registros: [...(it.registros || [])],
      })),
    }));

    entries.forEach((entry, idx) => {
      const catName = entry.categoria || 'Verduras e Insumos';
      let catObj = nextCategories.find(
        (c) => c.name.toLowerCase() === catName.toLowerCase()
      );
      if (!catObj) {
        catObj = {
          id: `cat-${catName.toLowerCase().replace(/\s+/g, '-')}`,
          name: catName,
          items: [],
        };
        nextCategories.push(catObj);
      }

      let itemObj = catObj.items.find(
        (it) => it.name.toLowerCase().trim() === entry.insumoNombre.toLowerCase().trim()
      );
      if (!itemObj) {
        itemObj = {
          id: entry.insumoId || `tmp-item-${Date.now()}-${idx}`,
          name: entry.insumoNombre,
          qty: 0,
          unit: entry.baseUnit,
          unitPrice: entry.unitPrice,
          total: 0,
          registros: [],
        };
        catObj.items.push(itemObj);
      }

      const newReg: CosteoSheetRegistro = {
        id: tempIds[idx],
        hora: entry.horaExacta || hora,
        tipo: uiTipo,
        cantidad: entry.baseQty,
        unidad: entry.baseUnit,
        costoUnitario: entry.unitPrice,
        total: entry.total,
        observaciones: entry.observaciones || undefined,
      };
      itemObj.registros = [...(itemObj.registros || []), newReg];
      itemObj.qty = Number((itemObj.qty + entry.baseQty).toFixed(2));
      itemObj.total = Math.round(itemObj.total + entry.total);
    });

    return {
      ...sheet,
      categories: nextCategories,
    };
  });
}

export function reconcileOptimisticBatch<T extends CosteoSheetLike>(
  sheets: T[],
  dateStr: string,
  tempIds: string[],
  serverRows: Array<{ id: string }>
): T[] {
  if (!serverRows || serverRows.length === 0) return sheets;
  const idMap = new Map<string, string>();
  tempIds.forEach((tmp, idx) => {
    if (serverRows[idx]?.id) idMap.set(tmp, serverRows[idx].id);
  });
  if (idMap.size === 0) return sheets;

  return sheets.map((sheet) => {
    if (sheet.dateStr !== dateStr) return sheet;
    return {
      ...sheet,
      categories: sheet.categories.map((cat) => ({
        ...cat,
        items: cat.items.map((it) => ({
          ...it,
          registros: (it.registros || []).map((r) =>
            idMap.has(r.id) ? { ...r, id: idMap.get(r.id)! } : r
          ),
        })),
      })),
    };
  });
}

export function applyOptimisticDeleteRegistro<T extends CosteoSheetLike>(
  sheets: T[],
  dateStr: string,
  registroId: string
): T[] {
  return sheets.map((sheet) => {
    if (sheet.dateStr !== dateStr) return sheet;
    return {
      ...sheet,
      categories: sheet.categories.map((cat) => ({
        ...cat,
        items: cat.items
          .map((it) => {
            const regs = (it.registros || []).filter((r) => r.id !== registroId);
            if (regs.length === (it.registros || []).length) return it;
            const qty = regs.reduce((acc, r) => acc + Number(r.cantidad || 0), 0);
            const total = regs.reduce((acc, r) => acc + Number(r.total || 0), 0);
            return { ...it, registros: regs, qty: Number(qty.toFixed(2)), total: Math.round(total) };
          })
          .filter((it) => (it.registros || []).length > 0),
      })),
    };
  });
}

export function applyOptimisticUpdateRegistro<T extends CosteoSheetLike>(
  sheets: T[],
  dateStr: string,
  registroId: string,
  nextQty: number,
  nextTotal: number
): T[] {
  return sheets.map((sheet) => {
    if (sheet.dateStr !== dateStr) return sheet;
    return {
      ...sheet,
      categories: sheet.categories.map((cat) => ({
        ...cat,
        items: cat.items.map((it) => {
          const regs = (it.registros || []).map((r) =>
            r.id === registroId ? { ...r, cantidad: nextQty, total: nextTotal } : r
          );
          return { ...it, registros: regs };
        }),
      })),
    };
  });
}

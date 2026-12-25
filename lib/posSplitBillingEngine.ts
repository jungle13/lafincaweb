import type { PosOrden, PosOrdenItem } from '@/components/pos/types';
import { recalculateOrderTotals } from '@/lib/posOptimisticEngine';

export const SPLIT_PARENT_TAG_REGEX = /\[SPLIT-PARENT:([0-9a-fA-F-]{8,64})\]/i;

export interface SplitItemSelection {
  item_id: string;
  cantidad: number;
  new_item_id?: string;
}

export interface SplitItemBreakdown {
  item_id: string;
  cantidadOriginal: number;
  cantidadSeleccionada: number;
  cantidadRestante: number;
  isUnitSplit: boolean;
  subtotalOriginal: number;
  subtotalChild: number;
  subtotalRemaining: number;
}

export interface SplitSelectionSummary {
  totalPendingItems: number;
  selectedLinesCount: number;
  totalPendingUnits: number;
  selectedUnits: number;
  hasAnySelection: boolean;
  isFullRemainingSettlement: boolean;
  isPartialSplit: boolean;
  subtotalSeleccionado: number;
  subtotalRestante: number;
  costoDomicilioAplicado: number;
  totalACobrar: number;
  selections: SplitItemSelection[];
  breakdown: SplitItemBreakdown[];
}

export interface LockedInvoicedSplitItem {
  key: string;
  sub_orden_id: string;
  item_id: string;
  nombre_producto: string;
  cantidad: number;
  subtotal: number;
  tarifa_impuesto: number;
  consecutivo: string;
  metodo_pago: string;
}

export function stripSplitParentTag(observaciones?: string | null): string {
  const raw = String(observaciones ?? '');
  if (!raw) return '';
  return raw
    .replace(new RegExp(SPLIT_PARENT_TAG_REGEX.source, 'gi'), '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function extractSplitParentOrderId(observaciones?: string | null): string | null {
  const raw = String(observaciones ?? '');
  if (!raw) return null;
  const match = raw.match(SPLIT_PARENT_TAG_REGEX);
  return match && match[1] ? match[1].trim() : null;
}

export function buildSplitChildObservaciones(
  parentOrdenId: string,
  rawNota?: string | null
): string {
  const cleanParentId = String(parentOrdenId || '').trim();
  const cleanNota = stripSplitParentTag(rawNota);
  const tag = cleanParentId ? `[SPLIT-PARENT:${cleanParentId}]` : '';
  if (!tag) return cleanNota;
  return cleanNota ? `${tag} ${cleanNota}` : tag;
}

/**
 * Extrae el identificador de instancia de un plato compuesto / Menú del Día
 * si existe en `componentes_compuesto`.
 */
export function extractCompoundGroupKey(item: Pick<PosOrdenItem, 'componentes_compuesto'>): string | null {
  const comps = item.componentes_compuesto;
  if (!Array.isArray(comps) || comps.length === 0) return null;
  for (const raw of comps) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as unknown as Record<string, unknown>;
    const gId =
      typeof record.group_instance_id === 'string' && record.group_instance_id.trim()
        ? record.group_instance_id.trim()
        : typeof record.menuGroupId === 'string' && record.menuGroupId.trim()
          ? record.menuGroupId.trim()
          : null;
    if (gId) return gId;
  }
  return null;
}

export function isItemUnitSplittable(
  item: Pick<PosOrdenItem, 'cantidad' | 'componentes_compuesto'>
): boolean {
  const qty = Number(item.cantidad || 0);
  if (!Number.isInteger(qty) || qty <= 1) return false;
  if (extractCompoundGroupKey(item)) return false;
  return true;
}

/**
 * Calcula un mapa de cantidades seleccionadas manteniendo acoplados como bloque indivisible
 * los componentes hermanos de un mismo plato compuesto / Menú del Día
 * (`group_instance_id` / `menuGroupId`), y tratando líneas decimales/peso como indivisibles.
 */
export function coupleCompoundGroupSelections(
  itemsPendientes: ReadonlyArray<PosOrdenItem>,
  currentSelections: Readonly<Record<string, number>>,
  toggledItemId: string,
  requestedQty?: number
): Record<string, number> {
  const next: Record<string, number> = { ...currentSelections };
  const target = itemsPendientes.find((it) => it.id === toggledItemId);
  if (!target) return next;

  const groupKey = extractCompoundGroupKey(target);
  const currentTargetQty = Number(next[toggledItemId] || 0);

  if (groupKey) {
    const siblings = itemsPendientes.filter((it) => extractCompoundGroupKey(it) === groupKey);
    const shouldSelect =
      requestedQty !== undefined ? requestedQty > 0 : currentTargetQty <= 0;
    for (const sib of siblings) {
      if (shouldSelect) {
        next[sib.id] = Number(sib.cantidad || 1);
      } else {
        delete next[sib.id];
      }
    }
    return next;
  }

  const maxQty = Number(target.cantidad || 0);
  if (maxQty <= 0) {
    delete next[toggledItemId];
    return next;
  }

  if (!Number.isInteger(maxQty) || maxQty <= 1) {
    const shouldSelect =
      requestedQty !== undefined ? requestedQty > 0 : currentTargetQty <= 0;
    if (shouldSelect) {
      next[toggledItemId] = maxQty;
    } else {
      delete next[toggledItemId];
    }
    return next;
  }

  if (requestedQty === undefined) {
    if (currentTargetQty > 0) {
      delete next[toggledItemId];
    } else {
      next[toggledItemId] = maxQty;
    }
    return next;
  }

  const clamped = Math.max(0, Math.min(maxQty, Math.floor(requestedQty)));
  if (clamped <= 0) {
    delete next[toggledItemId];
  } else {
    next[toggledItemId] = clamped;
  }
  return next;
}

/**
 * Calcula el resumen exacto al peso (sin deriva contra `rpc_facturar_orden`)
 * para la selección actual de ítems/unidades pendientes.
 * - Para líneas divididas k < N (N entero > 1):
 *   subChild = Math.round((it.subtotal * k) / N)
 *   subRemaining = it.subtotal - subChild
 *   garantizando subChild + subRemaining === it.subtotal.
 * - Si es liquidación total del restante (100%), incluye `costoDomicilioOrden`.
 * - Si es cobro parcial, `costoDomicilioAplicado = 0` y `totalACobrar = subtotalSeleccionado`.
 */
export function computeSplitSelectionSummary(
  itemsPendientes: ReadonlyArray<PosOrdenItem>,
  selectionsMap: Readonly<Record<string, number>>,
  costoDomicilioOrden = 0
): SplitSelectionSummary {
  const safeDomicilio = Math.max(0, Math.round(Number(costoDomicilioOrden || 0)));
  let selectedLinesCount = 0;
  let totalPendingUnits = 0;
  let selectedUnits = 0;
  let subtotalSeleccionado = 0;
  let subtotalRestante = 0;
  let allCovered = itemsPendientes.length > 0;
  const selections: SplitItemSelection[] = [];
  const breakdown: SplitItemBreakdown[] = [];

  for (const it of itemsPendientes) {
    const qtyOriginal = Number(it.cantidad || 0);
    const subOriginal = Math.round(Number(it.subtotal || 0));
    totalPendingUnits += qtyOriginal;

    const rawSel = Number(selectionsMap[it.id] || 0);
    const groupKey = extractCompoundGroupKey(it);
    let qtySelected = 0;

    if (rawSel > 0 && qtyOriginal > 0) {
      if (!Number.isInteger(qtyOriginal) || qtyOriginal <= 1 || groupKey) {
        qtySelected = qtyOriginal;
      } else {
        qtySelected = Math.max(1, Math.min(qtyOriginal, Math.floor(rawSel)));
      }
    }

    const isUnitSplit = qtySelected > 0 && qtySelected < qtyOriginal;
    let subChild = 0;
    let subRemaining = subOriginal;

    if (qtySelected >= qtyOriginal && qtyOriginal > 0) {
      subChild = subOriginal;
      subRemaining = 0;
    } else if (isUnitSplit) {
      subChild = Math.round((subOriginal * qtySelected) / qtyOriginal);
      subRemaining = subOriginal - subChild;
    }

    if (qtySelected < qtyOriginal) {
      allCovered = false;
    }

    if (qtySelected > 0) {
      selectedLinesCount += 1;
      selectedUnits += qtySelected;
      subtotalSeleccionado += subChild;
      selections.push({
        item_id: it.id,
        cantidad: qtySelected,
      });
    }
    subtotalRestante += subRemaining;

    breakdown.push({
      item_id: it.id,
      cantidadOriginal: qtyOriginal,
      cantidadSeleccionada: qtySelected,
      cantidadRestante: Math.max(0, qtyOriginal - qtySelected),
      isUnitSplit,
      subtotalOriginal: subOriginal,
      subtotalChild: subChild,
      subtotalRemaining: subRemaining,
    });
  }

  const hasAnySelection = selectedLinesCount > 0;
  const isFullRemainingSettlement = hasAnySelection && allCovered;
  const isPartialSplit = hasAnySelection && !allCovered;
  const costoDomicilioAplicado = isFullRemainingSettlement ? safeDomicilio : 0;
  const totalACobrar = hasAnySelection ? subtotalSeleccionado + costoDomicilioAplicado : 0;

  return {
    totalPendingItems: itemsPendientes.length,
    selectedLinesCount,
    totalPendingUnits,
    selectedUnits,
    hasAnySelection,
    isFullRemainingSettlement,
    isPartialSplit,
    subtotalSeleccionado,
    subtotalRestante,
    costoDomicilioAplicado,
    totalACobrar,
    selections,
    breakdown,
  };
}

/**
 * Proyecta los ítems de sub-órdenes ya FACTURADAS hijas hacia filas bloqueadas
 * para visualizarlas al final de la columna izquierda del modal F12.
 */
export function buildLockedInvoicedItemsFromSubcuentas(
  subcuentasFacturadas: ReadonlyArray<PosOrden>
): LockedInvoicedSplitItem[] {
  const locked: LockedInvoicedSplitItem[] = [];
  for (const sub of subcuentasFacturadas || []) {
    if (!sub || sub.estado !== 'FACTURADA') continue;
    const consecutivo = String(sub.consecutivo || 'FACTURADA').trim();
    const metodoPago = String(sub.metodo_pago || 'EFECTIVO').trim();
    for (const it of sub.items || []) {
      if (!it || it.estado_comanda === 'ANULADO') continue;
      locked.push({
        key: `${sub.id}:${it.id}`,
        sub_orden_id: sub.id,
        item_id: it.id,
        nombre_producto: it.nombre_producto,
        cantidad: Number(it.cantidad || 1),
        subtotal: Math.round(Number(it.subtotal || 0)),
        tarifa_impuesto:
          it.tarifa_impuesto !== undefined && it.tarifa_impuesto !== null
            ? Number(it.tarifa_impuesto)
            : 8,
        consecutivo,
        metodo_pago: metodoPago,
      });
    }
  }
  return locked;
}

export interface ApplyLocalSplitParams {
  parentOrder: PosOrden;
  subOrdenId: string;
  selections: ReadonlyArray<SplitItemSelection>;
  consecutivoChild: string;
  metodoPago: string;
  pagoEfectivo: number;
  pagoDatafono: number;
  pagoTransferencia: number;
  pagoCredito?: number;
  efectivoRecibido?: number;
  cambioEntregado?: number;
  nota?: string | null;
  clienteId?: string | null;
  clienteNombre?: string | null;
  clienteTelefono?: string | null;
  cajeroNombre?: string | null;
  cajaId?: string | null;
  cajaNombre?: string | null;
  sesionCajaId?: string | null;
  nowIso?: string;
}

/**
 * Función pura determinística para actualizar optimistamente en frontend la orden padre
 * (manteniéndola abierta con las unidades restantes) y crear la sub-orden hija FACTURADA.
 */
export function applyLocalSplitToParentAndCreateChild(
  params: ApplyLocalSplitParams
): { updatedParent: PosOrden; childOrder: PosOrden } {
  const nowIso = params.nowIso || new Date().toISOString();
  const selById = new Map<string, SplitItemSelection>();
  for (const s of params.selections) {
    if (s.item_id && Number(s.cantidad) > 0) {
      selById.set(s.item_id, s);
    }
  }

  const nextParentItems: PosOrdenItem[] = [];
  const childItems: PosOrdenItem[] = [];

  for (const it of params.parentOrder.items || []) {
    if (it.estado_comanda === 'ANULADO') {
      nextParentItems.push(it);
      continue;
    }
    const sel = selById.get(it.id);
    if (!sel) {
      nextParentItems.push(it);
      continue;
    }

    const qtyOriginal = Number(it.cantidad || 0);
    const subOriginal = Math.round(Number(it.subtotal || 0));
    const tarifa = Number(it.tarifa_impuesto ?? 8);
    const qtySel = Math.min(qtyOriginal, Number(sel.cantidad || 0));

    if (qtySel >= qtyOriginal || !Number.isInteger(qtyOriginal) || qtyOriginal <= 1) {
      childItems.push({
        ...it,
        orden_id: params.subOrdenId,
        estado_comanda: 'ENTREGADO',
        estado_kds: 'ENTREGADO',
      });
    } else {
      const subChild = Math.round((subOriginal * qtySel) / qtyOriginal);
      const subRemaining = subOriginal - subChild;
      const qtyRemaining = qtyOriginal - qtySel;
      const impChild =
        tarifa > 0 ? Math.max(0, subChild - Math.round(subChild / (1 + tarifa / 100))) : 0;
      const impRemaining =
        tarifa > 0
          ? Math.max(0, subRemaining - Math.round(subRemaining / (1 + tarifa / 100)))
          : 0;

      nextParentItems.push({
        ...it,
        cantidad: qtyRemaining,
        subtotal: subRemaining,
        impuesto_valor: impRemaining,
      });

      childItems.push({
        ...it,
        id: sel.new_item_id || `${it.id}-split-${params.subOrdenId.slice(0, 8)}`,
        orden_id: params.subOrdenId,
        cantidad: qtySel,
        subtotal: subChild,
        impuesto_valor: impChild,
        estado_comanda: 'ENTREGADO',
        estado_kds: 'ENTREGADO',
      });
    }
  }

  const updatedParent = recalculateOrderTotals({
    ...params.parentOrder,
    items: nextParentItems,
    updated_at: nowIso,
  });

  const childBase: PosOrden = {
    ...params.parentOrder,
    id: params.subOrdenId,
    consecutivo: params.consecutivoChild,
    fecha: params.parentOrder.fecha || nowIso.slice(0, 10),
    caja_id: params.cajaId ?? params.parentOrder.caja_id ?? null,
    caja_nombre: params.cajaNombre ?? params.parentOrder.caja_nombre,
    sesion_caja_id: params.sesionCajaId ?? params.parentOrder.sesion_caja_id ?? null,
    cajero_nombre: params.cajeroNombre ?? params.parentOrder.cajero_nombre,
    cliente_id: params.clienteId ?? params.parentOrder.cliente_id ?? null,
    cliente_nombre: params.clienteNombre ?? params.parentOrder.cliente_nombre ?? null,
    cliente_telefono: params.clienteTelefono ?? params.parentOrder.cliente_telefono ?? null,
    costo_domicilio: 0,
    descuento: 0,
    propina: 0,
    metodo_pago: params.metodoPago,
    pago_efectivo: Math.round(Number(params.pagoEfectivo || 0)),
    pago_datafono: Math.round(Number(params.pagoDatafono || 0)),
    pago_transferencia: Math.round(Number(params.pagoTransferencia || 0)),
    pago_credito: Math.round(Number(params.pagoCredito || 0)),
    efectivo_recibido:
      params.efectivoRecibido !== undefined
        ? Math.round(Number(params.efectivoRecibido))
        : Math.round(Number(params.pagoEfectivo || 0)),
    cambio_entregado: Math.round(Number(params.cambioEntregado || 0)),
    observaciones: buildSplitChildObservaciones(params.parentOrder.id, params.nota),
    estado: 'FACTURADA',
    estado_cocina: 'ENTREGADO',
    precuenta_impresa_veces: 0,
    created_at: nowIso,
    updated_at: nowIso,
    pagado_at: nowIso,
    closed_at: nowIso,
    items: childItems,
    pagos_detalle: [],
  };

  const childOrder = recalculateOrderTotals(childBase);
  return { updatedParent, childOrder };
}

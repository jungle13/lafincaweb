import type {
  ComponenteCompuestoElegido,
  EstadoManualMesa,
  PosMesa,
  PosOrden,
  PosOrdenItem,
} from '@/components/pos/types';
import {
  canConsolidatePendingItems,
  deserializeGroupInstanceFromItem,
} from '@/lib/posGroupComposerEngine';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { stripSplitParentTag } from '@/lib/posSplitTagUtils';

/**
 * Genera un UUID v4 canónico RFC4122 para órdenes e ítems nacidos en 0ms en el cliente,
 * idéntico en UI, SQLite local y PostgreSQL (eliminando IDs temporales opt-ord-*).
 */
export function generatePosUuid(): string {
  const g = typeof globalThis !== 'undefined' ? globalThis : undefined;
  const cryptoObj = g && 'crypto' in g ? (g.crypto as Crypto | undefined) : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function recalculateOrderTotals(ord: PosOrden): PosOrden & { impoconsumo: number } {
  const items = ord.items || [];
  const activeItems = items.filter((it) => it.estado_comanda !== 'ANULADO');
  const subtotalBruto = Math.round(
    activeItems.reduce((acc, it) => acc + Number(it.subtotal || 0), 0)
  );
  const breakdown = calcularDiscriminacionImpoconsumo({
    items: activeItems.map((it) => ({
      subtotal: Number(it.subtotal || 0),
      tarifaImpoconsumo: it.tarifa_impuesto,
    })),
    descuento: Number(ord.descuento || 0),
    costoDomicilio: Number(ord.costo_domicilio || 0),
    propina: Number(ord.propina || 0),
  });
  const granTotal = Math.max(
    0,
    subtotalBruto -
      Number(ord.descuento || 0) +
      Number(ord.propina || 0) +
      Number(ord.costo_domicilio || 0)
  );
  return {
    ...ord,
    subtotal_bruto: subtotalBruto,
    impoconsumo: breakdown.impoconsumo8,
    gran_total: granTotal,
  };
}

export function createOptimisticOrderBase(params: {
  id?: string;
  cajaId?: string | null;
  cajaNombre: string;
  comanderaOrigenId?: string | null;
  comanderaOrigenNombre?: string | null;
  creadoPorUsuario?: string | null;
  cajeroNombre: string;
  meseroNombre?: string | null;
  canalVenta: 'SALON_MESA' | 'DOMICILIO' | 'MOSTRADOR_LLEVAR';
  mesaNumero?: number | null;
  clienteNombre?: string | null;
  clienteTelefono?: string | null;
  clienteDireccion?: string | null;
  domiciliarioNombre?: string | null;
  costoDomicilio?: number;
  items?: PosOrdenItem[];
}): PosOrden {
  const nowIso = new Date().toISOString();
  const id = params.id || generatePosUuid();
  const consecutivo =
    params.canalVenta === 'SALON_MESA' && params.mesaNumero
      ? `MESA ${params.mesaNumero}`
      : params.canalVenta === 'DOMICILIO'
        ? 'DOMICILIO'
        : `T-${id.slice(0, 4).toUpperCase()}`;

  const base: PosOrden = {
    id,
    consecutivo,
    fecha: nowIso.slice(0, 10),
    caja_id: params.cajaId ?? null,
    caja_nombre: params.cajaNombre,
    comandera_origen_id: params.comanderaOrigenId ?? params.cajaId ?? null,
    comandera_origen_nombre: params.comanderaOrigenNombre ?? params.cajaNombre,
    creado_por_usuario: params.creadoPorUsuario ?? params.meseroNombre ?? params.cajeroNombre,
    cajero_nombre: params.cajeroNombre,
    mesero_nombre: params.meseroNombre ?? null,
    canal_venta: params.canalVenta,
    mesa_numero: params.canalVenta === 'SALON_MESA' ? (params.mesaNumero ?? null) : null,
    mesas_unidas:
      params.canalVenta === 'SALON_MESA' && params.mesaNumero ? [params.mesaNumero] : [],
    cliente_nombre: params.clienteNombre ?? null,
    cliente_telefono: params.clienteTelefono ?? null,
    cliente_direccion: params.clienteDireccion ?? null,
    domiciliario_nombre: params.domiciliarioNombre ?? null,
    costo_domicilio: Number(params.costoDomicilio || 0),
    estado_domicilio: params.canalVenta === 'DOMICILIO' ? 'RECIBIDO' : null,
    subtotal_bruto: 0,
    descuento: 0,
    propina: 0,
    gran_total: Number(params.costoDomicilio || 0),
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    created_at: nowIso,
    items: params.items || [],
    pagos_detalle: [],
  };
  return recalculateOrderTotals(base);
}

export function applyOptimisticOpenTable(params: {
  ordenes: PosOrden[];
  mesas: PosMesa[];
  mesaNumero: number;
  cajaNombre: string;
  cajeroNombre: string;
  meseroNombre?: string | null;
  ordenId?: string;
}): { ordenes: PosOrden[]; mesas: PosMesa[]; orden: PosOrden } {
  const existing = params.ordenes.find(
    (o) =>
      (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
      (o.mesa_numero === params.mesaNumero ||
        (Array.isArray(o.mesas_unidas) && o.mesas_unidas.includes(params.mesaNumero)))
  );
  if (existing) {
    return { ordenes: params.ordenes, mesas: params.mesas, orden: existing };
  }

  const newOrd = createOptimisticOrderBase({
    id: params.ordenId,
    cajaNombre: params.cajaNombre,
    cajeroNombre: params.cajeroNombre,
    meseroNombre: params.meseroNombre ?? params.cajeroNombre,
    canalVenta: 'SALON_MESA',
    mesaNumero: params.mesaNumero,
  });

  const ordenes = [newOrd, ...params.ordenes];
  const mesas = params.mesas.map((m) =>
    m.numero === params.mesaNumero
      ? {
          ...m,
          estado: 'OCUPADA' as const,
          orden_activa_id: newOrd.id,
          mesero_actual: newOrd.mesero_nombre || params.cajeroNombre,
          estado_manual: null,
          motivo_estado: null,
          estado_manual_por: null,
          estado_manual_at: null,
          orden_activa: newOrd,
        }
      : m
  );

  return { ordenes, mesas, orden: newOrd };
}

export function applyOptimisticManualTableState(params: {
  mesas: PosMesa[];
  mesaId?: string;
  mesaNumero?: number;
  estadoManual: EstadoManualMesa | null;
  motivo?: string | null;
  usuarioNombre: string;
  meseroNombre?: string | null;
}): PosMesa[] {
  const nowIso = new Date().toISOString();
  const cleanMotivo = (params.motivo || '').trim() || null;
  return params.mesas.map((m) => {
    const match =
      (params.mesaId && m.id === params.mesaId) ||
      (params.mesaNumero !== undefined && m.numero === params.mesaNumero);
    if (!match) return m;
    if (!params.estadoManual) {
      return {
        ...m,
        estado_manual: null,
        motivo_estado: null,
        estado_manual_por: null,
        estado_manual_at: null,
        ...(m.orden_activa_id ? {} : { estado: 'LIBRE' as const, mesero_actual: null, abierta_at: null }),
      };
    }
    return {
      ...m,
      estado_manual: params.estadoManual,
      motivo_estado: cleanMotivo,
      estado_manual_por: params.usuarioNombre,
      estado_manual_at: nowIso,
      mesero_actual: params.meseroNombre || m.mesero_actual || null,
    };
  });
}

export function appendOptimisticItemToOrder(
  ordenes: PosOrden[],
  ordenId: string,
  item: Omit<PosOrdenItem, 'id' | 'orden_id' | 'subtotal' | 'estado_comanda'> & {
    id?: string;
    componentes_compuesto?: ComponenteCompuestoElegido[] | null;
  }
): { ordenes: PosOrden[]; item: PosOrdenItem } {
  const itemId = item.id || generatePosUuid();
  const fullItem: PosOrdenItem = {
    ...item,
    id: itemId,
    orden_id: ordenId,
    subtotal: Math.round(Number(item.cantidad || 1) * Number(item.precio_unitario || 0)),
    estado_comanda: 'PENDIENTE',
  };
  const nextOrdenes = ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    return recalculateOrderTotals({
      ...o,
      items: [...(o.items || []), fullItem],
    });
  });
  return { ordenes: nextOrdenes, item: fullItem };
}

export function appendOrConsolidateOptimisticItem(
  ordenes: PosOrden[],
  ordenId: string,
  item: Omit<PosOrdenItem, 'id' | 'orden_id' | 'subtotal' | 'estado_comanda'> & {
    id?: string;
    componentes_compuesto?: ComponenteCompuestoElegido[] | null;
  }
): { ordenes: PosOrden[]; item: PosOrdenItem; consolidated: boolean } {
  const itemId = item.id || generatePosUuid();
  const fullItem: PosOrdenItem = {
    ...item,
    id: itemId,
    orden_id: ordenId,
    subtotal: Math.round(Number(item.cantidad || 1) * Number(item.precio_unitario || 0)),
    estado_comanda: 'PENDIENTE',
  };

  let consolidated = false;
  let resultingItem = fullItem;

  const nextOrdenes = ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const existingItems = o.items || [];
    const matchIdx = existingItems.findIndex((ex) => canConsolidatePendingItems(ex, fullItem));
    if (matchIdx >= 0) {
      consolidated = true;
      const existing = existingItems[matchIdx];
      const nextCantidad = Number(existing.cantidad || 1) + Number(fullItem.cantidad || 1);
      const nextSub = Math.round(nextCantidad * Number(existing.precio_unitario || 0));
      const tarifa = Number(existing.tarifa_impuesto ?? 0);
      const nextImp = tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;
      const updatedExisting: PosOrdenItem = {
        ...existing,
        cantidad: nextCantidad,
        subtotal: nextSub,
        impuesto_valor: nextImp,
      };
      resultingItem = updatedExisting;
      const nextItems = existingItems.map((ex, idx) => (idx === matchIdx ? updatedExisting : ex));
      return recalculateOrderTotals({
        ...o,
        items: nextItems,
      });
    }
    return recalculateOrderTotals({
      ...o,
      items: [...existingItems, fullItem],
    });
  });

  return { ordenes: nextOrdenes, item: resultingItem, consolidated };
}

export interface OptimisticGroupItemPatch {
  group_instance_id?: string;
  producto_id: string | null;
  codigo_producto?: string | null;
  nombre_producto: string;
  cantidad?: number;
  precio_unitario: number;
  tarifa_impuesto?: number;
  notas_comanda?: string | null;
  componentes_compuesto: ComponenteCompuestoElegido[];
}

export function updateOptimisticGroupItemInOrder(
  ordenes: PosOrden[],
  ordenId: string,
  itemId: string,
  patch: OptimisticGroupItemPatch
): PosOrden[] {
  return ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const nextItems = (o.items || []).map((it) => {
      if (it.estado_comanda !== 'PENDIENTE') return it;
      const matchesId = Boolean(itemId) && it.id === itemId;
      const matchesInstance =
        Boolean(patch.group_instance_id) &&
        deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === patch.group_instance_id;
      if (!matchesId && !matchesInstance) return it;

      const nextCant =
        patch.cantidad !== undefined ? Math.max(1, Number(patch.cantidad || 1)) : Number(it.cantidad || 1);
      const nextPrice = Math.max(0, Number(patch.precio_unitario ?? it.precio_unitario ?? 0));
      const nextSub = Math.round(nextCant * nextPrice);
      const tarifa = Number(patch.tarifa_impuesto ?? it.tarifa_impuesto ?? 0);
      const nextImp = tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;
      return {
        ...it,
        producto_id: patch.producto_id,
        codigo_producto: patch.codigo_producto ?? it.codigo_producto,
        nombre_producto: patch.nombre_producto,
        cantidad: nextCant,
        precio_unitario: nextPrice,
        subtotal: nextSub,
        impuesto_valor: nextImp,
        ...(patch.tarifa_impuesto !== undefined ? { tarifa_impuesto: patch.tarifa_impuesto } : {}),
        ...(patch.notas_comanda !== undefined ? { notas_comanda: patch.notas_comanda } : {}),
        componentes_compuesto: patch.componentes_compuesto,
      };
    });
    return recalculateOrderTotals({ ...o, items: nextItems });
  });
}

export function consolidateUpdatedGroupItemInOrder(
  ordenes: PosOrden[],
  ordenId: string,
  updatedItemId: string,
  groupInstanceId?: string
): {
  ordenes: PosOrden[];
  consolidatedIntoItem: PosOrdenItem | null;
  removedItemId: string | null;
} {
  let consolidatedIntoItem: PosOrdenItem | null = null;
  let removedItemId: string | null = null;

  const nextOrdenes = ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const items = o.items || [];
    const updatedIdx = items.findIndex(
      (it) =>
        it.estado_comanda === 'PENDIENTE' &&
        ((Boolean(updatedItemId) && it.id === updatedItemId) ||
          (Boolean(groupInstanceId) &&
            deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === groupInstanceId))
    );
    if (updatedIdx < 0) return o;
    const updatedItem = items[updatedIdx];
    const parsedUpdated = deserializeGroupInstanceFromItem(updatedItem);
    if (!parsedUpdated || parsedUpdated.meta.status !== 'COMPLETO') return o;

    const matchIdx = items.findIndex(
      (ex, idx) => idx !== updatedIdx && canConsolidatePendingItems(ex, updatedItem)
    );
    if (matchIdx < 0) return o;

    const target = items[matchIdx];
    const nextCant = Number(target.cantidad || 1) + Number(updatedItem.cantidad || 1);
    const nextSub = Math.round(nextCant * Number(target.precio_unitario || 0));
    const tarifa = Number(target.tarifa_impuesto ?? 0);
    const nextImp = tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;

    const mergedTarget: PosOrdenItem = {
      ...target,
      cantidad: nextCant,
      subtotal: nextSub,
      impuesto_valor: nextImp,
    };
    consolidatedIntoItem = mergedTarget;
    removedItemId = updatedItem.id;

    const nextItems = items
      .filter((_, idx) => idx !== updatedIdx)
      .map((it) => (it.id === target.id ? mergedTarget : it));
    return recalculateOrderTotals({ ...o, items: nextItems });
  });

  return { ordenes: nextOrdenes, consolidatedIntoItem, removedItemId };
}

export function updateOptimisticItemQtyOrPrice(
  ordenes: PosOrden[],
  ordenId: string,
  itemId: string,
  cantidad: number,
  precioUnitario?: number,
  notasComanda?: string
): PosOrden[] {
  return ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const nextItems = (o.items || []).map((it) => {
      if (it.id !== itemId) return it;
      const nextPrice = precioUnitario !== undefined ? precioUnitario : Number(it.precio_unitario || 0);
      const nextCant = Math.max(0.01, Number(cantidad || 1));
      const nextSub = Math.round(nextCant * nextPrice);
      const tarifa = Number(it.tarifa_impuesto ?? 0);
      const nextImp = tarifa > 0 ? Math.max(0, nextSub - Math.round(nextSub / (1 + tarifa / 100))) : 0;
      return {
        ...it,
        cantidad: nextCant,
        precio_unitario: nextPrice,
        subtotal: nextSub,
        impuesto_valor: nextImp,
        ...(notasComanda !== undefined ? { notas_comanda: notasComanda } : {}),
      };
    });
    return recalculateOrderTotals({ ...o, items: nextItems });
  });
}

export function sanitizeOrderGeneralNote(raw: string | null | undefined, maxLen = 280): string | null {
  const cleaned = stripSplitParentTag(raw)
    .replace(/\r\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() || null : cleaned;
}

export function updateOptimisticOrderNote(
  ordenes: PosOrden[],
  ordenId: string,
  observaciones: string | null | undefined
): PosOrden[] {
  const nextObs = sanitizeOrderGeneralNote(observaciones);
  return ordenes.map((o) => (o.id === ordenId ? { ...o, observaciones: nextObs } : o));
}

export function removeOptimisticPendingItem(
  ordenes: PosOrden[],
  ordenId: string,
  itemId: string
): PosOrden[] {
  return ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const nextItems = (o.items || []).filter((it) => it.id !== itemId);
    return recalculateOrderTotals({ ...o, items: nextItems });
  });
}

export function moveOrChangeOptimisticOrderChannel(params: {
  ordenes: PosOrden[];
  mesas: PosMesa[];
  ordenId: string;
  canalVenta: 'SALON_MESA' | 'DOMICILIO' | 'MOSTRADOR_LLEVAR';
  mesaNumero?: number | null;
  clienteNombre?: string | null;
  clienteTelefono?: string | null;
  clienteDireccion?: string | null;
  costoDomicilio?: number;
  domiciliarioNombre?: string | null;
  cajeroNombre?: string;
}): { ordenes: PosOrden[]; mesas: PosMesa[] } {
  const targetOrd = params.ordenes.find((o) => o.id === params.ordenId);
  if (!targetOrd) return { ordenes: params.ordenes, mesas: params.mesas };

  const updatedOrd: PosOrden = recalculateOrderTotals({
    ...targetOrd,
    canal_venta: params.canalVenta,
    mesa_numero: params.canalVenta === 'SALON_MESA' ? (params.mesaNumero ?? null) : null,
    mesas_unidas:
      params.canalVenta === 'SALON_MESA' && params.mesaNumero ? [params.mesaNumero] : [],
    costo_domicilio:
      params.canalVenta === 'DOMICILIO' ? Number(params.costoDomicilio ?? targetOrd.costo_domicilio ?? 0) : 0,
    estado_domicilio:
      params.canalVenta === 'DOMICILIO' ? targetOrd.estado_domicilio || 'RECIBIDO' : null,
    domiciliario_nombre:
      params.canalVenta === 'DOMICILIO'
        ? (params.domiciliarioNombre ?? targetOrd.domiciliario_nombre ?? null)
        : null,
    ...(params.clienteNombre !== undefined ? { cliente_nombre: params.clienteNombre } : {}),
    ...(params.clienteTelefono !== undefined ? { cliente_telefono: params.clienteTelefono } : {}),
    ...(params.clienteDireccion !== undefined ? { cliente_direccion: params.clienteDireccion } : {}),
  });

  const nextOrdenes = params.ordenes.map((o) => (o.id === params.ordenId ? updatedOrd : o));
  const nextMesas = params.mesas.map((m) => {
    const wasBoundToThisOrder =
      m.orden_activa_id === params.ordenId ||
      (targetOrd.mesa_numero && m.numero === targetOrd.mesa_numero) ||
      (Array.isArray(targetOrd.mesas_unidas) && targetOrd.mesas_unidas.includes(m.numero));

    if (params.canalVenta === 'SALON_MESA' && params.mesaNumero && m.numero === params.mesaNumero) {
      return {
        ...m,
        estado: updatedOrd.estado === 'PRECUENTA' ? ('PRECUENTA_IMPRESA' as const) : ('OCUPADA' as const),
        orden_activa_id: params.ordenId,
        mesero_actual: updatedOrd.mesero_nombre || params.cajeroNombre || m.mesero_actual,
        orden_activa: updatedOrd,
      };
    }
    if (wasBoundToThisOrder) {
      return {
        ...m,
        estado: 'LIBRE' as const,
        orden_activa_id: null,
        mesero_actual: null,
        orden_activa: null,
      };
    }
    return m;
  });

  return { ordenes: nextOrdenes, mesas: nextMesas };
}

export function mergeOptimisticOrders(params: {
  ordenes: PosOrden[];
  mesas: PosMesa[];
  ordenOrigenId: string;
  ordenDestinoId: string;
}): { ordenes: PosOrden[]; mesas: PosMesa[] } {
  const orig = params.ordenes.find((o) => o.id === params.ordenOrigenId);
  const dest = params.ordenes.find((o) => o.id === params.ordenDestinoId);
  if (!orig || !dest || orig.id === dest.id) {
    return { ordenes: params.ordenes, mesas: params.mesas };
  }

  const movedItems = (orig.items || [])
    .filter((it) => it.estado_comanda !== 'ANULADO')
    .map((it) => ({ ...it, orden_id: dest.id }));

  const nextOrdenes = params.ordenes
    .filter((o) => o.id !== orig.id)
    .map((o) =>
      o.id === dest.id
        ? recalculateOrderTotals({
            ...o,
            items: [...(o.items || []), ...movedItems],
          })
        : o
    );

  const nextMesas = params.mesas.map((m) =>
    m.orden_activa_id === orig.id || (orig.mesa_numero && m.numero === orig.mesa_numero)
      ? { ...m, estado: 'LIBRE' as const, orden_activa_id: null, mesero_actual: null, orden_activa: null }
      : m
  );

  return { ordenes: nextOrdenes, mesas: nextMesas };
}

export function markOptimisticOrderCommanded(
  ordenes: PosOrden[],
  ordenId: string,
  notaGeneral = ''
): PosOrden[] {
  const nowIso = new Date().toISOString();
  const cleanNota = notaGeneral.trim();
  return ordenes.map((o) => {
    if (o.id !== ordenId) return o;
    const nextItems: PosOrdenItem[] = (o.items || []).map((it) => {
      if (it.estado_comanda !== 'PENDIENTE') return it;
      const mergedNota = cleanNota
        ? it.notas_comanda
          ? `${it.notas_comanda} · ${cleanNota}`
          : cleanNota
        : it.notas_comanda;
      return {
        ...it,
        estado_comanda: 'COMANDADO',
        estado_kds: 'NUEVO',
        comandado_at: nowIso,
        notas_comanda: mergedNota,
      };
    });
    return {
      ...o,
      estado_cocina: 'NUEVO',
      cocina_updated_at: nowIso,
      estado_domicilio:
        o.canal_venta === 'DOMICILIO' && o.estado_domicilio === 'RECIBIDO'
          ? 'EN_COCINA'
          : o.estado_domicilio,
      items: nextItems,
    };
  });
}

export function markOptimisticOrderPrecuenta(
  ordenes: PosOrden[],
  mesas: PosMesa[],
  ordenId: string
): { ordenes: PosOrden[]; mesas: PosMesa[] } {
  const nextOrdenes = ordenes.map((o) =>
    o.id === ordenId
      ? {
          ...o,
          estado: 'PRECUENTA' as const,
          precuenta_impresa_veces: Number(o.precuenta_impresa_veces || 0) + 1,
        }
      : o
  );
  const nextMesas = mesas.map((m) =>
    m.orden_activa_id === ordenId
      ? { ...m, estado: 'PRECUENTA_IMPRESA' as const }
      : m
  );
  return { ordenes: nextOrdenes, mesas: nextMesas };
}

export function cancelOptimisticUncommandedOrder(
  ordenes: PosOrden[],
  mesas: PosMesa[],
  ordenId: string
): { ordenes: PosOrden[]; mesas: PosMesa[] } {
  const target = ordenes.find((o) => o.id === ordenId);
  const nextOrdenes = ordenes.filter((o) => o.id !== ordenId);
  const nextMesas = mesas.map((m) => {
    const matches =
      m.orden_activa_id === ordenId ||
      (target?.mesa_numero && m.numero === target.mesa_numero) ||
      (Array.isArray(target?.mesas_unidas) && target.mesas_unidas.includes(m.numero));
    if (!matches) return m;
    return {
      ...m,
      estado: 'LIBRE' as const,
      orden_activa_id: null,
      mesero_actual: null,
      orden_activa: null,
    };
  });
  return { ordenes: nextOrdenes, mesas: nextMesas };
}

/**
 * Fusiona un snapshot proveniente del servidor sin pisar órdenes locales que aún tienen
 * mutaciones optimistas en vuelo (inFlightOrderIds).
 */
export function mergeServerSnapshotRespectingInFlight(
  localOrders: PosOrden[],
  serverOrders: PosOrden[],
  inFlightOrderIds: ReadonlySet<string>
): PosOrden[] {
  if (inFlightOrderIds.size === 0) return serverOrders;
  const localById = new Map<string, PosOrden>();
  for (const lo of localOrders) {
    localById.set(lo.id, lo);
  }
  const merged: PosOrden[] = [];
  const seen = new Set<string>();

  for (const so of serverOrders) {
    seen.add(so.id);
    if (inFlightOrderIds.has(so.id) && localById.has(so.id)) {
      merged.push(localById.get(so.id)!);
    } else {
      merged.push(so);
    }
  }

  for (const lo of localOrders) {
    if (!seen.has(lo.id) && inFlightOrderIds.has(lo.id)) {
      merged.push(lo);
    }
  }

  return merged;
}

export const DEFAULT_DELETED_ITEM_TOMBSTONE_TTL_MS = 15_000;

export interface DeletedItemTombstone {
  ordenId: string;
  itemId: string;
  mappedServerItemId?: string | null;
  groupInstanceId?: string | null;
  deletedAtMs: number;
  expiresAtMs: number;
}

function getItemGroupInstanceId(item: PosOrdenItem): string | null {
  try {
    return deserializeGroupInstanceFromItem(item)?.meta.group_instance_id ?? null;
  } catch {
    return null;
  }
}

export function doesItemMatchTombstone(
  item: PosOrdenItem,
  tombstone: DeletedItemTombstone
): boolean {
  if (tombstone.itemId && item.id === tombstone.itemId) return true;
  if (tombstone.mappedServerItemId && item.id === tombstone.mappedServerItemId) return true;
  if (tombstone.groupInstanceId) {
    const itemGroupId = getItemGroupInstanceId(item);
    if (itemGroupId && itemGroupId === tombstone.groupInstanceId) return true;
  }
  return false;
}

export function registerDeletedItemTombstone(
  map: Map<string, DeletedItemTombstone>,
  params: {
    ordenId: string;
    itemId: string;
    mappedServerItemId?: string | null;
    groupInstanceId?: string | null;
    nowMs?: number;
    ttlMs?: number;
  }
): DeletedItemTombstone {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? DEFAULT_DELETED_ITEM_TOMBSTONE_TTL_MS;
  const tombstone: DeletedItemTombstone = {
    ordenId: params.ordenId,
    itemId: params.itemId,
    mappedServerItemId: params.mappedServerItemId ?? null,
    groupInstanceId: params.groupInstanceId ?? null,
    deletedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };
  if (params.itemId) {
    map.set(params.itemId, tombstone);
  }
  return tombstone;
}

export function rollbackDeletedItemTombstone(
  map: Map<string, DeletedItemTombstone>,
  itemId: string
): boolean {
  if (!itemId) return false;
  let removed = map.delete(itemId);
  for (const [key, t] of Array.from(map.entries())) {
    if (t.itemId === itemId || t.mappedServerItemId === itemId) {
      map.delete(key);
      removed = true;
    }
  }
  return removed;
}

/**
 * Reconcilia el snapshot de órdenes del servidor protegiendo contra:
 * 1) Mutaciones aún en vuelo (`inFlightOrderIds`).
 * 2) Fotos viejas (`GET` iniciado antes de un borrado o delay LAN->Cloud) mediante tombstones
 *    con coincidencia por `itemId`, `mappedServerItemId` y `groupInstanceId` (`__GROUP_META__`).
 * 3) Recalcula `subtotal_bruto`, `impoconsumo` y `gran_total` cuando filtra ítems bajo tombstone.
 */
export function reconcileServerOrdersWithTombstonesAndInFlight(params: {
  localOrders: PosOrden[];
  serverOrders: PosOrden[];
  inFlightOrderIds: ReadonlySet<string>;
  tombstones: Map<string, DeletedItemTombstone>;
  fetchStartedAtMs: number;
  lastLocalMutationAtMs: number;
  nowMs?: number;
}): PosOrden[] {
  const {
    localOrders,
    serverOrders,
    inFlightOrderIds,
    tombstones,
    fetchStartedAtMs,
    lastLocalMutationAtMs,
  } = params;
  const nowMs = params.nowMs ?? Date.now();

  // 1) Purgar tombstones expirados
  for (const [key, t] of Array.from(tombstones.entries())) {
    if (nowMs > t.expiresAtMs) {
      tombstones.delete(key);
    }
  }

  if (inFlightOrderIds.size === 0 && tombstones.size === 0) {
    return serverOrders;
  }

  const localById = new Map<string, PosOrden>();
  for (const lo of localOrders) {
    localById.set(lo.id, lo);
  }

  const merged: PosOrden[] = [];
  const seen = new Set<string>();

  for (const so of serverOrders) {
    seen.add(so.id);
    // 2) Órdenes con mutaciones en vuelo conservan su copia optimista local
    if (inFlightOrderIds.has(so.id) && localById.has(so.id)) {
      merged.push(localById.get(so.id)!);
      continue;
    }

    // 3) Filtrar ítems con tombstone activo para esta orden
    const orderTombstoneEntries = Array.from(tombstones.entries()).filter(
      ([, t]) => t.ordenId === so.id
    );
    if (orderTombstoneEntries.length === 0) {
      merged.push(so);
      continue;
    }

    const serverItems = so.items || [];
    const activeTombstones: DeletedItemTombstone[] = [];
    const isStaleFetch = fetchStartedAtMs < lastLocalMutationAtMs;

    for (const [key, t] of orderTombstoneEntries) {
      const matchingItems = serverItems.filter((it) => doesItemMatchTombstone(it, t));
      const allGoneOrAnulado =
        matchingItems.length === 0 ||
        matchingItems.every((it) => it.estado_comanda === 'ANULADO');

      if (allGoneOrAnulado && fetchStartedAtMs > t.deletedAtMs && !isStaleFetch) {
        tombstones.delete(key);
      } else {
        activeTombstones.push(t);
      }
    }

    if (activeTombstones.length === 0) {
      merged.push(so);
      continue;
    }

    let didFilter = false;
    const filteredItems = serverItems.filter((it) => {
      if (it.estado_comanda === 'ANULADO') return true;
      const blocked = activeTombstones.some((t) => doesItemMatchTombstone(it, t));
      if (blocked) {
        didFilter = true;
        return false;
      }
      return true;
    });

    if (didFilter) {
      merged.push(recalculateOrderTotals({ ...so, items: filteredItems }));
    } else {
      merged.push(so);
    }
  }

  for (const lo of localOrders) {
    if (!seen.has(lo.id) && inFlightOrderIds.has(lo.id)) {
      merged.push(lo);
    }
  }

  return merged;
}

/**
 * Regla estricta Push-Before-Pull (WP-OFF-02):
 * En Caja Principal, jamás aplicar el snapshot crudo de la nube sobre React
 * mientras existan mutaciones pendientes en LanStore o en offlineQueue.
 */
export function shouldBlockCloudPayloadForPendingOutbox(params: {
  rolTerminal: string;
  pendingLanCount: number;
  offlineQueueLength: number;
  lanPendingOpsLength: number;
}): boolean {
  if (params.offlineQueueLength > 0) return true;
  if (params.rolTerminal !== 'PRINCIPAL') return false;
  return params.pendingLanCount > 0 || params.lanPendingOpsLength > 0;
}

/**
 * Evita rebote visual en ráfagas de clics rápidos durante fallback LAN.
 * Solo se debe leer y reconciliar `lanGetState` cuando no hay otras mutaciones en vuelo.
 */
export function shouldReconcileLanStateAfterMutation(inFlightMutations: number): boolean {
  return inFlightMutations <= 1;
}

/**
 * Construye el snapshot a persistir en `localStorage['eliana_pos_snapshot_v1']`
 * usando siempre las órdenes ya reconciliadas (con tombstones e in-flight respetados).
 */
export function buildSnapshotPayloadWithReconciledOrders(
  rawPayload: Record<string, unknown>,
  reconciledOrders: PosOrden[]
): Record<string, unknown> {
  return {
    ...rawPayload,
    ordenes: reconciledOrders,
  };
}

/**
 * Si existen operaciones pendientes en `offlineQueue` (fallback extremo),
 * no permitir que un snapshot viejo en `localStorage` borre órdenes locales en React.
 */
export function shouldPreserveLocalOrdersOverStaleSnapshot(params: {
  offlineQueueLength: number;
  localOrdersCount: number;
}): boolean {
  return params.offlineQueueLength > 0 && params.localOrdersCount > 0;
}

export const POS_SNAPSHOT_PRESERVED_ARRAY_KEYS = [
  'productos',
  'clientes',
  'operarios',
  'categorias',
  'zonas',
  'creditosClientes',
  'insumos',
  'subcategoriasPos',
  'categoriasContables',
  'conceptosGastoRecientes',
  'categoriasGastoRecientes',
] as const;

/**
 * Fusiona un snapshot entrante (p. ej. `scope=live`) sobre `eliana_pos_snapshot_v1`
 * preservando intactos los catálogos maestros cuando el payload nuevo no los incluye.
 */
export function mergePosSnapshotPreservingCatalogs(
  prevSnap: Record<string, unknown> | null | undefined,
  incomingData: Record<string, unknown>
): Record<string, unknown> {
  const base = prevSnap && typeof prevSnap === 'object' ? prevSnap : {};
  const merged: Record<string, unknown> = {
    ...base,
    ...incomingData,
  };

  for (const key of POS_SNAPSHOT_PRESERVED_ARRAY_KEYS) {
    if (!Array.isArray(incomingData[key]) && Array.isArray(base[key])) {
      merged[key] = base[key];
    }
  }

  const incomingEmpresa = incomingData.empresaConfig;
  const prevEmpresa = base.empresaConfig;
  if (
    (!incomingEmpresa || typeof incomingEmpresa !== 'object' || Array.isArray(incomingEmpresa)) &&
    prevEmpresa &&
    typeof prevEmpresa === 'object' &&
    !Array.isArray(prevEmpresa)
  ) {
    merged.empresaConfig = prevEmpresa;
  }

  return merged;
}

/**
 * Guardia anti-race para `applyPosPayload` / `fetchPosState`:
 * - Si llegó una respuesta con `fetchSeq < latestAppliedSeq`, se descarta completa (`skipAll`).
 * - Si un `GET scope=live` se inició antes de `lastMutationAtMs`, omite los campos financieros
 *   de turno/caja para no pisar mutaciones recientes (p. ej. salida `F8` o apertura de turno)
 *   y recomienda disparar un refresh limpio post-mutación.
 */
export function shouldSkipStaleCashPayload(params: {
  scope: 'live' | 'full' | 'lan';
  fetchSeq: number;
  latestAppliedSeq: number;
  fetchStartedAtMs: number;
  lastMutationAtMs: number;
}): {
  skipAll: boolean;
  skipCashFields: boolean;
  scheduleFollowUpRefresh: boolean;
} {
  if (params.fetchSeq > 0 && params.fetchSeq < params.latestAppliedSeq) {
    return {
      skipAll: true,
      skipCashFields: true,
      scheduleFollowUpRefresh: false,
    };
  }
  if (
    params.scope === 'live' &&
    params.lastMutationAtMs > 0 &&
    params.fetchStartedAtMs < params.lastMutationAtMs
  ) {
    return {
      skipAll: false,
      skipCashFields: true,
      scheduleFollowUpRefresh: true,
    };
  }
  return {
    skipAll: false,
    skipCashFields: false,
    scheduleFollowUpRefresh: false,
  };
}

const SAFE_CLOUD_CATALOG_KEYS = [
  'productos',
  'categorias',
  'zonas',
  'operarios',
  'clientes',
  'cajasCatalogo',
  'dispositivos',
  'insumos',
  'subcategoriasPos',
  'categoriasContables',
  'conceptosGastoRecientes',
  'categoriasGastoRecientes',
  'catalogVersion',
  'empresaConfig',
] as const;

/**
 * Construye un payload seguro desde la nube cuando `mustBlockCloud === true`:
 * - Hidrata catálogos maestros (incl. productos, menú del día, categorías, zonas, operarios).
 * - Reconcilia `mesas` proyectando como ocupadas aquellas con orden local ABIERTA/PRECUENTA.
 * - Fuerza `ordenes: undefined` para jamás sobrescribir órdenes activas locales.
 * - Si `preserveLocalCashSession === true`, omite campos de sesión/arqueo local.
 */
export function buildSafeCloudCatalogAndTablesPayload(params: {
  cloudData: Record<string, unknown>;
  currentOrders: PosOrden[];
  preserveLocalCashSession: boolean;
}): Record<string, unknown> {
  const { cloudData, currentOrders, preserveLocalCashSession } = params;
  const source = cloudData && typeof cloudData === 'object' ? cloudData : {};
  const result: Record<string, unknown> = preserveLocalCashSession ? {} : { ...source };

  for (const key of SAFE_CLOUD_CATALOG_KEYS) {
    if (key in source && source[key] !== undefined) {
      result[key] = source[key];
    }
  }

  if (Array.isArray(source.mesas)) {
    const activeOrdersByMesa = new Map<number, PosOrden>();
    for (const ord of Array.isArray(currentOrders) ? currentOrders : []) {
      if (!ord || (ord.estado !== 'ABIERTA' && ord.estado !== 'PRECUENTA')) continue;
      if (typeof ord.mesa_numero === 'number' && ord.mesa_numero > 0) {
        activeOrdersByMesa.set(ord.mesa_numero, ord);
      }
      if (Array.isArray(ord.mesas_unidas)) {
        for (const num of ord.mesas_unidas) {
          if (typeof num === 'number' && num > 0) {
            activeOrdersByMesa.set(num, ord);
          }
        }
      }
    }

    result.mesas = (source.mesas as PosMesa[]).map((mesa) => {
      if (!mesa || typeof mesa !== 'object') return mesa;
      const activeOrd = activeOrdersByMesa.get(mesa.numero);
      if (!activeOrd) return mesa;
      return {
        ...mesa,
        estado: activeOrd.estado === 'PRECUENTA' ? ('PRECUENTA_IMPRESA' as const) : ('OCUPADA' as const),
        orden_activa_id: activeOrd.id,
        mesero_actual: activeOrd.mesero_nombre || mesa.mesero_actual || null,
        estado_manual: null,
        motivo_estado: null,
        estado_manual_por: null,
        estado_manual_at: null,
        orden_activa: activeOrd,
      };
    });
  }

  result.ordenes = undefined;
  return result;
}

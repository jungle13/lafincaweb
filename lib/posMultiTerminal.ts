/**
 * Reglas de negocio, permisos por rol de terminal y candado anti-doble-cobro
 * para operación Multi-Caja + Comanderos de Salón en ELIANA POS.
 */

export const COMANDERO_FORBIDDEN_ACTIONS = new Set([
  'FACTURAR_ORDEN',
  'FACTURAR_SUBCUENTA_ORDEN',
  'REGISTRAR_PAGO_PARCIAL',
  'ELIMINAR_PAGO_PARCIAL',
  'MOVIMIENTO_EFECTIVO_CAJA',
  'ABRIR_TURNO_CAJA',
  'CIERRE_PARCIAL_TURNO',
  'CIERRE_TOTAL_CAJA',
  'DEVOLVER_ITEM_FACTURADO',
  'DEVOLVER_TICKET_COMPLETO',
  'REGISTRAR_APERTURA_CAJON_SIN_VENTA',
  'ABONAR_CREDITO_CLIENTE',
  'REVERSAR_ABONO_CREDITO',
  'BLOQUEAR_ORDEN_COBRO',
  'GUARDAR_OPCIONES_MENU_DIA',
  'GUARDAR_GRUPO_CONFIGURABLE',
  'CONVERTIR_O_REVERTIR_GRUPO',
  'ASIGNAR_MESERO_ORDEN',
  'CREAR_CLIENTE_POS',
  'ACTUALIZAR_CLIENTE_POS',
  'ELIMINAR_CLIENTE_POS',
  'CREAR_INSUMO_RAPIDO_POS',
]);

export type ComanderoTableStatusFilter = 'TODAS' | 'ASIGNADAS_A_MI' | 'OCUPADAS' | 'LIBRES';

export const COMANDERO_TABLE_FILTERS: ReadonlyArray<{ id: ComanderoTableStatusFilter; label: string }> = [
  { id: 'TODAS', label: 'TODAS' },
  { id: 'ASIGNADAS_A_MI', label: 'ASIGNADAS A MÍ' },
  { id: 'OCUPADAS', label: 'OCUPADAS' },
  { id: 'LIBRES', label: 'LIBRES' },
];

export const COMANDERO_OWNED_MUTATION_ACTIONS = new Set([
  'ABRIR_O_AGREGAR_ORDEN',
  'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
  'ACTUALIZAR_ITEM_GRUPO_ORDEN',
  'ACTUALIZAR_NOTA_ITEM',
  'ACTUALIZAR_NOTA_ORDEN',
  'ANULAR_ITEM_ORDEN',
  'ELIMINAR_ITEM_PENDIENTE',
  'ACTUALIZAR_CANTIDAD',
  'ENVIAR_COMANDA',
  'ANULAR_ORDEN_COMPLETA',
  'APLICAR_RECARGO_MENU_DIA',
  'CAMBIAR_CANAL_ORDEN',
  'UNIR_MESAS',
  'UNIR_MESA_CONTIGUA',
  'SEPARAR_MESA_CONTIGUA',
  'ASIGNAR_CLIENTE_ORDEN',
  'ACTUALIZAR_DATOS_DOMICILIO',
]);

import { isTicketOwnedByWaiterStrict, normalizeOwnershipText } from './posTicketVisibility';

function normalizePersonKey(name?: string | null): string {
  return normalizeOwnershipText(name);
}

/**
 * Delegado a `isTicketOwnedByWaiterStrict`:
 * - Se elimina el bypass automático de `isAdmin` en listas de Comandera.
 * - Se elimina la apropiación de tickets sin dueño (`!owner`).
 * Se conserva el parámetro `isAdmin` solo por compatibilidad de firma TypeScript.
 */
export function isOrderOwnedByWaiter(
  orden: {
    id?: string;
    estado?: string | null;
    canal_venta?: string | null;
    mesero_id?: string | null;
    mesero_nombre?: string | null;
    cajero_nombre?: string | null;
    creado_por_usuario?: string | null;
  } | null | undefined,
  waiterName: string | null | undefined,
  _isAdmin: boolean = false
): boolean {
  if (!orden) return false;
  const cleanName = String(waiterName || '').trim();
  if (!cleanName) return false;
  return isTicketOwnedByWaiterStrict(
    {
      id: orden.id || '__compat__',
      estado: orden.estado,
      canal_venta: orden.canal_venta,
      mesero_id: orden.mesero_id,
      mesero_nombre: orden.mesero_nombre,
      creado_por_usuario: orden.creado_por_usuario,
      cajero_nombre: orden.cajero_nombre,
    },
    { nombre: cleanName }
  );
}

export function isMesaOwnedByWaiter(
  mesa: { estado?: string | null; mesero_actual?: string | null; orden_activa_id?: string | null },
  ordenActiva: { mesero_nombre?: string | null; creado_por_usuario?: string | null } | null | undefined,
  waiterName: string | null | undefined
): boolean {
  if (!mesa || mesa.estado === 'LIBRE') return false;
  const actor = normalizePersonKey(waiterName);
  if (!actor) return false;
  const owner =
    normalizePersonKey(ordenActiva?.mesero_nombre) ||
    normalizePersonKey(ordenActiva?.creado_por_usuario) ||
    normalizePersonKey(mesa.mesero_actual);
  if (!owner) return false;
  return owner === actor;
}

export function filterComanderoTables<
  T extends { estado?: string | null; mesero_actual?: string | null; orden_activa_id?: string | null }
>(
  mesas: ReadonlyArray<T>,
  statusFilter: ComanderoTableStatusFilter,
  waiterName: string | null | undefined,
  getOrderById: (id: string) => { mesero_nombre?: string | null; creado_por_usuario?: string | null } | null | undefined
): T[] {
  return mesas.filter((m) => {
    const ocupada = m.estado !== 'LIBRE';
    if (statusFilter === 'LIBRES') return !ocupada;
    if (statusFilter === 'OCUPADAS') return ocupada;
    if (statusFilter === 'ASIGNADAS_A_MI') {
      const ord = m.orden_activa_id ? getOrderById(m.orden_activa_id) : undefined;
      return isMesaOwnedByWaiter(m, ord, waiterName);
    }
    return true;
  });
}

export function filterOwnedOpenOrders<
  T extends { estado?: string | null; mesero_nombre?: string | null; cajero_nombre?: string | null; creado_por_usuario?: string | null }
>(
  ordenes: ReadonlyArray<T>,
  waiterName: string | null | undefined,
  isAdmin: boolean = false
): T[] {
  return ordenes.filter(
    (o) => (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') && isOrderOwnedByWaiter(o, waiterName, isAdmin)
  );
}

export function isComanderoActionAllowed(
  action: string,
  isComandero: boolean,
  itemEstadoComanda?: string | null
): { allowed: boolean; requiresSupervisor?: boolean; reason?: string } {
  if (!isComandero) {
    return { allowed: true };
  }
  if (COMANDERO_FORBIDDEN_ACTIONS.has(action)) {
    return {
      allowed: false,
      reason: `Acción "${action}" bloqueada: esta terminal es un Comandero de Salón sin manejo de dinero ni cobros.`,
    };
  }
  if (action === 'ANULAR_ORDEN_COMPLETA') {
    const hasCommanded = Boolean(itemEstadoComanda && itemEstadoComanda !== 'PENDIENTE');
    return { allowed: true, requiresSupervisor: hasCommanded };
  }
  if (action === 'ANULAR_ITEM_ORDEN' && itemEstadoComanda && itemEstadoComanda !== 'PENDIENTE') {
    return { allowed: true, requiresSupervisor: true };
  }
  if (action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN' && itemEstadoComanda && itemEstadoComanda !== 'PENDIENTE') {
    return {
      allowed: false,
      reason: 'Solo se pueden editar opciones de grupo en ítems PENDIENTE.',
    };
  }
  return { allowed: true };
}

export function evaluateCheckoutLock(
  orden: {
    estado?: string | null;
    bloqueada_cobro_por?: string | null;
    bloqueada_cobro_hasta?: string | null;
    bloqueada_cobro_hasta_ms?: number | null;
  },
  requestingCaja: string,
  nowMs: number = Date.now()
): { ok: boolean; code?: string; lockedBy?: string; error?: string } {
  if (orden.estado === 'FACTURADA') {
    return {
      ok: false,
      code: 'ALREADY_INVOICED',
      error: 'Esta cuenta ya fue facturada y cerrada.',
    };
  }
  const lockedBy = (orden.bloqueada_cobro_por || '').trim();
  const cleanReq = (requestingCaja || '').trim();
  if (lockedBy && lockedBy.toUpperCase() !== cleanReq.toUpperCase()) {
    const isoMs = orden.bloqueada_cobro_hasta ? new Date(orden.bloqueada_cobro_hasta).getTime() : 0;
    const rawMs = typeof orden.bloqueada_cobro_hasta_ms === 'number' ? orden.bloqueada_cobro_hasta_ms : 0;
    const untilMs = Math.max(Number.isFinite(isoMs) ? isoMs : 0, Number.isFinite(rawMs) ? rawMs : 0);
    if (untilMs > nowMs) {
      return {
        ok: false,
        code: 'ORDER_LOCKED_BY_OTHER_CAJA',
        lockedBy,
        error: `Esta cuenta está siendo cobrada en este momento en ${lockedBy}.`,
      };
    }
  }
  return { ok: true };
}

export function isLoopbackOrSelfLanHost(targetIpPort: string, selfLocalIp?: string): boolean {
  const clean = (targetIpPort || '')
    .trim()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .trim()
    .toLowerCase();
  if (!clean) return true;
  if (clean === '127.0.0.1' || clean === 'localhost' || clean === '0.0.0.0') return true;
  if (selfLocalIp && selfLocalIp !== '127.0.0.1' && clean === selfLocalIp.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function stripHostToIpv4Parts(raw: string | null | undefined): number[] | null {
  const clean = String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .trim()
    .replace(/\.$/, '');
  if (!clean) return null;
  const parts = clean.split('.');
  if (parts.length !== 4 && parts.length !== 3) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Compara los 3 primeros octetos IPv4 (/24) limpiando protocolo y puerto (ej. `:4545`).
 * Retorna `false` si cualquiera de las entradas no es una dirección IPv4 válida.
 */
export function isSameIpv4Subnet24(ipA: string, ipB: string): boolean {
  const partsA = stripHostToIpv4Parts(ipA);
  const partsB = stripHostToIpv4Parts(ipB);
  if (!partsA || !partsB || partsA.length !== 4 || partsB.length !== 4) return false;
  return partsA[0] === partsB[0] && partsA[1] === partsB[1] && partsA[2] === partsB[2];
}

/**
 * Extrae el prefijo de exactamente 3 octetos IPv4 (ej. `192.168.80.18:4545` -> `192.168.80`)
 * apto para `discoverPrimaryServerOnSubnet`. Retorna `null` si no es IPv4 válida.
 */
export function extractIpv4Subnet24Prefix(hostOrIp: string | null | undefined): string | null {
  const parts = stripHostToIpv4Parts(hostOrIp);
  if (!parts || parts.length < 3) return null;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

/**
 * Ordena las sesiones de caja priorizando la caja activa (comparación case-insensitive)
 * y luego por `numero_turno` descendente, evitando depender del literal `"PRINCIPAL"`.
 */
export function sortSesionesByActiveCaja<T extends { caja_nombre?: string | null; numero_turno?: number | null }>(
  sesiones: ReadonlyArray<T>,
  activeCajaNombre?: string | null
): T[] {
  const activeKey = String(activeCajaNombre || '').trim().toLowerCase();
  return [...sesiones].sort((a, b) => {
    const aIsCurrent =
      activeKey.length > 0 && String(a.caja_nombre || '').trim().toLowerCase() === activeKey ? 0 : 1;
    const bIsCurrent =
      activeKey.length > 0 && String(b.caja_nombre || '').trim().toLowerCase() === activeKey ? 0 : 1;
    if (aIsCurrent !== bIsCurrent) return aIsCurrent - bIsCurrent;
    return Number(b.numero_turno || 1) - Number(a.numero_turno || 1);
  });
}

import { sha256HexSafe } from './sha256Pure';

export async function hashWaiterPin(userId: string, pin: string): Promise<string> {
  const input = `pospin:${userId}:${pin.trim()}`;
  return sha256HexSafe(input);
}

export async function hashOperarioPassword(userId: string, password: string): Promise<string> {
  const input = `pospass:${userId}:${password.trim()}`;
  return sha256HexSafe(input);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GroupItemValidationEntry {
  resolvedProductoId?: string;
  resolvedCodigo?: string;
  resolvedNombre?: string;
  expectedPrice?: number;
  tarifaImpuesto?: number;
}

export interface GroupItemsServerValidationResult {
  ok: boolean;
  status?: number;
  error?: string;
  entries?: GroupItemValidationEntry[];
}

/**
 * Valida en servidor los precios de ítems compuestos / grupos de 3 niveles
 * contra `productos_venta`, `pos_producto_grupos` y `pos_producto_grupo_opciones`.
 * Rechaza precios adulterados (422) y exige que PRECIO_PLATO_BASE nunca sea menor a pv.precio_total.
 */
export async function validateGroupItemsServerPricing(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseClient: any,
  items: ReadonlyArray<Record<string, unknown>>,
  options?: { requireGroupMeta?: boolean }
): Promise<GroupItemsServerValidationResult> {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: true, entries: [] };
  }

  const productIds = new Set<string>();
  const optionIds = new Set<string>();

  for (const item of items) {
    const prodId = String(item.producto_id || '').trim();
    if (prodId && UUID_REGEX.test(prodId)) productIds.add(prodId);

    const comps = Array.isArray(item.componentes_compuesto)
      ? (item.componentes_compuesto as Array<Record<string, unknown>>)
      : [];
    for (const c of comps) {
      if (!c || typeof c !== 'object') continue;
      if (c.grupo === '__GROUP_META__') {
        const parentId = String(c.parent_producto_id || '').trim();
        if (parentId && UUID_REGEX.test(parentId)) productIds.add(parentId);
      } else {
        const opId = String(c.opcion_id || '').trim();
        if (opId && UUID_REGEX.test(opId)) optionIds.add(opId);
        const refId = String(c.producto_ref_id || '').trim();
        if (refId && UUID_REGEX.test(refId)) productIds.add(refId);
      }
    }
  }

  if (productIds.size === 0 && !options?.requireGroupMeta) {
    return { ok: true, entries: items.map(() => ({})) };
  }

  const prodMap = new Map<string, Record<string, unknown>>();
  if (productIds.size > 0) {
    const { data: prodsData, error: prodsErr } = await supabaseClient
      .from('productos_venta')
      .select('id, codigo, nombre, precio_total, tarifa_impoconsumo, es_compuesto, modo_precio, es_grupo_menu_dia')
      .in('id', Array.from(productIds));
    if (prodsErr) {
      return { ok: false, status: 500, error: prodsErr.message || 'Error consultando productos_venta' };
    }
    for (const p of prodsData || []) {
      prodMap.set(String(p.id), p as Record<string, unknown>);
    }
  }

  const optionMap = new Map<string, Record<string, unknown>>();
  const groupMap = new Map<string, Record<string, unknown>>();
  if (optionIds.size > 0) {
    const { data: optsData, error: optsErr } = await supabaseClient
      .from('pos_producto_grupo_opciones')
      .select('id, grupo_id, producto_ref_id, nombre, codigo_rapido, precio_adicional, disponible')
      .in('id', Array.from(optionIds));
    if (optsErr) {
      return { ok: false, status: 500, error: optsErr.message || 'Error consultando opciones de grupo' };
    }
    const grupoIds = new Set<string>();
    const extraRefIds = new Set<string>();
    for (const op of optsData || []) {
      optionMap.set(String(op.id), op as Record<string, unknown>);
      if (op.grupo_id) grupoIds.add(String(op.grupo_id));
      if (op.producto_ref_id && !prodMap.has(String(op.producto_ref_id))) {
        extraRefIds.add(String(op.producto_ref_id));
      }
    }
    if (grupoIds.size > 0) {
      const { data: grpsData } = await supabaseClient
        .from('pos_producto_grupos')
        .select('id, producto_id, nombre, orden, es_paso_precio_principal')
        .in('id', Array.from(grupoIds));
      for (const g of grpsData || []) {
        groupMap.set(String(g.id), g as Record<string, unknown>);
      }
    }
    if (extraRefIds.size > 0) {
      const { data: extraProds } = await supabaseClient
        .from('productos_venta')
        .select('id, codigo, nombre, precio_total, tarifa_impoconsumo')
        .in('id', Array.from(extraRefIds));
      for (const ep of extraProds || []) {
        prodMap.set(String(ep.id), ep as Record<string, unknown>);
      }
    }
  }

  const entries: GroupItemValidationEntry[] = [];

  for (const item of items) {
    const comps = Array.isArray(item.componentes_compuesto)
      ? (item.componentes_compuesto as Array<Record<string, unknown>>)
      : [];
    const meta = comps.find((c) => c && c.grupo === '__GROUP_META__');
    const submittedPrice = Math.round(Number(item.precio_unitario ?? -1));
    const itemProdId = String(item.producto_id || '').trim();
    const itemPv = itemProdId ? prodMap.get(itemProdId) : undefined;

    if (!meta) {
      if (options?.requireGroupMeta) {
        return {
          ok: false,
          status: 422,
          error: 'El ítem de grupo requiere metadatos __GROUP_META__ válidos.',
        };
      }
      // Validación para productos compuestos o con componentes sin __GROUP_META__
      if (itemPv && (Boolean(itemPv.es_compuesto) || comps.length > 0)) {
        const basePrice = Math.max(0, Math.round(Number(itemPv.precio_total ?? 0)));
        const modo = String(itemPv.modo_precio || 'PRECIO_PLATO_BASE');
        if (modo === 'PRECIO_PLATO_BASE' && submittedPrice < basePrice) {
          return {
            ok: false,
            status: 422,
            error: `Precio adulterado para "${String(itemPv.nombre || 'producto')}": no puede ser menor al precio base ($${basePrice}).`,
          };
        }
        const compOpts = comps.filter((c) => c && c.grupo !== '__GROUP_META__' && c.opcion_id);
        if (compOpts.length > 0) {
          let sumRecargos = 0;
          for (const co of compOpts) {
            const opDb = optionMap.get(String(co.opcion_id));
            if (!opDb) {
              return { ok: false, status: 422, error: 'Opción de grupo no encontrada en catálogo.' };
            }
            const grpDb = groupMap.get(String(opDb.grupo_id));
            if (!grpDb || String(grpDb.producto_id) !== String(itemPv.id)) {
              return { ok: false, status: 422, error: 'Opción de grupo no pertenece al producto.' };
            }
            sumRecargos += Math.max(0, Math.round(Number(opDb.precio_adicional ?? 0)));
          }
          const expected = basePrice + sumRecargos;
          if (submittedPrice !== expected) {
            return {
              ok: false,
              status: 422,
              error: `Precio adulterado ($${submittedPrice}) para "${String(itemPv.nombre || 'producto')}"; esperado $${expected}.`,
            };
          }
        } else if (!Boolean(itemPv.es_compuesto) && comps.length > 0 && !item.autorizado_por) {
          // Producto plano con componentes adjuntos no puede alterar precio_total
          if (submittedPrice !== basePrice) {
            return {
              ok: false,
              status: 422,
              error: `Precio adulterado ($${submittedPrice}) para producto "${String(itemPv.nombre || 'producto')}"; esperado $${basePrice}.`,
            };
          }
        }
      }
      entries.push({});
      continue;
    }

    const parentId = String(meta.parent_producto_id || itemProdId || '').trim();
    const parentPv = prodMap.get(parentId);
    if (!parentPv) {
      return {
        ok: false,
        status: 422,
        error: 'Producto padre de grupo no encontrado en catálogo.',
      };
    }

    const modoPrecio = String(parentPv.modo_precio || meta.modo_precio || 'PRECIO_PLATO_BASE');
    const selectionRows = comps.filter((c) => c && c.grupo !== '__GROUP_META__');

    let sumRecargos = 0;
    let principalOpDb: Record<string, unknown> | undefined;

    for (const sel of selectionRows) {
      const opId = String(sel.opcion_id || '').trim();
      if (!opId) {
        return { ok: false, status: 422, error: 'Selección de grupo sin opcion_id válido.' };
      }
      const opDb = optionMap.get(opId);
      if (!opDb) {
        return { ok: false, status: 422, error: 'Opción de grupo no encontrada en servidor.' };
      }
      const grpDb = groupMap.get(String(opDb.grupo_id));
      if (!grpDb || String(grpDb.producto_id) !== parentId) {
        return {
          ok: false,
          status: 422,
          error: `La opción "${String(opDb.nombre || opId)}" no pertenece al grupo "${String(parentPv.nombre || parentId)}".`,
        };
      }
      sumRecargos += Math.max(0, Math.round(Number(opDb.precio_adicional ?? 0)));
      if (Boolean(grpDb.es_paso_precio_principal) && !principalOpDb) {
        principalOpDb = opDb;
      }
    }

    if (modoPrecio === 'PRECIO_OPCION_PRINCIPAL') {
      const refProdId = principalOpDb?.producto_ref_id ? String(principalOpDb.producto_ref_id) : '';
      const refPv = refProdId ? prodMap.get(refProdId) : undefined;
      const basePrice = refPv
        ? Math.max(0, Math.round(Number(refPv.precio_total ?? 0)))
        : Math.max(0, Math.round(Number(parentPv.precio_total ?? 0)));
      const expectedPrice = Math.max(0, basePrice + sumRecargos);

      if (submittedPrice !== expectedPrice) {
        return {
          ok: false,
          status: 422,
          error: `Precio inválido ($${submittedPrice}) para grupo "${String(parentPv.nombre)}"; esperado $${expectedPrice}.`,
        };
      }

      entries.push({
        resolvedProductoId: refPv ? String(refPv.id) : refProdId || String(parentPv.id),
        resolvedCodigo: refPv
          ? String(refPv.codigo || '')
          : String(principalOpDb?.codigo_rapido || parentPv.codigo || ''),
        resolvedNombre: refPv
          ? String(refPv.nombre || '')
          : String(principalOpDb?.nombre || parentPv.nombre || ''),
        expectedPrice,
        tarifaImpuesto: Number(refPv?.tarifa_impoconsumo ?? parentPv.tarifa_impoconsumo ?? 8),
      });
    } else {
      const basePrice = Math.max(0, Math.round(Number(parentPv.precio_total ?? 0)));
      const expectedPrice = Math.max(0, basePrice + sumRecargos);

      if (submittedPrice < basePrice || submittedPrice !== expectedPrice) {
        return {
          ok: false,
          status: 422,
          error: `Precio inválido ($${submittedPrice}) para "${String(parentPv.nombre)}"; debe ser $${expectedPrice} (base mínima $${basePrice}).`,
        };
      }

      entries.push({
        resolvedProductoId: String(parentPv.id),
        resolvedCodigo: String(parentPv.codigo || ''),
        resolvedNombre: String(parentPv.nombre || ''),
        expectedPrice,
        tarifaImpuesto: Number(parentPv.tarifa_impoconsumo ?? 8),
      });
    }
  }

  return { ok: true, entries };
}

/**
 * Localiza un ítem objetivo en `pos_orden_items` por `item_id` (UUID) o haciendo fallback
 * por `group_instance_id` dentro de `componentes_compuesto` en la orden activa.
 */
export async function resolvePendingGroupItemForUpdate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseClient: any,
  ordenId: string,
  itemId?: string | null,
  groupInstanceId?: string | null
): Promise<
  | { ok: true; item: Record<string, unknown> }
  | { ok: false; status: number; error: string; existingNonPendingState?: string | null }
> {
  const cleanItemId = String(itemId || '').trim();
  const cleanGroupInstId = String(groupInstanceId || '').trim();

  let targetItem: Record<string, unknown> | null = null;

  if (cleanItemId && UUID_REGEX.test(cleanItemId)) {
    const { data, error } = await supabaseClient
      .from('pos_orden_items')
      .select('*')
      .eq('id', cleanItemId)
      .eq('orden_id', ordenId)
      .neq('estado_comanda', 'ANULADO')
      .maybeSingle();
    if (error) {
      return { ok: false, status: 500, error: error.message || 'Error consultando ítem de orden' };
    }
    if (data) targetItem = data as Record<string, unknown>;
  }

  if (!targetItem && cleanGroupInstId) {
    const { data: ordItems, error: ordErr } = await supabaseClient
      .from('pos_orden_items')
      .select('*')
      .eq('orden_id', ordenId)
      .neq('estado_comanda', 'ANULADO');
    if (ordErr) {
      return { ok: false, status: 500, error: ordErr.message || 'Error consultando ítems de orden' };
    }
    targetItem =
      ((ordItems || []) as Array<Record<string, unknown>>).find((it) => {
        const comps = Array.isArray(it.componentes_compuesto)
          ? (it.componentes_compuesto as Array<Record<string, unknown>>)
          : [];
        return comps.some((c) => c && String(c.group_instance_id || '').trim() === cleanGroupInstId);
      }) || null;
  }

  if (!targetItem) {
    // Búsqueda secundaria sin filtrar estado_comanda != 'ANULADO' para distinguir
    // ítems ya COMANDADO / ENTREGADO / ANULADO de ítems inexistentes o consolidados.
    let secondaryItem: Record<string, unknown> | null = null;
    if (cleanItemId && UUID_REGEX.test(cleanItemId)) {
      const { data: secById } = await supabaseClient
        .from('pos_orden_items')
        .select('*')
        .eq('id', cleanItemId)
        .eq('orden_id', ordenId)
        .maybeSingle();
      if (secById) secondaryItem = secById as Record<string, unknown>;
    }
    if (!secondaryItem && cleanGroupInstId) {
      const { data: secItems } = await supabaseClient
        .from('pos_orden_items')
        .select('*')
        .eq('orden_id', ordenId);
      secondaryItem =
        ((secItems || []) as Array<Record<string, unknown>>).find((it) => {
          const comps = Array.isArray(it.componentes_compuesto)
            ? (it.componentes_compuesto as Array<Record<string, unknown>>)
            : [];
          return comps.some((c) => c && String(c.group_instance_id || '').trim() === cleanGroupInstId);
        }) || null;
    }
    if (secondaryItem) {
      const secEstado = String(secondaryItem.estado_comanda || '').trim().toUpperCase();
      if (secEstado === 'COMANDADO' || secEstado === 'ENTREGADO' || secEstado === 'ANULADO') {
        return {
          ok: false,
          status: 403,
          error: 'Solo se pueden modificar opciones de grupo en ítems con estado PENDIENTE.',
          existingNonPendingState: secEstado,
        };
      }
    }
    return { ok: false, status: 404, error: 'Ítem de grupo no encontrado en la orden.' };
  }

  const targetEstado = String(targetItem.estado_comanda || '').trim().toUpperCase();
  if (targetEstado !== 'PENDIENTE') {
    return {
      ok: false,
      status: 403,
      error: 'Solo se pueden modificar opciones de grupo en ítems con estado PENDIENTE.',
      existingNonPendingState: targetEstado || null,
    };
  }

  return { ok: true, item: targetItem };
}

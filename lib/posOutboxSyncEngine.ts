export interface OutboxRetryMeta {
  count: number;
  nextRetryAt: number;
}

export type OutboxOperation = Record<string, unknown>;

export interface OutboxBlockedDetail {
  reason: 'BACKOFF' | 'PARENT_ENTITY';
  parentEntity?: string;
  nextRetryAt?: number;
}

export interface PreparedOutboxChunkResult {
  readyOps: OutboxOperation[];
  preparedOps: OutboxOperation[];
  blockedByBackoffOpIds: string[];
  blockedEntities: string[];
  blockedDetails: Record<string, OutboxBlockedDetail>;
  nextOffset: number;
}

const CLIENT_ACTIONS = new Set([
  'CREAR_CLIENTE_POS',
  'ACTUALIZAR_CLIENTE_POS',
  'ELIMINAR_CLIENTE_POS',
]);

const CLIENT_BLOCKING_ACTIONS = new Set([
  'CREAR_CLIENTE_POS',
  'ACTUALIZAR_CLIENTE_POS',
]);

const INSUMO_ACTIONS = new Set(['CREAR_INSUMO_RAPIDO_POS']);

const NON_SESSION_BLOCKING_ACTIONS = new Set([
  'MOVIMIENTO_EFECTIVO_CAJA',
  'REGISTRAR_ABONO_CREDITO',
  'CIERRE_PARCIAL_TURNO',
  'CIERRE_TOTAL_CAJA',
  'REGISTRAR_APERTURA_CAJON_SIN_VENTA',
]);

const ORDER_ACTIONS = new Set([
  'ABRIR_O_AGREGAR_ORDEN',
  'ACTUALIZAR_ITEM_GRUPO_ORDEN',
  'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
  'ACTUALIZAR_NOTA_ITEM',
  'ACTUALIZAR_NOTA_ORDEN',
  'ANULAR_ITEM_ORDEN',
  'ENVIAR_COMANDA',
  'CAMBIAR_CANAL_ORDEN',
  'ASIGNAR_MESERO_ORDEN',
  'ASIGNAR_CLIENTE_ORDEN',
  'ASIGNAR_DOMICILIARIO_ORDEN',
  'ACTUALIZAR_DATOS_DOMICILIO',
  'ACTUALIZAR_ESTADO_DOMICILIO',
  'DESPACHAR_DOMICILIO_CONTRAENTREGA',
  'IMPRIMIR_PRECUENTA',
  'REGISTRAR_PAGO_PARCIAL',
  'ELIMINAR_PAGO_PARCIAL',
  'FACTURAR_ORDEN',
  'FACTURAR_SUBCUENTA_ORDEN',
  'ANULAR_ORDEN_COMPLETA',
  'ACTUALIZAR_ESTADO_COCINA',
  'APLICAR_RECARGO_MENU_DIA',
  'CONVERTIR_O_REVERTIR_GRUPO',
  'BLOQUEAR_ORDEN_COBRO',
  'LIBERAR_ORDEN_COBRO',
  'UNIR_MESAS',
  'UNIR_MESA_CONTIGUA',
  'SEPARAR_MESA_CONTIGUA',
]);

const REMAP_SCALAR_FIELDS = [
  'orden_id',
  'temp_orden_id',
  'sub_orden_id',
  'orden_origen_id',
  'orden_destino_id',
  'item_id',
  'sesion_caja_id',
  'sesion_id',
  'temp_sesion_id',
  'cliente_id',
  'temp_cliente_id',
  'insumo_id',
  'temp_insumo_id',
] as const;

function pushUnique(target: string[], seen: Set<string>, key: string): void {
  if (!key || seen.has(key)) return;
  seen.add(key);
  target.push(key);
}

/**
 * Extrae todas las llaves de dependencia causal de una operación del outbox
 * (qué entidades deben estar libres para poder enviar esta operación):
 * sesion, cliente, insumo y orden.
 */
export function extractOutboxDependencyKeys(op: OutboxOperation): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  if (!op || typeof op !== 'object') return keys;

  const action = typeof op.action === 'string' ? op.action.trim().toUpperCase() : '';

  // 1. sesion:
  for (const field of ['sesion_id', 'sesion_caja_id', 'temp_sesion_id']) {
    const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
    if (val) pushUnique(keys, seen, `sesion:${val}`);
  }

  // 2. cliente:
  for (const field of ['cliente_id', 'temp_cliente_id']) {
    const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
    if (val) pushUnique(keys, seen, `cliente:${val}`);
  }
  if (CLIENT_ACTIONS.has(action)) {
    const idVal = typeof op.id === 'string' ? op.id.trim() : '';
    if (idVal) pushUnique(keys, seen, `cliente:${idVal}`);
  }

  // 3. insumo:
  for (const field of ['insumo_id', 'temp_insumo_id']) {
    const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
    if (val) pushUnique(keys, seen, `insumo:${val}`);
  }
  if (INSUMO_ACTIONS.has(action)) {
    const idVal = typeof op.id === 'string' ? op.id.trim() : '';
    if (idVal) pushUnique(keys, seen, `insumo:${idVal}`);
  }
  if (Array.isArray(op.items_detalle)) {
    for (const item of op.items_detalle) {
      if (!item || typeof item !== 'object') continue;
      const insId =
        typeof (item as Record<string, unknown>).insumo_id === 'string'
          ? ((item as Record<string, unknown>).insumo_id as string).trim()
          : '';
      if (insId) pushUnique(keys, seen, `insumo:${insId}`);
    }
  }

  // 4. orden:
  for (const field of [
    'orden_id',
    'temp_orden_id',
    'sub_orden_id',
    'orden_origen_id',
    'orden_destino_id',
  ]) {
    const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
    if (val) pushUnique(keys, seen, `orden:${val}`);
  }

  return keys;
}

/**
 * Extrae únicamente las llaves que deben quedar bloqueadas si ESTA operación
 * falla o entra en backoff. Evita que una orden con error envenene `sesion:<id>`
 * y congele órdenes independientes del mismo turno.
 */
export function extractOutboxBlockingKeys(op: OutboxOperation): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  if (!op || typeof op !== 'object') return keys;

  const action = typeof op.action === 'string' ? op.action.trim().toUpperCase() : '';

  if (action === 'ABRIR_TURNO_CAJA') {
    for (const field of ['sesion_id', 'sesion_caja_id', 'temp_sesion_id', 'id']) {
      const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
      if (val) pushUnique(keys, seen, `sesion:${val}`);
    }
    return keys;
  }

  if (CLIENT_BLOCKING_ACTIONS.has(action)) {
    for (const field of ['cliente_id', 'temp_cliente_id', 'id']) {
      const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
      if (val) pushUnique(keys, seen, `cliente:${val}`);
    }
    return keys;
  }

  if (action === 'CREAR_INSUMO_RAPIDO_POS') {
    for (const field of ['insumo_id', 'temp_insumo_id', 'id']) {
      const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
      if (val) pushUnique(keys, seen, `insumo:${val}`);
    }
    return keys;
  }

  if (NON_SESSION_BLOCKING_ACTIONS.has(action)) {
    return keys;
  }

  if (ORDER_ACTIONS.has(action) || action.startsWith('TRANSFERIR_')) {
    for (const field of [
      'orden_id',
      'temp_orden_id',
      'sub_orden_id',
      'orden_origen_id',
      'orden_destino_id',
    ]) {
      const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
      if (val) pushUnique(keys, seen, `orden:${val}`);
    }
    return keys;
  }

  // Fallback conservador: si la operación referencia una orden, bloquear únicamente la orden
  // y jamás `sesion:` para evitar congelar el resto del turno.
  for (const field of [
    'orden_id',
    'temp_orden_id',
    'sub_orden_id',
    'orden_origen_id',
    'orden_destino_id',
  ]) {
    const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
    if (val) pushUnique(keys, seen, `orden:${val}`);
  }

  return keys;
}

/**
 * Alias de compatibilidad: delega a `extractOutboxDependencyKeys`.
 */
export function extractOutboxEntityKeys(op: OutboxOperation): string[] {
  return extractOutboxDependencyKeys(op);
}

/**
 * Aplica idMap de forma uniforme e inmutable sobre los campos de entidad de una
 * operación del outbox (incluyendo items_detalle[].insumo_id).
 */
export function remapOutboxOperationPayload(
  op: OutboxOperation,
  idMap: Record<string, string>
): OutboxOperation {
  if (!op || typeof op !== 'object') return {};
  const mapEntries = idMap && typeof idMap === 'object' ? idMap : {};
  const resolved: OutboxOperation = { ...op };

  for (const field of REMAP_SCALAR_FIELDS) {
    const val = resolved[field];
    if (typeof val === 'string' && val && mapEntries[val]) {
      resolved[field] = mapEntries[val];
    }
  }

  // Si temp_* fue remapeado, garantizar que el campo canónico apunte al ID definitivo.
  if (typeof op.temp_orden_id === 'string' && op.temp_orden_id && mapEntries[op.temp_orden_id]) {
    resolved.orden_id = mapEntries[op.temp_orden_id];
  }
  if (typeof op.temp_sesion_id === 'string' && op.temp_sesion_id && mapEntries[op.temp_sesion_id]) {
    resolved.sesion_id = mapEntries[op.temp_sesion_id];
    resolved.sesion_caja_id = mapEntries[op.temp_sesion_id];
  }
  if (
    typeof op.temp_cliente_id === 'string' &&
    op.temp_cliente_id &&
    mapEntries[op.temp_cliente_id]
  ) {
    resolved.cliente_id = mapEntries[op.temp_cliente_id];
  }
  if (typeof op.temp_insumo_id === 'string' && op.temp_insumo_id && mapEntries[op.temp_insumo_id]) {
    resolved.insumo_id = mapEntries[op.temp_insumo_id];
  }

  if (Array.isArray(op.items_detalle)) {
    resolved.items_detalle = op.items_detalle.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const itemObj = item as Record<string, unknown>;
      const insId = itemObj.insumo_id;
      if (typeof insId === 'string' && insId && mapEntries[insId]) {
        return { ...itemObj, insumo_id: mapEntries[insId] };
      }
      return { ...itemObj };
    });
  }

  if (Array.isArray(op.selections)) {
    resolved.selections = op.selections.map((sel) => {
      if (!sel || typeof sel !== 'object') return sel;
      const selObj = { ...(sel as Record<string, unknown>) };
      if (typeof selObj.item_id === 'string' && selObj.item_id && mapEntries[selObj.item_id]) {
        selObj.item_id = mapEntries[selObj.item_id];
      }
      if (
        typeof selObj.new_item_id === 'string' &&
        selObj.new_item_id &&
        mapEntries[selObj.new_item_id]
      ) {
        selObj.new_item_id = mapEntries[selObj.new_item_id];
      }
      return selObj;
    });
  }

  return resolved;
}

function extractLegacySeq(op: OutboxOperation): number | null {
  if (typeof op?.seq === 'number' && Number.isFinite(op.seq)) {
    return op.seq;
  }
  const opId = typeof op?.op_id === 'string' ? op.op_id.trim() : '';
  const match = /^off-op-\d+-(\d+)$/.exec(opId);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Ordena de forma estable por `seq ASC` cuando las operaciones incluyen secuencia numérica
 * o sufijo legado `off-op-<ts>-<seq>`.
 */
function sortOpsFifo(ops: OutboxOperation[]): OutboxOperation[] {
  const hasAnySeq = ops.some((op) => extractLegacySeq(op) !== null);
  if (!hasAnySeq) return ops;
  return ops
    .map((op, index) => ({ op, index, seq: extractLegacySeq(op) }))
    .sort((a, b) => {
      const seqA = a.seq !== null ? a.seq : Number.MAX_SAFE_INTEGER;
      const seqB = b.seq !== null ? b.seq : Number.MAX_SAFE_INTEGER;
      if (seqA !== seqB) return seqA - seqB;
      return a.index - b.index;
    })
    .map((entry) => entry.op);
}

export interface CompactedOutboxResult {
  compactedOps: OutboxOperation[];
  autoAckOpIds: string[];
}

const GROUP_UPDATE_BARRIER_ACTIONS = new Set([
  'ENVIAR_COMANDA',
  'IMPRIMIR_PRECUENTA',
  'REGISTRAR_PAGO_PARCIAL',
  'FACTURAR_ORDEN',
  'FACTURAR_SUBCUENTA_ORDEN',
  'ANULAR_ITEM_ORDEN',
  'ANULAR_ORDEN_COMPLETA',
  'CONVERTIR_O_REVERTIR_GRUPO',
]);

function getOpString(op: OutboxOperation, field: string): string {
  const val = op?.[field];
  return typeof val === 'string' ? val.trim() : '';
}

function getOpActionUpper(op: OutboxOperation): string {
  return getOpString(op, 'action').toUpperCase();
}

function getOpOrderKey(op: OutboxOperation): string {
  return getOpString(op, 'orden_id') || getOpString(op, 'temp_orden_id');
}

function getOpSessionKeys(op: OutboxOperation): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const field of ['sesion_id', 'sesion_caja_id', 'temp_sesion_id', 'id']) {
    const val = getOpString(op, field);
    if (val) pushUnique(keys, seen, `sesion:${val}`);
  }
  return keys;
}

function getOpCreatorTargetKeys(op: OutboxOperation): string[] {
  const action = getOpActionUpper(op);
  const keys: string[] = [];
  const seen = new Set<string>();
  if (action === 'CREAR_CLIENTE_POS') {
    for (const field of ['cliente_id', 'temp_cliente_id', 'id']) {
      const val = getOpString(op, field);
      if (val) pushUnique(keys, seen, `cliente:${val}`);
    }
  } else if (action === 'CREAR_INSUMO_RAPIDO_POS') {
    for (const field of ['insumo_id', 'temp_insumo_id', 'id']) {
      const val = getOpString(op, field);
      if (val) pushUnique(keys, seen, `insumo:${val}`);
    }
  }
  return keys;
}

/**
 * Compacta de forma segura la cola outbox (coalescencia de actualizaciones de grupo
 * sin barreras de estado y colapso de mutaciones redundantes en órdenes nacidas y
 * anuladas localmente sin efectos externos) y aplica priorización causal segura
 * para maestros (clientes/insumos) y apertura de turno sin violar cierres previos.
 */
export function compactAndPrioritizeOutboxOps(
  ops: OutboxOperation[]
): CompactedOutboxResult {
  const ordered = sortOpsFifo(Array.isArray(ops) ? ops.slice() : []);
  const autoAckOpIds: string[] = [];
  const autoAckSeen = new Set<string>();
  const addAutoAck = (op: OutboxOperation) => {
    const opId = getOpString(op, 'op_id');
    if (opId && !autoAckSeen.has(opId)) {
      autoAckSeen.add(opId);
      autoAckOpIds.push(opId);
    }
  };

  // Regla A: Coalescencia de ACTUALIZAR_ITEM_GRUPO_ORDEN sin barrera de estado
  const dropIndicesA = new Set<number>();
  const lastGroupUpdateByKey = new Map<string, number>();

  for (let i = 0; i < ordered.length; i += 1) {
    const op = ordered[i];
    if (!op || typeof op !== 'object') continue;
    const action = getOpActionUpper(op);
    const ordenKey = getOpOrderKey(op);

    if (action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN' && ordenKey) {
      const itemKey = getOpString(op, 'group_instance_id') || getOpString(op, 'item_id');
      if (itemKey) {
        const key = `${ordenKey}::${itemKey}`;
        const prevIdx = lastGroupUpdateByKey.get(key);
        if (prevIdx !== undefined) {
          dropIndicesA.add(prevIdx);
          addAutoAck(ordered[prevIdx]);
        }
        lastGroupUpdateByKey.set(key, i);
      }
      continue;
    }

    if (GROUP_UPDATE_BARRIER_ACTIONS.has(action)) {
      const affectedOrders = new Set<string>();
      if (ordenKey) affectedOrders.add(ordenKey);
      const origOrd = getOpString(op, 'orden_origen_id');
      const destOrd = getOpString(op, 'orden_destino_id');
      if (origOrd) affectedOrders.add(origOrd);
      if (destOrd) affectedOrders.add(destOrd);
      for (const mapKey of Array.from(lastGroupUpdateByKey.keys())) {
        const ordPrefix = mapKey.split('::')[0];
        if (affectedOrders.has(ordPrefix)) {
          lastGroupUpdateByKey.delete(mapKey);
        }
      }
    }
  }

  const afterRuleA = ordered.filter((_, idx) => !dropIndicesA.has(idx));

  // Regla B: Colapso de mutaciones intermedias redundantes en orden nacida y anulada
  // 100% en cola local sin comanda ni auditoría antifraude.
  const orderEntriesMap = new Map<string, Array<{ idx: number; op: OutboxOperation }>>();
  for (let i = 0; i < afterRuleA.length; i += 1) {
    const op = afterRuleA[i];
    if (!op || typeof op !== 'object') continue;
    const ordenKey = getOpOrderKey(op);
    if (!ordenKey) continue;
    const list = orderEntriesMap.get(ordenKey) || [];
    list.push({ idx: i, op });
    orderEntriesMap.set(ordenKey, list);
  }

  const dropIndicesB = new Set<number>();
  for (const [, entries] of Array.from(orderEntriesMap.entries())) {
    const firstOpenPos = entries.findIndex(
      (e) => getOpActionUpper(e.op) === 'ABRIR_O_AGREGAR_ORDEN'
    );
    if (firstOpenPos === -1) continue;

    let cancelPos = -1;
    for (let k = entries.length - 1; k > firstOpenPos; k -= 1) {
      if (getOpActionUpper(entries[k].op) === 'ANULAR_ORDEN_COMPLETA') {
        cancelPos = k;
        break;
      }
    }
    if (cancelPos === -1) continue;

    const hasExternalEffectOrAudit = entries.some((e) => {
      const action = getOpActionUpper(e.op);
      if (
        action === 'ENVIAR_COMANDA' ||
        action === 'FACTURAR_ORDEN' ||
        action === 'REGISTRAR_PAGO_PARCIAL' ||
        action.startsWith('DEVOLVER_')
      ) {
        return true;
      }
      if (getOpString(e.op, 'modo_autorizacion').toUpperCase() === 'CAJA_CON_AUDITORIA') {
        return true;
      }
      if (getOpString(e.op, 'estado_comanda').toUpperCase() === 'COMANDADO') {
        return true;
      }
      return false;
    });

    if (hasExternalEffectOrAudit) continue;

    for (let k = firstOpenPos + 1; k < cancelPos; k += 1) {
      const action = getOpActionUpper(entries[k].op);
      if (
        action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN' ||
        action.startsWith('ACTUALIZAR_NOTA_') ||
        action === 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD'
      ) {
        dropIndicesB.add(entries[k].idx);
        addAutoAck(entries[k].op);
      }
    }
  }

  const result = afterRuleA.filter((_, idx) => !dropIndicesB.has(idx));

  // Priorización causal 1: CREAR_CLIENTE_POS y CREAR_INSUMO_RAPIDO_POS delante de su primer dependiente
  const masterCreators = result.filter((op) => {
    const action = getOpActionUpper(op);
    return action === 'CREAR_CLIENTE_POS' || action === 'CREAR_INSUMO_RAPIDO_POS';
  });
  for (const creator of masterCreators) {
    const creatorKeys = new Set(getOpCreatorTargetKeys(creator));
    if (creatorKeys.size === 0) continue;
    const creatorIdx = result.indexOf(creator);
    if (creatorIdx <= 0) continue;
    const firstDepIdx = result.findIndex(
      (candidate, idx) =>
        idx < creatorIdx &&
        candidate !== creator &&
        extractOutboxDependencyKeys(candidate).some((k) => creatorKeys.has(k))
    );
    if (firstDepIdx !== -1 && firstDepIdx < creatorIdx) {
      result.splice(creatorIdx, 1);
      result.splice(firstDepIdx, 0, creator);
    }
  }

  // Priorización causal 2: ABRIR_TURNO_CAJA(S) delante de la primera operación que referencia sesion:<S>,
  // sin cruzar nunca por encima de CIERRE_PARCIAL_TURNO / CIERRE_TOTAL_CAJA de una sesión anterior S_prev.
  const openShiftOps = result.filter((op) => getOpActionUpper(op) === 'ABRIR_TURNO_CAJA');
  for (const openOp of openShiftOps) {
    const sessionKeys = new Set(getOpSessionKeys(openOp));
    if (sessionKeys.size === 0) continue;
    const openIdx = result.indexOf(openOp);
    if (openIdx <= 0) continue;

    const firstDepIdx = result.findIndex(
      (candidate, idx) =>
        idx < openIdx &&
        candidate !== openOp &&
        extractOutboxDependencyKeys(candidate).some((k) => sessionKeys.has(k))
    );
    if (firstDepIdx === -1) continue;

    let lastPrevCloseIdx = -1;
    for (let i = openIdx - 1; i >= 0; i -= 1) {
      const candidate = result[i];
      const action = getOpActionUpper(candidate);
      if (action === 'CIERRE_PARCIAL_TURNO' || action === 'CIERRE_TOTAL_CAJA') {
        const closeSessionKeys = extractOutboxDependencyKeys(candidate).filter((k) =>
          k.startsWith('sesion:')
        );
        const isDifferentSession =
          closeSessionKeys.length === 0 || closeSessionKeys.some((k) => !sessionKeys.has(k));
        if (isDifferentSession) {
          lastPrevCloseIdx = i;
          break;
        }
      }
    }

    const insertIdx = Math.max(firstDepIdx, lastPrevCloseIdx + 1);
    if (insertIdx < openIdx) {
      result.splice(openIdx, 1);
      result.splice(insertIdx, 0, openOp);
    }
  }

  return {
    compactedOps: result,
    autoAckOpIds,
  };
}

/**
 * Prepara un lote determinístico FIFO de operaciones del outbox aplicando
 * bloqueo transitivo anti-cuarentena sobre dependencias en backoff y remapeo idMap.
 */
export function prepareDeterministicOutboxChunk(
  allOps: OutboxOperation[],
  retryMap: Map<string, OutboxRetryMeta>,
  idMap: Record<string, string>,
  nowMs: number,
  chunkSize = 6,
  initialBlockedEntities?: Iterable<string>,
  options?: { ignoreBackoff?: boolean }
): PreparedOutboxChunkResult {
  const orderedOps = sortOpsFifo(Array.isArray(allOps) ? allOps : []);
  const clientBlockedEntities = new Set<string>(initialBlockedEntities || []);
  const readyOps: OutboxOperation[] = [];
  const preparedOps: OutboxOperation[] = [];
  const blockedByBackoffOpIds: string[] = [];
  const blockedDetails: Record<string, OutboxBlockedDetail> = {};
  const ignoreBackoff = Boolean(options?.ignoreBackoff);
  let nextOffset = 0;

  for (let i = 0; i < orderedOps.length; i += 1) {
    if (readyOps.length >= chunkSize) break;
    nextOffset = i + 1;
    const rawOp = orderedOps[i];
    if (!rawOp || typeof rawOp !== 'object') continue;

    const opId = typeof rawOp.op_id === 'string' ? rawOp.op_id : '';
    const remappedFull = remapOutboxOperationPayload(rawOp, idMap);
    const dependencyKeys = Array.from(
      new Set([
        ...extractOutboxDependencyKeys(rawOp),
        ...extractOutboxDependencyKeys(remappedFull),
      ])
    );
    const blockingKeys = Array.from(
      new Set([
        ...extractOutboxBlockingKeys(rawOp),
        ...extractOutboxBlockingKeys(remappedFull),
      ])
    );

    const retryMeta = opId ? retryMap.get(opId) : undefined;
    const inBackoff = !ignoreBackoff && Boolean(retryMeta && nowMs < retryMeta.nextRetryAt);
    const matchedParentEntity = dependencyKeys.find((key) => clientBlockedEntities.has(key));
    const blockedByEntity = Boolean(matchedParentEntity);

    if (inBackoff || blockedByEntity) {
      // Bloqueo transitivo acotado a `blockingKeys`: evita que una orden rota
      // envenene `sesion:<id>` y congele órdenes independientes del mismo turno.
      for (const key of blockingKeys) {
        clientBlockedEntities.add(key);
      }
      if (opId) {
        blockedByBackoffOpIds.push(opId);
        blockedDetails[opId] = inBackoff
          ? { reason: 'BACKOFF', nextRetryAt: retryMeta?.nextRetryAt }
          : { reason: 'PARENT_ENTITY', parentEntity: matchedParentEntity };
      }
      continue;
    }

    const cleanedPayload: OutboxOperation = { ...remappedFull };
    delete cleanedPayload.queuedAt;
    readyOps.push(rawOp);
    preparedOps.push(cleanedPayload);
  }

  return {
    readyOps,
    preparedOps,
    blockedByBackoffOpIds,
    blockedEntities: Array.from(clientBlockedEntities),
    blockedDetails,
    nextOffset,
  };
}

export const DEFINITIVE_BUSINESS_4XX_STATUSES = new Set([400, 403, 404, 409, 422]);

/**
 * Clasifica rechazos HTTP 4xx definitivos de regla de negocio que no deben
 * reintentarse infinitamente en el outbox local.
 * Excluye explícitamente 401, 402, 408, 429, 5xx, 0 y null.
 */
export function isDefinitiveBusinessRule4xxStatus(httpStatus?: number | null): boolean {
  if (typeof httpStatus !== 'number' || !Number.isFinite(httpStatus)) return false;
  return DEFINITIVE_BUSINESS_4XX_STATUSES.has(Math.trunc(httpStatus));
}

export const LOCAL_QUARANTINED_OPS_STORAGE_KEY = 'eliana_pos_quarantined_ops_v1';

export interface LocalQuarantinedOutboxOp {
  op_id: string;
  action: string;
  payload: OutboxOperation;
  reason: string;
  http_status: number | null;
  quarantined_at: string;
  retries: number;
}

function getDefaultLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadLocalQuarantinedOps(
  storage?: Pick<Storage, 'getItem'> | null
): LocalQuarantinedOutboxOp[] {
  const target = storage ?? getDefaultLocalStorage();
  if (!target) return [];
  try {
    const raw = target.getItem(LOCAL_QUARANTINED_OPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalQuarantinedOutboxOp[]) : [];
  } catch {
    return [];
  }
}

function saveLocalQuarantinedOps(
  ops: LocalQuarantinedOutboxOp[],
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const target = storage ?? getDefaultLocalStorage();
  if (!target) return;
  try {
    target.setItem(LOCAL_QUARANTINED_OPS_STORAGE_KEY, JSON.stringify(ops));
  } catch {
    // ignore storage quota errors
  }
}

export function appendLocalQuarantinedOps(
  ops: LocalQuarantinedOutboxOp[],
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): LocalQuarantinedOutboxOp[] {
  const existing = loadLocalQuarantinedOps(storage);
  const byId = new Map<string, LocalQuarantinedOutboxOp>();
  for (const item of existing) {
    if (item && typeof item.op_id === 'string' && item.op_id) {
      byId.set(item.op_id, item);
    }
  }
  for (const item of Array.isArray(ops) ? ops : []) {
    if (item && typeof item.op_id === 'string' && item.op_id) {
      byId.set(item.op_id, item);
    }
  }
  const next = Array.from(byId.values());
  saveLocalQuarantinedOps(next, storage);
  return next;
}

export function removeLocalQuarantinedOp(
  opId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): LocalQuarantinedOutboxOp[] {
  const existing = loadLocalQuarantinedOps(storage);
  const next = existing.filter((item) => item?.op_id !== opId);
  saveLocalQuarantinedOps(next, storage);
  return next;
}

export function takeLocalQuarantinedOpForRetry(
  opId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): { op: LocalQuarantinedOutboxOp | null; remaining: LocalQuarantinedOutboxOp[] } {
  const existing = loadLocalQuarantinedOps(storage);
  const idx = existing.findIndex((item) => item?.op_id === opId);
  if (idx === -1) {
    return { op: null, remaining: existing };
  }
  const op = existing[idx];
  const remaining = existing.filter((_, i) => i !== idx);
  saveLocalQuarantinedOps(remaining, storage);
  return { op, remaining };
}

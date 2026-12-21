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
  for (const field of ['orden_id', 'temp_orden_id', 'orden_origen_id', 'orden_destino_id']) {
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
    for (const field of ['orden_id', 'temp_orden_id', 'orden_origen_id', 'orden_destino_id']) {
      const val = typeof op[field] === 'string' ? (op[field] as string).trim() : '';
      if (val) pushUnique(keys, seen, `orden:${val}`);
    }
    return keys;
  }

  // Fallback conservador: si la operación referencia una orden, bloquear únicamente la orden
  // y jamás `sesion:` para evitar congelar el resto del turno.
  for (const field of ['orden_id', 'temp_orden_id', 'orden_origen_id', 'orden_destino_id']) {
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

/**
 * Prepara un lote determinístico FIFO de operaciones del outbox aplicando
 * bloqueo transitivo anti-cuarentena sobre dependencias en backoff y remapeo idMap.
 */
export function prepareDeterministicOutboxChunk(
  allOps: OutboxOperation[],
  retryMap: Map<string, OutboxRetryMeta>,
  idMap: Record<string, string>,
  nowMs: number,
  chunkSize = 25,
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

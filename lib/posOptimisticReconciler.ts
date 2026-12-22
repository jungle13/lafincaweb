import type { PosMesa, PosOrden, PosOrdenItem } from '@/components/pos/types';

export const DEFAULT_TOMBSTONE_TTL_MS = 25_000;
export const DEFAULT_SETTLE_WINDOW_MS = 6_000;

export interface TombstoneEntry {
  id: string;
  reason: 'CANCELLED' | 'DELETED' | 'INVOICED' | 'MERGED';
  epoch: number;
  createdAtMs: number;
  expiresAtMs: number;
  orderId?: string;
  groupInstanceId?: string | null;
}

export interface OrderFieldOverlay {
  orderKey: string;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number;
  patch: Partial<PosOrden>;
}

export interface ItemFieldOverlay {
  itemKey: string;
  orderKey: string;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number;
  patch: Partial<PosOrdenItem>;
}

export interface MesaFieldOverlay {
  mesaNumero: number;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number;
  patch: Partial<PosMesa>;
}

export interface ReconcileSnapshotInput {
  incomingOrders: PosOrden[];
  incomingMesas?: PosMesa[];
  currentOrders: PosOrden[];
  currentMesas?: PosMesa[];
  requestStartedAtMs: number;
  requestEpoch: number;
  incomingLanVersion?: number | null;
  source: 'LAN_WAIT' | 'LAN_GET' | 'CLOUD_POLL' | 'MUTATION_RESPONSE' | 'OUTBOX_SYNC';
  nowMs?: number;
}

export interface ReconcileSnapshotResult {
  accepted: boolean;
  skipReason?: 'REGRESSIVE_LAN_VERSION' | 'STALE_EPOCH_DURING_MUTATION';
  orders: PosOrden[];
  mesas: PosMesa[];
  remappedActiveOrderId: string | null;
  remappedSelectedItemId: string | null;
}

export interface PendingOrderIntentStore {
  getCurrentEpoch(): number;
  bumpEpoch(): number;

  observeLanVersion(version: number | null | undefined, fromSelfMutation?: boolean): boolean;
  getHighestLanVersion(): number;
  shouldAcceptSnapshotForEpoch(meta: {
    requestEpoch: number;
    requestStartedAtMs: number;
    incomingLanVersion?: number | null;
    source: ReconcileSnapshotInput['source'];
  }): boolean;

  beginOrderMutation(orderKey: string, nowMs?: number): { epoch: number; token: string };
  endOrderMutation(
    orderKey: string,
    token: string,
    opts?: { settleMs?: number; failed4xx?: boolean; nowMs?: number }
  ): void;
  isOrderProtected(orderKey: string, nowMs?: number): boolean;

  registerIdAlias(fromId: string, toId: string, kind: 'ORDER' | 'ITEM'): void;
  resolveCanonicalOrderId(id: string | null | undefined): string | null;
  resolveCanonicalItemId(id: string | null | undefined): string | null;
  areEquivalentOrderIds(a: string | null | undefined, b: string | null | undefined): boolean;

  markOrderDeleted(
    orderId: string,
    reason: TombstoneEntry['reason'],
    ttlMs?: number,
    nowMs?: number
  ): void;
  markItemDeleted(params: {
    itemId: string;
    orderId?: string;
    groupInstanceId?: string | null;
    ttlMs?: number;
    nowMs?: number;
  }): void;
  recordPendingCreatedOrder(order: PosOrden, settleMs?: number, nowMs?: number): void;
  recordPendingCreatedItem(
    orderId: string,
    item: PosOrdenItem,
    settleMs?: number,
    nowMs?: number
  ): void;
  recordOrderPatch(
    orderId: string,
    patch: Partial<PosOrden>,
    settleMs?: number,
    nowMs?: number
  ): void;
  recordItemPatch(
    orderId: string,
    itemId: string,
    patch: Partial<PosOrdenItem>,
    settleMs?: number,
    nowMs?: number
  ): void;
  recordMesaPatch(
    mesaNumero: number,
    patch: Partial<PosMesa>,
    settleMs?: number,
    nowMs?: number
  ): void;

  rollbackIntentOn4xx(params: { orderId?: string; itemId?: string; mesaNumero?: number }): void;

  reconcileIncomingOrdersSnapshot(
    input: ReconcileSnapshotInput,
    focus?: { activeOrderId?: string | null; selectedItemId?: string | null }
  ): ReconcileSnapshotResult;

  pruneExpired(nowMs?: number): void;
}

interface PendingCreatedOrderEntry {
  order: PosOrden;
  epoch: number;
  createdAtMs: number;
  settleUntilMs: number;
}

interface PendingCreatedItemEntry {
  orderKey: string;
  item: PosOrdenItem;
  epoch: number;
  createdAtMs: number;
  settleUntilMs: number;
}

interface AliasGraph {
  edges: Map<string, Set<string>>;
  rank: Map<string, number>;
}

function getIdPriority(id: string): number {
  const trimmed = id.trim();
  if (!trimmed) return 0;
  if (trimmed.startsWith('temp-')) return 1;
  if (trimmed.startsWith('off-ord-') || trimmed.startsWith('off-item-') || trimmed.startsWith('lan-')) {
    return 2;
  }
  return 3;
}

function getGroupInstanceId(item: PosOrdenItem): string | null {
  const raw = (item as PosOrdenItem & { grupo_instancia_id?: string | null }).grupo_instancia_id;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function valuesMatch(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a == null && b == null) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a === 'object' && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function doesObjectConverge<T extends object>(target: T, patch: Partial<T>): boolean {
  const record = target as Record<string, unknown>;
  for (const [key, expected] of Object.entries(patch)) {
    if (expected === undefined) continue;
    if (!valuesMatch(record[key], expected)) {
      return false;
    }
  }
  return true;
}

function createAliasGraph(): AliasGraph {
  return {
    edges: new Map(),
    rank: new Map(),
  };
}

function addAliasEdge(graph: AliasGraph, fromId: string, toId: string, seq: number): void {
  const from = fromId.trim();
  const to = toId.trim();
  if (!from || !to) return;
  if (!graph.rank.has(from)) graph.rank.set(from, seq);
  // Always bump target rank so newer promotions win within the same priority tier
  graph.rank.set(to, seq + 1);
  if (from === to) return;

  let fromSet = graph.edges.get(from);
  if (!fromSet) {
    fromSet = new Set();
    graph.edges.set(from, fromSet);
  }
  fromSet.add(to);

  let toSet = graph.edges.get(to);
  if (!toSet) {
    toSet = new Set();
    graph.edges.set(to, toSet);
  }
  toSet.add(from);
}

function resolveCanonicalFromGraph(graph: AliasGraph, id: string | null | undefined): string | null {
  if (typeof id !== 'string') return null;
  const start = id.trim();
  if (!start) return null;
  if (!graph.edges.has(start)) return start;

  const visited = new Set<string>([start]);
  const queue: string[] = [start];
  let best = start;
  let bestPriority = getIdPriority(start);
  let bestRank = graph.rank.get(start) ?? 0;

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const neighbors = graph.edges.get(curr);
    if (!neighbors) continue;
    neighbors.forEach((next) => {
      if (visited.has(next)) return;
      visited.add(next);
      queue.push(next);

      const prio = getIdPriority(next);
      const r = graph.rank.get(next) ?? 0;
      if (prio > bestPriority || (prio === bestPriority && r > bestRank)) {
        best = next;
        bestPriority = prio;
        bestRank = r;
      }
    });
  }

  return best;
}

export function createPendingOrderIntentStore(): PendingOrderIntentStore {
  let currentEpoch = 1;
  let highestLanVersion = 0;
  let selfLanVersions = new Set<number>();
  let tokenCounter = 0;
  let aliasSeq = 0;

  const orderAliases = createAliasGraph();
  const itemAliases = createAliasGraph();

  const inFlightByOrder = new Map<string, Set<string>>();
  const settleUntilByOrder = new Map<string, number>();

  const deletedOrders = new Map<string, TombstoneEntry>();
  const deletedItems = new Map<string, TombstoneEntry>();
  const deletedGroupInstanceIds = new Map<string, TombstoneEntry>();

  const pendingCreatedOrders = new Map<string, PendingCreatedOrderEntry>();
  const pendingCreatedItemsByOrder = new Map<string, Map<string, PendingCreatedItemEntry>>();
  const patchedOrdersById = new Map<string, OrderFieldOverlay>();
  const patchedItemsById = new Map<string, ItemFieldOverlay>();
  const patchedMesasByNumero = new Map<number, MesaFieldOverlay>();

  const canonOrder = (id: string): string => resolveCanonicalFromGraph(orderAliases, id) ?? id.trim();
  const canonItem = (id: string): string => resolveCanonicalFromGraph(itemAliases, id) ?? id.trim();

  function hasAnyActiveInFlightMutation(): boolean {
    let active = false;
    inFlightByOrder.forEach((tokens) => {
      if (tokens.size > 0) active = true;
    });
    return active;
  }

  function migrateOrderKey(oldKey: string, newKey: string): void {
    if (!oldKey || !newKey || oldKey === newKey) return;

    const oldTokens = inFlightByOrder.get(oldKey);
    if (oldTokens) {
      let targetTokens = inFlightByOrder.get(newKey);
      if (!targetTokens) {
        targetTokens = new Set();
        inFlightByOrder.set(newKey, targetTokens);
      }
      oldTokens.forEach((t) => targetTokens!.add(t));
      inFlightByOrder.delete(oldKey);
    }

    const oldSettle = settleUntilByOrder.get(oldKey);
    if (oldSettle !== undefined) {
      const prevSettle = settleUntilByOrder.get(newKey) ?? 0;
      settleUntilByOrder.set(newKey, Math.max(prevSettle, oldSettle));
      settleUntilByOrder.delete(oldKey);
    }

    const oldTomb = deletedOrders.get(oldKey);
    if (oldTomb) {
      deletedOrders.set(newKey, { ...oldTomb, id: newKey });
      deletedOrders.delete(oldKey);
    }

    const oldCreated = pendingCreatedOrders.get(oldKey);
    if (oldCreated) {
      pendingCreatedOrders.set(newKey, {
        ...oldCreated,
        order: { ...oldCreated.order, id: newKey },
      });
      pendingCreatedOrders.delete(oldKey);
    }

    const oldCreatedItems = pendingCreatedItemsByOrder.get(oldKey);
    if (oldCreatedItems) {
      let targetMap = pendingCreatedItemsByOrder.get(newKey);
      if (!targetMap) {
        targetMap = new Map();
        pendingCreatedItemsByOrder.set(newKey, targetMap);
      }
      oldCreatedItems.forEach((entry, itemId) => {
        targetMap!.set(itemId, {
          ...entry,
          orderKey: newKey,
          item: { ...entry.item, orden_id: newKey },
        });
      });
      pendingCreatedItemsByOrder.delete(oldKey);
    }

    const oldPatch = patchedOrdersById.get(oldKey);
    if (oldPatch) {
      const existingNew = patchedOrdersById.get(newKey);
      if (!existingNew || oldPatch.updatedAtMs >= existingNew.updatedAtMs) {
        patchedOrdersById.set(newKey, {
          ...oldPatch,
          orderKey: newKey,
          patch: existingNew ? { ...existingNew.patch, ...oldPatch.patch } : oldPatch.patch,
        });
      }
      patchedOrdersById.delete(oldKey);
    }

    patchedItemsById.forEach((overlay) => {
      if (overlay.orderKey === oldKey) {
        overlay.orderKey = newKey;
      }
    });
  }

  function migrateItemKey(oldKey: string, newKey: string): void {
    if (!oldKey || !newKey || oldKey === newKey) return;

    const oldTomb = deletedItems.get(oldKey);
    if (oldTomb) {
      deletedItems.set(newKey, { ...oldTomb, id: newKey });
      deletedItems.delete(oldKey);
    }

    pendingCreatedItemsByOrder.forEach((itemsMap) => {
      const entry = itemsMap.get(oldKey);
      if (entry) {
        itemsMap.set(newKey, {
          ...entry,
          item: { ...entry.item, id: newKey },
        });
        itemsMap.delete(oldKey);
      }
    });

    const oldPatch = patchedItemsById.get(oldKey);
    if (oldPatch) {
      const existingNew = patchedItemsById.get(newKey);
      if (!existingNew || oldPatch.updatedAtMs >= existingNew.updatedAtMs) {
        patchedItemsById.set(newKey, {
          ...oldPatch,
          itemKey: newKey,
          patch: existingNew ? { ...existingNew.patch, ...oldPatch.patch } : oldPatch.patch,
        });
      }
      patchedItemsById.delete(oldKey);
    }
  }

  function isOrderTombstoned(orderId: string, nowMs: number): boolean {
    const cId = canonOrder(orderId);
    const t1 = deletedOrders.get(cId);
    if (t1 && nowMs < t1.expiresAtMs) return true;
    const t2 = deletedOrders.get(orderId.trim());
    if (t2 && nowMs < t2.expiresAtMs) return true;
    return false;
  }

  function isItemTombstoned(item: PosOrdenItem, nowMs: number): boolean {
    const cId = canonItem(item.id);
    const t1 = deletedItems.get(cId);
    if (t1 && nowMs < t1.expiresAtMs) return true;
    const t2 = deletedItems.get(item.id.trim());
    if (t2 && nowMs < t2.expiresAtMs) return true;
    const gid = getGroupInstanceId(item);
    if (gid) {
      const tg = deletedGroupInstanceIds.get(gid);
      if (tg && nowMs < tg.expiresAtMs) return true;
    }
    return false;
  }

  function isOrderProtected(orderKey: string, nowMs = Date.now()): boolean {
    const key = canonOrder(orderKey);
    const tokens = inFlightByOrder.get(key);
    if (tokens && tokens.size > 0) return true;
    const settleUntil = settleUntilByOrder.get(key) ?? 0;
    return nowMs < settleUntil;
  }

  function pruneExpired(nowMs = Date.now()): void {
    settleUntilByOrder.forEach((v, k) => {
      if (nowMs >= v) settleUntilByOrder.delete(k);
    });
    deletedOrders.forEach((v, k) => {
      if (nowMs >= v.expiresAtMs) deletedOrders.delete(k);
    });
    deletedItems.forEach((v, k) => {
      if (nowMs >= v.expiresAtMs) deletedItems.delete(k);
    });
    deletedGroupInstanceIds.forEach((v, k) => {
      if (nowMs >= v.expiresAtMs) deletedGroupInstanceIds.delete(k);
    });
    pendingCreatedOrders.forEach((v, k) => {
      if (!isOrderProtected(k, nowMs) && nowMs >= v.settleUntilMs) {
        pendingCreatedOrders.delete(k);
      }
    });
    pendingCreatedItemsByOrder.forEach((itemsMap, orderKey) => {
      itemsMap.forEach((entry, itemId) => {
        if (!isOrderProtected(orderKey, nowMs) && nowMs >= entry.settleUntilMs) {
          itemsMap.delete(itemId);
        }
      });
      if (itemsMap.size === 0) pendingCreatedItemsByOrder.delete(orderKey);
    });
    patchedOrdersById.forEach((v, k) => {
      if (!isOrderProtected(k, nowMs) && nowMs >= v.settleUntilMs) {
        patchedOrdersById.delete(k);
      }
    });
    patchedItemsById.forEach((v, k) => {
      if (!isOrderProtected(v.orderKey, nowMs) && nowMs >= v.settleUntilMs) {
        patchedItemsById.delete(k);
      }
    });
    patchedMesasByNumero.forEach((v, k) => {
      if (nowMs >= v.settleUntilMs) {
        patchedMesasByNumero.delete(k);
      }
    });
  }

  return {
    getCurrentEpoch: () => currentEpoch,

    bumpEpoch: () => {
      currentEpoch += 1;
      return currentEpoch;
    },

    observeLanVersion: (version, fromSelfMutation = false) => {
      if (typeof version !== 'number' || !Number.isFinite(version) || version <= 0) {
        return false;
      }
      if (fromSelfMutation) {
        selfLanVersions.add(version);
        if (selfLanVersions.size > 64) {
          const oldest = selfLanVersions.values().next().value;
          if (oldest !== undefined) selfLanVersions.delete(oldest);
        }
      }
      if (version > highestLanVersion) {
        highestLanVersion = version;
        return true;
      }
      return false;
    },

    getHighestLanVersion: () => highestLanVersion,

    shouldAcceptSnapshotForEpoch: (meta) => {
      if (
        typeof meta.incomingLanVersion === 'number' &&
        Number.isFinite(meta.incomingLanVersion) &&
        meta.incomingLanVersion < highestLanVersion
      ) {
        return false;
      }
      if (
        meta.source !== 'MUTATION_RESPONSE' &&
        meta.requestEpoch < currentEpoch &&
        hasAnyActiveInFlightMutation()
      ) {
        return false;
      }
      return true;
    },

    beginOrderMutation: (orderKey, _nowMs = Date.now()) => {
      const key = canonOrder(orderKey);
      currentEpoch += 1;
      tokenCounter += 1;
      const token = `mut-${currentEpoch}-${tokenCounter}`;
      let set = inFlightByOrder.get(key);
      if (!set) {
        set = new Set();
        inFlightByOrder.set(key, set);
      }
      set.add(token);
      return { epoch: currentEpoch, token };
    },

    endOrderMutation: (orderKey, token, opts) => {
      const nowMs = opts?.nowMs ?? Date.now();
      const settleMs = opts?.settleMs ?? DEFAULT_SETTLE_WINDOW_MS;
      const key = canonOrder(orderKey);

      const set = inFlightByOrder.get(key);
      if (set) {
        set.delete(token);
        if (set.size === 0) inFlightByOrder.delete(key);
      }
      // Also clean raw key in case an alias wasn't migrated
      const rawKey = orderKey.trim();
      if (rawKey !== key) {
        const rawSet = inFlightByOrder.get(rawKey);
        if (rawSet) {
          rawSet.delete(token);
          if (rawSet.size === 0) inFlightByOrder.delete(rawKey);
        }
      }

      if (!opts?.failed4xx && settleMs > 0) {
        const prev = settleUntilByOrder.get(key) ?? 0;
        settleUntilByOrder.set(key, Math.max(prev, nowMs + settleMs));
      }
    },

    isOrderProtected,

    registerIdAlias: (fromId, toId, kind) => {
      const from = fromId.trim();
      const to = toId.trim();
      if (!from || !to || from === to) return;
      aliasSeq += 2;

      if (kind === 'ORDER') {
        const prevFromCanon = canonOrder(from);
        const prevToCanon = canonOrder(to);
        addAliasEdge(orderAliases, from, to, aliasSeq);
        const newCanon = canonOrder(to);
        migrateOrderKey(from, newCanon);
        migrateOrderKey(to, newCanon);
        migrateOrderKey(prevFromCanon, newCanon);
        migrateOrderKey(prevToCanon, newCanon);
      } else {
        const prevFromCanon = canonItem(from);
        const prevToCanon = canonItem(to);
        addAliasEdge(itemAliases, from, to, aliasSeq);
        const newCanon = canonItem(to);
        migrateItemKey(from, newCanon);
        migrateItemKey(to, newCanon);
        migrateItemKey(prevFromCanon, newCanon);
        migrateItemKey(prevToCanon, newCanon);
      }
    },

    resolveCanonicalOrderId: (id) => resolveCanonicalFromGraph(orderAliases, id),

    resolveCanonicalItemId: (id) => resolveCanonicalFromGraph(itemAliases, id),

    areEquivalentOrderIds: (a, b) => {
      const ca = resolveCanonicalFromGraph(orderAliases, a);
      const cb = resolveCanonicalFromGraph(orderAliases, b);
      if (!ca || !cb) return false;
      return ca === cb;
    },

    markOrderDeleted: (orderId, reason, ttlMs = DEFAULT_TOMBSTONE_TTL_MS, nowMs = Date.now()) => {
      const key = canonOrder(orderId);
      if (!key) return;
      deletedOrders.set(key, {
        id: key,
        reason,
        epoch: currentEpoch,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + ttlMs,
        orderId: key,
      });
      pendingCreatedOrders.delete(key);
      pendingCreatedItemsByOrder.delete(key);
      patchedOrdersById.delete(key);
    },

    markItemDeleted: ({
      itemId,
      orderId,
      groupInstanceId,
      ttlMs = DEFAULT_TOMBSTONE_TTL_MS,
      nowMs = Date.now(),
    }) => {
      const key = canonItem(itemId);
      const cOrder = orderId ? canonOrder(orderId) : undefined;
      const cleanGid = typeof groupInstanceId === 'string' && groupInstanceId.trim()
        ? groupInstanceId.trim()
        : null;
      const entry: TombstoneEntry = {
        id: key,
        reason: 'DELETED',
        epoch: currentEpoch,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + ttlMs,
        orderId: cOrder,
        groupInstanceId: cleanGid,
      };
      if (key) {
        deletedItems.set(key, entry);
        patchedItemsById.delete(key);
      }
      if (cleanGid) {
        deletedGroupInstanceIds.set(cleanGid, entry);
      }
      if (cOrder) {
        const orderItems = pendingCreatedItemsByOrder.get(cOrder);
        if (orderItems) {
          orderItems.delete(key);
          if (cleanGid) {
            orderItems.forEach((v, k) => {
              if (getGroupInstanceId(v.item) === cleanGid) {
                orderItems!.delete(k);
              }
            });
          }
          if (orderItems.size === 0) pendingCreatedItemsByOrder.delete(cOrder);
        }
      }
    },

    recordPendingCreatedOrder: (
      order,
      settleMs = DEFAULT_SETTLE_WINDOW_MS,
      nowMs = Date.now()
    ) => {
      const key = canonOrder(order.id);
      if (!key) return;
      pendingCreatedOrders.set(key, {
        order: { ...order, id: key },
        epoch: currentEpoch,
        createdAtMs: nowMs,
        settleUntilMs: nowMs + settleMs,
      });
      const prevSettle = settleUntilByOrder.get(key) ?? 0;
      settleUntilByOrder.set(key, Math.max(prevSettle, nowMs + settleMs));
    },

    recordPendingCreatedItem: (
      orderId,
      item,
      settleMs = DEFAULT_SETTLE_WINDOW_MS,
      nowMs = Date.now()
    ) => {
      const oKey = canonOrder(orderId);
      const iKey = canonItem(item.id);
      if (!oKey || !iKey) return;
      let orderItems = pendingCreatedItemsByOrder.get(oKey);
      if (!orderItems) {
        orderItems = new Map();
        pendingCreatedItemsByOrder.set(oKey, orderItems);
      }
      orderItems.set(iKey, {
        orderKey: oKey,
        item: { ...item, id: iKey, orden_id: oKey },
        epoch: currentEpoch,
        createdAtMs: nowMs,
        settleUntilMs: nowMs + settleMs,
      });
      const prevSettle = settleUntilByOrder.get(oKey) ?? 0;
      settleUntilByOrder.set(oKey, Math.max(prevSettle, nowMs + settleMs));
    },

    recordOrderPatch: (orderId, patch, settleMs = DEFAULT_SETTLE_WINDOW_MS, nowMs = Date.now()) => {
      const key = canonOrder(orderId);
      if (!key) return;
      const existing = patchedOrdersById.get(key);
      patchedOrdersById.set(key, {
        orderKey: key,
        epoch: currentEpoch,
        updatedAtMs: nowMs,
        settleUntilMs: Math.max(existing?.settleUntilMs ?? 0, nowMs + settleMs),
        patch: existing ? { ...existing.patch, ...patch } : { ...patch },
      });
    },

    recordItemPatch: (
      orderId,
      itemId,
      patch,
      settleMs = DEFAULT_SETTLE_WINDOW_MS,
      nowMs = Date.now()
    ) => {
      const oKey = canonOrder(orderId);
      const iKey = canonItem(itemId);
      if (!oKey || !iKey) return;
      const existing = patchedItemsById.get(iKey);
      patchedItemsById.set(iKey, {
        itemKey: iKey,
        orderKey: oKey,
        epoch: currentEpoch,
        updatedAtMs: nowMs,
        settleUntilMs: Math.max(existing?.settleUntilMs ?? 0, nowMs + settleMs),
        patch: existing ? { ...existing.patch, ...patch } : { ...patch },
      });
    },

    recordMesaPatch: (
      mesaNumero,
      patch,
      settleMs = DEFAULT_SETTLE_WINDOW_MS,
      nowMs = Date.now()
    ) => {
      const existing = patchedMesasByNumero.get(mesaNumero);
      patchedMesasByNumero.set(mesaNumero, {
        mesaNumero,
        epoch: currentEpoch,
        updatedAtMs: nowMs,
        settleUntilMs: Math.max(existing?.settleUntilMs ?? 0, nowMs + settleMs),
        patch: existing ? { ...existing.patch, ...patch } : { ...patch },
      });
    },

    rollbackIntentOn4xx: ({ orderId, itemId, mesaNumero }) => {
      if (itemId) {
        const iKey = canonItem(itemId);
        patchedItemsById.delete(iKey);
        if (orderId) {
          const oKey = canonOrder(orderId);
          const map = pendingCreatedItemsByOrder.get(oKey);
          if (map) {
            map.delete(iKey);
            if (map.size === 0) pendingCreatedItemsByOrder.delete(oKey);
          }
        } else {
          pendingCreatedItemsByOrder.forEach((map, oKey) => {
            map.delete(iKey);
            if (map.size === 0) pendingCreatedItemsByOrder.delete(oKey);
          });
        }
      }
      if (orderId && !itemId) {
        const oKey = canonOrder(orderId);
        pendingCreatedOrders.delete(oKey);
        pendingCreatedItemsByOrder.delete(oKey);
        patchedOrdersById.delete(oKey);
        settleUntilByOrder.delete(oKey);
      }
      if (typeof mesaNumero === 'number') {
        patchedMesasByNumero.delete(mesaNumero);
      }
    },

    reconcileIncomingOrdersSnapshot: (input, focus) => {
      const nowMs = input.nowMs ?? Date.now();
      pruneExpired(nowMs);

      const remappedActiveOrderId = focus?.activeOrderId
        ? canonOrder(focus.activeOrderId)
        : null;
      const remappedSelectedItemId = focus?.selectedItemId
        ? canonItem(focus.selectedItemId)
        : null;

      if (
        typeof input.incomingLanVersion === 'number' &&
        Number.isFinite(input.incomingLanVersion) &&
        input.incomingLanVersion < highestLanVersion
      ) {
        return {
          accepted: false,
          skipReason: 'REGRESSIVE_LAN_VERSION',
          orders: input.currentOrders,
          mesas: input.incomingMesas ?? input.currentMesas ?? [],
          remappedActiveOrderId,
          remappedSelectedItemId,
        };
      }

      if (
        input.source !== 'MUTATION_RESPONSE' &&
        input.requestEpoch < currentEpoch &&
        hasAnyActiveInFlightMutation()
      ) {
        return {
          accepted: false,
          skipReason: 'STALE_EPOCH_DURING_MUTATION',
          orders: input.currentOrders,
          mesas: input.incomingMesas ?? input.currentMesas ?? [],
          remappedActiveOrderId,
          remappedSelectedItemId,
        };
      }

      if (typeof input.incomingLanVersion === 'number' && Number.isFinite(input.incomingLanVersion)) {
        if (input.incomingLanVersion > highestLanVersion) {
          highestLanVersion = input.incomingLanVersion;
        }
      }

      const reconciledById = new Map<string, PosOrden>();

      const reconcileItems = (orderKey: string, rawItems: PosOrdenItem[]): PosOrdenItem[] => {
        const itemsById = new Map<string, PosOrdenItem>();
        const orderProtected = isOrderProtected(orderKey, nowMs);

        for (const rawItem of rawItems) {
          if (isItemTombstoned(rawItem, nowMs)) continue;
          const cItemId = canonItem(rawItem.id);
          let nextItem: PosOrdenItem = {
            ...rawItem,
            id: cItemId,
            orden_id: orderKey,
          };

          // Clear pendingCreatedItem if server now includes it
          const pendingMap = pendingCreatedItemsByOrder.get(orderKey);
          if (pendingMap?.has(cItemId)) {
            pendingMap.delete(cItemId);
            if (pendingMap.size === 0) pendingCreatedItemsByOrder.delete(orderKey);
          }

          const itemOverlay = patchedItemsById.get(cItemId);
          if (itemOverlay) {
            const converged = doesObjectConverge(nextItem, itemOverlay.patch);
            if (converged && !orderProtected) {
              patchedItemsById.delete(cItemId);
            } else if (
              (orderProtected || nowMs < itemOverlay.settleUntilMs) &&
              (input.requestStartedAtMs <= itemOverlay.updatedAtMs || orderProtected)
            ) {
              nextItem = { ...nextItem, ...itemOverlay.patch, id: cItemId, orden_id: orderKey };
            }
          }

          itemsById.set(cItemId, nextItem);
        }

        // Inject pending created items that haven't arrived in incoming snapshot yet
        const pendingMap = pendingCreatedItemsByOrder.get(orderKey);
        if (pendingMap) {
          pendingMap.forEach((entry, cItemId) => {
            if (itemsById.has(cItemId)) return;
            if (!orderProtected && nowMs >= entry.settleUntilMs) return;
            if (isItemTombstoned(entry.item, nowMs)) return;
            let itemToInject: PosOrdenItem = { ...entry.item, id: cItemId, orden_id: orderKey };
            const itemOverlay = patchedItemsById.get(cItemId);
            if (itemOverlay) {
              itemToInject = { ...itemToInject, ...itemOverlay.patch, id: cItemId, orden_id: orderKey };
            }
            itemsById.set(cItemId, itemToInject);
          });
        }

        return Array.from(itemsById.values());
      };

      for (const rawOrd of input.incomingOrders) {
        if (isOrderTombstoned(rawOrd.id, nowMs)) continue;
        const cOrderId = canonOrder(rawOrd.id);

        // Server converged on pending creation
        if (pendingCreatedOrders.has(cOrderId)) {
          pendingCreatedOrders.delete(cOrderId);
        }

        const existing = reconciledById.get(cOrderId);
        const mergedRawItems = existing
          ? [...existing.items, ...(rawOrd.items ?? [])]
          : [...(rawOrd.items ?? [])];

        let nextOrder: PosOrden = {
          ...(existing ?? rawOrd),
          ...rawOrd,
          id: cOrderId,
          items: reconcileItems(cOrderId, mergedRawItems),
        };

        const orderProtected = isOrderProtected(cOrderId, nowMs);
        const orderOverlay = patchedOrdersById.get(cOrderId);
        if (orderOverlay) {
          const converged = doesObjectConverge(nextOrder, orderOverlay.patch);
          if (converged && !orderProtected) {
            patchedOrdersById.delete(cOrderId);
          } else if (
            (orderProtected || nowMs < orderOverlay.settleUntilMs) &&
            (input.requestStartedAtMs <= orderOverlay.updatedAtMs || orderProtected)
          ) {
            nextOrder = {
              ...nextOrder,
              ...orderOverlay.patch,
              id: cOrderId,
              items: nextOrder.items,
            };
          }
        }

        reconciledById.set(cOrderId, nextOrder);
      }

      // Inject pendingCreatedOrders not yet present in incomingOrders
      pendingCreatedOrders.forEach((entry, cOrderId) => {
        if (reconciledById.has(cOrderId)) return;
        if (isOrderTombstoned(cOrderId, nowMs)) return;
        if (!isOrderProtected(cOrderId, nowMs) && nowMs >= entry.settleUntilMs) return;

        let nextOrder: PosOrden = {
          ...entry.order,
          id: cOrderId,
          items: reconcileItems(cOrderId, entry.order.items ?? []),
        };
        const orderOverlay = patchedOrdersById.get(cOrderId);
        if (orderOverlay) {
          nextOrder = {
            ...nextOrder,
            ...orderOverlay.patch,
            id: cOrderId,
            items: nextOrder.items,
          };
        }
        reconciledById.set(cOrderId, nextOrder);
      });

      // Reconcile mesas
      const baseMesas = input.incomingMesas ?? input.currentMesas ?? [];
      const reconciledMesas: PosMesa[] = baseMesas.map((rawMesa) => {
        let nextMesa: PosMesa = { ...rawMesa };
        if (nextMesa.orden_activa_id) {
          const cOrdId = canonOrder(nextMesa.orden_activa_id);
          if (isOrderTombstoned(cOrdId, nowMs)) {
            nextMesa.orden_activa_id = null;
            nextMesa.estado = 'LIBRE';
            nextMesa.mesero_actual = null;
          } else {
            nextMesa.orden_activa_id = cOrdId;
          }
        }

        const mesaOverlay = patchedMesasByNumero.get(nextMesa.numero);
        if (mesaOverlay) {
          const mesaOrderProtected = nextMesa.orden_activa_id
            ? isOrderProtected(nextMesa.orden_activa_id, nowMs)
            : false;
          const converged = doesObjectConverge(nextMesa, mesaOverlay.patch);
          if (converged && !mesaOrderProtected) {
            patchedMesasByNumero.delete(nextMesa.numero);
          } else if (
            nowMs < mesaOverlay.settleUntilMs &&
            (input.requestStartedAtMs <= mesaOverlay.updatedAtMs || mesaOrderProtected)
          ) {
            nextMesa = { ...nextMesa, ...mesaOverlay.patch };
          }
        }

        return nextMesa;
      });

      return {
        accepted: true,
        orders: Array.from(reconciledById.values()),
        mesas: reconciledMesas,
        remappedActiveOrderId,
        remappedSelectedItemId,
      };
    },

    pruneExpired,
  };
}

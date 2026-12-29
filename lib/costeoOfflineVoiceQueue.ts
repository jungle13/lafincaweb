import {
  COSTEO_VOICE_TAB_META,
  formatBogotaExactTime,
  formatOfflineSavedTtsMessage,
  tryResolveOfflineCatalogDictation,
  type CosteoVoiceTabKey,
  type ResolvedVoiceCommandResult,
  type ResolvedVoiceItem,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';
import {
  SUPER_ADMIN_USERNAMES,
  type CargoPermissions,
} from '@/lib/rbacPermissions';
import { sha256HexSafe } from '@/lib/sha256Pure';

export const COSTEO_VOICE_OFFLINE_DB_NAME = 'eliana_costeo_voice_offline_v1';
export const COSTEO_VOICE_OFFLINE_DB_VERSION = 1;
export const COLD_ROOM_FETCH_TIMEOUT_MS = 3500;
export const COSTEO_VOICE_OUTBOX_CHANGED_EVENT = 'eliana:costeo-voice-outbox-changed';

const SNAPSHOT_STORE = 'snapshots';
const OUTBOX_STORE = 'voice_outbox';

export interface OfflineCosteoUserRecord {
  username: string;
  name: string;
  role: string;
  cargo?: string;
  permissions?: Partial<CargoPermissions> | null;
  passHash: string;
  pinHash?: string;
}

export interface OfflineCosteoSnapshot {
  key: 'catalog_snapshot';
  fecha: string;
  catalog: VoiceCatalogCandidate[];
  preciosVigentes: Record<string, { unitPrice?: number } | number>;
  savedAtIso: string;
}

export interface OfflineCosteoBatchMovimiento {
  tipo: string;
  insumo_id: string | null;
  nombre_insumo: string;
  categoria: string;
  cantidad: number;
  unidad: string;
  costo_unitario: number;
  total: number;
  observaciones: string;
  idempotency_key: string;
}

export type VoiceOutboxOpKind =
  | 'BATCH_INSERT_POS'
  | 'DELETE_ITEM'
  | 'DEFERRED_TRANSCRIPT'
  | 'DEFERRED_AUDIO';

export interface VoiceOutboxEntry {
  id: string;
  seq: number;
  kind: VoiceOutboxOpKind;
  idempotencyKey: string;
  fecha: string;
  activeTab: CosteoVoiceTabKey;
  uiTipo: string;
  horaExacta: string;
  createdAtIso: string;
  attempts: number;
  lastError?: string;
  movimientos?: OfflineCosteoBatchMovimiento[];
  registroIds?: string[];
  transcript?: string;
  audioBase64?: string;
  mimeType?: string;
  preciosVigentes?: Record<string, { unitPrice?: number } | number>;
}

export interface ColdRoomEnqueueParams {
  transcript?: string;
  audioBase64?: string;
  mimeType?: string;
  activeTab: CosteoVoiceTabKey;
  fecha: string;
  catalog?: VoiceCatalogCandidate[];
  preciosVigentes?: Record<string, { unitPrice?: number } | number>;
  recentEntries?: VoiceRecentEntry[];
  now?: Date | string | number;
  idempotencySeed?: string;
}

export interface ColdRoomEnqueueResult {
  route:
    | 'OFFLINE_FAST_CATALOG'
    | 'OFFLINE_LOCAL_COMMAND'
    | 'OFFLINE_UNDO'
    | 'OFFLINE_DEFERRED_NLU';
  queued: boolean;
  horaExacta: string;
  ttsMessage: string | null;
  result?: ResolvedVoiceCommandResult;
  outboxEntry?: VoiceOutboxEntry;
  localRegistroIds: string[];
}

export interface DrainVoiceOutboxOptions {
  baseUrl?: string;
  authToken?: string | null;
  fetchImpl?: typeof fetch;
  healthTimeoutMs?: number;
}

export interface DrainVoiceOutboxReport {
  ok: boolean;
  skippedOffline: boolean;
  processedCount: number;
  remainingCount: number;
  syncedMovimientos: unknown[];
  errors: string[];
}

// Respaldo en memoria para entornos sin IndexedDB (Node / Vitest / WebView privado restringido)
const memorySnapshots = new Map<string, unknown>();
const memoryOutbox = new Map<string, VoiceOutboxEntry>();
let memorySeqCounter = 0;

function generateOfflineUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function emitOutboxChanged(pendingCount: number): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(COSTEO_VOICE_OUTBOX_CHANGED_EVENT, {
          detail: { pendingCount },
        })
      );
    } catch {
      // Ignorar en entornos sin CustomEvent
    }
  }
}

function hasIndexedDbSupport(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openOfflineVoiceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDbSupport()) {
      reject(new Error('INDEXED_DB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(COSTEO_VOICE_OFFLINE_DB_NAME, COSTEO_VOICE_OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const store = db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
        store.createIndex('by_seq', 'seq', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('INDEXED_DB_OPEN_ERROR'));
  });
}

async function putSnapshotRecord(key: string, value: Record<string, unknown>): Promise<void> {
  const payload = { ...value, key };
  memorySnapshots.set(key, payload);
  if (!hasIndexedDbSupport()) return;
  try {
    const db = await openOfflineVoiceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE).put(payload);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Degradación silenciosa a memoria si IndexedDB está bloqueado
  }
}

async function getSnapshotRecord<T>(key: string): Promise<T | null> {
  if (hasIndexedDbSupport()) {
    try {
      const db = await openOfflineVoiceDb();
      const record = await new Promise<T | null>((resolve, reject) => {
        const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
        const req = tx.objectStore(SNAPSHOT_STORE).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => db.close();
      });
      if (record) {
        memorySnapshots.set(key, record);
        return record;
      }
    } catch {
      // Fallback a memoria
    }
  }
  return (memorySnapshots.get(key) as T | undefined) ?? null;
}

async function readAllOutboxEntriesRaw(): Promise<VoiceOutboxEntry[]> {
  if (hasIndexedDbSupport()) {
    try {
      const db = await openOfflineVoiceDb();
      const rows = await new Promise<VoiceOutboxEntry[]>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE, 'readonly');
        const req = tx.objectStore(OUTBOX_STORE).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as VoiceOutboxEntry[]) : []);
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => db.close();
      });
      memoryOutbox.clear();
      for (const row of rows) {
        memoryOutbox.set(row.id, row);
        if (row.seq > memorySeqCounter) memorySeqCounter = row.seq;
      }
      return rows.sort((a, b) => a.seq - b.seq);
    } catch {
      // Fallback a memoria
    }
  }
  return Array.from(memoryOutbox.values()).sort((a, b) => a.seq - b.seq);
}

async function writeOutboxEntryRaw(entry: VoiceOutboxEntry): Promise<void> {
  memoryOutbox.set(entry.id, entry);
  if (entry.seq > memorySeqCounter) memorySeqCounter = entry.seq;
  if (hasIndexedDbSupport()) {
    try {
      const db = await openOfflineVoiceDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE, 'readwrite');
        tx.objectStore(OUTBOX_STORE).put(entry);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      });
    } catch {
      // Permanece en memoria
    }
  }
  emitOutboxChanged(memoryOutbox.size);
}

async function deleteOutboxEntryRaw(id: string): Promise<void> {
  memoryOutbox.delete(id);
  if (hasIndexedDbSupport()) {
    try {
      const db = await openOfflineVoiceDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE, 'readwrite');
        tx.objectStore(OUTBOX_STORE).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      });
    } catch {
      // Ignorar
    }
  }
  emitOutboxChanged(memoryOutbox.size);
}

export async function clearAllOfflineVoiceData(): Promise<void> {
  memorySnapshots.clear();
  memoryOutbox.clear();
  memorySeqCounter = 0;
  if (hasIndexedDbSupport()) {
    try {
      const db = await openOfflineVoiceDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([SNAPSHOT_STORE, OUTBOX_STORE], 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).clear();
        tx.objectStore(OUTBOX_STORE).clear();
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      });
    } catch {
      // Ignorar
    }
  }
  emitOutboxChanged(0);
}

/**
 * Gate RBAC estricto (§5.1):
 * Solo permite acceso a Costeo por Voz si `role ∈ {'ADMIN', 'GESTOR', 'BODEGA'}`
 * o `permissions.acceso_admin_total || permissions.acceso_costeo`.
 * Rechaza meseros (`OPERATIVO_POS` solo con `acceso_comandas`) y perfiles sin costeo.
 */
export function canUserAccessCosteoVoice(
  user:
    | {
        username?: string | null;
        role?: string | null;
        permissions?: Partial<CargoPermissions> | null;
      }
    | null
    | undefined
): boolean {
  if (!user) return false;
  const uname = String(user.username || '')
    .trim()
    .toLowerCase();
  if ((SUPER_ADMIN_USERNAMES as readonly string[]).includes(uname)) {
    return true;
  }

  const role = String(user.role || '')
    .trim()
    .toUpperCase();
  if (role === 'ADMIN' || role === 'GESTOR') {
    return true;
  }

  const perms = user.permissions;
  if (perms && typeof perms === 'object') {
    if (Boolean(perms.acceso_admin_total) || Boolean(perms.acceso_costeo)) {
      return true;
    }
    if (perms.acceso_costeo === false && perms.acceso_admin_total === false) {
      return false;
    }
  }

  return role === 'BODEGA';
}

export async function authenticateOfflineCosteoUser(params: {
  username: string;
  secret: string;
  offlineUsers?: OfflineCosteoUserRecord[];
}): Promise<
  | { ok: true; user: OfflineCosteoUserRecord }
  | {
      ok: false;
      code: 'NO_OFFLINE_CACHE' | 'INVALID_CREDENTIALS' | 'FORBIDDEN_RBAC';
      error: string;
    }
> {
  const uname = String(params.username || '')
    .trim()
    .toLowerCase();
  const secret = String(params.secret || '').trim();

  if (!uname || !secret) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Ingresa usuario y contraseña o PIN.',
    };
  }

  const pool =
    Array.isArray(params.offlineUsers) && params.offlineUsers.length > 0
      ? params.offlineUsers
      : await loadOfflineCosteoUsers();

  if (pool.length === 0) {
    return {
      ok: false,
      code: 'NO_OFFLINE_CACHE',
      error: 'Sin usuarios cacheados para ingreso offline. Conéctate a Wi-Fi una primera vez.',
    };
  }

  const candidate = pool.find(
    (u) =>
      String(u.username || '')
        .trim()
        .toLowerCase() === uname
  );
  if (!candidate) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Usuario o contraseña incorrectos.',
    };
  }

  const [computedPassHash, computedPinHash] = await Promise.all([
    sha256HexSafe(`${uname}:${secret}`),
    sha256HexSafe(`pin:${uname}:${secret}`),
  ]);

  const matchesPass = Boolean(candidate.passHash && candidate.passHash === computedPassHash);
  const matchesPin = Boolean(candidate.pinHash && candidate.pinHash === computedPinHash);

  if (!matchesPass && !matchesPin) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Usuario o contraseña incorrectos.',
    };
  }

  if (!canUserAccessCosteoVoice(candidate)) {
    return {
      ok: false,
      code: 'FORBIDDEN_RBAC',
      error: 'Acceso restringido: tu perfil no cuenta con permiso de Costeo / Bodega.',
    };
  }

  return { ok: true, user: candidate };
}

export async function saveOfflineCosteoSnapshot(params: {
  fecha: string;
  catalog: VoiceCatalogCandidate[];
  preciosVigentes?: Record<string, { unitPrice?: number } | number>;
  offlineUsers?: OfflineCosteoUserRecord[];
}): Promise<void> {
  if (Array.isArray(params.catalog) && params.catalog.length > 0) {
    const record: OfflineCosteoSnapshot = {
      key: 'catalog_snapshot',
      fecha: params.fecha,
      catalog: params.catalog,
      preciosVigentes: params.preciosVigentes || {},
      savedAtIso: new Date().toISOString(),
    };
    await putSnapshotRecord('catalog_snapshot', record as unknown as Record<string, unknown>);
  }
  if (Array.isArray(params.offlineUsers) && params.offlineUsers.length > 0) {
    await saveOfflineCosteoUsers(params.offlineUsers);
  }
}

export async function loadOfflineCosteoSnapshot(): Promise<OfflineCosteoSnapshot | null> {
  return getSnapshotRecord<OfflineCosteoSnapshot>('catalog_snapshot');
}

export async function saveOfflineCosteoUsers(
  users: OfflineCosteoUserRecord[]
): Promise<void> {
  if (!Array.isArray(users) || users.length === 0) return;
  await putSnapshotRecord('offline_users', {
    users,
    savedAtIso: new Date().toISOString(),
  });
}

export async function loadOfflineCosteoUsers(): Promise<OfflineCosteoUserRecord[]> {
  const rec = await getSnapshotRecord<{ users?: OfflineCosteoUserRecord[] }>('offline_users');
  return Array.isArray(rec?.users) ? rec!.users : [];
}

export async function listVoiceOutboxEntries(): Promise<VoiceOutboxEntry[]> {
  return readAllOutboxEntriesRaw();
}

export async function getVoiceOutboxPendingCount(): Promise<number> {
  const all = await readAllOutboxEntriesRaw();
  return all.length;
}

export function stampFrozenHoraOnObservaciones(
  observaciones: string | undefined,
  frozenHoraExacta: string
): string {
  const raw = String(observaciones || '').trim();
  const tag = `[VOZ ${frozenHoraExacta}]`;
  if (!raw) return tag;
  if (/\[(?:VOZ\s+)?\d{2}:\d{2}:\d{2}\]/i.test(raw)) {
    return raw.replace(/\[(?:VOZ\s+)?\d{2}:\d{2}:\d{2}\]/gi, tag);
  }
  return `${raw} · ${tag}`;
}

export function buildOfflineBatchMovimientosFromResolved(params: {
  items: ResolvedVoiceItem[];
  activeTab: CosteoVoiceTabKey;
  frozenHoraExacta: string;
  idempotencyPrefix?: string;
}): OfflineCosteoBatchMovimiento[] {
  const uiTipo = COSTEO_VOICE_TAB_META[params.activeTab].uiTipo;
  const prefix = params.idempotencyPrefix || `voz-off-${generateOfflineUuid()}`;

  return params.items.map((item, idx) => {
    const idempKey =
      params.items.length === 1 && params.idempotencyPrefix
        ? params.idempotencyPrefix
        : `${prefix}-${idx}`;
    return {
      tipo: uiTipo,
      insumo_id: item.esPlatoVenta ? null : item.insumoId,
      nombre_insumo: item.nombre,
      categoria: item.categoria,
      cantidad: item.baseQty,
      unidad: item.baseUnit,
      costo_unitario: item.unitPrice,
      total: item.total,
      observaciones: stampFrozenHoraOnObservaciones(item.observaciones, params.frozenHoraExacta),
      idempotency_key: idempKey,
    };
  });
}

export async function enqueueVoiceOutboxOperation(
  input: Omit<VoiceOutboxEntry, 'id' | 'seq' | 'createdAtIso' | 'attempts'> & {
    id?: string;
  }
): Promise<{ entry: VoiceOutboxEntry; deduplicated: boolean }> {
  const existing = await readAllOutboxEntriesRaw();

  // Deduplicación estricta por idempotencyKey de operación o de movimientos
  const byOpKey = existing.find((e) => e.idempotencyKey === input.idempotencyKey);
  if (byOpKey) {
    return { entry: byOpKey, deduplicated: true };
  }

  if (input.kind === 'BATCH_INSERT_POS' && Array.isArray(input.movimientos)) {
    const existingMovKeys = new Set<string>();
    for (const row of existing) {
      for (const m of row.movimientos || []) {
        if (m.idempotency_key) existingMovKeys.add(m.idempotency_key);
      }
    }
    const freshMovs = input.movimientos.filter(
      (m) => !existingMovKeys.has(m.idempotency_key)
    );
    if (freshMovs.length === 0 && existing.length > 0) {
      const matchRow =
        existing.find((r) =>
          (r.movimientos || []).some((m) =>
            input.movimientos!.some((im) => im.idempotency_key === m.idempotency_key)
          )
        ) || existing[existing.length - 1];
      return { entry: matchRow, deduplicated: true };
    }
    input = { ...input, movimientos: freshMovs };
  }

  const maxSeq = existing.reduce((acc, row) => Math.max(acc, row.seq), memorySeqCounter);
  const nextSeq = maxSeq + 1;
  memorySeqCounter = nextSeq;

  const entry: VoiceOutboxEntry = {
    ...input,
    id: input.id || `vout-${nextSeq}-${generateOfflineUuid()}`,
    seq: nextSeq,
    createdAtIso: new Date().toISOString(),
    attempts: 0,
  };

  await writeOutboxEntryRaw(entry);
  return { entry, deduplicated: false };
}

export async function undoOfflineVoiceRegistros(params: {
  registroIds: string[];
  fecha: string;
  activeTab: CosteoVoiceTabKey;
  now?: Date | string | number;
}): Promise<{ removedLocalCount: number; queuedRemoteDeleteCount: number }> {
  const targetSet = new Set(params.registroIds.filter(Boolean));
  if (targetSet.size === 0) {
    return { removedLocalCount: 0, queuedRemoteDeleteCount: 0 };
  }

  const existing = await readAllOutboxEntriesRaw();
  const matchedLocalKeys = new Set<string>();

  for (const entry of existing) {
    if (entry.kind !== 'BATCH_INSERT_POS' || !Array.isArray(entry.movimientos)) continue;
    const kept = entry.movimientos.filter((m) => {
      if (targetSet.has(m.idempotency_key)) {
        matchedLocalKeys.add(m.idempotency_key);
        return false;
      }
      return true;
    });
    if (kept.length === 0) {
      await deleteOutboxEntryRaw(entry.id);
    } else if (kept.length !== entry.movimientos.length) {
      await writeOutboxEntryRaw({ ...entry, movimientos: kept });
    }
  }

  const remoteIds = params.registroIds.filter(
    (id) => id && !matchedLocalKeys.has(id) && !id.startsWith('voz-off-')
  );

  if (remoteIds.length > 0) {
    const horaExacta = formatBogotaExactTime(params.now);
    await enqueueVoiceOutboxOperation({
      kind: 'DELETE_ITEM',
      idempotencyKey: `voz-del-${remoteIds.slice().sort().join('_')}`,
      fecha: params.fecha,
      activeTab: params.activeTab,
      uiTipo: COSTEO_VOICE_TAB_META[params.activeTab].uiTipo,
      horaExacta,
      registroIds: remoteIds,
    });
  }

  return {
    removedLocalCount: matchedLocalKeys.size,
    queuedRemoteDeleteCount: remoteIds.length,
  };
}

export async function fetchWithColdRoomTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = COLD_ROOM_FETCH_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function isColdRoomNetworkFailure(errOrStatus: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (typeof errOrStatus === 'number') {
    return errOrStatus === 0 || errOrStatus === 408 || errOrStatus === 502 || errOrStatus === 503 || errOrStatus === 504;
  }
  if (errOrStatus instanceof Error) {
    const name = String(errOrStatus.name || '').toLowerCase();
    const msg = String(errOrStatus.message || '').toLowerCase();
    if (
      name === 'aborterror' ||
      name === 'timeouterror' ||
      msg.includes('abort') ||
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed') ||
      msg.includes('offline')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Enrutador resiliente de cuarto frío (§5.4.2):
 * - Ruta A: resuelve dictado estándar en <5ms contra `catalogo_insumos` cacheado y encola `BATCH_INSERT_POS`.
 * - Ruta B: difiere transcripción compleja o `audioBase64` en `voice_outbox` congelando `fecha`, `activeTab` y `horaExacta`.
 */
export async function enqueueOfflineColdRoomTurn(
  params: ColdRoomEnqueueParams
): Promise<ColdRoomEnqueueResult> {
  const horaExacta = formatBogotaExactTime(params.now);
  const cachedSnapshot =
    !params.catalog || params.catalog.length === 0
      ? await loadOfflineCosteoSnapshot()
      : null;

  const catalog =
    params.catalog && params.catalog.length > 0
      ? params.catalog
      : cachedSnapshot?.catalog || [];
  const preciosVigentes =
    params.preciosVigentes || cachedSnapshot?.preciosVigentes || {};

  const transcript = String(params.transcript || '').trim();

  // Ruta A: Dictado estándar por texto contra snapshot local
  if (transcript && !params.audioBase64) {
    const localResolved = tryResolveOfflineCatalogDictation(
      transcript,
      {
        activeTab: params.activeTab,
        fecha: params.fecha,
        catalog,
        preciosVigentes,
        recentEntries: params.recentEntries,
        now: params.now,
      },
      { announceOfflineSave: true }
    );

    if (localResolved) {
      const targetTab = localResolved.targetTab || params.activeTab;

      if (localResolved.intent === 'ADD_ITEMS' && localResolved.items.length > 0) {
        const seed = params.idempotencySeed || `voz-off-${generateOfflineUuid()}`;
        const movimientos = buildOfflineBatchMovimientosFromResolved({
          items: localResolved.items,
          activeTab: targetTab,
          frozenHoraExacta: horaExacta,
          idempotencyPrefix: seed,
        });

        const { entry } = await enqueueVoiceOutboxOperation({
          kind: 'BATCH_INSERT_POS',
          idempotencyKey: seed,
          fecha: params.fecha,
          activeTab: targetTab,
          uiTipo: COSTEO_VOICE_TAB_META[targetTab].uiTipo,
          horaExacta,
          movimientos,
        });

        const tts = formatOfflineSavedTtsMessage(localResolved, targetTab);
        localResolved.ttsMessage = tts;

        return {
          route: 'OFFLINE_FAST_CATALOG',
          queued: true,
          horaExacta,
          ttsMessage: tts,
          result: localResolved,
          outboxEntry: entry,
          localRegistroIds: movimientos.map((m) => m.idempotency_key),
        };
      }

      if (localResolved.intent === 'UNDO_LAST') {
        if (localResolved.undoRegistroIds.length > 0) {
          await undoOfflineVoiceRegistros({
            registroIds: localResolved.undoRegistroIds,
            fecha: params.fecha,
            activeTab: params.activeTab,
            now: params.now,
          });
        }
        return {
          route: 'OFFLINE_UNDO',
          queued: false,
          horaExacta,
          ttsMessage: localResolved.ttsMessage,
          result: localResolved,
          localRegistroIds: [],
        };
      }

      // SWITCH_TAB, WHERE_AM_I, READ_LAST, PAUSE, IGNORE_CHATTER
      return {
        route: 'OFFLINE_LOCAL_COMMAND',
        queued: false,
        horaExacta,
        ttsMessage: localResolved.ttsMessage,
        result: localResolved,
        localRegistroIds: [],
      };
    }
  }

  // Ruta B: Frase compleja o audio diferido para procesar con Gemini al salir del cuarto frío
  const defKey = params.idempotencySeed || `voz-def-${generateOfflineUuid()}`;
  const kind: VoiceOutboxOpKind = params.audioBase64 ? 'DEFERRED_AUDIO' : 'DEFERRED_TRANSCRIPT';

  const { entry } = await enqueueVoiceOutboxOperation({
    kind,
    idempotencyKey: defKey,
    fecha: params.fecha,
    activeTab: params.activeTab,
    uiTipo: COSTEO_VOICE_TAB_META[params.activeTab].uiTipo,
    horaExacta,
    transcript: transcript || undefined,
    audioBase64: params.audioBase64 || undefined,
    mimeType: params.mimeType || undefined,
    preciosVigentes,
  });

  return {
    route: 'OFFLINE_DEFERRED_NLU',
    queued: true,
    horaExacta,
    ttsMessage: 'Sin Wi-Fi. Guardado en cola para procesar al salir.',
    outboxEntry: entry,
    localRegistroIds: [],
  };
}

let activeDrainPromise: Promise<DrainVoiceOutboxReport> | null = null;

function buildAuthHeaders(authToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (authToken && authToken.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
}

async function runVoiceOutboxDrainInternal(
  options: DrainVoiceOutboxOptions = {}
): Promise<DrainVoiceOutboxReport> {
  const fetchImpl = options.fetchImpl || fetch;
  const baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
  const healthTimeoutMs = options.healthTimeoutMs ?? 2500;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const pending = await getVoiceOutboxPendingCount();
    return {
      ok: false,
      skippedOffline: true,
      processedCount: 0,
      remainingCount: pending,
      syncedMovimientos: [],
      errors: [],
    };
  }

  const queue = await readAllOutboxEntriesRaw();
  if (queue.length === 0) {
    return {
      ok: true,
      skippedOffline: false,
      processedCount: 0,
      remainingCount: 0,
      syncedMovimientos: [],
      errors: [],
    };
  }

  // Sonda /api/health (200 OK) antes de drenar (§5.4.2)
  try {
    const healthRes = await fetchWithColdRoomTimeout(
      `${baseUrl}/api/health`,
      {
        method: 'GET',
        headers: options.authToken
          ? { Authorization: `Bearer ${options.authToken.trim()}` }
          : undefined,
      },
      healthTimeoutMs,
      fetchImpl
    );
    if (!healthRes.ok) {
      return {
        ok: false,
        skippedOffline: true,
        processedCount: 0,
        remainingCount: queue.length,
        syncedMovimientos: [],
        errors: [`HEALTH_HTTP_${healthRes.status}`],
      };
    }
  } catch {
    return {
      ok: false,
      skippedOffline: true,
      processedCount: 0,
      remainingCount: queue.length,
      syncedMovimientos: [],
      errors: ['HEALTH_UNREACHABLE'],
    };
  }

  const headers = buildAuthHeaders(options.authToken);
  const syncedMovimientos: unknown[] = [];
  const errors: string[] = [];
  let processedCount = 0;

  for (const op of queue) {
    try {
      if (op.kind === 'DELETE_ITEM') {
        const res = await fetchWithColdRoomTimeout(
          `${baseUrl}/api/costeo-diario`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'DELETE_ITEM',
              fecha: op.fecha,
              registroIds: op.registroIds || [],
            }),
          },
          8000,
          fetchImpl
        );
        if (!res.ok) {
          throw new Error(`DELETE_HTTP_${res.status}`);
        }
        await deleteOutboxEntryRaw(op.id);
        processedCount += 1;
        continue;
      }

      let currentOp = op;

      // Si era diferido (Ruta B), resolver primero en /api/costeo-diario/voz y promocionar a BATCH_INSERT_POS
      // preservando la horaExacta congelada del cuarto frío e idempotency_keys determinísticos
      if (currentOp.kind === 'DEFERRED_TRANSCRIPT' || currentOp.kind === 'DEFERRED_AUDIO') {
        const nluRes = await fetchWithColdRoomTimeout(
          `${baseUrl}/api/costeo-diario/voz`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              transcript: currentOp.transcript || undefined,
              audioBase64: currentOp.audioBase64 || undefined,
              mimeType: currentOp.mimeType || undefined,
              activeTab: currentOp.activeTab,
              fecha: currentOp.fecha,
              preciosVigentes: currentOp.preciosVigentes,
            }),
          },
          12_000,
          fetchImpl
        );

        if (!nluRes.ok) {
          if (nluRes.status === 400 || nluRes.status === 422) {
            // Descartar comando vacío/ilegible definitivo para no atascar FIFO
            await deleteOutboxEntryRaw(currentOp.id);
            processedCount += 1;
            continue;
          }
          throw new Error(`VOZ_NLU_HTTP_${nluRes.status}`);
        }

        const nluData = (await nluRes.json().catch(() => ({}))) as {
          result?: ResolvedVoiceCommandResult;
        };
        const resolved = nluData?.result;
        if (!resolved || resolved.intent !== 'ADD_ITEMS' || resolved.items.length === 0) {
          await deleteOutboxEntryRaw(currentOp.id);
          processedCount += 1;
          continue;
        }

        const targetTab = resolved.targetTab || currentOp.activeTab;
        const movimientos = buildOfflineBatchMovimientosFromResolved({
          items: resolved.items,
          activeTab: targetTab,
          frozenHoraExacta: currentOp.horaExacta,
          idempotencyPrefix: currentOp.idempotencyKey,
        });

        currentOp = {
          ...currentOp,
          kind: 'BATCH_INSERT_POS',
          activeTab: targetTab,
          uiTipo: COSTEO_VOICE_TAB_META[targetTab].uiTipo,
          movimientos,
          transcript: undefined,
          audioBase64: undefined,
        };
        // Persistir promoción antes de insertar en BD para evitar doble cobro NLU o duplicados si parpadea la red
        await writeOutboxEntryRaw(currentOp);
      }

      if (currentOp.kind === 'BATCH_INSERT_POS') {
        const movs = currentOp.movimientos || [];
        if (movs.length === 0) {
          await deleteOutboxEntryRaw(currentOp.id);
          processedCount += 1;
          continue;
        }

        const batchRes = await fetchWithColdRoomTimeout(
          `${baseUrl}/api/costeo-diario`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'BATCH_INSERT_POS',
              fecha: currentOp.fecha,
              targetView: currentOp.activeTab,
              movimientos: movs,
            }),
          },
          10_000,
          fetchImpl
        );
        const batchJson = (await batchRes.json().catch(() => ({}))) as {
          success?: boolean;
          movimientos?: unknown[];
          error?: string;
        };
        if (!batchRes.ok || batchJson.success === false) {
          throw new Error(batchJson.error || `BATCH_HTTP_${batchRes.status}`);
        }
        if (Array.isArray(batchJson.movimientos)) {
          syncedMovimientos.push(...batchJson.movimientos);
        }
        await deleteOutboxEntryRaw(currentOp.id);
        processedCount += 1;
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'SYNC_ERROR';
      errors.push(errMsg);
      await writeOutboxEntryRaw({
        ...op,
        attempts: (op.attempts || 0) + 1,
        lastError: errMsg,
      });
      // Freno FIFO: conservar orden estricto deteniendo el ciclo ante caída de red
      break;
    }
  }

  const remainingCount = await getVoiceOutboxPendingCount();
  return {
    ok: errors.length === 0,
    skippedOffline: false,
    processedCount,
    remainingCount,
    syncedMovimientos,
    errors,
  };
}

export function drainCosteoVoiceOutboxSingleFlight(
  options: DrainVoiceOutboxOptions = {}
): Promise<DrainVoiceOutboxReport> {
  if (activeDrainPromise) {
    return activeDrainPromise;
  }
  activeDrainPromise = runVoiceOutboxDrainInternal(options).finally(() => {
    activeDrainPromise = null;
  });
  return activeDrainPromise;
}

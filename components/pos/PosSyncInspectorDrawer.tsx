'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  getApiBaseUrl,
  getPosCloudCircuitState,
  resetPosCloudCircuit,
  type PosCloudCircuitState,
} from '@/lib/posApiClient';
import {
  lanDiscardQuarantinedOp,
  lanGetPendingOpsDetailed,
  lanGetQuarantinedOps,
  lanRetryQuarantinedOps,
  type LanQuarantinedOp,
} from '@/lib/posHardwareBridge';
import {
  loadLocalQuarantinedOps,
  removeLocalQuarantinedOp,
  takeLocalQuarantinedOpForRetry,
  type LocalQuarantinedOutboxOp,
  type OutboxBlockedDetail,
} from '@/lib/posOutboxSyncEngine';
import {
  buildSanitizedSyncDiagnosticJson,
  summarizeOutboxOperation,
  type PosSyncTelemetryState,
} from '@/lib/posSyncDiagnostics';

export interface PosSyncInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  themeMode: 'LIGHT' | 'DARK';
  cajaNombre: string;
  cajeroNombre: string;
  rolTerminal: string;
  effectiveLanHost: string;
  isOnline: boolean;
  lanConnected: boolean;
  syncingProgress: { current: number; total: number } | null;
  offlineQueue: Array<{ id: string; payload: Record<string, unknown>; queuedAt?: string; createdAt?: string }>;
  getTelemetrySnapshot: () => PosSyncTelemetryState;
  getRetryMapSnapshot: () => Map<string, { count: number; nextRetryAt: number }>;
  getBlockedDetailsSnapshot: () => Record<string, OutboxBlockedDetail>;
  onForceSyncNow: () => void;
  onClearRetryMap: () => void;
  onClearBlockedDetail?: (opId?: string) => void;
  onRetryLocalQuarantinedOp?: (op: LocalQuarantinedOutboxOp) => void;
  onCountsChanged: (counts: { pendingLanCount?: number; quarantinedOpsCount?: number }) => void;
  onNotify?: (type: 'ok' | 'err', msg: string) => void;
}

interface UnifiedQueueRow {
  rowKey: string;
  source: 'LAN' | 'LOCAL' | 'QUARANTINE';
  opId: string;
  seq: number | null;
  action: string;
  summary: string;
  attempts: number;
  nextRetryAt: number | null;
  blockedDetail: OutboxBlockedDetail | null;
  lastError: string | null;
  httpStatus: number | null;
  rawPayload: Record<string, unknown>;
}

const PHASE_LABELS: Record<PosSyncTelemetryState['phase'], string> = {
  IDLE: 'En espera (IDLE)',
  PROBING_HEALTH: 'Verificando salud (/api/health)',
  DRAINING_LAN: 'Drenando cola LAN (:4545)',
  DRAINING_LOCAL: 'Drenando cola local',
  PULLING_STATE: 'Actualizando estado desde nube',
  WAITING_BACKOFF: 'En espera de reintento (backoff)',
  ERROR: 'Error en último ciclo de sync',
};

function formatTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString('es-CO', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function extractSeq(op: Record<string, unknown>): number | null {
  if (typeof op.seq === 'number' && Number.isFinite(op.seq)) return op.seq;
  const opId = typeof op.op_id === 'string' ? op.op_id : '';
  const m = opId.match(/-(\d+)$/);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export default function PosSyncInspectorDrawer({
  open,
  onClose,
  themeMode,
  cajaNombre,
  cajeroNombre,
  rolTerminal,
  effectiveLanHost,
  isOnline,
  lanConnected,
  syncingProgress,
  offlineQueue,
  getTelemetrySnapshot,
  getRetryMapSnapshot,
  getBlockedDetailsSnapshot,
  onForceSyncNow,
  onClearRetryMap,
  onClearBlockedDetail,
  onRetryLocalQuarantinedOp,
  onCountsChanged,
  onNotify,
}: PosSyncInspectorDrawerProps) {
  const isDark = themeMode === 'DARK';
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [circuit, setCircuit] = useState<PosCloudCircuitState>(() => getPosCloudCircuitState());
  const [telemetry, setTelemetry] = useState<PosSyncTelemetryState>(() => getTelemetrySnapshot());
  const [lanPendingOps, setLanPendingOps] = useState<Array<Record<string, unknown>>>([]);
  const [lanPendingError, setLanPendingError] = useState<string | null>(null);
  const [quarantinedOps, setQuarantinedOps] = useState<LanQuarantinedOp[]>([]);
  const [localQuarantinedIds, setLocalQuarantinedIds] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const [busyOpId, setBusyOpId] = useState<string | null>(null);
  const [confirmDiscardOpId, setConfirmDiscardOpId] = useState<string | null>(null);
  const [confirmDiscardAllQuarantine, setConfirmDiscardAllQuarantine] = useState(false);
  const [busyDiscardAll, setBusyDiscardAll] = useState(false);

  const serverUrl = useMemo(() => getApiBaseUrl(), [open]);

  const refreshInspector = useCallback(async () => {
    const tNow = Date.now();
    setNowMs(tNow);
    setCircuit(getPosCloudCircuitState(tNow));
    setTelemetry(getTelemetrySnapshot());

    const localQuarantined = loadLocalQuarantinedOps();
    const localIds = new Set(localQuarantined.map((q) => q.op_id));
    setLocalQuarantinedIds(localIds);
    const localAsLanShape: LanQuarantinedOp[] = localQuarantined.map((q) => ({
      op_id: q.op_id,
      action: q.action,
      payload: q.payload,
      reason: q.reason,
      http_status: q.http_status ?? undefined,
      quarantined_at: q.quarantined_at,
      retries: q.retries,
    }));

    if (!effectiveLanHost) {
      setLanPendingOps([]);
      setLanPendingError(null);
      setQuarantinedOps(localAsLanShape);
      onCountsChanged({ quarantinedOpsCount: localAsLanShape.length });
      return;
    }

    const [pendingRes, qRes] = await Promise.all([
      lanGetPendingOpsDetailed(effectiveLanHost),
      lanGetQuarantinedOps(effectiveLanHost),
    ]);
    if (pendingRes.ok) {
      setLanPendingOps(pendingRes.pendingOps);
      setLanPendingError(null);
    } else {
      setLanPendingError(pendingRes.error || `HTTP ${pendingRes.status ?? '—'} leyendo /lan/pending`);
    }
    const mergedById = new Map<string, LanQuarantinedOp>();
    for (const q of qRes.quarantinedOps) {
      mergedById.set(q.op_id, q);
    }
    for (const q of localAsLanShape) {
      mergedById.set(q.op_id, q);
    }
    const mergedQuarantined = Array.from(mergedById.values());
    setQuarantinedOps(mergedQuarantined);
    onCountsChanged({
      pendingLanCount: pendingRes.ok ? pendingRes.pendingOps.length : undefined,
      quarantinedOpsCount: mergedQuarantined.length,
    });
  }, [effectiveLanHost, getTelemetrySnapshot, onCountsChanged]);

  // Refresco automático cada 1s ÚNICAMENTE mientras el drawer permanezca abierto
  useEffect(() => {
    if (!open) {
      setConfirmDiscardOpId(null);
      setConfirmDiscardAllQuarantine(false);
      return;
    }
    void refreshInspector();
    const timer = setInterval(() => {
      void refreshInspector();
    }, 1000);
    return () => clearInterval(timer);
  }, [open, refreshInspector]);

  const retryMap = open ? getRetryMapSnapshot() : new Map();
  const blockedDetails = open ? getBlockedDetailsSnapshot() : {};

  const unifiedRows = useMemo<UnifiedQueueRow[]>(() => {
    const rows: UnifiedQueueRow[] = [];

    for (const op of lanPendingOps) {
      const opId = typeof op.op_id === 'string' ? op.op_id : String(op.id ?? '');
      const action = typeof op.action === 'string' ? op.action.toUpperCase() : 'OPERACION';
      const meta = opId ? retryMap.get(opId) : undefined;
      const bDetail = opId ? blockedDetails[opId] ?? null : null;
      const rawErr =
        typeof op.last_error === 'string'
          ? op.last_error
          : telemetry.lastSyncError?.opId === opId
            ? telemetry.lastSyncError.message
            : null;
      rows.push({
        rowKey: `LAN-${opId || Math.random()}`,
        source: 'LAN',
        opId: opId || 'sin-id',
        seq: extractSeq(op),
        action,
        summary: summarizeOutboxOperation(op),
        attempts: meta?.count ?? (typeof op.retries === 'number' ? op.retries : 0),
        nextRetryAt: meta?.nextRetryAt ?? bDetail?.nextRetryAt ?? null,
        blockedDetail: bDetail,
        lastError: rawErr,
        httpStatus: telemetry.lastSyncError?.opId === opId ? telemetry.lastSyncError.httpStatus ?? null : null,
        rawPayload: op,
      });
    }

    for (const item of offlineQueue) {
      const payload = item.payload || {};
      const action = typeof payload.action === 'string' ? payload.action.toUpperCase() : 'OPERACION';
      const meta = retryMap.get(item.id);
      const bDetail = blockedDetails[item.id] ?? null;
      rows.push({
        rowKey: `LOCAL-${item.id}`,
        source: 'LOCAL',
        opId: item.id,
        seq: extractSeq(payload),
        action,
        summary: summarizeOutboxOperation(payload),
        attempts: meta?.count ?? 0,
        nextRetryAt: meta?.nextRetryAt ?? bDetail?.nextRetryAt ?? null,
        blockedDetail: bDetail,
        lastError: telemetry.lastSyncError?.opId === item.id ? telemetry.lastSyncError.message : null,
        httpStatus: telemetry.lastSyncError?.opId === item.id ? telemetry.lastSyncError.httpStatus ?? null : null,
        rawPayload: payload,
      });
    }

    for (const q of quarantinedOps) {
      const qRec = q as unknown as Record<string, unknown>;
      const payload =
        q.payload && typeof q.payload === 'object' ? (q.payload as Record<string, unknown>) : {};
      const action =
        (typeof payload.action === 'string' ? payload.action : typeof q.action === 'string' ? q.action : 'OPERACION').toUpperCase();
      rows.push({
        rowKey: `QUAR-${q.op_id}`,
        source: 'QUARANTINE',
        opId: q.op_id,
        seq: extractSeq(qRec) ?? extractSeq(payload),
        action,
        summary: summarizeOutboxOperation(payload),
        attempts: typeof qRec.retries === 'number' ? (qRec.retries as number) : 5,
        nextRetryAt: null,
        blockedDetail: null,
        lastError: q.reason || (typeof qRec.last_error === 'string' ? (qRec.last_error as string) : null),
        httpStatus: typeof q.http_status === 'number' ? q.http_status : null,
        rawPayload: payload,
      });
    }

    rows.sort((a, b) => {
      if (a.source === 'QUARANTINE' && b.source !== 'QUARANTINE') return -1;
      if (a.source !== 'QUARANTINE' && b.source === 'QUARANTINE') return 1;
      const sa = a.seq ?? Number.MAX_SAFE_INTEGER;
      const sb = b.seq ?? Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return a.opId.localeCompare(b.opId);
    });

    return rows;
  }, [blockedDetails, lanPendingOps, offlineQueue, quarantinedOps, retryMap, telemetry.lastSyncError]);

  const handleRetrySyncNow = () => {
    resetPosCloudCircuit();
    onClearRetryMap();
    onForceSyncNow();
    setTimeout(() => void refreshInspector(), 150);
  };

  const handleCopyDiagnosticJson = async () => {
    const retryMetaObj: Record<string, unknown> = {};
    retryMap.forEach((v, k) => {
      retryMetaObj[k] = v;
    });
    const diagnosticPayload = buildSanitizedSyncDiagnosticJson({
      serverUrl,
      rolTerminal,
      effectiveLanHost,
      cajaNombre,
      cajeroNombre,
      isOnline,
      lanConnected,
      circuit: circuit as unknown as Record<string, unknown>,
      telemetry,
      pendingLanOps: lanPendingOps,
      localOfflineQueue: offlineQueue.map((o) => ({
        id: o.id,
        queuedAt: o.queuedAt,
        createdAt: o.createdAt,
        payload: o.payload,
      })),
      quarantinedOps: quarantinedOps as unknown as Array<Record<string, unknown>>,
      blockedDetails,
      retryMeta: retryMetaObj,
    });
    const text = JSON.stringify(diagnosticPayload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onNotify?.('ok', 'Diagnóstico JSON copiado al portapapeles.');
    } catch {
      onNotify?.('err', 'No se pudo copiar al portapapeles.');
    }
  };

  const handleRetryQuarantined = async (opId: string) => {
    setBusyOpId(opId);
    try {
      if (localQuarantinedIds.has(opId)) {
        const { op, remaining } = takeLocalQuarantinedOpForRetry(opId);
        if (op) {
          if (onRetryLocalQuarantinedOp) {
            onRetryLocalQuarantinedOp(op);
          } else {
            try {
              const rawQ = window.localStorage.getItem('eliana_pos_offline_queue_v1');
              const parsed = rawQ ? JSON.parse(rawQ) : [];
              const nextQ = Array.isArray(parsed) ? parsed : [];
              nextQ.push({
                id: op.op_id,
                payload: op.payload,
                createdAt: new Date().toISOString(),
              });
              window.localStorage.setItem('eliana_pos_offline_queue_v1', JSON.stringify(nextQ));
            } catch {
              // ignore storage error
            }
          }
          const lanRemaining = Math.max(0, quarantinedOps.length - localQuarantinedIds.size);
          onCountsChanged({ quarantinedOpsCount: lanRemaining + remaining.length });
          onNotify?.('ok', `Operación local ${opId} reincorporada a la cola de sincronización.`);
          onForceSyncNow();
          await refreshInspector();
        } else {
          onNotify?.('err', `No se encontró la operación local ${opId} en cuarentena.`);
        }
        return;
      }
      const res = await lanRetryQuarantinedOps(effectiveLanHost, opId);
      if (res.success) {
        const lanQ =
          typeof res.quarantinedCount === 'number'
            ? res.quarantinedCount
            : Math.max(0, quarantinedOps.length - localQuarantinedIds.size);
        onCountsChanged({
          pendingLanCount: res.pendingCount,
          quarantinedOpsCount: lanQ + localQuarantinedIds.size,
        });
        onNotify?.('ok', `Operación ${opId} reincorporada a la cola de sincronización.`);
        onForceSyncNow();
        await refreshInspector();
      } else {
        onNotify?.('err', `No se pudo reincorporar ${opId}.`);
      }
    } finally {
      setBusyOpId(null);
    }
  };

  const handleConfirmDiscardQuarantined = async (opId: string) => {
    setBusyOpId(opId);
    try {
      if (localQuarantinedIds.has(opId)) {
        const remaining = removeLocalQuarantinedOp(opId);
        setConfirmDiscardOpId(null);
        onClearBlockedDetail?.(opId);
        const lanRemaining = Math.max(0, quarantinedOps.length - localQuarantinedIds.size);
        onCountsChanged({ quarantinedOpsCount: lanRemaining + remaining.length });
        onNotify?.('ok', `Operación local en cuarentena ${opId} descartada definitivamente.`);
        await refreshInspector();
        return;
      }
      const res = await lanDiscardQuarantinedOp(effectiveLanHost, opId);
      if (res.success) {
        setConfirmDiscardOpId(null);
        onClearBlockedDetail?.(opId);
        const lanQ =
          typeof res.quarantinedCount === 'number'
            ? res.quarantinedCount
            : Math.max(0, quarantinedOps.length - localQuarantinedIds.size - 1);
        onCountsChanged({ quarantinedOpsCount: lanQ + localQuarantinedIds.size });
        onNotify?.('ok', `Operación en cuarentena ${opId} descartada definitivamente.`);
        await refreshInspector();
      } else {
        onNotify?.('err', `No se pudo descartar ${opId} (solo se permiten ítems en cuarentena).`);
      }
    } finally {
      setBusyOpId(null);
    }
  };

  const handleConfirmDiscardAllQuarantined = async () => {
    if (quarantinedOps.length === 0) return;
    setBusyDiscardAll(true);
    let discarded = 0;
    let lastCount = quarantinedOps.length;
    try {
      for (const q of quarantinedOps) {
        const opId = q.op_id;
        if (!opId) continue;
        if (localQuarantinedIds.has(opId)) {
          removeLocalQuarantinedOp(opId);
          discarded += 1;
          lastCount = Math.max(0, lastCount - 1);
          onClearBlockedDetail?.(opId);
          continue;
        }
        const res = await lanDiscardQuarantinedOp(effectiveLanHost, opId);
        if (res.success) {
          discarded += 1;
          lastCount =
            typeof res.quarantinedCount === 'number'
              ? res.quarantinedCount
              : Math.max(0, lastCount - 1);
          onClearBlockedDetail?.(opId);
        }
      }
      setConfirmDiscardAllQuarantine(false);
      setConfirmDiscardOpId(null);
      onCountsChanged({ quarantinedOpsCount: lastCount });
      if (discarded > 0) {
        onNotify?.('ok', `Se descartaron ${discarded} operaciones en cuarentena definitivamente.`);
      } else {
        onNotify?.('err', 'No se pudo descartar ninguna operación en cuarentena.');
      }
      await refreshInspector();
    } finally {
      setBusyDiscardAll(false);
    }
  };

  if (!open) return null;

  const circuitCountdownSec =
    circuit.status === 'OPEN' && circuit.nextProbeAtMs
      ? Math.max(0, Math.ceil((circuit.nextProbeAtMs - nowMs) / 1000))
      : 0;

  const surfaceCls = isDark
    ? 'bg-zinc-950 text-zinc-100 border-zinc-800'
    : 'bg-white text-zinc-900 border-zinc-300';
  const cardCls = isDark
    ? 'bg-zinc-900 border-zinc-800'
    : 'bg-zinc-50 border-zinc-200';
  const mutedCls = isDark ? 'text-zinc-400' : 'text-zinc-500';

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[10100] bg-zinc-950/50 backdrop-blur-[1px] flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-xl h-full border-l shadow-2xl flex flex-col min-h-0 ${surfaceCls}`}
      >
        {/* Header fijo */}
        <div
          className={`shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2 ${
            isDark ? 'border-zinc-800 bg-zinc-900' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <div className="min-w-0">
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-2">
              {isOnline && !circuit.isOpen ? (
                <Wifi className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className="truncate">Inspector de Sincronización</span>
            </h2>
            <p className={`text-[11px] truncate ${mutedCls}`}>
              {cajaNombre} · {cajeroNombre} · Refresco en vivo (1s)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`w-8 h-8 rounded border flex items-center justify-center cursor-pointer ${
              isDark
                ? 'border-zinc-700 hover:bg-zinc-800 text-zinc-300'
                : 'border-zinc-300 hover:bg-zinc-200 text-zinc-700'
            }`}
            title="Cerrar inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Contenido con scroll vertical controlado */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {/* 1. Tarjeta Circuito Cloud y Salud */}
          <div className={`border rounded-lg p-3 space-y-2 ${cardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5" />
                Circuito Cloud y Salud
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  circuit.status === 'CLOSED'
                    ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/40'
                    : circuit.status === 'OPEN'
                      ? 'bg-red-500/15 text-red-600 border-red-500/40'
                      : 'bg-amber-500/15 text-amber-600 border-amber-500/40'
                }`}
              >
                {circuit.status}
                {circuit.status === 'OPEN' ? ` (${circuitCountdownSec}s)` : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
              <div>
                <span className={mutedCls}>URL Servidor: </span>
                <span className="font-mono break-all">{serverUrl || 'mismo origen'}</span>
              </div>
              <div>
                <span className={mutedCls}>Rol / LAN: </span>
                <span className="font-mono">
                  {rolTerminal} · {effectiveLanHost || '—'}
                </span>
              </div>
              <div>
                <span className={mutedCls}>Último /api/health: </span>
                {telemetry.lastHealthCheck ? (
                  <span
                    className={`font-mono font-semibold ${
                      telemetry.lastHealthCheck.ok ? 'text-emerald-600' : 'text-red-500'
                    }`}
                  >
                    {telemetry.lastHealthCheck.ok ? 'OK' : 'FALLO'}{' '}
                    {telemetry.lastHealthCheck.status ? `(${telemetry.lastHealthCheck.status})` : ''}{' '}
                    {telemetry.lastHealthCheck.latencyMs !== null
                      ? `· ${telemetry.lastHealthCheck.latencyMs}ms`
                      : ''}{' '}
                    · {formatTimeLocal(telemetry.lastHealthCheck.checkedAtIso)}
                  </span>
                ) : (
                  <span className="font-mono">Sin sondeo aún</span>
                )}
              </div>
              <div>
                <span className={mutedCls}>Último éxito: </span>
                <span className="font-mono">{formatTimeLocal(telemetry.lastSuccessAtIso)}</span>
              </div>
            </div>
            {circuit.lastReason && circuit.status !== 'CLOSED' && (
              <div className="text-[11px] font-mono text-amber-600 break-words">
                Motivo circuito: {circuit.lastReason}
              </div>
            )}
          </div>

          {/* 2. Fase actual y Último Error Exacto */}
          <div className={`border rounded-lg p-3 space-y-2 ${cardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Fase Actual
              </span>
              <span className="font-mono text-[11px] font-semibold">
                {syncingProgress && syncingProgress.total > 0
                  ? `Sincronizando ${syncingProgress.current}/${syncingProgress.total}`
                  : PHASE_LABELS[telemetry.phase]}
              </span>
            </div>

            {telemetry.lastSyncError ? (
              <div
                className={`rounded border p-2 text-[11px] space-y-1 ${
                  isDark
                    ? 'bg-red-950/40 border-red-800 text-red-200'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono font-bold">
                  <span className="flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {telemetry.lastSyncError.endpoint}
                  </span>
                  <span>
                    {telemetry.lastSyncError.httpStatus
                      ? `HTTP ${telemetry.lastSyncError.httpStatus} · `
                      : ''}
                    {formatTimeLocal(telemetry.lastSyncError.timestampIso)}
                  </span>
                </div>
                <div className="font-mono break-words">{telemetry.lastSyncError.message}</div>
                {telemetry.lastSyncError.opId && (
                  <div className={`font-mono text-[10px] ${mutedCls}`}>
                    op_id: {telemetry.lastSyncError.opId}
                  </div>
                )}
              </div>
            ) : (
              <div className={`text-[11px] ${mutedCls}`}>
                Sin errores registrados en el último ciclo.
              </div>
            )}

            {lanPendingError && (
              <div className="text-[11px] font-mono text-amber-600 break-words">
                Aviso LAN /lan/pending: {lanPendingError}
              </div>
            )}
          </div>

          {/* 3. Cola Viva (Pendientes + Cuarentena) */}
          <div className={`border rounded-lg p-3 space-y-2 ${cardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                Cola Viva ({unifiedRows.length})
              </span>
              <span className={`font-mono text-[10px] ${mutedCls}`}>
                LAN: {lanPendingOps.length} · Local: {offlineQueue.length} · Cuarentena:{' '}
                {quarantinedOps.length}
              </span>
            </div>

            {quarantinedOps.length >= 2 && (
              <div
                className={`rounded border px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                  isDark
                    ? 'bg-red-950/40 border-red-800 text-red-200'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <span className="font-mono text-[10.5px] font-bold">
                  Cuarentena ({quarantinedOps.length})
                </span>
                {!confirmDiscardAllQuarantine ? (
                  <button
                    type="button"
                    disabled={busyDiscardAll || Boolean(busyOpId)}
                    onClick={() => setConfirmDiscardAllQuarantine(true)}
                    className="px-2 py-1 rounded border border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300 font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    Descartar todas las cuarentenas ({quarantinedOps.length})
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10.5px] font-bold text-red-600">
                      ¿Confirmar descarte de las {quarantinedOps.length}?
                    </span>
                    <button
                      type="button"
                      disabled={busyDiscardAll}
                      onClick={() => void handleConfirmDiscardAllQuarantined()}
                      className="px-2 py-1 rounded bg-red-600 text-white font-bold text-[10.5px] cursor-pointer disabled:opacity-50"
                    >
                      Sí, descartar todas
                    </button>
                    <button
                      type="button"
                      disabled={busyDiscardAll}
                      onClick={() => setConfirmDiscardAllQuarantine(false)}
                      className={`px-2 py-1 rounded border font-bold text-[10.5px] cursor-pointer ${
                        isDark
                          ? 'border-zinc-700 bg-zinc-800 text-zinc-200'
                          : 'border-zinc-300 bg-white text-zinc-700'
                      }`}
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>
            )}

            {unifiedRows.length === 0 ? (
              <div className={`text-xs py-4 text-center ${mutedCls}`}>
                No hay operaciones pendientes ni en cuarentena.
              </div>
            ) : (
              <div className="space-y-2">
                {unifiedRows.map((row) => {
                  const retryWaitSec =
                    row.nextRetryAt && row.nextRetryAt > nowMs
                      ? Math.ceil((row.nextRetryAt - nowMs) / 1000)
                      : 0;
                  const isConfirmingDiscard = confirmDiscardOpId === row.opId;
                  const isBusy = busyOpId === row.opId;

                  return (
                    <div
                      key={row.rowKey}
                      className={`border rounded p-2.5 space-y-1.5 text-[11px] ${
                        row.source === 'QUARANTINE'
                          ? isDark
                            ? 'bg-red-950/30 border-red-800'
                            : 'bg-red-50/70 border-red-200'
                          : isDark
                            ? 'bg-zinc-950 border-zinc-800'
                            : 'bg-white border-zinc-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono font-bold">
                          <span className={mutedCls}>
                            #{row.seq !== null ? row.seq : '—'}
                          </span>
                          <span>{row.action}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] border ${
                              row.source === 'QUARANTINE'
                                ? 'bg-red-600 text-white border-red-700'
                                : row.source === 'LOCAL'
                                  ? 'bg-sky-500/15 text-sky-600 border-sky-500/30'
                                  : 'bg-amber-500/15 text-amber-700 border-amber-500/30'
                            }`}
                          >
                            {row.source === 'QUARANTINE' ? 'CUARENTENA' : row.source}
                          </span>
                        </div>
                        <span className={`font-mono text-[10px] ${mutedCls}`}>
                          Intentos: {row.attempts}
                        </span>
                      </div>

                      <div className="font-semibold break-words">{row.summary}</div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                        <span className={mutedCls}>id: {row.opId}</span>
                        {row.blockedDetail?.reason === 'PARENT_ENTITY' && (
                          <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-600 border border-purple-500/30 font-bold">
                            BLOQUEADA POR PADRE ({row.blockedDetail.parentEntity || 'entidad'})
                          </span>
                        )}
                        {retryWaitSec > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 border border-amber-500/30 font-bold">
                            Reintento en {retryWaitSec}s
                          </span>
                        )}
                        {row.httpStatus && (
                          <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 border border-red-500/30">
                            HTTP {row.httpStatus}
                          </span>
                        )}
                      </div>

                      {row.lastError && (
                        <div className="font-mono text-[10px] text-red-500 break-words">
                          Error: {row.lastError}
                        </div>
                      )}

                      {row.source === 'QUARANTINE' && (
                        <div className="pt-1.5 border-t border-red-500/20 flex flex-wrap items-center gap-2">
                          {!isConfirmingDiscard ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRetryQuarantined(row.opId)}
                                className="px-2 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-[10.5px] cursor-pointer disabled:opacity-50"
                              >
                                Reintentar
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDiscardOpId(row.opId)}
                                className="px-2 py-1 rounded border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" />
                                Descartar operación en cuarentena
                              </button>
                            </>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 w-full">
                              <span className="text-[10.5px] font-bold text-red-600">
                                ¿Confirmar descarte definitivo?
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmDiscardQuarantined(row.opId)}
                                className="px-2 py-1 rounded bg-red-600 text-white font-bold text-[10.5px] cursor-pointer disabled:opacity-50"
                              >
                                Sí, descartar
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDiscardOpId(null)}
                                className={`px-2 py-1 rounded border font-bold text-[10.5px] cursor-pointer ${
                                  isDark
                                    ? 'border-zinc-700 bg-zinc-800 text-zinc-200'
                                    : 'border-zinc-300 bg-white text-zinc-700'
                                }`}
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer de acciones seguras */}
        <div
          className={`shrink-0 px-4 py-3 border-t flex flex-wrap items-center gap-2 ${
            isDark ? 'border-zinc-800 bg-zinc-900' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <button
            type="button"
            onClick={handleRetrySyncNow}
            className="flex-1 min-w-[180px] h-9 px-3 rounded bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reintentar sincronización ahora
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDiagnosticJson()}
            className={`h-9 px-3 rounded border font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              isDark
                ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copiar diagnóstico JSON
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

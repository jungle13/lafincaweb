export type PosSyncPhase =
  | 'IDLE'
  | 'PROBING_HEALTH'
  | 'DRAINING_LAN'
  | 'DRAINING_LOCAL'
  | 'PULLING_STATE'
  | 'WAITING_BACKOFF'
  | 'ERROR';

export interface PosSyncHealthCheck {
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  checkedAtIso: string;
  error?: string | null;
}

export interface PosSyncErrorInfo {
  endpoint: string;
  httpStatus?: number | null;
  message: string;
  timestampIso: string;
  opId?: string | null;
}

export interface PosSyncTelemetryState {
  phase: PosSyncPhase;
  lastHealthCheck: PosSyncHealthCheck | null;
  lastSyncError: PosSyncErrorInfo | null;
  lastSuccessAtIso: string | null;
}

export const DEFAULT_POS_SYNC_TELEMETRY: PosSyncTelemetryState = {
  phase: 'IDLE',
  lastHealthCheck: null,
  lastSyncError: null,
  lastSuccessAtIso: null,
};

export type PosCashierSyncIndicatorVariant = 'ONLINE' | 'SYNCING' | 'LOCAL';

export interface PosCashierSyncIndicatorState {
  variant: PosCashierSyncIndicatorVariant;
  label: string;
  title: string;
  dotClass: string;
}

/**
 * Resolver minimalista y sereno de 3 estados para las 4 terminales POS/Comandero.
 * Prohibido exponer fracciones, conteos pendientes, IPs o vocabulario técnico.
 */
export function resolveCashierSyncIndicatorState(params: {
  isOnline: boolean;
  circuitOpen: boolean;
  isActivelySyncing: boolean;
  terminalLabel?: string;
}): PosCashierSyncIndicatorState {
  const { isOnline, circuitOpen, isActivelySyncing, terminalLabel } = params;
  const resolvedTerminal = String(terminalLabel || '').trim() || 'Caja Principal';

  if (!isOnline || circuitOpen) {
    return {
      variant: 'LOCAL',
      label: 'Modo local',
      title: `Trabajando en ${resolvedTerminal}. Todas tus ventas y cierres están seguros.`,
      dotClass: 'bg-amber-400',
    };
  }

  if (isActivelySyncing) {
    return {
      variant: 'SYNCING',
      label: 'Sincronizando',
      title: 'Actualizando datos en segundo plano. Puedes seguir operando con normalidad.',
      dotClass: 'bg-blue-500 animate-pulse',
    };
  }

  return {
    variant: 'ONLINE',
    label: 'En línea',
    title: 'Conectado y operando con normalidad.',
    dotClass: 'bg-emerald-500',
  };
}

export const resolveSilentSyncIndicatorState = resolveCashierSyncIndicatorState;

/**
 * Adaptador para Android APK / Comandero que mapea el transporte móvil
 * exactamente a los mismos 3 estados silenciosos (`En línea` / `Sincronizando` / `Modo local`)
 * sin exponer direcciones IP ni jerga de red en la cabecera operativa.
 */
export function resolveComanderoSyncIndicatorState(params: {
  transportMode:
    | 'LAN_CONNECTED'
    | 'CLOUD_CONNECTED'
    | 'RESTAURANT_OFFLINE'
    | 'WAITING_ESTABLISHMENT_WIFI';
  isSyncing?: boolean;
  terminalLabel?: string;
}): PosCashierSyncIndicatorState {
  const { transportMode, isSyncing = false, terminalLabel } = params;
  const resolvedTerminal = String(terminalLabel || '').trim() || 'Comandero';
  const isConnected = transportMode === 'LAN_CONNECTED' || transportMode === 'CLOUD_CONNECTED';

  return resolveCashierSyncIndicatorState({
    isOnline: isConnected,
    circuitOpen: false,
    isActivelySyncing: isConnected && Boolean(isSyncing),
    terminalLabel: resolvedTerminal,
  });
}

export type PosSyncBadgeVariant =
  | 'SYNCING'
  | 'QUARANTINE'
  | 'ERROR_SYNC'
  | 'OFFLINE_LAN'
  | 'ONLINE';

export interface PosSyncBadgeState {
  variant: PosSyncBadgeVariant;
  label: string;
  title: string;
}

export function resolvePosSyncBadgeState(params: {
  syncingProgress: { current: number; total: number } | null;
  quarantinedOpsCount: number;
  pendingTotal: number;
  isOnline: boolean;
  circuitOpen: boolean;
  lastSyncError: PosSyncErrorInfo | null;
  phase: PosSyncPhase;
  cajaNombre: string;
  cajeroNombre: string;
}): PosSyncBadgeState {
  const {
    syncingProgress,
    quarantinedOpsCount,
    pendingTotal,
    isOnline,
    circuitOpen,
    lastSyncError,
    phase,
    cajaNombre,
    cajeroNombre,
  } = params;
  const ctx = `${cajaNombre} · ${cajeroNombre}`;

  if (syncingProgress && syncingProgress.total > 0) {
    return {
      variant: 'SYNCING',
      label: `Sincronizando ${syncingProgress.current}/${syncingProgress.total}`,
      title: `Sincronizando (${syncingProgress.current}/${syncingProgress.total}) · ${ctx} (clic para inspeccionar)`,
    };
  }

  if (quarantinedOpsCount > 0) {
    return {
      variant: 'QUARANTINE',
      label: `Cuarentena (${quarantinedOpsCount})`,
      title: `${quarantinedOpsCount} operación(es) en cuarentena SQLite · ${ctx} (clic para inspeccionar)`,
    };
  }

  if (!isOnline || circuitOpen) {
    const suffix = pendingTotal > 0 ? ` (${pendingTotal} pend.)` : '';
    return {
      variant: 'OFFLINE_LAN',
      label: `Offline LAN${suffix}`,
      title: `Offline LAN${suffix} · ${ctx} (clic para inspeccionar)`,
    };
  }

  if (pendingTotal > 0 || phase === 'ERROR' || phase === 'WAITING_BACKOFF' || lastSyncError) {
    if (pendingTotal > 0 && phase === 'WAITING_BACKOFF') {
      return {
        variant: 'ERROR_SYNC',
        label: `En espera reintento (${pendingTotal})`,
        title: `En espera reintento (${pendingTotal} pend.) · ${ctx} (clic para inspeccionar)`,
      };
    }
    if (pendingTotal > 0) {
      return {
        variant: 'ERROR_SYNC',
        label: `Error Sync (${pendingTotal} pend.)`,
        title: `Error Sync (${pendingTotal} pend.) · ${ctx} (clic para inspeccionar)`,
      };
    }
    if (phase === 'ERROR') {
      return {
        variant: 'ERROR_SYNC',
        label: 'Error Sync',
        title: `Error Sync: ${lastSyncError?.message || 'sin detalle'} · ${ctx} (clic para inspeccionar)`,
      };
    }
  }

  return {
    variant: 'ONLINE',
    label: 'En línea',
    title: `En línea (Nube ↔ LAN) · ${ctx} (clic para inspeccionar)`,
  };
}

function formatCopSimple(raw: unknown): string {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return '';
  const rounded = Math.round(num);
  return `$${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function pickStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}

function pickNum(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim().length > 0) {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/**
 * Traduce cualquier operación del outbox POS/LAN a una etiqueta humana y concisa
 * (sin dependencias de React ni Next.js).
 */
export function summarizeOutboxOperation(op: Record<string, unknown> | null | undefined): string {
  if (!op || typeof op !== 'object') return 'Operación sin datos';
  const payload =
    op.payload && typeof op.payload === 'object'
      ? (op.payload as Record<string, unknown>)
      : op;
  const action = pickStr(payload, 'action').toUpperCase() || pickStr(op, 'action').toUpperCase() || 'OPERACION';

  const consecutivo = pickStr(payload, 'consecutivo', 'consecutivo_offline', 'recibo_numero', 'soporte_factura', 'ref_offline');
  const mesa = pickStr(payload, 'mesa_numero', 'mesa');
  const cliente = pickStr(payload, 'cliente_nombre', 'nombre', 'razon_social');
  const cajero = pickStr(payload, 'cajero_nombre', 'usuario');
  const caja = pickStr(payload, 'caja_nombre');
  const concepto = pickStr(payload, 'concepto', 'motivo', 'observaciones');
  const monto = pickNum(payload, 'gran_total', 'total', 'valor', 'monto', 'monto_pagado', 'valor_pagado', 'efectivo_inicial', 'efectivo_cierre', 'monto_abonado');
  const montoFmt = monto !== null ? formatCopSimple(monto) : '';

  const joinParts = (parts: Array<string | null | undefined>) =>
    parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' · ');

  switch (action) {
    case 'FACTURAR_ORDEN': {
      return joinParts([
        consecutivo ? `Factura ${consecutivo}` : 'Factura',
        mesa ? `Mesa ${mesa}` : '',
        montoFmt,
        cliente,
      ]);
    }
    case 'ABRIR_O_AGREGAR_ORDEN': {
      const items = Array.isArray(payload.items) ? payload.items.length : null;
      return joinParts([
        consecutivo ? `Orden ${consecutivo}` : 'Orden',
        mesa ? `Mesa ${mesa}` : pickStr(payload, 'canal_venta'),
        items !== null ? `${items} ítem(s)` : '',
        montoFmt,
        cliente,
      ]);
    }
    case 'ABRIR_TURNO_CAJA': {
      return joinParts([
        'Apertura de turno',
        caja,
        cajero,
        montoFmt,
      ]);
    }
    case 'MOVIMIENTO_EFECTIVO_CAJA': {
      const tipo = pickStr(payload, 'tipo', 'tipo_movimiento', 'clasificacion').toUpperCase();
      const esSalida = tipo.includes('SALIDA') || tipo.includes('EGRESO') || tipo.includes('GASTO');
      const prefix = esSalida ? 'Salida F8' : tipo ? `Movimiento ${tipo}` : 'Entrada F7';
      const insumoNombre =
        pickStr(payload, 'insumo_nombre') ||
        (Array.isArray(payload.items_detalle) && payload.items_detalle[0] && typeof payload.items_detalle[0] === 'object'
          ? pickStr(payload.items_detalle[0] as Record<string, unknown>, 'nombre', 'insumo_nombre')
          : '');
      return joinParts([
        consecutivo ? `${prefix} ${consecutivo}` : prefix,
        insumoNombre || concepto,
        montoFmt,
      ]);
    }
    case 'REGISTRAR_ABONO_CREDITO': {
      return joinParts([
        consecutivo ? `Abono cartera ${consecutivo}` : 'Abono cartera',
        cliente,
        montoFmt,
        pickStr(payload, 'metodo_pago'),
      ]);
    }
    case 'CREAR_CLIENTE_POS': {
      return joinParts([
        'Cliente nuevo',
        cliente || pickStr(payload, 'telefono'),
        pickStr(payload, 'documento', 'nit'),
      ]);
    }
    case 'ACTUALIZAR_CLIENTE_POS': {
      return joinParts([
        'Actualizar cliente',
        cliente || pickStr(payload, 'id', 'cliente_id'),
      ]);
    }
    case 'ELIMINAR_CLIENTE_POS': {
      return joinParts([
        'Eliminar cliente',
        cliente || pickStr(payload, 'id', 'cliente_id'),
      ]);
    }
    case 'CREAR_INSUMO_RAPIDO_POS': {
      return joinParts([
        'Insumo rápido',
        pickStr(payload, 'nombre', 'insumo_nombre'),
        pickStr(payload, 'unidad_medida', 'unidad'),
      ]);
    }
    case 'ENVIAR_COMANDA': {
      return joinParts([
        consecutivo ? `Comanda ${consecutivo}` : 'Comanda',
        mesa ? `Mesa ${mesa}` : '',
        pickStr(payload, 'estacion', 'estacion_comanda'),
      ]);
    }
    case 'ANULAR_ITEM_ORDEN': {
      return joinParts([
        'Anular ítem',
        mesa ? `Mesa ${mesa}` : consecutivo,
        pickStr(payload, 'producto_nombre', 'nombre'),
        concepto,
      ]);
    }
    case 'ACTUALIZAR_ESTADO_COCINA': {
      return joinParts([
        'Estado cocina',
        pickStr(payload, 'estado_comanda', 'estado'),
        mesa ? `Mesa ${mesa}` : consecutivo,
      ]);
    }
    default: {
      if (action.startsWith('CIERRE_')) {
        return joinParts([
          action.replace(/_/g, ' '),
          caja,
          cajero,
          montoFmt,
        ]);
      }
      return joinParts([
        action,
        consecutivo,
        mesa ? `Mesa ${mesa}` : '',
        cliente || concepto,
        montoFmt,
      ]);
    }
  }
}

const SENSITIVE_KEY_EXACT = new Set([
  'token',
  'jwt',
  'authorization',
  'pin',
  'password',
  'supervisor_pin',
  'cajero_pin',
  'secret',
  'pos_pin',
  'password_pin',
  'device_token',
  'device_token_hash',
  'api_key',
  'apikey',
  'access_token',
  'refresh_token',
]);

function isSensitiveKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  if (SENSITIVE_KEY_EXACT.has(lower)) return true;
  if (
    lower.includes('password') ||
    lower.includes('secret') ||
    lower.includes('authorization') ||
    lower.endsWith('_pin') ||
    lower.endsWith('_token') ||
    lower.endsWith('_jwt')
  ) {
    return true;
  }
  return false;
}

function redactSensitiveDeep(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[DEPTH_LIMIT]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveDeep(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    out[k] = redactSensitiveDeep(v, depth + 1);
  }
  return out;
}

export interface SyncDiagnosticExportInput {
  generatedAtIso?: string;
  serverUrl: string;
  rolTerminal: string;
  effectiveLanHost: string;
  cajaNombre: string;
  cajeroNombre: string;
  isOnline: boolean;
  lanConnected: boolean;
  circuit: Record<string, unknown>;
  telemetry: PosSyncTelemetryState;
  pendingLanOps: Array<Record<string, unknown>>;
  localOfflineQueue: Array<Record<string, unknown>>;
  quarantinedOps: Array<Record<string, unknown>>;
  blockedDetails?: Record<string, unknown>;
  retryMeta?: Record<string, unknown>;
}

/**
 * Construye el JSON de diagnóstico sanitizado listo para copiar al portapapeles,
 * redactando estrictamente tokens, JWTs, headers Authorization, PINs y secretos.
 */
export function buildSanitizedSyncDiagnosticJson(
  input: SyncDiagnosticExportInput
): Record<string, unknown> {
  const raw: Record<string, unknown> = {
    generatedAtIso: input.generatedAtIso || new Date().toISOString(),
    serverUrl: input.serverUrl,
    terminal: {
      rolTerminal: input.rolTerminal,
      effectiveLanHost: input.effectiveLanHost,
      cajaNombre: input.cajaNombre,
      cajeroNombre: input.cajeroNombre,
      isOnline: input.isOnline,
      lanConnected: input.lanConnected,
    },
    circuit: input.circuit,
    telemetry: input.telemetry,
    queues: {
      pendingLanCount: input.pendingLanOps.length,
      localOfflineQueueCount: input.localOfflineQueue.length,
      quarantinedCount: input.quarantinedOps.length,
      pendingLanOps: input.pendingLanOps,
      localOfflineQueue: input.localOfflineQueue,
      quarantinedOps: input.quarantinedOps,
    },
    blockedDetails: input.blockedDetails || {},
    retryMeta: input.retryMeta || {},
  };
  return redactSensitiveDeep(raw) as Record<string, unknown>;
}

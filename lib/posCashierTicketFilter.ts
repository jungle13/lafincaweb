import type { OperarioPos, PosCaja, PosOrden } from '@/components/pos/types';

export type CashierFilterChannelKey =
  | 'MESAS_SALON'
  | 'MOSTRADOR_LLEVAR'
  | 'DOMICILIOS'
  | 'PEDIDOS_CRM';

export const CASHIER_FILTER_CHANNELS: ReadonlyArray<{
  key: CashierFilterChannelKey;
  label: string;
}> = [
  { key: 'MESAS_SALON', label: 'Mesas / Salón' },
  { key: 'MOSTRADOR_LLEVAR', label: 'Mostrador / Para Llevar' },
  { key: 'DOMICILIOS', label: 'Domicilios' },
  { key: 'PEDIDOS_CRM', label: 'Pedidos CRM' },
];

const VALID_CHANNEL_SET = new Set<CashierFilterChannelKey>([
  'MESAS_SALON',
  'MOSTRADOR_LLEVAR',
  'DOMICILIOS',
  'PEDIDOS_CRM',
]);

export interface CashierTicketVisibilityFilter {
  /** Lista vacía [] significa "TODOS" en ese eje */
  terminalKeys: string[];
  userKeys: string[];
  channels: CashierFilterChannelKey[];
  alwaysShowNewLocalTickets: boolean;
}

export interface ResolvedCashierTicketFilterState {
  effectiveFilter: CashierTicketVisibilityFilter;
  source: 'MANUAL_SESSION' | 'CAJA_WEB_PRESET' | 'ALL_DEFAULT';
  isFilteringActive: boolean;
  activeAxesSummary: string[];
}

export interface ApplyCashierTicketFilterResult {
  visibleOrders: PosOrden[];
  totalOpenCount: number;
  visibleCount: number;
  hiddenCount: number;
}

export const DEFAULT_CASHIER_TICKET_FILTER: CashierTicketVisibilityFilter = {
  terminalKeys: [],
  userKeys: [],
  channels: [],
  alwaysShowNewLocalTickets: true,
};

export function normalizeCashierFilterKey(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

function sanitizeKeyArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const norm = normalizeCashierFilterKey(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(norm);
  }
  return result;
}

function sanitizeChannelArray(raw: unknown): CashierFilterChannelKey[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<CashierFilterChannelKey>();
  const result: CashierFilterChannelKey[] = [];
  for (const item of raw) {
    const norm = normalizeCashierFilterKey(item) as CashierFilterChannelKey;
    if (!VALID_CHANNEL_SET.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    result.push(norm);
  }
  return result;
}

export function sanitizeCashierTicketFilter(raw: unknown): CashierTicketVisibilityFilter {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      terminalKeys: [],
      userKeys: [],
      channels: [],
      alwaysShowNewLocalTickets: true,
    };
  }
  const obj = raw as Record<string, unknown>;
  return {
    terminalKeys: sanitizeKeyArray(obj.terminalKeys),
    userKeys: sanitizeKeyArray(obj.userKeys),
    channels: sanitizeChannelArray(obj.channels),
    alwaysShowNewLocalTickets: obj.alwaysShowNewLocalTickets !== false,
  };
}

export function classifyOrderFilterChannel(orden: PosOrden): CashierFilterChannelKey {
  if (
    Boolean(orden.crm_pedido_id) ||
    normalizeCashierFilterKey(orden.origen_pedido) === 'CRM'
  ) {
    return 'PEDIDOS_CRM';
  }
  const canal = normalizeCashierFilterKey(orden.canal_venta);
  if (canal === 'SALON_MESA') {
    return 'MESAS_SALON';
  }
  if (canal === 'DOMICILIO') {
    return 'DOMICILIOS';
  }
  return 'MOSTRADOR_LLEVAR';
}

export function resolveOrderOriginTerminal(
  orden: PosOrden,
  cajasCatalogo: PosCaja[] = []
): { terminalId: string | null; terminalName: string; canonicalKey: string } {
  const rawTerminalId = String(orden.comandera_origen_id || orden.caja_id || '').trim() || null;
  const rawTerminalName =
    String(orden.comandera_origen_nombre || orden.caja_nombre || 'CAJA PRINCIPAL').trim() ||
    'CAJA PRINCIPAL';

  const idNorm = rawTerminalId ? normalizeCashierFilterKey(rawTerminalId) : '';
  const nameNorm = normalizeCashierFilterKey(rawTerminalName);

  const matchedCaja = (cajasCatalogo || []).find((c) => {
    const cId = normalizeCashierFilterKey(c.id);
    const cName = normalizeCashierFilterKey(c.nombre);
    return (idNorm && cId === idNorm) || (nameNorm && cName === nameNorm);
  });

  const terminalId = matchedCaja?.id ? String(matchedCaja.id) : rawTerminalId;
  const terminalName = matchedCaja?.nombre ? String(matchedCaja.nombre) : rawTerminalName;
  const canonicalKey = normalizeCashierFilterKey(terminalId || terminalName);

  return {
    terminalId,
    terminalName,
    canonicalKey,
  };
}

function formatChannelLabel(channel: CashierFilterChannelKey): string {
  const found = CASHIER_FILTER_CHANNELS.find((c) => c.key === channel);
  return found ? found.label : channel;
}

export function resolveEffectiveCashierTicketFilter(params: {
  manualSessionFilter: CashierTicketVisibilityFilter | null;
  cajaWebPreset: CashierTicketVisibilityFilter | null | undefined;
}): ResolvedCashierTicketFilterState {
  let effectiveFilter: CashierTicketVisibilityFilter;
  let source: 'MANUAL_SESSION' | 'CAJA_WEB_PRESET' | 'ALL_DEFAULT';

  if (params.manualSessionFilter !== null && params.manualSessionFilter !== undefined) {
    effectiveFilter = sanitizeCashierTicketFilter(params.manualSessionFilter);
    source = 'MANUAL_SESSION';
  } else if (params.cajaWebPreset !== null && params.cajaWebPreset !== undefined) {
    effectiveFilter = sanitizeCashierTicketFilter(params.cajaWebPreset);
    source = 'CAJA_WEB_PRESET';
  } else {
    effectiveFilter = {
      terminalKeys: [],
      userKeys: [],
      channels: [],
      alwaysShowNewLocalTickets: true,
    };
    source = 'ALL_DEFAULT';
  }

  const activeAxesSummary: string[] = [];
  if (effectiveFilter.channels.length > 0) {
    activeAxesSummary.push(
      `Canal: ${effectiveFilter.channels.map(formatChannelLabel).join(', ')}`
    );
  }
  if (effectiveFilter.terminalKeys.length > 0) {
    activeAxesSummary.push(`Terminal: ${effectiveFilter.terminalKeys.join(', ')}`);
  }
  if (effectiveFilter.userKeys.length > 0) {
    activeAxesSummary.push(`Usuario: ${effectiveFilter.userKeys.join(', ')}`);
  }

  return {
    effectiveFilter,
    source,
    isFilteringActive: activeAxesSummary.length > 0,
    activeAxesSummary,
  };
}

function buildExpandedUserKeySet(
  userKeys: string[],
  operarios: OperarioPos[] = []
): Set<string> {
  const expanded = new Set<string>();
  for (const key of userKeys) {
    const norm = normalizeCashierFilterKey(key);
    if (!norm) continue;
    expanded.add(norm);
    for (const op of operarios) {
      const uname = normalizeCashierFilterKey(op.username);
      const cname = normalizeCashierFilterKey(op.nombre_cajero);
      if (uname === norm || cname === norm) {
        if (uname) expanded.add(uname);
        if (cname) expanded.add(cname);
      }
    }
  }
  return expanded;
}

function isOrderCreatedInLocalSession(
  orden: PosOrden,
  sessionCreatedOrderIds?: ReadonlySet<string>,
  resolveCanonicalOrderId?: (id: string) => string
): boolean {
  if (!sessionCreatedOrderIds || sessionCreatedOrderIds.size === 0) return false;
  if (sessionCreatedOrderIds.has(orden.id)) return true;
  if (resolveCanonicalOrderId) {
    const canonicalOrd = resolveCanonicalOrderId(orden.id);
    if (canonicalOrd && sessionCreatedOrderIds.has(canonicalOrd)) return true;
    for (const trackedId of Array.from(sessionCreatedOrderIds)) {
      if (resolveCanonicalOrderId(trackedId) === canonicalOrd) {
        return true;
      }
    }
  }
  return false;
}

export function filterOrdersForCashierDisplay(params: {
  openOrders: PosOrden[];
  filter: CashierTicketVisibilityFilter;
  currentCajaId?: string | null;
  currentCajaNombre?: string | null;
  sessionCreatedOrderIds?: ReadonlySet<string>;
  resolveCanonicalOrderId?: (id: string) => string;
  cajasCatalogo?: PosCaja[];
  operarios?: OperarioPos[];
}): ApplyCashierTicketFilterResult {
  const openOrders = Array.isArray(params.openOrders) ? params.openOrders : [];
  const totalOpenCount = openOrders.length;
  const filter = sanitizeCashierTicketFilter(params.filter);

  const hasChannelFilter = filter.channels.length > 0;
  const hasTerminalFilter = filter.terminalKeys.length > 0;
  const hasUserFilter = filter.userKeys.length > 0;

  if (!hasChannelFilter && !hasTerminalFilter && !hasUserFilter) {
    return {
      visibleOrders: [...openOrders],
      totalOpenCount,
      visibleCount: totalOpenCount,
      hiddenCount: 0,
    };
  }

  const channelSet = new Set(filter.channels);
  const terminalSet = new Set(filter.terminalKeys);
  const userSet = buildExpandedUserKeySet(filter.userKeys, params.operarios);
  const cajasCatalogo = params.cajasCatalogo || [];

  const visibleOrders = openOrders.filter((orden) => {
    if (
      filter.alwaysShowNewLocalTickets &&
      isOrderCreatedInLocalSession(
        orden,
        params.sessionCreatedOrderIds,
        params.resolveCanonicalOrderId
      )
    ) {
      return true;
    }

    if (hasChannelFilter) {
      const ch = classifyOrderFilterChannel(orden);
      if (!channelSet.has(ch)) return false;
    }

    if (hasTerminalFilter) {
      const origin = resolveOrderOriginTerminal(orden, cajasCatalogo);
      const originMatches =
        terminalSet.has(origin.canonicalKey) ||
        (origin.terminalId ? terminalSet.has(normalizeCashierFilterKey(origin.terminalId)) : false) ||
        terminalSet.has(normalizeCashierFilterKey(origin.terminalName));
      if (!originMatches) return false;
    }

    if (hasUserFilter) {
      const candidates = [
        normalizeCashierFilterKey(orden.mesero_nombre),
        normalizeCashierFilterKey(orden.creado_por_usuario),
        normalizeCashierFilterKey(orden.cajero_nombre),
      ].filter(Boolean);
      const userMatches = candidates.some((c) => userSet.has(c));
      if (!userMatches) return false;
    }

    return true;
  });

  return {
    visibleOrders,
    totalOpenCount,
    visibleCount: visibleOrders.length,
    hiddenCount: Math.max(0, totalOpenCount - visibleOrders.length),
  };
}

export function buildCashierTicketFilterStorageKey(
  cajaId: string | null | undefined,
  username: string | null | undefined
): string {
  const cId = String(cajaId || 'DEFAULT_CAJA').trim() || 'DEFAULT_CAJA';
  const uNorm = normalizeCashierFilterKey(username || 'ANON') || 'ANON';
  return `pos_ticket_filter_v1:${cId}:${uNorm}`;
}

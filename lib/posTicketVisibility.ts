/**
 * Motor puro de visibilidad y titularidad estricta de tickets POS
 * compartido entre Comandera Escritorio (PC) y Comandera Android (APK).
 * CERO imports de React o next/*.
 */

export interface AuthenticatedWaiterIdentity {
  id?: string | null;
  username?: string | null;
  nombre: string;
}

export interface TicketOwnershipRecord {
  id: string;
  estado?: string | null;
  canal_venta?: string | null;
  mesa_numero?: number | null;
  mesero_id?: string | null;
  mesero_nombre?: string | null;
  creado_por_usuario?: string | null;
  cajero_nombre?: string | null;
}

export function normalizeOwnershipText(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isCounterChannelWithoutWaiter(canalVenta?: string | null): boolean {
  const canal = String(canalVenta || '').trim().toUpperCase();
  return canal === 'MOSTRADOR' || canal === 'MOSTRADOR_LLEVAR';
}

/**
 * Evalúa estrictamente si un ticket pertenece al mesero autenticado.
 * - CERO bypass por rol ADMIN/GESTOR.
 * - CERO apropiación de tickets sin dueño (!owner).
 * - Tickets de MOSTRADOR / MOSTRADOR_LLEVAR creados en Caja sin mesero_nombre
 *   siempre devuelven false en Comanderas.
 */
export function isTicketOwnedByWaiterStrict(
  order: TicketOwnershipRecord | null | undefined,
  waiter: AuthenticatedWaiterIdentity | null | undefined
): boolean {
  if (!order || !waiter) return false;

  const orderMeseroId = String(order.mesero_id || '').trim();
  const waiterId = String(waiter.id || '').trim();
  if (orderMeseroId && waiterId && orderMeseroId === waiterId) {
    return true;
  }

  const waiterNombreNorm = normalizeOwnershipText(waiter.nombre);
  const waiterUsernameNorm = normalizeOwnershipText(waiter.username);
  if (!waiterNombreNorm && !waiterUsernameNorm) {
    return false;
  }

  const matchesWaiterIdentity = (candidateNorm: string): boolean => {
    if (!candidateNorm) return false;
    return (
      (Boolean(waiterNombreNorm) && candidateNorm === waiterNombreNorm) ||
      (Boolean(waiterUsernameNorm) && candidateNorm === waiterUsernameNorm)
    );
  };

  const orderMeseroNombreNorm = normalizeOwnershipText(order.mesero_nombre);
  if (orderMeseroNombreNorm) {
    return matchesWaiterIdentity(orderMeseroNombreNorm);
  }

  // Solo cuando mesero_nombre está vacío y no es un ticket de Mostrador de Caja
  if (isCounterChannelWithoutWaiter(order.canal_venta)) {
    return false;
  }

  const orderCreatedByNorm = normalizeOwnershipText(order.creado_por_usuario);
  if (orderCreatedByNorm) {
    return matchesWaiterIdentity(orderCreatedByNorm);
  }

  return false;
}

export interface ResolveVisibleOpenTicketsInput<T extends TicketOwnershipRecord> {
  openOrders: ReadonlyArray<T>;
  visibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  activeWaiter: AuthenticatedWaiterIdentity | null;
  currentActiveOrderId: string | null;
  explicitForeignPreviewOrderId: string | null;
}

export interface ResolveVisibleOpenTicketsResult<T extends TicketOwnershipRecord> {
  ownedOrders: T[];
  visibleStripOrders: T[];
  nextActiveOrderId: string | null;
  nextExplicitForeignPreviewOrderId: string | null;
  isActiveOrderForeignReadOnly: boolean;
}

export function resolveVisibleOpenTickets<T extends TicketOwnershipRecord>(
  input: ResolveVisibleOpenTicketsInput<T>
): ResolveVisibleOpenTicketsResult<T> {
  const {
    openOrders,
    visibilityScope,
    activeWaiter,
    currentActiveOrderId,
    explicitForeignPreviewOrderId,
  } = input;

  if (visibilityScope === 'ALL_OPEN_ORDERS') {
    const all = [...openOrders];
    const nextActiveOrderId =
      currentActiveOrderId && all.some((o) => o.id === currentActiveOrderId)
        ? currentActiveOrderId
        : all[0]?.id ?? null;

    return {
      ownedOrders: all,
      visibleStripOrders: all,
      nextActiveOrderId,
      nextExplicitForeignPreviewOrderId: null,
      isActiveOrderForeignReadOnly: false,
    };
  }

  // OWNED_PLUS_EXPLICIT_PREVIEW (Comanderas PC y Android)
  if (!activeWaiter) {
    return {
      ownedOrders: [],
      visibleStripOrders: [],
      nextActiveOrderId: null,
      nextExplicitForeignPreviewOrderId: null,
      isActiveOrderForeignReadOnly: false,
    };
  }

  const ownedOrders = openOrders.filter((o) => isTicketOwnedByWaiterStrict(o, activeWaiter));

  if (
    explicitForeignPreviewOrderId &&
    currentActiveOrderId === explicitForeignPreviewOrderId &&
    !ownedOrders.some((o) => o.id === explicitForeignPreviewOrderId)
  ) {
    const previewOrder = openOrders.find((o) => o.id === explicitForeignPreviewOrderId);
    if (previewOrder) {
      return {
        ownedOrders,
        visibleStripOrders: [previewOrder, ...ownedOrders],
        nextActiveOrderId: previewOrder.id,
        nextExplicitForeignPreviewOrderId: previewOrder.id,
        isActiveOrderForeignReadOnly: true,
      };
    }
  }

  const nextActiveOrderId =
    currentActiveOrderId && ownedOrders.some((o) => o.id === currentActiveOrderId)
      ? currentActiveOrderId
      : ownedOrders[0]?.id ?? null;

  return {
    ownedOrders,
    visibleStripOrders: ownedOrders,
    nextActiveOrderId,
    nextExplicitForeignPreviewOrderId: null,
    isActiveOrderForeignReadOnly: false,
  };
}

export function cycleVisibleTicketId<T extends { id: string }>(
  visibleStripOrders: ReadonlyArray<T>,
  currentActiveOrderId: string | null,
  delta: 1 | -1
): string | null {
  if (!visibleStripOrders || visibleStripOrders.length === 0) return null;
  if (visibleStripOrders.length === 1) return visibleStripOrders[0].id;
  const currentIdx = currentActiveOrderId
    ? visibleStripOrders.findIndex((o) => o.id === currentActiveOrderId)
    : -1;
  if (currentIdx < 0) {
    return delta === 1
      ? visibleStripOrders[0].id
      : visibleStripOrders[visibleStripOrders.length - 1].id;
  }
  const nextIdx = (currentIdx + delta + visibleStripOrders.length) % visibleStripOrders.length;
  return visibleStripOrders[nextIdx].id;
}

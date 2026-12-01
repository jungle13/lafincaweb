/**
 * Reglas de negocio, permisos por rol de terminal y candado anti-doble-cobro
 * para operación Multi-Caja + Comanderos de Salón en ELIANA POS.
 */

export const COMANDERO_FORBIDDEN_ACTIONS = new Set([
  'FACTURAR_ORDEN',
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
]);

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
    return { allowed: true, requiresSupervisor: true };
  }
  if (action === 'ANULAR_ITEM_ORDEN' && itemEstadoComanda && itemEstadoComanda !== 'PENDIENTE') {
    return { allowed: true, requiresSupervisor: true };
  }
  return { allowed: true };
}

export function evaluateCheckoutLock(
  orden: {
    estado?: string | null;
    bloqueada_cobro_por?: string | null;
    bloqueada_cobro_hasta?: string | null;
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
    const untilMs = orden.bloqueada_cobro_hasta ? new Date(orden.bloqueada_cobro_hasta).getTime() : 0;
    if (Number.isFinite(untilMs) && untilMs > nowMs) {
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

export async function hashWaiterPin(userId: string, pin: string): Promise<string> {
  const input = `pospin:${userId}:${pin.trim()}`;
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

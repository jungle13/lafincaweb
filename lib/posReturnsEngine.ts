import { roundToColombianCash50 } from './colombianCurrency';

/**
 * Normaliza el monto manual de devolución en COP preservando explícitamente el 0
 * y evitando coerción falsy (`0 || total`).
 */
export function normalizeReturnManualAmount(
  val: number | string | null | undefined
): number | undefined {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  const num = Number(val);
  if (!Number.isFinite(num)) return undefined;
  return roundToColombianCash50(Math.max(0, num)).rounded;
}

export interface BuildPosReturnPayloadInput {
  orden_id: string;
  item_id?: string | null;
  cantidad_devuelta?: number;
  valor_devuelto_manual?: number | string | null;
  afecta_costo?: boolean;
  motivo?: string;
  caja_id?: string | null;
  sesion_caja_id?: string | null;
  [key: string]: unknown;
}

export interface BuildPosReturnPayloadMeta {
  es_ticket_completo: boolean;
  fecha: string;
  caja_nombre: string;
  cajero_nombre: string;
}

/**
 * Construye el payload canónico para `rpc_devolver_item_o_ticket` preservando `0`
 * en `valor_devuelto_manual` y el flag booleano `afecta_costo`.
 */
export function buildPosReturnRpcPayload(
  body: BuildPosReturnPayloadInput,
  meta: BuildPosReturnPayloadMeta
): Record<string, unknown> {
  const normalizedManual = normalizeReturnManualAmount(body.valor_devuelto_manual);
  const afectaCosto = typeof body.afecta_costo === 'boolean' ? body.afecta_costo : true;

  return {
    ...body,
    ...(normalizedManual !== undefined ? { valor_devuelto_manual: normalizedManual } : {}),
    afecta_costo: afectaCosto,
    metodo_reembolso: 'EFECTIVO',
    es_ticket_completo: meta.es_ticket_completo,
    fecha: meta.fecha,
    caja_nombre: meta.caja_nombre,
    cajero_nombre: meta.cajero_nombre,
  };
}

export interface ReturnDistributionItemInput {
  id: string;
  cantidad: number;
  precio_unitario: number;
}

export interface ReturnDistributionRow {
  id: string;
  valor_devuelto: number;
}

/**
 * Espejo puro de la distribución proporcional del RPC `rpc_devolver_item_o_ticket`
 * para validar en pruebas unitarias que `valor_devuelto_manual = 0` asigna 0 a todas las filas.
 */
export function simulateReturnDistribution(
  items: ReturnDistributionItemInput[],
  valorDevueltoManual?: number | null
): ReturnDistributionRow[] {
  if (items.length === 0) return [];
  const ordered = [...items].sort(
    (a, b) => b.precio_unitario - a.precio_unitario || a.id.localeCompare(b.id)
  );
  const subtotalTeorico = ordered.reduce(
    (acc, it) => acc + Math.max(0, it.cantidad) * Math.max(0, it.precio_unitario),
    0
  );
  const normalizedManual = normalizeReturnManualAmount(valorDevueltoManual);
  const targetTotal =
    normalizedManual !== undefined
      ? normalizedManual
      : roundToColombianCash50(subtotalTeorico).rounded;

  let asignadoAcum = 0;
  return ordered.map((it, idx) => {
    const itemTeorico = Math.max(0, it.cantidad) * Math.max(0, it.precio_unitario);
    let valDev = 0;
    if (targetTotal === 0) {
      valDev = 0;
    } else if (idx === ordered.length - 1) {
      valDev = Math.max(0, targetTotal - asignadoAcum);
    } else if (subtotalTeorico > 0) {
      valDev = Math.min(
        Math.max(0, targetTotal - asignadoAcum),
        roundToColombianCash50(targetTotal * (itemTeorico / subtotalTeorico)).rounded
      );
    }
    asignadoAcum += valDev;
    return { id: it.id, valor_devuelto: valDev };
  });
}

/**
 * Espejo puro de la fórmula canónica de `rpc_calcular_cierre_caja` para arqueo en efectivo.
 */
export function computeExpectedCashAfterReturns(params: {
  efectivoInicial: number;
  ventasEfectivo: number;
  abonosCreditoEfectivo?: number;
  entradasEfectivo?: number;
  salidasCajaMenor?: number;
  devolucionesEfectivo: Array<{ valor_devuelto: number; metodo_reembolso?: string }>;
}): number {
  const totalDevEf = params.devolucionesEfectivo
    .filter((d) => (d.metodo_reembolso || 'EFECTIVO') === 'EFECTIVO')
    .reduce((acc, d) => acc + Math.max(0, Number(d.valor_devuelto ?? 0)), 0);

  const raw =
    params.efectivoInicial +
    params.ventasEfectivo +
    (params.abonosCreditoEfectivo ?? 0) +
    (params.entradasEfectivo ?? 0) -
    (params.salidasCajaMenor ?? 0) -
    totalDevEf;

  return Math.max(0, roundToColombianCash50(raw).rounded);
}

/**
 * Solo abre el cajón monedero si existe salida física de efectivo (> 0).
 */
export function shouldOpenDrawerOnReturn(valorDevueltoManual?: number | null): boolean {
  const normalized = normalizeReturnManualAmount(valorDevueltoManual);
  if (normalized === undefined) return true;
  return normalized > 0;
}

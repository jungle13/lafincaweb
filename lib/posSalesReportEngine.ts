import { calcularDiscriminacionImpoconsumo } from './impoconsumoCalculator';
import {
  centerWrapped,
  enforceCols,
  getPaperCols,
  itemRow58,
  kvRow,
  sepLine,
  wrapWords,
} from './thermal58Layout';

export type SalesReportPaperWidth = 58 | 80;

export type SalesReportMode =
  | 'POR_CAJA'
  | 'POR_INSUMO'
  | 'POR_CANAL'
  | 'POR_METODO_PAGO';

export type SalesReportCajaDetail = 'RESUMIDO' | 'DETALLADO';

export type SalesReportCanalDetail =
  | 'SOLO_COMPROBANTES'
  | 'COMPROBANTES_CON_DETALLE'
  | 'INSUMOS_VENDIDOS';

export type SalesReportMetodoDetail =
  | 'COMPROBANTES_Y_VALOR'
  | 'COMPROBANTES_CON_DETALLE'
  | 'INSUMOS_CANTIDADES_Y_TOTAL';

export type SalesReportTaxDisplayMode =
  | 'CON_IMPOCONSUMO'
  | 'SIN_IMPOCONSUMO_BASE';

export type SalesReportCajaFilterMode =
  | 'TODAS'
  | 'SOLO_PRINCIPAL'
  | 'ESPECIFICA';

export interface SalesReportCajaFilter {
  mode: SalesReportCajaFilterMode;
  cajaNombre?: string | null;
  principalCajaNombre?: string | null;
}

export interface SalesReportItemInput {
  producto_id?: string | null;
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  tarifa_impuesto?: number | null;
  estado_comanda?: string | null;
  notas_comanda?: string | null;
}

export interface SalesReportPagoDetalleInput {
  metodo_pago: string;
  monto_aplicado: number;
  monto_recibido?: number;
  cambio_devuelto?: number;
}

export interface SalesReportOrderInput {
  id: string;
  consecutivo: string;
  fecha?: string;
  caja_nombre?: string | null;
  cajero_nombre?: string | null;
  mesero_nombre?: string | null;
  canal_venta: string;
  mesa_numero?: number | null;
  cliente_nombre?: string | null;
  cliente_telefono?: string | null;
  cliente_direccion?: string | null;
  metodo_pago?: string | null;
  estado?: string | null;
  subtotal_bruto?: number;
  descuento?: number;
  propina?: number;
  costo_domicilio?: number;
  gran_total: number;
  pago_efectivo?: number;
  pago_datafono?: number;
  pago_transferencia?: number;
  pago_credito?: number;
  efectivo_recibido?: number;
  cambio_entregado?: number;
  sesion_caja_id?: string | null;
  pagado_at?: string | null;
  closed_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  items?: SalesReportItemInput[];
  pagos_detalle?: SalesReportPagoDetalleInput[];
}

export interface SalesReportDevolucionInput {
  id?: string;
  orden_id?: string;
  orden_consecutivo?: string | null;
  nombre_producto?: string | null;
  cantidad_devuelta?: number;
  valor_devuelto: number;
  metodo_reembolso?: string | null;
  motivo?: string | null;
  caja_nombre?: string | null;
  sesion_caja_id?: string | null;
}

export interface SalesReportAbonoInput {
  id?: string;
  fecha?: string;
  cliente_nombre?: string | null;
  orden_consecutivo?: string | null;
  monto: number;
  metodo_pago: string;
  caja_nombre?: string | null;
  sesion_caja_id?: string | null;
  created_at?: string | null;
}

export interface SalesReportHeaderInfo {
  nombreComercial?: string;
  nit?: string;
  direccion?: string;
  telefono?: string;
  subtituloComercial?: string;
}

export interface SalesReportInput {
  fecha: string;
  scopeLabel: string;
  impresoPor: string;
  cajaActual: string;
  cajaFilter?: SalesReportCajaFilter;
  anchoMm: SalesReportPaperWidth;
  mode: SalesReportMode;
  cajaDetail?: SalesReportCajaDetail;
  canalDetail?: SalesReportCanalDetail;
  metodoDetail?: SalesReportMetodoDetail;
  taxDisplayMode: SalesReportTaxDisplayMode;
  ordenes: SalesReportOrderInput[];
  devoluciones?: SalesReportDevolucionInput[];
  abonosCredito?: SalesReportAbonoInput[];
  header?: SalesReportHeaderInfo;
  impresoHora?: string;
}

export interface ConsolidatedInsumoRow {
  key: string;
  nombre: string;
  cantidad: number;
  precioUnitarioDisplay: number;
  totalDisplay: number;
  totalOriginalConImpuesto: number;
  tarifaImpoconsumo: 0 | 8;
  precioVariable: boolean;
}

export interface SalesReportSummary {
  cantidadComprobantesVenta: number;
  cantidadConsumosInternos: number;
  cantidadPagosMixtos: number;
  cantidadDevoluciones: number;
  cantidadAbonosCredito: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransferencia: number;
  ventasCredito: number;
  consumosInternosRef: number;
  abonosEfectivo: number;
  abonosDatafono: number;
  abonosTransferencia: number;
  abonosTotal: number;
  devolucionesTotal: number;
  descuentosTotal: number;
  propinasTotal: number;
  baseGravable8: number;
  impoconsumo8: number;
  excluido0: number;
  propina0: number;
  totalGeneral: number;
}

export interface SalesReportResult {
  title: string;
  cols: number;
  text: string;
  lines: string[];
  previewText: string;
  previewLines: string[];
  summary: SalesReportSummary;
  consolidatedItems: ConsolidatedInsumoRow[];
}

function normalizeCajaName(name?: string | null): string {
  return String(name || '').trim().toUpperCase();
}

export function filterSalesReportDataByCaja(params: {
  filter?: SalesReportCajaFilter;
  fallbackCajaActual: string;
  ordenes: SalesReportOrderInput[];
  devoluciones?: SalesReportDevolucionInput[];
  abonosCredito?: SalesReportAbonoInput[];
}): {
  ordenes: SalesReportOrderInput[];
  devoluciones: SalesReportDevolucionInput[];
  abonosCredito: SalesReportAbonoInput[];
  cajaHeaderLabel: string;
} {
  const ordenes = params.ordenes || [];
  const devoluciones = params.devoluciones || [];
  const abonosCredito = params.abonosCredito || [];
  const fallback = String(params.fallbackCajaActual || 'CAJA PRINCIPAL').trim();
  const filter = params.filter;

  if (!filter) {
    return {
      ordenes,
      devoluciones,
      abonosCredito,
      cajaHeaderLabel: fallback,
    };
  }

  if (filter.mode === 'TODAS') {
    return {
      ordenes,
      devoluciones,
      abonosCredito,
      cajaHeaderLabel: 'TODAS LAS CAJAS',
    };
  }

  if (filter.mode === 'SOLO_PRINCIPAL') {
    let target = String(filter.principalCajaNombre || '').trim();
    if (!target) {
      const candidate =
        ordenes.find((o) => /principal/i.test(String(o.caja_nombre || '')))?.caja_nombre ||
        devoluciones.find((d) => /principal/i.test(String(d.caja_nombre || '')))?.caja_nombre ||
        abonosCredito.find((a) => /principal/i.test(String(a.caja_nombre || '')))?.caja_nombre ||
        '';
      target = String(candidate || fallback).trim();
    }
    const targetNorm = normalizeCajaName(target);
    const matchCaja = (raw?: string | null) =>
      normalizeCajaName(raw || fallback) === targetNorm;
    return {
      ordenes: ordenes.filter((o) => matchCaja(o.caja_nombre)),
      devoluciones: devoluciones.filter((d) => matchCaja(d.caja_nombre)),
      abonosCredito: abonosCredito.filter((a) => matchCaja(a.caja_nombre)),
      cajaHeaderLabel: /principal/i.test(target)
        ? target
        : `CAJA PRINCIPAL (${target})`,
    };
  }

  const target = String(filter.cajaNombre || fallback).trim();
  const targetNorm = normalizeCajaName(target);
  const matchCaja = (raw?: string | null) =>
    normalizeCajaName(raw || fallback) === targetNorm;
  return {
    ordenes: ordenes.filter((o) => matchCaja(o.caja_nombre)),
    devoluciones: devoluciones.filter((d) => matchCaja(d.caja_nombre)),
    abonosCredito: abonosCredito.filter((a) => matchCaja(a.caja_nombre)),
    cajaHeaderLabel: target,
  };
}

const REPORT_TITLES: Record<SalesReportMode, string> = {
  POR_CAJA: 'REPORTE DE VENTAS POR CAJA',
  POR_INSUMO: 'REPORTE DE VENTAS POR INSUMO',
  POR_CANAL: 'REPORTE DE VENTAS POR CANAL',
  POR_METODO_PAGO: 'REPORTE DE VENTAS POR MEDIO DE PAGO',
};

function fmtMoney(val: number): string {
  const rounded = Math.round(Number(val || 0));
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('es-CO')}`;
}

function fmtQty(qty: number): string {
  const n = Number(qty || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function fmtHora(iso?: string | null): string {
  if (!iso) return '--:--';
  try {
    return new Date(iso).toLocaleTimeString('es-CO', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '--:--';
  }
}

function normalizeNameKey(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getCanonicalInsumoKey(it: SalesReportItemInput): string {
  const pid = String(it.producto_id || '').trim().toLowerCase();
  if (pid) return `id:${pid}`;
  return `name:${normalizeNameKey(it.nombre_producto)}`;
}

function normalizeTarifa(tarifa?: number | null): 0 | 8 {
  return tarifa === 0 ? 0 : 8;
}

export function computeDisplayPriceForTaxMode(
  valorConImpuesto: number,
  tarifaImpoconsumo: number | null | undefined,
  mode: SalesReportTaxDisplayMode
): number {
  const val = Math.round(Number(valorConImpuesto || 0));
  const tarifa = normalizeTarifa(tarifaImpoconsumo);
  if (mode === 'CON_IMPOCONSUMO' || tarifa === 0) {
    return val;
  }
  return Math.round(val / (1 + tarifa / 100));
}

function isOrderConsumoInterno(o: SalesReportOrderInput): boolean {
  return String(o.metodo_pago || '').toUpperCase() === 'CONSUMO_INTERNO';
}

function getActiveItems(o: SalesReportOrderInput): SalesReportItemInput[] {
  return (o.items || []).filter(
    (it) => String(it.estado_comanda || '').toUpperCase() !== 'ANULADO'
  );
}

function getOrderPaymentBreakdown(o: SalesReportOrderInput) {
  let ef = Number(o.pago_efectivo || 0);
  let dat = Number(o.pago_datafono || 0);
  let trf = Number(o.pago_transferencia || 0);
  let cred = Number(o.pago_credito || 0);

  if (ef + dat + trf + cred <= 0 && !isOrderConsumoInterno(o)) {
    const m = String(o.metodo_pago || 'EFECTIVO').toUpperCase();
    const total = Number(o.gran_total || 0);
    if (m === 'DATAFONO') dat = total;
    else if (m === 'TRANSFERENCIA') trf = total;
    else if (m === 'CREDITO') cred = total;
    else ef = total;
  }

  return {
    efectivo: Math.round(ef),
    datafono: Math.round(dat),
    transferencia: Math.round(trf),
    credito: Math.round(cred),
  };
}

function isOrderPagoMixto(o: SalesReportOrderInput): boolean {
  if (isOrderConsumoInterno(o)) return false;
  if (String(o.metodo_pago || '').toUpperCase() === 'MIXTO') return true;
  const p = getOrderPaymentBreakdown(o);
  const positives = [p.efectivo, p.datafono, p.transferencia, p.credito].filter((v) => v > 0).length;
  return positives > 1;
}

function getOrderRecibidoYDevuelto(o: SalesReportOrderInput): { recibido: number; devuelto: number } {
  if (isOrderConsumoInterno(o)) return { recibido: 0, devuelto: 0 };
  const pagos = o.pagos_detalle || [];
  let recibido = Number(o.efectivo_recibido || 0);
  let devuelto = Number(o.cambio_entregado || 0);
  if (recibido <= 0 && pagos.length > 0) {
    recibido = pagos.reduce((acc, p) => acc + Number(p.monto_recibido || p.monto_aplicado || 0), 0);
    devuelto = pagos.reduce((acc, p) => acc + Number(p.cambio_devuelto || 0), 0);
  }
  if (recibido <= 0) {
    recibido = Math.round(Number(o.gran_total || 0));
  }
  return { recibido: Math.round(recibido), devuelto: Math.max(0, Math.round(devuelto)) };
}

function getMetodoLabelShort(o: SalesReportOrderInput): string {
  if (isOrderConsumoInterno(o)) return 'CONSUMO INT.';
  if (isOrderPagoMixto(o)) return 'PAGO MIXTO';
  const m = String(o.metodo_pago || 'EFECTIVO').toUpperCase();
  if (m === 'DATAFONO') return 'DATAFONO';
  if (m === 'TRANSFERENCIA') return 'TRANSFERENCIA';
  if (m === 'CREDITO') return 'CREDITO';
  return 'EFECTIVO';
}

function getCanalBucket(o: SalesReportOrderInput): 'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO' {
  const c = String(o.canal_venta || '').toUpperCase();
  if (c === 'SALON_MESA') return 'SALON_MESA';
  if (c === 'DOMICILIO') return 'DOMICILIO';
  return 'MOSTRADOR_LLEVAR';
}

const CANAL_LABELS: Record<'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO', string> = {
  SALON_MESA: 'SALON MESAS',
  MOSTRADOR_LLEVAR: 'MOSTRADOR PARA LLEVAR',
  DOMICILIO: 'DOMICILIOS',
};

type MetodoBucketKey =
  | 'EFECTIVO'
  | 'DATAFONO'
  | 'TRANSFERENCIA'
  | 'CREDITO'
  | 'PAGO_MIXTO'
  | 'CONSUMO_INTERNO';

const METODO_LABELS: Record<MetodoBucketKey, string> = {
  EFECTIVO: 'EFECTIVO',
  DATAFONO: 'DATAFONO',
  TRANSFERENCIA: 'TRANSFERENCIA',
  CREDITO: 'CREDITO',
  PAGO_MIXTO: 'PAGO MIXTO',
  CONSUMO_INTERNO: 'CONSUMO INTERNO',
};

function getMetodoBucket(o: SalesReportOrderInput): MetodoBucketKey {
  if (isOrderConsumoInterno(o)) return 'CONSUMO_INTERNO';
  if (isOrderPagoMixto(o)) return 'PAGO_MIXTO';
  const m = String(o.metodo_pago || 'EFECTIVO').toUpperCase();
  if (m === 'DATAFONO') return 'DATAFONO';
  if (m === 'TRANSFERENCIA') return 'TRANSFERENCIA';
  if (m === 'CREDITO') return 'CREDITO';
  return 'EFECTIVO';
}

function sortOrdersChronologically(ordenes: SalesReportOrderInput[]): SalesReportOrderInput[] {
  return [...ordenes].sort((a, b) => {
    const ka = String(a.pagado_at || a.closed_at || a.updated_at || a.created_at || a.consecutivo || '');
    const kb = String(b.pagado_at || b.closed_at || b.updated_at || b.created_at || b.consecutivo || '');
    return ka.localeCompare(kb) || String(a.consecutivo || '').localeCompare(String(b.consecutivo || ''));
  });
}

function consolidateInsumos(
  ordenes: SalesReportOrderInput[],
  taxDisplayMode: SalesReportTaxDisplayMode
): ConsolidatedInsumoRow[] {
  const map = new Map<
    string,
    {
      key: string;
      nombre: string;
      cantidad: number;
      totalOriginal: number;
      tarifa: 0 | 8;
      minUnit: number;
      maxUnit: number;
    }
  >();

  for (const o of ordenes) {
    if (isOrderConsumoInterno(o)) continue;
    for (const it of getActiveItems(o)) {
      const qty = Number(it.cantidad || 0);
      if (qty <= 0) continue;
      const sub = Math.round(Number(it.subtotal || 0));
      const unitRaw = Number(it.precio_unitario || 0) > 0
        ? Math.round(Number(it.precio_unitario))
        : Math.round(sub / qty);
      const tarifa = normalizeTarifa(it.tarifa_impuesto);
      const key = getCanonicalInsumoKey(it);

      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          nombre: String(it.nombre_producto || 'Sin nombre').trim(),
          cantidad: qty,
          totalOriginal: sub,
          tarifa,
          minUnit: unitRaw,
          maxUnit: unitRaw,
        });
      } else {
        existing.cantidad += qty;
        existing.totalOriginal += sub;
        if (unitRaw < existing.minUnit) existing.minUnit = unitRaw;
        if (unitRaw > existing.maxUnit) existing.maxUnit = unitRaw;
      }
    }
  }

  return Array.from(map.values())
    .map((row) => {
      const precioVariable = row.minUnit !== row.maxUnit;
      const unitOriginal = precioVariable
        ? Math.round(row.totalOriginal / row.cantidad)
        : row.minUnit;
      const unitDisplay = computeDisplayPriceForTaxMode(unitOriginal, row.tarifa, taxDisplayMode);
      const totalDisplay = computeDisplayPriceForTaxMode(row.totalOriginal, row.tarifa, taxDisplayMode);
      return {
        key: row.key,
        nombre: row.nombre,
        cantidad: row.cantidad,
        precioUnitarioDisplay: unitDisplay,
        totalDisplay,
        totalOriginalConImpuesto: row.totalOriginal,
        tarifaImpoconsumo: row.tarifa,
        precioVariable,
      };
    })
    .sort((a, b) => b.totalOriginalConImpuesto - a.totalOriginalConImpuesto || a.nombre.localeCompare(b.nombre));
}

function computeSummary(
  ordenes: SalesReportOrderInput[],
  devoluciones: SalesReportDevolucionInput[],
  abonosCredito: SalesReportAbonoInput[]
): SalesReportSummary {
  let cantidadComprobantesVenta = 0;
  let cantidadConsumosInternos = 0;
  let cantidadPagosMixtos = 0;
  let ventasEfectivo = 0;
  let ventasDatafono = 0;
  let ventasTransferencia = 0;
  let ventasCredito = 0;
  let consumosInternosRef = 0;
  let descuentosTotal = 0;
  let propinasTotal = 0;
  let baseGravable8 = 0;
  let impoconsumo8 = 0;
  let excluido0 = 0;
  let propina0 = 0;
  let totalGeneral = 0;

  for (const o of ordenes) {
    if (isOrderConsumoInterno(o)) {
      cantidadConsumosInternos += 1;
      consumosInternosRef += Math.round(Number(o.subtotal_bruto || o.gran_total || 0));
      continue;
    }

    cantidadComprobantesVenta += 1;
    if (isOrderPagoMixto(o)) cantidadPagosMixtos += 1;

    const p = getOrderPaymentBreakdown(o);
    ventasEfectivo += p.efectivo;
    ventasDatafono += p.datafono;
    ventasTransferencia += p.transferencia;
    ventasCredito += p.credito;

    descuentosTotal += Math.round(Number(o.descuento || 0));
    propinasTotal += Math.round(Number(o.propina || 0));
    totalGeneral += Math.round(Number(o.gran_total || 0));

    const brk = calcularDiscriminacionImpoconsumo({
      items: getActiveItems(o).map((it) => ({
        subtotal: Number(it.subtotal || 0),
        tarifaImpoconsumo: normalizeTarifa(it.tarifa_impuesto),
      })),
      descuento: Number(o.descuento || 0),
      costoDomicilio: Number(o.costo_domicilio || 0),
      propina: Number(o.propina || 0),
    });
    baseGravable8 += brk.baseGravable8;
    impoconsumo8 += brk.impoconsumo8;
    excluido0 += brk.excluido0;
    propina0 += brk.propina0;
  }

  let abonosEfectivo = 0;
  let abonosDatafono = 0;
  let abonosTransferencia = 0;
  for (const ab of abonosCredito) {
    const monto = Math.round(Number(ab.monto || 0));
    if (monto <= 0) continue;
    const m = String(ab.metodo_pago || 'EFECTIVO').toUpperCase();
    if (m === 'DATAFONO') abonosDatafono += monto;
    else if (m === 'TRANSFERENCIA') abonosTransferencia += monto;
    else abonosEfectivo += monto;
  }

  const devolucionesTotal = devoluciones.reduce(
    (acc, d) => acc + Math.round(Number(d.valor_devuelto || 0)),
    0
  );

  return {
    cantidadComprobantesVenta,
    cantidadConsumosInternos,
    cantidadPagosMixtos,
    cantidadDevoluciones: devoluciones.length,
    cantidadAbonosCredito: abonosCredito.length,
    ventasEfectivo,
    ventasDatafono,
    ventasTransferencia,
    ventasCredito,
    consumosInternosRef,
    abonosEfectivo,
    abonosDatafono,
    abonosTransferencia,
    abonosTotal: abonosEfectivo + abonosDatafono + abonosTransferencia,
    devolucionesTotal,
    descuentosTotal,
    propinasTotal,
    baseGravable8,
    impoconsumo8,
    excluido0,
    propina0,
    totalGeneral,
  };
}

function renderTicketSummaryRow(o: SalesReportOrderInput, cols: number): string[] {
  const out: string[] = [];
  const metodo = getMetodoLabelShort(o);
  const total = Math.round(Number(o.gran_total || 0));
  const { recibido, devuelto } = getOrderRecibidoYDevuelto(o);
  out.push(...kvRow(`${o.consecutivo} ${metodo}`, fmtMoney(total), cols));
  if (!isOrderConsumoInterno(o)) {
    out.push(
      ...wrapWords(`Rec: ${fmtMoney(recibido)} | Dev: ${fmtMoney(devuelto)}`, cols, '  ')
    );
  }
  return out;
}

function renderTicketDetailedBlock(
  o: SalesReportOrderInput,
  cols: number,
  taxDisplayMode: SalesReportTaxDisplayMode
): string[] {
  const out: string[] = [];
  const sep = sepLine(cols, '-');
  const hora = fmtHora(o.pagado_at || o.closed_at || o.updated_at || o.created_at);
  const canalTxt =
    o.canal_venta === 'SALON_MESA'
      ? `Mesa ${o.mesa_numero ?? '?'}`
      : o.canal_venta === 'DOMICILIO'
        ? 'Domicilio'
        : 'Mostrador';
  const metodo = getMetodoLabelShort(o);
  const mesero = (o.mesero_nombre || o.cajero_nombre || 'N/A').trim();

  out.push(...wrapWords(`${o.consecutivo} [${hora}] ${canalTxt}`, cols));
  out.push(...wrapWords(`Mes: ${mesero} | Pago: ${metodo}`, cols));
  if (o.cliente_nombre) {
    out.push(...wrapWords(`Cli: ${o.cliente_nombre}`, cols));
  }

  for (const it of getActiveItems(o)) {
    const qty = Number(it.cantidad || 1);
    const tarifa = normalizeTarifa(it.tarifa_impuesto);
    const lineDisplay = computeDisplayPriceForTaxMode(it.subtotal, tarifa, taxDisplayMode);
    const unitRaw = Number(it.precio_unitario || 0) > 0
      ? Number(it.precio_unitario)
      : Number(it.subtotal || 0) / Math.max(1, qty);
    const unitDisplay = computeDisplayPriceForTaxMode(unitRaw, tarifa, taxDisplayMode);
    out.push(
      ...itemRow58(
        fmtQty(qty),
        `${it.nombre_producto} (${fmtMoney(unitDisplay)})`,
        fmtMoney(lineDisplay),
        cols
      )
    );
    if (it.notas_comanda) {
      out.push(...wrapWords(`* ${it.notas_comanda}`, cols, '  '));
    }
  }

  if (Number(o.descuento || 0) > 0) {
    out.push(...kvRow('Descuento:', `-${fmtMoney(Number(o.descuento || 0))}`, cols));
  }
  if (Number(o.propina || 0) > 0) {
    out.push(...kvRow('Propina (0%):', fmtMoney(Number(o.propina || 0)), cols));
  }

  if (isOrderConsumoInterno(o)) {
    out.push(...kvRow('REF CONSUMO INT:', fmtMoney(Number(o.gran_total || 0)), cols));
  } else {
    const { recibido, devuelto } = getOrderRecibidoYDevuelto(o);
    if (isOrderPagoMixto(o)) {
      const p = getOrderPaymentBreakdown(o);
      const partes: string[] = [];
      if (p.efectivo > 0) partes.push(`EF:${fmtMoney(p.efectivo)}`);
      if (p.datafono > 0) partes.push(`DAT:${fmtMoney(p.datafono)}`);
      if (p.transferencia > 0) partes.push(`TRF:${fmtMoney(p.transferencia)}`);
      if (p.credito > 0) partes.push(`CRED:${fmtMoney(p.credito)}`);
      out.push(...wrapWords(`Mixto: ${partes.join(' ')}`, cols));
    }
    out.push(...kvRow('COBRADO:', fmtMoney(Number(o.gran_total || 0)), cols));
    out.push(...kvRow('Recibido:', fmtMoney(recibido), cols));
    out.push(...kvRow('Devuelto:', fmtMoney(devuelto), cols));
  }
  out.push(sep);
  return out;
}

function renderInsumosBlock(
  rows: ConsolidatedInsumoRow[],
  cols: number,
  taxDisplayMode: SalesReportTaxDisplayMode
): string[] {
  const out: string[] = [];
  if (rows.length === 0) {
    out.push('Sin insumos vendidos.');
    return out;
  }
  out.push(
    ...wrapWords(
      taxDisplayMode === 'SIN_IMPOCONSUMO_BASE'
        ? 'CANT INSUMO (UNIT BASE)   TOTAL'
        : 'CANT INSUMO (UNIT INC)    TOTAL',
      cols
    )
  );
  let hasVariable = false;
  for (const r of rows) {
    if (r.precioVariable) hasVariable = true;
    const mark = r.precioVariable ? '*' : '';
    const label = `${r.nombre} (${fmtMoney(r.precioUnitarioDisplay)}${mark})`;
    out.push(...itemRow58(fmtQty(r.cantidad), label, fmtMoney(r.totalDisplay), cols));
  }
  if (hasVariable) {
    out.push(...wrapWords('* Precio prom. ponderado (vario en el dia).', cols));
  }
  return out;
}

function renderFooterBlock(
  summary: SalesReportSummary,
  abonosCredito: SalesReportAbonoInput[],
  cols: number
): string[] {
  const sep = sepLine(cols, '-');
  const dsep = sepLine(cols, '=');
  const out: string[] = [];

  out.push(dsep);
  out.push(...centerWrapped('MOVIMIENTO DE DINERO', cols));
  out.push(sep);
  out.push(...kvRow('Comprobantes venta:', String(summary.cantidadComprobantesVenta), cols));
  out.push(...kvRow('Efectivo ventas:', fmtMoney(summary.ventasEfectivo), cols));
  out.push(...kvRow('Datafono ventas:', fmtMoney(summary.ventasDatafono), cols));
  out.push(...kvRow('Transferencia vta:', fmtMoney(summary.ventasTransferencia), cols));
  out.push(...kvRow('Credito ventas:', fmtMoney(summary.ventasCredito), cols));
  if (summary.cantidadConsumosInternos > 0) {
    out.push(...kvRow('Consumo int. (ref):', fmtMoney(summary.consumosInternosRef), cols));
  }
  out.push(...kvRow('Descuentos:', `-${fmtMoney(summary.descuentosTotal)}`, cols));
  out.push(...kvRow('Propinas (0%):', fmtMoney(summary.propinasTotal), cols));
  out.push(sep);
  out.push(...wrapWords(`ABONOS DE CARTERA (${abonosCredito.length})`, cols));
  out.push(...kvRow('Abono efectivo:', fmtMoney(summary.abonosEfectivo), cols));
  out.push(...kvRow('Abono datafono:', fmtMoney(summary.abonosDatafono), cols));
  out.push(...kvRow('Abono transfer.:', fmtMoney(summary.abonosTransferencia), cols));
  out.push(...kvRow('Total abonos:', fmtMoney(summary.abonosTotal), cols));
  out.push(sep);
  out.push(...kvRow('Devoluciones:', `-${fmtMoney(summary.devolucionesTotal)}`, cols));
  out.push(sep);
  out.push(...centerWrapped('DISCRIMINACION FISCAL', cols));
  out.push(sep);
  out.push(...kvRow('Base 8%:', fmtMoney(summary.baseGravable8), cols));
  out.push(...kvRow('Impoconsumo 8%:', fmtMoney(summary.impoconsumo8), cols));
  out.push(...kvRow('Excluido 0%:', fmtMoney(summary.excluido0), cols));
  out.push(...kvRow('Propina 0%:', fmtMoney(summary.propina0), cols));
  out.push(dsep);
  out.push(...kvRow('TOTAL GENERAL:', fmtMoney(summary.totalGeneral), cols));
  out.push(dsep);
  out.push(
    ...centerWrapped('Abonos de cartera no suman a ventas comerciales.', cols)
  );
  return out;
}

export function buildSalesReport(input: SalesReportInput): SalesReportResult {
  const cols = getPaperCols(input.anchoMm);
  const sep = sepLine(cols, '-');
  const dsep = sepLine(cols, '=');
  const title = REPORT_TITLES[input.mode];
  const filtered = filterSalesReportDataByCaja({
    filter: input.cajaFilter,
    fallbackCajaActual: input.cajaActual,
    ordenes: input.ordenes || [],
    devoluciones: input.devoluciones || [],
    abonosCredito: input.abonosCredito || [],
  });
  const devoluciones = filtered.devoluciones;
  const abonosCredito = filtered.abonosCredito;
  const ordenes = sortOrdersChronologically(filtered.ordenes);
  const summary = computeSummary(ordenes, devoluciones, abonosCredito);
  const consolidatedItems = consolidateInsumos(ordenes, input.taxDisplayMode);

  const lines: string[] = [];

  if (input.header?.nombreComercial) {
    lines.push(...centerWrapped(input.header.nombreComercial, cols));
  }
  if (input.header?.nit) {
    lines.push(...centerWrapped(`NIT: ${input.header.nit}`, cols));
  }
  if (input.header?.direccion) {
    lines.push(...centerWrapped(input.header.direccion, cols));
  }
  if (input.header?.telefono) {
    lines.push(...centerWrapped(`Tel: ${input.header.telefono}`, cols));
  }

  lines.push(dsep);
  lines.push(...centerWrapped(title, cols));
  lines.push(dsep);
  lines.push(...wrapWords(`Fecha: ${input.fecha}`, cols));
  lines.push(...wrapWords(`Alcance: ${input.scopeLabel}`, cols));
  lines.push(...wrapWords(`Caja: ${filtered.cajaHeaderLabel}`, cols));
  lines.push(...wrapWords(`Usuario: ${input.impresoPor}`, cols));
  if (input.impresoHora) {
    lines.push(...wrapWords(`Hora: ${input.impresoHora}`, cols));
  }
  lines.push(
    ...wrapWords(
      input.taxDisplayMode === 'SIN_IMPOCONSUMO_BASE'
        ? 'Precios insumos: SIN IMPOCONSUMO (BASE)'
        : 'Precios insumos: CON IMPOCONSUMO',
      cols
    )
  );
  lines.push(sep);

  if (input.mode === 'POR_CAJA') {
    const nivel = input.cajaDetail || 'RESUMIDO';
    lines.push(...centerWrapped(`NIVEL: ${nivel}`, cols));
    lines.push(sep);

    const byCaja = new Map<string, SalesReportOrderInput[]>();
    for (const o of ordenes) {
      const cajaKey = String(o.caja_nombre || input.cajaActual || 'CAJA PRINCIPAL').trim();
      const list = byCaja.get(cajaKey) || [];
      list.push(o);
      byCaja.set(cajaKey, list);
    }

    for (const [cajaName, cajaOrdenes] of Array.from(byCaja.entries())) {
      lines.push(...wrapWords(`CAJA: ${cajaName} (${cajaOrdenes.length})`, cols));
      lines.push(sep);
      let subtotalCaja = 0;
      for (const o of cajaOrdenes) {
        if (!isOrderConsumoInterno(o)) {
          subtotalCaja += Math.round(Number(o.gran_total || 0));
        }
        if (nivel === 'RESUMIDO') {
          lines.push(...renderTicketSummaryRow(o, cols));
        } else {
          lines.push(...renderTicketDetailedBlock(o, cols, input.taxDisplayMode));
        }
      }
      lines.push(...kvRow('SUBTOTAL CAJA:', fmtMoney(subtotalCaja), cols));
      lines.push(sep);
    }
  } else if (input.mode === 'POR_INSUMO') {
    lines.push(...centerWrapped('CONSOLIDADO SIN REPETIR', cols));
    lines.push(sep);
    lines.push(...renderInsumosBlock(consolidatedItems, cols, input.taxDisplayMode));
  } else if (input.mode === 'POR_CANAL') {
    const detail = input.canalDetail || 'SOLO_COMPROBANTES';
    lines.push(...centerWrapped(`DESGLOSE: ${detail.replace(/_/g, ' ')}`, cols));
    lines.push(sep);

    const buckets: Array<'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO'> = [
      'SALON_MESA',
      'MOSTRADOR_LLEVAR',
      'DOMICILIO',
    ];
    for (const b of buckets) {
      const groupOrders = ordenes.filter((o) => getCanalBucket(o) === b);
      if (groupOrders.length === 0) continue;
      const groupTotal = groupOrders
        .filter((o) => !isOrderConsumoInterno(o))
        .reduce((acc, o) => acc + Math.round(Number(o.gran_total || 0)), 0);

      lines.push(...wrapWords(`CANAL: ${CANAL_LABELS[b]} (${groupOrders.length})`, cols));
      lines.push(sep);
      if (detail === 'SOLO_COMPROBANTES') {
        for (const o of groupOrders) {
          lines.push(...renderTicketSummaryRow(o, cols));
        }
      } else if (detail === 'COMPROBANTES_CON_DETALLE') {
        for (const o of groupOrders) {
          lines.push(...renderTicketDetailedBlock(o, cols, input.taxDisplayMode));
        }
      } else {
        const items = consolidateInsumos(groupOrders, input.taxDisplayMode);
        lines.push(...renderInsumosBlock(items, cols, input.taxDisplayMode));
      }
      lines.push(...kvRow('SUBTOTAL CANAL:', fmtMoney(groupTotal), cols));
      lines.push(sep);
    }
  } else if (input.mode === 'POR_METODO_PAGO') {
    const detail = input.metodoDetail || 'COMPROBANTES_Y_VALOR';
    lines.push(...centerWrapped(`DESGLOSE: ${detail.replace(/_/g, ' ')}`, cols));
    lines.push(sep);

    const buckets: MetodoBucketKey[] = [
      'EFECTIVO',
      'DATAFONO',
      'TRANSFERENCIA',
      'CREDITO',
      'PAGO_MIXTO',
      'CONSUMO_INTERNO',
    ];

    for (const b of buckets) {
      const groupOrders = ordenes.filter((o) => getMetodoBucket(o) === b);
      if (groupOrders.length === 0) continue;
      const groupTotal = groupOrders.reduce((acc, o) => acc + Math.round(Number(o.gran_total || 0)), 0);

      lines.push(...wrapWords(`MEDIO: ${METODO_LABELS[b]} (${groupOrders.length})`, cols));
      lines.push(sep);
      if (detail === 'COMPROBANTES_Y_VALOR') {
        for (const o of groupOrders) {
          lines.push(...kvRow(o.consecutivo, fmtMoney(o.gran_total), cols));
        }
      } else if (detail === 'COMPROBANTES_CON_DETALLE') {
        for (const o of groupOrders) {
          lines.push(...renderTicketDetailedBlock(o, cols, input.taxDisplayMode));
        }
      } else {
        const items = consolidateInsumos(groupOrders, input.taxDisplayMode);
        lines.push(...renderInsumosBlock(items, cols, input.taxDisplayMode));
      }
      lines.push(...kvRow(`SUBT. ${METODO_LABELS[b]}:`, fmtMoney(groupTotal), cols));
      lines.push(sep);
    }

    if (abonosCredito.length > 0) {
      lines.push(...wrapWords(`MEDIO: ABONOS DE CARTERA (${abonosCredito.length})`, cols));
      lines.push(sep);
      for (const ab of abonosCredito) {
        const ref = ab.orden_consecutivo || ab.cliente_nombre || 'Abono';
        lines.push(...kvRow(`${ref} ${String(ab.metodo_pago || 'EFECTIVO').slice(0, 5)}`, fmtMoney(ab.monto), cols));
      }
      lines.push(...kvRow('SUBT. ABONOS:', fmtMoney(summary.abonosTotal), cols));
      lines.push(sep);
    }
  }

  lines.push(...renderFooterBlock(summary, abonosCredito, cols));

  const text = enforceCols(lines, cols);
  const rawPreviewLines = text.split('\n');
  while (rawPreviewLines.length > 0 && rawPreviewLines[rawPreviewLines.length - 1] === '') {
    rawPreviewLines.pop();
  }
  const previewLines: string[] = [];
  for (const ln of rawPreviewLines) {
    const chars = Array.from(ln);
    if (chars.length <= cols) {
      previewLines.push(ln);
    } else {
      for (let i = 0; i < chars.length; i += cols) {
        previewLines.push(chars.slice(i, i + cols).join(''));
      }
    }
  }
  return {
    title,
    cols,
    text,
    lines: text.split('\n'),
    previewText: previewLines.join('\n'),
    previewLines,
    summary,
    consolidatedItems,
  };
}

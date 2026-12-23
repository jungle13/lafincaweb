// lib/posCashCloseCore.ts
// Motor puro de Corte de Caja Ciego, Arqueo por Canal, Cierre Z General y Tirillas Térmicas.
// Invariante estricto: CERO imports de React y CERO imports de next/*.

import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';

export type CashCloseKind = 'X' | 'Z';
export type CuadreStatus = 'EXACTO' | 'SOBRANTE' | 'FALTANTE';

export interface ChannelArqueoInput {
  estadoSesion?: string | null; // 'ABIERTA' | 'CERRADA_PARCIAL' | 'CERRADA_TOTAL' | 'CERRADA'
  baseInicial: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransferencia: number;
  ventasCredito: number;
  abonosEfectivo: number;
  abonosDatafono: number;
  abonosTransferencia: number;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  totalPropinas?: number;
  // Valores declarados (obligatorios al cerrar; en sesiones históricas cerradas vienen de efectivo_cierre, valor_datafonos, valor_otros_medios)
  efectivoDeclarado?: number | null;
  datafonoDeclarado?: number | null;
  transferenciaDeclarada?: number | null;
}

export interface ChannelArqueoRow {
  canal: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA';
  esperado: number;
  declarado: number;
  diferencia: number; // declarado - esperado (negativo = FALTANTE, positivo = SOBRANTE, 0 = EXACTO)
  estado: CuadreStatus;
}

export interface ChannelArqueoSummary {
  isClosed: boolean;
  baseInicial: number;
  totalVendido: number; // ventasEfectivo + ventasDatafono + ventasTransferencia + ventasCredito
  totalAbonosCartera: number;
  efectivo: ChannelArqueoRow;
  datafono: ChannelArqueoRow;
  transferencia: ChannelArqueoRow;
  totalEsperado: number; // efectivo.esperado + datafono.esperado + transferencia.esperado
  totalDeclarado: number; // efectivo.declarado + datafono.declarado + transferencia.declarado
  totalDiferencia: number; // totalDeclarado - totalEsperado
  estadoCuadreEfectivo: CuadreStatus;
  estadoCuadreTotal: CuadreStatus;
}

export interface BlindCountFormValidation {
  valid: boolean;
  efectivo: number | null;
  datafono: number | null;
  transferencia: number | null;
  missingFields: Array<'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA'>;
}

export interface FiscalDianSummary {
  baseGravable8: number;
  impoconsumo8: number;
  excluido0: number;
  propina0: number;
  totalVentasGravadasMasExcluidas: number;
}

export interface SealedTurnoCloseReceipt {
  sesionId: string;
  fecha: string;
  closeKind: CashCloseKind; // 'X' (Entrega de Turno) | 'Z' (Cierre Definitivo)
  cajaId?: string | null;
  cajaNombre: string;
  esCajaPrincipal: boolean;
  numeroTurno: number;
  cajeroNombre: string;
  horaApertura: string | null;
  horaCierre: string;
  cantidadFacturas: number;
  cantidadAnuladas: number;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransferencia: number;
  ventasCredito: number;
  abonosEfectivo: number;
  abonosDatafono: number;
  abonosTransferencia: number;
  propinasTotal: number;
  consumosInternosTotal: number;
  arqueo: ChannelArqueoSummary;
  fiscalDian: FiscalDianSummary;
  observaciones: string;
}

export interface DailyCajaCloseItem {
  sesionId: string;
  cajaId?: string | null;
  cajaNombre: string;
  numeroTurno: number;
  cajeroNombre: string;
  estado: string;
  tipoCierre: string;
  horaApertura?: string | null;
  horaCierre?: string | null;
  observaciones: string;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  propinasTotal: number;
  arqueo: ChannelArqueoSummary;
}

export interface DailyZGeneralStatus {
  fecha: string;
  operatedBoxesCount: number;
  openShiftsCount: number;
  closedZBoxesCount: number;
  pendingZBoxNames: string[]; // Nombres exactos de cajas con turno ABIERTA o que operaron hoy sin CERRADA_TOTAL
  isZGeneralReady: boolean; // true ssi operatedBoxesCount >= 1 && openShiftsCount === 0 && pendingZBoxNames.length === 0
  turnosCerrados: DailyCajaCloseItem[];
  allTurnosHoy: DailyCajaCloseItem[];
  totalesGlobales: {
    cantidadFacturas: number;
    cantidadAnuladas: number;
    totalVendidoGlobal: number;
    ventasEfectivoGlobal: number;
    ventasDatafonoGlobal: number;
    ventasTransferenciaGlobal: number;
    ventasCreditoGlobal: number;
    abonosCarteraGlobal: number;
    abonosEfectivoGlobal: number;
    abonosDatafonoGlobal: number;
    abonosTransferenciaGlobal: number;
    baseInicialGlobal: number;
    entradasF7Global: number;
    salidasF8Global: number;
    devolucionesGlobal: number;
    propinasGlobal: number;
    efectivoEsperadoGlobal: number;
    efectivoDeclaradoGlobal: number;
    diferenciaEfectivoGlobal: number;
    datafonoEsperadoGlobal: number;
    datafonoDeclaradoGlobal: number;
    diferenciaDatafonoGlobal: number;
    transferenciaEsperadaGlobal: number;
    transferenciaDeclaradaGlobal: number;
    diferenciaTransferenciaGlobal: number;
    totalEsperadoGlobal: number;
    totalDeclaradoGlobal: number;
    diferenciaNetaGlobal: number;
    estadoCuadreGlobal: CuadreStatus;
  };
  fiscalConsolidadoDian: FiscalDianSummary;
}

export interface ThermalEmpresaHeader {
  nombreComercial?: string | null;
  razonSocial?: string | null;
  nit?: string | null;
  regimen?: string | null;
  lemaFiscal?: string | null;
  direccion?: string | null;
  telefono?: string | null;
  fechaEmision?: string | null;
  horaEmision?: string | null;
}

export interface EvaluateDailyZGeneralParams {
  fecha: string;
  cajasCatalog?: Array<{
    id?: string | null;
    nombre?: string | null;
    tipo_terminal?: string | null;
    es_principal?: boolean | null;
    turno_abierto?: boolean | null;
  }>;
  sesionesHoy?: Array<Record<string, unknown>>;
  ordenesHoy?: Array<Record<string, unknown>>;
  salidasCaja?: Array<Record<string, unknown>>;
  devolucionesDia?: Array<Record<string, unknown>>;
  alertas?: Array<Record<string, unknown>>;
  creditosMovs?: Array<Record<string, unknown>>;
}

function toFiniteNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toSafeNonNegInt(value: unknown): number {
  return Math.max(0, Math.round(toFiniteNumber(value)));
}

export function classifyCuadreStatus(diferencia: number): CuadreStatus {
  const d = Math.round(toFiniteNumber(diferencia));
  if (d === 0) return 'EXACTO';
  return d > 0 ? 'SOBRANTE' : 'FALTANTE';
}

export function isSessionClosedState(estado: string | null | undefined): boolean {
  const norm = String(estado || '').trim().toUpperCase();
  if (!norm) return false;
  return norm !== 'ABIERTA';
}

/**
 * Calcula de forma determinística el arqueo esperado, declarado y la diferencia
 * real por canal (Efectivo, Datáfono, Transferencia) y total.
 *
 * Invariantes anti-Bug B:
 * - Efectivo esperado aplica redondeo colombiano a múltiplos de $50 COP.
 * - `0` contado es siempre `0` real (jamás falsy fallback a `esperado`).
 * - Para toda sesión cerrada (`estado !== 'ABIERTA'`), la diferencia se deriva
 *   siempre como `declarado - esperado`, ignorando cualquier `diferencia_cuadre` corrupto.
 */
export function computeChannelArqueoSummary(input: ChannelArqueoInput): ChannelArqueoSummary {
  const isClosed = isSessionClosedState(input.estadoSesion);

  const baseInicial = toSafeNonNegInt(input.baseInicial);
  const ventasEfectivo = toSafeNonNegInt(input.ventasEfectivo);
  const ventasDatafono = toSafeNonNegInt(input.ventasDatafono);
  const ventasTransferencia = toSafeNonNegInt(input.ventasTransferencia);
  const ventasCredito = toSafeNonNegInt(input.ventasCredito);

  const abonosEfectivo = toSafeNonNegInt(input.abonosEfectivo);
  const abonosDatafono = toSafeNonNegInt(input.abonosDatafono);
  const abonosTransferencia = toSafeNonNegInt(input.abonosTransferencia);

  const entradasEfectivoF7 = toSafeNonNegInt(input.entradasEfectivoF7);
  const salidasEfectivoF8 = toSafeNonNegInt(input.salidasEfectivoF8);
  const devolucionesEfectivo = toSafeNonNegInt(input.devolucionesEfectivo);

  const efectivoEsperadoRaw = Math.max(
    0,
    Math.round(
      baseInicial +
        ventasEfectivo +
        abonosEfectivo +
        entradasEfectivoF7 -
        salidasEfectivoF8 -
        devolucionesEfectivo
    )
  );
  const efectivoEsperado = roundToColombianCash50(efectivoEsperadoRaw).rounded;
  const datafonoEsperado = Math.max(0, Math.round(ventasDatafono + abonosDatafono));
  const transferenciaEsperada = Math.max(0, Math.round(ventasTransferencia + abonosTransferencia));

  const efectivoDeclarado =
    input.efectivoDeclarado === null || input.efectivoDeclarado === undefined
      ? 0
      : toSafeNonNegInt(input.efectivoDeclarado);
  const datafonoDeclarado =
    input.datafonoDeclarado === null || input.datafonoDeclarado === undefined
      ? 0
      : toSafeNonNegInt(input.datafonoDeclarado);
  const transferenciaDeclarada =
    input.transferenciaDeclarada === null || input.transferenciaDeclarada === undefined
      ? 0
      : toSafeNonNegInt(input.transferenciaDeclarada);

  const efectivoDif = Math.round(efectivoDeclarado - efectivoEsperado);
  const datafonoDif = Math.round(datafonoDeclarado - datafonoEsperado);
  const transferenciaDif = Math.round(transferenciaDeclarada - transferenciaEsperada);

  const totalEsperado = efectivoEsperado + datafonoEsperado + transferenciaEsperada;
  const totalDeclarado = efectivoDeclarado + datafonoDeclarado + transferenciaDeclarada;
  const totalDiferencia = totalDeclarado - totalEsperado;

  const estadoCuadreEfectivo = classifyCuadreStatus(efectivoDif);
  const estadoCuadreTotal = classifyCuadreStatus(totalDiferencia);

  return {
    isClosed,
    baseInicial,
    totalVendido: ventasEfectivo + ventasDatafono + ventasTransferencia + ventasCredito,
    totalAbonosCartera: abonosEfectivo + abonosDatafono + abonosTransferencia,
    efectivo: {
      canal: 'EFECTIVO',
      esperado: efectivoEsperado,
      declarado: efectivoDeclarado,
      diferencia: efectivoDif,
      estado: estadoCuadreEfectivo,
    },
    datafono: {
      canal: 'DATAFONO',
      esperado: datafonoEsperado,
      declarado: datafonoDeclarado,
      diferencia: datafonoDif,
      estado: classifyCuadreStatus(datafonoDif),
    },
    transferencia: {
      canal: 'TRANSFERENCIA',
      esperado: transferenciaEsperada,
      declarado: transferenciaDeclarada,
      diferencia: transferenciaDif,
      estado: classifyCuadreStatus(transferenciaDif),
    },
    totalEsperado,
    totalDeclarado,
    totalDiferencia,
    estadoCuadreEfectivo,
    estadoCuadreTotal,
  };
}

function parseStrictExplicitNonNegInt(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Rechazar negativos explícitos o caracteres alfabéticos inesperados
  if (trimmed.startsWith('-')) return null;
  if (!/^[0-9.,\s$]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D+/g, '');
  if (!digits) return null;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

/**
 * Valida estrictamente los 3 inputs de arqueo ciego.
 * Exige strings no vacíos con entero >= 0 explícito en los 3 campos.
 * Acepta "0" solo si fue escrito explícitamente por el usuario; rechaza "" o espacios.
 */
export function validateBlindCountInputs(params: {
  efectivoRaw: string | null | undefined;
  datafonoRaw: string | null | undefined;
  transferenciaRaw: string | null | undefined;
}): BlindCountFormValidation {
  const efectivo = parseStrictExplicitNonNegInt(params.efectivoRaw);
  const datafono = parseStrictExplicitNonNegInt(params.datafonoRaw);
  const transferencia = parseStrictExplicitNonNegInt(params.transferenciaRaw);

  const missingFields: Array<'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA'> = [];
  if (efectivo === null) missingFields.push('EFECTIVO');
  if (datafono === null) missingFields.push('DATAFONO');
  if (transferencia === null) missingFields.push('TRANSFERENCIA');

  return {
    valid: missingFields.length === 0,
    efectivo,
    datafono,
    transferencia,
    missingFields,
  };
}

function buildFiscalSummaryFromOrders(
  ordenes: Array<Record<string, unknown>>
): FiscalDianSummary {
  let baseGravable8 = 0;
  let impoconsumo8 = 0;
  let excluido0 = 0;
  let propina0 = 0;

  for (const o of ordenes) {
    const itemsRaw = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
    const propina = toSafeNonNegInt(o.propina);
    const descuento = toSafeNonNegInt(o.descuento);
    const costoDomicilio = toSafeNonNegInt(o.costo_domicilio);

    if (itemsRaw.length > 0) {
      const breakdown = calcularDiscriminacionImpoconsumo({
        items: itemsRaw
          .filter((it) => String(it.estado_comanda || '').toUpperCase() !== 'ANULADO')
          .map((it) => ({
            subtotal: toSafeNonNegInt(it.subtotal ?? toFiniteNumber(it.precio_unitario) * toFiniteNumber(it.cantidad)),
            tarifaImpoconsumo:
              it.tarifa_impuesto === 0 || it.tarifa_impoconsumo === 0 ? 0 : 8,
            devuelto: Boolean(it.devuelto),
          })),
        descuento,
        costoDomicilio,
        propina,
      });
      baseGravable8 += breakdown.baseGravable8;
      impoconsumo8 += breakdown.impoconsumo8;
      excluido0 += breakdown.excluido0;
      propina0 += breakdown.propina0;
    } else {
      const impOrden = toSafeNonNegInt(o.impoconsumo);
      const granTotal = toSafeNonNegInt(o.gran_total);
      const consumoNeto = Math.max(0, granTotal - propina);
      if (impOrden > 0) {
        const baseEst = Math.max(0, consumoNeto - impOrden);
        baseGravable8 += baseEst;
        impoconsumo8 += impOrden;
      } else {
        const fallback = calcularDiscriminacionImpoconsumo({
          items: [{ subtotal: consumoNeto, tarifaImpoconsumo: 8 }],
          propina,
        });
        baseGravable8 += fallback.baseGravable8;
        impoconsumo8 += fallback.impoconsumo8;
      }
      propina0 += propina;
    }
  }

  return {
    baseGravable8,
    impoconsumo8,
    excluido0,
    propina0,
    totalVentasGravadasMasExcluidas: baseGravable8 + impoconsumo8 + excluido0,
  };
}

function isAbonoCreditMov(mov: Record<string, unknown>): boolean {
  const tipo = String(mov.tipo || '').trim().toUpperCase();
  return tipo === 'ABONO' || tipo === 'ABONO_CREDITO';
}

function normalizeBoxKey(name: string | null | undefined): string {
  return String(name || '').trim().toLowerCase();
}

/**
 * Evalúa si la jornada está lista para emitir el CIERRE Z GENERAL DEL DÍA.
 * - Excluye terminales `COMANDERO_SALON`.
 * - Soporta múltiples turnos en la misma caja el mismo día: si una caja hizo Turno #1 (X / CERRADA_PARCIAL)
 *   y luego Turno #2 (Z / CERRADA_TOTAL), NO queda pendiente y AMBOS turnos se suman en totalesGlobales y DIAN.
 * - Si una caja solo tuvo CERRADA_PARCIAL (nunca Z) o tiene turno ABIERTA, permanece en pendingZBoxNames.
 */
export function evaluateDailyZGeneralStatus(
  params: EvaluateDailyZGeneralParams
): DailyZGeneralStatus {
  const fecha = String(params.fecha || '').trim();
  const cajasCatalog = Array.isArray(params.cajasCatalog) ? params.cajasCatalog : [];
  const sesionesHoy = Array.isArray(params.sesionesHoy) ? params.sesionesHoy : [];
  const ordenesHoy = Array.isArray(params.ordenesHoy) ? params.ordenesHoy : [];
  const salidasCaja = Array.isArray(params.salidasCaja) ? params.salidasCaja : [];
  const devolucionesDia = Array.isArray(params.devolucionesDia) ? params.devolucionesDia : [];
  const alertas = Array.isArray(params.alertas) ? params.alertas : [];
  const creditosMovs = Array.isArray(params.creditosMovs) ? params.creditosMovs : [];

  const comanderoKeys = new Set<string>();
  const catalogDisplayByKey = new Map<string, string>();
  const catalogOpenKeys = new Set<string>();

  for (const c of cajasCatalog) {
    const key = normalizeBoxKey(c.nombre);
    if (!key) continue;
    if (String(c.tipo_terminal || '').toUpperCase() === 'COMANDERO_SALON') {
      comanderoKeys.add(key);
      continue;
    }
    catalogDisplayByKey.set(key, String(c.nombre || '').trim());
    if (c.turno_abierto) {
      catalogOpenKeys.add(key);
    }
  }

  // Filtrar solo sesiones de cajas de facturación (excluir COMANDERO_SALON)
  const sesionesFacturacion = sesionesHoy.filter((s) => {
    const key = normalizeBoxKey(String(s.caja_nombre || ''));
    return key && !comanderoKeys.has(key);
  });

  // Órdenes facturadas (excluye CONSUMO_INTERNO) y anuladas
  const ordenesFacturadas = ordenesHoy.filter(
    (o) =>
      String(o.estado || '').toUpperCase() === 'FACTURADA' &&
      String(o.metodo_pago || '').toUpperCase() !== 'CONSUMO_INTERNO'
  );
  const ordenesAnuladas = ordenesHoy.filter(
    (o) => String(o.estado || '').toUpperCase() === 'ANULADA'
  );

  // Detectar qué cajas operaron hoy
  const operatedBoxes = new Map<string, string>(); // key -> display name
  for (const s of sesionesFacturacion) {
    const rawName = String(s.caja_nombre || '').trim();
    const key = normalizeBoxKey(rawName);
    if (key && !comanderoKeys.has(key)) {
      operatedBoxes.set(key, catalogDisplayByKey.get(key) || rawName);
    }
  }
  for (const o of ordenesFacturadas) {
    const rawName = String(o.caja_nombre || '').trim();
    const key = normalizeBoxKey(rawName);
    if (key && !comanderoKeys.has(key)) {
      operatedBoxes.set(key, catalogDisplayByKey.get(key) || rawName);
    }
  }
  for (const key of Array.from(catalogOpenKeys)) {
    if (!comanderoKeys.has(key)) {
      operatedBoxes.set(key, catalogDisplayByKey.get(key) || key);
    }
  }

  // Construir items por cada sesión (turno) del día
  const allTurnosHoy: DailyCajaCloseItem[] = sesionesFacturacion.map((s) => {
    const sesId = String(s.id || '');
    const cajaNombre = String(s.caja_nombre || 'Caja').trim();
    const cajaKey = normalizeBoxKey(cajaNombre);
    const sameCajaSesCount = sesionesFacturacion.filter(
      (x) => normalizeBoxKey(String(x.caja_nombre || '')) === cajaKey
    ).length;

    const matchSes = (row: Record<string, unknown>): boolean => {
      const sid = String(row.sesion_caja_id || row.sesion_id || '').trim();
      if (sid && sesId) return sid === sesId;
      if (sameCajaSesCount > 1) return false;
      return normalizeBoxKey(String(row.caja_nombre || '')) === cajaKey;
    };

    const ordsSes = ordenesFacturadas.filter(matchSes);
    const hasEmbeddedVentas =
      s.ventas_efectivo !== undefined ||
      s.ventas_datafono !== undefined ||
      s.ventas_transferencia !== undefined ||
      s.ventas_credito !== undefined;

    const vEf =
      ordsSes.length > 0 || !hasEmbeddedVentas
        ? ordsSes.reduce((a, o) => a + toSafeNonNegInt(o.pago_efectivo), 0)
        : toSafeNonNegInt(s.ventas_efectivo);
    const vDat =
      ordsSes.length > 0 || !hasEmbeddedVentas
        ? ordsSes.reduce((a, o) => a + toSafeNonNegInt(o.pago_datafono), 0)
        : toSafeNonNegInt(s.ventas_datafono);
    const vTrf =
      ordsSes.length > 0 || !hasEmbeddedVentas
        ? ordsSes.reduce((a, o) => a + toSafeNonNegInt(o.pago_transferencia), 0)
        : toSafeNonNegInt(s.ventas_transferencia);
    const vCred =
      ordsSes.length > 0 || !hasEmbeddedVentas
        ? ordsSes.reduce((a, o) => a + toSafeNonNegInt(o.pago_credito), 0)
        : toSafeNonNegInt(s.ventas_credito);
    const propinasTotal =
      ordsSes.length > 0 || s.total_propinas === undefined
        ? ordsSes.reduce((a, o) => a + toSafeNonNegInt(o.propina), 0)
        : toSafeNonNegInt(s.total_propinas);

    const abRows = creditosMovs.filter((m) => isAbonoCreditMov(m) && matchSes(m));
    const hasEmbeddedAbonos =
      s.abonos_efectivo !== undefined ||
      s.abonos_datafono !== undefined ||
      s.abonos_transferencia !== undefined;
    const abEf =
      abRows.length > 0 || !hasEmbeddedAbonos
        ? abRows
            .filter((m) => String(m.metodo_pago || 'EFECTIVO').toUpperCase() === 'EFECTIVO')
            .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0)
        : toSafeNonNegInt(s.abonos_efectivo);
    const abDat =
      abRows.length > 0 || !hasEmbeddedAbonos
        ? abRows
            .filter((m) => String(m.metodo_pago || '').toUpperCase() === 'DATAFONO')
            .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0)
        : toSafeNonNegInt(s.abonos_datafono);
    const abTrf =
      abRows.length > 0 || !hasEmbeddedAbonos
        ? abRows
            .filter((m) => String(m.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA')
            .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0)
        : toSafeNonNegInt(s.abonos_transferencia);

    const entRows = alertas.filter(
      (a) => String(a.tipo_alerta || '').toUpperCase() === 'ENTRADA_EFECTIVO_CAJA' && matchSes(a)
    );
    const entEf =
      entRows.length > 0 || s.entradas_efectivo === undefined
        ? entRows.reduce((a, e) => a + toSafeNonNegInt(e.valor_afectado), 0)
        : toSafeNonNegInt(s.entradas_efectivo);

    const salRows = salidasCaja.filter(
      (r) => String(r.clasificacion || '').toLowerCase() !== 'ajuste' && matchSes(r)
    );
    const salF8 =
      salRows.length > 0 ||
      (s.total_salidas_calc === undefined && s.total_salidas === undefined)
        ? salRows.reduce((a, r) => a + toSafeNonNegInt(r.valor_pagado), 0)
        : toSafeNonNegInt(s.total_salidas_calc ?? s.total_salidas);

    const devRows = devolucionesDia.filter(
      (d) =>
        String(d.metodo_reembolso || 'EFECTIVO').toUpperCase() === 'EFECTIVO' && matchSes(d)
    );
    const devEf =
      devRows.length > 0 || s.devoluciones_efectivo === undefined
        ? devRows.reduce(
            (a, d) => a + toSafeNonNegInt(d.valor_devuelto ?? d.monto_devuelto),
            0
          )
        : toSafeNonNegInt(s.devoluciones_efectivo);

    const estado = String(s.estado || 'ABIERTA').trim().toUpperCase();
    const tipoCierre = String(s.tipo_cierre || (estado === 'CERRADA_TOTAL' ? 'TOTAL' : 'PARCIAL'))
      .trim()
      .toUpperCase();

    const arqueo = computeChannelArqueoSummary({
      estadoSesion: estado,
      baseInicial: toSafeNonNegInt(s.efectivo_inicial ?? s.base_inicial),
      ventasEfectivo: vEf,
      ventasDatafono: vDat,
      ventasTransferencia: vTrf,
      ventasCredito: vCred,
      abonosEfectivo: abEf,
      abonosDatafono: abDat,
      abonosTransferencia: abTrf,
      entradasEfectivoF7: entEf,
      salidasEfectivoF8: salF8,
      devolucionesEfectivo: devEf,
      totalPropinas: propinasTotal,
      efectivoDeclarado: s.efectivo_cierre !== undefined && s.efectivo_cierre !== null
        ? Number(s.efectivo_cierre)
        : null,
      datafonoDeclarado: s.valor_datafonos !== undefined && s.valor_datafonos !== null
        ? Number(s.valor_datafonos)
        : null,
      transferenciaDeclarada: s.valor_otros_medios !== undefined && s.valor_otros_medios !== null
        ? Number(s.valor_otros_medios)
        : null,
    });

    return {
      sesionId: sesId,
      cajaId: s.caja_id ? String(s.caja_id) : null,
      cajaNombre,
      numeroTurno: Math.max(1, Math.round(toFiniteNumber(s.numero_turno || 1))),
      cajeroNombre: String(s.cajero_nombre || 'Cajero').trim(),
      estado,
      tipoCierre,
      horaApertura: s.hora_apertura ? String(s.hora_apertura) : null,
      horaCierre: s.hora_cierre ? String(s.hora_cierre) : null,
      observaciones: String(s.observaciones_cierre || s.observaciones || '').trim(),
      entradasEfectivoF7: entEf,
      salidasEfectivoF8: salF8,
      devolucionesEfectivo: devEf,
      propinasTotal,
      arqueo,
    };
  });

  // Evaluar estado Z por caja operada
  let openShiftsCount = 0;
  let closedZBoxesCount = 0;
  const pendingZBoxNames: string[] = [];

  for (const [boxKey, boxDisplayName] of Array.from(operatedBoxes.entries())) {
    const turnosCaja = allTurnosHoy.filter((t) => normalizeBoxKey(t.cajaNombre) === boxKey);
    const hasOpenShift =
      catalogOpenKeys.has(boxKey) || turnosCaja.some((t) => t.estado === 'ABIERTA');
    const hasClosedZ = turnosCaja.some(
      (t) => t.estado === 'CERRADA_TOTAL' || t.tipoCierre === 'TOTAL'
    );

    if (hasOpenShift) {
      openShiftsCount += Math.max(
        1,
        turnosCaja.filter((t) => t.estado === 'ABIERTA').length
      );
      pendingZBoxNames.push(boxDisplayName);
    } else if (!hasClosedZ) {
      pendingZBoxNames.push(boxDisplayName);
    } else {
      closedZBoxesCount += 1;
    }
  }

  const turnosCerrados = allTurnosHoy.filter((t) => isSessionClosedState(t.estado));
  const operatedBoxesCount = operatedBoxes.size;
  const isZGeneralReady =
    operatedBoxesCount >= 1 && openShiftsCount === 0 && pendingZBoxNames.length === 0;

  // Consolidar todos los turnos cerrados (CERRADA_PARCIAL + CERRADA_TOTAL)
  let baseInicialGlobal = 0;
  let entradasF7Global = 0;
  let salidasF8Global = 0;
  let devolucionesGlobal = 0;
  let propinasGlobal = 0;
  let totalVendidoGlobal = 0;
  let ventasEfectivoGlobal = 0;
  let ventasDatafonoGlobal = 0;
  let ventasTransferenciaGlobal = 0;
  let ventasCreditoGlobal = 0;
  let abonosCarteraGlobal = 0;
  let abonosEfectivoGlobal = 0;
  let abonosDatafonoGlobal = 0;
  let abonosTransferenciaGlobal = 0;
  let efectivoEsperadoGlobal = 0;
  let efectivoDeclaradoGlobal = 0;
  let datafonoEsperadoGlobal = 0;
  let datafonoDeclaradoGlobal = 0;
  let transferenciaEsperadaGlobal = 0;
  let transferenciaDeclaradaGlobal = 0;

  for (const t of turnosCerrados) {
    baseInicialGlobal += t.arqueo.baseInicial;
    entradasF7Global += t.entradasEfectivoF7;
    salidasF8Global += t.salidasEfectivoF8;
    devolucionesGlobal += t.devolucionesEfectivo;
    propinasGlobal += t.propinasTotal;
    totalVendidoGlobal += t.arqueo.totalVendido;
    abonosCarteraGlobal += t.arqueo.totalAbonosCartera;
    efectivoEsperadoGlobal += t.arqueo.efectivo.esperado;
    efectivoDeclaradoGlobal += t.arqueo.efectivo.declarado;
    datafonoEsperadoGlobal += t.arqueo.datafono.esperado;
    datafonoDeclaradoGlobal += t.arqueo.datafono.declarado;
    transferenciaEsperadaGlobal += t.arqueo.transferencia.esperado;
    transferenciaDeclaradaGlobal += t.arqueo.transferencia.declarado;
  }

  // Ventas y abonos discriminados por canal desde sesiones cerradas (evita doble conteo)
  const closedSesIds = new Set(turnosCerrados.map((t) => t.sesionId).filter(Boolean));
  const useOrdersFallbackForVentas = ordenesFacturadas.length > 0;
  if (useOrdersFallbackForVentas) {
    const ordsCerradas = ordenesFacturadas.filter((o) => {
      const sid = String(o.sesion_caja_id || '').trim();
      if (closedSesIds.size > 0 && sid) return closedSesIds.has(sid);
      return true;
    });
    ventasEfectivoGlobal = ordsCerradas.reduce((a, o) => a + toSafeNonNegInt(o.pago_efectivo), 0);
    ventasDatafonoGlobal = ordsCerradas.reduce((a, o) => a + toSafeNonNegInt(o.pago_datafono), 0);
    ventasTransferenciaGlobal = ordsCerradas.reduce((a, o) => a + toSafeNonNegInt(o.pago_transferencia), 0);
    ventasCreditoGlobal = ordsCerradas.reduce((a, o) => a + toSafeNonNegInt(o.pago_credito), 0);
  } else {
    for (const s of sesionesFacturacion) {
      if (!isSessionClosedState(String(s.estado || ''))) continue;
      ventasEfectivoGlobal += toSafeNonNegInt(s.ventas_efectivo);
      ventasDatafonoGlobal += toSafeNonNegInt(s.ventas_datafono);
      ventasTransferenciaGlobal += toSafeNonNegInt(s.ventas_transferencia);
      ventasCreditoGlobal += toSafeNonNegInt(s.ventas_credito);
    }
  }

  const abonosCerrados = creditosMovs.filter((m) => {
    if (!isAbonoCreditMov(m)) return false;
    const sid = String(m.sesion_caja_id || '').trim();
    if (closedSesIds.size > 0 && sid) return closedSesIds.has(sid);
    return true;
  });
  if (abonosCerrados.length > 0) {
    abonosEfectivoGlobal = abonosCerrados
      .filter((m) => String(m.metodo_pago || 'EFECTIVO').toUpperCase() === 'EFECTIVO')
      .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0);
    abonosDatafonoGlobal = abonosCerrados
      .filter((m) => String(m.metodo_pago || '').toUpperCase() === 'DATAFONO')
      .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0);
    abonosTransferenciaGlobal = abonosCerrados
      .filter((m) => String(m.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA')
      .reduce((a, m) => a + toSafeNonNegInt(m.monto), 0);
  } else {
    for (const s of sesionesFacturacion) {
      if (!isSessionClosedState(String(s.estado || ''))) continue;
      abonosEfectivoGlobal += toSafeNonNegInt(s.abonos_efectivo);
      abonosDatafonoGlobal += toSafeNonNegInt(s.abonos_datafono);
      abonosTransferenciaGlobal += toSafeNonNegInt(s.abonos_transferencia);
    }
  }

  const diferenciaEfectivoGlobal = efectivoDeclaradoGlobal - efectivoEsperadoGlobal;
  const diferenciaDatafonoGlobal = datafonoDeclaradoGlobal - datafonoEsperadoGlobal;
  const diferenciaTransferenciaGlobal = transferenciaDeclaradaGlobal - transferenciaEsperadaGlobal;
  const totalEsperadoGlobal =
    efectivoEsperadoGlobal + datafonoEsperadoGlobal + transferenciaEsperadaGlobal;
  const totalDeclaradoGlobal =
    efectivoDeclaradoGlobal + datafonoDeclaradoGlobal + transferenciaDeclaradaGlobal;
  const diferenciaNetaGlobal = totalDeclaradoGlobal - totalEsperadoGlobal;

  const ordsForFiscal =
    ordenesFacturadas.length > 0
      ? ordenesFacturadas
      : [];
  const fiscalConsolidadoDian = buildFiscalSummaryFromOrders(ordsForFiscal);

  return {
    fecha,
    operatedBoxesCount,
    openShiftsCount,
    closedZBoxesCount,
    pendingZBoxNames,
    isZGeneralReady,
    turnosCerrados,
    allTurnosHoy,
    totalesGlobales: {
      cantidadFacturas: ordenesFacturadas.length,
      cantidadAnuladas: ordenesAnuladas.length,
      totalVendidoGlobal,
      ventasEfectivoGlobal,
      ventasDatafonoGlobal,
      ventasTransferenciaGlobal,
      ventasCreditoGlobal,
      abonosCarteraGlobal,
      abonosEfectivoGlobal,
      abonosDatafonoGlobal,
      abonosTransferenciaGlobal,
      baseInicialGlobal,
      entradasF7Global,
      salidasF8Global,
      devolucionesGlobal,
      propinasGlobal,
      efectivoEsperadoGlobal,
      efectivoDeclaradoGlobal,
      diferenciaEfectivoGlobal,
      datafonoEsperadoGlobal,
      datafonoDeclaradoGlobal,
      diferenciaDatafonoGlobal,
      transferenciaEsperadaGlobal,
      transferenciaDeclaradaGlobal,
      diferenciaTransferenciaGlobal,
      totalEsperadoGlobal,
      totalDeclaradoGlobal,
      diferenciaNetaGlobal,
      estadoCuadreGlobal: classifyCuadreStatus(diferenciaNetaGlobal),
    },
    fiscalConsolidadoDian,
  };
}

// ---------------------------------------------------------------------------
// Helpers de formato monoespaciado para impresoras térmicas 58mm (32) / 80mm (42|48)
// ---------------------------------------------------------------------------

function fmtCOP(amount: number): string {
  const n = Math.round(toFiniteNumber(amount));
  const absStr = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 ? `-$${absStr}` : `$${absStr}`;
}

function fmtSignedCOP(amount: number): string {
  const n = Math.round(toFiniteNumber(amount));
  const absStr = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (n > 0) return `+$${absStr}`;
  if (n < 0) return `-$${absStr}`;
  return `$0`;
}

function labelCuadre(status: CuadreStatus): string {
  if (status === 'EXACTO') return 'CUADRE EXACTO';
  if (status === 'SOBRANTE') return 'SOBRANTE';
  return 'FALTANTE';
}

function centerLine(text: string, cols: number): string {
  const t = text.slice(0, cols);
  if (t.length >= cols) return t;
  const pad = Math.floor((cols - t.length) / 2);
  return ' '.repeat(pad) + t;
}

function pairLine(left: string, right: string, cols: number): string {
  const r = right.slice(0, cols);
  const avail = Math.max(1, cols - r.length - 1);
  const l = left.length > avail ? left.slice(0, avail) : left;
  const spaces = Math.max(1, cols - l.length - r.length);
  return l + ' '.repeat(spaces) + r;
}

function wrapText(text: string, cols: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    if (!line) {
      line = w.length > cols ? w.slice(0, cols) : w;
    } else if (line.length + 1 + w.length <= cols) {
      line = `${line} ${w}`;
    } else {
      out.push(line);
      line = w.length > cols ? w.slice(0, cols) : w;
    }
  }
  if (line) out.push(line);
  return out;
}

function rule(cols: number, ch = '-'): string {
  return ch.repeat(cols);
}

/**
 * Construye la tirilla térmica monoespaciada para un Cierre X o Cierre Z individual.
 * Soporta `32` cols (58mm) y `42`/`48` cols (80mm).
 */
export function buildTurnoCloseThermalTicket(
  receipt: SealedTurnoCloseReceipt,
  empresaHeader: ThermalEmpresaHeader = {},
  cols = 32
): string {
  const w = Math.max(28, Math.min(48, Math.round(cols || 32)));
  const lines: string[] = [];

  const nombre = String(empresaHeader.nombreComercial || empresaHeader.razonSocial || 'ELIANA POS').trim();
  lines.push(centerLine(nombre.toUpperCase(), w));
  if (empresaHeader.nit) {
    lines.push(centerLine(`NIT: ${empresaHeader.nit}`, w));
  }
  if (empresaHeader.regimen) {
    lines.push(centerLine(String(empresaHeader.regimen), w));
  }
  lines.push(rule(w, '='));

  const titulo =
    receipt.closeKind === 'Z'
      ? 'CIERRE Z - CIERRE DEFINITIVO'
      : 'CIERRE X - ENTREGA DE TURNO';
  lines.push(centerLine(titulo, w));
  lines.push(rule(w, '='));

  // 1. Identificación
  lines.push(pairLine('Fecha:', receipt.fecha, w));
  lines.push(pairLine('Caja:', receipt.cajaNombre, w));
  lines.push(pairLine('Turno:', `#${receipt.numeroTurno}`, w));
  lines.push(pairLine('Cajero:', receipt.cajeroNombre, w));
  if (receipt.horaApertura) {
    lines.push(pairLine('Apertura:', receipt.horaApertura, w));
  }
  lines.push(pairLine('Cierre:', receipt.horaCierre, w));

  // 2. Ventas y flujo
  lines.push(rule(w));
  lines.push(centerLine('RESUMEN DE VENTAS Y FLUJO', w));
  lines.push(rule(w));
  lines.push(pairLine('Base Inicial:', fmtCOP(receipt.arqueo.baseInicial), w));
  lines.push(pairLine('Ventas Efectivo:', fmtCOP(receipt.ventasEfectivo), w));
  lines.push(pairLine('Ventas Datafono:', fmtCOP(receipt.ventasDatafono), w));
  lines.push(pairLine('Ventas Transf.:', fmtCOP(receipt.ventasTransferencia), w));
  lines.push(pairLine('Ventas Credito:', fmtCOP(receipt.ventasCredito), w));
  lines.push(pairLine('TOTAL VENDIDO:', fmtCOP(receipt.arqueo.totalVendido), w));
  lines.push(pairLine('Abonos Efectivo:', fmtCOP(receipt.abonosEfectivo), w));
  lines.push(pairLine('Abonos Datafono:', fmtCOP(receipt.abonosDatafono), w));
  lines.push(pairLine('Abonos Transf.:', fmtCOP(receipt.abonosTransferencia), w));
  lines.push(pairLine('Entradas (F7):', fmtCOP(receipt.entradasEfectivoF7), w));
  lines.push(pairLine('Salidas (F8):', fmtCOP(receipt.salidasEfectivoF8), w));
  lines.push(pairLine('Devoluciones Ef:', fmtCOP(receipt.devolucionesEfectivo), w));
  lines.push(pairLine('Propinas/Serv.:', fmtCOP(receipt.propinasTotal), w));
  if (receipt.consumosInternosTotal > 0) {
    lines.push(pairLine('Consumo Interno:', fmtCOP(receipt.consumosInternosTotal), w));
  }
  lines.push(pairLine('Facturas:', String(receipt.cantidadFacturas), w));
  lines.push(pairLine('Anulaciones:', String(receipt.cantidadAnuladas), w));

  lines.push(rule(w));
  lines.push(centerLine('DESGLOSE FISCAL DIAN', w));
  lines.push(pairLine('Base Grav. 8%:', fmtCOP(receipt.fiscalDian.baseGravable8), w));
  lines.push(pairLine('Impoconsumo 8%:', fmtCOP(receipt.fiscalDian.impoconsumo8), w));
  lines.push(pairLine('Excluido 0%:', fmtCOP(receipt.fiscalDian.excluido0), w));

  // 3. Arqueo y diferencias por canal (OBLIGATORIO)
  lines.push(rule(w, '='));
  lines.push(centerLine('ARQUEO Y DIFERENCIAS POR CANAL', w));
  lines.push(rule(w, '='));

  const printChannel = (label: string, row: ChannelArqueoRow) => {
    lines.push(label);
    lines.push(pairLine('  Esperado:', fmtCOP(row.esperado), w));
    lines.push(pairLine('  Declarado:', fmtCOP(row.declarado), w));
    lines.push(
      pairLine(`  Diferencia (${row.estado}):`, fmtSignedCOP(row.diferencia), w)
    );
  };

  printChannel('EFECTIVO', receipt.arqueo.efectivo);
  lines.push(rule(w));
  printChannel('DATAFONO', receipt.arqueo.datafono);
  lines.push(rule(w));
  printChannel('TRANSFERENCIA', receipt.arqueo.transferencia);
  lines.push(rule(w, '='));

  lines.push(pairLine('TOTAL ESPERADO:', fmtCOP(receipt.arqueo.totalEsperado), w));
  lines.push(pairLine('TOTAL DECLARADO:', fmtCOP(receipt.arqueo.totalDeclarado), w));
  lines.push(pairLine('DIFERENCIA NETA TOTAL:', fmtSignedCOP(receipt.arqueo.totalDiferencia), w));
  lines.push(centerLine(labelCuadre(receipt.arqueo.estadoCuadreTotal), w));
  lines.push(rule(w, '='));

  // 4. Observaciones y firmas
  if (receipt.observaciones && receipt.observaciones.trim()) {
    lines.push('Observaciones:');
    for (const l of wrapText(receipt.observaciones, w)) {
      lines.push(l);
    }
    lines.push(rule(w));
  }

  lines.push('');
  lines.push(`FIRMA CAJERO: ${'_'.repeat(Math.max(8, w - 14))}`);
  lines.push('');
  lines.push(`RECIBIDO / SUPERVISOR: ${'_'.repeat(Math.max(4, w - 23))}`);
  lines.push('');

  return lines.join('\n');
}

/**
 * Construye la tirilla térmica monoespaciada para el CIERRE Z GENERAL DEL DIA.
 * Soporta `32` cols (58mm) y `42`/`48` cols (80mm).
 */
export function buildDailyZGeneralThermalTicket(
  status: DailyZGeneralStatus,
  empresaHeader: ThermalEmpresaHeader = {},
  cols = 32
): string {
  const w = Math.max(28, Math.min(48, Math.round(cols || 32)));
  const lines: string[] = [];

  const nombre = String(empresaHeader.nombreComercial || empresaHeader.razonSocial || 'ELIANA POS').trim();
  lines.push(centerLine(nombre.toUpperCase(), w));
  if (empresaHeader.nit) {
    lines.push(centerLine(`NIT: ${empresaHeader.nit}`, w));
  }
  lines.push(rule(w, '='));
  lines.push(centerLine('CIERRE Z GENERAL DEL DIA', w));
  lines.push(rule(w, '='));

  lines.push(pairLine('Fecha Jornada:', status.fecha, w));
  if (empresaHeader.horaEmision) {
    lines.push(pairLine('Hora Emision:', empresaHeader.horaEmision, w));
  }
  lines.push(pairLine('Cajas Operadas:', String(status.operatedBoxesCount), w));
  lines.push(pairLine('Turnos Cerrados:', String(status.turnosCerrados.length), w));

  // Resumen por caja / turno cerrado
  lines.push(rule(w));
  lines.push(centerLine('RESUMEN POR CAJA Y TURNO', w));
  lines.push(rule(w));

  for (const t of status.turnosCerrados) {
    const tipo = t.tipoCierre === 'TOTAL' || t.estado === 'CERRADA_TOTAL' ? 'Z' : 'X';
    lines.push(`${t.cajaNombre} - Turno #${t.numeroTurno} (${tipo})`);
    lines.push(pairLine(`  Cajero: ${t.cajeroNombre}`, '', w).trimEnd());
    lines.push(pairLine('  Vendido:', fmtCOP(t.arqueo.totalVendido), w));
    lines.push(pairLine('  Declarado:', fmtCOP(t.arqueo.totalDeclarado), w));
    lines.push(
      pairLine(`  Dif (${t.arqueo.estadoCuadreTotal}):`, fmtSignedCOP(t.arqueo.totalDiferencia), w)
    );
    if (t.observaciones && t.observaciones.trim()) {
      for (const l of wrapText(`Obs: ${t.observaciones}`, w)) {
        lines.push(`  ${l}`.slice(0, w));
      }
    }
    lines.push(rule(w));
  }

  // Gran total consolidado global
  const g = status.totalesGlobales;
  lines.push(centerLine('GRAN TOTAL CONSOLIDADO GLOBAL', w));
  lines.push(rule(w));
  lines.push(pairLine('Facturas:', String(g.cantidadFacturas), w));
  lines.push(pairLine('Anulaciones:', String(g.cantidadAnuladas), w));
  lines.push(pairLine('TOTAL VENDIDO:', fmtCOP(g.totalVendidoGlobal), w));
  lines.push(pairLine('Ventas Efectivo:', fmtCOP(g.ventasEfectivoGlobal), w));
  lines.push(pairLine('Ventas Datafono:', fmtCOP(g.ventasDatafonoGlobal), w));
  lines.push(pairLine('Ventas Transf.:', fmtCOP(g.ventasTransferenciaGlobal), w));
  lines.push(pairLine('Ventas Credito:', fmtCOP(g.ventasCreditoGlobal), w));
  lines.push(pairLine('Abonos Cartera:', fmtCOP(g.abonosCarteraGlobal), w));
  lines.push(pairLine('Base Inicial:', fmtCOP(g.baseInicialGlobal), w));
  lines.push(pairLine('Entradas (F7):', fmtCOP(g.entradasF7Global), w));
  lines.push(pairLine('Salidas (F8):', fmtCOP(g.salidasF8Global), w));
  lines.push(pairLine('Devoluciones:', fmtCOP(g.devolucionesGlobal), w));
  lines.push(pairLine('Propinas/Serv.:', fmtCOP(g.propinasGlobal), w));

  // Cuadre consolidado por canal
  lines.push(rule(w, '='));
  lines.push(centerLine('CUADRE CONSOLIDADO POR CANAL', w));
  lines.push(rule(w, '='));

  lines.push('EFECTIVO GLOBAL');
  lines.push(pairLine('  Esperado:', fmtCOP(g.efectivoEsperadoGlobal), w));
  lines.push(pairLine('  Declarado:', fmtCOP(g.efectivoDeclaradoGlobal), w));
  lines.push(pairLine('  Diferencia:', fmtSignedCOP(g.diferenciaEfectivoGlobal), w));
  lines.push('DATAFONO GLOBAL');
  lines.push(pairLine('  Esperado:', fmtCOP(g.datafonoEsperadoGlobal), w));
  lines.push(pairLine('  Declarado:', fmtCOP(g.datafonoDeclaradoGlobal), w));
  lines.push(pairLine('  Diferencia:', fmtSignedCOP(g.diferenciaDatafonoGlobal), w));
  lines.push('TRANSFERENCIA GLOBAL');
  lines.push(pairLine('  Esperado:', fmtCOP(g.transferenciaEsperadaGlobal), w));
  lines.push(pairLine('  Declarado:', fmtCOP(g.transferenciaDeclaradaGlobal), w));
  lines.push(pairLine('  Diferencia:', fmtSignedCOP(g.diferenciaTransferenciaGlobal), w));

  lines.push(rule(w, '='));
  lines.push(pairLine('ESPERADO GLOBAL:', fmtCOP(g.totalEsperadoGlobal), w));
  lines.push(pairLine('DECLARADO GLOBAL:', fmtCOP(g.totalDeclaradoGlobal), w));
  lines.push(pairLine('DIFERENCIA NETA:', fmtSignedCOP(g.diferenciaNetaGlobal), w));
  lines.push(centerLine(labelCuadre(g.estadoCuadreGlobal), w));
  lines.push(rule(w, '='));

  // Desglose fiscal DIAN consolidado
  lines.push(centerLine('DESGLOSE FISCAL DIAN', w));
  lines.push(pairLine('Base Grav. 8%:', fmtCOP(status.fiscalConsolidadoDian.baseGravable8), w));
  lines.push(pairLine('Impoconsumo 8%:', fmtCOP(status.fiscalConsolidadoDian.impoconsumo8), w));
  lines.push(pairLine('Excluido 0%:', fmtCOP(status.fiscalConsolidadoDian.excluido0), w));
  lines.push(
    pairLine('Total Fiscal:', fmtCOP(status.fiscalConsolidadoDian.totalVentasGravadasMasExcluidas), w)
  );
  lines.push(rule(w));

  lines.push('');
  lines.push(`RESPONSABLE CIERRE: ${'_'.repeat(Math.max(6, w - 20))}`);
  lines.push('');
  lines.push(`ADMINISTRACION: ${'_'.repeat(Math.max(6, w - 16))}`);
  lines.push('');

  return lines.join('\n');
}

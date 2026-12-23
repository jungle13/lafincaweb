'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Lock,
  LogOut,
  Printer,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { formatColombiaTime, getColombiaDateStr } from '@/lib/dateUtils';
import type { ElianaPosConfig } from '@/lib/posConfig';
import { getMotivoLabelAnulacion } from '@/lib/posConfig';
import {
  openCashDrawer,
  printCashCloseThermalTicket,
  printThermalTicket,
} from '@/lib/posHardwareBridge';
import { sortSesionesByActiveCaja } from '@/lib/posMultiTerminal';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { verifyAdminSettingsAccess } from '@/lib/posApiClient';
import {
  buildDailyZGeneralThermalTicket,
  buildTurnoCloseThermalTicket,
  computeChannelArqueoSummary,
  evaluateDailyZGeneralStatus,
  validateBlindCountInputs,
  type DailyZGeneralStatus,
  type SealedTurnoCloseReceipt,
  type ThermalEmpresaHeader,
} from '@/lib/posCashCloseCore';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import type {
  CierreResumen,
  ConsolidadoDiaPos,
  CorteDepartamento,
  EventoTurno,
  FlujoEfectivoRow,
  PosOrden,
  ResumenTurnoCaja,
  SesionCaja,
  SesionCajaResumenHoy,
} from './types';

const ADMIN_SETTINGS_ERROR_MESSAGES: Record<
  'INVALID_CREDENTIALS' | 'INSUFFICIENT_PERMISSIONS' | 'NO_CONNECTION',
  string
> = {
  INVALID_CREDENTIALS: 'Contraseña o PIN incorrecto.',
  INSUFFICIENT_PERMISSIONS:
    'Este usuario no tiene permisos de administración (requiere ADMIN o GESTOR).',
  NO_CONNECTION: 'Sin conexión con Caja Principal ni Servidor para validar permisos.',
};

type VerifyAdminOperarios = NonNullable<
  Parameters<typeof verifyAdminSettingsAccess>[1]
>['operarios'];

interface PosCashCutViewProps {
  config: ElianaPosConfig;
  cajaNombre: string;
  cajeroNombre: string;
  canViewAllCajas: boolean;
  mesasAbiertasCount: number;
  sesionActiva: SesionCaja | null;
  resumenDia: ResumenTurnoCaja;
  consolidadoDia: ConsolidadoDiaPos;
  sesionesHoy: SesionCajaResumenHoy[];
  salidasDiaCaja: number;
  abonosEfectivoHoy: number;
  abonosDatafonoHoy?: number;
  abonosTransferenciaHoy?: number;
  entradasEfectivoHoy: number;
  devolucionesEfectivoHoy: number;
  corteDepartamentos: CorteDepartamento[];
  flujoEfectivoDetallado: FlujoEfectivoRow[];
  consumosInternosHoy: PosOrden[];
  eventosTurno: EventoTurno[];
  ordenesTurno?: PosOrden[];
  domiciliosAbiertos?: PosOrden[];
  busyAction: boolean;
  operarios?: VerifyAdminOperarios;
  effectiveLanHost?: string | null;
  cajasCatalog?: Array<{
    id?: string | null;
    nombre?: string | null;
    tipo_terminal?: string | null;
    es_principal?: boolean | null;
    turno_abierto?: boolean | null;
  }>;
  empresaHeader?: ThermalEmpresaHeader;
  fechaJornada?: string;
  dailyZStatusOverride?: DailyZGeneralStatus | null;
  creditosMovsHoy?: Array<Record<string, unknown>>;
  devolucionesDiaHoy?: Array<Record<string, unknown>>;
  readOnlyDailyClosedMode?: boolean;
  onPrintDailyZGeneral?: () => Promise<void> | void;
  onExportDailyZGeneralExcel?: () => void;
  onLogoutFromDailyClosed?: () => void;
  onBackFromDailyClosed?: () => void;
  onOpenDrawerForCount?: () => Promise<void> | void;
  onExecuteCierre: (
    tipo: 'CIERRE_PARCIAL_TURNO' | 'CIERRE_TOTAL_CAJA',
    efectivoContado: number,
    observaciones: string,
    datafonosContados?: number,
    transferenciasContadas?: number
  ) => Promise<CierreResumen | null>;
}

export type ScopedFlujoEfectivoRow = FlujoEfectivoRow & {
  sesion_caja_id?: string | null;
  sesion_id?: string | null;
  tipo?: string;
  ts?: string;
};

export function sanitizeFlujoEfectivoTurno(params: {
  rows: ReadonlyArray<ScopedFlujoEfectivoRow>;
  activeSesionId?: string | null;
  baseInicial?: number;
  cajaNombre?: string;
  horaApertura?: string | null;
}): FlujoEfectivoRow[] {
  const sid = String(params.activeSesionId || '').trim();
  if (params.activeSesionId === null && !sid) {
    return [];
  }

  let filtered: ScopedFlujoEfectivoRow[] = [...(params.rows || [])];
  if (sid) {
    const anyRowHasSessionTag = filtered.some(
      (r) => 'sesion_caja_id' in r || 'sesion_id' in r
    );
    if (anyRowHasSessionTag) {
      filtered = filtered.filter((r) => {
        const rowSid = String(r.sesion_caja_id || r.sesion_id || '').trim();
        return rowSid === sid;
      });
    } else {
      // Caché offline legado sin sesion_caja_id: aislar desde la última fila de Base Inicial
      let lastAperturaIdx = -1;
      for (let i = 0; i < filtered.length; i++) {
        const mov = String(filtered[i]?.movimiento || '').trim();
        if (filtered[i]?.tipo === 'APERTURA' || /^base\s+inicial/i.test(mov)) {
          lastAperturaIdx = i;
        }
      }
      if (lastAperturaIdx > 0) {
        filtered = filtered.slice(lastAperturaIdx);
      }
    }
  }

  if (filtered.length === 0) {
    if (sid && typeof params.baseInicial === 'number' && Number.isFinite(params.baseInicial)) {
      return [
        {
          hora: formatColombiaTime(params.horaApertura) || '',
          movimiento: `Base Inicial (${params.cajaNombre || 'Caja'})`,
          monto: params.baseInicial,
          efectivo_en_caja: params.baseInicial,
        },
      ];
    }
    return [];
  }

  const normalized: ScopedFlujoEfectivoRow[] = [...filtered];
  const firstIsApertura =
    normalized[0]?.tipo === 'APERTURA' ||
    /^base\s+inicial/i.test(String(normalized[0]?.movimiento || '').trim());

  if (typeof params.baseInicial === 'number' && Number.isFinite(params.baseInicial)) {
    if (!firstIsApertura && sid) {
      normalized.unshift({
        sesion_caja_id: sid,
        tipo: 'APERTURA',
        hora: formatColombiaTime(params.horaApertura) || '',
        movimiento: `Base Inicial (${params.cajaNombre || 'Caja'})`,
        monto: params.baseInicial,
        efectivo_en_caja: params.baseInicial,
      });
    } else if (firstIsApertura) {
      normalized[0] = {
        ...normalized[0],
        hora: normalized[0].hora || formatColombiaTime(params.horaApertura) || '',
        monto: params.baseInicial,
      };
    }
  }

  let running = 0;
  return normalized.map((r) => {
    const monto = Number(r.monto || 0);
    running += monto;
    return {
      hora: r.hora,
      movimiento: r.movimiento,
      monto,
      efectivo_en_caja: running,
    };
  });
}

export function getDomiciliosPorCobrar(ordenes: ReadonlyArray<PosOrden>): PosOrden[] {
  const seen = new Set<string>();
  return ordenes.filter((o) => {
    if (!o?.id || seen.has(o.id)) return false;
    const isContraentregaActiva =
      o.canal_venta === 'DOMICILIO' &&
      (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
      o.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR';
    if (!isContraentregaActiva) return false;
    seen.add(o.id);
    return true;
  });
}

export function evaluateCashCutDomicilioGuard(params: {
  modoCorte: 'CAJERO_X' | 'DIA_Z';
  domiciliosPorCobrarCount: number;
  confirmadoDomiciliosX: boolean;
}): { allowed: boolean; requiresConfirmation: boolean; blocked: boolean; reason?: string } {
  if (params.domiciliosPorCobrarCount <= 0) {
    return { allowed: true, requiresConfirmation: false, blocked: false };
  }
  if (params.modoCorte === 'DIA_Z') {
    return {
      allowed: false,
      requiresConfirmation: false,
      blocked: true,
      reason: `No puedes ejecutar el Corte Z mientras existan ${params.domiciliosPorCobrarCount} domicilio(s) contraentrega por cobrar.`,
    };
  }
  if (!params.confirmadoDomiciliosX) {
    return {
      allowed: false,
      requiresConfirmation: true,
      blocked: false,
      reason: `Confirma explícitamente el traspaso de ${params.domiciliosPorCobrarCount} domicilio(s) contraentrega al siguiente turno.`,
    };
  }
  return { allowed: true, requiresConfirmation: true, blocked: false };
}

export interface PropinaMeseroResumen {
  mesero: string;
  total: number;
  efectivo: number;
  electronico: number;
  cantidadOrdenes: number;
}

export interface PropinasTurnoResumen {
  total: number;
  efectivo: number;
  electronico: number;
  porMesero: PropinaMeseroResumen[];
}

export function summarizePropinasTurno(params: {
  ordenes: ReadonlyArray<PosOrden>;
  sesionId?: string | null;
  cajaNombre: string;
  fallbackTotalPropinas?: number;
}): PropinasTurnoResumen {
  const seen = new Set<string>();
  const byMesero = new Map<string, PropinaMeseroResumen>();
  let total = 0;
  let efectivo = 0;
  let electronico = 0;
  let matchedAny = false;

  for (const o of params.ordenes) {
    if (!o?.id || seen.has(o.id)) continue;
    if (o.estado && o.estado !== 'FACTURADA') continue;
    if (o.metodo_pago === 'CONSUMO_INTERNO') continue;
    const ordSesion = (o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id;
    const matchesSesion =
      params.sesionId && ordSesion
        ? ordSesion === params.sesionId
        : String(o.caja_nombre || '').toLowerCase() === params.cajaNombre.toLowerCase();
    if (!matchesSesion) continue;
    seen.add(o.id);
    matchedAny = true;

    const propina = Math.max(0, Math.round(Number(o.propina || 0)));
    if (propina <= 0) continue;

    const pEf = Math.max(0, Number(o.pago_efectivo || 0));
    const pOtros =
      Math.max(0, Number(o.pago_datafono || 0)) +
      Math.max(0, Number(o.pago_transferencia || 0)) +
      Math.max(0, Number(o.pago_credito || 0));
    const totalPagos = pEf + pOtros;

    let propinaEf = 0;
    if (totalPagos > 0) {
      propinaEf = Math.round(propina * (pEf / totalPagos));
    } else if (String(o.metodo_pago || '').toUpperCase() === 'EFECTIVO') {
      propinaEf = propina;
    }
    const propinaElec = Math.max(0, propina - propinaEf);

    total += propina;
    efectivo += propinaEf;
    electronico += propinaElec;

    const meseroKey = String(
      o.mesero_nombre || o.cajero_nombre || 'Sin asignar'
    ).trim() || 'Sin asignar';
    const prev = byMesero.get(meseroKey) || {
      mesero: meseroKey,
      total: 0,
      efectivo: 0,
      electronico: 0,
      cantidadOrdenes: 0,
    };
    prev.total += propina;
    prev.efectivo += propinaEf;
    prev.electronico += propinaElec;
    prev.cantidadOrdenes += 1;
    byMesero.set(meseroKey, prev);
  }

  if (!matchedAny && Number(params.fallbackTotalPropinas || 0) > 0) {
    const fb = Math.round(Number(params.fallbackTotalPropinas || 0));
    return { total: fb, efectivo: 0, electronico: fb, porMesero: [] };
  }

  const porMesero = Array.from(byMesero.values()).sort((a, b) => b.total - a.total);
  return { total, efectivo, electronico, porMesero };
}

export default function PosCashCutView({
  config,
  cajaNombre,
  cajeroNombre,
  canViewAllCajas,
  mesasAbiertasCount,
  sesionActiva,
  resumenDia,
  consolidadoDia,
  sesionesHoy,
  salidasDiaCaja,
  abonosEfectivoHoy,
  abonosDatafonoHoy = 0,
  abonosTransferenciaHoy = 0,
  entradasEfectivoHoy,
  devolucionesEfectivoHoy,
  corteDepartamentos,
  flujoEfectivoDetallado,
  consumosInternosHoy,
  eventosTurno,
  ordenesTurno = [],
  domiciliosAbiertos = [],
  busyAction,
  operarios,
  effectiveLanHost,
  cajasCatalog,
  empresaHeader,
  fechaJornada,
  dailyZStatusOverride,
  creditosMovsHoy,
  devolucionesDiaHoy,
  readOnlyDailyClosedMode = false,
  onPrintDailyZGeneral,
  onExportDailyZGeneralExcel,
  onLogoutFromDailyClosed,
  onBackFromDailyClosed,
  onOpenDrawerForCount,
  onExecuteCierre,
}: PosCashCutViewProps) {
  const [vistaTab, setVistaTab] = useState<'MI_TURNO' | 'CONSOLIDADO_CAJAS'>(
    readOnlyDailyClosedMode ? 'CONSOLIDADO_CAJAS' : 'MI_TURNO'
  );
  const [printingDailyZLocal, setPrintingDailyZLocal] = useState(false);
  const [modoCorte, setModoCorte] = useState<'CAJERO_X' | 'DIA_Z'>('CAJERO_X');
  // Fix Bug A: 3 strings inicializados estrictamente vacíos (cero pre-llenado)
  const [efectivoRaw, setEfectivoRaw] = useState<string>('');
  const [datafonoRaw, setDatafonoRaw] = useState<string>('');
  const [transferenciaRaw, setTransferenciaRaw] = useState<string>('');
  const [obsCierre, setObsCierre] = useState('');
  const [confirmadoDomiciliosX, setConfirmadoDomiciliosX] = useState(false);
  const [showConfirmSealModal, setShowConfirmSealModal] = useState(false);
  const [ultimoCierreResumen, setUltimoCierreResumen] = useState<CierreResumen | null>(null);

  // Botón Ojo Admin: siempre bloqueado (Modo Ciego) al montar en CAJA_PRINCIPAL y CAJA_AUXILIAR
  const [isSupervisorUnlocked, setIsSupervisorUnlocked] = useState(false);
  const [showEyeAuthModal, setShowEyeAuthModal] = useState(false);
  const [eyeUsername, setEyeUsername] = useState('');
  const [eyeCredential, setEyeCredential] = useState('');
  const [eyeShowSecret, setEyeShowSecret] = useState(false);
  const [eyeError, setEyeError] = useState<string | null>(null);
  const [eyeVerifying, setEyeVerifying] = useState(false);

  const blindValidation = useMemo(
    () =>
      validateBlindCountInputs({
        efectivoRaw,
        datafonoRaw,
        transferenciaRaw,
      }),
    [efectivoRaw, datafonoRaw, transferenciaRaw]
  );

  const isShiftOpen = !sesionActiva || String(sesionActiva.estado || 'ABIERTA').toUpperCase() === 'ABIERTA';
  const isBlindMode = isShiftOpen && !isSupervisorUnlocked;

  const dailyZStatus = useMemo<DailyZGeneralStatus>(() => {
    if (dailyZStatusOverride) return dailyZStatusOverride;
    return evaluateDailyZGeneralStatus({
      fecha: fechaJornada || getColombiaDateStr(),
      cajasCatalog: cajasCatalog || [],
      sesionesHoy: sesionesHoy as unknown as Array<Record<string, unknown>>,
      ordenesHoy: ordenesTurno as unknown as Array<Record<string, unknown>>,
      salidasCaja: [],
      devolucionesDia: devolucionesDiaHoy || [],
      alertas: eventosTurno as unknown as Array<Record<string, unknown>>,
      creditosMovs: creditosMovsHoy || [],
    });
  }, [
    dailyZStatusOverride,
    fechaJornada,
    cajasCatalog,
    sesionesHoy,
    ordenesTurno,
    devolucionesDiaHoy,
    eventosTurno,
    creditosMovsHoy,
  ]);

  const canShowConsolidatedTab =
    readOnlyDailyClosedMode ||
    isSupervisorUnlocked ||
    (canViewAllCajas && dailyZStatus.isZGeneralReady);

  useEffect(() => {
    if (readOnlyDailyClosedMode && vistaTab !== 'CONSOLIDADO_CAJAS') {
      setVistaTab('CONSOLIDADO_CAJAS');
    } else if (!canShowConsolidatedTab && vistaTab === 'CONSOLIDADO_CAJAS') {
      setVistaTab('MI_TURNO');
    }
  }, [readOnlyDailyClosedMode, canShowConsolidatedTab, vistaTab]);

  const domiciliosPorCobrar = useMemo(
    () => getDomiciliosPorCobrar([...domiciliosAbiertos, ...ordenesTurno]),
    [domiciliosAbiertos, ordenesTurno]
  );
  const totalDomiciliosPorCobrar = useMemo(
    () => domiciliosPorCobrar.reduce((acc, o) => acc + Math.max(0, Number(o.gran_total || 0)), 0),
    [domiciliosPorCobrar]
  );
  const domicilioCutGuard = useMemo(
    () =>
      evaluateCashCutDomicilioGuard({
        modoCorte,
        domiciliosPorCobrarCount: domiciliosPorCobrar.length,
        confirmadoDomiciliosX,
      }),
    [modoCorte, domiciliosPorCobrar.length, confirmadoDomiciliosX]
  );

  const handleManualOpenDrawer = async () => {
    if (onOpenDrawerForCount) {
      await onOpenDrawerForCount();
    } else {
      await openCashDrawer(config.ipImpresora || undefined, 'UNIVERSAL_RJ11');
    }
  };

  const baseInicial = Number(sesionActiva?.base_inicial ?? sesionActiva?.efectivo_inicial ?? 0);
  const efectivoEsperadoRaw = Math.round(
    baseInicial +
      resumenDia.totalEfectivo +
      abonosEfectivoHoy +
      entradasEfectivoHoy -
      salidasDiaCaja -
      devolucionesEfectivoHoy
  );
  const efectivoEsperado = roundToColombianCash50(Math.max(0, efectivoEsperadoRaw)).rounded;
  const datafonoEsperado = Math.max(0, Math.round(Number(resumenDia.totalDatafono || 0) + Number(abonosDatafonoHoy || 0)));
  const transferenciaEsperada = Math.max(0, Math.round(Number(resumenDia.totalTransferencia || 0) + Number(abonosTransferenciaHoy || 0)));
  const mediosElectronicosEsperados = datafonoEsperado + transferenciaEsperada;
  const totalAbonosCarteraTurno = Math.max(
    0,
    Math.round(Number(abonosEfectivoHoy || 0) + Number(abonosDatafonoHoy || 0) + Number(abonosTransferenciaHoy || 0))
  );

  const totalCreditoTurno = Number(resumenDia.totalCredito || 0);
  const totalVendidoTurno =
    Number(resumenDia.totalEfectivo || 0) +
    Number(resumenDia.totalDatafono || 0) +
    Number(resumenDia.totalTransferencia || 0) +
    totalCreditoTurno;

  const fiscalCorte = useMemo(() => {
    const scoped = ordenesTurno.filter((o) => {
      if (o.metodo_pago === 'CONSUMO_INTERNO') return false;
      if (sesionActiva?.id && (o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id) {
        return (o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id === sesionActiva.id;
      }
      return String(o.caja_nombre || '').toLowerCase() === cajaNombre.toLowerCase();
    });
    if (scoped.length === 0) {
      const base = Math.round(totalVendidoTurno / 1.08);
      return {
        baseGravable8: base,
        impoconsumo8: Math.max(0, totalVendidoTurno - base),
        excluido0: 0,
        propina0: Math.round(resumenDia.totalPropinas || 0),
      };
    }
    let baseGravable8 = 0;
    let impoconsumo8 = 0;
    let excluido0 = 0;
    let propina0 = 0;
    for (const o of scoped) {
      const itemsAct = (o.items || []).filter((it) => it.estado_comanda !== 'ANULADO');
      const brk = calcularDiscriminacionImpoconsumo({
        items: itemsAct.map((it) => ({
          subtotal: Number(it.subtotal || 0),
          tarifaImpoconsumo: it.tarifa_impuesto ?? 8,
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
    return { baseGravable8, impoconsumo8, excluido0, propina0 };
  }, [ordenesTurno, sesionActiva?.id, cajaNombre, totalVendidoTurno, resumenDia.totalPropinas]);
  const propinasResumen = useMemo(
    () =>
      summarizePropinasTurno({
        ordenes: ordenesTurno,
        sesionId: sesionActiva?.id,
        cajaNombre,
        fallbackTotalPropinas: resumenDia.totalPropinas,
      }),
    [ordenesTurno, sesionActiva?.id, cajaNombre, resumenDia.totalPropinas]
  );

  const totalConsumosValorizados = consumosInternosHoy.reduce((a, b) => a + Number(b.gran_total || 0), 0);

  const sesionesOrdenadas = useMemo(
    () => sortSesionesByActiveCaja(sesionesHoy, cajaNombre),
    [sesionesHoy, cajaNombre]
  );

  const anulacionesPendientesRevision = useMemo(
    () =>
      eventosTurno.filter(
        (ev) =>
          ev.estado_revision === 'PENDIENTE_REVISION_ADMIN' ||
          ((ev.tipo_alerta === 'ITEM_BORRADO_POST_COMANDA' ||
            ev.tipo_alerta === 'ITEM_BORRADO_POST_PRECUENTA' ||
            ev.tipo_alerta === 'ANULACION_ORDEN_COMPLETA') &&
            ev.modo_autorizacion === 'CAJA_CON_AUDITORIA')
      ),
    [eventosTurno]
  );
  const totalAnulacionesPendientesValor = useMemo(
    () =>
      anulacionesPendientesRevision.reduce(
        (sum, ev) => sum + Number(ev.valor_afectado || 0),
        0
      ),
    [anulacionesPendientesRevision]
  );

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const wsEfectivo = XLSX.utils.json_to_sheet(
      flujoEfectivoDetallado.map((r) => ({
        Hora: r.hora,
        Movimiento: r.movimiento,
        Monto: r.monto,
        'Efectivo en Caja': r.efectivo_en_caja,
      }))
    );
    XLSX.utils.book_append_sheet(wb, wsEfectivo, 'Efectivo Turno');

    const wsMedios = XLSX.utils.json_to_sheet([
      { Medio: 'Efectivo Ventas', Valor: resumenDia.totalEfectivo },
      { Medio: 'Datáfono', Valor: resumenDia.totalDatafono },
      { Medio: 'Transferencias', Valor: resumenDia.totalTransferencia },
      { Medio: 'Crédito', Valor: totalCreditoTurno },
      { Medio: 'TOTAL VENDIDO TURNO', Valor: totalVendidoTurno },
      { Medio: 'Propinas Recaudadas', Valor: resumenDia.totalPropinas },
      { Medio: 'Consumos Internos ($0 Caja)', Valor: totalConsumosValorizados },
      {
        Medio: `Anulaciones Pend. Revisión (${anulacionesPendientesRevision.length})`,
        Valor: totalAnulacionesPendientesValor,
      },
    ]);
    XLSX.utils.book_append_sheet(wb, wsMedios, 'Medios de Pago');

    if (anulacionesPendientesRevision.length > 0) {
      const wsAnul = XLSX.utils.json_to_sheet(
        anulacionesPendientesRevision.map((ev) => ({
          Hora: ev.hora || formatColombiaTime(ev.created_at),
          Consecutivo: ev.orden_consecutivo || '—',
          Mesa: ev.mesa_numero ?? '—',
          Cajero: ev.usuario_cajero || '—',
          Insumos: ev.items_anulados || ev.descripcion,
          ValorAfectado: Number(ev.valor_afectado || 0),
          MotivoCodigo: ev.motivo_codigo || '—',
          Motivo: ev.motivo || (ev.motivo_codigo ? getMotivoLabelAnulacion(ev.motivo_codigo) : ev.descripcion),
          EstadoRevision: ev.estado_revision || 'PENDIENTE_REVISION_ADMIN',
        }))
      );
      XLSX.utils.book_append_sheet(wb, wsAnul, 'Anulaciones Comanda');
    }

    const wsDeptos = XLSX.utils.json_to_sheet(
      corteDepartamentos.map((d) => ({
        Departamento: d.categoria,
        Cantidad: d.cantidad,
        'Total Vendido': d.total,
        '% Participación': `${d.porcentaje}%`,
      }))
    );
    XLSX.utils.book_append_sheet(wb, wsDeptos, 'Departamentos Turno');

    if (canViewAllCajas && sesionesOrdenadas.length > 0) {
      const wsCajas = XLSX.utils.json_to_sheet(
        sesionesOrdenadas.map((s) => ({
          Caja: s.caja_nombre,
          Turno: s.numero_turno,
          Cajero: s.cajero_nombre,
          Estado: s.estado,
          Base: s.efectivo_inicial || 0,
          Efectivo: s.ventas_efectivo || 0,
          Datafono: s.ventas_datafono || 0,
          Transferencias: s.ventas_transferencia || 0,
          Credito: s.ventas_credito || 0,
          TotalVendido: s.total_vendido || 0,
          Salidas: s.total_salidas_calc ?? s.total_salidas ?? 0,
          Esperado: s.efectivo_esperado || 0,
          Contado: s.efectivo_cierre || 0,
          Diferencia: s.diferencia_cuadre || 0,
        }))
      );
      XLSX.utils.book_append_sheet(wb, wsCajas, 'Cierres Cajas Dia');
    }

    const fechaHoy = getColombiaDateStr();
    XLSX.writeFile(wb, `Corte_Caja_${cajaNombre.replace(/\s+/g, '_')}_${fechaHoy}.xlsx`);
  };

  const handleImprimirCorte = async () => {
    await printThermalTicket({
      titulo: modoCorte === 'CAJERO_X' ? 'CORTE DE CAJERO (X)' : 'CORTE DEL DÍA (Z)',
      subtitulo: `${cajaNombre} • Turno #${sesionActiva?.numero_turno || 1}`,
      consecutivo: `CORTE-${getColombiaDateStr()}`,
      fecha: new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' }),
      caja: cajaNombre,
      cajero: cajeroNombre,
      canal: 'MOSTRADOR_LLEVAR',
      items: [
        { nombre: 'Base Inicial', cantidad: 1, precioUnitario: baseInicial, subtotal: baseInicial },
        { nombre: 'Ventas Efectivo', cantidad: 1, precioUnitario: resumenDia.totalEfectivo, subtotal: resumenDia.totalEfectivo },
        { nombre: 'Abonos Efectivo', cantidad: 1, precioUnitario: abonosEfectivoHoy, subtotal: abonosEfectivoHoy },
        { nombre: 'Entradas Caja (F7)', cantidad: 1, precioUnitario: entradasEfectivoHoy, subtotal: entradasEfectivoHoy },
        { nombre: 'Salidas Caja (F8)', cantidad: 1, precioUnitario: -salidasDiaCaja, subtotal: -salidasDiaCaja },
        { nombre: 'Devoluciones Efec.', cantidad: 1, precioUnitario: -devolucionesEfectivoHoy, subtotal: -devolucionesEfectivoHoy },
        { nombre: 'Datáfono', cantidad: 1, precioUnitario: resumenDia.totalDatafono, subtotal: resumenDia.totalDatafono },
        { nombre: 'Transferencias', cantidad: 1, precioUnitario: resumenDia.totalTransferencia, subtotal: resumenDia.totalTransferencia },
        { nombre: 'Crédito', cantidad: 1, precioUnitario: totalCreditoTurno, subtotal: totalCreditoTurno },
      ],
      subtotal: totalVendidoTurno,
      propina: resumenDia.totalPropinas,
      total: efectivoEsperado,
      isCorteCaja: true,
      resumenImpoconsumo: fiscalCorte,
      footer: `Total Vendido Turno: $${Math.round(totalVendidoTurno).toLocaleString('es-CO')} | Consumos: $${Math.round(totalConsumosValorizados).toLocaleString('es-CO')} | Anul. Pend. Rev.: ${anulacionesPendientesRevision.length} ($${Math.round(totalAnulacionesPendientesValor).toLocaleString('es-CO')})`,
    });
  };

  const handleImprimirSesionRemota = async (s: SesionCajaResumenHoy) => {
    const arqueoSesion = computeChannelArqueoSummary({
      estadoSesion: s.estado,
      baseInicial: Number(s.efectivo_inicial ?? s.base_inicial ?? 0),
      ventasEfectivo: Number(s.ventas_efectivo || 0),
      ventasDatafono: Number(s.ventas_datafono || 0),
      ventasTransferencia: Number(s.ventas_transferencia || 0),
      ventasCredito: Number(s.ventas_credito || 0),
      abonosEfectivo: Number(s.abonos_efectivo || 0),
      abonosDatafono: Number(s.abonos_datafono || 0),
      abonosTransferencia: Number(s.abonos_transferencia || 0),
      entradasEfectivoF7: Number(s.entradas_efectivo || 0),
      salidasEfectivoF8: Number(s.total_salidas_calc ?? s.total_salidas ?? 0),
      devolucionesEfectivo: Number(s.devoluciones_efectivo || 0),
      totalPropinas: Number(s.total_propinas || 0),
      efectivoDeclarado: s.efectivo_cierre !== undefined ? Number(s.efectivo_cierre) : null,
      datafonoDeclarado: s.valor_datafonos !== undefined ? Number(s.valor_datafonos) : null,
      transferenciaDeclarada: s.valor_otros_medios !== undefined ? Number(s.valor_otros_medios) : null,
    });
    const tv = arqueoSesion.totalVendido;
    const b8 = Math.round(tv / 1.08);
    const closeKind =
      String(s.tipo_cierre || '').toUpperCase() === 'TOTAL' ||
      String(s.estado || '').toUpperCase() === 'CERRADA_TOTAL'
        ? 'Z'
        : 'X';
    const receipt: SealedTurnoCloseReceipt = {
      sesionId: s.id,
      fecha: s.fecha || fechaJornada || getColombiaDateStr(),
      closeKind,
      cajaId: (s as unknown as { caja_id?: string | null }).caja_id ?? null,
      cajaNombre: s.caja_nombre,
      esCajaPrincipal: false,
      numeroTurno: Number(s.numero_turno || 1),
      cajeroNombre: s.cajero_nombre,
      horaApertura: s.hora_apertura ? formatColombiaTime(s.hora_apertura) : null,
      horaCierre: s.hora_cierre ? formatColombiaTime(s.hora_cierre) : getColombiaDateStr(),
      cantidadFacturas: 0,
      cantidadAnuladas: 0,
      entradasEfectivoF7: Number(s.entradas_efectivo || 0),
      salidasEfectivoF8: Number(s.total_salidas_calc ?? s.total_salidas ?? 0),
      devolucionesEfectivo: Number(s.devoluciones_efectivo || 0),
      ventasEfectivo: Number(s.ventas_efectivo || 0),
      ventasDatafono: Number(s.ventas_datafono || 0),
      ventasTransferencia: Number(s.ventas_transferencia || 0),
      ventasCredito: Number(s.ventas_credito || 0),
      abonosEfectivo: Number(s.abonos_efectivo || 0),
      abonosDatafono: Number(s.abonos_datafono || 0),
      abonosTransferencia: Number(s.abonos_transferencia || 0),
      propinasTotal: Number(s.total_propinas || 0),
      consumosInternosTotal: 0,
      arqueo: arqueoSesion,
      fiscalDian: {
        baseGravable8: b8,
        impoconsumo8: Math.max(0, tv - b8),
        excluido0: 0,
        propina0: Number(s.total_propinas || 0),
        totalVentasGravadasMasExcluidas: tv,
      },
      observaciones: String(s.observaciones || '').trim(),
    };
    const anchoMm: 58 | 80 = config.anchoTicketMm === 80 ? 80 : 58;
    const cols = anchoMm === 80 ? 42 : 32;
    const rawText = buildTurnoCloseThermalTicket(
      receipt,
      empresaHeader || { nombreComercial: 'ELIANA POS' },
      cols
    );
    await printCashCloseThermalTicket({
      title: `COPIA CIERRE ${closeKind} - ${s.caja_nombre}`,
      rawText,
      categoria: 'Cierres_y_Tickets',
      anchoMm,
      consecutivo: `COPIA-T${s.numero_turno}-${receipt.fecha}`,
      configOverride: config,
    });
  };

  const handlePrintDailyZInternal = async () => {
    if (onPrintDailyZGeneral) {
      await onPrintDailyZGeneral();
      return;
    }
    setPrintingDailyZLocal(true);
    try {
      const anchoMm: 58 | 80 = config.anchoTicketMm === 80 ? 80 : 58;
      const cols = anchoMm === 80 ? 42 : 32;
      const rawText = buildDailyZGeneralThermalTicket(
        dailyZStatus,
        empresaHeader || {
          nombreComercial: 'ELIANA POS',
          horaEmision: new Date().toLocaleTimeString('es-CO', {
            timeZone: 'America/Bogota',
            hour12: false,
          }),
        },
        cols
      );
      await printCashCloseThermalTicket({
        title: `CIERRE Z GENERAL DEL DIA - ${dailyZStatus.fecha}`,
        rawText,
        categoria: 'Cortes',
        anchoMm,
        consecutivo: `Z-GENERAL-${dailyZStatus.fecha}`,
        configOverride: config,
      });
    } finally {
      setPrintingDailyZLocal(false);
    }
  };

  const handleExportConsolidatedExcel = () => {
    if (onExportDailyZGeneralExcel) {
      onExportDailyZGeneralExcel();
      return;
    }
    const wb = XLSX.utils.book_new();
    const g = dailyZStatus.totalesGlobales;
    const d = dailyZStatus.fiscalConsolidadoDian;
    const wsResumen = XLSX.utils.json_to_sheet([
      { Concepto: 'Fecha Jornada', Valor: dailyZStatus.fecha },
      { Concepto: 'Total Vendido Global', Valor: g.totalVendidoGlobal },
      { Concepto: 'Ventas Efectivo Global', Valor: g.ventasEfectivoGlobal },
      { Concepto: 'Ventas Datáfono Global', Valor: g.ventasDatafonoGlobal },
      { Concepto: 'Ventas Transferencia Global', Valor: g.ventasTransferenciaGlobal },
      { Concepto: 'Ventas Crédito Global', Valor: g.ventasCreditoGlobal },
      { Concepto: 'Abonos Cartera Global', Valor: g.abonosCarteraGlobal },
      { Concepto: 'Bases Iniciales Global', Valor: g.baseInicialGlobal },
      { Concepto: 'Entradas F7 Global', Valor: g.entradasF7Global },
      { Concepto: 'Salidas F8 Global', Valor: g.salidasF8Global },
      { Concepto: 'Devoluciones Global', Valor: g.devolucionesGlobal },
      { Concepto: 'Propinas Global', Valor: g.propinasGlobal },
      { Concepto: 'Efectivo Esperado Global', Valor: g.efectivoEsperadoGlobal },
      { Concepto: 'Efectivo Declarado Global', Valor: g.efectivoDeclaradoGlobal },
      { Concepto: 'Diferencia Efectivo Global', Valor: g.diferenciaEfectivoGlobal },
      { Concepto: 'Datáfono Esperado Global', Valor: g.datafonoEsperadoGlobal },
      { Concepto: 'Datáfono Declarado Global', Valor: g.datafonoDeclaradoGlobal },
      { Concepto: 'Diferencia Datáfono Global', Valor: g.diferenciaDatafonoGlobal },
      { Concepto: 'Transferencia Esperada Global', Valor: g.transferenciaEsperadaGlobal },
      { Concepto: 'Transferencia Declarada Global', Valor: g.transferenciaDeclaradaGlobal },
      { Concepto: 'Diferencia Transferencia Global', Valor: g.diferenciaTransferenciaGlobal },
      { Concepto: 'DIFERENCIA NETA CONSOLIDADA', Valor: g.diferenciaNetaGlobal },
      { Concepto: 'DIAN Base Gravable 8%', Valor: d.baseGravable8 },
      { Concepto: 'DIAN Impoconsumo 8%', Valor: d.impoconsumo8 },
      { Concepto: 'DIAN Excluido 0%', Valor: d.excluido0 },
    ]);
    XLSX.utils.book_append_sheet(wb, wsResumen, 'Consolidado Z General');

    if (sesionesOrdenadas.length > 0) {
      const wsCajas = XLSX.utils.json_to_sheet(
        sesionesOrdenadas.map((s) => {
          const aq = computeChannelArqueoSummary({
            estadoSesion: s.estado,
            baseInicial: Number(s.efectivo_inicial ?? s.base_inicial ?? 0),
            ventasEfectivo: Number(s.ventas_efectivo || 0),
            ventasDatafono: Number(s.ventas_datafono || 0),
            ventasTransferencia: Number(s.ventas_transferencia || 0),
            ventasCredito: Number(s.ventas_credito || 0),
            abonosEfectivo: Number(s.abonos_efectivo || 0),
            abonosDatafono: Number(s.abonos_datafono || 0),
            abonosTransferencia: Number(s.abonos_transferencia || 0),
            entradasEfectivoF7: Number(s.entradas_efectivo || 0),
            salidasEfectivoF8: Number(s.total_salidas_calc ?? s.total_salidas ?? 0),
            devolucionesEfectivo: Number(s.devoluciones_efectivo || 0),
            totalPropinas: Number(s.total_propinas || 0),
            efectivoDeclarado: s.efectivo_cierre !== undefined && s.efectivo_cierre !== null ? Number(s.efectivo_cierre) : null,
            datafonoDeclarado: s.valor_datafonos !== undefined && s.valor_datafonos !== null ? Number(s.valor_datafonos) : null,
            transferenciaDeclarada: s.valor_otros_medios !== undefined && s.valor_otros_medios !== null ? Number(s.valor_otros_medios) : null,
          });
          return {
            Caja: s.caja_nombre,
            Turno: s.numero_turno,
            Cajero: s.cajero_nombre,
            Estado: s.estado,
            Base: aq.baseInicial,
            TotalVendido: aq.totalVendido,
            EfectivoEsperado: aq.efectivo.esperado,
            EfectivoDeclarado: aq.efectivo.declarado,
            DiferenciaEfectivo: aq.efectivo.diferencia,
            DatafonoEsperado: aq.datafono.esperado,
            DatafonoDeclarado: aq.datafono.declarado,
            DiferenciaDatafono: aq.datafono.diferencia,
            TransferenciaEsperada: aq.transferencia.esperado,
            TransferenciaDeclarada: aq.transferencia.declarado,
            DiferenciaTransferencia: aq.transferencia.diferencia,
            DiferenciaTotal: aq.totalDiferencia,
            Observaciones: s.observaciones || '',
          };
        })
      );
      XLSX.utils.book_append_sheet(wb, wsCajas, 'Cierres Por Caja');
    }

    XLSX.writeFile(wb, `Cierre_Z_General_${dailyZStatus.fecha}.xlsx`);
  };

  const handleOpenConfirmSeal = () => {
    if (!blindValidation.valid || !domicilioCutGuard.allowed || busyAction) return;
    setShowConfirmSealModal(true);
  };

  const handleConfirmAndSealCierre = async () => {
    if (
      !blindValidation.valid ||
      blindValidation.efectivo === null ||
      blindValidation.datafono === null ||
      blindValidation.transferencia === null ||
      !domicilioCutGuard.allowed
    ) {
      return;
    }
    setShowConfirmSealModal(false);
    const tipo = modoCorte === 'DIA_Z' ? 'CIERRE_TOTAL_CAJA' : 'CIERRE_PARCIAL_TURNO';
    const res = await onExecuteCierre(
      tipo,
      blindValidation.efectivo,
      obsCierre,
      blindValidation.datafono,
      blindValidation.transferencia
    );
    if (res) setUltimoCierreResumen(res);
  };

  const handleVerifyEyeAdmin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cred = eyeCredential.trim();
    if (!cred) {
      setEyeError('Ingresa la contraseña o PIN de administrador.');
      return;
    }
    setEyeVerifying(true);
    setEyeError(null);
    try {
      const res = await verifyAdminSettingsAccess(cred, {
        username: eyeUsername.trim() || undefined,
        operarios,
        lanHost: effectiveLanHost,
      });
      if (!res.ok) {
        setEyeError(
          res.code !== 'OK'
            ? ADMIN_SETTINGS_ERROR_MESSAGES[res.code] || 'No se pudo validar la autorización.'
            : 'No se pudo validar la autorización.'
        );
        return;
      }
      // Revela cifras esperadas SIN alterar los 3 campos de conteo
      setIsSupervisorUnlocked(true);
      setShowEyeAuthModal(false);
      setEyeCredential('');
      setEyeUsername('');
      setEyeShowSecret(false);
      setEyeError(null);
    } catch {
      setEyeError('Error validando credenciales de supervisor.');
    } finally {
      setEyeVerifying(false);
    }
  };

  const formatSignedCOP = (amount: number): string => {
    const n = Math.round(Number(amount || 0));
    const abs = Math.abs(n).toLocaleString('es-CO');
    if (n > 0) return `+$${abs}`;
    if (n < 0) return `-$${abs}`;
    return '$0';
  };

  const flujoTurnoSaneado = useMemo(
    () =>
      sanitizeFlujoEfectivoTurno({
        rows: flujoEfectivoDetallado as ScopedFlujoEfectivoRow[],
        activeSesionId: sesionActiva ? sesionActiva.id : null,
        baseInicial: sesionActiva
          ? Number(sesionActiva.base_inicial ?? sesionActiva.efectivo_inicial ?? 0)
          : undefined,
        cajaNombre,
        horaApertura: sesionActiva?.hora_apertura ?? null,
      }),
    [flujoEfectivoDetallado, sesionActiva, cajaNombre]
  );

  return (
    <div className="flex-1 min-h-0 p-2.5 sm:p-4 overflow-y-auto bg-zinc-100 space-y-4 safe-area-pb">
      {/* Cabecera y Navegación de Vistas */}
      {readOnlyDailyClosedMode ? (
        <div className="flex items-center justify-between flex-wrap gap-2 bg-white border border-zinc-200 rounded-lg p-3.5">
          <div className="flex items-center gap-3 flex-wrap">
            {onBackFromDailyClosed && (
              <button
                type="button"
                onClick={onBackFromDailyClosed}
                className="px-2.5 py-1.5 rounded-md border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver
              </button>
            )}
            <div>
              <h2 className="text-base font-bold text-zinc-950 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Cierre Z General — Jornada Cerrada ({dailyZStatus.fecha})
              </h2>
              <p className="text-xs text-zinc-500">
                Modo solo lectura · 2. Cierres de Cajas y Consolidado Día ({sesionesOrdenadas.length})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handlePrintDailyZInternal()}
              disabled={printingDailyZLocal}
              className="px-3.5 py-2 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingDailyZLocal ? 'Imprimiendo...' : 'Imprimir Cierre Z General del Día'}
            </button>
            <button
              type="button"
              onClick={handleExportConsolidatedExcel}
              className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Exportar Consolidado (.xlsx)
            </button>
            {onLogoutFromDailyClosed && (
              <button
                type="button"
                onClick={onLogoutFromDailyClosed}
                className="px-3.5 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Cerrar Sesión
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-bold text-zinc-950">
                Corte y Cuadre de Caja — {cajaNombre}
              </h2>
              <p className="text-xs text-zinc-500">
                Turno #{sesionActiva?.numero_turno || 1} • Cajero: {sesionActiva?.cajero_nombre || cajeroNombre}
                {sesionActiva?.hora_apertura ? ` • Apertura: ${formatColombiaTime(sesionActiva.hora_apertura)}` : ''}
              </p>
            </div>
            {canShowConsolidatedTab && (
              <div className="flex bg-white border border-zinc-300 rounded-md p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setVistaTab('MI_TURNO')}
                  className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${
                    vistaTab === 'MI_TURNO' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  1. Cuadre de Mi Turno Actual
                </button>
                <button
                  type="button"
                  onClick={() => setVistaTab('CONSOLIDADO_CAJAS')}
                  className={`px-3 py-1.5 rounded font-semibold cursor-pointer flex items-center gap-1.5 ${
                    vistaTab === 'CONSOLIDADO_CAJAS' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  2. Cierres de Cajas y Consolidado Día ({sesionesOrdenadas.length})
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handleManualOpenDrawer()}
              className="px-3.5 py-2 rounded-md bg-amber-500 hover:bg-amber-400 border border-amber-600 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5 text-zinc-950" />
              <span>Abrir Caja Registradora</span>
              <span className="eliana-kbd px-1 py-0.5 bg-white/70 border border-amber-700/30 text-[10px] font-mono">
                F10
              </span>
            </button>

            {isShiftOpen && !isSupervisorUnlocked && (
              <button
                type="button"
                onClick={() => {
                  setEyeError(null);
                  setEyeCredential('');
                  setEyeUsername('');
                  setEyeShowSecret(false);
                  setShowEyeAuthModal(true);
                }}
                className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-zinc-700" />
                Ver cifras esperadas / Modo Supervisor
              </button>
            )}

            {isSupervisorUnlocked && (
              <button
                type="button"
                onClick={() => setIsSupervisorUnlocked(false)}
                className="px-3.5 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                Ocultar cifras (Volver a modo ciego)
              </button>
            )}

            {!isBlindMode && (
              <>
                <button
                  type="button"
                  onClick={handleImprimirCorte}
                  className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-zinc-600" />
                  Imprimir Corte
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-600" />
                  Exportar Corte (.xlsx)
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {!readOnlyDailyClosedMode && vistaTab === 'MI_TURNO' && isBlindMode ? (
        /* MODO CIEGO POR DEFECTO — Cero cifras esperadas en el DOM */
        <div className="max-w-xl mx-auto w-full py-2 sm:py-4">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-xs p-4 sm:p-6 space-y-4">
            <div className="flex items-start gap-2.5 pb-3 border-b border-zinc-200">
              <div className="p-2 rounded-lg bg-zinc-900 text-white shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-zinc-950">
                  Declaración de Arqueo Ciego
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Cuenta y registra físicamente los valores de cada medio de pago. Los montos esperados permanecen ocultos hasta sellar el cierre.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-zinc-800 block">
                Selecciona el Tipo de Cierre para {cajaNombre}
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setModoCorte('CAJERO_X')}
                  className={`p-2.5 rounded-md border text-left cursor-pointer ${
                    modoCorte === 'CAJERO_X'
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-300 hover:border-zinc-400'
                  }`}
                >
                  <div className="font-bold">Entrega de Turno (X)</div>
                  <div className={`text-[10px] mt-0.5 ${modoCorte === 'CAJERO_X' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                    Relevo de cajero; permite abrir otro turno hoy.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setModoCorte('DIA_Z')}
                  className={`p-2.5 rounded-md border text-left cursor-pointer ${
                    modoCorte === 'DIA_Z'
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-300 hover:border-zinc-400'
                  }`}
                >
                  <div className="font-bold">Cierre Final Día (Z)</div>
                  <div className={`text-[10px] mt-0.5 ${modoCorte === 'DIA_Z' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                    Cierra definitivamente esta caja por hoy.
                  </div>
                </button>
              </div>
            </div>

            {domiciliosPorCobrar.length > 0 && (
              <div
                className={`p-3 rounded-lg border text-xs space-y-2 ${
                  modoCorte === 'DIA_Z'
                    ? 'bg-red-50 border-red-300 text-red-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      modoCorte === 'DIA_Z' ? 'text-red-600' : 'text-amber-600'
                    }`}
                  />
                  <div className="space-y-0.5">
                    <div className="font-bold">
                      {domiciliosPorCobrar.length} domicilio(s) contraentrega por cobrar
                    </div>
                    <p className="text-[11px] leading-snug">
                      {modoCorte === 'DIA_Z'
                        ? 'Corte Z bloqueado: debes liquidar o anular cada domicilio pendiente (EN_DOMICILIO_POR_COBRAR) antes del cierre definitivo.'
                        : 'Estas órdenes seguirán abiertas y se traspasarán al siguiente turno al confirmar.'}
                    </p>
                  </div>
                </div>
                {modoCorte === 'CAJERO_X' && (
                  <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer select-none pt-1 border-t border-amber-200/80">
                    <input
                      type="checkbox"
                      checked={confirmadoDomiciliosX}
                      onChange={(e) => setConfirmadoDomiciliosX(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    Confirmo entregar el turno con {domiciliosPorCobrar.length} domicilio(s) contraentrega pendientes.
                  </label>
                )}
              </div>
            )}

            {modoCorte === 'DIA_Z' && mesasAbiertasCount > 0 && (
              <div className="p-2 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[11px] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  Hay <b>{mesasAbiertasCount}</b> mesa(s) abierta(s) en el salón. Verifica si deben cobrarse antes del Corte Z.
                </span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-zinc-700 block mb-1">
                  Efectivo físico contado en cajón ($ COP) *
                </label>
                <CurrencyInput
                  value={efectivoRaw}
                  onValueChange={(_num, rawDigits) => setEfectivoRaw(rawDigits)}
                  placeholder="Ingresa el efectivo contado (ej. 0 o 850.000)"
                  aria-label="Efectivo físico contado en cajón"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold text-zinc-900 tabular-nums"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-zinc-700 block mb-1">
                    Vouchers Datáfono ($ COP) *
                  </label>
                  <CurrencyInput
                    value={datafonoRaw}
                    onValueChange={(_num, rawDigits) => setDatafonoRaw(rawDigits)}
                    placeholder="Ingresa el total (ej. 0)"
                    aria-label="Vouchers Datáfono"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold text-zinc-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-zinc-700 block mb-1">
                    Transferencias ($ COP) *
                  </label>
                  <CurrencyInput
                    value={transferenciaRaw}
                    onValueChange={(_num, rawDigits) => setTransferenciaRaw(rawDigits)}
                    placeholder="Ingresa el total (ej. 0)"
                    aria-label="Transferencias"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold text-zinc-900 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-zinc-700 block mb-1">
                Observaciones del turno
              </label>
              <textarea
                value={obsCierre}
                onChange={(e) => setObsCierre(e.target.value)}
                placeholder="Observaciones del turno (novedades, vales, billetes falsos, etc.)..."
                rows={2}
                className="w-full px-3 py-2 border border-zinc-300 rounded-md text-xs text-zinc-800"
              />
            </div>

            {!blindValidation.valid && (
              <p className="text-[11px] text-zinc-500">
                Debes ingresar explícitamente los 3 valores (escribe <b>0</b> si no hubo movimientos en un canal).
              </p>
            )}

            <button
              type="button"
              onClick={handleOpenConfirmSeal}
              disabled={busyAction || !blindValidation.valid || !domicilioCutGuard.allowed}
              className="w-full py-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white font-bold text-xs cursor-pointer"
            >
              {modoCorte === 'DIA_Z'
                ? 'Ejecutar Cierre Final Día (Z)'
                : 'Ejecutar Entrega de Turno (X)'}
            </button>
          </div>
        </div>
      ) : !readOnlyDailyClosedMode && vistaTab === 'MI_TURNO' ? (
        <>
          {/* Franja Superior: 4 KPIs Operativos de Alto Contraste */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
            <div className="p-3.5 rounded-lg bg-zinc-900 text-white border border-zinc-900">
              <div className="text-[11px] uppercase tracking-wider text-zinc-300 font-semibold">
                Total Vendido Turno
              </div>
              <div className="text-xl font-extrabold mt-0.5">{formatMoney(totalVendidoTurno)}</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">{resumenDia.cantidadFacturas || 0} facturas</div>
            </div>
            <div className="p-3.5 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                Efectivo Esperado en Cajón
              </div>
              <div className="text-xl font-extrabold text-zinc-950 mt-0.5">{formatMoney(efectivoEsperado)}</div>
              <div className="text-[11px] text-zinc-500 mt-0.5">Base {formatMoney(baseInicial)} · Efec. {formatMoney(resumenDia.totalEfectivo)}</div>
            </div>
            <div className="p-3.5 rounded-lg bg-sky-50/70 border border-sky-200">
              <div className="text-[11px] uppercase tracking-wider text-sky-900 font-semibold">
                Medios Electrónicos Esperados
              </div>
              <div className="text-xl font-extrabold text-sky-950 mt-0.5">{formatMoney(mediosElectronicosEsperados)}</div>
              <div className="text-[11px] text-sky-800 mt-0.5">
                Dat: {formatMoney(datafonoEsperado)} · Transf: {formatMoney(transferenciaEsperada)}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                Crédito / Recaudo Cartera
              </div>
              <div className="text-xl font-extrabold text-zinc-950 mt-0.5">{formatMoney(totalCreditoTurno)}</div>
              <div className="text-[11px] text-zinc-500 mt-0.5">
                Abonos recibidos: {formatMoney(totalAbonosCarteraTurno)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* COLUMNA 1: Flujo de Efectivo del Cajón y Formulario Único de Cierre */}
            <div className="bg-white rounded-lg border border-zinc-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-zinc-900">1. Conciliación del Cajón y Arqueo</h3>
              <div className="space-y-1.5 text-xs tabular-nums">
                {[
                  { label: 'Fondo / Base Inicial del Turno', val: baseInicial },
                  { label: '+ Ventas en Efectivo (Turno)', val: resumenDia.totalEfectivo },
                  { label: '+ Abonos de Crédito en Efectivo', val: abonosEfectivoHoy },
                  { label: '+ Entradas de Efectivo (F7)', val: entradasEfectivoHoy },
                  { label: '− Salidas / Gastos de Caja (F8)', val: -salidasDiaCaja },
                  { label: '− Devoluciones en Efectivo', val: -devolucionesEfectivoHoy },
                ].map((row) => (
                  <div key={row.label} className="flex justify-between py-1 border-b border-zinc-100">
                    <span className="text-zinc-600">{row.label}</span>
                    <span className={`font-semibold ${row.val < 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                      {formatMoney(row.val)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between pt-2 text-sm font-bold text-zinc-950">
                  <span>Efectivo Esperado en Cajón</span>
                  <span>{formatMoney(efectivoEsperado)}</span>
                </div>
                <div className="mt-2 p-2.5 rounded-md bg-sky-50 border border-sky-200 space-y-2 text-[11px]">
                  <div className="font-bold text-sky-900 uppercase tracking-wide text-[10px]">
                    ARQUEO MEDIOS ELECTRÓNICOS
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="p-2 rounded bg-white border border-sky-200 space-y-1">
                      <div className="font-bold text-sky-950 text-[11px]">Datáfono</div>
                      <div className="flex justify-between text-zinc-600">
                        <span>Ventas</span>
                        <span className="font-semibold text-zinc-900">{formatMoney(resumenDia.totalDatafono)}</span>
                      </div>
                      <div className="flex justify-between text-zinc-600">
                        <span>Abonos</span>
                        <span className="font-semibold text-zinc-900">{formatMoney(abonosDatafonoHoy)}</span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-sky-100 font-bold text-sky-950">
                        <span>Total Esperado</span>
                        <span>{formatMoney(datafonoEsperado)}</span>
                      </div>
                    </div>
                    <div className="p-2 rounded bg-white border border-sky-200 space-y-1">
                      <div className="font-bold text-sky-950 text-[11px]">Transferencia</div>
                      <div className="flex justify-between text-zinc-600">
                        <span>Ventas</span>
                        <span className="font-semibold text-zinc-900">{formatMoney(resumenDia.totalTransferencia)}</span>
                      </div>
                      <div className="flex justify-between text-zinc-600">
                        <span>Abonos</span>
                        <span className="font-semibold text-zinc-900">{formatMoney(abonosTransferenciaHoy)}</span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-sky-100 font-bold text-sky-950">
                        <span>Total Esperado</span>
                        <span>{formatMoney(transferenciaEsperada)}</span>
                      </div>
                    </div>
                  </div>
                </div>
                {efectivoEsperadoRaw < 0 && (
                  <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                    Nota: las salidas/devoluciones superaron el efectivo ingresado ({formatMoney(efectivoEsperadoRaw)}).
                  </div>
                )}
              </div>

              {/* Selector explícito de Tipo de Cierre (X vs Z) */}
              <div className="space-y-2 pt-2 border-t border-zinc-200">
                <label className="text-xs font-bold text-zinc-800 block">
                  Selecciona el Tipo de Cierre para {cajaNombre}
                </label>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setModoCorte('CAJERO_X')}
                    className={`p-2.5 rounded-md border text-left cursor-pointer ${
                      modoCorte === 'CAJERO_X'
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="font-bold">Entrega de Turno (X)</div>
                    <div className={`text-[10px] mt-0.5 ${modoCorte === 'CAJERO_X' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      Relevo de cajero; permite abrir otro turno hoy.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModoCorte('DIA_Z')}
                    className={`p-2.5 rounded-md border text-left cursor-pointer ${
                      modoCorte === 'DIA_Z'
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="font-bold">Cierre Final Día (Z)</div>
                    <div className={`text-[10px] mt-0.5 ${modoCorte === 'DIA_Z' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      Cierra definitivamente esta caja por hoy.
                    </div>
                  </button>
                </div>

                {domiciliosPorCobrar.length > 0 && (
                  <div
                    className={`p-3 rounded-lg border text-xs space-y-2 ${
                      modoCorte === 'DIA_Z'
                        ? 'bg-red-50 border-red-300 text-red-950'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          modoCorte === 'DIA_Z' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <div className="space-y-0.5">
                        <div className="font-bold">
                          {domiciliosPorCobrar.length} domicilio(s) contraentrega por cobrar ·{' '}
                          <span className="tabular-nums">{formatMoney(totalDomiciliosPorCobrar)}</span>
                        </div>
                        <p className="text-[11px] leading-snug">
                          {modoCorte === 'DIA_Z'
                            ? 'Corte Z bloqueado: debes liquidar o anular cada domicilio en EN_DOMICILIO_POR_COBRAR antes del cierre definitivo.'
                            : 'Estas órdenes seguirán abiertas y se traspasarán al siguiente turno al confirmar.'}
                        </p>
                      </div>
                    </div>
                    {modoCorte === 'CAJERO_X' && (
                      <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer select-none pt-1 border-t border-amber-200/80">
                        <input
                          type="checkbox"
                          checked={confirmadoDomiciliosX}
                          onChange={(e) => setConfirmadoDomiciliosX(e.target.checked)}
                          className="rounded border-amber-400"
                        />
                        Confirmo entregar el turno con {domiciliosPorCobrar.length} domicilio(s) contraentrega pendientes.
                      </label>
                    )}
                  </div>
                )}

                {modoCorte === 'DIA_Z' && mesasAbiertasCount > 0 && (
                  <div className="p-2 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[11px] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Hay <b>{mesasAbiertasCount}</b> mesa(s) abierta(s) en el salón. Verifica si deben cobrarse antes del Corte Z.
                    </span>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-semibold text-zinc-700">
                      Efectivo físico contado en cajón ($ COP) *
                    </label>
                  </div>
                  <CurrencyInput
                    value={efectivoRaw}
                    onValueChange={(_num, rawDigits) => setEfectivoRaw(rawDigits)}
                    placeholder="Ej. 850.000"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold text-zinc-900 tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-600 block mb-1">
                      Vouchers Datáfono ($) *
                    </label>
                    <CurrencyInput
                      value={datafonoRaw}
                      onValueChange={(_num, rawDigits) => setDatafonoRaw(rawDigits)}
                      placeholder="Ej. 0"
                      className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs font-bold text-zinc-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-600 block mb-1">
                      Transferencias ($) *
                    </label>
                    <CurrencyInput
                      value={transferenciaRaw}
                      onValueChange={(_num, rawDigits) => setTransferenciaRaw(rawDigits)}
                      placeholder="Ej. 0"
                      className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs font-bold text-zinc-900 tabular-nums"
                    />
                  </div>
                </div>

                <textarea
                  value={obsCierre}
                  onChange={(e) => setObsCierre(e.target.value)}
                  placeholder="Observaciones del turno (novedades, vales, billetes falsos, etc.)..."
                  rows={2}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-md text-xs text-zinc-800"
                />

                <button
                  type="button"
                  onClick={handleOpenConfirmSeal}
                  disabled={busyAction || !blindValidation.valid || !domicilioCutGuard.allowed}
                  className="w-full py-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white font-bold text-xs cursor-pointer"
                >
                  {modoCorte === 'DIA_Z'
                    ? 'Ejecutar Cierre Final de Caja (Z)'
                    : 'Ejecutar Entrega de Turno (X)'}
                </button>
              </div>

              {ultimoCierreResumen && (
                <div className="p-3 rounded-md border border-zinc-300 bg-zinc-50 text-xs space-y-1 tabular-nums">
                  <div className="font-bold text-zinc-950">Corte {ultimoCierreResumen.tipoCierre} Registrado</div>
                  <div>Esperado: {formatMoney(ultimoCierreResumen.efectivoEsperado)}</div>
                  <div>Contado: {formatMoney(ultimoCierreResumen.efectivoContado)}</div>
                  <div
                    className={`font-bold ${
                      ultimoCierreResumen.diferenciaEfectivo === 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    Diferencia: {formatMoney(ultimoCierreResumen.diferenciaEfectivo)}
                  </div>
                </div>
              )}
            </div>

            {/* COLUMNA 2: Medios de Pago e Impuestos del Turno */}
            <div className="bg-white rounded-lg border border-zinc-200 p-4 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 mb-2">2. Totalizado por Medio de Pago (Turno)</h3>
                <div className="border border-zinc-200 rounded-md overflow-hidden text-xs tabular-nums">
                  <table className="w-full text-left">
                    <tbody className="divide-y divide-zinc-100">
                      <tr>
                        <td className="py-2 px-2.5 text-zinc-700">Efectivo</td>
                        <td className="py-2 px-2.5 text-right font-bold text-zinc-900">{formatMoney(resumenDia.totalEfectivo)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-2.5 text-zinc-700">Datáfono / Tarjeta</td>
                        <td className="py-2 px-2.5 text-right font-bold text-zinc-900">{formatMoney(resumenDia.totalDatafono)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-2.5 text-zinc-700">Transferencias / Nequi / Daviplata</td>
                        <td className="py-2 px-2.5 text-right font-bold text-zinc-900">{formatMoney(resumenDia.totalTransferencia)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-2.5 text-zinc-700">Crédito / Cartera</td>
                        <td className="py-2 px-2.5 text-right font-bold text-zinc-900">{formatMoney(totalCreditoTurno)}</td>
                      </tr>
                      <tr className="bg-zinc-900 text-white font-bold">
                        <td className="py-2 px-2.5">TOTAL VENDIDO EN EL TURNO</td>
                        <td className="py-2 px-2.5 text-right">{formatMoney(totalVendidoTurno)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="p-3 rounded-md bg-zinc-50 border border-zinc-200 space-y-1.5 text-xs tabular-nums">
                <div className="font-bold text-zinc-900">
                  Desglose Fiscal DIAN (Impoconsumo 8% · Form. 310)
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Base Gravable (8%):</span>
                  <span className="font-semibold text-zinc-900">{formatMoney(fiscalCorte.baseGravable8)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Impoconsumo (8%):</span>
                  <span className="font-bold text-amber-800">{formatMoney(fiscalCorte.impoconsumo8)}</span>
                </div>
                {fiscalCorte.excluido0 > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-600">Excluidos Art. 512-9 (0%):</span>
                    <span className="font-semibold text-zinc-900">{formatMoney(fiscalCorte.excluido0)}</span>
                  </div>
                )}
                {fiscalCorte.propina0 > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-600">Servicio Voluntario / Propinas (0% Imp.):</span>
                    <span className="font-semibold text-emerald-700">{formatMoney(fiscalCorte.propina0)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-1 border-t border-zinc-200 font-bold text-zinc-950">
                  <span>Total Ventas Gravadas + Excluidas:</span>
                  <span>{formatMoney(fiscalCorte.baseGravable8 + fiscalCorte.impoconsumo8 + fiscalCorte.excluido0)}</span>
                </div>
              </div>

              {propinasResumen.total > 0 && (
                <div className="p-3 rounded-md bg-emerald-50/70 border border-emerald-200 space-y-2 text-xs tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-emerald-950">
                      Servicio Voluntario / Propinas (0% Imp.)
                    </div>
                    <div className="font-extrabold text-emerald-800">
                      {formatMoney(propinasResumen.total)}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="px-2 py-1.5 rounded bg-white border border-emerald-200">
                      <div className="text-zinc-500">Efectivo (en cajón)</div>
                      <div className="font-bold text-zinc-900">{formatMoney(propinasResumen.efectivo)}</div>
                    </div>
                    <div className="px-2 py-1.5 rounded bg-white border border-emerald-200">
                      <div className="text-zinc-500">Electrónico (Dat./Transf.)</div>
                      <div className="font-bold text-zinc-900">{formatMoney(propinasResumen.electronico)}</div>
                    </div>
                  </div>
                  <p className="text-[10px] text-emerald-900/80 leading-snug">
                    La porción en efectivo está incluida físicamente en el efectivo esperado del cajón. No infla ventas_diarias ni genera impoconsumo.
                  </p>
                  {propinasResumen.porMesero.length > 0 && (
                    <div className="border border-emerald-200 rounded bg-white overflow-hidden">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-emerald-100/70 text-emerald-950 font-semibold">
                          <tr>
                            <th className="py-1 px-2">Mesero</th>
                            <th className="py-1 px-1.5 text-right">Efec.</th>
                            <th className="py-1 px-1.5 text-right">Elec.</th>
                            <th className="py-1 px-2 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-100">
                          {propinasResumen.porMesero.map((row) => (
                            <tr key={row.mesero}>
                              <td className="py-1 px-2 font-semibold text-zinc-900 truncate max-w-[110px]">
                                {row.mesero}
                              </td>
                              <td className="py-1 px-1.5 text-right text-zinc-600">{formatMoney(row.efectivo)}</td>
                              <td className="py-1 px-1.5 text-right text-zinc-600">{formatMoney(row.electronico)}</td>
                              <td className="py-1 px-2 text-right font-bold text-emerald-800">{formatMoney(row.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {consumosInternosHoy.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-zinc-800">
                    Consumos Internos del Turno (Sin cobro en caja)
                  </div>
                  <div className="max-h-32 overflow-y-auto border border-zinc-200 rounded-md divide-y divide-zinc-100 text-xs tabular-nums">
                    {consumosInternosHoy.map((c) => (
                      <div key={c.id} className="px-2.5 py-1.5 flex justify-between">
                        <div>
                          <span className="font-semibold text-zinc-900">{c.cliente_nombre}</span>
                          <span className="text-zinc-500 ml-1.5">({c.consecutivo})</span>
                        </div>
                        <span className="font-bold text-zinc-700">{formatMoney(c.gran_total)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(propinasResumen.total === 0 || consumosInternosHoy.length === 0) && (
                <div className="px-2.5 py-1.5 rounded bg-zinc-50 border border-zinc-200 text-[11px] text-zinc-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {propinasResumen.total === 0 && <span>Propinas: {formatMoney(0)}</span>}
                  {propinasResumen.total === 0 && consumosInternosHoy.length === 0 && <span>·</span>}
                  {consumosInternosHoy.length === 0 && <span>Consumos Internos: {formatMoney(0)}</span>}
                </div>
              )}
            </div>

            {/* COLUMNA 3: Bitácora Cronológica del Turno + Eventos Operativos */}
            <div className="bg-white rounded-lg border border-zinc-200 p-4 flex flex-col max-h-[640px] space-y-3">
              <h3 className="text-sm font-bold text-zinc-900">
                3. Bitácora Cronológica del Turno ({flujoTurnoSaneado.length})
              </h3>
              <div className="flex-1 overflow-y-auto border border-zinc-200 rounded-md divide-y divide-zinc-100 text-xs tabular-nums">
                {flujoTurnoSaneado.length === 0 ? (
                  <div className="py-8 text-center text-zinc-400">Sin movimientos de efectivo en este turno.</div>
                ) : (
                  flujoTurnoSaneado.map((row, idx) => (
                    <div key={idx} className="px-2.5 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-900 truncate">{row.movimiento}</div>
                        <div className="text-[10px] text-zinc-500">{row.hora}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`font-bold ${row.monto >= 0 ? 'text-zinc-900' : 'text-red-700'}`}>
                          {row.monto >= 0 ? '+' : ''}
                          {formatMoney(row.monto)}
                        </div>
                        <div className="text-[10px] text-zinc-500">Saldo: {formatMoney(row.efectivo_en_caja)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {anulacionesPendientesRevision.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-amber-950 font-bold text-xs">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Anulaciones de Comanda del Turno (PENDIENTE_REVISION_ADMIN) — {anulacionesPendientesRevision.length}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-extrabold text-rose-700 tabular-nums">
                      {formatMoney(totalAnulacionesPendientesValor)}
                    </span>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5">
                    {anulacionesPendientesRevision.map((ev) => (
                      <div key={ev.id} className="p-2 rounded bg-white border border-amber-200 text-[11px] flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-zinc-900">
                            {(ev.hora || formatColombiaTime(ev.created_at))} · {ev.orden_consecutivo || 'Ticket'}
                            {ev.mesa_numero ? ` · Mesa ${ev.mesa_numero}` : ''} · {ev.usuario_cajero || 'Cajero'}
                          </div>
                          <div className="text-zinc-700 truncate">
                            {ev.items_anulados || ev.descripcion}
                          </div>
                          <div className="text-amber-900 font-semibold">
                            Motivo: {ev.motivo_codigo ? `${getMotivoLabelAnulacion(ev.motivo_codigo)} (${ev.motivo_codigo})` : (ev.motivo || 'Sin especificar')}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono font-bold text-rose-700 tabular-nums">
                          {formatMoney(ev.valor_afectado || 0)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {eventosTurno.length > 0 && (
                <div className="pt-2 border-t border-zinc-200">
                  <div className="text-xs font-bold text-zinc-800 mb-1.5">
                    Eventos Operativos ({eventosTurno.length})
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {eventosTurno.slice(0, 12).map((ev) => (
                      <div key={ev.id} className="p-2 rounded bg-zinc-50 border border-zinc-200 text-[11px]">
                        <div className="font-semibold text-zinc-800">{ev.tipo_alerta.replace(/_/g, ' ')}</div>
                        <div className="text-zinc-600">{ev.descripcion}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* VISTA 2: Supervisión de Cierres de Cajas (Auxiliar + Principal) y Consolidado Global */
        <div className="space-y-4">
          {dailyZStatus.isZGeneralReady ? (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-300 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-emerald-950 text-xs sm:text-sm font-extrabold">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Jornada Lista — Todas las cajas cerraron Z</span>
              </div>
              <span className="text-[11px] font-semibold text-emerald-800">
                {dailyZStatus.closedZBoxesCount} caja(s) con Cierre Z definitivo
              </span>
            </div>
          ) : (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-amber-950 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-extrabold">
                  Consolidado Parcial en Curso — Faltan {dailyZStatus.pendingZBoxNames.length} caja(s) por Cierre Z
                </div>
                {dailyZStatus.pendingZBoxNames.length > 0 && (
                  <div className="text-[11px] mt-0.5">
                    Cajas pendientes: <b>{dailyZStatus.pendingZBoxNames.join(', ')}</b>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 tabular-nums">
            <div className="col-span-2 sm:col-span-2 lg:col-span-1 p-3 rounded-lg bg-zinc-900 text-white">
              <div className="text-[11px] uppercase tracking-wider text-zinc-300 font-semibold">
                Total Restaurante Hoy
              </div>
              <div className="text-lg font-extrabold mt-0.5">{formatMoney(consolidadoDia.totalVendido)}</div>
              <div className="text-[10px] text-zinc-400">{consolidadoDia.cantidadFacturas} facturas totales</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Efectivo Global</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(consolidadoDia.totalEfectivo)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Datáfonos Global</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(consolidadoDia.totalDatafono)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Transferencias Global</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(consolidadoDia.totalTransferencia)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Salidas F8 Global</div>
              <div className="text-sm font-bold text-red-700 mt-0.5">{formatMoney(consolidadoDia.totalSalidas)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Propinas Global</div>
              <div className="text-sm font-bold text-emerald-700 mt-0.5">{formatMoney(consolidadoDia.totalPropinas)}</div>
            </div>
          </div>

          <div className="bg-white rounded-lg border border-zinc-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900">
                Estado y Cierres de Todas las Cajas Hoy (Principal y Auxiliar)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Supervisión en vivo desde Caja Principal
              </span>
            </div>

            {sesionesOrdenadas.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-400">No hay turnos registrados hoy.</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 tabular-nums">
                {sesionesOrdenadas.map((s) => {
                  const isClosed = s.estado !== 'ABIERTA';
                  const arqueoCard = computeChannelArqueoSummary({
                    estadoSesion: s.estado,
                    baseInicial: Number(s.efectivo_inicial ?? s.base_inicial ?? 0),
                    ventasEfectivo: Number(s.ventas_efectivo || 0),
                    ventasDatafono: Number(s.ventas_datafono || 0),
                    ventasTransferencia: Number(s.ventas_transferencia || 0),
                    ventasCredito: Number(s.ventas_credito || 0),
                    abonosEfectivo: Number(s.abonos_efectivo || 0),
                    abonosDatafono: Number(s.abonos_datafono || 0),
                    abonosTransferencia: Number(s.abonos_transferencia || 0),
                    entradasEfectivoF7: Number(s.entradas_efectivo || 0),
                    salidasEfectivoF8: Number(s.total_salidas_calc ?? s.total_salidas ?? 0),
                    devolucionesEfectivo: Number(s.devoluciones_efectivo || 0),
                    totalPropinas: Number(s.total_propinas || 0),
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
                  const diff = arqueoCard.efectivo.diferencia;
                  const salidasVal = Number(s.total_salidas_calc ?? s.total_salidas ?? 0);
                  return (
                    <div key={s.id} className="p-3.5 rounded-lg border border-zinc-300 bg-zinc-50 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between border-b border-zinc-200 pb-2">
                        <div>
                          <div className="font-extrabold text-sm text-zinc-950">
                            {s.caja_nombre} — Turno #{s.numero_turno}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            Cajero: <b>{s.cajero_nombre}</b>
                            {s.hora_apertura ? ` · Apertura ${formatColombiaTime(s.hora_apertura)}` : ''}
                            {s.hora_cierre ? ` · Cierre ${formatColombiaTime(s.hora_cierre)}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                            s.estado === 'ABIERTA'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : s.estado === 'CERRADA_TOTAL'
                                ? 'bg-zinc-900 text-white'
                                : 'bg-amber-100 text-amber-900 border border-amber-300'
                          }`}
                        >
                          {s.estado.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className="text-[10px] text-zinc-500">Base Inicial</div>
                          <div className="font-bold text-zinc-900">{formatMoney(Number(s.efectivo_inicial || 0))}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Total Vendido</div>
                          <div className="font-bold text-zinc-950">{formatMoney(Number(s.total_vendido || 0))}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Salidas F8</div>
                          <div className="font-bold text-red-700">{formatMoney(salidasVal)}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Efectivo Ventas</div>
                          <div className="font-semibold text-zinc-800">{formatMoney(Number(s.ventas_efectivo || 0))}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Datáfono</div>
                          <div className="font-semibold text-zinc-800">{formatMoney(Number(s.ventas_datafono || 0))}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Transferencias</div>
                          <div className="font-semibold text-zinc-800">{formatMoney(Number(s.ventas_transferencia || 0))}</div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-zinc-200 flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <span className="text-zinc-600">Esperado: </span>
                          <b className="text-zinc-950">{formatMoney(arqueoCard.efectivo.esperado)}</b>
                          {isClosed && (
                            <>
                              <span className="text-zinc-400 mx-1.5">|</span>
                              <span className="text-zinc-600">Contado: </span>
                              <b className="text-zinc-950">{formatMoney(arqueoCard.efectivo.declarado)}</b>
                            </>
                          )}
                        </div>
                        {isClosed ? (
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[11px] flex items-center gap-1 ${
                                diff === 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : diff > 0
                                    ? 'bg-sky-100 text-sky-900'
                                    : 'bg-red-100 text-red-800'
                              }`}
                            >
                              {diff === 0 && <CheckCircle2 className="w-3 h-3" />}
                              {diff === 0
                                ? 'Cuadre Exacto ($0)'
                                : diff > 0
                                  ? `Sobrante (${formatSignedCOP(diff)})`
                                  : `Faltante (${formatSignedCOP(diff)})`}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleImprimirSesionRemota(s)}
                              className="px-2.5 py-1 rounded bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3 h-3" />
                              Imprimir Copia
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-emerald-700 font-semibold">Turno en curso...</span>
                        )}
                      </div>

                      {s.observaciones && (
                        <div className="text-[11px] text-zinc-600 bg-white border border-zinc-200 px-2.5 py-1.5 rounded">
                          <b>Obs:</b> {s.observaciones}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Diálogo compacto de confirmación pre-sellado inmutable */}
      {showConfirmSealModal && blindValidation.valid && (
        <div
          className="fixed inset-0 z-[10060] bg-zinc-950/70 backdrop-blur-xs flex items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar sellado de cierre de caja"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-zinc-300 shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-zinc-900 text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="text-sm font-extrabold">
                Confirmar {modoCorte === 'DIA_Z' ? 'Cierre Final (Z)' : 'Entrega de Turno (X)'}
              </h3>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-zinc-700 leading-snug">
                Una vez confirmado, los valores declarados quedan sellados y no podrán modificarse.
              </p>
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200 tabular-nums">
                <div className="px-3 py-2 flex justify-between">
                  <span className="text-zinc-600 font-semibold">Efectivo físico contado:</span>
                  <span className="font-extrabold text-zinc-950">
                    ${formatMoney(blindValidation.efectivo)}
                  </span>
                </div>
                <div className="px-3 py-2 flex justify-between">
                  <span className="text-zinc-600 font-semibold">Vouchers Datáfono:</span>
                  <span className="font-extrabold text-zinc-950">
                    ${formatMoney(blindValidation.datafono)}
                  </span>
                </div>
                <div className="px-3 py-2 flex justify-between">
                  <span className="text-zinc-600 font-semibold">Transferencias:</span>
                  <span className="font-extrabold text-zinc-950">
                    ${formatMoney(blindValidation.transferencia)}
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowConfirmSealModal(false)}
                  className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-semibold cursor-pointer"
                >
                  Volver a revisar
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmAndSealCierre()}
                  disabled={busyAction}
                  className="px-3.5 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  Confirmar y Sellar Cierre
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Botón Ojo Admin — Desbloqueo efímero de cifras esperadas */}
      {showEyeAuthModal && (
        <div
          className="fixed inset-0 z-[10060] bg-zinc-950/70 backdrop-blur-xs flex items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-label="Autorización de supervisor para ver cifras esperadas"
        >
          <form
            onSubmit={handleVerifyEyeAdmin}
            className="w-full max-w-sm bg-white rounded-xl border border-zinc-300 shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-zinc-900 text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-sky-400 shrink-0" />
              <h3 className="text-sm font-extrabold">Autorización de Supervisor</h3>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-zinc-600 leading-snug">
                Ingresa credenciales de un Administrador o Gestor para mostrar las cifras esperadas temporalmente.
              </p>
              <div>
                <label className="font-semibold text-zinc-700 block mb-1">
                  Usuario Admin (opcional)
                </label>
                <input
                  type="text"
                  value={eyeUsername}
                  onChange={(e) => setEyeUsername(e.target.value)}
                  placeholder="Ej. admin o eliana"
                  autoComplete="off"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-md text-xs text-zinc-900"
                />
              </div>
              <div>
                <label className="font-semibold text-zinc-700 block mb-1">
                  Contraseña o PIN Admin *
                </label>
                <div className="relative">
                  <input
                    type={eyeShowSecret ? 'text' : 'password'}
                    value={eyeCredential}
                    onChange={(e) => setEyeCredential(e.target.value)}
                    placeholder="Contraseña o PIN"
                    autoFocus
                    className="w-full pl-3 pr-9 py-2 border border-zinc-300 rounded-md text-xs text-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={() => setEyeShowSecret((v) => !v)}
                    aria-label={eyeShowSecret ? 'Ocultar contraseña o PIN' : 'Mostrar contraseña o PIN'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-900 cursor-pointer p-1"
                  >
                    {eyeShowSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {eyeError && (
                <div className="p-2 rounded bg-red-50 border border-red-300 text-red-800 text-[11px] font-semibold">
                  {eyeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowEyeAuthModal(false);
                    setEyeCredential('');
                    setEyeUsername('');
                    setEyeError(null);
                  }}
                  className="px-3.5 py-2 rounded-md bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={eyeVerifying || !eyeCredential.trim()}
                  className="px-3.5 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  {eyeVerifying ? 'Validando...' : 'Desbloquear vista'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

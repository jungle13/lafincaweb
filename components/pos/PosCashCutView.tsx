'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, Printer, ShieldCheck, Unlock } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { formatColombiaTime, getColombiaDateStr } from '@/lib/dateUtils';
import type { ElianaPosConfig } from '@/lib/posConfig';
import { getMotivoLabelAnulacion } from '@/lib/posConfig';
import { openCashDrawer, printThermalTicket } from '@/lib/posHardwareBridge';
import { sortSesionesByActiveCaja } from '@/lib/posMultiTerminal';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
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
  onOpenDrawerForCount,
  onExecuteCierre,
}: PosCashCutViewProps) {
  const [vistaTab, setVistaTab] = useState<'MI_TURNO' | 'CONSOLIDADO_CAJAS'>('MI_TURNO');
  const [modoCorte, setModoCorte] = useState<'CAJERO_X' | 'DIA_Z'>('CAJERO_X');
  const [efectivoContado, setEfectivoContado] = useState<number>(0);
  const [efectivoTouched, setEfectivoTouched] = useState(false);
  const [datafonosContados, setDatafonosContados] = useState<number | null>(null);
  const [transfContadas, setTransfContadas] = useState<number | null>(null);
  const [obsCierre, setObsCierre] = useState('');
  const [confirmadoDomiciliosX, setConfirmadoDomiciliosX] = useState(false);
  const [ultimoCierreResumen, setUltimoCierreResumen] = useState<CierreResumen | null>(null);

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
    const tv = Number(s.total_vendido || 0);
    const b8 = Math.round(tv / 1.08);
    await printThermalTicket({
      titulo: `COPIA CIERRE ${s.tipo_cierre || 'X'} — ${s.caja_nombre}`,
      subtitulo: `Turno #${s.numero_turno} • ${s.estado}`,
      consecutivo: `COPIA-T${s.numero_turno}-${getColombiaDateStr()}`,
      fecha: s.hora_cierre ? formatColombiaTime(s.hora_cierre) : getColombiaDateStr(),
      caja: s.caja_nombre,
      cajero: s.cajero_nombre,
      canal: 'MOSTRADOR_LLEVAR',
      items: [
        { nombre: 'Base Inicial', cantidad: 1, precioUnitario: Number(s.efectivo_inicial || 0), subtotal: Number(s.efectivo_inicial || 0) },
        { nombre: 'Ventas Efectivo', cantidad: 1, precioUnitario: Number(s.ventas_efectivo || 0), subtotal: Number(s.ventas_efectivo || 0) },
        { nombre: 'Datáfono', cantidad: 1, precioUnitario: Number(s.ventas_datafono || 0), subtotal: Number(s.ventas_datafono || 0) },
        { nombre: 'Transferencias', cantidad: 1, precioUnitario: Number(s.ventas_transferencia || 0), subtotal: Number(s.ventas_transferencia || 0) },
        { nombre: 'Salidas Caja (F8)', cantidad: 1, precioUnitario: -Number(s.total_salidas_calc ?? s.total_salidas ?? 0), subtotal: -Number(s.total_salidas_calc ?? s.total_salidas ?? 0) },
        { nombre: 'Efectivo Contado', cantidad: 1, precioUnitario: Number(s.efectivo_cierre || 0), subtotal: Number(s.efectivo_cierre || 0) },
      ],
      subtotal: tv,
      propina: Number(s.total_propinas || 0),
      total: Number(s.efectivo_esperado || 0),
      isCorteCaja: true,
      resumenImpoconsumo: {
        baseGravable8: b8,
        impoconsumo8: Math.max(0, tv - b8),
        excluido0: 0,
        propina0: Number(s.total_propinas || 0),
      },
      footer: `Diferencia: $${Math.round(Number(s.diferencia_cuadre || 0)).toLocaleString('es-CO')}`,
    });
  };

  const handleRunCierre = async () => {
    if (!efectivoTouched || !domicilioCutGuard.allowed) return;
    const tipo = modoCorte === 'DIA_Z' ? 'CIERRE_TOTAL_CAJA' : 'CIERRE_PARCIAL_TURNO';
    const datVal = datafonosContados !== null ? datafonosContados : resumenDia.totalDatafono;
    const trfVal = transfContadas !== null ? transfContadas : resumenDia.totalTransferencia;
    const res = await onExecuteCierre(tipo, Number(efectivoContado || 0), obsCierre, datVal, trfVal);
    if (res) setUltimoCierreResumen(res);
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
    <div className="flex-1 p-2.5 sm:p-4 overflow-y-auto bg-zinc-100 space-y-4 safe-area-pb">
      {/* Cabecera y Navegación de Vistas */}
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
          {canViewAllCajas && (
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
        </div>
      </div>

      {vistaTab === 'MI_TURNO' ? (
        <>
          {/* Franja Superior: Totalizado General Vendido en el Turno */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 tabular-nums">
            <div className="col-span-2 sm:col-span-2 lg:col-span-1 p-3 rounded-lg bg-zinc-900 text-white border border-zinc-900">
              <div className="text-[11px] uppercase tracking-wider text-zinc-300 font-semibold">
                Total Vendido Turno
              </div>
              <div className="text-lg font-extrabold mt-0.5">{formatMoney(totalVendidoTurno)}</div>
              <div className="text-[10px] text-zinc-400">{resumenDia.cantidadFacturas || 0} facturas</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Efectivo Ventas</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(resumenDia.totalEfectivo)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Datáfono</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(resumenDia.totalDatafono)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Transferencias</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(resumenDia.totalTransferencia)}</div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Crédito / Cartera</div>
              <div className="text-sm font-bold text-zinc-950 mt-0.5">{formatMoney(totalCreditoTurno)}</div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200">
              <div className="text-[11px] font-semibold text-emerald-900">
                Servicio Voluntario / Propinas (0% Imp.)
              </div>
              <div className="text-sm font-extrabold text-emerald-800 mt-0.5">
                {formatMoney(propinasResumen.total)}
              </div>
              <div className="text-[10px] text-emerald-700 mt-0.5">
                Efec: {formatMoney(propinasResumen.efectivo)} · Elec: {formatMoney(propinasResumen.electronico)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-white border border-zinc-200">
              <div className="text-[11px] text-zinc-500">Consumos Internos ($0)</div>
              <div className="text-sm font-bold text-zinc-700 mt-0.5">{formatMoney(totalConsumosValorizados)}</div>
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
                {(abonosDatafonoHoy > 0 || abonosTransferenciaHoy > 0 || totalAbonosCarteraTurno > 0) && (
                  <div className="mt-2 p-2.5 rounded-md bg-sky-50 border border-sky-200 space-y-1 text-[11px]">
                    <div className="font-bold text-sky-900 uppercase tracking-wide text-[10px]">
                      Arqueo Medios Electrónicos + Recaudo Cartera
                    </div>
                    <div className="flex justify-between text-sky-800">
                      <span>Datáfono Esperado (Ventas + Abonos):</span>
                      <span className="font-bold">{formatMoney(datafonoEsperado)}</span>
                    </div>
                    {abonosDatafonoHoy > 0 && (
                      <div className="flex justify-between text-sky-700 text-[10px] pl-2">
                        <span>Incluye Abono Cartera Datáfono:</span>
                        <span className="font-semibold">+{formatMoney(abonosDatafonoHoy)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sky-800">
                      <span>Transferencia Esperada (Ventas + Abonos):</span>
                      <span className="font-bold">{formatMoney(transferenciaEsperada)}</span>
                    </div>
                    {abonosTransferenciaHoy > 0 && (
                      <div className="flex justify-between text-sky-700 text-[10px] pl-2">
                        <span>Incluye Abono Cartera Transferencia:</span>
                        <span className="font-semibold">+{formatMoney(abonosTransferenciaHoy)}</span>
                      </div>
                    )}
                    <div className="text-[10px] text-sky-700 pt-0.5">
                      Los abonos no inflan Total Vendido Turno ni Impoconsumo 8%.
                    </div>
                  </div>
                )}
                <div className="mt-2 p-2.5 rounded-md bg-zinc-50 border border-zinc-200 space-y-1 text-[11px]">
                  <div className="font-bold text-zinc-800 uppercase tracking-wide text-[10px]">
                    Discriminación DIAN · Impoconsumo (8% — Form. 310)
                  </div>
                  <div className="flex justify-between text-zinc-600">
                    <span>Base Gravable Consumo (8%):</span>
                    <span className="font-semibold text-zinc-900">{formatMoney(fiscalCorte.baseGravable8)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-600">
                    <span>Impoconsumo Recaudado (8%):</span>
                    <span className="font-bold text-amber-800">{formatMoney(fiscalCorte.impoconsumo8)}</span>
                  </div>
                  {fiscalCorte.excluido0 > 0 && (
                    <div className="flex justify-between text-zinc-600">
                      <span>Excluidos Art. 512-9 (0%):</span>
                      <span className="font-semibold text-zinc-900">{formatMoney(fiscalCorte.excluido0)}</span>
                    </div>
                  )}
                  {fiscalCorte.propina0 > 0 && (
                    <div className="flex justify-between text-zinc-600">
                      <span>Servicio Voluntario / Propinas (0% Imp.):</span>
                      <span className="font-semibold text-emerald-700">{formatMoney(fiscalCorte.propina0)}</span>
                    </div>
                  )}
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
                    value={efectivoTouched ? efectivoContado : ''}
                    onValueChange={(num) => {
                      setEfectivoContado(num);
                      setEfectivoTouched(true);
                    }}
                    placeholder="Ej. 850.000"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold text-zinc-900 tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-600 block mb-1">
                      Vouchers Datáfono ($)
                    </label>
                    <CurrencyInput
                      value={datafonosContados !== null ? datafonosContados : resumenDia.totalDatafono}
                      onValueChange={(num) => setDatafonosContados(num)}
                      allowEmpty={false}
                      className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs font-bold text-zinc-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-600 block mb-1">
                      Transferencias ($)
                    </label>
                    <CurrencyInput
                      value={transfContadas !== null ? transfContadas : resumenDia.totalTransferencia}
                      onValueChange={(num) => setTransfContadas(num)}
                      allowEmpty={false}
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
                  onClick={handleRunCierre}
                  disabled={busyAction || !efectivoTouched || !domicilioCutGuard.allowed}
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

            {/* COLUMNA 2: Medios de Pago, Departamentos e Impuestos del Turno */}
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

              <div>
                <h3 className="text-sm font-bold text-zinc-900 mb-2">
                  Ventas por Departamento (Turno)
                </h3>
                <div className="border border-zinc-200 rounded-md overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 font-semibold">
                      <tr>
                        <th className="py-2 px-2.5">Categoría</th>
                        <th className="py-2 px-2 text-right">Cant.</th>
                        <th className="py-2 px-2.5 text-right">Total</th>
                        <th className="py-2 px-2 text-right">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 tabular-nums">
                      {corteDepartamentos.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-5 text-center text-zinc-400">
                            Sin ventas facturadas en este turno.
                          </td>
                        </tr>
                      ) : (
                        corteDepartamentos.map((d) => (
                          <tr key={d.categoria}>
                            <td className="py-1.5 px-2.5 font-semibold text-zinc-900">{d.categoria}</td>
                            <td className="py-1.5 px-2 text-right text-zinc-600">{d.cantidad}</td>
                            <td className="py-1.5 px-2.5 text-right font-bold text-zinc-900">{formatMoney(d.total)}</td>
                            <td className="py-1.5 px-2 text-right text-zinc-500">{d.porcentaje}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="p-3 rounded-md bg-zinc-50 border border-zinc-200 space-y-1.5 text-xs tabular-nums">
                <div className="font-bold text-zinc-900">
                  Desglose Fiscal DIAN (Impoconsumo 8% · Form. 310)
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Base Neta Gravable (8%):</span>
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
                  const diff = Number(s.diferencia_cuadre || 0);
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
                          <b className="text-zinc-950">{formatMoney(Number(s.efectivo_esperado || 0))}</b>
                          {isClosed && (
                            <>
                              <span className="text-zinc-400 mx-1.5">|</span>
                              <span className="text-zinc-600">Contado: </span>
                              <b className="text-zinc-950">{formatMoney(Number(s.efectivo_cierre || 0))}</b>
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
                                  ? `Sobrante (+${formatMoney(diff)})`
                                  : `Faltante (${formatMoney(diff)})`}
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
    </div>
  );
}

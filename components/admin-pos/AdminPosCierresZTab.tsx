'use client';

import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { formatColombiaTime, getColombiaDateStr } from '@/lib/dateUtils';
import { posFetch } from '@/lib/posApiClient';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import { printCashCloseThermalTicket } from '@/lib/posHardwareBridge';
import {
  buildDailyZGeneralThermalTicket,
  computeChannelArqueoSummary,
  type CuadreStatus,
  type DailyZGeneralStatus,
  type FiscalDianSummary,
  type ThermalEmpresaHeader,
} from '@/lib/posCashCloseCore';

interface TurnoAuditoriaRow {
  id: string;
  caja_nombre: string;
  cajero_nombre: string;
  numero_turno: number;
  estado: string;
  hora_apertura?: string | null;
  hora_cierre?: string | null;
  efectivo_inicial?: number;
  efectivo_cierre?: number | null;
  valor_datafonos?: number | null;
  valor_otros_medios?: number | null;
  observaciones?: string | null;
  ventasEfectivo?: number;
  ventasTransferencia?: number;
  ventasDatafono?: number;
  ventasCredito?: number;
  totalEntradas?: number;
  totalAbonosEfectivo?: number;
  totalAbonosDatafono?: number;
  totalAbonosTransferencia?: number;
  totalSalidas?: number;
  totalDevoluciones?: number;
  totalPropinas?: number;
}

interface CajaResumenAuditoria {
  id: string | null;
  nombre: string;
  es_principal: boolean;
  turnos: TurnoAuditoriaRow[];
}

interface AuditoriaCierresZResponse {
  success: boolean;
  fecha: string;
  dailyZGeneralStatus?: DailyZGeneralStatus;
  fiscalConsolidadoDian?: FiscalDianSummary;
  cajasResumen?: CajaResumenAuditoria[];
  error?: string;
}

interface AdminPosCierresZTabProps {
  notify?: (type: 'ok' | 'err', text: string) => void;
  initialFecha?: string;
}

function fmtSignedCOP(amount: number): string {
  const n = Math.round(Number(amount || 0));
  const abs = Math.abs(n).toLocaleString('es-CO');
  if (n > 0) return `+$${abs}`;
  if (n < 0) return `-$${abs}`;
  return '$0';
}

function statusBadgeClass(status: CuadreStatus): string {
  if (status === 'EXACTO') return 'bg-emerald-100 text-emerald-800 border border-emerald-300';
  if (status === 'SOBRANTE') return 'bg-sky-100 text-sky-900 border border-sky-300';
  return 'bg-red-100 text-red-800 border border-red-300';
}

function statusLabel(status: CuadreStatus, diff: number): string {
  if (status === 'EXACTO') return 'Cuadre Exacto ($0)';
  if (status === 'SOBRANTE') return `Sobrante (${fmtSignedCOP(diff)})`;
  return `Faltante (${fmtSignedCOP(diff)})`;
}

export default function AdminPosCierresZTab({
  notify,
  initialFecha,
}: AdminPosCierresZTabProps) {
  const [fecha, setFecha] = useState<string>(initialFecha || getColombiaDateStr());
  const [anchoMm, setAnchoMm] = useState<58 | 80>(80);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AuditoriaCierresZResponse | null>(null);

  const loadData = useCallback(async (targetFecha: string) => {
    if (!targetFecha) return;
    setLoading(true);
    setError(null);
    try {
      const res = await posFetch(
        `/api/libros-apoyo/auditoria-dia?fecha=${encodeURIComponent(targetFecha)}&t=${Date.now()}`,
        { cache: 'no-store' }
      );
      const json = (await res.json().catch(() => null)) as AuditoriaCierresZResponse | null;
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'No se pudo cargar el consolidado de cierres del día.');
      }
      setData(json);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error consultando cierres Z';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(fecha);
  }, [fecha, loadData]);

  const zStatus = data?.dailyZGeneralStatus || null;
  const dian = data?.fiscalConsolidadoDian || zStatus?.fiscalConsolidadoDian || null;
  const allTurnos: TurnoAuditoriaRow[] = (data?.cajasResumen || []).flatMap((c) => c.turnos || []);

  const handlePrintZGeneral = async () => {
    if (!zStatus) return;
    setPrinting(true);
    try {
      const emp = loadCachedEmpresaConfig();
      const empHeader: ThermalEmpresaHeader = {
        nombreComercial: emp?.nombre_comercial || emp?.razon_social || 'ELIANA POS',
        razonSocial: emp?.razon_social,
        nit: emp?.nit,
        regimen: emp?.lema_fiscal,
        horaEmision: new Date().toLocaleTimeString('es-CO', {
          timeZone: 'America/Bogota',
          hour12: false,
        }),
      };
      const cols = anchoMm === 80 ? 42 : 32;
      const rawText = buildDailyZGeneralThermalTicket(zStatus, empHeader, cols);
      const res = await printCashCloseThermalTicket({
        title: `CIERRE Z GENERAL DEL DIA - ${zStatus.fecha}`,
        rawText,
        categoria: 'Cortes',
        anchoMm,
        consecutivo: `Z-GENERAL-${zStatus.fecha}`,
      });
      if (res.ok) {
        notify?.('ok', `Cierre Z General (${zStatus.fecha}) enviado a impresión.`);
      } else {
        notify?.('err', res.error || 'No se pudo imprimir el Cierre Z General.');
      }
    } finally {
      setPrinting(false);
    }
  };

  const handleExportExcel = () => {
    if (!zStatus) return;
    const wb = XLSX.utils.book_new();
    const g = zStatus.totalesGlobales;
    const d = dian || zStatus.fiscalConsolidadoDian;

    const wsResumen = XLSX.utils.json_to_sheet([
      { Concepto: 'Fecha Jornada', Valor: zStatus.fecha },
      { Concepto: 'Cajas Operadas', Valor: zStatus.operatedBoxesCount },
      { Concepto: 'Turnos Abiertos', Valor: zStatus.openShiftsCount },
      { Concepto: 'Cajas con Cierre Z', Valor: zStatus.closedZBoxesCount },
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
      { Concepto: 'DIAN Propinas 0%', Valor: d.propina0 },
    ]);
    XLSX.utils.book_append_sheet(wb, wsResumen, 'Consolidado Z General');

    if (allTurnos.length > 0) {
      const wsTurnos = XLSX.utils.json_to_sheet(
        allTurnos.map((t) => {
          const aq = computeChannelArqueoSummary({
            estadoSesion: t.estado,
            baseInicial: Number(t.efectivo_inicial || 0),
            ventasEfectivo: Number(t.ventasEfectivo || 0),
            ventasDatafono: Number(t.ventasDatafono || 0),
            ventasTransferencia: Number(t.ventasTransferencia || 0),
            ventasCredito: Number(t.ventasCredito || 0),
            abonosEfectivo: Number(t.totalAbonosEfectivo || 0),
            abonosDatafono: Number(t.totalAbonosDatafono || 0),
            abonosTransferencia: Number(t.totalAbonosTransferencia || 0),
            entradasEfectivoF7: Number(t.totalEntradas || 0),
            salidasEfectivoF8: Number(t.totalSalidas || 0),
            devolucionesEfectivo: Number(t.totalDevoluciones || 0),
            totalPropinas: Number(t.totalPropinas || 0),
            efectivoDeclarado: t.efectivo_cierre !== null && t.efectivo_cierre !== undefined ? Number(t.efectivo_cierre) : null,
            datafonoDeclarado: t.valor_datafonos !== null && t.valor_datafonos !== undefined ? Number(t.valor_datafonos) : null,
            transferenciaDeclarada: t.valor_otros_medios !== null && t.valor_otros_medios !== undefined ? Number(t.valor_otros_medios) : null,
          });
          return {
            Caja: t.caja_nombre,
            Turno: t.numero_turno,
            Cajero: t.cajero_nombre,
            Estado: t.estado,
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
            Observaciones: t.observaciones || '',
          };
        })
      );
      XLSX.utils.book_append_sheet(wb, wsTurnos, 'Arqueos por Turno');
    }

    XLSX.writeFile(wb, `Cierre_Z_General_${zStatus.fecha}.xlsx`);
    notify?.('ok', `Exportado Cierre_Z_General_${zStatus.fecha}.xlsx`);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col min-h-0">
      {/* Barra superior de control */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shrink-0">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            Cierres de Cajas y Cierre Z General Consolidado
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Consulta cierres históricos o de hoy, verifica diferencias reales por canal, imprime la tirilla Z General (PDF en Cortes/) y exporta a Excel.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <input
              type="date"
              aria-label="Fecha de jornada"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="text-xs font-semibold text-slate-800 outline-none bg-transparent"
            />
          </div>

          <div className="flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setAnchoMm(58)}
              className={`px-2.5 py-1.5 cursor-pointer ${
                anchoMm === 58 ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              58mm
            </button>
            <button
              type="button"
              onClick={() => setAnchoMm(80)}
              className={`px-2.5 py-1.5 cursor-pointer border-l border-slate-300 ${
                anchoMm === 80 ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              80mm
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData(fecha)}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          <button
            type="button"
            onClick={() => void handlePrintZGeneral()}
            disabled={!zStatus || printing || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" />
            {printing ? 'Imprimiendo...' : 'Imprimir Tirilla Cierre Z General'}
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!zStatus || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exportar Consolidado (.xlsx)
          </button>
        </div>
      </div>

      {/* Contenido desplazable */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Cargando cierres del {fecha}...</span>
          </div>
        ) : error ? (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
            {error}
          </div>
        ) : !zStatus ? (
          <div className="py-10 text-center text-xs text-slate-500">
            No hay datos de cierres disponibles para la fecha {fecha}.
          </div>
        ) : (
          <>
            {/* Banner estado de jornada */}
            {zStatus.isZGeneralReady ? (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-emerald-950 text-xs sm:text-sm font-extrabold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Jornada Lista — Todas las cajas cerraron Z</span>
                </div>
                <span className="text-[11px] font-semibold text-emerald-800">
                  {zStatus.closedZBoxesCount} caja(s) cerrada(s) en Z · {zStatus.operatedBoxesCount} operada(s)
                </span>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-amber-950 text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-extrabold">
                    Consolidado Parcial en Curso — Faltan {zStatus.pendingZBoxNames.length} caja(s)
                  </div>
                  {zStatus.pendingZBoxNames.length > 0 && (
                    <div className="text-[11px] mt-0.5">
                      Cajas pendientes por Cierre Z: <b>{zStatus.pendingZBoxNames.join(', ')}</b>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tabla Cuadre Consolidado Global por Canal + Desglose Fiscal DIAN */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 tabular-nums">
              <div className="lg:col-span-8 border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-xs font-bold text-slate-900">
                    Cuadre Consolidado Global por Canal ({zStatus.fecha})
                  </h3>
                  <span className="text-[11px] font-bold text-slate-700">
                    Total Vendido Global: {formatMoney(zStatus.totalesGlobales.totalVendidoGlobal)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Canal</th>
                        <th className="py-2 px-3 text-right">Esperado Global</th>
                        <th className="py-2 px-3 text-right">Declarado Global</th>
                        <th className="py-2 px-3 text-right">Diferencia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-900">Efectivo</td>
                        <td className="py-2 px-3 text-right">{formatMoney(zStatus.totalesGlobales.efectivoEsperadoGlobal)}</td>
                        <td className="py-2 px-3 text-right font-bold">{formatMoney(zStatus.totalesGlobales.efectivoDeclaradoGlobal)}</td>
                        <td
                          className={`py-2 px-3 text-right font-bold ${
                            zStatus.totalesGlobales.diferenciaEfectivoGlobal === 0
                              ? 'text-emerald-700'
                              : zStatus.totalesGlobales.diferenciaEfectivoGlobal > 0
                                ? 'text-sky-800'
                                : 'text-red-700'
                          }`}
                        >
                          {fmtSignedCOP(zStatus.totalesGlobales.diferenciaEfectivoGlobal)}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-900">Datáfono</td>
                        <td className="py-2 px-3 text-right">{formatMoney(zStatus.totalesGlobales.datafonoEsperadoGlobal)}</td>
                        <td className="py-2 px-3 text-right font-bold">{formatMoney(zStatus.totalesGlobales.datafonoDeclaradoGlobal)}</td>
                        <td
                          className={`py-2 px-3 text-right font-bold ${
                            zStatus.totalesGlobales.diferenciaDatafonoGlobal === 0
                              ? 'text-emerald-700'
                              : zStatus.totalesGlobales.diferenciaDatafonoGlobal > 0
                                ? 'text-sky-800'
                                : 'text-red-700'
                          }`}
                        >
                          {fmtSignedCOP(zStatus.totalesGlobales.diferenciaDatafonoGlobal)}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-900">Transferencia</td>
                        <td className="py-2 px-3 text-right">{formatMoney(zStatus.totalesGlobales.transferenciaEsperadaGlobal)}</td>
                        <td className="py-2 px-3 text-right font-bold">{formatMoney(zStatus.totalesGlobales.transferenciaDeclaradaGlobal)}</td>
                        <td
                          className={`py-2 px-3 text-right font-bold ${
                            zStatus.totalesGlobales.diferenciaTransferenciaGlobal === 0
                              ? 'text-emerald-700'
                              : zStatus.totalesGlobales.diferenciaTransferenciaGlobal > 0
                                ? 'text-sky-800'
                                : 'text-red-700'
                          }`}
                        >
                          {fmtSignedCOP(zStatus.totalesGlobales.diferenciaTransferenciaGlobal)}
                        </td>
                      </tr>
                      <tr className="bg-slate-900 text-white font-bold">
                        <td className="py-2.5 px-3">Diferencia Neta Consolidada</td>
                        <td className="py-2.5 px-3 text-right">{formatMoney(zStatus.totalesGlobales.totalEsperadoGlobal)}</td>
                        <td className="py-2.5 px-3 text-right">{formatMoney(zStatus.totalesGlobales.totalDeclaradoGlobal)}</td>
                        <td className="py-2.5 px-3 text-right">{fmtSignedCOP(zStatus.totalesGlobales.diferenciaNetaGlobal)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {dian && (
                <div className="lg:col-span-4 border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2 text-xs">
                  <h3 className="font-bold text-slate-900 border-b border-slate-200 pb-1.5">
                    Desglose Fiscal DIAN Consolidado del Día
                  </h3>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Base Gravable (8%):</span>
                    <span className="font-semibold text-slate-900">{formatMoney(dian.baseGravable8)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Impoconsumo (8%):</span>
                    <span className="font-bold text-amber-800">{formatMoney(dian.impoconsumo8)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Excluido Art. 512-9 (0%):</span>
                    <span className="font-semibold text-slate-900">{formatMoney(dian.excluido0)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Propinas / Serv. Vol. (0%):</span>
                    <span className="font-semibold text-emerald-700">{formatMoney(dian.propina0)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 font-bold text-slate-950">
                    <span>Total Grav. + Excl.:</span>
                    <span>{formatMoney(dian.totalVentasGravadasMasExcluidas)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Tarjetas de arqueo por caja / turno */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Arqueo por Caja y Turno ({allTurnos.length})
              </h3>
              {allTurnos.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                  No se registraron turnos en la fecha {fecha}.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 tabular-nums">
                  {allTurnos.map((t) => {
                    const isClosed = String(t.estado || '').toUpperCase() !== 'ABIERTA';
                    const aq = computeChannelArqueoSummary({
                      estadoSesion: t.estado,
                      baseInicial: Number(t.efectivo_inicial || 0),
                      ventasEfectivo: Number(t.ventasEfectivo || 0),
                      ventasDatafono: Number(t.ventasDatafono || 0),
                      ventasTransferencia: Number(t.ventasTransferencia || 0),
                      ventasCredito: Number(t.ventasCredito || 0),
                      abonosEfectivo: Number(t.totalAbonosEfectivo || 0),
                      abonosDatafono: Number(t.totalAbonosDatafono || 0),
                      abonosTransferencia: Number(t.totalAbonosTransferencia || 0),
                      entradasEfectivoF7: Number(t.totalEntradas || 0),
                      salidasEfectivoF8: Number(t.totalSalidas || 0),
                      devolucionesEfectivo: Number(t.totalDevoluciones || 0),
                      totalPropinas: Number(t.totalPropinas || 0),
                      efectivoDeclarado:
                        t.efectivo_cierre !== null && t.efectivo_cierre !== undefined
                          ? Number(t.efectivo_cierre)
                          : null,
                      datafonoDeclarado:
                        t.valor_datafonos !== null && t.valor_datafonos !== undefined
                          ? Number(t.valor_datafonos)
                          : null,
                      transferenciaDeclarada:
                        t.valor_otros_medios !== null && t.valor_otros_medios !== undefined
                          ? Number(t.valor_otros_medios)
                          : null,
                    });

                    return (
                      <div
                        key={t.id}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
                          <div>
                            <div className="font-extrabold text-slate-950 text-sm">
                              {t.caja_nombre} — Turno #{t.numero_turno}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Cajero: <b>{t.cajero_nombre}</b>
                              {t.hora_apertura ? ` · Apertura ${formatColombiaTime(t.hora_apertura)}` : ''}
                              {t.hora_cierre ? ` · Cierre ${formatColombiaTime(t.hora_cierre)}` : ''}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase shrink-0 ${
                              !isClosed
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : t.estado === 'CERRADA_TOTAL'
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-amber-100 text-amber-900 border border-amber-300'
                            }`}
                          >
                            {String(t.estado || '').replace(/_/g, ' ')}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <span className="text-slate-500 block">Efectivo Esp./Decl.</span>
                            <span className="font-bold text-slate-900">
                              {formatMoney(aq.efectivo.esperado)} / {formatMoney(aq.efectivo.declarado)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Datáfono Esp./Decl.</span>
                            <span className="font-bold text-slate-900">
                              {formatMoney(aq.datafono.esperado)} / {formatMoney(aq.datafono.declarado)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Transf. Esp./Decl.</span>
                            <span className="font-bold text-slate-900">
                              {formatMoney(aq.transferencia.esperado)} / {formatMoney(aq.transferencia.declarado)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between flex-wrap gap-2 pt-1.5 border-t border-slate-200">
                          <span className="text-slate-600">
                            Total Vendido: <b className="text-slate-950">{formatMoney(aq.totalVendido)}</b>
                          </span>
                          {isClosed ? (
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[11px] ${statusBadgeClass(
                                aq.estadoCuadreTotal
                              )}`}
                            >
                              {statusLabel(aq.estadoCuadreTotal, aq.totalDiferencia)}
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-semibold text-[11px]">
                              Turno abierto
                            </span>
                          )}
                        </div>

                        {t.observaciones && (
                          <div className="text-[11px] text-slate-700 bg-white border border-slate-200 px-2.5 py-1.5 rounded">
                            <b>Obs:</b> {t.observaciones}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

'use client';

import React from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  LogOut,
  Printer,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { formatColombiaTime } from '@/lib/dateUtils';
import type {
  CuadreStatus,
  DailyZGeneralStatus,
  SealedTurnoCloseReceipt,
} from '@/lib/posCashCloseCore';

export interface PosCashCloseReceiptModalProps {
  receipt: SealedTurnoCloseReceipt;
  esCajaPrincipal: boolean;
  dailyZStatus?: DailyZGeneralStatus | null;
  printingReceipt?: boolean;
  printingDailyZ?: boolean;
  onPrintReceipt: () => Promise<void> | void;
  onPrimaryAction: () => void;
  onPrintDailyZGeneral?: () => Promise<void> | void;
  onOpenDailyConsolidated?: () => void;
}

function fmtCOP(amount: number): string {
  const n = Math.round(Number(amount || 0));
  const abs = Math.abs(n).toLocaleString('es-CO');
  return n < 0 ? `-$${abs}` : `$${abs}`;
}

function fmtSignedCOP(amount: number): string {
  const n = Math.round(Number(amount || 0));
  const abs = Math.abs(n).toLocaleString('es-CO');
  if (n > 0) return `+$${abs}`;
  if (n < 0) return `-$${abs}`;
  return '$0';
}

function renderStatusBadge(status: CuadreStatus, diff: number) {
  if (status === 'EXACTO') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 tabular-nums">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Cuadre Exacto ($0)
      </span>
    );
  }
  if (status === 'SOBRANTE') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-sky-100 text-sky-900 border border-sky-300 tabular-nums">
        <Info className="w-3.5 h-3.5" />
        Sobrante ({fmtSignedCOP(diff)})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-red-100 text-red-800 border border-red-300 tabular-nums">
      <AlertTriangle className="w-3.5 h-3.5" />
      Faltante ({fmtSignedCOP(diff)})
    </span>
  );
}

function formatDiffColor(diff: number): string {
  if (diff === 0) return 'text-emerald-700';
  if (diff > 0) return 'text-sky-800';
  return 'text-red-700';
}

export default function PosCashCloseReceiptModal({
  receipt,
  esCajaPrincipal,
  dailyZStatus,
  printingReceipt = false,
  printingDailyZ = false,
  onPrintReceipt,
  onPrimaryAction,
  onPrintDailyZGeneral,
  onOpenDailyConsolidated,
}: PosCashCloseReceiptModalProps) {
  const isCloseZ = receipt.closeKind === 'Z';
  const showPrincipalDailyZReady =
    esCajaPrincipal && isCloseZ && Boolean(dailyZStatus?.isZGeneralReady);
  const showPrincipalDailyZPending =
    esCajaPrincipal &&
    isCloseZ &&
    Boolean(dailyZStatus && !dailyZStatus.isZGeneralReady);

  const aperturaDisplay = receipt.horaApertura
    ? formatColombiaTime(receipt.horaApertura) || receipt.horaApertura
    : '—';
  const cierreDisplay = receipt.horaCierre
    ? formatColombiaTime(receipt.horaCierre) || receipt.horaCierre
    : '—';

  const channels = [
    { label: 'Efectivo', row: receipt.arqueo.efectivo },
    { label: 'Datáfono', row: receipt.arqueo.datafono },
    { label: 'Transferencia', row: receipt.arqueo.transferencia },
  ];

  return (
    <div
      className="fixed inset-0 z-[10050] bg-zinc-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Comprobante inmutable de cierre de caja"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-xl border border-zinc-300 shadow-2xl overflow-hidden">
        {/* Cabecera fija */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 bg-zinc-900 text-white flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-zinc-300">
              <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Comprobante Sellado · Solo Lectura</span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
              {isCloseZ
                ? 'CIERRE Z — CIERRE DEFINITIVO'
                : 'CIERRE X — ENTREGA DE TURNO'}
            </h2>
            <p className="text-xs text-zinc-300">
              {receipt.cajaNombre} · Turno #{receipt.numeroTurno} · Cajero:{' '}
              <b className="text-white">{receipt.cajeroNombre}</b>
            </p>
          </div>
          <div className="shrink-0 text-right text-[11px] text-zinc-300 tabular-nums">
            <div>Fecha: {receipt.fecha}</div>
            <div>Apertura: {aperturaDisplay}</div>
            <div>Cierre: {cierreDisplay}</div>
          </div>
        </div>

        {/* Cuerpo con scroll seguro */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Badge principal de estado */}
          <div className="flex items-center justify-between flex-wrap gap-2 p-3 rounded-lg bg-zinc-50 border border-zinc-200">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                Resultado del Arqueo Total
              </div>
              <div className="text-xs text-zinc-600 mt-0.5 tabular-nums">
                Total Declarado: <b>{fmtCOP(receipt.arqueo.totalDeclarado)}</b> · Total Esperado:{' '}
                <b>{fmtCOP(receipt.arqueo.totalEsperado)}</b>
              </div>
            </div>
            {renderStatusBadge(
              receipt.arqueo.estadoCuadreTotal,
              receipt.arqueo.totalDiferencia
            )}
          </div>

          {/* Tabla comparativa por canal */}
          <div className="border border-zinc-200 rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-zinc-100 border-b border-zinc-200 text-xs font-bold text-zinc-900">
              Comparativo por Canal (Esperado vs Declarado)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="bg-zinc-50 text-zinc-600 font-semibold border-b border-zinc-200">
                  <tr>
                    <th className="py-2 px-3">Canal</th>
                    <th className="py-2 px-3 text-right">Esperado</th>
                    <th className="py-2 px-3 text-right">Declarado</th>
                    <th className="py-2 px-3 text-right">Diferencia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {channels.map(({ label, row }) => (
                    <tr key={row.canal}>
                      <td className="py-2 px-3 font-semibold text-zinc-900">{label}</td>
                      <td className="py-2 px-3 text-right text-zinc-700">{fmtCOP(row.esperado)}</td>
                      <td className="py-2 px-3 text-right font-bold text-zinc-950">{fmtCOP(row.declarado)}</td>
                      <td className={`py-2 px-3 text-right font-bold ${formatDiffColor(row.diferencia)}`}>
                        {fmtSignedCOP(row.diferencia)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-zinc-900 text-white font-bold">
                    <td className="py-2.5 px-3">Total Arqueo</td>
                    <td className="py-2.5 px-3 text-right">{fmtCOP(receipt.arqueo.totalEsperado)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtCOP(receipt.arqueo.totalDeclarado)}</td>
                    <td className="py-2.5 px-3 text-right">
                      {fmtSignedCOP(receipt.arqueo.totalDiferencia)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Resumen operativo y desglose DIAN */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs tabular-nums">
            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <div className="font-bold text-zinc-900 mb-1.5">Resumen de Ventas y Flujo</div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Total Vendido Turno:</span>
                <span className="font-bold text-zinc-950">{fmtCOP(receipt.arqueo.totalVendido)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Base Inicial:</span>
                <span className="font-semibold text-zinc-800">{fmtCOP(receipt.arqueo.baseInicial)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Entradas Caja (F7):</span>
                <span className="font-semibold text-zinc-800">{fmtCOP(receipt.entradasEfectivoF7)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Salidas Caja (F8):</span>
                <span className="font-semibold text-red-700">{fmtCOP(-receipt.salidasEfectivoF8)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Devoluciones Efectivo:</span>
                <span className="font-semibold text-red-700">{fmtCOP(-receipt.devolucionesEfectivo)}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-zinc-200">
                <span className="text-zinc-600">Facturas / Anuladas:</span>
                <span className="font-semibold text-zinc-900">
                  {receipt.cantidadFacturas} / {receipt.cantidadAnuladas}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <div className="font-bold text-zinc-900 mb-1.5">Desglose Fiscal DIAN</div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Base Gravable (8%):</span>
                <span className="font-semibold text-zinc-900">{fmtCOP(receipt.fiscalDian.baseGravable8)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Impoconsumo (8%):</span>
                <span className="font-bold text-amber-800">{fmtCOP(receipt.fiscalDian.impoconsumo8)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Excluidos Art. 512-9 (0%):</span>
                <span className="font-semibold text-zinc-900">{fmtCOP(receipt.fiscalDian.excluido0)}</span>
              </div>
              {receipt.fiscalDian.propina0 > 0 && (
                <div className="flex justify-between">
                  <span className="text-zinc-600">Propinas / Serv. Vol. (0%):</span>
                  <span className="font-semibold text-emerald-700">{fmtCOP(receipt.fiscalDian.propina0)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t border-zinc-200 font-bold text-zinc-950">
                <span>Total Grav. + Excl.:</span>
                <span>{fmtCOP(receipt.fiscalDian.totalVentasGravadasMasExcluidas)}</span>
              </div>
            </div>
          </div>

          {/* Observaciones registradas */}
          {receipt.observaciones && receipt.observaciones.trim() && (
            <div className="p-3 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-700">
              <div className="font-bold text-zinc-900 mb-0.5">Observaciones registradas</div>
              <p className="whitespace-pre-wrap">{receipt.observaciones}</p>
            </div>
          )}

          {/* Acceso 1 al Cierre Z General — SOLO en CAJA_PRINCIPAL */}
          {showPrincipalDailyZReady && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-300 space-y-2.5">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-extrabold text-emerald-950">
                    Jornada Lista — Todas las cajas cerraron Z
                  </div>
                  <p className="text-xs text-emerald-900/90 mt-0.5">
                    Ya puedes imprimir el Cierre Z General consolidado del día o revisar y exportar el consolidado en Excel.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {onPrintDailyZGeneral && (
                  <button
                    type="button"
                    onClick={() => void onPrintDailyZGeneral()}
                    disabled={printingDailyZ}
                    className="px-3.5 py-2 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    {printingDailyZ ? 'Imprimiendo...' : 'Imprimir Cierre Z General del Día'}
                  </button>
                )}
                {onOpenDailyConsolidated && (
                  <button
                    type="button"
                    onClick={onOpenDailyConsolidated}
                    className="px-3.5 py-2 rounded-md bg-white hover:bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Ver Consolidado del Día / Exportar (.xlsx)
                  </button>
                )}
              </div>
            </div>
          )}

          {showPrincipalDailyZPending && dailyZStatus && (
            <div className="p-3 rounded-lg bg-zinc-100 border border-zinc-300 text-xs text-zinc-700 flex items-start gap-2">
              <Info className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-zinc-900">
                  Cierre Z General aún pendiente
                </div>
                <p className="mt-0.5">
                  Aún faltan por Cierre Z:{' '}
                  <b>
                    {dailyZStatus.pendingZBoxNames.length > 0
                      ? dailyZStatus.pendingZBoxNames.join(', ')
                      : 'cajas pendientes'}
                  </b>
                  .
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Pie fijo con acciones */}
        <div className="shrink-0 px-4 sm:px-5 py-3 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void onPrintReceipt()}
            disabled={printingReceipt}
            className="px-4 py-2 rounded-md bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5 text-zinc-700" />
            {printingReceipt ? 'Imprimiendo...' : 'Imprimir Tirilla de Corte'}
          </button>

          <button
            type="button"
            onClick={onPrimaryAction}
            className="px-4 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            {isCloseZ ? (
              <>
                <LogOut className="w-3.5 h-3.5" />
                Finalizar y Cerrar Sesión
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                Abrir Nuevo Turno
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

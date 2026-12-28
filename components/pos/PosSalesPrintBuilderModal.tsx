'use client';

import React, { useMemo, useState } from 'react';
import {
  FileDown,
  Printer,
  ReceiptText,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  buildSalesReport,
  type SalesReportAbonoInput,
  type SalesReportCajaDetail,
  type SalesReportCajaFilter,
  type SalesReportCanalDetail,
  type SalesReportDevolucionInput,
  type SalesReportMetodoDetail,
  type SalesReportMode,
  type SalesReportOrderInput,
  type SalesReportPaperWidth,
  type SalesReportTaxDisplayMode,
} from '@/lib/posSalesReportEngine';
import {
  exportThermalReportPdf,
  printSalesReportRawText,
} from '@/lib/posHardwareBridge';
import { loadElianaPosConfig } from '@/lib/posConfig';
import { formatMoney } from '@/lib/formatters';

export type SalesPrintScope = 'DIA_COMPLETO' | 'TURNO_ACTUAL';

export interface PosSalesPrintBuilderModalProps {
  open: boolean;
  onClose: () => void;
  fecha: string;
  cajaActual: string;
  impresoPor: string;
  currentSesionId?: string | null;
  cajasDisponibles?: string[];
  principalCajaNombre?: string | null;
  initialCajaFilter?: string;
  resolvedPaperWidthMm?: SalesReportPaperWidth;
  receiptPrinterRoute?: {
    direccion?: string;
    targetLanHost?: string | null;
    isLocalToCurrentTerminal?: boolean;
  };
  ordenesDia: SalesReportOrderInput[];
  devolucionesDia: SalesReportDevolucionInput[];
  abonosCreditoHoy?: SalesReportAbonoInput[];
}

const MODE_OPTIONS: Array<{ id: SalesReportMode; label: string; desc: string }> = [
  {
    id: 'POR_CAJA',
    label: 'Por Caja',
    desc: 'Resumido por comprobante o detallado por caja con insumos.',
  },
  {
    id: 'POR_INSUMO',
    label: 'Por Insumo',
    desc: 'Consolidado global sin repetir platos, menús ni grupos.',
  },
  {
    id: 'POR_CANAL',
    label: 'Por Canal',
    desc: 'Salón Mesas, Mostrador Para Llevar y Domicilios.',
  },
  {
    id: 'POR_METODO_PAGO',
    label: 'Por Método de Pago',
    desc: 'Agrupado por medio; Pago Mixto sin duplicar cantidades.',
  },
];

export default function PosSalesPrintBuilderModal({
  open,
  onClose,
  fecha,
  cajaActual,
  impresoPor,
  currentSesionId = null,
  cajasDisponibles = [],
  principalCajaNombre = null,
  initialCajaFilter = 'TODAS',
  resolvedPaperWidthMm,
  receiptPrinterRoute,
  ordenesDia,
  devolucionesDia,
  abonosCreditoHoy = [],
}: PosSalesPrintBuilderModalProps) {
  const anchoMm: SalesReportPaperWidth = useMemo(() => {
    if (resolvedPaperWidthMm === 58 || resolvedPaperWidthMm === 80) {
      return resolvedPaperWidthMm;
    }
    try {
      const cfg = loadElianaPosConfig();
      return cfg.anchoTicketMm === 80 ? 80 : 58;
    } catch {
      return 58;
    }
  }, [resolvedPaperWidthMm]);

  const normalizedPrincipal = useMemo(
    () => String(principalCajaNombre || '').trim().toUpperCase(),
    [principalCajaNombre]
  );

  const cajaSelectOptions = useMemo(() => {
    const seen = new Set<string>();
    const specific: string[] = [];
    const candidates = [cajaActual, ...cajasDisponibles];
    for (const raw of candidates) {
      const name = String(raw || '').trim();
      if (!name) continue;
      const norm = name.toUpperCase();
      if (normalizedPrincipal && norm === normalizedPrincipal) continue;
      if (seen.has(norm)) continue;
      seen.add(norm);
      specific.push(name);
    }
    specific.sort((a, b) => a.localeCompare(b));
    return specific;
  }, [cajaActual, cajasDisponibles, normalizedPrincipal]);

  const initialCajaSelectionKey = useMemo(() => {
    const init = String(initialCajaFilter || '').trim();
    if (!init || init.toUpperCase() === 'TODAS') return 'TODAS';
    if (normalizedPrincipal && init.toUpperCase() === normalizedPrincipal) {
      return 'SOLO_PRINCIPAL';
    }
    return `CAJA:${init}`;
  }, [initialCajaFilter, normalizedPrincipal]);

  const [scope, setScope] = useState<SalesPrintScope>('DIA_COMPLETO');
  const [cajaSelectionKey, setCajaSelectionKey] = useState<string>(initialCajaSelectionKey);
  const [mode, setMode] = useState<SalesReportMode>('POR_CAJA');
  const [cajaDetail, setCajaDetail] = useState<SalesReportCajaDetail>('RESUMIDO');
  const [canalDetail, setCanalDetail] = useState<SalesReportCanalDetail>('SOLO_COMPROBANTES');
  const [metodoDetail, setMetodoDetail] = useState<SalesReportMetodoDetail>('COMPROBANTES_Y_VALOR');
  const [taxDisplayMode, setTaxDisplayMode] = useState<SalesReportTaxDisplayMode>('CON_IMPOCONSUMO');
  const [busyAction, setBusyAction] = useState<'PRINT' | 'PDF' | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const cajaFilter: SalesReportCajaFilter = useMemo(() => {
    if (cajaSelectionKey === 'TODAS') {
      return { mode: 'TODAS', principalCajaNombre };
    }
    if (cajaSelectionKey === 'SOLO_PRINCIPAL') {
      return { mode: 'SOLO_PRINCIPAL', principalCajaNombre };
    }
    return {
      mode: 'ESPECIFICA',
      cajaNombre: cajaSelectionKey.replace(/^CAJA:/, ''),
      principalCajaNombre,
    };
  }, [cajaSelectionKey, principalCajaNombre]);

  const handleSelectCaja = (nextKey: string) => {
    setCajaSelectionKey(nextKey);
    const actualNorm = String(cajaActual || '').trim().toUpperCase();
    const isCurrentCaja =
      (nextKey === 'SOLO_PRINCIPAL' && normalizedPrincipal === actualNorm) ||
      (nextKey.startsWith('CAJA:') && nextKey.slice(5).trim().toUpperCase() === actualNorm);
    if (!isCurrentCaja && scope === 'TURNO_ACTUAL') {
      setScope('DIA_COMPLETO');
    }
  };

  const handleSelectScope = (nextScope: SalesPrintScope) => {
    setScope(nextScope);
    if (nextScope === 'TURNO_ACTUAL') {
      const actualNorm = String(cajaActual || '').trim().toUpperCase();
      if (normalizedPrincipal && actualNorm === normalizedPrincipal) {
        setCajaSelectionKey('SOLO_PRINCIPAL');
      } else if (cajaActual) {
        setCajaSelectionKey(`CAJA:${cajaActual}`);
      }
    }
  };

  const scopedData = useMemo(() => {
    let ordenes = ordenesDia;
    let devoluciones = devolucionesDia;
    let abonos = abonosCreditoHoy;
    let scopeLabel = 'DIA COMPLETO';

    if (scope === 'TURNO_ACTUAL') {
      scopeLabel = currentSesionId ? 'TURNO ACTUAL' : `CAJA ${cajaActual}`;
      ordenes = ordenesDia.filter((o) =>
        currentSesionId
          ? o.sesion_caja_id === currentSesionId
          : (o.caja_nombre || cajaActual) === cajaActual
      );
      devoluciones = devolucionesDia.filter((d) =>
        currentSesionId
          ? d.sesion_caja_id === currentSesionId
          : (d.caja_nombre || cajaActual) === cajaActual
      );
      abonos = abonosCreditoHoy.filter((a) =>
        currentSesionId
          ? a.sesion_caja_id === currentSesionId
          : (a.caja_nombre || cajaActual) === cajaActual
      );
    }

    return { ordenes, devoluciones, abonos, scopeLabel };
  }, [scope, ordenesDia, devolucionesDia, abonosCreditoHoy, currentSesionId, cajaActual]);

  const headerInfo = useMemo(() => {
    try {
      const cfg = loadElianaPosConfig();
      return {
        nombreComercial: cfg.nombreComercial || undefined,
        nit: cfg.nit || undefined,
        direccion: cfg.direccion || undefined,
        telefono: cfg.telefono || undefined,
        subtituloComercial: cfg.subtituloComercial || undefined,
      };
    } catch {
      return undefined;
    }
  }, []);

  const report = useMemo(() => {
    const hora = new Date().toLocaleTimeString('es-CO', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return buildSalesReport({
      fecha,
      scopeLabel: scopedData.scopeLabel,
      impresoPor,
      cajaActual,
      cajaFilter,
      anchoMm,
      mode,
      cajaDetail,
      canalDetail,
      metodoDetail,
      taxDisplayMode,
      ordenes: scopedData.ordenes,
      devoluciones: scopedData.devoluciones,
      abonosCredito: scopedData.abonos,
      header: headerInfo,
      impresoHora: hora,
    });
  }, [
    fecha,
    scopedData,
    impresoPor,
    cajaActual,
    cajaFilter,
    anchoMm,
    mode,
    cajaDetail,
    canalDetail,
    metodoDetail,
    taxDisplayMode,
    headerInfo,
  ]);

  if (!open) return null;

  const handlePrintThermal = async () => {
    setBusyAction('PRINT');
    setFeedback(null);
    try {
      const res = await printSalesReportRawText({
        title: report.title,
        rawText: report.text,
        consecutivo: `REPORTE-${mode}-${fecha}`,
        anchoMm,
        printerIpOverride: receiptPrinterRoute?.direccion,
        targetLanHost: receiptPrinterRoute?.targetLanHost,
        isLocalToCurrentTerminal: receiptPrinterRoute?.isLocalToCurrentTerminal,
      });
      setFeedback(
        res.ok
          ? { ok: true, text: `Reporte enviado a impresora térmica (${anchoMm}mm).` }
          : { ok: false, text: res.error || 'No se pudo imprimir en la térmica.' }
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPdf = async () => {
    setBusyAction('PDF');
    setFeedback(null);
    try {
      const filename = `Ventas_${mode}_${anchoMm}mm_${fecha}.pdf`;
      const res = await exportThermalReportPdf({
        filename,
        rawText: report.text,
        anchoMm,
        consecutivo: `REPORTE-${mode}-${fecha}`,
        categoria: 'Cierres_y_Tickets',
      });
      setFeedback(
        res.ok
          ? {
              ok: true,
              text: res.savedToTauri
                ? `PDF ${anchoMm}mm guardado en carpeta local${res.path ? `: ${res.path}` : '.'}`
                : `PDF ${anchoMm}mm descargado correctamente.`,
            }
          : { ok: false, text: res.error || 'Error al generar el PDF.' }
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      data-pos-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label="Constructor de Impresión de Ventas"
      className="fixed inset-0 z-[10020] bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-white border border-zinc-300 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ReceiptText className="w-5 h-5 text-zinc-900 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-black uppercase tracking-wide text-zinc-950 truncate">
                Imprimir Reporte de Ventas
              </h3>
              <p className="text-[11px] text-zinc-600 truncate">
                {fecha} · {report.summary.cantidadComprobantesVenta + report.summary.cantidadConsumosInternos} comprobante(s) · {anchoMm}mm ({report.cols} cols)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 cursor-pointer"
            aria-label="Cerrar constructor de impresión"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body 2 Columnas con scroll independiente */}
        <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Columna Izquierda: Opciones */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-zinc-200 p-4 flex-1 min-h-0 overflow-y-auto space-y-4">
            {/* Alcance */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                1. Alcance
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'DIA_COMPLETO', label: 'Día completo' },
                    { id: 'TURNO_ACTUAL', label: 'Turno actual' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectScope(opt.id)}
                    className={`px-2 py-2 text-xs font-bold border cursor-pointer transition ${
                      scope === opt.id
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Caja (filtro transversal) */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                2. Caja
              </div>
              <select
                value={cajaSelectionKey}
                onChange={(e) => handleSelectCaja(e.target.value)}
                aria-label="Filtrar reporte por caja"
                className="w-full px-3 py-2 text-xs font-bold border border-zinc-300 bg-white text-zinc-900 outline-none focus:border-zinc-950 cursor-pointer"
              >
                <option value="TODAS">Todas las cajas</option>
                <option value="SOLO_PRINCIPAL">
                  Solo Caja Principal{principalCajaNombre ? ` (${principalCajaNombre})` : ''}
                </option>
                {cajaSelectOptions.map((c) => (
                  <option key={c} value={`CAJA:${c}`}>
                    {c}
                    {c === cajaActual ? ' (Esta PC)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Modo */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                3. Modo de Reporte
              </div>
              <div className="space-y-1.5">
                {MODE_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`w-full text-left px-3 py-2 border cursor-pointer transition ${
                      mode === m.id
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-50'
                    }`}
                  >
                    <div className="text-xs font-extrabold">{m.label}</div>
                    <div
                      className={`text-[10px] mt-0.5 ${
                        mode === m.id ? 'text-zinc-300' : 'text-zinc-500'
                      }`}
                    >
                      {m.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Sub-selector de nivel/desglose */}
            {mode === 'POR_CAJA' && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                  4. Nivel de Detalle
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'RESUMIDO', label: 'Resumido' },
                      { id: 'DETALLADO', label: 'Detallado' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setCajaDetail(sub.id)}
                      className={`px-2.5 py-2 text-xs font-bold border cursor-pointer ${
                        cajaDetail === sub.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mode === 'POR_CANAL' && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                  4. Sub-desglose por Canal
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      { id: 'SOLO_COMPROBANTES', label: 'Solo comprobantes' },
                      { id: 'COMPROBANTES_CON_DETALLE', label: 'Comprobantes con detalle' },
                      { id: 'INSUMOS_VENDIDOS', label: 'Insumos vendidos' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setCanalDetail(sub.id)}
                      className={`w-full text-left px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                        canalDetail === sub.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mode === 'POR_METODO_PAGO' && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-700">
                  4. Sub-desglose por Medio de Pago
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      { id: 'COMPROBANTES_Y_VALOR', label: 'Comprobantes y valor' },
                      { id: 'COMPROBANTES_CON_DETALLE', label: 'Comprobantes con detalle' },
                      { id: 'INSUMOS_CANTIDADES_Y_TOTAL', label: 'Insumos, cantidades y total' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setMetodoDetail(sub.id)}
                      className={`w-full text-left px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                        metodoDetail === sub.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Switch Impoconsumo en precios de insumos */}
            <div className="p-3 bg-amber-50 border border-amber-200 space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-950">
                Visualización de Impoconsumo
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTaxDisplayMode('CON_IMPOCONSUMO')}
                  className={`px-3 py-2 text-left text-xs font-bold border cursor-pointer ${
                    taxDisplayMode === 'CON_IMPOCONSUMO'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-amber-950 border-amber-300 hover:bg-amber-100/60'
                  }`}
                >
                  Con Impoconsumo incluido
                </button>
                <button
                  type="button"
                  onClick={() => setTaxDisplayMode('SIN_IMPOCONSUMO_BASE')}
                  className={`px-3 py-2 text-left text-xs font-bold border cursor-pointer ${
                    taxDisplayMode === 'SIN_IMPOCONSUMO_BASE'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-amber-950 border-amber-300 hover:bg-amber-100/60'
                  }`}
                >
                  Sin Impoconsumo (precio base)
                </button>
              </div>
              <p className="text-[10px] text-amber-900 leading-snug">
                Solo cambia la vista de precios unitarios y de línea (8% ÷ 1.08). El TOTAL GENERAL,
                los medios de pago y la discriminación fiscal son idénticos al peso.
              </p>
            </div>

            {/* Mini resumen numérico */}
            <div className="p-3 bg-zinc-50 border border-zinc-200 text-xs space-y-1 tabular-nums">
              <div className="flex justify-between font-bold text-zinc-900">
                <span>TOTAL GENERAL</span>
                <span>{formatMoney(report.summary.totalGeneral)}</span>
              </div>
              <div className="flex justify-between text-zinc-600 text-[11px]">
                <span>Abonos de cartera (aparte)</span>
                <span>{formatMoney(report.summary.abonosTotal)}</span>
              </div>
              <div className="flex justify-between text-zinc-600 text-[11px]">
                <span>Impoconsumo 8%</span>
                <span>{formatMoney(report.summary.impoconsumo8)}</span>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Vista previa en vivo */}
          <div className="lg:col-span-7 bg-zinc-200/80 flex flex-col min-h-0 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-zinc-300 bg-zinc-100 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="text-xs font-bold text-zinc-800">
                Vista previa en vivo ({report.previewLines.length} líneas · {report.cols}ch)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleExportPdf()}
                  className="px-3 py-1.5 bg-white hover:bg-zinc-50 border border-zinc-400 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  {busyAction === 'PDF' ? 'Generando...' : 'Guardar PDF'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handlePrintThermal()}
                  className="px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {busyAction === 'PRINT' ? 'Imprimiendo...' : 'Imprimir en Térmica'}
                </button>
              </div>
            </div>

            {feedback && (
              <div
                className={`mx-4 mt-2.5 px-3 py-2 border text-xs font-semibold flex items-center gap-2 shrink-0 ${
                  feedback.ok
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                {feedback.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">{feedback.text}</span>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto p-4 flex justify-center items-start">
              <div className="bg-white border border-zinc-300 shadow-md px-3 py-4 box-content">
                <pre
                  style={{
                    fontFamily:
                      "ui-monospace, 'Cascadia Mono', 'Consolas', 'Courier New', 'Liberation Mono', Menlo, Monaco, monospace",
                    width: `${report.cols}ch`,
                    minWidth: `${report.cols}ch`,
                    maxWidth: `${report.cols}ch`,
                    letterSpacing: '0px',
                    fontVariantLigatures: 'none',
                    fontFeatureSettings: '"liga" 0, "calt" 0',
                  }}
                  className="text-[11px] leading-[1.35] text-zinc-950 whitespace-pre overflow-x-hidden select-all m-0"
                >
                  {report.previewText}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

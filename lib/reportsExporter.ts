import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { loadElianaPosConfig } from '@/lib/posConfig';
import { formatDetailedSalesStripTicket, sendRawTicketOutput } from '@/lib/posHardwareBridge';

export type ReportPresetType =
  | 'ESTADO_RESULTADOS'
  | 'INFORME_COSTOS'
  | 'INFORME_GASTOS'
  | 'FLUJO_CAJA'
  | 'BALANCE_GENERAL'
  | 'AUXILIAR_PUC'
  | 'ANEXO_TRIBUTARIO'
  | 'CARTERA_CXP_CXC'
  | 'VENTAS_DETALLADAS'
  | 'CORTES_CAJA'
  | 'BITACORA_AUDITORIA'
  | 'PRODUCTOS_CONSUMOS'
  | 'COSTEO_MERMAS'
  | 'PERSONAL_PROPINAS'
  | 'CLIENTES_CARTERA';

export type ReportDetailLevel = 'RESUMIDO' | 'ESTANDAR' | 'FORENSE';

export interface ReportPayload {
  filtros: {
    desde: string;
    hasta: string;
    caja: string;
    usuario: string;
    turno: string;
    metodo: string;
    canal: string;
    tipo: ReportPresetType;
    nivel: ReportDetailLevel;
  };
  kpis: {
    facturasVentaCount: number;
    ventasBrutas: number;
    ventasNetas: number;
    totalEfectivo: number;
    totalDatafono: number;
    totalTransferencia: number;
    totalCredito: number;
    totalConsumoInterno: number;
    totalPropinas: number;
    totalDescuentos: number;
    totalDevoluciones: number;
    totalSalidasCaja: number;
    diferenciaCuadreAcumulada: number;
    totalMermasValor: number;
    alertasCriticas: number;
  };
  contabilidad?: {
    empresa?: any;
    periodos?: any[];
    balancePrueba: Array<{
      codigo: string;
      nombre: string;
      clase: string;
      naturaleza: string;
      debito: number;
      credito: number;
      saldo: number;
    }>;
    asientos: any[];
    estadoResultados: {
      ingresosBrutos: number;
      devolucionesVentas: number;
      ingresosNetos: number;
      costoInsumos: number;
      costoTurnosCocina: number;
      totalCostos: number;
      utilidadBruta: number;
      margenBrutoPct: number;
      gastoPersonalAdmin: number;
      gastoPersonalVentas: number;
      gastoArrendamientos: number;
      gastoServiciosTemporales: number;
      gastoMantenimiento: number;
      gastoDiversosMateriales: number;
      gastoFinanciero: number;
      totalGastosOperacionales: number;
      utilidadNeta: number;
      margenNetoPct: number;
    };
    flujoCaja: {
      entradasEfectivo: number;
      entradasBancos: number;
      salidasEgresosCE: number;
      salidasCajaMenorOperativa: number;
      salidasPrestamos: number;
      devolucionesEfectivo: number;
      flujoNetoPeriodo: number;
      egresosDetalle: any[];
    };
    balanceGeneral: {
      activos: Array<{ codigo: string; nombre: string; valor: number }>;
      pasivos: Array<{ codigo: string; nombre: string; valor: number }>;
      patrimonio: Array<{ codigo: string; nombre: string; valor: number }>;
      totalActivos: number;
      totalPasivos: number;
      totalPatrimonio: number;
    };
    anexoTributario: {
      impoconsumoGenerado: number;
      ivaGenerado: number;
      ivaEnCompras: number;
      retefuentePorPagar: number;
      reteicaPorPagar: number;
      documentosSoporte: any[];
      comprasConRetencion: any[];
    };
    carteraCxP: any[];
    prestamosCxC: any[];
  };
  ordenes: any[];
  sesiones: any[];
  salidas: any[];
  devoluciones: any[];
  auditoria: any[];
  creditos: any[];
  inventarioMovs: any[];
  costeoCocina: any[];
  hojaCosteo: any[];
  productosRanking: Array<{ nombre: string; categoria: string; cantidad: number; total: number }>;
  personalResumen: Array<{ nombre: string; facturas: number; ventas: number; propinas: number; consumos: number }>;
}

const REPORT_TITLES: Record<ReportPresetType, string> = {
  ESTADO_RESULTADOS: 'Estado de Resultados Integral (P&G — PUC 4D)',
  INFORME_COSTOS: 'Informe de Costos Directos e Insumos (PUC 6140 / 7205)',
  INFORME_GASTOS: 'Informe Detallado de Gastos Operativos (52xx) y Administrativos (51xx)',
  FLUJO_CAJA: 'Estado de Flujo de Caja (Efectivo y Bancos 1105/1110)',
  BALANCE_GENERAL: 'Balance General (Situación Financiera)',
  AUXILIAR_PUC: 'Balance de Prueba y Libro Auxiliar PUC (4 Dígitos)',
  ANEXO_TRIBUTARIO: 'Anexo Tributario DIAN (INC, IVA, Retefuente y DS)',
  CARTERA_CXP_CXC: 'Cartera CxP Proveedores y CxC / Préstamos',
  VENTAS_DETALLADAS: 'Ventas Detalladas por Factura, Caja y Turno',
  CORTES_CAJA: 'Cortes de Caja (X / Z) y Arqueos',
  BITACORA_AUDITORIA: 'Bitácora Diaria y Eventos Auditables',
  PRODUCTOS_CONSUMOS: 'Productos Vendidos, Consumos y Devoluciones',
  COSTEO_MERMAS: 'Hoja de Costos, Mermas e Inventario POS',
  PERSONAL_PROPINAS: 'Desempeño por Usuario / Mesero y Propinas',
  CLIENTES_CARTERA: 'Cartera, Créditos y Abonos',
};

function fmtCop(val: number): string {
  return '$' + Math.round(Number(val || 0)).toLocaleString('es-CO');
}

function fmtHora(iso?: string | null): string {
  if (!iso) return '--:--';
  try {
    return new Date(iso).toLocaleTimeString('es-CO', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

export function exportReportToPdf(data: ReportPayload): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const { filtros, kpis, contabilidad } = data;
  const title = REPORT_TITLES[filtros.tipo] || 'Informe Contable y Gerencial';

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 216, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  const empresaHeader =
    String((data as unknown as { empresa?: { razon_social?: string; nombre_comercial?: string } })?.empresa?.razon_social ||
      (data as unknown as { empresa?: { nombre_comercial?: string } })?.empresa?.nombre_comercial ||
      'ELIANA SUITE').trim().toUpperCase();
  doc.text(`${empresaHeader} — CONTABILIDAD`, 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`${title}  |  Nivel: ${filtros.nivel}`, 14, 18);
  doc.text(`Período: ${filtros.desde} a ${filtros.hasta}`, 14, 23);

  let nextY = 32;

  if (filtros.tipo === 'ESTADO_RESULTADOS' && contabilidad?.estadoResultados) {
    const er = contabilidad.estadoResultados as any;
    const bodyRows: any[] = [
      ['4140', 'Ingresos Operacionales Brutos (Restaurante)', fmtCop(er.ingresosBrutos), '100.0%'],
      ['4175', '(-) Devoluciones en Ventas', `-${fmtCop(er.devolucionesVentas)}`, ''],
      ['', 'INGRESOS OPERACIONALES NETOS', fmtCop(er.ingresosNetos), '100.0%'],
      ['6 / 7', '(-) COSTOS DIRECTOS DE VENTA Y PRODUCCIÓN', `-${fmtCop(er.totalCostos)}`, ''],
      ...(er.costosDirectosDetalle || []).map((c: any) => [c.cuentaPuc, `   • ${c.nombre}`, `-${fmtCop(c.total)}`, '']),
      ['', 'UTILIDAD BRUTA', fmtCop(er.utilidadBruta), `${er.margenBrutoPct}%`],
      ['52xx', '(-) GASTOS OPERATIVOS (VENTAS Y RESTAURANTE)', `-${fmtCop(er.totalGastosOperativos || 0)}`, ''],
      ...(er.gastosOperativosDetalle || []).map((c: any) => [c.cuentaPuc, `   • ${c.nombre}`, `-${fmtCop(c.total)}`, '']),
      ['51xx', '(-) GASTOS ADMINISTRATIVOS Y FIJOS', `-${fmtCop(er.totalGastosAdministrativos || 0)}`, ''],
      ...(er.gastosAdministrativosDetalle || []).map((c: any) => [c.cuentaPuc, `   • ${c.nombre}`, `-${fmtCop(c.total)}`, '']),
      ['', 'RESULTADO NETO DEL EJERCICIO (3605)', fmtCop(er.utilidadNeta), `${er.margenNetoPct}%`],
    ];
    autoTable(doc, {
      startY: nextY,
      head: [['Cuenta PUC', 'Concepto Estado de Resultados', 'Valor ($ COP)', '%']],
      body: bodyRows,
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if ((filtros.tipo === 'INFORME_COSTOS' || filtros.tipo === 'INFORME_GASTOS') && contabilidad?.estadoResultados) {
    const er = contabilidad.estadoResultados as any;
    const rowsList =
      filtros.tipo === 'INFORME_COSTOS'
        ? er.costosDirectosDetalle || []
        : [...(er.gastosOperativosDetalle || []), ...(er.gastosAdministrativosDetalle || [])];
    autoTable(doc, {
      startY: nextY,
      head: [['Grupo / PUC', 'Categoría', 'Facturas (DS)', 'Caja POS (RC)', 'Total ($ COP)']],
      body: rowsList.map((c: any) => [
        `${c.grupoContable} (${c.cuentaPuc})`,
        c.nombre,
        fmtCop(c.totalFacturas),
        fmtCop(c.totalCajaPos),
        fmtCop(c.total),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'FLUJO_CAJA' && contabilidad?.flujoCaja) {
    const fc = contabilidad.flujoCaja;
    autoTable(doc, {
      startY: nextY,
      head: [['Concepto de Flujo de Efectivo (1105 + 1110)', 'Valor ($ COP)']],
      body: [
        ['(+) Entradas en Efectivo (Caja 1105)', fmtCop(fc.entradasEfectivo)],
        ['(+) Entradas en Bancos / Datáfonos / Transf. (1110)', fmtCop(fc.entradasBancos)],
        ['(-) Pagos a Proveedores vía Comprobantes de Egreso (CE)', `-${fmtCop(fc.salidasEgresosCE)}`],
        ['(-) Salidas Operativas de Caja Menor (Insumos/Gastos/Turnos)', `-${fmtCop(fc.salidasCajaMenorOperativa)}`],
        ['(-) Desembolsos por Préstamos Empleados / Socios (1365 / 1325)', `-${fmtCop(fc.salidasPrestamos)}`],
        ['(-) Devoluciones en Efectivo', `-${fmtCop(fc.devolucionesEfectivo)}`],
        ['FLUJO NETO DE EFECTIVO DEL PERÍODO', fmtCop(fc.flujoNetoPeriodo)],
      ],
      styles: { fontSize: 9, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'BALANCE_GENERAL' && contabilidad?.balanceGeneral) {
    const bg = contabilidad.balanceGeneral;
    autoTable(doc, {
      startY: nextY,
      head: [['PUC', 'Activos', 'Valor ($ COP)']],
      body: [
        ...bg.activos.map((a) => [a.codigo, a.nombre, fmtCop(a.valor)]),
        ['', 'TOTAL ACTIVOS', fmtCop(bg.totalActivos)],
      ],
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
    nextY = (doc as any).lastAutoTable?.finalY + 6;
    autoTable(doc, {
      startY: nextY,
      head: [['PUC', 'Pasivos y Patrimonio', 'Valor ($ COP)']],
      body: [
        ...bg.pasivos.map((p) => [p.codigo, p.nombre, fmtCop(p.valor)]),
        ['', 'TOTAL PASIVOS', fmtCop(bg.totalPasivos)],
        ...bg.patrimonio.map((pt) => [pt.codigo, pt.nombre, fmtCop(pt.valor)]),
        ['', 'TOTAL PASIVO + PATRIMONIO', fmtCop(bg.totalPasivos + bg.totalPatrimonio)],
      ],
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [51, 65, 85] },
    });
  } else if (filtros.tipo === 'AUXILIAR_PUC' && contabilidad?.balancePrueba) {
    autoTable(doc, {
      startY: nextY,
      head: [['PUC', 'Cuenta Contable', 'Clase', 'Débitos', 'Créditos', 'Saldo']],
      body: contabilidad.balancePrueba.map((b) => [
        b.codigo,
        b.nombre,
        b.clase,
        fmtCop(b.debito),
        fmtCop(b.credito),
        fmtCop(b.saldo),
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'ANEXO_TRIBUTARIO' && contabilidad?.anexoTributario) {
    const at = contabilidad.anexoTributario;
    autoTable(doc, {
      startY: nextY,
      head: [['Concepto Tributario DIAN', 'Cuenta PUC', 'Valor ($ COP)']],
      body: [
        ['Impoconsumo Generado en Ventas (8%)', '2495', fmtCop(at.impoconsumoGenerado)],
        ['IVA Generado en Ventas', '2408', fmtCop(at.ivaGenerado)],
        ['IVA Pagado en Compras (Informativo / Mayor Valor Costo)', '—', fmtCop(at.ivaEnCompras)],
        ['Retención en la Fuente Practicada por Pagar (F.350)', '2365', fmtCop(at.retefuentePorPagar)],
        ['ReteICA Practicado por Pagar', '2368', fmtCop(at.reteicaPorPagar)],
        ['Documentos Soporte Emitidos (No Resp. IVA)', 'DS', String(at.documentosSoporte.length)],
      ],
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'CARTERA_CXP_CXC' && contabilidad) {
    autoTable(doc, {
      startY: nextY,
      head: [['Fecha', 'Factura', 'Proveedor (CxP)', 'Estado', 'Total', 'Pagado', 'Saldo']],
      body: contabilidad.carteraCxP.map((c) => [
        c.fecha,
        c.numero_factura,
        c.proveedor,
        c.estado_pago,
        fmtCop(c.valor_total),
        fmtCop(c.valor_pagado),
        fmtCop(c.saldo_pendiente),
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else {
    autoTable(doc, {
      startY: nextY,
      head: [['Indicador', 'Valor', 'Indicador', 'Valor']],
      body: [
        ['Facturas Venta', String(kpis.facturasVentaCount), 'Ventas Brutas', fmtCop(kpis.ventasBrutas)],
        ['Efectivo', fmtCop(kpis.totalEfectivo), 'Ventas Netas (-Dev)', fmtCop(kpis.ventasNetas)],
        ['Datáfono', fmtCop(kpis.totalDatafono), 'Devoluciones', fmtCop(kpis.totalDevoluciones)],
        ['Transferencias', fmtCop(kpis.totalTransferencia), 'Salidas Caja Menor', fmtCop(kpis.totalSalidasCaja)],
      ],
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    });
    nextY = (doc as any).lastAutoTable?.finalY + 6;
    if (filtros.tipo === 'VENTAS_DETALLADAS') {
      autoTable(doc, {
        startY: nextY,
        head: [['Factura', 'Fecha / Hora', 'Caja', 'Cajero / Mesero', 'Medio', 'Total']],
        body: data.ordenes.map((o) => [
          o.consecutivo,
          `${o.fecha || ''} ${fmtHora(o.pagado_at || o.updated_at)}`,
          o.caja_nombre || '-',
          `${o.cajero_nombre || '-'} / ${o.mesero_nombre || 'N/A'}`,
          o.metodo_pago || '-',
          fmtCop(o.gran_total),
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
    } else if (filtros.tipo === 'CORTES_CAJA') {
      autoTable(doc, {
        startY: nextY,
        head: [['Fecha', 'Turno', 'Caja', 'Cajero', 'Base', 'Ventas POS', 'Contado', 'Dif. Cuadre']],
        body: data.sesiones.map((s) => [
          s.fecha,
          `#${s.numero_turno || 1}`,
          s.caja_nombre,
          s.cajero_nombre,
          fmtCop(s.efectivo_inicial),
          fmtCop(s.venta_pos),
          fmtCop(s.efectivo_cierre),
          fmtCop(s.diferencia_cuadre),
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
    } else if (filtros.tipo === 'BITACORA_AUDITORIA') {
      autoTable(doc, {
        startY: nextY,
        head: [['Fecha', 'Riesgo', 'Evento', 'Caja', 'Usuario', 'Valor', 'Descripción']],
        body: data.auditoria.map((a) => [
          a.fecha,
          a.nivel_riesgo || 'BAJO',
          a.tipo_alerta || '-',
          a.caja_nombre || '-',
          a.usuario_cajero || '-',
          fmtCop(a.valor_afectado),
          String(a.descripcion || '').slice(0, 80),
        ]),
        styles: { fontSize: 7.2, cellPadding: 1.6 },
        headStyles: { fillColor: [127, 29, 29] },
      });
    } else if (filtros.tipo === 'PRODUCTOS_CONSUMOS') {
      autoTable(doc, {
        startY: nextY,
        head: [['Producto', 'Categoría', 'Cantidad', 'Total']],
        body: data.productosRanking.map((p) => [p.nombre, p.categoria, String(p.cantidad), fmtCop(p.total)]),
        styles: { fontSize: 8, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
    } else if (filtros.tipo === 'COSTEO_MERMAS') {
      autoTable(doc, {
        startY: nextY,
        head: [['Fecha', 'Tipo', 'Insumo', 'Cant.', 'Valor Total']],
        body: data.costeoCocina.map((c) => [c.fecha, c.tipo, c.nombre_insumo, `${c.cantidad} ${c.unidad || ''}`, fmtCop(c.valor_total)]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
    } else if (filtros.tipo === 'PERSONAL_PROPINAS') {
      autoTable(doc, {
        startY: nextY,
        head: [['Colaborador', 'Tickets', 'Ventas', 'Propinas', 'Consumos']],
        body: data.personalResumen.map((p) => [p.nombre, String(p.facturas), fmtCop(p.ventas), fmtCop(p.propinas), fmtCop(p.consumos)]),
        styles: { fontSize: 8.5, cellPadding: 2 },
        headStyles: { fillColor: [15, 23, 42] },
      });
    }
  }

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`ELIANA SUITE — Generado ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`, 14, 272);
    doc.text(`Página ${i} de ${pageCount}`, 182, 272);
  }

  doc.save(`Informe_LaFinca_${filtros.tipo}_${filtros.desde}_a_${filtros.hasta}.pdf`);
}

export function exportReportToExcel(data: ReportPayload): void {
  const wb = XLSX.utils.book_new();
  const { filtros, contabilidad } = data;

  if (contabilidad?.estadoResultados) {
    const er = contabilidad.estadoResultados as any;
    const erRows: any[] = [
      { PUC: '4140', Concepto: 'Ingresos Operacionales Brutos', Valor: er.ingresosBrutos },
      { PUC: '4175', Concepto: '(-) Devoluciones en Ventas', Valor: -er.devolucionesVentas },
      { PUC: '', Concepto: 'INGRESOS NETOS', Valor: er.ingresosNetos },
      ...(er.costosDirectosDetalle || []).map((c: any) => ({
        PUC: c.cuentaPuc,
        Concepto: `Costo: ${c.nombre}`,
        Valor: -c.total,
      })),
      { PUC: '', Concepto: 'UTILIDAD BRUTA', Valor: er.utilidadBruta },
      ...(er.gastosOperativosDetalle || []).map((c: any) => ({
        PUC: c.cuentaPuc,
        Concepto: `Gasto Operativo: ${c.nombre}`,
        Valor: -c.total,
      })),
      ...(er.gastosAdministrativosDetalle || []).map((c: any) => ({
        PUC: c.cuentaPuc,
        Concepto: `Gasto Admin: ${c.nombre}`,
        Valor: -c.total,
      })),
      { PUC: '3605', Concepto: 'UTILIDAD NETA DEL EJERCICIO', Valor: er.utilidadNeta },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(erRows), 'Estado_Resultados');

    const soportesSheet: any[] = [];
    for (const c of [
      ...(er.costosDirectosDetalle || []),
      ...(er.gastosOperativosDetalle || []),
      ...(er.gastosAdministrativosDetalle || []),
      ...(er.cuentasPorCobrarDetalle || []),
    ]) {
      for (const s of c.soportes || []) {
        soportesSheet.push({
          Grupo: c.grupoContable,
          Categoria: c.nombre,
          PUC: c.cuentaPuc,
          Consecutivo_Sistema: s.consecutivoSistema,
          Tipo_Soporte: s.tipoSoporte,
          Fecha: s.fecha,
          Proveedor_Beneficiario: s.proveedor,
          Factura_Proveedor: s.numeroFactura,
          Descripcion: s.descripcion,
          Comprobante_Egreso: s.comprobanteEgreso || '',
          Valor: s.valorTotal,
        });
      }
    }
    if (soportesSheet.length > 0) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(soportesSheet), 'Soportes_Costos_Gastos');
    }
  }

  if (contabilidad?.balancePrueba?.length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(contabilidad.balancePrueba), 'Balance_Prueba_PUC');
  }
  if (contabilidad?.asientos?.length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(contabilidad.asientos), 'Asientos_PUC_4D');
  }
  if (contabilidad?.carteraCxP?.length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(contabilidad.carteraCxP), 'Cartera_CxP');
  }

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.ordenes.map((o) => ({
        Consecutivo: o.consecutivo,
        Fecha: o.fecha,
        Caja: o.caja_nombre,
        Cajero: o.cajero_nombre,
        Mesero: o.mesero_nombre || '',
        Metodo: o.metodo_pago,
        Total: Number(o.gran_total || 0),
      }))
    ),
    'Facturas_POS'
  );

  XLSX.writeFile(wb, `Informe_LaFinca_${filtros.tipo}_${filtros.desde}_a_${filtros.hasta}.xlsx`);
}

export async function exportReportToThermal(
  data: ReportPayload,
  usuarioImprime: string
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadElianaPosConfig();
  const raw = formatDetailedSalesStripTicket({
    fecha: `${data.filtros.desde} a ${data.filtros.hasta}`,
    scopeLabel: `${REPORT_TITLES[data.filtros.tipo]} (${data.filtros.nivel})`,
    impresoPor: usuarioImprime,
    cajaActual: data.filtros.caja,
    ordenes: data.ordenes,
    devoluciones: data.devoluciones,
    sesiones: data.sesiones,
  });
  const res = await sendRawTicketOutput(
    `INFORME ${data.filtros.tipo}`,
    raw,
    cfg,
    undefined,
    {
      categoria: 'Cierres_y_Tickets',
      consecutivo: `INF-${data.filtros.tipo}-${data.filtros.desde}`,
    },
    { allowDuplicate: true }
  );
  return { ok: res.ok, error: res.error };
}

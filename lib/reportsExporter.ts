import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { loadElianaPosConfig } from '@/lib/posConfig';
import {
  formatDetailedSalesStripTicket,
  sendRawTicketOutput,
} from '@/lib/posHardwareBridge';

export type ReportPresetType =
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
  const { filtros, kpis } = data;
  const title = REPORT_TITLES[filtros.tipo] || 'Informe Gerencial POS';

  // Encabezado corporativo
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 216, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('CARNES & ASADOS LA FINCA — CENTRO DE INFORMES', 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`${title}  |  Nivel: ${filtros.nivel}`, 14, 18);
  doc.text(
    `Rango: ${filtros.desde} a ${filtros.hasta}  |  Caja: ${filtros.caja}  |  Usuario: ${filtros.usuario}`,
    14,
    23
  );

  // Resumen KPI
  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 31,
    head: [['Indicador', 'Valor', 'Indicador', 'Valor']],
    body: [
      ['Facturas Venta', String(kpis.facturasVentaCount), 'Ventas Brutas', fmtCop(kpis.ventasBrutas)],
      ['Efectivo', fmtCop(kpis.totalEfectivo), 'Ventas Netas (-Dev)', fmtCop(kpis.ventasNetas)],
      ['Datáfono', fmtCop(kpis.totalDatafono), 'Devoluciones', fmtCop(kpis.totalDevoluciones)],
      ['Transferencias', fmtCop(kpis.totalTransferencia), 'Salidas Caja Menor', fmtCop(kpis.totalSalidasCaja)],
      ['Créditos', fmtCop(kpis.totalCredito), 'Consumos Internos', fmtCop(kpis.totalConsumoInterno)],
      ['Propinas', fmtCop(kpis.totalPropinas), 'Dif. Cuadre Turnos', fmtCop(kpis.diferenciaCuadreAcumulada)],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
  });

  let nextY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 6 : 85;

  // Cuerpo según tipo de informe
  if (filtros.tipo === 'VENTAS_DETALLADAS') {
    autoTable(doc, {
      startY: nextY,
      head: [['Factura', 'Fecha / Hora', 'Caja', 'Cajero / Mesero', 'Canal', 'Medio', 'Total']],
      body: data.ordenes.map((o) => [
        o.consecutivo,
        `${o.fecha || ''} ${fmtHora(o.pagado_at || o.updated_at)}`,
        o.caja_nombre || '-',
        `${o.cajero_nombre || '-'} / ${o.mesero_nombre || 'N/A'}`,
        o.canal_venta === 'SALON_MESA'
          ? `Mesa ${o.mesa_numero ?? ''}`
          : o.canal_venta === 'DOMICILIO'
            ? `Dom. ${o.cliente_nombre || ''}`
            : 'Mostrador',
        o.metodo_pago || '-',
        fmtCop(o.gran_total),
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });

    if (filtros.nivel !== 'RESUMIDO') {
      nextY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 6 : nextY + 20;
      const itemRows: string[][] = [];
      for (const o of data.ordenes) {
        for (const it of o.items || []) {
          if (it.estado_comanda === 'ANULADO') continue;
          itemRows.push([
            o.consecutivo,
            it.nombre_producto,
            String(it.cantidad),
            fmtCop(it.precio_unitario),
            fmtCop(it.subtotal),
          ]);
        }
      }
      if (itemRows.length > 0) {
        autoTable(doc, {
          startY: nextY,
          head: [['Factura', 'Producto / Insumo', 'Cant.', 'V. Unitario', 'Subtotal']],
          body: itemRows,
          styles: { fontSize: 7.5, cellPadding: 1.6 },
          headStyles: { fillColor: [51, 65, 85] },
        });
      }
    }
  } else if (filtros.tipo === 'CORTES_CAJA') {
    autoTable(doc, {
      startY: nextY,
      head: [['Fecha', 'Turno', 'Caja', 'Cajero', 'Base', 'Ventas POS', 'Salidas', 'Contado', 'Dif. Cuadre', 'Estado']],
      body: data.sesiones.map((s) => [
        s.fecha,
        `#${s.numero_turno || 1}`,
        s.caja_nombre,
        s.cajero_nombre,
        fmtCop(s.efectivo_inicial),
        fmtCop(s.venta_pos),
        fmtCop(s.total_salidas),
        fmtCop(s.efectivo_cierre),
        fmtCop(s.diferencia_cuadre),
        s.estado,
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'BITACORA_AUDITORIA') {
    autoTable(doc, {
      startY: nextY,
      head: [['Fecha / Hora', 'Riesgo', 'Tipo Alerta', 'Caja', 'Usuario', 'Valor', 'Descripción']],
      body: data.auditoria.map((a) => [
        `${a.fecha} ${fmtHora(a.created_at)}`,
        a.nivel_riesgo || 'BAJO',
        a.tipo_alerta || '-',
        a.caja_nombre || '-',
        a.usuario_cajero || '-',
        fmtCop(a.valor_afectado),
        String(a.descripcion || '').slice(0, 95),
      ]),
      styles: { fontSize: 7.2, cellPadding: 1.6 },
      headStyles: { fillColor: [127, 29, 29] },
    });
  } else if (filtros.tipo === 'PRODUCTOS_CONSUMOS') {
    autoTable(doc, {
      startY: nextY,
      head: [['Producto', 'Categoría', 'Cantidad Vendida', 'Total Facturado']],
      body: data.productosRanking.map((p) => [
        p.nombre,
        p.categoria,
        String(p.cantidad),
        fmtCop(p.total),
      ]),
      styles: { fontSize: 8, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'COSTEO_MERMAS') {
    autoTable(doc, {
      startY: nextY,
      head: [['Fecha', 'Tipo', 'Insumo / Producto', 'Categoría', 'Cant.', 'Valor Total', 'Observaciones']],
      body: data.costeoCocina.map((c) => [
        c.fecha,
        c.tipo,
        c.nombre_insumo,
        c.categoria || '-',
        `${c.cantidad} ${c.unidad || ''}`,
        fmtCop(c.valor_total),
        String(c.observaciones || '').slice(0, 60),
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'PERSONAL_PROPINAS') {
    autoTable(doc, {
      startY: nextY,
      head: [['Colaborador', 'Tickets', 'Ventas Facturadas', 'Propinas', 'Consumos Internos']],
      body: data.personalResumen.map((p) => [
        p.nombre,
        String(p.facturas),
        fmtCop(p.ventas),
        fmtCop(p.propinas),
        fmtCop(p.consumos),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  } else if (filtros.tipo === 'CLIENTES_CARTERA') {
    autoTable(doc, {
      startY: nextY,
      head: [['Fecha', 'Tipo', 'Cliente', 'Teléfono', 'Factura', 'Método', 'Caja', 'Monto']],
      body: data.creditos.map((cr) => [
        cr.fecha,
        cr.tipo,
        cr.cliente_nombre,
        cr.cliente_telefono || '-',
        cr.orden_consecutivo || '-',
        cr.metodo_pago || '-',
        cr.caja_nombre || '-',
        fmtCop(cr.monto),
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  }

  // Pie de página con paginación
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `ELIANA POS v1.6.0 — Generado ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`,
      14,
      272
    );
    doc.text(`Página ${i} de ${pageCount}`, 182, 272);
  }

  doc.save(`Informe_LaFinca_${filtros.tipo}_${filtros.desde}_a_${filtros.hasta}.pdf`);
}

export function exportReportToExcel(data: ReportPayload): void {
  const wb = XLSX.utils.book_new();
  const { filtros, kpis } = data;

  const kpiSheet = XLSX.utils.json_to_sheet([
    { Indicador: 'Rango', Valor: `${filtros.desde} a ${filtros.hasta}` },
    { Indicador: 'Filtro Caja', Valor: filtros.caja },
    { Indicador: 'Filtro Usuario', Valor: filtros.usuario },
    { Indicador: 'Facturas de Venta', Valor: kpis.facturasVentaCount },
    { Indicador: 'Ventas Brutas', Valor: kpis.ventasBrutas },
    { Indicador: 'Ventas Netas (-Devoluciones)', Valor: kpis.ventasNetas },
    { Indicador: 'Efectivo', Valor: kpis.totalEfectivo },
    { Indicador: 'Datáfono', Valor: kpis.totalDatafono },
    { Indicador: 'Transferencias', Valor: kpis.totalTransferencia },
    { Indicador: 'Créditos', Valor: kpis.totalCredito },
    { Indicador: 'Consumos Internos', Valor: kpis.totalConsumoInterno },
    { Indicador: 'Propinas', Valor: kpis.totalPropinas },
    { Indicador: 'Devoluciones', Valor: kpis.totalDevoluciones },
    { Indicador: 'Salidas Caja Menor', Valor: kpis.totalSalidasCaja },
    { Indicador: 'Diferencia Cuadre Turnos', Valor: kpis.diferenciaCuadreAcumulada },
    { Indicador: 'Mermas Cocina', Valor: kpis.totalMermasValor },
  ]);
  XLSX.utils.book_append_sheet(wb, kpiSheet, 'Resumen_KPI');

  const facturasRows = data.ordenes.map((o) => ({
    Consecutivo: o.consecutivo,
    Fecha: o.fecha,
    HoraPago: fmtHora(o.pagado_at || o.updated_at),
    Caja: o.caja_nombre,
    Cajero: o.cajero_nombre,
    Mesero: o.mesero_nombre || '',
    Canal: o.canal_venta,
    Mesa: o.mesa_numero || '',
    Cliente: o.cliente_nombre || '',
    Direccion: o.cliente_direccion || '',
    MetodoPago: o.metodo_pago,
    Efectivo: Number(o.pago_efectivo || 0),
    Datafono: Number(o.pago_datafono || 0),
    Transferencia: Number(o.pago_transferencia || 0),
    Credito: Number(o.pago_credito || 0),
    Propina: Number(o.propina || 0),
    Descuento: Number(o.descuento || 0),
    Total: Number(o.gran_total || 0),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(facturasRows), 'Facturas');

  const itemsRows: any[] = [];
  for (const o of data.ordenes) {
    for (const it of o.items || []) {
      if (it.estado_comanda === 'ANULADO') continue;
      itemsRows.push({
        Factura: o.consecutivo,
        Fecha: o.fecha,
        Caja: o.caja_nombre,
        Producto: it.nombre_producto,
        Categoria: it.categoria,
        Cantidad: Number(it.cantidad || 0),
        PrecioUnitario: Number(it.precio_unitario || 0),
        Subtotal: Number(it.subtotal || 0),
      });
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemsRows), 'Insumos_Vendidos');

  const turnosRows = data.sesiones.map((s) => ({
    Fecha: s.fecha,
    Turno: s.numero_turno,
    Caja: s.caja_nombre,
    Cajero: s.cajero_nombre,
    Estado: s.estado,
    TipoCierre: s.tipo_cierre || '',
    BaseInicial: Number(s.efectivo_inicial || 0),
    VentaPOS: Number(s.venta_pos || 0),
    Salidas: Number(s.total_salidas || 0),
    EfectivoContado: Number(s.efectivo_cierre || 0),
    DatafonosContados: Number(s.valor_datafonos || 0),
    TransferenciasContadas: Number(s.valor_otros_medios || 0),
    DiferenciaCuadre: Number(s.diferencia_cuadre || 0),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(turnosRows), 'Turnos_Cierres_XZ');

  const bitacoraRows = data.auditoria.map((a) => ({
    Fecha: a.fecha,
    Hora: fmtHora(a.created_at),
    NivelRiesgo: a.nivel_riesgo,
    TipoAlerta: a.tipo_alerta,
    Caja: a.caja_nombre,
    Usuario: a.usuario_cajero,
    AutorizadoPor: a.autorizado_por || '',
    Orden: a.orden_consecutivo || '',
    ValorAfectado: Number(a.valor_afectado || 0),
    Descripcion: a.descripcion,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bitacoraRows), 'Bitacora_Auditoria');

  const costeoRows = data.costeoCocina.map((c) => ({
    Fecha: c.fecha,
    Tipo: c.tipo,
    Insumo: c.nombre_insumo,
    Categoria: c.categoria,
    Cantidad: Number(c.cantidad || 0),
    Unidad: c.unidad,
    CostoUnitario: Number(c.costo_unitario || 0),
    ValorTotal: Number(c.valor_total || 0),
    Observaciones: c.observaciones || '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(costeoRows), 'Costeo_Mermas');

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

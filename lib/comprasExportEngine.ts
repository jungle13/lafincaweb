import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { formatMoney } from '@/lib/formatters';
import type { ComprasResponse } from '@/services/comprasService';

export type ComprasViewMode =
  | 'CATEGORIAS'
  | 'FACTURAS'
  | 'PROVEEDOR'
  | 'INSUMO'
  | 'INSUMO_DETALLE'
  | 'EGRESOS'
  | 'CARTERA';

export interface ComprasColumnConfig {
  id: string;
  label: string;
  visible: boolean;
}

export interface EgresoExportRow {
  consecutivo: string;
  fecha_pago: string;
  proveedor_nombre: string;
  medio_pago: string;
  banco_cuenta?: string | null;
  valor_total: number;
  estado: string;
  facturas_texto: string;
}

export function exportComprasExcel(params: {
  scope: 'VISTA_ACTUAL' | 'CONSOLIDADO_MES';
  mesNombre: string;
  viewMode: ComprasViewMode;
  data: ComprasResponse;
  egresos: EgresoExportRow[];
  visibleColumnIds?: string[];
}) {
  const { scope, mesNombre, viewMode, data, egresos } = params;
  const wb = XLSX.utils.book_new();

  const appendCategoriasSheet = () => {
    const rows: Array<Record<string, unknown>> = [];
    for (const cp of data.porCategoriaPrincipal) {
      rows.push({
        Nivel: 'CATEGORÍA PRINCIPAL',
        Categoria_Principal: cp.categoria_principal_nombre,
        Subcategoria: '-',
        Items: cp.num_items,
        Total_Causado: cp.total_causado,
        Total_Pagado: cp.total_pagado,
        Saldo_Pendiente: cp.saldo_pendiente,
      });
      for (const sub of cp.subcategorias) {
        rows.push({
          Nivel: 'Subcategoría',
          Categoria_Principal: cp.categoria_principal_nombre,
          Subcategoria: sub.subcategoria_nombre,
          Items: sub.num_items,
          Total_Causado: sub.total_causado,
          Total_Pagado: sub.total_pagado,
          Saldo_Pendiente: sub.saldo_pendiente,
        });
      }
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Por_Categorias');
  };

  const appendFacturasSheet = () => {
    const rows = data.facturas.map((f) => ({
      Fecha: f.fecha,
      Doc_Soporte: f.consecutivo_causacion || '-',
      Numero_Factura: f.numero_factura,
      Proveedor: f.proveedor,
      Clasificacion: f.categoria,
      Items: f.total_items,
      Total_Causado: f.valor_total,
      Total_Pagado: f.valor_pagado,
      Saldo_Pendiente: f.saldo_pendiente,
      Estado: f.estado_pago,
      Comprobante_Egreso: f.comprobante_egreso || '-',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Facturas');
  };

  const appendProveedorSheet = () => {
    const rows = data.porProveedor.map((p) => ({
      Proveedor: p.proveedor,
      Facturas: p.num_facturas,
      Total_Causado: p.total_causado,
      Total_Pagado: p.total_pagado,
      Saldo_Pendiente: p.saldo_pendiente,
      Ultima_Fecha: p.ultima_fecha,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Por_Proveedor');
  };

  const appendInsumoSheet = () => {
    const rows = data.insumos.map((i) => ({
      Insumo: i.nombre_insumo,
      Categoria_Principal: i.categoria_principal_nombre,
      Subcategoria: i.subcategoria_nombre,
      Unidad: i.unidad,
      Cantidad_Total: i.cantidad_total,
      Costo_Promedio: i.costo_promedio,
      Ultimo_Costo: i.ultimo_costo,
      Total_Dinero: i.total_dinero,
      Compras: i.num_compras,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Por_Insumo');
  };

  const appendEgresosSheet = () => {
    const rows = egresos.map((e) => ({
      Comprobante: e.consecutivo,
      Fecha_Pago: e.fecha_pago,
      Proveedor: e.proveedor_nombre,
      Medio_Pago: e.medio_pago,
      Cuenta_Banco: e.banco_cuenta || '-',
      Facturas: e.facturas_texto,
      Valor_Pagado: e.valor_total,
      Estado: e.estado,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Comprobantes_Egreso');
  };

  if (scope === 'CONSOLIDADO_MES') {
    const resumenRows = [
      {
        Mes: mesNombre,
        Total_Facturas: data.kpis.totalFacturas,
        Total_Items: data.kpis.totalItems,
        Total_Causado: data.kpis.totalDinero,
        Total_Pagado: data.kpis.totalPagado,
        Saldo_Por_Pagar: data.kpis.saldoPendiente,
      },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumenRows), 'Resumen_Mes');
    appendCategoriasSheet();
    appendFacturasSheet();
    appendProveedorSheet();
    appendInsumoSheet();
    appendEgresosSheet();
  } else {
    if (viewMode === 'CATEGORIAS') appendCategoriasSheet();
    else if (viewMode === 'PROVEEDOR') appendProveedorSheet();
    else if (viewMode === 'INSUMO') appendInsumoSheet();
    else if (viewMode === 'EGRESOS') appendEgresosSheet();
    else appendFacturasSheet();
  }

  const safeName = mesNombre.replace(/\s+/g, '_');
  const suffix = scope === 'CONSOLIDADO_MES' ? 'Consolidado' : viewMode;
  XLSX.writeFile(wb, `Facturas_Proveedores_${safeName}_${suffix}.xlsx`);
}

export function exportComprasPdf(params: {
  scope: 'VISTA_ACTUAL' | 'CONSOLIDADO_MES';
  mesNombre: string;
  viewMode: ComprasViewMode;
  data: ComprasResponse;
  egresos: EgresoExportRow[];
}) {
  const { scope, mesNombre, viewMode, data, egresos } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });

  doc.setFontSize(14);
  doc.text(`Facturas Proveedores — ${mesNombre}`, 40, 38);
  doc.setFontSize(9);
  doc.setTextColor(90);
  doc.text(
    `Total Causado: $${formatMoney(data.kpis.totalDinero)}   |   Pagado: $${formatMoney(data.kpis.totalPagado)}   |   Saldo Pendiente: $${formatMoney(data.kpis.saldoPendiente)}   |   Facturas: ${data.kpis.totalFacturas}`,
    40,
    54
  );
  doc.setTextColor(0);

  let startY = 70;

  const renderCategoriasTable = () => {
    doc.setFontSize(11);
    doc.text('Resumen por Categorías y Subcategorías', 40, startY);
    const bodyRows: Array<Array<string>> = [];
    for (const cp of data.porCategoriaPrincipal) {
      bodyRows.push([
        cp.categoria_principal_nombre,
        'TOTAL CATEGORÍA',
        String(cp.num_items),
        `$${formatMoney(cp.total_causado)}`,
        `$${formatMoney(cp.total_pagado)}`,
        `$${formatMoney(cp.saldo_pendiente)}`,
      ]);
      for (const s of cp.subcategorias) {
        bodyRows.push([
          '',
          `  • ${s.subcategoria_nombre}`,
          String(s.num_items),
          `$${formatMoney(s.total_causado)}`,
          `$${formatMoney(s.total_pagado)}`,
          `$${formatMoney(s.saldo_pendiente)}`,
        ]);
      }
    }
    autoTable(doc, {
      startY: startY + 8,
      head: [['Categoría Principal', 'Subcategoría', 'Ítems', 'Causado', 'Pagado', 'Por Pagar']],
      body: bodyRows,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [23, 23, 23] },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  };

  const renderFacturasTable = () => {
    if (startY > 460) {
      doc.addPage();
      startY = 40;
    }
    doc.setFontSize(11);
    doc.text('Listado de Facturas', 40, startY);
    autoTable(doc, {
      startY: startY + 8,
      head: [['Fecha', 'Doc. Soporte', 'Factura', 'Proveedor', 'Clasificación', 'Total', 'Pagado', 'Saldo', 'Estado', 'CE']],
      body: data.facturas.map((f) => [
        f.fecha,
        f.consecutivo_causacion || '-',
        f.numero_factura,
        f.proveedor,
        f.categoria,
        `$${formatMoney(f.valor_total)}`,
        `$${formatMoney(f.valor_pagado)}`,
        `$${formatMoney(f.saldo_pendiente)}`,
        f.estado_pago,
        f.comprobante_egreso || '-',
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [23, 23, 23] },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  };

  const renderProveedorTable = () => {
    if (startY > 460) {
      doc.addPage();
      startY = 40;
    }
    doc.setFontSize(11);
    doc.text('Resumen por Proveedor', 40, startY);
    autoTable(doc, {
      startY: startY + 8,
      head: [['Proveedor', 'Facturas', 'Total Causado', 'Total Pagado', 'Saldo Pendiente', 'Última Fecha']],
      body: data.porProveedor.map((p) => [
        p.proveedor,
        String(p.num_facturas),
        `$${formatMoney(p.total_causado)}`,
        `$${formatMoney(p.total_pagado)}`,
        `$${formatMoney(p.saldo_pendiente)}`,
        p.ultima_fecha,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [23, 23, 23] },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  };

  const renderInsumoTable = () => {
    if (startY > 460) {
      doc.addPage();
      startY = 40;
    }
    doc.setFontSize(11);
    doc.text('Resumen por Insumo', 40, startY);
    autoTable(doc, {
      startY: startY + 8,
      head: [['Insumo', 'Subcategoría', 'Cant. Total', 'Unidad', 'Costo Prom.', 'Último Costo', 'Total Compras']],
      body: data.insumos.map((i) => [
        i.nombre_insumo,
        i.subcategoria_nombre,
        String(Number(i.cantidad_total.toFixed(2))),
        i.unidad,
        `$${formatMoney(i.costo_promedio)}`,
        `$${formatMoney(i.ultimo_costo)}`,
        `$${formatMoney(i.total_dinero)}`,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [23, 23, 23] },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  };

  const renderEgresosTable = () => {
    if (startY > 460) {
      doc.addPage();
      startY = 40;
    }
    doc.setFontSize(11);
    doc.text('Comprobantes de Egreso', 40, startY);
    autoTable(doc, {
      startY: startY + 8,
      head: [['CE', 'Fecha', 'Proveedor', 'Medio', 'Facturas', 'Valor Pagado', 'Estado']],
      body: egresos.map((e) => [
        e.consecutivo,
        e.fecha_pago,
        e.proveedor_nombre,
        e.medio_pago,
        e.facturas_texto,
        `$${formatMoney(e.valor_total)}`,
        e.estado,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [23, 23, 23] },
    });
  };

  if (scope === 'CONSOLIDADO_MES') {
    renderCategoriasTable();
    renderProveedorTable();
    renderFacturasTable();
    renderInsumoTable();
    renderEgresosTable();
  } else {
    if (viewMode === 'CATEGORIAS') renderCategoriasTable();
    else if (viewMode === 'PROVEEDOR') renderProveedorTable();
    else if (viewMode === 'INSUMO') renderInsumoTable();
    else if (viewMode === 'EGRESOS') renderEgresosTable();
    else renderFacturasTable();
  }

  const safeName = mesNombre.replace(/\s+/g, '_');
  const suffix = scope === 'CONSOLIDADO_MES' ? 'Consolidado' : viewMode;
  doc.save(`Facturas_Proveedores_${safeName}_${suffix}.pdf`);
}

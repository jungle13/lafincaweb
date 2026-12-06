import { jsPDF } from 'jspdf';
import type { buildCountedTodayBoard } from '@/lib/costeoPosKeyboardEngine';
type CountedTodayBoard = ReturnType<typeof buildCountedTodayBoard>;
import { DEFAULT_COMPANY_NAME, formatLongSpanishDate } from '@/lib/pdfStandardReport';

export interface ExportContadosHoyPdfOptions {
  board: CountedTodayBoard;
  dateStr: string;
  columnsCount?: 3 | 4;
  companyName?: string;
}

function fmtMoney(n: number): string {
  return `$${Math.round(n || 0).toLocaleString('es-CO')}`;
}

/**
 * Exportación rápida horizontal en flujo continuo de 3 o 4 columnas para "Contados Hoy (F5)".
 * Apila cada sección diligenciada (Traslados -> Cocina Ap. -> Cocina Cie. -> Bodega -> Devoluc. -> Consumos -> Mermas)
 * una debajo de otra por columna hasta completar el alto útil de la hoja antes de pasar a la columna siguiente.
 */
export function generateContadosHoyMultiColPdf({
  board,
  dateStr,
  columnsCount = 4,
  companyName = DEFAULT_COMPANY_NAME,
}: ExportContadosHoyPdfOptions): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'letter',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 279.4 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 215.9 mm
  const marginX = 8;
  const marginTop = 10;
  const marginBottom = 10;
  const gapX = 4;
  const usableW = pageWidth - marginX * 2;
  const colW = (usableW - gapX * (columnsCount - 1)) / columnsCount;
  const headerBottomY = 23;
  const maxY = pageHeight - marginBottom;

  const activeSections = board.columns.filter((c) => c.items.length > 0);
  const dateLabel = formatLongSpanishDate(dateStr);
  const nowStr = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });

  const drawPageHeader = (pageNum: number) => {
    doc.setFillColor(17, 24, 39);
    doc.rect(marginX, marginTop - 2, usableW, 11, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`${companyName.toUpperCase()} — CONTADOS HOY (${columnsCount} COLUMNAS)`, marginX + 3, marginTop + 3.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `${dateLabel} · Corte ${nowStr} · Regs: ${board.totalMovements} · Total: ${fmtMoney(board.totalMovedCost)}`,
      marginX + 3,
      marginTop + 7.2
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(`Pág. ${pageNum}`, pageWidth - marginX - 3, marginTop + 5.2, { align: 'right' });

    // Líneas divisorias sutiles entre columnas
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.2);
    for (let c = 1; c < columnsCount; c++) {
      const lx = marginX + c * colW + (c - 0.5) * gapX;
      doc.line(lx, headerBottomY, lx, maxY);
    }
  };

  let pageNum = 1;
  let colIdx = 0;
  let cursorY = headerBottomY;
  drawPageHeader(pageNum);

  const advanceColumnOrPage = () => {
    colIdx += 1;
    if (colIdx >= columnsCount) {
      doc.addPage('letter', 'landscape');
      pageNum += 1;
      colIdx = 0;
      drawPageHeader(pageNum);
    }
    cursorY = headerBottomY;
  };

  const getColX = () => marginX + colIdx * (colW + gapX);

  const drawSectionHeader = (title: string, subtotal: number, isContinuation = false) => {
    const headerH = 5.8;
    if (cursorY + headerH + 6 > maxY) {
      advanceColumnOrPage();
    }
    const x = getColX();
    doc.setFillColor(243, 244, 246);
    doc.setDrawColor(209, 213, 219);
    doc.rect(x, cursorY, colW, headerH, 'FD');

    doc.setTextColor(17, 24, 39);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    const label = isContinuation ? `${title} (Cont.)` : title;
    doc.text(label.slice(0, 26), x + 1.5, cursorY + 4);
    doc.text(fmtMoney(subtotal), x + colW - 1.5, cursorY + 4, { align: 'right' });
    cursorY += headerH + 0.8;
  };

  if (activeSections.length === 0) {
    doc.setTextColor(107, 114, 128);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('No hay registros contados para esta fecha.', marginX, headerBottomY + 8);
    return doc;
  }

  for (const sec of activeSections) {
    drawSectionHeader(sec.title.toUpperCase(), sec.subtotalCost, false);

    for (const item of sec.items) {
      const rowH = item.unitsLabel ? 6.2 : 4.8;
      if (cursorY + rowH > maxY) {
        advanceColumnOrPage();
        drawSectionHeader(sec.title.toUpperCase(), sec.subtotalCost, true);
      }

      const x = getColX();
      doc.setTextColor(17, 24, 39);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      const maxNameW = colW - 24;
      const cleanName = doc.splitTextToSize(item.itemName, maxNameW)[0] || item.itemName;
      doc.text(cleanName, x + 1, cursorY + 3.2);

      doc.setFont('helvetica', 'bold');
      doc.text(fmtMoney(item.total), x + colW - 1, cursorY + 3.2, { align: 'right' });

      doc.setTextColor(75, 85, 99);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.1);
      const qtyLine = item.unitsLabel ? `${item.unitsLabel} · ${item.baseLabel}` : item.baseLabel;
      doc.text(qtyLine, x + 1, cursorY + (item.unitsLabel ? 5.6 : 4.2));

      doc.setDrawColor(243, 244, 246);
      doc.line(x, cursorY + rowH - 0.3, x + colW, cursorY + rowH - 0.3);
      cursorY += rowH;
    }

    cursorY += 3.2; // Espacio compacto antes de apilar la siguiente sección en la misma columna
  }

  return doc;
}

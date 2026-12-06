import * as XLSX from 'xlsx';
import type { CategoriaPrincipal, FacturaIAExtraida, InsumoCatalogoNormalizado } from '@/types/categorias';

export function buildMasterAIPrompt(
  principales: CategoriaPrincipal[],
  insumosCatalogo: InsumoCatalogoNormalizado[]
): string {
  const categoriasFactura = principales.filter((p) => p.aplica_factura_proveedor && p.activa);
  const categoriasTexto = categoriasFactura
    .map((p) => {
      const subs = (p.subcategorias || [])
        .filter((s) => s.activa)
        .map((s) => s.nombre)
        .join(', ');
      return `- ${p.nombre}: [${subs}]`;
    })
    .join('\n');

  const insumosFrecuentes = insumosCatalogo
    .filter((i) => i.activo)
    .slice(0, 80)
    .map((i) => `${i.nombre} (${i.unidad_medida} -> ${i.subcategoria_concepto || i.categoria})`)
    .join('; ');

  return [
    'Eres un asistente contable experto en extracción de facturas de proveedores para restaurante.',
    'Analiza los PDFs o imágenes de facturas adjuntas y extrae TODAS las facturas en un único bloque JSON válido.',
    '',
    'REGLAS ESTRICTAS:',
    '1. No incluyas impuestos ni retenciones separados; usa el costo unitario y valor total neto real por cada ítem de la factura.',
    '2. Cada ítem debe clasificarse con el nombre EXACTO de una de las Subcategorías válidas de la lista de abajo.',
    '3. Si un insumo coincide con el catálogo frecuente, usa exactamente ese nombre normalizado.',
    '4. Formato de fecha obligatorio: YYYY-MM-DD.',
    '5. Si una factura no tiene número visible, deja "numero_factura": null.',
    '6. Entrégame la respuesta en un archivo .json o en un bloque ```json ... ``` listo para descargar/copiar.',
    '',
    'CATEGORÍAS Y SUBCATEGORÍAS VÁLIDAS:',
    categoriasTexto || '- COSTO DIRECTO FACTURA PROVEEDOR: [Carnes y Proteínas, Frutas y Verduras, Granos y Harinas, Bebidas y Licores, Desechables y Empaques, Otros Insumos]',
    '',
    'CATÁLOGO DE INSUMOS FRECUENTES (Referencia):',
    insumosFrecuentes || 'Res, Cerdo, Pollo, Papa, Aceite, Arroz, Gaseosas, Empaques',
    '',
    'ESQUEMA JSON EXACTO REQUERIDO:',
    '```json',
    JSON.stringify(
      {
        facturas: [
          {
            fecha: '2026-12-05',
            numero_factura: 'FE-1042',
            proveedor: 'Distribuidora Ejemplo S.A.S.',
            nit: '900123456-1',
            observaciones: '',
            items: [
              {
                nombre_insumo: 'Punta de Anca',
                cantidad: 15,
                unidad: 'Kg',
                costo_unitario: 28000,
                valor_compra: 420000,
                subcategoria_nombre: 'Carnes y Proteínas',
              },
            ],
          },
        ],
      },
      null,
      2
    ),
    '```',
  ].join('\n');
}

function normalizeParsedFactura(raw: Record<string, unknown>): FacturaIAExtraida | null {
  const proveedor = String(raw.proveedor || raw.Proveedor || '').trim();
  if (!proveedor) return null;

  const rawFecha = String(raw.fecha || raw.Fecha || new Date().toISOString().slice(0, 10)).trim();
  const fecha = /^\d{4}-\d{2}-\d{2}/.test(rawFecha)
    ? rawFecha.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const numeroFactura = raw.numero_factura || raw.NumeroFactura || raw.factura || null;
  const nit = raw.nit || raw.NIT || null;
  const observaciones = raw.observaciones || raw.Observaciones || '';

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems
    .map((it: Record<string, unknown>) => {
      const nombreInsumo = String(it.nombre_insumo || it.insumo || it.concepto || '').trim();
      if (!nombreInsumo) return null;
      const cantidad = Number(it.cantidad || 1) || 1;
      const costoUnitario = Number(it.costo_unitario || it.costo || 0) || 0;
      const valorCompra = Number(it.valor_compra || it.total || cantidad * costoUnitario) || 0;
      const unidad = String(it.unidad || it.unidad_medida || 'Und').trim() || 'Und';
      const subcategoriaNombre = it.subcategoria_nombre || it.subcategoria || it.categoria || null;
      return {
        nombre_insumo: nombreInsumo,
        cantidad,
        unidad,
        costo_unitario: costoUnitario > 0 ? costoUnitario : cantidad > 0 ? Math.round(valorCompra / cantidad) : 0,
        valor_compra: valorCompra > 0 ? valorCompra : Math.round(cantidad * costoUnitario),
        subcategoria_nombre: subcategoriaNombre ? String(subcategoriaNombre).trim() : null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (items.length === 0) return null;

  return {
    fecha,
    numero_factura: numeroFactura ? String(numeroFactura).trim() : null,
    proveedor,
    nit: nit ? String(nit).trim() : null,
    observaciones: observaciones ? String(observaciones).trim() : '',
    items,
  };
}

function groupFlatRowsToFacturas(rows: Array<Record<string, unknown>>): FacturaIAExtraida[] {
  const map = new Map<string, FacturaIAExtraida>();
  for (const r of rows) {
    const proveedor = String(r.proveedor || r.Proveedor || '').trim();
    const fecha = String(r.fecha || r.Fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const numFac = String(r.numero_factura || r.NumeroFactura || r.factura || '').trim();
    const nombreInsumo = String(r.nombre_insumo || r.Insumo || r.insumo || r.concepto || '').trim();
    if (!proveedor || !nombreInsumo) continue;

    const key = `${fecha}__${proveedor.toLowerCase()}__${numFac.toLowerCase()}`;
    if (!map.has(key)) {
      map.set(key, {
        fecha,
        numero_factura: numFac || null,
        proveedor,
        nit: r.nit || r.NIT ? String(r.nit || r.NIT).trim() : null,
        observaciones: r.observaciones || r.Observaciones ? String(r.observaciones || r.Observaciones).trim() : '',
        items: [],
      });
    }

    const cant = Number(r.cantidad || r.Cantidad || 1) || 1;
    const costo = Number(r.costo_unitario || r.CostoUnitario || r.costo || 0) || 0;
    const total = Number(r.valor_compra || r.Total || r.total || cant * costo) || 0;
    map.get(key)!.items.push({
      nombre_insumo: nombreInsumo,
      cantidad: cant,
      unidad: String(r.unidad || r.Unidad || 'Und').trim() || 'Und',
      costo_unitario: costo > 0 ? costo : cant > 0 ? Math.round(total / cant) : 0,
      valor_compra: total > 0 ? total : Math.round(cant * costo),
      subcategoria_nombre: String(r.subcategoria_nombre || r.Subcategoria || r.subcategoria || r.categoria || '').trim() || null,
    });
  }
  return Array.from(map.values());
}

export function parseAIInvoiceBatchText(rawText: string): FacturaIAExtraida[] {
  const text = String(rawText || '').trim();
  if (!text) return [];

  // 1. Extraer bloque ```json ... ``` si viene embebido en respuesta de chat
  const jsonFence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = jsonFence ? jsonFence[1].trim() : text;

  try {
    const parsed = JSON.parse(candidate) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { facturas?: unknown[] }).facturas)
        ? (parsed as { facturas: unknown[] }).facturas
        : typeof parsed === 'object' && parsed !== null
          ? [parsed]
          : [];

    const normalized = arr
      .map((item) => (typeof item === 'object' && item !== null ? normalizeParsedFactura(item as Record<string, unknown>) : null))
      .filter((x): x is FacturaIAExtraida => Boolean(x));

    if (normalized.length > 0) return normalized;
  } catch {
    // Continuar a TSV / CSV si no es JSON válido
  }

  // 2. Fallback CSV / TSV
  const wb = XLSX.read(text, { type: 'string' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet]);
  return groupFlatRowsToFacturas(rows);
}

export function parseAIInvoiceBatchBuffer(buffer: ArrayBuffer): FacturaIAExtraida[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet]);
  return groupFlatRowsToFacturas(rows);
}

export function createAITemplateWorkbookBuffer(principales: CategoriaPrincipal[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const sampleRows = [
    {
      fecha: new Date().toISOString().slice(0, 10),
      numero_factura: 'FE-1001',
      proveedor: 'Distribuidora Ejemplo S.A.S.',
      nit: '900123456-1',
      nombre_insumo: 'Punta de Anca',
      subcategoria_nombre: 'Carnes y Proteínas',
      cantidad: 10,
      unidad: 'Kg',
      costo_unitario: 28000,
      valor_compra: 280000,
      observaciones: '',
    },
  ];
  const wsFacturas = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, wsFacturas, 'Facturas');

  const catRows: Array<{ Categoria_Principal: string; Subcategoria_Valida: string }> = [];
  for (const p of principales.filter((x) => x.aplica_factura_proveedor && x.activa)) {
    for (const s of (p.subcategorias || []).filter((sub) => sub.activa)) {
      catRows.push({
        Categoria_Principal: p.nombre,
        Subcategoria_Valida: s.nombre,
      });
    }
  }
  const wsCats = XLSX.utils.json_to_sheet(catRows);
  XLSX.utils.book_append_sheet(wb, wsCats, 'Subcategorias_Validas');

  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

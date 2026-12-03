import { supabase } from '@/lib/supabase';

export interface CompraDetalleItem {
  id: string;
  compra_id: string;
  insumo_id: string | null;
  fecha: string;
  numero_factura: string;
  proveedor: string;
  categoria: string;
  nombre_insumo: string;
  detalle: string;
  cantidad: number;
  unidad: string;
  costo_unitario: number;
  valor_compra: number;
  origen: string;
  observaciones: string;
}

export interface CompraFacturaGroup {
  id: string;
  fecha: string;
  numero_factura: string;
  consecutivo_causacion?: string | null;
  proveedor: string;
  categoria: string;
  valor_total: number;
  total_items: number;
  origen: string;
  observaciones: string;
  estado_pago: 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
  valor_pagado: number;
  saldo_pendiente: number;
  fecha_pago: string | null;
  comprobante_egreso: string | null;
  tipo_documento?: string;
  subtotal_base?: number;
  valor_iva?: number;
  valor_inc?: number;
  descuento_nc?: number;
  valor_retefuente?: number;
  valor_reteica?: number;
  puc_causacion?: string;
  puc_pasivo?: string;
  items: CompraDetalleItem[];
}

export interface CompraInsumoGroup {
  nombre_insumo: string;
  categoria: string;
  unidad: string;
  cantidad_total: number;
  costo_promedio: number;
  ultimo_costo: number;
  total_dinero: number;
  num_compras: number;
  proveedores: string[];
  ultima_fecha: string;
}

export interface CategoriaKPI {
  categoria: string;
  numCompras: number;
  totalDinero: number;
  porcentaje: number;
}

export interface ComprasKPIs {
  totalFacturas: number;
  totalDinero: number;
  totalItems: number;
  totalPagado?: number;
  totalPendiente?: number;
  facturasPagadas?: number;
  facturasParciales?: number;
  categorias: CategoriaKPI[];
}

export interface MesComprasResumen {
  periodo_id: string;
  nombre: string;
  total_facturas: number;
  total_dinero: number;
  total_items: number;
  ultima_fecha?: string;
}

export interface ComprasResponse {
  success: boolean;
  kpis: ComprasKPIs;
  facturas: CompraFacturaGroup[];
  insumos: CompraInsumoGroup[];
  lineas: CompraDetalleItem[];
  proveedores: string[];
  categorias: string[];
  fechas: string[];
  error?: string;
}

export async function fetchComprasData(periodoId: string = 'per-2026-10'): Promise<ComprasResponse> {
  try {
    // 1 & 2. Obtener compras y detalles en paralelo para acelerar respuesta
    let qFacturas = supabase.from('compras').select('*').order('fecha', { ascending: false });
    let qDetalles = supabase.from('compras_detalle').select('*').order('fecha', { ascending: false });
    if (periodoId && periodoId !== 'TODOS') {
      qFacturas = qFacturas.eq('periodo_id', periodoId);
      qDetalles = qDetalles.eq('periodo_id', periodoId);
    }
    const [
      { data: facturasData, error: errF },
      { data: detallesData, error: errD }
    ] = await Promise.all([qFacturas, qDetalles]);

    if (errF) throw errF;
    if (errD) throw errD;

    const lineas: CompraDetalleItem[] = (detallesData || []).map((d) => ({
      id: d.id,
      compra_id: d.compra_id,
      insumo_id: d.insumo_id,
      fecha: d.fecha,
      numero_factura: d.numero_factura || 'S/N',
      proveedor: d.proveedor || 'Proveedor General',
      categoria: d.categoria || 'Otros Insumos y Servicios',
      nombre_insumo: d.nombre_insumo || 'Insumo',
      detalle: d.detalle || d.nombre_insumo,
      cantidad: Number(d.cantidad || 0),
      unidad: d.unidad || 'Kg',
      costo_unitario: Number(d.costo_unitario || 0),
      valor_compra: Number(d.valor_compra || 0),
      origen: d.origen || '',
      observaciones: d.observaciones || '',
    }));

    // Agrupar ítems por compra_id para las facturas
    const itemsByCompraId = new Map<string, CompraDetalleItem[]>();
    lineas.forEach((item) => {
      if (!itemsByCompraId.has(item.compra_id)) {
        itemsByCompraId.set(item.compra_id, []);
      }
      itemsByCompraId.get(item.compra_id)!.push(item);
    });

    const facturas: CompraFacturaGroup[] = (facturasData || []).map((f) => {
      const items = itemsByCompraId.get(f.id) || [];
      const valorTotal = Number(f.valor_total || 0);
      const rawEstado = String(f.estado_pago || 'PENDIENTE').toUpperCase();
      const estadoPago: 'PENDIENTE' | 'PARCIAL' | 'PAGADO' =
        rawEstado === 'PAGADO' || rawEstado === 'PARCIAL' ? rawEstado : 'PENDIENTE';
      const valorPagado =
        estadoPago === 'PAGADO'
          ? (Number(f.valor_pagado || 0) > 0 ? Number(f.valor_pagado) : valorTotal)
          : estadoPago === 'PARCIAL'
            ? Number(f.valor_pagado || 0)
            : 0;
      return {
        id: f.id,
        fecha: f.fecha,
        numero_factura: f.numero_factura || 'S/N',
        consecutivo_causacion: f.consecutivo_causacion || null,
        proveedor: f.proveedor || 'Proveedor General',
        categoria: f.categoria || (items[0]?.categoria ?? 'Varios'),
        valor_total: valorTotal,
        total_items: items.length || f.total_items || 0,
        origen: f.origen || (items[0]?.origen ?? ''),
        observaciones: f.observaciones || '',
        estado_pago: estadoPago,
        valor_pagado: valorPagado,
        saldo_pendiente: Math.max(0, valorTotal - valorPagado),
        fecha_pago: f.fecha_pago || null,
        comprobante_egreso: f.comprobante_egreso || null,
        tipo_documento: f.tipo_documento || 'FACTURA_ELECTRONICA',
        subtotal_base: Number(f.subtotal_base ?? valorTotal),
        valor_iva: Number(f.valor_iva || 0),
        valor_inc: Number(f.valor_inc || 0),
        descuento_nc: Number(f.descuento_nc || 0),
        valor_retefuente: Number(f.valor_retefuente || 0),
        valor_reteica: Number(f.valor_reteica || 0),
        puc_causacion: f.puc_causacion || '6140',
        puc_pasivo: f.puc_pasivo || '2205',
        items,
      };
    });

    // 3. Agrupación por Insumo
    const insumosMap = new Map<string, {
      nombre_insumo: string;
      categoria: string;
      unidad: string;
      cantidad_total: number;
      total_dinero: number;
      num_compras: number;
      proveedores: Set<string>;
      ultima_fecha: string;
      ultimo_costo: number;
    }>();

    lineas.forEach((item) => {
      const key = item.nombre_insumo;
      if (!insumosMap.has(key)) {
        insumosMap.set(key, {
          nombre_insumo: item.nombre_insumo,
          categoria: item.categoria,
          unidad: item.unidad,
          cantidad_total: 0,
          total_dinero: 0,
          num_compras: 0,
          proveedores: new Set(),
          ultima_fecha: item.fecha,
          ultimo_costo: item.costo_unitario,
        });
      }

      const entry = insumosMap.get(key)!;
      entry.cantidad_total += item.cantidad;
      entry.total_dinero += item.valor_compra;
      entry.num_compras += 1;
      entry.proveedores.add(item.proveedor);

      if (item.fecha >= entry.ultima_fecha) {
        entry.ultima_fecha = item.fecha;
        entry.ultimo_costo = item.costo_unitario;
      }
    });

    const insumos: CompraInsumoGroup[] = Array.from(insumosMap.values())
      .map((i) => ({
        nombre_insumo: i.nombre_insumo,
        categoria: i.categoria,
        unidad: i.unidad,
        cantidad_total: i.cantidad_total,
        costo_promedio: i.cantidad_total > 0 ? Math.round(i.total_dinero / i.cantidad_total) : i.ultimo_costo,
        ultimo_costo: i.ultimo_costo,
        total_dinero: i.total_dinero,
        num_compras: i.num_compras,
        proveedores: Array.from(i.proveedores),
        ultima_fecha: i.ultima_fecha,
      }))
      .sort((a, b) => b.total_dinero - a.total_dinero);

    // 4. KPIs y Categorías
    const totalFacturas = facturas.length;
    const totalItems = lineas.length;
    const totalDinero = facturas.reduce((acc, f) => acc + f.valor_total, 0);

    const catTotalsMap = new Map<string, { numCompras: number; totalDinero: number }>();
    lineas.forEach((item) => {
      const cat = item.categoria;
      if (!catTotalsMap.has(cat)) {
        catTotalsMap.set(cat, { numCompras: 0, totalDinero: 0 });
      }
      const c = catTotalsMap.get(cat)!;
      c.numCompras += 1;
      c.totalDinero += item.valor_compra;
    });

    // Categorías ordenadas según imagen oficial (Costos Directos / Materia Prima)
    const orderCat = [
      'Carnes y Proteínas',
      'Verduras y Frutas',
      'Granos y Harinas',
      'Desechables y Empaques',
      'Bebidas y Licores',
      'Otros Insumos y Servicios',
    ];

    const totalDineroMateriaPrima = orderCat.reduce(
      (acc, cat) => acc + (catTotalsMap.get(cat)?.totalDinero || 0),
      0
    );

    const categoriasKPI: CategoriaKPI[] = orderCat.map((catName) => {
      const d = catTotalsMap.get(catName) || { numCompras: 0, totalDinero: 0 };
      return {
        categoria: catName,
        numCompras: d.numCompras,
        totalDinero: d.totalDinero,
        porcentaje: totalDineroMateriaPrima > 0 ? (d.totalDinero / totalDineroMateriaPrima) * 100 : 0,
      };
    });

    const proveedores = Array.from(new Set(facturas.map((f) => f.proveedor))).sort();
    const categorias = Array.from(new Set([...orderCat, ...Array.from(catTotalsMap.keys())]));
    const fechas = Array.from(new Set(facturas.map((f) => f.fecha))).sort().reverse();

    const totalPagado = facturas.reduce((acc, f) => acc + f.valor_pagado, 0);
    const totalPendiente = facturas.reduce((acc, f) => acc + f.saldo_pendiente, 0);
    const facturasPagadas = facturas.filter((f) => f.estado_pago === 'PAGADO').length;
    const facturasParciales = facturas.filter((f) => f.estado_pago === 'PARCIAL').length;

    return {
      success: true,
      kpis: {
        totalFacturas,
        totalDinero: totalDineroMateriaPrima,
        totalItems,
        totalPagado,
        totalPendiente,
        facturasPagadas,
        facturasParciales,
        categorias: categoriasKPI,
      },
      facturas,
      insumos,
      lineas,
      proveedores,
      categorias,
      fechas,
    };
  } catch (err: any) {
    console.error('Error en fetchComprasData:', err);
    return {
      success: false,
      kpis: { totalFacturas: 0, totalDinero: 0, totalItems: 0, categorias: [] },
      facturas: [],
      insumos: [],
      lineas: [],
      proveedores: [],
      categorias: [],
      fechas: [],
      error: err?.message || 'Error consultando compras',
    };
  }
}
const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

/**
 * Obtener listado de meses que tienen compras registradas
 */
export async function fetchMesesComprasResumen(): Promise<MesComprasResumen[]> {
  try {
    // 1. Obtener todos los períodos oficiales desde la tabla 'periodos'
    const { data: periodosData } = await supabase
      .from('periodos')
      .select('id, codigo, nombre')
      .order('codigo', { ascending: false });

    // 2. Obtener todas las compras registradas
    const { data: comprasData, error } = await supabase
      .from('compras')
      .select('periodo_id, fecha, valor_total, total_items');

    if (error) throw error;

    const map = new Map<string, {
      periodo_id: string;
      nombre: string;
      total_facturas: number;
      total_dinero: number;
      total_items: number;
      fechas: string[];
    }>();

    // Inicializar con todos los períodos registrados para que aparezcan aunque tengan 0 facturas
    (periodosData || []).forEach((p: any) => {
      map.set(p.id, {
        periodo_id: p.id,
        nombre: p.nombre || p.id,
        total_facturas: 0,
        total_dinero: 0,
        total_items: 0,
        fechas: [],
      });
    });

    (comprasData || []).forEach((c: any) => {
      let pId = c.periodo_id;
      if (!pId && c.fecha) {
        pId = `per-${c.fecha.substring(0, 7)}`;
      }
      if (!pId) return;

      if (!map.has(pId)) {
        let nombre = pId;
        const cleanKey = pId.replace(/^per-/, '');
        const parts = cleanKey.split('-');
        if (parts.length === 2) {
          const year = parseInt(parts[0], 10);
          const mNum = parseInt(parts[1], 10);
          if (mNum >= 1 && mNum <= 12) {
            nombre = `${MONTH_NAMES[mNum - 1]} ${year}`;
          }
        }
        map.set(pId, {
          periodo_id: pId,
          nombre,
          total_facturas: 0,
          total_dinero: 0,
          total_items: 0,
          fechas: [],
        });
      }
      const entry = map.get(pId)!;
      entry.total_facturas += 1;
      entry.total_dinero += Number(c.valor_total || 0);
      entry.total_items += Number(c.total_items || 0);
      if (c.fecha) entry.fechas.push(c.fecha);
    });

    const result: MesComprasResumen[] = [];
    for (const entry of Array.from(map.values())) {
      entry.fechas.sort().reverse();

      result.push({
        periodo_id: entry.periodo_id,
        nombre: entry.nombre,
        total_facturas: entry.total_facturas,
        total_dinero: entry.total_dinero,
        total_items: entry.total_items,
        ultima_fecha: entry.fechas[0] || '',
      });
    }

    result.sort((a, b) => b.periodo_id.localeCompare(a.periodo_id));
    return result;
  } catch (err) {
    console.error('Error en fetchMesesComprasResumen:', err);
    return [];
  }
}

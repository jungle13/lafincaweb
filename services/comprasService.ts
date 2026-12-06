import { supabase } from '@/lib/supabase';

export interface CompraDetalleItem {
  id: string;
  compra_id: string;
  insumo_id: string | null;
  fecha: string;
  numero_factura: string;
  consecutivo_causacion?: string | null;
  estado_pago_factura?: 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
  proveedor: string;
  categoria: string;
  categoria_principal_id?: string | null;
  categoria_principal_nombre?: string;
  subcategoria_id?: string | null;
  subcategoria_nombre?: string;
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
  consecutivo_causacion: string | null;
  proveedor: string;
  categoria: string;
  valor_total: number;
  valor_pagado: number;
  saldo_pendiente: number;
  estado_pago: 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
  fecha_pago: string | null;
  comprobante_egreso: string | null;
  total_items: number;
  origen: string;
  observaciones: string;
  items: CompraDetalleItem[];
}

export interface CompraInsumoGroup {
  nombre_insumo: string;
  categoria: string;
  categoria_principal_nombre: string;
  subcategoria_nombre: string;
  unidad: string;
  cantidad_total: number;
  costo_promedio: number;
  ultimo_costo: number;
  total_dinero: number;
  num_compras: number;
  proveedores: string[];
  ultima_fecha: string;
}

export interface SubcategoriaResumen {
  subcategoria_id: string | null;
  subcategoria_nombre: string;
  num_items: number;
  total_causado: number;
  total_pagado: number;
  saldo_pendiente: number;
  items: CompraDetalleItem[];
}

export interface CategoriaPrincipalResumen {
  categoria_principal_id: string | null;
  categoria_principal_nombre: string;
  orden_visual: number;
  total_causado: number;
  total_pagado: number;
  saldo_pendiente: number;
  num_items: number;
  subcategorias: SubcategoriaResumen[];
}

export interface ProveedorResumen {
  proveedor: string;
  num_facturas: number;
  total_causado: number;
  total_pagado: number;
  saldo_pendiente: number;
  ultima_fecha: string;
  facturas: CompraFacturaGroup[];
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
  totalPagado: number;
  saldoPendiente: number;
  totalItems: number;
  categorias: CategoriaKPI[];
}

export interface MesComprasResumen {
  periodo_id: string;
  nombre: string;
  total_facturas: number;
  dias_registrados: number;
  total_dinero: number;
  total_pagado: number;
  saldo_pendiente: number;
  total_items: number;
  ultima_fecha?: string;
}

export interface ComprasResponse {
  success: boolean;
  kpis: ComprasKPIs;
  facturas: CompraFacturaGroup[];
  insumos: CompraInsumoGroup[];
  lineas: CompraDetalleItem[];
  porCategoriaPrincipal: CategoriaPrincipalResumen[];
  porProveedor: ProveedorResumen[];
  proveedores: string[];
  categorias: string[];
  fechas: string[];
  error?: string;
}

export async function fetchComprasData(periodoId: string = 'per-2026-10'): Promise<ComprasResponse> {
  try {
    const [
      { data: facturasData, error: errF },
      { data: detallesData, error: errD },
      { data: principalesData },
    ] = await Promise.all([
      supabase
        .from('compras')
        .select('*')
        .eq('periodo_id', periodoId)
        .order('fecha', { ascending: false }),
      supabase
        .from('compras_detalle')
        .select('*')
        .eq('periodo_id', periodoId)
        .order('fecha', { ascending: false }),
      supabase
        .from('categorias_principales')
        .select('id, nombre, orden_visual'),
    ]);

    if (errF) throw errF;
    if (errD) throw errD;

    const ordenMap = new Map<string, number>();
    for (const p of principalesData || []) {
      ordenMap.set(p.id, Number(p.orden_visual || 100));
    }

    const facturaMetaMap = new Map<
      string,
      {
        consecutivo_causacion: string | null;
        estado_pago: 'PENDIENTE' | 'PARCIAL' | 'PAGADO';
      }
    >();
    for (const f of facturasData || []) {
      facturaMetaMap.set(f.id, {
        consecutivo_causacion: f.consecutivo_causacion || null,
        estado_pago: (String(f.estado_pago || 'PENDIENTE').toUpperCase() as
          | 'PENDIENTE'
          | 'PARCIAL'
          | 'PAGADO'),
      });
    }

    const lineas: CompraDetalleItem[] = (detallesData || []).map((d) => {
      const fMeta = facturaMetaMap.get(d.compra_id);
      return {
        id: d.id,
        compra_id: d.compra_id,
        insumo_id: d.insumo_id,
        fecha: d.fecha,
        numero_factura: d.numero_factura || fMeta?.consecutivo_causacion || 'S/N',
        consecutivo_causacion: fMeta?.consecutivo_causacion || null,
        estado_pago_factura: fMeta?.estado_pago || 'PENDIENTE',
        proveedor: d.proveedor || 'Proveedor General',
      categoria: d.subcategoria_nombre || d.categoria || 'Sin Clasificar',
      categoria_principal_id: d.categoria_principal_id || null,
      categoria_principal_nombre: d.categoria_principal_nombre || 'SIN CATEGORÍA PRINCIPAL',
      subcategoria_id: d.subcategoria_id || null,
      subcategoria_nombre: d.subcategoria_nombre || d.categoria || 'Sin Subcategoría',
      nombre_insumo: d.nombre_insumo || 'Insumo',
      detalle: d.detalle || d.nombre_insumo,
      cantidad: Number(d.cantidad || 0),
      unidad: d.unidad || 'Und',
      costo_unitario: Number(d.costo_unitario || 0),
      valor_compra: Number(d.valor_compra || 0),
      origen: d.origen || '',
      observaciones: d.observaciones || '',
      };
    });

    const itemsByCompraId = new Map<string, CompraDetalleItem[]>();
    lineas.forEach((item) => {
      if (!itemsByCompraId.has(item.compra_id)) {
        itemsByCompraId.set(item.compra_id, []);
      }
      itemsByCompraId.get(item.compra_id)!.push(item);
    });

    const facturaRatioMap = new Map<string, number>();
    const facturas: CompraFacturaGroup[] = (facturasData || []).map((f) => {
      const items = itemsByCompraId.get(f.id) || [];
      const valorTotal = Number(f.valor_total || 0);
      const valorPagado = Math.min(valorTotal, Math.max(0, Number(f.valor_pagado || 0)));
      const saldoPendiente = Math.max(0, valorTotal - valorPagado);
      const estadoPago = (String(f.estado_pago || 'PENDIENTE').toUpperCase() as
        | 'PENDIENTE'
        | 'PARCIAL'
        | 'PAGADO');
      const ratio = valorTotal > 0 ? valorPagado / valorTotal : estadoPago === 'PAGADO' ? 1 : 0;
      facturaRatioMap.set(f.id, ratio);

      const distinctSubs = Array.from(new Set(items.map((i) => i.subcategoria_nombre)));
      const categoriaResumen =
        distinctSubs.length === 1
          ? distinctSubs[0]
          : distinctSubs.length > 1
            ? `Mixta (${distinctSubs.length} subcategorías)`
            : f.categoria || 'Varios';

      return {
        id: f.id,
        fecha: f.fecha,
        numero_factura: f.numero_factura || f.consecutivo_causacion || 'S/N',
        consecutivo_causacion: f.consecutivo_causacion || null,
        proveedor: f.proveedor || 'Proveedor General',
        categoria: categoriaResumen,
        valor_total: valorTotal,
        valor_pagado: valorPagado,
        saldo_pendiente: saldoPendiente,
        estado_pago: estadoPago,
        fecha_pago: f.fecha_pago || null,
        comprobante_egreso: f.comprobante_egreso || null,
        total_items: items.length || f.total_items || 0,
        origen: f.origen || (items[0]?.origen ?? ''),
        observaciones: f.observaciones || '',
        items,
      };
    });

    // Agrupación jerárquica por Categoría Principal -> Subcategoría (100% dinámica)
    const prinMap = new Map<
      string,
      {
        categoria_principal_id: string | null;
        categoria_principal_nombre: string;
        orden_visual: number;
        total_causado: number;
        total_pagado: number;
        num_items: number;
        subs: Map<string, SubcategoriaResumen>;
      }
    >();

    for (const item of lineas) {
      const pNombre = item.categoria_principal_nombre || 'SIN CATEGORÍA PRINCIPAL';
      const sNombre = item.subcategoria_nombre || item.categoria || 'Sin Subcategoría';
      const pKey = item.categoria_principal_id || pNombre;
      if (!prinMap.has(pKey)) {
        prinMap.set(pKey, {
          categoria_principal_id: item.categoria_principal_id || null,
          categoria_principal_nombre: pNombre,
          orden_visual: item.categoria_principal_id
            ? (ordenMap.get(item.categoria_principal_id) ?? 500)
            : 999,
          total_causado: 0,
          total_pagado: 0,
          num_items: 0,
          subs: new Map(),
        });
      }
      const pEntry = prinMap.get(pKey)!;
      const ratio = facturaRatioMap.get(item.compra_id) ?? 0;
      const pagadoItem = Math.round(item.valor_compra * ratio);

      pEntry.total_causado += item.valor_compra;
      pEntry.total_pagado += pagadoItem;
      pEntry.num_items += 1;

      const sKey = item.subcategoria_id || sNombre;
      if (!pEntry.subs.has(sKey)) {
        pEntry.subs.set(sKey, {
          subcategoria_id: item.subcategoria_id || null,
          subcategoria_nombre: sNombre,
          num_items: 0,
          total_causado: 0,
          total_pagado: 0,
          saldo_pendiente: 0,
          items: [],
        });
      }
      const sEntry = pEntry.subs.get(sKey)!;
      sEntry.num_items += 1;
      sEntry.total_causado += item.valor_compra;
      sEntry.total_pagado += pagadoItem;
      sEntry.saldo_pendiente = Math.max(0, sEntry.total_causado - sEntry.total_pagado);
      sEntry.items.push(item);
    }

    const porCategoriaPrincipal: CategoriaPrincipalResumen[] = Array.from(prinMap.values())
      .map((p) => ({
        categoria_principal_id: p.categoria_principal_id,
        categoria_principal_nombre: p.categoria_principal_nombre,
        orden_visual: p.orden_visual,
        total_causado: p.total_causado,
        total_pagado: p.total_pagado,
        saldo_pendiente: Math.max(0, p.total_causado - p.total_pagado),
        num_items: p.num_items,
        subcategorias: Array.from(p.subs.values()).sort((a, b) => b.total_causado - a.total_causado),
      }))
      .sort((a, b) => a.orden_visual - b.orden_visual || b.total_causado - a.total_causado);

    // Agrupación por Proveedor
    const provMap = new Map<string, ProveedorResumen>();
    for (const f of facturas) {
      if (!provMap.has(f.proveedor)) {
        provMap.set(f.proveedor, {
          proveedor: f.proveedor,
          num_facturas: 0,
          total_causado: 0,
          total_pagado: 0,
          saldo_pendiente: 0,
          ultima_fecha: f.fecha,
          facturas: [],
        });
      }
      const pEntry = provMap.get(f.proveedor)!;
      pEntry.num_facturas += 1;
      pEntry.total_causado += f.valor_total;
      pEntry.total_pagado += f.valor_pagado;
      pEntry.saldo_pendiente += f.saldo_pendiente;
      if (f.fecha > pEntry.ultima_fecha) pEntry.ultima_fecha = f.fecha;
      pEntry.facturas.push(f);
    }
    const porProveedor = Array.from(provMap.values()).sort((a, b) => b.total_causado - a.total_causado);

    // Agrupación por Insumo
    const insumosMap = new Map<
      string,
      {
        nombre_insumo: string;
        categoria: string;
        categoria_principal_nombre: string;
        subcategoria_nombre: string;
        unidad: string;
        cantidad_total: number;
        total_dinero: number;
        num_compras: number;
        proveedores: Set<string>;
        ultima_fecha: string;
        ultimo_costo: number;
      }
    >();

    lineas.forEach((item) => {
      const key = `${item.nombre_insumo.toLowerCase()}__${item.unidad.toLowerCase()}`;
      if (!insumosMap.has(key)) {
        insumosMap.set(key, {
          nombre_insumo: item.nombre_insumo,
          categoria: item.subcategoria_nombre || item.categoria || 'Sin Subcategoría',
          categoria_principal_nombre: item.categoria_principal_nombre || 'SIN CATEGORÍA PRINCIPAL',
          subcategoria_nombre: item.subcategoria_nombre || item.categoria || 'Sin Subcategoría',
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
        categoria_principal_nombre: i.categoria_principal_nombre,
        subcategoria_nombre: i.subcategoria_nombre,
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

    const totalFacturas = facturas.length;
    const totalItems = lineas.length;
    const totalDinero = facturas.reduce((acc, f) => acc + f.valor_total, 0);
    const totalPagado = facturas.reduce((acc, f) => acc + f.valor_pagado, 0);
    const saldoPendiente = facturas.reduce((acc, f) => acc + f.saldo_pendiente, 0);

    const categoriasKPI: CategoriaKPI[] = porCategoriaPrincipal.map((cp) => ({
      categoria: cp.categoria_principal_nombre,
      numCompras: cp.num_items,
      totalDinero: cp.total_causado,
      porcentaje: totalDinero > 0 ? (cp.total_causado / totalDinero) * 100 : 0,
    }));

    const proveedores = Array.from(new Set(facturas.map((f) => f.proveedor))).sort();
    const categorias = Array.from(new Set(lineas.map((l) => l.subcategoria_nombre || l.categoria))).sort();
    const fechas = Array.from(new Set(facturas.map((f) => f.fecha))).sort().reverse();

    return {
      success: true,
      kpis: {
        totalFacturas,
        totalDinero,
        totalPagado,
        saldoPendiente,
        totalItems,
        categorias: categoriasKPI,
      },
      facturas,
      insumos,
      lineas,
      porCategoriaPrincipal,
      porProveedor,
      proveedores,
      categorias,
      fechas,
    };
  } catch (err: unknown) {
    console.error('Error en fetchComprasData:', err);
    return {
      success: false,
      kpis: { totalFacturas: 0, totalDinero: 0, totalPagado: 0, saldoPendiente: 0, totalItems: 0, categorias: [] },
      facturas: [],
      insumos: [],
      lineas: [],
      porCategoriaPrincipal: [],
      porProveedor: [],
      proveedores: [],
      categorias: [],
      fechas: [],
      error: err instanceof Error ? err.message : 'Error consultando compras',
    };
  }
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export async function fetchMesesComprasResumen(): Promise<MesComprasResumen[]> {
  try {
    const [{ data: periodosData }, { data: comprasData, error }] = await Promise.all([
      supabase.from('periodos').select('id, codigo, nombre').order('codigo', { ascending: false }),
      supabase.from('compras').select('periodo_id, fecha, valor_total, valor_pagado, total_items'),
    ]);

    if (error) throw error;

    const map = new Map<
      string,
      {
        periodo_id: string;
        nombre: string;
        total_facturas: number;
        total_dinero: number;
        total_pagado: number;
        total_items: number;
        fechas: string[];
        diasSet: Set<string>;
      }
    >();

    (periodosData || []).forEach((p) => {
      map.set(p.id, {
        periodo_id: p.id,
        nombre: p.nombre || p.id,
        total_facturas: 0,
        total_dinero: 0,
        total_pagado: 0,
        total_items: 0,
        fechas: [],
        diasSet: new Set(),
      });
    });

    (comprasData || []).forEach((c) => {
      let pId = c.periodo_id;
      if (!pId && c.fecha) {
        pId = `per-${String(c.fecha).substring(0, 7)}`;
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
          total_pagado: 0,
          total_items: 0,
          fechas: [],
          diasSet: new Set(),
        });
      }

      const entry = map.get(pId)!;
      const vTotal = Number(c.valor_total || 0);
      const vPagado = Math.min(vTotal, Math.max(0, Number(c.valor_pagado || 0)));
      entry.total_facturas += 1;
      entry.total_dinero += vTotal;
      entry.total_pagado += vPagado;
      entry.total_items += Number(c.total_items || 0);
      if (c.fecha) {
        entry.fechas.push(c.fecha);
        entry.diasSet.add(c.fecha);
      }
    });

    const result: MesComprasResumen[] = [];
    for (const entry of Array.from(map.values())) {
      entry.fechas.sort().reverse();
      result.push({
        periodo_id: entry.periodo_id,
        nombre: entry.nombre,
        total_facturas: entry.total_facturas,
        dias_registrados: entry.diasSet.size,
        total_dinero: entry.total_dinero,
        total_pagado: entry.total_pagado,
        saldo_pendiente: Math.max(0, entry.total_dinero - entry.total_pagado),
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

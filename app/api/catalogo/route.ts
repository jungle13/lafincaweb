import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { normalizeInsumoKey } from '@/lib/categoryHierarchyEngine';
import {
  getDefaultBaseUnitFromMedida,
  normalizeMedidaSistema,
  normalizePresentacionCompra,
  normalizeTipoControlInventario,
} from '@/lib/inventoryConversionEngine';

export const dynamic = 'force-dynamic';

let cachedCatalog: Record<string, unknown>[] | null = null;
let cacheExpiry = 0;
const CACHE_TTL_MS = 60 * 1000;

function invalidateCatalogCache() {
  cachedCatalog = null;
  cacheExpiry = 0;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get('fresh') === '1';
    const now = Date.now();

    if (!forceRefresh && cachedCatalog && now < cacheExpiry) {
      return NextResponse.json(
        { success: true, data: cachedCatalog, cached: true },
        { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } }
      );
    }

    const [{ data: dbCatalog, error }, { data: subcats }, { data: principals }, { data: linkedProds }] = await Promise.all([
      supabase
        .from('catalogo_insumos')
        .select('*')
        .eq('activo', true)
        .order('categoria', { ascending: true })
        .order('nombre', { ascending: true }),
      supabase.from('subcategorias').select('id, nombre, categoria_principal_id'),
      supabase.from('categorias_principales').select('id, nombre'),
      supabase.from('productos_venta').select('id, nombre, insumo_id').not('insumo_id', 'is', null),
    ]);

    if (error) throw error;

    const subMap = new Map((subcats || []).map((s) => [s.id, s]));
    const prinMap = new Map((principals || []).map((p) => [p.id, p]));
    const prodsByInsumo = new Map<string, Array<{ id: string; nombre: string }>>();
    for (const p of linkedProds || []) {
      if (!p.insumo_id) continue;
      const list = prodsByInsumo.get(p.insumo_id) || [];
      list.push({ id: p.id, nombre: p.nombre });
      prodsByInsumo.set(p.insumo_id, list);
    }

    const enriched = (dbCatalog || []).map((item) => {
      const sub = item.subcategoria_id ? subMap.get(item.subcategoria_id) : null;
      const prin = sub ? prinMap.get(sub.categoria_principal_id) : null;
      const medida = normalizeMedidaSistema(item.medida_sistema || item.tipo_medida, item.unidad_medida, item.es_carne);
      return {
        ...item,
        medida_sistema: medida,
        tipo_medida: medida,
        presentacion_compra: normalizePresentacionCompra(item.presentacion_compra),
        unidades_por_presentacion: Math.max(1, Number(item.unidades_por_presentacion || 1)),
        tipo_control_inventario: normalizeTipoControlInventario(item.tipo_control_inventario),
        costo_unitario_base: Number(item.costo_unitario_base || item.costo_unitario_kg || 0),
        stock_actual_base: Number(item.stock_actual_base || 0),
        stock_minimo_base: Number(item.stock_minimo_base || item.stock_minimo_kg || 0),
        subcategoria_concepto: sub?.nombre || item.subcategoria_concepto || item.categoria,
        categoria_principal_id: sub?.categoria_principal_id || null,
        categoria_principal_nombre: prin?.nombre || null,
        productos_pos_vinculados: prodsByInsumo.get(item.id) || [],
      };
    });

    cachedCatalog = enriched;
    cacheExpiry = now + CACHE_TTL_MS;

    return NextResponse.json(
      { success: true, data: cachedCatalog },
      { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error listando catálogo' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      nombre,
      categoria = 'Otros Insumos',
      subcategoria_id = null,
      subcategoria_concepto = null,
      tipo_item = 'INSUMO',
      unidad_medida,
      tipo_medida,
      medida_sistema,
      presentacion_compra = 'UNIDAD',
      unidades_por_presentacion = 1,
      tipo_control_inventario = 'SOLO_COSTO',
      es_carne = false,
      peso_estandar_porcion_kg = 0.35,
      costo_unitario_kg = 0,
      costo_unitario_base,
      ultimo_costo_compra = 0,
      stock_minimo_kg = 5,
      stock_minimo_base,
      producto_pos_id = null,
      codigo,
    } = body;

    const cleanName = String(nombre || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) {
      return NextResponse.json({ error: 'El nombre del insumo es obligatorio' }, { status: 400 });
    }

    const norm = normalizeInsumoKey(cleanName);
    const { data: dup } = await supabase
      .from('catalogo_insumos')
      .select('id, nombre')
      .eq('nombre_normalizado', norm)
      .eq('activo', true)
      .maybeSingle();

    if (dup) {
      return NextResponse.json(
        { success: true, alreadyExists: true, data: dup },
        { status: 200 }
      );
    }

    let resolvedSubName = subcategoria_concepto || categoria;
    if (subcategoria_id && !subcategoria_concepto) {
      const { data: subRow } = await supabase
        .from('subcategorias')
        .select('nombre')
        .eq('id', subcategoria_id)
        .maybeSingle();
      if (subRow?.nombre) resolvedSubName = subRow.nombre;
    }

    const cleanCodigo =
      codigo && String(codigo).trim()
        ? String(codigo).trim()
        : `INS-${Date.now().toString().slice(-6)}`;

    const normMedida = normalizeMedidaSistema(medida_sistema || tipo_medida, unidad_medida, Boolean(es_carne));
    const normPresentacion = normalizePresentacionCompra(presentacion_compra);
    const normUnidadesPres = Math.max(0.0001, Number(unidades_por_presentacion || 1));
    const normTipoControl = normalizeTipoControlInventario(tipo_control_inventario);
    const resolvedBaseUnit = unidad_medida ? String(unidad_medida).trim() : getDefaultBaseUnitFromMedida(normMedida);
    const resolvedCostoBase = parseFloat(costo_unitario_base ?? costo_unitario_kg) || 0;
    const resolvedStockMin = parseFloat(stock_minimo_base ?? stock_minimo_kg) || 0;

    const { data: created, error: insErr } = await supabase
      .from('catalogo_insumos')
      .insert([
        {
          codigo: cleanCodigo,
          nombre: cleanName,
          nombre_normalizado: norm,
          categoria: String(resolvedSubName || categoria).trim(),
          subcategoria_id: subcategoria_id || null,
          subcategoria_concepto: resolvedSubName ? String(resolvedSubName).trim() : null,
          tipo_item: ['INSUMO', 'SERVICIO_GASTO', 'MANO_OBRA'].includes(tipo_item)
            ? tipo_item
            : 'INSUMO',
          controla_inventario_bodega: normTipoControl !== 'SOLO_COSTO',
          unidad_medida: resolvedBaseUnit,
          tipo_medida: normMedida,
          medida_sistema: normMedida,
          presentacion_compra: normPresentacion,
          unidades_por_presentacion: normUnidadesPres,
          tipo_control_inventario: normTipoControl,
          es_carne: normMedida === 'KGS_Y_UNIDADES' ? Boolean(es_carne) : false,
          peso_estandar_porcion_kg: normMedida === 'KGS_Y_UNIDADES' ? (parseFloat(peso_estandar_porcion_kg) || 0.35) : 0,
          costo_unitario_kg: resolvedCostoBase,
          costo_unitario_base: resolvedCostoBase,
          ultimo_costo_compra: parseFloat(ultimo_costo_compra) || resolvedCostoBase,
          stock_minimo_kg: resolvedStockMin,
          stock_minimo_base: resolvedStockMin,
          activo: true,
        },
      ])
      .select()
      .single();

    if (insErr) throw insErr;

    if (producto_pos_id && created?.id) {
      await supabase
        .from('productos_venta')
        .update({
          insumo_id: created.id,
          controla_inventario: normTipoControl === 'KARDEX_POS',
          updated_at: new Date().toISOString(),
        })
        .eq('id', producto_pos_id);
    }

    invalidateCatalogCache();
    return NextResponse.json({ success: true, data: created });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error creando insumo' },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const {
      id,
      nombre,
      categoria,
      subcategoria_id,
      subcategoria_concepto,
      tipo_item,
      controla_inventario_bodega,
      unidad_medida,
      es_carne,
      peso_estandar_porcion_kg,
      costo_unitario_kg,
      ultimo_costo_compra,
      stock_minimo_kg,
      codigo,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Falta el ID del insumo' }, { status: 400 });
    }

    const updatePayload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (nombre !== undefined) {
      const cleanName = String(nombre).replace(/\s+/g, ' ').trim();
      updatePayload.nombre = cleanName;
      updatePayload.nombre_normalizado = normalizeInsumoKey(cleanName);
    }
    if (subcategoria_id !== undefined) {
      updatePayload.subcategoria_id = subcategoria_id || null;
      if (subcategoria_id) {
        const { data: subRow } = await supabase
          .from('subcategorias')
          .select('nombre')
          .eq('id', subcategoria_id)
          .maybeSingle();
        if (subRow?.nombre) {
          updatePayload.subcategoria_concepto = subRow.nombre;
          updatePayload.categoria = subRow.nombre;
        }
      }
    }
    if (subcategoria_concepto !== undefined) updatePayload.subcategoria_concepto = subcategoria_concepto;
    if (categoria !== undefined && updatePayload.categoria === undefined) {
      updatePayload.categoria = String(categoria).trim();
    }
    if (tipo_item !== undefined) updatePayload.tipo_item = tipo_item;
    if (controla_inventario_bodega !== undefined) {
      updatePayload.controla_inventario_bodega = Boolean(controla_inventario_bodega);
    }
    if (unidad_medida !== undefined) updatePayload.unidad_medida = String(unidad_medida).trim();
    if (body.medida_sistema !== undefined || body.tipo_medida !== undefined) {
      const m = normalizeMedidaSistema(body.medida_sistema ?? body.tipo_medida, unidad_medida, es_carne);
      updatePayload.medida_sistema = m;
      updatePayload.tipo_medida = m;
    }
    if (body.presentacion_compra !== undefined) {
      updatePayload.presentacion_compra = normalizePresentacionCompra(body.presentacion_compra);
    }
    if (body.unidades_por_presentacion !== undefined) {
      updatePayload.unidades_por_presentacion = Math.max(0.0001, Number(body.unidades_por_presentacion || 1));
    }
    if (body.tipo_control_inventario !== undefined) {
      const tc = normalizeTipoControlInventario(body.tipo_control_inventario);
      updatePayload.tipo_control_inventario = tc;
      updatePayload.controla_inventario_bodega = tc !== 'SOLO_COSTO';
    }
    if (es_carne !== undefined) updatePayload.es_carne = Boolean(es_carne);
    if (peso_estandar_porcion_kg !== undefined) {
      updatePayload.peso_estandar_porcion_kg = parseFloat(peso_estandar_porcion_kg) || 0;
    }
    if (body.costo_unitario_base !== undefined || costo_unitario_kg !== undefined) {
      const cb = parseFloat(body.costo_unitario_base ?? costo_unitario_kg) || 0;
      updatePayload.costo_unitario_base = cb;
      updatePayload.costo_unitario_kg = cb;
    }
    if (ultimo_costo_compra !== undefined) {
      updatePayload.ultimo_costo_compra = parseFloat(ultimo_costo_compra) || 0;
    }
    if (body.stock_minimo_base !== undefined || stock_minimo_kg !== undefined) {
      const sm = parseFloat(body.stock_minimo_base ?? stock_minimo_kg) || 0;
      updatePayload.stock_minimo_base = sm;
      updatePayload.stock_minimo_kg = sm;
    }
    if (codigo !== undefined) updatePayload.codigo = String(codigo).trim();

    const { data: updated, error: updErr } = await supabase
      .from('catalogo_insumos')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (updErr) throw updErr;

    if (body.producto_pos_id !== undefined) {
      await supabase.from('productos_venta').update({ insumo_id: null }).eq('insumo_id', id);
      if (body.producto_pos_id) {
        await supabase
          .from('productos_venta')
          .update({
            insumo_id: id,
            controla_inventario: updated.tipo_control_inventario === 'KARDEX_POS',
            existencia: updated.stock_actual_base ?? 0,
            costo_unitario: updated.costo_unitario_base ?? updated.costo_unitario_kg ?? 0,
          })
          .eq('id', body.producto_pos_id);
      }
    }

    invalidateCatalogCache();
    return NextResponse.json({ success: true, data: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error actualizando insumo' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Falta el ID del insumo a eliminar' }, { status: 400 });
    }

    const { error } = await supabase
      .from('catalogo_insumos')
      .update({ activo: false, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) throw error;

    invalidateCatalogCache();
    return NextResponse.json({ success: true, message: 'Insumo desactivado del catálogo' });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error eliminando insumo' },
      { status: 500 }
    );
  }
}

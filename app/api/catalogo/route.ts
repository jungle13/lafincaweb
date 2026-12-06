import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { normalizeInsumoKey } from '@/lib/categoryHierarchyEngine';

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

    const [{ data: dbCatalog, error }, { data: subcats }, { data: principals }] = await Promise.all([
      supabase
        .from('catalogo_insumos')
        .select('*')
        .eq('activo', true)
        .order('categoria', { ascending: true })
        .order('nombre', { ascending: true }),
      supabase.from('subcategorias').select('id, nombre, categoria_principal_id'),
      supabase.from('categorias_principales').select('id, nombre'),
    ]);

    if (error) throw error;

    const subMap = new Map((subcats || []).map((s) => [s.id, s]));
    const prinMap = new Map((principals || []).map((p) => [p.id, p]));

    const enriched = (dbCatalog || []).map((item) => {
      const sub = item.subcategoria_id ? subMap.get(item.subcategoria_id) : null;
      const prin = sub ? prinMap.get(sub.categoria_principal_id) : null;
      return {
        ...item,
        subcategoria_concepto: sub?.nombre || item.subcategoria_concepto || item.categoria,
        categoria_principal_id: sub?.categoria_principal_id || null,
        categoria_principal_nombre: prin?.nombre || null,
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
      controla_inventario_bodega = true,
      unidad_medida = 'Und',
      tipo_medida = 'UNIDADES',
      es_carne = false,
      peso_estandar_porcion_kg = 0.35,
      costo_unitario_kg = 0,
      ultimo_costo_compra = 0,
      stock_minimo_kg = 5,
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
          controla_inventario_bodega: Boolean(controla_inventario_bodega),
          unidad_medida: String(unidad_medida || 'Und').trim(),
          tipo_medida: String(tipo_medida || 'UNIDADES').trim(),
          es_carne: Boolean(es_carne),
          peso_estandar_porcion_kg: parseFloat(peso_estandar_porcion_kg) || 0.35,
          costo_unitario_kg: parseFloat(costo_unitario_kg) || 0,
          ultimo_costo_compra: parseFloat(ultimo_costo_compra) || parseFloat(costo_unitario_kg) || 0,
          stock_minimo_kg: parseFloat(stock_minimo_kg) || 5,
          activo: true,
        },
      ])
      .select()
      .single();

    if (insErr) throw insErr;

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
    if (body.tipo_medida !== undefined) updatePayload.tipo_medida = String(body.tipo_medida).trim();
    if (es_carne !== undefined) updatePayload.es_carne = Boolean(es_carne);
    if (peso_estandar_porcion_kg !== undefined) {
      updatePayload.peso_estandar_porcion_kg = parseFloat(peso_estandar_porcion_kg) || 0.35;
    }
    if (costo_unitario_kg !== undefined) {
      updatePayload.costo_unitario_kg = parseFloat(costo_unitario_kg) || 0;
    }
    if (ultimo_costo_compra !== undefined) {
      updatePayload.ultimo_costo_compra = parseFloat(ultimo_costo_compra) || 0;
    }
    if (stock_minimo_kg !== undefined) {
      updatePayload.stock_minimo_kg = parseFloat(stock_minimo_kg) || 5;
    }
    if (codigo !== undefined) updatePayload.codigo = String(codigo).trim();

    const { data: updated, error: updErr } = await supabase
      .from('catalogo_insumos')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (updErr) throw updErr;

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

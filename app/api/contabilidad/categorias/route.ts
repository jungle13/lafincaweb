import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { fetchHierarchyTree, makeSlugUpper, normalizeTextKey } from '@/lib/categoryHierarchyEngine';
import type { GrupoPosSalida, NaturalezaGerencial } from '@/types/categorias';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

const VALID_NATURALEZAS: NaturalezaGerencial[] = [
  'COSTO_DIRECTO',
  'MANO_DE_OBRA',
  'GASTO_OPERATIVO',
  'GASTO_FIJO',
  'GASTO_ADMINISTRATIVO',
  'CUENTA_POR_COBRAR',
];

const VALID_GRUPOS_POS: GrupoPosSalida[] = [
  'INSUMOS_COSTOS',
  'GASTOS',
  'PAGO_TURNO',
  'PRESTAMOS_VALES',
];

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode');
    const includeInactive = searchParams.get('all') === '1' || mode === 'WITH_HISTORICAL';

    const hierarchy = await fetchHierarchyTree(supabase, { includeInactive });

    return NextResponse.json({
      success: true,
      principales: hierarchy.principales,
      subcategorias: hierarchy.subcategorias,
      flatOptions: hierarchy.flatOptions,
      categorias: [],
      pucCuentas: [],
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error listando categorías' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const body = await req.json();
    const level = String(body.level || (body.categoria_principal_id ? 'SUBCATEGORIA' : 'PRINCIPAL')).toUpperCase();
    const nombre = String(body.nombre || '').trim();

    if (!nombre) {
      return NextResponse.json({ success: false, error: 'El nombre es obligatorio.' }, { status: 400 });
    }

    const codigoPuc = body.codigo_puc ? String(body.codigo_puc).trim() || null : null;

    if (level === 'SUBCATEGORIA') {
      const principalId = String(body.categoria_principal_id || '').trim();
      if (!principalId) {
        return NextResponse.json({ success: false, error: 'Debe seleccionar una Categoría Principal.' }, { status: 400 });
      }
      const norm = normalizeTextKey(nombre);
      const rawGrupo = body.grupo_pos ?? body.grupo_pos_override;
      const grupoVal = rawGrupo && VALID_GRUPOS_POS.includes(rawGrupo) ? rawGrupo : null;
      const tipoCtrlSug = ['KARDEX_POS', 'CONTROL_BODEGA', 'SOLO_COSTO'].includes(String(body.tipo_control_inventario_sugerido || ''))
        ? String(body.tipo_control_inventario_sugerido)
        : 'SOLO_COSTO';
      const medidaSug = ['KGS', 'KGS_Y_UNIDADES', 'UNIDADES', 'PAQUETES'].includes(String(body.medida_sistema_sugerida || ''))
        ? String(body.medida_sistema_sugerida)
        : 'UNIDADES';

      const { data, error } = await supabase
        .from('subcategorias')
        .insert({
          categoria_principal_id: principalId,
          nombre,
          nombre_normalizado: norm,
          codigo_puc: codigoPuc,
          visible_en_pos: body.visible_en_pos !== undefined ? Boolean(body.visible_en_pos) : true,
          grupo_pos: grupoVal,
          grupo_pos_override: grupoVal,
          tipo_control_inventario_sugerido: tipoCtrlSug,
          medida_sistema_sugerida: medidaSug,
          orden_visual: Number(body.orden_visual || 100),
          descripcion: body.descripcion ? String(body.descripcion).trim() : null,
          activa: true,
        })
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, level: 'SUBCATEGORIA', subcategoria: data });
    }

    const naturaleza = String(body.naturaleza_gerencial || 'GASTO_OPERATIVO').trim() as NaturalezaGerencial;
    if (!VALID_NATURALEZAS.includes(naturaleza)) {
      return NextResponse.json({ success: false, error: 'Naturaleza gerencial inválida.' }, { status: 400 });
    }
    const grupoPos = body.grupo_pos && VALID_GRUPOS_POS.includes(body.grupo_pos)
      ? (body.grupo_pos as GrupoPosSalida)
      : null;

    const { data, error } = await supabase
      .from('categorias_principales')
      .insert({
        codigo_slug: String(body.codigo_slug || makeSlugUpper(nombre)).trim(),
        nombre,
        naturaleza_gerencial: naturaleza,
        codigo_puc: codigoPuc,
        aplica_factura_proveedor: body.aplica_factura_proveedor !== undefined ? Boolean(body.aplica_factura_proveedor) : true,
        visible_en_pos: body.visible_en_pos !== undefined ? Boolean(body.visible_en_pos) : false,
        grupo_pos: grupoPos,
        categoria_par_caja_id: body.categoria_par_caja_id || null,
        orden_visual: Number(body.orden_visual || 100),
        descripcion: body.descripcion ? String(body.descripcion).trim() : null,
        activa: true,
      })
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, level: 'PRINCIPAL', principal: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error creando categoría' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const body = await req.json();
    const level = String(body.level || 'PRINCIPAL').toUpperCase();

    if (level === 'REORDER' && Array.isArray(body.items)) {
      const targetTable = body.target === 'SUBCATEGORIA' ? 'subcategorias' : 'categorias_principales';
      await Promise.all(
        body.items.map((it: { id: string; orden_visual: number }) =>
          supabase
            .from(targetTable)
            .update({ orden_visual: Number(it.orden_visual || 100), updated_at: new Date().toISOString() })
            .eq('id', it.id)
        )
      );
      return NextResponse.json({ success: true });
    }

    const id = String(body.id || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID requerido.' }, { status: 400 });
    }

    if (level === 'SUBCATEGORIA') {
      const { data: existing, error: errEx } = await supabase
        .from('subcategorias')
        .select('*')
        .eq('id', id)
        .single();
      if (errEx || !existing) {
        return NextResponse.json({ success: false, error: 'Subcategoría no encontrada.' }, { status: 404 });
      }

      const nuevoNombre = body.nombre !== undefined ? String(body.nombre).trim() : existing.nombre;
      if (!nuevoNombre) {
        return NextResponse.json({ success: false, error: 'El nombre no puede quedar vacío.' }, { status: 400 });
      }

      const rawGrupoUpdate = body.grupo_pos !== undefined ? body.grupo_pos : body.grupo_pos_override;
      const updates = {
        categoria_principal_id: body.categoria_principal_id ?? existing.categoria_principal_id,
        nombre: nuevoNombre,
        nombre_normalizado: normalizeTextKey(nuevoNombre),
        codigo_puc: body.codigo_puc !== undefined ? (body.codigo_puc ? String(body.codigo_puc).trim() : null) : existing.codigo_puc,
        visible_en_pos: body.visible_en_pos !== undefined ? Boolean(body.visible_en_pos) : existing.visible_en_pos,
        grupo_pos: rawGrupoUpdate !== undefined ? (rawGrupoUpdate || null) : (existing.grupo_pos ?? existing.grupo_pos_override),
        grupo_pos_override: rawGrupoUpdate !== undefined ? (rawGrupoUpdate || null) : existing.grupo_pos_override,
        tipo_control_inventario_sugerido: body.tipo_control_inventario_sugerido !== undefined ? body.tipo_control_inventario_sugerido : existing.tipo_control_inventario_sugerido,
        medida_sistema_sugerida: body.medida_sistema_sugerida !== undefined ? body.medida_sistema_sugerida : existing.medida_sistema_sugerida,
        orden_visual: body.orden_visual !== undefined ? Number(body.orden_visual) : existing.orden_visual,
        activa: body.activa !== undefined ? Boolean(body.activa) : existing.activa,
        descripcion: body.descripcion !== undefined ? (body.descripcion ? String(body.descripcion).trim() : null) : existing.descripcion,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await supabase
        .from('subcategorias')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw error;

      if (nuevoNombre !== existing.nombre) {
        await Promise.all([
          supabase.from('compras_detalle').update({ subcategoria_nombre: nuevoNombre }).eq('subcategoria_id', id),
          supabase.from('libro_caja_registros').update({ subcategoria_nombre: nuevoNombre }).eq('subcategoria_id', id),
          supabase.from('catalogo_insumos').update({ subcategoria_concepto: nuevoNombre }).eq('subcategoria_id', id),
        ]);
      }

      return NextResponse.json({ success: true, level: 'SUBCATEGORIA', subcategoria: data });
    }

    const { data: existing, error: errEx } = await supabase
      .from('categorias_principales')
      .select('*')
      .eq('id', id)
      .single();
    if (errEx || !existing) {
      return NextResponse.json({ success: false, error: 'Categoría principal no encontrada.' }, { status: 404 });
    }

    const nuevoNombre = body.nombre !== undefined ? String(body.nombre).trim() : existing.nombre;
    if (!nuevoNombre) {
      return NextResponse.json({ success: false, error: 'El nombre no puede quedar vacío.' }, { status: 400 });
    }

    const updates = {
      nombre: nuevoNombre,
      naturaleza_gerencial: body.naturaleza_gerencial ?? existing.naturaleza_gerencial,
      codigo_puc: body.codigo_puc !== undefined ? (body.codigo_puc ? String(body.codigo_puc).trim() : null) : existing.codigo_puc,
      aplica_factura_proveedor: body.aplica_factura_proveedor !== undefined ? Boolean(body.aplica_factura_proveedor) : existing.aplica_factura_proveedor,
      visible_en_pos: body.visible_en_pos !== undefined ? Boolean(body.visible_en_pos) : existing.visible_en_pos,
      grupo_pos: body.grupo_pos !== undefined ? (body.grupo_pos || null) : existing.grupo_pos,
      categoria_par_caja_id: body.categoria_par_caja_id !== undefined ? (body.categoria_par_caja_id || null) : existing.categoria_par_caja_id,
      orden_visual: body.orden_visual !== undefined ? Number(body.orden_visual) : existing.orden_visual,
      activa: body.activa !== undefined ? Boolean(body.activa) : existing.activa,
      descripcion: body.descripcion !== undefined ? (body.descripcion ? String(body.descripcion).trim() : null) : existing.descripcion,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('categorias_principales')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;

    if (nuevoNombre !== existing.nombre) {
      await Promise.all([
        supabase.from('compras_detalle').update({ categoria_principal_nombre: nuevoNombre }).eq('categoria_principal_id', id),
        supabase.from('libro_caja_registros').update({ categoria_principal_nombre: nuevoNombre }).eq('categoria_principal_id', id),
      ]);
    }

    return NextResponse.json({ success: true, level: 'PRINCIPAL', principal: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando categoría' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    const level = String(searchParams.get('level') || 'PRINCIPAL').toUpperCase();

    if (!id) {
      return NextResponse.json({ success: false, error: 'ID requerido.' }, { status: 400 });
    }

    if (level === 'SUBCATEGORIA') {
      const [{ count: cntDet }, { count: cntCaja }, { count: cntCat }] = await Promise.all([
        supabase.from('compras_detalle').select('*', { count: 'exact', head: true }).eq('subcategoria_id', id),
        supabase.from('libro_caja_registros').select('*', { count: 'exact', head: true }).eq('subcategoria_id', id),
        supabase.from('catalogo_insumos').select('*', { count: 'exact', head: true }).eq('subcategoria_id', id),
      ]);

      if ((cntDet || 0) > 0 || (cntCaja || 0) > 0 || (cntCat || 0) > 0) {
        const { error } = await supabase
          .from('subcategorias')
          .update({ activa: false, updated_at: new Date().toISOString() })
          .eq('id', id);
        if (error) throw error;
        return NextResponse.json({
          success: true,
          deactivatedOnly: true,
          message: 'La subcategoría tiene movimientos o insumos vinculados; fue desactivada para conservar el historial.',
        });
      }

      const { error } = await supabase.from('subcategorias').delete().eq('id', id);
      if (error) throw error;
      return NextResponse.json({ success: true, deleted: true });
    }

    const [{ count: cntDet }, { count: cntCaja }] = await Promise.all([
      supabase.from('compras_detalle').select('*', { count: 'exact', head: true }).eq('categoria_principal_id', id),
      supabase.from('libro_caja_registros').select('*', { count: 'exact', head: true }).eq('categoria_principal_id', id),
    ]);

    if ((cntDet || 0) > 0 || (cntCaja || 0) > 0) {
      const { error } = await supabase
        .from('categorias_principales')
        .update({ activa: false, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return NextResponse.json({
        success: true,
        deactivatedOnly: true,
        message: 'La categoría principal tiene movimientos históricos; fue desactivada para conservar la integridad.',
      });
    }

    const { error } = await supabase.from('categorias_principales').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true, deleted: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando categoría' },
      { status: 500 }
    );
  }
}

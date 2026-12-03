import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export type GrupoContable =
  | 'COSTO_DIRECTO'
  | 'GASTO_OPERATIVO'
  | 'GASTO_ADMINISTRATIVO'
  | 'CUENTA_POR_COBRAR';

const DEFAULT_PUC_BY_GRUPO: Record<GrupoContable, string> = {
  COSTO_DIRECTO: '6140',
  GASTO_OPERATIVO: '5295',
  GASTO_ADMINISTRATIVO: '5195',
  CUENTA_POR_COBRAR: '1365',
};

function makeSlug(nombre: string, grupo: GrupoContable): string {
  const prefix =
    grupo === 'COSTO_DIRECTO'
      ? 'COSTO_'
      : grupo === 'GASTO_OPERATIVO'
        ? 'GASTO_OP_'
        : grupo === 'GASTO_ADMINISTRATIVO'
          ? 'GASTO_ADM_'
          : 'CXC_';
  const clean = nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return `${prefix}${clean || Date.now()}`;
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const includeInactive = searchParams.get('all') === '1';

    let query = supabase
      .from('contabilidad_categorias')
      .select('*')
      .order('orden_visual', { ascending: true })
      .order('nombre', { ascending: true });

    if (!includeInactive) {
      query = query.eq('activa', true);
    }

    const [{ data: categorias, error }, { data: pucCuentas }] = await Promise.all([
      query,
      supabase
        .from('puc_cuentas_4d')
        .select('codigo, nombre, clase, naturaleza')
        .eq('activa', true)
        .order('codigo', { ascending: true }),
    ]);

    if (error) throw error;
    return NextResponse.json({
      success: true,
      categorias: categorias || [],
      pucCuentas: pucCuentas || [],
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
    const nombre = String(body.nombre || '').trim();
    const grupo = String(body.grupo_contable || 'GASTO_OPERATIVO').trim() as GrupoContable;

    if (!nombre) {
      return NextResponse.json({ success: false, error: 'El nombre de la categoría es obligatorio.' }, { status: 400 });
    }
    if (!['COSTO_DIRECTO', 'GASTO_OPERATIVO', 'GASTO_ADMINISTRATIVO', 'CUENTA_POR_COBRAR'].includes(grupo)) {
      return NextResponse.json({ success: false, error: 'Grupo contable inválido.' }, { status: 400 });
    }

    const cuentaPuc = String(body.cuenta_puc_codigo || DEFAULT_PUC_BY_GRUPO[grupo]).trim();
    const slug = String(body.codigo_slug || makeSlug(nombre, grupo)).trim();
    const esGastoFijo = Boolean(body.es_gasto_fijo);
    const aplicaFacturas = body.aplica_facturas_proveedor !== undefined ? Boolean(body.aplica_facturas_proveedor) : grupo !== 'CUENTA_POR_COBRAR';
    const aplicaPos = body.aplica_pos_caja_menor !== undefined ? Boolean(body.aplica_pos_caja_menor) : true;
    const ordenVisual = Number(body.orden_visual || 999);
    const descripcion = body.descripcion ? String(body.descripcion).trim() : null;

    const { data, error } = await supabase
      .from('contabilidad_categorias')
      .insert({
        codigo_slug: slug,
        nombre,
        grupo_contable: grupo,
        cuenta_puc_codigo: cuentaPuc,
        es_gasto_fijo: esGastoFijo,
        aplica_facturas_proveedor: aplicaFacturas,
        aplica_pos_caja_menor: aplicaPos,
        orden_visual: ordenVisual,
        descripcion,
        activa: true,
      })
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, categoria: data });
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
    const id = String(body.id || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID de categoría requerido.' }, { status: 400 });
    }

    const { data: existing, error: errEx } = await supabase
      .from('contabilidad_categorias')
      .select('*')
      .eq('id', id)
      .single();
    if (errEx || !existing) {
      return NextResponse.json({ success: false, error: 'Categoría no encontrada.' }, { status: 404 });
    }

    const nuevoNombre = body.nombre !== undefined ? String(body.nombre).trim() : existing.nombre;
    if (!nuevoNombre) {
      return NextResponse.json({ success: false, error: 'El nombre no puede quedar vacío.' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {
      nombre: nuevoNombre,
      grupo_contable: body.grupo_contable ?? existing.grupo_contable,
      cuenta_puc_codigo: body.cuenta_puc_codigo ?? existing.cuenta_puc_codigo,
      es_gasto_fijo: body.es_gasto_fijo !== undefined ? Boolean(body.es_gasto_fijo) : existing.es_gasto_fijo,
      aplica_facturas_proveedor:
        body.aplica_facturas_proveedor !== undefined
          ? Boolean(body.aplica_facturas_proveedor)
          : existing.aplica_facturas_proveedor,
      aplica_pos_caja_menor:
        body.aplica_pos_caja_menor !== undefined
          ? Boolean(body.aplica_pos_caja_menor)
          : existing.aplica_pos_caja_menor,
      orden_visual: body.orden_visual !== undefined ? Number(body.orden_visual) : existing.orden_visual,
      activa: body.activa !== undefined ? Boolean(body.activa) : existing.activa,
      descripcion: body.descripcion !== undefined ? (body.descripcion ? String(body.descripcion).trim() : null) : existing.descripcion,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('contabilidad_categorias')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;

    // Si cambió el nombre o la cuenta PUC, propagar a documentos vinculados
    if (nuevoNombre !== existing.nombre || updates.cuenta_puc_codigo !== existing.cuenta_puc_codigo) {
      await Promise.all([
        supabase
          .from('compras')
          .update({ categoria: nuevoNombre, puc_causacion: String(updates.cuenta_puc_codigo) })
          .eq('categoria_contable_id', id),
        supabase
          .from('compras_detalle')
          .update({ categoria: nuevoNombre, puc_costo_gasto: String(updates.cuenta_puc_codigo) })
          .eq('categoria_contable_id', id),
        supabase
          .from('libro_caja_registros')
          .update({ categoria: nuevoNombre, puc_debito: String(updates.cuenta_puc_codigo) })
          .eq('categoria_contable_id', id),
      ]);
    }

    return NextResponse.json({ success: true, categoria: data });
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
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID requerido.' }, { status: 400 });
    }

    const [{ count: cntCompras }, { count: cntCaja }] = await Promise.all([
      supabase.from('compras').select('*', { count: 'exact', head: true }).eq('categoria_contable_id', id),
      supabase.from('libro_caja_registros').select('*', { count: 'exact', head: true }).eq('categoria_contable_id', id),
    ]);

    if ((cntCompras || 0) > 0 || (cntCaja || 0) > 0) {
      // Desactivar limpiamente para preservar integridad histórica
      const { error } = await supabase
        .from('contabilidad_categorias')
        .update({ activa: false, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return NextResponse.json({
        success: true,
        deactivatedOnly: true,
        message: 'La categoría tiene documentos históricos; fue desactivada para conservar la integridad contable.',
      });
    }

    const { error } = await supabase.from('contabilidad_categorias').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true, deleted: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando categoría' },
      { status: 500 }
    );
  }
}

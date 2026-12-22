import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeAdminOrGestorRequest } from '@/lib/authServer';
import { FULL_ADMIN_PERMISSIONS } from '@/lib/rbacPermissions';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authorizeAdminOrGestorRequest(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'No autorizado para consultar cargos.' },
        { status: auth.status }
      );
    }
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('pos_cargos')
      .select('*')
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ success: true, cargos: data || [] });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando cargos' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorizeAdminOrGestorRequest(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Solo Administración puede crear cargos.' },
        { status: auth.status }
      );
    }
    const body = await req.json();
    const nombre = String(body?.nombre || '').trim();
    if (!nombre) {
      return NextResponse.json({ success: false, error: 'El nombre del cargo es obligatorio.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const accesoAdminTotal = Boolean(body?.acceso_admin_total);
    const payload = accesoAdminTotal
      ? { nombre, es_sistema: false, ...FULL_ADMIN_PERMISSIONS, orden: Number(body?.orden ?? 20) }
      : {
          nombre,
          es_sistema: false,
          acceso_admin_total: false,
          acceso_pos_caja: Boolean(body?.acceso_pos_caja),
          acceso_comandas: Boolean(body?.acceso_comandas),
          acceso_libro_caja: Boolean(body?.acceso_libro_caja),
          acceso_costeo: Boolean(body?.acceso_costeo),
          acceso_ingreso_rapido: Boolean(body?.acceso_ingreso_rapido),
          es_domiciliario: Boolean(body?.es_domiciliario),
          aplica_consumo_personal: body?.aplica_consumo_personal !== false,
          orden: Number(body?.orden ?? 20),
        };

    const { data, error } = await supabase.from('pos_cargos').insert(payload).select('*').single();
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, cargo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error creando cargo' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await authorizeAdminOrGestorRequest(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Solo Administración puede modificar cargos.' },
        { status: auth.status }
      );
    }
    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id del cargo.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: existing } = await supabase.from('pos_cargos').select('*').eq('id', id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Cargo no encontrado.' }, { status: 404 });
    }

    const updatePayload: Record<string, unknown> = {};
    if (body?.nombre !== undefined && !existing.es_sistema) {
      const cleanName = String(body.nombre || '').trim();
      if (cleanName) updatePayload.nombre = cleanName;
    }

    const isRootAdminCargo = String(existing.nombre || '').toLowerCase() === 'administración';
    if (!isRootAdminCargo) {
      for (const field of [
        'acceso_admin_total',
        'acceso_pos_caja',
        'acceso_comandas',
        'acceso_libro_caja',
        'acceso_costeo',
        'acceso_ingreso_rapido',
        'es_domiciliario',
        'aplica_consumo_personal',
      ]) {
        if (typeof body?.[field] === 'boolean') {
          updatePayload[field] = body[field];
        }
      }
      if (updatePayload.acceso_admin_total === true) {
        Object.assign(updatePayload, FULL_ADMIN_PERMISSIONS);
      }
    }

    const { data, error } = await supabase
      .from('pos_cargos')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;

    // Si cambió nombre de un cargo personalizado, actualizar usuarios asignados a ese cargo
    if (updatePayload.nombre && updatePayload.nombre !== existing.nombre) {
      await supabase
        .from('libro_caja_usuarios')
        .update({ cargo_area: updatePayload.nombre })
        .eq('cargo_area', existing.nombre);
    }

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, cargo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando cargo' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await authorizeAdminOrGestorRequest(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Solo Administración puede eliminar cargos.' },
        { status: auth.status }
      );
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: existing } = await supabase.from('pos_cargos').select('*').eq('id', id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Cargo no encontrado.' }, { status: 404 });
    }
    if (existing.es_sistema) {
      return NextResponse.json(
        { success: false, error: `El cargo base "${existing.nombre}" no se puede eliminar.` },
        { status: 400 }
      );
    }

    // Reasignar usuarios de ese cargo eliminado a 'Servicio' para no dejar huérfanos
    await supabase
      .from('libro_caja_usuarios')
      .update({ cargo_area: 'Servicio' })
      .eq('cargo_area', existing.nombre);

    const { error } = await supabase.from('pos_cargos').delete().eq('id', id);
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando cargo' },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function isAdminOrGestorReq(req: NextRequest): Promise<boolean> {
  const adminToken = req.headers.get(ADMIN_ACCESS_HEADER);
  if (adminToken) {
    const adminSession = await verifyAdminAccessToken(adminToken);
    if (adminSession) return true;
  }

  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const bearerToken = extractBearerToken(req);
  const session = await verifyAuthToken(bearerToken || cookieToken);
  if (!session) return false;

  const sysRole = normalizeSystemRole(session.role, session.username);
  return sysRole === 'ADMIN' || sysRole === 'GESTOR' || session.permissions?.acceso_admin_total === true;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await isAdminOrGestorReq(req))) {
      return NextResponse.json(
        { success: false, error: 'Se requiere rol ADMIN o GESTOR para consultar categorías POS.' },
        { status: 403 }
      );
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('pos_categorias')
      .select('id, nombre, es_inventariable, requiere_comanda, orden, activa')
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
    if (error) throw error;

    const categorias = (data || []).map((c) => ({
      ...c,
      es_inventariable: Boolean(c.es_inventariable),
      requiere_comanda: c.requiere_comanda !== false,
      orden: Number(c.orden ?? 0),
      activa: c.activa !== false,
    }));

    return NextResponse.json(
      { success: true, categorias },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error cargando categorías' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAdminOrGestorReq(req))) {
      return NextResponse.json(
        { success: false, error: 'Solo ADMIN o GESTOR pueden crear categorías.' },
        { status: 403 }
      );
    }
    const body = await req.json();
    const nombre = String(body?.nombre || '').trim().toUpperCase();
    if (!nombre) {
      return NextResponse.json({ success: false, error: 'Nombre de categoría requerido.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('pos_categorias')
      .insert({
        nombre,
        es_inventariable: Boolean(body?.es_inventariable),
        requiere_comanda: body?.requiere_comanda !== false,
        orden: Number(body?.orden ?? 0),
        activa: body?.activa !== false,
      })
      .select('id, nombre, es_inventariable, requiere_comanda, orden, activa')
      .single();
    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, categoria: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error creando categoría' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    if (!(await isAdminOrGestorReq(req))) {
      return NextResponse.json(
        { success: false, error: 'Solo ADMIN o GESTOR pueden editar categorías.' },
        { status: 403 }
      );
    }
    const body = await req.json();
    const id = String(body?.id || '').trim();
    const nombre = String(body?.nombre || '').trim().toUpperCase();
    const oldNombre = String(body?.old_nombre || '').trim().toUpperCase();
    if (!id || !nombre) {
      return NextResponse.json({ success: false, error: 'ID y nombre requeridos.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: prevCat } = await supabase
      .from('pos_categorias')
      .select('nombre, es_inventariable, requiere_comanda, orden, activa')
      .eq('id', id)
      .maybeSingle();

    const prevNombre = String(oldNombre || prevCat?.nombre || '').trim().toUpperCase();
    const esInventariable =
      body?.es_inventariable !== undefined
        ? Boolean(body.es_inventariable)
        : Boolean(prevCat?.es_inventariable);
    const requiereComanda =
      body?.requiere_comanda !== undefined
        ? Boolean(body.requiere_comanda)
        : prevCat?.requiere_comanda !== false;
    const orden = body?.orden !== undefined ? Number(body.orden || 0) : Number(prevCat?.orden || 0);
    const activa = body?.activa !== undefined ? Boolean(body.activa) : prevCat?.activa !== false;

    const { data, error } = await supabase
      .from('pos_categorias')
      .update({
        nombre,
        es_inventariable: esInventariable,
        requiere_comanda: requiereComanda,
        orden,
        activa,
      })
      .eq('id', id)
      .select('id, nombre, es_inventariable, requiere_comanda, orden, activa')
      .single();
    if (error) throw error;

    const nowIso = new Date().toISOString();
    const shouldCascadeRename = Boolean(prevNombre && prevNombre !== nombre);
    const shouldCascadeFlags =
      body?.es_inventariable !== undefined || body?.requiere_comanda !== undefined;

    if (shouldCascadeRename || shouldCascadeFlags) {
      const productUpdates: Record<string, unknown> = {
        updated_at: nowIso,
      };
      if (shouldCascadeRename) {
        productUpdates.categoria = nombre;
      }
      if (body?.es_inventariable !== undefined) {
        productUpdates.controla_inventario = esInventariable;
      }
      if (body?.requiere_comanda !== undefined) {
        productUpdates.requiere_comanda = requiereComanda;
      }

      const targetCategory = shouldCascadeRename ? prevNombre : nombre;
      await supabase
        .from('productos_venta')
        .update(productUpdates)
        .ilike('categoria', targetCategory);
    }

    await bumpPosCatalogVersion(supabase);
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
    if (!(await isAdminOrGestorReq(req))) {
      return NextResponse.json(
        { success: false, error: 'Solo ADMIN o GESTOR pueden eliminar categorías.' },
        { status: 403 }
      );
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    const reassignTo = String(searchParams.get('reassign_to') || '').trim().toUpperCase();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: catRow, error: catErr } = await supabase
      .from('pos_categorias')
      .select('id, nombre')
      .eq('id', id)
      .maybeSingle();
    if (catErr) throw catErr;
    if (!catRow) {
      return NextResponse.json({ success: false, error: 'Categoría no encontrada.' }, { status: 404 });
    }

    const catNombre = String(catRow.nombre || '').trim().toUpperCase();
    const { count } = await supabase
      .from('productos_venta')
      .select('id', { count: 'exact', head: true })
      .ilike('categoria', catNombre);
    const productosCount = Number(count || 0);

    if (productosCount > 0) {
      if (reassignTo && reassignTo !== catNombre) {
        const nowIso = new Date().toISOString();
        const { error: reassignErr } = await supabase
          .from('productos_venta')
          .update({ categoria: reassignTo, updated_at: nowIso })
          .ilike('categoria', catNombre);
        if (reassignErr) throw reassignErr;
      } else {
        return NextResponse.json(
          {
            success: false,
            error: `La categoría "${catNombre}" tiene ${productosCount} producto(s) asociado(s). Desactívala o reasigna los productos antes de eliminarla.`,
            productosCount,
            categoria: catNombre,
          },
          { status: 409 }
        );
      }
    }

    const { error } = await supabase.from('pos_categorias').delete().eq('id', id);
    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, reassignedTo: reassignTo || null, productosCount });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando categoría' },
      { status: 500 }
    );
  }
}

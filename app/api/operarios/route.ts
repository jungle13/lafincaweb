import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import {
  hasAnyInteractiveAccess,
  resolveEffectivePermissions,
  type CargoPermissions,
} from '@/lib/rbacPermissions';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function authorizeManager(req: NextRequest) {
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const token = cookieToken || bearer || elianaHeader;
  const session = await verifyAuthToken(token);
  if (!session) return null;
  const role = normalizeSystemRole(session.role, session.username);
  if (role === 'ADMIN' || role === 'GESTOR') return { session, role };
  return null;
}

function deriveRoleColumns(perms: CargoPermissions): { rol: string; rol_sistema: string } {
  if (perms.acceso_admin_total) return { rol: 'ADMIN', rol_sistema: 'ADMIN' };
  if (perms.acceso_costeo || perms.acceso_ingreso_rapido) return { rol: 'CAJERO', rol_sistema: 'BODEGA' };
  if (hasAnyInteractiveAccess(perms)) return { rol: 'CAJERO', rol_sistema: 'OPERATIVO_POS' };
  return { rol: 'CAJERO', rol_sistema: 'SIN_ACCESO' };
}

export async function GET() {
  try {
    const supabase = getSupabase();
    const [{ data, error }, { data: cargos }] = await Promise.all([
      supabase
        .from('libro_caja_usuarios')
        .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo, created_at')
        .order('cargo_area', { ascending: true })
        .order('nombre_cajero', { ascending: true }),
      supabase
        .from('pos_cargos')
        .select('*')
        .order('orden', { ascending: true })
        .order('nombre', { ascending: true }),
    ]);

    if (error) throw error;
    return NextResponse.json({ success: true, operarios: data || [], cargos: cargos || [] });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error consultando operarios';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth) {
      return NextResponse.json({ success: false, error: 'No autorizado para gestionar operarios.' }, { status: 403 });
    }

    const body = await req.json();
    const username = String(body?.username || '').trim().toLowerCase().replace(/\s+/g, '');
    const nombre_cajero = String(body?.nombre_cajero || '').trim().toUpperCase();
    const password_pin = String(body?.password_pin || '1234').trim();
    const telefono = String(body?.telefono || '').trim();
    const correo = String(body?.correo || '').trim();
    const cargo_area = String(body?.cargo_area || 'Servicio').trim() || 'Servicio';
    const permisos_override =
      body?.permisos_override && typeof body.permisos_override === 'object' ? body.permisos_override : null;

    if (!username || !nombre_cajero) {
      return NextResponse.json({ success: false, error: 'Usuario y nombre completo son obligatorios.' }, { status: 400 });
    }
    if (password_pin.length < 4) {
      return NextResponse.json({ success: false, error: 'La contraseña / PIN debe tener al menos 4 dígitos.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: cargoRow } = await supabase
      .from('pos_cargos')
      .select('*')
      .ilike('nombre', cargo_area)
      .maybeSingle();

    const effectiveCargo = cargoRow?.nombre || cargo_area;
    const perms = resolveEffectivePermissions({
      username,
      cargoArea: effectiveCargo,
      cargoRecord: (cargoRow as Partial<CargoPermissions> | null) || null,
      override: permisos_override,
    });
    const roleCols = deriveRoleColumns(perms);

    const { data, error } = await supabase
      .from('libro_caja_usuarios')
      .insert({
        username,
        nombre_cajero,
        password_pin,
        password_sistema: password_pin,
        pos_pin: password_pin,
        telefono,
        correo,
        cargo_area: effectiveCargo,
        permisos_override,
        rol: roleCols.rol,
        rol_sistema: roleCols.rol_sistema,
        caja_predeterminada: String(body?.caja_predeterminada || 'CAJA PRINCIPAL').trim(),
        activo: true,
      })
      .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, operario: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error creando operario';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth) {
      return NextResponse.json({ success: false, error: 'No autorizado para editar operarios.' }, { status: 403 });
    }

    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id del operario.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('libro_caja_usuarios')
      .select('id, username, cargo_area, permisos_override')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Operario no encontrado.' }, { status: 404 });
    }

    const updatePayload: Record<string, unknown> = {};
    if (body?.nombre_cajero !== undefined) updatePayload.nombre_cajero = String(body.nombre_cajero).trim().toUpperCase();
    if (body?.telefono !== undefined) updatePayload.telefono = String(body.telefono).trim();
    if (body?.correo !== undefined) updatePayload.correo = String(body.correo).trim();

    let nextCargo = String(existing.cargo_area || 'Servicio');
    if (body?.cargo_area !== undefined && String(body.cargo_area).trim()) {
      nextCargo = String(body.cargo_area).trim();
      updatePayload.cargo_area = nextCargo;
    }

    let nextOverride = existing.permisos_override as Partial<CargoPermissions> | null;
    if (body?.permisos_override !== undefined) {
      nextOverride = body.permisos_override && typeof body.permisos_override === 'object' ? body.permisos_override : null;
      updatePayload.permisos_override = nextOverride;
    }

    const { data: cargoRow } = await supabase
      .from('pos_cargos')
      .select('*')
      .ilike('nombre', nextCargo)
      .maybeSingle();

    if (cargoRow?.nombre) {
      updatePayload.cargo_area = cargoRow.nombre;
    }

    const perms = resolveEffectivePermissions({
      username: existing.username,
      cargoArea: cargoRow?.nombre || nextCargo,
      cargoRecord: (cargoRow as Partial<CargoPermissions> | null) || null,
      override: nextOverride,
    });
    const roleCols = deriveRoleColumns(perms);
    updatePayload.rol = roleCols.rol;
    updatePayload.rol_sistema = roleCols.rol_sistema;

    if (body?.password_pin !== undefined && String(body.password_pin).trim() !== '') {
      const cleanPin = String(body.password_pin).trim();
      if (cleanPin.length < 4) {
        return NextResponse.json({ success: false, error: 'La contraseña / PIN debe tener al menos 4 dígitos.' }, { status: 400 });
      }
      updatePayload.password_pin = cleanPin;
      updatePayload.password_sistema = cleanPin;
      updatePayload.pos_pin = cleanPin;
    }

    if (typeof body?.activo === 'boolean') {
      updatePayload.activo = body.activo;
    }

    const { data, error } = await supabase
      .from('libro_caja_usuarios')
      .update(updatePayload)
      .eq('id', id)
      .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, operario: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error actualizando operario';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth) {
      return NextResponse.json({ success: false, error: 'No autorizado para eliminar personal.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('libro_caja_usuarios')
      .select('id, username, rol_sistema')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Usuario no encontrado.' }, { status: 404 });
    }

    const targetUname = String(existing.username || '').toLowerCase();
    if (targetUname === 'admin') {
      return NextResponse.json({ success: false, error: 'El usuario raíz @admin no se puede eliminar.' }, { status: 403 });
    }
    if (targetUname === String(auth.session.username || '').toLowerCase()) {
      return NextResponse.json({ success: false, error: 'No puedes eliminar tu propia sesión activa.' }, { status: 400 });
    }

    const { error } = await supabase.from('libro_caja_usuarios').delete().eq('id', id);
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error eliminando personal';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

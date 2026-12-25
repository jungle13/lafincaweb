import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeAdminOrGestorRequest } from '@/lib/authServer';
import {
  hasAnyInteractiveAccess,
  resolveEffectivePermissions,
  type CargoPermissions,
} from '@/lib/rbacPermissions';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';
import { resolveOperarioCredentialsPayload } from '@/lib/posAdminUsersClientsHelpers';
import {
  extractEffectiveOperarioPosPin,
  findConflictingOperarioIds,
  findDuplicatePosPinConflict,
  isValidFourDigitPin,
} from '@/lib/posPinAuthEngine';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function authorizeManager(req: NextRequest) {
  return authorizeAdminOrGestorRequest(req);
}

function sanitizeOperarioRow(
  row: Record<string, unknown>,
  conflictIds?: ReadonlySet<string>
) {
  const rawPosPin = String(row.pos_pin ?? '').trim();
  const rawPwdSistema = String(row.password_sistema ?? '').trim();
  const rawPwdPin = String(row.password_pin ?? '').trim();
  const effectiveFourDigitPin = extractEffectiveOperarioPosPin({
    pos_pin: rawPosPin,
    password_pin: rawPwdPin,
  });
  const idStr = String(row.id ?? '').trim();
  return {
    id: row.id,
    username: row.username,
    nombre_cajero: row.nombre_cajero,
    rol: row.rol,
    rol_sistema: row.rol_sistema,
    cargo_area: row.cargo_area,
    permisos_override: row.permisos_override ?? null,
    telefono: row.telefono ?? '',
    correo: row.correo ?? '',
    caja_predeterminada: row.caja_predeterminada ?? '',
    activo: row.activo !== false,
    created_at: row.created_at ?? null,
    has_pos_pin: rawPosPin.length >= 4,
    has_password: rawPwdSistema.length > 0 || rawPwdPin.length > 0,
    has_valid_4digit_pin: effectiveFourDigitPin !== null,
    pin_conflict: Boolean(idStr && conflictIds?.has(idStr)),
  };
}

function deriveRoleColumns(perms: CargoPermissions): { rol: string; rol_sistema: string } {
  if (perms.acceso_admin_total) return { rol: 'ADMIN', rol_sistema: 'ADMIN' };
  if (perms.acceso_costeo || perms.acceso_ingreso_rapido) return { rol: 'CAJERO', rol_sistema: 'BODEGA' };
  if (hasAnyInteractiveAccess(perms)) return { rol: 'CAJERO', rol_sistema: 'OPERATIVO_POS' };
  return { rol: 'CAJERO', rol_sistema: 'SIN_ACCESO' };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'No autorizado para consultar operarios.' },
        { status: auth.status }
      );
    }

    const supabase = getSupabase();
    const [{ data, error }, { data: cargos }] = await Promise.all([
      supabase
        .from('libro_caja_usuarios')
        .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo, created_at, pos_pin, password_sistema, password_pin')
        .order('cargo_area', { ascending: true })
        .order('nombre_cajero', { ascending: true }),
      supabase
        .from('pos_cargos')
        .select('*')
        .order('orden', { ascending: true })
        .order('nombre', { ascending: true }),
    ]);

    if (error) throw error;
    const rawRows = (data || []) as unknown as Array<Record<string, unknown>>;
    const conflictIds = findConflictingOperarioIds(rawRows);
    const sanitized = rawRows.map((row) => sanitizeOperarioRow(row, conflictIds));
    return NextResponse.json({ success: true, operarios: sanitized, cargos: cargos || [] });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error consultando operarios';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'No autorizado para gestionar operarios.' },
        { status: auth.status }
      );
    }

    const body = await req.json();
    const username = String(body?.username || '').trim().toLowerCase().replace(/\s+/g, '');
    const nombre_cajero = String(body?.nombre_cajero || '').trim().toUpperCase();
    const telefono = String(body?.telefono || '').trim();
    const correo = String(body?.correo || '').trim();
    const cargo_area = String(body?.cargo_area || 'Servicio').trim() || 'Servicio';
    const permisos_override =
      body?.permisos_override && typeof body.permisos_override === 'object' ? body.permisos_override : null;

    if (!username || !nombre_cajero) {
      return NextResponse.json({ success: false, error: 'Usuario y nombre completo son obligatorios.' }, { status: 400 });
    }

    const credResult = resolveOperarioCredentialsPayload({
      password_pin: body?.password_pin,
      password_sistema: body?.password_sistema,
      pos_pin: body?.pos_pin,
      isCreate: true,
    });
    if (!credResult.valid) {
      return NextResponse.json({ success: false, error: credResult.error }, { status: 400 });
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
    const nextActivo = typeof body?.activo === 'boolean' ? body.activo : true;

    const effectivePosPin = extractEffectiveOperarioPosPin({
      pos_pin: credResult.fields.pos_pin,
      password_pin: credResult.fields.password_pin,
    });

    if (nextActivo) {
      if (perms.acceso_comandas === true && !perms.es_domiciliario && !isValidFourDigitPin(effectivePosPin)) {
        return NextResponse.json(
          {
            success: false,
            code: 'INVALID_POS_PIN',
            error: 'Los usuarios con acceso a comanderas requieren un PIN numérico de exactamente 4 dígitos.',
          },
          { status: 400 }
        );
      }

      if (effectivePosPin) {
        const { data: activeUsers, error: activeErr } = await supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, pos_pin, password_pin, activo')
          .eq('activo', true);
        if (activeErr) throw activeErr;

        const conflict = findDuplicatePosPinConflict(activeUsers || [], effectivePosPin);
        if (conflict) {
          const conflictName = String(conflict.nombre_cajero || conflict.username || 'otro usuario').trim();
          return NextResponse.json(
            {
              success: false,
              code: 'DUPLICATE_POS_PIN',
              error: `El PIN de 4 dígitos ya está asignado a ${conflictName}. Elige un PIN único.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const { data, error } = await supabase
      .from('libro_caja_usuarios')
      .insert({
        username,
        nombre_cajero,
        ...credResult.fields,
        telefono,
        correo,
        cargo_area: effectiveCargo,
        permisos_override,
        rol: roleCols.rol,
        rol_sistema: roleCols.rol_sistema,
        caja_predeterminada: String(body?.caja_predeterminada || 'CAJA PRINCIPAL').trim(),
        activo: nextActivo,
      })
      .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo, created_at, pos_pin, password_sistema, password_pin')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({
      success: true,
      operario: sanitizeOperarioRow(data as unknown as Record<string, unknown>),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error creando operario';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'No autorizado para editar operarios.' },
        { status: auth.status }
      );
    }

    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta id del operario.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('libro_caja_usuarios')
      .select('id, username, cargo_area, permisos_override, pos_pin, password_pin, password_sistema, activo')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Operario no encontrado.' }, { status: 404 });
    }

    const updatePayload: Record<string, unknown> = {};
    if (body?.nombre_cajero !== undefined) updatePayload.nombre_cajero = String(body.nombre_cajero).trim().toUpperCase();
    if (body?.telefono !== undefined) updatePayload.telefono = String(body.telefono).trim();
    if (body?.correo !== undefined) updatePayload.correo = String(body.correo).trim();
    if (body?.caja_predeterminada !== undefined) {
      updatePayload.caja_predeterminada = String(body.caja_predeterminada).trim();
    }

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

    const credResult = resolveOperarioCredentialsPayload({
      password_pin: body?.password_pin,
      password_sistema: body?.password_sistema,
      pos_pin: body?.pos_pin,
      isCreate: false,
    });
    if (!credResult.valid) {
      return NextResponse.json({ success: false, error: credResult.error }, { status: 400 });
    }
    Object.assign(updatePayload, credResult.fields);

    if (typeof body?.activo === 'boolean') {
      updatePayload.activo = body.activo;
    }

    const nextActivo =
      typeof body?.activo === 'boolean' ? body.activo : existing.activo !== false;
    const resultingPosPin = extractEffectiveOperarioPosPin({
      pos_pin:
        updatePayload.pos_pin !== undefined ? String(updatePayload.pos_pin) : existing.pos_pin,
      password_pin:
        updatePayload.password_pin !== undefined
          ? String(updatePayload.password_pin)
          : existing.password_pin,
    });

    if (nextActivo) {
      if (perms.acceso_comandas === true && !perms.es_domiciliario && !isValidFourDigitPin(resultingPosPin)) {
        return NextResponse.json(
          {
            success: false,
            code: 'INVALID_POS_PIN',
            error: 'Los usuarios con acceso a comanderas requieren un PIN numérico de exactamente 4 dígitos.',
          },
          { status: 400 }
        );
      }

      if (resultingPosPin) {
        const { data: activeUsers, error: activeErr } = await supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, pos_pin, password_pin, activo')
          .eq('activo', true);
        if (activeErr) throw activeErr;

        const conflict = findDuplicatePosPinConflict(activeUsers || [], resultingPosPin, id);
        if (conflict) {
          const conflictName = String(conflict.nombre_cajero || conflict.username || 'otro usuario').trim();
          return NextResponse.json(
            {
              success: false,
              code: 'DUPLICATE_POS_PIN',
              error: `El PIN de 4 dígitos ya está asignado a ${conflictName}. Elige un PIN único.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const { data, error } = await supabase
      .from('libro_caja_usuarios')
      .update(updatePayload)
      .eq('id', id)
      .select('id, username, nombre_cajero, rol, rol_sistema, cargo_area, permisos_override, telefono, correo, caja_predeterminada, activo, created_at, pos_pin, password_sistema, password_pin')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({
      success: true,
      operario: sanitizeOperarioRow(data as unknown as Record<string, unknown>),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error actualizando operario';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await authorizeManager(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'No autorizado para eliminar personal.' },
        { status: auth.status }
      );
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

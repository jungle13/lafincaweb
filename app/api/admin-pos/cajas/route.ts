import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { generatePairingCode } from '@/lib/comanderoBridgeSecurity';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';

export const dynamic = 'force-dynamic';

async function canAssignPeripheralsReq(req: NextRequest): Promise<boolean> {
  if (await isAdminReq(req)) return true;
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const token = cookieToken || bearer || elianaHeader;
  const session = await verifyAuthToken(token);
  if (session) return true;
  const devId = req.headers.get('x-eliana-device-id')?.trim() || '';
  if (devId) {
    const supabase = getSupabase();
    const { data: boundCaja } = await supabase
      .from('pos_cajas')
      .select('id, tipo_terminal, activa')
      .eq('device_id', devId)
      .eq('activa', true)
      .maybeSingle();
    if (boundCaja && boundCaja.tipo_terminal !== 'COMANDERO_SALON') return true;
  }
  return false;
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function isAdminReq(req: NextRequest): Promise<boolean> {
  const adminAccessTok = req.headers.get(ADMIN_ACCESS_HEADER)?.trim();
  if (adminAccessTok && (await verifyAdminAccessToken(adminAccessTok))) {
    return true;
  }
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const token = cookieToken || bearer || elianaHeader;
  const session = await verifyAuthToken(token);
  if (!session) return false;
  return normalizeSystemRole(session.role, session.username) === 'ADMIN';
}

export async function GET() {
  try {
    const supabase = getSupabase();
    const todayStr = getColombiaDateStr();
    const [{ data: cajas, error }, { data: sesionesHoy }] = await Promise.all([
      supabase
        .from('pos_cajas')
        .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa, pairing_code, allow_cloud_mobile, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id, created_at')
        .order('es_principal', { ascending: false })
        .order('nombre', { ascending: true }),
      supabase
        .from('libro_caja_sesiones')
        .select('caja_nombre, estado')
        .eq('fecha', todayStr)
        .eq('estado', 'ABIERTA'),
    ]);
    if (error) throw error;

    const abiertasSet = new Set(
      (sesionesHoy || []).map((s: { caja_nombre?: string }) => String(s.caja_nombre || '').toUpperCase())
    );

    const enriched = (cajas || []).map((c: Record<string, unknown>) => ({
      ...c,
      vinculada: Boolean(c.device_id),
      turno_abierto: abiertasSet.has(String(c.nombre || '').toUpperCase()),
    }));

    return NextResponse.json({ success: true, cajas: enriched });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando cajas' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede crear cajas.' }, { status: 403 });
    }
    const body = await req.json();
    const nombre = String(body?.nombre || '').trim().toUpperCase();
    const password_caja = String(body?.password_caja || '1234').trim();
    const es_principal = Boolean(body?.es_principal);
    const tipo_terminal = es_principal
      ? 'CAJA_COBRO'
      : body?.tipo_terminal === 'COMANDERO_SALON'
        ? 'COMANDERO_SALON'
        : 'CAJA_COBRO';

    if (!nombre || !password_caja) {
      return NextResponse.json({ success: false, error: 'Nombre y contraseña de caja son obligatorios.' }, { status: 400 });
    }

    const supabase = getSupabase();
    if (es_principal) {
      await supabase.from('pos_cajas').update({ es_principal: false }).neq('nombre', nombre);
    }

    const pairing_code = String(body?.pairing_code || generatePairingCode(nombre)).trim().toUpperCase();
    const { data, error } = await supabase
      .from('pos_cajas')
      .insert({ nombre, password_caja, es_principal, tipo_terminal, activa: true, pairing_code, allow_cloud_mobile: true })
      .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa, pairing_code, allow_cloud_mobile, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
      .single();
    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, caja: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error creando caja' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id de caja.' }, { status: 400 });

    if (body?.action === 'ASSIGN_PERIPHERALS') {
      if (!(await canAssignPeripheralsReq(req))) {
        return NextResponse.json({ success: false, error: 'No autorizado para asignar periféricos.' }, { status: 403 });
      }
    } else if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede editar cajas.' }, { status: 403 });
    }

    const supabase = getSupabase();

    if (body?.action === 'LIBERAR_PC') {
      const { data, error } = await supabase
        .from('pos_cajas')
        .update({ device_id: null, device_token_hash: null, ip_local: '', ultima_conexion_at: null })
        .eq('id', id)
        .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa, pairing_code, allow_cloud_mobile, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
        .single();
      if (error) throw error;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, caja: data });
    }

    if (body?.action === 'ASSIGN_PERIPHERALS') {
      const { data: currentRow, error: errCur } = await supabase
        .from('pos_cajas')
        .select('id, tipo_terminal')
        .eq('id', id)
        .single();
      if (errCur || !currentRow) {
        return NextResponse.json({ success: false, error: 'Terminal no encontrada.' }, { status: 404 });
      }
      const isComandero = currentRow.tipo_terminal === 'COMANDERO_SALON';
      if (isComandero && body?.monedero_dispositivo_id) {
        return NextResponse.json(
          { success: false, error: 'Los Comanderos de Salón no pueden tener cajón monedero asignado.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('pos_cajas')
        .update({
          impresora_recibos_id: body?.impresora_recibos_id || null,
          impresora_comandas_id: body?.impresora_comandas_id || null,
          monedero_dispositivo_id: isComandero ? null : body?.monedero_dispositivo_id || null,
        })
        .eq('id', id)
        .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
        .single();
      if (error) throw error;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, caja: data });
    }

    const nombre = String(body?.nombre || '').trim().toUpperCase();
    const es_principal = Boolean(body?.es_principal);
    const tipo_terminal = es_principal
      ? 'CAJA_COBRO'
      : body?.tipo_terminal === 'COMANDERO_SALON'
        ? 'COMANDERO_SALON'
        : 'CAJA_COBRO';
    if (!nombre) return NextResponse.json({ success: false, error: 'Nombre requerido.' }, { status: 400 });

    if (es_principal) {
      await supabase.from('pos_cajas').update({ es_principal: false }).neq('id', id);
    }

    const updatePayload: Record<string, unknown> = {
      nombre,
      es_principal,
      tipo_terminal,
      activa: body?.activa !== false,
    };
    if (body?.password_caja && String(body.password_caja).trim()) {
      updatePayload.password_caja = String(body.password_caja).trim();
    }

    const { data, error } = await supabase
      .from('pos_cajas')
      .update(updatePayload)
      .eq('id', id)
      .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
      .single();
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, caja: data });
  } catch (err: unknown) {
    const errMsg =
      err instanceof Error
        ? err.message
        : typeof (err as { message?: unknown })?.message === 'string'
          ? String((err as { message: string }).message)
          : 'Error actualizando caja';
    return NextResponse.json(
      { success: false, error: errMsg },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede eliminar cajas.' }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const supabase = getSupabase();
    const { error } = await supabase.from('pos_cajas').delete().eq('id', id);
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando caja' },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function isAdminReq(req: NextRequest): Promise<boolean> {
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
    const [{ data: dispositivos, error }, { data: cajas }] = await Promise.all([
      supabase
        .from('pos_dispositivos')
        .select('*')
        .order('tipo', { ascending: true })
        .order('nombre', { ascending: true }),
      supabase
        .from('pos_cajas')
        .select('id, nombre, es_principal, tipo_terminal, ip_local, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
        .eq('activa', true)
        .order('es_principal', { ascending: false })
        .order('nombre', { ascending: true }),
    ]);
    if (error) throw error;
    return NextResponse.json({
      success: true,
      dispositivos: dispositivos || [],
      cajas: cajas || [],
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando dispositivos' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabase();

    // Auto-registro idempotente de impresoras detectadas en red/USB desde Caja Principal
    if (body?.action === 'AUTO_REGISTER_DETECTED') {
      const detected = Array.isArray(body?.detected) ? body.detected : [];
      const registered: unknown[] = [];
      for (const item of detected) {
        const direccion = String(item?.direccion || '').trim();
        if (!direccion) continue;
        const tipo = String(item?.tipo || 'IMPRESORA_TERMICA');
        const conexion = String(item?.conexion || (direccion.startsWith('usb:') ? 'USB_WINDOWS' : 'LAN_9100'));
        const defaultName =
          String(item?.nombre || '').trim() ||
          (direccion.startsWith('usb:')
            ? `Impresora USB (${direccion.replace('usb:', '')})`
            : `Impresora Red (${direccion})`);

        const { data: existing } = await supabase
          .from('pos_dispositivos')
          .select('*')
          .eq('direccion', direccion)
          .maybeSingle();

        if (existing) {
          const { data: upd } = await supabase
            .from('pos_dispositivos')
            .update({
              estado_conexion: 'ONLINE',
              caja_host_usb_id: item?.caja_host_usb_id || existing.caja_host_usb_id || null,
              host_ip_lan: item?.host_ip_lan || existing.host_ip_lan || null,
              ultima_deteccion_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .select('*')
            .single();
          if (upd) registered.push(upd);
        } else {
          const { data: ins } = await supabase
            .from('pos_dispositivos')
            .insert({
              nombre: defaultName,
              tipo,
              conexion,
              direccion,
              rol_uso: 'SIN_ASIGNAR',
              caja_host_usb_id: item?.caja_host_usb_id || null,
              host_ip_lan: item?.host_ip_lan || null,
              tiene_monedero_rj11: false,
              modelo_hardware: String(item?.modelo_hardware || '3NSTAR_RPT006'),
              modelo_monedero: String(item?.modelo_monedero || '3NSTAR_CD350'),
              ancho_papel: Number(item?.ancho_papel || 58),
              estado_conexion: 'ONLINE',
              ultima_deteccion_at: new Date().toISOString(),
              activo: true,
            })
            .select('*')
            .single();
          if (ins) registered.push(ins);
        }
      }

      // Auto-asignación transparente si la Caja que reportó aún no tiene impresora de recibos vinculada
      if (body?.caja_id && registered.length > 0) {
        const firstPrinter = registered[0] as { id?: string } | undefined;
        if (firstPrinter?.id) {
          const { data: cajaRow } = await supabase
            .from('pos_cajas')
            .select('id, tipo_terminal, impresora_recibos_id')
            .eq('id', body.caja_id)
            .maybeSingle();
          if (cajaRow && cajaRow.tipo_terminal === 'CAJA_COBRO' && !cajaRow.impresora_recibos_id) {
            await supabase
              .from('pos_cajas')
              .update({ impresora_recibos_id: firstPrinter.id })
              .eq('id', cajaRow.id);
          }
        }
      }
      return NextResponse.json({ success: true, dispositivos: registered });
    }

    if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede crear dispositivos.' }, { status: 403 });
    }

    const nombre = String(body?.nombre || '').trim();
    const tipo = String(body?.tipo || 'IMPRESORA_TERMICA');
    const conexion = String(body?.conexion || 'LAN_9100');
    const direccion = String(body?.direccion || '').trim();
    const rol_uso = String(body?.rol_uso || 'SIN_ASIGNAR');
    if (!nombre) {
      return NextResponse.json({ success: false, error: 'Nombre requerido.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('pos_dispositivos')
      .insert({
        nombre,
        tipo,
        conexion,
        direccion,
        rol_uso,
        caja_asignada_id: body?.caja_asignada_id || null,
        tiene_monedero_rj11: Boolean(body?.tiene_monedero_rj11),
        nombre_monedero: body?.nombre_monedero ? String(body.nombre_monedero).trim() : null,
        modelo_monedero: String(body?.modelo_monedero || '3NSTAR_CD350'),
        modelo_hardware: String(body?.modelo_hardware || '3NSTAR_RPT006'),
        ancho_papel: Number(body?.ancho_papel || 58),
        es_contingencia_cocina: Boolean(body?.es_contingencia_cocina),
        estado_conexion: 'ONLINE',
        activo: true,
      })
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, dispositivo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error guardando dispositivo' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabase();

    // Cambio rápido de contingencia: permite desviar comandas desde Caja o Admin
    if (body?.action === 'SET_CONTINGENCIA_COCINA') {
      const targetId = String(body?.id || '').trim();
      await supabase
        .from('pos_dispositivos')
        .update({ es_contingencia_cocina: false, updated_at: new Date().toISOString() })
        .neq('id', targetId || '00000000-0000-0000-0000-000000000000');

      if (targetId) {
        const { data, error } = await supabase
          .from('pos_dispositivos')
          .update({ es_contingencia_cocina: true, updated_at: new Date().toISOString() })
          .eq('id', targetId)
          .select('*')
          .single();
        if (error) throw error;
        return NextResponse.json({ success: true, dispositivo: data });
      }
      return NextResponse.json({ success: true, dispositivo: null });
    }

    if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede editar dispositivos.' }, { status: 403 });
    }

    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const { data, error } = await supabase
      .from('pos_dispositivos')
      .update({
        nombre: String(body?.nombre || '').trim(),
        tipo: String(body?.tipo || 'IMPRESORA_TERMICA'),
        conexion: String(body?.conexion || 'LAN_9100'),
        direccion: String(body?.direccion || '').trim(),
        rol_uso: String(body?.rol_uso || 'SIN_ASIGNAR'),
        caja_asignada_id: body?.caja_asignada_id || null,
        tiene_monedero_rj11: Boolean(body?.tiene_monedero_rj11),
        nombre_monedero: body?.nombre_monedero ? String(body.nombre_monedero).trim() : null,
        modelo_monedero: String(body?.modelo_monedero || '3NSTAR_CD350'),
        modelo_hardware: String(body?.modelo_hardware || '3NSTAR_RPT006'),
        ancho_papel: Number(body?.ancho_papel || 58),
        es_contingencia_cocina: Boolean(body?.es_contingencia_cocina),
        activo: body?.activo !== false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, dispositivo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando dispositivo' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!(await isAdminReq(req))) {
      return NextResponse.json({ success: false, error: 'Solo el administrador puede eliminar dispositivos.' }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const supabase = getSupabase();
    const { error } = await supabase.from('pos_dispositivos').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando dispositivo' },
      { status: 500 }
    );
  }
}

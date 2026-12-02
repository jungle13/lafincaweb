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
  const token = req.cookies.get(AUTH_COOKIE_NAME)?.value;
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
        .select('id, nombre, es_principal, tipo_terminal, ip_local, activa')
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
              tiene_monedero_rj11: false,
              modelo_hardware: '3NSTAR_RPT006',
              ancho_papel: 80,
              estado_conexion: 'ONLINE',
              ultima_deteccion_at: new Date().toISOString(),
              activo: true,
            })
            .select('*')
            .single();
          if (ins) registered.push(ins);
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
        modelo_hardware: String(body?.modelo_hardware || '3NSTAR_RPT006'),
        ancho_papel: Number(body?.ancho_papel || 80),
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
        modelo_hardware: String(body?.modelo_hardware || '3NSTAR_RPT006'),
        ancho_papel: Number(body?.ancho_papel || 80),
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

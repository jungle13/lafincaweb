import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { hashDeviceToken } from '@/lib/comanderoBridgeSecurity';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '@/lib/authServer';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const fecha = String(searchParams.get('fecha') || getColombiaDateStr()).trim();
    const usuario = String(searchParams.get('usuario') || '').trim();

    if (!usuario) {
      return NextResponse.json({ success: false, error: 'Usuario requerido' }, { status: 400 });
    }

    // Validar sesión web/desktop o token de comandera móvil
    const authCookie = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    const authHeader = req.headers.get('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const devToken = String(req.headers.get('x-eliana-device-token') || bearer || '').trim();
    const devId = String(req.headers.get('x-eliana-device-id') || '').trim();

    let authorized = false;
    if (authCookie || (bearer && !devId)) {
      const ses = await verifyAuthToken(authCookie || bearer);
      if (ses) authorized = true;
    }
    if (!authorized && devToken && devId) {
      const tokenHash = hashDeviceToken(devToken);
      const { data: term } = await supabase
        .from('pos_cajas')
        .select('id, activa, device_token_hash')
        .eq('device_id', devId)
        .maybeSingle();
      if (term && term.activa && term.device_token_hash === tokenHash) {
        authorized = true;
      }
    }

    if (!authorized) {
      return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 });
    }

    const { data: ordenes, error } = await supabase
      .from('pos_ordenes')
      .select('*, items:pos_orden_items(*)')
      .or(`fecha.eq.${fecha},estado.in.(ABIERTA,PRECUENTA)`)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const targetLower = usuario.trim().toLowerCase();
    const mias = (ordenes || []).filter((o: any) => {
      const m = String(o.mesero_nombre || '').trim().toLowerCase();
      const c = String(o.creado_por_usuario || '').trim().toLowerCase();
      const caj = String(o.cajero_nombre || '').trim().toLowerCase();
      return (
        (Boolean(m) && m === targetLower) ||
        (Boolean(c) && c === targetLower) ||
        (!m && !c && Boolean(caj) && caj === targetLower)
      );
    });

    const enriched = mias.map((o: any) => {
      const itemsActivos = (Array.isArray(o.items) ? o.items : [])
        .filter((it: any) => it.estado_comanda !== 'ANULADO')
        .sort((a: any, b: any) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      const comandadosTimestamps = itemsActivos
        .map((it: any) => it.comandado_at)
        .filter((ts: any): ts is string => typeof ts === 'string' && ts.trim().length > 0)
        .sort((a: string, b: string) => a.localeCompare(b));
      const hasComandados = itemsActivos.some(
        (it: any) => it.estado_comanda === 'COMANDADO' || Boolean(it.comandado_at)
      );
      let estadoMovimiento: 'GENERADO' | 'COMANDADO' | 'COBRADO' | 'CANCELADO' = 'GENERADO';
      let estadoCobro: 'COBRADO' | 'SIN_COBRAR' | 'CANCELADO' = 'SIN_COBRAR';
      if (o.estado === 'FACTURADA') {
        estadoMovimiento = 'COBRADO';
        estadoCobro = 'COBRADO';
      } else if (o.estado === 'ANULADA' || o.estado === 'DEVUELTA') {
        estadoMovimiento = 'CANCELADO';
        estadoCobro = 'CANCELADO';
      } else {
        estadoCobro = 'SIN_COBRAR';
        if (hasComandados) estadoMovimiento = 'COMANDADO';
      }

      const horaComanda = comandadosTimestamps[0] || o.created_at;

      return {
        ...o,
        estado_movimiento: estadoMovimiento,
        estado_cobro: estadoCobro,
        hora_comanda: horaComanda,
        items: itemsActivos,
      };
    });

    const totalCobrado = enriched
      .filter((o: any) => o.estado_cobro === 'COBRADO' && o.metodo_pago !== 'CONSUMO_INTERNO')
      .reduce((acc: number, o: any) => acc + Number(o.gran_total || 0), 0);

    const totalSinCobrar = enriched
      .filter((o: any) => o.estado_cobro === 'SIN_COBRAR')
      .reduce((acc: number, o: any) => acc + Number(o.gran_total || 0), 0);

    const cantidadCobrados = enriched.filter((o: any) => o.estado_cobro === 'COBRADO').length;
    const cantidadSinCobrar = enriched.filter((o: any) => o.estado_cobro === 'SIN_COBRAR').length;

    return NextResponse.json({
      success: true,
      fecha,
      usuario,
      totalCobrado,
      totalSinCobrar,
      cantidadTotal: enriched.length,
      cantidadCobrados,
      cantidadSinCobrar,
      cantidadComandados: enriched.filter((o: any) => o.estado_movimiento === 'COMANDADO').length,
      cantidadCancelados: enriched.filter((o: any) => o.estado_cobro === 'CANCELADO').length,
      ordenes: enriched,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando movimientos' },
      { status: 500 }
    );
  }
}

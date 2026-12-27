import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getColombiaDateStr } from '@/lib/dateUtils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

const VALID_KDS_STATES = new Set(['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO']);

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const todayStr = getColombiaDateStr();
    const { data: ordenes, error } = await supabase
      .from('pos_ordenes')
      .select('*, items:pos_orden_items(*)')
      .or(`fecha.eq.${todayStr},estado.in.(ABIERTA,PRECUENTA)`)
      .in('estado_cocina', ['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO'])
      .neq('estado', 'ANULADA')
      .order('cocina_updated_at', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw error;

    const kdsOrdenes = (ordenes || [])
      .map((o: any) => ({
        ...o,
        items: (o.items || []).filter(
          (it: any) =>
            it.estado_comanda === 'COMANDADO' ||
            it.estado_kds === 'CANCELADO' ||
            (it.estado_comanda === 'ANULADO' && Boolean(it.comandado_at))
        ),
      }))
      .filter((o: any) => o.items.length > 0);

    const etag = `"${createHash('sha1').update(JSON.stringify(kdsOrdenes)).digest('hex').slice(0, 16)}"`;
    const headers = {
      ETag: etag,
      'Cache-Control': 'private, no-cache, must-revalidate',
    };
    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(
      {
        success: true,
        ordenes: kdsOrdenes,
        syncedAt: new Date().toISOString(),
      },
      { headers }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando Kanban de Cocina' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const ordenId = String(body?.orden_id || '').trim();
    const nextEstado = String(body?.estado_cocina || '').trim().toUpperCase();

    if (!ordenId || !VALID_KDS_STATES.has(nextEstado)) {
      return NextResponse.json(
        { success: false, error: 'orden_id y estado_cocina válido son requeridos.' },
        { status: 400 }
      );
    }

    const supabase = getSupabase();
    const nowIso = new Date().toISOString();

    const { data: updated, error } = await supabase
      .from('pos_ordenes')
      .update({
        estado_cocina: nextEstado,
        cocina_updated_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', ordenId)
      .select('*')
      .single();

    if (error) throw error;

    await supabase
      .from('pos_orden_items')
      .update({ estado_kds: nextEstado })
      .eq('orden_id', ordenId)
      .eq('estado_comanda', 'COMANDADO');

    return NextResponse.json({ success: true, orden: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando estado en cocina' },
      { status: 500 }
    );
  }
}

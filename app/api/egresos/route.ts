import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPeriodOpen } from '@/lib/accountingPeriodGuard';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action');
    if (action === 'NEXT_CONSECUTIVO') {
      const { data: ceCode, error: ceErr } = await supabase.rpc('rpc_siguiente_consecutivo_egreso');
      if (ceErr) throw ceErr;
      return NextResponse.json({
        success: true,
        consecutivo: ceCode || 'CE-0001',
      });
    }

    const periodoId = searchParams.get('periodo_id');
    const estado = searchParams.get('estado');

    let q = supabase
      .from('comprobantes_egreso')
      .select('*, facturas:comprobante_egreso_facturas(id, compra_id, puc_pasivo_debitado, monto_aplicado, compra:compras(id, numero_factura, fecha, valor_total, categoria))')
      .order('fecha_pago', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(300);

    if (periodoId && periodoId !== 'TODOS' && /^per-\d{4}-\d{2}$/.test(periodoId)) {
      const ym = periodoId.replace('per-', '');
      q = q.gte('fecha_pago', `${ym}-01`).lte('fecha_pago', `${ym}-31`);
    }
    if (estado && estado !== 'TODOS') {
      q = q.eq('estado', estado);
    }

    const { data, error } = await q;
    if (error) throw error;

    return NextResponse.json({ success: true, egresos: data || [] });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error consultando egresos' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const body = await req.json();
    const fechaPago = String(body?.fecha_pago || new Date().toISOString().slice(0, 10)).slice(0, 10);

    const periodCheck = await assertPeriodOpen(supabase, fechaPago);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const { data, error } = await supabase.rpc('rpc_registrar_comprobante_egreso', {
      p_payload: {
        ...body,
        fecha_pago: fechaPago,
      },
    });
    if (error) throw error;

    return NextResponse.json({ success: true, comprobante: data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error registrando comprobante de egreso' }, { status: 500 });
  }
}

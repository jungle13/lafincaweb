import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPeriodOpen } from '@/lib/accountingPeriodGuard';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('comprobantes_egreso')
      .select('*, facturas:comprobante_egreso_facturas(id, compra_id, puc_pasivo_debitado, monto_aplicado, compra:compras(id, numero_factura, fecha, valor_total, valor_pagado, estado_pago, categoria, proveedor))')
      .eq('id', params.id)
      .single();

    if (error || !data) {
      return NextResponse.json({ success: false, error: 'Comprobante de egreso no encontrado' }, { status: 404 });
    }

    return NextResponse.json({ success: true, comprobante: data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error consultando comprobante' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: ce } = await supabase
      .from('comprobantes_egreso')
      .select('id, fecha_pago')
      .eq('id', params.id)
      .single();

    if (!ce) {
      return NextResponse.json({ success: false, error: 'Comprobante no encontrado' }, { status: 404 });
    }

    const periodCheck = await assertPeriodOpen(supabase, ce.fecha_pago);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const body = await req.json();
    const { data, error } = await supabase.rpc('rpc_anular_comprobante_egreso', {
      p_comprobante_id: params.id,
      p_motivo: String(body?.motivo || 'Anulado por administrador'),
    });
    if (error) throw error;

    return NextResponse.json({ success: true, result: data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error anulando comprobante' }, { status: 500 });
  }
}

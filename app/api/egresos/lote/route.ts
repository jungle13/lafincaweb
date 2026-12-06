import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPeriodOpen } from '@/lib/accountingPeriodGuard';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

interface EgresoLoteItem {
  compra_id: string;
  monto_abono?: number;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const body = await req.json();

    const items = Array.isArray(body?.items) ? (body.items as EgresoLoteItem[]) : [];
    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Debe seleccionar al menos una factura para generar egresos.' },
        { status: 400 }
      );
    }

    const fechaPago = String(body?.fecha_pago || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const periodCheck = await assertPeriodOpen(supabase, fechaPago);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const compraIds = items.map((i) => i.compra_id);
    const { data: comprasRows, error: errC } = await supabase
      .from('compras')
      .select('id, proveedor, valor_total, valor_pagado, estado_pago')
      .in('id', compraIds);

    if (errC) throw errC;

    const abonoMap = new Map(items.map((i) => [i.compra_id, i.monto_abono]));
    const byProveedor = new Map<string, Array<{ compra_id: string; monto: number }>>();

    for (const c of comprasRows || []) {
      const saldo = Math.max(0, Number(c.valor_total || 0) - Number(c.valor_pagado || 0));
      if (saldo <= 0) continue;
      const reqMonto = abonoMap.get(c.id);
      const monto = reqMonto !== undefined ? Math.min(saldo, Math.max(0, Number(reqMonto))) : saldo;
      if (monto <= 0) continue;

      const prov = String(c.proveedor || 'Proveedor General').trim();
      if (!byProveedor.has(prov)) byProveedor.set(prov, []);
      byProveedor.get(prov)!.push({ compra_id: c.id, monto });
    }

    if (byProveedor.size === 0) {
      return NextResponse.json(
        { success: false, error: 'Las facturas seleccionadas ya se encuentran pagadas o sin saldo pendiente.' },
        { status: 400 }
      );
    }

    const comprobantesCreados: Record<string, unknown>[] = [];
    const medioPago = String(body?.medio_pago || 'TRANSFERENCIA');
    const bancoCuenta = body?.banco_cuenta ? String(body.banco_cuenta) : null;
    const referenciaPago = body?.referencia_pago ? String(body.referencia_pago) : null;
    const observaciones = body?.observaciones ? String(body.observaciones) : 'Pago en lote desde Facturas Proveedores';

    for (const [provNombre, facturasProv] of Array.from(byProveedor.entries())) {
      const { data: ceCode, error: ceErr } = await supabase.rpc('rpc_siguiente_consecutivo_egreso');
      if (ceErr) throw ceErr;

      const { data: ceData, error: rpcErr } = await supabase.rpc('rpc_registrar_comprobante_egreso', {
        p_payload: {
          consecutivo: ceCode,
          fecha_pago: fechaPago,
          proveedor_nombre: provNombre,
          medio_pago: medioPago,
          puc_origen_fondos: medioPago === 'EFECTIVO' ? '1105' : '1110',
          banco_cuenta: bancoCuenta,
          referencia_pago: referenciaPago,
          observaciones,
          usuario: String(body?.usuario || 'Administración'),
          facturas: facturasProv.map((fp) => ({
            compra_id: fp.compra_id,
            monto_aplicado: fp.monto,
          })),
        },
      });
      if (rpcErr) throw rpcErr;
      comprobantesCreados.push(ceData);
    }

    return NextResponse.json({
      success: true,
      total_comprobantes: comprobantesCreados.length,
      comprobantes: comprobantesCreados,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error generando egresos en lote' },
      { status: 500 }
    );
  }
}

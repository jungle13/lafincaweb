import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPeriodOpen, resolvePeriodoIdFromFecha } from '@/lib/accountingPeriodGuard';
import { inferPucFromCategory } from '@/lib/colombianTaxEngine';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: compra, error } = await supabase
      .from('compras')
      .select('*')
      .eq('id', params.id)
      .single();

    if (error || !compra) {
      return NextResponse.json({ success: false, error: 'Factura no encontrada' }, { status: 404 });
    }

    const [{ data: items }, { data: ceLinks }, { data: provMatch }, { data: catalogo }] = await Promise.all([
      supabase
        .from('compras_detalle')
        .select('*')
        .eq('compra_id', compra.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('comprobante_egreso_facturas')
        .select('id, monto_aplicado, puc_pasivo_debitado, comprobante:comprobantes_egreso(*)')
        .eq('compra_id', compra.id),
      supabase
        .from('proveedores')
        .select('*')
        .ilike('nombre', compra.proveedor || '')
        .limit(1)
        .maybeSingle(),
      supabase.from('catalogo_insumos').select('id, nombre, costo_unitario_kg'),
    ]);

    const catMap = new Map<string, any>();
    for (const c of catalogo || []) catMap.set(c.id, c);

    const enrichedItems = (items || []).map((it: any) => {
      const cat = it.insumo_id ? catMap.get(it.insumo_id) : null;
      const costoCatalogo = cat ? Number(cat.costo_unitario_kg || 0) : null;
      const costoFactura = Number(it.costo_unitario || 0);
      const variacionPct =
        costoCatalogo && costoCatalogo > 0
          ? Number((((costoFactura - costoCatalogo) / costoCatalogo) * 100).toFixed(1))
          : null;
      return {
        ...it,
        costo_catalogo_ref: costoCatalogo,
        variacion_pct: variacionPct,
      };
    });

    const valorTotal = Number(compra.valor_total || 0);
    const valorPagado = Number(compra.valor_pagado || 0);

    return NextResponse.json({
      success: true,
      factura: {
        ...compra,
        valor_total: valorTotal,
        valor_pagado: valorPagado,
        saldo_pendiente: Math.max(0, valorTotal - valorPagado),
      },
      items: enrichedItems,
      comprobantes: (ceLinks || []).map((l: any) => ({
        link_id: l.id,
        monto_aplicado: Number(l.monto_aplicado || 0),
        puc_pasivo_debitado: l.puc_pasivo_debitado,
        ...(l.comprobante || {}),
      })),
      proveedor: provMatch || null,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error consultando factura' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: existing, error: errEx } = await supabase
      .from('compras')
      .select('*')
      .eq('id', params.id)
      .single();

    if (errEx || !existing) {
      return NextResponse.json({ success: false, error: 'Factura no encontrada' }, { status: 404 });
    }

    const periodCheck = await assertPeriodOpen(supabase, existing.periodo_id || existing.fecha);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const body = await req.json();
    const fecha = String(body?.fecha || existing.fecha).slice(0, 10);
    const newPeriodCheck = await assertPeriodOpen(supabase, fecha);
    if (!newPeriodCheck.ok) {
      return NextResponse.json({ success: false, error: newPeriodCheck.error }, { status: 409 });
    }

    const numeroFactura = String(body?.numero_factura || existing.numero_factura || '').trim();
    const proveedor = String(body?.proveedor || existing.proveedor || '').trim();
    const categoria = String(body?.categoria || existing.categoria || 'Otros Insumos y Servicios').trim();
    const itemsInput = Array.isArray(body?.items) ? body.items : [];
    if (!numeroFactura || !proveedor || itemsInput.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Factura, proveedor y al menos un ítem son obligatorios.' },
        { status: 400 }
      );
    }

    const subtotalItems = itemsInput.reduce(
      (acc: number, it: any) => acc + Number(it.valor_compra ?? Number(it.cantidad || 0) * Number(it.costo_unitario || 0)),
      0
    );
    const valorIva = Number(body?.valor_iva ?? 0);
    const valorInc = Number(body?.valor_inc ?? 0);
    const descuentoNc = Number(body?.descuento_nc ?? 0);
    const retefuentePct = Number(body?.retefuente_pct ?? 0);
    const valorRetefuente = Number(body?.valor_retefuente ?? 0);
    const reteicaPct = Number(body?.reteica_pct ?? 0);
    const valorReteica = Number(body?.valor_reteica ?? 0);
    const valorTotal = Math.max(
      0,
      Number((subtotalItems + valorIva + valorInc - descuentoNc - valorRetefuente - valorReteica).toFixed(2))
    );

    const { pucCausacion, pucPasivo } = inferPucFromCategory(categoria);
    const periodoId = resolvePeriodoIdFromFecha(fecha);

    const { error: errUpd } = await supabase
      .from('compras')
      .update({
        fecha,
        periodo_id: periodoId,
        numero_factura: numeroFactura,
        proveedor,
        categoria,
        tipo_documento: String(body?.tipo_documento || existing.tipo_documento || 'FACTURA_ELECTRONICA'),
        subtotal_base: Number(subtotalItems.toFixed(2)),
        valor_iva: valorIva,
        valor_inc: valorInc,
        descuento_nc: descuentoNc,
        retefuente_pct: retefuentePct,
        valor_retefuente: valorRetefuente,
        reteica_pct: reteicaPct,
        valor_reteica: valorReteica,
        valor_total: valorTotal,
        total_items: itemsInput.length,
        puc_causacion: String(body?.puc_causacion || pucCausacion),
        puc_pasivo: String(body?.puc_pasivo || pucPasivo),
        origen: String(body?.origen || existing.origen || 'Edición Manual'),
        observaciones: String(body?.observaciones ?? '').trim() || null,
      })
      .eq('id', params.id);

    if (errUpd) throw errUpd;

    await supabase.from('compras_detalle').delete().eq('compra_id', params.id);

    const detailRows = itemsInput.map((it: any) => {
      const catItem = String(it.categoria || categoria);
      const pucItem = inferPucFromCategory(catItem).pucCausacion;
      const cant = Number(it.cantidad || 0);
      const unitCost = Number(it.costo_unitario || 0);
      const totalLine = Number((it.valor_compra ?? cant * unitCost).toFixed(2));
      return {
        compra_id: params.id,
        insumo_id: it.insumo_id || null,
        periodo_id: periodoId,
        fecha,
        numero_factura: numeroFactura,
        proveedor,
        categoria: catItem,
        puc_costo_gasto: String(it.puc_costo_gasto || pucItem),
        nombre_insumo: String(it.nombre_insumo || '').trim(),
        detalle: String(it.detalle || '').trim() || null,
        cantidad: cant,
        cantidad_kg: cant,
        unidad: String(it.unidad || 'Und'),
        costo_unitario: unitCost,
        costo_unitario_kg: unitCost,
        valor_compra: totalLine,
        costo_total: totalLine,
        origen: String(body?.origen || existing.origen || 'Edición Manual'),
        observaciones: String(it.observaciones || '').trim() || null,
      };
    });

    const { error: errDet } = await supabase.from('compras_detalle').insert(detailRows);
    if (errDet) throw errDet;

    await supabase.rpc('fn_recalcular_estado_pago_compra', { p_compra_id: params.id });

    return NextResponse.json({ success: true, id: params.id });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error actualizando factura' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('compras')
      .select('id, fecha, periodo_id, numero_factura')
      .eq('id', params.id)
      .single();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Factura no encontrada' }, { status: 404 });
    }

    const periodCheck = await assertPeriodOpen(supabase, existing.periodo_id || existing.fecha);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const { data: activeLinks } = await supabase
      .from('comprobante_egreso_facturas')
      .select('id, comprobante:comprobantes_egreso!inner(consecutivo, estado)')
      .eq('compra_id', params.id);

    const activos = (activeLinks || []).filter((l: any) => l.comprobante?.estado === 'ACTIVO');
    if (activos.length > 0) {
      const ces = activos.map((a: any) => a.comprobante?.consecutivo).join(', ');
      return NextResponse.json(
        {
          success: false,
          error: `No se puede eliminar la factura ${existing.numero_factura} porque tiene Comprobantes de Egreso activos (${ces}). Anula primero el comprobante para proteger la contabilidad.`,
        },
        { status: 409 }
      );
    }

    await supabase.from('compras_detalle').delete().eq('compra_id', params.id);
    const { error: errDel } = await supabase.from('compras').delete().eq('id', params.id);
    if (errDel) throw errDel;

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error eliminando factura' }, { status: 500 });
  }
}

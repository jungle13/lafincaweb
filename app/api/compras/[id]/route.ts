import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPeriodOpen, resolvePeriodoIdFromFecha } from '@/lib/accountingPeriodGuard';
import {
  ensureNormalizedCatalogItem,
  ensureNormalizedProveedor,
  fetchHierarchyTree,
  resolveClassificationForContext,
} from '@/lib/categoryHierarchyEngine';
import {
  computePurchaseConversion,
  normalizePresentacionCompra,
} from '@/lib/inventoryConversionEngine';
import {
  applyPurchaseToCatalogAndKardex,
  rollbackPurchaseFromKardex,
} from '@/services/kardexService';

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

    const numeroFactura = String(body?.numero_factura || existing.numero_factura || existing.consecutivo_causacion || '').trim();
    const rawProveedor = String(body?.proveedor || existing.proveedor || '').trim();
    const itemsInput = Array.isArray(body?.items) ? body.items : [];
    if (!rawProveedor || itemsInput.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Proveedor y al menos un ítem son obligatorios.' },
        { status: 400 }
      );
    }
    const provRes = await ensureNormalizedProveedor(supabase, { nombre: rawProveedor });
    const proveedor = provRes.nombre;

    const subtotalItems = itemsInput.reduce(
      (acc: number, it: Record<string, unknown>) =>
        acc + Number(it.valor_compra ?? Number(it.cantidad || 0) * Number(it.costo_unitario || 0)),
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

    const periodoId = resolvePeriodoIdFromFecha(fecha);
    const { flatOptions } = await fetchHierarchyTree(supabase);

    const detailRows: Record<string, unknown>[] = [];
    for (const it of itemsInput) {
      const cantPres = Number(it.cantidad_presentacion ?? it.cantidad ?? 1) || 1;
      const factorPres = Math.max(0.0001, Number(it.unidades_por_presentacion || 1));
      const presentacion = normalizePresentacionCompra(it.presentacion_compra);
      const unitCostRaw = Number(it.costo_unitario || 0) || 0;
      const totalLine = Number((it.valor_compra ?? cantPres * unitCostRaw).toFixed(2));
      const conv = computePurchaseConversion({
        cantidadPresentacion: cantPres,
        unidadesPorPresentacion: factorPres,
        valorTotalLinea: totalLine,
      });
      const cant = conv.cantidadBase;
      const unitCost = conv.costoUnitarioBase;

      const resolvedClass = resolveClassificationForContext(flatOptions, {
        subcategoriaId: it.subcategoria_id || null,
        subcategoriaNombre: it.subcategoria_nombre || it.categoria || null,
        context: 'FACTURA_PROVEEDOR',
      });
      const subNombre = resolvedClass?.subcategoria_nombre || it.subcategoria_nombre || it.categoria || 'Otros Insumos';
      const prinNombre = resolvedClass?.categoria_principal_nombre || 'COSTO DIRECTO FACTURA PROVEEDOR';

      let insumoId = it.insumo_id || null;
      let insumoNombre = String(it.nombre_insumo || '').trim();
      if (!insumoId && insumoNombre) {
        const catRes = await ensureNormalizedCatalogItem(supabase, {
          nombre: insumoNombre,
          unidad: it.unidad || 'Und',
          costoUnitario: unitCost,
          subcategoriaId: resolvedClass?.subcategoria_id || null,
          subcategoriaNombre: subNombre,
        });
        insumoId = catRes.id;
        insumoNombre = catRes.nombre;
      }

      detailRows.push({
        id: crypto.randomUUID(),
        compra_id: params.id,
        insumo_id: insumoId,
        periodo_id: periodoId,
        fecha,
        numero_factura: numeroFactura,
        proveedor,
        categoria: subNombre,
        categoria_principal_id: resolvedClass?.categoria_principal_id || null,
        categoria_principal_nombre: prinNombre,
        subcategoria_id: resolvedClass?.subcategoria_id || null,
        subcategoria_nombre: subNombre,
        puc_costo_gasto: resolvedClass?.codigo_puc || null,
        nombre_insumo: insumoNombre,
        detalle: String(it.detalle || insumoNombre).trim() || null,
        cantidad: cant,
        cantidad_kg: cant,
        unidad: String(it.unidad || 'Und'),
        costo_unitario: unitCost,
        costo_unitario_kg: unitCost,
        valor_compra: totalLine,
        costo_total: totalLine,
        presentacion_compra: presentacion,
        unidades_por_presentacion: factorPres,
        cantidad_presentacion: conv.cantidadPresentacion,
        cantidad_base: conv.cantidadBase,
        costo_unitario_base: conv.costoUnitarioBase,
        origen: String(body?.origen || existing.origen || 'Edición Manual'),
        observaciones: String(it.observaciones || '').trim() || null,
      });
    }

    const uniqueSubs = Array.from(new Set(detailRows.map((l) => String(l.subcategoria_nombre || ''))));
    const catHeader = uniqueSubs.length === 1 ? uniqueSubs[0] : `Mixta (${uniqueSubs.length} subcategorías)`;

    const { error: errUpd } = await supabase
      .from('compras')
      .update({
        fecha,
        periodo_id: periodoId,
        numero_factura: numeroFactura,
        proveedor,
        categoria: catHeader,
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
        total_items: detailRows.length,
        puc_causacion: null,
        puc_pasivo: null,
        origen: String(body?.origen || existing.origen || 'Edición Manual'),
        observaciones: String(body?.observaciones ?? '').trim() || null,
      })
      .eq('id', params.id);

    if (errUpd) throw errUpd;

    await rollbackPurchaseFromKardex(supabase, {
      compraId: params.id,
      fecha,
      referenciaDocumento: numeroFactura,
      usuarioId: 'Edición Factura',
    });

    await supabase.from('compras_detalle').delete().eq('compra_id', params.id);
    const { error: errDet } = await supabase.from('compras_detalle').insert(detailRows);
    if (errDet) throw errDet;

    for (const ln of detailRows) {
      if (ln.insumo_id) {
        await applyPurchaseToCatalogAndKardex(supabase, {
          insumoId: String(ln.insumo_id),
          cantidadBase: Number(ln.cantidad_base || ln.cantidad || 0),
          costoUnitarioBase: Number(ln.costo_unitario_base || ln.costo_unitario || 0),
          fecha,
          origenModulo: 'FACTURA_PROVEEDOR',
          presentacionCompra: String(ln.presentacion_compra || 'UNIDAD'),
          cantidadPresentacion: Number(ln.cantidad_presentacion || ln.cantidad || 0),
          unidadesPorPresentacion: Number(ln.unidades_por_presentacion || 1),
          referenciaDocumento: numeroFactura,
          referenciaId: String(ln.id),
          idempotencyKey: `compra_detalle:${ln.id}`,
          observacion: `Edición Factura ${numeroFactura} · ${proveedor}`,
          usuarioId: 'Edición Factura',
          numeroFacturaMeta: {
            numero: numeroFactura,
            fecha,
            proveedor,
          },
        });
      }
    }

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

    await rollbackPurchaseFromKardex(supabase, {
      compraId: params.id,
      fecha: String(existing.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10),
      referenciaDocumento: existing.numero_factura,
      usuarioId: 'Eliminación Factura',
    });

    await supabase.from('compras_detalle').delete().eq('compra_id', params.id);
    const { error: errDel } = await supabase.from('compras').delete().eq('id', params.id);
    if (errDel) throw errDel;

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error eliminando factura' }, { status: 500 });
  }
}

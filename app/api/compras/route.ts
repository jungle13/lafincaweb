import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { fetchComprasData, fetchMesesComprasResumen } from '@/services/comprasService';
import { crearNotificacionFacturaCompra } from '@/services/notificacionesService';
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
import { applyPurchaseToCatalogAndKardex } from '@/services/kardexService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view');

    if (view === 'MESES') {
      const meses = await fetchMesesComprasResumen();
      return NextResponse.json({ success: true, meses });
    }

    if (view === 'NEXT_CONSECUTIVO') {
      const anio = Number(searchParams.get('anio')) || new Date().getFullYear();
      const { data: dsCode, error } = await supabase.rpc('rpc_siguiente_consecutivo_causacion', {
        p_anio: anio,
      });
      if (error) throw error;
      return NextResponse.json({
        success: true,
        consecutivo: dsCode || `DS-${anio}-0001`,
      });
    }

    const periodoId = searchParams.get('periodo_id') || 'per-2026-10';
    const data = await fetchComprasData(periodoId);

    if (!data.success) {
      return NextResponse.json({ success: false, error: data.error }, { status: 500 });
    }

    return NextResponse.json(data);
  } catch (err: unknown) {
    console.error('Error en API compras:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error interno en compras API' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      numero_factura,
      fecha,
      proveedor,
      nit,
      origen,
      observaciones,
      periodo_id,
      items,
    } = body;

    if (!fecha || !proveedor) {
      return NextResponse.json(
        { success: false, error: 'La fecha y el proveedor son obligatorios.' },
        { status: 400 }
      );
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Debe ingresar al menos un ítem o insumo en la factura.' },
        { status: 400 }
      );
    }

    const targetPeriodo = periodo_id || resolvePeriodoIdFromFecha(fecha);
    const periodCheck = await assertPeriodOpen(supabase, targetPeriodo);
    if (!periodCheck.ok) {
      return NextResponse.json({ success: false, error: periodCheck.error }, { status: 409 });
    }

    const [{ flatOptions }, { data: dsCode }, provResult] = await Promise.all([
      fetchHierarchyTree(supabase),
      supabase.rpc('rpc_siguiente_consecutivo_causacion', {
        p_anio: Number(String(fecha).slice(0, 4)) || new Date().getFullYear(),
      }),
      ensureNormalizedProveedor(supabase, { nombre: String(proveedor), nit: nit || null }),
    ]);

    const consecutivoCausacion = dsCode
      ? String(dsCode)
      : `DS-${String(fecha).slice(0, 4)}-${Date.now().toString().slice(-4)}`;
    const finalNumeroFactura = String(numero_factura || '').trim() || consecutivoCausacion;
    const finalProveedor = provResult.nombre;
    const compraId = crypto.randomUUID();

    let subtotalItems = 0;
    const lineasToInsert: Record<string, unknown>[] = [];

    for (const it of items) {
      const cantPres = Number(it.cantidad_presentacion ?? it.cantidad ?? 1) || 1;
      const factorPres = Math.max(0.0001, Number(it.unidades_por_presentacion || 1));
      const presentacion = normalizePresentacionCompra(it.presentacion_compra);
      const costoRaw = Number(it.costo_unitario || 0) || 0;
      const subtotal = Number(it.valor_compra ?? cantPres * costoRaw) || 0;
      const conv = computePurchaseConversion({
        cantidadPresentacion: cantPres,
        unidadesPorPresentacion: factorPres,
        valorTotalLinea: subtotal,
      });
      const cant = conv.cantidadBase;
      const costo = conv.costoUnitarioBase;
      subtotalItems += subtotal;

      const resolvedClass = resolveClassificationForContext(flatOptions, {
        subcategoriaId: it.subcategoria_id || null,
        subcategoriaNombre: it.subcategoria_nombre || it.categoria || null,
        context: 'FACTURA_PROVEEDOR',
      });

      const subId = resolvedClass?.subcategoria_id || null;
      const subNombre = resolvedClass?.subcategoria_nombre || it.subcategoria_nombre || it.categoria || 'Otros Insumos';
      const prinId = resolvedClass?.categoria_principal_id || null;
      const prinNombre = resolvedClass?.categoria_principal_nombre || 'COSTO DIRECTO FACTURA PROVEEDOR';

      const tipoItem =
        resolvedClass?.naturaleza_gerencial === 'MANO_DE_OBRA'
          ? 'MANO_OBRA'
          : resolvedClass?.naturaleza_gerencial === 'COSTO_DIRECTO'
            ? 'INSUMO'
            : 'SERVICIO_GASTO';

      let resolvedInsumoId: string | null = it.insumo_id || null;
      let resolvedInsumoNombre = String(it.nombre_insumo || it.detalle || 'Insumo').trim();

      if (!resolvedInsumoId && resolvedInsumoNombre) {
        const catRes = await ensureNormalizedCatalogItem(supabase, {
          nombre: resolvedInsumoNombre,
          unidad: it.unidad || 'Und',
          costoUnitario: costo,
          subcategoriaId: subId,
          subcategoriaNombre: subNombre,
          tipoItem,
        });
        resolvedInsumoId = catRes.id;
        resolvedInsumoNombre = catRes.nombre;
      } else if (resolvedInsumoId && costo > 0) {
        await supabase
          .from('catalogo_insumos')
          .update({
            ultimo_costo_compra: costo,
            ultima_factura_numero: finalNumeroFactura,
            ultima_factura_fecha: fecha,
            ultima_factura_proveedor: finalProveedor,
            updated_at: new Date().toISOString(),
          })
          .eq('id', resolvedInsumoId);
      }

      lineasToInsert.push({
        id: crypto.randomUUID(),
        compra_id: compraId,
        insumo_id: resolvedInsumoId,
        fecha,
        numero_factura: finalNumeroFactura,
        proveedor: finalProveedor,
        categoria: subNombre,
        categoria_principal_id: prinId,
        categoria_principal_nombre: prinNombre,
        subcategoria_id: subId,
        subcategoria_nombre: subNombre,
        puc_costo_gasto: resolvedClass?.codigo_puc || null,
        nombre_insumo: resolvedInsumoNombre,
        detalle: it.detalle || resolvedInsumoNombre,
        cantidad: cant,
        cantidad_kg: cant,
        unidad: it.unidad || 'Und',
        costo_unitario: costo,
        costo_unitario_kg: costo,
        valor_compra: subtotal,
        costo_total: subtotal,
        presentacion_compra: presentacion,
        unidades_por_presentacion: factorPres,
        cantidad_presentacion: conv.cantidadPresentacion,
        cantidad_base: conv.cantidadBase,
        costo_unitario_base: conv.costoUnitarioBase,
        origen: origen || 'Registro manual',
        observaciones: it.observaciones || observaciones || null,
        periodo_id: targetPeriodo,
      });
    }

    const valor_iva = Number(body?.valor_iva || 0);
    const valor_inc = Number(body?.valor_inc || 0);
    const descuento_nc = Number(body?.descuento_nc || 0);
    const retefuente_pct = Number(body?.retefuente_pct || 0);
    const valor_retefuente = Number(body?.valor_retefuente || 0);
    const reteica_pct = Number(body?.reteica_pct || 0);
    const valor_reteica = Number(body?.valor_reteica || 0);
    const valor_total = Math.max(
      0,
      Number((subtotalItems + valor_iva + valor_inc - descuento_nc - valor_retefuente - valor_reteica).toFixed(2))
    );

    const uniqueSubcats = Array.from(new Set(lineasToInsert.map((l) => String(l.subcategoria_nombre || ''))));
    const catHeader =
      uniqueSubcats.length === 1
        ? uniqueSubcats[0]
        : `Mixta (${uniqueSubcats.length} subcategorías)`;

    const { data: compraCreated, error: errCompra } = await supabase
      .from('compras')
      .insert({
        id: compraId,
        fecha,
        numero_factura: finalNumeroFactura,
        consecutivo_causacion: consecutivoCausacion,
        proveedor: finalProveedor,
        tipo_documento: String(body?.tipo_documento || (numero_factura ? 'FACTURA_ELECTRONICA' : 'DOCUMENTO_SOPORTE')),
        subtotal_base: Number(subtotalItems.toFixed(2)),
        valor_iva,
        valor_inc,
        descuento_nc,
        retefuente_pct,
        valor_retefuente,
        reteica_pct,
        valor_reteica,
        valor_total,
        puc_causacion: null,
        puc_pasivo: null,
        observaciones: observaciones || null,
        usuario: 'Administración / Facturación',
        periodo_id: targetPeriodo,
        origen: origen || 'Registro manual',
        categoria: catHeader,
        total_items: lineasToInsert.length,
      })
      .select('*')
      .single();

    if (errCompra) throw errCompra;

    const { error: errDetalle } = await supabase.from('compras_detalle').insert(lineasToInsert);
    if (errDetalle) {
      await supabase.from('compras').delete().eq('id', compraId);
      throw errDetalle;
    }

    for (const ln of lineasToInsert) {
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
          referenciaDocumento: finalNumeroFactura,
          referenciaId: String(ln.id),
          idempotencyKey: `compra_detalle:${ln.id}`,
          observacion: `Factura ${finalNumeroFactura} · ${finalProveedor}`,
          usuarioId: 'Facturación',
          numeroFacturaMeta: {
            numero: finalNumeroFactura,
            fecha,
            proveedor: finalProveedor,
          },
        });
      }
    }

    try {
      const originUrl = new URL(request.url).origin;
      await crearNotificacionFacturaCompra({
        compraId,
        numeroFactura: finalNumeroFactura,
        proveedor: finalProveedor,
        fecha,
        valorTotal: valor_total,
        appBaseUrl: process.env.NEXT_PUBLIC_APP_URL || originUrl,
      });
    } catch (notifErr) {
      console.warn('[POST /api/compras] No se pudo registrar notificación:', notifErr);
    }

    return NextResponse.json({
      success: true,
      compra: compraCreated,
      total_items: lineasToInsert.length,
      valor_total,
    });
  } catch (err: unknown) {
    console.error('Error en POST /api/compras:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error al guardar la factura' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const {
      compra_id,
      estado_pago,
      valor_pagado,
      fecha_pago,
      comprobante_egreso,
    } = body;

    if (!compra_id) {
      return NextResponse.json({ success: false, error: 'El compra_id es obligatorio.' }, { status: 400 });
    }

    const { data: factura, error: errFind } = await supabase
      .from('compras')
      .select('id, valor_total, comprobante_egreso')
      .eq('id', compra_id)
      .single();

    if (errFind || !factura) {
      return NextResponse.json({ success: false, error: 'Factura no encontrada.' }, { status: 404 });
    }

    const valorTotal = Number(factura.valor_total || 0);
    const estadoNorm = String(estado_pago || 'PENDIENTE').toUpperCase();
    if (!['PENDIENTE', 'PARCIAL', 'PAGADO'].includes(estadoNorm)) {
      return NextResponse.json({ success: false, error: 'Estado de pago inválido.' }, { status: 400 });
    }

    let finalValorPagado = 0;
    let finalFechaPago: string | null = null;
    let finalComprobante: string | null = null;

    if (estadoNorm === 'PAGADO') {
      finalValorPagado = valorTotal;
      finalFechaPago = fecha_pago || new Date().toISOString().slice(0, 10);
      finalComprobante = (comprobante_egreso || factura.comprobante_egreso || '').trim();
    } else if (estadoNorm === 'PARCIAL') {
      finalValorPagado = Math.max(0, Math.min(valorTotal, Number(valor_pagado || 0)));
      if (finalValorPagado <= 0) {
        return NextResponse.json(
          { success: false, error: 'Para pago parcial debes ingresar un valor pagado mayor a 0.' },
          { status: 400 }
        );
      }
      finalFechaPago = fecha_pago || new Date().toISOString().slice(0, 10);
      finalComprobante = (comprobante_egreso || factura.comprobante_egreso || '').trim();
    }

    if (estadoNorm !== 'PENDIENTE' && !finalComprobante) {
      const { data: nextCe } = await supabase.rpc('rpc_siguiente_consecutivo_egreso');
      finalComprobante = nextCe ? String(nextCe) : `CE-${Date.now().toString().slice(-4)}`;
    }

    const finalEstado =
      estadoNorm === 'PARCIAL' && finalValorPagado >= valorTotal && valorTotal > 0
        ? 'PAGADO'
        : estadoNorm;

    const { data: updated, error: errUpd } = await supabase
      .from('compras')
      .update({
        estado_pago: finalEstado,
        valor_pagado: finalValorPagado,
        fecha_pago: finalFechaPago,
        comprobante_egreso: finalComprobante,
      })
      .eq('id', compra_id)
      .select('*')
      .single();

    if (errUpd) throw errUpd;

    return NextResponse.json({ success: true, compra: updated });
  } catch (err: unknown) {
    console.error('Error en PATCH /api/compras:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando pago de factura' },
      { status: 500 }
    );
  }
}

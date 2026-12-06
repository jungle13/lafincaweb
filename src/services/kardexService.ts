import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  KardexOrigenModulo,
  KardexTipoMovimiento,
  PresentacionCompra,
} from '@/types/categorias';

export async function applyPurchaseToCatalogAndKardex(
  supabase: SupabaseClient,
  params: {
    insumoId: string;
    cantidadBase: number;
    costoUnitarioBase: number;
    fecha: string;
    origenModulo: 'FACTURA_PROVEEDOR' | 'CAJA_POS';
    presentacionCompra?: PresentacionCompra | string | null;
    cantidadPresentacion?: number | null;
    unidadesPorPresentacion?: number;
    referenciaDocumento?: string | null;
    referenciaId?: string | null;
    idempotencyKey?: string | null;
    observacion?: string | null;
    usuarioId?: string | null;
    numeroFacturaMeta?: {
      numero?: string | null;
      fecha?: string | null;
      proveedor?: string | null;
    };
  }
) {
  const {
    insumoId,
    cantidadBase,
    costoUnitarioBase,
    fecha,
    origenModulo,
    presentacionCompra = 'UNIDAD',
    cantidadPresentacion,
    unidadesPorPresentacion = 1,
    referenciaDocumento,
    referenciaId,
    idempotencyKey,
    observacion,
    usuarioId,
    numeroFacturaMeta,
  } = params;

  if (!insumoId || cantidadBase <= 0) return null;

  if (numeroFacturaMeta?.numero || costoUnitarioBase > 0) {
    const updateMeta: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (costoUnitarioBase > 0) {
      updateMeta.costo_unitario_base = costoUnitarioBase;
      updateMeta.costo_unitario_kg = costoUnitarioBase;
      updateMeta.ultimo_costo_compra = costoUnitarioBase;
    }
    if (numeroFacturaMeta?.numero) {
      updateMeta.ultima_factura_numero = numeroFacturaMeta.numero;
      updateMeta.ultima_factura_fecha = numeroFacturaMeta.fecha || fecha;
      updateMeta.ultima_factura_proveedor = numeroFacturaMeta.proveedor || null;
    }
    await supabase.from('catalogo_insumos').update(updateMeta).eq('id', insumoId);
  }

  const { data, error } = await supabase.rpc('rpc_registrar_movimiento_kardex', {
    p_insumo_id: insumoId,
    p_tipo_movimiento: 'COMPRA',
    p_origen_modulo: origenModulo,
    p_cantidad_base: cantidadBase,
    p_costo_unitario_base: costoUnitarioBase,
    p_fecha: fecha,
    p_presentacion_compra: presentacionCompra,
    p_cantidad_presentacion: cantidadPresentacion ?? cantidadBase,
    p_unidades_por_presentacion: Math.max(0.0001, unidadesPorPresentacion),
    p_referencia_documento: referenciaDocumento || null,
    p_referencia_id: referenciaId || null,
    p_idempotency_key: idempotencyKey || null,
    p_observacion: observacion || null,
    p_usuario_id: usuarioId || null,
  });

  if (error) {
    console.error('[kardexService] Error en rpc_registrar_movimiento_kardex:', error);
  }
  return data;
}

/**
 * Revierte las entradas Kardex asociadas a las líneas de una compra antes de editarla o eliminarla.
 */
export async function rollbackPurchaseFromKardex(
  supabase: SupabaseClient,
  params: {
    compraId: string;
    fecha: string;
    referenciaDocumento?: string | null;
    usuarioId?: string | null;
  }
) {
  const { data: detalles } = await supabase
    .from('compras_detalle')
    .select('id, insumo_id, cantidad, cantidad_base, costo_unitario, costo_unitario_base')
    .eq('compra_id', params.compraId);

  if (!detalles || detalles.length === 0) return;

  const detalleIds = detalles.map((d) => d.id);
  const { data: existingMovs } = await supabase
    .from('kardex_movimientos')
    .select('id, insumo_id, cantidad_base, costo_unitario_base, referencia_id')
    .in('referencia_id', detalleIds)
    .eq('tipo_movimiento', 'COMPRA');

  if (!existingMovs || existingMovs.length === 0) return;

  for (const mov of existingMovs) {
    const qtyRollback = -Math.abs(Number(mov.cantidad_base || 0));
    if (qtyRollback === 0) continue;
    await supabase.rpc('rpc_registrar_movimiento_kardex', {
      p_insumo_id: mov.insumo_id,
      p_tipo_movimiento: 'DEVOLUCION',
      p_origen_modulo: 'FACTURA_PROVEEDOR',
      p_cantidad_base: qtyRollback,
      p_costo_unitario_base: Number(mov.costo_unitario_base || 0),
      p_fecha: params.fecha,
      p_referencia_documento: params.referenciaDocumento || null,
      p_referencia_id: mov.referencia_id,
      p_idempotency_key: `rollback:${mov.id}:${Date.now()}`,
      p_observacion: `Reversión por edición/eliminación de factura ${params.referenciaDocumento || ''}`.trim(),
      p_usuario_id: params.usuarioId || null,
    });
  }
}

export async function registerManualKardexMovement(
  supabase: SupabaseClient,
  params: {
    insumoId: string;
    tipoMovimiento: KardexTipoMovimiento;
    origenModulo?: KardexOrigenModulo;
    cantidadBase: number;
    costoUnitarioBase?: number;
    fecha?: string;
    referenciaDocumento?: string | null;
    observacion?: string | null;
    usuarioId?: string | null;
  }
) {
  const isOutflow = ['VENTA_POS', 'MERMA', 'DANO_PERDIDA', 'TRASLADO_COCINA'].includes(params.tipoMovimiento);
  const signedQty =
    params.tipoMovimiento === 'AJUSTE_FISICO'
      ? Math.max(0, Number(params.cantidadBase || 0))
      : isOutflow
        ? -Math.abs(Number(params.cantidadBase || 0))
        : Math.abs(Number(params.cantidadBase || 0));

  const { data, error } = await supabase.rpc('rpc_registrar_movimiento_kardex', {
    p_insumo_id: params.insumoId,
    p_tipo_movimiento: params.tipoMovimiento,
    p_origen_modulo: params.origenModulo || 'KARDEX_MANUAL',
    p_cantidad_base: signedQty,
    p_costo_unitario_base: params.costoUnitarioBase ?? null,
    p_fecha: params.fecha || null,
    p_presentacion_compra: 'UNIDAD',
    p_cantidad_presentacion: Math.abs(Number(params.cantidadBase || 0)),
    p_unidades_por_presentacion: 1,
    p_referencia_documento: params.referenciaDocumento || null,
    p_referencia_id: null,
    p_idempotency_key: null,
    p_observacion: params.observacion || null,
    p_usuario_id: params.usuarioId || null,
  });
  if (error) throw error;
  return data;
}

/**
 * Envía automáticamente a Mermas en la Hoja de Costeo Diario (y Kardex si aplica)
 * todo ítem u orden ya comandada que deba anularse/cancelarse en POS.
 */
export async function registrarMermaPorCancelacionComandada(
  supabase: SupabaseClient,
  params: {
    fecha: string;
    ordenConsecutivo: string;
    itemsComandados: Array<{
      producto_id?: string | null;
      nombre_producto: string;
      categoria?: string | null;
      unidad?: string | null;
      cantidad: number;
      precio_unitario?: number | null;
    }>;
    motivo: string;
    usuario: string;
  }
) {
  if (!params.itemsComandados || params.itemsComandados.length === 0) return;

  const prodIds = Array.from(
    new Set(params.itemsComandados.map((i) => i.producto_id).filter((id): id is string => Boolean(id)))
  );
  const prodMap = new Map<string, { costo_unitario: number; insumo_id: string | null }>();
  if (prodIds.length > 0) {
    const { data: prods } = await supabase
      .from('productos_venta')
      .select('id, costo_unitario, insumo_id')
      .in('id', prodIds);
    for (const p of prods || []) {
      prodMap.set(p.id, {
        costo_unitario: Number(p.costo_unitario || 0),
        insumo_id: p.insumo_id || null,
      });
    }
  }

  const mermaRows = params.itemsComandados.map((it) => {
    const pMeta = it.producto_id ? prodMap.get(it.producto_id) : undefined;
    const costoUnit =
      pMeta && pMeta.costo_unitario > 0
        ? Math.round(pMeta.costo_unitario)
        : Math.max(0, Math.round(Number(it.precio_unitario || 0)));
    const cant = Math.max(0.01, Number(it.cantidad || 1));
    return {
      fecha: params.fecha,
      tipo: 'MERMA',
      insumo_id: pMeta?.insumo_id || null,
      nombre_insumo: it.nombre_producto,
      categoria: it.categoria || 'Mermas por Cancelación Comandada POS',
      cantidad: cant,
      unidad: it.unidad || 'Und',
      costo_unitario: costoUnit,
      valor_total: Math.round(cant * costoUnit),
      observaciones: `Anulación comandada (${params.ordenConsecutivo}) · ${params.motivo} · Por: ${params.usuario}`,
    };
  });

  await supabase.from('registros_costeo_cocina').insert(mermaRows);
  void supabase.rpc('rpc_sync_costeo_diario', { p_fecha: params.fecha });
}

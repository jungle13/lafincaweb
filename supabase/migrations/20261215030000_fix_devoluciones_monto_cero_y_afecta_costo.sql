-- Devoluciones POS: soporte exacto para monto $0, decisión explícita afecta_costo (merma vs reintegro stock)
-- y trazabilidad inmutable en pos_auditoria_eventos respetando round_cop_50.

-- 1. Esquema retrocompatible en pos_devoluciones
ALTER TABLE public.pos_devoluciones
  ADD COLUMN IF NOT EXISTS afecta_costo BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.pos_devoluciones
  DROP CONSTRAINT IF EXISTS pos_devoluciones_valor_devuelto_check;

ALTER TABLE public.pos_devoluciones
  ADD CONSTRAINT pos_devoluciones_valor_devuelto_check CHECK (valor_devuelto >= 0);

-- 2. Ampliar CHECK de tipo_alerta en pos_auditoria_eventos (sin tocar trigger inmutable trg_pos_auditoria_inmutable)
ALTER TABLE public.pos_auditoria_eventos
  DROP CONSTRAINT IF EXISTS pos_auditoria_eventos_tipo_alerta_check;

ALTER TABLE public.pos_auditoria_eventos
  ADD CONSTRAINT pos_auditoria_eventos_tipo_alerta_check
  CHECK (
    tipo_alerta::text = ANY (ARRAY[
      'ITEM_BORRADO_POST_COMANDA'::text,
      'ITEM_BORRADO_POST_PRECUENTA'::text,
      'ORDEN_ANULADA'::text,
      'ANULACION_ORDEN_COMPLETA'::text,
      'ANULACION_DIRECTA_TICKET_FACTURADO'::text,
      'DEVOLUCION_POST_FACTURA'::text,
      'DESCUENTO_MANUAL'::text,
      'REIMPRESION_EXCESIVA_PRECUENTA'::text,
      'APERTURA_CAJON_SIN_VENTA'::text,
      'DESCUADRE_ARQUEO_CIEGO'::text,
      'ENTRADA_EFECTIVO_CAJA'::text,
      'CONSUMO_INTERNO_REGISTRADO'::text,
      'CAMBIO_PRECIO_MANUAL'::text,
      'AUTORIZACION_SUPERVISOR'::text
    ])
  );

-- 3. RPC ACID actualizado: preserva $0 explícito, distribuye proporcionalmente con round_cop_50 y bifurca costo vs stock
CREATE OR REPLACE FUNCTION public.rpc_devolver_item_o_ticket(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_orden_id UUID := (p_payload->>'orden_id')::UUID;
  v_item_id UUID := NULLIF(BTRIM(COALESCE(p_payload->>'item_id', '')), '')::UUID;
  v_es_completa BOOLEAN := COALESCE((p_payload->>'es_ticket_completo')::BOOLEAN, false);
  v_cant_req NUMERIC := GREATEST(0.01, COALESCE((p_payload->>'cantidad_devuelta')::NUMERIC, 1));
  v_has_val_manual BOOLEAN := (
    (p_payload ? 'valor_devuelto_manual')
    AND p_payload->>'valor_devuelto_manual' IS NOT NULL
    AND BTRIM(p_payload->>'valor_devuelto_manual') <> ''
  );
  v_val_manual NUMERIC := CASE
    WHEN (p_payload ? 'valor_devuelto_manual')
      AND p_payload->>'valor_devuelto_manual' IS NOT NULL
      AND BTRIM(p_payload->>'valor_devuelto_manual') <> ''
    THEN GREATEST(0, public.round_cop_50((p_payload->>'valor_devuelto_manual')::NUMERIC))
    ELSE NULL
  END;
  v_afecta_costo BOOLEAN := COALESCE((p_payload->>'afecta_costo')::BOOLEAN, true);
  v_metodo TEXT := 'EFECTIVO';
  v_motivo TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'motivo', '')), ''), 'Devolución en caja');
  v_fecha DATE := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'fecha', '')), '')::DATE, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_periodo_id TEXT := 'per-' || to_char(v_fecha, 'YYYY-MM');
  v_caja_nombre TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'caja_nombre', '')), ''), 'CAJA PRINCIPAL');
  v_caja_id UUID := NULLIF(BTRIM(COALESCE(p_payload->>'caja_id', '')), '')::UUID;
  v_sesion_id UUID := NULLIF(BTRIM(COALESCE(p_payload->>'sesion_caja_id', '')), '')::UUID;
  v_cajero TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'cajero_nombre', '')), ''), 'Cajero');
  v_ord RECORD;
  v_it RECORD;
  v_pending_count INT := 0;
  v_subtotal_teorico NUMERIC := 0;
  v_target_total NUMERIC := 0;
  v_asignado_acum NUMERIC := 0;
  v_idx INT := 0;
  v_cant_dev NUMERIC := 0;
  v_item_teorico NUMERIC := 0;
  v_val_dev NUMERIC := 0;
  v_imp_base NUMERIC := 0;
  v_imp_dev NUMERIC := 0;
  v_total_dev NUMERIC := 0;
  v_total_imp_dev NUMERIC := 0;
  v_costo_unit NUMERIC := 0;
  v_dev_row JSONB;
BEGIN
  SELECT * INTO v_ord FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Factura no encontrada.';
  END IF;

  IF v_ord.estado <> 'FACTURADA' THEN
    RAISE EXCEPTION 'Solo se pueden devolver órdenes en estado FACTURADA (estado actual: %).', v_ord.estado;
  END IF;

  IF v_caja_id IS NULL THEN
    SELECT id INTO v_caja_id FROM public.pos_cajas WHERE LOWER(TRIM(nombre)) = LOWER(TRIM(v_caja_nombre)) LIMIT 1;
  END IF;

  IF v_sesion_id IS NULL THEN
    SELECT id INTO v_sesion_id
    FROM public.libro_caja_sesiones
    WHERE fecha = v_fecha AND LOWER(TRIM(caja_nombre)) = LOWER(TRIM(v_caja_nombre)) AND estado = 'ABIERTA'
    ORDER BY hora_apertura DESC LIMIT 1;
  END IF;

  -- Pre-cálculo de ítems con saldo de unidades devolvibles (separa validación de unidades vs monto $0)
  SELECT
    COUNT(*)::INT,
    COALESCE(SUM(
      (CASE WHEN v_es_completa THEN GREATEST(0, it.cantidad - COALESCE(d.ya_dev, 0)) ELSE v_cant_req END)
      * it.precio_unitario
    ), 0)
  INTO v_pending_count, v_subtotal_teorico
  FROM public.pos_orden_items it
  LEFT JOIN (
    SELECT item_id, SUM(cantidad_devuelta) AS ya_dev
    FROM public.pos_devoluciones
    WHERE orden_id = v_orden_id
    GROUP BY item_id
  ) d ON d.item_id = it.id
  WHERE it.orden_id = v_orden_id
    AND it.estado_comanda <> 'ANULADO'
    AND (v_es_completa OR it.id = v_item_id)
    AND (
      CASE
        WHEN v_es_completa THEN GREATEST(0, it.cantidad - COALESCE(d.ya_dev, 0)) > 0
        ELSE v_cant_req > 0 AND (COALESCE(d.ya_dev, 0) + v_cant_req) <= it.cantidad
      END
    );

  IF v_pending_count <= 0 THEN
    IF NOT v_es_completa THEN
      RAISE EXCEPTION 'El producto ya fue devuelto o excede la cantidad facturada.';
    ELSE
      RAISE EXCEPTION 'No hay unidades pendientes por devolver en esta factura.';
    END IF;
  END IF;

  v_target_total := CASE
    WHEN v_has_val_manual THEN v_val_manual
    ELSE public.round_cop_50(v_subtotal_teorico)
  END;

  FOR v_it IN
    SELECT
      it.*,
      COALESCE(d.ya_dev, 0) AS ya_dev,
      pv.costo_unitario AS prod_costo_unitario
    FROM public.pos_orden_items it
    LEFT JOIN (
      SELECT item_id, SUM(cantidad_devuelta) AS ya_dev
      FROM public.pos_devoluciones
      WHERE orden_id = v_orden_id
      GROUP BY item_id
    ) d ON d.item_id = it.id
    LEFT JOIN public.productos_venta pv ON pv.id = it.producto_id
    WHERE it.orden_id = v_orden_id
      AND it.estado_comanda <> 'ANULADO'
      AND (v_es_completa OR it.id = v_item_id)
      AND (
        CASE
          WHEN v_es_completa THEN GREATEST(0, it.cantidad - COALESCE(d.ya_dev, 0)) > 0
          ELSE v_cant_req > 0 AND (COALESCE(d.ya_dev, 0) + v_cant_req) <= it.cantidad
        END
      )
    ORDER BY it.precio_unitario DESC, it.id ASC
  LOOP
    v_idx := v_idx + 1;
    v_cant_dev := CASE WHEN v_es_completa THEN GREATEST(0, v_it.cantidad - v_it.ya_dev) ELSE v_cant_req END;
    v_item_teorico := v_cant_dev * v_it.precio_unitario;

    IF v_target_total = 0 THEN
      v_val_dev := 0;
    ELSIF v_idx = v_pending_count THEN
      v_val_dev := GREATEST(0, v_target_total - v_asignado_acum);
    ELSIF v_subtotal_teorico > 0 THEN
      v_val_dev := LEAST(
        GREATEST(0, v_target_total - v_asignado_acum),
        public.round_cop_50(v_target_total * (v_item_teorico / v_subtotal_teorico))
      );
    ELSE
      v_val_dev := 0;
    END IF;

    v_asignado_acum := v_asignado_acum + v_val_dev;

    v_imp_base := CASE WHEN v_it.cantidad > 0 THEN ROUND(v_it.impuesto_valor * (v_cant_dev / v_it.cantidad)) ELSE 0 END;
    v_imp_dev := CASE
      WHEN v_val_dev <= 0 THEN 0
      WHEN v_item_teorico > 0 THEN LEAST(v_val_dev, ROUND(v_imp_base * LEAST(1, v_val_dev / v_item_teorico)))
      ELSE 0
    END;

    v_total_dev := v_total_dev + v_val_dev;
    v_total_imp_dev := v_total_imp_dev + v_imp_dev;

    INSERT INTO public.pos_devoluciones (
      fecha, orden_id, orden_consecutivo, item_id, nombre_producto,
      cantidad_devuelta, valor_devuelto, metodo_reembolso, motivo,
      caja_nombre, caja_id, sesion_caja_id, cajero_nombre, afecta_costo
    ) VALUES (
      v_fecha, v_orden_id, v_ord.consecutivo, v_it.id, v_it.nombre_producto,
      v_cant_dev, v_val_dev, v_metodo, v_motivo,
      v_caja_nombre, v_caja_id, v_sesion_id, v_cajero, v_afecta_costo
    ) RETURNING to_jsonb(pos_devoluciones.*) INTO v_dev_row;

    IF v_afecta_costo THEN
      -- SÍ afecta costo: registra MERMA en costeo diario y NO reintegra al stock vendible
      v_costo_unit := CASE
        WHEN COALESCE(v_it.prod_costo_unitario, 0) > 0 THEN ROUND(v_it.prod_costo_unitario)
        ELSE GREATEST(0, ROUND(COALESCE(v_it.precio_unitario, 0)))
      END;

      INSERT INTO public.registros_costeo_cocina (
        fecha, tipo, nombre_insumo, categoria, cantidad, unidad, costo_unitario, valor_total, observaciones
      ) VALUES (
        v_fecha,
        'MERMA',
        v_it.nombre_producto,
        COALESCE(NULLIF(v_it.categoria, ''), 'Mermas por Devolución POS'),
        v_cant_dev,
        COALESCE(NULLIF(v_it.unidad, ''), 'Und'),
        v_costo_unit,
        ROUND(v_cant_dev * v_costo_unit),
        (CASE WHEN v_es_completa THEN 'Devolución total POS (' ELSE 'Devolución POS (' END)
          || v_ord.consecutivo || ') · ' || v_motivo
      );
    ELSE
      -- NO afecta costo: no carga merma; si el producto controla inventario, reintegra a stock/Kardex
      IF v_it.producto_id IS NOT NULL THEN
        WITH upd AS (
          UPDATE public.productos_venta pv
          SET existencia = COALESCE(pv.existencia, 0) + v_cant_dev,
              updated_at = NOW()
          WHERE pv.id = v_it.producto_id AND pv.controla_inventario = true
          RETURNING pv.id, pv.codigo, pv.nombre, (COALESCE(pv.existencia, 0) - v_cant_dev) AS ant, pv.existencia AS nueva
        )
        INSERT INTO public.pos_inventario_movimientos (
          fecha, producto_id, codigo_producto, nombre_producto, tipo,
          cantidad_delta, existencia_anterior, existencia_nueva, motivo, usuario
        )
        SELECT v_fecha, id, codigo, nombre, 'DEVOLUCION', v_cant_dev, ant, nueva,
          'Devolución sin merma ' || v_ord.consecutivo, v_cajero
        FROM upd;
      END IF;
    END IF;

    INSERT INTO public.ventas_detalle (
      periodo_id, fecha, archivo_origen, codigo_producto, nombre_producto, categoria,
      unidad, cantidad, venta_bruta, descuento, venta_neta, impuesto, gran_total, valor_unitario
    ) VALUES (
      v_periodo_id, v_fecha, 'DEV-' || v_caja_nombre || '-' || v_ord.consecutivo,
      v_it.codigo_producto, v_it.nombre_producto, v_it.categoria, COALESCE(v_it.unidad, 'Und'),
      -v_cant_dev, -v_val_dev, 0, -GREATEST(0, v_val_dev - v_imp_dev), -v_imp_dev, -v_val_dev, v_it.precio_unitario
    );
  END LOOP;

  IF v_es_completa THEN
    UPDATE public.pos_ordenes SET estado = 'DEVUELTA', updated_at = NOW() WHERE id = v_orden_id;
  END IF;

  IF v_total_dev > 0 THEN
    UPDATE public.ventas_diarias
    SET venta_neta = GREATEST(0, COALESCE(venta_neta, 0) - GREATEST(0, v_total_dev - v_total_imp_dev)),
        impuesto = GREATEST(0, COALESCE(impuesto, 0) - v_total_imp_dev),
        gran_total = GREATEST(0, COALESCE(gran_total, 0) - v_total_dev)
    WHERE periodo_id = v_periodo_id AND fecha = v_fecha;
  END IF;

  -- Bitácora antifraude inmutable (solo INSERT)
  INSERT INTO public.pos_auditoria_eventos (
    fecha, caja_nombre, caja_id, sesion_caja_id, usuario_cajero,
    tipo_alerta, nivel_riesgo, orden_consecutivo, mesa_numero, valor_afectado, descripcion
  ) VALUES (
    v_fecha, v_caja_nombre, v_caja_id, v_sesion_id, v_cajero,
    'DEVOLUCION_POST_FACTURA',
    CASE WHEN v_total_dev >= 30000 THEN 'ALTO' WHEN v_total_dev > 0 THEN 'MEDIO' ELSE 'BAJO' END,
    v_ord.consecutivo,
    v_ord.mesa_numero,
    v_total_dev,
    'Devolución ' || (CASE WHEN v_es_completa THEN 'total' ELSE 'parcial' END)
      || ' en ' || v_ord.consecutivo
      || ' por $' || v_total_dev
      || ' (' || (CASE WHEN v_afecta_costo THEN 'AFECTA COSTO/MERMA' ELSE 'SIN AFECTAR COSTO' END) || ')'
      || ' · Motivo: ' || v_motivo
  );

  RETURN jsonb_build_object(
    'totalDevuelto', v_total_dev,
    'afectaCosto', v_afecta_costo,
    'devolucion', v_dev_row
  );
END;
$function$;

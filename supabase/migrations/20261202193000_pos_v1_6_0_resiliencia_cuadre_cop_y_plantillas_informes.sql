-- ============================================================================
-- ELIANA POS v1.6.0: Moneda Colombiana ($50 COP), Exactitud de Arqueos,
-- Purga @antonio y Tabla de Plantillas de Informes (/informes)
-- ============================================================================

-- 1. Helper SQL inmutable para redondeo a múltiplos de $50 COP
CREATE OR REPLACE FUNCTION public.round_cop_50(p_val NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ROUND(COALESCE(p_val, 0) / 50.0) * 50.0;
$$;

-- 2. Actualizar rpc_facturar_orden para fijar fecha contable real de cobro
CREATE OR REPLACE FUNCTION public.rpc_facturar_orden(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_orden_id UUID := (p_payload->>'orden_id')::UUID;
  v_fecha DATE := COALESCE(NULLIF(p_payload->>'fecha', '')::DATE, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_periodo_id TEXT := COALESCE(NULLIF(p_payload->>'periodo_id', ''), 'per-' || to_char(v_fecha, 'YYYY-MM'));
  v_caja_nombre TEXT := COALESCE(NULLIF(p_payload->>'caja_nombre', ''), 'CAJA PRINCIPAL');
  v_caja_id UUID := NULLIF(p_payload->>'caja_id', '')::UUID;
  v_sesion_id UUID := NULLIF(p_payload->>'sesion_caja_id', '')::UUID;
  v_cajero TEXT := COALESCE(NULLIF(p_payload->>'cajero_nombre', ''), 'Cajero');
  v_metodo TEXT := COALESCE(NULLIF(p_payload->>'metodo_pago', ''), 'EFECTIVO');
  v_propina NUMERIC := GREATEST(0, COALESCE((p_payload->>'propina')::NUMERIC, 0));
  v_descuento NUMERIC := GREATEST(0, COALESCE((p_payload->>'descuento')::NUMERIC, 0));
  v_motivo_desc TEXT := NULLIF(p_payload->>'motivo_descuento', '');
  v_comision NUMERIC := GREATEST(0, COALESCE((p_payload->>'comision_tarjeta')::NUMERIC, 0));
  v_area_consumo TEXT := COALESCE(NULLIF(p_payload->>'area_consumo', ''), 'Personal / Interno');
  v_cliente_nombre TEXT;
  v_cliente_tel TEXT;
  v_ord RECORD;
  v_subtotal NUMERIC := 0;
  v_impuesto_total NUMERIC := 0;
  v_gran_total NUMERIC := 0;
  v_is_consumo BOOLEAN := (v_metodo = 'CONSUMO_INTERNO');
  v_p_ef NUMERIC := 0;
  v_p_dat NUMERIC := 0;
  v_p_trf NUMERIC := 0;
  v_p_cred NUMERIC := 0;
  v_ef_rec NUMERIC := 0;
  v_cambio NUMERIC := 0;
  v_venta_sin_prop NUMERIC := 0;
  v_venta_neta_real NUMERIC := 0;
  v_total_articulos NUMERIC := 0;
  v_total_distintos INT := 0;
  v_dia_semana TEXT;
  v_orden_json JSONB;
  v_items_json JSONB;
BEGIN
  SELECT * INTO v_ord FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada: %', v_orden_id;
  END IF;

  IF v_ord.estado = 'FACTURADA' THEN
    SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_orden_id;
    SELECT COALESCE(jsonb_agg(i.* ORDER BY i.created_at), '[]'::JSONB) INTO v_items_json FROM public.pos_orden_items i WHERE i.orden_id = v_orden_id;
    RETURN jsonb_build_object('already_invoiced', true, 'orden', v_orden_json, 'items', v_items_json);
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

  WITH item_calc AS (
    SELECT
      i.id,
      i.subtotal,
      COALESCE(NULLIF(i.tarifa_impuesto, 0), COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0), 0) AS tarifa
    FROM public.pos_orden_items i
    LEFT JOIN public.productos_venta pv ON pv.id = i.producto_id
    WHERE i.orden_id = v_orden_id AND i.estado_comanda <> 'ANULADO'
  ),
  upd AS (
    UPDATE public.pos_orden_items i
    SET tarifa_impuesto = ic.tarifa,
        impuesto_valor = CASE
          WHEN ic.tarifa > 0 THEN ic.subtotal - ROUND(ic.subtotal / (1 + ic.tarifa / 100.0))
          ELSE 0
        END
    FROM item_calc ic
    WHERE i.id = ic.id
    RETURNING i.subtotal, i.impuesto_valor
  )
  SELECT COALESCE(SUM(subtotal), 0), COALESCE(SUM(impuesto_valor), 0), COUNT(*)
  INTO v_subtotal, v_impuesto_total, v_total_distintos
  FROM upd;

  IF v_total_distintos = 0 THEN
    RAISE EXCEPTION 'La orden no tiene artículos activos para facturar.';
  END IF;

  v_gran_total := GREATEST(0, ROUND(v_subtotal - v_descuento + CASE WHEN v_is_consumo THEN 0 ELSE v_propina END + COALESCE(v_ord.costo_domicilio, 0)));

  IF NOT v_is_consumo THEN
    IF jsonb_typeof(p_payload->'pagos_detalle') = 'array' AND jsonb_array_length(p_payload->'pagos_detalle') > 0 THEN
      SELECT
        COALESCE(SUM(CASE WHEN metodo_pago = 'EFECTIVO' THEN monto_aplicado ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN metodo_pago = 'DATAFONO' THEN monto_aplicado ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN metodo_pago = 'TRANSFERENCIA' THEN monto_aplicado ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN metodo_pago = 'CREDITO' THEN monto_aplicado ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN metodo_pago = 'EFECTIVO' THEN COALESCE(monto_recibido, monto_aplicado) ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN metodo_pago = 'EFECTIVO' THEN COALESCE(cambio_devuelto, 0) ELSE 0 END), 0)
      INTO v_p_ef, v_p_dat, v_p_trf, v_p_cred, v_ef_rec, v_cambio
      FROM jsonb_to_recordset(p_payload->'pagos_detalle') AS p(
        metodo_pago TEXT,
        monto_aplicado NUMERIC,
        monto_recibido NUMERIC,
        cambio_devuelto NUMERIC
      );

      WITH existing_sessions AS (
        SELECT id, sesion_caja_id, caja_id, caja_nombre
        FROM public.pos_orden_pagos
        WHERE orden_id = v_orden_id
      ),
      deleted AS (
        DELETE FROM public.pos_orden_pagos WHERE orden_id = v_orden_id
      )
      INSERT INTO public.pos_orden_pagos (
        orden_id, fecha, caja_nombre, caja_id, sesion_caja_id,
        numero_pago, metodo_pago, monto_aplicado, monto_recibido,
        cambio_devuelto, propina_monto, items_pagados, nota
      )
      SELECT
        v_orden_id,
        v_fecha,
        COALESCE(es.caja_nombre, v_caja_nombre),
        COALESCE(es.caja_id, v_caja_id),
        COALESCE(es.sesion_caja_id, v_sesion_id),
        COALESCE(p.numero_pago, ROW_NUMBER() OVER ()),
        p.metodo_pago,
        GREATEST(1, COALESCE(p.monto_aplicado, 0)),
        COALESCE(p.monto_recibido, p.monto_aplicado, 0),
        COALESCE(p.cambio_devuelto, 0),
        COALESCE(p.propina_monto, 0),
        COALESCE(p.items_pagados, '[]'::JSONB),
        COALESCE(p.nota, '')
      FROM jsonb_to_recordset(p_payload->'pagos_detalle') AS p(
        id UUID,
        numero_pago INT,
        metodo_pago TEXT,
        monto_aplicado NUMERIC,
        monto_recibido NUMERIC,
        cambio_devuelto NUMERIC,
        propina_monto NUMERIC,
        items_pagados JSONB,
        nota TEXT
      )
      LEFT JOIN existing_sessions es ON es.id = p.id
      WHERE COALESCE(p.monto_aplicado, 0) > 0;
    ELSE
      v_p_ef := COALESCE((p_payload->>'pago_efectivo')::NUMERIC, 0);
      v_p_dat := COALESCE((p_payload->>'pago_datafono')::NUMERIC, 0);
      v_p_trf := COALESCE((p_payload->>'pago_transferencia')::NUMERIC, 0);
      v_p_cred := COALESCE((p_payload->>'pago_credito')::NUMERIC, 0);
      IF v_metodo = 'EFECTIVO' AND v_p_ef = 0 THEN v_p_ef := v_gran_total; END IF;
      IF v_metodo = 'DATAFONO' AND v_p_dat = 0 THEN v_p_dat := v_gran_total; END IF;
      IF v_metodo IN ('TRANSFERENCIA', 'TRANSFERENCIA_NEQUI') AND v_p_trf = 0 THEN v_p_trf := v_gran_total; END IF;
      IF v_metodo = 'CREDITO' AND v_p_cred = 0 THEN v_p_cred := v_gran_total; END IF;
      v_ef_rec := COALESCE((p_payload->>'efectivo_recibido')::NUMERIC, v_gran_total);
      v_cambio := CASE WHEN v_metodo = 'EFECTIVO' AND v_ef_rec > v_gran_total THEN ROUND(v_ef_rec - v_gran_total) ELSE 0 END;

      IF v_gran_total > 0 THEN
        DELETE FROM public.pos_orden_pagos WHERE orden_id = v_orden_id;
        INSERT INTO public.pos_orden_pagos (
          orden_id, fecha, caja_nombre, caja_id, sesion_caja_id,
          numero_pago, metodo_pago, monto_aplicado, monto_recibido, cambio_devuelto, propina_monto, items_pagados, nota
        ) VALUES (
          v_orden_id, v_fecha, v_caja_nombre, v_caja_id, v_sesion_id,
          1, CASE WHEN v_metodo = 'TRANSFERENCIA_NEQUI' THEN 'TRANSFERENCIA' ELSE v_metodo END,
          v_gran_total, v_ef_rec, v_cambio, v_propina, '[]'::JSONB, ''
        );
      END IF;
    END IF;
  END IF;

  v_cliente_nombre := TRIM(COALESCE(NULLIF(p_payload->>'cliente_nombre', ''), v_ord.cliente_nombre, ''));
  v_cliente_tel := TRIM(COALESCE(NULLIF(p_payload->>'cliente_telefono', ''), v_ord.cliente_telefono, ''));

  IF (v_p_cred > 0 OR v_is_consumo) AND v_cliente_nombre = '' THEN
    RAISE EXCEPTION 'Debes indicar el nombre del cliente o beneficiario.';
  END IF;

  -- Atribuir siempre la factura a la fecha real de cobro, caja y turno que recibió el pago
  UPDATE public.pos_ordenes
  SET fecha = v_fecha,
      periodo_id = v_periodo_id,
      subtotal_bruto = ROUND(v_subtotal),
      descuento = v_descuento,
      motivo_descuento = v_motivo_desc,
      impoconsumo = ROUND(v_impuesto_total),
      propina = CASE WHEN v_is_consumo THEN 0 ELSE v_propina END,
      gran_total = v_gran_total,
      metodo_pago = v_metodo,
      pago_efectivo = v_p_ef,
      pago_datafono = v_p_dat,
      pago_transferencia = v_p_trf,
      pago_credito = v_p_cred,
      comision_tarjeta = v_comision,
      efectivo_recibido = v_ef_rec,
      cambio_entregado = v_cambio,
      cliente_nombre = COALESCE(NULLIF(v_cliente_nombre, ''), cliente_nombre),
      cliente_telefono = COALESCE(NULLIF(v_cliente_tel, ''), cliente_telefono),
      caja_nombre = v_caja_nombre,
      caja_id = COALESCE(v_caja_id, caja_id),
      sesion_caja_id = COALESCE(v_sesion_id, sesion_caja_id),
      cajero_nombre = v_cajero,
      estado = 'FACTURADA',
      estado_domicilio = CASE WHEN canal_venta = 'DOMICILIO' THEN 'ENTREGADO' ELSE estado_domicilio END,
      bloqueada_cobro_por = NULL,
      bloqueada_cobro_hasta = NULL,
      pagado_at = NOW(),
      closed_at = NOW(),
      updated_at = NOW()
  WHERE id = v_orden_id;

  IF v_p_cred > 0 THEN
    INSERT INTO public.pos_creditos_movimientos (
      fecha, cliente_nombre, cliente_telefono, tipo, orden_id, orden_consecutivo,
      monto, metodo_pago, caja_nombre, caja_id, sesion_caja_id, cajero_nombre, observaciones
    ) VALUES (
      v_fecha, v_cliente_nombre, NULLIF(v_cliente_tel, ''), 'CARGO_CREDITO', v_orden_id, v_ord.consecutivo,
      v_p_cred, 'CREDITO', v_caja_nombre, v_caja_id, v_sesion_id, v_cajero,
      'Venta a crédito ' || v_ord.consecutivo
    );
  END IF;

  -- Liberar todas las mesas vinculadas a esta orden (incluyendo contiguas)
  UPDATE public.pos_mesas
  SET estado = 'LIBRE',
      orden_activa_id = NULL,
      mesero_actual = NULL,
      caja_ocupante = NULL,
      abierta_at = NULL,
      precuenta_impresa_count = 0,
      updated_at = NOW()
  WHERE orden_activa_id = v_orden_id
     OR (v_ord.canal_venta = 'SALON_MESA' AND v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero);

  IF v_descuento > 0 THEN
    INSERT INTO public.pos_auditoria_eventos (
      fecha, caja_nombre, caja_id, sesion_caja_id, usuario_cajero, tipo_alerta, nivel_riesgo,
      orden_consecutivo, mesa_numero, valor_afectado, descripcion
    ) VALUES (
      v_fecha, v_caja_nombre, v_caja_id, v_sesion_id, v_cajero, 'DESCUENTO_MANUAL',
      CASE WHEN v_descuento >= 30000 THEN 'ALTO' ELSE 'MEDIO' END,
      v_ord.consecutivo, v_ord.mesa_numero, v_descuento,
      'Descuento manual de $' || v_descuento || ' en ' || v_ord.consecutivo
    );
  END IF;

  WITH qty_agg AS (
    SELECT producto_id, SUM(cantidad) AS total_cant
    FROM public.pos_orden_items
    WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO' AND producto_id IS NOT NULL
    GROUP BY producto_id
  ),
  upd_stock AS (
    UPDATE public.productos_venta pv
    SET existencia = GREATEST(0, COALESCE(pv.existencia, 0) - qa.total_cant),
        updated_at = NOW()
    FROM qty_agg qa
    WHERE pv.id = qa.producto_id AND pv.controla_inventario = true
    RETURNING pv.id, pv.codigo, pv.nombre, qa.total_cant, (COALESCE(pv.existencia, 0) + qa.total_cant) AS ant, pv.existencia AS nueva
  )
  INSERT INTO public.pos_inventario_movimientos (
    fecha, producto_id, codigo_producto, nombre_producto, tipo,
    cantidad_delta, existencia_anterior, existencia_nueva, motivo, usuario
  )
  SELECT
    v_fecha, id, codigo, nombre, 'VENTA',
    -total_cant, ant, nueva,
    CASE WHEN v_is_consumo THEN 'Consumo Interno (' || v_cliente_nombre || ')' ELSE 'Venta ' || v_ord.consecutivo END,
    v_cajero
  FROM upd_stock;

  IF v_is_consumo THEN
    INSERT INTO public.pos_auditoria_eventos (
      fecha, caja_nombre, caja_id, sesion_caja_id, usuario_cajero, tipo_alerta, nivel_riesgo,
      orden_consecutivo, mesa_numero, valor_afectado, descripcion
    ) VALUES (
      v_fecha, v_caja_nombre, v_caja_id, v_sesion_id, v_cajero, 'CONSUMO_INTERNO_REGISTRADO', 'BAJO',
      v_ord.consecutivo, v_ord.mesa_numero, v_gran_total,
      'Consumo Interno valorizado en $' || v_gran_total || ' asignado a ' || v_cliente_nombre || ' (' || v_area_consumo || ').'
    );

    INSERT INTO public.registros_costeo_cocina (
      fecha, tipo, nombre_insumo, categoria, cantidad, unidad, costo_unitario, valor_total, observaciones
    )
    SELECT
      v_fecha, 'CONSUMO', nombre_producto, COALESCE(categoria, 'Consumo Interno'),
      cantidad, COALESCE(unidad, 'Und'), precio_unitario, subtotal,
      'Consumo POS (' || v_ord.consecutivo || ') • ' || v_cliente_nombre || ' (' || v_area_consumo || ')'
    FROM public.pos_orden_items
    WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO';
  ELSE
    INSERT INTO public.ventas_detalle (
      periodo_id, fecha, archivo_origen, codigo_producto, nombre_producto, categoria,
      unidad, cantidad, venta_bruta, descuento, venta_neta, impuesto, gran_total, valor_unitario
    )
    SELECT
      v_periodo_id, v_fecha, 'POS-' || v_caja_nombre || '-' || v_ord.consecutivo,
      codigo_producto, nombre_producto, categoria, COALESCE(unidad, 'Und'),
      cantidad, subtotal, 0,
      GREATEST(0, subtotal - impuesto_valor),
      impuesto_valor,
      subtotal,
      precio_unitario
    FROM public.pos_orden_items
    WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO';

    SELECT COALESCE(SUM(cantidad), 0) INTO v_total_articulos
    FROM public.pos_orden_items WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO';

    v_venta_sin_prop := GREATEST(0, v_gran_total - v_propina);
    v_venta_neta_real := GREATEST(0, v_venta_sin_prop - ROUND(v_impuesto_total));
    v_dia_semana := (ARRAY['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[EXTRACT(DOW FROM v_fecha)::INT + 1];

    INSERT INTO public.ventas_diarias (
      periodo_id, fecha, archivo_origen, dia_semana, total_articulos,
      venta_bruta, descuento, venta_neta, impuesto, gran_total,
      total_platos_distintos, ticket_promedio
    ) VALUES (
      v_periodo_id, v_fecha, 'POS La Finca Tiempo Real', v_dia_semana, v_total_articulos,
      ROUND(v_subtotal), v_descuento, v_venta_neta_real, ROUND(v_impuesto_total), v_venta_sin_prop,
      v_total_distintos, v_venta_sin_prop
    )
    ON CONFLICT (periodo_id, fecha) DO UPDATE SET
      total_articulos = COALESCE(public.ventas_diarias.total_articulos, 0) + EXCLUDED.total_articulos,
      venta_bruta = COALESCE(public.ventas_diarias.venta_bruta, 0) + EXCLUDED.venta_bruta,
      descuento = COALESCE(public.ventas_diarias.descuento, 0) + EXCLUDED.descuento,
      venta_neta = COALESCE(public.ventas_diarias.venta_neta, 0) + EXCLUDED.venta_neta,
      impuesto = COALESCE(public.ventas_diarias.impuesto, 0) + EXCLUDED.impuesto,
      gran_total = COALESCE(public.ventas_diarias.gran_total, 0) + EXCLUDED.gran_total;
  END IF;

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_orden_id;
  SELECT COALESCE(jsonb_agg(i.* ORDER BY i.created_at), '[]'::JSONB) INTO v_items_json FROM public.pos_orden_items i WHERE i.orden_id = v_orden_id;

  RETURN jsonb_build_object('already_invoiced', false, 'orden', v_orden_json, 'items', v_items_json);
END;
$function$;

-- 3. Actualizar rpc_calcular_cierre_caja aplicando round_cop_50 al efectivo esperado
CREATE OR REPLACE FUNCTION public.rpc_calcular_cierre_caja(
  p_sesion_id uuid,
  p_tipo_cierre text,
  p_efectivo_contado numeric,
  p_datafonos_contados numeric,
  p_transferencias_contadas numeric,
  p_observaciones text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_sesion RECORD;
  v_is_total BOOLEAN := (UPPER(COALESCE(p_tipo_cierre, 'PARCIAL')) = 'TOTAL');
  v_ventas_ef NUMERIC := 0;
  v_ventas_dat NUMERIC := 0;
  v_ventas_trf NUMERIC := 0;
  v_ventas_cred NUMERIC := 0;
  v_total_vendido NUMERIC := 0;
  v_salidas NUMERIC := 0;
  v_abonos_ef NUMERIC := 0;
  v_dev_ef NUMERIC := 0;
  v_entradas_ef NUMERIC := 0;
  v_ef_esperado NUMERIC := 0;
  v_diferencia NUMERIC := 0;
  v_duracion_min INT := 0;
  v_propinas_mesero JSONB := '[]'::JSONB;
BEGIN
  SELECT * INTO v_sesion FROM public.libro_caja_sesiones WHERE id = p_sesion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesión de caja no encontrada: %', p_sesion_id;
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'EFECTIVO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'DATAFONO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'TRANSFERENCIA' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'CREDITO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(p.monto_aplicado), 0)
  INTO v_ventas_ef, v_ventas_dat, v_ventas_trf, v_ventas_cred, v_total_vendido
  FROM public.pos_orden_pagos p
  WHERE p.sesion_caja_id = p_sesion_id;

  IF v_total_vendido = 0 THEN
    SELECT
      COALESCE(SUM(pago_efectivo), 0),
      COALESCE(SUM(pago_datafono), 0),
      COALESCE(SUM(pago_transferencia), 0),
      COALESCE(SUM(pago_credito), 0),
      COALESCE(SUM(gran_total), 0)
    INTO v_ventas_ef, v_ventas_dat, v_ventas_trf, v_ventas_cred, v_total_vendido
    FROM public.pos_ordenes o
    WHERE o.sesion_caja_id = p_sesion_id AND o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO';
  END IF;

  SELECT COALESCE(SUM(valor_pagado), 0) INTO v_salidas
  FROM public.libro_caja_registros
  WHERE sesion_id = p_sesion_id AND tipo_libro = 'CAJA_MENOR';

  SELECT COALESCE(SUM(monto), 0) INTO v_abonos_ef
  FROM public.pos_creditos_movimientos
  WHERE sesion_caja_id = p_sesion_id AND tipo = 'ABONO' AND metodo_pago = 'EFECTIVO';

  SELECT COALESCE(SUM(valor_devuelto), 0) INTO v_dev_ef
  FROM public.pos_devoluciones
  WHERE sesion_caja_id = p_sesion_id AND metodo_reembolso = 'EFECTIVO';

  SELECT COALESCE(SUM(valor_afectado), 0) INTO v_entradas_ef
  FROM public.pos_auditoria_eventos
  WHERE sesion_caja_id = p_sesion_id AND tipo_alerta = 'ENTRADA_EFECTIVO_CAJA';

  SELECT COALESCE(jsonb_agg(jsonb_build_object('mesero', mesero, 'propina', total_prop)), '[]'::JSONB)
  INTO v_propinas_mesero
  FROM (
    SELECT COALESCE(NULLIF(TRIM(mesero_nombre), ''), cajero_nombre) AS mesero, SUM(propina) AS total_prop
    FROM public.pos_ordenes
    WHERE sesion_caja_id = p_sesion_id AND estado = 'FACTURADA' AND propina > 0
    GROUP BY 1
    ORDER BY 2 DESC
  ) t;

  v_ef_esperado := GREATEST(0, public.round_cop_50(
    COALESCE(v_sesion.efectivo_inicial, 0) + v_ventas_ef + v_abonos_ef + v_entradas_ef - v_salidas - v_dev_ef
  ));
  v_diferencia := ROUND(COALESCE(p_efectivo_contado, 0) - v_ef_esperado);
  v_duracion_min := GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - v_sesion.hora_apertura)) / 60.0)::INT);

  UPDATE public.libro_caja_sesiones
  SET efectivo_cierre = COALESCE(p_efectivo_contado, 0),
      valor_datafonos = COALESCE(p_datafonos_contados, 0),
      valor_otros_medios = COALESCE(p_transferencias_contadas, 0),
      venta_pos = v_total_vendido,
      total_salidas = v_salidas,
      diferencia_cuadre = v_diferencia,
      estado = CASE WHEN v_is_total THEN 'CERRADA_TOTAL' ELSE 'CERRADA_PARCIAL' END,
      tipo_cierre = CASE WHEN v_is_total THEN 'TOTAL' ELSE 'PARCIAL' END,
      hora_cierre = NOW(),
      duracion_minutos = v_duracion_min,
      observaciones = NULLIF(p_observaciones, ''),
      updated_at = NOW()
  WHERE id = p_sesion_id;

  IF ABS(v_diferencia) > 2000 THEN
    INSERT INTO public.pos_auditoria_eventos (
      fecha, caja_nombre, caja_id, sesion_caja_id, usuario_cajero, tipo_alerta, nivel_riesgo,
      valor_afectado, descripcion
    ) VALUES (
      v_sesion.fecha, v_sesion.caja_nombre, v_sesion.caja_id, p_sesion_id, v_sesion.cajero_nombre,
      'DESCUADRE_ARQUEO_CIEGO',
      CASE WHEN ABS(v_diferencia) >= 20000 THEN 'CRITICO' ELSE 'ALTO' END,
      ABS(v_diferencia),
      (CASE WHEN v_is_total THEN 'Cierre Total' ELSE 'Cierre Parcial' END) || ' con diferencia de $' || v_diferencia || ' (Esperado: $' || v_ef_esperado || ' vs Contado: $' || COALESCE(p_efectivo_contado, 0) || ').'
    );
  END IF;

  RETURN jsonb_build_object(
    'tipoCierre', CASE WHEN v_is_total THEN 'TOTAL' ELSE 'PARCIAL' END,
    'baseInicial', COALESCE(v_sesion.efectivo_inicial, 0),
    'ventasEfectivo', v_ventas_ef,
    'ventasDatafono', v_ventas_dat,
    'ventasTransf', v_ventas_trf,
    'ventasCredito', v_ventas_cred,
    'totalAbonosEfectivo', v_abonos_ef,
    'totalEntradasEfectivo', v_entradas_ef,
    'totalDevolucionesEfectivo', v_dev_ef,
    'totalVendidoPos', v_total_vendido,
    'totalSalidasCaja', v_salidas,
    'efectivoEsperado', v_ef_esperado,
    'efectivoContado', COALESCE(p_efectivo_contado, 0),
    'diferenciaEfectivo', v_diferencia,
    'propinasPorMesero', v_propinas_mesero
  );
END;
$function$;

-- 4. Redondear catálogo productos_venta a múltiplos de $50 COP donde había centavos/unidades impares
UPDATE public.productos_venta
SET precio_total = public.round_cop_50(precio_total),
    updated_at = NOW()
WHERE activo = true
  AND precio_total > 0
  AND MOD(ROUND(precio_total)::NUMERIC, 50) <> 0;

-- 5. Purgar @antonio y sanear POS-261201-01048 a su fecha real de cobro
DELETE FROM public.libro_caja_usuarios
WHERE LOWER(TRIM(username)) = 'antonio';

UPDATE public.pos_ordenes
SET fecha = '2026-12-02',
    periodo_id = 'per-2026-12'
WHERE consecutivo = 'POS-261201-01048'
  AND estado = 'FACTURADA'
  AND fecha = '2026-12-01';

-- 6. Tabla de plantillas personalizadas de informes para Administradores
CREATE TABLE IF NOT EXISTS public.pos_plantillas_informes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre TEXT NOT NULL,
  descripcion TEXT DEFAULT '',
  tipo_base TEXT NOT NULL,
  nivel_detalle TEXT NOT NULL DEFAULT 'ESTANDAR' CHECK (nivel_detalle IN ('RESUMIDO', 'ESTANDAR', 'FORENSE')),
  configuracion JSONB NOT NULL DEFAULT '{}'::JSONB,
  creado_por TEXT DEFAULT 'ADMIN',
  es_favorita BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

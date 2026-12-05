-- ============================================================================
-- ELIANA POS v2.0.0 — Estados Manuales de Mesas sin Ticket (Pago Adelantado /
-- Consumiendo, Reservada, Fuera de Servicio) con Motivo Obligatorio + Mesero
-- ============================================================================

-- 1. Ampliar tabla public.pos_mesas con estado manual y trazabilidad
ALTER TABLE public.pos_mesas
  ADD COLUMN IF NOT EXISTS estado_manual TEXT NULL,
  ADD COLUMN IF NOT EXISTS motivo_estado TEXT NULL,
  ADD COLUMN IF NOT EXISTS estado_manual_por TEXT NULL,
  ADD COLUMN IF NOT EXISTS estado_manual_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pos_mesas_estado_manual_check'
  ) THEN
    ALTER TABLE public.pos_mesas
      ADD CONSTRAINT pos_mesas_estado_manual_check
      CHECK (
        estado_manual IS NULL
        OR estado_manual IN ('OCUPADA_PAGADA', 'RESERVADA', 'FUERA_SERVICIO')
      );
  END IF;
END $$;

-- 2. RPC atómico para cambiar o liberar el estado manual de una mesa (Caja y Comanderos)
CREATE OR REPLACE FUNCTION public.rpc_pos_cambiar_estado_manual_mesa(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mesa_id UUID := NULLIF(BTRIM(COALESCE(p_payload->>'mesa_id', '')), '')::UUID;
  v_mesa_num INT := NULLIF(BTRIM(COALESCE(p_payload->>'mesa_numero', '')), '')::INT;
  v_raw_estado TEXT := UPPER(BTRIM(COALESCE(p_payload->>'estado_manual', '')));
  v_motivo TEXT := BTRIM(COALESCE(p_payload->>'motivo', ''));
  v_usuario TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'usuario_nombre', '')), ''), 'Operador POS');
  v_mesero TEXT := NULLIF(BTRIM(COALESCE(p_payload->>'mesero_nombre', '')), '');
  v_mesa RECORD;
  v_mesa_json JSONB;
BEGIN
  IF v_mesa_id IS NOT NULL THEN
    SELECT * INTO v_mesa FROM public.pos_mesas WHERE id = v_mesa_id FOR UPDATE;
  ELSIF v_mesa_num IS NOT NULL THEN
    SELECT * INTO v_mesa FROM public.pos_mesas WHERE numero = v_mesa_num FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Debes indicar mesa_id o mesa_numero.';
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mesa no encontrada.';
  END IF;

  -- Liberar estado manual (volver a disponible si no tiene orden activa)
  IF v_raw_estado = '' OR v_raw_estado = 'LIBRE' OR v_raw_estado = 'NULL' THEN
    UPDATE public.pos_mesas
    SET estado_manual = NULL,
        motivo_estado = NULL,
        estado_manual_por = NULL,
        estado_manual_at = NULL,
        estado = CASE WHEN orden_activa_id IS NULL THEN 'LIBRE' ELSE estado END,
        mesero_actual = CASE WHEN orden_activa_id IS NULL THEN NULL ELSE mesero_actual END,
        abierta_at = CASE WHEN orden_activa_id IS NULL THEN NULL ELSE abierta_at END,
        updated_at = NOW()
    WHERE id = v_mesa.id;
  ELSE
    IF v_raw_estado NOT IN ('OCUPADA_PAGADA', 'RESERVADA', 'FUERA_SERVICIO') THEN
      RAISE EXCEPTION 'Estado manual inválido: %', v_raw_estado;
    END IF;

    IF v_motivo = '' THEN
      RAISE EXCEPTION 'Debes indicar un motivo breve para cambiar el estado de la mesa.';
    END IF;

    IF v_raw_estado = 'FUERA_SERVICIO' AND v_mesa.orden_activa_id IS NOT NULL AND v_mesa.estado <> 'LIBRE' THEN
      RAISE EXCEPTION 'No puedes poner fuera de servicio una mesa con cuenta activa pendiente por cobrar.';
    END IF;

    UPDATE public.pos_mesas
    SET estado_manual = v_raw_estado,
        motivo_estado = v_motivo,
        estado_manual_por = v_usuario,
        estado_manual_at = NOW(),
        mesero_actual = COALESCE(v_mesero, mesero_actual),
        updated_at = NOW()
    WHERE id = v_mesa.id;
  END IF;

  SELECT to_jsonb(m.*) INTO v_mesa_json FROM public.pos_mesas m WHERE id = v_mesa.id;
  RETURN jsonb_build_object('mesa', v_mesa_json);
END;
$$;

-- 3. Actualizar rpc_abrir_o_agregar_orden respetando FUERA_SERVICIO y limpiando estado_manual al abrir cuenta nueva
CREATE OR REPLACE FUNCTION public.rpc_abrir_o_agregar_orden(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_orden_id UUID := NULLIF(p_payload->>'orden_id', '')::UUID;
  v_fecha DATE := COALESCE(NULLIF(p_payload->>'fecha', '')::DATE, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_periodo_id TEXT := COALESCE(NULLIF(p_payload->>'periodo_id', ''), 'per-' || to_char(v_fecha, 'YYYY-MM'));
  v_caja_nombre TEXT := COALESCE(NULLIF(p_payload->>'caja_nombre', ''), 'CAJA PRINCIPAL');
  v_caja_id UUID := NULLIF(p_payload->>'caja_id', '')::UUID;
  v_sesion_id UUID := NULLIF(p_payload->>'sesion_caja_id', '')::UUID;
  v_cajero TEXT := COALESCE(NULLIF(p_payload->>'cajero_nombre', ''), 'Cajero');
  v_mesero TEXT := NULLIF(p_payload->>'mesero_nombre', '');
  v_canal TEXT := COALESCE(NULLIF(p_payload->>'canal_venta', ''), 'SALON_MESA');
  v_mesa_num INT := NULLIF(p_payload->>'mesa_numero', '')::INT;
  v_cliente_nombre TEXT := NULLIF(p_payload->>'cliente_nombre', '');
  v_cliente_tel TEXT := NULLIF(p_payload->>'cliente_telefono', '');
  v_cliente_dir TEXT := NULLIF(p_payload->>'cliente_direccion', '');
  v_dom_nombre TEXT := NULLIF(p_payload->>'domiciliario_nombre', '');
  v_costo_dom NUMERIC := COALESCE((p_payload->>'costo_domicilio')::NUMERIC, 0);
  v_obs TEXT := NULLIF(p_payload->>'observaciones', '');
  v_autorizado_por TEXT := NULLIF(p_payload->>'autorizado_por', '');
  v_consecutivo TEXT;
  v_mesa_row RECORD;
  v_ord_row RECORD;
  v_subtotal NUMERIC := 0;
  v_impuesto NUMERIC := 0;
  v_orden_json JSONB;
  v_items_json JSONB;
  v_should_insert BOOLEAN := FALSE;
BEGIN
  IF v_caja_id IS NULL THEN
    SELECT id INTO v_caja_id FROM public.pos_cajas WHERE LOWER(TRIM(nombre)) = LOWER(TRIM(v_caja_nombre)) LIMIT 1;
  END IF;

  IF v_sesion_id IS NULL THEN
    SELECT id INTO v_sesion_id
    FROM public.libro_caja_sesiones
    WHERE fecha = v_fecha AND LOWER(TRIM(caja_nombre)) = LOWER(TRIM(v_caja_nombre)) AND estado = 'ABIERTA'
    ORDER BY hora_apertura DESC LIMIT 1;
  END IF;

  IF v_orden_id IS NOT NULL THEN
    SELECT * INTO v_ord_row FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
    IF FOUND THEN
      IF v_ord_row.estado NOT IN ('ABIERTA', 'PRECUENTA') THEN
        RAISE EXCEPTION 'La orden % ya fue cerrada (estado: %). Recarga el estado de mesas.', v_ord_row.consecutivo, v_ord_row.estado;
      END IF;
      IF v_mesero IS NOT NULL AND COALESCE(BTRIM(v_ord_row.mesero_nombre), '') = '' THEN
        UPDATE public.pos_ordenes SET mesero_nombre = v_mesero WHERE id = v_orden_id;
      END IF;
    ELSE
      IF v_canal = 'SALON_MESA' AND v_mesa_num IS NOT NULL THEN
        SELECT * INTO v_mesa_row FROM public.pos_mesas WHERE numero = v_mesa_num FOR UPDATE;
        IF FOUND AND v_mesa_row.estado_manual = 'FUERA_SERVICIO' THEN
          RAISE EXCEPTION 'La Mesa % está Fuera de Servicio (%). Habilítala primero para abrir pedido.', v_mesa_num, COALESCE(v_mesa_row.motivo_estado, 'Mantenimiento');
        END IF;
        IF FOUND AND v_mesa_row.estado <> 'LIBRE' AND v_mesa_row.orden_activa_id IS NOT NULL THEN
          v_orden_id := v_mesa_row.orden_activa_id;
          SELECT * INTO v_ord_row FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
        ELSE
          v_should_insert := TRUE;
        END IF;
      ELSE
        v_should_insert := TRUE;
      END IF;
    END IF;
  ELSE
    IF v_canal = 'SALON_MESA' AND v_mesa_num IS NOT NULL THEN
      SELECT * INTO v_mesa_row FROM public.pos_mesas WHERE numero = v_mesa_num FOR UPDATE;
      IF FOUND AND v_mesa_row.estado_manual = 'FUERA_SERVICIO' THEN
        RAISE EXCEPTION 'La Mesa % está Fuera de Servicio (%). Habilítala primero para abrir pedido.', v_mesa_num, COALESCE(v_mesa_row.motivo_estado, 'Mantenimiento');
      END IF;
      IF FOUND AND v_mesa_row.estado <> 'LIBRE' AND v_mesa_row.orden_activa_id IS NOT NULL THEN
        v_orden_id := v_mesa_row.orden_activa_id;
        SELECT * INTO v_ord_row FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
      ELSE
        v_should_insert := TRUE;
      END IF;
    ELSE
      v_should_insert := TRUE;
    END IF;
  END IF;

  IF v_should_insert THEN
    v_orden_id := COALESCE(v_orden_id, gen_random_uuid());
    v_consecutivo := 'POS-' || to_char(v_fecha, 'YYMMDD') || '-' || lpad(nextval('public.pos_ordenes_consecutivo_seq')::TEXT, 5, '0');

    INSERT INTO public.pos_ordenes (
      id, consecutivo, fecha, periodo_id, caja_nombre, caja_id, sesion_caja_id,
      cajero_nombre, mesero_nombre, canal_venta, mesa_numero,
      cliente_nombre, cliente_telefono, cliente_direccion, domiciliario_nombre,
      costo_domicilio, estado_domicilio, observaciones, estado
    )
    VALUES (
      v_orden_id, v_consecutivo, v_fecha, v_periodo_id, v_caja_nombre, v_caja_id, v_sesion_id,
      v_cajero, COALESCE(v_mesero, CASE WHEN v_canal = 'SALON_MESA' THEN v_cajero ELSE NULL END), v_canal, CASE WHEN v_canal = 'SALON_MESA' THEN v_mesa_num ELSE NULL END,
      v_cliente_nombre, v_cliente_tel, v_cliente_dir, v_dom_nombre,
      v_costo_dom, CASE WHEN v_canal = 'DOMICILIO' THEN 'RECIBIDO' ELSE NULL END, v_obs, 'ABIERTA'
    )
    ON CONFLICT (id) DO NOTHING;

    IF v_canal = 'SALON_MESA' AND v_mesa_num IS NOT NULL THEN
      UPDATE public.pos_mesas
      SET estado = 'OCUPADA',
          orden_activa_id = v_orden_id,
          mesero_actual = COALESCE(v_mesero, mesero_actual, v_cajero),
          caja_ocupante = v_caja_nombre,
          abierta_at = NOW(),
          precuenta_impresa_count = 0,
          estado_manual = NULL,
          motivo_estado = NULL,
          estado_manual_por = NULL,
          estado_manual_at = NULL,
          updated_at = NOW()
      WHERE numero = v_mesa_num;
    END IF;
  END IF;

  IF jsonb_typeof(p_payload->'items') = 'array' AND jsonb_array_length(p_payload->'items') > 0 THEN
    INSERT INTO public.pos_orden_items (
      id, orden_id, producto_id, codigo_producto, nombre_producto, categoria,
      estacion_comanda, cantidad, unidad, precio_unitario, subtotal,
      tarifa_impuesto, impuesto_valor, notas_comanda, estado_comanda
    )
    SELECT
      COALESCE(
        CASE WHEN NULLIF(x.id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             THEN x.id::UUID ELSE NULL END,
        gen_random_uuid()
      ),
      v_orden_id,
      NULLIF(x.producto_id, '')::UUID,
      COALESCE(NULLIF(x.codigo_producto, ''), '000'),
      COALESCE(NULLIF(x.nombre_producto, ''), 'Producto'),
      COALESCE(NULLIF(x.categoria, ''), 'PLATOS'),
      CASE
        WHEN UPPER(COALESCE(x.categoria, '') || ' ' || COALESCE(x.nombre_producto, '')) ~ '(GASEOSA|JUGO|CERVEZA|LIMONADA|AGUA|CAFE|BEBIDA|LICOR|TE|VINO)' THEN 'BEBIDAS_BAR'
        WHEN UPPER(COALESCE(x.categoria, '') || ' ' || COALESCE(x.nombre_producto, '')) ~ '(POSTRE|HELADO|TORTA|FLAN|ENTRADA|EMPANADA|PATACON)' THEN 'POSTRES_ENTRADAS'
        ELSE 'COCINA_PARRILLA'
      END,
      GREATEST(0.01, COALESCE(x.cantidad, 1)),
      COALESCE(NULLIF(x.unidad, ''), 'Und'),
      CASE
        WHEN pv.id IS NOT NULL AND v_autorizado_por IS NULL THEN
          CASE
            WHEN COALESCE(x.precio_unitario, 0) IN (pv.precio_total, COALESCE(pv.precio_mayoreo, pv.precio_total)) THEN COALESCE(x.precio_unitario, 0)
            ELSE pv.precio_total
          END
        ELSE GREATEST(0, COALESCE(x.precio_unitario, 0))
      END,
      ROUND(
        GREATEST(0.01, COALESCE(x.cantidad, 1)) *
        CASE
          WHEN pv.id IS NOT NULL AND v_autorizado_por IS NULL THEN
            CASE
              WHEN COALESCE(x.precio_unitario, 0) IN (pv.precio_total, COALESCE(pv.precio_mayoreo, pv.precio_total)) THEN COALESCE(x.precio_unitario, 0)
              ELSE pv.precio_total
            END
          ELSE GREATEST(0, COALESCE(x.precio_unitario, 0))
        END
      ),
      COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0),
      CASE
        WHEN (COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0)) > 0 THEN
          ROUND(
            GREATEST(0.01, COALESCE(x.cantidad, 1)) *
            CASE
              WHEN pv.id IS NOT NULL AND v_autorizado_por IS NULL THEN
                CASE
                  WHEN COALESCE(x.precio_unitario, 0) IN (pv.precio_total, COALESCE(pv.precio_mayoreo, pv.precio_total)) THEN COALESCE(x.precio_unitario, 0)
                  ELSE pv.precio_total
                END
              ELSE GREATEST(0, COALESCE(x.precio_unitario, 0))
            END
          ) - ROUND(
            ROUND(
              GREATEST(0.01, COALESCE(x.cantidad, 1)) *
              CASE
                WHEN pv.id IS NOT NULL AND v_autorizado_por IS NULL THEN
                  CASE
                    WHEN COALESCE(x.precio_unitario, 0) IN (pv.precio_total, COALESCE(pv.precio_mayoreo, pv.precio_total)) THEN COALESCE(x.precio_unitario, 0)
                    ELSE pv.precio_total
                  END
                ELSE GREATEST(0, COALESCE(x.precio_unitario, 0))
              END
            ) / (1 + (COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0)) / 100.0)
          )
        ELSE 0
      END,
      NULLIF(x.notas_comanda, ''),
      'PENDIENTE'
    FROM jsonb_to_recordset(p_payload->'items') AS x(
      id TEXT,
      producto_id TEXT,
      codigo_producto TEXT,
      nombre_producto TEXT,
      categoria TEXT,
      cantidad NUMERIC,
      unidad TEXT,
      precio_unitario NUMERIC,
      notas_comanda TEXT
    )
    LEFT JOIN public.productos_venta pv ON pv.id = NULLIF(x.producto_id, '')::UUID
    ON CONFLICT (id) DO NOTHING;
  END IF;

  SELECT
    COALESCE(SUM(subtotal), 0),
    COALESCE(SUM(impuesto_valor), 0)
  INTO v_subtotal, v_impuesto
  FROM public.pos_orden_items
  WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO';

  UPDATE public.pos_ordenes
  SET subtotal_bruto = ROUND(v_subtotal),
      impoconsumo = ROUND(v_impuesto),
      gran_total = GREATEST(0, ROUND(v_subtotal - COALESCE(descuento, 0) + COALESCE(propina, 0) + COALESCE(costo_domicilio, 0))),
      updated_at = NOW()
  WHERE id = v_orden_id;

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_orden_id;
  SELECT COALESCE(jsonb_agg(i.* ORDER BY i.created_at), '[]'::JSONB) INTO v_items_json FROM public.pos_orden_items i WHERE i.orden_id = v_orden_id;

  RETURN jsonb_build_object('orden', v_orden_json, 'items', v_items_json);
END;
$$;

-- 4. Actualizar rpc_facturar_orden soportando pago por adelantado (mantener_mesa_ocupada = true) y preservando mesero_nombre
CREATE OR REPLACE FUNCTION public.rpc_facturar_orden(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_mantener_ocupada BOOLEAN := COALESCE((p_payload->>'mantener_mesa_ocupada')::BOOLEAN, FALSE);
  v_motivo_post_pago TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_payload->>'motivo_ocupacion_post_pago', '')), ''), 'Pagó por adelantado — consumiendo en mesa');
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
      mesero_nombre = COALESCE(NULLIF(BTRIM(COALESCE(mesero_nombre, '')), ''), CASE WHEN canal_venta = 'SALON_MESA' THEN v_cajero ELSE NULL END),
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

  -- Liberar orden de la mesa, pero si es pago por adelantado (mantener_mesa_ocupada = true) dejarla OCUPADA_PAGADA con su motivo y mesero
  IF v_mantener_ocupada AND v_ord.canal_venta = 'SALON_MESA' THEN
    UPDATE public.pos_mesas
    SET estado = 'LIBRE',
        orden_activa_id = NULL,
        caja_ocupante = NULL,
        abierta_at = NULL,
        precuenta_impresa_count = 0,
        estado_manual = 'OCUPADA_PAGADA',
        motivo_estado = v_motivo_post_pago,
        estado_manual_por = v_cajero,
        estado_manual_at = NOW(),
        mesero_actual = COALESCE(NULLIF(BTRIM(COALESCE(v_ord.mesero_nombre, '')), ''), mesero_actual, v_cajero),
        updated_at = NOW()
    WHERE orden_activa_id = v_orden_id
       OR (v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero);
  ELSE
    UPDATE public.pos_mesas
    SET estado = 'LIBRE',
        orden_activa_id = NULL,
        mesero_actual = NULL,
        caja_ocupante = NULL,
        abierta_at = NULL,
        precuenta_impresa_count = 0,
        estado_manual = NULL,
        motivo_estado = NULL,
        estado_manual_por = NULL,
        estado_manual_at = NULL,
        updated_at = NOW()
    WHERE orden_activa_id = v_orden_id
       OR (v_ord.canal_venta = 'SALON_MESA' AND v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero);
  END IF;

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

-- ============================================================================
-- ELIANA POS v1.9.0 — Arquitectura Local-First & Comunicación BD de 1 Roundtrip
-- Índices compuestos/parciales, UUID v4 canónico idempotente, RPC consolidado
-- de lectura (rpc_pos_snapshot_delta) y RPCs atómicos de escritura (<15ms).
-- ============================================================================

-- 1. ÍNDICES COMPUESTOS Y PARCIALES DE ALTA SELECTIVIDAD
CREATE INDEX IF NOT EXISTS idx_pos_ordenes_abiertas_partial
  ON public.pos_ordenes (created_at DESC)
  WHERE estado IN ('ABIERTA', 'PRECUENTA');

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_fecha_updated
  ON public.pos_ordenes (fecha, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_fecha_estado_caja
  ON public.pos_ordenes (fecha, estado, caja_nombre);

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_sesion_caja_estado
  ON public.pos_ordenes (sesion_caja_id, estado);

CREATE INDEX IF NOT EXISTS idx_pos_orden_items_orden_estado
  ON public.pos_orden_items (orden_id, estado_comanda, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_pos_orden_pagos_orden_num
  ON public.pos_orden_pagos (orden_id, numero_pago ASC);

CREATE INDEX IF NOT EXISTS idx_pos_mesas_orden_activa
  ON public.pos_mesas (orden_activa_id);

CREATE INDEX IF NOT EXISTS idx_libro_caja_sesiones_fecha_caja_estado
  ON public.libro_caja_sesiones (fecha, caja_nombre, estado);

CREATE INDEX IF NOT EXISTS idx_pos_cola_impresion_pendientes
  ON public.pos_cola_impresion (fecha, estado, created_at ASC)
  WHERE estado = 'PENDIENTE';

CREATE INDEX IF NOT EXISTS idx_pos_auditoria_fecha_created
  ON public.pos_auditoria_eventos (fecha, created_at DESC);

-- 2. RPC CONSOLIDADO DE LECTURA INSTANTÁNEA (1 solo roundtrip HTTP -> PostgreSQL)
CREATE OR REPLACE FUNCTION public.rpc_pos_snapshot_delta(
  p_fecha DATE,
  p_since TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cursor TIMESTAMPTZ := clock_timestamp();
  v_mesas JSONB;
  v_ordenes JSONB;
  v_sesiones JSONB;
  v_salidas JSONB;
  v_alertas JSONB;
  v_devoluciones JSONB;
  v_diario_estado TEXT;
  v_creditos_hoy JSONB;
  v_impresiones JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(to_jsonb(m.*) ORDER BY m.numero ASC), '[]'::JSONB)
  INTO v_mesas
  FROM public.pos_mesas m;

  WITH target_ordenes AS (
    SELECT o.*
    FROM public.pos_ordenes o
    WHERE o.estado IN ('ABIERTA', 'PRECUENTA')
    UNION
    SELECT o.*
    FROM public.pos_ordenes o
    WHERE o.fecha = p_fecha
      AND (p_since IS NULL OR o.updated_at >= p_since)
    UNION
    SELECT o.*
    FROM public.pos_ordenes o
    WHERE o.sesion_caja_id IN (
      SELECT s.id FROM public.libro_caja_sesiones s WHERE s.fecha = p_fecha
    )
      AND (p_since IS NULL OR o.updated_at >= p_since)
  )
  SELECT COALESCE(
    jsonb_agg(
      to_jsonb(o.*) || jsonb_build_object(
        'items', COALESCE((
          SELECT jsonb_agg(to_jsonb(i.*) ORDER BY i.created_at ASC)
          FROM public.pos_orden_items i
          WHERE i.orden_id = o.id
        ), '[]'::JSONB),
        'pagos_detalle', COALESCE((
          SELECT jsonb_agg(to_jsonb(p.*) ORDER BY p.numero_pago ASC)
          FROM public.pos_orden_pagos p
          WHERE p.orden_id = o.id
        ), '[]'::JSONB)
      )
      ORDER BY o.created_at DESC
    ),
    '[]'::JSONB
  )
  INTO v_ordenes
  FROM target_ordenes o;

  SELECT COALESCE(jsonb_agg(to_jsonb(s.*) ORDER BY s.numero_turno DESC), '[]'::JSONB)
  INTO v_sesiones
  FROM public.libro_caja_sesiones s
  WHERE s.fecha = p_fecha;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'valor_pagado', r.valor_pagado,
        'caja_nombre', r.caja_nombre,
        'responsable_caja', r.responsable_caja,
        'concepto', r.concepto,
        'created_at', r.created_at,
        'sesion_id', r.sesion_id
      )
    ),
    '[]'::JSONB
  )
  INTO v_salidas
  FROM public.libro_caja_registros r
  WHERE r.fecha = p_fecha AND r.tipo_libro = 'CAJA_MENOR';

  SELECT COALESCE(jsonb_agg(to_jsonb(a.*) ORDER BY a.created_at DESC), '[]'::JSONB)
  INTO v_alertas
  FROM (
    SELECT *
    FROM public.pos_auditoria_eventos
    WHERE fecha = p_fecha
    ORDER BY created_at DESC
    LIMIT 100
  ) a;

  SELECT COALESCE(jsonb_agg(to_jsonb(d.*) ORDER BY d.created_at DESC), '[]'::JSONB)
  INTO v_devoluciones
  FROM public.pos_devoluciones d
  WHERE d.fecha = p_fecha;

  SELECT d.estado
  INTO v_diario_estado
  FROM public.libro_caja_diario d
  WHERE d.fecha = p_fecha AND d.tipo_libro = 'CAJA_MENOR'
  LIMIT 1;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', cm.id,
        'fecha', cm.fecha,
        'tipo', cm.tipo,
        'metodo_pago', cm.metodo_pago,
        'monto', cm.monto,
        'cliente_nombre', cm.cliente_nombre,
        'created_at', cm.created_at,
        'sesion_caja_id', cm.sesion_caja_id
      )
    ),
    '[]'::JSONB
  )
  INTO v_creditos_hoy
  FROM public.pos_creditos_movimientos cm
  WHERE cm.fecha = p_fecha;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ci.id,
        'orden_id', ci.orden_id,
        'estacion', ci.estacion,
        'printer_ip', ci.printer_ip,
        'contenido_escpos', ci.contenido_escpos,
        'creado_por', ci.creado_por,
        'created_at', ci.created_at
      )
      ORDER BY ci.created_at ASC
    ),
    '[]'::JSONB
  )
  INTO v_impresiones
  FROM (
    SELECT *
    FROM public.pos_cola_impresion
    WHERE fecha = p_fecha AND estado = 'PENDIENTE'
    ORDER BY created_at ASC
    LIMIT 25
  ) ci;

  RETURN jsonb_build_object(
    'server_cursor', v_cursor,
    'mesas', v_mesas,
    'ordenes', v_ordenes,
    'sesiones', v_sesiones,
    'salidas_caja', v_salidas,
    'alertas', v_alertas,
    'devoluciones_dia', v_devoluciones,
    'diario_estado', v_diario_estado,
    'creditos_hoy', v_creditos_hoy,
    'impresiones_pendientes', v_impresiones
  );
END;
$$;

-- 3. ACTUALIZAR rpc_abrir_o_agregar_orden PARA SOPORTAR UUID v4 CANÓNICO DEL CLIENTE E IDEMPOTENCIA DE ÍTEMS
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
    ELSE
      -- El cliente generó un UUID v4 canónico en 0ms: si es mesa, verificar que no haya otra orden activa ocupándola
      IF v_canal = 'SALON_MESA' AND v_mesa_num IS NOT NULL THEN
        SELECT * INTO v_mesa_row FROM public.pos_mesas WHERE numero = v_mesa_num FOR UPDATE;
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
      v_cajero, v_mesero, v_canal, CASE WHEN v_canal = 'SALON_MESA' THEN v_mesa_num ELSE NULL END,
      v_cliente_nombre, v_cliente_tel, v_cliente_dir, v_dom_nombre,
      v_costo_dom, CASE WHEN v_canal = 'DOMICILIO' THEN 'RECIBIDO' ELSE NULL END, v_obs, 'ABIERTA'
    )
    ON CONFLICT (id) DO NOTHING;

    IF v_canal = 'SALON_MESA' AND v_mesa_num IS NOT NULL THEN
      UPDATE public.pos_mesas
      SET estado = 'OCUPADA',
          orden_activa_id = v_orden_id,
          mesero_actual = COALESCE(v_mesero, v_cajero),
          caja_ocupante = v_caja_nombre,
          abierta_at = NOW(),
          precuenta_impresa_count = 0,
          updated_at = NOW()
      WHERE numero = v_mesa_num;
    END IF;
  END IF;

  -- Insertar ítems respetando item.id UUID si viene provisto (idempotente ante reintentos)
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

-- 4. RPC ATÓMICO DE COMANDA EN 1 ROUNDTRIP
CREATE OR REPLACE FUNCTION public.rpc_pos_enviar_comanda(
  p_orden_id UUID,
  p_nota_general TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_nota TEXT := TRIM(COALESCE(p_nota_general, ''));
  v_comandados JSONB;
  v_orden_json JSONB;
  v_items_json JSONB;
BEGIN
  WITH updated_items AS (
    UPDATE public.pos_orden_items
    SET estado_comanda = 'COMANDADO',
        estado_kds = 'NUEVO',
        comandado_at = v_now,
        notas_comanda = CASE
          WHEN v_nota = '' THEN notas_comanda
          WHEN COALESCE(TRIM(notas_comanda), '') = '' THEN v_nota
          ELSE notas_comanda || ' · ' || v_nota
        END
    WHERE orden_id = p_orden_id AND estado_comanda = 'PENDIENTE'
    RETURNING *
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(u.*) ORDER BY u.created_at ASC), '[]'::JSONB)
  INTO v_comandados
  FROM updated_items u;

  UPDATE public.pos_ordenes
  SET estado_cocina = 'NUEVO',
      cocina_updated_at = v_now,
      updated_at = v_now,
      estado_domicilio = CASE
        WHEN canal_venta = 'DOMICILIO' AND estado_domicilio = 'RECIBIDO' THEN 'EN_COCINA'
        ELSE estado_domicilio
      END,
      observaciones = CASE
        WHEN v_nota = '' THEN observaciones
        WHEN COALESCE(TRIM(observaciones), '') = '' THEN 'COCINA: ' || v_nota
        ELSE observaciones || ' · COCINA: ' || v_nota
      END
  WHERE id = p_orden_id;

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = p_orden_id;
  SELECT COALESCE(jsonb_agg(to_jsonb(i.*) ORDER BY i.created_at ASC), '[]'::JSONB)
  INTO v_items_json
  FROM public.pos_orden_items i
  WHERE i.orden_id = p_orden_id;

  RETURN jsonb_build_object(
    'comandados', v_comandados,
    'orden', v_orden_json,
    'items', v_items_json
  );
END;
$$;

-- 5. RPC ATÓMICO DE CAMBIO DE CANAL O MESA CON FOR UPDATE ANTI-COLISIÓN
CREATE OR REPLACE FUNCTION public.rpc_pos_cambiar_canal_o_mesa(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_orden_id UUID := NULLIF(p_payload->>'orden_id', '')::UUID;
  v_canal TEXT := UPPER(TRIM(COALESCE(p_payload->>'canal_venta', '')));
  v_mesa_num INT := NULLIF(p_payload->>'mesa_numero', '')::INT;
  v_cajero TEXT := COALESCE(NULLIF(p_payload->>'cajero_nombre', ''), 'Cajero');
  v_cli_nom TEXT := NULLIF(TRIM(COALESCE(p_payload->>'cliente_nombre', '')), '');
  v_cli_tel TEXT := NULLIF(TRIM(COALESCE(p_payload->>'cliente_telefono', '')), '');
  v_cli_dir TEXT := NULLIF(TRIM(COALESCE(p_payload->>'cliente_direccion', '')), '');
  v_costo_dom NUMERIC := COALESCE((p_payload->>'costo_domicilio')::NUMERIC, 0);
  v_dom_nom TEXT := NULLIF(TRIM(COALESCE(p_payload->>'domiciliario_nombre', '')), '');
  v_ord RECORD;
  v_mesa_dest RECORD;
  v_sub NUMERIC := 0;
  v_orden_json JSONB;
  v_items_json JSONB;
BEGIN
  IF v_orden_id IS NULL OR v_canal = '' THEN
    RAISE EXCEPTION 'orden_id y canal_venta requeridos';
  END IF;

  SELECT * INTO v_ord FROM public.pos_ordenes WHERE id = v_orden_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada';
  END IF;

  IF v_canal = 'MOSTRADOR_LLEVAR' THEN
    UPDATE public.pos_mesas
    SET estado = 'LIBRE', orden_activa_id = NULL, mesero_actual = NULL, abierta_at = NULL, updated_at = NOW()
    WHERE orden_activa_id = v_orden_id OR (v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero);

    UPDATE public.pos_ordenes
    SET canal_venta = 'MOSTRADOR_LLEVAR',
        mesa_numero = NULL,
        mesas_unidas = ARRAY[]::INT[],
        costo_domicilio = 0,
        estado_domicilio = NULL,
        domiciliario_nombre = NULL,
        updated_at = NOW()
    WHERE id = v_orden_id;

  ELSIF v_canal = 'SALON_MESA' THEN
    IF v_mesa_num IS NULL THEN
      RAISE EXCEPTION 'Debes seleccionar una mesa';
    END IF;

    SELECT * INTO v_mesa_dest FROM public.pos_mesas WHERE numero = v_mesa_num FOR UPDATE;
    IF FOUND AND v_mesa_dest.estado <> 'LIBRE' AND v_mesa_dest.orden_activa_id IS DISTINCT FROM v_orden_id THEN
      RAISE EXCEPTION 'La mesa % ya está ocupada.', v_mesa_num;
    END IF;

    UPDATE public.pos_mesas
    SET estado = 'LIBRE', orden_activa_id = NULL, mesero_actual = NULL, abierta_at = NULL, updated_at = NOW()
    WHERE (orden_activa_id = v_orden_id AND numero <> v_mesa_num)
       OR (v_ord.mesa_numero IS NOT NULL AND v_ord.mesa_numero <> v_mesa_num AND numero = v_ord.mesa_numero);

    UPDATE public.pos_ordenes
    SET canal_venta = 'SALON_MESA',
        mesa_numero = v_mesa_num,
        mesas_unidas = ARRAY[v_mesa_num],
        costo_domicilio = 0,
        estado_domicilio = NULL,
        updated_at = NOW()
    WHERE id = v_orden_id;

    UPDATE public.pos_mesas
    SET estado = 'OCUPADA',
        orden_activa_id = v_orden_id,
        mesero_actual = COALESCE(v_ord.mesero_nombre, v_cajero),
        abierta_at = COALESCE(v_ord.created_at, NOW()),
        updated_at = NOW()
    WHERE numero = v_mesa_num;

  ELSIF v_canal = 'DOMICILIO' THEN
    UPDATE public.pos_mesas
    SET estado = 'LIBRE', orden_activa_id = NULL, mesero_actual = NULL, abierta_at = NULL, updated_at = NOW()
    WHERE orden_activa_id = v_orden_id OR (v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero);

    UPDATE public.pos_ordenes
    SET canal_venta = 'DOMICILIO',
        mesa_numero = NULL,
        mesas_unidas = ARRAY[]::INT[],
        cliente_nombre = COALESCE(v_cli_nom, cliente_nombre),
        cliente_telefono = COALESCE(v_cli_tel, cliente_telefono),
        cliente_direccion = COALESCE(v_cli_dir, cliente_direccion),
        costo_domicilio = v_costo_dom,
        domiciliario_nombre = v_dom_nom,
        estado_domicilio = 'RECIBIDO',
        updated_at = NOW()
    WHERE id = v_orden_id;
  ELSE
    RAISE EXCEPTION 'Canal destino no soportado: %', v_canal;
  END IF;

  SELECT COALESCE(SUM(subtotal), 0)
  INTO v_sub
  FROM public.pos_orden_items
  WHERE orden_id = v_orden_id AND estado_comanda <> 'ANULADO';

  UPDATE public.pos_ordenes
  SET subtotal_bruto = ROUND(v_sub),
      gran_total = GREATEST(0, ROUND(v_sub - COALESCE(descuento, 0) + COALESCE(propina, 0) + COALESCE(costo_domicilio, 0))),
      updated_at = NOW()
  WHERE id = v_orden_id;

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_orden_id;
  SELECT COALESCE(jsonb_agg(to_jsonb(i.*) ORDER BY i.created_at ASC), '[]'::JSONB)
  INTO v_items_json
  FROM public.pos_orden_items i
  WHERE i.orden_id = v_orden_id;

  RETURN jsonb_build_object('orden', v_orden_json, 'items', v_items_json);
END;
$$;

-- 6. RPC ATÓMICO DE UNIÓN DE MESAS EN 1 ROUNDTRIP
CREATE OR REPLACE FUNCTION public.rpc_pos_unir_mesas(
  p_orden_origen_id UUID,
  p_orden_destino_id UUID,
  p_caja_nombre TEXT DEFAULT 'Caja 1',
  p_cajero_nombre TEXT DEFAULT 'Cajero',
  p_fecha DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fecha DATE := COALESCE(p_fecha, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_orig RECORD;
  v_dest RECORD;
  v_max_pago INT := 0;
  v_sub NUMERIC := 0;
  v_orden_json JSONB;
  v_items_json JSONB;
BEGIN
  IF p_orden_origen_id IS NULL OR p_orden_destino_id IS NULL OR p_orden_origen_id = p_orden_destino_id THEN
    RAISE EXCEPTION 'Debes seleccionar dos órdenes/mesas distintas para unir.';
  END IF;

  SELECT * INTO v_orig FROM public.pos_ordenes WHERE id = p_orden_origen_id FOR UPDATE;
  SELECT * INTO v_dest FROM public.pos_ordenes WHERE id = p_orden_destino_id FOR UPDATE;
  IF NOT FOUND OR v_orig.id IS NULL OR v_dest.id IS NULL THEN
    RAISE EXCEPTION 'Orden de origen o destino no encontrada.';
  END IF;
  IF v_orig.estado IN ('FACTURADA', 'ANULADA') OR v_dest.estado IN ('FACTURADA', 'ANULADA') THEN
    RAISE EXCEPTION 'Solo se pueden unir mesas con cuentas abiertas.';
  END IF;

  UPDATE public.pos_orden_items
  SET orden_id = p_orden_destino_id
  WHERE orden_id = p_orden_origen_id AND estado_comanda <> 'ANULADO';

  SELECT COALESCE(MAX(numero_pago), 0) INTO v_max_pago
  FROM public.pos_orden_pagos WHERE orden_id = p_orden_destino_id;

  WITH orig_pagos AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY numero_pago ASC) AS rn
    FROM public.pos_orden_pagos
    WHERE orden_id = p_orden_origen_id
  )
  UPDATE public.pos_orden_pagos p
  SET orden_id = p_orden_destino_id,
      numero_pago = v_max_pago + op.rn
  FROM orig_pagos op
  WHERE p.id = op.id;

  UPDATE public.pos_ordenes
  SET estado = 'ANULADA',
      cancelado_motivo = 'Unida con ' || COALESCE('Mesa ' || v_dest.mesa_numero::TEXT, v_dest.consecutivo) || ' (' || v_dest.consecutivo || ')',
      updated_at = NOW()
  WHERE id = p_orden_origen_id;

  IF v_orig.mesa_numero IS NOT NULL OR v_orig.canal_venta = 'SALON_MESA' THEN
    UPDATE public.pos_mesas
    SET estado = 'LIBRE', orden_activa_id = NULL, mesero_actual = NULL, abierta_at = NULL, updated_at = NOW()
    WHERE orden_activa_id = p_orden_origen_id
       OR (v_orig.mesa_numero IS NOT NULL AND numero = v_orig.mesa_numero);
  END IF;

  SELECT COALESCE(SUM(subtotal), 0) INTO v_sub
  FROM public.pos_orden_items
  WHERE orden_id = p_orden_destino_id AND estado_comanda <> 'ANULADO';

  UPDATE public.pos_ordenes
  SET subtotal_bruto = ROUND(v_sub),
      gran_total = GREATEST(0, ROUND(v_sub - COALESCE(descuento, 0) + COALESCE(propina, 0) + COALESCE(costo_domicilio, 0))),
      updated_at = NOW()
  WHERE id = p_orden_destino_id;

  INSERT INTO public.pos_auditoria_eventos (
    fecha, caja_nombre, usuario_cajero, tipo_alerta, nivel_riesgo,
    orden_consecutivo, mesa_numero, valor_afectado, descripcion
  ) VALUES (
    v_fecha, p_caja_nombre, p_cajero_nombre, 'UNION_MESAS', 'BAJO',
    v_dest.consecutivo, v_dest.mesa_numero, ROUND(v_sub),
    'Unión de ' || COALESCE('Mesa ' || v_orig.mesa_numero::TEXT, v_orig.consecutivo) || ' hacia ' || COALESCE('Mesa ' || v_dest.mesa_numero::TEXT, v_dest.consecutivo)
  );

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = p_orden_destino_id;
  SELECT COALESCE(jsonb_agg(to_jsonb(i.*) ORDER BY i.created_at ASC), '[]'::JSONB)
  INTO v_items_json
  FROM public.pos_orden_items i
  WHERE i.orden_id = p_orden_destino_id;

  RETURN jsonb_build_object('orden', v_orden_json, 'items', v_items_json);
END;
$$;

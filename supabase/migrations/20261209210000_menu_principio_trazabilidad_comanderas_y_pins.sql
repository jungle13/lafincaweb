-- Fase 1: Menú del Día ($7.000 proteínas + Porc principio + Sopas), Ullucos, Porc molida $7.000, PIN 1234 admins, trazabilidad Comanderas <-> Cajas y cola de impresión atómica

-- 1. Asegurar Porc molida a $7.000
UPDATE public.productos_venta
SET precio_total = 7000,
    precio_neto = 6481,
    impoconsumo = 519,
    activo = true,
    updated_at = NOW()
WHERE codigo = '79' OR LOWER(TRIM(nombre)) = 'porc molida';

-- 2. Reconfigurar paso_menu_dia de forma estricta
UPDATE public.productos_venta
SET paso_menu_dia = NULL,
    orden_menu_dia = 100;

UPDATE public.productos_venta
SET paso_menu_dia = 'PROTEINA',
    orden_menu_dia = 10
WHERE activo = true
  AND precio_total = 7000
  AND UPPER(COALESCE(categoria, '')) = 'ENTRADAS'
  AND LOWER(TRIM(nombre)) NOT LIKE '%francesa%'
  AND LOWER(TRIM(nombre)) NOT LIKE '%principio%';

UPDATE public.productos_venta
SET paso_menu_dia = 'PRINCIPIO',
    orden_menu_dia = 1
WHERE activo = true
  AND (codigo = '62' OR LOWER(TRIM(nombre)) = 'porc principio');

UPDATE public.productos_venta
SET paso_menu_dia = 'SOPA',
    orden_menu_dia = 10
WHERE activo = true
  AND (
    codigo IN ('61', '116')
    OR LOWER(nombre) LIKE '%sopa%'
    OR LOWER(nombre) LIKE '%sancocho%'
  )
  AND LOWER(nombre) NOT LIKE '%cazuela%';

-- 3. Restaurar opciones amarillas de principio incluyendo Ullucos
UPDATE public.empresa_config
SET opciones_principio_menu = '["Frijoles","Ullucos","Spaguetti","Lentejas","Garbanzos","Arvejas","Tallarin de carne","Maduro con queso","Maduro asado","Papa salada","Verdura fria","Verdura caliente","Papas a la francesa","Brócoli al vapor"]'::jsonb,
    updated_at = NOW()
WHERE id = 1;

-- 4. Unificar clave/PIN de 4 dígitos (1234) para Eliana, Jackeline y Arturo
UPDATE public.libro_caja_usuarios
SET password_pin = '1234',
    pos_pin = '1234',
    password_sistema = '1234',
    activo = true
WHERE LOWER(TRIM(username)) IN ('eliana', 'jackeline', 'arturo');

-- 5. Trazabilidad de comandera de origen en pos_ordenes (inmutable al facturar en caja)
ALTER TABLE public.pos_ordenes
  ADD COLUMN IF NOT EXISTS comandera_origen_id UUID REFERENCES public.pos_cajas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS comandera_origen_nombre TEXT,
  ADD COLUMN IF NOT EXISTS creado_por_usuario TEXT;

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_fecha_comandera
  ON public.pos_ordenes (fecha, comandera_origen_nombre);

-- 6. Actualizar rpc_abrir_o_agregar_orden para registrar comandera_origen_id / comandera_origen_nombre y creado_por_usuario
CREATE OR REPLACE FUNCTION public.rpc_abrir_o_agregar_orden(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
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
  v_rol_terminal TEXT := UPPER(COALESCE(NULLIF(p_payload->>'rol_terminal', ''), ''));
  v_canal TEXT := COALESCE(NULLIF(p_payload->>'canal_venta', ''), 'SALON_MESA');
  v_mesa_num INT := NULLIF(p_payload->>'mesa_numero', '')::INT;
  v_cliente_nombre TEXT := NULLIF(p_payload->>'cliente_nombre', '');
  v_cliente_tel TEXT := NULLIF(p_payload->>'cliente_telefono', '');
  v_cliente_dir TEXT := NULLIF(p_payload->>'cliente_direccion', '');
  v_dom_nombre TEXT := NULLIF(p_payload->>'domiciliario_nombre', '');
  v_costo_dom NUMERIC := COALESCE((p_payload->>'costo_domicilio')::NUMERIC, 0);
  v_obs TEXT := NULLIF(p_payload->>'observaciones', '');
  v_autorizado_por TEXT := NULLIF(p_payload->>'autorizado_por', '');
  v_tipo_terminal TEXT;
  v_comandera_id UUID := NULL;
  v_comandera_nombre TEXT := NULL;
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
    SELECT id, tipo_terminal INTO v_caja_id, v_tipo_terminal
    FROM public.pos_cajas
    WHERE LOWER(TRIM(nombre)) = LOWER(TRIM(v_caja_nombre))
    LIMIT 1;
  ELSE
    SELECT tipo_terminal INTO v_tipo_terminal
    FROM public.pos_cajas
    WHERE id = v_caja_id
    LIMIT 1;
  END IF;

  IF v_rol_terminal = 'COMANDERO' OR COALESCE(v_tipo_terminal, '') = 'COMANDERO_SALON' THEN
    v_comandera_id := v_caja_id;
    v_comandera_nombre := v_caja_nombre;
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
      IF v_comandera_nombre IS NOT NULL AND COALESCE(BTRIM(v_ord_row.comandera_origen_nombre), '') = '' THEN
        UPDATE public.pos_ordenes
        SET comandera_origen_id = COALESCE(comandera_origen_id, v_comandera_id),
            comandera_origen_nombre = v_comandera_nombre
        WHERE id = v_orden_id;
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
      comandera_origen_id, comandera_origen_nombre, creado_por_usuario,
      cajero_nombre, mesero_nombre, canal_venta, mesa_numero,
      cliente_nombre, cliente_telefono, cliente_direccion, domiciliario_nombre,
      costo_domicilio, estado_domicilio, observaciones, estado
    )
    VALUES (
      v_orden_id, v_consecutivo, v_fecha, v_periodo_id, v_caja_nombre, v_caja_id, v_sesion_id,
      v_comandera_id, v_comandera_nombre, COALESCE(v_mesero, v_cajero),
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
      tarifa_impuesto, impuesto_valor, notas_comanda, componentes_compuesto, estado_comanda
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
      x.componentes_compuesto,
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
      notas_comanda TEXT,
      componentes_compuesto JSONB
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

-- 7. Cola de impresión atómica y deduplicada por job_key
ALTER TABLE public.pos_cola_impresion
  ADD COLUMN IF NOT EXISTS job_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_cola_impresion_job_key
  ON public.pos_cola_impresion (job_key)
  WHERE job_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.rpc_reclamar_impresiones_pendientes(p_limit INT DEFAULT 20)
RETURNS SETOF public.pos_cola_impresion
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH picked AS (
    SELECT id
    FROM public.pos_cola_impresion
    WHERE estado = 'PENDIENTE'
    ORDER BY created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 50))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.pos_cola_impresion c
  SET estado = 'PROCESANDO'
  FROM picked
  WHERE c.id = picked.id
  RETURNING c.*;
END;
$$;

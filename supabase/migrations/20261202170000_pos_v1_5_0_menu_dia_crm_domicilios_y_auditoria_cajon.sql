-- ============================================================================
-- ELIANA POS v1.5.0: Menú del Día en BD, Categoría ENTRADAS,
-- Clientes Domicilios (CRM), Consecutivo de Cajón y Devoluciones en Efectivo
-- ============================================================================

-- 1. Columnas configurables para Menú del Día en productos_venta
ALTER TABLE public.productos_venta
  ADD COLUMN IF NOT EXISTS paso_menu_dia TEXT CHECK (paso_menu_dia IN ('PROTEINA', 'PRINCIPIO', 'SOPA')),
  ADD COLUMN IF NOT EXISTS orden_menu_dia INTEGER NOT NULL DEFAULT 100;

-- Limpiar cualquier valor previo antes de sembrar configuración inicial limpia
UPDATE public.productos_venta
SET paso_menu_dia = NULL,
    orden_menu_dia = 100
WHERE paso_menu_dia IS NOT NULL;

-- 1A. PRINCIPIO: Porc principio (#1 por defecto) y porciones de acompañamiento/principio
UPDATE public.productos_venta
SET paso_menu_dia = 'PRINCIPIO',
    orden_menu_dia = 1
WHERE codigo = '62' OR LOWER(TRIM(nombre)) = 'porc principio';

UPDATE public.productos_venta
SET paso_menu_dia = 'PRINCIPIO',
    orden_menu_dia = 20
WHERE paso_menu_dia IS NULL
  AND activo = true
  AND codigo IN ('86', '85', '99', '63', '81', '65', '64');

-- 1B. SOPA: Únicamente Sopa sola (#1) y Sancocho dom (#2). Cero cazuelas.
UPDATE public.productos_venta
SET paso_menu_dia = 'SOPA',
    orden_menu_dia = CASE
      WHEN codigo = '61' OR LOWER(TRIM(nombre)) = 'sopa sola' THEN 1
      ELSE 2
    END
WHERE activo = true
  AND (codigo IN ('61', '116') OR LOWER(TRIM(nombre)) IN ('sopa sola', 'sancocho dom'));

-- 1C. PROTEINA: Porciones proteicas y ejecutivos
UPDATE public.productos_venta
SET paso_menu_dia = 'PROTEINA',
    orden_menu_dia = 20
WHERE paso_menu_dia IS NULL
  AND activo = true
  AND (
    codigo IN (
      '13', '26', '256', '111', '168', '240', '156', '162', '80', '138',
      '163', '169', '114', '91', '211', '100', '157', '79', '82', '267',
      '78', '84', '170', '137'
    )
    OR LOWER(TRIM(nombre)) IN (
      'cerdo ejecutivo', 'filete ejecutivo', 'tamal ejecutivo', 'por chicha jr',
      'por cost cerdo', 'por pez frito', 'por.pescado', 'porc albondiga',
      'porc cerdo peque', 'porc chuleta pescado ud', 'porc chuleta pollo',
      'porc cost res', 'porc desmechada', 'porc gallina peque', 'porc gulash carne',
      'porc lengua gran', 'porc lengua peque', 'porc molida', 'porc morrillo peque',
      'porc pezuña res', 'porc res', 'porc sobre peque', 'porc.higado', 'porcion pollo'
    )
  );

-- 2. Renombrar categoría ACOMPAÑAMIENTOS -> ENTRADAS en pos_categorias y productos_venta
UPDATE public.pos_categorias
SET nombre = 'ENTRADAS'
WHERE UPPER(TRIM(nombre)) = 'ACOMPAÑAMIENTOS';

UPDATE public.productos_venta
SET categoria = 'ENTRADAS',
    updated_at = NOW()
WHERE UPPER(TRIM(categoria)) = 'ACOMPAÑAMIENTOS';

-- 3. Clientes de Domicilio unificados por Celular en pos_clientes (para POS + CRM)
ALTER TABLE public.pos_clientes
  ADD COLUMN IF NOT EXISTS telefono_normalizado TEXT,
  ADD COLUMN IF NOT EXISTS etiqueta TEXT NOT NULL DEFAULT 'DOMICILIO',
  ADD COLUMN IF NOT EXISTS total_pedidos INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_comprado NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ultima_compra_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

UPDATE public.pos_clientes
SET telefono_normalizado = NULLIF(regexp_replace(COALESCE(telefono, ''), '\D', '', 'g'), '')
WHERE telefono_normalizado IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_clientes_telefono_norm_unique
  ON public.pos_clientes (telefono_normalizado)
  WHERE telefono_normalizado IS NOT NULL AND length(telefono_normalizado) >= 7;

CREATE OR REPLACE FUNCTION public.rpc_upsert_cliente_domicilio(
  p_telefono TEXT,
  p_nombre TEXT,
  p_direccion TEXT,
  p_incrementar_pedido BOOLEAN DEFAULT TRUE
)
RETURNS public.pos_clientes
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_tel_clean TEXT := TRIM(COALESCE(p_telefono, ''));
  v_tel_norm TEXT := NULLIF(regexp_replace(v_tel_clean, '\D', '', 'g'), '');
  v_nom_clean TEXT := TRIM(COALESCE(p_nombre, ''));
  v_dir_clean TEXT := TRIM(COALESCE(p_direccion, ''));
  v_row public.pos_clientes;
BEGIN
  IF v_tel_norm IS NULL OR length(v_tel_norm) < 7 THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.pos_clientes
  WHERE telefono_normalizado = v_tel_norm
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.pos_clientes
    SET nombre = CASE WHEN v_nom_clean <> '' THEN v_nom_clean ELSE nombre END,
        telefono = CASE WHEN v_tel_clean <> '' THEN v_tel_clean ELSE telefono END,
        direccion = CASE WHEN v_dir_clean <> '' THEN v_dir_clean ELSE direccion END,
        etiqueta = 'DOMICILIO',
        activo = true,
        total_pedidos = total_pedidos + CASE WHEN p_incrementar_pedido THEN 1 ELSE 0 END,
        ultima_compra_at = CASE WHEN p_incrementar_pedido THEN NOW() ELSE ultima_compra_at END,
        updated_at = NOW()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  ELSE
    INSERT INTO public.pos_clientes (
      nombre,
      telefono,
      telefono_normalizado,
      direccion,
      etiqueta,
      activo,
      total_pedidos,
      ultima_compra_at,
      updated_at
    )
    VALUES (
      COALESCE(NULLIF(v_nom_clean, ''), 'Cliente Domicilio ' || v_tel_clean),
      v_tel_clean,
      v_tel_norm,
      v_dir_clean,
      'DOMICILIO',
      true,
      CASE WHEN p_incrementar_pedido THEN 1 ELSE 0 END,
      CASE WHEN p_incrementar_pedido THEN NOW() ELSE NULL END,
      NOW()
    )
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;
END;
$$;

-- 4. Consecutivo único para Apertura Manual de Cajón (AC-YYMMDD-XXXX)
CREATE SEQUENCE IF NOT EXISTS public.pos_apertura_cajon_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE public.pos_auditoria_eventos
  ADD COLUMN IF NOT EXISTS documento_consecutivo TEXT;

CREATE OR REPLACE FUNCTION public.rpc_siguiente_apertura_cajon()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_fecha DATE := (NOW() AT TIME ZONE 'America/Bogota')::DATE;
BEGIN
  RETURN 'AC-' || to_char(v_fecha, 'YYMMDD') || '-' || lpad(nextval('public.pos_apertura_cajon_seq')::TEXT, 4, '0');
END;
$$;

-- 5. Devoluciones estrictamente en EFECTIVO con soporte para valor_devuelto_manual editable
CREATE OR REPLACE FUNCTION public.rpc_devolver_item_o_ticket(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_orden_id UUID := (p_payload->>'orden_id')::UUID;
  v_item_id UUID := NULLIF(p_payload->>'item_id', '')::UUID;
  v_es_completa BOOLEAN := COALESCE((p_payload->>'es_ticket_completo')::BOOLEAN, false);
  v_cant_req NUMERIC := GREATEST(0.01, COALESCE((p_payload->>'cantidad_devuelta')::NUMERIC, 1));
  v_val_manual NUMERIC := NULLIF(p_payload->>'valor_devuelto_manual', '')::NUMERIC;
  v_metodo TEXT := 'EFECTIVO';
  v_motivo TEXT := COALESCE(NULLIF(p_payload->>'motivo', ''), 'Devolución en caja');
  v_fecha DATE := COALESCE(NULLIF(p_payload->>'fecha', '')::DATE, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_periodo_id TEXT := 'per-' || to_char(v_fecha, 'YYYY-MM');
  v_caja_nombre TEXT := COALESCE(NULLIF(p_payload->>'caja_nombre', ''), 'CAJA PRINCIPAL');
  v_caja_id UUID := NULLIF(p_payload->>'caja_id', '')::UUID;
  v_sesion_id UUID := NULLIF(p_payload->>'sesion_caja_id', '')::UUID;
  v_cajero TEXT := COALESCE(NULLIF(p_payload->>'cajero_nombre', ''), 'Cajero');
  v_ord RECORD;
  v_it RECORD;
  v_ya_dev NUMERIC := 0;
  v_cant_dev NUMERIC := 0;
  v_val_dev NUMERIC := 0;
  v_imp_dev NUMERIC := 0;
  v_total_dev NUMERIC := 0;
  v_total_imp_dev NUMERIC := 0;
  v_dev_row JSONB;
  v_last_dev_id UUID;
  v_diff NUMERIC := 0;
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

  FOR v_it IN
    SELECT * FROM public.pos_orden_items
    WHERE orden_id = v_orden_id
      AND estado_comanda <> 'ANULADO'
      AND (v_es_completa OR id = v_item_id)
  LOOP
    SELECT COALESCE(SUM(cantidad_devuelta), 0) INTO v_ya_dev
    FROM public.pos_devoluciones
    WHERE orden_id = v_orden_id AND item_id = v_it.id;

    v_cant_dev := CASE WHEN v_es_completa THEN GREATEST(0, v_it.cantidad - v_ya_dev) ELSE v_cant_req END;
    IF v_cant_dev <= 0 OR (v_ya_dev + v_cant_dev) > v_it.cantidad THEN
      IF NOT v_es_completa THEN
        RAISE EXCEPTION 'El producto % ya fue devuelto o excede la cantidad facturada.', v_it.nombre_producto;
      END IF;
      CONTINUE;
    END IF;

    IF NOT v_es_completa AND v_val_manual IS NOT NULL AND v_val_manual >= 0 THEN
      v_val_dev := ROUND(v_val_manual);
    ELSE
      v_val_dev := ROUND(v_cant_dev * v_it.precio_unitario);
    END IF;

    v_imp_dev := CASE WHEN v_it.cantidad > 0 THEN ROUND(v_it.impuesto_valor * (v_cant_dev / v_it.cantidad)) ELSE 0 END;
    v_total_dev := v_total_dev + v_val_dev;
    v_total_imp_dev := v_total_imp_dev + v_imp_dev;

    INSERT INTO public.pos_devoluciones (
      fecha, orden_id, orden_consecutivo, item_id, nombre_producto,
      cantidad_devuelta, valor_devuelto, metodo_reembolso, motivo,
      caja_nombre, caja_id, sesion_caja_id, cajero_nombre
    ) VALUES (
      v_fecha, v_orden_id, v_ord.consecutivo, v_it.id, v_it.nombre_producto,
      v_cant_dev, v_val_dev, v_metodo, v_motivo,
      v_caja_nombre, v_caja_id, v_sesion_id, v_cajero
    ) RETURNING id, to_jsonb(pos_devoluciones.*) INTO v_last_dev_id, v_dev_row;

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
        'Devolución ' || v_ord.consecutivo, v_cajero
      FROM upd;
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

  IF v_total_dev <= 0 AND (v_val_manual IS NULL OR v_val_manual <= 0) THEN
    RAISE EXCEPTION 'No hay unidades pendientes por devolver en esta factura.';
  END IF;

  -- Si es devolución de ticket completo con valor manual ajustado, ajustar diferencia en el último registro
  IF v_es_completa AND v_val_manual IS NOT NULL AND v_val_manual >= 0 AND v_last_dev_id IS NOT NULL THEN
    v_diff := ROUND(v_val_manual) - v_total_dev;
    IF v_diff <> 0 THEN
      UPDATE public.pos_devoluciones
      SET valor_devuelto = GREATEST(0, valor_devuelto + v_diff)
      WHERE id = v_last_dev_id
      RETURNING to_jsonb(pos_devoluciones.*) INTO v_dev_row;
      v_total_dev := ROUND(v_val_manual);
    END IF;
  END IF;

  IF v_es_completa THEN
    UPDATE public.pos_ordenes SET estado = 'DEVUELTA', updated_at = NOW() WHERE id = v_orden_id;
  END IF;

  UPDATE public.ventas_diarias
  SET venta_neta = GREATEST(0, COALESCE(venta_neta, 0) - GREATEST(0, v_total_dev - v_total_imp_dev)),
      impuesto = GREATEST(0, COALESCE(impuesto, 0) - v_total_imp_dev),
      gran_total = GREATEST(0, COALESCE(gran_total, 0) - v_total_dev)
  WHERE periodo_id = v_periodo_id AND fecha = v_fecha;

  RETURN jsonb_build_object('totalDevuelto', v_total_dev, 'devolucion', v_dev_row);
END;
$function$;

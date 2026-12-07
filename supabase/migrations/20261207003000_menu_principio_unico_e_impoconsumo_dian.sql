-- ============================================================================
-- ELIANA SUITE: Limpieza de Paso 2 Principio (solo Porc principio),
-- Clasificación DIAN Impoconsumo 8% vs 0% Excluidos Art. 512-9 E.T.,
-- y trazabilidad de tarifa_impuesto en rpc_tomar_pedido_crm_en_caja
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. DEJAR ÚNICAMENTE 'Porc principio' EN PASO 2 (PRINCIPIO) DEL MENÚ DEL DÍA
-- ----------------------------------------------------------------------------
UPDATE public.productos_venta
SET paso_menu_dia = NULL,
    updated_at = NOW()
WHERE paso_menu_dia = 'PRINCIPIO'
  AND NOT (nombre ILIKE '%porc%principio%' OR codigo = '62');

UPDATE public.productos_venta
SET paso_menu_dia = 'PRINCIPIO',
    orden_menu_dia = 1,
    updated_at = NOW()
WHERE nombre ILIKE '%porc%principio%' OR codigo = '62';

-- ----------------------------------------------------------------------------
-- 2. CLASIFICACIÓN DIAN: 8% IMPOCONSUMO VS 0% EXCLUIDOS ART. 512-9 E.T.
-- ----------------------------------------------------------------------------
-- Alimentos excluidos sin preparación adicional vendidos solos (0% Impoconsumo)
UPDATE public.productos_venta
SET tarifa_impoconsumo = 0,
    tarifa_iva = 0,
    impoconsumo = 0,
    precio_neto = COALESCE(precio_total, 0),
    updated_at = NOW()
WHERE (
    (nombre ILIKE '%agua%' AND nombre NOT ILIKE '%jugo%' AND nombre NOT ILIKE '%panela%' AND nombre NOT ILIKE '%limon%')
    OR nombre ILIKE '%banano%'
    OR nombre ILIKE '%aguacate entero%'
  );

-- Platos preparados, sopas, carnes, bebidas acompañantes, adicionales y empaques (8% Impoconsumo incluido en precio_total)
UPDATE public.productos_venta
SET tarifa_impoconsumo = 8,
    tarifa_iva = 0,
    precio_neto = ROUND(COALESCE(precio_total, 0) / 1.08),
    impoconsumo = GREATEST(0, COALESCE(precio_total, 0) - ROUND(COALESCE(precio_total, 0) / 1.08)),
    updated_at = NOW()
WHERE NOT (
    (nombre ILIKE '%agua%' AND nombre NOT ILIKE '%jugo%' AND nombre NOT ILIKE '%panela%' AND nombre NOT ILIKE '%limon%')
    OR nombre ILIKE '%banano%'
    OR nombre ILIKE '%aguacate entero%'
  );

-- ----------------------------------------------------------------------------
-- 3. ACTUALIZAR rpc_tomar_pedido_crm_en_caja PARA GUARDAR tarifa_impuesto E impuesto_valor
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_tomar_pedido_crm_en_caja(
  p_pedido_id UUID,
  p_caja_id UUID DEFAULT NULL,
  p_caja_nombre TEXT DEFAULT 'CAJA PRINCIPAL',
  p_cajero_nombre TEXT DEFAULT 'Cajero',
  p_sesion_caja_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ped RECORD;
  v_ord RECORD;
  v_fecha DATE := (NOW() AT TIME ZONE 'America/Bogota')::DATE;
  v_orden_id UUID;
  v_consecutivo TEXT;
  v_canal TEXT;
  v_item RECORD;
  v_tarifa NUMERIC;
  v_imp_val NUMERIC;
  v_orden_json JSONB;
  v_items_json JSONB;
BEGIN
  SELECT * INTO v_ped FROM public.crm_pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido CRM no encontrado.';
  END IF;

  IF v_ped.estado_operativo IN ('COBRADO', 'ANULADO') THEN
    RAISE EXCEPTION 'El pedido % ya está en estado %.', v_ped.codigo_pedido, v_ped.estado_operativo;
  END IF;

  IF v_ped.pos_orden_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.pos_ordenes WHERE id = v_ped.pos_orden_id FOR UPDATE;
    IF FOUND AND v_ord.estado IN ('ABIERTA', 'PRECUENTA') THEN
      IF v_ord.caja_nombre IS NOT NULL
         AND LOWER(TRIM(v_ord.caja_nombre)) <> LOWER(TRIM(COALESCE(p_caja_nombre, '')))
         AND v_ord.bloqueada_cobro_hasta IS NOT NULL
         AND v_ord.bloqueada_cobro_hasta > NOW() THEN
        RAISE EXCEPTION 'CONFLICT_LOCK: Este pedido está siendo atendido en % por %.',
          COALESCE(v_ped.caja_asignada_nombre, v_ord.caja_nombre),
          COALESCE(v_ped.cajero_asignado_nombre, v_ord.cajero_nombre);
      END IF;

      UPDATE public.crm_pedidos
      SET caja_asignada_id = COALESCE(p_caja_id, caja_asignada_id),
          caja_asignada_nombre = p_caja_nombre,
          cajero_asignado_nombre = p_cajero_nombre,
          notificado_pos_visto = true,
          updated_at = NOW()
      WHERE id = p_pedido_id;

      SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_ord.id;
      SELECT COALESCE(jsonb_agg(to_jsonb(i.*)), '[]'::JSONB) INTO v_items_json
      FROM public.pos_orden_items i WHERE i.orden_id = v_ord.id;

      RETURN jsonb_build_object('orden', v_orden_json, 'items', v_items_json, 'reopened', true);
    END IF;
  END IF;

  v_orden_id := gen_random_uuid();
  v_consecutivo := 'CRM-' || REPLACE(v_ped.codigo_pedido, 'PED-', '');
  v_canal := CASE
    WHEN v_ped.modalidad_sugerida = 'DOMICILIO' THEN 'DOMICILIO'
    WHEN v_ped.modalidad_sugerida = 'SALON_MESA' THEN 'SALON_MESA'
    ELSE 'MOSTRADOR_LLEVAR'
  END;

  INSERT INTO public.pos_ordenes (
    id, consecutivo, fecha, periodo_id, caja_nombre, caja_id, sesion_caja_id,
    cajero_nombre, canal_venta, cliente_nombre, cliente_telefono, cliente_direccion,
    subtotal_bruto, impoconsumo, gran_total, estado, estado_domicilio,
    observaciones, origen_pedido, crm_pedido_id, crm_usuario_nombre, fecha_entrega_programada
  ) VALUES (
    v_orden_id, v_consecutivo, v_fecha, 'per-' || to_char(v_fecha, 'YYYY-MM'),
    p_caja_nombre, p_caja_id, p_sesion_caja_id,
    p_cajero_nombre, v_canal, v_ped.cliente_nombre, v_ped.cliente_telefono, v_ped.cliente_direccion,
    v_ped.subtotal, v_ped.impuesto, v_ped.gran_total, 'ABIERTA',
    CASE WHEN v_canal = 'DOMICILIO' THEN 'RECIBIDO' ELSE NULL END,
    v_ped.anotaciones_pedido, 'CRM', p_pedido_id, v_ped.creado_por_nombre, v_ped.fecha_entrega
  );

  FOR v_item IN SELECT * FROM public.crm_pedido_items WHERE pedido_id = p_pedido_id LOOP
    SELECT COALESCE(pv.tarifa_impoconsumo, 8) INTO v_tarifa
    FROM public.productos_venta pv WHERE pv.id = v_item.producto_id;
    v_tarifa := COALESCE(v_tarifa, 8);
    v_imp_val := CASE
      WHEN v_tarifa > 0 THEN GREATEST(0, COALESCE(v_item.subtotal, 0) - ROUND(COALESCE(v_item.subtotal, 0) / (1 + v_tarifa / 100.0)))
      ELSE 0
    END;

    INSERT INTO public.pos_orden_items (
      id, orden_id, producto_id, codigo_producto, nombre_producto, categoria,
      estacion_comanda, unidad, cantidad, precio_unitario, subtotal,
      tarifa_impuesto, impuesto_valor,
      estado_comanda, notas_comanda, componentes_compuesto
    ) VALUES (
      gen_random_uuid(),
      v_orden_id,
      v_item.producto_id,
      v_item.codigo_producto,
      v_item.nombre_producto,
      COALESCE(v_item.categoria, 'GENERAL'),
      CASE
        WHEN LOWER(COALESCE(v_item.categoria, '') || ' ' || COALESCE(v_item.nombre_producto, '')) ~ '(bebida|cerveza|gaseosa|jugo|licor|agua|limonada|cafe|tinto)' THEN 'BEBIDAS_BAR'
        WHEN LOWER(COALESCE(v_item.categoria, '') || ' ' || COALESCE(v_item.nombre_producto, '')) ~ '(postre|entrada|choclo)' THEN 'POSTRES_ENTRADAS'
        ELSE 'COCINA_PARRILLA'
      END,
      COALESCE(v_item.unidad, 'Und'),
      v_item.cantidad,
      v_item.precio_unitario,
      v_item.subtotal,
      v_tarifa,
      v_imp_val,
      'PENDIENTE',
      NULLIF(BTRIM(COALESCE(v_item.notas_item, '')), ''),
      COALESCE(v_item.detalle_compuesto, '[]'::jsonb)
    );
  END LOOP;

  UPDATE public.crm_pedidos
  SET estado_operativo = 'TOMADO_EN_CAJA',
      pos_orden_id = v_orden_id,
      caja_asignada_id = p_caja_id,
      caja_asignada_nombre = p_caja_nombre,
      cajero_asignado_nombre = p_cajero_nombre,
      tomado_en_caja_at = NOW(),
      notificado_pos_visto = true,
      updated_at = NOW()
  WHERE id = p_pedido_id;

  INSERT INTO public.crm_bitacora_seguimiento (
    cliente_id, tipo_evento, nota, usuario_nombre, pedido_id
  ) VALUES (
    v_ped.cliente_id, 'ACTUALIZACION_POS',
    'Pedido ' || v_ped.codigo_pedido || ' tomado en ' || p_caja_nombre || ' por ' || p_cajero_nombre || ' (Ticket ' || v_consecutivo || ').',
    p_cajero_nombre, p_pedido_id
  );

  SELECT to_jsonb(o.*) INTO v_orden_json FROM public.pos_ordenes o WHERE o.id = v_orden_id;
  SELECT COALESCE(jsonb_agg(to_jsonb(i.*)), '[]'::JSONB) INTO v_items_json
  FROM public.pos_orden_items i WHERE i.orden_id = v_orden_id;

  RETURN jsonb_build_object('orden', v_orden_json, 'items', v_items_json, 'reopened', false);
END;
$$;

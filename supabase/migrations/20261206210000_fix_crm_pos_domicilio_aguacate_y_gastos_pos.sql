-- ============================================================================
-- ELIANA SUITE: Fix CRM->POS (domicilio + columnas reales pos_orden_items),
-- reubicación de Aguacate a ENTRADAS y depuración estricta de F8 Gastos POS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. FIX rpc_tomar_pedido_crm_en_caja (estado_domicilio + columnas reales)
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

  -- Si ya existe un ticket POS asociado, validar lock entre cajas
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

  -- Crear nueva orden POS en estado ABIERTA (ítems en PENDIENTE sin comandar)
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
    INSERT INTO public.pos_orden_items (
      id, orden_id, producto_id, codigo_producto, nombre_producto, categoria,
      estacion_comanda, unidad, cantidad, precio_unitario, subtotal,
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

-- ----------------------------------------------------------------------------
-- 2. REUBICAR AGUACATE ENTERO Y AGUACATE PORC A ENTRADAS
-- ----------------------------------------------------------------------------
UPDATE public.productos_venta
SET categoria = 'ENTRADAS',
    subcategoria = 'ACOMPAÑAMIENTOS',
    paso_menu_dia = NULL,
    updated_at = NOW()
WHERE nombre ILIKE '%aguacate%';

-- ----------------------------------------------------------------------------
-- 3. DEPURACIÓN ESTRICTA DE F8 GASTO OPERATIVO (EXACTAMENTE 6 SUBCATEGORÍAS)
-- ----------------------------------------------------------------------------
UPDATE public.subcategorias
SET visible_en_pos = false,
    grupo_pos = NULL
WHERE grupo_pos = 'GASTOS'
   OR categoria_principal_id IN (
     SELECT id FROM public.categorias_principales
     WHERE codigo_slug IN ('GASTO_OP_CAJA', 'GASTO_ADM_CAJA', 'GASTO_OP_FACTURA', 'GASTO_FIJO_REST', 'GASTO_ADM_FACTURA')
   );

UPDATE public.categorias_principales
SET visible_en_pos = false,
    grupo_pos = NULL,
    updated_at = NOW()
WHERE codigo_slug = 'GASTO_ADM_CAJA';

DO $$
DECLARE
  v_cat_id UUID;
BEGIN
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (
      categoria_principal_id, nombre, nombre_normalizado, activa, visible_en_pos, grupo_pos, orden_visual
    ) VALUES
      (v_cat_id, 'Gastos Servicios Públicos', 'gastos servicios publicos', true, true, 'GASTOS', 10),
      (v_cat_id, 'Gastos Telefonía', 'gastos telefonia', true, true, 'GASTOS', 20),
      (v_cat_id, 'Gastos Limpieza y Aseo', 'gastos limpieza y aseo', true, true, 'GASTOS', 30),
      (v_cat_id, 'Gastos Transporte', 'gastos transporte', true, true, 'GASTOS', 40),
      (v_cat_id, 'Gastos Mantenimiento', 'gastos mantenimiento', true, true, 'GASTOS', 50),
      (v_cat_id, 'Gastos Generales', 'gastos generales', true, true, 'GASTOS', 60)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET nombre = EXCLUDED.nombre,
        activa = true,
        visible_en_pos = true,
        grupo_pos = 'GASTOS',
        orden_visual = EXCLUDED.orden_visual,
        updated_at = NOW();
  END IF;
END $$;

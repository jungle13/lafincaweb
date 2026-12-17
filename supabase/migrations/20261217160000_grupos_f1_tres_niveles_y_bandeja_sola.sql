-- WP-01: Arquitectura de 3 Niveles (productos_venta -> pos_producto_grupos -> pos_producto_grupo_opciones),
-- Seed idempotente de MENÚ DEL DÍA y BANDEJA SOLA, y actualización de RPCs POS.

-- ============================================================================
-- 1. Evolución de esquema (Nivel 1, Nivel 2 y Nivel 3)
-- ============================================================================

ALTER TABLE public.productos_venta
  ADD COLUMN IF NOT EXISTS modo_precio TEXT NOT NULL DEFAULT 'PRECIO_PLATO_BASE',
  ADD COLUMN IF NOT EXISTS es_grupo_menu_dia BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_productos_venta_modo_precio'
      AND conrelid = 'public.productos_venta'::regclass
  ) THEN
    ALTER TABLE public.productos_venta
      ADD CONSTRAINT chk_productos_venta_modo_precio
      CHECK (modo_precio IN ('PRECIO_PLATO_BASE', 'PRECIO_OPCION_PRINCIPAL'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_productos_venta_unico_menu_dia
  ON public.productos_venta ((es_grupo_menu_dia))
  WHERE es_grupo_menu_dia = true AND activo = true;

ALTER TABLE public.pos_producto_grupos
  ADD COLUMN IF NOT EXISTS es_paso_precio_principal BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS slug_paso TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_pos_producto_grupos_prod
  ON public.pos_producto_grupos (producto_id, orden);

ALTER TABLE public.pos_producto_grupo_opciones
  ADD COLUMN IF NOT EXISTS codigo_rapido TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_pos_producto_grupo_opciones_precio_adicional'
      AND conrelid = 'public.pos_producto_grupo_opciones'::regclass
  ) THEN
    ALTER TABLE public.pos_producto_grupo_opciones
      ADD CONSTRAINT chk_pos_producto_grupo_opciones_precio_adicional
      CHECK (precio_adicional >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pos_producto_grupo_opciones_grupo
  ON public.pos_producto_grupo_opciones (grupo_id, orden);

-- ============================================================================
-- 2. Migración idempotente de MENÚ DEL DÍA (Contenedor 3 Niveles)
-- ============================================================================

DO $$
DECLARE
  v_menu_id UUID;
  v_grp_proteina_id UUID;
  v_grp_principio_id UUID;
  v_grp_sopa_id UUID;
  v_grp_llevar_id UUID;
  v_principios JSONB;
  v_sopas JSONB;
  v_elem JSONB;
  v_idx INT;
  v_recargo NUMERIC;
  v_ref_id UUID;
  v_nombre TEXT;
BEGIN
  SELECT id INTO v_menu_id
  FROM public.productos_venta
  WHERE es_grupo_menu_dia = true OR UPPER(TRIM(codigo)) = 'MENU-DIA'
  ORDER BY es_grupo_menu_dia DESC, created_at ASC
  LIMIT 1;

  IF v_menu_id IS NULL THEN
    INSERT INTO public.productos_venta (
      codigo, nombre, categoria, subcategoria, unidad,
      precio_neto, tarifa_impoconsumo, impoconsumo, tarifa_iva, iva, precio_total,
      activo, es_compuesto, es_grupo_menu_dia, modo_precio, requiere_comanda
    ) VALUES (
      'MENU-DIA', 'MENÚ DEL DÍA', 'PLATOS', 'EJECUTIVOS', 'ud',
      18519, 8.00, 1481, 0.00, 0, 20000,
      true, true, true, 'PRECIO_OPCION_PRINCIPAL', true
    )
    RETURNING id INTO v_menu_id;
  ELSE
    UPDATE public.productos_venta
    SET codigo = 'MENU-DIA',
        nombre = 'MENÚ DEL DÍA',
        es_compuesto = true,
        es_grupo_menu_dia = true,
        modo_precio = 'PRECIO_OPCION_PRINCIPAL',
        precio_total = 20000,
        tarifa_impoconsumo = 8.00,
        requiere_comanda = true,
        activo = true,
        updated_at = NOW()
    WHERE id = v_menu_id;
  END IF;

  -- Grupo 1: PROTEÍNA
  SELECT id INTO v_grp_proteina_id
  FROM public.pos_producto_grupos
  WHERE producto_id = v_menu_id AND UPPER(TRIM(nombre)) IN ('PROTEÍNA', 'PROTEINA')
  LIMIT 1;

  IF v_grp_proteina_id IS NULL THEN
    INSERT INTO public.pos_producto_grupos (
      producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones,
      es_paso_precio_principal, slug_paso
    ) VALUES (
      v_menu_id, 'PROTEÍNA', 1, true, 1, 1, true, 'PROTEINA'
    )
    RETURNING id INTO v_grp_proteina_id;
  ELSE
    UPDATE public.pos_producto_grupos
    SET orden = 1, obligatorio = true, min_selecciones = 1, max_selecciones = 1,
        es_paso_precio_principal = true, slug_paso = 'PROTEINA'
    WHERE id = v_grp_proteina_id;
  END IF;

  -- Grupo 2: PRINCIPIO
  SELECT id INTO v_grp_principio_id
  FROM public.pos_producto_grupos
  WHERE producto_id = v_menu_id AND UPPER(TRIM(nombre)) = 'PRINCIPIO'
  LIMIT 1;

  IF v_grp_principio_id IS NULL THEN
    INSERT INTO public.pos_producto_grupos (
      producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones,
      es_paso_precio_principal, slug_paso
    ) VALUES (
      v_menu_id, 'PRINCIPIO', 2, true, 1, 1, false, 'PRINCIPIO'
    )
    RETURNING id INTO v_grp_principio_id;
  ELSE
    UPDATE public.pos_producto_grupos
    SET orden = 2, obligatorio = true, min_selecciones = 1, max_selecciones = 1,
        es_paso_precio_principal = false, slug_paso = 'PRINCIPIO'
    WHERE id = v_grp_principio_id;
  END IF;

  -- Grupo 3: SOPA
  SELECT id INTO v_grp_sopa_id
  FROM public.pos_producto_grupos
  WHERE producto_id = v_menu_id AND UPPER(TRIM(nombre)) = 'SOPA'
  LIMIT 1;

  IF v_grp_sopa_id IS NULL THEN
    INSERT INTO public.pos_producto_grupos (
      producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones,
      es_paso_precio_principal, slug_paso
    ) VALUES (
      v_menu_id, 'SOPA', 3, true, 1, 1, false, 'SOPA'
    )
    RETURNING id INTO v_grp_sopa_id;
  ELSE
    UPDATE public.pos_producto_grupos
    SET orden = 3, obligatorio = true, min_selecciones = 1, max_selecciones = 1,
        es_paso_precio_principal = false, slug_paso = 'SOPA'
    WHERE id = v_grp_sopa_id;
  END IF;

  -- Grupo 4: LLEVAR / DESECHABLE
  SELECT id INTO v_grp_llevar_id
  FROM public.pos_producto_grupos
  WHERE producto_id = v_menu_id AND UPPER(TRIM(nombre)) IN ('LLEVAR / DESECHABLE', 'LLEVAR')
  LIMIT 1;

  IF v_grp_llevar_id IS NULL THEN
    INSERT INTO public.pos_producto_grupos (
      producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones,
      es_paso_precio_principal, slug_paso
    ) VALUES (
      v_menu_id, 'LLEVAR / DESECHABLE', 4, true, 1, 1, false, 'LLEVAR'
    )
    RETURNING id INTO v_grp_llevar_id;
  ELSE
    UPDATE public.pos_producto_grupos
    SET orden = 4, obligatorio = true, min_selecciones = 1, max_selecciones = 1,
        es_paso_precio_principal = false, slug_paso = 'LLEVAR'
    WHERE id = v_grp_llevar_id;
  END IF;

  -- Opciones de PROTEÍNA: ejecutivos activos de $20.000 (excluyendo bebidas, porciones y sopas)
  INSERT INTO public.pos_producto_grupo_opciones (
    grupo_id, producto_ref_id, nombre, codigo_rapido, precio_adicional, disponible, orden
  )
  SELECT
    v_grp_proteina_id,
    pv.id,
    pv.nombre,
    pv.codigo,
    0,
    true,
    ROW_NUMBER() OVER (ORDER BY pv.nombre ASC)
  FROM public.productos_venta pv
  WHERE pv.activo = true
    AND pv.id <> v_menu_id
    AND COALESCE(pv.es_grupo_menu_dia, false) = false
    AND pv.precio_total = 20000
    AND UPPER(TRIM(COALESCE(pv.categoria, ''))) NOT IN ('BEBIDAS', 'LICORES', 'GASEOSAS', 'JUGOS', 'DESECHABLES', 'INSUMOS')
    AND LOWER(pv.nombre) !~ '(\mporc?\M|\mpor\.|\mporcion|^por )'
    AND LOWER(translate(pv.nombre, 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) !~ '(principio|arroz|arepa|ensalada|maduro|aguacate|papa|sopa|sancocho|huevo|mazamorra|caldo|crema|mondongo|ajiaco)'
    AND NOT EXISTS (
      SELECT 1 FROM public.pos_producto_grupo_opciones o
      WHERE o.grupo_id = v_grp_proteina_id
        AND (o.producto_ref_id = pv.id OR UPPER(TRIM(o.nombre)) = UPPER(TRIM(pv.nombre)))
    );

  -- Leer configuraciones JSONB actuales de empresa_config
  SELECT opciones_principio_detalles, opciones_sopa_menu
  INTO v_principios, v_sopas
  FROM public.empresa_config
  LIMIT 1;

  -- Opciones de PRINCIPIO
  IF NOT EXISTS (
    SELECT 1 FROM public.pos_producto_grupo_opciones
    WHERE grupo_id = v_grp_principio_id AND UPPER(TRIM(nombre)) = 'SIN PRINCIPIO'
  ) THEN
    INSERT INTO public.pos_producto_grupo_opciones (
      grupo_id, nombre, codigo_rapido, precio_adicional, disponible, orden
    ) VALUES (v_grp_principio_id, 'Sin Principio', '00', 0, true, 1);
  END IF;

  IF jsonb_typeof(v_principios) = 'array' THEN
    v_idx := 2;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_principios)
    LOOP
      v_nombre := NULLIF(TRIM(COALESCE(v_elem->>'nombre', '')), '');
      IF v_nombre IS NOT NULL THEN
        v_recargo := GREATEST(0, COALESCE((v_elem->>'recargo')::NUMERIC, 0));
        v_ref_id := CASE
          WHEN NULLIF(v_elem->>'producto_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (v_elem->>'producto_id')::UUID
          ELSE NULL
        END;
        IF NOT EXISTS (
          SELECT 1 FROM public.pos_producto_grupo_opciones
          WHERE grupo_id = v_grp_principio_id AND UPPER(TRIM(nombre)) = UPPER(v_nombre)
        ) THEN
          INSERT INTO public.pos_producto_grupo_opciones (
            grupo_id, producto_ref_id, nombre, precio_adicional, disponible, orden
          ) VALUES (v_grp_principio_id, v_ref_id, v_nombre, v_recargo, true, v_idx);
        END IF;
        v_idx := v_idx + 1;
      END IF;
    END LOOP;
  END IF;

  -- Opciones de SOPA
  IF NOT EXISTS (
    SELECT 1 FROM public.pos_producto_grupo_opciones
    WHERE grupo_id = v_grp_sopa_id AND UPPER(TRIM(nombre)) = 'SIN SOPA'
  ) THEN
    INSERT INTO public.pos_producto_grupo_opciones (
      grupo_id, nombre, codigo_rapido, precio_adicional, disponible, orden
    ) VALUES (v_grp_sopa_id, 'Sin Sopa', '00', 0, true, 1);
  END IF;

  IF jsonb_typeof(v_sopas) = 'array' THEN
    v_idx := 2;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_sopas)
    LOOP
      v_nombre := NULLIF(TRIM(COALESCE(v_elem->>'nombre', '')), '');
      IF v_nombre IS NOT NULL THEN
        v_recargo := GREATEST(0, COALESCE((v_elem->>'recargo')::NUMERIC, 0));
        v_ref_id := CASE
          WHEN NULLIF(v_elem->>'producto_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (v_elem->>'producto_id')::UUID
          ELSE NULL
        END;
        IF NOT EXISTS (
          SELECT 1 FROM public.pos_producto_grupo_opciones
          WHERE grupo_id = v_grp_sopa_id AND UPPER(TRIM(nombre)) = UPPER(v_nombre)
        ) THEN
          INSERT INTO public.pos_producto_grupo_opciones (
            grupo_id, producto_ref_id, nombre, precio_adicional, disponible, orden
          ) VALUES (v_grp_sopa_id, v_ref_id, v_nombre, v_recargo, true, v_idx);
        END IF;
        v_idx := v_idx + 1;
      END IF;
    END LOOP;
  END IF;

  -- Opciones de LLEVAR / DESECHABLE (Desechable a 1000 COP)
  IF NOT EXISTS (
    SELECT 1 FROM public.pos_producto_grupo_opciones
    WHERE grupo_id = v_grp_llevar_id AND UPPER(TRIM(nombre)) = 'EN MESA'
  ) THEN
    INSERT INTO public.pos_producto_grupo_opciones (
      grupo_id, nombre, codigo_rapido, precio_adicional, disponible, orden
    ) VALUES (v_grp_llevar_id, 'En mesa', '00', 0, true, 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.pos_producto_grupo_opciones
    WHERE grupo_id = v_grp_llevar_id AND UPPER(TRIM(nombre)) = 'DESECHABLE (PARA LLEVAR)'
  ) THEN
    INSERT INTO public.pos_producto_grupo_opciones (
      grupo_id, nombre, codigo_rapido, precio_adicional, disponible, orden
    ) VALUES (v_grp_llevar_id, 'Desechable (Para llevar)', 'DES', 1000, true, 2);
  ELSE
    UPDATE public.pos_producto_grupo_opciones
    SET precio_adicional = 1000, codigo_rapido = COALESCE(codigo_rapido, 'DES')
    WHERE grupo_id = v_grp_llevar_id AND UPPER(TRIM(nombre)) = 'DESECHABLE (PARA LLEVAR)';
  END IF;
END $$;

-- ============================================================================
-- 3. Seed idempotente obligatorio de BANDEJA SOLA (17 proteínas a $0)
-- ============================================================================

DO $$
DECLARE
  v_bandeja_id UUID;
  v_grp_prot_id UUID;
  v_prot RECORD;
  v_ref_id UUID;
  v_ref_codigo TEXT;
  v_match_count INT;
BEGIN
  SELECT id INTO v_bandeja_id
  FROM public.productos_venta
  WHERE LOWER(TRIM(nombre)) = 'bandeja sola'
  ORDER BY activo DESC, created_at ASC
  LIMIT 1;

  IF v_bandeja_id IS NULL THEN
    INSERT INTO public.productos_venta (
      codigo, nombre, categoria, subcategoria, unidad,
      precio_neto, tarifa_impoconsumo, impoconsumo, tarifa_iva, iva, precio_total,
      activo, es_compuesto, es_grupo_menu_dia, modo_precio, requiere_comanda
    ) VALUES (
      '104', 'Bandeja sola', 'PLATOS', 'PLATOS', 'ud',
      15741, 8.00, 1259, 0.00, 0, 17000,
      true, true, false, 'PRECIO_PLATO_BASE', true
    )
    RETURNING id INTO v_bandeja_id;
  ELSE
    UPDATE public.productos_venta
    SET es_compuesto = true,
        es_grupo_menu_dia = false,
        modo_precio = 'PRECIO_PLATO_BASE',
        updated_at = NOW()
    WHERE id = v_bandeja_id;
  END IF;

  SELECT id INTO v_grp_prot_id
  FROM public.pos_producto_grupos
  WHERE producto_id = v_bandeja_id AND UPPER(TRIM(nombre)) IN ('PROTEÍNAS', 'PROTEINAS')
  LIMIT 1;

  IF v_grp_prot_id IS NULL THEN
    INSERT INTO public.pos_producto_grupos (
      producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones,
      es_paso_precio_principal, slug_paso
    ) VALUES (
      v_bandeja_id, 'PROTEÍNAS', 1, true, 1, 1, false, 'PROTEINA'
    )
    RETURNING id INTO v_grp_prot_id;
  ELSE
    UPDATE public.pos_producto_grupos
    SET nombre = 'PROTEÍNAS',
        orden = 1,
        obligatorio = true,
        min_selecciones = 1,
        max_selecciones = 1,
        es_paso_precio_principal = false,
        slug_paso = 'PROTEINA'
    WHERE id = v_grp_prot_id;
  END IF;

  FOR v_prot IN
    SELECT * FROM (VALUES
      (1,  'Hígado en Bisteck'),
      (2,  'Lomo asado'),
      (3,  'Carne molida'),
      (4,  'Chicharrón'),
      (5,  'Costilla'),
      (6,  'Costilla de res sudada'),
      (7,  'Morrillo encebollado'),
      (8,  'Pescado sudado'),
      (9,  'Pescado frito'),
      (10, 'Pollo apanado'),
      (11, 'Chuleta de pescado'),
      (12, 'Filete de pollo en salsa de cilantro'),
      (13, 'Carne de res a la criolla'),
      (14, 'Lomo de cerdo encebollado'),
      (15, 'Carne desmechada'),
      (16, 'Sobrebarriga a la criolla'),
      (17, 'Pollo en salsa de Champiñones')
    ) AS t(ord, nom)
  LOOP
    v_ref_id := NULL;
    v_ref_codigo := NULL;

    SELECT COUNT(*) INTO v_match_count
    FROM public.productos_venta pv
    WHERE pv.activo = true
      AND LOWER(translate(TRIM(pv.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) =
          LOWER(translate(TRIM(v_prot.nom), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU'));

    IF v_match_count = 1 THEN
      SELECT pv.id, pv.codigo INTO v_ref_id, v_ref_codigo
      FROM public.productos_venta pv
      WHERE pv.activo = true
        AND LOWER(translate(TRIM(pv.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) =
            LOWER(translate(TRIM(v_prot.nom), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU'))
      LIMIT 1;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.pos_producto_grupo_opciones
      WHERE grupo_id = v_grp_prot_id AND UPPER(TRIM(nombre)) = UPPER(TRIM(v_prot.nom))
    ) THEN
      INSERT INTO public.pos_producto_grupo_opciones (
        grupo_id, producto_ref_id, nombre, codigo_rapido, precio_adicional, disponible, orden
      ) VALUES (
        v_grp_prot_id, v_ref_id, v_prot.nom, v_ref_codigo, 0, true, v_prot.ord
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 4. RPC rpc_abrir_o_agregar_orden: soporte de compuestos y candado PRECIO_PLATO_BASE
-- ============================================================================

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
      resolved.unit_price,
      ROUND(GREATEST(0.01, COALESCE(x.cantidad, 1)) * resolved.unit_price),
      COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0),
      CASE
        WHEN (COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0)) > 0 THEN
          ROUND(GREATEST(0.01, COALESCE(x.cantidad, 1)) * resolved.unit_price) - ROUND(
            ROUND(GREATEST(0.01, COALESCE(x.cantidad, 1)) * resolved.unit_price)
            / (1 + (COALESCE(pv.tarifa_impoconsumo, 0) + COALESCE(pv.tarifa_iva, 0)) / 100.0)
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
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN pv.id IS NOT NULL AND pv.es_compuesto = true AND pv.modo_precio = 'PRECIO_PLATO_BASE' THEN
            GREATEST(pv.precio_total, COALESCE(x.precio_unitario, pv.precio_total))
          WHEN pv.id IS NOT NULL AND v_autorizado_por IS NULL THEN
            CASE
              WHEN pv.es_compuesto = true
                   OR (jsonb_typeof(x.componentes_compuesto) = 'array' AND jsonb_array_length(x.componentes_compuesto) > 0) THEN
                GREATEST(0, COALESCE(x.precio_unitario, pv.precio_total))
              WHEN COALESCE(x.precio_unitario, 0) IN (pv.precio_total, COALESCE(pv.precio_mayoreo, pv.precio_total)) THEN
                COALESCE(x.precio_unitario, 0)
              ELSE pv.precio_total
            END
          ELSE GREATEST(0, COALESCE(x.precio_unitario, 0))
        END AS unit_price
    ) AS resolved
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

-- ============================================================================
-- 5. RPC rpc_facturar_orden: descuento de inventario incluyendo producto_ref_id secundarios
-- ============================================================================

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

  WITH qty_raw AS (
    SELECT
      i.producto_id AS prod_id,
      i.cantidad AS cant
    FROM public.pos_orden_items i
    WHERE i.orden_id = v_orden_id
      AND i.estado_comanda <> 'ANULADO'
      AND i.producto_id IS NOT NULL
    UNION ALL
    SELECT
      NULLIF(comp->>'producto_ref_id', '')::UUID AS prod_id,
      i.cantidad AS cant
    FROM public.pos_orden_items i
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(i.componentes_compuesto) = 'array' THEN i.componentes_compuesto
        ELSE '[]'::JSONB
      END
    ) AS comp
    WHERE i.orden_id = v_orden_id
      AND i.estado_comanda <> 'ANULADO'
      AND COALESCE(comp->>'grupo', '') <> '__GROUP_META__'
      AND NULLIF(comp->>'producto_ref_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND NULLIF(comp->>'producto_ref_id', '')::UUID IS DISTINCT FROM i.producto_id
  ),
  qty_agg AS (
    SELECT prod_id AS producto_id, SUM(cant) AS total_cant
    FROM qty_raw
    WHERE prod_id IS NOT NULL
    GROUP BY prod_id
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

-- ============================================================================
-- 6. RPC rpc_pos_snapshot_delta: agregar catalog_version
-- ============================================================================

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
  v_catalog_version TIMESTAMPTZ;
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
  SELECT GREATEST(
    COALESCE((SELECT MAX(updated_at) FROM public.productos_venta), 'epoch'::timestamptz),
    COALESCE((SELECT MAX(created_at) FROM public.pos_producto_grupos), 'epoch'::timestamptz),
    COALESCE((SELECT MAX(created_at) FROM public.pos_producto_grupo_opciones), 'epoch'::timestamptz)
  ) INTO v_catalog_version;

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
    'catalog_version', v_catalog_version,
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

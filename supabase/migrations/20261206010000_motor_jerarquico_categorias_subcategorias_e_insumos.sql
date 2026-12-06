-- ============================================================================
-- ELIANA SUITE: Motor Jerárquico Modular de Categorías Principales,
-- Subcategorías, Catálogo Normalizado de Insumos, Trazabilidad por Ítem
-- y Consecutivos Automáticos (DS-AAAA-XXXX y CE-XXXX)
-- ============================================================================

-- 1. Desacoplar obligatoriedad de PUC en tablas existentes (PUC 100% opcional)
ALTER TABLE public.contabilidad_categorias
  DROP CONSTRAINT IF EXISTS contabilidad_categorias_cuenta_puc_codigo_fkey;

ALTER TABLE public.contabilidad_categorias
  ALTER COLUMN cuenta_puc_codigo DROP NOT NULL;

ALTER TABLE public.compras
  ALTER COLUMN puc_causacion DROP NOT NULL,
  ALTER COLUMN puc_pasivo DROP NOT NULL;

ALTER TABLE public.compras_detalle
  ALTER COLUMN puc_costo_gasto DROP NOT NULL;

ALTER TABLE public.libro_caja_registros
  ALTER COLUMN puc_debito DROP NOT NULL,
  ALTER COLUMN puc_credito DROP NOT NULL;

-- 2. Tabla Nivel 1: Categorías Principales (100% parametrizables)
CREATE TABLE IF NOT EXISTS public.categorias_principales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_slug TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL UNIQUE,
  naturaleza_gerencial TEXT NOT NULL CHECK (
    naturaleza_gerencial IN (
      'COSTO_DIRECTO',
      'MANO_DE_OBRA',
      'GASTO_OPERATIVO',
      'GASTO_FIJO',
      'GASTO_ADMINISTRATIVO',
      'CUENTA_POR_COBRAR'
    )
  ),
  codigo_puc VARCHAR(10) NULL,
  aplica_factura_proveedor BOOLEAN NOT NULL DEFAULT true,
  visible_en_pos BOOLEAN NOT NULL DEFAULT false,
  grupo_pos TEXT NULL CHECK (
    grupo_pos IS NULL OR grupo_pos IN ('INSUMOS_COSTOS', 'GASTOS', 'PAGO_TURNO', 'PRESTAMOS_VALES')
  ),
  categoria_par_caja_id UUID NULL REFERENCES public.categorias_principales(id) ON DELETE SET NULL,
  orden_visual INT NOT NULL DEFAULT 100,
  activa BOOLEAN NOT NULL DEFAULT true,
  descripcion TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cat_principales_orden
  ON public.categorias_principales(activa, orden_visual, nombre);

-- 3. Tabla Nivel 2: Subcategorías (pertenecen a una Categoría Principal)
CREATE TABLE IF NOT EXISTS public.subcategorias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_principal_id UUID NOT NULL REFERENCES public.categorias_principales(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  nombre_normalizado TEXT NOT NULL,
  codigo_puc VARCHAR(10) NULL,
  visible_en_pos BOOLEAN NOT NULL DEFAULT true,
  grupo_pos_override TEXT NULL CHECK (
    grupo_pos_override IS NULL OR grupo_pos_override IN ('INSUMOS_COSTOS', 'GASTOS', 'PAGO_TURNO', 'PRESTAMOS_VALES')
  ),
  orden_visual INT NOT NULL DEFAULT 100,
  activa BOOLEAN NOT NULL DEFAULT true,
  descripcion TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_subcategoria_por_principal UNIQUE (categoria_principal_id, nombre_normalizado)
);

CREATE INDEX IF NOT EXISTS idx_subcategorias_principal
  ON public.subcategorias(categoria_principal_id, activa, orden_visual);

-- 4. Normalización del Catálogo Maestro de Insumos
ALTER TABLE public.catalogo_insumos
  ADD COLUMN IF NOT EXISTS nombre_normalizado TEXT,
  ADD COLUMN IF NOT EXISTS subcategoria_id UUID REFERENCES public.subcategorias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subcategoria_concepto TEXT,
  ADD COLUMN IF NOT EXISTS tipo_item TEXT NOT NULL DEFAULT 'INSUMO' CHECK (
    tipo_item IN ('INSUMO', 'SERVICIO_GASTO', 'MANO_OBRA')
  ),
  ADD COLUMN IF NOT EXISTS controla_inventario_bodega BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ultimo_costo_compra NUMERIC NOT NULL DEFAULT 0;

UPDATE public.catalogo_insumos
SET nombre_normalizado = lower(regexp_replace(trim(nombre), '\s+', ' ', 'g'))
WHERE nombre_normalizado IS NULL;

-- Índice único parcial sobre nombre_normalizado para evitar duplicados activos
-- (Si hubiese duplicados históricos exactos, los desambiguamos manteniendo el primero activo)
DO $$
DECLARE
  v_dup RECORD;
BEGIN
  FOR v_dup IN
    SELECT id, nombre_normalizado,
           ROW_NUMBER() OVER (PARTITION BY nombre_normalizado ORDER BY created_at ASC NULLS LAST, id ASC) AS rn
    FROM public.catalogo_insumos
    WHERE activo = true AND nombre_normalizado IS NOT NULL
  LOOP
    IF v_dup.rn > 1 THEN
      UPDATE public.catalogo_insumos
      SET activo = false,
          nombre_normalizado = nombre_normalizado || ' [dup-' || left(id::text, 6) || ']'
      WHERE id = v_dup.id;
    END IF;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_insumos_nombre_norm_activo
  ON public.catalogo_insumos(nombre_normalizado)
  WHERE activo = true AND nombre_normalizado IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_catalogo_insumos_subcat
  ON public.catalogo_insumos(subcategoria_id)
  WHERE activo = true;

-- 5. Trazabilidad jerárquica a nivel de LÍNEA DE DETALLE (Ítem)
ALTER TABLE public.compras_detalle
  ADD COLUMN IF NOT EXISTS categoria_principal_id UUID REFERENCES public.categorias_principales(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subcategoria_id UUID REFERENCES public.subcategorias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS categoria_principal_nombre TEXT,
  ADD COLUMN IF NOT EXISTS subcategoria_nombre TEXT;

CREATE INDEX IF NOT EXISTS idx_compras_detalle_jerarquia
  ON public.compras_detalle(categoria_principal_id, subcategoria_id);

ALTER TABLE public.libro_caja_registros
  ADD COLUMN IF NOT EXISTS categoria_principal_id UUID REFERENCES public.categorias_principales(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subcategoria_id UUID REFERENCES public.subcategorias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS categoria_principal_nombre TEXT,
  ADD COLUMN IF NOT EXISTS subcategoria_nombre TEXT;

CREATE INDEX IF NOT EXISTS idx_libro_caja_jerarquia
  ON public.libro_caja_registros(categoria_principal_id, subcategoria_id);

-- 6. RPC Atómico para el próximo consecutivo de Comprobante de Egreso (CE-XXXX)
CREATE OR REPLACE FUNCTION public.rpc_siguiente_consecutivo_egreso()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_max_num INT := 0;
  v_next INT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('rpc_siguiente_consecutivo_egreso'));

  SELECT COALESCE(MAX(
    CASE
      WHEN consecutivo ~ '^CE[- ]?([0-9]+)$'
        THEN substring(consecutivo FROM '^CE[- ]?([0-9]+)$')::INT
      WHEN consecutivo ~ '^[0-9]+$'
        THEN consecutivo::INT
      ELSE 0
    END
  ), 0)
  INTO v_max_num
  FROM public.comprobantes_egreso;

  v_next := v_max_num + 1;
  RETURN 'CE-' || LPAD(v_next::TEXT, 4, '0');
END;
$$;

-- 7. Seed Inicial Editable: 9 Categorías Principales + Subcategorías
INSERT INTO public.categorias_principales (
  codigo_slug, nombre, naturaleza_gerencial, codigo_puc,
  aplica_factura_proveedor, visible_en_pos, grupo_pos, orden_visual, descripcion
) VALUES
  ('COSTO_DIRECTO_FACTURA', 'COSTO DIRECTO FACTURA PROVEEDOR', 'COSTO_DIRECTO', '6140', true, false, NULL, 10, 'Insumos y materia prima comprada mediante factura de proveedor'),
  ('COSTO_DIRECTO_CAJA', 'COSTO DIRECTO PAGADO EN CAJA', 'COSTO_DIRECTO', '6140', false, true, 'INSUMOS_COSTOS', 20, 'Insumos y materia prima pagados directamente desde caja POS'),
  ('MANO_OBRA_CAJA', 'COSTO DIRECTO MANO DE OBRA PAGADA EN CAJA', 'MANO_DE_OBRA', '7205', false, true, 'PAGO_TURNO', 30, 'Turnos de cocina, parrilla y bodega pagados en efectivo'),
  ('GASTO_OP_FACTURA', 'GASTOS OPERATIVOS DEL RESTAURANTE FACTURA PROVEEDOR', 'GASTO_OPERATIVO', '5235', true, false, NULL, 40, 'Gastos operativos de restaurante causados por factura de proveedor'),
  ('GASTO_OP_CAJA', 'GASTOS OPERATIVOS DEL RESTAURANTE PAGADOS EN CAJA', 'GASTO_OPERATIVO', '5235', false, true, 'GASTOS', 50, 'Gastos operativos de salón, aseo y diligencias pagados en caja'),
  ('GASTO_FIJO_REST', 'GASTOS FIJOS DEL RESTAURANTE', 'GASTO_FIJO', '5220', true, true, 'GASTOS', 60, 'Arriendo, servicios públicos, internet y obligaciones fijas'),
  ('GASTO_ADM_FACTURA', 'GASTOS ADMINISTRATIVOS FACTURA PROVEEDOR', 'GASTO_ADMINISTRATIVO', '5110', true, false, NULL, 70, 'Gastos administrativos causados mediante factura o cuenta de cobro'),
  ('GASTO_ADM_CAJA', 'GASTOS ADMINISTRATIVOS PAGADOS EN CAJA', 'GASTO_ADMINISTRATIVO', '5195', false, true, 'GASTOS', 80, 'Gastos administrativos menores pagados desde caja POS'),
  ('PRESTAMOS_CAJA', 'PRESTAMOS Y ANTICIPOS PAGADOS EN CAJA', 'CUENTA_POR_COBRAR', '1365', false, true, 'PRESTAMOS_VALES', 90, 'Vales, préstamos a empleados, socios y anticipos desde caja')
ON CONFLICT (codigo_slug) DO NOTHING;

-- Vincular pares Factura Proveedor <-> Pagado en Caja
UPDATE public.categorias_principales f
SET categoria_par_caja_id = c.id
FROM public.categorias_principales c
WHERE (f.codigo_slug = 'COSTO_DIRECTO_FACTURA' AND c.codigo_slug = 'COSTO_DIRECTO_CAJA')
   OR (f.codigo_slug = 'GASTO_OP_FACTURA' AND c.codigo_slug = 'GASTO_OP_CAJA')
   OR (f.codigo_slug = 'GASTO_ADM_FACTURA' AND c.codigo_slug = 'GASTO_ADM_CAJA');

-- Sembrar Subcategorías iniciales (100% editables)
DO $$
DECLARE
  v_cat_id UUID;
BEGIN
  -- 1. COSTO DIRECTO FACTURA PROVEEDOR
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_FACTURA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Carnes y Proteínas', 'carnes y proteinas', '6140', false, 10),
      (v_cat_id, 'Frutas y Verduras', 'frutas y verduras', '6140', false, 20),
      (v_cat_id, 'Granos y Harinas', 'granos y harinas', '6140', false, 30),
      (v_cat_id, 'Bebidas y Licores', 'bebidas y licores', '6140', false, 40),
      (v_cat_id, 'Hielos', 'hielos', '6140', false, 50),
      (v_cat_id, 'Desechables y Empaques', 'desechables y empaques', '6140', false, 60),
      (v_cat_id, 'Otros Insumos', 'otros insumos', '6140', false, 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 2. COSTO DIRECTO PAGADO EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Carnes y Proteínas', 'carnes y proteinas', '6140', true, 10),
      (v_cat_id, 'Frutas y Verduras', 'frutas y verduras', '6140', true, 20),
      (v_cat_id, 'Granos y Harinas', 'granos y harinas', '6140', true, 30),
      (v_cat_id, 'Bebidas y Licores', 'bebidas y licores', '6140', true, 40),
      (v_cat_id, 'Hielos', 'hielos', '6140', true, 50),
      (v_cat_id, 'Desechables y Empaques', 'desechables y empaques', '6140', true, 60),
      (v_cat_id, 'Otros Insumos', 'otros insumos', '6140', true, 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 3. COSTO DIRECTO MANO DE OBRA PAGADA EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'MANO_OBRA_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Turno Cocina', 'turno cocina', '7205', true, 10),
      (v_cat_id, 'Turno Parrilla', 'turno parrilla', '7205', true, 20),
      (v_cat_id, 'Turno Bodeguero / Producción', 'turno bodeguero / produccion', '7205', true, 30)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 4. GASTOS OPERATIVOS DEL RESTAURANTE FACTURA PROVEEDOR
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_FACTURA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Nómina GIT', 'nomina git', '5235', false, 10),
      (v_cat_id, 'Nómina Operativa Restaurante', 'nomina operativa restaurante', '5205', false, 20),
      (v_cat_id, 'Gas Operativo', 'gas operativo', '5235', false, 30),
      (v_cat_id, 'Mantenimiento y Adecuaciones', 'mantenimiento y adecuaciones', '5245', false, 40),
      (v_cat_id, 'Limpieza y Aseo', 'limpieza y aseo', '5235', false, 50),
      (v_cat_id, 'Transporte y Diligencias', 'transporte y diligencias', '5295', false, 60),
      (v_cat_id, 'Bonificaciones Operativas', 'bonificaciones operativas', '5205', false, 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 5. GASTOS OPERATIVOS DEL RESTAURANTE PAGADOS EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Turno Salón / Meseros / Caja', 'turno salon / meseros / caja', '5205', true, 10),
      (v_cat_id, 'Domicilios / Acarreos', 'domicilios / acarreos', '5295', true, 20),
      (v_cat_id, 'Limpieza y Aseo', 'limpieza y aseo', '5235', true, 30),
      (v_cat_id, 'Transporte y Diligencias', 'transporte y diligencias', '5295', true, 40),
      (v_cat_id, 'Mantenimiento y Adecuaciones', 'mantenimiento y adecuaciones', '5245', true, 50),
      (v_cat_id, 'Bonificaciones Operativas', 'bonificaciones operativas', '5205', true, 60),
      (v_cat_id, 'Gas Operativo', 'gas operativo', '5235', true, 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 6. GASTOS FIJOS DEL RESTAURANTE
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_FIJO_REST';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Arrendamiento', 'arrendamiento', '5220', true, 10),
      (v_cat_id, 'Energía Eléctrica', 'energia electrica', '5235', true, 20),
      (v_cat_id, 'Acueducto y Alcantarillado', 'acueducto y alcantarillado', '5235', true, 30),
      (v_cat_id, 'Internet y Telefonía', 'internet y telefonia', '5135', true, 40),
      (v_cat_id, 'Seguridad Social (PILA)', 'seguridad social (pila)', '5105', false, 50),
      (v_cat_id, 'Seguros del Negocio', 'seguros del negocio', '5130', false, 60)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 7. GASTOS ADMINISTRATIVOS FACTURA PROVEEDOR
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_ADM_FACTURA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Nómina Administrativa', 'nomina administrativa', '5105', false, 10),
      (v_cat_id, 'Honorarios Contadora', 'honorarios contadora', '5110', false, 20),
      (v_cat_id, 'SISO / SST', 'siso / sst', '5110', false, 30),
      (v_cat_id, 'Facturación Electrónica', 'facturacion electronica', '5135', false, 40),
      (v_cat_id, 'Impuestos y Legalizaciones', 'impuestos y legalizaciones', '5140', false, 50),
      (v_cat_id, 'Papelería y Generales', 'papeleria y generales', '5195', false, 60)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 8. GASTOS ADMINISTRATIVOS PAGADOS EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_ADM_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Papelería y Útiles', 'papeleria y utiles', '5195', true, 10),
      (v_cat_id, 'Diligencias Administrativas', 'diligencias administrativas', '5195', true, 20),
      (v_cat_id, 'Honorarios / SISO en Caja', 'honorarios / siso en caja', '5110', true, 30),
      (v_cat_id, 'Otros Gastos Administrativos', 'otros gastos administrativos', '5195', true, 40)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 9. PRESTAMOS Y ANTICIPOS PAGADOS EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'PRESTAMOS_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, codigo_puc, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Vales y Préstamos a Empleados', 'vales y prestamos a empleados', '1365', true, 10),
      (v_cat_id, 'Préstamos a Socios / Administradores', 'prestamos a socios / administradores', '1325', true, 20),
      (v_cat_id, 'Créditos y Anticipos Varios', 'creditos y anticipos varios', '1305', true, 30)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;
END $$;

-- 8. Backfill Idempotente de Histórico (catalogo_insumos, compras_detalle, libro_caja_registros)
DO $$
DECLARE
  v_cat_costo_fac UUID;
  v_cat_costo_caja UUID;
  v_cat_mo_caja UUID;
  v_cat_gasto_op_fac UUID;
  v_cat_gasto_op_caja UUID;
  v_cat_gasto_fijo UUID;
  v_cat_gasto_adm_fac UUID;
  v_cat_gasto_adm_caja UUID;
  v_cat_prestamos UUID;
  v_sub_default_costo UUID;
  v_sub_default_gasto_fac UUID;
  v_sub_default_gasto_caja UUID;
  v_sub_default_mo UUID;
  v_sub_default_prest UUID;
BEGIN
  SELECT id INTO v_cat_costo_fac FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_FACTURA';
  SELECT id INTO v_cat_costo_caja FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_CAJA';
  SELECT id INTO v_cat_mo_caja FROM public.categorias_principales WHERE codigo_slug = 'MANO_OBRA_CAJA';
  SELECT id INTO v_cat_gasto_op_fac FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_FACTURA';
  SELECT id INTO v_cat_gasto_op_caja FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_CAJA';
  SELECT id INTO v_cat_gasto_fijo FROM public.categorias_principales WHERE codigo_slug = 'GASTO_FIJO_REST';
  SELECT id INTO v_cat_gasto_adm_fac FROM public.categorias_principales WHERE codigo_slug = 'GASTO_ADM_FACTURA';
  SELECT id INTO v_cat_gasto_adm_caja FROM public.categorias_principales WHERE codigo_slug = 'GASTO_ADM_CAJA';
  SELECT id INTO v_cat_prestamos FROM public.categorias_principales WHERE codigo_slug = 'PRESTAMOS_CAJA';

  SELECT id INTO v_sub_default_costo FROM public.subcategorias WHERE categoria_principal_id = v_cat_costo_fac AND nombre_normalizado = 'otros insumos' LIMIT 1;
  SELECT id INTO v_sub_default_gasto_fac FROM public.subcategorias WHERE categoria_principal_id = v_cat_gasto_op_fac AND nombre_normalizado = 'limpieza y aseo' LIMIT 1;
  SELECT id INTO v_sub_default_gasto_caja FROM public.subcategorias WHERE categoria_principal_id = v_cat_gasto_op_caja AND nombre_normalizado = 'transporte y diligencias' LIMIT 1;
  SELECT id INTO v_sub_default_mo FROM public.subcategorias WHERE categoria_principal_id = v_cat_mo_caja AND nombre_normalizado = 'turno cocina' LIMIT 1;
  SELECT id INTO v_sub_default_prest FROM public.subcategorias WHERE categoria_principal_id = v_cat_prestamos AND nombre_normalizado = 'vales y prestamos a empleados' LIMIT 1;

  -- Backfill catalogo_insumos
  UPDATE public.catalogo_insumos ci
  SET subcategoria_id = COALESCE(
    ci.subcategoria_id,
    (
      SELECT s.id
      FROM public.subcategorias s
      WHERE s.categoria_principal_id = v_cat_costo_fac
        AND (
          (upper(COALESCE(ci.categoria, '')) LIKE '%CARNE%' AND s.nombre_normalizado = 'carnes y proteinas')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%VERDURA%' AND s.nombre_normalizado = 'frutas y verduras')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%FRUTA%' AND s.nombre_normalizado = 'frutas y verduras')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%GRANO%' AND s.nombre_normalizado = 'granos y harinas')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%BEBIDA%' AND s.nombre_normalizado = 'bebidas y licores')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%LICOR%' AND s.nombre_normalizado = 'bebidas y licores')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%HIELO%' AND s.nombre_normalizado = 'hielos')
          OR (upper(COALESCE(ci.categoria, '')) LIKE '%DESECHABLE%' AND s.nombre_normalizado = 'desechables y empaques')
        )
      LIMIT 1
    ),
    v_sub_default_costo
  )
  WHERE ci.subcategoria_id IS NULL;

  UPDATE public.catalogo_insumos ci
  SET subcategoria_concepto = s.nombre
  FROM public.subcategorias s
  WHERE ci.subcategoria_id = s.id AND (ci.subcategoria_concepto IS NULL OR ci.subcategoria_concepto = '');

  -- Backfill compras_detalle
  UPDATE public.compras_detalle cd
  SET subcategoria_id = COALESCE(
    cd.subcategoria_id,
    (SELECT ci.subcategoria_id FROM public.catalogo_insumos ci WHERE ci.id = cd.insumo_id LIMIT 1),
    (
      SELECT s.id
      FROM public.subcategorias s
      JOIN public.categorias_principales cp ON cp.id = s.categoria_principal_id
      WHERE cp.aplica_factura_proveedor = true
        AND (
          (upper(COALESCE(cd.categoria, '')) LIKE '%CARNE%' AND s.nombre_normalizado = 'carnes y proteinas')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%VERDURA%' AND s.nombre_normalizado = 'frutas y verduras')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%GRANO%' AND s.nombre_normalizado = 'granos y harinas')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%BEBIDA%' AND s.nombre_normalizado = 'bebidas y licores')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%HIELO%' AND s.nombre_normalizado = 'hielos')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%DESECHABLE%' AND s.nombre_normalizado = 'desechables y empaques')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%ARRIEND%' AND s.nombre_normalizado = 'arrendamiento')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%ENERG%' AND s.nombre_normalizado = 'energia electrica')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%SERVICIO%' AND s.nombre_normalizado = 'energia electrica')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%GAS%' AND s.nombre_normalizado = 'gas operativo')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%ASEO%' AND s.nombre_normalizado = 'limpieza y aseo')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%MANTEN%' AND s.nombre_normalizado = 'mantenimiento y adecuaciones')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%TRANSPORT%' AND s.nombre_normalizado = 'transporte y diligencias')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%CONTAD%' AND s.nombre_normalizado = 'honorarios contadora')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%SISO%' AND s.nombre_normalizado = 'siso / sst')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%DATAICO%' AND s.nombre_normalizado = 'facturacion electronica')
          OR (upper(COALESCE(cd.categoria, '')) LIKE '%NOMINA%' AND cp.codigo_slug = 'GASTO_OP_FACTURA' AND s.nombre_normalizado = 'nomina git')
        )
      LIMIT 1
    ),
    CASE
      WHEN upper(COALESCE(cd.categoria, '')) LIKE '%GASTO%' THEN v_sub_default_gasto_fac
      ELSE v_sub_default_costo
    END
  )
  WHERE cd.subcategoria_id IS NULL;

  UPDATE public.compras_detalle cd
  SET categoria_principal_id = s.categoria_principal_id,
      categoria_principal_nombre = cp.nombre,
      subcategoria_nombre = s.nombre
  FROM public.subcategorias s
  JOIN public.categorias_principales cp ON cp.id = s.categoria_principal_id
  WHERE cd.subcategoria_id = s.id
    AND (cd.categoria_principal_id IS NULL OR cd.subcategoria_nombre IS NULL);

  -- Backfill libro_caja_registros (solo salidas/egresos)
  UPDATE public.libro_caja_registros lc
  SET subcategoria_id = COALESCE(
    lc.subcategoria_id,
    (
      SELECT s.id
      FROM public.subcategorias s
      JOIN public.categorias_principales cp ON cp.id = s.categoria_principal_id
      WHERE cp.visible_en_pos = true
        AND (
          (upper(COALESCE(lc.clasificacion, '')) LIKE '%PREST%' AND cp.codigo_slug = 'PRESTAMOS_CAJA' AND s.nombre_normalizado = 'vales y prestamos a empleados')
          OR (upper(COALESCE(lc.clasificacion, '')) LIKE '%TURNO%' AND cp.codigo_slug = 'MANO_OBRA_CAJA' AND s.nombre_normalizado = 'turno cocina')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%CARNE%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'carnes y proteinas')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%VERDURA%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'frutas y verduras')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%GRANO%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'granos y harinas')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%BEBIDA%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'bebidas y licores')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%HIELO%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'hielos')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%DESECHABLE%' AND cp.codigo_slug = 'COSTO_DIRECTO_CAJA' AND s.nombre_normalizado = 'desechables y empaques')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%ASEO%' AND cp.codigo_slug = 'GASTO_OP_CAJA' AND s.nombre_normalizado = 'limpieza y aseo')
          OR (upper(COALESCE(lc.categoria, '')) LIKE '%TRANSPORT%' AND cp.codigo_slug = 'GASTO_OP_CAJA' AND s.nombre_normalizado = 'transporte y diligencias')
        )
      LIMIT 1
    ),
    CASE
      WHEN upper(COALESCE(lc.clasificacion, '')) LIKE '%PREST%' THEN v_sub_default_prest
      WHEN upper(COALESCE(lc.clasificacion, '')) LIKE '%TURNO%' THEN v_sub_default_mo
      WHEN upper(COALESCE(lc.clasificacion, '')) LIKE '%INSUMO%' THEN
        (SELECT id FROM public.subcategorias WHERE categoria_principal_id = v_cat_costo_caja AND nombre_normalizado = 'otros insumos' LIMIT 1)
      ELSE v_sub_default_gasto_caja
    END
  )
  WHERE lc.subcategoria_id IS NULL
    AND COALESCE(lc.tipo_libro, '') <> 'INGRESO';

  UPDATE public.libro_caja_registros lc
  SET categoria_principal_id = s.categoria_principal_id,
      categoria_principal_nombre = cp.nombre,
      subcategoria_nombre = s.nombre
  FROM public.subcategorias s
  JOIN public.categorias_principales cp ON cp.id = s.categoria_principal_id
  WHERE lc.subcategoria_id = s.id
    AND (lc.categoria_principal_id IS NULL OR lc.subcategoria_nombre IS NULL);
END $$;

-- ============================================================================
-- ELIANA SUITE: Migración Única Consolidada
-- 1. Taxonomía de 9 Categorías Principales + Subcategorías sin PUC bloqueante
-- 2. Catálogo Maestro de Insumos: 4 Unidades, Conversión de Compra y 3 Modos Kardex
-- 3. Vínculo 1:1 productos_venta <-> catalogo_insumos y Ledger kardex_movimientos
-- 4. Optimización de índices e idempotencia para Costeo Rápido
-- 5. Motor Unificado CRM (Bitácora + Pedidos Estructurados) <-> Pedidos CRM en POS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CATEGORÍAS PRINCIPALES Y SUBCATEGORÍAS
-- ----------------------------------------------------------------------------
ALTER TABLE public.categorias_principales
  ALTER COLUMN codigo_puc DROP NOT NULL;

ALTER TABLE public.subcategorias
  ADD COLUMN IF NOT EXISTS grupo_pos TEXT NULL,
  ADD COLUMN IF NOT EXISTS tipo_control_inventario_sugerido TEXT NOT NULL DEFAULT 'SOLO_COSTO',
  ADD COLUMN IF NOT EXISTS medida_sistema_sugerida TEXT NOT NULL DEFAULT 'UNIDADES';

ALTER TABLE public.subcategorias
  DROP CONSTRAINT IF EXISTS subcategorias_grupo_pos_check,
  DROP CONSTRAINT IF EXISTS subcategorias_tipo_ctrl_sug_check,
  DROP CONSTRAINT IF EXISTS subcategorias_medida_sug_check;

ALTER TABLE public.subcategorias
  ADD CONSTRAINT subcategorias_grupo_pos_check
    CHECK (grupo_pos IS NULL OR grupo_pos IN ('INSUMOS_COSTOS', 'GASTOS', 'PAGO_TURNO', 'PRESTAMOS_VALES')),
  ADD CONSTRAINT subcategorias_tipo_ctrl_sug_check
    CHECK (tipo_control_inventario_sugerido IN ('KARDEX_POS', 'CONTROL_BODEGA', 'SOLO_COSTO')),
  ADD CONSTRAINT subcategorias_medida_sug_check
    CHECK (medida_sistema_sugerida IN ('KGS', 'KGS_Y_UNIDADES', 'UNIDADES', 'PAQUETES'));

UPDATE public.subcategorias
SET grupo_pos = COALESCE(grupo_pos, grupo_pos_override)
WHERE grupo_pos IS NULL AND grupo_pos_override IS NOT NULL;

-- Reconciliar en sitio las 9 Categorías Principales canónicas (preservando UUIDs históricos)
UPDATE public.categorias_principales
SET nombre = 'GASTOS OPERATIVOS DEL RESTAURANTE',
    aplica_factura_proveedor = true,
    visible_en_pos = false,
    grupo_pos = NULL,
    orden_visual = 60,
    updated_at = NOW()
WHERE codigo_slug = 'GASTO_OP_FACTURA';

UPDATE public.categorias_principales
SET nombre = 'GASTOS FIJOS GENERALES',
    aplica_factura_proveedor = true,
    visible_en_pos = false,
    grupo_pos = NULL,
    orden_visual = 70,
    updated_at = NOW()
WHERE codigo_slug = 'GASTO_FIJO_REST';

UPDATE public.categorias_principales
SET nombre = 'GASTOS ADMINISTRATIVOS',
    aplica_factura_proveedor = true,
    visible_en_pos = false,
    grupo_pos = NULL,
    orden_visual = 80,
    updated_at = NOW()
WHERE codigo_slug = 'GASTO_ADM_FACTURA';

UPDATE public.categorias_principales
SET orden_visual = 10, visible_en_pos = false, aplica_factura_proveedor = true WHERE codigo_slug = 'COSTO_DIRECTO_FACTURA';
UPDATE public.categorias_principales
SET orden_visual = 20, visible_en_pos = true, grupo_pos = 'INSUMOS_COSTOS', aplica_factura_proveedor = false WHERE codigo_slug = 'COSTO_DIRECTO_CAJA';
UPDATE public.categorias_principales
SET orden_visual = 30, visible_en_pos = true, grupo_pos = 'PAGO_TURNO', aplica_factura_proveedor = false WHERE codigo_slug = 'MANO_OBRA_CAJA';
UPDATE public.categorias_principales
SET orden_visual = 50, visible_en_pos = true, grupo_pos = 'GASTOS', aplica_factura_proveedor = false WHERE codigo_slug = 'GASTO_OP_CAJA';
UPDATE public.categorias_principales
SET orden_visual = 90, visible_en_pos = true, grupo_pos = 'GASTOS', aplica_factura_proveedor = false WHERE codigo_slug = 'GASTO_ADM_CAJA';

INSERT INTO public.categorias_principales (
  codigo_slug, nombre, naturaleza_gerencial, codigo_puc,
  aplica_factura_proveedor, visible_en_pos, grupo_pos, orden_visual, descripcion
) VALUES (
  'MANO_OBRA_FACTURA', 'COSTO DIRECTO MANO DE OBRA', 'MANO_DE_OBRA', NULL,
  true, false, NULL, 40, 'Mano de obra directa causada por documento o nómina (editable)'
)
ON CONFLICT (codigo_slug) DO UPDATE
SET nombre = EXCLUDED.nombre,
    naturaleza_gerencial = 'MANO_DE_OBRA',
    aplica_factura_proveedor = true,
    visible_en_pos = false,
    grupo_pos = NULL,
    orden_visual = 40;

UPDATE public.categorias_principales f
SET categoria_par_caja_id = c.id
FROM public.categorias_principales c
WHERE (f.codigo_slug = 'MANO_OBRA_FACTURA' AND c.codigo_slug = 'MANO_OBRA_CAJA')
   OR (f.codigo_slug = 'COSTO_DIRECTO_FACTURA' AND c.codigo_slug = 'COSTO_DIRECTO_CAJA')
   OR (f.codigo_slug = 'GASTO_OP_FACTURA' AND c.codigo_slug = 'GASTO_OP_CAJA')
   OR (f.codigo_slug = 'GASTO_ADM_FACTURA' AND c.codigo_slug = 'GASTO_ADM_CAJA');

-- Seed / reconciliación idempotente de subcategorías canónicas
DO $$
DECLARE
  v_cat_id UUID;
BEGIN
  -- Helper inline por cada categoría principal
  -- 1. COSTO DIRECTO FACTURA PROVEEDOR
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_FACTURA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, orden_visual, tipo_control_inventario_sugerido, medida_sistema_sugerida) VALUES
      (v_cat_id, 'Carnes y Proteínas', 'carnes y proteinas', false, 10, 'CONTROL_BODEGA', 'KGS_Y_UNIDADES'),
      (v_cat_id, 'Verduras y Frutas', 'verduras y frutas', false, 20, 'SOLO_COSTO', 'KGS'),
      (v_cat_id, 'Desechables y Empaques', 'desechables y empaques', false, 30, 'CONTROL_BODEGA', 'PAQUETES'),
      (v_cat_id, 'Granos, Harinas y Abarrotes', 'granos, harinas y abarrotes', false, 40, 'SOLO_COSTO', 'PAQUETES'),
      (v_cat_id, 'Bebidas y Licores', 'bebidas y licores', false, 50, 'KARDEX_POS', 'UNIDADES'),
      (v_cat_id, 'Hielo y Carbón', 'hielo y carbon', false, 60, 'SOLO_COSTO', 'PAQUETES')
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET tipo_control_inventario_sugerido = EXCLUDED.tipo_control_inventario_sugerido,
        medida_sistema_sugerida = EXCLUDED.medida_sistema_sugerida;
  END IF;

  -- 2. COSTO DIRECTO PAGADO EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'COSTO_DIRECTO_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, grupo_pos, orden_visual, tipo_control_inventario_sugerido, medida_sistema_sugerida) VALUES
      (v_cat_id, 'Carnes y Proteínas', 'carnes y proteinas', true, 'INSUMOS_COSTOS', 10, 'CONTROL_BODEGA', 'KGS_Y_UNIDADES'),
      (v_cat_id, 'Verduras y Frutas', 'verduras y frutas', true, 'INSUMOS_COSTOS', 20, 'SOLO_COSTO', 'KGS'),
      (v_cat_id, 'Desechables y Empaques', 'desechables y empaques', true, 'INSUMOS_COSTOS', 30, 'CONTROL_BODEGA', 'PAQUETES'),
      (v_cat_id, 'Granos, Harinas y Abarrotes', 'granos, harinas y abarrotes', true, 'INSUMOS_COSTOS', 40, 'SOLO_COSTO', 'PAQUETES'),
      (v_cat_id, 'Bebidas y Licores', 'bebidas y licores', true, 'INSUMOS_COSTOS', 50, 'KARDEX_POS', 'UNIDADES'),
      (v_cat_id, 'Hielo y Carbón', 'hielo y carbon', true, 'INSUMOS_COSTOS', 60, 'SOLO_COSTO', 'PAQUETES')
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET visible_en_pos = true,
        grupo_pos = 'INSUMOS_COSTOS',
        tipo_control_inventario_sugerido = EXCLUDED.tipo_control_inventario_sugerido,
        medida_sistema_sugerida = EXCLUDED.medida_sistema_sugerida;
  END IF;

  -- 3. COSTO DIRECTO MANO DE OBRA PAGADA EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'MANO_OBRA_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, grupo_pos, orden_visual, descripcion) VALUES
      (v_cat_id, 'Pago de Turno', 'pago de turno', true, 'PAGO_TURNO', 10, 'Perfiles: Cocineros, Meseros, Bodegueros')
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET visible_en_pos = true, grupo_pos = 'PAGO_TURNO';
  END IF;

  -- 5. GASTOS OPERATIVOS DEL RESTAURANTE PAGADOS EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, grupo_pos, orden_visual) VALUES
      (v_cat_id, 'Gastos Limpieza y Aseo', 'gastos limpieza y aseo', true, 'GASTOS', 10),
      (v_cat_id, 'Gastos Transporte Acopi', 'gastos transporte acopi', true, 'GASTOS', 20),
      (v_cat_id, 'Gastos Mantenimiento Adecuaciones', 'gastos mantenimiento adecuaciones', true, 'GASTOS', 30),
      (v_cat_id, 'Gastos Bonificaciones', 'gastos bonificaciones', true, 'GASTOS', 40),
      (v_cat_id, 'Consumos', 'consumos', true, 'GASTOS', 50),
      (v_cat_id, 'Gasto Inmunocal', 'gasto inmunocal', true, 'GASTOS', 60),
      (v_cat_id, 'Gastos Generales', 'gastos generales', true, 'GASTOS', 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET visible_en_pos = true, grupo_pos = 'GASTOS';
  END IF;

  -- 6. GASTOS OPERATIVOS DEL RESTAURANTE (FACTURA)
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_OP_FACTURA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Gastos Limpieza y Aseo', 'gastos limpieza y aseo', false, 10),
      (v_cat_id, 'Gastos Transporte Acopi', 'gastos transporte acopi', false, 20),
      (v_cat_id, 'Gastos Mantenimiento Adecuaciones', 'gastos mantenimiento adecuaciones', false, 30),
      (v_cat_id, 'Gastos Bonificaciones', 'gastos bonificaciones', false, 40),
      (v_cat_id, 'Consumos', 'consumos', false, 50),
      (v_cat_id, 'Gasto Inmunocal', 'gasto inmunocal', false, 60),
      (v_cat_id, 'Gastos Generales', 'gastos generales', false, 70)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 7. GASTOS FIJOS GENERALES
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_FIJO_REST';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, orden_visual) VALUES
      (v_cat_id, 'Gastos Servicios Públicos Energía + Alcantarillado', 'gastos servicios publicos energia + alcantarillado', false, 10),
      (v_cat_id, 'Gastos Servicios Públicos Gas', 'gastos servicios publicos gas', false, 20),
      (v_cat_id, 'Gastos Servicios Internet - Telefonía', 'gastos servicios internet - telefonia', false, 30),
      (v_cat_id, 'Gasto Pago Tigo Celular', 'gasto pago tigo celular', false, 40),
      (v_cat_id, 'Gastos Arrendamientos', 'gastos arrendamientos', false, 50),
      (v_cat_id, 'Gastos Dataico Facturación Electrónica', 'gastos dataico facturacion electronica', false, 60),
      (v_cat_id, 'Gasto Seguro Choclos y Asados La Finca', 'gasto seguro choclos y asados la finca', false, 70),
      (v_cat_id, 'Impuestos Provisión DIAN', 'impuestos provision dian', false, 80),
      (v_cat_id, 'Gastos Cuota Crédito', 'gastos cuota credito', false, 90)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO NOTHING;
  END IF;

  -- 9. GASTOS ADMINISTRATIVOS PAGADOS EN CAJA
  SELECT id INTO v_cat_id FROM public.categorias_principales WHERE codigo_slug = 'GASTO_ADM_CAJA';
  IF v_cat_id IS NOT NULL THEN
    INSERT INTO public.subcategorias (categoria_principal_id, nombre, nombre_normalizado, visible_en_pos, grupo_pos, orden_visual) VALUES
      (v_cat_id, 'Gastos Honorarios', 'gastos honorarios', true, 'GASTOS', 10),
      (v_cat_id, 'Gastos Generales', 'gastos generales', true, 'GASTOS', 20)
    ON CONFLICT (categoria_principal_id, nombre_normalizado) DO UPDATE
    SET visible_en_pos = true, grupo_pos = 'GASTOS';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. CATÁLOGO MAESTRO DE INSUMOS (4 UNIDADES + CONVERSIÓN + 3 MODOS KARDEX)
-- ----------------------------------------------------------------------------
ALTER TABLE public.catalogo_insumos
  ADD COLUMN IF NOT EXISTS medida_sistema TEXT NOT NULL DEFAULT 'UNIDADES',
  ADD COLUMN IF NOT EXISTS presentacion_compra TEXT NOT NULL DEFAULT 'UNIDAD',
  ADD COLUMN IF NOT EXISTS unidades_por_presentacion NUMERIC(12,4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS tipo_control_inventario TEXT NOT NULL DEFAULT 'SOLO_COSTO',
  ADD COLUMN IF NOT EXISTS costo_unitario_base NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stock_actual_base NUMERIC(14,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stock_minimo_base NUMERIC(14,3) NOT NULL DEFAULT 0;

ALTER TABLE public.catalogo_insumos
  DROP CONSTRAINT IF EXISTS catalogo_insumos_medida_sistema_check,
  DROP CONSTRAINT IF EXISTS catalogo_insumos_presentacion_compra_check,
  DROP CONSTRAINT IF EXISTS catalogo_insumos_unidades_pres_check,
  DROP CONSTRAINT IF EXISTS catalogo_insumos_tipo_ctrl_inv_check;

-- Saneamiento previo a los CHECK constraints
UPDATE public.catalogo_insumos
SET medida_sistema = CASE
    WHEN UPPER(COALESCE(tipo_medida, '')) IN ('KGS', 'KGS_Y_UNIDADES', 'UNIDADES', 'PAQUETES')
      THEN UPPER(tipo_medida)
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('kg', 'kilo', 'kilogramo', 'kilogramos')
      THEN CASE WHEN es_carne = true THEN 'KGS_Y_UNIDADES' ELSE 'KGS' END
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('paq', 'paquete', 'bolsa', 'bulto', 'atado', 'bidón (20 litros)')
      THEN 'PAQUETES'
    ELSE 'UNIDADES'
  END;

-- Corregir ítems importados de bebidas/no-cárnicos que quedaron mal marcados como KGS_Y_UNIDADES (350g)
UPDATE public.catalogo_insumos
SET medida_sistema = 'UNIDADES',
    tipo_medida = 'UNIDADES',
    unidad_medida = 'Und',
    es_carne = false,
    peso_estandar_porcion_kg = 0,
    tipo_control_inventario = 'KARDEX_POS'
WHERE LOWER(COALESCE(subcategoria_concepto, categoria, '')) ~ '(bebida|licor|gaseosa|cerveza|agua|jugo)';

UPDATE public.catalogo_insumos
SET medida_sistema = CASE
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('kg', 'kilo', 'kilogramos') THEN 'KGS'
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('paq', 'paquete', 'bolsa', 'bulto') THEN 'PAQUETES'
    ELSE 'UNIDADES'
  END,
    tipo_medida = CASE
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('kg', 'kilo', 'kilogramos') THEN 'KGS'
    WHEN LOWER(COALESCE(unidad_medida, '')) IN ('paq', 'paquete', 'bolsa', 'bulto') THEN 'PAQUETES'
    ELSE 'UNIDADES'
  END,
    es_carne = false,
    peso_estandar_porcion_kg = 0
WHERE codigo LIKE 'INS-NOV-%'
  AND NOT (LOWER(COALESCE(subcategoria_concepto, categoria, '')) ~ '(carne|res|cerdo|pollo|pescado|marisco|embutido)');

UPDATE public.catalogo_insumos
SET tipo_control_inventario = CASE
    WHEN LOWER(COALESCE(subcategoria_concepto, categoria, '')) ~ '(bebida|licor|gaseosa|cerveza)' THEN 'KARDEX_POS'
    WHEN es_carne = true OR LOWER(COALESCE(subcategoria_concepto, categoria, '')) ~ '(carne|prote|desechable|empaque)' THEN 'CONTROL_BODEGA'
    ELSE 'SOLO_COSTO'
  END,
    costo_unitario_base = COALESCE(NULLIF(ultimo_costo_compra, 0), costo_unitario_kg, 0),
    stock_minimo_base = COALESCE(stock_minimo_kg, 0),
    unidades_por_presentacion = GREATEST(1, COALESCE(unidades_por_presentacion, 1)),
    presentacion_compra = COALESCE(NULLIF(UPPER(presentacion_compra), ''), 'UNIDAD');

ALTER TABLE public.catalogo_insumos
  ADD CONSTRAINT catalogo_insumos_medida_sistema_check
    CHECK (medida_sistema IN ('KGS', 'KGS_Y_UNIDADES', 'UNIDADES', 'PAQUETES')),
  ADD CONSTRAINT catalogo_insumos_presentacion_compra_check
    CHECK (presentacion_compra IN ('CAJA', 'PACA', 'BULTO', 'PAQUETE', 'UNIDAD')),
  ADD CONSTRAINT catalogo_insumos_unidades_pres_check
    CHECK (unidades_por_presentacion > 0),
  ADD CONSTRAINT catalogo_insumos_tipo_ctrl_inv_check
    CHECK (tipo_control_inventario IN ('KARDEX_POS', 'CONTROL_BODEGA', 'SOLO_COSTO'));

-- Trigger de sincronización bidireccional medida_sistema <-> tipo_medida y costo_unitario_base <-> costo_unitario_kg
CREATE OR REPLACE FUNCTION public.trg_sync_catalogo_insumos_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.medida_sistema IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.medida_sistema IS DISTINCT FROM OLD.medida_sistema) THEN
    NEW.tipo_medida := NEW.medida_sistema;
  ELSIF NEW.tipo_medida IS NOT NULL AND UPPER(NEW.tipo_medida) IN ('KGS', 'KGS_Y_UNIDADES', 'UNIDADES', 'PAQUETES') THEN
    NEW.medida_sistema := UPPER(NEW.tipo_medida);
  END IF;

  IF NEW.costo_unitario_base IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.costo_unitario_base IS DISTINCT FROM OLD.costo_unitario_base) THEN
    IF NEW.costo_unitario_base > 0 THEN
      NEW.costo_unitario_kg := NEW.costo_unitario_base;
    END IF;
  ELSIF NEW.costo_unitario_kg IS NOT NULL AND NEW.costo_unitario_kg > 0 THEN
    NEW.costo_unitario_base := NEW.costo_unitario_kg;
  END IF;

  NEW.controla_inventario_bodega := (NEW.tipo_control_inventario IN ('KARDEX_POS', 'CONTROL_BODEGA'));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_catalogo_insumos_fields ON public.catalogo_insumos;
CREATE TRIGGER trg_sync_catalogo_insumos_fields
  BEFORE INSERT OR UPDATE ON public.catalogo_insumos
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_catalogo_insumos_fields();

-- ----------------------------------------------------------------------------
-- 3. ENLACE 1:1 PRODUCTOS_VENTA <-> CATALOGO_INSUMOS Y CONVERSIÓN EN COMPRAS/CAJA
-- ----------------------------------------------------------------------------
ALTER TABLE public.productos_venta
  ADD COLUMN IF NOT EXISTS insumo_id UUID NULL REFERENCES public.catalogo_insumos(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_productos_venta_insumo_id
  ON public.productos_venta(insumo_id)
  WHERE insumo_id IS NOT NULL;

ALTER TABLE public.compras_detalle
  ADD COLUMN IF NOT EXISTS presentacion_compra TEXT NULL,
  ADD COLUMN IF NOT EXISTS unidades_por_presentacion NUMERIC(12,4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS cantidad_presentacion NUMERIC(14,3) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_base NUMERIC(14,3) NULL,
  ADD COLUMN IF NOT EXISTS costo_unitario_base NUMERIC(14,2) NULL;

UPDATE public.compras_detalle
SET cantidad_presentacion = COALESCE(cantidad_presentacion, cantidad),
    cantidad_base = COALESCE(cantidad_base, cantidad),
    costo_unitario_base = COALESCE(costo_unitario_base, costo_unitario),
    presentacion_compra = COALESCE(presentacion_compra, 'UNIDAD')
WHERE cantidad_base IS NULL;

ALTER TABLE public.libro_caja_registros
  ADD COLUMN IF NOT EXISTS presentacion_compra TEXT NULL,
  ADD COLUMN IF NOT EXISTS unidades_por_presentacion NUMERIC(12,4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS cantidad_presentacion NUMERIC(14,3) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_base NUMERIC(14,3) NULL,
  ADD COLUMN IF NOT EXISTS costo_unitario_base NUMERIC(14,2) NULL;

-- ----------------------------------------------------------------------------
-- 4. LEDGER ÚNICO DE INVENTARIO (kardex_movimientos) + RPCs ATÓMICOS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kardex_movimientos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'America/Bogota')::DATE),
  insumo_id UUID NOT NULL REFERENCES public.catalogo_insumos(id) ON DELETE RESTRICT,
  tipo_movimiento TEXT NOT NULL CHECK (
    tipo_movimiento IN ('COMPRA', 'VENTA_POS', 'MERMA', 'DANO_PERDIDA', 'TRASLADO_COCINA', 'AJUSTE_FISICO', 'DEVOLUCION')
  ),
  origen_modulo TEXT NOT NULL CHECK (
    origen_modulo IN ('FACTURA_PROVEEDOR', 'CAJA_POS', 'VENTA_POS', 'KARDEX_MANUAL', 'COSTEO_COCINA')
  ),
  presentacion_compra TEXT NULL,
  cantidad_presentacion NUMERIC(14,3) NULL,
  unidades_por_presentacion NUMERIC(12,4) NOT NULL DEFAULT 1,
  cantidad_base NUMERIC(14,3) NOT NULL,
  unidad_base TEXT NOT NULL DEFAULT 'Und',
  costo_unitario_base NUMERIC(14,2) NOT NULL DEFAULT 0,
  costo_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  stock_anterior NUMERIC(14,3) NOT NULL DEFAULT 0,
  stock_resultante NUMERIC(14,3) NOT NULL DEFAULT 0,
  referencia_documento TEXT NULL,
  referencia_id UUID NULL,
  idempotency_key TEXT NULL UNIQUE,
  observacion TEXT NULL,
  usuario_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kardex_insumo_fecha
  ON public.kardex_movimientos(insumo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kardex_fecha_tipo
  ON public.kardex_movimientos(fecha, tipo_movimiento);
CREATE INDEX IF NOT EXISTS idx_kardex_referencia_id
  ON public.kardex_movimientos(referencia_id)
  WHERE referencia_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.rpc_registrar_movimiento_kardex(
  p_insumo_id UUID,
  p_tipo_movimiento TEXT,
  p_origen_modulo TEXT,
  p_cantidad_base NUMERIC,
  p_costo_unitario_base NUMERIC DEFAULT NULL,
  p_fecha DATE DEFAULT NULL,
  p_presentacion_compra TEXT DEFAULT NULL,
  p_cantidad_presentacion NUMERIC DEFAULT NULL,
  p_unidades_por_presentacion NUMERIC DEFAULT 1,
  p_referencia_documento TEXT DEFAULT NULL,
  p_referencia_id UUID DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_observacion TEXT DEFAULT NULL,
  p_usuario_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_insumo RECORD;
  v_existing RECORD;
  v_fecha DATE := COALESCE(p_fecha, (NOW() AT TIME ZONE 'America/Bogota')::DATE);
  v_stock_ant NUMERIC := 0;
  v_stock_new NUMERIC := 0;
  v_delta NUMERIC := COALESCE(p_cantidad_base, 0);
  v_costo_unit NUMERIC := COALESCE(p_costo_unitario_base, 0);
  v_costo_tot NUMERIC := 0;
  v_mov_id UUID;
BEGIN
  IF p_idempotency_key IS NOT NULL AND BTRIM(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing FROM public.kardex_movimientos WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('success', true, 'deduplicated', true, 'movimiento_id', v_existing.id, 'stock_resultante', v_existing.stock_resultante);
    END IF;
  END IF;

  SELECT * INTO v_insumo FROM public.catalogo_insumos WHERE id = p_insumo_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insumo no encontrado: %', p_insumo_id;
  END IF;

  IF v_costo_unit <= 0 THEN
    v_costo_unit := GREATEST(0, COALESCE(v_insumo.costo_unitario_base, v_insumo.costo_unitario_kg, 0));
  END IF;

  -- SOLO_COSTO: actualiza costo en compras pero jamás acumula stock ni escribe Kardex
  IF v_insumo.tipo_control_inventario = 'SOLO_COSTO' THEN
    IF p_tipo_movimiento = 'COMPRA' AND v_costo_unit > 0 THEN
      UPDATE public.catalogo_insumos
      SET costo_unitario_base = v_costo_unit,
          costo_unitario_kg = v_costo_unit,
          ultimo_costo_compra = v_costo_unit,
          updated_at = NOW()
      WHERE id = p_insumo_id;
    END IF;
    RETURN jsonb_build_object('success', true, 'skipped_kardex', true, 'tipo_control', 'SOLO_COSTO');
  END IF;

  v_stock_ant := COALESCE(v_insumo.stock_actual_base, 0);
  IF p_tipo_movimiento = 'AJUSTE_FISICO' THEN
    -- En AJUSTE_FISICO p_cantidad_base representa el nuevo conteo físico total (>=0) si viene en p_cantidad_presentacion IS NULL
    v_stock_new := GREATEST(0, COALESCE(p_cantidad_base, 0));
    v_delta := v_stock_new - v_stock_ant;
  ELSE
    v_stock_new := GREATEST(0, v_stock_ant + v_delta);
  END IF;

  v_costo_tot := ROUND(ABS(v_delta) * v_costo_unit);

  INSERT INTO public.kardex_movimientos (
    fecha, insumo_id, tipo_movimiento, origen_modulo,
    presentacion_compra, cantidad_presentacion, unidades_por_presentacion,
    cantidad_base, unidad_base, costo_unitario_base, costo_total,
    stock_anterior, stock_resultante, referencia_documento, referencia_id,
    idempotency_key, observacion, usuario_id
  ) VALUES (
    v_fecha, p_insumo_id, p_tipo_movimiento, p_origen_modulo,
    p_presentacion_compra, p_cantidad_presentacion, GREATEST(1, COALESCE(p_unidades_por_presentacion, 1)),
    v_delta, COALESCE(v_insumo.unidad_medida, 'Und'), v_costo_unit, v_costo_tot,
    v_stock_ant, v_stock_new, p_referencia_documento, p_referencia_id,
    NULLIF(BTRIM(COALESCE(p_idempotency_key, '')), ''), p_observacion, p_usuario_id
  )
  RETURNING id INTO v_mov_id;

  UPDATE public.catalogo_insumos
  SET stock_actual_base = v_stock_new,
      costo_unitario_base = CASE WHEN p_tipo_movimiento = 'COMPRA' AND v_costo_unit > 0 THEN v_costo_unit ELSE costo_unitario_base END,
      costo_unitario_kg = CASE WHEN p_tipo_movimiento = 'COMPRA' AND v_costo_unit > 0 THEN v_costo_unit ELSE costo_unitario_kg END,
      ultimo_costo_compra = CASE WHEN p_tipo_movimiento = 'COMPRA' AND v_costo_unit > 0 THEN v_costo_unit ELSE ultimo_costo_compra END,
      updated_at = NOW()
  WHERE id = p_insumo_id;

  -- Sincronizar productos_venta vinculados cuando el modo es KARDEX_POS
  IF v_insumo.tipo_control_inventario = 'KARDEX_POS' THEN
    UPDATE public.productos_venta
    SET existencia = v_stock_new,
        controla_inventario = true,
        costo_unitario = CASE WHEN p_tipo_movimiento = 'COMPRA' AND v_costo_unit > 0 THEN v_costo_unit ELSE costo_unitario END,
        updated_at = NOW()
    WHERE insumo_id = p_insumo_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'movimiento_id', v_mov_id,
    'stock_anterior', v_stock_ant,
    'stock_resultante', v_stock_new
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ÍNDICES E IDEMPOTENCIA PARA COSTEO RÁPIDO (<5ms UI)
-- ----------------------------------------------------------------------------
ALTER TABLE public.registros_costeo_cocina
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL UNIQUE;

CREATE INDEX IF NOT EXISTS idx_reg_costeo_cocina_fecha_tipo
  ON public.registros_costeo_cocina(fecha, tipo, created_at);

-- ----------------------------------------------------------------------------
-- 6. MOTOR UNIFICADO CRM (SIN JERGA B2B/B2C) <-> PEDIDOS CRM EN POS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_clientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo TEXT NOT NULL UNIQUE,
  nombre_contacto TEXT NOT NULL,
  telefono TEXT NOT NULL,
  telefono_normalizado TEXT NOT NULL,
  empresa_entidad TEXT NULL,
  direccion TEXT NULL,
  barrio TEXT NULL,
  correo TEXT NULL,
  etapa_seguimiento TEXT NOT NULL DEFAULT 'NUEVO' CHECK (
    etapa_seguimiento IN ('NUEVO', 'EN_SEGUIMIENTO', 'MENU_ENVIADO', 'CON_PEDIDO', 'FRECUENTE', 'INACTIVO')
  ),
  pos_cliente_id UUID NULL REFERENCES public.pos_clientes(id) ON DELETE SET NULL,
  ultimo_envio_menu DATE NULL,
  ultima_interaccion_at TIMESTAMPTZ NULL,
  ultimo_pedido_at TIMESTAMPTZ NULL,
  notas TEXT NULL,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_clientes_tel_norm ON public.crm_clientes(telefono_normalizado);
CREATE INDEX IF NOT EXISTS idx_crm_clientes_activo ON public.crm_clientes(activo, updated_at DESC);

-- Migrar clientes B2B previos a crm_clientes preservando IDs
INSERT INTO public.crm_clientes (
  id, codigo, nombre_contacto, telefono, telefono_normalizado, empresa_entidad,
  direccion, correo, etapa_seguimiento, ultimo_envio_menu, notas, created_at, updated_at
)
SELECT
  b.id,
  REPLACE(b.codigo, 'B2B-', 'CLI-'),
  b.contacto_nombre,
  b.telefono,
  regexp_replace(COALESCE(b.telefono, ''), '\D', '', 'g'),
  NULLIF(BTRIM(b.empresa), ''),
  b.ciudad_direccion,
  b.correo,
  CASE
    WHEN b.etapa = 'MENU_ENVIADO' THEN 'MENU_ENVIADO'
    WHEN b.etapa = 'CLIENTE_ACTIVO' THEN 'FRECUENTE'
    WHEN b.etapa = 'NEGOCIACION' THEN 'EN_SEGUIMIENTO'
    ELSE 'NUEVO'
  END,
  b.ultimo_envio_menu,
  b.notas,
  COALESCE(b.created_at, NOW()),
  COALESCE(b.updated_at, NOW())
FROM public.crm_clientes_b2b b
ON CONFLICT (id) DO NOTHING;

-- Migrar clientes de domicilios (pos_clientes) que no existan aún en crm_clientes por teléfono
INSERT INTO public.crm_clientes (
  codigo, nombre_contacto, telefono, telefono_normalizado, direccion, barrio,
  etapa_seguimiento, pos_cliente_id, ultimo_pedido_at, notas, created_at, updated_at
)
SELECT
  'CLI-DOM-' || LEFT(pc.id::text, 6),
  pc.nombre,
  pc.telefono,
  COALESCE(NULLIF(pc.telefono_normalizado, ''), regexp_replace(pc.telefono, '\D', '', 'g')),
  pc.direccion,
  pc.barrio,
  CASE WHEN COALESCE(pc.total_pedidos, 0) > 1 THEN 'FRECUENTE' ELSE 'CON_PEDIDO' END,
  pc.id,
  pc.ultima_compra_at,
  pc.notas,
  COALESCE(pc.created_at, NOW()),
  COALESCE(pc.updated_at, NOW())
FROM public.pos_clientes pc
WHERE NOT EXISTS (
  SELECT 1 FROM public.crm_clientes cc
  WHERE cc.pos_cliente_id = pc.id
     OR (cc.telefono_normalizado <> '' AND cc.telefono_normalizado = COALESCE(NULLIF(pc.telefono_normalizado, ''), regexp_replace(pc.telefono, '\D', '', 'g')))
);

CREATE TABLE IF NOT EXISTS public.crm_pedidos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_pedido TEXT NOT NULL UNIQUE,
  cliente_id UUID NOT NULL REFERENCES public.crm_clientes(id) ON DELETE RESTRICT,
  cliente_nombre TEXT NOT NULL,
  cliente_empresa TEXT NULL,
  cliente_telefono TEXT NOT NULL,
  cliente_direccion TEXT NULL,
  fecha_entrega DATE NOT NULL,
  hora_entrega_sugerida TEXT NULL,
  modalidad_sugerida TEXT NOT NULL DEFAULT 'POR_DEFINIR' CHECK (
    modalidad_sugerida IN ('POR_DEFINIR', 'DOMICILIO', 'SALON_MESA', 'RECOGER')
  ),
  anotaciones_pedido TEXT NULL,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  impuesto NUMERIC(14,2) NOT NULL DEFAULT 0,
  gran_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_items INT NOT NULL DEFAULT 0,
  creado_por_id TEXT NULL,
  creado_por_nombre TEXT NOT NULL DEFAULT 'CRM',
  estado_operativo TEXT NOT NULL DEFAULT 'PENDIENTE_CAJA' CHECK (
    estado_operativo IN ('PENDIENTE_CAJA', 'TOMADO_EN_CAJA', 'EN_ESPERA_CAJA', 'COMANDADO_COCINA', 'EN_RUTA_DOMICILIO', 'COBRADO', 'ANULADO')
  ),
  pos_orden_id UUID NULL REFERENCES public.pos_ordenes(id) ON DELETE SET NULL,
  caja_asignada_id UUID NULL,
  caja_asignada_nombre TEXT NULL,
  cajero_asignado_nombre TEXT NULL,
  tomado_en_caja_at TIMESTAMPTZ NULL,
  canal_ejecucion_pos TEXT NULL,
  mesa_asignada INT NULL,
  domiciliario_asignado TEXT NULL,
  comandado_at TIMESTAMPTZ NULL,
  cobrado_at TIMESTAMPTZ NULL,
  factura_consecutivo TEXT NULL,
  metodo_pago_final TEXT NULL,
  valor_cobrado NUMERIC(14,2) NULL,
  anulado_at TIMESTAMPTZ NULL,
  anulado_por TEXT NULL,
  motivo_anulacion TEXT NULL,
  tenia_comanda_al_anular BOOLEAN NOT NULL DEFAULT false,
  notificado_pos_visto BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_pedidos_estado_entrega
  ON public.crm_pedidos(estado_operativo, fecha_entrega ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_pedidos_cliente
  ON public.crm_pedidos(cliente_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_pedidos_pos_orden
  ON public.crm_pedidos(pos_orden_id)
  WHERE pos_orden_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_pedido_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id UUID NOT NULL REFERENCES public.crm_pedidos(id) ON DELETE CASCADE,
  producto_id UUID NULL REFERENCES public.productos_venta(id) ON DELETE SET NULL,
  insumo_id UUID NULL REFERENCES public.catalogo_insumos(id) ON DELETE SET NULL,
  codigo_producto TEXT NULL,
  nombre_producto TEXT NOT NULL,
  categoria TEXT NULL,
  unidad TEXT NOT NULL DEFAULT 'Und',
  cantidad NUMERIC(12,3) NOT NULL DEFAULT 1,
  precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  notas_item TEXT NULL,
  detalle_compuesto JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_pedido_items_pedido ON public.crm_pedido_items(pedido_id);

CREATE TABLE IF NOT EXISTS public.crm_bitacora_seguimiento (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id UUID NOT NULL REFERENCES public.crm_clientes(id) ON DELETE CASCADE,
  tipo_evento TEXT NOT NULL CHECK (
    tipo_evento IN ('LLAMADA', 'INTENTO_CONTACTO', 'WHATSAPP_MENU', 'NOTA', 'PEDIDO_CREADO', 'ACTUALIZACION_POS')
  ),
  resultado_llamada TEXT NULL,
  telefono_marcado TEXT NULL,
  nota TEXT NOT NULL,
  usuario_id TEXT NULL,
  usuario_nombre TEXT NOT NULL,
  pedido_id UUID NULL REFERENCES public.crm_pedidos(id) ON DELETE SET NULL,
  fecha_evento TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_bitacora_cliente_fecha
  ON public.crm_bitacora_seguimiento(cliente_id, fecha_evento DESC);

-- Columnas de trazabilidad CRM en pos_ordenes
ALTER TABLE public.pos_ordenes
  ADD COLUMN IF NOT EXISTS origen_pedido TEXT NOT NULL DEFAULT 'POS_DIRECTO',
  ADD COLUMN IF NOT EXISTS crm_pedido_id UUID NULL REFERENCES public.crm_pedidos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS crm_usuario_nombre TEXT NULL,
  ADD COLUMN IF NOT EXISTS fecha_entrega_programada DATE NULL;

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_crm_pedido
  ON public.pos_ordenes(crm_pedido_id)
  WHERE crm_pedido_id IS NOT NULL;

-- RPC Atómico para tomar un pedido CRM desde una Caja POS (con bloqueo multi-caja)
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

      -- Permitir retomar en la misma caja o si no tiene lock activo de otra caja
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
    CASE WHEN v_canal = 'DOMICILIO' THEN 'EN_PREPARACION' ELSE NULL END,
    v_ped.anotaciones_pedido, 'CRM', p_pedido_id, v_ped.creado_por_nombre, v_ped.fecha_entrega
  );

  FOR v_item IN SELECT * FROM public.crm_pedido_items WHERE pedido_id = p_pedido_id LOOP
    INSERT INTO public.pos_orden_items (
      id, orden_id, producto_id, codigo_producto, nombre_producto, categoria, unidad,
      cantidad, precio_unitario, subtotal, estado_comanda, notas_item, detalle_compuesto
    ) VALUES (
      gen_random_uuid(), v_orden_id, v_item.producto_id, v_item.codigo_producto,
      v_item.nombre_producto, COALESCE(v_item.categoria, 'GENERAL'), COALESCE(v_item.unidad, 'Und'),
      v_item.cantidad, v_item.precio_unitario, v_item.subtotal, 'PENDIENTE',
      v_item.notas_item, v_item.detalle_compuesto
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
-- 7. TRIGGER DE ESPEJO POS -> KARDEX_MOVIMIENTOS (VENTA_POS / KARDEX_POS 1:1)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_mirror_pos_venta_to_kardex()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_insumo_id UUID;
  v_tipo_ctrl TEXT;
BEGIN
  IF NEW.producto_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pv.insumo_id, ci.tipo_control_inventario
  INTO v_insumo_id, v_tipo_ctrl
  FROM public.productos_venta pv
  JOIN public.catalogo_insumos ci ON ci.id = pv.insumo_id
  WHERE pv.id = NEW.producto_id;

  IF v_insumo_id IS NOT NULL AND v_tipo_ctrl = 'KARDEX_POS' AND NEW.tipo IN ('VENTA', 'DEVOLUCION') THEN
    PERFORM public.rpc_registrar_movimiento_kardex(
      p_insumo_id := v_insumo_id,
      p_tipo_movimiento := CASE WHEN NEW.tipo = 'DEVOLUCION' THEN 'DEVOLUCION' ELSE 'VENTA_POS' END,
      p_origen_modulo := 'VENTA_POS',
      p_cantidad_base := NEW.cantidad_delta,
      p_costo_unitario_base := NULL,
      p_fecha := NEW.fecha,
      p_presentacion_compra := 'UNIDAD',
      p_cantidad_presentacion := ABS(NEW.cantidad_delta),
      p_unidades_por_presentacion := 1,
      p_referencia_documento := NEW.motivo,
      p_referencia_id := NEW.id,
      p_idempotency_key := 'pos_inv_mov:' || NEW.id::TEXT,
      p_observacion := NEW.motivo,
      p_usuario_id := NEW.usuario
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mirror_pos_venta_to_kardex ON public.pos_inventario_movimientos;
CREATE TRIGGER trg_mirror_pos_venta_to_kardex
  AFTER INSERT ON public.pos_inventario_movimientos
  FOR EACH ROW EXECUTE FUNCTION public.trg_mirror_pos_venta_to_kardex();

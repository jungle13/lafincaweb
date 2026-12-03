-- ============================================================================
-- ELIANA SUITE: Categorías Contables Dinámicas, Consecutivo Único DS-AAAA-XXXX
-- por Factura de Proveedor, Recibos RC en Caja Menor y Reclasificación PUC
-- ============================================================================

-- 1. Ampliar catálogo PUC 4D para separar Administración (51xx) vs Operación (52xx)
INSERT INTO public.puc_cuentas_4d (codigo, nombre, clase, naturaleza, estado_financiero) VALUES
  ('5110', 'Honorarios Administrativos (Contaduría y SISO/SST)', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5130', 'Seguros Generales del Establecimiento', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5140', 'Impuestos Asumidos, DIAN y Gastos Legales', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5220', 'Arrendamientos Operativos del Local Comercial', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5235', 'Servicios Públicos, Gas, Aseo y Tercerización Operativa (GIT)', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5245', 'Mantenimiento y Adecuaciones de Cocina y Salón', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5295', 'Diversos Operativos (Transporte, Acopi y Diligencias)', 'GASTO', 'DEBITO', 'RESULTADOS')
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  clase = EXCLUDED.clase,
  naturaleza = EXCLUDED.naturaleza,
  estado_financiero = EXCLUDED.estado_financiero;

-- 2. Tabla Maestra de Categorías Contables (100% Creables, Editables y Asignables)
CREATE TABLE IF NOT EXISTS public.contabilidad_categorias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_slug TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL UNIQUE,
  grupo_contable TEXT NOT NULL CHECK (
    grupo_contable IN ('COSTO_DIRECTO', 'GASTO_OPERATIVO', 'GASTO_ADMINISTRATIVO', 'CUENTA_POR_COBRAR')
  ),
  cuenta_puc_codigo VARCHAR(10) NOT NULL REFERENCES public.puc_cuentas_4d(codigo),
  es_gasto_fijo BOOLEAN NOT NULL DEFAULT false,
  aplica_facturas_proveedor BOOLEAN NOT NULL DEFAULT true,
  aplica_pos_caja_menor BOOLEAN NOT NULL DEFAULT true,
  orden_visual INT NOT NULL DEFAULT 100,
  activa BOOLEAN NOT NULL DEFAULT true,
  descripcion TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contab_cat_grupo ON public.contabilidad_categorias(grupo_contable, orden_visual);

INSERT INTO public.contabilidad_categorias (
  codigo_slug, nombre, grupo_contable, cuenta_puc_codigo, es_gasto_fijo,
  aplica_facturas_proveedor, aplica_pos_caja_menor, orden_visual, descripcion
) VALUES
  -- COSTOS DIRECTOS (6140 / 7205)
  ('COSTO_CARNES', 'Carnes y Proteínas', 'COSTO_DIRECTO', '6140', false, true, true, 10, 'Res, cerdo, pollo, pescados, mariscos y embutidos'),
  ('COSTO_VERDURAS', 'Frutas y Verduras', 'COSTO_DIRECTO', '6140', false, true, true, 20, 'Fruver, plátano, tubérculos, hierbas y frutas frescas'),
  ('COSTO_GRANOS', 'Granos y Harinas', 'COSTO_DIRECTO', '6140', false, true, true, 30, 'Arroz, fríjol, maíz, harinas, aceites, salsas y abarrotes'),
  ('COSTO_BEBIDAS', 'Bebidas y Licores', 'COSTO_DIRECTO', '6140', false, true, true, 40, 'Gaseosas, cervezas, licores, aguas, lácteos y pulpas'),
  ('COSTO_HIELOS', 'Hielos', 'COSTO_DIRECTO', '6140', false, true, true, 50, 'Hielo en bolsa o bloque para bebidas, cocina y conservación'),
  ('COSTO_DESECHABLES', 'Desechables y Empaques', 'COSTO_DIRECTO', '6140', false, true, true, 60, 'Portacomidas, vasos, bolsas domicilio, aluminio y servilletas'),
  ('COSTO_OTROS_INSUMOS', 'Otros Insumos', 'COSTO_DIRECTO', '6140', false, true, true, 70, 'Condimentos, carbón, leña e insumos directos varios'),
  ('COSTO_MOD_COCINA_BODEGA', 'Mano de Obra Directa (Cocineras y Bodeguero)', 'COSTO_DIRECTO', '7205', false, true, true, 80, 'Turnos y pagos directos de cocineras, parrilla y bodeguero'),

  -- GASTOS OPERATIVOS (52xx)
  ('GASTO_OP_NOMINA_GIT', 'Nómina GIT Organizacional', 'GASTO_OPERATIVO', '5235', true, true, false, 110, 'Facturación de personal operativo tercerizado GIT'),
  ('GASTO_OP_NOMINA_REST', 'Nómina Operativa Restaurante', 'GASTO_OPERATIVO', '5205', true, true, true, 120, 'Nómina Choclos y turnos de salón, meseros, caja, domicilios y vigilancia'),
  ('GASTO_OP_ARRIENDO', 'Gastos de Arrendamiento', 'GASTO_OPERATIVO', '5220', true, true, true, 130, 'Canon mensual de arrendamiento del establecimiento'),
  ('GASTO_OP_SERVICIOS', 'Gastos Servicios Públicos', 'GASTO_OPERATIVO', '5235', true, true, true, 140, 'Energía eléctrica (Celsia) y acueducto/alcantarillado (Emcali)'),
  ('GASTO_OP_GAS', 'Gas Operativo', 'GASTO_OPERATIVO', '5235', true, true, true, 150, 'Servicio de gas natural o pipetas para cocina'),
  ('GASTO_OP_BONIFICACIONES', 'Bonificaciones Operativas', 'GASTO_OPERATIVO', '5205', true, true, true, 160, 'Bonificaciones e incentivos al equipo operativo'),
  ('GASTO_OP_LIMPIEZA', 'Gastos de Limpieza y Aseo', 'GASTO_OPERATIVO', '5235', false, true, true, 170, 'Detergentes, desengrasantes, traperos y recolección de residuos'),
  ('GASTO_OP_TRANSPORTE', 'Gastos de Transporte y Diligencias', 'GASTO_OPERATIVO', '5295', false, true, true, 180, 'Taxis, fletes a Acopi, acarreos y diligencias operativas'),
  ('GASTO_OP_MANTENIMIENTO', 'Gastos de Mantenimiento y Adecuaciones', 'GASTO_OPERATIVO', '5245', false, true, true, 190, 'Reparaciones de equipos, refrigeración, estufas y locativas'),

  -- GASTOS ADMINISTRATIVOS Y FIJOS (51xx)
  ('GASTO_ADM_NOMINA', 'Nómina Administrativa', 'GASTO_ADMINISTRATIVO', '5105', true, true, true, 210, 'Remuneración de dirección, administración y coordinación'),
  ('GASTO_ADM_SEG_SOCIAL', 'Seguridad Social (PILA)', 'GASTO_ADMINISTRATIVO', '5105', true, true, false, 220, 'Aportes EPS, Pensión, ARL y Caja de Compensación'),
  ('GASTO_ADM_SISO', 'Quincena / Honorarios SISO (SST)', 'GASTO_ADMINISTRATIVO', '5110', true, true, true, 230, 'Seguridad y Salud en el Trabajo (SG-SST) y exámenes ocupacionales'),
  ('GASTO_ADM_CONTADORA', 'Honorarios Contadora', 'GASTO_ADMINISTRATIVO', '5110', true, true, true, 240, 'Honorarios profesionales de contaduría y revisoría'),
  ('GASTO_ADM_DATAICO', 'Facturación Electrónica Dataico', 'GASTO_ADMINISTRATIVO', '5135', true, true, true, 250, 'Suscripción plataforma Dataico y documentos electrónicos DIAN'),
  ('GASTO_ADM_TELEFONO', 'Teléfono Fijo', 'GASTO_ADMINISTRATIVO', '5135', true, true, true, 260, 'Telefonía fija y línea de recepción/domicilios'),
  ('GASTO_ADM_INTERNET', 'Internet', 'GASTO_ADMINISTRATIVO', '5135', true, true, true, 270, 'Servicio de internet para POS y administración'),
  ('GASTO_ADM_SEGURO', 'Seguro del Negocio', 'GASTO_ADMINISTRATIVO', '5130', true, true, false, 280, 'Póliza comercial y seguros del establecimiento'),
  ('GASTO_ADM_IMPUESTOS_DIAN', 'Impuestos y Provisión DIAN', 'GASTO_ADMINISTRATIVO', '5140', true, true, false, 290, 'Impuestos nacionales/municipales asumidos y provisiones DIAN'),
  ('GASTO_ADM_GENERALES', 'Gastos Generales y Papelería', 'GASTO_ADMINISTRATIVO', '5195', false, true, true, 300, 'Papelería, rollos térmicos, útiles y gastos administrativos varios'),

  -- CUENTAS POR COBRAR (13xx - No son Gasto)
  ('CXC_EMPLEADOS', 'CxC Empleados (Créditos y Préstamos)', 'CUENTA_POR_COBRAR', '1365', false, false, true, 410, 'Vales, créditos y préstamos descontables a colaboradores'),
  ('CXC_SOCIOS_ADMIN', 'CxC Socios y Administradores', 'CUENTA_POR_COBRAR', '1325', false, false, true, 420, 'Préstamos y retiros temporales a socios o administradores'),
  ('CXC_CLIENTES', 'CxC Clientes', 'CUENTA_POR_COBRAR', '1305', false, false, true, 430, 'Créditos y cuentas por cobrar a clientes externos')
ON CONFLICT (codigo_slug) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  grupo_contable = EXCLUDED.grupo_contable,
  cuenta_puc_codigo = EXCLUDED.cuenta_puc_codigo,
  es_gasto_fijo = EXCLUDED.es_gasto_fijo,
  aplica_facturas_proveedor = EXCLUDED.aplica_facturas_proveedor,
  aplica_pos_caja_menor = EXCLUDED.aplica_pos_caja_menor,
  orden_visual = EXCLUDED.orden_visual,
  descripcion = EXCLUDED.descripcion;

-- 3. Columnas de Categoría Maestra y Consecutivo Único DS-AAAA-XXXX en Compras, Catálogo y Caja Menor
ALTER TABLE public.compras
  ADD COLUMN IF NOT EXISTS consecutivo_causacion TEXT,
  ADD COLUMN IF NOT EXISTS categoria_contable_id UUID REFERENCES public.contabilidad_categorias(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_compras_consecutivo_causacion
  ON public.compras(consecutivo_causacion)
  WHERE consecutivo_causacion IS NOT NULL;

ALTER TABLE public.compras_detalle
  ADD COLUMN IF NOT EXISTS categoria_contable_id UUID REFERENCES public.contabilidad_categorias(id) ON DELETE SET NULL;

ALTER TABLE public.catalogo_insumos
  ADD COLUMN IF NOT EXISTS categoria_contable_id UUID REFERENCES public.contabilidad_categorias(id) ON DELETE SET NULL;

ALTER TABLE public.libro_caja_registros
  ADD COLUMN IF NOT EXISTS categoria_contable_id UUID REFERENCES public.contabilidad_categorias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tipo_documento_soporte TEXT NOT NULL DEFAULT 'RECIBO_CAJA_POS';

-- 4. RPC Atómico para generar el Consecutivo Único de Causación / Documento Soporte (DS-AAAA-XXXX)
CREATE OR REPLACE FUNCTION public.rpc_siguiente_consecutivo_causacion(p_anio INT DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_anio INT := COALESCE(p_anio, EXTRACT(YEAR FROM CURRENT_DATE)::INT);
  v_prefix TEXT := 'DS-' || v_anio::TEXT || '-';
  v_max_num INT := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('seq_ds_causacion_' || v_anio::TEXT));
  SELECT COALESCE(
    MAX(
      NULLIF(REGEXP_REPLACE(SUBSTRING(consecutivo_causacion FROM LENGTH(v_prefix) + 1), '[^0-9]', '', 'g'), '')::INT
    ),
    0
  )
  INTO v_max_num
  FROM public.compras
  WHERE consecutivo_causacion LIKE v_prefix || '%';

  RETURN v_prefix || LPAD((v_max_num + 1)::TEXT, 4, '0');
END;
$$;

-- 5. Backfill ordenado de consecutivo_causacion para todas las facturas existentes
DO $$
DECLARE
  v_rec RECORD;
  v_anio INT;
  v_seq INT;
  v_last_anio INT := -1;
BEGIN
  FOR v_rec IN
    SELECT id, EXTRACT(YEAR FROM COALESCE(fecha, CURRENT_DATE))::INT AS anio
    FROM public.compras
    WHERE consecutivo_causacion IS NULL
    ORDER BY COALESCE(fecha, CURRENT_DATE) ASC, created_at ASC, numero_factura ASC, id ASC
  LOOP
    v_anio := v_rec.anio;
    IF v_anio <> v_last_anio THEN
      SELECT COALESCE(
        MAX(NULLIF(REGEXP_REPLACE(SUBSTRING(consecutivo_causacion FROM LENGTH('DS-' || v_anio::TEXT || '-') + 1), '[^0-9]', '', 'g'), '')::INT),
        0
      )
      INTO v_seq
      FROM public.compras
      WHERE consecutivo_causacion LIKE 'DS-' || v_anio::TEXT || '-%';
      v_last_anio := v_anio;
    END IF;
    v_seq := v_seq + 1;
    UPDATE public.compras
    SET consecutivo_causacion = 'DS-' || v_anio::TEXT || '-' || LPAD(v_seq::TEXT, 4, '0')
    WHERE id = v_rec.id;
  END LOOP;
END;
$$;

-- Backfill de soporte_factura (RC-2611-XXXX) en libro_caja_registros históricos sin consecutivo
DO $$
DECLARE
  v_rec RECORD;
  v_seq INT := 0;
BEGIN
  FOR v_rec IN
    SELECT id
    FROM public.libro_caja_registros
    WHERE tipo_libro = 'CAJA_MENOR'
      AND (soporte_factura IS NULL OR TRIM(soporte_factura) = '')
    ORDER BY fecha ASC, orden_item ASC, created_at ASC
  LOOP
    v_seq := v_seq + 1;
    UPDATE public.libro_caja_registros
    SET soporte_factura = 'RC-HIST-' || LPAD(v_seq::TEXT, 4, '0'),
        tipo_documento_soporte = 'RECIBO_CAJA_POS'
    WHERE id = v_rec.id;
  END LOOP;
END;
$$;

-- 6. Reclasificación Histórica Exacta (Noviembre 2026 en adelante)
-- 6A. Facturas Proveedores (public.compras y compras_detalle)
UPDATE public.compras
SET categoria = 'Hielos', puc_causacion = '6140'
WHERE fecha >= '2026-11-01'
  AND (proveedor ILIKE '%hielo%' OR proveedor ILIKE '%nevado%');

UPDATE public.compras_detalle cd
SET categoria = 'Hielos', puc_costo_gasto = '6140'
FROM public.compras c
WHERE cd.compra_id = c.id
  AND c.fecha >= '2026-11-01'
  AND (c.proveedor ILIKE '%hielo%' OR c.proveedor ILIKE '%nevado%' OR cd.nombre_insumo ILIKE '%hielo%');

UPDATE public.compras
SET categoria = 'Frutas y Verduras', puc_causacion = '6140'
WHERE fecha >= '2026-11-01' AND categoria = 'Verduras y Frutas';

UPDATE public.compras_detalle
SET categoria = 'Frutas y Verduras', puc_costo_gasto = '6140'
WHERE fecha >= '2026-11-01' AND categoria = 'Verduras y Frutas';

UPDATE public.compras
SET categoria = 'Facturación Electrónica Dataico', puc_causacion = '5135'
WHERE fecha >= '2026-11-01' AND proveedor ILIKE '%dataico%';

UPDATE public.compras
SET categoria = 'Seguro del Negocio', puc_causacion = '5130'
WHERE fecha >= '2026-11-01' AND (proveedor ILIKE '%seguros%' OR proveedor ILIKE '%bolivar%');

UPDATE public.compras
SET categoria = 'Quincena / Honorarios SISO (SST)', puc_causacion = '5110'
WHERE fecha >= '2026-11-01' AND proveedor ILIKE '%health care%';

UPDATE public.compras
SET categoria = 'Gas Operativo', puc_causacion = '5235'
WHERE fecha >= '2026-11-01' AND proveedor ILIKE '%gases de occidente%';

UPDATE public.compras
SET categoria = 'Gastos Servicios Públicos', puc_causacion = '5235'
WHERE fecha >= '2026-11-01' AND (proveedor ILIKE '%emcali%' OR proveedor ILIKE '%municipales de cali%' OR proveedor ILIKE '%celsia%');

UPDATE public.compras
SET categoria = 'Gastos de Arrendamiento', puc_causacion = '5220'
WHERE fecha >= '2026-11-01' AND categoria = 'Gastos Arrendamientos';

UPDATE public.compras
SET categoria = 'Nómina GIT Organizacional', puc_causacion = '5235'
WHERE fecha >= '2026-11-01' AND categoria = 'Gastos GIT Organizacional';

UPDATE public.compras
SET categoria = 'Nómina Operativa Restaurante', puc_causacion = '5205'
WHERE fecha >= '2026-11-01' AND categoria = 'Gastos Nómina';

UPDATE public.compras
SET categoria = 'Gastos de Limpieza y Aseo', puc_causacion = '5235'
WHERE fecha >= '2026-11-01' AND numero_factura IN ('FE-20309', 'FE-20169');

UPDATE public.compras
SET categoria = 'Otros Insumos', puc_causacion = '6140'
WHERE fecha >= '2026-11-01' AND categoria = 'Otros Insumos y Servicios';

UPDATE public.compras_detalle
SET categoria = 'Otros Insumos', puc_costo_gasto = '6140'
WHERE fecha >= '2026-11-01' AND categoria = 'Otros Insumos y Servicios';

UPDATE public.compras
SET categoria = 'Gastos Generales y Papelería', puc_causacion = '5195'
WHERE fecha >= '2026-11-01' AND categoria = 'Gastos Generales';

-- 6B. Libro de Caja Menor (Noviembre 2026 en adelante)
-- Hielo en caja menor -> Hielos (Costo Directo 6140)
UPDATE public.libro_caja_registros
SET clasificacion = 'Costo / Insumo',
    categoria = 'Hielos',
    puc_debito = '6140',
    tipo_movimiento_contable = 'COMPRA_INSUMO_CONTADO'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* 'hielo';

-- Dataico y Tigo en caja menor -> Gastos Administrativos (5135)
UPDATE public.libro_caja_registros
SET clasificacion = 'Gasto Administrativo',
    categoria = 'Facturación Electrónica Dataico',
    puc_debito = '5135',
    tipo_movimiento_contable = 'GASTO_ADMIN_CAJA'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* 'dataico';

UPDATE public.libro_caja_registros
SET clasificacion = 'Gasto Administrativo',
    categoria = 'Teléfono Fijo',
    puc_debito = '5135',
    tipo_movimiento_contable = 'GASTO_ADMIN_CAJA'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* '(tigo|tel[eé]fono)';

-- Basura techo -> Limpieza y Aseo (5235)
UPDATE public.libro_caja_registros
SET clasificacion = 'Gasto Operativo',
    categoria = 'Gastos de Limpieza y Aseo',
    puc_debito = '5235',
    tipo_movimiento_contable = 'GASTO_OPERATIVO_CAJA'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND (concepto ~* 'basura' OR categoria = 'Gastos Limpieza');

-- Créditos / Préstamos / Vales -> Cuentas por Cobrar (1325 Socios/Admin, 1305 Clientes, 1365 Empleados)
UPDATE public.libro_caja_registros
SET clasificacion = 'Préstamo / Cuenta por Cobrar',
    categoria = 'CxC Socios y Administradores',
    puc_debito = '1325',
    tipo_movimiento_contable = 'PRESTAMO_ADMIN_SOCIO'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* '(cr[eé]dito|pr[eé]stamo|vale)'
  AND (concepto ~* '(arturo|enith|eliana)' OR COALESCE(descripcion_beneficiario, '') ~* '(arturo|enith|eliana)');

UPDATE public.libro_caja_registros
SET clasificacion = 'Préstamo / Cuenta por Cobrar',
    categoria = 'CxC Clientes',
    puc_debito = '1305',
    tipo_movimiento_contable = 'CREDITO_CLIENTE'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* '(cr[eé]dito|pr[eé]stamo|vale)'
  AND concepto ~* 'espa[ñn]a';

UPDATE public.libro_caja_registros
SET clasificacion = 'Préstamo / Cuenta por Cobrar',
    categoria = 'CxC Empleados (Créditos y Préstamos)',
    puc_debito = '1365',
    tipo_movimiento_contable = 'PRESTAMO_EMPLEADO'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND concepto ~* '(cr[eé]dito|pr[eé]stamo|vale)'
  AND clasificacion <> 'Préstamo / Cuenta por Cobrar';

-- Homologar nombres de insumos y gastos en Caja Menor
UPDATE public.libro_caja_registros SET categoria = 'Frutas y Verduras', puc_debito = '6140'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria IN ('Verduras', 'Verduras y Frutas');

UPDATE public.libro_caja_registros SET categoria = 'Carnes y Proteínas', puc_debito = '6140'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Carnes';

UPDATE public.libro_caja_registros SET categoria = 'Granos y Harinas', puc_debito = '6140'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Grano';

UPDATE public.libro_caja_registros SET categoria = 'Bebidas y Licores', puc_debito = '6140'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Bebidas';

UPDATE public.libro_caja_registros SET categoria = 'Gastos de Mantenimiento y Adecuaciones', puc_debito = '5245'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Gastos Mantenimiento';

UPDATE public.libro_caja_registros SET categoria = 'Gastos de Transporte y Diligencias', puc_debito = '5295'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Gastos Transporte';

UPDATE public.libro_caja_registros SET clasificacion = 'Gasto Administrativo', categoria = 'Gastos Generales y Papelería', puc_debito = '5195'
WHERE fecha >= '2026-11-01' AND tipo_libro = 'CAJA_MENOR' AND categoria = 'Gastos Generales';

-- Turnos / Nómina de Caja Menor: Cocineras y Bodeguero -> MOD (7205), resto -> Nómina Operativa (5205)
UPDATE public.libro_caja_registros
SET categoria = 'Mano de Obra Directa (Cocineras y Bodeguero)',
    puc_debito = '7205',
    tipo_movimiento_contable = 'TURNO_COCINA_MOD'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND clasificacion = 'Turno / Nómina'
  AND (
    concepto ~* '(cocin|parrill|bodeg|aux.*cocin|asador|frito|sopero)'
    OR COALESCE(descripcion_beneficiario, '') ~* '(cocin|parrill|bodeg|asador)'
  );

UPDATE public.libro_caja_registros
SET categoria = 'Nómina Operativa Restaurante',
    puc_debito = '5205',
    tipo_movimiento_contable = 'TURNO_SALON_OPERATIVO'
WHERE fecha >= '2026-11-01'
  AND tipo_libro = 'CAJA_MENOR'
  AND clasificacion = 'Turno / Nómina'
  AND categoria = 'Gastos Nómina';

-- 7. Vincular categoria_contable_id en compras, compras_detalle, libro_caja_registros y catalogo_insumos
UPDATE public.compras c
SET categoria_contable_id = cat.id
FROM public.contabilidad_categorias cat
WHERE LOWER(TRIM(c.categoria)) = LOWER(TRIM(cat.nombre))
  AND c.categoria_contable_id IS NULL;

UPDATE public.compras_detalle cd
SET categoria_contable_id = cat.id
FROM public.contabilidad_categorias cat
WHERE LOWER(TRIM(cd.categoria)) = LOWER(TRIM(cat.nombre))
  AND cd.categoria_contable_id IS NULL;

UPDATE public.libro_caja_registros r
SET categoria_contable_id = cat.id
FROM public.contabilidad_categorias cat
WHERE LOWER(TRIM(r.categoria)) = LOWER(TRIM(cat.nombre))
  AND r.categoria_contable_id IS NULL;

UPDATE public.catalogo_insumos ci
SET categoria_contable_id = cat.id
FROM public.contabilidad_categorias cat
WHERE (
  (ci.nombre ILIKE '%hielo%' AND cat.codigo_slug = 'COSTO_HIELOS')
  OR (ci.categoria ILIKE '%carn%' AND cat.codigo_slug = 'COSTO_CARNES')
  OR (ci.categoria ILIKE '%verdur%' AND cat.codigo_slug = 'COSTO_VERDURAS')
  OR ((ci.categoria ILIKE '%grano%' OR ci.categoria ILIKE '%abarrot%' OR ci.categoria ILIKE '%harin%') AND cat.codigo_slug = 'COSTO_GRANOS')
  OR ((ci.categoria ILIKE '%bebid%' OR ci.categoria ILIKE '%licor%') AND cat.codigo_slug = 'COSTO_BEBIDAS')
  OR ((ci.categoria ILIKE '%desech%' OR ci.categoria ILIKE '%empaq%') AND cat.codigo_slug = 'COSTO_DESECHABLES')
)
AND ci.categoria_contable_id IS NULL;

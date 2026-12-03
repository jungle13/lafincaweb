-- ============================================================================
-- ELIANA SUITE: Contabilidad Colombiana (PUC 4 Dígitos), Motor Tributario DIAN,
-- Gestión Integral de Proveedores, Facturas Proveedores y Comprobantes de Egreso
-- ============================================================================

-- 1. Catálogo Maestro PUC a 4 dígitos
CREATE TABLE IF NOT EXISTS public.puc_cuentas_4d (
  codigo VARCHAR(10) PRIMARY KEY,
  nombre TEXT NOT NULL,
  clase TEXT NOT NULL,
  naturaleza TEXT NOT NULL CHECK (naturaleza IN ('DEBITO', 'CREDITO')),
  estado_financiero TEXT NOT NULL CHECK (estado_financiero IN ('BALANCE', 'RESULTADOS', 'AMBOS')),
  activa BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO public.puc_cuentas_4d (codigo, nombre, clase, naturaleza, estado_financiero) VALUES
  ('1105', 'Caja (General y Caja Menor)', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1110', 'Bancos y Cuentas Digitales', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1305', 'Clientes (Cartera Comercial CxC)', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1325', 'Cuentas por Cobrar a Socios y Administradores', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1355', 'Anticipo de Impuestos y Retenciones a Favor', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1365', 'Cuentas por Cobrar a Trabajadores (Préstamos/Vales)', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1405', 'Inventario de Materias Primas e Insumos', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('1520', 'Maquinaria, Equipo y Utensilios Duraderos', 'ACTIVO', 'DEBITO', 'BALANCE'),
  ('2205', 'Proveedores Nacionales (CxP Insumos)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2335', 'Costos y Gastos por Pagar (Servicios/Arriendo/GIT)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2365', 'Retención en la Fuente por Pagar (F.350)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2368', 'Impuesto de Industria y Comercio Retenido (ReteICA)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2408', 'IVA por Pagar', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2495', 'Impoconsumo por Pagar (8%)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2505', 'Salarios y Turnos por Pagar', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('2805', 'Ingresos Recibidos para Terceros (Propinas)', 'PASIVO', 'CREDITO', 'BALANCE'),
  ('3105', 'Capital / Aportes Sociales', 'PATRIMONIO', 'CREDITO', 'BALANCE'),
  ('3605', 'Utilidad o Pérdida del Ejercicio', 'PATRIMONIO', 'CREDITO', 'BALANCE'),
  ('4140', 'Actividades de Restaurantes y Cafeterías', 'INGRESO', 'CREDITO', 'RESULTADOS'),
  ('4175', 'Devoluciones y Descuentos en Ventas', 'INGRESO', 'DEBITO', 'RESULTADOS'),
  ('5105', 'Gastos de Personal Administración / Caja / Vigilancia', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5120', 'Arrendamientos', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5135', 'Servicios Públicos, Temporales (GIT) y Tecnología', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5145', 'Mantenimiento y Reparaciones', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5195', 'Diversos (Aseo, Papelería, Materiales No-Cocina)', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5205', 'Gastos de Personal Ventas, Salón y Domicilios', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('5305', 'Gastos Financieros y Comisiones Datáfono', 'GASTO', 'DEBITO', 'RESULTADOS'),
  ('6140', 'Costo de Ventas — Insumos de Cocina y Bebidas', 'COSTO', 'DEBITO', 'RESULTADOS'),
  ('7205', 'Costo Mano de Obra Directa — Turnos Cocina', 'COSTO', 'DEBITO', 'RESULTADOS')
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  clase = EXCLUDED.clase,
  naturaleza = EXCLUDED.naturaleza,
  estado_financiero = EXCLUDED.estado_financiero;

-- 2. Perfil Tributario de la Empresa (empresa_config)
ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS razon_social TEXT,
  ADD COLUMN IF NOT EXISTS digito_verificacion TEXT,
  ADD COLUMN IF NOT EXISTS tipo_persona TEXT NOT NULL DEFAULT 'JURIDICA',
  ADD COLUMN IF NOT EXISTS regimen_tributario TEXT NOT NULL DEFAULT 'RESPONSABLE_INC',
  ADD COLUMN IF NOT EXISTS es_agente_retenedor BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS iva_compras_mayor_valor_costo BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS uvt_vigente NUMERIC(12,2) NOT NULL DEFAULT 49799,
  ADD COLUMN IF NOT EXISTS tarifa_reteica_por_mil NUMERIC(6,3) NOT NULL DEFAULT 6.9,
  ADD COLUMN IF NOT EXISTS capital_inicial_patrimonio NUMERIC(14,2) NOT NULL DEFAULT 0;

-- 3. Ficha Completa + Perfil Tributario en Proveedores
ALTER TABLE public.proveedores
  ADD COLUMN IF NOT EXISTS tipo_documento TEXT NOT NULL DEFAULT 'NIT',
  ADD COLUMN IF NOT EXISTS numero_documento TEXT,
  ADD COLUMN IF NOT EXISTS digito_verificacion TEXT,
  ADD COLUMN IF NOT EXISTS tipo_persona TEXT NOT NULL DEFAULT 'JURIDICA',
  ADD COLUMN IF NOT EXISTS regimen_tributario TEXT NOT NULL DEFAULT 'RESPONSABLE_IVA',
  ADD COLUMN IF NOT EXISTS declarante_renta BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS rut_nit TEXT,
  ADD COLUMN IF NOT EXISTS telefono TEXT,
  ADD COLUMN IF NOT EXISTS celular_contacto TEXT,
  ADD COLUMN IF NOT EXISTS persona_contacto TEXT,
  ADD COLUMN IF NOT EXISTS correo TEXT,
  ADD COLUMN IF NOT EXISTS direccion TEXT,
  ADD COLUMN IF NOT EXISTS ciudad TEXT DEFAULT 'Cali',
  ADD COLUMN IF NOT EXISTS banco TEXT,
  ADD COLUMN IF NOT EXISTS tipo_cuenta TEXT,
  ADD COLUMN IF NOT EXISTS numero_cuenta TEXT,
  ADD COLUMN IF NOT EXISTS condicion_pago TEXT DEFAULT 'CONTADO',
  ADD COLUMN IF NOT EXISTS descripcion TEXT,
  ADD COLUMN IF NOT EXISTS puc_pasivo_default TEXT DEFAULT '2205';

UPDATE public.proveedores
SET rut_nit = COALESCE(NULLIF(rut_nit, ''), CASE WHEN nit_telefono ~ '[0-9]{6,}' THEN nit_telefono ELSE NULL END),
    telefono = COALESCE(NULLIF(telefono, ''), CASE WHEN nit_telefono ~ '^3[0-9]{9}$' THEN nit_telefono ELSE NULL END)
WHERE nit_telefono IS NOT NULL AND nit_telefono <> '';

-- 4. Perfil Tributario básico en Clientes POS y CRM B2B
ALTER TABLE public.pos_clientes
  ADD COLUMN IF NOT EXISTS tipo_documento TEXT DEFAULT 'CC',
  ADD COLUMN IF NOT EXISTS numero_documento TEXT,
  ADD COLUMN IF NOT EXISTS digito_verificacion TEXT,
  ADD COLUMN IF NOT EXISTS tipo_persona TEXT DEFAULT 'NATURAL',
  ADD COLUMN IF NOT EXISTS regimen_tributario TEXT DEFAULT 'NO_RESPONSABLE_IVA';

ALTER TABLE public.crm_clientes_b2b
  ADD COLUMN IF NOT EXISTS tipo_documento TEXT DEFAULT 'NIT',
  ADD COLUMN IF NOT EXISTS numero_documento TEXT,
  ADD COLUMN IF NOT EXISTS digito_verificacion TEXT,
  ADD COLUMN IF NOT EXISTS tipo_persona TEXT DEFAULT 'JURIDICA',
  ADD COLUMN IF NOT EXISTS regimen_tributario TEXT DEFAULT 'RESPONSABLE_IVA';

-- 5. Columnas Fiscales y PUC en Compras y Compras Detalle
ALTER TABLE public.compras
  ADD COLUMN IF NOT EXISTS tipo_documento TEXT NOT NULL DEFAULT 'FACTURA_ELECTRONICA',
  ADD COLUMN IF NOT EXISTS subtotal_base NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS valor_iva NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valor_inc NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS descuento_nc NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retefuente_pct NUMERIC(6,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valor_retefuente NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reteica_pct NUMERIC(6,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valor_reteica NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS puc_causacion TEXT NOT NULL DEFAULT '6140',
  ADD COLUMN IF NOT EXISTS puc_pasivo TEXT NOT NULL DEFAULT '2205';

ALTER TABLE public.compras_detalle
  ADD COLUMN IF NOT EXISTS puc_costo_gasto TEXT NOT NULL DEFAULT '6140';

-- 6. Columnas Contables PUC en Libro de Caja Registros
ALTER TABLE public.libro_caja_registros
  ADD COLUMN IF NOT EXISTS tipo_movimiento_contable TEXT,
  ADD COLUMN IF NOT EXISTS puc_debito TEXT,
  ADD COLUMN IF NOT EXISTS puc_credito TEXT DEFAULT '1105',
  ADD COLUMN IF NOT EXISTS tercero_nombre TEXT,
  ADD COLUMN IF NOT EXISTS tercero_tipo TEXT,
  ADD COLUMN IF NOT EXISTS compra_id UUID REFERENCES public.compras(id) ON DELETE SET NULL;

-- 7. Tablas de Comprobantes de Egreso (Cuentas por Pagar)
CREATE TABLE IF NOT EXISTS public.comprobantes_egreso (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consecutivo TEXT NOT NULL UNIQUE,
  fecha_pago DATE NOT NULL DEFAULT CURRENT_DATE,
  proveedor_id UUID REFERENCES public.proveedores(id) ON DELETE SET NULL,
  proveedor_nombre TEXT NOT NULL,
  medio_pago TEXT NOT NULL DEFAULT 'TRANSFERENCIA',
  puc_origen_fondos TEXT NOT NULL DEFAULT '1110',
  banco_cuenta TEXT,
  referencia_pago TEXT,
  valor_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  observaciones TEXT,
  soporte_archivo TEXT,
  estado TEXT NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO', 'ANULADO')),
  motivo_anulacion TEXT,
  usuario TEXT DEFAULT 'ADMIN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.comprobante_egreso_facturas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  comprobante_id UUID NOT NULL REFERENCES public.comprobantes_egreso(id) ON DELETE CASCADE,
  compra_id UUID NOT NULL REFERENCES public.compras(id) ON DELETE CASCADE,
  puc_pasivo_debitado TEXT NOT NULL DEFAULT '2205',
  monto_aplicado NUMERIC(14,2) NOT NULL CHECK (monto_aplicado > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (comprobante_id, compra_id)
);

CREATE INDEX IF NOT EXISTS idx_ce_facturas_compra ON public.comprobante_egreso_facturas(compra_id);
CREATE INDEX IF NOT EXISTS idx_ce_fecha ON public.comprobantes_egreso(fecha_pago);

-- 8. Función de recálculo automático del estado de pago de una factura
CREATE OR REPLACE FUNCTION public.fn_recalcular_estado_pago_compra(p_compra_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_valor_total NUMERIC(14,2) := 0;
  v_total_pagado NUMERIC(14,2) := 0;
  v_max_fecha DATE;
  v_comprobantes TEXT;
  v_estado TEXT := 'PENDIENTE';
BEGIN
  SELECT COALESCE(valor_total, 0) INTO v_valor_total
  FROM public.compras WHERE id = p_compra_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT
    COALESCE(SUM(cef.monto_aplicado), 0),
    MAX(ce.fecha_pago),
    NULLIF(STRING_AGG(DISTINCT ce.consecutivo, ', ' ORDER BY ce.consecutivo), '')
  INTO v_total_pagado, v_max_fecha, v_comprobantes
  FROM public.comprobante_egreso_facturas cef
  JOIN public.comprobantes_egreso ce ON ce.id = cef.comprobante_id
  WHERE cef.compra_id = p_compra_id AND ce.estado = 'ACTIVO';

  IF v_total_pagado <= 0 THEN
    IF v_valor_total <= 0 THEN
      v_estado := 'PAGADO';
    ELSE
      v_estado := 'PENDIENTE';
    END IF;
    v_total_pagado := 0;
  ELSIF v_total_pagado >= (v_valor_total - 1) THEN
    v_estado := 'PAGADO';
  ELSE
    v_estado := 'PARCIAL';
  END IF;

  UPDATE public.compras
  SET valor_pagado = v_total_pagado,
      estado_pago = v_estado,
      fecha_pago = CASE WHEN v_total_pagado > 0 THEN v_max_fecha ELSE NULL END,
      comprobante_egreso = CASE WHEN v_total_pagado > 0 THEN v_comprobantes ELSE NULL END
  WHERE id = p_compra_id;
END;
$$;

-- 9. RPC atómico para registrar un Comprobante de Egreso (1 o múltiples facturas)
CREATE OR REPLACE FUNCTION public.rpc_registrar_comprobante_egreso(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_consecutivo TEXT := NULLIF(TRIM(COALESCE(p_payload->>'consecutivo', '')), '');
  v_fecha_pago DATE := COALESCE(NULLIF(p_payload->>'fecha_pago', '')::DATE, CURRENT_DATE);
  v_proveedor_id UUID := NULLIF(p_payload->>'proveedor_id', '')::UUID;
  v_proveedor_nombre TEXT := TRIM(COALESCE(p_payload->>'proveedor_nombre', ''));
  v_medio_pago TEXT := UPPER(COALESCE(NULLIF(p_payload->>'medio_pago', ''), 'TRANSFERENCIA'));
  v_puc_origen TEXT := COALESCE(NULLIF(p_payload->>'puc_origen_fondos', ''), CASE WHEN v_medio_pago = 'EFECTIVO' THEN '1105' ELSE '1110' END);
  v_banco TEXT := NULLIF(TRIM(COALESCE(p_payload->>'banco_cuenta', '')), '');
  v_ref TEXT := NULLIF(TRIM(COALESCE(p_payload->>'referencia_pago', '')), '');
  v_obs TEXT := NULLIF(TRIM(COALESCE(p_payload->>'observaciones', '')), '');
  v_soporte TEXT := NULLIF(TRIM(COALESCE(p_payload->>'soporte_archivo', '')), '');
  v_usuario TEXT := COALESCE(NULLIF(TRIM(p_payload->>'usuario'), ''), 'ADMIN');
  v_ce_id UUID;
  v_total_ce NUMERIC(14,2) := 0;
  v_max_num INT := 0;
  v_item JSONB;
  v_compra_rec RECORD;
  v_monto NUMERIC(14,2);
  v_saldo_actual NUMERIC(14,2);
BEGIN
  IF jsonb_typeof(p_payload->'facturas') <> 'array' OR jsonb_array_length(p_payload->'facturas') = 0 THEN
    RAISE EXCEPTION 'Debe seleccionar al menos una factura para el Comprobante de Egreso.';
  END IF;

  IF v_consecutivo IS NULL THEN
    SELECT COALESCE(MAX(NULLIF(REGEXP_REPLACE(consecutivo, '[^0-9]', '', 'g'), '')::INT), 3955)
    INTO v_max_num FROM public.comprobantes_egreso;
    v_consecutivo := 'CE-' || LPAD((v_max_num + 1)::TEXT, 4, '0');
  END IF;

  INSERT INTO public.comprobantes_egreso (
    consecutivo, fecha_pago, proveedor_id, proveedor_nombre,
    medio_pago, puc_origen_fondos, banco_cuenta, referencia_pago,
    valor_total, observaciones, soporte_archivo, estado, usuario
  ) VALUES (
    v_consecutivo, v_fecha_pago, v_proveedor_id, COALESCE(NULLIF(v_proveedor_nombre, ''), 'Proveedor'),
    v_medio_pago, v_puc_origen, v_banco, v_ref,
    0, v_obs, v_soporte, 'ACTIVO', v_usuario
  )
  RETURNING id INTO v_ce_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'facturas')
  LOOP
    SELECT * INTO v_compra_rec
    FROM public.compras
    WHERE id = (v_item->>'compra_id')::UUID
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Factura no encontrada: %', v_item->>'compra_id';
    END IF;

    v_monto := ROUND(COALESCE((v_item->>'monto_aplicado')::NUMERIC, 0), 2);
    IF v_monto <= 0 THEN
      RAISE EXCEPTION 'El monto aplicado debe ser mayor a 0 para la factura %.', v_compra_rec.numero_factura;
    END IF;

    v_saldo_actual := GREATEST(0, COALESCE(v_compra_rec.valor_total, 0) - COALESCE(v_compra_rec.valor_pagado, 0));
    IF v_monto > v_saldo_actual + 5 THEN
      RAISE EXCEPTION 'El monto ($%) excede el saldo pendiente ($%) de la factura %.', v_monto, v_saldo_actual, v_compra_rec.numero_factura;
    END IF;

    INSERT INTO public.comprobante_egreso_facturas (
      comprobante_id, compra_id, puc_pasivo_debitado, monto_aplicado
    ) VALUES (
      v_ce_id, v_compra_rec.id, COALESCE(v_compra_rec.puc_pasivo, '2205'), v_monto
    );

    v_total_ce := v_total_ce + v_monto;
    PERFORM public.fn_recalcular_estado_pago_compra(v_compra_rec.id);

    IF v_proveedor_nombre = '' THEN
      v_proveedor_nombre := v_compra_rec.proveedor;
    END IF;
  END LOOP;

  UPDATE public.comprobantes_egreso
  SET valor_total = v_total_ce,
      proveedor_nombre = COALESCE(NULLIF(v_proveedor_nombre, ''), proveedor_nombre),
      updated_at = NOW()
  WHERE id = v_ce_id;

  RETURN jsonb_build_object(
    'id', v_ce_id,
    'consecutivo', v_consecutivo,
    'valor_total', v_total_ce
  );
END;
$$;

-- 10. RPC para anular un Comprobante de Egreso y revertir saldos de facturas
CREATE OR REPLACE FUNCTION public.rpc_anular_comprobante_egreso(p_comprobante_id UUID, p_motivo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ce RECORD;
  v_fac RECORD;
BEGIN
  SELECT * INTO v_ce FROM public.comprobantes_egreso WHERE id = p_comprobante_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Comprobante de Egreso no encontrado.';
  END IF;
  IF v_ce.estado = 'ANULADO' THEN
    RETURN jsonb_build_object('ok', true, 'already_annulled', true);
  END IF;

  UPDATE public.comprobantes_egreso
  SET estado = 'ANULADO',
      motivo_anulacion = COALESCE(NULLIF(TRIM(p_motivo), ''), 'Anulado por administrador'),
      updated_at = NOW()
  WHERE id = p_comprobante_id;

  FOR v_fac IN SELECT compra_id FROM public.comprobante_egreso_facturas WHERE comprobante_id = p_comprobante_id
  LOOP
    PERFORM public.fn_recalcular_estado_pago_compra(v_fac.compra_id);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'id', p_comprobante_id, 'consecutivo', v_ce.consecutivo);
END;
$$;

-- 11. Backfill PUC en compras, compras_detalle y libro_caja_registros
UPDATE public.compras_detalle
SET puc_costo_gasto = CASE
  WHEN categoria IN ('Carnes y Proteínas', 'Verduras y Frutas', 'Granos y Harinas', 'Bebidas y Licores', 'Desechables y Empaques', 'Otros Insumos y Servicios') THEN '6140'
  WHEN categoria = 'Gastos Arrendamientos' THEN '5120'
  WHEN categoria IN ('Gastos Servicios Públicos', 'Gastos GIT Organizacional') THEN '5135'
  WHEN categoria = 'Gastos Mantenimiento' THEN '5145'
  WHEN categoria = 'Gastos Nómina' THEN '5105'
  WHEN categoria = 'Gastos Generales' THEN '5195'
  ELSE '6140'
END;

UPDATE public.compras
SET subtotal_base = COALESCE(subtotal_base, valor_total),
    puc_causacion = CASE
      WHEN categoria IN ('Carnes y Proteínas', 'Verduras y Frutas', 'Granos y Harinas', 'Bebidas y Licores', 'Desechables y Empaques', 'Otros Insumos y Servicios') THEN '6140'
      WHEN categoria = 'Gastos Arrendamientos' THEN '5120'
      WHEN categoria IN ('Gastos Servicios Públicos', 'Gastos GIT Organizacional') THEN '5135'
      WHEN categoria = 'Gastos Mantenimiento' THEN '5145'
      WHEN categoria = 'Gastos Nómina' THEN '5105'
      WHEN categoria = 'Gastos Generales' THEN '5195'
      ELSE '6140'
    END,
    puc_pasivo = CASE
      WHEN categoria IN ('Gastos Arrendamientos', 'Gastos Servicios Públicos', 'Gastos GIT Organizacional', 'Gastos Mantenimiento', 'Gastos Nómina', 'Gastos Generales') THEN '2335'
      ELSE '2205'
    END;

UPDATE public.libro_caja_registros
SET
  tipo_movimiento_contable = CASE
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' AND LOWER(COALESCE(descripcion_beneficiario, '') || ' ' || concepto) ~ '(arturo|eliana|jackeline|admin|socio)' THEN 'PRESTAMO_ADMIN_SOCIO'
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' THEN 'PRESTAMO_EMPLEADO'
    WHEN clasificacion = 'Turno / Nómina' AND LOWER(COALESCE(descripcion_beneficiario, '') || ' ' || concepto) ~ '(cocina|olga|martha|marta|parrilla)' THEN 'TURNO_COCINA'
    WHEN clasificacion = 'Turno / Nómina' THEN 'TURNO_SALON_OPERACION'
    WHEN clasificacion = 'Costo / Insumo' THEN 'INSUMO_COCINA'
    WHEN LOWER(categoria) LIKE '%mantenimiento%' THEN 'MANTENIMIENTO_EQUIPO'
    ELSE 'MATERIAL_RESTAURANTE'
  END,
  puc_debito = CASE
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' AND LOWER(COALESCE(descripcion_beneficiario, '') || ' ' || concepto) ~ '(arturo|eliana|jackeline|admin|socio)' THEN '1325'
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' THEN '1365'
    WHEN clasificacion = 'Turno / Nómina' AND LOWER(COALESCE(descripcion_beneficiario, '') || ' ' || concepto) ~ '(cocina|olga|martha|marta|parrilla)' THEN '7205'
    WHEN clasificacion = 'Turno / Nómina' THEN '5205'
    WHEN clasificacion = 'Costo / Insumo' THEN '6140'
    WHEN LOWER(categoria) LIKE '%mantenimiento%' THEN '5145'
    ELSE '5195'
  END,
  puc_credito = '1105',
  tercero_nombre = COALESCE(tercero_nombre, NULLIF(TRIM(proveedor_fuente), ''), 'Varios'),
  tercero_tipo = CASE
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' AND LOWER(COALESCE(descripcion_beneficiario, '') || ' ' || concepto) ~ '(arturo|eliana|jackeline|admin|socio)' THEN 'SOCIO_ADMIN'
    WHEN LOWER(concepto) ~ '(pr[eé]stamo|vale|cr[eé]dito|anticipo)' OR clasificacion = 'Turno / Nómina' THEN 'EMPLEADO'
    ELSE 'PROVEEDOR'
  END
WHERE tipo_movimiento_contable IS NULL;

-- 12. Backfill de Comprobantes de Egreso desde compras ya pagadas/parciales (cuando la tabla está vacía)
DO $$
DECLARE
  v_count INT;
  v_grp RECORD;
  v_ce_id UUID;
  v_consec TEXT;
  v_seq INT := 1;
BEGIN
  SELECT COUNT(*) INTO v_count FROM public.comprobantes_egreso;
  IF v_count = 0 THEN
    FOR v_grp IN
      WITH base AS (
        SELECT
          id,
          COALESCE(NULLIF(TRIM(comprobante_egreso), ''), 'CE-HIST-' || LEFT(id::TEXT, 8)) AS raw_ce,
          COALESCE(fecha_pago, fecha) AS f_pago,
          proveedor,
          valor_pagado
        FROM public.compras
        WHERE estado_pago IN ('PAGADO', 'PARCIAL') AND valor_pagado > 0
      )
      SELECT
        raw_ce,
        f_pago,
        MIN(proveedor) AS prov_nombre,
        SUM(valor_pagado) AS total_pag,
        ARRAY_AGG(id) AS compra_ids
      FROM base
      GROUP BY raw_ce, f_pago
      ORDER BY f_pago, raw_ce
    LOOP
      v_consec := v_grp.raw_ce;
      WHILE EXISTS (SELECT 1 FROM public.comprobantes_egreso WHERE consecutivo = v_consec) LOOP
        v_seq := v_seq + 1;
        v_consec := v_grp.raw_ce || '-' || v_seq;
      END LOOP;

      INSERT INTO public.comprobantes_egreso (
        consecutivo, fecha_pago, proveedor_nombre, medio_pago,
        puc_origen_fondos, valor_total, observaciones, estado, usuario
      ) VALUES (
        v_consec, v_grp.f_pago, v_grp.prov_nombre, 'TRANSFERENCIA',
        '1110', v_grp.total_pag, 'Migrado automáticamente desde histórico de compras', 'ACTIVO', 'SISTEMA'
      )
      RETURNING id INTO v_ce_id;

      INSERT INTO public.comprobante_egreso_facturas (comprobante_id, compra_id, puc_pasivo_debitado, monto_aplicado)
      SELECT v_ce_id, c.id, COALESCE(c.puc_pasivo, '2205'), c.valor_pagado
      FROM public.compras c
      WHERE c.id = ANY(v_grp.compra_ids) AND c.valor_pagado > 0;
    END LOOP;
  END IF;
END;
$$;

-- 13. Vista Unificada de Asientos Contables (PUC 4 Dígitos)
CREATE OR REPLACE VIEW public.vw_asientos_contables_puc4d AS
-- Ventas POS: Crédito a 4140 (Ingreso Neto), 2495 (Impoconsumo), 2805 (Propinas)
SELECT
  o.fecha,
  o.periodo_id,
  'VENTAS_POS'::TEXT AS modulo_origen,
  o.consecutivo AS documento_ref,
  COALESCE(NULLIF(o.cliente_nombre, ''), 'Consumidor Final') AS tercero,
  '4140'::TEXT AS cuenta_puc,
  0::NUMERIC(14,2) AS debito,
  GREATEST(0, COALESCE(o.gran_total, 0) - COALESCE(o.propina, 0) - COALESCE(o.impoconsumo, 0))::NUMERIC(14,2) AS credito,
  'Ingreso por ventas POS ' || o.consecutivo AS descripcion
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO'
UNION ALL
SELECT
  o.fecha,
  o.periodo_id,
  'VENTAS_POS',
  o.consecutivo,
  COALESCE(NULLIF(o.cliente_nombre, ''), 'Consumidor Final'),
  '2495',
  0::NUMERIC(14,2),
  COALESCE(o.impoconsumo, 0)::NUMERIC(14,2),
  'Impoconsumo 8% generado en ' || o.consecutivo
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO' AND COALESCE(o.impoconsumo, 0) > 0
UNION ALL
SELECT
  o.fecha,
  o.periodo_id,
  'VENTAS_POS',
  o.consecutivo,
  COALESCE(NULLIF(o.mesero_nombre, ''), 'Personal Servicio'),
  '2805',
  0::NUMERIC(14,2),
  COALESCE(o.propina, 0)::NUMERIC(14,2),
  'Propina recaudada para terceros en ' || o.consecutivo
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO' AND COALESCE(o.propina, 0) > 0
UNION ALL
-- Ventas POS: Débito a 1105 (Efectivo), 1110 (Datáfono/Transf), 1305 (Crédito)
SELECT
  o.fecha, o.periodo_id, 'VENTAS_POS', o.consecutivo,
  COALESCE(NULLIF(o.cliente_nombre, ''), 'Consumidor Final'), '1105',
  COALESCE(o.pago_efectivo, 0)::NUMERIC(14,2), 0::NUMERIC(14,2),
  'Recaudo efectivo POS ' || o.consecutivo
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO' AND COALESCE(o.pago_efectivo, 0) > 0
UNION ALL
SELECT
  o.fecha, o.periodo_id, 'VENTAS_POS', o.consecutivo,
  COALESCE(NULLIF(o.cliente_nombre, ''), 'Consumidor Final'), '1110',
  (COALESCE(o.pago_datafono, 0) + COALESCE(o.pago_transferencia, 0))::NUMERIC(14,2), 0::NUMERIC(14,2),
  'Recaudo bancos/datáfono POS ' || o.consecutivo
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO' AND (COALESCE(o.pago_datafono, 0) + COALESCE(o.pago_transferencia, 0)) > 0
UNION ALL
SELECT
  o.fecha, o.periodo_id, 'VENTAS_POS', o.consecutivo,
  COALESCE(NULLIF(o.cliente_nombre, ''), 'Cliente Crédito'), '1305',
  COALESCE(o.pago_credito, 0)::NUMERIC(14,2), 0::NUMERIC(14,2),
  'Venta a crédito CxC ' || o.consecutivo
FROM public.pos_ordenes o
WHERE o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO' AND COALESCE(o.pago_credito, 0) > 0
UNION ALL
-- Facturas Proveedores (Causación): Débito Costo/Gasto (puc_causacion) vs Crédito CxP (puc_pasivo) + Retenciones (2365/2368)
SELECT
  c.fecha, c.periodo_id, 'FACTURAS_PROVEEDORES', COALESCE(c.numero_factura, 'S/N'),
  c.proveedor, COALESCE(c.puc_causacion, '6140'),
  (COALESCE(c.valor_total, 0) + COALESCE(c.valor_retefuente, 0) + COALESCE(c.valor_reteica, 0))::NUMERIC(14,2), 0::NUMERIC(14,2),
  'Causación factura ' || COALESCE(c.numero_factura, 'S/N') || ' (' || COALESCE(c.categoria, '') || ')'
FROM public.compras c
WHERE COALESCE(c.valor_total, 0) > 0
UNION ALL
SELECT
  c.fecha, c.periodo_id, 'FACTURAS_PROVEEDORES', COALESCE(c.numero_factura, 'S/N'),
  c.proveedor, COALESCE(c.puc_pasivo, '2205'),
  0::NUMERIC(14,2), COALESCE(c.valor_total, 0)::NUMERIC(14,2),
  'Cuenta por pagar factura ' || COALESCE(c.numero_factura, 'S/N')
FROM public.compras c
WHERE COALESCE(c.valor_total, 0) > 0
UNION ALL
SELECT
  c.fecha, c.periodo_id, 'FACTURAS_PROVEEDORES', COALESCE(c.numero_factura, 'S/N'),
  c.proveedor, '2365',
  0::NUMERIC(14,2), COALESCE(c.valor_retefuente, 0)::NUMERIC(14,2),
  'Retención en la fuente practicada ' || COALESCE(c.numero_factura, 'S/N')
FROM public.compras c
WHERE COALESCE(c.valor_retefuente, 0) > 0
UNION ALL
SELECT
  c.fecha, c.periodo_id, 'FACTURAS_PROVEEDORES', COALESCE(c.numero_factura, 'S/N'),
  c.proveedor, '2368',
  0::NUMERIC(14,2), COALESCE(c.valor_reteica, 0)::NUMERIC(14,2),
  'ReteICA practicado ' || COALESCE(c.numero_factura, 'S/N')
FROM public.compras c
WHERE COALESCE(c.valor_reteica, 0) > 0
UNION ALL
-- Comprobantes de Egreso: Débito Pasivo (2205/2335) vs Crédito Efectivo/Bancos (1105/1110)
SELECT
  ce.fecha_pago, 'per-' || to_char(ce.fecha_pago, 'YYYY-MM'), 'COMPROBANTES_EGRESO', ce.consecutivo,
  ce.proveedor_nombre, cef.puc_pasivo_debitado,
  cef.monto_aplicado::NUMERIC(14,2), 0::NUMERIC(14,2),
  'Cancelación/abono CxP con ' || ce.consecutivo
FROM public.comprobantes_egreso ce
JOIN public.comprobante_egreso_facturas cef ON cef.comprobante_id = ce.id
WHERE ce.estado = 'ACTIVO'
UNION ALL
SELECT
  ce.fecha_pago, 'per-' || to_char(ce.fecha_pago, 'YYYY-MM'), 'COMPROBANTES_EGRESO', ce.consecutivo,
  ce.proveedor_nombre, ce.puc_origen_fondos,
  0::NUMERIC(14,2), ce.valor_total::NUMERIC(14,2),
  'Desembolso ' || ce.medio_pago || ' ' || ce.consecutivo
FROM public.comprobantes_egreso ce
WHERE ce.estado = 'ACTIVO'
UNION ALL
-- Libro de Caja Menor (sin duplicar abonos a facturas que ya generan CE)
SELECT
  r.fecha, r.periodo_id, 'LIBRO_CAJA', COALESCE(r.soporte_factura, 'Caja Menor'),
  COALESCE(r.tercero_nombre, r.proveedor_fuente, 'Varios'), COALESCE(r.puc_debito, '5195'),
  r.valor_pagado::NUMERIC(14,2), 0::NUMERIC(14,2),
  r.concepto || COALESCE(' — ' || r.descripcion_beneficiario, '')
FROM public.libro_caja_registros r
WHERE r.tipo_libro = 'CAJA_MENOR' AND r.compra_id IS NULL AND COALESCE(r.valor_pagado, 0) > 0
UNION ALL
SELECT
  r.fecha, r.periodo_id, 'LIBRO_CAJA', COALESCE(r.soporte_factura, 'Caja Menor'),
  COALESCE(r.tercero_nombre, r.proveedor_fuente, 'Varios'), COALESCE(r.puc_credito, '1105'),
  0::NUMERIC(14,2), r.valor_pagado::NUMERIC(14,2),
  'Salida caja menor: ' || r.concepto
FROM public.libro_caja_registros r
WHERE r.tipo_libro = 'CAJA_MENOR' AND r.compra_id IS NULL AND COALESCE(r.valor_pagado, 0) > 0;

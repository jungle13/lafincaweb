-- ==============================================================================
-- MIGRACIÓN: Modularización Multi-Empresa (White-Label 100% DB-Driven)
-- Fecha: 2026-12-08
-- Objetivo:
--   1. Ampliar public.empresa_config con metadatos fiscales, giro de negocio,
--      plantillas CRM/Ticket y opciones de menú compuesto configurables en BD.
--   2. Preservar en el registro id = 1 los datos operativos actuales del tenant
--      sin depender de constantes quemadas en código fuente.
--   3. Desacoplar 'POS La Finca Tiempo Real' en rpc_facturar_orden para usar
--      dinámicamente empresa_config.pos_nombre.
-- ==============================================================================

ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS razon_social TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS giro_negocio TEXT NOT NULL DEFAULT 'RESTAURANTE',
  ADD COLUMN IF NOT EXISTS lema_fiscal TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS mensaje_pie_ticket TEXT NOT NULL DEFAULT 'Gracias por su compra',
  ADD COLUMN IF NOT EXISTS saludo_whatsapp_crm TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS habilitar_menu_compuesto BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS opciones_principio_menu JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS logo_empresa_claro_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS logo_empresa_oscuro_url TEXT NOT NULL DEFAULT '';

-- Asegurar fila base id = 1 y poblar campos vacíos con los datos vigentes del restaurante
-- (solo si el campo está vacío o genérico, preservando personalizaciones ya guardadas).
INSERT INTO public.empresa_config (id, nombre_comercial, razon_social, pos_nombre, subtitulo, nit, direccion)
VALUES (1, 'CHOCLOS Y ASADOS LA FINCA', 'RESTAURANTE CHOCLOS Y ASADOS LA FINCA S.A.S.', 'ELIANA POS', 'Sistema de Gestión y Costeo', '901.364.338-4', 'CARRERA 72 No. 13-04')
ON CONFLICT (id) DO NOTHING;

UPDATE public.empresa_config
SET
  nombre_comercial = CASE WHEN COALESCE(NULLIF(TRIM(nombre_comercial), ''), 'ELIANA') IN ('ELIANA', 'MI EMPRESA') THEN 'CHOCLOS Y ASADOS LA FINCA' ELSE nombre_comercial END,
  razon_social = CASE WHEN COALESCE(TRIM(razon_social), '') = '' THEN 'RESTAURANTE CHOCLOS Y ASADOS LA FINCA S.A.S.' ELSE razon_social END,
  nit = CASE WHEN COALESCE(TRIM(nit), '') = '' THEN '901.364.338-4' ELSE nit END,
  direccion = CASE WHEN COALESCE(TRIM(direccion), '') = '' THEN 'CARRERA 72 No. 13-04' ELSE direccion END,
  lema_fiscal = CASE WHEN COALESCE(TRIM(lema_fiscal), '') = '' THEN 'RESPONSABLE IMPUESTO AL CONSUMO' ELSE lema_fiscal END,
  saludo_whatsapp_crm = CASE
    WHEN COALESCE(TRIM(saludo_whatsapp_crm), '') = ''
      THEN 'Hola {cliente}, te saludamos de {empresa}. Compartimos nuestro catálogo y menú para pedidos y eventos.'
    ELSE saludo_whatsapp_crm
  END,
  opciones_principio_menu = CASE
    WHEN opciones_principio_menu IS NULL OR jsonb_array_length(opciones_principio_menu) = 0
      THEN '["Frijoles","Lentejas","Garbanzos","Arvejas","Spaguetti","Tallarin de carne","Maduro con queso","Maduro asado","Papa salada","Verdura fria","Verdura caliente","Papas a la francesa","Brócoli al vapor"]'::jsonb
    ELSE opciones_principio_menu
  END,
  updated_at = NOW()
WHERE id = 1;

-- Desacoplar 'POS La Finca Tiempo Real' en rpc_facturar_orden preservando su firma y cuerpo actual
DO $$
DECLARE
  v_oid oid;
  v_def text;
  v_new_def text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'rpc_facturar_orden'
  LIMIT 1;

  IF v_oid IS NOT NULL THEN
    v_def := pg_get_functiondef(v_oid);
    IF position('''POS La Finca Tiempo Real''' in v_def) > 0 THEN
      v_new_def := replace(
        v_def,
        '''POS La Finca Tiempo Real''',
        'COALESCE(NULLIF(TRIM((SELECT pos_nombre FROM public.empresa_config WHERE id = 1)), ''''), ''ELIANA POS'') || '' Tiempo Real'''
      );
      EXECUTE v_new_def;
    END IF;
  END IF;
END $$;

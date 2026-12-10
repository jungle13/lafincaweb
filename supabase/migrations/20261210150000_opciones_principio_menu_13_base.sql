-- Actualiza las 13 opciones rápidas de principio del Menú del Día y asegura encabezado comercial en empresa_config
UPDATE public.empresa_config
SET
  nombre_comercial = CASE
    WHEN COALESCE(BTRIM(nombre_comercial), '') IN ('', 'ELIANA') THEN 'CHOCLOS Y ASADOS LA FINCA'
    ELSE nombre_comercial
  END,
  razon_social = CASE
    WHEN COALESCE(BTRIM(razon_social), '') IN ('', 'ELIANA') THEN 'CHOCLOS Y ASADOS LA FINCA'
    ELSE razon_social
  END,
  nit = CASE
    WHEN COALESCE(BTRIM(nit), '') = '' THEN '901.364.338-4'
    ELSE nit
  END,
  direccion = CASE
    WHEN COALESCE(BTRIM(direccion), '') = '' THEN 'CARRERA 72 No. 13-04'
    ELSE direccion
  END,
  opciones_principio_menu = '["Frijoles","Ullucos","Lentejas","Garbanzos","Arvejas","Blanquillos","Espaguetis","Macarrones","Habichuelas guisadas","Zanahoria cocida","Espinacas salteadas","Verduras salteadas","Papas guisadas"]'::jsonb,
  updated_at = NOW()
WHERE id = 1;

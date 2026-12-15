-- Migración: Detalles con recargo opcional para opciones rápidas de Principio en Menú del Día
ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS opciones_principio_detalles JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'empresa_config_opciones_principio_detalles_array_chk'
  ) THEN
    ALTER TABLE public.empresa_config
      ADD CONSTRAINT empresa_config_opciones_principio_detalles_array_chk
      CHECK (jsonb_typeof(opciones_principio_detalles) = 'array');
  END IF;
END $$;

UPDATE public.empresa_config
SET opciones_principio_detalles = COALESCE(
  (
    SELECT jsonb_agg(
      jsonb_build_object(
        'nombre', elem,
        'recargo', 0,
        'producto_id', NULL
      )
    )
    FROM jsonb_array_elements_text(COALESCE(opciones_principio_menu, '[]'::jsonb)) AS elem
    WHERE BTRIM(elem) <> ''
  ),
  '[]'::jsonb
),
updated_at = NOW()
WHERE id = 1
  AND jsonb_array_length(COALESCE(opciones_principio_detalles, '[]'::jsonb)) = 0;

COMMENT ON COLUMN public.empresa_config.opciones_principio_detalles IS
  'Lista JSONB de principios rápidos del Menú del Día con recargo opcional: [{nombre, recargo, producto_id}]';

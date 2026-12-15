-- Migración: Opciones rápidas de sopa para Menú del Día en empresa_config
-- Nota: ADD COLUMN IF NOT EXISTS con DEFAULT pobla id=1 sin sobrescribir NIT,
-- nombre_comercial, razon_social ni opciones_principio_menu.

ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS opciones_sopa_menu JSONB NOT NULL DEFAULT '[
    {"nombre": "Sopa de pastas", "recargo": 0, "producto_id": null},
    {"nombre": "Sopa de verduras", "recargo": 0, "producto_id": null},
    {"nombre": "Sopa de arroz", "recargo": 0, "producto_id": null},
    {"nombre": "Sopa de colicero", "recargo": 0, "producto_id": null},
    {"nombre": "Crema de auyama", "recargo": 0, "producto_id": null},
    {"nombre": "Sancocho domingo", "recargo": 1000, "producto_id": null}
  ]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'empresa_config_opciones_sopa_menu_array_chk'
  ) THEN
    ALTER TABLE public.empresa_config
      ADD CONSTRAINT empresa_config_opciones_sopa_menu_array_chk
      CHECK (jsonb_typeof(opciones_sopa_menu) = 'array');
  END IF;
END $$;

COMMENT ON COLUMN public.empresa_config.opciones_sopa_menu IS
  'Lista JSONB de sopas rápidas del Menú del Día: [{nombre, recargo, producto_id}]';

-- 1. Columnas para platos compuestos / Menú del Día en productos_venta
ALTER TABLE public.productos_venta
  ADD COLUMN IF NOT EXISTS es_compuesto boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS precio_editable_pos boolean NOT NULL DEFAULT false;

-- 2. Grupos / Pasos de un plato compuesto (ej: 1. Sopa, 2. Proteína, 3. Principio)
CREATE TABLE IF NOT EXISTS public.pos_producto_grupos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id uuid NOT NULL REFERENCES public.productos_venta(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  orden integer NOT NULL DEFAULT 1,
  obligatorio boolean NOT NULL DEFAULT true,
  min_selecciones integer NOT NULL DEFAULT 1,
  max_selecciones integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pos_producto_grupos_prod
  ON public.pos_producto_grupos (producto_id, orden);

-- 3. Opciones dentro de cada grupo (puede referenciar un producto o insumo existente)
CREATE TABLE IF NOT EXISTS public.pos_producto_grupo_opciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grupo_id uuid NOT NULL REFERENCES public.pos_producto_grupos(id) ON DELETE CASCADE,
  producto_ref_id uuid NULL REFERENCES public.productos_venta(id) ON DELETE SET NULL,
  insumo_ref_id uuid NULL REFERENCES public.catalogo_insumos(id) ON DELETE SET NULL,
  nombre text NOT NULL,
  precio_adicional numeric NOT NULL DEFAULT 0,
  disponible boolean NOT NULL DEFAULT true,
  orden integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pos_producto_grupo_opciones_grupo
  ON public.pos_producto_grupo_opciones (grupo_id, orden);

-- 4. Guardar componentes elegidos en cada ítem de orden
ALTER TABLE public.pos_orden_items
  ADD COLUMN IF NOT EXISTS componentes_compuesto jsonb NULL;

-- 5. RLS Lockdown exclusivo a service_role (estándar Fase 2)
ALTER TABLE public.pos_producto_grupos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_producto_grupo_opciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_role_only_pos_producto_grupos ON public.pos_producto_grupos;
CREATE POLICY service_role_only_pos_producto_grupos
  ON public.pos_producto_grupos
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS service_role_only_pos_producto_grupo_opciones ON public.pos_producto_grupo_opciones;
CREATE POLICY service_role_only_pos_producto_grupo_opciones
  ON public.pos_producto_grupo_opciones
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

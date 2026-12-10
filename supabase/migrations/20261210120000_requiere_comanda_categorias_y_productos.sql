ALTER TABLE public.pos_categorias
  ADD COLUMN IF NOT EXISTS requiere_comanda BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.productos_venta
  ADD COLUMN IF NOT EXISTS requiere_comanda BOOLEAN NOT NULL DEFAULT true;

UPDATE public.pos_categorias
SET requiere_comanda = false
WHERE UPPER(TRIM(nombre)) IN ('BEBIDAS', 'DESECHABLES', 'INSUMOS');

UPDATE public.productos_venta
SET requiere_comanda = false
WHERE UPPER(TRIM(COALESCE(categoria, ''))) IN ('BEBIDAS', 'DESECHABLES', 'INSUMOS');

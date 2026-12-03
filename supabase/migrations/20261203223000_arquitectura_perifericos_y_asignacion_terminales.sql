-- ============================================================================
-- ELIANA POS: Arquitectura Plug & Play de Periféricos (3nStar RPT006 + CD350),
-- Asignación explícita por Terminal (Cajas vs Comanderas) y Estándar 58 mm
-- ============================================================================

-- 1. Columnas de topología física en pos_dispositivos
ALTER TABLE public.pos_dispositivos
  ADD COLUMN IF NOT EXISTS caja_host_usb_id UUID REFERENCES public.pos_cajas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS host_ip_lan TEXT,
  ADD COLUMN IF NOT EXISTS nombre_monedero TEXT,
  ADD COLUMN IF NOT EXISTS modelo_monedero TEXT NOT NULL DEFAULT '3NSTAR_CD350';

ALTER TABLE public.pos_dispositivos
  ALTER COLUMN ancho_papel SET DEFAULT 58;

UPDATE public.pos_dispositivos
SET ancho_papel = 58,
    modelo_monedero = COALESCE(NULLIF(modelo_monedero, ''), '3NSTAR_CD350')
WHERE ancho_papel IS NULL OR ancho_papel = 80;

-- 2. Asignación explícita de periféricos en pos_cajas
ALTER TABLE public.pos_cajas
  ADD COLUMN IF NOT EXISTS impresora_recibos_id UUID REFERENCES public.pos_dispositivos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS impresora_comandas_id UUID REFERENCES public.pos_dispositivos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS monedero_dispositivo_id UUID REFERENCES public.pos_dispositivos(id) ON DELETE SET NULL;

-- Regla dura: COMANDERO_SALON jamás puede tener monedero ni impresora de caja/facturación
UPDATE public.pos_cajas
SET monedero_dispositivo_id = NULL,
    impresora_recibos_id = NULL
WHERE tipo_terminal = 'COMANDERO_SALON';

ALTER TABLE public.pos_cajas
  DROP CONSTRAINT IF EXISTS chk_comandero_sin_monedero;

ALTER TABLE public.pos_cajas
  ADD CONSTRAINT chk_comandero_sin_monedero
  CHECK (
    tipo_terminal <> 'COMANDERO_SALON'
    OR (monedero_dispositivo_id IS NULL AND impresora_recibos_id IS NULL)
  );

-- ============================================================================
-- WP-F4-01: Blindaje de Turno Único ABIERTA por Caja + Backfill caja_id
-- Fecha: 2026-12-21
-- Idempotente y seguro para producción
-- ============================================================================

BEGIN;

-- 1. Garantizar columnas necesarias en public.libro_caja_sesiones
ALTER TABLE public.libro_caja_sesiones
  ADD COLUMN IF NOT EXISTS caja_id UUID REFERENCES public.pos_cajas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS observaciones_cierre TEXT;

-- 2. Backfill idempotente de caja_id cruzando caja_nombre con pos_cajas.nombre
UPDATE public.libro_caja_sesiones s
SET caja_id = c.id
FROM public.pos_cajas c
WHERE s.caja_id IS NULL
  AND LOWER(TRIM(COALESCE(s.caja_nombre, ''))) = LOWER(TRIM(COALESCE(c.nombre, '')));

-- 3A. Saneamiento de turnos inconsistentes: filas ABIERTA con hora_cierre poblada pasan a CERRADA
UPDATE public.libro_caja_sesiones
SET estado = 'CERRADA'
WHERE estado = 'ABIERTA'
  AND hora_cierre IS NOT NULL;

-- 3B. Saneamiento de turnos huérfanos o duplicados por caja:
--     Si una misma caja (COALESCE(caja_id::text, LOWER(TRIM(caja_nombre)))) tiene >1 fila ABIERTA
--     o filas ABIERTA de fechas anteriores, conserva únicamente la más reciente del día actual
--     y cierra las huérfanas dejando traza de auditoría F4.
WITH ranked_open AS (
  SELECT
    s.id,
    s.fecha,
    COUNT(*) OVER (
      PARTITION BY COALESCE(s.caja_id::text, LOWER(TRIM(COALESCE(s.caja_nombre, ''))))
    ) AS open_count_per_caja,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(s.caja_id::text, LOWER(TRIM(COALESCE(s.caja_nombre, ''))))
      ORDER BY s.fecha DESC NULLS LAST,
               s.hora_apertura DESC NULLS LAST,
               s.numero_turno DESC NULLS LAST,
               s.created_at DESC NULLS LAST,
               s.id DESC
    ) AS rn
  FROM public.libro_caja_sesiones s
  WHERE s.estado = 'ABIERTA'
)
UPDATE public.libro_caja_sesiones s
SET
  estado = 'CERRADA',
  hora_cierre = COALESCE(s.hora_cierre, NOW()),
  observaciones_cierre = CASE
    WHEN COALESCE(s.observaciones_cierre, '') LIKE '%[AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]%'
      THEN s.observaciones_cierre
    ELSE COALESCE(s.observaciones_cierre, '') || ' [AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]'
  END,
  observaciones = CASE
    WHEN COALESCE(s.observaciones, '') LIKE '%[AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]%'
      THEN s.observaciones
    ELSE COALESCE(s.observaciones, '') || ' [AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]'
  END
FROM ranked_open r
WHERE s.id = r.id
  AND (
    r.rn > 1
    OR s.fecha < (NOW() AT TIME ZONE 'America/Bogota')::date
  );

-- 4. Índice único parcial: máximo 1 sesión ABIERTA simultánea por caja
CREATE UNIQUE INDEX IF NOT EXISTS idx_libro_caja_sesiones_unica_abierta
ON public.libro_caja_sesiones ((COALESCE(caja_id::text, LOWER(TRIM(caja_nombre)))))
WHERE estado = 'ABIERTA';

COMMIT;

-- ============================================================================
-- WP-F3-06: Política Antifraude de Anulación de Comandados y Auditoría
-- Migración estrictamente aditiva e idempotente.
-- PROHIBIDO ejecutar UPDATE o DELETE sobre public.pos_auditoria_eventos
-- (respeta el trigger inmutable fn_bloquear_modificacion_auditoria).
-- ============================================================================

ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS politica_anulacion_comandados TEXT NOT NULL DEFAULT 'CAJA_CON_AUDITORIA',
  ADD COLUMN IF NOT EXISTS permitir_anulacion_auditoria_secundaria BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.pos_auditoria_eventos
  ADD COLUMN IF NOT EXISTS estado_revision TEXT NOT NULL DEFAULT 'NO_REQUIERE';

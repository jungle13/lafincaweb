-- Permite asignar impresora_recibos_id (prefacturas/tickets) a terminales COMANDERO_SALON
-- manteniendo bloqueado monedero_dispositivo_id por seguridad operativa.

ALTER TABLE public.pos_cajas
  DROP CONSTRAINT IF EXISTS chk_comandero_sin_monedero;

ALTER TABLE public.pos_cajas
  ADD CONSTRAINT chk_comandero_sin_monedero
  CHECK (
    (tipo_terminal <> 'COMANDERO_SALON')
    OR (monedero_dispositivo_id IS NULL)
  );

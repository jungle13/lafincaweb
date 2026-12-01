CREATE TABLE IF NOT EXISTS public.pos_cola_impresion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha date NOT NULL DEFAULT current_date,
  orden_id text,
  estacion text NOT NULL DEFAULT 'COCINA',
  printer_ip text,
  contenido_escpos text NOT NULL,
  creado_por text,
  estado text NOT NULL DEFAULT 'PENDIENTE',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pos_cola_impresion_pendiente
  ON public.pos_cola_impresion (estado, created_at)
  WHERE estado = 'PENDIENTE';

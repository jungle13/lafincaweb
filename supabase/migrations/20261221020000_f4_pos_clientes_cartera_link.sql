-- ============================================================================
-- Fase 4 / WP-F4-04: Enlace pos_clientes <-> pos_creditos_movimientos / pos_ordenes
-- Migración aditiva e idempotente (cero pérdida de saldos históricos)
-- ============================================================================

-- 1. Columnas cliente_id e índices
ALTER TABLE public.pos_creditos_movimientos
  ADD COLUMN IF NOT EXISTS cliente_id UUID NULL REFERENCES public.pos_clientes(id);

ALTER TABLE public.pos_ordenes
  ADD COLUMN IF NOT EXISTS cliente_id UUID NULL REFERENCES public.pos_clientes(id);

CREATE INDEX IF NOT EXISTS idx_pos_creditos_mov_cliente_id
  ON public.pos_creditos_movimientos(cliente_id);

CREATE INDEX IF NOT EXISTS idx_pos_ordenes_cliente_id
  ON public.pos_ordenes(cliente_id);

-- 2. Backfill idempotente sin pérdida de datos históricos
DO $$
DECLARE
  v_rec RECORD;
  v_cliente_id UUID;
BEGIN
  -- 2a. Enlazar pos_creditos_movimientos por telefono_normalizado (>= 7 dígitos)
  UPDATE public.pos_creditos_movimientos m
  SET cliente_id = c.id
  FROM public.pos_clientes c
  WHERE m.cliente_id IS NULL
    AND c.telefono_normalizado IS NOT NULL
    AND length(c.telefono_normalizado) >= 7
    AND regexp_replace(COALESCE(m.cliente_telefono, ''), '\D', '', 'g') = c.telefono_normalizado;

  -- 2b. Enlazar pos_creditos_movimientos por nombre normalizado (LOWER(TRIM(nombre)))
  UPDATE public.pos_creditos_movimientos m
  SET cliente_id = sub.id
  FROM (
    SELECT DISTINCT ON (LOWER(TRIM(nombre))) id, LOWER(TRIM(nombre)) AS nombre_norm
    FROM public.pos_clientes
    WHERE COALESCE(TRIM(nombre), '') <> ''
    ORDER BY LOWER(TRIM(nombre)), activo DESC, created_at ASC
  ) sub
  WHERE m.cliente_id IS NULL
    AND LOWER(TRIM(COALESCE(m.cliente_nombre, ''))) = sub.nombre_norm
    AND sub.nombre_norm <> '';

  -- 2c. Para deudores históricos sin ficha en pos_clientes (ej. "Arturo" sin teléfono),
  --     crear ficha automática para garantizar cero pérdida de saldos.
  FOR v_rec IN
    SELECT
      LOWER(TRIM(COALESCE(m.cliente_nombre, ''))) AS nombre_norm,
      MIN(NULLIF(TRIM(m.cliente_nombre), '')) AS nombre_display,
      MAX(NULLIF(TRIM(m.cliente_telefono), '')) AS telefono_raw,
      NULLIF(MAX(regexp_replace(COALESCE(m.cliente_telefono, ''), '\D', '', 'g')), '') AS telefono_norm
    FROM public.pos_creditos_movimientos m
    WHERE m.cliente_id IS NULL
      AND COALESCE(TRIM(m.cliente_nombre), '') <> ''
    GROUP BY LOWER(TRIM(COALESCE(m.cliente_nombre, '')))
  LOOP
    v_cliente_id := NULL;

    -- Verificar si ya existe por teléfono normalizado válido
    IF v_rec.telefono_norm IS NOT NULL AND length(v_rec.telefono_norm) >= 7 THEN
      SELECT id INTO v_cliente_id
      FROM public.pos_clientes
      WHERE telefono_normalizado = v_rec.telefono_norm
      LIMIT 1;
    END IF;

    -- Verificar si ya existe por nombre
    IF v_cliente_id IS NULL THEN
      SELECT id INTO v_cliente_id
      FROM public.pos_clientes
      WHERE LOWER(TRIM(nombre)) = v_rec.nombre_norm
      ORDER BY activo DESC, created_at ASC
      LIMIT 1;
    END IF;

    -- Insertar nueva ficha migrada
    IF v_cliente_id IS NULL THEN
      INSERT INTO public.pos_clientes (
        nombre,
        telefono,
        telefono_normalizado,
        activo,
        etiqueta,
        notas
      )
      VALUES (
        COALESCE(v_rec.nombre_display, 'Cliente Histórico'),
        COALESCE(v_rec.telefono_raw, ''),
        CASE
          WHEN v_rec.telefono_norm IS NOT NULL AND length(v_rec.telefono_norm) >= 7 THEN v_rec.telefono_norm
          ELSE NULL
        END,
        TRUE,
        'CARTERA_MIGRADO',
        'Migrado automáticamente desde cartera histórica'
      )
      RETURNING id INTO v_cliente_id;
    END IF;

    UPDATE public.pos_creditos_movimientos
    SET cliente_id = v_cliente_id
    WHERE cliente_id IS NULL
      AND LOWER(TRIM(COALESCE(cliente_nombre, ''))) = v_rec.nombre_norm;
  END LOOP;

  -- 2d. Enlazar pos_ordenes (créditos y domicilios con datos de cliente)
  UPDATE public.pos_ordenes o
  SET cliente_id = c.id
  FROM public.pos_clientes c
  WHERE o.cliente_id IS NULL
    AND c.telefono_normalizado IS NOT NULL
    AND length(c.telefono_normalizado) >= 7
    AND regexp_replace(COALESCE(o.cliente_telefono, ''), '\D', '', 'g') = c.telefono_normalizado;

  UPDATE public.pos_ordenes o
  SET cliente_id = sub.id
  FROM (
    SELECT DISTINCT ON (LOWER(TRIM(nombre))) id, LOWER(TRIM(nombre)) AS nombre_norm
    FROM public.pos_clientes
    WHERE COALESCE(TRIM(nombre), '') <> ''
    ORDER BY LOWER(TRIM(nombre)), activo DESC, created_at ASC
  ) sub
  WHERE o.cliente_id IS NULL
    AND (
      o.canal_venta = 'DOMICILIO'
      OR COALESCE(o.pago_credito, 0) > 0
      OR o.metodo_pago = 'CREDITO'
    )
    AND LOWER(TRIM(COALESCE(o.cliente_nombre, ''))) = sub.nombre_norm
    AND sub.nombre_norm <> '';

  -- 2e. Enlazar crm_clientes.pos_cliente_id (si la tabla y columna existen)
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'crm_clientes'
      AND column_name = 'pos_cliente_id'
  ) THEN
    EXECUTE $crm_tel$
      UPDATE public.crm_clientes cr
      SET pos_cliente_id = c.id
      FROM public.pos_clientes c
      WHERE cr.pos_cliente_id IS NULL
        AND c.telefono_normalizado IS NOT NULL
        AND length(c.telefono_normalizado) >= 7
        AND regexp_replace(COALESCE(cr.telefono, ''), '\D', '', 'g') = c.telefono_normalizado
    $crm_tel$;

    EXECUTE $crm_nom$
      UPDATE public.crm_clientes cr
      SET pos_cliente_id = sub.id
      FROM (
        SELECT DISTINCT ON (LOWER(TRIM(nombre))) id, LOWER(TRIM(nombre)) AS nombre_norm
        FROM public.pos_clientes
        WHERE COALESCE(TRIM(nombre), '') <> ''
        ORDER BY LOWER(TRIM(nombre)), activo DESC, created_at ASC
      ) sub
      WHERE cr.pos_cliente_id IS NULL
        AND LOWER(TRIM(COALESCE(cr.nombre_contacto, ''))) = sub.nombre_norm
        AND sub.nombre_norm <> ''
    $crm_nom$;
  END IF;
END $$;

-- 3. Actualizar rpc_saldos_creditos_clientes():
--    - Agrupa prioritariamente por cliente_id (con fallback por llave normalizada)
--    - Retorna cliente_id, cliente_nombre, cliente_telefono, cliente_direccion, saldo, ultimo_movimiento
--    - Conserva clientes en "Paz y salvo" (sin el corte de 30 días)
DROP FUNCTION IF EXISTS public.rpc_saldos_creditos_clientes();

CREATE OR REPLACE FUNCTION public.rpc_saldos_creditos_clientes()
RETURNS TABLE (
  cliente_id UUID,
  cliente_nombre TEXT,
  cliente_telefono TEXT,
  cliente_direccion TEXT,
  saldo NUMERIC,
  ultimo_movimiento TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT
    MAX(m.cliente_id::text)::uuid AS cliente_id,
    COALESCE(
      NULLIF(TRIM(MAX(c.nombre)), ''),
      MAX(NULLIF(TRIM(m.cliente_nombre), '')),
      'Cliente sin nombre'
    ) AS cliente_nombre,
    COALESCE(
      NULLIF(TRIM(MAX(c.telefono)), ''),
      MAX(NULLIF(TRIM(m.cliente_telefono), '')),
      ''
    ) AS cliente_telefono,
    COALESCE(
      NULLIF(TRIM(MAX(c.direccion)), ''),
      ''
    ) AS cliente_direccion,
    COALESCE(SUM(
      CASE
        WHEN m.tipo = 'CARGO_CREDITO' THEN ABS(m.monto)
        WHEN m.tipo = 'REVERSO_ABONO' THEN ABS(m.monto)
        WHEN m.tipo = 'ABONO' THEN -ABS(m.monto)
        ELSE 0
      END
    ), 0) AS saldo,
    MAX(m.created_at) AS ultimo_movimiento
  FROM public.pos_creditos_movimientos m
  LEFT JOIN public.pos_clientes c ON c.id = m.cliente_id
  GROUP BY
    COALESCE(
      m.cliente_id::text,
      CASE
        WHEN length(regexp_replace(COALESCE(m.cliente_telefono, ''), '\D', '', 'g')) >= 7
          THEN 'tel:' || regexp_replace(COALESCE(m.cliente_telefono, ''), '\D', '', 'g')
        ELSE 'nom:' || LOWER(TRIM(COALESCE(m.cliente_nombre, '')))
      END
    )
  ORDER BY saldo DESC, ultimo_movimiento DESC NULLS LAST;
$$;

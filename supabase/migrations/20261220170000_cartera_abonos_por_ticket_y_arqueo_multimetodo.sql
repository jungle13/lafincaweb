-- ============================================================================
-- WP-F3-07: Cartera — Abonos por ticket, idempotencia offline y arqueo multimétodo
-- Migración aditiva e idempotente.
-- INVARIANTE CONTABLE: Los abonos de cartera NO se insertan ni suman en
-- ventas_diarias, ventas_detalle ni recalculan Impoconsumo 8% (ya causados
-- al facturar el ticket original a crédito).
-- ============================================================================

-- 1. Columnas aditivas en pos_creditos_movimientos
ALTER TABLE public.pos_creditos_movimientos
  ADD COLUMN IF NOT EXISTS orden_id UUID NULL REFERENCES public.pos_ordenes(id),
  ADD COLUMN IF NOT EXISTS orden_consecutivo TEXT NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_creditos_mov_idempotency
  ON public.pos_creditos_movimientos (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 2. Actualizar rpc_calcular_cierre_caja para devolver abonos por efectivo, datáfono y transferencia
CREATE OR REPLACE FUNCTION public.rpc_calcular_cierre_caja(
  p_sesion_id uuid,
  p_tipo_cierre text,
  p_efectivo_contado numeric,
  p_datafonos_contados numeric,
  p_transferencias_contadas numeric,
  p_observaciones text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_sesion RECORD;
  v_is_total BOOLEAN := (UPPER(COALESCE(p_tipo_cierre, 'PARCIAL')) = 'TOTAL');
  v_ventas_ef NUMERIC := 0;
  v_ventas_dat NUMERIC := 0;
  v_ventas_trf NUMERIC := 0;
  v_ventas_cred NUMERIC := 0;
  v_total_vendido NUMERIC := 0;
  v_salidas NUMERIC := 0;
  v_abonos_ef NUMERIC := 0;
  v_abonos_dat NUMERIC := 0;
  v_abonos_trf NUMERIC := 0;
  v_dev_ef NUMERIC := 0;
  v_entradas_ef NUMERIC := 0;
  v_ef_esperado NUMERIC := 0;
  v_dat_esperado NUMERIC := 0;
  v_trf_esperado NUMERIC := 0;
  v_diferencia NUMERIC := 0;
  v_duracion_min INT := 0;
  v_propinas_mesero JSONB := '[]'::JSONB;
BEGIN
  SELECT * INTO v_sesion FROM public.libro_caja_sesiones WHERE id = p_sesion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesión de caja no encontrada: %', p_sesion_id;
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'EFECTIVO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'DATAFONO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'TRANSFERENCIA' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN p.metodo_pago = 'CREDITO' THEN p.monto_aplicado ELSE 0 END), 0),
    COALESCE(SUM(p.monto_aplicado), 0)
  INTO v_ventas_ef, v_ventas_dat, v_ventas_trf, v_ventas_cred, v_total_vendido
  FROM public.pos_orden_pagos p
  WHERE p.sesion_caja_id = p_sesion_id;

  IF v_total_vendido = 0 THEN
    SELECT
      COALESCE(SUM(pago_efectivo), 0),
      COALESCE(SUM(pago_datafono), 0),
      COALESCE(SUM(pago_transferencia), 0),
      COALESCE(SUM(pago_credito), 0),
      COALESCE(SUM(gran_total), 0)
    INTO v_ventas_ef, v_ventas_dat, v_ventas_trf, v_ventas_cred, v_total_vendido
    FROM public.pos_ordenes o
    WHERE o.sesion_caja_id = p_sesion_id AND o.estado = 'FACTURADA' AND o.metodo_pago <> 'CONSUMO_INTERNO';
  END IF;

  SELECT COALESCE(SUM(valor_pagado), 0) INTO v_salidas
  FROM public.libro_caja_registros
  WHERE sesion_id = p_sesion_id AND tipo_libro = 'CAJA_MENOR';

  SELECT
    COALESCE(SUM(CASE WHEN UPPER(metodo_pago) = 'EFECTIVO' THEN monto ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN UPPER(metodo_pago) = 'DATAFONO' THEN monto ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN UPPER(metodo_pago) = 'TRANSFERENCIA' THEN monto ELSE 0 END), 0)
  INTO v_abonos_ef, v_abonos_dat, v_abonos_trf
  FROM public.pos_creditos_movimientos
  WHERE sesion_caja_id = p_sesion_id AND tipo = 'ABONO';

  SELECT COALESCE(SUM(valor_devuelto), 0) INTO v_dev_ef
  FROM public.pos_devoluciones
  WHERE sesion_caja_id = p_sesion_id AND metodo_reembolso = 'EFECTIVO';

  SELECT COALESCE(SUM(valor_afectado), 0) INTO v_entradas_ef
  FROM public.pos_auditoria_eventos
  WHERE sesion_caja_id = p_sesion_id AND tipo_alerta = 'ENTRADA_EFECTIVO_CAJA';

  SELECT COALESCE(jsonb_agg(jsonb_build_object('mesero', mesero, 'propina', total_prop)), '[]'::JSONB)
  INTO v_propinas_mesero
  FROM (
    SELECT COALESCE(NULLIF(TRIM(mesero_nombre), ''), cajero_nombre) AS mesero, SUM(propina) AS total_prop
    FROM public.pos_ordenes
    WHERE sesion_caja_id = p_sesion_id AND estado = 'FACTURADA' AND propina > 0
    GROUP BY 1
    ORDER BY 2 DESC
  ) t;

  v_ef_esperado := GREATEST(0, public.round_cop_50(
    COALESCE(v_sesion.efectivo_inicial, 0) + v_ventas_ef + v_abonos_ef + v_entradas_ef - v_salidas - v_dev_ef
  ));
  v_dat_esperado := GREATEST(0, v_ventas_dat + v_abonos_dat);
  v_trf_esperado := GREATEST(0, v_ventas_trf + v_abonos_trf);
  v_diferencia := ROUND(COALESCE(p_efectivo_contado, 0) - v_ef_esperado);
  v_duracion_min := GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - v_sesion.hora_apertura)) / 60.0)::INT);

  UPDATE public.libro_caja_sesiones
  SET efectivo_cierre = COALESCE(p_efectivo_contado, 0),
      valor_datafonos = COALESCE(p_datafonos_contados, 0),
      valor_otros_medios = COALESCE(p_transferencias_contadas, 0),
      venta_pos = v_total_vendido,
      total_salidas = v_salidas,
      diferencia_cuadre = v_diferencia,
      estado = CASE WHEN v_is_total THEN 'CERRADA_TOTAL' ELSE 'CERRADA_PARCIAL' END,
      tipo_cierre = CASE WHEN v_is_total THEN 'TOTAL' ELSE 'PARCIAL' END,
      hora_cierre = NOW(),
      duracion_minutos = v_duracion_min,
      observaciones = NULLIF(p_observaciones, ''),
      updated_at = NOW()
  WHERE id = p_sesion_id;

  IF ABS(v_diferencia) > 2000 THEN
    INSERT INTO public.pos_auditoria_eventos (
      fecha, caja_nombre, caja_id, sesion_caja_id, usuario_cajero, tipo_alerta, nivel_riesgo,
      valor_afectado, descripcion
    ) VALUES (
      v_sesion.fecha, v_sesion.caja_nombre, v_sesion.caja_id, p_sesion_id, v_sesion.cajero_nombre,
      'DESCUADRE_ARQUEO_CIEGO',
      CASE WHEN ABS(v_diferencia) >= 20000 THEN 'CRITICO' ELSE 'ALTO' END,
      ABS(v_diferencia),
      (CASE WHEN v_is_total THEN 'Cierre Total' ELSE 'Cierre Parcial' END) || ' con diferencia de $' || v_diferencia || ' (Esperado: $' || v_ef_esperado || ' vs Contado: $' || COALESCE(p_efectivo_contado, 0) || ').'
    );
  END IF;

  RETURN jsonb_build_object(
    'tipoCierre', CASE WHEN v_is_total THEN 'TOTAL' ELSE 'PARCIAL' END,
    'baseInicial', COALESCE(v_sesion.efectivo_inicial, 0),
    'ventasEfectivo', v_ventas_ef,
    'ventasDatafono', v_ventas_dat,
    'ventasTransf', v_ventas_trf,
    'ventasCredito', v_ventas_cred,
    'totalAbonosEfectivo', v_abonos_ef,
    'totalAbonosDatafono', v_abonos_dat,
    'totalAbonosTransferencia', v_abonos_trf,
    'datafonoEsperado', v_dat_esperado,
    'transferenciaEsperada', v_trf_esperado,
    'totalEntradasEfectivo', v_entradas_ef,
    'totalDevolucionesEfectivo', v_dev_ef,
    'totalVendidoPos', v_total_vendido,
    'totalSalidasCaja', v_salidas,
    'efectivoEsperado', v_ef_esperado,
    'efectivoContado', COALESCE(p_efectivo_contado, 0),
    'diferenciaEfectivo', v_diferencia,
    'propinasPorMesero', v_propinas_mesero
  );
END;
$function$;

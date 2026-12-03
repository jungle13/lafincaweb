import type { SupabaseClient } from '@supabase/supabase-js';

export function resolvePeriodoIdFromFecha(fecha: string): string {
  const clean = String(fecha || '').trim();
  if (/^\d{4}-\d{2}/.test(clean)) {
    return `per-${clean.slice(0, 7)}`;
  }
  return `per-${new Date().toISOString().slice(0, 7)}`;
}

/**
 * Verifica que el período contable (per-YYYY-MM) no esté CERRADO antes de escribir o modificar registros.
 */
export async function assertPeriodOpen(
  supabase: SupabaseClient,
  fechaOrPeriodoId: string
): Promise<{ ok: true; periodoId: string } | { ok: false; error: string }> {
  const periodoId = fechaOrPeriodoId.startsWith('per-')
    ? fechaOrPeriodoId
    : resolvePeriodoIdFromFecha(fechaOrPeriodoId);

  const { data, error } = await supabase
    .from('periodos')
    .select('id, nombre, estado')
    .eq('id', periodoId)
    .maybeSingle();

  if (error) {
    return { ok: true, periodoId };
  }

  if (data && String(data.estado || '').toUpperCase() === 'CERRADO') {
    return {
      ok: false,
      error: `El período contable ${data.nombre || periodoId} está CERRADO. Reábrelo en Períodos Contables si necesitas modificarlo.`,
    };
  }

  return { ok: true, periodoId };
}

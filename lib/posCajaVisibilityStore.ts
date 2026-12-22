import {
  sanitizeCashierTicketFilter,
  type CashierTicketVisibilityFilter,
} from '@/lib/posCashierTicketFilter';

export const SYS_CAJA_TICKET_VISIBILITY_TIPO_BASE = 'SYS_CAJA_TICKET_VISIBILITY';

export function buildCajaVisibilityTemplateName(cajaId: string): string {
  return `SYS_CAJA_VISIBILITY:${String(cajaId || '').trim()}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readCajaTicketVisibilityMap(supabase: any): Promise<Map<string, CashierTicketVisibilityFilter>> {
  const map = new Map<string, CashierTicketVisibilityFilter>();
  try {
    const { data, error } = await supabase
      .from('pos_plantillas_informes')
      .select('nombre, configuracion')
      .eq('tipo_base', SYS_CAJA_TICKET_VISIBILITY_TIPO_BASE);
    if (error || !Array.isArray(data)) {
      return map;
    }
    for (const row of data) {
      const cfg =
        row && typeof row.configuracion === 'object' && row.configuracion !== null
          ? (row.configuracion as Record<string, unknown>)
          : {};
      const nombre = String(row?.nombre || '');
      const cajaIdFromName = nombre.startsWith('SYS_CAJA_VISIBILITY:')
        ? nombre.slice('SYS_CAJA_VISIBILITY:'.length).trim()
        : '';
      const cajaId = String(cfg.caja_id || cajaIdFromName || '').trim();
      if (!cajaId) continue;
      if (cfg.ticket_visibility_filter !== undefined) {
        map.set(cajaId, sanitizeCashierTicketFilter(cfg.ticket_visibility_filter));
      }
    }
  } catch {
    return map;
  }
  return map;
}

export async function upsertCajaTicketVisibility(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    cajaId: string;
    filter: unknown;
    updatedBy?: string | null;
  }
): Promise<CashierTicketVisibilityFilter> {
  const cajaId = String(params.cajaId || '').trim();
  const sanitized = sanitizeCashierTicketFilter(params.filter);
  const templateName = buildCajaVisibilityTemplateName(cajaId);
  const configuracion = {
    caja_id: cajaId,
    ticket_visibility_filter: sanitized,
    updated_at: new Date().toISOString(),
    updated_by: String(params.updatedBy || 'admin').trim() || 'admin',
  };

  const { data: existing } = await supabase
    .from('pos_plantillas_informes')
    .select('id')
    .eq('tipo_base', SYS_CAJA_TICKET_VISIBILITY_TIPO_BASE)
    .eq('nombre', templateName)
    .maybeSingle();

  if (existing?.id) {
    const { error: updErr } = await supabase
      .from('pos_plantillas_informes')
      .update({
        nivel_detalle: 'ESTANDAR',
        configuracion,
      })
      .eq('id', existing.id);
    if (updErr) throw updErr;
  } else {
    const { error: insErr } = await supabase
      .from('pos_plantillas_informes')
      .insert({
        nombre: templateName,
        descripcion: 'Configuración interna de filtro visual de tickets por caja',
        tipo_base: SYS_CAJA_TICKET_VISIBILITY_TIPO_BASE,
        nivel_detalle: 'ESTANDAR',
        configuracion,
        es_favorita: false,
        creado_por: String(params.updatedBy || 'ADMIN').trim() || 'ADMIN',
      });
    if (insErr) throw insErr;
  }

  return sanitized;
}

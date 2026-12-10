import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import { DEFAULT_EMPRESA_CONFIG, normalizeEmpresaConfig } from '@/lib/empresaConfig';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET() {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('empresa_config')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json({ success: true, empresa: DEFAULT_EMPRESA_CONFIG });
    }

    return NextResponse.json({
      success: true,
      empresa: normalizeEmpresaConfig(data),
    });
  } catch {
    return NextResponse.json({ success: true, empresa: DEFAULT_EMPRESA_CONFIG });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    const authHeader = req.headers.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
    const session = await verifyAuthToken(cookieToken || bearer || elianaHeader);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Sesión no autorizada para modificar la configuración.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const principiosList = Array.isArray(body?.opciones_principio_menu)
      ? Array.from(
          new Set(
            body.opciones_principio_menu
              .map((item: unknown) => String(item || '').trim())
              .filter(Boolean)
          )
        )
      : [];

    const supabase = getSupabase();
    const isAdmin = normalizeSystemRole(session.role, session.username) === 'ADMIN';

    if (!isAdmin) {
      if (principiosList.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Solo el administrador puede modificar los datos fiscales de empresa.' },
          { status: 403 }
        );
      }
      const { data: updatedPrincipios, error: errPrincipios } = await supabase
        .from('empresa_config')
        .update({
          opciones_principio_menu: principiosList,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1)
        .select()
        .single();

      if (errPrincipios) {
        return NextResponse.json({ success: false, error: errPrincipios.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, empresa: updatedPrincipios });
    }

    const { data: existingRow } = await supabase
      .from('empresa_config')
      .select('nombre_comercial, razon_social, nit, direccion, telefono')
      .eq('id', 1)
      .maybeSingle();

    const incomingNombre = String(body?.nombre_comercial || '').trim();
    const existingNombre = String(existingRow?.nombre_comercial || '').trim();
    const safeNombre =
      (!incomingNombre || (incomingNombre.toUpperCase() === 'ELIANA' && existingNombre && existingNombre.toUpperCase() !== 'ELIANA'))
        ? existingNombre || DEFAULT_EMPRESA_CONFIG.nombre_comercial
        : incomingNombre;

    const incomingRazon = String(body?.razon_social || body?.nombre_comercial || '').trim();
    const existingRazon = String(existingRow?.razon_social || '').trim();
    const safeRazon =
      (!incomingRazon || (incomingRazon.toUpperCase() === 'ELIANA' && existingRazon && existingRazon.toUpperCase() !== 'ELIANA'))
        ? existingRazon || safeNombre
        : incomingRazon;

    const cleanNit = String(body?.nit || '').trim() || String(existingRow?.nit || '').trim();
    const cleanDireccion = String(body?.direccion || '').trim() || String(existingRow?.direccion || '').trim();
    const cleanTelefono = String(body?.telefono || '').trim() || String(existingRow?.telefono || '').trim();
    const dv = String(body?.digito_verificacion || '').trim() || computeNitCheckDigit(cleanNit);

    const payload: Record<string, unknown> = {
      id: 1,
      nombre_comercial: safeNombre,
      razon_social: safeRazon,
      pos_nombre: String(body?.pos_nombre || DEFAULT_EMPRESA_CONFIG.pos_nombre).trim(),
      subtitulo: String(body?.subtitulo || DEFAULT_EMPRESA_CONFIG.subtitulo).trim(),
      propietario: String(body?.propietario || '').trim(),
      nit: cleanNit,
      digito_verificacion: dv,
      tipo_persona: String(body?.tipo_persona || 'JURIDICA').trim(),
      regimen_tributario: String(body?.regimen_tributario || 'RESPONSABLE_INC').trim(),
      es_agente_retenedor: body?.es_agente_retenedor !== false,
      iva_compras_mayor_valor_costo: body?.iva_compras_mayor_valor_costo !== false,
      uvt_vigente: Number(body?.uvt_vigente ?? 49799),
      tarifa_reteica_por_mil: Number(body?.tarifa_reteica_por_mil ?? 6.9),
      capital_inicial_patrimonio: Number(body?.capital_inicial_patrimonio ?? 0),
      direccion: cleanDireccion,
      telefono: cleanTelefono,
      logo_url: String(body?.logo_url || '').trim(),
      logo_empresa_claro_url: String(body?.logo_empresa_claro_url || '').trim(),
      logo_empresa_oscuro_url: String(body?.logo_empresa_oscuro_url || '').trim(),
      impuesto_nombre: String(body?.impuesto_nombre || 'Impoconsumo').trim(),
      impuesto_pct: Number(body?.impuesto_pct ?? 8),
      moneda: String(body?.moneda || 'COP').trim(),
      giro_negocio: String(body?.giro_negocio || 'RESTAURANTE').trim(),
      lema_fiscal: String(body?.lema_fiscal || '').trim(),
      mensaje_pie_ticket: String(body?.mensaje_pie_ticket || 'Gracias por su compra').trim(),
      saludo_whatsapp_crm: String(body?.saludo_whatsapp_crm || '').trim(),
      habilitar_menu_compuesto: body?.habilitar_menu_compuesto !== false,
      ...(principiosList.length > 0 ? { opciones_principio_menu: principiosList } : {}),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('empresa_config')
      .upsert(payload, { onConflict: 'id' })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, empresa: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error guardando configuración de empresa';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

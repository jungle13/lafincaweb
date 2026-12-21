import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import {
  DEFAULT_EMPRESA_CONFIG,
  normalizeEmpresaConfig,
  normalizeOpcionesPrincipioDetalle,
  normalizeOpcionesSopaMenu,
} from '@/lib/empresaConfig';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';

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

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({
      success: true,
      empresa: normalizeEmpresaConfig(data),
    });
  } catch {
    return NextResponse.json({ success: true, empresa: DEFAULT_EMPRESA_CONFIG });
  }
}

async function authenticateSession(req: NextRequest) {
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  return verifyAuthToken(cookieToken || bearer || elianaHeader);
}

function normalizePrincipiosList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(raw.map((item: unknown) => String(item || '').trim()).filter(Boolean))
  );
}

function buildMenuOptionsPatch(body: Record<string, unknown>): {
  hasPrincipio: boolean;
  hasSopa: boolean;
  patch: Record<string, unknown>;
} | null {
  const hasPrincipioDetalles = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_detalles');
  const hasPrincipio = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_menu');
  const hasSopa = Object.prototype.hasOwnProperty.call(body, 'opciones_sopa_menu');
  if (!hasPrincipioDetalles && !hasPrincipio && !hasSopa) return null;

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (hasPrincipioDetalles) {
    if (!Array.isArray(body.opciones_principio_detalles)) {
      throw new Error('opciones_principio_detalles debe ser un arreglo.');
    }
    const detalles = normalizeOpcionesPrincipioDetalle(body.opciones_principio_detalles);
    patch.opciones_principio_detalles = detalles;
    patch.opciones_principio_menu = detalles.map((d) => d.nombre);
  } else if (hasPrincipio) {
    if (!Array.isArray(body.opciones_principio_menu)) {
      throw new Error('opciones_principio_menu debe ser un arreglo.');
    }
    const detalles = normalizeOpcionesPrincipioDetalle(null, body.opciones_principio_menu);
    patch.opciones_principio_detalles = detalles;
    patch.opciones_principio_menu = detalles.map((d) => d.nombre);
  }
  if (hasSopa) {
    if (!Array.isArray(body.opciones_sopa_menu)) {
      throw new Error('opciones_sopa_menu debe ser un arreglo.');
    }
    patch.opciones_sopa_menu = normalizeOpcionesSopaMenu(body.opciones_sopa_menu);
  }
  return { hasPrincipio: hasPrincipio || hasPrincipioDetalles, hasSopa, patch };
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await authenticateSession(req);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Sesión no autorizada para modificar la configuración.' },
        { status: 403 }
      );
    }

    const body = (await req.json()) as Record<string, unknown>;
    let built: ReturnType<typeof buildMenuOptionsPatch>;
    try {
      built = buildMenuOptionsPatch(body);
    } catch (validationErr: unknown) {
      const msg = validationErr instanceof Error ? validationErr.message : 'Payload inválido';
      return NextResponse.json({ success: false, error: msg }, { status: 400 });
    }

    if (!built) {
      return NextResponse.json(
        { success: false, error: 'Se requiere opciones_principio_menu u opciones_sopa_menu para PATCH parcial.' },
        { status: 400 }
      );
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('empresa_config')
      .update(built.patch)
      .eq('id', 1)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({
      success: true,
      empresa: normalizeEmpresaConfig(data),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error actualizando opciones del menú';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await authenticateSession(req);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Sesión no autorizada para modificar la configuración.' },
        { status: 403 }
      );
    }

    const body = (await req.json()) as Record<string, unknown>;
    const hasPrincipioDetalles = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_detalles');
    const hasPrincipio = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_menu') || hasPrincipioDetalles;
    const hasSopa = Object.prototype.hasOwnProperty.call(body, 'opciones_sopa_menu');
    const principioDetalles = hasPrincipioDetalles
      ? normalizeOpcionesPrincipioDetalle(body?.opciones_principio_detalles)
      : normalizeOpcionesPrincipioDetalle(null, body?.opciones_principio_menu);
    const principiosList = principioDetalles.map((d) => d.nombre);
    const sopasList = normalizeOpcionesSopaMenu(body?.opciones_sopa_menu);

    const supabase = getSupabase();
    const isAdmin = normalizeSystemRole(session.role, session.username) === 'ADMIN';
    const hasFiscalFields =
      Object.prototype.hasOwnProperty.call(body, 'nombre_comercial') ||
      Object.prototype.hasOwnProperty.call(body, 'nit');

    if (!isAdmin || ((hasPrincipio || hasSopa) && !hasFiscalFields)) {
      let built: ReturnType<typeof buildMenuOptionsPatch>;
      try {
        built = buildMenuOptionsPatch(body);
      } catch (validationErr: unknown) {
        const msg = validationErr instanceof Error ? validationErr.message : 'Payload inválido';
        return NextResponse.json({ success: false, error: msg }, { status: 400 });
      }
      if (!built) {
        return NextResponse.json(
          { success: false, error: 'Solo el administrador puede modificar los datos fiscales de empresa.' },
          { status: 403 }
        );
      }
      const { data: updatedPartial, error: errPartial } = await supabase
        .from('empresa_config')
        .update(built.patch)
        .eq('id', 1)
        .select('*')
        .single();

      if (errPartial) {
        return NextResponse.json({ success: false, error: errPartial.message }, { status: 500 });
      }
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, empresa: normalizeEmpresaConfig(updatedPartial) });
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
      ...(hasPrincipio
        ? {
            opciones_principio_menu: principiosList,
            opciones_principio_detalles: principioDetalles,
          }
        : {}),
      ...(hasSopa ? { opciones_sopa_menu: sopasList } : {}),
      ...(Object.prototype.hasOwnProperty.call(body, 'politica_anulacion_comandados')
        ? {
            politica_anulacion_comandados:
              String(body?.politica_anulacion_comandados || '').trim().toUpperCase() === 'ESTRICTO_PIN'
                ? 'ESTRICTO_PIN'
                : 'CAJA_CON_AUDITORIA',
          }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(body, 'permitir_anulacion_auditoria_secundaria')
        ? {
            permitir_anulacion_auditoria_secundaria:
              body?.permitir_anulacion_auditoria_secundaria === true,
          }
        : {}),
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

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, empresa: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error guardando configuración de empresa';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

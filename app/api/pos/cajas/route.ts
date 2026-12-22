import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'crypto';
import { checkRateLimit } from '@/lib/authServer';
import { generateDeviceToken, hashDeviceToken } from '@/lib/comanderoBridgeSecurity';
import { readCajaTicketVisibilityMap } from '@/lib/posCajaVisibilityStore';

function hashCajaPassword(cajaId: string, password: string): string {
  return createHash('sha256').update(`caja:${cajaId}:${password.trim()}`).digest('hex');
}

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function fetchPrincipalInfo(supabase: ReturnType<typeof getSupabase>) {
  const { data } = await supabase
    .from('pos_cajas')
    .select('id, nombre, ip_local, ultima_conexion_at, device_id')
    .eq('activa', true)
    .eq('es_principal', true)
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  return {
    id: data.id,
    nombre: data.nombre,
    ip_local: data.ip_local || '',
    ultima_conexion_at: data.ultima_conexion_at || null,
    vinculada: Boolean(data.device_id),
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const deviceId = String(searchParams.get('device_id') || '').trim();
    const ipLocal = String(searchParams.get('ip') || '').trim();
    const includeComanderos = searchParams.get('include_comanderos') === '1';
    const supabase = getSupabase();
    const [principalInfo, visibilityMap] = await Promise.all([
      fetchPrincipalInfo(supabase),
      readCajaTicketVisibilityMap(supabase),
    ]);

    let resolvedBoundCaja: Record<string, unknown> | null = null;
    let issuedDeviceToken: string | undefined;

    if (deviceId) {
      const { data: boundCaja } = await supabase
        .from('pos_cajas')
        .select(
          'id, nombre, es_principal, tipo_terminal, device_id, ip_local, activa, password_caja, pairing_code, allow_cloud_mobile, ultima_conexion_at, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id'
        )
        .eq('device_id', deviceId)
        .eq('activa', true)
        .maybeSingle();

      if (boundCaja) {
        const updateIp: Record<string, unknown> = { ultima_conexion_at: new Date().toISOString() };
        if (ipLocal && ipLocal !== 'WEB' && ipLocal !== boundCaja.ip_local) {
          updateIp.ip_local = ipLocal;
        }
        if (searchParams.get('issue_token') === '1') {
          issuedDeviceToken = generateDeviceToken();
          updateIp.device_token_hash = hashDeviceToken(issuedDeviceToken);
        }
        await supabase.from('pos_cajas').update(updateIp).eq('id', boundCaja.id);
        const { password_caja, ...safeBound } = boundCaja as Record<string, unknown>;
        resolvedBoundCaja = {
          ...safeBound,
          ip_local: ipLocal && ipLocal !== 'WEB' ? ipLocal : boundCaja.ip_local,
          password_hash: password_caja
            ? hashCajaPassword(String(boundCaja.id), String(password_caja))
            : undefined,
          ticket_visibility_filter: visibilityMap.get(String(boundCaja.id)) ?? null,
        };
      }
    }

    const { data: allCajas, error } = await supabase
      .from('pos_cajas')
      .select(
        'id, nombre, es_principal, tipo_terminal, device_id, ip_local, activa, password_caja, pairing_code, allow_cloud_mobile, ultima_conexion_at, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id'
      )
      .eq('activa', true)
      .order('es_principal', { ascending: false })
      .order('nombre', { ascending: true });

    if (error) throw error;

    const safeCajas = (allCajas || []).map((c) => {
      const { password_caja, ...rest } = c;
      return {
        ...rest,
        vinculada: Boolean(c.device_id),
        password_hash: password_caja
          ? hashCajaPassword(String(c.id), String(password_caja))
          : undefined,
        ticket_visibility_filter: visibilityMap.get(String(c.id)) ?? null,
      };
    });

    const cajasLibres = safeCajas.filter(
      (c) => !c.device_id && (includeComanderos || c.tipo_terminal !== 'COMANDERO_SALON')
    );
    const existePrincipalVinculada = safeCajas.some(
      (c) => c.es_principal && Boolean(c.device_id)
    );

    if (resolvedBoundCaja) {
      return NextResponse.json({
        success: true,
        bound: true,
        caja: resolvedBoundCaja,
        boundCaja: resolvedBoundCaja,
        ...(issuedDeviceToken ? { device_token: issuedDeviceToken } : {}),
        cajasLibres,
        cajasCatalogo: safeCajas,
        existePrincipalVinculada,
        principalInfo,
      });
    }

    return NextResponse.json({
      success: true,
      bound: false,
      cajasLibres,
      cajasCatalogo: safeCajas,
      existePrincipalVinculada,
      principalInfo,
    });
  } catch (err: unknown) {
    const errMsg =
      err instanceof Error
        ? err.message
        : typeof (err as { message?: unknown })?.message === 'string'
          ? String((err as { message: string }).message)
          : 'Error consultando cajas';
    return NextResponse.json(
      { success: false, error: errMsg },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') || 'local';
    const rl = checkRateLimit(`pos-cajas:${ip}`, 20, 300_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: `Demasiados intentos. Espera ${rl.retryAfterSec}s.` },
        { status: 429 }
      );
    }
    const body = await req.json();
    const action = String(body?.action || 'VINCULAR_Y_VALIDAR_CAJA');
    const supabase = getSupabase();

    if (action === 'DESVINCULAR_PROPIO_EQUIPO') {
      const deviceId = String(body?.device_id || '').trim();
      const cajaId = String(body?.caja_id || '').trim();
      if (!deviceId || !cajaId) {
        return NextResponse.json({ success: false, error: 'Faltan datos del dispositivo.' }, { status: 400 });
      }
      await supabase
        .from('pos_cajas')
        .update({
          device_id: null,
          device_token_hash: null,
          ip_local: '',
          ultima_conexion_at: null,
        })
        .eq('id', cajaId)
        .eq('device_id', deviceId);
      return NextResponse.json({ success: true });
    }

    if (action !== 'VINCULAR_Y_VALIDAR_CAJA') {
      return NextResponse.json({ success: false, error: 'Acción no soportada' }, { status: 400 });
    }

    const cajaId = String(body?.caja_id || '').trim();
    const pairingCode = String(body?.pairing_code || '').trim().toUpperCase();
    const passwordCaja = String(body?.password_caja || '').trim();
    const deviceId = String(body?.device_id || '').trim();
    const ipLocal = String(body?.ip_local || '').trim();

    if ((!cajaId && !pairingCode) || !passwordCaja || !deviceId) {
      return NextResponse.json(
        { success: false, error: 'Debes seleccionar una terminal e ingresar su contraseña.' },
        { status: 400 }
      );
    }

    let query = supabase.from('pos_cajas').select('*').eq('activa', true);
    if (cajaId) {
      query = query.eq('id', cajaId);
    } else {
      query = query.eq('pairing_code', pairingCode);
    }
    const { data: caja, error } = await query.maybeSingle();

    if (error) throw error;
    if (!caja) {
      return NextResponse.json({ success: false, error: 'La terminal seleccionada no existe o está inactiva.' }, { status: 404 });
    }
    if (String(caja.password_caja) !== passwordCaja) {
      return NextResponse.json({ success: false, error: 'Contraseña de terminal incorrecta.' }, { status: 401 });
    }
    if (caja.device_id && caja.device_id !== deviceId) {
      return NextResponse.json(
        {
          success: false,
          error: `La terminal "${caja.nombre}" ya está vinculada a otro equipo (${caja.ip_local || 'activo'}). Libérala desde Administración POS si deseas reasignarla.`,
        },
        { status: 409 }
      );
    }

    // Liberar cualquier terminal previa vinculada a este mismo device_id para evitar colisión de índice único
    await supabase
      .from('pos_cajas')
      .update({
        device_id: null,
        device_token_hash: null,
        ip_local: '',
        ultima_conexion_at: null,
      })
      .eq('device_id', deviceId)
      .neq('id', caja.id);

    const deviceToken = generateDeviceToken();
    const deviceTokenHash = hashDeviceToken(deviceToken);

    const { data: updated, error: errUpd } = await supabase
      .from('pos_cajas')
      .update({
        device_id: deviceId,
        device_token_hash: deviceTokenHash,
        ip_local: ipLocal && ipLocal !== 'WEB' ? ipLocal : caja.ip_local || '',
        ultima_conexion_at: new Date().toISOString(),
      })
      .eq('id', caja.id)
      .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, pairing_code, allow_cloud_mobile, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
      .single();

    if (errUpd) throw errUpd;

    const principalInfo = await fetchPrincipalInfo(supabase);

    return NextResponse.json({
      success: true,
      caja: updated,
      device_token: deviceToken,
      principalInfo,
    });
  } catch (err: unknown) {
    const errMsg =
      err instanceof Error
        ? err.message
        : typeof (err as { message?: unknown })?.message === 'string'
          ? String((err as { message: string }).message)
          : 'Error vinculando terminal';
    return NextResponse.json(
      { success: false, error: errMsg },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { hashWaiterPin, isComanderoActionAllowed } from '@/lib/posMultiTerminal';
import { resolveEffectivePermissions, type CargoPermissions } from '@/lib/rbacPermissions';
import {
  evaluateBridgeGuards,
  hashDeviceToken,
  isPrincipalOnlineByHeartbeat,
} from '@/lib/comanderoBridgeSecurity';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

function extractBearerToken(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return String(req.headers.get('x-eliana-device-token') || '').trim();
}

async function resolveBridgeContext(req: NextRequest, bodyDeviceId?: string) {
  const supabase = getSupabase();
  const token = extractBearerToken(req);
  const deviceId = String(
    bodyDeviceId || req.headers.get('x-eliana-device-id') || new URL(req.url).searchParams.get('device_id') || ''
  ).trim();

  if (!token || !deviceId) {
    return {
      ok: false as const,
      status: 401,
      code: 'UNBOUND_TERMINAL' as const,
      error: 'Dispositivo no autenticado. Vincula esta comandera nuevamente.',
    };
  }

  const tokenHash = hashDeviceToken(token);
  const { data: terminal } = await supabase
    .from('pos_cajas')
    .select('id, nombre, es_principal, tipo_terminal, device_id, device_token_hash, activa, allow_cloud_mobile, ip_local')
    .eq('device_id', deviceId)
    .maybeSingle();

  const todayStr = getColombiaDateStr();
  const [{ data: principalRow }, { data: openShifts }] = await Promise.all([
    supabase
      .from('pos_cajas')
      .select('id, nombre, ip_local, ultima_conexion_at, device_id')
      .eq('activa', true)
      .eq('es_principal', true)
      .limit(1)
      .maybeSingle(),
    supabase
      .from('libro_caja_sesiones')
      .select('id, caja_nombre')
      .eq('fecha', todayStr)
      .eq('estado', 'ABIERTA'),
  ]);

  const tokenMatches = Boolean(
    terminal && terminal.device_token_hash && terminal.device_token_hash === tokenHash
  );
  const hasOpenShift = Array.isArray(openShifts) && openShifts.length > 0;
  const principalLastSeenIso = principalRow?.ultima_conexion_at
    ? String(principalRow.ultima_conexion_at)
    : null;

  return {
    ok: true as const,
    supabase,
    todayStr,
    terminal,
    tokenMatches,
    hasOpenShift,
    principalRow,
    principalLastSeenIso,
    principalOnline: isPrincipalOnlineByHeartbeat(principalLastSeenIso),
  };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await resolveBridgeContext(req);
    if (!ctx.ok) {
      return NextResponse.json(
        { success: false, code: ctx.code, error: ctx.error },
        { status: ctx.status }
      );
    }

    if (!ctx.terminal || !ctx.tokenMatches) {
      return NextResponse.json(
        {
          success: false,
          code: 'UNBOUND_TERMINAL',
          unbound: true,
          error: 'Esta comandera fue liberada desde Administración POS.',
        },
        { status: 401 }
      );
    }

    if (!ctx.terminal.activa || ctx.terminal.allow_cloud_mobile === false) {
      return NextResponse.json(
        {
          success: false,
          code: 'CLOUD_MOBILE_DISABLED',
          error: 'Acceso móvil deshabilitado para esta comandera.',
        },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const lite = searchParams.get('lite') === '1';
    const { supabase, todayStr } = ctx;

    // Registrar pulso vivo de la comandera
    void supabase
      .from('pos_cajas')
      .update({ ultima_conexion_at: new Date().toISOString() })
      .eq('id', ctx.terminal.id);

    const [{ data: mesas, error: errM }, { data: ordenes, error: errO }] = await Promise.all([
      supabase.from('pos_mesas').select('*').order('numero', { ascending: true }),
      supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
        .or(`fecha.eq.${todayStr},estado.in.(ABIERTA,PRECUENTA)`)
        .order('created_at', { ascending: false }),
    ]);

    if (errM) throw errM;
    if (errO) throw errO;

    let productos: unknown[] | undefined;
    let operarios: unknown[] | undefined;

    if (!lite) {
      const [{ data: prodsData }, { data: opsData }, { data: cargosData }, { data: gruposComp }, { data: opcionesComp }] =
        await Promise.all([
          supabase
            .from('productos_venta')
            .select(
              'id, codigo, nombre, categoria, subcategoria, precio_total, precio_neto, impoconsumo, tarifa_impoconsumo, tarifa_iva, activo, costo_unitario, precio_mayoreo, existencia, inv_minimo, inv_maximo, controla_inventario, es_compuesto, precio_editable_pos'
            )
            .eq('activo', true)
            .order('nombre', { ascending: true }),
          supabase
            .from('libro_caja_usuarios')
            .select('id, username, nombre_cajero, cargo_area, permisos_override, telefono, correo, rol_sistema, pos_pin, password_pin')
            .eq('activo', true)
            .order('nombre_cajero', { ascending: true }),
          supabase.from('pos_cargos').select('*').order('orden', { ascending: true }),
          supabase.from('pos_producto_grupos').select('*').order('orden', { ascending: true }),
          supabase.from('pos_producto_grupo_opciones').select('*').order('orden', { ascending: true }),
        ]);

      const opcionesByGrupo = new Map<string, any[]>();
      for (const op of opcionesComp || []) {
        const list = opcionesByGrupo.get(op.grupo_id) || [];
        list.push(op);
        opcionesByGrupo.set(op.grupo_id, list);
      }
      const gruposByProducto = new Map<string, any[]>();
      for (const gr of gruposComp || []) {
        const list = gruposByProducto.get(gr.producto_id) || [];
        list.push({ ...gr, opciones: opcionesByGrupo.get(gr.id) || [] });
        gruposByProducto.set(gr.producto_id, list);
      }

      productos = (prodsData || []).map((p: any) => ({
        ...p,
        grupos_compuesto: gruposByProducto.get(p.id) || [],
      }));

      const cargosByName = new Map<string, Partial<CargoPermissions>>();
      for (const c of cargosData || []) {
        if (c?.nombre) cargosByName.set(String(c.nombre).trim().toLowerCase(), c as Partial<CargoPermissions>);
      }

      operarios = await Promise.all(
        (opsData || []).map(async (op: any) => {
          const rawPin = String(op.pos_pin || op.password_pin || '').trim();
          const pin_hash = rawPin ? await hashWaiterPin(String(op.id), rawPin) : undefined;
          const cargoName = String(op.cargo_area || 'Servicio').trim();
          const perms = resolveEffectivePermissions({
            username: op.username,
            role: op.rol_sistema,
            cargoArea: cargoName,
            cargoRecord: cargosByName.get(cargoName.toLowerCase()),
            override: (op.permisos_override as Partial<CargoPermissions> | null) || null,
          });
          return {
            id: op.id,
            username: op.username,
            nombre_cajero: op.nombre_cajero,
            cargo_area: cargoName,
            telefono: op.telefono,
            correo: op.correo,
            rol_sistema: op.rol_sistema,
            has_pin: Boolean(rawPin),
            ...(pin_hash ? { pin_hash } : {}),
            acceso_admin_total: perms.acceso_admin_total,
            acceso_pos_caja: perms.acceso_pos_caja,
            acceso_comandas: perms.acceso_comandas,
            es_domiciliario: perms.es_domiciliario,
            aplica_consumo_personal: perms.aplica_consumo_personal,
          };
        })
      );
    }

    const ordenesEnriquecidas = (ordenes || []).map((o: any) => ({
      ...o,
      items: Array.isArray(o.items)
        ? o.items.sort((a: any, b: any) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
        : [],
    }));

    return NextResponse.json({
      success: true,
      mesas: mesas || [],
      ordenes: ordenesEnriquecidas,
      ...(productos !== undefined ? { productos } : {}),
      ...(operarios !== undefined ? { operarios } : {}),
      turnoCajaAbierto: ctx.hasOpenShift,
      cajaPrincipalOnline: ctx.principalOnline,
      principalIpLocal: ctx.principalRow?.ip_local || '',
      ultimaConexionPrincipalAt: ctx.principalLastSeenIso,
      syncedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error en puente comandero' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const ctx = await resolveBridgeContext(req, body?.device_id);
    if (!ctx.ok) {
      return NextResponse.json(
        { success: false, code: ctx.code, error: ctx.error },
        { status: ctx.status }
      );
    }

    const guard = evaluateBridgeGuards({
      terminalFound: Boolean(ctx.terminal),
      terminalActiva: Boolean(ctx.terminal?.activa),
      allowCloudMobile: ctx.terminal?.allow_cloud_mobile !== false,
      tokenMatches: ctx.tokenMatches,
      hasOpenShift: ctx.hasOpenShift,
      principalLastSeenIso: ctx.principalLastSeenIso,
    });

    if (!guard.ok) {
      return NextResponse.json(
        { success: false, code: guard.code, error: guard.error },
        { status: guard.status }
      );
    }

    const action = String(body?.action || '').trim();
    if (
      action !== 'ENCOLAR_IMPRESION_COMANDA' &&
      action !== 'AVANZAR_KDS_COCINA' &&
      !isComanderoActionAllowed(action, true).allowed
    ) {
      return NextResponse.json(
        {
          success: false,
          code: 'COMANDERO_FORBIDDEN',
          error: `Acción "${action}" no permitida desde Comandero.`,
        },
        { status: 403 }
      );
    }

    const { supabase, todayStr, terminal } = ctx;
    const cajaNombre = terminal!.nombre;
    const cajeroNombre = String(body?.cajero_nombre || 'Mesero').trim();

    if (action === 'ABRIR_O_AGREGAR_ORDEN') {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_abrir_o_agregar_orden', {
        p_payload: {
          ...body,
          fecha: todayStr,
          periodo_id: `per-${todayStr.slice(0, 7)}`,
          caja_nombre: cajaNombre,
          cajero_nombre: cajeroNombre,
        },
      });
      if (rpcErr) {
        return NextResponse.json({ success: false, error: rpcErr.message }, { status: 422 });
      }
      return NextResponse.json({
        success: true,
        orden: rpcRes?.orden || null,
        items: rpcRes?.items || [],
      });
    }

    if (action === 'ACTUALIZAR_CANTIDAD') {
      const { item_id, orden_id, cantidad } = body;
      const qty = Math.max(1, Number(cantidad || 1));
      const { data: it } = await supabase.from('pos_orden_items').select('*').eq('id', item_id).single();
      if (!it) {
        return NextResponse.json({ success: false, error: 'Ítem no encontrado' }, { status: 404 });
      }
      const subtotal = Math.round(Number(it.precio_unitario || 0) * qty);
      await supabase
        .from('pos_orden_items')
        .update({ cantidad: qty, subtotal })
        .eq('id', item_id);

      const { data: activos } = await supabase
        .from('pos_orden_items')
        .select('subtotal')
        .eq('orden_id', orden_id)
        .neq('estado_comanda', 'ANULADO');
      const total = Math.round((activos || []).reduce((acc, x) => acc + Number(x.subtotal || 0), 0));
      await supabase
        .from('pos_ordenes')
        .update({ subtotal_bruto: total, gran_total: total, updated_at: new Date().toISOString() })
        .eq('id', orden_id);

      return NextResponse.json({ success: true });
    }

    if (action === 'ANULAR_ITEM_ORDEN') {
      const { item_id, orden_id, motivo = 'Ajuste desde comandera móvil' } = body;
      await supabase
        .from('pos_orden_items')
        .update({ estado_comanda: 'ANULADO', anulado_por: cajeroNombre, motivo_anulacion: motivo })
        .eq('id', item_id);
      const { data: activos } = await supabase
        .from('pos_orden_items')
        .select('subtotal')
        .eq('orden_id', orden_id)
        .neq('estado_comanda', 'ANULADO');
      const total = Math.round((activos || []).reduce((acc, x) => acc + Number(x.subtotal || 0), 0));
      await supabase
        .from('pos_ordenes')
        .update({ subtotal_bruto: total, gran_total: total, updated_at: new Date().toISOString() })
        .eq('id', orden_id);
      return NextResponse.json({ success: true });
    }

    if (action === 'ENVIAR_COMANDA') {
      const { orden_id } = body;
      const nowIso = new Date().toISOString();
      const { data: pendientes } = await supabase
        .from('pos_orden_items')
        .select('*')
        .eq('orden_id', orden_id)
        .eq('estado_comanda', 'PENDIENTE');
      if (pendientes && pendientes.length > 0) {
        await supabase
          .from('pos_orden_items')
          .update({
            estado_comanda: 'COMANDADO',
            estado_kds: 'NUEVO',
            comandado_at: nowIso,
          })
          .in(
            'id',
            pendientes.map((p: any) => p.id)
          );
      }
      await supabase
        .from('pos_ordenes')
        .update({
          estado_cocina: 'NUEVO',
          cocina_updated_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', orden_id);
      return NextResponse.json({ success: true, comandados: pendientes || [] });
    }

    if (action === 'AVANZAR_KDS_COCINA') {
      const { orden_id, estado_cocina } = body;
      const nextEstado = String(estado_cocina || '').trim().toUpperCase();
      if (!orden_id || !['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO'].includes(nextEstado)) {
        return NextResponse.json({ success: false, error: 'Estado Kanban inválido' }, { status: 400 });
      }
      const nowIso = new Date().toISOString();
      await supabase
        .from('pos_ordenes')
        .update({ estado_cocina: nextEstado, cocina_updated_at: nowIso, updated_at: nowIso })
        .eq('id', orden_id);
      await supabase
        .from('pos_orden_items')
        .update({ estado_kds: nextEstado })
        .eq('orden_id', orden_id)
        .eq('estado_comanda', 'COMANDADO');
      return NextResponse.json({ success: true });
    }

    if (action === 'CAMBIAR_ESTADO_MANUAL_MESA') {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc(
        'rpc_pos_cambiar_estado_manual_mesa',
        {
          p_payload: {
            mesa_id: body.mesa_id || null,
            mesa_numero: body.mesa_numero ?? null,
            estado_manual: body.estado_manual ?? null,
            motivo: body.motivo || '',
            usuario_nombre: cajeroNombre || cajaNombre,
            mesero_nombre: body.mesero_nombre || cajeroNombre || null,
          },
        }
      );
      if (rpcErr) {
        return NextResponse.json({ success: false, error: rpcErr.message }, { status: 422 });
      }
      return NextResponse.json({ success: true, mesa: rpcRes?.mesa || null });
    }

    if (action === 'ENCOLAR_IMPRESION_COMANDA') {
      const { orden_id = null, estacion = 'COCINA', printer_ip = null, contenido_escpos = '' } = body;
      const cleanContent = String(contenido_escpos || '').trim();
      if (!cleanContent) {
        return NextResponse.json({ success: false, error: 'contenido_escpos requerido' }, { status: 400 });
      }
      const { data: inserted, error: insErr } = await supabase
        .from('pos_cola_impresion')
        .insert({
          fecha: todayStr,
          orden_id: orden_id || null,
          estacion: String(estacion || 'COCINA'),
          printer_ip: printer_ip || null,
          contenido_escpos: cleanContent,
          creado_por: cajeroNombre || cajaNombre,
          estado: 'PENDIENTE',
        })
        .select('id')
        .single();
      if (insErr) throw insErr;
      return NextResponse.json({ success: true, id: inserted?.id });
    }

    return NextResponse.json({ success: false, error: 'Acción no soportada en puente' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error ejecutando operación' },
      { status: 500 }
    );
  }
}

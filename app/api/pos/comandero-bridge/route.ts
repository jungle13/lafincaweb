import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getColombiaDateStr } from '@/lib/dateUtils';
import {
  hashOperarioPassword,
  hashWaiterPin,
  isComanderoActionAllowed,
  isOrderOwnedByWaiter,
  resolvePendingGroupItemForUpdate,
  validateGroupItemsServerPricing,
} from '@/lib/posMultiTerminal';
import { getServerUsersMap, normalizeSystemRole } from '@/lib/authServer';
import { SUPER_ADMIN_USERNAMES, resolveEffectivePermissions, type CargoPermissions } from '@/lib/rbacPermissions';
import { verifyStrictAnnulmentAuthorizerPin } from '@/lib/supervisorAuth';
import { registrarMermaPorCancelacionComandada } from '@/services/kardexService';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import { DEFAULT_ELIANA_POS_CONFIG, type ElianaPosConfig } from '@/lib/posConfig';
import { sortAndGroupMenuDelDiaItems } from '@/lib/menuDelDiaClassifier';
import {
  evaluateBridgeGuards,
  hashDeviceToken,
  isPrincipalOnlineByHeartbeat,
} from '@/lib/comanderoBridgeSecurity';
import {
  AMBIGUOUS_PIN_ERROR_MESSAGE,
  extractEffectiveOperarioPosPin,
  isValidFourDigitPin,
} from '@/lib/posPinAuthEngine';
import { getPosCatalogVersionCached } from '@/lib/posCatalogCache';
import { getContiguousTableAnalysis, getOrdenMesaNumeros } from '@/lib/posContiguousTables';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const LITE_BRIDGE_CACHE_TTL_MS = 2_500;
const LITE_CATALOG_VERSION_TTL_MS = 30_000;

interface LiteBridgeSnapshotCacheEntry {
  expiresAt: number;
  todayStr: string;
  mesas: unknown[];
  ordenesEnriquecidas: unknown[];
  ordenesSig: Array<[unknown, unknown, unknown, unknown, number]>;
  catalogVersion: string;
}

let liteBridgeSnapshotCache: LiteBridgeSnapshotCacheEntry | null = null;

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
    .select('id, nombre, es_principal, tipo_terminal, device_id, device_token_hash, activa, allow_cloud_mobile, ip_local, ultima_conexion_at, impresora_comandas_id, impresora_recibos_id')
    .eq('device_id', deviceId)
    .maybeSingle();

  const todayStr = getColombiaDateStr();
  const [{ data: principalRow }, { data: openShifts }] = await Promise.all([
    supabase
      .from('pos_cajas')
      .select('id, nombre, ip_local, ultima_conexion_at, device_id, impresora_recibos_id, impresora_comandas_id')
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

    // Registrar pulso vivo de la comandera con throttle de 60s
    const prevSeenIso = ctx.terminal.ultima_conexion_at ? String(ctx.terminal.ultima_conexion_at) : null;
    const prevSeenMs = prevSeenIso ? Date.parse(prevSeenIso) : NaN;
    if (!Number.isFinite(prevSeenMs) || Date.now() - prevSeenMs >= 60_000) {
      void supabase
        .from('pos_cajas')
        .update({ ultima_conexion_at: new Date().toISOString() })
        .eq('id', ctx.terminal.id);
    }

    const nowMs = Date.now();
    let mesas: unknown[] = [];
    let ordenesEnriquecidas: unknown[] = [];
    let ordenesSig: Array<[unknown, unknown, unknown, unknown, number]> | null = null;
    let catalogVersion = '';

    if (
      lite &&
      liteBridgeSnapshotCache &&
      liteBridgeSnapshotCache.expiresAt > nowMs &&
      liteBridgeSnapshotCache.todayStr === todayStr
    ) {
      mesas = liteBridgeSnapshotCache.mesas;
      ordenesEnriquecidas = liteBridgeSnapshotCache.ordenesEnriquecidas;
      ordenesSig = liteBridgeSnapshotCache.ordenesSig;
      catalogVersion = liteBridgeSnapshotCache.catalogVersion;
    } else {
      const ordenesQuery = lite
        ? supabase
            .from('pos_ordenes')
            .select('*, items:pos_orden_items(*)')
            .in('estado', ['ABIERTA', 'PRECUENTA'])
            .order('created_at', { ascending: false })
        : supabase
            .from('pos_ordenes')
            .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
            .or(`fecha.eq.${todayStr},estado.in.(ABIERTA,PRECUENTA)`)
            .order('created_at', { ascending: false });

      const [
        { data: mesasData, error: errM },
        { data: ordenesData, error: errO },
        catVersion,
      ] = await Promise.all([
        supabase.from('pos_mesas').select('*').order('numero', { ascending: true }),
        ordenesQuery,
        lite
          ? getPosCatalogVersionCached(supabase, null, LITE_CATALOG_VERSION_TTL_MS)
          : getPosCatalogVersionCached(supabase),
      ]);

      if (errM) throw errM;
      if (errO) throw errO;

      mesas = mesasData || [];
      ordenesEnriquecidas = (ordenesData || []).map((o: any) => ({
        ...o,
        items: Array.isArray(o.items)
          ? o.items.sort((a: any, b: any) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
          : [],
      }));
      catalogVersion = catVersion;

      if (lite) {
        ordenesSig = ordenesEnriquecidas.map((o: any) => [
          o.id,
          o.estado,
          o.updated_at || '',
          o.gran_total || 0,
          Array.isArray(o.items) ? o.items.length : 0,
        ]);
        liteBridgeSnapshotCache = {
          expiresAt: nowMs + LITE_BRIDGE_CACHE_TTL_MS,
          todayStr,
          mesas,
          ordenesEnriquecidas,
          ordenesSig,
          catalogVersion,
        };
      }
    }

    let productos: unknown[] | undefined;
    let categorias: unknown[] | undefined;
    let operarios: unknown[] | undefined;
    let empresaConfig: Record<string, unknown> | undefined;
    let cajasCatalogo: unknown[] | undefined;
    let dispositivos: unknown[] | undefined;

    if (!lite) {
      const [
        { data: prodsData },
        { data: catsData },
        { data: opsData },
        { data: cargosData },
        { data: gruposComp },
        { data: opcionesComp },
        { data: empData },
        { data: cajasData },
        { data: dispData },
      ] = await Promise.all([
        supabase
          .from('productos_venta')
          .select(
            'id, codigo, nombre, categoria, subcategoria, precio_total, precio_neto, impoconsumo, tarifa_impoconsumo, tarifa_iva, activo, costo_unitario, precio_mayoreo, existencia, inv_minimo, inv_maximo, controla_inventario, es_compuesto, es_grupo_menu_dia, modo_precio, precio_editable_pos, paso_menu_dia, orden_menu_dia, requiere_comanda'
          )
          .eq('activo', true)
          .order('nombre', { ascending: true }),
        supabase
          .from('pos_categorias')
          .select('id, nombre, es_inventariable, requiere_comanda, orden, activa')
          .eq('activa', true)
          .order('orden', { ascending: true }),
        supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, cargo_area, permisos_override, telefono, correo, rol_sistema, pos_pin, password_pin, password_sistema')
          .eq('activo', true)
          .order('nombre_cajero', { ascending: true }),
        supabase.from('pos_cargos').select('*').order('orden', { ascending: true }),
        supabase.from('pos_producto_grupos').select('*').order('orden', { ascending: true }),
        supabase.from('pos_producto_grupo_opciones').select('*').order('orden', { ascending: true }),
        supabase.from('empresa_config').select('*').eq('id', 1).maybeSingle(),
        supabase
          .from('pos_cajas')
          .select('id, nombre, es_principal, tipo_terminal, activa, ip_local, impresora_recibos_id, impresora_comandas_id')
          .eq('activa', true),
        supabase
          .from('pos_dispositivos')
          .select('id, nombre, tipo, rol_uso, conexion, direccion, ancho_papel, caja_host_usb_id, host_ip_lan, caja_asignada_id, es_contingencia_cocina, activo')
          .eq('activo', true),
      ]);

      if (empData && typeof empData === 'object') {
        empresaConfig = empData as Record<string, unknown>;
      }
      cajasCatalogo = cajasData || [];
      dispositivos = dispData || [];
      categorias = catsData || [];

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
          const rawPass = String(op.password_sistema || '').trim();
          const pin_hash = rawPin ? await hashWaiterPin(String(op.id), rawPin) : undefined;
          const pass_hash = rawPass ? await hashOperarioPassword(String(op.id), rawPass) : undefined;
          const cargoName = String(op.cargo_area || 'Servicio').trim();
          const unameLower = String(op.username || '').trim().toLowerCase();
          const perms = resolveEffectivePermissions({
            username: op.username,
            role: op.rol_sistema,
            cargoArea: cargoName,
            cargoRecord: cargosByName.get(cargoName.toLowerCase()),
            override: (op.permisos_override as Partial<CargoPermissions> | null) || null,
          });
          const normRole = normalizeSystemRole(op.rol_sistema, op.username);
          const is_admin_authorizer =
            normRole === 'ADMIN' ||
            normRole === 'GESTOR' ||
            perms.acceso_admin_total === true ||
            (SUPER_ADMIN_USERNAMES as readonly string[]).includes(unameLower);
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
            ...(pass_hash ? { pass_hash } : {}),
            is_admin_authorizer,
            acceso_admin_total: perms.acceso_admin_total,
            acceso_pos_caja: perms.acceso_pos_caja,
            acceso_comandas: perms.acceso_comandas,
            es_domiciliario: perms.es_domiciliario,
            aplica_consumo_personal: perms.aplica_consumo_personal,
          };
        })
      );
      const existingUsernames = new Set(
        operarios.map((o: any) => String(o.username || '').trim().toLowerCase()).filter(Boolean)
      );
      const srvUsers = getServerUsersMap();
      for (const [srvUsername, srvRec] of Object.entries(srvUsers)) {
        const cleanU = String(srvUsername || '').trim().toLowerCase();
        if (!cleanU || existingUsernames.has(cleanU)) continue;
        const srvPass = String(srvRec?.password || '').trim();
        if (!srvPass) continue;
        const virtualId = `srv:${cleanU}`;
        operarios.push({
          id: virtualId,
          username: cleanU,
          nombre_cajero: srvRec?.name || cleanU,
          cargo_area: 'Administración',
          rol_sistema: 'ADMIN',
          has_pin: false,
          pass_hash: await hashOperarioPassword(virtualId, srvPass),
          is_admin_authorizer: true,
          acceso_admin_total: true,
          acceso_pos_caja: true,
          acceso_comandas: true,
          es_domiciliario: false,
          aplica_consumo_personal: false,
        });
      }
    }

    const payload = {
      success: true,
      mesas,
      ordenes: ordenesEnriquecidas,
      ...(productos !== undefined ? { productos } : {}),
      ...(categorias !== undefined ? { categorias } : {}),
      ...(operarios !== undefined ? { operarios } : {}),
      ...(empresaConfig !== undefined ? { empresaConfig } : {}),
      ...(cajasCatalogo !== undefined ? { cajasCatalogo } : {}),
      ...(dispositivos !== undefined ? { dispositivos } : {}),
      turnoCajaAbierto: ctx.hasOpenShift,
      cajaPrincipalOnline: ctx.principalOnline,
      principalIpLocal: ctx.principalRow?.ip_local || '',
      ultimaConexionPrincipalAt: ctx.principalLastSeenIso,
      catalogVersion,
      syncedAt: new Date().toISOString(),
    };

    if (lite) {
      const sigSource = JSON.stringify({
        catalogVersion,
        hasOpenShift: ctx.hasOpenShift,
        principalOnline: ctx.principalOnline,
        principalIp: ctx.principalRow?.ip_local || '',
        mesas,
        ordenesSig: ordenesSig || [],
      });
      const etag = `"${createHash('sha1').update(sigSource).digest('hex').slice(0, 16)}"`;
      const ifNoneMatch = req.headers.get('if-none-match');
      const headers = {
        ETag: etag,
        'Cache-Control': 'private, no-cache, must-revalidate',
      };
      if (ifNoneMatch && ifNoneMatch === etag) {
        return new NextResponse(null, { status: 304, headers });
      }
      return NextResponse.json(payload, { headers });
    }

    return NextResponse.json(payload);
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

    const rawAction = String(body?.action || '').trim();
    const action = rawAction === 'ACTUALIZAR_ESTADO_COCINA' ? 'AVANZAR_KDS_COCINA' : rawAction;
    if (
      action !== 'ENCOLAR_IMPRESION_COMANDA' &&
      action !== 'AVANZAR_KDS_COCINA' &&
      action !== 'VERIFY_COMANDERO_PIN_LOGIN' &&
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

    if (action === 'VERIFY_COMANDERO_PIN_LOGIN') {
      const cleanPin = String(body?.pin ?? '').trim();
      if (!isValidFourDigitPin(cleanPin)) {
        return NextResponse.json(
          {
            ok: false,
            code: 'INVALID_PIN',
            error: 'El PIN debe ser de exactamente 4 dígitos numéricos.',
          },
          { status: 401 }
        );
      }

      const [{ data: dbUsers }, { data: dbCargos }] = await Promise.all([
        supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, cargo_area, telefono, correo, permisos_override, rol_sistema, pos_pin, password_pin, activo')
          .eq('activo', true),
        supabase.from('pos_cargos').select('*'),
      ]);

      const cargosByName = new Map<string, Partial<CargoPermissions>>();
      for (const c of dbCargos || []) {
        if (c?.nombre) cargosByName.set(String(c.nombre).trim().toLowerCase(), c as Partial<CargoPermissions>);
      }

      const eligibleMatches: Array<Record<string, unknown>> = [];
      let matchedNoPermission = false;

      for (const u of dbUsers || []) {
        const effPin = extractEffectiveOperarioPosPin(u);
        if (effPin !== cleanPin) continue;

        const cargoName = String(u.cargo_area || 'Servicio').trim();
        const unameLower = String(u.username || '').trim().toLowerCase();
        const perms = resolveEffectivePermissions({
          username: u.username,
          role: u.rol_sistema,
          cargoArea: cargoName,
          cargoRecord: cargosByName.get(cargoName.toLowerCase()),
          override: (u.permisos_override as Partial<CargoPermissions> | null) || null,
        });
        const eligible = Boolean(perms.acceso_comandas || perms.acceso_admin_total) && !perms.es_domiciliario;
        if (!eligible) {
          matchedNoPermission = true;
          continue;
        }

        const normRole = normalizeSystemRole(u.rol_sistema, u.username);
        const is_admin_authorizer =
          normRole === 'ADMIN' ||
          normRole === 'GESTOR' ||
          perms.acceso_admin_total === true ||
          (SUPER_ADMIN_USERNAMES as readonly string[]).includes(unameLower);
        const pin_hash = await hashWaiterPin(String(u.id), cleanPin);

        eligibleMatches.push({
          id: u.id,
          username: u.username,
          nombre_cajero: u.nombre_cajero,
          cargo_area: cargoName,
          telefono: u.telefono ?? '',
          correo: u.correo ?? '',
          rol_sistema: u.rol_sistema,
          has_pin: true,
          pin_hash,
          is_admin_authorizer,
          acceso_admin_total: perms.acceso_admin_total,
          acceso_pos_caja: perms.acceso_pos_caja,
          acceso_comandas: perms.acceso_comandas,
          es_domiciliario: perms.es_domiciliario,
          aplica_consumo_personal: perms.aplica_consumo_personal,
        });
      }

      if (eligibleMatches.length > 1) {
        return NextResponse.json(
          {
            ok: false,
            code: 'AMBIGUOUS_PIN',
            error: AMBIGUOUS_PIN_ERROR_MESSAGE,
          },
          { status: 409 }
        );
      }

      if (eligibleMatches.length === 1) {
        return NextResponse.json({
          ok: true,
          waiter: eligibleMatches[0],
        });
      }

      if (matchedNoPermission) {
        return NextResponse.json(
          {
            ok: false,
            code: 'INSUFFICIENT_PERMISSIONS',
            error: 'Este usuario no tiene permiso para ingresar en comanderas.',
          },
          { status: 403 }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          code: 'INVALID_PIN',
          error: 'PIN incorrecto. Verifica e intenta de nuevo.',
        },
        { status: 401 }
      );
    }

    const cajaNombre = terminal!.nombre;
    const cajeroNombre = String(body?.cajero_nombre || 'Mesero').trim();

    const isSameOwnerOrAdmin = async (
      ordenId: string | null | undefined,
      isActorAdmin?: boolean
    ): Promise<{ ok: true } | { ok: false; owner: string }> => {
      if (!ordenId) return { ok: true };
      const lowerActor = cajeroNombre.trim().toLowerCase();
      const actorIsAdmin =
        Boolean(isActorAdmin) ||
        ['admin', 'administradora', 'eliana', 'arturo', 'jackeline'].includes(lowerActor);
      if (actorIsAdmin) return { ok: true };
      const { data: ord } = await supabase
        .from('pos_ordenes')
        .select('mesero_nombre, creado_por_usuario')
        .eq('id', ordenId)
        .maybeSingle();
      const owner = String(ord?.mesero_nombre || ord?.creado_por_usuario || '').trim();
      if (!isOrderOwnedByWaiter(ord, cajeroNombre, actorIsAdmin)) {
        return { ok: false, owner };
      }
      return { ok: true };
    };

    const recalcularOrdenBridge = async (ordenId: string) => {
      const [{ data: activos }, { data: ordExtras }] = await Promise.all([
        supabase
          .from('pos_orden_items')
          .select('subtotal, impuesto_valor')
          .eq('orden_id', ordenId)
          .neq('estado_comanda', 'ANULADO'),
        supabase
          .from('pos_ordenes')
          .select('descuento, propina, costo_domicilio')
          .eq('id', ordenId)
          .maybeSingle(),
      ]);
      const subtotalBruto = Math.round((activos || []).reduce((acc, x) => acc + Number(x.subtotal || 0), 0));
      const imp = Math.round((activos || []).reduce((acc, x) => acc + Number(x.impuesto_valor || 0), 0));
      const descuento = Number(ordExtras?.descuento || 0);
      const propina = Number(ordExtras?.propina || 0);
      const costoDomicilio = Number(ordExtras?.costo_domicilio || 0);
      const granTotal = Math.max(0, Math.round(subtotalBruto - descuento + propina + costoDomicilio));
      await supabase
        .from('pos_ordenes')
        .update({ subtotal_bruto: subtotalBruto, impoconsumo: imp, gran_total: granTotal, updated_at: new Date().toISOString() })
        .eq('id', ordenId);
    };

    const resolveEmpresaThermalConfig = async (): Promise<ElianaPosConfig> => {
      try {
        const { data: emp } = await supabase
          .from('empresa_config')
          .select('nombre_comercial, razon_social, nit, direccion, telefono, lema_fiscal, subtitulo, mensaje_pie_ticket')
          .eq('id', 1)
          .maybeSingle();
        if (!emp) return DEFAULT_ELIANA_POS_CONFIG;
        return {
          ...DEFAULT_ELIANA_POS_CONFIG,
          nombreComercial: String(emp.nombre_comercial || emp.razon_social || '').trim() || DEFAULT_ELIANA_POS_CONFIG.nombreComercial,
          subtituloComercial: String(emp.lema_fiscal || emp.subtitulo || '').trim(),
          nit: String(emp.nit || '').trim(),
          direccion: String(emp.direccion || '').trim(),
          telefono: String(emp.telefono || '').trim(),
          mensajePieTicket: String(emp.mensaje_pie_ticket || '').trim() || DEFAULT_ELIANA_POS_CONFIG.mensajePieTicket,
        };
      } catch {
        return DEFAULT_ELIANA_POS_CONFIG;
      }
    };

    const resolveTerminalPrinterRoute = async (
      purpose: 'COMANDA' | 'PRECUENTA' = 'COMANDA'
    ): Promise<{ printerIp: string; printerName: string; anchoPapel: 58 | 80 }> => {
      if (purpose === 'COMANDA') {
        const { data: contingenciaDisp } = await supabase
          .from('pos_dispositivos')
          .select('nombre, direccion, ancho_papel')
          .eq('activo', true)
          .eq('tipo', 'IMPRESORA_TERMICA')
          .eq('es_contingencia_cocina', true)
          .limit(1)
          .maybeSingle();
        if (contingenciaDisp?.direccion) {
          return {
            printerIp: String(contingenciaDisp.direccion),
            printerName: String(contingenciaDisp.nombre || 'Impresora Contingencia Cocina'),
            anchoPapel: Number(contingenciaDisp.ancho_papel) === 58 ? 58 : 80,
          };
        }
      }
      const candidateIds =
        purpose === 'PRECUENTA'
          ? [
              terminal!.impresora_recibos_id,
              (ctx.principalRow as { impresora_recibos_id?: string | null } | null)?.impresora_recibos_id,
            ]
          : [terminal!.impresora_comandas_id];
      for (const dispId of candidateIds) {
        if (!dispId) continue;
        const { data: disp } = await supabase
          .from('pos_dispositivos')
          .select('nombre, direccion, rol_uso, ancho_papel')
          .eq('id', dispId)
          .eq('activo', true)
          .maybeSingle();
        if (
          disp?.direccion &&
          (purpose !== 'PRECUENTA' || String(disp.rol_uso || '') !== 'COMANDAS_COCINA')
        ) {
          return {
            printerIp: String(disp.direccion),
            printerName: String(disp.nombre || 'Impresora Asignada'),
            anchoPapel: Number(disp.ancho_papel) === 58 ? 58 : 80,
          };
        }
      }
      const { data: fallbackDisp } = await supabase
        .from('pos_dispositivos')
        .select('nombre, direccion, ancho_papel')
        .eq('activo', true)
        .in('rol_uso', purpose === 'PRECUENTA' ? ['RECIBOS_CAJA', 'AMBOS'] : ['COMANDAS_COCINA', 'AMBOS'])
        .limit(1)
        .maybeSingle();
      return {
        printerIp: fallbackDisp?.direccion ? String(fallbackDisp.direccion) : '',
        printerName: fallbackDisp?.nombre ? String(fallbackDisp.nombre) : 'Impresora POS',
        anchoPapel: Number(fallbackDisp?.ancho_papel) === 58 ? 58 : 80,
      };
    };

    if (action === 'ABRIR_O_AGREGAR_ORDEN') {
      if (body.orden_id) {
        const own = await isSameOwnerOrAdmin(String(body.orden_id));
        if (!own.ok) {
          return NextResponse.json(
            { success: false, error: `Esta mesa pertenece a ${own.owner}. Solo puedes consultarla o imprimir precuenta.` },
            { status: 403 }
          );
        }
      }
      const payloadItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
      const priceValidation = await validateGroupItemsServerPricing(supabase, payloadItems);
      if (!priceValidation.ok) {
        return NextResponse.json(
          { success: false, error: priceValidation.error || 'Precio de grupo inválido' },
          { status: priceValidation.status || 422 }
        );
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_abrir_o_agregar_orden', {
        p_payload: {
          ...body,
          fecha: todayStr,
          periodo_id: `per-${todayStr.slice(0, 7)}`,
          caja_nombre: cajaNombre,
          caja_id: terminal!.id,
          rol_terminal: 'COMANDERO',
          cajero_nombre: cajeroNombre,
          comandera_origen_id: String(body.comandera_origen_id || terminal!.id || '').trim() || null,
          comandera_origen_nombre: String(body.comandera_origen_nombre || cajaNombre || '').trim() || null,
          creado_por_usuario: String(body.creado_por_usuario || body.mesero_nombre || cajeroNombre || '').trim() || null,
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

    if (action === 'ACTUALIZAR_CANTIDAD' || action === 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD') {
      const { item_id, orden_id, cantidad, precio_unitario } = body;
      const own = await isSameOwnerOrAdmin(orden_id);
      if (!own.ok) {
        return NextResponse.json(
          { success: false, error: `Solo ${own.owner} puede editar esta cuenta.` },
          { status: 403 }
        );
      }
      const qty = Math.max(0.01, Number(cantidad || 1));
      const { data: it } = await supabase.from('pos_orden_items').select('*').eq('id', item_id).single();
      if (!it) {
        return NextResponse.json({ success: false, error: 'Ítem no encontrado' }, { status: 404 });
      }
      if (it.estado_comanda !== 'PENDIENTE') {
        return NextResponse.json(
          { success: false, error: 'No puedes cambiar la cantidad de un producto ya comandado.' },
          { status: 403 }
        );
      }
      const unitPrice = precio_unitario !== undefined ? Math.max(0, Number(precio_unitario)) : Number(it.precio_unitario || 0);
      const subtotal = Math.round(unitPrice * qty);
      const tarifa = Number(it.tarifa_impuesto || 0);
      const impuestoValor = tarifa > 0 ? subtotal - Math.round(subtotal / (1 + tarifa / 100)) : 0;
      await supabase
        .from('pos_orden_items')
        .update({ cantidad: qty, precio_unitario: unitPrice, subtotal, impuesto_valor: impuestoValor })
        .eq('id', item_id);

      await recalcularOrdenBridge(orden_id);
      return NextResponse.json({ success: true });
    }

    if (action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN') {
      const {
        orden_id,
        item_id,
        group_instance_id,
        producto_id,
        codigo_producto,
        nombre_producto,
        cantidad,
        precio_unitario,
        notas_comanda,
        componentes_compuesto,
      } = body;

      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id es requerido' }, { status: 400 });
      }

      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          { success: false, error: `Solo ${own.owner} puede editar esta cuenta.` },
          { status: 403 }
        );
      }

      const compsArr = Array.isArray(componentes_compuesto)
        ? (componentes_compuesto as Array<Record<string, unknown>>)
        : [];
      const metaEntry = compsArr.find((c) => c && c.grupo === '__GROUP_META__');
      const targetGroupInstanceId = String(
        group_instance_id || metaEntry?.group_instance_id || ''
      ).trim();

      if (!item_id && !targetGroupInstanceId) {
        return NextResponse.json(
          { success: false, error: 'item_id o group_instance_id es requerido' },
          { status: 400 }
        );
      }

      const itemLookup = await resolvePendingGroupItemForUpdate(
        supabase,
        String(orden_id),
        item_id ? String(item_id) : null,
        targetGroupInstanceId || null
      );
      if (!itemLookup.ok) {
        return NextResponse.json(
          { success: false, error: itemLookup.error },
          { status: itemLookup.status }
        );
      }
      const targetItem = itemLookup.item;

      const validation = await validateGroupItemsServerPricing(
        supabase,
        [
          {
            producto_id: producto_id || targetItem.producto_id,
            precio_unitario,
            componentes_compuesto: compsArr,
          },
        ],
        { requireGroupMeta: true }
      );
      if (!validation.ok) {
        return NextResponse.json(
          { success: false, error: validation.error || 'Precio de grupo inválido' },
          { status: validation.status || 422 }
        );
      }

      const entry = validation.entries?.[0] || {};
      const cantNum = Math.max(0.01, Number(cantidad ?? targetItem.cantidad ?? 1));
      const precioNum = Math.max(
        0,
        Math.round(Number(entry.expectedPrice ?? precio_unitario ?? targetItem.precio_unitario ?? 0))
      );
      const subtotal = Math.round(cantNum * precioNum);
      const tarifaImpuesto = Number(entry.tarifaImpuesto ?? targetItem.tarifa_impuesto ?? 8);
      const impuestoValor =
        tarifaImpuesto > 0 ? Math.max(0, subtotal - Math.round(subtotal / (1 + tarifaImpuesto / 100))) : 0;

      const { error: updErr } = await supabase
        .from('pos_orden_items')
        .update({
          producto_id: entry.resolvedProductoId || producto_id || targetItem.producto_id,
          codigo_producto:
            codigo_producto !== undefined
              ? String(codigo_producto)
              : entry.resolvedCodigo ?? targetItem.codigo_producto,
          nombre_producto:
            nombre_producto !== undefined
              ? String(nombre_producto)
              : entry.resolvedNombre ?? targetItem.nombre_producto,
          cantidad: cantNum,
          precio_unitario: precioNum,
          subtotal,
          tarifa_impuesto: tarifaImpuesto,
          impuesto_valor: impuestoValor,
          ...(notas_comanda !== undefined ? { notas_comanda } : {}),
          componentes_compuesto: compsArr,
        })
        .eq('id', String(targetItem.id));

      if (updErr) throw updErr;

      const mergeAndRemoveItemId = String(body.merge_and_remove_item_id || '').trim();
      if (mergeAndRemoveItemId && mergeAndRemoveItemId !== String(targetItem.id)) {
        await supabase
          .from('pos_orden_items')
          .update({
            estado_comanda: 'ANULADO',
            anulado_por: cajeroNombre,
            motivo_anulacion: 'Consolidación atómica de grupo',
          })
          .eq('id', mergeAndRemoveItemId)
          .eq('orden_id', String(orden_id))
          .eq('estado_comanda', 'PENDIENTE');
      }

      await recalcularOrdenBridge(String(orden_id));
      return NextResponse.json({ success: true, item_id: targetItem.id });
    }

    if (action === 'APLICAR_RECARGO_MENU_DIA') {
      const { orden_id, item_id, menu_group_id, recargo } = body;
      const recargoNum = Math.round(Number(recargo || 0));
      const surchargeKey = String(body.surcharge_key || body.idempotency_key || '').trim();
      if (!orden_id || recargoNum <= 0 || recargoNum > 20000) {
        return NextResponse.json({ success: false, error: 'Parámetros de recargo inválidos' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          { success: false, error: `Solo ${own.owner} puede modificar este menú.` },
          { status: 403 }
        );
      }

      let targetItem: Record<string, unknown> | null = null;
      if (item_id) {
        const { data } = await supabase
          .from('pos_orden_items')
          .select('id, orden_id, cantidad, precio_unitario, tarifa_impuesto, componentes_compuesto')
          .eq('id', item_id)
          .eq('orden_id', orden_id)
          .neq('estado_comanda', 'ANULADO')
          .maybeSingle();
        if (data) targetItem = data as Record<string, unknown>;
      }
      if (!targetItem && menu_group_id) {
        const { data: ordItems } = await supabase
          .from('pos_orden_items')
          .select('id, orden_id, cantidad, precio_unitario, tarifa_impuesto, componentes_compuesto')
          .eq('orden_id', orden_id)
          .neq('estado_comanda', 'ANULADO');
        targetItem =
          (ordItems || []).find((it: Record<string, unknown>) => {
            const comps = Array.isArray(it.componentes_compuesto)
              ? (it.componentes_compuesto as Array<{ grupo?: string; opcion?: string }>)
              : [];
            return (
              comps.some((c) => c?.grupo === 'MENU_GRUPO' && c?.opcion === menu_group_id) &&
              comps.some((c) => c?.grupo === 'MENU_ROL' && c?.opcion === 'PROTEINA')
            );
          }) || null;
      }

      if (!targetItem) {
        return NextResponse.json({ success: false, error: 'Ítem proteína de Menú del Día no encontrado' }, { status: 404 });
      }

      const comps = Array.isArray(targetItem.componentes_compuesto)
        ? (targetItem.componentes_compuesto as Array<{ grupo?: string; opcion?: string }>)
        : [];
      const isMenuDia = comps.some((c) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA');
      if (!isMenuDia) {
        return NextResponse.json({ success: false, error: 'El ítem no pertenece al flujo Menú del Día' }, { status: 403 });
      }

      if (surchargeKey && comps.some((c) => c?.grupo === 'RECARGO_APLICADO' && c?.opcion === surchargeKey)) {
        return NextResponse.json({ success: true, deduplicated: true });
      }

      const nextComps = surchargeKey
        ? [...comps, { grupo: 'RECARGO_APLICADO', opcion: surchargeKey }]
        : comps;
      const cantidadNum = Math.max(0.01, Number(targetItem.cantidad || 1));
      const nuevoPrecio = Math.max(0, Math.round(Number(targetItem.precio_unitario || 0)) + recargoNum);
      const nuevoSubtotal = Math.round(cantidadNum * nuevoPrecio);
      const tarifa = Number(targetItem.tarifa_impuesto ?? 8);
      const nuevoImpuesto =
        tarifa > 0 ? Math.max(0, nuevoSubtotal - Math.round(nuevoSubtotal / (1 + tarifa / 100))) : 0;

      const { error: updErr } = await supabase
        .from('pos_orden_items')
        .update({
          precio_unitario: nuevoPrecio,
          subtotal: nuevoSubtotal,
          impuesto_valor: nuevoImpuesto,
          componentes_compuesto: nextComps,
        })
        .eq('id', String(targetItem.id));
      if (updErr) throw updErr;

      await recalcularOrdenBridge(String(orden_id));
      return NextResponse.json({ success: true });
    }

    if (action === 'ACTUALIZAR_NOTA_ITEM') {
      const { item_id, orden_id, notas_comanda } = body;
      if (orden_id) {
        const own = await isSameOwnerOrAdmin(orden_id);
        if (!own.ok) {
          return NextResponse.json(
            { success: false, error: `Solo ${own.owner} puede editar notas de esta cuenta.` },
            { status: 403 }
          );
        }
      }
      const { data: it } = await supabase.from('pos_orden_items').select('orden_id').eq('id', item_id).maybeSingle();
      if (!it) {
        return NextResponse.json({ success: false, error: 'Ítem no encontrado' }, { status: 404 });
      }
      const cleanNote = String(notas_comanda || '').trim();
      await supabase
        .from('pos_orden_items')
        .update({ notas_comanda: cleanNote || null })
        .eq('id', item_id);
      return NextResponse.json({ success: true });
    }

    if (action === 'ACTUALIZAR_NOTA_ORDEN') {
      const { orden_id, observaciones = null } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(orden_id);
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const rawObs = String(observaciones ?? '')
        .replace(/\r\n/g, ' ')
        .replace(/[\r\n]+/g, ' ')
        .trim();
      const cleanObs = rawObs ? rawObs.slice(0, 280).trim() || null : null;
      const { data: orden, error } = await supabase
        .from('pos_ordenes')
        .update({ observaciones: cleanObs, updated_at: new Date().toISOString() })
        .eq('id', orden_id)
        .select('id, observaciones')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, orden });
    }

    if (action === 'ANULAR_ITEM_ORDEN' || action === 'ELIMINAR_ITEM_PENDIENTE') {
      const { item_id, orden_id, motivo = 'Ajuste desde comandera móvil' } = body;
      const own = await isSameOwnerOrAdmin(orden_id);
      if (!own.ok) {
        return NextResponse.json(
          { success: false, error: `Solo ${own.owner} puede quitar productos de esta cuenta.` },
          { status: 403 }
        );
      }
      const { data: it } = await supabase.from('pos_orden_items').select('estado_comanda').eq('id', item_id).maybeSingle();
      if (it && it.estado_comanda !== 'PENDIENTE') {
        return NextResponse.json(
          { success: false, error: 'Este producto ya fue comandado; requiere cancelación autorizada en Caja o con PIN de administrador.' },
          { status: 403 }
        );
      }
      await supabase
        .from('pos_orden_items')
        .update({ estado_comanda: 'ANULADO', anulado_por: cajeroNombre, motivo_anulacion: motivo })
        .eq('id', item_id);
      await recalcularOrdenBridge(orden_id);
      return NextResponse.json({ success: true });
    }

    if (action === 'ANULAR_ORDEN_COMPLETA') {
      const { orden_id, motivo = '', authorizer_pin = '' } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(orden_id);
      if (!own.ok) {
        return NextResponse.json(
          { success: false, error: `Solo ${own.owner} o un administrador puede cancelar esta mesa.` },
          { status: 403 }
        );
      }
      const { data: orden } = await supabase.from('pos_ordenes').select('*').eq('id', orden_id).maybeSingle();
      if (!orden) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      const { data: itemsOrden } = await supabase
        .from('pos_orden_items')
        .select('id, producto_id, nombre_producto, categoria, unidad, cantidad, precio_unitario, estado_comanda, comandado_at')
        .eq('orden_id', orden_id)
        .neq('estado_comanda', 'ANULADO');
      const comandadosList = (itemsOrden || []).filter(
        (it: any) => it.estado_comanda === 'COMANDADO' || Boolean(it.comandado_at)
      );
      const tieneComandados = comandadosList.length > 0;
      let autorizadoPor = cajeroNombre;
      if (tieneComandados) {
        const cleanMotivo = String(motivo || '').trim();
        if (!cleanMotivo) {
          return NextResponse.json(
            { success: false, code: 'SUPERVISOR_PIN_REQUIRED', error: 'Ingresa la justificación y el PIN de 4 dígitos de Eliana, Arturo o Jackeline.' },
            { status: 403 }
          );
        }
        const authStrict = await verifyStrictAnnulmentAuthorizerPin(String(authorizer_pin || ''));
        if (!authStrict.ok) {
          return NextResponse.json(
            { success: false, code: 'SUPERVISOR_PIN_INVALID', error: 'PIN de 4 dígitos inválido. Solo Eliana, Arturo o Jackeline pueden autorizar cancelar un ticket ya comandado.' },
            { status: 403 }
          );
        }
        autorizadoPor = authStrict.authorizerName;
      }

      await supabase
        .from('pos_ordenes')
        .update({
          estado: 'ANULADA',
          cancelado_motivo: String(motivo || 'Cancelación desde comandero').trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id);

      await supabase
        .from('pos_orden_items')
        .update({ estado_comanda: 'ANULADO', anulado_por: autorizadoPor, motivo_anulacion: String(motivo || 'Cancelación de ticket') })
        .eq('orden_id', orden_id);

      if (orden.canal_venta === 'SALON_MESA' || orden.mesa_numero) {
        await supabase
          .from('pos_mesas')
          .update({
            estado: 'LIBRE',
            orden_activa_id: null,
            mesero_actual: null,
            abierta_at: null,
            estado_manual: null,
            motivo_estado: null,
          })
          .or(`orden_activa_id.eq.${orden_id}${orden.mesa_numero ? `,numero.eq.${orden.mesa_numero}` : ''}`);
      }

      if (tieneComandados) {
        await registrarMermaPorCancelacionComandada(supabase, {
          fecha: todayStr,
          ordenConsecutivo: orden.consecutivo || String(orden_id).slice(0, 8),
          itemsComandados: comandadosList,
          motivo: String(motivo || 'Cancelación en comandero'),
          usuario: autorizadoPor,
        });
      }

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: todayStr,
        caja_nombre: cajaNombre,
        caja_id: terminal!.id,
        usuario_cajero: cajeroNombre,
        autorizado_por: autorizadoPor,
        tipo_alerta: tieneComandados ? 'CANCELACION_TICKET_COMANDADO' : 'ANULACION_ORDEN_SIN_COMANDAR',
        nivel_riesgo: tieneComandados ? 'ALTO' : 'BAJO',
        orden_consecutivo: orden.consecutivo,
        mesa_numero: orden.mesa_numero,
        valor_afectado: Number(orden.gran_total || 0),
        descripcion: `Ticket ${orden.consecutivo} cancelado desde ${cajaNombre} por ${cajeroNombre}${tieneComandados ? ` (Autorizó: ${autorizadoPor})` : ''}. Motivo: ${motivo || 'Sin comandar'}.`,
      });

      return NextResponse.json({ success: true, authorizerName: autorizadoPor });
    }

    if (action === 'IMPRIMIR_PRECUENTA') {
      const { orden_id } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const { data: ord } = await supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*)')
        .eq('id', orden_id)
        .maybeSingle();
      if (!ord) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      const nextCount = Number(ord.precuenta_impresa_veces || 0) + 1;
      await supabase
        .from('pos_ordenes')
        .update({
          estado: 'PRECUENTA',
          precuenta_impresa_veces: nextCount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id);
      if (ord.mesa_numero) {
        await supabase
          .from('pos_mesas')
          .update({ estado: 'PRECUENTA_IMPRESA', precuenta_impresa_count: nextCount })
          .eq('orden_activa_id', orden_id);
      }

      const itemsActivosOrd = (ord.items || []).filter((it: any) => it.estado_comanda !== 'ANULADO');
      const groupedItems = sortAndGroupMenuDelDiaItems(itemsActivosOrd);
      const [{ printerIp, printerName, anchoPapel }, empCfg] = await Promise.all([
        resolveTerminalPrinterRoute('PRECUENTA'),
        resolveEmpresaThermalConfig(),
      ]);
      const ticketContent = formatThermalTicket({
        titulo: 'PRECUENTA',
        subtitulo: 'Documento informativo - No es factura',
        consecutivo: ord.consecutivo,
        fecha: new Date().toLocaleString('es-CO'),
        caja: cajaNombre,
        cajero: cajeroNombre,
        mesero: ord.mesero_nombre || cajeroNombre,
        canal: ord.canal_venta,
        mesaNumero: ord.mesa_numero,
        clienteNombre: ord.cliente_nombre,
        clienteTelefono: ord.cliente_telefono,
        clienteDireccion: ord.cliente_direccion,
        domiciliarioNombre: ord.domiciliario_nombre,
        notaGeneral: ord.observaciones || null,
        items: groupedItems.map(({ item: it }) => ({
          nombre: it.nombre_producto,
          cantidad: it.cantidad,
          precioUnitario: it.precio_unitario,
          subtotal: it.subtotal,
          tarifaImpoconsumo: it.tarifa_impuesto ?? 8,
          notas: it.notas_comanda,
          componentesCompuesto: it.componentes_compuesto,
        })),
        subtotal: ord.subtotal_bruto,
        descuento: ord.descuento,
        propina: 0,
        costoDomicilio: ord.costo_domicilio,
        total: Math.max(0, Number(ord.subtotal_bruto || 0) - Number(ord.descuento || 0) + Number(ord.costo_domicilio || 0)),
        footer: `Solicitada desde ${cajaNombre}`,
      }, { ...empCfg, anchoTicketMm: anchoPapel });
      const skipQueuePrint = Boolean(body.skip_queue_print || body.skipQueuePrint);
      if (!skipQueuePrint) {
        const jobKey = `precuenta-${terminal!.id}-${orden_id}-${nextCount}`;
        await supabase.from('pos_cola_impresion').upsert(
          {
            fecha: todayStr,
            orden_id,
            estacion: 'PRECUENTA',
            printer_ip: printerIp || null,
            contenido_escpos: ticketContent,
            job_key: jobKey,
            creado_por: `${cajeroNombre} (${cajaNombre})`,
            estado: 'PENDIENTE',
          },
          { onConflict: 'job_key', ignoreDuplicates: true }
        );
      }

      return NextResponse.json({
        success: true,
        printerIp,
        printerName,
        content: ticketContent,
      });
    }

    if (action === 'PROBAR_IMPRESION_TERMINAL') {
      const [{ printerIp, printerName }, empCfg] = await Promise.all([
        resolveTerminalPrinterRoute(),
        resolveEmpresaThermalConfig(),
      ]);
      const testContent = formatThermalTicket({
        titulo: 'PRUEBA DE IMPRESION',
        subtitulo: `Terminal: ${cajaNombre}`,
        consecutivo: `TEST-${Date.now().toString().slice(-4)}`,
        fecha: new Date().toLocaleString('es-CO'),
        caja: cajaNombre,
        cajero: cajeroNombre,
        mesero: cajeroNombre,
        canal: 'MOSTRADOR_LLEVAR',
        items: [
          {
            nombre: `Impresora: ${printerName}`,
            cantidad: 1,
            precioUnitario: 0,
            subtotal: 0,
            notas: printerIp ? `Ruta: ${printerIp}` : 'Ruta por defecto Cocina/Comandas',
          },
        ],
        subtotal: 0,
        total: 0,
        footer: 'Conexion de comandera verificada',
      }, empCfg);
      const jobKey = `test-${terminal!.id}-${Date.now()}`;
      await supabase.from('pos_cola_impresion').insert({
        fecha: todayStr,
        orden_id: null,
        estacion: 'PRUEBA_TERMINAL',
        printer_ip: printerIp || null,
        contenido_escpos: testContent,
        job_key: jobKey,
        creado_por: `${cajeroNombre} (${cajaNombre})`,
        estado: 'PENDIENTE',
      });
      return NextResponse.json({
        success: true,
        printerIp,
        printerName,
        content: testContent,
      });
    }

    if (action === 'CAMBIAR_CANAL_ORDEN') {
      const {
        orden_id,
        canal_venta,
        mesa_numero = null,
        cliente_nombre = null,
        cliente_telefono = null,
        cliente_direccion = null,
        costo_domicilio = 0,
        domiciliario_nombre = null,
      } = body;
      if (!orden_id || !canal_venta) {
        return NextResponse.json({ success: false, error: 'orden_id y canal_venta requeridos' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const { data: ordPrev } = await supabase
        .from('pos_ordenes')
        .select('id, mesa_numero, mesero_nombre, creado_por_usuario, estado, created_at')
        .eq('id', orden_id)
        .maybeSingle();
      if (!ordPrev) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      const { data: rpcCanal, error: rpcCanalErr } = await supabase.rpc('rpc_pos_cambiar_canal_o_mesa', {
        p_payload: {
          orden_id,
          canal_venta,
          mesa_numero,
          cajero_nombre: ordPrev.mesero_nombre || cajeroNombre,
          cliente_nombre,
          cliente_telefono,
          cliente_direccion,
          costo_domicilio,
          domiciliario_nombre,
        },
      });
      if (!rpcCanalErr && rpcCanal && typeof rpcCanal === 'object') {
        const preservedMesero = ordPrev.mesero_nombre || null;
        const preservedCreador = ordPrev.creado_por_usuario || null;
        if (preservedMesero || preservedCreador) {
          await supabase
            .from('pos_ordenes')
            .update({
              ...(preservedMesero ? { mesero_nombre: preservedMesero } : {}),
              ...(preservedCreador ? { creado_por_usuario: preservedCreador } : {}),
            })
            .eq('id', orden_id);
        }
        return NextResponse.json({
          success: true,
          orden: (rpcCanal as any).orden || null,
          items: (rpcCanal as any).items || [],
        });
      }
      if (rpcCanalErr && /ocupada|no encontrada|no soportado/i.test(String(rpcCanalErr.message || ''))) {
        return NextResponse.json({ success: false, error: rpcCanalErr.message }, { status: 400 });
      }
      const nextCanal = String(canal_venta).toUpperCase();
      const targetMesaNum = mesa_numero !== null && mesa_numero !== undefined ? Number(mesa_numero) : null;
      if (nextCanal === 'SALON_MESA' && targetMesaNum) {
        const { data: mesaDest } = await supabase
          .from('pos_mesas')
          .select('id, estado, orden_activa_id')
          .eq('numero', targetMesaNum)
          .maybeSingle();
        if (mesaDest?.orden_activa_id && String(mesaDest.orden_activa_id) !== String(orden_id)) {
          return NextResponse.json({ success: false, error: `La Mesa ${targetMesaNum} está ocupada.` }, { status: 400 });
        }
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .eq('orden_activa_id', orden_id);
        await supabase
          .from('pos_mesas')
          .update({
            estado: ordPrev.estado === 'PRECUENTA' ? 'PRECUENTA_IMPRESA' : 'OCUPADA',
            orden_activa_id: orden_id,
            mesero_actual: ordPrev.mesero_nombre || cajeroNombre,
            abierta_at: ordPrev.created_at || new Date().toISOString(),
          })
          .eq('numero', targetMesaNum);
        await supabase
          .from('pos_ordenes')
          .update({
            canal_venta: 'SALON_MESA',
            mesa_numero: targetMesaNum,
            mesas_unidas: [targetMesaNum],
            updated_at: new Date().toISOString(),
          })
          .eq('id', orden_id);
      } else {
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .or(`orden_activa_id.eq.${orden_id}${ordPrev.mesa_numero ? `,numero.eq.${ordPrev.mesa_numero}` : ''}`);
        await supabase
          .from('pos_ordenes')
          .update({
            canal_venta: nextCanal,
            mesa_numero: null,
            mesas_unidas: [],
            ...(cliente_nombre !== null ? { cliente_nombre } : {}),
            ...(cliente_telefono !== null ? { cliente_telefono } : {}),
            ...(cliente_direccion !== null ? { cliente_direccion } : {}),
            ...(nextCanal === 'DOMICILIO' ? { costo_domicilio: Number(costo_domicilio || 0) } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq('id', orden_id);
      }
      const { data: ordUpdated } = await supabase.from('pos_ordenes').select('*').eq('id', orden_id).maybeSingle();
      return NextResponse.json({ success: true, orden: ordUpdated || null });
    }

    if (action === 'UNIR_MESA_CONTIGUA') {
      const { orden_id, mesa_contigua_numero } = body;
      const targetNum = Number(mesa_contigua_numero);
      if (!orden_id || !targetNum) {
        return NextResponse.json(
          { success: false, error: 'orden_id y mesa_contigua_numero requeridos.' },
          { status: 400 }
        );
      }
      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const [{ data: ord }, { data: allMesas }] = await Promise.all([
        supabase.from('pos_ordenes').select('*').eq('id', orden_id).maybeSingle(),
        supabase.from('pos_mesas').select('*').order('numero', { ascending: true }),
      ]);
      if (!ord || ord.estado === 'FACTURADA' || ord.estado === 'ANULADA') {
        return NextResponse.json({ success: false, error: 'La cuenta debe estar abierta.' }, { status: 400 });
      }
      if (!ord.mesa_numero) {
        return NextResponse.json({ success: false, error: 'El ticket debe tener una mesa asignada primero.' }, { status: 400 });
      }
      const analysis = getContiguousTableAnalysis(ord as any, (allMesas || []) as any);
      const candidate = analysis.contiguousCandidates.find((c) => c.mesa.numero === targetNum);
      if (!candidate) {
        return NextResponse.json(
          { success: false, error: `La Mesa ${targetNum} no es contigua inmediata en ${analysis.currentZone || 'la zona actual'}.` },
          { status: 400 }
        );
      }
      if (candidate.occupiedByOtherOrder && candidate.mesa.orden_activa_id) {
        const otherOrdId = String(candidate.mesa.orden_activa_id);
        const ownOther = await isSameOwnerOrAdmin(otherOrdId);
        if (!ownOther.ok) {
          return NextResponse.json(
            {
              success: false,
              code: 'FOREIGN_ORDER_READONLY',
              error: `La Mesa ${targetNum} está asignada a ${ownOther.owner || 'otro mesero'} (solo lectura).`,
            },
            { status: 403 }
          );
        }
        const { data: otherOrd } = await supabase.from('pos_ordenes').select('*').eq('id', otherOrdId).maybeSingle();
        if (otherOrd && otherOrd.estado !== 'FACTURADA' && otherOrd.estado !== 'ANULADA') {
          await supabase
            .from('pos_orden_items')
            .update({ orden_id })
            .eq('orden_id', otherOrdId)
            .neq('estado_comanda', 'ANULADO');
          const [{ data: pagosDest }, { data: pagosOrig }] = await Promise.all([
            supabase.from('pos_orden_pagos').select('id, numero_pago').eq('orden_id', orden_id).order('numero_pago', { ascending: true }),
            supabase.from('pos_orden_pagos').select('id').eq('orden_id', otherOrdId).order('numero_pago', { ascending: true }),
          ]);
          let nextPagoNum = (pagosDest?.length || 0) + 1;
          for (const po of pagosOrig || []) {
            await supabase
              .from('pos_orden_pagos')
              .update({ orden_id, numero_pago: nextPagoNum++ })
              .eq('id', po.id);
          }
          await supabase
            .from('pos_ordenes')
            .update({
              estado: 'ANULADA',
              cancelado_motivo: `Unida contigua con ${ord.consecutivo} (Mesa ${ord.mesa_numero})`,
              updated_at: new Date().toISOString(),
            })
            .eq('id', otherOrdId);
        }
      }
      const currentNums = getOrdenMesaNumeros(ord as any, (allMesas || []) as any);
      const nextNums = Array.from(new Set([...currentNums, targetNum])).sort((a, b) => a - b);
      await supabase
        .from('pos_ordenes')
        .update({
          canal_venta: 'SALON_MESA',
          mesa_numero: nextNums[0],
          mesas_unidas: nextNums,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id);
      await supabase
        .from('pos_mesas')
        .update({
          estado: ord.estado === 'PRECUENTA' ? 'PRECUENTA_IMPRESA' : 'OCUPADA',
          orden_activa_id: orden_id,
          mesero_actual: ord.mesero_nombre || cajeroNombre,
          abierta_at: ord.created_at || new Date().toISOString(),
        })
        .in('numero', nextNums);
      await recalcularOrdenBridge(String(orden_id));
      const { data: ordUpdated } = await supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
        .eq('id', orden_id)
        .maybeSingle();
      return NextResponse.json({ success: true, ...(ordUpdated ? { orden: ordUpdated } : {}) });
    }

    if (action === 'SEPARAR_MESA_CONTIGUA') {
      const { orden_id, mesa_numero_separar } = body;
      const detachNum = Number(mesa_numero_separar);
      if (!orden_id || !detachNum) {
        return NextResponse.json({ success: false, error: 'orden_id y mesa_numero_separar requeridos.' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const [{ data: ord }, { data: allMesas }] = await Promise.all([
        supabase.from('pos_ordenes').select('*').eq('id', orden_id).maybeSingle(),
        supabase.from('pos_mesas').select('*').order('numero', { ascending: true }),
      ]);
      if (!ord) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada.' }, { status: 404 });
      }
      const analysis = getContiguousTableAnalysis(ord as any, (allMesas || []) as any);
      const isEdge = analysis.detachableEdgeMesas.some((m) => m.numero === detachNum);
      if (!isEdge) {
        return NextResponse.json(
          { success: false, error: 'Solo se puede separar una mesa de los extremos para mantener contigüidad.' },
          { status: 400 }
        );
      }
      const currentNums = getOrdenMesaNumeros(ord as any, (allMesas || []) as any);
      const remainingNums = currentNums.filter((n) => n !== detachNum);
      await supabase
        .from('pos_mesas')
        .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
        .eq('numero', detachNum);
      await supabase
        .from('pos_ordenes')
        .update({
          mesa_numero: remainingNums[0] || null,
          mesas_unidas: remainingNums,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id);
      await recalcularOrdenBridge(String(orden_id));
      const { data: ordUpdated } = await supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
        .eq('id', orden_id)
        .maybeSingle();
      return NextResponse.json({ success: true, ...(ordUpdated ? { orden: ordUpdated } : {}) });
    }

    if (action === 'ASIGNAR_CLIENTE_ORDEN') {
      const { orden_id, cliente_nombre = '', cliente_telefono = '', observaciones = null } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const own = await isSameOwnerOrAdmin(String(orden_id));
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const { data: orden, error } = await supabase
        .from('pos_ordenes')
        .update({
          cliente_nombre: String(cliente_nombre || '').trim() || null,
          cliente_telefono: String(cliente_telefono || '').trim() || null,
          ...(observaciones !== null ? { observaciones } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id)
        .select('*')
        .single();
      if (error) {
        return NextResponse.json({ success: false, error: error.message || 'Error asignando cliente' }, { status: 400 });
      }
      return NextResponse.json({ success: true, orden });
    }

    if (action === 'ENVIAR_COMANDA') {
      const { orden_id } = body;
      const own = await isSameOwnerOrAdmin(orden_id);
      if (!own.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'FOREIGN_ORDER_READONLY',
            error: `Mesa asignada a ${own.owner || 'otro mesero'} (solo lectura).`,
          },
          { status: 403 }
        );
      }
      const rawNotaGeneral = String(body.nota_general ?? body.nota_comanda_general ?? '')
        .replace(/\r\n/g, ' ')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 280);
      const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_pos_enviar_comanda', {
        p_orden_id: orden_id,
        p_nota_general: rawNotaGeneral,
      });
      if (rpcErr) {
        return NextResponse.json({ success: false, error: rpcErr.message || 'Error enviando comanda' }, { status: 400 });
      }
      const comandados = Array.isArray(rpcData?.comandados) ? rpcData.comandados : [];
      return NextResponse.json({ success: true, comandados });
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
      const { orden_id = null, estacion = 'COCINA', printer_ip = null, contenido_escpos = '', job_key = null } = body;
      const cleanContent = String(contenido_escpos || '').trim();
      if (!cleanContent) {
        return NextResponse.json({ success: false, error: 'contenido_escpos requerido' }, { status: 400 });
      }
      const cleanJobKey = job_key ? String(job_key).trim() : null;
      if (cleanJobKey) {
        const { data: existing } = await supabase
          .from('pos_cola_impresion')
          .select('id')
          .eq('job_key', cleanJobKey)
          .maybeSingle();
        if (existing?.id) {
          return NextResponse.json({ success: true, id: existing.id, deduplicated: true });
        }
      }
      const purposeForJob = String(estacion || '').toUpperCase() === 'PRECUENTA' ? 'PRECUENTA' : 'COMANDA';
      const rawPrinterIp = String(printer_ip || '').trim();
      const lowerPrinterIp = rawPrinterIp.toLowerCase();
      const isPlaceholderPrinterIp =
        !rawPrinterIp ||
        lowerPrinterIp === 'usb:default' ||
        lowerPrinterIp === '127.0.0.1:9100' ||
        lowerPrinterIp === 'localhost:9100';
      const resolvedRoute = isPlaceholderPrinterIp
        ? await resolveTerminalPrinterRoute(purposeForJob)
        : { printerIp: rawPrinterIp };
      const { data: inserted, error: insErr } = await supabase
        .from('pos_cola_impresion')
        .insert({
          fecha: todayStr,
          orden_id: orden_id || null,
          estacion: String(estacion || 'COCINA'),
          printer_ip: resolvedRoute.printerIp || null,
          contenido_escpos: cleanContent,
          job_key: cleanJobKey,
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

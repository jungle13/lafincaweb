import { NextRequest, NextResponse } from 'next/server';
import { normalizePosActionAlias } from '@/lib/posLanRouting';
import {
  AMBIGUOUS_PIN_ERROR_MESSAGE,
  extractEffectiveOperarioPosPin,
  isValidFourDigitPin,
} from '@/lib/posPinAuthEngine';
import { buildSplitChildObservaciones } from '@/lib/posSplitBillingEngine';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { computeChannelArqueoSummary } from '@/lib/posCashCloseCore';
import {
  fetchHierarchyTree,
  normalizeInsumoKey,
  resolveClassificationForContext,
} from '@/lib/categoryHierarchyEngine';
import type { GrupoPosSalida } from '@/types/categorias';
import { createHash } from 'crypto';
import { supabase } from '@/lib/supabase';
import { invalidateVentasCache } from '@/lib/ventasCache';
import { recalcularHojaDiaria } from '@/services/libroCajaService';
import {
  AUTH_COOKIE_NAME,
  getAuthEnforcementMode,
  getServerUsersMap,
  normalizeSystemRole,
  resolveVerifiedRequestSession,
  signAdminAccessToken,
  signAuthToken,
  validateAdminCredentials,
  verifyAuthToken,
} from '@/lib/authServer';
import {
  canDirectForceCloseOrphanShift,
  extractOrphanOpenShiftInfo,
  formatOrphanShiftConflictMessage,
  resolveSessionUsernameCascade,
  sanitizeUsernameSlug,
} from '@/lib/posShiftResolutionModel';
import { verifyStrictAnnulmentAuthorizerPin, verifySupervisorPin } from '@/lib/supervisorAuth';
import { formatColombiaTime, getColombiaDateStr, sanitizeColombiaTimeToIso } from '@/lib/dateUtils';
import { createLogger } from '@/lib/logger';
import { getContiguousTableAnalysis, getOrdenMesaNumeros } from '@/lib/posContiguousTables';
import {
  evaluateCheckoutLock,
  hashOperarioPassword,
  hashWaiterPin,
  isComanderoActionAllowed,
  isOrderOwnedByWaiter,
  COMANDERO_OWNED_MUTATION_ACTIONS,
  resolvePendingGroupItemForUpdate,
  validateGroupItemsServerPricing,
} from '@/lib/posMultiTerminal';
import { SUPER_ADMIN_USERNAMES, resolveEffectivePermissions, type CargoPermissions } from '@/lib/rbacPermissions';
import {
  normalizeEmpresaConfig,
  normalizeOpcionesPrincipioDetalle,
  normalizeOpcionesSopaMenu,
} from '@/lib/empresaConfig';
import {
  applyPurchaseToCatalogAndKardex,
  registrarMermaPorCancelacionComandada,
} from '@/services/kardexService';
import { buildPosReturnRpcPayload } from '@/lib/posReturnsEngine';
import {
  isValidUuidV4,
  normalizePhoneDigits,
  validatePosClienteInput,
} from '@/lib/posClientesUtils';
import {
  extractOutboxBlockingKeys,
  extractOutboxDependencyKeys,
} from '@/lib/posOutboxSyncEngine';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const CATALOGO_INSUMOS_POS_SELECT =
  'id, codigo, nombre, nombre_normalizado, categoria, categoria_contable_id, subcategoria_id, subcategoria_concepto, unidad_medida, medida_sistema, presentacion_compra, unidades_por_presentacion, tipo_control_inventario, costo_unitario_base, costo_unitario_kg, ultimo_costo_compra, activo';

async function loadSalidasCatalogData(sb: typeof supabase) {
  const [insumosRes, empleadosRes, categoriasContablesRes, recientesRes, hierarchyRes] =
    await Promise.all([
      sb
        .from('catalogo_insumos')
        .select(CATALOGO_INSUMOS_POS_SELECT)
        .eq('activo', true)
        .order('nombre', { ascending: true }),
      sb
        .from('libro_caja_usuarios')
        .select('id, nombre_cajero, username, cargo_area')
        .eq('activo', true)
        .order('nombre_cajero', { ascending: true }),
      sb
        .from('contabilidad_categorias')
        .select('id, nombre, grupo_contable, cuenta_puc_codigo, activa, aplica_pos_caja_menor')
        .eq('activa', true)
        .eq('aplica_pos_caja_menor', true)
        .order('nombre', { ascending: true }),
      sb
        .from('libro_caja_registros')
        .select('clasificacion, categoria, concepto')
        .eq('tipo_libro', 'CAJA_MENOR')
        .order('created_at', { ascending: false })
        .limit(60),
      fetchHierarchyTree(sb),
    ]);

  const subcategoriasPos = hierarchyRes.flatOptions.filter((o) => o.visible_en_pos === true);

  const conceptosSet = new Set<string>();
  const categoriasExtraSet = new Set<string>();
  for (const r of recientesRes.data || []) {
    if (r.concepto && String(r.concepto).trim()) conceptosSet.add(String(r.concepto).trim());
    if (
      r.clasificacion === 'Gasto Operativo' &&
      r.categoria &&
      String(r.categoria).trim() &&
      r.categoria !== 'Salida Rápida POS'
    ) {
      categoriasExtraSet.add(String(r.categoria).trim());
    }
  }

  return {
    insumos: insumosRes.data || [],
    empleados: empleadosRes.data || [],
    subcategoriasPos,
    categoriasContables: categoriasContablesRes.data || [],
    conceptosGastoRecientes: Array.from(conceptosSet).slice(0, 30),
    categoriasGastoRecientes: Array.from(categoriasExtraSet).slice(0, 15),
  };
}

const logger = createLogger('api.pos');

const POS_HEARTBEAT_THROTTLE_MS = 60_000;
const POS_CRM_ACTIVE_CACHE_TTL_MS = 15_000;
const lastCajaHeartbeatMsByKey = new Map<string, number>();
let cachedCrmPedidosActivos: { expiresAt: number; rows: any[] } | null = null;

function shouldUpdateCajaHeartbeat(key: string, nowMs: number, existingIso?: string | null): boolean {
  const prevMapMs = lastCajaHeartbeatMsByKey.get(key) || 0;
  if (prevMapMs > 0 && nowMs - prevMapMs < POS_HEARTBEAT_THROTTLE_MS) {
    return false;
  }
  if (existingIso) {
    const parsed = Date.parse(existingIso);
    if (Number.isFinite(parsed) && nowMs - parsed < POS_HEARTBEAT_THROTTLE_MS) {
      lastCajaHeartbeatMsByKey.set(key, parsed);
      return false;
    }
  }
  lastCajaHeartbeatMsByKey.set(key, nowMs);
  return true;
}

function invalidateCrmPedidosCache() {
  cachedCrmPedidosActivos = null;
}

async function syncCrmOrderLifecycle(
  ordenId: string | null | undefined,
  patch: Record<string, unknown>,
  bitacoraNote?: string,
  usuarioNombre?: string
) {
  if (!ordenId) return;
  invalidateCrmPedidosCache();
  try {
    const { data: crmPed } = await supabase
      .from('crm_pedidos')
      .select('id, cliente_id, codigo_pedido')
      .eq('pos_orden_id', ordenId)
      .maybeSingle();
    if (!crmPed) return;

    await supabase
      .from('crm_pedidos')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', crmPed.id);

    if (bitacoraNote) {
      await supabase.from('crm_bitacora_seguimiento').insert({
        cliente_id: crmPed.cliente_id,
        tipo_evento: 'ACTUALIZACION_POS',
        nota: bitacoraNote,
        usuario_nombre: usuarioNombre || 'Caja POS',
        pedido_id: crmPed.id,
      });
    }
  } catch (err) {
    console.warn('[POS->CRM] Error sincronizando pedido CRM:', err);
  }
}

import {
  bumpPosCatalogVersion,
  getPosCatalogCache,
  getPosCatalogVersionCached,
  setPosCatalogCache,
} from '@/lib/posCatalogCache';
import { readCajaTicketVisibilityMap } from '@/lib/posCajaVisibilityStore';

async function getCajasYDispositivosCached() {
  const cached = getPosCatalogCache();
  if (cached) {
    return {
      cajasCatalogo: cached.cajasCatalogo,
      dispositivos: cached.dispositivos,
    };
  }
  let cajasCatalogo: Array<Record<string, unknown>> = [];
  let dispositivos: Array<Record<string, unknown>> = [];
  try {
    const [{ data: cajasData }, { data: dispData }, visibilityMap] = await Promise.all([
      supabase
        .from('pos_cajas')
        .select('id, nombre, es_principal, tipo_terminal, device_id, ip_local, activa, password_caja, ultima_conexion_at, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
        .eq('activa', true)
        .order('es_principal', { ascending: false })
        .order('nombre', { ascending: true }),
      supabase
        .from('pos_dispositivos')
        .select('*')
        .eq('activo', true)
        .order('tipo', { ascending: true })
        .order('nombre', { ascending: true }),
      readCajaTicketVisibilityMap(supabase),
    ]);
    dispositivos = (dispData as Array<Record<string, unknown>>) || [];
    cajasCatalogo = (cajasData || []).map((c: any) => ({
      id: c.id,
      nombre: c.nombre,
      es_principal: Boolean(c.es_principal),
      tipo_terminal: c.tipo_terminal || 'CAJA_COBRO',
      device_id: c.device_id || null,
      ip_local: c.ip_local || null,
      vinculada: Boolean(c.device_id),
      ultima_conexion_at: c.ultima_conexion_at || null,
      impresora_recibos_id: c.impresora_recibos_id || null,
      impresora_comandas_id: c.impresora_comandas_id || null,
      monedero_dispositivo_id: c.monedero_dispositivo_id || null,
      ticket_visibility_filter: visibilityMap.get(String(c.id)) ?? null,
      ...(c.password_caja
        ? {
            password_hash: createHash('sha256')
              .update(String(c.password_caja).trim())
              .digest('hex'),
          }
        : {}),
    }));
    setPosCatalogCache(cajasCatalogo, dispositivos, 30_000);
  } catch {
    cajasCatalogo = [];
  }
  return { cajasCatalogo, dispositivos };
}

function inferEstacionComanda(categoria: string, nombre: string): 'COCINA_PARRILLA' | 'BEBIDAS_BAR' | 'POSTRES_ENTRADAS' {
  const c = `${categoria || ''} ${nombre || ''}`.toLowerCase();
  if (
    c.includes('bebida') ||
    c.includes('cerveza') ||
    c.includes('gaseosa') ||
    c.includes('jugo') ||
    c.includes('licor') ||
    c.includes('agua') ||
    c.includes('limonada') ||
    c.includes('cafe') ||
    c.includes('tinto')
  ) {
    return 'BEBIDAS_BAR';
  }
  if (c.includes('postre') || c.includes('entrada') || c.includes('choclo')) {
    return 'POSTRES_ENTRADAS';
  }
  return 'COCINA_PARRILLA';
}

async function recalcularTotalesOrden(ordenId: string) {
  const [{ data: orden }, { data: items }] = await Promise.all([
    supabase.from('pos_ordenes').select('*').eq('id', ordenId).single(),
    supabase
      .from('pos_orden_items')
      .select('*')
      .eq('orden_id', ordenId)
      .neq('estado_comanda', 'ANULADO'),
  ]);

  if (!orden) return null;
  const activos = items || [];
  const subtotalBruto = activos.reduce((acc, it) => acc + Number(it.subtotal || 0), 0);
  const descuento = Number(orden.descuento || 0);
  const propina = Number(orden.propina || 0);
  const costoDomicilio = Number(orden.costo_domicilio || 0);
  const granTotal = Math.max(0, Math.round(subtotalBruto - descuento + propina + costoDomicilio));

  const { data: updated } = await supabase
    .from('pos_ordenes')
    .update({
      subtotal_bruto: Math.round(subtotalBruto),
      gran_total: granTotal,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ordenId)
    .select('*')
    .single();

  return { orden: updated, items: activos };
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const fecha = searchParams.get('fecha') || getColombiaDateStr();
    const cajaNombre = searchParams.get('caja') || 'Caja 1';
    const rawScope = searchParams.get('scope');
    const scope = rawScope === 'live' ? 'live' : rawScope === 'delta' ? 'delta' : 'full';
    const sinceParam = String(searchParams.get('since') || '').trim() || null;
    const pingDeviceId = String(searchParams.get('device_id') || '').trim();

    const { cajasCatalogo, dispositivos } = await getCajasYDispositivosCached();

    if (rawScope !== 'salidas_catalog' && (pingDeviceId || cajaNombre)) {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (pingDeviceId) {
        const matchedCaja = (cajasCatalogo || []).find(
          (c: any) => String(c.device_id || '') === pingDeviceId
        );
        const existingSeen =
          typeof matchedCaja?.ultima_conexion_at === 'string'
            ? matchedCaja.ultima_conexion_at
            : null;
        if (shouldUpdateCajaHeartbeat(`dev:${pingDeviceId}`, nowMs, existingSeen)) {
          void supabase
            .from('pos_cajas')
            .update({ ultima_conexion_at: nowIso })
            .eq('device_id', pingDeviceId);
        }
      } else if (cajaNombre && cajaNombre !== 'Caja 1') {
        const matchedCaja = (cajasCatalogo || []).find(
          (c: any) => String(c.nombre || '').toLowerCase() === cajaNombre.toLowerCase()
        );
        const existingSeen =
          typeof matchedCaja?.ultima_conexion_at === 'string'
            ? matchedCaja.ultima_conexion_at
            : null;
        if (shouldUpdateCajaHeartbeat(`name:${cajaNombre.toLowerCase()}`, nowMs, existingSeen)) {
          void supabase
            .from('pos_cajas')
            .update({ ultima_conexion_at: nowIso })
            .ilike('nombre', cajaNombre);
        }
      }
    }

    if (rawScope === 'salidas_catalog') {
      const salidasData = await loadSalidasCatalogData(supabase);
      return NextResponse.json({
        success: true,
        ...salidasData,
      });
    }

    let mesas: any[] | null = null;
    let ordenesFinal: any[] = [];
    let sesiones: any[] | null = null;
    let salidasCaja: any[] | null = null;
    let alertas: any[] | null = null;
    let devolucionesDia: any[] | null = null;
    let diarioHoy: { estado?: string } | null = null;
    let creditosHoyRpc: any[] | null = null;
    let impresionesRpc: any[] | null = null;
    let serverCursor: string = new Date().toISOString();
    let catalogVersion: string | null = null;

    const { data: snapRpc, error: snapRpcErr } = await supabase.rpc('rpc_pos_snapshot_delta', {
      p_fecha: fecha,
      p_since: scope === 'delta' ? sinceParam : null,
    });

    if (!snapRpcErr && snapRpc && typeof snapRpc === 'object') {
      mesas = Array.isArray((snapRpc as any).mesas) ? (snapRpc as any).mesas : [];
      ordenesFinal = Array.isArray((snapRpc as any).ordenes) ? (snapRpc as any).ordenes : [];
      sesiones = Array.isArray((snapRpc as any).sesiones) ? (snapRpc as any).sesiones : [];
      salidasCaja = Array.isArray((snapRpc as any).salidas_caja) ? (snapRpc as any).salidas_caja : [];
      alertas = Array.isArray((snapRpc as any).alertas) ? (snapRpc as any).alertas : [];
      devolucionesDia = Array.isArray((snapRpc as any).devoluciones_dia) ? (snapRpc as any).devoluciones_dia : [];
      diarioHoy = (snapRpc as any).diario_estado ? { estado: (snapRpc as any).diario_estado } : null;
      creditosHoyRpc = Array.isArray((snapRpc as any).creditos_hoy) ? (snapRpc as any).creditos_hoy : [];
      impresionesRpc = Array.isArray((snapRpc as any).impresiones_pendientes) ? (snapRpc as any).impresiones_pendientes : [];
      if ((snapRpc as any).server_cursor) serverCursor = String((snapRpc as any).server_cursor);
      if ((snapRpc as any).catalog_version) catalogVersion = String((snapRpc as any).catalog_version);
    } else {
      const [
        { data: mesasFb, error: errM },
        { data: ordenesFb, error: errO },
        { data: sesionesFb, error: errS },
        { data: salidasFb },
        { data: alertasFb },
        { data: devFb },
        { data: diarioFb },
      ] = await Promise.all([
        supabase.from('pos_mesas').select('*').order('numero', { ascending: true }),
        supabase
          .from('pos_ordenes')
          .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
          .or(`fecha.eq.${fecha},estado.in.(ABIERTA,PRECUENTA)`)
          .order('created_at', { ascending: false }),
        supabase
          .from('libro_caja_sesiones')
          .select('*')
          .eq('fecha', fecha)
          .order('numero_turno', { ascending: false }),
        supabase
          .from('libro_caja_registros')
          .select('valor_pagado, caja_nombre, responsable_caja, concepto, created_at, sesion_id')
          .eq('fecha', fecha)
          .eq('tipo_libro', 'CAJA_MENOR'),
        supabase
          .from('pos_auditoria_eventos')
          .select('*')
          .eq('fecha', fecha)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('pos_devoluciones')
          .select('*')
          .eq('fecha', fecha)
          .order('created_at', { ascending: false }),
        supabase
          .from('libro_caja_diario')
          .select('estado')
          .eq('fecha', fecha)
          .eq('tipo_libro', 'CAJA_MENOR')
          .maybeSingle(),
      ]);

      if (errM) throw errM;
      if (errO) throw errO;
      if (errS) throw errS;

      mesas = mesasFb;
      sesiones = sesionesFb;
      salidasCaja = salidasFb;
      alertas = alertasFb;
      devolucionesDia = devFb;
      diarioHoy = diarioFb;
      ordenesFinal = ordenesFb || [];

      const sesionIdsHoy = (sesiones || []).map((s: any) => s.id).filter(Boolean);
      if (sesionIdsHoy.length > 0) {
        const { data: extraOrdenes } = await supabase
          .from('pos_ordenes')
          .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
          .in('sesion_caja_id', sesionIdsHoy)
          .neq('fecha', fecha);
        if (extraOrdenes && extraOrdenes.length > 0) {
          const seen = new Set(ordenesFinal.map((o: any) => o.id));
          ordenesFinal = [...ordenesFinal, ...extraOrdenes.filter((o: any) => !seen.has(o.id))];
        }
      }
    }

    // Cargar catálogos estáticos y saldos SQL solo en scope=full
    let productos: any[] | null = null;
    let creditosMovs: any[] = [];
    let saldosCreditosRpc: any[] = [];
    let movimientosInventario: any[] | null = null;
    let operariosRows: any[] | null = null;
    let cargosRows: any[] | null = null;
    let categoriasRows: any[] | null = null;
    let zonasRows: any[] | null = null;
    let clientesRows: any[] | null = null;
    let salidasCatalogData: Awaited<ReturnType<typeof loadSalidasCatalogData>> | null = null;

    if (scope === 'full') {
      const [
        { data: prodsData, error: errP },
        { data: credMovsData },
        { data: saldosRpcData },
        { data: movsInvData },
        { data: opsData },
        { data: cargosData },
        { data: catsData },
        { data: zonasData },
        { data: clisData },
        { data: gruposCompData },
        { data: opcionesCompData },
        salidasLoaded,
      ] = await Promise.all([
        supabase
          .from('productos_venta')
          .select('id, codigo, nombre, categoria, subcategoria, precio_total, precio_neto, impoconsumo, tarifa_impoconsumo, tarifa_iva, activo, costo_unitario, precio_mayoreo, existencia, inv_minimo, inv_maximo, controla_inventario, es_compuesto, es_grupo_menu_dia, modo_precio, precio_editable_pos, paso_menu_dia, orden_menu_dia, requiere_comanda')
          .eq('activo', true)
          .order('nombre', { ascending: true }),
        supabase
          .from('pos_creditos_movimientos')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        supabase.rpc('rpc_saldos_creditos_clientes'),
        supabase
          .from('pos_inventario_movimientos')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, cargo_area, permisos_override, telefono, correo, rol_sistema, pos_pin, password_pin, password_sistema')
          .eq('activo', true)
          .order('nombre_cajero', { ascending: true }),
        supabase.from('pos_cargos').select('*').order('orden', { ascending: true }).order('nombre', { ascending: true }),
        supabase.from('pos_categorias').select('id, nombre, es_inventariable, requiere_comanda, orden, activa').eq('activa', true).order('orden', { ascending: true }),
        supabase.from('pos_zonas').select('id, nombre, orden').eq('activa', true).order('orden', { ascending: true }),
        supabase
          .from('pos_clientes')
          .select('id, nombre, telefono, telefono_normalizado, direccion, barrio, notas, activo, etiqueta, total_pedidos, total_comprado, ultima_compra_at, updated_at')
          .order('nombre', { ascending: true }),
        supabase.from('pos_producto_grupos').select('*').order('orden', { ascending: true }),
        supabase.from('pos_producto_grupo_opciones').select('*').order('orden', { ascending: true }),
        loadSalidasCatalogData(supabase),
      ]);
      salidasCatalogData = salidasLoaded;
      if (errP) throw errP;

      const opcionesByGrupo = new Map<string, any[]>();
      for (const op of opcionesCompData || []) {
        const list = opcionesByGrupo.get(op.grupo_id) || [];
        list.push(op);
        opcionesByGrupo.set(op.grupo_id, list);
      }
      const gruposByProducto = new Map<string, any[]>();
      for (const gr of gruposCompData || []) {
        const list = gruposByProducto.get(gr.producto_id) || [];
        list.push({ ...gr, opciones: opcionesByGrupo.get(gr.id) || [] });
        gruposByProducto.set(gr.producto_id, list);
      }

      productos = (prodsData || []).map((p: any) => ({
        ...p,
        grupos_compuesto: gruposByProducto.get(p.id) || [],
      }));
      creditosMovs = credMovsData || [];
      saldosCreditosRpc = Array.isArray(saldosRpcData) ? saldosRpcData : [];
      movimientosInventario = movsInvData || [];
      const cargosByName = new Map<string, Partial<CargoPermissions>>();
      for (const c of cargosData || []) {
        if (c?.nombre) cargosByName.set(String(c.nombre).trim().toLowerCase(), c as Partial<CargoPermissions>);
      }
      cargosRows = cargosData || [];
      operariosRows = await Promise.all(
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
      // Entradas virtuales solo-hash para usuarios de servidor (DEFAULT_SERVER_USERS / AUTH_USERS_JSON)
      const existingUsernames = new Set(
        operariosRows.map((o: any) => String(o.username || '').trim().toLowerCase()).filter(Boolean)
      );
      const srvUsers = getServerUsersMap();
      for (const [srvUsername, srvRec] of Object.entries(srvUsers)) {
        const cleanU = String(srvUsername || '').trim().toLowerCase();
        if (!cleanU || existingUsernames.has(cleanU)) continue;
        const srvPass = String(srvRec?.password || '').trim();
        if (!srvPass) continue;
        const virtualId = `srv:${cleanU}`;
        operariosRows.push({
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
      categoriasRows = catsData || [];
      zonasRows = zonasData || [];
      clientesRows = clisData || [];
    } else if (creditosHoyRpc !== null) {
      creditosMovs = creditosHoyRpc;
    } else {
      // En modo live/delta traemos abonos de hoy para el cuadre de efectivo y medios electrónicos
      const { data: credHoy } = await supabase
        .from('pos_creditos_movimientos')
        .select('id, fecha, tipo, metodo_pago, monto, cliente_nombre, cliente_telefono, orden_id, orden_consecutivo, observaciones, caja_nombre, cajero_nombre, idempotency_key, created_at, sesion_caja_id')
        .eq('fecha', fecha);
      creditosMovs = credHoy || [];
    }

    const devItemIds = new Set(
      (devolucionesDia || []).map((d: any) => d?.item_id).filter(Boolean)
    );

    const ordenesEnriquecidas = ordenesFinal.map((o: any) => {
      const sortedItems = Array.isArray(o.items)
        ? [...o.items].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
        : [];
      const items =
        o.estado === 'FACTURADA' || o.estado === 'DEVUELTA'
          ? sortedItems.filter((it: any) => it.estado_comanda !== 'ANULADO' || devItemIds.has(it.id))
          : sortedItems;
      return {
        ...o,
        items,
        pagos_detalle: Array.isArray(o.pagos_detalle)
          ? [...o.pagos_detalle].sort((a, b) => Number(a.numero_pago || 0) - Number(b.numero_pago || 0))
          : [],
      };
    });

    const ordenById = new Map<string, any>();
    for (const o of ordenesEnriquecidas) {
      ordenById.set(o.id, o);
    }

    const mesasEnriquecidas = (mesas || []).map((m: any) => {
      const ordAct = m.orden_activa_id ? ordenById.get(m.orden_activa_id) || null : null;
      return {
        ...m,
        orden_activa: ordAct,
        caja_ocupante: ordAct?.caja_nombre || m.caja_ocupante || null,
      };
    });

    const cajasAbiertasHoySet = new Set<string>();
    cajasAbiertasHoySet.add(cajaNombre);
    for (const s of sesiones || []) {
      if (s.estado === 'ABIERTA' && s.caja_nombre) cajasAbiertasHoySet.add(String(s.caja_nombre));
    }
    for (const o of ordenesEnriquecidas) {
      if (o.estado === 'FACTURADA' && o.caja_nombre) cajasAbiertasHoySet.add(String(o.caja_nombre));
    }
    const cajasAbiertasHoy = Array.from(cajasAbiertasHoySet);

    const sesionActiva =
      (sesiones || []).find(
        (s: any) => s.estado === 'ABIERTA' && (s.caja_nombre || 'Caja 1').toLowerCase() === cajaNombre.toLowerCase()
      ) || null;

    let orphanSesionActiva: Record<string, unknown> | null = null;
    if (!sesionActiva) {
      const { data: orphanCandidates } = await supabase
        .from('libro_caja_sesiones')
        .select('*')
        .eq('estado', 'ABIERTA')
        .lt('fecha', fecha)
        .order('fecha', { ascending: false })
        .order('hora_apertura', { ascending: false })
        .limit(10);

      const matchedOrphan = (orphanCandidates || []).find((s: any) => {
        if (pingDeviceId) {
          const matchedCaja = (cajasCatalogo || []).find((c: any) => c.device_id === pingDeviceId);
          if (matchedCaja?.id && s?.caja_id) {
            return String(s.caja_id).trim().toLowerCase() === String(matchedCaja.id).trim().toLowerCase();
          }
        }
        return (
          String(s?.caja_nombre || 'Caja 1').trim().toLowerCase() ===
          cajaNombre.trim().toLowerCase()
        );
      });
      if (matchedOrphan) {
        orphanSesionActiva = matchedOrphan as Record<string, unknown>;
      }
    }

    const activeSesionId = sesionActiva?.id ? String(sesionActiva.id).trim() : '';
    const matchesActiveScope = (row: { sesion_caja_id?: string | null; sesion_id?: string | null; caja_nombre?: string | null }) => {
      if (activeSesionId) {
        return row.sesion_caja_id === activeSesionId || row.sesion_id === activeSesionId;
      }
      return String(row.caja_nombre || '').toLowerCase() === cajaNombre.toLowerCase();
    };

    const salidasDiaCaja = (salidasCaja || [])
      .filter((r: any) => matchesActiveScope(r))
      .reduce((acc: number, r: any) => acc + Number(r.valor_pagado || 0), 0);

    // Libro Mayor de Créditos por Cliente (desde agregación SQL rpc_saldos_creditos_clientes)
    const getCreditGroupKey = (r: {
      cliente_id?: unknown;
      cliente_telefono?: unknown;
      cliente_nombre?: unknown;
    }) => {
      const cid = typeof r.cliente_id === 'string' ? r.cliente_id.trim() : '';
      if (cid) return `id:${cid}`;
      const telDigits = normalizePhoneDigits(String(r.cliente_telefono || ''));
      if (telDigits.length >= 7) return `tel:${telDigits}`;
      return `nom:${String(r.cliente_nombre || 'Cliente General').trim().toLowerCase()}`;
    };
    const movsByCliente = new Map<string, Record<string, unknown>[]>();
    for (const mov of creditosMovs || []) {
      const key = getCreditGroupKey(mov);
      const arr = movsByCliente.get(key) || [];
      arr.push(mov);
      movsByCliente.set(key, arr);
    }
    const creditosClientes =
      scope === 'full'
        ? saldosCreditosRpc.map((row: any) => {
            const key = getCreditGroupKey(row);
            const clientMovs = movsByCliente.get(key) || [];
            const totalCargosMovs = clientMovs
              .filter((m) => String(m.tipo || '') === 'CARGO_CREDITO')
              .reduce((acc, m) => acc + Math.max(0, Number(m.monto || 0)), 0);
            const totalAbonosMovs = clientMovs
              .filter((m) => String(m.tipo || '') === 'ABONO')
              .reduce((acc, m) => acc + Math.max(0, Number(m.monto || 0)), 0);
            const rpcSaldo = Math.max(0, Number(row.saldo || 0));
            return {
              cliente_id: row.cliente_id || null,
              cliente_nombre: row.cliente_nombre,
              cliente_telefono: row.cliente_telefono || '',
              total_cargos: clientMovs.length > 0 ? totalCargosMovs : rpcSaldo,
              total_abonos: clientMovs.length > 0 ? totalAbonosMovs : 0,
              saldo: rpcSaldo,
              movimientos: clientMovs,
            };
          })
        : null;

    const prodCostMap = new Map<string, number>();
    for (const p of productos || []) {
      prodCostMap.set(p.id, Number((p as any).costo_unitario || 0));
    }

    const facturadasHoyAll = ordenesEnriquecidas.filter((o: any) => o.estado === 'FACTURADA' && o.fecha === fecha);
    const facturadasHoyGlobal = facturadasHoyAll.filter((o: any) => o.metodo_pago !== 'CONSUMO_INTERNO');
    const facturadasTurno = facturadasHoyGlobal.filter((o: any) => matchesActiveScope(o));
    const consumosInternosHoy = facturadasHoyAll.filter(
      (o: any) => o.metodo_pago === 'CONSUMO_INTERNO' && matchesActiveScope(o)
    );

    const buildDeptos = (ordersList: any[]) => {
      const map = new Map<string, { categoria: string; cantidad: number; total: number }>();
      let ganancia = 0;
      for (const o of ordersList) {
        for (const it of o.items || []) {
          if (it.estado_comanda === 'ANULADO') continue;
          const cat = it.categoria || 'General';
          const prev = map.get(cat) || { categoria: cat, cantidad: 0, total: 0 };
          const cant = Number(it.cantidad || 0);
          const sub = Number(it.subtotal || 0);
          const unitCost = it.producto_id ? (prodCostMap.get(it.producto_id) || 0) : 0;
          ganancia += Math.max(0, sub - unitCost * cant);
          prev.cantidad += cant;
          prev.total += sub;
          map.set(cat, prev);
        }
      }
      const tot = Array.from(map.values()).reduce((a, b) => a + b.total, 0);
      const list = Array.from(map.values())
        .map((d) => ({
          ...d,
          porcentaje: tot > 0 ? Math.round((d.total / tot) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.total - a.total);
      return { list, ganancia };
    };

    const { list: corteDepartamentos, ganancia: gananciaEstimadaHoy } = buildDeptos(facturadasTurno);
    const { list: corteDepartamentosDia } = buildDeptos(facturadasHoyGlobal);

    const resumenTurnoCaja = {
      totalEfectivo: facturadasTurno.reduce((acc: number, o: any) => acc + Number(o.pago_efectivo || 0), 0),
      totalDatafono: facturadasTurno.reduce((acc: number, o: any) => acc + Number(o.pago_datafono || 0), 0),
      totalTransferencia: facturadasTurno.reduce((acc: number, o: any) => acc + Number(o.pago_transferencia || 0), 0),
      totalCredito: facturadasTurno.reduce((acc: number, o: any) => acc + Number(o.pago_credito || 0), 0),
      totalPropinas: facturadasTurno.reduce((acc: number, o: any) => acc + Number(o.propina || 0), 0),
      totalPunto: facturadasTurno.filter((o: any) => o.canal_venta !== 'DOMICILIO').reduce((acc: number, o: any) => acc + Number(o.gran_total || 0), 0),
      totalDomicilios: facturadasTurno.filter((o: any) => o.canal_venta === 'DOMICILIO').reduce((acc: number, o: any) => acc + Number(o.gran_total || 0), 0),
      cantidadFacturas: facturadasTurno.length,
    };

    const consolidadoDia = {
      totalEfectivo: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.pago_efectivo || 0), 0),
      totalDatafono: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.pago_datafono || 0), 0),
      totalTransferencia: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.pago_transferencia || 0), 0),
      totalCredito: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.pago_credito || 0), 0),
      totalPropinas: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.propina || 0), 0),
      totalVendido: facturadasHoyGlobal.reduce((acc: number, o: any) => acc + Number(o.gran_total || 0), 0),
      totalSalidas: (salidasCaja || []).reduce((acc: number, r: any) => acc + Number(r.valor_pagado || 0), 0),
      cantidadFacturas: facturadasHoyGlobal.length,
      corteDepartamentosDia,
    };

    // Enriquecer todas las sesiones del día para supervisión desde Caja Principal
    const sesionesHoy = (sesiones || []).map((s: any) => {
      const matchSes = (row: { sesion_caja_id?: string | null; sesion_id?: string | null; caja_nombre?: string | null }) => {
        const sid = row.sesion_caja_id || row.sesion_id;
        if (sid) return sid === s.id;
        return String(row.caja_nombre || '').toLowerCase() === String(s.caja_nombre || '').toLowerCase();
      };
      const ordsSes = facturadasHoyGlobal.filter((o: any) => matchSes(o));
      const vEf = ordsSes.reduce((a: number, o: any) => a + Number(o.pago_efectivo || 0), 0);
      const vDat = ordsSes.reduce((a: number, o: any) => a + Number(o.pago_datafono || 0), 0);
      const vTrf = ordsSes.reduce((a: number, o: any) => a + Number(o.pago_transferencia || 0), 0);
      const vCred = ordsSes.reduce((a: number, o: any) => a + Number(o.pago_credito || 0), 0);
      const vProp = ordsSes.reduce((a: number, o: any) => a + Number(o.propina || 0), 0);
      const abEf = (creditosMovs || [])
        .filter((m: any) => m.fecha === fecha && m.tipo === 'ABONO' && String(m.metodo_pago || '').toUpperCase() === 'EFECTIVO' && matchSes(m))
        .reduce((a: number, m: any) => a + Number(m.monto || 0), 0);
      const abDat = (creditosMovs || [])
        .filter((m: any) => m.fecha === fecha && m.tipo === 'ABONO' && String(m.metodo_pago || '').toUpperCase() === 'DATAFONO' && matchSes(m))
        .reduce((a: number, m: any) => a + Number(m.monto || 0), 0);
      const abTrf = (creditosMovs || [])
        .filter((m: any) => m.fecha === fecha && m.tipo === 'ABONO' && String(m.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA' && matchSes(m))
        .reduce((a: number, m: any) => a + Number(m.monto || 0), 0);
      const entEf = (alertas || [])
        .filter((a: any) => a.tipo_alerta === 'ENTRADA_EFECTIVO_CAJA' && matchSes(a))
        .reduce((acc: number, a: any) => acc + Number(a.valor_afectado || 0), 0);
      const salSes = (salidasCaja || [])
        .filter((r: any) => matchSes(r))
        .reduce((a: number, r: any) => a + Number(r.valor_pagado || 0), 0);
      const devEf = (devolucionesDia || [])
        .filter((d: any) => d.metodo_reembolso === 'EFECTIVO' && matchSes(d))
        .reduce((a: number, d: any) => a + Number(d.valor_devuelto || 0), 0);
      const baseIni = Number(s.efectivo_inicial || 0);
      const isClosed = String(s.estado || '').trim().toUpperCase() !== 'ABIERTA';
      const arqueo = computeChannelArqueoSummary({
        estadoSesion: s.estado,
        baseInicial: baseIni,
        ventasEfectivo: vEf,
        ventasDatafono: vDat,
        ventasTransferencia: vTrf,
        ventasCredito: vCred,
        abonosEfectivo: abEf,
        abonosDatafono: abDat,
        abonosTransferencia: abTrf,
        entradasEfectivoF7: entEf,
        salidasEfectivoF8: salSes,
        devolucionesEfectivo: devEf,
        totalPropinas: vProp,
        efectivoDeclarado: s.efectivo_cierre !== null && s.efectivo_cierre !== undefined ? Number(s.efectivo_cierre) : null,
        datafonoDeclarado: s.valor_datafonos !== null && s.valor_datafonos !== undefined ? Number(s.valor_datafonos) : null,
        transferenciaDeclarada: s.valor_otros_medios !== null && s.valor_otros_medios !== undefined ? Number(s.valor_otros_medios) : null,
      });
      return {
        ...s,
        ventas_efectivo: vEf,
        ventas_datafono: vDat,
        ventas_transferencia: vTrf,
        ventas_credito: vCred,
        total_propinas: vProp,
        total_vendido: arqueo.totalVendido,
        abonos_efectivo: abEf,
        abonos_datafono: abDat,
        abonos_transferencia: abTrf,
        entradas_efectivo: entEf,
        devoluciones_efectivo: devEf,
        total_salidas_calc: salSes,
        efectivo_esperado: arqueo.efectivo.esperado,
        datafono_esperado: arqueo.datafono.esperado,
        transferencia_esperada: arqueo.transferencia.esperado,
        diferencia_cuadre: isClosed ? arqueo.efectivo.diferencia : s.diferencia_cuadre,
        diferencia_efectivo: isClosed ? arqueo.efectivo.diferencia : null,
        diferencia_datafono: isClosed ? arqueo.datafono.diferencia : null,
        diferencia_transferencia: isClosed ? arqueo.transferencia.diferencia : null,
        diferencia_total: isClosed ? arqueo.totalDiferencia : null,
        estado_cuadre: isClosed ? arqueo.estadoCuadreTotal : null,
      };
    });

    // Abonos de cartera (todos los métodos) y entradas en efectivo estrictos del turno/caja actual
    const abonosCreditoHoy = (creditosMovs || []).filter(
      (m: any) => m.fecha === fecha && m.tipo === 'ABONO' && matchesActiveScope(m)
    );
    const abonosEfectivoHoy = abonosCreditoHoy
      .filter((m: any) => String(m.metodo_pago || '').toUpperCase() === 'EFECTIVO')
      .reduce((acc: number, m: any) => acc + Number(m.monto || 0), 0);
    const abonosDatafonoHoy = abonosCreditoHoy
      .filter((m: any) => String(m.metodo_pago || '').toUpperCase() === 'DATAFONO')
      .reduce((acc: number, m: any) => acc + Number(m.monto || 0), 0);
    const abonosTransferenciaHoy = abonosCreditoHoy
      .filter((m: any) => String(m.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA')
      .reduce((acc: number, m: any) => acc + Number(m.monto || 0), 0);
    const entradasEfectivoHoy = (alertas || [])
      .filter((a: any) => a.tipo_alerta === 'ENTRADA_EFECTIVO_CAJA' && matchesActiveScope(a))
      .reduce((acc: number, a: any) => acc + Number(a.valor_afectado || 0), 0);
    const devolucionesEfectivoHoy = (devolucionesDia || [])
      .filter((d: any) => d.metodo_reembolso === 'EFECTIVO' && matchesActiveScope(d))
      .reduce((acc: number, d: any) => acc + Number(d.valor_devuelto || 0), 0);

    // Flujo cronológico de efectivo estricto del turno actual (en hora oficial Colombia)
    const flujoRaw: Array<{ ts: string; hora: string; movimiento: string; monto: number }> = [];
    if (sesionActiva) {
      const openTs = sesionActiva.hora_apertura || sesionActiva.created_at || `${fecha}T12:00:00Z`;
      flujoRaw.push({
        ts: openTs,
        hora: formatColombiaTime(openTs),
        movimiento: `Base Inicial (${cajaNombre})`,
        monto: Number(sesionActiva.base_inicial || sesionActiva.efectivo_inicial || 0),
      });
    }
    for (const o of facturadasTurno) {
      if (Number(o.pago_efectivo || 0) > 0) {
        const ts = o.closed_at || o.created_at;
        flujoRaw.push({
          ts,
          hora: formatColombiaTime(ts),
          movimiento: `Venta ${o.consecutivo}`,
          monto: Number(o.pago_efectivo),
        });
      }
    }
    for (const m of creditosMovs || []) {
      if (m.fecha === fecha && m.tipo === 'ABONO' && m.metodo_pago === 'EFECTIVO' && matchesActiveScope(m)) {
        flujoRaw.push({
          ts: m.created_at,
          hora: formatColombiaTime(m.created_at),
          movimiento: `Abono Crédito (${m.cliente_nombre})`,
          monto: Number(m.monto || 0),
        });
      }
    }
    for (const a of alertas || []) {
      if (a.tipo_alerta === 'ENTRADA_EFECTIVO_CAJA' && matchesActiveScope(a)) {
        flujoRaw.push({
          ts: a.created_at,
          hora: formatColombiaTime(a.created_at),
          movimiento: a.descripcion || 'Entrada de efectivo',
          monto: Number(a.valor_afectado || 0),
        });
      }
    }
    for (const s of salidasCaja || []) {
      if (!matchesActiveScope(s)) continue;
      const ts = s.created_at || `${fecha}T17:00:00Z`;
      flujoRaw.push({
        ts,
        hora: formatColombiaTime(ts),
        movimiento: `Salida: ${s.concepto || 'Libro de Caja'}`,
        monto: -Number(s.valor_pagado || 0),
      });
    }
    for (const d of devolucionesDia || []) {
      if (d.metodo_reembolso === 'EFECTIVO' && matchesActiveScope(d)) {
        flujoRaw.push({
          ts: d.created_at,
          hora: formatColombiaTime(d.created_at),
          movimiento: `Devolución ${d.orden_consecutivo}: ${d.nombre_producto}`,
          monto: -Number(d.valor_devuelto || 0),
        });
      }
    }
    flujoRaw.sort((a, b) => a.ts.localeCompare(b.ts));
    let saldoCorrido = 0;
    const flujoEfectivoDetallado = flujoRaw.map((f) => {
      saldoCorrido += f.monto;
      return {
        sesion_caja_id: activeSesionId || null,
        ts: f.ts,
        hora: f.hora,
        movimiento: f.movimiento,
        monto: f.monto,
        efectivo_en_caja: saldoCorrido,
      };
    });

    const ultimaSesionCaja = (sesiones || []).find(
      (s: any) => (s.caja_nombre || 'Caja 1').toLowerCase() === cajaNombre.toLowerCase()
    );
    const jornadaCerradaTotal = !sesionActiva && ultimaSesionCaja?.estado === 'CERRADA_TOTAL';

    const claimPrint = searchParams.get('claim_print') === '1';
    let impresionesRemotasPendientes: any[] = [];
    const skipClaimBecauseRpcConfirmedEmpty =
      impresionesRpc !== null && impresionesRpc.length === 0;
    if (claimPrint && !skipClaimBecauseRpcConfirmedEmpty) {
      try {
        const { data: claimed, error: claimErr } = await supabase.rpc('rpc_reclamar_impresiones_pendientes', {
          p_limit: 25,
        });
        if (!claimErr && Array.isArray(claimed)) {
          impresionesRemotasPendientes = claimed;
        }
      } catch {
        impresionesRemotasPendientes = [];
      }
    }

    let pedidosCrm: any[] = [];
    const crmNowMs = Date.now();
    if (scope === 'live' && cachedCrmPedidosActivos && cachedCrmPedidosActivos.expiresAt > crmNowMs) {
      pedidosCrm = cachedCrmPedidosActivos.rows;
    } else {
      try {
        const { data: crmRows } = await supabase
          .from('crm_pedidos')
          .select('*, items:crm_pedido_items(*)')
          .in('estado_operativo', [
            'PENDIENTE_CAJA',
            'TOMADO_EN_CAJA',
            'EN_ESPERA_CAJA',
            'COMANDADO_COCINA',
            'EN_RUTA_DOMICILIO',
          ])
          .order('fecha_entrega', { ascending: true })
          .order('created_at', { ascending: false })
          .limit(80);
        pedidosCrm = crmRows || [];
        cachedCrmPedidosActivos = {
          expiresAt: crmNowMs + POS_CRM_ACTIVE_CACHE_TTL_MS,
          rows: pedidosCrm,
        };
      } catch {
        pedidosCrm = [];
      }
    }
    const pedidosCrmPendientesCount = pedidosCrm.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length;

    const resolvedCatalogVersion = await getPosCatalogVersionCached(supabase, catalogVersion);
    catalogVersion = resolvedCatalogVersion;

    const responsePayload = {
      success: true,
      scope,
      fecha,
      serverCursor,
      catalogVersion,
      mesas: mesasEnriquecidas,
      ordenes: ordenesEnriquecidas,
      ...(productos !== null ? { productos } : {}),
      cajasCatalogo,
      dispositivos,
      sesiones: sesiones || [],
      sesionesHoy,
      sesionActiva,
      orphanSesionActiva,
      jornadaCerradaTotal,
      salidasDiaCaja,
      abonosCreditoHoy,
      abonosEfectivoHoy,
      abonosDatafonoHoy,
      abonosTransferenciaHoy,
      entradasEfectivoHoy,
      devolucionesEfectivoHoy,
      resumenTurnoCaja,
      consolidadoDia,
      eventosTurno: alertas || [],
      ...(creditosClientes !== null ? { creditosClientes } : {}),
      devolucionesDia: devolucionesDia || [],
      corteDepartamentos,
      flujoEfectivoDetallado,
      consumosInternosHoy,
      gananciaEstimadaHoy: Math.round(gananciaEstimadaHoy),
      ...(movimientosInventario !== null ? { movimientosInventario } : {}),
      ...(operariosRows !== null ? { operarios: operariosRows } : {}),
      ...(cargosRows !== null ? { cargos: cargosRows } : {}),
      ...(categoriasRows !== null ? { categorias: categoriasRows } : {}),
      ...(zonasRows !== null ? { zonas: zonasRows } : {}),
      ...(clientesRows !== null ? { clientes: clientesRows } : {}),
      ...(salidasCatalogData !== null
        ? {
            insumos: salidasCatalogData.insumos,
            subcategoriasPos: salidasCatalogData.subcategoriasPos,
            categoriasContables: salidasCatalogData.categoriasContables,
            conceptosGastoRecientes: salidasCatalogData.conceptosGastoRecientes,
            categoriasGastoRecientes: salidasCatalogData.categoriasGastoRecientes,
          }
        : {}),
      cajasAbiertasHoy,
      impresionesRemotasPendientes,
      pedidosCrm,
      pedidosCrmPendientesCount,
    };

    if (scope !== 'full') {
      const cajasSig = Array.isArray(cajasCatalogo)
        ? cajasCatalogo.map((c: Record<string, unknown>) =>
            [
              c.id ?? '',
              c.ip_local ?? '',
              c.impresora_recibos_id ?? '',
              c.impresora_comandas_id ?? '',
              c.monedero_dispositivo_id ?? '',
              c.activa === false ? '0' : '1',
              JSON.stringify(c.ticket_visibility_filter ?? null),
            ].join('|')
          )
        : [];
      const dispositivosSig = Array.isArray(dispositivos)
        ? dispositivos.map((d: Record<string, unknown>) =>
            [
              d.id ?? '',
              d.nombre ?? '',
              d.conexion ?? '',
              d.direccion ?? '',
              d.rol_uso ?? '',
              d.caja_host_usb_id ?? '',
              d.host_ip_lan ?? '',
              d.es_contingencia_cocina ? '1' : '0',
              d.activo === false ? '0' : '1',
              d.ancho_papel ?? '',
            ].join('|')
          )
        : [];
      const sigSource = JSON.stringify({
        catalogVersion,
        mesas: mesasEnriquecidas,
        ordenes: ordenesEnriquecidas,
        sesiones: sesiones || [],
        salidasDiaCaja,
        impresionesRemotasPendientes,
        pedidosCrmPendientesCount,
        cajasCatalogo: cajasSig,
        dispositivos: dispositivosSig,
      });
      const etag = `"${createHash('sha1').update(sigSource).digest('hex').slice(0, 16)}"`;
      const ifNoneMatch = request.headers.get('if-none-match');
      const liveHeaders = {
        ETag: etag,
        'Cache-Control': 'private, no-cache, must-revalidate',
      };
      if (
        ifNoneMatch &&
        ifNoneMatch
          .split(',')
          .map((part) => part.trim().replace(/^W\//i, ''))
          .some((candidate) => candidate === '*' || candidate === etag)
      ) {
        return new NextResponse(null, { status: 304, headers: liveHeaders });
      }
      return NextResponse.json(responsePayload, { headers: liveHeaders });
    }

    return NextResponse.json(responsePayload);
  } catch (err: any) {
    logger.error('get_pos_failed', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Error consultando POS' },
      { status: 500 }
    );
  }
}

const OUTBOX_ORDER_MUTATION_ACTIONS = new Set([
  'ABRIR_O_AGREGAR_ORDEN',
  'ACTUALIZAR_ITEM_GRUPO_ORDEN',
  'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
  'ACTUALIZAR_NOTA_ITEM',
  'ACTUALIZAR_NOTA_ORDEN',
  'ANULAR_ITEM_ORDEN',
  'ENVIAR_COMANDA',
  'IMPRIMIR_PRECUENTA',
  'CAMBIAR_CANAL_ORDEN',
  'ASIGNAR_MESERO_ORDEN',
  'ASIGNAR_CLIENTE_ORDEN',
  'ASIGNAR_DOMICILIARIO_ORDEN',
  'ACTUALIZAR_DATOS_DOMICILIO',
  'ACTUALIZAR_ESTADO_DOMICILIO',
  'DESPACHAR_DOMICILIO_CONTRAENTREGA',
  'REGISTRAR_PAGO_PARCIAL',
  'ELIMINAR_PAGO_PARCIAL',
  'ACTUALIZAR_ESTADO_COCINA',
  'APLICAR_RECARGO_MENU_DIA',
  'CONVERTIR_O_REVERTIR_GRUPO',
  'FACTURAR_ORDEN',
  'FACTURAR_SUBCUENTA_ORDEN',
  'ANULAR_ORDEN_COMPLETA',
]);

function isFinalizedOrderState(estado: unknown): boolean {
  const st = String(estado || '').trim().toUpperCase();
  return st === 'FACTURADA' || st === 'ANULADA' || st === 'DEVUELTA' || st === 'CERRADA';
}

function isEmptyActiveItemsError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('no tiene artículos activos para facturar') ||
    msg.includes('no tiene articulos activos para facturar')
  );
}

function isPostgresBusinessValidationError(err: unknown): boolean {
  const code = String((err as any)?.code || '').trim().toUpperCase();
  return code === 'P0001' || isEmptyActiveItemsError(err);
}

async function resolveOrCreateContingencyCreditClient(
  sb: typeof supabase,
  input: {
    clienteId?: string | null;
    nombre?: string | null;
    telefono?: string | null;
    direccion?: string | null;
  }
): Promise<{ id: string; nombre: string; telefono: string } | null> {
  const cleanId = typeof input.clienteId === 'string' && input.clienteId.trim() ? input.clienteId.trim() : null;
  const cleanNombre = String(input.nombre || '').trim();
  const cleanTelRaw = String(input.telefono || '').trim();
  const cleanTelNorm = normalizePhoneDigits(cleanTelRaw);
  const cleanDir = String(input.direccion || '').trim() || null;

  if (cleanId) {
    const { data: byId } = await sb
      .from('pos_clientes')
      .select('id, nombre, telefono, activo')
      .eq('id', cleanId)
      .maybeSingle();
    if (byId?.id) {
      return {
        id: String(byId.id),
        nombre: String(byId.nombre || cleanNombre || 'Cliente Crédito Offline').trim(),
        telefono: String(byId.telefono || cleanTelRaw || '').trim(),
      };
    }
  }

  if (cleanTelNorm.length >= 7) {
    const { data: byTel } = await sb
      .from('pos_clientes')
      .select('id, nombre, telefono')
      .eq('telefono_normalizado', cleanTelNorm)
      .limit(1)
      .maybeSingle();
    if (byTel?.id) {
      return {
        id: String(byTel.id),
        nombre: String(byTel.nombre || cleanNombre || 'Cliente Crédito Offline').trim(),
        telefono: String(byTel.telefono || cleanTelRaw || '').trim(),
      };
    }
  }

  if (cleanNombre) {
    const { data: byName } = await sb
      .from('pos_clientes')
      .select('id, nombre, telefono')
      .ilike('nombre', cleanNombre)
      .limit(1)
      .maybeSingle();
    if (byName?.id) {
      return {
        id: String(byName.id),
        nombre: String(byName.nombre || cleanNombre).trim(),
        telefono: String(byName.telefono || cleanTelRaw || '').trim(),
      };
    }
  }

  const fallbackNombre = cleanNombre || 'Cliente Crédito Offline';
  const fallbackTel = cleanTelNorm.length >= 7 ? cleanTelRaw : '0000000000';
  const fallbackTelNorm = cleanTelNorm.length >= 7 ? cleanTelNorm : '0000000000';

  const { data: inserted, error: insErr } = await sb
    .from('pos_clientes')
    .insert({
      nombre: fallbackNombre,
      telefono: fallbackTel,
      telefono_normalizado: fallbackTelNorm,
      direccion: cleanDir,
      etiqueta: 'CONTINGENCIA_OFFLINE',
      activo: true,
    })
    .select('id, nombre, telefono')
    .single();

  if (inserted?.id) {
    return {
      id: String(inserted.id),
      nombre: String(inserted.nombre || fallbackNombre).trim(),
      telefono: String(inserted.telefono || fallbackTel).trim(),
    };
  }

  if (insErr && String((insErr as { code?: string }).code || '') === '23505') {
    const { data: existingAfterRace } = await sb
      .from('pos_clientes')
      .select('id, nombre, telefono')
      .or(`telefono_normalizado.eq.${fallbackTelNorm},nombre.ilike.${fallbackNombre}`)
      .limit(1)
      .maybeSingle();
    if (existingAfterRace?.id) {
      return {
        id: String(existingAfterRace.id),
        nombre: String(existingAfterRace.nombre || fallbackNombre).trim(),
        telefono: String(existingAfterRace.telefono || fallbackTel).trim(),
      };
    }
  }

  return null;
}

async function ensureOutboxSessionReconciled(
  sb: typeof supabase,
  body: Record<string, unknown>,
  ctx: {
    cajaNombre: string;
    cajeroNombre: string;
    todayStr: string;
    reqSession?: { username?: string | null; name?: string | null } | null;
  }
): Promise<{ sesionId: string; originalId: string; remapped: boolean; created: boolean } | null> {
  if (body.__from_outbox_batch !== true) return null;
  const rawSesId = String(body.sesion_caja_id || body.sesion_id || '').trim();
  if (!rawSesId || !isValidUuidV4(rawSesId)) return null;

  const { data: existingById } = await sb
    .from('libro_caja_sesiones')
    .select('id')
    .eq('id', rawSesId)
    .maybeSingle();
  if (existingById?.id) {
    return { sesionId: rawSesId, originalId: rawSesId, remapped: false, created: false };
  }

  const targetCajaId = typeof body.caja_id === 'string' && body.caja_id.trim() ? body.caja_id.trim() : null;
  const targetCajaNombre = String(body.caja_nombre || ctx.cajaNombre || 'CAJA PRINCIPAL').trim();
  const targetFecha =
    typeof body.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha.trim())
      ? body.fecha.trim()
      : ctx.todayStr;

  let sameCajaQuery = sb
    .from('libro_caja_sesiones')
    .select('id, estado, hora_apertura')
    .eq('fecha', targetFecha)
    .order('hora_apertura', { ascending: false });
  if (targetCajaId) {
    sameCajaQuery = sameCajaQuery.eq('caja_id', targetCajaId);
  } else {
    sameCajaQuery = sameCajaQuery.ilike('caja_nombre', targetCajaNombre);
  }
  const { data: existingRows } = await sameCajaQuery;
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const openExisting = rows.find((r) => String(r?.estado || '').toUpperCase() === 'ABIERTA');
  if (openExisting?.id) {
    return {
      sesionId: String(openExisting.id),
      originalId: rawSesId,
      remapped: String(openExisting.id) !== rawSesId,
      created: false,
    };
  }
  if (rows.length > 0 && rows[0]?.id) {
    return {
      sesionId: String(rows[0].id),
      originalId: rawSesId,
      remapped: String(rows[0].id) !== rawSesId,
      created: false,
    };
  }

  const resolvedCajeroNombre = String(body.cajero_nombre || ctx.cajeroNombre || 'CAJERO').trim();
  const payloadUsername = body.usuario_username ?? body.cashier_username ?? body.username;
  let dbMatchedUsername: string | null = null;
  if (!sanitizeUsernameSlug(payloadUsername)) {
    const rawUserId = String(body.usuario_id || body.cajero_id || '').trim();
    if (rawUserId && isValidUuidV4(rawUserId)) {
      const { data: userById } = await sb
        .from('libro_caja_usuarios')
        .select('username')
        .eq('id', rawUserId)
        .limit(1)
        .maybeSingle();
      if (userById?.username) {
        dbMatchedUsername = String(userById.username);
      }
    }
    if (!dbMatchedUsername && resolvedCajeroNombre) {
      const { data: userByName } = await sb
        .from('libro_caja_usuarios')
        .select('username')
        .ilike('nombre_cajero', resolvedCajeroNombre)
        .limit(1)
        .maybeSingle();
      if (userByName?.username) {
        dbMatchedUsername = String(userByName.username);
      }
    }
  }
  const resolvedUsuarioUsername = resolveSessionUsernameCascade({
    payloadUsername,
    authSessionUsername: ctx.reqSession?.username,
    authSessionName: ctx.reqSession?.name,
    dbMatchedUsername,
    cajeroNombre: resolvedCajeroNombre,
    cajaNombre: targetCajaNombre,
  });

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insErr } = await sb
    .from('libro_caja_sesiones')
    .insert({
      id: rawSesId,
      fecha: targetFecha,
      caja_id: targetCajaId,
      caja_nombre: targetCajaNombre,
      cajero_nombre: resolvedCajeroNombre,
      usuario_username: resolvedUsuarioUsername,
      numero_turno: Number(body.numero_turno || 1),
      hora_apertura: nowIso,
      efectivo_inicial: Math.max(0, Number(body.efectivo_inicial || 0)),
      estado: 'ABIERTA',
    })
    .select('id')
    .single();

  if (inserted?.id) {
    return { sesionId: String(inserted.id), originalId: rawSesId, remapped: false, created: true };
  }

  if (insErr && String((insErr as { code?: string }).code || '') === '23505') {
    let openAfterRaceQuery = sb
      .from('libro_caja_sesiones')
      .select('id')
      .eq('estado', 'ABIERTA')
      .order('hora_apertura', { ascending: false })
      .limit(1);
    if (targetCajaId) {
      openAfterRaceQuery = openAfterRaceQuery.eq('caja_id', targetCajaId);
    } else {
      openAfterRaceQuery = openAfterRaceQuery.ilike('caja_nombre', targetCajaNombre);
    }
    const { data: openAfterRace } = await openAfterRaceQuery.maybeSingle();
    if (openAfterRace?.id) {
      return {
        sesionId: String(openAfterRace.id),
        originalId: rawSesId,
        remapped: String(openAfterRace.id) !== rawSesId,
        created: false,
      };
    }
  }

  return null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rawAction = String(body?.action || '').trim().toUpperCase();
    const action = normalizePosActionAlias(rawAction);
    if (action === 'PROBAR_IMPRESION_TERMINAL') {
      return NextResponse.json({ success: true, ignoredOutboxAction: true });
    }
    const todayStr = body.fecha || getColombiaDateStr();
    const cajaNombre = body.caja_nombre || 'Caja 1';
    const cajeroNombre = body.cajero_nombre || 'CAJERO';

    const authHdr = request.headers.get('authorization') || '';
    const bearerTok = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : undefined;
    const mainToken = request.cookies.get(AUTH_COOKIE_NAME)?.value || bearerTok;
    const reqSession = await verifyAuthToken(mainToken);
    const reqRole = reqSession ? normalizeSystemRole(String(reqSession.role), reqSession.username) : null;
    const isEnforce = getAuthEnforcementMode() === 'enforce';

    const requireSupervisor = async (): Promise<
      { ok: true; autorizadoPor: string | null } | { ok: false; response: NextResponse }
    > => {
      if (reqRole === 'ADMIN' || reqRole === 'GESTOR') {
        return { ok: true, autorizadoPor: reqSession?.name || reqSession?.username || null };
      }
      if (!reqSession && !isEnforce) {
        if (!body.supervisor_pin) return { ok: true, autorizadoPor: null };
      }
      const sup = await verifySupervisorPin(body.supervisor_pin);
      if (!sup.ok) {
        return {
          ok: false,
          response: NextResponse.json(
            {
              success: false,
              code: 'SUPERVISOR_PIN_REQUIRED',
              error: 'Se requiere PIN de Supervisor o Administrador para autorizar esta operación.',
            },
            { status: 403 }
          ),
        };
      }
      return { ok: true, autorizadoPor: sup.supervisorName };
    };

    const requireManagerRole = (): NextResponse | null => {
      if (reqRole === 'ADMIN' || reqRole === 'GESTOR') return null;
      if (!reqSession && !isEnforce) return null;
      return NextResponse.json(
        { success: false, error: 'Acceso denegado: requiere rol ADMIN o GESTOR.' },
        { status: 403 }
      );
    };

    const fromOutboxBatchGlobal = body.__from_outbox_batch === true;

    if (action === 'VERIFY_ADMIN_SETTINGS_ACCESS') {
      const credential = String(body.credential ?? body.pin ?? '').trim();
      const targetUsername = String(body.username || '').trim().toLowerCase();
      if (!credential) {
        return NextResponse.json(
          { ok: false, code: 'INVALID_CREDENTIALS' },
          { status: 401 }
        );
      }

      // 1) Validar contra usuarios de servidor (DEFAULT_SERVER_USERS / AUTH_USERS_JSON)
      const srvUsers = getServerUsersMap();
      const srvCandidates = targetUsername
        ? (srvUsers[targetUsername] ? [[targetUsername, srvUsers[targetUsername]] as const] : [])
        : Object.entries(srvUsers);
      for (const [uname] of srvCandidates) {
        const matched = validateAdminCredentials(uname, credential);
        if (matched) {
          const adminAccessToken = await signAdminAccessToken(matched.name, matched.username);
          return NextResponse.json({
            ok: true,
            code: 'OK',
            authorizerName: matched.name,
            adminAccessToken,
          });
        }
      }

      // 2) Validar contra libro_caja_usuarios (password_sistema, pos_pin, password_pin)
      const [{ data: dbUsers }, { data: dbCargos }] = await Promise.all([
        supabase
          .from('libro_caja_usuarios')
          .select('id, username, nombre_cajero, cargo_area, permisos_override, rol_sistema, pos_pin, password_pin, password_sistema, activo')
          .eq('activo', true),
        supabase.from('pos_cargos').select('*'),
      ]);

      const cargosByName = new Map<string, Partial<CargoPermissions>>();
      for (const c of dbCargos || []) {
        if (c?.nombre) cargosByName.set(String(c.nombre).trim().toLowerCase(), c as Partial<CargoPermissions>);
      }

      let matchedNonAdmin = false;
      for (const u of dbUsers || []) {
        const unameLower = String(u.username || '').trim().toLowerCase();
        if (targetUsername && unameLower !== targetUsername) continue;
        const p1 = String(u.password_sistema || '').trim();
        const p2 = String(u.pos_pin || '').trim();
        const p3 = String(u.password_pin || '').trim();
        const credMatch =
          (p1 && p1 === credential) ||
          (p2 && p2 === credential) ||
          (p3 && p3 === credential);
        if (!credMatch) continue;

        const cargoName = String(u.cargo_area || 'Servicio').trim();
        const perms = resolveEffectivePermissions({
          username: u.username,
          role: u.rol_sistema,
          cargoArea: cargoName,
          cargoRecord: cargosByName.get(cargoName.toLowerCase()),
          override: (u.permisos_override as Partial<CargoPermissions> | null) || null,
        });
        const normRole = normalizeSystemRole(u.rol_sistema, u.username);
        const isAdminAuth =
          normRole === 'ADMIN' ||
          normRole === 'GESTOR' ||
          perms.acceso_admin_total === true ||
          (SUPER_ADMIN_USERNAMES as readonly string[]).includes(unameLower);

        if (isAdminAuth) {
          const authorizerName = String(u.nombre_cajero || u.username || 'Administrador').trim();
          const adminAccessToken = await signAdminAccessToken(authorizerName, unameLower || 'admin');
          return NextResponse.json({
            ok: true,
            code: 'OK',
            authorizerName,
            adminAccessToken,
          });
        }
        matchedNonAdmin = true;
      }

      if (matchedNonAdmin) {
        return NextResponse.json(
          { ok: false, code: 'INSUFFICIENT_PERMISSIONS' },
          { status: 403 }
        );
      }
      return NextResponse.json(
        { ok: false, code: 'INVALID_CREDENTIALS' },
        { status: 401 }
      );
    }

    if (action === 'VERIFY_COMANDERO_PIN_LOGIN') {
      const cleanPin = String(body.pin ?? '').trim();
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
    const checkOutboxOrderAlreadyFinalized = async (
      targetOrdenId: unknown
    ): Promise<NextResponse | null> => {
      if (!fromOutboxBatchGlobal) return null;
      const oid = String(targetOrdenId || '').trim();
      if (!oid) return null;
      const { data: ordRow } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', oid)
        .maybeSingle();
      if (ordRow && isFinalizedOrderState(ordRow.estado)) {
        const estadoUp = String(ordRow.estado || '').trim().toUpperCase();
        if (action === 'FACTURAR_ORDEN' && estadoUp === 'FACTURADA') {
          const consecutivoOffline =
            typeof body.consecutivo_offline === 'string' ? body.consecutivo_offline.trim() : '';
          const refTag = consecutivoOffline ? `[REF-OFFLINE: ${consecutivoOffline}]` : '';
          if (refTag) {
            const prevObs = String(ordRow.observaciones || '').trim();
            if (!prevObs.includes(refTag)) {
              const mergedObs = prevObs ? `${prevObs} ${refTag}` : refTag;
              await supabase
                .from('pos_ordenes')
                .update({ observaciones: mergedObs })
                .eq('id', ordRow.id);
              ordRow.observaciones = mergedObs;
            }
          }
          if (!body.mantener_mesa_ocupada) {
            await supabase
              .from('pos_mesas')
              .update({
                estado: 'LIBRE',
                orden_activa_id: null,
                mesero_actual: null,
                abierta_at: null,
                estado_manual: null,
                motivo_estado: null,
                estado_manual_por: null,
                estado_manual_at: null,
              })
              .eq('orden_activa_id', ordRow.id);
          }
          return NextResponse.json({
            success: true,
            idempotent: true,
            alreadySynced: true,
            alreadyInvoiced: true,
            orden: ordRow,
          });
        }
        return NextResponse.json({
          success: true,
          idempotent: true,
          alreadySynced: true,
          orden: ordRow,
          orden_id: ordRow.id,
        });
      }
      return null;
    };

    // Guardia global temprana para mutaciones tardías/duplicadas en outbox sobre órdenes ya finalizadas
    if (fromOutboxBatchGlobal && OUTBOX_ORDER_MUTATION_ACTIONS.has(action) && body.orden_id) {
      const earlyFinalizedAck = await checkOutboxOrderAlreadyFinalized(body.orden_id);
      if (earlyFinalizedAck) return earlyFinalizedAck;
    }

    // Validación estricta de permisos para Terminales Comandero de Salón ($0 Dinero)
    let isComanderoReq = String(body.rol_terminal || '').toUpperCase() === 'COMANDERO';
    if (!isComanderoReq && body.caja_id) {
      const { data: cajaMeta } = await supabase
        .from('pos_cajas')
        .select('tipo_terminal')
        .eq('id', body.caja_id)
        .maybeSingle();
      if (cajaMeta?.tipo_terminal === 'COMANDERO_SALON') {
        isComanderoReq = true;
      }
    }
    if (isComanderoReq) {
      let itemEstadoForCheck: string | null = null;
      let itemOrdenIdForCheck: string | null = null;
      if (
        body.item_id &&
        (action === 'ANULAR_ITEM_ORDEN' ||
          action === 'ACTUALIZAR_NOTA_ITEM' ||
          action === 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD' ||
          action === 'ACTUALIZAR_ITEM_GRUPO_ORDEN')
      ) {
        const { data: itRow } = await supabase
          .from('pos_orden_items')
          .select('estado_comanda, orden_id')
          .eq('id', body.item_id)
          .maybeSingle();
        itemEstadoForCheck = itRow?.estado_comanda || null;
        itemOrdenIdForCheck = itRow?.orden_id ? String(itRow.orden_id) : null;
      }
      const perm = isComanderoActionAllowed(action, true, itemEstadoForCheck);
      if (!perm.allowed) {
        return NextResponse.json(
          { success: false, code: 'COMANDERO_FORBIDDEN', error: perm.reason },
          { status: 403 }
        );
      }

      // Validación de propiedad (solo lectura en órdenes ajenas para comanderos)
      const isPrivilegedActor =
        reqRole === 'ADMIN' ||
        reqRole === 'GESTOR' ||
        Boolean(body.acceso_admin_total) ||
        ['admin', 'administradora', 'eliana', 'arturo', 'jackeline'].includes(
          String(cajeroNombre || '').trim().toLowerCase()
        );
      if (!isPrivilegedActor && COMANDERO_OWNED_MUTATION_ACTIONS.has(action)) {
        const targetOrdenId = String(body.orden_id || body.orden_destino_id || itemOrdenIdForCheck || '').trim();
        if (targetOrdenId) {
          const { data: targetOrd } = await supabase
            .from('pos_ordenes')
            .select('id, mesero_nombre, creado_por_usuario')
            .eq('id', targetOrdenId)
            .maybeSingle();
          if (targetOrd && !isOrderOwnedByWaiter(targetOrd, cajeroNombre, false)) {
            const ownerLabel =
              String(targetOrd.mesero_nombre || targetOrd.creado_por_usuario || 'otro mesero').trim();
            return NextResponse.json(
              {
                success: false,
                code: 'FOREIGN_ORDER_READONLY',
                error: `Mesa asignada a ${ownerLabel} (solo lectura).`,
              },
              { status: 403 }
            );
          }
        }
        if (action === 'UNIR_MESAS' && body.orden_origen_id) {
          const origenId = String(body.orden_origen_id).trim();
          const { data: origenOrd } = await supabase
            .from('pos_ordenes')
            .select('id, mesero_nombre, creado_por_usuario')
            .eq('id', origenId)
            .maybeSingle();
          if (origenOrd && !isOrderOwnedByWaiter(origenOrd, cajeroNombre, false)) {
            const ownerLabel =
              String(origenOrd.mesero_nombre || origenOrd.creado_por_usuario || 'otro mesero').trim();
            return NextResponse.json(
              {
                success: false,
                code: 'FOREIGN_ORDER_READONLY',
                error: `Mesa origen asignada a ${ownerLabel} (solo lectura).`,
              },
              { status: 403 }
            );
          }
        }
        if (action === 'UNIR_MESA_CONTIGUA' && body.mesa_contigua_numero) {
          const targetNum = Number(body.mesa_contigua_numero);
          if (targetNum > 0) {
            const { data: mesaVecina } = await supabase
              .from('pos_mesas')
              .select('orden_activa_id')
              .eq('numero', targetNum)
              .maybeSingle();
            const vecinaOrdId = mesaVecina?.orden_activa_id ? String(mesaVecina.orden_activa_id).trim() : '';
            if (vecinaOrdId && vecinaOrdId !== targetOrdenId) {
              const { data: vecinaOrd } = await supabase
                .from('pos_ordenes')
                .select('id, estado, mesero_nombre, creado_por_usuario')
                .eq('id', vecinaOrdId)
                .maybeSingle();
              if (
                vecinaOrd &&
                (vecinaOrd.estado === 'ABIERTA' || vecinaOrd.estado === 'PRECUENTA') &&
                !isOrderOwnedByWaiter(vecinaOrd, cajeroNombre, false)
              ) {
                const ownerLabel =
                  String(vecinaOrd.mesero_nombre || vecinaOrd.creado_por_usuario || 'otro mesero').trim();
                return NextResponse.json(
                  {
                    success: false,
                    code: 'FOREIGN_ORDER_READONLY',
                    error: `La Mesa ${targetNum} está asignada a ${ownerLabel} (solo lectura).`,
                  },
                  { status: 403 }
                );
              }
            }
          }
        }
      }

      if (perm.requiresSupervisor) {
        const supCheck = await verifySupervisorPin(body.supervisor_pin);
        if (!supCheck.ok) {
          return NextResponse.json(
            {
              success: false,
              code: 'SUPERVISOR_PIN_REQUIRED',
              error: 'Anular un ítem ya comandado o un ticket completo desde Comandero requiere PIN de Supervisor.',
            },
            { status: 403 }
          );
        }
      }
    }

    // 0. Candado preventivo anti-doble-cobro (Checkout Lease 90s)
    if (action === 'BLOQUEAR_ORDEN_COBRO') {
      const { orden_id } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const { data: ordLock, error: errLock } = await supabase
        .from('pos_ordenes')
        .select('id, estado, bloqueada_cobro_por, bloqueada_cobro_hasta')
        .eq('id', orden_id)
        .maybeSingle();
      if (errLock) throw errLock;
      if (!ordLock) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      const check = evaluateCheckoutLock(ordLock, cajaNombre);
      if (!check.ok) {
        return NextResponse.json(
          { success: false, code: check.code, lockedBy: check.lockedBy, error: check.error },
          { status: 409 }
        );
      }
      const untilIso = new Date(Date.now() + 90_000).toISOString();
      await supabase
        .from('pos_ordenes')
        .update({ bloqueada_cobro_por: cajaNombre, bloqueada_cobro_hasta: untilIso })
        .eq('id', orden_id);
      return NextResponse.json({ success: true, lockedBy: cajaNombre, lockedUntil: untilIso });
    }

    if (action === 'VINCULAR_TERMINAL_LAN') {
      const cajaId = String(body.caja_id || '').trim();
      const devId = String(body.device_id || '').trim();
      const ipLocal = String(body.ip_local || '').trim();
      if (!cajaId || !devId) {
        return NextResponse.json({ success: false, error: 'caja_id y device_id son requeridos.' }, { status: 422 });
      }
      const { data: targetCaja } = await supabase
        .from('pos_cajas')
        .select('id, device_id')
        .eq('id', cajaId)
        .eq('activa', true)
        .maybeSingle();
      if (!targetCaja) {
        return NextResponse.json({ success: false, error: 'Terminal no encontrada.' }, { status: 422 });
      }
      if (targetCaja.device_id && targetCaja.device_id !== devId) {
        return NextResponse.json({ success: false, error: 'Terminal ya vinculada a otro dispositivo.' }, { status: 409 });
      }
      await supabase
        .from('pos_cajas')
        .update({
          device_id: devId,
          ip_local: ipLocal || '',
          ultima_conexion_at: new Date().toISOString(),
        })
        .eq('id', cajaId);
      return NextResponse.json({ success: true });
    }


    if (action === 'LIBERAR_ORDEN_COBRO') {
      const { orden_id } = body;
      if (orden_id) {
        await supabase
          .from('pos_ordenes')
          .update({ bloqueada_cobro_por: null, bloqueada_cobro_hasta: null })
          .eq('id', orden_id)
          .eq('bloqueada_cobro_por', cajaNombre);
      }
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
            mesero_nombre: body.mesero_nombre || null,
          },
        }
      );
      if (rpcErr) {
        return NextResponse.json({ success: false, error: rpcErr.message }, { status: 422 });
      }
      return NextResponse.json({ success: true, mesa: rpcRes?.mesa || null });
    }

    // 1. Abrir turno de caja (por Caja + Contraseña de Caja vinculada al equipo, o fallback usuario)
    if (action === 'ABRIR_TURNO_CAJA') {
      const efectivoInicial = Number(body.efectivo_inicial ?? body.base_inicial ?? 0);
      const cajaId = String(body.caja_id || '').trim();
      const deviceId = String(body.device_id || '').trim();
      const ipLocal = String(body.ip_local || '').trim();
      const rawPass = String(body.password || body.password_caja || body.password_pin || '').trim();
      const rawUser = String(body.cashier_username || body.username || body.usuario_username || '').trim();
      const cashierPass = String(body.cashier_password || '').trim();
      const rawSesionId = String(body.sesion_id || '').trim();
      const isValidUuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawSesionId);

      // Resolver caja desde pos_cajas (por caja_id, device_id o nombre)
      let targetCajaRow: any = null;
      if (cajaId) {
        const { data } = await supabase.from('pos_cajas').select('*').eq('id', cajaId).eq('activa', true).maybeSingle();
        targetCajaRow = data;
      } else if (deviceId) {
        const { data } = await supabase.from('pos_cajas').select('*').eq('device_id', deviceId).eq('activa', true).maybeSingle();
        targetCajaRow = data;
      } else if (cajaNombre) {
        const { data } = await supabase.from('pos_cajas').select('*').ilike('nombre', cajaNombre).eq('activa', true).maybeSingle();
        targetCajaRow = data;
      }

      // Idempotencia pura por sesion_id UUID v4
      if (isValidUuidV4) {
        const { data: existingSesion } = await supabase
          .from('libro_caja_sesiones')
          .select('*')
          .eq('id', rawSesionId)
          .maybeSingle();
        if (existingSesion) {
          return NextResponse.json({
            success: true,
            deduplicated: true,
            sesion: existingSesion,
            caja: targetCajaRow,
          });
        }
      }

      const effectiveCajaNombre = targetCajaRow?.nombre || cajaNombre;
      const isAlreadyBoundToThisDevice = Boolean(
        targetCajaRow && deviceId && targetCajaRow.device_id && targetCajaRow.device_id === deviceId
      );

      if (!isAlreadyBoundToThisDevice && targetCajaRow) {
        if (!rawPass) {
          return NextResponse.json(
            { success: false, error: 'Debes ingresar la contraseña de la caja para vincular este equipo.' },
            { status: 400 }
          );
        }
        if (String(targetCajaRow.password_caja) !== rawPass) {
          return NextResponse.json(
            { success: false, error: 'Contraseña de caja incorrecta.' },
            { status: 401 }
          );
        }
      }

      const targetFecha = String(body.fecha || todayStr).trim() || todayStr;
      const isOutboxReplay = Boolean(
        body.__from_outbox_batch || body.op_id || body.temp_sesion_id
      );
      const forzarCierrePrevio = Boolean(body.forzar_cierre_previo);

      const matchesTargetCaja = (s: any) => {
        if (targetCajaRow?.id && s?.caja_id) {
          return String(s.caja_id).trim().toLowerCase() === String(targetCajaRow.id).trim().toLowerCase();
        }
        return (
          String(s?.caja_nombre || 'Caja 1').trim().toLowerCase() ===
          effectiveCajaNombre.trim().toLowerCase()
        );
      };

      // Consultar sesiones ABIERTA de cualquier fecha + sesiones del día objetivo para esta caja
      const [{ data: openSesionesAll }, { data: prevSesiones }] = await Promise.all([
        supabase
          .from('libro_caja_sesiones')
          .select('*')
          .eq('estado', 'ABIERTA'),
        supabase
          .from('libro_caja_sesiones')
          .select('*')
          .eq('fecha', targetFecha)
          .order('numero_turno', { ascending: false }),
      ]);

      const abiertasCaja = (openSesionesAll || [])
        .filter(matchesTargetCaja)
        .sort((a: any, b: any) => {
          const fa = String(a.fecha || '');
          const fb = String(b.fecha || '');
          if (fa !== fb) return fb.localeCompare(fa);
          return Number(b.numero_turno || 0) - Number(a.numero_turno || 0);
        });

      const sesionesCaja = (prevSesiones || []).filter(matchesTargetCaja);

      // Si ya existe sesión ABIERTA del mismo día para esta caja, retornarla idempotentemente
      const abiertaMismoDia =
        abiertasCaja.find((s: any) => String(s.fecha || '') === targetFecha) ||
        sesionesCaja.find((s: any) => s.estado === 'ABIERTA');
      if (abiertaMismoDia) {
        return NextResponse.json({
          success: true,
          deduplicated: true,
          sesion: abiertaMismoDia,
          caja: targetCajaRow,
        });
      }

      // Manejo de sesiones huérfanas ABIERTA de fechas diferentes
      const huerfanasOtraFecha = abiertasCaja.filter(
        (s: any) => String(s.fecha || '') !== targetFecha
      );
      if (huerfanasOtraFecha.length > 0) {
        const newestOpen = huerfanasOtraFecha[0];
        const isOlderOrphan = String(newestOpen.fecha || '') < targetFecha;

        if (forzarCierrePrevio || (isOutboxReplay && isOlderOrphan)) {
          let authorizerName = String(body.autorizado_por || '').trim();
          if (forzarCierrePrevio && !fromOutboxBatchGlobal) {
            let authorizedForForceClose = false;
            const verifiedReq = await resolveVerifiedRequestSession(request);
            if (verifiedReq.session && canDirectForceCloseOrphanShift(verifiedReq.session)) {
              authorizedForForceClose = true;
              authorizerName = verifiedReq.session.name || verifiedReq.session.username;
            }
            if (!authorizedForForceClose && rawUser && (cashierPass || rawPass)) {
              const candPass = cashierPass || rawPass;
              const { data: authRows } = await supabase
                .from('libro_caja_usuarios')
                .select('username, nombre_cajero, rol, rol_sistema, pos_pin, password_pin, password_sistema, activo')
                .ilike('username', rawUser)
                .eq('activo', true)
                .limit(1);
              const authUser = authRows?.[0];
              if (authUser) {
                const validPin = String(authUser.pos_pin || authUser.password_pin || '').trim();
                const validSys = String(authUser.password_sistema || '').trim();
                if (candPass === validPin || candPass === validSys) {
                  const candRole = normalizeSystemRole(authUser.rol_sistema || authUser.rol, authUser.username);
                  if (canDirectForceCloseOrphanShift({ username: authUser.username, role: candRole })) {
                    authorizedForForceClose = true;
                    authorizerName = String(authUser.nombre_cajero || authUser.username).trim();
                  }
                }
              } else {
                const adminCred = validateAdminCredentials(rawUser, candPass);
                if (adminCred) {
                  authorizedForForceClose = true;
                  authorizerName = adminCred.name;
                }
              }
            }
            const supPin = String(body.supervisor_pin || '').trim();
            if (!authorizedForForceClose && supPin) {
              const pinRes = await verifySupervisorPin(supPin);
              if (pinRes.ok) {
                authorizedForForceClose = true;
                authorizerName = pinRes.supervisorName;
              }
            }
            if (!authorizedForForceClose) {
              return NextResponse.json(
                {
                  success: false,
                  code: 'FORBIDDEN_FORCE_CLOSE_PREVIOUS_SHIFT',
                  error:
                    'Solo un Administrador o Supervisor con PIN válido puede forzar el cierre de un turno anterior.',
                },
                { status: 403 }
              );
            }
          }
          if (!authorizerName) {
            authorizerName = reqSession?.name || reqSession?.username || String(body.cajero_nombre || 'SYNC_OUTBOX');
          }

          for (const h of huerfanasOtraFecha) {
            const tag = `[CIERRE FORZADO ADMIN: TURNO PREVIO ${h.fecha} AUTORIZADO POR ${authorizerName}]`;
            const prevObs = String(h.observaciones || '').trim();
            const nextObs = prevObs.includes(tag)
              ? prevObs
              : `${prevObs}${prevObs ? ' ' : ''}${tag}`;
            const nowCloseIso = new Date().toISOString();
            const patch: Record<string, unknown> = {
              estado: 'CERRADA',
              hora_cierre: h.hora_cierre || nowCloseIso,
              observaciones: nextObs,
            };
            if ('observaciones_cierre' in h) {
              const prevObsCierre = String(h.observaciones_cierre || '').trim();
              patch.observaciones_cierre = prevObsCierre.includes(tag)
                ? prevObsCierre
                : `${prevObsCierre}${prevObsCierre ? ' ' : ''}${tag}`;
            }
            await supabase.from('libro_caja_sesiones').update(patch).eq('id', h.id);

            await supabase.from('pos_auditoria_eventos').insert({
              fecha: targetFecha,
              caja_id: targetCajaRow?.id || h.caja_id || null,
              caja_nombre: effectiveCajaNombre,
              sesion_caja_id: h.id,
              usuario_cajero: authorizerName,
              tipo_alerta: 'CIERRE_FORZADO_TURNO_PREVIO',
              nivel_riesgo: 'ALTO',
              estado_revision: 'PENDIENTE_REVISION_ADMIN',
              detalle: tag,
              metadata: {
                turno_cerrado_id: h.id,
                turno_cerrado_fecha: h.fecha,
                turno_cerrado_numero: h.numero_turno || 1,
                cajero_original: h.cajero_nombre || h.usuario_username || null,
                autorizado_por: authorizerName,
                via_outbox: fromOutboxBatchGlobal,
              },
            });
          }
        } else if (isOutboxReplay && !isOlderOrphan) {
          // Si llega un replay antiguo cuando ya existe un turno posterior abierto, reconciliar sin atascar outbox
          return NextResponse.json({
            success: true,
            deduplicated: true,
            reconciledToCurrentOpen: true,
            sesion: newestOpen,
            caja: targetCajaRow,
          });
        } else {
          const orphanInfo = extractOrphanOpenShiftInfo({
            ...newestOpen,
            caja_nombre: newestOpen?.caja_nombre || effectiveCajaNombre,
          });
          const conflictMsg = orphanInfo
            ? formatOrphanShiftConflictMessage(orphanInfo)
            : `La caja "${effectiveCajaNombre}" tiene un turno abierto sin cerrar de la fecha ${newestOpen.fecha} (Turno #${newestOpen.numero_turno || 1}). Retómalo para hacer Corte Z o solicita cierre administrativo autorizado.`;
          return NextResponse.json(
            {
              success: false,
              code: 'ORPHAN_OPEN_SHIFT_PREVIOUS_DATE',
              orphan_sesion: newestOpen,
              error: conflictMsg,
            },
            { status: 409 }
          );
        }
      }

      const ultimaCaja = sesionesCaja[0];
      if (ultimaCaja?.estado === 'CERRADA_TOTAL') {
        return NextResponse.json(
          {
            success: false,
            error:
              'Esta caja ya realizó su Cierre Total del Día (Corte Z) hoy. Para abrir un nuevo turno hoy, un Administrador debe autorizar "Reabrir (Admin)" en Libro de Caja.',
          },
          { status: 403 }
        );
      }

      let resolvedCajeroNombre = effectiveCajaNombre;
      let resolvedUsername = effectiveCajaNombre.toLowerCase().replace(/\s+/g, '_');
      let resolvedRole = normalizeSystemRole('OPERATIVO_POS', resolvedUsername);
      let resolvedCargo = 'Servicio';
      let resolvedPermissions: CargoPermissions | undefined;
      let authToken: string | undefined;

      const effectiveCashierPass =
        cashierPass || (isAlreadyBoundToThisDevice || Boolean(reqSession) ? '' : rawPass);

      if (rawUser && effectiveCashierPass) {
        const [{ data: dbCandidates }, { data: cargosData }] = await Promise.all([
          supabase
            .from('libro_caja_usuarios')
            .select('*')
            .ilike('username', rawUser)
            .eq('activo', true)
            .limit(1),
          supabase.from('pos_cargos').select('*'),
        ]);

        const cajaUser = dbCandidates?.[0];
        if (cajaUser) {
          const validPin = String(cajaUser.pos_pin || cajaUser.password_pin || '').trim();
          const validSys = String(cajaUser.password_sistema || '').trim();
          if (effectiveCashierPass !== validPin && effectiveCashierPass !== validSys) {
            return NextResponse.json(
              { success: false, error: 'Contraseña del cajero incorrecta.' },
              { status: 401 }
            );
          }
          const cargoName = String(cajaUser.cargo_area || 'Servicio').trim();
          const cargoRec = (cargosData || []).find(
            (c: any) => String(c.nombre || '').trim().toLowerCase() === cargoName.toLowerCase()
          ) as Partial<CargoPermissions> | undefined;
          const perms = resolveEffectivePermissions({
            username: cajaUser.username,
            role: cajaUser.rol_sistema,
            cargoArea: cargoName,
            cargoRecord: cargoRec,
            override: (cajaUser.permisos_override as Partial<CargoPermissions> | null) || null,
          });
          if (!perms.acceso_pos_caja && !perms.acceso_admin_total) {
            return NextResponse.json(
              { success: false, error: 'Este usuario no tiene permisos de Cajero para abrir turno en caja.' },
              { status: 403 }
            );
          }
          resolvedCajeroNombre = cajaUser.nombre_cajero || cajaUser.username;
          resolvedUsername = String(cajaUser.username).trim().toLowerCase();
          resolvedRole = normalizeSystemRole(cajaUser.rol_sistema || cajaUser.rol, resolvedUsername);
          resolvedCargo = cargoName;
          resolvedPermissions = perms;
        } else {
          const adminValid = validateAdminCredentials(rawUser, effectiveCashierPass);
          if (!adminValid) {
            return NextResponse.json(
              { success: false, error: 'Usuario o contraseña del cajero incorrectos.' },
              { status: 401 }
            );
          }
          resolvedCajeroNombre = adminValid.name;
          resolvedUsername = adminValid.username.toLowerCase();
          resolvedRole = 'ADMIN';
          resolvedCargo = 'Administración';
          resolvedPermissions = resolveEffectivePermissions({
            username: resolvedUsername,
            role: 'ADMIN',
            cargoArea: 'Administración',
          });
        }

        authToken = await signAuthToken({
          username: resolvedUsername,
          name: resolvedCajeroNombre,
          role: resolvedRole,
          cargo: resolvedCargo,
          permissions: resolvedPermissions,
        });
      } else if (isAlreadyBoundToThisDevice && (rawUser || String(body.cajero_nombre || '').trim())) {
        // Modo drenaje outbox respaldado por device_id vinculado a la caja + usuario válido en libro_caja_usuarios
        const lookupUsername = rawUser || '';
        const lookupNombre = String(body.cajero_nombre || '').trim();
        let dbUser: any = null;
        if (lookupUsername) {
          const { data: byUser } = await supabase
            .from('libro_caja_usuarios')
            .select('*')
            .ilike('username', lookupUsername)
            .eq('activo', true)
            .limit(1);
          dbUser = byUser?.[0] || null;
        }
        if (!dbUser && lookupNombre) {
          const { data: byName } = await supabase
            .from('libro_caja_usuarios')
            .select('*')
            .ilike('nombre_cajero', lookupNombre)
            .eq('activo', true)
            .limit(1);
          dbUser = byName?.[0] || null;
        }
        if (!dbUser) {
          return NextResponse.json(
            { success: false, error: 'Usuario del turno offline no encontrado o inactivo.' },
            { status: 403 }
          );
        }
        const cargoName = String(dbUser.cargo_area || 'Servicio').trim();
        const { data: cargosData } = await supabase.from('pos_cargos').select('*');
        const cargoRec = (cargosData || []).find(
          (c: any) => String(c.nombre || '').trim().toLowerCase() === cargoName.toLowerCase()
        ) as Partial<CargoPermissions> | undefined;
        const perms = resolveEffectivePermissions({
          username: dbUser.username,
          role: dbUser.rol_sistema,
          cargoArea: cargoName,
          cargoRecord: cargoRec,
          override: (dbUser.permisos_override as Partial<CargoPermissions> | null) || null,
        });
        resolvedCajeroNombre = dbUser.nombre_cajero || dbUser.username;
        resolvedUsername = String(dbUser.username).trim().toLowerCase();
        resolvedRole = normalizeSystemRole(dbUser.rol_sistema || dbUser.rol, resolvedUsername);
        resolvedCargo = cargoName;
        resolvedPermissions = perms;
      } else if (targetCajaRow && reqSession) {
        const sessionPerms = resolveEffectivePermissions({
          username: reqSession.username,
          role: reqRole,
          cargoArea: reqSession.cargo,
          cargoRecord: reqSession.permissions,
        });
        if (!sessionPerms.acceso_pos_caja && !sessionPerms.acceso_admin_total) {
          return NextResponse.json(
            { success: false, error: 'Tu cargo no tiene permiso para abrir turno en Caja POS.' },
            { status: 403 }
          );
        }
        resolvedCajeroNombre = reqSession.name || effectiveCajaNombre;
        resolvedUsername = reqSession.username || resolvedUsername;
        resolvedRole = reqRole ?? normalizeSystemRole(reqSession.role, reqSession.username);
        resolvedCargo = reqSession.cargo || resolvedCargo;
        resolvedPermissions = sessionPerms;
      } else {
        return NextResponse.json(
          { success: false, error: 'Ingresa usuario y contraseña del cajero para abrir el turno.' },
          { status: 400 }
        );
      }

      if (targetCajaRow && deviceId && (!targetCajaRow.device_id || targetCajaRow.device_id === deviceId)) {
        await supabase
          .from('pos_cajas')
          .update({
            device_id: deviceId,
            ip_local: ipLocal || targetCajaRow.ip_local || '',
            ultima_conexion_at: new Date().toISOString(),
          })
          .eq('id', targetCajaRow.id);
      }

      const nextTurno =
        sesionesCaja.reduce(
          (maxTurno: number, s: any) => Math.max(maxTurno, Number(s?.numero_turno || 0)),
          0
        ) + 1;
      const sanitizedHoraApertura = sanitizeColombiaTimeToIso(body.hora_apertura, targetFecha);
      resolvedUsername = resolveSessionUsernameCascade({
        payloadUsername: resolvedUsername,
        authSessionUsername: reqSession?.username,
        authSessionName: reqSession?.name,
        cajeroNombre: resolvedCajeroNombre,
        cajaNombre: effectiveCajaNombre,
      });

      const insertSesionPayload: Record<string, unknown> = {
        fecha: targetFecha,
        caja_id: targetCajaRow?.id || null,
        caja_nombre: effectiveCajaNombre,
        cajero_nombre: resolvedCajeroNombre.toUpperCase(),
        usuario_username: resolvedUsername,
        efectivo_inicial: efectivoInicial,
        estado: 'ABIERTA',
        numero_turno: nextTurno,
        hora_apertura: sanitizedHoraApertura,
      };
      if (isValidUuidV4) {
        insertSesionPayload.id = rawSesionId;
      }

      let { data: sesion, error } = await supabase
        .from('libro_caja_sesiones')
        .insert(insertSesionPayload)
        .select('*')
        .single();

      if (error) {
        const errCode = String((error as any)?.code || '');
        const errMsg = String((error as any)?.message || '');
        if (
          errCode === '23505' ||
          errMsg.includes('idx_libro_caja_sesiones_unica_abierta') ||
          errMsg.toLowerCase().includes('duplicate key')
        ) {
          const { data: openAfterConflict } = await supabase
            .from('libro_caja_sesiones')
            .select('*')
            .eq('estado', 'ABIERTA');
          const reconciledSesion = (openAfterConflict || []).find(matchesTargetCaja) || null;
          if (reconciledSesion) {
            sesion = reconciledSesion;
            error = null;
          }
        }
      }

      if (error) throw error;
      await recalcularHojaDiaria(targetFecha, 'CAJA_MENOR').catch(() => {});

      const resp = NextResponse.json({
        success: true,
        sesion,
        caja: targetCajaRow,
        ...(authToken
          ? {
              authToken,
              authUser: {
                username: resolvedUsername,
                name: resolvedCajeroNombre,
                role: resolvedRole,
              },
            }
          : {}),
      });
      if (authToken) {
        resp.cookies.set(AUTH_COOKIE_NAME, authToken, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60 * 24 * 30,
        });
      }
      return resp;
    }

    // 2. Abrir o agregar ítems a una orden (RPC ACID con secuencia lock-free)
    if (action === 'ABRIR_O_AGREGAR_ORDEN') {
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(body.orden_id);
      if (finalizedAck) return finalizedAck;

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
          cajero_nombre: cajeroNombre,
        },
      });
      if (rpcErr) {
        const msg = String(rpcErr.message || '');
        if (fromOutboxBatchGlobal && body.orden_id && /cerrada|facturada|anulada|devuelta/i.test(msg)) {
          return NextResponse.json({
            success: true,
            idempotent: true,
            alreadySynced: true,
            orden_id: String(body.orden_id),
          });
        }
        if (/uuid|not found|no existe|cerrada|facturada|anulada|devuelta/i.test(msg)) {
          return NextResponse.json({ success: false, error: msg }, { status: 422 });
        }
        throw rpcErr;
      }
      if (String(body.canal_venta || '').toUpperCase() === 'DOMICILIO' && String(body.cliente_telefono || '').trim()) {
        try {
          await supabase.rpc('rpc_upsert_cliente_domicilio', {
            p_telefono: String(body.cliente_telefono || '').trim(),
            p_nombre: String(body.cliente_nombre || '').trim(),
            p_direccion: String(body.cliente_direccion || '').trim(),
            p_incrementar_pedido: !body.orden_id,
          });
        } catch {}
      }

      return NextResponse.json({
        success: true,
        orden: rpcRes?.orden || null,
        items: Array.isArray(rpcRes?.items) ? rpcRes.items : [],
      });
    }

    // 3. Enviar Comanda a Cocina (RPC 1-roundtrip con fallback automático)
    if (action === 'ENVIAR_COMANDA') {
      const { orden_id, nota_comanda_general = '' } = body;
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(orden_id);
      if (finalizedAck) return finalizedAck;
      const notaExtra = String(nota_comanda_general || '').trim();
      const { data: rpcCom, error: rpcComErr } = await supabase.rpc('rpc_pos_enviar_comanda', {
        p_orden_id: orden_id,
        p_nota_general: notaExtra,
      });
      if (!rpcComErr && rpcCom && typeof rpcCom === 'object') {
        const comandados = Array.isArray((rpcCom as any).comandados) ? (rpcCom as any).comandados : [];
        const porEstacion: Record<string, any[]> = comandados.length > 0 ? { COCINA: comandados } : {};
        void syncCrmOrderLifecycle(
          orden_id,
          {
            estado_operativo: 'COMANDADO_COCINA',
            comandado_at: new Date().toISOString(),
          },
          `Pedido comandado a cocina desde ${cajaNombre} por ${cajeroNombre}.`,
          cajeroNombre
        );
        return NextResponse.json({
          success: true,
          comandados,
          porEstacion,
          orden: (rpcCom as any).orden || null,
          items: (rpcCom as any).items || [],
        });
      }

      const nowIso = new Date().toISOString();
      const { data: pendientes } = await supabase
        .from('pos_orden_items')
        .select('*')
        .eq('orden_id', orden_id)
        .eq('estado_comanda', 'PENDIENTE');

      if (pendientes && pendientes.length > 0) {
        if (notaExtra) {
          for (const p of pendientes) {
            const notaUnida = p.notas_comanda ? `${p.notas_comanda} · ${notaExtra}` : notaExtra;
            await supabase
              .from('pos_orden_items')
              .update({
                estado_comanda: 'COMANDADO',
                estado_kds: 'NUEVO',
                comandado_at: nowIso,
                notas_comanda: notaUnida,
              })
              .eq('id', p.id);
            p.notas_comanda = notaUnida;
          }
        } else {
          const ids = pendientes.map((p: any) => p.id);
          await supabase
            .from('pos_orden_items')
            .update({
              estado_comanda: 'COMANDADO',
              estado_kds: 'NUEVO',
              comandado_at: nowIso,
            })
            .in('id', ids);
        }
      }

      const ordUpdate: Record<string, unknown> = {
        estado_cocina: 'NUEVO',
        cocina_updated_at: nowIso,
        updated_at: nowIso,
      };
      if (notaExtra) {
        const { data: ordCur } = await supabase
          .from('pos_ordenes')
          .select('observaciones')
          .eq('id', orden_id)
          .maybeSingle();
        ordUpdate.observaciones = ordCur?.observaciones
          ? `${ordCur.observaciones} · COCINA: ${notaExtra}`
          : `COCINA: ${notaExtra}`;
      }

      await supabase
        .from('pos_ordenes')
        .update(ordUpdate)
        .eq('id', orden_id);

      // Si es domicilio y estaba RECIBIDO, pasarlo a EN_COCINA
      await supabase
        .from('pos_ordenes')
        .update({ estado_domicilio: 'EN_COCINA', updated_at: nowIso })
        .eq('id', orden_id)
        .eq('canal_venta', 'DOMICILIO')
        .eq('estado_domicilio', 'RECIBIDO');

      // Comanda única consolidada por defecto (sin dividir bebidas vs platos salvo configuración futura)
      const porEstacion: Record<string, any[]> =
        pendientes && pendientes.length > 0 ? { COCINA: pendientes } : {};

      const recalc = await recalcularTotalesOrden(orden_id);
      void syncCrmOrderLifecycle(
        orden_id,
        {
          estado_operativo: 'COMANDADO_COCINA',
          comandado_at: new Date().toISOString(),
        },
        `Pedido comandado a cocina desde ${cajaNombre} por ${cajeroNombre}.`,
        cajeroNombre
      );
      return NextResponse.json({
        success: true,
        comandados: pendientes || [],
        porEstacion,
        ...recalc,
      });
    }

    // 4. Imprimir Precuenta (con detección antifraude de reimpresión excesiva)
    if (action === 'IMPRIMIR_PRECUENTA') {
      const { orden_id } = body;
      const { data: ord } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', orden_id)
        .single();

      if (!ord) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      if (fromOutboxBatchGlobal && isFinalizedOrderState(ord.estado)) {
        return NextResponse.json({
          success: true,
          idempotent: true,
          alreadySynced: true,
          orden_id: ord.id,
        });
      }

      const nextVeces = Number(ord.precuenta_impresa_veces || 0) + 1;
      await supabase
        .from('pos_ordenes')
        .update({
          estado: 'PRECUENTA',
          precuenta_impresa_veces: nextVeces,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id);

      if (ord.mesa_numero) {
        await supabase
          .from('pos_mesas')
          .update({
            estado: 'PRECUENTA_IMPRESA',
            precuenta_impresa_count: nextVeces,
            updated_at: new Date().toISOString(),
          })
          .or(`orden_activa_id.eq.${orden_id},numero.eq.${ord.mesa_numero}`);
      }

      if (nextVeces >= 3) {
        await supabase.from('pos_auditoria_eventos').insert({
          fecha: todayStr,
          caja_nombre: cajaNombre,
          usuario_cajero: cajeroNombre,
          tipo_alerta: 'REIMPRESION_EXCESIVA_PRECUENTA',
          nivel_riesgo: 'ALTO',
          orden_consecutivo: ord.consecutivo,
          mesa_numero: ord.mesa_numero,
          valor_afectado: Number(ord.gran_total || 0),
          descripcion: `Se imprimió la pre-cuenta ${nextVeces} veces para la orden ${ord.consecutivo}.`,
        });
      }

      const recalc = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, ...recalc });
    }

    // 5. Anular Ítem (Motor Antifraude + Clave Administrativa si ya fue comandado + Reflejo KDS)
    if (action === 'ANULAR_ITEM_ORDEN') {
      const { item_id, orden_id, motivo = 'Sin motivo especificado', supervisor_pin } = body;
      const [{ data: item }, { data: ord }] = await Promise.all([
        supabase.from('pos_orden_items').select('*').eq('id', item_id).single(),
        supabase.from('pos_ordenes').select('*').eq('id', orden_id).single(),
      ]);

      if (!item || !ord) {
        if (fromOutboxBatchGlobal && ord && isFinalizedOrderState(ord.estado)) {
          return NextResponse.json({
            success: true,
            idempotent: true,
            alreadySynced: true,
            orden_id: ord.id,
          });
        }
        return NextResponse.json({ success: false, error: 'Ítem u orden no encontrada' }, { status: 404 });
      }
      if (
        fromOutboxBatchGlobal &&
        (isFinalizedOrderState(ord.estado) ||
          String(item.estado_comanda || '').trim().toUpperCase() === 'ANULADO')
      ) {
        return NextResponse.json({
          success: true,
          idempotent: true,
          alreadySynced: true,
          orden_id: ord.id,
        });
      }

      const wasCommanded = item.estado_comanda !== 'PENDIENTE' || Boolean(item.comandado_at);
      let authorizedBy: string | null = null;
      let estadoRevisionEvento = 'NO_REQUIERE';
      const modoAutorizacionReq = String(body.modo_autorizacion || '').trim().toUpperCase();
      const motivoCodigoReq = String(body.motivo_codigo || '').trim().toUpperCase();
      const validMotivos = new Set([
        'ERROR_DIGITACION',
        'CLIENTE_DESISTIO',
        'DEVUELTO_COCINA',
        'COMANDA_DUPLICADA',
        'OTRO',
      ]);
      if (wasCommanded) {
        if (isComanderoReq) {
          return NextResponse.json(
            {
              success: false,
              code: 'COMANDERO_FORBIDDEN',
              error: 'Las comanderas no pueden anular ítems ya comandados.',
            },
            { status: 403 }
          );
        }

        const { data: empPol } = await supabase
          .from('empresa_config')
          .select('politica_anulacion_comandados, permitir_anulacion_auditoria_secundaria')
          .eq('id', 1)
          .maybeSingle();
        const serverPolicy =
          String(empPol?.politica_anulacion_comandados || '').trim().toUpperCase() === 'ESTRICTO_PIN'
            ? 'ESTRICTO_PIN'
            : 'CAJA_CON_AUDITORIA';
        const allowSecundaria = empPol?.permitir_anulacion_auditoria_secundaria === true;

        let effectiveRol = String(body.rol_terminal || '').trim().toUpperCase();
        if (!effectiveRol && body.caja_id) {
          const { data: cajaPol } = await supabase
            .from('pos_cajas')
            .select('es_principal, tipo_terminal')
            .eq('id', body.caja_id)
            .maybeSingle();
          if (cajaPol?.tipo_terminal === 'COMANDERO_SALON') {
            effectiveRol = 'COMANDERO';
          } else {
            effectiveRol = cajaPol?.es_principal ? 'PRINCIPAL' : 'SECUNDARIA';
          }
        }
        if (!effectiveRol) effectiveRol = 'PRINCIPAL';

        const motivoValido =
          validMotivos.has(motivoCodigoReq) &&
          (motivoCodigoReq !== 'OTRO' || Boolean(String(motivo || '').trim()));
        const canAuditWithoutPin =
          !isComanderoReq &&
          serverPolicy === 'CAJA_CON_AUDITORIA' &&
          (effectiveRol === 'PRINCIPAL' || (effectiveRol === 'SECUNDARIA' && allowSecundaria)) &&
          modoAutorizacionReq === 'CAJA_CON_AUDITORIA' &&
          motivoValido;

        if (canAuditWithoutPin) {
          authorizedBy = `${cajeroNombre} (Auditoría Caja)`;
          estadoRevisionEvento = 'PENDIENTE_REVISION_ADMIN';
        } else {
          if (!supervisor_pin || !String(supervisor_pin).trim()) {
            return NextResponse.json(
              {
                success: false,
                code: 'SUPERVISOR_REQUIRED',
                error: 'Este producto ya fue comandado. Requiere contraseña de un usuario Administrativo.',
              },
              { status: 403 }
            );
          }
          const supCheck = await verifySupervisorPin(String(supervisor_pin));
          if (!supCheck.ok) {
            return NextResponse.json(
              { success: false, code: 'SUPERVISOR_REQUIRED', error: 'Clave administrativa incorrecta.' },
              { status: 403 }
            );
          }
          authorizedBy = supCheck.supervisorName || cajeroNombre;
        }
      }

      const nowIso = new Date().toISOString();
      await supabase
        .from('pos_orden_items')
        .update({
          estado_comanda: 'ANULADO',
          estado_kds: wasCommanded ? 'CANCELADO' : 'PENDIENTE',
          anulado_por: cajeroNombre,
          motivo_anulacion: motivo,
          autorizado_anulacion_por: authorizedBy,
        })
        .eq('id', item_id);

      if (wasCommanded) {
        await supabase
          .from('pos_ordenes')
          .update({ cocina_updated_at: nowIso, updated_at: nowIso })
          .eq('id', orden_id);
      }

      // Si ya se había comandado o ya se había impreso precuenta -> Alerta Antifraude + Merma automática
      if (wasCommanded) {
        await registrarMermaPorCancelacionComandada(supabase, {
          fecha: todayStr,
          ordenConsecutivo: ord.consecutivo || String(orden_id).slice(0, 8),
          itemsComandados: [
            {
              producto_id: item.producto_id,
              nombre_producto: item.nombre_producto,
              categoria: item.categoria,
              unidad: item.unidad,
              cantidad: Number(item.cantidad || 1),
              precio_unitario: Number(item.precio_unitario || 0),
            },
          ],
          motivo,
          usuario: authorizedBy || cajeroNombre,
        });
      }

      if (wasCommanded || Number(ord.precuenta_impresa_veces || 0) > 0) {
        const isPostPrecuenta = Number(ord.precuenta_impresa_veces || 0) > 0;
        await supabase.from('pos_auditoria_eventos').insert({
          fecha: todayStr,
          caja_nombre: cajaNombre,
          usuario_cajero: cajeroNombre,
          tipo_alerta: isPostPrecuenta ? 'ITEM_BORRADO_POST_PRECUENTA' : 'ITEM_BORRADO_POST_COMANDA',
          nivel_riesgo: isPostPrecuenta ? 'CRITICO' : 'ALTO',
          orden_consecutivo: ord.consecutivo,
          mesa_numero: ord.mesa_numero,
          valor_afectado: Number(item.subtotal || 0),
          estado_revision: estadoRevisionEvento,
          descripcion: `${cajeroNombre} anuló "${item.nombre_producto}" ($${Number(item.subtotal || 0).toLocaleString('es-CO')}) ${isPostPrecuenta ? 'DESPUÉS de imprimir pre-cuenta' : 'después de comandar a cocina'}. Autorizó: ${authorizedBy || cajeroNombre}. Motivo: ${motivoCodigoReq ? `[${motivoCodigoReq}] ` : ''}${motivo}`,
        });
      }

      const recalc = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, wasCommanded, authorizedBy, ...recalc });
    }

    // 6. Actualizar estado de domicilio
    if (action === 'ACTUALIZAR_ESTADO_DOMICILIO') {
      const { orden_id, estado_domicilio, domiciliario_nombre } = body;
      const cleanOrdenId = String(orden_id || '').trim();
      const nextEstadoDom = String(estado_domicilio || '').trim().toUpperCase();
      if (!cleanOrdenId || !nextEstadoDom) {
        return NextResponse.json(
          { success: false, error: 'orden_id y estado_domicilio son requeridos.' },
          { status: 400 }
        );
      }
      const { data, error } = await supabase
        .from('pos_ordenes')
        .update({
          estado_domicilio: nextEstadoDom,
          ...(domiciliario_nombre ? { domiciliario_nombre } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', cleanOrdenId)
        .select('*')
        .single();
      if (error) throw error;
      if (
        nextEstadoDom === 'EN_PREPARACION' ||
        nextEstadoDom === 'EN_RUTA' ||
        nextEstadoDom === 'ENTREGADO'
      ) {
        const crmEstadoMap: Record<string, string> = {
          EN_PREPARACION: 'COMANDADO_COCINA',
          EN_RUTA: 'DESPACHADO',
          ENTREGADO: 'ENTREGADO',
        };
        const nowIso = new Date().toISOString();
        void syncCrmOrderLifecycle(
          cleanOrdenId,
          {
            estado_operativo: crmEstadoMap[nextEstadoDom],
            ...(nextEstadoDom === 'EN_RUTA' ? { despachado_at: nowIso } : {}),
            ...(nextEstadoDom === 'ENTREGADO' ? { entregado_at: nowIso } : {}),
          },
          `Estado de domicilio actualizado a ${nextEstadoDom} desde ${cajaNombre} por ${cajeroNombre}.`,
          cajeroNombre
        );
      }
      return NextResponse.json({ success: true, orden: data });
    }

    // 6a. WP-08: Actualizar datos de domicilio en cualquier momento y recalcular gran_total + impoconsumo 8%
    if (action === 'ACTUALIZAR_DATOS_DOMICILIO') {
      const {
        orden_id,
        cliente_nombre,
        cliente_telefono,
        cliente_direccion,
        domiciliario_nombre,
        costo_domicilio,
      } = body;
      if (!orden_id) {
        return NextResponse.json({ error: 'orden_id es obligatorio.' }, { status: 400 });
      }
      const { data: existingOrd, error: ordErr } = await supabase
        .from('pos_ordenes')
        .select('id, descuento, propina, costo_domicilio, canal_venta, estado')
        .eq('id', orden_id)
        .single();
      if (ordErr || !existingOrd) {
        return NextResponse.json({ error: 'Orden no encontrada.' }, { status: 404 });
      }
      if (fromOutboxBatchGlobal && isFinalizedOrderState(existingOrd.estado)) {
        return NextResponse.json({
          success: true,
          idempotent: true,
          alreadySynced: true,
          orden_id: existingOrd.id,
        });
      }
      const { data: itemsData } = await supabase
        .from('pos_orden_items')
        .select('subtotal, tarifa_impuesto, estado_comanda')
        .eq('orden_id', orden_id);
      const activeItems = (itemsData || []).filter((it) => it.estado_comanda !== 'ANULADO');
      const subtotalBruto = activeItems.reduce((acc, it) => acc + Math.max(0, Math.round(Number(it.subtotal || 0))), 0);
      const nextDomCost =
        costo_domicilio !== undefined && costo_domicilio !== null
          ? Math.max(0, Math.round(Number(costo_domicilio) || 0))
          : Math.max(0, Math.round(Number(existingOrd.costo_domicilio || 0)));
      const disc = calcularDiscriminacionImpoconsumo({
        items: activeItems.map((it) => ({
          subtotal: Number(it.subtotal || 0),
          tarifaImpoconsumo: Number(it.tarifa_impuesto ?? 8),
        })),
        descuento: Number(existingOrd.descuento || 0),
        costoDomicilio: nextDomCost,
        propina: Number(existingOrd.propina || 0),
      });

      const patch: Record<string, unknown> = {
        costo_domicilio: nextDomCost,
        subtotal_bruto: subtotalBruto,
        impoconsumo: disc.impoconsumo8,
        gran_total: disc.totalFinal,
        updated_at: new Date().toISOString(),
      };
      if (cliente_nombre !== undefined) patch.cliente_nombre = String(cliente_nombre || '').trim() || null;
      if (cliente_telefono !== undefined) patch.cliente_telefono = String(cliente_telefono || '').trim() || null;
      if (cliente_direccion !== undefined) patch.cliente_direccion = String(cliente_direccion || '').trim() || null;
      if (domiciliario_nombre !== undefined) patch.domiciliario_nombre = String(domiciliario_nombre || '').trim() || null;

      const { data, error } = await supabase
        .from('pos_ordenes')
        .update(patch)
        .eq('id', orden_id)
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, orden: data });
    }

    // 6a-bis. WP-08: Despachar domicilio contraentrega sin registrar pago ni abrir cajón
    if (action === 'DESPACHAR_DOMICILIO_CONTRAENTREGA') {
      const { orden_id } = body;
      if (!orden_id) {
        return NextResponse.json({ error: 'orden_id es obligatorio.' }, { status: 400 });
      }
      const { data: ordRow, error: ordErr } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', orden_id)
        .single();
      if (ordErr || !ordRow) {
        return NextResponse.json({ error: 'Orden de domicilio no encontrada.' }, { status: 404 });
      }
      if (ordRow.estado === 'FACTURADA' || ordRow.estado === 'ANULADA') {
        if (fromOutboxBatchGlobal) {
          return NextResponse.json({
            success: true,
            idempotent: true,
            alreadySynced: true,
            orden_id: ordRow.id,
          });
        }
        return NextResponse.json(
          { error: 'La orden ya está cerrada y no puede despacharse contraentrega.' },
          { status: 409 }
        );
      }
      const nom = String(ordRow.cliente_nombre || '').trim();
      const tel = String(ordRow.cliente_telefono || '').trim();
      const dir = String(ordRow.cliente_direccion || '').trim();
      if (!nom || !tel || !dir) {
        return NextResponse.json(
          {
            error: 'Faltan datos obligatorios de envío (nombre, teléfono y dirección) para despachar contraentrega.',
            code: 'MISSING_DELIVERY_DATA',
          },
          { status: 400 }
        );
      }
      const { data, error } = await supabase
        .from('pos_ordenes')
        .update({
          estado: 'PRECUENTA',
          estado_domicilio: 'EN_DOMICILIO_POR_COBRAR',
          precuenta_impresa_veces: Number(ordRow.precuenta_impresa_veces || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id)
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, orden: data });
    }

    // 6b. Registrar Pago Parcial Persistente (permite salir del modal sin perder abonos)
    if (action === 'REGISTRAR_PAGO_PARCIAL') {
      const {
        orden_id,
        metodo_pago = 'EFECTIVO',
        monto_aplicado = 0,
        monto_recibido = 0,
        cambio_devuelto = 0,
        propina_monto = 0,
        items_pagados = [],
        nota = '',
      } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'Falta orden_id' }, { status: 400 });
      }
      const idempKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim() ? body.idempotency_key.trim() : null;
      if (idempKey) {
        const { data: existingPago } = await supabase
          .from('pos_orden_pagos')
          .select('*')
          .eq('idempotency_key', idempKey)
          .maybeSingle();
        if (existingPago) {
          return NextResponse.json({ success: true, deduplicated: true, pago: existingPago });
        }
      }
      const { data: prevPagos } = await supabase
        .from('pos_orden_pagos')
        .select('numero_pago')
        .eq('orden_id', orden_id)
        .order('numero_pago', { ascending: false })
        .limit(1);
      const nextNum = prevPagos && prevPagos.length > 0 ? Number(prevPagos[0].numero_pago || 0) + 1 : 1;
      const { data: inserted, error: errIns } = await supabase
        .from('pos_orden_pagos')
        .insert({
          orden_id,
          fecha: todayStr,
          caja_nombre: cajaNombre,
          caja_id: body.caja_id || null,
          sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
          numero_pago: nextNum,
          metodo_pago,
          monto_aplicado: Number(monto_aplicado || 0),
          monto_recibido: Number(monto_recibido || monto_aplicado || 0),
          cambio_devuelto: Number(cambio_devuelto || 0),
          propina_monto: Number(propina_monto || 0),
          items_pagados: Array.isArray(items_pagados) ? items_pagados : [],
          nota: String(nota || '').trim(),
          idempotency_key: idempKey,
        })
        .select('*')
        .single();
      if (errIns) {
        if ((errIns as any)?.code === '23505' && idempKey) {
          const { data: dupPago } = await supabase.from('pos_orden_pagos').select('*').eq('idempotency_key', idempKey).maybeSingle();
          return NextResponse.json({ success: true, deduplicated: true, pago: dupPago });
        }
        throw errIns;
      }
      return NextResponse.json({ success: true, pago: inserted });
    }

    // 6c. Eliminar Pago Parcial Persistente
    if (action === 'ELIMINAR_PAGO_PARCIAL') {
      const { pago_id, orden_id } = body;
      if (!pago_id || !orden_id) {
        return NextResponse.json({ success: false, error: 'Falta pago_id u orden_id' }, { status: 400 });
      }
      const { error: errDel } = await supabase
        .from('pos_orden_pagos')
        .delete()
        .eq('id', pago_id)
        .eq('orden_id', orden_id);
      if (errDel) throw errDel;
      return NextResponse.json({ success: true });
    }


    // 7. Facturar / Cobrar Orden (RPC ACID + Idempotente + Stock Atómico + Impuestos Reales)
    if (action === 'FACTURAR_ORDEN') {
      if (body.orden_id) {
        const { data: ordCheck } = await supabase
          .from('pos_ordenes')
          .select('id, estado, caja_nombre, consecutivo, bloqueada_cobro_por, bloqueada_cobro_hasta')
          .eq('id', body.orden_id)
          .maybeSingle();
        if (ordCheck) {
          const lockStatus = evaluateCheckoutLock(ordCheck, cajaNombre);
          if (!lockStatus.ok) {
            if (fromOutboxBatchGlobal && lockStatus.code === 'ORDER_LOCKED_BY_OTHER_CAJA') {
              // Ignora el candado efímero de 90s en replays de outbox para no rechazar ventas ya cobradas en contingencia.
            } else {
              return NextResponse.json(
                {
                  success: false,
                  code: lockStatus.code,
                  error:
                    lockStatus.code === 'ALREADY_INVOICED'
                      ? `La orden ${ordCheck.consecutivo || ''} ya fue cobrada en ${ordCheck.caja_nombre || 'otra caja'}.`
                      : lockStatus.error,
                },
                { status: 409 }
              );
            }
          }
        }
      }

      const isConsumoInterno = body.metodo_pago === 'CONSUMO_INTERNO';
      const metodoPagoUp = String(body.metodo_pago || '').trim().toUpperCase();
      const pagoCredNum = Math.max(0, Number(body.pago_credito || 0));
      const pagosDetalleCred = Array.isArray(body.pagos_detalle)
        ? body.pagos_detalle.some(
            (p: any) =>
              String(p?.metodo_pago || '').trim().toUpperCase() === 'CREDITO' &&
              Number(p?.monto_aplicado || 0) > 0
          )
        : false;
      const requiresStrictCreditClient =
        !isConsumoInterno && (metodoPagoUp === 'CREDITO' || pagoCredNum > 0 || pagosDetalleCred);

      let canonicalClienteId: string | null =
        typeof body.cliente_id === 'string' && body.cliente_id.trim()
          ? body.cliente_id.trim()
          : null;
      let canonicalClienteNombre: string | undefined =
        typeof body.cliente_nombre === 'string' ? body.cliente_nombre : undefined;
      let canonicalClienteTelefono: string | undefined =
        typeof body.cliente_telefono === 'string' ? body.cliente_telefono : undefined;

      if (requiresStrictCreditClient) {
        if (fromOutboxBatchGlobal) {
          let resolvedCli: { id: string; nombre: string; telefono: string } | null = null;
          if (canonicalClienteId) {
            const { data: cliRow } = await supabase
              .from('pos_clientes')
              .select('id, nombre, telefono, activo')
              .eq('id', canonicalClienteId)
              .maybeSingle();
            if (cliRow?.id) {
              resolvedCli = {
                id: String(cliRow.id),
                nombre: String(cliRow.nombre || canonicalClienteNombre || 'Cliente Crédito Offline').trim(),
                telefono: String(cliRow.telefono || canonicalClienteTelefono || '').trim(),
              };
            }
          }
          if (!resolvedCli) {
            resolvedCli = await resolveOrCreateContingencyCreditClient(supabase, {
              clienteId: canonicalClienteId,
              nombre: canonicalClienteNombre,
              telefono: canonicalClienteTelefono,
              direccion: typeof body.cliente_direccion === 'string' ? body.cliente_direccion : null,
            });
          }
          if (resolvedCli) {
            canonicalClienteId = resolvedCli.id;
            canonicalClienteNombre = resolvedCli.nombre;
            canonicalClienteTelefono = resolvedCli.telefono;
          }
        } else {
          if (!canonicalClienteId) {
            return NextResponse.json(
              {
                success: false,
                code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
                error: 'Para facturar a crédito debes seleccionar un cliente registrado y activo.',
              },
              { status: 400 }
            );
          }
          const { data: cliRow, error: cliErr } = await supabase
            .from('pos_clientes')
            .select('id, nombre, telefono, activo')
            .eq('id', canonicalClienteId)
            .maybeSingle();

          if (cliErr || !cliRow || cliRow.activo !== true) {
            return NextResponse.json(
              {
                success: false,
                code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
                error: 'Para facturar a crédito debes seleccionar un cliente registrado y activo.',
              },
              { status: 400 }
            );
          }
          canonicalClienteId = String(cliRow.id);
          canonicalClienteNombre = String(cliRow.nombre || '').trim();
          canonicalClienteTelefono = String(cliRow.telefono || '').trim();
        }
      }

      const rpcFacturarArgs = {
        p_payload: {
          ...body,
          cliente_id: canonicalClienteId,
          ...(requiresStrictCreditClient
            ? {
                cliente_nombre: canonicalClienteNombre,
                cliente_telefono: canonicalClienteTelefono,
              }
            : {}),
          fecha: todayStr,
          periodo_id: `per-${todayStr.slice(0, 7)}`,
          caja_nombre: cajaNombre,
          cajero_nombre: cajeroNombre,
        },
        p_cliente_id: canonicalClienteId,
      };
      let { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_facturar_orden', rpcFacturarArgs);
      if (rpcErr) {
        const emptyOrderErr = isEmptyActiveItemsError(rpcErr);
        if (fromOutboxBatchGlobal && emptyOrderErr) {
          // 1. Re-consultar pos_ordenes por orden_id, idempotency_key o consecutivo_offline
          const targetOrdenId = typeof body.orden_id === 'string' && body.orden_id.trim() ? body.orden_id.trim() : null;
          const idempKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim() ? body.idempotency_key.trim() : null;
          const consecOffline =
            typeof body.consecutivo_offline === 'string' && body.consecutivo_offline.trim()
              ? body.consecutivo_offline.trim()
              : null;

          let ordRow: any = null;
          if (targetOrdenId) {
            const { data } = await supabase
              .from('pos_ordenes')
              .select('*')
              .eq('id', targetOrdenId)
              .maybeSingle();
            ordRow = data || null;
          }
          if (!ordRow && idempKey) {
            const { data } = await supabase
              .from('pos_ordenes')
              .select('*')
              .eq('idempotency_key', idempKey)
              .maybeSingle();
            ordRow = data || null;
          }
          if (!ordRow && consecOffline) {
            const { data } = await supabase
              .from('pos_ordenes')
              .select('*')
              .ilike('observaciones', `%[REF-OFFLINE: ${consecOffline}]%`)
              .limit(1)
              .maybeSingle();
            ordRow = data || null;
          }

          if (ordRow && isFinalizedOrderState(ordRow.estado)) {
            return NextResponse.json({
              success: true,
              idempotent: true,
              alreadySynced: true,
              alreadyInvoiced: true,
              orden: ordRow,
            });
          }

          // 2. Si la orden existe abierta y tiene 0 ítems activos, intentar reconstruir desde pagos_detalle[].items_pagados o body.items
          if (ordRow?.id) {
            const { data: activeItemsRows } = await supabase
              .from('pos_orden_items')
              .select('id')
              .eq('orden_id', ordRow.id)
              .neq('estado_comanda', 'ANULADO');
            const activeCount = Array.isArray(activeItemsRows) ? activeItemsRows.length : 0;

            if (activeCount === 0) {
              const rawPaidItems: any[] = [];
              if (Array.isArray(body.pagos_detalle)) {
                for (const pago of body.pagos_detalle) {
                  if (Array.isArray(pago?.items_pagados)) {
                    rawPaidItems.push(...pago.items_pagados);
                  }
                }
              }
              if (rawPaidItems.length === 0 && Array.isArray(body.items)) {
                rawPaidItems.push(...body.items);
              }

              const validPaidItems = rawPaidItems.filter((it) => {
                const qty = Number(it?.cantidad ?? it?.qty ?? 0);
                const sub = Number(it?.subtotal ?? it?.total ?? NaN);
                return Number.isFinite(qty) && qty > 0 && Number.isFinite(sub) && sub >= 0;
              });

              if (validPaidItems.length > 0) {
                const nombresToLookup = Array.from(
                  new Set(
                    validPaidItems
                      .filter((it) => !it?.producto_id || !isValidUuidV4(String(it.producto_id)))
                      .map((it) => String(it?.nombre_producto || it?.nombre || '').trim())
                      .filter(Boolean)
                  )
                );
                const prodByName = new Map<string, any>();
                if (nombresToLookup.length > 0) {
                  const { data: prodRows } = await supabase
                    .from('productos_venta')
                    .select('id, codigo, nombre, categoria, tarifa_impoconsumo')
                    .in('nombre', nombresToLookup);
                  for (const pr of prodRows || []) {
                    prodByName.set(String(pr.nombre || '').trim().toLowerCase(), pr);
                  }
                }

                const itemsToInsert: Record<string, unknown>[] = [];
                for (const it of validPaidItems) {
                  const cantidad = Math.max(0.01, Number(it?.cantidad ?? it?.qty ?? 1));
                  const subtotal = Math.max(0, Math.round(Number(it?.subtotal ?? it?.total ?? 0)));
                  const precioUnitario = Math.round(subtotal / cantidad);
                  const nombreProd = String(it?.nombre_producto || it?.nombre || 'Producto').trim();
                  const matchedProd = prodByName.get(nombreProd.toLowerCase()) || null;
                  const rawProdId = typeof it?.producto_id === 'string' ? it.producto_id.trim() : '';
                  const resolvedProdId = isValidUuidV4(rawProdId)
                    ? rawProdId
                    : matchedProd?.id || null;
                  const rawItemId = typeof (it?.item_id || it?.id) === 'string' ? String(it.item_id || it.id).trim() : '';
                  let itemIdToUse: string | null = null;
                  if (rawItemId && isValidUuidV4(rawItemId)) {
                    const { data: existingIt } = await supabase
                      .from('pos_orden_items')
                      .select('id')
                      .eq('id', rawItemId)
                      .maybeSingle();
                    if (!existingIt) itemIdToUse = rawItemId;
                  }
                  const categoria = String(it?.categoria || matchedProd?.categoria || 'PLATOS').trim();
                  const tarifa = Number(it?.tarifa_impuesto ?? matchedProd?.tarifa_impoconsumo ?? 8);
                  const impuestoValor =
                    tarifa > 0 ? Math.max(0, subtotal - Math.round(subtotal / (1 + tarifa / 100))) : 0;

                  const row: Record<string, unknown> = {
                    orden_id: ordRow.id,
                    producto_id: resolvedProdId,
                    codigo_producto: String(it?.codigo_producto || matchedProd?.codigo || '000'),
                    nombre_producto: nombreProd,
                    categoria,
                    estacion_comanda: inferEstacionComanda(categoria, nombreProd),
                    cantidad,
                    unidad: String(it?.unidad || 'Und'),
                    precio_unitario: precioUnitario,
                    subtotal,
                    tarifa_impuesto: tarifa,
                    impuesto_valor: impuestoValor,
                    notas_comanda: it?.notas_comanda ? String(it.notas_comanda) : null,
                    estado_comanda: 'COMANDADO',
                  };
                  if (itemIdToUse) row.id = itemIdToUse;
                  itemsToInsert.push(row);
                }

                if (itemsToInsert.length > 0) {
                  const { error: insErr } = await supabase
                    .from('pos_orden_items')
                    .insert(itemsToInsert);
                  if (!insErr) {
                    await recalcularTotalesOrden(String(ordRow.id));
                    const retryRes = await supabase.rpc('rpc_facturar_orden', rpcFacturarArgs);
                    if (!retryRes.error) {
                      rpcRes = retryRes.data;
                      rpcErr = null;
                    } else {
                      rpcErr = retryRes.error;
                    }
                  }
                }
              }
            }
          }

          // 3. Si no hay ítems ni en BD ni en el payload, o el reintento volvió a fallar
          if (rpcErr) {
            return NextResponse.json(
              {
                success: false,
                code: 'ORDER_EMPTY_NO_ACTIVE_ITEMS',
                error: rpcErr?.message || 'La orden no tiene artículos activos para facturar.',
              },
              { status: 422 }
            );
          }
        } else if (isPostgresBusinessValidationError(rpcErr)) {
          return NextResponse.json(
            {
              success: false,
              code: emptyOrderErr ? 'ORDER_EMPTY_NO_ACTIVE_ITEMS' : 'BUSINESS_VALIDATION_ERROR',
              error: rpcErr?.message || 'Validación de negocio rechazada.',
            },
            { status: 422 }
          );
        } else {
          throw rpcErr;
        }
      }

      if (body.orden_id) {
        const consecutivoOffline =
          typeof body.consecutivo_offline === 'string' ? body.consecutivo_offline.trim() : '';
        const refTag = consecutivoOffline ? `[REF-OFFLINE: ${consecutivoOffline}]` : '';
        const ordUpdatePayload: Record<string, unknown> = {
          bloqueada_cobro_por: null,
          bloqueada_cobro_hasta: null,
        };
        if (refTag) {
          const prevObs = String(rpcRes?.orden?.observaciones || '').trim();
          if (!prevObs.includes(refTag)) {
            const mergedObs = prevObs ? `${prevObs} ${refTag}` : refTag;
            ordUpdatePayload.observaciones = mergedObs;
            if (rpcRes?.orden) {
              rpcRes.orden.observaciones = mergedObs;
            }
          }
        }
        await supabase
          .from('pos_ordenes')
          .update(ordUpdatePayload)
          .eq('id', body.orden_id);
        if (!body.mantener_mesa_ocupada) {
          await supabase
            .from('pos_mesas')
            .update({
              estado: 'LIBRE',
              orden_activa_id: null,
              mesero_actual: null,
              abierta_at: null,
              estado_manual: null,
              motivo_estado: null,
              estado_manual_por: null,
              estado_manual_at: null,
            })
            .eq('orden_activa_id', body.orden_id);
        }
      }

      const isConsumoInternoPost = body.metodo_pago === 'CONSUMO_INTERNO';
      if (!isConsumoInternoPost && !rpcRes?.already_invoiced) {
        invalidateVentasCache();
        // Recálculo de hoja diaria en segundo plano para responder <150ms en caja
        void recalcularHojaDiaria(todayStr, 'CAJA_MENOR').catch(() => {});
      } else if (isConsumoInternoPost && !rpcRes?.already_invoiced) {
        void (async () => {
          try {
            await supabase.rpc('rpc_sync_costeo_diario', { p_fecha: todayStr });
          } catch {
            // ignore sync error
          }
        })();
      }

      if (body.orden_id) {
        const ordCob = rpcRes?.orden;
        void syncCrmOrderLifecycle(
          body.orden_id,
          {
            estado_operativo: 'COBRADO',
            cobrado_at: new Date().toISOString(),
            factura_consecutivo: ordCob?.consecutivo || null,
            metodo_pago_final: body.metodo_pago || ordCob?.metodo_pago || null,
            valor_cobrado: Number(ordCob?.gran_total || 0),
            caja_asignada_nombre: cajaNombre,
            cajero_asignado_nombre: cajeroNombre,
          },
          `Cobrado en ${cajaNombre} por ${cajeroNombre}. Factura ${ordCob?.consecutivo || ''} (${body.metodo_pago || ordCob?.metodo_pago || ''}) por $${Number(ordCob?.gran_total || 0).toLocaleString('es-CO')}.`,
          cajeroNombre
        );
      }

      return NextResponse.json({
        success: true,
        alreadyInvoiced: Boolean(rpcRes?.already_invoiced),
        orden: rpcRes?.orden || null,
        items: rpcRes?.items || [],
      });
    }

    // 7b. Facturar Subcuenta Independiente (Split-Billing 0-SQL sin liberar mesa ni duplicar KDS)
    if (action === 'FACTURAR_SUBCUENTA_ORDEN') {
      const ordenOrigenId = String(body.orden_origen_id || body.orden_id || '').trim();
      const subOrdenId = String(body.sub_orden_id || '').trim();
      const rawSelections: Array<{
        item_id?: string;
        cantidad?: number;
        new_item_id?: string;
      }> = Array.isArray(body.selections) ? body.selections : [];

      if (!ordenOrigenId) {
        return NextResponse.json(
          { success: false, error: 'orden_origen_id es requerido para facturar subcuenta.' },
          { status: 400 }
        );
      }
      if (!subOrdenId) {
        return NextResponse.json(
          { success: false, error: 'sub_orden_id es requerido para facturar subcuenta.' },
          { status: 400 }
        );
      }

      // 1. Idempotencia estricta por sub_orden_id
      const { data: existingSub } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', subOrdenId)
        .maybeSingle();
      if (existingSub && String(existingSub.estado || '').toUpperCase() === 'FACTURADA') {
        const [{ data: existingSubItems }, { data: currentParent }] = await Promise.all([
          supabase.from('pos_orden_items').select('*').eq('orden_id', subOrdenId),
          supabase.from('pos_ordenes').select('*').eq('id', ordenOrigenId).maybeSingle(),
        ]);
        return NextResponse.json({
          success: true,
          alreadyInvoiced: true,
          orden: { ...existingSub, items: existingSubItems || [] },
          orden_padre: currentParent || null,
        });
      }

      // 2. Consultar orden padre y validar candado de cobro
      const { data: parentOrd, error: parentErr } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', ordenOrigenId)
        .maybeSingle();
      if (parentErr) throw parentErr;
      if (!parentOrd) {
        return NextResponse.json(
          { success: false, error: 'Orden padre no encontrada para cobro dividido.' },
          { status: 404 }
        );
      }

      const lockStatus = evaluateCheckoutLock(parentOrd, cajaNombre);
      if (!lockStatus.ok) {
        if (fromOutboxBatchGlobal && lockStatus.code === 'ORDER_LOCKED_BY_OTHER_CAJA') {
          // Ignora el candado efímero de 90s en replays de outbox.
        } else {
          return NextResponse.json(
            {
              success: false,
              code: lockStatus.code,
              error:
                lockStatus.code === 'ALREADY_INVOICED'
                  ? `La orden ${parentOrd.consecutivo || ''} ya fue cobrada en ${parentOrd.caja_nombre || 'otra caja'}.`
                  : lockStatus.error,
            },
            { status: 409 }
          );
        }
      }

      // 3. Validación estricta de cliente a crédito (WP-F4-06)
      const isConsumoInterno = body.metodo_pago === 'CONSUMO_INTERNO';
      const metodoPagoUp = String(body.metodo_pago || '').trim().toUpperCase();
      const pagoCredNum = Math.max(0, Number(body.pago_credito || 0));
      const pagosDetalleCred = Array.isArray(body.pagos_detalle)
        ? body.pagos_detalle.some(
            (p: any) =>
              String(p?.metodo_pago || '').trim().toUpperCase() === 'CREDITO' &&
              Number(p?.monto_aplicado || 0) > 0
          )
        : false;
      const requiresStrictCreditClient =
        !isConsumoInterno && (metodoPagoUp === 'CREDITO' || pagoCredNum > 0 || pagosDetalleCred);

      let canonicalClienteId: string | null =
        typeof body.cliente_id === 'string' && body.cliente_id.trim()
          ? body.cliente_id.trim()
          : null;
      let canonicalClienteNombre: string | undefined =
        typeof body.cliente_nombre === 'string' ? body.cliente_nombre : undefined;
      let canonicalClienteTelefono: string | undefined =
        typeof body.cliente_telefono === 'string' ? body.cliente_telefono : undefined;

      if (requiresStrictCreditClient) {
        if (fromOutboxBatchGlobal) {
          let resolvedCli: { id: string; nombre: string; telefono: string } | null = null;
          if (canonicalClienteId) {
            const { data: cliRow } = await supabase
              .from('pos_clientes')
              .select('id, nombre, telefono, activo')
              .eq('id', canonicalClienteId)
              .maybeSingle();
            if (cliRow?.id) {
              resolvedCli = {
                id: String(cliRow.id),
                nombre: String(cliRow.nombre || canonicalClienteNombre || 'Cliente Crédito Offline').trim(),
                telefono: String(cliRow.telefono || canonicalClienteTelefono || '').trim(),
              };
            }
          }
          if (!resolvedCli) {
            resolvedCli = await resolveOrCreateContingencyCreditClient(supabase, {
              clienteId: canonicalClienteId,
              nombre: canonicalClienteNombre,
              telefono: canonicalClienteTelefono,
              direccion: typeof body.cliente_direccion === 'string' ? body.cliente_direccion : null,
            });
          }
          if (resolvedCli) {
            canonicalClienteId = resolvedCli.id;
            canonicalClienteNombre = resolvedCli.nombre;
            canonicalClienteTelefono = resolvedCli.telefono;
          }
        } else {
          if (!canonicalClienteId) {
            return NextResponse.json(
              {
                success: false,
                code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
                error: 'Para facturar a crédito debes seleccionar un cliente registrado y activo.',
              },
              { status: 400 }
            );
          }
          const { data: cliRow, error: cliErr } = await supabase
            .from('pos_clientes')
            .select('id, nombre, telefono, activo')
            .eq('id', canonicalClienteId)
            .maybeSingle();

          if (cliErr || !cliRow || cliRow.activo !== true) {
            return NextResponse.json(
              {
                success: false,
                code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
                error: 'Para facturar a crédito debes seleccionar un cliente registrado y activo.',
              },
              { status: 400 }
            );
          }
          canonicalClienteId = String(cliRow.id);
          canonicalClienteNombre = String(cliRow.nombre || '').trim();
          canonicalClienteTelefono = String(cliRow.telefono || '').trim();
        }
      }

      // 4. Validar ítems activos del padre y detectar si cubre el 100% restante
      const { data: parentItemsRaw, error: parentItemsErr } = await supabase
        .from('pos_orden_items')
        .select('*')
        .eq('orden_id', ordenOrigenId)
        .neq('estado_comanda', 'ANULADO');
      if (parentItemsErr) throw parentItemsErr;

      const parentActiveItems = (parentItemsRaw || []) as Array<Record<string, any>>;
      if (parentActiveItems.length === 0) {
        return NextResponse.json(
          {
            success: false,
            code: 'ORDER_EMPTY_NO_ACTIVE_ITEMS',
            error: 'La orden padre no tiene artículos activos para dividir.',
          },
          { status: 422 }
        );
      }

      const selByItemId = new Map<string, { item_id: string; cantidad: number; new_item_id?: string }>();
      for (const s of rawSelections) {
        const iid = String(s?.item_id || '').trim();
        const qty = Number(s?.cantidad || 0);
        if (!iid || !Number.isFinite(qty) || qty <= 0) continue;
        const prev = selByItemId.get(iid);
        selByItemId.set(iid, {
          item_id: iid,
          cantidad: (prev?.cantidad || 0) + qty,
          new_item_id:
            typeof s?.new_item_id === 'string' && s.new_item_id.trim()
              ? s.new_item_id.trim()
              : prev?.new_item_id,
        });
      }

      const matchedSelections: Array<{
        item: Record<string, any>;
        cantidad: number;
        new_item_id?: string;
      }> = [];
      let coversAllPending = parentActiveItems.length > 0;

      for (const it of parentActiveItems) {
        const iid = String(it.id);
        const qtyOriginal = Number(it.cantidad || 0);
        const sel = selByItemId.get(iid);
        if (!sel || sel.cantidad <= 0) {
          coversAllPending = false;
          continue;
        }
        const qtyClamped = Math.min(qtyOriginal, sel.cantidad);
        if (qtyClamped < qtyOriginal) {
          coversAllPending = false;
        }
        matchedSelections.push({
          item: it,
          cantidad: qtyClamped,
          new_item_id: sel.new_item_id,
        });
      }

      if (matchedSelections.length === 0) {
        return NextResponse.json(
          {
            success: false,
            code: 'NO_MATCHING_SPLIT_ITEMS',
            error: 'Ninguno de los ítems seleccionados está activo en la orden padre.',
          },
          { status: 422 }
        );
      }

      // Si las selecciones cubren el 100% de las unidades pendientes, redirigir limpiamente a FACTURAR_ORDEN
      if (coversAllPending) {
        const fwdHeaders = new Headers(request.headers);
        fwdHeaders.set('content-type', 'application/json');
        const fullFacturarBody: Record<string, unknown> = {
          ...body,
          action: 'FACTURAR_ORDEN',
          orden_id: ordenOrigenId,
          propina: 0,
          descuento: 0,
          cliente_id: canonicalClienteId,
          ...(requiresStrictCreditClient
            ? {
                cliente_nombre: canonicalClienteNombre,
                cliente_telefono: canonicalClienteTelefono,
              }
            : {}),
          ...(fromOutboxBatchGlobal ? { __from_outbox_batch: true } : {}),
        };
        delete fullFacturarBody.sub_orden_id;
        delete fullFacturarBody.selections;
        const fwdReq = new NextRequest(request.url, {
          method: 'POST',
          headers: fwdHeaders,
          body: JSON.stringify(fullFacturarBody),
        });
        return POST(fwdReq);
      }

      // 5. Trampa A — Crear sub-orden con mesa_numero: null para obtener consecutivo oficial sin liberar pos_mesas
      if (!existingSub) {
        const { error: createSubErr } = await supabase.rpc('rpc_abrir_o_agregar_orden', {
          p_payload: {
            orden_id: subOrdenId,
            canal_venta: parentOrd.canal_venta || 'SALON_MESA',
            mesa_numero: null,
            caja_id: body.caja_id || parentOrd.caja_id || null,
            caja_nombre: cajaNombre,
            cajero_nombre: cajeroNombre,
            sesion_caja_id: body.sesion_caja_id || parentOrd.sesion_caja_id || null,
            fecha: todayStr,
            periodo_id: `per-${todayStr.slice(0, 7)}`,
            items: [],
          },
        });
        if (createSubErr) throw createSubErr;
      }

      // 6. Mover o desdoblar cada ítem seleccionado con conservación exacta al peso
      for (const entry of matchedSelections) {
        const it = entry.item;
        const qtyOriginal = Number(it.cantidad || 0);
        const subOriginal = Math.round(Number(it.subtotal || 0));
        const tarifa = Number(it.tarifa_impuesto ?? 8);
        const k = entry.cantidad;

        if (k >= qtyOriginal || !Number.isInteger(qtyOriginal) || qtyOriginal <= 1) {
          const { error: moveErr } = await supabase
            .from('pos_orden_items')
            .update({
              orden_id: subOrdenId,
              estado_comanda: 'ENTREGADO',
            })
            .eq('id', it.id)
            .eq('orden_id', ordenOrigenId);
          if (moveErr) throw moveErr;
        } else {
          const subChild = Math.round((subOriginal * k) / qtyOriginal);
          const subRemaining = subOriginal - subChild;
          const qtyRemaining = qtyOriginal - k;
          const impChild =
            tarifa > 0 ? Math.max(0, subChild - Math.round(subChild / (1 + tarifa / 100))) : 0;
          const impRemaining =
            tarifa > 0
              ? Math.max(0, subRemaining - Math.round(subRemaining / (1 + tarifa / 100)))
              : 0;

          const { error: updParentItemErr } = await supabase
            .from('pos_orden_items')
            .update({
              cantidad: qtyRemaining,
              subtotal: subRemaining,
              impuesto_valor: impRemaining,
            })
            .eq('id', it.id)
            .eq('orden_id', ordenOrigenId);
          if (updParentItemErr) throw updParentItemErr;

          const clonedItemRow: Record<string, unknown> = {
            ...it,
            orden_id: subOrdenId,
            cantidad: k,
            subtotal: subChild,
            impuesto_valor: impChild,
            estado_comanda: 'ENTREGADO',
          };
          delete clonedItemRow.created_at;
          delete clonedItemRow.updated_at;
          if (entry.new_item_id && isValidUuidV4(entry.new_item_id)) {
            clonedItemRow.id = entry.new_item_id;
          } else {
            delete clonedItemRow.id;
          }

          const { error: insChildItemErr } = await supabase
            .from('pos_orden_items')
            .insert(clonedItemRow);
          if (insChildItemErr) throw insChildItemErr;
        }
      }

      // 7. Recalcular totales exactos del ticket padre (permanece ABIERTA/PRECUENTA)
      const parentRecalc = await recalcularTotalesOrden(ordenOrigenId);

      // 8. Facturar sub_orden_id vía rpc_facturar_orden (con mesa_numero = null -> NO libera pos_mesas)
      const subFacturarPayload: Record<string, unknown> = {
        ...body,
        orden_id: subOrdenId,
        mesa_numero: null,
        propina: 0,
        descuento: 0,
        cliente_id: canonicalClienteId,
        ...(requiresStrictCreditClient
          ? {
              cliente_nombre: canonicalClienteNombre,
              cliente_telefono: canonicalClienteTelefono,
            }
          : {}),
        fecha: todayStr,
        periodo_id: `per-${todayStr.slice(0, 7)}`,
        caja_nombre: cajaNombre,
        cajero_nombre: cajeroNombre,
      };
      delete subFacturarPayload.orden_origen_id;
      delete subFacturarPayload.sub_orden_id;
      delete subFacturarPayload.selections;

      const { data: rpcSubRes, error: rpcSubErr } = await supabase.rpc('rpc_facturar_orden', {
        p_payload: subFacturarPayload,
        p_cliente_id: canonicalClienteId,
      });
      if (rpcSubErr) throw rpcSubErr;

      // 9. Trampa B — Restaurar trazabilidad de mesa/origen y sellar estado_cocina: 'ENTREGADO' (cero fantasmas KDS)
      const consecutivoOffline =
        typeof body.consecutivo_offline === 'string' ? body.consecutivo_offline.trim() : '';
      const refTag = consecutivoOffline ? `[REF-OFFLINE: ${consecutivoOffline}]` : '';
      const notaUsuario =
        typeof body.observaciones === 'string'
          ? body.observaciones
          : typeof body.nota === 'string'
            ? body.nota
            : '';
      let obsFinal = buildSplitChildObservaciones(ordenOrigenId, notaUsuario);
      if (refTag && !obsFinal.includes(refTag)) {
        obsFinal = obsFinal ? `${obsFinal} ${refTag}` : refTag;
      }

      const subTraceUpdate: Record<string, unknown> = {
        mesa_numero: parentOrd.mesa_numero ?? null,
        mesas_unidas: parentOrd.mesas_unidas ?? null,
        estado_cocina: 'ENTREGADO',
        mesero_nombre: parentOrd.mesero_nombre ?? null,
        comandera_origen_id: parentOrd.comandera_origen_id ?? null,
        comandera_origen_nombre: parentOrd.comandera_origen_nombre ?? null,
        creado_por_usuario: parentOrd.creado_por_usuario ?? null,
        observaciones: obsFinal,
        bloqueada_cobro_por: null,
        bloqueada_cobro_hasta: null,
      };

      const { data: subOrdenFinal } = await supabase
        .from('pos_ordenes')
        .update(subTraceUpdate)
        .eq('id', subOrdenId)
        .select('*')
        .single();

      if (!isConsumoInterno && !rpcSubRes?.already_invoiced) {
        invalidateVentasCache();
        void recalcularHojaDiaria(todayStr, 'CAJA_MENOR').catch(() => {});
      }

      const subItemsOut = rpcSubRes?.items || [];
      const subOrdenOut = subOrdenFinal
        ? { ...subOrdenFinal, items: subItemsOut }
        : rpcSubRes?.orden || null;
      const parentOut = parentRecalc?.orden
        ? { ...parentRecalc.orden, items: parentRecalc.items || [] }
        : parentOrd;

      return NextResponse.json({
        success: true,
        alreadyInvoiced: Boolean(rpcSubRes?.already_invoiced),
        orden: subOrdenOut,
        orden_padre: parentOut,
      });
    }

    // 8. Cierre Parcial o Cierre Total con Arqueo Ciego estricto por sesion_caja_id (RPC)
    if (action === 'CIERRE_PARCIAL_TURNO' || action === 'CIERRE_TOTAL_CAJA') {
      const {
        sesion_id,
        efectivo_contado = 0,
        datafonos_contados = 0,
        transferencias_contadas = 0,
        observaciones = '',
      } = body;
      const isTotal = action === 'CIERRE_TOTAL_CAJA';

      let targetSesionId = sesion_id;
      if (!targetSesionId) {
        const { data: openSes } = await supabase
          .from('libro_caja_sesiones')
          .select('id')
          .eq('fecha', todayStr)
          .ilike('caja_nombre', cajaNombre)
          .eq('estado', 'ABIERTA')
          .order('hora_apertura', { ascending: false })
          .limit(1)
          .maybeSingle();
        targetSesionId = openSes?.id;
      }
      if (!targetSesionId) {
        return NextResponse.json({ success: false, error: 'No se encontró sesión de caja activa para cerrar.' }, { status: 400 });
      }

      const { data: existingSes } = await supabase
        .from('libro_caja_sesiones')
        .select('id, estado, fecha')
        .eq('id', targetSesionId)
        .maybeSingle();
      const targetSesionFecha = String(existingSes?.fecha || todayStr).trim() || todayStr;

      if (fromOutboxBatchGlobal) {
        const existingEstado = String(existingSes?.estado || '').trim().toUpperCase();
        if (existingSes?.id && (existingEstado === 'CERRADA_PARCIAL' || existingEstado === 'CERRADA_TOTAL')) {
          if (isTotal && existingEstado === 'CERRADA_PARCIAL') {
            await supabase
              .from('libro_caja_sesiones')
              .update({
                estado: 'CERRADA_TOTAL',
                tipo_cierre: 'TOTAL',
              })
              .eq('id', targetSesionId);
          }
          return NextResponse.json({
            success: true,
            idempotent: true,
            alreadyClosed: true,
          });
        }
      }

      const { data: resumenObj, error: rpcErr } = await supabase.rpc('rpc_calcular_cierre_caja', {
        p_sesion_id: targetSesionId,
        p_tipo_cierre: isTotal ? 'TOTAL' : 'PARCIAL',
        p_efectivo_contado: Number(efectivo_contado || 0),
        p_datafonos_contados: Number(datafonos_contados || 0),
        p_transferencias_contadas: Number(transferencias_contadas || 0),
        p_observaciones: String(observaciones || ''),
      });
      if (rpcErr) throw rpcErr;

      const rawResumen = (resumenObj && typeof resumenObj === 'object' ? resumenObj : {}) as Record<string, unknown>;
      const arqueo = computeChannelArqueoSummary({
        estadoSesion: isTotal ? 'CERRADA_TOTAL' : 'CERRADA_PARCIAL',
        baseInicial: Number(rawResumen.baseInicial ?? rawResumen.efectivo_inicial ?? 0),
        ventasEfectivo: Number(rawResumen.ventasEfectivo ?? 0),
        ventasDatafono: Number(rawResumen.ventasDatafono ?? 0),
        ventasTransferencia: Number(rawResumen.ventasTransf ?? rawResumen.ventasTransferencia ?? 0),
        ventasCredito: Number(rawResumen.ventasCredito ?? 0),
        abonosEfectivo: Number(rawResumen.totalAbonosEfectivo ?? rawResumen.abonosEfectivo ?? 0),
        abonosDatafono: Number(rawResumen.totalAbonosDatafono ?? rawResumen.abonosDatafono ?? 0),
        abonosTransferencia: Number(rawResumen.totalAbonosTransferencia ?? rawResumen.abonosTransferencia ?? 0),
        entradasEfectivoF7: Number(rawResumen.totalEntradasEfectivo ?? rawResumen.entradasEfectivo ?? 0),
        salidasEfectivoF8: Number(rawResumen.totalSalidasCaja ?? rawResumen.totalSalidas ?? 0),
        devolucionesEfectivo: Number(rawResumen.totalDevolucionesEfectivo ?? rawResumen.devolucionesEfectivo ?? 0),
        efectivoDeclarado: Number(efectivo_contado ?? 0),
        datafonoDeclarado: Number(datafonos_contados ?? 0),
        transferenciaDeclarada: Number(transferencias_contadas ?? 0),
      });

      const enrichedResumen = {
        ...rawResumen,
        efectivoEsperado: arqueo.efectivo.esperado,
        efectivoContado: arqueo.efectivo.declarado,
        diferenciaEfectivo: arqueo.efectivo.diferencia,
        datafonoEsperado: arqueo.datafono.esperado,
        transferenciaEsperada: arqueo.transferencia.esperado,
        datafono_esperado: arqueo.datafono.esperado,
        transferencia_esperada: arqueo.transferencia.esperado,
        diferencia_efectivo: arqueo.efectivo.diferencia,
        diferencia_datafono: arqueo.datafono.diferencia,
        diferencia_transferencia: arqueo.transferencia.diferencia,
        diferencia_total: arqueo.totalDiferencia,
        estado_cuadre: arqueo.estadoCuadreTotal,
        arqueo,
      };

      await recalcularHojaDiaria(targetSesionFecha, 'CAJA_MENOR').catch(() => {});

      return NextResponse.json({
        success: true,
        resumen: enrichedResumen,
        resumenCuadre: enrichedResumen,
      });
    }

    // 9. Registrar apertura de cajón sin venta (con consecutivo único y motivo)
    if (action === 'REGISTRAR_APERTURA_CAJON_SIN_VENTA') {
      const motivo = String(body.motivo || '').trim() || 'Apertura manual de cajón sin venta';
      const { data: consecRaw } = await supabase.rpc('rpc_siguiente_apertura_cajon');
      const consecutivo = String(consecRaw || `AC-${todayStr.replace(/-/g, '').slice(2)}-${Date.now().toString().slice(-4)}`);
      const nowIso = new Date().toISOString();
      await supabase.from('pos_auditoria_eventos').insert({
        fecha: todayStr,
        caja_nombre: cajaNombre,
        caja_id: body.caja_id || null,
        sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
        usuario_cajero: cajeroNombre,
        tipo_alerta: 'APERTURA_CAJON_SIN_VENTA',
        nivel_riesgo: 'MEDIO',
        documento_consecutivo: consecutivo,
        orden_consecutivo: consecutivo,
        valor_afectado: 0,
        descripcion: `[${consecutivo}] Apertura manual del cajón en ${cajaNombre} por ${cajeroNombre}. Motivo: ${motivo}`,
        metadata: {
          consecutivo,
          motivo,
          caja_nombre: cajaNombre,
          usuario_cajero: cajeroNombre,
          hora: nowIso,
        },
      });
      return NextResponse.json({
        success: true,
        consecutivo,
        fecha: todayStr,
        hora: formatColombiaTime(nowIso),
        cajaNombre,
        cajeroNombre,
        motivo,
      });
    }

    // 9.5 Creación rápida de insumo desde el modal F8 de Caja
    if (action === 'CREAR_INSUMO_RAPIDO_POS') {
      if (isComanderoReq) {
        return NextResponse.json(
          {
            success: false,
            code: 'COMANDERO_FORBIDDEN',
            error: "Acción 'CREAR_INSUMO_RAPIDO_POS' bloqueada: terminal Comandero no autorizada.",
          },
          { status: 403 }
        );
      }
      const nombre = String(body.nombre || '').trim();
      if (!nombre) {
        return NextResponse.json({ success: false, error: 'El nombre del insumo es obligatorio.' }, { status: 400 });
      }
      const nombreNorm = normalizeInsumoKey(nombre);
      const requestedIdRaw = String(body.id || body.insumo_id || body.temp_insumo_id || '').trim();
      const canonicalId = isValidUuidV4(requestedIdRaw) ? requestedIdRaw.toLowerCase() : null;
      const unidadMedida = String(body.unidad_medida || 'Und').trim() || 'Und';
      const categoria = String(body.categoria || 'Otros Insumos').trim() || 'Otros Insumos';
      const costoUnitario = Math.max(0, Math.round(Number(body.costo_unitario_kg || 0)));

      // 1) Idempotencia por UUID v4 del cliente
      if (canonicalId) {
        const { data: existingById } = await supabase
          .from('catalogo_insumos')
          .select(CATALOGO_INSUMOS_POS_SELECT)
          .eq('id', canonicalId)
          .maybeSingle();
        if (existingById) {
          return NextResponse.json({
            success: true,
            reconciled: true,
            deduplicated: true,
            insumo: existingById,
          });
        }
      }

      // 2) Deduplicación por nombre_normalizado (case/accent-insensitive)
      const findExistingByNormalizedName = async () => {
        if (nombreNorm) {
          const { data: byNorm } = await supabase
            .from('catalogo_insumos')
            .select(CATALOGO_INSUMOS_POS_SELECT)
            .eq('activo', true)
            .eq('nombre_normalizado', nombreNorm)
            .limit(1);
          if (byNorm && byNorm.length > 0) return byNorm[0];
        }
        const { data: byIlike } = await supabase
          .from('catalogo_insumos')
          .select(CATALOGO_INSUMOS_POS_SELECT)
          .eq('activo', true)
          .ilike('nombre', nombre)
          .limit(1);
        return byIlike && byIlike.length > 0 ? byIlike[0] : null;
      };

      const existingByName = await findExistingByNormalizedName();
      if (existingByName) {
        return NextResponse.json({
          success: true,
          reconciled: true,
          deduplicated: true,
          insumo: existingByName,
        });
      }

      const { data: catContab } = await supabase
        .from('contabilidad_categorias')
        .select('id, nombre')
        .ilike('nombre', categoria)
        .maybeSingle();

      const esPeso = ['kg', 'lb', 'gr', 'g', 'kilo', 'libra'].includes(unidadMedida.toLowerCase());
      const codigoInsert = String(body.codigo || `INS-${Date.now().toString().slice(-6)}`).trim();
      const { data: createdInsumo, error: errIns } = await supabase
        .from('catalogo_insumos')
        .insert({
          ...(canonicalId ? { id: canonicalId } : {}),
          codigo: codigoInsert,
          nombre,
          nombre_normalizado: nombreNorm || null,
          categoria: catContab?.nombre || categoria,
          categoria_contable_id: body.categoria_contable_id || catContab?.id || null,
          unidad_medida: unidadMedida,
          tipo_medida: esPeso ? 'KGS_Y_UNIDADES' : 'UNIDADES',
          es_carne: categoria.toUpperCase().includes('CARNE'),
          peso_estandar_porcion_kg: 1,
          costo_unitario_kg: costoUnitario,
          stock_minimo_kg: 1,
          activo: true,
        })
        .select(CATALOGO_INSUMOS_POS_SELECT)
        .single();

      if (errIns) {
        if ((errIns as { code?: string }).code === '23505') {
          let reconciledInsumo = canonicalId
            ? (
                await supabase
                  .from('catalogo_insumos')
                  .select(CATALOGO_INSUMOS_POS_SELECT)
                  .eq('id', canonicalId)
                  .maybeSingle()
              ).data
            : null;
          if (!reconciledInsumo) {
            reconciledInsumo = await findExistingByNormalizedName();
          }
          if (!reconciledInsumo && codigoInsert) {
            reconciledInsumo = (
              await supabase
                .from('catalogo_insumos')
                .select(CATALOGO_INSUMOS_POS_SELECT)
                .eq('codigo', codigoInsert)
                .maybeSingle()
            ).data;
          }
          if (reconciledInsumo) {
            return NextResponse.json({
              success: true,
              reconciled: true,
              insumo: reconciledInsumo,
            });
          }
        }
        throw errIns;
      }
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, insumo: createdInsumo });
    }

    // 10. Entradas (F7) y Salidas (F8) rápidas de efectivo en caja
    if (action === 'MOVIMIENTO_EFECTIVO_CAJA') {
      const { tipo, monto, concepto } = body;
      const rawItemsDetalle = Array.isArray(body.items_detalle) ? body.items_detalle : [];
      const itemsDetalle = rawItemsDetalle
        .map((it: any) => {
          const cant = Math.max(0.01, Number(it?.cantidad || 1));
          const valUnit = Math.max(0, Math.round(Number(it?.valor_unitario || 0)));
          const sub = Math.max(0, Math.round(Number(it?.subtotal ?? cant * valUnit)));
          return {
            concepto: String(it?.concepto || '').trim(),
            insumo_id: it?.insumo_id ? String(it.insumo_id).trim() : null,
            cantidad: cant,
            unidad_medida: String(it?.unidad_medida || 'Und').trim() || 'Und',
            valor_unitario: valUnit,
            subtotal: sub,
            presentacion_compra: it?.presentacion_compra
              ? String(it.presentacion_compra).trim()
              : null,
            unidades_por_presentacion:
              it?.unidades_por_presentacion !== undefined && it?.unidades_por_presentacion !== null
                ? Number(it.unidades_por_presentacion)
                : 1,
          };
        })
        .filter((it: any) => it.concepto && it.subtotal > 0);

      const sumItemsValor = itemsDetalle.reduce((acc: number, it: any) => acc + it.subtotal, 0);
      const valor = sumItemsValor > 0 ? sumItemsValor : Math.max(0, Math.round(Number(monto || 0)));
      const conceptoTexto = String(concepto || '').trim() ||
        (itemsDetalle.length > 0
          ? itemsDetalle
              .map((it: any) => `${it.cantidad} ${it.unidad_medida} ${it.concepto} ($${it.subtotal.toLocaleString('es-CO')})`)
              .join(' · ')
          : '');

      if (!valor || !conceptoTexto) {
        return NextResponse.json({ success: false, error: 'Monto y concepto son obligatorios' }, { status: 400 });
      }
      const isEntrada = tipo === 'ENTRADA';
      const periodoId = `per-${todayStr.slice(0, 7)}`;

      if (isEntrada) {
        const idempKey =
          typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
            ? body.idempotency_key.trim()
            : null;
        if (idempKey) {
          const { data: existingEntrada } = await supabase
            .from('pos_auditoria_eventos')
            .select('id, valor_afectado')
            .eq('tipo_alerta', 'ENTRADA_EFECTIVO_CAJA')
            .filter('metadata->>idempotency_key', 'eq', idempKey)
            .maybeSingle();
          if (existingEntrada) {
            return NextResponse.json({
              success: true,
              deduplicated: true,
              tipo,
              monto: Number(existingEntrada.valor_afectado || valor),
            });
          }
        }
        const { error: errEnt } = await supabase.from('pos_auditoria_eventos').insert({
          fecha: todayStr,
          caja_nombre: cajaNombre,
          caja_id: body.caja_id || null,
          sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
          usuario_cajero: cajeroNombre,
          tipo_alerta: 'ENTRADA_EFECTIVO_CAJA',
          nivel_riesgo: 'BAJO',
          valor_afectado: valor,
          descripcion: `Entrada de efectivo (+$${valor.toLocaleString('es-CO')}) en ${cajaNombre}: ${conceptoTexto} (${cajeroNombre}).`,
          ...(idempKey ? { metadata: { idempotency_key: idempKey } } : {}),
        });
        if (errEnt) throw errEnt;
        return NextResponse.json({ success: true, tipo, monto: valor });
      }

      const clasificacionRaw = String(body.clasificacion || 'Gasto Operativo').trim();
      let clasificacion = clasificacionRaw;
      const beneficiario = String(body.descripcion_beneficiario || body.beneficiario || '').trim();
      let categoria = String(body.categoria || 'Gastos Generales y Papelería').trim();
      const insumoId = body.insumo_id ? String(body.insumo_id).trim() : itemsDetalle[0]?.insumo_id || null;
      const cantidad =
        itemsDetalle.length > 1
          ? itemsDetalle.reduce((acc: number, it: any) => acc + it.cantidad, 0)
          : body.cantidad !== undefined && body.cantidad !== null
            ? Number(body.cantidad)
            : itemsDetalle[0]?.cantidad ?? null;
      const unidadMedida =
        itemsDetalle.length > 1
          ? 'Varios'
          : body.unidad_medida
            ? String(body.unidad_medida).trim()
            : itemsDetalle[0]?.unidad_medida ?? null;
      let pucDebito = '5195';
      let tipoMovContable = 'GASTO_OPERATIVO_CAJA';

      if (clasificacionRaw === 'Turno / Nómina' || clasificacionRaw === 'Préstamo / Anticipo' || clasificacionRaw === 'Préstamo / Cuenta por Cobrar') {
        if (!beneficiario) {
          return NextResponse.json(
            { success: false, error: `El nombre del beneficiario es obligatorio para ${clasificacionRaw}.` },
            { status: 400 }
          );
        }
        if (clasificacionRaw === 'Préstamo / Anticipo' || clasificacionRaw === 'Préstamo / Cuenta por Cobrar') {
          clasificacion = 'Préstamo / Cuenta por Cobrar';
          if (!body.categoria) {
            categoria = 'CxC Empleados (Créditos y Préstamos)';
          }
          if (/socio|admin/i.test(categoria)) {
            pucDebito = '1325';
            tipoMovContable = 'PRESTAMO_ADMIN_SOCIO';
          } else if (/cliente/i.test(categoria)) {
            pucDebito = '1305';
            tipoMovContable = 'CREDITO_CLIENTE';
          } else {
            pucDebito = '1365';
            tipoMovContable = 'PRESTAMO_EMPLEADO';
          }
        } else {
          const isModCocina = /cocin|parrill|bodeg|mano de obra directa/i.test(`${categoria} ${beneficiario}`);
          const isAdmin = /admin/i.test(categoria);
          if (isModCocina) {
            categoria = 'Mano de Obra Directa (Cocineras y Bodeguero)';
            pucDebito = '7205';
            tipoMovContable = 'TURNO_COCINA_MOD';
          } else if (isAdmin) {
            categoria = 'Nómina Administrativa';
            pucDebito = '5105';
            tipoMovContable = 'NOMINA_ADMIN';
          } else {
            categoria = body.categoria ? String(body.categoria).trim() : 'Nómina Operativa Restaurante';
            pucDebito = '5205';
            tipoMovContable = 'TURNO_SALON_OPERATIVO';
          }
        }
      } else if (clasificacionRaw === 'Costo / Insumo') {
        if (itemsDetalle.length === 0 && (!unidadMedida || !cantidad || cantidad <= 0)) {
          return NextResponse.json(
            { success: false, error: 'Para compra de insumos debes ingresar unidad de medida y cantidad mayor a 0.' },
            { status: 400 }
          );
        }
        if (!body.categoria) {
          categoria = 'Otros Insumos';
        }
        pucDebito = '6140';
        tipoMovContable = 'COMPRA_INSUMO_CONTADO';
      }

      const { flatOptions: posFlatOptions } = await fetchHierarchyTree(supabase);
      const fallbackGrupoPos: GrupoPosSalida =
        clasificacionRaw === 'Costo / Insumo'
          ? 'INSUMOS_COSTOS'
          : clasificacionRaw === 'Préstamo / Anticipo'
            ? 'PRESTAMOS_VALES'
            : clasificacionRaw === 'Turno / Nómina'
              ? 'PAGO_TURNO'
              : 'GASTOS';

      const resolvedHier = resolveClassificationForContext(posFlatOptions, {
        subcategoriaId: body.subcategoria_id ? String(body.subcategoria_id) : null,
        subcategoriaNombre: categoria,
        context: 'CAJA_POS',
        fallbackGrupoPos,
      });

      const { data: catContabRow } = await supabase
        .from('contabilidad_categorias')
        .select('id, nombre, grupo_contable, cuenta_puc_codigo')
        .ilike('nombre', categoria)
        .maybeSingle();

      if (resolvedHier) {
        categoria = resolvedHier.subcategoria_nombre;
        pucDebito = resolvedHier.codigo_puc || pucDebito;
      } else if (catContabRow) {
        categoria = catContabRow.nombre;
        pucDebito = catContabRow.cuenta_puc_codigo || pucDebito;
      }

      const costoUnitario =
        clasificacion === 'Costo / Insumo' && itemsDetalle.length <= 1 && cantidad && cantidad > 0
          ? Math.round(valor / cantidad)
          : null;

      const buildReciboFromRow = (row: any) => ({
        consecutivo: row.soporte_factura || 'RC-00000',
        fecha: row.fecha,
        hora: formatColombiaTime(row.created_at),
        cajaNombre: row.caja_nombre || cajaNombre,
        cajeroNombre: row.responsable_caja || cajeroNombre,
        clasificacion: row.clasificacion,
        categoria: row.categoria,
        concepto: row.concepto,
        beneficiario: row.descripcion_beneficiario || '',
        cantidad: row.cantidad ?? null,
        unidadMedida: row.unidad_medida ?? null,
        costoUnitario: row.costo_unitario ?? null,
        valor: Number(row.valor_pagado || valor),
        itemsDetalle: itemsDetalle.length > 0 ? itemsDetalle : undefined,
      });

      const consecutivoOffline =
        typeof body.consecutivo_offline === 'string' ? body.consecutivo_offline.trim() : '';
      const conceptoPersistido =
        consecutivoOffline && !conceptoTexto.includes('[REF-OFFLINE:')
          ? `${conceptoTexto} [REF-OFFLINE: ${consecutivoOffline}]`
          : conceptoTexto;

      const idempKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim() ? body.idempotency_key.trim() : null;
      const fromOutboxBatch = body.__from_outbox_batch === true;
      if (idempKey) {
        const { data: existingReg } = await supabase
          .from('libro_caja_registros')
          .select('*')
          .eq('idempotency_key', idempKey)
          .maybeSingle();
        if (existingReg) {
          return NextResponse.json({
            success: true,
            deduplicated: true,
            tipo,
            monto: Number(existingReg.valor_pagado || valor),
            recibo: buildReciboFromRow(existingReg),
          });
        }
      }

      // Guardia anti-duplicado temporal (ventana de 15s para evitar doble Enter/clic en vivo).
      // Se desactiva si viene idempotency_key o __from_outbox_batch para no perder 2 salidas offline legítimas.
      if (!idempKey && !fromOutboxBatch) {
        const recentWindowIso = new Date(Date.now() - 15000).toISOString();
        const { data: recentDup } = await supabase
          .from('libro_caja_registros')
          .select('*')
          .eq('fecha', todayStr)
          .eq('tipo_libro', 'CAJA_MENOR')
          .eq('caja_nombre', cajaNombre)
          .eq('valor_pagado', valor)
          .eq('concepto', conceptoPersistido)
          .gte('created_at', recentWindowIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (recentDup) {
          return NextResponse.json({
            success: true,
            deduplicated: true,
            tipo,
            monto: Number(recentDup.valor_pagado || valor),
            recibo: buildReciboFromRow(recentDup),
          });
        }
      }

      const { data: rcCode, error: rpcRcErr } = await supabase.rpc('rpc_siguiente_recibo_caja');
      if (rpcRcErr) throw rpcRcErr;
      const reciboConsecutivo = String(rcCode || `RC-${Date.now().toString().slice(-5)}`);

      const diaMes = Number(todayStr.split('-')[2] || 1);
      const { count: regCount } = await supabase
        .from('libro_caja_registros')
        .select('*', { count: 'exact', head: true })
        .eq('fecha', todayStr)
        .eq('tipo_libro', 'CAJA_MENOR');

      const { data: insertedReg, error: errSal } = await supabase
        .from('libro_caja_registros')
        .insert({
          fecha: todayStr,
          dia_mes: diaMes,
          orden_item: (regCount || 0) + 1,
          periodo_id: periodoId,
          tipo_libro: 'CAJA_MENOR',
          caja_nombre: cajaNombre,
          caja_id: body.caja_id || null,
          responsable_caja: cajeroNombre,
          usuario_registro: cajeroNombre,
          clasificacion,
          concepto: conceptoPersistido,
          categoria,
          categoria_contable_id: catContabRow?.id || null,
          categoria_principal_id: resolvedHier?.categoria_principal_id || null,
          categoria_principal_nombre: resolvedHier?.categoria_principal_nombre || null,
          subcategoria_id: resolvedHier?.subcategoria_id || null,
          subcategoria_nombre: resolvedHier?.subcategoria_nombre || categoria,
          puc_debito: pucDebito,
          puc_credito: '1105',
          tipo_movimiento_contable: tipoMovContable,
          tipo_documento_soporte: 'RECIBO_CAJA_POS',
          descripcion_beneficiario: beneficiario,
          valor_pagado: valor,
          soporte_factura: reciboConsecutivo,
          insumo_id: insumoId,
          cantidad,
          unidad_medida: unidadMedida,
          costo_unitario: costoUnitario,
          presentacion_compra: itemsDetalle[0]?.presentacion_compra || body.presentacion_compra || 'UNIDAD',
          unidades_por_presentacion: itemsDetalle[0]?.unidades_por_presentacion || body.unidades_por_presentacion || 1,
          cantidad_presentacion: cantidad,
          cantidad_base: cantidad,
          costo_unitario_base: costoUnitario,
          sesion_id: body.sesion_id || body.sesion_caja_id || null,
          idempotency_key: idempKey,
        })
        .select('*')
        .single();
      if (errSal) throw errSal;

      if (clasificacion === 'Costo / Insumo') {
        if (itemsDetalle.length > 0) {
          for (let idxIt = 0; idxIt < itemsDetalle.length; idxIt++) {
            const it = itemsDetalle[idxIt];
            if (it.insumo_id && Number(it.cantidad || 0) > 0) {
              await applyPurchaseToCatalogAndKardex(supabase, {
                insumoId: String(it.insumo_id),
                cantidadBase: Number(it.cantidad || 0),
                costoUnitarioBase: Number(it.valor_unitario || 0),
                fecha: todayStr,
                origenModulo: 'CAJA_POS',
                presentacionCompra: it.presentacion_compra || 'UNIDAD',
                cantidadPresentacion: Number(it.cantidad || 0),
                unidadesPorPresentacion: Number(it.unidades_por_presentacion || 1),
                referenciaDocumento: reciboConsecutivo,
                referenciaId: insertedReg?.id || null,
                idempotencyKey: `caja_pos:${insertedReg?.id || reciboConsecutivo}:${idxIt}`,
                observacion: `Salida Caja POS (${cajaNombre}) · ${it.concepto}`,
                usuarioId: cajeroNombre,
              });
            }
          }
        } else if (insumoId && cantidad && cantidad > 0) {
          await applyPurchaseToCatalogAndKardex(supabase, {
            insumoId,
            cantidadBase: cantidad,
            costoUnitarioBase: costoUnitario || 0,
            fecha: todayStr,
            origenModulo: 'CAJA_POS',
            presentacionCompra: body.presentacion_compra || 'UNIDAD',
            cantidadPresentacion: cantidad,
            unidadesPorPresentacion: Number(body.unidades_por_presentacion || 1),
            referenciaDocumento: reciboConsecutivo,
            referenciaId: insertedReg?.id || null,
            idempotencyKey: `caja_pos:${insertedReg?.id || reciboConsecutivo}:0`,
            observacion: `Salida Caja POS (${cajaNombre}) · ${conceptoTexto}`,
            usuarioId: cajeroNombre,
          });
        }
      }

      await recalcularHojaDiaria(todayStr, 'CAJA_MENOR').catch(() => {});

      return NextResponse.json({
        success: true,
        tipo,
        monto: valor,
        recibo: {
          consecutivo: reciboConsecutivo,
          fecha: todayStr,
          hora: formatColombiaTime(insertedReg?.created_at || new Date().toISOString()),
          cajaNombre,
          cajeroNombre,
          clasificacion,
          categoria,
          concepto: conceptoPersistido,
          beneficiario,
          cantidad,
          unidadMedida,
          costoUnitario,
          valor,
          itemsDetalle: itemsDetalle.length > 0 ? itemsDetalle : undefined,
        },
      });
    }

    // 11. Anular / Eliminar ticket completo abierto (y liberar mesa si aplica)
    // Si no tiene ítems comandados, cualquier terminal (incluyendo Comandero) puede cancelar sin PIN.
    if (action === 'ANULAR_ORDEN_COMPLETA') {
      const { orden_id, motivo } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const { data: orden } = await supabase.from('pos_ordenes').select('*').eq('id', orden_id).single();
      if (!orden) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }
      if (fromOutboxBatchGlobal && isFinalizedOrderState(orden.estado)) {
        return NextResponse.json({
          success: true,
          idempotent: true,
          alreadySynced: true,
          orden_id: orden.id,
        });
      }

      const { data: itemsOrden } = await supabase
        .from('pos_orden_items')
        .select('id, producto_id, nombre_producto, categoria, unidad, cantidad, precio_unitario, estado_comanda, comandado_at')
        .eq('orden_id', orden_id);
      const comandadosList = (itemsOrden || []).filter(
        (it) => it.estado_comanda === 'COMANDADO' || Boolean(it.comandado_at)
      );
      const tieneComandados = comandadosList.length > 0;

      let autorizadoPor = cajeroNombre || 'OPERADOR';
      let estadoRevisionOrden = 'NO_REQUIERE';
      const modoAuthOrden = String(body.modo_autorizacion || '').trim().toUpperCase();
      const motivoCodOrden = String(body.motivo_codigo || '').trim().toUpperCase();
      const validMotivosOrden = new Set([
        'ERROR_DIGITACION',
        'CLIENTE_DESISTIO',
        'DEVUELTO_COCINA',
        'COMANDA_DUPLICADA',
        'OTRO',
      ]);
      if (tieneComandados) {
        if (isComanderoReq) {
          return NextResponse.json(
            {
              success: false,
              code: 'COMANDERO_FORBIDDEN',
              error: 'Las comanderas no pueden anular tickets con ítems ya comandados.',
            },
            { status: 403 }
          );
        }

        const { data: empPol } = await supabase
          .from('empresa_config')
          .select('politica_anulacion_comandados, permitir_anulacion_auditoria_secundaria')
          .eq('id', 1)
          .maybeSingle();
        const serverPolicy =
          String(empPol?.politica_anulacion_comandados || '').trim().toUpperCase() === 'ESTRICTO_PIN'
            ? 'ESTRICTO_PIN'
            : 'CAJA_CON_AUDITORIA';
        const allowSecundaria = empPol?.permitir_anulacion_auditoria_secundaria === true;

        let effectiveRol = String(body.rol_terminal || '').trim().toUpperCase();
        if (!effectiveRol && body.caja_id) {
          const { data: cajaPol } = await supabase
            .from('pos_cajas')
            .select('es_principal, tipo_terminal')
            .eq('id', body.caja_id)
            .maybeSingle();
          if (cajaPol?.tipo_terminal === 'COMANDERO_SALON') {
            effectiveRol = 'COMANDERO';
          } else {
            effectiveRol = cajaPol?.es_principal ? 'PRINCIPAL' : 'SECUNDARIA';
          }
        }
        if (!effectiveRol) effectiveRol = 'PRINCIPAL';

        const motivoValido =
          validMotivosOrden.has(motivoCodOrden) &&
          (motivoCodOrden !== 'OTRO' || Boolean(String(motivo || '').trim()));
        const canAuditWithoutPin =
          !isComanderoReq &&
          serverPolicy === 'CAJA_CON_AUDITORIA' &&
          (effectiveRol === 'PRINCIPAL' || (effectiveRol === 'SECUNDARIA' && allowSecundaria)) &&
          modoAuthOrden === 'CAJA_CON_AUDITORIA' &&
          motivoValido;

        if (canAuditWithoutPin) {
          autorizadoPor = `${cajeroNombre || 'OPERADOR'} (Auditoría Caja)`;
          estadoRevisionOrden = 'PENDIENTE_REVISION_ADMIN';
        } else {
          const auth = await requireSupervisor();
          if (!auth.ok) return auth.response;
          autorizadoPor = auth.autorizadoPor;
        }
      }

      await supabase
        .from('pos_ordenes')
        .update({ estado: 'ANULADA', updated_at: new Date().toISOString() })
        .eq('id', orden_id);

      await supabase
        .from('pos_orden_items')
        .update({ estado_comanda: 'ANULADO' })
        .eq('orden_id', orden_id);

      if (orden.canal_venta === 'SALON_MESA' || orden.mesa_numero) {
        await supabase
          .from('pos_mesas')
          .update({
            estado: 'LIBRE',
            orden_activa_id: null,
            mesero_actual: null,
            abierta_at: null,
          })
          .or(`orden_activa_id.eq.${orden_id}${orden.mesa_numero ? `,numero.eq.${orden.mesa_numero}` : ''}`);
      }

      if (tieneComandados) {
        await registrarMermaPorCancelacionComandada(supabase, {
          fecha: todayStr,
          ordenConsecutivo: orden.consecutivo || String(orden_id).slice(0, 8),
          itemsComandados: comandadosList,
          motivo: String(motivo || 'Cancelación en caja'),
          usuario: autorizadoPor,
        });
      }

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: todayStr,
        caja_nombre: cajaNombre,
        caja_id: body.caja_id || null,
        sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
        usuario_cajero: cajeroNombre,
        autorizado_por: autorizadoPor,
        tipo_alerta: 'ANULACION_ORDEN_COMPLETA',
        nivel_riesgo: tieneComandados && Number(orden.gran_total || 0) > 0 ? 'MEDIO' : 'BAJO',
        orden_consecutivo: orden.consecutivo,
        mesa_numero: orden.mesa_numero,
        valor_afectado: Number(orden.gran_total || 0),
        estado_revision: estadoRevisionOrden,
        descripcion: `Ticket ${orden.consecutivo} cancelado por ${cajeroNombre}. Motivo: ${motivoCodOrden ? `[${motivoCodOrden}] ` : ''}${motivo || 'Cancelación en caja'}.`,
      });

      void syncCrmOrderLifecycle(
        orden_id,
        {
          estado_operativo: 'ANULADO',
          anulado_at: new Date().toISOString(),
          anulado_por: autorizadoPor,
          motivo_anulacion: String(motivo || 'Cancelación en caja'),
          tenia_comanda_al_anular: tieneComandados,
        },
        `Pedido anulado en ${cajaNombre} por ${autorizadoPor}. Motivo: ${motivo || 'Cancelación en caja'}${tieneComandados ? ' (Ítems comandados enviados a Merma)' : ''}.`,
        autorizadoPor
      );

      return NextResponse.json({ success: true });
    }


    // 12. Registrar Abono a Crédito de Cliente (Libro Mayor — simple o mixto, idempotente, sin afectar ventas_diarias ni Impoconsumo)
    if (action === 'REGISTRAR_ABONO_CREDITO') {
      const {
        cliente_id = null,
        cliente_nombre,
        cliente_telefono = '',
        monto,
        metodo_pago = 'EFECTIVO',
        pagos_abono,
        orden_id = null,
        orden_consecutivo = null,
        fecha: fechaBody = null,
        idempotency_key: rawIdemKey = null,
        observaciones = '',
      } = body;
      let cleanClienteId =
        typeof cliente_id === 'string' && cliente_id.trim().length > 0 ? cliente_id.trim() : null;
      let cleanCliente = String(cliente_nombre || '').trim();
      let cleanClienteTel = String(cliente_telefono || '').trim();
      if (fromOutboxBatchGlobal && (!cleanClienteId || !cleanCliente)) {
        const contingencyCli = await resolveOrCreateContingencyCreditClient(supabase, {
          clienteId: cleanClienteId,
          nombre: cleanCliente,
          telefono: cleanClienteTel,
          direccion: typeof body.cliente_direccion === 'string' ? body.cliente_direccion : null,
        });
        if (contingencyCli) {
          cleanClienteId = contingencyCli.id;
          if (!cleanCliente) cleanCliente = contingencyCli.nombre;
          if (!cleanClienteTel) cleanClienteTel = contingencyCli.telefono;
        }
      }
      // Resolución defensiva de cliente_id para evitar dividir el saldo en rpc_saldos_creditos_clientes()
      if (!cleanClienteId && orden_id) {
        const { data: cargoRow } = await supabase
          .from('pos_creditos_movimientos')
          .select('cliente_id, cliente_nombre, cliente_telefono')
          .eq('orden_id', orden_id)
          .eq('tipo', 'CARGO_CREDITO')
          .not('cliente_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (cargoRow?.cliente_id) {
          cleanClienteId = String(cargoRow.cliente_id).trim();
          if (!cleanCliente && cargoRow.cliente_nombre) cleanCliente = String(cargoRow.cliente_nombre).trim();
          if (!cleanClienteTel && cargoRow.cliente_telefono) cleanClienteTel = String(cargoRow.cliente_telefono).trim();
        } else {
          const { data: ordCliRow } = await supabase
            .from('pos_ordenes')
            .select('cliente_id')
            .eq('id', orden_id)
            .maybeSingle();
          if (ordCliRow?.cliente_id) {
            cleanClienteId = String(ordCliRow.cliente_id).trim();
          }
        }
      }
      if (!cleanClienteId) {
        const telNorm = normalizePhoneDigits(cleanClienteTel);
        if (telNorm.length >= 7) {
          const { data: cliByTel } = await supabase
            .from('pos_clientes')
            .select('id, nombre, telefono')
            .eq('telefono_normalizado', telNorm)
            .order('activo', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (cliByTel?.id) {
            cleanClienteId = String(cliByTel.id).trim();
            if (!cleanCliente && cliByTel.nombre) cleanCliente = String(cliByTel.nombre).trim();
          }
        }
        if (!cleanClienteId && cleanCliente) {
          const { data: cliByNameRows } = await supabase
            .from('pos_clientes')
            .select('id, nombre, telefono')
            .eq('nombre', cleanCliente)
            .order('activo', { ascending: false })
            .order('created_at', { ascending: true })
            .limit(1);
          const cliByName = cliByNameRows?.[0];
          if (cliByName?.id) {
            cleanClienteId = String(cliByName.id).trim();
            if (!cleanClienteTel && cliByName.telefono) cleanClienteTel = String(cliByName.telefono).trim();
          }
        }
      }
      const rawMetodosPermitidos = new Set(['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA']);

      // Normalizar patas de pago (simple o mixto). Bloquear CREDITO y CONSUMO_INTERNO.
      const normalizedLegs: Array<{ metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA'; monto: number }> = [];
      if (Array.isArray(pagos_abono) && pagos_abono.length > 0) {
        for (const p of pagos_abono) {
          const m = String(p?.metodo_pago || '').trim().toUpperCase();
          const val = Math.max(0, Math.round(Number(p?.monto || 0)));
          if (!rawMetodosPermitidos.has(m)) {
            return NextResponse.json(
              { success: false, error: `Método no permitido para abono de cartera: ${m}` },
              { status: 400 }
            );
          }
          if (val > 0) {
            normalizedLegs.push({ metodo_pago: m as 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA', monto: val });
          }
        }
      } else {
        const m = String(metodo_pago || 'EFECTIVO').trim().toUpperCase();
        const valor = Math.max(0, Math.round(Number(monto || 0)));
        if (!rawMetodosPermitidos.has(m)) {
          return NextResponse.json(
            { success: false, error: `Método no permitido para abono de cartera: ${m}` },
            { status: 400 }
          );
        }
        if (valor > 0) {
          normalizedLegs.push({ metodo_pago: m as 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA', monto: valor });
        }
      }

      const totalAbono = normalizedLegs.reduce((acc, l) => acc + l.monto, 0);
      if (!cleanCliente || totalAbono <= 0) {
        return NextResponse.json(
          { success: false, error: 'Cliente y monto mayor a cero son obligatorios' },
          { status: 400 }
        );
      }

      const fechaAbono =
        typeof fechaBody === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaBody.trim())
          ? fechaBody.trim()
          : todayStr;
      const baseIdemKey =
        typeof rawIdemKey === 'string' && rawIdemKey.trim().length > 0 ? rawIdemKey.trim() : null;
      const insertedRows: any[] = [];

      for (let i = 0; i < normalizedLegs.length; i++) {
        const leg = normalizedLegs[i];
        const legKey = baseIdemKey ? (normalizedLegs.length === 1 ? baseIdemKey : `${baseIdemKey}:${i}`) : null;
        if (legKey) {
          const { data: existing } = await supabase
            .from('pos_creditos_movimientos')
            .select('*')
            .eq('idempotency_key', legKey)
            .maybeSingle();
          if (existing) {
            insertedRows.push(existing);
            continue;
          }
        }
        const { data: abonoRow, error: errAb } = await supabase
          .from('pos_creditos_movimientos')
          .insert({
            fecha: fechaAbono,
            cliente_id: cleanClienteId,
            cliente_nombre: cleanCliente,
            cliente_telefono: cleanClienteTel || null,
            tipo: 'ABONO',
            orden_id: orden_id || null,
            orden_consecutivo: orden_consecutivo ? String(orden_consecutivo).trim() : null,
            idempotency_key: legKey,
            monto: leg.monto,
            metodo_pago: leg.metodo_pago,
            caja_nombre: cajaNombre,
            caja_id: body.caja_id || null,
            sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
            cajero_nombre: cajeroNombre,
            observaciones:
              observaciones ||
              (orden_consecutivo
                ? `Abono ticket ${orden_consecutivo} (${leg.metodo_pago})`
                : `Abono en ${leg.metodo_pago}`),
          })
          .select('*')
          .single();
        if (errAb) {
          if (legKey && String((errAb as any).code || '') === '23505') {
            const { data: existingDup } = await supabase
              .from('pos_creditos_movimientos')
              .select('*')
              .eq('idempotency_key', legKey)
              .maybeSingle();
            if (existingDup) {
              insertedRows.push(existingDup);
              continue;
            }
          }
          throw errAb;
        }
        if (abonoRow) insertedRows.push(abonoRow);
      }

      return NextResponse.json({
        success: true,
        abono: insertedRows[0] || null,
        abonos: insertedRows,
        deduplicated: Boolean(baseIdemKey) && insertedRows.length === normalizedLegs.length,
      });
    }

    // 13. Devolución Post-Factura (RPC ACID + Anti sobre-devolución + Costo/Merma vs Reintegro Stock + PIN supervisor)
    if (action === 'DEVOLVER_ITEM_FACTURADO') {
      const auth = await requireSupervisor();
      if (!auth.ok) return auth.response;
      const { orden_id, item_id } = body;
      if (!orden_id || !item_id) {
        return NextResponse.json({ success: false, error: 'orden_id e item_id son requeridos' }, { status: 400 });
      }
      const rpcPayload = buildPosReturnRpcPayload(body, {
        es_ticket_completo: false,
        fecha: todayStr,
        caja_nombre: cajaNombre,
        cajero_nombre: cajeroNombre,
      });
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_devolver_item_o_ticket', {
        p_payload: rpcPayload,
      });
      if (rpcErr) throw rpcErr;

      if (rpcPayload.afecta_costo === true) {
        try {
          await supabase.rpc('rpc_sync_costeo_diario', { p_fecha: todayStr });
        } catch (mermaErr) {
          console.warn('[POS->Costeo] Error sincronizando costeo diario tras devolución:', mermaErr);
        }
      }

      invalidateVentasCache();
      return NextResponse.json({
        success: true,
        totalDevuelto: Number(rpcRes?.totalDevuelto ?? 0),
        afectaCosto: Boolean(rpcRes?.afectaCosto ?? rpcPayload.afecta_costo),
        devolucion: rpcRes?.devolucion || null,
      });
    }

    // 14. Actualizar Cantidad / Precio Especial / Mayoreo (F11) sobre ítem abierto
    if (action === 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD') {
      const { orden_id, item_id, cantidad, precio_unitario, notas_comanda } = body;
      if (!orden_id || !item_id) {
        return NextResponse.json({ success: false, error: 'orden_id e item_id son requeridos' }, { status: 400 });
      }
      const { data: itemActual } = await supabase
        .from('pos_orden_items')
        .select('precio_unitario, nombre_producto, cantidad, estado_comanda, tarifa_impuesto')
        .eq('id', item_id)
        .single();
      if (itemActual && itemActual.estado_comanda !== 'PENDIENTE') {
        return NextResponse.json(
          { success: false, error: 'No se puede modificar un ítem ya comandado.' },
          { status: 403 }
        );
      }
      const cantNum = Math.max(0.01, Number(cantidad || 1));
      const precioNum = Math.max(0, Math.round(Number(precio_unitario || 0)));
      const precioCambio = itemActual && Math.round(Number(itemActual.precio_unitario || 0)) !== precioNum;
      let autorizadoPor: string | null = null;
      if (precioCambio) {
        const auth = await requireSupervisor();
        if (!auth.ok) return auth.response;
        autorizadoPor = auth.autorizadoPor;
      }
      const subtotal = Math.round(cantNum * precioNum);
      const tarifa = Number(itemActual?.tarifa_impuesto ?? 0);
      const impuestoValor = tarifa > 0 ? Math.max(0, subtotal - Math.round(subtotal / (1 + tarifa / 100))) : 0;

      const { error: errUpd } = await supabase
        .from('pos_orden_items')
        .update({
          cantidad: cantNum,
          precio_unitario: precioNum,
          subtotal,
          impuesto_valor: impuestoValor,
          ...(notas_comanda !== undefined ? { notas_comanda } : {}),
        })
        .eq('id', item_id);
      if (errUpd) throw errUpd;

      if (precioCambio && itemActual) {
        await supabase.from('pos_auditoria_eventos').insert({
          fecha: todayStr,
          caja_nombre: cajaNombre,
          caja_id: body.caja_id || null,
          sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
          usuario_cajero: cajeroNombre,
          autorizado_por: autorizadoPor,
          tipo_alerta: 'CAMBIO_PRECIO_MANUAL',
          nivel_riesgo: 'MEDIO',
          valor_afectado: Math.abs(precioNum - Number(itemActual.precio_unitario || 0)),
          descripcion: `Cambio de precio en ${itemActual.nombre_producto}: $${Number(itemActual.precio_unitario || 0)} -> $${precioNum}.`,
        });
      }

      const updated = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, ...(updated || {}) });
    }

    // 14B. Actualizar opciones/componentes de un ítem de grupo PENDIENTE (sin PIN de supervisor)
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
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(orden_id);
      if (finalizedAck) return finalizedAck;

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
        if (fromOutboxBatchGlobal) {
          const ordAck = await checkOutboxOrderAlreadyFinalized(orden_id);
          if (ordAck) return ordAck;
          if (itemLookup.status === 403 || itemLookup.status === 404) {
            return NextResponse.json({
              success: true,
              idempotent: true,
              alreadySynced: true,
              orden_id: String(orden_id),
            });
          }
        }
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

      const updated = await recalcularTotalesOrden(String(orden_id));
      return NextResponse.json({ success: true, item_id: targetItem.id, ...(updated || {}) });
    }

    // 15. Asignar Cliente / Personal a una orden abierta
    if (action === 'ASIGNAR_CLIENTE_ORDEN') {
      const { orden_id, cliente_nombre = '', cliente_telefono = '', observaciones = null } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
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
      if (error) throw error;
      return NextResponse.json({ success: true, orden });
    }

    // 15B. Asignar Mesero / Personal Operativo a una orden (para propinas y trazabilidad)
    if (action === 'ASIGNAR_MESERO_ORDEN') {
      const { orden_id, mesero_nombre = '' } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(orden_id);
      if (finalizedAck) return finalizedAck;
      const cleanMesero = String(mesero_nombre || '').trim() || null;
      const { data: orden, error } = await supabase
        .from('pos_ordenes')
        .update({
          mesero_nombre: cleanMesero,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id)
        .select('*')
        .single();
      if (error) throw error;
      if (orden?.mesa_numero) {
        await supabase
          .from('pos_mesas')
          .update({ mesero_actual: cleanMesero })
          .eq('numero', orden.mesa_numero);
      }
      return NextResponse.json({ success: true, orden });
    }

    // 15C. Actualizar nota / solicitud para cocina de un ítem
    if (action === 'ACTUALIZAR_NOTA_ITEM') {
      const { item_id, notas_comanda = '' } = body;
      if (!item_id) {
        return NextResponse.json({ success: false, error: 'item_id requerido' }, { status: 400 });
      }
      const { error } = await supabase
        .from('pos_orden_items')
        .update({ notas_comanda: String(notas_comanda || '').trim() || null })
        .eq('id', item_id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    // 15C-cocina-kds. Actualizar estado de cocina (KDS híbrido online/offline + SYNC_OUTBOX_BATCH)
    if (action === 'ACTUALIZAR_ESTADO_COCINA') {
      const VALID_KDS_STATES = new Set(['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO']);
      const ordenId = String(body?.orden_id || '').trim();
      const nextEstado = String(body?.estado_cocina || '').trim().toUpperCase();
      if (!ordenId || !VALID_KDS_STATES.has(nextEstado)) {
        return NextResponse.json(
          { success: false, error: 'orden_id y estado_cocina válido son requeridos.' },
          { status: 400 }
        );
      }
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(ordenId);
      if (finalizedAck) return finalizedAck;
      const nowIso = new Date().toISOString();
      const { data: updated, error } = await supabase
        .from('pos_ordenes')
        .update({
          estado_cocina: nextEstado,
          cocina_updated_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', ordenId)
        .select('*')
        .single();
      if (error) throw error;

      await supabase
        .from('pos_orden_items')
        .update({ estado_kds: nextEstado })
        .eq('orden_id', ordenId)
        .eq('estado_comanda', 'COMANDADO');

      return NextResponse.json({ success: true, orden: updated });
    }

    // 15C-nota-orden. Actualizar nota general del ticket (observaciones)
    if (action === 'ACTUALIZAR_NOTA_ORDEN') {
      const { orden_id, observaciones = null } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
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


    // 15C-bis. Aplicar recargo automático de Menú del Día (ej. Sancocho domingo) sobre la proteína
    if (action === 'APLICAR_RECARGO_MENU_DIA') {
      const { orden_id, item_id, menu_group_id, recargo } = body;
      const recargoNum = Math.round(Number(recargo || 0));
      if (!orden_id || recargoNum <= 0 || recargoNum > 20000) {
        return NextResponse.json({ success: false, error: 'Parámetros de recargo inválidos' }, { status: 400 });
      }

      let targetItem: Record<string, unknown> | null = null;
      if (item_id) {
        const { data } = await supabase
          .from('pos_orden_items')
          .select('id, orden_id, cantidad, precio_unitario, tarifa_impuesto, componentes_compuesto')
          .eq('id', item_id)
          .eq('orden_id', orden_id)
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
        })
        .eq('id', String(targetItem.id));
      if (updErr) throw updErr;

      const updated = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, ...(updated || {}) });
    }

    // 15D. Devolución completa de un ticket facturado (RPC ACID + PIN supervisor)
    if (action === 'DEVOLVER_TICKET_COMPLETO') {
      const auth = await requireSupervisor();
      if (!auth.ok) return auth.response;
      const { orden_id } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const rpcPayload = buildPosReturnRpcPayload(body, {
        es_ticket_completo: true,
        fecha: todayStr,
        caja_nombre: cajaNombre,
        cajero_nombre: cajeroNombre,
      });

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_devolver_item_o_ticket', {
        p_payload: rpcPayload,
      });
      if (rpcErr) throw rpcErr;

      if (rpcPayload.afecta_costo === true) {
        try {
          await supabase.rpc('rpc_sync_costeo_diario', { p_fecha: todayStr });
        } catch (mermaErr) {
          console.warn('[POS->Costeo] Error sincronizando costeo diario tras devolución total:', mermaErr);
        }
      }

      invalidateVentasCache();
      await recalcularHojaDiaria(todayStr, 'CAJA_MENOR').catch(() => {});
      return NextResponse.json({
        success: true,
        totalDevuelto: Number(rpcRes?.totalDevuelto ?? 0),
        afectaCosto: Boolean(rpcRes?.afectaCosto ?? rpcPayload.afecta_costo),
      });
    }

    // 15D-bis. Anulación directa de ticket facturado (exclusivo Eliana/Arturo/Jackeline, sin merma, sin costeo, sin reembolso efectivo ni apertura de cajón)
    if (action === 'ANULAR_TICKET_FACTURADO') {
      const ordenId = String(body?.orden_id || '').trim();
      const motivo = String(body?.motivo || '').trim();
      const authorizerPin = String(body?.authorizer_pin || '').trim();

      if (!ordenId || !motivo) {
        return NextResponse.json(
          { success: false, error: 'Debes indicar el ticket y la justificación de anulación.' },
          { status: 400 }
        );
      }

      const authStrict = await verifyStrictAnnulmentAuthorizerPin(authorizerPin);
      if (!authStrict.ok) {
        return NextResponse.json(
          {
            success: false,
            error: 'Código de 4 dígitos inválido. Solo Eliana, Arturo o Jackeline pueden autorizar esta anulación.',
          },
          { status: 403 }
        );
      }

      const { data: ordRow } = await supabase
        .from('pos_ordenes')
        .select('*')
        .eq('id', ordenId)
        .maybeSingle();

      if (!ordRow) {
        return NextResponse.json({ success: false, error: 'Ticket no encontrado.' }, { status: 404 });
      }
      if (ordRow.estado === 'ANULADA') {
        return NextResponse.json({ success: false, error: 'Este ticket ya se encuentra anulado.' }, { status: 409 });
      }

      const fechaOrd = String(ordRow.fecha || todayStr);
      const consec = String(ordRow.consecutivo || '');
      const prevObs = String(ordRow.observaciones || '').trim();
      const nextObs = prevObs
        ? `${prevObs} · [ANULADO por ${authStrict.authorizerName}: ${motivo}]`
        : `[ANULADO por ${authStrict.authorizerName}: ${motivo}]`;

      await supabase
        .from('pos_ordenes')
        .update({
          estado: 'ANULADA',
          observaciones: nextObs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', ordenId);

      await supabase
        .from('pos_orden_items')
        .update({ estado_comanda: 'ANULADO' })
        .eq('orden_id', ordenId);

      if (Number(ordRow.pago_credito || 0) > 0) {
        await supabase
          .from('pos_creditos_movimientos')
          .delete()
          .eq('orden_id', ordenId);
      }

      // Revertir únicamente métricas de venta si no era consumo interno (cero mermas, cero costeo, cero devolución en efectivo)
      if (ordRow.metodo_pago !== 'CONSUMO_INTERNO' && consec) {
        const archivoOrigenExacto = `POS-${ordRow.caja_nombre || cajaNombre}-${consec}`;
        const { data: vdRows } = await supabase
          .from('ventas_detalle')
          .select('id, cantidad, venta_bruta, venta_neta, impuesto, gran_total')
          .eq('fecha', fechaOrd)
          .or(`archivo_origen.eq.${archivoOrigenExacto},archivo_origen.ilike.%${consec}%`);

        if (Array.isArray(vdRows) && vdRows.length > 0) {
          const sumCant = vdRows.reduce((a, r) => a + Number(r.cantidad || 0), 0);
          const sumBruta = vdRows.reduce((a, r) => a + Number(r.venta_bruta || 0), 0);
          const sumNeta = vdRows.reduce((a, r) => a + Number(r.venta_neta || 0), 0);
          const sumImp = vdRows.reduce((a, r) => a + Number(r.impuesto || 0), 0);
          const sumGrand = vdRows.reduce((a, r) => a + Number(r.gran_total || 0), 0);
          const vdIds = vdRows.map((r) => r.id);
          await supabase.from('ventas_detalle').delete().in('id', vdIds);

          const { data: vdDay } = await supabase
            .from('ventas_diarias')
            .select('id, total_articulos, venta_bruta, venta_neta, impuesto, gran_total')
            .eq('fecha', fechaOrd)
            .maybeSingle();

          if (vdDay) {
            await supabase
              .from('ventas_diarias')
              .update({
                total_articulos: Math.max(0, Number(vdDay.total_articulos || 0) - sumCant),
                venta_bruta: Math.max(0, Number(vdDay.venta_bruta || 0) - sumBruta),
                venta_neta: Math.max(0, Number(vdDay.venta_neta || 0) - sumNeta),
                impuesto: Math.max(0, Number(vdDay.impuesto || 0) - sumImp),
                gran_total: Math.max(0, Number(vdDay.gran_total || 0) - sumGrand),
              })
              .eq('id', vdDay.id);
          }
        }
      }

      // Restaurar stock físico si el producto controla inventario
      const { data: itemsOrd } = await supabase
        .from('pos_orden_items')
        .select('producto_id, cantidad')
        .eq('orden_id', ordenId);
      for (const it of itemsOrd || []) {
        if (!it.producto_id) continue;
        const { data: pv } = await supabase
          .from('productos_venta')
          .select('id, controla_inventario, existencia')
          .eq('id', it.producto_id)
          .maybeSingle();
        if (pv?.controla_inventario) {
          await supabase
            .from('productos_venta')
            .update({ existencia: Number(pv.existencia || 0) + Number(it.cantidad || 0) })
            .eq('id', pv.id);
        }
      }

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: fechaOrd,
        caja_nombre: ordRow.caja_nombre || cajaNombre,
        caja_id: ordRow.caja_id || body.caja_id || null,
        sesion_caja_id: ordRow.sesion_caja_id || body.sesion_caja_id || null,
        usuario_cajero: cajeroNombre,
        autorizado_por: authStrict.authorizerName,
        tipo_alerta: 'ANULACION_DIRECTA_TICKET_FACTURADO',
        nivel_riesgo: 'ALTO',
        orden_consecutivo: consec,
        mesa_numero: ordRow.mesa_numero,
        valor_afectado: Number(ordRow.gran_total || 0),
        descripcion: `Ticket facturado ${consec} anulado directamente (sin merma ni devolución) por ${authStrict.authorizerName}. Justificación: ${motivo}`,
      });

      invalidateVentasCache();
      await recalcularHojaDiaria(fechaOrd, 'CAJA_MENOR').catch(() => {});
      return NextResponse.json({
        success: true,
        authorizerName: authStrict.authorizerName,
      });
    }

    // 15E. Cambiar canal de una orden abierta (RPC 1-roundtrip con fallback)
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
      const finalizedAck = await checkOutboxOrderAlreadyFinalized(orden_id);
      if (finalizedAck) return finalizedAck;

      const { data: rpcCanal, error: rpcCanalErr } = await supabase.rpc('rpc_pos_cambiar_canal_o_mesa', {
        p_payload: {
          orden_id,
          canal_venta,
          mesa_numero,
          cajero_nombre: cajeroNombre,
          cliente_nombre,
          cliente_telefono,
          cliente_direccion,
          costo_domicilio,
          domiciliario_nombre,
        },
      });
      if (!rpcCanalErr && rpcCanal && typeof rpcCanal === 'object') {
        if (String(canal_venta).toUpperCase() === 'DOMICILIO' && String(cliente_telefono || '').trim()) {
          void supabase.rpc('rpc_upsert_cliente_domicilio', {
            p_telefono: String(cliente_telefono || '').trim(),
            p_nombre: String(cliente_nombre || '').trim(),
            p_direccion: String(cliente_direccion || '').trim(),
            p_incrementar_pedido: true,
          });
        }
        void syncCrmOrderLifecycle(
          orden_id,
          {
            canal_ejecucion_pos: String(canal_venta).toUpperCase(),
            mesa_asignada: mesa_numero || null,
            ...(domiciliario_nombre ? { domiciliario_asignado: domiciliario_nombre } : {}),
          },
          `Canal actualizado en POS: ${canal_venta}${mesa_numero ? ` (Mesa ${mesa_numero})` : ''}.`,
          cajeroNombre
        );
        return NextResponse.json({
          success: true,
          orden: (rpcCanal as any).orden || null,
          items: (rpcCanal as any).items || [],
        });
      }
      if (rpcCanalErr && /ocupada|no encontrada|no soportado/i.test(String(rpcCanalErr.message || ''))) {
        return NextResponse.json({ success: false, error: rpcCanalErr.message }, { status: 400 });
      }

      const { data: ordActual } = await supabase.from('pos_ordenes').select('*').eq('id', orden_id).single();
      if (!ordActual) {
        return NextResponse.json({ success: false, error: 'Orden no encontrada' }, { status: 404 });
      }

      if (canal_venta === 'MOSTRADOR_LLEVAR') {
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .or(`orden_activa_id.eq.${orden_id}${ordActual.mesa_numero ? `,numero.eq.${ordActual.mesa_numero}` : ''}`);

        await supabase
          .from('pos_ordenes')
          .update({
            canal_venta: 'MOSTRADOR_LLEVAR',
            mesa_numero: null,
            mesas_unidas: [],
            costo_domicilio: 0,
            estado_domicilio: null,
            domiciliario_nombre: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', orden_id);

        const updated = await recalcularTotalesOrden(orden_id);
        return NextResponse.json({ success: true, ...(updated || {}) });
      }

      if (canal_venta === 'SALON_MESA') {
        if (!mesa_numero) {
          return NextResponse.json({ success: false, error: 'Debes seleccionar una mesa' }, { status: 400 });
        }
        const { data: mesaDestino } = await supabase
          .from('pos_mesas')
          .select('*')
          .eq('numero', mesa_numero)
          .maybeSingle();
        if (mesaDestino && mesaDestino.estado !== 'LIBRE' && mesaDestino.orden_activa_id !== orden_id) {
          return NextResponse.json({ success: false, error: `La mesa ${mesa_numero} ya está ocupada.` }, { status: 400 });
        }

        // Liberar todas las mesas anteriores vinculadas a esta orden
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .eq('orden_activa_id', orden_id)
          .neq('numero', mesa_numero);
        if (ordActual.mesa_numero && ordActual.mesa_numero !== mesa_numero) {
          await supabase
            .from('pos_mesas')
            .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
            .eq('numero', ordActual.mesa_numero);
        }

        await supabase
          .from('pos_ordenes')
          .update({
            canal_venta: 'SALON_MESA',
            mesa_numero,
            mesas_unidas: [mesa_numero],
            costo_domicilio: 0,
            estado_domicilio: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', orden_id);

        await supabase
          .from('pos_mesas')
          .update({
            estado: 'OCUPADA',
            orden_activa_id: orden_id,
            mesero_actual: ordActual.mesero_nombre || cajeroNombre,
            abierta_at: ordActual.created_at || new Date().toISOString(),
          })
          .eq('numero', mesa_numero);

        const updated = await recalcularTotalesOrden(orden_id);
        return NextResponse.json({ success: true, ...(updated || {}) });
      }

      if (canal_venta === 'DOMICILIO') {
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .or(`orden_activa_id.eq.${orden_id}${ordActual.mesa_numero ? `,numero.eq.${ordActual.mesa_numero}` : ''}`);

        await supabase
          .from('pos_ordenes')
          .update({
            canal_venta: 'DOMICILIO',
            mesa_numero: null,
            mesas_unidas: [],
            cliente_nombre: String(cliente_nombre || '').trim() || ordActual.cliente_nombre,
            cliente_telefono: String(cliente_telefono || '').trim() || ordActual.cliente_telefono,
            cliente_direccion: String(cliente_direccion || '').trim() || ordActual.cliente_direccion,
            costo_domicilio: Number(costo_domicilio || 0),
            domiciliario_nombre: String(domiciliario_nombre || '').trim() || null,
            estado_domicilio: 'RECIBIDO',
            updated_at: new Date().toISOString(),
          })
          .eq('id', orden_id);

        if (String(cliente_telefono || '').trim()) {
          try {
            await supabase.rpc('rpc_upsert_cliente_domicilio', {
              p_telefono: String(cliente_telefono || '').trim(),
              p_nombre: String(cliente_nombre || '').trim() || String(ordActual.cliente_nombre || '').trim(),
              p_direccion: String(cliente_direccion || '').trim() || String(ordActual.cliente_direccion || '').trim(),
              p_incrementar_pedido: true,
            });
          } catch {}
        }

        const updated = await recalcularTotalesOrden(orden_id);
        return NextResponse.json({ success: true, ...(updated || {}) });
      }

      return NextResponse.json({ success: false, error: 'Canal destino no soportado' }, { status: 400 });
    }

    // 16. CRUD Productos desde F3 Productos del POS (Solo ADMIN / GESTOR)
    if (action === 'GUARDAR_PRODUCTO_POS') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const {
        id,
        codigo,
        nombre,
        categoria = 'General',
        costo_unitario = 0,
        precio_total = 0,
        precio_mayoreo = 0,
        existencia = 0,
        inv_minimo = 0,
        inv_maximo = 0,
        controla_inventario,
        requiere_comanda,
        paso_menu_dia,
        orden_menu_dia,
      } = body;
      if (!nombre || Number(precio_total) < 0) {
        return NextResponse.json({ success: false, error: 'Nombre y precio de venta son obligatorios' }, { status: 400 });
      }
      const catUpper = String(categoria).trim().toUpperCase() || 'GENERAL';
      const validPaso = ['PROTEINA', 'PRINCIPIO', 'SOPA'].includes(String(paso_menu_dia || '').toUpperCase())
        ? String(paso_menu_dia).toUpperCase()
        : null;
      const totalVal = Number(precio_total || 0);
      const rawTarifa = body.tarifa_impoconsumo;
      const tarifaImp =
        rawTarifa !== undefined && rawTarifa !== null && String(rawTarifa).trim() !== ''
          ? Math.max(0, Number(rawTarifa))
          : 8.0;
      const netoVal = tarifaImp > 0 ? Math.round(totalVal / (1 + tarifaImp / 100)) : totalVal;
      const nowIso = new Date().toISOString();
      const payload = {
        codigo: String(codigo || `P-${Date.now().toString().slice(-4)}`).trim(),
        nombre: String(nombre).trim(),
        categoria: catUpper,
        costo_unitario: Number(costo_unitario || 0),
        precio_total: totalVal,
        precio_neto: netoVal,
        tarifa_impoconsumo: tarifaImp,
        impoconsumo: totalVal - netoVal,
        precio_mayoreo: Number(precio_mayoreo || 0),
        existencia: Number(existencia || 0),
        inv_minimo: Number(inv_minimo || 0),
        inv_maximo: Number(inv_maximo || 0),
        controla_inventario: typeof controla_inventario === 'boolean'
          ? controla_inventario
          : Boolean(body.insumo_id) || ['BEBIDAS', 'DESECHABLES', 'INSUMOS'].includes(catUpper),
        requiere_comanda: typeof requiere_comanda === 'boolean'
          ? requiere_comanda
          : !['BEBIDAS', 'DESECHABLES', 'INSUMOS'].includes(catUpper),
        ...(body.insumo_id !== undefined ? { insumo_id: body.insumo_id || null } : {}),
        ...(paso_menu_dia !== undefined ? { paso_menu_dia: validPaso } : {}),
        ...(orden_menu_dia !== undefined ? { orden_menu_dia: Number(orden_menu_dia || 100) } : {}),
        activo: true,
        updated_at: nowIso,
      };
      const { data, error } = id
        ? await supabase.from('productos_venta').update(payload).eq('id', id).select('*').single()
        : await supabase.from('productos_venta').insert(payload).select('*').single();
      if (error) throw error;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, producto: data });
    }

    if (action === 'ELIMINAR_PRODUCTO_POS') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const { id } = body;
      if (!id) return NextResponse.json({ success: false, error: 'id requerido' }, { status: 400 });
      const { error } = await supabase
        .from('productos_venta')
        .update({ activo: false, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true });
    }


    // 17. Entradas, Mermas y Conteo Físico de Inventario desde F4 Inventario (Solo ADMIN / GESTOR)
    if (action === 'AJUSTAR_INVENTARIO_POS') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const { producto_id, tipo = 'ENTRADA', cantidad = 0, motivo = '' } = body;
      if (!producto_id) {
        return NextResponse.json({ success: false, error: 'producto_id requerido' }, { status: 400 });
      }
      const { data: prod } = await supabase
        .from('productos_venta')
        .select('id, codigo, nombre, existencia')
        .eq('id', producto_id)
        .single();
      if (!prod) {
        return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
      }
      const ant = Number(prod.existencia || 0);
      const cantNum = Number(cantidad || 0);
      const nueva =
        tipo === 'AJUSTE'
          ? Math.max(0, cantNum)
          : tipo === 'MERMA'
            ? Math.max(0, ant - Math.abs(cantNum))
            : Math.max(0, ant + Math.abs(cantNum));
      const delta = nueva - ant;

      await supabase
        .from('productos_venta')
        .update({ existencia: nueva, updated_at: new Date().toISOString() })
        .eq('id', prod.id);
      const { data: mov, error: errM } = await supabase
        .from('pos_inventario_movimientos')
        .insert({
          fecha: todayStr,
          producto_id: prod.id,
          codigo_producto: prod.codigo,
          nombre_producto: prod.nombre,
          tipo: tipo === 'AJUSTE' ? 'AJUSTE' : 'ENTRADA',
          cantidad_delta: delta,
          existencia_anterior: ant,
          existencia_nueva: nueva,
          motivo:
            motivo ||
            (tipo === 'AJUSTE'
              ? 'Conteo físico de inventario'
              : tipo === 'MERMA'
                ? 'Merma / Daño registrado en POS'
                : 'Entrada de surtido en POS'),
          usuario: cajeroNombre,
        })
        .select('*')
        .single();
      if (errM) throw errM;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, movimiento: mov, existencia_nueva: nueva });
    }

    // 18. Asignar Domiciliario a una orden de domicilio
    if (action === 'ASIGNAR_DOMICILIARIO_ORDEN') {
      const { orden_id, domiciliario_nombre = '' } = body;
      if (!orden_id) {
        return NextResponse.json({ success: false, error: 'orden_id requerido' }, { status: 400 });
      }
      const cleanDom = String(domiciliario_nombre || '').trim() || null;
      const { data: orden, error } = await supabase
        .from('pos_ordenes')
        .update({
          domiciliario_nombre: cleanDom,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_id)
        .select('*')
        .single();
      if (error) throw error;
      void syncCrmOrderLifecycle(
        orden_id,
        {
          canal_ejecucion_pos: 'DOMICILIO',
          domiciliario_asignado: cleanDom,
          estado_operativo: 'EN_RUTA_DOMICILIO',
        },
        cleanDom ? `Domiciliario asignado en POS: ${cleanDom}.` : undefined,
        cajeroNombre
      );
      return NextResponse.json({ success: true, orden });
    }

    // 18B. Tomar un Pedido CRM en Caja POS (con lock multi-caja)
    if (action === 'TOMAR_PEDIDO_CRM_EN_CAJA') {
      invalidateCrmPedidosCache();
      const { pedido_id } = body;
      if (!pedido_id) {
        return NextResponse.json({ success: false, error: 'pedido_id requerido' }, { status: 400 });
      }
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_tomar_pedido_crm_en_caja', {
        p_pedido_id: pedido_id,
        p_caja_id: body.caja_id || null,
        p_caja_nombre: cajaNombre,
        p_cajero_nombre: cajeroNombre,
        p_sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
      });
      if (rpcErr) {
        const isLock = /CONFLICT_LOCK/i.test(String(rpcErr.message || ''));
        return NextResponse.json(
          { success: false, error: rpcErr.message },
          { status: isLock ? 409 : 400 }
        );
      }
      return NextResponse.json({
        success: true,
        orden: rpcRes?.orden || null,
        items: rpcRes?.items || [],
        reopened: Boolean(rpcRes?.reopened),
      });
    }

    // 19. Unir dos mesas ocupadas (RPC 1-roundtrip con fallback)
    if (action === 'UNIR_MESAS') {
      const { orden_origen_id, orden_destino_id } = body;
      if (!orden_origen_id || !orden_destino_id || orden_origen_id === orden_destino_id) {
        return NextResponse.json(
          { success: false, error: 'Debes seleccionar dos órdenes/mesas distintas para unir.' },
          { status: 400 }
        );
      }

      const { data: rpcUnir, error: rpcUnirErr } = await supabase.rpc('rpc_pos_unir_mesas', {
        p_orden_origen_id: orden_origen_id,
        p_orden_destino_id: orden_destino_id,
        p_caja_nombre: cajaNombre,
        p_cajero_nombre: cajeroNombre,
        p_fecha: todayStr,
      });
      if (!rpcUnirErr && rpcUnir && typeof rpcUnir === 'object') {
        return NextResponse.json({
          success: true,
          orden: (rpcUnir as any).orden || null,
          items: (rpcUnir as any).items || [],
        });
      }
      if (rpcUnirErr && /distintas|abiertas|encontrada/i.test(String(rpcUnirErr.message || ''))) {
        return NextResponse.json({ success: false, error: rpcUnirErr.message }, { status: 400 });
      }

      const [{ data: orig }, { data: dest }] = await Promise.all([
        supabase.from('pos_ordenes').select('*').eq('id', orden_origen_id).single(),
        supabase.from('pos_ordenes').select('*').eq('id', orden_destino_id).single(),
      ]);

      if (!orig || !dest) {
        return NextResponse.json({ success: false, error: 'Orden de origen o destino no encontrada.' }, { status: 404 });
      }
      if (orig.estado === 'FACTURADA' || orig.estado === 'ANULADA' || dest.estado === 'FACTURADA' || dest.estado === 'ANULADA') {
        return NextResponse.json({ success: false, error: 'Solo se pueden unir mesas con cuentas abiertas.' }, { status: 400 });
      }

      // Mover ítems activos hacia la orden destino
      await supabase
        .from('pos_orden_items')
        .update({ orden_id: orden_destino_id })
        .eq('orden_id', orden_origen_id)
        .neq('estado_comanda', 'ANULADO');

      // Mover pagos parciales hacia la orden destino renumerando
      const [{ data: pagosDest }, { data: pagosOrig }] = await Promise.all([
        supabase.from('pos_orden_pagos').select('id, numero_pago').eq('orden_id', orden_destino_id).order('numero_pago', { ascending: true }),
        supabase.from('pos_orden_pagos').select('id').eq('orden_id', orden_origen_id).order('numero_pago', { ascending: true }),
      ]);
      let nextPagoNum = (pagosDest?.length || 0) + 1;
      for (const po of pagosOrig || []) {
        await supabase
          .from('pos_orden_pagos')
          .update({ orden_id: orden_destino_id, numero_pago: nextPagoNum++ })
          .eq('id', po.id);
      }

      // Cerrar orden origen como unida y liberar su mesa
      await supabase
        .from('pos_ordenes')
        .update({
          estado: 'ANULADA',
          cancelado_motivo: `Unida con ${dest.mesa_numero ? `Mesa ${dest.mesa_numero}` : dest.consecutivo} (${dest.consecutivo})`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orden_origen_id);

      if (orig.mesa_numero || orig.canal_venta === 'SALON_MESA') {
        await supabase
          .from('pos_mesas')
          .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
          .or(`orden_activa_id.eq.${orden_origen_id}${orig.mesa_numero ? `,numero.eq.${orig.mesa_numero}` : ''}`);
      }

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: todayStr,
        caja_nombre: cajaNombre,
        caja_id: body.caja_id || null,
        sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
        usuario_cajero: cajeroNombre,
        tipo_alerta: 'UNION_MESAS',
        nivel_riesgo: 'BAJO',
        orden_consecutivo: dest.consecutivo,
        mesa_numero: dest.mesa_numero,
        valor_afectado: Number(orig.gran_total || 0),
        descripcion: `${cajeroNombre} unió ${orig.mesa_numero ? `Mesa ${orig.mesa_numero}` : orig.consecutivo} dentro de ${dest.mesa_numero ? `Mesa ${dest.mesa_numero}` : dest.consecutivo}.`,
      });

      const recalc = await recalcularTotalesOrden(orden_destino_id);
      return NextResponse.json({ success: true, ...(recalc || {}) });
    }

    // 19B. Unir una mesa contigua al mismo ticket (ambas quedan ocupadas por el mismo ticket sin mesas en medio)
    if (action === 'UNIR_MESA_CONTIGUA') {
      const { orden_id, mesa_contigua_numero } = body;
      const targetNum = Number(mesa_contigua_numero);
      if (!orden_id || !targetNum) {
        return NextResponse.json(
          { success: false, error: 'orden_id y mesa_contigua_numero requeridos.' },
          { status: 400 }
        );
      }

      const [{ data: ord }, { data: allMesas }] = await Promise.all([
        supabase.from('pos_ordenes').select('*').eq('id', orden_id).single(),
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

      // Si la mesa contigua tenía otra orden abierta, fusionar ítems/pagos hacia orden_id
      if (candidate.occupiedByOtherOrder && candidate.mesa.orden_activa_id) {
        const otherOrdId = candidate.mesa.orden_activa_id;
        const { data: otherOrd } = await supabase.from('pos_ordenes').select('*').eq('id', otherOrdId).single();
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

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: todayStr,
        caja_nombre: cajaNombre,
        caja_id: body.caja_id || null,
        sesion_caja_id: body.sesion_caja_id || body.sesion_id || null,
        usuario_cajero: cajeroNombre,
        tipo_alerta: 'UNION_MESA_CONTIGUA',
        nivel_riesgo: 'BAJO',
        orden_consecutivo: ord.consecutivo,
        mesa_numero: nextNums[0],
        valor_afectado: Number(ord.gran_total || 0),
        descripcion: `${cajeroNombre} unió la Mesa ${targetNum} al ticket ${ord.consecutivo} (Mesas: ${nextNums.join(' + ')}).`,
      });

      const recalc = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, ...(recalc || {}) });
    }

    // 19C. Separar una mesa extrema de un bloque de mesas contiguas unidas
    if (action === 'SEPARAR_MESA_CONTIGUA') {
      const { orden_id, mesa_numero_separar } = body;
      const detachNum = Number(mesa_numero_separar);
      if (!orden_id || !detachNum) {
        return NextResponse.json({ success: false, error: 'orden_id y mesa_numero_separar requeridos.' }, { status: 400 });
      }

      const [{ data: ord }, { data: allMesas }] = await Promise.all([
        supabase.from('pos_ordenes').select('*').eq('id', orden_id).single(),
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

      const recalc = await recalcularTotalesOrden(orden_id);
      return NextResponse.json({ success: true, ...(recalc || {}) });
    }

    // 20. Configurar Plato Compuesto / Menú del Día (grupos y opciones)
    if (action === 'GUARDAR_COMPUESTO_PRODUCTO') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const { producto_id, es_compuesto = true, precio_editable_pos = false, grupos = [] } = body;
      if (!producto_id) {
        return NextResponse.json({ success: false, error: 'producto_id requerido' }, { status: 400 });
      }

      await supabase
        .from('productos_venta')
        .update({
          es_compuesto: Boolean(es_compuesto),
          precio_editable_pos: Boolean(precio_editable_pos),
          updated_at: new Date().toISOString(),
        })
        .eq('id', producto_id);

      // Reemplazar grupos y opciones limpiamente (CASCADE borra opciones anteriores)
      await supabase.from('pos_producto_grupos').delete().eq('producto_id', producto_id);

      if (Boolean(es_compuesto) && Array.isArray(grupos)) {
        for (let gIdx = 0; gIdx < grupos.length; gIdx++) {
          const g = grupos[gIdx];
          if (!g?.nombre || !String(g.nombre).trim()) continue;
          const { data: createdGrupo, error: gErr } = await supabase
            .from('pos_producto_grupos')
            .insert({
              producto_id,
              nombre: String(g.nombre).trim(),
              orden: Number(g.orden ?? gIdx + 1),
              obligatorio: g.obligatorio !== false,
              min_selecciones: Number(g.min_selecciones ?? 1),
              max_selecciones: Number(g.max_selecciones ?? 1),
            })
            .select('*')
            .single();
          if (gErr) throw gErr;

          if (createdGrupo && Array.isArray(g.opciones) && g.opciones.length > 0) {
            const opsInsert = g.opciones
              .filter((o: any) => o?.nombre && String(o.nombre).trim())
              .map((o: any, oIdx: number) => ({
                grupo_id: createdGrupo.id,
                producto_ref_id: o.producto_ref_id || null,
                insumo_ref_id: o.insumo_ref_id || null,
                nombre: String(o.nombre).trim(),
                precio_adicional: Math.max(0, Math.round(Number(o.precio_adicional || 0))),
                disponible: o.disponible !== false,
                orden: Number(o.orden ?? oIdx + 1),
              }));
            if (opsInsert.length > 0) {
              const { error: oErr } = await supabase
                .from('pos_producto_grupo_opciones')
                .insert(opsInsert);
              if (oErr) throw oErr;
            }
          }
        }
      }

      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true });
    }


    // 20B. Configurar sugerencias del Menú del Día en productos_venta (Proteína, Principio, Sopa)
    if (action === 'GUARDAR_SUGERENCIA_MENU_DIA') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const items = Array.isArray(body.items)
        ? body.items
        : body.producto_id
          ? [{ producto_id: body.producto_id, paso_menu_dia: body.paso_menu_dia ?? null, orden_menu_dia: body.orden_menu_dia ?? 100 }]
          : [];
      if (items.length === 0) {
        return NextResponse.json({ success: false, error: 'Se requiere al menos un producto a configurar.' }, { status: 400 });
      }
      for (const it of items) {
        if (!it?.producto_id) continue;
        const paso = ['PROTEINA', 'PRINCIPIO', 'SOPA'].includes(String(it.paso_menu_dia || '').toUpperCase())
          ? String(it.paso_menu_dia).toUpperCase()
          : null;
        await supabase
          .from('productos_venta')
          .update({
            paso_menu_dia: paso,
            orden_menu_dia: Number(it.orden_menu_dia ?? 100),
            updated_at: new Date().toISOString(),
          })
          .eq('id', it.producto_id);
      }
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true });
    }

    // 20C. Guardar opciones rápidas de Menú del Día (Principios con recargo y Sopas con recargo) en empresa_config
    if (action === 'GUARDAR_OPCIONES_MENU_DIA') {
      const denied = requireManagerRole();
      if (denied) return denied;
      const hasPrincipioDetalles = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_detalles');
      const hasPrincipio = Object.prototype.hasOwnProperty.call(body, 'opciones_principio_menu');
      const hasSopa = Object.prototype.hasOwnProperty.call(body, 'opciones_sopa_menu');

      if (!hasPrincipioDetalles && !hasPrincipio && !hasSopa) {
        return NextResponse.json(
          { success: false, error: 'Se requiere opciones_principio_detalles, opciones_principio_menu u opciones_sopa_menu.' },
          { status: 400 }
        );
      }

      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (hasPrincipioDetalles) {
        const detalles = normalizeOpcionesPrincipioDetalle(body.opciones_principio_detalles);
        patch.opciones_principio_detalles = detalles;
        patch.opciones_principio_menu = detalles.map((d) => d.nombre);
      } else if (hasPrincipio) {
        const detalles = normalizeOpcionesPrincipioDetalle(null, body.opciones_principio_menu);
        patch.opciones_principio_detalles = detalles;
        patch.opciones_principio_menu = detalles.map((d) => d.nombre);
      }
      if (hasSopa) {
        patch.opciones_sopa_menu = normalizeOpcionesSopaMenu(body.opciones_sopa_menu);
      }

      const { data: updatedEmpresa, error: empErr } = await supabase
        .from('empresa_config')
        .update(patch)
        .eq('id', 1)
        .select('*')
        .single();

      if (empErr) {
        return NextResponse.json({ success: false, error: empErr.message }, { status: 500 });
      }

      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({
        success: true,
        empresa: normalizeEmpresaConfig(updatedEmpresa),
      });
    }

    // 20D. Guardar configuración de grupo de 3 niveles (Productos -> Categorías -> Opciones)
    if (action === 'GUARDAR_GRUPO_CONFIGURABLE') {
      const denied = requireManagerRole();
      if (denied) return denied;

      const {
        producto_id,
        crear_nuevo,
        es_compuesto = true,
        es_grupo_menu_dia = false,
        modo_precio = 'PRECIO_PLATO_BASE',
        grupos = [],
      } = body;

      if (modo_precio !== 'PRECIO_PLATO_BASE' && modo_precio !== 'PRECIO_OPCION_PRINCIPAL') {
        return NextResponse.json(
          { success: false, error: 'modo_precio inválido.' },
          { status: 400 }
        );
      }

      const nowIso = new Date().toISOString();
      let targetProductoId = producto_id ? String(producto_id).trim() : '';

      if (!targetProductoId && crear_nuevo && typeof crear_nuevo === 'object') {
        const nombreNuevo = String(crear_nuevo.nombre || '').trim();
        const codigoNuevo = String(crear_nuevo.codigo || '').trim();
        const precioTotal = Math.max(0, Math.round(Number(crear_nuevo.precio_total ?? 0)));
        const tarifa = Number(crear_nuevo.tarifa_impoconsumo ?? 8);
        const categoria = String(crear_nuevo.categoria || 'PLATOS').trim() || 'PLATOS';

        if (!nombreNuevo || !codigoNuevo) {
          return NextResponse.json(
            { success: false, error: 'nombre y codigo son requeridos en crear_nuevo.' },
            { status: 400 }
          );
        }

        const precioNeto = tarifa > 0 ? Math.round(precioTotal / (1 + tarifa / 100)) : precioTotal;
        const impoconsumo = Math.max(0, precioTotal - precioNeto);

        const { data: insertedProd, error: insProdErr } = await supabase
          .from('productos_venta')
          .insert({
            codigo: codigoNuevo,
            nombre: nombreNuevo,
            categoria,
            precio_total: precioTotal,
            precio_neto: precioNeto,
            impoconsumo,
            tarifa_impoconsumo: tarifa,
            tarifa_iva: 0,
            activo: true,
            requiere_comanda: true,
            es_compuesto: Boolean(es_compuesto),
            es_grupo_menu_dia: Boolean(es_grupo_menu_dia),
            modo_precio,
            updated_at: nowIso,
          })
          .select('id')
          .single();

        if (insProdErr || !insertedProd?.id) {
          return NextResponse.json(
            { success: false, error: insProdErr?.message || 'Error creando producto grupo.' },
            { status: 500 }
          );
        }
        targetProductoId = String(insertedProd.id);
      } else if (targetProductoId) {
        const { data: existingProd, error: findErr } = await supabase
          .from('productos_venta')
          .select('id')
          .eq('id', targetProductoId)
          .maybeSingle();
        if (findErr || !existingProd) {
          return NextResponse.json(
            { success: false, error: 'Producto de grupo no encontrado.' },
            { status: 404 }
          );
        }

        const { error: updProdErr } = await supabase
          .from('productos_venta')
          .update({
            es_compuesto: Boolean(es_compuesto),
            es_grupo_menu_dia: Boolean(es_grupo_menu_dia),
            modo_precio,
            updated_at: nowIso,
          })
          .eq('id', targetProductoId);

        if (updProdErr) {
          return NextResponse.json(
            { success: false, error: updProdErr.message },
            { status: 500 }
          );
        }
      } else {
        return NextResponse.json(
          { success: false, error: 'Se requiere producto_id o crear_nuevo.' },
          { status: 400 }
        );
      }

      // Reemplazar categorías y opciones del producto
      const { data: oldGroups } = await supabase
        .from('pos_producto_grupos')
        .select('id')
        .eq('producto_id', targetProductoId);

      const oldGroupIds = (oldGroups || []).map((g: { id: string }) => g.id).filter(Boolean);
      if (oldGroupIds.length > 0) {
        await supabase.from('pos_producto_grupo_opciones').delete().in('grupo_id', oldGroupIds);
        await supabase.from('pos_producto_grupos').delete().eq('producto_id', targetProductoId);
      }

      const incomingGroups = Array.isArray(grupos) ? (grupos as Array<Record<string, unknown>>) : [];
      for (let gIdx = 0; gIdx < incomingGroups.length; gIdx++) {
        const grp = incomingGroups[gIdx];
        const grpNombre = String(grp?.nombre || '').trim();
        if (!grpNombre) continue;

        const { data: insertedGrp, error: insGrpErr } = await supabase
          .from('pos_producto_grupos')
          .insert({
            producto_id: targetProductoId,
            nombre: grpNombre,
            orden: Number(grp.orden ?? gIdx + 1),
            obligatorio: grp.obligatorio !== false,
            min_selecciones: Math.max(0, Number(grp.min_selecciones ?? 1)),
            max_selecciones: Math.max(1, Number(grp.max_selecciones ?? 1)),
            es_paso_precio_principal: Boolean(grp.es_paso_precio_principal),
          })
          .select('id')
          .single();

        if (insGrpErr || !insertedGrp?.id) {
          return NextResponse.json(
            { success: false, error: insGrpErr?.message || 'Error guardando categoría de grupo.' },
            { status: 500 }
          );
        }

        const incomingOpts = Array.isArray(grp.opciones)
          ? (grp.opciones as Array<Record<string, unknown>>)
          : [];
        const optRows = incomingOpts
          .map((op, oIdx) => ({
            grupo_id: insertedGrp.id,
            producto_ref_id: op.producto_ref_id ? String(op.producto_ref_id) : null,
            insumo_ref_id: op.insumo_ref_id ? String(op.insumo_ref_id) : null,
            nombre: String(op.nombre || '').trim(),
            codigo_rapido: op.codigo_rapido ? String(op.codigo_rapido).trim() : null,
            precio_adicional: Math.max(0, Math.round(Number(op.precio_adicional ?? 0))),
            disponible: op.disponible !== false,
            orden: Number(op.orden ?? oIdx + 1),
          }))
          .filter((r) => r.nombre.length > 0);

        if (optRows.length > 0) {
          const { error: insOptErr } = await supabase
            .from('pos_producto_grupo_opciones')
            .insert(optRows);
          if (insOptErr) {
            return NextResponse.json(
              { success: false, error: insOptErr.message },
              { status: 500 }
            );
          }
        }
      }

      // Tocar updated_at nuevamente para garantizar incremento de catalog_version
      await supabase
        .from('productos_venta')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', targetProductoId);

      // Espejo en empresa_config cuando se edita el grupo raíz MENÚ DEL DÍA
      if (Boolean(es_grupo_menu_dia)) {
        const principioGrp = incomingGroups.find((g) =>
          String(g?.nombre || '').toUpperCase().includes('PRINCIPIO')
        );
        const sopaGrp = incomingGroups.find((g) =>
          String(g?.nombre || '').toUpperCase().includes('SOPA')
        );

        const empPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (principioGrp && Array.isArray(principioGrp.opciones)) {
          const rawPrincipios = (principioGrp.opciones as Array<Record<string, unknown>>)
            .filter(
              (o) =>
                o.disponible !== false &&
                String(o.nombre || '').trim().toLowerCase() !== 'sin principio'
            )
            .map((o) => ({
              nombre: String(o.nombre || '').trim(),
              recargo: Math.max(0, Math.round(Number(o.precio_adicional ?? 0))),
            }));
          const detalles = normalizeOpcionesPrincipioDetalle(rawPrincipios);
          empPatch.opciones_principio_detalles = detalles;
          empPatch.opciones_principio_menu = detalles.map((d) => d.nombre);
        }
        if (sopaGrp && Array.isArray(sopaGrp.opciones)) {
          const rawSopas = (sopaGrp.opciones as Array<Record<string, unknown>>)
            .filter(
              (o) =>
                o.disponible !== false &&
                String(o.nombre || '').trim().toLowerCase() !== 'sin sopa'
            )
            .map((o) => ({
              nombre: String(o.nombre || '').trim(),
              recargo: Math.max(0, Math.round(Number(o.precio_adicional ?? 0))),
            }));
          empPatch.opciones_sopa_menu = normalizeOpcionesSopaMenu(rawSopas);
        }

        await supabase.from('empresa_config').update(empPatch).eq('id', 1);
      }

      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, producto_id: targetProductoId });
    }

    // 20E. Convertir plato existente en grupo o revertirlo sin alterar precio/código
    if (action === 'CONVERTIR_O_REVERTIR_GRUPO') {
      const denied = requireManagerRole();
      if (denied) return denied;

      const { producto_id, es_compuesto = true, modo_precio } = body;
      if (!producto_id) {
        return NextResponse.json(
          { success: false, error: 'producto_id es requerido.' },
          { status: 400 }
        );
      }

      const { data: existingProd, error: findErr } = await supabase
        .from('productos_venta')
        .select('id, es_grupo_menu_dia')
        .eq('id', String(producto_id))
        .maybeSingle();

      if (findErr || !existingProd) {
        return NextResponse.json(
          { success: false, error: 'Producto no encontrado.' },
          { status: 404 }
        );
      }

      if (existingProd.es_grupo_menu_dia && !Boolean(es_compuesto)) {
        return NextResponse.json(
          { success: false, error: 'El grupo raíz MENÚ DEL DÍA no puede revertirse.' },
          { status: 400 }
        );
      }

      const patch: Record<string, unknown> = {
        es_compuesto: Boolean(es_compuesto),
        updated_at: new Date().toISOString(),
      };
      if (modo_precio === 'PRECIO_PLATO_BASE' || modo_precio === 'PRECIO_OPCION_PRINCIPAL') {
        patch.modo_precio = modo_precio;
      }

      const { data: updatedProd, error: updErr } = await supabase
        .from('productos_venta')
        .update(patch)
        .eq('id', String(producto_id))
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
      }

      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, producto: updatedProd });
    }


    // 21. Cola de Impresión Remota (para Comanderos vía 4G / Nube)
    if (action === 'ENCOLAR_IMPRESION_COMANDA') {
      const { orden_id = null, estacion = 'COCINA', printer_ip = null, contenido_escpos = '', job_key = null } = body;
      const cleanContent = String(contenido_escpos || '').trim();
      if (!cleanContent) {
        return NextResponse.json({ success: false, error: 'contenido_escpos requerido' }, { status: 400 });
      }
      const cleanJobKey = job_key ? String(job_key).trim() : null;
      if (cleanJobKey) {
        const { data: existingJob } = await supabase
          .from('pos_cola_impresion')
          .select('id')
          .eq('job_key', cleanJobKey)
          .maybeSingle();
        if (existingJob?.id) {
          return NextResponse.json({ success: true, id: existingJob.id, deduplicated: true });
        }
      }
      const { data: inserted, error: insErr } = await supabase
        .from('pos_cola_impresion')
        .insert({
          fecha: todayStr,
          orden_id: orden_id || null,
          estacion: String(estacion || 'COCINA'),
          printer_ip: printer_ip || null,
          contenido_escpos: cleanContent,
          job_key: cleanJobKey,
          creado_por: cajeroNombre || 'Comandero 4G',
          estado: 'PENDIENTE',
        })
        .select('id')
        .single();
      if (insErr) throw insErr;
      return NextResponse.json({ success: true, id: inserted?.id });
    }

    if (action === 'CONFIRMAR_IMPRESION_REMOTA') {
      const singularId =
        typeof body.id === 'string' && body.id.trim() ? [body.id.trim()] : [];
      const arrIds = Array.isArray(body.ids)
        ? body.ids.filter((id: unknown) => typeof id === 'string' && id.trim())
        : [];
      const ids = Array.from(new Set([...arrIds, ...singularId]));
      if (ids.length > 0) {
        await supabase
          .from('pos_cola_impresion')
          .update({ estado: 'IMPRESO' })
          .in('id', ids);
      }
      return NextResponse.json({ success: true, confirmed: ids.length });
    }

    // 22. Sincronización por Lotes Outbox desde Nodo Maestro Local (:4545)
    if (action === 'SYNC_OUTBOX_BATCH') {
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 25) : [];
      const ackedOpIds: string[] = [];
      const failedOps: Array<{ op_id: string; status?: number; error: string }> = [];
      const skippedOps: Array<{ op_id: string; reason: string; entity: string }> = [];
      const idMap: Record<string, string> = {};
      const blockedEntities = new Set<string>();

      const batchStartedAtMs = Date.now();
      const BATCH_TIME_BUDGET_MS = Math.min(
        6000,
        Math.max(2500, Number(body.time_budget_ms) || 4500)
      );
      let processedCount = 0;
      let budgetStopped = false;

      const internalUrl = request.url;
      const forwardHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authHdr) forwardHeaders['Authorization'] = authHdr;
      const cookieHdr = request.headers.get('cookie');
      if (cookieHdr) forwardHeaders['cookie'] = cookieHdr;

      for (const rawOp of ops) {
        if (processedCount > 0 && Date.now() - batchStartedAtMs >= BATCH_TIME_BUDGET_MS) {
          budgetStopped = true;
          break;
        }
        processedCount += 1;
        if (!rawOp || typeof rawOp !== 'object' || !rawOp.action) continue;
        const opId = String(rawOp.op_id || '');
        const normalizedOpAction = normalizePosActionAlias(String(rawOp.action || ''));
        const resolvedOp: Record<string, unknown> = {
          ...rawOp,
          action: normalizedOpAction,
          __from_outbox_batch: true,
        };

        // Remapear IDs de órdenes, items, sesiones, clientes e insumos usando idMap acumulado en el lote
        for (const field of [
          'orden_id',
          'temp_orden_id',
          'orden_origen_id',
          'orden_destino_id',
          'item_id',
          'sesion_caja_id',
          'sesion_id',
          'temp_sesion_id',
          'cliente_id',
          'temp_cliente_id',
          'insumo_id',
          'temp_insumo_id',
        ]) {
          const val = resolvedOp[field];
          if (typeof val === 'string' && idMap[val]) {
            resolvedOp[field] = idMap[val];
          }
        }
        if (typeof rawOp.temp_orden_id === 'string' && idMap[rawOp.temp_orden_id]) {
          resolvedOp.orden_id = idMap[rawOp.temp_orden_id];
        }
        if (typeof rawOp.temp_sesion_id === 'string' && idMap[rawOp.temp_sesion_id]) {
          resolvedOp.sesion_id = idMap[rawOp.temp_sesion_id];
          resolvedOp.sesion_caja_id = idMap[rawOp.temp_sesion_id];
        }
        if (typeof rawOp.temp_cliente_id === 'string' && idMap[rawOp.temp_cliente_id]) {
          resolvedOp.cliente_id = idMap[rawOp.temp_cliente_id];
        }
        if (typeof rawOp.temp_insumo_id === 'string' && idMap[rawOp.temp_insumo_id]) {
          resolvedOp.insumo_id = idMap[rawOp.temp_insumo_id];
        }
        if (Array.isArray(resolvedOp.items_detalle)) {
          resolvedOp.items_detalle = resolvedOp.items_detalle.map((item) => {
            if (!item || typeof item !== 'object') return item;
            const itemObj = item as Record<string, unknown>;
            const insId = itemObj.insumo_id;
            if (typeof insId === 'string' && insId && idMap[insId]) {
              return { ...itemObj, insumo_id: idMap[insId] };
            }
            return itemObj;
          });
        }

        // Freno de dependencia por entidad: comprobar `dependencyKeys`, pero bloquear solo `blockingKeys`
        // (evita que 1 orden fallida envenene `sesion:<id>` y congele otras órdenes del mismo lote).
        const dependencyKeys = Array.from(
          new Set([
            ...extractOutboxDependencyKeys(rawOp as Record<string, unknown>),
            ...extractOutboxDependencyKeys(resolvedOp),
          ])
        );
        const blockingKeys = Array.from(
          new Set([
            ...extractOutboxBlockingKeys(rawOp as Record<string, unknown>),
            ...extractOutboxBlockingKeys(resolvedOp),
          ])
        );
        const blockedBy = dependencyKeys.find((k) => blockedEntities.has(k));
        if (blockedBy) {
          skippedOps.push({
            op_id: opId,
            entity: blockedBy,
            reason: `Omitida por dependencia bloqueada (${blockedBy})`,
          });
          continue;
        }

        try {
          if (String(resolvedOp.action || '') !== 'ABRIR_TURNO_CAJA') {
            const sesRec = await ensureOutboxSessionReconciled(supabase, resolvedOp, {
              cajaNombre,
              cajeroNombre,
              todayStr,
              reqSession,
            });
            if (sesRec && sesRec.remapped) {
              idMap[sesRec.originalId] = sesRec.sesionId;
              if (resolvedOp.sesion_caja_id === sesRec.originalId) {
                resolvedOp.sesion_caja_id = sesRec.sesionId;
              }
              if (resolvedOp.sesion_id === sesRec.originalId) {
                resolvedOp.sesion_id = sesRec.sesionId;
              }
            }
          }
          const subReq = new NextRequest(internalUrl, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify(resolvedOp),
          });
          const subRes = await POST(subReq);
          const subData = await subRes.json().catch(() => ({}));
          if (subRes.ok && subData?.success !== false) {
            if (opId) ackedOpIds.push(opId);
            const resolvedActionUpper = String(resolvedOp.action || '').trim().toUpperCase();
            if (subData?.orden?.id) {
              const newOrdId = String(subData.orden.id);
              if (resolvedActionUpper === 'FACTURAR_SUBCUENTA_ORDEN') {
                // Blindaje crítico: jamás sobrescribir idMap[rawOp.orden_origen_id].
                if (typeof rawOp.sub_orden_id === 'string' && rawOp.sub_orden_id) {
                  idMap[rawOp.sub_orden_id] = newOrdId;
                }
              } else {
                if (typeof rawOp.temp_orden_id === 'string' && rawOp.temp_orden_id) {
                  idMap[rawOp.temp_orden_id] = newOrdId;
                }
                if (typeof rawOp.orden_id === 'string' && rawOp.orden_id) {
                  idMap[rawOp.orden_id] = newOrdId;
                }
              }
            }
            if (subData?.sesion?.id) {
              const newSesId = String(subData.sesion.id);
              if (typeof rawOp.temp_sesion_id === 'string' && rawOp.temp_sesion_id) {
                idMap[rawOp.temp_sesion_id] = newSesId;
              }
              if (typeof rawOp.sesion_id === 'string' && rawOp.sesion_id) {
                idMap[rawOp.sesion_id] = newSesId;
              }
            }
            if (subData?.cliente?.id) {
              const newCliId = String(subData.cliente.id);
              if (typeof rawOp.temp_cliente_id === 'string' && rawOp.temp_cliente_id) {
                idMap[rawOp.temp_cliente_id] = newCliId;
              }
              if (typeof rawOp.id === 'string' && rawOp.id) {
                idMap[rawOp.id] = newCliId;
              }
              if (typeof rawOp.cliente_id === 'string' && rawOp.cliente_id) {
                idMap[rawOp.cliente_id] = newCliId;
              }
            }
            if (subData?.insumo?.id) {
              const newInsId = String(subData.insumo.id);
              if (typeof rawOp.temp_insumo_id === 'string' && rawOp.temp_insumo_id) {
                idMap[rawOp.temp_insumo_id] = newInsId;
              }
              if (typeof rawOp.id === 'string' && rawOp.id) {
                idMap[rawOp.id] = newInsId;
              }
              if (typeof rawOp.insumo_id === 'string' && rawOp.insumo_id) {
                idMap[rawOp.insumo_id] = newInsId;
              }
            }
          } else {
            for (const k of blockingKeys) blockedEntities.add(k);
            failedOps.push({
              op_id: opId,
              status: subRes.status,
              error: String(subData?.error || `HTTP ${subRes.status}`),
            });
          }
        } catch (batchErr: any) {
          for (const k of blockingKeys) blockedEntities.add(k);
          failedOps.push({ op_id: opId, error: batchErr?.message || 'Error en lote outbox' });
        }
      }

      return NextResponse.json({
        success: true,
        ackedOpIds,
        failedOps,
        skippedOps,
        idMap,
        partialBatch: budgetStopped,
        deferredCount: Math.max(0, ops.length - processedCount),
      });
    }

    // 23. Gestión de Clientes POS (CREAR_CLIENTE_POS / ACTUALIZAR_CLIENTE_POS / ELIMINAR_CLIENTE_POS)
    if (
      action === 'CREAR_CLIENTE_POS' ||
      action === 'ACTUALIZAR_CLIENTE_POS' ||
      action === 'ELIMINAR_CLIENTE_POS'
    ) {
      const fromOutboxBatch = Boolean(body.__from_outbox_batch);
      const calcClientePortfolio = async (target: {
        id: string;
        nombre?: string | null;
        telefono?: string | null;
        telefono_normalizado?: string | null;
      }): Promise<{ saldo: number; movCount: number; ordCount: number }> => {
        const targetTelNorm = normalizePhoneDigits(
          target.telefono_normalizado || target.telefono
        );
        const targetNameNorm = String(target.nombre || '').trim().toLowerCase();

        const [{ data: movsById }, { data: allMovsFallback }, { count: ordCount }] =
          await Promise.all([
            supabase
              .from('pos_creditos_movimientos')
              .select('id, tipo, monto, cliente_id, cliente_nombre, cliente_telefono')
              .eq('cliente_id', target.id),
            supabase
              .from('pos_creditos_movimientos')
              .select('id, tipo, monto, cliente_id, cliente_nombre, cliente_telefono')
              .is('cliente_id', null),
            supabase
              .from('pos_ordenes')
              .select('id', { count: 'exact', head: true })
              .eq('cliente_id', target.id),
          ]);

        const matchedMovs: any[] = [...(movsById || [])];
        for (const m of allMovsFallback || []) {
          const mTel = normalizePhoneDigits(m.cliente_telefono);
          const mNom = String(m.cliente_nombre || '').trim().toLowerCase();
          if (
            (targetTelNorm.length >= 7 && mTel === targetTelNorm) ||
            (targetNameNorm.length >= 2 && mNom === targetNameNorm)
          ) {
            matchedMovs.push(m);
          }
        }

        let saldo = 0;
        for (const m of matchedMovs) {
          const absMonto = Math.abs(Number(m.monto || 0));
          if (m.tipo === 'CARGO_CREDITO' || m.tipo === 'REVERSO_ABONO') saldo += absMonto;
          else if (m.tipo === 'ABONO') saldo -= absMonto;
        }
        return {
          saldo: Math.max(0, Math.round(saldo)),
          movCount: matchedMovs.length,
          ordCount: Number(ordCount || 0),
        };
      };

      const CLIENTE_SELECT_COLS =
        'id, nombre, telefono, telefono_normalizado, direccion, barrio, notas, activo, etiqueta, total_pedidos, total_comprado, ultima_compra_at, updated_at';

      if (action === 'CREAR_CLIENTE_POS') {
        const val = validatePosClienteInput({
          nombre: body.nombre,
          telefono: body.telefono,
          direccion: body.direccion,
          notas: body.notas,
        });
        if (!val.valid) {
          return NextResponse.json(
            { success: false, code: 'VALIDATION_ERROR', error: val.error },
            { status: 400 }
          );
        }

        const requestedIdRaw = String(body.id || body.cliente_id || body.temp_cliente_id || '').trim();
        const canonicalId = isValidUuidV4(requestedIdRaw) ? requestedIdRaw.toLowerCase() : null;

        // 1) Idempotencia por UUID v4 offline
        if (canonicalId) {
          const { data: existingById } = await supabase
            .from('pos_clientes')
            .select(CLIENTE_SELECT_COLS)
            .eq('id', canonicalId)
            .maybeSingle();
          if (existingById) {
            return NextResponse.json({
              success: true,
              idempotent: true,
              cliente: existingById,
            });
          }
        }

        // 2) Unicidad por telefono_normalizado
        const { data: existingByPhone } = await supabase
          .from('pos_clientes')
          .select(CLIENTE_SELECT_COLS)
          .eq('telefono_normalizado', val.telefono_normalizado)
          .maybeSingle();
        if (existingByPhone) {
          if (fromOutboxBatch) {
            return NextResponse.json({
              success: true,
              reconciled: true,
              code: 'DUPLICATE_PHONE',
              cliente: existingByPhone,
            });
          }
          return NextResponse.json(
            {
              success: false,
              code: 'DUPLICATE_PHONE',
              existingClienteNombre: existingByPhone.nombre,
              existingClienteId: existingByPhone.id,
              error: `El teléfono ${val.telefono} ya está registrado para "${existingByPhone.nombre}".`,
            },
            { status: 409 }
          );
        }

        const insertPayload: Record<string, unknown> = {
          ...(canonicalId ? { id: canonicalId } : {}),
          nombre: val.nombre,
          telefono: val.telefono,
          telefono_normalizado: val.telefono_normalizado,
          direccion: val.direccion,
          barrio: String(body.barrio || '').trim(),
          notas: val.notas,
          etiqueta: String(body.etiqueta || 'POS').trim() || 'POS',
          activo: true,
        };

        const { data: created, error: insErr } = await supabase
          .from('pos_clientes')
          .insert(insertPayload)
          .select(CLIENTE_SELECT_COLS)
          .single();

        if (insErr) {
          // Carrera concurrente por constraint 23505 en telefono_normalizado
          if ((insErr as any)?.code === '23505') {
            const { data: dupRow } = await supabase
              .from('pos_clientes')
              .select(CLIENTE_SELECT_COLS)
              .eq('telefono_normalizado', val.telefono_normalizado)
              .maybeSingle();
            if (fromOutboxBatch && dupRow) {
              return NextResponse.json({
                success: true,
                reconciled: true,
                code: 'DUPLICATE_PHONE',
                cliente: dupRow,
              });
            }
            return NextResponse.json(
              {
                success: false,
                code: 'DUPLICATE_PHONE',
                existingClienteNombre: dupRow?.nombre || null,
                error: dupRow?.nombre
                  ? `El teléfono ${val.telefono} ya está registrado para "${dupRow.nombre}".`
                  : 'Ya existe un cliente registrado con ese teléfono.',
              },
              { status: 409 }
            );
          }
          throw insErr;
        }

        await bumpPosCatalogVersion(supabase);
        return NextResponse.json({ success: true, cliente: created });
      }

      if (action === 'ACTUALIZAR_CLIENTE_POS') {
        const targetId = String(body.id || body.cliente_id || '').trim();
        if (!targetId) {
          return NextResponse.json(
            { success: false, error: 'Falta id del cliente.' },
            { status: 400 }
          );
        }

        const { data: currentCli } = await supabase
          .from('pos_clientes')
          .select(CLIENTE_SELECT_COLS)
          .eq('id', targetId)
          .maybeSingle();
        if (!currentCli) {
          return NextResponse.json(
            { success: false, error: 'Cliente no encontrado.' },
            { status: 404 }
          );
        }

        const val = validatePosClienteInput({
          nombre: body.nombre ?? currentCli.nombre,
          telefono: body.telefono ?? currentCli.telefono,
          direccion: body.direccion ?? currentCli.direccion,
          notas: body.notas ?? currentCli.notas,
        });
        if (!val.valid) {
          return NextResponse.json(
            { success: false, code: 'VALIDATION_ERROR', error: val.error },
            { status: 400 }
          );
        }

        // Verificar duplicado de teléfono contra otro cliente
        const { data: dupOther } = await supabase
          .from('pos_clientes')
          .select('id, nombre')
          .eq('telefono_normalizado', val.telefono_normalizado)
          .neq('id', targetId)
          .maybeSingle();
        if (dupOther) {
          return NextResponse.json(
            {
              success: false,
              code: 'DUPLICATE_PHONE',
              existingClienteNombre: dupOther.nombre,
              existingClienteId: dupOther.id,
              error: `El teléfono ${val.telefono} ya está registrado para "${dupOther.nombre}".`,
            },
            { status: 409 }
          );
        }

        const nextActivo = body.activo !== undefined ? Boolean(body.activo) : currentCli.activo !== false;
        if (!nextActivo && currentCli.activo !== false) {
          const portfolio = await calcClientePortfolio(currentCli);
          if (portfolio.saldo > 0) {
            return NextResponse.json(
              {
                success: false,
                code: 'PENDING_CREDIT_BALANCE',
                saldo: portfolio.saldo,
                error: 'No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera',
              },
              { status: 409 }
            );
          }
        }

        const { data: updated, error: updErr } = await supabase
          .from('pos_clientes')
          .update({
            nombre: val.nombre,
            telefono: val.telefono,
            telefono_normalizado: val.telefono_normalizado,
            direccion: val.direccion,
            barrio: body.barrio !== undefined ? String(body.barrio || '').trim() : currentCli.barrio,
            notas: val.notas,
            activo: nextActivo,
            updated_at: new Date().toISOString(),
          })
          .eq('id', targetId)
          .select(CLIENTE_SELECT_COLS)
          .single();
        if (updErr) throw updErr;

        await bumpPosCatalogVersion(supabase);
        return NextResponse.json({ success: true, cliente: updated });
      }

      if (action === 'ELIMINAR_CLIENTE_POS') {
        const targetId = String(body.id || body.cliente_id || '').trim();
        if (!targetId) {
          return NextResponse.json(
            { success: false, error: 'Falta id del cliente.' },
            { status: 400 }
          );
        }

        const { data: currentCli } = await supabase
          .from('pos_clientes')
          .select(CLIENTE_SELECT_COLS)
          .eq('id', targetId)
          .maybeSingle();
        if (!currentCli) {
          return NextResponse.json({
            success: true,
            deleted: false,
            softDeleted: false,
            idempotent: true,
          });
        }

        const portfolio = await calcClientePortfolio(currentCli);
        if (portfolio.saldo > 0) {
          return NextResponse.json(
            {
              success: false,
              code: 'PENDING_CREDIT_BALANCE',
              saldo: portfolio.saldo,
              error: 'No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera',
            },
            { status: 409 }
          );
        }

        if (portfolio.movCount > 0 || portfolio.ordCount > 0) {
          const { data: softDel, error: sdErr } = await supabase
            .from('pos_clientes')
            .update({ activo: false, updated_at: new Date().toISOString() })
            .eq('id', targetId)
            .select(CLIENTE_SELECT_COLS)
            .single();
          if (sdErr) throw sdErr;
          await bumpPosCatalogVersion(supabase);
          return NextResponse.json({
            success: true,
            deleted: false,
            softDeleted: true,
            cliente: softDel,
          });
        }

        const { error: delErr } = await supabase
          .from('pos_clientes')
          .delete()
          .eq('id', targetId);
        if (delErr) throw delErr;
        await bumpPosCatalogVersion(supabase);
        return NextResponse.json({
          success: true,
          deleted: true,
          softDeleted: false,
          clienteId: targetId,
        });
      }
    }

    return NextResponse.json({ success: false, error: 'Acción POS no reconocida' }, { status: 400 });
  } catch (err: any) {
    if (isPostgresBusinessValidationError(err)) {
      return NextResponse.json(
        {
          success: false,
          code: isEmptyActiveItemsError(err)
            ? 'ORDER_EMPTY_NO_ACTIVE_ITEMS'
            : 'BUSINESS_VALIDATION_ERROR',
          error: err?.message || 'Validación de negocio rechazada.',
        },
        { status: 422 }
      );
    }
    logger.error('post_pos_failed', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Error procesando operación POS' },
      { status: 500 }
    );
  }
}

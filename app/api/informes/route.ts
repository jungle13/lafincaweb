import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import { getColombiaDateStr } from '@/lib/dateUtils';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function authorizeAdmin(req: NextRequest) {
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const token = cookieToken || bearer || elianaHeader;
  const session = await verifyAuthToken(token);
  if (!session) return { ok: false as const, status: 401 };
  const role = normalizeSystemRole(session.role, session.username);
  if (role !== 'ADMIN') return { ok: false as const, status: 403 };
  return { ok: true as const, session, role };
}

function norm(v?: string | null): string {
  return String(v || '').trim().toLowerCase();
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authorizeAdmin(req);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.status === 401 ? 'No autenticado' : 'Acceso exclusivo para Administradores' },
        { status: auth.status }
      );
    }

    const { searchParams } = new URL(req.url);
    const hoy = getColombiaDateStr();
    const desde = (searchParams.get('desde') || hoy).slice(0, 10);
    const hasta = (searchParams.get('hasta') || desde).slice(0, 10);
    const cajaFilter = searchParams.get('caja') || 'TODAS';
    const usuarioFilter = searchParams.get('usuario') || 'TODOS';
    const turnoFilter = searchParams.get('turno') || 'TODOS';
    const metodoFilter = searchParams.get('metodo') || 'TODOS';
    const canalFilter = searchParams.get('canal') || 'TODOS';
    const tipo = searchParams.get('tipo') || 'VENTAS_DETALLADAS';
    const nivel = searchParams.get('nivel') || 'ESTANDAR';

    const supabase = getSupabase();

    const [
      { data: ordenesRaw, error: errOrd },
      { data: sesionesRaw, error: errSes },
      { data: salidasRaw },
      { data: devolucionesRaw },
      { data: auditoriaRaw },
      { data: creditosRaw },
      { data: invMovsRaw },
      { data: costeoCocinaRaw },
      { data: hojaCosteoRaw },
      { data: usuariosRaw },
      { data: cajasRaw },
      { data: plantillasRaw },
    ] = await Promise.all([
      supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .eq('estado', 'FACTURADA')
        .order('pagado_at', { ascending: true }),
      supabase
        .from('libro_caja_sesiones')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false })
        .order('numero_turno', { ascending: true }),
      supabase
        .from('libro_caja_registros')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .eq('tipo_libro', 'CAJA_MENOR')
        .order('created_at', { ascending: true }),
      supabase
        .from('pos_devoluciones')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('created_at', { ascending: true }),
      supabase
        .from('pos_auditoria_eventos')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('created_at', { ascending: false })
        .limit(500),
      supabase
        .from('pos_creditos_movimientos')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('created_at', { ascending: true }),
      supabase
        .from('pos_inventario_movimientos')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('created_at', { ascending: false })
        .limit(500),
      supabase
        .from('registros_costeo_cocina')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('created_at', { ascending: false })
        .limit(500),
      supabase
        .from('hoja_diaria_costeo')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false }),
      supabase
        .from('libro_caja_usuarios')
        .select('id, username, nombre_cajero, cargo_area, rol_sistema')
        .eq('activo', true)
        .order('nombre_cajero', { ascending: true }),
      supabase
        .from('pos_cajas')
        .select('id, nombre, tipo_terminal, es_principal, activa')
        .eq('activa', true)
        .order('nombre', { ascending: true }),
      supabase
        .from('pos_plantillas_informes')
        .select('*')
        .order('es_favorita', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (errOrd) throw errOrd;
    if (errSes) throw errSes;

    const matchCaja = (c?: string | null) =>
      cajaFilter === 'TODAS' || norm(c) === norm(cajaFilter);
    const matchTurno = (sid?: string | null) =>
      turnoFilter === 'TODOS' || String(sid || '') === turnoFilter;
    const matchUsuario = (...names: Array<string | null | undefined>) =>
      usuarioFilter === 'TODOS' || names.some((n) => norm(n) === norm(usuarioFilter));

    const ordenes = (ordenesRaw || []).filter((o: any) => {
      if (!matchCaja(o.caja_nombre)) return false;
      if (!matchTurno(o.sesion_caja_id)) return false;
      if (!matchUsuario(o.cajero_nombre, o.mesero_nombre)) return false;
      if (metodoFilter !== 'TODOS' && String(o.metodo_pago || '') !== metodoFilter) return false;
      if (canalFilter !== 'TODOS' && String(o.canal_venta || '') !== canalFilter) return false;
      return true;
    });

    const sesiones = (sesionesRaw || []).filter((s: any) => {
      if (!matchCaja(s.caja_nombre)) return false;
      if (turnoFilter !== 'TODOS' && String(s.id) !== turnoFilter) return false;
      if (!matchUsuario(s.cajero_nombre)) return false;
      return true;
    });

    const salidas = (salidasRaw || []).filter((r: any) => {
      if (!matchCaja(r.caja_nombre)) return false;
      if (!matchTurno(r.sesion_id)) return false;
      if (!matchUsuario(r.responsable_caja)) return false;
      return true;
    });

    const devoluciones = (devolucionesRaw || []).filter((d: any) => {
      if (!matchCaja(d.caja_nombre)) return false;
      if (!matchTurno(d.sesion_caja_id)) return false;
      if (!matchUsuario(d.cajero_nombre)) return false;
      return true;
    });

    const auditoria = (auditoriaRaw || []).filter((a: any) => {
      if (!matchCaja(a.caja_nombre)) return false;
      if (!matchTurno(a.sesion_caja_id)) return false;
      if (!matchUsuario(a.usuario_cajero, a.autorizado_por)) return false;
      return true;
    });

    const creditos = (creditosRaw || []).filter((c: any) => {
      if (!matchCaja(c.caja_nombre)) return false;
      if (!matchTurno(c.sesion_caja_id)) return false;
      if (!matchUsuario(c.cajero_nombre)) return false;
      return true;
    });

    // KPIs consolidados
    let ventasBrutas = 0;
    let totalEfectivo = 0;
    let totalDatafono = 0;
    let totalTransferencia = 0;
    let totalCredito = 0;
    let totalConsumoInterno = 0;
    let totalPropinas = 0;
    let totalDescuentos = 0;
    let facturasVentaCount = 0;

    const productosMap = new Map<string, { nombre: string; categoria: string; cantidad: number; total: number }>();
    const personalMap = new Map<string, { nombre: string; facturas: number; ventas: number; propinas: number; consumos: number }>();

    for (const o of ordenes) {
      const isConsumo = o.metodo_pago === 'CONSUMO_INTERNO';
      const total = Number(o.gran_total || 0);
      if (isConsumo) {
        totalConsumoInterno += total;
      } else {
        facturasVentaCount += 1;
        ventasBrutas += total;
        totalEfectivo += Number(o.pago_efectivo || 0);
        totalDatafono += Number(o.pago_datafono || 0);
        totalTransferencia += Number(o.pago_transferencia || 0);
        totalCredito += Number(o.pago_credito || 0);
      }
      totalPropinas += Number(o.propina || 0);
      totalDescuentos += Number(o.descuento || 0);

      const staffName = String(o.mesero_nombre || o.cajero_nombre || 'Sin asignar').trim();
      const prevStaff = personalMap.get(staffName) || {
        nombre: staffName,
        facturas: 0,
        ventas: 0,
        propinas: 0,
        consumos: 0,
      };
      prevStaff.facturas += 1;
      if (isConsumo) prevStaff.consumos += total;
      else prevStaff.ventas += total;
      prevStaff.propinas += Number(o.propina || 0);
      personalMap.set(staffName, prevStaff);

      for (const it of o.items || []) {
        if (it.estado_comanda === 'ANULADO') continue;
        const pKey = String(it.nombre_producto || 'Producto');
        const prevProd = productosMap.get(pKey) || {
          nombre: pKey,
          categoria: String(it.categoria || 'General'),
          cantidad: 0,
          total: 0,
        };
        prevProd.cantidad += Number(it.cantidad || 0);
        prevProd.total += Number(it.subtotal || 0);
        productosMap.set(pKey, prevProd);
      }
    }

    const totalDevoluciones = devoluciones.reduce((acc: number, d: any) => acc + Number(d.valor_devuelto || 0), 0);
    const totalSalidasCaja = salidas.reduce((acc: number, r: any) => acc + Number(r.valor_pagado || 0), 0);
    const diferenciaCuadreAcumulada = sesiones.reduce((acc: number, s: any) => acc + Number(s.diferencia_cuadre || 0), 0);
    const mermasCocina = (costeoCocinaRaw || []).filter((c: any) => String(c.tipo || '').toUpperCase() === 'MERMA');
    const totalMermasValor = mermasCocina.reduce((acc: number, m: any) => acc + Number(m.valor_total || 0), 0);

    return NextResponse.json({
      filtros: { desde, hasta, caja: cajaFilter, usuario: usuarioFilter, turno: turnoFilter, metodo: metodoFilter, canal: canalFilter, tipo, nivel },
      kpis: {
        facturasVentaCount,
        ventasBrutas,
        ventasNetas: Math.max(0, ventasBrutas - totalDevoluciones),
        totalEfectivo,
        totalDatafono,
        totalTransferencia,
        totalCredito,
        totalConsumoInterno,
        totalPropinas,
        totalDescuentos,
        totalDevoluciones,
        totalSalidasCaja,
        diferenciaCuadreAcumulada,
        totalMermasValor,
        alertasCriticas: auditoria.filter((a: any) => a.nivel_riesgo === 'CRITICO' || a.nivel_riesgo === 'ALTO').length,
      },
      ordenes,
      sesiones,
      salidas,
      devoluciones,
      auditoria,
      creditos,
      inventarioMovs: invMovsRaw || [],
      costeoCocina: costeoCocinaRaw || [],
      hojaCosteo: hojaCosteoRaw || [],
      productosRanking: Array.from(productosMap.values()).sort((a, b) => b.total - a.total),
      personalResumen: Array.from(personalMap.values()).sort((a, b) => b.ventas - a.ventas),
      catalogos: {
        usuarios: usuariosRaw || [],
        cajas: cajasRaw || [],
      },
      plantillas: plantillasRaw || [],
    });
  } catch (err: any) {
    console.error('[API /informes GET]', err);
    return NextResponse.json({ error: err?.message || 'Error cargando informes' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorizeAdmin(req);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.status === 401 ? 'No autenticado' : 'Solo Administradores pueden guardar plantillas' },
        { status: auth.status }
      );
    }

    const body = await req.json();
    const nombre = String(body?.nombre || '').trim();
    const tipo_base = String(body?.tipo_base || 'VENTAS_DETALLADAS').trim();
    const nivel_detalle = String(body?.nivel_detalle || 'ESTANDAR').trim();
    if (!nombre) {
      return NextResponse.json({ error: 'El nombre de la plantilla es obligatorio.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('pos_plantillas_informes')
      .insert({
        nombre,
        descripcion: String(body?.descripcion || '').trim(),
        tipo_base,
        nivel_detalle: ['RESUMIDO', 'ESTANDAR', 'FORENSE'].includes(nivel_detalle) ? nivel_detalle : 'ESTANDAR',
        configuracion: body?.configuracion || {},
        es_favorita: Boolean(body?.es_favorita),
        creado_por: auth.session.username || 'ADMIN',
      })
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ plantilla: data });
  } catch (err: any) {
    console.error('[API /informes POST]', err);
    return NextResponse.json({ error: err?.message || 'Error guardando plantilla' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await authorizeAdmin(req);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.status === 401 ? 'No autenticado' : 'Solo Administradores pueden eliminar plantillas' },
        { status: auth.status }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Falta el id de la plantilla' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { error } = await supabase.from('pos_plantillas_informes').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[API /informes DELETE]', err);
    return NextResponse.json({ error: err?.message || 'Error eliminando plantilla' }, { status: 500 });
  }
}

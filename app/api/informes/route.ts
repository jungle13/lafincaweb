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
      { data: comprasPeriodoRaw },
      { data: egresosPeriodoRaw },
      { data: pucCuentasRaw },
      { data: asientosRaw },
      { data: empresaCfgRaw },
      { data: periodosRaw },
      { data: categoriasMaestrasRaw },
      { data: comprasDetalleRaw },
      { data: catPrincipalesRaw },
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
        .neq('tipo_base', 'SYS_CAJA_TICKET_VISIBILITY')
        .order('es_favorita', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('compras')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false }),
      supabase
        .from('comprobantes_egreso')
        .select('*')
        .gte('fecha_pago', desde)
        .lte('fecha_pago', hasta)
        .eq('estado', 'ACTIVO')
        .order('fecha_pago', { ascending: false }),
      supabase.from('puc_cuentas_4d').select('*').order('codigo', { ascending: true }),
      supabase
        .from('vw_asientos_contables_puc4d')
        .select('*')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: true })
        .limit(1500),
      supabase.from('empresa_config').select('*').eq('id', 1).maybeSingle(),
      supabase.from('periodos').select('id, codigo, nombre, fecha_inicio, fecha_fin, estado').order('fecha_inicio', { ascending: false }),
      supabase.from('contabilidad_categorias').select('*').eq('activa', true).order('orden_visual', { ascending: true }),
      supabase.from('compras_detalle').select('*').gte('fecha', desde).lte('fecha', hasta),
      supabase.from('categorias_principales').select('*').order('orden_visual', { ascending: true }),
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

    // ===== MOTOR CONTABLE PUC 4 DÍGITOS & TRIBUTARIO COLOMBIANO =====
    const pucCatalog = new Map<string, any>();
    for (const pc of pucCuentasRaw || []) pucCatalog.set(pc.codigo, pc);

    const balancePruebaMap = new Map<string, { codigo: string; nombre: string; clase: string; naturaleza: string; debito: number; credito: number; saldo: number }>();
    const ensurePucRow = (code: string) => {
      if (!balancePruebaMap.has(code)) {
        const meta = pucCatalog.get(code) || { nombre: `Cuenta ${code}`, clase: 'OTRO', naturaleza: 'DEBITO' };
        balancePruebaMap.set(code, {
          codigo: code,
          nombre: meta.nombre,
          clase: meta.clase,
          naturaleza: meta.naturaleza,
          debito: 0,
          credito: 0,
          saldo: 0,
        });
      }
      return balancePruebaMap.get(code)!;
    };

    for (const a of asientosRaw || []) {
      const row = ensurePucRow(String(a.cuenta_puc || '5195'));
      row.debito += Number(a.debito || 0);
      row.credito += Number(a.credito || 0);
    }

    const balancePrueba = Array.from(balancePruebaMap.values())
      .map((r) => ({
        ...r,
        saldo: r.naturaleza === 'CREDITO' ? r.credito - r.debito : r.debito - r.credito,
      }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo));

    const getSaldo = (code: string) => balancePrueba.find((b) => b.codigo === code)?.saldo || 0;
    const getDeb = (code: string) => balancePrueba.find((b) => b.codigo === code)?.debito || 0;
    const getCred = (code: string) => balancePrueba.find((b) => b.codigo === code)?.credito || 0;

    // 1. Estado de Resultados (PyG) + Motor Detallado de Costos, Gastos y CxC por Categoría Maestra
    interface SoporteItemReporte {
      id: string;
      origen: 'FACTURA_PROVEEDOR' | 'CAJA_MENOR_POS';
      tipoSoporte: string;
      consecutivoSistema: string;
      fecha: string;
      proveedor: string;
      numeroFactura: string;
      descripcion: string;
      valorTotal: number;
      estadoPago: string;
      comprobanteEgreso: string | null;
      compraId: string | null;
      periodoId: string | null;
    }

    interface CategoriaResumenReporte {
      id: string;
      nombre: string;
      codigoSlug: string;
      grupoContable: 'COSTO_DIRECTO' | 'GASTO_OPERATIVO' | 'GASTO_ADMINISTRATIVO' | 'CUENTA_POR_COBRAR';
      cuentaPuc: string;
      esGastoFijo: boolean;
      totalFacturas: number;
      totalCajaPos: number;
      total: number;
      cantidadSoportes: number;
      soportes: SoporteItemReporte[];
    }

    const catByName = new Map<string, any>();
    const catReportMap = new Map<string, CategoriaResumenReporte>();
    for (const cm of categoriasMaestrasRaw || []) {
      catByName.set(String(cm.nombre).trim().toLowerCase(), cm);
      catReportMap.set(String(cm.nombre).trim(), {
        id: cm.id,
        nombre: cm.nombre,
        codigoSlug: cm.codigo_slug,
        grupoContable: cm.grupo_contable,
        cuentaPuc: cm.cuenta_puc_codigo,
        esGastoFijo: Boolean(cm.es_gasto_fijo),
        totalFacturas: 0,
        totalCajaPos: 0,
        total: 0,
        cantidadSoportes: 0,
        soportes: [],
      });
    }

    const resolveBucket = (rawCat: string, fallbackGrupo: CategoriaResumenReporte['grupoContable'], fallbackPuc: string) => {
      const clean = String(rawCat || '').trim() || 'Otros Insumos';
      const meta = catByName.get(clean.toLowerCase());
      const key = meta ? meta.nombre : clean;
      if (!catReportMap.has(key)) {
        catReportMap.set(key, {
          id: meta?.id || key,
          nombre: key,
          codigoSlug: meta?.codigo_slug || key.toUpperCase().replace(/\s+/g, '_'),
          grupoContable: meta?.grupo_contable || fallbackGrupo,
          cuentaPuc: meta?.cuenta_puc_codigo || fallbackPuc,
          esGastoFijo: Boolean(meta?.es_gasto_fijo),
          totalFacturas: 0,
          totalCajaPos: 0,
          total: 0,
          cantidadSoportes: 0,
          soportes: [],
        });
      }
      return catReportMap.get(key)!;
    };

    const catPrincipalById = new Map<string, any>();
    for (const cp of catPrincipalesRaw || []) {
      catPrincipalById.set(cp.id, cp);
    }

    const compraHeaderById = new Map<string, any>();
    for (const c of comprasPeriodoRaw || []) {
      compraHeaderById.set(c.id, c);
    }

    const naturalezaToGrupo = (nat?: string | null): CategoriaResumenReporte['grupoContable'] => {
      if (nat === 'COSTO_DIRECTO' || nat === 'MANO_DE_OBRA') return 'COSTO_DIRECTO';
      if (nat === 'GASTO_ADMINISTRATIVO') return 'GASTO_ADMINISTRATIVO';
      if (nat === 'CUENTA_POR_COBRAR') return 'CUENTA_POR_COBRAR';
      return 'GASTO_OPERATIVO';
    };

    // Jerarquía gerencial de 2 niveles: Categoría Principal -> Subcategoría
    const jerarquiaMap = new Map<string, {
      id: string;
      nombre: string;
      naturaleza_gerencial: string;
      orden_visual: number;
      totalFacturas: number;
      totalCajaPos: number;
      total: number;
      subcategorias: Map<string, { nombre: string; totalFacturas: number; totalCajaPos: number; total: number; numItems: number }>;
    }>();

    const addJerarquia = (
      prinId: string | null | undefined,
      prinNombre: string,
      subNombre: string,
      origen: 'FACTURA' | 'CAJA',
      monto: number
    ) => {
      const cpMeta = prinId ? catPrincipalById.get(prinId) : null;
      const pKey = prinId || prinNombre;
      if (!jerarquiaMap.has(pKey)) {
        const displayPrin = cpMeta
          ? cpMeta.activa === false
            ? `${cpMeta.nombre} (Inactiva)`
            : cpMeta.nombre
          : prinNombre;
        jerarquiaMap.set(pKey, {
          id: pKey,
          nombre: displayPrin,
          naturaleza_gerencial: cpMeta?.naturaleza_gerencial || 'GASTO_OPERATIVO',
          orden_visual: Number(cpMeta?.orden_visual || 999),
          totalFacturas: 0,
          totalCajaPos: 0,
          total: 0,
          subcategorias: new Map(),
        });
      }
      const pEntry = jerarquiaMap.get(pKey)!;
      if (origen === 'FACTURA') pEntry.totalFacturas += monto;
      else pEntry.totalCajaPos += monto;
      pEntry.total += monto;

      if (!pEntry.subcategorias.has(subNombre)) {
        pEntry.subcategorias.set(subNombre, { nombre: subNombre, totalFacturas: 0, totalCajaPos: 0, total: 0, numItems: 0 });
      }
      const sEntry = pEntry.subcategorias.get(subNombre)!;
      if (origen === 'FACTURA') sEntry.totalFacturas += monto;
      else sEntry.totalCajaPos += monto;
      sEntry.total += monto;
      sEntry.numItems += 1;
    };

    for (const det of comprasDetalleRaw || []) {
      const val = Number(det.valor_compra || det.costo_total || 0);
      if (val <= 0) continue;
      const header = compraHeaderById.get(det.compra_id);
      const cpMeta = det.categoria_principal_id ? catPrincipalById.get(det.categoria_principal_id) : null;
      const subNombre = String(det.subcategoria_nombre || det.categoria || 'Otros Insumos').trim();
      const prinNombre = String(cpMeta?.nombre || det.categoria_principal_nombre || 'COSTO DIRECTO FACTURA PROVEEDOR');
      const fallbackGrp = naturalezaToGrupo(cpMeta?.naturaleza_gerencial);

      addJerarquia(det.categoria_principal_id, prinNombre, subNombre, 'FACTURA', val);

      const bucket = resolveBucket(subNombre, fallbackGrp, String(det.puc_costo_gasto || cpMeta?.codigo_puc || ''));
      bucket.totalFacturas += val;
      bucket.total += val;
      bucket.cantidadSoportes += 1;
      bucket.soportes.push({
        id: det.id,
        origen: 'FACTURA_PROVEEDOR',
        tipoSoporte: 'Documento Causación (DS)',
        consecutivoSistema: header?.consecutivo_causacion || det.numero_factura || 'S/N',
        fecha: det.fecha || header?.fecha || '',
        proveedor: det.proveedor || header?.proveedor || 'Proveedor',
        numeroFactura: det.numero_factura || header?.numero_factura || 'S/N',
        descripcion: det.nombre_insumo || det.detalle || subNombre,
        valorTotal: val,
        estadoPago: header?.estado_pago || 'PENDIENTE',
        comprobanteEgreso: header?.comprobante_egreso || null,
        compraId: det.compra_id,
        periodoId: det.periodo_id || header?.periodo_id || null,
      });
    }

    for (const r of salidasRaw || []) {
      if (r.compra_id) continue;
      const val = Number(r.valor_pagado || 0);
      if (val <= 0) continue;
      const cpMeta = r.categoria_principal_id ? catPrincipalById.get(r.categoria_principal_id) : null;
      const subNombre = String(r.subcategoria_nombre || r.categoria || 'Otros Gastos').trim();
      const prinNombre = String(cpMeta?.nombre || r.categoria_principal_nombre || 'GASTOS OPERATIVOS DEL RESTAURANTE PAGADOS EN CAJA');
      const clasif = String(r.clasificacion || '');
      const fallbackGrp: CategoriaResumenReporte['grupoContable'] = cpMeta
        ? naturalezaToGrupo(cpMeta.naturaleza_gerencial)
        : clasif.includes('Préstamo') || clasif.includes('Cobrar')
          ? 'CUENTA_POR_COBRAR'
          : clasif === 'Costo / Insumo'
            ? 'COSTO_DIRECTO'
            : clasif === 'Gasto Administrativo'
              ? 'GASTO_ADMINISTRATIVO'
              : 'GASTO_OPERATIVO';

      addJerarquia(r.categoria_principal_id, prinNombre, subNombre, 'CAJA', val);

      const bucket = resolveBucket(subNombre, fallbackGrp, String(r.puc_debito || cpMeta?.codigo_puc || ''));
      bucket.totalCajaPos += val;
      bucket.total += val;
      bucket.cantidadSoportes += 1;
      bucket.soportes.push({
        id: r.id,
        origen: 'CAJA_MENOR_POS',
        tipoSoporte: 'Recibo de Caja POS (RC)',
        consecutivoSistema: r.soporte_factura || 'RC-CAJA',
        fecha: r.fecha,
        proveedor: r.descripcion_beneficiario || r.responsable_caja || 'Caja Menor POS',
        numeroFactura: r.soporte_factura || 'Caja Menor POS',
        descripcion: r.concepto || 'Salida de efectivo en turno',
        valorTotal: val,
        estadoPago: 'PAGADO',
        comprobanteEgreso: r.soporte_factura || 'RC',
        compraId: null,
        periodoId: r.periodo_id || null,
      });
    }

    const resumenJerarquico = Array.from(jerarquiaMap.values())
      .map((p) => ({
        ...p,
        subcategorias: Array.from(p.subcategorias.values()).sort((a, b) => b.total - a.total),
      }))
      .sort((a, b) => a.orden_visual - b.orden_visual || b.total - a.total);

    const allCategoriasReporte = Array.from(catReportMap.values());
    const costosDirectosDetalle = allCategoriasReporte.filter((c) => c.grupoContable === 'COSTO_DIRECTO');
    const gastosOperativosDetalle = allCategoriasReporte.filter((c) => c.grupoContable === 'GASTO_OPERATIVO');
    const gastosAdministrativosDetalle = allCategoriasReporte.filter((c) => c.grupoContable === 'GASTO_ADMINISTRATIVO');
    const cuentasPorCobrarDetalle = allCategoriasReporte.filter((c) => c.grupoContable === 'CUENTA_POR_COBRAR');

    const ingresosBrutos = getCred('4140');
    const devolucionesVentas = totalDevoluciones;
    const ingresosNetos = Math.max(0, ingresosBrutos - devolucionesVentas);
    const totalCostosDirectosCalc = costosDirectosDetalle.reduce((a, c) => a + c.total, 0);
    const costoTurnosCocina = costosDirectosDetalle
      .filter((c) => c.cuentaPuc === '7205' || c.codigoSlug === 'COSTO_MOD_COCINA_BODEGA')
      .reduce((a, c) => a + c.total, 0);
    const costoInsumos = Math.max(0, totalCostosDirectosCalc - costoTurnosCocina);
    const totalCostos = totalCostosDirectosCalc > 0 ? totalCostosDirectosCalc : getDeb('6140') + getDeb('7205');
    const utilidadBruta = ingresosNetos - totalCostos;
    const margenBrutoPct = ingresosNetos > 0 ? Number(((utilidadBruta / ingresosNetos) * 100).toFixed(1)) : 0;

    const totalGastosOperativos = gastosOperativosDetalle.reduce((a, c) => a + c.total, 0);
    const totalGastosAdministrativos = gastosAdministrativosDetalle.reduce((a, c) => a + c.total, 0);
    const totalCuentasPorCobrarPeriodo = cuentasPorCobrarDetalle.reduce((a, c) => a + c.total, 0);

    const gastoPersonalAdmin = getDeb('5105');
    const gastoPersonalVentas = getDeb('5205');
    const gastoArrendamientos = getDeb('5120') + getDeb('5220');
    const gastoServiciosTemporales = getDeb('5135') + getDeb('5235');
    const gastoMantenimiento = getDeb('5145') + getDeb('5245');
    const gastoDiversosMateriales = getDeb('5195') + getDeb('5295');
    const gastoFinanciero = getDeb('5305');
    const totalGastosOperacionales = totalGastosOperativos + totalGastosAdministrativos + gastoFinanciero;
    const utilidadNeta = utilidadBruta - totalGastosOperacionales;
    const margenNetoPct = ingresosNetos > 0 ? Number(((utilidadNeta / ingresosNetos) * 100).toFixed(1)) : 0;

    // 2. Flujo de Caja (1105 + 1110)
    const entradasEfectivo = getDeb('1105');
    const entradasBancos = getDeb('1110');
    const salidasEgresosCE = (egresosPeriodoRaw || []).reduce((a: number, e: any) => a + Number(e.valor_total || 0), 0);
    const salidasPrestamos = (salidasRaw || [])
      .filter((r: any) => ['PRESTAMO_EMPLEADO', 'PRESTAMO_ADMIN_SOCIO'].includes(String(r.tipo_movimiento_contable || '')))
      .reduce((a: number, r: any) => a + Number(r.valor_pagado || 0), 0);
    const salidasCajaMenorOperativa = Math.max(0, totalSalidasCaja - salidasPrestamos);
    const flujoNetoPeriodo = entradasEfectivo + entradasBancos - salidasEgresosCE - salidasCajaMenorOperativa - salidasPrestamos - totalDevoluciones;

    // 3. Balance General (Ecuación Patrimonial)
    const activos = [
      { codigo: '1105', nombre: 'Caja (General y Menor)', valor: getSaldo('1105') },
      { codigo: '1110', nombre: 'Bancos y Cuentas Digitales', valor: getSaldo('1110') },
      { codigo: '1305', nombre: 'Clientes (Cartera CxC)', valor: getSaldo('1305') },
      { codigo: '1325', nombre: 'CxC Socios y Administradores', valor: getSaldo('1325') },
      { codigo: '1365', nombre: 'CxC Trabajadores (Préstamos/Vales)', valor: getSaldo('1365') },
      { codigo: '1405', nombre: 'Inventario Materias Primas e Insumos', valor: getSaldo('1405') },
      { codigo: '1520', nombre: 'Maquinaria y Equipo', valor: getSaldo('1520') },
    ].filter((x) => Math.abs(x.valor) > 0);
    const pasivos = [
      { codigo: '2205', nombre: 'Proveedores Nacionales (CxP)', valor: getSaldo('2205') },
      { codigo: '2335', nombre: 'Costos y Gastos por Pagar', valor: getSaldo('2335') },
      { codigo: '2365', nombre: 'Retención en la Fuente por Pagar', valor: getSaldo('2365') },
      { codigo: '2368', nombre: 'ReteICA por Pagar', valor: getSaldo('2368') },
      { codigo: '2408', nombre: 'IVA por Pagar', valor: getSaldo('2408') },
      { codigo: '2495', nombre: 'Impoconsumo por Pagar (8%)', valor: getSaldo('2495') },
      { codigo: '2805', nombre: 'Propinas para Terceros', valor: getSaldo('2805') },
    ].filter((x) => Math.abs(x.valor) > 0);
    const capitalPatrimonio = Number(empresaCfgRaw?.capital_inicial_patrimonio || 0);
    const patrimonio = [
      { codigo: '3105', nombre: 'Capital / Aportes Sociales', valor: capitalPatrimonio },
      { codigo: '3605', nombre: 'Resultado del Ejercicio (PyG)', valor: utilidadNeta },
    ];
    const totalActivos = activos.reduce((a, x) => a + x.valor, 0);
    const totalPasivos = pasivos.reduce((a, x) => a + x.valor, 0);
    const totalPatrimonio = patrimonio.reduce((a, x) => a + x.valor, 0);

    // 4. Anexo Tributario DIAN
    const comprasArr = comprasPeriodoRaw || [];
    const ivaEnCompras = comprasArr.reduce((a: number, c: any) => a + Number(c.valor_iva || 0), 0);
    const retefuenteCompras = comprasArr.reduce((a: number, c: any) => a + Number(c.valor_retefuente || 0), 0);
    const reteicaCompras = comprasArr.reduce((a: number, c: any) => a + Number(c.valor_reteica || 0), 0);
    const documentosSoporte = comprasArr.filter((c: any) => c.tipo_documento === 'DOCUMENTO_SOPORTE');
    const carteraCxP = comprasArr
      .filter((c: any) => String(c.estado_pago || 'PENDIENTE') !== 'PAGADO')
      .map((c: any) => ({
        id: c.id,
        fecha: c.fecha,
        numero_factura: c.numero_factura,
        proveedor: c.proveedor,
        estado_pago: c.estado_pago,
        valor_total: Number(c.valor_total || 0),
        valor_pagado: Number(c.valor_pagado || 0),
        saldo_pendiente: Math.max(0, Number(c.valor_total || 0) - Number(c.valor_pagado || 0)),
      }));
    const prestamosCxC = (salidasRaw || []).filter((r: any) =>
      ['PRESTAMO_EMPLEADO', 'PRESTAMO_ADMIN_SOCIO'].includes(String(r.tipo_movimiento_contable || ''))
    );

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
      contabilidad: {
        empresa: empresaCfgRaw || null,
        periodos: periodosRaw || [],
        balancePrueba,
        asientos: asientosRaw || [],
        estadoResultados: {
          ingresosBrutos,
          devolucionesVentas,
          ingresosNetos,
          costoInsumos,
          costoTurnosCocina,
          totalCostos,
          utilidadBruta,
          margenBrutoPct,
          gastoPersonalAdmin,
          gastoPersonalVentas,
          gastoArrendamientos,
          gastoServiciosTemporales,
          gastoMantenimiento,
          gastoDiversosMateriales,
          gastoFinanciero,
          totalGastosOperativos,
          totalGastosAdministrativos,
          totalGastosOperacionales,
          totalCuentasPorCobrarPeriodo,
          utilidadNeta,
          margenNetoPct,
          costosDirectosDetalle,
          gastosOperativosDetalle,
          gastosAdministrativosDetalle,
          cuentasPorCobrarDetalle,
          resumenJerarquico,
        },
        flujoCaja: {
          entradasEfectivo,
          entradasBancos,
          salidasEgresosCE,
          salidasCajaMenorOperativa,
          salidasPrestamos,
          devolucionesEfectivo: totalDevoluciones,
          flujoNetoPeriodo,
          egresosDetalle: egresosPeriodoRaw || [],
        },
        balanceGeneral: {
          activos,
          pasivos,
          patrimonio,
          totalActivos,
          totalPasivos,
          totalPatrimonio,
        },
        anexoTributario: {
          impoconsumoGenerado: getCred('2495'),
          ivaGenerado: getCred('2408'),
          ivaEnCompras,
          retefuentePorPagar: retefuenteCompras,
          reteicaPorPagar: reteicaCompras,
          documentosSoporte,
          comprasConRetencion: comprasArr.filter(
            (c: any) => Number(c.valor_retefuente || 0) > 0 || Number(c.valor_reteica || 0) > 0
          ),
        },
        carteraCxP,
        prestamosCxC,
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

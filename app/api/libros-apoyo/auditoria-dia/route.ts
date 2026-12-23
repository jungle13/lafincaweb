import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import {
  computeChannelArqueoSummary,
  evaluateDailyZGeneralStatus,
} from '@/lib/posCashCloseCore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const fecha = String(searchParams.get('fecha') || getColombiaDateStr()).trim();

    const [
      { data: cajasData },
      { data: sesionesData },
      { data: ordenesData },
      { data: salidasData },
      { data: devolucionesData },
      { data: auditoriaData },
      { data: creditosData },
    ] = await Promise.all([
      supabase
        .from('pos_cajas')
        .select('id, nombre, tipo_terminal, es_principal, activa')
        .eq('activa', true)
        .order('es_principal', { ascending: false })
        .order('nombre', { ascending: true }),
      supabase
        .from('libro_caja_sesiones')
        .select('*')
        .eq('fecha', fecha)
        .order('caja_nombre', { ascending: true })
        .order('numero_turno', { ascending: true }),
      supabase
        .from('pos_ordenes')
        .select('*, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)')
        .eq('fecha', fecha)
        .order('created_at', { ascending: false }),
      supabase
        .from('libro_caja_registros')
        .select('*')
        .eq('fecha', fecha)
        .order('created_at', { ascending: false }),
      supabase
        .from('pos_devoluciones')
        .select('*')
        .eq('fecha', fecha)
        .order('created_at', { ascending: false }),
      supabase
        .from('pos_auditoria_eventos')
        .select('*')
        .eq('fecha', fecha)
        .order('created_at', { ascending: false }),
      supabase
        .from('pos_creditos_movimientos')
        .select('*')
        .eq('fecha', fecha)
        .order('created_at', { ascending: false }),
    ]);

    const cajasCatalog = cajasData || [];
    const sesiones = sesionesData || [];
    const ordenesRaw = ordenesData || [];
    const salidas = (salidasData || []).filter((r: any) => String(r.clasificacion || '').toLowerCase() !== 'ajuste');
    const devoluciones = devolucionesData || [];
    const auditoriaEventos = auditoriaData || [];
    const creditosMovs = creditosData || [];

    const comanderoNamesSet = new Set(
      cajasCatalog
        .filter((c: any) => c.tipo_terminal === 'COMANDERO_SALON')
        .map((c: any) => String(c.nombre || '').trim().toLowerCase())
    );

    const ordenes = ordenesRaw.map((o: any) => {
      const items = (Array.isArray(o.items) ? o.items : []).sort((a: any, b: any) =>
        String(a.created_at || '').localeCompare(String(b.created_at || ''))
      );
      const pagos_detalle = (Array.isArray(o.pagos_detalle) ? o.pagos_detalle : []).sort(
        (a: any, b: any) => Number(a.numero_pago || 0) - Number(b.numero_pago || 0)
      );
      const comanderaOrigen =
        String(o.comandera_origen_nombre || '').trim() ||
        (comanderoNamesSet.has(String(o.caja_nombre || '').trim().toLowerCase())
          ? String(o.caja_nombre || '').trim()
          : '');
      const duracionMin =
        o.created_at && (o.closed_at || o.pagado_at)
          ? Math.max(
              0,
              Math.round(
                (new Date(o.closed_at || o.pagado_at).getTime() - new Date(o.created_at).getTime()) /
                  60000
              )
            )
          : null;

      return {
        ...o,
        comandera_origen_nombre: comanderaOrigen || null,
        duracion_minutos: duracionMin,
        items,
        pagos_detalle,
      };
    });

    const facturadas = ordenes.filter((o: any) => o.estado === 'FACTURADA' && o.metodo_pago !== 'CONSUMO_INTERNO');
    const consumosInternos = ordenes.filter((o: any) => o.estado === 'FACTURADA' && o.metodo_pago === 'CONSUMO_INTERNO');
    const abiertas = ordenes.filter((o: any) => o.estado === 'ABIERTA' || o.estado === 'PRECUENTA');
    const anuladas = ordenes.filter((o: any) => o.estado === 'ANULADA');

    const isAbonoTipo = (tipo: unknown) => {
      const t = String(tipo || '').trim().toUpperCase();
      return t === 'ABONO' || t === 'ABONO_CREDITO';
    };
    const entradasF7 = auditoriaEventos.filter((ev: any) => ev.tipo_alerta === 'ENTRADA_EFECTIVO_CAJA');
    const abonosAll = creditosMovs.filter((m: any) => isAbonoTipo(m.tipo));
    const abonosEfectivo = abonosAll.filter(
      (m: any) => String(m.metodo_pago || 'EFECTIVO').toUpperCase() === 'EFECTIVO'
    );
    const abonosDatafono = abonosAll.filter(
      (m: any) => String(m.metodo_pago || '').toUpperCase() === 'DATAFONO'
    );
    const abonosTransferencia = abonosAll.filter(
      (m: any) => String(m.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA'
    );

    const resumenMediosPago = {
      totalEfectivo: facturadas.reduce((a: number, o: any) => a + Number(o.pago_efectivo || 0), 0),
      totalTransferencia: facturadas.reduce((a: number, o: any) => a + Number(o.pago_transferencia || 0), 0),
      totalDatafono: facturadas.reduce((a: number, o: any) => a + Number(o.pago_datafono || 0), 0),
      totalCredito: facturadas.reduce((a: number, o: any) => a + Number(o.pago_credito || 0), 0),
      totalConsumoInterno: consumosInternos.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
      totalPropinas: facturadas.reduce((a: number, o: any) => a + Number(o.propina || 0), 0),
      totalVendido: facturadas.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
      totalDevoluciones: devoluciones.reduce((a: number, d: any) => a + Number(d.valor_devuelto ?? d.monto_devuelto ?? 0), 0),
      totalSalidas: salidas.reduce((a: number, s: any) => a + Number(s.valor_pagado || 0), 0),
      totalEntradas: entradasF7.reduce((a: number, e: any) => a + Number(e.valor_afectado || 0), 0),
      totalAbonosEfectivo: abonosEfectivo.reduce((a: number, c: any) => a + Number(c.monto || 0), 0),
      totalAbonosDatafono: abonosDatafono.reduce((a: number, c: any) => a + Number(c.monto || 0), 0),
      totalAbonosTransferencia: abonosTransferencia.reduce((a: number, c: any) => a + Number(c.monto || 0), 0),
      cantidadFacturadas: facturadas.length,
      cantidadAbiertas: abiertas.length,
      cantidadAnuladas: anuladas.length,
    };

    // Construir lista de Cajas (catálogo + cualquier caja histórica en sesiones u órdenes)
    const cajaNamesMap = new Map<string, { id: string | null; nombre: string; es_principal: boolean }>();
    for (const c of cajasCatalog.filter((x: any) => x.tipo_terminal !== 'COMANDERO_SALON')) {
      cajaNamesMap.set(String(c.nombre).trim().toLowerCase(), {
        id: c.id,
        nombre: c.nombre,
        es_principal: Boolean(c.es_principal),
      });
    }
    for (const s of sesiones) {
      const k = String(s.caja_nombre || '').trim().toLowerCase();
      if (k && !cajaNamesMap.has(k) && !comanderoNamesSet.has(k)) {
        cajaNamesMap.set(k, { id: s.caja_id || null, nombre: s.caja_nombre, es_principal: false });
      }
    }
    for (const o of facturadas) {
      const k = String(o.caja_nombre || '').trim().toLowerCase();
      if (k && !cajaNamesMap.has(k) && !comanderoNamesSet.has(k)) {
        cajaNamesMap.set(k, { id: o.caja_id || null, nombre: o.caja_nombre, es_principal: false });
      }
    }

    const cajasResumen = Array.from(cajaNamesMap.values()).map((cMeta) => {
      const cLower = cMeta.nombre.trim().toLowerCase();
      const sesCaja = sesiones.filter((s: any) => String(s.caja_nombre || '').trim().toLowerCase() === cLower);
      const ordsCaja = facturadas.filter((o: any) => String(o.caja_nombre || '').trim().toLowerCase() === cLower);

      const matchScope = (row: any, sesId?: string) => {
        const sid = row.sesion_caja_id || row.sesion_id;
        if (sesId && sid) return sid === sesId;
        return String(row.caja_nombre || '').trim().toLowerCase() === cLower;
      };

      const turnosDetalle = sesCaja.map((s: any) => {
        const ordsTurno = ordsCaja.filter((o: any) =>
          o.sesion_caja_id ? o.sesion_caja_id === s.id : sesCaja.length === 1
        );
        const salTurno = salidas.filter((r: any) => matchScope(r, sesCaja.length === 1 ? undefined : s.id));
        const entTurno = entradasF7.filter((e: any) => matchScope(e, sesCaja.length === 1 ? undefined : s.id));
        const devTurno = devoluciones.filter((d: any) => matchScope(d, sesCaja.length === 1 ? undefined : s.id));
        const abTurnoEf = abonosEfectivo.filter((c: any) => matchScope(c, sesCaja.length === 1 ? undefined : s.id));
        const abTurnoDat = abonosDatafono.filter((c: any) => matchScope(c, sesCaja.length === 1 ? undefined : s.id));
        const abTurnoTrf = abonosTransferencia.filter((c: any) => matchScope(c, sesCaja.length === 1 ? undefined : s.id));

        const baseInicial = Number(s.efectivo_inicial || 0);
        const vEfectivo = ordsTurno.reduce((a: number, o: any) => a + Number(o.pago_efectivo || 0), 0);
        const vTransf = ordsTurno.reduce((a: number, o: any) => a + Number(o.pago_transferencia || 0), 0);
        const vDatafono = ordsTurno.reduce((a: number, o: any) => a + Number(o.pago_datafono || 0), 0);
        const vCredito = ordsTurno.reduce((a: number, o: any) => a + Number(o.pago_credito || 0), 0);
        const totEnt = entTurno.reduce((a: number, e: any) => a + Number(e.valor_afectado || 0), 0);
        const totAb = abTurnoEf.reduce((a: number, c: any) => a + Number(c.monto || 0), 0);
        const totAbDat = abTurnoDat.reduce((a: number, c: any) => a + Number(c.monto || 0), 0);
        const totAbTrf = abTurnoTrf.reduce((a: number, c: any) => a + Number(c.monto || 0), 0);
        const totSal = salTurno.reduce((a: number, r: any) => a + Number(r.valor_pagado || 0), 0);
        const totDev = devTurno.reduce((a: number, d: any) => a + Number(d.valor_devuelto ?? d.monto_devuelto ?? 0), 0);

        const arqueo = computeChannelArqueoSummary({
          estadoSesion: s.estado,
          baseInicial,
          ventasEfectivo: vEfectivo,
          ventasDatafono: vDatafono,
          ventasTransferencia: vTransf,
          ventasCredito: vCredito,
          abonosEfectivo: totAb,
          abonosDatafono: totAbDat,
          abonosTransferencia: totAbTrf,
          entradasEfectivoF7: totEnt,
          salidasEfectivoF8: totSal,
          devolucionesEfectivo: totDev,
          efectivoDeclarado: s.estado === 'ABIERTA' ? null : Number(s.efectivo_cierre ?? 0),
          datafonoDeclarado: s.estado === 'ABIERTA' ? null : Number(s.valor_datafonos ?? 0),
          transferenciaDeclarada: s.estado === 'ABIERTA' ? null : Number(s.valor_otros_medios ?? 0),
        });
        const efectivoEsperado = arqueo.efectivo.esperado;
        const efectivoContado = s.estado === 'ABIERTA' ? null : arqueo.efectivo.declarado;
        const descuadre = s.estado === 'ABIERTA' ? null : arqueo.efectivo.diferencia;

        return {
          ...s,
          ventasEfectivo: vEfectivo,
          ventasTransferencia: vTransf,
          ventasDatafono: vDatafono,
          ventasCredito: vCredito,
          totalFacturado: ordsTurno.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
          cantidadTickets: ordsTurno.length,
          totalEntradas: totEnt,
          totalAbonosEfectivo: totAb,
          totalAbonosDatafono: totAbDat,
          totalAbonosTransferencia: totAbTrf,
          totalSalidas: totSal,
          totalDevoluciones: totDev,
          efectivoEsperado,
          efectivoContado,
          descuadre,
          diferencia_cuadre: s.estado === 'ABIERTA' ? s.diferencia_cuadre : arqueo.efectivo.diferencia,
          datafono_esperado: arqueo.datafono.esperado,
          transferencia_esperada: arqueo.transferencia.esperado,
          diferencia_efectivo: s.estado === 'ABIERTA' ? null : arqueo.efectivo.diferencia,
          diferencia_datafono: s.estado === 'ABIERTA' ? null : arqueo.datafono.diferencia,
          diferencia_transferencia: s.estado === 'ABIERTA' ? null : arqueo.transferencia.diferencia,
          diferencia_total: s.estado === 'ABIERTA' ? null : arqueo.totalDiferencia,
          estado_cuadre: s.estado === 'ABIERTA' ? null : arqueo.estadoCuadreTotal,
        };
      });

      const salCaja = salidas.filter((r: any) => String(r.caja_nombre || '').trim().toLowerCase() === cLower);
      const entCaja = entradasF7.filter((e: any) => String(e.caja_nombre || '').trim().toLowerCase() === cLower);
      const devCaja = devoluciones.filter((d: any) => String(d.caja_nombre || '').trim().toLowerCase() === cLower);
      const abCaja = abonosEfectivo.filter((c: any) => String(c.caja_nombre || '').trim().toLowerCase() === cLower);

      const cobradoDeComandas = ordsCaja
        .filter((o: any) => Boolean(o.comandera_origen_nombre))
        .reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0);
      const cobradoDirectoEnCaja = ordsCaja
        .filter((o: any) => !o.comandera_origen_nombre)
        .reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0);

      const totalBase = sesCaja.reduce((a: number, s: any) => a + Number(s.efectivo_inicial || 0), 0);
      const totalEf = ordsCaja.reduce((a: number, o: any) => a + Number(o.pago_efectivo || 0), 0);
      const totalTrf = ordsCaja.reduce((a: number, o: any) => a + Number(o.pago_transferencia || 0), 0);
      const totalDat = ordsCaja.reduce((a: number, o: any) => a + Number(o.pago_datafono || 0), 0);
      const totalCred = ordsCaja.reduce((a: number, o: any) => a + Number(o.pago_credito || 0), 0);
      const totalEnt = entCaja.reduce((a: number, e: any) => a + Number(e.valor_afectado || 0), 0);
      const totalAb = abCaja.reduce((a: number, c: any) => a + Number(c.monto || 0), 0);
      const totalSal = salCaja.reduce((a: number, r: any) => a + Number(r.valor_pagado || 0), 0);
      const totalDev = devCaja.reduce((a: number, d: any) => a + Number(d.valor_devuelto ?? d.monto_devuelto ?? 0), 0);
      const efectivoEsperadoCaja = computeChannelArqueoSummary({
        baseInicial: totalBase,
        ventasEfectivo: totalEf,
        ventasDatafono: totalDat,
        ventasTransferencia: totalTrf,
        ventasCredito: totalCred,
        abonosEfectivo: totalAb,
        abonosDatafono: 0,
        abonosTransferencia: 0,
        entradasEfectivoF7: totalEnt,
        salidasEfectivoF8: totalSal,
        devolucionesEfectivo: totalDev,
      }).efectivo.esperado;

      const turnoAbierto = turnosDetalle.find((t: any) => t.estado === 'ABIERTA');

      return {
        id: cMeta.id,
        nombre: cMeta.nombre,
        es_principal: cMeta.es_principal,
        cantidadTurnos: turnosDetalle.length,
        tieneTurnoAbierto: Boolean(turnoAbierto),
        efectivoEsperadoActual: turnoAbierto ? turnoAbierto.efectivoEsperado : efectivoEsperadoCaja,
        efectivoEsperadoDia: efectivoEsperadoCaja,
        totalBase,
        totalEfectivo: totalEf,
        totalTransferencia: totalTrf,
        totalDatafono: totalDat,
        totalCredito: totalCred,
        totalEntradas: totalEnt,
        totalSalidas: totalSal,
        totalDevoluciones: totalDev,
        totalFacturado: ordsCaja.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
        cobradoDeComandas,
        cobradoDirectoEnCaja,
        cantidadTickets: ordsCaja.length,
        turnos: turnosDetalle,
      };
    });

    // Construir resumen de Comanderas
    const comanderasMap = new Map<string, { id: string | null; nombre: string }>();
    for (const c of cajasCatalog.filter((x: any) => x.tipo_terminal === 'COMANDERO_SALON')) {
      comanderasMap.set(String(c.nombre).trim().toLowerCase(), { id: c.id, nombre: c.nombre });
    }
    for (const o of ordenes) {
      if (o.comandera_origen_nombre) {
        const k = String(o.comandera_origen_nombre).trim().toLowerCase();
        if (!comanderasMap.has(k)) {
          comanderasMap.set(k, { id: o.comandera_origen_id || null, nombre: o.comandera_origen_nombre });
        }
      }
    }

    const comanderasResumen = Array.from(comanderasMap.values()).map((comMeta) => {
      const k = comMeta.nombre.trim().toLowerCase();
      const ordsCom = ordenes.filter(
        (o: any) => String(o.comandera_origen_nombre || '').trim().toLowerCase() === k
      );
      const cobradas = ordsCom.filter((o: any) => o.estado === 'FACTURADA' && o.metodo_pago !== 'CONSUMO_INTERNO');
      const abiertasCom = ordsCom.filter((o: any) => o.estado === 'ABIERTA' || o.estado === 'PRECUENTA');
      const anuladasCom = ordsCom.filter((o: any) => o.estado === 'ANULADA');

      return {
        id: comMeta.id,
        nombre: comMeta.nombre,
        totalComandadoCobrado: cobradas.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
        totalAbiertoSalon: abiertasCom.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
        totalCancelado: anuladasCom.reduce((a: number, o: any) => a + Number(o.gran_total || 0), 0),
        cantidadTickets: ordsCom.length,
        cantidadCobrados: cobradas.length,
        cantidadAbiertos: abiertasCom.length,
        cantidadCancelados: anuladasCom.length,
        totalEfectivo: cobradas.reduce((a: number, o: any) => a + Number(o.pago_efectivo || 0), 0),
        totalTransferencia: cobradas.reduce((a: number, o: any) => a + Number(o.pago_transferencia || 0), 0),
        totalDatafono: cobradas.reduce((a: number, o: any) => a + Number(o.pago_datafono || 0), 0),
      };
    });

    const sumaComanderasCobradas = comanderasResumen.reduce((a, c) => a + c.totalComandadoCobrado, 0);
    const sumaCajasPorComandas = cajasResumen.reduce((a, c) => a + c.cobradoDeComandas, 0);
    const sumaCajasDirecto = cajasResumen.reduce((a, c) => a + c.cobradoDirectoEnCaja, 0);

    const dailyZGeneralStatus = evaluateDailyZGeneralStatus({
      fecha,
      cajasCatalog: cajasCatalog,
      sesionesHoy: sesiones,
      ordenesHoy: ordenes,
      salidasCaja: salidas,
      devolucionesDia: devoluciones,
      alertas: auditoriaEventos,
      creditosMovs,
    });

    return NextResponse.json({
      success: true,
      fecha,
      resumenMediosPago,
      dailyZGeneralStatus,
      fiscalConsolidadoDian: dailyZGeneralStatus.fiscalConsolidadoDian,
      cajasResumen,
      comanderasResumen,
      conciliacionComanderasVsCajas: {
        sumaComanderasCobradas,
        sumaCajasPorComandas,
        sumaCajasDirecto,
        totalFacturadoCajas: sumaCajasPorComandas + sumaCajasDirecto,
        cuadraExacto: Math.abs(sumaComanderasCobradas - sumaCajasPorComandas) < 1,
      },
      tickets: ordenes,
      salidas,
      entradas: entradasF7,
      devoluciones,
      auditoriaEventos,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando auditoría diaria' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    const authHeader = req.headers.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const session = await verifyAuthToken(cookieToken || bearer);
    if (!session || normalizeSystemRole(session.role, session.username) !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: 'Solo administradores pueden registrar notas de resolución de arqueo.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    if (body?.action === 'GUARDAR_NOTA_AUDITORIA_SESION') {
      const sesionId = String(body.sesion_id || '').trim();
      const nota = String(body.nota || '').trim();
      if (!sesionId || !nota) {
        return NextResponse.json({ success: false, error: 'Sesión y nota requeridas.' }, { status: 400 });
      }
      const supabase = getSupabase();
      const { data: ses } = await supabase
        .from('libro_caja_sesiones')
        .select('id, fecha, caja_nombre, observaciones')
        .eq('id', sesionId)
        .single();
      if (!ses) {
        return NextResponse.json({ success: false, error: 'Turno no encontrado.' }, { status: 404 });
      }
      const prevObs = String(ses.observaciones || '').trim();
      const stamp = `[AUDITORÍA ${session.name}]: ${nota}`;
      const nextObs = prevObs ? `${prevObs} · ${stamp}` : stamp;
      await supabase
        .from('libro_caja_sesiones')
        .update({ observaciones: nextObs, updated_at: new Date().toISOString() })
        .eq('id', sesionId);

      await supabase.from('pos_auditoria_eventos').insert({
        fecha: ses.fecha,
        caja_nombre: ses.caja_nombre,
        sesion_caja_id: ses.id,
        usuario_cajero: session.name,
        autorizado_por: session.name,
        tipo_alerta: 'RESOLUCION_ARQUEO_CAJA',
        nivel_riesgo: 'BAJO',
        valor_afectado: 0,
        descripcion: `Resolución de arqueo en ${ses.caja_nombre}: ${nota}`,
      });

      return NextResponse.json({ success: true, observaciones: nextObs });
    }

    return NextResponse.json({ success: false, error: 'Acción no soportada' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error guardando nota de auditoría' },
      { status: 500 }
    );
  }
}

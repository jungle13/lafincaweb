import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { registerManualKardexMovement } from '@/services/kardexService';
import type { KardexTipoMovimiento } from '@/types/categorias';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const insumoId = searchParams.get('insumo_id');
    const modo = searchParams.get('modo'); // KARDEX_POS | CONTROL_BODEGA | ALL
    const tipoMov = searchParams.get('tipo_movimiento');
    const desde = searchParams.get('desde');
    const hasta = searchParams.get('hasta');
    const limit = Math.min(500, Math.max(20, Number(searchParams.get('limit') || 200)));

    let qInsumos = supabase
      .from('catalogo_insumos')
      .select(
        'id, codigo, nombre, categoria, subcategoria_id, subcategoria_concepto, unidad_medida, medida_sistema, presentacion_compra, unidades_por_presentacion, tipo_control_inventario, costo_unitario_base, costo_unitario_kg, stock_actual_base, stock_minimo_base, activo'
      )
      .eq('activo', true)
      .in('tipo_control_inventario', ['KARDEX_POS', 'CONTROL_BODEGA'])
      .order('nombre', { ascending: true });

    if (modo === 'KARDEX_POS' || modo === 'CONTROL_BODEGA') {
      qInsumos = qInsumos.eq('tipo_control_inventario', modo);
    }

    let qMovs = supabase
      .from('kardex_movimientos')
      .select(
        '*, insumo:catalogo_insumos(id, codigo, nombre, subcategoria_concepto, unidad_medida, tipo_control_inventario)'
      )
      .order('created_at', { ascending: false })
      .limit(limit);

    if (insumoId) qMovs = qMovs.eq('insumo_id', insumoId);
    if (tipoMov && tipoMov !== 'TODOS') qMovs = qMovs.eq('tipo_movimiento', tipoMov);
    if (desde) qMovs = qMovs.gte('fecha', desde);
    if (hasta) qMovs = qMovs.lte('fecha', hasta);

    const [{ data: existencias, error: errIns }, { data: movimientos, error: errMov }] = await Promise.all([
      qInsumos,
      qMovs,
    ]);

    if (errIns) throw errIns;
    if (errMov) throw errMov;

    const list = existencias || [];
    const valorTotalInventario = list.reduce(
      (acc, i) =>
        acc + Number(i.stock_actual_base || 0) * Number(i.costo_unitario_base || i.costo_unitario_kg || 0),
      0
    );
    const bajosStock = list.filter(
      (i) => Number(i.stock_actual_base || 0) <= Number(i.stock_minimo_base || 0)
    ).length;

    return NextResponse.json({
      success: true,
      existencias: list,
      movimientos: movimientos || [],
      resumen: {
        totalInsumosControlados: list.length,
        bajosStock,
        valorTotalInventario: Math.round(valorTotalInventario),
      },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando Kardex' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const insumoId = String(body.insumo_id || '').trim();
    const tipoMovimiento = String(body.tipo_movimiento || '').toUpperCase() as KardexTipoMovimiento;
    const cantidadBase = Number(body.cantidad_base ?? body.cantidad ?? 0);
    const observacion = String(body.observacion || '').trim();
    const usuarioId = String(body.usuario_id || body.usuario || 'Administración').trim();
    const fecha = String(body.fecha || getColombiaDateStr()).slice(0, 10);

    if (!insumoId) {
      return NextResponse.json({ success: false, error: 'insumo_id es obligatorio.' }, { status: 400 });
    }
    if (!['MERMA', 'DANO_PERDIDA', 'TRASLADO_COCINA', 'AJUSTE_FISICO', 'DEVOLUCION', 'COMPRA'].includes(tipoMovimiento)) {
      return NextResponse.json({ success: false, error: 'tipo_movimiento inválido.' }, { status: 400 });
    }
    if (tipoMovimiento !== 'AJUSTE_FISICO' && (!Number.isFinite(cantidadBase) || cantidadBase <= 0)) {
      return NextResponse.json({ success: false, error: 'La cantidad debe ser mayor a 0.' }, { status: 400 });
    }

    const res = await registerManualKardexMovement(supabase, {
      insumoId,
      tipoMovimiento,
      origenModulo: body.origen_modulo || 'KARDEX_MANUAL',
      cantidadBase,
      costoUnitarioBase: body.costo_unitario_base !== undefined ? Number(body.costo_unitario_base) : undefined,
      fecha,
      referenciaDocumento: body.referencia_documento || null,
      observacion: observacion || `Registro manual Kardex (${tipoMovimiento})`,
      usuarioId,
    });

    // Si es TRASLADO_COCINA o MERMA manual desde Kardex, opcionalmente reflejar en registros_costeo_cocina
    if (body.sincronizar_costeo === true && (tipoMovimiento === 'TRASLADO_COCINA' || tipoMovimiento === 'MERMA')) {
      const { data: ins } = await supabase
        .from('catalogo_insumos')
        .select('id, nombre, subcategoria_concepto, categoria, unidad_medida, costo_unitario_base, costo_unitario_kg')
        .eq('id', insumoId)
        .maybeSingle();
      if (ins) {
        const cu = Number(ins.costo_unitario_base || ins.costo_unitario_kg || 0);
        await supabase.from('registros_costeo_cocina').insert({
          fecha,
          tipo: tipoMovimiento === 'MERMA' ? 'MERMA' : 'TRASLADO',
          insumo_id: ins.id,
          nombre_insumo: ins.nombre,
          categoria: ins.subcategoria_concepto || ins.categoria || 'Insumos',
          cantidad: Math.abs(cantidadBase),
          unidad: ins.unidad_medida || 'Und',
          costo_unitario: cu,
          valor_total: Math.round(Math.abs(cantidadBase) * cu),
          observaciones: observacion || `Desde Kardex (${tipoMovimiento})`,
        });
        void supabase.rpc('rpc_sync_costeo_diario', { p_fecha: fecha });
      }
    }

    return NextResponse.json({ success: true, result: res });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error registrando movimiento Kardex' },
      { status: 500 }
    );
  }
}

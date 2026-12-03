import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

function normProvName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: prov, error } = await supabase
      .from('proveedores')
      .select('*')
      .eq('id', params.id)
      .single();

    if (error || !prov) {
      return NextResponse.json({ success: false, error: 'Proveedor no encontrado' }, { status: 404 });
    }

    const [{ data: comprasAll }, { data: egresosAll }] = await Promise.all([
      supabase
        .from('compras')
        .select('id, periodo_id, fecha, numero_factura, proveedor, categoria, valor_total, estado_pago, valor_pagado, fecha_pago, comprobante_egreso, tipo_documento, puc_causacion, puc_pasivo')
        .order('fecha', { ascending: false }),
      supabase
        .from('comprobantes_egreso')
        .select('*')
        .order('fecha_pago', { ascending: false })
        .limit(100),
    ]);

    const key = normProvName(prov.nombre);
    const facturas = (comprasAll || [])
      .filter((c: any) => normProvName(c.proveedor) === key)
      .map((f: any) => {
        const valorTotal = Number(f.valor_total || 0);
        const estadoPago = String(f.estado_pago || 'PENDIENTE').toUpperCase();
        const valorPagado =
          estadoPago === 'PAGADO'
            ? Number(f.valor_pagado || 0) > 0
              ? Number(f.valor_pagado)
              : valorTotal
            : estadoPago === 'PARCIAL'
              ? Number(f.valor_pagado || 0)
              : 0;
        return {
          ...f,
          valor_total: valorTotal,
          valor_pagado: valorPagado,
          saldo_pendiente: Math.max(0, valorTotal - valorPagado),
          estado_pago: estadoPago,
        };
      });

    const egresos = (egresosAll || []).filter(
      (e: any) => e.proveedor_id === prov.id || normProvName(e.proveedor_nombre) === key
    );

    const total_comprado = facturas.reduce((a: number, f: any) => a + f.valor_total, 0);
    const total_pagado = facturas.reduce((a: number, f: any) => a + f.valor_pagado, 0);

    return NextResponse.json({
      success: true,
      proveedor: {
        ...prov,
        cantidad_facturas: facturas.length,
        total_comprado,
        total_pagado,
        saldo_pendiente: Math.max(0, total_comprado - total_pagado),
        facturas,
        egresos,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error consultando proveedor' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const body = await req.json();
    const cleanName = String(body?.nombre || '').trim();
    if (!cleanName) {
      return NextResponse.json({ success: false, error: 'El nombre del proveedor es obligatorio.' }, { status: 400 });
    }

    const tipoDoc = String(body?.tipo_documento || 'NIT').trim();
    const numDoc = String(body?.numero_documento || body?.rut_nit || '').trim();
    const dv =
      tipoDoc === 'NIT'
        ? String(body?.digito_verificacion || '').trim() || computeNitCheckDigit(numDoc)
        : String(body?.digito_verificacion || '').trim();

    const { data, error } = await supabase
      .from('proveedores')
      .update({
        nombre: cleanName,
        tipo_documento: tipoDoc,
        numero_documento: numDoc || null,
        digito_verificacion: dv || null,
        tipo_persona: String(body?.tipo_persona || 'JURIDICA').trim(),
        regimen_tributario: String(body?.regimen_tributario || 'RESPONSABLE_IVA').trim(),
        declarante_renta: body?.declarante_renta !== false,
        rut_nit: String(body?.rut_nit || numDoc || '').trim() || null,
        telefono: String(body?.telefono || '').trim() || null,
        celular_contacto: String(body?.celular_contacto || '').trim() || null,
        persona_contacto: String(body?.persona_contacto || '').trim() || null,
        correo: String(body?.correo || '').trim() || null,
        direccion: String(body?.direccion || '').trim() || null,
        ciudad: String(body?.ciudad || 'Cali').trim(),
        banco: String(body?.banco || '').trim() || null,
        tipo_cuenta: String(body?.tipo_cuenta || '').trim() || null,
        numero_cuenta: String(body?.numero_cuenta || '').trim() || null,
        condicion_pago: String(body?.condicion_pago || 'CONTADO').trim(),
        categoria_principal: String(body?.categoria_principal || 'Otros Insumos y Servicios').trim(),
        puc_pasivo_default: String(body?.puc_pasivo_default || '2205').trim(),
        descripcion: String(body?.descripcion || '').trim() || null,
        observaciones: String(body?.observaciones || body?.descripcion || '').trim() || null,
        activo: body?.activo !== false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id)
      .select('*')
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, proveedor: data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error actualizando proveedor' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = getSupabase();
    const { data: prov } = await supabase.from('proveedores').select('id, nombre').eq('id', params.id).single();
    if (!prov) {
      return NextResponse.json({ success: false, error: 'Proveedor no encontrado' }, { status: 404 });
    }

    const { count } = await supabase
      .from('compras')
      .select('id', { count: 'exact', head: true })
      .ilike('proveedor', prov.nombre);

    if ((count || 0) > 0) {
      const { error } = await supabase
        .from('proveedores')
        .update({ activo: false, updated_at: new Date().toISOString() })
        .eq('id', params.id);
      if (error) throw error;
      return NextResponse.json({ success: true, softDeleted: true });
    }

    const { error } = await supabase.from('proveedores').delete().eq('id', params.id);
    if (error) throw error;
    return NextResponse.json({ success: true, softDeleted: false });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error eliminando proveedor' }, { status: 500 });
  }
}

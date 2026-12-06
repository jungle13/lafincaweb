import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';
import { normalizeInsumoKey, normalizeProveedorKey } from '@/lib/categoryHierarchyEngine';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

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

export async function GET() {
  try {
    const supabase = getSupabase();
    const [{ data: provRows, error: errP }, { data: comprasRows, error: errC }] = await Promise.all([
      supabase.from('proveedores').select('*').eq('activo', true).order('nombre', { ascending: true }),
      supabase
        .from('compras')
        .select('id, fecha, numero_factura, proveedor, categoria, valor_total, estado_pago, valor_pagado, fecha_pago, comprobante_egreso, puc_pasivo')
        .order('fecha', { ascending: false }),
    ]);

    if (errP) throw errP;
    if (errC) throw errC;

    const comprasByNorm = new Map<string, any[]>();
    for (const c of comprasRows || []) {
      const k = normProvName(c.proveedor || '');
      if (!k) continue;
      if (!comprasByNorm.has(k)) comprasByNorm.set(k, []);
      comprasByNorm.get(k)!.push(c);
    }

    const proveedoresEnriquecidos = (provRows || []).map((p: any) => {
      const k = normProvName(p.nombre || '');
      const facturas = (comprasByNorm.get(k) || []).map((f: any) => {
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
          id: f.id,
          fecha: f.fecha,
          numero_factura: f.numero_factura || 'S/N',
          categoria: f.categoria || p.categoria_principal || '',
          valor_total: valorTotal,
          estado_pago: estadoPago,
          valor_pagado: valorPagado,
          saldo_pendiente: Math.max(0, valorTotal - valorPagado),
          fecha_pago: f.fecha_pago || null,
          comprobante_egreso: f.comprobante_egreso || null,
          puc_pasivo: f.puc_pasivo || p.puc_pasivo_default || '2205',
        };
      });

      const total_comprado = facturas.reduce((acc, f) => acc + f.valor_total, 0);
      const total_pagado = facturas.reduce((acc, f) => acc + f.valor_pagado, 0);
      const fechas_facturas = Array.from(new Set(facturas.map((f) => f.fecha)))
        .sort()
        .reverse();

      return {
        ...p,
        cantidad_facturas: facturas.length,
        total_comprado,
        total_pagado,
        saldo_pendiente: Math.max(0, total_comprado - total_pagado),
        fechas_facturas,
        ultima_compra: fechas_facturas[0] || null,
        facturas,
      };
    });

    let maxNum = 0;
    for (const p of provRows || []) {
      const m = String(p.codigo || '').match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    const siguienteCodigo = `PROV-${String(maxNum + 1).padStart(3, '0')}`;

    return NextResponse.json({
      success: true,
      proveedores: proveedoresEnriquecidos,
      siguienteCodigo,
    });
  } catch (err: any) {
    console.error('Error en GET /api/proveedores:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Error consultando proveedores' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const supabase = getSupabase();
    const body = await request.json();
    const cleanName = String(body?.nombre || '').trim();
    if (!cleanName) {
      return NextResponse.json({ success: false, error: 'El nombre del proveedor es obligatorio.' }, { status: 400 });
    }

    let finalCodigo = String(body?.codigo || '').trim().toUpperCase();
    if (!finalCodigo && !body?.id) {
      const { data: allProvs } = await supabase.from('proveedores').select('codigo');
      let maxNum = 0;
      for (const p of allProvs || []) {
        const m = String(p.codigo || '').match(/(\d+)$/);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
      finalCodigo = `PROV-${String(maxNum + 1).padStart(3, '0')}`;
    }

    const tipoDoc = String(body?.tipo_documento || 'NIT').trim();
    const numDoc = String(body?.numero_documento || body?.rut_nit || '').trim();
    const dv =
      tipoDoc === 'NIT'
        ? String(body?.digito_verificacion || '').trim() || computeNitCheckDigit(numDoc)
        : String(body?.digito_verificacion || '').trim();

    const recordPayload = {
      ...(finalCodigo ? { codigo: finalCodigo } : {}),
      nombre: cleanName,
      nombre_normalizado: normalizeInsumoKey(cleanName),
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
      ciudad: String(body?.ciudad || 'Cali').trim() || 'Cali',
      banco: String(body?.banco || '').trim() || null,
      tipo_cuenta: String(body?.tipo_cuenta || '').trim() || null,
      numero_cuenta: String(body?.numero_cuenta || '').trim() || null,
      condicion_pago: String(body?.condicion_pago || 'CONTADO').trim(),
      categoria_principal: String(body?.categoria_principal || 'Otros Insumos y Servicios').trim(),
      puc_pasivo_default: String(body?.puc_pasivo_default || '2205').trim(),
      descripcion: String(body?.descripcion || '').trim() || null,
      observaciones: String(body?.observaciones || body?.descripcion || '').trim() || null,
      nit_telefono: String(body?.nit_telefono || body?.telefono || numDoc || '').trim() || null,
      updated_at: new Date().toISOString(),
    };

    if (body?.id) {
      const { data, error } = await supabase
        .from('proveedores')
        .update(recordPayload)
        .eq('id', body.id)
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, proveedor: data });
    }

    if (!body?.id) {
      const { data: existingProvs } = await supabase
        .from('proveedores')
        .select('*')
        .eq('activo', true);
      const exactKey = normalizeInsumoKey(cleanName);
      const canonKey = normalizeProveedorKey(cleanName);
      const dup =
        (existingProvs || []).find((p: any) => normalizeInsumoKey(p.nombre) === exactKey) ||
        (existingProvs || []).find((p: any) => canonKey && normalizeProveedorKey(p.nombre) === canonKey);
      if (dup) {
        return NextResponse.json({ success: true, proveedor: dup, deduplicated: true });
      }
    }

    const { data, error } = await supabase
      .from('proveedores')
      .insert({ ...recordPayload, activo: true })
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json({ success: true, proveedor: data });
  } catch (err: any) {
    console.error('Error en POST /api/proveedores:', err);
    return NextResponse.json({ success: false, error: err?.message || 'Error guardando proveedor' }, { status: 500 });
  }
}

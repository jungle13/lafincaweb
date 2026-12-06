import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { assertPeriodOpen, resolvePeriodoIdFromFecha } from '@/lib/accountingPeriodGuard';
import {
  ensureNormalizedCatalogItem,
  ensureNormalizedProveedor,
  fetchHierarchyTree,
  normalizeTextKey,
  resolveClassificationForContext,
} from '@/lib/categoryHierarchyEngine';
import type { FacturaIAExtraida } from '@/types/categorias';
import { computePurchaseConversion } from '@/lib/inventoryConversionEngine';
import { applyPurchaseToCatalogAndKardex } from '@/services/kardexService';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const facturasInput = Array.isArray(body?.facturas) ? (body.facturas as FacturaIAExtraida[]) : [];

    if (facturasInput.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Debe enviar al menos una factura para importar.' },
        { status: 400 }
      );
    }

    const [{ flatOptions }, { data: existingCompras }] = await Promise.all([
      fetchHierarchyTree(supabase),
      supabase.from('compras').select('id, fecha, proveedor, numero_factura'),
    ]);

    const existingSet = new Set(
      (existingCompras || []).map(
        (c) =>
          `${String(c.fecha || '').slice(0, 10)}__${normalizeTextKey(c.proveedor || '')}__${normalizeTextKey(c.numero_factura || '')}`
      )
    );

    let creadas = 0;
    let insumosNuevos = 0;
    let proveedoresNuevos = 0;
    let omitidasDuplicadas = 0;
    const facturasCreadas: Record<string, unknown>[] = [];
    const errores: string[] = [];

    for (const fac of facturasInput) {
      const fecha = String(fac.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const proveedorRaw = String(fac.proveedor || '').trim();
      const items = Array.isArray(fac.items) ? fac.items : [];

      if (!proveedorRaw || items.length === 0) {
        errores.push(`Factura omitida por falta de proveedor o ítems (${fac.numero_factura || 'S/N'}).`);
        continue;
      }

      const numRaw = fac.numero_factura ? String(fac.numero_factura).trim() : '';
      if (numRaw) {
        const dupKey = `${fecha}__${normalizeTextKey(proveedorRaw)}__${normalizeTextKey(numRaw)}`;
        if (existingSet.has(dupKey)) {
          omitidasDuplicadas += 1;
          continue;
        }
      }

      const targetPeriodo = resolvePeriodoIdFromFecha(fecha);
      const periodCheck = await assertPeriodOpen(supabase, targetPeriodo);
      if (!periodCheck.ok) {
        errores.push(`${proveedorRaw} (${fecha}): ${periodCheck.error}`);
        continue;
      }

      const [provRes, { data: dsCode }] = await Promise.all([
        ensureNormalizedProveedor(supabase, { nombre: proveedorRaw, nit: fac.nit || null }),
        supabase.rpc('rpc_siguiente_consecutivo_causacion', {
          p_anio: Number(fecha.slice(0, 4)) || new Date().getFullYear(),
        }),
      ]);

      if (provRes.created) proveedoresNuevos += 1;

      const consecutivoCausacion = dsCode
        ? String(dsCode)
        : `DS-${fecha.slice(0, 4)}-${Date.now().toString().slice(-4)}`;
      const finalNumeroFactura = numRaw || consecutivoCausacion;
      const compraId = crypto.randomUUID();

      let subtotalItems = 0;
      const lineasToInsert: Record<string, unknown>[] = [];

      for (const it of items) {
        const cantPres = Number(it.cantidad || 1) || 1;
        const costoRaw = Number(it.costo_unitario || 0) || 0;
        const total = Number(it.valor_compra ?? cantPres * costoRaw) || 0;
        const conv = computePurchaseConversion({
          cantidadPresentacion: cantPres,
          unidadesPorPresentacion: 1,
          valorTotalLinea: total,
        });
        const cant = conv.cantidadBase;
        const costo = conv.costoUnitarioBase;
        subtotalItems += total;

        const resolvedClass = resolveClassificationForContext(flatOptions, {
          subcategoriaId: it.subcategoria_id || null,
          subcategoriaNombre: it.subcategoria_nombre || null,
          context: 'FACTURA_PROVEEDOR',
        });

        const subId = resolvedClass?.subcategoria_id || null;
        const subNombre = resolvedClass?.subcategoria_nombre || it.subcategoria_nombre || 'Otros Insumos';
        const prinId = resolvedClass?.categoria_principal_id || null;
        const prinNombre = resolvedClass?.categoria_principal_nombre || 'COSTO DIRECTO FACTURA PROVEEDOR';

        const tipoItem =
          resolvedClass?.naturaleza_gerencial === 'MANO_DE_OBRA'
            ? 'MANO_OBRA'
            : resolvedClass?.naturaleza_gerencial === 'COSTO_DIRECTO'
              ? 'INSUMO'
              : 'SERVICIO_GASTO';

        let insumoId = it.insumo_id || null;
        let insumoNombre = String(it.nombre_insumo || 'Insumo').trim();
        if (!insumoId) {
          const catRes = await ensureNormalizedCatalogItem(supabase, {
            nombre: insumoNombre,
            unidad: it.unidad || 'Und',
            costoUnitario: costo,
            subcategoriaId: subId,
            subcategoriaNombre: subNombre,
            tipoItem,
          });
          insumoId = catRes.id;
          insumoNombre = catRes.nombre;
          if (catRes.created) insumosNuevos += 1;
        }

        lineasToInsert.push({
          id: crypto.randomUUID(),
          compra_id: compraId,
          insumo_id: insumoId,
          fecha,
          numero_factura: finalNumeroFactura,
          proveedor: provRes.nombre,
          categoria: subNombre,
          categoria_principal_id: prinId,
          categoria_principal_nombre: prinNombre,
          subcategoria_id: subId,
          subcategoria_nombre: subNombre,
          puc_costo_gasto: resolvedClass?.codigo_puc || null,
          nombre_insumo: insumoNombre,
          detalle: insumoNombre,
          cantidad: cant,
          cantidad_kg: cant,
          unidad: it.unidad || 'Und',
          costo_unitario: costo,
          costo_unitario_kg: costo,
          valor_compra: total,
          costo_total: total,
          presentacion_compra: 'UNIDAD',
          unidades_por_presentacion: 1,
          cantidad_presentacion: cant,
          cantidad_base: cant,
          costo_unitario_base: costo,
          origen: 'Importador IA',
          observaciones: fac.observaciones || null,
          periodo_id: targetPeriodo,
        });
      }

      const uniqueSubs = Array.from(new Set(lineasToInsert.map((l) => String(l.subcategoria_nombre || ''))));
      const catHeader = uniqueSubs.length === 1 ? uniqueSubs[0] : `Mixta (${uniqueSubs.length} subcategorías)`;

      const { data: created, error: errCompra } = await supabase
        .from('compras')
        .insert({
          id: compraId,
          fecha,
          numero_factura: finalNumeroFactura,
          consecutivo_causacion: consecutivoCausacion,
          proveedor: provRes.nombre,
          tipo_documento: numRaw ? 'FACTURA_ELECTRONICA' : 'DOCUMENTO_SOPORTE',
          subtotal_base: Number(subtotalItems.toFixed(2)),
          valor_iva: 0,
          valor_inc: 0,
          descuento_nc: 0,
          retefuente_pct: 0,
          valor_retefuente: 0,
          reteica_pct: 0,
          valor_reteica: 0,
          valor_total: Number(subtotalItems.toFixed(2)),
          puc_causacion: null,
          puc_pasivo: null,
          observaciones: fac.observaciones || 'Importado en lote con IA',
          usuario: 'Administración / Importador IA',
          periodo_id: targetPeriodo,
          origen: 'Importador IA',
          categoria: catHeader,
          total_items: lineasToInsert.length,
        })
        .select('*')
        .single();

      if (errCompra) {
        errores.push(`${provRes.nombre}: ${errCompra.message}`);
        continue;
      }

      const { error: errDet } = await supabase.from('compras_detalle').insert(lineasToInsert);
      if (errDet) {
        await supabase.from('compras').delete().eq('id', compraId);
        errores.push(`${provRes.nombre}: ${errDet.message}`);
        continue;
      }

      for (const ln of lineasToInsert) {
        if (ln.insumo_id) {
          await applyPurchaseToCatalogAndKardex(supabase, {
            insumoId: String(ln.insumo_id),
            cantidadBase: Number(ln.cantidad_base || ln.cantidad || 0),
            costoUnitarioBase: Number(ln.costo_unitario_base || ln.costo_unitario || 0),
            fecha,
            origenModulo: 'FACTURA_PROVEEDOR',
            presentacionCompra: 'UNIDAD',
            cantidadPresentacion: Number(ln.cantidad_presentacion || ln.cantidad || 0),
            unidadesPorPresentacion: 1,
            referenciaDocumento: finalNumeroFactura,
            referenciaId: String(ln.id),
            idempotencyKey: `compra_detalle:${ln.id}`,
            observacion: `Importador IA · ${finalNumeroFactura} · ${provRes.nombre}`,
            usuarioId: 'Importador IA',
            numeroFacturaMeta: {
              numero: finalNumeroFactura,
              fecha,
              proveedor: provRes.nombre,
            },
          });
        }
      }

      existingSet.add(`${fecha}__${normalizeTextKey(provRes.nombre)}__${normalizeTextKey(finalNumeroFactura)}`);
      creadas += 1;
      facturasCreadas.push(created);
    }

    return NextResponse.json({
      success: true,
      creadas,
      insumosNuevos,
      proveedoresNuevos,
      omitidasDuplicadas,
      errores,
      facturas: facturasCreadas,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error en importación masiva IA' },
      { status: 500 }
    );
  }
}

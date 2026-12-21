import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { computeProductTaxSplit, normalizeTaxRate } from '@/lib/posCatalogUnifiedHelpers';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function requireAdminOrGestor(req: NextRequest): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const adminToken = req.headers.get(ADMIN_ACCESS_HEADER);
  if (adminToken) {
    const adminSession = await verifyAdminAccessToken(adminToken);
    if (adminSession) return { ok: true };
  }

  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const bearerToken = extractBearerToken(req);
  const session = await verifyAuthToken(bearerToken || cookieToken);
  if (!session) {
    return { ok: false, status: 401, error: 'Sesión no válida o expirada.' };
  }

  const sysRole = normalizeSystemRole(session.role, session.username);
  if (sysRole === 'ADMIN' || sysRole === 'GESTOR' || session.permissions?.acceso_admin_total === true) {
    return { ok: true };
  }

  return { ok: false, status: 403, error: 'Se requiere rol ADMIN o GESTOR para modificar productos.' };
}

// 1. GET: Listar productos para la venta (activos por defecto; ?include_inactive=1 para admin completo)
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const categoria = searchParams.get('categoria');
    const subcategoria = searchParams.get('subcategoria');
    const search = searchParams.get('search');
    const esReceta = searchParams.get('es_receta');
    const includeInactive =
      searchParams.get('include_inactive') === '1' || searchParams.get('include_inactive') === 'true';

    let query = supabase
      .from('productos_venta')
      .select('*')
      .order('categoria', { ascending: true })
      .order('subcategoria', { ascending: true })
      .order('nombre', { ascending: true });

    if (!includeInactive) {
      query = query.eq('activo', true);
    }

    if (categoria && categoria !== 'ALL') {
      query = query.eq('categoria', categoria);
    }

    if (subcategoria && subcategoria !== 'ALL') {
      query = query.eq('subcategoria', subcategoria);
    }

    if (esReceta === 'true') {
      query = query.eq('es_receta', true);
    } else if (esReceta === 'false') {
      query = query.eq('es_receta', false);
    }

    if (search && search.trim()) {
      const clean = search.trim();
      query = query.or(`nombre.ilike.%${clean}%,codigo.ilike.%${clean}%`);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = (data || []).map((p) => ({
      ...p,
      requiere_comanda: p.requiere_comanda !== false,
      controla_inventario: Boolean(p.controla_inventario),
      insumo_id: p.insumo_id ?? null,
      es_compuesto: Boolean(p.es_compuesto),
      es_grupo_menu_dia: Boolean(p.es_grupo_menu_dia),
      modo_precio: p.modo_precio ?? null,
      paso_menu_dia: p.paso_menu_dia ?? null,
      precio_editable_pos: Boolean(p.precio_editable_pos),
      activo: p.activo !== false,
      updated_at: p.updated_at ?? null,
    }));

    return NextResponse.json(
      { success: true, data: rows },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error cargando productos';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// 2. POST: Crear nuevo producto para la venta
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdminOrGestor(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const {
      codigo,
      nombre,
      categoria = 'PLATOS',
      subcategoria,
      unidad = 'ud',
      precio_total = 0,
      tarifa_impoconsumo = 8,
      tarifa_iva = 0,
      es_receta = true,
      activo = true,
      insumo_id = null,
      controla_inventario = false,
      requiere_comanda = true,
      tipo_control_inventario,
      existencia = 0,
      inv_minimo = 0,
      costo_unitario = 0,
    } = body;

    if (!nombre || !String(nombre).trim()) {
      return NextResponse.json({ error: 'El nombre del producto es obligatorio' }, { status: 400 });
    }

    const cleanCategoria = String(categoria || 'PLATOS').trim().toUpperCase();
    const cleanSubcategoria = String(subcategoria || cleanCategoria).trim().toUpperCase();
    const cleanCodigo =
      codigo && String(codigo).trim()
        ? String(codigo).trim()
        : `PRD-${Date.now().toString().slice(-4)}`;

    const taxRate = normalizeTaxRate(tarifa_impoconsumo);
    const split = computeProductTaxSplit(Number(precio_total) || 0, taxRate);

    let resolvedControlaInv = Boolean(controla_inventario);
    let resolvedExistencia = Number(existencia || 0);
    let resolvedInvMinimo = Number(inv_minimo || 0);
    let resolvedCosto = Number(costo_unitario || 0);

    if (insumo_id) {
      const { data: insRow } = await supabase
        .from('catalogo_insumos')
        .select('tipo_control_inventario, stock_actual_base, stock_minimo_base, costo_unitario_base, costo_unitario_kg')
        .eq('id', insumo_id)
        .maybeSingle();

      if (insRow) {
        if (tipo_control_inventario === 'KARDEX_POS' || insRow.tipo_control_inventario === 'KARDEX_POS') {
          resolvedControlaInv = true;
          if (insRow.tipo_control_inventario !== 'KARDEX_POS' && tipo_control_inventario === 'KARDEX_POS') {
            await supabase
              .from('catalogo_insumos')
              .update({ tipo_control_inventario: 'KARDEX_POS' })
              .eq('id', insumo_id);
          }
        }
        resolvedExistencia = Number(insRow.stock_actual_base || 0);
        resolvedInvMinimo = Number(insRow.stock_minimo_base || 0);
        if (Number(insRow.costo_unitario_base || insRow.costo_unitario_kg || 0) > 0) {
          resolvedCosto = Number(insRow.costo_unitario_base || insRow.costo_unitario_kg);
        }
      }
    }

    const nowIso = new Date().toISOString();
    const newProduct = {
      codigo: cleanCodigo,
      nombre: String(nombre).trim(),
      categoria: cleanCategoria,
      subcategoria: cleanSubcategoria,
      unidad: String(unidad || 'ud').trim(),
      precio_neto: split.precioNeto,
      tarifa_impoconsumo: split.tarifaImpoconsumo,
      impoconsumo: split.impoconsumo,
      tarifa_iva: Number(tarifa_iva) || 0,
      iva: 0,
      precio_total: split.precioTotal,
      es_receta: Boolean(es_receta),
      requiere_comanda: Boolean(requiere_comanda),
      activo: Boolean(activo),
      insumo_id: insumo_id || null,
      controla_inventario: resolvedControlaInv,
      existencia: resolvedExistencia,
      inv_minimo: resolvedInvMinimo,
      costo_unitario: resolvedCosto,
      updated_at: nowIso,
    };

    const { data: created, error } = await supabase
      .from('productos_venta')
      .insert([newProduct])
      .select()
      .single();

    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, data: created });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error creando producto';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// 3. PUT: Actualizar producto para la venta
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireAdminOrGestor(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const {
      id,
      codigo,
      nombre,
      categoria,
      subcategoria,
      unidad,
      precio_total,
      tarifa_impoconsumo,
      es_receta,
      requiere_comanda,
      activo,
      insumo_id,
      controla_inventario,
      tipo_control_inventario,
      existencia,
      inv_minimo,
      costo_unitario,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'El ID del producto es obligatorio' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = {
      updated_at: nowIso,
    };

    if (codigo !== undefined) updates.codigo = String(codigo).trim();
    if (nombre !== undefined) updates.nombre = String(nombre).trim();
    if (categoria !== undefined) updates.categoria = String(categoria).trim().toUpperCase();
    if (subcategoria !== undefined) updates.subcategoria = String(subcategoria).trim().toUpperCase();
    if (unidad !== undefined) updates.unidad = String(unidad).trim();
    if (requiere_comanda !== undefined) updates.requiere_comanda = Boolean(requiere_comanda);
    if (es_receta !== undefined) updates.es_receta = Boolean(es_receta);
    if (activo !== undefined) updates.activo = Boolean(activo);

    // Recalcular desglose tributario de forma consistente cuando cambia precio o tarifa
    if (precio_total !== undefined || tarifa_impoconsumo !== undefined) {
      let currentPrecioTotal = Number(precio_total);
      let currentTarifa = tarifa_impoconsumo;

      if (precio_total === undefined || tarifa_impoconsumo === undefined) {
        const { data: existing } = await supabase
          .from('productos_venta')
          .select('precio_total, tarifa_impoconsumo')
          .eq('id', id)
          .maybeSingle();

        if (precio_total === undefined) {
          currentPrecioTotal = Number(existing?.precio_total ?? 0);
        }
        if (tarifa_impoconsumo === undefined) {
          currentTarifa = existing?.tarifa_impoconsumo ?? 8;
        }
      }

      const split = computeProductTaxSplit(currentPrecioTotal, normalizeTaxRate(currentTarifa));
      updates.precio_total = split.precioTotal;
      updates.precio_neto = split.precioNeto;
      updates.impoconsumo = split.impoconsumo;
      updates.tarifa_impoconsumo = split.tarifaImpoconsumo;
    }

    if (insumo_id !== undefined) {
      updates.insumo_id = insumo_id || null;
      if (insumo_id) {
        const { data: insRow } = await supabase
          .from('catalogo_insumos')
          .select('tipo_control_inventario, stock_actual_base, stock_minimo_base, costo_unitario_base, costo_unitario_kg')
          .eq('id', insumo_id)
          .maybeSingle();
        if (insRow) {
          if (tipo_control_inventario === 'KARDEX_POS' && insRow.tipo_control_inventario !== 'KARDEX_POS') {
            await supabase
              .from('catalogo_insumos')
              .update({ tipo_control_inventario: 'KARDEX_POS' })
              .eq('id', insumo_id);
          }
          updates.controla_inventario =
            tipo_control_inventario === 'KARDEX_POS' || insRow.tipo_control_inventario === 'KARDEX_POS';
          updates.existencia = Number(insRow.stock_actual_base || 0);
          updates.inv_minimo = Number(insRow.stock_minimo_base || 0);
          if (Number(insRow.costo_unitario_base || insRow.costo_unitario_kg || 0) > 0) {
            updates.costo_unitario = Number(insRow.costo_unitario_base || insRow.costo_unitario_kg);
          }
        }
      } else if (controla_inventario !== undefined) {
        updates.controla_inventario = Boolean(controla_inventario);
      }
    }

    if (controla_inventario !== undefined && updates.controla_inventario === undefined) {
      updates.controla_inventario = Boolean(controla_inventario);
    }
    if (existencia !== undefined && updates.existencia === undefined) {
      updates.existencia = Number(existencia || 0);
    }
    if (inv_minimo !== undefined && updates.inv_minimo === undefined) {
      updates.inv_minimo = Number(inv_minimo || 0);
    }
    if (costo_unitario !== undefined && updates.costo_unitario === undefined) {
      updates.costo_unitario = Number(costo_unitario || 0);
    }

    const { data: updated, error } = await supabase
      .from('productos_venta')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, data: updated });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error actualizando producto';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// 4. DELETE: Soft-delete seguro por defecto; hard-delete solo si ?hard=1 y 0 referencias
export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireAdminOrGestor(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const wantHard = searchParams.get('hard') === '1' || searchParams.get('hard') === 'true';

    if (!id) {
      return NextResponse.json({ error: 'ID es requerido' }, { status: 400 });
    }

    const [ordenItemsRes, recetasRes, grupoOpcRes] = await Promise.all([
      supabase.from('pos_orden_items').select('id', { count: 'exact', head: true }).eq('producto_id', id),
      supabase.from('recetas_detalle').select('id', { count: 'exact', head: true }).eq('producto_id', id),
      supabase
        .from('pos_producto_grupo_opciones')
        .select('id', { count: 'exact', head: true })
        .eq('producto_ref_id', id),
    ]);

    const referencesCount =
      Number(ordenItemsRes.count || 0) +
      Number(recetasRes.count || 0) +
      Number(grupoOpcRes.count || 0);

    if (wantHard && referencesCount === 0) {
      const { error } = await supabase.from('productos_venta').delete().eq('id', id);
      if (error) throw error;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, softDeleted: false, referencesCount: 0 });
    }

    const nowIso = new Date().toISOString();
    const { error } = await supabase
      .from('productos_venta')
      .update({ activo: false, updated_at: nowIso })
      .eq('id', id);
    if (error) throw error;

    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({
      success: true,
      softDeleted: true,
      referencesCount,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error eliminando producto';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

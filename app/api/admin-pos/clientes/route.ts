import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { normalizePhoneDigits, validatePosClienteInput } from '@/lib/posClientesUtils';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';
import {
  canDeactivateOrDeleteCliente,
  enrichClientesWithSaldoCartera,
  filterClientesAdmin,
  type PosClienteAdminRecord,
  type SaldoCreditoRpcRow,
} from '@/lib/posAdminUsersClientsHelpers';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function authorizeManager(req: NextRequest): Promise<boolean> {
  const adminToken = req.headers.get(ADMIN_ACCESS_HEADER);
  if (adminToken) {
    const adminSession = await verifyAdminAccessToken(adminToken);
    if (adminSession) return true;
  }

  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const bearer = extractBearerToken(req);
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const session = await verifyAuthToken(bearer || cookieToken || elianaHeader);
  if (!session) return false;
  const role = normalizeSystemRole(session.role, session.username);
  return role === 'ADMIN' || role === 'GESTOR';
}

async function fetchSaldosCreditosSafe(supabase: ReturnType<typeof getSupabase>): Promise<SaldoCreditoRpcRow[]> {
  try {
    const { data, error } = await supabase.rpc('rpc_saldos_creditos_clientes');
    if (error || !Array.isArray(data)) return [];
    return data as SaldoCreditoRpcRow[];
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  try {
    if (!(await authorizeManager(req))) {
      return NextResponse.json({ success: false, error: 'No autorizado para consultar clientes.' }, { status: 403 });
    }

    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const telRaw = String(searchParams.get('telefono') || '').trim();
    const telNorm = telRaw.replace(/\D/g, '');
    const queryFilter = searchParams.get('q') || '';
    const estadoFilter = searchParams.get('estado') || '';

    if (telNorm.length >= 7) {
      const [{ data: match, error: mErr }, saldosRows] = await Promise.all([
        supabase
          .from('pos_clientes')
          .select('*')
          .eq('telefono_normalizado', telNorm)
          .maybeSingle(),
        fetchSaldosCreditosSafe(supabase),
      ]);
      if (mErr) throw mErr;
      const enriched = match
        ? enrichClientesWithSaldoCartera([match as PosClienteAdminRecord], saldosRows)[0]
        : null;
      return NextResponse.json({ success: true, cliente: enriched });
    }

    const [{ data, error }, saldosRows] = await Promise.all([
      supabase
        .from('pos_clientes')
        .select('*')
        .order('nombre', { ascending: true }),
      fetchSaldosCreditosSafe(supabase),
    ]);
    if (error) throw error;

    const enriched = enrichClientesWithSaldoCartera(
      (data || []) as PosClienteAdminRecord[],
      saldosRows
    );
    const filtered =
      queryFilter || estadoFilter
        ? filterClientesAdmin(enriched, {
            query: queryFilter,
            statusFilter: estadoFilter || 'TODOS',
          })
        : enriched;

    return NextResponse.json({ success: true, clientes: filtered });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error cargando clientes' },
      { status: 500 }
    );
  }
}

async function getClientePortfolioSummary(
  supabase: ReturnType<typeof getSupabase>,
  target: {
    id: string;
    nombre?: string | null;
    telefono?: string | null;
    telefono_normalizado?: string | null;
  }
): Promise<{ saldo: number; movCount: number; ordCount: number }> {
  const targetTelNorm = normalizePhoneDigits(target.telefono_normalizado || target.telefono);
  const targetNameNorm = String(target.nombre || '').trim().toLowerCase();

  const [{ data: movsById }, { data: fallbackMovs }, { count: ordCount }] = await Promise.all([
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
  for (const m of fallbackMovs || []) {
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
}

export async function POST(req: NextRequest) {
  try {
    if (!(await authorizeManager(req))) {
      return NextResponse.json({ success: false, error: 'Solo Administrador o Gestor pueden crear clientes.' }, { status: 403 });
    }
    const body = await req.json();
    const val = validatePosClienteInput({
      nombre: body?.nombre,
      telefono: body?.telefono,
      direccion: body?.direccion,
      notas: body?.notas,
    });
    if (!val.valid) {
      return NextResponse.json({ success: false, code: 'VALIDATION_ERROR', error: val.error }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: dup } = await supabase
      .from('pos_clientes')
      .select('id, nombre')
      .eq('telefono_normalizado', val.telefono_normalizado)
      .maybeSingle();
    if (dup) {
      return NextResponse.json(
        {
          success: false,
          code: 'DUPLICATE_PHONE',
          existingClienteNombre: dup.nombre,
          error: `El teléfono ${val.telefono} ya está registrado para "${dup.nombre}".`,
        },
        { status: 409 }
      );
    }

    const { data, error } = await supabase
      .from('pos_clientes')
      .insert({
        nombre: val.nombre,
        telefono: val.telefono,
        telefono_normalizado: val.telefono_normalizado,
        direccion: val.direccion,
        barrio: String(body?.barrio || '').trim(),
        correo: String(body?.correo || '').trim(),
        notas: val.notas,
        etiqueta: String(body?.etiqueta || 'DOMICILIO').trim() || 'DOMICILIO',
        activo: true,
      })
      .select('*')
      .single();
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, cliente: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error creando cliente' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    if (!(await authorizeManager(req))) {
      return NextResponse.json({ success: false, error: 'Solo Administrador o Gestor pueden editar clientes.' }, { status: 403 });
    }
    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const supabase = getSupabase();
    const { data: current } = await supabase
      .from('pos_clientes')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (!current) {
      return NextResponse.json({ success: false, error: 'Cliente no encontrado.' }, { status: 404 });
    }

    const val = validatePosClienteInput({
      nombre: body?.nombre ?? current.nombre,
      telefono: body?.telefono ?? current.telefono,
      direccion: body?.direccion ?? current.direccion,
      notas: body?.notas ?? current.notas,
    });
    if (!val.valid) {
      return NextResponse.json({ success: false, code: 'VALIDATION_ERROR', error: val.error }, { status: 400 });
    }

    const { data: dupOther } = await supabase
      .from('pos_clientes')
      .select('id, nombre')
      .eq('telefono_normalizado', val.telefono_normalizado)
      .neq('id', id)
      .maybeSingle();
    if (dupOther) {
      return NextResponse.json(
        {
          success: false,
          code: 'DUPLICATE_PHONE',
          existingClienteNombre: dupOther.nombre,
          error: `El teléfono ${val.telefono} ya está registrado para "${dupOther.nombre}".`,
        },
        { status: 409 }
      );
    }

    const nextActivo = body?.activo !== undefined ? body.activo !== false : current.activo !== false;
    if (!nextActivo && current.activo !== false) {
      const portfolio = await getClientePortfolioSummary(supabase, current);
      const guard = canDeactivateOrDeleteCliente(portfolio.saldo);
      if (!guard.allowed) {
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

    const { data, error } = await supabase
      .from('pos_clientes')
      .update({
        nombre: val.nombre,
        telefono: val.telefono,
        telefono_normalizado: val.telefono_normalizado,
        direccion: val.direccion,
        barrio: body?.barrio !== undefined ? String(body.barrio || '').trim() : current.barrio,
        correo: body?.correo !== undefined ? String(body.correo || '').trim() : current.correo,
        etiqueta: body?.etiqueta !== undefined ? String(body.etiqueta || 'DOMICILIO').trim() || 'DOMICILIO' : current.etiqueta,
        notas: val.notas,
        activo: nextActivo,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, cliente: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando cliente' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!(await authorizeManager(req))) {
      return NextResponse.json({ success: false, error: 'Solo Administrador o Gestor pueden eliminar clientes.' }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const supabase = getSupabase();
    const { data: current } = await supabase
      .from('pos_clientes')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (!current) {
      return NextResponse.json({ success: true, deleted: false, softDeleted: false });
    }

    const portfolio = await getClientePortfolioSummary(supabase, current);
    const guard = canDeactivateOrDeleteCliente(portfolio.saldo);
    if (!guard.allowed) {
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
        .eq('id', id)
        .select('*')
        .single();
      if (sdErr) throw sdErr;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, deleted: false, softDeleted: true, cliente: softDel });
    }

    const { error } = await supabase.from('pos_clientes').delete().eq('id', id);
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, deleted: true, softDeleted: false });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando cliente' },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_ACCESS_HEADER,
  AUTH_COOKIE_NAME,
  normalizeSystemRole,
  verifyAdminAccessToken,
  verifyAuthToken,
} from '@/lib/authServer';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';
import {
  buildCanonicalPrinterKey,
  deduplicatePrintersAndRemapCajas,
  type CajaPrinterRefLike,
  type PrinterDeviceLike,
} from '@/lib/posPrinterDeduplicator';

export const dynamic = 'force-dynamic';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(url, key, { auth: { persistSession: false } });
}

async function isAdminOrBoundCajaReq(req: NextRequest): Promise<boolean> {
  const adminAccessTok = req.headers.get(ADMIN_ACCESS_HEADER)?.trim();
  if (adminAccessTok && (await verifyAdminAccessToken(adminAccessTok))) {
    return true;
  }
  const cookieToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const elianaHeader = req.headers.get('x-eliana-token')?.trim() || null;
  const token = cookieToken || bearer || elianaHeader;
  const session = await verifyAuthToken(token);
  if (session) {
    const role = normalizeSystemRole(session.role, session.username);
    if (role === 'ADMIN' || role === 'GESTOR' || role === 'OPERATIVO_POS') {
      return true;
    }
  }
  const devId = req.headers.get('x-eliana-device-id')?.trim() || '';
  if (devId) {
    const supabase = getSupabase();
    const { data: boundCaja } = await supabase
      .from('pos_cajas')
      .select('id, tipo_terminal, activa')
      .eq('device_id', devId)
      .eq('activa', true)
      .maybeSingle();
    if (boundCaja && boundCaja.tipo_terminal !== 'COMANDERO_SALON') {
      return true;
    }
  }
  return false;
}

export async function GET() {
  try {
    const supabase = getSupabase();
    const [{ data: dispositivos, error }, { data: cajas }] = await Promise.all([
      supabase
        .from('pos_dispositivos')
        .select('*')
        .order('tipo', { ascending: true })
        .order('nombre', { ascending: true }),
      supabase
        .from('pos_cajas')
        .select('id, nombre, es_principal, tipo_terminal, ip_local, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id')
        .eq('activa', true)
        .order('es_principal', { ascending: false })
        .order('nombre', { ascending: true }),
    ]);
    if (error) throw error;
    return NextResponse.json({
      success: true,
      dispositivos: dispositivos || [],
      cajas: cajas || [],
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando dispositivos' },
      { status: 500 }
    );
  }
}

async function persistDeduplicationCleanup(
  supabase: ReturnType<typeof getSupabase>
): Promise<{
  dispositivos: PrinterDeviceLike[];
  cajas: CajaPrinterRefLike[];
  removedIds: string[];
  remappedIds: Record<string, string>;
}> {
  const [{ data: allDevices }, { data: allCajas }] = await Promise.all([
    supabase
      .from('pos_dispositivos')
      .select('*')
      .order('created_at', { ascending: true }),
    supabase
      .from('pos_cajas')
      .select('id, nombre, es_principal, tipo_terminal, ip_local, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id'),
  ]);

  const result = deduplicatePrintersAndRemapCajas(
    (allDevices || []) as PrinterDeviceLike[],
    (allCajas || []) as CajaPrinterRefLike[]
  );

  if (result.removedIds.length > 0) {
    const originalById = new Map(
      ((allCajas || []) as CajaPrinterRefLike[]).map((c) => [c.id, c])
    );
    for (const caja of result.cajas) {
      const prev = originalById.get(caja.id);
      if (
        prev &&
        (prev.impresora_recibos_id !== caja.impresora_recibos_id ||
          prev.impresora_comandas_id !== caja.impresora_comandas_id ||
          prev.monedero_dispositivo_id !== caja.monedero_dispositivo_id)
      ) {
        await supabase
          .from('pos_cajas')
          .update({
            impresora_recibos_id: caja.impresora_recibos_id || null,
            impresora_comandas_id: caja.impresora_comandas_id || null,
            monedero_dispositivo_id: caja.monedero_dispositivo_id || null,
          })
          .eq('id', caja.id);
      }
    }
    await supabase.from('pos_dispositivos').delete().in('id', result.removedIds);
  }

  return result;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabase();

    // Limpieza y deduplicación explícita del catálogo de impresoras sin perder asignaciones
    if (body?.action === 'DEDUPLICATE_AND_CLEAN') {
      if (!(await isAdminOrBoundCajaReq(req))) {
        return NextResponse.json({ success: false, error: 'No autorizado para limpiar dispositivos.' }, { status: 403 });
      }
      const cleaned = await persistDeduplicationCleanup(supabase);
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({
        success: true,
        dispositivos: cleaned.dispositivos,
        cajas: cleaned.cajas,
        removedIds: cleaned.removedIds,
        remappedIds: cleaned.remappedIds,
      });
    }

    // Auto-registro idempotente de impresoras detectadas en red/USB desde Caja Principal
    if (body?.action === 'AUTO_REGISTER_DETECTED') {
      const detected = Array.isArray(body?.detected) ? body.detected : [];
      const [{ data: existingCatalog }, { data: existingCajas }] = await Promise.all([
        supabase
          .from('pos_dispositivos')
          .select('*')
          .order('created_at', { ascending: true }),
        supabase
          .from('pos_cajas')
          .select('id, nombre, es_principal, tipo_terminal, ip_local, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id'),
      ]);

      const initialDedup = deduplicatePrintersAndRemapCajas(
        (existingCatalog || []) as PrinterDeviceLike[],
        (existingCajas || []) as CajaPrinterRefLike[]
      );
      const catalogByKey = new Map<string, PrinterDeviceLike>();
      for (const row of initialDedup.dispositivos) {
        catalogByKey.set(buildCanonicalPrinterKey(row), row);
      }

      const registered: PrinterDeviceLike[] = [];
      let hadCollisions = initialDedup.removedIds.length > 0;

      for (const item of detected) {
        const direccion = String(item?.direccion || '').trim();
        if (!direccion) continue;
        const tipo = String(item?.tipo || 'IMPRESORA_TERMICA');
        const conexion = String(item?.conexion || (direccion.startsWith('usb:') ? 'USB_WINDOWS' : 'LAN_9100'));
        const defaultName =
          String(item?.nombre || '').trim() ||
          (direccion.startsWith('usb:')
            ? `Impresora USB (${direccion.replace('usb:', '')})`
            : `Impresora Red (${direccion})`);

        const candidateKey = buildCanonicalPrinterKey({
          id: '',
          direccion,
          conexion,
          tipo,
          nombre: defaultName,
          port_name: item?.port_name ? String(item.port_name) : null,
          is_network_port: Boolean(item?.is_network_port),
          caja_host_usb_id: item?.caja_host_usb_id || body?.caja_id || null,
        });

        const existing = catalogByKey.get(candidateKey);

        if (existing && existing.id) {
          hadCollisions = true;
          const { data: upd } = await supabase
            .from('pos_dispositivos')
            .update({
              estado_conexion: 'ONLINE',
              caja_host_usb_id: item?.caja_host_usb_id || existing.caja_host_usb_id || null,
              host_ip_lan: item?.host_ip_lan || existing.host_ip_lan || null,
              ultima_deteccion_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .select('*')
            .single();
          if (upd) {
            catalogByKey.set(candidateKey, upd as PrinterDeviceLike);
            registered.push(upd as PrinterDeviceLike);
          }
        } else {
          const { data: ins } = await supabase
            .from('pos_dispositivos')
            .insert({
              nombre: defaultName,
              tipo,
              conexion,
              direccion,
              rol_uso: 'SIN_ASIGNAR',
              caja_host_usb_id: item?.caja_host_usb_id || null,
              host_ip_lan: item?.host_ip_lan || null,
              tiene_monedero_rj11: Boolean(item?.tiene_monedero_rj11),
              modelo_hardware: String(item?.modelo_hardware || 'GENERICA_TERMICA'),
              modelo_monedero: String(item?.modelo_monedero || 'UNIVERSAL_RJ11'),
              ancho_papel: Number(item?.ancho_papel || 58),
              estado_conexion: 'ONLINE',
              ultima_deteccion_at: new Date().toISOString(),
              activo: true,
            })
            .select('*')
            .single();
          if (ins) {
            catalogByKey.set(candidateKey, ins as PrinterDeviceLike);
            registered.push(ins as PrinterDeviceLike);
          }
        }
      }

      if (hadCollisions) {
        await persistDeduplicationCleanup(supabase);
      }

      // Auto-asignación segura: SOLO asigna impresora_recibos_id si la caja no tiene ninguna
      // Y el dispositivo es USB local de esa misma caja (caja_host_usb_id === caja_id).
      if (body?.caja_id && registered.length > 0) {
        const localUsbPrinter = registered.find(
          (d) =>
            String(d?.conexion || '').toUpperCase() === 'USB_WINDOWS' &&
            Boolean(d?.id) &&
            String(d?.caja_host_usb_id || '') === String(body.caja_id)
        );
        if (localUsbPrinter?.id) {
          const { data: cajaRow } = await supabase
            .from('pos_cajas')
            .select('id, tipo_terminal, impresora_recibos_id')
            .eq('id', body.caja_id)
            .maybeSingle();
          if (cajaRow && cajaRow.tipo_terminal === 'CAJA_COBRO' && !cajaRow.impresora_recibos_id) {
            await supabase
              .from('pos_cajas')
              .update({ impresora_recibos_id: localUsbPrinter.id })
              .eq('id', cajaRow.id);
          }
        }
      }
      await bumpPosCatalogVersion(supabase);
      const [{ data: fullDispositivos }, { data: fullCajas }] = await Promise.all([
        supabase
          .from('pos_dispositivos')
          .select('*')
          .eq('activo', true)
          .order('created_at', { ascending: true }),
        supabase
          .from('pos_cajas')
          .select('id, nombre, es_principal, tipo_terminal, ip_local, activa, impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id'),
      ]);
      const finalDedup = deduplicatePrintersAndRemapCajas(
        (fullDispositivos || registered) as PrinterDeviceLike[],
        (fullCajas || []) as CajaPrinterRefLike[]
      );
      return NextResponse.json({
        success: true,
        dispositivos: finalDedup.dispositivos,
        cajas: finalDedup.cajas,
        registered,
      });
    }

    if (!(await isAdminOrBoundCajaReq(req))) {
      return NextResponse.json({ success: false, error: 'No autorizado para registrar dispositivos.' }, { status: 403 });
    }

    const nombre = String(body?.nombre || '').trim();
    const tipo = String(body?.tipo || 'IMPRESORA_TERMICA');
    const conexion = String(body?.conexion || 'LAN_9100');
    const direccion = String(body?.direccion || '').trim();
    const rol_uso = String(body?.rol_uso || 'SIN_ASIGNAR');
    if (!nombre) {
      return NextResponse.json({ success: false, error: 'Nombre requerido.' }, { status: 400 });
    }

    // Upsert idempotente por clave canónica en POST manual (nunca insert ciego)
    const { data: existingRows } = await supabase
      .from('pos_dispositivos')
      .select('*')
      .order('created_at', { ascending: true });
    const targetKey = buildCanonicalPrinterKey({
      id: String(body?.id || ''),
      nombre,
      tipo,
      conexion,
      direccion,
      caja_host_usb_id: body?.caja_host_usb_id || null,
      port_name: body?.port_name ? String(body.port_name) : null,
      is_network_port: Boolean(body?.is_network_port),
    });
    const matched = ((existingRows || []) as PrinterDeviceLike[]).find(
      (r) =>
        (body?.id && String(r.id) === String(body.id)) ||
        buildCanonicalPrinterKey(r) === targetKey
    );

    if (matched?.id) {
      const { data: upd, error: updErr } = await supabase
        .from('pos_dispositivos')
        .update({
          nombre,
          tipo,
          conexion,
          direccion: direccion || String(matched.direccion || ''),
          rol_uso,
          caja_asignada_id: body?.caja_asignada_id ?? matched.caja_asignada_id ?? null,
          caja_host_usb_id: body?.caja_host_usb_id ?? matched.caja_host_usb_id ?? null,
          host_ip_lan: body?.host_ip_lan ?? matched.host_ip_lan ?? null,
          tiene_monedero_rj11: body?.tiene_monedero_rj11 !== undefined ? Boolean(body.tiene_monedero_rj11) : Boolean(matched.tiene_monedero_rj11),
          nombre_monedero: body?.nombre_monedero ? String(body.nombre_monedero).trim() : matched.nombre_monedero ?? null,
          modelo_monedero: String(body?.modelo_monedero || matched.modelo_monedero || 'UNIVERSAL_RJ11'),
          modelo_hardware: String(body?.modelo_hardware || matched.modelo_hardware || 'GENERICA_TERMICA'),
          ancho_papel: Number(body?.ancho_papel || matched.ancho_papel || 58),
          es_contingencia_cocina: body?.es_contingencia_cocina !== undefined ? Boolean(body.es_contingencia_cocina) : Boolean(matched.es_contingencia_cocina),
          estado_conexion: 'ONLINE',
          activo: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', matched.id)
        .select('*')
        .single();
      if (updErr) throw updErr;
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, dispositivo: upd, upserted: true });
    }

    const { data, error } = await supabase
      .from('pos_dispositivos')
      .insert({
        ...(body?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(body.id))
          ? { id: String(body.id) }
          : {}),
        nombre,
        tipo,
        conexion,
        direccion,
        rol_uso,
        caja_asignada_id: body?.caja_asignada_id || null,
        caja_host_usb_id: body?.caja_host_usb_id || null,
        host_ip_lan: body?.host_ip_lan || null,
        tiene_monedero_rj11: Boolean(body?.tiene_monedero_rj11),
        nombre_monedero: body?.nombre_monedero ? String(body.nombre_monedero).trim() : null,
        modelo_monedero: String(body?.modelo_monedero || 'UNIVERSAL_RJ11'),
        modelo_hardware: String(body?.modelo_hardware || 'GENERICA_TERMICA'),
        ancho_papel: Number(body?.ancho_papel || 58),
        es_contingencia_cocina: Boolean(body?.es_contingencia_cocina),
        estado_conexion: 'ONLINE',
        activo: true,
      })
      .select('*')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, dispositivo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error guardando dispositivo' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabase();

    // Cambio rápido de contingencia: permite desviar comandas desde Caja o Admin
    if (body?.action === 'SET_CONTINGENCIA_COCINA') {
      const targetId = String(body?.id || '').trim();
      await supabase
        .from('pos_dispositivos')
        .update({ es_contingencia_cocina: false, updated_at: new Date().toISOString() })
        .neq('id', targetId || '00000000-0000-0000-0000-000000000000');

      if (targetId) {
        const { data, error } = await supabase
          .from('pos_dispositivos')
          .update({ es_contingencia_cocina: true, updated_at: new Date().toISOString() })
          .eq('id', targetId)
          .select('*')
          .single();
        if (error) throw error;
        await bumpPosCatalogVersion(supabase);
        return NextResponse.json({ success: true, dispositivo: data });
      }
      await bumpPosCatalogVersion(supabase);
      return NextResponse.json({ success: true, dispositivo: null });
    }

    if (!(await isAdminOrBoundCajaReq(req))) {
      return NextResponse.json({ success: false, error: 'No autorizado para editar dispositivos.' }, { status: 403 });
    }

    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const { data, error } = await supabase
      .from('pos_dispositivos')
      .update({
        nombre: String(body?.nombre || '').trim(),
        tipo: String(body?.tipo || 'IMPRESORA_TERMICA'),
        conexion: String(body?.conexion || 'LAN_9100'),
        direccion: String(body?.direccion || '').trim(),
        rol_uso: String(body?.rol_uso || 'SIN_ASIGNAR'),
        caja_asignada_id: body?.caja_asignada_id || null,
        tiene_monedero_rj11: Boolean(body?.tiene_monedero_rj11),
        nombre_monedero: body?.nombre_monedero ? String(body.nombre_monedero).trim() : null,
        modelo_monedero: String(body?.modelo_monedero || 'UNIVERSAL_RJ11'),
        modelo_hardware: String(body?.modelo_hardware || 'GENERICA_TERMICA'),
        ancho_papel: Number(body?.ancho_papel || 58),
        es_contingencia_cocina: Boolean(body?.es_contingencia_cocina),
        activo: body?.activo !== false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true, dispositivo: data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error actualizando dispositivo' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!(await isAdminOrBoundCajaReq(req))) {
      return NextResponse.json({ success: false, error: 'No autorizado para eliminar dispositivos.' }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ success: false, error: 'Falta id.' }, { status: 400 });

    const supabase = getSupabase();
    // Limpiar atómicamente cualquier referencia en pos_cajas para no dejar IDs huérfanos
    await Promise.all([
      supabase
        .from('pos_cajas')
        .update({ impresora_recibos_id: null })
        .eq('impresora_recibos_id', id),
      supabase
        .from('pos_cajas')
        .update({ impresora_comandas_id: null })
        .eq('impresora_comandas_id', id),
      supabase
        .from('pos_cajas')
        .update({ monedero_dispositivo_id: null })
        .eq('monedero_dispositivo_id', id),
    ]);
    const { error } = await supabase.from('pos_dispositivos').delete().eq('id', id);
    if (error) throw error;
    await bumpPosCatalogVersion(supabase);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error eliminando dispositivo' },
      { status: 500 }
    );
  }
}

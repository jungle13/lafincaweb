import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { AUTH_COOKIE_NAME, normalizeSystemRole, verifyAuthToken } from '@/lib/authServer';
import { verifySupervisorPin } from '@/lib/supervisorAuth';
import { registrarMermaPorCancelacionComandada } from '@/services/kardexService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const clienteId = searchParams.get('cliente_id');
    const includeCatalog = searchParams.get('include_catalog') === '1';
    const isLite = searchParams.get('lite') === '1';
    const queryStr = (searchParams.get('q') || '').trim();

    if (isLite) {
      let qBuilder = supabase
        .from('crm_clientes')
        .select('id, codigo, nombre_contacto, telefono, empresa_entidad, direccion')
        .eq('activo', true)
        .order('updated_at', { ascending: false })
        .limit(80);
      if (queryStr) {
        const safeQ = queryStr.replace(/[%_,]/g, '');
        qBuilder = qBuilder.or(
          `nombre_contacto.ilike.%${safeQ}%,telefono.ilike.%${safeQ}%,empresa_entidad.ilike.%${safeQ}%`
        );
      }
      const { data, error } = await qBuilder;
      if (error) throw error;
      return NextResponse.json({ success: true, clientes: data || [] });
    }

    const [clientesRes, pedidosRes, bitacoraRes, productosRes, insumosRes] = await Promise.all([
      supabase
        .from('crm_clientes')
        .select('*')
        .eq('activo', true)
        .order('updated_at', { ascending: false }),
      supabase
        .from('crm_pedidos')
        .select('*, items:crm_pedido_items(*)')
        .order('fecha_entrega', { ascending: true })
        .order('created_at', { ascending: false }),
      clienteId
        ? supabase
            .from('crm_bitacora_seguimiento')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('fecha_evento', { ascending: false })
            .limit(100)
        : supabase
            .from('crm_bitacora_seguimiento')
            .select('*')
            .order('fecha_evento', { ascending: false })
            .limit(120),
      includeCatalog
        ? supabase
            .from('productos_venta')
            .select('id, codigo, nombre, categoria, subcategoria, unidad, precio_total, paso_menu_dia, orden_menu_dia, es_compuesto, activo')
            .eq('activo', true)
            .order('nombre', { ascending: true })
        : Promise.resolve({ data: null, error: null }),
      includeCatalog
        ? supabase
            .from('catalogo_insumos')
            .select('id, codigo, nombre, subcategoria_concepto, categoria, unidad_medida, costo_unitario_base, costo_unitario_kg')
            .eq('activo', true)
            .order('nombre', { ascending: true })
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (clientesRes.error) throw clientesRes.error;
    if (pedidosRes.error) throw pedidosRes.error;
    if (bitacoraRes.error) throw bitacoraRes.error;

    return NextResponse.json({
      success: true,
      clientes: clientesRes.data || [],
      pedidos: pedidosRes.data || [],
      bitacora: bitacoraRes.data || [],
      ...(includeCatalog
        ? {
            productosPos: productosRes.data || [],
            insumosCatalog: insumosRes.data || [],
          }
        : {}),
    });
  } catch (err: unknown) {
    console.error('Error en GET /api/crm:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error consultando CRM' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = String(body.action || '').trim();
    const today = getColombiaDateStr();

    if (action === 'CREAR_CLIENTE' || action === 'ACTUALIZAR_CLIENTE' || action === 'GUARDAR_CLIENTE_DOMICILIO') {
      const nombreContacto = String(body.nombre_contacto || body.nombre || '').trim();
      const telefono = String(body.telefono || '').trim();
      const telNorm = telefono.replace(/\D/g, '');
      const permitirSinTel = Boolean(body.permitir_sin_telefono);
      const empresaEntidad = body.empresa_entidad ?? body.empresa;
      const empresaClean = empresaEntidad ? String(empresaEntidad).trim() || null : null;

      if (!nombreContacto || (!permitirSinTel && telNorm.length < 7)) {
        return NextResponse.json(
          { success: false, error: 'Nombre de contacto y teléfono válido (mín. 7 dígitos) son obligatorios.' },
          { status: 400 }
        );
      }

      if (body.id) {
        const { data, error } = await supabase
          .from('crm_clientes')
          .update({
            nombre_contacto: nombreContacto,
            telefono,
            telefono_normalizado: telNorm,
            empresa_entidad: empresaClean,
            direccion: body.direccion ? String(body.direccion).trim() : null,
            barrio: body.barrio ? String(body.barrio).trim() : null,
            correo: body.correo ? String(body.correo).trim() : null,
            notas: body.notas ? String(body.notas).trim() : null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', body.id)
          .select('*')
          .single();
        if (error) throw error;
        return NextResponse.json({ success: true, cliente: data });
      }

      if (telNorm.length >= 7) {
        const { data: existingTel } = await supabase
          .from('crm_clientes')
          .select('*')
          .eq('telefono_normalizado', telNorm)
          .eq('activo', true)
          .limit(1)
          .maybeSingle();

        if (existingTel) {
          return NextResponse.json({ success: true, cliente: existingTel, deduplicated: true });
        }
      }

      const { data: allCli } = await supabase.from('crm_clientes').select('codigo');
      let maxCli = 0;
      for (const c of allCli || []) {
        const m = String(c.codigo || '').match(/(\d+)$/);
        if (m) maxCli = Math.max(maxCli, Number(m[1]));
      }
      const codigo = `CLI-${String(maxCli + 1).padStart(4, '0')}`;

      const { data, error } = await supabase
        .from('crm_clientes')
        .insert({
          codigo,
          nombre_contacto: nombreContacto,
          telefono,
          telefono_normalizado: telNorm,
          empresa_entidad: empresaClean,
          direccion: body.direccion ? String(body.direccion).trim() : null,
          barrio: body.barrio ? String(body.barrio).trim() : null,
          correo: body.correo ? String(body.correo).trim() : null,
          etapa_seguimiento: 'NUEVO',
          notas: body.notas ? String(body.notas).trim() : null,
          ultima_interaccion_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, cliente: data });
    }

    if (action === 'REGISTRAR_BITACORA') {
      const clienteId = String(body.cliente_id || '').trim();
      const nota = String(body.nota || '').trim();
      if (!clienteId || !nota) {
        return NextResponse.json(
          { success: false, error: 'Cliente y nota de seguimiento son obligatorios.' },
          { status: 400 }
        );
      }

      const tipoEvento = ['LLAMADA', 'INTENTO_CONTACTO', 'WHATSAPP_MENU', 'NOTA', 'PEDIDO_CREADO', 'ACTUALIZACION_POS'].includes(
        String(body.tipo_evento || '').toUpperCase()
      )
        ? String(body.tipo_evento).toUpperCase()
        : 'LLAMADA';

      const nowIso = new Date().toISOString();
      const { data: evento, error } = await supabase
        .from('crm_bitacora_seguimiento')
        .insert({
          cliente_id: clienteId,
          tipo_evento: tipoEvento,
          resultado_llamada: body.resultado_llamada ? String(body.resultado_llamada).trim() : null,
          telefono_marcado: body.telefono_marcado ? String(body.telefono_marcado).trim() : null,
          nota,
          usuario_id: body.usuario_id || null,
          usuario_nombre: String(body.usuario_nombre || 'Asesor CRM').trim(),
          fecha_evento: body.fecha_evento || nowIso,
        })
        .select('*')
        .single();

      if (error) throw error;

      await supabase
        .from('crm_clientes')
        .update({
          ultima_interaccion_at: nowIso,
          etapa_seguimiento: body.etapa_seguimiento || 'EN_SEGUIMIENTO',
          updated_at: nowIso,
        })
        .eq('id', clienteId);

      return NextResponse.json({ success: true, evento });
    }

    if (action === 'REGISTRAR_ENVIO_MENU') {
      const { cliente_id, usuario_nombre = 'Asesor CRM', telefono_marcado } = body;
      if (!cliente_id) {
        return NextResponse.json({ success: false, error: 'cliente_id obligatorio.' }, { status: 400 });
      }
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('crm_clientes')
        .update({
          ultimo_envio_menu: today,
          ultima_interaccion_at: nowIso,
          etapa_seguimiento: 'MENU_ENVIADO',
          updated_at: nowIso,
        })
        .eq('id', cliente_id)
        .select('*')
        .single();

      if (error) throw error;

      await supabase.from('crm_bitacora_seguimiento').insert({
        cliente_id,
        tipo_evento: 'WHATSAPP_MENU',
        telefono_marcado: telefono_marcado || data.telefono || null,
        nota: 'Menú enviado por WhatsApp al cliente.',
        usuario_nombre: String(usuario_nombre || 'Asesor CRM'),
      });

      return NextResponse.json({ success: true, cliente: data });
    }

    if (action === 'CREAR_PEDIDO_CRM' || action === 'CREAR_PEDIDO') {
      const clienteId = String(body.cliente_id || '').trim();
      const fechaEntrega = String(body.fecha_entrega || today).slice(0, 10);
      const itemsInput = Array.isArray(body.items) ? body.items : [];
      const creadoPorNombre = String(body.creado_por_nombre || body.usuario_nombre || 'Asesor CRM').trim();

      if (!clienteId || !fechaEntrega) {
        return NextResponse.json(
          { success: false, error: 'Cliente y fecha de entrega son obligatorios.' },
          { status: 400 }
        );
      }
      if (itemsInput.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Agrega al menos un producto o ítem al pedido.' },
          { status: 400 }
        );
      }

      const { data: cli, error: errCli } = await supabase
        .from('crm_clientes')
        .select('*')
        .eq('id', clienteId)
        .single();
      if (errCli || !cli) {
        return NextResponse.json({ success: false, error: 'Cliente no encontrado.' }, { status: 404 });
      }

      const { data: allPed } = await supabase.from('crm_pedidos').select('codigo_pedido');
      let maxPed = 0;
      for (const p of allPed || []) {
        const m = String(p.codigo_pedido || '').match(/(\d+)$/);
        if (m) maxPed = Math.max(maxPed, Number(m[1]));
      }
      const codigo_pedido = `PED-${String(maxPed + 1).padStart(4, '0')}`;

      const preparedItems = itemsInput.map((it: any) => {
        const cant = Math.max(0.01, Number(it.cantidad || 1));
        const precio = Math.max(0, Number(it.precio_unitario || 0));
        const sub = Math.round(cant * precio);
        return {
          producto_id: it.producto_id || null,
          insumo_id: it.insumo_id || null,
          codigo_producto: it.codigo_producto || null,
          nombre_producto: String(it.nombre_producto || 'Producto').trim(),
          categoria: it.categoria || 'GENERAL',
          unidad: it.unidad || 'Und',
          cantidad: cant,
          precio_unitario: precio,
          subtotal: sub,
          notas_item: it.notas_item ? String(it.notas_item).trim() : null,
          detalle_compuesto: it.detalle_compuesto || null,
        };
      });

      const granTotal = preparedItems.reduce((acc: number, it: any) => acc + it.subtotal, 0);
      const subtotal = Math.round(granTotal / 1.08);
      const impuesto = Math.max(0, granTotal - subtotal);

      const { data: pedido, error: errPed } = await supabase
        .from('crm_pedidos')
        .insert({
          codigo_pedido,
          cliente_id: cli.id,
          cliente_nombre: cli.nombre_contacto,
          cliente_empresa: cli.empresa_entidad || null,
          cliente_telefono: cli.telefono,
          cliente_direccion: body.cliente_direccion || cli.direccion || null,
          fecha_entrega: fechaEntrega,
          hora_entrega_sugerida: body.hora_entrega_sugerida || null,
          modalidad_sugerida: body.modalidad_sugerida || 'POR_DEFINIR',
          anotaciones_pedido: body.anotaciones_pedido ? String(body.anotaciones_pedido).trim() : null,
          subtotal,
          impuesto,
          gran_total: granTotal,
          total_items: preparedItems.reduce((acc: number, it: any) => acc + it.cantidad, 0),
          creado_por_id: body.creado_por_id || null,
          creado_por_nombre: creadoPorNombre,
          estado_operativo: 'PENDIENTE_CAJA',
        })
        .select('*')
        .single();

      if (errPed) throw errPed;

      const { error: errItems } = await supabase
        .from('crm_pedido_items')
        .insert(preparedItems.map((it: any) => ({ ...it, pedido_id: pedido.id })));
      if (errItems) throw errItems;

      const nowIso = new Date().toISOString();
      await Promise.all([
        supabase
          .from('crm_clientes')
          .update({
            etapa_seguimiento: cli.ultimo_pedido_at ? 'FRECUENTE' : 'CON_PEDIDO',
            ultimo_pedido_at: nowIso,
            ultima_interaccion_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', cli.id),
        supabase.from('crm_bitacora_seguimiento').insert({
          cliente_id: cli.id,
          tipo_evento: 'PEDIDO_CREADO',
          nota: `Pedido ${codigo_pedido} enviado a Cajas POS para entrega el ${fechaEntrega} ($${granTotal.toLocaleString('es-CO')}).${body.anotaciones_pedido ? ` Nota: ${body.anotaciones_pedido}` : ''}`,
          usuario_id: body.creado_por_id || null,
          usuario_nombre: creadoPorNombre,
          pedido_id: pedido.id,
        }),
      ]);

      return NextResponse.json({ success: true, pedido });
    }

    if (action === 'ELIMINAR_CLIENTE') {
      const clienteId = String(body.cliente_id || body.id || '').trim();
      if (!clienteId) {
        return NextResponse.json({ success: false, error: 'cliente_id obligatorio.' }, { status: 400 });
      }
      const [{ count: pedCount }, { count: bitCount }] = await Promise.all([
        supabase.from('crm_pedidos').select('id', { count: 'exact', head: true }).eq('cliente_id', clienteId),
        supabase.from('crm_bitacora_seguimiento').select('id', { count: 'exact', head: true }).eq('cliente_id', clienteId),
      ]);
      if ((pedCount || 0) > 0 || (bitCount || 0) > 0) {
        const { error } = await supabase
          .from('crm_clientes')
          .update({ activo: false, updated_at: new Date().toISOString() })
          .eq('id', clienteId);
        if (error) throw error;
        return NextResponse.json({ success: true, softDeleted: true });
      }
      const { error } = await supabase.from('crm_clientes').delete().eq('id', clienteId);
      if (error) throw error;
      return NextResponse.json({ success: true, softDeleted: false });
    }

    if (action === 'EDITAR_PEDIDO_CRM') {
      const pedidoId = String(body.pedido_id || '').trim();
      const fechaEntrega = String(body.fecha_entrega || today).slice(0, 10);
      const itemsInput = Array.isArray(body.items) ? body.items : [];
      const usuarioNombre = String(body.usuario_nombre || 'Asesor CRM').trim();

      if (!pedidoId || !fechaEntrega || itemsInput.length === 0) {
        return NextResponse.json(
          { success: false, error: 'pedido_id, fecha_entrega y al menos 1 producto son obligatorios.' },
          { status: 400 }
        );
      }

      const { data: ped, error: errPed } = await supabase
        .from('crm_pedidos')
        .select('*')
        .eq('id', pedidoId)
        .single();
      if (errPed || !ped) {
        return NextResponse.json({ success: false, error: 'Pedido CRM no encontrado.' }, { status: 404 });
      }
      if (['COBRADO', 'ANULADO', 'COMANDADO_COCINA', 'EN_RUTA_DOMICILIO'].includes(ped.estado_operativo) || ped.comandado_at) {
        return NextResponse.json(
          { success: false, error: 'Este pedido ya fue comandado o cerrado y no puede editarse.' },
          { status: 409 }
        );
      }

      if (ped.pos_orden_id) {
        const [{ data: posOrd }, { data: posItems }] = await Promise.all([
          supabase.from('pos_ordenes').select('id, estado').eq('id', ped.pos_orden_id).maybeSingle(),
          supabase.from('pos_orden_items').select('id, estado_comanda, comandado_at').eq('orden_id', ped.pos_orden_id),
        ]);
        if (posOrd && ['FACTURADA', 'ANULADA'].includes(posOrd.estado)) {
          return NextResponse.json({ success: false, error: 'La orden en POS ya está cerrada.' }, { status: 409 });
        }
        const tieneComandados = (posItems || []).some(
          (i) => (i.estado_comanda !== 'PENDIENTE' && i.estado_comanda !== 'ANULADO') || Boolean(i.comandado_at)
        );
        if (tieneComandados) {
          return NextResponse.json(
            { success: false, error: 'Este pedido ya tiene platos comandados en cocina y no puede editarse.' },
            { status: 409 }
          );
        }
      }

      const preparedItems = itemsInput.map((it: any) => {
        const cant = Math.max(0.01, Number(it.cantidad || 1));
        const precio = Math.max(0, Number(it.precio_unitario || 0));
        const sub = Math.round(cant * precio);
        return {
          pedido_id: pedidoId,
          producto_id: it.producto_id || null,
          insumo_id: it.insumo_id || null,
          codigo_producto: it.codigo_producto || null,
          nombre_producto: String(it.nombre_producto || 'Producto').trim(),
          categoria: it.categoria || 'GENERAL',
          unidad: it.unidad || 'Und',
          cantidad: cant,
          precio_unitario: precio,
          subtotal: sub,
          notas_item: it.notas_item ? String(it.notas_item).trim() : null,
          detalle_compuesto: it.detalle_compuesto || null,
        };
      });

      const granTotal = preparedItems.reduce((acc: number, it: any) => acc + it.subtotal, 0);
      const subtotal = Math.round(granTotal / 1.08);
      const impuesto = Math.max(0, granTotal - subtotal);

      await supabase.from('crm_pedido_items').delete().eq('pedido_id', pedidoId);
      const { error: insErr } = await supabase.from('crm_pedido_items').insert(preparedItems);
      if (insErr) throw insErr;

      const { data: updatedPed, error: updErr } = await supabase
        .from('crm_pedidos')
        .update({
          fecha_entrega: fechaEntrega,
          hora_entrega_sugerida: body.hora_entrega_sugerida || null,
          modalidad_sugerida: body.modalidad_sugerida || 'POR_DEFINIR',
          anotaciones_pedido: body.anotaciones_pedido ? String(body.anotaciones_pedido).trim() : null,
          subtotal,
          impuesto,
          gran_total: granTotal,
          total_items: preparedItems.reduce((acc: number, it: any) => acc + it.cantidad, 0),
          updated_at: new Date().toISOString(),
        })
        .eq('id', pedidoId)
        .select('*')
        .single();
      if (updErr) throw updErr;

      if (ped.pos_orden_id) {
        await supabase.from('pos_orden_items').delete().eq('orden_id', ped.pos_orden_id).eq('estado_comanda', 'PENDIENTE');
        await supabase.from('pos_orden_items').insert(
          preparedItems.map((it: any) => ({
            orden_id: ped.pos_orden_id,
            producto_id: it.producto_id,
            codigo_producto: it.codigo_producto,
            nombre_producto: it.nombre_producto,
            categoria: it.categoria,
            estacion_comanda: 'COCINA_PARRILLA',
            unidad: it.unidad,
            cantidad: it.cantidad,
            precio_unitario: it.precio_unitario,
            subtotal: it.subtotal,
            estado_comanda: 'PENDIENTE',
            notas_comanda: it.notas_item,
            componentes_compuesto: it.detalle_compuesto || [],
          }))
        );
        await supabase
          .from('pos_ordenes')
          .update({
            subtotal_bruto: subtotal,
            impoconsumo: impuesto,
            gran_total: granTotal,
            observaciones: body.anotaciones_pedido ? String(body.anotaciones_pedido).trim() : null,
            fecha_entrega_programada: fechaEntrega,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ped.pos_orden_id);
      }

      await supabase.from('crm_bitacora_seguimiento').insert({
        cliente_id: ped.cliente_id,
        tipo_evento: 'ACTUALIZACION_POS',
        nota: `Pedido ${ped.codigo_pedido} editado por ${usuarioNombre} ($${granTotal.toLocaleString('es-CO')}).`,
        usuario_nombre: usuarioNombre,
        pedido_id: pedidoId,
      });

      return NextResponse.json({ success: true, pedido: updatedPed });
    }

    if (action === 'ANULAR_PEDIDO_CRM') {
      const pedidoId = String(body.pedido_id || '').trim();
      const motivo = String(body.motivo || '').trim();
      let usuarioNombre = String(body.usuario_nombre || 'CRM').trim();
      const supervisorPin = String(body.supervisor_pin || '').trim();

      if (!pedidoId) {
        return NextResponse.json({ success: false, error: 'pedido_id obligatorio.' }, { status: 400 });
      }

      const { data: ped, error: errPed } = await supabase
        .from('crm_pedidos')
        .select('*, items:crm_pedido_items(*)')
        .eq('id', pedidoId)
        .single();
      if (errPed || !ped) {
        return NextResponse.json({ success: false, error: 'Pedido CRM no encontrado.' }, { status: 404 });
      }
      if (ped.estado_operativo === 'COBRADO' || ped.estado_operativo === 'ANULADO') {
        return NextResponse.json(
          { success: false, error: `El pedido ya está en estado ${ped.estado_operativo}.` },
          { status: 409 }
        );
      }

      let posItemsComandados: any[] = [];
      let posOrdRow: any = null;
      if (ped.pos_orden_id) {
        const [{ data: ord }, { data: pItems }] = await Promise.all([
          supabase.from('pos_ordenes').select('*').eq('id', ped.pos_orden_id).maybeSingle(),
          supabase.from('pos_orden_items').select('*').eq('orden_id', ped.pos_orden_id),
        ]);
        posOrdRow = ord;
        posItemsComandados = (pItems || []).filter(
          (i) => i.estado_comanda === 'COMANDADO' || Boolean(i.comandado_at)
        );
      }

      const estaComandado =
        Boolean(ped.comandado_at) ||
        ['COMANDADO_COCINA', 'EN_RUTA_DOMICILIO'].includes(ped.estado_operativo) ||
        posItemsComandados.length > 0;

      if (estaComandado) {
        const token = request.cookies.get(AUTH_COOKIE_NAME)?.value || '';
        const session = token ? await verifyAuthToken(token) : null;
        const isSessionAdmin = session && normalizeSystemRole(session.role, session.username) === 'ADMIN';
        let pinAdminName: string | null = null;

        if (!isSessionAdmin) {
          if (!supervisorPin) {
            return NextResponse.json(
              {
                success: false,
                code: 'ADMIN_REQUIRED',
                error: 'Este pedido ya fue comandado. Solo un Administrador puede cancelarlo (se enviará a mermas).',
              },
              { status: 403 }
            );
          }
          const supCheck = await verifySupervisorPin(supervisorPin);
          if (!supCheck.ok) {
            return NextResponse.json(
              { success: false, code: 'ADMIN_REQUIRED', error: 'Clave de Administrador incorrecta.' },
              { status: 403 }
            );
          }
          pinAdminName = supCheck.supervisorName || 'Admin';
        }
        usuarioNombre = pinAdminName || session?.name || usuarioNombre;

        if (!motivo) {
          return NextResponse.json(
            { success: false, error: 'El motivo de cancelación es obligatorio para pedidos comandados.' },
            { status: 400 }
          );
        }

        const itemsParaMerma =
          posItemsComandados.length > 0
            ? posItemsComandados
            : (ped.items || []).map((i: any) => ({
                producto_id: i.producto_id,
                nombre_producto: i.nombre_producto,
                categoria: i.categoria,
                unidad: i.unidad,
                cantidad: Number(i.cantidad || 1),
                precio_unitario: Number(i.precio_unitario || 0),
              }));

        await registrarMermaPorCancelacionComandada(supabase, {
          fecha: today,
          ordenConsecutivo: posOrdRow?.consecutivo || ped.codigo_pedido,
          itemsComandados: itemsParaMerma,
          motivo,
          usuario: usuarioNombre,
        });
      }

      const nowIso = new Date().toISOString();
      if (ped.pos_orden_id) {
        await supabase
          .from('pos_ordenes')
          .update({ estado: 'ANULADA', updated_at: nowIso })
          .eq('id', ped.pos_orden_id);
        await supabase
          .from('pos_orden_items')
          .update({ estado_comanda: 'ANULADO', estado_kds: 'CANCELADO', motivo_anulacion: motivo || 'Anulado desde CRM', anulado_por: usuarioNombre })
          .eq('orden_id', ped.pos_orden_id);
        if (posOrdRow?.mesa_numero || posOrdRow?.canal_venta === 'SALON_MESA') {
          await supabase
            .from('pos_mesas')
            .update({ estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, abierta_at: null })
            .or(`orden_activa_id.eq.${ped.pos_orden_id}${posOrdRow.mesa_numero ? `,numero.eq.${posOrdRow.mesa_numero}` : ''}`);
        }
      }

      const { error: updAnulErr } = await supabase
        .from('crm_pedidos')
        .update({
          estado_operativo: 'ANULADO',
          anulado_at: nowIso,
          anulado_por: usuarioNombre,
          motivo_anulacion: motivo || 'Cancelado desde CRM',
          tenia_comanda_al_anular: estaComandado,
          updated_at: nowIso,
        })
        .eq('id', pedidoId);
      if (updAnulErr) throw updAnulErr;

      await supabase.from('crm_bitacora_seguimiento').insert({
        cliente_id: ped.cliente_id,
        tipo_evento: 'ACTUALIZACION_POS',
        nota: `Pedido ${ped.codigo_pedido} anulado por ${usuarioNombre}${estaComandado ? ' (con registro en Mermas)' : ''}. Motivo: ${motivo || 'Sin motivo'}.`,
        usuario_nombre: usuarioNombre,
        pedido_id: pedidoId,
      });

      return NextResponse.json({ success: true, teniaComanda: estaComandado });
    }

    return NextResponse.json({ success: false, error: 'Acción no reconocida.' }, { status: 400 });
  } catch (err: unknown) {
    console.error('Error en POST /api/crm:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Error en CRM' },
      { status: 500 }
    );
  }
}

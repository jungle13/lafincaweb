import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  sesiones: [] as Array<Record<string, unknown>>,
  cajas: [] as Array<Record<string, unknown>>,
  usuarios: [] as Array<Record<string, unknown>>,
  cargos: [] as Array<Record<string, unknown>>,
  ordenes: [] as Array<Record<string, unknown>>,
  auditoria: [] as Array<Record<string, unknown>>,
  registros: [] as Array<Record<string, unknown>>,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  lastSeq: 1,
}));

function makeBuilder(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let pendingInsert: Record<string, unknown> | null = null;
  let pendingUpdate: Record<string, unknown> | null = null;
  let orderField: string | null = null;
  let orderAsc = true;

  const getStore = () => {
    if (table === 'libro_caja_sesiones') return state.sesiones;
    if (table === 'pos_cajas') return state.cajas;
    if (table === 'libro_caja_usuarios') return state.usuarios;
    if (table === 'pos_cargos') return state.cargos;
    if (table === 'pos_ordenes') return state.ordenes;
    if (table === 'pos_auditoria_eventos') return state.auditoria;
    if (table === 'libro_caja_registros') return state.registros;
    return [] as Array<Record<string, unknown>>;
  };

  const applyFilters = (rows: Array<Record<string, unknown>>) =>
    rows.filter((r) => filters.every((f) => f(r)));

  const execRows = () => {
    const store = getStore();
    if (pendingInsert) {
      const inserted = {
        id: pendingInsert.id || `uuid-gen-${state.lastSeq++}`,
        created_at: new Date().toISOString(),
        ...pendingInsert,
      };
      store.push(inserted);
      return [inserted];
    }
    if (pendingUpdate) {
      const matched = applyFilters(store);
      for (const row of matched) {
        Object.assign(row, pendingUpdate);
      }
      return matched;
    }
    let result = applyFilters(store);
    if (orderField) {
      result = [...result].sort((a, b) => {
        const av = a[orderField!] ?? '';
        const bv = b[orderField!] ?? '';
        if (av === bv) return 0;
        const cmp = av < bv ? -1 : 1;
        return orderAsc ? cmp : -cmp;
      });
    }
    return result;
  };

  const builder: any = {
    select: () => builder,
    insert: (payload: Record<string, unknown>) => {
      pendingInsert = payload;
      return builder;
    },
    update: (payload: Record<string, unknown>) => {
      pendingUpdate = payload;
      return builder;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return builder;
    },
    ilike: (col: string, val: unknown) => {
      const needle = String(val || '').toLowerCase();
      filters.push((r) => String(r[col] || '').toLowerCase() === needle);
      return builder;
    },
    gte: () => builder,
    filter: (expr: string, _op: string, val: unknown) => {
      if (expr === 'metadata->>idempotency_key') {
        filters.push((r) => {
          const meta = r.metadata as Record<string, unknown> | undefined;
          return meta?.idempotency_key === val;
        });
      }
      return builder;
    },
    order: (col: string, opts?: { ascending?: boolean }) => {
      orderField = col;
      orderAsc = opts?.ascending !== false;
      return builder;
    },
    limit: () => builder,
    maybeSingle: async () => ({ data: execRows()[0] ?? null, error: null }),
    single: async () => ({ data: execRows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
      Promise.resolve({ data: execRows(), error: null }).then(resolve, reject),
  };
  return builder;
}

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => makeBuilder(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      if (fn === 'rpc_facturar_orden') {
        const p = (args.p_payload || {}) as Record<string, unknown>;
        const ordId = String(p.orden_id || `uuid-ord-${state.lastSeq++}`);
        let ord = state.ordenes.find((o) => o.id === ordId);
        if (!ord) {
          ord = {
            id: ordId,
            consecutivo: 'POS-261218-00010',
            observaciones: '',
            gran_total: Number(p.gran_total || 30000),
            metodo_pago: p.metodo_pago || 'EFECTIVO',
            estado: 'FACTURADA',
          };
          state.ordenes.push(ord);
        } else {
          ord.estado = 'FACTURADA';
          ord.fecha = p.fecha;
          ord.sesion_caja_id = p.sesion_caja_id;
        }
        return { data: { already_invoiced: false, orden: ord, items: [] }, error: null };
      }
      if (fn === 'rpc_calcular_cierre_caja') {
        const sesId = String(args.p_sesion_id || '');
        const ses = state.sesiones.find((s) => s.id === sesId);
        if (ses) {
          ses.estado = args.p_tipo_cierre === 'TOTAL' ? 'CERRADA_TOTAL' : 'CERRADA_PARCIAL';
        }
        return {
          data: {
            sesion_id: sesId,
            fecha: ses?.fecha || null,
            tipoCierre: args.p_tipo_cierre,
            efectivoContado: args.p_efectivo_contado,
          },
          error: null,
        };
      }
      if (fn === 'rpc_siguiente_recibo_caja') {
        return { data: `RC-261218-000${state.lastSeq++}`, error: null };
      }
      return { data: null, error: null };
    },
  },
}));

vi.mock('@/lib/authServer', () => ({
  AUTH_COOKIE_NAME: 'la_finca_token',
  getAuthEnforcementMode: () => 'enforce',
  normalizeSystemRole: (r: string) => r || 'OPERATIVO_POS',
  signAuthToken: async () => 'signed-tok',
  validateAdminCredentials: () => null,
  verifyAuthToken: async () => ({
    username: 'eliana',
    name: 'ELIANA',
    role: 'ADMIN',
    cargo: 'Administración',
    permissions: { acceso_admin_total: true, acceso_pos_caja: true },
  }),
}));

vi.mock('@/services/libroCajaService', () => ({
  recalcularHojaDiaria: async () => {},
}));

vi.mock('@/lib/categoryHierarchyEngine', () => ({
  fetchHierarchyTree: async () => ({ flatOptions: [] }),
  resolveClassificationForContext: () => null,
}));

vi.mock('@/lib/ventasCache', () => ({
  invalidateVentasCache: () => {},
}));

vi.mock('@/lib/posMultiTerminal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/posMultiTerminal')>();
  return {
    ...actual,
    evaluateCheckoutLock: () => ({ ok: true }),
    validateGroupItemsServerPricing: async () => ({ ok: true }),
  };
});

import { POST } from '@/app/api/pos/route';

function makePostReq(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/pos', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      cookie: 'la_finca_token=valid-tok',
    },
    body: JSON.stringify(body),
  });
}

describe('WP-OFF-07 — Reconciliación SYNC_OUTBOX_BATCH, idempotencia y fecha D1', () => {
  beforeEach(() => {
    state.sesiones = [];
    state.ordenes = [];
    state.auditoria = [];
    state.registros = [];
    state.rpcCalls = [];
    state.lastSeq = 1;
    state.cajas = [
      {
        id: 'caja-1',
        nombre: 'Caja Principal',
        activa: true,
        device_id: 'dev-caja-principal',
        password_caja: '1234',
      },
    ];
    state.usuarios = [
      {
        id: 'usr-1',
        username: 'eliana',
        nombre_cajero: 'ELIANA',
        rol_sistema: 'ADMIN',
        cargo_area: 'Administración',
        activo: true,
        pos_pin: '1111',
      },
    ];
    state.cargos = [{ id: 'cg-1', nombre: 'Administración', acceso_admin_total: true, acceso_pos_caja: true }];
  });

  it('1 y 2. Jornada offline D1 (23:40) sincronizada en D2 (08:00): preserva fecha D1 y remapea temp_sesion_id / orden_id', async () => {
    const D1 = '2026-12-18';
    const HORA_D1 = '2026-12-18T23:40:00-05:00';
    const tempSesionId = 'off-ses-d1-2340';
    const ordenUuid = '11111111-1111-4111-8111-111111111111';

    state.ordenes.push({
      id: ordenUuid,
      consecutivo: 'OFF-C1-261218-0001',
      observaciones: 'Cliente alérgico al maní',
      estado: 'ABIERTA',
      gran_total: 42000,
    });

    const batchRes = await POST(
      makePostReq({
        action: 'SYNC_OUTBOX_BATCH',
        caja_nombre: 'Caja Principal',
        cajero_nombre: 'ELIANA',
        ops: [
          {
            op_id: 'op-1-open',
            action: 'ABRIR_TURNO_CAJA',
            temp_sesion_id: tempSesionId,
            sesion_id: tempSesionId,
            fecha: D1,
            hora_apertura: HORA_D1,
            device_id: 'dev-caja-principal',
            caja_id: 'caja-1',
            usuario_username: 'eliana',
            efectivo_inicial: 100000,
          },
          {
            op_id: 'op-2-fact',
            action: 'FACTURAR_ORDEN',
            orden_id: ordenUuid,
            sesion_caja_id: tempSesionId,
            fecha: D1,
            metodo_pago: 'EFECTIVO',
            consecutivo_offline: 'OFF-C1-261218-0001',
          },
          {
            op_id: 'op-3-f7',
            action: 'MOVIMIENTO_EFECTIVO_CAJA',
            tipo: 'ENTRADA',
            monto: 20000,
            concepto: 'Base adicional D1',
            sesion_caja_id: tempSesionId,
            fecha: D1,
            idempotency_key: 'f7-d1-key-1',
          },
          {
            op_id: 'op-4-cierre-z',
            action: 'CIERRE_TOTAL_CAJA',
            sesion_id: tempSesionId,
            fecha: D1,
            efectivo_contado: 162000,
          },
        ],
      })
    );

    const data = await batchRes.json();
    expect(batchRes.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.ackedOpIds).toEqual(['op-1-open', 'op-2-fact', 'op-3-f7', 'op-4-cierre-z']);
    expect(data.failedOps).toEqual([]);
    expect(data.skippedOps).toEqual([]);

    const mappedSesionId = data.idMap[tempSesionId];
    expect(mappedSesionId).toBeTruthy();

    // Verifica fecha D1 preservada en apertura y cierre
    const sesionDb = state.sesiones.find((s) => s.id === mappedSesionId);
    expect(sesionDb?.fecha).toBe(D1);
    expect(sesionDb?.hora_apertura).toBe(HORA_D1);
    expect(sesionDb?.estado).toBe('CERRADA_TOTAL');

    // Verifica FACTURAR_ORDEN con fecha D1 y sesion_caja_id remapeado
    const factRpc = state.rpcCalls.find((c) => c.fn === 'rpc_facturar_orden');
    const factPayload = factRpc?.args?.p_payload as Record<string, unknown>;
    expect(factPayload.fecha).toBe(D1);
    expect(factPayload.sesion_caja_id).toBe(mappedSesionId);

    // Verifica ENTRADA F7 con fecha D1 y sesion_caja_id remapeado
    expect(state.auditoria.length).toBe(1);
    expect(state.auditoria[0].fecha).toBe(D1);
    expect(state.auditoria[0].sesion_caja_id).toBe(mappedSesionId);
    expect((state.auditoria[0].metadata as Record<string, unknown>)?.idempotency_key).toBe('f7-d1-key-1');

    // Verifica Corte Z recibió sesion_id remapeado
    const cierreRpc = state.rpcCalls.find((c) => c.fn === 'rpc_calcular_cierre_caja');
    expect(cierreRpc?.args?.p_sesion_id).toBe(mappedSesionId);
  });

  it('3. Deduplicación idempotente de ABRIR_TURNO_CAJA (UUID v4) y MOVIMIENTO_EFECTIVO_CAJA ENTRADA (idempotency_key)', async () => {
    const sesionUuid = '44444444-4444-4444-8444-444444444444';
    const r1 = await POST(
      makePostReq({
        action: 'ABRIR_TURNO_CAJA',
        sesion_id: sesionUuid,
        fecha: '2026-12-18',
        hora_apertura: '2026-12-18T23:40:00-05:00',
        device_id: 'dev-caja-principal',
        caja_id: 'caja-1',
        usuario_username: 'eliana',
        efectivo_inicial: 50000,
      })
    );
    const d1 = await r1.json();
    expect(d1.success).toBe(true);
    expect(d1.sesion.id).toBe(sesionUuid);
    expect(state.sesiones.length).toBe(1);

    const r2 = await POST(
      makePostReq({
        action: 'ABRIR_TURNO_CAJA',
        sesion_id: sesionUuid,
        fecha: '2026-12-18',
        device_id: 'dev-caja-principal',
        caja_id: 'caja-1',
        usuario_username: 'eliana',
        efectivo_inicial: 50000,
      })
    );
    const d2 = await r2.json();
    expect(d2.success).toBe(true);
    expect(d2.deduplicated).toBe(true);
    expect(state.sesiones.length).toBe(1);

    const e1 = await POST(
      makePostReq({
        action: 'MOVIMIENTO_EFECTIVO_CAJA',
        tipo: 'ENTRADA',
        monto: 15000,
        concepto: 'Cambio monedas',
        fecha: '2026-12-18',
        sesion_caja_id: sesionUuid,
        idempotency_key: 'idemp-f7-unique',
      })
    );
    expect((await e1.json()).success).toBe(true);
    expect(state.auditoria.length).toBe(1);

    const e2 = await POST(
      makePostReq({
        action: 'MOVIMIENTO_EFECTIVO_CAJA',
        tipo: 'ENTRADA',
        monto: 15000,
        concepto: 'Cambio monedas',
        fecha: '2026-12-18',
        sesion_caja_id: sesionUuid,
        idempotency_key: 'idemp-f7-unique',
      })
    );
    const ed2 = await e2.json();
    expect(ed2.success).toBe(true);
    expect(ed2.deduplicated).toBe(true);
    expect(state.auditoria.length).toBe(1);
  });

  it('4. Trazabilidad [REF-OFFLINE: ...] idempotente preservando observaciones previas', async () => {
    const ordenUuid = '55555555-5555-4555-8555-555555555555';
    state.ordenes.push({
      id: ordenUuid,
      consecutivo: 'POS-261218-00050',
      observaciones: 'Entregar en portería',
      estado: 'ABIERTA',
      gran_total: 25000,
    });

    await POST(
      makePostReq({
        action: 'FACTURAR_ORDEN',
        orden_id: ordenUuid,
        fecha: '2026-12-18',
        metodo_pago: 'EFECTIVO',
        consecutivo_offline: 'OFF-C1-261218-0009',
      })
    );
    await POST(
      makePostReq({
        action: 'FACTURAR_ORDEN',
        orden_id: ordenUuid,
        fecha: '2026-12-18',
        metodo_pago: 'EFECTIVO',
        consecutivo_offline: 'OFF-C1-261218-0009',
      })
    );

    const ord = state.ordenes.find((o) => o.id === ordenUuid);
    expect(ord?.observaciones).toBe('Entregar en portería [REF-OFFLINE: OFF-C1-261218-0009]');
  });

  it('5. Freno de dependencia por entidad en lote: omite ops posteriores sin contar fallo 4xx ni perder payload', async () => {
    const badSesionId = 'off-ses-fail';
    const r = await POST(
      makePostReq({
        action: 'SYNC_OUTBOX_BATCH',
        caja_nombre: 'Caja Principal',
        cajero_nombre: 'ELIANA',
        ops: [
          {
            op_id: 'op-bad-open',
            action: 'ABRIR_TURNO_CAJA',
            sesion_id: badSesionId,
            temp_sesion_id: badSesionId,
            fecha: '2026-12-18',
            device_id: 'dev-caja-principal',
            caja_id: 'caja-1',
            usuario_username: 'usuario_inexistente',
            efectivo_inicial: 50000,
          },
          {
            op_id: 'op-dep-f7',
            action: 'MOVIMIENTO_EFECTIVO_CAJA',
            tipo: 'ENTRADA',
            monto: 10000,
            concepto: 'Depende del turno fallido',
            sesion_caja_id: badSesionId,
            fecha: '2026-12-18',
          },
          {
            op_id: 'op-indep-f7',
            action: 'MOVIMIENTO_EFECTIVO_CAJA',
            tipo: 'ENTRADA',
            monto: 5000,
            concepto: 'Entrada independiente',
            sesion_caja_id: '66666666-6666-4666-8666-666666666666',
            fecha: '2026-12-18',
            idempotency_key: 'indep-ok-1',
          },
        ],
      })
    );
    const data = await r.json();
    expect(data.success).toBe(true);
    expect(data.failedOps.length).toBe(1);
    expect(data.failedOps[0].op_id).toBe('op-bad-open');
    expect(data.skippedOps.length).toBe(1);
    expect(data.skippedOps[0].op_id).toBe('op-dep-f7');
    expect(data.ackedOpIds).toEqual(['op-indep-f7']);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  formatColombiaTime,
  getColombiaDateStr,
  sanitizeColombiaTimeToIso,
} from '@/lib/dateUtils';
import {
  sanitizeFlujoEfectivoTurno,
  type ScopedFlujoEfectivoRow,
} from '@/components/pos/PosCashCutView';

const mockDb = vi.hoisted(() => ({
  sesiones: [] as Array<Record<string, unknown>>,
  cajas: [] as Array<Record<string, unknown>>,
  usuarios: [] as Array<Record<string, unknown>>,
  cargos: [] as Array<Record<string, unknown>>,
  ordenes: [] as Array<Record<string, unknown>>,
  auditoria: [] as Array<Record<string, unknown>>,
  registros: [] as Array<Record<string, unknown>>,
  devoluciones: [] as Array<Record<string, unknown>>,
  creditosMovs: [] as Array<Record<string, unknown>>,
  simulate23505Once: false,
  conflictRaceSession: null as Record<string, unknown> | null,
  seq: 1,
}));

function createQueryBuilder(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let insertPayload: Record<string, unknown> | null = null;
  let updatePayload: Record<string, unknown> | null = null;
  let orderField: string | null = null;
  let orderAsc = true;

  const getStore = (): Array<Record<string, unknown>> => {
    switch (table) {
      case 'libro_caja_sesiones':
        return mockDb.sesiones;
      case 'pos_cajas':
        return mockDb.cajas;
      case 'libro_caja_usuarios':
        return mockDb.usuarios;
      case 'pos_cargos':
        return mockDb.cargos;
      case 'pos_ordenes':
        return mockDb.ordenes;
      case 'pos_auditoria_eventos':
        return mockDb.auditoria;
      case 'libro_caja_registros':
        return mockDb.registros;
      case 'pos_devoluciones':
        return mockDb.devoluciones;
      case 'pos_creditos_movimientos':
        return mockDb.creditosMovs;
      default:
        return [];
    }
  };

  const applyFilters = (rows: Array<Record<string, unknown>>) =>
    rows.filter((r) => filters.every((fn) => fn(r)));

  const execute = (): { data: Array<Record<string, unknown>>; error: Record<string, unknown> | null } => {
    const store = getStore();
    if (insertPayload) {
      if (table === 'libro_caja_sesiones' && mockDb.simulate23505Once) {
        mockDb.simulate23505Once = false;
        if (mockDb.conflictRaceSession) {
          store.push(mockDb.conflictRaceSession);
          mockDb.conflictRaceSession = null;
        }
        return {
          data: [],
          error: {
            code: '23505',
            message:
              'duplicate key value violates unique constraint "idx_libro_caja_sesiones_unica_abierta"',
          },
        };
      }
      const created = {
        id: insertPayload.id || `ses-gen-${mockDb.seq++}`,
        created_at: new Date().toISOString(),
        ...insertPayload,
      };
      store.push(created);
      return { data: [created], error: null };
    }

    if (updatePayload) {
      const matched = applyFilters(store);
      for (const row of matched) {
        Object.assign(row, updatePayload);
      }
      return { data: matched, error: null };
    }

    let rows = applyFilters(store);
    if (orderField) {
      rows = [...rows].sort((a, b) => {
        const av = (a[orderField!] as string | number) ?? '';
        const bv = (b[orderField!] as string | number) ?? '';
        if (av === bv) return 0;
        const cmp = av < bv ? -1 : 1;
        return orderAsc ? cmp : -cmp;
      });
    }
    return { data: rows, error: null };
  };

  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: (payload: Record<string, unknown>) => {
      insertPayload = payload;
      return builder;
    },
    update: (payload: Record<string, unknown>) => {
      updatePayload = payload;
      return builder;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return builder;
    },
    in: (col: string, vals: unknown[]) => {
      filters.push((r) => vals.includes(r[col]));
      return builder;
    },
    ilike: (col: string, val: unknown) => {
      const needle = String(val || '').toLowerCase();
      filters.push((r) => String(r[col] || '').toLowerCase() === needle);
      return builder;
    },
    or: () => builder,
    neq: (col: string, val: unknown) => {
      filters.push((r) => r[col] !== val);
      return builder;
    },
    is: (col: string, val: unknown) => {
      filters.push((r) => (r[col] ?? null) === val);
      return builder;
    },
    gte: () => builder,
    order: (col: string, opts?: { ascending?: boolean }) => {
      orderField = col;
      orderAsc = opts?.ascending !== false;
      return builder;
    },
    limit: () => builder,
    maybeSingle: async () => {
      const res = execute();
      return { data: res.data[0] ?? null, error: res.error };
    },
    single: async () => {
      const res = execute();
      return { data: res.data[0] ?? null, error: res.error };
    },
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
      const res = execute();
      return Promise.resolve({ data: res.data, error: res.error }).then(resolve, reject);
    },
  };
  return builder;
}

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => createQueryBuilder(table),
    rpc: async (fn: string) => {
      if (fn === 'rpc_pos_snapshot_delta') {
        return { data: null, error: { message: 'fallback to standard GET' } };
      }
      if (fn === 'rpc_saldos_creditos_clientes') {
        return { data: [], error: null };
      }
      return { data: null, error: null };
    },
  },
}));

vi.mock('@/lib/authServer', () => ({
  AUTH_COOKIE_NAME: 'la_finca_token',
  getAuthEnforcementMode: () => 'enforce',
  normalizeSystemRole: (r: string) => r || 'OPERATIVO_POS',
  signAuthToken: async () => 'signed-tok-f4',
  validateAdminCredentials: () => null,
  verifyAuthToken: async () => ({
    username: 'eliana',
    name: 'ELIANA',
    role: 'ADMIN',
    cargo: 'Administración',
    permissions: { acceso_admin_total: true, acceso_pos_caja: true },
  }),
  resolveVerifiedRequestSession: async () => ({
    session: {
      username: 'eliana',
      name: 'ELIANA',
      role: 'ADMIN',
      cargo: 'Administración',
      permissions: { acceso_admin_total: true, acceso_pos_caja: true },
      iat: 0,
      exp: 9999999999,
    },
    source: 'cookie',
    deviceToken: null,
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

import { GET, POST } from '@/app/api/pos/route';

function makePostRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/pos', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      cookie: 'la_finca_token=valid-tok',
    },
    body: JSON.stringify(body),
  });
}

describe('WP-F4-01 — Blindaje Turno Único ABIERTA, Bitácora Monotónica y Contratos POS', () => {
  beforeEach(() => {
    mockDb.sesiones = [];
    mockDb.ordenes = [];
    mockDb.auditoria = [];
    mockDb.registros = [];
    mockDb.devoluciones = [];
    mockDb.creditosMovs = [];
    mockDb.simulate23505Once = false;
    mockDb.conflictRaceSession = null;
    mockDb.seq = 1;
    mockDb.cajas = [
      {
        id: 'caja-uuid-principal',
        nombre: 'CAJA PRINCIPAL',
        activa: true,
        device_id: 'dev-main-1',
        password_caja: '1234',
      },
      {
        id: 'caja-uuid-auxiliar',
        nombre: 'CAJA AUXILIAR',
        activa: true,
        device_id: 'dev-aux-1',
        password_caja: '5678',
      },
    ];
    mockDb.usuarios = [
      {
        id: 'usr-eliana',
        username: 'eliana',
        nombre_cajero: 'ELIANA',
        rol_sistema: 'ADMIN',
        cargo_area: 'Administración',
        activo: true,
        pos_pin: '1111',
      },
    ];
    mockDb.cargos = [
      {
        id: 'cg-admin',
        nombre: 'Administración',
        acceso_admin_total: true,
        acceso_pos_caja: true,
      },
    ];
  });

  it('1. formatColombiaTime formatea ISO-8601 y hace fallback seguro con "14:35" y "14:35:20" sin retornar ""', () => {
    const formattedIso = formatColombiaTime('2026-12-20T19:35:20.000Z');
    expect(formattedIso).not.toBe('');
    expect(formattedIso).toContain('35');

    const formattedHhMm = formatColombiaTime('14:35');
    expect(formattedHhMm).not.toBe('');
    expect(formattedHhMm).toContain('2:35');

    const formattedHhMmSs = formatColombiaTime('14:35:20');
    expect(formattedHhMmSs).not.toBe('');
    expect(formattedHhMmSs).toContain('2:35:20');

    expect(formatColombiaTime('')).toBe('');
    expect(formatColombiaTime(null)).toBe('');

    const sanitizedFromLegacy = sanitizeColombiaTimeToIso('14:35', '2026-12-20');
    expect(sanitizedFromLegacy).toBe('2026-12-20T14:35:00-05:00');

    const sanitizedFromHhMmSs = sanitizeColombiaTimeToIso('14:35:20', '2026-12-20');
    expect(sanitizedFromHhMmSs).toBe('2026-12-20T14:35:20-05:00');
  });

  it('2. Filtra estrictamente flujoEfectivoDetallado por sesion_caja_id y recalcula saldo corrido monotónico sin mezclar turnos previos', () => {
    const mixedRows: ScopedFlujoEfectivoRow[] = [
      {
        sesion_caja_id: 'ses-turno-1',
        tipo: 'APERTURA',
        hora: '8:00:00 a. m.',
        movimiento: 'Base Inicial (CAJA PRINCIPAL)',
        monto: 600000,
        efectivo_en_caja: 600000,
      },
      {
        sesion_caja_id: 'ses-turno-1',
        hora: '9:15:00 a. m.',
        movimiento: 'Venta POS-001',
        monto: 63000,
        efectivo_en_caja: 663000,
      },
      {
        sesion_caja_id: null,
        hora: '10:00:00 a. m.',
        movimiento: 'Salida huérfana sin sesion_caja_id',
        monto: -10000,
        efectivo_en_caja: 653000,
      },
      {
        sesion_caja_id: 'ses-turno-2',
        tipo: 'APERTURA',
        hora: '2:00:00 p. m.',
        movimiento: 'Base Inicial (CAJA PRINCIPAL)',
        monto: 200000,
        efectivo_en_caja: 200000,
      },
      {
        sesion_caja_id: 'ses-turno-2',
        hora: '2:10:00 p. m.',
        movimiento: 'Venta POS-002',
        monto: 21000,
        efectivo_en_caja: 221000,
      },
      {
        sesion_caja_id: 'ses-turno-2',
        hora: '2:20:00 p. m.',
        movimiento: 'Entrada (F7): Cambio',
        monto: 30000,
        // Salto corrupto heredado en caché offline (693.000) que debe corregirse a 251.000
        efectivo_en_caja: 693000,
      },
      {
        sesion_caja_id: 'ses-turno-2',
        hora: '2:30:00 p. m.',
        movimiento: 'Salida RC-001 (F8): Hielo',
        monto: -15000,
        efectivo_en_caja: 215000,
      },
      {
        sesion_caja_id: 'ses-turno-2',
        hora: '2:45:00 p. m.',
        movimiento: 'Abono crédito (Efectivo): Arturo',
        monto: 59500,
        efectivo_en_caja: 294500,
      },
    ];

    const cleaned = sanitizeFlujoEfectivoTurno({
      rows: mixedRows,
      activeSesionId: 'ses-turno-2',
      baseInicial: 200000,
      cajaNombre: 'CAJA PRINCIPAL',
      horaApertura: '2026-12-20T14:00:00-05:00',
    });

    expect(cleaned).toHaveLength(5);
    expect(cleaned.map((r) => r.monto)).toEqual([200000, 21000, 30000, -15000, 59500]);
    expect(cleaned.map((r) => r.efectivo_en_caja)).toEqual([
      200000,
      221000,
      251000,
      236000,
      295500,
    ]);
  });

  it('3A. app/api/pos/route.ts pobla caja_id, calcula nextTurno exclusivo por caja y sanitiza hora_apertura "HH:MM" a ISO-8601', async () => {
    const todayStr = getColombiaDateStr();

    //Otra caja ya va en Turno #4 hoy; CAJA PRINCIPAL ya cerró Turno #1 hoy
    mockDb.sesiones.push(
      {
        id: 'ses-aux-4',
        fecha: todayStr,
        caja_id: 'caja-uuid-auxiliar',
        caja_nombre: 'CAJA AUXILIAR',
        estado: 'CERRADA_PARCIAL',
        numero_turno: 4,
      },
      {
        id: 'ses-main-1',
        fecha: todayStr,
        caja_id: 'caja-uuid-principal',
        caja_nombre: 'CAJA PRINCIPAL',
        estado: 'CERRADA_PARCIAL',
        numero_turno: 1,
      }
    );

    const res = await POST(
      makePostRequest({
        action: 'ABRIR_TURNO_CAJA',
        caja_id: 'caja-uuid-principal',
        caja_nombre: 'CAJA PRINCIPAL',
        device_id: 'dev-main-1',
        efectivo_inicial: 200000,
        fecha: todayStr,
        hora_apertura: '14:35',
      })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.sesion.caja_id).toBe('caja-uuid-principal');
    expect(json.sesion.numero_turno).toBe(2); // Exclusivo de CAJA PRINCIPAL (1 + 1 = 2, no 4 + 1 = 5)
    expect(json.sesion.hora_apertura).toBe(`${todayStr}T14:35:00-05:00`);
  });

  it('3B. app/api/pos/route.ts reconcilia idempotentemente ante colisión 23505 sin lanzar 500 ni enviar a cuarentena', async () => {
    const todayStr = getColombiaDateStr();
    mockDb.simulate23505Once = true;
    mockDb.conflictRaceSession = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fecha: todayStr,
      caja_id: 'caja-uuid-principal',
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'ELIANA',
      efectivo_inicial: 600000,
      estado: 'ABIERTA',
      numero_turno: 1,
      hora_apertura: `${todayStr}T13:00:00.000Z`,
    };

    const res = await POST(
      makePostRequest({
        action: 'SYNC_OUTBOX_BATCH',
        caja_nombre: 'CAJA PRINCIPAL',
        ops: [
          {
            op_id: 'op-race-open-1',
            action: 'ABRIR_TURNO_CAJA',
            sesion_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            temp_sesion_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            caja_id: 'caja-uuid-principal',
            caja_nombre: 'CAJA PRINCIPAL',
            device_id: 'dev-main-1',
            cajero_nombre: 'ELIANA',
            efectivo_inicial: 200000,
            fecha: todayStr,
            hora_apertura: '14:00',
          },
        ],
      })
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.failedOps).toHaveLength(0);
    expect(data.ackedOpIds).toContain('op-race-open-1');
    expect(data.idMap['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
  });

  it('3C. Bloquea turno huérfano de fecha anterior sin forzar_cierre_previo y aísla matchesActiveScope en GET /api/pos', async () => {
    const todayStr = getColombiaDateStr();
    mockDb.sesiones.push({
      id: 'ses-orphan-old',
      fecha: '2026-12-14',
      caja_id: 'caja-uuid-principal',
      caja_nombre: 'CAJA PRINCIPAL',
      cajero_nombre: 'ELIANA',
      efectivo_inicial: 100000,
      estado: 'ABIERTA',
      numero_turno: 4,
    });

    const blockedRes = await POST(
      makePostRequest({
        action: 'ABRIR_TURNO_CAJA',
        caja_id: 'caja-uuid-principal',
        caja_nombre: 'CAJA PRINCIPAL',
        device_id: 'dev-main-1',
        efectivo_inicial: 200000,
        fecha: todayStr,
      })
    );
    expect(blockedRes.status).toBe(409);
    const blockedJson = await blockedRes.json();
    expect(blockedJson.code).toBe('ORPHAN_OPEN_SHIFT_PREVIOUS_DATE');

    // Con forzar_cierre_previo cierra el huérfano y abre el nuevo turno limpio
    const forcedRes = await POST(
      makePostRequest({
        action: 'ABRIR_TURNO_CAJA',
        caja_id: 'caja-uuid-principal',
        caja_nombre: 'CAJA PRINCIPAL',
        device_id: 'dev-main-1',
        efectivo_inicial: 200000,
        fecha: todayStr,
        forzar_cierre_previo: true,
      })
    );
    expect(forcedRes.status).toBe(200);
    const forcedJson = await forcedRes.json();
    expect(forcedJson.success).toBe(true);
    const activeId = forcedJson.sesion.id as string;

    // Verificar GET /api/pos: salidas/entradas con sesion_caja_id = null NO se mezclan con el turno activo
    mockDb.registros.push(
      {
        id: 'sal-null-prev',
        fecha: todayStr,
        tipo_libro: 'CAJA_MENOR',
        caja_nombre: 'CAJA PRINCIPAL',
        sesion_id: null,
        concepto: 'Salida turno previo sin sesion_id',
        valor_pagado: 50000,
        created_at: `${todayStr}T13:00:00.000Z`,
      },
      {
        id: 'sal-active',
        fecha: todayStr,
        tipo_libro: 'CAJA_MENOR',
        caja_nombre: 'CAJA PRINCIPAL',
        sesion_id: activeId,
        concepto: 'Salida turno actual',
        valor_pagado: 12000,
        created_at: `${todayStr}T15:00:00.000Z`,
      }
    );

    const getRes = await GET(
      new NextRequest(
        `http://localhost:3000/api/pos?caja=${encodeURIComponent('CAJA PRINCIPAL')}&fecha=${todayStr}&scope=live`,
        {
          method: 'GET',
          headers: { cookie: 'la_finca_token=valid-tok' },
        }
      )
    );
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getJson.salidasDiaCaja).toBe(12000);

    // Validar contrato de migración SQL F4
    const migrationSql = fs.readFileSync(
      path.join(
        process.cwd(),
        'supabase',
        'migrations',
        '20261221010000_f4_unique_open_shift_and_caja_id.sql'
      ),
      'utf8'
    );
    expect(migrationSql).toContain('idx_libro_caja_sesiones_unica_abierta');
    expect(migrationSql).toContain('[AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]');
  });
});

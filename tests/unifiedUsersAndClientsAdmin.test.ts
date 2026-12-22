import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  canDeactivateOrDeleteCliente,
  enrichClientesWithSaldoCartera,
  filterClientesAdmin,
  filterOperariosAdmin,
  resolveOperarioCredentialsPayload,
} from '@/lib/posAdminUsersClientsHelpers';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-CAT-03 — resolveOperarioCredentialsPayload', () => {
  it('aplica clave unificada (password_pin -> los 3 campos)', () => {
    const res = resolveOperarioCredentialsPayload({
      password_pin: '4321',
      isCreate: true,
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.fields).toEqual({
        password_pin: '4321',
        password_sistema: '4321',
        pos_pin: '4321',
      });
    }
  });

  it('soporta PIN POS independiente numérico >= 4 dígitos', () => {
    const res = resolveOperarioCredentialsPayload({
      password_sistema: 'Segura#2026',
      pos_pin: '8901',
      isCreate: true,
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.fields.password_sistema).toBe('Segura#2026');
      expect(res.fields.pos_pin).toBe('8901');
    }
  });

  it('rechaza PIN POS no numérico o menor a 4 dígitos', () => {
    expect(
      resolveOperarioCredentialsPayload({
        password_sistema: 'Segura#2026',
        pos_pin: '12a4',
        isCreate: true,
      }).valid
    ).toBe(false);

    expect(
      resolveOperarioCredentialsPayload({
        password_sistema: 'Segura#2026',
        pos_pin: '123',
        isCreate: false,
      }).valid
    ).toBe(false);
  });

  it('preserva claves existentes en PUT cuando llegan vacías', () => {
    const res = resolveOperarioCredentialsPayload({
      password_pin: '',
      password_sistema: '   ',
      pos_pin: '',
      isCreate: false,
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.fields).toEqual({});
    }
  });
});

describe('WP-CAT-03 — enrichClientesWithSaldoCartera y canDeactivateOrDeleteCliente', () => {
  it('cruza saldos de forma determinística por cliente_id -> telefono_normalizado -> nombre', () => {
    const clientes = [
      { id: 'c1', nombre: 'Juan Pérez', telefono: '300 111 2233', telefono_normalizado: '3001112233', activo: true },
      { id: 'c2', nombre: 'María López', telefono: '310-444-5566', telefono_normalizado: '3104445566', activo: true },
      { id: 'c3', nombre: 'Pedro Gómez', telefono: '320 777 8899', telefono_normalizado: '3207778899', activo: true },
      { id: 'c4', nombre: 'Ana Ruiz', telefono: '301 000 0000', telefono_normalizado: '3010000000', activo: true },
    ];
    const saldosRows = [
      { cliente_id: 'c1', cliente_nombre: 'Otro', cliente_telefono: '9999999', saldo: 25000 },
      { cliente_id: null, cliente_nombre: 'M. Lopez', cliente_telefono: '(310) 444-5566', saldo: 18500 },
      { cliente_id: null, cliente_nombre: 'pedro gomez', cliente_telefono: '', saldo: 9000 },
    ];

    const enriched = enrichClientesWithSaldoCartera(clientes, saldosRows);
    expect(enriched.find((c) => c.id === 'c1')?.saldo_cartera).toBe(25000);
    expect(enriched.find((c) => c.id === 'c2')?.saldo_cartera).toBe(18500);
    expect(enriched.find((c) => c.id === 'c3')?.saldo_cartera).toBe(9000);
    expect(enriched.find((c) => c.id === 'c4')?.saldo_cartera).toBe(0);
  });

  it('bloquea desactivar o eliminar cuando saldo_cartera > 0', () => {
    const blocked = canDeactivateOrDeleteCliente(15000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.code).toBe('PENDING_CREDIT_BALANCE');
    }
    expect(canDeactivateOrDeleteCliente(0)).toEqual({ allowed: true });
    expect(canDeactivateOrDeleteCliente(null)).toEqual({ allowed: true });
  });
});

describe('WP-CAT-03 — filterClientesAdmin y filterOperariosAdmin', () => {
  it('filtra clientes por texto (nombre, teléfono, dirección, barrio) y estado', () => {
    const clientes = [
      { id: '1', nombre: 'Carlos Díaz', telefono: '3001234567', direccion: 'Cra 10 #5-20', barrio: 'Centro', activo: true, saldo_cartera: 0 },
      { id: '2', nombre: 'Laura Mendoza', telefono: '3119876543', direccion: 'Cll 8 #12-30', barrio: 'Poblado', activo: true, saldo_cartera: 42000 },
      { id: '3', nombre: 'Andrés Soto', telefono: '3205551122', direccion: 'Av 3 #4-10', barrio: 'Norte', activo: false, saldo_cartera: 0 },
    ];

    expect(filterClientesAdmin(clientes, { statusFilter: 'ACTIVOS' }).map((c) => c.id)).toEqual(['1', '2']);
    expect(filterClientesAdmin(clientes, { statusFilter: 'CON_SALDO' }).map((c) => c.id)).toEqual(['2']);
    expect(filterClientesAdmin(clientes, { statusFilter: 'INACTIVOS' }).map((c) => c.id)).toEqual(['3']);
    expect(filterClientesAdmin(clientes, { statusFilter: 'TODOS' }).length).toBe(3);
    expect(filterClientesAdmin(clientes, { statusFilter: 'TODOS', query: 'poblado' }).map((c) => c.id)).toEqual(['2']);
    expect(filterClientesAdmin(clientes, { statusFilter: 'TODOS', query: '320555' }).map((c) => c.id)).toEqual(['3']);
  });

  it('filtra operarios por texto, cargo y estado', () => {
    const ops = [
      { id: '1', username: 'admin', nombre_cajero: 'ADMINISTRADOR', cargo_area: 'Administración', telefono: '3000001111', activo: true },
      { id: '2', username: 'maria', nombre_cajero: 'MARÍA GÓMEZ', cargo_area: 'Servicio', telefono: '3102223333', activo: true },
      { id: '3', username: 'luis', nombre_cajero: 'LUIS PÉREZ', cargo_area: 'Cocina', telefono: '3204445555', activo: false },
    ];

    expect(filterOperariosAdmin(ops, { statusFilter: 'ACTIVOS' }).map((o) => o.id)).toEqual(['1', '2']);
    expect(filterOperariosAdmin(ops, { statusFilter: 'INACTIVOS' }).map((o) => o.id)).toEqual(['3']);
    expect(filterOperariosAdmin(ops, { statusFilter: 'TODOS', cargoFilter: 'Servicio' }).map((o) => o.id)).toEqual(['2']);
    expect(filterOperariosAdmin(ops, { statusFilter: 'TODOS', query: '@maria' }).map((o) => o.id)).toEqual(['2']);
    expect(filterOperariosAdmin(ops, { statusFilter: 'TODOS', query: '4445555' }).map((o) => o.id)).toEqual(['3']);
  });
});

describe('WP-CAT-03 — Contratos estáticos de APIs, rutas y paneles', () => {
  it('app/api/operarios/route.ts no expone claves en texto plano y llama bumpPosCatalogVersion', () => {
    const src = readProjectFile('app/api/operarios/route.ts');
    expect(src).toContain('resolveOperarioCredentialsPayload');
    expect(src).toContain('has_pos_pin');
    expect(src).toContain('has_password');
    expect(src).toContain('caja_predeterminada');
    expect(src).toContain('bumpPosCatalogVersion');
    expect(src).toContain('authorizeAdminOrGestorRequest');
    const authServerSrc = readProjectFile('lib/authServer.ts');
    expect(authServerSrc).toContain("role === 'GESTOR'");
    expect(authServerSrc).toContain('Bearer');
    expect(src).toContain('sanitizeOperarioRow');
    // Verifica que no haya exports no-HTTP
    const exportMatches = src.match(/export\s+(?:async\s+)?(?:function|const|let|var)\s+(\w+)/g) || [];
    const allowedExports = new Set(['dynamic', 'GET', 'POST', 'PUT', 'DELETE']);
    for (const m of exportMatches) {
      const name = m.split(/\s+/).pop() || '';
      expect(allowedExports.has(name)).toBe(true);
    }
  });

  it('app/api/admin-pos/clientes/route.ts acepta GESTOR + Bearer vía authorizeAdminOrGestorRequest, cruza rpc_saldos_creditos_clientes y bloquea 409', () => {
    const src = readProjectFile('app/api/admin-pos/clientes/route.ts');
    expect(src).toContain('authorizeAdminOrGestorRequest');
    const authServerSrc = readProjectFile('lib/authServer.ts');
    expect(authServerSrc).toContain("role === 'GESTOR'");
    expect(authServerSrc).toContain('Bearer');
    expect(src).toContain('rpc_saldos_creditos_clientes');
    expect(src).toContain('enrichClientesWithSaldoCartera');
    expect(src).toContain('canDeactivateOrDeleteCliente');
    expect(src).toContain('PENDING_CREDIT_BALANCE');
    expect(src).toContain('409');
    expect(src).toContain('bumpPosCatalogVersion');
  });

  it('app/operarios/page.tsx y app/admin-pos/page.tsx integran los paneles unificados', () => {
    const operariosPage = readProjectFile('app/operarios/page.tsx');
    expect(operariosPage).toContain('AdminUsuariosPersonalPanel');

    const adminPosPage = readProjectFile('app/admin-pos/page.tsx');
    expect(adminPosPage).toContain('Usuarios y Roles');
    expect(adminPosPage).toContain('AdminUsuariosPersonalPanel');
    expect(adminPosPage).toContain('AdminClientesPanel');
    expect(adminPosPage).toContain('PosCategoriasManagerPanel');
    expect(adminPosPage).not.toContain("id: 'PERSONAL'");
    expect(adminPosPage).not.toContain("id: 'ACCESOS'");
    // WP-CAT-04: MONITOREO retirado definitivamente de /admin-pos
    expect(adminPosPage).not.toContain("'MONITOREO'");
  });

  it('nuevos paneles y helper tienen 0 imports next/* y 0 window.confirm', () => {
    const files = [
      'lib/posAdminUsersClientsHelpers.ts',
      'components/admin-pos/AdminUsuariosPersonalPanel.tsx',
      'components/admin-pos/AdminClientesPanel.tsx',
    ];
    for (const f of files) {
      const src = readProjectFile(f);
      expect(src).not.toMatch(/from\s+['"]next\//);
      expect(src).not.toContain('window.confirm');
    }
  });
});

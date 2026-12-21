import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  normalizePhoneDigits,
  validatePosClienteInput,
  findDuplicateClienteByPhone,
  searchPosClientes,
  isValidUuidV4,
} from '@/lib/posClientesUtils';
import { isComanderoActionAllowed } from '@/lib/posMultiTerminal';

const readWorkspaceFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('WP-F4-04 — lib/posClientesUtils.ts (helpers puros)', () => {
  it('no contiene imports de React ni Next.js', () => {
    const src = readWorkspaceFile('lib/posClientesUtils.ts');
    expect(src).not.toMatch(/from\s+['"]react['"]/);
    expect(src).not.toMatch(/from\s+['"]next\//);
  });

  it('normaliza dígitos de teléfono correctamente', () => {
    expect(normalizePhoneDigits('+57 (310) 555-1234')).toBe('573105551234');
    expect(normalizePhoneDigits('300 123 4567')).toBe('3001234567');
    expect(normalizePhoneDigits('')).toBe('');
    expect(normalizePhoneDigits(null)).toBe('');
  });

  it('valida nombre >= 2 chars y teléfono >= 7 dígitos', () => {
    expect(validatePosClienteInput({ nombre: 'A', telefono: '3001234567' }).valid).toBe(false);
    expect(validatePosClienteInput({ nombre: 'María', telefono: '123456' }).valid).toBe(false);
    expect(validatePosClienteInput({ nombre: '', telefono: '' }).valid).toBe(false);

    const ok = validatePosClienteInput({
      nombre: '  Carlos Pérez  ',
      telefono: ' (312) 555-0099 ',
      direccion: ' Cra 10 #5-20 ',
      notas: ' Casa blanca ',
    });
    expect(ok.valid).toBe(true);
    expect(ok.nombre).toBe('Carlos Pérez');
    expect(ok.telefono).toBe('(312) 555-0099');
    expect(ok.telefono_normalizado).toBe('3125550099');
    expect(ok.direccion).toBe('Cra 10 #5-20');
    expect(ok.notas).toBe('Casa blanca');
  });

  it('detecta DUPLICATE_PHONE y permite excluir el propio ID al editar', () => {
    const clientes = [
      { id: '1', nombre: 'Ana Gómez', telefono: '300-111-2233', telefono_normalizado: '3001112233' },
      { id: '2', nombre: 'Luis Mora', telefono: '311 444 5566', telefono_normalizado: null },
    ];
    expect(findDuplicateClienteByPhone(clientes, '3001112233')?.id).toBe('1');
    expect(findDuplicateClienteByPhone(clientes, '300 111 2233', '1')).toBeNull();
    expect(findDuplicateClienteByPhone(clientes, '(311) 444-5566')?.id).toBe('2');
    expect(findDuplicateClienteByPhone(clientes, '12345')).toBeNull();
  });

  it('busca clientes por nombre sin tildes o teléfono normalizado', () => {
    const clientes = [
      { id: '1', nombre: 'José Andrés Peñaloza', telefono: '300-111-2233', telefono_normalizado: '3001112233' },
      { id: '2', nombre: 'María Camila Díaz', telefono: '315 888 9900', telefono_normalizado: '3158889900' },
    ];
    expect(searchPosClientes(clientes, 'jose penaloza').map((c) => c.id)).toEqual(['1']);
    expect(searchPosClientes(clientes, 'DIAZ').map((c) => c.id)).toEqual(['2']);
    expect(searchPosClientes(clientes, '315-888').map((c) => c.id)).toEqual(['2']);
    expect(searchPosClientes(clientes, '').length).toBe(2);
  });

  it('valida UUID v4 correctamente', () => {
    expect(isValidUuidV4('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toBe(true);
    expect(isValidUuidV4('not-a-uuid')).toBe(false);
  });
});

describe('WP-F4-04 — Contratos API /api/pos, RBAC COMANDERO y Migración SQL', () => {
  it('bloquea las 3 acciones de clientes para COMANDERO en lib/posMultiTerminal.ts', () => {
    for (const act of ['CREAR_CLIENTE_POS', 'ACTUALIZAR_CLIENTE_POS', 'ELIMINAR_CLIENTE_POS']) {
      const check = isComanderoActionAllowed(act, true);
      expect(check.allowed).toBe(false);
    }
  });

  it('verifica contrato de migración SQL aditiva, backfill histórico y rpc_saldos_creditos_clientes', () => {
    const sql = readWorkspaceFile('supabase/migrations/20261221020000_f4_pos_clientes_cartera_link.sql');
    expect(sql).toContain('ALTER TABLE public.pos_creditos_movimientos');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS cliente_id UUID NULL REFERENCES public.pos_clientes(id)');
    expect(sql).toContain('ALTER TABLE public.pos_ordenes');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_pos_creditos_mov_cliente_id');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_pos_ordenes_cliente_id');
    expect(sql).toContain("'CARTERA_MIGRADO'");
    expect(sql).toContain('Migrado automáticamente desde cartera histórica');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rpc_saldos_creditos_clientes()');
    expect(sql).toContain('cliente_direccion');
    expect(sql).toContain('ultimo_movimiento');
    // Sin corte de 30 días que oculte clientes en Paz y salvo
    expect(sql).not.toMatch(/INTERVAL\s+'30\s+days'/i);
  });

  it('verifica respeto de UUID v4 offline, DUPLICATE_PHONE, bloqueo 409 por saldo > 0 y soft-delete en app/api/pos/route.ts', () => {
    const route = readWorkspaceFile('app/api/pos/route.ts');
    expect(route).toContain("action === 'CREAR_CLIENTE_POS'");
    expect(route).toContain("action === 'ACTUALIZAR_CLIENTE_POS'");
    expect(route).toContain("action === 'ELIMINAR_CLIENTE_POS'");
    expect(route).toContain('isValidUuidV4(requestedIdRaw)');
    expect(route).toContain("code: 'DUPLICATE_PHONE'");
    expect(route).toContain('reconciled: true');
    expect(route).toContain('No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera');
    expect(route).toContain('softDeleted: true');
    expect(route).toContain("status: 409");
    expect(route).toContain("'cliente_id',\n          'temp_cliente_id'");
    // GET /api/pos retorna activos e inactivos con campos completos
    expect(route).toContain(
      "select('id, nombre, telefono, telefono_normalizado, direccion, barrio, notas, activo, etiqueta, total_pedidos, total_comprado, ultima_compra_at, updated_at')"
    );
  });

  it('verifica alineación de app/api/admin-pos/clientes/route.ts (telefono_normalizado + bloqueo 409)', () => {
    const adminRoute = readWorkspaceFile('app/api/admin-pos/clientes/route.ts');
    expect(adminRoute).toContain('telefono_normalizado: val.telefono_normalizado');
    expect(adminRoute).toContain("code: 'DUPLICATE_PHONE'");
    expect(adminRoute).toContain('No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera');
    expect(adminRoute).toContain('softDeleted: true');
  });
});

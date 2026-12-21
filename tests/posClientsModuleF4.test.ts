import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canDeleteOrDeactivateCliente,
  filterPosClientesDirectory,
  getClienteSaldoCartera,
  prefillClienteFormFromQuery,
} from '@/components/pos/PosClientsModuleView';
import { findDuplicateClienteByPhone, validatePosClienteInput } from '@/lib/posClientesUtils';
import type { ClienteCreditoResumen, PosCliente } from '@/components/pos/types';

const SAMPLE_CLIENTES: PosCliente[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    nombre: 'María Gómez',
    telefono: '300 111 2233',
    telefono_normalizado: '3001112233',
    direccion: 'Cra 10 # 20-30',
    activo: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    nombre: 'Carlos Pérez',
    telefono: '310 444 5566',
    telefono_normalizado: '3104445566',
    notas: 'Cliente frecuente',
    activo: true,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    nombre: 'Arturo Legacy',
    telefono: '',
    telefono_normalizado: '',
    activo: true,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    nombre: 'Cliente Inactivo',
    telefono: '320 999 8877',
    telefono_normalizado: '3209998877',
    activo: false,
  },
];

const SAMPLE_CREDITOS: ClienteCreditoResumen[] = [
  {
    cliente_id: '11111111-1111-4111-8111-111111111111',
    cliente_nombre: 'María Gómez',
    cliente_telefono: '3001112233',
    total_cargos: 80000,
    total_abonos: 30000,
    saldo: 50000,
    movimientos: [],
  },
  {
    cliente_id: null,
    cliente_nombre: 'Arturo Legacy',
    cliente_telefono: '',
    total_cargos: 59500,
    total_abonos: 0,
    saldo: 59500,
    movimientos: [],
  },
  {
    cliente_id: '22222222-2222-4222-8222-222222222222',
    cliente_nombre: 'Carlos Pérez',
    cliente_telefono: '3104445566',
    total_cargos: 20000,
    total_abonos: 20000,
    saldo: 0,
    movimientos: [],
  },
];

describe('WP-F4-05 PosClientsModuleView rules & helpers', () => {
  it('detecta DUPLICATE_PHONE en vivo normalizando separadores e ignorando el propio id al editar', () => {
    const dup = findDuplicateClienteByPhone(SAMPLE_CLIENTES, '300-111-2233');
    expect(dup?.id).toBe('11111111-1111-4111-8111-111111111111');

    const selfEdit = findDuplicateClienteByPhone(
      SAMPLE_CLIENTES,
      '300-111-2233',
      '11111111-1111-4111-8111-111111111111'
    );
    expect(selfEdit).toBeNull();

    const invalid = validatePosClienteInput({ nombre: 'A', telefono: '123' });
    expect(invalid.valid).toBe(false);
  });

  it('filtra correctamente Activos, Con Saldo en Cartera, Inactivos y Todos con búsqueda multitoken', () => {
    const activos = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'ACTIVOS',
    });
    expect(activos.map((e) => e.cliente.id)).toEqual([
      '33333333-3333-4333-8333-333333333333',
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]);

    const conSaldo = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'CON_SALDO',
    });
    expect(conSaldo.map((e) => e.cliente.nombre)).toEqual(['Arturo Legacy', 'María Gómez']);
    expect(conSaldo[0].saldoCartera).toBe(59500);
    expect(conSaldo[1].saldoCartera).toBe(50000);

    const inactivos = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'INACTIVOS',
    });
    expect(inactivos).toHaveLength(1);
    expect(inactivos[0].cliente.nombre).toBe('Cliente Inactivo');

    const todos = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'TODOS',
    });
    expect(todos).toHaveLength(4);

    const byNameNoAccents = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'ACTIVOS',
      query: 'maria gomez',
    });
    expect(byNameNoAccents).toHaveLength(1);
    expect(byNameNoAccents[0].cliente.id).toBe('11111111-1111-4111-8111-111111111111');

    const byPhone = filterPosClientesDirectory(SAMPLE_CLIENTES, SAMPLE_CREDITOS, {
      filterMode: 'ACTIVOS',
      query: '44455',
    });
    expect(byPhone).toHaveLength(1);
    expect(byPhone[0].cliente.id).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('cruza saldo por cliente_id y fallback por nombre normalizado, y bloquea borrado si saldo > 0', () => {
    expect(getClienteSaldoCartera(SAMPLE_CLIENTES[0], SAMPLE_CREDITOS)).toBe(50000);
    expect(getClienteSaldoCartera(SAMPLE_CLIENTES[1], SAMPLE_CREDITOS)).toBe(0);
    expect(getClienteSaldoCartera(SAMPLE_CLIENTES[2], SAMPLE_CREDITOS)).toBe(59500);

    const blocked = canDeleteOrDeactivateCliente(50000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('saldo pendiente');

    const allowed = canDeleteOrDeactivateCliente(0);
    expect(allowed.allowed).toBe(true);
  });

  it('prellena nombre o teléfono desde initialQuery para pendingCheckoutReturnDraft y enfoca el primer campo faltante', () => {
    const fromPhone = prefillClienteFormFromQuery('315 889 9001');
    expect(fromPhone.telefono).toBe('315 889 9001');
    expect(fromPhone.nombre).toBe('');
    expect(fromPhone.focusField).toBe('nombre');

    const fromName = prefillClienteFormFromQuery('Doña Rosa');
    expect(fromName.nombre).toBe('Doña Rosa');
    expect(fromName.telefono).toBe('');
    expect(fromName.focusField).toBe('telefono');

    const fromEmpty = prefillClienteFormFromQuery('');
    expect(fromEmpty.nombre).toBe('');
    expect(fromEmpty.telefono).toBe('');
    expect(fromEmpty.focusField).toBe('nombre');
  });
});

describe('WP-F4-05 Contratos estáticos de integración e invariante cero next/*', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  it('registra Shift+F9 para CLIENTES sin colisionar con F9 Pedidos CRM', () => {
    const navSrc = read('hooks/pos/usePosKeyboardNavigation.ts');
    expect(navSrc).toContain("e.key === 'F9' && e.shiftKey");
    expect(navSrc).toContain("ctx.setActiveTab('CLIENTES')");
    expect(navSrc).toContain("e.key === 'F9' && !e.shiftKey");
    expect(navSrc).toContain("ctx.setActiveTab('CRM_PEDIDOS')");

    const shellSrc = read('components/pos/PosAppShell.tsx');
    expect(shellSrc).toContain("key: 'CLIENTES', fKey: 'Shift+F9', label: 'Clientes'");
    expect(shellSrc).toContain('pendingCheckoutReturnDraft');
    expect(shellSrc).toContain('preselectedCreditClient');
    expect(shellSrc).toContain('openCreateClientInModule');
    expect(shellSrc).toContain('CREAR_CLIENTE_POS');
    expect(shellSrc).toContain('ACTUALIZAR_CLIENTE_POS');
    expect(shellSrc).toContain('ELIMINAR_CLIENTE_POS');
    expect(shellSrc).toContain('const clientId = generatePosUuid();');
  });

  it('PosAssignClientModal lee del catálogo offline-first clientes y conecta + Crear Cliente', () => {
    const modalSrc = read('components/pos/PosAssignClientModal.tsx');
    expect(modalSrc).toContain('searchPosClientes');
    expect(modalSrc).toContain('onRequestCreateClient');
    expect(modalSrc).toContain('+ Crear Cliente');
    expect(modalSrc).not.toContain('/api/crm?lite=1');
  });

  it('mantiene cero imports next/* en los archivos de POS tocados', () => {
    const files = [
      'components/pos/PosClientsModuleView.tsx',
      'components/pos/PosAssignClientModal.tsx',
      'components/pos/types.ts',
      'hooks/pos/usePosKeyboardNavigation.ts',
      'lib/posClientesUtils.ts',
    ];
    for (const rel of files) {
      const content = read(rel);
      expect(content, `${rel} no debe importar next/*`).not.toMatch(/from\s+['"]next\//);
    }
  });
});

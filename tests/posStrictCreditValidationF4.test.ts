import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  STRICT_CREDIT_CLIENT_ERROR,
  validateStrictCreditCheckoutClient,
} from '@/components/pos/PosCheckoutModal';
import { searchPosClientes, type PosClienteLike } from '@/lib/posClientesUtils';

const SAMPLE_CLIENTES: PosClienteLike[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    nombre: 'María Gómez',
    telefono: '3105551234',
    telefono_normalizado: '3105551234',
    direccion: 'Calle 10 # 5-20',
    activo: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    nombre: 'Carlos Inactivo',
    telefono: '3119998877',
    telefono_normalizado: '3119998877',
    activo: false,
  },
];

describe('WP-F4-06 — Combobox Inteligente y Regla Antifraude Estricta para Créditos', () => {
  it('1. Bloquea texto libre sin cliente_id, bloquea cliente inactivo y permite solo cliente registrado y activo', () => {
    // CREDITO puro sin cliente_id
    const freeCredit = validateStrictCreditCheckoutClient({
      metodoPago: 'CREDITO',
      pagoCredito: 45000,
      clienteId: null,
      clientes: SAMPLE_CLIENTES,
    });
    expect(freeCredit.ok).toBe(false);
    expect(freeCredit.code).toBe('CREDIT_REGISTERED_CLIENT_REQUIRED');
    expect(freeCredit.error).toBe(STRICT_CREDIT_CLIENT_ERROR);

    // MIXTO con pata crédito > 0 y cliente_id inexistente
    const mixUnknown = validateStrictCreditCheckoutClient({
      metodoPago: 'MIXTO',
      pagoCredito: 15000,
      clienteId: '99999999-9999-4999-8999-999999999999',
      clientes: SAMPLE_CLIENTES,
    });
    expect(mixUnknown.ok).toBe(false);
    expect(mixUnknown.code).toBe('CREDIT_REGISTERED_CLIENT_REQUIRED');

    // Pago parcial previo en CREDITO con cliente inactivo
    const partialInactive = validateStrictCreditCheckoutClient({
      metodoPago: 'EFECTIVO',
      pagoCredito: 0,
      hasCreditInRegistered: true,
      clienteId: '22222222-2222-4222-8222-222222222222',
      clientes: SAMPLE_CLIENTES,
    });
    expect(partialInactive.ok).toBe(false);
    expect(partialInactive.code).toBe('CREDIT_REGISTERED_CLIENT_REQUIRED');

    // Cliente registrado y activo permitido en CREDITO, MIXTO y pago parcial
    const okCredit = validateStrictCreditCheckoutClient({
      metodoPago: 'CREDITO',
      pagoCredito: 45000,
      clienteId: '11111111-1111-4111-8111-111111111111',
      clientes: SAMPLE_CLIENTES,
    });
    expect(okCredit.ok).toBe(true);
    expect(okCredit.cliente?.nombre).toBe('María Gómez');

    const okMix = validateStrictCreditCheckoutClient({
      metodoPago: 'MIXTO',
      pagoCredito: 20000,
      clienteId: '11111111-1111-4111-8111-111111111111',
      clientes: SAMPLE_CLIENTES,
    });
    expect(okMix.ok).toBe(true);

    // Búsqueda multitoken sin tildes o por teléfono normalizado
    expect(searchPosClientes(SAMPLE_CLIENTES, 'maria gomez').map((c) => c.id)).toEqual([
      '11111111-1111-4111-8111-111111111111',
    ]);
    expect(searchPosClientes(SAMPLE_CLIENTES, '310-555').map((c) => c.id)).toEqual([
      '11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('2. Ventas de contado (EFECTIVO, DATAFONO, TRANSFERENCIA, CONSUMO_INTERNO) permiten cliente_id = null', () => {
    for (const metodoPago of ['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'CONSUMO_INTERNO']) {
      const res = validateStrictCreditCheckoutClient({
        metodoPago,
        pagoCredito: 0,
        hasCreditInRegistered: false,
        clienteId: null,
        clientes: SAMPLE_CLIENTES,
      });
      expect(res.ok).toBe(true);
    }
  });

  it('3. Contratos estáticos: PosCheckoutModal.tsx, app/api/pos/route.ts y migración SQL', () => {
    const modalSrc = readFileSync(
      resolve(process.cwd(), 'components/pos/PosCheckoutModal.tsx'),
      'utf8'
    );
    expect(modalSrc).not.toContain('clientes-credito-list-modal');
    expect(modalSrc).toContain('selectedCreditoClienteId');
    expect(modalSrc).toContain('searchPosClientes');
    expect(modalSrc).toContain('STRICT_CREDIT_CLIENT_ERROR');
    expect(modalSrc).toContain('+ Crear Cliente');
    expect(modalSrc).toContain('onNavigateCreateClientForCheckout');
    expect(modalSrc).toContain('preselectedCreditClient');
    expect(modalSrc).toContain('checkoutDraft');
    expect(modalSrc).not.toMatch(/from\s+['"]next\//);

    const routeSrc = readFileSync(resolve(process.cwd(), 'app/api/pos/route.ts'), 'utf8');
    expect(routeSrc).toContain("code: 'CREDIT_REGISTERED_CLIENT_REQUIRED'");
    expect(routeSrc).toContain("from('pos_clientes')");
    expect(routeSrc).toContain('p_cliente_id: canonicalClienteId');
    expect(routeSrc).toContain('idMap[rawOp.temp_cliente_id]');
    expect(routeSrc).toContain('status: 400');

    const sqlSrc = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261221030000_f4_strict_credit_client_rpc.sql'
      ),
      'utf8'
    );
    expect(sqlSrc).toContain('p_cliente_id UUID DEFAULT NULL');
    expect(sqlSrc).toContain('Para facturar a crédito debes seleccionar un cliente registrado y activo.');
    expect(sqlSrc).toContain('public.pos_clientes');
    expect(sqlSrc).toContain('activo, FALSE) IS NOT TRUE');
    expect(sqlSrc).toContain('v_bruto_gravado_8 := v_bruto_gravado_8 + v_domicilio;');
    expect(sqlSrc).toContain('INSERT INTO public.ventas_diarias');
    expect(sqlSrc).toContain('INSERT INTO public.ventas_detalle');
    expect(sqlSrc).toContain('propina excluida de impoconsumo y de ventas_diarias');
  });
});

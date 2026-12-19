import { describe, expect, it } from 'vitest';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import {
  createOptimisticOrderBase,
  recalculateOrderTotals,
  appendOptimisticItemToOrder,
} from '@/lib/posOptimisticEngine';
import {
  getDomiciliosPorCobrar,
  evaluateCashCutDomicilioGuard,
} from '@/components/pos/PosCashCutView';
import type { PosOrden } from '@/components/pos/types';

describe('WP-08: Domicilios ágiles, contraentrega y paridad fiscal 8%', () => {
  it('inicia domicilio con costo_domicilio $0 y recalcula gran_total al editar manualmente', () => {
    const base = createOptimisticOrderBase({
      id: 'dom-001',
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Eliana',
      canalVenta: 'DOMICILIO',
      costoDomicilio: 0,
    });
    expect(base.costo_domicilio).toBe(0);
    expect(base.gran_total).toBe(0);

    const added = appendOptimisticItemToOrder([base], base.id, {
      producto_id: 'prod-1',
      codigo_producto: 'B001',
      nombre_producto: 'Bandeja Especial',
      categoria: 'PLATOS',
      unidad: 'Und',
      cantidad: 1,
      precio_unitario: 20000,
      tarifa_impuesto: 8,
      estacion_comanda: 'COCINA_PARRILLA',
      notas_comanda: '',
    });
    const withItem = added.ordenes[0];
    expect(withItem.gran_total).toBe(20000);

    const edited = recalculateOrderTotals({
      ...withItem,
      cliente_nombre: 'Ana Gómez',
      cliente_telefono: '3101234567',
      cliente_direccion: 'Cra 80 # 14-20',
      costo_domicilio: 4000,
    });
    expect(edited.costo_domicilio).toBe(4000);
    expect(edited.gran_total).toBe(24000);
  });

  it('mantiene paridad fiscal exacta 8% sobre domicilio propio con descuento prorrateado y excluye propina', () => {
    const result = calcularDiscriminacionImpoconsumo({
      items: [
        { subtotal: 20000, tarifaImpoconsumo: 8 },
        { subtotal: 3000, tarifaImpoconsumo: 0 },
      ],
      costoDomicilio: 4000,
      descuento: 2700,
      propina: 2000,
    });

    // brutoGravado8 = 20000 + 4000 = 24000; brutoExcluido0 = 3000; totalBruto = 27000
    // descGravado = ROUND(2700 * 24000 / 27000) = 2400; descRestante = 300
    // netoGravado8 = 21600 -> baseGravable8 = ROUND(21600 / 1.08) = 20000 -> impoconsumo8 = 1600
    expect(result.totalGravado8).toBe(21600);
    expect(result.excluido0).toBe(2700);
    expect(result.baseGravable8).toBe(20000);
    expect(result.impoconsumo8).toBe(1600);
    expect(result.propina0).toBe(2000);
    expect(result.totalConsumoConImpuesto).toBe(24300);
    expect(result.totalFinal).toBe(26300);

    // Simulación cuadre ventas_diarias (propina excluida)
    const ventaBruta = 23000 + 4000; // subtotal + domicilio
    const ventaSinPropina = result.totalFinal - result.propina0;
    const ventaNeta = ventaSinPropina - result.impoconsumo8;
    expect(ventaBruta - 2700).toBe(ventaSinPropina);
    expect(ventaNeta + result.impoconsumo8).toBe(ventaSinPropina);
  });

  it('identifica domicilios EN_DOMICILIO_POR_COBRAR sin pagos registrados y deduplica por id', () => {
    const domContraentrega: PosOrden = {
      ...createOptimisticOrderBase({
        id: 'dom-ce-1',
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Eliana',
        canalVenta: 'DOMICILIO',
        clienteNombre: 'Luis',
        clienteTelefono: '3112223344',
        clienteDireccion: 'Cll 10 # 20-30',
        costoDomicilio: 4000,
      }),
      estado: 'PRECUENTA',
      estado_domicilio: 'EN_DOMICILIO_POR_COBRAR',
      gran_total: 24000,
      pagos_detalle: [],
    };
    const domFacturado: PosOrden = {
      ...domContraentrega,
      id: 'dom-fact-2',
      estado: 'FACTURADA',
      estado_domicilio: 'ENTREGADO',
    };
    const mesaAbierta: PosOrden = {
      ...createOptimisticOrderBase({
        id: 'mesa-1',
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Eliana',
        canalVenta: 'SALON_MESA',
        mesaNumero: 1,
      }),
      estado: 'ABIERTA',
    };

    const pendientes = getDomiciliosPorCobrar([
      domContraentrega,
      domContraentrega,
      domFacturado,
      mesaAbierta,
    ]);
    expect(pendientes).toHaveLength(1);
    expect(pendientes[0].id).toBe('dom-ce-1');
    expect(pendientes[0].pagos_detalle || []).toHaveLength(0);
  });

  it('exige confirmación explícita en Corte X y bloquea Corte Z cuando hay domicilios contraentrega', () => {
    const sinPendientesZ = evaluateCashCutDomicilioGuard({
      modoCorte: 'DIA_Z',
      domiciliosPorCobrarCount: 0,
      confirmadoDomiciliosX: false,
    });
    expect(sinPendientesZ.allowed).toBe(true);
    expect(sinPendientesZ.blocked).toBe(false);

    const corteXSinConfirmar = evaluateCashCutDomicilioGuard({
      modoCorte: 'CAJERO_X',
      domiciliosPorCobrarCount: 2,
      confirmadoDomiciliosX: false,
    });
    expect(corteXSinConfirmar.allowed).toBe(false);
    expect(corteXSinConfirmar.requiresConfirmation).toBe(true);
    expect(corteXSinConfirmar.blocked).toBe(false);

    const corteXConfirmado = evaluateCashCutDomicilioGuard({
      modoCorte: 'CAJERO_X',
      domiciliosPorCobrarCount: 2,
      confirmadoDomiciliosX: true,
    });
    expect(corteXConfirmado.allowed).toBe(true);
    expect(corteXConfirmado.requiresConfirmation).toBe(true);

    const corteZBloqueado = evaluateCashCutDomicilioGuard({
      modoCorte: 'DIA_Z',
      domiciliosPorCobrarCount: 1,
      confirmadoDomiciliosX: true,
    });
    expect(corteZBloqueado.allowed).toBe(false);
    expect(corteZBloqueado.blocked).toBe(true);
  });
});

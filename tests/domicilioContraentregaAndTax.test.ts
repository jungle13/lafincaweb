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

describe('WP-08 / WP-F3-03: Domicilios obligatorios, despacho limpio, contraentrega y paridad fiscal 8%', () => {
  it('inicia domicilio con datos obligatorios y costo_domicilio $0 editable manualmente', () => {
    const base = createOptimisticOrderBase({
      id: 'dom-001',
      cajaNombre: 'CAJA PRINCIPAL',
      cajeroNombre: 'Eliana',
      canalVenta: 'DOMICILIO',
      clienteNombre: 'Ana Gómez',
      clienteTelefono: '3101234567',
      clienteDireccion: 'Cra 80 # 14-20',
      costoDomicilio: 0,
    });
    expect(base.cliente_nombre).toBe('Ana Gómez');
    expect(base.cliente_telefono).toBe('3101234567');
    expect(base.cliente_direccion).toBe('Cra 80 # 14-20');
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

  it('WP-F3-03: rechaza crear/editar/convertir domicilio si falta cliente_nombre, cliente_telefono o cliente_direccion', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = process.cwd();
    const mutationsSrc = fs.readFileSync(path.join(root, 'hooks/pos/usePosOrderMutations.ts'), 'utf8');
    const shellSrc = fs.readFileSync(path.join(root, 'components/pos/PosAppShell.tsx'), 'utf8');

    // No debe existir opción ni botón de creación vacía
    expect(shellSrc).not.toContain('Crear Ticket Domicilio Ahora');
    expect(shellSrc).not.toContain('handleCrearDomicilio({ allowEmpty');
    expect(mutationsSrc).not.toContain('allowEmpty');

    // Contrato de validación estricta en handleCrearDomicilio (sin excepción !isEdit ni !allowEmpty)
    expect(mutationsSrc).toContain(
      "if (!domNombre.trim() || !domTelefono.trim() || !domDireccion.trim()) {"
    );

    const validateDomicilioDatos = (d: {
      cliente_nombre?: string;
      cliente_telefono?: string;
      cliente_direccion?: string;
    }) =>
      Boolean(
        d.cliente_nombre?.trim() &&
          d.cliente_telefono?.trim() &&
          d.cliente_direccion?.trim()
      );

    expect(
      validateDomicilioDatos({
        cliente_nombre: 'Ana Gómez',
        cliente_telefono: '3101234567',
        cliente_direccion: 'Cra 80 # 14-20',
      })
    ).toBe(true);
    expect(
      validateDomicilioDatos({
        cliente_nombre: '   ',
        cliente_telefono: '3101234567',
        cliente_direccion: 'Cra 80 # 14-20',
      })
    ).toBe(false);
    expect(
      validateDomicilioDatos({
        cliente_nombre: 'Ana Gómez',
        cliente_telefono: '',
        cliente_direccion: 'Cra 80 # 14-20',
      })
    ).toBe(false);
    expect(
      validateDomicilioDatos({
        cliente_nombre: 'Ana Gómez',
        cliente_telefono: '3101234567',
        cliente_direccion: '  ',
      })
    ).toBe(false);
  });

  it('WP-F3-03: excluye FACTURADA, ANULADA y DEVUELTA de ordenesDomicilio y oculta tag CONTRAENTREGA tras cobrar', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = process.cwd();
    const mutationsSrc = fs.readFileSync(path.join(root, 'hooks/pos/usePosOrderMutations.ts'), 'utf8');
    const shellSrc = fs.readFileSync(path.join(root, 'components/pos/PosAppShell.tsx'), 'utf8');

    // Contrato estricto de filtro de Despacho de Domicilios
    expect(shellSrc).toContain(
      "o.canal_venta === 'DOMICILIO' &&\n          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')"
    );
    // Blindaje del tag CONTRAENTREGA · POR COBRAR contra estados cerrados/históricos
    expect(shellSrc).toContain("ord.estado !== 'FACTURADA' &&");
    expect(shellSrc).toContain("ord.estado !== 'ANULADA' &&");
    expect(shellSrc).toContain("ord.estado !== 'DEVUELTA' &&");
    // Limpieza optimista en executeConfirmarCobro
    expect(mutationsSrc).toContain(
      "estado_domicilio:\n                    o.canal_venta === 'DOMICILIO' ? 'ENTREGADO' : o.estado_domicilio,"
    );

    const makeDom = (
      id: string,
      estado: PosOrden['estado'],
      estadoDomicilio: string
    ): PosOrden => ({
      ...createOptimisticOrderBase({
        id,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Eliana',
        canalVenta: 'DOMICILIO',
        clienteNombre: 'Carlos',
        clienteTelefono: '3101112233',
        clienteDireccion: 'Cll 5 # 10-20',
        costoDomicilio: 4000,
      }),
      estado,
      estado_domicilio: estadoDomicilio,
      gran_total: 24000,
    });

    const filterDespacho = (list: PosOrden[]) =>
      list.filter(
        (o) =>
          o.canal_venta === 'DOMICILIO' &&
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')
      );

    const shouldShowContraentregaTag = (o: PosOrden) =>
      o.canal_venta === 'DOMICILIO' &&
      o.estado !== 'FACTURADA' &&
      o.estado !== 'ANULADA' &&
      o.estado !== 'DEVUELTA' &&
      o.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR';

    const ordenes: PosOrden[] = [
      makeDom('dom-abierta', 'ABIERTA', 'RECIBIDO'),
      makeDom('dom-precuenta', 'PRECUENTA', 'EN_DOMICILIO_POR_COBRAR'),
      makeDom('dom-facturada', 'FACTURADA', 'EN_DOMICILIO_POR_COBRAR'),
      makeDom('dom-anulada', 'ANULADA', 'EN_DOMICILIO_POR_COBRAR'),
      makeDom('dom-devuelta', 'DEVUELTA', 'EN_DOMICILIO_POR_COBRAR'),
    ];

    const despacho = filterDespacho(ordenes);
    expect(despacho.map((o) => o.id)).toEqual(['dom-abierta', 'dom-precuenta']);
    expect(shouldShowContraentregaTag(ordenes[1])).toBe(true);
    expect(shouldShowContraentregaTag(ordenes[2])).toBe(false);
    expect(shouldShowContraentregaTag(ordenes[3])).toBe(false);
    expect(shouldShowContraentregaTag(ordenes[4])).toBe(false);

    // Simular transición optimista de executeConfirmarCobro
    const afterCobro = ordenes.map((o) =>
      o.id === 'dom-precuenta'
        ? {
            ...o,
            estado: 'FACTURADA' as const,
            estado_domicilio:
              o.canal_venta === 'DOMICILIO' ? 'ENTREGADO' : o.estado_domicilio,
          }
        : o
    );
    const cobrada = afterCobro.find((o) => o.id === 'dom-precuenta')!;
    expect(cobrada.estado).toBe('FACTURADA');
    expect(cobrada.estado_domicilio).toBe('ENTREGADO');
    expect(shouldShowContraentregaTag(cobrada)).toBe(false);
    expect(filterDespacho(afterCobro).map((o) => o.id)).toEqual(['dom-abierta']);
    expect(getDomiciliosPorCobrar(afterCobro)).toHaveLength(0);
  });
});

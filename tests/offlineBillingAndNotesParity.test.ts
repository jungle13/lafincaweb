import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  usePosOrderMutations,
  type LastPaymentMemory,
  type UsePosOrderMutationsParams,
} from '@/hooks/pos/usePosOrderMutations';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import type { PosOrden, PosOrdenItem, ProductoVenta } from '@/components/pos/types';

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-off-1',
    consecutivo: 'MESA 4',
    fecha: '2026-12-19',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Admin',
    mesero_nombre: 'Carlos',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    mesas_unidas: [4],
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: 21600,
    descuento: 0,
    propina: 0,
    gran_total: 21600,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    created_at: '2026-12-19T12:00:00.000Z',
    items: [],
    ...overrides,
  };
}

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: 'item-1',
    orden_id: 'ord-off-1',
    producto_id: 'prod-1',
    codigo_producto: '101',
    nombre_producto: 'Bandeja Especial',
    categoria: 'PARRILLA',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'Und',
    precio_unitario: 21600,
    subtotal: 21600,
    tarifa_impuesto: 8,
    notas_comanda: null,
    estado_comanda: 'PENDIENTE',
    ...overrides,
  };
}

function createHarness(initial: {
  ordenes: PosOrden[];
  productos?: ProductoVenta[];
  executePosAction: UsePosOrderMutationsParams['executePosAction'];
  safePrintTicket?: UsePosOrderMutationsParams['safePrintTicket'];
}) {
  let ordenes = initial.ordenes;
  let ordenActivaId: string | null = ordenes[0]?.id ?? null;
  let lastPayment: LastPaymentMemory = { total: 0, pagoCon: 0, cambio: 0, consecutivo: '' };
  const optimisticOrderIdMapRef = { current: {} as Record<string, string> };
  const optimisticItemIdMapRef = { current: {} as Record<string, string> };
  const safePrintTicket = initial.safePrintTicket ?? vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn();

  let latestHook!: ReturnType<typeof usePosOrderMutations>;
  const productos = initial.productos ?? [];
  const prodTarifaMap = new Map<string, number>(
    productos.map((p) => [p.id, p.tarifa_impoconsumo === 0 ? 0 : 8])
  );

  function render() {
    const ordenActiva = ordenes.find((o) => o.id === ordenActivaId) ?? null;
    const itemsActivos = (ordenActiva?.items || []).filter((i) => i.estado_comanda !== 'ANULADO');
    function Wrapper() {
      latestHook = usePosOrderMutations({
        ordenes,
        setOrdenes: (u) => {
          ordenes = typeof u === 'function' ? u(ordenes) : u;
        },
        mesas: [],
        setMesas: vi.fn(),
        productos,
        categorias: [],
        prodTarifaMap,
        ordenActiva,
        itemsActivos,
        setOrdenActivaId: (u) => {
          ordenActivaId = typeof u === 'function' ? u(ordenActivaId) : u;
        },
        selectedItemId: null,
        setSelectedItemId: vi.fn(),
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        isComanderoMode: false,
        isForeignComanderoOrder: false,
        busyAction: false,
        setBusyAction: vi.fn(),
        setMandatoryWaitLabel: vi.fn(),
        setActiveTab: vi.fn(),
        setCaptureInput: vi.fn(),
        focusCapture: vi.fn(),
        notify,
        executePosAction: initial.executePosAction,
        fetchPosState: vi.fn().mockResolvedValue(undefined),
        scheduleDebouncedLiveSync: vi.fn(),
        safePrintTicket,
        inFlightPosMutationsRef: { current: 0 },
        inFlightOrderIdsRef: { current: new Set<string>() },
        activeOrdenIdSyncRef: { current: ordenActivaId },
        optimisticOrderIdMapRef,
        optimisticItemIdMapRef,
        setLastPayment: (u) => {
          lastPayment = typeof u === 'function' ? u(lastPayment) : u;
        },
        showCobroModal: false,
        setShowCobroModal: vi.fn(),
        setManualStateMesaTarget: vi.fn(),
        setCompoundWizardProd: vi.fn(),
        setShowVariosModal: vi.fn(),
        variosNombre: '',
        variosCantidad: 1,
        variosPrecio: 0,
        setShowMayoreoModal: vi.fn(),
        mayoreoCantidad: 1,
        setMayoreoCantidad: vi.fn(),
        mayoreoPrecio: 0,
        setMayoreoPrecio: vi.fn(),
        mayoreoNotas: '',
        setMayoreoNotas: vi.fn(),
        cancelCommandedTarget: null,
        setCancelCommandedTarget: vi.fn(),
        setCancelCommandedError: vi.fn(),
        setShowCancelarTicketModal: vi.fn(),
        setShowReenviarComandaModal: vi.fn(),
        setShowAsignarMesaModal: vi.fn(),
        setShowAsignarClienteModal: vi.fn(),
        setShowTableTransferModal: vi.fn(),
        domNombre: '',
        setDomNombre: vi.fn(),
        domTelefono: '',
        setDomTelefono: vi.fn(),
        domDireccion: '',
        setDomDireccion: vi.fn(),
        domCostoEnvio: 0,
        setDomCostoEnvio: vi.fn(),
        domRepartidor: '',
        setDomRepartidor: vi.fn(),
        domModoConversion: false,
        setDomModoConversion: vi.fn(),
        domModoEdicion: false,
        setDomModoEdicion: vi.fn(),
        setShowDomicilioModal: vi.fn(),
      });
      return React.createElement('div');
    }
    renderToStaticMarkup(React.createElement(Wrapper));
    return latestHook;
  }

  render();

  return {
    get hook() {
      return render();
    },
    get ordenes() {
      return ordenes;
    },
    get lastPayment() {
      return lastPayment;
    },
    optimisticOrderIdMapRef,
    optimisticItemIdMapRef,
    safePrintTicket,
    notify,
  };
}

describe('WP-OFF-04 — Paridad offline de facturación, notas y domicilio Impoconsumo 8%', () => {
  it('executeConfirmarCobro adopta el consecutivo OFF-... retornado por LanStore en ticketData, lastPayment y estado', async () => {
    const offCons = 'OFF-CAJAPR-261219-0007';
    const executePosAction = vi.fn().mockResolvedValue({
      success: true,
      orden: { id: 'ord-off-1', consecutivo: offCons, consecutivo_offline: offCons },
    });
    const safePrintTicket = vi.fn().mockResolvedValue(undefined);
    const h = createHarness({
      ordenes: [makeOrder({ items: [makeItem()] })],
      executePosAction,
      safePrintTicket,
    });

    await h.hook.executeConfirmarCobro({
      metodo_pago: 'EFECTIVO',
      pago_efectivo: 21600,
      pago_datafono: 0,
      pago_transferencia: 0,
      pago_credito: 0,
      comision_tarjeta: 0,
      efectivo_recibido: 25000,
      propina: 0,
      descuento: 0,
      cliente_nombre: 'Cliente Test',
      cliente_telefono: '3001112233',
      area_consumo: '',
      pagos_detalle: [],
    });

    expect(h.lastPayment.consecutivo).toBe(offCons);
    expect(h.lastPayment.ticketData?.consecutivo).toBe(offCons);
    expect(h.ordenes[0].consecutivo).toBe(offCons);
    expect(h.ordenes[0].estado).toBe('FACTURADA');
    expect(safePrintTicket).toHaveBeenCalledWith(
      expect.objectContaining({ consecutivo: offCons })
    );
  });

  it('handleAppendMenuDiaNote envía siempre orden_id resuelto mediante optimisticOrderIdMapRef', async () => {
    const executePosAction = vi.fn().mockResolvedValue({ success: true });
    const h = createHarness({
      ordenes: [makeOrder({ id: 'tmp-ord-1', items: [makeItem({ id: 'tmp-item-1' })] })],
      executePosAction,
    });
    h.optimisticOrderIdMapRef.current['tmp-ord-1'] = 'srv-ord-real-1';
    h.optimisticItemIdMapRef.current['tmp-item-1'] = 'srv-item-real-1';

    h.hook.handleAppendMenuDiaNote({
      itemId: 'tmp-item-1',
      ordenId: 'tmp-ord-1',
      noteFragment: 'Principio: Fríjoles',
    });

    await new Promise((r) => setTimeout(r, 15));

    expect(executePosAction).toHaveBeenCalledWith(
      'ACTUALIZAR_NOTA_ITEM',
      expect.objectContaining({
        orden_id: 'srv-ord-real-1',
        item_id: 'srv-item-real-1',
        notas_comanda: expect.stringContaining('Fríjoles'),
      })
    );
  });

  it('domicilio con Impoconsumo 8%, ítem excluido 0%, descuento prorrateado y propina 0% coincide con fórmula canónica', () => {
    const res = calcularDiscriminacionImpoconsumo({
      items: [
        { subtotal: 40000, tarifaImpoconsumo: 8 },
        { subtotal: 10000, tarifaImpoconsumo: 0 },
      ],
      costoDomicilio: 5000,
      descuento: 5500,
      propina: 4500,
    });

    expect(res.totalGravado8).toBe(40500);
    expect(res.excluido0).toBe(9000);
    expect(res.baseGravable8).toBe(37500);
    expect(res.impoconsumo8).toBe(3000);
    expect(res.propina0).toBe(4500);
    expect(res.totalFinal).toBe(54000);
  });
});

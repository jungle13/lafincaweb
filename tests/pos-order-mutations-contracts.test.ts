import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  usePosOrderMutations,
  type LastPaymentMemory,
  type UsePosOrderMutationsParams,
} from '@/hooks/pos/usePosOrderMutations';
import type { PosMesa, PosOrden, PosOrdenItem, PosOrdenPago, ProductoVenta } from '@/components/pos/types';

function makeProduct(overrides: Partial<ProductoVenta> = {}): ProductoVenta {
  return {
    id: 'prod-1',
    codigo: '101',
    nombre: 'Churrasco',
    categoria: 'PARRILLA',
    precio_total: 42000,
    precio_neto: 38889,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
    ...overrides,
  };
}

function makeMesa(numero: number, overrides: Partial<PosMesa> = {}): PosMesa {
  return {
    id: `mesa-${numero}`,
    numero,
    nombre: `Mesa ${numero}`,
    zona: 'Salón',
    capacidad: 4,
    estado: 'LIBRE',
    orden_activa_id: null,
    mesero_actual: null,
    abierta_at: null,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-1',
    consecutivo: 'POS-001',
    fecha: '2026-12-12',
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
    subtotal_bruto: 50000,
    descuento: 0,
    propina: 0,
    gran_total: 50000,
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    created_at: '2026-12-12T12:00:00.000Z',
    items: [],
    ...overrides,
  };
}

function makeItem(overrides: Partial<PosOrdenItem> = {}): PosOrdenItem {
  return {
    id: 'item-1',
    orden_id: 'ord-1',
    producto_id: 'prod-1',
    codigo_producto: '101',
    nombre_producto: 'Churrasco',
    categoria: 'PARRILLA',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'Und',
    precio_unitario: 42000,
    subtotal: 42000,
    notas_comanda: null,
    estado_comanda: 'PENDIENTE',
    ...overrides,
  };
}

function createHarness(initial?: {
  ordenes?: PosOrden[];
  mesas?: PosMesa[];
  productos?: ProductoVenta[];
  ordenActivaId?: string | null;
  executePosAction?: UsePosOrderMutationsParams['executePosAction'];
  safePrintTicket?: UsePosOrderMutationsParams['safePrintTicket'];
}) {
  let ordenes: PosOrden[] = initial?.ordenes ?? [];
  let mesas: PosMesa[] = initial?.mesas ?? [];
  let ordenActivaId: string | null =
    initial?.ordenActivaId !== undefined ? initial.ordenActivaId : (ordenes[0]?.id ?? null);
  let selectedItemId: string | null = null;
  let showCobroModal = false;
  let cancelCommandedTarget: PosOrdenItem | null = null;
  let cancelCommandedError: string | null = null;
  let busyAction = false;
  let lastPayment: LastPaymentMemory = { total: 0, pagoCon: 0, cambio: 0, consecutivo: '' };

  const inFlightPosMutationsRef = { current: 0 };
  const inFlightOrderIdsRef = { current: new Set<string>() };
  const activeOrdenIdSyncRef = { current: ordenActivaId };
  const optimisticOrderIdMapRef = { current: {} as Record<string, string> };
  const optimisticItemIdMapRef = { current: {} as Record<string, string> };

  const notify = vi.fn();
  const fetchPosState = vi.fn().mockResolvedValue(undefined);
  const scheduleDebouncedLiveSync = vi.fn();
  const focusCapture = vi.fn();
  const executePosAction =
    initial?.executePosAction ??
    vi.fn().mockResolvedValue({ ok: true });
  const safePrintTicket =
    initial?.safePrintTicket ??
    vi.fn().mockResolvedValue(undefined);

  const productos = initial?.productos ?? [];
  const prodTarifaMap = new Map<string, number>(
    productos.map((p) => [p.id, p.tarifa_impoconsumo === 0 ? 0 : 8])
  );

  let latestHook!: ReturnType<typeof usePosOrderMutations>;

  function render() {
    const ordenActiva =
      ordenes.find((o) => o.id === ordenActivaId && (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')) ??
      ordenes.find((o) => o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') ??
      null;
    const itemsActivos = (ordenActiva?.items || []).filter((i) => i.estado_comanda !== 'ANULADO');

    function Wrapper() {
      latestHook = usePosOrderMutations({
        ordenes,
        setOrdenes: (updater) => {
          ordenes = typeof updater === 'function' ? updater(ordenes) : updater;
        },
        mesas,
        setMesas: (updater) => {
          mesas = typeof updater === 'function' ? updater(mesas) : updater;
        },
        productos,
        categorias: [
          { id: 'cat-1', nombre: 'PARRILLA', es_inventariable: false, requiere_comanda: true, activa: true },
          { id: 'cat-2', nombre: 'BEBIDAS', es_inventariable: true, requiere_comanda: false, activa: true },
          { id: 'cat-3', nombre: 'DESECHABLES', es_inventariable: true, requiere_comanda: false, activa: true },
        ],
        prodTarifaMap,
        ordenActiva,
        itemsActivos,
        setOrdenActivaId: (updater) => {
          ordenActivaId = typeof updater === 'function' ? updater(ordenActivaId) : updater;
        },
        selectedItemId,
        setSelectedItemId: (updater) => {
          selectedItemId = typeof updater === 'function' ? updater(selectedItemId) : updater;
        },
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        isComanderoMode: false,
        isForeignComanderoOrder: false,
        busyAction,
        setBusyAction: (u) => {
          busyAction = typeof u === 'function' ? u(busyAction) : u;
        },
        setMandatoryWaitLabel: vi.fn(),
        setActiveTab: vi.fn(),
        setCaptureInput: vi.fn(),
        focusCapture,
        notify,
        executePosAction,
        fetchPosState,
        scheduleDebouncedLiveSync,
        safePrintTicket,
        inFlightPosMutationsRef,
        inFlightOrderIdsRef,
        activeOrdenIdSyncRef,
        optimisticOrderIdMapRef,
        optimisticItemIdMapRef,
        setLastPayment: (u) => {
          lastPayment = typeof u === 'function' ? u(lastPayment) : u;
        },
        showCobroModal,
        setShowCobroModal: (u) => {
          showCobroModal = typeof u === 'function' ? u(showCobroModal) : u;
        },
        setManualStateMesaTarget: vi.fn(),
        setCompoundWizardProd: vi.fn(),
        setShowVariosModal: vi.fn(),
        variosNombre: 'Varios',
        variosCantidad: 1,
        variosPrecio: 5000,
        setShowMayoreoModal: vi.fn(),
        mayoreoCantidad: 1,
        setMayoreoCantidad: vi.fn(),
        mayoreoPrecio: 0,
        setMayoreoPrecio: vi.fn(),
        mayoreoNotas: '',
        setMayoreoNotas: vi.fn(),
        cancelCommandedTarget,
        setCancelCommandedTarget: (u) => {
          cancelCommandedTarget = typeof u === 'function' ? u(cancelCommandedTarget) : u;
        },
        setCancelCommandedError: (u) => {
          cancelCommandedError = typeof u === 'function' ? u(cancelCommandedError) : u;
        },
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
    get mesas() {
      return mesas;
    },
    get ordenActivaId() {
      return ordenActivaId;
    },
    get showCobroModal() {
      return showCobroModal;
    },
    get cancelCommandedTarget() {
      return cancelCommandedTarget;
    },
    get cancelCommandedError() {
      return cancelCommandedError;
    },
    inFlightPosMutationsRef,
    inFlightOrderIdsRef,
    optimisticOrderIdMapRef,
    notify,
    executePosAction,
    safePrintTicket,
  };
}

describe('usePosOrderMutations — Contratos Transaccionales', () => {
  it('a) serializa FIFO en orderMutationChainRef: abrir mostrador 0ms + agregar 2 productos resuelve el orden_id definitivo del servidor', async () => {
    const calls: Array<{ action: string; payload: Record<string, unknown> }> = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const executePosAction = vi.fn(async (action: string, payload: Record<string, unknown>) => {
      calls.push({ action, payload });
      if (calls.length === 1) {
        await firstGate;
        return { orden: { id: 'srv-ord-999', consecutivo: 'POS-999' } };
      }
      return {
        orden: { id: 'srv-ord-999', consecutivo: 'POS-999' },
        items: [{ id: (payload.items as Array<{ id: string }>)[0].id, producto_id: (payload.items as Array<{ producto_id: string }>)[0].producto_id }],
      };
    });

    const prodA = makeProduct({ id: 'p-a', codigo: '10', nombre: 'Churrasco', precio_total: 40000 });
    const prodB = makeProduct({ id: 'p-b', codigo: '20', nombre: 'Limonada', categoria: 'BEBIDAS', precio_total: 7000, requiere_comanda: false });

    const h = createHarness({
      productos: [prodA, prodB],
      executePosAction,
    });

    // Ráfaga síncrona 0ms: abrir ticket + agregar 2 productos antes de que resuelva el servidor
    const hook = h.hook;
    hook.handleNuevaVentaMostrador();
    const optimisticOrderId = h.ordenActivaId!;
    expect(optimisticOrderId).toBeTruthy();

    void hook.handleAgregarProducto(prodA, 1);
    void hook.handleAgregarProducto(prodB, 2);

    // Permitir que arranque la microtask de la primera promesa en la cola FIFO
    await Promise.resolve();

    // Mientras la primera mutación no resuelve, las siguientes esperan en la cola FIFO
    expect(calls).toHaveLength(1);
    expect(h.inFlightPosMutationsRef.current).toBe(3);

    releaseFirst();
    await hook.orderMutationChainRef.current;

    expect(calls).toHaveLength(3);
    expect(calls[0].action).toBe('ABRIR_O_AGREGAR_ORDEN');
    expect(calls[0].payload.orden_id).toBe(optimisticOrderId);
    expect(calls[1].action).toBe('ABRIR_O_AGREGAR_ORDEN');
    expect(calls[1].payload.orden_id).toBe('srv-ord-999');
    expect(calls[2].action).toBe('ABRIR_O_AGREGAR_ORDEN');
    expect(calls[2].payload.orden_id).toBe('srv-ord-999');
    expect(h.optimisticOrderIdMapRef.current[optimisticOrderId]).toBe('srv-ord-999');
    expect(h.inFlightPosMutationsRef.current).toBe(0);
  });

  it('b) filtra bebidas/desechables (requiere_comanda=false) en handleEnviarComanda y exige motivo+PIN para anular ítem COMANDADO', async () => {
    const platoCocina = makeProduct({ id: 'p-cocina', nombre: 'Punta de Anca', categoria: 'PARRILLA', requiere_comanda: true });
    const bebida = makeProduct({ id: 'p-bebida', nombre: 'Coca Cola', categoria: 'BEBIDAS', requiere_comanda: false });
    const desechable = makeProduct({ id: 'p-desechable', nombre: 'Portacomida', categoria: 'DESECHABLES', requiere_comanda: false });

    const ordenMixta = makeOrder({
      id: 'ord-mixta',
      items: [
        makeItem({ id: 'it-cocina', orden_id: 'ord-mixta', producto_id: 'p-cocina', nombre_producto: 'Punta de Anca', categoria: 'PARRILLA', estado_comanda: 'PENDIENTE' }),
        makeItem({ id: 'it-bebida', orden_id: 'ord-mixta', producto_id: 'p-bebida', nombre_producto: 'Coca Cola', categoria: 'BEBIDAS', estado_comanda: 'PENDIENTE' }),
        makeItem({ id: 'it-des', orden_id: 'ord-mixta', producto_id: 'p-desechable', nombre_producto: 'Portacomida', categoria: 'DESECHABLES', estado_comanda: 'PENDIENTE' }),
      ],
    });

    const h = createHarness({
      ordenes: [ordenMixta],
      productos: [platoCocina, bebida, desechable],
    });

    h.hook.handleEnviarComanda(false);
    await h.hook.orderMutationChainRef.current;

    expect(h.safePrintTicket).toHaveBeenCalledTimes(1);
    const printedTicket = (h.safePrintTicket as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(printedTicket.items).toHaveLength(1);
    expect(printedTicket.items[0].nombre).toBe('Punta de Anca');
    expect(h.executePosAction).toHaveBeenCalledWith('ENVIAR_COMANDA', { orden_id: 'ord-mixta' });

    // Intentar anular el ítem ya COMANDADO abre el modal de supervisor en lugar de anular directo
    const commandedItem = h.ordenes[0].items!.find((i) => i.id === 'it-cocina')!;
    expect(commandedItem.estado_comanda).toBe('COMANDADO');

    (h.executePosAction as ReturnType<typeof vi.fn>).mockClear();
    h.hook.handleAnularItem(commandedItem);
    expect(h.cancelCommandedTarget?.id).toBe('it-cocina');
    expect(h.executePosAction).not.toHaveBeenCalled();

    // Bloquea si falta motivo o PIN de supervisor
    await h.hook.handleConfirmCancelCommanded({ motivo: '   ', supervisorPin: '1234', reenviarComanda: false });
    expect(h.executePosAction).not.toHaveBeenCalled();
    expect(h.cancelCommandedError).toContain('obligatorios');

    await h.hook.handleConfirmCancelCommanded({ motivo: 'Cliente cambió plato', supervisorPin: '', reenviarComanda: false });
    expect(h.executePosAction).not.toHaveBeenCalled();

    // Con motivo y PIN válidos sí ejecuta ANULAR_ITEM_ORDEN
    await h.hook.handleConfirmCancelCommanded({
      motivo: 'Cliente cambió plato',
      supervisorPin: '9999',
      reenviarComanda: false,
    });
    expect(h.executePosAction).toHaveBeenCalledWith('ANULAR_ITEM_ORDEN', {
      item_id: 'it-cocina',
      orden_id: 'ord-mixta',
      motivo: 'Cliente cambió plato',
      modo_autorizacion: 'PIN_SUPERVISOR',
      supervisor_pin: '9999',
      usuario: 'Admin',
    });
  });

  it('b.2) si el ticket solo tiene bebidas/desechables (requiere_comanda=false), no envía comanda a cocina', async () => {
    const bebida = makeProduct({ id: 'p-bebida', nombre: 'Agua', categoria: 'BEBIDAS', requiere_comanda: false });
    const ordenSoloBebidas = makeOrder({
      id: 'ord-beb',
      items: [makeItem({ id: 'it-b', orden_id: 'ord-beb', producto_id: 'p-bebida', nombre_producto: 'Agua', categoria: 'BEBIDAS', estado_comanda: 'PENDIENTE' })],
    });
    const h = createHarness({ ordenes: [ordenSoloBebidas], productos: [bebida] });

    h.hook.handleEnviarComanda(false);
    await h.hook.orderMutationChainRef.current;

    expect(h.safePrintTicket).not.toHaveBeenCalled();
    expect(h.executePosAction).not.toHaveBeenCalled();
    expect(h.notify).toHaveBeenCalledWith('ok', 'Estos productos no requieren comanda en cocina.');
  });

  it('c) FACTURAR_ORDEN vs CONSUMO_INTERNO: preserva pagos_detalle, anula propina/descuento en consumo interno, aplica tarifa 8%/0%, libera mesas unidas y maneja candado cobro', async () => {
    const pGravado = makeProduct({ id: 'p-8', nombre: 'Bandeja', tarifa_impoconsumo: 8, precio_total: 40000 });
    const pExcluido = makeProduct({ id: 'p-0', nombre: 'Botella Agua', categoria: 'BEBIDAS', tarifa_impoconsumo: 0, precio_total: 5000, requiere_comanda: false });

    const ordenUnida = makeOrder({
      id: 'ord-unida',
      consecutivo: 'POS-500',
      mesa_numero: 4,
      mesas_unidas: [4, 5],
      subtotal_bruto: 45000,
      gran_total: 45000,
      items: [
        makeItem({ id: 'i-1', orden_id: 'ord-unida', producto_id: 'p-8', nombre_producto: 'Bandeja', precio_unitario: 40000, subtotal: 40000 }),
        makeItem({ id: 'i-2', orden_id: 'ord-unida', producto_id: 'p-0', nombre_producto: 'Botella Agua', categoria: 'BEBIDAS', precio_unitario: 5000, subtotal: 5000 }),
      ],
    });

    const mesas = [
      makeMesa(4, { estado: 'OCUPADA', orden_activa_id: 'ord-unida', orden_activa: ordenUnida }),
      makeMesa(5, { estado: 'OCUPADA', orden_activa_id: 'ord-unida' }),
    ];

    const pagosDetalle: PosOrdenPago[] = [
      {
        id: 'pago-1',
        orden_id: 'ord-unida',
        numero_pago: 1,
        metodo_pago: 'EFECTIVO',
        monto_aplicado: 25000,
        monto_recibido: 30000,
        cambio_devuelto: 5000,
        items_pagados: [{ item_id: 'i-1', nombre_producto: 'Bandeja', cantidad: 1, subtotal: 25000 }],
      },
      {
        id: 'pago-2',
        orden_id: 'ord-unida',
        numero_pago: 2,
        metodo_pago: 'DATAFONO',
        monto_aplicado: 23000,
        monto_recibido: 23000,
        cambio_devuelto: 0,
        items_pagados: [{ item_id: 'i-2', nombre_producto: 'Botella Agua', cantidad: 1, subtotal: 23000 }],
      },
    ];

    // 1. Candado BLOQUEAR_ORDEN_COBRO / LIBERAR_ORDEN_COBRO y FACTURAR_ORDEN con OCUPADA_PAGADA en mesas unidas
    const h1 = createHarness({
      ordenes: [ordenUnida],
      mesas,
      productos: [pGravado, pExcluido],
    });

    h1.hook.abrirModalCobro();
    expect(h1.showCobroModal).toBe(true);
    expect(h1.executePosAction).toHaveBeenCalledWith('BLOQUEAR_ORDEN_COBRO', { orden_id: 'ord-unida' });

    h1.hook.cerrarModalCobro();
    expect(h1.showCobroModal).toBe(false);
    expect(h1.executePosAction).toHaveBeenCalledWith('LIBERAR_ORDEN_COBRO', { orden_id: 'ord-unida' });

    await h1.hook.executeConfirmarCobro({
      metodo_pago: 'MIXTO',
      propina: 5000,
      descuento: 2000,
      pago_efectivo: 25000,
      pago_datafono: 23000,
      pago_transferencia: 0,
      pago_credito: 0,
      efectivo_recibido: 30000,
      comision_tarjeta: 0,
      cliente_nombre: 'Juan',
      cliente_telefono: '3001112233',
      area_consumo: '',
      pagos_detalle: pagosDetalle,
      mantener_mesa_ocupada: true,
      motivo_ocupacion_post_pago: 'Cliente espera postre',
    });

    expect(h1.executePosAction).toHaveBeenCalledWith(
      'FACTURAR_ORDEN',
      expect.objectContaining({
        orden_id: 'ord-unida',
        metodo_pago: 'MIXTO',
        propina: 5000,
        descuento: 2000,
        pagos_detalle: pagosDetalle,
        mantener_mesa_ocupada: true,
      })
    );

    const printed1 = (h1.safePrintTicket as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(printed1.items[0].tarifaImpoconsumo).toBe(8);
    expect(printed1.items[1].tarifaImpoconsumo).toBe(0);

    // Ambas mesas (4 y 5) deben quedar LIBRE de orden activa pero marcadas OCUPADA_PAGADA
    expect(h1.mesas.every((m) => m.estado === 'LIBRE' && m.orden_activa_id === null && m.estado_manual === 'OCUPADA_PAGADA')).toBe(true);

    // 2. CONSUMO_INTERNO fuerza propina: 0 y descuento: 0 y libera mesas unidas completamente
    const h2 = createHarness({
      ordenes: [ordenUnida],
      mesas,
      productos: [pGravado, pExcluido],
    });

    await h2.hook.executeConfirmarCobro({
      metodo_pago: 'CONSUMO_INTERNO',
      propina: 9000,
      descuento: 3000,
      pago_efectivo: 0,
      pago_datafono: 0,
      pago_transferencia: 0,
      pago_credito: 0,
      efectivo_recibido: 0,
      comision_tarjeta: 0,
      cliente_nombre: '',
      cliente_telefono: '',
      area_consumo: 'PERSONAL_COCINA',
      pagos_detalle: [],
      mantener_mesa_ocupada: false,
    });

    expect(h2.executePosAction).toHaveBeenCalledWith(
      'FACTURAR_ORDEN',
      expect.objectContaining({
        orden_id: 'ord-unida',
        metodo_pago: 'CONSUMO_INTERNO',
        propina: 0,
        descuento: 0,
      })
    );
    expect(h2.mesas.every((m) => m.estado === 'LIBRE' && m.orden_activa_id === null && m.estado_manual === null)).toBe(true);
  });
});

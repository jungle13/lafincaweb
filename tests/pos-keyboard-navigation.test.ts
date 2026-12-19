import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperarioPos, PosOrden, PosOrdenItem, SesionCaja } from '@/components/pos/types';
import {
  clearAllNavLayersForTest,
  registerNavLayer,
  unregisterNavLayer,
} from '@/lib/elianaKeyboardNavEngine';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import {
  createPosKeyDownHandler,
  type PosCursorSetters,
  type PosCursorState,
  type UsePosKeyboardNavigationContext,
} from '@/hooks/pos/usePosKeyboardNavigation';

function makeItem(id: string, nombre: string): PosOrdenItem {
  return {
    id,
    orden_id: 'ord-1',
    producto_id: `prod-${id}`,
    codigo_producto: '01',
    nombre_producto: nombre,
    categoria: 'PLATOS',
    estacion_comanda: 'COCINA_PARRILLA',
    cantidad: 1,
    unidad: 'Und',
    precio_unitario: 15000,
    subtotal: 15000,
    notas_comanda: null,
    estado_comanda: 'PENDIENTE',
  };
}

function makeOrder(id: string, items: PosOrdenItem[]): PosOrden {
  return {
    id,
    consecutivo: `POS-${id}`,
    fecha: '2026-12-12',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Cajero',
    mesero_nombre: null,
    canal_venta: 'MOSTRADOR_LLEVAR',
    mesa_numero: null,
    cliente_nombre: null,
    cliente_telefono: null,
    cliente_direccion: null,
    domiciliario_nombre: null,
    costo_domicilio: 0,
    estado_domicilio: null,
    subtotal_bruto: items.reduce((s, i) => s + i.subtotal, 0),
    descuento: 0,
    propina: 0,
    gran_total: items.reduce((s, i) => s + i.subtotal, 0),
    metodo_pago: 'EFECTIVO',
    pago_efectivo: 0,
    pago_datafono: 0,
    pago_transferencia: 0,
    estado: 'ABIERTA',
    precuenta_impresa_veces: 0,
    items,
  };
}

function makeKeyEvent(
  key: string,
  opts: { shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}
): KeyboardEvent {
  return {
    key,
    shiftKey: Boolean(opts.shiftKey),
    altKey: Boolean(opts.altKey),
    ctrlKey: Boolean(opts.ctrlKey),
    metaKey: Boolean(opts.metaKey),
    target: null,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent;
}

function createHarness(overrides: Partial<UsePosKeyboardNavigationContext> = {}) {
  const item1 = makeItem('it-1', 'Churrasco');
  const orden1 = makeOrder('ord-1', [item1]);
  const sesion: SesionCaja = {
    id: 'ses-1',
    caja_nombre: 'CAJA PRINCIPAL',
    cajero_nombre: 'Cajero',
    numero_turno: 1,
    efectivo_inicial: 100000,
    estado: 'ABIERTA',
  };

  const cursorRef: { current: PosCursorState } = {
    current: {
      navZone: 'TICKET',
      focusedProductIndex: 0,
      mesasNavZone: 'ZONES',
      focusedMesaIndex: 0,
      domNavMode: 'NEW_BTN',
      focusedDomIdx: 0,
      focusedAsignarMesaIdx: 0,
      focusedMeseroIdx: 0,
      reenviarComandaFocusBtn: 'CONFIRM',
    },
  };

  const setters: PosCursorSetters = {
    setNavZone: vi.fn((val) => {
      cursorRef.current.navZone = typeof val === 'function' ? val(cursorRef.current.navZone) : val;
    }),
    setFocusedProductIndex: vi.fn(),
    setMesasNavZone: vi.fn(),
    setFocusedMesaIndex: vi.fn(),
    setDomNavMode: vi.fn(),
    setFocusedDomIdx: vi.fn(),
    setFocusedAsignarMesaIdx: vi.fn(),
    setFocusedMeseroIdx: vi.fn(),
    setReenviarComandaFocusBtn: vi.fn(),
  };

  const ctx: UsePosKeyboardNavigationContext = {
    sesionActiva: sesion,
    isComanderoMode: false,
    activeWaiter: null,
    posConfig: { ...DEFAULT_ELIANA_POS_CONFIG, habilitaComandasCocina: true, habilitaMesas: true },
    activeTab: 'VENTAS',
    setActiveTab: vi.fn(),
    ordenActiva: orden1,
    itemsActivos: [item1],
    selectedItemId: 'it-1',
    setSelectedItemId: vi.fn(),
    captureInput: '',
    setCaptureInput: vi.fn(),
    setSmartSearchIdx: vi.fn(),
    smartSuggestionsLength: 0,
    touchMode: false,
    categoriasProductos: ['TODAS', 'PLATOS'],
    catFiltro: 'TODAS',
    setCatFiltro: vi.fn(),
    productosFiltrados: [],
    menuDiaStep: 'PROTEINA',
    setMenuDiaStep: vi.fn(),
    menuDiaFlatItems: [],
    zonasDisponibles: ['Salón'],
    zonaFiltro: 'Salón',
    setZonaFiltro: vi.fn(),
    mesas: [],
    setMesas: vi.fn(),
    mesasFiltradas: [],
    ordenesDomicilio: [],
    setOrdenes: vi.fn(),
    setOrdenActivaId: vi.fn(),
    operarios: [],
    meserosServicio: [],
    showCobroModal: false,
    cerrarModalCobro: vi.fn(),
    showAsignarClienteModal: false,
    setShowAsignarClienteModal: vi.fn(),
    setAsignarNombre: vi.fn(),
    setAsignarTel: vi.fn(),
    setShowTableActionsMenu: vi.fn(),
    showManualDrawerModal: false,
    setShowManualDrawerModal: vi.fn(),
    showVariosModal: false,
    setShowVariosModal: vi.fn(),
    showMayoreoModal: false,
    setShowMayoreoModal: vi.fn(),
    showArtComunModal: false,
    setShowArtComunModal: vi.fn(),
    showDomicilioModal: false,
    setShowDomicilioModal: vi.fn(),
    setDomModoConversion: vi.fn(),
    setDomNombre: vi.fn(),
    setDomTelefono: vi.fn(),
    setDomDireccion: vi.fn(),
    showVentasDiaModal: false,
    setShowVentasDiaModal: vi.fn(),
    showCreditosModal: false,
    setShowCreditosModal: vi.fn(),
    showSettingsModal: false,
    setShowSettingsModal: vi.fn(),
    showExitModal: false,
    setShowExitModal: vi.fn(),
    showCancelarTicketModal: false,
    setShowCancelarTicketModal: vi.fn(),
    showAsignarMeseroModal: false,
    setShowAsignarMeseroModal: vi.fn(),
    showAsignarMesaModal: false,
    setShowAsignarMesaModal: vi.fn(),
    setShowMoreToolsMenu: vi.fn(),
    showReenviarComandaModal: false,
    setShowReenviarComandaModal: vi.fn(),
    principioModalTarget: null,
    setPrincipioModalTarget: vi.fn(),
    notaItemTarget: null,
    setNotaItemTarget: vi.fn(),
    setNotaItemText: vi.fn(),
    cashFlowModal: null,
    setCashFlowModal: vi.fn(),
    showTableTransferModal: false,
    setShowTableTransferModal: vi.fn(),
    setTableTransferInitialTab: vi.fn(),
    compoundWizardProd: null,
    domiciliarioTargetOrden: null,
    supervisorPrompt: null,
    cancelCommandedTarget: null,
    captureInputRef: { current: null },
    nuevoTicketBtnRef: { current: null },
    ventaMostradorBtnRef: { current: null },
    categoryBtnRefs: { current: [] },
    productCardRefs: { current: [] },
    menuDiaCardRefs: { current: [] },
    ticketRowRefs: { current: {} },
    domCardRefs: { current: [] },
    zonaBtnRefs: { current: [] },
    mesaCardRefs: { current: [] },
    asignarMesaBtnRefs: { current: [] },
    activeOrdenIdSyncRef: { current: null },
    setActiveWaiter: vi.fn(),
    setStandbyMode: vi.fn(),
    focusCapture: vi.fn(),
    resolvePrinterTarget: vi.fn(() => 'usb:default'),
    notify: vi.fn(),
    abrirModalCobro: vi.fn(),
    openAsignarMesaModal: vi.fn(),
    handleAsignarMesaSeleccionada: vi.fn(),
    handleEnviarComanda: vi.fn(),
    handleNuevaVentaMostrador: vi.fn(),
    handleImprimirPrecuenta: vi.fn(),
    handleDesasignarAMostrador: vi.fn(),
    handleAbrirMesa: vi.fn(),
    handleAgregarProducto: vi.fn(),
    handlePickPrincipioTag: vi.fn(),
    handlePickMenuDiaProduct: vi.fn(),
    handleAnularItem: vi.fn(),
    handleCambiarCantidadItem: vi.fn(),
    handleCambiarTicketDireccion: vi.fn(),
    executePosAction: vi.fn().mockResolvedValue({}),
    fetchPosState: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };

  const latestContextRef = { current: ctx };
  const onKeyDown = createPosKeyDownHandler(latestContextRef, cursorRef, setters);
  return { onKeyDown, latestContextRef, cursorRef, setters };
}

describe('usePosKeyboardNavigation', () => {
  beforeEach(() => {
    clearAllNavLayersForTest();
  });

  it('prevents stale closures: mutating ordenActiva and itemsActivos without re-mounting operates on latest item/order for +, -, Delete, F6, F10 and F12', () => {
    const { onKeyDown, latestContextRef } = createHarness();

    // Mutar ordenActiva, itemsActivos y selectedItemId SIN volver a crear onKeyDown
    const freshItem = makeItem('it-99', 'Baby Beef');
    const freshOrder = makeOrder('ord-99', [freshItem]);
    latestContextRef.current = {
      ...latestContextRef.current,
      ordenActiva: freshOrder,
      itemsActivos: [freshItem],
      selectedItemId: 'it-99',
    };

    onKeyDown(makeKeyEvent('+'));
    expect(latestContextRef.current.handleCambiarCantidadItem).toHaveBeenCalledWith(freshItem, 1);

    onKeyDown(makeKeyEvent('-'));
    expect(latestContextRef.current.handleCambiarCantidadItem).toHaveBeenCalledWith(freshItem, -1);

    onKeyDown(makeKeyEvent('Delete'));
    expect(latestContextRef.current.handleAnularItem).toHaveBeenCalledWith(freshItem);

    onKeyDown(makeKeyEvent('F6'));
    expect(latestContextRef.current.handleEnviarComanda).toHaveBeenCalledWith(false);

    onKeyDown(makeKeyEvent('F10'));
    expect(latestContextRef.current.setShowManualDrawerModal).toHaveBeenCalledWith(true);

    onKeyDown(makeKeyEvent('F12'));
    expect(latestContextRef.current.abrirModalCobro).toHaveBeenCalledTimes(1);
  });

  it('isolates underlying ticket when registerNavLayer or [data-pos-modal="true"] is active', () => {
    const { onKeyDown, latestContextRef } = createHarness();

    // 1. Capa LIFO activa
    registerNavLayer('modal-cobro', 10);
    onKeyDown(makeKeyEvent('F1'));
    onKeyDown(makeKeyEvent('F12'));
    onKeyDown(makeKeyEvent('ArrowDown'));
    onKeyDown(makeKeyEvent('Delete'));

    expect(latestContextRef.current.setActiveTab).not.toHaveBeenCalled();
    expect(latestContextRef.current.abrirModalCobro).not.toHaveBeenCalled();
    expect(latestContextRef.current.setSelectedItemId).not.toHaveBeenCalled();
    expect(latestContextRef.current.handleAnularItem).not.toHaveBeenCalled();

    unregisterNavLayer('modal-cobro');

    // 2. Modal inline marcado con [data-pos-modal="true"]
    const originalDoc = globalThis.document;
    globalThis.document = {
      querySelector: vi.fn((sel: string) => (sel === '[data-pos-modal="true"]' ? {} : null)),
    } as unknown as Document;
    try {
      onKeyDown(makeKeyEvent('F6'));
      onKeyDown(makeKeyEvent('ArrowUp'));
      onKeyDown(makeKeyEvent('Delete'));
      expect(latestContextRef.current.handleEnviarComanda).not.toHaveBeenCalled();
      expect(latestContextRef.current.handleAnularItem).not.toHaveBeenCalled();
    } finally {
      globalThis.document = originalDoc;
    }
  });

  it('enforces Comandero keyboard restrictions: blocks F3, Shift+F4, Alt+Z, F5, F12 while allowing F1, F2 and F4 waiter standby', () => {
    const waiter: OperarioPos = {
      id: 'op-1',
      username: 'mesero1',
      nombre_cajero: 'Mesero 1',
      cargo_area: 'MESERO',
    };
    const { onKeyDown, latestContextRef } = createHarness({
      isComanderoMode: true,
      activeWaiter: waiter,
    });

    onKeyDown(makeKeyEvent('F3'));
    onKeyDown(makeKeyEvent('F4', { shiftKey: true }));
    onKeyDown(makeKeyEvent('z', { altKey: true }));
    onKeyDown(makeKeyEvent('F5'));
    onKeyDown(makeKeyEvent('F12'));

    expect(latestContextRef.current.setActiveTab).not.toHaveBeenCalled();
    expect(latestContextRef.current.abrirModalCobro).not.toHaveBeenCalled();

    onKeyDown(makeKeyEvent('F1'));
    expect(latestContextRef.current.setActiveTab).toHaveBeenCalledWith('VENTAS');

    onKeyDown(makeKeyEvent('F2'));
    expect(latestContextRef.current.setActiveTab).toHaveBeenCalledWith('MESAS');

    onKeyDown(makeKeyEvent('F4'));
    expect(latestContextRef.current.setActiveWaiter).toHaveBeenCalledWith(null);
    expect(latestContextRef.current.setStandbyMode).toHaveBeenCalledWith(true);
    expect(latestContextRef.current.setActiveTab).not.toHaveBeenCalledWith('INVENTARIO');
  });

  it('salta en 1 toque con ArrowDown desde GRUPOS, TODAS y MENÚ DEL DÍA al índice 0 de la grilla y regresa con ArrowUp', () => {
    const prod = {
      id: 'prod-1',
      codigo: '12',
      nombre: 'Arroz con camaron',
      categoria: 'PLATOS',
      precio_total: 25000,
      precio_neto: 23148,
    };
    const { onKeyDown, latestContextRef, cursorRef, setters } = createHarness({
      touchMode: true,
      catFiltro: 'GRUPOS',
      categoriasProductos: ['TODAS', 'MENÚ DEL DÍA', 'GRUPOS'],
      isGroupComposerStepMode: false,
      groupGridLength: 2,
      productosFiltrados: [prod],
      menuDiaFlatItems: [prod],
    });

    cursorRef.current.navZone = 'CATEGORIES';
    cursorRef.current.focusedProductIndex = 0;

    // 1. GRUPOS -> ArrowDown -> PRODUCTS[0] en 1 toque
    onKeyDown(makeKeyEvent('ArrowDown'));
    expect(cursorRef.current.navZone).toBe('PRODUCTS');
    expect(setters.setFocusedProductIndex).toHaveBeenCalledWith(0);

    // ArrowUp desde fila 0 -> CATEGORIES en 1 toque
    onKeyDown(makeKeyEvent('ArrowUp'));
    expect(cursorRef.current.navZone).toBe('CATEGORIES');

    // 2. MENÚ DEL DÍA -> ArrowDown -> PRODUCTS[0] en 1 toque (sin parada en MENU_STEPS)
    latestContextRef.current = { ...latestContextRef.current, catFiltro: 'MENÚ DEL DÍA' };
    setters.setNavZone('CATEGORIES');
    onKeyDown(makeKeyEvent('ArrowDown'));
    expect(cursorRef.current.navZone).toBe('PRODUCTS');
    expect(setters.setFocusedProductIndex).toHaveBeenCalledWith(0);

    onKeyDown(makeKeyEvent('ArrowUp'));
    expect(cursorRef.current.navZone).toBe('CATEGORIES');

    // 3. TODAS -> ArrowDown -> PRODUCTS[0] en 1 toque
    latestContextRef.current = { ...latestContextRef.current, catFiltro: 'TODAS' };
    setters.setNavZone('CATEGORIES');
    onKeyDown(makeKeyEvent('ArrowDown'));
    expect(cursorRef.current.navZone).toBe('PRODUCTS');
    expect(setters.setFocusedProductIndex).toHaveBeenCalledWith(0);
  });
});

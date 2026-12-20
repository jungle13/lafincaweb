import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  applyComposerBatchEnqueue,
  applyComposerOptionPick,
  createInitialGroupComposerState,
  deserializeGroupInstanceFromItem,
  type GroupComposerState,
} from '@/lib/posGroupComposerEngine';
import { generatePosUuid } from '@/lib/posOptimisticEngine';
import {
  usePosOrderMutations,
  type LastPaymentMemory,
  type UsePosOrderMutationsParams,
} from '@/hooks/pos/usePosOrderMutations';
import type {
  PosMesa,
  PosOrden,
  PosOrdenItem,
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  ProductoVenta,
} from '@/components/pos/types';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeUuidRegex(): RegExp {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
}

/**
 * Espejo exacto de la lógica del useEffect([ordenActiva?.id]) en PosAppShell.tsx
 * para verificar todas las transiciones con composerStateRef y latestOrdenesRef.
 */
function shouldPreserveComposerOnOrderChange(params: {
  prevId: string | null;
  nextId: string | null;
  composerState: GroupComposerState;
  activatedItems: PosOrdenItem[];
  optimisticOrderIdMap: Record<string, string>;
}): boolean {
  const { prevId, nextId, composerState, activatedItems, optimisticOrderIdMap } = params;
  if (prevId === nextId) return true;
  const isOptimisticResolution =
    Boolean(prevId && nextId) && optimisticOrderIdMap[prevId!] === nextId;
  if (isOptimisticResolution) {
    return true;
  }
  if (prevId === null && nextId !== null) {
    const activeInstId = composerState.activeGroupInstanceId;
    const queueInstIds = composerState.queueInstanceIds;
    if (activeInstId || queueInstIds.length > 0) {
      const queueSet = new Set(queueInstIds);
      const matchesPendingGroupItem = activatedItems.some((it) => {
        if (it.estado_comanda !== 'PENDIENTE') return false;
        const parsed = deserializeGroupInstanceFromItem(it);
        const instId = parsed?.meta.group_instance_id;
        return Boolean(instId && (instId === activeInstId || queueSet.has(instId)));
      });
      if (matchesPendingGroupItem) {
        return true;
      }
    }
  }
  return false;
}

function makeMenuDiaParentProduct(): {
  parent: ProductoVenta;
  grupoProteina: PosProductoGrupo;
  grupoPrincipio: PosProductoGrupo;
  optProteina: PosProductoGrupoOpcion;
  optPrincipio: PosProductoGrupoOpcion;
} {
  const optProteina: PosProductoGrupoOpcion = {
    id: 'opt-prot-pechuga',
    grupo_id: 'grp-proteina',
    nombre: 'Pechuga Asada',
    precio_adicional: 0,
    disponible: true,
    orden: 1,
    producto_ref_id: 'prod-prot-pechuga',
  };
  const optPrincipio: PosProductoGrupoOpcion = {
    id: 'opt-prin-frijol',
    grupo_id: 'grp-principio',
    nombre: 'Frijol',
    precio_adicional: 0,
    disponible: true,
    orden: 1,
    producto_ref_id: 'prod-prin-frijol',
  };
  const grupoProteina: PosProductoGrupo = {
    id: 'grp-proteina',
    producto_id: 'prod-menu-dia',
    nombre: 'Proteína',
    orden: 1,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    es_paso_precio_principal: true,
    opciones: [optProteina],
  };
  const grupoPrincipio: PosProductoGrupo = {
    id: 'grp-principio',
    producto_id: 'prod-menu-dia',
    nombre: 'Principio',
    orden: 2,
    obligatorio: true,
    min_selecciones: 1,
    max_selecciones: 1,
    opciones: [optPrincipio],
  };
  const parent: ProductoVenta = {
    id: 'prod-menu-dia',
    codigo: 'MENU-01',
    nombre: 'Menú del Día',
    categoria: 'MENÚ DEL DÍA',
    precio_total: 18000,
    precio_neto: 16667,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
    es_compuesto: true,
    grupos_compuesto: [grupoProteina, grupoPrincipio],
  };
  return { parent, grupoProteina, grupoPrincipio, optProteina, optPrincipio };
}

function makeThreeLevelGroupProduct(): ProductoVenta {
  return {
    id: 'prod-bandeja-grp',
    codigo: 'BND-01',
    nombre: 'Bandeja Especial',
    categoria: 'GRUPOS',
    precio_total: 25000,
    precio_neto: 23148,
    tarifa_impoconsumo: 8,
    requiere_comanda: true,
    es_compuesto: true,
    grupos_compuesto: [
      {
        id: 'grp-3l-1',
        producto_id: 'prod-bandeja-grp',
        nombre: 'Corte',
        orden: 1,
        obligatorio: true,
        min_selecciones: 1,
        max_selecciones: 1,
        opciones: [
          {
            id: 'opt-corte-1',
            grupo_id: 'grp-3l-1',
            nombre: 'Sobrebarriga',
            precio_adicional: 0,
            disponible: true,
            orden: 1,
          },
        ],
      },
      {
        id: 'grp-3l-2',
        producto_id: 'prod-bandeja-grp',
        nombre: 'Acompañamiento',
        orden: 2,
        obligatorio: true,
        min_selecciones: 1,
        max_selecciones: 1,
        opciones: [
          {
            id: 'opt-acomp-1',
            grupo_id: 'grp-3l-2',
            nombre: 'Papa Salada',
            precio_adicional: 0,
            disponible: true,
            orden: 1,
          },
        ],
      },
    ],
  };
}

function createMutationsHarness(initial?: {
  ordenes?: PosOrden[];
  mesas?: PosMesa[];
  productos?: ProductoVenta[];
  ordenActivaId?: string | null;
  executePosAction?: UsePosOrderMutationsParams['executePosAction'];
}) {
  let ordenes: PosOrden[] = initial?.ordenes ?? [];
  let mesas: PosMesa[] = initial?.mesas ?? [];
  let ordenActivaId: string | null =
    initial?.ordenActivaId !== undefined ? initial.ordenActivaId : null;
  let selectedItemId: string | null = null;
  let busyAction = false;
  let lastPayment: LastPaymentMemory = { total: 0, pagoCon: 0, cambio: 0, consecutivo: '' };

  const inFlightPosMutationsRef = { current: 0 };
  const inFlightOrderIdsRef = { current: new Set<string>() };
  const activeOrdenIdSyncRef = { current: ordenActivaId };
  const optimisticOrderIdMapRef = { current: {} as Record<string, string> };
  const optimisticItemIdMapRef = { current: {} as Record<string, string> };

  const executePosAction =
    initial?.executePosAction ??
    vi.fn(async (_action: string, payload: Record<string, unknown>) => {
      const ordId = String(payload.orden_id || generatePosUuid());
      return {
        ok: true,
        orden: { id: ordId, consecutivo: 'POS-TEST-001' },
        items: Array.isArray(payload.items) ? payload.items : [],
      };
    });

  const productos = initial?.productos ?? [];
  const prodTarifaMap = new Map<string, number>(
    productos.map((p) => [p.id, p.tarifa_impoconsumo === 0 ? 0 : 8])
  );

  let latestHook!: ReturnType<typeof usePosOrderMutations>;

  function render() {
    const ordenActiva =
      ordenes.find((o) => o.id === ordenActivaId && (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')) ??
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
        focusCapture: vi.fn(),
        notify: vi.fn(),
        executePosAction,
        fetchPosState: vi.fn().mockResolvedValue(undefined),
        scheduleDebouncedLiveSync: vi.fn(),
        safePrintTicket: vi.fn().mockResolvedValue(undefined),
        inFlightPosMutationsRef,
        inFlightOrderIdsRef,
        activeOrdenIdSyncRef,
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
    get ordenActivaId() {
      return ordenActivaId;
    },
    get itemsActivos() {
      const active = ordenes.find((o) => o.id === ordenActivaId);
      return (active?.items || []).filter((i) => i.estado_comanda !== 'ANULADO');
    },
    optimisticOrderIdMapRef,
    executePosAction,
  };
}

describe('WP-F3-02 — Auto-creación UUID v4 en Menú del Día, Grupos 3 niveles e ítems planos', () => {
  it('1. Sin ticket abierto -> Menú del Día -> Proteína + Enter auto-crea 1 ticket UUID v4, preserva composerState, avanza a Principio y completa el mismo menú sin duplicar', async () => {
    const { parent, grupoProteina, grupoPrincipio, optProteina, optPrincipio } = makeMenuDiaParentProduct();
    const catalogById = new Map<string, ProductoVenta>([[parent.id, parent]]);
    const h = createMutationsHarness({ productos: [parent] });

    // Paso 1: Elegir Proteína sin ticket abierto
    const initialComposer: GroupComposerState = {
      ...createInitialGroupComposerState('MENU_DEL_DIA'),
      activeGroupProductId: parent.id,
      activeCategoryId: grupoProteina.id,
    };
    const pickProt = applyComposerOptionPick({
      state: initialComposer,
      parent,
      grupo: grupoProteina,
      opcion: optProteina,
      items: [],
      catalogById,
      generateInstanceId: generatePosUuid,
    });
    expect(pickProt.rejectedReason).toBeUndefined();
    expect(pickProt.mutation.type).toBe('INSERT_ITEMS');
    expect(pickProt.nextState.activeGroupInstanceId).toBeTruthy();
    expect(pickProt.nextState.activeCategoryId).toBe(grupoPrincipio.id);

    if (pickProt.mutation.type === 'INSERT_ITEMS') {
      h.hook.handleInsertarItemsGrupo(pickProt.mutation.items, { consolidateIfComplete: false });
    }
    await h.hook.orderMutationChainRef.current;

    expect(h.ordenes).toHaveLength(1);
    const createdOrdId = h.ordenActivaId!;
    expect(createdOrdId).toMatch(makeUuidRegex());
    expect(createdOrdId.startsWith('opt-ord-')).toBe(false);
    expect(h.itemsActivos).toHaveLength(1);

    // Transición null -> newUuid NO debe resetear composerState
    const preserved = shouldPreserveComposerOnOrderChange({
      prevId: null,
      nextId: createdOrdId,
      composerState: pickProt.nextState,
      activatedItems: h.itemsActivos,
      optimisticOrderIdMap: h.optimisticOrderIdMapRef.current,
    });
    expect(preserved).toBe(true);

    // Paso 2: Elegir Principio en el mismo composerState preservado -> UPDATE_ITEM, sin segundo menú
    const pickPrin = applyComposerOptionPick({
      state: pickProt.nextState,
      parent,
      grupo: grupoPrincipio,
      opcion: optPrincipio,
      items: h.itemsActivos,
      catalogById,
      generateInstanceId: generatePosUuid,
    });
    expect(pickPrin.rejectedReason).toBeUndefined();
    expect(pickPrin.mutation.type).toBe('UPDATE_ITEM');
    expect(h.ordenes).toHaveLength(1);
    expect(h.itemsActivos).toHaveLength(1);
  });

  it('2. Sin ticket abierto -> Grupos de 3 niveles (1x y CODx3) conserva activeGroupInstanceId y queueInstanceIds al activarse el ticket UUID v4', async () => {
    const parent = makeThreeLevelGroupProduct();
    const catalogById = new Map<string, ProductoVenta>([[parent.id, parent]]);

    for (const qty of [1, 3] as const) {
      const h = createMutationsHarness({ productos: [parent] });
      const batch = applyComposerBatchEnqueue({
        state: {
          ...createInitialGroupComposerState('GRUPOS'),
          activeGroupProductId: parent.id,
        },
        parent,
        qty,
        catalogById,
        generateInstanceId: generatePosUuid,
      });

      expect(batch.mutation.type).toBe('INSERT_ITEMS');
      expect(batch.nextState.queueInstanceIds).toHaveLength(qty);
      expect(batch.nextState.activeGroupInstanceId).toBe(batch.nextState.queueInstanceIds[0]);

      if (batch.mutation.type === 'INSERT_ITEMS') {
        h.hook.handleInsertarItemsGrupo(batch.mutation.items, { consolidateIfComplete: false });
      }
      await h.hook.orderMutationChainRef.current;

      expect(h.ordenes).toHaveLength(1);
      expect(h.ordenActivaId!).toMatch(makeUuidRegex());
      expect(h.itemsActivos).toHaveLength(qty);

      const preserved = shouldPreserveComposerOnOrderChange({
        prevId: null,
        nextId: h.ordenActivaId,
        composerState: batch.nextState,
        activatedItems: h.itemsActivos,
        optimisticOrderIdMap: h.optimisticOrderIdMapRef.current,
      });
      expect(preserved).toBe(true);
    }
  });

  it('3. Sin ticket abierto -> ítem plano auto-crea ticket UUID v4 y consolida cantidad al volver a agregarlo en el mismo ticket', async () => {
    const limonada: ProductoVenta = {
      id: 'prod-limonada',
      codigo: 'BEB-01',
      nombre: 'Limonada Natural',
      categoria: 'BEBIDAS',
      precio_total: 7000,
      precio_neto: 6481,
      tarifa_impoconsumo: 8,
      requiere_comanda: false,
    };

    const h = createMutationsHarness({ productos: [limonada] });

    await h.hook.handleAgregarProducto(limonada, 1);
    await h.hook.orderMutationChainRef.current;

    expect(h.ordenes).toHaveLength(1);
    const firstOrderId = h.ordenActivaId!;
    expect(firstOrderId).toMatch(makeUuidRegex());
    expect(h.itemsActivos).toHaveLength(1);
    expect(h.itemsActivos[0].cantidad).toBe(1);

    // Al volver a agregar el mismo ítem plano, consolida cantidad en el mismo ticket sin duplicar órdenes
    await h.hook.handleAgregarProducto(limonada, 1);
    await h.hook.orderMutationChainRef.current;

    expect(h.ordenes).toHaveLength(1);
    expect(h.ordenActivaId).toBe(firstOrderId);
    expect(h.itemsActivos).toHaveLength(1);
    expect(h.itemsActivos[0].cantidad).toBe(2);
    expect(h.executePosAction).toHaveBeenNthCalledWith(
      1,
      'ABRIR_O_AGREGAR_ORDEN',
      expect.objectContaining({ orden_id: firstOrderId })
    );
    expect(h.executePosAction).toHaveBeenNthCalledWith(
      2,
      'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      expect.objectContaining({ orden_id: firstOrderId, cantidad: 2 })
    );
  });

  it('4. Creación directa vacía (Shift+Enter / + Nuevo Ticket) y cambio entre 2 tickets existentes resetean limpiamente composerState', async () => {
    const h = createMutationsHarness();
    const activeComposer: GroupComposerState = {
      ...createInitialGroupComposerState('MENU_DEL_DIA'),
      activeGroupProductId: 'prod-menu-dia',
      activeGroupInstanceId: 'inst-1',
      queueInstanceIds: ['inst-1'],
    };

    h.hook.handleNuevaVentaMostrador();
    await h.hook.orderMutationChainRef.current;

    const emptyTicketId = h.ordenActivaId!;
    expect(emptyTicketId).toMatch(makeUuidRegex());
    expect(h.itemsActivos).toHaveLength(0);

    // Ticket creado vacío -> debe resetear composerState
    expect(
      shouldPreserveComposerOnOrderChange({
        prevId: null,
        nextId: emptyTicketId,
        composerState: activeComposer,
        activatedItems: [],
        optimisticOrderIdMap: {},
      })
    ).toBe(false);

    // Cambio entre 2 tickets existentes -> debe resetear composerState
    expect(
      shouldPreserveComposerOnOrderChange({
        prevId: emptyTicketId,
        nextId: generatePosUuid(),
        composerState: activeComposer,
        activatedItems: [],
        optimisticOrderIdMap: {},
      })
    ).toBe(false);
  });

  it('5. Contratos estáticos: cero remanentes opt-ord- y cero imports next/* en archivos de WP-F3-02', () => {
    const files = [
      'components/pos/PosAppShell.tsx',
      'hooks/pos/useMenuDelDiaFlow.ts',
      'hooks/pos/usePosOrderMutations.ts',
    ];
    for (const rel of files) {
      const content = readRepoFile(rel);
      expect(content.includes('opt-ord-')).toBe(false);
      expect(/from\s+['"]next\//.test(content)).toBe(false);
    }

    const shellContent = readRepoFile('components/pos/PosAppShell.tsx');
    expect(shellContent).toContain('composerStateRef.current');
  });
});

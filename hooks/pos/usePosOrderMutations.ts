import { useCallback, useEffect, useMemo, useRef } from 'react';
import type React from 'react';
import {
  appendOptimisticItemToOrder,
  appendOrConsolidateOptimisticItem,
  cancelOptimisticUncommandedOrder,
  consolidateUpdatedGroupItemInOrder,
  createOptimisticOrderBase,
  generatePosUuid,
  markOptimisticOrderCommanded,
  markOptimisticOrderPrecuenta,
  mergeOptimisticOrders,
  moveOrChangeOptimisticOrderChannel,
  recalculateOrderTotals,
  registerDeletedItemTombstone,
  removeOptimisticPendingItem,
  rollbackDeletedItemTombstone,
  updateOptimisticGroupItemInOrder,
  updateOptimisticItemQtyOrPrice,
  type DeletedItemTombstone,
} from '@/lib/posOptimisticEngine';
import type { PendingOrderIntentStore } from '@/lib/posOptimisticReconciler';
import type { PosOrderMutationQueue } from '@/lib/posOrderMutationQueue';
import {
  deserializeGroupInstanceFromItem,
  type ComposerGeneratedItemPayload,
  type PromotedGroupItemUpdate,
} from '@/lib/posGroupComposerEngine';
import { isTicketOwnedByWaiterStrict } from '@/lib/posTicketVisibility';
import { evaluateCheckoutLock } from '@/lib/posMultiTerminal';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { formatOrdenMesasLabel, getOrdenMesaNumeros } from '@/lib/posContiguousTables';
import { enqueueThermalPrintJob, openCashDrawer, type ThermalTicketData } from '@/lib/posHardwareBridge';
import { loadElianaPosConfig } from '@/lib/posConfig';
import {
  shouldTriggerPrincipioModal,
  formatMenuDiaNote,
  type AppendMenuDiaNotePayload,
  type ApplyMenuDiaSurchargePayload,
} from '@/hooks/pos/useMenuDelDiaFlow';
import {
  doesItemRequireKitchenComanda,
  extractMenuDiaMeta,
  isUuidString,
} from '@/lib/menuDelDiaClassifier';
import {
  buildAtomicGroupConsolidationPayload,
  buildKitchenComandaThermalTicket,
  buildPrecuentaThermalTicket,
  filterOrderKitchenItems,
} from '@/lib/posSharedOrderCore';
import {
  applyLocalSplitToParentAndCreateChild,
  buildSplitChildObservaciones,
  stripSplitParentTag,
  type SplitItemSelection,
} from '@/lib/posSplitBillingEngine';
import type { ConfirmarCobroSubcuentaPayload } from '@/components/pos/PosCheckoutModal';
import type {
  ComponenteCompuestoElegido,
  PosCategoria,
  PosMesa,
  PosOrden,
  PosOrdenItem,
  PosOrdenPago,
  PosTab,
  ProductoVenta,
} from '@/components/pos/types';

export interface LastPaymentMemory {
  total: number;
  pagoCon: number;
  cambio: number;
  consecutivo: string;
  ticketData?: ThermalTicketData;
}

export interface ConfirmarCobroPayload {
  metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' | 'CONSUMO_INTERNO';
  propina: number;
  descuento: number;
  pago_efectivo: number;
  pago_datafono: number;
  pago_transferencia: number;
  pago_credito: number;
  efectivo_recibido: number;
  comision_tarjeta: number;
  cliente_id?: string | null;
  cliente_nombre: string;
  cliente_telefono: string;
  area_consumo: string;
  pagos_detalle: PosOrdenPago[];
  mantener_mesa_ocupada?: boolean;
  motivo_ocupacion_post_pago?: string;
}

export type PosNavZone = 'SEARCH' | 'CATEGORIES' | 'PRODUCTS' | 'TICKET' | 'MENU_STEPS';

export interface UsePosOrderMutationsParams {
  ordenes: PosOrden[];
  setOrdenes: React.Dispatch<React.SetStateAction<PosOrden[]>>;
  mesas: PosMesa[];
  setMesas: React.Dispatch<React.SetStateAction<PosMesa[]>>;
  productos: ProductoVenta[];
  categorias: PosCategoria[];
  prodTarifaMap: Map<string, number>;
  ordenActiva: PosOrden | null;
  itemsActivos: PosOrdenItem[];
  setOrdenActivaId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedItemId: string | null;
  setSelectedItemId: React.Dispatch<React.SetStateAction<string | null>>;
  cajaId?: string | null;
  cajaNombre: string;
  cajeroNombre: string;
  sesionCajaId?: string | null;
  onSessionOrderCreated?: (orderId: string) => void;
  isComanderoMode: boolean;
  isForeignComanderoOrder: boolean;
  canMutateActiveTicket?: boolean;
  onSelectForeignPreviewOrder?: (orderId: string | null) => void;
  activeWaiter?: { id?: string | null; username?: string | null; nombre_cajero?: string | null } | null;
  busyAction: boolean;
  setBusyAction: React.Dispatch<React.SetStateAction<boolean>>;
  setMandatoryWaitLabel: React.Dispatch<React.SetStateAction<string | null>>;
  setActiveTab: React.Dispatch<React.SetStateAction<PosTab>>;
  setCaptureInput: React.Dispatch<React.SetStateAction<string>>;
  focusCapture: () => void;
  notify: (type: 'ok' | 'err', text: string) => void;
  executePosAction: (action: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  fetchPosState: (scope?: 'live' | 'full') => Promise<void>;
  scheduleDebouncedLiveSync: () => void;
  safePrintTicket: (
    ticketData: ThermalTicketData,
    target?: 'CAJA' | 'COCINA' | 'PRECUENTA',
    opts?: { allowDuplicate?: boolean }
  ) => Promise<void | { ok: boolean; error?: string }>;
  openCheckoutCashDrawer?: () => Promise<void>;
  inFlightPosMutationsRef: React.MutableRefObject<number>;
  inFlightOrderIdsRef: React.MutableRefObject<Set<string>>;
  intentStoreRef?: React.MutableRefObject<PendingOrderIntentStore | null>;
  mutationQueueRef?: React.MutableRefObject<PosOrderMutationQueue | null>;
  deletedItemTombstonesRef?: React.MutableRefObject<Map<string, DeletedItemTombstone>>;
  lastOrderMutationAtRef?: React.MutableRefObject<number>;
  activeOrdenIdSyncRef: React.MutableRefObject<string | null>;
  optimisticOrderIdMapRef: React.MutableRefObject<Record<string, string>>;
  optimisticItemIdMapRef: React.MutableRefObject<Record<string, string>>;
  setLastPayment: React.Dispatch<React.SetStateAction<LastPaymentMemory>>;
  lastPaymentStorageKey?: string;
  showCobroModal: boolean;
  setShowCobroModal: React.Dispatch<React.SetStateAction<boolean>>;
  setManualStateMesaTarget: React.Dispatch<React.SetStateAction<PosMesa | null>>;
  setCompoundWizardProd: React.Dispatch<React.SetStateAction<ProductoVenta | null>>;
  setShowVariosModal: React.Dispatch<React.SetStateAction<boolean>>;
  variosNombre: string;
  variosCantidad: number;
  variosPrecio: number;
  setShowMayoreoModal: React.Dispatch<React.SetStateAction<boolean>>;
  mayoreoCantidad: number;
  setMayoreoCantidad: React.Dispatch<React.SetStateAction<number>>;
  mayoreoPrecio: number;
  setMayoreoPrecio: React.Dispatch<React.SetStateAction<number>>;
  mayoreoNotas: string;
  setMayoreoNotas: React.Dispatch<React.SetStateAction<string>>;
  cancelCommandedTarget: PosOrdenItem | null;
  setCancelCommandedTarget: React.Dispatch<React.SetStateAction<PosOrdenItem | null>>;
  setCancelCommandedError: React.Dispatch<React.SetStateAction<string | null>>;
  setShowCancelarTicketModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowReenviarComandaModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowAsignarMesaModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowAsignarClienteModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowTableTransferModal: React.Dispatch<React.SetStateAction<boolean>>;
  domNombre: string;
  setDomNombre: React.Dispatch<React.SetStateAction<string>>;
  domTelefono: string;
  setDomTelefono: React.Dispatch<React.SetStateAction<string>>;
  domDireccion: string;
  setDomDireccion: React.Dispatch<React.SetStateAction<string>>;
  domCostoEnvio: number;
  setDomCostoEnvio: React.Dispatch<React.SetStateAction<number>>;
  domRepartidor: string;
  setDomRepartidor: React.Dispatch<React.SetStateAction<string>>;
  domModoConversion: boolean;
  setDomModoConversion: React.Dispatch<React.SetStateAction<boolean>>;
  domModoEdicion: boolean;
  setDomModoEdicion: React.Dispatch<React.SetStateAction<boolean>>;
  setShowDomicilioModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowDomicilioChargeModeModal?: React.Dispatch<React.SetStateAction<boolean>>;
  onSetNavZone?: (zone: PosNavZone) => void;
  onOpenPrincipioModal?: (target: { itemId: string; ordenId: string; productName: string }) => void;
  onOpenCompoundGroup?: (prod: ProductoVenta) => void;
  onSetReenviarComandaFocusBtn?: (btn: 'CONFIRM' | 'CANCEL') => void;
  onSetFocusedAsignarMesaIdx?: (idx: number) => void;
  onCreditOrderInvoiced?: (entry: {
    orden_id: string;
    orden_consecutivo: string;
    cliente_id?: string | null;
    cliente_nombre: string;
    cliente_telefono: string;
    monto_credito: number;
    fecha?: string;
    caja_nombre: string;
    cajero_nombre: string;
    is_offline_or_lan?: boolean;
  }) => void;
}

export function getOrdenTabLabel(orden: PosOrden): string {
  if (orden.canal_venta === 'SALON_MESA' && (orden.mesa_numero || (orden.mesas_unidas?.length || 0) > 0)) {
    return formatOrdenMesasLabel(orden);
  }
  if (orden.canal_venta === 'DOMICILIO') {
    return `Dom. ${orden.cliente_nombre?.split(' ')[0] || orden.consecutivo}`;
  }
  return `Mostrador ${orden.consecutivo.split('-').pop() || ''}`;
}

export function usePosOrderMutations(params: UsePosOrderMutationsParams) {
  const {
    ordenes,
    setOrdenes,
    mesas,
    setMesas,
    productos,
    categorias,
    prodTarifaMap,
    ordenActiva,
    itemsActivos,
    setOrdenActivaId,
    selectedItemId,
    setSelectedItemId,
    cajaId,
    cajaNombre,
    cajeroNombre,
    sesionCajaId,
    onSessionOrderCreated,
    isComanderoMode,
    isForeignComanderoOrder,
    canMutateActiveTicket,
    onSelectForeignPreviewOrder,
    activeWaiter,
    busyAction,
    setBusyAction,
    setMandatoryWaitLabel,
    setActiveTab,
    setCaptureInput,
    focusCapture,
    notify,
    executePosAction,
    fetchPosState,
    scheduleDebouncedLiveSync,
    safePrintTicket,
    openCheckoutCashDrawer,
    inFlightPosMutationsRef,
    inFlightOrderIdsRef,
    intentStoreRef,
    mutationQueueRef,
    deletedItemTombstonesRef,
    lastOrderMutationAtRef,
    activeOrdenIdSyncRef,
    optimisticOrderIdMapRef,
    optimisticItemIdMapRef,
    setLastPayment,
    lastPaymentStorageKey = 'eliana_pos_last_payment_v1',
    showCobroModal,
    setShowCobroModal,
    setManualStateMesaTarget,
    setCompoundWizardProd,
    setShowVariosModal,
    variosNombre,
    variosCantidad,
    variosPrecio,
    setShowMayoreoModal,
    mayoreoCantidad,
    setMayoreoCantidad,
    mayoreoPrecio,
    setMayoreoPrecio,
    mayoreoNotas,
    setMayoreoNotas,
    cancelCommandedTarget,
    setCancelCommandedTarget,
    setCancelCommandedError,
    setShowCancelarTicketModal,
    setShowReenviarComandaModal,
    setShowAsignarMesaModal,
    setShowAsignarClienteModal,
    setShowTableTransferModal,
    domNombre,
    setDomNombre,
    domTelefono,
    setDomTelefono,
    domDireccion,
    setDomDireccion,
    domCostoEnvio,
    setDomCostoEnvio,
    domRepartidor,
    setDomRepartidor,
    domModoConversion,
    setDomModoConversion,
    domModoEdicion,
    setDomModoEdicion,
    setShowDomicilioModal,
    setShowDomicilioChargeModeModal,
    onSetNavZone,
    onOpenPrincipioModal,
    onOpenCompoundGroup,
    onSetReenviarComandaFocusBtn,
    onSetFocusedAsignarMesaIdx,
    onCreditOrderInvoiced,
  } = params;

  const orderMutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const creatingTicketLockRef = useRef(false);
  const latestOrdenesRef = useRef(ordenes);
  latestOrdenesRef.current = ordenes;

  const isDefinitive4xxError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const c = err as {
      status?: unknown;
      name?: unknown;
      code?: unknown;
      isOffline?: unknown;
      isNetworkError?: unknown;
    };
    if (c.name === 'AbortError' || c.isOffline === true || c.isNetworkError === true) return false;
    const code = typeof c.code === 'string' ? c.code.toUpperCase() : '';
    if (code === 'NETWORK_ERROR' || code === 'TIMEOUT' || code === 'OFFLINE' || code === 'ABORT_ERR') {
      return false;
    }
    const status = typeof c.status === 'number' ? c.status : NaN;
    return Number.isFinite(status) && status >= 400 && status < 500;
  };

  const enqueueOrderMutation = useCallback(
    (
      orderKey: string | null,
      task: () => Promise<void>,
      opts?: {
        tableLocks?: number[];
        coalesceKey?: string;
        actionName?: string;
        onDefinitive4xxRollback?: (err: Error & { status?: number }) => void;
      }
    ): Promise<void> => {
      const effectiveKey = orderKey && orderKey.trim() ? orderKey.trim() : '__global__';
      if (lastOrderMutationAtRef) {
        lastOrderMutationAtRef.current = Date.now();
      }
      inFlightPosMutationsRef.current += 1;
      if (orderKey) {
        inFlightOrderIdsRef.current.add(orderKey);
      }
      const intentStore = intentStoreRef?.current ?? null;
      const mutationQueue = mutationQueueRef?.current ?? null;
      const mutHandle = intentStore ? intentStore.beginOrderMutation(effectiveKey) : null;

      if (mutationQueue) {
        return mutationQueue.enqueue<void>({
          orderKey: effectiveKey,
          tableLocks: opts?.tableLocks,
          coalesceKey: opts?.coalesceKey,
          actionName: opts?.actionName || 'POS_MUTATION',
          onDefinitive4xxRollback: opts?.onDefinitive4xxRollback,
          execute: async () => {
            let failed4xx = false;
            try {
              await task();
            } catch (err) {
              failed4xx = isDefinitive4xxError(err);
              throw err;
            } finally {
              if (mutHandle && intentStore) {
                intentStore.endOrderMutation(effectiveKey, mutHandle.token, {
                  settleMs: 6000,
                  failed4xx,
                });
              }
              if (orderKey) {
                inFlightOrderIdsRef.current.delete(orderKey);
              }
              inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
              if (!mutationQueue.hasInFlightMutations()) {
                scheduleDebouncedLiveSync();
              }
            }
          },
        });
      }

      const nextPromise = orderMutationChainRef.current.then(async () => {
        let failed4xx = false;
        try {
          await task();
        } catch (err) {
          failed4xx = isDefinitive4xxError(err);
          throw err;
        } finally {
          if (mutHandle && intentStore) {
            intentStore.endOrderMutation(effectiveKey, mutHandle.token, {
              settleMs: 6000,
              failed4xx,
            });
          }
          if (orderKey) {
            inFlightOrderIdsRef.current.delete(orderKey);
          }
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
      orderMutationChainRef.current = nextPromise.catch(() => {});
      return nextPromise;
    },
    [
      inFlightPosMutationsRef,
      inFlightOrderIdsRef,
      intentStoreRef,
      mutationQueueRef,
      lastOrderMutationAtRef,
      scheduleDebouncedLiveSync,
    ]
  );

  const promoteOrderId = useCallback(
    (oldId: string, resOrden: PosOrden | undefined) => {
      if (!resOrden?.id) return;
      const realId = String(resOrden.id);
      if (realId === oldId) return;
      optimisticOrderIdMapRef.current[oldId] = realId;
      intentStoreRef?.current?.registerIdAlias(oldId, realId, 'ORDER');
      if (activeOrdenIdSyncRef.current === oldId) {
        activeOrdenIdSyncRef.current = realId;
        setOrdenActivaId(realId);
      }
      setOrdenes((prev) =>
        prev.map((ord) =>
          ord.id === oldId
            ? {
                ...ord,
                id: realId,
                consecutivo: resOrden.consecutivo || ord.consecutivo,
                items: (ord.items || []).map((it) => ({ ...it, orden_id: realId })),
              }
            : ord
        )
      );
      setMesas((prev) =>
        prev.map((m) =>
          m.orden_activa_id === oldId
            ? {
                ...m,
                orden_activa_id: realId,
                orden_activa: m.orden_activa ? { ...m.orden_activa, id: realId } : m.orden_activa,
              }
            : m
        )
      );
    },
    [activeOrdenIdSyncRef, intentStoreRef, optimisticOrderIdMapRef, setMesas, setOrdenActivaId, setOrdenes]
  );

  const doesOrderItemRequireComanda = useCallback(
    (it: PosOrdenItem) => doesItemRequireKitchenComanda(it, productos, categorias),
    [productos, categorias]
  );

  const pendingKitchenItems = useMemo(
    () =>
      filterOrderKitchenItems(
        itemsActivos.filter((it) => it.estado_comanda === 'PENDIENTE'),
        productos,
        categorias
      ),
    [itemsActivos, productos, categorias]
  );

  const canMutateTicket = canMutateActiveTicket !== undefined ? canMutateActiveTicket : !isForeignComanderoOrder;

  const handleAbrirMesa = useCallback(
    (mesa: PosMesa, forceOpenNew = false) => {
      if (mesa.orden_activa_id && mesa.orden_activa) {
        const isForeignMesaOrder =
          isComanderoMode &&
          !isTicketOwnedByWaiterStrict(
            mesa.orden_activa,
            activeWaiter?.nombre_cajero
              ? {
                  id: activeWaiter.id,
                  username: activeWaiter.username,
                  nombre: activeWaiter.nombre_cajero,
                }
              : null
          );
        onSelectForeignPreviewOrder?.(isForeignMesaOrder ? mesa.orden_activa.id : null);
        activeOrdenIdSyncRef.current = mesa.orden_activa.id;
        setOrdenActivaId(mesa.orden_activa.id);
        setActiveTab('VENTAS');
        focusCapture();
        return;
      }
      onSelectForeignPreviewOrder?.(null);

      if (!forceOpenNew && mesa.estado_manual) {
        setManualStateMesaTarget(mesa);
        return;
      }

      const newUuid = generatePosUuid();
      let openedOrdenId = newUuid;
      setOrdenes((prevOrdenes) => {
        const opt = createOptimisticOrderBase({
          id: newUuid,
          cajaId: cajaId ?? null,
          cajaNombre,
          cajeroNombre,
          meseroNombre: cajeroNombre,
          canalVenta: 'SALON_MESA',
          mesaNumero: mesa.numero,
        });
        const existing = prevOrdenes.find(
          (o) =>
            (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
            (o.mesa_numero === mesa.numero ||
              (Array.isArray(o.mesas_unidas) && o.mesas_unidas.includes(mesa.numero)))
        );
        if (existing) {
          openedOrdenId = existing.id;
          return prevOrdenes;
        }
        setMesas((prevMesas) =>
          prevMesas.map((m) =>
            m.numero === mesa.numero
              ? {
                  ...m,
                  estado: 'OCUPADA' as const,
                  orden_activa_id: opt.id,
                  mesero_actual: opt.mesero_nombre || cajeroNombre,
                  estado_manual: null,
                  motivo_estado: null,
                  estado_manual_por: null,
                  estado_manual_at: null,
                  orden_activa: opt,
                }
              : m
          )
        );
        return [opt, ...prevOrdenes];
      });

      activeOrdenIdSyncRef.current = openedOrdenId;
      setOrdenActivaId(openedOrdenId);
      setActiveTab('VENTAS');
      focusCapture();

      if (openedOrdenId !== newUuid) {
        return;
      }

      const optForIntent = createOptimisticOrderBase({
        id: newUuid,
        cajaId: cajaId ?? null,
        cajaNombre,
        cajeroNombre,
        meseroNombre: cajeroNombre,
        canalVenta: 'SALON_MESA',
        mesaNumero: mesa.numero,
      });
      intentStoreRef?.current?.recordPendingCreatedOrder(optForIntent);
      onSessionOrderCreated?.(optForIntent.id);
      intentStoreRef?.current?.recordMesaPatch(mesa.numero, {
        estado: 'OCUPADA',
        orden_activa_id: newUuid,
        mesero_actual: optForIntent.mesero_nombre || cajeroNombre,
        estado_manual: null,
        motivo_estado: null,
        estado_manual_por: null,
        estado_manual_at: null,
      });

      void enqueueOrderMutation(
        newUuid,
        async () => {
          try {
            const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
              orden_id: newUuid,
              canal_venta: 'SALON_MESA',
              mesa_numero: mesa.numero,
              mesero_nombre: cajeroNombre,
              items: [],
            });
            const resOrden = res.orden as PosOrden | undefined;
            if (resOrden?.id && resOrden.id !== newUuid) {
              promoteOrderId(newUuid, resOrden);
            }
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error abriendo mesa');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: newUuid, mesaNumero: mesa.numero });
              await fetchPosState('live');
            }
          }
        },
        {
          tableLocks: [mesa.numero],
          actionName: 'ABRIR_O_AGREGAR_ORDEN',
          onDefinitive4xxRollback: () => {
            intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: newUuid, mesaNumero: mesa.numero });
          },
        }
      );
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      notify,
      optimisticOrderIdMapRef,
      setActiveTab,
      setManualStateMesaTarget,
      setMesas,
      setOrdenActivaId,
      setOrdenes,
    ]
  );

  const handleNuevaVentaMostrador = useCallback(() => {
    if (creatingTicketLockRef.current) return;
    creatingTicketLockRef.current = true;
    const newUuid = generatePosUuid();
    const sealedWaiterName =
      isComanderoMode && activeWaiter?.nombre_cajero
        ? String(activeWaiter.nombre_cajero).trim()
        : undefined;
    const sealedWaiterId =
      isComanderoMode && activeWaiter?.id ? String(activeWaiter.id).trim() : undefined;
    const baseNuevaOrd = createOptimisticOrderBase({
      id: newUuid,
      cajaId: cajaId ?? null,
      cajaNombre,
      cajeroNombre: sealedWaiterName || cajeroNombre,
      canalVenta: 'MOSTRADOR_LLEVAR',
    });
    const nuevaOrd: PosOrden = sealedWaiterName
      ? {
          ...baseNuevaOrd,
          mesero_nombre: sealedWaiterName,
          ...(sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
        }
      : baseNuevaOrd;

    activeOrdenIdSyncRef.current = newUuid;
    setOrdenes((prev) => [nuevaOrd, ...prev]);
    setOrdenActivaId(newUuid);
    setActiveTab('VENTAS');
    focusCapture();
    creatingTicketLockRef.current = false;
    intentStoreRef?.current?.recordPendingCreatedOrder(nuevaOrd);
    onSessionOrderCreated?.(nuevaOrd.id);

    void enqueueOrderMutation(
      newUuid,
      async () => {
        try {
          const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
            orden_id: newUuid,
            canal_venta: 'MOSTRADOR_LLEVAR',
            ...(sealedWaiterName ? { mesero_nombre: sealedWaiterName } : {}),
            ...(sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
            items: [],
          });
          const resOrden = res.orden as PosOrden | undefined;
          if (resOrden?.id && resOrden.id !== newUuid) {
            promoteOrderId(newUuid, resOrden);
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error creando ticket');
          if (isDefinitive4xxError(e)) {
            intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: newUuid });
            await fetchPosState('live');
          }
        }
      },
      {
        actionName: 'ABRIR_O_AGREGAR_ORDEN',
        onDefinitive4xxRollback: () => {
          intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: newUuid });
        },
      }
    );
  }, [
    activeOrdenIdSyncRef,
    cajaNombre,
    cajeroNombre,
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    notify,
    optimisticOrderIdMapRef,
    setActiveTab,
    setOrdenActivaId,
    setOrdenes,
  ]);

  const handleAgregarProducto = useCallback(
    async (
      prod: ProductoVenta,
      cantidad = 1,
      extraOpts?: {
        itemId?: string;
        notas_comanda?: string | null;
        componentes_compuesto?: ComponenteCompuestoElegido[];
        viaMenuDiaPanel?: boolean;
        consolidate?: boolean;
      }
    ) => {
      if (!canMutateTicket) {
        notify('err', `Solo consulta: esta mesa pertenece a ${ordenActiva?.mesero_nombre || 'otro mesero'}. Puedes imprimir precuenta.`);
        return;
      }
      if (
        prod.es_compuesto &&
        prod.grupos_compuesto &&
        prod.grupos_compuesto.length > 0 &&
        !extraOpts?.componentes_compuesto
      ) {
        if (onOpenCompoundGroup) {
          onOpenCompoundGroup(prod);
        } else {
          setCompoundWizardProd(prod);
        }
        return;
      }

      const unitPrice = Number(prod.precio_total || 0);
      let targetOrdenId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      const targetCanal = ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR';
      const targetMesaNum = ordenActiva?.mesa_numero || null;
      const tempItemId = extraOpts?.itemId || generatePosUuid();
      const safeProductoId = isUuidString(prod.id) ? prod.id : null;

      setCaptureInput('');
      focusCapture();

      const itemBase: Omit<PosOrdenItem, 'id' | 'orden_id' | 'subtotal' | 'estado_comanda'> & {
        id: string;
        componentes_compuesto?: ComponenteCompuestoElegido[];
      } = {
        id: tempItemId,
        producto_id: safeProductoId,
        codigo_producto: prod.codigo,
        nombre_producto: prod.nombre,
        categoria: prod.categoria,
        estacion_comanda: 'COCINA_PARRILLA',
        cantidad,
        unidad: 'Und',
        precio_unitario: unitPrice,
        tarifa_impuesto: prod.tarifa_impoconsumo ?? 8,
        notas_comanda: extraOpts?.notas_comanda || null,
        componentes_compuesto: extraOpts?.componentes_compuesto,
      };

      let consolidatedTarget: PosOrdenItem | null = null;
      const hasCompoundComponents =
        Array.isArray(extraOpts?.componentes_compuesto) && extraOpts.componentes_compuesto.length > 0;
      const shouldConsolidate = hasCompoundComponents
        ? Boolean(extraOpts?.consolidate)
        : extraOpts?.consolidate !== false;
      const sealedWaiterName =
        isComanderoMode && activeWaiter?.nombre_cajero
          ? String(activeWaiter.nombre_cajero).trim()
          : undefined;
      const sealedWaiterId =
        isComanderoMode && activeWaiter?.id ? String(activeWaiter.id).trim() : undefined;
      const isAutoCreatedOrder = !targetOrdenId;

      if (!targetOrdenId) {
        const newOrdUuid = generatePosUuid();
        targetOrdenId = newOrdUuid;
        activeOrdenIdSyncRef.current = newOrdUuid;
        setOrdenActivaId(newOrdUuid);
        const baseOptimisticOrder = createOptimisticOrderBase({
          id: newOrdUuid,
          cajaId: cajaId ?? null,
          cajaNombre,
          cajeroNombre: sealedWaiterName || cajeroNombre,
          canalVenta: targetCanal,
          mesaNumero: targetMesaNum,
          items: [
            {
              ...itemBase,
              orden_id: newOrdUuid,
              subtotal: Math.round(cantidad * unitPrice),
              estado_comanda: 'PENDIENTE',
            },
          ],
        });
        const optimisticOrder: PosOrden = sealedWaiterName
          ? {
              ...baseOptimisticOrder,
              mesero_nombre: sealedWaiterName,
              ...(sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
            }
          : baseOptimisticOrder;
        optimisticOrder.consecutivo = 'Abriendo...';
        setOrdenes((prev) => [optimisticOrder, ...prev]);
        intentStoreRef?.current?.recordPendingCreatedOrder(optimisticOrder);
        onSessionOrderCreated?.(optimisticOrder.id);
      } else {
        const existingId = targetOrdenId;
        const currentOrder = latestOrdenesRef.current.find((o) => o.id === existingId);
        if (shouldConsolidate && currentOrder) {
          const resCons = appendOrConsolidateOptimisticItem(latestOrdenesRef.current, existingId, itemBase);
          if (resCons.consolidated) {
            consolidatedTarget = resCons.item;
            intentStoreRef?.current?.recordItemPatch(existingId, resCons.item.id, {
              cantidad: resCons.item.cantidad,
              precio_unitario: resCons.item.precio_unitario,
              subtotal: resCons.item.subtotal,
            });
          } else {
            intentStoreRef?.current?.recordPendingCreatedItem(existingId, resCons.item);
          }
          setOrdenes((prev) => appendOrConsolidateOptimisticItem(prev, existingId, itemBase).ordenes);
        } else {
          const addedItem: PosOrdenItem = {
            ...itemBase,
            orden_id: existingId,
            subtotal: Math.round(cantidad * unitPrice),
            estado_comanda: 'PENDIENTE',
          };
          intentStoreRef?.current?.recordPendingCreatedItem(existingId, addedItem);
          setOrdenes((prev) => appendOptimisticItemToOrder(prev, existingId, itemBase).ordenes);
        }
      }

      if (shouldTriggerPrincipioModal(prod, extraOpts)) {
        onOpenPrincipioModal?.({
          itemId: tempItemId,
          ordenId: targetOrdenId,
          productName: prod.nombre,
        });
      }

      const capturedOrdKey = targetOrdenId;
      void enqueueOrderMutation(
        capturedOrdKey,
        async () => {
          try {
            const resolvedOrdenId =
              intentStoreRef?.current?.resolveCanonicalOrderId(capturedOrdKey) ||
              optimisticOrderIdMapRef.current[capturedOrdKey] ||
              capturedOrdKey;

            if (consolidatedTarget && resolvedOrdenId) {
              const resolvedItemId =
                intentStoreRef?.current?.resolveCanonicalItemId(consolidatedTarget.id) ||
                optimisticItemIdMapRef.current[consolidatedTarget.id] ||
                consolidatedTarget.id;
              await executePosAction('ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
                orden_id: resolvedOrdenId,
                item_id: resolvedItemId,
                cantidad: consolidatedTarget.cantidad,
                precio_unitario: consolidatedTarget.precio_unitario,
              });
              return;
            }

            const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
              orden_id: resolvedOrdenId,
              canal_venta: targetCanal,
              mesa_numero: targetMesaNum,
              ...(isAutoCreatedOrder && sealedWaiterName ? { mesero_nombre: sealedWaiterName } : {}),
              ...(isAutoCreatedOrder && sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
              items: [
                {
                  id: tempItemId,
                  producto_id: safeProductoId,
                  codigo_producto: prod.codigo,
                  nombre_producto: prod.nombre,
                  categoria: prod.categoria,
                  cantidad,
                  unidad: 'Und',
                  precio_unitario: unitPrice,
                  ...(extraOpts?.notas_comanda ? { notas_comanda: extraOpts.notas_comanda } : {}),
                  ...(extraOpts?.componentes_compuesto ? { componentes_compuesto: extraOpts.componentes_compuesto } : {}),
                },
              ],
            });

            const realOrd = res.orden as PosOrden | undefined;
            const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
            const matchedRealItem =
              realItems.find((ri) => ri.id === tempItemId) ||
              [...realItems]
                .reverse()
                .find((ri) => (ri.producto_id || '') === prod.id && ri.estado_comanda !== 'ANULADO');
            if (matchedRealItem?.id) {
              optimisticItemIdMapRef.current[tempItemId] = matchedRealItem.id;
              intentStoreRef?.current?.registerIdAlias(tempItemId, matchedRealItem.id, 'ITEM');
            }
            if (realOrd?.id) {
              if (realOrd.id !== capturedOrdKey && !optimisticOrderIdMapRef.current[capturedOrdKey]) {
                promoteOrderId(capturedOrdKey, realOrd);
              } else if (!resolvedOrdenId) {
                activeOrdenIdSyncRef.current = realOrd.id;
                setOrdenActivaId(realOrd.id);
              }
            }
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error agregando producto');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: isAutoCreatedOrder ? capturedOrdKey : undefined,
                itemId: tempItemId,
              });
              await fetchPosState('live');
            }
          }
        },
        {
          actionName: consolidatedTarget ? 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD' : 'ABRIR_O_AGREGAR_ORDEN',
          onDefinitive4xxRollback: () => {
            intentStoreRef?.current?.rollbackIntentOn4xx({
              orderId: isAutoCreatedOrder ? capturedOrdKey : undefined,
              itemId: tempItemId,
            });
          },
        }
      );
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      isForeignComanderoOrder,
      notify,
      onOpenCompoundGroup,
      onOpenPrincipioModal,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.canal_venta,
      ordenActiva?.id,
      ordenActiva?.mesa_numero,
      ordenActiva?.mesero_nombre,
      setCaptureInput,
      setCompoundWizardProd,
      setOrdenActivaId,
      setOrdenes,
    ]
  );

  const handleInsertarItemsGrupo = useCallback(
    (
      generatedItems: ComposerGeneratedItemPayload[],
      opts?: { consolidateIfComplete?: boolean }
    ): string[] => {
      if (generatedItems.length === 0) return [];
      if (!canMutateTicket) {
        notify('err', `Solo consulta: esta mesa pertenece a ${ordenActiva?.mesero_nombre || 'otro mesero'}.`);
        return [];
      }

      let targetOrdenId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      const targetCanal = ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR';
      const targetMesaNum = ordenActiva?.mesa_numero || null;

      const prepared = generatedItems.map((g) => {
        const tempId = generatePosUuid();
        const safeProdId = isUuidString(g.producto_id) ? g.producto_id : null;
        return {
          tempId,
          safeProdId,
          source: g,
          itemBase: {
            id: tempId,
            producto_id: safeProdId,
            codigo_producto: g.codigo_producto,
            nombre_producto: g.nombre_producto,
            categoria: 'PLATOS',
            estacion_comanda: 'COCINA_PARRILLA' as const,
            cantidad: g.cantidad,
            unidad: 'Und',
            precio_unitario: g.precio_unitario,
            tarifa_impuesto: g.tarifa_impuesto ?? 8,
            notas_comanda: g.notas_comanda || null,
            componentes_compuesto: g.componentes_compuesto,
          },
        };
      });

      let consolidatedTarget: PosOrdenItem | null = null;
      const sealedWaiterName =
        isComanderoMode && activeWaiter?.nombre_cajero
          ? String(activeWaiter.nombre_cajero).trim()
          : undefined;
      const sealedWaiterId =
        isComanderoMode && activeWaiter?.id ? String(activeWaiter.id).trim() : undefined;
      const isAutoCreatedOrder = !targetOrdenId;

      if (!targetOrdenId) {
        const newOrdUuid = generatePosUuid();
        targetOrdenId = newOrdUuid;
        activeOrdenIdSyncRef.current = newOrdUuid;
        setOrdenActivaId(newOrdUuid);
        const baseOptimisticOrder = createOptimisticOrderBase({
          id: newOrdUuid,
          cajaId: cajaId ?? null,
          cajaNombre,
          cajeroNombre: sealedWaiterName || cajeroNombre,
          canalVenta: targetCanal,
          mesaNumero: targetMesaNum,
          items: prepared.map((p) => ({
            ...p.itemBase,
            orden_id: newOrdUuid,
            subtotal: Math.round(p.itemBase.cantidad * p.itemBase.precio_unitario),
            estado_comanda: 'PENDIENTE' as const,
          })),
        });
        const optimisticOrder: PosOrden = sealedWaiterName
          ? {
              ...baseOptimisticOrder,
              mesero_nombre: sealedWaiterName,
              ...(sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
            }
          : baseOptimisticOrder;
        optimisticOrder.consecutivo = 'Abriendo...';
        setOrdenes((prev) => [optimisticOrder, ...prev]);
        intentStoreRef?.current?.recordPendingCreatedOrder(optimisticOrder);
        onSessionOrderCreated?.(optimisticOrder.id);
      } else if (prepared.length === 1 && opts?.consolidateIfComplete) {
        const existingId = targetOrdenId;
        const single = prepared[0];
        const preview = appendOrConsolidateOptimisticItem(
          latestOrdenesRef.current,
          existingId,
          single.itemBase
        );
        if (preview.consolidated) {
          consolidatedTarget = preview.item;
          intentStoreRef?.current?.recordItemPatch(existingId, preview.item.id, {
            cantidad: preview.item.cantidad,
            precio_unitario: preview.item.precio_unitario,
            subtotal: preview.item.subtotal,
            notas_comanda: preview.item.notas_comanda,
            componentes_compuesto: preview.item.componentes_compuesto,
          });
        } else {
          intentStoreRef?.current?.recordPendingCreatedItem(existingId, preview.item);
        }
        setOrdenes((prev) =>
          appendOrConsolidateOptimisticItem(prev, existingId, single.itemBase).ordenes
        );
      } else {
        const existingId = targetOrdenId;
        for (const p of prepared) {
          intentStoreRef?.current?.recordPendingCreatedItem(existingId, {
            ...p.itemBase,
            orden_id: existingId,
            subtotal: Math.round(p.itemBase.cantidad * p.itemBase.precio_unitario),
            estado_comanda: 'PENDIENTE',
          });
        }
        setOrdenes((prev) => {
          let acc = prev;
          for (const p of prepared) {
            acc = appendOptimisticItemToOrder(acc, existingId, p.itemBase).ordenes;
          }
          return acc;
        });
      }

      const capturedOrdKey = targetOrdenId;
      void enqueueOrderMutation(
        capturedOrdKey,
        async () => {
          try {
            const resolvedOrdenId =
              intentStoreRef?.current?.resolveCanonicalOrderId(capturedOrdKey) ||
              optimisticOrderIdMapRef.current[capturedOrdKey] ||
              capturedOrdKey;

            if (consolidatedTarget && resolvedOrdenId) {
              const parsedCons = deserializeGroupInstanceFromItem(consolidatedTarget);
              const resolvedItemId =
                intentStoreRef?.current?.resolveCanonicalItemId(consolidatedTarget.id) ||
                optimisticItemIdMapRef.current[consolidatedTarget.id] ||
                consolidatedTarget.id;
              await executePosAction('ACTUALIZAR_ITEM_GRUPO_ORDEN', {
                orden_id: resolvedOrdenId,
                item_id: resolvedItemId,
                group_instance_id:
                  parsedCons?.meta.group_instance_id || prepared[0].source.group_instance_id,
                producto_id: consolidatedTarget.producto_id,
                codigo_producto: consolidatedTarget.codigo_producto,
                nombre_producto: consolidatedTarget.nombre_producto,
                cantidad: consolidatedTarget.cantidad,
                precio_unitario: consolidatedTarget.precio_unitario,
                notas_comanda: consolidatedTarget.notas_comanda,
                componentes_compuesto: consolidatedTarget.componentes_compuesto,
              });
              return;
            }

            const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
              orden_id: resolvedOrdenId,
              canal_venta: targetCanal,
              mesa_numero: targetMesaNum,
              ...(isAutoCreatedOrder && sealedWaiterName ? { mesero_nombre: sealedWaiterName } : {}),
              ...(isAutoCreatedOrder && sealedWaiterId ? { mesero_id: sealedWaiterId } : {}),
              items: prepared.map((p) => ({
                id: p.tempId,
                producto_id: p.safeProdId,
                codigo_producto: p.source.codigo_producto,
                nombre_producto: p.source.nombre_producto,
                categoria: 'PLATOS',
                cantidad: p.source.cantidad,
                unidad: 'Und',
                precio_unitario: p.source.precio_unitario,
                ...(p.source.notas_comanda ? { notas_comanda: p.source.notas_comanda } : {}),
                componentes_compuesto: p.source.componentes_compuesto,
              })),
            });

            const realOrd = res.orden as PosOrden | undefined;
            const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];

            for (const p of prepared) {
              const matched =
                realItems.find((ri) => ri.id === p.tempId) ||
                realItems.find(
                  (ri) =>
                    deserializeGroupInstanceFromItem(ri)?.meta.group_instance_id ===
                    p.source.group_instance_id
                );
              if (matched?.id) {
                optimisticItemIdMapRef.current[p.tempId] = matched.id;
                intentStoreRef?.current?.registerIdAlias(p.tempId, matched.id, 'ITEM');
              }
            }

            if (realOrd?.id) {
              if (realOrd.id !== capturedOrdKey && !optimisticOrderIdMapRef.current[capturedOrdKey]) {
                promoteOrderId(capturedOrdKey, realOrd);
              } else if (!resolvedOrdenId) {
                activeOrdenIdSyncRef.current = realOrd.id;
                setOrdenActivaId(realOrd.id);
              }
            }
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error agregando ítems de grupo');
            if (isDefinitive4xxError(e)) {
              for (const p of prepared) {
                intentStoreRef?.current?.rollbackIntentOn4xx({ itemId: p.tempId });
              }
              await fetchPosState('live');
            }
          }
        },
        {
          actionName: consolidatedTarget ? 'ACTUALIZAR_ITEM_GRUPO_ORDEN' : 'ABRIR_O_AGREGAR_ORDEN',
        }
      );

      return prepared.map((p) => p.tempId);
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      isForeignComanderoOrder,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.canal_venta,
      ordenActiva?.id,
      ordenActiva?.mesa_numero,
      ordenActiva?.mesero_nombre,
      setOrdenActivaId,
      setOrdenes,
    ]
  );

  const handleActualizarItemGrupoOrden = useCallback(
    (payload: ComposerGeneratedItemPayload, explicitItemId?: string) => {
      const targetOrdenId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      if (!targetOrdenId) return;
      if (!canMutateTicket) {
        notify('err', `Solo consulta: esta mesa pertenece a ${ordenActiva?.mesero_nombre || 'otro mesero'}.`);
        return;
      }

      const safeProdId = isUuidString(payload.producto_id) ? payload.producto_id : null;
      const localOrder = latestOrdenesRef.current.find((o) => o.id === targetOrdenId);
      const localMatch = (localOrder?.items || []).find(
        (it) =>
          it.estado_comanda === 'PENDIENTE' &&
          ((explicitItemId && it.id === explicitItemId) ||
            deserializeGroupInstanceFromItem(it)?.meta.group_instance_id ===
              payload.group_instance_id)
      );
      const localItemId = localMatch?.id || explicitItemId || '';

      const patchObj = {
        group_instance_id: payload.group_instance_id,
        producto_id: safeProdId,
        codigo_producto: payload.codigo_producto,
        nombre_producto: payload.nombre_producto,
        cantidad: payload.cantidad,
        precio_unitario: payload.precio_unitario,
        tarifa_impuesto: payload.tarifa_impuesto,
        notas_comanda: payload.notas_comanda,
        componentes_compuesto: payload.componentes_compuesto,
      };

      const previewUpdated = updateOptimisticGroupItemInOrder(
        latestOrdenesRef.current,
        targetOrdenId,
        localItemId,
        patchObj
      );
      const consPreview = consolidateUpdatedGroupItemInOrder(
        previewUpdated,
        targetOrdenId,
        localItemId,
        payload.group_instance_id
      );

      setOrdenes((prev) => {
        const updated = updateOptimisticGroupItemInOrder(prev, targetOrdenId, localItemId, patchObj);
        return consolidateUpdatedGroupItemInOrder(
          updated,
          targetOrdenId,
          localItemId,
          payload.group_instance_id
        ).ordenes;
      });

      if (consPreview.consolidatedIntoItem) {
        setSelectedItemId(consPreview.consolidatedIntoItem.id);
      }

      if (consPreview.consolidatedIntoItem && consPreview.removedItemId) {
        const resolvedOrdIdForTomb =
          intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
          optimisticOrderIdMapRef.current[targetOrdenId] ||
          targetOrdenId;
        const mappedRemovedId =
          intentStoreRef?.current?.resolveCanonicalItemId(consPreview.removedItemId) ||
          optimisticItemIdMapRef.current[consPreview.removedItemId] ||
          null;
        intentStoreRef?.current?.markItemDeleted({
          itemId: consPreview.removedItemId,
          orderId: resolvedOrdIdForTomb,
          groupInstanceId: payload.group_instance_id ?? null,
        });
        if (deletedItemTombstonesRef) {
          registerDeletedItemTombstone(deletedItemTombstonesRef.current, {
            ordenId: resolvedOrdIdForTomb,
            itemId: consPreview.removedItemId,
            mappedServerItemId: mappedRemovedId,
            groupInstanceId: payload.group_instance_id ?? null,
          });
        }
      }

      if (localItemId) {
        intentStoreRef?.current?.recordItemPatch(targetOrdenId, localItemId, {
          producto_id: safeProdId,
          codigo_producto: payload.codigo_producto,
          nombre_producto: payload.nombre_producto,
          cantidad: payload.cantidad,
          precio_unitario: payload.precio_unitario,
          notas_comanda: payload.notas_comanda,
          componentes_compuesto: payload.componentes_compuesto,
        });
      }

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            const resolvedOrdenId =
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId;
            if (consPreview.consolidatedIntoItem && consPreview.removedItemId) {
              const targetItem = consPreview.consolidatedIntoItem;
              const resolvedTargetId =
                intentStoreRef?.current?.resolveCanonicalItemId(targetItem.id) ||
                optimisticItemIdMapRef.current[targetItem.id] ||
                targetItem.id;
              const resolvedRemovedId =
                intentStoreRef?.current?.resolveCanonicalItemId(consPreview.removedItemId) ||
                optimisticItemIdMapRef.current[consPreview.removedItemId] ||
                consPreview.removedItemId;
              const atomic = buildAtomicGroupConsolidationPayload({
                ordenId: resolvedOrdenId,
                targetItemId: resolvedTargetId,
                mergeAndRemoveItemId: resolvedRemovedId,
                groupInstanceId: payload.group_instance_id,
                productoId: targetItem.producto_id,
                codigoProducto: targetItem.codigo_producto,
                nombreProducto: targetItem.nombre_producto,
                cantidad: targetItem.cantidad,
                precioUnitario: targetItem.precio_unitario,
                subtotal: targetItem.subtotal,
                componentesJson: targetItem.componentes_compuesto,
                nota: targetItem.notas_comanda ?? null,
              });
              await executePosAction(atomic.action, atomic.payload);
              return;
            }

            const liveOrder = latestOrdenesRef.current.find(
              (o) => o.id === resolvedOrdenId || o.id === targetOrdenId
            );
            const liveMatch = (liveOrder?.items || []).find(
              (it) =>
                it.estado_comanda === 'PENDIENTE' &&
                deserializeGroupInstanceFromItem(it)?.meta.group_instance_id ===
                  payload.group_instance_id
            );
            const rawItemId = liveMatch?.id || localItemId;
            const resolvedItemId =
              (rawItemId &&
                (intentStoreRef?.current?.resolveCanonicalItemId(rawItemId) ||
                  optimisticItemIdMapRef.current[rawItemId])) ||
              rawItemId ||
              undefined;

            const atomic = buildAtomicGroupConsolidationPayload({
              ordenId: resolvedOrdenId,
              targetItemId: resolvedItemId,
              groupInstanceId: payload.group_instance_id,
              productoId: safeProdId,
              codigoProducto: payload.codigo_producto,
              nombreProducto: payload.nombre_producto,
              cantidad: payload.cantidad,
              precioUnitario: payload.precio_unitario,
              componentesJson: payload.componentes_compuesto,
              nota: payload.notas_comanda,
            });
            await executePosAction(atomic.action, atomic.payload);
          } catch (e: unknown) {
            if (isDefinitive4xxError(e)) {
              if (consPreview.removedItemId && deletedItemTombstonesRef) {
                rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, consPreview.removedItemId);
              }
              intentStoreRef?.current?.rollbackIntentOn4xx({
                itemId: consPreview.removedItemId ?? localItemId,
              });
              await fetchPosState('live');
            }
            notify('err', e instanceof Error ? e.message : 'Error actualizando ítem de grupo');
          }
        },
        { actionName: 'ACTUALIZAR_ITEM_GRUPO_ORDEN' }
      );
    },
    [
      activeOrdenIdSyncRef,
      deletedItemTombstonesRef,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      isForeignComanderoOrder,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.id,
      ordenActiva?.mesero_nombre,
      setOrdenes,
    ]
  );

  const handlePromoverGruposIncompletos = useCallback(
    (updates: PromotedGroupItemUpdate[]) => {
      if (updates.length === 0) return;
      const targetOrdenId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      if (!targetOrdenId) return;

      const byInstanceId = new Map<string, PromotedGroupItemUpdate>();
      for (const u of updates) {
        byInstanceId.set(u.group_instance_id, u);
      }

      setOrdenes((prev) =>
        prev.map((o) => {
          if (o.id !== targetOrdenId) return o;
          return {
            ...o,
            items: (o.items || []).map((it) => {
              if (it.estado_comanda !== 'PENDIENTE') return it;
              const parsed = deserializeGroupInstanceFromItem(it);
              if (!parsed) return it;
              const upd = byInstanceId.get(parsed.meta.group_instance_id);
              if (!upd) return it;
              return {
                ...it,
                componentes_compuesto: upd.componentes_compuesto,
              };
            }),
          };
        })
      );

      enqueueOrderMutation(targetOrdenId, async () => {
        try {
          const resolvedOrdenId = optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId;
          const liveOrder = latestOrdenesRef.current.find(
            (o) => o.id === resolvedOrdenId || o.id === targetOrdenId
          );
          for (const upd of updates) {
            const liveItem = (liveOrder?.items || []).find(
              (it) =>
                it.estado_comanda === 'PENDIENTE' &&
                deserializeGroupInstanceFromItem(it)?.meta.group_instance_id ===
                  upd.group_instance_id
            );
            const rawId = liveItem?.id || upd.item_id;
            const resolvedItemId = optimisticItemIdMapRef.current[rawId] || rawId;
            await executePosAction('ACTUALIZAR_ITEM_GRUPO_ORDEN', {
              orden_id: resolvedOrdenId,
              item_id: resolvedItemId,
              group_instance_id: upd.group_instance_id,
              producto_id: liveItem?.producto_id ?? null,
              codigo_producto: liveItem?.codigo_producto ?? '',
              nombre_producto: liveItem?.nombre_producto ?? '',
              cantidad: liveItem?.cantidad ?? 1,
              precio_unitario: liveItem?.precio_unitario ?? 0,
              notas_comanda: liveItem?.notas_comanda ?? '',
              componentes_compuesto: upd.componentes_compuesto,
            });
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error promoviendo grupos');
          await fetchPosState('live');
        }
      });
    },
    [
      activeOrdenIdSyncRef,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.id,
      setOrdenes,
    ]
  );

  const handleConfirmCompoundProduct = useCallback(
    async (payload: {
      producto: ProductoVenta;
      cantidad: number;
      precioUnitario: number;
      notasComanda: string;
      componentes: ComponenteCompuestoElegido[];
    }) => {
      const currentOrdId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      const isAutoCreatedOrder = !currentOrdId;
      const targetOrdenId = currentOrdId || generatePosUuid();
      const tempItemId = generatePosUuid();
      const targetCanal = ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR';
      const targetMesaNum = ordenActiva?.mesa_numero || null;
      const itemBase = {
        id: tempItemId,
        producto_id: payload.producto.id,
        codigo_producto: payload.producto.codigo,
        nombre_producto: payload.producto.nombre,
        categoria: payload.producto.categoria,
        estacion_comanda: 'COCINA_PARRILLA' as const,
        cantidad: payload.cantidad,
        unidad: 'Und',
        precio_unitario: payload.precioUnitario,
        tarifa_impuesto: payload.producto.tarifa_impoconsumo ?? 8,
        notas_comanda: payload.notasComanda || null,
        componentes_compuesto: payload.componentes,
      };
      if (isAutoCreatedOrder) {
        activeOrdenIdSyncRef.current = targetOrdenId;
        setOrdenActivaId(targetOrdenId);
        const optOrd = createOptimisticOrderBase({
          id: targetOrdenId,
          cajaId: cajaId ?? null,
          cajaNombre,
          cajeroNombre,
          canalVenta: targetCanal,
          mesaNumero: targetMesaNum,
          items: [
            {
              ...itemBase,
              orden_id: targetOrdenId,
              subtotal: Math.round(payload.cantidad * payload.precioUnitario),
              estado_comanda: 'PENDIENTE',
            },
          ],
        });
        optOrd.consecutivo = 'Abriendo...';
        setOrdenes((prev) => [optOrd, ...prev]);
        intentStoreRef?.current?.recordPendingCreatedOrder(optOrd);
        onSessionOrderCreated?.(optOrd.id);
      } else {
        const addedItem: PosOrdenItem = {
          ...itemBase,
          orden_id: targetOrdenId,
          subtotal: Math.round(payload.cantidad * payload.precioUnitario),
          estado_comanda: 'PENDIENTE',
        };
        intentStoreRef?.current?.recordPendingCreatedItem(targetOrdenId, addedItem);
        setOrdenes((prev) => appendOptimisticItemToOrder(prev, targetOrdenId, itemBase).ordenes);
      }
      setCompoundWizardProd(null);
      setCaptureInput('');
      focusCapture();

      await enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            const resolvedOrdId =
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId;
            const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
              orden_id: resolvedOrdId,
              canal_venta: targetCanal,
              mesa_numero: targetMesaNum,
              items: [
                {
                  id: tempItemId,
                  producto_id: payload.producto.id,
                  codigo_producto: payload.producto.codigo,
                  nombre_producto: payload.producto.nombre,
                  categoria: payload.producto.categoria,
                  cantidad: payload.cantidad,
                  unidad: 'Und',
                  precio_unitario: payload.precioUnitario,
                  notas_comanda: payload.notasComanda,
                  componentes_compuesto: payload.componentes,
                },
              ],
            });
            const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
            const matchedReal =
              realItems.find((ri) => ri.id === tempItemId) ||
              [...realItems].reverse().find((ri) => (ri.producto_id || '') === payload.producto.id);
            if (matchedReal?.id) {
              optimisticItemIdMapRef.current[tempItemId] = matchedReal.id;
              intentStoreRef?.current?.registerIdAlias(tempItemId, matchedReal.id, 'ITEM');
            }
            const resOrden = res.orden as PosOrden | undefined;
            if (resOrden?.id && resOrden.id !== targetOrdenId) {
              promoteOrderId(targetOrdenId, resOrden);
            }
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error agregando plato compuesto');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: isAutoCreatedOrder ? targetOrdenId : undefined,
                itemId: tempItemId,
              });
              await fetchPosState('live');
            }
          }
        },
        { actionName: 'ABRIR_O_AGREGAR_ORDEN' }
      );
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      intentStoreRef,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.canal_venta,
      ordenActiva?.id,
      ordenActiva?.mesa_numero,
      promoteOrderId,
      setCaptureInput,
      setCompoundWizardProd,
      setOrdenActivaId,
      setOrdenes,
    ]
  );

  const handleAgregarVarios = useCallback(async () => {
    if (!variosNombre.trim() || variosPrecio <= 0 || variosCantidad <= 0) {
      notify('err', 'Completa descripción, cantidad y precio.');
      return;
    }
    const cleanVariosNombre = variosNombre.trim();
    const currentOrdId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
    const isAutoCreatedOrder = !currentOrdId;
    const targetOrdenId = currentOrdId || generatePosUuid();
    const tempItemId = generatePosUuid();
    const targetCanal = ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR';
    const targetMesaNum = ordenActiva?.mesa_numero || null;
    const itemBase = {
      id: tempItemId,
      producto_id: null,
      codigo_producto: 'VAR-001',
      nombre_producto: cleanVariosNombre,
      categoria: 'Varios',
      estacion_comanda: 'COCINA_PARRILLA' as const,
      cantidad: variosCantidad,
      unidad: 'Und',
      precio_unitario: variosPrecio,
      tarifa_impuesto: 8,
      notas_comanda: null,
    };
    if (isAutoCreatedOrder) {
      activeOrdenIdSyncRef.current = targetOrdenId;
      setOrdenActivaId(targetOrdenId);
      const optOrd = createOptimisticOrderBase({
        id: targetOrdenId,
        cajaId: cajaId ?? null,
        cajaNombre,
        cajeroNombre,
        canalVenta: targetCanal,
        mesaNumero: targetMesaNum,
        items: [
          {
            ...itemBase,
            orden_id: targetOrdenId,
            subtotal: Math.round(variosCantidad * variosPrecio),
            estado_comanda: 'PENDIENTE',
          },
        ],
      });
      optOrd.consecutivo = 'Abriendo...';
      setOrdenes((prev) => [optOrd, ...prev]);
      intentStoreRef?.current?.recordPendingCreatedOrder(optOrd);
      onSessionOrderCreated?.(optOrd.id);
    } else {
      intentStoreRef?.current?.recordPendingCreatedItem(targetOrdenId, {
        ...itemBase,
        orden_id: targetOrdenId,
        subtotal: Math.round(variosCantidad * variosPrecio),
        estado_comanda: 'PENDIENTE',
      });
      setOrdenes((prev) => appendOptimisticItemToOrder(prev, targetOrdenId, itemBase).ordenes);
    }
    setShowVariosModal(false);
    focusCapture();
    notify('ok', `"${cleanVariosNombre}" agregado.`);

    await enqueueOrderMutation(
      targetOrdenId,
      async () => {
        try {
          const resolvedOrdId =
            intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
            optimisticOrderIdMapRef.current[targetOrdenId] ||
            targetOrdenId;
          const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrdId,
            canal_venta: targetCanal,
            mesa_numero: targetMesaNum,
            items: [
              {
                id: tempItemId,
                producto_id: null,
                codigo_producto: 'VAR-001',
                nombre_producto: cleanVariosNombre,
                categoria: 'Varios',
                cantidad: variosCantidad,
                unidad: 'Und',
                precio_unitario: variosPrecio,
              },
            ],
          });
          const realItems = Array.isArray(res.items) ? (res.items as PosOrdenItem[]) : [];
          const matchedReal =
            realItems.find((ri) => ri.id === tempItemId) ||
            [...realItems].reverse().find((ri) => ri.nombre_producto === cleanVariosNombre);
          if (matchedReal?.id) {
            optimisticItemIdMapRef.current[tempItemId] = matchedReal.id;
            intentStoreRef?.current?.registerIdAlias(tempItemId, matchedReal.id, 'ITEM');
          }
          const resOrden = res.orden as PosOrden | undefined;
          if (resOrden?.id && resOrden.id !== targetOrdenId) {
            promoteOrderId(targetOrdenId, resOrden);
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error agregando ítem');
          if (isDefinitive4xxError(e)) {
            intentStoreRef?.current?.rollbackIntentOn4xx({
              orderId: isAutoCreatedOrder ? targetOrdenId : undefined,
              itemId: tempItemId,
            });
            await fetchPosState('live');
          }
        }
      },
      { actionName: 'ABRIR_O_AGREGAR_ORDEN' }
    );
  }, [
    activeOrdenIdSyncRef,
    cajaNombre,
    cajeroNombre,
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    intentStoreRef,
    notify,
    optimisticItemIdMapRef,
    optimisticOrderIdMapRef,
    ordenActiva?.canal_venta,
    ordenActiva?.id,
    ordenActiva?.mesa_numero,
    promoteOrderId,
    setOrdenActivaId,
    setOrdenes,
    setShowVariosModal,
    variosCantidad,
    variosNombre,
    variosPrecio,
  ]);

  const handleAbrirMayoreo = useCallback(() => {
    const sel = itemsActivos.find((i) => i.id === selectedItemId);
    if (!sel) {
      notify('err', 'Selecciona una línea de la tabla para ajustar precio o cantidad.');
      return;
    }
    setMayoreoCantidad(sel.cantidad);
    setMayoreoPrecio(sel.precio_unitario);
    setMayoreoNotas(sel.notas_comanda || '');
    setShowMayoreoModal(true);
  }, [itemsActivos, notify, selectedItemId, setMayoreoCantidad, setMayoreoNotas, setMayoreoPrecio, setShowMayoreoModal]);

  const handleGuardarMayoreo = useCallback(() => {
    const sel = itemsActivos.find((i) => i.id === selectedItemId);
    if (!sel || !ordenActiva) return;
    const targetOrdenId = ordenActiva.id;
    const nextNotas = mayoreoNotas.trim() || undefined;
    const canonicalItemId =
      intentStoreRef?.current?.resolveCanonicalItemId(sel.id) || sel.id;
    intentStoreRef?.current?.recordItemPatch(targetOrdenId, sel.id, {
      cantidad: mayoreoCantidad,
      precio_unitario: mayoreoPrecio,
      subtotal: Math.round(mayoreoCantidad * mayoreoPrecio),
      ...(nextNotas !== undefined ? { notas_comanda: nextNotas } : {}),
    });
    setOrdenes((prev) =>
      updateOptimisticItemQtyOrPrice(prev, targetOrdenId, sel.id, mayoreoCantidad, mayoreoPrecio, nextNotas)
    );
    setShowMayoreoModal(false);
    focusCapture();
    notify('ok', 'Precio y cantidad actualizados.');

    void enqueueOrderMutation(
      targetOrdenId,
      async () => {
        try {
          await executePosAction('ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
            orden_id:
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId,
            item_id:
              intentStoreRef?.current?.resolveCanonicalItemId(sel.id) ||
              optimisticItemIdMapRef.current[sel.id] ||
              sel.id,
            cantidad: mayoreoCantidad,
            precio_unitario: mayoreoPrecio,
            notas_comanda: mayoreoNotas.trim() || null,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error actualizando línea');
          if (isDefinitive4xxError(e)) {
            intentStoreRef?.current?.rollbackIntentOn4xx({ itemId: sel.id });
            await fetchPosState('live');
          }
        }
      },
      {
        coalesceKey: `ITEM_EDIT:${canonicalItemId}`,
        actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
      }
    );
  }, [
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    itemsActivos,
    mayoreoCantidad,
    mayoreoNotas,
    mayoreoPrecio,
    notify,
    optimisticItemIdMapRef,
    optimisticOrderIdMapRef,
    ordenActiva,
    selectedItemId,
    setOrdenes,
    setShowMayoreoModal,
  ]);

  const handleAnularItem = useCallback(
    (item: PosOrdenItem) => {
      if (!canMutateTicket) return;
      if (!ordenActiva) return;
      if (item.estado_comanda !== 'PENDIENTE' || Boolean(item.comandado_at)) {
        setCancelCommandedError(null);
        setCancelCommandedTarget(item);
        return;
      }
      const targetOrdenId = ordenActiva.id;
      const currentIdx = itemsActivos.findIndex((i) => i.id === item.id);
      const remaining = itemsActivos.filter((i) => i.id !== item.id);
      const nextSelected =
        remaining.length > 0
          ? remaining[Math.min(currentIdx, remaining.length - 1)].id
          : null;

      const resolvedOrdenId =
        intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
        optimisticOrderIdMapRef.current[targetOrdenId] ||
        targetOrdenId;
      const mappedServerItemId =
        intentStoreRef?.current?.resolveCanonicalItemId(item.id) ||
        optimisticItemIdMapRef.current[item.id] ||
        null;
      const groupInstanceId = deserializeGroupInstanceFromItem(item)?.meta.group_instance_id ?? null;
      intentStoreRef?.current?.markItemDeleted({
        itemId: item.id,
        orderId: resolvedOrdenId,
        groupInstanceId,
      });
      if (deletedItemTombstonesRef) {
        registerDeletedItemTombstone(deletedItemTombstonesRef.current, {
          ordenId: resolvedOrdenId,
          itemId: item.id,
          mappedServerItemId,
          groupInstanceId,
        });
      }

      latestOrdenesRef.current = removeOptimisticPendingItem(
        latestOrdenesRef.current,
        targetOrdenId,
        item.id
      );
      setOrdenes((prev) => removeOptimisticPendingItem(prev, targetOrdenId, item.id));
      setSelectedItemId(nextSelected);
      if (!nextSelected) onSetNavZone?.('SEARCH');
      focusCapture();

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('ANULAR_ITEM_ORDEN', {
              item_id: mappedServerItemId || item.id,
              orden_id: resolvedOrdenId,
              motivo: 'Ajuste antes de comandar',
              usuario: cajeroNombre,
            });
          } catch (e: unknown) {
            if (isDefinitive4xxError(e)) {
              if (deletedItemTombstonesRef) {
                rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, item.id);
                if (mappedServerItemId) {
                  rollbackDeletedItemTombstone(deletedItemTombstonesRef.current, mappedServerItemId);
                }
              }
              intentStoreRef?.current?.rollbackIntentOn4xx({ itemId: item.id });
              await fetchPosState('live');
            }
            notify('err', e instanceof Error ? e.message : 'Error anulando producto');
          }
        },
        { actionName: 'ANULAR_ITEM_ORDEN' }
      );
    },
    [
      cajeroNombre,
      deletedItemTombstonesRef,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      itemsActivos,
      notify,
      onSetNavZone,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva,
      setCancelCommandedError,
      setCancelCommandedTarget,
      setOrdenes,
      setSelectedItemId,
    ]
  );

  const handleConfirmCancelCommanded = useCallback(
    async ({
      motivoCodigo,
      motivo,
      supervisorPin,
      reenviarComanda,
      modoAutorizacion = 'PIN_SUPERVISOR',
    }: {
      motivoCodigo?: string;
      motivo: string;
      supervisorPin: string;
      reenviarComanda: boolean;
      modoAutorizacion?: 'CAJA_CON_AUDITORIA' | 'PIN_SUPERVISOR';
    }) => {
      if (!ordenActiva || !cancelCommandedTarget) return;
      const cleanMotivo = motivo.trim();
      const cleanPin = supervisorPin.trim();
      const isAuditMode = modoAutorizacion === 'CAJA_CON_AUDITORIA';
      if (!cleanMotivo || (!isAuditMode && !cleanPin)) {
        setCancelCommandedError(
          isAuditMode
            ? 'Selecciona un motivo tipificado obligatorio para anular ítems comandados.'
            : 'Motivo y PIN de supervisor son obligatorios para anular ítems comandados.'
        );
        return;
      }

      const targetItem = cancelCommandedTarget;
      const rawOrdenId = ordenActiva.id;
      const targetOrdenId =
        intentStoreRef?.current?.resolveCanonicalOrderId(rawOrdenId) ||
        optimisticOrderIdMapRef.current[rawOrdenId] ||
        rawOrdenId;
      const shouldPrint = isAuditMode || reenviarComanda;
      setCancelCommandedError(null);
      setBusyAction(true);
      try {
        await enqueueOrderMutation(
          rawOrdenId,
          async () => {
            await executePosAction('ANULAR_ITEM_ORDEN', {
              item_id:
                intentStoreRef?.current?.resolveCanonicalItemId(targetItem.id) ||
                optimisticItemIdMapRef.current[targetItem.id] ||
                targetItem.id,
              orden_id: targetOrdenId,
              motivo: cleanMotivo,
              ...(motivoCodigo ? { motivo_codigo: motivoCodigo } : {}),
              modo_autorizacion: modoAutorizacion,
              ...(cleanPin ? { supervisor_pin: cleanPin } : {}),
              usuario: cajeroNombre,
            });
          },
          { actionName: 'ANULAR_ITEM_ORDEN' }
        );
        intentStoreRef?.current?.markItemDeleted({
          itemId: targetItem.id,
          orderId: targetOrdenId,
          groupInstanceId: deserializeGroupInstanceFromItem(targetItem)?.meta.group_instance_id ?? null,
        });
        setOrdenes((prev) => removeOptimisticPendingItem(prev, rawOrdenId, targetItem.id));

        if (shouldPrint) {
          await safePrintTicket(
            {
              titulo: 'ANULACIÓN DE COMANDA',
              subtitulo: 'NO PREPARAR / ITEM DEVUELTO',
              consecutivo: ordenActiva.consecutivo,
              fecha: new Date().toLocaleString('es-CO'),
              caja: cajaNombre,
              cajero: cajeroNombre,
              mesero: ordenActiva.mesero_nombre || cajeroNombre,
              canal: ordenActiva.canal_venta,
              mesaNumero: ordenActiva.mesa_numero,
              clienteNombre: ordenActiva.cliente_nombre,
              items: [
                {
                  nombre: `CANCELADO: ${targetItem.nombre_producto}`,
                  cantidad: targetItem.cantidad,
                  precioUnitario: 0,
                  subtotal: 0,
                  notas: `Motivo: ${cleanMotivo}`,
                },
              ],
              subtotal: 0,
              total: 0,
            },
            'COCINA'
          );
        }

        setCancelCommandedTarget(null);
        await fetchPosState();
        focusCapture();
        notify('ok', `"${targetItem.nombre_producto}" anulado y actualizado en Cocina.`);
      } catch (e: unknown) {
        setCancelCommandedError(
          e instanceof Error ? e.message : 'Clave administrativa incorrecta o error anulando.'
        );
      } finally {
        setBusyAction(false);
      }
    },
    [
      cajaNombre,
      cajeroNombre,
      cancelCommandedTarget,
      executePosAction,
      fetchPosState,
      focusCapture,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva,
      safePrintTicket,
      setBusyAction,
      setCancelCommandedError,
      setCancelCommandedTarget,
    ]
  );

  const handleCambiarCantidadItem = useCallback(
    async (item: PosOrdenItem, delta: number) => {
      if (!canMutateTicket) return;
      if (!ordenActiva || delta === 0) return;

      const intentStore = intentStoreRef?.current ?? null;
      const targetOrdenId = ordenActiva.id;
      const canonicalOrderId = intentStore?.resolveCanonicalOrderId(targetOrdenId) || targetOrdenId;
      const canonicalItemId = intentStore?.resolveCanonicalItemId(item.id) || item.id;

      // Leer la última cantidad vigente desde el estado/ref optimista más reciente (jamás el closure viejo)
      const liveOrder = latestOrdenesRef.current.find(
        (o) =>
          o.id === targetOrdenId ||
          o.id === canonicalOrderId ||
          Boolean(intentStore?.areEquivalentOrderIds(o.id, targetOrdenId))
      );
      const liveItem =
        liveOrder?.items?.find(
          (it) =>
            it.id === item.id ||
            it.id === canonicalItemId ||
            (intentStore?.resolveCanonicalItemId(it.id) || it.id) === canonicalItemId
        ) || item;

      const nextQty = Number(liveItem.cantidad || 0) + delta;
      if (nextQty <= 0) {
        handleAnularItem(liveItem);
        return;
      }
      if (delta > 0 && liveItem.estado_comanda !== 'PENDIENTE') {
        await handleAgregarProducto(
          {
            id: liveItem.producto_id || '',
            codigo: liveItem.codigo_producto,
            nombre: liveItem.nombre_producto,
            categoria: liveItem.categoria,
            precio_total: liveItem.precio_unitario,
            precio_neto: liveItem.precio_unitario,
            tarifa_impoconsumo: liveItem.tarifa_impuesto,
          },
          delta,
          {
            notas_comanda: liveItem.notas_comanda || null,
            componentes_compuesto: liveItem.componentes_compuesto || undefined,
            consolidate: true,
          }
        );
        return;
      }

      latestOrdenesRef.current = updateOptimisticItemQtyOrPrice(
        latestOrdenesRef.current,
        targetOrdenId,
        liveItem.id,
        nextQty
      );
      intentStore?.recordItemPatch(targetOrdenId, liveItem.id, {
        cantidad: nextQty,
        subtotal: Math.round(nextQty * Number(liveItem.precio_unitario || 0)),
      });
      setOrdenes((prev) => updateOptimisticItemQtyOrPrice(prev, targetOrdenId, liveItem.id, nextQty));

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
              orden_id:
                intentStore?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              item_id:
                intentStore?.resolveCanonicalItemId(liveItem.id) ||
                optimisticItemIdMapRef.current[liveItem.id] ||
                liveItem.id,
              cantidad: nextQty,
              precio_unitario: liveItem.precio_unitario,
              notas_comanda: liveItem.notas_comanda || null,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error actualizando cantidad');
            if (isDefinitive4xxError(e)) {
              intentStore?.rollbackIntentOn4xx({ itemId: liveItem.id });
              await fetchPosState('live');
            }
          }
        },
        {
          coalesceKey: `QTY:${canonicalItemId}`,
          actionName: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
        }
      );
    },
    [
      canMutateTicket,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      handleAgregarProducto,
      handleAnularItem,
      intentStoreRef,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva,
      setOrdenes,
    ]
  );

  const handleConfirmarCancelarTicket = useCallback(async (cancelParams?: {
    motivoCodigo?: string;
    motivo?: string;
    supervisorPin?: string;
    reenviarComanda?: boolean;
    modoAutorizacion?: 'CAJA_CON_AUDITORIA' | 'PIN_SUPERVISOR';
  }) => {
    if (!ordenActiva) return;
    const commandedItems = (ordenActiva.items || []).filter(
      (i) => i.estado_comanda !== 'PENDIENTE' && i.estado_comanda !== 'ANULADO'
    );
    const hasCommanded = commandedItems.length > 0;
    const targetOrden = ordenActiva;
    const targetId = optimisticOrderIdMapRef.current[targetOrden.id] || targetOrden.id;

    if (!hasCommanded) {
      const next = cancelOptimisticUncommandedOrder(ordenes, mesas, targetOrden.id);
      intentStoreRef?.current?.markOrderDeleted(targetOrden.id, 'CANCELLED');
      if (targetOrden.mesa_numero) {
        intentStoreRef?.current?.recordMesaPatch(targetOrden.mesa_numero, {
          estado: 'LIBRE',
          orden_activa_id: null,
          mesero_actual: null,
          orden_activa: null,
        });
      }
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      setShowCancelarTicketModal(false);
      activeOrdenIdSyncRef.current = null;
      setOrdenActivaId(null);
      setSelectedItemId(null);
      onSetNavZone?.('SEARCH');
      focusCapture();
      notify('ok', `Ticket ${getOrdenTabLabel(targetOrden)} cancelado.`);

      void enqueueOrderMutation(
        targetOrden.id,
        async () => {
          try {
            await executePosAction('ANULAR_ORDEN_COMPLETA', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrden.id) || targetId,
              motivo: 'Ticket cancelado en caja',
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error cancelando ticket');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: targetOrden.id,
                mesaNumero: targetOrden.mesa_numero ?? undefined,
              });
              await fetchPosState('live');
            }
          }
        },
        {
          tableLocks: targetOrden.mesa_numero ? [targetOrden.mesa_numero] : undefined,
          actionName: 'ANULAR_ORDEN_COMPLETA',
        }
      );
      return;
    }

    const cleanMotivo = String(cancelParams?.motivo || 'Ticket cancelado en caja').trim();
    const isAuditMode = cancelParams?.modoAutorizacion === 'CAJA_CON_AUDITORIA';
    const cleanPin = String(cancelParams?.supervisorPin || '').trim();
    const shouldPrint = isAuditMode || Boolean(cancelParams?.reenviarComanda);

    setCancelCommandedError(null);
    setBusyAction(true);
    try {
      let res: Record<string, unknown> = {};
      await enqueueOrderMutation(
        targetOrden.id,
        async () => {
          res = await executePosAction('ANULAR_ORDEN_COMPLETA', {
            orden_id:
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrden.id) || targetId,
            motivo: cleanMotivo,
            ...(cancelParams?.motivoCodigo ? { motivo_codigo: cancelParams.motivoCodigo } : {}),
            ...(cancelParams?.modoAutorizacion
              ? { modo_autorizacion: cancelParams.modoAutorizacion }
              : {}),
            ...(cleanPin ? { supervisor_pin: cleanPin } : {}),
            usuario: cajeroNombre,
          });
        },
        {
          tableLocks: targetOrden.mesa_numero ? [targetOrden.mesa_numero] : undefined,
          actionName: 'ANULAR_ORDEN_COMPLETA',
        }
      );
      intentStoreRef?.current?.markOrderDeleted(targetOrden.id, 'CANCELLED');
      if (targetOrden.mesa_numero) {
        intentStoreRef?.current?.recordMesaPatch(targetOrden.mesa_numero, {
          estado: 'LIBRE',
          orden_activa_id: null,
          mesero_actual: null,
          orden_activa: null,
        });
      }

      if (shouldPrint) {
        await safePrintTicket(
          {
            titulo: 'ANULACIÓN DE COMANDA',
            subtitulo: 'TICKET COMPLETO ANULADO',
            consecutivo: targetOrden.consecutivo,
            fecha: new Date().toLocaleString('es-CO'),
            caja: cajaNombre,
            cajero: cajeroNombre,
            mesero: targetOrden.mesero_nombre || cajeroNombre,
            canal: targetOrden.canal_venta,
            mesaNumero: targetOrden.mesa_numero,
            clienteNombre: targetOrden.cliente_nombre,
            items: commandedItems.map((it) => ({
              nombre: `CANCELADO: ${it.nombre_producto}`,
              cantidad: it.cantidad,
              precioUnitario: 0,
              subtotal: 0,
              notas: `Motivo: ${cleanMotivo}`,
            })),
            subtotal: 0,
            total: 0,
          },
          'COCINA'
        );
      }

      if (res?.lan || res?.offline) {
        setOrdenes((prev) =>
          prev.map((o) =>
            o.id === targetOrden.id || o.id === targetId
              ? { ...o, estado: 'ANULADA' }
              : o
          )
        );
        setMesas((prev) =>
          cancelOptimisticUncommandedOrder(ordenes, prev, targetOrden.id).mesas
        );
      }
      setShowCancelarTicketModal(false);
      activeOrdenIdSyncRef.current = null;
      setOrdenActivaId(null);
      setSelectedItemId(null);
      onSetNavZone?.('SEARCH');
      if (!res?.lan && !res?.offline) {
        await fetchPosState('live');
      }
      focusCapture();
      notify('ok', `Ticket ${getOrdenTabLabel(targetOrden)} cancelado.`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error cancelando ticket';
      setCancelCommandedError(msg);
      notify('err', msg);
    } finally {
      setMandatoryWaitLabel(null);
      setBusyAction(false);
    }
  }, [
    activeOrdenIdSyncRef,
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    mesas,
    notify,
    onSetNavZone,
    optimisticOrderIdMapRef,
    ordenActiva,
    ordenes,
    setBusyAction,
    setMandatoryWaitLabel,
    setMesas,
    setOrdenActivaId,
    setOrdenes,
    setSelectedItemId,
    setShowCancelarTicketModal,
  ]);

  const handleEliminarTicket = useCallback(() => {
    if (!canMutateTicket) return;
    if (!ordenActiva) return;
    setShowCancelarTicketModal(true);
  }, [canMutateTicket, ordenActiva, setShowCancelarTicketModal]);

  const handleEnviarComanda = useCallback(
    (
      forceResend = false,
      options?: { notaGeneral?: string; idempotencyKey?: string; onSettled?: () => void }
    ) => {
      if (!ordenActiva) {
        options?.onSettled?.();
        return;
      }
      const pendientes = itemsActivos.filter(
        (i) => i.estado_comanda === 'PENDIENTE' && doesOrderItemRequireComanda(i)
      );
      const allComandables = itemsActivos.filter((i) => doesOrderItemRequireComanda(i));
      if (pendientes.length === 0 && !forceResend) {
        options?.onSettled?.();
        if (itemsActivos.length === 0) {
          notify('err', 'No hay productos en este ticket para enviar a cocina.');
          return;
        }
        if (allComandables.length === 0) {
          notify('ok', 'Estos productos no requieren comanda en cocina.');
          return;
        }
        onSetReenviarComandaFocusBtn?.('CONFIRM');
        setShowReenviarComandaModal(true);
        return;
      }

      const snapshotOrden = ordenActiva;
      const targetOrdenId = snapshotOrden.id;
      const cleanNotaGeneral =
        options?.notaGeneral !== undefined
          ? options.notaGeneral.trim()
          : (snapshotOrden.observaciones || '').trim();
      const idempotencyKey = options?.idempotencyKey;

      if (pendientes.length > 0) {
        intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
          estado_cocina: 'NUEVO',
          ...(options?.notaGeneral !== undefined ? { observaciones: cleanNotaGeneral } : {}),
        });
        for (const pItem of pendientes) {
          intentStoreRef?.current?.recordItemPatch(targetOrdenId, pItem.id, {
            estado_comanda: 'COMANDADO',
            estado_kds: 'NUEVO',
          });
        }
        setOrdenes((prev) => {
          const marked = markOptimisticOrderCommanded(prev, targetOrdenId);
          if (options?.notaGeneral === undefined) return marked;
          return marked.map((ord) =>
            ord.id === targetOrdenId ? { ...ord, observaciones: cleanNotaGeneral } : ord
          );
        });
        focusCapture();
        notify('ok', `Comanda enviada (${pendientes.length} ítems).`);

        enqueueThermalPrintJob(`Comanda ${snapshotOrden.consecutivo}`, () =>
          safePrintTicket(
            buildKitchenComandaThermalTicket({
              orden: snapshotOrden,
              items: pendientes,
              cajaNombre,
              cajeroNombre,
              notaGeneral:
                options?.notaGeneral !== undefined
                  ? cleanNotaGeneral
                  : snapshotOrden.observaciones || null,
            }),
            'COCINA'
          )
        );

        void enqueueOrderMutation(
          targetOrdenId,
          async () => {
            try {
              const payload: Record<string, unknown> = {
                orden_id:
                  intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                  optimisticOrderIdMapRef.current[targetOrdenId] ||
                  targetOrdenId,
              };
              if (idempotencyKey) payload.idempotency_key = idempotencyKey;
              if (options?.notaGeneral !== undefined) payload.nota_general = cleanNotaGeneral;
              await executePosAction('ENVIAR_COMANDA', payload);
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error enviando comanda');
              if (isDefinitive4xxError(e)) {
                intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: targetOrdenId });
                await fetchPosState('live');
              }
            } finally {
              options?.onSettled?.();
            }
          },
          { actionName: 'ENVIAR_COMANDA' }
        );
      } else {
        setShowReenviarComandaModal(false);
        focusCapture();
        notify('ok', `Comanda reenviada a cocina (${itemsActivos.length} ítems).`);
        enqueueThermalPrintJob(`Reenvío ${snapshotOrden.consecutivo}`, () =>
          safePrintTicket(
            buildKitchenComandaThermalTicket({
              orden: snapshotOrden,
              items: allComandables,
              cajaNombre,
              cajeroNombre,
              isResend: true,
              notaGeneral: snapshotOrden.observaciones || null,
            }),
            'COCINA'
          )
        );
        options?.onSettled?.();
      }
    },
    [
      cajaNombre,
      cajeroNombre,
      doesOrderItemRequireComanda,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      itemsActivos,
      notify,
      onSetReenviarComandaFocusBtn,
      optimisticOrderIdMapRef,
      ordenActiva,
      safePrintTicket,
      setOrdenes,
      setShowReenviarComandaModal,
    ]
  );

  const handleImprimirPrecuenta = useCallback(() => {
    if (!ordenActiva) return;
    const snapshotOrden = ordenActiva;
    const targetOrdenId = snapshotOrden.id;
    const next = markOptimisticOrderPrecuenta(ordenes, mesas, targetOrdenId);
    intentStoreRef?.current?.recordOrderPatch(targetOrdenId, { estado: 'PRECUENTA' });
    if (snapshotOrden.mesa_numero) {
      intentStoreRef?.current?.recordMesaPatch(snapshotOrden.mesa_numero, { estado: 'PRECUENTA_IMPRESA' });
    }
    setOrdenes(next.ordenes);
    setMesas(next.mesas);
    focusCapture();
    notify('ok', 'Precuenta enviada a impresora (sin propina).');

    const devueltosComandados = (snapshotOrden.items || []).filter(
      (it) =>
        it.estado_comanda === 'ANULADO' &&
        (Boolean(it.comandado_at) || it.estado_kds === 'CANCELADO')
    );

    enqueueThermalPrintJob(`Precuenta ${snapshotOrden.consecutivo}`, () =>
      safePrintTicket(
        buildPrecuentaThermalTicket({
          orden: snapshotOrden,
          itemsActivos,
          devueltosComandados,
          prodTarifaMap,
          cajaNombre,
          cajeroNombre,
        }),
        'PRECUENTA'
      )
    );

    void enqueueOrderMutation(
      targetOrdenId,
      async () => {
        try {
          await executePosAction('IMPRIMIR_PRECUENTA', {
            orden_id:
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error registrando precuenta');
          if (isDefinitive4xxError(e)) {
            intentStoreRef?.current?.rollbackIntentOn4xx({
              orderId: targetOrdenId,
              mesaNumero: snapshotOrden.mesa_numero ?? undefined,
            });
            await fetchPosState('live');
          }
        }
      },
      { actionName: 'IMPRIMIR_PRECUENTA' }
    );
  }, [
    cajaNombre,
    cajeroNombre,
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    itemsActivos,
    mesas,
    notify,
    optimisticOrderIdMapRef,
    ordenActiva,
    ordenes,
    prodTarifaMap,
    safePrintTicket,
    setMesas,
    setOrdenes,
  ]);

  const abrirModalCobroDirecto = useCallback(() => {
    if (isComanderoMode) {
      notify('err', 'Esta terminal es Comandero de Salón y no puede cobrar cuentas.');
      return;
    }
    if (!ordenActiva || itemsActivos.length === 0) {
      notify('err', 'Agrega al menos un artículo antes de cobrar.');
      return;
    }
    const localLock = evaluateCheckoutLock(ordenActiva, cajaNombre);
    if (!localLock.ok) {
      notify('err', localLock.error || 'Esta cuenta está siendo cobrada en otra caja.');
      return;
    }
    setShowCobroModal(true);
    const targetOrdenId = optimisticOrderIdMapRef.current[ordenActiva.id] || ordenActiva.id;
    void executePosAction('BLOQUEAR_ORDEN_COBRO', { orden_id: targetOrdenId }).catch((e: unknown) => {
      setShowCobroModal(false);
      notify('err', e instanceof Error ? e.message : 'Cuenta bloqueada por otra caja.');
      void fetchPosState('live');
    });
  }, [
    cajaNombre,
    executePosAction,
    fetchPosState,
    isComanderoMode,
    itemsActivos.length,
    notify,
    optimisticOrderIdMapRef,
    ordenActiva,
    setShowCobroModal,
  ]);

  const abrirModalCobro = useCallback(() => {
    if (isComanderoMode) {
      notify('err', 'Esta terminal es Comandero de Salón y no puede cobrar cuentas.');
      return;
    }
    if (!ordenActiva || itemsActivos.length === 0) {
      notify('err', 'Agrega al menos un artículo antes de cobrar.');
      return;
    }
    const localLock = evaluateCheckoutLock(ordenActiva, cajaNombre);
    if (!localLock.ok) {
      notify('err', localLock.error || 'Esta cuenta está siendo cobrada en otra caja.');
      return;
    }
    if (
      ordenActiva.canal_venta === 'DOMICILIO' &&
      ordenActiva.estado_domicilio !== 'EN_DOMICILIO_POR_COBRAR' &&
      setShowDomicilioChargeModeModal
    ) {
      setShowDomicilioChargeModeModal(true);
      return;
    }
    abrirModalCobroDirecto();
  }, [
    abrirModalCobroDirecto,
    cajaNombre,
    isComanderoMode,
    itemsActivos.length,
    notify,
    ordenActiva,
    setShowDomicilioChargeModeModal,
  ]);

  const printComprobanteDomicilio = useCallback(
    (ordenTarget: PosOrden) => {
      const itemsOrd = (ordenTarget.items || []).filter((it) => it.estado_comanda !== 'ANULADO');
      const domCost = Math.max(0, Math.round(Number(ordenTarget.costo_domicilio || 0)));
      const desc = Math.max(0, Math.round(Number(ordenTarget.descuento || 0)));
      const disc = calcularDiscriminacionImpoconsumo({
        items: itemsOrd.map((it) => ({
          subtotal: Number(it.subtotal || 0),
          tarifaImpoconsumo: Number(it.tarifa_impuesto ?? 8),
        })),
        descuento: desc,
        costoDomicilio: domCost,
        propina: 0,
      });
      const roundedCash = roundToColombianCash50(disc.totalFinal).rounded;
      const ticketData: ThermalTicketData = {
        titulo: 'ORDEN DE DESPACHO',
        subtitulo: '*** COBRO CONTRAENTREGA (PENDIENTE EN CAJA) ***',
        consecutivo: ordenTarget.consecutivo,
        fecha: new Date().toLocaleString('es-CO'),
        caja: cajaNombre,
        cajero: cajeroNombre,
        canal: 'DOMICILIO',
        clienteNombre: ordenTarget.cliente_nombre || undefined,
        clienteTelefono: ordenTarget.cliente_telefono || undefined,
        clienteDireccion: ordenTarget.cliente_direccion || undefined,
        domiciliarioNombre: ordenTarget.domiciliario_nombre || undefined,
        notaGeneral: ordenTarget.observaciones || undefined,
        items: itemsOrd.map((it) => ({
          nombre: it.nombre_producto,
          cantidad: Number(it.cantidad || 1),
          precioUnitario: Number(it.precio_unitario || 0),
          subtotal: Number(it.subtotal || 0),
          nota: it.notas_comanda || undefined,
          componentes: it.componentes_compuesto || undefined,
        })),
        subtotal: Math.max(0, Math.round(Number(ordenTarget.subtotal_bruto || 0))),
        descuento: desc,
        costoDomicilio: domCost,
        total: disc.totalFinal,
        resumenImpoconsumo: {
          baseGravable8: disc.baseGravable8,
          impoconsumo8: disc.impoconsumo8,
          excluido0: disc.excluido0,
          propina0: 0,
        },
        footer: `TOTAL A COBRAR (Ef. red. $50): $${roundedCash.toLocaleString('es-CO')} · NO ES FACTURA`,
      };
      // Contraentrega jamás abre el cajón RJ11
      enqueueThermalPrintJob(`Domicilio ${ordenTarget.consecutivo}`, () => safePrintTicket(ticketData));
    },
    [cajaNombre, cajeroNombre, safePrintTicket]
  );

  const handleDespacharContraentrega = useCallback(
    (ordenOverride?: PosOrden) => {
      const target = ordenOverride || ordenActiva;
      if (!target) return;
      const nom = String(target.cliente_nombre || '').trim();
      const tel = String(target.cliente_telefono || '').trim();
      const dir = String(target.cliente_direccion || '').trim();
      if (!nom || !tel || !dir) {
        setShowDomicilioChargeModeModal?.(false);
        setDomNombre(nom);
        setDomTelefono(tel);
        setDomDireccion(dir);
        setDomCostoEnvio(Math.max(0, Number(target.costo_domicilio || 0)));
        setDomRepartidor(target.domiciliario_nombre || '');
        setDomModoConversion(false);
        setDomModoEdicion(true);
        setShowDomicilioModal(true);
        notify('err', 'Completa nombre, teléfono y dirección antes de despachar contraentrega.');
        return;
      }

      const targetOrdenId = target.id;
      const nextOrden: PosOrden = {
        ...target,
        estado: 'PRECUENTA',
        estado_domicilio: 'EN_DOMICILIO_POR_COBRAR',
        precuenta_impresa_veces: Number(target.precuenta_impresa_veces || 0) + 1,
      };
      setShowDomicilioChargeModeModal?.(false);
      setOrdenes((prev) => prev.map((o) => (o.id === targetOrdenId ? nextOrden : o)));
      // Jamás llamar openCashDrawer() en despacho contraentrega
      printComprobanteDomicilio(nextOrden);
      notify('ok', `Domicilio ${target.consecutivo} despachado contraentrega (pendiente en caja).`);

      enqueueOrderMutation(targetOrdenId, async () => {
        try {
          await executePosAction('DESPACHAR_DOMICILIO_CONTRAENTREGA', {
            orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error despachando contraentrega');
          await fetchPosState('live');
        }
      });
    },
    [
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      printComprobanteDomicilio,
      setDomCostoEnvio,
      setDomDireccion,
      setDomModoConversion,
      setDomModoEdicion,
      setDomNombre,
      setDomRepartidor,
      setDomTelefono,
      setOrdenes,
      setShowDomicilioChargeModeModal,
      setShowDomicilioModal,
    ]
  );

  const cerrarModalCobro = useCallback(() => {
    setShowCobroModal(false);
    if (ordenActiva?.id && !isComanderoMode) {
      const targetOrdenId = optimisticOrderIdMapRef.current[ordenActiva.id] || ordenActiva.id;
      void executePosAction('LIBERAR_ORDEN_COBRO', { orden_id: targetOrdenId }).catch(() => {});
    }
  }, [executePosAction, isComanderoMode, optimisticOrderIdMapRef, ordenActiva?.id, setShowCobroModal]);

  useEffect(() => {
    if (!showCobroModal || !ordenActiva?.id || isComanderoMode) return;
    const targetOrdenId = optimisticOrderIdMapRef.current[ordenActiva.id] || ordenActiva.id;
    const t = setInterval(() => {
      void executePosAction('BLOQUEAR_ORDEN_COBRO', { orden_id: targetOrdenId }).catch(() => {});
    }, 30000);
    return () => clearInterval(t);
  }, [executePosAction, isComanderoMode, optimisticOrderIdMapRef, ordenActiva?.id, showCobroModal]);

  const executeConfirmarCobro = useCallback(
    async (payload: ConfirmarCobroPayload) => {
      if (!ordenActiva) return;
      const isConsumo = payload.metodo_pago === 'CONSUMO_INTERNO';
      const totalFinal = isConsumo
        ? Number(ordenActiva.subtotal_bruto || 0)
        : Math.max(
            0,
            Number(ordenActiva.subtotal_bruto || 0) +
              Number(ordenActiva.costo_domicilio || 0)
          );
      const cambioEntregado = isConsumo
        ? 0
        : Math.max(0, payload.efectivo_recibido - payload.pago_efectivo);

      const resolvedOrdenId = optimisticOrderIdMapRef.current[ordenActiva.id] || ordenActiva.id;

      setBusyAction(true);
      setMandatoryWaitLabel('Registrando cobro atómico y liberando mesa...');
      try {
        const res = await executePosAction('FACTURAR_ORDEN', {
          orden_id: resolvedOrdenId,
          metodo_pago: payload.metodo_pago,
          pago_efectivo: payload.pago_efectivo,
          pago_datafono: payload.pago_datafono,
          pago_transferencia: payload.pago_transferencia,
          pago_credito: payload.pago_credito,
          comision_tarjeta: payload.comision_tarjeta,
          cliente_id: payload.cliente_id || ordenActiva.cliente_id || null,
          cliente_nombre: payload.cliente_nombre || ordenActiva.cliente_nombre,
          cliente_telefono: payload.cliente_telefono || ordenActiva.cliente_telefono,
          area_consumo: payload.area_consumo,
          propina: 0,
          descuento: 0,
          efectivo_recibido: payload.efectivo_recibido,
          pagos_detalle: payload.pagos_detalle,
          mantener_mesa_ocupada: payload.mantener_mesa_ocupada,
          motivo_ocupacion_post_pago: payload.motivo_ocupacion_post_pago,
        });

        const returnedOrden = res?.orden as PosOrden | undefined;
        const finalConsecutivo = returnedOrden?.consecutivo || ordenActiva.consecutivo;

        const posCfg = loadElianaPosConfig();
        const docPagoTitulo = posCfg.facturacionElectronicaDianActiva
          ? 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS'
          : 'COMPROBANTE DE PAGO';
        const ticketData: ThermalTicketData = {
          titulo: isConsumo ? 'VALE DE CONSUMO INTERNO' : docPagoTitulo,
          subtitulo: isConsumo ? `SIN COBRO EN CAJA (${payload.area_consumo})` : undefined,
          consecutivo: finalConsecutivo,
          fecha: new Date().toLocaleString('es-CO'),
          caja: cajaNombre,
          cajero: cajeroNombre,
          mesero: ordenActiva.mesero_nombre || (ordenActiva.canal_venta === 'SALON_MESA' ? cajeroNombre : null),
          canal: ordenActiva.canal_venta,
          mesaNumero: ordenActiva.mesa_numero,
          clienteNombre: payload.cliente_nombre || ordenActiva.cliente_nombre,
          clienteTelefono: payload.cliente_telefono || ordenActiva.cliente_telefono,
          clienteDireccion: ordenActiva.cliente_direccion,
          domiciliarioNombre: ordenActiva.domiciliario_nombre,
          notaGeneral: stripSplitParentTag(ordenActiva.observaciones) || null,
          items: itemsActivos.map((it) => ({
            nombre: it.nombre_producto,
            cantidad: it.cantidad,
            precioUnitario: it.precio_unitario,
            subtotal: it.subtotal,
            tarifaImpoconsumo: it.tarifa_impuesto ?? (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
            notas: it.notas_comanda,
            componentesCompuesto: it.componentes_compuesto,
          })),
          subtotal: ordenActiva.subtotal_bruto,
          descuento: 0,
          propina: 0,
          costoDomicilio: ordenActiva.costo_domicilio,
          total: totalFinal,
          metodoPago: isConsumo ? 'CONSUMO INTERNO ($0 EN CAJA)' : payload.metodo_pago,
          pagoEfectivo: isConsumo ? 0 : payload.pago_efectivo,
          pagoDatafono: isConsumo ? 0 : payload.pago_datafono,
          pagoTransferencia: isConsumo ? 0 : payload.pago_transferencia,
          pagoCredito: isConsumo ? 0 : payload.pago_credito,
          efectivoRecibido: payload.pago_efectivo > 0 ? payload.efectivo_recibido : undefined,
          cambio: payload.pago_efectivo > 0 ? cambioEntregado : undefined,
          footer: isConsumo ? 'Firma Beneficiario: ___________________' : undefined,
        };

        if (!isConsumo) {
          const memory: LastPaymentMemory = {
            total: totalFinal,
            pagoCon: payload.efectivo_recibido || totalFinal,
            cambio: cambioEntregado,
            consecutivo: finalConsecutivo,
            ticketData,
          };
          setLastPayment(memory);
          setTimeout(() => {
            try {
              localStorage.setItem(lastPaymentStorageKey, JSON.stringify(memory));
            } catch {}
          }, 0);
        }

        const closedOrderId = ordenActiva.id;
        const closedConsecutivo = finalConsecutivo;
        const snapshotOrdenForTables = ordenActiva;
        setShowCobroModal(false);
        activeOrdenIdSyncRef.current = null;
        setOrdenActivaId(null);
        setOrdenes((prev) =>
          prev.map((o) =>
            o.id === closedOrderId
              ? {
                  ...o,
                  consecutivo: finalConsecutivo,
                  estado: 'FACTURADA',
                  estado_domicilio:
                    o.canal_venta === 'DOMICILIO' ? 'ENTREGADO' : o.estado_domicilio,
                  metodo_pago: payload.metodo_pago,
                  pago_efectivo: isConsumo ? 0 : payload.pago_efectivo,
                  pago_datafono: isConsumo ? 0 : payload.pago_datafono,
                  pago_transferencia: isConsumo ? 0 : payload.pago_transferencia,
                  pago_credito: isConsumo ? 0 : payload.pago_credito,
                  cliente_id: payload.cliente_id || o.cliente_id || null,
                  cliente_nombre: payload.cliente_nombre || o.cliente_nombre,
                  cliente_telefono: payload.cliente_telefono || o.cliente_telefono,
                  pagos_detalle: isConsumo ? [] : payload.pagos_detalle,
                  gran_total: totalFinal,
                }
              : o
          )
        );
        if (!isConsumo && Number(payload.pago_credito || 0) > 0) {
          onCreditOrderInvoiced?.({
            orden_id: String(returnedOrden?.id || resolvedOrdenId || closedOrderId),
            orden_consecutivo: closedConsecutivo,
            cliente_id: payload.cliente_id || ordenActiva.cliente_id || null,
            cliente_nombre: (payload.cliente_nombre || ordenActiva.cliente_nombre || '').trim(),
            cliente_telefono: (payload.cliente_telefono || ordenActiva.cliente_telefono || '').trim(),
            monto_credito: Math.max(0, Math.round(Number(payload.pago_credito || 0))),
            fecha: returnedOrden?.fecha || ordenActiva.fecha,
            caja_nombre: cajaNombre,
            cajero_nombre: cajeroNombre,
            is_offline_or_lan: Boolean(res?.lan || res?.offline),
          });
        }
        setMesas((prev) => {
          const boundTableNums = new Set(getOrdenMesaNumeros(snapshotOrdenForTables, prev));
          return prev.map((m) =>
            m.orden_activa_id === closedOrderId || boundTableNums.has(m.numero)
              ? payload.mantener_mesa_ocupada
                ? {
                    ...m,
                    estado: 'LIBRE',
                    orden_activa_id: null,
                    abierta_at: null,
                    orden_activa: null,
                    estado_manual: 'OCUPADA_PAGADA',
                    motivo_estado:
                      payload.motivo_ocupacion_post_pago ||
                      'Pagó por adelantado — consumiendo en mesa',
                    estado_manual_por: cajeroNombre,
                    estado_manual_at: new Date().toISOString(),
                    mesero_actual: snapshotOrdenForTables.mesero_nombre || m.mesero_actual || cajeroNombre,
                  }
                : {
                    ...m,
                    estado: 'LIBRE',
                    orden_activa_id: null,
                    mesero_actual: null,
                    abierta_at: null,
                    estado_manual: null,
                    motivo_estado: null,
                    estado_manual_por: null,
                    estado_manual_at: null,
                    orden_activa: null,
                  }
              : m
          );
        });
        focusCapture();
        notify(
          'ok',
          isConsumo
            ? `Consumo interno registrado (${totalFinal}) sin cobro en caja.`
            : `Factura ${closedConsecutivo} cobrada.`
        );

        const incluyeEfectivo = !isConsumo && Number(payload.pago_efectivo || 0) > 0;
        if (incluyeEfectivo) {
          void (openCheckoutCashDrawer ? openCheckoutCashDrawer() : openCashDrawer()).catch(
            () => undefined
          );
        }
        enqueueThermalPrintJob(`Factura ${closedConsecutivo}`, () => safePrintTicket(ticketData));
        scheduleDebouncedLiveSync();
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error procesando orden');
      } finally {
        setMandatoryWaitLabel(null);
        setBusyAction(false);
      }
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      executePosAction,
      focusCapture,
      itemsActivos,
      lastPaymentStorageKey,
      notify,
      optimisticOrderIdMapRef,
      onCreditOrderInvoiced,
      openCheckoutCashDrawer,
      ordenActiva,
      prodTarifaMap,
      safePrintTicket,
      scheduleDebouncedLiveSync,
      setBusyAction,
      setLastPayment,
      setMandatoryWaitLabel,
      setMesas,
      setOrdenActivaId,
      setOrdenes,
      setShowCobroModal,
    ]
  );

  const executeConfirmarCobroSubcuenta = useCallback(
    async (payload: ConfirmarCobroSubcuentaPayload): Promise<boolean> => {
      if (!ordenActiva) return false;
      const parentOrderId = ordenActiva.id;
      const resolvedParentId = optimisticOrderIdMapRef.current[parentOrderId] || parentOrderId;
      const subOrdenId = generatePosUuid();

      const itemById = new Map<string, PosOrdenItem>();
      for (const it of itemsActivos) {
        itemById.set(it.id, it);
      }

      const selectionsWithIds: SplitItemSelection[] = (payload.selections || []).map((sel) => {
        const srcItem = itemById.get(sel.item_id);
        const origQty = Number(srcItem?.cantidad || 0);
        const isPartialUnitSplit =
          Number.isInteger(origQty) && origQty > 1 && Number(sel.cantidad) < origQty;
        return isPartialUnitSplit
          ? {
              item_id: sel.item_id,
              cantidad: sel.cantidad,
              new_item_id: generatePosUuid(),
            }
          : {
              item_id: sel.item_id,
              cantidad: sel.cantidad,
            };
      });

      const resolvedSesionCajaId = sesionCajaId || ordenActiva.sesion_caja_id || null;
      const cleanNota = stripSplitParentTag(payload.nota || '');

      setBusyAction(true);
      setMandatoryWaitLabel('Facturando subcuenta independiente...');
      try {
        const res = await executePosAction('FACTURAR_SUBCUENTA_ORDEN', {
          orden_origen_id: resolvedParentId,
          sub_orden_id: subOrdenId,
          selections: selectionsWithIds,
          metodo_pago: payload.metodo_pago,
          pago_efectivo: payload.pago_efectivo,
          pago_datafono: payload.pago_datafono,
          pago_transferencia: payload.pago_transferencia,
          pago_credito: payload.pago_credito,
          comision_tarjeta: payload.comision_tarjeta,
          recibido: payload.efectivo_recibido,
          efectivo_recibido: payload.efectivo_recibido,
          cambio: payload.cambio_entregado,
          cliente_id: payload.cliente_id || ordenActiva.cliente_id || null,
          cliente_nombre: payload.cliente_nombre || ordenActiva.cliente_nombre || '',
          cliente_telefono: payload.cliente_telefono || ordenActiva.cliente_telefono || '',
          observaciones: cleanNota,
          propina: 0,
          descuento: 0,
          sesion_caja_id: resolvedSesionCajaId,
          caja_nombre: cajaNombre,
        });

        const serverChild = res?.orden as PosOrden | undefined;
        const serverParent = res?.orden_padre as PosOrden | undefined;
        const provisionalConsecutivo = serverChild?.consecutivo || ordenActiva.consecutivo;

        const { updatedParent: localUpdatedParent, childOrder: localChildOrder } =
          applyLocalSplitToParentAndCreateChild({
            parentOrder: ordenActiva,
            subOrdenId,
            selections: selectionsWithIds,
            consecutivoChild: provisionalConsecutivo,
            metodoPago: payload.metodo_pago,
            pagoEfectivo: payload.pago_efectivo,
            pagoDatafono: payload.pago_datafono,
            pagoTransferencia: payload.pago_transferencia,
            pagoCredito: payload.pago_credito,
            efectivoRecibido: payload.efectivo_recibido,
            cambioEntregado: payload.cambio_entregado,
            nota: cleanNota,
            clienteId: payload.cliente_id || ordenActiva.cliente_id || null,
            clienteNombre: payload.cliente_nombre || ordenActiva.cliente_nombre || null,
            clienteTelefono: payload.cliente_telefono || ordenActiva.cliente_telefono || null,
            cajeroNombre,
            cajaId: cajaId ?? ordenActiva.caja_id ?? null,
            cajaNombre,
            sesionCajaId: resolvedSesionCajaId,
          });

        const finalParent: PosOrden = serverParent
          ? {
              ...localUpdatedParent,
              ...serverParent,
              id: parentOrderId,
              estado:
                serverParent.estado && serverParent.estado !== 'FACTURADA'
                  ? serverParent.estado
                  : ordenActiva.estado,
              items:
                Array.isArray(serverParent.items) && serverParent.items.length > 0
                  ? serverParent.items
                  : localUpdatedParent.items,
            }
          : localUpdatedParent;

        const rawChildId = serverChild?.id ? String(serverChild.id) : subOrdenId;
        const childObsWithParent = buildSplitChildObservaciones(
          parentOrderId,
          serverChild?.observaciones || cleanNota
        );
        const finalChild: PosOrden = serverChild
          ? {
              ...localChildOrder,
              ...serverChild,
              id: rawChildId,
              estado: 'FACTURADA',
              estado_cocina: 'ENTREGADO',
              observaciones: childObsWithParent,
              items:
                Array.isArray(serverChild.items) && serverChild.items.length > 0
                  ? serverChild.items
                  : localChildOrder.items,
            }
          : {
              ...localChildOrder,
              observaciones: childObsWithParent,
            };

        if (lastOrderMutationAtRef) {
          lastOrderMutationAtRef.current = Date.now();
        }
        if (rawChildId !== subOrdenId) {
          optimisticOrderIdMapRef.current[subOrdenId] = rawChildId;
          intentStoreRef?.current?.registerIdAlias(subOrdenId, rawChildId, 'ORDER');
        }
        intentStoreRef?.current?.recordPendingCreatedOrder(finalChild);
        intentStoreRef?.current?.recordOrderPatch(parentOrderId, {
          items: finalParent.items,
          subtotal_bruto: finalParent.subtotal_bruto,
          gran_total: finalParent.gran_total,
          updated_at: finalParent.updated_at,
        });

        // Actualizar ordenes al instante: O_parent sigue ABIERTA/PRECUENTA y O_child entra FACTURADA.
        // NO se cierra ordenActivaId, NO se cierra el modal de cobro y NO se liberan mesas.
        setOrdenes((prev) => {
          const withoutChild = prev.filter((o) => o.id !== finalChild.id && o.id !== subOrdenId);
          const patched = withoutChild.map((o) => (o.id === parentOrderId ? finalParent : o));
          return [finalChild, ...patched];
        });

        if (Number(payload.pago_credito || 0) > 0) {
          onCreditOrderInvoiced?.({
            orden_id: String(finalChild.id),
            orden_consecutivo: finalChild.consecutivo,
            cliente_id: payload.cliente_id || finalChild.cliente_id || null,
            cliente_nombre: (payload.cliente_nombre || finalChild.cliente_nombre || '').trim(),
            cliente_telefono: (payload.cliente_telefono || finalChild.cliente_telefono || '').trim(),
            monto_credito: Math.max(0, Math.round(Number(payload.pago_credito || 0))),
            fecha: finalChild.fecha,
            caja_nombre: cajaNombre,
            cajero_nombre: cajeroNombre,
            is_offline_or_lan: Boolean(res?.lan || res?.offline),
          });
        }

        const posCfg = loadElianaPosConfig();
        const docPagoTitulo = posCfg.facturacionElectronicaDianActiva
          ? 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS'
          : 'COMPROBANTE DE PAGO';
        const childTicketItems = (finalChild.items || []).filter(
          (it) => it.estado_comanda !== 'ANULADO'
        );
        const childTotal = Math.round(Number(finalChild.gran_total || 0));
        const cambioEntregado =
          payload.pago_efectivo > 0
            ? Math.max(0, Math.round(Number(payload.efectivo_recibido || 0)) - Math.round(Number(payload.pago_efectivo || 0)))
            : 0;

        const ticketData: ThermalTicketData = {
          titulo: docPagoTitulo,
          consecutivo: finalChild.consecutivo,
          fecha: new Date().toLocaleString('es-CO'),
          caja: cajaNombre,
          cajero: cajeroNombre,
          mesero:
            finalChild.mesero_nombre ||
            ordenActiva.mesero_nombre ||
            (ordenActiva.canal_venta === 'SALON_MESA' ? cajeroNombre : null),
          canal: finalChild.canal_venta || ordenActiva.canal_venta,
          mesaNumero: finalChild.mesa_numero ?? ordenActiva.mesa_numero,
          clienteNombre: payload.cliente_nombre || finalChild.cliente_nombre,
          clienteTelefono: payload.cliente_telefono || finalChild.cliente_telefono,
          clienteDireccion: finalChild.cliente_direccion || ordenActiva.cliente_direccion,
          domiciliarioNombre: finalChild.domiciliario_nombre || ordenActiva.domiciliario_nombre,
          notaGeneral: stripSplitParentTag(cleanNota || finalChild.observaciones) || null,
          items: childTicketItems.map((it) => ({
            nombre: it.nombre_producto,
            cantidad: it.cantidad,
            precioUnitario: it.precio_unitario,
            subtotal: it.subtotal,
            tarifaImpoconsumo:
              it.tarifa_impuesto ??
              (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ??
              8,
            notas: it.notas_comanda,
            componentesCompuesto: it.componentes_compuesto,
          })),
          subtotal: Math.round(Number(finalChild.subtotal_bruto || childTotal)),
          descuento: 0,
          propina: 0,
          costoDomicilio: 0,
          total: childTotal,
          metodoPago: payload.metodo_pago,
          pagoEfectivo: payload.pago_efectivo,
          pagoDatafono: payload.pago_datafono,
          pagoTransferencia: payload.pago_transferencia,
          pagoCredito: payload.pago_credito,
          efectivoRecibido: payload.pago_efectivo > 0 ? payload.efectivo_recibido : undefined,
          cambio: payload.pago_efectivo > 0 ? cambioEntregado : undefined,
        };

        const memory: LastPaymentMemory = {
          total: childTotal,
          pagoCon: payload.efectivo_recibido || childTotal,
          cambio: cambioEntregado,
          consecutivo: finalChild.consecutivo,
          ticketData,
        };
        setLastPayment(memory);
        setTimeout(() => {
          try {
            localStorage.setItem(lastPaymentStorageKey, JSON.stringify(memory));
          } catch {}
        }, 0);

        focusCapture();
        notify('ok', `Subcuenta ${finalChild.consecutivo} cobrada. Mesa abierta con ítems restantes.`);
        if (Number(payload.pago_efectivo || 0) > 0) {
          void (openCheckoutCashDrawer ? openCheckoutCashDrawer() : openCashDrawer()).catch(
            () => undefined
          );
        }
        enqueueThermalPrintJob(`Subcuenta ${finalChild.consecutivo}`, () => safePrintTicket(ticketData));
        scheduleDebouncedLiveSync();
        return true;
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error facturando subcuenta');
        return false;
      } finally {
        setMandatoryWaitLabel(null);
        setBusyAction(false);
      }
    },
    [
      cajaId,
      cajaNombre,
      cajeroNombre,
      executePosAction,
      focusCapture,
      intentStoreRef,
      itemsActivos,
      lastOrderMutationAtRef,
      lastPaymentStorageKey,
      notify,
      onCreditOrderInvoiced,
      openCheckoutCashDrawer,
      optimisticOrderIdMapRef,
      ordenActiva,
      prodTarifaMap,
      safePrintTicket,
      scheduleDebouncedLiveSync,
      sesionCajaId,
      setBusyAction,
      setLastPayment,
      setMandatoryWaitLabel,
      setOrdenes,
    ]
  );

  const handleConfirmarCobroSubcuenta = useCallback(
    async (payload: ConfirmarCobroSubcuentaPayload): Promise<boolean> => {
      return executeConfirmarCobroSubcuenta(payload);
    },
    [executeConfirmarCobroSubcuenta]
  );

  const handleConfirmarCobro = useCallback(
    async (payload: ConfirmarCobroPayload) => {
      await executeConfirmarCobro(payload);
    },
    [executeConfirmarCobro]
  );

  const openAsignarMesaModal = useCallback(() => {
    const firstLibre = mesas.findIndex(
      (m) => m.estado === 'LIBRE' || (ordenActiva && m.orden_activa_id === ordenActiva.id)
    );
    onSetFocusedAsignarMesaIdx?.(firstLibre >= 0 ? firstLibre : 0);
    setShowAsignarMesaModal(true);
  }, [mesas, onSetFocusedAsignarMesaIdx, ordenActiva, setShowAsignarMesaModal]);

  const handleAsignarMesaSeleccionada = useCallback(
    (m: PosMesa) => {
      if (!ordenActiva) return;
      const libre = m.estado === 'LIBRE' || m.orden_activa_id === ordenActiva.id;
      if (!libre || busyAction) return;
      const targetOrdenId = ordenActiva.id;
      const next = moveOrChangeOptimisticOrderChannel({
        ordenes,
        mesas,
        ordenId: targetOrdenId,
        canalVenta: 'SALON_MESA',
        mesaNumero: m.numero,
        cajeroNombre,
      });
      const prevOccupiedNums = getOrdenMesaNumeros(ordenActiva, mesas);
      const tableLocks = Array.from(new Set([m.numero, ...prevOccupiedNums]));
      intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
        canal_venta: 'SALON_MESA',
        mesa_numero: m.numero,
        mesas_unidas: [m.numero],
      });
      intentStoreRef?.current?.recordMesaPatch(m.numero, {
        estado: 'OCUPADA',
        orden_activa_id: targetOrdenId,
      });
      for (const prevNum of prevOccupiedNums) {
        if (prevNum !== m.numero) {
          intentStoreRef?.current?.recordMesaPatch(prevNum, {
            estado: 'LIBRE',
            orden_activa_id: null,
            mesero_actual: null,
            orden_activa: null,
          });
        }
      }
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      setShowAsignarMesaModal(false);
      focusCapture();
      notify('ok', `Ticket asignado a ${m.nombre}.`);

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('CAMBIAR_CANAL_ORDEN', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              canal_venta: 'SALON_MESA',
              mesa_id: m.id,
              mesa_numero: m.numero,
            });
          } catch (err: unknown) {
            notify('err', err instanceof Error ? err.message : 'Error asignando mesa');
            if (isDefinitive4xxError(err)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: targetOrdenId,
                mesaNumero: m.numero,
              });
              await fetchPosState('live');
            }
          }
        },
        { tableLocks, actionName: 'CAMBIAR_CANAL_ORDEN' }
      );
    },
    [
      busyAction,
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      mesas,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      ordenes,
      setMesas,
      setOrdenes,
      setShowAsignarMesaModal,
    ]
  );

  const handleDesasignarAMostrador = useCallback(() => {
    if (!ordenActiva || busyAction) return;
    if (ordenActiva.canal_venta === 'MOSTRADOR_LLEVAR') {
      notify('ok', 'El ticket ya se encuentra en Mostrador.');
      return;
    }
    const eraDom = ordenActiva.canal_venta === 'DOMICILIO';
    const targetOrdenId = ordenActiva.id;
    const next = moveOrChangeOptimisticOrderChannel({
      ordenes,
      mesas,
      ordenId: targetOrdenId,
      canalVenta: 'MOSTRADOR_LLEVAR',
      cajeroNombre,
    });
    const prevMesaNum = ordenActiva.mesa_numero;
    intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
      canal_venta: 'MOSTRADOR_LLEVAR',
      mesa_numero: null,
    });
    if (prevMesaNum) {
      intentStoreRef?.current?.recordMesaPatch(prevMesaNum, {
        estado: 'LIBRE',
        orden_activa_id: null,
        mesero_actual: null,
        orden_activa: null,
      });
    }
    setOrdenes(next.ordenes);
    setMesas(next.mesas);
    focusCapture();
    notify(
      'ok',
      eraDom
        ? 'Domicilio desasignado: el ticket pasó a Mostrador.'
        : 'Mesa desasignada: el ticket pasó a Mostrador.'
    );

    void enqueueOrderMutation(
      targetOrdenId,
      async () => {
        try {
          await executePosAction('CAMBIAR_CANAL_ORDEN', {
            orden_id:
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId,
            canal_venta: 'MOSTRADOR_LLEVAR',
          });
        } catch (err: unknown) {
          notify('err', err instanceof Error ? err.message : 'Error desasignando a Mostrador');
          if (isDefinitive4xxError(err)) {
            intentStoreRef?.current?.rollbackIntentOn4xx({
              orderId: targetOrdenId,
              mesaNumero: prevMesaNum ?? undefined,
            });
            await fetchPosState('live');
          }
        }
      },
      {
        tableLocks: prevMesaNum ? [prevMesaNum] : undefined,
        actionName: 'CAMBIAR_CANAL_ORDEN',
      }
    );
  }, [
    busyAction,
    cajeroNombre,
    enqueueOrderMutation,
    executePosAction,
    fetchPosState,
    focusCapture,
    mesas,
    notify,
    optimisticOrderIdMapRef,
    ordenActiva,
    ordenes,
    setMesas,
    setOrdenes,
  ]);

  const handleAsignarClienteValores = useCallback(
    (rawNombre: string, rawTel: string) => {
      if (!ordenActiva) return;
      const targetOrdenId = ordenActiva.id;
      const nombre = rawNombre.trim();
      const tel = rawTel.trim();
      intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
        cliente_nombre: nombre || null,
        cliente_telefono: tel || null,
      });
      setOrdenes((prev) =>
        prev.map((o) =>
          o.id === targetOrdenId ? { ...o, cliente_nombre: nombre || null, cliente_telefono: tel || null } : o
        )
      );
      setShowAsignarClienteModal(false);
      focusCapture();
      notify('ok', `Cliente "${nombre || 'Sin asignar'}" actualizado.`);

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('ASIGNAR_CLIENTE_ORDEN', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              cliente_nombre: nombre,
              cliente_telefono: tel,
            });
          } catch (err: unknown) {
            notify('err', err instanceof Error ? err.message : 'Error asignando cliente');
            if (isDefinitive4xxError(err)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: targetOrdenId });
              await fetchPosState('live');
            }
          }
        },
        { actionName: 'ASIGNAR_CLIENTE_ORDEN' }
      );
    },
    [
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      setOrdenes,
      setShowAsignarClienteModal,
    ]
  );

  const handleCrearDomicilio = useCallback(
    () => {
      const isEdit = Boolean(domModoEdicion && ordenActiva);
      const isConv = Boolean(domModoConversion && ordenActiva && !isEdit);

      if (!domNombre.trim() || !domTelefono.trim() || !domDireccion.trim()) {
        notify('err', 'Nombre, teléfono y dirección son obligatorios para el domicilio.');
        return;
      }
      const cleanNombre = domNombre.trim();
      const cleanTel = domTelefono.trim();
      const cleanDir = domDireccion.trim();
      const cleanRep = domRepartidor.trim() || null;
      const cleanEnvio = Math.max(0, Math.round(Number(domCostoEnvio || 0)));

      setShowDomicilioModal(false);
      setDomModoConversion(false);
      setDomModoEdicion(false);
      setDomNombre('');
      setDomTelefono('');
      setDomDireccion('');
      setDomRepartidor('');
      setDomCostoEnvio(0);
      focusCapture();

      if (isEdit && ordenActiva) {
        const targetOrdenId = ordenActiva.id;
        intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
          cliente_nombre: cleanNombre || null,
          cliente_telefono: cleanTel || null,
          cliente_direccion: cleanDir || null,
          domiciliario_nombre: cleanRep,
          costo_domicilio: cleanEnvio,
        });
        setOrdenes((prev) =>
          prev.map((o) => {
            if (o.id !== targetOrdenId) return o;
            return recalculateOrderTotals({
              ...o,
              cliente_nombre: cleanNombre || null,
              cliente_telefono: cleanTel || null,
              cliente_direccion: cleanDir || null,
              domiciliario_nombre: cleanRep,
              costo_domicilio: cleanEnvio,
            });
          })
        );
        notify('ok', 'Datos de domicilio actualizados.');
        void enqueueOrderMutation(
          targetOrdenId,
          async () => {
            try {
              await executePosAction('ACTUALIZAR_DATOS_DOMICILIO', {
                orden_id:
                  intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                  optimisticOrderIdMapRef.current[targetOrdenId] ||
                  targetOrdenId,
                cliente_nombre: cleanNombre,
                cliente_telefono: cleanTel,
                cliente_direccion: cleanDir,
                domiciliario_nombre: cleanRep,
                costo_domicilio: cleanEnvio,
              });
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error actualizando datos de domicilio');
              if (isDefinitive4xxError(e)) {
                intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: targetOrdenId });
                await fetchPosState('live');
              }
            }
          },
          { actionName: 'ACTUALIZAR_DATOS_DOMICILIO' }
        );
      } else if (isConv && ordenActiva) {
        const targetOrdenId = ordenActiva.id;
        const prevMesaNum = ordenActiva.mesa_numero;
        const next = moveOrChangeOptimisticOrderChannel({
          ordenes,
          mesas,
          ordenId: targetOrdenId,
          canalVenta: 'DOMICILIO',
          clienteNombre: cleanNombre,
          clienteTelefono: cleanTel,
          clienteDireccion: cleanDir,
          costoDomicilio: cleanEnvio,
          domiciliarioNombre: cleanRep,
          cajeroNombre,
        });
        intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
          canal_venta: 'DOMICILIO',
          mesa_numero: null,
          cliente_nombre: cleanNombre,
          cliente_telefono: cleanTel,
          cliente_direccion: cleanDir,
          costo_domicilio: cleanEnvio,
          domiciliario_nombre: cleanRep,
        });
        if (prevMesaNum) {
          intentStoreRef?.current?.recordMesaPatch(prevMesaNum, {
            estado: 'LIBRE',
            orden_activa_id: null,
            mesero_actual: null,
            orden_activa: null,
          });
        }
        setOrdenes(next.ordenes);
        setMesas(next.mesas);
        notify('ok', 'Ticket convertido a Domicilio conservando sus productos.');

        void enqueueOrderMutation(
          targetOrdenId,
          async () => {
            try {
              await executePosAction('CAMBIAR_CANAL_ORDEN', {
                orden_id:
                  intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                  optimisticOrderIdMapRef.current[targetOrdenId] ||
                  targetOrdenId,
                canal_venta: 'DOMICILIO',
                cliente_nombre: cleanNombre,
                cliente_telefono: cleanTel,
                cliente_direccion: cleanDir,
                costo_domicilio: cleanEnvio,
                domiciliario_nombre: cleanRep,
              });
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error convirtiendo a domicilio');
              if (isDefinitive4xxError(e)) {
                intentStoreRef?.current?.rollbackIntentOn4xx({
                  orderId: targetOrdenId,
                  mesaNumero: prevMesaNum ?? undefined,
                });
                await fetchPosState('live');
              }
            }
          },
          {
            tableLocks: prevMesaNum ? [prevMesaNum] : undefined,
            actionName: 'CAMBIAR_CANAL_ORDEN',
          }
        );
      } else {
        const newUuid = generatePosUuid();
        const domOrd = createOptimisticOrderBase({
          id: newUuid,
          cajaId: cajaId ?? null,
          cajaNombre,
          cajeroNombre,
          canalVenta: 'DOMICILIO',
          clienteNombre: cleanNombre || undefined,
          clienteTelefono: cleanTel || undefined,
          clienteDireccion: cleanDir || undefined,
          domiciliarioNombre: cleanRep,
          costoDomicilio: cleanEnvio,
        });
        activeOrdenIdSyncRef.current = newUuid;
        intentStoreRef?.current?.recordPendingCreatedOrder(domOrd);
        onSessionOrderCreated?.(domOrd.id);
        setOrdenes((prev) => [domOrd, ...prev]);
        setOrdenActivaId(newUuid);
        setActiveTab('VENTAS');
        notify('ok', 'Domicilio creado.');

        void enqueueOrderMutation(
          newUuid,
          async () => {
            try {
              const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
                orden_id: newUuid,
                canal_venta: 'DOMICILIO',
                cliente_nombre: cleanNombre || null,
                cliente_telefono: cleanTel || null,
                cliente_direccion: cleanDir || null,
                costo_domicilio: cleanEnvio,
                domiciliario_nombre: cleanRep,
                items: [],
              });
              const resOrden = res.orden as PosOrden | undefined;
              if (resOrden?.id && resOrden.id !== newUuid) {
                promoteOrderId(newUuid, resOrden);
              }
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error creando domicilio');
              if (isDefinitive4xxError(e)) {
                intentStoreRef?.current?.rollbackIntentOn4xx({ orderId: newUuid });
                await fetchPosState('live');
              }
            }
          },
          { actionName: 'ABRIR_O_AGREGAR_ORDEN' }
        );
      }
    },
    [
      activeOrdenIdSyncRef,
      cajaNombre,
      cajeroNombre,
      domCostoEnvio,
      domDireccion,
      domModoConversion,
      domModoEdicion,
      domNombre,
      domRepartidor,
      domTelefono,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      mesas,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      ordenes,
      setActiveTab,
      setDomCostoEnvio,
      setDomDireccion,
      setDomModoConversion,
      setDomModoEdicion,
      setDomNombre,
      setDomRepartidor,
      setDomTelefono,
      setMesas,
      setOrdenActivaId,
      setOrdenes,
      setShowDomicilioModal,
    ]
  );

  const handleMoverMesa = useCallback(
    async (mesaDestino: PosMesa) => {
      if (!ordenActiva) return;
      const targetOrdenId = ordenActiva.id;
      const prevMesaNum = ordenActiva.mesa_numero;
      const tableLocks = [mesaDestino.numero, ...(prevMesaNum ? [prevMesaNum] : [])];
      const next = moveOrChangeOptimisticOrderChannel({
        ordenes,
        mesas,
        ordenId: targetOrdenId,
        canalVenta: 'SALON_MESA',
        mesaNumero: mesaDestino.numero,
        cajeroNombre,
      });
      intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
        canal_venta: 'SALON_MESA',
        mesa_numero: mesaDestino.numero,
      });
      intentStoreRef?.current?.recordMesaPatch(mesaDestino.numero, {
        estado: 'OCUPADA',
        orden_activa_id: targetOrdenId,
      });
      if (prevMesaNum && prevMesaNum !== mesaDestino.numero) {
        intentStoreRef?.current?.recordMesaPatch(prevMesaNum, {
          estado: 'LIBRE',
          orden_activa_id: null,
          mesero_actual: null,
          orden_activa: null,
        });
      }
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      setShowTableTransferModal(false);
      focusCapture();
      notify('ok', `Pedido movido a ${mesaDestino.nombre}.`);

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('CAMBIAR_CANAL_ORDEN', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              canal_venta: 'SALON_MESA',
              mesa_id: mesaDestino.id,
              mesa_numero: mesaDestino.numero,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error moviendo mesa');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: targetOrdenId,
                mesaNumero: mesaDestino.numero,
              });
              await fetchPosState('live');
            }
          }
        },
        { tableLocks, actionName: 'CAMBIAR_CANAL_ORDEN' }
      );
    },
    [
      cajeroNombre,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      mesas,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      ordenes,
      setMesas,
      setOrdenes,
      setShowTableTransferModal,
    ]
  );

  const handleUnirMesaContigua = useCallback(
    async (mesaContigua: PosMesa) => {
      if (!ordenActiva) return;
      const targetOrdenId = ordenActiva.id;
      const tableLocks = [
        mesaContigua.numero,
        ...(ordenActiva.mesa_numero ? [ordenActiva.mesa_numero] : []),
      ];
      setShowTableTransferModal(false);
      if (mesaContigua.orden_activa_id && mesaContigua.orden_activa_id !== targetOrdenId) {
        intentStoreRef?.current?.markOrderDeleted(mesaContigua.orden_activa_id, 'MERGED');
        const merged = mergeOptimisticOrders({
          ordenes,
          mesas,
          ordenOrigenId: mesaContigua.orden_activa_id,
          ordenDestinoId: targetOrdenId,
        });
        const mergedDest = merged.ordenes.find((o) => o.id === targetOrdenId);
        if (mergedDest) {
          intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
            mesa_numero: mergedDest.mesa_numero,
            mesas_unidas: mergedDest.mesas_unidas,
            items: mergedDest.items,
            gran_total: mergedDest.gran_total,
          });
        }
        intentStoreRef?.current?.recordMesaPatch(mesaContigua.numero, {
          estado: 'OCUPADA',
          orden_activa_id: targetOrdenId,
        });
        setOrdenes(merged.ordenes);
        setMesas(merged.mesas);
      } else {
        const curNums = Array.from(
          new Set([
            ...(Array.isArray(ordenActiva.mesas_unidas) ? ordenActiva.mesas_unidas : []),
            ...(ordenActiva.mesa_numero ? [ordenActiva.mesa_numero] : []),
            mesaContigua.numero,
          ])
        ).sort((a, b) => a - b);
        intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
          mesa_numero: curNums[0],
          mesas_unidas: curNums,
        });
        intentStoreRef?.current?.recordMesaPatch(mesaContigua.numero, {
          estado: 'OCUPADA',
          orden_activa_id: targetOrdenId,
        });
        setOrdenes((prev) =>
          prev.map((o) =>
            o.id === targetOrdenId ? recalculateOrderTotals({ ...o, mesa_numero: curNums[0], mesas_unidas: curNums }) : o
          )
        );
        setMesas((prev) =>
          prev.map((m) =>
            m.numero === mesaContigua.numero
              ? { ...m, estado: 'OCUPADA', orden_activa_id: targetOrdenId }
              : m
          )
        );
      }
      focusCapture();
      notify('ok', `Mesa ${mesaContigua.numero} unida al ticket.`);

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('UNIR_MESA_CONTIGUA', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              mesa_contigua_numero: mesaContigua.numero,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error uniendo mesa contigua');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: targetOrdenId,
                mesaNumero: mesaContigua.numero,
              });
              await fetchPosState('live');
            }
          }
        },
        { tableLocks, actionName: 'UNIR_MESA_CONTIGUA' }
      );
    },
    [
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      focusCapture,
      mesas,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      ordenes,
      setMesas,
      setOrdenes,
      setShowTableTransferModal,
    ]
  );

  const handleSepararMesaContigua = useCallback(
    async (mesaSeparar: PosMesa) => {
      if (!ordenActiva) return;
      const targetOrdenId = ordenActiva.id;
      const curNums = (
        Array.isArray(ordenActiva.mesas_unidas) && ordenActiva.mesas_unidas.length > 0
          ? ordenActiva.mesas_unidas
          : ordenActiva.mesa_numero
            ? [ordenActiva.mesa_numero]
            : []
      ).filter((n) => n !== mesaSeparar.numero);
      const tableLocks = [
        mesaSeparar.numero,
        ...(ordenActiva.mesa_numero ? [ordenActiva.mesa_numero] : []),
      ];
      intentStoreRef?.current?.recordOrderPatch(targetOrdenId, {
        mesa_numero: curNums[0] || ordenActiva.mesa_numero,
        mesas_unidas: curNums,
      });
      intentStoreRef?.current?.recordMesaPatch(mesaSeparar.numero, {
        estado: 'LIBRE',
        orden_activa_id: null,
        mesero_actual: null,
        orden_activa: null,
      });
      setOrdenes((prev) =>
        prev.map((o) =>
          o.id === targetOrdenId
            ? { ...o, mesa_numero: curNums[0] || o.mesa_numero, mesas_unidas: curNums }
            : o
        )
      );
      setMesas((prev) =>
        prev.map((m) =>
          m.numero === mesaSeparar.numero
            ? { ...m, estado: 'LIBRE', orden_activa_id: null, mesero_actual: null, orden_activa: null }
            : m
        )
      );
      notify('ok', `${mesaSeparar.nombre} separada y liberada.`);

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            await executePosAction('SEPARAR_MESA_CONTIGUA', {
              orden_id:
                intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId,
              mesa_numero_separar: mesaSeparar.numero,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error separando mesa');
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({
                orderId: targetOrdenId,
                mesaNumero: mesaSeparar.numero,
              });
              await fetchPosState('live');
            }
          }
        },
        { tableLocks, actionName: 'SEPARAR_MESA_CONTIGUA' }
      );
    },
    [
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      notify,
      optimisticOrderIdMapRef,
      ordenActiva,
      setMesas,
      setOrdenes,
    ]
  );

  const handleAppendMenuDiaNote = useCallback(
    ({ itemId, ordenId, noteFragment }: AppendMenuDiaNotePayload) => {
      const targetOrdenId = ordenId || activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      const existingItem = itemsActivos.find(
        (it) => it.id === itemId || optimisticItemIdMapRef.current[itemId] === it.id
      );
      const nextNoteForServer = formatMenuDiaNote(existingItem?.notas_comanda, noteFragment);

      if (targetOrdenId) {
        intentStoreRef?.current?.recordItemPatch(targetOrdenId, itemId, {
          notas_comanda: nextNoteForServer,
        });
      }

      setOrdenes((prev) =>
        prev.map((o) => {
          const matchesOrden =
            o.id === targetOrdenId ||
            Boolean(
              targetOrdenId &&
                optimisticOrderIdMapRef.current[targetOrdenId] &&
                o.id === optimisticOrderIdMapRef.current[targetOrdenId]
            );
          if (!matchesOrden) return o;
          return {
            ...o,
            items: (o.items || []).map((it) => {
              if (it.id !== itemId && optimisticItemIdMapRef.current[itemId] !== it.id) {
                return it;
              }
              return { ...it, notas_comanda: formatMenuDiaNote(it.notas_comanda, noteFragment) };
            }),
          };
        })
      );

      void enqueueOrderMutation(
        targetOrdenId || '__menu_dia_note__',
        async () => {
          try {
            const realItemId =
              intentStoreRef?.current?.resolveCanonicalItemId(itemId) ||
              optimisticItemIdMapRef.current[itemId] ||
              itemId;
            const resolvedOrdenId = targetOrdenId
              ? intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
                optimisticOrderIdMapRef.current[targetOrdenId] ||
                targetOrdenId
              : undefined;
            await executePosAction('ACTUALIZAR_NOTA_ITEM', {
              orden_id: resolvedOrdenId,
              item_id: realItemId,
              notas_comanda: nextNoteForServer,
            });
          } catch (e: unknown) {
            if (isDefinitive4xxError(e)) {
              intentStoreRef?.current?.rollbackIntentOn4xx({ itemId });
            }
          }
        },
        { actionName: 'ACTUALIZAR_NOTA_ITEM' }
      );
    },
    [
      enqueueOrderMutation,
      executePosAction,
      itemsActivos,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.id,
      setOrdenes,
    ]
  );

  const handleApplyMenuDiaSurcharge = useCallback(
    ({ itemId, menuGroupId, ordenId, surcharge }: ApplyMenuDiaSurchargePayload) => {
      const cleanSurcharge = Math.max(0, Math.round(Number(surcharge || 0)));
      if (cleanSurcharge <= 0) return;

      const targetOrdenId = ordenId || activeOrdenIdSyncRef.current || ordenActiva?.id;
      if (!targetOrdenId) return;

      const isTargetItem = (it: PosOrdenItem) => {
        if (itemId && (it.id === itemId || optimisticItemIdMapRef.current[itemId] === it.id)) {
          return true;
        }
        const meta = extractMenuDiaMeta(it.componentes_compuesto, it.nombre_producto);
        return meta.menuGroupId === menuGroupId && meta.menuRole === 'PROTEINA';
      };

      setOrdenes((prev) =>
        prev.map((o) => {
          const matchesOrden =
            o.id === targetOrdenId ||
            Boolean(
              optimisticOrderIdMapRef.current[targetOrdenId] &&
                o.id === optimisticOrderIdMapRef.current[targetOrdenId]
            );
          if (!matchesOrden) return o;
          let updatedAny = false;
          const nextItems = (o.items || []).map((it) => {
            if (updatedAny || !isTargetItem(it)) return it;
            updatedAny = true;
            const nextPrecio = Math.max(0, Math.round(Number(it.precio_unitario || 0)) + cleanSurcharge);
            return {
              ...it,
              precio_unitario: nextPrecio,
              subtotal: Math.round(Number(it.cantidad || 1) * nextPrecio),
            };
          });
          return updatedAny ? recalculateOrderTotals({ ...o, items: nextItems }) : o;
        })
      );

      void enqueueOrderMutation(
        targetOrdenId,
        async () => {
          try {
            const resolvedOrdenId =
              intentStoreRef?.current?.resolveCanonicalOrderId(targetOrdenId) ||
              optimisticOrderIdMapRef.current[targetOrdenId] ||
              targetOrdenId;
            const resolvedItemId = itemId
              ? intentStoreRef?.current?.resolveCanonicalItemId(itemId) ||
                optimisticItemIdMapRef.current[itemId] ||
                itemId
              : undefined;
            await executePosAction('APLICAR_RECARGO_MENU_DIA', {
              orden_id: resolvedOrdenId,
              item_id: resolvedItemId,
              menu_group_id: menuGroupId,
              recargo: cleanSurcharge,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error aplicando recargo de Menú del Día');
            if (isDefinitive4xxError(e)) {
              await fetchPosState('live');
            }
          }
        },
        { actionName: 'APLICAR_RECARGO_MENU_DIA' }
      );
    },
    [
      activeOrdenIdSyncRef,
      enqueueOrderMutation,
      executePosAction,
      fetchPosState,
      notify,
      optimisticItemIdMapRef,
      optimisticOrderIdMapRef,
      ordenActiva?.id,
      setOrdenes,
    ]
  );

  return {
    orderMutationChainRef,
    creatingTicketLockRef,
    doesOrderItemRequireComanda,
    pendingKitchenItems,
    handleAbrirMesa,
    handleNuevaVentaMostrador,
    handleAgregarProducto,
    handleInsertarItemsGrupo,
    handleActualizarItemGrupoOrden,
    handlePromoverGruposIncompletos,
    handleConfirmCompoundProduct,
    handleAgregarVarios,
    handleAbrirMayoreo,
    handleGuardarMayoreo,
    handleAnularItem,
    handleConfirmCancelCommanded,
    handleCambiarCantidadItem,
    handleConfirmarCancelarTicket,
    handleEliminarTicket,
    handleEnviarComanda,
    handleImprimirPrecuenta,
    abrirModalCobro,
    abrirModalCobroDirecto,
    cerrarModalCobro,
    printComprobanteDomicilio,
    handleDespacharContraentrega,
    executeConfirmarCobro,
    handleConfirmarCobro,
    executeConfirmarCobroSubcuenta,
    handleConfirmarCobroSubcuenta,
    openAsignarMesaModal,
    handleAsignarMesaSeleccionada,
    handleDesasignarAMostrador,
    handleAsignarClienteValores,
    handleCrearDomicilio,
    handleMoverMesa,
    handleUnirMesaContigua,
    handleSepararMesaContigua,
    handleAppendMenuDiaNote,
    handleApplyMenuDiaSurcharge,
  };
}

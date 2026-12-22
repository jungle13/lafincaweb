'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ChefHat,
  Merge,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import PosMenuDelDiaInline from '@/components/pos/PosMenuDelDiaInline';
import {
  getPrincipioOptionsList,
  isPorcPrincipioProduct,
  doesItemRequireKitchenComanda,
  sortAndGroupMenuDelDiaItems,
} from '@/lib/menuDelDiaClassifier';
import PosConfirmSendComandaModal from '@/components/pos/PosConfirmSendComandaModal';
import {
  formatMenuDiaNote,
  useMenuDelDiaFlow,
  type ApplyMenuDiaSurchargePayload,
} from '@/hooks/pos/useMenuDelDiaFlow';
import {
  applyComposerBatchEnqueue,
  applyComposerEscape,
  applyComposerOptionPick,
  computeGroupInstancePricing,
  createInitialGroupComposerState,
  deserializeGroupInstanceFromItem,
  findFirstMissingMandatoryGroup,
  findIncompletePendingGroupInstances,
  extractManualNoteFromComanda,
  focusGroupInstanceFromTicket,
  formatGroupSelectionsNote,
  getGroupParentProducts,
  getPrincipalGroup,
  getSortedGroups,
  isGroupComposerFocusLocked,
  parseSearchShortcut,
  promoteIncompleteGroupInstancesToComplete,
  selectComposerCategoryStep,
  serializeGroupInstanceComponentes,
  switchComposerRootTab,
  type ComposerGeneratedItemPayload,
  type ComposerTransitionResult,
  type GroupComposerState,
  type GroupInstanceMeta,
  type GroupSelectionEntry,
  type PendingGroupInstanceSummary,
  type PromotedGroupItemUpdate,
} from '@/lib/posGroupComposerEngine';
import { generatePosUuid } from '@/lib/posOptimisticEngine';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';
import { formatMoney } from '@/lib/formatters';
import type {
  PosMesa,
  PosOrden,
  PosOrdenItem,
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  PosRootCatalogTab,
  ProductoVenta,
} from '@/components/pos/types';

interface ComanderoOrderScreenProps {
  orden: PosOrden;
  mesa?: PosMesa | null;
  mesasDisponibles: PosMesa[];
  productos: ProductoVenta[];
  busy: boolean;
  themeMode: 'LIGHT' | 'DARK';
  onBackToTables: () => void;
  onAddProduct: (
    producto: ProductoVenta,
    componentes?: import('@/components/pos/types').ComponenteCompuestoElegido[],
    extraUnitPrice?: number,
    notas?: string
  ) => string | void;
  onAddGroupItems?: (items: ComposerGeneratedItemPayload[]) => void;
  onUpdateGroupItem?: (payload: ComposerGeneratedItemPayload, explicitItemId?: string) => void;
  onApplyMenuDiaSurcharge?: (payload: ApplyMenuDiaSurchargePayload) => void;
  onChangeQty: (item: PosOrdenItem, delta: number) => void;
  onUpdateNote: (item: PosOrdenItem, note: string) => void;
  onUpdateOrderNote?: (note: string) => void;
  onRemoveItem: (item: PosOrdenItem) => void;
  onSendComanda: (
    promotedUpdates?: PromotedGroupItemUpdate[],
    meta?: { idempotencyKey?: string; notaGeneral?: string }
  ) => void;
  onPrintPrecuenta: () => void;
  onTransferMesa: (targetMesaNumero: number) => void;
  onUnirMesa: (targetMesaNumero: number) => void;
  onCancelUncommandedOrder?: () => void;
  onCancelCommandedOrder?: (payload: { motivo: string; authorizer_pin: string }) => Promise<void>;
  onNotify?: (type: 'ok' | 'err', text: string) => void;
  isForeignOrder?: boolean;
  waiterName?: string;
  onSwitchWaiter?: () => void;
}

const QUICK_NOTE_CHIPS = [
  'Término 3/4',
  'Bien asado',
  'Término medio',
  'Sin ensalada',
  'Sin cebolla',
  'Salsa aparte',
  'Para llevar',
];

const QUICK_ORDER_NOTE_CHIPS = [
  'Empacar aparte',
  'Cliente con prisa',
  'Celebración',
  'Cubiertos extra',
];

export default function ComanderoOrderScreen({
  orden,
  mesa,
  mesasDisponibles,
  productos,
  busy,
  themeMode,
  onBackToTables,
  onAddProduct,
  onAddGroupItems,
  onUpdateGroupItem,
  onApplyMenuDiaSurcharge,
  onChangeQty,
  onUpdateNote,
  onUpdateOrderNote,
  onRemoveItem,
  onSendComanda,
  onPrintPrecuenta,
  onTransferMesa,
  onUnirMesa,
  onCancelUncommandedOrder,
  onCancelCommandedOrder,
  onNotify,
  isForeignOrder = false,
  waiterName,
  onSwitchWaiter,
}: ComanderoOrderScreenProps) {
  const t = getComanderoTheme(themeMode);

  const [search, setSearch] = useState('');
  const [composerState, setComposerState] = useState<GroupComposerState>(() =>
    createInitialGroupComposerState('TODAS')
  );
  const [quickMultiplier, setQuickMultiplier] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [showConfirmSendModal, setShowConfirmSendModal] = useState(false);
  const [confirmSendIncompleteGroups, setConfirmSendIncompleteGroups] = useState<
    PendingGroupInstanceSummary[]
  >([]);
  const [showOrderSheet, setShowOrderSheet] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState(false);
  const [showCancelCommandedModal, setShowCancelCommandedModal] = useState(false);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [cancelPin, setCancelPin] = useState('');
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [cancellingCommanded, setCancellingCommanded] = useState(false);
  const [confirmResendComanda, setConfirmResendComanda] = useState(false);
  const lastActionTapRef = React.useRef<number>(0);
  const [tableActionMode, setTableActionMode] = useState<'MOVER' | 'UNIR' | null>(null);
  const [noteTarget, setNoteTarget] = useState<PosOrdenItem | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [showOrderNoteSheet, setShowOrderNoteSheet] = useState(false);
  const [orderNoteDraft, setOrderNoteDraft] = useState('');
  const [showMobilePrincipioPicker, setShowMobilePrincipioPicker] = useState(false);
  const [principioRev, setPrincipioRev] = useState(0);

  useEffect(() => {
    const onUpdated = () => setPrincipioRev((r) => r + 1);
    window.addEventListener('eliana-principios-updated', onUpdated);
    return () => window.removeEventListener('eliana-principios-updated', onUpdated);
  }, []);

  const cachedEmpresa = useMemo(() => loadCachedEmpresaConfig(), [principioRev]);

  const principioOptions = useMemo(
    () => [...getPrincipioOptionsList(), 'Sin Principio'],
    [showMobilePrincipioPicker, principioRev]
  );

  const itemsActivos = useMemo(
    () => (orden.items || []).filter((it) => it.estado_comanda !== 'ANULADO'),
    [orden.items]
  );

  const itemsPendientes = useMemo(
    () => itemsActivos.filter((it) => it.estado_comanda === 'PENDIENTE'),
    [itemsActivos]
  );

  const itemsComandados = useMemo(
    () => itemsActivos.filter((it) => it.estado_comanda !== 'PENDIENTE'),
    [itemsActivos]
  );

  const groupedPendientes = useMemo(
    () => sortAndGroupMenuDelDiaItems(itemsPendientes),
    [itemsPendientes]
  );

  const groupedComandados = useMemo(
    () => sortAndGroupMenuDelDiaItems(itemsComandados),
    [itemsComandados]
  );

  const {
    menuDiaStep,
    setMenuDiaStep,
    menuDiaPrincipioUnfolded,
    setMenuDiaPrincipioUnfolded,
    menuDiaCompleted,
    menuDiaBanner,
    handlePickMenuDiaProduct,
    handlePickPrincipioTag,
    handleResetMenuDia,
  } = useMenuDelDiaFlow({
    productos,
    captureInput: '',
    opcionesPrincipioMenu: cachedEmpresa.opciones_principio_menu,
    opcionesPrincipioDetalleMenu: cachedEmpresa.opciones_principio_detalles,
    opcionesSopaMenu: cachedEmpresa.opciones_sopa_menu,
    itemsActivos,
    ordenActivaId: orden.id,
    onAppendMenuProduct: (prod, meta) =>
      onAddProduct(prod, [
        { grupo: 'ORIGEN', opcion: 'MENU_DIA' },
        { grupo: 'MENU_GRUPO', opcion: meta.menuGroupId },
        { grupo: 'MENU_ROL', opcion: meta.menuRole },
      ]),
    onAddSurchargeToMenuProteina: onApplyMenuDiaSurcharge,
    onAppendNoteToItem: ({ itemId, noteFragment }) => {
      const target = itemsActivos.find((it) => it.id === itemId);
      if (!target) return;
      const nextNote = formatMenuDiaNote(target.notas_comanda, noteFragment);
      if (nextNote !== (target.notas_comanda || '').trim()) {
        onUpdateNote(target, nextNote);
      }
    },
    onClearCaptureAndFocus: () => {},
    onFocusCapture: () => {},
  });

  useEffect(() => {
    setComposerState((prev) => {
      const pendingIds = new Set(
        (orden.items || [])
          .filter((it) => it.estado_comanda !== 'ANULADO' && it.estado_comanda === 'PENDIENTE')
          .map((it) => deserializeGroupInstanceFromItem(it)?.meta.group_instance_id)
          .filter((id): id is string => Boolean(id))
      );
      if (
        (prev.activeGroupInstanceId && pendingIds.has(prev.activeGroupInstanceId)) ||
        prev.queueInstanceIds.some((id) => pendingIds.has(id))
      ) {
        return prev;
      }
      return createInitialGroupComposerState('TODAS');
    });
    setQuickMultiplier(1);
    setShowConfirmSendModal(false);
    setConfirmSendIncompleteGroups([]);
  }, [orden.id]);

  const catalogById = useMemo(() => {
    const map = new Map<string, ProductoVenta>();
    for (const p of productos) map.set(p.id, p);
    return map;
  }, [productos]);

  const menuDiaRoot = useMemo(
    () => productos.find((p) => p.es_grupo_menu_dia && (p.grupos_compuesto?.length || 0) > 0) || null,
    [productos]
  );

  const groupProducts = useMemo(
    () => getGroupParentProducts(productos),
    [productos]
  );

  useEffect(() => {
    const pendingInstanceIds = new Set<string>();
    for (const it of itemsPendientes) {
      const parsed = deserializeGroupInstanceFromItem(it);
      if (parsed?.meta.group_instance_id) {
        pendingInstanceIds.add(parsed.meta.group_instance_id);
      }
    }
    setComposerState((prev) => {
      const nextQueue = prev.queueInstanceIds.filter((id) => pendingInstanceIds.has(id));
      const activeStillExists =
        prev.activeGroupInstanceId !== null && pendingInstanceIds.has(prev.activeGroupInstanceId);
      if (
        nextQueue.length === prev.queueInstanceIds.length &&
        (prev.activeGroupInstanceId === null || activeStillExists)
      ) {
        return prev;
      }
      const nextActive = activeStillExists ? prev.activeGroupInstanceId : (nextQueue[0] ?? null);
      const activeParent =
        prev.rootTab === 'MENU_DEL_DIA'
          ? menuDiaRoot
          : prev.activeGroupProductId
            ? catalogById.get(prev.activeGroupProductId) || null
            : null;
      const starterId = activeParent
        ? (getPrincipalGroup(activeParent)?.id ?? getSortedGroups(activeParent)[0]?.id ?? null)
        : prev.activeCategoryId;
      return {
        ...prev,
        queueInstanceIds: nextQueue,
        activeGroupInstanceId: nextActive,
        activeCategoryId: nextActive ? prev.activeCategoryId : starterId,
        manualBacktrackActive: nextActive ? prev.manualBacktrackActive : false,
      };
    });
  }, [itemsPendientes, menuDiaRoot, catalogById]);

  const activeGroupProduct = useMemo(() => {
    if (composerState.rootTab === 'MENU_DEL_DIA') return menuDiaRoot;
    if (composerState.rootTab === 'GRUPOS' && composerState.activeGroupProductId) {
      const found = catalogById.get(composerState.activeGroupProductId) || null;
      return found && !found.es_grupo_menu_dia ? found : null;
    }
    return null;
  }, [composerState.rootTab, composerState.activeGroupProductId, menuDiaRoot, catalogById]);

  const isRootTabLocked = useMemo(
    () => isGroupComposerFocusLocked(composerState),
    [composerState]
  );

  const activeGroupParsed = useMemo(() => {
    if (!composerState.activeGroupInstanceId) return null;
    for (const it of itemsPendientes) {
      const parsed = deserializeGroupInstanceFromItem(it);
      if (parsed?.meta.group_instance_id === composerState.activeGroupInstanceId) {
        return { item: it, parsed };
      }
    }
    return null;
  }, [composerState.activeGroupInstanceId, itemsPendientes]);

  const selectionsByGroupId = useMemo(() => {
    const map: Record<string, GroupSelectionEntry> = {};
    if (activeGroupParsed) {
      for (const s of activeGroupParsed.parsed.selections) {
        map[s.grupo_id] = s;
      }
    }
    return map;
  }, [activeGroupParsed]);

  const accumulatedPrice = useMemo(() => {
    if (!activeGroupProduct) return 0;
    if (!activeGroupParsed) return Number(activeGroupProduct.precio_total || 0);
    return computeGroupInstancePricing(
      activeGroupProduct,
      activeGroupParsed.parsed.selections,
      catalogById
    ).precioUnitario;
  }, [activeGroupProduct, activeGroupParsed, catalogById]);

  const canFinalizeGroup = useMemo(() => {
    if (!activeGroupProduct || !activeGroupParsed) return false;
    if (activeGroupParsed.parsed.meta.status !== 'EN_CONSTRUCCION') return false;
    const sorted = getSortedGroups(activeGroupProduct);
    const starter = getPrincipalGroup(activeGroupProduct) ?? sorted[0];
    if (!starter) return false;
    return activeGroupParsed.parsed.selections.some((s) => s.grupo_id === starter.id);
  }, [activeGroupProduct, activeGroupParsed]);

  const activeInstanceLabel = useMemo(() => {
    if (!activeGroupParsed) return null;
    const qIdx = composerState.queueInstanceIds.indexOf(activeGroupParsed.parsed.meta.group_instance_id);
    if (qIdx >= 0) {
      return activeGroupProduct?.es_grupo_menu_dia
        ? `MENÚ #${qIdx + 1}`
        : `${activeGroupProduct?.nombre || 'GRUPO'} #${qIdx + 1}`;
    }
    return activeGroupParsed.parsed.meta.status === 'EN_CONSTRUCCION'
      ? 'En construcción'
      : 'Editando selección';
  }, [activeGroupParsed, composerState.queueInstanceIds, activeGroupProduct]);

  const executeComposerTransition = (result: ComposerTransitionResult) => {
    if (result.rejectedReason) {
      onNotify?.('err', result.rejectedReason);
      return;
    }
    setComposerState(result.nextState);
    if (result.mutation.type === 'INSERT_ITEMS') {
      onAddGroupItems?.(result.mutation.items);
    } else if (result.mutation.type === 'UPDATE_ITEM') {
      onUpdateGroupItem?.(result.mutation.payload, result.mutation.item_id);
    }
  };

  const handleSelectRootTab = (tab: PosRootCatalogTab) => {
    if (isRootTabLocked && tab !== composerState.rootTab) return;
    setComposerState((prev) => ({
      ...switchComposerRootTab(prev, tab, menuDiaRoot),
      activeGroupInstanceId: null,
      manualBacktrackActive: false,
    }));
  };

  const handleOpenCompoundInGroups = (prod: ProductoVenta, qty: 1 | 2 | 3 | 4 | 5 = 1) => {
    if (prod.es_grupo_menu_dia) {
      const sorted = getSortedGroups(prod);
      const starter = getPrincipalGroup(prod) ?? sorted[0];
      setComposerState((prev) => ({
        ...prev,
        rootTab: 'MENU_DEL_DIA',
        activeGroupProductId: prod.id,
        activeCategoryId: starter?.id ?? null,
        activeGroupInstanceId: null,
        manualBacktrackActive: false,
      }));
      setQuickMultiplier(1);
      return;
    }

    const sorted = getSortedGroups(prod);
    const firstGroup = sorted[0] || null;
    if (qty === 1) {
      const existingDraft = itemsPendientes.find((it) => {
        const parsed = deserializeGroupInstanceFromItem(it);
        return (
          parsed?.meta.status === 'EN_CONSTRUCCION' &&
          parsed.meta.parent_producto_id === prod.id &&
          (composerState.activeGroupInstanceId === parsed.meta.group_instance_id ||
            composerState.queueInstanceIds.includes(parsed.meta.group_instance_id))
        );
      });
      if (existingDraft) {
        const parsed = deserializeGroupInstanceFromItem(existingDraft);
        setComposerState((prev) => ({
          ...prev,
          rootTab: 'GRUPOS',
          activeGroupProductId: prod.id,
          activeCategoryId: firstGroup?.id ?? null,
          activeGroupInstanceId: parsed?.meta.group_instance_id ?? prev.activeGroupInstanceId,
          manualBacktrackActive: false,
        }));
        setQuickMultiplier(1);
        return;
      }
    }

    const baseState: GroupComposerState = {
      ...composerState,
      rootTab: 'GRUPOS',
      activeGroupProductId: prod.id,
      activeCategoryId: firstGroup?.id ?? null,
      activeGroupInstanceId: null,
      manualBacktrackActive: false,
    };
    const res = applyComposerBatchEnqueue({
      state: baseState,
      parent: prod,
      qty,
      catalogById,
      generateInstanceId: generatePosUuid,
    });
    executeComposerTransition(res);
    setQuickMultiplier(1);
  };

  const handleSelectGroupOption = (
    grupo: PosProductoGrupo,
    opcion: PosProductoGrupoOpcion,
    overrideQty?: 1 | 2 | 3 | 4 | 5
  ) => {
    if (isForeignOrder || !activeGroupProduct) return;
    const effectiveQty = overrideQty ?? quickMultiplier;
    const sorted = getSortedGroups(activeGroupProduct);
    const starter = getPrincipalGroup(activeGroupProduct) ?? sorted[0];

    if (
      effectiveQty > 1 &&
      !composerState.activeGroupInstanceId &&
      sorted.length > 1 &&
      starter &&
      grupo.id === starter.id
    ) {
      const res = applyComposerBatchEnqueue({
        state: composerState,
        parent: activeGroupProduct,
        qty: effectiveQty,
        catalogById,
        initialSelection: { grupo, opcion },
        generateInstanceId: generatePosUuid,
      });
      executeComposerTransition(res);
      setQuickMultiplier(1);
      return;
    }

    const res = applyComposerOptionPick({
      state: composerState,
      parent: activeGroupProduct,
      grupo,
      opcion,
      items: itemsPendientes,
      catalogById,
      generateInstanceId: generatePosUuid,
      qty: effectiveQty,
    });
    executeComposerTransition(res);
    setQuickMultiplier(1);
  };

  const handleFinalizeGroup = () => {
    if (!activeGroupProduct || !activeGroupParsed) return;
    const { item, parsed } = activeGroupParsed;
    const sorted = getSortedGroups(activeGroupProduct);
    const starter = getPrincipalGroup(activeGroupProduct) ?? sorted[0];
    const promotedMeta: GroupInstanceMeta = {
      ...parsed.meta,
      status: 'COMPLETO',
    };
    const pricing = computeGroupInstancePricing(activeGroupProduct, parsed.selections, catalogById);
    const payload: ComposerGeneratedItemPayload = {
      group_instance_id: parsed.meta.group_instance_id,
      producto_id: pricing.resolvedProductoId,
      codigo_producto: pricing.resolvedCodigo,
      nombre_producto: pricing.resolvedNombre,
      cantidad: item.cantidad,
      precio_unitario: pricing.precioUnitario,
      tarifa_impuesto: pricing.tarifaImpoconsumo,
      notas_comanda: item.notas_comanda || '',
      componentes_compuesto: serializeGroupInstanceComponentes(promotedMeta, parsed.selections),
    };
    onUpdateGroupItem?.(payload, item.id);

    const remainingQueue = composerState.queueInstanceIds.filter(
      (id) => id !== parsed.meta.group_instance_id
    );
    if (remainingQueue.length > 0) {
      const nextId = remainingQueue[0];
      const nextItem = itemsPendientes.find(
        (it) => deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === nextId
      );
      const nextParsed = nextItem ? deserializeGroupInstanceFromItem(nextItem) : null;
      const nextMissing = nextParsed
        ? findFirstMissingMandatoryGroup(activeGroupProduct, nextParsed.selections)
        : null;
      setComposerState((prev) => ({
        ...prev,
        activeGroupInstanceId: nextId,
        activeCategoryId: nextMissing?.id ?? starter?.id ?? sorted[0]?.id ?? null,
        queueInstanceIds: remainingQueue,
        manualBacktrackActive: false,
      }));
    } else {
      setComposerState((prev) => ({
        ...prev,
        activeGroupProductId:
          prev.rootTab === 'GRUPOS' ? null : prev.activeGroupProductId,
        activeGroupInstanceId: null,
        activeCategoryId:
          prev.rootTab === 'GRUPOS' ? null : starter?.id ?? sorted[0]?.id ?? null,
        queueInstanceIds: [],
        manualBacktrackActive: false,
      }));
    }
    setQuickMultiplier(1);
  };

  const handleResetActiveGroup = () => {
    if (!activeGroupProduct) {
      handleResetMenuDia();
      return;
    }
    const sorted = getSortedGroups(activeGroupProduct);
    const starter = getPrincipalGroup(activeGroupProduct) ?? sorted[0];
    setComposerState((prev) => ({
      ...prev,
      activeGroupInstanceId: null,
      activeCategoryId: starter?.id ?? sorted[0]?.id ?? null,
      manualBacktrackActive: false,
    }));
    setQuickMultiplier(1);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isForeignOrder) return;
    const raw = search.trim();
    if (!raw) return;
    const parsed = parseSearchShortcut(raw, productos);

    if (parsed.kind === 'OUT_OF_RANGE_QTY') {
      onNotify?.('err', 'Multiplicador permitido: x1 a x5');
      return;
    }

    if (parsed.kind === 'EXACT_LITERAL_CODE') {
      const prod = parsed.product;
      if (prod.es_compuesto) {
        handleOpenCompoundInGroups(prod, quickMultiplier);
      } else {
        for (let i = 0; i < quickMultiplier; i += 1) {
          onAddProduct(prod);
        }
        setQuickMultiplier(1);
      }
      setSearch('');
      return;
    }

    const codeQuery =
      parsed.kind === 'MULTIPLIED_CODE' ? parsed.code.toLowerCase() : parsed.query.toLowerCase();
    const qty: 1 | 2 | 3 | 4 | 5 =
      parsed.kind === 'MULTIPLIED_CODE' ? parsed.qty : quickMultiplier;

    if (
      (composerState.rootTab === 'MENU_DEL_DIA' ||
        (composerState.rootTab === 'GRUPOS' && activeGroupProduct)) &&
      activeGroupProduct
    ) {
      const sorted = getSortedGroups(activeGroupProduct);
      const targetGroup =
        sorted.find((g) => g.id === composerState.activeCategoryId) ||
        getPrincipalGroup(activeGroupProduct) ||
        sorted[0];
      const matchedOpt = targetGroup?.opciones.find(
        (o) =>
          o.disponible &&
          (o.codigo_rapido || '').trim().toLowerCase() === codeQuery
      );
      if (targetGroup && matchedOpt) {
        handleSelectGroupOption(targetGroup, matchedOpt, qty);
        setSearch('');
        return;
      }
    }

    const matchedProd = productos.find(
      (p) => (p.codigo || '').trim().toLowerCase() === codeQuery
    );
    if (matchedProd) {
      if (matchedProd.es_compuesto) {
        handleOpenCompoundInGroups(matchedProd, qty);
      } else {
        for (let i = 0; i < qty; i += 1) {
          onAddProduct(matchedProd);
        }
        if (isPorcPrincipioProduct(matchedProd)) {
          setShowMobilePrincipioPicker(true);
        }
        setQuickMultiplier(1);
      }
      setSearch('');
    }
  };

  const pendingKitchenItems = useMemo(
    () =>
      itemsPendientes.filter((it) => doesItemRequireKitchenComanda(it, productos)),
    [itemsPendientes, productos]
  );

  const handleTriggerSendComanda = () => {
    if (isForeignOrder) return;
    if (pendingKitchenItems.length === 0) {
      if (itemsComandados.length > 0 && itemsComandados.some((it) => doesItemRequireKitchenComanda(it, productos))) {
        setConfirmResendComanda(true);
        return;
      }
      onSendComanda();
      return;
    }
    const incomplete = findIncompletePendingGroupInstances(itemsPendientes, catalogById);
    setConfirmSendIncompleteGroups(incomplete);
    setShowConfirmSendModal(true);
  };

  const productosFiltrados = useMemo(() => {
    const parsed = parseSearchShortcut(search, productos);
    const q =
      parsed.kind === 'MULTIPLIED_CODE'
        ? parsed.code.toLowerCase()
        : parsed.kind === 'EXACT_LITERAL_CODE'
          ? (parsed.product.codigo || '').toLowerCase()
          : search.trim().toLowerCase();
    const list = composerState.rootTab === 'GRUPOS' ? groupProducts : productos.filter((p) => !p.es_grupo_menu_dia);
    return list.filter((p) => {
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        (p.codigo || '').toLowerCase().includes(q)
      );
    });
  }, [productos, groupProducts, composerState.rootTab, search]);

  const pendingItemByProductId = useMemo(() => {
    const map = new Map<string, PosOrdenItem>();
    for (const it of itemsPendientes) {
      if (it.producto_id) map.set(it.producto_id, it);
    }
    return map;
  }, [itemsPendientes]);

  const totalPendingUnits = useMemo(
    () => itemsPendientes.reduce((acc, it) => acc + Number(it.cantidad || 0), 0),
    [itemsPendientes]
  );

  const titleLabel = orden.mesa_numero
    ? mesa?.nombre || `Mesa ${orden.mesa_numero}`
    : orden.consecutivo;

  return (
    <div
      data-pos-theme={themeMode}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-hidden safe-area-pb select-none`}
    >
      <header className={`px-3 py-2 ${t.surface} border-b ${t.border} flex items-center justify-between gap-2 shrink-0`}>
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToTables}
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-sm uppercase truncate">{titleLabel}</span>
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 bg-blue-500/15 border border-blue-500/40 text-blue-500">
                {formatMoney(orden.gran_total)}
              </span>
            </div>
            <div className={`font-mono text-[10px] ${t.muted} truncate`}>
              {orden.mesero_nombre || 'Mesero'} · {itemsActivos.length} ítems
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onUpdateOrderNote && !isForeignOrder && (
            <button
              type="button"
              onClick={() => {
                setOrderNoteDraft(orden.observaciones || '');
                setShowOrderNoteSheet(true);
              }}
              title="Nota general del ticket"
              className={`h-9 px-2.5 border font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer ${
                orden.observaciones?.trim()
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-600'
                  : `${t.secondaryBtn}`
              }`}
            >
              <Pencil className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Nota Ticket</span>
            </button>
          )}
          {onSwitchWaiter && (
            <button
              type="button"
              onClick={onSwitchWaiter}
              title="Cambiar de Mesero"
              className="h-9 px-2.5 border border-sky-400/50 bg-sky-500/10 text-sky-600 font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[72px] truncate hidden sm:inline">{waiterName || 'Mesero'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {isForeignOrder && (
        <div className="px-3 py-2 bg-amber-500/15 border-b border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-between gap-2 shrink-0">
          <span>MODO SOLO LECTURA · Mesa asignada a {orden.mesero_nombre || 'otro mesero'}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={itemsActivos.length === 0 || busy}
              onClick={() => {
                const now = Date.now();
                if (now - lastActionTapRef.current < 700) return;
                lastActionTapRef.current = now;
                onPrintPrecuenta();
              }}
              className="h-7 px-2.5 bg-blue-600 text-white font-mono text-[10px] font-bold uppercase shrink-0 cursor-pointer disabled:opacity-40"
            >
              Prefactura
            </button>
            <button
              type="button"
              onClick={onBackToTables}
              className="h-7 px-2.5 bg-amber-900 text-white font-mono text-[10px] font-bold uppercase shrink-0 cursor-pointer"
            >
              Cerrar vista
            </button>
          </div>
        </div>
      )}

      {showMoreMenu && (
        <div className={`${t.surface} border-b ${t.border} px-3 py-2 flex items-center gap-2 overflow-x-auto eliana-touch-scroll shrink-0`}>
          {/* WP-04: Cambiar Mesa / Unir Mesa ocultos en COMANDERO_SALON (centralizados en Caja / Admin) */}
          <button
            type="button"
            disabled={itemsActivos.length === 0 || busy}
            onClick={() => {
              const now = Date.now();
              if (now - lastActionTapRef.current < 700) return;
              lastActionTapRef.current = now;
              setShowMoreMenu(false);
              onPrintPrecuenta();
            }}
            className={`h-9 px-3 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 cursor-pointer`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir Prefactura</span>
          </button>
          {!isForeignOrder && (onCancelUncommandedOrder || onCancelCommandedOrder) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowMoreMenu(false);
                if (itemsComandados.length === 0) {
                  setConfirmCancelOrder(true);
                } else {
                  setCancelMotivo('');
                  setCancelPin('');
                  setCancelErr(null);
                  setShowCancelCommandedModal(true);
                }
              }}
              className="h-9 px-3 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Cancelar Ticket</span>
            </button>
          )}
        </div>
      )}

      {confirmCancelOrder && itemsComandados.length === 0 && onCancelUncommandedOrder && (
        <div className="px-3 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-medium text-rose-900">
            ¿Cancelar este ticket sin comandar y liberar la mesa?
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmCancelOrder(false)}
              className="h-8 px-2.5 border border-zinc-300 bg-white text-xs text-zinc-700 cursor-pointer"
            >
              No
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmCancelOrder(false);
                onCancelUncommandedOrder();
              }}
              className="h-8 px-3 bg-rose-600 text-white text-xs font-medium cursor-pointer"
            >
              Sí, cancelar
            </button>
          </div>
        </div>
      )}

      {!isForeignOrder && (
      <div className={`${t.surface} border-b ${t.border} px-3 py-2 space-y-2 shrink-0`}>
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className={`w-4 h-4 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar o código (ej. 14x2, 104)..."
              className={`w-full h-9 pl-8 pr-8 border ${t.input} text-sm outline-none`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 ${t.muted} cursor-pointer`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className={`flex items-center border ${t.border} divide-x ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'} shrink-0`}>
            {([1, 2, 3, 4, 5] as const).map((mult) => {
              const active = quickMultiplier === mult;
              return (
                <button
                  key={mult}
                  type="button"
                  onClick={() => setQuickMultiplier(mult)}
                  className={`h-9 px-2 font-mono text-[11px] font-extrabold cursor-pointer ${
                    active ? 'bg-amber-500 text-white' : `${t.panel} ${t.muted}`
                  }`}
                >
                  x{mult}
                </button>
              );
            })}
          </div>
        </form>

        <div className={`grid grid-cols-3 border ${t.border} divide-x ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'}`}>
          {(
            [
              { id: 'TODAS', label: 'TODAS' },
              { id: 'MENU_DEL_DIA', label: 'MENÚ DEL DÍA' },
              { id: 'GRUPOS', label: 'GRUPOS' },
            ] as Array<{ id: PosRootCatalogTab; label: string }>
          ).map((tab) => {
            const active = composerState.rootTab === tab.id;
            const locked = isRootTabLocked && !active;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={locked}
                aria-disabled={locked}
                onClick={() => handleSelectRootTab(tab.id)}
                className={`px-2 h-8 font-mono text-[10px] font-bold uppercase tracking-[0.06em] whitespace-nowrap ${
                  locked
                    ? `${t.panel} ${t.muted} opacity-40 pointer-events-none cursor-not-allowed`
                    : active
                      ? `${t.primaryBtn} cursor-pointer`
                      : `${t.panel} ${t.muted} cursor-pointer`
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
      )}

      {composerState.rootTab === 'MENU_DEL_DIA' ||
      (composerState.rootTab === 'GRUPOS' && activeGroupProduct) ? (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {activeGroupProduct ? (
            <PosMenuDelDiaInline
              productos={productos}
              isDark={t.isDark}
              showSearchInput={false}
              externalQuery={search}
              groupProduct={activeGroupProduct}
              activeCategoryId={composerState.activeCategoryId}
              onCategoryStepChange={(grupoId) => {
                if (!activeGroupProduct) return;
                const nextRes = selectComposerCategoryStep(
                  composerState,
                  activeGroupProduct,
                  grupoId,
                  itemsPendientes
                );
                if (!nextRes.allowed && nextRes.reason) {
                  onNotify?.('err', nextRes.reason);
                }
                setComposerState(nextRes.nextState);
              }}
              selectionsByGroupId={selectionsByGroupId}
              activeGroupInstanceId={composerState.activeGroupInstanceId}
              activeInstanceLabel={activeInstanceLabel}
              accumulatedPrice={accumulatedPrice}
              onSelectGroupOption={(grupo, opcion) => handleSelectGroupOption(grupo, opcion)}
              onFinalizeGroup={handleFinalizeGroup}
              canFinalizeGroup={canFinalizeGroup}
              showBackToGroups={composerState.rootTab === 'GRUPOS'}
              onBackToGroups={() => {
                const esc = applyComposerEscape(composerState, itemsPendientes);
                const removedInstanceIds = new Set<string>();
                for (const itemId of esc.emptyDraftItemIdsToRemove) {
                  const item = itemsPendientes.find((i) => i.id === itemId);
                  if (item) {
                    const parsed = deserializeGroupInstanceFromItem(item);
                    if (parsed?.meta.group_instance_id) {
                      removedInstanceIds.add(parsed.meta.group_instance_id);
                    }
                    onChangeQty(item, -Number(item.cantidad || 1));
                  }
                }
                setComposerState((prev) => ({
                  ...prev,
                  rootTab: 'GRUPOS',
                  activeGroupProductId: null,
                  activeCategoryId: null,
                  activeGroupInstanceId: null,
                  queueInstanceIds: prev.queueInstanceIds.filter((id) => !removedInstanceIds.has(id)),
                  manualBacktrackActive: false,
                }));
              }}
              onReset={handleResetActiveGroup}
              onSelectProduct={(p) => {
                if (isForeignOrder) return;
                handlePickMenuDiaProduct(p);
              }}
              onSelectPrincipioTag={(tag) => {
                if (isForeignOrder) return;
                handlePickPrincipioTag(tag);
              }}
            />
          ) : (
            <PosMenuDelDiaInline
              productos={productos}
              isDark={t.isDark}
              showSearchInput={false}
              externalQuery={search}
              step={menuDiaStep}
              onStepChange={(nextStep) => {
                if (nextStep !== 'PRINCIPIO') setMenuDiaPrincipioUnfolded(false);
                setMenuDiaStep(nextStep);
              }}
              principioUnfolded={menuDiaPrincipioUnfolded}
              onPrincipioUnfoldedChange={setMenuDiaPrincipioUnfolded}
              completedSteps={menuDiaCompleted}
              completedBanner={menuDiaBanner}
              opcionesPrincipio={cachedEmpresa.opciones_principio_menu}
              opcionesPrincipioDetalle={cachedEmpresa.opciones_principio_detalles}
              opcionesSopa={cachedEmpresa.opciones_sopa_menu}
              onReset={handleResetMenuDia}
              onSelectProduct={(p) => {
                if (isForeignOrder) return;
                handlePickMenuDiaProduct(p);
              }}
              onSelectPrincipioTag={(tag) => {
                if (isForeignOrder) return;
                handlePickPrincipioTag(tag);
              }}
            />
          )}
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto p-2.5">
        <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 border-t border-l ${t.border}`}>
          {productosFiltrados.map((p) => {
            const pendingItem = !p.es_compuesto ? pendingItemByProductId.get(p.id) : undefined;
            return (
              <div
                key={p.id}
                className={`border-r border-b ${t.border} p-2.5 flex flex-col justify-between min-h-[104px] transition-colors ${
                  pendingItem ? `${t.surface} ${t.accentCardRing}` : t.surface
                }`}
              >
                <button
                  type="button"
                  disabled={isForeignOrder}
                  onClick={() => {
                    if (isForeignOrder) return;
                    if (p.es_compuesto) {
                      handleOpenCompoundInGroups(p, quickMultiplier);
                      return;
                    }
                    for (let i = 0; i < quickMultiplier; i += 1) {
                      onAddProduct(p);
                    }
                    if (isPorcPrincipioProduct(p)) {
                      setShowMobilePrincipioPicker(true);
                    }
                    setQuickMultiplier(1);
                  }}
                  className="text-left flex-1 flex flex-col justify-between cursor-pointer disabled:opacity-60"
                >
                  <div className="space-y-1">
                    <span className={`font-bold text-xs ${t.text} leading-snug line-clamp-2`}>
                      {p.nombre}
                    </span>
                    {p.es_compuesto && (
                      <span className="inline-block font-mono text-[9px] font-bold uppercase px-1.5 py-0.5 bg-blue-500/15 text-blue-500 border border-blue-500/30">
                        Armar grupo
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-2">
                    <span className={`font-mono text-[10px] ${t.micro} truncate`}>
                      {p.controla_inventario ? `Disp: ${p.existencia}` : p.codigo}
                    </span>
                    <span className={`font-mono text-xs font-extrabold tabular-nums ${t.text}`}>
                      {formatMoney(p.precio_total)}
                    </span>
                  </div>
                </button>

                {pendingItem && !isForeignOrder && (
                  <div className={`mt-2 pt-2 border-t ${t.border} flex items-center justify-between gap-1`}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isForeignOrder}
                        onClick={() => {
                          if (isForeignOrder) return;
                          onChangeQty(pendingItem, -1);
                        }}
                        className={`w-7 h-7 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer disabled:opacity-40`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-xs font-extrabold min-w-[20px] text-center">
                        {pendingItem.cantidad}
                      </span>
                      <button
                        type="button"
                        disabled={isForeignOrder}
                        onClick={() => {
                          if (isForeignOrder) return;
                          onChangeQty(pendingItem, 1);
                        }}
                        className={`w-7 h-7 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer disabled:opacity-40`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={isForeignOrder}
                      onClick={() => {
                        if (isForeignOrder) return;
                        setNoteTarget(pendingItem);
                        setNoteDraft(
                          deserializeGroupInstanceFromItem(pendingItem)
                            ? extractManualNoteFromComanda(pendingItem.notas_comanda)
                            : pendingItem.notas_comanda || ''
                        );
                      }}
                      className="h-7 px-2 border border-amber-500/40 bg-amber-500/15 text-amber-500 font-mono text-[10px] font-bold uppercase cursor-pointer disabled:opacity-40"
                    >
                      +Nota
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}

      <footer className={`${t.surface} border-t ${t.border} px-3 py-2 flex items-center gap-2 shrink-0`}>
        <button
          type="button"
          onClick={() => setShowOrderSheet(true)}
          className={`h-11 px-3 border ${t.secondaryBtn} font-mono text-[11px] font-bold uppercase flex items-center gap-2 shrink-0 cursor-pointer`}
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Pedido ({itemsActivos.length})</span>
        </button>

        <button
          type="button"
          disabled={busy || itemsActivos.length === 0 || isForeignOrder}
          onClick={() => {
            if (isForeignOrder) return;
            const now = Date.now();
            if (now - lastActionTapRef.current < 800) return;
            lastActionTapRef.current = now;
            handleTriggerSendComanda();
          }}
          className="flex-1 h-11 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 text-white font-mono text-xs font-bold uppercase tracking-[0.06em] flex items-center justify-center gap-2 cursor-pointer"
        >
          <ChefHat className="w-4 h-4" />
          <span>
            {isForeignOrder
              ? 'Solo Consulta'
              : totalPendingUnits > 0
                ? `Enviar Comanda (${totalPendingUnits})`
                : 'Reenviar Comanda'}
          </span>
        </button>
      </footer>

      {showOrderSheet && (
        <div
          onClick={() => setShowOrderSheet(false)}
          className="fixed inset-0 z-40 bg-black/60 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xl ${t.surface} border-t ${t.border} max-h-[84dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between shrink-0`}>
              <div>
                <div className={`font-mono text-[10px] uppercase tracking-[0.12em] ${t.micro}`}>
                  RESUMEN DE CUENTA
                </div>
                <h3 className="font-extrabold text-sm">
                  {titleLabel} · {formatMoney(orden.gran_total)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderSheet(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`flex-1 overflow-y-auto divide-y ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'}`}>
              {itemsActivos.length === 0 ? (
                <div className={`p-8 text-center text-xs ${t.muted}`}>
                  Aún no hay productos agregados a esta cuenta.
                </div>
              ) : (
                <>
                  {itemsPendientes.length > 0 && (
                    <div className="bg-amber-500/15 px-4 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-amber-500">
                      Por enviar a cocina ({itemsPendientes.length})
                    </div>
                  )}
                  {groupedPendientes.map(({ item: it, isMenuDia, isGroupHeader, menuSequence }) => {
                    const parsedGroup = deserializeGroupInstanceFromItem(it);
                    const isIncompleteGroup = parsedGroup?.meta.status === 'EN_CONSTRUCCION';
                    return (
                    <div key={it.id} className={`p-3.5 space-y-2 ${t.surface}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isMenuDia && isGroupHeader && menuSequence && (
                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-blue-500">
                              Menú #{menuSequence}
                            </span>
                          )}
                          {parsedGroup && (
                            <span
                              className={`font-mono text-[9px] font-bold uppercase px-1.5 py-0.5 border ${
                                isIncompleteGroup
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                              }`}
                            >
                              {isIncompleteGroup ? 'En construcción' : 'Completo'}
                            </span>
                          )}
                        </div>
                        {parsedGroup && !isForeignOrder && (
                          <button
                            type="button"
                            onClick={() => {
                              setComposerState((prev) => focusGroupInstanceFromTicket(prev, it, productos));
                              setShowOrderSheet(false);
                            }}
                            className="h-7 px-2 border border-blue-500/40 bg-blue-500/10 text-blue-500 font-mono text-[10px] font-bold uppercase cursor-pointer"
                          >
                            Editar grupo
                          </button>
                        )}
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className={`font-bold text-sm ${t.text}`}>{it.nombre_producto}</div>
                          {parsedGroup && (() => {
                            const parentProd = catalogById.get(parsedGroup.meta.parent_producto_id);
                            const selectedIds = new Set(parsedGroup.selections.map((s) => s.grupo_id));
                            const pendingGroups = isIncompleteGroup && parentProd
                              ? getSortedGroups(parentProd).filter(
                                  (g) => (g.obligatorio || (g.min_selecciones ?? 0) > 0) && !selectedIds.has(g.id)
                                )
                              : [];
                            if (parsedGroup.selections.length === 0 && pendingGroups.length === 0) return null;
                            return (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {parsedGroup.selections.map((sel) => (
                                  <span
                                    key={`${sel.grupo_id}-${sel.opcion_id}`}
                                    className={`px-1.5 py-0.5 border ${t.border} ${t.panel} font-mono text-[10px] ${t.muted}`}
                                  >
                                    {sel.grupo_nombre}: {sel.opcion_nombre}
                                  </span>
                                ))}
                                {pendingGroups.map((pg) => (
                                  <span
                                    key={`${it.id}-pending-${pg.id}`}
                                    className="px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/15 font-mono text-[10px] font-semibold text-amber-500"
                                  >
                                    {pg.nombre.toUpperCase()}: Pendiente...
                                  </span>
                                ))}
                              </div>
                            );
                          })()}
                          {(() => {
                            const manualNote = parsedGroup
                              ? extractManualNoteFromComanda(it.notas_comanda)
                              : (it.notas_comanda ?? '').trim();
                            return manualNote ? (
                              <div className="mt-1 inline-block px-2 py-0.5 bg-amber-500/15 border border-amber-500/40 text-[11px] font-semibold text-amber-500">
                                Cocina: {manualNote}
                              </div>
                            ) : null;
                          })()}
                        </div>
                        <span className="font-mono font-extrabold text-sm tabular-nums shrink-0">
                          {formatMoney(it.subtotal)}
                        </span>
                      </div>

                      {!isForeignOrder ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onChangeQty(it, -1)}
                              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="font-mono font-extrabold text-sm min-w-[24px] text-center">
                              {it.cantidad}
                            </span>
                            <button
                              type="button"
                              onClick={() => onChangeQty(it, 1)}
                              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setNoteTarget(it);
                                setNoteDraft(
                                  parsedGroup
                                    ? extractManualNoteFromComanda(it.notas_comanda)
                                    : it.notas_comanda || ''
                                );
                              }}
                              className="h-9 px-2.5 border border-amber-500/40 bg-amber-500/15 text-amber-500 text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Nota</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveItem(it)}
                              className={`w-9 h-9 border ${t.border} text-rose-500 flex items-center justify-center cursor-pointer`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className={`font-mono text-[10px] font-bold uppercase ${t.muted}`}>
                          Cant: {it.cantidad} · Solo lectura
                        </div>
                      )}
                    </div>
                    );
                  })}

                  {itemsComandados.length > 0 && (
                    <div className={`${t.panel} px-4 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] ${t.muted}`}>
                      Ya comandados en cocina ({itemsComandados.length})
                    </div>
                  )}
                  {groupedComandados.map(({ item: it, isMenuDia, isGroupHeader, menuSequence }) => {
                    const parsedCmdGroup = deserializeGroupInstanceFromItem(it);
                    const manualCmdNote = parsedCmdGroup
                      ? extractManualNoteFromComanda(it.notas_comanda)
                      : (it.notas_comanda ?? '').trim();
                    return (
                    <div key={it.id} className={`px-4 py-2.5 flex items-center justify-between gap-2 ${t.panel}`}>
                      <div className="min-w-0">
                        {isMenuDia && isGroupHeader && menuSequence && (
                          <div className="font-mono text-[9px] font-bold uppercase tracking-[0.08em] text-blue-500">
                            Menú #{menuSequence}
                          </div>
                        )}
                        <div className={`text-xs font-bold ${t.text} truncate`}>
                          {it.cantidad}x {it.nombre_producto}
                        </div>
                        {manualCmdNote && (
                          <div className={`text-[11px] ${t.muted} truncate`}>Nota: {manualCmdNote}</div>
                        )}
                      </div>
                      <span className={`font-mono text-xs font-bold tabular-nums ${t.muted} shrink-0`}>
                        {formatMoney(it.subtotal)}
                      </span>
                    </div>
                    );
                  })}
                </>
              )}
            </div>

            <div className={`p-3 border-t ${t.border} ${t.surface} flex gap-2`}>
              <button
                type="button"
                disabled={busy || itemsActivos.length === 0}
                onClick={() => {
                  const now = Date.now();
                  if (now - lastActionTapRef.current < 700) return;
                  lastActionTapRef.current = now;
                  setShowOrderSheet(false);
                  onPrintPrecuenta();
                }}
                className={`h-11 px-3 border ${t.secondaryBtn} font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer`}
              >
                <Printer className="w-4 h-4" />
                <span>Prefactura</span>
              </button>
              {!isForeignOrder && (
                <button
                  type="button"
                  disabled={busy || itemsActivos.length === 0}
                  onClick={() => {
                    const now = Date.now();
                    if (now - lastActionTapRef.current < 800) return;
                    lastActionTapRef.current = now;
                    setShowOrderSheet(false);
                    handleTriggerSendComanda();
                  }}
                  className="flex-1 h-11 bg-[#1D4ED8] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <ChefHat className="w-4 h-4" />
                  <span>{totalPendingUnits > 0 ? 'Enviar Comanda a Cocina' : 'Reenviar Comanda'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {noteTarget && (
        <div
          onClick={() => setNoteTarget(null)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} p-4 space-y-3 safe-area-pb`}
          >
            <div className={`flex items-center justify-between border-b ${t.border} pb-2`}>
              <span className="font-bold text-sm truncate">Nota: {noteTarget.nombre_producto}</span>
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setNoteDraft((prev) =>
                      prev.trim() ? `${prev.trim()}, ${chip}` : chip
                    )
                  }
                  className={`px-2.5 py-1.5 border ${t.secondaryBtn} text-xs font-semibold cursor-pointer`}
                >
                  + {chip}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Ej: Término 3/4, sin cebolla, salsa aparte..."
              className={`w-full p-2.5 border ${t.input} text-sm outline-none`}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNoteDraft('')}
                className={`px-3 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Limpiar
              </button>
              <button
                type="button"
                onClick={() => {
                  const parsedNoteTarget = deserializeGroupInstanceFromItem(noteTarget);
                  const nextNote = parsedNoteTarget
                    ? formatGroupSelectionsNote(parsedNoteTarget.selections, noteDraft)
                    : noteDraft;
                  onUpdateNote(noteTarget, nextNote);
                  setNoteTarget(null);
                }}
                className={`flex-1 h-10 ${t.primaryBtn} font-mono text-xs font-bold uppercase cursor-pointer`}
              >
                Guardar Nota
              </button>
            </div>
          </div>
        </div>
      )}

      {showOrderNoteSheet && onUpdateOrderNote && !isForeignOrder && (
        <div
          onClick={() => setShowOrderNoteSheet(false)}
          className="fixed inset-0 z-[72] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} p-4 space-y-3 safe-area-pb`}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="font-bold text-sm">Nota Ticket</div>
                <div className={`text-xs ${t.muted}`}>
                  Observación general para cocina y tirilla (máx. 280)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderNoteSheet(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_ORDER_NOTE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setOrderNoteDraft((prev) =>
                      prev.trim() ? `${prev.trim()}, ${chip}`.slice(0, 280) : chip
                    )
                  }
                  className={`px-2.5 py-1.5 border ${t.secondaryBtn} text-xs font-semibold cursor-pointer`}
                >
                  + {chip}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              maxLength={280}
              value={orderNoteDraft}
              onChange={(e) => setOrderNoteDraft(e.target.value)}
              placeholder="Ej: Empacar aparte, cliente con prisa, cubiertos extra..."
              className={`w-full p-2.5 border ${t.input} text-sm outline-none`}
            />

            <div className="flex items-center justify-between gap-2">
              <span className={`font-mono text-[10px] ${t.muted}`}>
                {orderNoteDraft.length}/280
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOrderNoteDraft('')}
                  className={`px-3 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  disabled={isForeignOrder}
                  onClick={() => {
                    onUpdateOrderNote(orderNoteDraft);
                    setShowOrderNoteSheet(false);
                  }}
                  className={`px-4 h-10 ${t.primaryBtn} font-mono text-xs font-bold uppercase cursor-pointer disabled:opacity-40`}
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showMobilePrincipioPicker && !isForeignOrder && (
        <div
          onClick={() => setShowMobilePrincipioPicker(false)}
          className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} max-h-[80dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between`}>
              <div>
                <div className="font-bold text-sm">Seleccionar Principio</div>
                <div className={`text-[11px] ${t.muted}`}>Se guardará como nota debajo de Porc principio</div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobilePrincipioPicker(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto grid grid-cols-2 gap-2">
              {principioOptions.map((tag) => {
                const isSin = tag === 'Sin Principio';
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      handlePickPrincipioTag(tag);
                      setShowMobilePrincipioPicker(false);
                    }}
                    className={`p-3 border text-left font-bold text-xs cursor-pointer ${
                      isSin
                        ? `${t.secondaryBtn}`
                        : t.isDark
                          ? 'bg-amber-950/40 border-amber-700/40 text-amber-100'
                          : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <PosConfirmSendComandaModal
        isOpen={showConfirmSendModal && pendingKitchenItems.length > 0}
        ordenId={orden.id}
        ordenLabel={
          orden.mesa_numero
            ? `Mesa ${orden.mesa_numero}`
            : orden.canal_venta === 'DOMICILIO'
              ? `Domicilio · ${orden.consecutivo}`
              : `Para Llevar · ${orden.consecutivo}`
        }
        pendingKitchenItems={pendingKitchenItems}
        incompleteGroups={confirmSendIncompleteGroups}
        initialNotaGeneral={orden.observaciones || ''}
        themeMode={themeMode}
        isSubmitting={busy}
        onClose={() => {
          setShowConfirmSendModal(false);
          setConfirmSendIncompleteGroups([]);
        }}
        onCompleteIncompleteGroup={(first) => {
          setShowConfirmSendModal(false);
          setConfirmSendIncompleteGroups([]);
          setComposerState((prev) => focusGroupInstanceFromTicket(prev, first.item, productos));
        }}
        onConfirmSend={({ promoteIncomplete, notaGeneral, idempotencyKey }) => {
          let promoted: PromotedGroupItemUpdate[] | undefined;
          if (promoteIncomplete) {
            promoted = promoteIncompleteGroupInstancesToComplete(itemsPendientes);
            const starter = menuDiaRoot
              ? (getPrincipalGroup(menuDiaRoot) ?? getSortedGroups(menuDiaRoot)[0])
              : null;
            setComposerState((prev) => ({
              ...prev,
              activeGroupInstanceId: null,
              queueInstanceIds: [],
              activeCategoryId:
                prev.rootTab === 'MENU_DEL_DIA' ? (starter?.id ?? null) : prev.activeCategoryId,
              manualBacktrackActive: false,
            }));
          }
          setShowConfirmSendModal(false);
          setConfirmSendIncompleteGroups([]);
          onSendComanda(promoted, { idempotencyKey, notaGeneral });
        }}
      />

      {confirmResendComanda && (
        <div
          onClick={() => setConfirmResendComanda(false)}
          className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm ${t.surface} border ${t.border} p-4 space-y-3`}
          >
            <div className="font-bold text-sm">Comanda ya enviada anteriormente</div>
            <p className={`text-xs ${t.muted} leading-relaxed`}>
              Todos los productos de este ticket ya fueron enviados a cocina. ¿Deseas imprimir y reenviar la comanda nuevamente?
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResendComanda(false)}
                className={`flex-1 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmResendComanda(false);
                  onSendComanda();
                }}
                className="flex-1 h-10 bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
              >
                Sí, Reenviar
              </button>
            </div>
          </div>
        </div>
      )}

      {showCancelCommandedModal && onCancelCommandedOrder && (
        <div
          onClick={() => !cancellingCommanded && setShowCancelCommandedModal(false)}
          className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm ${t.surface} border ${t.border} p-4 space-y-3`}
          >
            <div className="flex items-center justify-between border-b pb-2 border-rose-500/30">
              <span className="font-bold text-sm text-rose-500">Cancelar Ticket Comandado</span>
              <button
                type="button"
                disabled={cancellingCommanded}
                onClick={() => setShowCancelCommandedModal(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs ${t.muted}`}>
              Este ticket ya tiene ítems enviados a cocina. Requiere justificación y el PIN de 4 dígitos de <b>Eliana</b>, <b>Arturo</b> o <b>Jackeline</b>.
            </p>
            <div className="space-y-2">
              <input
                type="text"
                value={cancelMotivo}
                onChange={(e) => setCancelMotivo(e.target.value)}
                placeholder="Motivo de cancelación..."
                className={`w-full h-9 px-3 border ${t.input} text-xs outline-none`}
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={cancelPin}
                onChange={(e) => setCancelPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="PIN Admin (4 dígitos)"
                className={`w-full h-10 px-3 border ${t.input} font-mono text-sm tracking-[0.25em] text-center outline-none`}
              />
            </div>
            {cancelErr && (
              <div className="p-2 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold text-center">
                {cancelErr}
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={cancellingCommanded}
                onClick={() => setShowCancelCommandedModal(false)}
                className={`flex-1 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Volver
              </button>
              <button
                type="button"
                disabled={cancellingCommanded || !cancelMotivo.trim() || cancelPin.length !== 4}
                onClick={async () => {
                  setCancellingCommanded(true);
                  setCancelErr(null);
                  try {
                    await onCancelCommandedOrder({
                      motivo: cancelMotivo.trim(),
                      authorizer_pin: cancelPin,
                    });
                    setShowCancelCommandedModal(false);
                  } catch (err: unknown) {
                    setCancelErr(err instanceof Error ? err.message : 'PIN inválido o error cancelando.');
                  } finally {
                    setCancellingCommanded(false);
                  }
                }}
                className="flex-1 h-10 bg-rose-600 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                {cancellingCommanded ? 'Validando...' : 'Autorizar y Cancelar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tableActionMode && (
        <div
          onClick={() => setTableActionMode(null)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} max-h-[80dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between`}>
              <span className="font-bold text-sm">
                {tableActionMode === 'MOVER' ? 'Mover pedido a otra mesa libre' : 'Unir con mesa libre'}
              </span>
              <button
                type="button"
                onClick={() => setTableActionMode(null)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto grid grid-cols-2 gap-2">
              {mesasDisponibles
                .filter((m) => m.estado === 'LIBRE' && m.numero !== orden.mesa_numero)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      const mode = tableActionMode;
                      setTableActionMode(null);
                      if (mode === 'MOVER') onTransferMesa(m.numero);
                      else onUnirMesa(m.numero);
                    }}
                    className={`p-3 border ${t.secondaryBtn} text-left cursor-pointer`}
                  >
                    <div className="font-bold text-sm">{m.nombre}</div>
                    <div className={`font-mono text-[10px] ${t.muted}`}>{m.zona}</div>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

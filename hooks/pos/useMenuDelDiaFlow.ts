import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PosOrdenItem, ProductoVenta } from '@/components/pos/types';
import type { OpcionRapidaMenu, OpcionSopaMenu } from '@/lib/empresaConfig';
import {
  EN_MESA_VIRTUAL_ID,
  getMenuDelDiaItems,
  isPorcPrincipioProduct,
  PARA_LLEVAR_VIRTUAL_ID,
  resolveMenuComponentProduct,
  SIN_PRINCIPIO_VIRTUAL_ID,
  SIN_PRINCIPIO_VIRTUAL_PRODUCT,
  SIN_SOPA_VIRTUAL_ID,
  type MenuDelDiaItemRole,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';

export interface PrincipioModalTarget {
  itemId: string;
  ordenId: string;
  productName: string;
}

export interface AppendMenuDiaNotePayload {
  itemId: string;
  ordenId?: string;
  noteFragment: string;
}

export interface AppendMenuDiaProductMeta {
  menuGroupId: string;
  menuRole: MenuDelDiaItemRole;
}

export interface ApplyMenuDiaSurchargePayload {
  itemId: string | null;
  menuGroupId: string;
  ordenId?: string;
  surcharge: number;
}

export interface UseMenuDelDiaFlowParams {
  productos: ProductoVenta[];
  captureInput: string;
  opcionesPrincipioMenu?: string[];
  opcionesPrincipioDetalleMenu?: OpcionRapidaMenu[];
  opcionesSopaMenu?: OpcionSopaMenu[];
  itemsActivos: PosOrdenItem[];
  ordenActivaId?: string;
  areEquivalentOrderIds?: (a: string | null | undefined, b: string | null | undefined) => boolean;
  activeWaiterKey?: string | null;
  onAppendMenuProduct: (prod: ProductoVenta, meta: AppendMenuDiaProductMeta) => string | void;
  onAddSurchargeToMenuProteina?: (payload: ApplyMenuDiaSurchargePayload) => void;
  onAppendNoteToItem: (payload: AppendMenuDiaNotePayload) => void;
  onClearCaptureAndFocus: () => void;
  onFocusCapture: () => void;
}

export interface MenuDelDiaFlowState {
  step: MenuDelDiaStep;
  principioUnfolded: boolean;
  completed: Partial<Record<MenuDelDiaStep, string>>;
  banner: string | null;
}

export function createInitialMenuDelDiaFlowState(): MenuDelDiaFlowState {
  return {
    step: 'PROTEINA',
    principioUnfolded: false,
    completed: {},
    banner: null,
  };
}

/** Concatena un fragmento a `notas_comanda` evitando duplicados sin distinción de mayúsculas. */
export function formatMenuDiaNote(
  prevNote: string | null | undefined,
  noteFragment: string
): string {
  const cleanPrev = (prevNote || '').trim();
  const cleanFragment = noteFragment.trim();
  if (!cleanFragment) return cleanPrev;
  if (cleanPrev.toUpperCase().includes(cleanFragment.toUpperCase())) {
    return cleanPrev;
  }
  return cleanPrev ? `${cleanPrev} · ${cleanFragment}` : cleanFragment;
}

/** Resuelve el ítem destino al aplicar un tag de principio dentro del paso PRINCIPIO. */
export function resolvePrincipioTargetItem(itemsActivos: PosOrdenItem[]): PosOrdenItem | undefined {
  return (
    [...itemsActivos]
      .reverse()
      .find(
        (it) =>
          it.estado_comanda === 'PENDIENTE' &&
          it.nombre_producto.toLowerCase().includes('principio')
      ) || itemsActivos[itemsActivos.length - 1]
  );
}

/** Evalúa si un producto capturado fuera del panel debe disparar el modal de selección de principio. */
export function shouldTriggerPrincipioModal(
  prod: Pick<ProductoVenta, 'codigo' | 'nombre'> | null | undefined,
  extraOpts?: { notas_comanda?: string | null; viaMenuDiaPanel?: boolean }
): boolean {
  return (
    isPorcPrincipioProduct(prod) &&
    !extraOpts?.notas_comanda &&
    !extraOpts?.viaMenuDiaPanel
  );
}

/** Aplica la transición de estado al seleccionar un producto (real o virtual) del Menú del Día. */
export function transitionAfterPickMenuProduct(
  state: MenuDelDiaFlowState,
  prod: Pick<ProductoVenta, 'id' | 'nombre' | 'recargo_menu_dia'>
): MenuDelDiaFlowState {
  if (state.step === 'PROTEINA') {
    return {
      ...state,
      step: 'PRINCIPIO',
      principioUnfolded: false,
      completed: { ...state.completed, PROTEINA: prod.nombre },
    };
  }
  if (state.step === 'PRINCIPIO') {
    const label = prod.id === SIN_PRINCIPIO_VIRTUAL_ID ? 'Sin Principio' : prod.nombre;
    return {
      ...state,
      step: 'SOPA',
      principioUnfolded: false,
      completed: { ...state.completed, PRINCIPIO: label },
    };
  }
  if (state.step === 'SOPA') {
    const label = prod.id === SIN_SOPA_VIRTUAL_ID ? 'Sin Sopa' : prod.nombre;
    return {
      ...state,
      step: 'LLEVAR',
      principioUnfolded: false,
      completed: { ...state.completed, SOPA: label },
    };
  }
  return {
    step: 'PROTEINA',
    principioUnfolded: false,
    completed: {},
    banner:
      prod.id === PARA_LLEVAR_VIRTUAL_ID || (prod.id !== EN_MESA_VIRTUAL_ID && Number((prod as ProductoVenta).precio_total || 0) > 0)
        ? 'Menú del Día armado (Para llevar +$1.000). Listo para otro menú.'
        : 'Menú del Día armado (En mesa · $0). Listo para otro menú.',
  };
}

/** Aplica la transición de estado al seleccionar un tag de principio. */
export function transitionAfterPickPrincipioTag(
  state: MenuDelDiaFlowState,
  tag: string
): MenuDelDiaFlowState {
  if (tag === 'Sin Principio') {
    return transitionAfterPickMenuProduct(state, SIN_PRINCIPIO_VIRTUAL_PRODUCT);
  }
  return {
    ...state,
    principioUnfolded: false,
    completed: { ...state.completed, PRINCIPIO: tag },
    step: 'SOPA',
  };
}

export function useMenuDelDiaFlow({
  productos,
  captureInput,
  opcionesPrincipioMenu,
  opcionesPrincipioDetalleMenu,
  opcionesSopaMenu,
  itemsActivos,
  ordenActivaId,
  areEquivalentOrderIds,
  activeWaiterKey,
  onAppendMenuProduct,
  onAddSurchargeToMenuProteina,
  onAppendNoteToItem,
  onClearCaptureAndFocus,
  onFocusCapture,
}: UseMenuDelDiaFlowParams) {
  const [menuDiaStep, setMenuDiaStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [menuDiaPrincipioUnfolded, setMenuDiaPrincipioUnfolded] = useState(false);
  const [principioModalTarget, setPrincipioModalTarget] = useState<PrincipioModalTarget | null>(null);
  const [menuDiaCompleted, setMenuDiaCompleted] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [menuDiaBanner, setMenuDiaBanner] = useState<string | null>(null);
  const menuDiaBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeMenuGroupIdRef = useRef<string | null>(null);
  const activeProteinaItemIdRef = useRef<string | null>(null);
  const prevOrdenIdRef = useRef<string | undefined>(ordenActivaId);
  const prevWaiterKeyRef = useRef<string | null | undefined>(activeWaiterKey);

  useEffect(() => {
    const prev = prevOrdenIdRef.current;
    const next = ordenActivaId;
    prevOrdenIdRef.current = next;
    if (prev === next) return;
    if (prev && next && areEquivalentOrderIds?.(prev, next)) return;
    if ((prev && next && prev !== next) || (prev && !next)) {
      activeMenuGroupIdRef.current = null;
      activeProteinaItemIdRef.current = null;
      const initial = createInitialMenuDelDiaFlowState();
      setMenuDiaStep(initial.step);
      setMenuDiaPrincipioUnfolded(initial.principioUnfolded);
      setMenuDiaCompleted(initial.completed);
    }
  }, [ordenActivaId]);

  useEffect(() => {
    const prevWaiter = prevWaiterKeyRef.current;
    prevWaiterKeyRef.current = activeWaiterKey;
    if (prevWaiter === undefined || prevWaiter === activeWaiterKey) return;
    activeMenuGroupIdRef.current = null;
    activeProteinaItemIdRef.current = null;
    const initial = createInitialMenuDelDiaFlowState();
    setMenuDiaStep(initial.step);
    setMenuDiaPrincipioUnfolded(initial.principioUnfolded);
    setMenuDiaCompleted(initial.completed);
  }, [activeWaiterKey]);

  useEffect(() => {
    const trackedGroupId = activeMenuGroupIdRef.current;
    if (!trackedGroupId) return;
    const stillHasPendingItem = itemsActivos.some((it) => {
      if (it.estado_comanda !== 'PENDIENTE') return false;
      const comps = Array.isArray(it.componentes_compuesto) ? it.componentes_compuesto : [];
      return comps.some((c) => c?.grupo === 'MENU_GRUPO' && c?.opcion === trackedGroupId);
    });
    if (!stillHasPendingItem) {
      activeMenuGroupIdRef.current = null;
      activeProteinaItemIdRef.current = null;
      const initial = createInitialMenuDelDiaFlowState();
      setMenuDiaStep(initial.step);
      setMenuDiaPrincipioUnfolded(initial.principioUnfolded);
      setMenuDiaCompleted(initial.completed);
    }
  }, [itemsActivos]);

  useEffect(() => {
    return () => {
      if (menuDiaBannerTimerRef.current) {
        clearTimeout(menuDiaBannerTimerRef.current);
      }
    };
  }, []);

  const showBanner = useCallback((message: string) => {
    setMenuDiaBanner(message);
    if (menuDiaBannerTimerRef.current) clearTimeout(menuDiaBannerTimerRef.current);
    menuDiaBannerTimerRef.current = setTimeout(() => setMenuDiaBanner(null), 3200);
  }, []);

  const menuDiaFlatItems = useMemo(() => {
    const { suggestions, extraMatches } = getMenuDelDiaItems(productos, menuDiaStep, captureInput, {
      includePrincipioTags: menuDiaPrincipioUnfolded,
      customPrincipioTags: opcionesPrincipioMenu,
      customPrincipioOptions: opcionesPrincipioDetalleMenu,
      customSopaOptions: opcionesSopaMenu,
    });
    return [...suggestions, ...extraMatches];
  }, [
    productos,
    menuDiaStep,
    captureInput,
    menuDiaPrincipioUnfolded,
    opcionesPrincipioMenu,
    opcionesPrincipioDetalleMenu,
    opcionesSopaMenu,
  ]);

  const handlePickMenuDiaProduct = useCallback(
    (prod: ProductoVenta) => {
      const ensureGroupId = () => {
        if (!activeMenuGroupIdRef.current) {
          activeMenuGroupIdRef.current = `md-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        }
        return activeMenuGroupIdRef.current;
      };

      if (menuDiaStep === 'PROTEINA') {
        const groupId = `md-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const resolved = resolveMenuComponentProduct(prod, productos, 'PROTEINA');
        const createdId = onAppendMenuProduct(resolved, {
          menuGroupId: groupId,
          menuRole: 'PROTEINA',
        });
        activeMenuGroupIdRef.current = groupId;
        activeProteinaItemIdRef.current = typeof createdId === 'string' ? createdId : null;
      } else if (menuDiaStep === 'PRINCIPIO') {
        const groupId = ensureGroupId();
        const resolved = resolveMenuComponentProduct(prod, productos, 'PRINCIPIO');
        onAppendMenuProduct(resolved, {
          menuGroupId: groupId,
          menuRole: 'PRINCIPIO',
        });
        const recargo = Math.max(0, Math.round(Number(prod.recargo_menu_dia || 0)));
        if (recargo > 0) {
          onAddSurchargeToMenuProteina?.({
            itemId: activeProteinaItemIdRef.current,
            menuGroupId: groupId,
            ordenId: ordenActivaId,
            surcharge: recargo,
          });
        }
      } else if (menuDiaStep === 'SOPA') {
        const groupId = ensureGroupId();
        const resolved = resolveMenuComponentProduct(prod, productos, 'SOPA');
        onAppendMenuProduct(resolved, {
          menuGroupId: groupId,
          menuRole: 'SOPA',
        });
        const recargo = Math.max(0, Math.round(Number(prod.recargo_menu_dia || 0)));
        if (recargo > 0) {
          onAddSurchargeToMenuProteina?.({
            itemId: activeProteinaItemIdRef.current,
            menuGroupId: groupId,
            ordenId: ordenActivaId,
            surcharge: recargo,
          });
        }
      } else if (menuDiaStep === 'LLEVAR') {
        const isParaLlevar =
          prod.id === PARA_LLEVAR_VIRTUAL_ID ||
          (prod.id !== EN_MESA_VIRTUAL_ID && Number(prod.precio_total || 0) > 0);
        if (isParaLlevar) {
          const groupId = ensureGroupId();
          const resolved = resolveMenuComponentProduct(prod, productos, 'LLEVAR');
          onAppendMenuProduct(resolved, {
            menuGroupId: groupId,
            menuRole: 'LLEVAR',
          });
        }
        activeMenuGroupIdRef.current = null;
        activeProteinaItemIdRef.current = null;
      }

      onClearCaptureAndFocus();
      const next = transitionAfterPickMenuProduct(
        {
          step: menuDiaStep,
          principioUnfolded: menuDiaPrincipioUnfolded,
          completed: menuDiaCompleted,
          banner: menuDiaBanner,
        },
        prod
      );
      setMenuDiaPrincipioUnfolded(next.principioUnfolded);
      setMenuDiaCompleted(next.completed);
      setMenuDiaStep(next.step);
      if (next.banner) {
        showBanner(next.banner);
      }
    },
    [
      productos,
      ordenActivaId,
      onClearCaptureAndFocus,
      onAppendMenuProduct,
      onAddSurchargeToMenuProteina,
      menuDiaStep,
      menuDiaPrincipioUnfolded,
      menuDiaCompleted,
      menuDiaBanner,
      showBanner,
    ]
  );

  const handlePickPrincipioTag = useCallback(
    (tag: string) => {
      if (tag === 'Sin Principio') {
        handlePickMenuDiaProduct(SIN_PRINCIPIO_VIRTUAL_PRODUCT);
        return;
      }
      handlePickMenuDiaProduct({
        id: `__PRINCIPIO_TAG__${tag}`,
        codigo: '00',
        nombre: tag,
        categoria: 'ACOMPAÑAMIENTOS',
        precio_total: 0,
        precio_neto: 0,
        paso_menu_dia: 'PRINCIPIO',
        requiere_comanda: true,
      });
    },
    [handlePickMenuDiaProduct]
  );

  const handleResetMenuDia = useCallback(() => {
    activeMenuGroupIdRef.current = null;
    activeProteinaItemIdRef.current = null;
    const initial = createInitialMenuDelDiaFlowState();
    setMenuDiaStep(initial.step);
    setMenuDiaPrincipioUnfolded(initial.principioUnfolded);
    setMenuDiaCompleted(initial.completed);
    setMenuDiaBanner(initial.banner);
    onClearCaptureAndFocus();
  }, [onClearCaptureAndFocus]);

  const handleSelectPrincipioModal = useCallback(
    (tag: string) => {
      const target = principioModalTarget;
      setPrincipioModalTarget(null);
      if (!target) {
        onFocusCapture();
        return;
      }
      const formattedNote = tag === 'Sin Principio' ? 'Sin Principio' : `Principio: ${tag}`;
      onAppendNoteToItem({
        itemId: target.itemId,
        ordenId: target.ordenId,
        noteFragment: formattedNote,
      });
      onFocusCapture();
    },
    [principioModalTarget, onAppendNoteToItem, onFocusCapture]
  );

  return {
    menuDiaStep,
    setMenuDiaStep,
    menuDiaPrincipioUnfolded,
    setMenuDiaPrincipioUnfolded,
    principioModalTarget,
    setPrincipioModalTarget,
    menuDiaCompleted,
    menuDiaBanner,
    menuDiaFlatItems,
    handlePickMenuDiaProduct,
    handlePickPrincipioTag,
    handleResetMenuDia,
    handleSelectPrincipioModal,
  };
}

import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type {
  OperarioPos,
  PosMesa,
  PosOrden,
  PosOrdenItem,
  PosTab,
  ProductoVenta,
  SesionCaja,
} from '@/components/pos/types';
import { hasActiveModalNavLayer } from '@/lib/elianaKeyboardNavEngine';
import {
  MENU_DEL_DIA_STEPS,
  PRINCIPIO_TAG_PREFIX,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import { openCashDrawer } from '@/lib/posHardwareBridge';
import type { ElianaPosConfig } from '@/lib/posConfig';
import type { EffectivePosPermissions } from '@/lib/posTerminalCapabilities';
import {
  deserializeGroupInstanceFromItem,
  extractManualNoteFromComanda,
} from '@/lib/posGroupComposerEngine';
import {
  getPosMesaGridColumns,
  moveTableScreenFocus,
} from '@/lib/tableGridKeyboardEngine';

export type PosNavZone = 'SEARCH' | 'CATEGORIES' | 'MENU_STEPS' | 'PRODUCTS' | 'TICKET';
export type MesasNavZone = 'ZONES' | 'TABLES' | 'MOSTRADOR';
export type DomNavMode = 'NEW_BTN' | 'CARDS';
export type ReenviarComandaFocusBtn = 'CANCEL' | 'CONFIRM';

export interface PosCursorState {
  navZone: PosNavZone;
  focusedProductIndex: number;
  mesasNavZone: MesasNavZone;
  focusedMesaIndex: number;
  domNavMode: DomNavMode;
  focusedDomIdx: number;
  focusedAsignarMesaIdx: number;
  focusedMeseroIdx: number;
  reenviarComandaFocusBtn: ReenviarComandaFocusBtn;
}

export interface PosCursorSetters {
  setNavZone: React.Dispatch<React.SetStateAction<PosNavZone>>;
  setFocusedProductIndex: React.Dispatch<React.SetStateAction<number>>;
  setMesasNavZone: React.Dispatch<React.SetStateAction<MesasNavZone>>;
  setFocusedMesaIndex: React.Dispatch<React.SetStateAction<number>>;
  setDomNavMode: React.Dispatch<React.SetStateAction<DomNavMode>>;
  setFocusedDomIdx: React.Dispatch<React.SetStateAction<number>>;
  setFocusedAsignarMesaIdx: React.Dispatch<React.SetStateAction<number>>;
  setFocusedMeseroIdx: React.Dispatch<React.SetStateAction<number>>;
  setReenviarComandaFocusBtn: React.Dispatch<React.SetStateAction<ReenviarComandaFocusBtn>>;
}

export interface UsePosKeyboardNavigationContext {
  // Sesión / Rol
  sesionActiva: SesionCaja | null;
  isComanderoMode: boolean;
  perms?: EffectivePosPermissions;
  activeWaiter: OperarioPos | null;
  posConfig: ElianaPosConfig;
  activeTab: PosTab;
  setActiveTab: React.Dispatch<React.SetStateAction<PosTab>>;

  // Datos y selección activa
  ordenActiva: PosOrden | null;
  itemsActivos: PosOrdenItem[];
  selectedItemId: string | null;
  setSelectedItemId: React.Dispatch<React.SetStateAction<string | null>>;
  captureInput: string;
  setCaptureInput: React.Dispatch<React.SetStateAction<string>>;
  setSmartSearchIdx: React.Dispatch<React.SetStateAction<number>>;
  smartSuggestionsLength: number;
  touchMode: boolean;
  categoriasProductos: string[];
  catFiltro: string;
  setCatFiltro: React.Dispatch<React.SetStateAction<string>>;
  productosFiltrados: ProductoVenta[];
  menuDiaStep: MenuDelDiaStep;
  setMenuDiaStep: React.Dispatch<React.SetStateAction<MenuDelDiaStep>>;
  menuDiaFlatItems: ProductoVenta[];
  isGroupComposerStepMode?: boolean;
  groupStepIds?: string[];
  activeGroupStepId?: string | null;
  onGroupStepChange?: (stepId: string) => void;
  groupGridLength?: number;
  onPickGroupGridIndex?: (idx: number) => void;
  hasOpenGroupProduct?: boolean;
  onBackToGroupsRoot?: () => void;
  isRootTabLocked?: boolean;
  onSelectCategoryTab?: (cat: string) => void;
  onEscapeComposerToTodas?: () => void;
  onCloseForeignPreview?: () => void;
  onToggleCatalog?: () => void;
  isTicketsDrawerOpen?: boolean;
  onToggleTicketsDrawer?: () => void;
  onCloseTicketsDrawer?: () => void;
  zonasDisponibles: string[];
  zonaFiltro: string;
  setZonaFiltro: React.Dispatch<React.SetStateAction<string>>;
  mesas: PosMesa[];
  setMesas: React.Dispatch<React.SetStateAction<PosMesa[]>>;
  mesasFiltradas: PosMesa[];
  mesaSearchInputRef?: React.RefObject<HTMLInputElement | null>;
  mesaQuery?: string;
  onMesaQueryDigit?: (digit: string) => void;
  onMesaQueryBackspace?: () => void;
  onMesaQueryClear?: () => void;
  ordenesDomicilio: PosOrden[];
  setOrdenes: React.Dispatch<React.SetStateAction<PosOrden[]>>;
  setOrdenActivaId: React.Dispatch<React.SetStateAction<string | null>>;
  operarios: OperarioPos[];
  meserosServicio: OperarioPos[];

  // Modales inline y estados de bloqueo
  showCobroModal: boolean;
  cerrarModalCobro: () => void;
  showAsignarClienteModal: boolean;
  setShowAsignarClienteModal: React.Dispatch<React.SetStateAction<boolean>>;
  setAsignarNombre: React.Dispatch<React.SetStateAction<string>>;
  setAsignarTel: React.Dispatch<React.SetStateAction<string>>;
  setShowTableActionsMenu: React.Dispatch<React.SetStateAction<boolean>>;
  showManualDrawerModal: boolean;
  setShowManualDrawerModal: React.Dispatch<React.SetStateAction<boolean>>;
  showVariosModal: boolean;
  setShowVariosModal: React.Dispatch<React.SetStateAction<boolean>>;
  showMayoreoModal: boolean;
  setShowMayoreoModal: React.Dispatch<React.SetStateAction<boolean>>;
  showArtComunModal: boolean;
  setShowArtComunModal: React.Dispatch<React.SetStateAction<boolean>>;
  showDomicilioModal: boolean;
  setShowDomicilioModal: React.Dispatch<React.SetStateAction<boolean>>;
  setDomModoConversion: React.Dispatch<React.SetStateAction<boolean>>;
  setDomNombre: React.Dispatch<React.SetStateAction<string>>;
  setDomTelefono: React.Dispatch<React.SetStateAction<string>>;
  setDomDireccion: React.Dispatch<React.SetStateAction<string>>;
  showVentasDiaModal: boolean;
  setShowVentasDiaModal: React.Dispatch<React.SetStateAction<boolean>>;
  showCreditosModal: boolean;
  setShowCreditosModal: React.Dispatch<React.SetStateAction<boolean>>;
  showSettingsModal: boolean;
  setShowSettingsModal: React.Dispatch<React.SetStateAction<boolean>>;
  showExitModal: boolean;
  setShowExitModal: React.Dispatch<React.SetStateAction<boolean>>;
  showCancelarTicketModal: boolean;
  setShowCancelarTicketModal: React.Dispatch<React.SetStateAction<boolean>>;
  showAsignarMeseroModal: boolean;
  setShowAsignarMeseroModal: React.Dispatch<React.SetStateAction<boolean>>;
  showAsignarMesaModal: boolean;
  setShowAsignarMesaModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowMoreToolsMenu: React.Dispatch<React.SetStateAction<boolean>>;
  showReenviarComandaModal: boolean;
  setShowReenviarComandaModal: React.Dispatch<React.SetStateAction<boolean>>;
  showConfirmSendComandaModal?: boolean;
  principioModalTarget: { itemId: string; ordenId: string; productName: string } | null;
  setPrincipioModalTarget: React.Dispatch<
    React.SetStateAction<{ itemId: string; ordenId: string; productName: string } | null>
  >;
  notaItemTarget: PosOrdenItem | null;
  setNotaItemTarget: React.Dispatch<React.SetStateAction<PosOrdenItem | null>>;
  setNotaItemText: React.Dispatch<React.SetStateAction<string>>;
  cashFlowModal: 'ENTRADA' | 'SALIDA' | null;
  setCashFlowModal: React.Dispatch<React.SetStateAction<'ENTRADA' | 'SALIDA' | null>>;
  showTableTransferModal: boolean;
  setShowTableTransferModal: React.Dispatch<React.SetStateAction<boolean>>;
  setTableTransferInitialTab: React.Dispatch<React.SetStateAction<'MOVER' | 'UNIR'>>;
  compoundWizardProd: ProductoVenta | null;
  domiciliarioTargetOrden: PosOrden | null;
  supervisorPrompt: { actionLabel: string; resolve: (pin: string | null) => void } | null;
  cancelCommandedTarget: PosOrdenItem | null;

  // Refs DOM / sync
  captureInputRef: React.RefObject<HTMLInputElement | null>;
  nuevoTicketBtnRef: React.RefObject<HTMLButtonElement | null>;
  ventaMostradorBtnRef: React.RefObject<HTMLButtonElement | null>;
  categoryBtnRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  productCardRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  menuDiaCardRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  ticketRowRefs: React.MutableRefObject<Record<string, HTMLTableRowElement | null>>;
  domCardRefs: React.MutableRefObject<Array<HTMLDivElement | null>>;
  zonaBtnRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  mesaCardRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  asignarMesaBtnRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  activeOrdenIdSyncRef: React.MutableRefObject<string | null>;

  // Acciones
  setActiveWaiter: React.Dispatch<React.SetStateAction<OperarioPos | null>>;
  setStandbyMode: React.Dispatch<React.SetStateAction<boolean>>;
  focusCapture: () => void;
  resolvePrinterTarget: (kind: 'CAJA' | 'COCINA' | 'PRECUENTA') => string;
  notify: (type: 'ok' | 'err', text: string) => void;
  abrirModalCobro: () => Promise<void> | void;
  openAsignarMesaModal: () => void;
  handleAsignarMesaSeleccionada: (mesa: PosMesa) => Promise<void> | void;
  handleEnviarComanda: (force?: boolean) => Promise<void> | void;
  handleNuevaVentaMostrador: () => void;
  handleImprimirPrecuenta: () => Promise<void> | void;
  handleDesasignarAMostrador: () => Promise<void> | void;
  handleAbrirMesa: (mesa: PosMesa) => Promise<void> | void;
  handleAgregarProducto: (prod: ProductoVenta, cantidad?: number) => Promise<void> | void;
  handlePickPrincipioTag: (tag: string) => void;
  handlePickMenuDiaProduct: (prod: ProductoVenta) => void;
  handleAnularItem: (item: PosOrdenItem) => Promise<void> | void;
  handleCambiarCantidadItem: (item: PosOrdenItem, delta: number) => Promise<void> | void;
  handleCambiarTicketDireccion: (delta: 1 | -1) => void;
  executePosAction: (action: string, payload: Record<string, unknown>) => Promise<unknown>;
  fetchPosState: (scope?: 'live' | 'full') => Promise<void>;
}

/**
 * Construye el listener `keydown` único leyendo siempre `latestContextRef` y `cursorRef`
 * para evitar re-suscripciones y *stale closures*.
 */
export function createPosKeyDownHandler(
  latestContextRef: React.MutableRefObject<UsePosKeyboardNavigationContext>,
  cursorRef: React.MutableRefObject<PosCursorState>,
  setters: PosCursorSetters
) {
  return (e: KeyboardEvent) => {
    const ctx = latestContextRef.current;
    const cur = cursorRef.current;

    if (ctx.isComanderoMode ? !ctx.activeWaiter : !ctx.sesionActiva) return;

    const target = e.target as HTMLElement | null;
    const isTextArea = target?.tagName === 'TEXTAREA';
    const isOtherInput = target?.tagName === 'INPUT' && target !== ctx.captureInputRef.current;

    const isAnyModalOpen =
      ctx.showCobroModal ||
      ctx.showAsignarClienteModal ||
      ctx.showVariosModal ||
      ctx.showMayoreoModal ||
      ctx.showArtComunModal ||
      ctx.showDomicilioModal ||
      ctx.showVentasDiaModal ||
      ctx.showCreditosModal ||
      ctx.showSettingsModal ||
      ctx.showManualDrawerModal ||
      ctx.showExitModal ||
      ctx.showCancelarTicketModal ||
      ctx.showAsignarMeseroModal ||
      ctx.showAsignarMesaModal ||
      ctx.showReenviarComandaModal ||
      Boolean(ctx.showConfirmSendComandaModal) ||
      Boolean(ctx.principioModalTarget) ||
      ctx.notaItemTarget !== null ||
      ctx.cashFlowModal !== null;

    if (e.key === 'Escape') {
      if (ctx.isTicketsDrawerOpen && ctx.onCloseTicketsDrawer) {
        e.preventDefault();
        ctx.onCloseTicketsDrawer();
        return;
      }
      e.preventDefault();
      if (ctx.showCobroModal) {
        ctx.cerrarModalCobro();
      }
      ctx.setShowAsignarClienteModal(false);
      ctx.setShowTableActionsMenu(false);
      ctx.setShowManualDrawerModal(false);
      ctx.setShowVariosModal(false);
      ctx.setShowMayoreoModal(false);
      ctx.setShowArtComunModal(false);
      ctx.setShowDomicilioModal(false);
      ctx.setDomModoConversion(false);
      ctx.setShowVentasDiaModal(false);
      ctx.setShowCreditosModal(false);
      ctx.setShowSettingsModal(false);
      ctx.setShowExitModal(false);
      ctx.setShowCancelarTicketModal(false);
      ctx.setShowAsignarMeseroModal(false);
      ctx.setShowAsignarMesaModal(false);
      ctx.setShowMoreToolsMenu(false);
      ctx.setShowReenviarComandaModal(false);
      ctx.setPrincipioModalTarget(null);
      ctx.setNotaItemTarget(null);
      ctx.setCashFlowModal(null);
      setters.setNavZone('SEARCH');
      ctx.focusCapture();
      return;
    }

    // Navegación 2D por teclado dentro del modal Asignar Mesa (Alt+S)
    if (ctx.showAsignarMesaModal && ctx.ordenActiva) {
      if (ctx.mesas.length === 0) return;
      const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 4 : 3;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(ctx.mesas.length - 1, cur.focusedAsignarMesaIdx + 1);
        setters.setFocusedAsignarMesaIdx(next);
        ctx.asignarMesaBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const prev = Math.max(0, cur.focusedAsignarMesaIdx - 1);
        setters.setFocusedAsignarMesaIdx(prev);
        ctx.asignarMesaBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = Math.min(ctx.mesas.length - 1, cur.focusedAsignarMesaIdx + cols);
        setters.setFocusedAsignarMesaIdx(next);
        ctx.asignarMesaBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = Math.max(0, cur.focusedAsignarMesaIdx - cols);
        setters.setFocusedAsignarMesaIdx(prev);
        ctx.asignarMesaBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const m = ctx.mesas[cur.focusedAsignarMesaIdx];
        if (m) void ctx.handleAsignarMesaSeleccionada(m);
        return;
      }
      return;
    }

    // Navegación por teclado dentro del modal Reenviar Comanda
    if (ctx.showReenviarComandaModal) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Tab') {
        e.preventDefault();
        setters.setReenviarComandaFocusBtn((p) => (p === 'CONFIRM' ? 'CANCEL' : 'CONFIRM'));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (cur.reenviarComandaFocusBtn === 'CONFIRM') {
          void ctx.handleEnviarComanda(true);
        } else {
          ctx.setShowReenviarComandaModal(false);
          ctx.focusCapture();
        }
        return;
      }
      return;
    }

    // Navegación por teclado dentro del modal Asignar Personal / Mesero (Alt+M)
    if (ctx.showAsignarMeseroModal && ctx.meserosServicio.length > 0) {
      const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setters.setFocusedMeseroIdx((i) => Math.min(ctx.meserosServicio.length - 1, i + 1));
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setters.setFocusedMeseroIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setters.setFocusedMeseroIdx((i) => Math.min(ctx.meserosServicio.length - 1, i + cols));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setters.setFocusedMeseroIdx((i) => Math.max(0, i - cols));
        return;
      }
      if (e.key === 'Enter' && ctx.ordenActiva) {
        const op = ctx.meserosServicio[cur.focusedMeseroIdx];
        if (op) {
          e.preventDefault();
          const targetOrdenId = ctx.ordenActiva.id;
          const targetMesaNum = ctx.ordenActiva.mesa_numero;
          ctx.setShowAsignarMeseroModal(false);
          ctx.setOrdenes((prev) =>
            prev.map((o) => (o.id === targetOrdenId ? { ...o, mesero_nombre: op.nombre_cajero } : o))
          );
          if (targetMesaNum) {
            ctx.setMesas((prev) =>
              prev.map((m) => (m.numero === targetMesaNum ? { ...m, mesero_actual: op.nombre_cajero } : m))
            );
          }
          ctx.focusCapture();
          ctx.notify('ok', `Mesero asignado: ${op.nombre_cajero}`);
          void ctx
            .executePosAction('ASIGNAR_MESERO_ORDEN', {
              orden_id: targetOrdenId,
              mesero_nombre: op.nombre_cajero,
            })
            .catch((err: unknown) => {
              ctx.notify('err', err instanceof Error ? err.message : 'Error asignando mesero');
              void ctx.fetchPosState('live');
            });
        }
        return;
      }
      return;
    }

    // Aislamiento unificado LIFO + DOM [data-pos-modal="true"] + flags de modales inline
    const hasDomModal =
      typeof document !== 'undefined' && Boolean(document.querySelector('[data-pos-modal="true"]'));
    const hasInlineOverlay =
      isAnyModalOpen ||
      ctx.showTableTransferModal ||
      Boolean(ctx.compoundWizardProd) ||
      Boolean(ctx.domiciliarioTargetOrden) ||
      Boolean(ctx.supervisorPrompt) ||
      Boolean(ctx.cancelCommandedTarget);

    if (hasActiveModalNavLayer() || hasDomModal || hasInlineOverlay) {
      return;
    }

    // Atajo rápido global en Comandero: F4, Alt+L o Ctrl+L -> Cerrar sesión de mesero y pasar a pantalla de descanso
    if (
      ctx.isComanderoMode &&
      ((e.key === 'F4' && !e.shiftKey) ||
        (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'l') ||
        (e.ctrlKey && e.key.toLowerCase() === 'l'))
    ) {
      e.preventDefault();
      ctx.setShowMoreToolsMenu(false);
      ctx.setShowTableActionsMenu(false);
      ctx.setActiveWaiter(null);
      ctx.setStandbyMode(true);
      return;
    }

    if (e.key === 'F1') {
      e.preventDefault();
      ctx.setActiveTab('VENTAS');
      setters.setNavZone('SEARCH');
      ctx.focusCapture();
      return;
    }
    if (
      e.key === 'F2' &&
      e.shiftKey &&
      (ctx.perms ? ctx.perms.canManageCounterAndDelivery : ctx.posConfig.habilitaDomicilios)
    ) {
      e.preventDefault();
      ctx.setActiveTab('DOMICILIOS');
      setters.setDomNavMode('NEW_BTN');
      setters.setFocusedDomIdx(0);
      return;
    }
    if (e.key === 'F2' && !e.shiftKey && ctx.posConfig.habilitaMesas) {
      e.preventDefault();
      ctx.setActiveTab('MESAS');
      setters.setMesasNavZone('ZONES');
      setters.setFocusedMesaIndex(0);
      return;
    }
    if (e.key === 'F3' && e.shiftKey && ctx.posConfig.habilitaComandasCocina) {
      e.preventDefault();
      ctx.setActiveTab('COCINA');
      return;
    }
    if (e.key === 'F3') {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canViewProductsModuleF3 : !ctx.isComanderoMode) {
        ctx.setActiveTab('PRODUCTOS');
      }
      return;
    }
    if (e.key === 'F4' && e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canPerformCashCutShiftF4 : !ctx.isComanderoMode) {
        ctx.setActiveTab('CORTE');
      }
      return;
    }
    if (e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canPerformCashCutShiftF4 : !ctx.isComanderoMode) {
        ctx.setActiveTab('CORTE');
      }
      return;
    }
    if (e.key === 'F4' && !e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canViewInventoryModuleF4 : !ctx.isComanderoMode) {
        ctx.setActiveTab('INVENTARIO');
      }
      return;
    }
    if (e.key === 'F5' && e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageCreditsPortfolio : !ctx.isComanderoMode) {
        ctx.setActiveTab('CARTERA');
      }
      return;
    }
    if (e.key === 'F5' && !e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageSalesAndReturnsF5 : !ctx.isComanderoMode) {
        ctx.setActiveTab('VENTAS_DIA');
      }
      return;
    }
    const canMutateTicket = ctx.perms ? ctx.perms.canMutateActiveTicket : true;
    if (e.key === 'F6') {
      e.preventDefault();
      if (!canMutateTicket) return;
      if (ctx.posConfig.habilitaComandasCocina && ctx.ordenActiva && ctx.itemsActivos.length > 0) {
        void ctx.handleEnviarComanda(false);
      } else {
        ctx.handleNuevaVentaMostrador();
      }
      return;
    }
    if ((e.key === 'F11' || e.key === 'Insert') && !canMutateTicket) {
      e.preventDefault();
      return;
    }
    if (e.key === 'F7' && e.shiftKey) {
      e.preventDefault();
      ctx.onToggleCatalog?.();
      return;
    }
    if (e.key === 'F7' && !e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageCashFlowF7F8 : !ctx.isComanderoMode) {
        ctx.setCashFlowModal('ENTRADA');
      }
      return;
    }
    if (e.key === 'F8') {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageCashFlowF7F8 : !ctx.isComanderoMode) {
        ctx.setCashFlowModal('SALIDA');
      }
      return;
    }
    if (e.key === 'F9' && e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageClientsModule : !ctx.isComanderoMode) {
        ctx.setActiveTab('CLIENTES');
      }
      return;
    }
    if (e.key === 'F9' && !e.shiftKey) {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canManageCrmOrdersF9 : !ctx.isComanderoMode) {
        ctx.setActiveTab('CRM_PEDIDOS');
      }
      return;
    }
    if (e.key === 'F10') {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canOpenCashDrawerF10 : !ctx.isComanderoMode) {
        if (ctx.activeTab === 'CORTE') {
          void openCashDrawer(ctx.resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
          ctx.notify('ok', 'Cajón monedero abierto para conteo.');
        } else {
          ctx.setShowManualDrawerModal(true);
        }
      }
      return;
    }
    if (e.key === 'F12') {
      e.preventDefault();
      if (ctx.perms ? ctx.perms.canChargeAndInvoiceF12 : !ctx.isComanderoMode) {
        void ctx.abrirModalCobro();
      }
      return;
    }

    // Shift + Enter: Nuevo Ticket rápido en Ventas
    if (!isAnyModalOpen && ctx.activeTab === 'VENTAS' && e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      ctx.handleNuevaVentaMostrador();
      return;
    }

    // Alt + A: Abrir/cerrar dropdown de Acciones de Mesa
    if (!isAnyModalOpen && ctx.activeTab === 'VENTAS' && ctx.ordenActiva && e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      ctx.setShowTableActionsMenu((v) => !v);
      return;
    }

    // Atajo rápido: Alt+P o Shift+F6 (Imprimir Precuenta)
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.itemsActivos.length > 0 &&
      ((e.altKey && e.key.toLowerCase() === 'p') || (e.shiftKey && e.key === 'F6'))
    ) {
      e.preventDefault();
      void ctx.handleImprimirPrecuenta();
      return;
    }

    // Atajo fácil para Asignar Cliente / Personal: Alt+C o Ctrl+B
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.perms?.canMutateActiveTicket !== false &&
      ((e.altKey && e.key.toLowerCase() === 'c') || (e.ctrlKey && e.key.toLowerCase() === 'b'))
    ) {
      e.preventDefault();
      ctx.setAsignarNombre(ctx.ordenActiva.cliente_nombre || '');
      ctx.setAsignarTel(ctx.ordenActiva.cliente_telefono || '');
      ctx.setShowAsignarClienteModal(true);
      return;
    }

    // Atajo fácil para Asignar Personal / Mesero: Alt+M
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      e.altKey &&
      e.key.toLowerCase() === 'm' &&
      !ctx.isComanderoMode &&
      ctx.perms?.canAssignStaffToOrder !== false &&
      ctx.perms?.canMutateActiveTicket !== false
    ) {
      e.preventDefault();
      const curIdx = ctx.operarios.findIndex((o) => o.nombre_cajero === ctx.ordenActiva?.mesero_nombre);
      setters.setFocusedMeseroIdx(curIdx >= 0 ? curIdx : 0);
      ctx.setShowAsignarMeseroModal(true);
      return;
    }

    // Atajo rápido: Alt+S (Asignar Mesa) / Alt+D (Pasar a Domicilio)
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.perms?.canMutateActiveTicket !== false &&
      e.altKey &&
      e.key.toLowerCase() === 's' &&
      ctx.posConfig.habilitaMesas
    ) {
      e.preventDefault();
      ctx.openAsignarMesaModal();
      return;
    }
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.perms?.canMutateActiveTicket !== false &&
      e.altKey &&
      e.key.toLowerCase() === 'd' &&
      ctx.posConfig.habilitaDomicilios
    ) {
      e.preventDefault();
      ctx.setDomNombre(ctx.ordenActiva.cliente_nombre || '');
      ctx.setDomTelefono(ctx.ordenActiva.cliente_telefono || '');
      ctx.setDomDireccion(ctx.ordenActiva.cliente_direccion || '');
      ctx.setDomModoConversion(true);
      ctx.setShowDomicilioModal(true);
      return;
    }

    // Alt+Q: Desasignar Mesa o Domicilio -> vuelve por defecto a Mostrador
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.perms?.canMutateActiveTicket !== false &&
      e.altKey &&
      e.key.toLowerCase() === 'q'
    ) {
      e.preventDefault();
      void ctx.handleDesasignarAMostrador();
      return;
    }

    // Alt+U: Unir con Mesa contigua
    if (
      !isAnyModalOpen &&
      ctx.ordenActiva &&
      ctx.perms?.canMutateActiveTicket !== false &&
      e.altKey &&
      e.key.toLowerCase() === 'u' &&
      ctx.posConfig.habilitaMesas
    ) {
      e.preventDefault();
      ctx.setTableTransferInitialTab('UNIR');
      ctx.setShowTableTransferModal(true);
      return;
    }

    // Shift+↓: Abrir/cerrar panel flotante de tickets (WP-UX-06, solo activo en modo DRAWER)
    if (
      !isAnyModalOpen &&
      ctx.onToggleTicketsDrawer &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      e.key === 'ArrowDown'
    ) {
      e.preventDefault();
      ctx.onToggleTicketsDrawer();
      return;
    }

    // Navegación por teclado en Despacho de Domicilios (Shift+F2)
    if (ctx.activeTab === 'DOMICILIOS' && ctx.posConfig.habilitaDomicilios && !isAnyModalOpen && !isTextArea && !isOtherInput) {
      const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const domCols = w >= 1024 ? 3 : w >= 768 ? 2 : 1;
      if (cur.domNavMode === 'NEW_BTN') {
        if (e.key === 'Enter') {
          e.preventDefault();
          ctx.setShowDomicilioModal(true);
          return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && ctx.ordenesDomicilio.length > 0) {
          e.preventDefault();
          setters.setDomNavMode('CARDS');
          setters.setFocusedDomIdx(0);
          ctx.domCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      } else if (cur.domNavMode === 'CARDS') {
        if (e.key === 'ArrowRight' && ctx.ordenesDomicilio.length > 0) {
          e.preventDefault();
          const next = Math.min(ctx.ordenesDomicilio.length - 1, cur.focusedDomIdx + 1);
          setters.setFocusedDomIdx(next);
          ctx.domCardRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowLeft' && ctx.ordenesDomicilio.length > 0) {
          e.preventDefault();
          const prev = Math.max(0, cur.focusedDomIdx - 1);
          setters.setFocusedDomIdx(prev);
          ctx.domCardRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowDown' && ctx.ordenesDomicilio.length > 0) {
          e.preventDefault();
          const next = Math.min(ctx.ordenesDomicilio.length - 1, cur.focusedDomIdx + domCols);
          setters.setFocusedDomIdx(next);
          ctx.domCardRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (cur.focusedDomIdx - domCols < 0) {
            setters.setDomNavMode('NEW_BTN');
          } else {
            const prev = cur.focusedDomIdx - domCols;
            setters.setFocusedDomIdx(prev);
            ctx.domCardRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (e.key === 'Enter') {
          const dom = ctx.ordenesDomicilio[cur.focusedDomIdx];
          if (dom) {
            e.preventDefault();
            ctx.activeOrdenIdSyncRef.current = dom.id;
            ctx.setOrdenActivaId(dom.id);
            ctx.setActiveTab('VENTAS');
            ctx.focusCapture();
          }
          return;
        }
      }
    }

    // Navegación por teclado exclusiva en módulo F2: MESAS
    if (ctx.activeTab === 'MESAS' && ctx.posConfig.habilitaMesas && !isAnyModalOpen) {
      const isMesaSearchInput = Boolean(ctx.mesaSearchInputRef?.current && target === ctx.mesaSearchInputRef.current);
      if (isTextArea || (isOtherInput && !isMesaSearchInput)) {
        return;
      }

      const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const mesaCols = getPosMesaGridColumns(w);
      const zonaIdx = Math.max(0, ctx.zonasDisponibles.indexOf(ctx.zonaFiltro));

      if (e.key === 'Escape' && ctx.mesaQuery) {
        e.preventDefault();
        ctx.onMesaQueryClear?.();
        return;
      }

      if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (isMesaSearchInput) return;
        e.preventDefault();
        ctx.onMesaQueryDigit?.(e.key);
        return;
      }

      if (e.key === 'Backspace' && !isMesaSearchInput && ctx.mesaQuery) {
        e.preventDefault();
        ctx.onMesaQueryBackspace?.();
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        if (cur.mesasNavZone !== 'MOSTRADOR') {
          setters.setMesasNavZone('MOSTRADOR');
          ctx.ventaMostradorBtnRef.current?.focus();
        } else {
          setters.setMesasNavZone('ZONES');
          ctx.ventaMostradorBtnRef.current?.blur();
          ctx.zonaBtnRefs.current[zonaIdx]?.scrollIntoView({
            inline: 'nearest',
            block: 'nearest',
            behavior: 'smooth',
          });
        }
        return;
      }
      if (e.key === 'Enter' && cur.mesasNavZone === 'MOSTRADOR' && !isMesaSearchInput) {
        e.preventDefault();
        ctx.handleNuevaVentaMostrador();
        return;
      }
      if (e.key === 'Enter' && (cur.mesasNavZone === 'TABLES' || isMesaSearchInput)) {
        const m = ctx.mesasFiltradas[cur.focusedMesaIndex];
        if (m) {
          e.preventDefault();
          void ctx.handleAbrirMesa(m);
        }
        return;
      }
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowLeft'
      ) {
        e.preventDefault();
        if (cur.mesasNavZone === 'MOSTRADOR') {
          ctx.ventaMostradorBtnRef.current?.blur();
        }
        const currentZone = cur.mesasNavZone === 'TABLES' ? 'TABLES' : 'FILTERS';
        const next = moveTableScreenFocus(
          {
            zone: currentZone,
            filterIdx: zonaIdx,
            tableIdx: cur.focusedMesaIndex,
          },
          e.key,
          {
            filtersCount: ctx.zonasDisponibles.length,
            tablesCount: ctx.mesasFiltradas.length,
            cols: mesaCols,
          }
        );

        if (next.zone === 'FILTERS') {
          setters.setMesasNavZone('ZONES');
          if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && ctx.zonasDisponibles[next.filterIdx]) {
            ctx.setZonaFiltro(ctx.zonasDisponibles[next.filterIdx]);
            setters.setFocusedMesaIndex(0);
          }
          ctx.zonaBtnRefs.current[next.filterIdx]?.scrollIntoView({
            inline: 'nearest',
            block: 'nearest',
            behavior: 'smooth',
          });
        } else {
          setters.setMesasNavZone('TABLES');
          setters.setFocusedMesaIndex(next.tableIdx);
          ctx.mesaCardRefs.current[next.tableIdx]?.scrollIntoView({
            block: 'nearest',
            behavior: 'smooth',
          });
        }
        return;
      }
      return;
    }

    if (isAnyModalOpen || isTextArea || isOtherInput || ctx.activeTab !== 'VENTAS') return;

    // TAB una sola vez en F1 Ventas posiciona en "+ Nuevo Ticket" (Enter crea nuevo ticket)
    if (e.key === 'Tab') {
      e.preventDefault();
      if (document.activeElement !== ctx.nuevoTicketBtnRef.current) {
        ctx.nuevoTicketBtnRef.current?.focus();
      } else {
        setters.setNavZone('SEARCH');
        ctx.focusCapture();
      }
      return;
    }

    const isTypingInCapture = target === ctx.captureInputRef.current;
    // Evitar doble disparo cuando el usuario presiona Enter dentro del buscador (lo maneja onSubmit)
    if (isTypingInCapture && e.key === 'Enter' && !e.shiftKey && cur.navZone === 'SEARCH') {
      return;
    }

    const inputEl = ctx.captureInputRef.current;
    const caretAtStart =
      !isTypingInCapture || ((inputEl?.selectionStart ?? 0) === 0 && (inputEl?.selectionEnd ?? 0) === 0);
    const caretAtEnd =
      !isTypingInCapture || ((inputEl?.selectionEnd ?? ctx.captureInput.length) >= ctx.captureInput.length);
    const gridCols = typeof window !== 'undefined' && window.innerWidth >= 1280 ? 3 : 2;
    const catIdx = Math.max(0, ctx.categoriasProductos.indexOf(ctx.catFiltro));
    const isMenuDia = ctx.catFiltro === 'MENÚ DEL DÍA';
    const isDynamicGroupView = Boolean(ctx.isGroupComposerStepMode);
    const activeGridCount =
      isDynamicGroupView || ctx.catFiltro === 'GRUPOS'
        ? (ctx.groupGridLength ?? 0)
        : isMenuDia
          ? ctx.menuDiaFlatItems.length
          : ctx.productosFiltrados.length;
    const activeGridRefs =
      isDynamicGroupView || isMenuDia || ctx.catFiltro === 'GRUPOS'
        ? ctx.menuDiaCardRefs
        : ctx.productCardRefs;

    // Esc en modo Solo Lectura (mesa ajena en Comandera) cierra la vista temporal
    if (e.key === 'Escape' && ctx.perms?.isReadOnlyTicketView && ctx.onCloseForeignPreview) {
      e.preventDefault();
      ctx.onCloseForeignPreview();
      return;
    }

    // Esc en buscador inteligente (cuando panel derecho está oculto) limpia sugerencias
    if (e.key === 'Escape' && !ctx.touchMode && ctx.captureInput.trim()) {
      e.preventDefault();
      ctx.setCaptureInput('');
      ctx.setSmartSearchIdx(0);
      return;
    }

    // Esc en MENÚ DEL DÍA o GRUPOS (nivel 2 o 3) o flujo bloqueado: cancela foco y regresa a TODAS
    if (e.key === 'Escape' && (isMenuDia || ctx.catFiltro === 'GRUPOS' || ctx.isRootTabLocked)) {
      e.preventDefault();
      ctx.captureInputRef.current?.blur();
      ctx.setCaptureInput('');
      if (ctx.onEscapeComposerToTodas) {
        ctx.onEscapeComposerToTodas();
      } else {
        ctx.setCatFiltro('TODAS');
      }
      setters.setFocusedProductIndex(0);
      setters.setNavZone('CATEGORIES');
      ctx.categoryBtnRefs.current[0]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      ctx.categoryBtnRefs.current[0]?.focus({ preventScroll: true });
      return;
    }

    // Auto-escritura global: cualquier carácter imprimible fuera del input escribe directo en Código/Producto
    if (
      canMutateTicket &&
      !isTypingInCapture &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      e.key.length === 1 &&
      e.key !== '+' &&
      e.key !== '-' &&
      /^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ .,/]$/.test(e.key)
    ) {
      e.preventDefault();
      setters.setNavZone('SEARCH');
      setters.setFocusedProductIndex(0);
      ctx.setCaptureInput((prev) => prev + e.key);
      ctx.captureInputRef.current?.focus();
      return;
    }

    if (canMutateTicket && !isTypingInCapture && e.key === 'Backspace') {
      e.preventDefault();
      setters.setNavZone('SEARCH');
      setters.setFocusedProductIndex(0);
      ctx.setCaptureInput((prev) => prev.slice(0, -1));
      ctx.captureInputRef.current?.focus();
      return;
    }

    // Shift + Flecha Derecha / Izquierda: moverse entre tickets abiertos
    if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      ctx.handleCambiarTicketDireccion(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }

    // Shift + Supr (Delete): cancelar ticket abierto con confirmación
    if (e.shiftKey && e.key === 'Delete') {
      if (!canMutateTicket) {
        e.preventDefault();
        return;
      }
      if (ctx.ordenActiva) {
        e.preventDefault();
        ctx.setShowCancelarTicketModal(true);
      }
      return;
    }

    // Controles de cantidad y eliminación sobre el ítem seleccionado del ticket
    if (e.key === 'Delete' && (!isTypingInCapture || ctx.captureInput === '')) {
      if (!canMutateTicket) {
        e.preventDefault();
        return;
      }
      const selected = ctx.itemsActivos.find((i) => i.id === ctx.selectedItemId);
      if (selected) {
        e.preventDefault();
        void ctx.handleAnularItem(selected);
      }
      return;
    }

    if ((e.key === '+' || e.key === 'Add') && (cur.navZone === 'TICKET' || !isTypingInCapture || ctx.captureInput === '')) {
      if (!canMutateTicket) {
        e.preventDefault();
        return;
      }
      const selected = ctx.itemsActivos.find((i) => i.id === ctx.selectedItemId);
      if (selected) {
        e.preventDefault();
        void ctx.handleCambiarCantidadItem(selected, 1);
        return;
      }
    }

    if ((e.key === '-' || e.key === 'Subtract') && (cur.navZone === 'TICKET' || !isTypingInCapture || ctx.captureInput === '')) {
      if (!canMutateTicket) {
        e.preventDefault();
        return;
      }
      const selected = ctx.itemsActivos.find((i) => i.id === ctx.selectedItemId);
      if (selected) {
        e.preventDefault();
        void ctx.handleCambiarCantidadItem(selected, -1);
        return;
      }
    }

    // Enter en pasos de MENÚ DEL DÍA / GRUPOS baja directo a las sugerencias del paso actual
    if (e.key === 'Enter' && cur.navZone === 'MENU_STEPS' && (isDynamicGroupView || isMenuDia)) {
      if (activeGridCount > 0) {
        e.preventDefault();
        setters.setFocusedProductIndex(0);
        setters.setNavZone('PRODUCTS');
        ctx.menuDiaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }

    // Enter en grilla derecha de productos agrega el producto enfocado
    if (e.key === 'Enter' && cur.navZone === 'PRODUCTS') {
      if ((isDynamicGroupView || ctx.catFiltro === 'GRUPOS') && ctx.onPickGroupGridIndex) {
        if (cur.focusedProductIndex < activeGridCount) {
          e.preventDefault();
          ctx.onPickGroupGridIndex(cur.focusedProductIndex);
        }
        return;
      }
      const activeGridItems = isMenuDia ? ctx.menuDiaFlatItems : ctx.productosFiltrados;
      const prod = activeGridItems[cur.focusedProductIndex];
      if (prod) {
        e.preventDefault();
        if (isMenuDia) {
          if (prod.id.startsWith(PRINCIPIO_TAG_PREFIX)) {
            ctx.handlePickPrincipioTag(prod.nombre);
          } else {
            ctx.handlePickMenuDiaProduct(prod);
          }
        } else {
          void ctx.handleAgregarProducto(prod, 1);
        }
      }
      return;
    }

    // Enter en listado izquierdo (ticket) abre el modal "Ingresa solicitudes para cocina"
    if (e.key === 'Enter' && cur.navZone === 'TICKET') {
      const selected = ctx.itemsActivos.find((i) => i.id === ctx.selectedItemId);
      if (selected) {
        e.preventDefault();
        ctx.setNotaItemTarget(selected);
        ctx.setNotaItemText(
          deserializeGroupInstanceFromItem(selected)
            ? extractManualNoteFromComanda(selected.notas_comanda)
            : selected.notas_comanda || ''
        );
      }
      return;
    }

    // Flecha Derecha
    if (e.key === 'ArrowRight') {
      if (cur.navZone === 'SEARCH' && caretAtEnd && ctx.touchMode && ctx.categoriasProductos.length > 0) {
        e.preventDefault();
        ctx.captureInputRef.current?.blur();
        setters.setNavZone('CATEGORIES');
        ctx.categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        return;
      }
      if (cur.navZone === 'CATEGORIES' && ctx.categoriasProductos.length > 0) {
        e.preventDefault();
        if (ctx.isRootTabLocked) return;
        const nextCatIdx = Math.min(ctx.categoriasProductos.length - 1, catIdx + 1);
        const nextCat = ctx.categoriasProductos[nextCatIdx];
        if (ctx.onSelectCategoryTab) {
          ctx.onSelectCategoryTab(nextCat);
        } else {
          ctx.setCatFiltro(nextCat);
        }
        setters.setFocusedProductIndex(0);
        ctx.categoryBtnRefs.current[nextCatIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        ctx.categoryBtnRefs.current[nextCatIdx]?.focus({ preventScroll: true });
        return;
      }
      if (cur.navZone === 'MENU_STEPS' && isDynamicGroupView && ctx.groupStepIds && ctx.groupStepIds.length > 0 && ctx.onGroupStepChange) {
        e.preventDefault();
        const stepIdx = ctx.groupStepIds.indexOf(ctx.activeGroupStepId || '');
        const nextStepIdx = Math.min(ctx.groupStepIds.length - 1, Math.max(0, stepIdx) + 1);
        ctx.onGroupStepChange(ctx.groupStepIds[nextStepIdx]);
        setters.setFocusedProductIndex(0);
        return;
      }
      if (cur.navZone === 'MENU_STEPS' && isMenuDia) {
        e.preventDefault();
        const stepIdx = MENU_DEL_DIA_STEPS.findIndex((s) => s.id === ctx.menuDiaStep);
        const nextStepIdx = Math.min(MENU_DEL_DIA_STEPS.length - 1, Math.max(0, stepIdx) + 1);
        ctx.setMenuDiaStep(MENU_DEL_DIA_STEPS[nextStepIdx].id);
        setters.setFocusedProductIndex(0);
        return;
      }
      if (cur.navZone === 'PRODUCTS' && activeGridCount > 0) {
        e.preventDefault();
        const nextIdx = Math.min(activeGridCount - 1, cur.focusedProductIndex + 1);
        setters.setFocusedProductIndex(nextIdx);
        activeGridRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (cur.navZone === 'TICKET' && ctx.touchMode && ctx.categoriasProductos.length > 0) {
        e.preventDefault();
        setters.setNavZone('CATEGORIES');
        ctx.categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        return;
      }
    }

    // Flecha Izquierda
    if (e.key === 'ArrowLeft') {
      if (cur.navZone === 'SEARCH' && caretAtStart && ctx.itemsActivos.length > 0) {
        e.preventDefault();
        ctx.captureInputRef.current?.blur();
        const targetId = ctx.itemsActivos.some((i) => i.id === ctx.selectedItemId)
          ? ctx.selectedItemId!
          : ctx.itemsActivos[0].id;
        ctx.setSelectedItemId(targetId);
        setters.setNavZone('TICKET');
        ctx.ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (cur.navZone === 'CATEGORIES') {
        e.preventDefault();
        if (catIdx > 0) {
          if (ctx.isRootTabLocked) return;
          const prevCatIdx = catIdx - 1;
          const prevCat = ctx.categoriasProductos[prevCatIdx];
          if (ctx.onSelectCategoryTab) {
            ctx.onSelectCategoryTab(prevCat);
          } else {
            ctx.setCatFiltro(prevCat);
          }
          setters.setFocusedProductIndex(0);
          ctx.categoryBtnRefs.current[prevCatIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          ctx.categoryBtnRefs.current[prevCatIdx]?.focus({ preventScroll: true });
        } else if (!ctx.isRootTabLocked && ctx.itemsActivos.length > 0) {
          const targetId = ctx.itemsActivos.some((i) => i.id === ctx.selectedItemId)
            ? ctx.selectedItemId!
            : ctx.itemsActivos[0].id;
          ctx.setSelectedItemId(targetId);
          setters.setNavZone('TICKET');
          ctx.ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (cur.navZone === 'MENU_STEPS' && isDynamicGroupView && ctx.groupStepIds && ctx.groupStepIds.length > 0 && ctx.onGroupStepChange) {
        e.preventDefault();
        const stepIdx = ctx.groupStepIds.indexOf(ctx.activeGroupStepId || '');
        if (stepIdx > 0) {
          ctx.onGroupStepChange(ctx.groupStepIds[stepIdx - 1]);
          setters.setFocusedProductIndex(0);
        } else if (ctx.itemsActivos.length > 0) {
          const targetId = ctx.itemsActivos.some((i) => i.id === ctx.selectedItemId)
            ? ctx.selectedItemId!
            : ctx.itemsActivos[0].id;
          ctx.setSelectedItemId(targetId);
          setters.setNavZone('TICKET');
          ctx.ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (cur.navZone === 'MENU_STEPS' && isMenuDia) {
        e.preventDefault();
        const stepIdx = MENU_DEL_DIA_STEPS.findIndex((s) => s.id === ctx.menuDiaStep);
        if (stepIdx > 0) {
          ctx.setMenuDiaStep(MENU_DEL_DIA_STEPS[stepIdx - 1].id);
          setters.setFocusedProductIndex(0);
        } else if (ctx.itemsActivos.length > 0) {
          const targetId = ctx.itemsActivos.some((i) => i.id === ctx.selectedItemId)
            ? ctx.selectedItemId!
            : ctx.itemsActivos[0].id;
          ctx.setSelectedItemId(targetId);
          setters.setNavZone('TICKET');
          ctx.ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (cur.navZone === 'PRODUCTS') {
        e.preventDefault();
        if (cur.focusedProductIndex % gridCols === 0 && ctx.itemsActivos.length > 0) {
          const targetId = ctx.itemsActivos.some((i) => i.id === ctx.selectedItemId)
            ? ctx.selectedItemId!
            : ctx.itemsActivos[0].id;
          ctx.setSelectedItemId(targetId);
          setters.setNavZone('TICKET');
          ctx.ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
        } else if (cur.focusedProductIndex > 0) {
          const prevIdx = cur.focusedProductIndex - 1;
          setters.setFocusedProductIndex(prevIdx);
          activeGridRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
    }

    // Flecha Abajo
    if (e.key === 'ArrowDown') {
      if (!ctx.touchMode && cur.navZone === 'SEARCH') {
        if (ctx.smartSuggestionsLength > 0) {
          e.preventDefault();
          ctx.setSmartSearchIdx((prev) => Math.min(ctx.smartSuggestionsLength - 1, prev + 1));
          return;
        }
        if (ctx.itemsActivos.length > 0) {
          e.preventDefault();
          ctx.captureInputRef.current?.blur();
          const firstId = ctx.itemsActivos[0].id;
          ctx.setSelectedItemId(firstId);
          setters.setNavZone('TICKET');
          ctx.ticketRowRefs.current[firstId]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
      if ((cur.navZone === 'SEARCH' || cur.navZone === 'CATEGORIES') && ctx.touchMode) {
        if (activeGridCount > 0) {
          e.preventDefault();
          ctx.captureInputRef.current?.blur();
          setters.setFocusedProductIndex(0);
          setters.setNavZone('PRODUCTS');
          activeGridRefs.current[0]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
      if (cur.navZone === 'MENU_STEPS' && (isDynamicGroupView || isMenuDia) && activeGridCount > 0) {
        e.preventDefault();
        setters.setFocusedProductIndex(0);
        setters.setNavZone('PRODUCTS');
        ctx.menuDiaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (cur.navZone === 'PRODUCTS' && activeGridCount > 0) {
        e.preventDefault();
        const nextIdx = Math.min(activeGridCount - 1, cur.focusedProductIndex + gridCols);
        setters.setFocusedProductIndex(nextIdx);
        activeGridRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (cur.navZone === 'TICKET' && ctx.itemsActivos.length > 0) {
        e.preventDefault();
        const idx = ctx.itemsActivos.findIndex((i) => i.id === ctx.selectedItemId);
        const nextItem = ctx.itemsActivos[idx < 0 ? 0 : Math.min(ctx.itemsActivos.length - 1, idx + 1)];
        ctx.setSelectedItemId(nextItem.id);
        ctx.ticketRowRefs.current[nextItem.id]?.scrollIntoView({ block: 'nearest' });
        return;
      }
    }

    // Flecha Arriba
    if (e.key === 'ArrowUp') {
      if (!ctx.touchMode && cur.navZone === 'SEARCH' && ctx.smartSuggestionsLength > 0) {
        e.preventDefault();
        ctx.setSmartSearchIdx((prev) => Math.max(0, prev - 1));
        return;
      }
      if (cur.navZone === 'PRODUCTS') {
        e.preventDefault();
        if (cur.focusedProductIndex < gridCols) {
          setters.setNavZone('CATEGORIES');
          ctx.categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          ctx.categoryBtnRefs.current[catIdx]?.focus({ preventScroll: true });
        } else {
          const prevIdx = cur.focusedProductIndex - gridCols;
          setters.setFocusedProductIndex(prevIdx);
          activeGridRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (cur.navZone === 'MENU_STEPS' && (isDynamicGroupView || isMenuDia)) {
        e.preventDefault();
        setters.setNavZone('CATEGORIES');
        ctx.categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        return;
      }
      if (cur.navZone === 'TICKET' && ctx.itemsActivos.length > 0) {
        e.preventDefault();
        const idx = ctx.itemsActivos.findIndex((i) => i.id === ctx.selectedItemId);
        if (idx <= 0 && !ctx.touchMode) {
          setters.setNavZone('SEARCH');
          ctx.focusCapture();
          return;
        }
        const prevItem = ctx.itemsActivos[idx < 0 ? 0 : Math.max(0, idx - 1)];
        ctx.setSelectedItemId(prevItem.id);
        ctx.ticketRowRefs.current[prevItem.id]?.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
  };
}

export function usePosKeyboardNavigation(context: UsePosKeyboardNavigationContext) {
  const [navZone, setNavZone] = useState<PosNavZone>('SEARCH');
  const [focusedProductIndex, setFocusedProductIndex] = useState(0);
  const [mesasNavZone, setMesasNavZone] = useState<MesasNavZone>('ZONES');
  const [focusedMesaIndex, setFocusedMesaIndex] = useState(0);
  const [domNavMode, setDomNavMode] = useState<DomNavMode>('NEW_BTN');
  const [focusedDomIdx, setFocusedDomIdx] = useState(0);
  const [focusedAsignarMesaIdx, setFocusedAsignarMesaIdx] = useState(0);
  const [focusedMeseroIdx, setFocusedMeseroIdx] = useState(0);
  const [reenviarComandaFocusBtn, setReenviarComandaFocusBtn] =
    useState<ReenviarComandaFocusBtn>('CONFIRM');

  const latestContextRef = useRef(context);
  latestContextRef.current = context;

  const cursorRef = useRef<PosCursorState>({
    navZone,
    focusedProductIndex,
    mesasNavZone,
    focusedMesaIndex,
    domNavMode,
    focusedDomIdx,
    focusedAsignarMesaIdx,
    focusedMeseroIdx,
    reenviarComandaFocusBtn,
  });
  cursorRef.current = {
    navZone,
    focusedProductIndex,
    mesasNavZone,
    focusedMesaIndex,
    domNavMode,
    focusedDomIdx,
    focusedAsignarMesaIdx,
    focusedMeseroIdx,
    reenviarComandaFocusBtn,
  };

  useEffect(() => {
    const activeLen = context.isGroupComposerStepMode
      ? (context.groupGridLength ?? 0)
      : context.catFiltro === 'MENÚ DEL DÍA'
        ? context.menuDiaFlatItems.length
        : context.productosFiltrados.length;
    setFocusedProductIndex((prev) => {
      if (activeLen === 0) return 0;
      return Math.min(prev, activeLen - 1);
    });
  }, [
    context.catFiltro,
    context.isGroupComposerStepMode,
    context.groupGridLength,
    context.menuDiaFlatItems.length,
    context.productosFiltrados.length,
  ]);

  useEffect(() => {
    if (context.itemsActivos.length === 0 && navZone === 'TICKET') {
      setNavZone('SEARCH');
    }
  }, [context.itemsActivos.length, navZone]);

  useEffect(() => {
    setFocusedMesaIndex((prev) => {
      if (context.mesasFiltradas.length === 0) return 0;
      return Math.min(prev, context.mesasFiltradas.length - 1);
    });
  }, [context.mesasFiltradas.length]);

  useEffect(() => {
    const onKeyDown = createPosKeyDownHandler(latestContextRef, cursorRef, {
      setNavZone,
      setFocusedProductIndex,
      setMesasNavZone,
      setFocusedMesaIndex,
      setDomNavMode,
      setFocusedDomIdx,
      setFocusedAsignarMesaIdx,
      setFocusedMeseroIdx,
      setReenviarComandaFocusBtn,
    });
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return {
    navZone,
    setNavZone,
    focusedProductIndex,
    setFocusedProductIndex,
    mesasNavZone,
    setMesasNavZone,
    focusedMesaIndex,
    setFocusedMesaIndex,
    domNavMode,
    setDomNavMode,
    focusedDomIdx,
    setFocusedDomIdx,
    focusedAsignarMesaIdx,
    setFocusedAsignarMesaIdx,
    focusedMeseroIdx,
    setFocusedMeseroIdx,
    reenviarComandaFocusBtn,
    setReenviarComandaFocusBtn,
  };
}

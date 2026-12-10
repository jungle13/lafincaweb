'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowRightLeft,
  ArrowUpCircle,
  Bell,
  Bike,
  Boxes,
  ChefHat,
  Clock,
  CreditCard,
  Delete,
  DollarSign,
  Flame,
  History,
  Keyboard,
  Lock,
  LogOut,
  Maximize2,
  Merge,
  Minimize2,
  Minus,
  MonitorSmartphone,
  Moon,
  MoreVertical,
  Package,
  Pencil,
  Percent,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Scale,
  ScanBarcode,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  Tag,
  Trash2,
  Unlink,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  Utensils,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import PosTableActionsDropdown, { type TableActionOption } from './PosTableActionsDropdown';
import { getColombiaDateStr } from '@/lib/dateUtils';
import {
  DEFAULT_ELIANA_POS_CONFIG,
  loadElianaPosConfig,
  saveElianaPosConfig,
  syncEmpresaToPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import { saveCachedEmpresaConfig } from '@/lib/empresaConfig';
import {
  enqueueThermalPrintJob,
  lanAckPendingOps,
  lanGetIdMap,
  lanGetPendingOps,
  lanGetState,
  lanMergeIdMap,
  lanPostAction,
  lanSyncSnapshot,
  lanWaitChange,
  minimizeDesktopApp,
  closeDesktopApp,
  openCashDrawer,
  printThermalTicket,
  printRawEscPosRemote,
  readScaleWeightOnce,
  setDesktopFullscreen,
  subscribeThermalPrintQueue,
  syncLanNodeConfigToRust,
  toggleDesktopFullscreen,
  type ThermalPrintQueueStatus,
  type ThermalTicketData,
  useBarcodeScanner,
} from '@/lib/posHardwareBridge';
import {
  applyPosUiScale,
  applyShortcutsVisibilityAttr,
  resolveEffectiveUiScale,
  stepUiScalePct,
} from '@/lib/posUiScaleEngine';
import {
  appendOptimisticItemToOrder,
  applyOptimisticManualTableState,
  applyOptimisticOpenTable,
  cancelOptimisticUncommandedOrder,
  createOptimisticOrderBase,
  generatePosUuid,
  markOptimisticOrderCommanded,
  markOptimisticOrderPrecuenta,
  mergeOptimisticOrders,
  mergeServerSnapshotRespectingInFlight,
  moveOrChangeOptimisticOrderChannel,
  removeOptimisticPendingItem,
  updateOptimisticItemQtyOrPrice,
} from '@/lib/posOptimisticEngine';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import { hasActiveModalNavLayer } from '@/lib/elianaKeyboardNavEngine';
import {
  autoDiscoverAndRegisterPeripherals,
  executeOpenTargetDrawer,
  getAccessibleDrawersForTerminal,
  resolvePrinterForAction,
} from '@/lib/posPeripheralManager';
import PosBusyIndicator from '@/components/ui/PosBusyIndicator';
import PosTableTransferModal from '@/components/pos/PosTableTransferModal';
import PosCompoundWizardModal from '@/components/pos/PosCompoundWizardModal';
import {
  formatOrdenMesasLabel,
  getOrdenMesaNumeros,
} from '@/lib/posContiguousTables';
import {
  authenticateOffline,
  BOUND_CAJA_CACHE_KEY,
  posFetch,
  verifySupervisorPinOffline,
} from '@/lib/posApiClient';
import PosCashCutView from '@/components/pos/PosCashCutView';
import PosCreditsModal from '@/components/pos/PosCreditsModal';
import PosSalesHistoryView from '@/components/pos/PosSalesHistoryView';
import PosTerminalSettingsModal from '@/components/pos/PosTerminalSettingsModal';
import PosProductsModule from '@/components/pos/PosProductsModule';
import PosCashFlowModal from '@/components/pos/PosCashFlowModal';
import PosInventoryModule from '@/components/pos/PosInventoryModule';
import PosCheckoutModal from '@/components/pos/PosCheckoutModal';
import PosTableManualStateModal from '@/components/pos/PosTableManualStateModal';
import PosSupervisorPinModal from '@/components/pos/PosSupervisorPinModal';
import PosAssignClientModal from '@/components/pos/PosAssignClientModal';
import PosCancelCommandedItemModal from '@/components/pos/PosCancelCommandedItemModal';
import PosManualDrawerModal from '@/components/pos/PosManualDrawerModal';
import PosUncommandedKitchenModal from '@/components/pos/PosUncommandedKitchenModal';
import PosLiveDuration from '@/components/pos/PosLiveDuration';
import PosCrmOrdersModule from '@/components/pos/PosCrmOrdersModule';
import type { CrmPedidoRecord } from '@/components/crm/CrmClientBitacoraView';
import { discoverPrimaryServerOnSubnet } from '@/lib/comanderoLanClient';
import { getTableWaiters } from '@/lib/staffFilters';
import KitchenKanbanBoard from '@/components/cocina/KitchenKanbanBoard';
import PosWaiterPinGate from '@/components/pos/PosWaiterPinGate';
import PosMenuDelDiaInline from '@/components/pos/PosMenuDelDiaInline';
import PosPrincipioSelectorModal from '@/components/pos/PosPrincipioSelectorModal';
import ComanderoMyMovementsModal from '@/components/comandero/ComanderoMyMovementsModal';
import {
  getMenuDelDiaItems,
  isPorcPrincipioProduct,
  MENU_DEL_DIA_STEPS,
  PRINCIPIO_TAG_PREFIX,
  SIN_PRINCIPIO_VIRTUAL_ID,
  SIN_PRINCIPIO_VIRTUAL_PRODUCT,
  SIN_SOPA_VIRTUAL_ID,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import { PosExitConfirmModal, PosOpenShiftGate } from '@/components/pos/PosShiftGateModal';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import { evaluateCheckoutLock, isComanderoActionAllowed } from '@/lib/posMultiTerminal';
import { formatDurationHMS, isTauriDesktop } from '@/lib/empresaConfig';
import {
  getLocalIpAddress,
  getOrCreateDeviceId,
  setBoundTerminalCajaNombre,
} from '@/lib/terminalIdentity';
import type {
  CierreResumen,
  ClienteCreditoResumen,
  ConsolidadoDiaPos,
  CorteDepartamento,
  DevolucionDia,
  EventoTurno,
  FlujoEfectivoRow,
  InventarioMovimiento,
  OperarioPos,
  PosCaja,
  PosCategoria,
  PosCliente,
  PosDispositivo,
  PosMesa,
  PosOrden,
  PosOrdenItem,
  PosOrdenPago,
  PosTab,
  ProductoVenta,
  ResumenTurnoCaja,
  SesionCaja,
  SesionCajaResumenHoy,
} from '@/components/pos/types';

interface OfflineOp {
  id: string;
  action: string;
  payload: Record<string, unknown>;
}

interface LastPaymentMemory {
  total: number;
  pagoCon: number;
  cambio: number;
  consecutivo: string;
  ticketData?: ThermalTicketData;
}

const OFFLINE_QUEUE_KEY = 'eliana_pos_offline_queue_v1';
const LAST_PAYMENT_KEY = 'eliana_pos_last_payment_v1';
const POS_THEME_STORAGE_KEY = 'eliana_costeo_pos_theme_v1';

function getOrdenTabLabel(orden: PosOrden): string {
  if (orden.canal_venta === 'SALON_MESA' && (orden.mesa_numero || (orden.mesas_unidas?.length || 0) > 0)) {
    return formatOrdenMesasLabel(orden);
  }
  if (orden.canal_venta === 'DOMICILIO') {
    return `Dom. ${orden.cliente_nombre?.split(' ')[0] || orden.consecutivo}`;
  }
  return `Mostrador ${orden.consecutivo.split('-').pop() || ''}`;
}

export interface PosAppShellProps {
  user?: { username: string; name: string; role: string } | null;
  initialTab?: PosTab;
  hasPendingUpdate?: boolean;
  targetUpdateVersion?: string | null;
  installingUpdate?: boolean;
  updateProgress?: { downloaded: number; total: number | null; phase: string } | null;
  onInstallAndRestart?: () => Promise<void> | void;
  onNavigateDashboard?: () => void;
  onOpenAdminPanel?: () => void;
  isStandaloneDesktop?: boolean;
  onDesktopLogout?: () => void;
  onSwitchDesktopSession?: (
    user: { username: string; name: string; role: 'ADMIN' | 'GESTOR' | 'BODEGA' | 'OPERATIVO_POS' | 'SIN_ACCESO' },
    token?: string
  ) => void;
}

export default function PosAppShell({
  user: propUser = null,
  initialTab = 'VENTAS',
  hasPendingUpdate = false,
  targetUpdateVersion = null,
  installingUpdate = false,
  updateProgress = null,
  onInstallAndRestart,
  onNavigateDashboard,
  onOpenAdminPanel,
  isStandaloneDesktop = false,
  onDesktopLogout,
  onSwitchDesktopSession,
}: PosAppShellProps = {}) {
  const user = propUser;
  const goDashboard = useCallback(() => {
    if (onNavigateDashboard) {
      onNavigateDashboard();
    } else if (onOpenAdminPanel) {
      onOpenAdminPanel();
    } else if (onDesktopLogout) {
      onDesktopLogout();
    } else if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  }, [onNavigateDashboard, onOpenAdminPanel, onDesktopLogout]);
  const fallbackUser = user?.name || user?.username || 'Cajero Principal';
  const canEditProducts = user?.role !== 'OPERATIVO_POS';

  const [posConfig, setPosConfig] = useState<ElianaPosConfig>(DEFAULT_ELIANA_POS_CONFIG);
  const effectiveLanHost = posConfig.rolTerminal === 'PRINCIPAL' ? '127.0.0.1:4545' : posConfig.ipCajaPrincipal;
  const failedLanOpRetriesRef = useRef<Map<string, number>>(new Map());
  const orderMutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightPosMutationsRef = useRef(0);
  const debouncedPosSyncRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeOrdenIdSyncRef = useRef<string | null>(null);
  const optimisticOrderIdMapRef = useRef<Record<string, string>>({});
  const optimisticItemIdMapRef = useRef<Record<string, string>>({});
  const creatingTicketLockRef = useRef(false);
  const ticketStripRef = useRef<HTMLDivElement | null>(null);
  const ticketTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [activeTab, setActiveTab] = useState<PosTab>(initialTab);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  const [touchMode, setTouchMode] = useState(() =>
    typeof window !== 'undefined' && loadElianaPosConfig().rolTerminal === 'COMANDERO'
  );
  const [smartSearchIdx, setSmartSearchIdx] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const [lanConnected, setLanConnected] = useState(false);
  const [syncingProgress, setSyncingProgress] = useState<{ current: number; total: number } | null>(null);
  const [pendingLanCount, setPendingLanCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  // Datos principales
  const [mesas, setMesas] = useState<PosMesa[]>([]);
  const [ordenes, setOrdenes] = useState<PosOrden[]>([]);
  const [productos, setProductos] = useState<ProductoVenta[]>([]);
  const [sesionActiva, setSesionActiva] = useState<SesionCaja | null>(null);
  const [sesionesHoy, setSesionesHoy] = useState<SesionCajaResumenHoy[]>([]);
  const [resumenTurnoCaja, setResumenTurnoCaja] = useState<ResumenTurnoCaja | null>(null);
  const [consolidadoDia, setConsolidadoDia] = useState<ConsolidadoDiaPos>({
    totalEfectivo: 0,
    totalDatafono: 0,
    totalTransferencia: 0,
    totalCredito: 0,
    totalPropinas: 0,
    totalVendido: 0,
    totalSalidas: 0,
    cantidadFacturas: 0,
    corteDepartamentosDia: [],
  });
  const [salidasDiaCaja, setSalidasDiaCaja] = useState(0);
  const [abonosEfectivoHoy, setAbonosEfectivoHoy] = useState(0);
  const [entradasEfectivoHoy, setEntradasEfectivoHoy] = useState(0);
  const [devolucionesEfectivoHoy, setDevolucionesEfectivoHoy] = useState(0);
  const [eventosTurno, setEventosTurno] = useState<EventoTurno[]>([]);
  const [creditosClientes, setCreditosClientes] = useState<ClienteCreditoResumen[]>([]);
  const [devolucionesDia, setDevolucionesDia] = useState<DevolucionDia[]>([]);
  const [corteDepartamentos, setCorteDepartamentos] = useState<CorteDepartamento[]>([]);
  const [flujoEfectivoDetallado, setFlujoEfectivoDetallado] = useState<FlujoEfectivoRow[]>([]);
  const [consumosInternosHoy, setConsumosInternosHoy] = useState<PosOrden[]>([]);
  const [gananciaEstimadaHoy, setGananciaEstimadaHoy] = useState(0);
  const [movimientosInventario, setMovimientosInventario] = useState<InventarioMovimiento[]>([]);
  const [jornadaCerradaTotal, setJornadaCerradaTotal] = useState(false);
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineOp[]>([]);
  const [forceCloseMode, setForceCloseMode] = useState(false);

  // Blindaje de velocidad, idempotencia y circuit breaker
  const inFlightActionKeysRef = useRef<Set<string>>(new Set());
  const inFlightOrderIdsRef = useRef<Set<string>>(new Set());
  const lanVersionRef = useRef<number>(1);
  const serverCursorRef = useRef<string | null>(null);
  const cloudFailureStreakRef = useRef(0);
  const lastLanHealAtRef = useRef(0);
  const [mandatoryWaitLabel, setMandatoryWaitLabel] = useState<string | null>(null);
  const [printQueueStatus, setPrintQueueStatus] = useState<ThermalPrintQueueStatus>({
    pendingCount: 0,
    activeLabel: null,
    lastError: null,
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1366
  );

  // Navegación / selección
  const [zonaFiltro, setZonaFiltro] = useState('Todas');
  const [ordenActivaId, setOrdenActivaId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [captureInput, setCaptureInput] = useState('');
  const [catFiltro, setCatFiltro] = useState('TODAS');
  const [navZone, setNavZone] = useState<'SEARCH' | 'CATEGORIES' | 'MENU_STEPS' | 'PRODUCTS' | 'TICKET'>('SEARCH');
  const [focusedProductIndex, setFocusedProductIndex] = useState(0);
  const [menuDiaStep, setMenuDiaStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [menuDiaPrincipioUnfolded, setMenuDiaPrincipioUnfolded] = useState(false);
  const [principioModalTarget, setPrincipioModalTarget] = useState<{
    itemId: string;
    ordenId: string;
    productName: string;
  } | null>(null);
  const [menuDiaCompleted, setMenuDiaCompleted] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [menuDiaBanner, setMenuDiaBanner] = useState<string | null>(null);
  const menuDiaBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuDiaCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [mesasNavZone, setMesasNavZone] = useState<'NONE' | 'ZONES' | 'TABLES' | 'MOSTRADOR'>('NONE');
  const [focusedMesaIndex, setFocusedMesaIndex] = useState(0);
  const [mobilePosPane, setMobilePosPane] = useState<'CATALOG' | 'TICKET'>('CATALOG');
  const [showMobileTicketActions, setShowMobileTicketActions] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const productCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const categoryBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const printedRemoteIdsRef = useRef<Set<string>>(new Set());
  const ticketRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const nuevoTicketBtnRef = useRef<HTMLButtonElement | null>(null);
  const ventaMostradorBtnRef = useRef<HTMLButtonElement | null>(null);
  const zonaBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mesaCardRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [lastPayment, setLastPayment] = useState<LastPaymentMemory>({
    total: 0,
    pagoCon: 0,
    cambio: 0,
    consecutivo: '',
  });

  // Modales y Terminal Multi-Caja
  const [showCobroModal, setShowCobroModal] = useState(false);
  const [showMyMovementsModal, setShowMyMovementsModal] = useState(false);
  const [manualStateMesaTarget, setManualStateMesaTarget] = useState<PosMesa | null>(null);
  const [deviceId, setDeviceId] = useState('');
  const [ipLocal, setIpLocal] = useState('127.0.0.1');
  const [boundCaja, setBoundCaja] = useState<PosCaja | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(BOUND_CAJA_CACHE_KEY);
      return raw ? (JSON.parse(raw) as PosCaja) : null;
    } catch {
      return null;
    }
  });
  const [cajasLibres, setCajasLibres] = useState<PosCaja[]>([]);
  const [cajasCatalogo, setCajasCatalogo] = useState<PosCaja[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem('eliana_cajas_catalogo_v1');
      return raw ? (JSON.parse(raw) as PosCaja[]) : [];
    } catch {
      return [];
    }
  });
  const [cajasAbiertasHoy, setCajasAbiertasHoy] = useState<string[]>([]);
  const [pedidosCrm, setPedidosCrm] = useState<CrmPedidoRecord[]>([]);
  const [domNavMode, setDomNavMode] = useState<'NEW_BTN' | 'CARDS'>('NEW_BTN');
  const [focusedDomIdx, setFocusedDomIdx] = useState(0);
  const domCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const prevCrmPendientesRef = useRef<number>(0);

  const [showAsignarClienteModal, setShowAsignarClienteModal] = useState(false);
  const [asignarNombre, setAsignarNombre] = useState('');
  const [asignarTel, setAsignarTel] = useState('');

  const [showDomicilioModal, setShowDomicilioModal] = useState(false);
  const [domNombre, setDomNombre] = useState('');
  const [domTelefono, setDomTelefono] = useState('');
  const [domDireccion, setDomDireccion] = useState('');
  const [domCostoEnvio, setDomCostoEnvio] = useState(4000);
  const [domRepartidor, setDomRepartidor] = useState('');
  const [clientesDomicilioCache, setClientesDomicilioCache] = useState<PosCliente[]>([]);
  const [domClienteEncontrado, setDomClienteEncontrado] = useState<PosCliente | null>(null);

  const [showTableActionsMenu, setShowTableActionsMenu] = useState(false);
  const [showManualDrawerModal, setShowManualDrawerModal] = useState(false);
  const [showUncommandedComandaModal, setShowUncommandedComandaModal] = useState(false);

  const [showVariosModal, setShowVariosModal] = useState(false);
  const [variosNombre, setVariosNombre] = useState('Artículo Varios');
  const [variosCantidad, setVariosCantidad] = useState(1);
  const [variosPrecio, setVariosPrecio] = useState(5000);

  const [showMayoreoModal, setShowMayoreoModal] = useState(false);
  const [mayoreoCantidad, setMayoreoCantidad] = useState(1);
  const [mayoreoPrecio, setMayoreoPrecio] = useState(0);
  const [mayoreoNotas, setMayoreoNotas] = useState('');

  const [showArtComunModal, setShowArtComunModal] = useState(false);
  const [showVentasDiaModal, setShowVentasDiaModal] = useState(false);
  const [showCreditosModal, setShowCreditosModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);
  const [forceBlankCashierAfterCut, setForceBlankCashierAfterCut] = useState(false);
  const [standbyMode, setStandbyMode] = useState(false);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const [showCancelarTicketModal, setShowCancelarTicketModal] = useState(false);
  const [operarios, setOperarios] = useState<OperarioPos[]>([]);
  const [categorias, setCategorias] = useState<PosCategoria[]>([]);
  const [zonasReales, setZonasReales] = useState<Array<{ id: string; nombre: string }>>([]);
  const [dispositivos, setDispositivos] = useState<PosDispositivo[]>([]);
  const [cancelCommandedTarget, setCancelCommandedTarget] = useState<PosOrdenItem | null>(null);
  const [cancelCommandedError, setCancelCommandedError] = useState<string | null>(null);
  const [showMoreToolsMenu, setShowMoreToolsMenu] = useState(false);
  const [showAsignarMesaModal, setShowAsignarMesaModal] = useState(false);
  const [focusedAsignarMesaIdx, setFocusedAsignarMesaIdx] = useState(0);
  const asignarMesaBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [domModoConversion, setDomModoConversion] = useState(false);
  const [showAsignarMeseroModal, setShowAsignarMeseroModal] = useState(false);
  const [focusedMeseroIdx, setFocusedMeseroIdx] = useState(0);
  const [showReenviarComandaModal, setShowReenviarComandaModal] = useState(false);
  const [reenviarComandaFocusBtn, setReenviarComandaFocusBtn] = useState<'CANCEL' | 'CONFIRM'>('CONFIRM');
  const [domDistanciaInfo, setDomDistanciaInfo] = useState<string>('');
  const [calcDomLoading, setCalcDomLoading] = useState(false);
  const [notaItemTarget, setNotaItemTarget] = useState<PosOrdenItem | null>(null);
  const [notaItemText, setNotaItemText] = useState('');
  const [showTableTransferModal, setShowTableTransferModal] = useState(false);
  const [tableTransferInitialTab, setTableTransferInitialTab] = useState<'MOVER' | 'UNIR'>('MOVER');
  const [themeMode, setThemeMode] = useState<'LIGHT' | 'DARK'>('LIGHT');
  const [compoundWizardProd, setCompoundWizardProd] = useState<ProductoVenta | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(POS_THEME_STORAGE_KEY);
      if (saved === 'DARK' || saved === 'LIGHT') {
        setThemeMode(saved);
      } else {
        const cfg = loadElianaPosConfig();
        if (cfg.themeDesktop === 'DARK') setThemeMode('DARK');
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === 'DARK' ? 'LIGHT' : 'DARK';
      try {
        localStorage.setItem(POS_THEME_STORAGE_KEY, next);
        const cfg = loadElianaPosConfig();
        saveElianaPosConfig({ ...cfg, themeDesktop: next });
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [domiciliarioTargetOrden, setDomiciliarioTargetOrden] = useState<PosOrden | null>(null);
  useEffect(() => {
    let active = true;
    posFetch('/api/empresa', { cache: 'no-store', timeoutMs: 4500 })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d?.empresa) return;
        const emp = saveCachedEmpresaConfig(d.empresa);
        const synced = syncEmpresaToPosConfig(emp);
        setPosConfig(synced);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const [domiciliarioDraftName, setDomiciliarioDraftName] = useState('');

  const [cashFlowModal, setCashFlowModal] = useState<'ENTRADA' | 'SALIDA' | null>(null);

  const captureInputRef = useRef<HTMLInputElement | null>(null);
  const domTelefonoInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [failedPrints, setFailedPrints] = useState<Array<{ id: string; ticket: ThermalTicketData; error: string }>>([]);
  const [supervisorPrompt, setSupervisorPrompt] = useState<{
    actionLabel: string;
    resolve: (pin: string | null) => void;
  } | null>(null);

  const [activeWaiter, setActiveWaiter] = useState<OperarioPos | null>(null);
  const isLanHostedWeb =
    typeof window !== 'undefined' &&
    !isTauriDesktop() &&
    window.location.port === '4545';
  const isComanderoMode =
    posConfig.rolTerminal === 'COMANDERO' ||
    boundCaja?.tipo_terminal === 'COMANDERO_SALON' ||
    isLanHostedWeb ||
    (typeof window !== 'undefined' && window.location.pathname.startsWith('/comandero'));
  const cajaNombre = boundCaja?.nombre || posConfig.nombreCaja || 'CAJA PRINCIPAL';
  const cajeroNombre =
    isComanderoMode && activeWaiter
      ? activeWaiter.nombre_cajero
      : sesionActiva?.cajero_nombre || fallbackUser;
  const noSpinnerClass =
    '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const requestSupervisorPin = useCallback((actionLabel: string): Promise<string | null> => {
    return new Promise((resolve) => {
      setSupervisorPrompt({ actionLabel, resolve });
    });
  }, []);

  const resolvePrinterTarget = useCallback(
    (kind: 'CAJA' | 'COCINA' | 'PRECUENTA') => {
      const route = resolvePrinterForAction({
        purpose: kind === 'COCINA' ? 'COMANDA' : kind === 'PRECUENTA' ? 'PRECUENTA' : 'RECIBO',
        currentCaja: boundCaja,
        cajasCatalogo,
        dispositivos,
        fallbackConfig: posConfig,
      });
      return route.direccion;
    },
    [dispositivos, boundCaja, cajasCatalogo, posConfig]
  );

  const safePrintTicket = useCallback(
    async (
      ticket: ThermalTicketData,
      targetKind: 'CAJA' | 'COCINA' | 'PRECUENTA' = 'CAJA',
      options?: { allowDuplicate?: boolean }
    ) => {
      const route = resolvePrinterForAction({
        purpose: targetKind === 'COCINA' ? 'COMANDA' : targetKind === 'PRECUENTA' ? 'PRECUENTA' : 'RECIBO',
        currentCaja: boundCaja,
        cajasCatalogo,
        dispositivos,
        fallbackConfig: posConfig,
      });
      const res = await printThermalTicket(ticket, route.direccion, {
        ...options,
        targetLanHost: route.targetLanHost,
      });
      if (!res.ok) {
        const errMsg = res.error || 'Error de conexión con impresora térmica';
        setFailedPrints((prev) => [
          ...prev,
          { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ticket, error: errMsg },
        ]);
        notify('err', `Error imprimiendo (${targetKind}): ${errMsg}`);
      }
      return res;
    },
    [notify, boundCaja, cajasCatalogo, dispositivos, posConfig]
  );

  const peripheralAutoScanDoneRef = useRef(false);
  useEffect(() => {
    if (peripheralAutoScanDoneRef.current) return;
    if (!boundCaja?.id || posConfig.rolTerminal === 'COMANDERO') return;
    peripheralAutoScanDoneRef.current = true;
    void autoDiscoverAndRegisterPeripherals({
      cajaId: boundCaja.id,
      rolTerminal: posConfig.rolTerminal,
    }).then((found) => {
      if (found.length > 0) {
        void fetchPosState('live');
      }
    });
  }, [boundCaja?.id, posConfig.rolTerminal]);

  const focusCapture = useCallback(() => {
    setTimeout(() => captureInputRef.current?.focus(), 40);
  }, []);

  const toggleBrowserFullscreen = useCallback(() => {
    if (isTauriDesktop()) {
      void toggleDesktopFullscreen();
      return;
    }
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (isComanderoMode && isStandaloneDesktop) {
      void setDesktopFullscreen(true);
    }
  }, [isComanderoMode, isStandaloneDesktop]);

  const refreshTerminalCajas = useCallback(async (devId: string, ip: string) => {
    if (isLanHostedWeb) return;
    try {
      const res = await posFetch(`/api/pos/cajas?device_id=${encodeURIComponent(devId)}&ip=${encodeURIComponent(ip)}`);
      const data = await res.json();
      if (data.success) {
        const bound = ((data.boundCaja || data.caja) as PosCaja | null) || null;
        setBoundCaja(bound);
        setCajasLibres((data.cajasLibres as PosCaja[]) || []);
        if (Array.isArray(data.cajasCatalogo)) {
          const cat = data.cajasCatalogo as PosCaja[];
          setCajasCatalogo(cat);
          try {
            localStorage.setItem('eliana_cajas_catalogo_v1', JSON.stringify(cat));
          } catch {
            // ignore
          }
          const principalRow = cat.find((c) => c.es_principal && c.ip_local);
          if (principalRow?.ip_local && !bound?.es_principal) {
            const nextHost = principalRow.ip_local.includes(':')
              ? principalRow.ip_local
              : `${principalRow.ip_local}:4545`;
            setPosConfig((prev) => {
              if (prev.rolTerminal === 'PRINCIPAL' || prev.ipCajaPrincipal === nextHost) return prev;
              const updated = { ...prev, ipCajaPrincipal: nextHost };
              saveElianaPosConfig(updated);
              return updated;
            });
          }
        }
        if (bound?.nombre) {
          setBoundTerminalCajaNombre(bound.nombre);
          const derivedRole: ElianaPosConfig['rolTerminal'] =
            bound.tipo_terminal === 'COMANDERO_SALON'
              ? 'COMANDERO'
              : bound.es_principal
                ? 'PRINCIPAL'
                : 'SECUNDARIA';
          setPosConfig((prev) => {
            if (prev.rolTerminal === derivedRole && prev.nombreCaja === bound.nombre) return prev;
            const next = { ...prev, rolTerminal: derivedRole, nombreCaja: bound.nombre };
            saveElianaPosConfig(next);
            void syncLanNodeConfigToRust(next, devId);
            return next;
          });
          try {
            localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(bound));
          } catch {
            // ignore storage error
          }
        }
      }
    } catch {
      // Sin internet: restaurar caja vinculada previamente en este equipo
      try {
        const cached = localStorage.getItem(BOUND_CAJA_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as PosCaja;
          if (parsed?.id) {
            setBoundCaja(parsed);
            setBoundTerminalCajaNombre(parsed.nombre);
          }
        }
      } catch {
        // ignore storage error
      }
    }
  }, [isLanHostedWeb]);

  useEffect(() => {
    const cfg = loadElianaPosConfig();
    if (isLanHostedWeb && typeof window !== 'undefined' && window.location.host) {
      cfg.rolTerminal = 'COMANDERO';
      cfg.ipCajaPrincipal = window.location.host;
      saveElianaPosConfig(cfg);
    }
    setPosConfig(cfg);
    const dId = getOrCreateDeviceId();
    setDeviceId(dId);
    void syncLanNodeConfigToRust(cfg, dId);
    getLocalIpAddress().then((ip) => {
      setIpLocal(ip);
      void refreshTerminalCajas(dId, ip);
    });
    try {
      const savedQ = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (savedQ) setOfflineQueue(JSON.parse(savedQ));
      const savedLast = localStorage.getItem(LAST_PAYMENT_KEY);
      if (savedLast) setLastPayment(JSON.parse(savedLast));
    } catch {
      // ignore storage errors
    }
  }, [refreshTerminalCajas, isLanHostedWeb]);

  const applyPosPayload = useCallback((data: Record<string, unknown>) => {
    if (typeof data.lanVersion === 'number' && data.lanVersion > 0) {
      lanVersionRef.current = data.lanVersion;
    }
    if (typeof data.serverCursor === 'string' && data.serverCursor) {
      serverCursorRef.current = data.serverCursor;
    }
    if (Array.isArray(data.mesas)) {
      setMesas(data.mesas as PosMesa[]);
    }
    if (Array.isArray(data.ordenes)) {
      const serverOrds = data.ordenes as PosOrden[];
      if (inFlightPosMutationsRef.current === 0 && inFlightOrderIdsRef.current.size === 0) {
        setOrdenes(serverOrds);
      } else {
        setOrdenes((prev) =>
          mergeServerSnapshotRespectingInFlight(prev, serverOrds, inFlightOrderIdsRef.current)
        );
      }
    }
    if (Array.isArray(data.productos)) setProductos(data.productos as ProductoVenta[]);
    setSesionActiva((data.sesionActiva as SesionCaja) || null);
    if (Array.isArray(data.sesionesHoy)) setSesionesHoy(data.sesionesHoy as SesionCajaResumenHoy[]);
    else if (Array.isArray(data.sesiones)) setSesionesHoy(data.sesiones as SesionCajaResumenHoy[]);
    if (data.resumenTurnoCaja && typeof data.resumenTurnoCaja === 'object') {
      setResumenTurnoCaja(data.resumenTurnoCaja as ResumenTurnoCaja);
    }
    if (data.consolidadoDia && typeof data.consolidadoDia === 'object') {
      setConsolidadoDia(data.consolidadoDia as ConsolidadoDiaPos);
    }
    setSalidasDiaCaja(Number(data.salidasDiaCaja || 0));
    setAbonosEfectivoHoy(Number(data.abonosEfectivoHoy || 0));
    setEntradasEfectivoHoy(Number(data.entradasEfectivoHoy || 0));
    setDevolucionesEfectivoHoy(Number(data.devolucionesEfectivoHoy || 0));
    setEventosTurno((data.eventosTurno as EventoTurno[]) || []);
    if (Array.isArray(data.creditosClientes)) setCreditosClientes(data.creditosClientes as ClienteCreditoResumen[]);
    setDevolucionesDia((data.devolucionesDia as DevolucionDia[]) || []);
    setCorteDepartamentos((data.corteDepartamentos as CorteDepartamento[]) || []);
    setFlujoEfectivoDetallado((data.flujoEfectivoDetallado as FlujoEfectivoRow[]) || []);
    setConsumosInternosHoy((data.consumosInternosHoy as PosOrden[]) || []);
    setGananciaEstimadaHoy(Number(data.gananciaEstimadaHoy || 0));
    if (Array.isArray(data.movimientosInventario)) setMovimientosInventario(data.movimientosInventario as InventarioMovimiento[]);
    if (Array.isArray(data.operarios)) setOperarios(data.operarios as OperarioPos[]);
    if (Array.isArray(data.categorias)) setCategorias(data.categorias as PosCategoria[]);
    if (Array.isArray(data.zonas)) setZonasReales(data.zonas as Array<{ id: string; nombre: string }>);
    if (Array.isArray(data.dispositivos)) setDispositivos(data.dispositivos as PosDispositivo[]);
    if (Array.isArray(data.cajasAbiertasHoy)) setCajasAbiertasHoy(data.cajasAbiertasHoy as string[]);
    if (Array.isArray(data.pedidosCrm)) {
      const list = data.pedidosCrm as CrmPedidoRecord[];
      setPedidosCrm(list);
      const pend = list.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length;
      if (pend > prevCrmPendientesRef.current && prevCrmPendientesRef.current >= 0) {
        // Nuevo pedido CRM detectado
      }
      prevCrmPendientesRef.current = pend;
    }
    setJornadaCerradaTotal(Boolean(data.jornadaCerradaTotal));
  }, []);

  const fetchPosState = useCallback(async (scope: 'live' | 'full' = 'live') => {
    if (isLanHostedWeb) {
      try {
        const lanData = await lanGetState(posConfig.ipCajaPrincipal, cajaNombre);
        if (lanData) {
          applyPosPayload(lanData);
          setIsOnline(false);
          setLanConnected(true);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    const fechaHoy = getColombiaDateStr();
    try {
      const res = await posFetch(
        `/api/pos?fecha=${fechaHoy}&caja=${encodeURIComponent(cajaNombre)}&scope=${scope}${
          deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''
        }${posConfig.rolTerminal === 'PRINCIPAL' ? '&claim_print=1' : ''}`,
        {
          timeoutMs: 8000,
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.success) {
        applyPosPayload(data);
        setIsOnline(true);
        setLanConnected(false);
        if (posConfig.rolTerminal === 'PRINCIPAL') {
          const ops = await lanGetPendingOps(effectiveLanHost);
          setPendingLanCount(ops.length);
          // Rust LanStore::write_state fusiona el snapshot preservando catálogos y re-aplicando pendingOps
          void lanSyncSnapshot(effectiveLanHost, data);

          if (Array.isArray(data.impresionesRemotasPendientes) && data.impresionesRemotasPendientes.length > 0) {
            const printedIds: string[] = [];
            for (const job of data.impresionesRemotasPendientes) {
              if (!job?.id || printedRemoteIdsRef.current.has(job.id)) continue;
              printedRemoteIdsRef.current.add(job.id);
              const prnRes = await printRawEscPosRemote(
                String(job.contenido_escpos || ''),
                job.printer_ip || undefined
              );
              if (prnRes.ok) {
                printedIds.push(job.id);
              }
            }
            if (printedIds.length > 0) {
              void posFetch('/api/pos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'CONFIRMAR_IMPRESION_REMOTA', ids: printedIds }),
              }).catch(() => {});
            }
          }
        }
        setTimeout(() => {
          try {
            localStorage.setItem('eliana_pos_snapshot_v1', JSON.stringify(data));
          } catch {
            // ignore quota error
          }
        }, 0);
        return;
      }
    } catch {
      setIsOnline(false);
      let lanData = await lanGetState(effectiveLanHost, cajaNombre);
      if (!lanData && posConfig.rolTerminal !== 'PRINCIPAL' && Date.now() - lastLanHealAtRef.current > 15000) {
        lastLanHealAtRef.current = Date.now();
        try {
          const discovered = await discoverPrimaryServerOnSubnet(effectiveLanHost, 4545);
          if (discovered?.hostIp) {
            const newHost = `${discovered.hostIp}:4545`;
            const nextCfg = { ...posConfig, ipCajaPrincipal: newHost };
            saveElianaPosConfig(nextCfg);
            setPosConfig(nextCfg);
            lanData = await lanGetState(newHost, cajaNombre);
          }
        } catch {
          // ignore subnet scan errors
        }
      }
      if (lanData) {
        applyPosPayload(lanData);
        setLanConnected(true);
        const ops = await lanGetPendingOps(effectiveLanHost);
        setPendingLanCount(ops.length);
      } else {
        let restoredLocal = false;
        try {
          const rawSnap = localStorage.getItem('eliana_pos_snapshot_v1');
          if (rawSnap) {
            applyPosPayload(JSON.parse(rawSnap));
            restoredLocal = true;
          }
        } catch {
          // ignore parse error
        }
        if (!restoredLocal) {
          notify('err', 'Sin conexión al servidor ni a Caja Principal LAN.');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [isLanHostedWeb, cajaNombre, posConfig.rolTerminal, effectiveLanHost, applyPosPayload, notify]);

  // Motor de Escala UI (Zoom 70%-140% / Auto-Ajuste) y Visibilidad de Insignias (.eliana-kbd)
  const effectiveScaleDecimal = useMemo(
    () => resolveEffectiveUiScale(posConfig, viewportWidth),
    [posConfig, viewportWidth]
  );
  const effectiveScalePct = Math.round(effectiveScaleDecimal * 100);

  useEffect(() => {
    void applyPosUiScale(effectiveScaleDecimal);
  }, [effectiveScaleDecimal]);

  const showShortcuts = posConfig.mostrarAtajosTeclado !== false;

  useEffect(() => {
    applyShortcutsVisibilityAttr(showShortcuts);
  }, [showShortcuts]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    return subscribeThermalPrintQueue((st) => setPrintQueueStatus(st));
  }, []);

  const handleAdjustUiScale = useCallback((deltaSteps: number | 'AUTO') => {
    setPosConfig((prev) => {
      const next: ElianaPosConfig =
        deltaSteps === 'AUTO'
          ? { ...prev, escalaInterfazModo: 'AUTO', escalaInterfazPct: 100 }
          : {
              ...prev,
              escalaInterfazModo: 'MANUAL',
              escalaInterfazPct: stepUiScalePct(
                prev.escalaInterfazModo === 'MANUAL' && typeof prev.escalaInterfazPct === 'number'
                  ? prev.escalaInterfazPct
                  : Math.round(resolveEffectiveUiScale(prev, window.innerWidth) * 100),
                deltaSteps
              ),
            };
      saveElianaPosConfig(next);
      return next;
    });
  }, []);

  const handleToggleShowShortcuts = useCallback(() => {
    setPosConfig((prev) => {
      const next: ElianaPosConfig = {
        ...prev,
        mostrarAtajosTeclado: prev.mostrarAtajosTeclado === false ? true : false,
      };
      saveElianaPosConfig(next);
      return next;
    });
  }, []);

  // Atajos de Zoom rápido (Ctrl + + / Ctrl + - / Ctrl + 0 y Ctrl + Rueda)
  useEffect(() => {
    const onZoomKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey) return;
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        handleAdjustUiScale(1);
      } else if (e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        handleAdjustUiScale(-1);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        handleAdjustUiScale('AUTO');
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      handleAdjustUiScale(e.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('keydown', onZoomKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onZoomKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [handleAdjustUiScale]);

  useEffect(() => {
    void fetchPosState('full');
  }, [fetchPosState]);

  // Suscripción Long-Poll instantánea en LAN (<25ms) + respaldo periódico desacoplado
  useEffect(() => {
    if (!lanConnected && !isLanHostedWeb && isOnline) return;
    const ctrl = new AbortController();
    let active = true;
    const loop = async () => {
      while (active && !ctrl.signal.aborted) {
        const res = await lanWaitChange(
          effectiveLanHost,
          lanVersionRef.current,
          cajaNombre,
          10000,
          ctrl.signal
        );
        if (!active || ctrl.signal.aborted) break;
        if (res && !res.unchanged) {
          applyPosPayload(res);
          setLanConnected(true);
        } else if (!res) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    };
    void loop();
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [isOnline, lanConnected, isLanHostedWeb, effectiveLanHost, cajaNombre, applyPosPayload]);

  useEffect(() => {
    const intervalMs = lanConnected || isLanHostedWeb ? 12000 : 5000;
    const timer = setInterval(() => {
      if (lanConnected || isLanHostedWeb) {
        if (isOnline && !isLanHostedWeb) {
          void fetchPosState('live');
        }
      } else {
        void fetchPosState('live');
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isOnline, lanConnected, isLanHostedWeb, fetchPosState]);

  // Auto-bloqueo de seguridad con throttle de 10s (cero overhead por tecla)
  useEffect(() => {
    if (!isComanderoMode || !activeWaiter) return;
    const sec = Math.max(10, Number(posConfig.autoBloqueoMeseroSegundos ?? 45));
    let timer = setTimeout(() => setActiveWaiter(null), sec * 1000);
    let lastReset = Date.now();
    const reset = () => {
      const now = Date.now();
      if (now - lastReset < 10000) return;
      lastReset = now;
      clearTimeout(timer);
      timer = setTimeout(() => setActiveWaiter(null), sec * 1000);
    };
    window.addEventListener('pointerdown', reset, { passive: true });
    window.addEventListener('keydown', reset, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [isComanderoMode, activeWaiter, posConfig.autoBloqueoMeseroSegundos]);

  // Sincronización periódica multi-caja en vistas compartidas (Mesas, Domicilios, Ventas) y al recuperar foco
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchPosState('live');
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchPosState]);

  useEffect(() => {
    if (activeTab !== 'MESAS' && activeTab !== 'DOMICILIOS' && activeTab !== 'CRM_PEDIDOS' && activeTab !== 'VENTAS_DIA') return;
    const timer = setInterval(() => {
      if (navigator.onLine) {
        void fetchPosState('live');
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [activeTab, fetchPosState]);

  const executePosAction = useCallback(
    async (action: string, payload: Record<string, unknown>) => {
      const permCheck = isComanderoActionAllowed(action, isComanderoMode);
      if (!permCheck.allowed) {
        throw new Error(permCheck.reason || 'Acción no permitida en terminal Comandero.');
      }

      // Mutex síncrono anti-doble-clic para operaciones críticas
      const mutexActions = new Set([
        'FACTURAR_ORDEN',
        'ENVIAR_COMANDA',
        'DEVOLVER_ITEM_FACTURADO',
        'DEVOLVER_TICKET_COMPLETO',
        'ABRIR_TURNO_CAJA',
      ]);
      const mutexKey = mutexActions.has(action)
        ? `${action}:${String(payload.orden_id || payload.item_id || 'global')}`
        : null;
      if (mutexKey) {
        if (inFlightActionKeysRef.current.has(mutexKey)) {
          throw new Error('Operación ya en curso. Espera un instante...');
        }
        inFlightActionKeysRef.current.add(mutexKey);
      }

      try {
        const needsIdemp =
          action === 'REGISTRAR_PAGO_PARCIAL' ||
          action === 'MOVIMIENTO_EFECTIVO_CAJA' ||
          action === 'FACTURAR_ORDEN' ||
          action === 'ENVIAR_COMANDA' ||
          action === 'DEVOLVER_ITEM_FACTURADO' ||
          action === 'DEVOLVER_TICKET_COMPLETO' ||
          action === 'ABRIR_TURNO_CAJA';
        const idempKey =
          needsIdemp && !payload.idempotency_key && typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : payload.idempotency_key;

        const fullPayload: Record<string, unknown> = {
          action,
          caja_nombre: cajaNombre,
          caja_id: boundCaja?.id || null,
          sesion_caja_id: sesionActiva?.id || null,
          cajero_nombre: cajeroNombre,
          rol_terminal: isComanderoMode ? 'COMANDERO' : posConfig.rolTerminal,
          ...payload,
          ...(idempKey ? { idempotency_key: idempKey } : {}),
        };

        const runLanFallback = async () => {
          let lanRes = await lanPostAction(effectiveLanHost, fullPayload);
          if (!lanRes && posConfig.rolTerminal !== 'PRINCIPAL') {
            const discovered = await discoverPrimaryServerOnSubnet(effectiveLanHost, 4545);
            if (discovered?.hostIp) {
              const newHost = `${discovered.hostIp}:4545`;
              const nextCfg = { ...posConfig, ipCajaPrincipal: newHost };
              saveElianaPosConfig(nextCfg);
              setPosConfig(nextCfg);
              lanRes = await lanPostAction(newHost, fullPayload);
            }
          }
          if (lanRes && lanRes.success === false) {
            throw new Error(String(lanRes.error || 'Operación rechazada por Caja Principal LAN.'));
          }
          if (lanRes?.success) {
            setIsOnline(false);
            setLanConnected(true);
            setPendingLanCount((c) => c + 1);
            const freshLan = await lanGetState(effectiveLanHost, cajaNombre);
            if (freshLan) applyPosPayload(freshLan);
            return { ...lanRes, success: true, lan: true };
          }
          const queued: OfflineOp = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            action,
            payload: fullPayload,
          };
          const updated = [...offlineQueue, queued];
          setOfflineQueue(updated);
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(updated));
          notify('ok', `Guardado en respaldo local (${updated.length} en cola).`);
          return { success: true, offline: true };
        };

        if (!navigator.onLine || !isOnline || lanConnected || isLanHostedWeb) {
          return await runLanFallback();
        }

        const sendReq = async (bodyObj: Record<string, unknown>) => {
          const res = await posFetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyObj),
            timeoutMs: 3200,
          });
          return res.json();
        };

        try {
          let data = await sendReq(fullPayload);
          cloudFailureStreakRef.current = 0;
          if (!data.success && data.code === 'SUPERVISOR_PIN_REQUIRED') {
            const pin = await requestSupervisorPin(action);
            if (!pin) throw new Error('Operación cancelada: requiere PIN de Supervisor.');
            data = await sendReq({ ...fullPayload, supervisor_pin: pin });
          }
          if (!data.success) throw new Error(data.error || 'Error en operación POS');
          return data;
        } catch (err: unknown) {
          // Si falló por error de red / timeout (no por validación de negocio), conmutar a LAN al instante
          const isAbortOrNetwork =
            err instanceof TypeError ||
            (err instanceof DOMException && err.name === 'TimeoutError') ||
            (err instanceof Error && /network|fetch|timeout|failed to fetch|aborted/i.test(err.message));
          if (isAbortOrNetwork) {
            cloudFailureStreakRef.current += 1;
            if (
              action === 'ANULAR_ITEM_ORDEN' ||
              action === 'ANULAR_ORDEN_COMPLETA' ||
              action === 'DEVOLVER_ITEM_FACTURADO' ||
              action === 'DEVOLVER_TICKET_COMPLETO' ||
              action === 'REGISTRAR_APERTURA_CAJON_SIN_VENTA'
            ) {
              const pin = await requestSupervisorPin(action);
              if (!pin) throw new Error('Operación cancelada: requiere PIN de Supervisor.');
              const supOk = await verifySupervisorPinOffline(pin, operarios);
              if (!supOk.ok) throw new Error('PIN de supervisor inválido en modo offline.');
              fullPayload.supervisor_pin = pin;
            }
            return await runLanFallback();
          }
          throw err;
        }
      } finally {
        if (mutexKey) {
          inFlightActionKeysRef.current.delete(mutexKey);
        }
      }
    },
    [
      cajaNombre,
      boundCaja?.id,
      sesionActiva?.id,
      cajeroNombre,
      isComanderoMode,
      isOnline,
      lanConnected,
      isLanHostedWeb,
      posConfig,
      effectiveLanHost,
      offlineQueue,
      notify,
      requestSupervisorPin,
      applyPosPayload,
      operarios,
    ]
  );

  const syncBidirectionalWithCloud = useCallback(async () => {
    if (syncingProgress || isLanHostedWeb) return;
    try {
      const healthRes = await posFetch('/api/health', { timeoutMs: 3500 });
      if (!healthRes.ok) return;
    } catch {
      return;
    }

    setIsOnline(true);

    // Solo la Caja Principal drena la cola LAN hacia Supabase para evitar duplicados multi-caja
    const isPrincipal = posConfig.rolTerminal === 'PRINCIPAL';
    const lanOps = isPrincipal ? await lanGetPendingOps(effectiveLanHost) : [];
    const totalOps = lanOps.length + offlineQueue.length;

    if (totalOps > 0) {
      setSyncingProgress({ current: 0, total: totalOps });
      const persistedMap = isPrincipal ? await lanGetIdMap(effectiveLanHost) : {};
      const tempIdMap: Record<string, string> = { ...persistedMap };
      const newMappings: Record<string, string> = {};
      const ackedIds: string[] = [];
      let processed = 0;

      const remapPayload = (p: Record<string, unknown>) => {
        for (const field of ['orden_id', 'orden_origen_id', 'orden_destino_id', 'item_id', 'sesion_caja_id', 'sesion_id']) {
          const val = p[field];
          if (typeof val === 'string' && tempIdMap[val]) {
            p[field] = tempIdMap[val];
          }
        }
      };

      // Paso 1A: Drenar FIFO por lotes (SYNC_OUTBOX_BATCH) de la Caja Principal LAN
      const chunkSize = 25;
      for (let offset = 0; offset < lanOps.length; offset += chunkSize) {
        const chunk = lanOps.slice(offset, offset + chunkSize);
        const preparedChunk = chunk.map((rawOp) => {
          const payload = { ...rawOp };
          const tempOrdenId = typeof payload.temp_orden_id === 'string' ? payload.temp_orden_id : '';
          const tempSesionId = typeof payload.temp_sesion_id === 'string' ? payload.temp_sesion_id : '';
          delete payload.queuedAt;
          delete payload.temp_orden_id;
          delete payload.temp_sesion_id;
          remapPayload(payload);
          return { ...payload, ...(tempOrdenId ? { temp_orden_id: tempOrdenId } : {}), ...(tempSesionId ? { temp_sesion_id: tempSesionId } : {}) };
        });

        try {
          const batchRes = await posFetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'SYNC_OUTBOX_BATCH',
              caja_nombre: cajaNombre,
              cajero_nombre: cajeroNombre,
              ops: preparedChunk,
            }),
            timeoutMs: 15000,
          });
          const batchData = await batchRes.json().catch(() => ({}));
          if (batchRes.ok && batchData?.success) {
            const batchAcked = Array.isArray(batchData.ackedOpIds) ? (batchData.ackedOpIds as string[]) : [];
            for (const aid of batchAcked) {
              if (aid) ackedIds.push(aid);
            }
            if (batchData.idMap && typeof batchData.idMap === 'object') {
              for (const [k, v] of Object.entries(batchData.idMap as Record<string, string>)) {
                if (k && v) {
                  tempIdMap[k] = v;
                  newMappings[k] = v;
                }
              }
            }
            processed += chunk.length;
            setSyncingProgress({ current: Math.min(totalOps, processed), total: totalOps });
            continue;
          }
          break;
        } catch {
          break;
        }
      }

      if (isPrincipal && Object.keys(newMappings).length > 0) {
        await lanMergeIdMap(effectiveLanHost, newMappings);
      }
      if (ackedIds.length > 0) {
        await lanAckPendingOps(effectiveLanHost, ackedIds);
      }
      const afterAckOps = isPrincipal ? await lanGetPendingOps(effectiveLanHost) : [];
      setPendingLanCount(afterAckOps.length);

      // Paso 1B: Drenar cola residual en localStorage
      const remainingLocal: OfflineOp[] = [];
      for (const op of offlineQueue) {
        processed += 1;
        setSyncingProgress({ current: processed, total: totalOps });
        const payload = { ...op.payload };
        remapPayload(payload);
        try {
          const res = await posFetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            timeoutMs: 12000,
          });
          const data = await res.json();
          if (!data?.success) remainingLocal.push(op);
        } catch {
          remainingLocal.push(op);
        }
      }
      setOfflineQueue(remainingLocal);
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remainingLocal));
      setSyncingProgress(null);

      if (ackedIds.length > 0 || remainingLocal.length < offlineQueue.length) {
        notify('ok', `Sincronización completada (${ackedIds.length} operaciones LAN subidas al servidor).`);
      }
    }

    // Paso 2 (PULL): Descargar estado actualizado desde el servidor solo si la cola quedó limpia
    await fetchPosState('full');
  }, [syncingProgress, isLanHostedWeb, posConfig.rolTerminal, effectiveLanHost, offlineQueue, notify, fetchPosState]);

  useEffect(() => {
    if (isLanHostedWeb) return;
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    const goOnline = () => {
      void syncBidirectionalWithCloud();
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    // Monitor cada 4s cuando está offline o hay ops pendientes para reconectar/drenar tablets automáticamente
    const reconnectTimer = setInterval(() => {
      if (!isOnline || pendingLanCount > 0 || offlineQueue.length > 0) {
        void syncBidirectionalWithCloud();
      }
    }, 4000);
    // Monitor rápido cada 1.5s en Caja Principal: detecta pedidos nuevos de Comanderos/Auxiliares en :4545 y los sube al instante
    const lanDrainTimer =
      posConfig.rolTerminal === 'PRINCIPAL'
        ? setInterval(() => {
            if (!isOnline || syncingProgress) return;
            void lanGetPendingOps(effectiveLanHost).then((ops) => {
              if (ops.length > 0) {
                setPendingLanCount(ops.length);
                void syncBidirectionalWithCloud();
              }
            });
          }, 1500)
        : null;
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      clearInterval(reconnectTimer);
      if (lanDrainTimer) clearInterval(lanDrainTimer);
    };
  }, [isLanHostedWeb, isOnline, pendingLanCount, offlineQueue.length, posConfig.rolTerminal, effectiveLanHost, syncingProgress, syncBidirectionalWithCloud]);

  // Heartbeat permanente cada 20s en Caja Principal: mantiene vivo el puente móvil y refresca IP DHCP
  useEffect(() => {
    if (isLanHostedWeb || posConfig.rolTerminal !== 'PRINCIPAL' || !deviceId) return;
    const sendBeat = () => {
      if (!isOnline) return;
      void getLocalIpAddress().then((curIp) => {
        const effectiveIp = curIp && curIp !== '127.0.0.1' ? curIp : ipLocal || '';
        if (effectiveIp && effectiveIp !== ipLocal) setIpLocal(effectiveIp);
        void refreshTerminalCajas(deviceId, effectiveIp);
      });
    };
    sendBeat();
    const ipTimer = setInterval(sendBeat, 20000);
    return () => clearInterval(ipTimer);
  }, [isLanHostedWeb, posConfig.rolTerminal, deviceId, ipLocal, isOnline, refreshTerminalCajas]);

  // Drenador rápido cada 2.5s de comandas remotas (Comandero Móvil 4G/AP-Isolation -> Impresora local de Caja Principal)
  useEffect(() => {
    if (isLanHostedWeb || posConfig.rolTerminal !== 'PRINCIPAL') return;
    const remotePrintTimer = setInterval(() => {
      if (!isOnline) return;
      void fetchPosState('live');
    }, 2500);
    return () => clearInterval(remotePrintTimer);
  }, [isLanHostedWeb, posConfig.rolTerminal, isOnline, fetchPosState]);

  const prodStockMap = useMemo(() => {
    const m = new Map<string, number>();
    productos.forEach((p) => m.set(p.id, Number(p.existencia ?? 0)));
    return m;
  }, [productos]);

  const prodTarifaMap = useMemo(() => {
    const m = new Map<string, number>();
    productos.forEach((p) => m.set(p.id, p.tarifa_impoconsumo === 0 ? 0 : 8));
    return m;
  }, [productos]);

  const ordenesAbiertas = useMemo(
    () => ordenes.filter((o) => o.estado === 'ABIERTA' || o.estado === 'PRECUENTA'),
    [ordenes]
  );
  const ordenesFacturadasHoy = useMemo(
    () => ordenes.filter((o) => o.estado === 'FACTURADA' && o.metodo_pago !== 'CONSUMO_INTERNO'),
    [ordenes]
  );
  const ordenesAnuladasHoy = useMemo(
    () => ordenes.filter((o) => o.estado === 'ANULADA'),
    [ordenes]
  );
  const ordenActiva = useMemo(
    () => ordenesAbiertas.find((o) => o.id === ordenActivaId) || ordenesAbiertas[0] || null,
    [ordenesAbiertas, ordenActivaId]
  );

  activeOrdenIdSyncRef.current = ordenActiva?.id || ordenActivaId || null;

  useEffect(() => {
    if (!ordenActivaId && ordenesAbiertas.length > 0) {
      activeOrdenIdSyncRef.current = ordenesAbiertas[0].id;
      setOrdenActivaId(ordenesAbiertas[0].id);
    }
  }, [ordenActivaId, ordenesAbiertas]);

  useEffect(() => {
    if (activeTab !== 'VENTAS' || !ordenActiva?.id) return;
    const raf = requestAnimationFrame(() => {
      const btn = ticketTabRefs.current[ordenActiva.id];
      btn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [ordenActiva?.id, activeTab, ordenesAbiertas.length]);

  const itemsActivos = useMemo(
    () => (ordenActiva?.items || []).filter((i) => i.estado_comanda !== 'ANULADO'),
    [ordenActiva]
  );

  const doesOrderItemRequireComanda = useCallback(
    (it: PosOrdenItem) => {
      const prod = it.producto_id ? productos.find((p) => p.id === it.producto_id) : undefined;
      if (prod?.requiere_comanda !== undefined) return Boolean(prod.requiere_comanda);
      const catUpper = String(it.categoria || '').trim().toUpperCase();
      const cat = categorias.find((c) => String(c.nombre || '').trim().toUpperCase() === catUpper);
      if (cat?.requiere_comanda !== undefined) return Boolean(cat.requiere_comanda);
      return !['BEBIDAS', 'DESECHABLES', 'INSUMOS'].includes(catUpper);
    },
    [productos, categorias]
  );

  const pendingKitchenItems = useMemo(
    () => itemsActivos.filter((it) => it.estado_comanda === 'PENDIENTE' && doesOrderItemRequireComanda(it)),
    [itemsActivos, doesOrderItemRequireComanda]
  );

  useEffect(() => {
    if (itemsActivos.length === 0) setSelectedItemId(null);
    else if (!selectedItemId || !itemsActivos.some((i) => i.id === selectedItemId)) {
      setSelectedItemId(itemsActivos[itemsActivos.length - 1].id);
    }
  }, [itemsActivos, selectedItemId]);

  const categoriasProductos = useMemo(() => {
    const activeCatsInProducts = new Set(
      productos.map((p) => String(p.categoria || 'General').trim().toUpperCase())
    );
    const cats = new Set<string>();
    if (categorias.length > 0) {
      categorias
        .filter(
          (c) =>
            c.activa !== false &&
            c.nombre &&
            c.nombre.toUpperCase() !== 'MENU DEL DIA' &&
            c.nombre.toUpperCase() !== 'MENÚ DEL DÍA' &&
            activeCatsInProducts.has(c.nombre.trim().toUpperCase())
        )
        .forEach((c) => cats.add(c.nombre));
    } else {
      productos.forEach((p) => cats.add(p.categoria || 'General'));
    }
    return ['TODAS', 'MENÚ DEL DÍA', ...Array.from(cats)];
  }, [categorias, productos]);

  const domiciliariosReales = useMemo(
    () =>
      operarios.filter(
        (o) => o.es_domiciliario || (o.cargo_area || '').toLowerCase().includes('domicil')
      ),
    [operarios]
  );

  const productosFiltrados = useMemo(() => {
    const q = captureInput.trim().toLowerCase();
    return productos.filter((p) => {
      const okCat = catFiltro === 'TODAS' || (p.categoria || 'General') === catFiltro;
      const okQ = !q || p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q);
      return okCat && okQ;
    });
  }, [productos, catFiltro, captureInput]);

  const menuDiaFlatItems = useMemo(() => {
    const { suggestions, extraMatches } = getMenuDelDiaItems(productos, menuDiaStep, captureInput, {
      includePrincipioTags: menuDiaPrincipioUnfolded,
      customPrincipioTags: posConfig.opcionesPrincipioMenu,
    });
    return [...suggestions, ...extraMatches];
  }, [productos, menuDiaStep, captureInput, menuDiaPrincipioUnfolded, posConfig.opcionesPrincipioMenu]);

  const productosComunes = useMemo(() => productos.slice(0, 12), [productos]);

  const meserosServicio = useMemo(() => getTableWaiters(operarios), [operarios]);

  const zonasDisponibles = useMemo(() => {
    if (zonasReales.length > 0) {
      return ['Todas', ...zonasReales.map((z) => z.nombre)];
    }
    const fromMesas = Array.from(new Set(mesas.map((m) => m.zona).filter(Boolean)));
    return ['Todas', ...fromMesas];
  }, [zonasReales, mesas]);

  const mesasFiltradas = useMemo(() => {
    if (zonaFiltro === 'Todas') return mesas;
    return mesas.filter((m) => m.zona === zonaFiltro);
  }, [mesas, zonaFiltro]);

  const ordenesDomicilio = useMemo(
    () => ordenes.filter((o) => o.canal_venta === 'DOMICILIO' && o.estado !== 'ANULADA'),
    [ordenes]
  );

  const resumenDia = useMemo<ResumenTurnoCaja>(() => {
    if (resumenTurnoCaja && isOnline && !lanConnected) {
      return resumenTurnoCaja;
    }
    const scoped = ordenesFacturadasHoy.filter((o) => {
      const ordSesId = (o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id;
      if (sesionActiva?.id && ordSesId) return ordSesId === sesionActiva.id;
      return String(o.caja_nombre || '').toLowerCase() === cajaNombre.toLowerCase();
    });
    const totalPunto = scoped
      .filter((o) => o.canal_venta !== 'DOMICILIO')
      .reduce((acc, o) => acc + Number(o.gran_total || 0), 0);
    const totalDomicilios = scoped
      .filter((o) => o.canal_venta === 'DOMICILIO')
      .reduce((acc, o) => acc + Number(o.gran_total || 0), 0);
    const totalPropinas = scoped.reduce((acc, o) => acc + Number(o.propina || 0), 0);
    const totalEfectivo = scoped.reduce((acc, o) => acc + Number(o.pago_efectivo || 0), 0);
    const totalDatafono = scoped.reduce((acc, o) => acc + Number(o.pago_datafono || 0), 0);
    const totalTransferencia = scoped.reduce((acc, o) => acc + Number(o.pago_transferencia || 0), 0);
    const totalCredito = scoped.reduce((acc, o) => acc + Number(o.pago_credito || 0), 0);
    return {
      totalPunto,
      totalDomicilios,
      totalPropinas,
      totalEfectivo,
      totalDatafono,
      totalTransferencia,
      totalCredito,
      cantidadFacturas: scoped.length,
    };
  }, [resumenTurnoCaja, isOnline, lanConnected, ordenesFacturadasHoy, sesionActiva?.id, cajaNombre]);

  const handleAbrirMesa = useCallback(
    (mesa: PosMesa, forceOpenNew = false) => {
      if (mesa.orden_activa_id && mesa.orden_activa) {
        activeOrdenIdSyncRef.current = mesa.orden_activa.id;
        setOrdenActivaId(mesa.orden_activa.id);
        setActiveTab('VENTAS');
        focusCapture();
        return;
      }

      if (!forceOpenNew && mesa.estado_manual) {
        setManualStateMesaTarget(mesa);
        return;
      }

      const newUuid = generatePosUuid();
      const opt = applyOptimisticOpenTable({
        ordenes,
        mesas,
        mesaNumero: mesa.numero,
        cajaNombre,
        cajeroNombre,
        meseroNombre: cajeroNombre,
        ordenId: newUuid,
      });

      activeOrdenIdSyncRef.current = opt.orden.id;
      setOrdenes(opt.ordenes);
      setMesas(opt.mesas);
      setOrdenActivaId(opt.orden.id);
      setActiveTab('VENTAS');
      focusCapture();

      if (opt.orden.id !== newUuid) {
        return;
      }

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(newUuid);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
            orden_id: newUuid,
            canal_venta: 'SALON_MESA',
            mesa_numero: mesa.numero,
            mesero_nombre: cajeroNombre,
            items: [],
          });
          if (res.orden?.id && res.orden.id !== newUuid) {
            optimisticOrderIdMapRef.current[newUuid] = String(res.orden.id);
            if (activeOrdenIdSyncRef.current === newUuid) {
              activeOrdenIdSyncRef.current = String(res.orden.id);
              setOrdenActivaId(String(res.orden.id));
            }
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error abriendo mesa');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(newUuid);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    },
    [ordenes, mesas, cajaNombre, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify]
  );

  const handleNuevaVentaMostrador = useCallback(() => {
    if (creatingTicketLockRef.current) return;
    creatingTicketLockRef.current = true;
    const newUuid = generatePosUuid();
    const nuevaOrd = createOptimisticOrderBase({
      id: newUuid,
      cajaNombre,
      cajeroNombre,
      canalVenta: 'MOSTRADOR_LLEVAR',
    });

    activeOrdenIdSyncRef.current = newUuid;
    setOrdenes((prev) => [nuevaOrd, ...prev]);
    setOrdenActivaId(newUuid);
    setActiveTab('VENTAS');
    focusCapture();
    creatingTicketLockRef.current = false;

    inFlightPosMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(newUuid);
    orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
      try {
        const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
          orden_id: newUuid,
          canal_venta: 'MOSTRADOR_LLEVAR',
          items: [],
        });
        if (res.orden?.id && res.orden.id !== newUuid) {
          optimisticOrderIdMapRef.current[newUuid] = String(res.orden.id);
          if (activeOrdenIdSyncRef.current === newUuid) {
            activeOrdenIdSyncRef.current = String(res.orden.id);
            setOrdenActivaId(String(res.orden.id));
          }
        }
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error creando ticket');
        await fetchPosState('live');
      } finally {
        inFlightOrderIdsRef.current.delete(newUuid);
        inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
        scheduleDebouncedLiveSync();
      }
    });
  }, [cajaNombre, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify]);

  const scheduleDebouncedLiveSync = useCallback(() => {
    if (debouncedPosSyncRef.current) clearTimeout(debouncedPosSyncRef.current);
    debouncedPosSyncRef.current = setTimeout(() => {
      if (inFlightPosMutationsRef.current === 0) {
        void fetchPosState('live');
      }
    }, 350);
  }, [fetchPosState]);

  const handleProbarTicketTerminal = useCallback(async () => {
    const targetId = isComanderoMode
      ? boundCaja?.impresora_comandas_id || boundCaja?.impresora_recibos_id
      : boundCaja?.impresora_recibos_id || boundCaja?.impresora_comandas_id;
    const disp = dispositivos.find((d) => d.id === targetId);
    const printerLabel = disp?.nombre || (isComanderoMode ? 'Impresora Comandas' : 'Impresora Caja');
    await safePrintTicket(
      {
        titulo: 'PRUEBA DE IMPRESION',
        subtitulo: `Terminal: ${cajaNombre}`,
        consecutivo: `TEST-${Date.now().toString().slice(-4)}`,
        fecha: new Date().toLocaleString('es-CO'),
        caja: cajaNombre,
        cajero: cajeroNombre,
        mesero: cajeroNombre,
        canal: 'MOSTRADOR_LLEVAR',
        items: [
          {
            nombre: `Rol: ${isComanderoMode ? 'COMANDERO (COCINA)' : 'CAJA (RECIBOS)'}`,
            cantidad: 1,
            precioUnitario: 0,
            subtotal: 0,
            notas: `Impresora: ${printerLabel}`,
          },
        ],
        subtotal: 0,
        total: 0,
        footer: 'Prueba de terminal completada',
      },
      isComanderoMode ? 'COCINA' : 'CAJA'
    );
    notify('ok', `Ticket de prueba enviado a ${printerLabel}.`);
  }, [isComanderoMode, boundCaja, dispositivos, safePrintTicket, cajaNombre, cajeroNombre, notify]);

  const isForeignComanderoOrder = Boolean(
    isComanderoMode &&
      ordenActiva?.mesero_nombre &&
      activeWaiter?.nombre_cajero &&
      ordenActiva.mesero_nombre.trim().toLowerCase() !== activeWaiter.nombre_cajero.trim().toLowerCase() &&
      !activeWaiter.acceso_admin_total
  );

  const handleAgregarProducto = useCallback(
    async (
      prod: ProductoVenta,
      cantidad = 1,
      extraOpts?: {
        notas_comanda?: string | null;
        componentes_compuesto?: Array<{ grupo: string; opcion: string; precio_adicional?: number }>;
        viaMenuDiaPanel?: boolean;
      }
    ) => {
      if (isForeignComanderoOrder) {
        notify('err', `Solo consulta: esta mesa pertenece a ${ordenActiva?.mesero_nombre}. Puedes imprimir precuenta.`);
        return;
      }
      if (prod.es_compuesto && prod.grupos_compuesto && prod.grupos_compuesto.length > 0) {
        setCompoundWizardProd(prod);
        return;
      }

      const unitPrice = Number(prod.precio_total || 0);
      let targetOrdenId = activeOrdenIdSyncRef.current || ordenActiva?.id || null;
      const targetCanal = ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR';
      const targetMesaNum = ordenActiva?.mesa_numero || null;
      const tempItemId = generatePosUuid();

      setCaptureInput('');
      focusCapture();

      const optimisticItem: PosOrdenItem = {
        id: tempItemId,
        orden_id: targetOrdenId || '',
        producto_id: prod.id,
        codigo_producto: prod.codigo,
        nombre_producto: prod.nombre,
        categoria: prod.categoria,
        estacion_comanda: 'COCINA_PARRILLA',
        cantidad,
        unidad: 'Und',
        precio_unitario: unitPrice,
        subtotal: Math.round(cantidad * unitPrice),
        notas_comanda: extraOpts?.notas_comanda || null,
        componentes_compuesto: extraOpts?.componentes_compuesto,
        estado_comanda: 'PENDIENTE',
      };

      // 1. Si no hay ticket abierto, crear ticket optimista SÍNCRONO (<1ms) para absorber ráfagas de clics sin duplicar
      if (!targetOrdenId) {
        const tempOrdId = `opt-ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        targetOrdenId = tempOrdId;
        optimisticItem.orden_id = tempOrdId;
        activeOrdenIdSyncRef.current = tempOrdId;
        setOrdenActivaId(tempOrdId);
        const nowIso = new Date().toISOString();
        const optimisticOrder: PosOrden = {
          id: tempOrdId,
          consecutivo: 'Abriendo...',
          fecha: nowIso.slice(0, 10),
          caja_nombre: cajaNombre,
          cajero_nombre: cajeroNombre,
          mesero_nombre: null,
          canal_venta: targetCanal,
          mesa_numero: targetMesaNum,
          cliente_nombre: null,
          cliente_telefono: null,
          cliente_direccion: null,
          domiciliario_nombre: null,
          costo_domicilio: 0,
          estado_domicilio: null,
          subtotal_bruto: optimisticItem.subtotal,
          descuento: 0,
          propina: 0,
          gran_total: optimisticItem.subtotal,
          metodo_pago: 'EFECTIVO',
          pago_efectivo: 0,
          pago_datafono: 0,
          pago_transferencia: 0,
          estado: 'ABIERTA',
          precuenta_impresa_veces: 0,
          created_at: nowIso,
          items: [optimisticItem],
        };
        setOrdenes((prev) => [optimisticOrder, ...prev]);
      } else {
        setOrdenes((prev) =>
          prev.map((ord) => {
            if (ord.id !== targetOrdenId) return ord;
            const nextItems: PosOrdenItem[] = [...(ord.items || []), optimisticItem];
            const nextSub = nextItems
              .filter((i) => i.estado_comanda !== 'ANULADO')
              .reduce((a, b) => a + Number(b.subtotal || 0), 0);
            return {
              ...ord,
              items: nextItems,
              subtotal_bruto: nextSub,
              gran_total: Math.max(
                0,
                nextSub - Number(ord.descuento || 0) + Number(ord.propina || 0) + Number(ord.costo_domicilio || 0)
              ),
            };
          })
        );
      }

      // 2. Cola secuencial atómica resolviendo UUID real si el ticket nació optimista
      const shouldOpenPrincipioModal =
        isPorcPrincipioProduct(prod) &&
        !extraOpts?.notas_comanda &&
        !extraOpts?.viaMenuDiaPanel;
      if (shouldOpenPrincipioModal) {
        setPrincipioModalTarget({
          itemId: tempItemId,
          ordenId: targetOrdenId,
          productName: prod.nombre,
        });
      }

      const capturedOrdKey = targetOrdenId;
      inFlightPosMutationsRef.current += 1;
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          const resolvedOrdenId =
            optimisticOrderIdMapRef.current[capturedOrdKey] ||
            (capturedOrdKey.startsWith('opt-ord-') ? undefined : capturedOrdKey);

          const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
            orden_id: resolvedOrdenId,
            canal_venta: targetCanal,
            mesa_numero: targetMesaNum,
            items: [
              {
                id: tempItemId,
                producto_id: prod.id,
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
            optimisticItemIdMapRef.current[optimisticItem.id] = matchedRealItem.id;
          }
          if (realOrd?.id) {
            if (capturedOrdKey.startsWith('opt-ord-') && !optimisticOrderIdMapRef.current[capturedOrdKey]) {
              optimisticOrderIdMapRef.current[capturedOrdKey] = realOrd.id;
              if (activeOrdenIdSyncRef.current === capturedOrdKey) {
                activeOrdenIdSyncRef.current = realOrd.id;
                setOrdenActivaId(realOrd.id);
              }
              setOrdenes((prev) =>
                prev.map((ord) =>
                  ord.id === capturedOrdKey
                    ? {
                        ...ord,
                        id: realOrd.id,
                        consecutivo: realOrd.consecutivo || ord.consecutivo,
                        items: (ord.items || []).map((it) => ({ ...it, orden_id: realOrd.id })),
                      }
                    : ord
                )
              );
            } else if (!resolvedOrdenId) {
              activeOrdenIdSyncRef.current = realOrd.id;
              setOrdenActivaId(realOrd.id);
            }
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error agregando producto');
          await fetchPosState('live');
        } finally {
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    },
    [ordenActiva, cajaNombre, cajeroNombre, executePosAction, fetchPosState, scheduleDebouncedLiveSync, focusCapture, notify]
  );

  const handleConfirmCompoundProduct = useCallback(
    async (payload: {
      producto: ProductoVenta;
      cantidad: number;
      precioUnitario: number;
      notasComanda: string;
      componentes: import('./types').ComponenteCompuestoElegido[];
    }) => {
      setBusyAction(true);
      try {
        await orderMutationChainRef.current;
        const currentOrdId = activeOrdenIdSyncRef.current || ordenActiva?.id || undefined;
        const resolvedOrdId = currentOrdId
          ? optimisticOrderIdMapRef.current[currentOrdId] || (currentOrdId.startsWith('opt-ord-') ? undefined : currentOrdId)
          : undefined;
        const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
          orden_id: resolvedOrdId,
          canal_venta: ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR',
          mesa_numero: ordenActiva?.mesa_numero || null,
          items: [
            {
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
        await fetchPosState();
        if (res.orden?.id) setOrdenActivaId(res.orden.id);
        setCompoundWizardProd(null);
        setCaptureInput('');
        focusCapture();
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error agregando plato compuesto');
      } finally {
        setBusyAction(false);
      }
    },
    [ordenActiva, executePosAction, fetchPosState, focusCapture, notify]
  );

  const handleAgregarVarios = async () => {
    if (!variosNombre.trim() || variosPrecio <= 0 || variosCantidad <= 0) {
      return notify('err', 'Completa descripción, cantidad y precio.');
    }
    setBusyAction(true);
    try {
      await orderMutationChainRef.current;
      const currentOrdId = activeOrdenIdSyncRef.current || ordenActiva?.id || undefined;
      const resolvedOrdId = currentOrdId
        ? optimisticOrderIdMapRef.current[currentOrdId] || (currentOrdId.startsWith('opt-ord-') ? undefined : currentOrdId)
        : undefined;
      const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
        orden_id: resolvedOrdId,
        canal_venta: ordenActiva?.canal_venta || 'MOSTRADOR_LLEVAR',
        mesa_numero: ordenActiva?.mesa_numero || null,
        items: [
          {
            producto_id: null,
            codigo_producto: 'VAR-001',
            nombre_producto: variosNombre.trim(),
            categoria: 'Varios',
            cantidad: variosCantidad,
            unidad: 'Und',
            precio_unitario: variosPrecio,
          },
        ],
      });
      await fetchPosState();
      if (res.orden?.id) setOrdenActivaId(res.orden.id);
      setShowVariosModal(false);
      focusCapture();
      notify('ok', `"${variosNombre.trim()}" agregado.`);
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Error agregando ítem');
    } finally {
      setBusyAction(false);
    }
  };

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
  }, [itemsActivos, selectedItemId, notify]);

  const handleGuardarMayoreo = () => {
    const sel = itemsActivos.find((i) => i.id === selectedItemId);
    if (!sel || !ordenActiva) return;
    const targetOrdenId = ordenActiva.id;
    const nextNotas = mayoreoNotas.trim() || undefined;
    setOrdenes((prev) =>
      updateOptimisticItemQtyOrPrice(prev, targetOrdenId, sel.id, mayoreoCantidad, mayoreoPrecio, nextNotas)
    );
    setShowMayoreoModal(false);
    focusCapture();
    notify('ok', 'Precio y cantidad actualizados.');

    inFlightPosMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrdenId);
    orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
      try {
        await executePosAction('ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
          orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
          item_id: sel.id,
          cantidad: mayoreoCantidad,
          precio_unitario: mayoreoPrecio,
          notas_comanda: mayoreoNotas.trim() || null,
        });
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error actualizando línea');
        await fetchPosState('live');
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrdenId);
        inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
        scheduleDebouncedLiveSync();
      }
    });
  };

  const handleAnularItem = useCallback(
    (item: PosOrdenItem) => {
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

      setOrdenes((prev) => removeOptimisticPendingItem(prev, targetOrdenId, item.id));
      setSelectedItemId(nextSelected);
      if (!nextSelected) setNavZone('SEARCH');
      focusCapture();

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(targetOrdenId);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          await executePosAction('ANULAR_ITEM_ORDEN', {
            item_id: item.id,
            orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
            motivo: 'Ajuste antes de comandar',
            usuario: cajeroNombre,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error anulando producto');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(targetOrdenId);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    },
    [ordenActiva, itemsActivos, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify, scheduleDebouncedLiveSync]
  );

  const handleConfirmCancelCommanded = async ({
    motivo,
    supervisorPin,
    reenviarComanda,
  }: {
    motivo: string;
    supervisorPin: string;
    reenviarComanda: boolean;
  }) => {
    if (!ordenActiva || !cancelCommandedTarget) return;
    const targetItem = cancelCommandedTarget;
    setCancelCommandedError(null);
    setBusyAction(true);
    try {
      await executePosAction('ANULAR_ITEM_ORDEN', {
        item_id: targetItem.id,
        orden_id: ordenActiva.id,
        motivo,
        supervisor_pin: supervisorPin,
        usuario: cajeroNombre,
      });

      if (reenviarComanda) {
        await safePrintTicket(
          {
            titulo: 'CANCELACION EN COCINA',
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
                notas: `Motivo: ${motivo}`,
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
  };

  const handleCambiarCantidadItem = useCallback(
    async (item: PosOrdenItem, delta: number) => {
      if (!ordenActiva || delta === 0) return;
      const nextQty = Number(item.cantidad || 0) + delta;
      if (nextQty <= 0) {
        await handleAnularItem(item);
        return;
      }
      if (delta > 0) {
        await handleAgregarProducto(
          {
            id: item.producto_id || '',
            codigo: item.codigo_producto,
            nombre: item.nombre_producto,
            categoria: item.categoria,
            precio_total: item.precio_unitario,
            precio_neto: item.precio_unitario,
          },
          delta
        );
        return;
      }

      const targetOrdenId = ordenActiva.id;
      setOrdenes((prev) =>
        prev.map((ord) => {
          if (ord.id !== targetOrdenId) return ord;
          const nextItems = (ord.items || []).map((it) =>
            it.id === item.id
              ? { ...it, cantidad: nextQty, subtotal: Math.round(nextQty * Number(item.precio_unitario || 0)) }
              : it
          );
          const nextSub = nextItems
            .filter((i) => i.estado_comanda !== 'ANULADO')
            .reduce((a, b) => a + Number(b.subtotal || 0), 0);
          return {
            ...ord,
            items: nextItems,
            subtotal_bruto: nextSub,
            gran_total: Math.max(
              0,
              nextSub - Number(ord.descuento || 0) + Number(ord.propina || 0) + Number(ord.costo_domicilio || 0)
            ),
          };
        })
      );

      inFlightPosMutationsRef.current += 1;
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          await executePosAction('ACTUALIZAR_ITEM_PRECIO_CANTIDAD', {
            orden_id: targetOrdenId,
            item_id: item.id,
            cantidad: nextQty,
            precio_unitario: item.precio_unitario,
            notas_comanda: item.notas_comanda || null,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error actualizando cantidad');
          await fetchPosState('live');
        } finally {
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    },
    [ordenActiva, handleAnularItem, handleAgregarProducto, executePosAction, fetchPosState, scheduleDebouncedLiveSync, notify]
  );

  const handleConfirmarCancelarTicket = useCallback(async () => {
    if (!ordenActiva) return;
    const hasCommanded = (ordenActiva.items || []).some(
      (i) => i.estado_comanda !== 'PENDIENTE' && i.estado_comanda !== 'ANULADO'
    );
    const targetOrden = ordenActiva;
    const targetId = optimisticOrderIdMapRef.current[targetOrden.id] || targetOrden.id;

    if (!hasCommanded) {
      const next = cancelOptimisticUncommandedOrder(ordenes, mesas, targetOrden.id);
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      setShowCancelarTicketModal(false);
      activeOrdenIdSyncRef.current = null;
      setOrdenActivaId(null);
      setSelectedItemId(null);
      setNavZone('SEARCH');
      focusCapture();
      notify('ok', `Ticket ${getOrdenTabLabel(targetOrden)} cancelado.`);

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(targetOrden.id);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          await executePosAction('ANULAR_ORDEN_COMPLETA', {
            orden_id: targetId,
            motivo: 'Ticket cancelado en caja',
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error cancelando ticket');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(targetOrden.id);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
      return;
    }

    setBusyAction(true);
    setMandatoryWaitLabel('Validando autorización de Supervisor y anulando ticket en cocina...');
    try {
      await orderMutationChainRef.current;
      await executePosAction('ANULAR_ORDEN_COMPLETA', {
        orden_id: targetId,
        motivo: 'Ticket cancelado en caja',
      });
      setShowCancelarTicketModal(false);
      activeOrdenIdSyncRef.current = null;
      setOrdenActivaId(null);
      setSelectedItemId(null);
      setNavZone('SEARCH');
      await fetchPosState('live');
      focusCapture();
      notify('ok', `Ticket ${getOrdenTabLabel(targetOrden)} cancelado.`);
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Error cancelando ticket');
    } finally {
      setMandatoryWaitLabel(null);
      setBusyAction(false);
    }
  }, [ordenActiva, ordenes, mesas, executePosAction, fetchPosState, focusCapture, notify, scheduleDebouncedLiveSync]);

  const handleEliminarTicket = () => {
    if (!ordenActiva) return;
    setShowCancelarTicketModal(true);
  };

  const handleEnviarComanda = useCallback(
    (forceResend = false) => {
      if (!ordenActiva) return;
      const pendientes = itemsActivos.filter(
        (i) => i.estado_comanda === 'PENDIENTE' && doesOrderItemRequireComanda(i)
      );
      const allComandables = itemsActivos.filter((i) => doesOrderItemRequireComanda(i));
      if (pendientes.length === 0 && !forceResend) {
        if (itemsActivos.length === 0) {
          notify('err', 'No hay productos en este ticket para enviar a cocina.');
          return;
        }
        if (allComandables.length === 0) {
          notify('ok', 'Estos productos no requieren comanda en cocina.');
          return;
        }
        setReenviarComandaFocusBtn('CONFIRM');
        setShowReenviarComandaModal(true);
        return;
      }

      const snapshotOrden = ordenActiva;
      const targetOrdenId = snapshotOrden.id;

      if (pendientes.length > 0) {
        setOrdenes((prev) => markOptimisticOrderCommanded(prev, targetOrdenId));
        focusCapture();
        notify('ok', `Comanda enviada (${pendientes.length} ítems).`);

        enqueueThermalPrintJob(`Comanda ${snapshotOrden.consecutivo}`, () =>
          safePrintTicket(
            {
              titulo: 'COMANDA COCINA',
              consecutivo: snapshotOrden.consecutivo,
              fecha: new Date().toLocaleString('es-CO'),
              caja: cajaNombre,
              cajero: cajeroNombre,
              mesero: snapshotOrden.mesero_nombre || cajeroNombre,
              canal: snapshotOrden.canal_venta,
              mesaNumero: snapshotOrden.mesa_numero,
              clienteNombre: snapshotOrden.cliente_nombre,
              clienteTelefono: snapshotOrden.cliente_telefono,
              clienteDireccion: snapshotOrden.cliente_direccion,
              domiciliarioNombre: snapshotOrden.domiciliario_nombre,
              items: pendientes.map((x) => ({
                nombre: x.nombre_producto,
                cantidad: x.cantidad,
                precioUnitario: x.precio_unitario,
                subtotal: x.subtotal,
                notas: x.notas_comanda,
              })),
              subtotal: pendientes.reduce((a, b) => a + Number(b.subtotal || 0), 0),
              total: pendientes.reduce((a, b) => a + Number(b.subtotal || 0), 0),
            },
            'COCINA'
          )
        );

        inFlightPosMutationsRef.current += 1;
        inFlightOrderIdsRef.current.add(targetOrdenId);
        orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
          try {
            await executePosAction('ENVIAR_COMANDA', {
              orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
            });
          } catch (e: unknown) {
            notify('err', e instanceof Error ? e.message : 'Error enviando comanda');
            await fetchPosState('live');
          } finally {
            inFlightOrderIdsRef.current.delete(targetOrdenId);
            inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
            scheduleDebouncedLiveSync();
          }
        });
      } else {
        setShowReenviarComandaModal(false);
        focusCapture();
        notify('ok', `Comanda reenviada a cocina (${itemsActivos.length} ítems).`);
        enqueueThermalPrintJob(`Reenvío ${snapshotOrden.consecutivo}`, () =>
          safePrintTicket(
            {
              titulo: 'REENVÍO COMANDA COCINA',
              consecutivo: snapshotOrden.consecutivo,
              fecha: new Date().toLocaleString('es-CO'),
              caja: cajaNombre,
              cajero: cajeroNombre,
              mesero: snapshotOrden.mesero_nombre || cajeroNombre,
              canal: snapshotOrden.canal_venta,
              mesaNumero: snapshotOrden.mesa_numero,
              clienteNombre: snapshotOrden.cliente_nombre,
              clienteTelefono: snapshotOrden.cliente_telefono,
              clienteDireccion: snapshotOrden.cliente_direccion,
              domiciliarioNombre: snapshotOrden.domiciliario_nombre,
              items: itemsActivos.map((x) => ({
                nombre: x.nombre_producto,
                cantidad: x.cantidad,
                precioUnitario: x.precio_unitario,
                subtotal: x.subtotal,
                notas: x.notas_comanda,
              })),
              subtotal: itemsActivos.reduce((a, b) => a + Number(b.subtotal || 0), 0),
              total: itemsActivos.reduce((a, b) => a + Number(b.subtotal || 0), 0),
            },
            'COCINA'
          )
        );
      }
    },
    [ordenActiva, itemsActivos, cajaNombre, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify, safePrintTicket, scheduleDebouncedLiveSync]
  );

  const handleImprimirPrecuenta = useCallback(() => {
    if (!ordenActiva) return;
    const snapshotOrden = ordenActiva;
    const targetOrdenId = snapshotOrden.id;
    const next = markOptimisticOrderPrecuenta(ordenes, mesas, targetOrdenId);
    setOrdenes(next.ordenes);
    setMesas(next.mesas);
    focusCapture();
    notify('ok', 'Precuenta enviada a impresora (sin propina).');

    const devueltosComandados = (snapshotOrden.items || []).filter(
      (it) =>
        it.estado_comanda === 'ANULADO' &&
        (Boolean(it.comandado_at) || it.estado_kds === 'CANCELADO')
    );
    const precuentaItems = [
      ...itemsActivos.map((it) => ({
        nombre: it.nombre_producto,
        cantidad: it.cantidad,
        precioUnitario: it.precio_unitario,
        subtotal: it.subtotal,
        tarifaImpoconsumo: it.tarifa_impuesto ?? (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
        notas: it.notas_comanda,
        devuelto: false,
      })),
      ...devueltosComandados.map((it) => ({
        nombre: it.nombre_producto,
        cantidad: it.cantidad,
        precioUnitario: 0,
        subtotal: 0,
        notas: it.motivo_anulacion || undefined,
        devuelto: true,
      })),
    ];

    enqueueThermalPrintJob(`Precuenta ${snapshotOrden.consecutivo}`, () =>
      safePrintTicket(
        {
          titulo: 'PRECUENTA',
          subtitulo: 'Documento informativo - No es factura',
          consecutivo: snapshotOrden.consecutivo,
          fecha: new Date().toLocaleString('es-CO'),
          caja: cajaNombre,
          cajero: cajeroNombre,
          mesero: snapshotOrden.mesero_nombre || cajeroNombre,
          canal: snapshotOrden.canal_venta,
          mesaNumero: snapshotOrden.mesa_numero,
          clienteNombre: snapshotOrden.cliente_nombre,
          clienteTelefono: snapshotOrden.cliente_telefono,
          clienteDireccion: snapshotOrden.cliente_direccion,
          domiciliarioNombre: snapshotOrden.domiciliario_nombre,
          items: precuentaItems,
          subtotal: snapshotOrden.subtotal_bruto,
          propina: 0,
          costoDomicilio: snapshotOrden.costo_domicilio,
          total: snapshotOrden.subtotal_bruto + Number(snapshotOrden.costo_domicilio || 0),
        },
        'PRECUENTA'
      )
    );

    inFlightPosMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrdenId);
    orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
      try {
        await executePosAction('IMPRIMIR_PRECUENTA', {
          orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
        });
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error registrando precuenta');
        await fetchPosState('live');
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrdenId);
        inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
        scheduleDebouncedLiveSync();
      }
    });
  }, [ordenActiva, ordenes, mesas, itemsActivos, cajaNombre, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify, safePrintTicket, scheduleDebouncedLiveSync]);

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
    // Apertura en 0ms; adquiere candado distribuido en paralelo y revierte si otra caja la tomó
    setShowCobroModal(true);
    const targetOrdenId = ordenActiva.id;
    void executePosAction('BLOQUEAR_ORDEN_COBRO', { orden_id: targetOrdenId }).catch((e: unknown) => {
      setShowCobroModal(false);
      notify('err', e instanceof Error ? e.message : 'Cuenta bloqueada por otra caja.');
      void fetchPosState('live');
    });
  }, [isComanderoMode, ordenActiva, itemsActivos.length, cajaNombre, executePosAction, fetchPosState, notify]);

  const cerrarModalCobro = useCallback(() => {
    setShowCobroModal(false);
    if (ordenActiva?.id && !isComanderoMode) {
      void executePosAction('LIBERAR_ORDEN_COBRO', { orden_id: ordenActiva.id }).catch(() => {});
    }
  }, [ordenActiva?.id, isComanderoMode, executePosAction]);

  // Renovar candado anti-doble-cobro cada 30s mientras F12 está abierto
  useEffect(() => {
    if (!showCobroModal || !ordenActiva?.id || isComanderoMode) return;
    const t = setInterval(() => {
      void executePosAction('BLOQUEAR_ORDEN_COBRO', { orden_id: ordenActiva.id }).catch(() => {});
    }, 30000);
    return () => clearInterval(t);
  }, [showCobroModal, ordenActiva?.id, isComanderoMode, executePosAction]);

  const executeConfirmarCobro = async (payload: {
    metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' | 'CONSUMO_INTERNO';
    propina: number;
    descuento: number;
    pago_efectivo: number;
    pago_datafono: number;
    pago_transferencia: number;
    pago_credito: number;
    efectivo_recibido: number;
    comision_tarjeta: number;
    cliente_nombre: string;
    cliente_telefono: string;
    area_consumo: string;
    pagos_detalle: PosOrdenPago[];
    mantener_mesa_ocupada?: boolean;
    motivo_ocupacion_post_pago?: string;
  }) => {
    if (!ordenActiva) return;
    const isConsumo = payload.metodo_pago === 'CONSUMO_INTERNO';
    const totalFinal = isConsumo
      ? Number(ordenActiva.subtotal_bruto || 0)
      : Math.max(
          0,
          Number(ordenActiva.subtotal_bruto || 0) +
            Number(ordenActiva.costo_domicilio || 0) -
            payload.descuento +
            payload.propina
        );
    const cambioEntregado = isConsumo
      ? 0
      : Math.max(0, payload.efectivo_recibido - payload.pago_efectivo);

    setBusyAction(true);
    setMandatoryWaitLabel('Registrando cobro atómico y liberando mesa...');
    try {
      await executePosAction('FACTURAR_ORDEN', {
        orden_id: ordenActiva.id,
        metodo_pago: payload.metodo_pago,
        pago_efectivo: payload.pago_efectivo,
        pago_datafono: payload.pago_datafono,
        pago_transferencia: payload.pago_transferencia,
        pago_credito: payload.pago_credito,
        comision_tarjeta: payload.comision_tarjeta,
        cliente_nombre: payload.cliente_nombre || ordenActiva.cliente_nombre,
        cliente_telefono: payload.cliente_telefono || ordenActiva.cliente_telefono,
        area_consumo: payload.area_consumo,
        propina: isConsumo ? 0 : payload.propina,
        descuento: isConsumo ? 0 : payload.descuento,
        efectivo_recibido: payload.efectivo_recibido,
        pagos_detalle: payload.pagos_detalle,
        mantener_mesa_ocupada: payload.mantener_mesa_ocupada,
        motivo_ocupacion_post_pago: payload.motivo_ocupacion_post_pago,
      });

      const ticketData: ThermalTicketData = {
        titulo: isConsumo ? 'VALE DE CONSUMO INTERNO' : 'FACTURA DE VENTA POS',
        subtitulo: isConsumo ? `SIN COBRO EN CAJA (${payload.area_consumo})` : undefined,
        consecutivo: ordenActiva.consecutivo,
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
        items: itemsActivos.map((it) => ({
          nombre: it.nombre_producto,
          cantidad: it.cantidad,
          precioUnitario: it.precio_unitario,
          subtotal: it.subtotal,
          tarifaImpoconsumo: it.tarifa_impuesto ?? (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
          notas: it.notas_comanda,
        })),
        subtotal: ordenActiva.subtotal_bruto,
        descuento: isConsumo ? 0 : payload.descuento,
        propina: isConsumo ? 0 : payload.propina,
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
          consecutivo: ordenActiva.consecutivo,
          ticketData,
        };
        setLastPayment(memory);
        setTimeout(() => {
          try {
            localStorage.setItem(LAST_PAYMENT_KEY, JSON.stringify(memory));
          } catch {}
        }, 0);
      }

      // Cerrar modal y liberar mesa en memoria local al instante (<10ms)
      const closedOrderId = ordenActiva.id;
      const closedConsecutivo = ordenActiva.consecutivo;
      setShowCobroModal(false);
      setOrdenActivaId(null);
      setOrdenes((prev) =>
        prev.map((o) =>
          o.id === closedOrderId
            ? { ...o, estado: 'FACTURADA', metodo_pago: payload.metodo_pago, gran_total: totalFinal }
            : o
        )
      );
      setMesas((prev) =>
        prev.map((m) =>
          m.orden_activa_id === closedOrderId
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
                  mesero_actual: ordenActiva.mesero_nombre || m.mesero_actual || cajeroNombre,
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
        )
      );
      focusCapture();
      notify(
        'ok',
        isConsumo
          ? `Consumo interno registrado (${formatMoney(totalFinal)}) sin cobro en caja.`
          : `Factura ${closedConsecutivo} cobrada.`
      );

      // Impresión térmica y sincronización en segundo plano no bloqueante
      enqueueThermalPrintJob(`Factura ${closedConsecutivo}`, () => safePrintTicket(ticketData));
      scheduleDebouncedLiveSync();
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Error procesando orden');
    } finally {
      setMandatoryWaitLabel(null);
      setBusyAction(false);
    }
  };

  const handleConfirmarCobro = async (payload: Parameters<typeof executeConfirmarCobro>[0]) => {
    await executeConfirmarCobro(payload);
  };

  const openAsignarMesaModal = useCallback(() => {
    const firstLibre = mesas.findIndex(
      (m) => m.estado === 'LIBRE' || (ordenActiva && m.orden_activa_id === ordenActiva.id)
    );
    setFocusedAsignarMesaIdx(firstLibre >= 0 ? firstLibre : 0);
    setShowAsignarMesaModal(true);
  }, [mesas, ordenActiva]);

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
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      setShowAsignarMesaModal(false);
      focusCapture();
      notify('ok', `Ticket asignado a ${m.nombre}.`);

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(targetOrdenId);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          await executePosAction('CAMBIAR_CANAL_ORDEN', {
            orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
            canal_venta: 'SALON_MESA',
            mesa_numero: m.numero,
          });
        } catch (err: unknown) {
          notify('err', err instanceof Error ? err.message : 'Error asignando mesa');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(targetOrdenId);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    },
    [ordenActiva, ordenes, mesas, busyAction, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify, scheduleDebouncedLiveSync]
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
    setOrdenes(next.ordenes);
    setMesas(next.mesas);
    focusCapture();
    notify(
      'ok',
      eraDom
        ? 'Domicilio desasignado: el ticket pasó a Mostrador.'
        : 'Mesa desasignada: el ticket pasó a Mostrador.'
    );

    inFlightPosMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrdenId);
    orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
      try {
        await executePosAction('CAMBIAR_CANAL_ORDEN', {
          orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
          canal_venta: 'MOSTRADOR_LLEVAR',
        });
      } catch (err: unknown) {
        notify('err', err instanceof Error ? err.message : 'Error desasignando a Mostrador');
        await fetchPosState('live');
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrdenId);
        inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
        scheduleDebouncedLiveSync();
      }
    });
  }, [ordenActiva, ordenes, mesas, busyAction, cajeroNombre, executePosAction, fetchPosState, focusCapture, notify, scheduleDebouncedLiveSync]);

  const handleAsignarClienteValores = (rawNombre: string, rawTel: string) => {
    if (!ordenActiva) return;
    const targetOrdenId = ordenActiva.id;
    const nombre = rawNombre.trim();
    const tel = rawTel.trim();
    setOrdenes((prev) =>
      prev.map((o) =>
        o.id === targetOrdenId ? { ...o, cliente_nombre: nombre || null, cliente_telefono: tel || null } : o
      )
    );
    setShowAsignarClienteModal(false);
    focusCapture();
    notify('ok', `Cliente "${nombre || 'Sin asignar'}" actualizado.`);

    inFlightPosMutationsRef.current += 1;
    inFlightOrderIdsRef.current.add(targetOrdenId);
    orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
      try {
        await executePosAction('ASIGNAR_CLIENTE_ORDEN', {
          orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
          cliente_nombre: nombre,
          cliente_telefono: tel,
        });
      } catch (err: unknown) {
        notify('err', err instanceof Error ? err.message : 'Error asignando cliente');
        await fetchPosState('live');
      } finally {
        inFlightOrderIdsRef.current.delete(targetOrdenId);
        inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
        scheduleDebouncedLiveSync();
      }
    });
  };

  const handleReimprimirUltimo = async () => {
    if (!lastPayment.ticketData) {
      return notify('err', 'Aún no hay un ticket reciente en esta caja.');
    }
    await safePrintTicket(
      {
        ...lastPayment.ticketData,
        subtitulo: `COPIA DE TICKET (${lastPayment.consecutivo})`,
      },
      'CAJA',
      { allowDuplicate: true }
    );
    notify('ok', `Copia de ${lastPayment.consecutivo} enviada a impresora.`);
  };

  useEffect(() => {
    if (!showDomicilioModal) {
      setDomClienteEncontrado(null);
      return;
    }
    setTimeout(() => domTelefonoInputRef.current?.focus(), 60);
    posFetch('/api/admin-pos/clientes')
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.clientes)) {
          setClientesDomicilioCache(d.clientes);
        }
      })
      .catch(() => {});
  }, [showDomicilioModal]);

  const handleDomTelefonoChange = useCallback(
    (rawVal: string) => {
      setDomTelefono(rawVal);
      const digits = rawVal.replace(/\D/g, '');
      if (digits.length < 7) {
        setDomClienteEncontrado(null);
        return;
      }
      const localMatch = clientesDomicilioCache.find(
        (c) => (c.telefono_normalizado || (c.telefono || '').replace(/\D/g, '')) === digits
      );
      if (localMatch) {
        setDomClienteEncontrado(localMatch);
        if (localMatch.nombre) setDomNombre(localMatch.nombre);
        if (localMatch.direccion) setDomDireccion(localMatch.direccion);
        return;
      }
      posFetch(`/api/admin-pos/clientes?telefono=${encodeURIComponent(digits)}`)
        .then((r) => r.json())
        .then((d) => {
          if (d?.success && d.cliente) {
            const c = d.cliente as PosCliente;
            setDomClienteEncontrado(c);
            if (c.nombre) setDomNombre(c.nombre);
            if (c.direccion) setDomDireccion(c.direccion);
          } else {
            setDomClienteEncontrado(null);
          }
        })
        .catch(() => {});
    },
    [clientesDomicilioCache]
  );

  const handleCrearDomicilio = () => {
    if (!domNombre.trim() || !domTelefono.trim() || !domDireccion.trim()) {
      return notify('err', 'Nombre, teléfono y dirección son obligatorios.');
    }
    const cleanNombre = domNombre.trim();
    const cleanTel = domTelefono.trim();
    const cleanDir = domDireccion.trim();
    const cleanRep = domRepartidor.trim() || null;
    const cleanEnvio = domCostoEnvio;
    const isConv = Boolean(domModoConversion && ordenActiva);

    setShowDomicilioModal(false);
    setDomModoConversion(false);
    setDomNombre('');
    setDomTelefono('');
    setDomDireccion('');
    setDomRepartidor('');
    setDomDistanciaInfo('');
    focusCapture();

    if (isConv && ordenActiva) {
      const targetOrdenId = ordenActiva.id;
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
      setOrdenes(next.ordenes);
      setMesas(next.mesas);
      notify('ok', 'Ticket convertido a Domicilio conservando sus productos.');

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(targetOrdenId);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          await executePosAction('CAMBIAR_CANAL_ORDEN', {
            orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
            canal_venta: 'DOMICILIO',
            cliente_nombre: cleanNombre,
            cliente_telefono: cleanTel,
            cliente_direccion: cleanDir,
            costo_domicilio: cleanEnvio,
            domiciliario_nombre: cleanRep,
          });
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error convirtiendo a domicilio');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(targetOrdenId);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    } else {
      const newUuid = generatePosUuid();
      const domOrd = createOptimisticOrderBase({
        id: newUuid,
        cajaNombre,
        cajeroNombre,
        canalVenta: 'DOMICILIO',
        clienteNombre: cleanNombre,
        clienteTelefono: cleanTel,
        clienteDireccion: cleanDir,
        domiciliarioNombre: cleanRep,
        costoDomicilio: cleanEnvio,
      });
      activeOrdenIdSyncRef.current = newUuid;
      setOrdenes((prev) => [domOrd, ...prev]);
      setOrdenActivaId(newUuid);
      setActiveTab('VENTAS');
      notify('ok', 'Domicilio creado.');

      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(newUuid);
      orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
        try {
          const res = await executePosAction('ABRIR_O_AGREGAR_ORDEN', {
            orden_id: newUuid,
            canal_venta: 'DOMICILIO',
            cliente_nombre: cleanNombre,
            cliente_telefono: cleanTel,
            cliente_direccion: cleanDir,
            costo_domicilio: cleanEnvio,
            domiciliario_nombre: cleanRep,
            items: [],
          });
          if (res.orden?.id && res.orden.id !== newUuid) {
            optimisticOrderIdMapRef.current[newUuid] = String(res.orden.id);
            if (activeOrdenIdSyncRef.current === newUuid) {
              activeOrdenIdSyncRef.current = String(res.orden.id);
              setOrdenActivaId(String(res.orden.id));
            }
          }
        } catch (e: unknown) {
          notify('err', e instanceof Error ? e.message : 'Error creando domicilio');
          await fetchPosState('live');
        } finally {
          inFlightOrderIdsRef.current.delete(newUuid);
          inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          scheduleDebouncedLiveSync();
        }
      });
    }
  };

  const handlePesarGramera = async () => {
    try {
      const kg = await readScaleWeightOnce();
      if (kg === null) notify('err', 'Gramera no conectada o sin lectura disponible.');
      else notify('ok', `Gramera: ${Math.round(kg * 1000)} g (${kg.toFixed(3)} kg)`);
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Gramera no conectada');
    }
  };

  const handleCambiarTicketDireccion = useCallback(
    (delta: 1 | -1) => {
      if (ordenesAbiertas.length <= 1) {
        notify('ok', 'Solo hay una cuenta abierta actualmente.');
        return;
      }
      const idx = ordenesAbiertas.findIndex((o) => o.id === ordenActiva?.id);
      const baseIdx = idx < 0 ? 0 : idx;
      const nextIdx = (baseIdx + delta + ordenesAbiertas.length) % ordenesAbiertas.length;
      const next = ordenesAbiertas[nextIdx];
      setOrdenActivaId(next.id);
      setSelectedItemId(null);
      setActiveTab('VENTAS');
      setNavZone('SEARCH');
      focusCapture();
    },
    [ordenesAbiertas, ordenActiva, focusCapture, notify]
  );

  const handleCambiarSiguienteTicket = useCallback(() => {
    handleCambiarTicketDireccion(1);
  }, [handleCambiarTicketDireccion]);

  useBarcodeScanner((barcode) => {
    const match = productos.find((p) => (p.codigo || '').toLowerCase() === barcode.toLowerCase());
    if (match) {
      handleAgregarProducto(match, 1);
      notify('ok', `Escaneado: ${match.nombre}`);
    } else {
      setCaptureInput(barcode);
      notify('err', `Código ${barcode} no encontrado.`);
    }
  });

  const handlePickMenuDiaProduct = useCallback(
    (prod: ProductoVenta) => {
      if (prod.id === SIN_SOPA_VIRTUAL_ID || prod.id === SIN_PRINCIPIO_VIRTUAL_ID) {
        const tagLabel = prod.id === SIN_PRINCIPIO_VIRTUAL_ID ? 'Sin Principio' : 'SIN SOPA';
        const ultimoItem = itemsActivos[itemsActivos.length - 1];
        if (ultimoItem) {
          const prevNote = (ultimoItem.notas_comanda || '').trim();
          const nextNote = prevNote.toUpperCase().includes(tagLabel.toUpperCase())
            ? prevNote
            : prevNote
              ? `${prevNote} · ${tagLabel}`
              : tagLabel;
          setOrdenes((prev) =>
            prev.map((o) =>
              o.id === ordenActiva?.id
                ? {
                    ...o,
                    items: (o.items || []).map((it) =>
                      it.id === ultimoItem.id ? { ...it, notas_comanda: nextNote } : it
                    ),
                  }
                : o
            )
          );
          const targetItemId = ultimoItem.id;
          inFlightPosMutationsRef.current += 1;
          orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
            try {
              const realItemId = optimisticItemIdMapRef.current[targetItemId] || targetItemId;
              await executePosAction('ACTUALIZAR_NOTA_ITEM', {
                item_id: realItemId,
                notas_comanda: nextNote,
              });
            } catch {
              // ignore transient error
            } finally {
              inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
              scheduleDebouncedLiveSync();
            }
          });
        }
        setCaptureInput('');
        setFocusedProductIndex(0);
        if (prod.id === SIN_PRINCIPIO_VIRTUAL_ID) {
          setMenuDiaPrincipioUnfolded(false);
          setMenuDiaCompleted((prev) => ({ ...prev, PRINCIPIO: 'Sin Principio' }));
          setMenuDiaStep('SOPA');
          return;
        }
        setMenuDiaBanner('Menú del Día armado (SIN SOPA · $0). Listo para otro menú.');
        if (menuDiaBannerTimerRef.current) clearTimeout(menuDiaBannerTimerRef.current);
        menuDiaBannerTimerRef.current = setTimeout(() => setMenuDiaBanner(null), 3200);
        setMenuDiaStep('PROTEINA');
        setMenuDiaCompleted({});
        return;
      }
      void handleAgregarProducto(prod, 1, {
        componentes_compuesto: [{ grupo: 'ORIGEN', opcion: 'MENU_DIA' }],
        viaMenuDiaPanel: true,
      });
      setCaptureInput('');
      setMenuDiaCompleted((prev) => ({ ...prev, [menuDiaStep]: prod.nombre }));
      if (menuDiaStep === 'PROTEINA') {
        setFocusedProductIndex(0);
        setMenuDiaPrincipioUnfolded(false);
        setMenuDiaStep('PRINCIPIO');
      } else if (menuDiaStep === 'PRINCIPIO') {
        // Al seleccionar Porc principio ($7.500), desplegar y enfocar la primera opción amarilla
        setMenuDiaPrincipioUnfolded(true);
        setFocusedProductIndex(0);
      } else {
        setFocusedProductIndex(0);
        setMenuDiaPrincipioUnfolded(false);
        setMenuDiaBanner(`Menú del Día armado (+ ${prod.nombre}). Listo para otro menú.`);
        if (menuDiaBannerTimerRef.current) clearTimeout(menuDiaBannerTimerRef.current);
        menuDiaBannerTimerRef.current = setTimeout(() => setMenuDiaBanner(null), 3200);
        setMenuDiaStep('PROTEINA');
        setMenuDiaCompleted({});
      }
    },
    [handleAgregarProducto, menuDiaStep, itemsActivos, ordenActiva?.id, executePosAction]
  );

  const handlePickPrincipioTag = useCallback(
    (tag: string) => {
      if (tag === 'Sin Principio') {
        handlePickMenuDiaProduct(SIN_PRINCIPIO_VIRTUAL_PRODUCT);
        return;
      }
      const ultimoItem =
        [...itemsActivos]
          .reverse()
          .find((it) => it.estado_comanda === 'PENDIENTE' && it.nombre_producto.toLowerCase().includes('principio')) ||
        itemsActivos[itemsActivos.length - 1];
      if (ultimoItem) {
        const prevNote = (ultimoItem.notas_comanda || '').trim();
        const nextNote = prevNote ? `${prevNote} · Principio: ${tag}` : `Principio: ${tag}`;
        setOrdenes((prev) =>
          prev.map((o) =>
            o.id === ordenActiva?.id
              ? {
                  ...o,
                  items: (o.items || []).map((it) =>
                    it.id === ultimoItem.id ? { ...it, notas_comanda: nextNote } : it
                  ),
                }
              : o
          )
        );
        const targetItemId = ultimoItem.id;
        inFlightPosMutationsRef.current += 1;
        orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
          try {
            const realItemId = optimisticItemIdMapRef.current[targetItemId] || targetItemId;
            await executePosAction('ACTUALIZAR_NOTA_ITEM', {
              item_id: realItemId,
              notas_comanda: nextNote,
            });
          } catch {
            // ignore transient error
          } finally {
            inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
            scheduleDebouncedLiveSync();
          }
        });
      }
      setCaptureInput('');
      setFocusedProductIndex(0);
      setMenuDiaPrincipioUnfolded(false);
      setMenuDiaCompleted((prev) => ({ ...prev, PRINCIPIO: tag }));
      setMenuDiaStep('SOPA');
    },
    [handlePickMenuDiaProduct, itemsActivos, ordenActiva?.id, executePosAction, scheduleDebouncedLiveSync]
  );
  const handleResetMenuDia = useCallback(() => {
    setMenuDiaStep('PROTEINA');
    setMenuDiaPrincipioUnfolded(false);
    setMenuDiaCompleted({});
    setMenuDiaBanner(null);
    setCaptureInput('');
    setFocusedProductIndex(0);
  }, []);

  useEffect(() => {
    const activeLen = catFiltro === 'MENÚ DEL DÍA' ? menuDiaFlatItems.length : productosFiltrados.length;
    setFocusedProductIndex((prev) => {
      if (activeLen === 0) return 0;
      return Math.min(prev, activeLen - 1);
    });
  }, [catFiltro, menuDiaFlatItems.length, productosFiltrados.length]);

  useEffect(() => {
    if (itemsActivos.length === 0 && navZone === 'TICKET') {
      setNavZone('SEARCH');
    }
  }, [itemsActivos.length, navZone]);

  useEffect(() => {
    setFocusedMesaIndex((prev) => {
      if (mesasFiltradas.length === 0) return 0;
      return Math.min(prev, mesasFiltradas.length - 1);
    });
  }, [mesasFiltradas.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isComanderoMode ? !activeWaiter : !sesionActiva) return;
      const target = e.target as HTMLElement | null;
      const isTextArea = target?.tagName === 'TEXTAREA';
      const isOtherInput = target?.tagName === 'INPUT' && target !== captureInputRef.current;
      const isAnyModalOpen =
        showCobroModal ||
        showAsignarClienteModal ||
        showVariosModal ||
        showMayoreoModal ||
        showArtComunModal ||
        showDomicilioModal ||
        showVentasDiaModal ||
        showCreditosModal ||
        showSettingsModal ||
        showManualDrawerModal ||
        showExitModal ||
        showCancelarTicketModal ||
        showAsignarMeseroModal ||
        showAsignarMesaModal ||
        showReenviarComandaModal ||
        Boolean(principioModalTarget) ||
        notaItemTarget !== null ||
        cashFlowModal !== null;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (showCobroModal) {
          cerrarModalCobro();
        }
        setShowAsignarClienteModal(false);
        setShowTableActionsMenu(false);
        setShowManualDrawerModal(false);
        setShowVariosModal(false);
        setShowMayoreoModal(false);
        setShowArtComunModal(false);
        setShowDomicilioModal(false);
        setDomModoConversion(false);
        setShowVentasDiaModal(false);
        setShowCreditosModal(false);
        setShowSettingsModal(false);
        setShowExitModal(false);
        setShowCancelarTicketModal(false);
        setShowAsignarMeseroModal(false);
        setShowAsignarMesaModal(false);
        setShowMoreToolsMenu(false);
        setShowReenviarComandaModal(false);
        setPrincipioModalTarget(null);
        setNotaItemTarget(null);
        setCashFlowModal(null);
        setNavZone('SEARCH');
        focusCapture();
        return;
      }

      // Navegación 2D por teclado dentro del modal Asignar Mesa (Alt+S)
      if (showAsignarMesaModal && ordenActiva) {
        if (mesas.length === 0) return;
        const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 4 : 3;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = Math.min(mesas.length - 1, focusedAsignarMesaIdx + 1);
          setFocusedAsignarMesaIdx(next);
          asignarMesaBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = Math.max(0, focusedAsignarMesaIdx - 1);
          setFocusedAsignarMesaIdx(prev);
          asignarMesaBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = Math.min(mesas.length - 1, focusedAsignarMesaIdx + cols);
          setFocusedAsignarMesaIdx(next);
          asignarMesaBtnRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = Math.max(0, focusedAsignarMesaIdx - cols);
          setFocusedAsignarMesaIdx(prev);
          asignarMesaBtnRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const m = mesas[focusedAsignarMesaIdx];
          if (m) void handleAsignarMesaSeleccionada(m);
          return;
        }
        return;
      }

      // Navegación por teclado dentro del modal Reenviar Comanda
      if (showReenviarComandaModal) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Tab') {
          e.preventDefault();
          setReenviarComandaFocusBtn((p) => (p === 'CONFIRM' ? 'CANCEL' : 'CONFIRM'));
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (reenviarComandaFocusBtn === 'CONFIRM') {
            void handleEnviarComanda(true);
          } else {
            setShowReenviarComandaModal(false);
            focusCapture();
          }
          return;
        }
        return;
      }

      // Navegación por teclado dentro del modal Asignar Personal / Mesero (Alt+M)
      if (showAsignarMeseroModal && meserosServicio.length > 0) {
        const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setFocusedMeseroIdx((i) => Math.min(meserosServicio.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setFocusedMeseroIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setFocusedMeseroIdx((i) => Math.min(meserosServicio.length - 1, i + cols));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setFocusedMeseroIdx((i) => Math.max(0, i - cols));
          return;
        }
        if (e.key === 'Enter' && ordenActiva) {
          const op = meserosServicio[focusedMeseroIdx];
          if (op) {
            e.preventDefault();
            const targetOrdenId = ordenActiva.id;
            const targetMesaNum = ordenActiva.mesa_numero;
            setShowAsignarMeseroModal(false);
            setOrdenes((prev) =>
              prev.map((o) => (o.id === targetOrdenId ? { ...o, mesero_nombre: op.nombre_cajero } : o))
            );
            if (targetMesaNum) {
              setMesas((prev) =>
                prev.map((m) => (m.numero === targetMesaNum ? { ...m, mesero_actual: op.nombre_cajero } : m))
              );
            }
            focusCapture();
            notify('ok', `Mesero asignado: ${op.nombre_cajero}`);
            void executePosAction('ASIGNAR_MESERO_ORDEN', {
              orden_id: targetOrdenId,
              mesero_nombre: op.nombre_cajero,
            }).catch((err: unknown) => {
              notify('err', err instanceof Error ? err.message : 'Error asignando mesero');
              void fetchPosState('live');
            });
          }
          return;
        }
        return;
      }

      // Aislar estrictamente el teclado cuando cualquier modal esté abierto (nada debajo se mueve)
      if (
        showCobroModal ||
        showAsignarClienteModal ||
        Boolean(cashFlowModal) ||
        showTableTransferModal ||
        Boolean(compoundWizardProd) ||
        Boolean(domiciliarioTargetOrden) ||
        Boolean(supervisorPrompt) ||
        Boolean(cancelCommandedTarget) ||
        showCreditosModal ||
        showSettingsModal ||
        showManualDrawerModal ||
        Boolean(notaItemTarget) ||
        Boolean(principioModalTarget) ||
        showCancelarTicketModal ||
        showExitModal ||
        (typeof document !== 'undefined' && Boolean(document.querySelector('[data-pos-modal="true"]')))
      ) {
        return;
      }

      if (hasActiveModalNavLayer()) return;

      // Atajo rápido global en Comandero: F4, Alt+L o Ctrl+L -> Cerrar sesión de mesero y pasar a pantalla de descanso
      if (
        isComanderoMode &&
        ((e.key === 'F4' && !e.shiftKey) ||
          (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'l') ||
          (e.ctrlKey && e.key.toLowerCase() === 'l'))
      ) {
        e.preventDefault();
        setShowMoreToolsMenu(false);
        setShowTableActionsMenu(false);
        setActiveWaiter(null);
        setStandbyMode(true);
        return;
      }

      if (e.key === 'F1') { e.preventDefault(); setActiveTab('VENTAS'); setNavZone('SEARCH'); focusCapture(); return; }
      if (e.key === 'F2' && e.shiftKey && posConfig.habilitaDomicilios) {
        e.preventDefault();
        setActiveTab('DOMICILIOS');
        setDomNavMode('NEW_BTN');
        setFocusedDomIdx(0);
        return;
      }
      if (e.key === 'F2' && !e.shiftKey && posConfig.habilitaMesas) {
        e.preventDefault();
        setActiveTab('MESAS');
        setMesasNavZone('NONE');
        setFocusedMesaIndex(0);
        return;
      }
      if (e.key === 'F3' && e.shiftKey && posConfig.habilitaComandasCocina) {
        e.preventDefault();
        setActiveTab('COCINA');
        return;
      }
      if (e.key === 'F3') { e.preventDefault(); if (!isComanderoMode) setActiveTab('PRODUCTOS'); return; }
      if (e.key === 'F4' && e.shiftKey) {
        e.preventDefault();
        if (!isComanderoMode) setActiveTab('CORTE');
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (!isComanderoMode) setActiveTab('CORTE');
        return;
      }
      if (e.key === 'F4' && !e.shiftKey) { e.preventDefault(); if (!isComanderoMode) setActiveTab('INVENTARIO'); return; }
      if (e.key === 'F5') { e.preventDefault(); if (!isComanderoMode) setActiveTab('VENTAS_DIA'); return; }
      if (e.key === 'F6') {
        e.preventDefault();
        if (posConfig.habilitaComandasCocina && ordenActiva && itemsActivos.length > 0) {
          void handleEnviarComanda(false);
        } else {
          handleNuevaVentaMostrador();
        }
        return;
      }
      if (e.key === 'F7') { e.preventDefault(); if (!isComanderoMode) setCashFlowModal('ENTRADA'); return; }
      if (e.key === 'F8') { e.preventDefault(); if (!isComanderoMode) setCashFlowModal('SALIDA'); return; }
      if (e.key === 'F9') { e.preventDefault(); if (!isComanderoMode) setActiveTab('CRM_PEDIDOS'); return; }
      if (e.key === 'F10') {
        e.preventDefault();
        if (!isComanderoMode) {
          if (activeTab === 'CORTE') {
            void openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
            notify('ok', 'Cajón monedero abierto para conteo.');
          } else {
            setShowManualDrawerModal(true);
          }
        }
        return;
      }
      if (e.key === 'F12') { e.preventDefault(); if (!isComanderoMode) void abrirModalCobro(); return; }

      // Shift + Enter: Nuevo Ticket rápido en Ventas
      if (!isAnyModalOpen && activeTab === 'VENTAS' && e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        handleNuevaVentaMostrador();
        return;
      }

      // Alt + A: Abrir/cerrar dropdown de Acciones de Mesa
      if (!isAnyModalOpen && activeTab === 'VENTAS' && ordenActiva && e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setShowTableActionsMenu((v) => !v);
        return;
      }

      // Atajo rápido: Alt+P o Shift+F6 (Imprimir Precuenta)
      if (
        !isAnyModalOpen &&
        ordenActiva &&
        itemsActivos.length > 0 &&
        ((e.altKey && e.key.toLowerCase() === 'p') || (e.shiftKey && e.key === 'F6'))
      ) {
        e.preventDefault();
        void handleImprimirPrecuenta();
        return;
      }

      // Atajo fácil para Asignar Cliente / Personal: Alt+C o Ctrl+B
      if (
        !isAnyModalOpen &&
        ordenActiva &&
        ((e.altKey && e.key.toLowerCase() === 'c') || (e.ctrlKey && e.key.toLowerCase() === 'b'))
      ) {
        e.preventDefault();
        setAsignarNombre(ordenActiva.cliente_nombre || '');
        setAsignarTel(ordenActiva.cliente_telefono || '');
        setShowAsignarClienteModal(true);
        return;
      }

      // Atajo fácil para Asignar Personal / Mesero: Alt+M
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const curIdx = operarios.findIndex((o) => o.nombre_cajero === ordenActiva.mesero_nombre);
        setFocusedMeseroIdx(curIdx >= 0 ? curIdx : 0);
        setShowAsignarMeseroModal(true);
        return;
      }

      // Atajo rápido: Alt+S (Asignar Mesa) / Alt+D (Pasar a Domicilio)
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 's' && posConfig.habilitaMesas) {
        e.preventDefault();
        openAsignarMesaModal();
        return;
      }
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 'd' && posConfig.habilitaDomicilios) {
        e.preventDefault();
        setDomNombre(ordenActiva.cliente_nombre || '');
        setDomTelefono(ordenActiva.cliente_telefono || '');
        setDomDireccion(ordenActiva.cliente_direccion || '');
        setDomModoConversion(true);
        setShowDomicilioModal(true);
        return;
      }

      // Alt+Q: Desasignar Mesa o Domicilio -> vuelve por defecto a Mostrador
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        void handleDesasignarAMostrador();
        return;
      }

      // Alt+V: Mover de Mesa un ticket
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 'v' && posConfig.habilitaMesas) {
        e.preventDefault();
        setTableTransferInitialTab('MOVER');
        setShowTableTransferModal(true);
        return;
      }

      // Alt+U: Unir con Mesa contigua
      if (!isAnyModalOpen && ordenActiva && e.altKey && e.key.toLowerCase() === 'u' && posConfig.habilitaMesas) {
        e.preventDefault();
        setTableTransferInitialTab('UNIR');
        setShowTableTransferModal(true);
        return;
      }

      // Navegación por teclado en Despacho de Domicilios (Shift+F2)
      if (activeTab === 'DOMICILIOS' && posConfig.habilitaDomicilios && !isAnyModalOpen && !isTextArea && !isOtherInput) {
        const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const domCols = w >= 1024 ? 3 : w >= 768 ? 2 : 1;
        if (domNavMode === 'NEW_BTN') {
          if (e.key === 'Enter') {
            e.preventDefault();
            setShowDomicilioModal(true);
            return;
          }
          if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && ordenesDomicilio.length > 0) {
            e.preventDefault();
            setDomNavMode('CARDS');
            setFocusedDomIdx(0);
            domCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
            return;
          }
        } else if (domNavMode === 'CARDS') {
          if (e.key === 'ArrowRight' && ordenesDomicilio.length > 0) {
            e.preventDefault();
            const next = Math.min(ordenesDomicilio.length - 1, focusedDomIdx + 1);
            setFocusedDomIdx(next);
            domCardRefs.current[next]?.scrollIntoView({ block: 'nearest' });
            return;
          }
          if (e.key === 'ArrowLeft' && ordenesDomicilio.length > 0) {
            e.preventDefault();
            const prev = Math.max(0, focusedDomIdx - 1);
            setFocusedDomIdx(prev);
            domCardRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
            return;
          }
          if (e.key === 'ArrowDown' && ordenesDomicilio.length > 0) {
            e.preventDefault();
            const next = Math.min(ordenesDomicilio.length - 1, focusedDomIdx + domCols);
            setFocusedDomIdx(next);
            domCardRefs.current[next]?.scrollIntoView({ block: 'nearest' });
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (focusedDomIdx - domCols < 0) {
              setDomNavMode('NEW_BTN');
            } else {
              const prev = focusedDomIdx - domCols;
              setFocusedDomIdx(prev);
              domCardRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
            }
            return;
          }
          if (e.key === 'Enter') {
            const dom = ordenesDomicilio[focusedDomIdx];
            if (dom) {
              e.preventDefault();
              activeOrdenIdSyncRef.current = dom.id;
              setOrdenActivaId(dom.id);
              setActiveTab('VENTAS');
              focusCapture();
            }
            return;
          }
        }
      }

      // Navegación por teclado exclusiva en módulo F2: MESAS
      if (activeTab === 'MESAS' && posConfig.habilitaMesas && !isAnyModalOpen && !isTextArea && !isOtherInput) {
        const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const mesaCols = w >= 1280 ? 6 : w >= 768 ? 5 : w >= 640 ? 4 : 2;
        const zonaIdx = Math.max(0, zonasDisponibles.indexOf(zonaFiltro));

        if (e.key === 'Tab') {
          e.preventDefault();
          if (mesasNavZone !== 'MOSTRADOR') {
            setMesasNavZone('MOSTRADOR');
            ventaMostradorBtnRef.current?.focus();
          } else {
            setMesasNavZone('NONE');
            ventaMostradorBtnRef.current?.blur();
          }
          return;
        }
        if (e.key === 'Enter' && mesasNavZone === 'MOSTRADOR') {
          e.preventDefault();
          handleNuevaVentaMostrador();
          return;
        }
        if (e.key === 'Enter' && mesasNavZone === 'TABLES') {
          const m = mesasFiltradas[focusedMesaIndex];
          if (m) {
            e.preventDefault();
            void handleAbrirMesa(m);
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (mesasNavZone === 'NONE' || mesasNavZone === 'MOSTRADOR') {
            ventaMostradorBtnRef.current?.blur();
            setMesasNavZone('ZONES');
            zonaBtnRefs.current[zonaIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          } else if (mesasNavZone === 'ZONES' && mesasFiltradas.length > 0) {
            setMesasNavZone('TABLES');
            setFocusedMesaIndex(0);
            mesaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
          } else if (mesasNavZone === 'TABLES' && mesasFiltradas.length > 0) {
            const nextIdx = Math.min(mesasFiltradas.length - 1, focusedMesaIndex + mesaCols);
            setFocusedMesaIndex(nextIdx);
            mesaCardRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (mesasNavZone === 'TABLES') {
            if (focusedMesaIndex < mesaCols) {
              setMesasNavZone('ZONES');
              zonaBtnRefs.current[zonaIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            } else {
              const prevIdx = focusedMesaIndex - mesaCols;
              setFocusedMesaIndex(prevIdx);
              mesaCardRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
            }
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          if (mesasNavZone === 'ZONES' && zonasDisponibles.length > 0) {
            e.preventDefault();
            const nextZ = Math.min(zonasDisponibles.length - 1, zonaIdx + 1);
            setZonaFiltro(zonasDisponibles[nextZ]);
            setFocusedMesaIndex(0);
            zonaBtnRefs.current[nextZ]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            return;
          }
          if (mesasNavZone === 'TABLES' && mesasFiltradas.length > 0) {
            e.preventDefault();
            const nextIdx = Math.min(mesasFiltradas.length - 1, focusedMesaIndex + 1);
            setFocusedMesaIndex(nextIdx);
            mesaCardRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        if (e.key === 'ArrowLeft') {
          if (mesasNavZone === 'ZONES' && zonasDisponibles.length > 0) {
            e.preventDefault();
            const prevZ = Math.max(0, zonaIdx - 1);
            setZonaFiltro(zonasDisponibles[prevZ]);
            setFocusedMesaIndex(0);
            zonaBtnRefs.current[prevZ]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            return;
          }
          if (mesasNavZone === 'TABLES' && mesasFiltradas.length > 0) {
            e.preventDefault();
            const prevIdx = Math.max(0, focusedMesaIndex - 1);
            setFocusedMesaIndex(prevIdx);
            mesaCardRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        return;
      }

      if (isAnyModalOpen || isTextArea || isOtherInput || activeTab !== 'VENTAS') return;

      // TAB una sola vez en F1 Ventas posiciona en "+ Nuevo Ticket" (Enter crea nuevo ticket)
      if (e.key === 'Tab') {
        e.preventDefault();
        if (document.activeElement !== nuevoTicketBtnRef.current) {
          nuevoTicketBtnRef.current?.focus();
        } else {
          setNavZone('SEARCH');
          focusCapture();
        }
        return;
      }

      const isTypingInCapture = target === captureInputRef.current;
      const inputEl = captureInputRef.current;
      const caretAtStart = !isTypingInCapture || ((inputEl?.selectionStart ?? 0) === 0 && (inputEl?.selectionEnd ?? 0) === 0);
      const caretAtEnd = !isTypingInCapture || ((inputEl?.selectionEnd ?? captureInput.length) >= captureInput.length);
      const gridCols = typeof window !== 'undefined' && window.innerWidth >= 1280 ? 3 : 2;
      const catIdx = Math.max(0, categoriasProductos.indexOf(catFiltro));
      const isMenuDia = catFiltro === 'MENÚ DEL DÍA';
      const activeGridItems = isMenuDia ? menuDiaFlatItems : productosFiltrados;
      const activeGridRefs = isMenuDia ? menuDiaCardRefs : productCardRefs;

      // Esc en buscador inteligente (cuando panel derecho está oculto) limpia sugerencias
      if (e.key === 'Escape' && !touchMode && captureInput.trim()) {
        e.preventDefault();
        setCaptureInput('');
        setSmartSearchIdx(0);
        return;
      }

      // Esc en MENÚ DEL DÍA limpia filtro y regresa a la categoría TODAS
      if (e.key === 'Escape' && isMenuDia) {
        e.preventDefault();
        captureInputRef.current?.blur();
        setCaptureInput('');
        setCatFiltro('TODAS');
        setFocusedProductIndex(0);
        setNavZone('CATEGORIES');
        categoryBtnRefs.current[0]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        return;
      }

      // Auto-escritura global: cualquier carácter imprimible fuera del input escribe directo en Código/Producto
      if (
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
        setNavZone('SEARCH');
        setFocusedProductIndex(0);
        setCaptureInput((prev) => prev + e.key);
        captureInputRef.current?.focus();
        return;
      }

      if (!isTypingInCapture && e.key === 'Backspace') {
        e.preventDefault();
        setNavZone('SEARCH');
        setFocusedProductIndex(0);
        setCaptureInput((prev) => prev.slice(0, -1));
        captureInputRef.current?.focus();
        return;
      }

      // Shift + Flecha Derecha / Izquierda: moverse entre tickets abiertos
      if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleCambiarTicketDireccion(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }

      // Shift + Supr (Delete): cancelar ticket abierto con confirmación
      if (e.shiftKey && e.key === 'Delete') {
        if (ordenActiva) {
          e.preventDefault();
          setShowCancelarTicketModal(true);
        }
        return;
      }

      // Controles de cantidad y eliminación sobre el ítem seleccionado del ticket
      if (e.key === 'Delete' && (!isTypingInCapture || captureInput === '')) {
        const selected = itemsActivos.find((i) => i.id === selectedItemId);
        if (selected) { e.preventDefault(); void handleAnularItem(selected); }
        return;
      }

      if ((e.key === '+' || e.key === 'Add') && (navZone === 'TICKET' || !isTypingInCapture || captureInput === '')) {
        const selected = itemsActivos.find((i) => i.id === selectedItemId);
        if (selected) { e.preventDefault(); void handleCambiarCantidadItem(selected, 1); return; }
      }

      if ((e.key === '-' || e.key === 'Subtract') && (navZone === 'TICKET' || !isTypingInCapture || captureInput === '')) {
        const selected = itemsActivos.find((i) => i.id === selectedItemId);
        if (selected) { e.preventDefault(); void handleCambiarCantidadItem(selected, -1); return; }
      }

      // Enter en pasos de MENÚ DEL DÍA baja directo a las sugerencias del paso actual
      if (e.key === 'Enter' && navZone === 'MENU_STEPS' && isMenuDia) {
        if (menuDiaFlatItems.length > 0) {
          e.preventDefault();
          setFocusedProductIndex(0);
          setNavZone('PRODUCTS');
          menuDiaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      // Enter en grilla derecha de productos agrega el producto enfocado
      if (e.key === 'Enter' && navZone === 'PRODUCTS') {
        const prod = activeGridItems[focusedProductIndex];
        if (prod) {
          e.preventDefault();
          if (isMenuDia) {
            if (prod.id.startsWith(PRINCIPIO_TAG_PREFIX)) {
              handlePickPrincipioTag(prod.nombre);
            } else {
              handlePickMenuDiaProduct(prod);
            }
          } else {
            void handleAgregarProducto(prod, 1);
          }
        }
        return;
      }

      // Enter en listado izquierdo (ticket) abre el modal "Ingresa solicitudes para cocina"
      if (e.key === 'Enter' && navZone === 'TICKET') {
        const selected = itemsActivos.find((i) => i.id === selectedItemId);
        if (selected) {
          e.preventDefault();
          setNotaItemTarget(selected);
          setNotaItemText(selected.notas_comanda || '');
        }
        return;
      }

      // Flecha Derecha: entra a categorías / avanza categorías / avanza pasos Menú del Día / avanza en grilla / vuelve de ticket a categorías
      if (e.key === 'ArrowRight') {
        if (navZone === 'SEARCH' && caretAtEnd && touchMode && categoriasProductos.length > 0) {
          e.preventDefault();
          captureInputRef.current?.blur();
          setNavZone('CATEGORIES');
          categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          return;
        }
        if (navZone === 'CATEGORIES' && categoriasProductos.length > 0) {
          e.preventDefault();
          const nextCatIdx = Math.min(categoriasProductos.length - 1, catIdx + 1);
          setCatFiltro(categoriasProductos[nextCatIdx]);
          setFocusedProductIndex(0);
          categoryBtnRefs.current[nextCatIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          return;
        }
        if (navZone === 'MENU_STEPS' && isMenuDia) {
          e.preventDefault();
          const stepIdx = MENU_DEL_DIA_STEPS.findIndex((s) => s.id === menuDiaStep);
          const nextStepIdx = Math.min(MENU_DEL_DIA_STEPS.length - 1, Math.max(0, stepIdx) + 1);
          setMenuDiaStep(MENU_DEL_DIA_STEPS[nextStepIdx].id);
          setFocusedProductIndex(0);
          return;
        }
        if (navZone === 'PRODUCTS' && activeGridItems.length > 0) {
          e.preventDefault();
          const nextIdx = Math.min(activeGridItems.length - 1, focusedProductIndex + 1);
          setFocusedProductIndex(nextIdx);
          activeGridRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (navZone === 'TICKET' && touchMode && categoriasProductos.length > 0) {
          e.preventDefault();
          setNavZone('CATEGORIES');
          categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          return;
        }
      }

      // Flecha Izquierda: retrocede categorías, pasos de Menú del Día o salta al listado de productos del ticket
      if (e.key === 'ArrowLeft') {
        if (navZone === 'SEARCH' && caretAtStart && itemsActivos.length > 0) {
          e.preventDefault();
          captureInputRef.current?.blur();
          const targetId = itemsActivos.some((i) => i.id === selectedItemId) ? selectedItemId! : itemsActivos[0].id;
          setSelectedItemId(targetId);
          setNavZone('TICKET');
          ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (navZone === 'CATEGORIES') {
          e.preventDefault();
          if (catIdx > 0) {
            const prevCatIdx = catIdx - 1;
            setCatFiltro(categoriasProductos[prevCatIdx]);
            setFocusedProductIndex(0);
            categoryBtnRefs.current[prevCatIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          } else if (itemsActivos.length > 0) {
            const targetId = itemsActivos.some((i) => i.id === selectedItemId) ? selectedItemId! : itemsActivos[0].id;
            setSelectedItemId(targetId);
            setNavZone('TICKET');
            ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (navZone === 'MENU_STEPS' && isMenuDia) {
          e.preventDefault();
          const stepIdx = MENU_DEL_DIA_STEPS.findIndex((s) => s.id === menuDiaStep);
          if (stepIdx > 0) {
            setMenuDiaStep(MENU_DEL_DIA_STEPS[stepIdx - 1].id);
            setFocusedProductIndex(0);
          } else if (itemsActivos.length > 0) {
            const targetId = itemsActivos.some((i) => i.id === selectedItemId) ? selectedItemId! : itemsActivos[0].id;
            setSelectedItemId(targetId);
            setNavZone('TICKET');
            ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (navZone === 'PRODUCTS') {
          e.preventDefault();
          if (focusedProductIndex % gridCols === 0 && itemsActivos.length > 0) {
            const targetId = itemsActivos.some((i) => i.id === selectedItemId) ? selectedItemId! : itemsActivos[0].id;
            setSelectedItemId(targetId);
            setNavZone('TICKET');
            ticketRowRefs.current[targetId]?.scrollIntoView({ block: 'nearest' });
          } else if (focusedProductIndex > 0) {
            const prevIdx = focusedProductIndex - 1;
            setFocusedProductIndex(prevIdx);
            activeGridRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
      }

      // Flecha Abajo: en modo buscador inteligente recorre sugerencias; con panel derecho activo entra al catálogo
      if (e.key === 'ArrowDown') {
        if (!touchMode && navZone === 'SEARCH') {
          if (smartSuggestions.length > 0) {
            e.preventDefault();
            setSmartSearchIdx((prev) => Math.min(smartSuggestions.length - 1, prev + 1));
            return;
          }
          if (itemsActivos.length > 0) {
            e.preventDefault();
            captureInputRef.current?.blur();
            const firstId = itemsActivos[0].id;
            setSelectedItemId(firstId);
            setNavZone('TICKET');
            ticketRowRefs.current[firstId]?.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        if ((navZone === 'SEARCH' || navZone === 'CATEGORIES') && touchMode) {
          if (isMenuDia) {
            e.preventDefault();
            captureInputRef.current?.blur();
            if (captureInput.trim() && menuDiaFlatItems.length > 0) {
              setFocusedProductIndex(0);
              setNavZone('PRODUCTS');
              menuDiaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
            } else {
              setNavZone('MENU_STEPS');
            }
            return;
          }
          if (productosFiltrados.length > 0) {
            e.preventDefault();
            captureInputRef.current?.blur();
            setFocusedProductIndex(0);
            setNavZone('PRODUCTS');
            productCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        if (navZone === 'MENU_STEPS' && isMenuDia && menuDiaFlatItems.length > 0) {
          e.preventDefault();
          setFocusedProductIndex(0);
          setNavZone('PRODUCTS');
          menuDiaCardRefs.current[0]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (navZone === 'PRODUCTS' && activeGridItems.length > 0) {
          e.preventDefault();
          const nextIdx = Math.min(activeGridItems.length - 1, focusedProductIndex + gridCols);
          setFocusedProductIndex(nextIdx);
          activeGridRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (navZone === 'TICKET' && itemsActivos.length > 0) {
          e.preventDefault();
          const idx = itemsActivos.findIndex((i) => i.id === selectedItemId);
          const nextItem = itemsActivos[idx < 0 ? 0 : Math.min(itemsActivos.length - 1, idx + 1)];
          setSelectedItemId(nextItem.id);
          ticketRowRefs.current[nextItem.id]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }

      // Flecha Arriba: navega hacia arriba en buscador inteligente, productos, pasos o ticket
      if (e.key === 'ArrowUp') {
        if (!touchMode && navZone === 'SEARCH' && smartSuggestions.length > 0) {
          e.preventDefault();
          setSmartSearchIdx((prev) => Math.max(0, prev - 1));
          return;
        }
        if (navZone === 'PRODUCTS') {
          e.preventDefault();
          if (focusedProductIndex < gridCols) {
            if (isMenuDia) {
              setNavZone('MENU_STEPS');
            } else {
              setNavZone('CATEGORIES');
              categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            }
          } else {
            const prevIdx = focusedProductIndex - gridCols;
            setFocusedProductIndex(prevIdx);
            activeGridRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (navZone === 'MENU_STEPS' && isMenuDia) {
          e.preventDefault();
          setNavZone('CATEGORIES');
          categoryBtnRefs.current[catIdx]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          return;
        }
        if (navZone === 'TICKET' && itemsActivos.length > 0) {
          e.preventDefault();
          const idx = itemsActivos.findIndex((i) => i.id === selectedItemId);
          if (idx <= 0 && !touchMode) {
            setNavZone('SEARCH');
            focusCapture();
            return;
          }
          const prevItem = itemsActivos[idx < 0 ? 0 : Math.max(0, idx - 1)];
          setSelectedItemId(prevItem.id);
          ticketRowRefs.current[prevItem.id]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sesionActiva, isComanderoMode, activeWaiter, cerrarModalCobro,
    activeTab, captureInput, itemsActivos, selectedItemId, ordenActiva, posConfig,
    navZone, focusedProductIndex, categoriasProductos, catFiltro, productosFiltrados, touchMode,
    menuDiaStep, menuDiaFlatItems, handlePickMenuDiaProduct,
    mesasNavZone, focusedMesaIndex, zonasDisponibles, zonaFiltro, mesasFiltradas,
    showCobroModal, showAsignarClienteModal, showVariosModal,
    showMayoreoModal, showArtComunModal, showDomicilioModal, showVentasDiaModal, showCreditosModal,
    showSettingsModal, showExitModal, showCancelarTicketModal, showAsignarMeseroModal, showAsignarMesaModal, showReenviarComandaModal,
    reenviarComandaFocusBtn, focusedMeseroIdx, focusedAsignarMesaIdx, mesas, operarios,
    notaItemTarget, cashFlowModal, cancelCommandedTarget, abrirModalCobro, openAsignarMesaModal, handleAsignarMesaSeleccionada, focusCapture, handleAbrirMayoreo, executePosAction, fetchPosState, notify,
    handleAbrirMesa, handleAgregarProducto, handleAnularItem, handleCambiarCantidadItem,
    handleCambiarSiguienteTicket, handleCambiarTicketDireccion, handleDesasignarAMostrador, handleEnviarComanda, handleImprimirPrecuenta, handleNuevaVentaMostrador,
  ]);

  const smartSuggestions = useMemo(() => {
    const q = captureInput.trim().toLowerCase();
    if (!q) return [];
    const normQ = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return productos
      .filter((p) => {
        const nom = String(p.nombre || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        const cod = String(p.codigo || '').toLowerCase();
        const cat = String(p.categoria || '').toLowerCase();
        return nom.includes(normQ) || cod.includes(normQ) || cat.includes(normQ);
      })
      .sort((a, b) => {
        const ac = String(a.codigo || '').toLowerCase();
        const bc = String(b.codigo || '').toLowerCase();
        if (ac === q && bc !== q) return -1;
        if (bc === q && ac !== q) return 1;
        const an = String(a.nombre || '').toLowerCase();
        const bn = String(b.nombre || '').toLowerCase();
        const aStarts = an.startsWith(q);
        const bStarts = bn.startsWith(q);
        if (aStarts && !bStarts) return -1;
        if (bStarts && !aStarts) return 1;
        return an.localeCompare(bn, 'es');
      })
      .slice(0, 8);
  }, [captureInput, productos]);

  const handleCaptureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = captureInput.trim().toLowerCase();
    if (!q) return;
    const exactCode = productos.find((p) => (p.codigo || '').toLowerCase() === q);
    if (!touchMode) {
      const picked = exactCode || smartSuggestions[smartSearchIdx] || smartSuggestions[0];
      if (picked) {
        void handleAgregarProducto(picked, 1);
        setCaptureInput('');
        setSmartSearchIdx(0);
      } else {
        notify('err', `No se encontró producto con "${captureInput}".`);
      }
      return;
    }
    if (catFiltro === 'MENÚ DEL DÍA') {
      const firstMatch = exactCode || menuDiaFlatItems[0];
      if (firstMatch) {
        if (isPorcPrincipioProduct(firstMatch)) {
          void handleAgregarProducto(firstMatch, 1);
          setCaptureInput('');
        } else {
          handlePickMenuDiaProduct(firstMatch);
        }
      } else {
        notify('err', `No se encontró insumo con "${captureInput}".`);
      }
      return;
    }
    const firstMatch = exactCode || productosFiltrados[0];
    if (firstMatch) handleAgregarProducto(firstMatch, 1);
    else notify('err', `No se encontró producto con "${captureInput}".`);
  };

  const navModules = useMemo(() => {
    const mods: Array<{ key: PosTab; fKey?: string; label: string; icon: typeof ScanBarcode }> = [
      { key: 'VENTAS', fKey: 'F1', label: isComanderoMode ? 'Pedidos' : 'Ventas', icon: ScanBarcode },
    ];
    if (posConfig.habilitaMesas) {
      mods.push({
        key: 'MESAS',
        fKey: 'F2',
        label: `Mesas (${mesas.filter((m) => m.estado !== 'LIBRE').length})`,
        icon: Utensils,
      });
    }
    if (posConfig.habilitaDomicilios) {
      mods.push({
        key: 'DOMICILIOS',
        fKey: 'Shift+F2',
        label: `Domicilios (${ordenesDomicilio.filter((d) => d.estado !== 'FACTURADA').length})`,
        icon: Bike,
      });
    }
    if (!isComanderoMode) {
      const crmPend = pedidosCrm.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length;
      const crmTotal = pedidosCrm.filter((p) => p.estado_operativo !== 'COBRADO' && p.estado_operativo !== 'ANULADO').length;
      mods.push({
        key: 'CRM_PEDIDOS',
        fKey: 'F9',
        label: crmPend > 0 ? `Pedidos CRM (${crmPend} nuevo)` : `Pedidos CRM (${crmTotal})`,
        icon: Bell,
      });
      mods.push({ key: 'VENTAS_DIA', fKey: 'F5', label: 'Ventas / Dev.', icon: Receipt });
      mods.push({ key: 'CORTE', fKey: 'Shift+F4', label: 'Corte de Caja', icon: Lock });
    }
    return mods;
  }, [isComanderoMode, posConfig.habilitaMesas, posConfig.habilitaDomicilios, mesas, ordenesDomicilio, pedidosCrm]);

  const secondaryNavModules = useMemo(() => {
    const mods: Array<{ key: PosTab; fKey?: string; label: string; icon: typeof ScanBarcode }> = [];
    if (posConfig.habilitaComandasCocina) {
      mods.push({
        key: 'COCINA',
        fKey: 'Shift+F3',
        label: 'Cocina (Kanban)',
        icon: ChefHat,
      });
    }
    if (!isComanderoMode) {
      mods.push({ key: 'PRODUCTOS', fKey: 'F3', label: 'Productos', icon: Package });
      mods.push({ key: 'INVENTARIO', fKey: 'F4', label: 'Inventario', icon: Boxes });
    }
    return mods;
  }, [isComanderoMode, posConfig.habilitaComandasCocina]);

  // Leer parámetros ?tab=CORTE&forceClose=1 cuando se intercepta el cierre del aplicativo
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'CORTE' && !isComanderoMode) {
      setActiveTab('CORTE');
    }
    if (params.get('forceClose') === '1' && !isComanderoMode) {
      setForceCloseMode(true);
      setActiveTab('CORTE');
    }
  }, [isComanderoMode]);

  // Sincronizar bandera de turno abierto con Tauri Rust (DesktopCloseGuard)
  useEffect(() => {
    if (loading) return;
    const isOpen = !isComanderoMode && Boolean(sesionActiva && sesionActiva.estado === 'ABIERTA');
    window.dispatchEvent(new CustomEvent('eliana-shift-state-changed', { detail: { isOpen } }));
    // Si venía de un intento de cierre obligatorio del aplicativo y ya cerró la caja, cerrar limpiamente
    if (forceCloseMode && !isOpen) {
      if (isTauriDesktop()) {
        const tauri = (window as unknown as {
          __TAURI__?: { core?: { invoke?: (cmd: string) => Promise<unknown> } };
        }).__TAURI__;
        if (tauri?.core?.invoke) {
          void tauri.core.invoke('allow_close_app');
        }
      } else {
        setForceCloseMode(false);
        goDashboard();
      }
    }
  }, [loading, isComanderoMode, sesionActiva, forceCloseMode, goDashboard]);

  // Temporizador en vivo del turno abierto (HH:MM:SS)
  // Cronómetro de turno aislado en <PosLiveDuration /> (0 re-renders en PosAppShell)

  const handleCloseUserSessionOnly = useCallback(() => {
    setShowExitModal(false);
    setShowMoreToolsMenu(false);
    if (isComanderoMode) {
      setActiveWaiter(null);
      setStandbyMode(true);
      return;
    }
    if (onDesktopLogout) {
      onDesktopLogout();
      return;
    }
    if (typeof window !== 'undefined') {
      void fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
        window.location.href = '/?standby=1';
      });
    }
  }, [isComanderoMode, onDesktopLogout]);

  useEffect(() => {
    const onShortcutLogout = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const isAltL = e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l';
      const isCtrlShiftL = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'l';
      if (!isAltL && !isCtrlShiftL) return;
      e.preventDefault();
      e.stopPropagation();
      handleCloseUserSessionOnly();
    };
    window.addEventListener('keydown', onShortcutLogout, true);
    return () => window.removeEventListener('keydown', onShortcutLogout, true);
  }, [handleCloseUserSessionOnly]);

  // Acceso 100% hermético: nunca renderiza la interfaz del POS hasta validar turno abierto (en Cajas) o Mesero (en Comanderos)
  if (isComanderoMode && !isStandaloneDesktop && !bootSplashDone) {
    return (
      <ElianaBootSplash
        ready={!loading}
        minDurationMs={950}
        onFinished={() => setBootSplashDone(true)}
      />
    );
  }

  if (loading) {
    return (
      <div
        data-pos-theme={themeMode}
        className="eliana-pos-editorial fixed inset-0 z-[10000] w-screen h-screen bg-zinc-100 flex flex-col items-center justify-center gap-3 select-none"
      >
        <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="md" />
        <div className="font-mono text-xs text-zinc-500 uppercase tracking-wider">Verificando estado del turno...</div>
      </div>
    );
  }

  if (isComanderoMode && standbyMode && !activeWaiter) {
    return (
      <ElianaBrandStandbyScreen
        terminalLabel={cajaNombre}
        onWake={() => setStandbyMode(false)}
      />
    );
  }

  if (isComanderoMode && !activeWaiter) {
    return (
      <>
        <PosWaiterPinGate
          terminalNombre={cajaNombre}
          operarios={operarios}
          requierePin={posConfig.requierePinMeseroComandero !== false}
          isOnline={isOnline}
          lanConnected={lanConnected}
          isStandaloneDesktop={isStandaloneDesktop}
          themeMode={themeMode}
          scalePct={effectiveScalePct}
          isAutoScale={posConfig.escalaInterfazModo !== 'MANUAL'}
          hasPendingUpdate={hasPendingUpdate}
          targetUpdateVersion={targetUpdateVersion}
          installingUpdate={installingUpdate}
          updateProgress={updateProgress}
          onInstallAndRestart={onInstallAndRestart}
          onAdjustScale={handleAdjustUiScale}
          onToggleFullscreen={toggleBrowserFullscreen}
          onToggleTheme={toggleThemeMode}
          onMinimizeDesktop={() => void minimizeDesktopApp()}
          onCloseDesktop={() => void closeDesktopApp()}
          onOpenSettingsAdmin={async () => {
            const pin = await requestSupervisorPin('Configuración de Terminal');
            if (!pin) return;
            const ok = await verifySupervisorPinOffline(pin, operarios);
            if (!ok.ok) {
              notify('err', 'PIN de Administrador incorrecto.');
              return;
            }
            setShowSettingsModal(true);
          }}
          onSelectWaiter={(waiter) => {
            setActiveWaiter(waiter);
            focusCapture();
          }}
        />
        {supervisorPrompt && (
          <PosSupervisorPinModal
            actionLabel={supervisorPrompt.actionLabel}
            onConfirm={(pin) => {
              const res = supervisorPrompt.resolve;
              setSupervisorPrompt(null);
              res(pin);
            }}
            onCancel={() => {
              const res = supervisorPrompt.resolve;
              setSupervisorPrompt(null);
              res(null);
            }}
          />
        )}
        {showSettingsModal && (
          <PosTerminalSettingsModal
            config={posConfig}
            onSave={(next) => {
              setPosConfig(next);
              saveElianaPosConfig(next);
              setShowSettingsModal(false);
              notify('ok', 'Configuración de terminal guardada.');
            }}
            onClose={() => setShowSettingsModal(false)}
          />
        )}
      </>
    );
  }

  if (!isComanderoMode && sesionActiva && sesionActiva.estado === 'ABIERTA' && user) {
    const isShiftOwner =
      (sesionActiva.usuario_username &&
        user.username &&
        sesionActiva.usuario_username.toLowerCase() === user.username.toLowerCase()) ||
      (sesionActiva.cajero_nombre &&
        user.name &&
        sesionActiva.cajero_nombre.toLowerCase() === user.name.toLowerCase());

    if (!isShiftOwner) {
      return (
        <div
          data-pos-theme={themeMode}
          className="eliana-pos-editorial fixed inset-0 z-[10000] w-screen h-screen bg-zinc-100 flex items-center justify-center p-4 select-none"
        >
          <div className="bg-white border border-zinc-300 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
              <Lock className="w-5 h-5 text-amber-600" />
            </div>
            <div className="space-y-1.5">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-amber-700">
                TURNO ACTIVO DE OTRO USUARIO
              </div>
              <h2 className="text-base font-bold text-zinc-950">
                {cajaNombre} está abierta por {sesionActiva.cajero_nombre}
              </h2>
              <p className="text-xs text-zinc-600 leading-relaxed">
                Tu usuario (<b>{user.name}</b>) no es el titular de este turno abierto (#{sesionActiva.numero_turno}). Puedes trabajar normalmente en los demás módulos autorizados para tu cargo o cerrar sesión para que ingrese el cajero titular.
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={goDashboard}
                className="w-full py-2.5 px-3 bg-[#111111] hover:bg-[#27272A] text-white text-xs font-bold uppercase font-mono tracking-wider cursor-pointer"
              >
                Ir a los Demás Módulos
              </button>
              <button
                type="button"
                onClick={handleCloseUserSessionOnly}
                className="w-full py-2.5 px-3 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-semibold cursor-pointer"
              >
                Cerrar Sesión (Pantalla de Descanso)
              </button>
            </div>
          </div>
        </div>
      );
    }
  }

  if (!isComanderoMode && !sesionActiva) {
    return (
      <PosOpenShiftGate
        cajaNombre={cajaNombre}
        boundCaja={boundCaja}
        cajasLibres={cajasLibres}
        deviceId={deviceId}
        ipLocal={ipLocal}
        jornadaCerradaTotal={jornadaCerradaTotal}
        defaultCashierUsername={user?.username || ''}
        forceBlankCredentials={forceBlankCashierAfterCut}
        errorMsg={shiftError}
        busyAction={busyAction}
        isStandaloneDesktop={isStandaloneDesktop}
        themeMode={themeMode}
        onToggleTheme={toggleThemeMode}
        onMinimizeDesktop={() => void minimizeDesktopApp()}
        onCloseDesktop={() => void closeDesktopApp()}
        onExitWithoutOpen={goDashboard}
        onOpenShift={async (payload) => {
          setBusyAction(true);
          setShiftError(null);
          try {
            let data: any = null;
            try {
              const res = await posFetch('/api/pos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'ABRIR_TURNO_CAJA', ...payload }),
                timeoutMs: 8000,
              });
              data = await res.json();
            } catch {
              const offlineCashier = await authenticateOffline(
                payload.cashier_username,
                payload.cashier_password
              );
              if (!offlineCashier) {
                throw new Error('Usuario o contraseña del cajero incorrectos (validación offline).');
              }
              data = await lanPostAction(posConfig.ipCajaPrincipal, {
                action: 'ABRIR_TURNO_CAJA',
                ...payload,
                cajero_nombre: offlineCashier.name.toUpperCase(),
                usuario_username: offlineCashier.username.toLowerCase(),
              });
            }
            if (!data?.success) throw new Error(data?.error || 'Error abriendo turno');
            setForceBlankCashierAfterCut(false);
            if (data.authUser && onSwitchDesktopSession) {
              onSwitchDesktopSession(data.authUser, data.authToken);
            }
            setBoundTerminalCajaNombre(payload.caja_nombre);
            const matchedCaja =
              (boundCaja?.id === payload.caja_id ? boundCaja : null) ||
              cajasCatalogo.find((c) => c.id === payload.caja_id) ||
              cajasLibres.find((c) => c.id === payload.caja_id);
            const nextRol: ElianaPosConfig['rolTerminal'] = matchedCaja
              ? matchedCaja.tipo_terminal === 'COMANDERO_SALON'
                ? 'COMANDERO'
                : matchedCaja.es_principal
                  ? 'PRINCIPAL'
                  : 'SECUNDARIA'
              : posConfig.rolTerminal;
            const nextCfg = { ...posConfig, nombreCaja: payload.caja_nombre, rolTerminal: nextRol };
            setPosConfig(nextCfg);
            saveElianaPosConfig(nextCfg);
            void syncLanNodeConfigToRust(nextCfg);
            await refreshTerminalCajas(payload.device_id, payload.ip_local);
            await fetchPosState();
            notify('ok', `Turno abierto en ${payload.caja_nombre}.`);
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : 'Credenciales inválidas';
            setShiftError(msg);
          } finally {
            setBusyAction(false);
          }
        }}
      />
    );
  }

  return (
    <div
      data-pos-theme={themeMode}
      data-hide-shortcuts={showShortcuts ? undefined : 'true'}
      className="eliana-pos-editorial fixed inset-0 z-[9999] w-full h-dvh-safe bg-zinc-100 text-zinc-900 flex flex-col overflow-hidden select-none font-sans"
    >
      <PosBusyIndicator visible={busyAction || loading} />

      {failedPrints.length > 0 && (
        <div className="bg-red-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 shrink-0" />
            <span>
              Error de impresora ({failedPrints.length} pendiente{failedPrints.length > 1 ? 's' : ''}): {failedPrints[0].error}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const pending = [...failedPrints];
                setFailedPrints([]);
                for (const item of pending) {
                  await safePrintTicket(item.ticket);
                }
              }}
              className="px-3 py-1 rounded bg-white text-red-700 hover:bg-red-50 text-xs font-bold cursor-pointer"
            >
              Reintentar Impresión ({failedPrints.length})
            </button>
            <button
              type="button"
              onClick={() => setFailedPrints([])}
              className="px-2 py-1 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {supervisorPrompt && (
        <PosSupervisorPinModal
          actionLabel={supervisorPrompt.actionLabel}
          onConfirm={(pin) => {
            const res = supervisorPrompt.resolve;
            setSupervisorPrompt(null);
            res(pin);
          }}
          onCancel={() => {
            const res = supervisorPrompt.resolve;
            setSupervisorPrompt(null);
            res(null);
          }}
        />
      )}

      {forceCloseMode && (
        <div className="bg-amber-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Tienes un turno de caja abierto en <b>{cajaNombre}</b>. Realiza el arqueo y presiona <b>Cierre Parcial (X)</b> o <b>Cierre Total (Z)</b> para cerrar el aplicativo de forma segura.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setForceCloseMode(false)}
            className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-[11px] font-bold cursor-pointer shrink-0"
          >
            Seguir trabajando
          </button>
        </div>
      )}

      {toast && (
        <div
          className={`fixed top-14 right-4 z-[10001] px-4 py-2.5 rounded-lg shadow-lg border text-xs font-semibold flex items-center gap-2 ${
            toast.type === 'ok' ? 'bg-white text-zinc-900 border-zinc-300' : 'bg-red-50 text-red-900 border-red-300'
          }`}
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${toast.type === 'ok' ? 'bg-emerald-600' : 'bg-red-600'}`} />
          {toast.text}
        </div>
      )}

      {/* 1. BARRA SUPERIOR EDITORIAL 1PX (ANTI-SOLAPAMIENTO: ARRIBA LOGO + CONTROLES, ABAJO MÓDULOS SI SE AJUSTA) */}
      <header className="relative bg-white text-zinc-900 px-2.5 lg:px-3 py-1.5 flex flex-wrap items-center justify-between gap-1.5 lg:gap-2 shrink-0 border-b border-zinc-200">
        <div className="flex items-center justify-between gap-2 w-full lg:w-auto lg:order-1 shrink-0">
          <div className="flex items-center gap-2 pr-2 lg:border-r border-zinc-200 shrink-0">
            <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
          </div>

          {/* Controles rápidos visibles siempre en fila superior en móvil/tablet */}
          <div className="flex items-center gap-1.5 text-xs lg:hidden shrink-0">
            <button
              type="button"
              onClick={() => void syncBidirectionalWithCloud()}
              title={isOnline ? 'En línea' : 'LAN / Offline'}
              className={`inline-flex items-center gap-1.5 px-2 h-8 border text-[10px] font-mono font-bold cursor-pointer ${
                syncingProgress
                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                  : isOnline && pendingLanCount === 0 && offlineQueue.length === 0
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
              }`}
            >
              <span
                className={`eliana-status-dot w-2 h-2 shrink-0 ${
                  syncingProgress
                    ? 'bg-blue-500 animate-pulse'
                    : isOnline && pendingLanCount === 0 && offlineQueue.length === 0
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                }`}
              />
              <span className="max-w-[88px] truncate">{cajeroNombre}</span>
            </button>

            {isComanderoMode ? (
              <button
                type="button"
                onClick={handleCloseUserSessionOnly}
                title="Cerrar Sesión (deja caja abierta y pasa a pantalla de descanso)"
                className="px-2.5 h-8 bg-sky-50 border border-sky-300 text-sky-900 font-bold flex items-center gap-1 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5 text-sky-700" />
                <span className="text-[11px] hidden sm:inline">Cerrar Sesión</span>
              </button>
            ) : (
              <button
                onClick={() => setShowManualDrawerModal(true)}
                title="Abrir Caja Registradora (con nota y soporte)"
                className="px-2.5 h-8 bg-amber-500 border border-amber-600 text-zinc-950 font-bold flex items-center gap-1 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowMoreToolsMenu((v) => !v)}
              title="Más herramientas"
              className="w-8 h-8 flex items-center justify-center bg-white border border-zinc-300 text-zinc-700 cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleThemeMode}
              title={themeMode === 'DARK' ? 'Modo Claro' : 'Modo Oscuro'}
              className="w-8 h-8 border border-zinc-300 bg-white text-zinc-800 flex items-center justify-center cursor-pointer"
            >
              {themeMode === 'DARK' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowExitModal(true)}
              title="Salir"
              className="w-8 h-8 bg-white hover:bg-red-50 border border-zinc-300 text-zinc-800 hover:text-red-700 flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Fila 2 en móvil/tablet (< lg): Módulos POS con scroll horizontal táctil sin recortes */}
        <nav className="flex lg:hidden items-center border border-zinc-300 divide-x divide-zinc-300 bg-white overflow-x-auto eliana-touch-scroll shrink-0 w-full">
          {navModules.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            const shouldBlinkCrm =
              tab.key === 'CRM_PEDIDOS' &&
              !active &&
              pedidosCrm.some((p) => p.estado_operativo === 'PENDIENTE_CAJA');
            return (
              <button
                key={`mob-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                className={`h-8 px-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.05em] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-zinc-900 text-white'
                    : shouldBlinkCrm
                      ? 'bg-white text-zinc-800 hover:bg-zinc-100 eliana-crm-pending-blink'
                      : 'bg-white text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Navegación Escritorio (siempre debajo de la fila superior con Salir, sin importar el zoom) */}
        <nav className="hidden lg:flex flex-wrap items-center border border-zinc-300 bg-white w-full lg:order-3 min-w-0">
          {navModules.map((tab, navIdx) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            const shouldBlinkCrm =
              tab.key === 'CRM_PEDIDOS' &&
              !active &&
              pedidosCrm.some((p) => p.estado_operativo === 'PENDIENTE_CAJA');
            return (
              <button
                key={tab.key}
                data-testid={`pos-nav-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                className={`h-8 px-2 xl:px-2.5 font-mono text-[10px] xl:text-[10.5px] font-bold uppercase tracking-[0.04em] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  navIdx > 0 ? 'border-l border-zinc-300' : ''
                } ${
                  active
                    ? 'bg-zinc-900 text-white'
                    : shouldBlinkCrm
                      ? 'bg-white text-zinc-800 hover:bg-zinc-100 eliana-crm-pending-blink'
                      : 'bg-white text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {tab.fKey && (
                  <span
                    className={`eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border ${
                      active
                        ? 'bg-white/15 text-white border-white/25'
                        : 'bg-zinc-50 text-zinc-600 border-zinc-200'
                    }`}
                  >
                    {tab.fKey}
                  </span>
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:flex items-center gap-1.5 text-xs relative lg:order-2 ml-auto shrink-0">
          <button
            type="button"
            onClick={() => void syncBidirectionalWithCloud()}
            title={
              syncingProgress
                ? `Sincronizando (${syncingProgress.current}/${syncingProgress.total})...`
                : isOnline && pendingLanCount === 0 && offlineQueue.length === 0
                  ? `En línea (Nube ↔ LAN) · ${cajaNombre} · ${cajeroNombre} (clic para sincronizar)`
                  : `Modo Offline LAN (${pendingLanCount + offlineQueue.length} pend.) · ${cajaNombre} · ${cajeroNombre}`
            }
            className={`hidden md:inline-flex items-center gap-2 px-2.5 h-8 rounded-lg border text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
              syncingProgress
                ? 'bg-blue-50 text-blue-800 border-blue-200'
                : isOnline && pendingLanCount === 0 && offlineQueue.length === 0
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                  : 'bg-amber-50 text-amber-900 border-amber-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                syncingProgress
                  ? 'bg-blue-500 animate-pulse'
                  : isOnline && pendingLanCount === 0 && offlineQueue.length === 0
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
              }`}
            />
            <span className="truncate max-w-[140px]">
              {cajaNombre.replace(/^CAJA\s+/i, '')} · {cajeroNombre}
            </span>
            {!isComanderoMode && (
              <>
                <span className="text-zinc-400">|</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Clock className="w-3 h-3 shrink-0" />
                  <PosLiveDuration sinceIso={sesionActiva?.hora_apertura} />
                </span>
              </>
            )}
          </button>

          {isComanderoMode ? (
            <button
              type="button"
              data-testid="comandero-switch-waiter-btn"
              onClick={handleCloseUserSessionOnly}
              title="Cerrar Sesión / Pantalla de Descanso (F4)"
              className="px-3 h-8 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-sky-300 bg-white text-sky-800">
                F4
              </span>
              <UserCheck className="w-3.5 h-3.5 text-sky-700" />
              <span className="hidden lg:inline">Cerrar Sesión</span>
            </button>
          ) : activeTab !== 'CORTE' ? (
            <button
              onClick={() => setShowManualDrawerModal(true)}
              title="Abrir Caja Registradora (F10)"
              className="px-3 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 border border-amber-600 text-zinc-950 font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
            >
              <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-amber-700/30 bg-white/75 text-zinc-900">
                F10
              </span>
              <Unlock className="w-3.5 h-3.5 text-zinc-950" />
              <span className="hidden lg:inline">Cajón</span>
            </button>
          ) : null}

          {isStandaloneDesktop && hasPendingUpdate && onInstallAndRestart && (
            <button
              type="button"
              disabled={installingUpdate}
              onClick={() => void onInstallAndRestart()}
              title={
                targetUpdateVersion
                  ? `Descargar e instalar ELIANA POS v${targetUpdateVersion}`
                  : 'Descargar e instalar nueva versión de ELIANA POS'
              }
              className="px-2.5 h-8 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 disabled:opacity-70 text-white font-mono text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-sm"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${installingUpdate ? 'animate-spin' : ''}`} />
              <span>
                {installingUpdate
                  ? updateProgress?.total && updateProgress.total > 0
                    ? `Actualizando ${Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))}%`
                    : 'Actualizando...'
                  : targetUpdateVersion
                    ? `Actualizar v${targetUpdateVersion}`
                    : 'Actualizar POS'}
              </span>
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoreToolsMenu((v) => !v)}
              title="Más opciones y módulos (Cocina, Productos, Inventario, Módulos, Configuración)"
              className="relative px-2.5 h-8 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
              <span className="hidden xl:inline text-xs">Más</span>
              {hasPendingUpdate && (
                <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
              )}
            </button>
          </div>

          {isStandaloneDesktop && (
            <button
              type="button"
              onClick={() => void minimizeDesktopApp()}
              title="Minimizar ventana"
              aria-label="Minimizar ventana"
              className="w-8 h-8 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 flex items-center justify-center cursor-pointer shrink-0"
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            data-testid="pos-theme-toggle"
            onClick={toggleThemeMode}
            title={themeMode === 'DARK' ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
            className="w-8 h-8 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 flex items-center justify-center cursor-pointer shrink-0"
          >
            {themeMode === 'DARK' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          {hasPendingUpdate && onInstallAndRestart && (
            <button
              type="button"
              disabled={installingUpdate}
              onClick={onInstallAndRestart}
              title={`Actualizar aplicación a v${targetUpdateVersion || 'nueva'}`}
              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
            >
              {installingUpdate
                ? updateProgress?.phase === 'INSTALLING'
                  ? 'Instalando...'
                  : 'Descargando...'
                : `Actualizar${targetUpdateVersion ? ` v${targetUpdateVersion}` : ''}`}
            </button>
          )}

          <button
            type="button"
            onClick={handleCloseUserSessionOnly}
            title="Cerrar Sesión de Usuario sin cerrar la caja (Alt+L)"
            className="px-2.5 py-1.5 rounded-lg bg-[#0E244D] hover:bg-[#16346B] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-white/25 bg-white/10 text-white">
              ALT+L
            </span>
            <Lock className="w-3.5 h-3.5" />
            <span className="hidden xl:inline text-xs">Cerrar Sesión</span>
          </button>

          <button
            onClick={() => setShowExitModal(true)}
            className="px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-zinc-300 hover:border-red-300 text-zinc-800 hover:text-red-700 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Salir</span>
          </button>
        </div>

        {showMoreToolsMenu && (
          <div className="absolute right-2.5 top-12 w-60 bg-white border border-zinc-300 shadow-lg py-1.5 z-[10002]">
            {secondaryNavModules.length > 0 && (
              <div className="border-b border-zinc-200 pb-1 mb-1">
                {secondaryNavModules.map((mod) => {
                  const Icon = mod.icon;
                  const active = activeTab === mod.key;
                  return (
                    <button
                      key={`more-${mod.key}`}
                      type="button"
                      onClick={() => {
                        setShowMoreToolsMenu(false);
                        setActiveTab(mod.key);
                      }}
                      className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                        active ? 'bg-zinc-900 text-white' : 'text-zinc-800 hover:bg-zinc-100'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="w-4 h-4" />
                        <span>{mod.label}</span>
                      </span>
                      {mod.fKey && (
                        <span className={`eliana-kbd text-[10px] font-mono px-1 py-0.5 border ${active ? 'border-white/30 text-white' : 'border-zinc-200 bg-zinc-50 text-zinc-500'}`}>
                          {mod.fKey}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {!isComanderoMode && isStandaloneDesktop && onOpenAdminPanel && (
              <button
                type="button"
                onClick={() => {
                  setShowMoreToolsMenu(false);
                  onOpenAdminPanel();
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-bold text-blue-700 hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer border-b border-zinc-200 mb-1"
              >
                <span className="flex items-center gap-2">
                  <Boxes className="w-4 h-4" /> Hub de Módulos
                </span>
                {hasPendingUpdate && (
                  <span className="px-1.5 py-0.5 bg-blue-600 text-white text-[9px] font-bold">ACT.</span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => { setShowMoreToolsMenu(false); setTouchMode((v) => !v); }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              {touchMode ? <MonitorSmartphone className="w-4 h-4" /> : <Keyboard className="w-4 h-4" />}
              {touchMode ? 'Ocultar panel derecho' : 'Mostrar panel derecho'}
            </button>
            <button
              type="button"
              onClick={() => { setShowMoreToolsMenu(false); void handlePesarGramera(); }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              <Scale className="w-4 h-4" /> Leer Gramera
            </button>
            <button
              type="button"
              onClick={() => { setShowMoreToolsMenu(false); toggleBrowserFullscreen(); }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" /> Pantalla Completa
            </button>
            <div className="px-3.5 py-2 border-y border-zinc-200 bg-zinc-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-zinc-700">Tamaño UI</span>
                <div className="flex items-center border border-zinc-300 bg-white divide-x divide-zinc-300">
                  <button
                    type="button"
                    data-testid="ui-zoom-out-btn"
                    onClick={() => handleAdjustUiScale(-1)}
                    title="Reducir tamaño (Ctrl + -)"
                    className="w-6 h-6 flex items-center justify-center text-xs font-bold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    data-testid="ui-zoom-auto-btn"
                    onClick={() => handleAdjustUiScale('AUTO')}
                    title="Ajuste automático por pantalla (Ctrl + 0)"
                    className="px-2 h-6 flex items-center justify-center font-mono text-[10px] font-semibold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    {posConfig.escalaInterfazModo === 'MANUAL' ? `${effectiveScalePct}%` : `Auto ${effectiveScalePct}%`}
                  </button>
                  <button
                    type="button"
                    data-testid="ui-zoom-in-btn"
                    onClick={() => handleAdjustUiScale(1)}
                    title="Aumentar tamaño (Ctrl + +)"
                    className="w-6 h-6 flex items-center justify-center text-xs font-bold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
              <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                <span className="text-[11px] font-semibold text-zinc-700">Mostrar atajos en botones</span>
                <input
                  type="checkbox"
                  data-testid="toggle-show-shortcuts-checkbox"
                  checked={posConfig.mostrarAtajosTeclado !== false}
                  onChange={handleToggleShowShortcuts}
                  className="w-3.5 h-3.5 accent-zinc-900 cursor-pointer"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => { setShowMoreToolsMenu(false); void handleProbarTicketTerminal(); }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4 text-amber-600" /> Probar Ticket ({isComanderoMode ? 'Comandas' : 'Caja'})
            </button>
            {isComanderoMode && (
              <button
                type="button"
                onClick={() => { setShowMoreToolsMenu(false); setShowMyMovementsModal(true); }}
                className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
              >
                <Receipt className="w-4 h-4 text-emerald-600" /> Mis Ventas / Movimientos
              </button>
            )}
            <button
              type="button"
              onClick={() => { setShowMoreToolsMenu(false); void fetchPosState(); }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Sincronizar Datos
            </button>
            <button
              type="button"
              onClick={async () => {
                setShowMoreToolsMenu(false);
                if (isComanderoMode) {
                  const pin = await requestSupervisorPin('Configuración de Terminal');
                  if (!pin) return;
                  const ok = await verifySupervisorPinOffline(pin);
                  if (!ok.ok) {
                    notify('err', 'PIN de Administrador incorrecto.');
                    return;
                  }
                }
                setShowSettingsModal(true);
              }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer border-t border-zinc-200 mt-1 pt-2"
            >
              <Settings className="w-4 h-4" /> Configuración Terminal
            </button>
          </div>
        )}
      </header>

      {/* ==================== F1: VENTAS (Keep-Alive DOM 0ms) ==================== */}
      <div className={activeTab === 'VENTAS' ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'hidden'}>
          <div className="bg-white border-b border-zinc-200 px-2.5 lg:px-3 py-1.5 lg:py-2 flex flex-col gap-1.5 lg:gap-2 shrink-0">
            <form onSubmit={handleCaptureSubmit} className="flex items-center gap-1.5 sm:gap-2">
              <label className="hidden lg:inline text-xs font-semibold text-zinc-700 whitespace-nowrap">Código / Producto:</label>
              <div className="relative flex-1 max-w-3xl min-w-0">
                <ScanBarcode className="w-4 h-4 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={captureInputRef}
                  autoFocus
                  type="text"
                  value={captureInput}
                  onFocus={() => setNavZone('SEARCH')}
                  onChange={(e) => {
                    setCaptureInput(e.target.value);
                    setSmartSearchIdx(0);
                  }}
                  placeholder={
                    touchMode
                      ? 'Buscar o escanear producto...'
                      : 'Escribe nombre, código o plato (↑↓ elegir · Enter agregar)...'
                  }
                  className="w-full pl-8 pr-2.5 py-1.5 bg-zinc-50 border border-zinc-300 focus:border-zinc-900 focus:bg-white text-sm font-medium text-zinc-900 outline-none"
                />
                {!touchMode && captureInput.trim().length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-0.5 bg-white border border-zinc-300 z-[10004] max-h-72 overflow-y-auto divide-y divide-zinc-200">
                    {smartSuggestions.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-zinc-500">
                        Sin coincidencias para &ldquo;{captureInput}&rdquo;
                      </div>
                    ) : (
                      smartSuggestions.map((p, idx) => {
                        const activeSug = idx === smartSearchIdx;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onMouseEnter={() => setSmartSearchIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              void handleAgregarProducto(p, 1);
                              setCaptureInput('');
                              setSmartSearchIdx(0);
                              focusCapture();
                            }}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-3 cursor-pointer ${
                              activeSug ? 'bg-blue-50 text-blue-950 border-l-4 border-l-blue-600' : 'hover:bg-zinc-50 text-zinc-900'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              {p.codigo && (
                                <span className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-200 font-mono text-[10px] font-bold text-zinc-600 shrink-0">
                                  {p.codigo}
                                </span>
                              )}
                              <span className="text-xs font-bold truncate">{p.nombre}</span>
                              {p.categoria && (
                                <span className="text-[10px] font-mono text-zinc-500 uppercase truncate hidden sm:inline">
                                  · {p.categoria}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-xs font-extrabold tabular-nums shrink-0">
                              {formatMoney(p.precio_total)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
              <button type="submit" className="px-3 lg:px-4 h-9 lg:py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0">
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden lg:inline-flex items-center gap-1">
                  <span className="eliana-kbd px-1 py-0.5 bg-white/15 border border-white/25 text-[10px] font-mono">ENTER</span>
                  <span>Agregar</span>
                </span>
                <span className="lg:hidden">Agregar</span>
              </button>
              <button
                type="button"
                onClick={() => setTouchMode((v) => !v)}
                title={touchMode ? 'Ocultar panel catálogo derecho' : 'Mostrar panel catálogo derecho'}
                className="hidden lg:flex h-9 px-2.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 font-mono text-[10.5px] font-bold items-center gap-1.5 cursor-pointer shrink-0"
              >
                {touchMode ? <MonitorSmartphone className="w-3.5 h-3.5" /> : <Boxes className="w-3.5 h-3.5" />}
                <span>{touchMode ? 'Ocultar Catálogo' : 'Mostrar Catálogo'}</span>
              </button>
              {ordenActiva?.cliente_nombre && (
                <span className="hidden xl:inline-block px-2.5 py-1 bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold">
                  Cliente: {ordenActiva.cliente_nombre}
                </span>
              )}
            </form>

            <div className="flex items-center gap-1.5 overflow-x-auto eliana-touch-scroll pb-0.5">
              {[
                { key: 'F7', label: 'Entradas', icon: ArrowDownCircle, onClick: () => setCashFlowModal('ENTRADA'), disabled: false },
                { key: 'F8', label: 'Salidas', icon: ArrowUpCircle, onClick: () => setCashFlowModal('SALIDA'), disabled: false },
                { key: 'CARTERA', label: 'Créditos', icon: UserCheck, onClick: () => setShowCreditosModal(true), disabled: false },
                {
                  key: 'DEL',
                  label: 'Borrar Art.',
                  icon: Delete,
                  onClick: () => {
                    const sel = itemsActivos.find((i) => i.id === selectedItemId);
                    if (sel) handleAnularItem(sel);
                  },
                  disabled: !selectedItemId,
                },
              ]
                .filter((btn) => !isComanderoMode || !['F7', 'F8', 'CARTERA'].includes(btn.key))
                .map((btn) => {
                const Icon = btn.icon;
                return (
                  <button
                    key={btn.key}
                    onClick={btn.onClick}
                    disabled={btn.disabled}
                    className="px-2.5 py-1 border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-40 text-xs font-medium text-zinc-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Icon className="w-3.5 h-3.5 text-zinc-500" />
                    <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 border border-zinc-200 text-[10px] font-mono font-semibold text-zinc-700">
                      {btn.key}
                    </span>
                    <span>{btn.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div ref={ticketStripRef} className="bg-zinc-200/80 border-b border-zinc-300 px-3 pt-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {ordenesAbiertas.map((ord) => {
              const isSelected = ordenActiva?.id === ord.id;
              const canalTabColor =
                ord.canal_venta === 'SALON_MESA'
                  ? isSelected
                    ? 'bg-sky-100 text-sky-950 border-sky-400 shadow-xs'
                    : 'bg-sky-50/80 text-sky-800 border-sky-200 hover:bg-sky-100/70'
                  : ord.canal_venta === 'DOMICILIO'
                    ? isSelected
                      ? 'bg-emerald-100 text-emerald-950 border-emerald-400 shadow-xs'
                      : 'bg-emerald-50/80 text-emerald-800 border-emerald-200 hover:bg-emerald-100/70'
                    : isSelected
                      ? 'bg-amber-100 text-amber-950 border-amber-400 shadow-xs'
                      : 'bg-amber-50/80 text-amber-800 border-amber-200 hover:bg-amber-100/70';
              const pagadoParcialOrd = (ord.pagos_detalle || []).reduce(
                (acc, p) => acc + Number(p.monto_aplicado || 0),
                0
              );
              const faltaOrd = Math.max(0, Number(ord.gran_total || 0) - pagadoParcialOrd);
              return (
                <button
                  key={ord.id}
                  ref={(el) => {
                    ticketTabRefs.current[ord.id] = el;
                  }}
                  onClick={() => { activeOrdenIdSyncRef.current = ord.id; setOrdenActivaId(ord.id); focusCapture(); }}
                  className={`px-3.5 py-2 rounded-t-lg text-xs font-bold border border-b-0 flex items-center gap-2 whitespace-nowrap cursor-pointer transition ${canalTabColor}`}
                >
                  <span>{getOrdenTabLabel(ord)}</span>
                  <span className="text-xs font-extrabold tabular-nums">{formatMoney(ord.gran_total)}</span>
                  {pagadoParcialOrd > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums">
                      Abono {formatMoney(pagadoParcialOrd)} · Falta {formatMoney(faltaOrd)}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              ref={nuevoTicketBtnRef}
              onClick={handleNuevaVentaMostrador}
              className="px-3 py-1.5 mb-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo Ticket</span>
              <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 border border-zinc-200 text-[9.5px] font-mono text-zinc-500">
                SHIFT+ENTER
              </span>
            </button>
          </div>

          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-white">
            <div className={`${mobilePosPane === 'TICKET' || !touchMode ? 'flex' : 'hidden lg:flex'} flex-1 flex-col min-w-0 overflow-hidden lg:border-r border-zinc-200`}>
              {ordenActiva ? (
                <>
                  {/* Barra destacada de Ticket Activo */}
                  <div
                    className={`px-3 lg:px-4 py-2 border-b flex flex-col gap-2 shrink-0 ${
                      ordenActiva.canal_venta === 'SALON_MESA'
                        ? 'bg-sky-100/90 border-sky-300 text-sky-950 border-l-4 border-l-sky-600'
                        : ordenActiva.canal_venta === 'DOMICILIO'
                          ? 'bg-emerald-100/90 border-emerald-300 text-emerald-950 border-l-4 border-l-emerald-600'
                          : 'bg-amber-100/90 border-amber-300 text-amber-950 border-l-4 border-l-amber-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="text-xs sm:text-sm font-extrabold tracking-tight uppercase truncate">
                          {getOrdenTabLabel(ordenActiva)}
                        </span>
                        <span className="px-2 py-0.5 bg-white/80 border border-black/10 text-[11px] font-bold truncate max-w-[140px]">
                          {ordenActiva.mesero_nombre || 'Sin asignar'}
                        </span>
                        {ordenActiva.cliente_nombre && (
                          <span className="hidden sm:inline-block px-2 py-0.5 bg-white/80 border border-black/10 text-[11px] font-semibold truncate max-w-[140px]">
                            {ordenActiva.cliente_nombre}
                          </span>
                        )}
                        {ordenActiva.created_at && (
                          <span className="px-2 py-0.5 bg-white/80 border border-black/10 text-[11px] font-bold tabular-nums inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <PosLiveDuration sinceIso={ordenActiva.created_at} />
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="hidden lg:block">
                          <PosTableActionsDropdown
                            align="right"
                            isOpen={showTableActionsMenu}
                            onOpenChange={setShowTableActionsMenu}
                            onCloseReturnFocus={focusCapture}
                            options={[
                              ...(posConfig.habilitaMesas
                                ? [
                                    {
                                      id: 'CAMBIAR_MESA',
                                      label: ordenActiva.mesa_numero ? 'Cambiar Mesa' : 'Asignar Mesa',
                                      shortcut: 'ALT+S',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        openAsignarMesaModal();
                                      },
                                    },
                                    {
                                      id: 'MOVER_MESA',
                                      label: 'Mover a otra Mesa',
                                      shortcut: 'ALT+V',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        setTableTransferInitialTab('MOVER');
                                        setShowTableTransferModal(true);
                                      },
                                    },
                                    {
                                      id: 'UNIR_MESA',
                                      label: 'Unir Mesa',
                                      shortcut: 'ALT+U',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        setTableTransferInitialTab('UNIR');
                                        setShowTableTransferModal(true);
                                      },
                                    },
                                  ] as TableActionOption[]
                                : []),
                              ...(ordenActiva.canal_venta !== 'MOSTRADOR_LLEVAR'
                                ? [
                                    {
                                      id: 'DESASIGNAR_MESA',
                                      label: ordenActiva.canal_venta === 'DOMICILIO' ? 'Desasignar Domicilio' : 'Desasignar Mesa',
                                      shortcut: 'ALT+Q',
                                      danger: true,
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        void handleDesasignarAMostrador();
                                      },
                                    },
                                  ] as TableActionOption[]
                                : []),
                              ...(ordenActiva.canal_venta === 'DOMICILIO'
                                ? [
                                    {
                                      id: 'ASIGNAR_DOMICILIARIO',
                                      label: ordenActiva.domiciliario_nombre
                                        ? `Domiciliario: ${ordenActiva.domiciliario_nombre}`
                                        : 'Asignar Domiciliario',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        setDomiciliarioDraftName(ordenActiva.domiciliario_nombre || '');
                                        setDomiciliarioTargetOrden(ordenActiva);
                                      },
                                    },
                                  ] as TableActionOption[]
                                : []),
                              ...(posConfig.habilitaDomicilios && ordenActiva.canal_venta !== 'DOMICILIO'
                                ? [
                                    {
                                      id: 'PASAR_DOMICILIO',
                                      label: 'Pasar a Domicilio',
                                      shortcut: 'ALT+D',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        setDomNombre(ordenActiva.cliente_nombre || '');
                                        setDomTelefono(ordenActiva.cliente_telefono || '');
                                        setDomDireccion(ordenActiva.cliente_direccion || '');
                                        setDomModoConversion(true);
                                        setShowDomicilioModal(true);
                                      },
                                    },
                                  ] as TableActionOption[]
                                : []),
                              {
                                id: 'ASIGNAR_CLIENTE',
                                label: 'Asignar Cliente',
                                shortcut: 'ALT+C',
                                onSelect: () => {
                                  setShowMobileTicketActions(false);
                                  setAsignarNombre(ordenActiva.cliente_nombre || '');
                                  setAsignarTel(ordenActiva.cliente_telefono || '');
                                  setShowAsignarClienteModal(true);
                                },
                              },
                              {
                                id: 'ASIGNAR_PERSONAL',
                                label: 'Asignar Personal',
                                shortcut: 'ALT+M',
                                onSelect: () => {
                                  setShowMobileTicketActions(false);
                                  const curIdx = operarios.findIndex((o) => o.nombre_cajero === ordenActiva.mesero_nombre);
                                  setFocusedMeseroIdx(curIdx >= 0 ? curIdx : 0);
                                  setShowAsignarMeseroModal(true);
                                },
                              },
                            ]}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowMobileTicketActions((v) => !v)}
                          className="lg:hidden px-2.5 h-8 bg-white border border-black/20 text-[11px] font-mono font-bold uppercase cursor-pointer"
                        >
                          {showMobileTicketActions ? 'Ocultar ▲' : 'Acciones ▾'}
                        </button>
                      </div>
                    </div>

                    {(ordenActiva.pagos_detalle?.length || 0) > 0 && (() => {
                      const abonado = (ordenActiva.pagos_detalle || []).reduce(
                        (a, p) => a + Number(p.monto_aplicado || 0),
                        0
                      );
                      const falta = Math.max(0, Number(ordenActiva.gran_total || 0) - abonado);
                      return (
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 bg-emerald-600 text-white text-[11px] font-bold tabular-nums">
                            Pagos ({ordenActiva.pagos_detalle?.length}): {formatMoney(abonado)} · Falta {formatMoney(falta)}
                          </span>
                        </div>
                      );
                    })()}

                    <div className={`${showMobileTicketActions ? 'flex lg:hidden' : 'hidden'} items-center gap-1.5 flex-wrap`}>
                      {/* Acciones adicionales accesibles en móvil/tablet desde el mismo menú */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileTicketActions(false);
                          setAsignarNombre(ordenActiva.cliente_nombre || '');
                          setAsignarTel(ordenActiva.cliente_telefono || '');
                          setShowAsignarClienteModal(true);
                        }}
                        className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-zinc-900 flex items-center gap-1 cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Cliente</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileTicketActions(false);
                          const curIdx = operarios.findIndex((o) => o.nombre_cajero === ordenActiva.mesero_nombre);
                          setFocusedMeseroIdx(curIdx >= 0 ? curIdx : 0);
                          setShowAsignarMeseroModal(true);
                        }}
                        className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-sky-900 flex items-center gap-1 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Mesero</span>
                      </button>
                      {posConfig.habilitaComandasCocina && (
                        <button
                          type="button"
                          onClick={() => { setShowMobileTicketActions(false); handleImprimirPrecuenta(); }}
                          disabled={itemsActivos.length === 0 || busyAction}
                          className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-zinc-900 flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Precuenta</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setShowMobileTicketActions(false); handleEliminarTicket(); }}
                        disabled={busyAction}
                        className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Eliminar Cuenta</span>
                      </button>
                    </div>
                  </div>

                  {/* Lista Móvil de Ítems en Tarjetas Editoriales (< md) */}
                  <div className="flex-1 overflow-y-auto md:hidden divide-y divide-zinc-200 bg-white">
                    {itemsActivos.length === 0 ? (
                      <div className="py-16 px-4 text-center text-zinc-400">
                        <p className="font-semibold text-sm text-zinc-700">Cuenta vacía ({getOrdenTabLabel(ordenActiva)})</p>
                        <p className="text-xs mt-1 text-zinc-500">Toca &ldquo;Carta / Productos&rdquo; abajo para agregar ítems.</p>
                      </div>
                    ) : (
                      itemsActivos.map((it) => {
                        const isRowSel = selectedItemId === it.id;
                        return (
                          <div
                            key={`mob-it-${it.id}`}
                            onClick={() => {
                              setSelectedItemId(it.id);
                              setNavZone('TICKET');
                            }}
                            className={`p-3 space-y-2 transition-colors ${
                              isRowSel ? 'bg-blue-50/70 border-l-4 border-l-blue-600' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-zinc-900 leading-snug">
                                  {(Array.isArray(it.componentes_compuesto) &&
                                    it.componentes_compuesto.some((c: any) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA')) ||
                                  String(it.nombre_producto || '').startsWith('Menú del Día · ') ? (
                                    <span className="mr-1.5 px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 text-[9.5px] font-bold uppercase align-middle">
                                      Menú del Día
                                    </span>
                                  ) : null}
                                  {String(it.nombre_producto || '').replace(/^Menú del Día · /, '')}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{formatMoney(it.precio_unitario)} c/u</span>
                                  {posConfig.habilitaComandasCocina && (
                                    <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold border ${it.estado_comanda === 'COMANDADO' ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-zinc-100 text-zinc-700 border-zinc-200'}`}>
                                      {it.estado_comanda}
                                    </span>
                                  )}
                                </div>
                                {it.notas_comanda && (
                                  <div className="mt-1 inline-block px-2 py-0.5 bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-950">
                                    Cocina: {it.notas_comanda}
                                  </div>
                                )}
                              </div>
                              <div className="text-right font-extrabold text-sm tabular-nums text-zinc-950 shrink-0">
                                {formatMoney(it.subtotal)}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, -1); }}
                                  className="w-9 h-9 border border-zinc-300 bg-zinc-50 active:bg-zinc-200 flex items-center justify-center text-zinc-800 cursor-pointer"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="font-mono font-extrabold text-sm tabular-nums text-zinc-950 min-w-[28px] text-center">
                                  {it.cantidad}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, 1); }}
                                  className="w-9 h-9 border border-zinc-300 bg-zinc-50 active:bg-zinc-200 flex items-center justify-center text-zinc-800 cursor-pointer"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedItemId(it.id);
                                    setNotaItemTarget(it);
                                    setNotaItemText(it.notas_comanda || '');
                                  }}
                                  className="h-9 px-2.5 border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Nota</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void handleAnularItem(it); }}
                                  className="w-9 h-9 border border-zinc-200 text-zinc-500 hover:text-red-600 hover:border-red-300 flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Tabla Editorial (>= md) */}
                  <div className="flex-1 overflow-y-auto hidden md:block">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-zinc-100 border-b border-zinc-300 text-xs uppercase text-zinc-600 font-bold z-10">
                        <tr>
                          <th className="hidden xl:table-cell py-2.5 px-3 w-24 border-r border-zinc-200 bg-sky-50/70">Código</th>
                          <th className="py-2.5 px-3">Descripción del Producto</th>
                          <th className="py-2.5 px-3 text-right w-24">Precio</th>
                          <th className="py-2.5 px-3 text-center w-28">Cant.</th>
                          <th className="py-2.5 px-3 text-right w-28 border-x border-zinc-200 bg-emerald-50/70">Importe</th>
                          <th className="hidden xl:table-cell py-2.5 px-3 text-right w-20">Exist.</th>
                          {posConfig.habilitaComandasCocina && <th className="py-2.5 px-3 text-center w-24">Estado</th>}
                          <th className="py-2.5 px-2 text-center w-20">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 text-sm">
                        {itemsActivos.length === 0 ? (
                          <tr>
                            <td colSpan={posConfig.habilitaComandasCocina ? 8 : 7} className="py-24 text-center text-zinc-400">
                              <p className="font-semibold text-base text-zinc-600">Cuenta vacía ({getOrdenTabLabel(ordenActiva)})</p>
                              <p className="text-xs mt-1 text-zinc-500">Escanea un código, escribe un producto arriba o selecciona en el panel táctil.</p>
                            </td>
                          </tr>
                        ) : (
                          itemsActivos.map((it) => {
                            const isRowSel = selectedItemId === it.id;
                            const stock = it.producto_id ? (prodStockMap.get(it.producto_id) ?? 0) : 0;
                            return (
                              <tr
                                key={it.id}
                                ref={(el) => {
                                  ticketRowRefs.current[it.id] = el;
                                }}
                                onClick={() => {
                                  setSelectedItemId(it.id);
                                  setNavZone('TICKET');
                                }}
                                className={`cursor-pointer transition-colors ${
                                  isRowSel
                                    ? 'bg-blue-100/80 border-l-4 border-l-blue-600'
                                    : 'hover:bg-zinc-50'
                                }`}
                              >
                                <td className="hidden xl:table-cell py-3 px-3 font-mono text-xs text-zinc-600 border-r border-zinc-200/80 bg-sky-50/45">{it.codigo_producto || '—'}</td>
                                <td className="py-3 px-3 font-semibold text-[15px] text-zinc-900">
                                  <div>
                                    {(Array.isArray(it.componentes_compuesto) &&
                                      it.componentes_compuesto.some((c: any) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA')) ||
                                    String(it.nombre_producto || '').startsWith('Menú del Día · ') ? (
                                      <span className="mr-1.5 px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold uppercase align-middle">
                                        Menú del Día
                                      </span>
                                    ) : null}
                                    {String(it.nombre_producto || '').replace(/^Menú del Día · /, '')}
                                  </div>
                                  {it.notas_comanda && (
                                    <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100/90 border border-amber-300 text-xs font-semibold text-amber-950">
                                      Cocina: {it.notas_comanda}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-semibold tabular-nums text-zinc-700">{formatMoney(it.precio_unitario)}</td>
                                <td className="py-3 px-3">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, -1); }} className="w-8 h-8 border border-zinc-300 bg-white hover:bg-zinc-100 flex items-center justify-center text-zinc-700 cursor-pointer">
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="font-extrabold text-base tabular-nums text-zinc-950 min-w-[26px] text-center">{it.cantidad}</span>
                                    <button onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, 1); }} className="w-8 h-8 border border-zinc-300 bg-white hover:bg-zinc-100 flex items-center justify-center text-zinc-700 cursor-pointer">
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-right font-extrabold text-[15px] tabular-nums text-zinc-950 border-x border-zinc-200/80 bg-emerald-50/50">{formatMoney(it.subtotal)}</td>
                                <td className="hidden xl:table-cell py-3 px-3 text-right font-semibold tabular-nums text-xs text-zinc-500">{stock}</td>
                                {posConfig.habilitaComandasCocina && (
                                  <td className="py-3 px-3 text-center">
                                    <span className={`px-2 py-0.5 text-[11px] font-bold border ${it.estado_comanda === 'COMANDADO' ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-zinc-100 text-zinc-700 border-zinc-200'}`}>
                                      {it.estado_comanda}
                                    </span>
                                  </td>
                                )}
                                <td className="py-3 px-2 text-center">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      title="Ingresa solicitudes para cocina"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedItemId(it.id);
                                        setNotaItemTarget(it);
                                        setNotaItemText(it.notas_comanda || '');
                                      }}
                                      className="p-2 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 cursor-pointer"
                                    >
                                      <Pencil className="w-4 h-4" />
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); void handleAnularItem(it); }} className="p-2 text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer">
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-zinc-400 p-6 text-center">
                  <p className="font-semibold text-zinc-700">No hay cuentas abiertas</p>
                  <div className="flex flex-wrap justify-center gap-2 mt-3">
                    <button onClick={handleNuevaVentaMostrador} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer">+ Abrir Venta Mostrador</button>
                    {posConfig.habilitaMesas && (
                      <button onClick={() => setActiveTab('MESAS')} className="px-4 py-2 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-semibold text-xs cursor-pointer">Ver Mapa de Mesas</button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {touchMode && (
              <div className={`${mobilePosPane === 'CATALOG' ? 'flex' : 'hidden lg:flex'} w-full lg:w-[44%] xl:w-[40%] lg:max-w-[520px] lg:min-w-[340px] bg-zinc-50 flex-col min-h-0 overflow-hidden`}>
                <div className="p-2 border-b border-zinc-200 bg-white overflow-x-auto eliana-touch-scroll shrink-0">
                  <div className="inline-flex min-w-full items-center border border-zinc-300 divide-x divide-zinc-300 bg-white">
                    {categoriasProductos.map((c, cIdx) => {
                      const isCatActive = catFiltro === c;
                      const isCatFocused = navZone === 'CATEGORIES' && isCatActive;
                      return (
                        <button
                          key={c}
                          ref={(el) => {
                            categoryBtnRefs.current[cIdx] = el;
                          }}
                          onClick={() => {
                            setCatFiltro(c);
                            setFocusedProductIndex(0);
                            setNavZone('CATEGORIES');
                          }}
                          className={`flex-1 h-9 lg:h-8 px-3 font-mono text-[10px] font-bold uppercase tracking-[0.06em] whitespace-nowrap cursor-pointer transition-colors ${
                            isCatActive
                              ? isCatFocused
                                ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#2563EB]'
                                : 'bg-zinc-900 text-white'
                              : 'bg-white text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {catFiltro === 'MENÚ DEL DÍA' ? (
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                    <PosMenuDelDiaInline
                      productos={productos}
                      showSearchInput={false}
                      externalQuery={captureInput}
                      step={menuDiaStep}
                      onStepChange={(nextStep) => {
                        setMenuDiaStep(nextStep);
                        if (nextStep !== 'PRINCIPIO') setMenuDiaPrincipioUnfolded(false);
                        setFocusedProductIndex(0);
                        setNavZone('MENU_STEPS');
                      }}
                      principioUnfolded={menuDiaPrincipioUnfolded}
                      onPrincipioUnfoldedChange={setMenuDiaPrincipioUnfolded}
                      completedSteps={menuDiaCompleted}
                      completedBanner={menuDiaBanner}
                      onReset={handleResetMenuDia}
                      isStepBarFocused={navZone === 'MENU_STEPS'}
                      isGridFocused={navZone === 'PRODUCTS'}
                      focusedItemIndex={focusedProductIndex}
                      itemBtnRefs={menuDiaCardRefs}
                      onItemFocusChange={(idx) => {
                        setFocusedProductIndex(idx);
                        setNavZone('PRODUCTS');
                      }}
                      opcionesPrincipio={posConfig.opcionesPrincipioMenu}
                      onSelectProduct={(p) => {
                        setNavZone('PRODUCTS');
                        handlePickMenuDiaProduct(p);
                      }}
                      onSelectPrincipioTag={(tag) => {
                        setNavZone('PRODUCTS');
                        handlePickPrincipioTag(tag);
                      }}
                    />
                  </div>
                ) : (
                <div className="flex-1 overflow-y-auto p-2 sm:p-2.5">
                  <div className="border-t border-l border-zinc-300 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                    {productosFiltrados.map((p, pIdx) => {
                      const isProdFocused = navZone === 'PRODUCTS' && focusedProductIndex === pIdx;
                      return (
                        <button
                          key={p.id}
                          ref={(el) => {
                            productCardRefs.current[pIdx] = el;
                          }}
                          onClick={() => {
                            setFocusedProductIndex(pIdx);
                            setNavZone('PRODUCTS');
                            void handleAgregarProducto(p, 1);
                          }}
                          className={`p-2.5 sm:p-3 border-r border-b border-zinc-300 text-left flex flex-col justify-between min-h-[82px] cursor-pointer transition-colors ${
                            isProdFocused
                              ? 'bg-blue-50/70 shadow-[inset_0_0_0_2px_#2563EB]'
                              : 'bg-white hover:bg-zinc-50 active:bg-zinc-100'
                          }`}
                        >
                          <span className="font-semibold text-xs text-zinc-900 leading-snug line-clamp-2">{p.nombre}</span>
                          <div className="flex items-center justify-between mt-2 gap-1">
                            <span className="text-[10px] font-mono text-zinc-400 truncate">{p.codigo}</span>
                            <span className="text-xs font-mono font-bold tabular-nums text-zinc-900 bg-zinc-100 px-1.5 py-0.5 border border-zinc-200">{formatMoney(p.precio_total)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                )}
              </div>
            )}
          </div>

          {/* Barra Inferior Táctil Unificada para Celulares y Tablets Verticales (< lg) */}
          <div className="lg:hidden bg-white border-t border-zinc-300 px-2.5 py-2 safe-area-pb flex items-center gap-2 shrink-0">
            <div className="flex border border-zinc-300 divide-x divide-zinc-300 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setMobilePosPane('CATALOG')}
                className={`flex-1 h-11 px-2 font-mono text-[11px] font-bold uppercase tracking-[0.04em] truncate cursor-pointer ${
                  mobilePosPane === 'CATALOG'
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-50 text-zinc-700'
                }`}
              >
                Carta
              </button>
              <button
                type="button"
                onClick={() => setMobilePosPane('TICKET')}
                className={`flex-[1.35] h-11 px-2 font-mono text-[11px] font-bold uppercase tracking-[0.04em] truncate cursor-pointer ${
                  mobilePosPane === 'TICKET'
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-50 text-zinc-700'
                }`}
              >
                Cuenta ({itemsActivos.reduce((a, b) => a + Number(b.cantidad || 0), 0)}) · {formatMoney(ordenActiva?.gran_total || 0)}
              </button>
            </div>

            {isComanderoMode ? (
              <button
                type="button"
                onClick={() => void handleEnviarComanda(false)}
                disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}
                className="h-11 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ChefHat className="w-4 h-4" />
                <span>Comandar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void abrirModalCobro()}
                disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}
                className="h-11 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <CreditCard className="w-4 h-4" />
                <span>Cobrar</span>
              </button>
            )}
          </div>

          <footer className="hidden lg:flex bg-white border-t border-zinc-200 px-3 py-2 flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-semibold text-zinc-700 mr-2 tabular-nums">
                  {itemsActivos.reduce((a, b) => a + Number(b.cantidad || 0), 0)} Productos en la venta actual
                </span>
                {posConfig.habilitaComandasCocina && (
                  <>
                    <button onClick={() => void handleEnviarComanda(false)} disabled={!ordenActiva || busyAction} className="px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-40 text-xs font-bold text-zinc-700 flex items-center gap-1.5 cursor-pointer">
                      <ChefHat className="w-3.5 h-3.5 text-zinc-600" />
                      <span className="eliana-kbd px-1 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-[10px] font-mono font-bold text-zinc-600">
                        F6
                      </span>
                      <span>Comandar</span>
                    </button>
                    <button
                      onClick={() => void handleImprimirPrecuenta()}
                      disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}
                      className="px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 text-xs font-bold text-indigo-900 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5 text-indigo-700" />
                      <span>Precuenta</span>
                      <span className="eliana-kbd px-1 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-mono font-bold text-indigo-700">
                        ALT+P
                      </span>
                    </button>
                  </>
                )}
                <button onClick={handleEliminarTicket} disabled={!ordenActiva || busyAction} className="px-2.5 py-1 rounded-md border border-zinc-300 bg-white hover:bg-red-50 hover:border-red-300 disabled:opacity-40 text-xs font-semibold text-red-700 flex items-center gap-1.5 cursor-pointer">
                  <span>Eliminar</span>
                  <span className="eliana-kbd px-1 py-0.5 rounded bg-red-50 border border-red-200 text-[10px] font-mono font-semibold text-red-600">
                    SHIFT+DEL
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-4 text-xs bg-zinc-50 border border-zinc-200 rounded-md px-3 py-1 w-fit tabular-nums">
                <div><span className="text-zinc-500">Último Total: </span><span className="font-bold text-zinc-900">{formatMoney(lastPayment.total)}</span></div>
                <div><span className="text-zinc-500">Pagó Con: </span><span className="font-bold text-zinc-900">{formatMoney(lastPayment.pagoCon)}</span></div>
                <div><span className="text-zinc-500">Cambio: </span><span className="font-bold text-blue-700">{formatMoney(lastPayment.cambio)}</span></div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {isComanderoMode ? (
                <button
                  onClick={() => void handleEnviarComanda(false)}
                  disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}
                  className="px-6 py-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-base flex items-center gap-2 cursor-pointer"
                >
                  <ChefHat className="w-5 h-5" />
                  <span className="eliana-kbd px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-xs font-mono">F6</span>
                  <span>Enviar Comanda</span>
                </button>
              ) : (
                <button onClick={() => void abrirModalCobro()} disabled={!ordenActiva || itemsActivos.length === 0 || busyAction} className="px-6 py-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-base flex items-center gap-2 cursor-pointer">
                  <CreditCard className="w-5 h-5" />
                  <span className="eliana-kbd px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-xs font-mono">F12</span>
                  <span>Cobrar</span>
                </button>
              )}

              <div className="bg-zinc-100 text-zinc-950 px-5 py-2 rounded-lg border border-zinc-300 min-w-[180px] text-right">
                <div className="text-[10px] font-semibold uppercase text-zinc-500 leading-none">Total Cuenta</div>
                <div className="text-3xl font-extrabold tabular-nums tracking-tight leading-tight text-zinc-950">
                  {formatMoney(ordenActiva?.gran_total || 0)}
                </div>
              </div>
            </div>
          </footer>
        </div>

      {/* ==================== F2: MAPA DE MESAS (Keep-Alive DOM 0ms) ==================== */}
      {posConfig.habilitaMesas && (
        <div className={activeTab === 'MESAS' ? 'flex-1 flex flex-col p-2.5 sm:p-4 overflow-y-auto bg-zinc-100 safe-area-pb' : 'hidden'}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3 sm:mb-4">
            <div className="flex items-center border border-zinc-300 divide-x divide-zinc-300 bg-white overflow-x-auto eliana-touch-scroll">
              {zonasDisponibles.map((z, zIdx) => {
                const isZoneActive = zonaFiltro === z;
                const isZoneFocused = mesasNavZone === 'ZONES' && isZoneActive;
                return (
                  <button
                    key={z}
                    ref={(el) => {
                      zonaBtnRefs.current[zIdx] = el;
                    }}
                    onClick={() => {
                      setZonaFiltro(z);
                      setFocusedMesaIndex(0);
                      setMesasNavZone('ZONES');
                    }}
                    className={`h-9 sm:h-8 px-3.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isZoneActive
                        ? isZoneFocused
                          ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#2563EB]'
                          : 'bg-zinc-900 text-white'
                        : 'bg-white text-zinc-700 hover:bg-zinc-50'
                    }`}
                  >
                    {z}
                  </button>
                );
              })}
            </div>
            <button
              ref={ventaMostradorBtnRef}
              onClick={handleNuevaVentaMostrador}
              className="h-9 sm:h-8 px-4 bg-blue-600 hover:bg-blue-700 text-white font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" /> Venta Mostrador / Para Llevar
            </button>
          </div>

          <div className="border-t border-l border-zinc-300 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {mesasFiltradas.map((m, mIdx) => {
              const ocupada = m.estado !== 'LIBRE';
              const manualState = !ocupada ? m.estado_manual : null;
              const isMesaFocused = mesasNavZone === 'TABLES' && focusedMesaIndex === mIdx;
              const unitedNums = m.orden_activa ? getOrdenMesaNumeros(m.orden_activa, mesas) : [];
              const isUnited = unitedNums.length > 1;
              const badgeLabel =
                m.estado === 'PRECUENTA_IMPRESA'
                  ? 'PRECUENTA'
                  : ocupada
                    ? 'OCUPADA'
                    : manualState === 'OCUPADA_PAGADA'
                      ? 'OCUPADA · PAGÓ'
                      : manualState === 'RESERVADA'
                        ? 'RESERVADA'
                        : manualState === 'FUERA_SERVICIO'
                          ? 'FUERA SERVICIO'
                          : 'LIBRE';
              const badgeCls =
                m.estado === 'PRECUENTA_IMPRESA'
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : ocupada
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : manualState === 'OCUPADA_PAGADA'
                      ? 'bg-indigo-50 text-indigo-800 border-indigo-300'
                      : manualState === 'RESERVADA'
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : manualState === 'FUERA_SERVICIO'
                          ? 'bg-rose-50 text-rose-800 border-rose-300'
                          : 'bg-zinc-100 text-zinc-600 border-zinc-200';
              return (
                <div
                  key={m.id}
                  ref={(el) => {
                    mesaCardRefs.current[mIdx] = el as unknown as HTMLButtonElement | null;
                  }}
                  data-testid={`pos-mesa-card-${m.numero}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setFocusedMesaIndex(mIdx);
                    setMesasNavZone('TABLES');
                    void handleAbrirMesa(m);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleAbrirMesa(m);
                    }
                  }}
                  className={`p-4 border-r border-b border-zinc-300 text-left cursor-pointer flex flex-col justify-between min-h-[126px] transition-colors ${
                    isMesaFocused
                      ? 'bg-blue-50/70 shadow-[inset_0_0_0_2px_#2563EB]'
                      : m.estado === 'PRECUENTA_IMPRESA'
                        ? 'bg-white shadow-[inset_0_0_0_2px_#2563EB]'
                        : ocupada
                          ? 'bg-white shadow-[inset_0_0_0_2px_#111111]'
                          : manualState === 'OCUPADA_PAGADA'
                            ? 'bg-indigo-50/30 shadow-[inset_0_0_0_2px_#4F46E5]'
                            : manualState === 'RESERVADA'
                              ? 'bg-amber-50/30 shadow-[inset_0_0_0_2px_#D97706]'
                              : manualState === 'FUERA_SERVICIO'
                                ? 'bg-zinc-100 opacity-80 shadow-[inset_0_0_0_2px_#71717A]'
                                : 'bg-white hover:bg-zinc-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-base text-zinc-900">{m.nombre}</span>
                    <span className={`font-mono text-[9.5px] font-bold px-1.5 py-0.5 border uppercase ${badgeCls}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-0.5">
                    <span className="font-mono text-[10px] text-zinc-500">{m.zona}</span>
                    {isUnited && (
                      <span className="font-mono text-[9.5px] font-bold px-1.5 py-0.5 bg-sky-50 border border-sky-300 text-sky-900 uppercase">
                        UNIDA · M{unitedNums.join('+')}
                      </span>
                    )}
                  </div>
                  {ocupada && m.orden_activa ? (
                    <div className="mt-2 pt-2 border-t border-zinc-200">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold tabular-nums text-zinc-950">{formatMoney(m.orden_activa.gran_total)}</div>
                        {(m.abierta_at || m.orden_activa.created_at) && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-bold tabular-nums text-amber-900">
                            <Clock className="w-3 h-3" />
                            <PosLiveDuration sinceIso={m.abierta_at || m.orden_activa.created_at!} />
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500">{m.orden_activa.items?.length || 0} ítems • {m.mesero_actual || cajeroNombre}</div>
                      <div className="mt-1 flex items-center gap-1 flex-wrap">
                        {(m.caja_ocupante || m.orden_activa.caja_nombre) && (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-[10px] font-bold text-zinc-700">
                            Caja: {m.caja_ocupante || m.orden_activa.caja_nombre}
                          </span>
                        )}
                        {m.orden_activa.estado_cocina && m.orden_activa.estado_cocina !== 'PENDIENTE' && m.orden_activa.estado_cocina !== 'ENTREGADO' && (
                          <span
                            className={`inline-block px-1.5 py-0.5 border text-[10px] font-bold ${
                              m.orden_activa.estado_cocina === 'LISTO'
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : m.orden_activa.estado_cocina === 'PREPARANDO'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-blue-100 text-blue-900 border-blue-300'
                            }`}
                          >
                            {m.orden_activa.estado_cocina === 'LISTO'
                              ? 'Cocina: ¡Listo!'
                              : m.orden_activa.estado_cocina === 'PREPARANDO'
                                ? 'Cocina: Preparando'
                                : 'Cocina: Nuevo'}
                          </span>
                        )}
                        {(m.orden_activa.pagos_detalle?.length || 0) > 0 && (() => {
                          const abonado = (m.orden_activa.pagos_detalle || []).reduce(
                            (a, p) => a + Number(p.monto_aplicado || 0),
                            0
                          );
                          const falta = Math.max(0, Number(m.orden_activa.gran_total || 0) - abonado);
                          return (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-200 text-[10px] font-bold tabular-nums text-emerald-900">
                              Pagado {formatMoney(abonado)} · Falta {formatMoney(falta)}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  ) : manualState ? (
                    <div className="mt-2 pt-2 border-t border-zinc-200 space-y-1">
                      <div className="text-[11px] font-semibold text-zinc-800 line-clamp-2">
                        {m.motivo_estado || 'Sin motivo'}
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-500">
                        <span className="truncate">{m.mesero_actual || m.estado_manual_por || ''}</span>
                        <span className="font-mono font-bold text-blue-700 shrink-0">Gestionar →</span>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-xs text-zinc-500 font-medium">Clic para abrir</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setManualStateMesaTarget(m);
                        }}
                        className="px-2 py-0.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-[10px] font-mono font-semibold text-zinc-700 cursor-pointer"
                        title="Marcar ocupada (ya pagó), reservada o fuera de servicio"
                      >
                        Estado
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== DOMICILIOS ==================== */}
      {activeTab === 'COCINA' && posConfig.habilitaComandasCocina && (
        <div className="flex-1 min-h-0 overflow-hidden">
          <KitchenKanbanBoard
            ordenes={ordenes}
            nowMs={Date.now()}
            themeMode={themeMode}
            busy={busyAction}
            onRefresh={() => void fetchPosState('live')}
            onMoveEstado={async (ordenId, nextEstado) => {
              setOrdenes((prev) =>
                prev.map((o) => (o.id === ordenId ? { ...o, estado_cocina: nextEstado } : o))
              );
              try {
                await posFetch('/api/pos/kds', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ orden_id: ordenId, estado_cocina: nextEstado }),
                });
                void fetchPosState('live');
              } catch (err: unknown) {
                notify('err', err instanceof Error ? err.message : 'Error actualizando cocina');
              }
            }}
          />
        </div>
      )}

      {activeTab === 'DOMICILIOS' && posConfig.habilitaDomicilios && (
        <div className="flex-1 flex flex-col p-4 overflow-y-auto space-y-4 bg-zinc-100">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">Despacho de Domicilios</h2>
              <p className="text-xs text-zinc-500">
                Enter: Nuevo Domicilio · ↑↓←→: navegar domicilios · Enter en tarjeta: abrir ticket
              </p>
            </div>
            <button
              onClick={() => setShowDomicilioModal(true)}
              className={`px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer ${
                domNavMode === 'NEW_BTN' ? 'ring-2 ring-blue-400 ring-offset-2' : ''
              }`}
            >
              <Bike className="w-4 h-4" /> + Nuevo Domicilio
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {ordenesDomicilio.map((dom, domIdx) => {
              const isDomFocused = domNavMode === 'CARDS' && focusedDomIdx === domIdx;
              return (
              <div
                key={dom.id}
                ref={(el) => {
                  domCardRefs.current[domIdx] = el;
                }}
                onClick={() => {
                  setDomNavMode('CARDS');
                  setFocusedDomIdx(domIdx);
                }}
                className={`bg-white rounded-lg border p-4 flex flex-col justify-between transition ${
                  isDomFocused ? 'border-blue-600 ring-2 ring-blue-500 shadow-md' : 'border-zinc-200'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-zinc-900">{dom.consecutivo}</span>
                    <div className="flex items-center gap-1.5">
                      {dom.estado !== 'FACTURADA' && dom.created_at && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 tabular-nums inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <PosLiveDuration sinceIso={dom.created_at} />
                        </span>
                      )}
                      {dom.caja_nombre && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800">
                          Caja: {dom.caja_nombre}
                        </span>
                      )}
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700">{dom.estado_domicilio || dom.estado}</span>
                    </div>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-zinc-800">{dom.cliente_nombre}</div>
                  <div className="text-xs text-zinc-600">{dom.cliente_telefono}</div>
                  <div className="text-xs text-zinc-600">{dom.cliente_direccion}</div>
                  <div className="text-xs text-zinc-500 mt-1">Repartidor: <b>{dom.domiciliario_nombre || 'Sin asignar'}</b> • Envío: {formatMoney(dom.costo_domicilio)}</div>
                </div>
                <div className="mt-3 pt-2 border-t border-zinc-100 flex items-center justify-between gap-2">
                  <span className="font-bold tabular-nums text-zinc-950">{formatMoney(dom.gran_total)}</span>
                  <div className="flex gap-1.5 flex-wrap">
                    {dom.estado !== 'FACTURADA' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDomiciliarioDraftName(dom.domiciliario_nombre || '');
                          setDomiciliarioTargetOrden(dom);
                        }}
                        className="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-semibold cursor-pointer"
                      >
                        {dom.domiciliario_nombre ? 'Cambiar Rep.' : 'Asignar Domiciliario'}
                      </button>
                    )}
                    {dom.estado !== 'FACTURADA' && (
                      <button onClick={() => { setOrdenActivaId(dom.id); setActiveTab('VENTAS'); }} className="px-2.5 py-1 rounded bg-zinc-900 text-white text-xs font-semibold cursor-pointer">Abrir (F1)</button>
                    )}
                    {dom.estado_domicilio === 'EN_PREPARACION' && (
                      <button onClick={async () => { await executePosAction('ACTUALIZAR_ESTADO_DOMICILIO', { orden_id: dom.id, estado_domicilio: 'EN_RUTA' }); fetchPosState(); }} className="px-2.5 py-1 rounded bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold cursor-pointer">En Ruta</button>
                    )}
                    {dom.estado_domicilio === 'EN_RUTA' && (
                      <button onClick={async () => { await executePosAction('ACTUALIZAR_ESTADO_DOMICILIO', { orden_id: dom.id, estado_domicilio: 'ENTREGADO' }); fetchPosState(); }} className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-semibold cursor-pointer">Entregado</button>
                    )}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'CRM_PEDIDOS' && !isComanderoMode && (
        <PosCrmOrdersModule
          pedidos={pedidosCrm}
          currentCajaNombre={cajaNombre}
          busyAction={busyAction}
          onTomarPedidoEnCaja={async (ped) => {
            setBusyAction(true);
            try {
              const res = await executePosAction('TOMAR_PEDIDO_CRM_EN_CAJA', {
                pedido_id: ped.id,
              });
              if (res?.orden?.id) {
                const newOrd = { ...(res.orden as PosOrden), items: (res.items as PosOrdenItem[]) || [] };
                setOrdenes((prev) => {
                  const exists = prev.some((o) => o.id === newOrd.id);
                  return exists ? prev.map((o) => (o.id === newOrd.id ? newOrd : o)) : [newOrd, ...prev];
                });
                setPedidosCrm((prev) =>
                  prev.map((p) =>
                    p.id === ped.id
                      ? { ...p, estado_operativo: 'TOMADO_EN_CAJA', pos_orden_id: newOrd.id, caja_asignada_nombre: cajaNombre, cajero_asignado_nombre: cajeroNombre }
                      : p
                  )
                );
                activeOrdenIdSyncRef.current = newOrd.id;
                setOrdenActivaId(newOrd.id);
                setActiveTab('VENTAS');
                notify('ok', `Pedido ${ped.codigo_pedido} abierto en caja.`);
                void fetchPosState('live');
              }
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'No se pudo abrir el pedido CRM');
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* ==================== F3: PRODUCTOS ==================== */}
      {activeTab === 'PRODUCTOS' && (
        <PosProductsModule
          productos={productos}
          categorias={categorias}
          canEditProducts={canEditProducts}
          busyAction={busyAction}
          onSaveMenuDiaStep={async (updates) => {
            setBusyAction(true);
            try {
              await executePosAction('GUARDAR_SUGERENCIA_MENU_DIA', { items: updates });
              await fetchPosState('full');
              notify('ok', 'Sugerencias de Menú del Día actualizadas.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error actualizando Menú del Día');
            } finally {
              setBusyAction(false);
            }
          }}
          onSaveCompound={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('GUARDAR_COMPUESTO_PRODUCTO', payload);
              await fetchPosState('full');
              notify('ok', 'Configuración de plato compuesto guardada.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error guardando plato compuesto');
            } finally {
              setBusyAction(false);
            }
          }}
          onSaveProducto={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('GUARDAR_PRODUCTO_POS', payload);
              await fetchPosState('full');
              notify('ok', 'Producto guardado correctamente.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error guardando producto');
            } finally {
              setBusyAction(false);
            }
          }}
          onDeleteProducto={async (id) => {
            setBusyAction(true);
            try {
              await executePosAction('ELIMINAR_PRODUCTO_POS', { id });
              await fetchPosState('full');
              notify('ok', 'Producto eliminado del catálogo.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error eliminando producto');
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* ==================== F4: INVENTARIO ==================== */}
      {activeTab === 'INVENTARIO' && (
        <PosInventoryModule
          productos={productos}
          movimientos={movimientosInventario}
          busyAction={busyAction}
          onAjustarInventario={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('AJUSTAR_INVENTARIO_POS', payload);
              await fetchPosState('full');
              notify('ok', 'Movimiento de inventario registrado.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error actualizando inventario');
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* ==================== CORTE DE CAJA (3 COLUMNAS CONSERVADAS) ==================== */}
      {activeTab === 'CORTE' && (
        <PosCashCutView
          config={posConfig}
          cajaNombre={cajaNombre}
          cajeroNombre={cajeroNombre}
          onOpenDrawerForCount={async () => {
            await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
          }}
          canViewAllCajas={
            posConfig.rolTerminal === 'PRINCIPAL' ||
            user?.role === 'ADMIN' ||
            user?.role === 'GESTOR'
          }
          mesasAbiertasCount={mesas.filter((m) => m.estado !== 'LIBRE').length}
          sesionActiva={sesionActiva}
          resumenDia={resumenDia}
          consolidadoDia={consolidadoDia}
          sesionesHoy={sesionesHoy}
          salidasDiaCaja={salidasDiaCaja}
          abonosEfectivoHoy={abonosEfectivoHoy}
          entradasEfectivoHoy={entradasEfectivoHoy}
          devolucionesEfectivoHoy={devolucionesEfectivoHoy}
          corteDepartamentos={corteDepartamentos}
          flujoEfectivoDetallado={flujoEfectivoDetallado}
          consumosInternosHoy={consumosInternosHoy}
          eventosTurno={eventosTurno}
          ordenesTurno={ordenesFacturadasHoy}
          busyAction={busyAction}
          onExecuteCierre={async (tipo, contado, obs, datafonosContados, transfContadas) => {
            setBusyAction(true);
            try {
              const res = await executePosAction(tipo, {
                sesion_id: sesionActiva?.id,
                efectivo_contado: contado,
                datafonos_contados: datafonosContados ?? resumenDia.totalDatafono,
                transferencias_contadas: transfContadas ?? resumenDia.totalTransferencia,
                observaciones: obs,
              });
              if (tipo === 'CIERRE_PARCIAL_TURNO') {
                setForceBlankCashierAfterCut(true);
              }
              await fetchPosState();
              notify('ok', `${tipo === 'CIERRE_TOTAL_CAJA' ? 'Cierre Total (Z)' : 'Cierre Parcial (X)'} ejecutado.`);
              return (res.resumen as CierreResumen) || null;
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error ejecutando cierre');
              return null;
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* ==================== MODAL F12: COBRAR O CONSUMO INTERNO ==================== */}
      {showCobroModal && ordenActiva && (
        <PosCheckoutModal
          ordenActiva={ordenActiva}
          itemsActivos={itemsActivos}
          productos={productos}
          operarios={operarios}
          creditosClientes={creditosClientes}
          habilitaPropinas={posConfig.habilitaPropinas}
          busyAction={busyAction}
          hasPendingKitchenItems={
            posConfig.habilitaComandasCocina &&
            pendingKitchenItems.length > 0
          }
          isUncommandedModalOpen={showUncommandedComandaModal}
          onRequestSendComandaBeforePay={() => setShowUncommandedComandaModal(true)}
          onClose={cerrarModalCobro}
          onRegistrarPagoParcial={async (pago) => {
            try {
              const res = await executePosAction('REGISTRAR_PAGO_PARCIAL', {
                orden_id: ordenActiva.id,
                ...pago,
              });
              await fetchPosState();
              notify('ok', `Pago parcial de ${formatMoney(pago.monto_aplicado)} guardado.`);
              return res?.pago || null;
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error guardando pago parcial');
              return null;
            }
          }}
          onEliminarPagoParcial={async (pagoId) => {
            try {
              await executePosAction('ELIMINAR_PAGO_PARCIAL', {
                orden_id: ordenActiva.id,
                pago_id: pagoId,
              });
              await fetchPosState();
              notify('ok', 'Pago parcial eliminado.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error eliminando pago parcial');
            }
          }}
          onConfirmarCobro={handleConfirmarCobro}
        />
      )}

      {/* Modal Asignar Cliente / Personal (Inteligente: Teléfono opcional primero + Nombre + Creación rápida) */}
      {showAsignarClienteModal && (
        <PosAssignClientModal
          initialNombre={asignarNombre}
          initialTelefono={asignarTel}
          busyAction={busyAction}
          notify={notify}
          onAssign={handleAsignarClienteValores}
          onClose={() => {
            setShowAsignarClienteModal(false);
            focusCapture();
          }}
        />
      )}

      {/* Modal Confirmación Cancelar Ticket (Shift + Supr) */}
      {showCancelarTicketModal && ordenActiva && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-zinc-300 max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Cancelar Ticket</h3>
                <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
                  ¿Desea cancelar el ticket <b className="text-zinc-950">{getOrdenTabLabel(ordenActiva)}</b> por monto de{' '}
                  <b className="text-red-700 tabular-nums">{formatMoney(ordenActiva.gran_total)}</b>?
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCancelarTicketModal(false);
                  focusCapture();
                }}
                className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setShowCancelarTicketModal(false);
                  focusCapture();
                }}
                className="px-4 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                autoFocus
                disabled={busyAction}
                onClick={() => void handleConfirmarCancelarTicket()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer focus:outline-none focus:ring-2 focus:ring-red-400"
              >
                {busyAction ? 'Cancelando...' : 'Aceptar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal F11 */}
      {showMayoreoModal && (
        <div className="fixed inset-0 z-[10000] bg-zinc-200 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-zinc-300 max-w-sm w-full p-5 space-y-3 shadow-xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-zinc-900">F11 — Ajustar Precio / Cantidad</h3>
              <button onClick={() => setShowMayoreoModal(false)} className="p-1 text-zinc-500 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="font-semibold text-zinc-700 block mb-1">Cantidad</label><input type="number" step="any" value={mayoreoCantidad} onChange={(e) => setMayoreoCantidad(Number(e.target.value || 1))} className={`w-full px-2.5 py-1.5 border border-zinc-300 rounded-md font-bold ${noSpinnerClass}`} /></div>
              <div><label className="font-semibold text-zinc-700 block mb-1">Precio Unitario ($)</label><input type="number" value={mayoreoPrecio} onChange={(e) => setMayoreoPrecio(Number(e.target.value || 0))} className={`w-full px-2.5 py-1.5 border border-zinc-300 rounded-md font-bold ${noSpinnerClass}`} /></div>
            </div>
            <div><label className="font-semibold text-zinc-700 block mb-1">Nota / Observación</label><input type="text" value={mayoreoNotas} onChange={(e) => setMayoreoNotas(e.target.value)} placeholder="Ej. Término 3/4, precio mayoreo..." className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md" /></div>
            <button onClick={handleGuardarMayoreo} disabled={busyAction} className="w-full py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer">Aplicar Cambios</button>
          </div>
        </div>
      )}

      <PosManualDrawerModal
        isOpen={showManualDrawerModal}
        busy={busyAction}
        cajaNombre={cajaNombre}
        cajeroNombre={cajeroNombre}
        drawers={getAccessibleDrawersForTerminal(boundCaja, dispositivos)}
        onClose={() => setShowManualDrawerModal(false)}
        onConfirm={async (motivo, targetDispositivoId) => {
          setBusyAction(true);
          try {
            const targetDisp = targetDispositivoId
              ? dispositivos.find((d) => d.id === targetDispositivoId) || null
              : getAccessibleDrawersForTerminal(boundCaja, dispositivos)[0] || null;
            const res = await executePosAction('REGISTRAR_APERTURA_CAJON_SIN_VENTA', {
              motivo: targetDisp ? `${motivo} [Monedero: ${targetDisp.nombre_monedero || targetDisp.nombre}]` : motivo,
            });
            const consecutivo = String(res?.consecutivo || `AC-${Date.now().toString().slice(-6)}`);
            if (targetDisp) {
              await executeOpenTargetDrawer({
                targetDispositivo: targetDisp,
                actorCaja: boundCaja,
                cajasCatalogo,
              });
            } else {
              await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
            }
            await safePrintTicket(
              {
                titulo: 'APERTURA MANUAL DE CAJÓN',
                subtitulo: 'Sin venta ni movimiento de dinero',
                consecutivo,
                fecha: new Date().toLocaleString('es-CO'),
                caja: cajaNombre,
                cajero: cajeroNombre,
                canal: 'MOSTRADOR_LLEVAR',
                items: [
                  {
                    nombre: `Motivo: ${motivo}`,
                    cantidad: 1,
                    precioUnitario: 0,
                    subtotal: 0,
                  },
                ],
                subtotal: 0,
                total: 0,
                footer: `Soporte PDF: ${consecutivo}`,
              },
              'CAJA'
            );
            setShowManualDrawerModal(false);
            focusCapture();
            notify('ok', `Cajón abierto · Comprobante ${consecutivo} impreso y guardado en PDF.`);
          } catch (err: unknown) {
            notify('err', err instanceof Error ? err.message : 'Error registrando apertura de cajón');
          } finally {
            setBusyAction(false);
          }
        }}
      />

      <PosUncommandedKitchenModal
        isOpen={showUncommandedComandaModal}
        busy={busyAction}
        pendingItems={pendingKitchenItems}
        onClose={() => setShowUncommandedComandaModal(false)}
        onConfirmAndSend={async (notaCocina) => {
          if (!ordenActiva) return;
          const pendingItems = pendingKitchenItems;
          setBusyAction(true);
          try {
            const res = await executePosAction('ENVIAR_COMANDA', {
              orden_id: ordenActiva.id,
              nota_comanda_general: notaCocina,
            });
            const comandados =
              Array.isArray(res.comandados) && res.comandados.length > 0
                ? (res.comandados as PosOrdenItem[])
                : pendingItems;
            // Actualizar estado local en <10ms para que el botón de Cobrar ya quede libre
            const comandadosIds = new Set(comandados.map((c) => c.id));
            setOrdenes((prev) =>
              prev.map((o) =>
                o.id === ordenActiva.id
                  ? {
                      ...o,
                      estado_cocina: 'NUEVO',
                      items: (o.items || []).map((it) =>
                        it.estado_comanda === 'PENDIENTE' || comandadosIds.has(it.id)
                          ? {
                              ...it,
                              estado_comanda: 'COMANDADO',
                              estado_kds: 'NUEVO',
                              notas_comanda: notaCocina
                                ? it.notas_comanda
                                  ? `${it.notas_comanda} · ${notaCocina}`
                                  : notaCocina
                                : it.notas_comanda,
                            }
                          : it
                      ),
                    }
                  : o
              )
            );
            setShowUncommandedComandaModal(false);
            notify('ok', 'Comanda enviada a cocina. Presiona ENTER para confirmar el pago.');
            void safePrintTicket(
              {
                titulo: 'COMANDA COCINA',
                subtitulo: notaCocina ? `NOTA: ${notaCocina}` : undefined,
                consecutivo: ordenActiva.consecutivo,
                fecha: new Date().toLocaleString('es-CO'),
                caja: cajaNombre,
                cajero: cajeroNombre,
                mesero: ordenActiva.mesero_nombre || cajeroNombre,
                canal: ordenActiva.canal_venta,
                mesaNumero: ordenActiva.mesa_numero,
                clienteNombre: ordenActiva.cliente_nombre,
                clienteTelefono: ordenActiva.cliente_telefono,
                clienteDireccion: ordenActiva.cliente_direccion,
                domiciliarioNombre: ordenActiva.domiciliario_nombre,
                items: comandados.map((x) => ({
                  nombre: x.nombre_producto,
                  cantidad: x.cantidad,
                  precioUnitario: x.precio_unitario,
                  subtotal: x.subtotal,
                  notas: x.notas_comanda || (notaCocina || null),
                })),
                subtotal: comandados.reduce((a, b) => a + Number(b.subtotal || 0), 0),
                total: comandados.reduce((a, b) => a + Number(b.subtotal || 0), 0),
              },
              'COCINA'
            );
          } catch (err: unknown) {
            notify('err', err instanceof Error ? err.message : 'Error enviando comanda');
          } finally {
            setBusyAction(false);
          }
        }}
      />

      {/* Modal INS */}
      {showVariosModal && (
        <div className="fixed inset-0 z-[10000] bg-zinc-200 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-zinc-300 max-w-sm w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-zinc-900">INS — Agregar Artículo Varios</h3>
              <button onClick={() => setShowVariosModal(false)} className="p-1 text-zinc-500 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <input type="text" value={variosNombre} onChange={(e) => setVariosNombre(e.target.value)} placeholder="Descripción" className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm font-medium" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={variosCantidad} onChange={(e) => setVariosCantidad(Number(e.target.value || 1))} placeholder="Cant." className={`px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold ${noSpinnerClass}`} />
              <input type="number" value={variosPrecio} onChange={(e) => setVariosPrecio(Number(e.target.value || 0))} placeholder="Precio" className={`px-3 py-2 border border-zinc-300 rounded-md text-sm font-bold ${noSpinnerClass}`} />
            </div>
            <button onClick={handleAgregarVarios} className="w-full py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer">Agregar a la Cuenta</button>
          </div>
        </div>
      )}

      {/* Modal Selección Rápida de Principio (al ingresar Porc principio con panel oculto o búsqueda inteligente) */}
      <PosPrincipioSelectorModal
        isOpen={Boolean(principioModalTarget)}
        productName={principioModalTarget?.productName}
        isDark={themeMode === 'DARK'}
        opcionesPrincipio={posConfig.opcionesPrincipioMenu}
        onClose={() => {
          setPrincipioModalTarget(null);
          focusCapture();
        }}
        onSelect={(tag) => {
          const target = principioModalTarget;
          setPrincipioModalTarget(null);
          if (!target) {
            focusCapture();
            return;
          }
          const formattedNote = tag === 'Sin Principio' ? 'Sin Principio' : `Principio: ${tag}`;
          setOrdenes((prev) =>
            prev.map((o) =>
              o.id === target.ordenId || (optimisticOrderIdMapRef.current[target.ordenId] && o.id === optimisticOrderIdMapRef.current[target.ordenId])
                ? {
                    ...o,
                    items: (o.items || []).map((it) => {
                      if (it.id !== target.itemId && optimisticItemIdMapRef.current[target.itemId] !== it.id) {
                        return it;
                      }
                      const prevNote = (it.notas_comanda || '').trim();
                      const nextNote = prevNote ? `${prevNote} · ${formattedNote}` : formattedNote;
                      return { ...it, notas_comanda: nextNote };
                    }),
                  }
                : o
            )
          );
          inFlightPosMutationsRef.current += 1;
          orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
            try {
              const realItemId = optimisticItemIdMapRef.current[target.itemId] || target.itemId;
              await executePosAction('ACTUALIZAR_NOTA_ITEM', {
                item_id: realItemId,
                notas_comanda: formattedNote,
              });
            } catch {
              // ignore transient error
            } finally {
              inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
              scheduleDebouncedLiveSync();
            }
          });
          focusCapture();
        }}
      />

      {showMyMovementsModal && (
        <ComanderoMyMovementsModal
          isOpen={showMyMovementsModal}
          waiterName={cajeroNombre}
          isDark={themeMode === 'DARK'}
          onClose={() => setShowMyMovementsModal(false)}
        />
      )}

      {/* Modal CTRL+P */}
      {showArtComunModal && (
        <div className="fixed inset-0 z-[10000] bg-zinc-200 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-zinc-300 max-w-lg w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-zinc-900">CTRL+P — Artículos Comunes</h3>
              <button onClick={() => setShowArtComunModal(false)} className="p-1 text-zinc-500 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {productosComunes.map((p) => (
                <button key={p.id} onClick={() => { handleAgregarProducto(p, 1); setShowArtComunModal(false); }} className="p-3 rounded-lg border border-zinc-200 hover:border-zinc-400 hover:bg-zinc-50 text-left cursor-pointer">
                  <div className="font-semibold text-xs text-zinc-900 line-clamp-2">{p.nombre}</div>
                  <div className="font-bold text-xs tabular-nums text-zinc-700 mt-1">{formatMoney(p.precio_total)}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal F7 / F8 sincronizado con Libro de Caja y Recibo de Caja único */}
      {cashFlowModal && (
        <PosCashFlowModal
          mode={cashFlowModal}
          sesionId={sesionActiva?.id || null}
          busyAction={busyAction}
          executePosAction={executePosAction}
          onCompleted={async () => {
            await fetchPosState();
          }}
          onClose={() => {
            setCashFlowModal(null);
            focusCapture();
          }}
          notify={notify}
        />
      )}

      {/* ==================== F5: VENTAS Y DEVOLUCIONES (INTEGRADO) ==================== */}
      {activeTab === 'VENTAS_DIA' && (
        <PosSalesHistoryView
          currentCajaNombre={cajaNombre}
          cajasAbiertasHoy={cajasAbiertasHoy}
          ordenesFacturadas={ordenesFacturadasHoy}
          consumosInternosHoy={consumosInternosHoy}
          ordenesAnuladas={ordenesAnuladasHoy}
          devolucionesDia={devolucionesDia}
          sesionesHoy={sesionesHoy}
          currentSesionId={sesionActiva?.id || null}
          cajeroActualNombre={cajeroNombre}
          busyAction={busyAction}
          onReimprimirOrden={async (orden) => {
            const isAnulada = orden.estado === 'ANULADA';
            const anuladoPor =
              orden.items?.find((it) => it.anulado_por)?.anulado_por ||
              orden.cajero_nombre;
            await safePrintTicket({
              titulo: isAnulada ? 'TICKET CANCELADO' : 'COPIA DE FACTURA POS',
              esAnulado: isAnulada,
              motivoAnulacion: isAnulada ? (orden.cancelado_motivo || orden.observaciones || 'Ticket anulado') : null,
              anuladoPor: isAnulada ? anuladoPor : null,
              consecutivo: orden.consecutivo,
              fecha: orden.fecha,
              caja: orden.caja_nombre,
              cajero: orden.cajero_nombre,
              mesero: orden.mesero_nombre || orden.cajero_nombre,
              canal: orden.canal_venta,
              mesaNumero: orden.mesa_numero,
              clienteNombre: orden.cliente_nombre,
              clienteTelefono: orden.cliente_telefono,
              clienteDireccion: orden.cliente_direccion,
              domiciliarioNombre: orden.domiciliario_nombre,
              items: orden.items.map((it) => ({
                nombre: it.nombre_producto,
                cantidad: it.cantidad,
                precioUnitario: it.precio_unitario,
                subtotal: it.subtotal,
                tarifaImpoconsumo: it.tarifa_impuesto ?? (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
                notas: it.notas_comanda,
              })),
              subtotal: orden.subtotal_bruto,
              descuento: orden.descuento,
              propina: orden.propina,
              costoDomicilio: orden.costo_domicilio,
              total: isAnulada ? 0 : orden.gran_total,
              metodoPago: isAnulada ? 'ANULADO ($0)' : orden.metodo_pago,
              pagoEfectivo: isAnulada ? 0 : orden.pago_efectivo,
              pagoDatafono: isAnulada ? 0 : orden.pago_datafono,
              pagoTransferencia: isAnulada ? 0 : orden.pago_transferencia,
              pagoCredito: isAnulada ? 0 : (orden as unknown as { pago_credito?: number }).pago_credito,
              efectivoRecibido: isAnulada ? undefined : (orden as unknown as { efectivo_recibido?: number }).efectivo_recibido,
              cambio: isAnulada ? undefined : (orden as unknown as { cambio_entregado?: number }).cambio_entregado,
            });
            notify('ok', isAnulada ? `Copia de ticket cancelado ${orden.consecutivo} enviada.` : `Copia de ${orden.consecutivo} enviada.`);
          }}
          onDevolverItem={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('DEVOLVER_ITEM_FACTURADO', payload);
              await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
              await fetchPosState();
              notify('ok', 'Devolución en efectivo registrada y descontada del cuadre.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error procesando devolución');
            } finally {
              setBusyAction(false);
            }
          }}
          onDevolverTicketCompleto={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('DEVOLVER_TICKET_COMPLETO', payload);
              await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
              await fetchPosState();
              notify('ok', 'Devolución completa en efectivo registrada.');
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error devolviendo ticket');
            } finally {
              setBusyAction(false);
            }
          }}
          onAnularTicketFacturado={async (payload) => {
            setBusyAction(true);
            try {
              const res = await executePosAction('ANULAR_TICKET_FACTURADO', payload);
              await fetchPosState();
              notify(
                'ok',
                `Ticket anulado por ${res.authorizerName || 'Autorizador'} (sin merma ni reembolso en efectivo).`
              );
            } catch (e: unknown) {
              const msg = e instanceof Error ? e.message : 'Error anulando ticket';
              notify('err', msg);
              throw e;
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* Modal Asignar Personal / Mesero (Alt+M) */}
      {showAsignarMeseroModal && ordenActiva && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Asignar Personal / Mesero (Alt+M)</h3>
                <p className="text-xs text-zinc-500">
                  Las propinas de {getOrdenTabLabel(ordenActiva)} se atribuirán al personal seleccionado.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAsignarMeseroModal(false);
                  focusCapture();
                }}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto p-1">
              {meserosServicio.length === 0 ? (
                <div className="col-span-full py-6 text-center text-xs text-zinc-500">
                  No hay personal activo con cargo &ldquo;Servicio&rdquo;. Créalos en Administración POS → Operarios.
                </div>
              ) : (
              meserosServicio.map((op, opIdx) => {
                const selected = ordenActiva.mesero_nombre === op.nombre_cajero;
                const isKeyFocused = focusedMeseroIdx === opIdx;
                return (
                  <button
                    key={op.id}
                    type="button"
                    disabled={busyAction}
                    onClick={() => {
                      const targetOrdenId = ordenActiva.id;
                      const targetMesaNum = ordenActiva.mesa_numero;
                      setShowAsignarMeseroModal(false);
                      setOrdenes((prev) =>
                        prev.map((o) =>
                          o.id === targetOrdenId ? { ...o, mesero_nombre: op.nombre_cajero } : o
                        )
                      );
                      if (targetMesaNum) {
                        setMesas((prev) =>
                          prev.map((m) =>
                            m.numero === targetMesaNum ? { ...m, mesero_actual: op.nombre_cajero } : m
                          )
                        );
                      }
                      focusCapture();
                      notify('ok', `Mesero asignado: ${op.nombre_cajero}`);
                      void executePosAction('ASIGNAR_MESERO_ORDEN', {
                        orden_id: targetOrdenId,
                        mesero_nombre: op.nombre_cajero,
                      }).catch((e: unknown) => {
                        notify('err', e instanceof Error ? e.message : 'Error asignando personal');
                        void fetchPosState('live');
                      });
                    }}
                    className={`p-3.5 rounded-xl border text-left cursor-pointer transition ${
                      selected
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                        : 'bg-zinc-50 text-zinc-900 border-zinc-300 hover:bg-sky-50 hover:border-sky-400'
                    } ${isKeyFocused ? 'ring-2 ring-blue-500 ring-offset-1' : ''}`}
                  >
                    <div className="font-bold text-sm truncate">{op.nombre_cajero}</div>
                    <div className={`text-[11px] truncate mt-0.5 ${selected ? 'text-sky-100' : 'text-zinc-500'}`}>
                      {op.cargo_area}
                    </div>
                  </button>
                );
              })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Ingresa Solicitudes para Cocina (Lapicito / Enter en Ticket) */}
      {notaItemTarget && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusyAction(true);
              try {
                await executePosAction('ACTUALIZAR_NOTA_ITEM', {
                  item_id: notaItemTarget.id,
                  notas_comanda: notaItemText,
                });
                setNotaItemTarget(null);
                await fetchPosState();
                focusCapture();
                notify('ok', 'Solicitud para cocina guardada.');
              } catch (err: unknown) {
                notify('err', err instanceof Error ? err.message : 'Error guardando solicitud');
              } finally {
                setBusyAction(false);
              }
            }}
            className="bg-white rounded-2xl border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Ingresa solicitudes para cocina</h3>
                <p className="text-xs text-zinc-500">{notaItemTarget.nombre_producto}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNotaItemTarget(null);
                  focusCapture();
                }}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {['Sin cebolla', 'Término 3/4', 'Bien asado', 'Sin sal', 'Salsa aparte', 'Para llevar'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setNotaItemText((prev) => (prev ? `${prev}, ${chip}` : chip))}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-bold text-amber-900 cursor-pointer"
                >
                  + {chip}
                </button>
              ))}
            </div>

            <input
              type="text"
              autoFocus
              value={notaItemText}
              onChange={(e) => setNotaItemText(e.target.value)}
              placeholder="Ej: Sin ensalada, término medio, bien cocido..."
              className="w-full px-3.5 py-2.5 border border-zinc-300 focus:border-blue-500 rounded-xl text-sm font-medium outline-none"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setNotaItemTarget(null);
                  focusCapture();
                }}
                className="px-4 py-2 rounded-xl border border-zinc-300 text-xs font-bold text-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Guardar Solicitud
              </button>
            </div>
          </form>
        </div>
      )}

      {showCreditosModal && (
        <PosCreditsModal
          clientes={creditosClientes}
          busyAction={busyAction}
          onClose={() => setShowCreditosModal(false)}
          onRegistrarAbono={async (payload) => {
            setBusyAction(true);
            try {
              await executePosAction('REGISTRAR_ABONO_CREDITO', payload);
              await fetchPosState('full');
              notify('ok', `Abono de ${formatMoney(payload.monto)} registrado.`);
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error registrando abono');
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {showSettingsModal && (
        <PosTerminalSettingsModal
          config={posConfig}
          onClose={() => setShowSettingsModal(false)}
          onSave={(next) => {
            setPosConfig(next);
            saveElianaPosConfig(next);
            if (!next.habilitaMesas && activeTab === 'MESAS') setActiveTab('VENTAS');
            if (!next.habilitaDomicilios && activeTab === 'DOMICILIOS') setActiveTab('VENTAS');
            notify('ok', 'Configuración guardada.');
          }}
        />
      )}

      {showExitModal && (
        <PosExitConfirmModal
          sesionActiva={sesionActiva}
          onClose={() => setShowExitModal(false)}
          onGoToCutAndClose={() => {
            setShowExitModal(false);
            setActiveTab('CORTE');
          }}
          onLeaveOpenAndExit={() => {
            setShowExitModal(false);
            goDashboard();
          }}
          onLogoutUserWithoutClosingShift={handleCloseUserSessionOnly}
        />
      )}

      {/* Modal Confirmación Reenviar Comanda a Cocina (F6) */}
      {showReenviarComandaModal && ordenActiva && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Comanda ya enviada anteriormente</h3>
                <p className="text-xs text-zinc-600 mt-1.5 leading-relaxed">
                  Ya enviaste la comanda de este ticket (<b className="text-zinc-900">{getOrdenTabLabel(ordenActiva)}</b>). ¿Estás seguro de que deseas enviar nuevamente la comanda de este ticket a cocina?
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowReenviarComandaModal(false);
                  focusCapture();
                }}
                className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setShowReenviarComandaModal(false);
                  focusCapture();
                }}
                className={`px-4 py-2.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                  reenviarComandaFocusBtn === 'CANCEL'
                    ? 'bg-zinc-900 text-white border-zinc-900 ring-2 ring-blue-400'
                    : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                }`}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleEnviarComanda(true)}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                  reenviarComandaFocusBtn === 'CONFIRM'
                    ? 'bg-blue-600 text-white ring-2 ring-blue-300'
                    : 'bg-blue-600/90 hover:bg-blue-700 text-white'
                }`}
              >
                Sí, enviar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Asignar / Cambiar Mesa a Ticket Abierto (Alt+S) */}
      {showAsignarMesaModal && ordenActiva && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-2xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Asignar Mesa a {getOrdenTabLabel(ordenActiva)}</h3>
                <p className="text-xs text-zinc-500">Usa ↑ ↓ ← → para elegir mesa y Enter para confirmar.</p>
              </div>
              <button type="button" onClick={() => setShowAsignarMesaModal(false)} className="p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 max-h-80 overflow-y-auto p-1">
              {mesas.map((m, idx) => {
                const libre = m.estado === 'LIBRE' || m.orden_activa_id === ordenActiva.id;
                const isFocused = focusedAsignarMesaIdx === idx;
                return (
                  <button
                    key={m.id}
                    ref={(el) => {
                      asignarMesaBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    disabled={!libre || busyAction}
                    onClick={() => void handleAsignarMesaSeleccionada(m)}
                    className={`p-3 rounded-xl border text-left transition ${
                      libre
                        ? isFocused
                          ? 'bg-sky-100 border-blue-600 ring-2 ring-blue-600 text-sky-950 cursor-pointer shadow-sm'
                          : 'bg-sky-50/70 hover:bg-sky-100 border-sky-300 text-sky-950 cursor-pointer'
                        : isFocused
                          ? 'bg-zinc-200 border-zinc-400 ring-2 ring-zinc-400 text-zinc-500 opacity-75 cursor-not-allowed'
                          : 'bg-zinc-100 border-zinc-200 text-zinc-400 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <div className="font-bold text-sm">{m.nombre}</div>
                    <div className="text-[11px]">{m.zona} · {libre ? 'Disponible' : 'Ocupada'}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showDomicilioModal && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-lg w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-2.5">
              <div>
                <h3 className="font-bold text-base text-zinc-900">
                  {domModoConversion ? 'Pasar Ticket a Domicilio' : 'Nuevo Pedido a Domicilio'}
                </h3>
                <p className="text-[11px] text-zinc-500">Origen: Av. Pasoancho con 72 esquina, Cali</p>
              </div>
              <button onClick={() => { setShowDomicilioModal(false); setDomModoConversion(false); }} className="p-1 text-zinc-500 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-zinc-700 block mb-1">
                  Celular / WhatsApp (ID único) *
                </label>
                <input
                  ref={domTelefonoInputRef}
                  type="text"
                  placeholder="Ej: 3101234567"
                  value={domTelefono}
                  onChange={(e) => handleDomTelefonoChange(e.target.value)}
                  className="w-full px-3 py-2.5 border border-zinc-300 focus:border-zinc-900 rounded-xl text-sm font-semibold outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-zinc-700 block mb-1">
                  Nombre del cliente *
                </label>
                <input
                  type="text"
                  placeholder="Nombre del cliente"
                  value={domNombre}
                  onChange={(e) => setDomNombre(e.target.value)}
                  className="w-full px-3 py-2.5 border border-zinc-300 focus:border-zinc-900 rounded-xl text-sm outline-none"
                />
              </div>
            </div>

            {domClienteEncontrado && (
              <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center justify-between gap-2">
                <span>
                  Cliente frecuente encontrado ({domClienteEncontrado.total_pedidos || 1} pedido(s)). Puedes editar nombre o dirección para este pedido.
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Dirección completa en Cali (Ej: Cra 80 # 14-20)"
                  value={domDireccion}
                  onChange={(e) => setDomDireccion(e.target.value)}
                  className="flex-1 px-3 py-2.5 border border-zinc-300 rounded-xl text-sm"
                />
                <button
                  type="button"
                  disabled={calcDomLoading || domDireccion.trim().length < 4}
                  onClick={async () => {
                    setCalcDomLoading(true);
                    setDomDistanciaInfo('');
                    try {
                      const res = await posFetch('/api/pos/distancia-domicilio', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ direccion: domDireccion }),
                      });
                      const data = await res.json();
                      if (!res.ok || !data?.success) {
                        setDomDistanciaInfo(data?.error || 'No se pudo calcular distancia.');
                      } else {
                        setDomCostoEnvio(Number(data.tarifaSugerida || 4000));
                        setDomDistanciaInfo(
                          `${data.distanciaKm} km · ~${data.duracionMin} min · Sugerido: ${formatMoney(data.tarifaSugerida)}`
                        );
                      }
                    } catch {
                      setDomDistanciaInfo('Error calculando distancia.');
                    } finally {
                      setCalcDomLoading(false);
                    }
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {calcDomLoading ? 'Calculando...' : 'Calcular Distancia'}
                </button>
              </div>
              {domDistanciaInfo && (
                <p className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                  {domDistanciaInfo}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Valor Domicilio ($)</label>
              <input type="number" value={domCostoEnvio} onChange={(e) => setDomCostoEnvio(Number(e.target.value || 0))} placeholder="Valor domicilio" className={`w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-bold ${noSpinnerClass}`} />
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1.5">
                Seleccionar Domiciliario <span className="font-normal text-zinc-400">(Opcional)</span>:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setDomRepartidor('')}
                  className={`py-3 px-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition ${
                    !domRepartidor
                      ? 'bg-zinc-900 text-white border-zinc-900 shadow-xs'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                  }`}
                >
                  Sin asignar
                </button>
                {domiciliariosReales.map((d) => d.nombre_cajero).map((rep) => {
                  const active = domRepartidor === rep;
                  return (
                    <button
                      key={rep}
                      type="button"
                      onClick={() => setDomRepartidor(active ? '' : rep)}
                      className={`py-3 px-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-zinc-50 text-zinc-800 border-zinc-300 hover:bg-blue-50'
                      }`}
                    >
                      {rep}
                    </button>
                  );
                })}
              </div>
              {domiciliariosReales.length === 0 && (
                <div className="mt-2 p-2 bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-semibold">
                  Sin repartidores creados en Administración POS (puedes crear el domicilio sin asignar).
                </div>
              )}
            </div>

            <button onClick={handleCrearDomicilio} className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm cursor-pointer">
              Crear Domicilio
            </button>
          </div>
        </div>
      )}

      {showTableTransferModal && ordenActiva && (
        <PosTableTransferModal
          ordenActiva={ordenActiva}
          mesas={mesas}
          ordenesAbiertas={ordenesAbiertas}
          initialTab={tableTransferInitialTab}
          busyAction={busyAction}
          onClose={() => setShowTableTransferModal(false)}
          onMoverMesa={async (mesaDestino) => {
            const targetOrdenId = ordenActiva.id;
            const next = moveOrChangeOptimisticOrderChannel({
              ordenes,
              mesas,
              ordenId: targetOrdenId,
              canalVenta: 'SALON_MESA',
              mesaNumero: mesaDestino.numero,
              cajeroNombre,
            });
            setOrdenes(next.ordenes);
            setMesas(next.mesas);
            setShowTableTransferModal(false);
            focusCapture();
            notify('ok', `Pedido movido a ${mesaDestino.nombre}.`);

            inFlightPosMutationsRef.current += 1;
            inFlightOrderIdsRef.current.add(targetOrdenId);
            orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
              try {
                await executePosAction('CAMBIAR_CANAL_ORDEN', {
                  orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
                  canal_venta: 'SALON_MESA',
                  mesa_id: mesaDestino.id,
                  mesa_numero: mesaDestino.numero,
                });
              } catch (e: unknown) {
                notify('err', e instanceof Error ? e.message : 'Error moviendo mesa');
                await fetchPosState('live');
              } finally {
                inFlightOrderIdsRef.current.delete(targetOrdenId);
                inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
                scheduleDebouncedLiveSync();
              }
            });
          }}
          onUnirMesaContigua={async (mesaContigua) => {
            const targetOrdenId = ordenActiva.id;
            setShowTableTransferModal(false);
            if (mesaContigua.orden_activa_id && mesaContigua.orden_activa_id !== targetOrdenId) {
              const merged = mergeOptimisticOrders({
                ordenes,
                mesas,
                ordenOrigenId: mesaContigua.orden_activa_id,
                ordenDestinoId: targetOrdenId,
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
              setOrdenes((prev) =>
                prev.map((o) =>
                  o.id === targetOrdenId ? { ...o, mesa_numero: curNums[0], mesas_unidas: curNums } : o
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

            inFlightPosMutationsRef.current += 1;
            inFlightOrderIdsRef.current.add(targetOrdenId);
            orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
              try {
                await executePosAction('UNIR_MESA_CONTIGUA', {
                  orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
                  mesa_contigua_numero: mesaContigua.numero,
                });
              } catch (e: unknown) {
                notify('err', e instanceof Error ? e.message : 'Error uniendo mesa contigua');
                await fetchPosState('live');
              } finally {
                inFlightOrderIdsRef.current.delete(targetOrdenId);
                inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
                scheduleDebouncedLiveSync();
              }
            });
          }}
          onSepararMesaContigua={async (mesaSeparar) => {
            const targetOrdenId = ordenActiva.id;
            const curNums = (
              Array.isArray(ordenActiva.mesas_unidas) && ordenActiva.mesas_unidas.length > 0
                ? ordenActiva.mesas_unidas
                : ordenActiva.mesa_numero
                  ? [ordenActiva.mesa_numero]
                  : []
            ).filter((n) => n !== mesaSeparar.numero);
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

            inFlightPosMutationsRef.current += 1;
            inFlightOrderIdsRef.current.add(targetOrdenId);
            orderMutationChainRef.current = orderMutationChainRef.current.then(async () => {
              try {
                await executePosAction('SEPARAR_MESA_CONTIGUA', {
                  orden_id: optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId,
                  mesa_numero_separar: mesaSeparar.numero,
                });
              } catch (e: unknown) {
                notify('err', e instanceof Error ? e.message : 'Error separando mesa');
                await fetchPosState('live');
              } finally {
                inFlightOrderIdsRef.current.delete(targetOrdenId);
                inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
                scheduleDebouncedLiveSync();
              }
            });
          }}
        />
      )}

      {compoundWizardProd && (
        <PosCompoundWizardModal
          producto={compoundWizardProd}
          busyAction={busyAction}
          onClose={() => setCompoundWizardProd(null)}
          onConfirm={handleConfirmCompoundProduct}
        />
      )}

      <ElianaModalScope
        open={Boolean(domiciliarioTargetOrden)}
        onClose={() => setDomiciliarioTargetOrden(null)}
        handleEnterOnInputs
        className="fixed inset-0 z-[9995] bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      >
        {domiciliarioTargetOrden && (
          <div className="bg-white rounded-2xl border border-zinc-300 max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div>
                <h3 className="text-sm font-black text-zinc-950">Asignar Domiciliario</h3>
                <p className="text-[11px] text-zinc-500">
                  {domiciliarioTargetOrden.consecutivo} · {domiciliarioTargetOrden.cliente_nombre || 'Domicilio'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDomiciliarioTargetOrden(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {domiciliariosReales.length === 0 ? (
                <div className="col-span-full p-2.5 bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                  No hay domiciliarios creados en Administración POS.
                </div>
              ) : (
                domiciliariosReales.map((o) => o.nombre_cajero).map((rep) => (
                  <button
                    key={rep}
                    type="button"
                    onClick={() => setDomiciliarioDraftName(rep)}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                      domiciliarioDraftName === rep
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-zinc-50 text-zinc-800 border-zinc-300 hover:bg-emerald-50'
                    }`}
                  >
                    {rep}
                  </button>
                )))}
            </div>

            <input
              type="text"
              value={domiciliarioDraftName}
              onChange={(e) => setDomiciliarioDraftName(e.target.value)}
              placeholder="O escribe nombre del repartidor..."
              className="w-full px-3 py-2 border border-zinc-300 rounded-xl text-xs font-semibold"
            />

            <div className="flex justify-between items-center gap-2">
              {domiciliarioTargetOrden.domiciliario_nombre ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    const targetOrd = domiciliarioTargetOrden;
                    setOrdenes((prev) =>
                      prev.map((o) => (o.id === targetOrd.id ? { ...o, domiciliario_nombre: null } : o))
                    );
                    setDomiciliarioTargetOrden(null);
                    notify('ok', 'Domiciliario retirado (Sin asignar).');
                    void executePosAction('ASIGNAR_DOMICILIARIO_ORDEN', {
                      orden_id: optimisticOrderIdMapRef.current[targetOrd.id] || targetOrd.id,
                      domiciliario_nombre: '',
                    }).catch((e: unknown) => {
                      notify('err', e instanceof Error ? e.message : 'Error actualizando domiciliario');
                      void fetchPosState('live');
                    });
                  }}
                  className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 cursor-pointer"
                >
                  Dejar sin asignar
                </button>
              ) : <span />}
              <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDomiciliarioTargetOrden(null)}
                className="px-4 py-2 rounded-xl border border-zinc-300 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-nav-submit="true"
                disabled={busyAction}
                onClick={() => {
                  const targetOrd = domiciliarioTargetOrden;
                  const repName = domiciliarioDraftName.trim();
                  setOrdenes((prev) =>
                    prev.map((o) => (o.id === targetOrd.id ? { ...o, domiciliario_nombre: repName || null } : o))
                  );
                  setDomiciliarioTargetOrden(null);
                  notify('ok', repName ? `Domiciliario asignado: ${repName}` : 'Domiciliario dejado sin asignar');
                  void executePosAction('ASIGNAR_DOMICILIARIO_ORDEN', {
                    orden_id: optimisticOrderIdMapRef.current[targetOrd.id] || targetOrd.id,
                    domiciliario_nombre: repName,
                  }).catch((e: unknown) => {
                    notify('err', e instanceof Error ? e.message : 'Error asignando domiciliario');
                    void fetchPosState('live');
                  });
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Guardar
              </button>
              </div>
            </div>
          </div>
        )}
      </ElianaModalScope>
      {cancelCommandedTarget && (
        <PosCancelCommandedItemModal
          item={cancelCommandedTarget}
          busyAction={busyAction}
          errorMsg={cancelCommandedError}
          onConfirmCancel={handleConfirmCancelCommanded}
          onClose={() => {
            setCancelCommandedTarget(null);
            setCancelCommandedError(null);
          }}
        />
      )}

      {manualStateMesaTarget && (
        <PosTableManualStateModal
          mesa={manualStateMesaTarget}
          busy={busyAction}
          onClose={() => setManualStateMesaTarget(null)}
          onOpenNewOrderOnMesa={(mesaObj) => {
            setManualStateMesaTarget(null);
            handleAbrirMesa(mesaObj, true);
          }}
          onSubmitState={async ({ mesa, estadoManual, motivo }) => {
            setManualStateMesaTarget(null);
            setMesas((prev) =>
              applyOptimisticManualTableState({
                mesas: prev,
                mesaId: mesa.id,
                mesaNumero: mesa.numero,
                estadoManual,
                motivo,
                usuarioNombre: cajeroNombre,
                meseroNombre: cajeroNombre,
              })
            );
            notify(
              'ok',
              estadoManual
                ? `${mesa.nombre} marcada como ${estadoManual === 'OCUPADA_PAGADA' ? 'Ocupada (Ya pagó)' : estadoManual === 'RESERVADA' ? 'Reservada' : 'Fuera de servicio'}.`
                : `${mesa.nombre} liberada.`
            );
            try {
              await executePosAction('CAMBIAR_ESTADO_MANUAL_MESA', {
                mesa_id: mesa.id,
                mesa_numero: mesa.numero,
                estado_manual: estadoManual,
                motivo,
                mesero_nombre: cajeroNombre,
              });
              scheduleDebouncedLiveSync();
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error actualizando estado de mesa');
              await fetchPosState('live');
            }
          }}
        />
      )}

      {printQueueStatus.pendingCount > 0 && (
        <div className="fixed bottom-3 right-3 z-[9990] px-3 py-1.5 border border-zinc-300 bg-white text-zinc-800 font-mono text-[10px] flex items-center gap-2">
          <Printer className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
          <span>Imprimiendo {printQueueStatus.activeLabel || 'ticket'} ({printQueueStatus.pendingCount})...</span>
        </div>
      )}

      {mandatoryWaitLabel && (
        <div
          data-pos-modal="true"
          className="fixed inset-0 z-[10050] bg-zinc-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-zinc-300 max-w-sm w-full p-5 text-center space-y-2.5">
            <RefreshCw className="w-6 h-6 text-zinc-900 animate-spin mx-auto" />
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-900">
              Operación Crítica en Curso
            </div>
            <p className="text-xs text-zinc-600">{mandatoryWaitLabel}</p>
          </div>
        </div>
      )}
    </div>
  );
}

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
  Eye,
  EyeOff,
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
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';
import PosTableActionsDropdown, { type TableActionOption } from './PosTableActionsDropdown';
import PosTicketsDrawer, {
  ENABLE_TICKETS_DRAWER,
  PosTicketsDrawerTrigger,
  isOrderPendingPayment,
  persistTicketNavMode,
  readStoredTicketNavMode,
  summarizeTicketAlertState,
  type TicketNavMode,
} from './PosTicketsDrawer';
import { getColombiaDateStr } from '@/lib/dateUtils';
import {
  loadElianaPosConfig,
  saveElianaPosConfig,
  syncEmpresaToPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import { loadCachedEmpresaConfig, saveCachedEmpresaConfig, type EmpresaConfig } from '@/lib/empresaConfig';
import {
  lanAckPendingOps,
  lanGetIdMap,
  lanGetPendingOps,
  lanGetPendingOpsDetailed,
  lanGetQuarantinedOps,
  lanGetState,
  lanMergeIdMap,
  lanPostAction,
  lanQuarantinePendingOp,
  lanRetryQuarantinedOps,
  lanSyncSnapshot,
  lanWaitChange,
  minimizeDesktopApp,
  closeDesktopApp,
  exportLocalBackupNow,
  openCashDrawer,
  printCashCloseThermalTicket,
  printSalesReportRawText,
  printThermalTicket,
  classifyRemotePrintJob,
  executeClaimedRemotePrintJob,
  syncLanNodeConfigToRust,
  type ThermalTicketData,
  useBarcodeScanner,
} from '@/lib/posHardwareBridge';
import {
  executeOpenTargetDrawer,
  getAccessibleDrawersForTerminal,
  reconcilePendingPeripheralSyncWithCloud,
  resolvePrinterForAction,
} from '@/lib/posPeripheralManager';
import { deduplicatePrintersAndRemapCajas } from '@/lib/posPrinterDeduplicator';
import {
  normalizePosActionAlias,
  resolveLanActionErrorOutcome,
  resolveTerminalBusStrategy,
} from '@/lib/posLanRouting';
import {
  derivePosTerminalKind,
  resolveEffectivePosPermissions,
} from '@/lib/posTerminalCapabilities';
import {
  applyOptimisticManualTableState,
  mergePosSnapshotPreservingCatalogs,
  reconcileServerOrdersWithTombstonesAndInFlight,
  sanitizeOrderGeneralNote,
  updateOptimisticItemQtyOrPrice,
  buildSafeCloudCatalogAndTablesPayload,
  buildSnapshotPayloadWithReconciledOrders,
  shouldBlockCloudPayloadForPendingOutbox,
  shouldPreserveLocalOrdersOverStaleSnapshot,
  shouldReconcileLanStateAfterMutation,
  shouldSkipStaleCashPayload,
  updateOptimisticOrderNote,
  type DeletedItemTombstone,
} from '@/lib/posOptimisticEngine';
import {
  createPendingOrderIntentStore,
  type PendingOrderIntentStore,
  type ReconcileSnapshotInput,
} from '@/lib/posOptimisticReconciler';
import {
  createPosOrderMutationQueue,
  type PosOrderMutationQueue,
} from '@/lib/posOrderMutationQueue';
import {
  appendLocalQuarantinedOps,
  compactAndPrioritizeOutboxOps,
  isDefinitiveBusinessRule4xxStatus,
  loadLocalQuarantinedOps,
  prepareDeterministicOutboxChunk,
  remapOutboxOperationPayload,
  type OutboxBlockedDetail,
} from '@/lib/posOutboxSyncEngine';
import {
  computeCloudRetryBackoffMs,
  getEarliestOutboxReadyAtMs,
  POS_ONLINE_EVENT_RETRY_DELAYS_MS,
  resolveOfflineRecoveryDelayMs,
  resolvePosCloudPollIntervalMs,
  shouldRunFocusRefresh,
  shouldRunOfflineHealthRecoveryProbe,
} from '@/lib/posCloudPollingPolicy';
import {
  DEFAULT_POS_SYNC_TELEMETRY,
  resolveCashierSyncIndicatorState,
  type PosSyncTelemetryState,
} from '@/lib/posSyncDiagnostics';
import {
  buildDynamicCategoryChips,
  filterPosCatalogProducts,
} from '@/lib/posSharedOrderCore';
import { canDirectForceCloseOrphanShift } from '@/lib/posShiftResolutionModel';
import PosSyncInspectorDrawer from '@/components/pos/PosSyncInspectorDrawer';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import { usePosKeyboardNavigation } from '@/hooks/pos/usePosKeyboardNavigation';
import {
  findMatchingTableIndex,
  nextTableDigitBuffer,
} from '@/lib/tableGridKeyboardEngine';
import {
  authenticateOffline,
  clearDesktopAuthSession,
  getPosCloudCircuitState,
  isRetriableCloudOutageError,
  parseJsonSafe,
  POS_CLOUD_CIRCUIT_CLOSED_EVENT,
  POS_CLOUD_CIRCUIT_READY_EVENT,
  POS_CLOUD_CIRCUIT_STATE_EVENT,
  POS_CLOUD_FORCE_SYNC_EVENT,
  PosCloudUnavailableError,
  posFetch,
  preparePosCloudCircuitForReconnect,
  pruneOfflineUsersCache,
  recordPosCloudFailure,
  recordPosCloudSuccess,
  resetPosCloudCircuit,
  requiresSupervisorPinOffline,
  setPosAdminAccessToken,
  verifyAdminSettingsAccess,
  verifySupervisorPinOffline,
} from '@/lib/posApiClient';
import PosBusyIndicator from '@/components/ui/PosBusyIndicator';
import PosTableTransferModal from '@/components/pos/PosTableTransferModal';
import {
  applyComposerBatchEnqueue,
  applyComposerEscape,
  applyComposerOptionPick,
  computeGroupInstancePricing,
  createInitialGroupComposerState,
  deserializeGroupInstanceFromItem,
  extractManualNoteFromComanda,
  findIncompletePendingGroupInstances,
  focusGroupInstanceFromTicket,
  formatGroupSelectionsNote,
  getGroupParentProducts,
  getPrincipalGroup,
  getSortedGroups,
  isGroupComposerFocusLocked,
  isMenuDelDiaGroupProduct,
  parseSearchShortcut,
  promoteIncompleteGroupInstancesToComplete,
  reconcileComposerStateWithPendingItems,
  selectComposerCategoryStep,
  serializeGroupInstanceComponentes,
  switchComposerRootTab,
  type GroupComposerState,
  type GroupSelectionEntry,
} from '@/lib/posGroupComposerEngine';
import type { PosRootCatalogTab } from '@/components/pos/types';
import {
  formatOrdenMesasLabel,
  getOrdenMesaNumeros,
} from '@/lib/posContiguousTables';
import {
  getLocalIpAddress,
  setBoundTerminalCajaNombre,
} from '@/lib/terminalIdentity';
import {
  readMutePrinterAlertsPreference,
  usePosShiftAndHardware,
} from '@/hooks/pos/usePosShiftAndHardware';
import {
  PosPrintErrorToast,
  PosPrintPendingBadge,
  writeMutePrinterAlertsPreference,
} from '@/components/pos/PosPrintErrorToast';
import PosCashCutView from '@/components/pos/PosCashCutView';
import PosCashCloseReceiptModal from '@/components/pos/PosCashCloseReceiptModal';
import {
  buildDailyZGeneralThermalTicket,
  buildTurnoCloseThermalTicket,
  computeChannelArqueoSummary,
  evaluateDailyZGeneralStatus,
  type DailyZGeneralStatus,
  type SealedTurnoCloseReceipt,
  type ThermalEmpresaHeader,
} from '@/lib/posCashCloseCore';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import PosClientsModuleView, { type PosClientsReturnContext } from '@/components/pos/PosClientsModuleView';
import PosCreditsPortfolioView, { buildAbonoCarteraThermalPayload, mergeOptimisticCreditCargo } from '@/components/pos/PosCreditsPortfolioView';
import { normalizePhoneDigits } from '@/lib/posClientesUtils';
import PosSalesHistoryView, { getBilledTicketItems } from '@/components/pos/PosSalesHistoryView';
import PosTerminalSettingsModal from '@/components/pos/PosTerminalSettingsModal';
import PosTicketVisibilityModal from '@/components/pos/PosTicketVisibilityModal';
import {
  buildCashierTicketFilterStorageKey,
  DEFAULT_CASHIER_TICKET_FILTER,
  filterOrdersForCashierDisplay,
  resolveEffectiveCashierTicketFilter,
  sanitizeCashierTicketFilter,
  type CashierTicketVisibilityFilter,
} from '@/lib/posCashierTicketFilter';
import PosProductsModule from '@/components/pos/PosProductsModule';
import PosCashFlowModal, {
  type CategoriaContablePos,
  type InsumoCatalogItem,
  type SubcategoriaPosOption,
} from '@/components/pos/PosCashFlowModal';
import PosInventoryModule from '@/components/pos/PosInventoryModule';
import PosCheckoutModal from '@/components/pos/PosCheckoutModal';
import PosTableManualStateModal from '@/components/pos/PosTableManualStateModal';
import PosSupervisorPinModal from '@/components/pos/PosSupervisorPinModal';
import PosAssignClientModal from '@/components/pos/PosAssignClientModal';
import PosCancelCommandedItemModal from '@/components/pos/PosCancelCommandedItemModal';
import { shouldOpenDrawerOnReturn } from '@/lib/posReturnsEngine';
import PosManualDrawerModal from '@/components/pos/PosManualDrawerModal';
import PosUncommandedKitchenModal from '@/components/pos/PosUncommandedKitchenModal';
import PosConfirmSendComandaModal from '@/components/pos/PosConfirmSendComandaModal';
import { PosDomicilioChargeModeModal } from '@/components/pos/PosDomicilioChargeModeModal';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import PosLiveDuration from '@/components/pos/PosLiveDuration';
import PosCrmOrdersModule from '@/components/pos/PosCrmOrdersModule';
import type { CrmPedidoRecord } from '@/components/crm/CrmClientBitacoraView';
import { discoverPrimaryServerOnSubnet } from '@/lib/comanderoLanClient';
import { extractIpv4Subnet24Prefix } from '@/lib/posMultiTerminal';
import { getTableWaiters } from '@/lib/staffFilters';
import KitchenKanbanBoard from '@/components/cocina/KitchenKanbanBoard';
import PosWaiterPinGate from '@/components/pos/PosWaiterPinGate';
import PosMenuDelDiaInline from '@/components/pos/PosMenuDelDiaInline';
import PosPrincipioSelectorModal from '@/components/pos/PosPrincipioSelectorModal';
import ComanderoMyMovementsModal from '@/components/comandero/ComanderoMyMovementsModal';
import {
  buildMenuDiaComponentes,
  isPorcPrincipioProduct,
  MENU_DEL_DIA_STEPS,
  PRINCIPIO_TAG_PREFIX,
  sortAndGroupMenuDelDiaItems,
} from '@/lib/menuDelDiaClassifier';
import {
  formatMenuDiaNote,
  useMenuDelDiaFlow,
  type AppendMenuDiaProductMeta,
} from '@/hooks/pos/useMenuDelDiaFlow';
import { generatePosUuid } from '@/lib/posOptimisticEngine';
import {
  extractSplitParentOrderId,
  stripSplitParentTag,
} from '@/lib/posSplitBillingEngine';
import {
  getOrdenTabLabel,
  usePosOrderMutations,
  type LastPaymentMemory,
  type PosNavZone,
} from '@/hooks/pos/usePosOrderMutations';
import { PosExitConfirmModal, PosOpenShiftGate } from '@/components/pos/PosShiftGateModal';
import {
  computeUpdateProgressPercent,
  PosUpdateActionButton,
} from '@/components/pos/PosGlobalUpdateBanner';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import {
  COMANDERO_TABLE_FILTERS,
  filterComanderoTables,
  isComanderoActionAllowed,
  type ComanderoTableStatusFilter,
} from '@/lib/posMultiTerminal';
import {
  cycleVisibleTicketId,
  isTicketOwnedByWaiterStrict,
  resolveVisibleOpenTickets,
} from '@/lib/posTicketVisibility';
import { formatDurationHMS, isTauriDesktop } from '@/lib/empresaConfig';
import {
  canUserAccessHub,
  SUPER_ADMIN_USERNAMES,
  type CargoPermissions,
} from '@/lib/rbacPermissions';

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
  PosProductoGrupo,
  PosProductoGrupoOpcion,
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

const OFFLINE_QUEUE_KEY = 'eliana_pos_offline_queue_v1';
const LAST_PAYMENT_KEY = 'eliana_pos_last_payment_v1';

export interface PosAppShellProps {
  user?: {
    username: string;
    name: string;
    role: string;
    permissions?: Partial<CargoPermissions> | null;
  } | null;
  initialTab?: PosTab;
  hasPendingUpdate?: boolean;
  targetUpdateVersion?: string | null;
  installingUpdate?: boolean;
  updateProgress?: { downloaded: number; total: number | null; phase: string } | null;
  updateError?: string | null;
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
  updateError = null,
  onInstallAndRestart,
  onNavigateDashboard,
  onOpenAdminPanel,
  isStandaloneDesktop = false,
  onDesktopLogout,
  onSwitchDesktopSession,
}: PosAppShellProps = {}) {
  const user = propUser;
  const userCanAccessHub = canUserAccessHub(user);
  const canAccessSupportDiagnostics = Boolean(
    user &&
      (String(user.role || '').trim().toUpperCase() === 'ADMIN' ||
        String(user.role || '').trim().toUpperCase() === 'GESTOR' ||
        user.permissions?.acceso_admin_total === true ||
        (SUPER_ADMIN_USERNAMES as readonly string[]).includes(
          String(user.username || '').trim().toLowerCase()
        ))
  );
  const goDashboard = useCallback(() => {
    if (!userCanAccessHub) {
      clearDesktopAuthSession();
      if (onDesktopLogout) {
        onDesktopLogout();
      } else if (typeof window !== 'undefined') {
        void fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
          window.location.href = '/?standby=1';
        });
      }
      return;
    }
    if (onNavigateDashboard) {
      onNavigateDashboard();
    } else if (onOpenAdminPanel) {
      onOpenAdminPanel();
    } else if (onDesktopLogout) {
      onDesktopLogout();
    } else if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  }, [userCanAccessHub, onNavigateDashboard, onOpenAdminPanel, onDesktopLogout]);
  const fallbackUser = user?.name || user?.username || 'Cajero Principal';

  const failedLanOpRetriesRef = useRef<Map<string, { count: number; nextRetryAt: number }>>(new Map());
  const fetchPosInFlightRef = useRef(false);
  const fetchFullPromiseRef = useRef<Promise<void> | null>(null);
  const fetchLiveInFlightRef = useRef(false);
  const lastFetchFullAtRef = useRef<number>(0);
  const lastCloudOkAtRef = useRef<number>(0);
  const initialFetchCajaRef = useRef<string | null>(null);
  const pendingForceSyncRef = useRef(false);
  const syncBlockedDetailsRef = useRef<Record<string, OutboxBlockedDetail>>({});
  const [showSyncInspector, setShowSyncInspector] = useState(false);
  const syncDiagnosticsRef = useRef<PosSyncTelemetryState>({
    ...DEFAULT_POS_SYNC_TELEMETRY,
  });
  const inFlightPosMutationsRef = useRef(0);
  const debouncedPosSyncRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeOrdenIdSyncRef = useRef<string | null>(null);
  const optimisticOrderIdMapRef = useRef<Record<string, string>>({});
  const optimisticItemIdMapRef = useRef<Record<string, string>>({});
  const navZoneSetterRef = useRef<(z: PosNavZone) => void>(() => {});
  const principioModalSetterRef = useRef<
    (target: { itemId: string; ordenId: string; productName: string } | null) => void
  >(() => {});
  const reenviarComandaFocusSetterRef = useRef<(btn: 'CONFIRM' | 'CANCEL') => void>(() => {});
  const focusedAsignarMesaIdxSetterRef = useRef<(idx: number) => void>(() => {});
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
  const [circuitOpen, setCircuitOpen] = useState<boolean>(() => getPosCloudCircuitState().isOpen);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncCircuitState = () => {
      setCircuitOpen(getPosCloudCircuitState().isOpen);
    };
    syncCircuitState();
    window.addEventListener(POS_CLOUD_CIRCUIT_STATE_EVENT, syncCircuitState);
    window.addEventListener(POS_CLOUD_CIRCUIT_CLOSED_EVENT, syncCircuitState);
    window.addEventListener(POS_CLOUD_CIRCUIT_READY_EVENT, syncCircuitState);
    return () => {
      window.removeEventListener(POS_CLOUD_CIRCUIT_STATE_EVENT, syncCircuitState);
      window.removeEventListener(POS_CLOUD_CIRCUIT_CLOSED_EVENT, syncCircuitState);
      window.removeEventListener(POS_CLOUD_CIRCUIT_READY_EVENT, syncCircuitState);
    };
  }, []);
  const [syncingProgress, setSyncingProgress] = useState<{ current: number; total: number } | null>(null);
  const [showSyncingBadge, setShowSyncingBadge] = useState(false);
  const isSyncTransferActive = Boolean(syncingProgress && syncingProgress.total > 0);
  useEffect(() => {
    if (!isSyncTransferActive) {
      setShowSyncingBadge(false);
      return;
    }
    const timer = setTimeout(() => {
      setShowSyncingBadge(true);
    }, 600);
    return () => clearTimeout(timer);
  }, [isSyncTransferActive]);
  const [pendingLanCount, setPendingLanCount] = useState(0);
  const [quarantinedOpsCount, setQuarantinedOpsCount] = useState(0);
  const [oldestPendingAgeHours, setOldestPendingAgeHours] = useState(0);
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
  const [abonosCreditoHoy, setAbonosCreditoHoy] = useState<Array<Record<string, unknown>>>([]);
  const [abonosEfectivoHoy, setAbonosEfectivoHoy] = useState(0);
  const [abonosDatafonoHoy, setAbonosDatafonoHoy] = useState(0);
  const [abonosTransferenciaHoy, setAbonosTransferenciaHoy] = useState(0);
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
  const [sealedCloseReceipt, setSealedCloseReceipt] = useState<SealedTurnoCloseReceipt | null>(null);
  const [sealedCloseDailyZStatus, setSealedCloseDailyZStatus] = useState<DailyZGeneralStatus | null>(null);
  const [printingSealedReceipt, setPrintingSealedReceipt] = useState(false);
  const [printingSealedDailyZ, setPrintingSealedDailyZ] = useState(false);
  const [readOnlyDailyCloseView, setReadOnlyDailyCloseView] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineOp[]>([]);

  // Blindaje de velocidad, idempotencia y circuit breaker
  const intentStoreRef = useRef<PendingOrderIntentStore | null>(null);
  if (!intentStoreRef.current) {
    intentStoreRef.current = createPendingOrderIntentStore();
  }
  const mutationQueueRef = useRef<PosOrderMutationQueue | null>(null);
  if (!mutationQueueRef.current) {
    const q = createPosOrderMutationQueue();
    q.registerAliasResolver((k) => intentStoreRef.current?.resolveCanonicalOrderId(k) ?? k);
    mutationQueueRef.current = q;
  }
  const inFlightActionKeysRef = useRef<Set<string>>(new Set());
  const inFlightOrderIdsRef = useRef<Set<string>>(new Set());
  const deletedItemTombstonesRef = useRef<Map<string, DeletedItemTombstone>>(new Map());
  const lastOrderMutationAtRef = useRef<number>(0);
  const lastMutationAtRef = useRef<number>(0);
  const fetchSeqRef = useRef<number>(0);
  const latestAppliedFetchSeqRef = useRef<number>(0);
  const syncBidirectionalInFlightRef = useRef(false);
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  const syncBidirectionalFnRef = useRef<((opts?: { forceNow?: boolean }) => Promise<void>) | null>(null);
  const isOnlineRef = useRef<boolean>(true);
  const offlineQueueRef = useRef<OfflineOp[]>([]);
  const pendingLanCountRef = useRef<number>(0);
  const latestOrdenesRef = useRef<PosOrden[]>([]);
  const latestMesasRef = useRef<PosMesa[]>([]);
  isOnlineRef.current = isOnline;
  offlineQueueRef.current = offlineQueue;
  pendingLanCountRef.current = pendingLanCount;
  latestOrdenesRef.current = ordenes;
  latestMesasRef.current = mesas;
  const lanVersionRef = useRef<number>(1);
  const lastCatalogVersionRef = useRef<string | null>(null);
  const catalogRefreshInFlightRef = useRef<boolean>(false);
  const serverCursorRef = useRef<string | null>(null);
  const cloudFailureStreakRef = useRef(0);
  const lastLanHealAtRef = useRef(0);
  const [mandatoryWaitLabel, setMandatoryWaitLabel] = useState<string | null>(null);

  // Navegación / selección
  const [zonaFiltro, setZonaFiltro] = useState('Todas');
  const [comanderoTableFilter, setComanderoTableFilter] = useState<ComanderoTableStatusFilter>('TODAS');
  const [mesaQuery, setMesaQuery] = useState('');
  const [ordenActivaId, setOrdenActivaId] = useState<string | null>(null);
  const [explicitForeignPreviewOrderId, setExplicitForeignPreviewOrderId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const selectedItemIdRef = useRef<string | null>(null);
  selectedItemIdRef.current = selectedItemId;
  const [captureInput, setCaptureInput] = useState('');
  const [catFiltro, setCatFiltro] = useState('TODAS');
  const [composerState, setComposerState] = useState<GroupComposerState>(() =>
    createInitialGroupComposerState('TODAS')
  );
  const composerStateRef = useRef<GroupComposerState>(composerState);
  composerStateRef.current = composerState;
  const [incompleteGroupPrompt, setIncompleteGroupPrompt] = useState<{
    count: number;
    action: 'COMANDAR' | 'COBRAR';
    firstInstanceId: string | null;
  } | null>(null);
  const [showConfirmSendComandaModal, setShowConfirmSendComandaModal] = useState(false);
  const [isSubmittingComanda, setIsSubmittingComanda] = useState(false);
  const menuDiaCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [mobilePosPane, setMobilePosPane] = useState<'CATALOG' | 'TICKET'>('CATALOG');
  const [showMobileTicketActions, setShowMobileTicketActions] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [documentHidden, setDocumentHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const ipLocalRef = useRef<string>('');
  const lastIpCloudSyncRef = useRef<string | null>(null);
  const drainedCatalogMutationRef = useRef<boolean>(false);
  const productosCountRef = useRef<number>(0);
  const latestSesionActivaRef = useRef<boolean>(false);

  const productCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const categoryBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const printedRemoteIdsRef = useRef<Set<string>>(new Set());
  const ticketRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const nuevoTicketBtnRef = useRef<HTMLButtonElement | null>(null);
  const ventaMostradorBtnRef = useRef<HTMLButtonElement | null>(null);
  const zonaBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mesaCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const smartSuggestionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const meseroOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mesaSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lastMesaDigitAtRef = useRef<number>(0);
  const pendingScrollMesaNumRef = useRef<number | null>(null);
  const mesaQueryDigitRef = useRef<((digit: string) => void) | null>(null);
  const mesaQueryBackspaceRef = useRef<(() => void) | null>(null);
  const mesaQueryClearRef = useRef<(() => void) | null>(null);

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
  const [cajasAbiertasHoy, setCajasAbiertasHoy] = useState<string[]>([]);
  const [pedidosCrm, setPedidosCrm] = useState<CrmPedidoRecord[]>([]);
  const domCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const prevCrmPendientesRef = useRef<number>(0);

  const [showAsignarClienteModal, setShowAsignarClienteModal] = useState(false);
  const [asignarNombre, setAsignarNombre] = useState('');
  const [asignarTel, setAsignarTel] = useState('');

  // Flujo WP-F4-05: retorno desde F12 / Cartera / Alt+C hacia módulo CLIENTES
  const [pendingCheckoutReturnDraft, setPendingCheckoutReturnDraft] = useState<{
    ordenId: string;
    consecutivo?: string | null;
    metodoPago?: string;
    mixtoEfectivo?: number;
    mixtoDatafono?: number;
    mixtoTransferencia?: number;
    mixtoCredito?: number;
    descuentoValor?: number;
    propinaValor?: number;
  } | null>(null);
  const [preselectedCreditClient, setPreselectedCreditClient] = useState<PosCliente | null>(null);
  const [clientsModuleContext, setClientsModuleContext] = useState<PosClientsReturnContext | null>(null);

  const [showDomicilioModal, setShowDomicilioModal] = useState(false);
  const [showDomicilioChargeModeModal, setShowDomicilioChargeModeModal] = useState(false);
  const [domNombre, setDomNombre] = useState('');
  const [domTelefono, setDomTelefono] = useState('');
  const [domDireccion, setDomDireccion] = useState('');
  const [domCostoEnvio, setDomCostoEnvio] = useState(0);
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
  useEffect(() => {
    if (showCreditosModal) {
      setShowCreditosModal(false);
      setActiveTab('CARTERA');
    }
  }, [showCreditosModal]);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showTicketVisibilityModal, setShowTicketVisibilityModal] = useState(false);
  const [showAllFilteredTickets, setShowAllFilteredTickets] = useState(false);
  const [ticketNavMode, setTicketNavMode] = useState<TicketNavMode>(() =>
    ENABLE_TICKETS_DRAWER ? readStoredTicketNavMode() : 'TABS'
  );
  const [showTicketsDrawer, setShowTicketsDrawer] = useState(false);
  const handleToggleTicketNavMode = useCallback(() => {
    setTicketNavMode((prev) => {
      const next: TicketNavMode = prev === 'DRAWER' ? 'TABS' : 'DRAWER';
      persistTicketNavMode(next);
      if (next === 'TABS') setShowTicketsDrawer(false);
      return next;
    });
  }, []);
  const [sessionCreatedOrderIds, setSessionCreatedOrderIds] = useState<Set<string>>(() => new Set());
  const markSessionCreatedOrderId = useCallback((orderId: string) => {
    if (!orderId) return;
    setSessionCreatedOrderIds((prev) => {
      if (prev.has(orderId)) return prev;
      const next = new Set(prev);
      next.add(orderId);
      return next;
    });
  }, []);
  const [isSettingsAdminAuthorized, setIsSettingsAdminAuthorized] = useState(false);
  const closeSettingsModal = useCallback(() => {
    setShowSettingsModal(false);
    setIsSettingsAdminAuthorized(false);
    setPosAdminAccessToken(null);
  }, []);
  const [showExitModal, setShowExitModal] = useState(false);
  const [forceBlankCashierAfterCut, setForceBlankCashierAfterCut] = useState(false);
  const [orphanSesionActiva, setOrphanSesionActiva] = useState<SesionCaja | null>(null);
  const [resumedOrphanDate, setResumedOrphanDate] = useState<string | null>(null);
  const resumedOrphanDateRef = useRef<string | null>(null);
  useEffect(() => {
    resumedOrphanDateRef.current = resumedOrphanDate;
  }, [resumedOrphanDate]);
  const [standbyMode, setStandbyMode] = useState(false);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const [showCancelarTicketModal, setShowCancelarTicketModal] = useState(false);
  const [operarios, setOperarios] = useState<OperarioPos[]>([]);
  const [insumosCatalogo, setInsumosCatalogo] = useState<InsumoCatalogItem[]>([]);
  const [subcategoriasPos, setSubcategoriasPos] = useState<SubcategoriaPosOption[]>([]);
  const [categoriasContables, setCategoriasContables] = useState<CategoriaContablePos[]>([]);
  const [conceptosGastoRecientes, setConceptosGastoRecientes] = useState<string[]>([]);
  const [categoriasGastoRecientes, setCategoriasGastoRecientes] = useState<string[]>([]);
  const [categorias, setCategorias] = useState<PosCategoria[]>([]);
  const [zonasReales, setZonasReales] = useState<Array<{ id: string; nombre: string }>>([]);
  const [dispositivos, setDispositivos] = useState<PosDispositivo[]>([]);
  const [cancelCommandedTarget, setCancelCommandedTarget] = useState<PosOrdenItem | null>(null);
  const [cancelCommandedError, setCancelCommandedError] = useState<string | null>(null);
  const [showMoreToolsMenu, setShowMoreToolsMenu] = useState(false);
  const [showAsignarMesaModal, setShowAsignarMesaModal] = useState(false);
  const asignarMesaBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [domModoConversion, setDomModoConversion] = useState(false);
  const [domModoEdicion, setDomModoEdicion] = useState(false);
  const [showAsignarMeseroModal, setShowAsignarMeseroModal] = useState(false);
  const [showReenviarComandaModal, setShowReenviarComandaModal] = useState(false);
  const [notaItemTarget, setNotaItemTarget] = useState<PosOrdenItem | null>(null);
  const [notaItemText, setNotaItemText] = useState('');
  const [showNotaOrdenModal, setShowNotaOrdenModal] = useState(false);
  const [notaOrdenText, setNotaOrdenText] = useState('');
  const [showTableTransferModal, setShowTableTransferModal] = useState(false);
  const [tableTransferInitialTab, setTableTransferInitialTab] = useState<'MOVER' | 'UNIR'>('MOVER');
  const [compoundWizardProd, setCompoundWizardProd] = useState<ProductoVenta | null>(null);
  const [domiciliarioTargetOrden, setDomiciliarioTargetOrden] = useState<PosOrden | null>(null);
  const [domiciliarioDraftName, setDomiciliarioDraftName] = useState('');

  const [cashFlowModal, setCashFlowModal] = useState<'ENTRADA' | 'SALIDA' | null>(null);

  const captureInputRef = useRef<HTMLInputElement | null>(null);
  const domTelefonoInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [supervisorPrompt, setSupervisorPrompt] = useState<{
    actionLabel: string;
    resolve: (pin: string | null) => void;
  } | null>(null);

  const [activeWaiter, setActiveWaiter] = useState<OperarioPos | null>(null);
  const noSpinnerClass =
    '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const fetchPosStateRef = useRef<
    ((scope?: 'live' | 'full', opts?: { force?: boolean }) => Promise<void>) | null
  >(null);
  const handlePeripheralsFound = useCallback(() => {
    void fetchPosStateRef.current?.('live');
  }, []);
  const handleForceCloseTab = useCallback(() => {
    setActiveTab('CORTE');
  }, []);

  const {
    posConfig,
    setPosConfig,
    deviceId,
    ipLocal,
    setIpLocal,
    boundCaja,
    setBoundCaja,
    cajasLibres,
    setCajasLibres,
    cajasCatalogo,
    setCajasCatalogo,
    syncCatalogoAndBoundCaja,
    effectiveLanHost,
    isLanHostedWeb,
    isComanderoMode,
    themeMode,
    toggleThemeMode,
    forceCloseMode,
    setForceCloseMode,
    printQueueStatus,
    failedPrints,
    setFailedPrints,
    effectiveScaleDecimal,
    effectiveScalePct,
    showShortcuts,
    handleAdjustUiScale,
    handleToggleShowShortcuts,
    resolvePrinterTarget,
    safePrintTicket,
    refreshTerminalCajas,
    handlePesarGramera,
    toggleBrowserFullscreen,
  } = usePosShiftAndHardware({
    dispositivos,
    loading,
    sesionActiva,
    activeWaiter,
    setActiveWaiter,
    isStandaloneDesktop,
    notify,
    onPeripheralsFound: handlePeripheralsFound,
    onForceCloseTab: handleForceCloseTab,
    onForceCloseWebExit: goDashboard,
  });

  const [mutePrinterAlerts, setMutePrinterAlerts] = useState<boolean>(() =>
    readMutePrinterAlertsPreference()
  );
  const [printToastVisible, setPrintToastVisible] = useState<boolean>(false);
  const [retryingFailedPrints, setRetryingFailedPrints] = useState<boolean>(false);
  const prevFailedPrintsMetaRef = useRef<{ count: number; lastId: string | null }>({
    count: 0,
    lastId: null,
  });

  useEffect(() => {
    const count = failedPrints.length;
    const lastId = count > 0 ? String(failedPrints[count - 1]?.id ?? '') : null;
    const prev = prevFailedPrintsMetaRef.current;
    prevFailedPrintsMetaRef.current = { count, lastId };
    if (count === 0) {
      setPrintToastVisible(false);
      return;
    }
    const addedOrChanged = count > prev.count || (lastId !== null && lastId !== prev.lastId);
    if (addedOrChanged && !mutePrinterAlerts) {
      setPrintToastVisible(true);
    }
  }, [failedPrints, mutePrinterAlerts]);

  const handleToggleMutePrinterAlerts = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.checked;
      setMutePrinterAlerts(next);
      writeMutePrinterAlertsPreference(next);
      if (next) {
        setPrintToastVisible(false);
      }
    },
    []
  );

  const handleRetryAllFailedPrints = useCallback(async () => {
    if (failedPrints.length === 0 || retryingFailedPrints) return;
    setRetryingFailedPrints(true);
    const pending = [...failedPrints];
    setFailedPrints([]);
    setPrintToastVisible(false);
    try {
      for (const item of pending) {
        await safePrintTicket(item.ticket);
      }
    } finally {
      setRetryingFailedPrints(false);
    }
  }, [failedPrints, retryingFailedPrints, setFailedPrints, safePrintTicket]);

  const handleDiscardAllFailedPrints = useCallback(() => {
    setFailedPrints([]);
    setPrintToastVisible(false);
  }, [setFailedPrints]);

  const [showButtonShortcuts, setShowButtonShortcuts] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = window.localStorage.getItem('eliana_pos_show_button_shortcuts');
        if (stored === '0' || stored === 'false') return false;
        if (stored === '1' || stored === 'true') return true;
      } catch {
        // ignore storage errors
      }
    }
    return showShortcuts;
  });

  const handleToggleButtonShortcuts = useCallback(() => {
    setShowButtonShortcuts((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('eliana_pos_show_button_shortcuts', next ? '1' : '0');
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
    handleToggleShowShortcuts();
  }, [handleToggleShowShortcuts]);

  const cajaNombre = boundCaja?.nombre || posConfig.nombreCaja || 'CAJA PRINCIPAL';
  const cajeroNombre =
    isComanderoMode && activeWaiter
      ? activeWaiter.nombre_cajero
      : sesionActiva?.cajero_nombre || fallbackUser;

  const empresaConfigRef = useRef<EmpresaConfig | null>(null);
  if (empresaConfigRef.current === null && typeof window !== 'undefined') {
    empresaConfigRef.current = loadCachedEmpresaConfig();
  }

  const usesPrimaryLanBusFirst =
    !isLanHostedWeb &&
    (posConfig.rolTerminal === 'SECUNDARIA' || isComanderoMode) &&
    Boolean(effectiveLanHost && effectiveLanHost.trim());
  const [lanHostReachable, setLanHostReachable] = useState(false);
  const lanHostReachableRef = useRef(false);
  lanHostReachableRef.current = lanHostReachable;

  const posRuntimeRef = useRef({
    posConfig,
    ipLocal,
    deviceId,
    cajaNombre,
    effectiveLanHost,
    isLanHostedWeb,
    cajeroNombre,
    usesPrimaryLanBusFirst,
  });
  posRuntimeRef.current = {
    posConfig,
    ipLocal,
    deviceId,
    cajaNombre,
    effectiveLanHost,
    isLanHostedWeb,
    cajeroNombre,
    usesPrimaryLanBusFirst,
  };

  const computeEffectiveDegradedLanConnected = useCallback((): boolean => {
    return (
      posRuntimeRef.current.isLanHostedWeb ||
      !isOnlineRef.current ||
      getPosCloudCircuitState().isOpen ||
      pendingLanCountRef.current > 0 ||
      offlineQueueRef.current.length > 0
    );
  }, []);

  useEffect(() => {
    let active = true;
    const cachedEmp = empresaConfigRef.current;
    const skipCloudEmpresa =
      usesPrimaryLanBusFirst &&
      Boolean(cachedEmp && typeof cachedEmp.nombre_comercial === 'string' && cachedEmp.nombre_comercial.trim());
    if (!skipCloudEmpresa) {
      posFetch('/api/empresa', { cache: 'no-store', timeoutMs: 4500 })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!active || !d?.empresa) return;
          const emp = saveCachedEmpresaConfig(d.empresa);
          empresaConfigRef.current = emp;
          const synced = syncEmpresaToPosConfig(emp);
          setPosConfig((prev) =>
            JSON.stringify(prev) === JSON.stringify(synced) ? prev : synced
          );
        })
        .catch(() => {});
    }

    const onMenuOptionsUpdated = () => {
      setPosConfig(loadElianaPosConfig());
    };
    const onGruposUpdated = () => {
      void fetchPosStateRef.current?.('full');
    };
    window.addEventListener('eliana-principios-updated', onMenuOptionsUpdated);
    window.addEventListener('eliana-grupos-updated', onGruposUpdated);

    return () => {
      active = false;
      window.removeEventListener('eliana-principios-updated', onMenuOptionsUpdated);
      window.removeEventListener('eliana-grupos-updated', onGruposUpdated);
    };
  }, [setPosConfig]);

  const requestSupervisorPin = useCallback((actionLabel: string): Promise<string | null> => {
    return new Promise((resolve) => {
      setSupervisorPrompt({ actionLabel, resolve });
    });
  }, []);

  const focusCapture = useCallback(() => {
    setTimeout(() => captureInputRef.current?.focus(), 40);
  }, []);

  useEffect(() => {
    try {
      const savedQ = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (savedQ) setOfflineQueue(JSON.parse(savedQ));
      const savedLast = localStorage.getItem(LAST_PAYMENT_KEY);
      if (savedLast) setLastPayment(JSON.parse(savedLast));
    } catch {
      // ignore storage errors
    }
  }, []);

  const persistSnapshotPreservingCatalogs = useCallback((incomingData: Record<string, unknown>) => {
    try {
      const rawPrev = localStorage.getItem('eliana_pos_snapshot_v1');
      const prevSnap = rawPrev ? (JSON.parse(rawPrev) as Record<string, unknown>) : null;
      const merged = mergePosSnapshotPreservingCatalogs(prevSnap, incomingData);
      localStorage.setItem('eliana_pos_snapshot_v1', JSON.stringify(merged));
    } catch {
      // ignore quota or parse error
    }
  }, []);

  const applyPosPayload = useCallback(
    (
      data: Record<string, unknown>,
      fetchStartedAtMs = Date.now(),
      opts?: {
        persistSnapshot?: boolean;
        scope?: 'live' | 'full' | 'lan';
        fetchSeq?: number;
        requestEpoch?: number;
        source?: ReconcileSnapshotInput['source'];
        incomingLanVersion?: number | null;
      }
    ) => {
      const effectiveScope = opts?.scope ?? (Array.isArray(data.productos) ? 'full' : 'live');
      const incomingSeq = typeof opts?.fetchSeq === 'number' ? opts.fetchSeq : 0;
      const staleness = shouldSkipStaleCashPayload({
        scope: effectiveScope,
        fetchSeq: incomingSeq,
        latestAppliedSeq: latestAppliedFetchSeqRef.current,
        fetchStartedAtMs,
        lastMutationAtMs: lastMutationAtRef.current,
      });
      if (staleness.skipAll) {
        return;
      }
      if (incomingSeq > latestAppliedFetchSeqRef.current) {
        latestAppliedFetchSeqRef.current = incomingSeq;
      }
      if (staleness.scheduleFollowUpRefresh) {
        setTimeout(() => {
          void fetchPosStateRef.current?.('live');
        }, 120);
      }

      const intentStore = intentStoreRef.current!;
      const incomingVer =
        opts?.incomingLanVersion !== undefined
          ? opts.incomingLanVersion
          : typeof data.lanVersion === 'number' && data.lanVersion > 0
            ? data.lanVersion
            : null;
      const source: ReconcileSnapshotInput['source'] =
        opts?.source ?? (effectiveScope === 'lan' ? 'LAN_GET' : 'CLOUD_POLL');

      if (typeof incomingVer === 'number' && incomingVer > 0) {
        if (source === 'MUTATION_RESPONSE') {
          intentStore.observeLanVersion(incomingVer, true);
        }
        lanVersionRef.current = Math.max(lanVersionRef.current, incomingVer);
      }
      if (typeof data.serverCursor === 'string' && data.serverCursor) {
        serverCursorRef.current = data.serverCursor;
      }

      if (Array.isArray(data.mesas) || Array.isArray(data.ordenes)) {
        const recResult = intentStore.reconcileIncomingOrdersSnapshot(
          {
            incomingOrders: Array.isArray(data.ordenes)
              ? (data.ordenes as PosOrden[])
              : latestOrdenesRef.current,
            incomingMesas: Array.isArray(data.mesas)
              ? (data.mesas as PosMesa[])
              : latestMesasRef.current,
            currentOrders: latestOrdenesRef.current,
            currentMesas: latestMesasRef.current,
            requestStartedAtMs: fetchStartedAtMs,
            requestEpoch: opts?.requestEpoch ?? intentStore.getCurrentEpoch(),
            incomingLanVersion: incomingVer,
            source,
          },
          {
            activeOrderId: activeOrdenIdSyncRef.current,
            selectedItemId: selectedItemIdRef.current,
          }
        );

        if (!recResult.accepted) {
          return;
        }

        if (Array.isArray(data.mesas)) {
          latestMesasRef.current = recResult.mesas;
          setMesas(recResult.mesas);
        }
        if (Array.isArray(data.ordenes)) {
          latestOrdenesRef.current = recResult.orders;
          setOrdenes(recResult.orders);
          if (opts?.persistSnapshot) {
            const snap = buildSnapshotPayloadWithReconciledOrders(data, recResult.orders);
            persistSnapshotPreservingCatalogs(snap);
          }
        }
        if (recResult.remappedActiveOrderId !== activeOrdenIdSyncRef.current) {
          activeOrdenIdSyncRef.current = recResult.remappedActiveOrderId;
          setOrdenActivaId(recResult.remappedActiveOrderId);
        }
        if (recResult.remappedSelectedItemId !== selectedItemIdRef.current) {
          selectedItemIdRef.current = recResult.remappedSelectedItemId;
          setSelectedItemId(recResult.remappedSelectedItemId);
        }
      }
    const incomingCatalogVer =
      typeof data.catalogVersion === 'string' && data.catalogVersion
        ? data.catalogVersion
        : typeof data.catalog_version === 'string' && data.catalog_version
          ? data.catalog_version
          : null;
    if (Array.isArray(data.productos)) {
      setProductos(data.productos as ProductoVenta[]);
      if (incomingCatalogVer) {
        lastCatalogVersionRef.current = incomingCatalogVer;
      }
    } else if (
      incomingCatalogVer &&
      lastCatalogVersionRef.current &&
      incomingCatalogVer !== lastCatalogVersionRef.current &&
      !catalogRefreshInFlightRef.current
    ) {
      catalogRefreshInFlightRef.current = true;
      setTimeout(() => {
        void Promise.resolve(fetchPosStateRef.current?.('full', { force: true })).finally(() => {
          catalogRefreshInFlightRef.current = false;
        });
      }, 0);
    }
    if (!staleness.skipCashFields) {
      const nextSes = (data.sesionActiva as SesionCaja) || null;
      setSesionActiva(nextSes);
      if (data.orphanSesionActiva && typeof data.orphanSesionActiva === 'object') {
        setOrphanSesionActiva(data.orphanSesionActiva as SesionCaja);
      } else if (nextSes || !resumedOrphanDateRef.current) {
        setOrphanSesionActiva(null);
      }
      if (Array.isArray(data.sesionesHoy)) setSesionesHoy(data.sesionesHoy as SesionCajaResumenHoy[]);
      else if (Array.isArray(data.sesiones)) setSesionesHoy(data.sesiones as SesionCajaResumenHoy[]);
      if (data.resumenTurnoCaja && typeof data.resumenTurnoCaja === 'object') {
        setResumenTurnoCaja(data.resumenTurnoCaja as ResumenTurnoCaja);
      }
      if (data.consolidadoDia && typeof data.consolidadoDia === 'object') {
        setConsolidadoDia(data.consolidadoDia as ConsolidadoDiaPos);
      }
      setSalidasDiaCaja(Number(data.salidasDiaCaja || 0));
      if (Array.isArray(data.abonosCreditoHoy)) {
        setAbonosCreditoHoy(data.abonosCreditoHoy as Array<Record<string, unknown>>);
      }
      setAbonosEfectivoHoy(Number(data.abonosEfectivoHoy || 0));
      setAbonosDatafonoHoy(Number(data.abonosDatafonoHoy || 0));
      setAbonosTransferenciaHoy(Number(data.abonosTransferenciaHoy || 0));
      setEntradasEfectivoHoy(Number(data.entradasEfectivoHoy || 0));
      setDevolucionesEfectivoHoy(Number(data.devolucionesEfectivoHoy || 0));
      setFlujoEfectivoDetallado((data.flujoEfectivoDetallado as FlujoEfectivoRow[]) || []);
    }
    setEventosTurno((data.eventosTurno as EventoTurno[]) || []);
    if (Array.isArray(data.creditosClientes)) setCreditosClientes(data.creditosClientes as ClienteCreditoResumen[]);
    setDevolucionesDia((data.devolucionesDia as DevolucionDia[]) || []);
    setCorteDepartamentos((data.corteDepartamentos as CorteDepartamento[]) || []);
    setConsumosInternosHoy((data.consumosInternosHoy as PosOrden[]) || []);
    setGananciaEstimadaHoy(Number(data.gananciaEstimadaHoy || 0));
    if (Array.isArray(data.movimientosInventario)) setMovimientosInventario(data.movimientosInventario as InventarioMovimiento[]);
    if (Array.isArray(data.operarios)) {
      setOperarios(data.operarios as OperarioPos[]);
      if (opts?.scope === 'full' || Array.isArray(data.productos)) {
        pruneOfflineUsersCache(
          data.operarios as Array<{ username?: string | null; activo?: boolean | null }>
        );
      }
    }
    if (Array.isArray(data.insumos)) setInsumosCatalogo(data.insumos as InsumoCatalogItem[]);
    if (Array.isArray(data.subcategoriasPos)) {
      setSubcategoriasPos(data.subcategoriasPos as SubcategoriaPosOption[]);
    }
    if (Array.isArray(data.categoriasContables)) {
      setCategoriasContables(data.categoriasContables as CategoriaContablePos[]);
    }
    if (Array.isArray(data.conceptosGastoRecientes)) {
      setConceptosGastoRecientes(data.conceptosGastoRecientes as string[]);
    }
    if (Array.isArray(data.categoriasGastoRecientes)) {
      setCategoriasGastoRecientes(data.categoriasGastoRecientes as string[]);
    }
    if (Array.isArray(data.clientes)) setClientesDomicilioCache(data.clientes as PosCliente[]);
    if (Array.isArray(data.categorias)) setCategorias(data.categorias as PosCategoria[]);
    if (Array.isArray(data.zonas)) setZonasReales(data.zonas as Array<{ id: string; nombre: string }>);
    if (Array.isArray(data.dispositivos)) setDispositivos(data.dispositivos as PosDispositivo[]);
    if (Array.isArray(data.cajasCatalogo)) syncCatalogoAndBoundCaja(data.cajasCatalogo as PosCaja[]);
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
  }, [syncCatalogoAndBoundCaja, persistSnapshotPreservingCatalogs]);

  const fetchPosState = useCallback(
    async (scope: 'live' | 'full' = 'live', opts?: { force?: boolean; fechaOverride?: string }) => {
      const rt = posRuntimeRef.current;
      const effectiveFecha =
        opts?.fechaOverride || resumedOrphanDateRef.current || getColombiaDateStr();
      if (rt.isLanHostedWeb) {
        const fetchStartedAtMs = Date.now();
        const fetchStartedEpoch = intentStoreRef.current?.getCurrentEpoch() ?? 0;
        const myFetchSeq = ++fetchSeqRef.current;
        try {
          const lanData = await lanGetState(
            rt.posConfig.ipCajaPrincipal,
            rt.cajaNombre,
            undefined,
            effectiveFecha
          );
          if (lanData) {
            applyPosPayload(lanData, fetchStartedAtMs, {
              scope: 'lan',
              fetchSeq: myFetchSeq,
              requestEpoch: fetchStartedEpoch,
              source: 'LAN_GET',
            });
            setIsOnline(false);
            setLanConnected(true);
          }
        } finally {
          setLoading(false);
        }
        return;
      }

      if (scope === 'full') {
        if (fetchFullPromiseRef.current) {
          return fetchFullPromiseRef.current;
        }
        if (!opts?.force && Date.now() - lastFetchFullAtRef.current < 1500) {
          return;
        }
      } else if (fetchLiveInFlightRef.current) {
        return;
      }

      if (scope === 'full') {
        lastFetchFullAtRef.current = Date.now();
      } else {
        fetchLiveInFlightRef.current = true;
      }
      fetchPosInFlightRef.current = true;

      const executeFetch = async () => {
        const cur = posRuntimeRef.current;
        const myFetchSeq = ++fetchSeqRef.current;
        const fetchStartedAtMs = Date.now();
        const fetchStartedEpoch = intentStoreRef.current?.getCurrentEpoch() ?? 0;
        const lanVersionBeforeFetch =
          intentStoreRef.current?.getHighestLanVersion() ?? lanVersionRef.current;
        const fechaHoy =
          opts?.fechaOverride || resumedOrphanDateRef.current || getColombiaDateStr();
        const shouldReadLocalLan =
          cur.posConfig.rolTerminal === 'PRINCIPAL' ||
          (isTauriDesktop() && cur.effectiveLanHost === '127.0.0.1:4545');
        const shouldReadPrimaryLanBus =
          cur.usesPrimaryLanBusFirst &&
          lanHostReachableRef.current;
        try {
          if (shouldReadPrimaryLanBus) {
            const lanPrimaryData = await lanGetState(
              cur.effectiveLanHost,
              cur.cajaNombre,
              undefined,
              fechaHoy
            );
            if (lanPrimaryData) {
              setLanHostReachable(true);
              lanHostReachableRef.current = true;
              applyPosPayload(lanPrimaryData, fetchStartedAtMs, {
                persistSnapshot: true,
                scope: 'lan',
                fetchSeq: myFetchSeq,
                requestEpoch: fetchStartedEpoch,
                source: 'LAN_GET',
              });
              setLanConnected(computeEffectiveDegradedLanConnected());
              return;
            }
            setLanHostReachable(false);
            lanHostReachableRef.current = false;
          }
          const res = await posFetch(
            `/api/pos?fecha=${fechaHoy}&caja=${encodeURIComponent(cur.cajaNombre)}&scope=${scope}${
              cur.deviceId ? `&device_id=${encodeURIComponent(cur.deviceId)}` : ''
            }${cur.posConfig.rolTerminal === 'PRINCIPAL' ? '&claim_print=1' : ''}`,
            {
              timeoutMs: scope === 'full' ? 7500 : 6500,
              useEtagCache: scope === 'live',
            }
          );
          if (res.ok && res.headers.get('X-Eliana-From-Etag-304') === '1') {
            cloudFailureStreakRef.current = 0;
            lastCloudOkAtRef.current = Date.now();
            recordPosCloudSuccess();
            syncDiagnosticsRef.current.lastSuccessAtIso = new Date().toISOString();
            syncDiagnosticsRef.current.lastSyncError = null;
            let lanOpsLen304 = 0;
            if (shouldReadLocalLan) {
              const lanRes304 = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
              if (lanRes304.ok) {
                lanOpsLen304 = lanRes304.pendingOps.length;
                pendingLanCountRef.current = lanOpsLen304;
                setPendingLanCount(lanOpsLen304);
              }
            }
            const mustBlockCloud304 = shouldBlockCloudPayloadForPendingOutbox({
              rolTerminal: cur.posConfig.rolTerminal,
              pendingLanCount: pendingLanCountRef.current,
              offlineQueueLength: offlineQueueRef.current.length,
              lanPendingOpsLength: lanOpsLen304,
            });
            setIsOnline(true);
            if (!mustBlockCloud304) {
              setLanConnected(false);
              if (
                syncDiagnosticsRef.current.phase === 'WAITING_BACKOFF' ||
                syncDiagnosticsRef.current.phase === 'ERROR'
              ) {
                syncDiagnosticsRef.current.phase = 'IDLE';
              }
            } else if (!syncPromiseRef.current && !syncBidirectionalInFlightRef.current) {
              void syncBidirectionalFnRef.current?.();
            }
            setLoading(false);
            return;
          }
          const parsed = await parseJsonSafe<Record<string, unknown>>(res);
          if (!res.ok || !parsed.ok) {
            const isOkStatusParseErr = !parsed.ok && (res.ok || res.status === 304);
            const statusErr = (
              isOkStatusParseErr
                ? parsed.error
                : new Error(
                    parsed.ok
                      ? String(parsed.data?.error || `HTTP ${res.status}`)
                      : `HTTP ${res.status}: ${parsed.error.message}`
                  )
            ) as Error & { status?: number; body?: unknown };
            statusErr.status = res.status;
            statusErr.body = parsed.ok ? parsed.data : parsed.rawText;
            throw statusErr;
          }
          const data = parsed.data;
          if (data.success) {
            cloudFailureStreakRef.current = 0;
            lastCloudOkAtRef.current = Date.now();
            recordPosCloudSuccess();
            let lanOpsLen = 0;
            if (shouldReadLocalLan) {
              const lanRes = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
              if (lanRes.ok) {
                lanOpsLen = lanRes.pendingOps.length;
                pendingLanCountRef.current = lanOpsLen;
                setPendingLanCount(lanOpsLen);
              } else {
                syncDiagnosticsRef.current.lastSyncError = {
                  endpoint: `GET ${cur.effectiveLanHost}/lan/pending`,
                  httpStatus: lanRes.status ?? null,
                  message: lanRes.error || 'Error leyendo outbox LAN local',
                  timestampIso: new Date().toISOString(),
                };
              }
            }
            const mustBlockCloud = shouldBlockCloudPayloadForPendingOutbox({
              rolTerminal: cur.posConfig.rolTerminal,
              pendingLanCount: pendingLanCountRef.current,
              offlineQueueLength: offlineQueueRef.current.length,
              lanPendingOpsLength: lanOpsLen,
            });
            if (mustBlockCloud) {
              if (!syncPromiseRef.current && !syncBidirectionalInFlightRef.current) {
                void syncBidirectionalFnRef.current?.();
              }
              const safeCloudPayload = buildSafeCloudCatalogAndTablesPayload({
                cloudData: data,
                currentOrders: latestOrdenesRef.current,
                preserveLocalCashSession: shouldReadLocalLan,
              });
              applyPosPayload(safeCloudPayload, fetchStartedAtMs, {
                scope,
                fetchSeq: myFetchSeq,
                requestEpoch: fetchStartedEpoch,
                source: 'CLOUD_POLL',
              });
              syncDiagnosticsRef.current.lastSuccessAtIso = new Date().toISOString();
              if (
                productosCountRef.current === 0 &&
                scope === 'live' &&
                !fetchFullPromiseRef.current
              ) {
                void fetchPosStateRef.current?.('full', { force: true });
              }
              if (shouldReadLocalLan) {
                const lanPendingView = await lanGetState(
                  cur.effectiveLanHost,
                  cur.cajaNombre,
                  undefined,
                  fechaHoy
                );
                if (lanPendingView) {
                  applyPosPayload(lanPendingView, fetchStartedAtMs, {
                    persistSnapshot: true,
                    scope: 'lan',
                    fetchSeq: myFetchSeq,
                    requestEpoch: fetchStartedEpoch,
                    source: 'LAN_GET',
                  });
                  setLanConnected(true);
                }
              }
              setIsOnline(true);
              return;
            }
            applyPosPayload(data, fetchStartedAtMs, {
              scope,
              fetchSeq: myFetchSeq,
              requestEpoch: fetchStartedEpoch,
              source: 'CLOUD_POLL',
            });
            setIsOnline(true);
            setLanConnected(false);
            syncDiagnosticsRef.current.lastSuccessAtIso = new Date().toISOString();
            syncDiagnosticsRef.current.lastSyncError = null;
            if (
              syncDiagnosticsRef.current.phase === 'WAITING_BACKOFF' ||
              syncDiagnosticsRef.current.phase === 'ERROR'
            ) {
              syncDiagnosticsRef.current.phase = 'IDLE';
            }
            if (shouldReadLocalLan) {
              const epochChangedDuringFetch =
                (intentStoreRef.current?.getCurrentEpoch() ?? 0) !== fetchStartedEpoch;
              const lanVersionChangedDuringFetch =
                (intentStoreRef.current?.getHighestLanVersion() ?? lanVersionRef.current) !==
                lanVersionBeforeFetch;
              const queueHasPendingOrInFlight =
                Boolean(mutationQueueRef.current?.hasInFlightMutations()) ||
                (mutationQueueRef.current?.getPendingCount() ?? 0) > 0;
              if (
                !epochChangedDuringFetch &&
                !lanVersionChangedDuringFetch &&
                !queueHasPendingOrInFlight
              ) {
                const empresaSnap =
                  data.empresaConfig && typeof data.empresaConfig === 'object'
                    ? data.empresaConfig
                    : empresaConfigRef.current || loadCachedEmpresaConfig();
                const snapshotWithEmpresa = {
                  ...data,
                  empresaConfig: empresaSnap,
                  snapshot_fetched_at_ms: fetchStartedAtMs,
                };
                void lanSyncSnapshot(cur.effectiveLanHost, snapshotWithEmpresa);
              }
            }
            if (cur.posConfig.rolTerminal === 'PRINCIPAL') {
              if (
                Array.isArray(data.impresionesRemotasPendientes) &&
                data.impresionesRemotasPendientes.length > 0
              ) {
                const printedIds: string[] = [];
                for (const job of data.impresionesRemotasPendientes) {
                  if (!job?.id || printedRemoteIdsRef.current.has(job.id)) continue;
                  printedRemoteIdsRef.current.add(job.id);
                  const prnRes = await executeClaimedRemotePrintJob(
                    {
                      id: job.id,
                      orden_id: job.orden_id ?? null,
                      estacion: job.estacion ?? null,
                      printer_ip: job.printer_ip ?? null,
                      contenido_escpos: String(job.contenido_escpos || ''),
                    },
                    {
                      cajasCatalogo: Array.isArray(data.cajasCatalogo)
                        ? (data.cajasCatalogo as PosCaja[])
                        : undefined,
                      dispositivos: Array.isArray(data.dispositivos)
                        ? (data.dispositivos as PosDispositivo[])
                        : undefined,
                      fallbackConfig: cur.posConfig,
                    }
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
              persistSnapshotPreservingCatalogs(data);
            }, 0);
            return;
          }
        } catch (err: unknown) {
          const errWithMeta = err as { status?: number; body?: unknown; message?: string } | null;
          const isOutage =
            err instanceof PosCloudUnavailableError ||
            isRetriableCloudOutageError(err, errWithMeta?.status, errWithMeta?.body);
          if (isOutage) {
            cloudFailureStreakRef.current += 1;
            recordPosCloudFailure(errWithMeta?.message || 'polling_outage', { kind: 'polling' });
            syncDiagnosticsRef.current.lastSyncError = {
              endpoint: 'GET /api/pos',
              httpStatus: typeof errWithMeta?.status === 'number' ? errWithMeta.status : null,
              message: errWithMeta?.message || 'polling_outage',
              timestampIso: new Date().toISOString(),
            };
          }
          if (
            !isOutage ||
            (cloudFailureStreakRef.current < 2 &&
              navigator.onLine &&
              !getPosCloudCircuitState().isOpen)
          ) {
            return;
          }
          setIsOnline(false);
          let lanData = cur.effectiveLanHost
            ? await lanGetState(cur.effectiveLanHost, cur.cajaNombre)
            : null;
          if (
            !lanData &&
            cur.posConfig.rolTerminal !== 'PRINCIPAL' &&
            Date.now() - lastLanHealAtRef.current > 15000
          ) {
            lastLanHealAtRef.current = Date.now();
            const subnetPrefix =
              extractIpv4Subnet24Prefix(cur.ipLocal) ||
              extractIpv4Subnet24Prefix(cur.effectiveLanHost);
            if (subnetPrefix) {
              void discoverPrimaryServerOnSubnet(subnetPrefix, 4545)
                .then(async (discovered) => {
                  if (!discovered?.hostIp) return;
                  const newHost = `${discovered.hostIp}:4545`;
                  const nextCfg = { ...posRuntimeRef.current.posConfig, ipCajaPrincipal: newHost };
                  saveElianaPosConfig(nextCfg);
                  setPosConfig(nextCfg);
                  const healedLanData = await lanGetState(newHost, posRuntimeRef.current.cajaNombre);
                  if (healedLanData) {
                    applyPosPayload(healedLanData, Date.now(), {
                      persistSnapshot: true,
                      scope: 'lan',
                    });
                    setLanConnected(true);
                    const healedOpsRes = await lanGetPendingOpsDetailed(newHost);
                    if (healedOpsRes.ok) {
                      pendingLanCountRef.current = healedOpsRes.pendingOps.length;
                      setPendingLanCount(healedOpsRes.pendingOps.length);
                    }
                  }
                })
                .catch(() => {
                  // ignore subnet scan errors
                });
            }
          }
          if (lanData) {
            applyPosPayload(lanData, fetchStartedAtMs, {
              persistSnapshot: true,
              scope: 'lan',
              fetchSeq: myFetchSeq,
            });
            setLanConnected(true);
            const lanRes = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
            if (lanRes.ok) {
              pendingLanCountRef.current = lanRes.pendingOps.length;
              setPendingLanCount(lanRes.pendingOps.length);
            }
          } else {
            let restoredLocal = false;
            try {
              const rawSnap = localStorage.getItem('eliana_pos_snapshot_v1');
              if (rawSnap) {
                const parsedSnap = JSON.parse(rawSnap) as Record<string, unknown>;
                const preserveLocalOrders = shouldPreserveLocalOrdersOverStaleSnapshot({
                  offlineQueueLength: offlineQueueRef.current.length,
                  localOrdersCount: latestOrdenesRef.current.length,
                });
                const safeSnap = preserveLocalOrders
                  ? { ...parsedSnap, ordenes: undefined }
                  : parsedSnap;
                applyPosPayload(safeSnap, fetchStartedAtMs, { scope: 'lan', fetchSeq: myFetchSeq });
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
          if (scope === 'full') {
            fetchFullPromiseRef.current = null;
          } else {
            fetchLiveInFlightRef.current = false;
          }
          fetchPosInFlightRef.current = Boolean(
            fetchFullPromiseRef.current || fetchLiveInFlightRef.current
          );
          setLoading(false);
        }
      };

      const p = executeFetch();
      if (scope === 'full') {
        fetchFullPromiseRef.current = p;
      }
      return p;
    },
    [applyPosPayload, persistSnapshotPreservingCatalogs, notify, computeEffectiveDegradedLanConnected]
  );

  fetchPosStateRef.current = fetchPosState;

  useEffect(() => {
    if (productosCountRef.current > 0 || mesas.length > 0) return;
    try {
      const rawSnap = localStorage.getItem('eliana_pos_snapshot_v1');
      if (!rawSnap) return;
      const parsedSnap = JSON.parse(rawSnap) as Record<string, unknown>;
      const preserveLocalOrders = shouldPreserveLocalOrdersOverStaleSnapshot({
        offlineQueueLength: offlineQueueRef.current.length,
        localOrdersCount: latestOrdenesRef.current.length,
      });
      const safeSnap: Record<string, unknown> = {
        ...parsedSnap,
        ordenes: preserveLocalOrders ? undefined : parsedSnap.ordenes,
      };
      applyPosPayload(safeSnap, Date.now(), { scope: 'lan', persistSnapshot: false });
    } catch {
      // ignore snapshot parse errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loading) return;
    const watchdog = setTimeout(() => {
      setLoading(false);
    }, 4000);
    return () => clearTimeout(watchdog);
  }, [loading]);

  useEffect(() => {
    if (initialFetchCajaRef.current === cajaNombre) return;
    if (usesPrimaryLanBusFirst && effectiveLanHost) {
      let cancelled = false;
      void (async () => {
        try {
          const lanInitial = await lanGetState(effectiveLanHost, cajaNombre);
          if (cancelled) return;
          if (lanInitial && Array.isArray(lanInitial.productos) && lanInitial.productos.length > 0) {
            initialFetchCajaRef.current = cajaNombre;
            setLanHostReachable(true);
            lanHostReachableRef.current = true;
            applyPosPayload(lanInitial, Date.now(), { persistSnapshot: true, scope: 'lan' });
            setLanConnected(computeEffectiveDegradedLanConnected());
            setLoading(false);
            return;
          }
          initialFetchCajaRef.current = cajaNombre;
          void fetchPosState('full', { force: true });
        } catch {
          if (cancelled) return;
          initialFetchCajaRef.current = cajaNombre;
          void fetchPosState('full', { force: true });
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    initialFetchCajaRef.current = cajaNombre;
    void fetchPosState('full', { force: true });
  }, [cajaNombre, effectiveLanHost, usesPrimaryLanBusFirst, applyPosPayload, fetchPosState, computeEffectiveDegradedLanConnected]);

  useEffect(() => {
    if (activeTab !== 'CARTERA') return;
    if (isOnline && !lanConnected && !isLanHostedWeb) {
      void fetchPosState('full');
    } else {
      void fetchPosState('live');
    }
  }, [activeTab, isOnline, lanConnected, isLanHostedWeb, fetchPosState]);

  // Suscripción Long-Poll instantánea en LAN (<25ms) + respaldo periódico desacoplado
  // Mantiene lanWaitChange siempre activo en CAJA_AUXILIAR y COMANDERO_PC cuando :4545 está configurado
  useEffect(() => {
    const keepLanLongPollActive =
      isLanHostedWeb ||
      usesPrimaryLanBusFirst ||
      lanConnected ||
      !isOnline;
    if (!keepLanLongPollActive || !effectiveLanHost) return;
    const ctrl = new AbortController();
    let active = true;
    const probeInitialLan = async () => {
      if (!usesPrimaryLanBusFirst) return;
      const initialLan = await lanGetState(effectiveLanHost, cajaNombre);
      if (!active || ctrl.signal.aborted) return;
      if (initialLan) {
        setLanHostReachable(true);
        lanHostReachableRef.current = true;
        applyPosPayload(initialLan, Date.now(), { persistSnapshot: true, scope: 'lan' });
        setLanConnected(computeEffectiveDegradedLanConnected());
      } else {
        setLanHostReachable(false);
        lanHostReachableRef.current = false;
      }
    };
    const loop = async () => {
      await probeInitialLan();
      while (active && !ctrl.signal.aborted) {
        const waitStartedAtMs = Date.now();
        const waitStartedEpoch = intentStoreRef.current?.getCurrentEpoch() ?? 0;
        const res = await lanWaitChange(
          effectiveLanHost,
          lanVersionRef.current,
          cajaNombre,
          10000,
          ctrl.signal
        );
        if (!active || ctrl.signal.aborted) break;
        if (res && !res.unchanged) {
          setLanHostReachable(true);
          lanHostReachableRef.current = true;
          applyPosPayload(res, waitStartedAtMs, {
            scope: 'lan',
            source: 'LAN_WAIT',
            requestEpoch: waitStartedEpoch,
            incomingLanVersion: typeof res.lanVersion === 'number' ? res.lanVersion : null,
          });
          setLanConnected(computeEffectiveDegradedLanConnected());
        } else if (res && res.unchanged) {
          setLanHostReachable(true);
          lanHostReachableRef.current = true;
        } else if (!res) {
          if (usesPrimaryLanBusFirst) {
            setLanHostReachable(false);
            lanHostReachableRef.current = false;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    };
    void loop();
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [isOnline, lanConnected, isLanHostedWeb, usesPrimaryLanBusFirst, effectiveLanHost, cajaNombre, applyPosPayload]);

  useEffect(() => {
    const onVisTrack = () => {
      setDocumentHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisTrack);
    return () => document.removeEventListener('visibilitychange', onVisTrack);
  }, []);

  productosCountRef.current = productos.length;
  latestSesionActivaRef.current = Boolean(sesionActiva && sesionActiva.estado === 'ABIERTA');
  ipLocalRef.current = ipLocal;

  useEffect(() => {
    const hasOpenShift = Boolean(sesionActiva && sesionActiva.estado === 'ABIERTA');
    const rolTerm = isComanderoMode ? 'COMANDERO' : posConfig.rolTerminal;
    const intervalMs = resolvePosCloudPollIntervalMs({
      isLanHostedWeb,
      usesPrimaryLanBusFirst,
      lanHostReachable,
      rolTerminal: rolTerm,
      hasOpenShift,
      isStandby: standbyMode,
      isWaiterPinGate: isComanderoMode && !activeWaiter,
      documentHidden,
      isOnline,
    });

    if (intervalMs === null) {
      // Si la terminal secundaria usa LAN :4545 viva, solo refresco local gratis cada 45s
      if (usesPrimaryLanBusFirst && lanHostReachable && effectiveLanHost && !standbyMode && !documentHidden) {
        const lanSafetyTimer = setInterval(() => {
          if (syncBidirectionalInFlightRef.current || Boolean(syncPromiseRef.current)) return;
          void lanGetState(effectiveLanHost, cajaNombre).then((snap) => {
            if (snap) {
              applyPosPayload(snap, Date.now(), { persistSnapshot: true, scope: 'lan', source: 'LAN_GET' });
            }
          });
        }, 45_000);
        return () => clearInterval(lanSafetyTimer);
      }
      return;
    }

    const timer = setInterval(() => {
      if (syncBidirectionalInFlightRef.current || Boolean(syncPromiseRef.current)) return;
      if (getPosCloudCircuitState().isOpen) return;
      void fetchPosState('live');
    }, intervalMs);
    return () => clearInterval(timer);
  }, [
    lanHostReachable,
    isLanHostedWeb,
    usesPrimaryLanBusFirst,
    effectiveLanHost,
    cajaNombre,
    posConfig.rolTerminal,
    isComanderoMode,
    activeWaiter,
    standbyMode,
    documentHidden,
    sesionActiva?.estado,
    applyPosPayload,
    fetchPosState,
  ]);

  // Sincronización periódica multi-caja al recuperar foco (con cooldown anti-ráfaga)
  useEffect(() => {
    const onVisible = () => {
      if (syncBidirectionalInFlightRef.current || Boolean(syncPromiseRef.current)) return;
      if (document.visibilityState !== 'visible') return;
      if (usesPrimaryLanBusFirst && lanHostReachableRef.current) return;
      if (!shouldRunFocusRefresh(lastCloudOkAtRef.current, Date.now(), 15_000)) return;
      if (getPosCloudCircuitState().isOpen) return;
      void fetchPosState('live');
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [usesPrimaryLanBusFirst, fetchPosState]);

  const pushHotCatalogMirrorToLan = useCallback(
    (patch: Record<string, unknown>) => {
      const shouldMirror =
        posConfig.rolTerminal === 'PRINCIPAL' ||
        (posConfig.rolTerminal === 'SECUNDARIA' &&
          Boolean(effectiveLanHost) &&
          lanHostReachableRef.current) ||
        (isTauriDesktop() && effectiveLanHost === '127.0.0.1:4545');
      if (!shouldMirror) return;
      persistSnapshotPreservingCatalogs(patch);
      void lanSyncSnapshot(effectiveLanHost, patch);
    },
    [posConfig.rolTerminal, effectiveLanHost, persistSnapshotPreservingCatalogs]
  );

  const executePosAction = useCallback(
    async (action: string, payload: Record<string, unknown>): Promise<Record<string, any>> => {
      const permCheck = isComanderoActionAllowed(action, isComanderoMode);
      if (!permCheck.allowed) {
        throw new Error(permCheck.reason || 'Acción no permitida en terminal Comandero.');
      }

      // Mutex síncrono anti-doble-clic para todas las mutaciones financieras y maestras
      const mutexActions = new Set([
        'FACTURAR_ORDEN',
        'ENVIAR_COMANDA',
        'DEVOLVER_ITEM_FACTURADO',
        'DEVOLVER_TICKET_COMPLETO',
        'ABRIR_TURNO_CAJA',
        'MOVIMIENTO_EFECTIVO_CAJA',
        'REGISTRAR_ABONO_CREDITO',
        'REGISTRAR_PAGO_PARCIAL',
        'ELIMINAR_PAGO_PARCIAL',
        'CIERRE_PARCIAL_TURNO',
        'CIERRE_TOTAL_CAJA',
        'CREAR_CLIENTE_POS',
        'CREAR_INSUMO_RAPIDO_POS',
      ]);
      const mutexKey = mutexActions.has(action)
        ? `${action}:${String(payload.orden_id || payload.item_id || payload.id || 'global')}`
        : null;
      if (mutexKey) {
        if (inFlightActionKeysRef.current.has(mutexKey)) {
          throw new Error('Operación ya en curso. Espera un instante...');
        }
        inFlightActionKeysRef.current.add(mutexKey);
      }

      lastMutationAtRef.current = Date.now();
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
          usuario_username: activeWaiter?.username || sesionActiva?.usuario_username || user?.username,
          rol_terminal: isComanderoMode ? 'COMANDERO' : posConfig.rolTerminal,
          ...payload,
          fecha:
            typeof payload.fecha === 'string' && payload.fecha.trim()
              ? payload.fecha
              : getColombiaDateStr(),
          client_created_at:
            typeof payload.client_created_at === 'string' && payload.client_created_at.trim()
              ? payload.client_created_at
              : new Date().toISOString(),
          ...(idempKey ? { idempotency_key: idempKey } : {}),
        };

        const runLanFallback = async () => {
          let activeLanHost = effectiveLanHost;
          let lanRes = activeLanHost ? await lanPostAction(activeLanHost, fullPayload) : null;
          if (!lanRes && posConfig.rolTerminal !== 'PRINCIPAL') {
            const subnetPrefix =
              extractIpv4Subnet24Prefix(ipLocal) || extractIpv4Subnet24Prefix(effectiveLanHost);
            const discovered = subnetPrefix
              ? await discoverPrimaryServerOnSubnet(subnetPrefix, 4545)
              : null;
            if (discovered?.hostIp) {
              const newHost = `${discovered.hostIp}:4545`;
              const nextCfg = { ...posConfig, ipCajaPrincipal: newHost };
              saveElianaPosConfig(nextCfg);
              setPosConfig(nextCfg);
              activeLanHost = newHost;
              lanRes = await lanPostAction(newHost, fullPayload);
            }
          }
          if (lanRes && lanRes.success === false) {
            const lanErr = new Error(
              String(lanRes.error || 'Operación rechazada por Caja Principal LAN.')
            ) as Error & { status?: number };
            lanErr.status =
              typeof (lanRes as { status?: unknown }).status === 'number'
                ? (lanRes as { status: number }).status
                : 400;
            throw lanErr;
          }
          if (lanRes?.success) {
            if (!navigator.onLine || getPosCloudCircuitState().isOpen || !isOnlineRef.current) {
              setIsOnline(false);
            }
            setLanConnected(computeEffectiveDegradedLanConnected());
            pendingLanCountRef.current += 1;
            setPendingLanCount((c) => c + 1);
            if (typeof lanRes.lanVersion === 'number' && lanRes.lanVersion > 0) {
              intentStoreRef.current?.observeLanVersion(lanRes.lanVersion, true);
              lanVersionRef.current = Math.max(lanVersionRef.current, lanRes.lanVersion);
            }
            const orderKeyForCheck =
              typeof payload.orden_id === 'string' ? payload.orden_id : undefined;
            const queueBusy =
              Boolean(mutationQueueRef.current?.hasInFlightMutations()) ||
              (orderKeyForCheck
                ? (mutationQueueRef.current?.getPendingCount(orderKeyForCheck) ?? 0) > 0
                : false);
            if (!queueBusy && shouldReconcileLanStateAfterMutation(inFlightPosMutationsRef.current)) {
              const lanFetchStartedAtMs = Date.now();
              const lanFetchEpoch = intentStoreRef.current?.getCurrentEpoch() ?? 0;
              const freshLan = await lanGetState(activeLanHost, cajaNombre);
              if (freshLan) {
                applyPosPayload(freshLan, lanFetchStartedAtMs, {
                  persistSnapshot: true,
                  scope: 'lan',
                  source: 'MUTATION_RESPONSE',
                  requestEpoch: lanFetchEpoch,
                });
              }
            }
            return { ...lanRes, success: true, lan: true };
          }
          const queued: OfflineOp = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            action,
            payload: fullPayload,
          };
          const updated = [...offlineQueueRef.current, queued];
          offlineQueueRef.current = updated;
          setOfflineQueue(updated);
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(updated));
          return { success: true, offline: true };
        };

        const ensureSupervisorPinOffline = async () => {
          if (
            !requiresSupervisorPinOffline(action, fullPayload, latestOrdenesRef.current, {
              politicaAnulacionComandados: posConfig.politicaAnulacionComandados,
              rolTerminal: isComanderoMode ? 'COMANDERO' : posConfig.rolTerminal,
              permitirAnulacionAuditoriaEnSecundaria:
                posConfig.permitirAnulacionAuditoriaEnSecundaria,
            })
          ) {
            return;
          }
          const existingPin =
            typeof fullPayload.supervisor_pin === 'string'
              ? fullPayload.supervisor_pin.trim()
              : '';
          if (existingPin) {
            const supOk = await verifySupervisorPinOffline(existingPin, operarios);
            if (!supOk.ok) {
              throw new Error('PIN de supervisor inválido en modo offline.');
            }
            fullPayload.supervisor_pin = existingPin;
            return;
          }
          const pin = await requestSupervisorPin(action);
          if (!pin) throw new Error('Operación cancelada: requiere PIN de Supervisor.');
          const supOk = await verifySupervisorPinOffline(pin, operarios);
          if (!supOk.ok) throw new Error('PIN de supervisor inválido en modo offline.');
          fullPayload.supervisor_pin = pin.trim();
        };

        const normalizedAction = normalizePosActionAlias(action);
        const isCloudReachableNow =
          navigator.onLine && isOnline && !getPosCloudCircuitState().isOpen;
        const busStrategy = resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst,
          lanHostReachable: Boolean(effectiveLanHost) && lanHostReachableRef.current,
          isCloudOnline: isCloudReachableNow,
          action: normalizedAction,
        });

        const isCloseAction =
          normalizedAction === 'CIERRE_PARCIAL_TURNO' ||
          normalizedAction === 'CIERRE_TOTAL_CAJA';
        const sendReq = async (bodyObj: Record<string, unknown>) => {
          const res = await posFetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyObj),
            timeoutMs: isCloseAction ? 5000 : 3500,
          });
          const parsed = await parseJsonSafe<Record<string, unknown>>(res);
          if (!parsed.ok) {
            const parseErr = parsed.error as Error & { status?: number; body?: unknown };
            parseErr.status = res.status;
            parseErr.body = parsed.rawText;
            throw parseErr;
          }
          if (!res.ok) {
            if (isRetriableCloudOutageError(null, res.status, parsed.data)) {
              const outageErr = new Error(
                String(parsed.data?.error || `HTTP ${res.status}`)
              ) as Error & { status?: number; body?: unknown };
              outageErr.status = res.status;
              outageErr.body = parsed.data;
              throw outageErr;
            }
          }
          return { status: res.status, data: parsed.data };
        };

        // Bus LAN-First en CAJA_AUXILIAR y COMANDERO_PC: enrutar mutaciones operativas por :4545
        // incluso cuando isCloudOnline === true (con fallback transparente a /api/pos si :4545 falla).
        if (busStrategy === 'LAN_PRIMARY_4545' && !isLanHostedWeb) {
          await ensureSupervisorPinOffline();
          const lanPrimaryRes = await lanPostAction(effectiveLanHost, fullPayload);
          if (lanPrimaryRes && lanPrimaryRes.success === false) {
            const outcome = resolveLanActionErrorOutcome({
              lanRes: lanPrimaryRes as { code?: unknown; status?: unknown; error?: unknown },
              isCloudOnline: navigator.onLine && !getPosCloudCircuitState().isOpen,
            });
            if (outcome === 'FALLBACK_CLOUD') {
              setLanHostReachable(false);
              lanHostReachableRef.current = false;
              // Continúa hacia /api/pos en la nube de forma transparente
            } else {
              const lanErr = new Error(
                String(lanPrimaryRes.error || 'Operación rechazada por Caja Principal LAN.')
              ) as Error & { status?: number };
              lanErr.status =
                typeof (lanPrimaryRes as { status?: unknown }).status === 'number'
                  ? (lanPrimaryRes as { status: number }).status
                  : 400;
              throw lanErr;
            }
          }
          if (lanPrimaryRes?.success) {
            if (typeof lanPrimaryRes.lanVersion === 'number' && lanPrimaryRes.lanVersion > 0) {
              intentStoreRef.current?.observeLanVersion(lanPrimaryRes.lanVersion, true);
              lanVersionRef.current = Math.max(lanVersionRef.current, lanPrimaryRes.lanVersion);
            }
            setLanHostReachable(true);
            lanHostReachableRef.current = true;
            setLanConnected(true);
            const orderKeyForCheck =
              typeof payload.orden_id === 'string' ? payload.orden_id : undefined;
            const queueBusy =
              Boolean(mutationQueueRef.current?.hasInFlightMutations()) ||
              (orderKeyForCheck
                ? (mutationQueueRef.current?.getPendingCount(orderKeyForCheck) ?? 0) > 0
                : false);
            if (!queueBusy && shouldReconcileLanStateAfterMutation(inFlightPosMutationsRef.current)) {
              const lanFetchStartedAtMs = Date.now();
              const lanFetchEpoch = intentStoreRef.current?.getCurrentEpoch() ?? 0;
              const freshLan = await lanGetState(effectiveLanHost, cajaNombre);
              if (freshLan) {
                applyPosPayload(freshLan, lanFetchStartedAtMs, {
                  persistSnapshot: true,
                  scope: 'lan',
                  source: 'MUTATION_RESPONSE',
                  requestEpoch: lanFetchEpoch,
                });
              }
            }
            return { ...lanPrimaryRes, success: true, lan: true };
          }
          if (lanPrimaryRes && lanPrimaryRes.success === false) {
            // Ya cayó en FALLBACK_CLOUD arriba; continuar hacia /api/pos sin marcar LAN como caído otra vez
          } else {
            setLanHostReachable(false);
            lanHostReachableRef.current = false;
            // Fallback transparente a nube si :4545 dejó de responder
          }
        } else if (
          busStrategy === 'LOCAL_OFFLINE_QUEUE' ||
          isLanHostedWeb ||
          (lanConnected &&
            !usesPrimaryLanBusFirst &&
            (!isCloudReachableNow ||
              pendingLanCountRef.current > 0 ||
              offlineQueueRef.current.length > 0))
        ) {
          await ensureSupervisorPinOffline();
          return await runLanFallback();
        }

        try {
          let reqRes = await sendReq(fullPayload);
          cloudFailureStreakRef.current = 0;
          recordPosCloudSuccess();
          if (!reqRes.data.success && reqRes.data.code === 'SUPERVISOR_PIN_REQUIRED') {
            const pin = await requestSupervisorPin(action);
            if (!pin) throw new Error('Operación cancelada: requiere PIN de Supervisor.');
            reqRes = await sendReq({ ...fullPayload, supervisor_pin: pin });
          }
          if (!reqRes.data.success) {
            const bizErr = new Error(
              String(reqRes.data.error || 'Error en operación POS')
            ) as Error & { status?: number; body?: unknown };
            bizErr.status = reqRes.status >= 400 ? reqRes.status : 400;
            bizErr.body = reqRes.data;
            throw bizErr;
          }
          if (typeof reqRes.data.lanVersion === 'number' && reqRes.data.lanVersion > 0) {
            intentStoreRef.current?.observeLanVersion(reqRes.data.lanVersion, true);
            lanVersionRef.current = Math.max(lanVersionRef.current, reqRes.data.lanVersion);
          }
          return reqRes.data;
        } catch (err: unknown) {
          const errWithMeta = err as { status?: number; body?: unknown; message?: string } | null;
          // Conmutación instantánea a LAN ante caída de nube, timeout, 5xx/HTML, circuito OPEN
          // o despliegue Cloud desfasado que aún no reconoce una acción POS ("Acción POS no reconocida").
          const isStaleCloudUnknownAction =
            errWithMeta?.status === 400 &&
            /acci[oó]n pos no reconocida/i.test(String(errWithMeta?.message || ''));
          const isAbortOrNetwork =
            isStaleCloudUnknownAction ||
            err instanceof PosCloudUnavailableError ||
            isRetriableCloudOutageError(err, errWithMeta?.status, errWithMeta?.body);
          if (isAbortOrNetwork) {
            cloudFailureStreakRef.current += 1;
            recordPosCloudFailure(errWithMeta?.message || 'mutation_outage', { kind: 'mutation' });
            setIsOnline(false);
            setLanConnected(true);
            await ensureSupervisorPinOffline();
            return await runLanFallback();
          }
          throw err;
        }
      } finally {
        lastMutationAtRef.current = Date.now();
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
      usesPrimaryLanBusFirst,
      posConfig,
      effectiveLanHost,
      offlineQueue,
      notify,
      requestSupervisorPin,
      applyPosPayload,
      operarios,
    ]
  );

  const runQueuedOrderMutation = useCallback(
    <TResult = Record<string, unknown>>(params: {
      orderKey: string;
      actionName: string;
      tableLocks?: number[];
      coalesceKey?: string;
      execute: (resolvedOrderId: string) => Promise<TResult>;
      onDefinitive4xxRollback?: (err: Error & { status?: number }) => void;
    }): Promise<TResult> => {
      const intentStore = intentStoreRef.current!;
      const mutationQueue = mutationQueueRef.current!;
      const mutHandle = intentStore.beginOrderMutation(params.orderKey);
      inFlightPosMutationsRef.current += 1;
      inFlightOrderIdsRef.current.add(params.orderKey);
      lastOrderMutationAtRef.current = Date.now();
      return mutationQueue.enqueue<TResult>({
        orderKey: params.orderKey,
        actionName: params.actionName,
        tableLocks: params.tableLocks,
        coalesceKey: params.coalesceKey,
        onDefinitive4xxRollback: params.onDefinitive4xxRollback,
        execute: async ({ resolvedOrderId }) => {
          let failed4xx = false;
          try {
            return await params.execute(resolvedOrderId);
          } catch (err) {
            const candidate = err as { status?: unknown; isOffline?: unknown; isNetworkError?: unknown };
            const status = typeof candidate?.status === 'number' ? candidate.status : NaN;
            failed4xx =
              !candidate?.isOffline &&
              !candidate?.isNetworkError &&
              Number.isFinite(status) &&
              status >= 400 &&
              status < 500;
            throw err;
          } finally {
            intentStore.endOrderMutation(params.orderKey, mutHandle.token, {
              settleMs: 6000,
              failed4xx,
            });
            inFlightOrderIdsRef.current.delete(params.orderKey);
            inFlightPosMutationsRef.current = Math.max(0, inFlightPosMutationsRef.current - 1);
          }
        },
      });
    },
    []
  );

  const syncBidirectionalWithCloud = useCallback(
    async (opts?: { forceNow?: boolean }) => {
      const rt = posRuntimeRef.current;
      if (rt.isLanHostedWeb) return;

      if (opts?.forceNow) {
        resetPosCloudCircuit();
        failedLanOpRetriesRef.current.clear();
        if (syncPromiseRef.current) {
          pendingForceSyncRef.current = true;
          return syncPromiseRef.current;
        }
      }

      if (syncPromiseRef.current) {
        return syncPromiseRef.current;
      }

      const runSync = async () => {
        syncBidirectionalInFlightRef.current = true;
        const cur = posRuntimeRef.current;
        try {
          const circuitStateBeforeProbe = getPosCloudCircuitState();
          const shouldProbeHealthBypassingCircuit =
            Boolean(opts?.forceNow) || !isOnlineRef.current || circuitStateBeforeProbe.isOpen;
          if (
            shouldProbeHealthBypassingCircuit &&
            !opts?.forceNow &&
            typeof navigator !== 'undefined' &&
            !navigator.onLine
          ) {
            syncDiagnosticsRef.current.phase = 'WAITING_BACKOFF';
            return;
          }

          // Si todas las ops LAN pendientes están en backoff y estamos online, evitar martillar /api/health
          if (!opts?.forceNow && isOnlineRef.current && pendingLanCountRef.current > 0 && offlineQueueRef.current.length === 0) {
            const peekOps = await lanGetPendingOps(cur.effectiveLanHost);
            const earliestReadyAt = getEarliestOutboxReadyAtMs(peekOps, failedLanOpRetriesRef.current);
            if (earliestReadyAt !== null && earliestReadyAt > Date.now()) {
              syncDiagnosticsRef.current.phase = 'WAITING_BACKOFF';
              return;
            }
          }

          const recentlyHealthy =
            !opts?.forceNow &&
            isOnlineRef.current &&
            syncDiagnosticsRef.current.lastHealthCheck !== null &&
            syncDiagnosticsRef.current.phase !== 'WAITING_BACKOFF' &&
            Date.now() - lastCloudOkAtRef.current < 15_000;
          if (!recentlyHealthy) {
            syncDiagnosticsRef.current.phase = 'PROBING_HEALTH';
            const healthT0 = Date.now();
            try {
              const healthRes = await posFetch('/api/health', {
                cache: 'no-store',
                timeoutMs: shouldProbeHealthBypassingCircuit ? 3500 : 4500,
                bypassCircuit: shouldProbeHealthBypassingCircuit,
              });
              const latencyMs = Date.now() - healthT0;
              const parsedHealth = await parseJsonSafe<{ ok?: boolean }>(healthRes);
              if (!healthRes.ok || !parsedHealth.ok || parsedHealth.data?.ok !== true) {
                const healthErrText = !healthRes.ok
                  ? `HTTP ${healthRes.status}`
                  : !parsedHealth.ok
                    ? parsedHealth.error.message
                    : 'Respuesta /api/health inválida';
                syncDiagnosticsRef.current.lastHealthCheck = {
                  ok: false,
                  status: healthRes.status,
                  latencyMs,
                  checkedAtIso: new Date().toISOString(),
                  error: healthErrText,
                };
                syncDiagnosticsRef.current.lastSyncError = {
                  endpoint: 'GET /api/health',
                  httpStatus: healthRes.status,
                  message: `Health check respondió ${healthErrText}`,
                  timestampIso: new Date().toISOString(),
                };
                syncDiagnosticsRef.current.phase = 'ERROR';
                return;
              }
              cloudFailureStreakRef.current = 0;
              lastCloudOkAtRef.current = Date.now();
              recordPosCloudSuccess();
              syncDiagnosticsRef.current.lastHealthCheck = {
                ok: true,
                status: healthRes.status,
                latencyMs,
                checkedAtIso: new Date().toISOString(),
              };
            } catch (healthErr: unknown) {
              const msg =
                healthErr instanceof Error ? healthErr.message : 'Fallo sonda /api/health';
              syncDiagnosticsRef.current.lastHealthCheck = {
                ok: false,
                status: null,
                latencyMs: Date.now() - healthT0,
                checkedAtIso: new Date().toISOString(),
                error: msg,
              };
              syncDiagnosticsRef.current.lastSyncError = {
                endpoint: 'GET /api/health',
                httpStatus: null,
                message: msg,
                timestampIso: new Date().toISOString(),
              };
              syncDiagnosticsRef.current.phase = 'ERROR';
              return;
            }
          }

          setIsOnline(true);

          const isPrincipal = cur.posConfig.rolTerminal === 'PRINCIPAL';
          if (isPrincipal && cur.effectiveLanHost) {
            void reconcilePendingPeripheralSyncWithCloud(cur.effectiveLanHost).catch(() => {});
          }
          const shouldReadLocalLan =
            isPrincipal || (isTauriDesktop() && cur.effectiveLanHost === '127.0.0.1:4545');
          let lanOps: Array<Record<string, unknown>> = [];
          if (shouldReadLocalLan) {
            const lanRes = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
            if (lanRes.ok) {
              lanOps = lanRes.pendingOps;
              pendingLanCountRef.current = lanOps.length;
              setPendingLanCount(lanOps.length);
            } else {
              syncDiagnosticsRef.current.lastSyncError = {
                endpoint: `GET ${cur.effectiveLanHost}/lan/pending`,
                httpStatus: lanRes.status ?? null,
                message: lanRes.error || 'Error leyendo cola pendiente LAN',
                timestampIso: new Date().toISOString(),
              };
            }
            const qInfo = await lanGetQuarantinedOps(cur.effectiveLanHost);
            setQuarantinedOpsCount(qInfo.count);
            if (
              qInfo.count > 0 &&
              typeof window !== 'undefined' &&
              window.localStorage.getItem('eliana_autoheal_quarantine_v1') !== 'done'
            ) {
              try {
                await lanRetryQuarantinedOps(cur.effectiveLanHost);
                window.localStorage.setItem('eliana_autoheal_quarantine_v1', 'done');
                const lanResAfterHeal = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
                if (lanResAfterHeal.ok) {
                  lanOps = lanResAfterHeal.pendingOps;
                  pendingLanCountRef.current = lanOps.length;
                  setPendingLanCount(lanOps.length);
                }
                const qInfoAfter = await lanGetQuarantinedOps(cur.effectiveLanHost);
                setQuarantinedOpsCount(qInfoAfter.count);
              } catch {
                // Reintentará en el próximo ciclo si el puente LAN no respondió
              }
            }
          } else if (pendingLanCountRef.current !== 0) {
            pendingLanCountRef.current = 0;
            setPendingLanCount(0);
          }

          const currentOfflineQueue = offlineQueueRef.current;
          const nowMs = Date.now();
          let maxAgeHrs = 0;
          for (const op of lanOps) {
            const rawTs = (op.queuedAt as string | number) || (op.client_created_at as string) || '';
            const parsedTs =
              typeof rawTs === 'number' ? rawTs : rawTs ? Date.parse(rawTs) : NaN;
            if (Number.isFinite(parsedTs)) {
              maxAgeHrs = Math.max(maxAgeHrs, (nowMs - parsedTs) / (1000 * 60 * 60));
            }
          }
          for (const op of currentOfflineQueue) {
            const rawTs =
              (op as { queuedAt?: string; createdAt?: string }).queuedAt ||
              (op as { createdAt?: string }).createdAt ||
              (typeof op.payload?.client_created_at === 'string'
                ? op.payload.client_created_at
                : '');
            const parsedTs = rawTs ? Date.parse(rawTs) : NaN;
            if (Number.isFinite(parsedTs)) {
              maxAgeHrs = Math.max(maxAgeHrs, (nowMs - parsedTs) / (1000 * 60 * 60));
            }
          }
          setOldestPendingAgeHours(maxAgeHrs);
          const totalOps = lanOps.length + currentOfflineQueue.length;
          let afterAckOpsLength = lanOps.length;
          let remainingLocalLength = currentOfflineQueue.length;

          if (totalOps > 0) {
            const persistedMap = shouldReadLocalLan ? await lanGetIdMap(cur.effectiveLanHost) : {};
            const tempIdMap: Record<string, string> = { ...persistedMap };
            const newMappings: Record<string, string> = {};
            const ackedIds: string[] = [];
            let processed = 0;

            // Paso 1A: Compactación segura + priorización causal + drenaje FIFO por sub-lotes
            const CATALOG_MUTATION_ACTIONS = new Set([
              'CREAR_CLIENTE_POS',
              'ACTUALIZAR_CLIENTE_POS',
              'ELIMINAR_CLIENTE_POS',
              'CREAR_INSUMO_RAPIDO_POS',
            ]);
            drainedCatalogMutationRef.current = false;
            for (const op of lanOps) {
              const payloadObj =
                op?.payload && typeof op.payload === 'object'
                  ? (op.payload as Record<string, unknown>)
                  : undefined;
              const act = String(op?.action ?? payloadObj?.action ?? '').toUpperCase();
              if (CATALOG_MUTATION_ACTIONS.has(act)) {
                drainedCatalogMutationRef.current = true;
                break;
              }
            }
            if (!drainedCatalogMutationRef.current) {
              for (const op of currentOfflineQueue) {
                const act = String(op?.payload?.action || '').toUpperCase();
                if (CATALOG_MUTATION_ACTIONS.has(act)) {
                  drainedCatalogMutationRef.current = true;
                  break;
                }
              }
            }
            syncDiagnosticsRef.current.phase = 'DRAINING_LAN';
            const { compactedOps, autoAckOpIds } = compactAndPrioritizeOutboxOps(lanOps);
            const lanOpIdSet = new Set(
              lanOps
                .map((op) => (typeof op?.op_id === 'string' ? op.op_id.trim() : ''))
                .filter(Boolean)
            );
            const validAutoAckIds = autoAckOpIds.filter((id) => lanOpIdSet.has(id));
            if (shouldReadLocalLan && validAutoAckIds.length > 0) {
              await lanAckPendingOps(cur.effectiveLanHost, validAutoAckIds);
              for (const aid of validAutoAckIds) {
                ackedIds.push(aid);
                failedLanOpRetriesRef.current.delete(aid);
              }
              processed += validAutoAckIds.length;
            }

            const chunkSize = 6;
            let pendingLanSlice = compactedOps.slice();
            let carriedBlockedEntities = new Set<string>();
            let networkBreak = false;

            while (pendingLanSlice.length > 0 && !networkBreak) {
              const { readyOps, preparedOps, blockedEntities, blockedDetails } =
                prepareDeterministicOutboxChunk(
                  pendingLanSlice,
                  failedLanOpRetriesRef.current,
                  tempIdMap,
                  Date.now(),
                  chunkSize,
                  carriedBlockedEntities,
                  { ignoreBackoff: Boolean(opts?.forceNow) }
                );
              syncBlockedDetailsRef.current = {
                ...syncBlockedDetailsRef.current,
                ...blockedDetails,
              };
              carriedBlockedEntities = new Set(blockedEntities);

              if (preparedOps.length === 0) {
                syncDiagnosticsRef.current.phase = 'WAITING_BACKOFF';
                break;
              }

              setSyncingProgress({ current: Math.min(totalOps, processed), total: totalOps });
              const readyRefSet = new Set(readyOps);

              try {
                const batchRes = await posFetch('/api/pos', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'SYNC_OUTBOX_BATCH',
                    caja_nombre: cur.cajaNombre,
                    cajero_nombre: cur.cajeroNombre,
                    ops: preparedOps,
                  }),
                  timeoutMs: 25000,
                  bypassCircuit: true,
                });
                const batchData = await batchRes.json().catch(() => ({}));
                if (batchRes.ok && batchData?.success) {
                  cloudFailureStreakRef.current = 0;
                  lastCloudOkAtRef.current = Date.now();
                  recordPosCloudSuccess();
                  const batchAcked = Array.isArray(batchData.ackedOpIds)
                    ? (batchData.ackedOpIds as string[])
                    : [];
                  const processedOpIds = new Set<string>();
                  for (const aid of batchAcked) {
                    if (aid) {
                      ackedIds.push(aid);
                      processedOpIds.add(aid);
                      failedLanOpRetriesRef.current.delete(aid);
                    }
                  }
                  const skippedSet = new Set<string>(
                    Array.isArray(batchData.skippedOps)
                      ? (batchData.skippedOps as Array<{ op_id?: string }>)
                          .map((s) => (typeof s?.op_id === 'string' ? s.op_id : ''))
                          .filter(Boolean)
                      : []
                  );
                  for (const sid of Array.from(skippedSet)) {
                    processedOpIds.add(sid);
                  }
                  if (Array.isArray(batchData.failedOps)) {
                    for (const fop of batchData.failedOps as Array<{
                      op_id?: string;
                      status?: number;
                      error?: string;
                      skipped?: boolean;
                    }>) {
                      const opId = typeof fop?.op_id === 'string' ? fop.op_id : '';
                      const status = typeof fop?.status === 'number' ? fop.status : 0;
                      if (opId) processedOpIds.add(opId);
                      if (!opId || fop?.skipped || skippedSet.has(opId)) continue;
                      syncDiagnosticsRef.current.lastSyncError = {
                        endpoint: 'POST /api/pos (SYNC_OUTBOX_BATCH)',
                        httpStatus: status || null,
                        message: fop?.error || `HTTP ${status || 'desconocido'}`,
                        timestampIso: new Date().toISOString(),
                        opId,
                      };
                      const prev = failedLanOpRetriesRef.current.get(opId);
                      const nextTries = (prev?.count ?? 0) + 1;
                      if (status >= 400 && status < 500) {
                        if (nextTries >= 3) {
                          const qRes = await lanQuarantinePendingOp(cur.effectiveLanHost, {
                            op_id: opId,
                            reason: fop?.error || `HTTP ${status}`,
                            http_status: status,
                          });
                          if (qRes.success) {
                            failedLanOpRetriesRef.current.delete(opId);
                            delete syncBlockedDetailsRef.current[opId];
                            if (typeof qRes.quarantinedCount === 'number') {
                              setQuarantinedOpsCount(qRes.quarantinedCount);
                            } else {
                              setQuarantinedOpsCount((c) => c + 1);
                            }
                          }
                        } else {
                          const fourXxScheduleMs = [5000, 15000, 30000];
                          const backoffMs =
                            fourXxScheduleMs[Math.min(nextTries - 1, fourXxScheduleMs.length - 1)];
                          failedLanOpRetriesRef.current.set(opId, {
                            count: nextTries,
                            nextRetryAt: Date.now() + backoffMs,
                          });
                        }
                      } else {
                        const fiveXxScheduleMs = [10000, 30000, 60000, 300000];
                        const backoffMs =
                          fiveXxScheduleMs[Math.min(nextTries - 1, fiveXxScheduleMs.length - 1)];
                        failedLanOpRetriesRef.current.set(opId, {
                          count: nextTries,
                          nextRetryAt: Date.now() + backoffMs,
                        });
                      }
                    }
                  }
                  const batchNewMappings: Record<string, string> = {};
                  if (batchData.idMap && typeof batchData.idMap === 'object') {
                    for (const [k, v] of Object.entries(
                      batchData.idMap as Record<string, string>
                    )) {
                      if (k && v) {
                        tempIdMap[k] = v;
                        newMappings[k] = v;
                        batchNewMappings[k] = v;
                      }
                    }
                  }
                  // Persistencia incremental inmediata por sub-lote (avance irreversible)
                  if (shouldReadLocalLan && Object.keys(batchNewMappings).length > 0) {
                    await lanMergeIdMap(cur.effectiveLanHost, batchNewMappings);
                  }
                  if (Object.keys(batchNewMappings).length > 0) {
                    const intentStore = intentStoreRef.current;
                    if (intentStore) {
                      const knownItemIds = new Set<string>();
                      for (const ord of latestOrdenesRef.current) {
                        for (const it of ord.items || []) {
                          knownItemIds.add(it.id);
                        }
                      }
                      for (const [fromId, toId] of Object.entries(batchNewMappings)) {
                        const kind: 'ORDER' | 'ITEM' =
                          knownItemIds.has(fromId) || fromId.startsWith('off-item-')
                            ? 'ITEM'
                            : 'ORDER';
                        intentStore.registerIdAlias(fromId, toId, kind);
                      }
                      const outboxRec = intentStore.reconcileIncomingOrdersSnapshot(
                        {
                          incomingOrders: latestOrdenesRef.current,
                          incomingMesas: latestMesasRef.current,
                          currentOrders: latestOrdenesRef.current,
                          currentMesas: latestMesasRef.current,
                          requestStartedAtMs: Date.now(),
                          requestEpoch: intentStore.getCurrentEpoch(),
                          source: 'OUTBOX_SYNC',
                        },
                        {
                          activeOrderId: activeOrdenIdSyncRef.current,
                          selectedItemId: selectedItemIdRef.current,
                        }
                      );
                      latestOrdenesRef.current = outboxRec.orders;
                      latestMesasRef.current = outboxRec.mesas;
                      setOrdenes(outboxRec.orders);
                      setMesas(outboxRec.mesas);
                      if (outboxRec.remappedActiveOrderId !== activeOrdenIdSyncRef.current) {
                        activeOrdenIdSyncRef.current = outboxRec.remappedActiveOrderId;
                        setOrdenActivaId(outboxRec.remappedActiveOrderId);
                      }
                      if (outboxRec.remappedSelectedItemId !== selectedItemIdRef.current) {
                        selectedItemIdRef.current = outboxRec.remappedSelectedItemId;
                        setSelectedItemId(outboxRec.remappedSelectedItemId);
                      }
                    } else {
                      setOrdenActivaId((prev) =>
                        prev && batchNewMappings[prev] ? batchNewMappings[prev] : prev
                      );
                    }
                  }
                  if (shouldReadLocalLan && batchAcked.length > 0) {
                    await lanAckPendingOps(cur.effectiveLanHost, batchAcked);
                  }

                  const isPartialBudgetBatch =
                    Boolean(batchData.partialBatch) && Number(batchData.deferredCount || 0) > 0;
                  if (isPartialBudgetBatch) {
                    let removedCount = 0;
                    pendingLanSlice = pendingLanSlice.filter((op) => {
                      if (!readyRefSet.has(op)) return true;
                      const oid = typeof op?.op_id === 'string' ? op.op_id : '';
                      if (oid && processedOpIds.has(oid)) {
                        removedCount += 1;
                        return false;
                      }
                      return true;
                    });
                    if (removedCount === 0) {
                      // Guarda anti-bucle infinito si el servidor no devolvió IDs procesados
                      pendingLanSlice = pendingLanSlice.filter((op) => !readyRefSet.has(op));
                      processed += readyOps.length;
                    } else {
                      processed += removedCount;
                    }
                  } else {
                    pendingLanSlice = pendingLanSlice.filter((op) => !readyRefSet.has(op));
                    processed += readyOps.length;
                  }
                  setSyncingProgress({ current: Math.min(totalOps, processed), total: totalOps });
                  continue;
                }
                syncDiagnosticsRef.current.lastSyncError = {
                  endpoint: 'POST /api/pos (SYNC_OUTBOX_BATCH)',
                  httpStatus: batchRes.status,
                  message: String(batchData?.error || `HTTP ${batchRes.status}`),
                  timestampIso: new Date().toISOString(),
                };
                networkBreak = true;
              } catch (batchErr: unknown) {
                syncDiagnosticsRef.current.lastSyncError = {
                  endpoint: 'POST /api/pos (SYNC_OUTBOX_BATCH)',
                  httpStatus: null,
                  message:
                    batchErr instanceof Error ? batchErr.message : 'Error de red enviando lote',
                  timestampIso: new Date().toISOString(),
                };
                networkBreak = true;
              }
            }

            if (shouldReadLocalLan) {
              const afterAckRes = await lanGetPendingOpsDetailed(cur.effectiveLanHost);
              if (afterAckRes.ok) {
                afterAckOpsLength = afterAckRes.pendingOps.length;
                pendingLanCountRef.current = afterAckOpsLength;
                setPendingLanCount(afterAckOpsLength);
              }
            } else {
              afterAckOpsLength = 0;
            }

            // Paso 1B: Drenar cola residual en localStorage
            syncDiagnosticsRef.current.phase = 'DRAINING_LOCAL';
            const localToDrain = offlineQueueRef.current;
            const remainingLocal: OfflineOp[] = [];
            for (const op of localToDrain) {
              processed += 1;
              setSyncingProgress({ current: Math.min(totalOps, processed), total: totalOps });
              const payload = remapOutboxOperationPayload(op.payload, tempIdMap);
              try {
                const res = await posFetch('/api/pos', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                  timeoutMs: 25000,
                  bypassCircuit: true,
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data?.success) {
                  const errMsg = String(data?.error || `HTTP ${res.status}`);
                  syncDiagnosticsRef.current.lastSyncError = {
                    endpoint: 'POST /api/pos (localQueue)',
                    httpStatus: res.status,
                    message: errMsg,
                    timestampIso: new Date().toISOString(),
                    opId: op.id,
                  };
                  if (!res.ok && isDefinitiveBusinessRule4xxStatus(res.status)) {
                    const prevMeta = failedLanOpRetriesRef.current.get(op.id);
                    const nextLocalQuarantine = appendLocalQuarantinedOps([
                      {
                        op_id: op.id,
                        action: String(payload?.action || 'OPERACION'),
                        payload,
                        reason: errMsg,
                        http_status: res.status,
                        quarantined_at: new Date().toISOString(),
                        retries: (prevMeta?.count ?? 0) + 1,
                      },
                    ]);
                    failedLanOpRetriesRef.current.delete(op.id);
                    delete syncBlockedDetailsRef.current[op.id];
                    let lanQuarantineCount = 0;
                    if (shouldReadLocalLan) {
                      const qRes = await lanGetQuarantinedOps(cur.effectiveLanHost);
                      lanQuarantineCount = qRes.count;
                    }
                    setQuarantinedOpsCount(lanQuarantineCount + nextLocalQuarantine.length);
                  } else {
                    remainingLocal.push(op);
                  }
                }
              } catch (localErr: unknown) {
                syncDiagnosticsRef.current.lastSyncError = {
                  endpoint: 'POST /api/pos (localQueue)',
                  httpStatus: null,
                  message:
                    localErr instanceof Error ? localErr.message : 'Error de red en cola local',
                  timestampIso: new Date().toISOString(),
                  opId: op.id,
                };
                remainingLocal.push(op);
              }
            }
            remainingLocalLength = remainingLocal.length;
            offlineQueueRef.current = remainingLocal;
            setOfflineQueue(remainingLocal);
            localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remainingLocal));
          }

          // Paso 2 (PULL): Desbloquear lanConnected y reconciliar estado sin forzar scope=full tras cada drenaje LAN
          if (afterAckOpsLength === 0 && remainingLocalLength === 0) {
            syncBlockedDetailsRef.current = {};
            setIsOnline(true);
            setLanConnected(false);
            syncDiagnosticsRef.current.phase = 'PULLING_STATE';
            syncDiagnosticsRef.current.lastSuccessAtIso = new Date().toISOString();
            syncDiagnosticsRef.current.lastSyncError = null;
            const needFullPull =
              productosCountRef.current === 0 || drainedCatalogMutationRef.current;
            drainedCatalogMutationRef.current = false;
            if (needFullPull) {
              await fetchPosStateRef.current?.('full', { force: true });
            } else if (cur.usesPrimaryLanBusFirst && lanHostReachableRef.current) {
              const lanFresh = await lanGetState(cur.effectiveLanHost, cur.cajaNombre);
              if (lanFresh) {
                applyPosPayload(lanFresh, Date.now(), {
                  persistSnapshot: true,
                  scope: 'lan',
                  source: 'LAN_GET',
                });
              }
            } else {
              await fetchPosStateRef.current?.('live');
            }
            cloudFailureStreakRef.current = 0;
            setIsOnline(true);
            setLanConnected(false);
            syncDiagnosticsRef.current.phase = 'IDLE';
          }
        } finally {
          setSyncingProgress(null);
          syncBidirectionalInFlightRef.current = false;
          syncPromiseRef.current = null;
          if (
            syncDiagnosticsRef.current.phase !== 'ERROR' &&
            (syncDiagnosticsRef.current.phase !== 'WAITING_BACKOFF' ||
              (!getPosCloudCircuitState().isOpen &&
                pendingLanCountRef.current === 0 &&
                offlineQueueRef.current.length === 0))
          ) {
            syncDiagnosticsRef.current.phase = 'IDLE';
          }
          if (pendingForceSyncRef.current) {
            pendingForceSyncRef.current = false;
            void syncBidirectionalFnRef.current?.({ forceNow: true });
          }
        }
      };

      const p = runSync();
      syncPromiseRef.current = p;
      return p;
    },
    [notify, applyPosPayload]
  );

  syncBidirectionalFnRef.current = syncBidirectionalWithCloud;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPeripheralsUpdated = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          dispositivos?: PosDispositivo[];
          cajasCatalogo?: PosCaja[];
        }>
      )?.detail;
      if (!Array.isArray(detail?.dispositivos)) return;
      const dedup = deduplicatePrintersAndRemapCajas(
        detail.dispositivos,
        Array.isArray(detail.cajasCatalogo) ? detail.cajasCatalogo : []
      );
      setDispositivos(dedup.dispositivos);
    };
    window.addEventListener('eliana-peripherals-updated', onPeripheralsUpdated);
    return () => window.removeEventListener('eliana-peripherals-updated', onPeripheralsUpdated);
  }, []);

  useEffect(() => {
    if (isLanHostedWeb) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
    }
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let onlineRetryTimers: Array<ReturnType<typeof setTimeout>> = [];
    let alive = true;
    const clearOnlineRetryTimers = () => {
      if (onlineRetryTimers.length === 0) return;
      for (const t of onlineRetryTimers) clearTimeout(t);
      onlineRetryTimers = [];
    };
    const clearReconnectTimer = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };
    const readProbeNeeded = () =>
      shouldRunOfflineHealthRecoveryProbe({
        isLanHostedWeb,
        navigatorOffline: typeof navigator !== 'undefined' && !navigator.onLine,
        isOnline: isOnlineRef.current,
        circuitOpen: getPosCloudCircuitState().isOpen,
        lanConnected,
        pendingLanCount: pendingLanCountRef.current,
        offlineQueueLength: offlineQueueRef.current.length,
      });
    const scheduleReconnectCheck = () => {
      clearReconnectTimer();
      if (!alive) return;
      const circuit = getPosCloudCircuitState();
      const delayMs = resolveOfflineRecoveryDelayMs({
        shouldProbe: readProbeNeeded(),
        isOnline: isOnlineRef.current,
        circuitOpen: circuit.isOpen,
        earliestOutboxReadyAtMs: null,
        nowMs: Date.now(),
      });
      if (delayMs === null) {
        clearOnlineRetryTimers();
        return;
      }
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!alive) return;
        if (readProbeNeeded()) {
          void syncBidirectionalWithCloud();
          scheduleReconnectCheck();
        } else {
          clearOnlineRetryTimers();
        }
      }, delayMs);
    };
    const goOnline = () => {
      preparePosCloudCircuitForReconnect();
      clearReconnectTimer();
      clearOnlineRetryTimers();
      for (const retryDelayMs of POS_ONLINE_EVENT_RETRY_DELAYS_MS) {
        const t = setTimeout(() => {
          if (!alive) return;
          if (readProbeNeeded()) {
            void syncBidirectionalWithCloud();
          } else {
            clearOnlineRetryTimers();
          }
        }, retryDelayMs);
        onlineRetryTimers.push(t);
      }
      scheduleReconnectCheck();
    };
    const goOffline = () => {
      setIsOnline(false);
      clearReconnectTimer();
      clearOnlineRetryTimers();
    };
    const onForceCloudSync = () => {
      void syncBidirectionalWithCloud({ forceNow: true });
    };
    const onCircuitChanged = () => {
      if (readProbeNeeded()) {
        scheduleReconnectCheck();
      } else {
        clearReconnectTimer();
        clearOnlineRetryTimers();
      }
    };
    const onCircuitClosed = () => {
      if (
        !isOnlineRef.current ||
        syncDiagnosticsRef.current.phase === 'WAITING_BACKOFF' ||
        pendingLanCountRef.current > 0 ||
        offlineQueueRef.current.length > 0
      ) {
        clearReconnectTimer();
        scheduleReconnectCheck();
        void syncBidirectionalWithCloud();
      } else {
        clearReconnectTimer();
        clearOnlineRetryTimers();
      }
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener(POS_CLOUD_FORCE_SYNC_EVENT, onForceCloudSync);
    window.addEventListener(POS_CLOUD_CIRCUIT_STATE_EVENT, onCircuitChanged);
    window.addEventListener(POS_CLOUD_CIRCUIT_CLOSED_EVENT, onCircuitClosed);
    window.addEventListener(POS_CLOUD_CIRCUIT_READY_EVENT, onCircuitClosed);
    scheduleReconnectCheck();
    const lanDrainTimer =
      posConfig.rolTerminal === 'PRINCIPAL'
        ? setInterval(() => {
            if (!isOnlineRef.current || syncPromiseRef.current) return;
            void lanGetPendingOps(posRuntimeRef.current.effectiveLanHost).then((ops) => {
              if (ops.length > 0) {
                pendingLanCountRef.current = ops.length;
                setPendingLanCount(ops.length);
                void syncBidirectionalWithCloud();
              }
            });
          }, 1500)
        : null;
    return () => {
      alive = false;
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener(POS_CLOUD_FORCE_SYNC_EVENT, onForceCloudSync);
      window.removeEventListener(POS_CLOUD_CIRCUIT_STATE_EVENT, onCircuitChanged);
      window.removeEventListener(POS_CLOUD_CIRCUIT_CLOSED_EVENT, onCircuitClosed);
      window.removeEventListener(POS_CLOUD_CIRCUIT_READY_EVENT, onCircuitClosed);
      clearReconnectTimer();
      clearOnlineRetryTimers();
      if (lanDrainTimer) clearInterval(lanDrainTimer);
    };
  }, [
    isLanHostedWeb,
    posConfig.rolTerminal,
    syncBidirectionalWithCloud,
    isOnline,
    circuitOpen,
    lanConnected,
    pendingLanCount,
    offlineQueue.length,
  ]);

  // Detector local de cambio de IP DHCP en Caja Principal (solo consulta Cloud /api/pos/cajas si cambia la IP o al inicio)
  useEffect(() => {
    if (isLanHostedWeb || posConfig.rolTerminal !== 'PRINCIPAL' || !deviceId) return;
    const checkLocalIpAndSyncIfChanged = () => {
      if (!isOnlineRef.current) return;
      if (syncBidirectionalInFlightRef.current || Boolean(syncPromiseRef.current)) return;
      void getLocalIpAddress().then((curIp) => {
        const effectiveIp = curIp && curIp !== '127.0.0.1' ? curIp : ipLocalRef.current || '';
        if (effectiveIp && effectiveIp !== ipLocalRef.current) {
          setIpLocal(effectiveIp);
        }
        if (lastIpCloudSyncRef.current === null || (effectiveIp && effectiveIp !== lastIpCloudSyncRef.current)) {
          lastIpCloudSyncRef.current = effectiveIp;
          void refreshTerminalCajas(deviceId, effectiveIp);
        }
      });
    };
    checkLocalIpAndSyncIfChanged();
    const ipTimer = setInterval(checkLocalIpAndSyncIfChanged, 60_000);
    return () => clearInterval(ipTimer);
  }, [isLanHostedWeb, posConfig.rolTerminal, deviceId, refreshTerminalCajas]);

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
  const activeWaiterIdentity = useMemo(
    () =>
      activeWaiter?.nombre_cajero
        ? {
            id: activeWaiter.id,
            username: activeWaiter.username,
            nombre: activeWaiter.nombre_cajero,
          }
        : null,
    [activeWaiter?.id, activeWaiter?.username, activeWaiter?.nombre_cajero]
  );

  const ticketVisibilityScope = isComanderoMode
    ? 'OWNED_PLUS_EXPLICIT_PREVIEW'
    : 'ALL_OPEN_ORDERS';

  const ticketVisibility = useMemo(
    () =>
      resolveVisibleOpenTickets({
        openOrders: ordenesAbiertas,
        visibilityScope: ticketVisibilityScope,
        activeWaiter: activeWaiterIdentity,
        currentActiveOrderId: ordenActivaId,
        explicitForeignPreviewOrderId,
      }),
    [
      ordenesAbiertas,
      ticketVisibilityScope,
      activeWaiterIdentity,
      ordenActivaId,
      explicitForeignPreviewOrderId,
    ]
  );

  const cashierFilterStorageKey = useMemo(
    () => buildCashierTicketFilterStorageKey(boundCaja?.id, user?.username || cajeroNombre),
    [boundCaja?.id, user?.username, cajeroNombre]
  );
  const [manualCashierFilter, setManualCashierFilter] =
    useState<CashierTicketVisibilityFilter | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(cashierFilterStorageKey);
      if (!raw) {
        setManualCashierFilter(null);
        return;
      }
      setManualCashierFilter(sanitizeCashierTicketFilter(JSON.parse(raw)));
    } catch {
      setManualCashierFilter(null);
    }
  }, [cashierFilterStorageKey]);

  const handleApplyManualCashierFilter = useCallback(
    (nextFilter: CashierTicketVisibilityFilter) => {
      const sanitized = sanitizeCashierTicketFilter(nextFilter);
      setManualCashierFilter(sanitized);
      try {
        localStorage.setItem(cashierFilterStorageKey, JSON.stringify(sanitized));
      } catch {
        // Ignorar cuota de almacenamiento llena
      }
    },
    [cashierFilterStorageKey]
  );

  const handleRestoreCajaDefaultFilter = useCallback(() => {
    setManualCashierFilter(null);
    try {
      localStorage.removeItem(cashierFilterStorageKey);
    } catch {
      // Ignorar
    }
  }, [cashierFilterStorageKey]);

  const resolvedCashierFilter = useMemo(
    () =>
      resolveEffectiveCashierTicketFilter({
        manualSessionFilter: !isComanderoMode ? manualCashierFilter : null,
        cajaWebPreset: !isComanderoMode ? boundCaja?.ticket_visibility_filter ?? null : null,
      }),
    [isComanderoMode, manualCashierFilter, boundCaja?.ticket_visibility_filter]
  );

  useEffect(() => {
    if (!resolvedCashierFilter.isFilteringActive && showAllFilteredTickets) {
      setShowAllFilteredTickets(false);
    }
  }, [resolvedCashierFilter.isFilteringActive, showAllFilteredTickets]);

  const cashierDisplayResult = useMemo(() => {
    if (isComanderoMode) {
      return {
        visibleOrders: ticketVisibility.visibleStripOrders,
        totalOpenCount: ticketVisibility.visibleStripOrders.length,
        visibleCount: ticketVisibility.visibleStripOrders.length,
        hiddenCount: 0,
      };
    }
    return filterOrdersForCashierDisplay({
      openOrders: ticketVisibility.visibleStripOrders,
      filter: resolvedCashierFilter.effectiveFilter,
      currentCajaId: boundCaja?.id ?? null,
      currentCajaNombre: cajaNombre,
      sessionCreatedOrderIds,
      resolveCanonicalOrderId: (id) =>
        intentStoreRef.current?.resolveCanonicalOrderId(id) ?? id,
      cajasCatalogo,
      operarios,
    });
  }, [
    isComanderoMode,
    ticketVisibility.visibleStripOrders,
    resolvedCashierFilter.effectiveFilter,
    boundCaja?.id,
    cajaNombre,
    sessionCreatedOrderIds,
    cajasCatalogo,
    operarios,
  ]);

  const ordenesAbiertasStrip = useMemo(() => {
    if (
      !isComanderoMode &&
      resolvedCashierFilter.isFilteringActive &&
      showAllFilteredTickets
    ) {
      return ticketVisibility.visibleStripOrders;
    }
    return cashierDisplayResult.visibleOrders;
  }, [
    isComanderoMode,
    resolvedCashierFilter.isFilteringActive,
    showAllFilteredTickets,
    ticketVisibility.visibleStripOrders,
    cashierDisplayResult.visibleOrders,
  ]);

  const unpaidStripOrders = useMemo(
    () =>
      ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER'
        ? ordenesAbiertasStrip.filter(isOrderPendingPayment)
        : ordenesAbiertasStrip,
    [ticketNavMode, ordenesAbiertasStrip]
  );

  const ticketDrawerAlerts = useMemo(
    () =>
      ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER'
        ? summarizeTicketAlertState(unpaidStripOrders)
        : { hasStale: false, hasPending: false, pendingCount: 0 },
    [ticketNavMode, unpaidStripOrders]
  );

  const filteredHiddenOrderIds = useMemo(() => {
    if (isComanderoMode || cashierDisplayResult.hiddenCount === 0) {
      return new Set<string>();
    }
    const visibleIds = new Set(cashierDisplayResult.visibleOrders.map((o) => o.id));
    const hidden = new Set<string>();
    for (const o of ordenesAbiertas) {
      if (!visibleIds.has(o.id)) hidden.add(o.id);
    }
    return hidden;
  }, [isComanderoMode, cashierDisplayResult, ordenesAbiertas]);

  const effectiveActiveOrderId = useMemo(() => {
    if (isComanderoMode) return ticketVisibility.nextActiveOrderId;
    if (showAllFilteredTickets || !resolvedCashierFilter.isFilteringActive) {
      return ticketVisibility.nextActiveOrderId;
    }
    const candidateId = ordenActivaId ?? ticketVisibility.nextActiveOrderId;
    if (candidateId && ordenesAbiertasStrip.some((o) => o.id === candidateId)) {
      return candidateId;
    }
    return ordenesAbiertasStrip[0]?.id ?? null;
  }, [
    isComanderoMode,
    showAllFilteredTickets,
    resolvedCashierFilter.isFilteringActive,
    ordenActivaId,
    ticketVisibility.nextActiveOrderId,
    ordenesAbiertasStrip,
  ]);

  const ordenActiva = useMemo(
    () =>
      effectiveActiveOrderId
        ? ordenesAbiertasStrip.find((o) => o.id === effectiveActiveOrderId) || null
        : null,
    [effectiveActiveOrderId, ordenesAbiertasStrip]
  );

  activeOrdenIdSyncRef.current = ordenActiva?.id || null;

  useEffect(() => {
    if (ticketVisibility.nextExplicitForeignPreviewOrderId !== explicitForeignPreviewOrderId) {
      setExplicitForeignPreviewOrderId(ticketVisibility.nextExplicitForeignPreviewOrderId);
    }
    if (effectiveActiveOrderId !== ordenActivaId) {
      activeOrdenIdSyncRef.current = effectiveActiveOrderId;
      setOrdenActivaId(effectiveActiveOrderId);
    }
  }, [
    effectiveActiveOrderId,
    ticketVisibility.nextExplicitForeignPreviewOrderId,
    ordenActivaId,
    explicitForeignPreviewOrderId,
  ]);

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

  const subcuentasFacturadasActiva = useMemo(() => {
    if (!ordenActiva?.id) return [];
    const activeParentId = ordenActiva.id;
    return ordenes.filter(
      (o) =>
        o.estado === 'FACTURADA' &&
        extractSplitParentOrderId(o.observaciones) === activeParentId
    );
  }, [ordenes, ordenActiva?.id]);

  useEffect(() => {
    if (itemsActivos.length === 0) setSelectedItemId(null);
    else if (!selectedItemId || !itemsActivos.some((i) => i.id === selectedItemId)) {
      setSelectedItemId(itemsActivos[itemsActivos.length - 1].id);
    }
  }, [itemsActivos, selectedItemId]);

  const categoriasProductos = useMemo(() => ['TODAS', 'MENÚ DEL DÍA', 'GRUPOS'], []);
  const [selectedCategoryChip, setSelectedCategoryChip] = useState<string>('TODAS');
  const dynamicCategoryChips = useMemo(
    () => buildDynamicCategoryChips(productos, categorias),
    [productos, categorias]
  );

  const catalogById = useMemo(() => {
    const map = new Map<string, ProductoVenta>();
    for (const p of productos) map.set(p.id, p);
    return map;
  }, [productos]);

  const menuDiaRootProduct = useMemo(
    () => productos.find((p) => isMenuDelDiaGroupProduct(p)) ?? null,
    [productos]
  );

  const groupParentProducts = useMemo(
    () => getGroupParentProducts(productos, captureInput),
    [productos, captureInput]
  );

  const domiciliariosReales = useMemo(
    () =>
      operarios.filter(
        (o) => o.es_domiciliario || (o.cargo_area || '').toLowerCase().includes('domicil')
      ),
    [operarios]
  );

  const productosFiltrados = useMemo(() => {
    const rootTab: PosRootCatalogTab =
      catFiltro === 'MENÚ DEL DÍA'
        ? 'MENU_DEL_DIA'
        : catFiltro === 'GRUPOS'
          ? 'GRUPOS'
          : 'TODAS';
    return filterPosCatalogProducts({
      productos,
      rootTab,
      categoryFilter: rootTab === 'TODAS' ? selectedCategoryChip : 'TODAS',
      searchQuery: captureInput,
      posCategorias: categorias,
    });
  }, [productos, categorias, catFiltro, selectedCategoryChip, captureInput]);


  const productosComunes = useMemo(() => productos.slice(0, 12), [productos]);

  const meserosServicio = useMemo(() => getTableWaiters(operarios), [operarios]);

  const zonasDisponibles = useMemo(() => {
    if (zonasReales.length > 0) {
      return ['Todas', ...zonasReales.map((z) => z.nombre)];
    }
    const fromMesas = Array.from(new Set(mesas.map((m) => m.zona).filter(Boolean)));
    return ['Todas', ...fromMesas];
  }, [zonasReales, mesas]);

  const ordenByIdMap = useMemo(() => {
    const m = new Map<string, PosOrden>();
    for (const o of ordenes) m.set(o.id, o);
    return m;
  }, [ordenes]);

  const mesasFiltradas = useMemo(() => {
    const byZone = zonaFiltro === 'Todas' ? mesas : mesas.filter((m) => m.zona === zonaFiltro);
    if (!isComanderoMode) return byZone;
    return filterComanderoTables(
      byZone,
      comanderoTableFilter,
      activeWaiter?.nombre_cajero,
      (id) => ordenByIdMap.get(id)
    );
  }, [mesas, zonaFiltro, isComanderoMode, comanderoTableFilter, activeWaiter?.nombre_cajero, ordenByIdMap]);

  const ordenesDomicilio = useMemo(
    () =>
      ordenes.filter(
        (o) =>
          o.canal_venta === 'DOMICILIO' &&
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')
      ),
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

  const consolidadoDiaVivo = useMemo<ConsolidadoDiaPos>(() => {
    if (isOnline && !lanConnected) {
      return consolidadoDia;
    }

    const facturadasGlobal = ordenesFacturadasHoy.filter(
      (o) => o.metodo_pago !== 'CONSUMO_INTERNO'
    );

    let totalEfectivo = facturadasGlobal.reduce((acc, o) => acc + Number(o.pago_efectivo || 0), 0);
    let totalDatafono = facturadasGlobal.reduce((acc, o) => acc + Number(o.pago_datafono || 0), 0);
    let totalTransferencia = facturadasGlobal.reduce(
      (acc, o) => acc + Number(o.pago_transferencia || 0),
      0
    );
    let totalCredito = facturadasGlobal.reduce((acc, o) => acc + Number(o.pago_credito || 0), 0);
    let totalPropinas = facturadasGlobal.reduce((acc, o) => acc + Number(o.propina || 0), 0);
    let totalVendido = facturadasGlobal.reduce((acc, o) => acc + Number(o.gran_total || 0), 0);
    let cantidadFacturas = facturadasGlobal.length;

    const sesionesConOrdenesIds = new Set(
      facturadasGlobal
        .map((o) => String((o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id || '').trim())
        .filter(Boolean)
    );

    let totalSalidasSesiones = 0;
    for (const s of sesionesHoy) {
      const sid = String(s.id || '').trim();
      const isClosed = s.estado !== 'ABIERTA';
      if (sid && sesionActiva?.id && sid === sesionActiva.id) {
        totalSalidasSesiones += Number(salidasDiaCaja || s.total_salidas_calc || s.total_salidas || 0);
      } else {
        totalSalidasSesiones += Number(s.total_salidas_calc ?? s.total_salidas ?? 0);
      }

      // Preservar totales de turnos cerrados previos si sus órdenes individuales no están en caché local
      if (isClosed && sid && !sesionesConOrdenesIds.has(sid) && Number(s.total_vendido || 0) > 0) {
        totalEfectivo += Number(s.ventas_efectivo || 0);
        totalDatafono += Number(s.ventas_datafono || 0);
        totalTransferencia += Number(s.ventas_transferencia || 0);
        totalCredito += Number(s.ventas_credito || 0);
        totalPropinas += Number(s.total_propinas || 0);
        totalVendido += Number(s.total_vendido || 0);
      }
    }

    if (sesionesHoy.length === 0) {
      totalSalidasSesiones = Number(salidasDiaCaja || consolidadoDia.totalSalidas || 0);
    }

    const deptoMap = new Map<string, { categoria: string; cantidad: number; total: number }>();
    for (const o of facturadasGlobal) {
      for (const it of o.items || []) {
        if (it.estado_comanda === 'ANULADO') continue;
        const cat = it.categoria || 'General';
        const prev = deptoMap.get(cat) || { categoria: cat, cantidad: 0, total: 0 };
        prev.cantidad += Number(it.cantidad || 0);
        prev.total += Number(it.subtotal || 0);
        deptoMap.set(cat, prev);
      }
    }
    const totDeptos = Array.from(deptoMap.values()).reduce((a, b) => a + b.total, 0);
    const corteDepartamentosDia =
      deptoMap.size > 0
        ? Array.from(deptoMap.values())
            .map((d) => ({
              ...d,
              porcentaje: totDeptos > 0 ? Math.round((d.total / totDeptos) * 1000) / 10 : 0,
            }))
            .sort((a, b) => b.total - a.total)
        : consolidadoDia.corteDepartamentosDia;

    return {
      totalEfectivo,
      totalDatafono,
      totalTransferencia,
      totalCredito,
      totalPropinas,
      totalVendido: Math.max(totalVendido, facturadasGlobal.length === 0 ? consolidadoDia.totalVendido : 0),
      totalSalidas: Math.max(totalSalidasSesiones, salidasDiaCaja),
      cantidadFacturas: Math.max(
        cantidadFacturas,
        facturadasGlobal.length === 0 ? consolidadoDia.cantidadFacturas : 0
      ),
      corteDepartamentosDia,
    };
  }, [
    consolidadoDia,
    isOnline,
    lanConnected,
    ordenesFacturadasHoy,
    sesionesHoy,
    sesionActiva?.id,
    salidasDiaCaja,
  ]);

  const scheduleDebouncedLiveSync = useCallback(() => {
    if (debouncedPosSyncRef.current) clearTimeout(debouncedPosSyncRef.current);
    // En terminales secundarias con LAN :4545 viva o inmediatamente tras mutación Cloud exitosa, evitar GET extra a los 350ms
    if (usesPrimaryLanBusFirst && lanHostReachableRef.current) return;
    if (isOnlineRef.current && Date.now() - lastMutationAtRef.current < 2000 && latestSesionActivaRef.current) {
      return;
    }
    debouncedPosSyncRef.current = setTimeout(() => {
      if (syncBidirectionalInFlightRef.current || Boolean(syncPromiseRef.current)) return;
      if (inFlightPosMutationsRef.current === 0) {
        void fetchPosState('live');
      }
    }, 350);
  }, [usesPrimaryLanBusFirst, fetchPosState]);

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

  const isForeignComanderoOrder = ticketVisibility.isActiveOrderForeignReadOnly;

  const handleCloseForeignPreview = useCallback(() => {
    setExplicitForeignPreviewOrderId(null);
    const firstOwnedId = ticketVisibility.ownedOrders[0]?.id ?? null;
    activeOrdenIdSyncRef.current = firstOwnedId;
    setOrdenActivaId(firstOwnedId);
    setSelectedItemId(null);
  }, [ticketVisibility.ownedOrders]);

  const terminalKind = derivePosTerminalKind({
    rolTerminal: isComanderoMode ? 'COMANDERO' : posConfig.rolTerminal,
    isAndroidApk: false,
  });

  const perms = useMemo(
    () =>
      resolveEffectivePosPermissions({
        terminalKind,
        actor: isComanderoMode
          ? activeWaiter
            ? {
                id: activeWaiter.id,
                username: activeWaiter.username,
                name: activeWaiter.nombre_cajero,
                cargoArea: activeWaiter.cargo_area,
                permissions: {
                  acceso_admin_total: Boolean(activeWaiter.acceso_admin_total),
                  acceso_pos_caja: Boolean(activeWaiter.acceso_pos_caja),
                  acceso_comandas: Boolean(activeWaiter.acceso_comandas),
                  es_domiciliario: Boolean(activeWaiter.es_domiciliario),
                },
                isSettingsAdminAuthorized,
              }
            : { isSettingsAdminAuthorized }
          : user
            ? {
                username: user.username,
                name: user.name,
                role: user.role,
                permissions: user.permissions,
                isSettingsAdminAuthorized,
              }
            : { isSettingsAdminAuthorized },
        isForeignReadOnlyTicket: isForeignComanderoOrder,
        politicaAnulacionComandados: posConfig.politicaAnulacionComandados,
        habilitaMesas: posConfig.habilitaMesas,
        habilitaDomicilios: posConfig.habilitaDomicilios,
        habilitaComandasCocina: posConfig.habilitaComandasCocina,
      }),
    [
      terminalKind,
      isComanderoMode,
      activeWaiter,
      user,
      isSettingsAdminAuthorized,
      isForeignComanderoOrder,
      posConfig.politicaAnulacionComandados,
      posConfig.habilitaMesas,
      posConfig.habilitaDomicilios,
      posConfig.habilitaComandasCocina,
    ]
  );

  const canEditProducts = perms.canEditProductsCatalog;

  const openCompoundProductInGroupsRef = useRef<((prod: ProductoVenta) => void) | null>(null);
  const pickGroupGridIndexRef = useRef<((idx: number) => void) | null>(null);
  const switchGroupStepRef = useRef<((stepId: string) => void) | null>(null);
  const backToGroupsRootRef = useRef<(() => void) | null>(null);
  const selectCategoryTabRef = useRef<((cat: string) => void) | null>(null);
  const escapeComposerToTodasRef = useRef<(() => void) | null>(null);

  const openCheckoutCashDrawer = useCallback(async () => {
    const targetDisp = getAccessibleDrawersForTerminal(boundCaja, dispositivos)[0] || null;
    if (targetDisp) {
      await executeOpenTargetDrawer({
        targetDispositivo: targetDisp,
        actorCaja: boundCaja,
        cajasCatalogo,
      });
    } else {
      await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
    }
  }, [boundCaja, dispositivos, cajasCatalogo, resolvePrinterTarget]);

  const {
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
    handleConfirmarCobro,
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
  } = usePosOrderMutations({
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
    cajaId: boundCaja?.id ?? null,
    cajaNombre,
    cajeroNombre,
    sesionCajaId: sesionActiva?.id ?? null,
    onSessionOrderCreated: markSessionCreatedOrderId,
    isComanderoMode,
    isForeignComanderoOrder,
    canMutateActiveTicket: perms.canMutateActiveTicket,
    onSelectForeignPreviewOrder: setExplicitForeignPreviewOrderId,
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
    lastPaymentStorageKey: LAST_PAYMENT_KEY,
    onCreditOrderInvoiced: (entry) => {
      const cleanName = entry.cliente_nombre.trim();
      const monto = Math.max(0, Math.round(Number(entry.monto_credito || 0)));
      if (!cleanName || monto <= 0) return;
      const fechaMov = entry.fecha || getColombiaDateStr();
      const nowIso = new Date().toISOString();
      setCreditosClientes((prev) => {
        const merged = mergeOptimisticCreditCargo(prev, {
          orden_id: entry.orden_id,
          orden_consecutivo: entry.orden_consecutivo,
          cliente_nombre: cleanName,
          cliente_telefono: entry.cliente_telefono,
          monto,
          fecha: fechaMov,
          caja_nombre: entry.caja_nombre,
          cajero_nombre: entry.cajero_nombre,
          created_at: nowIso,
        });
        if (!entry.cliente_id) return merged;
        return merged.map((c) =>
          c.cliente_nombre.trim().toLowerCase() === cleanName.toLowerCase()
            ? {
                ...c,
                cliente_id: entry.cliente_id,
                movimientos: (c.movimientos || []).map((m) =>
                  m.orden_id === entry.orden_id ? { ...m, cliente_id: entry.cliente_id } : m
                ),
              }
            : c
        );
      });
      if (!entry.is_offline_or_lan && isOnline && !lanConnected && !isLanHostedWeb) {
        setTimeout(() => {
          void fetchPosStateRef.current?.('full');
        }, 250);
      }
    },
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
    onSetNavZone: (zone) => navZoneSetterRef.current(zone),
    onOpenPrincipioModal: (target) => principioModalSetterRef.current(target),
    onOpenCompoundGroup: (prod) => openCompoundProductInGroupsRef.current?.(prod),
    onSetReenviarComandaFocusBtn: (btn) => reenviarComandaFocusSetterRef.current(btn),
    onSetFocusedAsignarMesaIdx: (idx) => focusedAsignarMesaIdxSetterRef.current(idx),
  });

  const activeOperatorKey = isComanderoMode
    ? activeWaiter?.id || activeWaiter?.nombre_cajero || null
    : user?.username || cajeroNombre || null;
  const prevOrdenActivaIdRef = useRef<string | null>(ordenActiva?.id ?? null);
  const prevActiveOperatorKeyRef = useRef<string | null>(activeOperatorKey);
  useEffect(() => {
    const prevId = prevOrdenActivaIdRef.current;
    const nextId = ordenActiva?.id ?? null;
    const prevOp = prevActiveOperatorKeyRef.current;
    prevOrdenActivaIdRef.current = nextId;
    prevActiveOperatorKeyRef.current = activeOperatorKey;
    if (prevId === nextId && prevOp === activeOperatorKey) return;
    const isOptimisticResolution =
      Boolean(prevId && nextId) && optimisticOrderIdMapRef.current[prevId!] === nextId;
    const activeItemsForReconcile =
      ordenActiva?.items ??
      (nextId ? latestOrdenesRef.current.find((o) => o.id === nextId)?.items ?? [] : []);
    setComposerState((prev) =>
      reconcileComposerStateWithPendingItems(prev, {
        activeOrderId: nextId,
        prevOrderId: prevId,
        activeWaiterKey: activeOperatorKey,
        prevWaiterKey: prevOp,
        pendingGroupItems: activeItemsForReconcile,
        isOptimisticOrderPromotion: isOptimisticResolution,
      })
    );
  }, [ordenActiva?.id, ordenActiva?.items, activeOperatorKey]);

  useEffect(() => {
    if (inFlightPosMutationsRef.current > 0) return;
    setComposerState((prev) => {
      const activeParent =
        prev.rootTab === 'MENU_DEL_DIA'
          ? menuDiaRootProduct
          : prev.activeGroupProductId
            ? catalogById.get(prev.activeGroupProductId) ?? null
            : null;
      return reconcileComposerStateWithPendingItems(prev, {
        activeOrderId: ordenActiva?.id ?? null,
        pendingGroupItems: itemsActivos,
        parentProduct: activeParent,
      });
    });
  }, [ordenActiva?.id, itemsActivos, menuDiaRootProduct, catalogById]);

  const requestEnviarComanda = useCallback(
    (forceResend = false) => {
      if (!forceResend && ordenActiva) {
        if (pendingKitchenItems.length > 0) {
          setShowConfirmSendComandaModal(true);
          return;
        }
      }
      handleEnviarComanda(forceResend);
    },
    [handleEnviarComanda, ordenActiva, pendingKitchenItems.length]
  );

  const incompletePendingGroupsForComanda = useMemo(
    () =>
      showConfirmSendComandaModal && ordenActiva
        ? findIncompletePendingGroupInstances(itemsActivos, catalogById)
        : [],
    [catalogById, itemsActivos, ordenActiva, showConfirmSendComandaModal]
  );

  const requestAbrirModalCobro = useCallback(() => {
    if (ordenActiva) {
      const incomplete = findIncompletePendingGroupInstances(itemsActivos, catalogById);
      if (incomplete.length > 0) {
        setIncompleteGroupPrompt({
          count: incomplete.length,
          action: 'COBRAR',
          firstInstanceId: incomplete[0].parsed.meta.group_instance_id,
        });
        return;
      }
    }
    abrirModalCobro();
  }, [abrirModalCobro, catalogById, itemsActivos, ordenActiva]);

  const handleReimprimirUltimo = async () => {
    if (!lastPayment.ticketData) {
      return notify('err', 'Aún no hay un ticket reciente en esta caja.');
    }
    const docPagoTitulo = posConfig.facturacionElectronicaDianActiva
      ? 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS'
      : 'COMPROBANTE DE PAGO';
    await safePrintTicket(
      {
        ...lastPayment.ticketData,
        titulo:
          lastPayment.ticketData.titulo === 'VALE DE CONSUMO INTERNO'
            ? lastPayment.ticketData.titulo
            : docPagoTitulo,
        subtitulo: 'COPIA',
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
  }, [showDomicilioModal]);

  const handleDomTelefonoChange = useCallback(
    (rawVal: string) => {
      setDomTelefono(rawVal);
      const digits = rawVal.replace(/\D/g, '');
      if (digits.length < 7) {
        setDomClienteEncontrado(null);
        return;
      }
      // Búsqueda telefónica 100% offline-first en memoria sobre clientesDomicilioCache (solo activos)
      const localMatch = clientesDomicilioCache.find(
        (c) =>
          c.activo !== false &&
          (c.telefono_normalizado || (c.telefono || '').replace(/\D/g, '')) === digits
      );
      if (localMatch) {
        setDomClienteEncontrado(localMatch);
        if (localMatch.nombre) setDomNombre(localMatch.nombre);
        if (localMatch.direccion) setDomDireccion(localMatch.direccion);
      } else {
        setDomClienteEncontrado(null);
      }
    },
    [clientesDomicilioCache]
  );

  const handleCambiarTicketDireccion = useCallback(
    (delta: 1 | -1) => {
      if (ordenesAbiertasStrip.length <= 1) {
        notify('ok', 'Solo hay una cuenta abierta actualmente.');
        return;
      }
      const nextId = cycleVisibleTicketId(ordenesAbiertasStrip, ordenActiva?.id ?? null, delta);
      if (!nextId) return;
      if (
        isComanderoMode &&
        explicitForeignPreviewOrderId &&
        nextId !== explicitForeignPreviewOrderId
      ) {
        setExplicitForeignPreviewOrderId(null);
      }
      activeOrdenIdSyncRef.current = nextId;
      setOrdenActivaId(nextId);
      setSelectedItemId(null);
      setActiveTab('VENTAS');
      navZoneSetterRef.current('SEARCH');
      focusCapture();
    },
    [
      ordenesAbiertasStrip,
      ordenActiva?.id,
      isComanderoMode,
      explicitForeignPreviewOrderId,
      focusCapture,
      notify,
    ]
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

  const handleAppendMenuDiaProduct = useCallback(
    (prod: ProductoVenta, meta: AppendMenuDiaProductMeta) => {
      const itemId = generatePosUuid();
      void handleAgregarProducto(prod, 1, {
        itemId,
        componentes_compuesto: buildMenuDiaComponentes(meta.menuGroupId, meta.menuRole),
        viaMenuDiaPanel: true,
      });
      return itemId;
    },
    [handleAgregarProducto]
  );

  const handleClearMenuDiaCaptureAndFocus = useCallback(() => {
    setCaptureInput('');
    setFocusedProductIndex(0);
  }, []);

  const {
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
  } = useMenuDelDiaFlow({
    productos,
    captureInput,
    opcionesPrincipioMenu: posConfig.opcionesPrincipioMenu,
    opcionesPrincipioDetalleMenu: posConfig.opcionesPrincipioDetalleMenu,
    opcionesSopaMenu: posConfig.opcionesSopaMenu,
    itemsActivos,
    ordenActivaId: ordenActiva?.id,
    areEquivalentOrderIds: (a, b) => intentStoreRef.current?.areEquivalentOrderIds(a, b) ?? a === b,
    activeWaiterKey: activeOperatorKey,
    onAppendMenuProduct: handleAppendMenuDiaProduct,
    onAddSurchargeToMenuProteina: handleApplyMenuDiaSurcharge,
    onAppendNoteToItem: handleAppendMenuDiaNote,
    onClearCaptureAndFocus: handleClearMenuDiaCaptureAndFocus,
    onFocusCapture: focusCapture,
  });

  const groupedItemsActivos = useMemo(
    () => sortAndGroupMenuDelDiaItems(itemsActivos),
    [itemsActivos]
  );

  const activeGroupProduct = useMemo(() => {
    if (catFiltro === 'MENÚ DEL DÍA') return menuDiaRootProduct;
    if (catFiltro === 'GRUPOS' && composerState.activeGroupProductId) {
      const found = productos.find((p) => p.id === composerState.activeGroupProductId) ?? null;
      return found && !isMenuDelDiaGroupProduct(found) ? found : null;
    }
    return null;
  }, [catFiltro, menuDiaRootProduct, composerState.activeGroupProductId, productos]);

  const activeDynamicGroups = useMemo(
    () => (activeGroupProduct ? getSortedGroups(activeGroupProduct) : []),
    [activeGroupProduct]
  );

  const activeDynamicGroup = useMemo(() => {
    if (activeDynamicGroups.length === 0) return null;
    if (composerState.activeCategoryId) {
      const found = activeDynamicGroups.find((g) => g.id === composerState.activeCategoryId);
      if (found) return found;
    }
    return activeDynamicGroups[0];
  }, [activeDynamicGroups, composerState.activeCategoryId]);

  const activeDynamicOptions = useMemo(() => {
    if (!activeDynamicGroup) return [];
    const q = captureInput.trim().toLowerCase();
    const normQ = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return [...(activeDynamicGroup.opciones || [])]
      .filter((op) => op.disponible !== false)
      .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
      .filter((op) => {
        if (!normQ) return true;
        const nom = String(op.nombre || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        const cod = String(op.codigo_rapido || '').toLowerCase();
        const refProd = op.producto_ref_id ? catalogById.get(op.producto_ref_id) : undefined;
        const refCod = String(refProd?.codigo || '').toLowerCase();
        return nom.includes(normQ) || cod.includes(normQ) || refCod.includes(normQ);
      });
  }, [activeDynamicGroup, captureInput, catalogById]);

  const activeGroupItemMatch = useMemo(() => {
    if (!composerState.activeGroupInstanceId) return null;
    for (const it of itemsActivos) {
      const parsed = deserializeGroupInstanceFromItem(it);
      if (parsed && parsed.meta.group_instance_id === composerState.activeGroupInstanceId) {
        return { item: it, parsed };
      }
    }
    return null;
  }, [itemsActivos, composerState.activeGroupInstanceId]);

  const activeGroupSelectionsMap = useMemo(() => {
    const map: Record<string, GroupSelectionEntry> = {};
    if (activeGroupItemMatch) {
      for (const s of activeGroupItemMatch.parsed.selections) {
        map[s.grupo_id] = s;
      }
    }
    return map;
  }, [activeGroupItemMatch]);

  const activeGroupAccumulatedPrice = useMemo(() => {
    if (!activeGroupProduct) return 0;
    if (activeGroupItemMatch) {
      return computeGroupInstancePricing(
        activeGroupProduct,
        activeGroupItemMatch.parsed.selections,
        catalogById
      ).precioUnitario;
    }
    return Number(activeGroupProduct.precio_total || 0);
  }, [activeGroupProduct, activeGroupItemMatch, catalogById]);

  const activeGroupInstanceLabel = useMemo(() => {
    if (!activeGroupItemMatch) return null;
    const instId = activeGroupItemMatch.parsed.meta.group_instance_id;
    const qIdx = composerState.queueInstanceIds.indexOf(instId);
    if (qIdx >= 0) {
      return `${activeGroupItemMatch.parsed.meta.parent_nombre} #${qIdx + 1} (${composerState.queueInstanceIds.length} pend.)`;
    }
    return activeGroupItemMatch.parsed.meta.status === 'COMPLETO'
      ? `${activeGroupItemMatch.parsed.meta.parent_nombre} (Completo)`
      : activeGroupItemMatch.parsed.meta.parent_nombre;
  }, [activeGroupItemMatch, composerState.queueInstanceIds]);

  const canFinalizeActiveGroup = useMemo(() => {
    if (!activeGroupProduct || !activeGroupItemMatch) return false;
    if (activeGroupItemMatch.parsed.meta.status === 'COMPLETO') return false;
    const principal = getPrincipalGroup(activeGroupProduct);
    if (!principal) return false;
    return activeGroupItemMatch.parsed.selections.some((s) => s.grupo_id === principal.id);
  }, [activeGroupProduct, activeGroupItemMatch]);

  const isRootTabLocked = useMemo(
    () =>
      isGroupComposerFocusLocked({
        rootTab:
          catFiltro === 'MENÚ DEL DÍA'
            ? 'MENU_DEL_DIA'
            : catFiltro === 'GRUPOS'
              ? 'GRUPOS'
              : 'TODAS',
        activeGroupProductId: composerState.activeGroupProductId,
        activeGroupInstanceId: composerState.activeGroupInstanceId,
        queueInstanceIds: composerState.queueInstanceIds,
      }),
    [
      catFiltro,
      composerState.activeGroupProductId,
      composerState.activeGroupInstanceId,
      composerState.queueInstanceIds,
    ]
  );

  const isDynamicGroupStepMode = Boolean(
    activeGroupProduct &&
      activeDynamicGroups.length > 0 &&
      (catFiltro === 'MENÚ DEL DÍA' || (catFiltro === 'GRUPOS' && composerState.activeGroupProductId))
  );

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

  const {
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
  } = usePosKeyboardNavigation({
    sesionActiva,
    isComanderoMode,
    perms,
    activeWaiter,
    posConfig,
    activeTab,
    setActiveTab,
    ordenActiva,
    itemsActivos,
    selectedItemId,
    setSelectedItemId,
    captureInput,
    setCaptureInput,
    setSmartSearchIdx,
    smartSuggestionsLength: smartSuggestions.length,
    touchMode,
    categoriasProductos,
    catFiltro,
    setCatFiltro,
    productosFiltrados,
    menuDiaStep,
    setMenuDiaStep,
    menuDiaFlatItems,
    isGroupComposerStepMode: isDynamicGroupStepMode,
    groupStepIds: activeDynamicGroups.map((g) => g.id),
    activeGroupStepId: activeDynamicGroup?.id ?? null,
    onGroupStepChange: (stepId) => switchGroupStepRef.current?.(stepId),
    groupGridLength: isDynamicGroupStepMode
      ? activeDynamicOptions.length
      : catFiltro === 'GRUPOS'
        ? groupParentProducts.length
        : undefined,
    onPickGroupGridIndex: (idx) => pickGroupGridIndexRef.current?.(idx),
    hasOpenGroupProduct: catFiltro === 'GRUPOS' && Boolean(composerState.activeGroupProductId),
    onBackToGroupsRoot: () => backToGroupsRootRef.current?.(),
    isRootTabLocked,
    onSelectCategoryTab: (cat) => selectCategoryTabRef.current?.(cat),
    onEscapeComposerToTodas: () => escapeComposerToTodasRef.current?.(),
    isTicketsDrawerOpen: ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER' && showTicketsDrawer,
    onToggleTicketsDrawer:
      ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER' && activeTab === 'VENTAS'
        ? () => setShowTicketsDrawer((v) => !v)
        : undefined,
    onCloseTicketsDrawer:
      ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER'
        ? () => {
            setShowTicketsDrawer(false);
            focusCapture();
          }
        : undefined,
    zonasDisponibles,
    zonaFiltro,
    setZonaFiltro,
    mesas,
    setMesas,
    mesasFiltradas,
    mesaSearchInputRef,
    mesaQuery,
    onMesaQueryDigit: (digit) => mesaQueryDigitRef.current?.(digit),
    onMesaQueryBackspace: () => mesaQueryBackspaceRef.current?.(),
    onMesaQueryClear: () => mesaQueryClearRef.current?.(),
    ordenesDomicilio,
    setOrdenes,
    setOrdenActivaId,
    operarios,
    meserosServicio,
    showCobroModal,
    cerrarModalCobro,
    showAsignarClienteModal,
    setShowAsignarClienteModal,
    setAsignarNombre,
    setAsignarTel,
    setShowTableActionsMenu,
    showManualDrawerModal,
    setShowManualDrawerModal,
    showVariosModal,
    setShowVariosModal,
    showMayoreoModal,
    setShowMayoreoModal,
    showArtComunModal,
    setShowArtComunModal,
    showDomicilioModal,
    setShowDomicilioModal,
    setDomModoConversion,
    setDomNombre,
    setDomTelefono,
    setDomDireccion,
    showVentasDiaModal,
    setShowVentasDiaModal,
    showCreditosModal,
    setShowCreditosModal,
    showSettingsModal,
    setShowSettingsModal,
    showExitModal,
    setShowExitModal,
    showCancelarTicketModal,
    setShowCancelarTicketModal,
    showAsignarMeseroModal,
    setShowAsignarMeseroModal,
    showAsignarMesaModal,
    setShowAsignarMesaModal,
    setShowMoreToolsMenu,
    showReenviarComandaModal,
    setShowReenviarComandaModal,
    showConfirmSendComandaModal,
    principioModalTarget,
    setPrincipioModalTarget,
    notaItemTarget,
    setNotaItemTarget,
    setNotaItemText,
    cashFlowModal,
    setCashFlowModal,
    showTableTransferModal,
    setShowTableTransferModal,
    setTableTransferInitialTab,
    compoundWizardProd,
    domiciliarioTargetOrden,
    supervisorPrompt,
    cancelCommandedTarget,
    captureInputRef,
    nuevoTicketBtnRef,
    ventaMostradorBtnRef,
    categoryBtnRefs,
    productCardRefs,
    menuDiaCardRefs,
    ticketRowRefs,
    domCardRefs,
    zonaBtnRefs,
    mesaCardRefs,
    asignarMesaBtnRefs,
    activeOrdenIdSyncRef,
    setActiveWaiter,
    setStandbyMode,
    focusCapture,
    resolvePrinterTarget,
    notify,
    abrirModalCobro: requestAbrirModalCobro,
    openAsignarMesaModal,
    handleAsignarMesaSeleccionada,
    handleEnviarComanda: requestEnviarComanda,
    handleNuevaVentaMostrador,
    handleImprimirPrecuenta,
    handleDesasignarAMostrador,
    handleAbrirMesa,
    handleAgregarProducto,
    handlePickPrincipioTag,
    handlePickMenuDiaProduct,
    handleAnularItem,
    handleCambiarCantidadItem,
    handleCambiarTicketDireccion,
    onCloseForeignPreview: handleCloseForeignPreview,
    onToggleCatalog: () => setTouchMode((v) => !v),
    executePosAction,
    fetchPosState,
  });

  navZoneSetterRef.current = setNavZone;
  principioModalSetterRef.current = setPrincipioModalTarget;
  reenviarComandaFocusSetterRef.current = setReenviarComandaFocusBtn;
  focusedAsignarMesaIdxSetterRef.current = setFocusedAsignarMesaIdx;

  // Mantener selección/foco de Despacho de Domicilios válido cuando un ticket se cobra o sale de la lista
  useEffect(() => {
    if (ordenesDomicilio.length === 0) {
      if (domNavMode === 'CARDS') setDomNavMode('NEW_BTN');
      if (focusedDomIdx !== 0) setFocusedDomIdx(0);
    } else if (focusedDomIdx >= ordenesDomicilio.length) {
      setFocusedDomIdx(ordenesDomicilio.length - 1);
    }
  }, [ordenesDomicilio.length, domNavMode, focusedDomIdx, setDomNavMode, setFocusedDomIdx]);

  const resolveAndFocusMesaQuery = useCallback(
    (rawQuery: string) => {
      const digits = rawQuery.replace(/\D/g, '');
      if (!digits) return;

      const idxInFiltered = findMatchingTableIndex(mesasFiltradas, digits);
      if (idxInFiltered >= 0) {
        pendingScrollMesaNumRef.current = null;
        setMesasNavZone('TABLES');
        setFocusedMesaIndex(idxInFiltered);
        window.requestAnimationFrame(() => {
          ensureElementVisibleInScrollContainer(mesaCardRefs.current[idxInFiltered], {
            behavior: 'smooth',
            marginPx: 10,
          });
        });
        return;
      }

      const idxInAll = findMatchingTableIndex(mesas, digits);
      if (idxInAll >= 0) {
        pendingScrollMesaNumRef.current = mesas[idxInAll].numero;
        setZonaFiltro('Todas');
        if (isComanderoMode) {
          setComanderoTableFilter('TODAS');
        }
        setMesasNavZone('TABLES');
      }
    },
    [isComanderoMode, mesas, mesasFiltradas, setFocusedMesaIndex, setMesasNavZone]
  );

  mesaQueryDigitRef.current = (digit: string) => {
    const now = Date.now();
    const nextQ = nextTableDigitBuffer(mesaQuery, digit, now - lastMesaDigitAtRef.current);
    lastMesaDigitAtRef.current = now;
    setMesaQuery(nextQ);
    resolveAndFocusMesaQuery(nextQ);
  };

  mesaQueryBackspaceRef.current = () => {
    const nextQ = mesaQuery.slice(0, -1);
    lastMesaDigitAtRef.current = nextQ ? Date.now() : 0;
    setMesaQuery(nextQ);
    if (nextQ) {
      resolveAndFocusMesaQuery(nextQ);
    }
  };

  mesaQueryClearRef.current = () => {
    setMesaQuery('');
    lastMesaDigitAtRef.current = 0;
    pendingScrollMesaNumRef.current = null;
  };

  useEffect(() => {
    const targetNum = pendingScrollMesaNumRef.current;
    if (targetNum === null) return;
    const idx = mesasFiltradas.findIndex((m) => Number(m.numero) === targetNum);
    if (idx < 0) return;
    pendingScrollMesaNumRef.current = null;
    setMesasNavZone('TABLES');
    setFocusedMesaIndex(idx);
    window.requestAnimationFrame(() => {
      ensureElementVisibleInScrollContainer(mesaCardRefs.current[idx], {
        behavior: 'smooth',
        marginPx: 10,
      });
    });
  }, [mesasFiltradas, setFocusedMesaIndex, setMesasNavZone]);

  useEffect(() => {
    if (activeTab !== 'MESAS' || mesasNavZone !== 'TABLES') return;
    ensureElementVisibleInScrollContainer(mesaCardRefs.current[focusedMesaIndex], {
      behavior: 'smooth',
      marginPx: 10,
    });
  }, [activeTab, mesasNavZone, focusedMesaIndex, mesasFiltradas.length]);

  useEffect(() => {
    if (!captureInput.trim() || touchMode) return;
    ensureElementVisibleInScrollContainer(smartSuggestionRefs.current[smartSearchIdx], {
      behavior: 'smooth',
      marginPx: 8,
    });
  }, [smartSearchIdx, captureInput, touchMode, smartSuggestions.length]);

  useEffect(() => {
    if (!showAsignarMeseroModal) return;
    ensureElementVisibleInScrollContainer(meseroOptionRefs.current[focusedMeseroIdx], {
      behavior: 'smooth',
      marginPx: 8,
    });
  }, [showAsignarMeseroModal, focusedMeseroIdx, meserosServicio.length]);

  const openCompoundProductInGroups = useCallback(
    (prod: ProductoVenta, batchQty?: 1 | 2 | 3 | 4 | 5) => {
      const sorted = getSortedGroups(prod);
      const firstCatId = sorted[0]?.id ?? null;

      if (!batchQty) {
        const existingDraft = itemsActivos.find((it) => {
          if (it.estado_comanda !== 'PENDIENTE') return false;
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
          setCatFiltro('GRUPOS');
          setComposerState((prev) => ({
            ...prev,
            rootTab: 'GRUPOS',
            activeGroupProductId: prod.id,
            activeCategoryId: firstCatId,
            activeGroupInstanceId: parsed?.meta.group_instance_id ?? prev.activeGroupInstanceId,
            manualBacktrackActive: false,
          }));
          setSelectedItemId(existingDraft.id);
          setCaptureInput('');
          setFocusedProductIndex(0);
          setNavZone('PRODUCTS');
          focusCapture();
          return;
        }
      }

      const qtyToCreate: 1 | 2 | 3 | 4 | 5 = batchQty && batchQty >= 1 ? batchQty : 1;
      const res = applyComposerBatchEnqueue({
        state: {
          ...composerState,
          rootTab: 'GRUPOS',
          activeGroupProductId: prod.id,
        },
        parent: prod,
        qty: qtyToCreate,
        catalogById,
        generateInstanceId: generatePosUuid,
      });
      setCatFiltro('GRUPOS');
      setComposerState(res.nextState);
      setCaptureInput('');
      setFocusedProductIndex(0);
      setNavZone('PRODUCTS');
      if (res.mutation.type === 'INSERT_ITEMS') {
        const createdIds = handleInsertarItemsGrupo(res.mutation.items, { consolidateIfComplete: false });
        if (createdIds.length > 0) {
          setSelectedItemId(createdIds[0]);
        }
      }
      focusCapture();
    },
    [
      catalogById,
      composerState,
      focusCapture,
      handleInsertarItemsGrupo,
      itemsActivos,
      setFocusedProductIndex,
      setNavZone,
      setSelectedItemId,
    ]
  );

  openCompoundProductInGroupsRef.current = (prod) => openCompoundProductInGroups(prod);

  const handleSelectGroupOption = useCallback(
    (grupo: PosProductoGrupo, opcion: PosProductoGrupoOpcion) => {
      if (!activeGroupProduct) return;
      const transition = applyComposerOptionPick({
        state: {
          ...composerState,
          rootTab: catFiltro === 'MENÚ DEL DÍA' ? 'MENU_DEL_DIA' : 'GRUPOS',
          activeGroupProductId: activeGroupProduct.id,
        },
        parent: activeGroupProduct,
        grupo,
        opcion,
        items: itemsActivos,
        catalogById,
        generateInstanceId: generatePosUuid,
      });

      if (transition.rejectedReason) {
        notify('err', transition.rejectedReason);
        setComposerState(transition.nextState);
        return;
      }

      setComposerState(transition.nextState);
      setCaptureInput('');
      setFocusedProductIndex(0);

      if (transition.mutation.type === 'INSERT_ITEMS') {
        const isSingleComplete =
          transition.mutation.items.length === 1 &&
          transition.mutation.items[0].componentes_compuesto.some(
            (c) => c.grupo === '__GROUP_META__' && c.status === 'COMPLETO'
          );
        handleInsertarItemsGrupo(transition.mutation.items, {
          consolidateIfComplete: isSingleComplete,
        });
      } else if (transition.mutation.type === 'UPDATE_ITEM') {
        handleActualizarItemGrupoOrden(
          transition.mutation.payload,
          transition.mutation.item_id
        );
      }
      focusCapture();
    },
    [
      activeGroupProduct,
      catalogById,
      catFiltro,
      composerState,
      focusCapture,
      handleActualizarItemGrupoOrden,
      handleInsertarItemsGrupo,
      itemsActivos,
      notify,
      setFocusedProductIndex,
    ]
  );

  const handleCategoryStepChange = useCallback(
    (grupoId: string) => {
      if (!activeGroupProduct) return;
      const res = selectComposerCategoryStep(
        composerState,
        activeGroupProduct,
        grupoId,
        itemsActivos
      );
      if (!res.allowed && res.reason) {
        notify('err', res.reason);
      }
      setComposerState(res.nextState);
      setFocusedProductIndex(0);
      setNavZone('MENU_STEPS');
    },
    [activeGroupProduct, composerState, itemsActivos, notify, setFocusedProductIndex, setNavZone]
  );

  const handleFinalizeActiveGroup = useCallback(() => {
    if (!activeGroupProduct || !activeGroupItemMatch) return;
    const { item, parsed } = activeGroupItemMatch;
    const promotedMeta = { ...parsed.meta, status: 'COMPLETO' as const };
    const nextComps = serializeGroupInstanceComponentes(promotedMeta, parsed.selections);
    handlePromoverGruposIncompletos([
      {
        item_id: item.id,
        group_instance_id: parsed.meta.group_instance_id,
        componentes_compuesto: nextComps,
      },
    ]);

    const remainingQueue = composerState.queueInstanceIds.filter(
      (id) => id !== parsed.meta.group_instance_id
    );
    const starter = getPrincipalGroup(activeGroupProduct) ?? activeDynamicGroups[0] ?? null;

    if (remainingQueue.length > 0) {
      setComposerState((prev) => ({
        ...prev,
        activeGroupInstanceId: remainingQueue[0],
        queueInstanceIds: remainingQueue,
        activeCategoryId: activeDynamicGroups[1]?.id ?? starter?.id ?? null,
        manualBacktrackActive: false,
      }));
    } else {
      setComposerState((prev) => ({
        ...prev,
        activeGroupProductId:
          catFiltro === 'GRUPOS' ? null : prev.activeGroupProductId,
        activeGroupInstanceId: null,
        queueInstanceIds: [],
        activeCategoryId:
          catFiltro === 'GRUPOS' ? null : starter?.id ?? null,
        manualBacktrackActive: false,
      }));
    }
    focusCapture();
  }, [
    activeDynamicGroups,
    activeGroupItemMatch,
    activeGroupProduct,
    composerState.queueInstanceIds,
    focusCapture,
    handlePromoverGruposIncompletos,
  ]);

  const handleResetGroupComposer = useCallback(() => {
    const starter = activeGroupProduct
      ? getPrincipalGroup(activeGroupProduct) ?? activeDynamicGroups[0] ?? null
      : null;
    setComposerState((prev) => ({
      ...prev,
      activeGroupInstanceId: null,
      activeCategoryId: starter?.id ?? null,
      manualBacktrackActive: false,
    }));
    setCaptureInput('');
    setFocusedProductIndex(0);
    focusCapture();
  }, [activeDynamicGroups, activeGroupProduct, focusCapture, setFocusedProductIndex]);

  switchGroupStepRef.current = handleCategoryStepChange;
  backToGroupsRootRef.current = () => {
    const esc = applyComposerEscape(composerState, itemsActivos);
    const removedInstanceIds = new Set<string>();
    for (const itemId of esc.emptyDraftItemIdsToRemove) {
      const item = itemsActivos.find((i) => i.id === itemId);
      if (item) {
        const parsed = deserializeGroupInstanceFromItem(item);
        if (parsed?.meta.group_instance_id) {
          removedInstanceIds.add(parsed.meta.group_instance_id);
        }
        void handleAnularItem(item);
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
    setFocusedProductIndex(0);
  };
  selectCategoryTabRef.current = (c: string) => {
    if (isRootTabLocked && c !== catFiltro) return;
    setCatFiltro(c);
    setFocusedProductIndex(0);
    setNavZone('CATEGORIES');
    const targetTab: PosRootCatalogTab =
      c === 'MENÚ DEL DÍA' ? 'MENU_DEL_DIA' : c === 'GRUPOS' ? 'GRUPOS' : 'TODAS';
    setComposerState((prev) => switchComposerRootTab(prev, targetTab, menuDiaRootProduct));
  };
  escapeComposerToTodasRef.current = () => {
    const esc = applyComposerEscape(composerState, itemsActivos);
    setComposerState(esc.nextState);
    setCatFiltro('TODAS');
    setCaptureInput('');
    setFocusedProductIndex(0);
    for (const itemId of esc.emptyDraftItemIdsToRemove) {
      const item = itemsActivos.find((i) => i.id === itemId);
      if (item) void handleAnularItem(item);
    }
  };
  pickGroupGridIndexRef.current = (idx: number) => {
    if (isDynamicGroupStepMode && activeDynamicGroup) {
      const opt = activeDynamicOptions[idx];
      if (opt) handleSelectGroupOption(activeDynamicGroup, opt);
      return;
    }
    if (catFiltro === 'GRUPOS' && !composerState.activeGroupProductId) {
      const p = groupParentProducts[idx];
      if (p) openCompoundProductInGroups(p);
    }
  };

  const handleCaptureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!perms.canMutateActiveTicket) return;
    const raw = captureInput.trim();
    if (!raw) return;

    const parsed = parseSearchShortcut(raw, productos);

    if (parsed.kind === 'OUT_OF_RANGE_QTY') {
      notify('err', 'Usa multiplicador entre x1 y x5');
      return;
    }

    if (parsed.kind === 'EXACT_LITERAL_CODE') {
      const prod = parsed.product;
      if (prod.es_compuesto) {
        if (isMenuDelDiaGroupProduct(prod)) {
          setCatFiltro('MENÚ DEL DÍA');
          setCaptureInput('');
          focusCapture();
          return;
        }
        openCompoundProductInGroups(prod);
        return;
      }
      if (catFiltro === 'MENÚ DEL DÍA' && activeGroupProduct && activeDynamicGroup) {
        const matchedOpt = activeDynamicOptions.find(
          (op) =>
            (op.codigo_rapido || '').toLowerCase() === (prod.codigo || '').toLowerCase() ||
            op.producto_ref_id === prod.id
        );
        if (matchedOpt) {
          handleSelectGroupOption(activeDynamicGroup, matchedOpt);
          return;
        }
      }
      void handleAgregarProducto(prod, 1, { consolidate: true });
      return;
    }

    if (parsed.kind === 'MULTIPLIED_CODE') {
      const codeLower = parsed.code.toLowerCase();
      const qty = parsed.qty;

      if (isDynamicGroupStepMode && activeGroupProduct && activeDynamicGroup) {
        const matchedOpt = (activeDynamicGroup.opciones || []).find((op) => {
          if (op.disponible === false) return false;
          if ((op.codigo_rapido || '').trim().toLowerCase() === codeLower) return true;
          const refP = op.producto_ref_id ? catalogById.get(op.producto_ref_id) : undefined;
          return (refP?.codigo || '').trim().toLowerCase() === codeLower;
        });

        if (matchedOpt) {
          if (activeDynamicGroups.length === 1) {
            const res = applyComposerBatchEnqueue({
              state: composerState,
              parent: activeGroupProduct,
              qty: 1,
              catalogById,
              initialSelection: { grupo: activeDynamicGroup, opcion: matchedOpt },
              generateInstanceId: generatePosUuid,
            });
            if (res.mutation.type === 'INSERT_ITEMS' && res.mutation.items.length > 0) {
              const singleItem = { ...res.mutation.items[0], cantidad: qty };
              setComposerState(res.nextState);
              setCaptureInput('');
              handleInsertarItemsGrupo([singleItem], { consolidateIfComplete: true });
              focusCapture();
              return;
            }
          } else if (!composerState.activeGroupInstanceId) {
            const res = applyComposerBatchEnqueue({
              state: composerState,
              parent: activeGroupProduct,
              qty,
              catalogById,
              initialSelection: { grupo: activeDynamicGroup, opcion: matchedOpt },
              generateInstanceId: generatePosUuid,
            });
            setComposerState(res.nextState);
            setCaptureInput('');
            if (res.mutation.type === 'INSERT_ITEMS') {
              handleInsertarItemsGrupo(res.mutation.items, { consolidateIfComplete: false });
            }
            focusCapture();
            return;
          }
        }
      }

      const matchedProd = productos.find(
        (p) => (p.codigo || '').trim().toLowerCase() === codeLower
      );
      if (matchedProd) {
        if (matchedProd.es_compuesto) {
          if (matchedProd.es_grupo_menu_dia) {
            setCatFiltro('MENÚ DEL DÍA');
            setCaptureInput('');
            focusCapture();
            return;
          }
          openCompoundProductInGroups(matchedProd, qty);
          return;
        }
        void handleAgregarProducto(matchedProd, qty, { consolidate: true });
        return;
      }

      notify('err', `No se encontró producto con código "${parsed.code}".`);
      return;
    }

    if (!touchMode) {
      const picked = smartSuggestions[smartSearchIdx] || smartSuggestions[0];
      if (picked) {
        if (picked.es_compuesto) {
          openCompoundProductInGroups(picked);
        } else {
          void handleAgregarProducto(picked, 1, { consolidate: true });
        }
        setCaptureInput('');
        setSmartSearchIdx(0);
      } else {
        notify('err', `No se encontró producto con "${captureInput}".`);
      }
      return;
    }

    if (isDynamicGroupStepMode && activeDynamicGroup) {
      const firstOpt = activeDynamicOptions[0];
      if (firstOpt) {
        handleSelectGroupOption(activeDynamicGroup, firstOpt);
      } else {
        notify('err', `No se encontró opción con "${captureInput}".`);
      }
      return;
    }

    if (catFiltro === 'GRUPOS' && !composerState.activeGroupProductId) {
      const firstGroup = groupParentProducts[0];
      if (firstGroup) {
        openCompoundProductInGroups(firstGroup);
      } else {
        notify('err', `No se encontró grupo con "${captureInput}".`);
      }
      return;
    }

    const firstMatch = productosFiltrados[0];
    if (firstMatch) {
      if (firstMatch.es_compuesto) {
        openCompoundProductInGroups(firstMatch);
      } else {
        void handleAgregarProducto(firstMatch, 1, { consolidate: true });
      }
    } else {
      notify('err', `No se encontró producto con "${captureInput}".`);
    }
  };

  // Helper WP-F4-05: abre el formulario corto integrado en CLIENTES con contexto de retorno
  const openCreateClientInModule = useCallback(
    (options?: {
      initialQuery?: string;
      returnTo?: 'VENTAS' | 'CARTERA' | 'TICKET';
      checkoutDraft?: {
        ordenId: string;
        consecutivo?: string | null;
        metodoPago?: string;
        mixtoEfectivo?: number;
        mixtoDatafono?: number;
        mixtoTransferencia?: number;
        mixtoCredito?: number;
        descuentoValor?: number;
        propinaValor?: number;
      } | null;
    }) => {
      if (options?.checkoutDraft) {
        setPendingCheckoutReturnDraft(options.checkoutDraft);
      } else if (options?.returnTo !== 'VENTAS') {
        setPendingCheckoutReturnDraft(null);
      }
      setClientsModuleContext(
        options?.returnTo
          ? {
              returnTo: options.returnTo,
              initialQuery: options.initialQuery,
              ordenConsecutivo: options.checkoutDraft?.consecutivo || ordenActiva?.consecutivo || null,
            }
          : null
      );
      setShowCobroModal(false);
      setShowAsignarClienteModal(false);
      setActiveTab('CLIENTES');
    },
    [ordenActiva?.consecutivo]
  );

  const handleUseClienteInTicket = useCallback(
    (cliente: PosCliente) => {
      setPreselectedCreditClient(cliente);
      if (clientsModuleContext?.returnTo === 'VENTAS' && pendingCheckoutReturnDraft) {
        setActiveTab('VENTAS');
        setClientsModuleContext(null);
        setShowCobroModal(true);
        return;
      }
      if (clientsModuleContext?.returnTo === 'CARTERA') {
        setActiveTab('CARTERA');
        setClientsModuleContext(null);
        return;
      }
      if (ordenActiva) {
        void handleAsignarClienteValores(cliente.nombre, cliente.telefono || '');
        setClientsModuleContext(null);
        setPendingCheckoutReturnDraft(null);
        setActiveTab('VENTAS');
        focusCapture();
        return;
      }
      setClientsModuleContext(null);
      setActiveTab('VENTAS');
    },
    [
      clientsModuleContext,
      focusCapture,
      handleAsignarClienteValores,
      ordenActiva,
      pendingCheckoutReturnDraft,
    ]
  );

  const handleCreateClientePos = useCallback(
    async (payload: { nombre: string; telefono: string; direccion: string; notas: string }): Promise<PosCliente> => {
      const clientId = generatePosUuid();
      const telNorm = normalizePhoneDigits(payload.telefono);
      const optimistic: PosCliente = {
        id: clientId,
        nombre: payload.nombre,
        telefono: payload.telefono,
        telefono_normalizado: telNorm,
        direccion: payload.direccion || '',
        notas: payload.notas || '',
        activo: true,
        updated_at: new Date().toISOString(),
      };
      const prevSnapshot = clientesDomicilioCache;
      setClientesDomicilioCache((prev) => [optimistic, ...prev.filter((c) => c.id !== clientId)]);
      try {
        const res = await executePosAction('CREAR_CLIENTE_POS', {
          id: clientId,
          nombre: payload.nombre,
          telefono: payload.telefono,
          direccion: payload.direccion,
          notas: payload.notas,
        });
        const serverCliente = (res?.cliente as PosCliente | undefined) || optimistic;
        const nextClientes = [
          serverCliente,
          ...clientesDomicilioCache.filter((c) => c.id !== clientId && c.id !== serverCliente.id),
        ];
        setClientesDomicilioCache(nextClientes);
        if (isOnline && !res?.lan && !res?.offline) {
          pushHotCatalogMirrorToLan({ clientes: nextClientes });
        }
        notify('ok', `Cliente creado: ${serverCliente.nombre}`);
        if (clientsModuleContext) {
          handleUseClienteInTicket(serverCliente);
        }
        return serverCliente;
      } catch (err: unknown) {
        setClientesDomicilioCache(prevSnapshot);
        throw err;
      }
    },
    [clientesDomicilioCache, clientsModuleContext, executePosAction, handleUseClienteInTicket, isOnline, pushHotCatalogMirrorToLan, notify]
  );

  const handleUpdateClientePos = useCallback(
    async (payload: {
      id: string;
      nombre: string;
      telefono: string;
      direccion: string;
      notas: string;
    }): Promise<PosCliente> => {
      const telNorm = normalizePhoneDigits(payload.telefono);
      const prevSnapshot = clientesDomicilioCache;
      const existing = prevSnapshot.find((c) => c.id === payload.id);
      const optimistic: PosCliente = {
        ...(existing || { id: payload.id }),
        id: payload.id,
        nombre: payload.nombre,
        telefono: payload.telefono,
        telefono_normalizado: telNorm,
        direccion: payload.direccion || '',
        notas: payload.notas || '',
        activo: existing?.activo !== false,
        updated_at: new Date().toISOString(),
      };
      setClientesDomicilioCache((prev) => prev.map((c) => (c.id === payload.id ? optimistic : c)));
      try {
        const res = await executePosAction('ACTUALIZAR_CLIENTE_POS', {
          id: payload.id,
          nombre: payload.nombre,
          telefono: payload.telefono,
          direccion: payload.direccion,
          notas: payload.notas,
        });
        const serverCliente = (res?.cliente as PosCliente | undefined) || optimistic;
        const nextClientes = clientesDomicilioCache.map((c) =>
          c.id === payload.id ? serverCliente : c
        );
        setClientesDomicilioCache(nextClientes);
        if (isOnline && !res?.lan && !res?.offline) {
          pushHotCatalogMirrorToLan({ clientes: nextClientes });
        }
        notify('ok', `Cliente actualizado: ${serverCliente.nombre}`);
        return serverCliente;
      } catch (err: unknown) {
        setClientesDomicilioCache(prevSnapshot);
        throw err;
      }
    },
    [clientesDomicilioCache, executePosAction, isOnline, pushHotCatalogMirrorToLan, notify]
  );

  const handleDeleteClientePos = useCallback(
    async (cliente: PosCliente): Promise<void> => {
      const prevSnapshot = clientesDomicilioCache;
      setClientesDomicilioCache((prev) =>
        prev.map((c) => (c.id === cliente.id ? { ...c, activo: false } : c))
      );
      try {
        const res = await executePosAction('ELIMINAR_CLIENTE_POS', { id: cliente.id });
        const nextClientes =
          res?.deleted === true
            ? clientesDomicilioCache.filter((c) => c.id !== cliente.id)
            : clientesDomicilioCache.map((c) =>
                c.id === cliente.id ? { ...c, activo: false } : c
              );
        setClientesDomicilioCache(nextClientes);
        if (isOnline && !res?.lan && !res?.offline) {
          pushHotCatalogMirrorToLan({ clientes: nextClientes });
        }
        notify('ok', `Cliente "${cliente.nombre}" desactivado / eliminado.`);
      } catch (err: unknown) {
        setClientesDomicilioCache(prevSnapshot);
        throw err;
      }
    },
    [clientesDomicilioCache, executePosAction, isOnline, pushHotCatalogMirrorToLan, notify]
  );

  // Evitar warning de variables reservadas para WP-F4-06 (preselectedCreditClient / openCreateClientInModule)
  void preselectedCreditClient;

  const navModules = useMemo(() => {
    const mods: Array<{ key: PosTab; fKey?: string; label: string; icon: typeof ScanBarcode }> = [
      { key: 'VENTAS', fKey: 'F1', label: perms.isComandero ? 'Pedidos' : 'Ventas', icon: ScanBarcode },
    ];
    if (posConfig.habilitaMesas) {
      mods.push({
        key: 'MESAS',
        fKey: 'F2',
        label: `Mesas (${mesas.filter((m) => m.estado !== 'LIBRE').length})`,
        icon: Utensils,
      });
    }
    if (perms.canManageCounterAndDelivery) {
      mods.push({
        key: 'DOMICILIOS',
        fKey: 'Shift+F2',
        label: `Domicilios (${ordenesDomicilio.filter((d) => d.estado !== 'FACTURADA').length})`,
        icon: Bike,
      });
    }
    if (perms.canManageCrmOrdersF9) {
      const crmPend = pedidosCrm.filter((p) => p.estado_operativo === 'PENDIENTE_CAJA').length;
      const crmTotal = pedidosCrm.filter((p) => p.estado_operativo !== 'COBRADO' && p.estado_operativo !== 'ANULADO').length;
      mods.push({
        key: 'CRM_PEDIDOS',
        fKey: 'F9',
        label: crmPend > 0 ? `Pedidos CRM (${crmPend} nuevo)` : `Pedidos CRM (${crmTotal})`,
        icon: Bell,
      });
    }
    if (perms.canManageSalesAndReturnsF5) {
      mods.push({ key: 'VENTAS_DIA', fKey: 'F5', label: 'Ventas / Dev.', icon: Receipt });
    }
    if (perms.canManageCreditsPortfolio) {
      mods.push({ key: 'CARTERA', fKey: 'SHIFT+F5', label: 'Cartera', icon: UserCheck });
    }
    if (perms.canManageClientsModule) {
      mods.push({ key: 'CLIENTES', fKey: 'Shift+F9', label: 'Clientes', icon: Users });
    }
    if (perms.canPerformCashCutShiftF4) {
      mods.push({ key: 'CORTE', fKey: 'Shift+F4', label: 'Corte de Caja', icon: Lock });
    }
    return mods;
  }, [perms, posConfig.habilitaMesas, mesas, ordenesDomicilio, pedidosCrm]);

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
    if (perms.canViewProductsModuleF3) {
      mods.push({ key: 'PRODUCTOS', fKey: 'F3', label: 'Productos', icon: Package });
    }
    if (perms.canViewInventoryModuleF4) {
      mods.push({ key: 'INVENTARIO', fKey: 'F4', label: 'Inventario', icon: Boxes });
    }
    return mods;
  }, [perms, posConfig.habilitaComandasCocina]);

  // Leer parámetros ?tab=CORTE&forceClose=1 cuando se intercepta el cierre del aplicativo
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'CORTE' && !isComanderoMode) {
      setActiveTab('CORTE');
    }
  }, [isComanderoMode]);

  // Temporizador en vivo del turno abierto (HH:MM:SS)
  // Cronómetro de turno aislado en <PosLiveDuration /> (0 re-renders en PosAppShell)

  const handleConfirmExitApp = useCallback(() => {
    setShowExitModal(false);
    setShowMoreToolsMenu(false);
    clearDesktopAuthSession();
    if (isStandaloneDesktop || isTauriDesktop()) {
      void closeDesktopApp();
      return;
    }
    if (typeof window !== 'undefined') {
      void fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
        window.location.href = '/';
      });
    }
  }, [isStandaloneDesktop]);

  // En Desktop Tauri standalone, sincronizar turno abierto y abrir el modal simple ante la X nativa.
  useEffect(() => {
    if (!isStandaloneDesktop || !isTauriDesktop() || typeof window === 'undefined') return;
    const isOpen = !isComanderoMode && sesionActiva?.estado === 'ABIERTA';
    const w = window as unknown as {
      __TAURI__?: {
        core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
        event?: { listen?: (event: string, cb: () => void) => Promise<() => void> };
      };
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
    };
    const invokeFn = w.__TAURI__?.core?.invoke || w.__TAURI_INTERNALS__?.invoke;
    if (invokeFn) {
      void invokeFn('set_open_shift_state', { isOpen }).catch(() => {});
    }
  }, [isStandaloneDesktop, isComanderoMode, sesionActiva?.estado]);

  useEffect(() => {
    if (!isStandaloneDesktop || !isTauriDesktop() || typeof window === 'undefined') return;
    let unlistenFn: (() => void) | null = null;
    const w = window as unknown as {
      __TAURI__?: {
        event?: { listen?: (event: string, cb: () => void) => Promise<() => void> };
      };
    };
    if (w.__TAURI__?.event?.listen) {
      w.__TAURI__.event
        .listen('eliana-close-requested', () => {
          setShowExitModal(true);
        })
        .then((unlisten) => {
          unlistenFn = unlisten;
        })
        .catch(() => {});
    }
    return () => {
      if (unlistenFn) unlistenFn();
    };
  }, [isStandaloneDesktop]);

  const handleCloseUserSessionOnly = useCallback(() => {
    setShowExitModal(false);
    setShowMoreToolsMenu(false);
    if (isComanderoMode) {
      setActiveWaiter(null);
      setStandbyMode(false);
      activeOrdenIdSyncRef.current = null;
      setOrdenActivaId(null);
      setExplicitForeignPreviewOrderId(null);
      setSelectedItemId(null);
      return;
    }
    clearDesktopAuthSession();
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

  // Atajo oculto de soporte técnico para abrir/cerrar el Inspector Avanzado de Sincronización
  useEffect(() => {
    const onShortcutSyncInspector = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyD') {
        e.preventDefault();
        e.stopPropagation();
        if (!perms.canAccessSupportDiagnostics) return;
        setShowSyncInspector((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onShortcutSyncInspector, true);
    return () => window.removeEventListener('keydown', onShortcutSyncInspector, true);
  }, [perms.canAccessSupportDiagnostics]);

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

  if (isComanderoMode && standbyMode && !activeWaiter) {
    return (
      <ElianaBrandStandbyScreen
        terminalLabel={cajaNombre}
        hasPendingUpdate={hasPendingUpdate}
        targetUpdateVersion={targetUpdateVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
        onInstallAndRestart={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
        onWake={() => setStandbyMode(false)}
      />
    );
  }

  if (loading && !isComanderoMode) {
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

  if (isComanderoMode && !activeWaiter) {
    return (
      <>
        <PosWaiterPinGate
          terminalNombre={cajaNombre}
          operarios={operarios}
          requierePin={posConfig.requierePinMeseroComandero !== false}
          isOnline={isOnline}
          lanConnected={lanConnected}
          lanHost={effectiveLanHost || posConfig.ipCajaPrincipal}
          lanKey={posConfig.lanSharedKey}
          pauseKeyboardCapture={Boolean(supervisorPrompt) || showSettingsModal || showSyncInspector}
          isStandaloneDesktop={isStandaloneDesktop}
          themeMode={themeMode}
          scalePct={effectiveScalePct}
          isAutoScale={posConfig.escalaInterfazModo !== 'MANUAL'}
          hasPendingUpdate={hasPendingUpdate}
          targetUpdateVersion={targetUpdateVersion}
          installingUpdate={installingUpdate}
          updateProgress={updateProgress}
          updateError={updateError}
          onInstallAndRestart={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
          onAdjustScale={handleAdjustUiScale}
          onToggleFullscreen={toggleBrowserFullscreen}
          onToggleTheme={toggleThemeMode}
          onMinimizeDesktop={() => void minimizeDesktopApp()}
          onCloseDesktop={() => void closeDesktopApp()}
          onOpenSettingsAdmin={async () => {
            const cred = await requestSupervisorPin('Configuración de Terminal');
            if (!cred) return;
            const res = await verifyAdminSettingsAccess(cred, {
              operarios,
              lanHost: effectiveLanHost || posConfig.ipCajaPrincipal,
              lanKey: posConfig.lanSharedKey,
            });
            if (!res.ok) {
              const msg =
                res.code === 'INSUFFICIENT_PERMISSIONS'
                  ? 'Este usuario no tiene permisos de administración (requiere ADMIN o GESTOR).'
                  : res.code === 'NO_CONNECTION'
                    ? 'Sin conexión con Caja Principal ni Servidor para validar permisos.'
                    : 'Contraseña o PIN incorrecto.';
              notify('err', msg);
              return;
            }
            setPosAdminAccessToken(res.adminAccessToken || null);
            setIsSettingsAdminAuthorized(true);
            setShowSettingsModal(true);
          }}
          onAuthenticated={(waiter) => {
            activeOrdenIdSyncRef.current = null;
            setOrdenActivaId(null);
            setExplicitForeignPreviewOrderId(null);
            setSelectedItemId(null);
            setActiveWaiter(waiter);
            focusCapture();
          }}
        />
        <PosSyncInspectorDrawer
        open={showSyncInspector}
        onClose={() => setShowSyncInspector(false)}
        themeMode={themeMode}
        cajaNombre={cajaNombre}
        cajeroNombre={cajeroNombre}
        rolTerminal={posConfig.rolTerminal}
        effectiveLanHost={effectiveLanHost}
        isOnline={isOnline}
        lanConnected={lanConnected}
        syncingProgress={syncingProgress}
        offlineQueue={offlineQueue}
        getTelemetrySnapshot={() => ({ ...syncDiagnosticsRef.current })}
        getRetryMapSnapshot={() => new Map(failedLanOpRetriesRef.current)}
        getBlockedDetailsSnapshot={() => ({ ...syncBlockedDetailsRef.current })}
        onForceSyncNow={() => void syncBidirectionalWithCloud({ forceNow: true })}
        onClearRetryMap={() => {
          failedLanOpRetriesRef.current.clear();
          syncBlockedDetailsRef.current = {};
        }}
        onClearBlockedDetail={(opId) => {
          if (opId) {
            delete syncBlockedDetailsRef.current[opId];
          } else {
            syncBlockedDetailsRef.current = {};
          }
        }}
        onCountsChanged={({ pendingLanCount: pCount, quarantinedOpsCount: qCount }) => {
          if (typeof pCount === 'number') {
            pendingLanCountRef.current = pCount;
            setPendingLanCount(pCount);
          }
          if (typeof qCount === 'number') {
            setQuarantinedOpsCount(qCount);
          }
        }}
        onNotify={notify}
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
        {showTicketVisibilityModal && perms.canConfigureTicketVisibilityFilter && (
        <PosTicketVisibilityModal
          open={showTicketVisibilityModal}
          onClose={() => setShowTicketVisibilityModal(false)}
          effectiveFilter={resolvedCashierFilter.effectiveFilter}
          filterSource={resolvedCashierFilter.source}
          hasCajaWebPreset={Boolean(boundCaja?.ticket_visibility_filter)}
          cajaNombre={cajaNombre}
          currentUsername={user?.username || cajeroNombre}
          cajasCatalogo={cajasCatalogo}
          operarios={operarios}
          totalOpenCount={cashierDisplayResult.totalOpenCount}
          visibleCount={cashierDisplayResult.visibleCount}
          onApplyManualFilter={handleApplyManualCashierFilter}
          onRestoreCajaDefault={handleRestoreCajaDefaultFilter}
        />
      )}

      {showSettingsModal && (
          <PosTerminalSettingsModal
            config={posConfig}
            canAccessSupportDiagnostics={isSettingsAdminAuthorized || canAccessSupportDiagnostics}
            onOpenSyncInspector={() => setShowSyncInspector(true)}
            pendingSyncCount={pendingLanCount + offlineQueue.length}
            quarantinedCount={quarantinedOpsCount}
            onSave={(next) => {
              const normalizedNext = {
                ...next,
                forzarNodoPrincipalLocal: next.rolTerminal === 'PRINCIPAL',
              };
              setPosConfig(normalizedNext);
              saveElianaPosConfig(normalizedNext);
              void syncLanNodeConfigToRust(normalizedNext, deviceId);
              closeSettingsModal();
              notify('ok', 'Configuración de terminal guardada.');
            }}
            onClose={closeSettingsModal}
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

    const canManageResumedOrphan =
      Boolean(resumedOrphanDate) && canDirectForceCloseOrphanShift(user);
    if (!isShiftOwner && !canManageResumedOrphan) {
      return (
        <div
          data-pos-theme={themeMode}
          className="eliana-pos-editorial fixed inset-0 z-[10000] w-screen h-screen bg-zinc-100 flex items-center justify-center p-4 select-none"
        >
          <div className="bg-white border border-zinc-300 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200 pb-3">
              <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
              <div className="flex items-center gap-2 shrink-0">
                <PosUpdateActionButton
                  available={hasPendingUpdate}
                  targetVersion={targetUpdateVersion}
                  installing={installingUpdate}
                  progress={computeUpdateProgressPercent(updateProgress)}
                  error={updateError}
                  onTriggerUpdate={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
                  compact
                />
                <Lock className="w-5 h-5 text-amber-600" />
              </div>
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
              {userCanAccessHub && (
                <button
                  type="button"
                  onClick={goDashboard}
                  className="w-full py-2.5 px-3 bg-[#111111] hover:bg-[#27272A] text-white text-xs font-bold uppercase font-mono tracking-wider cursor-pointer"
                >
                  Ir a los Demás Módulos
                </button>
              )}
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
    const canDirectForceClose = canDirectForceCloseOrphanShift(user);
    const isPrincipalCajaNow = Boolean(
      boundCaja?.es_principal || posConfig.rolTerminal === 'PRINCIPAL'
    );
    const gateDailyZStatus =
      sealedCloseDailyZStatus ||
      evaluateDailyZGeneralStatus({
        fecha: resumedOrphanDate || getColombiaDateStr(),
        cajasCatalog: cajasCatalogo,
        sesionesHoy: sesionesHoy as unknown as Array<Record<string, unknown>>,
        ordenesHoy: ordenesFacturadasHoy as unknown as Array<Record<string, unknown>>,
        salidasCaja: [],
        devolucionesDia: devolucionesDia as unknown as Array<Record<string, unknown>>,
        alertas: eventosTurno as unknown as Array<Record<string, unknown>>,
        creditosMovs: abonosCreditoHoy,
      });

    const handlePrintDailyZFromGate = async (targetStatus?: DailyZGeneralStatus | null) => {
      const st = targetStatus || gateDailyZStatus;
      if (!isPrincipalCajaNow || !st?.isZGeneralReady) return;
      setPrintingSealedDailyZ(true);
      try {
        const anchoMm: 58 | 80 = posConfig.anchoTicketMm === 80 ? 80 : 58;
        const cols = anchoMm === 80 ? 42 : 32;
        const emp = empresaConfigRef.current || loadCachedEmpresaConfig();
        const empHeader: ThermalEmpresaHeader = {
          nombreComercial: emp?.nombre_comercial || emp?.razon_social || 'ELIANA POS',
          razonSocial: emp?.razon_social,
          nit: emp?.nit,
          regimen: emp?.lema_fiscal,
          horaEmision: new Date().toLocaleTimeString('es-CO', {
            timeZone: 'America/Bogota',
            hour12: false,
          }),
        };
        const rawText = buildDailyZGeneralThermalTicket(st, empHeader, cols);
        await printCashCloseThermalTicket({
          title: `CIERRE Z GENERAL DEL DIA - ${st.fecha}`,
          rawText,
          categoria: 'Cortes',
          anchoMm,
          consecutivo: `Z-GENERAL-${st.fecha}`,
          configOverride: posConfig,
        });
      } finally {
        setPrintingSealedDailyZ(false);
      }
    };

    if (readOnlyDailyCloseView && isPrincipalCajaNow && gateDailyZStatus.isZGeneralReady) {
      return (
        <div
          data-pos-theme={themeMode}
          className="eliana-pos-editorial fixed inset-0 z-[10000] w-full h-dvh-safe bg-zinc-100 text-zinc-900 flex flex-col overflow-hidden select-none font-sans"
        >
          {(hasPendingUpdate || installingUpdate || updateError) && (
            <div className="px-3 py-1.5 bg-white border-b border-zinc-200 flex items-center justify-end shrink-0">
              <PosUpdateActionButton
                available={hasPendingUpdate}
                targetVersion={targetUpdateVersion}
                installing={installingUpdate}
                progress={computeUpdateProgressPercent(updateProgress)}
                error={updateError}
                onTriggerUpdate={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
                compact
              />
            </div>
          )}
          <PosCashCutView
            config={posConfig}
            cajaNombre={cajaNombre}
            cajeroNombre={cajeroNombre}
            canViewAllCajas={true}
            mesasAbiertasCount={0}
            sesionActiva={null}
            resumenDia={resumenDia}
            consolidadoDia={consolidadoDiaVivo}
            sesionesHoy={sesionesHoy}
            salidasDiaCaja={salidasDiaCaja}
            abonosEfectivoHoy={abonosEfectivoHoy}
            abonosDatafonoHoy={abonosDatafonoHoy}
            abonosTransferenciaHoy={abonosTransferenciaHoy}
            entradasEfectivoHoy={entradasEfectivoHoy}
            devolucionesEfectivoHoy={devolucionesEfectivoHoy}
            corteDepartamentos={corteDepartamentos}
            flujoEfectivoDetallado={flujoEfectivoDetallado}
            consumosInternosHoy={consumosInternosHoy}
            eventosTurno={eventosTurno}
            ordenesTurno={ordenesFacturadasHoy}
            domiciliosAbiertos={[]}
            busyAction={busyAction || printingSealedDailyZ}
            operarios={operarios}
            effectiveLanHost={effectiveLanHost}
            cajasCatalog={cajasCatalogo}
            empresaHeader={{
              nombreComercial:
                empresaConfigRef.current?.nombre_comercial ||
                empresaConfigRef.current?.razon_social ||
                'ELIANA POS',
              razonSocial: empresaConfigRef.current?.razon_social,
              nit: empresaConfigRef.current?.nit,
              regimen: empresaConfigRef.current?.lema_fiscal,
            }}
            fechaJornada={gateDailyZStatus.fecha}
            dailyZStatusOverride={gateDailyZStatus}
            creditosMovsHoy={abonosCreditoHoy}
            devolucionesDiaHoy={devolucionesDia as unknown as Array<Record<string, unknown>>}
            readOnlyDailyClosedMode={true}
            onPrintDailyZGeneral={() => handlePrintDailyZFromGate(gateDailyZStatus)}
            onBackFromDailyClosed={() => setReadOnlyDailyCloseView(false)}
            onLogoutFromDailyClosed={() => {
              setReadOnlyDailyCloseView(false);
              setSealedCloseReceipt(null);
              setSealedCloseDailyZStatus(null);
              handleCloseUserSessionOnly();
            }}
            onExecuteCierre={async () => null}
          />
        </div>
      );
    }

    return (
      <>
        <PosOpenShiftGate
          cajaNombre={cajaNombre}
          boundCaja={boundCaja}
          cajasLibres={cajasLibres}
          deviceId={deviceId}
          ipLocal={ipLocal}
          jornadaCerradaTotal={jornadaCerradaTotal}
          isPrincipalCaja={isPrincipalCajaNow}
          dailyZStatus={gateDailyZStatus}
          printingDailyZ={printingSealedDailyZ}
          onPrintDailyZGeneral={() => handlePrintDailyZFromGate(gateDailyZStatus)}
          onOpenDailyConsolidated={
            isPrincipalCajaNow && gateDailyZStatus.isZGeneralReady
              ? () => setReadOnlyDailyCloseView(true)
              : undefined
          }
          orphanSesion={orphanSesionActiva}
          canDirectForceClose={canDirectForceClose}
          onResumeOrphanShiftForCut={async (orphan) => {
            const targetFecha = String(orphan.fecha || '').trim();
            if (!targetFecha) return;
            setShiftError(null);
            resumedOrphanDateRef.current = targetFecha;
            setResumedOrphanDate(targetFecha);
            setOrphanSesionActiva(null);
            setSesionActiva(orphan);
            setActiveTab('CORTE');
            await fetchPosState('full', { force: true, fechaOverride: targetFecha });
          }}
          authenticatedUser={user}
          canReturnToHub={userCanAccessHub}
          onLogoutUser={handleCloseUserSessionOnly}
          defaultCashierUsername={user?.username || ''}
          forceBlankCredentials={forceBlankCashierAfterCut}
          errorMsg={shiftError}
          busyAction={busyAction}
          isStandaloneDesktop={isStandaloneDesktop}
          hasPendingUpdate={hasPendingUpdate}
          targetUpdateVersion={targetUpdateVersion}
          installingUpdate={installingUpdate}
          updateProgress={updateProgress}
          updateError={updateError}
          onInstallAndRestart={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
          themeMode={themeMode}
          onToggleTheme={toggleThemeMode}
          onMinimizeDesktop={() => void minimizeDesktopApp()}
          onCloseDesktop={() => void closeDesktopApp()}
          onExitWithoutOpen={goDashboard}
          onOpenShift={async (payload) => {
            setBusyAction(true);
            setShiftError(null);
            lastMutationAtRef.current = Date.now();
            try {
              let effectivePayload = { ...payload };
              if (
                effectivePayload.forzar_cierre_previo &&
                !effectivePayload.supervisor_pin &&
                !canDirectForceClose
              ) {
                setBusyAction(false);
                const pin = await requestSupervisorPin(
                  'Forzar cierre del turno anterior y abrir hoy'
                );
                if (!pin) return;
                setBusyAction(true);
                const verifyRes = await verifyAdminSettingsAccess(pin, {
                  operarios,
                  lanHost: effectiveLanHost,
                });
                if (!verifyRes.ok) {
                  throw new Error(
                    verifyRes.code === 'INSUFFICIENT_PERMISSIONS'
                      ? 'El PIN ingresado no pertenece a un Administrador o Gestor autorizado.'
                      : 'PIN o contraseña de supervisor incorrectos.'
                  );
                }
                effectivePayload = {
                  ...effectivePayload,
                  supervisor_pin: pin,
                  autorizado_por: verifyRes.authorizerName || undefined,
                };
              }

              let data: any = null;
              const shiftSesionId = generatePosUuid();
              const shiftPayload = {
                ...effectivePayload,
                sesion_id: shiftSesionId,
              };
              const openShiftOffline = async () => {
                const offlineCashier = user?.username
                  ? { username: user.username, name: user.name || user.username }
                  : await authenticateOffline(
                    payload.cashier_username,
                    payload.cashier_password,
                    operarios
                  );
                if (!offlineCashier) {
                  throw new Error('Usuario o contraseña del cajero incorrectos (validación offline).');
                }
                return lanPostAction(effectiveLanHost, {
                  action: 'ABRIR_TURNO_CAJA',
                  ...shiftPayload,
                  cajero_nombre: offlineCashier.name.toUpperCase(),
                  usuario_username: offlineCashier.username.toLowerCase(),
                });
              };

              if (
                !navigator.onLine ||
                !isOnline ||
                lanConnected ||
                isLanHostedWeb ||
                getPosCloudCircuitState().isOpen
              ) {
                data = await openShiftOffline();
              } else {
                try {
                  const res = await posFetch('/api/pos', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'ABRIR_TURNO_CAJA', ...shiftPayload }),
                    timeoutMs: 3500,
                  });
                  const parsed = await parseJsonSafe<Record<string, unknown>>(res);
                  if (!parsed.ok) {
                    const pErr = parsed.error as Error & { status?: number; body?: unknown };
                    pErr.status = res.status;
                    pErr.body = parsed.rawText;
                    throw pErr;
                  }
                  if (!res.ok && isRetriableCloudOutageError(null, res.status, parsed.data)) {
                    const oErr = new Error(String(parsed.data?.error || `HTTP ${res.status}`)) as Error & {
                      status?: number;
                      body?: unknown;
                    };
                    oErr.status = res.status;
                    oErr.body = parsed.data;
                    throw oErr;
                  }
                  recordPosCloudSuccess();
                  data = parsed.data;
                } catch (err: unknown) {
                  const errWithMeta = err as { status?: number; body?: unknown; message?: string } | null;
                  if (
                    err instanceof PosCloudUnavailableError ||
                    isRetriableCloudOutageError(err, errWithMeta?.status, errWithMeta?.body)
                  ) {
                    recordPosCloudFailure(errWithMeta?.message || 'open_shift_outage', {
                      kind: 'mutation',
                    });
                    setIsOnline(false);
                    setLanConnected(true);
                    data = await openShiftOffline();
                  } else {
                    throw err;
                  }
                }
              }
              if (!data?.success) {
                if (data?.code === 'ORPHAN_OPEN_SHIFT_PREVIOUS_DATE' && data?.orphan_sesion) {
                  setOrphanSesionActiva(data.orphan_sesion as SesionCaja);
                }
                throw new Error(data?.error || 'Error abriendo turno');
              }
              lastMutationAtRef.current = Date.now();
              setForceBlankCashierAfterCut(false);
              setOrphanSesionActiva(null);
              resumedOrphanDateRef.current = null;
              setResumedOrphanDate(null);
              if (data.authUser && onSwitchDesktopSession) {
                onSwitchDesktopSession(data.authUser, data.authToken);
              }
              setBoundTerminalCajaNombre(effectivePayload.caja_nombre);
              const matchedCaja =
                (boundCaja?.id === effectivePayload.caja_id ? boundCaja : null) ||
                cajasCatalogo.find((c) => c.id === effectivePayload.caja_id) ||
                cajasLibres.find((c) => c.id === effectivePayload.caja_id);
              const nextRol: ElianaPosConfig['rolTerminal'] = matchedCaja
                ? matchedCaja.tipo_terminal === 'COMANDERO_SALON'
                  ? 'COMANDERO'
                  : matchedCaja.es_principal
                    ? 'PRINCIPAL'
                    : 'SECUNDARIA'
                : posConfig.rolTerminal;
              const nextCfg = {
                ...posConfig,
                nombreCaja: effectivePayload.caja_nombre,
                rolTerminal: nextRol,
              };
              setPosConfig(nextCfg);
              saveElianaPosConfig(nextCfg);
              void syncLanNodeConfigToRust(nextCfg);
              void refreshTerminalCajas(payload.device_id, payload.ip_local, { timeoutMs: 3000 });
              const isLocalShift =
                Boolean(data?.lan) ||
                Boolean(data?.offline) ||
                !isOnline ||
                lanConnected ||
                getPosCloudCircuitState().isOpen;
              if (isLocalShift) {
                const freshLan = await lanGetState(
                  effectiveLanHost,
                  effectivePayload.caja_nombre,
                  undefined,
                  getColombiaDateStr()
                );
                if (freshLan) {
                  applyPosPayload(freshLan, Date.now(), { persistSnapshot: true, scope: 'lan' });
                }
              } else {
                await fetchPosState();
              }
              notify('ok', `Turno abierto en ${effectivePayload.caja_nombre}.`);
            } catch (e: unknown) {
              const msg = e instanceof Error ? e.message : 'Credenciales inválidas';
              setShiftError(msg);
            } finally {
              setBusyAction(false);
            }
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
        {sealedCloseReceipt && (
          <PosCashCloseReceiptModal
            receipt={sealedCloseReceipt}
            esCajaPrincipal={isPrincipalCajaNow}
            dailyZStatus={gateDailyZStatus}
            printingReceipt={printingSealedReceipt}
            printingDailyZ={printingSealedDailyZ}
            onPrintReceipt={async () => {
              setPrintingSealedReceipt(true);
              try {
                const anchoMm: 58 | 80 = posConfig.anchoTicketMm === 80 ? 80 : 58;
                const cols = anchoMm === 80 ? 42 : 32;
                const emp = empresaConfigRef.current || loadCachedEmpresaConfig();
                const empHeader: ThermalEmpresaHeader = {
                  nombreComercial: emp?.nombre_comercial || emp?.razon_social || 'ELIANA POS',
                  razonSocial: emp?.razon_social,
                  nit: emp?.nit,
                  regimen: emp?.lema_fiscal,
                  direccion: emp?.direccion,
                  telefono: emp?.telefono,
                };
                const rawText = buildTurnoCloseThermalTicket(sealedCloseReceipt, empHeader, cols);
                await printCashCloseThermalTicket({
                  title: `CIERRE ${sealedCloseReceipt.closeKind} - ${sealedCloseReceipt.cajaNombre}`,
                  rawText,
                  categoria: 'Cierres_y_Tickets',
                  anchoMm,
                  consecutivo: `CIERRE-${sealedCloseReceipt.closeKind}-T${sealedCloseReceipt.numeroTurno}-${sealedCloseReceipt.fecha}`,
                  configOverride: posConfig,
                });
              } finally {
                setPrintingSealedReceipt(false);
              }
            }}
            onPrintDailyZGeneral={() => handlePrintDailyZFromGate(gateDailyZStatus)}
            onOpenDailyConsolidated={
              isPrincipalCajaNow && gateDailyZStatus.isZGeneralReady
                ? () => {
                    setSealedCloseReceipt(null);
                    setReadOnlyDailyCloseView(true);
                  }
                : undefined
            }
            onPrimaryAction={() => {
              const wasZ = sealedCloseReceipt.closeKind === 'Z';
              setSealedCloseReceipt(null);
              setSealedCloseDailyZStatus(null);
              setReadOnlyDailyCloseView(false);
              if (wasZ) {
                handleCloseUserSessionOnly();
              }
            }}
          />
        )}
      </>
    );
  }

  return (
    <div
      data-pos-theme={themeMode}
      data-hide-shortcuts={showButtonShortcuts ? undefined : 'true'}
      className="eliana-pos-editorial fixed inset-0 z-[9999] w-full h-dvh-safe bg-zinc-100 text-zinc-900 flex flex-col overflow-hidden select-none font-sans"
    >
      <PosBusyIndicator visible={busyAction || loading} />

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
            {(() => {
              const indicator = resolveCashierSyncIndicatorState({
                isOnline,
                circuitOpen,
                isActivelySyncing: showSyncingBadge,
                terminalLabel:
                  posConfig.rolTerminal === 'PRINCIPAL'
                    ? 'Caja Principal'
                    : isComanderoMode
                      ? 'Comandero'
                      : cajaNombre || 'Caja Auxiliar',
              });
              const badgeCls =
                indicator.variant === 'SYNCING'
                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                  : indicator.variant === 'LOCAL'
                    ? 'bg-amber-50 text-amber-900 border-amber-200'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-200';
              return (
                <div
                  title={indicator.title}
                  className={`inline-flex items-center gap-1.5 px-2 h-8 border text-[10px] font-mono font-bold cursor-default select-none ${badgeCls}`}
                >
                  <span className={`eliana-status-dot w-2 h-2 shrink-0 ${indicator.dotClass}`} />
                  <span className="max-w-[110px] truncate">{indicator.label}</span>
                </div>
              );
            })()}
            <PosPrintPendingBadge
              pendingCount={failedPrints.length}
              toastVisible={printToastVisible && !mutePrinterAlerts}
              onReopenToast={() => {
                if (mutePrinterAlerts) {
                  setMutePrinterAlerts(false);
                  writeMutePrinterAlertsPreference(false);
                }
                setPrintToastVisible(true);
              }}
            />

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

            <PosUpdateActionButton
              available={isStandaloneDesktop && hasPendingUpdate}
              targetVersion={targetUpdateVersion}
              installing={installingUpdate}
              progress={computeUpdateProgressPercent(updateProgress)}
              error={updateError}
              onTriggerUpdate={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
              compact
            />

            <button
              type="button"
              onClick={() => setShowMoreToolsMenu((v) => !v)}
              title="Más opciones"
              aria-label="Más opciones"
              className="relative w-8 h-8 flex items-center justify-center bg-white border border-zinc-300 text-zinc-700 cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
              {(cashierDisplayResult.hiddenCount > 0 || hasPendingUpdate) && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-blue-600" />
              )}
            </button>
            {perms.canUnbindOrExitTerminalFromHeader && (
              <button
                type="button"
                onClick={() => setShowExitModal(true)}
                title="Salir"
                aria-label="Salir"
                className="w-8 h-8 bg-white hover:bg-red-50 border border-zinc-300 text-zinc-800 hover:text-red-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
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
                {showButtonShortcuts && tab.fKey && (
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
          {(() => {
            const indicator = resolveCashierSyncIndicatorState({
              isOnline,
              circuitOpen,
              isActivelySyncing: showSyncingBadge,
              terminalLabel:
                posConfig.rolTerminal === 'PRINCIPAL'
                  ? 'Caja Principal'
                  : isComanderoMode
                    ? 'Comandero'
                    : cajaNombre || 'Caja Auxiliar',
            });
            const badgeCls =
              indicator.variant === 'SYNCING'
                ? 'bg-blue-50 text-blue-800 border-blue-200'
                : indicator.variant === 'LOCAL'
                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-200';
            return (
              <div
                title={indicator.title}
                className={`hidden md:inline-flex items-center gap-2 px-2.5 h-8 rounded-lg border text-[11px] font-bold cursor-default select-none transition whitespace-nowrap ${badgeCls}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${indicator.dotClass}`} />
                <span className="truncate max-w-[160px]">{indicator.label}</span>
                <span className="text-zinc-400">|</span>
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
              </div>
            );
          })()}
          <PosPrintPendingBadge
            pendingCount={failedPrints.length}
            toastVisible={printToastVisible && !mutePrinterAlerts}
            onReopenToast={() => {
              if (mutePrinterAlerts) {
                setMutePrinterAlerts(false);
                writeMutePrinterAlertsPreference(false);
              }
              setPrintToastVisible(true);
            }}
          />

          {isComanderoMode ? (
            <button
              type="button"
              data-testid="comandero-switch-waiter-btn"
              onClick={handleCloseUserSessionOnly}
              title="Cerrar sesión (F4)"
              aria-label="Cerrar sesión"
              className="px-2.5 h-8 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              {showButtonShortcuts && (
                <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-sky-300 bg-white text-sky-800">
                  F4
                </span>
              )}
              <UserCheck className="w-3.5 h-3.5 text-sky-700" />
            </button>
          ) : activeTab !== 'CORTE' ? (
            <button
              onClick={() => setShowManualDrawerModal(true)}
              title="Abrir Caja Registradora (F10)"
              className="px-3 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 border border-amber-600 text-zinc-950 font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
            >
              {showButtonShortcuts && (
                <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-amber-700/30 bg-white/75 text-zinc-900">
                  F10
                </span>
              )}
              <Unlock className="w-3.5 h-3.5 text-zinc-950" />
              <span className="hidden lg:inline">Cajón</span>
            </button>
          ) : null}

          <PosUpdateActionButton
            available={isStandaloneDesktop && hasPendingUpdate}
            targetVersion={targetUpdateVersion}
            installing={installingUpdate}
            progress={computeUpdateProgressPercent(updateProgress)}
            error={updateError}
            onTriggerUpdate={onInstallAndRestart ? () => void onInstallAndRestart() : undefined}
            compact
          />

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoreToolsMenu((v) => !v)}
              title="Más opciones"
              aria-label="Más opciones"
              className="relative w-8 h-8 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-bold flex items-center justify-center cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
              {(cashierDisplayResult.hiddenCount > 0 || hasPendingUpdate) && (
                <span
                  data-testid="pos-more-menu-dot"
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-blue-600"
                />
              )}
            </button>
          </div>

          {!perms.isComandero && (
            <button
              type="button"
              onClick={handleCloseUserSessionOnly}
              title="Cerrar sesión (Alt+L)"
              aria-label="Cerrar sesión"
              className="px-2.5 h-8 rounded-lg bg-[#0E244D] hover:bg-[#16346B] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {showButtonShortcuts && (
                <span className="eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border border-white/25 bg-white/10 text-white">
                  ALT+L
                </span>
              )}
              <Lock className="w-3.5 h-3.5" />
            </button>
          )}

          {isStandaloneDesktop && (
            <button
              type="button"
              onClick={() => void minimizeDesktopApp()}
              title="Minimizar"
              aria-label="Minimizar"
              className="w-8 h-8 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 flex items-center justify-center cursor-pointer shrink-0"
            >
              <Minus className="w-4 h-4" />
            </button>
          )}

          {perms.canUnbindOrExitTerminalFromHeader && (
            <button
              type="button"
              onClick={() => setShowExitModal(true)}
              title="Salir"
              aria-label="Salir"
              className="w-8 h-8 rounded-lg bg-white hover:bg-red-50 border border-zinc-300 hover:border-red-300 text-zinc-800 hover:text-red-700 flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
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
                      {showButtonShortcuts && mod.fKey && (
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
            {perms.canConfigureTicketVisibilityFilter && (
              <button
                type="button"
                data-testid="pos-cashier-eye-filter-btn"
                onClick={() => {
                  setShowMoreToolsMenu(false);
                  setShowTicketVisibilityModal(true);
                }}
                className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                  resolvedCashierFilter.isFilteringActive
                    ? 'text-blue-700 bg-blue-50 hover:bg-blue-100'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-4 h-4" />
                  <span>
                    {resolvedCashierFilter.isFilteringActive
                      ? `Filtro de tickets · ${cashierDisplayResult.visibleCount} de ${cashierDisplayResult.totalOpenCount}`
                      : 'Filtro de tickets'}
                  </span>
                </span>
                {cashierDisplayResult.hiddenCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                )}
              </button>
            )}
            <button
              type="button"
              data-testid="pos-theme-toggle"
              onClick={() => {
                setShowMoreToolsMenu(false);
                toggleThemeMode();
              }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              {themeMode === 'DARK' ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4" />}
              {themeMode === 'DARK' ? 'Modo claro' : 'Modo oscuro'}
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
                  checked={showButtonShortcuts}
                  onChange={handleToggleButtonShortcuts}
                  className="w-3.5 h-3.5 accent-zinc-900 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                <span className="text-[11px] font-semibold text-zinc-700">Silenciar alertas de impresora en esta PC</span>
                <input
                  type="checkbox"
                  data-testid="toggle-mute-printer-alerts-checkbox"
                  checked={mutePrinterAlerts}
                  onChange={handleToggleMutePrinterAlerts}
                  className="w-3.5 h-3.5 accent-zinc-900 cursor-pointer"
                />
              </label>
              {ENABLE_TICKETS_DRAWER && (
                <button
                  type="button"
                  data-testid="toggle-ticket-nav-mode-btn"
                  onClick={handleToggleTicketNavMode}
                  className="w-full flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-200/80 text-left cursor-pointer"
                >
                  <span className="text-[11px] font-semibold text-zinc-700">Vista tickets</span>
                  <span className="px-1.5 py-0.5 rounded bg-white border border-zinc-300 text-[10px] font-bold text-zinc-800">
                    {ticketNavMode === 'DRAWER' ? 'Listado' : 'Pestañas'}
                  </span>
                </button>
              )}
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
              onClick={() => {
                setShowMoreToolsMenu(false);
                void syncBidirectionalWithCloud({ forceNow: true });
              }}
              className="w-full px-3.5 py-2 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading || showSyncingBadge ? 'animate-spin' : ''}`} /> Sincronizar
            </button>
            <button
              type="button"
              onClick={async () => {
                setShowMoreToolsMenu(false);
                if (perms.requiresAdminPinForTerminalSettings) {
                  const cred = await requestSupervisorPin('Configuración de Terminal');
                  if (!cred) return;
                  const res = await verifyAdminSettingsAccess(cred, {
                    operarios,
                    lanHost: effectiveLanHost || posConfig.ipCajaPrincipal,
                    lanKey: posConfig.lanSharedKey,
                  });
                  if (!res.ok) {
                    const msg =
                      res.code === 'INSUFFICIENT_PERMISSIONS'
                        ? 'Este usuario no tiene permisos de administración (requiere ADMIN o GESTOR).'
                        : res.code === 'NO_CONNECTION'
                          ? 'Sin conexión con Caja Principal ni Servidor para validar permisos.'
                          : 'Contraseña o PIN incorrecto.';
                    notify('err', msg);
                    return;
                  }
                  setPosAdminAccessToken(res.adminAccessToken || null);
                  setIsSettingsAdminAuthorized(true);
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
                  disabled={!perms.canMutateActiveTicket}
                  value={captureInput}
                  onFocus={() => setNavZone('SEARCH')}
                  onChange={(e) => {
                    if (!perms.canMutateActiveTicket) return;
                    setCaptureInput(e.target.value);
                    setSmartSearchIdx(0);
                  }}
                  placeholder={
                    !perms.canMutateActiveTicket
                      ? 'Modo Solo Lectura — cierra la vista para agregar productos'
                      : touchMode
                        ? 'Buscar o escanear producto...'
                        : 'Escribe nombre, código o plato (↑↓ elegir · Enter agregar)...'
                  }
                  className="w-full pl-8 pr-2.5 py-1.5 bg-zinc-50 border border-zinc-300 focus:border-zinc-900 focus:bg-white text-sm font-medium text-zinc-900 outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                />
                {!touchMode && perms.canMutateActiveTicket && captureInput.trim().length > 0 && (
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
                            ref={(el) => {
                              smartSuggestionRefs.current[idx] = el;
                            }}
                            type="button"
                            onMouseEnter={(e) => {
                              setSmartSearchIdx(idx);
                              ensureElementVisibleInScrollContainer(e.currentTarget, {
                                behavior: 'smooth',
                                marginPx: 8,
                              });
                            }}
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
              <button type="submit" disabled={!perms.canMutateActiveTicket} className="px-3 lg:px-4 h-9 lg:py-1.5 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0">
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden lg:inline-flex items-center gap-1">
                  {showButtonShortcuts && (
                    <span className="eliana-kbd px-1 py-0.5 bg-white/15 border border-white/25 text-[10px] font-mono">ENTER</span>
                  )}
                  <span>Agregar</span>
                </span>
                <span className="lg:hidden">Agregar</span>
              </button>
              <button
                type="button"
                data-testid="pos-toggle-catalog-btn"
                onClick={() => setTouchMode((v) => !v)}
                title={touchMode ? 'Ocultar catálogo (Shift+F7)' : 'Mostrar catálogo (Shift+F7)'}
                className="hidden lg:flex h-9 px-2.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 font-mono text-[10.5px] font-bold items-center gap-1.5 cursor-pointer shrink-0"
              >
                {touchMode ? <MonitorSmartphone className="w-3.5 h-3.5" /> : <Boxes className="w-3.5 h-3.5" />}
                {showButtonShortcuts && (
                  <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 border border-zinc-200 text-[10px] font-mono text-zinc-700">
                    SHIFT+F7
                  </span>
                )}
                <span>{touchMode ? 'Ocultar Catálogo' : 'Mostrar Catálogo'}</span>
              </button>
              {ordenActiva?.cliente_nombre && (
                <span className="hidden xl:inline-block px-2.5 py-1 bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold">
                  Cliente: {ordenActiva.cliente_nombre}
                </span>
              )}
              {ordenActiva?.observaciones?.trim() && (
                <span
                  title={ordenActiva.observaciones.trim()}
                  className="hidden xl:inline-block max-w-[220px] truncate px-2.5 py-1 bg-sky-50 border border-sky-300 text-sky-900 text-xs font-semibold"
                >
                  Nota Ticket: {ordenActiva.observaciones.trim()}
                </span>
              )}
            </form>

            <div className="flex items-center gap-1.5 overflow-x-auto eliana-touch-scroll pb-0.5">
              {ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER' && (
                <PosTicketsDrawerTrigger
                  count={unpaidStripOrders.length}
                  hasPending={ticketDrawerAlerts.hasPending}
                  hasStale={ticketDrawerAlerts.hasStale}
                  isOpen={showTicketsDrawer}
                  showButtonShortcuts={showButtonShortcuts}
                  onClick={() => setShowTicketsDrawer((prev) => !prev)}
                />
              )}
              {[
                { key: 'F7', label: 'Entradas', icon: ArrowDownCircle, onClick: () => setCashFlowModal('ENTRADA'), disabled: false },
                { key: 'F8', label: 'Salidas', icon: ArrowUpCircle, onClick: () => setCashFlowModal('SALIDA'), disabled: false },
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
                .filter((btn) => {
                  if (btn.key === 'F7' || btn.key === 'F8') return perms.canManageCashFlowF7F8;
                  if (btn.key === 'DEL') return perms.canMutateActiveTicket;
                  return true;
                })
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
                    {showButtonShortcuts && (
                      <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 border border-zinc-200 text-[10px] font-mono font-semibold text-zinc-700">
                        {btn.key}
                      </span>
                    )}
                    <span>{btn.label}</span>
                  </button>
                );
              })}
              {perms.canConfigureTicketVisibilityFilter &&
                resolvedCashierFilter.isFilteringActive && (
                  <button
                    type="button"
                    data-testid="toggle-show-all-filtered-tickets"
                    aria-pressed={showAllFilteredTickets}
                    onClick={() => setShowAllFilteredTickets((prev) => !prev)}
                    title={
                      showAllFilteredTickets
                        ? 'Volver a aplicar tu filtro visual guardado'
                        : cashierDisplayResult.hiddenCount > 0
                          ? `Hay ${cashierDisplayResult.hiddenCount} ticket(s) abierto(s) oculto(s) por tu filtro visual`
                          : 'Mostrar temporalmente todos los tickets abiertos'
                    }
                    className={`px-2.5 py-1 border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      showAllFilteredTickets
                        ? 'border-blue-700 bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
                        : cashierDisplayResult.hiddenCount > 0
                          ? 'border-amber-500 bg-amber-100 hover:bg-amber-200 text-amber-950 shadow-xs'
                          : 'border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700'
                    }`}
                  >
                    {showAllFilteredTickets ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                        <span>Ocultar filtrados</span>
                      </>
                    ) : cashierDisplayResult.hiddenCount > 0 ? (
                      <>
                        <Eye className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>Mostrar todo</span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold leading-none tabular-nums">
                          {cashierDisplayResult.hiddenCount}
                        </span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span>Mostrar todo</span>
                      </>
                    )}
                  </button>
                )}
            </div>
          </div>

          {(!ENABLE_TICKETS_DRAWER || ticketNavMode === 'TABS') && (
          <div ref={ticketStripRef} className="bg-zinc-200/80 border-b border-zinc-300 px-3 pt-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {ordenesAbiertasStrip.map((ord) => {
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
                  onClick={() => {
                    if (
                      isComanderoMode &&
                      explicitForeignPreviewOrderId &&
                      ord.id !== explicitForeignPreviewOrderId
                    ) {
                      setExplicitForeignPreviewOrderId(null);
                    }
                    activeOrdenIdSyncRef.current = ord.id;
                    setOrdenActivaId(ord.id);
                    focusCapture();
                  }}
                  className={`px-3.5 py-2 rounded-t-lg text-xs font-bold border border-b-0 flex items-center gap-2 whitespace-nowrap cursor-pointer transition ${canalTabColor}`}
                >
                  <span>{getOrdenTabLabel(ord)}</span>
                  <span className="text-xs font-extrabold tabular-nums">{formatMoney(ord.gran_total)}</span>
                  {pagadoParcialOrd > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums">
                      Abono {formatMoney(pagadoParcialOrd)} · Falta {formatMoney(faltaOrd)}
                    </span>
                  )}
                  {ord.canal_venta === 'DOMICILIO' &&
                    ord.estado !== 'FACTURADA' &&
                    ord.estado !== 'ANULADA' &&
                    ord.estado !== 'DEVUELTA' &&
                    ord.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR' && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-extrabold uppercase tracking-tight">
                      CONTRAENTREGA · POR COBRAR
                    </span>
                  )}
                </button>
              );
            })}
            <button
              ref={nuevoTicketBtnRef}
              onClick={() => {
                setExplicitForeignPreviewOrderId(null);
                handleNuevaVentaMostrador();
              }}
              className="px-3 py-1.5 mb-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo Ticket</span>
              {showButtonShortcuts && (
                <span className="eliana-kbd px-1 py-0.5 bg-zinc-100 border border-zinc-200 text-[9.5px] font-mono text-zinc-500">
                  SHIFT+ENTER
                </span>
              )}
            </button>
          </div>
          )}

          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-white">
            <div className={`${mobilePosPane === 'TICKET' || !touchMode ? 'flex' : 'hidden lg:flex'} flex-1 flex-col min-w-0 overflow-hidden lg:border-r border-zinc-200`}>
              {ordenActiva ? (
                <>
                  {perms.isReadOnlyTicketView && (
                    <div className="px-3 lg:px-4 py-2 bg-amber-100 border-b border-amber-400 text-amber-950 flex items-center justify-between gap-3 shrink-0">
                      <span className="text-xs font-extrabold uppercase tracking-wide">
                        MODO SOLO LECTURA · Mesa de {ordenActiva.mesero_nombre || 'otro mesero'}
                      </span>
                      <button
                        type="button"
                        onClick={handleCloseForeignPreview}
                        className="px-3 py-1 rounded-md bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        Cerrar vista
                      </button>
                    </div>
                  )}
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
                              ...(posConfig.habilitaMesas && perms.canTransferOrMergeTables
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
                              ...(ordenActiva.canal_venta !== 'MOSTRADOR_LLEVAR' && perms.canMutateActiveTicket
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
                                      id: 'EDITAR_DATOS_DOMICILIO',
                                      label: 'Editar Datos Envío / Costo',
                                      onSelect: () => {
                                        setShowMobileTicketActions(false);
                                        setDomNombre(ordenActiva.cliente_nombre || '');
                                        setDomTelefono(ordenActiva.cliente_telefono || '');
                                        setDomDireccion(ordenActiva.cliente_direccion || '');
                                        setDomCostoEnvio(Math.max(0, Number(ordenActiva.costo_domicilio || 0)));
                                        setDomRepartidor(ordenActiva.domiciliario_nombre || '');
                                        setDomModoConversion(false);
                                        setDomModoEdicion(true);
                                        setShowDomicilioModal(true);
                                      },
                                    },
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
                              ...(perms.canConvertOrderToDelivery && ordenActiva.canal_venta !== 'DOMICILIO'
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
                              ...(perms.canMutateActiveTicket
                                ? [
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
                                  ] as TableActionOption[]
                                : []),
                              ...(perms.canAssignStaffToOrder
                                ? [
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
                                  ] as TableActionOption[]
                                : []),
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
                      {posConfig.habilitaMesas && perms.canTransferOrMergeTables && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setShowMobileTicketActions(false);
                              openAsignarMesaModal();
                            }}
                            className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-zinc-900 flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>{ordenActiva.mesa_numero ? 'Cambiar Mesa' : 'Asignar Mesa'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowMobileTicketActions(false);
                              setTableTransferInitialTab('UNIR');
                              setShowTableTransferModal(true);
                            }}
                            className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-zinc-900 flex items-center gap-1 cursor-pointer"
                          >
                            <Merge className="w-3.5 h-3.5" />
                            <span>Unir Mesa</span>
                          </button>
                        </>
                      )}
                      {ordenActiva.canal_venta !== 'MOSTRADOR_LLEVAR' && perms.canMutateActiveTicket && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileTicketActions(false);
                            void handleDesasignarAMostrador();
                          }}
                          className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-1 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          <span>{ordenActiva.canal_venta === 'DOMICILIO' ? 'Desasignar Domicilio' : 'Desasignar Mesa'}</span>
                        </button>
                      )}
                      {perms.canConvertOrderToDelivery && ordenActiva.canal_venta !== 'DOMICILIO' && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileTicketActions(false);
                            setDomNombre(ordenActiva.cliente_nombre || '');
                            setDomTelefono(ordenActiva.cliente_telefono || '');
                            setDomDireccion(ordenActiva.cliente_direccion || '');
                            setDomModoConversion(true);
                            setShowDomicilioModal(true);
                          }}
                          className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-black/15 text-xs font-bold text-zinc-900 flex items-center gap-1 cursor-pointer"
                        >
                          <Bike className="w-3.5 h-3.5" />
                          <span>Pasar a Domicilio</span>
                        </button>
                      )}
                      {perms.canMutateActiveTicket && (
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
                      )}
                      {perms.canAssignStaffToOrder && (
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
                      )}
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
                      {perms.canMutateActiveTicket && (
                        <button
                          type="button"
                          onClick={() => { setShowMobileTicketActions(false); handleEliminarTicket(); }}
                          disabled={busyAction}
                          className="lg:hidden px-2.5 py-1.5 bg-white/90 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Eliminar Cuenta</span>
                        </button>
                      )}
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
                      groupedItemsActivos.map(({ item: it, isMenuDia, isGroupHeader, menuRole, menuSequence }) => {
                        const isRowSel = selectedItemId === it.id;
                        const parsedGroup = deserializeGroupInstanceFromItem(it);
                        const isGroupConstructing =
                          parsedGroup?.meta.status === 'EN_CONSTRUCCION' &&
                          it.estado_comanda === 'PENDIENTE';
                        const isGroupFocused =
                          Boolean(parsedGroup) &&
                          composerState.activeGroupInstanceId === parsedGroup?.meta.group_instance_id;
                        const isMenuChild = isMenuDia && menuRole !== null && menuRole !== 'PROTEINA';
                        const roleTagLabel =
                          menuRole === 'PRINCIPIO'
                            ? 'Principio'
                            : menuRole === 'SOPA'
                              ? 'Sopa'
                              : menuRole === 'LLEVAR'
                                ? 'Para llevar'
                                : null;
                        return (
                          <div
                            key={`mob-it-${it.id}`}
                            onClick={() => {
                              setSelectedItemId(it.id);
                              setNavZone('TICKET');
                              if (parsedGroup && it.estado_comanda === 'PENDIENTE') {
                                const nextSt = focusGroupInstanceFromTicket(
                                  composerState,
                                  it,
                                  productos
                                );
                                setComposerState(nextSt);
                                setCatFiltro(
                                  nextSt.rootTab === 'MENU_DEL_DIA' ? 'MENÚ DEL DÍA' : 'GRUPOS'
                                );
                              }
                            }}
                            className={`p-3 space-y-2 transition-colors ${
                              isGroupFocused || isRowSel
                                ? 'bg-blue-50/70 border-l-4 border-l-blue-600'
                                : isGroupConstructing || isMenuDia
                                  ? 'bg-amber-50/25 border-l-4 border-l-amber-500'
                                  : 'bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-zinc-900 leading-snug">
                                  {parsedGroup ? (
                                    <span
                                      className={`mr-1.5 px-1.5 py-0.5 border text-[9.5px] font-bold uppercase align-middle ${
                                        isGroupConstructing
                                          ? 'bg-amber-100 border-amber-400 text-amber-900'
                                          : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                      }`}
                                    >
                                      {isGroupConstructing
                                        ? 'EN CONSTRUCCIÓN'
                                        : parsedGroup.meta.es_grupo_menu_dia
                                          ? menuSequence && menuSequence > 1
                                            ? `MENÚ #${menuSequence}`
                                            : 'MENÚ DEL DÍA'
                                          : 'GRUPO'}
                                    </span>
                                  ) : (
                                    isGroupHeader && (
                                      <span className="mr-1.5 px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 text-[9.5px] font-bold uppercase align-middle">
                                        {menuSequence && menuSequence > 1 ? `MENÚ DEL DÍA #${menuSequence}` : 'MENÚ DEL DÍA'}
                                      </span>
                                    )
                                  )}
                                  {isMenuChild && (
                                    <span className="mr-1.5 text-amber-700 font-mono text-xs">
                                      ↳ {roleTagLabel ? `[${roleTagLabel}]` : ''}
                                    </span>
                                  )}
                                  {String(it.nombre_producto || '').replace(/^Menú del Día · /, '')}
                                </div>
                                {parsedGroup && (() => {
                                  const parentProd = catalogById.get(parsedGroup.meta.parent_producto_id);
                                  const selectedIds = new Set(parsedGroup.selections.map((s) => s.grupo_id));
                                  const pendingGroups = isGroupConstructing && parentProd
                                    ? getSortedGroups(parentProd).filter(
                                        (g) => (g.obligatorio || (g.min_selecciones ?? 0) > 0) && !selectedIds.has(g.id)
                                      )
                                    : [];
                                  if (parsedGroup.selections.length === 0 && pendingGroups.length === 0) return null;
                                  return (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {parsedGroup.selections.map((sel) => (
                                        <span
                                          key={`${it.id}-${sel.grupo_id}`}
                                          className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-200 text-[10px] font-medium text-zinc-700"
                                        >
                                          {sel.grupo_nombre}: {sel.opcion_nombre}
                                        </span>
                                      ))}
                                      {pendingGroups.map((pg) => (
                                        <span
                                          key={`${it.id}-pending-${pg.id}`}
                                          className="px-1.5 py-0.5 bg-amber-50 border border-amber-300 text-[10px] font-semibold text-amber-800"
                                        >
                                          {pg.nombre.toUpperCase()}: Pendiente...
                                        </span>
                                      ))}
                                    </div>
                                  );
                                })()}
                                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{formatMoney(it.precio_unitario)} c/u</span>
                                  {posConfig.habilitaComandasCocina && (
                                    <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold border ${it.estado_comanda === 'COMANDADO' ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-zinc-100 text-zinc-700 border-zinc-200'}`}>
                                      {it.estado_comanda}
                                    </span>
                                  )}
                                </div>
                                {(() => {
                                  const manualNote = parsedGroup
                                    ? extractManualNoteFromComanda(it.notas_comanda)
                                    : (it.notas_comanda ?? '').trim();
                                  return manualNote ? (
                                    <div className="mt-1 inline-block px-2 py-0.5 bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-950">
                                      Cocina: {manualNote}
                                    </div>
                                  ) : null;
                                })()}
                              </div>
                              <div className="text-right font-extrabold text-sm tabular-nums text-zinc-950 shrink-0">
                                {formatMoney(it.subtotal)}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!perms.canMutateActiveTicket}
                                  onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, -1); }}
                                  className="w-9 h-9 border border-zinc-300 bg-zinc-50 active:bg-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-zinc-800 cursor-pointer"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="font-mono font-extrabold text-sm tabular-nums text-zinc-950 min-w-[28px] text-center">
                                  {it.cantidad}
                                </span>
                                <button
                                  type="button"
                                  disabled={!perms.canMutateActiveTicket}
                                  onClick={(e) => { e.stopPropagation(); void handleCambiarCantidadItem(it, 1); }}
                                  className="w-9 h-9 border border-zinc-300 bg-zinc-50 active:bg-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-zinc-800 cursor-pointer"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {perms.canMutateActiveTicket && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedItemId(it.id);
                                        setNotaItemTarget(it);
                                        setNotaItemText(
                                          parsedGroup
                                            ? extractManualNoteFromComanda(it.notas_comanda)
                                            : it.notas_comanda || ''
                                        );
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
                                  </>
                                )}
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
                          <th className="py-2.5 px-3 text-center w-20">Cant.</th>
                          <th className="py-2.5 px-3 text-right w-28 border-x border-zinc-200 bg-emerald-50/70">Importe</th>
                          {posConfig.habilitaComandasCocina && <th className="py-2.5 px-3 text-center w-24">Estado</th>}
                          <th className="py-2.5 px-2 text-center w-20">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 text-sm">
                        {itemsActivos.length === 0 ? (
                          <tr>
                            <td colSpan={posConfig.habilitaComandasCocina ? 7 : 6} className="py-24 text-center text-zinc-400">
                              <p className="font-semibold text-base text-zinc-600">Cuenta vacía ({getOrdenTabLabel(ordenActiva)})</p>
                              <p className="text-xs mt-1 text-zinc-500">Escanea un código, escribe un producto arriba o selecciona en el panel táctil.</p>
                            </td>
                          </tr>
                        ) : (
                          groupedItemsActivos.map(({ item: it, isMenuDia, isGroupHeader, menuRole, menuSequence }) => {
                            const isRowSel = selectedItemId === it.id;
                            const parsedGroup = deserializeGroupInstanceFromItem(it);
                            const isGroupConstructing =
                              parsedGroup?.meta.status === 'EN_CONSTRUCCION' &&
                              it.estado_comanda === 'PENDIENTE';
                            const isGroupFocused =
                              Boolean(parsedGroup) &&
                              composerState.activeGroupInstanceId ===
                                parsedGroup?.meta.group_instance_id;
                            const isMenuChild = isMenuDia && menuRole !== null && menuRole !== 'PROTEINA';
                            const roleTagLabel =
                              menuRole === 'PRINCIPIO'
                                ? 'Principio'
                                : menuRole === 'SOPA'
                                  ? 'Sopa'
                                  : menuRole === 'LLEVAR'
                                    ? 'Para llevar'
                                    : null;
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
                                  if (parsedGroup && it.estado_comanda === 'PENDIENTE') {
                                    const nextSt = focusGroupInstanceFromTicket(
                                      composerState,
                                      it,
                                      productos
                                    );
                                    setComposerState(nextSt);
                                    setCatFiltro(
                                      nextSt.rootTab === 'MENU_DEL_DIA' ? 'MENÚ DEL DÍA' : 'GRUPOS'
                                    );
                                  }
                                }}
                                className={`cursor-pointer transition-colors ${
                                  isGroupFocused || isRowSel
                                    ? 'bg-blue-100/80 border-l-4 border-l-blue-600'
                                    : isGroupConstructing || isMenuDia
                                      ? 'bg-amber-50/20 border-l-4 border-l-amber-500 hover:bg-amber-50/40'
                                      : 'hover:bg-zinc-50'
                                }`}
                              >
                                <td className="hidden xl:table-cell py-3 px-3 font-mono text-xs text-zinc-600 border-r border-zinc-200/80 bg-sky-50/45">{it.codigo_producto || '—'}</td>
                                <td className="py-3 px-3 font-semibold text-[15px] text-zinc-900">
                                  <div>
                                    {parsedGroup ? (
                                      <span
                                        className={`mr-1.5 px-1.5 py-0.5 border text-[10px] font-bold uppercase align-middle ${
                                          isGroupConstructing
                                            ? 'bg-amber-100 border-amber-400 text-amber-900'
                                            : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                        }`}
                                      >
                                        {isGroupConstructing
                                          ? 'EN CONSTRUCCIÓN'
                                          : parsedGroup.meta.es_grupo_menu_dia
                                            ? menuSequence && menuSequence > 1
                                              ? `MENÚ #${menuSequence}`
                                              : 'MENÚ DEL DÍA'
                                            : 'GRUPO'}
                                      </span>
                                    ) : (
                                      isGroupHeader && (
                                        <span className="mr-1.5 px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold uppercase align-middle">
                                          {menuSequence && menuSequence > 1 ? `MENÚ DEL DÍA #${menuSequence}` : 'MENÚ DEL DÍA'}
                                        </span>
                                      )
                                    )}
                                    {isMenuChild && (
                                      <span className="mr-1.5 text-amber-700 font-mono text-xs">
                                        ↳ {roleTagLabel ? `[${roleTagLabel}]` : ''}
                                      </span>
                                    )}
                                    {String(it.nombre_producto || '').replace(/^Menú del Día · /, '')}
                                  </div>
                                  {parsedGroup && (() => {
                                    const parentProd = catalogById.get(parsedGroup.meta.parent_producto_id);
                                    const selectedIds = new Set(parsedGroup.selections.map((s) => s.grupo_id));
                                    const pendingGroups = isGroupConstructing && parentProd
                                      ? getSortedGroups(parentProd).filter(
                                          (g) => (g.obligatorio || (g.min_selecciones ?? 0) > 0) && !selectedIds.has(g.id)
                                        )
                                      : [];
                                    if (parsedGroup.selections.length === 0 && pendingGroups.length === 0) return null;
                                    return (
                                      <div className="flex flex-wrap gap-1 mt-1">
                                        {parsedGroup.selections.map((sel) => (
                                          <span
                                            key={`${it.id}-${sel.grupo_id}`}
                                            className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-200 text-[10.5px] font-medium text-zinc-700"
                                          >
                                            {sel.grupo_nombre}: {sel.opcion_nombre}
                                          </span>
                                        ))}
                                        {pendingGroups.map((pg) => (
                                          <span
                                            key={`${it.id}-pending-${pg.id}`}
                                            className="px-1.5 py-0.5 bg-amber-50 border border-amber-300 text-[10.5px] font-semibold text-amber-800"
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
                                      <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100/90 border border-amber-300 text-xs font-semibold text-amber-950">
                                        Cocina: {manualNote}
                                      </div>
                                    ) : null;
                                  })()}
                                </td>
                                <td className="py-3 px-3 text-right font-semibold tabular-nums text-zinc-700">{formatMoney(it.precio_unitario)}</td>
                                <td className="py-3 px-3 text-center">
                                  <span className="font-extrabold text-base tabular-nums text-zinc-950">{it.cantidad}</span>
                                </td>
                                <td className="py-3 px-3 text-right font-extrabold text-[15px] tabular-nums text-zinc-950 border-x border-zinc-200/80 bg-emerald-50/50">{formatMoney(it.subtotal)}</td>
                                {posConfig.habilitaComandasCocina && (
                                  <td className="py-3 px-3 text-center">
                                    <span className={`px-2 py-0.5 text-[11px] font-bold border ${it.estado_comanda === 'COMANDADO' ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-zinc-100 text-zinc-700 border-zinc-200'}`}>
                                      {it.estado_comanda}
                                    </span>
                                  </td>
                                )}
                                <td className="py-3 px-2 text-center">
                                  {perms.canMutateActiveTicket ? (
                                    <div className="flex items-center justify-center gap-1">
                                      <button
                                        type="button"
                                        title="Ingresa solicitudes para cocina"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSelectedItemId(it.id);
                                          setNotaItemTarget(it);
                                          setNotaItemText(
                                            parsedGroup
                                              ? extractManualNoteFromComanda(it.notas_comanda)
                                              : it.notas_comanda || ''
                                          );
                                        }}
                                        className="p-2 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 cursor-pointer"
                                      >
                                        <Pencil className="w-4 h-4" />
                                      </button>
                                      <button onClick={(e) => { e.stopPropagation(); void handleAnularItem(it); }} className="p-2 text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer">
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-[10px] font-mono text-zinc-400 uppercase">—</span>
                                  )}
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
                  <p className="font-semibold text-zinc-700">
                    {isComanderoMode
                      ? 'No tienes tickets abiertos en este momento'
                      : 'No hay cuentas abiertas'}
                  </p>
                  <p className="text-xs text-zinc-500 mt-1">
                    {isComanderoMode
                      ? 'Abre una mesa libre desde F2 Mesas o crea un nuevo ticket propio.'
                      : 'Crea una venta nueva o selecciona una mesa.'}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 mt-3">
                    {posConfig.habilitaMesas && (
                      <button onClick={() => setActiveTab('MESAS')} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer">
                        F2 Mesas
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setExplicitForeignPreviewOrderId(null);
                        handleNuevaVentaMostrador();
                      }}
                      className="px-4 py-2 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-semibold text-xs cursor-pointer"
                    >
                      + Nuevo Ticket
                    </button>
                  </div>
                </div>
              )}
            </div>

            {touchMode && (
              <div className={`${mobilePosPane === 'CATALOG' ? 'flex' : 'hidden lg:flex'} w-full lg:w-[44%] xl:w-[40%] lg:max-w-[520px] lg:min-w-[340px] bg-zinc-50 flex-col min-h-0 overflow-hidden`}>
                {!perms.canMutateActiveTicket ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3 bg-amber-50/70 border-l border-amber-200">
                    <div className="text-sm font-extrabold uppercase tracking-wide text-amber-950">
                      Solo Lectura
                    </div>
                    <p className="text-xs text-amber-900 max-w-xs">
                      Esta cuenta pertenece a {ordenActiva?.mesero_nombre || 'otro mesero'}. No se pueden agregar ni modificar productos desde esta vista.
                    </p>
                    <button
                      type="button"
                      onClick={handleCloseForeignPreview}
                      className="px-4 py-2 rounded-md bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold cursor-pointer"
                    >
                      Cerrar vista
                    </button>
                  </div>
                ) : (
                <>
                <div className="p-2 border-b border-zinc-200 bg-white overflow-x-auto eliana-touch-scroll shrink-0">
                  <div className="inline-flex min-w-full items-center border border-zinc-300 divide-x divide-zinc-300 bg-white">
                    {categoriasProductos.map((c, cIdx) => {
                      const isCatActive = catFiltro === c;
                      const isCatFocused = navZone === 'CATEGORIES' && isCatActive;
                      const isTabDisabled = isRootTabLocked && !isCatActive;
                      return (
                        <button
                          key={c}
                          ref={(el) => {
                            categoryBtnRefs.current[cIdx] = el;
                          }}
                          disabled={isTabDisabled}
                          aria-disabled={isTabDisabled}
                          onClick={() => selectCategoryTabRef.current?.(c)}
                          className={`flex-1 h-9 lg:h-8 px-3 font-mono text-[10px] font-bold uppercase tracking-[0.06em] whitespace-nowrap transition-colors focus:outline-none ${
                            isTabDisabled
                              ? 'bg-zinc-100 text-zinc-400 opacity-40 pointer-events-none cursor-not-allowed'
                              : isCatActive
                                ? isCatFocused
                                  ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#2563EB] cursor-pointer'
                                  : 'bg-zinc-900 text-white cursor-pointer'
                                : 'bg-white text-zinc-700 hover:bg-zinc-100 cursor-pointer'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {(catFiltro === 'MENÚ DEL DÍA' || (catFiltro === 'GRUPOS' && Boolean(activeGroupProduct))) ? (
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                    {activeGroupProduct && activeDynamicGroups.length > 0 ? (
                      <PosMenuDelDiaInline
                        productos={productos}
                        showSearchInput={false}
                        externalQuery={captureInput}
                        groupProduct={activeGroupProduct}
                        activeCategoryId={activeDynamicGroup?.id ?? null}
                        onCategoryStepChange={handleCategoryStepChange}
                        selectionsByGroupId={activeGroupSelectionsMap}
                        activeGroupInstanceId={composerState.activeGroupInstanceId}
                        activeInstanceLabel={activeGroupInstanceLabel}
                        accumulatedPrice={activeGroupAccumulatedPrice}
                        onSelectGroupOption={handleSelectGroupOption}
                        onFinalizeGroup={handleFinalizeActiveGroup}
                        canFinalizeGroup={canFinalizeActiveGroup}
                        showBackToGroups={catFiltro === 'GRUPOS'}
                        onBackToGroups={() => {
                          backToGroupsRootRef.current?.();
                        }}
                        onReset={handleResetGroupComposer}
                        isStepBarFocused={navZone === 'MENU_STEPS'}
                        isGridFocused={navZone === 'PRODUCTS'}
                        focusedItemIndex={focusedProductIndex}
                        itemBtnRefs={menuDiaCardRefs}
                        onItemFocusChange={(idx) => {
                          setFocusedProductIndex(idx);
                          setNavZone('PRODUCTS');
                        }}
                        onSelectProduct={(p) => {
                          setNavZone('PRODUCTS');
                          handlePickMenuDiaProduct(p);
                        }}
                      />
                    ) : (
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
                        opcionesPrincipioDetalle={posConfig.opcionesPrincipioDetalleMenu}
                        opcionesSopa={posConfig.opcionesSopaMenu}
                        onSelectProduct={(p) => {
                          setNavZone('PRODUCTS');
                          handlePickMenuDiaProduct(p);
                        }}
                      />
                    )}
                  </div>
                ) : catFiltro === 'GRUPOS' ? (
                  <div className="flex-1 overflow-y-auto p-2 sm:p-2.5">
                    {groupParentProducts.length === 0 ? (
                      <div className="py-12 text-center text-xs text-zinc-400">
                        No hay platos configurados en GRUPOS.
                      </div>
                    ) : (
                      <div className="border-t border-l border-zinc-300 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                        {groupParentProducts.map((p, pIdx) => {
                          const isProdFocused = navZone === 'PRODUCTS' && focusedProductIndex === pIdx;
                          const stepCount = p.grupos_compuesto?.length ?? 0;
                          return (
                            <button
                              key={p.id}
                              ref={(el) => {
                                menuDiaCardRefs.current[pIdx] = el;
                              }}
                              onClick={() => {
                                setFocusedProductIndex(pIdx);
                                setNavZone('PRODUCTS');
                                openCompoundProductInGroups(p);
                              }}
                              className={`p-2.5 sm:p-3 border-r border-b border-zinc-300 text-left flex flex-col justify-between min-h-[82px] cursor-pointer transition-colors ${
                                isProdFocused
                                  ? 'bg-blue-50/70 shadow-[inset_0_0_0_2px_#2563EB]'
                                  : 'bg-white hover:bg-zinc-50 active:bg-zinc-100'
                              }`}
                            >
                              <div>
                                <span className="font-semibold text-xs text-zinc-900 leading-snug line-clamp-2">{p.nombre}</span>
                                <span className="inline-block mt-1 px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono text-[9.5px] font-bold">
                                  {stepCount} {stepCount === 1 ? 'paso' : 'pasos'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between mt-2 gap-1">
                                <span className="text-[10px] font-mono text-zinc-400 truncate">{p.codigo}</span>
                                <span className="text-xs font-mono font-bold tabular-nums text-zinc-900 bg-zinc-100 px-1.5 py-0.5 border border-zinc-200">{formatMoney(p.precio_total)}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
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
                            if (p.es_compuesto && (p.grupos_compuesto?.length ?? 0) > 0) {
                              openCompoundProductInGroups(p);
                            } else {
                              void handleAgregarProducto(p, 1);
                            }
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
                </>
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
                onClick={() => void requestEnviarComanda(false)}
                disabled={!ordenActiva || itemsActivos.length === 0 || busyAction || !perms.canMutateActiveTicket}
                className="h-11 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ChefHat className="w-4 h-4" />
                <span>{perms.isReadOnlyTicketView ? 'Solo Lectura' : 'Comandar'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void requestAbrirModalCobro()}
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
                    {!perms.isComandero && (
                      <button onClick={() => void requestEnviarComanda(false)} disabled={!ordenActiva || busyAction} className="px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-40 text-xs font-bold text-zinc-700 flex items-center gap-1.5 cursor-pointer">
                        <ChefHat className="w-3.5 h-3.5 text-zinc-600" />
                        {showButtonShortcuts && (
                          <span className="eliana-kbd px-1 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-[10px] font-mono font-bold text-zinc-600">
                            F6
                          </span>
                        )}
                        <span>Comandar</span>
                      </button>
                    )}
                    <button
                      onClick={() => void handleImprimirPrecuenta()}
                      disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}
                      className="px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 text-xs font-bold text-indigo-900 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5 text-indigo-700" />
                      <span>Precuenta</span>
                      {showButtonShortcuts && (
                        <span className="eliana-kbd px-1 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-mono font-bold text-indigo-700">
                          ALT+P
                        </span>
                      )}
                    </button>
                  </>
                )}
                {perms.canMutateActiveTicket && (
                  <button onClick={handleEliminarTicket} disabled={!ordenActiva || busyAction} className="px-2.5 py-1 rounded-md border border-zinc-300 bg-white hover:bg-red-50 hover:border-red-300 disabled:opacity-40 text-xs font-semibold text-red-700 flex items-center gap-1.5 cursor-pointer">
                    <span>Eliminar</span>
                    {showButtonShortcuts && (
                      <span className="eliana-kbd px-1 py-0.5 rounded bg-red-50 border border-red-200 text-[10px] font-mono font-semibold text-red-600">
                        SHIFT+DEL
                      </span>
                    )}
                  </button>
                )}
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
                  onClick={() => void requestEnviarComanda(false)}
                  disabled={!ordenActiva || itemsActivos.length === 0 || busyAction || isForeignComanderoOrder}
                  className="px-6 py-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-base flex items-center gap-2 cursor-pointer"
                >
                  <ChefHat className="w-5 h-5" />
                  {showButtonShortcuts && (
                    <span className="eliana-kbd px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-xs font-mono">F6</span>
                  )}
                  <span>{isForeignComanderoOrder ? 'Solo Lectura' : 'Enviar Comanda'}</span>
                </button>
              ) : (
                <button onClick={() => void requestAbrirModalCobro()} disabled={!ordenActiva || itemsActivos.length === 0 || busyAction} className="px-6 py-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-base flex items-center gap-2 cursor-pointer">
                  <CreditCard className="w-5 h-5" />
                  {showButtonShortcuts && (
                    <span className="eliana-kbd px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-xs font-mono">F12</span>
                  )}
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
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative flex items-center h-9 sm:h-8 w-[108px] sm:w-[124px] border border-zinc-300 bg-white">
                <Search className="w-3.5 h-3.5 ml-2 text-zinc-400 shrink-0" />
                <input
                  ref={mesaSearchInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={mesaQuery}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '');
                    lastMesaDigitAtRef.current = digits ? Date.now() : 0;
                    setMesaQuery(digits);
                    if (digits) resolveAndFocusMesaQuery(digits);
                  }}
                  placeholder="Mesa #"
                  aria-label="Buscar mesa por número"
                  className="w-full h-full bg-transparent px-1.5 pr-6 font-mono text-[11px] font-bold text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                />
                {mesaQuery && (
                  <button
                    type="button"
                    onClick={() => mesaQueryClearRef.current?.()}
                    aria-label="Limpiar búsqueda de mesa"
                    className="absolute right-1 p-0.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <button
                ref={ventaMostradorBtnRef}
                onClick={handleNuevaVentaMostrador}
                className="h-9 sm:h-8 px-4 bg-blue-600 hover:bg-blue-700 text-white font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" /> {perms.isComandero ? 'Pedido Para Llevar' : 'Venta Mostrador / Para Llevar'}
              </button>
            </div>
          </div>

          {isComanderoMode && (
            <div className="flex items-center gap-1.5 overflow-x-auto eliana-touch-scroll mb-3">
              {COMANDERO_TABLE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setComanderoTableFilter(f.id);
                    setFocusedMesaIndex(0);
                  }}
                  className={`h-8 px-3 border font-mono text-[10px] font-bold uppercase whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    comanderoTableFilter === f.id
                      ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                      : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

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
                    {!isComanderoMode && m.orden_activa_id && filteredHiddenOrderIds.has(m.orden_activa_id) && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 text-[9px] font-bold">
                        Oculto en vista
                      </span>
                    )}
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
                      {perms.canManageManualTableState && (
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
                      )}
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
              intentStoreRef.current?.recordOrderPatch(ordenId, { estado_cocina: nextEstado });
              setOrdenes((prev) =>
                prev.map((o) => (o.id === ordenId ? { ...o, estado_cocina: nextEstado } : o))
              );
              try {
                await runQueuedOrderMutation({
                  orderKey: ordenId,
                  actionName: 'ACTUALIZAR_ESTADO_COCINA',
                  execute: (resolvedOrderId) =>
                    executePosAction('ACTUALIZAR_ESTADO_COCINA', {
                      orden_id: resolvedOrderId,
                      estado_cocina: nextEstado,
                    }),
                  onDefinitive4xxRollback: () => {
                    intentStoreRef.current?.rollbackIntentOn4xx({ orderId: ordenId });
                    void fetchPosState('live');
                  },
                });
              } catch (err: unknown) {
                notify('err', err instanceof Error ? err.message : 'Error actualizando cocina');
              }
            }}
          />
        </div>
      )}

      {activeTab === 'DOMICILIOS' && perms.canManageCounterAndDelivery && (
        <div className="flex-1 flex flex-col p-4 overflow-y-auto space-y-4 bg-zinc-100">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">Despacho de Domicilios</h2>
              <p className="text-xs text-zinc-500">
                Enter: Nuevo Domicilio · ↑↓←→: navegar domicilios · Enter en tarjeta: abrir ticket
              </p>
            </div>
            <button
              onClick={() => {
                setDomNombre('');
                setDomTelefono('');
                setDomDireccion('');
                setDomCostoEnvio(0);
                setDomRepartidor('');
                setDomModoConversion(false);
                setDomModoEdicion(false);
                setShowDomicilioModal(true);
              }}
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
                      {dom.estado !== 'FACTURADA' &&
                      dom.estado !== 'ANULADA' &&
                      dom.estado !== 'DEVUELTA' &&
                      dom.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR' ? (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-500 text-white uppercase tracking-tight">
                          CONTRAENTREGA · POR COBRAR
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700">{dom.estado_domicilio || dom.estado}</span>
                      )}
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
                    {dom.estado !== 'FACTURADA' && dom.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            activeOrdenIdSyncRef.current = dom.id;
                            setOrdenActivaId(dom.id);
                            setActiveTab('VENTAS');
                            setShowCobroModal(true);
                          }}
                          className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Liquidar Pago (F12)
                        </button>
                        <button
                          type="button"
                          onClick={() => printComprobanteDomicilio(dom)}
                          className="px-2.5 py-1 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold cursor-pointer"
                        >
                          Reimprimir Guía
                        </button>
                      </>
                    )}
                    {dom.estado !== 'FACTURADA' && (
                      <button onClick={() => { setOrdenActivaId(dom.id); setActiveTab('VENTAS'); }} className="px-2.5 py-1 rounded bg-zinc-900 text-white text-xs font-semibold cursor-pointer">Abrir (F1)</button>
                    )}
                    {dom.estado_domicilio === 'EN_PREPARACION' && (
                      <button
                        onClick={async () => {
                          intentStoreRef.current?.recordOrderPatch(dom.id, { estado_domicilio: 'EN_RUTA' });
                          setOrdenes((prev) =>
                            prev.map((o) => (o.id === dom.id ? { ...o, estado_domicilio: 'EN_RUTA' } : o))
                          );
                          await runQueuedOrderMutation({
                            orderKey: dom.id,
                            actionName: 'ACTUALIZAR_ESTADO_DOMICILIO',
                            execute: (resolvedOrderId) =>
                              executePosAction('ACTUALIZAR_ESTADO_DOMICILIO', {
                                orden_id: resolvedOrderId,
                                estado_domicilio: 'EN_RUTA',
                              }),
                            onDefinitive4xxRollback: () => {
                              intentStoreRef.current?.rollbackIntentOn4xx({ orderId: dom.id });
                              void fetchPosState('live');
                            },
                          });
                        }}
                        className="px-2.5 py-1 rounded bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold cursor-pointer"
                      >
                        En Ruta
                      </button>
                    )}
                    {dom.estado_domicilio === 'EN_RUTA' && (
                      <button
                        onClick={async () => {
                          intentStoreRef.current?.recordOrderPatch(dom.id, { estado_domicilio: 'ENTREGADO' });
                          setOrdenes((prev) =>
                            prev.map((o) => (o.id === dom.id ? { ...o, estado_domicilio: 'ENTREGADO' } : o))
                          );
                          await runQueuedOrderMutation({
                            orderKey: dom.id,
                            actionName: 'ACTUALIZAR_ESTADO_DOMICILIO',
                            execute: (resolvedOrderId) =>
                              executePosAction('ACTUALIZAR_ESTADO_DOMICILIO', {
                                orden_id: resolvedOrderId,
                                estado_domicilio: 'ENTREGADO',
                              }),
                            onDefinitive4xxRollback: () => {
                              intentStoreRef.current?.rollbackIntentOn4xx({ orderId: dom.id });
                              void fetchPosState('live');
                            },
                          });
                        }}
                        className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        Entregado
                      </button>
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
          isOnline={isOnline}
          onTomarPedidoEnCaja={async (ped) => {
            setBusyAction(true);
            try {
              const res = await runQueuedOrderMutation({
                orderKey: `crm:${ped.id}`,
                actionName: 'TOMAR_PEDIDO_CRM_EN_CAJA',
                execute: () =>
                  executePosAction('TOMAR_PEDIDO_CRM_EN_CAJA', {
                    pedido_id: ped.id,
                  }),
              });
              if (res?.orden?.id) {
                const newOrd = { ...(res.orden as PosOrden), items: (res.items as PosOrdenItem[]) || [] };
                intentStoreRef.current?.recordPendingCreatedOrder(newOrd);
                markSessionCreatedOrderId(newOrd.id);
                intentStoreRef.current?.registerIdAlias(`crm:${ped.id}`, newOrd.id, 'ORDER');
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
          insumosCatalogo={insumosCatalogo}
          canEditProducts={canEditProducts}
          busyAction={busyAction}
          onMenuOptionsSynced={setPosConfig}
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
              const res = await executePosAction('GUARDAR_PRODUCTO_POS', payload);
              if (isOnline && !res?.lan && !res?.offline) {
                const savedProd = res?.producto as ProductoVenta | undefined;
                if (savedProd?.id) {
                  const nextProds = [
                    savedProd,
                    ...productos.filter((p) => p.id !== savedProd.id),
                  ];
                  pushHotCatalogMirrorToLan({ productos: nextProds });
                }
              }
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
          canAdjustInventory={perms.canAdjustInventoryStock}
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
        <div className="flex-1 min-h-0 flex flex-col">
          {resumedOrphanDate && (
            <div className="shrink-0 px-4 py-2 bg-amber-50 border-b border-amber-300 text-amber-950 text-xs font-bold flex items-center justify-between gap-2">
              <span>
                Cerrando turno pendiente del {resumedOrphanDate} — Al completar el Corte Z volverás a la apertura de hoy.
              </span>
              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-amber-200/80 text-amber-950">
                Modo regularización
              </span>
            </div>
          )}
        <PosCashCutView
          config={posConfig}
          cajaNombre={cajaNombre}
          cajeroNombre={cajeroNombre}
          onOpenDrawerForCount={async () => {
            await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
          }}
          canViewAllCajas={perms.canViewAllCashRegistersInCut}
          mesasAbiertasCount={mesas.filter((m) => m.estado !== 'LIBRE').length}
          sesionActiva={sesionActiva}
          resumenDia={resumenDia}
          consolidadoDia={consolidadoDiaVivo}
          sesionesHoy={sesionesHoy}
          salidasDiaCaja={salidasDiaCaja}
          abonosEfectivoHoy={abonosEfectivoHoy}
          abonosDatafonoHoy={abonosDatafonoHoy}
          abonosTransferenciaHoy={abonosTransferenciaHoy}
          entradasEfectivoHoy={entradasEfectivoHoy}
          devolucionesEfectivoHoy={devolucionesEfectivoHoy}
          corteDepartamentos={corteDepartamentos}
          flujoEfectivoDetallado={flujoEfectivoDetallado}
          consumosInternosHoy={consumosInternosHoy}
          eventosTurno={eventosTurno}
          ordenesTurno={ordenesFacturadasHoy}
          domiciliosAbiertos={ordenesAbiertas}
          busyAction={busyAction}
          operarios={operarios}
          effectiveLanHost={effectiveLanHost}
          cajasCatalog={cajasCatalogo}
          empresaHeader={{
            nombreComercial:
              empresaConfigRef.current?.nombre_comercial ||
              empresaConfigRef.current?.razon_social ||
              'ELIANA POS',
            razonSocial: empresaConfigRef.current?.razon_social,
            nit: empresaConfigRef.current?.nit,
            regimen: empresaConfigRef.current?.lema_fiscal,
          }}
          fechaJornada={resumedOrphanDate || getColombiaDateStr()}
          creditosMovsHoy={abonosCreditoHoy}
          devolucionesDiaHoy={devolucionesDia as unknown as Array<Record<string, unknown>>}
          onExecuteCierre={async (tipo, contado, obs, datafonosContados, transfContadas) => {
            setBusyAction(true);
            try {
              const datDeclared = Number(datafonosContados ?? 0);
              const trfDeclared = Number(transfContadas ?? 0);
              const activeSesSnapshot = sesionActiva;
              const fechaCierre = resumedOrphanDateRef.current || getColombiaDateStr();
              const closeKind: 'X' | 'Z' = tipo === 'CIERRE_TOTAL_CAJA' ? 'Z' : 'X';
              const esPrincipalSnap = Boolean(
                boundCaja?.es_principal || posConfig.rolTerminal === 'PRINCIPAL'
              );
              const scopedOrdenesSnap = ordenesFacturadasHoy.filter((o) => {
                if (o.metodo_pago === 'CONSUMO_INTERNO') return false;
                const sid = (o as unknown as { sesion_caja_id?: string | null }).sesion_caja_id;
                if (activeSesSnapshot?.id && sid) return sid === activeSesSnapshot.id;
                return String(o.caja_nombre || '').toLowerCase() === cajaNombre.toLowerCase();
              });
              const baseInicialSnap = Number(
                activeSesSnapshot?.base_inicial ?? activeSesSnapshot?.efectivo_inicial ?? 0
              );
              const arqueoPre = computeChannelArqueoSummary({
                estadoSesion: closeKind === 'Z' ? 'CERRADA_TOTAL' : 'CERRADA_PARCIAL',
                baseInicial: baseInicialSnap,
                ventasEfectivo: Number(resumenDia.totalEfectivo || 0),
                ventasDatafono: Number(resumenDia.totalDatafono || 0),
                ventasTransferencia: Number(resumenDia.totalTransferencia || 0),
                ventasCredito: Number(resumenDia.totalCredito || 0),
                abonosEfectivo: Number(abonosEfectivoHoy || 0),
                abonosDatafono: Number(abonosDatafonoHoy || 0),
                abonosTransferencia: Number(abonosTransferenciaHoy || 0),
                entradasEfectivoF7: Number(entradasEfectivoHoy || 0),
                salidasEfectivoF8: Number(salidasDiaCaja || 0),
                devolucionesEfectivo: Number(devolucionesEfectivoHoy || 0),
                totalPropinas: Number(resumenDia.totalPropinas || 0),
                efectivoDeclarado: Number(contado || 0),
                datafonoDeclarado: datDeclared,
                transferenciaDeclarada: trfDeclared,
              });
              let baseGrav8 = 0;
              let impo8 = 0;
              let excl0 = 0;
              let prop0 = 0;
              if (scopedOrdenesSnap.length > 0) {
                for (const o of scopedOrdenesSnap) {
                  const brk = calcularDiscriminacionImpoconsumo({
                    items: (o.items || [])
                      .filter((it) => it.estado_comanda !== 'ANULADO')
                      .map((it) => ({
                        subtotal: Number(it.subtotal || 0),
                        tarifaImpoconsumo: it.tarifa_impuesto ?? 8,
                      })),
                    descuento: Number(o.descuento || 0),
                    costoDomicilio: Number(o.costo_domicilio || 0),
                    propina: Number(o.propina || 0),
                  });
                  baseGrav8 += brk.baseGravable8;
                  impo8 += brk.impoconsumo8;
                  excl0 += brk.excluido0;
                  prop0 += brk.propina0;
                }
              } else {
                const tv = arqueoPre.totalVendido;
                baseGrav8 = Math.round(tv / 1.08);
                impo8 = Math.max(0, tv - baseGrav8);
                prop0 = Math.round(Number(resumenDia.totalPropinas || 0));
              }
              const sealedReceipt: SealedTurnoCloseReceipt = {
                sesionId: String(activeSesSnapshot?.id || ''),
                fecha: fechaCierre,
                closeKind,
                cajaId: boundCaja?.id || null,
                cajaNombre,
                esCajaPrincipal: esPrincipalSnap,
                numeroTurno: Number(activeSesSnapshot?.numero_turno || 1),
                cajeroNombre: activeSesSnapshot?.cajero_nombre || cajeroNombre,
                horaApertura: activeSesSnapshot?.hora_apertura || null,
                horaCierre: new Date().toISOString(),
                cantidadFacturas: Number(resumenDia.cantidadFacturas || scopedOrdenesSnap.length),
                cantidadAnuladas: eventosTurno.filter(
                  (ev) =>
                    ev.tipo_alerta === 'ANULACION_ORDEN_COMPLETA' ||
                    ev.tipo_alerta === 'ITEM_BORRADO_POST_COMANDA'
                ).length,
                entradasEfectivoF7: Number(entradasEfectivoHoy || 0),
                salidasEfectivoF8: Number(salidasDiaCaja || 0),
                devolucionesEfectivo: Number(devolucionesEfectivoHoy || 0),
                ventasEfectivo: Number(resumenDia.totalEfectivo || 0),
                ventasDatafono: Number(resumenDia.totalDatafono || 0),
                ventasTransferencia: Number(resumenDia.totalTransferencia || 0),
                ventasCredito: Number(resumenDia.totalCredito || 0),
                abonosEfectivo: Number(abonosEfectivoHoy || 0),
                abonosDatafono: Number(abonosDatafonoHoy || 0),
                abonosTransferencia: Number(abonosTransferenciaHoy || 0),
                propinasTotal: Number(resumenDia.totalPropinas || 0),
                consumosInternosTotal: consumosInternosHoy.reduce(
                  (a, b) => a + Number(b.gran_total || 0),
                  0
                ),
                arqueo: arqueoPre,
                fiscalDian: {
                  baseGravable8: baseGrav8,
                  impoconsumo8: impo8,
                  excluido0: excl0,
                  propina0: prop0,
                  totalVentasGravadasMasExcluidas: baseGrav8 + impo8 + excl0,
                },
                observaciones: String(obs || '').trim(),
              };

              const res = await executePosAction(tipo, {
                sesion_id: sesionActiva?.id,
                efectivo_contado: contado,
                datafonos_contados: datDeclared,
                transferencias_contadas: trfDeclared,
                observaciones: obs,
              });
              if (tipo === 'CIERRE_PARCIAL_TURNO') {
                setForceBlankCashierAfterCut(true);
              }
              if (res?.lan || res?.offline || !isOnline) {
                void exportLocalBackupNow().catch(() => {});
              }
              const isLocalCierre =
                Boolean(res?.lan) ||
                Boolean(res?.offline) ||
                !isOnline ||
                lanConnected ||
                getPosCloudCircuitState().isOpen;
              const wasResumingOrphan = Boolean(resumedOrphanDateRef.current);
              if (tipo === 'CIERRE_TOTAL_CAJA' && wasResumingOrphan) {
                resumedOrphanDateRef.current = null;
                setResumedOrphanDate(null);
                setOrphanSesionActiva(null);
                setSesionActiva(null);
              }
              const refreshFecha = getColombiaDateStr();
              const targetFechaForRefresh =
                wasResumingOrphan && tipo === 'CIERRE_TOTAL_CAJA'
                  ? refreshFecha
                  : resumedOrphanDateRef.current || refreshFecha;

              let updatedSesionesForZ: Array<Record<string, unknown>> = sesionesHoy.map((s) =>
                activeSesSnapshot?.id && s.id === activeSesSnapshot.id
                  ? {
                      ...s,
                      estado: closeKind === 'Z' ? 'CERRADA_TOTAL' : 'CERRADA_PARCIAL',
                      tipo_cierre: closeKind === 'Z' ? 'TOTAL' : 'PARCIAL',
                      efectivo_cierre: contado,
                      valor_datafonos: datDeclared,
                      valor_otros_medios: trfDeclared,
                      observaciones: obs,
                    }
                  : (s as unknown as Record<string, unknown>)
              );

              if (isLocalCierre) {
                const freshLan = await lanGetState(
                  effectiveLanHost,
                  cajaNombre,
                  undefined,
                  targetFechaForRefresh
                );
                if (freshLan) {
                  if (Array.isArray((freshLan as { sesionesHoy?: unknown[] }).sesionesHoy)) {
                    updatedSesionesForZ = (freshLan as { sesionesHoy: Array<Record<string, unknown>> }).sesionesHoy;
                  }
                  applyPosPayload(freshLan, Date.now(), { persistSnapshot: true, scope: 'lan' });
                }
              } else {
                await fetchPosState('full', {
                  force: true,
                  fechaOverride: targetFechaForRefresh,
                });
              }

              const nextDailyZStatus = evaluateDailyZGeneralStatus({
                fecha: fechaCierre,
                cajasCatalog: cajasCatalogo.map((c) => ({
                  id: c.id,
                  nombre: c.nombre,
                  tipo_terminal: c.tipo_terminal,
                  es_principal: c.es_principal,
                  turno_abierto:
                    c.id === boundCaja?.id ? false : Boolean(c.turno_abierto),
                })),
                sesionesHoy: updatedSesionesForZ,
                ordenesHoy: ordenesFacturadasHoy as unknown as Array<Record<string, unknown>>,
                salidasCaja: [],
                devolucionesDia: devolucionesDia as unknown as Array<Record<string, unknown>>,
                alertas: eventosTurno as unknown as Array<Record<string, unknown>>,
                creditosMovs: abonosCreditoHoy,
              });

              // Conserva el comprobante sellado sobre PosOpenShiftGate (cero expulsión abrupta)
              setSealedCloseReceipt(sealedReceipt);
              setSealedCloseDailyZStatus(nextDailyZStatus);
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
        </div>
      )}

      {/* ==================== MODAL F12: COBRAR O CONSUMO INTERNO ==================== */}
      {showCobroModal && ordenActiva && perms.canChargeAndInvoiceF12 && (
        <PosCheckoutModal
          ordenActiva={ordenActiva}
          itemsActivos={itemsActivos}
          subcuentasFacturadas={subcuentasFacturadasActiva}
          productos={productos}
          operarios={operarios}
          creditosClientes={creditosClientes}
          clientes={clientesDomicilioCache}
          preselectedCreditClient={preselectedCreditClient}
          checkoutDraft={pendingCheckoutReturnDraft}
          onNavigateCreateClientForCheckout={({ initialQuery, checkoutDraft }) =>
            openCreateClientInModule({
              initialQuery,
              returnTo: 'VENTAS',
              checkoutDraft,
            })
          }
          onClearPreselectedCreditClient={() => setPreselectedCreditClient(null)}
          habilitaPropinas={posConfig.habilitaPropinas}
          busyAction={busyAction}
          hasPendingKitchenItems={
            posConfig.habilitaComandasCocina &&
            pendingKitchenItems.length > 0
          }
          pendingKitchenCount={pendingKitchenItems.length}
          isUncommandedModalOpen={showUncommandedComandaModal}
          onRequestSendComandaBeforePay={() => setShowUncommandedComandaModal(true)}
          onClose={() => {
            setPendingCheckoutReturnDraft(null);
            setPreselectedCreditClient(null);
            cerrarModalCobro();
          }}
          onConfirmarCobroSubcuenta={async (payload) => {
            const ok = await handleConfirmarCobroSubcuenta(payload);
            if (ok) {
              setPendingCheckoutReturnDraft(null);
              setPreselectedCreditClient(null);
            }
            return ok;
          }}
          onConfirmarCobro={async (payload) => {
            await handleConfirmarCobro(payload);
            setPendingCheckoutReturnDraft(null);
            setPreselectedCreditClient(null);
          }}
        />
      )}

      {/* Modal Asignar Cliente / Personal (Inteligente: Teléfono opcional primero + Nombre + Creación rápida) */}
      {showAsignarClienteModal && (
        <PosAssignClientModal
          clientes={clientesDomicilioCache}
          initialNombre={asignarNombre}
          initialTelefono={asignarTel}
          busyAction={busyAction}
          notify={notify}
          onAssign={handleAsignarClienteValores}
          onRequestCreateClient={(initialQuery) =>
            openCreateClientInModule({ initialQuery, returnTo: 'TICKET' })
          }
          onClose={() => {
            setShowAsignarClienteModal(false);
            focusCapture();
          }}
        />
      )}

      {/* Modal Confirmación Cancelar Ticket (Shift + Supr) */}
      {showCancelarTicketModal && ordenActiva && (() => {
        const orderHasCommanded = (ordenActiva.items || []).some(
          (i) => i.estado_comanda !== 'PENDIENTE' && i.estado_comanda !== 'ANULADO'
        );
        if (orderHasCommanded) {
          return (
            <PosCancelCommandedItemModal
              mode="ORDER"
              orden={ordenActiva}
              busyAction={busyAction}
              errorMsg={cancelCommandedError}
              isComanderoMode={isComanderoMode}
              politicaAnulacionComandados={posConfig.politicaAnulacionComandados}
              rolTerminal={posConfig.rolTerminal}
              permitirAnulacionAuditoriaEnSecundaria={posConfig.permitirAnulacionAuditoriaEnSecundaria}
              onConfirmCancel={async (params) => {
                await handleConfirmarCancelarTicket(params);
              }}
              onClose={() => {
                setShowCancelarTicketModal(false);
                setCancelCommandedError(null);
                focusCapture();
              }}
            />
          );
        }
        return (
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
        );
      })()}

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
        isOpen={showManualDrawerModal && perms.canOpenCashDrawerF10}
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
          const targetOrdenId = ordenActiva.id;
          const pendingItems = pendingKitchenItems;
          setBusyAction(true);
          try {
            intentStoreRef.current?.recordOrderPatch(targetOrdenId, {
              estado_cocina: pendingItems.length > 0 ? 'NUEVO' : ordenActiva.estado_cocina,
            });
            for (const pItem of pendingItems) {
              intentStoreRef.current?.recordItemPatch(targetOrdenId, pItem.id, {
                estado_comanda: 'COMANDADO',
                estado_kds: 'NUEVO',
              });
            }
            const res = await runQueuedOrderMutation({
              orderKey: targetOrdenId,
              actionName: 'ENVIAR_COMANDA',
              execute: (resolvedOrderId) =>
                executePosAction('ENVIAR_COMANDA', {
                  orden_id: resolvedOrderId,
                  nota_comanda_general: notaCocina,
                }),
              onDefinitive4xxRollback: () => {
                intentStoreRef.current?.rollbackIntentOn4xx({ orderId: targetOrdenId });
              },
            });
            const comandadosRaw =
              Array.isArray(res.comandados) && res.comandados.length > 0
                ? (res.comandados as PosOrdenItem[])
                : pendingItems;
            const comandadosFiltrados = comandadosRaw.filter(doesOrderItemRequireComanda);
            // Actualizar estado local en <10ms para que el botón de Cobrar ya quede libre
            const comandadosIds = new Set(comandadosFiltrados.map((c) => c.id));
            setOrdenes((prev) =>
              prev.map((o) =>
                o.id === targetOrdenId
                  ? {
                      ...o,
                      estado_cocina: comandadosFiltrados.length > 0 ? 'NUEVO' : o.estado_cocina,
                      items: (o.items || []).map((it) =>
                        comandadosIds.has(it.id)
                          ? {
                              ...it,
                              estado_comanda: 'COMANDADO',
                              estado_kds: 'NUEVO',
                            }
                          : it
                      ),
                    }
                  : o
              )
            );
            setShowUncommandedComandaModal(false);
            if (comandadosFiltrados.length === 0) {
              notify('ok', 'No había productos pendientes que requieran comanda en cocina.');
              return;
            }
            notify('ok', 'Comanda enviada a cocina. Presiona ENTER para confirmar el pago.');
            const hasBar = comandadosFiltrados.some((x) => x.estacion_comanda === 'BEBIDAS_BAR');
            const hasCocina = comandadosFiltrados.some((x) => x.estacion_comanda !== 'BEBIDAS_BAR');
            const comandaTitulo = hasBar && hasCocina ? 'COMANDA' : hasBar ? 'COMANDA BARRA' : 'COMANDA COCINA';
            void safePrintTicket(
              {
                titulo: comandaTitulo,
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
                items: comandadosFiltrados.map((x) => ({
                  nombre: x.nombre_producto,
                  cantidad: x.cantidad,
                  precioUnitario: x.precio_unitario,
                  subtotal: x.subtotal,
                  notas: x.notas_comanda || null,
                  componentesCompuesto: x.componentes_compuesto,
                })),
                subtotal: comandadosFiltrados.reduce((a, b) => a + Number(b.subtotal || 0), 0),
                total: comandadosFiltrados.reduce((a, b) => a + Number(b.subtotal || 0), 0),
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
        onSelect={handleSelectPrincipioModal}
      />

      {showMyMovementsModal && (
        <ComanderoMyMovementsModal
          isOpen={showMyMovementsModal}
          waiterName={cajeroNombre}
          isDark={themeMode === 'DARK'}
          localOrdenesFallback={ordenes}
          isOnline={isOnline}
          lanConnected={lanConnected}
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
      {cashFlowModal && perms.canManageCashFlowF7F8 && (
        <PosCashFlowModal
          mode={cashFlowModal}
          sesionId={sesionActiva?.id || null}
          busyAction={busyAction}
          executePosAction={executePosAction}
          initialInsumos={insumosCatalogo}
          operarios={operarios}
          initialSubcategoriasPos={subcategoriasPos}
          initialCategoriasContables={categoriasContables}
          initialConceptosRecientes={conceptosGastoRecientes}
          initialCategoriasExtra={categoriasGastoRecientes}
          isOnline={isOnline}
          onInsumoCreated={(nuevo) => {
            setInsumosCatalogo((prev) => {
              const next = prev.some((p) => p.id === nuevo.id) ? prev : [nuevo, ...prev];
              if (isOnline) {
                pushHotCatalogMirrorToLan({ insumos: next });
              }
              return next;
            });
          }}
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

      {/* ==================== MÓDULO CLIENTES (2 PANELES INTEGRADO EN SHELL, NO MODAL) ==================== */}
      {activeTab === 'CLIENTES' && !isComanderoMode && (
        <PosClientsModuleView
          clientes={clientesDomicilioCache}
          creditosClientes={creditosClientes}
          busyAction={busyAction}
          returnContext={clientsModuleContext}
          hasActiveOrder={Boolean(ordenActiva)}
          activeOrderConsecutivo={ordenActiva?.consecutivo || null}
          onCreateCliente={handleCreateClientePos}
          onUpdateCliente={handleUpdateClientePos}
          onDeleteOrDeactivateCliente={handleDeleteClientePos}
          onUseClienteInTicket={handleUseClienteInTicket}
          onCancelReturnContext={() => {
            const target = clientsModuleContext?.returnTo;
            setClientsModuleContext(null);
            if (target === 'CARTERA') {
              setActiveTab('CARTERA');
            } else if (target === 'VENTAS' && pendingCheckoutReturnDraft) {
              setPendingCheckoutReturnDraft(null);
              setActiveTab('VENTAS');
              setShowCobroModal(true);
            } else {
              setActiveTab('VENTAS');
            }
          }}
        />
      )}

      {/* ==================== CARTERA DE CLIENTES (2 COLUMNAS INTEGRADA EN SHELL) ==================== */}
      {activeTab === 'CARTERA' && (
        <PosCreditsPortfolioView
          config={posConfig}
          cajaNombre={cajaNombre}
          cajeroNombre={cajeroNombre}
          activeSesionId={sesionActiva?.id || null}
          clientes={creditosClientes}
          ordenes={[...ordenesFacturadasHoy, ...ordenes]}
          busyAction={busyAction}
          onOpenCreateClient={() => openCreateClientInModule({ returnTo: 'CARTERA' })}
          onReimprimirComprobanteOrden={async (orden) => {
            const docPagoTitulo = posConfig.facturacionElectronicaDianActiva
              ? 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS'
              : 'COMPROBANTE DE PAGO';
            await safePrintTicket({
              titulo: docPagoTitulo,
              subtitulo: 'COPIA',
              consecutivo: orden.consecutivo,
              fecha: orden.fecha,
              caja: orden.caja_nombre,
              cajero: orden.cajero_nombre,
              mesero: orden.mesero_nombre || orden.cajero_nombre,
              canal: orden.canal_venta,
              mesaNumero: orden.mesa_numero,
              clienteNombre: orden.cliente_nombre || undefined,
              clienteTelefono: orden.cliente_telefono || undefined,
              clienteDireccion: orden.cliente_direccion || undefined,
              items: (orden.items || [])
                .filter((it) => it.estado_comanda !== 'ANULADO')
                .map((it) => ({
                  nombre: it.nombre_producto,
                  cantidad: it.cantidad,
                  precioUnitario: it.precio_unitario,
                  subtotal: it.subtotal,
                  notas: it.notas_comanda || undefined,
                })),
              subtotal: orden.subtotal_bruto,
              descuento: orden.descuento,
              propina: orden.propina,
              total: orden.gran_total,
              metodoPago: orden.metodo_pago,
              pagoEfectivo: orden.pago_efectivo,
              pagoDatafono: orden.pago_datafono,
              pagoTransferencia: orden.pago_transferencia,
              pagoCredito: orden.pago_credito || 0,
              footer: 'Documento interno de control - No equivale a factura electrónica',
            });
          }}
          onRegistrarAbonoTicket={async ({
            cliente_id,
            cliente_nombre,
            cliente_telefono,
            orden_id,
            orden_consecutivo,
            saldo_anterior,
            abono,
          }) => {
            setBusyAction(true);
            try {
              const idemKey =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                  ? `abono-${crypto.randomUUID()}`
                  : `abono-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
              const fechaAbono = getColombiaDateStr();
              await executePosAction('REGISTRAR_ABONO_CREDITO', {
                cliente_id: cliente_id || null,
                cliente_nombre,
                cliente_telefono,
                orden_id,
                orden_consecutivo,
                fecha: fechaAbono,
                idempotency_key: idemKey,
                monto: abono.monto_abono,
                metodo_pago: abono.metodo_pago,
                pagos_abono: abono.pagos_abono,
                sesion_caja_id: sesionActiva?.id || null,
                observaciones:
                  abono.nota ||
                  (orden_consecutivo
                    ? `Abono ticket ${orden_consecutivo} (${abono.metodo_pago})`
                    : `Abono cartera (${abono.metodo_pago})`),
              });

              const efLeg = abono.pagos_abono.find((p) => p.metodo_pago === 'EFECTIVO')?.monto || 0;
              const datLeg = abono.pagos_abono.find((p) => p.metodo_pago === 'DATAFONO')?.monto || 0;
              const trfLeg = abono.pagos_abono.find((p) => p.metodo_pago === 'TRANSFERENCIA')?.monto || 0;
              setAbonosEfectivoHoy((prev) => prev + efLeg);
              setAbonosDatafonoHoy((prev) => prev + datLeg);
              setAbonosTransferenciaHoy((prev) => prev + trfLeg);

              const ticketPayload = buildAbonoCarteraThermalPayload({
                clienteNombre: cliente_nombre,
                clienteTelefono: cliente_telefono,
                consecutivo: orden_consecutivo,
                fecha: fechaAbono,
                cajaNombre,
                cajeroNombre,
                montoAbonado: abono.monto_abono,
                pagosAbono: abono.pagos_abono,
                efectivoRecibido: abono.efectivo_recibido,
                cambioEntregado: abono.cambio_entregado,
                saldoAnterior: saldo_anterior,
                saldoRestante: Math.max(0, saldo_anterior - abono.monto_abono),
                nota: abono.nota,
                config: posConfig,
              });
              void safePrintTicket(ticketPayload).catch(() => undefined);

              if (isOnline) {
                await fetchPosState('full');
              } else {
                await fetchPosState('live');
              }
              notify('ok', `Abono de ${formatMoney(abono.monto_abono)} registrado.`);
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error registrando abono');
            } finally {
              setBusyAction(false);
            }
          }}
        />
      )}

      {/* ==================== F5: VENTAS Y DEVOLUCIONES (INTEGRADO) ==================== */}
      {activeTab === 'VENTAS_DIA' && (() => {
        const receiptRoute = resolvePrinterForAction({
          purpose: 'RECIBO',
          currentCaja: boundCaja,
          cajasCatalogo,
          dispositivos,
          fallbackConfig: posConfig,
        });
        return (
        <PosSalesHistoryView
          currentCajaNombre={cajaNombre}
          principalCajaNombre={cajasCatalogo.find((c) => c.es_principal)?.nombre || null}
          cajasCatalogoNombres={cajasCatalogo
            .filter((c) => c.tipo_terminal !== 'COMANDERO_SALON')
            .map((c) => c.nombre)}
          resolvedPaperWidthMm={receiptRoute.anchoPapel}
          receiptPrinterRoute={{
            direccion: receiptRoute.direccion,
            targetLanHost: receiptRoute.targetLanHost,
            isLocalToCurrentTerminal: receiptRoute.isLocalToCurrentTerminal,
          }}
          cajasAbiertasHoy={cajasAbiertasHoy}
          ordenesFacturadas={ordenesFacturadasHoy}
          consumosInternosHoy={consumosInternosHoy}
          ordenesAnuladas={ordenesAnuladasHoy}
          devolucionesDia={devolucionesDia}
          abonosCreditoHoy={abonosCreditoHoy as unknown as import('./types').CreditoMovimiento[]}
          abonosEfectivoHoy={abonosEfectivoHoy}
          abonosDatafonoHoy={abonosDatafonoHoy}
          abonosTransferenciaHoy={abonosTransferenciaHoy}
          sesionesHoy={sesionesHoy}
          currentSesionId={sesionActiva?.id || null}
          cajeroActualNombre={cajeroNombre}
          busyAction={busyAction}
          onReimprimirOrden={async (orden) => {
            const isAnulada = orden.estado === 'ANULADA';
            const anuladoPor =
              orden.items?.find((it) => it.anulado_por)?.anulado_por ||
              orden.cajero_nombre;
            const docPagoTitulo = posConfig.facturacionElectronicaDianActiva
              ? 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS'
              : 'COMPROBANTE DE PAGO';
            await safePrintTicket({
              titulo: isAnulada ? 'TICKET CANCELADO' : docPagoTitulo,
              subtitulo: isAnulada ? undefined : 'COPIA',
              esAnulado: isAnulada,
              motivoAnulacion: isAnulada
                ? (orden.cancelado_motivo || stripSplitParentTag(orden.observaciones) || 'Ticket anulado')
                : null,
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
              notaGeneral: isAnulada ? null : (stripSplitParentTag(orden.observaciones) || null),
              items: getBilledTicketItems(
                orden,
                devolucionesDia.filter((d) => d.orden_id === orden.id)
              ).map((it) => ({
                nombre: it.nombre_producto,
                cantidad: it.cantidad,
                precioUnitario: it.precio_unitario,
                subtotal: it.subtotal,
                tarifaImpoconsumo: it.tarifa_impuesto ?? (it.producto_id ? prodTarifaMap.get(it.producto_id) : undefined) ?? 8,
                notas: it.notas_comanda,
                componentesCompuesto: it.componentes_compuesto,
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
              if (shouldOpenDrawerOnReturn(payload.valor_devuelto_manual)) {
                await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
              }
              await fetchPosState();
              notify(
                'ok',
                payload.valor_devuelto_manual === 0
                  ? 'Devolución registrada en $0 (sin salida de efectivo).'
                  : 'Devolución en efectivo registrada y descontada del cuadre.'
              );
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
              if (shouldOpenDrawerOnReturn(payload.valor_devuelto_manual)) {
                await openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11');
              }
              await fetchPosState();
              notify(
                'ok',
                payload.valor_devuelto_manual === 0
                  ? 'Devolución completa registrada en $0 (sin salida de efectivo).'
                  : 'Devolución completa en efectivo registrada.'
              );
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
        );
      })()}

      {/* Modal Asignar Personal / Mesero (Alt+M) */}
      {showAsignarMeseroModal && perms.canAssignStaffToOrder && ordenActiva && (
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
                    ref={(el) => {
                      meseroOptionRefs.current[opIdx] = el;
                    }}
                    type="button"
                    disabled={busyAction}
                    onMouseEnter={(e) => {
                      setFocusedMeseroIdx(opIdx);
                      ensureElementVisibleInScrollContainer(e.currentTarget, {
                        behavior: 'smooth',
                        marginPx: 8,
                      });
                    }}
                    onClick={() => {
                      const targetOrdenId = ordenActiva.id;
                      const targetMesaNum = ordenActiva.mesa_numero;
                      setShowAsignarMeseroModal(false);
                      intentStoreRef.current?.recordOrderPatch(targetOrdenId, {
                        mesero_nombre: op.nombre_cajero,
                      });
                      if (targetMesaNum) {
                        intentStoreRef.current?.recordMesaPatch(targetMesaNum, {
                          mesero_actual: op.nombre_cajero,
                        });
                      }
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
                      void runQueuedOrderMutation({
                        orderKey: targetOrdenId,
                        actionName: 'ASIGNAR_MESERO_ORDEN',
                        execute: (resolvedOrderId) =>
                          executePosAction('ASIGNAR_MESERO_ORDEN', {
                            orden_id: resolvedOrderId,
                            mesero_nombre: op.nombre_cajero,
                          }),
                        onDefinitive4xxRollback: () => {
                          intentStoreRef.current?.rollbackIntentOn4xx({
                            orderId: targetOrdenId,
                            mesaNumero: targetMesaNum ?? undefined,
                          });
                          void fetchPosState('live');
                        },
                      }).catch((e: unknown) => {
                        notify('err', e instanceof Error ? e.message : 'Error asignando personal');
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

      {/* Modal Nota General del Ticket (ACTUALIZAR_NOTA_ORDEN) */}
      {showNotaOrdenModal && ordenActiva && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const targetOrderId = ordenActiva.id;
              const prevObs = ordenActiva.observaciones ?? null;
              const cleanObs = sanitizeOrderGeneralNote(notaOrdenText);
              setShowNotaOrdenModal(false);
              lastOrderMutationAtRef.current = Date.now();
              intentStoreRef.current?.recordOrderPatch(targetOrderId, { observaciones: cleanObs });
              setOrdenes((prev) => updateOptimisticOrderNote(prev, targetOrderId, cleanObs));
              focusCapture();
              notify('ok', cleanObs ? 'Nota del ticket guardada.' : 'Nota del ticket eliminada.');
              try {
                await runQueuedOrderMutation({
                  orderKey: targetOrderId,
                  actionName: 'ACTUALIZAR_NOTA_ORDEN',
                  coalesceKey: `NOTE_ORD:${intentStoreRef.current?.resolveCanonicalOrderId(targetOrderId) || targetOrderId}`,
                  execute: (resolvedOrderId) =>
                    executePosAction('ACTUALIZAR_NOTA_ORDEN', {
                      orden_id: resolvedOrderId,
                      observaciones: cleanObs,
                    }),
                  onDefinitive4xxRollback: () => {
                    intentStoreRef.current?.rollbackIntentOn4xx({ orderId: targetOrderId });
                    setOrdenes((prev) => updateOptimisticOrderNote(prev, targetOrderId, prevObs));
                  },
                });
              } catch (err: unknown) {
                notify('err', err instanceof Error ? err.message : 'Error guardando nota del ticket');
              }
            }}
            className="bg-white rounded-2xl border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div>
                <h3 className="font-bold text-base text-zinc-950">Nota Ticket</h3>
                <p className="text-xs text-zinc-500">
                  {ordenActiva.mesa_numero ? `Mesa ${ordenActiva.mesa_numero}` : ordenActiva.consecutivo} · Cocina y tirilla (máx. 280)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowNotaOrdenModal(false);
                  focusCapture();
                }}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {['Empacar aparte', 'Cliente con prisa', 'Celebración', 'Cubiertos extra'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setNotaOrdenText((prev) =>
                      prev.trim() ? `${prev.trim()}, ${chip}`.slice(0, 280) : chip
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-xs font-bold text-sky-900 cursor-pointer"
                >
                  + {chip}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              autoFocus
              maxLength={280}
              value={notaOrdenText}
              onChange={(e) => setNotaOrdenText(e.target.value)}
              placeholder="Ej: Empacar aparte, cliente con prisa, cubiertos extra..."
              className="w-full px-3.5 py-2.5 border border-zinc-300 focus:border-sky-500 rounded-xl text-sm font-medium outline-none"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-zinc-500">{notaOrdenText.length}/280</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNotaOrdenText('')}
                  className="px-3 py-2 rounded-xl border border-zinc-300 text-xs font-bold text-zinc-700 cursor-pointer"
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNotaOrdenModal(false);
                    focusCapture();
                  }}
                  className="px-4 py-2 rounded-xl border border-zinc-300 text-xs font-bold text-zinc-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isForeignComanderoOrder}
                  className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                >
                  Guardar
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Modal Ingresa Solicitudes para Cocina (Lapicito / Enter en Ticket) */}
      {notaItemTarget && (
        <div className="fixed inset-0 z-[10000] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
              onSubmit={async (e) => {
              e.preventDefault();
              if (!perms.canMutateActiveTicket) return;
              const targetItem = notaItemTarget;
              const targetOrderId = ordenActiva?.id || targetItem.orden_id;
              const prevNotes = targetItem.notas_comanda ?? '';
              const parsedTarget = deserializeGroupInstanceFromItem(targetItem);
              const nextNotasComanda = parsedTarget
                ? formatGroupSelectionsNote(parsedTarget.selections, notaItemText)
                : notaItemText.trim();
              setNotaItemTarget(null);
              if (targetOrderId) {
                lastOrderMutationAtRef.current = Date.now();
                intentStoreRef.current?.recordItemPatch(targetOrderId, targetItem.id, {
                  notas_comanda: nextNotasComanda,
                });
                setOrdenes((prev) =>
                  updateOptimisticItemQtyOrPrice(
                    prev,
                    targetOrderId,
                    targetItem.id,
                    targetItem.cantidad,
                    targetItem.precio_unitario,
                    nextNotasComanda
                  )
                );
              }
              focusCapture();
              notify('ok', 'Solicitud para cocina guardada.');
              setBusyAction(true);
              try {
                await runQueuedOrderMutation({
                  orderKey: targetOrderId || '__nota_item__',
                  actionName: 'ACTUALIZAR_NOTA_ITEM',
                  coalesceKey: `NOTE_ITEM:${intentStoreRef.current?.resolveCanonicalItemId(targetItem.id) || targetItem.id}`,
                  execute: (resolvedOrderId) =>
                    executePosAction('ACTUALIZAR_NOTA_ITEM', {
                      orden_id: targetOrderId ? resolvedOrderId : undefined,
                      item_id:
                        intentStoreRef.current?.resolveCanonicalItemId(targetItem.id) ||
                        targetItem.id,
                      notas_comanda: nextNotasComanda,
                    }),
                  onDefinitive4xxRollback: () => {
                    intentStoreRef.current?.rollbackIntentOn4xx({ itemId: targetItem.id });
                    if (targetOrderId) {
                      setOrdenes((prev) =>
                        updateOptimisticItemQtyOrPrice(
                          prev,
                          targetOrderId,
                          targetItem.id,
                          targetItem.cantidad,
                          targetItem.precio_unitario,
                          prevNotes
                        )
                      );
                    }
                  },
                });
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

      {/* La vista completa de Cartera reemplaza el modal pequeño PosCreditsModal (WP-F3-07) */}

      {showTicketVisibilityModal && perms.canConfigureTicketVisibilityFilter && (
        <PosTicketVisibilityModal
          open={showTicketVisibilityModal}
          onClose={() => setShowTicketVisibilityModal(false)}
          effectiveFilter={resolvedCashierFilter.effectiveFilter}
          filterSource={resolvedCashierFilter.source}
          hasCajaWebPreset={Boolean(boundCaja?.ticket_visibility_filter)}
          cajaNombre={cajaNombre}
          currentUsername={user?.username || cajeroNombre}
          cajasCatalogo={cajasCatalogo}
          operarios={operarios}
          totalOpenCount={cashierDisplayResult.totalOpenCount}
          visibleCount={cashierDisplayResult.visibleCount}
          onApplyManualFilter={handleApplyManualCashierFilter}
          onRestoreCajaDefault={handleRestoreCajaDefaultFilter}
        />
      )}

      {showSettingsModal && (
        <PosTerminalSettingsModal
          config={posConfig}
          canAccessSupportDiagnostics={isSettingsAdminAuthorized || canAccessSupportDiagnostics}
          onOpenSyncInspector={() => setShowSyncInspector(true)}
          pendingSyncCount={pendingLanCount + offlineQueue.length}
          quarantinedCount={quarantinedOpsCount}
          onClose={closeSettingsModal}
          onSave={(next) => {
            const normalizedNext = {
              ...next,
              forzarNodoPrincipalLocal: next.rolTerminal === 'PRINCIPAL',
            };
            setPosConfig(normalizedNext);
            saveElianaPosConfig(normalizedNext);
            void syncLanNodeConfigToRust(normalizedNext, deviceId);
            if (!normalizedNext.habilitaMesas && activeTab === 'MESAS') setActiveTab('VENTAS');
            if (!normalizedNext.habilitaDomicilios && activeTab === 'DOMICILIOS') setActiveTab('VENTAS');
            notify('ok', 'Configuración guardada.');
          }}
        />
      )}

      {showExitModal && (
        <PosExitConfirmModal
          onClose={() => setShowExitModal(false)}
          onConfirmExit={handleConfirmExitApp}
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
                <h3 className="font-bold text-base text-zinc-950">{ordenActiva.mesa_numero ? 'Cambiar Mesa de' : 'Asignar Mesa a'} {getOrdenTabLabel(ordenActiva)}</h3>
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
                  {domModoEdicion
                    ? 'Editar Datos de Envío / Domicilio'
                    : domModoConversion
                      ? 'Pasar Ticket a Domicilio'
                      : 'Nuevo Pedido a Domicilio'}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Captura manual ágil · El costo de envío inicia en $0 COP
                </p>
              </div>
              <button
                onClick={() => {
                  setShowDomicilioModal(false);
                  setDomModoConversion(false);
                  setDomModoEdicion(false);
                  setDomCostoEnvio(0);
                }}
                className="p-1 text-zinc-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-zinc-700 block mb-1">
                  Celular / WhatsApp (ID único)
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
                  Nombre del cliente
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

            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">
                Dirección de entrega
              </label>
              <input
                type="text"
                placeholder="Ej: Cra 80 # 14-20, Apto 302"
                value={domDireccion}
                onChange={(e) => setDomDireccion(e.target.value)}
                className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Valor Domicilio ($ COP)</label>
              <CurrencyInput
                value={domCostoEnvio}
                onValueChange={(num: number) => setDomCostoEnvio(Math.max(0, Math.round(num || 0)))}
                allowEmpty={false}
                placeholder="0"
                className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-bold tabular-nums"
              />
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

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => handleCrearDomicilio()}
                className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm cursor-pointer"
              >
                {domModoEdicion
                  ? 'Guardar Datos de Domicilio'
                  : domModoConversion
                    ? 'Convertir a Domicilio'
                    : 'Crear Domicilio'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PosDomicilioChargeModeModal
        isOpen={Boolean(showDomicilioChargeModeModal && ordenActiva)}
        orden={ordenActiva}
        busy={busyAction}
        onClose={() => setShowDomicilioChargeModeModal(false)}
        onSelectPagoInmediato={() => {
          setShowDomicilioChargeModeModal(false);
          abrirModalCobroDirecto();
        }}
        onSelectContraentrega={() => {
          handleDespacharContraentrega();
        }}
      />

      {showTableTransferModal && ordenActiva && (
        <PosTableTransferModal
          ordenActiva={ordenActiva}
          mesas={mesas}
          ordenesAbiertas={ordenesAbiertas}
          initialTab={tableTransferInitialTab}
          busyAction={busyAction}
          onClose={() => setShowTableTransferModal(false)}
          onMoverMesa={handleMoverMesa}
          onUnirMesaContigua={handleUnirMesaContigua}
          onSepararMesaContigua={handleSepararMesaContigua}
        />
      )}

      <PosConfirmSendComandaModal
        isOpen={Boolean(showConfirmSendComandaModal && ordenActiva)}
        ordenId={ordenActiva?.id || ''}
        ordenLabel={
          ordenActiva?.mesa_numero
            ? `Mesa ${ordenActiva.mesa_numero}`
            : ordenActiva?.canal_venta === 'DOMICILIO'
              ? `Domicilio · ${ordenActiva.consecutivo}`
              : `Mostrador · ${ordenActiva?.consecutivo || ''}`
        }
        pendingKitchenItems={pendingKitchenItems}
        incompleteGroups={incompletePendingGroupsForComanda}
        initialNotaGeneral={ordenActiva?.observaciones || ''}
        isSubmitting={isSubmittingComanda}
        onClose={() => {
          if (!isSubmittingComanda) setShowConfirmSendComandaModal(false);
        }}
        onCompleteIncompleteGroup={(firstIncomplete) => {
          const firstId = firstIncomplete.parsed.meta.group_instance_id;
          const targetItem = itemsActivos.find(
            (it) =>
              deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === firstId
          );
          setShowConfirmSendComandaModal(false);
          setActiveTab('VENTAS');
          if (targetItem) {
            setSelectedItemId(targetItem.id);
            const nextSt = focusGroupInstanceFromTicket(
              composerState,
              targetItem,
              productos
            );
            setComposerState(nextSt);
            setCatFiltro(nextSt.rootTab === 'MENU_DEL_DIA' ? 'MENÚ DEL DÍA' : 'GRUPOS');
          }
        }}
        onConfirmSend={({ promoteIncomplete, notaGeneral, idempotencyKey }) => {
          if (!ordenActiva || isSubmittingComanda) return;
          setIsSubmittingComanda(true);
          if (promoteIncomplete) {
            const promoted = promoteIncompleteGroupInstancesToComplete(itemsActivos);
            if (promoted.length > 0) {
              handlePromoverGruposIncompletos(promoted);
            }
            setComposerState((prev) => ({
              ...prev,
              queueInstanceIds: [],
              activeGroupInstanceId: null,
              manualBacktrackActive: false,
            }));
          }
          handleEnviarComanda(false, {
            notaGeneral,
            idempotencyKey,
            onSettled: () => {
              setIsSubmittingComanda(false);
              setShowConfirmSendComandaModal(false);
            },
          });
        }}
      />

      <ElianaModalScope
        open={Boolean(incompleteGroupPrompt)}
        onClose={() => setIncompleteGroupPrompt(null)}
        className="fixed inset-0 z-[9996] bg-zinc-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      >
        {incompleteGroupPrompt && (
          <div className="bg-white rounded-2xl border border-amber-300 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="space-y-1">
              <h3 className="text-base font-black text-zinc-950">Menús o grupos sin completar</h3>
              <p className="text-sm text-zinc-700">
                Hay <strong>{incompleteGroupPrompt.count}</strong> menú(s) sin completar. ¿Completar ahora o continuar así?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const targetAction = incompleteGroupPrompt.action;
                  const promoted = promoteIncompleteGroupInstancesToComplete(itemsActivos);
                  if (promoted.length > 0) {
                    handlePromoverGruposIncompletos(promoted);
                  }
                  setComposerState((prev) => ({
                    ...prev,
                    queueInstanceIds: [],
                    activeGroupInstanceId: null,
                    manualBacktrackActive: false,
                  }));
                  setIncompleteGroupPrompt(null);
                  if (targetAction === 'COMANDAR') {
                    handleEnviarComanda(false);
                  } else {
                    abrirModalCobro();
                  }
                }}
                className="px-4 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-bold text-zinc-800 cursor-pointer"
              >
                Continuar así
              </button>
              <button
                type="button"
                onClick={() => {
                  const firstId = incompleteGroupPrompt.firstInstanceId;
                  const targetItem = itemsActivos.find(
                    (it) =>
                      deserializeGroupInstanceFromItem(it)?.meta.group_instance_id === firstId
                  );
                  setIncompleteGroupPrompt(null);
                  setActiveTab('VENTAS');
                  if (targetItem) {
                    setSelectedItemId(targetItem.id);
                    const nextSt = focusGroupInstanceFromTicket(
                      composerState,
                      targetItem,
                      productos
                    );
                    setComposerState(nextSt);
                    setCatFiltro(
                      nextSt.rootTab === 'MENU_DEL_DIA' ? 'MENÚ DEL DÍA' : 'GRUPOS'
                    );
                  }
                }}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-xs font-bold text-white cursor-pointer"
              >
                Completar ahora
              </button>
            </div>
          </div>
        )}
      </ElianaModalScope>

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
                    intentStoreRef.current?.recordOrderPatch(targetOrd.id, {
                      domiciliario_nombre: null,
                    });
                    setOrdenes((prev) =>
                      prev.map((o) => (o.id === targetOrd.id ? { ...o, domiciliario_nombre: null } : o))
                    );
                    setDomiciliarioTargetOrden(null);
                    notify('ok', 'Domiciliario retirado (Sin asignar).');
                    void runQueuedOrderMutation({
                      orderKey: targetOrd.id,
                      actionName: 'ASIGNAR_DOMICILIARIO_ORDEN',
                      execute: (resolvedOrderId) =>
                        executePosAction('ASIGNAR_DOMICILIARIO_ORDEN', {
                          orden_id: resolvedOrderId,
                          domiciliario_nombre: '',
                        }),
                      onDefinitive4xxRollback: () => {
                        intentStoreRef.current?.rollbackIntentOn4xx({ orderId: targetOrd.id });
                        void fetchPosState('live');
                      },
                    }).catch((e: unknown) => {
                      notify('err', e instanceof Error ? e.message : 'Error actualizando domiciliario');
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
                  intentStoreRef.current?.recordOrderPatch(targetOrd.id, {
                    domiciliario_nombre: repName || null,
                  });
                  setOrdenes((prev) =>
                    prev.map((o) => (o.id === targetOrd.id ? { ...o, domiciliario_nombre: repName || null } : o))
                  );
                  setDomiciliarioTargetOrden(null);
                  notify('ok', repName ? `Domiciliario asignado: ${repName}` : 'Domiciliario dejado sin asignar');
                  void runQueuedOrderMutation({
                    orderKey: targetOrd.id,
                    actionName: 'ASIGNAR_DOMICILIARIO_ORDEN',
                    execute: (resolvedOrderId) =>
                      executePosAction('ASIGNAR_DOMICILIARIO_ORDEN', {
                        orden_id: resolvedOrderId,
                        domiciliario_nombre: repName,
                      }),
                    onDefinitive4xxRollback: () => {
                      intentStoreRef.current?.rollbackIntentOn4xx({ orderId: targetOrd.id });
                      void fetchPosState('live');
                    },
                  }).catch((e: unknown) => {
                    notify('err', e instanceof Error ? e.message : 'Error asignando domiciliario');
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
          mode="ITEM"
          item={cancelCommandedTarget}
          busyAction={busyAction}
          errorMsg={cancelCommandedError}
          isComanderoMode={isComanderoMode}
          politicaAnulacionComandados={posConfig.politicaAnulacionComandados}
          rolTerminal={posConfig.rolTerminal}
          permitirAnulacionAuditoriaEnSecundaria={posConfig.permitirAnulacionAuditoriaEnSecundaria}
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
            intentStoreRef.current?.recordMesaPatch(mesa.numero, {
              estado_manual: estadoManual,
              motivo_estado: motivo ?? null,
              estado_manual_por: cajeroNombre,
              estado: estadoManual ? 'OCUPADA' : mesa.orden_activa_id ? 'OCUPADA' : 'LIBRE',
            });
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
              await runQueuedOrderMutation({
                orderKey: mesa.orden_activa_id || `mesa:${mesa.numero}`,
                actionName: 'CAMBIAR_ESTADO_MANUAL_MESA',
                tableLocks: [mesa.numero],
                execute: () =>
                  executePosAction('CAMBIAR_ESTADO_MANUAL_MESA', {
                    mesa_id: mesa.id,
                    mesa_numero: mesa.numero,
                    estado_manual: estadoManual,
                    motivo,
                    mesero_nombre: cajeroNombre,
                  }),
                onDefinitive4xxRollback: () => {
                  intentStoreRef.current?.rollbackIntentOn4xx({ mesaNumero: mesa.numero });
                  void fetchPosState('live');
                },
              });
              scheduleDebouncedLiveSync();
            } catch (e: unknown) {
              notify('err', e instanceof Error ? e.message : 'Error actualizando estado de mesa');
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

      {mandatoryWaitLabel && !supervisorPrompt && (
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

      <PosSyncInspectorDrawer
        open={showSyncInspector}
        onClose={() => setShowSyncInspector(false)}
        themeMode={themeMode}
        cajaNombre={cajaNombre}
        cajeroNombre={cajeroNombre}
        rolTerminal={posConfig.rolTerminal}
        effectiveLanHost={effectiveLanHost}
        isOnline={isOnline}
        lanConnected={lanConnected}
        syncingProgress={syncingProgress}
        offlineQueue={offlineQueue}
        getTelemetrySnapshot={() => ({ ...syncDiagnosticsRef.current })}
        getRetryMapSnapshot={() => new Map(failedLanOpRetriesRef.current)}
        getBlockedDetailsSnapshot={() => ({ ...syncBlockedDetailsRef.current })}
        onForceSyncNow={() => void syncBidirectionalWithCloud({ forceNow: true })}
        onClearRetryMap={() => {
          failedLanOpRetriesRef.current.clear();
          syncBlockedDetailsRef.current = {};
        }}
        onClearBlockedDetail={(opId) => {
          if (opId) {
            delete syncBlockedDetailsRef.current[opId];
          } else {
            syncBlockedDetailsRef.current = {};
          }
        }}
        onCountsChanged={({ pendingLanCount: pCount, quarantinedOpsCount: qCount }) => {
          if (typeof pCount === 'number') {
            pendingLanCountRef.current = pCount;
            setPendingLanCount(pCount);
          }
          if (typeof qCount === 'number') {
            setQuarantinedOpsCount(qCount);
          }
        }}
        onNotify={notify}
      />

      {ENABLE_TICKETS_DRAWER && ticketNavMode === 'DRAWER' && (
        <PosTicketsDrawer
          isOpen={showTicketsDrawer}
          orders={unpaidStripOrders}
          activeOrderId={ordenActiva?.id ?? null}
          showButtonShortcuts={showButtonShortcuts}
          getOrderLabel={getOrdenTabLabel}
          onSelectOrder={(ord) => {
            if (
              isComanderoMode &&
              explicitForeignPreviewOrderId &&
              ord.id !== explicitForeignPreviewOrderId
            ) {
              setExplicitForeignPreviewOrderId(null);
            }
            activeOrdenIdSyncRef.current = ord.id;
            setOrdenActivaId(ord.id);
            focusCapture();
          }}
          onCreateNewTicket={() => {
            setExplicitForeignPreviewOrderId(null);
            handleNuevaVentaMostrador();
          }}
          onClose={() => {
            setShowTicketsDrawer(false);
            focusCapture();
          }}
        />
      )}

      <PosPrintErrorToast
        failedPrints={failedPrints}
        visible={printToastVisible}
        muted={mutePrinterAlerts}
        retrying={retryingFailedPrints}
        themeMode={themeMode}
        onRetryAll={() => void handleRetryAllFailedPrints()}
        onDiscardAll={handleDiscardAllFailedPrints}
        onHide={() => setPrintToastVisible(false)}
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
    </div>
  );
}

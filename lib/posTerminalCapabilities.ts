import { resolveEffectivePermissions, type CargoPermissions } from '@/lib/rbacPermissions';
import {
  normalizePoliticaAnulacion,
  type PoliticaAnulacionComandados,
  type RolTerminal,
} from '@/lib/posConfig';

export type PosTerminalKind =
  | 'CAJA_PRINCIPAL'
  | 'CAJA_AUXILIAR'
  | 'COMANDERO_PC'
  | 'COMANDERO_ANDROID';

export interface PosActorIdentity {
  id?: string | null;
  username?: string | null;
  name?: string | null;
  role?: string | null;
  cargoArea?: string | null;
  permissions?: Partial<CargoPermissions> | null;
  override?: Partial<CargoPermissions> | null;
  isSettingsAdminAuthorized?: boolean;
}

export interface EffectivePosPermissionsInput {
  terminalKind: PosTerminalKind;
  actor: PosActorIdentity | null;
  isForeignReadOnlyTicket?: boolean;
  politicaAnulacionComandados?: PoliticaAnulacionComandados | string | null;
  habilitaMesas?: boolean;
  habilitaDomicilios?: boolean;
  habilitaComandasCocina?: boolean;
}

export interface EffectivePosPermissions {
  terminalKind: PosTerminalKind;
  cargoPermissions: CargoPermissions;
  isCashRegister: boolean;
  isComandero: boolean;
  isFullAdminUser: boolean;

  // Eje Infraestructura (UNICA diferencia entre CAJA_PRINCIPAL y CAJA_AUXILIAR):
  hostsLocalLanStore4545: boolean;
  drainsLanOutboxToCloud: boolean;
  usesPrimaryLanBusFirst: boolean;
  mirrorsHotCatalogToLan4545: boolean;

  // Acceso al terminal y navegacion post-login:
  canOperateThisTerminal: boolean;
  canAccessDesktopHub: boolean;

  // Capacidades de Modulos y Operaciones (CAJA_PRINCIPAL === CAJA_AUXILIAR para el mismo usuario RBAC):
  canRequireCashShift: boolean;
  canChargeAndInvoiceF12: boolean;
  canOpenCashDrawerF10: boolean;
  canPerformCashCutShiftF4: boolean;
  canViewAllCashRegistersInCut: boolean;
  canDirectForceCloseOrphanShift: boolean;
  canManageCashFlowF7F8: boolean;
  canManageCreditsPortfolio: boolean;
  canManageClientsModule: boolean;
  canManageSalesAndReturnsF5: boolean;
  canManageCrmOrdersF9: boolean;
  canManageCounterAndDelivery: boolean;
  canCreateCounterTakeoutInMesas: boolean;
  canManageManualTableState: boolean;
  canTransferOrMergeTables: boolean;
  canAssignStaffToOrder: boolean;
  canConvertOrderToDelivery: boolean;
  canViewProductsModuleF3: boolean;
  canEditProductsCatalog: boolean;
  canViewInventoryModuleF4: boolean;
  canAdjustInventoryStock: boolean;
  canCancelCommandedWithAudit: boolean;
  canScanLanPrinters: boolean;

  // Ajustes de Terminal, Impresoras y Soporte Tecnico:
  requiresAdminPinForTerminalSettings: boolean;
  canOpenTerminalAndPrinterSettings: boolean;
  canAccessSupportDiagnostics: boolean;

  // Visibilidad de tickets y sesion:
  ticketVisibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  canConfigureTicketVisibilityFilter: boolean;
  requiresWaiterPinPerSession: boolean;
  primaryLogoutShortcut: 'ALT+L' | 'F4';
  canUnbindOrExitTerminalFromHeader: boolean;

  // Permisos sobre el ticket activo (bloqueo hermetico en Solo Lectura):
  isReadOnlyTicketView: boolean;
  canMutateActiveTicket: boolean;
  canAddCatalogOrGroupItems: boolean;
  canEditOrDeleteTicketItems: boolean;
  canCancelActiveTicket: boolean;
  canSendKitchenComandaF6: boolean;
  canRequestPrecuentaAltP: boolean;
}

export function derivePosTerminalKind(params: {
  rolTerminal?: RolTerminal | string | null;
  isAndroidApk?: boolean;
}): PosTerminalKind {
  if (params.isAndroidApk) {
    return 'COMANDERO_ANDROID';
  }
  const rol = String(params.rolTerminal || 'PRINCIPAL').trim().toUpperCase();
  if (rol === 'COMANDERO') {
    return 'COMANDERO_PC';
  }
  if (rol === 'SECUNDARIA' || rol === 'AUXILIAR') {
    return 'CAJA_AUXILIAR';
  }
  return 'CAJA_PRINCIPAL';
}

export function resolveEffectivePosPermissions(
  input: EffectivePosPermissionsInput
): EffectivePosPermissions {
  const { terminalKind, actor } = input;
  const isCashRegister =
    terminalKind === 'CAJA_PRINCIPAL' || terminalKind === 'CAJA_AUXILIAR';
  const isComandero = !isCashRegister;

  const cargoPermissions = resolveEffectivePermissions({
    username: actor?.username,
    role: actor?.role,
    cargoArea: actor?.cargoArea,
    cargoRecord: actor?.permissions ?? undefined,
    override: actor?.override ?? undefined,
  });

  const isFullAdminUser = cargoPermissions.acceso_admin_total === true;
  const isSettingsAdminAuthorized = actor?.isSettingsAdminAuthorized === true;
  const roleUpper = String(actor?.role || '').trim().toUpperCase();

  const habilitaDomicilios = input.habilitaDomicilios !== false;
  const habilitaComandasCocina = input.habilitaComandasCocina !== false;

  const isReadOnlyTicketView = input.isForeignReadOnlyTicket === true;
  const canMutateActiveTicket = !isReadOnlyTicketView;

  const politica = normalizePoliticaAnulacion(input.politicaAnulacionComandados);

  // Eje Infraestructura: UNICA diferencia entre CAJA_PRINCIPAL y CAJA_AUXILIAR
  const hostsLocalLanStore4545 = terminalKind === 'CAJA_PRINCIPAL';
  const drainsLanOutboxToCloud = terminalKind === 'CAJA_PRINCIPAL';
  const usesPrimaryLanBusFirst = terminalKind !== 'CAJA_PRINCIPAL';
  const mirrorsHotCatalogToLan4545 = isCashRegister;

  const canOperateThisTerminal = isCashRegister
    ? isFullAdminUser || cargoPermissions.acceso_pos_caja === true
    : isFullAdminUser || cargoPermissions.acceso_comandas === true;

  const canAccessDesktopHub =
    isCashRegister && (isFullAdminUser || roleUpper === 'BODEGA');

  return {
    terminalKind,
    cargoPermissions,
    isCashRegister,
    isComandero,
    isFullAdminUser,

    hostsLocalLanStore4545,
    drainsLanOutboxToCloud,
    usesPrimaryLanBusFirst,
    mirrorsHotCatalogToLan4545,

    canOperateThisTerminal,
    canAccessDesktopHub,

    canRequireCashShift: isCashRegister,
    canChargeAndInvoiceF12: isCashRegister,
    canOpenCashDrawerF10: isCashRegister,
    canPerformCashCutShiftF4: isCashRegister,
    canViewAllCashRegistersInCut: isCashRegister && isFullAdminUser,
    canDirectForceCloseOrphanShift: isCashRegister && isFullAdminUser,
    canManageCashFlowF7F8:
      isCashRegister && (cargoPermissions.acceso_libro_caja || isFullAdminUser),
    canManageCreditsPortfolio:
      isCashRegister && (cargoPermissions.acceso_libro_caja || isFullAdminUser),
    canManageClientsModule:
      isCashRegister && (cargoPermissions.acceso_pos_caja || isFullAdminUser),
    canManageSalesAndReturnsF5:
      isCashRegister &&
      (cargoPermissions.acceso_pos_caja ||
        cargoPermissions.acceso_libro_caja ||
        isFullAdminUser),
    canManageCrmOrdersF9:
      isCashRegister && (cargoPermissions.acceso_pos_caja || isFullAdminUser),
    canManageCounterAndDelivery: isCashRegister && habilitaDomicilios,
    canCreateCounterTakeoutInMesas: true,
    canManageManualTableState: isCashRegister,
    canTransferOrMergeTables: canMutateActiveTicket && input.habilitaMesas !== false,
    canAssignStaffToOrder: isCashRegister && canMutateActiveTicket,
    canConvertOrderToDelivery: canMutateActiveTicket && habilitaDomicilios,
    canViewProductsModuleF3: isCashRegister,
    canEditProductsCatalog: isCashRegister && isFullAdminUser,
    canViewInventoryModuleF4: isCashRegister,
    canAdjustInventoryStock:
      isCashRegister &&
      (isFullAdminUser ||
        cargoPermissions.acceso_costeo ||
        cargoPermissions.acceso_ingreso_rapido),
    canCancelCommandedWithAudit:
      isCashRegister && politica === 'CAJA_CON_AUDITORIA',
    canScanLanPrinters: isCashRegister || isSettingsAdminAuthorized,

    requiresAdminPinForTerminalSettings:
      !isFullAdminUser && !isSettingsAdminAuthorized,
    canOpenTerminalAndPrinterSettings:
      isFullAdminUser || isSettingsAdminAuthorized,
    canAccessSupportDiagnostics: isFullAdminUser || isSettingsAdminAuthorized,

    ticketVisibilityScope: isCashRegister
      ? 'ALL_OPEN_ORDERS'
      : 'OWNED_PLUS_EXPLICIT_PREVIEW',
    canConfigureTicketVisibilityFilter: isCashRegister,
    requiresWaiterPinPerSession: isComandero,
    primaryLogoutShortcut: isComandero ? 'F4' : 'ALT+L',
    canUnbindOrExitTerminalFromHeader: isCashRegister,

    isReadOnlyTicketView,
    canMutateActiveTicket,
    canAddCatalogOrGroupItems: canMutateActiveTicket,
    canEditOrDeleteTicketItems: canMutateActiveTicket,
    canCancelActiveTicket: canMutateActiveTicket,
    canSendKitchenComandaF6: canMutateActiveTicket && habilitaComandasCocina,
    canRequestPrecuentaAltP: true,
  };
}

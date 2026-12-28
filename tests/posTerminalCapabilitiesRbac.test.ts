import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  derivePosTerminalKind,
  resolveEffectivePosPermissions,
  type PosActorIdentity,
} from '@/lib/posTerminalCapabilities';
import { canCancelCommandedWithAudit } from '@/lib/posConfig';

const INFRA_ONLY_KEYS = new Set([
  'terminalKind',
  'hostsLocalLanStore4545',
  'drainsLanOutboxToCloud',
  'usesPrimaryLanBusFirst',
]);

const PROFILES: Array<{ label: string; actor: PosActorIdentity }> = [
  {
    label: 'ADMIN',
    actor: { id: 'u-admin', username: 'admin_test', name: 'Admin', role: 'ADMIN' },
  },
  {
    label: 'GESTOR',
    actor: { id: 'u-gestor', username: 'gestor_test', name: 'Gestor', role: 'GESTOR' },
  },
  {
    label: 'CAJERO',
    actor: {
      id: 'u-cajero',
      username: 'cajero1',
      name: 'Cajero',
      role: 'OPERATIVO_POS',
      cargoArea: 'Servicio',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: true,
        acceso_comandas: false,
        acceso_libro_caja: true,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
        es_domiciliario: false,
      },
    },
  },
  {
    label: 'BODEGA',
    actor: {
      id: 'u-bodega',
      username: 'bodega1',
      name: 'Bodega',
      role: 'BODEGA',
      cargoArea: 'Bodega',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: true,
        acceso_comandas: false,
        acceso_libro_caja: false,
        acceso_costeo: true,
        acceso_ingreso_rapido: true,
        es_domiciliario: false,
      },
    },
  },
  {
    label: 'MESERO',
    actor: {
      id: 'u-mesero',
      username: 'lucero',
      name: 'Lucero',
      role: 'OPERATIVO_POS',
      cargoArea: 'Mesero',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: true,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
        es_domiciliario: false,
      },
    },
  },
  {
    label: 'COCINA',
    actor: {
      id: 'u-cocina',
      username: 'cocina1',
      name: 'Cocina',
      role: 'OPERATIVO_POS',
      cargoArea: 'Cocina',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: true,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
        es_domiciliario: false,
      },
    },
  },
  {
    label: 'DOMICILIARIO',
    actor: {
      id: 'u-dom',
      username: 'dom1',
      name: 'Domiciliario',
      role: 'OPERATIVO_POS',
      cargoArea: 'Domiciliario',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: false,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
        es_domiciliario: true,
      },
    },
  },
];

describe('WP-PAR-02: Motor Declarativo (TerminalKind × RBAC × Ticket)', () => {
  it('derivePosTerminalKind mapea correctamente los 4 tipos de terminal', () => {
    expect(derivePosTerminalKind({ rolTerminal: 'PRINCIPAL' })).toBe('CAJA_PRINCIPAL');
    expect(derivePosTerminalKind({ rolTerminal: 'SECUNDARIA' })).toBe('CAJA_AUXILIAR');
    expect(derivePosTerminalKind({ rolTerminal: 'AUXILIAR' })).toBe('CAJA_AUXILIAR');
    expect(derivePosTerminalKind({ rolTerminal: 'COMANDERO' })).toBe('COMANDERO_PC');
    expect(derivePosTerminalKind({ rolTerminal: 'COMANDERO', isAndroidApk: true })).toBe(
      'COMANDERO_ANDROID'
    );
  });

  it('1. Invariante matemático: CAJA_PRINCIPAL === CAJA_AUXILIAR bit-a-bit en todos los campos operativos/UI/RBAC', () => {
    const withOverrides = [
      ...PROFILES,
      {
        label: 'CAJERO_OVERRIDE_ADMIN',
        actor: {
          ...PROFILES[2].actor,
          override: { acceso_admin_total: true },
        },
      },
      {
        label: 'CAJERO_OVERRIDE_COSTEO',
        actor: {
          ...PROFILES[2].actor,
          override: { acceso_costeo: true },
        },
      },
    ];

    for (const { label, actor } of withOverrides) {
      for (const politicaAnulacionComandados of ['CAJA_CON_AUDITORIA', 'ESTRICTO_PIN'] as const) {
        for (const isForeignReadOnlyTicket of [false, true]) {
          const pPrincipal = resolveEffectivePosPermissions({
            terminalKind: 'CAJA_PRINCIPAL',
            actor,
            politicaAnulacionComandados,
            isForeignReadOnlyTicket,
            habilitaDomicilios: true,
            habilitaComandasCocina: true,
          });
          const pAuxiliar = resolveEffectivePosPermissions({
            terminalKind: 'CAJA_AUXILIAR',
            actor,
            politicaAnulacionComandados,
            isForeignReadOnlyTicket,
            habilitaDomicilios: true,
            habilitaComandasCocina: true,
          });

          // Diferencias esperadas estrictamente en infraestructura LAN
          expect(pPrincipal.hostsLocalLanStore4545, label).toBe(true);
          expect(pPrincipal.drainsLanOutboxToCloud, label).toBe(true);
          expect(pPrincipal.usesPrimaryLanBusFirst, label).toBe(false);
          expect(pAuxiliar.hostsLocalLanStore4545, label).toBe(false);
          expect(pAuxiliar.drainsLanOutboxToCloud, label).toBe(false);
          expect(pAuxiliar.usesPrimaryLanBusFirst, label).toBe(true);

          const stripInfra = (obj: Record<string, unknown>) =>
            Object.fromEntries(Object.entries(obj).filter(([k]) => !INFRA_ONLY_KEYS.has(k)));

          expect(stripInfra(pPrincipal as unknown as Record<string, unknown>), label).toEqual(
            stripInfra(pAuxiliar as unknown as Record<string, unknown>)
          );
        }
      }
    }

    // canCancelCommandedWithAudit tampoco discrimina SECUNDARIA vs PRINCIPAL
    expect(
      canCancelCommandedWithAudit({
        politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
        rolTerminal: 'PRINCIPAL',
      })
    ).toBe(true);
    expect(
      canCancelCommandedWithAudit({
        politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
        rolTerminal: 'SECUNDARIA',
        permitirAnulacionAuditoriaEnSecundaria: false,
      })
    ).toBe(true);
  });

  it('2. Reglas RBAC estrictas para CAJERO, BODEGA y MESERO en Caja', () => {
    const cajero = PROFILES.find((p) => p.label === 'CAJERO')!.actor;
    const bodega = PROFILES.find((p) => p.label === 'BODEGA')!.actor;
    const mesero = PROFILES.find((p) => p.label === 'MESERO')!.actor;
    const domiciliario = PROFILES.find((p) => p.label === 'DOMICILIARIO')!.actor;

    const pCajero = resolveEffectivePosPermissions({
      terminalKind: 'CAJA_PRINCIPAL',
      actor: cajero,
    });
    expect(pCajero.canOperateThisTerminal).toBe(true);
    expect(pCajero.canViewAllCashRegistersInCut).toBe(false);
    expect(pCajero.canEditProductsCatalog).toBe(false);
    expect(pCajero.canAdjustInventoryStock).toBe(false);
    expect(pCajero.requiresAdminPinForTerminalSettings).toBe(true);
    expect(pCajero.canAccessSupportDiagnostics).toBe(false);
    expect(pCajero.canManageCashFlowF7F8).toBe(true);
    expect(pCajero.canManageCreditsPortfolio).toBe(true);
    expect(pCajero.canManageSalesAndReturnsF5).toBe(true);

    const pBodega = resolveEffectivePosPermissions({
      terminalKind: 'CAJA_PRINCIPAL',
      actor: bodega,
    });
    expect(pBodega.canAdjustInventoryStock).toBe(true);
    expect(pBodega.canManageCashFlowF7F8).toBe(false);
    expect(pBodega.canManageCreditsPortfolio).toBe(false);
    expect(pBodega.canEditProductsCatalog).toBe(false);

    const pMeseroEnCaja = resolveEffectivePosPermissions({
      terminalKind: 'CAJA_PRINCIPAL',
      actor: mesero,
    });
    expect(pMeseroEnCaja.canOperateThisTerminal).toBe(false);

    const pDomEnCaja = resolveEffectivePosPermissions({
      terminalKind: 'CAJA_AUXILIAR',
      actor: domiciliario,
    });
    expect(pDomEnCaja.canOperateThisTerminal).toBe(false);
  });

  it('3. Reglas de Comandera: bloquea Asignar Personal, Domicilios, Cobro, Cajón, Corte, Estado manual y Salir; permite mesas y domicilio en ticket propio', () => {
    const admin = PROFILES.find((p) => p.label === 'ADMIN')!.actor;
    for (const terminalKind of ['COMANDERO_PC', 'COMANDERO_ANDROID'] as const) {
      const p = resolveEffectivePosPermissions({
        terminalKind,
        actor: admin,
        habilitaDomicilios: true,
        habilitaComandasCocina: true,
      });
      expect(p.isComandero).toBe(true);
      expect(p.canAssignStaffToOrder).toBe(false);
      expect(p.canManageCounterAndDelivery).toBe(false);
      expect(p.canChargeAndInvoiceF12).toBe(false);
      expect(p.canOpenCashDrawerF10).toBe(false);
      expect(p.canPerformCashCutShiftF4).toBe(false);
      expect(p.canManageManualTableState).toBe(false);
      expect(p.canTransferOrMergeTables).toBe(true);
      expect(p.canConvertOrderToDelivery).toBe(true);
      expect(p.canUnbindOrExitTerminalFromHeader).toBe(false);
      expect(p.canCancelCommandedWithAudit).toBe(false);
      expect(p.primaryLogoutShortcut).toBe('F4');
    }
  });

  it('4. Contexto isForeignReadOnlyTicket apaga todas las mutaciones (incluidas mesas/domicilio) pero preserva Precuenta', () => {
    const mesero = PROFILES.find((p) => p.label === 'MESERO')!.actor;
    const p = resolveEffectivePosPermissions({
      terminalKind: 'COMANDERO_PC',
      actor: mesero,
      isForeignReadOnlyTicket: true,
      habilitaDomicilios: true,
      habilitaComandasCocina: true,
    });
    expect(p.isReadOnlyTicketView).toBe(true);
    expect(p.canMutateActiveTicket).toBe(false);
    expect(p.canAddCatalogOrGroupItems).toBe(false);
    expect(p.canEditOrDeleteTicketItems).toBe(false);
    expect(p.canCancelActiveTicket).toBe(false);
    expect(p.canSendKitchenComandaF6).toBe(false);
    expect(p.canTransferOrMergeTables).toBe(false);
    expect(p.canConvertOrderToDelivery).toBe(false);
    expect(p.canRequestPrecuentaAltP).toBe(true);
  });

  it('5. Contratos estáticos de integración y cero imports next/*', () => {
    const root = resolve(__dirname, '..');
    const engineSrc = readFileSync(resolve(root, 'lib/posTerminalCapabilities.ts'), 'utf8');
    const shellSrc = readFileSync(resolve(root, 'components/pos/PosAppShell.tsx'), 'utf8');
    const desktopSrc = readFileSync(resolve(root, 'pos-desktop/main.tsx'), 'utf8');
    const invSrc = readFileSync(resolve(root, 'components/pos/PosInventoryModule.tsx'), 'utf8');
    const periphSrc = readFileSync(resolve(root, 'lib/posPeripheralManager.ts'), 'utf8');

    // Cero imports next/*
    for (const [name, src] of [
      ['lib/posTerminalCapabilities.ts', engineSrc],
      ['components/pos/PosAppShell.tsx', shellSrc],
      ['components/pos/PosInventoryModule.tsx', invSrc],
      ['lib/posPeripheralManager.ts', periphSrc],
    ] as const) {
      expect(src, `${name} no debe importar next/*`).not.toMatch(/from\s+['"]next(\/[^'"]*)?['"]/);
    }

    // PosAppShell usa resolveEffectivePosPermissions y protege Ajustes y Ctrl+Shift+Alt+D
    expect(shellSrc).toContain('resolveEffectivePosPermissions(');
    expect(shellSrc).toContain('if (!perms.canAccessSupportDiagnostics) return;');
    expect(shellSrc).toContain('if (perms.requiresAdminPinForTerminalSettings)');
    expect(shellSrc).toContain('canAdjustInventory={perms.canAdjustInventoryStock}');
    expect(shellSrc).toContain('canViewAllCajas={perms.canViewAllCashRegistersInCut}');

    // pos-desktop/main.tsx usa CONFIRMAR_IMPRESION_REMOTA y resolveEffectivePosPermissions
    expect(desktopSrc).not.toContain('MARCAR_IMPRESION_REMOTA');
    expect(desktopSrc).toContain('CONFIRMAR_IMPRESION_REMOTA');
    expect(desktopSrc).toContain('resolveEffectivePosPermissions(');

    // PosInventoryModule acepta canAdjustInventory
    expect(invSrc).toContain('canAdjustInventory?: boolean');

    // lib/posPeripheralManager.ts ya no bloquea scanLanPrinters solo a PRINCIPAL
    expect(periphSrc).not.toContain("params.rolTerminal === 'PRINCIPAL' ? scanLanPrinters()");
  });
});

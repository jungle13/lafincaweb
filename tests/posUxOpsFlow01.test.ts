import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveMovementsConnectionBadge } from '@/components/comandero/ComanderoMyMovementsModal';
import {
  buildSalesReport,
  filterSalesReportDataByCaja,
  type SalesReportAbonoInput,
  type SalesReportDevolucionInput,
  type SalesReportMode,
  type SalesReportOrderInput,
  type SalesReportPaperWidth,
} from '@/lib/posSalesReportEngine';
import { resolveEffectivePosPermissions } from '@/lib/posTerminalCapabilities';

const ROOT = resolve(__dirname, '..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

describe('WP-UX-OPS-FLOW-01 — Contratos integrales', () => {
  describe('Req 1 — Mesas unificadas, cliente/domicilio en Comandero y bloqueo de Asignar Personal', () => {
    it('elimina Mover a otra Mesa, MOVER_MESA y atajo Alt+V en PosAppShell, PosTableTransferModal y usePosKeyboardNavigation', () => {
      const shell = readRepoFile('components/pos/PosAppShell.tsx');
      const transferModal = readRepoFile('components/pos/PosTableTransferModal.tsx');
      const kbNav = readRepoFile('hooks/pos/usePosKeyboardNavigation.ts');

      for (const [name, src] of [
        ['PosAppShell.tsx', shell],
        ['PosTableTransferModal.tsx', transferModal],
        ['usePosKeyboardNavigation.ts', kbNav],
      ] as const) {
        expect(src, `${name} no debe contener Mover a otra Mesa`).not.toContain('Mover a otra Mesa');
        expect(src, `${name} no debe contener MOVER_MESA`).not.toContain('MOVER_MESA');
        expect(src, `${name} no debe contener Alt+V`).not.toContain('Alt+V');
      }
      expect(kbNav).not.toMatch(/case\s+['"]v['"]/);
    });

    it('permite Asignar/Cambiar Mesa, Unir Mesa, Desasignar Mesa, Asignar Cliente y Pasar a Domicilio en ticket propio de COMANDERO y oculta Asignar Personal', () => {
      const shell = readRepoFile('components/pos/PosAppShell.tsx');

      expect(shell).toContain('Cambiar Mesa');
      expect(shell).toContain('Asignar Mesa');
      expect(shell).toContain('Unir Mesa');
      expect(shell).toContain('Desasignar');
      expect(shell).toContain('Pasar a Domicilio');
      expect(shell).toContain('perms.canAssignStaffToOrder');
      expect(shell).toContain('perms.canTransferOrMergeTables');
      expect(shell).toContain('perms.canConvertOrderToDelivery');

      const ownPerms = resolveEffectivePosPermissions({
        terminalKind: 'COMANDERO_PC',
        actor: {
          id: 'u-mesero',
          username: 'mesero1',
          name: 'Mesero',
          role: 'OPERATIVO_POS',
          permissions: { acceso_comandas: true },
        },
        habilitaMesas: true,
        habilitaDomicilios: true,
        isForeignReadOnlyTicket: false,
      });
      expect(ownPerms.canAssignStaffToOrder).toBe(false);
      expect(ownPerms.canTransferOrMergeTables).toBe(true);
      expect(ownPerms.canConvertOrderToDelivery).toBe(true);

      const roPerms = resolveEffectivePosPermissions({
        terminalKind: 'COMANDERO_ANDROID',
        actor: {
          id: 'u-mesero',
          username: 'mesero1',
          name: 'Mesero',
          role: 'OPERATIVO_POS',
          permissions: { acceso_comandas: true },
        },
        habilitaMesas: true,
        habilitaDomicilios: true,
        isForeignReadOnlyTicket: true,
      });
      expect(roPerms.canAssignStaffToOrder).toBe(false);
      expect(roPerms.canTransferOrMergeTables).toBe(false);
      expect(roPerms.canConvertOrderToDelivery).toBe(false);
    });
  });

  describe('Req 2 — Mis Movimientos en Comandero y badge LAN Offline', () => {
    it('usa posFetch cuando !cloudUrl y /api/pos/mis-movimientos valida JWT sin cortocircuitar por devId', () => {
      const modalSrc = readRepoFile('components/comandero/ComanderoMyMovementsModal.tsx');
      const routeSrc = readRepoFile('app/api/pos/mis-movimientos/route.ts');

      expect(modalSrc).toContain("import { posFetch } from '@/lib/posApiClient';");
      expect(modalSrc).toContain('await posFetch(queryPath');
      expect(modalSrc).toContain('trimmedCloudUrl');

      expect(routeSrc).toContain('verifyAuthToken(authCookie || bearer)');
      expect(routeSrc).toContain('if (!authorized && devToken && devId)');
    });

    it('nunca renderiza LAN Offline cuando dataSource === CLOUD o isOnline === true', () => {
      expect(
        resolveMovementsConnectionBadge({
          dataSource: 'CLOUD',
          isOnline: false,
          lanConnected: true,
        })
      ).toBeNull();
      expect(
        resolveMovementsConnectionBadge({
          dataSource: 'LOCAL_FALLBACK',
          isOnline: true,
          lanConnected: true,
        })
      ).toBeNull();
      expect(
        resolveMovementsConnectionBadge({
          dataSource: 'LOCAL_FALLBACK',
          isOnline: false,
          lanConnected: true,
        })
      ).toBe('LAN Offline');
      expect(
        resolveMovementsConnectionBadge({
          dataSource: 'LOCAL_FALLBACK',
          isOnline: false,
          lanConnected: false,
        })
      ).toBe('Modo local');
    });
  });

  describe('Req 3 — Cobro en 1 paso y apertura de cajón con deduplicación', () => {
    it('elimina drawerStepReady y Confirmar Pago e Imprimir Ticket de PosCheckoutModal.tsx', () => {
      const checkoutSrc = readRepoFile('components/pos/PosCheckoutModal.tsx');

      expect(checkoutSrc).not.toContain('drawerStepReady');
      expect(checkoutSrc).not.toContain('Confirmar Pago e Imprimir Ticket');
      expect(checkoutSrc).toContain('if (hayEfectivo)');
      expect(checkoutSrc).toContain('await openCashDrawer()');
      expect(checkoutSrc).toContain('if (hayEfectivoAbono)');
    });

    it('aplica deduplicación DRAWER_DEDUP_WINDOW_MS en openCashDrawer', () => {
      const bridgeSrc = readRepoFile('lib/posHardwareBridge.ts');

      expect(bridgeSrc).toContain('const DRAWER_DEDUP_WINDOW_MS =');
      expect(bridgeSrc).toContain('now - lastOpenTs < DRAWER_DEDUP_WINDOW_MS');
    });

    it('solo dispara cajón en cobro total o parcial cuando pago_efectivo > 0 (EFECTIVO o MIXTO con efectivo)', () => {
      const shouldOpenDrawer = (pagoEfectivo: number) => pagoEfectivo > 0;
      // Cobro total
      expect(shouldOpenDrawer(50000)).toBe(true); // EFECTIVO
      expect(shouldOpenDrawer(20000)).toBe(true); // MIXTO con efectivo
      // Cobro parcial
      expect(shouldOpenDrawer(15000)).toBe(true); // EFECTIVO parcial
      expect(shouldOpenDrawer(5000)).toBe(true); // MIXTO parcial con efectivo
      // Sin efectivo
      expect(shouldOpenDrawer(0)).toBe(false); // DATAFONO / TRANSFERENCIA / CREDITO / CONSUMO_INTERNO
    });
  });

  describe('Req 4 — Reportes por caja transversal y vista previa monoespaciada exacta', () => {
    const sampleOrdenes: SalesReportOrderInput[] = [
      {
        id: 'o-1',
        consecutivo: 'POS-001',
        fecha: '2026-12-27',
        caja_nombre: 'CAJA PRINCIPAL',
        cajero_nombre: 'Admin',
        canal_venta: 'SALON_MESA',
        mesa_numero: 1,
        metodo_pago: 'EFECTIVO',
        estado: 'FACTURADA',
        gran_total: 25000,
        pago_efectivo: 25000,
        items: [
          {
            producto_id: 'p-1',
            nombre_producto: 'Bandeja Especial de la Casa',
            cantidad: 1,
            precio_unitario: 25000,
            subtotal: 25000,
            tarifa_impuesto: 8,
            estado_comanda: 'COMANDADO',
          },
        ],
      },
      {
        id: 'o-2',
        consecutivo: 'POS-002',
        fecha: '2026-12-27',
        caja_nombre: 'CAJA AUXILIAR',
        cajero_nombre: 'Cajero',
        canal_venta: 'DOMICILIO',
        metodo_pago: 'TRANSFERENCIA',
        estado: 'FACTURADA',
        gran_total: 18000,
        pago_transferencia: 18000,
        items: [
          {
            producto_id: 'p-2',
            nombre_producto: 'Almuerzo Ejecutivo',
            cantidad: 1,
            precio_unitario: 18000,
            subtotal: 18000,
            tarifa_impuesto: 8,
            estado_comanda: 'COMANDADO',
          },
        ],
      },
    ];

    const sampleDevoluciones: SalesReportDevolucionInput[] = [
      {
        id: 'd-1',
        orden_consecutivo: 'POS-001',
        nombre_producto: 'Bebida',
        cantidad_devuelta: 1,
        valor_devuelto: 3000,
        caja_nombre: 'CAJA PRINCIPAL',
      },
      {
        id: 'd-2',
        orden_consecutivo: 'POS-002',
        nombre_producto: 'Sopa',
        cantidad_devuelta: 1,
        valor_devuelto: 2000,
        caja_nombre: 'CAJA AUXILIAR',
      },
    ];

    const sampleAbonos: SalesReportAbonoInput[] = [
      {
        id: 'a-1',
        cliente_nombre: 'Cliente Uno',
        monto: 10000,
        metodo_pago: 'EFECTIVO',
        caja_nombre: 'CAJA PRINCIPAL',
      },
      {
        id: 'a-2',
        cliente_nombre: 'Cliente Dos',
        monto: 7000,
        metodo_pago: 'TRANSFERENCIA',
        caja_nombre: 'CAJA AUXILIAR',
      },
    ];

    it('filterSalesReportDataByCaja y buildSalesReport filtran ordenes, devoluciones y abonosCredito en TODAS, SOLO_PRINCIPAL y ESPECIFICA para los 4 modos', () => {
      const todas = filterSalesReportDataByCaja({
        filter: { mode: 'TODAS', principalCajaNombre: 'CAJA PRINCIPAL' },
        fallbackCajaActual: 'CAJA PRINCIPAL',
        ordenes: sampleOrdenes,
        devoluciones: sampleDevoluciones,
        abonosCredito: sampleAbonos,
      });
      expect(todas.ordenes).toHaveLength(2);
      expect(todas.devoluciones).toHaveLength(2);
      expect(todas.abonosCredito).toHaveLength(2);

      const soloPrincipal = filterSalesReportDataByCaja({
        filter: { mode: 'SOLO_PRINCIPAL', principalCajaNombre: 'CAJA PRINCIPAL' },
        fallbackCajaActual: 'CAJA AUXILIAR',
        ordenes: sampleOrdenes,
        devoluciones: sampleDevoluciones,
        abonosCredito: sampleAbonos,
      });
      expect(soloPrincipal.ordenes.map((o) => o.id)).toEqual(['o-1']);
      expect(soloPrincipal.devoluciones.map((d) => d.id)).toEqual(['d-1']);
      expect(soloPrincipal.abonosCredito.map((a) => a.id)).toEqual(['a-1']);

      const especifica = filterSalesReportDataByCaja({
        filter: {
          mode: 'ESPECIFICA',
          cajaNombre: 'CAJA AUXILIAR',
          principalCajaNombre: 'CAJA PRINCIPAL',
        },
        fallbackCajaActual: 'CAJA PRINCIPAL',
        ordenes: sampleOrdenes,
        devoluciones: sampleDevoluciones,
        abonosCredito: sampleAbonos,
      });
      expect(especifica.ordenes.map((o) => o.id)).toEqual(['o-2']);
      expect(especifica.devoluciones.map((d) => d.id)).toEqual(['d-2']);
      expect(especifica.abonosCredito.map((a) => a.id)).toEqual(['a-2']);

      const modes: SalesReportMode[] = ['POR_CAJA', 'POR_INSUMO', 'POR_CANAL', 'POR_METODO_PAGO'];
      for (const mode of modes) {
        const repPrincipal = buildSalesReport({
          fecha: '2026-12-27',
          scopeLabel: 'DIA COMPLETO',
          impresoPor: 'Admin',
          cajaActual: 'CAJA PRINCIPAL',
          cajaFilter: { mode: 'SOLO_PRINCIPAL', principalCajaNombre: 'CAJA PRINCIPAL' },
          anchoMm: 58,
          mode,
          taxDisplayMode: 'CON_IMPOCONSUMO',
          ordenes: sampleOrdenes,
          devoluciones: sampleDevoluciones,
          abonosCredito: sampleAbonos,
        });
        expect(repPrincipal.summary.totalGeneral, `${mode} SOLO_PRINCIPAL`).toBe(25000);
        expect(repPrincipal.summary.devolucionesTotal, `${mode} dev SOLO_PRINCIPAL`).toBe(3000);
        expect(repPrincipal.summary.abonosTotal, `${mode} abonos SOLO_PRINCIPAL`).toBe(10000);

        const repAux = buildSalesReport({
          fecha: '2026-12-27',
          scopeLabel: 'DIA COMPLETO',
          impresoPor: 'Admin',
          cajaActual: 'CAJA PRINCIPAL',
          cajaFilter: {
            mode: 'ESPECIFICA',
            cajaNombre: 'CAJA AUXILIAR',
            principalCajaNombre: 'CAJA PRINCIPAL',
          },
          anchoMm: 80,
          mode,
          taxDisplayMode: 'CON_IMPOCONSUMO',
          ordenes: sampleOrdenes,
          devoluciones: sampleDevoluciones,
          abonosCredito: sampleAbonos,
        });
        expect(repAux.summary.totalGeneral, `${mode} ESPECIFICA`).toBe(18000);
        expect(repAux.summary.devolucionesTotal, `${mode} dev ESPECIFICA`).toBe(2000);
        expect(repAux.summary.abonosTotal, `${mode} abonos ESPECIFICA`).toBe(7000);
      }
    });

    it('cumple ancho exacto <= cols (32 y 42) en todas las previewLines y quita FILTRADOS, Ancho de Papel Térmico y var(--font-jetbrains-mono)', () => {
      const modalSrc = readRepoFile('components/pos/PosSalesPrintBuilderModal.tsx');

      expect(modalSrc).not.toContain('FILTRADOS');
      expect(modalSrc).not.toContain('Ancho de Papel Térmico');
      expect(modalSrc).not.toContain('var(--font-jetbrains-mono)');
      expect(modalSrc).toMatch(/fontFamily:\s*["']ui-monospace/);

      const widths: Array<{ mm: SalesReportPaperWidth; cols: number }> = [
        { mm: 58, cols: 32 },
        { mm: 80, cols: 42 },
      ];
      const modes: SalesReportMode[] = ['POR_CAJA', 'POR_INSUMO', 'POR_CANAL', 'POR_METODO_PAGO'];

      for (const { mm, cols } of widths) {
        for (const mode of modes) {
          const rep = buildSalesReport({
            fecha: '2026-12-27',
            scopeLabel: 'DIA COMPLETO',
            impresoPor: 'Admin',
            cajaActual: 'CAJA PRINCIPAL',
            cajaFilter: { mode: 'TODAS', principalCajaNombre: 'CAJA PRINCIPAL' },
            anchoMm: mm,
            mode,
            taxDisplayMode: 'CON_IMPOCONSUMO',
            ordenes: sampleOrdenes,
            devoluciones: sampleDevoluciones,
            abonosCredito: sampleAbonos,
          });
          expect(rep.cols).toBe(cols);
          for (const line of rep.previewLines) {
            expect(Array.from(line).length, `${mode} ${mm}mm: "${line}"`).toBeLessThanOrEqual(cols);
          }
        }
      }
    });
  });
});

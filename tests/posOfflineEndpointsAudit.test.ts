import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calculateInsumoLineItem,
  resolveActiveCargo,
} from '@/components/pos/PosCashFlowModal';
import { COMANDERO_FORBIDDEN_ACTIONS } from '@/lib/posMultiTerminal';

const ROOT = path.resolve(__dirname, '..');
const readText = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('WP-RES-02: F8 offline-first y auditoría de endpoints online-only', () => {
  it('calcula factorPres de manera consistente en helper compartido para + Otro y submit Enter', () => {
    const insumo = {
      id: 'ins-1',
      nombre: 'Aceite Vegetal',
      categoria: 'Abarrotes',
      unidad_medida: 'Und',
      unidades_por_presentacion: 12,
    };

    const porCaja = calculateInsumoLineItem({
      nombre: 'Aceite Vegetal',
      cantidad: 2,
      montoTotal: 120000,
      unidadMedida: 'Caja',
      selectedInsumo: insumo,
    });

    expect(porCaja.cantidad).toBe(24);
    expect(porCaja.unidades_por_presentacion).toBe(12);
    expect(porCaja.presentacion_compra).toBe('CAJA');
    expect(porCaja.unidad_medida).toBe('Und');
    expect(porCaja.valor_unitario).toBe(5000);
    expect(porCaja.subtotal).toBe(120000);

    const porUnidad = calculateInsumoLineItem({
      nombre: 'Tomate',
      cantidad: 3,
      montoTotal: 9000,
      unidadMedida: 'Kg',
      selectedInsumo: null,
    });

    expect(porUnidad.cantidad).toBe(3);
    expect(porUnidad.unidades_por_presentacion).toBe(1);
    expect(porUnidad.presentacion_compra).toBe('UNIDAD');
    expect(porUnidad.valor_unitario).toBe(3000);
  });

  it('auto-selecciona el primer cargo real disponible y no depende de Personal Cocina', () => {
    const cargos = [
      { id: 'Administración' },
      { id: 'Bodega' },
      { id: 'Cocinero' },
    ];
    expect(resolveActiveCargo('Personal Cocina', cargos)).toBe('Administración');
    expect(resolveActiveCargo('', cargos)).toBe('Administración');
    expect(resolveActiveCargo('Cocinero', cargos)).toBe('Cocinero');
    expect(resolveActiveCargo('Personal Cocina', [])).toBe('');
  });

  it('bloquea CREAR_INSUMO_RAPIDO_POS en COMANDERO_FORBIDDEN_ACTIONS', () => {
    expect(COMANDERO_FORBIDDEN_ACTIONS.has('CREAR_INSUMO_RAPIDO_POS')).toBe(true);
  });

  it('elimina llamadas online-only en Domicilios, Productos F3 y KDS, y no bloquea cajón/impresión en F8', () => {
    const appShell = readText('components/pos/PosAppShell.tsx');
    expect(appShell).not.toContain('/api/admin-pos/clientes');
    expect(appShell).not.toContain("posFetch('/api/pos/kds'");
    expect(appShell).toContain("executePosAction('ACTUALIZAR_ESTADO_COCINA'");
    expect(appShell).toContain('initialInsumos={insumosCatalogo}');
    expect(appShell).toContain('operarios={operarios}');
    expect(appShell).toContain('insumosCatalogo={insumosCatalogo}');

    const products = readText('components/pos/PosProductsModule.tsx');
    expect(products).not.toContain("fetch('/api/catalogo'");

    const cashFlow = readText('components/pos/PosCashFlowModal.tsx');
    expect(cashFlow).not.toContain("useState<string>('Personal Cocina')");
    expect(cashFlow).toContain('calculateInsumoLineItem');
    expect(cashFlow).toContain('onInsumoCreated?.(nuevo)');
    expect(cashFlow).toContain('Promise.all([');
    expect(cashFlow).toContain('openCashDrawer()');
    expect(cashFlow).toContain('printSalidaEfectivoTicket(recibo)');

    const apiRoute = readText('app/api/pos/route.ts');
    expect(apiRoute).toContain("if (action === 'ACTUALIZAR_ESTADO_COCINA')");
  });

  it('implementa degradación elegante offline en vistas cloud/admin y comandero', () => {
    const crm = readText('components/pos/PosCrmOrdersModule.tsx');
    expect(crm).toContain('Modo sin internet: mostrando últimos pedidos CRM sincronizados');
    expect(crm).toContain('disabled={busyAction || lockedByOther || !isOnline}');

    const menuAdmin = readText('components/pos/PosGroupsAndMenuManager.tsx');
    expect(menuAdmin).toContain('timeoutMs: 4000');
    expect(menuAdmin).toContain('navigator.onLine === false');

    const settings = readText('components/pos/PosTerminalSettingsModal.tsx');
    expect(settings).toContain(
      'Configuración guardada en este equipo (pendiente sincronizar datos de empresa al volver internet)'
    );

    const wizard = readText('components/pos/PosFirstTimeTerminalWizard.tsx');
    expect(wizard).toContain('/lan/terminals');
    expect(wizard).toContain('/lan/bind-terminal');

    const myMovements = readText('components/comandero/ComanderoMyMovementsModal.tsx');
    expect(myMovements).toContain('navigator.onLine === false');
    expect(myMovements).toContain('preferLocalOnly || isOfflineBrowser');
  });
});

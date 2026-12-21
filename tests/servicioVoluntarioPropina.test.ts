import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ELIANA_POS_CONFIG,
  POS_CONFIG_STORAGE_KEY,
  loadElianaPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import { calcularServicioVoluntario } from '@/components/pos/PosCheckoutModal';
import { summarizePropinasTurno } from '@/components/pos/PosCashCutView';
import type { PosOrden } from '@/components/pos/types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function baseConfig(overrides: Partial<ElianaPosConfig> = {}): ElianaPosConfig {
  return {
    ...DEFAULT_ELIANA_POS_CONFIG,
    nombreComercial: 'LA FINCA TEST',
    nit: '900123456-7',
    direccion: 'Calle 1 # 2-3',
    telefono: '3001234567',
    anchoTicketMm: 58,
    ...overrides,
  };
}

describe('WP-09 Servicio Voluntario (Propina 0% / 10% / Manual)', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('activa habilitaPropinas y mantiene porcentajePropinaSugerida=0 por defecto (WP-F4-02)', () => {
    expect(DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas).toBe(true);
    expect(DEFAULT_ELIANA_POS_CONFIG.porcentajePropinaSugerida).toBe(0);
  });

  it('migra configs antiguos sin preferencia explícita y respeta desactivación explícita', () => {
    // Caso 1: objeto antiguo guardado con defaults previos (false / 0) sin flag explícito
    localStorage.setItem(
      POS_CONFIG_STORAGE_KEY,
      JSON.stringify({
        giro: 'RESTAURANTE',
        habilitaPropinas: false,
        porcentajePropinaSugerida: 0,
      })
    );
    const migrated = loadElianaPosConfig();
    expect(migrated.habilitaPropinas).toBe(true);
    expect(migrated.porcentajePropinaSugerida).toBe(0);

    // Caso 2: comercio desactiva explícitamente desde ajustes después de migración
    localStorage.setItem(
      POS_CONFIG_STORAGE_KEY,
      JSON.stringify({
        giro: 'RESTAURANTE',
        habilitaPropinas: false,
        porcentajePropinaSugerida: 0,
      })
    );
    const explicitOffAfterMigration = loadElianaPosConfig();
    expect(explicitOffAfterMigration.habilitaPropinas).toBe(false);

    // Caso 3: flag explícito en false incluso sin migración previa
    localStorage.clear();
    localStorage.setItem(
      POS_CONFIG_STORAGE_KEY,
      JSON.stringify({
        giro: 'RESTAURANTE',
        habilitaPropinas: false,
        habilitaPropinasExplicito: true,
        porcentajePropinaSugerida: 0,
      })
    );
    expect(loadElianaPosConfig().habilitaPropinas).toBe(false);
  });

  it('calcula 0%, 10% y 5% redondeados a $50 COP excluyendo costo_domicilio', () => {
    const subtotalProductos = 23333; // 10% = 2333.3 -> 2350; 5% = 1166.65 -> 1150
    const costoDomicilio = 5000;
    const baseConsumo = subtotalProductos; // nunca sumar costoDomicilio

    expect(calcularServicioVoluntario(baseConsumo, 0)).toBe(0);
    expect(calcularServicioVoluntario(baseConsumo, 0.1)).toBe(2350);
    expect(calcularServicioVoluntario(baseConsumo, 0.05)).toBe(1150);
    // Verifica que no incluye domicilio
    expect(calcularServicioVoluntario(baseConsumo, 0.1)).not.toBe(
      calcularServicioVoluntario(baseConsumo + costoDomicilio, 0.1)
    );
  });

  it('mantiene 0% de impoconsumo sobre el Servicio Voluntario en la discriminación fiscal', () => {
    const items = [{ subtotal: 30000, tarifaImpoconsumo: 8 }];
    const sinPropina = calcularDiscriminacionImpoconsumo({
      items,
      descuento: 0,
      costoDomicilio: 4000,
      propina: 0,
    });
    const conPropina = calcularDiscriminacionImpoconsumo({
      items,
      descuento: 0,
      costoDomicilio: 4000,
      propina: 3000,
    });

    expect(conPropina.baseGravable8).toBe(sinPropina.baseGravable8);
    expect(conPropina.impoconsumo8).toBe(sinPropina.impoconsumo8);
    expect(conPropina.excluido0).toBe(sinPropina.excluido0);
    expect(conPropina.propina0).toBe(3000);
  });

  it('formatea PRECUENTA en 58mm y 80mm con sugerido 10% solo en SALON_MESA', () => {
    const ticketBase = {
      titulo: 'PRECUENTA',
      consecutivo: 'ORD-100',
      fecha: '2026-12-18 22:00',
      caja: 'Caja 1',
      cajero: 'Ana',
      mesero: 'Laura',
      mesaNumero: 4,
      items: [{ nombre: 'Churrasco', cantidad: 1, precioUnitario: 35000, subtotal: 35000 }],
      subtotal: 35000,
      total: 35000,
    };

    const salon58 = formatThermalTicket(
      { ...ticketBase, canal: 'SALON_MESA' },
      baseConfig({ anchoTicketMm: 58, habilitaPropinas: true, porcentajePropinaSugerida: 10 })
    );
    expect(salon58).toContain('TOTAL CONSUMO:');
    expect(salon58).toContain('SERV. VOLUNTARIO SUG. (10%):');
    expect(salon58).toContain('TOTAL CON SERVICIO:');
    expect(salon58).toContain('3.500');
    expect(salon58).toContain('38.500');
    for (const line of salon58.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(32);
    }

    const salon80 = formatThermalTicket(
      { ...ticketBase, titulo: 'PRECUENTA', canal: 'SALON_MESA' },
      baseConfig({ anchoTicketMm: 80, habilitaPropinas: true, porcentajePropinaSugerida: 10 })
    );
    expect(salon80).toContain('TOTAL CONSUMO:');
    expect(salon80).toContain('SERV. VOLUNTARIO SUG. (10%):');
    expect(salon80).toContain('TOTAL CON SERVICIO:');
    for (const line of salon80.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(42);
    }

    // No debe aparecer en DOMICILIO ni MOSTRADOR_LLEVAR ni cuando habilitaPropinas=false
    const domicilio = formatThermalTicket(
      { ...ticketBase, canal: 'DOMICILIO', costoDomicilio: 4000, total: 39000 },
      baseConfig({ anchoTicketMm: 58, habilitaPropinas: true, porcentajePropinaSugerida: 10 })
    );
    expect(domicilio).not.toContain('SERV. VOLUNTARIO SUG.');
    expect(domicilio).not.toContain('TOTAL CON SERVICIO:');

    const mostrador = formatThermalTicket(
      { ...ticketBase, canal: 'MOSTRADOR_LLEVAR' },
      baseConfig({ anchoTicketMm: 58, habilitaPropinas: true, porcentajePropinaSugerida: 10 })
    );
    expect(mostrador).not.toContain('SERV. VOLUNTARIO SUG.');

    const deshabilitada = formatThermalTicket(
      { ...ticketBase, canal: 'SALON_MESA' },
      baseConfig({ anchoTicketMm: 58, habilitaPropinas: false, porcentajePropinaSugerida: 10 })
    );
    expect(deshabilitada).not.toContain('SERV. VOLUNTARIO SUG.');
  });

  it('imprime SERVICIO VOLUNTARIO (0%) en COMPROBANTE DE PAGO separado de BASE CONSUMO 8% e IMPOCONSUMO 8%', () => {
    const facturaSin = formatThermalTicket(
      {
        titulo: 'COMPROBANTE DE PAGO',
        consecutivo: 'FAC-200',
        fecha: '2026-12-18 22:10',
        caja: 'Caja 1',
        cajero: 'Ana',
        canal: 'SALON_MESA',
        mesaNumero: 2,
        items: [{ nombre: 'Bandeja Paisa', cantidad: 1, precioUnitario: 27000, subtotal: 27000 }],
        subtotal: 27000,
        propina: 0,
        total: 27000,
        metodoPago: 'EFECTIVO',
      },
      baseConfig({ anchoTicketMm: 80 })
    );
    const facturaCon = formatThermalTicket(
      {
        titulo: 'COMPROBANTE DE PAGO',
        consecutivo: 'FAC-201',
        fecha: '2026-12-18 22:12',
        caja: 'Caja 1',
        cajero: 'Ana',
        canal: 'SALON_MESA',
        mesaNumero: 2,
        items: [{ nombre: 'Bandeja Paisa', cantidad: 1, precioUnitario: 27000, subtotal: 27000 }],
        subtotal: 27000,
        propina: 2700,
        total: 29700,
        metodoPago: 'EFECTIVO',
      },
      baseConfig({ anchoTicketMm: 80 })
    );

    const impLineSin = facturaSin.split('\n').find((l) => l.includes('IMPOCONSUMO 8%:'));
    const impLineCon = facturaCon.split('\n').find((l) => l.includes('IMPOCONSUMO 8%:'));
    expect(impLineCon).toBe(impLineSin);
    expect(facturaCon).toContain('SERVICIO VOLUNTARIO (0%):');
    expect(facturaCon).toContain('2.700');
  });

  it('separa propinas en efectivo vs medios electrónicos y por mesero en cierre de caja', () => {
    const mkOrd = (overrides: Partial<PosOrden>): PosOrden =>
      ({
        id: 'o-1',
        consecutivo: 'FAC-1',
        fecha: '2026-12-18',
        canal_venta: 'SALON_MESA',
        estado: 'FACTURADA',
        caja_nombre: 'Caja 1',
        cajero_nombre: 'Cajera',
        mesero_nombre: 'Laura',
        subtotal_bruto: 30000,
        descuento: 0,
        impoconsumo: 2222,
        propina: 0,
        costo_domicilio: 0,
        gran_total: 30000,
        metodo_pago: 'EFECTIVO',
        pago_efectivo: 30000,
        pago_datafono: 0,
        pago_transferencia: 0,
        pago_credito: 0,
        items: [],
        ...overrides,
      }) as PosOrden;

    const resumen = summarizePropinasTurno({
      cajaNombre: 'Caja 1',
      ordenes: [
        mkOrd({ id: 'o-1', mesero_nombre: 'Laura', propina: 3000, metodo_pago: 'EFECTIVO', pago_efectivo: 33000 }),
        mkOrd({
          id: 'o-2',
          mesero_nombre: 'Laura',
          propina: 2000,
          metodo_pago: 'DATAFONO',
          pago_efectivo: 0,
          pago_datafono: 22000,
        }),
        mkOrd({
          id: 'o-3',
          mesero_nombre: 'Carlos',
          propina: 4000,
          metodo_pago: 'MIXTO',
          pago_efectivo: 20000,
          pago_transferencia: 20000,
        }),
        mkOrd({
          id: 'o-4',
          mesero_nombre: 'Otro',
          propina: 5000,
          metodo_pago: 'CONSUMO_INTERNO',
          pago_efectivo: 0,
        }),
      ],
    });

    expect(resumen.total).toBe(9000);
    expect(resumen.efectivo).toBe(5000); // 3000 de o-1 + 2000 (50%) de o-3
    expect(resumen.electronico).toBe(4000); // 2000 de o-2 + 2000 (50%) de o-3
    expect(resumen.porMesero).toEqual([
      { mesero: 'Laura', total: 5000, efectivo: 3000, electronico: 2000, cantidadOrdenes: 2 },
      { mesero: 'Carlos', total: 4000, efectivo: 2000, electronico: 2000, cantidadOrdenes: 1 },
    ]);
  });
});

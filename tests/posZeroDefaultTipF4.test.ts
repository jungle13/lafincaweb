import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ELIANA_POS_CONFIG,
  POS_CONFIG_STORAGE_KEY,
  getPresetForGiro,
  loadElianaPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import { formatThermalTicket, type ThermalTicketData } from '@/lib/posHardwareBridge';
import { createOptimisticOrderBase } from '@/lib/posOptimisticEngine';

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

function flattenText(raw: string): string {
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function makeConfig(overrides: Partial<ElianaPosConfig> = {}): ElianaPosConfig {
  return {
    ...DEFAULT_ELIANA_POS_CONFIG,
    nombreComercial: 'LA FINCA CAMPESTRE',
    nit: '900123456-7',
    direccion: 'Calle 10 # 20-30',
    telefono: '3001234567',
    anchoTicketMm: 58,
    ...overrides,
  };
}

function makeTicket(overrides: Partial<ThermalTicketData> = {}): ThermalTicketData {
  return {
    titulo: 'PRECUENTA',
    consecutivo: 'POS-900',
    fecha: '2026-12-20 18:00',
    caja: 'Caja Principal',
    cajero: 'Camila',
    mesero: 'Laura',
    canal: 'SALON_MESA',
    mesaNumero: 5,
    items: [
      {
        nombre: 'Punta de Anca',
        cantidad: 1,
        precioUnitario: 40000,
        subtotal: 40000,
        tarifaImpoconsumo: 8,
      },
    ],
    subtotal: 40000,
    total: 40000,
    ...overrides,
  };
}

describe('WP-F4-02: Propina 0% por defecto y preservación de hooks voluntarios', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mantiene porcentajePropinaSugerida = 0 en defaults y preset RESTAURANTE', () => {
    expect(DEFAULT_ELIANA_POS_CONFIG.porcentajePropinaSugerida).toBe(0);
    expect(DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas).toBe(true);
    expect(getPresetForGiro('RESTAURANTE').porcentajePropinaSugerida).toBe(0);

    // Migración de localStorage con 10% heredado no explícito lo normaliza a 0%
    localStorage.setItem(
      POS_CONFIG_STORAGE_KEY,
      JSON.stringify({
        giro: 'RESTAURANTE',
        habilitaPropinas: true,
        porcentajePropinaSugerida: 10,
      })
    );
    localStorage.setItem('eliana_migrated_propinas_v1', '1');
    const migrated = loadElianaPosConfig();
    expect(migrated.porcentajePropinaSugerida).toBe(0);
    expect(migrated.habilitaPropinas).toBe(true);

    // Si el usuario vuelve a configurar explícitamente 10% tras la migración, se respeta
    localStorage.setItem(
      POS_CONFIG_STORAGE_KEY,
      JSON.stringify({
        giro: 'RESTAURANTE',
        habilitaPropinas: true,
        porcentajePropinaSugerida: 10,
      })
    );
    expect(loadElianaPosConfig().porcentajePropinaSugerida).toBe(10);
  });

  it('PosCheckoutModal usa orden [0, 0.05, 0.1], resetea propinaValor a 0 al cambiar orden y no resalta 10% en azul cuando está inactivo', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'components/pos/PosCheckoutModal.tsx'),
      'utf8'
    );
    expect(src).toContain('[0, 0.05, 0.1].map((pct)');
    expect(src).not.toContain('[0, 0.1, 0.05].map((pct)');
    expect(src).not.toContain('bg-blue-100/80 hover:bg-blue-100 border-blue-300 text-blue-900');
    expect(src).toContain('useState(0)');
    expect(src).toMatch(/useEffect\(\(\)\s*=>\s*\{\s*setPropinaValor\(0\);\s*\},\s*\[ordenActiva\.id\]\)/);
  });

  it('PRECUENTA por defecto no pre-calcula ni suma 10% en ningún canal y conserva el mensaje voluntario', () => {
    const cfgDefault = makeConfig();
    expect(cfgDefault.porcentajePropinaSugerida).toBe(0);

    const canales: Array<{
      canal: 'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO';
      consecutivo?: string;
      costoDomicilio?: number;
      total: number;
    }> = [
      { canal: 'SALON_MESA', total: 40000 },
      { canal: 'MOSTRADOR_LLEVAR', total: 40000 },
      { canal: 'DOMICILIO', costoDomicilio: 5000, total: 45000 },
      { canal: 'DOMICILIO', consecutivo: 'CRM-PED-12', costoDomicilio: 5000, total: 45000 },
    ];

    for (const c of canales) {
      const raw = formatThermalTicket(
        makeTicket({
          titulo: 'PRECUENTA',
          canal: c.canal,
          consecutivo: c.consecutivo ?? 'POS-900',
          costoDomicilio: c.costoDomicilio ?? 0,
          total: c.total,
        }),
        cfgDefault
      );
      expect(raw).not.toContain('SERV. VOLUNTARIO SUG.');
      expect(raw).not.toContain('TOTAL CON SERVICIO:');
      expect(raw).toContain(`TOTAL A PAGAR:`);
      expect(raw).toContain(c.total.toLocaleString('es-CO'));
      expect(flattenText(raw)).toContain(
        '¿Te gustó nuestro sabor y servicio? Puedes Sumar una Propina Voluntaria'
      );
    }

    // Si se configura explícitamente > 0, sí muestra la línea opcional
    const conSugerencia = formatThermalTicket(
      makeTicket({ titulo: 'PRECUENTA', canal: 'SALON_MESA', total: 40000 }),
      makeConfig({ porcentajePropinaSugerida: 10 })
    );
    expect(conSugerencia).toContain('SERV. VOLUNTARIO SUG. (10%):');
    expect(conSugerencia).toContain('TOTAL CON SERVICIO:');
  });

  it('COMPROBANTE DE PAGO conserva intacto el mensaje de propina voluntaria', () => {
    const raw = formatThermalTicket(
      makeTicket({
        titulo: 'COMPROBANTE DE PAGO',
        metodoPago: 'EFECTIVO',
        propina: 0,
      }),
      makeConfig()
    );
    expect(flattenText(raw)).toContain(
      '¡Gracias por elegirnos! Recuerda que la propina es voluntaria y reconoce el trabajo de nuestro equipo.'
    );
    expect(raw).not.toContain('SERV. VOLUNTARIO (0%):');
    expect(raw).not.toContain('SERVICIO VOLUNTARIO (0%):');
  });

  it('createOptimisticOrderBase inicializa propina = 0 en Salón, Mostrador y Domicilio', () => {
    for (const canalVenta of ['SALON_MESA', 'MOSTRADOR_LLEVAR', 'DOMICILIO'] as const) {
      const ord = createOptimisticOrderBase({
        cajaNombre: 'Caja Principal',
        cajeroNombre: 'Camila',
        canalVenta,
        mesaNumero: canalVenta === 'SALON_MESA' ? 3 : null,
        costoDomicilio: canalVenta === 'DOMICILIO' ? 5000 : 0,
      });
      expect(ord.propina).toBe(0);
    }
  });
});

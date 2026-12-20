import { describe, expect, it } from 'vitest';
import { DEFAULT_ELIANA_POS_CONFIG, type ElianaPosConfig } from '@/lib/posConfig';
import { formatThermalTicket, type ThermalTicketData } from '@/lib/posHardwareBridge';

function makeConfig(overrides: Partial<ElianaPosConfig> = {}): ElianaPosConfig {
  return {
    ...DEFAULT_ELIANA_POS_CONFIG,
    nombreComercial: 'LA FINCA CAMPESTRE RESTAURANTE',
    subtituloComercial: 'Lema Fiscal Exclusivo 2026',
    nit: '900123456-7',
    direccion: 'Calle 45 # 12-34 Barrio El Prado',
    telefono: '3109998877',
    mensajePieTicket: 'Gracias comercial generico',
    anchoTicketMm: 58,
    habilitaPropinas: true,
    porcentajePropinaSugerida: 10,
    ...overrides,
  };
}

function assertMaxWidth(raw: string, maxCols: number) {
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    expect(line.length).toBeLessThanOrEqual(maxCols);
  }
}

function flattenText(raw: string): string {
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function baseTicket(overrides: Partial<ThermalTicketData> = {}): ThermalTicketData {
  return {
    titulo: 'COMPROBANTE DE PAGO',
    consecutivo: 'POS-1042',
    fecha: '2026-12-20 14:35',
    caja: 'Caja Principal',
    cajero: 'Camila',
    mesero: 'Laura',
    canal: 'SALON_MESA',
    mesaNumero: 7,
    items: [
      {
        nombre: 'Churrasco Especial',
        cantidad: 2,
        precioUnitario: 38000,
        subtotal: 76000,
        tarifaImpoconsumo: 8,
        notas: 'Término medio',
      },
    ],
    subtotal: 76000,
    total: 76000,
    metodoPago: 'EFECTIVO',
    ...overrides,
  };
}

describe('WP-F3-05: Tirillas Térmicas Colombia (58mm y 80mm)', () => {
  it('usa títulos únicos sin "/" y soporta flag facturacionElectronicaDianActiva', () => {
    expect(DEFAULT_ELIANA_POS_CONFIG.facturacionElectronicaDianActiva).toBe(false);

    const titulos = [
      'COMPROBANTE DE PAGO',
      'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS',
      'PRECUENTA',
      'ORDEN DE DESPACHO',
      'COMANDA COCINA',
      'COMANDA BARRA',
      'ANULACIÓN DE COMANDA',
    ];

    for (const titulo of titulos) {
      expect(titulo).not.toContain('/');
      const out58 = formatThermalTicket(baseTicket({ titulo }), makeConfig({ anchoTicketMm: 58 }));
      const out80 = formatThermalTicket(baseTicket({ titulo }), makeConfig({ anchoTicketMm: 80 }));
      expect(out58).toContain(titulo.slice(0, Math.min(titulo.length, 18)));
      expect(out80).toContain(titulo);
      assertMaxWidth(out58, 32);
      assertMaxWidth(out80, 42);
    }

    const docEquiv = formatThermalTicket(
      baseTicket({ titulo: 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS' }),
      makeConfig({ anchoTicketMm: 80, facturacionElectronicaDianActiva: true })
    );
    expect(docEquiv).toContain('DOCUMENTO EQUIVALENTE ELECTRÓNICO POS');
    expect(flattenText(docEquiv)).toContain(
      'Documento interno de control - No equivale a factura electrónica'
    );
  });

  it('respeta ancho estricto <= 32 cols (58mm) y <= 42 cols (80mm) en todas las variantes', () => {
    const variantes: ThermalTicketData[] = [
      baseTicket({ titulo: 'COMPROBANTE DE PAGO', subtitulo: 'COPIA' }),
      baseTicket({ titulo: 'DOCUMENTO EQUIVALENTE ELECTRÓNICO POS' }),
      baseTicket({ titulo: 'PRECUENTA', canal: 'SALON_MESA' }),
      baseTicket({
        titulo: 'ORDEN DE DESPACHO',
        subtitulo: '*** COBRO CONTRAENTREGA (PENDIENTE EN CAJA) ***',
        canal: 'DOMICILIO',
        clienteNombre: 'Carlos Andres Mendoza Ruiz',
        clienteTelefono: '3001234567',
        clienteDireccion: 'Carrera 43A # 10-50 Apto 902',
        costoDomicilio: 5000,
        total: 81000,
      }),
      baseTicket({ titulo: 'COMANDA COCINA', subtitulo: '*** REENVÍO ***' }),
      baseTicket({ titulo: 'COMANDA BARRA' }),
      baseTicket({ titulo: 'ANULACIÓN DE COMANDA', subtitulo: 'NO PREPARAR / ITEM DEVUELTO' }),
    ];

    for (const v of variantes) {
      assertMaxWidth(formatThermalTicket(v, makeConfig({ anchoTicketMm: 58 })), 32);
      assertMaxWidth(formatThermalTicket(v, makeConfig({ anchoTicketMm: 80 })), 42);
    }
  });

  it('COMANDA y ANULACIÓN DE COMANDA omiten cabecera comercial, precios, impuestos y totales incluso si total > 0', () => {
    const comandaItems = [
      {
        nombre: 'Bandeja Especial',
        cantidad: 1,
        precioUnitario: 28000,
        subtotal: 28000,
        notas: 'Sin aguacate',
        componentesCompuesto: [
          {
            grupo: 'Proteína',
            opcion: 'Carne Asada (+$5.000)',
            precio_adicional: 5000,
          },
          {
            grupo: 'Principio',
            opcion: 'Fríjoles',
            precio_adicional: 0,
          },
          {
            grupo: 'Sopa',
            opcion: 'Sancocho',
            precio_adicional: 0,
          },
        ],
      },
    ];

    for (const titulo of ['COMANDA COCINA', 'COMANDA BARRA', 'ANULACIÓN DE COMANDA']) {
      const out58 = formatThermalTicket(
        baseTicket({
          titulo,
          notaGeneral: 'Bien caliente [REF-OFFLINE: OFF-C1-261220-004] para llevar',
          items: comandaItems,
          subtotal: 28000,
          total: 28000,
        }),
        makeConfig({ anchoTicketMm: 58 })
      );

      assertMaxWidth(out58, 32);
      // Cero cabecera comercial
      expect(out58).not.toContain('LA FINCA CAMPESTRE');
      expect(out58).not.toContain('900123456-7');
      expect(out58).not.toContain('Calle 45');
      expect(out58).not.toContain('3109998877');
      expect(out58).not.toContain('Lema Fiscal');
      expect(out58).not.toContain('Caja:');
      expect(out58).not.toContain('Cajero:');
      // Cero precios, impuestos, totales y pie comercial
      expect(out58).not.toContain('$');
      expect(out58).not.toContain('28.000');
      expect(out58).not.toContain('5.000');
      expect(out58).not.toContain('SUBTOTAL');
      expect(out58).not.toContain('IMPOCONSUMO');
      expect(out58).not.toContain('TOTAL');
      expect(out58).not.toContain('PROPINA');
      expect(out58).not.toContain('Gracias comercial');
      // Cabecera operativa mínima y nota limpia sin [REF-OFFLINE: ...]
      expect(out58).toContain('MESA 7');
      expect(out58).toContain('POS-1042');
      expect(out58).toContain('Mesero: Laura');
      expect(out58).toContain('Hora: 14:35');
      expect(out58).toContain('NOTA: Bien caliente para llevar');
      expect(out58).not.toContain('REF-OFFLINE');
      // Ítems y modificadores sin precios
      expect(out58).toContain('1x Bandeja Especial');
      expect(out58).toContain('Carne Asada');
      expect(out58).toContain('Fríjoles');
      expect(out58).toContain('Sancocho');
      expect(out58).toContain('Sin aguacate');
    }
  });

  it('incluye TOTAL A PAGAR, pies legales exactos y textos exactos de propina voluntaria', () => {
    const precuenta58 = formatThermalTicket(
      baseTicket({ titulo: 'PRECUENTA', canal: 'SALON_MESA' }),
      makeConfig({ anchoTicketMm: 58, habilitaPropinas: true, porcentajePropinaSugerida: 10 })
    );
    const precuentaFlat = flattenText(precuenta58);
    expect(precuenta58).toContain('TOTAL CONSUMO:');
    expect(precuenta58).toContain('SERV. VOLUNTARIO SUG. (10%):');
    expect(precuenta58).toContain('TOTAL CON SERVICIO:');
    expect(precuenta58).toContain('TOTAL A PAGAR:');
    expect(precuentaFlat).toContain(
      '¿Te gustó nuestro sabor y servicio? Puedes Sumar una Propina Voluntaria'
    );
    expect(precuentaFlat).toContain('Detalle de consumo - No válido como factura');
    assertMaxWidth(precuenta58, 32);

    const comprobante80 = formatThermalTicket(
      baseTicket({ titulo: 'COMPROBANTE DE PAGO' }),
      makeConfig({ anchoTicketMm: 80 })
    );
    const comprobanteFlat = flattenText(comprobante80);
    expect(comprobante80).toContain('TOTAL A PAGAR:');
    expect(comprobanteFlat).toContain(
      '¡Gracias por elegirnos! Recuerda que la propina es voluntaria y reconoce el trabajo de nuestro equipo.'
    );
    expect(comprobanteFlat).toContain(
      'Documento interno de control - No equivale a factura electrónica'
    );
    assertMaxWidth(comprobante80, 42);

    const despacho58 = formatThermalTicket(
      baseTicket({
        titulo: 'ORDEN DE DESPACHO',
        subtitulo: '*** COBRO CONTRAENTREGA (PENDIENTE EN CAJA) ***',
        canal: 'DOMICILIO',
        costoDomicilio: 4000,
        total: 80000,
      }),
      makeConfig({ anchoTicketMm: 58 })
    );
    expect(despacho58).toContain('TOTAL A PAGAR:');
    expect(despacho58).toContain('ORDEN DE DESPACHO');
    assertMaxWidth(despacho58, 32);
  });
});

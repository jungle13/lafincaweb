import { describe, expect, it } from 'vitest';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import {
  formatDetailedSalesStripTicket,
  formatPeripheralTestSlip,
  formatReciboCajaTicket,
  formatSalidaEfectivoThermalTicket,
  formatThermalTicket,
} from '@/lib/posHardwareBridge';
import {
  canTerminalOpenDrawer,
  getAccessibleDrawersForTerminal,
  resolvePrinterForAction,
} from '@/lib/posPeripheralManager';
import { isComanderoActionAllowed } from '@/lib/posMultiTerminal';
import { mergeKdsOrdenesWithPendingLocks } from '@/components/cocina/KitchenKanbanBoard';
import type { PosCaja, PosDispositivo, PosOrden } from '@/components/pos/types';

function assertMaxCols(rawText: string, maxCols = 32) {
  const lines = rawText.replace(/\r/g, '').split('\n');
  for (const l of lines) {
    expect(l.length).toBeLessThanOrEqual(maxCols);
  }
}

describe('ELIANA POS v1.8.0: Estándar 58mm, Periféricos, KDS y Cancelación', () => {
  it('mantiene todas las líneas <= 32 columnas en papel 58mm para las 5 familias de tirillas', () => {
    const cfg58 = {
      ...DEFAULT_ELIANA_POS_CONFIG,
      anchoTicketMm: 58 as const,
      nombreComercial: 'RESTAURANTE CHOCLOS Y ASADOS LA FINCA CAMPESTRE',
      direccion: 'Calle 45 Norte # 12B - 89 Barrio La Flora Cali',
      telefono: '3101234567',
    };

    const ventaRaw = formatThermalTicket(
      {
        titulo: 'FACTURA DE VENTA POS',
        consecutivo: 'POS-261203-01099',
        fecha: '03/12/2026 17:45',
        caja: 'CAJA PRINCIPAL',
        cajero: 'ADMINISTRADORA GENERAL',
        canal: 'DOMICILIO',
        clienteNombre: 'Juan Carlos Aristizabal Quintero',
        clienteDireccion: 'Carrera 100 # 15-45 Torre 4 Apto 802 Ciudad Jardin',
        items: [
          {
            nombre: 'Promocion Baby Beef 2x1 con Papas Criollas y Ensalada',
            cantidad: 2,
            precioUnitario: 106000,
            subtotal: 212000,
            notas: 'Termino tres cuartos sin cebolla por favor',
          },
        ],
        subtotal: 212000,
        costoDomicilio: 6000,
        total: 218000,
        metodoPago: 'TRANSFERENCIA BANCOLOMBIA',
      },
      cfg58
    );
    assertMaxCols(ventaRaw, 32);

    const comandaRaw = formatThermalTicket(
      {
        titulo: 'COMANDA COCINA PARRILLA',
        consecutivo: 'MESA-09',
        fecha: '03/12/2026 17:46',
        caja: 'COMANDERO 1',
        cajero: 'JOHANNA',
        canal: 'SALON_MESA',
        mesaNumero: 9,
        items: [
          {
            nombre: 'Punta de Anca Especial 400gr con Patacon',
            cantidad: 3,
            precioUnitario: 0,
            subtotal: 0,
            notas: 'Bien asada sin chimichurri',
          },
        ],
        subtotal: 0,
        total: 0,
      },
      cfg58
    );
    assertMaxCols(comandaRaw, 32);

    const rcRaw = formatReciboCajaTicket(
      {
        consecutivo: 'RC-00145',
        fecha: '2026-12-03',
        hora: '17:50',
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'MARIA',
        clasificacion: 'Costo / Insumo',
        categoria: 'Carnes y Proteínas',
        concepto: 'Compra urgente de lomo fino y hielo',
        beneficiario: 'Distribuidora Carnes del Valle SAS',
        valor: 385000,
      },
      cfg58
    );
    assertMaxCols(rcRaw, 32);

    const salidaRaw = formatSalidaEfectivoThermalTicket(
      {
        consecutivo: 'RC-00146',
        fecha: '2026-12-03',
        hora: '17:51',
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'MARIA',
        clasificacion: 'Préstamo / Cuenta por Cobrar',
        categoria: 'CxC Empleados (Créditos y Préstamos)',
        concepto: 'Anticipo quincena colaborador',
        beneficiario: 'Jhonatan Ospina',
        valor: 150000,
      },
      cfg58
    );
    assertMaxCols(salidaRaw, 32);

    const tiraRaw = formatDetailedSalesStripTicket(
      {
        fecha: '2026-12-03',
        scopeLabel: 'Todo el dia',
        impresoPor: 'ADMIN',
        cajaActual: 'CAJA PRINCIPAL',
        ordenes: [
          {
            id: 'o-1',
            consecutivo: 'POS-261203-01099',
            caja_nombre: 'CAJA PRINCIPAL',
            cajero_nombre: 'MARIA',
            mesero_nombre: 'JOHANNA',
            canal_venta: 'SALON_MESA',
            mesa_numero: 5,
            metodo_pago: 'EFECTIVO',
            gran_total: 106000,
            pago_efectivo: 106000,
            items: [
              {
                nombre_producto: 'Promocion Baby Beef 2x1 Especial',
                cantidad: 1,
                precio_unitario: 106000,
                subtotal: 106000,
              },
            ],
          },
        ],
        devoluciones: [],
      },
      cfg58
    );
    assertMaxCols(tiraRaw, 32);

    const slipRaw = formatPeripheralTestSlip({
      nombre: 'Impresora 3nStar RPT006 Caja Principal',
      conexion: 'Red Ethernet',
      direccion: '192.168.1.200:9100',
      anchoMm: 58,
    });
    assertMaxCols(slipRaw, 32);
  });

  it('aplica aislamiento de permisos de monedero e impresoras por rol de terminal', () => {
    const disp1: PosDispositivo = {
      id: 'd-1',
      nombre: 'Impresora Principal',
      tipo: 'IMPRESORA_TERMICA',
      conexion: 'LAN_9100',
      direccion: '192.168.1.200:9100',
      rol_uso: 'RECIBOS_CAJA',
      tiene_monedero_rj11: true,
      nombre_monedero: 'Monedero Principal',
      modelo_hardware: '3NSTAR_RPT006',
      ancho_papel: 58,
      es_contingencia_cocina: false,
      estado_conexion: 'ONLINE',
      activo: true,
    };
    const disp2: PosDispositivo = {
      ...disp1,
      id: 'd-2',
      nombre: 'Impresora Auxiliar',
      direccion: '192.168.1.201:9100',
      nombre_monedero: 'Monedero Auxiliar',
    };

    const cajaPrincipal: PosCaja = {
      id: 'c-1',
      nombre: 'CAJA PRINCIPAL',
      es_principal: true,
      tipo_terminal: 'CAJA_COBRO',
      impresora_recibos_id: 'd-1',
      monedero_dispositivo_id: 'd-1',
    };
    const cajaAuxiliar: PosCaja = {
      id: 'c-2',
      nombre: 'CAJA AUXILIAR',
      es_principal: false,
      tipo_terminal: 'CAJA_COBRO',
      impresora_recibos_id: 'd-2',
      monedero_dispositivo_id: 'd-2',
    };
    const comandero: PosCaja = {
      id: 'c-3',
      nombre: 'COMANDERO CELULAR 1',
      es_principal: false,
      tipo_terminal: 'COMANDERO_SALON',
      impresora_comandas_id: 'd-2',
    };

    expect(getAccessibleDrawersForTerminal(cajaPrincipal, [disp1, disp2])).toHaveLength(2);
    expect(getAccessibleDrawersForTerminal(cajaAuxiliar, [disp1, disp2]).map((d) => d.id)).toEqual(['d-2']);
    expect(getAccessibleDrawersForTerminal(comandero, [disp1, disp2])).toEqual([]);

    expect(canTerminalOpenDrawer(cajaPrincipal, 'd-2').ok).toBe(true);
    expect(canTerminalOpenDrawer(cajaAuxiliar, 'd-1').ok).toBe(false);
    expect(canTerminalOpenDrawer(comandero, 'd-1').ok).toBe(false);

    const routeComanda = resolvePrinterForAction({
      purpose: 'COMANDA',
      currentCaja: comandero,
      cajasCatalogo: [cajaPrincipal, cajaAuxiliar, comandero],
      dispositivos: [disp1, disp2],
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    expect(routeComanda.direccion).toBe('192.168.1.201:9100');
  });

  it('permite cancelar tickets no comandados en comandero sin PIN y evita rebote KDS en polling', () => {
    expect(isComanderoActionAllowed('ANULAR_ORDEN_COMPLETA', true, 'PENDIENTE')).toEqual({
      allowed: true,
      requiresSupervisor: false,
    });
    expect(isComanderoActionAllowed('ANULAR_ORDEN_COMPLETA', true, 'COMANDADO')).toEqual({
      allowed: true,
      requiresSupervisor: true,
    });

    const lockMap = {
      'ord-1': { estado: 'PREPARANDO' as const, expiresAt: Date.now() + 5000 },
    };
    const stalePoll: PosOrden[] = [
      {
        id: 'ord-1',
        consecutivo: 'POS-1',
        fecha: '2026-12-03',
        caja_nombre: 'CAJA 1',
        cajero_nombre: 'ADMIN',
        mesero_nombre: null,
        canal_venta: 'SALON_MESA',
        mesa_numero: 1,
        cliente_nombre: null,
        cliente_telefono: null,
        cliente_direccion: null,
        domiciliario_nombre: null,
        costo_domicilio: 0,
        estado_domicilio: null,
        estado: 'ABIERTA',
        estado_cocina: 'NUEVO',
        subtotal_bruto: 20000,
        descuento: 0,
        propina: 0,
        gran_total: 20000,
        metodo_pago: 'EFECTIVO',
        pago_efectivo: 0,
        pago_datafono: 0,
        pago_transferencia: 0,
        precuenta_impresa_veces: 0,
        items: [],
      },
    ];
    const merged = mergeKdsOrdenesWithPendingLocks(stalePoll, lockMap, Date.now());
    expect(merged[0].estado_cocina).toBe('PREPARANDO');
  });

  it('bloquea GUARDAR_OPCIONES_MENU_DIA y cajón monedero en comandero, y resuelve impresora_recibos_id para PRECUENTA', () => {
    const guard = isComanderoActionAllowed('GUARDAR_OPCIONES_MENU_DIA', true);
    expect(guard.allowed).toBe(false);

    const comandero: PosCaja = {
      id: 'caja-cmd-1',
      nombre: 'COMANDERO SALON 1',
      es_principal: false,
      tipo_terminal: 'COMANDERO_SALON',
      activa: true,
      impresora_recibos_id: 'imp-prefactura-salon',
      impresora_comandas_id: 'imp-cocina',
      monedero_dispositivo_id: null,
    };
    const principal: PosCaja = {
      id: 'caja-prin-1',
      nombre: 'CAJA PRINCIPAL',
      es_principal: true,
      tipo_terminal: 'CAJA_COBRO',
      activa: true,
      impresora_recibos_id: 'imp-caja-principal',
      impresora_comandas_id: 'imp-cocina',
      monedero_dispositivo_id: 'mon-1',
    };
    const dispositivos: PosDispositivo[] = [
      {
        id: 'imp-prefactura-salon',
        nombre: 'Térmica Barra Salón',
        tipo: 'IMPRESORA_TERMICA',
        rol_uso: 'RECIBOS_CAJA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.210:9100',
        ancho_papel: 58,
        tiene_monedero_rj11: false,
        modelo_hardware: '',
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
      {
        id: 'imp-caja-principal',
        nombre: 'Térmica Caja',
        tipo: 'IMPRESORA_TERMICA',
        rol_uso: 'RECIBOS_CAJA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.200:9100',
        ancho_papel: 58,
        tiene_monedero_rj11: false,
        modelo_hardware: '',
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
      {
        id: 'imp-cocina',
        nombre: 'Térmica Cocina',
        tipo: 'IMPRESORA_TERMICA',
        rol_uso: 'COMANDAS_COCINA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.205:9100',
        ancho_papel: 58,
        tiene_monedero_rj11: false,
        modelo_hardware: '',
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
    ];

    expect(canTerminalOpenDrawer(comandero, 'mon-1').ok).toBe(false);
    expect(getAccessibleDrawersForTerminal(comandero, dispositivos)).toEqual([]);

    const resolved = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: comandero,
      cajasCatalogo: [principal, comandero],
      dispositivos,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    expect(resolved.direccion).toBe('192.168.1.210:9100');
    expect(resolved.dispositivo?.nombre).toBe('Térmica Barra Salón');
  });
});

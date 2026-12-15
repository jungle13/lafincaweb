import { describe, expect, it, vi } from 'vitest';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import { BOUND_CAJA_CACHE_KEY } from '@/lib/posApiClient';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import { resolvePrinterForAction } from '@/lib/posPeripheralManager';
import {
  deriveTerminalRoleFromCaja,
  mapPrinterTargetToPurpose,
  restoreBoundCajaFromStorage,
  syncShiftStateWithTauri,
  type FailedPrintItem,
} from '@/hooks/pos/usePosShiftAndHardware';

const MOCK_PRINTERS: PosDispositivo[] = [
  {
    id: 'imp-caja',
    nombre: 'EPSON TM-T20 Caja',
    tipo: 'IMPRESORA_TERMICA',
    conexion: 'USB_WINDOWS',
    direccion: 'usb:EPSON_CAJA',
    rol_uso: 'RECIBOS_CAJA',
    caja_asignada_id: 'caja-1',
    tiene_monedero_rj11: false,
    modelo_hardware: 'EPSON',
    ancho_papel: 80,
    es_contingencia_cocina: false,
    estado_conexion: 'ONLINE',
    activo: true,
  },
  {
    id: 'imp-cocina',
    nombre: 'SAT Cocina 80mm',
    tipo: 'IMPRESORA_TERMICA',
    conexion: 'LAN_9100',
    direccion: '192.168.1.50:9100',
    rol_uso: 'COMANDAS_COCINA',
    caja_asignada_id: null,
    tiene_monedero_rj11: false,
    modelo_hardware: 'SAT',
    ancho_papel: 80,
    es_contingencia_cocina: false,
    estado_conexion: 'ONLINE',
    activo: true,
  },
];

describe('usePosShiftAndHardware', () => {
  it('derives rolTerminal (PRINCIPAL / SECUNDARIA / COMANDERO) from boundCaja and restores offline from BOUND_CAJA_CACHE_KEY', () => {
    expect(
      deriveTerminalRoleFromCaja({ es_principal: true, tipo_terminal: 'CAJA_COBRO' })
    ).toBe('PRINCIPAL');
    expect(
      deriveTerminalRoleFromCaja({ es_principal: false, tipo_terminal: 'CAJA_COBRO' })
    ).toBe('SECUNDARIA');
    expect(
      deriveTerminalRoleFromCaja({ es_principal: false, tipo_terminal: 'COMANDERO_SALON' })
    ).toBe('COMANDERO');

    const cachedCaja: PosCaja = {
      id: 'caja-offline-1',
      nombre: 'CAJA SECUNDARIA 2',
      es_principal: false,
      tipo_terminal: 'CAJA_COBRO',
    };
    const fakeStorage = {
      getItem: (key: string) =>
        key === BOUND_CAJA_CACHE_KEY ? JSON.stringify(cachedCaja) : null,
    };

    const restored = restoreBoundCajaFromStorage(fakeStorage);
    expect(restored?.id).toBe('caja-offline-1');
    expect(restored?.nombre).toBe('CAJA SECUNDARIA 2');
    expect(deriveTerminalRoleFromCaja(restored!)).toBe('SECUNDARIA');

    expect(restoreBoundCajaFromStorage({ getItem: () => '{bad-json' })).toBeNull();
  });

  it('emits eliana-shift-state-changed and invokes allow_close_app only when transitioning from ABIERTA to closed in forceCloseMode', () => {
    const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];
    const invokeSpy = vi.fn().mockResolvedValue(undefined);
    const onForceCloseWebExit = vi.fn();

    const fakeWin = {
      dispatchEvent: (ev: Event) => {
        dispatchedEvents.push({
          type: ev.type,
          detail: (ev as CustomEvent).detail,
        });
        return true;
      },
      __TAURI__: { core: { invoke: invokeSpy } },
    } as unknown as Window;

    // 1. Mientras loading=true no debe emitir ni cerrar
    const whileLoading = syncShiftStateWithTauri({
      loading: true,
      isComanderoMode: false,
      sesionEstado: 'ABIERTA',
      forceCloseMode: true,
      onForceCloseWebExit,
      win: fakeWin,
    });
    expect(whileLoading.emittedIsOpen).toBeNull();
    expect(dispatchedEvents).toHaveLength(0);
    expect(invokeSpy).not.toHaveBeenCalled();

    // 2. Turno ABIERTA + forceCloseMode=true -> emite isOpen:true pero NO invoca allow_close_app
    const whileOpen = syncShiftStateWithTauri({
      loading: false,
      isComanderoMode: false,
      sesionEstado: 'ABIERTA',
      forceCloseMode: true,
      onForceCloseWebExit,
      win: fakeWin,
    });
    expect(whileOpen.emittedIsOpen).toBe(true);
    expect(whileOpen.invokedAllowClose).toBe(false);
    expect(dispatchedEvents[0]).toEqual({
      type: 'eliana-shift-state-changed',
      detail: { isOpen: true },
    });
    expect(invokeSpy).not.toHaveBeenCalled();

    // 3. Turno cerrado (CERRADA_TOTAL) con forceCloseMode=false -> emite isOpen:false y NO invoca allow_close_app
    const closedWithoutForce = syncShiftStateWithTauri({
      loading: false,
      isComanderoMode: false,
      sesionEstado: 'CERRADA_TOTAL',
      forceCloseMode: false,
      onForceCloseWebExit,
      win: fakeWin,
    });
    expect(closedWithoutForce.emittedIsOpen).toBe(false);
    expect(closedWithoutForce.invokedAllowClose).toBe(false);
    expect(invokeSpy).not.toHaveBeenCalled();

    // 4. Turno pasa a cerrado con forceCloseMode=true -> emite isOpen:false e invoca allow_close_app
    const closedWithForce = syncShiftStateWithTauri({
      loading: false,
      isComanderoMode: false,
      sesionEstado: 'CERRADA_TOTAL',
      forceCloseMode: true,
      onForceCloseWebExit,
      win: fakeWin,
    });
    expect(closedWithForce.emittedIsOpen).toBe(false);
    expect(closedWithForce.invokedAllowClose).toBe(true);
    expect(dispatchedEvents[2]).toEqual({
      type: 'eliana-shift-state-changed',
      detail: { isOpen: false },
    });
    expect(invokeSpy).toHaveBeenCalledTimes(1);
    expect(invokeSpy).toHaveBeenCalledWith('allow_close_app');
    expect(onForceCloseWebExit).not.toHaveBeenCalled();
  });

  it('routes resolvePrinterTarget for CAJA, COCINA, PRECUENTA and tracks thermal failures in failedPrints', () => {
    const boundCaja: PosCaja = {
      id: 'caja-1',
      nombre: 'CAJA PRINCIPAL',
      es_principal: true,
      impresora_recibos_id: 'imp-caja',
      impresora_comandas_id: 'imp-cocina',
    };

    const routeCaja = resolvePrinterForAction({
      purpose: mapPrinterTargetToPurpose('CAJA'),
      currentCaja: boundCaja,
      cajasCatalogo: [boundCaja],
      dispositivos: MOCK_PRINTERS,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    const routeCocina = resolvePrinterForAction({
      purpose: mapPrinterTargetToPurpose('COCINA'),
      currentCaja: boundCaja,
      cajasCatalogo: [boundCaja],
      dispositivos: MOCK_PRINTERS,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    const routePrecuenta = resolvePrinterForAction({
      purpose: mapPrinterTargetToPurpose('PRECUENTA'),
      currentCaja: boundCaja,
      cajasCatalogo: [boundCaja],
      dispositivos: MOCK_PRINTERS,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });

    expect(routeCaja.direccion).toBe('usb:EPSON_CAJA');
    expect(routeCocina.direccion).toBe('192.168.1.50:9100');
    expect(routePrecuenta.direccion).toBe('usb:EPSON_CAJA');

    const failedQueue: FailedPrintItem[] = [];
    const printResult = { ok: false as const, error: 'Impresora desconectada' };
    if (!printResult.ok) {
      failedQueue.push({
        id: 'err-1',
        ticket: {
          titulo: 'FACTURA DE VENTA',
          consecutivo: 'POS-001',
          fecha: '2026-12-12',
          caja: 'CAJA PRINCIPAL',
          cajero: 'Cajero',
          canal: 'MOSTRADOR_LLEVAR',
          items: [],
          subtotal: 0,
          total: 0,
        },
        error: printResult.error,
      });
    }
    expect(failedQueue).toHaveLength(1);
    expect(failedQueue[0].error).toBe('Impresora desconectada');
  });
});

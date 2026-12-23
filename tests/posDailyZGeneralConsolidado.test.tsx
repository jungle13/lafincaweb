import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  inferPdfCategoryFromTitle,
  type PrintablePdfCategory,
} from '../lib/posHardwareBridge';
import {
  resolveAdminPosTabFromSearch,
  VALID_ADMIN_POS_TABS,
} from '../lib/adminPosTabResolver';
import {
  evaluateDailyZGeneralStatus,
  type DailyZGeneralStatus,
} from '../lib/posCashCloseCore';
import { DEFAULT_ELIANA_POS_CONFIG } from '../lib/posConfig';
import { PosOpenShiftGate } from '../components/pos/PosShiftGateModal';
import PosCashCutView from '../components/pos/PosCashCutView';
import AdminPosCierresZTab from '../components/admin-pos/AdminPosCierresZTab';

const READY_DAILY_Z_STATUS: DailyZGeneralStatus = evaluateDailyZGeneralStatus({
  fecha: '2026-12-22',
  cajasCatalog: [
    {
      id: 'caja-1',
      nombre: 'CAJA PRINCIPAL',
      tipo_terminal: 'CAJA_COBRO',
      es_principal: true,
      turno_abierto: false,
    },
    {
      id: 'caja-2',
      nombre: 'CAJA AUXILIAR',
      tipo_terminal: 'CAJA_COBRO',
      es_principal: false,
      turno_abierto: false,
    },
  ],
  sesionesHoy: [
    {
      id: 's-1',
      caja_id: 'caja-1',
      caja_nombre: 'CAJA PRINCIPAL',
      numero_turno: 1,
      cajero_nombre: 'ELIANA',
      estado: 'CERRADA_TOTAL',
      tipo_cierre: 'TOTAL',
      efectivo_inicial: 200000,
      efectivo_cierre: 350000,
      valor_datafonos: 100000,
      valor_otros_medios: 50000,
      observaciones: 'Cierre principal OK',
    },
    {
      id: 's-2',
      caja_id: 'caja-2',
      caja_nombre: 'CAJA AUXILIAR',
      numero_turno: 1,
      cajero_nombre: 'CARLOS',
      estado: 'CERRADA_TOTAL',
      tipo_cierre: 'TOTAL',
      efectivo_inicial: 100000,
      efectivo_cierre: 180000,
      valor_datafonos: 0,
      valor_otros_medios: 0,
      observaciones: '',
    },
  ],
  ordenesHoy: [],
  salidasCaja: [],
  devolucionesDia: [],
  alertas: [],
  creditosMovs: [],
});

const PENDING_DAILY_Z_STATUS: DailyZGeneralStatus = evaluateDailyZGeneralStatus({
  fecha: '2026-12-22',
  cajasCatalog: [
    {
      id: 'caja-1',
      nombre: 'CAJA PRINCIPAL',
      tipo_terminal: 'CAJA_COBRO',
      es_principal: true,
      turno_abierto: false,
    },
    {
      id: 'caja-2',
      nombre: 'CAJA AUXILIAR',
      tipo_terminal: 'CAJA_COBRO',
      es_principal: false,
      turno_abierto: true,
    },
  ],
  sesionesHoy: [
    {
      id: 's-1',
      caja_id: 'caja-1',
      caja_nombre: 'CAJA PRINCIPAL',
      numero_turno: 1,
      cajero_nombre: 'ELIANA',
      estado: 'CERRADA_TOTAL',
      tipo_cierre: 'TOTAL',
      efectivo_inicial: 200000,
      efectivo_cierre: 200000,
    },
    {
      id: 's-2',
      caja_id: 'caja-2',
      caja_nombre: 'CAJA AUXILIAR',
      numero_turno: 1,
      cajero_nombre: 'CARLOS',
      estado: 'ABIERTA',
      tipo_cierre: '',
      efectivo_inicial: 100000,
    },
  ],
  ordenesHoy: [],
  salidasCaja: [],
  devolucionesDia: [],
  alertas: [],
  creditosMovs: [],
});

describe('WP-CORTE-03: Cierre Z General Consolidado, Accesos 1-3 y PDF Cortes/', () => {
  it('1. Enruta CIERRE Z GENERAL a Cortes sin alterar Cierres_y_Tickets para títulos legacy', () => {
    const zCat: PrintablePdfCategory = inferPdfCategoryFromTitle('CIERRE Z GENERAL DEL DIA');
    expect(zCat).toBe('Cortes');
    expect(inferPdfCategoryFromTitle('cierre z general - 2026-12-22')).toBe('Cortes');

    for (const legacyTitle of [
      'CORTE X',
      'CORTE Z',
      'CORTE DE CAJERO (X)',
      'CORTE DEL DÍA (Z)',
      'CIERRE',
      'COPIA CIERRE X - CAJA PRINCIPAL',
      'INFORME DE VENTAS',
      'SALIDA DE EFECTIVO',
      'RECIBO DE CAJA',
    ]) {
      expect(inferPdfCategoryFromTitle(legacyTitle), legacyTitle).toBe('Cierres_y_Tickets');
    }
  });

  it('2. Acceso 2 (PosShiftGateModal): muestra bloque Z General solo en CAJA_PRINCIPAL cuando isZGeneralReady === true', () => {
    const baseProps = {
      cajaNombre: 'CAJA PRINCIPAL',
      boundCaja: {
        id: 'caja-1',
        nombre: 'CAJA PRINCIPAL',
        es_principal: true,
        activa: true,
      },
      cajasLibres: [],
      deviceId: 'dev-1',
      ipLocal: '192.168.1.10',
      jornadaCerradaTotal: true,
      busyAction: false,
      onOpenShift: vi.fn(),
      onExitWithoutOpen: vi.fn(),
      onPrintDailyZGeneral: vi.fn(),
      onOpenDailyConsolidated: vi.fn(),
    };

    const htmlPrincipalReady = renderToStaticMarkup(
      <PosOpenShiftGate
        {...baseProps}
        isPrincipalCaja={true}
        dailyZStatus={READY_DAILY_Z_STATUS}
      />
    );
    expect(htmlPrincipalReady).toContain('Jornada Lista — Todas las cajas cerraron Z');
    expect(htmlPrincipalReady).toContain('Imprimir Cierre Z General de Hoy');
    expect(htmlPrincipalReady).toContain('Ver Consolidado / Exportar (.xlsx)');

    const htmlAuxiliar = renderToStaticMarkup(
      <PosOpenShiftGate
        {...baseProps}
        cajaNombre="CAJA AUXILIAR"
        isPrincipalCaja={false}
        dailyZStatus={READY_DAILY_Z_STATUS}
      />
    );
    expect(htmlAuxiliar).not.toContain('Imprimir Cierre Z General de Hoy');
    expect(htmlAuxiliar).not.toContain('Ver Consolidado / Exportar (.xlsx)');

    const htmlPrincipalPending = renderToStaticMarkup(
      <PosOpenShiftGate
        {...baseProps}
        isPrincipalCaja={true}
        dailyZStatus={PENDING_DAILY_Z_STATUS}
      />
    );
    expect(htmlPrincipalPending).not.toContain('Imprimir Cierre Z General de Hoy');
    expect(htmlPrincipalPending).not.toContain('Ver Consolidado / Exportar (.xlsx)');
  });

  it('3. PosCashCutView en readOnlyDailyClosedMode abre pestaña 2 en solo lectura sin inputs de arqueo', () => {
    const html = renderToStaticMarkup(
      <PosCashCutView
        config={DEFAULT_ELIANA_POS_CONFIG}
        cajaNombre="CAJA PRINCIPAL"
        cajeroNombre="ELIANA"
        canViewAllCajas={true}
        mesasAbiertasCount={0}
        sesionActiva={null}
        resumenDia={{
          totalEfectivo: 0,
          totalDatafono: 0,
          totalTransferencia: 0,
          totalCredito: 0,
          totalPropinas: 0,
          totalPunto: 0,
          totalDomicilios: 0,
          cantidadFacturas: 0,
        }}
        consolidadoDia={{
          totalVendido: 0,
          totalEfectivo: 0,
          totalDatafono: 0,
          totalTransferencia: 0,
          totalCredito: 0,
          totalSalidas: 0,
          totalPropinas: 0,
          cantidadFacturas: 0,
          corteDepartamentosDia: [],
        }}
        sesionesHoy={[
          {
            id: 's-1',
            caja_nombre: 'CAJA PRINCIPAL',
            cajero_nombre: 'ELIANA',
            numero_turno: 1,
            estado: 'CERRADA_TOTAL',
            efectivo_inicial: 200000,
            efectivo_cierre: 350000,
            ventas_efectivo: 150000,
            ventas_datafono: 100000,
            ventas_transferencia: 50000,
            ventas_credito: 0,
            total_vendido: 300000,
            total_salidas: 0,
            efectivo_esperado: 350000,
            diferencia_cuadre: 0,
          },
        ]}
        salidasDiaCaja={0}
        abonosEfectivoHoy={0}
        entradasEfectivoHoy={0}
        devolucionesEfectivoHoy={0}
        corteDepartamentos={[]}
        flujoEfectivoDetallado={[]}
        consumosInternosHoy={[]}
        eventosTurno={[]}
        busyAction={false}
        dailyZStatusOverride={READY_DAILY_Z_STATUS}
        readOnlyDailyClosedMode={true}
        onPrintDailyZGeneral={vi.fn()}
        onExportDailyZGeneralExcel={vi.fn()}
        onLogoutFromDailyClosed={vi.fn()}
        onExecuteCierre={vi.fn()}
      />
    );

    expect(html).toContain('Imprimir Cierre Z General del Día');
    expect(html).toContain('Exportar Consolidado (.xlsx)');
    expect(html).toContain('Cerrar Sesión');
    expect(html).toContain('Jornada Lista — Todas las cajas cerraron Z');
    expect(html).not.toContain('Declaración de Arqueo Ciego');
    expect(html).not.toContain('Efectivo físico contado en cajón');
    expect(html).not.toContain('Abrir Caja Registradora');
  });

  it('4. lib/adminPosTabResolver.ts resuelve CIERRES_Z junto con las 6 pestañas previas', () => {
    expect(VALID_ADMIN_POS_TABS).toEqual([
      'CAJAS',
      'DISPOSITIVOS',
      'USUARIOS',
      'MESAS',
      'CLIENTES',
      'CATEGORIAS',
      'CIERRES_Z',
    ]);
    expect(resolveAdminPosTabFromSearch('?tab=CIERRES_Z')).toEqual({
      tab: 'CIERRES_Z',
      shouldCleanUrl: false,
    });
    expect(resolveAdminPosTabFromSearch('?tab=cierres_z')).toEqual({
      tab: 'CIERRES_Z',
      shouldCleanUrl: false,
    });
    expect(resolveAdminPosTabFromSearch('?tab=MONITOREO')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: true,
    });
  });

  it('5. AdminPosCierresZTab.tsx renderiza controles y cumple 0 imports next/* y lib/supabase', () => {
    const html = renderToStaticMarkup(<AdminPosCierresZTab initialFecha="2026-12-22" />);
    expect(html).toContain('type="date"');
    expect(html).toContain('Imprimir Tirilla Cierre Z General');
    expect(html).toContain('Exportar Consolidado (.xlsx)');

    const src = readFileSync(
      resolve(process.cwd(), 'components/admin-pos/AdminPosCierresZTab.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).not.toMatch(/from\s+['"]@\/lib\/supabase/);
    expect(src).not.toMatch(/from\s+['"][.\/]*lib\/supabase/);
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import {
  computeChannelArqueoSummary,
  evaluateDailyZGeneralStatus,
  validateBlindCountInputs,
  type DailyZGeneralStatus,
  type SealedTurnoCloseReceipt,
} from '@/lib/posCashCloseCore';
import PosCashCutView from '@/components/pos/PosCashCutView';
import PosCashCloseReceiptModal from '@/components/pos/PosCashCloseReceiptModal';
import type { SesionCajaResumenHoy } from '@/components/pos/types';

const CASH_CUT_PATH = path.resolve(process.cwd(), 'components/pos/PosCashCutView.tsx');
const RECEIPT_MODAL_PATH = path.resolve(
  process.cwd(),
  'components/pos/PosCashCloseReceiptModal.tsx'
);
const cashCutSource = fs.readFileSync(CASH_CUT_PATH, 'utf8');
const receiptModalSource = fs.readFileSync(RECEIPT_MODAL_PATH, 'utf8');

function buildMockReceipt(overrides: Partial<SealedTurnoCloseReceipt> = {}): SealedTurnoCloseReceipt {
  const arqueo = computeChannelArqueoSummary({
    estadoSesion: 'CERRADA_TOTAL',
    baseInicial: 200000,
    ventasEfectivo: 287000,
    ventasDatafono: 82000,
    ventasTransferencia: 50000,
    ventasCredito: 0,
    abonosEfectivo: 0,
    abonosDatafono: 0,
    abonosTransferencia: 0,
    entradasEfectivoF7: 0,
    salidasEfectivoF8: 0,
    devolucionesEfectivo: 0,
    efectivoDeclarado: 487000,
    datafonoDeclarado: 82000,
    transferenciaDeclarada: 40000,
  });

  return {
    sesionId: 'ses-1',
    fecha: '2026-12-22',
    closeKind: 'Z',
    cajaId: 'caja-1',
    cajaNombre: 'CAJA PRINCIPAL',
    esCajaPrincipal: true,
    numeroTurno: 1,
    cajeroNombre: 'ELIANA',
    horaApertura: '2026-12-22T08:00:00-05:00',
    horaCierre: '2026-12-22T20:00:00-05:00',
    cantidadFacturas: 12,
    cantidadAnuladas: 1,
    entradasEfectivoF7: 0,
    salidasEfectivoF8: 0,
    devolucionesEfectivo: 0,
    ventasEfectivo: 287000,
    ventasDatafono: 82000,
    ventasTransferencia: 50000,
    ventasCredito: 0,
    abonosEfectivo: 0,
    abonosDatafono: 0,
    abonosTransferencia: 0,
    propinasTotal: 0,
    consumosInternosTotal: 0,
    arqueo,
    fiscalDian: {
      baseGravable8: 387963,
      impoconsumo8: 31037,
      excluido0: 0,
      propina0: 0,
      totalVentasGravadasMasExcluidas: 419000,
    },
    observaciones: 'Faltante en transferencia por validar',
    ...overrides,
  };
}

function buildMockDailyZStatus(overrides: Partial<DailyZGeneralStatus> = {}): DailyZGeneralStatus {
  const base = evaluateDailyZGeneralStatus({
    fecha: '2026-12-22',
    cajasCatalog: [
      { id: 'caja-1', nombre: 'CAJA PRINCIPAL', tipo_terminal: 'CAJA_FACTURACION', es_principal: true },
    ],
    sesionesHoy: [
      {
        id: 'ses-1',
        caja_id: 'caja-1',
        caja_nombre: 'CAJA PRINCIPAL',
        numero_turno: 1,
        cajero_nombre: 'ELIANA',
        estado: 'CERRADA_TOTAL',
        tipo_cierre: 'TOTAL',
        efectivo_inicial: 200000,
        ventas_efectivo: 287000,
        ventas_datafono: 82000,
        ventas_transferencia: 50000,
        efectivo_cierre: 487000,
        valor_datafonos: 82000,
        valor_otros_medios: 40000,
      },
    ],
  });
  return { ...base, ...overrides };
}

describe('WP-CORTE-02 — Corte Ciego, Fix Bug A, Ojo Admin y Comprobante Inmutable Post-Cierre', () => {
  it('1) En Modo Ciego por defecto (PosCashCutView), no renderiza montos esperados ni KPIs/Conciliación/DIAN/Bitácora/Imprimir/Exportar en el DOM y los 3 inputs inician vacíos', () => {
    const html = renderToStaticMarkup(
      React.createElement(PosCashCutView, {
        config: DEFAULT_ELIANA_POS_CONFIG,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'ELIANA',
        canViewAllCajas: true,
        mesasAbiertasCount: 0,
        sesionActiva: {
          id: 'ses-open-1',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'ELIANA',
          numero_turno: 1,
          base_inicial: 200000,
          efectivo_inicial: 200000,
          hora_apertura: '2026-12-22T08:00:00-05:00',
          estado: 'ABIERTA',
        },
        resumenDia: {
          totalEfectivo: 287000,
          totalDatafono: 82000,
          totalTransferencia: 30000,
          totalCredito: 0,
          totalPropinas: 0,
          totalPunto: 399000,
          totalDomicilios: 0,
          cantidadFacturas: 8,
        },
        consolidadoDia: {
          totalEfectivo: 287000,
          totalDatafono: 82000,
          totalTransferencia: 30000,
          totalCredito: 0,
          totalPropinas: 0,
          totalVendido: 399000,
          totalSalidas: 0,
          cantidadFacturas: 8,
          corteDepartamentosDia: [],
        },
        sesionesHoy: [
          {
            id: 'ses-open-1',
            caja_nombre: 'CAJA PRINCIPAL',
            cajero_nombre: 'ELIANA',
            numero_turno: 1,
            efectivo_inicial: 200000,
            estado: 'ABIERTA',
          } as SesionCajaResumenHoy,
        ],
        salidasDiaCaja: 0,
        abonosEfectivoHoy: 0,
        abonosDatafonoHoy: 0,
        abonosTransferenciaHoy: 0,
        entradasEfectivoHoy: 0,
        devolucionesEfectivoHoy: 0,
        corteDepartamentos: [],
        flujoEfectivoDetallado: [
          { hora: '08:00', movimiento: 'Base Inicial', monto: 200000, efectivo_en_caja: 200000 },
        ],
        consumosInternosHoy: [],
        eventosTurno: [],
        busyAction: false,
        onExecuteCierre: async () => null,
      })
    );

    // Ningún monto esperado ni bloque confidencial existe en el DOM en Modo Ciego
    expect(html).not.toContain('487.000');
    expect(html).not.toContain('82.000');
    expect(html).not.toContain('Total Vendido Turno');
    expect(html).not.toContain('Efectivo Esperado en Cajón');
    expect(html).not.toContain('Medios Electrónicos Esperados');
    expect(html).not.toContain('Crédito / Recaudo Cartera');
    expect(html).not.toContain('1. Conciliación del Cajón y Arqueo');
    expect(html).not.toContain('ARQUEO MEDIOS ELECTRÓNICOS');
    expect(html).not.toContain('2. Totalizado por Medio de Pago (Turno)');
    expect(html).not.toContain('Desglose Fiscal DIAN');
    expect(html).not.toContain('3. Bitácora Cronológica del Turno');
    expect(html).not.toContain('Eventos Operativos');
    expect(html).not.toContain('Imprimir Corte');
    expect(html).not.toContain('Exportar Corte (.xlsx)');
    expect(html).not.toContain('2. Cierres de Cajas y Consolidado Día');

    // Lo visible en Modo Ciego sí está presente
    expect(html).toContain('Declaración de Arqueo Ciego');
    expect(html).toContain('Ver cifras esperadas / Modo Supervisor');
    expect(html).toContain('Abrir Caja Registradora');
    expect(html).toContain('Entrega de Turno (X)');
    expect(html).toContain('Cierre Final Día (Z)');

    // Los 3 inputs inician estrictamente vacíos (value="")
    const valueMatches = html.match(/inputMode="numeric"[^>]*value="([^"]*)"/g) || [];
    expect(valueMatches.length).toBe(3);
    for (const m of valueMatches) {
      expect(m).toContain('value=""');
    }

    // Botón de cierre inicia deshabilitado
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ejecutar Entrega de Turno \(X\)<\/button>/);
  });

  it('2) validateBlindCountInputs bloquea campos vacíos, acepta "0" explícito y exige confirmación pre-sellado antes de onExecuteCierre', () => {
    expect(
      validateBlindCountInputs({ efectivoRaw: '', datafonoRaw: '0', transferenciaRaw: '0' }).valid
    ).toBe(false);
    expect(
      validateBlindCountInputs({ efectivoRaw: '200000', datafonoRaw: '', transferenciaRaw: '0' }).valid
    ).toBe(false);
    expect(
      validateBlindCountInputs({ efectivoRaw: '200000', datafonoRaw: '0', transferenciaRaw: '' }).valid
    ).toBe(false);

    const validZeros = validateBlindCountInputs({
      efectivoRaw: '0',
      datafonoRaw: '0',
      transferenciaRaw: '0',
    });
    expect(validZeros.valid).toBe(true);
    expect(validZeros.efectivo).toBe(0);
    expect(validZeros.datafono).toBe(0);
    expect(validZeros.transferencia).toBe(0);

    // Flujo de diálogo de confirmación inmutable antes de invocar onExecuteCierre
    expect(cashCutSource).toContain('onClick={handleOpenConfirmSeal}');
    expect(cashCutSource).toContain(
      'Una vez confirmado, los valores declarados quedan sellados y no podrán modificarse.'
    );
    expect(cashCutSource).toContain('Volver a revisar');
    expect(cashCutSource).toContain('Confirmar y Sellar Cierre');
    expect(cashCutSource).toContain('handleConfirmAndSealCierre');
  });

  it('3) Botón Ojo Admin valida vía verifyAdminSettingsAccess, preserva los 3 inputs sin auto-llenarlos y permite ocultar cifras', () => {
    expect(cashCutSource).toContain('verifyAdminSettingsAccess(cred,');
    expect(cashCutSource).toContain('ADMIN_SETTINGS_ERROR_MESSAGES[res.code]');
    expect(cashCutSource).toContain('Ocultar cifras (Volver a modo ciego)');
    expect(cashCutSource).toContain('setIsSupervisorUnlocked(true)');
    expect(cashCutSource).toContain('setIsSupervisorUnlocked(false)');
    expect(cashCutSource).toContain('const [isSupervisorUnlocked, setIsSupervisorUnlocked] = useState(false);');
    // Dentro de handleVerifyEyeAdmin no se altera efectivoRaw, datafonoRaw ni transferenciaRaw
    const eyeHandlerIdx = cashCutSource.indexOf('const handleVerifyEyeAdmin');
    const eyeHandlerEnd = cashCutSource.indexOf('const formatSignedCOP');
    const eyeHandlerBody = cashCutSource.slice(eyeHandlerIdx, eyeHandlerEnd);
    expect(eyeHandlerBody).not.toContain('setEfectivoRaw');
    expect(eyeHandlerBody).not.toContain('setDatafonoRaw');
    expect(eyeHandlerBody).not.toContain('setTransferenciaRaw');
  });

  it('4) PosCashCloseReceiptModal muestra Esperado/Declarado/Diferencia por los 3 canales + Total, reimpresión y Acceso 1 SOLO en CAJA_PRINCIPAL', () => {
    const receipt = buildMockReceipt();
    const dailyReady = buildMockDailyZStatus({ isZGeneralReady: true, pendingZBoxNames: [] });

    const htmlPrincipal = renderToStaticMarkup(
      React.createElement(PosCashCloseReceiptModal, {
        receipt,
        esCajaPrincipal: true,
        dailyZStatus: dailyReady,
        onPrintReceipt: () => {},
        onPrimaryAction: () => {},
        onPrintDailyZGeneral: () => {},
        onOpenDailyConsolidated: () => {},
      })
    );

    expect(htmlPrincipal).toContain('CIERRE Z — CIERRE DEFINITIVO');
    expect(htmlPrincipal).toContain('Esperado');
    expect(htmlPrincipal).toContain('Declarado');
    expect(htmlPrincipal).toContain('Diferencia');
    expect(htmlPrincipal).toContain('Efectivo');
    expect(htmlPrincipal).toContain('Datáfono');
    expect(htmlPrincipal).toContain('Transferencia');
    expect(htmlPrincipal).toContain('Total Arqueo');
    expect(htmlPrincipal).toContain('Imprimir Tirilla de Corte');
    expect(htmlPrincipal).toContain('Finalizar y Cerrar Sesión');
    expect(htmlPrincipal).toContain('Faltante (-$10.000)');
    expect(htmlPrincipal).toContain('Jornada Lista — Todas las cajas cerraron Z');
    expect(htmlPrincipal).toContain('Imprimir Cierre Z General del Día');
    expect(htmlPrincipal).toContain('Ver Consolidado del Día / Exportar (.xlsx)');

    // JAMÁS visible en CAJA_AUXILIAR
    const htmlAuxiliar = renderToStaticMarkup(
      React.createElement(PosCashCloseReceiptModal, {
        receipt: { ...receipt, esCajaPrincipal: false, cajaNombre: 'CAJA AUXILIAR' },
        esCajaPrincipal: false,
        dailyZStatus: dailyReady,
        onPrintReceipt: () => {},
        onPrimaryAction: () => {},
        onPrintDailyZGeneral: () => {},
        onOpenDailyConsolidated: () => {},
      })
    );
    expect(htmlAuxiliar).not.toContain('Jornada Lista — Todas las cajas cerraron Z');
    expect(htmlAuxiliar).not.toContain('Imprimir Cierre Z General del Día');
    expect(htmlAuxiliar).not.toContain('Ver Consolidado del Día / Exportar (.xlsx)');
  });

  it('5) Bug B erradicado en pestaña 2: turno cerrado con Esperado 200.000 | Contado 0 produce Faltante (-$200.000) y jamás Cuadre Exacto ($0)', () => {
    const arqueoBugB = computeChannelArqueoSummary({
      estadoSesion: 'CERRADA_PARCIAL',
      baseInicial: 200000,
      ventasEfectivo: 0,
      ventasDatafono: 0,
      ventasTransferencia: 0,
      ventasCredito: 0,
      abonosEfectivo: 0,
      abonosDatafono: 0,
      abonosTransferencia: 0,
      entradasEfectivoF7: 0,
      salidasEfectivoF8: 0,
      devolucionesEfectivo: 0,
      efectivoDeclarado: 0,
      datafonoDeclarado: 0,
      transferenciaDeclarada: 0,
    });
    expect(arqueoBugB.efectivo.esperado).toBe(200000);
    expect(arqueoBugB.efectivo.declarado).toBe(0);
    expect(arqueoBugB.efectivo.diferencia).toBe(-200000);
    expect(arqueoBugB.efectivo.estado).toBe('FALTANTE');

    // Tarjeta en pestaña 2 deriva diferencia con computeChannelArqueoSummary (no usa diferencia_cuadre corrupto)
    expect(cashCutSource).toContain('const arqueoCard = computeChannelArqueoSummary({');
    expect(cashCutSource).toContain('const diff = arqueoCard.efectivo.diferencia;');
    expect(cashCutSource).toContain('Faltante (${formatSignedCOP(diff)})');
    expect(cashCutSource).not.toContain('const diff = Number(s.diferencia_cuadre || 0);');
    expect(cashCutSource).toContain('buildTurnoCloseThermalTicket(');
    expect(cashCutSource).toContain('Consolidado Parcial en Curso — Faltan');
    expect(cashCutSource).toContain('Jornada Lista — Todas las cajas cerraron Z');
  });

  it('6) Cero imports next/* en PosCashCutView.tsx y PosCashCloseReceiptModal.tsx', () => {
    expect(cashCutSource).not.toMatch(/from\s+['"]next\//);
    expect(receiptModalSource).not.toMatch(/from\s+['"]next\//);
  });
});

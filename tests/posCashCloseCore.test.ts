import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDailyZGeneralThermalTicket,
  buildTurnoCloseThermalTicket,
  computeChannelArqueoSummary,
  evaluateDailyZGeneralStatus,
  validateBlindCountInputs,
  type SealedTurnoCloseReceipt,
} from '@/lib/posCashCloseCore';

describe('WP-CORTE-01 · lib/posCashCloseCore.ts', () => {
  it('1. Caso Bug B exacto: Base 200.000, Total Vendido 0, Contado 0 -> FALTANTE -200.000', () => {
    const arqueo = computeChannelArqueoSummary({
      estadoSesion: 'CERRADA_PARCIAL',
      baseInicial: 200_000,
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

    expect(arqueo.isClosed).toBe(true);
    expect(arqueo.efectivo.esperado).toBe(200_000);
    expect(arqueo.efectivo.declarado).toBe(0);
    expect(arqueo.efectivo.diferencia).toBe(-200_000);
    expect(arqueo.estadoCuadreEfectivo).toBe('FALTANTE');
    expect(arqueo.estadoCuadreTotal).toBe('FALTANTE');
    expect(arqueo.totalDiferencia).toBe(-200_000);
  });

  it('2. Cuadre exacto ($0), sobrante (+$15.000) y descuadre cruzado (-$10.000 efectivo + $10.000 datafono = $0 neto)', () => {
    const exacto = computeChannelArqueoSummary({
      estadoSesion: 'CERRADA_TOTAL',
      baseInicial: 100_000,
      ventasEfectivo: 50_020, // redondea a 150.000 en efectivo esperado
      ventasDatafono: 80_000,
      ventasTransferencia: 30_000,
      ventasCredito: 10_000,
      abonosEfectivo: 0,
      abonosDatafono: 0,
      abonosTransferencia: 0,
      entradasEfectivoF7: 0,
      salidasEfectivoF8: 0,
      devolucionesEfectivo: 0,
      efectivoDeclarado: 150_000,
      datafonoDeclarado: 80_000,
      transferenciaDeclarada: 30_000,
    });
    expect(exacto.efectivo.esperado).toBe(150_000);
    expect(exacto.totalDiferencia).toBe(0);
    expect(exacto.estadoCuadreTotal).toBe('EXACTO');

    const sobrante = computeChannelArqueoSummary({
      estadoSesion: 'CERRADA_TOTAL',
      baseInicial: 100_000,
      ventasEfectivo: 50_000,
      ventasDatafono: 0,
      ventasTransferencia: 0,
      ventasCredito: 0,
      abonosEfectivo: 0,
      abonosDatafono: 0,
      abonosTransferencia: 0,
      entradasEfectivoF7: 0,
      salidasEfectivoF8: 0,
      devolucionesEfectivo: 0,
      efectivoDeclarado: 165_000,
      datafonoDeclarado: 0,
      transferenciaDeclarada: 0,
    });
    expect(sobrante.efectivo.diferencia).toBe(15_000);
    expect(sobrante.estadoCuadreEfectivo).toBe('SOBRANTE');
    expect(sobrante.estadoCuadreTotal).toBe('SOBRANTE');

    const cruzado = computeChannelArqueoSummary({
      estadoSesion: 'CERRADA_TOTAL',
      baseInicial: 100_000,
      ventasEfectivo: 50_000,
      ventasDatafono: 40_000,
      ventasTransferencia: 0,
      ventasCredito: 0,
      abonosEfectivo: 0,
      abonosDatafono: 0,
      abonosTransferencia: 0,
      entradasEfectivoF7: 0,
      salidasEfectivoF8: 0,
      devolucionesEfectivo: 0,
      efectivoDeclarado: 140_000,
      datafonoDeclarado: 50_000,
      transferenciaDeclarada: 0,
    });
    expect(cruzado.efectivo.diferencia).toBe(-10_000);
    expect(cruzado.efectivo.estado).toBe('FALTANTE');
    expect(cruzado.datafono.diferencia).toBe(10_000);
    expect(cruzado.datafono.estado).toBe('SOBRANTE');
    expect(cruzado.totalDiferencia).toBe(0);
    expect(cruzado.estadoCuadreTotal).toBe('EXACTO');
  });

  it('3. validateBlindCountInputs rechaza vacíos, acepta "0" explícito y parsea miles', () => {
    const empty = validateBlindCountInputs({
      efectivoRaw: '',
      datafonoRaw: '0',
      transferenciaRaw: '0',
    });
    expect(empty.valid).toBe(false);
    expect(empty.missingFields).toEqual(['EFECTIVO']);

    const spaces = validateBlindCountInputs({
      efectivoRaw: '100.000',
      datafonoRaw: '   ',
      transferenciaRaw: '',
    });
    expect(spaces.valid).toBe(false);
    expect(spaces.missingFields).toEqual(['DATAFONO', 'TRANSFERENCIA']);

    const zeros = validateBlindCountInputs({
      efectivoRaw: '0',
      datafonoRaw: '0',
      transferenciaRaw: '0',
    });
    expect(zeros.valid).toBe(true);
    expect(zeros.efectivo).toBe(0);
    expect(zeros.datafono).toBe(0);
    expect(zeros.transferencia).toBe(0);

    const formatted = validateBlindCountInputs({
      efectivoRaw: '1.250.000',
      datafonoRaw: '82.000',
      transferenciaRaw: '45.500',
    });
    expect(formatted.valid).toBe(true);
    expect(formatted.efectivo).toBe(1_250_000);
    expect(formatted.datafono).toBe(82_000);
    expect(formatted.transferencia).toBe(45_500);
  });

  it('4. evaluateDailyZGeneralStatus: pendientes por caja abierta y consolidación multiturno excluyendo COMANDERO_SALON', () => {
    const cajasCatalog = [
      { id: 'c1', nombre: 'CAJA PRINCIPAL', tipo_terminal: 'CAJA_FACTURACION', es_principal: true },
      { id: 'c2', nombre: 'CAJA AUXILIAR 1', tipo_terminal: 'CAJA_FACTURACION', es_principal: false },
      { id: 'cmd1', nombre: 'COMANDERO SALON', tipo_terminal: 'COMANDERO_SALON', es_principal: false },
    ];

    const withOpen = evaluateDailyZGeneralStatus({
      fecha: '2026-12-22',
      cajasCatalog,
      sesionesHoy: [
        {
          id: 's1',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'Ana',
          numero_turno: 1,
          estado: 'CERRADA_TOTAL',
          tipo_cierre: 'TOTAL',
          efectivo_inicial: 200_000,
          efectivo_cierre: 200_000,
        },
        {
          id: 's2',
          caja_nombre: 'CAJA AUXILIAR 1',
          cajero_nombre: 'Luis',
          numero_turno: 1,
          estado: 'ABIERTA',
          efectivo_inicial: 100_000,
        },
      ],
    });
    expect(withOpen.isZGeneralReady).toBe(false);
    expect(withOpen.pendingZBoxNames).toContain('CAJA AUXILIAR 1');

    const ready = evaluateDailyZGeneralStatus({
      fecha: '2026-12-22',
      cajasCatalog,
      sesionesHoy: [
        {
          id: 's1',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'Ana',
          numero_turno: 1,
          estado: 'CERRADA_PARCIAL',
          tipo_cierre: 'PARCIAL',
          efectivo_inicial: 100_000,
          efectivo_cierre: 150_000,
          valor_datafonos: 0,
          valor_otros_medios: 0,
          observaciones: 'Relevo turno 1',
        },
        {
          id: 's2',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'Carlos',
          numero_turno: 2,
          estado: 'CERRADA_TOTAL',
          tipo_cierre: 'TOTAL',
          efectivo_inicial: 100_000,
          efectivo_cierre: 180_000,
          valor_datafonos: 40_000,
          valor_otros_medios: 0,
        },
        {
          id: 's3',
          caja_nombre: 'CAJA AUXILIAR 1',
          cajero_nombre: 'Luis',
          numero_turno: 1,
          estado: 'CERRADA_TOTAL',
          tipo_cierre: 'TOTAL',
          efectivo_inicial: 50_000,
          efectivo_cierre: 80_000,
          valor_datafonos: 0,
          valor_otros_medios: 20_000,
        },
        {
          id: 's-cmd',
          caja_nombre: 'COMANDERO SALON',
          cajero_nombre: 'Mesero',
          numero_turno: 1,
          estado: 'ABIERTA',
        },
      ],
      ordenesHoy: [
        { id: 'o1', sesion_caja_id: 's1', caja_nombre: 'CAJA PRINCIPAL', estado: 'FACTURADA', pago_efectivo: 50_000, gran_total: 50_000 },
        { id: 'o2', sesion_caja_id: 's2', caja_nombre: 'CAJA PRINCIPAL', estado: 'FACTURADA', pago_efectivo: 80_000, pago_datafono: 40_000, gran_total: 120_000 },
        { id: 'o3', sesion_caja_id: 's3', caja_nombre: 'CAJA AUXILIAR 1', estado: 'FACTURADA', pago_efectivo: 30_000, pago_transferencia: 20_000, gran_total: 50_000 },
      ],
    });

    expect(ready.isZGeneralReady).toBe(true);
    expect(ready.pendingZBoxNames).toEqual([]);
    expect(ready.operatedBoxesCount).toBe(2);
    expect(ready.turnosCerrados).toHaveLength(3);
    expect(ready.totalesGlobales.totalVendidoGlobal).toBe(220_000);
    expect(ready.totalesGlobales.baseInicialGlobal).toBe(250_000);
    expect(ready.totalesGlobales.diferenciaNetaGlobal).toBe(0);
    expect(ready.fiscalConsolidadoDian.totalVentasGravadasMasExcluidas).toBe(220_000);
  });

  it('5. buildTurnoCloseThermalTicket y buildDailyZGeneralThermalTicket en 32 y 42 cols', () => {
    const receipt: SealedTurnoCloseReceipt = {
      sesionId: 's1',
      fecha: '2026-12-22',
      closeKind: 'Z',
      cajaNombre: 'CAJA PRINCIPAL',
      esCajaPrincipal: true,
      numeroTurno: 2,
      cajeroNombre: 'Carlos',
      horaApertura: '14:00',
      horaCierre: '22:00',
      cantidadFacturas: 15,
      cantidadAnuladas: 1,
      entradasEfectivoF7: 20_000,
      salidasEfectivoF8: 10_000,
      devolucionesEfectivo: 0,
      ventasEfectivo: 200_000,
      ventasDatafono: 80_000,
      ventasTransferencia: 40_000,
      ventasCredito: 0,
      abonosEfectivo: 10_000,
      abonosDatafono: 0,
      abonosTransferencia: 0,
      propinasTotal: 15_000,
      consumosInternosTotal: 0,
      arqueo: computeChannelArqueoSummary({
        estadoSesion: 'CERRADA_TOTAL',
        baseInicial: 100_000,
        ventasEfectivo: 200_000,
        ventasDatafono: 80_000,
        ventasTransferencia: 40_000,
        ventasCredito: 0,
        abonosEfectivo: 10_000,
        abonosDatafono: 0,
        abonosTransferencia: 0,
        entradasEfectivoF7: 20_000,
        salidasEfectivoF8: 10_000,
        devolucionesEfectivo: 0,
        efectivoDeclarado: 315_000,
        datafonoDeclarado: 80_000,
        transferenciaDeclarada: 40_000,
      }),
      fiscalDian: {
        baseGravable8: 296_296,
        impoconsumo8: 23_704,
        excluido0: 0,
        propina0: 15_000,
        totalVentasGravadasMasExcluidas: 320_000,
      },
      observaciones: 'Faltante menor de cambio',
    };

    const status = evaluateDailyZGeneralStatus({
      fecha: '2026-12-22',
      cajasCatalog: [{ id: 'c1', nombre: 'CAJA PRINCIPAL', tipo_terminal: 'CAJA_FACTURACION', es_principal: true }],
      sesionesHoy: [
        {
          id: 's1',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'Carlos',
          numero_turno: 2,
          estado: 'CERRADA_TOTAL',
          tipo_cierre: 'TOTAL',
          efectivo_inicial: 100_000,
          efectivo_cierre: 315_000,
          valor_datafonos: 80_000,
          valor_otros_medios: 40_000,
          observaciones: 'Nota de turno verificada',
        },
      ],
      ordenesHoy: [
        { id: 'o1', sesion_caja_id: 's1', caja_nombre: 'CAJA PRINCIPAL', estado: 'FACTURADA', pago_efectivo: 200_000, pago_datafono: 80_000, pago_transferencia: 40_000, gran_total: 320_000 },
      ],
    });

    for (const cols of [32, 42]) {
      const tTurno = buildTurnoCloseThermalTicket(receipt, { nombreComercial: 'La Finca', nit: '900123456-7' }, cols);
      expect(tTurno).toContain('Esperado');
      expect(tTurno).toContain('Declarado');
      expect(tTurno).toContain('Diferencia');
      expect(tTurno).toContain('DIFERENCIA NETA');
      expect(tTurno).toContain('DIAN');
      expect(tTurno).toContain('FIRMA CAJERO');
      expect(tTurno).toContain('RECIBIDO / SUPERVISOR');

      const tZ = buildDailyZGeneralThermalTicket(status, { nombreComercial: 'La Finca', nit: '900123456-7' }, cols);
      expect(tZ).toContain('CIERRE Z GENERAL DEL DIA');
      expect(tZ).toContain('Esperado');
      expect(tZ).toContain('Declarado');
      expect(tZ).toContain('Diferencia');
      expect(tZ).toContain('DIFERENCIA NETA');
      expect(tZ).toContain('Nota de turno verificada');
      expect(tZ).toContain('DIAN');
      expect(tZ).toContain('RESPONSABLE CIERRE');
      expect(tZ).toContain('ADMINISTRACION');
    }
  });

  it('6. 0 imports de react y 0 imports de next/* en lib/posCashCloseCore.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'lib/posCashCloseCore.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]react['"]/);
    expect(src).not.toMatch(/from\s+['"]next\//);
    expect(src).not.toMatch(/from\s+['"]next['"]/);
  });
});

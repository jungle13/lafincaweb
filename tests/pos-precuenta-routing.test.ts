import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyRemotePrintJob,
  inferPdfCategoryFromTitle,
} from '@/lib/posHardwareBridge';
import { resolvePrinterForAction } from '@/lib/posPeripheralManager';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-REB-05 — Enrutamiento y clasificación PRECUENTA vs COMANDA', () => {
  it('classifyRemotePrintJob clasifica PRECUENTA por estacion y nunca como Comandas', () => {
    const res = classifyRemotePrintJob({
      id: 'job-123',
      orden_id: 'abc12345-6789-0000-0000-000000000000',
      estacion: 'PRECUENTA',
      contenido_escpos: 'CHOCLOS Y ASADOS LA FINCA\nMESA 4\n1x CHOCLO\nSUBTOTAL: $18.000',
    });

    expect(res.kind).toBe('PRECUENTA');
    expect(res.title).toBe('PRECUENTA');
    expect(res.categoriaPdf).toBe('Precuentas');
    expect(res.consecutivo).toBe('MESA-4');
    expect(res.consecutivo).not.toBe('REMOTA-4G');
    expect(res.consecutivo).not.toBe('COMANDA');
  });

  it('classifyRemotePrintJob clasifica PRECUENTA por contenido aunque estacion venga vacia o legacy', () => {
    const res = classifyRemotePrintJob({
      orden_id: '9f8e7d6c-5555-4444-3333-222211110000',
      estacion: 'CAJA',
      contenido_escpos: 'PRECUENTA\nORDEN #9F8E7D6C\nPROPINA SUGERIDA: $2.000\nTOTAL A PAGAR: $22.000',
    });

    expect(res.kind).toBe('PRECUENTA');
    expect(res.title).toBe('PRECUENTA');
    expect(res.categoriaPdf).toBe('Precuentas');
    expect(res.consecutivo).toBe('ORD-9F8E7D6C');
  });

  it('classifyRemotePrintJob mantiene COMANDA cuando tiene encabezado COMANDA', () => {
    const res = classifyRemotePrintJob({
      estacion: 'COCINA',
      contenido_escpos: 'COMANDA COCINA\nMESA 2\n2x PICADA LA FINCA',
    });

    expect(res.kind).toBe('COMANDA');
    expect(res.title).toBe('COMANDA COCINA');
    expect(res.categoriaPdf).toBe('Comandas');
  });

  it('inferPdfCategoryFromTitle prioriza PRECUENTA sobre palabras de cocina/bar', () => {
    expect(inferPdfCategoryFromTitle('PRECUENTA BARRA')).toBe('Precuentas');
    expect(inferPdfCategoryFromTitle('PRE-CUENTA SALON COCINA')).toBe('Precuentas');
    expect(inferPdfCategoryFromTitle('PREFACTURA BAR')).toBe('Precuentas');
    expect(inferPdfCategoryFromTitle('COMANDA COCINA')).toBe('Comandas');
    expect(inferPdfCategoryFromTitle('COMANDA BAR')).toBe('Comandas');
  });

  it('resolvePrinterForAction("PRECUENTA") para COMANDERO_SALON enruta a principal.impresora_recibos_id y jamás a COMANDAS_COCINA', () => {
    const dispositivos: PosDispositivo[] = [
      {
        id: 'imp-cocina',
        nombre: 'Cocina Parrilla',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.60:9100',
        rol_uso: 'COMANDAS_COCINA',
        caja_asignada_id: 'caja-principal',
        tiene_monedero_rj11: false,
        modelo_hardware: 'ESC_POS_80MM',
        ancho_papel: 80,
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
      {
        id: 'imp-caja',
        nombre: 'Caja Principal Recibos',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.50:9100',
        rol_uso: 'RECIBOS_CAJA',
        caja_asignada_id: 'caja-principal',
        tiene_monedero_rj11: false,
        modelo_hardware: 'ESC_POS_80MM',
        ancho_papel: 80,
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
    ];

    const cajasCatalogo: PosCaja[] = [
      {
        id: 'caja-principal',
        nombre: 'CAJA PRINCIPAL',
        es_principal: true,
        activa: true,
        tipo_terminal: 'CAJA_COBRO',
        impresora_recibos_id: 'imp-caja',
        impresora_comandas_id: 'imp-cocina',
      },
      {
        id: 'cmd-1',
        nombre: 'COMANDERA 1',
        es_principal: false,
        activa: true,
        tipo_terminal: 'COMANDERO_SALON',
        impresora_recibos_id: null,
        impresora_comandas_id: 'imp-cocina',
      },
    ];

    const route = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: cajasCatalogo[1],
      cajasCatalogo,
      dispositivos,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });

    expect(route.dispositivo?.id).toBe('imp-caja');
    expect(route.direccion).toBe('192.168.1.50:9100');
    expect(route.direccion).not.toBe('192.168.1.60:9100');
  });

  it('resolvePrinterForAction("PRECUENTA") devuelve null (no cocina) si solo existen impresoras COMANDAS_COCINA', () => {
    const dispositivos: PosDispositivo[] = [
      {
        id: 'imp-cocina-only',
        nombre: 'Solo Cocina',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.60:9100',
        rol_uso: 'COMANDAS_COCINA',
        caja_asignada_id: 'caja-principal',
        tiene_monedero_rj11: false,
        modelo_hardware: 'ESC_POS_80MM',
        ancho_papel: 80,
        es_contingencia_cocina: false,
        estado_conexion: 'ONLINE',
        activo: true,
      },
    ];

    const cajasCatalogo: PosCaja[] = [
      {
        id: 'caja-principal',
        nombre: 'CAJA PRINCIPAL',
        es_principal: true,
        activa: true,
        tipo_terminal: 'CAJA_COBRO',
        impresora_recibos_id: null,
        impresora_comandas_id: 'imp-cocina-only',
      },
    ];

    const route = resolvePrinterForAction({
      purpose: 'PRECUENTA',
      currentCaja: cajasCatalogo[0],
      cajasCatalogo,
      dispositivos,
      fallbackConfig: {
        ...DEFAULT_ELIANA_POS_CONFIG,
        ipImpresora: '',
      },
    });

    expect(route.dispositivo?.id).not.toBe('imp-cocina-only');
    expect(route.direccion).not.toBe('192.168.1.60:9100');
  });

  it('verifica contratos estáticos de PRECUENTA en PosAppShell, pos-desktop/main, posHardwareBridge, comanderoLanClient y ComanderoMobileApp', () => {
    const posAppShell = readRepoFile('components/pos/PosAppShell.tsx');
    expect(posAppShell).toContain('executeClaimedRemotePrintJob(');
    expect(posAppShell).not.toContain('printRawEscPosRemote(');

    const desktopMain = readRepoFile('pos-desktop/main.tsx');
    expect(desktopMain).toContain('executeClaimedRemotePrintJob(');
    expect(desktopMain).not.toContain('printRawEscPosRemote(');

    const bridge = readRepoFile('lib/posHardwareBridge.ts');
    expect(bridge).toContain("const estacionCloud = isPrecuentaTicket ? 'PRECUENTA' : 'COCINA';");
    expect(bridge).toContain('ticket_type: isPrecuentaTicket ? \'PRECUENTA\' : \'COMANDA\'');

    const lanClient = readRepoFile('lib/comanderoLanClient.ts');
    expect(lanClient).toContain("ticketKind?: 'COMANDA' | 'PRECUENTA'");
    expect(lanClient).toContain("ticket_type: effectiveKind");
    expect(lanClient).toContain("effectiveEstacion = effectiveKind === 'PRECUENTA' ? 'PRECUENTA'");

    const comanderoApp = readRepoFile('components/comandero/ComanderoMobileApp.tsx');
    expect(comanderoApp).toContain("ticketKind: 'PRECUENTA'");
    expect(comanderoApp).toContain('skip_queue_print: true');
  });
});

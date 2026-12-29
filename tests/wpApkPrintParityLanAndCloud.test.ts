import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PosCaja, PosDispositivo } from '@/components/pos/types';
import { DEFAULT_ELIANA_POS_CONFIG } from '@/lib/posConfig';
import {
  classifyRemotePrintJob,
  resolveRemoteJobPrinterExecution,
} from '@/lib/posHardwareBridge';

const PRINCIPAL_CAJA: PosCaja = {
  id: 'caja-principal-1',
  nombre: 'Caja Principal',
  es_principal: true,
  tipo_terminal: 'CAJA_COBRO',
  ip_local: '192.168.1.10',
  impresora_recibos_id: 'disp-recibos-principal',
  impresora_comandas_id: 'disp-cocina-1',
} as PosCaja;

const AUX_CAJA: PosCaja = {
  id: 'caja-aux-2',
  nombre: 'Caja Barra',
  es_principal: false,
  tipo_terminal: 'CAJA_COBRO',
  ip_local: '192.168.1.25',
  impresora_recibos_id: 'disp-barra-usb',
  impresora_comandas_id: 'disp-cocina-1',
} as PosCaja;

const DISPOSITIVOS: PosDispositivo[] = [
  {
    id: 'disp-recibos-principal',
    nombre: 'Recibos Principal 58mm',
    tipo: 'IMPRESORA_TERMICA',
    rol_uso: 'RECIBOS_CAJA',
    direccion: '192.168.1.100:9100',
    ancho_papel: 58,
    activo: true,
  } as PosDispositivo,
  {
    id: 'disp-barra-usb',
    nombre: 'Barra USB 80mm',
    tipo: 'IMPRESORA_TERMICA',
    rol_uso: 'RECIBOS_CAJA',
    direccion: 'usb:POS-80-BARRA',
    caja_host_usb_id: 'caja-aux-2',
    host_ip_lan: '192.168.1.25',
    ancho_papel: 80,
    activo: true,
  } as PosDispositivo,
  {
    id: 'disp-piso2-tcp',
    nombre: 'Piso 2 Recibos 80mm',
    tipo: 'IMPRESORA_TERMICA',
    rol_uso: 'AMBOS',
    direccion: '192.168.1.120:9100',
    ancho_papel: 80,
    activo: true,
  } as PosDispositivo,
  {
    id: 'disp-cocina-1',
    nombre: 'Cocina Parrilla 80mm',
    tipo: 'IMPRESORA_TERMICA',
    rol_uso: 'COMANDAS_COCINA',
    direccion: '192.168.1.150:9100',
    ancho_papel: 80,
    activo: true,
  } as PosDispositivo,
];

describe('WP-APK-PRINT-PARITY-01 — Impresión Móvil Wi-Fi LAN + Datos Móviles', () => {
  it('1. resolveRemoteJobPrinterExecution respeta printer_ip de PRECUENTA asignada al celular (TCP y USB en host secundario) con ancho real', () => {
    const jobTcp = {
      id: 'job-pre-1',
      orden_id: 'ord-1',
      estacion: 'PRECUENTA',
      printer_ip: '192.168.1.120:9100',
      contenido_escpos: 'PRECUENTA\nTOTAL A PAGAR: 50000',
    };
    const resTcp = resolveRemoteJobPrinterExecution(jobTcp, classifyRemotePrintJob(jobTcp), {
      cajasCatalogo: [PRINCIPAL_CAJA, AUX_CAJA],
      dispositivos: DISPOSITIVOS,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    expect(resTcp.targetPrinter).toBe('192.168.1.120:9100');
    expect(resTcp.anchoTicketMm).toBe(80);
    expect(resTcp.targetLanHost).toBeNull();
    expect(resTcp.usedJobPrinterIp).toBe(true);

    const jobUsbAux = {
      id: 'job-pre-2',
      orden_id: 'ord-2',
      estacion: 'PRECUENTA',
      printer_ip: 'usb:POS-80-BARRA',
      contenido_escpos: 'PRECUENTA\nMESA 5',
    };
    const resUsbAux = resolveRemoteJobPrinterExecution(jobUsbAux, classifyRemotePrintJob(jobUsbAux), {
      cajasCatalogo: [PRINCIPAL_CAJA, AUX_CAJA],
      dispositivos: DISPOSITIVOS,
      fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
    });
    expect(resUsbAux.targetPrinter).toBe('usb:POS-80-BARRA');
    expect(resUsbAux.anchoTicketMm).toBe(80);
    expect(resUsbAux.targetLanHost).toBe('192.168.1.25');
    expect(resUsbAux.usedJobPrinterIp).toBe(true);
  });

  it('2. resolveRemoteJobPrinterExecution rechaza placeholders y COMANDAS_COCINA en PRECUENTA cayendo a Caja Principal', () => {
    for (const badIp of ['', 'usb:default', '127.0.0.1:9100', 'localhost:9100', '192.168.1.150:9100']) {
      const job = {
        id: `job-bad-${badIp}`,
        orden_id: 'ord-3',
        estacion: 'PRECUENTA',
        printer_ip: badIp,
        contenido_escpos: 'PRECUENTA\nMESA 2',
      };
      const res = resolveRemoteJobPrinterExecution(job, classifyRemotePrintJob(job), {
        cajasCatalogo: [PRINCIPAL_CAJA, AUX_CAJA],
        dispositivos: DISPOSITIVOS,
        fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
      });
      expect(res.targetPrinter).toBe('192.168.1.100:9100');
      expect(res.anchoTicketMm).toBe(58);
      expect(res.usedJobPrinterIp).toBe(false);
    }
  });

  it('3. resolveRemoteJobPrinterExecution en COMANDA respeta impresora explícita y cae a COMANDAS_COCINA ante placeholder', () => {
    const jobPlaceholder = {
      id: 'job-cmd-1',
      orden_id: 'ord-4',
      estacion: 'COCINA',
      printer_ip: 'usb:default',
      contenido_escpos: 'COMANDA COCINA\n1x Churrasco',
    };
    const resFallback = resolveRemoteJobPrinterExecution(
      jobPlaceholder,
      classifyRemotePrintJob(jobPlaceholder),
      {
        cajasCatalogo: [PRINCIPAL_CAJA, AUX_CAJA],
        dispositivos: DISPOSITIVOS,
        fallbackConfig: DEFAULT_ELIANA_POS_CONFIG,
      }
    );
    expect(resFallback.targetPrinter).toBe('192.168.1.150:9100');
    expect(resFallback.anchoTicketMm).toBe(80);
    expect(resFallback.usedJobPrinterIp).toBe(false);
  });

  it('4. Contratos estáticos: comandero-bridge, pos-desktop/main.tsx y ComanderoMobileApp.tsx', () => {
    const bridgeSrc = readFileSync(
      resolve(process.cwd(), 'app/api/pos/comandero-bridge/route.ts'),
      'utf8'
    );
    const desktopSrc = readFileSync(resolve(process.cwd(), 'pos-desktop/main.tsx'), 'utf8');
    const mobileSrc = readFileSync(
      resolve(process.cwd(), 'components/comandero/ComanderoMobileApp.tsx'),
      'utf8'
    );

    // Bridge: COMANDA no cae a impresora_recibos_id, devuelve anchoPapel y descarta placeholders
    expect(bridgeSrc).toContain(': [terminal!.impresora_comandas_id];');
    expect(bridgeSrc).toContain('anchoPapel: Number(disp.ancho_papel) === 58 ? 58 : 80');
    expect(bridgeSrc).toContain('{ ...empCfg, anchoTicketMm: anchoPapel }');
    expect(bridgeSrc).toContain('isPlaceholderPrinterIp');
    expect(bridgeSrc).toContain("lowerPrinterIp === 'usb:default'");

    // Keepalive existente en pos-desktop/main.tsx añade &claim_print=1 sin crear nuevo timer
    expect(desktopSrc).toContain('scope=live&claim_print=1&device_id=');

    // APK: LAN_WAIT fusiona cajasCatalogo/dispositivos, helper evita usb:default, respeta isLanCurrentlyIsolated y overrideHostIp
    expect(mobileSrc).toContain('resolveMobileEffectivePrinterRoute');
    expect(mobileSrc).toContain('isLanCurrentlyIsolated');
    expect(mobileSrc).toContain('cajasCatalogo: Array.isArray(res.state.cajasCatalogo)');
    expect(mobileSrc).toContain('dispositivos: Array.isArray(res.state.dispositivos)');
    expect(mobileSrc).toContain('anchoTicketMm: resolvedCmdPrinter.anchoPapel');
    expect(mobileSrc).toContain('anchoTicketMm: resolvedPrinter.anchoPapel');
  });

  it('5. Invariante estricto read-only: 0 escrituras de periféricos desde components/comandero/* y lib/comanderoLanClient.ts', () => {
    const comanderoDir = resolve(process.cwd(), 'components/comandero');
    const files = [
      ...readdirSync(comanderoDir)
        .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
        .map((f) => join(comanderoDir, f)),
      resolve(process.cwd(), 'lib/comanderoLanClient.ts'),
    ];
    for (const filePath of files) {
      const content = readFileSync(filePath, 'utf8');
      expect(content, `${filePath} no debe tocar /lan/peripherals`).not.toContain('/lan/peripherals');
      expect(content, `${filePath} no debe tocar /api/admin-pos/dispositivos`).not.toContain(
        '/api/admin-pos/dispositivos'
      );
      expect(content, `${filePath} no debe tocar pendingPeripheralSync`).not.toContain(
        'pendingPeripheralSync'
      );
    }
  });
});

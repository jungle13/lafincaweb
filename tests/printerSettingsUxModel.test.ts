import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildAdvancedNetworkPrinterPayload,
  buildShortPrinterTestSlip,
  classifyPrinterOriginBadge,
  isValidIpv4,
  mergeMultiOriginDetectedPrinters,
  validateAdvancedNetworkPrinterInput,
} from '../lib/printerSettingsUxModel';
import type { CajaPrinterRefLike, PrinterDeviceLike } from '../lib/posPrinterDeduplicator';

const ROOT = resolve(__dirname, '..');

describe('WP-PRT-03 — printerSettingsUxModel (validación IPv4, fusión multi-origen y badges)', () => {
  it('valida IPv4 y puerto (192.168.1.200:9100 válido, inválidas/vacías rechazadas, puerto default 9100)', () => {
    expect(isValidIpv4('192.168.1.200')).toBe(true);
    expect(isValidIpv4('10.0.0.15')).toBe(true);
    expect(isValidIpv4('')).toBe(false);
    expect(isValidIpv4('999.168.1.1')).toBe(false);
    expect(isValidIpv4('cocina.local')).toBe(false);

    const okDefaultPort = validateAdvancedNetworkPrinterInput({
      nombre: 'Barra',
      ip: '192.168.1.200',
      puerto: '',
      anchoPapel: 80,
    });
    expect(okDefaultPort.ok).toBe(true);
    expect(okDefaultPort.normalizedPort).toBe(9100);
    expect(okDefaultPort.direccion).toBe('192.168.1.200:9100');
    expect(okDefaultPort.normalizedAnchoPapel).toBe(80);

    const okCombinedIpPort = validateAdvancedNetworkPrinterInput({
      nombre: 'Cocina Caliente',
      ip: '192.168.1.201:9100',
      anchoPapel: 58,
    });
    expect(okCombinedIpPort.ok).toBe(true);
    expect(okCombinedIpPort.direccion).toBe('192.168.1.201:9100');
    expect(okCombinedIpPort.normalizedAnchoPapel).toBe(58);

    const badEmptyName = validateAdvancedNetworkPrinterInput({
      nombre: '   ',
      ip: '192.168.1.200',
      puerto: '9100',
    });
    expect(badEmptyName.ok).toBe(false);

    const badIp = validateAdvancedNetworkPrinterInput({
      nombre: 'Cocina',
      ip: '192.168.999.10',
      puerto: '9100',
    });
    expect(badIp.ok).toBe(false);

    const badPort = validateAdvancedNetworkPrinterInput({
      nombre: 'Cocina',
      ip: '192.168.1.200',
      puerto: '70000',
    });
    expect(badPort.ok).toBe(false);

    const payloadRes = buildAdvancedNetworkPrinterPayload({
      nombre: 'Barra',
      ip: '192.168.1.200',
      puerto: '9100',
      anchoPapel: 80,
    });
    expect(payloadRes.ok).toBe(true);
    if (payloadRes.ok) {
      expect(payloadRes.payload.conexion).toBe('LAN_9100');
      expect(payloadRes.payload.direccion).toBe('192.168.1.200:9100');
      expect(payloadRes.payload.ancho_papel).toBe(80);
      expect(payloadRes.payload.tiene_monedero_rj11).toBe(false);
    }
  });

  it('fusiona impresoras multi-origen sin duplicados y clasifica badges de origen exactos', () => {
    const cajas: CajaPrinterRefLike[] = [
      {
        id: 'caja-principal',
        nombre: 'Caja Principal',
        es_principal: true,
        tipo_terminal: 'CAJA_PRINCIPAL',
        impresora_recibos_id: 'uuid-principal-usb',
        impresora_comandas_id: 'uuid-cocina-tcp',
      },
      {
        id: 'cmd-1',
        nombre: 'Comandera 1',
        es_principal: false,
        tipo_terminal: 'COMANDERO_SALON',
        impresora_recibos_id: 'uuid-principal-usb',
        impresora_comandas_id: 'uuid-cocina-tcp',
      },
    ];

    const existing: PrinterDeviceLike[] = [
      {
        id: 'uuid-principal-usb',
        nombre: 'Termica Caja',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'USB_WINDOWS',
        direccion: 'usb:POS-80',
        caja_host_usb_id: 'caja-principal',
        host_ip_lan: '192.168.1.50:4545',
        activo: true,
      },
      {
        id: 'uuid-cocina-tcp',
        nombre: 'Cocina Caliente',
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: '192.168.1.200:9100',
        activo: true,
      },
    ];

    const merged = mergeMultiOriginDetectedPrinters({
      existingDispositivos: existing,
      existingCajas: cajas,
      // Windows local en Comandera 1 tiene su propia USB y la de red duplicada por puerto IP
      localWindowsPrinters: [
        { name: 'POS-80', port_name: 'USB001', is_default: true, is_network_port: false },
        { name: 'Cocina Red', port_name: 'IP_192.168.1.200', is_network_port: true },
      ],
      localCajaId: 'cmd-1',
      localIpLan: '192.168.1.60',
      // Caja Principal :4545 reporta su POS-80 existente (no debe duplicarse)
      principalWindowsPrinters: [
        { name: 'POS-80', port_name: 'USB001', is_default: true, is_network_port: false },
      ],
      principalCajaId: 'caja-principal',
      principalIpLan: '192.168.1.50',
      // Escaneo TCP :9100 vuelve a ver 192.168.1.200 (no debe duplicarse)
      lanTcpAddresses: ['192.168.1.200:9100'],
    });

    // Esperadas exactamente 3 impresoras físicas:
    // 1. Termica Caja (caja-principal USB)
    // 2. Cocina Caliente (TCP 192.168.1.200:9100 - colapsada con Cocina Red Spooler)
    // 3. POS-80 de Comandera 1 (cmd-1 USB)
    expect(merged.dispositivos).toHaveLength(3);

    const principalDev = merged.dispositivos.find((d) => d.id === 'uuid-principal-usb')!;
    const cocinaDev = merged.dispositivos.find((d) => d.id === 'uuid-cocina-tcp')!;
    const cmdLocalDev = merged.dispositivos.find(
      (d) => d.caja_host_usb_id === 'cmd-1' && d.conexion === 'USB_WINDOWS'
    )!;

    expect(classifyPrinterOriginBadge(cmdLocalDev, merged.cajas, 'cmd-1').label).toBe(
      'En esta PC (USB)'
    );
    expect(classifyPrinterOriginBadge(principalDev, merged.cajas, 'cmd-1').label).toBe(
      'Vía Caja Principal (:4545)'
    );
    expect(classifyPrinterOriginBadge(cocinaDev, merged.cajas, 'cmd-1').label).toBe(
      'Red IP (192.168.1.200)'
    );

    // Las asignaciones originales permanecen intactas
    const cmdCaja = merged.cajas.find((c) => c.id === 'cmd-1')!;
    expect(cmdCaja.impresora_recibos_id).toBe('uuid-principal-usb');
    expect(cmdCaja.impresora_comandas_id).toBe('uuid-cocina-tcp');

    // Tirilla corta de prueba
    const slip = buildShortPrinterTestSlip({
      kind: 'COMANDA',
      printerName: 'Cocina Caliente',
      originLabel: 'Red IP (192.168.1.200)',
      anchoMm: 58,
      terminalName: 'Comandera 1',
    });
    expect(slip).toContain('PRUEBA DE COMANDA');
    expect(slip).toContain('IMPRESION CORRECTA');
  });

  it('cumple contratos estáticos en AdminDispositivosCocinaTab.tsx y PosTerminalSettingsModal.tsx', () => {
    const tabSrc = readFileSync(
      resolve(ROOT, 'components/admin-pos/AdminDispositivosCocinaTab.tsx'),
      'utf8'
    );
    const modalSrc = readFileSync(
      resolve(ROOT, 'components/pos/PosTerminalSettingsModal.tsx'),
      'utf8'
    );

    // Controles UX requeridos en AdminDispositivosCocinaTab
    expect(tabSrc).toContain('Detectar impresoras');
    expect(tabSrc).toContain('Limpiar duplicados');
    expect(tabSrc).toContain('Impresoras de este terminal');
    expect(tabSrc).toContain('Probar comanda');
    expect(tabSrc).toContain('Probar precuenta');
    expect(tabSrc).toContain('Agregar impresora de red por IP (Avanzado)');
    expect(tabSrc).toContain('Probar conexión');
    expect(tabSrc).toContain('Guardar impresora');
    expect(tabSrc).toContain('Se imprimirá al instante a través de la Caja Principal, incluso sin internet.');

    // Escritura dual WP-PRT-02
    expect(tabSrc).toContain('saveCajaPrinterAssignmentDual');
    expect(tabSrc).toContain('upsertPrinterDeviceDual');
    expect(tabSrc).toContain('deletePrinterDeviceDual');
    expect(tabSrc).toContain('lanGetPeripherals');
    expect(tabSrc).toContain('DEDUPLICATE_AND_CLEAN');

    // Sin window.confirm, sin modal obsoleto y cero imports next/*
    expect(tabSrc).not.toContain('window.confirm');
    expect(tabSrc).not.toContain('Agregar Dispositivo');
    expect(tabSrc).not.toMatch(/from\s+['"]next\//);

    // PosTerminalSettingsModal limpio, sin campo duplicado, scroll controlado y cero imports next/*
    expect(modalSrc).not.toContain('Cola USB o IP Respaldo');
    expect(modalSrc).toContain('Ir a Impresoras');
    expect(modalSrc).toContain('flex-1 min-h-0 overflow-y-auto');
    expect(modalSrc).toContain('4. Soporte y Diagnóstico');
    expect(modalSrc).not.toMatch(/from\s+['"]next\//);
  });
});

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCanonicalPrinterKey,
  deduplicatePrintersAndRemapCajas,
  formatPrinterDisplayLabel,
  type CajaPrinterRefLike,
  type PrinterDeviceLike,
} from '../lib/posPrinterDeduplicator';

const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('WP-PRT-02: buildCanonicalPrinterKey', () => {
  it('normaliza direcciones TCP/IP con o sin puerto :9100', () => {
    const a = buildCanonicalPrinterKey({
      id: 'd1',
      conexion: 'LAN_9100',
      direccion: '192.168.1.200',
    });
    const b = buildCanonicalPrinterKey({
      id: 'd2',
      conexion: 'LAN_9100',
      direccion: '192.168.1.200:9100',
    });
    const c = buildCanonicalPrinterKey({
      id: 'd3',
      direccion: '192.168.1.200:9101',
    });
    expect(a).toBe('tcp:192.168.1.200:9100');
    expect(b).toBe('tcp:192.168.1.200:9100');
    expect(c).toBe('tcp:192.168.1.200:9101');
  });

  it('colapsa Spooler Windows en puerto de red (is_network_port) con impresora LAN_9100 en la misma IP', () => {
    const spoolerNet = buildCanonicalPrinterKey({
      id: 'sp-1',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:Cocina Windows',
      is_network_port: true,
      port_name: 'IP_192.168.1.200',
      caja_host_usb_id: 'caja-1',
    });
    const spoolerNetAlt = buildCanonicalPrinterKey({
      id: 'sp-2',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:Cocina Windows Copy',
      is_network_port: true,
      port_name: '192.168.1.200_1',
      caja_host_usb_id: 'caja-1',
    });
    const tcp = buildCanonicalPrinterKey({
      id: 'tcp-1',
      conexion: 'LAN_9100',
      direccion: '192.168.1.200:9100',
    });
    expect(spoolerNet).toBe(tcp);
    expect(spoolerNetAlt).toBe(tcp);
  });

  it('normaliza USB/Spooler en la misma caja y distingue colas iguales en PCs distintas', () => {
    const usbUpper = buildCanonicalPrinterKey({
      id: 'u1',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:EPSON',
      caja_host_usb_id: 'caja-a',
    });
    const winLower = buildCanonicalPrinterKey({
      id: 'u2',
      conexion: 'USB_WINDOWS',
      direccion: 'win:epson',
      caja_host_usb_id: 'caja-a',
    });
    const otherPc = buildCanonicalPrinterKey({
      id: 'u3',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:EPSON',
      caja_host_usb_id: 'caja-b',
    });
    expect(usbUpper).toBe('usb:caja-a:epson');
    expect(winLower).toBe('usb:caja-a:epson');
    expect(otherPc).toBe('usb:caja-b:epson');
    expect(usbUpper).not.toBe(otherPc);
  });
});

describe('WP-PRT-02: deduplicatePrintersAndRemapCajas', () => {
  it('conserva el ID ganador referenciado en pos_cajas, re-apunta duplicados y purga local-dev-*', () => {
    const dispositivos: PrinterDeviceLike[] = [
      {
        id: 'local-dev-1',
        nombre: 'EPSON Local Synth',
        conexion: 'USB_WINDOWS',
        direccion: 'usb:EPSON',
        caja_host_usb_id: 'caja-1',
        activo: true,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'uuid-orphan',
        nombre: 'EPSON Viejo',
        conexion: 'USB_WINDOWS',
        direccion: 'usb:epson',
        caja_host_usb_id: 'caja-1',
        activo: true,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 'uuid-assigned',
        nombre: 'EPSON Asignada',
        conexion: 'USB_WINDOWS',
        direccion: 'win:EPSON',
        caja_host_usb_id: 'caja-1',
        activo: true,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 'uuid-lan-1',
        nombre: 'Cocina LAN',
        conexion: 'LAN_9100',
        direccion: '192.168.1.200:9100',
        activo: true,
      },
      {
        id: 'uuid-spool-net',
        nombre: 'Cocina Spooler',
        conexion: 'USB_WINDOWS',
        direccion: 'usb:Cocina_WIN',
        is_network_port: true,
        port_name: 'IP_192.168.1.200',
        caja_host_usb_id: 'caja-1',
        activo: true,
      },
    ];

    const cajas: CajaPrinterRefLike[] = [
      {
        id: 'caja-1',
        nombre: 'CAJA PRINCIPAL',
        es_principal: true,
        impresora_recibos_id: 'uuid-assigned',
        impresora_comandas_id: 'uuid-lan-1',
        monedero_dispositivo_id: null,
      },
      {
        id: 'caja-2',
        nombre: 'COMANDERA SALON',
        es_principal: false,
        impresora_recibos_id: 'local-dev-1',
        impresora_comandas_id: 'uuid-spool-net',
        monedero_dispositivo_id: null,
      },
    ];

    const res = deduplicatePrintersAndRemapCajas(dispositivos, cajas);
    expect(res.dispositivos).toHaveLength(2);
    expect(res.dispositivos.map((d) => d.id)).toEqual(
      expect.arrayContaining(['uuid-assigned', 'uuid-lan-1'])
    );
    expect(res.removedIds).toEqual(
      expect.arrayContaining(['local-dev-1', 'uuid-orphan', 'uuid-spool-net'])
    );
    expect(res.remappedIds['local-dev-1']).toBe('uuid-assigned');
    expect(res.remappedIds['uuid-orphan']).toBe('uuid-assigned');
    expect(res.remappedIds['uuid-spool-net']).toBe('uuid-lan-1');
    expect(res.cajas[1].impresora_recibos_id).toBe('uuid-assigned');
    expect(res.cajas[1].impresora_comandas_id).toBe('uuid-lan-1');
  });
});

describe('WP-PRT-02: formatPrinterDisplayLabel', () => {
  const cajas: CajaPrinterRefLike[] = [
    { id: 'c-principal', nombre: 'CAJA PRINCIPAL', es_principal: true },
    { id: 'c-comandera', nombre: 'COMANDERA 1', es_principal: false },
  ];

  it('formatea etiquetas claras para USB local, USB vía Caja Principal y Red IP', () => {
    const usbDev: PrinterDeviceLike = {
      id: 'd-usb',
      nombre: 'EPSON TM-T88V',
      conexion: 'USB_WINDOWS',
      direccion: 'usb:EPSON TM-T88V',
      caja_host_usb_id: 'c-principal',
    };
    const lanDev: PrinterDeviceLike = {
      id: 'd-lan',
      nombre: 'Cocina',
      conexion: 'LAN_9100',
      direccion: '192.168.1.200',
    };

    expect(formatPrinterDisplayLabel(usbDev, cajas, 'c-principal')).toBe(
      'EPSON TM-T88V · En esta PC (USB)'
    );
    expect(formatPrinterDisplayLabel(usbDev, cajas, 'c-comandera')).toBe(
      'EPSON TM-T88V · Vía Caja Principal (USB)'
    );
    expect(formatPrinterDisplayLabel(lanDev, cajas, 'c-comandera')).toBe(
      'Cocina · Red 192.168.1.200:9100'
    );
  });
});

describe('WP-PRT-02: Contratos estáticos de API, ETag y escritura dual', () => {
  it('elimina .maybeSingle() en AUTO_REGISTER_DETECTED y agrega DEDUPLICATE_AND_CLEAN + limpieza en DELETE', () => {
    const src = readRepoFile('app/api/admin-pos/dispositivos/route.ts');
    expect(src).toContain("action === 'DEDUPLICATE_AND_CLEAN'");
    expect(src).toContain('buildCanonicalPrinterKey');
    expect(src).toContain('deduplicatePrintersAndRemapCajas');
    const autoRegStart = src.indexOf("action === 'AUTO_REGISTER_DETECTED'");
    const autoRegEnd = src.indexOf('if (!(await isAdminOrBoundCajaReq(req)))', autoRegStart);
    const autoRegBlock = src.slice(autoRegStart, autoRegEnd);
    expect(autoRegBlock).not.toContain(".eq('direccion', direccion)");
    expect(autoRegBlock).not.toContain(".from('pos_dispositivos')\n          .select('*')\n          .eq('direccion'");
    const deleteIdx = src.indexOf('export async function DELETE');
    const deleteBlock = src.slice(deleteIdx);
    expect(deleteBlock).toContain('impresora_recibos_id: null');
    expect(deleteBlock).toContain('impresora_comandas_id: null');
    expect(deleteBlock).toContain('monedero_dispositivo_id: null');
  });

  it('incluye columnas de impresoras en todos los .select() de cajas/route.ts', () => {
    const adminCajas = readRepoFile('app/api/admin-pos/cajas/route.ts');
    const posCajas = readRepoFile('app/api/pos/cajas/route.ts');
    expect(adminCajas).toContain(
      "impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id"
    );
    expect(posCajas).toContain(
      "impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id"
    );
    // Verificar que ningún .select de respuesta devuelta omita las columnas
    expect(adminCajas).not.toMatch(
      /\.select\(\s*'id, nombre, es_principal, tipo_terminal, device_id, ip_local, ultima_conexion_at, activa'\s*\)/
    );
    expect(posCajas).not.toMatch(
      /\.select\(\s*'id, nombre, es_principal, tipo_terminal, device_id, ip_local, pairing_code, allow_cloud_mobile'\s*\)/
    );
  });

  it('incluye cajasCatalogo y dispositivos en sigSource del ETag scope=live', () => {
    const posRoute = readRepoFile('app/api/pos/route.ts');
    const sigIdx = posRoute.indexOf('const sigSource = JSON.stringify({');
    expect(sigIdx).toBeGreaterThan(-1);
    const sigBlock = posRoute.slice(sigIdx, sigIdx + 500);
    expect(sigBlock).toContain('cajasCatalogo');
    expect(sigBlock).toContain('dispositivos');
  });

  it('exporta escritura dual y reconciliación en lib/posPeripheralManager.ts sin imports de next/*', () => {
    const dedupSrc = readRepoFile('lib/posPrinterDeduplicator.ts');
    const mgrSrc = readRepoFile('lib/posPeripheralManager.ts');
    expect(dedupSrc).not.toMatch(/from\s+['"]next\//);
    expect(dedupSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(mgrSrc).not.toMatch(/from\s+['"]next\//);
    expect(mgrSrc).toContain('export async function saveCajaPrinterAssignmentDual');
    expect(mgrSrc).toContain('export async function upsertPrinterDeviceDual');
    expect(mgrSrc).toContain('export async function deletePrinterDeviceDual');
    expect(mgrSrc).toContain('export async function reconcilePendingPeripheralSyncWithCloud');
    expect(mgrSrc).toContain('export function syncLocalPrinterConfigForCaja');
    expect(mgrSrc).not.toContain('id: `local-dev-');
  });
});

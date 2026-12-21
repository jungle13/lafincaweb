/**
 * Modelo UX puro para Gestión de Impresoras (WP-PRT-03).
 * CERO imports de React ni `next/*` para reutilización en Web, Desktop Tauri, APK Android y Vitest.
 */

import {
  buildCanonicalPrinterKey,
  deduplicatePrintersAndRemapCajas,
  extractIpv4,
  formatPrinterDisplayLabel,
  type CajaPrinterRefLike,
  type DeduplicatePrintersResult,
  type PrinterDeviceLike,
} from './posPrinterDeduplicator';

export type PrinterOriginKind = 'LOCAL_USB' | 'VIA_PRINCIPAL' | 'NETWORK_IP';

export interface PrinterOriginBadge {
  kind: PrinterOriginKind;
  label: string;
  endpointLabel: string;
}

export interface DetectedWindowsPrinterInput {
  name: string;
  port_name?: string | null;
  driver_name?: string | null;
  is_default?: boolean | null;
  is_network_port?: boolean | null;
}

export interface AdvancedNetworkPrinterFormInput {
  nombre: string;
  ip: string;
  puerto?: string | number | null;
  anchoPapel?: 58 | 80 | number | null;
}

export interface AdvancedNetworkPrinterValidation {
  ok: boolean;
  error?: string;
  normalizedNombre: string;
  normalizedIp: string;
  normalizedPort: number;
  normalizedAnchoPapel: 58 | 80;
  direccion: string;
}

export interface MergeMultiOriginPrintersParams<
  D extends PrinterDeviceLike = PrinterDeviceLike,
  C extends CajaPrinterRefLike = CajaPrinterRefLike,
> {
  existingDispositivos: D[];
  existingCajas: C[];
  localWindowsPrinters?: DetectedWindowsPrinterInput[];
  localCajaId?: string | null;
  localIpLan?: string | null;
  principalWindowsPrinters?: DetectedWindowsPrinterInput[];
  principalCajaId?: string | null;
  principalIpLan?: string | null;
  lanTcpAddresses?: string[];
}

export interface DetectedPrinterCandidatePayload {
  id: string;
  nombre: string;
  tipo: 'IMPRESORA_TERMICA';
  conexion: 'USB_WINDOWS' | 'LAN_9100';
  direccion: string;
  port_name?: string | null;
  is_network_port?: boolean;
  caja_host_usb_id: string | null;
  host_ip_lan: string | null;
  tiene_monedero_rj11: boolean;
  ancho_papel: 58 | 80;
  modelo_hardware: string;
  modelo_monedero: string;
  activo: boolean;
  estado_conexion: string;
}

export interface MergeMultiOriginPrintersResult<
  D extends PrinterDeviceLike = PrinterDeviceLike,
  C extends CajaPrinterRefLike = CajaPrinterRefLike,
> extends DeduplicatePrintersResult<D, C> {
  detectedPayloads: DetectedPrinterCandidatePayload[];
}

const STRICT_IPV4_REGEX =
  /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function isValidIpv4(raw?: string | null): boolean {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return false;
  return STRICT_IPV4_REGEX.test(cleaned);
}

/**
 * Valida los 4 campos del acordeón "Agregar impresora de red por IP (Avanzado)".
 * Puerto por defecto: `9100`.
 */
export function validateAdvancedNetworkPrinterInput(
  input: AdvancedNetworkPrinterFormInput
): AdvancedNetworkPrinterValidation {
  const normalizedNombre = String(input.nombre || '').trim();
  const rawIp = String(input.ip || '').trim();
  // Si el usuario pegó "192.168.1.200:9100", separar IP y puerto limpiamente
  const ipParts = rawIp.split(':');
  const candidateIp = ipParts[0].trim();
  const rawPort =
    input.puerto !== undefined && input.puerto !== null && String(input.puerto).trim() !== ''
      ? String(input.puerto).trim()
      : ipParts[1]?.trim() || '9100';

  const parsedPort = Number(rawPort);
  const normalizedAnchoPapel: 58 | 80 = Number(input.anchoPapel) === 58 ? 58 : 80;

  if (!normalizedNombre) {
    return {
      ok: false,
      error: 'Escribe un nombre claro (ej. Barra o Cocina Caliente).',
      normalizedNombre: '',
      normalizedIp: candidateIp,
      normalizedPort: 9100,
      normalizedAnchoPapel,
      direccion: '',
    };
  }

  if (!isValidIpv4(candidateIp)) {
    return {
      ok: false,
      error: 'Ingresa una dirección IPv4 válida (ej. 192.168.1.200).',
      normalizedNombre,
      normalizedIp: candidateIp,
      normalizedPort: 9100,
      normalizedAnchoPapel,
      direccion: '',
    };
  }

  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return {
      ok: false,
      error: 'El puerto debe ser un número entre 1 y 65535 (por defecto 9100).',
      normalizedNombre,
      normalizedIp: candidateIp,
      normalizedPort: 9100,
      normalizedAnchoPapel,
      direccion: '',
    };
  }

  return {
    ok: true,
    normalizedNombre,
    normalizedIp: candidateIp,
    normalizedPort: parsedPort,
    normalizedAnchoPapel,
    direccion: `${candidateIp}:${parsedPort}`,
  };
}

/**
 * Construye el payload limpio para `upsertPrinterDeviceDual` desde el formulario IP avanzado.
 */
export function buildAdvancedNetworkPrinterPayload(
  input: AdvancedNetworkPrinterFormInput
): {
  ok: true;
  payload: {
    nombre: string;
    tipo: 'IMPRESORA_TERMICA';
    conexion: 'LAN_9100';
    direccion: string;
    ancho_papel: 58 | 80;
    rol_uso: 'COMANDAS_COCINA';
    tiene_monedero_rj11: false;
    modelo_hardware: 'GENERICA_TERMICA';
    modelo_monedero: 'UNIVERSAL_RJ11';
    es_contingencia_cocina: false;
    activo: true;
  };
} | {
  ok: false;
  error: string;
} {
  const v = validateAdvancedNetworkPrinterInput(input);
  if (!v.ok) {
    return { ok: false, error: v.error || 'Datos inválidos.' };
  }
  return {
    ok: true,
    payload: {
      nombre: v.normalizedNombre,
      tipo: 'IMPRESORA_TERMICA',
      conexion: 'LAN_9100',
      direccion: v.direccion,
      ancho_papel: v.normalizedAnchoPapel,
      rol_uso: 'COMANDAS_COCINA',
      tiene_monedero_rj11: false,
      modelo_hardware: 'GENERICA_TERMICA',
      modelo_monedero: 'UNIVERSAL_RJ11',
      es_contingencia_cocina: false,
      activo: true,
    },
  };
}

/**
 * Clasifica el badge visual de origen de una impresora para mostrar en selectores y tarjetas.
 */
export function classifyPrinterOriginBadge(
  dev: PrinterDeviceLike,
  cajas: CajaPrinterRefLike[] = [],
  currentCajaId?: string | null
): PrinterOriginBadge {
  const key = buildCanonicalPrinterKey(dev);
  if (key.startsWith('tcp:')) {
    const endpoint = key.slice(4);
    const ip = extractIpv4(endpoint) || endpoint;
    return {
      kind: 'NETWORK_IP',
      label: `Red IP (${ip})`,
      endpointLabel: endpoint,
    };
  }

  const hostId = String(dev.caja_host_usb_id || '').trim();
  const dirLabel = String(dev.direccion || '').replace(/^(usb|win|spool):/i, '').trim();

  if (hostId && currentCajaId && hostId === currentCajaId) {
    return {
      kind: 'LOCAL_USB',
      label: 'En esta PC (USB)',
      endpointLabel: dirLabel || 'USB local',
    };
  }

  if (!hostId && currentCajaId) {
    const principal = cajas.find((c) => c.es_principal || c.tipo_terminal === 'CAJA_PRINCIPAL');
    if (principal?.id === currentCajaId) {
      return {
        kind: 'LOCAL_USB',
        label: 'En esta PC (USB)',
        endpointLabel: dirLabel || 'USB local',
      };
    }
  }

  return {
    kind: 'VIA_PRINCIPAL',
    label: 'Vía Caja Principal (:4545)',
    endpointLabel: dirLabel || 'Spooler Caja Principal',
  };
}

export function formatPrinterOptionWithOrigin(
  dev: PrinterDeviceLike,
  cajas: CajaPrinterRefLike[] = [],
  currentCajaId?: string | null
): string {
  const base = formatPrinterDisplayLabel(dev, cajas, currentCajaId);
  const badge = classifyPrinterOriginBadge(dev, cajas, currentCajaId);
  if (badge.kind === 'VIA_PRINCIPAL' && !base.includes(':4545')) {
    const nombre = String(dev.nombre || dev.direccion || 'Impresora').trim();
    return `${nombre} · ${badge.label}`;
  }
  return base;
}

function deterministicPreviewId(canonicalKey: string): string {
  let h = 2166136261;
  for (let i = 0; i < canonicalKey.length; i++) {
    h ^= canonicalKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(16).padStart(8, '0');
  return `cand-${hex}`;
}

function normalizeHostPort4545(ip?: string | null): string | null {
  const clean = String(ip || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!clean) return null;
  return clean.includes(':') ? clean : `${clean}:4545`;
}

/**
 * Fusiona impresoras de múltiples orígenes:
 * (a) Windows local en esta PC
 * (b) `windowsPrinters` compartidas por Caja Principal vía `GET /lan/peripherals`
 * (c) Impresoras térmicas de red `:9100`
 * (d) Catálogo existente en BD / `LanStore :4545`
 * aplicando deduplicación canónica y re-mapeo seguro de asignaciones.
 */
export function mergeMultiOriginDetectedPrinters<
  D extends PrinterDeviceLike = PrinterDeviceLike,
  C extends CajaPrinterRefLike = CajaPrinterRefLike,
>(params: MergeMultiOriginPrintersParams<D, C>): MergeMultiOriginPrintersResult<D, C> {
  const localHostLan = normalizeHostPort4545(params.localIpLan);
  const principalHostLan = normalizeHostPort4545(params.principalIpLan);

  const localWinPayloads: DetectedPrinterCandidatePayload[] = (
    params.localWindowsPrinters || []
  )
    .filter((w) => String(w?.name || '').trim().length > 0)
    .map((w, idx) => {
      const name = String(w.name).trim();
      const direccion = `usb:${name}`;
      const portName = w.port_name ? String(w.port_name).trim() : null;
      const isNet = Boolean(w.is_network_port);
      const key = buildCanonicalPrinterKey({
        id: '',
        nombre: name,
        conexion: 'USB_WINDOWS',
        direccion,
        port_name: portName,
        is_network_port: isNet,
        caja_host_usb_id: params.localCajaId || null,
      });
      return {
        id: deterministicPreviewId(key),
        nombre: name,
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'USB_WINDOWS',
        direccion,
        port_name: portName,
        is_network_port: isNet,
        caja_host_usb_id: params.localCajaId || null,
        host_ip_lan: localHostLan,
        tiene_monedero_rj11: Boolean(w.is_default || idx === 0),
        ancho_papel: 58,
        modelo_hardware: 'GENERICA_TERMICA',
        modelo_monedero: 'UNIVERSAL_RJ11',
        activo: true,
        estado_conexion: 'ONLINE',
      };
    });

  const principalWinPayloads: DetectedPrinterCandidatePayload[] = (
    params.principalWindowsPrinters || []
  )
    .filter((w) => String(w?.name || '').trim().length > 0)
    .map((w, idx) => {
      const name = String(w.name).trim();
      const direccion = `usb:${name}`;
      const portName = w.port_name ? String(w.port_name).trim() : null;
      const isNet = Boolean(w.is_network_port);
      const key = buildCanonicalPrinterKey({
        id: '',
        nombre: name,
        conexion: 'USB_WINDOWS',
        direccion,
        port_name: portName,
        is_network_port: isNet,
        caja_host_usb_id: params.principalCajaId || null,
      });
      return {
        id: deterministicPreviewId(key),
        nombre: name,
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'USB_WINDOWS',
        direccion,
        port_name: portName,
        is_network_port: isNet,
        caja_host_usb_id: params.principalCajaId || null,
        host_ip_lan: principalHostLan,
        tiene_monedero_rj11: Boolean(w.is_default || idx === 0),
        ancho_papel: 58,
        modelo_hardware: 'GENERICA_TERMICA',
        modelo_monedero: 'UNIVERSAL_RJ11',
        activo: true,
        estado_conexion: 'ONLINE',
      };
    });

  const tcpPayloads: DetectedPrinterCandidatePayload[] = (params.lanTcpAddresses || [])
    .map((raw) => String(raw || '').trim())
    .filter((addr) => addr.length > 0)
    .map((addr, idx) => {
      const ip = extractIpv4(addr) || addr;
      const portPart = addr.split(':')[1];
      const port = portPart && /^\d+$/.test(portPart) ? Number(portPart) : 9100;
      const normalizedAddr = `${ip}:${port}`;
      const key = buildCanonicalPrinterKey({
        id: '',
        conexion: 'LAN_9100',
        direccion: normalizedAddr,
      });
      return {
        id: deterministicPreviewId(key),
        nombre: `Impresora de Red ${idx + 1}`,
        tipo: 'IMPRESORA_TERMICA',
        conexion: 'LAN_9100',
        direccion: normalizedAddr,
        caja_host_usb_id: null,
        host_ip_lan: null,
        tiene_monedero_rj11: false,
        ancho_papel: 80,
        modelo_hardware: 'GENERICA_TERMICA',
        modelo_monedero: 'UNIVERSAL_RJ11',
        activo: true,
        estado_conexion: 'ONLINE',
      };
    });

  // Deduplicar candidatos nuevos contra TCP/IP primero para evitar doble registro Spooler + IP
  const combinedCandidates = [...tcpPayloads, ...localWinPayloads, ...principalWinPayloads];
  const dedupedNew = deduplicatePrintersAndRemapCajas(combinedCandidates, []);

  // Fusionar catálogo existente (BD/LAN) + candidatos detectados sin perder asignaciones existentes
  const mergedInput = [
    ...(params.existingDispositivos || []),
    ...(dedupedNew.dispositivos as unknown as D[]),
  ];
  const finalDedup = deduplicatePrintersAndRemapCajas(mergedInput, params.existingCajas || []);

  return {
    ...finalDedup,
    detectedPayloads: dedupedNew.dispositivos,
  };
}

/**
 * Construye una tirilla corta de prueba para Comanda o Precuenta.
 */
export function buildShortPrinterTestSlip(params: {
  kind: 'COMANDA' | 'PRECUENTA';
  printerName: string;
  originLabel: string;
  anchoMm: 58 | 80;
  terminalName?: string | null;
}): string {
  const cols = params.anchoMm === 80 ? 42 : 32;
  const line = '-'.repeat(cols);
  const title =
    params.kind === 'COMANDA' ? 'PRUEBA DE COMANDA' : 'PRUEBA DE PRECUENTA';
  const rows = [
    title,
    line,
    `Terminal: ${String(params.terminalName || 'POS').slice(0, cols - 10)}`,
    `Impresora: ${String(params.printerName || 'Sin nombre').slice(0, cols - 11)}`,
    `Ruta: ${String(params.originLabel || '').slice(0, cols - 6)}`,
    line,
    params.kind === 'COMANDA'
      ? '1x Plato de prueba (Cocina)'
      : '1x Consumo de prueba   $1.000',
    params.kind === 'COMANDA'
      ? 'Obs: Sin cebolla (demo)'
      : 'TOTAL PRUEBA:          $1.000',
    line,
    'IMPRESION CORRECTA',
    '',
    '',
  ];
  return rows.join('\n');
}
